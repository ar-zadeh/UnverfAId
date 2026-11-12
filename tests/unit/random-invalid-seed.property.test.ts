import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/shared/random.js';

const RUNS = 100;

type Outcome = { threw: true; error: unknown; generator: undefined } | { threw: false; error: undefined; generator: () => number };

// Calls the factory and records what happened. A generator is only kept when no error was thrown.
function attempt(seed: number): Outcome {
  let generator: (() => number) | undefined;
  try {
    generator = mulberry32(seed);
  } catch (error: unknown) {
    return { threw: true, error, generator: undefined };
  }
  return { threw: false, error: undefined, generator };
}

const nonIntegerDoubles = fc
  .double({ noNaN: true, noDefaultInfinity: true, min: -1e10, max: 1e10 })
  .filter((x) => !Number.isInteger(x));

// An integer inside the valid range plus a fraction: rejected only because it is not an integer.
const integerPlusFractionNearBounds = fc
  .integer({ min: -2_147_483_648, max: 4_294_967_294 })
  .map((n) => n + 0.5);

const belowRangeIntegers = fc.integer({ min: Number.MIN_SAFE_INTEGER, max: -2_147_483_649 });
const belowRangeDoubles = fc.double({ min: -1e300, max: -2_147_483_649, noNaN: true, noDefaultInfinity: true });

const aboveRangeIntegers = fc.integer({ min: 4_294_967_296, max: Number.MAX_SAFE_INTEGER });
const aboveRangeDoubles = fc.double({ min: 4_294_967_296, max: 1e300, noNaN: true, noDefaultInfinity: true });

const specialNumbers = fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY);

const invalidSeed = fc.oneof(
  nonIntegerDoubles,
  integerPlusFractionNearBounds,
  belowRangeIntegers,
  belowRangeDoubles,
  aboveRangeIntegers,
  aboveRangeDoubles,
  specialNumbers,
);

const validSeed = fc.integer({ min: -2_147_483_648, max: 4_294_967_295 });

describe('mulberry32 invalid seeds', () => {
  // Feature: 00-foundation, Property 9: Invalid seeds are rejected
  it('FND-RNG-07: any invalid seed throws a RangeError naming the seed and returns no generator', () => {
    fc.assert(
      fc.property(invalidSeed, (x) => {
        const outcome = attempt(x);
        expect(outcome.threw).toBe(true);
        expect(outcome.generator).toBeUndefined();
        expect(outcome.error).toBeInstanceOf(RangeError);
        expect((outcome.error as RangeError).message).toContain('Invalid seed');
      }),
      { numRuns: RUNS },
    );
  });

  it.each([
    [Number.NaN],
    [Infinity],
    [-Infinity],
    [1.5],
    [-2_147_483_649],
    [4_294_967_296],
    [-0.5],
    [4_294_967_295.5],
  ])('FND-RNG-07: rejects the example seed %s with a RangeError and no generator', (x) => {
    const outcome = attempt(x);
    expect(outcome.threw).toBe(true);
    expect(outcome.generator).toBeUndefined();
    expect(outcome.error).toBeInstanceOf(RangeError);
    expect((outcome.error as RangeError).message).toContain('Invalid seed');
  });

  // Feature: 00-foundation, Property 9: Invalid seeds are rejected
  it('FND-RNG-07, FND-TEST-07: contrast, any valid integer seed returns a zero-argument generator', () => {
    fc.assert(
      fc.property(validSeed, (s) => {
        const outcome = attempt(s);
        expect(outcome.threw).toBe(false);
        expect(typeof outcome.generator).toBe('function');
        expect(outcome.generator?.length).toBe(0);
        const value = outcome.generator?.();
        expect(typeof value).toBe('number');
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThan(1);
      }),
      { numRuns: RUNS },
    );
  });

  it.each([[0], [-1], [2_147_483_647], [-2_147_483_648], [4_294_967_295], [-0]])(
    'FND-RNG-07, FND-TEST-07: contrast, boundary seed %s does not throw and returns a generator',
    (s) => {
      const outcome = attempt(s);
      expect(outcome.threw).toBe(false);
      expect(typeof outcome.generator).toBe('function');
      expect(outcome.generator?.length).toBe(0);
      const value = outcome.generator?.();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    },
  );
});
