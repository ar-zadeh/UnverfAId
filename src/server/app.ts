import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { AUTH_BASE_PATH } from '../shared/access.js';
import type { AccessService } from './access.js';
import { createAuthRouter } from './auth.js';
import type { Mode } from './config.js';
import { OriginPolicy } from './origin.js';
import { NO_TRUSTED_PROXIES, type TrustedProxies } from './proxy.js';
import type { SocketTicketStore } from './socket-tickets.js';

/**
 * What the server needs to admit accounts. When it is absent the server fails closed:
 * the account endpoints answer 503 and every WebSocket upgrade is refused. There is no
 * anonymous or mock-identity mode.
 */
export interface AccountsWiring {
  service: AccessService;
  tickets: SocketTicketStore;
  origins: OriginPolicy;
  /** Total time allowed for the checks of one upgrade. Default 8,000 ms. */
  handshakeDeadlineMs?: number;
}

/** Why a relay deployment cannot serve a player right now. */
export type ReadinessProblem = 'relay_unavailable' | 'worker_unavailable';

/** Resolves to null when ready, else to the reason. A rejection counts as `relay_unavailable`. */
export type ReadinessCheck = () => Promise<ReadinessProblem | null>;

export interface AppOptions {
  mode: Mode;
  /** Built client directory. Required in production mode unless `externalClient` is set. */
  clientDir?: string;
  /**
   * The client is served elsewhere, such as Vercel's CDN: no static files, no SPA fallback, and no
   * client build check in `/ready`.
   */
  externalClient?: boolean;
  /** An extra readiness check that runs after the built-in ones, such as the relay worker lease. */
  readiness?: ReadinessCheck;
  /** Reports whether the server has begun shutting down. Called once per request. */
  isStopping: () => boolean;
  accounts?: AccountsWiring;
  /**
   * Peers whose forwarded addresses Express believes (`req.ip`). Default: none, so forwarded headers
   * are ignored. The WebSocket path resolves client addresses with the same object.
   */
  trustedProxies?: TrustedProxies;
}

const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';
const HEALTH_OK_BODY = '{"status":"ok"}';
const HEALTH_STOPPING_BODY = '{"status":"stopping"}';
const READY_OK_BODY = '{"status":"ready"}';
const READY_STOPPING_BODY = '{"status":"stopping"}';
const READY_NO_BUILD_BODY = '{"status":"unavailable","reason":"client_build_missing"}';
const READY_NO_ACCOUNTS_BODY = '{"status":"unavailable","reason":"accounts_not_configured"}';
const NOT_FOUND_BODY = '{"error":"not_found"}';
const METHOD_NOT_ALLOWED_BODY = '{"error":"method_not_allowed"}';
const INTERNAL_ERROR_BODY = '{"error":"internal_error"}';
const BAD_REQUEST_BODY = '{"error":"bad_request"}';

function unavailableBody(problem: ReadinessProblem): string {
  return JSON.stringify({ status: 'unavailable', reason: problem });
}

/**
 * The browser routes that receive the single-page shell. `/` is served by the static handler.
 * Every other path is a file or an API, and a miss is a 404.
 */
export const CLIENT_ROUTES: readonly string[] = Object.freeze(['/', '/access-review']);

interface SafePath {
  /** Path before `?`, exactly as the client sent it. */
  raw: string;
  /** Raw path after percent-decoding. */
  decoded: string;
}

/**
 * Adds item 5 for production: traversal guard, static files from `clientDir`,
 * and the SPA fallback for the browser routes in CLIENT_ROUTES.
 * `etag` is off for static files and the fallback, so no ETag is sent. `send`
 * still sends Last-Modified and its default `Cache-Control: public, max-age=0`.
 * Because of Last-Modified, a conditional request can still get 304. An
 * `If-None-Match: *` request gets 304 for an existing file, as RFC 9110 defines.
 */
function mountProductionStatic(app: Express, clientDir: string): void {
  const root = path.resolve(clientDir);

  // The guard runs before any file lookup, for every method.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (readSafePath(req) === undefined) {
      sendJson(res, 400, BAD_REQUEST_BODY);
      return;
    }
    next();
  });

  // GET and HEAD only. Other methods and misses fall through (fallthrough: true).
  app.use(
    express.static(root, {
      index: 'index.html',
      redirect: false,
      dotfiles: 'ignore',
      fallthrough: true,
      etag: false,
    }),
  );

  // SPA fallback: only the browser routes in CLIENT_ROUTES receive index.html. Any other path that
  // static serving did not answer (a missing asset, an unknown route) falls through to the 404.
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }
    const safe = readSafePath(req);
    if (safe === undefined || !CLIENT_ROUTES.includes(safe.raw)) {
      next();
      return;
    }
    res.sendFile('index.html', { root, dotfiles: 'ignore', etag: false }, (err?: Error) => {
      if (err === undefined) {
        return;
      }
      // A missing index.html means the build is broken. Report it as a server error.
      const status = (err as { status?: unknown }).status;
      next(status === 404 ? undefined : err);
    });
  });
}

/**
 * Returns the raw and decoded request path, or undefined when the path must
 * be refused: a `..` segment in the raw or decoded path, a backslash or NUL
 * in either form, or a percent-decoding error. Reads `req.originalUrl`, which
 * keeps the client's target before any router rewrite.
 */
