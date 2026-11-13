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

/**
 * A Brain that runs every method of `inner` under the model-call slots. A required method is
 * always present. An optional method (statusVote, react, challenge, grant) exists on the wrapper
 * only when `inner` has it, so the game sees the same capabilities with and without the wrapper.
 */
function capacityBrain(inner: Brain, slots: Slots, clock: Clock): Brain {
  const call = <M extends BrainMethod>(
    method: M,
    budgetMs: number,
    invoke: () => Promise<(typeof BRAIN_FALLBACKS)[M]> | undefined,
    signal: AbortSignal,
  ): Promise<(typeof BRAIN_FALLBACKS)[M]> => {
    const fallback = fallbackFor(method);
    return guarded(slots, clock, budgetMs, fallback, fallback, invoke, signal);
  };

  const brain: Brain = {
    speak: (ctx, budgetMs) => call('speak', budgetMs, () => inner.speak(ctx, budgetMs), ctx.signal),
    accuse: (ctx, budgetMs) => call('accuse', budgetMs, () => inner.accuse(ctx, budgetMs), ctx.signal),
    vote: (ctx, budgetMs) => call('vote', budgetMs, () => inner.vote(ctx, budgetMs), ctx.signal),
    blackoutSignal: (ctx, budgetMs) =>
      call('blackoutSignal', budgetMs, () => inner.blackoutSignal(ctx, budgetMs), ctx.signal),
    choose: (ctx, budgetMs) => call('choose', budgetMs, () => inner.choose(ctx, budgetMs), ctx.signal),
  };
  if (typeof inner.statusVote === 'function') {
    brain.statusVote = (ctx, budgetMs) =>
      call('statusVote', budgetMs, () => inner.statusVote?.(ctx, budgetMs), ctx.signal);
  }
  if (typeof inner.react === 'function') {
    brain.react = (ctx, budgetMs) => call('react', budgetMs, () => inner.react?.(ctx, budgetMs), ctx.signal);
  }
  if (typeof inner.challenge === 'function') {
    brain.challenge = (ctx, budgetMs) =>
      call('challenge', budgetMs, () => inner.challenge?.(ctx, budgetMs), ctx.signal);
  }
  if (typeof inner.grant === 'function') {
    brain.grant = (ctx, budgetMs) => call('grant', budgetMs, () => inner.grant?.(ctx, budgetMs), ctx.signal);
  }
  return brain;
}
/** Wraps a BrainFactory so every Brain it builds runs under the shared model-call slots. */
export function withBrainCapacity(factory: BrainFactory, slots: Slots, clock: Clock): BrainFactory {
  return (identity, config, table, model) => capacityBrain(factory(identity, config, table, model), slots, clock);
}

/**
 * Accepts only a well-formed verdict: allowed, or blocked with a non-empty reason. Anything else
 * from a provider is the unverified strike, so a malformed answer can never allow a message.
 */
function checkedVerdict(raw: unknown): ScreenVerdict {
  if (typeof raw === 'object' && raw !== null) {
    const { allowed, reason } = raw as { allowed?: unknown; reason?: unknown };
    if (allowed === true) {
      return { allowed: true };
    }
    if (allowed === false && typeof reason === 'string' && reason.trim() !== '') {
      return { allowed: false, reason };
    }
  }
  return { allowed: false, reason: SCREENING_REASONS.unverified };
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
        () => inner.screen(input, budgetMs).then(checkedVerdict),
        input.signal,
      );
    },
  };
}
