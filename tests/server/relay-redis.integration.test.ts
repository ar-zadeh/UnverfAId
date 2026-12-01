// The real Redis relay store (src/server/relay-store.ts) against a disposable Redis database.
// Skipped unless RUN_REDIS_INTEGRATION=1 and REDIS_URL are both set (build/09 "Environment
// contract"). Every key uses a fresh `aah:test:<uuid>:` prefix and is deleted afterwards, so the
// test never touches the `aah:v2:` keys of a running deployment, but use a database of its own.
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { RELAY_LIMITS } from '../../src/server/relay-protocol.js';
import { createRedisRelayStore, type RelayStore } from '../../src/server/relay-store.js';
import { RedisTicketStore } from '../../src/server/socket-tickets.js';
import { principalFor } from '../helpers/identity.js';

const url = process.env.REDIS_URL?.trim() ?? '';
const enabled = process.env.RUN_REDIS_INTEGRATION === '1' && url !== '';
const prefix = `aah:test:${randomUUID()}:`;
const logs: string[] = [];
const opened: RelayStore[] = [];

function store(limits?: { maxQueuedCommands: number; commandsExpirySeconds: number }): RelayStore {
  const created = createRedisRelayStore({ url, prefix, log: (line) => logs.push(line), ...(limits === undefined ? {} : { limits }) });
  opened.push(created);
  return created;
}

afterAll(async () => {
  if (!enabled) {
    return;
  }
  const cleaner = store();
  // Drain anything left in the test list; leases, tickets, and locks expire on their own TTL.
  while ((await cleaner.popCommand(1)) !== null) {
    // Keep popping.
  }
  await Promise.all(opened.map((entry) => entry.close()));
  // No log line may carry the connection string.
  for (const line of logs) {
    expect(line).not.toContain(url);
  }
});

describe.skipIf(!enabled)('Redis relay store (RUN_REDIS_INTEGRATION=1)', () => {
  it('takes the lease with NX, renews and releases only the matching epoch', async () => {
    const a = store();
    const epoch = randomUUID();
    expect(await a.acquireLease(epoch, 5_000)).toBe(true);
    expect(await a.acquireLease(randomUUID(), 5_000)).toBe(false);
    expect(await a.readLease()).toBe(epoch);
    expect(await a.renewLease(epoch, 5_000)).toBe(true);
    expect(await a.renewLease(randomUUID(), 5_000)).toBe(false);
    await a.releaseLease(randomUUID());
    expect(await a.readLease()).toBe(epoch);
    await a.releaseLease(epoch);
    expect(await a.readLease()).toBeNull();
  });

  it('pushes commands in order, pops them with BLPOP, and refuses a push to a full list', async () => {
    const small = store({ maxQueuedCommands: 2, commandsExpirySeconds: RELAY_LIMITS.commandsExpirySeconds });
    expect(await small.pushCommand('one')).toBe('queued');
    expect(await small.pushCommand('two')).toBe('queued');
    expect(await small.pushCommand('three')).toBe('full');
    expect(await small.popCommand(1)).toBe('one');
    expect(await small.popCommand(1)).toBe('two');
    expect(await small.popCommand(1)).toBeNull();
  });

  it('a waiting BLPOP receives a command pushed by another connection', async () => {
    const worker = store();
    const gateway = store();
    const waiting = worker.popCommand(5);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await gateway.pushCommand('hello');
    await expect(waiting).resolves.toBe('hello');
  });

  it('delivers published events to the subscribed gateway in order, after the subscription is confirmed', async () => {
    const gateway = store();
    const worker = store();
    const received: string[] = [];
    await gateway.subscribe('gw-test', (payload) => received.push(payload), () => undefined);
    for (const payload of ['a', 'b', 'c']) {
      await worker.publish('gw-test', payload);
    }
    const deadline = Date.now() + 3_000;
    while (received.length < 3 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(received).toEqual(['a', 'b', 'c']);
  });

  it('a ticket issued through one connection is consumed once through another (SET EX NX, GETDEL)', async () => {
    const first = new RedisTicketStore({ backend: store(), now: () => Date.now() });
    const second = new RedisTicketStore({ backend: store(), now: () => Date.now() });
    const ticket = await first.issue(principalFor('ann'), 'https://game.example.test');
    await expect(second.consume(ticket, 'https://game.example.test')).resolves.toMatchObject({ ok: true, principal: principalFor('ann') });
    await expect(first.consume(ticket, 'https://game.example.test')).resolves.toEqual({ ok: false, reason: 'invalid' });
  });

  it('a lock is exclusive until its holder releases it', async () => {
    const a = store();
    const b = store();
    expect(await a.acquireLock('access:user_ann', 'token-a', 5_000)).toBe(true);
    expect(await b.acquireLock('access:user_ann', 'token-b', 5_000)).toBe(false);
    await b.releaseLock('access:user_ann', 'token-b');
    expect(await b.acquireLock('access:user_ann', 'token-b', 5_000)).toBe(false);
    await a.releaseLock('access:user_ann', 'token-a');
    expect(await b.acquireLock('access:user_ann', 'token-b', 5_000)).toBe(true);
    await b.releaseLock('access:user_ann', 'token-b');
  });
});

describe.skipIf(enabled)('Redis relay store (skipped)', () => {
  it('runs only with RUN_REDIS_INTEGRATION=1 and a disposable REDIS_URL', () => {
    expect(enabled).toBe(false);
  });
});
