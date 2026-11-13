import { describe, expect, it } from 'vitest';
import { BRAIN_FALLBACKS, BRAIN_METHODS, SCREENING_REASONS, type Brain, type BrainFactory } from '../../src/server/agents/contract.js';
import {
  Admission,
  CAPACITY_LIMITS,
  Slots,
  withBrainCapacity,
  withModeratorCapacity,
} from '../../src/server/capacity.js';
import { createFakeClock, settle } from '../helpers/fake-clock.js';
import { createRoomHarness } from '../helpers/rooms.js';

describe('launch capacity constants', () => {
  it('match build/09', () => {
    expect(CAPACITY_LIMITS).toEqual({
      maxRooms: 64,
      maxRunningGames: 8,
      maxModelCalls: 32,
      windowMs: 60_000,
      createsPerConnection: 3,
      createsPerIp: 12,
      startsPerConnection: 3,
      startsPerIp: 12,
      maxIpBuckets: 4096,
    });
  });
});

describe('admission windows', () => {
  it('allows three creates per connection per 60 seconds and slides the window', async () => {
    const clock = createFakeClock(0);
    const admission = new Admission(clock, CAPACITY_LIMITS);
    for (let i = 0; i < 3; i += 1) {
      expect(admission.try('create', 'c1', '1.1.1.1').ok).toBe(true);
      await clock.advance(10_000);
    }
    expect(admission.try('create', 'c1', '1.1.1.1')).toEqual({ ok: false, reason: 'connection' });
    // The first record (t = 0) leaves the window after 60 s.
    await clock.advanceTo(60_000);
    expect(admission.try('create', 'c1', '1.1.1.1').ok).toBe(true);
  });

  it('limits twelve per IP across connections, and keeps the count across a reconnect', () => {
    const clock = createFakeClock(0);
    const admission = new Admission(clock, CAPACITY_LIMITS);
    for (let i = 0; i < 12; i += 1) {
      const result = admission.try('start', `conn-${i}`, '2.2.2.2');
      expect(result.ok).toBe(true);
      admission.forgetConnection(`conn-${i}`);
    }
    expect(admission.try('start', 'conn-new', '2.2.2.2')).toEqual({ ok: false, reason: 'ip' });
    expect(admission.try('start', 'conn-new', '3.3.3.3').ok).toBe(true);
  });

  it('a refused action records nothing, and undo removes exactly its own records', () => {
    const clock = createFakeClock(0);
    const admission = new Admission(clock, { ...CAPACITY_LIMITS, createsPerConnection: 1, createsPerIp: 5 });
    const first = admission.try('create', 'c1', '4.4.4.4');
    expect(first.ok).toBe(true);
    // Refused by the connection limit: the IP bucket must not grow.
    for (let i = 0; i < 10; i += 1) {
      expect(admission.try('create', 'c1', '4.4.4.4').ok).toBe(false);
    }
    if (first.ok) {
      first.undo();
    }
    expect(admission.try('create', 'c1', '4.4.4.4').ok).toBe(true);
    for (let i = 2; i <= 5; i += 1) {
      expect(admission.try('create', `c${i}`, '4.4.4.4').ok).toBe(true);
    }
    expect(admission.try('create', 'c6', '4.4.4.4')).toEqual({ ok: false, reason: 'ip' });
  });

  it('create and start allowances are separate', () => {
    const clock = createFakeClock(0);
    const admission = new Admission(clock, CAPACITY_LIMITS);
    for (let i = 0; i < 3; i += 1) {
      expect(admission.try('create', 'c1', '5.5.5.5').ok).toBe(true);
    }
    expect(admission.try('create', 'c1', '5.5.5.5').ok).toBe(false);
    expect(admission.try('start', 'c1', '5.5.5.5').ok).toBe(true);
  });

  it('prunes expired IP buckets and refuses new IPs only when 4,096 live buckets exist', async () => {
    const clock = createFakeClock(0);
    const admission = new Admission(clock, { ...CAPACITY_LIMITS, maxIpBuckets: 4 });
    for (let i = 0; i < 4; i += 1) {
      expect(admission.try('create', `c${i}`, `10.0.0.${i}`).ok).toBe(true);
    }
    expect(admission.try('create', 'cx', '10.0.0.99')).toEqual({ ok: false, reason: 'tracking' });
    // A tracked IP is still counted, not refused as new.
    expect(admission.try('create', 'cy', '10.0.0.1').ok).toBe(true);
    await clock.advance(60_001);
    expect(admission.trackedIps()).toBe(0);
    expect(admission.try('create', 'cx', '10.0.0.99').ok).toBe(true);
  });
});

