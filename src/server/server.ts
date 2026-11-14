import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { CLOSE_CODES, GAME_SUBPROTOCOL, MAX_FRAME_BYTES, ROOM_LEAVE_REASON, type Principal } from '../shared/access.js';
import { MALFORMED_MESSAGE } from '../shared/protocol.js';
import type { AccessService } from './access.js';
import { createApp, type AccountsWiring } from './app.js';
import { DEFAULT_SHUTDOWN_TIMEOUT_MS, type Mode } from './config.js';
import { createHeartbeat, type Heartbeat } from './heartbeat.js';
import { NO_TRUSTED_PROXIES, type TrustedProxies } from './proxy.js';
import type { Connection } from './room.js';
import { Runtime } from './runtime.js';
import { authorizeUpgrade } from './socket-auth.js';
import { formatRefusal, type RefusalStatus } from './upgrade.js';

/** Destroys a refusal socket whose client has not let the refusal flush. */
const REFUSAL_DESTROY_MS = 500;

/** Ongoing reauthorization of open sockets (build/09: live checks every 30 seconds). */
export const REAUTH_INTERVAL_MS = 30_000;

/** Output buffered for one browser socket before it is closed with 1013. */
const MAX_BUFFERED_BYTES = 1024 * 1024;

export interface CreateServerOptions {
  mode: Mode;
  /** Built client directory. Required in production mode. */
  clientDir?: string;
  shutdownTimeoutMs?: number;
  /**
   * Accounts. When absent the server fails closed: account endpoints answer 503 and every
   * `/ws` upgrade is refused with 503. There is no anonymous mode.
   */
  accounts?: AccountsWiring;
  /** The room runtime. Created on the first admitted socket when absent. */
  runtime?: Runtime;
  /** Builds the runtime on the first admitted socket, so a failed start leaves no timer behind. */
  createRuntime?: () => Runtime;
  /** Protocol heartbeat interval. Default 30,000 ms. */
  heartbeatMs?: number;
  /** Reauthorization sweep interval. Default 30,000 ms. */
  reauthMs?: number;
  /** Peers whose forwarded client addresses are believed, for HTTP and WebSocket alike. Default: none. */
  trustedProxies?: TrustedProxies;
  /** Tests only. Wraps the HTTP request listener. Production never passes this. */
  wrapRequestListener?: (inner: http.RequestListener) => http.RequestListener;
}

export interface CloseResult {
  readonly forced: boolean;
}

export type ServerState = 'created' | 'listening' | 'stopping' | 'stopped';

export interface ServerHandle {
  readonly app: Express;
  readonly state: ServerState;
  /** The room runtime, once a socket has been admitted or one was supplied. */
  readonly runtime: Runtime | undefined;
  listen(port: number, host?: string): Promise<{ port: number }>;
  close(): Promise<CloseResult>;
}

/** The client build is missing `index.html`. `path` is its absolute location. */
export class MissingBuildError extends Error {
  readonly path: string;

  constructor(indexPath: string) {
    super(`Missing client build: ${indexPath}. Run "npm run build" first.`);
    this.name = 'MissingBuildError';
    this.path = indexPath;
  }
}

/** The server could not start listening on `port`. `code` is the Node error code. */
export class ListenError extends Error {
  readonly port: number;
  readonly code: string;

  constructor(port: number, code: string, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ListenError';
    this.port = port;
    this.code = code;
  }
}

/** Throws MissingBuildError unless `<clientDir>/index.html` is a regular file. */
export function assertClientBuild(clientDir: string): void {
  const indexPath = path.resolve(clientDir, 'index.html');
  if (!isRegularFile(indexPath)) {
    throw new MissingBuildError(indexPath);
  }
}

function isRegularFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

