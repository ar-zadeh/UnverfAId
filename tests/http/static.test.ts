import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app.js';
import { useTmpDir } from '../helpers/tmp.js';
import { inject, injectRawTarget, type InjectedResponse } from '../helpers/inject.js';

const INDEX_HTML = '<!doctype html><html><head><title>Shell</title></head><body>SHELL-MARKER-7f3a</body></html>\n';
const INDEX_BYTES = Buffer.from(INDEX_HTML);
const APP_JS_BYTES = Buffer.from('console.log("APP-JS-MARKER-91c2");\n');
const STYLE_CSS_BYTES = Buffer.from('body { color: #123456; }\n');
const MODEL_BYTES = Buffer.from([0x67, 0x6c, 0x54, 0x46, 0x00, 0xff, 0x10, 0x00, 0xfe, 0x7f]);
const PACKAGE_SENTINEL = '{"name":"PKG-SENTINEL-5d1e"}';
const SECRET_SENTINEL = 'SECRET-SENTINEL-b82f';
const NOT_FOUND_BODY = '{"error":"not_found"}';
const BAD_REQUEST_BODY = '{"error":"bad_request"}';

const tmpDir = useTmpDir();

interface Fixture {
  /** The client directory the server serves from. */
  clientDir: string;
}

/**
 * Builds `<tmp>/client/` as the client directory. The sentinel files sit next
 * to it in `<tmp>/`, so any traversal that escapes the client directory would
 * return their content.
 */