describe('slots', () => {
  it('releases exactly once, however often release is called', () => {
    const slots = new Slots(1);
    const release = slots.acquire();
    expect(release).not.toBeNull();
    expect(slots.acquire()).toBeNull();
    release?.();
    release?.();
    expect(slots.inUse()).toBe(0);
    const again = slots.acquire();
    expect(again).not.toBeNull();
    expect(slots.acquire()).toBeNull();
  });
});

/** A Brain whose every method is controlled by the test. */
function controlledBrain(): { brain: Brain; calls: string[]; resolvers: ((value: never) => void)[] } {
  const calls: string[] = [];
  const resolvers: ((value: never) => void)[] = [];
  const pending = <T>(name: string): Promise<T> => {
    calls.push(name);
    return new Promise<T>((resolve) => {
      resolvers.push(resolve as (value: never) => void);
    });
  };
  const brain: Brain = {
    speak: () => pending('speak'),
    accuse: () => pending('accuse'),
    vote: () => pending('vote'),
    blackoutSignal: () => pending('blackoutSignal'),
    choose: () => pending('choose'),
    statusVote: () => pending('statusVote'),
    react: () => pending('react'),
    challenge: () => pending('challenge'),
    grant: () => pending('grant'),
  };
  return { brain, calls, resolvers };
}

const IDENTITY = { codename: 'Ash', role: 'hunter' } as never;

describe('model capacity wrapper (Q-01)', () => {
  it.each(BRAIN_METHODS)('%s releases its slot on abort and never starts with an already-aborted signal', async (method) => {
    const clock = createFakeClock(0);
    const slots = new Slots(1);
    const { brain, calls, resolvers } = controlledBrain();
    const wrapped = withBrainCapacity(() => brain, slots, clock)(IDENTITY, {} as never, {} as never, null);
    const controller = new AbortController();
    const call = wrapped[method];
    if (call === undefined) throw new Error(`missing ${method}`);
    const result = call({ signal: controller.signal } as never, 30_000);
    expect(slots.inUse()).toBe(1);
    expect(calls).toEqual([method]);
    controller.abort();
    expect(await result).toEqual(BRAIN_FALLBACKS[method]);
    expect(slots.inUse()).toBe(0);
    const nextRelease = slots.acquire();
    expect(nextRelease).not.toBeNull();
    resolvers[0]?.(BRAIN_FALLBACKS[method] as never);
    await settle();
    expect(slots.inUse()).toBe(1); // A late provider must not free a newer call's slot.
    nextRelease?.();
    expect(await call({ signal: controller.signal } as never, 30_000)).toEqual(BRAIN_FALLBACKS[method]);
    expect(calls).toEqual([method]);
    expect(slots.inUse()).toBe(0);
    expect(clock.pendingCount()).toBe(0);
  });

  it('forwards every Brain method, including statusVote, and returns the inner result', async () => {
    const clock = createFakeClock(0);
    const slots = new Slots(32);
    const { brain, calls, resolvers } = controlledBrain();
    const factory: BrainFactory = () => brain;
    const wrapped = withBrainCapacity(factory, slots, clock)(IDENTITY, {} as never, {} as never, null);
    const results: Promise<unknown>[] = [];
    for (const method of BRAIN_METHODS) {
      results.push((wrapped[method] as (ctx: never, budget: number) => Promise<unknown>)({} as never, 5_000));
    }
    expect(calls).toEqual([...BRAIN_METHODS]);
    expect(slots.inUse()).toBe(BRAIN_METHODS.length);
    resolvers[3]?.(true as never); // statusVote
    expect(await results[3]).toBe(true);
    expect(slots.inUse()).toBe(BRAIN_METHODS.length - 1);
  });

  it('returns the documented fallback immediately when the slots are full, without calling the provider', async () => {
    const clock = createFakeClock(0);
    const slots = new Slots(0);
    const { brain, calls } = controlledBrain();
    const wrapped = withBrainCapacity(() => brain, slots, clock)(IDENTITY, {} as never, {} as never, null);
    for (const method of BRAIN_METHODS) {
      const result = await (wrapped[method] as (ctx: never, budget: number) => Promise<unknown>)({} as never, 5_000);
      expect(result).toEqual(BRAIN_FALLBACKS[method]);
    }
    expect(calls).toEqual([]);
  });

  it('falls back at the budget, frees the slot once, and discards a late provider result', async () => {
    const clock = createFakeClock(0);
    const slots = new Slots(1);
    const { brain, resolvers } = controlledBrain();
    const wrapped = withBrainCapacity(() => brain, slots, clock)(IDENTITY, {} as never, {} as never, null);
    const result = wrapped.vote({} as never, 1_000);
    await clock.advance(1_000);
    expect(await result).toBeNull();
    expect(slots.inUse()).toBe(0);
    // The provider ignores cancellation and answers late: nothing changes, nothing double-frees.
    resolvers[0]?.('Birch' as never);
    await settle();
    expect(slots.inUse()).toBe(0);
    const next = slots.acquire();
    expect(next).not.toBeNull();
    expect(slots.acquire()).toBeNull();
  });

  it('keeps a missing optional method absent and treats a throwing provider as the fallback, freeing the slot', async () => {
    const clock = createFakeClock(0);
    const slots = new Slots(2);
    const partial: Brain = {
      speak: () => Promise.reject(new Error('provider down')),
      accuse: () => Promise.resolve([]),
      vote: () => Promise.resolve(null),
      blackoutSignal: () => Promise.resolve({ target: null }),
      choose: () => Promise.resolve(null),
    };
    const wrapped = withBrainCapacity(() => partial, slots, clock)(IDENTITY, {} as never, {} as never, null);
    expect(await wrapped.speak({} as never, 1_000)).toEqual({ text: null });
    for (const method of ['statusVote', 'react', 'challenge', 'grant'] as const) {
      expect(method in wrapped).toBe(false);
    }
    expect(slots.inUse()).toBe(0);
  });
});

