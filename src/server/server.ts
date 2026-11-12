import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import type { Express } from 'express';
import { WebSocketServer } from 'ws';
import { createApp } from './app.js';
import type { Mode } from './config.js';
import { classifyUpgradePath, formatRefusal } from './upgrade.js';

/** Destroys a refusal socket whose client has not let the refusal flush. */
const REFUSAL_DESTROY_MS = 500;

/** Default limit, measured from the first close call, before remaining connections are destroyed. */
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000;

export interface CreateServerOptions {
  mode: Mode;
  /** Built client directory. Required in production mode. */
  clientDir?: string;
  shutdownTimeoutMs?: number;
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
 * Builds the HTTP server without binding a port or starting a timer.
 * Every upgrade request is refused with a raw response and a closed socket,
 * so `ws.handleUpgrade` is never called and no 101 or frame is written.
 */
export function createServer(options: CreateServerOptions): ServerHandle {
  let state: ServerState = 'created';
  let closing: Promise<CloseResult> | undefined;

  const isStopping = (): boolean => state === 'stopping' || state === 'stopped';
  const app = createApp({ mode: options.mode, clientDir: options.clientDir, isStopping });
  const baseListener: http.RequestListener = app;
  const requestListener = options.wrapRequestListener?.(baseListener) ?? baseListener;

  const server = http.createServer(requestListener);
  const shutdownTimeoutMs = options.shutdownTimeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
  // noServer: the handshake is never completed. The instance exists so shutdown can close it.
  const wss = new WebSocketServer({ noServer: true });
  const refusals = new Set<RefusalEntry>();

  server.on('upgrade', (req: http.IncomingMessage, socket: Duplex) => {
    if (socket.destroyed) {
      return;
    }
    const entry: RefusalEntry = { socket, timer: undefined };
    const release = (): void => {
      clearTimeout(entry.timer);
      entry.timer = undefined;
      refusals.delete(entry);
    };

    // Listeners first, so a client reset or error cannot raise an uncaught exception.
    socket.on('error', () => {
      release();
      socket.destroy();
    });
    socket.on('close', release);

    refusals.add(entry);
    const status =
      isStopping() || classifyUpgradePath(req.url ?? '') === 'ws' ? 503 : 404;

    entry.timer = setTimeout(() => {
      socket.destroy();
    }, REFUSAL_DESTROY_MS);
    entry.timer.unref();

    socket.end(formatRefusal(status), () => {
      release();
      socket.destroy();
    });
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
    const closeWebSockets = (): void => {
      for (const client of wss.clients) {
        client.close(1001, 'Server shutting down');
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

      server.close((error) => {
        clearTimeout(forceTimer);
        state = 'stopped';
        if (error) {
          reject(error);
          return;
        }
        resolve({ forced: false });
      });
      server.closeIdleConnections();
      closeWebSockets();
      destroyRefusals();
    });
  };

  return {
    app,
    get state() {
      return state;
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

function toListenError(port: number, error: NodeJS.ErrnoException): ListenError {
  const code = error.code ?? 'UNKNOWN';
  const message =
    code === 'EADDRINUSE'
      ? `Port ${port} is already in use.`
      : `Could not listen on port ${port}: ${error.message}`;
  return new ListenError(port, code, message, { cause: error });
}
