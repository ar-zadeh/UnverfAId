// Feature: 00-foundation, Property 12: API paths are always JSON 404
import fs from 'node:fs';
import path from 'node:path';
import express, { type Express } from 'express';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createApp, type AppOptions } from '../../src/server/app.js';
import { useTmpDir } from '../helpers/tmp.js';
import { inject, injectRawTarget, type InjectedResponse } from '../helpers/inject.js';

type Mode = AppOptions['mode'];

interface RawRequest {
  method: string;
  /** Target sent as-is, including dot-segment escapes such as `%2e%2e`. */
  url: string;
  headers?: Record<string, string>;
}

/**
 * Like `inject`, but the app receives the target byte for byte. light-my-request
 * resolves `%2e%2e` into `/` before the app runs, which a real socket does not
 * do. `injectRawTarget` sets `req.url` to the target before dispatch.
 */
function injectRaw(app: Express, request: RawRequest): Promise<InjectedResponse> {
  return injectRawTarget(app, request.url, { method: request.method, headers: request.headers });
}

const INDEX_BYTES = Buffer.from(
  '<!doctype html><html><head><title>Shell</title></head><body>SHELL-MARKER-4c6d</body></html>\n',
);
const API_INDEX_BYTES = Buffer.from('API-INDEX-MARKER-0a1b\n');
const API_JSON_BYTES = Buffer.from('{"marker":"API-JSON-MARKER-2e3f"}\n');
const API_DATA_BYTES = Buffer.from('API-DATA-MARKER-8d9c\n');
const FORBIDDEN_BODIES = [INDEX_BYTES, API_INDEX_BYTES, API_JSON_BYTES, API_DATA_BYTES];

const BASE_METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const;
const EXTRA_METHODS = ['TRACE', 'PROPFIND', 'QUERY', 'LINK'] as const;

const tmpDir = useTmpDir();

/**
 * Builds a client directory with `index.html` at its root. The `api/` subtree
 * holds files whose names match the API paths. A production app that served
 * static files under `/api` would return one of their markers.
 */
function buildClientDir(): string {
  const clientDir = path.join(tmpDir(), 'client');
  fs.mkdirSync(path.join(clientDir, 'api'), { recursive: true });
  fs.writeFileSync(path.join(clientDir, 'index.html'), INDEX_BYTES);
  fs.writeFileSync(path.join(clientDir, 'api', 'index.html'), API_INDEX_BYTES);
  fs.writeFileSync(path.join(clientDir, 'api', 'x.json'), API_JSON_BYTES);
  fs.writeFileSync(path.join(clientDir, 'api', 'data'), API_DATA_BYTES);
  return clientDir;
}

function buildApp(mode: Mode, clientDir: string, stopping: boolean): ReturnType<typeof createApp> {
  return createApp({ mode, clientDir, isStopping: () => stopping });
}

