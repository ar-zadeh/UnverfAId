import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApp, type AccountsWiring } from '../../src/server/app.js';
import { parseTrustedProxies } from '../../src/server/proxy.js';
import { OriginPolicy } from '../../src/server/origin.js';
import { TicketStore } from '../../src/server/socket-tickets.js';
import { FakeIdentity, FakeNotifier } from '../helpers/fake-identity.js';
import { AccessService } from '../../src/server/access.js';
import { inject } from '../helpers/inject.js';
import { useTmpDir } from '../helpers/tmp.js';

const tmpDir = useTmpDir();

function accounts(): AccountsWiring {
  const tickets = new TicketStore({ now: () => Date.now() });
  const service = new AccessService({
    provider: new FakeIdentity(),
    notifier: new FakeNotifier(),
    ownerEmail: 'boss@example.test',
    tickets,
    now: () => Date.now(),
  });
  return { service, tickets, origins: new OriginPolicy({ publicUrl: 'https://game.example.test', allowHostOrigin: false }) };
}

function clientDir(withIndex: boolean): string {
  const dir = path.join(tmpDir(), 'client');
  fs.mkdirSync(dir, { recursive: true });
  if (withIndex) {
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>x</title>');
  }
  return dir;
}

describe('GET /ready', () => {
  it('is 200 in production with a client build, accounts, and a running server', async () => {
    const app = createApp({ mode: 'production', clientDir: clientDir(true), isStopping: () => false, accounts: accounts() });
    const response = await inject(app, { method: 'GET', url: '/ready' });
    expect(response.statusCode).toBe(200);
    expect(response.payload).toBe('{"status":"ready"}');
    expect(response.headers['cache-control']).toBe('no-store');
    expect((await inject(app, { method: 'HEAD', url: '/ready' })).statusCode).toBe(200);
  });

  it('is 503 when the production client build is missing, and recovers when index.html appears', async () => {
    const dir = clientDir(false);
    const app = createApp({ mode: 'production', clientDir: dir, isStopping: () => false, accounts: accounts() });
    const missing = await inject(app, { method: 'GET', url: '/ready' });
    expect(missing.statusCode).toBe(503);
    expect(JSON.parse(missing.payload)).toEqual({ status: 'unavailable', reason: 'client_build_missing' });
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html>');
    expect((await inject(app, { method: 'GET', url: '/ready' })).statusCode).toBe(200);
    // Liveness does not depend on the build.
    fs.rmSync(path.join(dir, 'index.html'));
    expect((await inject(app, { method: 'GET', url: '/health' })).statusCode).toBe(200);
  });

  it('is 503 when index.html is a directory', async () => {
    const dir = clientDir(false);
    fs.mkdirSync(path.join(dir, 'index.html'));
    const app = createApp({ mode: 'production', clientDir: dir, isStopping: () => false, accounts: accounts() });
    expect((await inject(app, { method: 'GET', url: '/ready' })).statusCode).toBe(503);
  });

  it('is 503 without account configuration, whatever the AI mode', async () => {
    const app = createApp({ mode: 'production', clientDir: clientDir(true), isStopping: () => false });
    const response = await inject(app, { method: 'GET', url: '/ready' });
    expect(response.statusCode).toBe(503);
    expect(JSON.parse(response.payload)).toEqual({ status: 'unavailable', reason: 'accounts_not_configured' });
  });

  it('is 503 while stopping, and exposes no private state', async () => {
    let stopping = false;
    const app = createApp({ mode: 'production', clientDir: clientDir(true), isStopping: () => stopping, accounts: accounts() });
    expect((await inject(app, { method: 'GET', url: '/ready' })).statusCode).toBe(200);
    stopping = true;
    const response = await inject(app, { method: 'GET', url: '/ready' });
    expect(response.statusCode).toBe(503);
    expect(response.payload).toBe('{"status":"stopping"}');
    expect(response.headers.connection).toBe('close');
  });

  it('allows only GET and HEAD, and is not shadowed by a client file named ready', async () => {
    const dir = clientDir(true);
    fs.writeFileSync(path.join(dir, 'ready'), 'STATIC-READY-FILE');
    const app = createApp({ mode: 'production', clientDir: dir, isStopping: () => false, accounts: accounts() });
    const post = await inject(app, { method: 'POST', url: '/ready', payload: 'x' });
    expect(post.statusCode).toBe(405);
    expect(post.headers.allow).toBe('GET, HEAD');
    expect((await inject(app, { method: 'GET', url: '/ready' })).payload).toBe('{"status":"ready"}');
  });
});

describe('HTTP client address and trusted proxies', () => {
  /** Resolves `req.ip` the way Express does for a request from `peer` carrying `forwarded`. */
  function expressIp(trusted: string | undefined, peer: string, forwarded: string | undefined): string | undefined {
    const app = createApp({
      mode: 'development',
      isStopping: () => false,
      trustedProxies: parseTrustedProxies(trusted),
    });
    const req = Object.assign(Object.create(app.request) as object, {
      headers: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded },
      socket: { remoteAddress: peer },
      connection: { remoteAddress: peer },
    }) as unknown as { ip: string | undefined };
    return req.ip;
  }

  it('ignores X-Forwarded-For unless the peer is a configured proxy', () => {
    expect(expressIp(undefined, '198.51.100.4', '203.0.113.7')).toBe('198.51.100.4');
    expect(expressIp('10.0.0.0/8', '198.51.100.4', '203.0.113.7')).toBe('198.51.100.4');
    expect(expressIp('10.0.0.0/8', '10.1.1.1', '203.0.113.7')).toBe('203.0.113.7');
    expect(expressIp('10.0.0.0/8', '10.1.1.1', '6.6.6.6, 203.0.113.7')).toBe('203.0.113.7');
  });
});