function buildFixture(): Fixture {
  const base = tmpDir();
  const clientDir = path.join(base, 'client');
  fs.mkdirSync(path.join(clientDir, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(clientDir, 'models'), { recursive: true });
  fs.writeFileSync(path.join(clientDir, 'index.html'), INDEX_BYTES);
  fs.writeFileSync(path.join(clientDir, 'assets', 'app.js'), APP_JS_BYTES);
  fs.writeFileSync(path.join(clientDir, 'assets', 'style.css'), STYLE_CSS_BYTES);
  fs.writeFileSync(path.join(clientDir, 'models', 'x.glb'), MODEL_BYTES);
  fs.writeFileSync(path.join(base, 'package.json'), PACKAGE_SENTINEL);
  fs.writeFileSync(path.join(base, 'secret.txt'), SECRET_SENTINEL);
  return { clientDir };
}

function productionApp(clientDir: string): Express {
  return createApp({ mode: 'production', clientDir, isStopping: () => false });
}

function developmentApp(clientDir: string): Express {
  return createApp({ mode: 'development', clientDir, isStopping: () => false });
}

/**
 * Sends the target exactly as a Node HTTP server would receive it. light-my-request
 * first runs the URL through `new URL()`, which removes `..` segments and
 * decodes `%2e%2e`. Here `req.url` is set to the raw target before the app runs,
 * so the traversal guard sees the bytes the client sent.
 */
function getRawTarget(app: Express, rawTarget: string): Promise<InjectedResponse> {
  return injectRawTarget(app, rawTarget);
}

function expectNoSentinel(response: InjectedResponse): void {
  const body = response.rawPayload.toString('latin1');
  expect(body).not.toContain(PACKAGE_SENTINEL);
  expect(body).not.toContain(SECRET_SENTINEL);
}

describe('production static serving', () => {
  it('FND-PROD-01: GET of an existing nested JavaScript file returns 200, its exact bytes, and a JavaScript content type', async () => {
    const { clientDir } = buildFixture();
    const response = await inject(productionApp(clientDir), { method: 'GET', url: '/assets/app.js' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/^text\/javascript/);
    expect(response.rawPayload).toEqual(APP_JS_BYTES);
  });

  it('FND-PROD-01: GET of an existing CSS file returns text/css with exact bytes', async () => {
    const { clientDir } = buildFixture();
    const response = await inject(productionApp(clientDir), { method: 'GET', url: '/assets/style.css' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/^text\/css/);
    expect(response.rawPayload).toEqual(STYLE_CSS_BYTES);
  });

  it('FND-PROD-01: GET of a binary .glb file returns model/gltf-binary with every byte, including 0x00 and 0xff', async () => {
    const { clientDir } = buildFixture();
    const response = await inject(productionApp(clientDir), { method: 'GET', url: '/models/x.glb' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/^model\/gltf-binary/);
    expect(response.rawPayload).toEqual(MODEL_BYTES);
  });

  it('FND-PROD-01: a static response carries no ETag, a specific If-None-Match gets the bytes, and If-None-Match * gets 304 with no body', async () => {
    const { clientDir } = buildFixture();
    const app = productionApp(clientDir);
    const plain = await inject(app, { method: 'GET', url: '/assets/app.js' });
    expect(plain.statusCode).toBe(200);
    expect(plain.headers.etag).toBeUndefined();
    const specificTag = await inject(app, {
      method: 'GET',
      url: '/assets/app.js',
      headers: { 'If-None-Match': 'W/"not-issued-by-this-server"' },
    });
    expect(specificTag.statusCode).toBe(200);
    expect(specificTag.rawPayload).toEqual(APP_JS_BYTES);
    const anyRepresentation = await inject(app, {
      method: 'GET',
      url: '/assets/app.js',
      headers: { 'If-None-Match': '*' },
    });
    expect(anyRepresentation.statusCode).toBe(304);
    expect(anyRepresentation.rawPayload.length).toBe(0);
  });

  it('FND-PROD-02: GET / returns 200, text/html, and the exact bytes of index.html', async () => {
    const { clientDir } = buildFixture();
    const response = await inject(productionApp(clientDir), { method: 'GET', url: '/' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/^text\/html/);
    expect(response.rawPayload).toEqual(INDEX_BYTES);
  });

  it('FND-PROD-05: GET / in development with the same client directory returns 404 JSON, not index.html', async () => {
    const { clientDir } = buildFixture();
    const response = await inject(developmentApp(clientDir), { method: 'GET', url: '/' });
    expect(response.statusCode).toBe(404);
    expect(response.payload).toBe(NOT_FOUND_BODY);
  });

  it('FND-PROD-05: GET of a static file in development returns 404 JSON, not the file', async () => {
    const { clientDir } = buildFixture();
    const response = await inject(developmentApp(clientDir), { method: 'GET', url: '/assets/app.js' });
    expect(response.statusCode).toBe(404);
    expect(response.payload).toBe(NOT_FOUND_BODY);
  });
});

describe('production health', () => {
  it('FND-PROD-07: GET /health matches development in status, content type, cache control, and body', async () => {
    const { clientDir } = buildFixture();
    const production = await inject(productionApp(clientDir), { method: 'GET', url: '/health' });
    const development = await inject(developmentApp(clientDir), { method: 'GET', url: '/health' });
    expect(production.statusCode).toBe(development.statusCode);
    expect(production.headers['content-type']).toBe(development.headers['content-type']);
    expect(production.headers['cache-control']).toBe(development.headers['cache-control']);
    expect(production.rawPayload).toEqual(development.rawPayload);
    expect(production.payload).toBe('{"status":"ok"}');
  });

  it('FND-PROD-07: a file named health in the client directory does not change GET /health', async () => {
    const { clientDir } = buildFixture();
    fs.writeFileSync(path.join(clientDir, 'health'), 'STATIC-HEALTH-FILE');
    const response = await inject(productionApp(clientDir), { method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.payload).toBe('{"status":"ok"}');
  });
});

describe('production SPA fallback', () => {
  it('FND-PROD-08: GET /access-review returns 200, text/html, and the exact bytes of index.html', async () => {
    const { clientDir } = buildFixture();
    const response = await inject(productionApp(clientDir), { method: 'GET', url: '/access-review' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/^text\/html/);
    expect(response.rawPayload).toEqual(INDEX_BYTES);
  });

  it('FND-PROD-08: HEAD /access-review returns 200 with no body', async () => {
    const { clientDir } = buildFixture();
    const response = await inject(productionApp(clientDir), { method: 'HEAD', url: '/access-review' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toMatch(/^text\/html/);
    expect(response.rawPayload.length).toBe(0);
  });

  it('FND-PROD-08: POST /access-review is not answered with index.html and returns 404 JSON', async () => {
    const { clientDir } = buildFixture();
    const response = await inject(productionApp(clientDir), {
      method: 'POST',
      url: '/access-review',
      payload: 'x',
    });
    expect(response.statusCode).toBe(404);
    expect(response.payload).toBe(NOT_FOUND_BODY);
  });

  it('FND-PROD-08, FND-OD-10: an extensionless path that is not a client route returns 404 JSON, not index.html', async () => {
    const { clientDir } = buildFixture();
    const app = productionApp(clientDir);
    for (const url of ['/apix', '/lobby', '/access-review/', '/access-review/x']) {
      const response = await inject(app, { method: 'GET', url });
      expect(response.statusCode, url).toBe(404);
      expect(response.payload, url).toBe(NOT_FOUND_BODY);
    }
  });

  it('FND-PROD-08: a query string does not change which routes receive index.html', async () => {
    const { clientDir } = buildFixture();
    const app = productionApp(clientDir);
    const review = await inject(app, { method: 'GET', url: '/access-review?user=user_abc' });
    expect(review.statusCode).toBe(200);
    expect(review.rawPayload).toEqual(INDEX_BYTES);
    const other = await inject(app, { method: 'GET', url: '/lobby?x=/access-review' });
    expect(other.statusCode).toBe(404);
  });

  it('FND-OD-10: GET /api/x in production returns 404 JSON, never index.html', async () => {
    const { clientDir } = buildFixture();
    const response = await inject(productionApp(clientDir), { method: 'GET', url: '/api/x' });
    expect(response.statusCode).toBe(404);
    expect(response.payload).toBe(NOT_FOUND_BODY);
  });

  it('FND-PROD-03, FND-OD-10: GET /assets/missing.js returns 404 JSON, not index.html, and the server keeps answering', async () => {
    const { clientDir } = buildFixture();
    const app = productionApp(clientDir);
    const missing = await inject(app, { method: 'GET', url: '/assets/missing.js' });
    expect(missing.statusCode).toBe(404);
    expect(missing.payload).toBe(NOT_FOUND_BODY);
    expect(missing.rawPayload).not.toEqual(INDEX_BYTES);
    const health = await inject(app, { method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
  });

  it('FND-PROD-03: a missing file with a dot followed by a character is 404, and so is a dot with nothing after it', async () => {
    const { clientDir } = buildFixture();
    const app = productionApp(clientDir);
    const withExtension = await inject(app, { method: 'GET', url: '/models/missing.glb' });
    expect(withExtension.statusCode).toBe(404);
    const trailingDot = await inject(app, { method: 'GET', url: '/access-review.' });
    expect(trailingDot.statusCode).toBe(404);
    expect(trailingDot.payload).toBe(NOT_FOUND_BODY);
  });
});

describe('production traversal guard', () => {
  const TRAVERSAL_TARGETS = [
    '/../package.json',
    '/%2e%2e%2fpackage.json',
    '/%2e%2e/package.json',
    '/a/%2e%2e/%2e%2e/package.json',
    '/..%5cpackage.json',
    '/../secret.txt',
    '/%2e%2e%2f%2e%2e%2fsecret.txt',
    '/assets/..%2f..%2fpackage.json',
    '/..\\package.json',
    '/%00',
    '/assets/app.js%00.html',
    '/%E0%A4%A',
    '/%',
  ];

  for (const target of TRAVERSAL_TARGETS) {
    it(`FND-PROD-06: GET ${JSON.stringify(target)} returns 400 bad_request and no sentinel content`, async () => {
      const { clientDir } = buildFixture();
      const response = await getRawTarget(productionApp(clientDir), target);
      expect(response.statusCode).toBe(400);
      expect(response.payload).toBe(BAD_REQUEST_BODY);
      expectNoSentinel(response);
    });
  }

  it('FND-PROD-06: a traversal request with a query string is still refused', async () => {
    const { clientDir } = buildFixture();
    const response = await getRawTarget(productionApp(clientDir), '/%2e%2e%2fpackage.json?x=1');
    expect(response.statusCode).toBe(400);
    expectNoSentinel(response);
  });

  it('FND-PROD-06: a path the URL parser normalises to /package.json returns 4xx and no sentinel content', async () => {
    const { clientDir } = buildFixture();
    const response = await inject(productionApp(clientDir), { method: 'GET', url: '/../package.json' });
    expect(response.statusCode).toBeGreaterThanOrEqual(400);
    expect(response.statusCode).toBeLessThan(500);
    expectNoSentinel(response);
  });

  it('FND-PROD-06: a legitimate nested file still returns 200 when the request is raw (contrast to the refused traversal)', async () => {
    const { clientDir } = buildFixture();
    const response = await getRawTarget(productionApp(clientDir), '/assets/app.js');
    expect(response.statusCode).toBe(200);
    expect(response.rawPayload).toEqual(APP_JS_BYTES);
  });

  it('FND-PROD-06: a segment that merely starts with two dots is a file name, not traversal, and returns 404', async () => {
    const { clientDir } = buildFixture();
    const response = await getRawTarget(productionApp(clientDir), '/assets/..app.js');
    expect(response.statusCode).toBe(404);
    expect(response.payload).toBe(NOT_FOUND_BODY);
    expectNoSentinel(response);
  });

  it('FND-PROD-06: the guard applies to POST, so a traversal POST is 400 and not a method 404', async () => {
    const { clientDir } = buildFixture();
    const response = await inject(productionApp(clientDir), {
      method: 'POST',
      url: '/%2e%2e%2fpackage.json',
      payload: 'x',
    });
    expect(response.statusCode).toBe(400);
    expect(response.payload).toBe(BAD_REQUEST_BODY);
  });
});
