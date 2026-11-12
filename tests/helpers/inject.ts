import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Express } from 'express';
import { inject as injectRequest, type Response as InjectedResponse } from 'light-my-request';

export interface InjectRequest {
  method: string;
  url: string;
  headers?: Record<string, string>;
  payload?: string;
}

export type { InjectedResponse };

/** Express's internal dispatch entry point. Typed here because the public Express type omits it. */
interface ExpressHandle {
  handle(req: IncomingMessage, res: ServerResponse, callback?: (err?: unknown) => void): void;
}

/**
 * Per-app cache. Keys are the light-my-request prototypes of the request and
 * response objects, so each light-my-request version gets its own compatible view.
 */
interface ViewCache {
  readonly byRequestProto: WeakMap<object, WeakMap<object, Express>>;
}

const viewCaches = new WeakMap<Express, ViewCache>();

/**
 * Returns an object that inherits from `app` and overrides `request` and
 * `response` with objects whose prototypes are light-my-request's classes. The
 * injected request therefore keeps light-my-request's stream implementation,
 * which the body test in tests/http/inject-isolation.test.ts checks.
 *
 * The request prototype copies every own property of Express's shared `req`
 * object, so Express's getters (`query`, `protocol`, and so on) still work.
 * It also gets an own `app` property. Only new objects are created here. No
 * shared prototype is changed.
 */
function viewFor(app: Express, reqProto: object, resProto: object): Express {
  let cache = viewCaches.get(app);
  if (cache === undefined) {
    cache = { byRequestProto: new WeakMap() };
    viewCaches.set(app, cache);
  }
  let byResponse = cache.byRequestProto.get(reqProto);
  if (byResponse === undefined) {
    byResponse = new WeakMap();
    cache.byRequestProto.set(reqProto, byResponse);
  }
  const cached = byResponse.get(resProto);
  if (cached !== undefined) {
    return cached;
  }

  const expressRequest = Object.getPrototypeOf(app.request) as object;
  const expressResponse = Object.getPrototypeOf(app.response) as object;
  const requestView = Object.create(reqProto, {
    ...Object.getOwnPropertyDescriptors(expressRequest),
    app: { value: app, writable: true, enumerable: true, configurable: true },
  });
  const responseView = Object.create(resProto, {
    ...Object.getOwnPropertyDescriptors(expressResponse),
    app: { value: app, writable: true, enumerable: true, configurable: true },
  });
  const view = Object.create(app, {
    request: { value: requestView, writable: true, enumerable: true, configurable: true },
    response: { value: responseView, writable: true, enumerable: true, configurable: true },
  }) as Express;
  byResponse.set(resProto, view);
  return view;
}

/**
 * Builds the light-my-request dispatch function for one app. When `rawTarget`
 * is given, the request's `url` is replaced with it before the app sees the
 * request, so the app receives the target bytes unchanged.
 */
function dispatchFor(app: Express, rawTarget?: string): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    if (rawTarget !== undefined) {
      req.url = rawTarget;
    }
    const view = viewFor(
      app,
      Object.getPrototypeOf(req) as object,
      Object.getPrototypeOf(res) as object,
    ) as Express & ExpressHandle;
    view.handle(req, res);
  };
}

/**
 * Runs one request through an Express app in memory. No port is opened.
 * The returned response exposes `statusCode`, `headers`, `payload`, and `rawPayload`.
 *
 * The app is never passed to light-my-request directly. Its Express-specific
 * branch rewrites the prototypes of Express's shared `req` and `res` objects for
 * every app in the process, which breaks later real-socket requests. The
 * dispatch function below has no `request` property, so that branch is skipped.
 */
export async function inject(app: Express, request: InjectRequest): Promise<InjectedResponse> {
  const response = await injectRequest(dispatchFor(app) as never, {
    method: request.method,
    url: request.url,
    headers: request.headers,
    payload: request.payload,
  });
  return response;
}

export interface InjectRawTargetOptions {
  /** Defaults to GET. */
  method?: string;
  headers?: Record<string, string>;
  payload?: string;
}

/**
 * Like `inject`, but the app receives `rawTarget` byte for byte in `req.url`.
 * light-my-request normally runs the URL through `new URL()`, which removes `..`
 * segments and decodes `%2e%2e`. A real Node socket delivers the target
 * unchanged, so tests that check traversal handling need this function. The
 * target may include a query string. It goes through the same isolated view
 * dispatch as `inject`, so no shared prototype changes.
 */
export async function injectRawTarget(
  app: Express,
  rawTarget: string,
  options: InjectRawTargetOptions = {},
): Promise<InjectedResponse> {
  return injectRequest(dispatchFor(app, rawTarget) as never, {
    method: options.method ?? 'GET',
    url: '/',
    headers: options.headers,
    payload: options.payload,
  });
}
