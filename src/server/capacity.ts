// Capacity and admission (build/09 "Capacity and admission", Q-08).
// The runtime enforces these limits once, at the authoritative process. Admission checks every
// constraint before it records anything, so a refused action consumes no allowance, and a
// reservation can be rolled back when a later step fails.
// Model capacity never queues work past a phase deadline: a saturated or aborted call returns the
// documented safe fallback immediately, every Brain method is forwarded (Q-01), and each slot is
// released exactly once.

import {
  BRAIN_FALLBACKS,
  SCREENING_REASONS,
  type Brain,
  type BrainFactory,
  type BrainMethod,
  type Moderator,
  type ScreenInput,
  type ScreenVerdict,
} from './agents/contract.js';
import type { Clock } from './services.js';

export interface CapacityLimits {
  /** Rooms, including lobbies. */
  maxRooms: number;
  /** Running games. */
  maxRunningGames: number;
  /** Concurrent AI decisions plus screening calls. */
  maxModelCalls: number;
  /** Sliding admission window. */
  windowMs: number;
  createsPerConnection: number;
  createsPerIp: number;
  startsPerConnection: number;
  startsPerIp: number;
  /** Tracked IP buckets per admission kind. */
  maxIpBuckets: number;
}

/** Launch defaults from build/09. */
export const CAPACITY_LIMITS: Readonly<CapacityLimits> = Object.freeze({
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

export type AdmissionKind = 'create' | 'start';
export type AdmissionRefusal = 'connection' | 'ip' | 'tracking';

export type AdmissionResult =
  | { ok: true; undo(): void }
  | { ok: false; reason: AdmissionRefusal };

interface Stamp {
  at: number;
}

/** Sliding-window admission by connection and by client IP. */
export class Admission {
  private readonly byConnection = new Map<string, Stamp[]>();
  private readonly byIp = new Map<string, Stamp[]>();

  constructor(
    private readonly clock: Pick<Clock, 'now'>,
    private readonly limits: Readonly<CapacityLimits>,
  ) {}

  /**
   * Checks both buckets, then records one admission in each. A refusal records nothing. `undo`
   * removes exactly the two records this call made, for a reservation that fails afterwards.
   */
  try(kind: AdmissionKind, connectionId: string, ip: string): AdmissionResult {
    const now = this.clock.now();
    const connectionLimit = kind === 'create' ? this.limits.createsPerConnection : this.limits.startsPerConnection;
    const ipLimit = kind === 'create' ? this.limits.createsPerIp : this.limits.startsPerIp;
    const connectionKey = `${kind}:${connectionId}`;
    const ipKey = `${kind}:${ip}`;

    this.pruneAll(now);
    const connectionStamps = this.byConnection.get(connectionKey) ?? [];
    const ipStamps = this.byIp.get(ipKey);
    if (connectionStamps.length >= connectionLimit) {
      return { ok: false, reason: 'connection' };
    }
    if (ipStamps !== undefined && ipStamps.length >= ipLimit) {
      return { ok: false, reason: 'ip' };
    }
    if (ipStamps === undefined && this.countIpBuckets(kind) >= this.limits.maxIpBuckets) {
      return { ok: false, reason: 'tracking' };
    }

    const stamp: Stamp = { at: now };
    this.byConnection.set(connectionKey, [...connectionStamps, stamp]);
    this.byIp.set(ipKey, [...(ipStamps ?? []), stamp]);
    return {
      ok: true,
      undo: () => {
        this.remove(this.byConnection, connectionKey, stamp);
        this.remove(this.byIp, ipKey, stamp);
      },
    };
  }

  /** Drops the per-connection buckets of a closed connection. IP buckets stay (they outlive reconnects). */
  forgetConnection(connectionId: string): void {
    this.byConnection.delete(`create:${connectionId}`);
    this.byConnection.delete(`start:${connectionId}`);
  }

  /** Number of tracked IP buckets, for tests. */
  trackedIps(): number {
    this.pruneAll(this.clock.now());
    return this.byIp.size;
  }

  private countIpBuckets(kind: AdmissionKind): number {
    let count = 0;
    for (const key of this.byIp.keys()) {
      if (key.startsWith(`${kind}:`)) {
        count += 1;
      }
    }
    return count;
  }

  private pruneAll(now: number): void {
    const cutoff = now - this.limits.windowMs;
    for (const buckets of [this.byConnection, this.byIp]) {
      for (const [key, stamps] of buckets) {
        const live = stamps.filter((stamp) => stamp.at > cutoff);
        if (live.length === 0) {
          buckets.delete(key);
        } else if (live.length !== stamps.length) {
          buckets.set(key, live);
        }
      }
    }
  }

  private remove(buckets: Map<string, Stamp[]>, key: string, stamp: Stamp): void {
    const stamps = buckets.get(key);
    if (stamps === undefined) {
      return;
    }
    const live = stamps.filter((entry) => entry !== stamp);
    if (live.length === 0) {
      buckets.delete(key);
    } else {
      buckets.set(key, live);
    }
  }
}

/** A counted resource. `acquire` returns a release function that works once, or null when full. */
export class Slots {
  private used = 0;

  constructor(private readonly max: number) {}

  acquire(): (() => void) | null {
    if (this.used >= this.max) {
      return null;
    }
    this.used += 1;
    let released = false;
    return () => {
      if (!released) {
        released = true;
        this.used -= 1;
      }
    };
  }

  inUse(): number {
    return this.used;
  }
}

/**
 * Runs one model-backed call under a slot. The call settles with the first of: the inner result,
 * the budget timer, or (for screening) the abort signal. The slot is released once, at that
 * moment. A later inner result is discarded, so a provider that ignores cancellation cannot
 * publish or hold capacity.
 */
function guarded<T>(
  slots: Slots,
  clock: Clock,
  budgetMs: number,
  busy: () => T,
  fallback: () => T,
  invoke: () => Promise<T> | undefined,
  signal?: AbortSignal,
): Promise<T> {
  const release = slots.acquire();
  if (release === null) {
    return Promise.resolve(busy());
  }
  return new Promise<T>((resolve) => {
    let done = false;
    const timer = clock.after(budgetMs, () => finish(fallback()));
    const onAbort = (): void => finish(fallback());
    const finish = (value: T): void => {
      if (done) {
        return;
      }
      done = true;
      timer.cancel();
      signal?.removeEventListener('abort', onAbort);
      release();
      resolve(value);
    };
    if (signal?.aborted === true) {
      finish(fallback());
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const pending = invoke();
      if (pending === undefined) {
        finish(fallback());
        return;
      }
      pending.then(finish, () => {
        finish(fallback());
      });
    } catch {
      finish(fallback());
    }
  });
}

function fallbackFor<M extends BrainMethod>(method: M): () => (typeof BRAIN_FALLBACKS)[M] {
  return () => structuredClone(BRAIN_FALLBACKS[method]);
}

/** A Brain that runs every method of `inner` under the model-call slots. */
class CapacityBrain implements Brain {
  constructor(
    private readonly inner: Brain,
    private readonly slots: Slots,
    private readonly clock: Clock,
  ) {}

  private call<M extends BrainMethod>(
    method: M,
    budgetMs: number,
    invoke: () => Promise<(typeof BRAIN_FALLBACKS)[M]> | undefined,
    signal: AbortSignal,
  ): Promise<(typeof BRAIN_FALLBACKS)[M]> {
    const fallback = fallbackFor(method);
    return guarded(this.slots, this.clock, budgetMs, fallback, fallback, invoke, signal);
  }

  speak: Brain['speak'] = (ctx, budgetMs) => this.call('speak', budgetMs, () => this.inner.speak(ctx, budgetMs), ctx.signal);
  accuse: Brain['accuse'] = (ctx, budgetMs) => this.call('accuse', budgetMs, () => this.inner.accuse(ctx, budgetMs), ctx.signal);
  vote: Brain['vote'] = (ctx, budgetMs) => this.call('vote', budgetMs, () => this.inner.vote(ctx, budgetMs), ctx.signal);
  blackoutSignal: Brain['blackoutSignal'] = (ctx, budgetMs) =>
    this.call('blackoutSignal', budgetMs, () => this.inner.blackoutSignal(ctx, budgetMs), ctx.signal);
  choose: Brain['choose'] = (ctx, budgetMs) => this.call('choose', budgetMs, () => this.inner.choose(ctx, budgetMs), ctx.signal);
  statusVote: NonNullable<Brain['statusVote']> = (ctx, budgetMs) =>
    this.call('statusVote', budgetMs, () => this.inner.statusVote?.(ctx, budgetMs), ctx.signal);
  react: NonNullable<Brain['react']> = (ctx, budgetMs) =>
    this.call('react', budgetMs, () => this.inner.react?.(ctx, budgetMs), ctx.signal);
  challenge: NonNullable<Brain['challenge']> = (ctx, budgetMs) =>
    this.call('challenge', budgetMs, () => this.inner.challenge?.(ctx, budgetMs), ctx.signal);
  grant: NonNullable<Brain['grant']> = (ctx, budgetMs) =>
    this.call('grant', budgetMs, () => this.inner.grant?.(ctx, budgetMs), ctx.signal);
}

/** Wraps a BrainFactory so every Brain it builds runs under the shared model-call slots. */
export function withBrainCapacity(factory: BrainFactory, slots: Slots, clock: Clock): BrainFactory {
  return (identity, config, table, model) => new CapacityBrain(factory(identity, config, table, model), slots, clock);
}

/** Wraps a Moderator so screening runs under the shared model-call slots. */
export function withModeratorCapacity(inner: Moderator, slots: Slots, clock: Clock): Moderator {
  return {
    screen(input: ScreenInput, budgetMs: number): Promise<ScreenVerdict> {
      return guarded<ScreenVerdict>(
        slots,
        clock,
        budgetMs,
        () => ({ allowed: false, reason: SCREENING_REASONS.busy }),
        () => ({ allowed: false, reason: SCREENING_REASONS.unverified }),
        () => inner.screen(input, budgetMs),
        input.signal,
      );
    },
  };
}
