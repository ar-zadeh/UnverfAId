// The Vercel gateway adapter (build/09 "Optional distributed gateway and worker"): the client is
// served by the CDN, readiness follows the worker lease, the client address comes from
// `x-vercel-forwarded-for`, and missing settings fail closed.
import type http from 'node:http';
import { describe, expect, it } from 'vitest';
import { AccessService } from '../../src/server/access.js';
import { createApp, type AccountsWiring } from '../../src/server/app.js';
import { OriginPolicy } from '../../src/server/origin.js';
import { RedisTicketStore } from '../../src/server/socket-tickets.js';
import { createVercelGateway, vercelClientAddress } from '../../src/server/vercel-gateway.js';
import { FakeIdentity, FakeNotifier } from '../helpers/fake-identity.js';
import { FakeRelayStore } from '../helpers/fake-relay-store.js';
import { inject } from '../helpers/inject.js';

function accounts(): AccountsWiring {
  const tickets = new RedisTicketStore({ backend: new FakeRelayStore(), now: () => Date.now() });
  const service = new AccessService({
    provider: new FakeIdentity(),
    notifier: new FakeNotifier(),
    ownerEmail: 'boss@example.test',
    tickets,
    now: () => Date.now(),
  });
  return { service, tickets, origins: new OriginPolicy({ publicUrl: 'https://game.example.test', allowHostOrigin: false }) };
}

function upgradeRequest(headers: http.IncomingHttpHeaders, remoteAddress = '10.1.2.3'): http.IncomingMessage {
  return { headers, socket: { remoteAddress } } as unknown as http.IncomingMessage;
}

describe('production app with an external client', () => {
  it('needs no client directory, serves no files, and reports the relay readiness', async () => {
    let problem: 'worker_unavailable' | 'relay_unavailable' | null = null;
    const app = createApp({
      mode: 'production',
      externalClient: true,
      isStopping: () => false,
      accounts: accounts(),
      readiness: async () => problem,
    });
    expect((await inject(app, { method: 'GET', url: '/ready' })).statusCode).toBe(200);
    problem = 'worker_unavailable';
    const unready = await inject(app, { method: 'GET', url: '/ready' });
    expect(unready.statusCode).toBe(503);
    expect(JSON.parse(unready.payload)).toEqual({ status: 'unavailable', reason: 'worker_unavailable' });
    expect(unready.headers['cache-control']).toBe('no-store');
    expect((await inject(app, { method: 'GET', url: '/health' })).statusCode).toBe(200);
    const root = await inject(app, { method: 'GET', url: '/' });
    expect(root.statusCode).toBe(404);
    expect(root.payload).toBe('{"error":"not_found"}');
  });

  it('reports a failing readiness check as relay_unavailable', async () => {
    const app = createApp({
      mode: 'production',
      externalClient: true,
      isStopping: () => false,
      accounts: accounts(),
      readiness: () => Promise.reject(new Error('redis://user:secret@host')),
    });
    const response = await inject(app, { method: 'GET', url: '/ready' });
    expect(response.statusCode).toBe(503);
    expect(JSON.parse(response.payload)).toEqual({ status: 'unavailable', reason: 'relay_unavailable' });
    expect(response.payload).not.toContain('secret');
  });

  it('still requires a client directory in production without the external flag (contrast)', () => {
    expect(() => createApp({ mode: 'production', isStopping: () => false })).toThrow(TypeError);
  });
});

describe('vercelClientAddress', () => {
  it('uses the first x-vercel-forwarded-for entry and ignores x-forwarded-for', () => {
    expect(vercelClientAddress(upgradeRequest({ 'x-vercel-forwarded-for': '203.0.113.7, 10.0.0.1', 'x-forwarded-for': '198.51.100.1' }))).toBe('203.0.113.7');
    expect(vercelClientAddress(upgradeRequest({ 'x-vercel-forwarded-for': '::ffff:203.0.113.8' }))).toBe('203.0.113.8');
  });

  it('falls back to the peer address when the header is missing or malformed', () => {
    expect(vercelClientAddress(upgradeRequest({ 'x-forwarded-for': '198.51.100.1' }))).toBe('10.1.2.3');
    expect(vercelClientAddress(upgradeRequest({ 'x-vercel-forwarded-for': 'not-an-ip' }))).toBe('10.1.2.3');
    expect(vercelClientAddress(upgradeRequest({}, 'garbage'))).toBe('unknown');
  });
});

describe('createVercelGateway', () => {
  it('fails closed without REDIS_URL: account endpoints and readiness answer 503, liveness 200', async () => {
    const handle = createVercelGateway({ env: {}, store: null });
    expect(handle.runtime).toBeUndefined();
    const ready = await inject(handle.app, { method: 'GET', url: '/ready' });
    expect(ready.statusCode).toBe(503);
    expect(JSON.parse(ready.payload)).toEqual({ status: 'unavailable', reason: 'accounts_not_configured' });
    expect((await inject(handle.app, { method: 'GET', url: '/api/auth/session' })).statusCode).toBe(503);
    expect((await inject(handle.app, { method: 'GET', url: '/health' })).statusCode).toBe(200);
    await handle.close();
  });

  it('fails closed without account settings even when Redis is configured', async () => {
    const handle = createVercelGateway({ env: {}, store: new FakeRelayStore() });
    const ready = await inject(handle.app, { method: 'GET', url: '/ready' });
    expect(JSON.parse(ready.payload)).toEqual({ status: 'unavailable', reason: 'accounts_not_configured' });
    await handle.close();
  });
});
