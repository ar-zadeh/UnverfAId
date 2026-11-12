import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  fitAiModels,
  suggestedAiCount,
  validateTable,
  type InfiltratorSide,
} from '../../src/shared/protocol.js';

// The oracle below is written from build/03-game-rules.md section 2.3 with literal messages.
// It is not imported from the module under test.
function tableOracle(
  humanCount: number,
  aiCount: number,
  side: InfiltratorSide,
  startWithDay: boolean,
): string | null {
  const hunters = side === 'ai' ? humanCount : aiCount;
  const infiltrators = side === 'ai' ? aiCount : humanCount;
  const total = humanCount + aiCount;
  const checks: ReadonlyArray<readonly [boolean, string]> = [
    [aiCount < 1, 'Add at least one AI player.'],
    [humanCount < 1, 'At least one human has to be at the table.'],
    [total < 4, 'Need at least 4 players (humans + AI).'],
    [total > 16, 'At most 16 players fit at the table.'],
    [
      hunters <= infiltrators && side === 'ai',
      'Humans must outnumber the AI, or the machines win before anyone types a word.',
    ],
    [
      hunters <= infiltrators && side === 'humans',
      'The AI must outnumber the humans, or the humans win before anyone types a word.',
    ],
    [
      !startWithDay && hunters === infiltrators + 1 && side === 'ai',
      'Start with a day or add a human: the opening blackout could hand the machines the win before anyone speaks.',
    ],
    [
      !startWithDay && hunters === infiltrators + 1 && side === 'humans',
      'Start with a day or add an AI: the opening blackout could hand the humans the win before anyone speaks.',
    ],
  ];
  for (const [failed, message] of checks) {
    if (failed) return message;
  }
  return null;
}

const sideArb = fc.constantFrom<InfiltratorSide>('ai', 'humans');
const countArb = fc.integer({ min: -2, max: 20 });

describe('CON-HELP-01: validateTable matches the 03 section 2.3 oracle', () => {
  // Feature: 01-contracts, Property 13: Table validation matches an oracle
  it('Property 13: validateTable equals the oracle for random counts, modes and startWithDay', () => {
    fc.assert(
      fc.property(countArb, countArb, sideArb, fc.boolean(), (humanCount, aiCount, side, startWithDay) => {
        expect(validateTable(humanCount, aiCount, side, startWithDay)).toBe(
          tableOracle(humanCount, aiCount, side, startWithDay),
        );
      }),
      { numRuns: 500 },
    );
  });

  it('Property 13: the full grid -2..20 by -2..20, both modes and both startWithDay values, matches the oracle', () => {
    for (let h = -2; h <= 20; h += 1) {
      for (let a = -2; a <= 20; a += 1) {
        for (const side of ['ai', 'humans'] as const) {
          for (const day of [true, false]) {
            expect(validateTable(h, a, side, day)).toBe(tableOracle(h, a, side, day));
          }
        }
      }
    }
  });

  const EXAMPLES: ReadonlyArray<readonly [number, number, InfiltratorSide, boolean, string | null]> = [
    // Passing contrasts.
    [3, 1, 'ai', true, null],
    [3, 1, 'ai', false, null],
    [3, 2, 'ai', true, null],
    [2, 3, 'humans', true, null],
    [1, 3, 'humans', false, null],
    // Check 3: total 3 fails before the blackout check.
    [2, 1, 'ai', false, 'Need at least 4 players (humans + AI).'],
    // Check 7: hunters 3, infiltrators 2, blackout-first.
    [3, 2, 'ai', false, 'Start with a day or add a human: the opening blackout could hand the machines the win before anyone speaks.'],
    // Check 8: hunters 3 (AI), infiltrators 2 (humans), blackout-first.
    [2, 3, 'humans', false, 'Start with a day or add an AI: the opening blackout could hand the humans the win before anyone speaks.'],
    // Check 5 and 6: hunters equal infiltrators.
    [2, 2, 'ai', true, 'Humans must outnumber the AI, or the machines win before anyone types a word.'],
    [2, 2, 'humans', false, 'The AI must outnumber the humans, or the humans win before anyone types a word.'],
    // Checks 1 and 2 come first.
    [4, 0, 'ai', true, 'Add at least one AI player.'],
    [0, 4, 'humans', true, 'At least one human has to be at the table.'],
    // Check 4: 17 seats.
    [10, 7, 'humans', true, 'At most 16 players fit at the table.'],
  ];

  for (const [h, a, side, day, expected] of EXAMPLES) {
    it(`(${h}, ${a}, '${side}', ${day}) returns ${expected === null ? 'null' : `"${expected}"`}`, () => {
      expect(validateTable(h, a, side, day)).toBe(expected);
    });
  }
});

