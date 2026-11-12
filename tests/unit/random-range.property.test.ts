import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/shared/random.js';

const VALUE_COUNT = 1_000;

const BOUNDARY_EXAMPLES: [number][] = [[0], [-1], [2_147_483_647], [-2_147_483_648], [4_294_967_295]];

function draw(seed: number, count: number): number[] {
  const next = mulberry32(seed);
  const values: number[] = [];
  for (let i = 0; i < count; i += 1) {
    values.push(next());
  }
  return values;
}

// Loop instead of 1,000 expect calls per run; throws on the first violation.
function assertUnitInterval(seed: number, values: readonly number[]): void {
  for (let position = 0; position < values.length; position += 1) {
    const v: unknown = values[position];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v >= 1) {
      throw new Error(
        `Value out of [0, 1) for seed ${seed} at position ${position}: ${String(v)}`,
      );
    }
  }
}

describe('Seeded_RNG range', () => {
  // Feature: 00-foundation, Property 7: Seeded RNG range
  it('FND-RNG-02: every one of the first 1,000 values is a finite number in [0, 1)', () => {
    fc.assert(
      fc.property(fc.integer({ min: -2_147_483_648, max: 4_294_967_295 }), (seed) => {
        assertUnitInterval(seed, draw(seed, VALUE_COUNT));
      }),
      { numRuns: 200, examples: BOUNDARY_EXAMPLES },
    );
  });

  // Contrast (FND-TEST-07): a constant generator (for example always 0) passes the
  // range check above, so the sequence must vary across its values.
  // Feature: 00-foundation, Property 7: Seeded RNG range
  it('FND-RNG-02, FND-TEST-07: the first 1,000 values of each seed are not all identical', () => {
    fc.assert(
      fc.property(fc.integer({ min: -2_147_483_648, max: 4_294_967_295 }), (seed) => {
        expect(new Set(draw(seed, VALUE_COUNT)).size).toBeGreaterThan(1);
      }),
      { numRuns: 200, examples: BOUNDARY_EXAMPLES },
    );
  });

  // Contrast (FND-TEST-07): a generator stuck in one half of [0, 1) must fail.
  // Feature: 00-foundation, Property 7: Seeded RNG range
  it('FND-RNG-02, FND-TEST-07: the first 1,000 values of each seed include both a value below 0.5 and a value at or above 0.5', () => {
    fc.assert(
      fc.property(fc.integer({ min: -2_147_483_648, max: 4_294_967_295 }), (seed) => {
        const values = draw(seed, VALUE_COUNT);
        expect(values.some((v) => v < 0.5)).toBe(true);
        expect(values.some((v) => v >= 0.5)).toBe(true);
      }),
      { numRuns: 200, examples: BOUNDARY_EXAMPLES },
    );
  });
});