function readSafePath(req: Request): SafePath | undefined {
  const target = req.originalUrl;
  const queryAt = target.indexOf('?');
  const raw = queryAt === -1 ? target : target.slice(0, queryAt);
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return undefined;
  }
  if (hasDotDotSegment(raw) || hasDotDotSegment(decoded)) {
    return undefined;
  }
  if (hasForbiddenCharacter(raw) || hasForbiddenCharacter(decoded)) {
    return undefined;
  }
  return { raw, decoded };
}

function hasDotDotSegment(pathname: string): boolean {
  return pathname.split('/').some((segment) => segment === '..');
}

function hasForbiddenCharacter(pathname: string): boolean {
  return pathname.includes('\\') || pathname.includes('\0');
}

function isRegularFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/**
 * Creates a new Express application. Binds no port and starts no timer.
 * No request value (query, header, cookie, or body) establishes identity.
 */
export function createApp(options: AppOptions): Express {
  if (options.mode === 'production' && options.clientDir === undefined && options.externalClient !== true) {
    throw new TypeError('createApp: clientDir is required in production mode.');
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);
  app.set('env', options.mode);
  // Forwarded headers are believed only from configured proxies (`false` when none are configured).
  const proxies = options.trustedProxies ?? NO_TRUSTED_PROXIES;
  app.set('trust proxy', proxies.count === 0 ? false : (address: string) => proxies.isTrusted(address));

  // Item 2: evaluate the stopping state once per request and close the
  // connection after the response while stopping.
  app.use((_req: Request, res: Response, next: NextFunction) => {
    const stopping = options.isStopping();
    res.locals.stopping = stopping;
    if (stopping) {
      res.setHeader('Connection', 'close');
    }
    next();
  });

  // Item 3: health. The handlers read nothing from the request.
  app.get('/health', (_req: Request, res: Response) => {
    if (res.locals.stopping === true) {
      sendHealth(res, 503, HEALTH_STOPPING_BODY);
      return;
    }
    sendHealth(res, 200, HEALTH_OK_BODY);
  });
  app.all('/health', (_req: Request, res: Response) => {
    res.setHeader('Allow', 'GET, HEAD');
    sendJson(res, 405, METHOD_NOT_ALLOWED_BODY);
  });

  // Readiness: 200 only while the process can serve a player. A stopping server, a missing
  // production client build (checked on every request), missing account settings, and a failed
  // extra check (the relay worker lease) answer 503.
  const indexPath = options.clientDir === undefined ? undefined : path.resolve(options.clientDir, 'index.html');
  const checkBuild = options.mode === 'production' && options.externalClient !== true;
  app.get('/ready', (_req: Request, res: Response) => {
    if (res.locals.stopping === true) {
      sendHealth(res, 503, READY_STOPPING_BODY);
    } else if (checkBuild && (indexPath === undefined || !isRegularFile(indexPath))) {
      sendHealth(res, 503, READY_NO_BUILD_BODY);
    } else if (options.accounts === undefined) {
      sendHealth(res, 503, READY_NO_ACCOUNTS_BODY);
    } else if (options.readiness !== undefined) {
      options.readiness().then(
        (problem) => {
          sendHealth(res, problem === null ? 200 : 503, problem === null ? READY_OK_BODY : unavailableBody(problem));
        },
        () => {
          sendHealth(res, 503, unavailableBody('relay_unavailable'));
        },
      );
    } else {
      sendHealth(res, 200, READY_OK_BODY);
    }
  });
  app.all('/ready', (_req: Request, res: Response) => {
    res.setHeader('Allow', 'GET, HEAD');
    sendJson(res, 405, METHOD_NOT_ALLOWED_BODY);
  });

  // Accounts: the same router in every deployment. Unconfigured accounts answer 503.
  app.use(
    AUTH_BASE_PATH,
    createAuthRouter({
      service: options.accounts?.service ?? null,
      origins: options.accounts?.origins ?? new OriginPolicy({ publicUrl: null, allowHostOrigin: options.mode === 'development' }),
    }),
  );

  // Item 4: every method under /api and /api/... answers JSON 404.
  app.use('/api', (_req: Request, res: Response) => {
    sendJson(res, 404, NOT_FOUND_BODY);
  });

  // Item 5: production static serving, traversal guard, and SPA fallback.
  if (options.mode === 'production' && options.clientDir !== undefined) {
    mountProductionStatic(app, options.clientDir);
  }

  // Item 6: final JSON 404. In development this also answers GET /.
  app.use((_req: Request, res: Response) => {
    sendJson(res, 404, NOT_FOUND_BODY);
  });

  // Item 7: the error handler must keep four parameters for Express to treat it as one.
  app.use(handleError);

  return app;
}

/**
 * Writes a fixed JSON body with `res.end`. `res.send` is avoided because it
 * answers a 2xx request with 304 whenever `If-None-Match: *` is present, even
 * without an ETag. HEAD gets the same headers, including Content-Length, and
 * no body. The app does this itself so the rule holds for every HTTP adapter.
 */
function sendJson(res: Response, status: number, body: string): void {
  res.status(status);
  res.setHeader('Content-Type', JSON_CONTENT_TYPE);
  res.setHeader('Content-Length', Buffer.byteLength(body));
  if (res.req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(body);
}

function sendHealth(res: Response, status: number, body: string): void {
  res.setHeader('Cache-Control', 'no-store');
  sendJson(res, status, body);
}

function handleError(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  const message = err instanceof Error ? err.message : 'A non-Error value was thrown.';
  process.stderr.write(`Request failed: ${message}\n`);
  if (res.headersSent) {
    res.destroy();
    return;
  }
  sendJson(res, 500, INTERNAL_ERROR_BODY);
}