function isPlainObject(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Asserts the JSON 404 contract from FND-HTTP-06 for one response. */
function assertJsonNotFound(response: InjectedResponse, method: string): void {
  expect(response.statusCode).toBe(404);
  expect(response.headers['content-type']).toMatch(/^application\/json/);
  if (method === 'HEAD') {
    // A HEAD response has no body. Content-Length still shows the real payload size.
    expect(Number(response.headers['content-length'])).toBeGreaterThan(0);
    expect(response.rawPayload.length).toBe(0);
    return;
  }
  // A vacuous 404 (empty body) must fail here, before the JSON shape check.
  expect(response.rawPayload.length).toBeGreaterThan(0);
  const parsed: unknown = JSON.parse(response.payload);
  expect(isPlainObject(parsed)).toBe(true);
  for (const forbidden of FORBIDDEN_BODIES) {
    expect(response.rawPayload.equals(forbidden)).toBe(false);
  }
}

// Visible ASCII only, as HTTP header values allow.
const headerValue = fc.stringMatching(/^[!-~]{1,24}$/);
const tokenValue = fc.stringMatching(/^[A-Za-z0-9._~-]{1,24}$/);

// Clean segments never equal "." or "..", because the client library normalises those.
const cleanSegment = fc
  .stringMatching(/^[A-Za-z0-9._~-]{1,8}$/)
  .filter((segment) => segment !== '.' && segment !== '..');
const encodedSegment = fc.constantFrom('%20', '%2F', 'a%20b', '%2e%2e', '%2E%2E', '%2e', '%00');
const segment = fc.oneof(cleanSegment, encodedSegment);

const pathGen = fc
  .tuple(fc.array(segment, { minLength: 0, maxLength: 4 }), fc.boolean())
  .map(([segments, trailingSlash]) => {
    if (segments.length === 0) {
      return trailingSlash ? '/api/' : '/api';
    }
    return '/api/' + segments.join('/') + (trailingSlash ? '/' : '');
  });

const identityKeyGen = fc.constantFrom('owner', 'role', 'userId', 'approved', 'admin');
const queryGen = fc
  .array(fc.tuple(identityKeyGen, headerValue.map((v) => v.replace(/[&=#%+ ]/g, 'x'))), {
    minLength: 0,
    maxLength: 3,
  })
  .map((pairs) => (pairs.length === 0 ? '' : '?' + pairs.map(([k, v]) => `${k}=${v}`).join('&')));

const methodGen = fc.constantFrom(...BASE_METHODS, ...EXTRA_METHODS);

/** Identity-claiming headers. Each one is present or absent independently. */
const identityHeadersGen = fc
  .record({
    'X-User-Id': fc.option(headerValue, { nil: undefined }),
    'X-Role': fc.option(headerValue, { nil: undefined }),
    'X-Owner': fc.option(headerValue, { nil: undefined }),
    'X-Approved': fc.option(headerValue, { nil: undefined }),
    Authorization: fc.option(tokenValue.map((t) => `Bearer ${t}`), { nil: undefined }),
    Cookie: fc.option(tokenValue.map((t) => `session=${t}`), { nil: undefined }),
  })
  .map((record) => compact(record));

const acceptGen = fc.option(fc.constant('text/html'), { nil: undefined }).map((value) => compact({ Accept: value }));

const stoppingGen = fc.boolean();

const requestGen = fc.record({
  method: methodGen,
  path: pathGen,
  query: queryGen,
  identity: identityHeadersGen,
  accept: acceptGen,
  stopping: stoppingGen,
});

/** Drops undefined and null entries so each header map holds only real values. */
function compact(record: Record<string, string | null | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined && value !== null) {
      out[key] = value;
    }
  }
  return out;
}

function propertyFor(mode: Mode, clientDir: string) {
  return fc.asyncProperty(requestGen, async (req) => {
    const app = buildApp(mode, clientDir, req.stopping);

    const claimed = await injectRaw(app, {
      method: req.method,
      url: req.path + req.query,
      headers: { ...req.accept, ...req.identity },
    });
    assertJsonNotFound(claimed, req.method);

    // FND-SEC-05: the same request without identity headers and query keys gets the same answer.
    const baseline = await injectRaw(app, {
      method: req.method,
      url: req.path,
      headers: req.accept,
    });
    assertJsonNotFound(baseline, req.method);
    expect(claimed.statusCode).toBe(baseline.statusCode);
    expect(claimed.rawPayload.equals(baseline.rawPayload)).toBe(true);
  });
}

describe('Property 12: API paths are always JSON 404', () => {
  it('FND-HTTP-06, FND-SEC-05: in development, every method on /api or /api/... answers JSON 404 with the same result as its baseline', async () => {
    const clientDir = buildClientDir();
    await fc.assert(propertyFor('development', clientDir), { numRuns: 100 });
  });

  it('FND-HTTP-06, FND-SEC-05: in production, every method on /api or /api/... answers JSON 404 with the same result as its baseline', async () => {
    const clientDir = buildClientDir();
    await fc.assert(propertyFor('production', clientDir), { numRuns: 100 });
  });

  it('FND-HTTP-06: contrast, production serves index.html for / and /access-review while /api, /api/, and /apix stay JSON 404', async () => {
    const clientDir = buildClientDir();
    const app = buildApp('production', clientDir, false);

    const root = await inject(app, { method: 'GET', url: '/' });
    expect(root.statusCode).toBe(200);
    expect(root.rawPayload.equals(INDEX_BYTES)).toBe(true);

    const review = await inject(app, { method: 'GET', url: '/access-review' });
    expect(review.statusCode).toBe(200);
    expect(review.rawPayload.equals(INDEX_BYTES)).toBe(true);

    for (const url of ['/api', '/api/', '/apix']) {
      const response = await inject(app, { method: 'GET', url });
      assertJsonNotFound(response, 'GET');
    }
  });

  it('FND-HTTP-06: contrast, production /api paths never return the client files that sit under api/', async () => {
    const clientDir = buildClientDir();
    const app = buildApp('production', clientDir, false);

    for (const url of ['/api/index.html', '/api/x.json', '/api/data']) {
      const response = await inject(app, { method: 'GET', url });
      assertJsonNotFound(response, 'GET');
    }
  });
});