describe('CON-HELP-02: suggestedAiCount is in range and matches the clamped formula', () => {
  // Feature: 01-contracts, Property 14: AI suggestions and model fitting
  it('Property 14: suggestedAiCount lies in [1, min(12, 16 - humans)] and equals the clamped formula', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 15 }), sideArb, (humanCount, side) => {
        const result = suggestedAiCount(humanCount, side);
        const upper = Math.min(12, 16 - humanCount);
        const raw = side === 'ai' ? Math.floor(humanCount / 3) : humanCount * 3;
        expect(result).toBeGreaterThanOrEqual(1);
        expect(result).toBeLessThanOrEqual(upper);
        expect(result).toBe(Math.min(upper, Math.max(1, raw)));
      }),
      { numRuns: 300 },
    );
  });

  it('contrast: 6 humans suggests 2 in mode ai and 10 in mode humans', () => {
    expect(suggestedAiCount(6, 'ai')).toBe(2);
    expect(suggestedAiCount(6, 'humans')).toBe(10);
  });
});

describe('CON-HELP-03: fitAiModels', () => {
  const pickArb = fc.array(fc.string({ maxLength: 6 }), { maxLength: 8 });
  const fallbackArb: fc.Arbitrary<string | null> = fc.oneof(
    fc.constant(null),
    fc.constant(''),
    fc.string({ minLength: 1, maxLength: 6 }),
  );
  const countFitArb = fc.integer({ min: -3, max: 20 });

  // Feature: 01-contracts, Property 14: AI suggestions and model fitting
  it('Property 14: fitAiModels keeps picks unchanged and returns the specified entries', () => {
    fc.assert(
      fc.property(pickArb, countFitArb, fallbackArb, (picks, count, fallback) => {
        const copy = [...picks];
        const result = fitAiModels(picks, count, fallback);

        // The picks are not changed, and the result is a different array.
        expect(picks).toEqual(copy);
        expect(result).not.toBe(picks);

        if (picks.length === 0 && (fallback === null || fallback === '')) {
          expect(result).toEqual([]);
          return;
        }
        expect(result).toHaveLength(Math.max(0, count));
        const kept = Math.max(0, Math.min(count, picks.length));
        for (let i = 0; i < kept; i += 1) {
          expect(result[i]).toBe(picks[i]);
        }
        const filler = picks.length > 0 ? picks[picks.length - 1] : fallback;
        for (let i = kept; i < result.length; i += 1) {
          expect(result[i]).toBe(filler);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('contrast examples', () => {
    expect(fitAiModels(['a'], 3, null)).toEqual(['a', 'a', 'a']);
    expect(fitAiModels([], 2, 'm')).toEqual(['m', 'm']);
    expect(fitAiModels([], 2, null)).toEqual([]);
    expect(fitAiModels([], 2, '')).toEqual([]);
    expect(fitAiModels(['a', 'b', 'c'], 2, 'm')).toEqual(['a', 'b']);
    expect(fitAiModels(['a'], -1, 'm')).toEqual([]);
    // A non-empty fallback fills entries, while a null fallback gives nothing for the same count.
    expect(fitAiModels([], 3, 'm')).toHaveLength(3);
    expect(fitAiModels([], 3, null)).toHaveLength(0);
  });
});
