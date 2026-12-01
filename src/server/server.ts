import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { randomUUID } from 'node:crypto';
import type { Express } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import { CLOSE_CODES, GAME_SUBPROTOCOL, MAX_FRAME_BYTES, type Principal } from '../shared/access.js';
import type { AccessService } from './access.js';
import { createApp, type AccountsWiring, type ReadinessCheck } from './app.js';
import { DEFAULT_SHUTDOWN_TIMEOUT_MS, type Mode } from './config.js';
import { attachGameSocket } from './game-socket.js';
import { createHeartbeat, type Heartbeat } from './heartbeat.js';
import { NO_TRUSTED_PROXIES, type TrustedProxies } from './proxy.js';
import { Runtime } from './runtime.js';
import { authorizeUpgrade } from './socket-auth.js';
import { formatRefusal, type RefusalStatus } from './upgrade.js';

/** Destroys a refusal socket whose client has not let the refusal flush. */
const REFUSAL_DESTROY_MS = 500;

/** Ongoing reauthorization of open sockets (build/09: live checks every 30 seconds). */
export const REAUTH_INTERVAL_MS = 30_000;

/** The open sessions a reauthorization sweep checks, and how it closes one. */
export interface SessionDirectory {
  principals(): { userId: string; sessionId: string }[];
  closeSession(userId: string, sessionId: string, code: number, reason: string): number;
}

/**
 * Relay hosting (build/09 "Optional distributed gateway and worker"): admitted sockets are handed to
 * a gateway that forwards them to the worker, instead of to a room runtime in this process.
 */
export interface SocketGateway extends SessionDirectory {
  accept(ws: WebSocket, principal: Principal, ip: string): void;
  /** Closes every relayed socket and stops the gateway timers. */
  shutdown(): void;
}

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
  /**
   * Relay hosting: admitted sockets go to this gateway, and no room runtime runs in this process.
   * Absent in the single-process deployment.
   */
  gateway?: SocketGateway;
  /** The client address of an upgrade request. Default: `trustedProxies`. */
  clientAddress?: (req: http.IncomingMessage) => string;
  /** The client is served elsewhere (a CDN): no static files and no client build check. */
  externalClient?: boolean;
  /** An extra readiness check, such as the relay worker lease. */
  readiness?: ReadinessCheck;
}

export interface CloseResult {
  readonly forced: boolean;
}

export type ServerState = 'created' | 'listening' | 'stopping' | 'stopped';

export interface ServerHandle {
  readonly app: Express;
  /** The HTTP server. A hosting adapter that does not call `listen` exports it. */
  readonly server: http.Server;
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
  const gateway = options.gateway;
  const clientAddress =
    options.clientAddress ??
    ((req: http.IncomingMessage): string => trustedProxies.clientAddress(req.socket.remoteAddress, req.headers['x-forwarded-for']));
  const app = createApp({
    mode: options.mode,
    clientDir: options.clientDir,
    isStopping,
    accounts,
    trustedProxies,
    ...(options.externalClient === true ? { externalClient: true } : {}),
    ...(options.readiness === undefined ? {} : { readiness: options.readiness }),
  });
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

  /** Starts the socket timers the first time a socket is admitted. */
  const ensureTimers = (): void => {
    heartbeat ??= createHeartbeat(options.heartbeatMs);
    if (reauthTimer === undefined && accounts !== undefined) {
      reauthTimer = setInterval(() => {
        void reauthorize(accounts.service, gateway ?? runtime);
      }, options.reauthMs ?? REAUTH_INTERVAL_MS);
      reauthTimer.unref();
    }
  };

  const acceptSocket = (ws: WebSocket, req: http.IncomingMessage, principal: Principal): void => {
    if (gateway === undefined) {
      runtime ??= options.createRuntime?.() ?? new Runtime();
    }
    ensureTimers();
    heartbeat?.track(ws);
    const ip = clientAddress(req);
    if (gateway !== undefined) {
      gateway.accept(ws, principal, ip);
      return;
    }
    if (runtime !== undefined) {
      attachGameSocket(ws, runtime, { id: randomUUID(), principal, ip });
    }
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
      gateway?.shutdown();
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
    server,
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
async function reauthorize(service: AccessService | null, runtime: SessionDirectory | undefined): Promise<void> {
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

function toListenError(port: number, error: NodeJS.ErrnoException): ListenError {
  const code = error.code ?? 'UNKNOWN';
  const message =
    code === 'EADDRINUSE'
      ? `Port ${port} is already in use.`
      : `Could not listen on port ${port}: ${error.message}`;
  return new ListenError(port, code, message, { cause: error });
}