interface RefusalEntry {
  readonly socket: Duplex;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/**
 * Builds the HTTP server without binding a port or starting a timer. An upgrade request is
 * admitted only after path, account configuration, ticket, origin, and live approval pass
 * (`authorizeUpgrade`). Every other upgrade is refused with a raw response and a closed socket,
 * so `ws.handleUpgrade` runs only for an admitted socket.
 */
export function createServer(options: CreateServerOptions): ServerHandle {
  let state: ServerState = 'created';
  let closing: Promise<CloseResult> | undefined;
  let runtime: Runtime | undefined = options.runtime;
  let heartbeat: Heartbeat | undefined;
  let reauthTimer: ReturnType<typeof setInterval> | undefined;

  const isStopping = (): boolean => state === 'stopping' || state === 'stopped';
  const accounts = options.accounts;
  const trustedProxies = options.trustedProxies ?? NO_TRUSTED_PROXIES;
  const app = createApp({ mode: options.mode, clientDir: options.clientDir, isStopping, accounts, trustedProxies });
  const baseListener: http.RequestListener = app;
  const requestListener = options.wrapRequestListener?.(baseListener) ?? baseListener;

  const server = http.createServer(requestListener);
  const shutdownTimeoutMs = options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_FRAME_BYTES,
    perMessageDeflate: false,
    // Negotiate only `aah-game`; the ticket entry is never echoed.
    handleProtocols: (protocols) => (protocols.has(GAME_SUBPROTOCOL) ? GAME_SUBPROTOCOL : false),
  });
  const refusals = new Set<RefusalEntry>();

  /** Starts the runtime-side timers the first time a socket is admitted. */
  const ensureRuntime = (): Runtime => {
    runtime ??= options.createRuntime?.() ?? new Runtime();
    heartbeat ??= createHeartbeat(options.heartbeatMs);
    if (reauthTimer === undefined && accounts !== undefined) {
      reauthTimer = setInterval(() => {
        void reauthorize(accounts.service, runtime);
      }, options.reauthMs ?? REAUTH_INTERVAL_MS);
      reauthTimer.unref();
    }
    return runtime;
  };

  const acceptSocket = (ws: WebSocket, req: http.IncomingMessage, principal: Principal): void => {
    const live = ensureRuntime();
    heartbeat?.track(ws);
    const conn: Connection = {
      id: randomUUID(),
      principal,
      ip: trustedProxies.clientAddress(req.socket.remoteAddress, req.headers['x-forwarded-for']),
      send(data: string): void {
        if (ws.readyState !== WebSocket.OPEN) {
          return;
        }
        if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
          ws.close(CLOSE_CODES.tryAgainLater, 'Too much pending output');
          return;
        }
        ws.send(data);
      },
      close(code: number, reason: string): void {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close(code, reason);
        }
      },
    };
    live.connect(conn);
    ws.on('message', (data: RawData, isBinary: boolean) => {
      if (isBinary) {
        conn.send(JSON.stringify({ t: 'error', message: MALFORMED_MESSAGE }));
        return;
      }
      live.receive(conn, rawToText(data));
    });
    ws.on('close', (code, reason) => {
      live.disconnect(conn, code === 1000 && reason.toString('utf8') === ROOM_LEAVE_REASON ? 'leave' : 'transport');
    });
    ws.on('error', () => {
      // A close event follows; it releases the seat.
    });
  };

  server.on('upgrade', (req: http.IncomingMessage, socket: Duplex, head: Buffer) => {
    if (socket.destroyed) {
      return;
    }
    const entry: RefusalEntry = { socket, timer: undefined };
    let socketGone = false;
    const release = (): void => {
      clearTimeout(entry.timer);
      entry.timer = undefined;
      refusals.delete(entry);
    };

    // Listeners first, so a client reset or error cannot raise an uncaught exception.
    socket.on('error', () => {
      socketGone = true;
      release();
      socket.destroy();
    });
    socket.on('close', () => {
      socketGone = true;
      release();
    });

    refusals.add(entry);

    const refuse = (status: RefusalStatus): void => {
      if (socket.destroyed) {
        return;
      }
      entry.timer = setTimeout(() => {
        socket.destroy();
      }, REFUSAL_DESTROY_MS);
      entry.timer.unref();

      socket.end(formatRefusal(status), () => {
        release();
        socket.destroy();
      });
    };

    if (isStopping()) {
      refuse(503);
      return;
    }

    void authorizeUpgrade(
      req,
      accounts === undefined
        ? null
        : {
            service: accounts.service,
            tickets: accounts.tickets,
            origins: accounts.origins,
            deadlineMs: accounts.handshakeDeadlineMs,
          },
    ).then(
      (verdict) => {
        // Stop if the raw socket closed while the checks ran, or the server began stopping.
        if (socketGone || socket.destroyed) {
          return;
        }
        if (isStopping()) {
          refuse(503);
          return;
        }
        if (!verdict.ok) {
          refuse(verdict.status);
          return;
        }
        release();
        wss.handleUpgrade(req, socket, head, (ws) => {
          acceptSocket(ws, req, verdict.principal);
        });
      },
      () => {
        refuse(503);
      },
    );
  });

  const destroyRefusals = (): void => {
    for (const entry of [...refusals]) {
      clearTimeout(entry.timer);
      entry.socket.destroy();
    }
    refusals.clear();
  };

  /**
   * Runs the shutdown sequence once. The caller stores the returned promise,
   * so later close calls share it and the force timer runs from the first call.
   */
  const beginShutdown = (): Promise<CloseResult> => {
    state = 'stopping';
    clearInterval(reauthTimer);
    heartbeat?.dispose();
    const closeWebSockets = (): void => {
      // The runtime aborts every room and closes its sockets with 1012. Sockets still in the
      // handshake window are closed here.
      runtime?.shutdown();
      for (const client of wss.clients) {
        client.close(CLOSE_CODES.restart, 'Server restarting');
      }
      wss.close();
    };

    if (!server.listening) {
      closeWebSockets();
      destroyRefusals();
      state = 'stopped';
      return Promise.resolve({ forced: false });
    }

    return new Promise<CloseResult>((resolve, reject) => {
      const forceTimer = setTimeout(() => {
        server.closeAllConnections();
        for (const client of wss.clients) {
          client.terminate();
        }
        state = 'stopped';
        resolve({ forced: true });
      }, shutdownTimeoutMs);
      forceTimer.unref();

      // Done when the HTTP server has closed and every open socket has finished its 1012 close handshake.
      let socketsClosed: Promise<void> = Promise.resolve();
      server.close((error) => {
        void socketsClosed.then(() => {
          clearTimeout(forceTimer);
          state = 'stopped';
          if (error) {
            reject(error);
            return;
          }
          resolve({ forced: false });
        });
      });
      server.closeIdleConnections();
      closeWebSockets();
      socketsClosed = Promise.all(
        [...wss.clients].map((client) =>
          client.readyState === WebSocket.CLOSED
            ? Promise.resolve()
            : new Promise<void>((done) => {
                client.once('close', () => {
                  done();
                });
              }),
        ),
      ).then(() => undefined);
      destroyRefusals();
    });
  };

  return {
    app,
    get state() {
      return state;
    },
    get runtime() {
      return runtime;
    },

    listen(port: number, host = '127.0.0.1'): Promise<{ port: number }> {
      if (state !== 'created') {
        return Promise.reject(new Error(`Cannot listen while the server is ${state}.`));
      }
      return new Promise((resolve, reject) => {
        const onError = (error: NodeJS.ErrnoException): void => {
          reject(toListenError(port, error));
        };
        server.once('error', onError);
        server.listen(port, host, () => {
          server.off('error', onError);
          state = 'listening';
          const address = server.address();
          const boundPort = typeof address === 'object' && address !== null ? address.port : port;
          resolve({ port: boundPort });
        });
      });
    },

    close(): Promise<CloseResult> {
      closing ??= beginShutdown();
      return closing;
    },
  };
}

