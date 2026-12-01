// Shared socket tickets for relay hosting (build/09 "Connection tickets and WebSocket admission"):
// `SET EX 20 NX` on issue and `GETDEL` on use, so a ticket issued by one gateway instance is spent
// exactly once by whichever instance receives the upgrade. Also the shared per-user lock.
import { describe, expect, it } from 'vitest';
import { AccessError, AccessService } from '../../src/server/access.js';
import { createSharedLock } from '../../src/server/relay-store.js';
import { RedisTicketStore, TicketStoreFullError } from '../../src/server/socket-tickets.js';
import { FakeIdentity, FakeNotifier } from '../helpers/fake-identity.js';
import { FakeRelayStore } from '../helpers/fake-relay-store.js';
import { principalFor } from '../helpers/identity.js';

const ORIGIN = 'https://game.example.test';

function stores(now: () => number = () => Date.now()) {
  const backend = new FakeRelayStore();
  // Two gateway instances share one Redis.
  const first = new RedisTicketStore({ backend, now });
  const second = new RedisTicketStore({ backend, now });
  return { backend, first, second };
}

describe('RedisTicketStore', () => {
  it('issues a 43-character ticket on one instance that another instance consumes exactly once', async () => {
    const { backend, first, second } = stores();
    const ticket = await first.issue(principalFor('ann'), ORIGIN);
    expect(ticket).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(backend.ticketCount).toBe(1);
    await expect(second.consume(ticket, ORIGIN)).resolves.toEqual({ ok: true, principal: principalFor('ann'), origin: ORIGIN });
    await expect(first.consume(ticket, ORIGIN)).resolves.toEqual({ ok: false, reason: 'invalid' });
    expect(backend.ticketCount).toBe(0);
  });

  it('spends the ticket even when the origin does not match', async () => {
    const { first, second } = stores();
    const ticket = await first.issue(principalFor('ann'), ORIGIN);
    await expect(second.consume(ticket, 'https://evil.example')).resolves.toEqual({ ok: false, reason: 'origin' });
    await expect(second.consume(ticket, ORIGIN)).resolves.toEqual({ ok: false, reason: 'invalid' });
  });

  it('refuses an expired record even if Redis still returned it', async () => {
    const now = 1_000_000;
    const { backend, first } = stores(() => now);
    backend.plantTicket('A'.repeat(43), JSON.stringify({ userId: 'user_ann', sessionId: 'sess_ann', origin: ORIGIN, expiresAt: now - 1 }));
    await expect(first.consume('A'.repeat(43), ORIGIN)).resolves.toEqual({ ok: false, reason: 'expired' });
  });

  it('refuses malformed tickets without a Redis call, and malformed or extended stored records', async () => {
    const { backend, first } = stores();
    await expect(first.consume('short', ORIGIN)).resolves.toEqual({ ok: false, reason: 'invalid' });
    backend.plantTicket('B'.repeat(43), 'not json');
    await expect(first.consume('B'.repeat(43), ORIGIN)).resolves.toEqual({ ok: false, reason: 'invalid' });
    backend.plantTicket('C'.repeat(43), JSON.stringify({ userId: 'user_ann', sessionId: 'sess_ann', origin: ORIGIN, expiresAt: Date.now() + 10_000, admin: true }));
    await expect(first.consume('C'.repeat(43), ORIGIN)).resolves.toEqual({ ok: false, reason: 'invalid' });
  });

  it('never overwrites a live ticket when the random source repeats, and gives up after three collisions', async () => {
    const backend = new FakeRelayStore();
    const fixed = Buffer.alloc(32, 7);
    const store = new RedisTicketStore({ backend, now: () => Date.now(), randomBytes: () => fixed });
    const ticket = await store.issue(principalFor('ann'), ORIGIN);
    expect(ticket).toBe(fixed.toString('base64url'));
    const other = await store.issue(principalFor('bob'), ORIGIN);
    expect(other).not.toBe(ticket);
    await expect(store.consume(ticket, ORIGIN)).resolves.toMatchObject({ ok: true, principal: principalFor('ann') });

    const full = new RedisTicketStore({ backend: { putTicket: async () => false, takeTicket: async () => null }, now: () => Date.now() });
    await expect(full.issue(principalFor('ann'), ORIGIN)).rejects.toThrow(TicketStoreFullError);
  });

  it('reports an unreachable Redis as unavailable on use and as a 503 account error on issue', async () => {
    const broken = new RedisTicketStore({
      backend: {
        putTicket: () => Promise.reject(new Error('redis://user:secret@host failed')),
        takeTicket: () => Promise.reject(new Error('redis://user:secret@host failed')),
      },
      now: () => Date.now(),
    });
    await expect(broken.consume('D'.repeat(43), ORIGIN)).resolves.toEqual({ ok: false, reason: 'unavailable' });

    const identity = new FakeIdentity();
    const service = new AccessService({
      provider: identity,
      notifier: new FakeNotifier(),
      ownerEmail: 'boss@example.test',
      tickets: broken,
      now: () => Date.now(),
    });
    const owner = await service.authenticate(identity.addUser('boss', { email: 'boss@example.test' }));
    const failure = await service.issueTicket(owner, ORIGIN).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AccessError);
    expect(failure).toMatchObject({ status: 503 });
    expect(String((failure as Error).message)).not.toContain('secret');
  });
});

describe('shared lock', () => {
  it('runs tasks for the same key one at a time across instances', async () => {
    const backend = new FakeRelayStore();
    const lockA = createSharedLock(backend, { retryMs: 1 });
    const lockB = createSharedLock(backend, { retryMs: 1 });
    const order: string[] = [];
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = lockA('access:user_ann', async () => {
      order.push('first:start');
      await gate;
      order.push('first:end');
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = lockB('access:user_ann', async () => {
      order.push('second');
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(order).toEqual(['first:start']);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(['first:start', 'first:end', 'second']);
  });

  it('gives up after the wait and reports it as a temporary outage through the access service', async () => {
    const backend = new FakeRelayStore();
    await backend.acquireLock('access:user_pat', 'someone-else', 60_000);
    const identity = new FakeIdentity();
    const service = new AccessService({
      provider: identity,
      notifier: new FakeNotifier(),
      ownerEmail: 'boss@example.test',
      tickets: new RedisTicketStore({ backend, now: () => Date.now() }),
      now: () => Date.now(),
      sharedLock: createSharedLock(backend, { waitMs: 20, retryMs: 5 }),
    });
    const account = await service.authenticate(identity.addUser('pat'));
    await expect(service.requestAccess(account)).rejects.toMatchObject({ status: 503, code: 'accounts_unavailable' });
  });
});
