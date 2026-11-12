import { describe, expect, it } from 'vitest';
import { MAX_SEED, MIN_SEED, mulberry32 } from '../../src/shared/random.js';

// Reference mulberry32 outputs for seed 1, recorded as literals so the test never
// derives its expectations from the implementation under test.
const SEED_1_FIRST_FIVE = [
  0.6270739405881613,
  0.002735721180215478,
  0.5274470399599522,
  0.9810509674716741,
  0.9683778982143849,
] as const;

const SEED_2_FIRST = 0.7342509443406016;

const SAMPLE_COUNT = 1_000;

function take(generator: () => number, count: number): number[] {
  const values: number[] = [];
  for (let i = 0; i < count; i += 1) {
    values.push(generator());
  }
  return values;
}

describe('mulberry32', () => {
  it('FND-RNG-03, FND-TEST-12: seed 1 produces the first five reference literals', () => {
    const next = mulberry32(1);
    const values = take(next, 5);
    expect(values).toEqual([...SEED_1_FIRST_FIVE]);
    for (let i = 0; i < 5; i += 1) {
      expect(values[i]).toBe(SEED_1_FIRST_FIVE[i]);
    }
  });

  it('FND-RNG-04, FND-TEST-12: seed 2 starts with its reference literal, which differs from seed 1', () => {
    const first = mulberry32(2)();
    expect(first).toBe(SEED_2_FIRST);
    expect(first).not.toBe(SEED_1_FIRST_FIVE[0]);
  });

  it('FND-RNG-04, FND-TEST-12: seeds 1 and 2 produce different first values', () => {
    expect(mulberry32(1)()).not.toBe(mulberry32(2)());
  });

  it('FND-RNG-06: the factory returns a function that takes no arguments', () => {
    const next = mulberry32(1);
    expect(typeof next).toBe('function');
    expect(next.length).toBe(0);
  });

  it('FND-RNG-06: each call returns exactly one number', () => {
    const next = mulberry32(1);
    const value = next();
    expect(typeof value).toBe('number');
    expect(Number.isFinite(value)).toBe(true);
  });

  it('FND-TEST-12, FND-OD-07: two generators with the same seed agree for 1,000 values', () => {
    const a = take(mulberry32(42), SAMPLE_COUNT);
    const b = take(mulberry32(42), SAMPLE_COUNT);
    expect(a).toEqual(b);
  });

  it('FND-TEST-12, FND-RNG-05: draws from one instance do not change another instance with the same seed', () => {
    const drained = mulberry32(7);
    take(drained, 500);
    const fresh = take(mulberry32(7), 5);
    const sibling = take(mulberry32(7), 5);
    expect(sibling).toEqual(fresh);
  });

  it('FND-TEST-12: the boundary seeds 0, -1, 2147483647, -2147483648, and 4294967295 give values in [0, 1)', () => {
    const boundarySeeds = [0, -1, 2_147_483_647, -2_147_483_648, 4_294_967_295];
    for (const seed of boundarySeeds) {
      const values = take(mulberry32(seed), SAMPLE_COUNT);
      for (const value of values) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThan(1);
      }
    }
  });

  it('FND-TEST-12: seeds at the exported range limits are accepted', () => {
    expect(MIN_SEED).toBe(-2_147_483_648);
    expect(MAX_SEED).toBe(4_294_967_295);
    expect(() => mulberry32(MIN_SEED)).not.toThrow();
    expect(() => mulberry32(MAX_SEED)).not.toThrow();
  });

  it('FND-RNG-07, FND-SEC-04: a non-integer seed 1.5 throws RangeError, while seed 1 yields a generator', () => {
    expect(() => mulberry32(1.5)).toThrow(RangeError);
    expect(() => mulberry32(1.5)).toThrow('Invalid seed');
    expect(typeof mulberry32(1)).toBe('function');
  });

  it('FND-RNG-07: NaN, Infinity, and out-of-range seeds throw RangeError, while the in-range boundary does not', () => {
    for (const seed of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, MAX_SEED + 1, MIN_SEED - 1]) {
      expect(() => mulberry32(seed)).toThrow(RangeError);
      expect(() => mulberry32(seed)).toThrow('Invalid seed');
    }
    expect(() => mulberry32(MAX_SEED)).not.toThrow();
  });
});
