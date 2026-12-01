// Gateway side of the relay (build/09 "Optional distributed gateway and worker"): command order,
// the early-frame guarantee, the pending and output bounds, the 270-second refresh, the lease watch,
// pulses, worker events, and revocation. Runs against the in-memory relay store.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RelayGateway } from '../../src/server/relay-gateway.js';
import { RELAY_CLOSE, RELAY_LIMITS, type RelayCommand } from '../../src/server/relay-protocol.js';
import { FakeGameSocket } from '../helpers/fake-game-socket.js';
import { FakeRelayStore, flushPromises } from '../helpers/fake-relay-store.js';
import { principalFor } from '../helpers/identity.js';

const LONG_LEASE_MS = 60 * 60_000;

function setup(options: { lease?: string | null } = {}) {
  const store = new FakeRelayStore();
  store.setLease(options.lease === undefined ? 'epoch-a' : options.lease, LONG_LEASE_MS);
  const gateway = new RelayGateway({ store, id: 'gw-1' });
  const open = (label = 'ann', ip = '203.0.113.9'): FakeGameSocket => {
    const ws = new FakeGameSocket();
    gateway.accept(ws, principalFor(label), ip);
    return ws;
  };
  /** Plays the worker: confirms every connection that has sent `connect` so far. */
  const confirmAll = async (): Promise<RelayCommand[]> => {
    await flushPromises();
    const commands = store.takeCommands();
    for (const command of commands) {
      if (command.kind === 'connect') {
        await store.publish('gw-1', JSON.stringify({ connection: command.connection, kind: 'ready' }));
      }
    }
    await flushPromises();
    return commands;
  };
  return { store, gateway, open, confirmAll };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('relay gateway: forwarding order', () => {
  it('queues a create sent right after open and forwards it after connect, then the disconnect last', async () => {
    const { store, open } = setup();
    const ws = open('ann', '198.51.100.4');
    // Sent before any await could run: the listener is already attached.
    ws.browserSends('{"t":"create","name":"Ann"}');
    ws.browserSends('{"t":"ping"}');
    await flushPromises();
    ws.browserCloses(1000, 'Leaving room');
    await flushPromises();

    const commands = store.takeCommands();
    expect(commands.map((command) => command.kind)).toEqual(['connect', 'message', 'message', 'disconnect']);
    const [connect, create, ping, disconnect] = commands;
    expect(connect).toMatchObject({ gateway: 'gw-1', epoch: 'epoch-a', kind: 'connect', principal: principalFor('ann'), ip: '198.51.100.4' });
    expect(create).toMatchObject({ kind: 'message', data: '{"t":"create","name":"Ann"}' });
    expect(ping).toMatchObject({ kind: 'message', data: '{"t":"ping"}' });
    expect(disconnect).toMatchObject({ kind: 'disconnect', code: 1000, reason: 'Leaving room' });
    expect(new Set(commands.map((command) => command.connection)).size).toBe(1);
  });

  it('sends the disconnect after frames that were still waiting for Redis when the browser closed', async () => {
    const { store, open } = setup();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const push = store.pushCommand.bind(store);
    let first = true;
    vi.spyOn(store, 'pushCommand').mockImplementation(async (payload: string) => {
      if (first) {
        first = false;
        await gate;
      }
      return push(payload);
    });
    const ws = open('ann');
    await flushPromises();
    ws.browserSends('{"t":"ping"}');
    ws.browserSends('{"t":"create","name":"Ann"}');
    ws.browserCloses(1006, '');
    release();
    await flushPromises();
    expect(store.takeCommands().map((command) => command.kind === 'message' ? command.data : command.kind)).toEqual([
      'connect',
      '{"t":"ping"}',
      '{"t":"create","name":"Ann"}',
      'disconnect',
    ]);
  });

  it('gives each socket its own connection id and forwards binary frames with the binary flag', async () => {
    const { store, open } = setup();
    const first = open('ann');
    const second = open('bob');
    first.emit('message', Buffer.from('raw'), true);
    second.browserSends('{"t":"ping"}');
    await flushPromises();
    const commands = store.takeCommands();
    const ids = new Set(commands.filter((command) => command.kind === 'connect').map((command) => command.connection));
    expect(ids.size).toBe(2);
    expect(commands.find((command) => command.kind === 'message' && command.binary === true)).toMatchObject({ data: 'raw' });
  });

  it('sends nothing to the worker for a socket that closed before its connect was queued', async () => {
    const { store, open } = setup();
    const ws = open('ann');
    ws.browserCloses(1001, '');
    await flushPromises();
    expect(store.takeCommands()).toEqual([]);
  });
});

describe('relay gateway: bounds and refusals', () => {
  it('closes with 1008 beyond 64 unsent frames', async () => {
    const { store, open } = setup();
    // Redis never answers, so nothing leaves the queue.
    vi.spyOn(store, 'pushCommand').mockImplementation(() => new Promise<'queued' | 'full'>(() => undefined));
    const ws = open('ann');
    for (let index = 0; index < RELAY_LIMITS.maxPendingFrames; index += 1) {
      ws.browserSends('{"t":"ping"}');
    }
    expect(ws.closes).toEqual([]);
    ws.browserSends('{"t":"ping"}');
    expect(ws.closes).toEqual([{ code: 1008, reason: 'Too many pending actions.' }]);
  });

  it('closes with 1013 when no worker holds the lease', async () => {
    const { store, open } = setup({ lease: null });
    const ws = open('ann');
    ws.browserSends('{"t":"create","name":"Ann"}');
    await flushPromises();
    expect(ws.closes).toEqual([RELAY_CLOSE.unavailable]);
    expect(ws.closes[0]?.reason).toBe('The game server is temporarily unavailable. Reconnecting.');
    expect(store.takeCommands()).toEqual([]);
  });

  it('closes with 1013 when Redis does not answer', async () => {
    const { store, open } = setup();
    store.failRead = true;
    const ws = open('ann');
    await flushPromises();
    expect(ws.closes).toEqual([RELAY_CLOSE.unavailable]);
  });

  it('closes with 1013 when the command list is full', async () => {
    const { store, open } = setup();
    store.maxQueued = 1;
    const ws = open('ann');
    ws.browserSends('{"t":"ping"}');
    await flushPromises();
    expect(ws.closes).toEqual([RELAY_CLOSE.busy]);
    expect(store.takeCommands().map((command) => command.kind)).toEqual(['connect']);
  });

  it('closes with 1013 "Connection is too slow." when the browser has over 1 MiB buffered', async () => {
    const { store, open, confirmAll } = setup();
    const ws = open('ann');
    const [connect] = await confirmAll();
    ws.bufferedAmount = RELAY_LIMITS.maxBufferedBytes + 1;
    await store.publish('gw-1', JSON.stringify({ connection: connect?.connection, kind: 'message', data: '{"t":"pong","now":1}' }));
    await flushPromises();
    expect(ws.sent).toEqual([]);
    expect(ws.closes).toEqual([{ code: 1013, reason: 'Connection is too slow.' }]);
  });

  it('closes with 1013 when the worker does not confirm the socket in time', async () => {
    vi.useFakeTimers();
    const { open } = setup();
    const ws = open('ann');
    await flushPromises();
    await vi.advanceTimersByTimeAsync(RELAY_LIMITS.readyTimeoutMs - 1);
    expect(ws.closes).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(ws.closes).toEqual([RELAY_CLOSE.unavailable]);
  });
});

describe('relay gateway: worker events', () => {
  it('delivers worker messages in order and closes on a worker close without sending a disconnect back', async () => {
    const { store, open, confirmAll } = setup();
    const ws = open('ann');
    const [connect] = await confirmAll();
    const id = connect?.connection;
    await store.publish('gw-1', JSON.stringify({ connection: id, kind: 'message', data: 'one' }));
    await store.publish('gw-1', JSON.stringify({ connection: id, kind: 'message', data: 'two' }));
    await store.publish('gw-1', JSON.stringify({ connection: id, kind: 'close', code: 4001, reason: 'Session replaced' }));
    await flushPromises();
    expect(ws.sent).toEqual(['one', 'two']);
    expect(ws.closes).toEqual([{ code: 4001, reason: 'Session replaced' }]);
    expect(store.takeCommands()).toEqual([]);
  });

  it('ignores malformed events and events for unknown connections', async () => {
    const { store, open, confirmAll } = setup();
    const ws = open('ann');
    await confirmAll();
    await store.publish('gw-1', 'not json');
    await store.publish('gw-1', JSON.stringify({ connection: 'someone-else', kind: 'message', data: 'x' }));
    await store.publish('gw-1', JSON.stringify({ connection: 'x', kind: 'message', data: 'x', extra: true }));
    await flushPromises();
    expect(ws.sent).toEqual([]);
    expect(ws.closes).toEqual([]);
  });

  it('closes every socket with 1013 when the subscription drops', async () => {
    const { store, open, confirmAll } = setup();
    const first = open('ann');
    const second = open('bob');
    await confirmAll();
    store.dropSubscriptions();
    expect(first.closes).toEqual([RELAY_CLOSE.unavailable]);
    expect(second.closes).toEqual([RELAY_CLOSE.unavailable]);
  });
});

describe('relay gateway: refresh, lease watch, and pulse', () => {
  it('closes a socket with 1012 "Refreshing game connection." 270 seconds after it opened, and tells the worker', async () => {
    vi.useFakeTimers();
    const { store, open, confirmAll } = setup();
    const ws = open('ann');
    const [connect] = await confirmAll();
    await vi.advanceTimersByTimeAsync(RELAY_LIMITS.refreshMs - 1);
    expect(ws.closes).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(ws.closes).toEqual([{ code: 1012, reason: 'Refreshing game connection.' }]);
    await flushPromises();
    const disconnects = store.takeCommands().filter((command) => command.kind === 'disconnect');
    expect(disconnects).toEqual([expect.objectContaining({ connection: connect?.connection, code: 1012, reason: 'Refreshing game connection.' })]);
    expect(RELAY_LIMITS.refreshMs).toBe(270_000);
  });

  it('closes sockets of the old epoch with 1012 when another worker takes the lease, and keeps sockets of the new epoch', async () => {
    vi.useFakeTimers();
    const { store, open, confirmAll } = setup();
    const old = open('ann');
    await confirmAll();
    store.setLease('epoch-b', LONG_LEASE_MS);
    const fresh = open('bob');
    await confirmAll();
    await vi.advanceTimersByTimeAsync(RELAY_LIMITS.leaseCheckMs);
    expect(old.closes).toEqual([{ code: 1012, reason: 'The game server restarted. Reconnecting.' }]);
    expect(fresh.closes).toEqual([]);
  });

  it('closes every socket with 1013 when the lease disappears', async () => {
    vi.useFakeTimers();
    const { store, open, confirmAll } = setup();
    const ws = open('ann');
    await confirmAll();
    store.setLease(null);
    await vi.advanceTimersByTimeAsync(RELAY_LIMITS.leaseCheckMs);
    expect(ws.closes).toEqual([RELAY_CLOSE.unavailable]);
  });

  it('pulses the open connection ids every 20 seconds', async () => {
    vi.useFakeTimers();
    const { store, open, confirmAll } = setup();
    open('ann');
    open('bob');
    const connects = (await confirmAll()).filter((command) => command.kind === 'connect').map((command) => command.connection);
    await vi.advanceTimersByTimeAsync(RELAY_LIMITS.pulseMs);
    const pulses = store.takeCommands().filter((command) => command.kind === 'pulse');
    expect(pulses).toHaveLength(1);
    const pulse = pulses[0];
    if (pulse?.kind !== 'pulse') throw new Error('no pulse');
    expect(pulse).toMatchObject({ gateway: 'gw-1', epoch: 'epoch-a', connection: '' });
    expect([...pulse.connections].sort()).toEqual([...connects].sort());
  });
});

describe('relay gateway: accounts', () => {
  it('lists distinct principals and closes one session with the given code', async () => {
    const { store, open, gateway } = setup();
    const ann = open('ann');
    const annAgain = open('ann');
    const bob = open('bob');
    await flushPromises();
    store.takeCommands();
    expect(gateway.principals()).toHaveLength(2);
    expect(gateway.closeSession(principalFor('ann').userId, principalFor('ann').sessionId, 4003, 'Sign-in or approval required')).toBe(2);
    expect(ann.closes).toEqual([{ code: 4003, reason: 'Sign-in or approval required' }]);
    expect(annAgain.closes).toHaveLength(1);
    expect(bob.closes).toEqual([]);
    await flushPromises();
    expect(store.takeCommands().filter((command) => command.kind === 'disconnect')).toHaveLength(2);
  });

  it('a revocation closes local sockets with 4003 and asks the worker to close the account everywhere', async () => {
    const { store, open, gateway } = setup();
    const ann = open('ann');
    await flushPromises();
    store.takeCommands();
    await gateway.revoke(principalFor('ann').userId);
    await flushPromises();
    expect(ann.closes).toEqual([{ code: 4003, reason: 'Sign-in or approval required' }]);
    expect(store.takeCommands().map((command) => command.kind).sort()).toEqual(['disconnect', 'revoke']);
  });

  it('reports readiness from the lease', async () => {
    const { store, gateway } = setup();
    await expect(gateway.readiness()).resolves.toBeNull();
    store.setLease(null);
    await expect(gateway.readiness()).resolves.toBe('worker_unavailable');
    store.failRead = true;
    await expect(gateway.readiness()).resolves.toBe('relay_unavailable');
  });
});
