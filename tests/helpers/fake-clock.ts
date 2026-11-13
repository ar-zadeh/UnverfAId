// Fake clock for engine tests (02-rules-engine, ENG-SVC-01, ENG-TEST-01, ENG-MOD-06).
// Test-only: this file lives in tests/helpers/ and nothing under src/ imports it.
// It uses no Date.now, setTimeout, setInterval, or Math.random. Time moves only when a test
// moves it.
//
// Two ways to move time, with distinct behaviour:
//   - advance / advanceTo: walk forward timer by timer. Each callback runs with now() equal to
//     its own due time, and a microtask settle runs before the next timer.
//   - setNowWithoutTimers then drainDueTimers: jump now() forward and fire nothing. The drain
//     runs overdue callbacks in due order, but now() stays at the jumped time (lag mode).

import type { Clock, Timer } from '../../src/server/services.js';

/** The Clock the Game receives, plus the controls a test uses to move time. */
export interface FakeClock extends Clock {
  now(): number;
  after(ms: number, fn: () => void): Timer;
  /** Runs due timers up to now() + ms. Rejects with RangeError when ms is negative or NaN. */
  advance(ms: number): Promise<void>;
  /** Runs due timers up to `time`, then sets now() to `time`. Rejects with RangeError when time is in the past. */
  advanceTo(time: number): Promise<void>;
  /** Sets now() forward only. Fires nothing and leaves timers pending. Throws RangeError when time is earlier than now(). */
  setNowWithoutTimers(time: number): void;
  /** Runs every pending callback whose due time is <= now(), without changing now(). */
  drainDueTimers(): Promise<void>;
  /** Count of timers that are neither cancelled nor fired. */
  pendingCount(): number;
  /** Earliest due time among pending timers, or null when none is pending. */
  nextDueAt(): number | null;
}

interface Entry {
  readonly seq: number;
  readonly due: number;
  readonly fn: () => void;
  cancelled: boolean;
  fired: boolean;
}

/** Number of microtask turns awaited between timers, enough for chained promise continuations. */
const SETTLE_TURNS = 10;

/** Awaits a few microtask turns so promise continuations run before the next timer. Uses no timers. */
export async function settle(): Promise<void> {
  for (let i = 0; i < SETTLE_TURNS; i += 1) {
    await Promise.resolve();
  }
}

/** Creates a fake clock starting at `startMs` (milliseconds). */
export function createFakeClock(startMs: number): FakeClock {
  let current = startMs;
  let seq = 0;
  let entries: Entry[] = [];

  const isPending = (entry: Entry): boolean => !entry.cancelled && !entry.fired;

  // Earliest pending entry with due <= limit; ties resolved by creation order.
  const nextEntry = (limit: number): Entry | undefined => {
    let best: Entry | undefined;
    for (const entry of entries) {
      if (!isPending(entry) || entry.due > limit) continue;
      if (
        best === undefined ||
        entry.due < best.due ||
        (entry.due === best.due && entry.seq < best.seq)
      ) {
        best = entry;
      }
    }
    return best;
  };

  const prune = (): void => {
    entries = entries.filter(isPending);
  };

  // Runs one entry. now() is raised to its due time but never rewound, so an overdue entry
  // (lag mode) runs at the current now().
  const run = async (entry: Entry): Promise<void> => {
    entry.fired = true;
    current = Math.max(current, entry.due);
    entry.fn();
    await settle();
  };

  const after = (ms: number, fn: () => void): Timer => {
    const delay = ms > 0 ? ms : 0;
    const entry: Entry = {
      seq: seq,
      due: current + delay,
      fn,
      cancelled: false,
      fired: false,
    };
    seq += 1;
    entries.push(entry);
    return {
      cancel(): void {
        entry.cancelled = true;
      },
    };
  };

  const advanceTo = async (time: number): Promise<void> => {
    if (!(time >= current)) {
      throw new RangeError(`advanceTo: ${time} is before now() ${current}`);
    }
    prune();
    for (let entry = nextEntry(time); entry !== undefined; entry = nextEntry(time)) {
      await run(entry);
    }
    current = Math.max(current, time);
  };

  return {
    now: () => current,
    after,
    advance: async (ms: number): Promise<void> => {
      if (!(ms >= 0)) {
        throw new RangeError(`advance: ${ms} must be zero or positive`);
      }
      await advanceTo(current + ms);
    },
    advanceTo,
    setNowWithoutTimers(time: number): void {
      if (!(time >= current)) {
        throw new RangeError(`setNowWithoutTimers: ${time} is before now() ${current}`);
      }
      current = time;
    },
    drainDueTimers: async (): Promise<void> => {
      prune();
      for (let entry = nextEntry(current); entry !== undefined; entry = nextEntry(current)) {
        await run(entry);
      }
    },
    pendingCount: (): number => entries.filter(isPending).length,
    nextDueAt: (): number | null => {
      let earliest: number | null = null;
      for (const entry of entries) {
        if (!isPending(entry)) continue;
        if (earliest === null || entry.due < earliest) earliest = entry.due;
      }
      return earliest;
    },
  };
}
