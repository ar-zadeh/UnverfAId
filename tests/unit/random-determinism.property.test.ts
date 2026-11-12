import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../src/shared/random.js';

const VALUE_COUNT = 1_000;
const TWO_POW_32 = 4_294_967_296;

const BOUNDARY_EXAMPLES: [number][] = [[0], [-1], [2_147_483_647], [-2_147_483_648], [4_294_967_295]];

function draw(seed: number, count: number): number[] {
  const next = mulberry32(seed);
  const values: number[] = [];
  for (let i = 0; i < count; i += 1) {
    values.push(next());
  }
  return values;
}

function expectSameSequence(a: number[], b: number[]): void {
  expect(a.length).toBe(b.length);
  for (let i = 0; i < a.length; i += 1) {
    if (!(a[i] === b[i])) {
      throw new Error(`Sequences differ at position ${i}: ${a[i]} !== ${b[i]}`);
    }
  }
}

describe('Seeded_RNG determinism and seed wrap', () => {
  // Feature: 00-foundation, Property 6: Seeded RNG determinism and seed wrap
  it('FND-RNG-01: two generators with the same 32-bit seed produce strictly equal first 1,000 values', () => {
    fc.assert(
      fc.property(fc.integer({ min: -2_147_483_648, max: 4_294_967_295 }), (seed) => {
        expectSameSequence(draw(seed, VALUE_COUNT), draw(seed, VALUE_COUNT));
      }),
      { numRuns: 200, examples: BOUNDARY_EXAMPLES },
    );
  });

  // Feature: 00-foundation, Property 6: Seeded RNG determinism and seed wrap
  it('FND-RNG-01: a negative seed s and s + 2^32 produce the same first 1,000 values', () => {
    fc.assert(
      fc.property(fc.integer({ min: -2_147_483_648, max: -1 }), (seed) => {
        expectSameSequence(draw(seed, VALUE_COUNT), draw(seed + TWO_POW_32, VALUE_COUNT));
      }),
      { numRuns: 200, examples: [[-1], [-2_147_483_648]] },
    );
  });

  // Feature: 00-foundation, Property 6: Seeded RNG determinism and seed wrap
  it('FND-RNG-01: a seed s in [2147483648, 4294967295] and s - 2^32 produce the same first 1,000 values', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2_147_483_648, max: 4_294_967_295 }), (seed) => {
        expectSameSequence(draw(seed, VALUE_COUNT), draw(seed - TWO_POW_32, VALUE_COUNT));
      }),
      { numRuns: 200, examples: [[4_294_967_295], [2_147_483_648]] },
    );
  });

  // Contrast (FND-TEST-07): a constant or seed-ignoring generator would pass the
  // properties above, but adjacent seeds must yield different sequences.
  // Feature: 00-foundation, Property 6: Seeded RNG determinism and seed wrap
  it('FND-RNG-01, FND-TEST-07: seeds s and s + 1 produce different first 1,000 values', () => {
    fc.assert(
      fc.property(fc.integer({ min: -2_147_483_648, max: 4_294_967_294 }), (seed) => {
        const a = draw(seed, VALUE_COUNT);
        const b = draw(seed + 1, VALUE_COUNT);
        expect(a).not.toEqual(b);
      }),
      { numRuns: 200, examples: [[0], [-1], [2_147_483_647], [-2_147_483_648], [4_294_967_294]] },
    );
  });

  // Contrast (FND-TEST-07): a seed that differs by 2^31 is not a wrap partner.
  // Feature: 00-foundation, Property 6: Seeded RNG determinism and seed wrap
  it('FND-RNG-01, FND-TEST-07: seed 0 and seed 2^31 do not share a sequence', () => {
    expect(draw(0, VALUE_COUNT)).not.toEqual(draw(2_147_483_648, VALUE_COUNT));
  });
});