/** Closes the sockets of accounts whose approval or session ended since they connected. */
async function reauthorize(service: AccessService | null, runtime: Runtime | undefined): Promise<void> {
  if (service === null || runtime === undefined) {
    return;
  }
  for (const principal of runtime.principals()) {
    const outcome = await service.recheck(principal);
    // Fail closed without claiming the owner denied access. A 1013 closure backs off and
    // reauthorizes; disconnecting the runtime binding also stops actions during the close handshake.
    if (outcome === 'unavailable') {
      runtime.closeSession(principal.userId, principal.sessionId, CLOSE_CODES.tryAgainLater, 'Account verification temporarily unavailable');
    }
    if (outcome === 'denied' || outcome === 'invalid') {
      runtime.closeSession(principal.userId, principal.sessionId, CLOSE_CODES.authRequired, 'Sign-in or approval required');
    }
  }
}

function rawToText(data: RawData): string {
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString('utf8');
  }
  return Buffer.isBuffer(data) ? data.toString('utf8') : Buffer.from(data).toString('utf8');
}

function toListenError(port: number, error: NodeJS.ErrnoException): ListenError {
  const code = error.code ?? 'UNKNOWN';
  const message =
    code === 'EADDRINUSE'
      ? `Port ${port} is already in use.`
      : `Could not listen on port ${port}: ${error.message}`;
  return new ListenError(port, code, message, { cause: error });
}
