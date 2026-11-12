import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mulberry32 } from '../../src/shared/random.js';

// Captured at module load, before any test installs a stub, so the restore check can compare identities.
const originalMathRandom = Math.random;
const originalDateNow = Date.now;

const SEED_MIN = -2_147_483_648;
const SEED_MAX = 4_294_967_295;
const MAX_SCHEDULE_LENGTH = 2_000;
const SEED_ONE_REFERENCE: readonly number[] = [
  0.6270739405881613, 0.002735721180215478, 0.5274470399599522, 0.9810509674716741, 0.9683778982143849,
];

function installThrowingGlobals(): void {
  vi.spyOn(Math, 'random').mockImplementation(() => {
    throw new Error('Math.random must not be called');
  });
  vi.spyOn(Date, 'now').mockImplementation(() => {
    throw new Error('Date.now must not be called');
  });
}

// Draws `count` values from a fresh generator for `seed`, with nothing else drawn from it.
function drawAlone(seed: number, count: number): number[] {
  const next = mulberry32(seed);
  const values: number[] = [];
  for (let i = 0; i < count; i += 1) {
    values.push(next());
  }
  return values;
}

function expectStrictlyEqualSequences(actual: number[], expected: number[], label: string): void {
  expect(actual.length, `${label} length`).toBe(expected.length);
  for (let i = 0; i < expected.length; i += 1) {
    if (!(actual[i] === expected[i])) {
      throw new Error(`${label} differs at position ${i}: ${actual[i]} !== ${expected[i]}`);
    }
  }
}

describe('Seeded_RNG independence under throwing globals', () => {
  beforeEach(() => {
    installThrowingGlobals();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('FND-TEST-07: the Math.random and Date.now stubs throw while active', () => {
    expect(() => Math.random()).toThrow('Math.random must not be called');
    expect(() => Date.now()).toThrow('Date.now must not be called');
  });

  it('FND-RNG-05: seed 1 yields the five reference literals with Math.random and Date.now throwing', () => {
    const next = mulberry32(1);
    const values = [next(), next(), next(), next(), next()];
    expect(values).toStrictEqual([...SEED_ONE_REFERENCE]);
  });

  it('FND-RNG-05: draining 500 values from one seed-1 instance does not change a fresh seed-1 instance', () => {
    const drained = mulberry32(1);
    for (let i = 0; i < 500; i += 1) {
      drained();
    }
    const fresh = mulberry32(1);
    const values = [fresh(), fresh(), fresh(), fresh(), fresh()];
    expect(values).toStrictEqual([...SEED_ONE_REFERENCE]);
  });

  // Feature: 00-foundation, Property 8: Seeded RNG independence from other instances and globals
  it('FND-RNG-05, FND-SEC-04: interleaved draws from two instances match each instance drawn alone', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: SEED_MIN, max: SEED_MAX }),
        fc.integer({ min: SEED_MIN, max: SEED_MAX }),
        fc.array(fc.boolean(), { minLength: 1, maxLength: MAX_SCHEDULE_LENGTH }),
        (a, b, schedule) => {
          const genA = mulberry32(a);
          const genB = mulberry32(b);
          const valuesA: number[] = [];
          const valuesB: number[] = [];
          for (const fromA of schedule) {
            if (fromA) {
              valuesA.push(genA());
            } else {
              valuesB.push(genB());
            }
          }
          expectStrictlyEqualSequences(valuesA, drawAlone(a, valuesA.length), `A(${a})`);
          expectStrictlyEqualSequences(valuesB, drawAlone(b, valuesB.length), `B(${b})`);
        },
      ),
      {
        numRuns: 100,
        examples: [
          [1, 1, [true, false, true, true, false]],
          [7, 7, [false, false, true, false, true, true]],
          [1, 0, [true, false, false, true, true, false]],
          [SEED_MIN, SEED_MAX, [false, true, true, false, true]],
          [0, 1, [true]],
          [42, 42, [false]],
        ],
      },
    );
  });
});

describe('Seeded_RNG restoration after stubbed tests', () => {
  it('FND-TEST-08: Math.random and Date.now are the originals again and do not throw', () => {
    expect(Math.random).toBe(originalMathRandom);
    expect(Date.now).toBe(originalDateNow);
    expect(() => Math.random()).not.toThrow();
    expect(() => Date.now()).not.toThrow();
  });
});
