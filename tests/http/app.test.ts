import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/server/app.js';
import { useTmpDir } from '../helpers/tmp.js';
import { inject } from '../helpers/inject.js';

const SHELL_HTML = '<!doctype html><html><head><title>Shell marker</title></head><body>index</body></html>';
const IDENTITY_HEADERS = { 'X-User-Id': 'owner-1', 'X-Role': 'admin' };
const SECRET_MESSAGE = 'secret-path C:\\AIAgainstHumanity\\src\\server\\app.ts';

const tmpDir = useTmpDir();

function developmentApp(isStopping: () => boolean = () => false) {
  return createApp({ mode: 'development', isStopping });
}

function clientDirWithShell(): string {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'index.html'), SHELL_HTML);
  return dir;
}

/** Throws once with `message`, then reports accepting connections. */
function failOnce(message: string): () => boolean {
  let armed = true;
  return () => {
    if (armed) {
      armed = false;
      throw new Error(message);
    }
    return false;
  };
}

describe('GET /health', () => {
  it('FND-HTTP-02, FND-TEST-02: GET returns 200, JSON, no-store, and the exact ok body', async () => {
    const response = await inject(developmentApp(), { method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.payload).toBe('{"status":"ok"}');
  });

  it('FND-HTTP-02: HEAD returns 200 with the same headers and no body, while GET in the same test has a body', async () => {
    const app = developmentApp();
    const head = await inject(app, { method: 'HEAD', url: '/health' });
    const get = await inject(app, { method: 'GET', url: '/health' });
    expect(head.statusCode).toBe(200);
    expect(head.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(head.headers['cache-control']).toBe('no-store');
    expect(head.payload).toBe('');
    expect(get.payload).toBe('{"status":"ok"}');
  });

  it('FND-HTTP-02, FND-TEST-02: stopping gives 503, JSON, no-store, and the exact stopping body, while accepting gives 200 on the same app', async () => {
    let stopping = false;
    const app = developmentApp(() => stopping);

    const accepting = await inject(app, { method: 'GET', url: '/health' });
    stopping = true;
    const stopped = await inject(app, { method: 'GET', url: '/health' });

    expect(accepting.statusCode).toBe(200);
    expect(stopped.statusCode).toBe(503);
    expect(stopped.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(stopped.headers['cache-control']).toBe('no-store');
    expect(stopped.payload).toBe('{"status":"stopping"}');
  });

  it('FND-HTTP-02: HEAD while stopping gives 503 with no body; stopping sets Connection: close, accepting does not', async () => {
    const stoppingApp = developmentApp(() => true);
    const acceptingApp = developmentApp(() => false);

    const head = await inject(stoppingApp, { method: 'HEAD', url: '/health' });
    const stoppingGet = await inject(stoppingApp, { method: 'GET', url: '/health' });
    const acceptingGet = await inject(acceptingApp, { method: 'GET', url: '/health' });

    expect(head.statusCode).toBe(503);
    expect(head.payload).toBe('');
    expect(stoppingGet.headers.connection).toBe('close');
    expect(acceptingGet.headers.connection).not.toBe('close');
  });

  it('FND-HTTP-03, FND-SEC-05: query values and identity-claiming headers leave status, headers, and body unchanged', async () => {
    const app = developmentApp();
    const plain = await inject(app, { method: 'GET', url: '/health' });
    const claimed = await inject(app, {
      method: 'GET',
      url: '/health?owner=1&role=admin',
      headers: IDENTITY_HEADERS,
    });

    expect(claimed.statusCode).toBe(plain.statusCode);
    expect(claimed.headers['content-type']).toBe(plain.headers['content-type']);
    expect(claimed.headers['cache-control']).toBe(plain.headers['cache-control']);
    expect(claimed.payload).toBe(plain.payload);
    expect(claimed.payload).toBe('{"status":"ok"}');
  });

  it('FND-HTTP-03, FND-SEC-05: identity claims cannot change the stopping answer', async () => {
    const app = developmentApp(() => true);
    const plain = await inject(app, { method: 'GET', url: '/health' });
    const claimed = await inject(app, {
      method: 'GET',
      url: '/health?owner=1',
      headers: IDENTITY_HEADERS,
    });

    expect(claimed.statusCode).toBe(503);
    expect(claimed.payload).toBe(plain.payload);
    expect(claimed.payload).toBe('{"status":"stopping"}');
  });

  it('FND-HTTP-02: conditional request headers cannot turn health into 304', async () => {
    const app = developmentApp();
    const star = await inject(app, {
      method: 'GET',
      url: '/health',
      headers: { 'If-None-Match': '*' },
    });
    const dated = await inject(app, {
      method: 'GET',
      url: '/health',
      headers: { 'If-Modified-Since': 'Wed, 21 Oct 2099 07:28:00 GMT' },
    });

    expect(star.statusCode).toBe(200);
    expect(star.payload).toBe('{"status":"ok"}');
    expect(dated.statusCode).toBe(200);
    expect(dated.payload).toBe('{"status":"ok"}');
  });
});

describe('other methods on /health', () => {
  it('FND-HTTP-07: POST returns 405 with Allow GET, HEAD, JSON, and a method_not_allowed body, while GET returns 200', async () => {
    const app = developmentApp();
    const post = await inject(app, { method: 'POST', url: '/health' });
    const get = await inject(app, { method: 'GET', url: '/health' });

    expect(post.statusCode).toBe(405);
    expect(post.headers.allow).toBe('GET, HEAD');
    expect(post.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(post.payload).toBe('{"error":"method_not_allowed"}');
    expect(get.statusCode).toBe(200);
  });

  it('FND-HTTP-07: DELETE and PUT return 405 with the same Allow header, while HEAD returns 200', async () => {
    const app = developmentApp();
    const del = await inject(app, { method: 'DELETE', url: '/health' });
    const put = await inject(app, { method: 'PUT', url: '/health' });
    const head = await inject(app, { method: 'HEAD', url: '/health' });

    expect(del.statusCode).toBe(405);
    expect(put.statusCode).toBe(405);
    expect(del.headers.allow).toBe('GET, HEAD');
    expect(put.headers.allow).toBe('GET, HEAD');
    expect(head.statusCode).toBe(200);
  });
});

describe('/api routes', () => {
  it('FND-HTTP-06: GET /api and DELETE /api/x return JSON 404 with a not_found body', async () => {
    const app = developmentApp();
    const root = await inject(app, { method: 'GET', url: '/api' });
    const nested = await inject(app, { method: 'DELETE', url: '/api/x' });

    expect(root.statusCode).toBe(404);
    expect(root.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(root.payload).toBe('{"error":"not_found"}');
    expect(nested.statusCode).toBe(404);
    expect(nested.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(nested.payload).toBe('{"error":"not_found"}');
  });

  it.each(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'])(
    'FND-HTTP-06: %s /api/x returns JSON 404 and never the shell document',
    async (method) => {
      const app = createApp({
        mode: 'development',
        clientDir: clientDirWithShell(),
        isStopping: () => false,
      });
      const response = await inject(app, { method, url: '/api/x' });
      expect(response.statusCode).toBe(404);
      expect(response.headers['content-type']).toBe('application/json; charset=utf-8');
      expect(response.payload).not.toContain('Shell marker');
    },
  );

  it('FND-HTTP-06: /apix is not under /api and gets the final 404, while /health on the same app gets 200', async () => {
    const app = developmentApp();
    const apix = await inject(app, { method: 'GET', url: '/apix' });
    const health = await inject(app, { method: 'GET', url: '/health' });

    expect(apix.statusCode).toBe(404);
    expect(apix.payload).toBe('{"error":"not_found"}');
    expect(health.statusCode).toBe(200);
  });

  it('FND-SEC-05, FND-HTTP-06: identity claims on /api/x give the same 404 as a plain request', async () => {
    const app = developmentApp();
    const plain = await inject(app, { method: 'GET', url: '/api/x' });
    const claimed = await inject(app, {
      method: 'GET',
      url: '/api/x?owner=1',
      headers: IDENTITY_HEADERS,
    });

    expect(claimed.statusCode).toBe(plain.statusCode);
    expect(claimed.payload).toBe(plain.payload);
    expect(claimed.payload).toBe('{"error":"not_found"}');
  });
});

describe('development fallback', () => {
  it('FND-PROD-05: GET / returns 404 even when a client directory with index.html is supplied', async () => {
    const dir = clientDirWithShell();
    expect(fs.readFileSync(path.join(dir, 'index.html'), 'utf8')).toContain('Shell marker');

    const app = createApp({ mode: 'development', clientDir: dir, isStopping: () => false });
    const response = await inject(app, { method: 'GET', url: '/' });

    expect(response.statusCode).toBe(404);
    expect(response.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(response.payload).toBe('{"error":"not_found"}');
    expect(response.payload).not.toContain('Shell marker');
  });

  it('FND-PROD-05: the same supplied client directory does not stop GET /health from answering 200', async () => {
    const app = createApp({
      mode: 'development',
      clientDir: clientDirWithShell(),
      isStopping: () => false,
    });
    const root = await inject(app, { method: 'GET', url: '/' });
    const health = await inject(app, { method: 'GET', url: '/health' });

    expect(root.statusCode).toBe(404);
    expect(health.statusCode).toBe(200);
    expect(health.payload).toBe('{"status":"ok"}');
  });
});

describe('factory', () => {
  it('FND-HTTP-01: two calls return distinct apps with independent state and add no active resources', async () => {
    const before = process.getActiveResourcesInfo().length;

    const first = createApp({ mode: 'development', isStopping: () => true });
    const second = createApp({ mode: 'development', isStopping: () => false });

    const after = process.getActiveResourcesInfo().length;
    expect(after).toBe(before);
    expect(first).not.toBe(second);

    const firstResponse = await inject(first, { method: 'GET', url: '/health' });
    const secondResponse = await inject(second, { method: 'GET', url: '/health' });
    expect(firstResponse.statusCode).toBe(503);
    expect(secondResponse.statusCode).toBe(200);
  });

  it('FND-HTTP-01: production mode without clientDir is rejected, and with clientDir it is accepted', () => {
    expect(() => createApp({ mode: 'production', isStopping: () => false })).toThrow(TypeError);
    expect(() =>
      createApp({ mode: 'production', clientDir: clientDirWithShell(), isStopping: () => false }),
    ).not.toThrow();
  });
});

describe('error handler', () => {
  it('FND-HTTP-09: a throwing dependency gives 500 JSON with no detail, logs the message to stderr, and later requests still work', async () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const app = developmentApp(failOnce(SECRET_MESSAGE));

    const failed = await inject(app, { method: 'GET', url: '/health' });
    const later = await inject(app, { method: 'GET', url: '/health' });

    expect(failed.statusCode).toBe(500);
    expect(failed.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(failed.payload).toBe('{"error":"internal_error"}');
    expect(failed.payload).not.toContain('secret-path');
    expect(failed.payload).not.toContain('app.ts');
    expect(failed.payload).not.toContain('at ');

    const logged = stderr.mock.calls.map((call) => String(call[0])).join('');
    expect(logged).toContain(SECRET_MESSAGE);

    expect(later.statusCode).toBe(200);
    expect(later.payload).toBe('{"status":"ok"}');
  });

  it('FND-HTTP-09: the 500 answer also covers /api routes and differs from a normal 404 by status', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const app = developmentApp(failOnce(SECRET_MESSAGE));

    const failed = await inject(app, { method: 'GET', url: '/api/x' });
    const normal = await inject(app, { method: 'GET', url: '/api/x' });

    expect(failed.statusCode).toBe(500);
    expect(failed.payload).toBe('{"error":"internal_error"}');
    expect(normal.statusCode).toBe(404);
    expect(normal.payload).toBe('{"error":"not_found"}');
  });
});
