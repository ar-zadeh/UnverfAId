// Production time and randomness for the room layer. The engine receives these through
// GameServices (ENG-SVC-01, ENG-OD-10); tests inject a fake clock and a seeded random source.

import { randomInt } from 'node:crypto';
import type { Clock, Timer } from './services.js';

/** A Clock over `Date.now` and `setTimeout`. */
export function createSystemClock(): Clock {
  return {
    now: () => Date.now(),
    after(ms: number, fn: () => void): Timer {
      const handle = setTimeout(fn, Math.max(0, ms));
      return {
        cancel(): void {
          clearTimeout(handle);
        },
      };
    },
  };
}

/** A uniform random source in [0, 1) backed by the operating system, for real games. */
export function systemRandom(): () => number {
  return () => randomInt(0, 0x1_0000_0000) / 0x1_0000_0000;
}
