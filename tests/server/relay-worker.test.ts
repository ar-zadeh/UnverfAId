// Worker side of the relay (build/09 "Optional distributed gateway and worker"): relayed sockets
// drive the unchanged room Runtime, commands of another epoch or outside the time window are
// dropped, events keep their order, silent connections expire after 55 seconds, a reclaim after a
// planned refresh keeps the seat, and the worker lease is exclusive.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ROOM_LEAVE_REASON } from '../../src/shared/access.js';
import type { ServerMessage } from '../../src/shared/protocol.js';
import { RELAY_LIMITS } from '../../src/server/relay-protocol.js';
import { RelayWorker, WorkerLease } from '../../src/server/relay-worker.js';
import { Runtime } from '../../src/server/runtime.js';
import { mulberry32 } from '../../src/shared/random.js';
import { createFakeClock } from '../helpers/fake-clock.js';
import { FakeRelayStore, flushPromises } from '../helpers/fake-relay-store.js';
import { principalFor } from '../helpers/identity.js';

const EPOCH = 'epoch-a';
const START = 1_700_000_000_000;

interface PublishedEvent {
  connection: string;
  kind: 'ready' | 'message' | 'close';
  data?: string;
  code?: number;
  reason?: string;
}

function setup() {
  const store = new FakeRelayStore();
  const clock = createFakeClock(START);
  let tokens = 0;
  const runtime = new Runtime({
    clock,
    gameRandom: mulberry32(7),
    codeRandom: mulberry32(11),
    newToken: () => `token-${(tokens += 1)}-${'x'.repeat(20)}`,
  });
  let now = START;
  const fatal: string[] = [];
  const worker = new RelayWorker({
    store,
    epoch: EPOCH,
    runtime,
    now: () => now,
    onFatal: (reason) => fatal.push(reason),
  });
  const command = (body: Record<string, unknown>, overrides: Record<string, unknown> = {}): void => {
    worker.handle(JSON.stringify({ gateway: 'gw-1', epoch: EPOCH, at: now, ...body, ...overrides }));
  };
  const connect = (connection: string, label: string, ip = '203.0.113.9'): void => {
    command({ connection, kind: 'connect', principal: principalFor(label), ip });
  };
  const send = (connection: string, message: unknown, overrides: Record<string, unknown> = {}): void => {
    command({ connection, kind: 'message', data: JSON.stringify(message) }, overrides);
  };
  const events = (gatewayId = 'gw-1'): PublishedEvent[] => store.eventsFor(gatewayId) as PublishedEvent[];
  const messagesTo = (connection: string): ServerMessage[] =>
    events()
      .filter((event) => event.connection === connection && event.kind === 'message')
      .map((event) => JSON.parse(event.data ?? '') as ServerMessage);
  return {
    store,
    runtime,
    worker,
    fatal,
    command,
    connect,
    send,
    events,
    messagesTo,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('relay worker: relayed sockets drive the room runtime', () => {
  it('confirms a connect with ready and answers a create with the welcome, in order', async () => {
    const t = setup();
    t.connect('c-1', 'ann');
    t.send('c-1', { t: 'create', name: 'Ann' });
    await flushPromises();
    const kinds = t.events().map((event) => event.kind);
    expect(kinds[0]).toBe('ready');
    const messages = t.messagesTo('c-1');
    expect(messages[0]?.t).toBe('welcome');
    expect(messages.some((message) => message.t === 'lobby')).toBe(true);
    expect(t.runtime.stats()).toMatchObject({ rooms: 1, connections: 1 });
    expect(t.worker.size).toBe(1);
  });

  it('keeps the seat across a planned 1012 refresh: the new connection reclaims it with the same player id', async () => {
    const t = setup();
    t.connect('c-1', 'ann');
    t.send('c-1', { t: 'create', name: 'Ann' });
    t.connect('c-2', 'bob');
    await flushPromises();
    const welcome = t.messagesTo('c-1').find((message) => message.t === 'welcome');
    if (welcome?.t !== 'welcome') throw new Error('no welcome');
    t.send('c-2', { t: 'join', roomCode: welcome.roomCode, name: 'Bob' });

    // The gateway refreshes Ann's socket; the browser reconnects through any gateway instance.
    t.command({ connection: 'c-1', kind: 'disconnect', code: 1012, reason: 'Refreshing game connection.' });
    t.command({ connection: 'c-3', kind: 'connect', principal: principalFor('ann'), ip: '203.0.113.9' }, { gateway: 'gw-2' });
    t.command(
      { connection: 'c-3', kind: 'message', data: JSON.stringify({ t: 'join', roomCode: welcome.roomCode, name: 'Ann', playerId: welcome.playerId, reconnectToken: welcome.reconnectToken }) },
      { gateway: 'gw-2' },
    );
    await flushPromises();

    const again = (t.store.eventsFor('gw-2') as PublishedEvent[])
      .filter((event) => event.kind === 'message')
      .map((event) => JSON.parse(event.data ?? '') as ServerMessage)
      .find((message) => message.t === 'welcome');
    expect(again).toMatchObject({ t: 'welcome', playerId: welcome.playerId, roomCode: welcome.roomCode, reconnectToken: welcome.reconnectToken });
    // The refreshed seat stayed bound until the reclaim: Bob never saw Ann drop out.
    const bobLobbies = t.messagesTo('c-2').filter((message) => message.t === 'lobby');
    expect(bobLobbies.length).toBeGreaterThan(0);
    for (const lobby of bobLobbies) {
      expect(lobby.t === 'lobby' ? lobby.players.map((player) => player.connected) : []).toEqual([true, true]);
    }
    // The old socket was replaced silently: no 4001 went to the old gateway connection.
    expect(t.events().filter((event) => event.connection === 'c-1' && event.kind === 'close')).toEqual([]);
    expect(t.runtime.stats().connections).toBe(2);
  });

  it('releases a refreshed seat that is not reclaimed within the hold, and drops its output meanwhile', async () => {
    const t = setup();
    t.connect('c-1', 'ann');
    t.send('c-1', { t: 'create', name: 'Ann' });
    t.connect('c-2', 'bob');
    await flushPromises();
    const welcome = t.messagesTo('c-1').find((message) => message.t === 'welcome');
    if (welcome?.t !== 'welcome') throw new Error('no welcome');
    t.send('c-2', { t: 'join', roomCode: welcome.roomCode, name: 'Bob' });
    t.command({ connection: 'c-1', kind: 'disconnect', code: 1012, reason: 'Refreshing game connection.' });
    await flushPromises();
    const before = t.messagesTo('c-1').length;
    // A third player joins: the lobby goes to everyone, but not to the parked socket.
    t.connect('c-4', 'cara');
    t.send('c-4', { t: 'join', roomCode: welcome.roomCode, name: 'Cara' });
    await flushPromises();
    expect(t.messagesTo('c-1')).toHaveLength(before);
    expect(t.messagesTo('c-2').filter((message) => message.t === 'lobby').at(-1)).toMatchObject({ t: 'lobby' });

    t.advance(RELAY_LIMITS.refreshHoldMs - 1);
    t.worker.sweep();
    expect(t.runtime.stats().connections).toBe(3);
    t.advance(1);
    t.worker.sweep();
    await flushPromises();
    expect(t.runtime.stats().connections).toBe(2);
    const lobby = t.messagesTo('c-2').filter((message) => message.t === 'lobby').at(-1);
    expect(lobby?.t === 'lobby' ? lobby.players.map((player) => [player.name, player.connected]) : []).toEqual([
      ['Ann', false],
      ['Bob', true],
      ['Cara', true],
    ]);
  });

  it('treats a 1000 close with the leave reason as a leave, and anything else as a transport loss', async () => {
    const t = setup();
    t.connect('c-1', 'ann');
    t.send('c-1', { t: 'create', name: 'Ann' });
    t.connect('c-2', 'bob');
    await flushPromises();
    const welcome = t.messagesTo('c-1').find((message) => message.t === 'welcome');
    if (welcome?.t !== 'welcome') throw new Error('no welcome');
    t.send('c-2', { t: 'join', roomCode: welcome.roomCode, name: 'Bob' });
    t.command({ connection: 'c-2', kind: 'disconnect', code: 1000, reason: ROOM_LEAVE_REASON });
    await flushPromises();
    const lobby = t.messagesTo('c-1').filter((message) => message.t === 'lobby').at(-1);
    expect(lobby?.t === 'lobby' ? lobby.players.map((player) => player.name) : []).toEqual(['Ann']);
    expect(t.runtime.stats().connections).toBe(1);
  });

  it('a binary frame gets the malformed-message error, as on a direct socket', async () => {
    const t = setup();
    t.connect('c-1', 'ann');
    t.command({ connection: 'c-1', kind: 'message', data: 'xx', binary: true });
    await flushPromises();
    expect(t.messagesTo('c-1').at(-1)).toMatchObject({ t: 'error' });
  });
});

describe('relay worker: command validation', () => {
  it('drops commands of another epoch', async () => {
    const t = setup();
    t.command({ connection: 'c-1', kind: 'connect', principal: principalFor('ann'), ip: '203.0.113.9' }, { epoch: 'epoch-old' });
    await flushPromises();
    expect(t.worker.size).toBe(0);
    expect(t.events()).toEqual([]);
    expect(t.worker.dropped.epoch).toBe(1);
  });

  it('drops commands more than 15 seconds old or more than 5 seconds in the future', async () => {
    const t = setup();
    t.connect('c-1', 'ann');
    await flushPromises();
    const before = t.events().length;
    t.send('c-1', { t: 'ping' }, { at: START - RELAY_LIMITS.maxCommandAgeMs - 1 });
    t.send('c-1', { t: 'ping' }, { at: START + RELAY_LIMITS.maxCommandLeadMs + 1 });
    await flushPromises();
    expect(t.events()).toHaveLength(before);
    expect(t.worker.dropped.stale).toBe(2);
    // Inside the window the same frame is answered.
    t.send('c-1', { t: 'ping' }, { at: START - RELAY_LIMITS.maxCommandAgeMs });
    await flushPromises();
    expect(t.messagesTo('c-1').at(-1)).toMatchObject({ t: 'pong' });
  });

  it('drops malformed commands and commands with unknown keys', async () => {
    const t = setup();
    t.worker.handle('not json');
    t.command({ connection: 'c-1', kind: 'connect', principal: principalFor('ann'), ip: '203.0.113.9', admin: true });
    t.command({ connection: 'c-1', kind: 'teleport' });
    await flushPromises();
    expect(t.worker.size).toBe(0);
    expect(t.worker.dropped.malformed).toBe(3);
  });

  it('ignores frames for a connection that belongs to another gateway', async () => {
    const t = setup();
    t.connect('c-1', 'ann');
    await flushPromises();
    const before = t.events().length;
    t.send('c-1', { t: 'ping' }, { gateway: 'gw-intruder' });
    await flushPromises();
    expect(t.events()).toHaveLength(before);
  });
});

describe('relay worker: publishing', () => {
  it('publishes in the order the runtime sent, even while an earlier publish is still in flight', async () => {
    const t = setup();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const publish = t.store.publish.bind(t.store);
    let first = true;
    vi.spyOn(t.store, 'publish').mockImplementation(async (gatewayId: string, payload: string) => {
      if (first) {
        first = false;
        await gate;
      }
      return publish(gatewayId, payload);
    });
    t.connect('c-1', 'ann');
    for (let index = 0; index < 5; index += 1) {
      t.send('c-1', { t: 'ping' });
    }
    await flushPromises();
    expect(t.events()).toEqual([]);
    release();
    await flushPromises();
    expect(t.events().map((event) => event.kind)).toEqual(['ready', 'message', 'message', 'message', 'message', 'message']);
    await expect(t.worker.settled()).resolves.toBeUndefined();
  });

  it('reports a failed publish once so the worker can stop', async () => {
    const t = setup();
    t.store.failPublish = true;
    t.connect('c-1', 'ann');
    t.send('c-1', { t: 'ping' });
    await flushPromises();
    expect(t.fatal).toEqual(['publish']);
  });

  it('closes every relayed socket with the given code', async () => {
    const t = setup();
    t.connect('c-1', 'ann');
    t.connect('c-2', 'bob');
    t.worker.closeAll(1012, 'The game server restarted. Reconnecting.');
    await flushPromises();
    const closes = t.events().filter((event) => event.kind === 'close');
    expect(closes.map((event) => [event.connection, event.code, event.reason])).toEqual([
      ['c-1', 1012, 'The game server restarted. Reconnecting.'],
      ['c-2', 1012, 'The game server restarted. Reconnecting.'],
    ]);
    expect(t.worker.size).toBe(0);
    expect(t.runtime.stats().connections).toBe(0);
  });

  it('a revoke closes every socket of that account with 4003', async () => {
    const t = setup();
    t.connect('c-1', 'ann');
    t.connect('c-2', 'bob');
    t.command({ connection: '', kind: 'revoke', userId: principalFor('ann').userId });
    await flushPromises();
    const closes = t.events().filter((event) => event.kind === 'close');
    expect(closes).toEqual([expect.objectContaining({ connection: 'c-1', code: 4003 })]);
  });
});

describe('relay worker: pulse and expiry', () => {
  it('keeps a pulsed connection and closes one not heard from in 55 seconds', async () => {
    const t = setup();
    t.connect('c-1', 'ann');
    t.connect('c-2', 'bob');
    t.advance(RELAY_LIMITS.connectionExpiryMs - 1_000);
    t.command({ connection: '', kind: 'pulse', connections: ['c-1'] });
    t.advance(2_000);
    t.worker.sweep();
    await flushPromises();
    const closes = t.events().filter((event) => event.kind === 'close');
    expect(closes).toEqual([{ connection: 'c-2', kind: 'close', code: 1013, reason: 'The game connection timed out. Reconnecting.' }]);
    expect(t.worker.size).toBe(1);
  });

  it('a pulse from another gateway does not keep a connection alive', async () => {
    const t = setup();
    t.connect('c-1', 'ann');
    t.advance(RELAY_LIMITS.connectionExpiryMs - 1_000);
    t.command({ connection: '', kind: 'pulse', connections: ['c-1'] }, { gateway: 'gw-2' });
    t.advance(2_000);
    t.worker.sweep();
    expect(t.worker.size).toBe(0);
  });
});

describe('relay worker: the command loop', () => {
  it('reads commands pushed to the list and stops when the store closes', async () => {
    const t = setup();
    t.worker.start();
    await t.store.pushCommand(JSON.stringify({ gateway: 'gw-1', epoch: EPOCH, at: START, connection: 'c-1', kind: 'connect', principal: principalFor('ann'), ip: '203.0.113.9' }));
    await flushPromises();
    expect(t.worker.size).toBe(1);
    t.worker.stop();
    await t.store.close();
    await flushPromises();
    expect(t.events()[0]).toMatchObject({ connection: 'c-1', kind: 'ready' });
  });
});

describe('worker lease', () => {
  it('takes a free lease, renews it every 10 seconds, and releases only its own epoch', async () => {
    vi.useFakeTimers();
    const store = new FakeRelayStore();
    const lost = vi.fn();
    const lease = new WorkerLease({ store, epoch: 'epoch-a', onLost: lost });
    await expect(lease.acquire()).resolves.toBe(true);
    expect(lease.isHeld).toBe(true);
    await expect(store.readLease()).resolves.toBe('epoch-a');
    // Renewals keep it alive well past the 30-second TTL.
    await vi.advanceTimersByTimeAsync(95_000);
    await expect(store.readLease()).resolves.toBe('epoch-a');
    expect(lost).not.toHaveBeenCalled();
    await lease.release();
    await expect(store.readLease()).resolves.toBeNull();
  });

  it('a contender waits, retrying every second, until the holder releases', async () => {
    vi.useFakeTimers();
    const store = new FakeRelayStore();
    const holder = new WorkerLease({ store, epoch: 'epoch-a', onLost: vi.fn() });
    const contender = new WorkerLease({ store, epoch: 'epoch-b', onLost: vi.fn() });
    await holder.acquire();
    let taken = false;
    void contender.acquire().then((value) => {
      taken = value;
    });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(taken).toBe(false);
    expect(contender.isHeld).toBe(false);
    await holder.release();
    await vi.advanceTimersByTimeAsync(RELAY_LIMITS.leaseRetryMs);
    expect(taken).toBe(true);
    await expect(store.readLease()).resolves.toBe('epoch-b');
    await contender.release();
  });

  it('a crashed holder lease expires after 30 seconds and a successor takes it', async () => {
    vi.useFakeTimers();
    const store = new FakeRelayStore();
    store.setLease('epoch-crashed', RELAY_LIMITS.leaseTtlMs);
    const successor = new WorkerLease({ store, epoch: 'epoch-b', onLost: vi.fn() });
    let taken = false;
    void successor.acquire().then((value) => {
      taken = value;
    });
    await vi.advanceTimersByTimeAsync(RELAY_LIMITS.leaseTtlMs - 1_000);
    expect(taken).toBe(false);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(taken).toBe(true);
    await successor.release();
  });

  it('reports the loss once when another epoch owns the lease at renewal, and then does not delete it', async () => {
    vi.useFakeTimers();
    const store = new FakeRelayStore();
    const lost = vi.fn();
    const lease = new WorkerLease({ store, epoch: 'epoch-a', onLost: lost });
    await lease.acquire();
    // The other worker's lease must outlive the 40 s this test advances, or the fake store expires it.
    store.setLease('epoch-b', 600_000);
    await vi.advanceTimersByTimeAsync(RELAY_LIMITS.leaseRenewMs);
    expect(lost).toHaveBeenCalledTimes(1);
    expect(lease.isHeld).toBe(false);
    await vi.advanceTimersByTimeAsync(RELAY_LIMITS.leaseRenewMs * 3);
    expect(lost).toHaveBeenCalledTimes(1);
    await lease.release();
    await expect(store.readLease()).resolves.toBe('epoch-b');
  });

  it('reports the loss when a renewal fails', async () => {
    vi.useFakeTimers();
    const store = new FakeRelayStore();
    const lost = vi.fn();
    const lease = new WorkerLease({ store, epoch: 'epoch-a', onLost: lost });
    await lease.acquire();
    store.failRead = true;
    await vi.advanceTimersByTimeAsync(RELAY_LIMITS.leaseRenewMs);
    expect(lost).toHaveBeenCalledTimes(1);
  });

  it('release during the wait ends acquire with false', async () => {
    vi.useFakeTimers();
    const store = new FakeRelayStore();
    store.setLease('epoch-other', 600_000);
    const lease = new WorkerLease({ store, epoch: 'epoch-a', onLost: vi.fn() });
    const result = lease.acquire();
    await vi.advanceTimersByTimeAsync(1_500);
    await lease.release();
    await vi.advanceTimersByTimeAsync(RELAY_LIMITS.leaseRetryMs);
    await expect(result).resolves.toBe(false);
    await expect(store.readLease()).resolves.toBe('epoch-other');
  });
});