describe('screening capacity wrapper', () => {
  const input = (signal: AbortSignal) => ({ message: 'hello', speaker: 'Ash', living: ['Ash'], signal });

  it('denies with the busy reason when full, blocks with the unverified reason at the budget, and frees the slot once', async () => {
    const clock = createFakeClock(0);
    const full = withModeratorCapacity({ screen: () => Promise.resolve({ allowed: true }) }, new Slots(0), clock);
    expect(await full.screen(input(new AbortController().signal), 1_000)).toEqual({
      allowed: false,
      reason: SCREENING_REASONS.busy,
    });

    const slots = new Slots(1);
    const slow = withModeratorCapacity({ screen: () => new Promise(() => undefined) }, slots, clock);
    const pending = slow.screen(input(new AbortController().signal), 1_000);
    expect(slots.inUse()).toBe(1);
    await clock.advance(1_000);
    expect(await pending).toEqual({ allowed: false, reason: SCREENING_REASONS.unverified });
    expect(slots.inUse()).toBe(0);
  });

  it('releases the slot when the signal aborts and passes an allowed verdict through', async () => {
    const clock = createFakeClock(0);
    const slots = new Slots(1);
    const slow = withModeratorCapacity({ screen: () => new Promise(() => undefined) }, slots, clock);
    const controller = new AbortController();
    const pending = slow.screen(input(controller.signal), 30_000);
    controller.abort();
    expect(await pending).toEqual({ allowed: false, reason: SCREENING_REASONS.unverified });
    expect(slots.inUse()).toBe(0);

    const ok = withModeratorCapacity({ screen: () => Promise.resolve({ allowed: true }) }, slots, clock);
    expect(await ok.screen(input(new AbortController().signal), 1_000)).toEqual({ allowed: true });
  });
});

