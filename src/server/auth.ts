// The account router mounted at /api/auth (build/09 "Endpoints and errors").
// Every response is JSON with `Cache-Control: no-store`. A request is checked for origin, then
// authenticated from `Authorization: Bearer <session token>`, before any state changes. Bodies are
// limited to 2 KiB. Provider errors, tokens, and stack traces never reach a response.

import express, { Router, type NextFunction, type Request, type Response } from 'express';
import {
  AUTH_BODY_LIMIT_BYTES,
  AUTH_PATHS,
  DecisionBodySchema,
  ReviewOffsetSchema,
  TARGET_USER_ID_PATTERN,
} from '../shared/access.js';
import { AccessError, type Account, type AccessService } from './access.js';
import { canonicalOrigin, type OriginPolicy } from './origin.js';

export interface AuthRouterOptions {
  /** Null when accounts are not configured: known endpoints answer 503, nothing is anonymous. */
  service: AccessService | null;
  origins: OriginPolicy;
}

const UNCONFIGURED_MESSAGE = 'Account access is not configured on this server.';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function sendJson(res: Response, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.status(status);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Length', Buffer.byteLength(text));
  if (res.req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(text);
}

function sendError(res: Response, error: AccessError): void {
  sendJson(res, error.status, { error: error.code, message: error.message });
}

function bearerToken(request: Request): string | undefined {
  const header = request.headers.authorization;
  if (typeof header !== 'string') {
    return undefined;
  }
  const match = /^Bearer ([^\s]+)$/.exec(header);
  return match?.[1];
}

type Handler = (request: Request, res: Response, service: AccessService, account: Account) => Promise<void>;

/**
 * Builds the router. `/api/auth` is mounted by the caller, so paths here are relative.
 * Unknown paths answer JSON 404. A known path with another method answers 405.
 */
export function createAuthRouter(options: AuthRouterOptions): Router {
  const router = Router();

  // Origin policy and cache header run before authentication and before any body is read.
  router.use((request: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    const origin = request.headers.origin;
    const mutation = !SAFE_METHODS.has(request.method);
    const present = origin !== undefined;
    if (mutation || present) {
      const single = typeof origin === 'string' ? origin : undefined;
      if (single === undefined || canonicalOrigin(single) === null || !options.origins.isAllowed(single, request.headers.host)) {
        sendError(res, new AccessError('origin_not_allowed', 'This request origin is not allowed.'));
        return;
      }
    }
    next();
  });

  router.use(express.json({ limit: AUTH_BODY_LIMIT_BYTES, strict: true }));

  const route = (method: 'GET' | 'POST', path: string, handler: Handler): void => {
    const run = async (request: Request, res: Response): Promise<void> => {
      const service = options.service;
      if (service === null) {
        sendError(res, new AccessError('accounts_unavailable', UNCONFIGURED_MESSAGE));
        return;
      }
      try {
        const account = await service.authenticate(bearerToken(request));
        await handler(request, res, service, account);
      } catch (error) {
        if (error instanceof AccessError) {
          sendError(res, error);
          return;
        }
        process.stderr.write('Account request failed.\n');
        sendJson(res, 500, { error: 'internal_error', message: 'The request could not be completed.' });
      }
    };
    router.route(path).all((request: Request, res: Response) => {
      if (request.method === method || (method === 'GET' && request.method === 'HEAD')) {
        void run(request, res);
        return;
      }
      res.setHeader('Allow', method === 'GET' ? 'GET, HEAD' : method);
      sendJson(res, 405, { error: 'method_not_allowed', message: 'That method is not allowed here.' });
    });
  };

  route('GET', AUTH_PATHS.session, async (_request, res, _service, account) => {
    sendJson(res, 200, account.access);
  });

  route('POST', AUTH_PATHS.requestAccess, async (_request, res, service, account) => {
    sendJson(res, 200, await service.requestAccess(account));
  });

  route('POST', AUTH_PATHS.socketTicket, async (request, res, service, account) => {
    // The origin header is present and allowed: the policy ran first.
    const ticket = await service.issueTicket(account, request.headers.origin as string);
    sendJson(res, 200, { ticket });
  });

  route('GET', AUTH_PATHS.requests, async (request, res, service, account) => {
    if (!account.access.isOwner) {
      throw new AccessError('forbidden', 'Only the game owner can review access requests.');
    }
    const offset = ReviewOffsetSchema.safeParse(request.query.offset);
    if (!offset.success) {
      throw new AccessError('bad_request', 'The offset must be a nonnegative whole number.');
    }
    sendJson(res, 200, await service.listRequests(account, offset.data));
  });

  route('POST', AUTH_PATHS.decide, async (request, res, service, account) => {
    if (!account.access.isOwner) {
      throw new AccessError('forbidden', 'Only the game owner can review access requests.');
    }
    const userId = request.params.userId;
    if (typeof userId !== 'string' || !TARGET_USER_ID_PATTERN.test(userId)) {
      throw new AccessError('bad_request', 'The account identifier is not valid.');
    }
    const body = DecisionBodySchema.safeParse(request.body);
    if (!body.success) {
      throw new AccessError('bad_request', 'The decision must be "approved" or "denied".');
    }
    await service.decide(account, userId, body.data.decision);
    sendJson(res, 200, { ok: true });
  });

  // Unknown account endpoint: JSON 404, never the SPA document.
  router.use((_request: Request, res: Response) => {
    sendJson(res, 404, { error: 'not_found' });
  });

  // Body-parser failures and anything unexpected. Four parameters keep this an error handler.
  router.use((error: unknown, _request: Request, res: Response, _next: NextFunction) => {
    const type = (error as { type?: unknown } | null)?.type;
    if (type === 'entity.too.large') {
      sendError(res, new AccessError('payload_too_large', 'The request body is too large.'));
      return;
    }
    if (typeof type === 'string' && type.startsWith('entity.')) {
      sendError(res, new AccessError('bad_request', 'The request body is not valid JSON.'));
      return;
    }
    if (typeof type === 'string' && (type.startsWith('encoding.') || type === 'charset.unsupported')) {
      sendError(res, new AccessError('bad_request', 'The request body encoding is not supported.'));
      return;
    }
    process.stderr.write('Account request failed.\n');
    sendJson(res, 500, { error: 'internal_error', message: 'The request could not be completed.' });
  });

  return router;
}
