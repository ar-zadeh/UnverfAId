import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { inject as injectRaw } from 'light-my-request';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app.js';
import { createServer } from '../../src/server/server.js';
import { inject, injectRawTarget } from '../helpers/inject.js';
import { httpRequest } from '../helpers/server.js';
import { useTmpDir } from '../helpers/tmp.js';

// Requirements under test: FND-TEST-02, FND-TEST-08, FND-HTTP-02.
// Every test in this file runs in random order (describe.shuffle). None of them may depend on
// another test having run first. Every server and socket is closed in afterEach.

const tmpDir = useTmpDir();

type Cleanup = () => Promise<unknown>;
const cleanups: Cleanup[] = [];

afterEach(async () => {
  const results = await Promise.allSettled(cleanups.splice(0).reverse().map((fn) => fn()));
  const failure = results.find((result) => result.status === 'rejected');
  if (failure !== undefined) {
    throw failure.reason;
  }
});

interface Listening {
  readonly port: number;
}

/** Serves `listener` on a raw http.Server bound to 127.0.0.1 with an ephemeral port. */
async function listenRaw(listener: http.RequestListener): Promise<Listening> {
  const server = http.createServer(listener);
  const sockets = new Set<net.Socket>();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  cleanups.push(async () => {
    for (const socket of sockets) {
      socket.destroy();
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return { port: (server.address() as AddressInfo).port };
}

/** Builds a server from a brand-new app through the production code path. */
async function listenNewApp(): Promise<Listening> {
  const handle = createServer({ mode: 'development' });
  cleanups.push(() => handle.close());
  return handle.listen(0, '127.0.0.1');
}

function developmentApp() {
  return createApp({ mode: 'development', isStopping: () => false });
}

/** Express's module-level req and res objects, reached through the per-app views. */
function sharedPrototypes(app: ReturnType<typeof developmentApp>) {
  const requestShared = Object.getPrototypeOf(app.request) as object;
  const responseShared = Object.getPrototypeOf(app.response) as object;
  return {
    requestShared,
    responseShared,
    requestBase: Object.getPrototypeOf(requestShared) as object,
    responseBase: Object.getPrototypeOf(responseShared) as object,
  };
}

const HEALTH_OK = '{"status":"ok"}';

describe.shuffle('inject does not disturb real sockets', () => {
  it('FND-TEST-02, FND-TEST-08, FND-HTTP-02: inject GET /health, then a real socket GET /health on the same app returns 200 ok', async () => {
    const app = developmentApp();
    const injected = await inject(app, { method: 'GET', url: '/health' });
    expect(injected.statusCode).toBe(200);
    expect(injected.payload).toBe(HEALTH_OK);

    const { port } = await listenRaw(app as unknown as http.RequestListener);
    const real = await httpRequest(port, 'GET', '/health');
    expect(real.status).toBe(200);
    expect(real.body).toBe(HEALTH_OK);
  });

  it('FND-TEST-02, FND-TEST-08, FND-HTTP-02: inject GET /health, then a real socket GET /health on a server built from a new app returns 200 ok', async () => {
    const injected = await inject(developmentApp(), { method: 'GET', url: '/health' });
    expect(injected.statusCode).toBe(200);

    const { port } = await listenNewApp();
    const real = await httpRequest(port, 'GET', '/health');
    expect(real.status).toBe(200);
    expect(real.body).toBe(HEALTH_OK);
  });

  it('FND-TEST-08, FND-HTTP-02: a real socket request, then inject, then a real socket request on the same app all return 200 ok', async () => {
    const app = developmentApp();
    const { port } = await listenRaw(app as unknown as http.RequestListener);

    const first = await httpRequest(port, 'GET', '/health');
    expect(first.status).toBe(200);
    expect(first.body).toBe(HEALTH_OK);

    const injected = await inject(app, { method: 'GET', url: '/health' });
    expect(injected.statusCode).toBe(200);
    expect(injected.payload).toBe(HEALTH_OK);

    const last = await httpRequest(port, 'GET', '/health');
    expect(last.status).toBe(200);
    expect(last.body).toBe(HEALTH_OK);
  });

  it('FND-HTTP-02, FND-TEST-02: a POST injected with no payload reaches the health route and gets 405 with Allow: GET, HEAD', async () => {
    const app = developmentApp();
    const response = await inject(app, { method: 'POST', url: '/health' });
    expect(response.statusCode).toBe(405);
    expect(response.headers.allow).toBe('GET, HEAD');
    expect(response.payload).toBe('{"error":"method_not_allowed"}');

    // Contrast: a GET to the same path is not refused.
    const get = await inject(app, { method: 'GET', url: '/health' });
    expect(get.statusCode).toBe(200);
  });

  it('FND-TEST-02, FND-TEST-08: an injected POST with a payload to /api/x reaches Express and gets the JSON 404', async () => {
    const app = developmentApp();
    const response = await inject(app, {
      method: 'POST',
      url: '/api/x',
      headers: { 'content-type': 'application/json' },
      payload: '{"a":1}',
    });
    expect(response.statusCode).toBe(404);
    expect(response.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(response.payload).toBe('{"error":"not_found"}');
  });

  it('FND-TEST-02, FND-TEST-08: an injected payload is read as the request body by an Express route', async () => {
    // Local Express app with a route that reads the body stream. The body only arrives
    // if the request keeps light-my-request's stream implementation.
    const app = express();
    app.post('/echo', express.text({ type: '*/*' }), (req, res) => {
      res.type('text/plain').send(String(req.body));
    });

    const sent = await inject(app, {
      method: 'POST',
      url: '/echo',
      headers: { 'content-type': 'text/plain', 'content-length': String(Buffer.byteLength('alpha-payload')) },
      payload: 'alpha-payload',
    });
    expect(sent.statusCode).toBe(200);
    expect(sent.payload).toBe('alpha-payload');

    // Contrast: a different payload comes back as itself, so the echo is not a constant.
    const otherPayload = 'beta-payload';
    const other = await inject(app, {
      method: 'POST',
      url: '/echo',
      headers: { 'content-type': 'text/plain', 'content-length': String(Buffer.byteLength(otherPayload)) },
      payload: otherPayload,
    });
    expect(other.payload).toBe(otherPayload);
  });

  it('FND-TEST-08: inject leaves Express shared request and response prototypes unchanged, and they still descend from node:http', async () => {
    const app = developmentApp();
    const before = sharedPrototypes(app);
    expect(before.requestBase).toBe(http.IncomingMessage.prototype);
    expect(before.responseBase).toBe(http.ServerResponse.prototype);

    await inject(app, { method: 'GET', url: '/health' });
    await inject(app, { method: 'POST', url: '/api/x', payload: 'x' });

    const after = sharedPrototypes(app);
    expect(after.requestShared).toBe(before.requestShared);
    expect(after.responseShared).toBe(before.responseShared);
    expect(Object.getPrototypeOf(Object.getPrototypeOf(app.request))).toBe(
      http.IncomingMessage.prototype,
    );
    expect(Object.getPrototypeOf(Object.getPrototypeOf(app.response))).toBe(
      http.ServerResponse.prototype,
    );
  });

  it('FND-TEST-08: contrast, calling light-my-request inject with the app directly rewires the shared prototypes, and the test restores them', async () => {
    const app = developmentApp();
    const { requestShared, responseShared } = sharedPrototypes(app);
    expect(Object.getPrototypeOf(requestShared)).toBe(http.IncomingMessage.prototype);
    expect(Object.getPrototypeOf(responseShared)).toBe(http.ServerResponse.prototype);

    try {
      await injectRaw(app as unknown as http.RequestListener, { method: 'GET', url: '/health' });

      // The original bug: the shared prototypes now point at light-my-request classes.
      expect(Object.getPrototypeOf(requestShared)).not.toBe(http.IncomingMessage.prototype);
      expect(Object.getPrototypeOf(responseShared)).not.toBe(http.ServerResponse.prototype);
    } finally {
      Object.setPrototypeOf(requestShared, http.IncomingMessage.prototype);
      Object.setPrototypeOf(responseShared, http.ServerResponse.prototype);
    }

    expect(Object.getPrototypeOf(requestShared)).toBe(http.IncomingMessage.prototype);
    expect(Object.getPrototypeOf(responseShared)).toBe(http.ServerResponse.prototype);
  });

  it('FND-PROD-06, FND-TEST-08: injectRawTarget sends a raw .. target to production and gets 400 bad_request, and the shared prototypes are unchanged', async () => {
    const clientDir = path.join(tmpDir(), 'client');
    fs.mkdirSync(clientDir, { recursive: true });
    fs.writeFileSync(path.join(clientDir, 'index.html'), '<!doctype html><html><body>SHELL</body></html>\n');
    const app = createApp({ mode: 'production', clientDir, isStopping: () => false });
    const before = sharedPrototypes(app);

    const raw = await injectRawTarget(app, '/../package.json');
    expect(raw.statusCode).toBe(400);
    expect(raw.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(raw.payload).toBe('{"error":"bad_request"}');

    // Contrast: the normalising inject resolves the same path to /package.json, which is not a 400.
    const normalised = await inject(app, { method: 'GET', url: '/../package.json' });
    expect(normalised.statusCode).not.toBe(400);

    const after = sharedPrototypes(app);
    expect(after.requestShared).toBe(before.requestShared);
    expect(after.responseShared).toBe(before.responseShared);
    expect(after.requestBase).toBe(http.IncomingMessage.prototype);
    expect(after.responseBase).toBe(http.ServerResponse.prototype);
  });
});