describe('runtime admission (Q-08)', () => {
  function table(h: ReturnType<typeof createRoomHarness>, label: string, ip: string) {
    const host = h.open(`${label}h`, { ip });
    h.send(host, { t: 'create', name: label });
    const code = host.last('welcome')?.roomCode ?? '';
    h.send(host, { t: 'config', config: { humanCount: 3, aiCount: 1 } });
    for (const suffix of ['b', 'c']) {
      const other = h.open(`${label}${suffix}`, { ip });
      h.send(other, { t: 'join', roomCode: code, name: suffix });
    }
    return host;
  }

  it('refuses rooms beyond the limit without consuming create allowance, and refuses games beyond the running limit', async () => {
    const h = createRoomHarness({ limits: { maxRooms: 2, maxRunningGames: 1 } });
    const one = h.open('a1', { ip: '1.0.0.1' });
    h.send(one, { t: 'create', name: 'a' });
    const two = h.open('a2', { ip: '1.0.0.2' });
    h.send(two, { t: 'create', name: 'a' });
    const three = h.open('a3', { ip: '1.0.0.3' });
    h.send(three, { t: 'create', name: 'a' });
    expect(three.last('error')?.message).toBe('The server has no room for another lobby. Try again shortly.');
    expect(three.of('welcome')).toHaveLength(0);

    const h2 = createRoomHarness({ limits: { maxRunningGames: 1 } });
    const first = table(h2, 'x', '2.0.0.1');
    h2.send(first, { t: 'start' });
    await settle();
    expect(h2.runtime.stats().runningGames).toBe(1);
    const second = table(h2, 'y', '2.0.0.2');
    h2.send(second, { t: 'start' });
    expect(second.last('error')?.message).toBe('The server is running as many games as it can. Try again in a few minutes.');
    expect(second.of('state')).toHaveLength(0);
    expect(h2.runtime.stats().runningGames).toBe(1);
  });

  it('invalid or refused starts do not consume the successful-start allowance', async () => {
    const h = createRoomHarness({ limits: { startsPerConnection: 1, startsPerIp: 1 } });
    const host = h.open('hostx', { ip: '3.0.0.1' });
    h.send(host, { t: 'create', name: 'x' });
    const code = host.last('welcome')?.roomCode ?? '';
    // Many invalid starts (the table is incomplete): each answers its own error and consumes nothing.
    for (let i = 0; i < 5; i += 1) {
      h.send(host, { t: 'start' });
      expect(host.last('error')?.message).toMatch(/^Waiting for 3 more human players\./);
    }
    h.send(host, { t: 'config', config: { humanCount: 3, aiCount: 1 } });
    for (const suffix of ['b', 'c']) {
      const other = h.open(`hostx${suffix}`, { ip: '3.0.0.2' });
      h.send(other, { t: 'join', roomCode: code, name: suffix });
    }
    h.send(host, { t: 'start' });
    await settle();
    expect(host.last('state')?.pub.phase).toBe('intro');
    expect(h.runtime.stats().runningGames).toBe(1);
  });

  it('throttles starts per connection and per IP with separate messages, and frees nothing it did not take', async () => {
    const h = createRoomHarness({ limits: { startsPerConnection: 1, startsPerIp: 12, maxRunningGames: 8 } });
    const host = table(h, 'z', '4.0.0.1');
    h.send(host, { t: 'start' });
    await settle();
    h.send(host, { t: 'end_game' });
    h.send(host, { t: 'start' });
    expect(host.last('error')?.message).toBe('You are starting games too quickly. Wait a minute and try again.');
    expect(h.runtime.stats().runningGames).toBe(0);
    await h.clock.advance(60_001);
    h.send(host, { t: 'start' });
    await settle();
    expect(h.runtime.stats().runningGames).toBe(1);
  });

  it('throttles creates per connection: three rooms, then a refusal that leaves the first seat intact', () => {
    const h = createRoomHarness();
    const conn = h.open('creator', { ip: '5.0.0.1' });
    for (let i = 0; i < 3; i += 1) {
      h.send(conn, { t: 'create', name: 'x' });
    }
    expect(conn.of('welcome')).toHaveLength(3);
    h.send(conn, { t: 'create', name: 'x' });
    expect(conn.last('error')?.message).toBe('You are creating rooms too quickly. Wait a minute and try again.');
    expect(conn.of('welcome')).toHaveLength(3);
  });

  it('releases the running-game slot when a game ends or the room is destroyed', async () => {
    const h = createRoomHarness();
    const host = table(h, 'w', '6.0.0.1');
    h.send(host, { t: 'start' });
    await settle();
    expect(h.runtime.stats().runningGames).toBe(1);
    h.send(host, { t: 'end_game' });
    expect(h.runtime.stats().runningGames).toBe(0);
    h.runtime.shutdown();
    expect(h.runtime.stats().runningGames).toBe(0);
  });
});
