import { describe, expect, it, vi } from 'vitest';
import * as timing from '../../src/server/timing.js';

// Expected values are literals typed here from build/03-game-rules.md sections 10, 12 and 19 and from
// ENG-RULE-06, ENG-RULE-08 and ENG-SVC-03. They are not computed by the module under test.
// Each table row names one literal. A "contrast" row changes one input of an accepted row and expects a
// different result. The ENG-TEST-07 failing controls run the same rows against deliberately defective
// test-local formulas, and the rows must reject them.

const { pauseMs, readingMs, statusRequired, statusVoteMs, voteAskMs } = timing;

const EMOJI = '\u{1F600}';

/** A text of exactly `count` characters. */
function chars(count: number): string {
  return 'a'.repeat(count);
}

// ---------------------------------------------------------------------------
// Constants (ENG-RULE-08)
// ---------------------------------------------------------------------------

const EXPECTED_CONSTANTS: Readonly<Record<string, number>> = {
  INTRO_MS: 10_000,
  LIGHTS_ON_MS: 9_000,
  RESULT_MS: 9_000,
  LINGER_MS: 6_000,
  READ_LEAD_MS: 3_000,
  READ_MS_PER_CHAR: 50,
  READ_MAX_MS: 20_000,
  DAY_GESTURE_WINDOW_MS: 4_000,
  AI_REACTION_TIMEOUT_MS: 10_000,
  AI_REACTION_CHANCE: 0.5,
  VOTE_ASK_MIN_MS: 8_000,
  VOTE_ASK_MAX_MS: 15_000,
  HANDS_MS: 4_500,
  STATUS_VOTE_MAX_MS: 15_000,
  ICEBREAKER_WAIT_MS: 40_000,
  DRAFT_SETTLE_MS: 1_200,
  MODERATOR_TIMEOUT_MS: 30_000,
};

/** Everything the module exports, indexed by name. */
const EXPORTS: Readonly<Record<string, unknown>> = { ...timing };

/** Names of the expected constants that `actual` does not carry with the brief literal. */
function wrongConstants(actual: Readonly<Record<string, unknown>>): string[] {
  return Object.entries(EXPECTED_CONSTANTS)
    .filter(([name, expected]) => actual[name] !== expected)
    .map(([name]) => name);
}

// ---------------------------------------------------------------------------
// Formula tables (ENG-RULE-06, ENG-SVC-03)
// ---------------------------------------------------------------------------

interface Row<Args extends readonly unknown[]> {
  readonly name: string;
  readonly args: Args;
  readonly expected: number;
}

/** The arguments of the rows that `fn` answers differently from the literal. */
function wrongRows<Args extends readonly unknown[]>(
  rows: readonly Row<Args>[],
  fn: (...args: Args) => number,
): Args[] {
  return rows.filter((row) => fn(...row.args) !== row.expected).map((row) => row.args);
}

// readingMs(text) = min(20000, max(6000, 3000 + 50 x characters)).
const READING_ROWS: readonly Row<[string | null]>[] = [
  { name: 'readingMs(null) is 6,000', args: [null], expected: 6_000 },
  { name: "readingMs('') is 6,000", args: [''], expected: 6_000 },
  { name: 'a 10-character text (3,500 before the minimum) is 6,000', args: [chars(10)], expected: 6_000 },
  { name: 'contrast: a 61-character text is 6,050', args: [chars(61)], expected: 6_050 },
  { name: 'a 100-character text is 8,000', args: [chars(100)], expected: 8_000 },
  { name: 'contrast: a 101-character text is 8,050', args: [chars(101)], expected: 8_050 },
  { name: 'a 339-character text is 19,950, just below the cap', args: [chars(339)], expected: 19_950 },
  { name: 'a 340-character text is exactly 20,000', args: [chars(340)], expected: 20_000 },
  { name: 'contrast: a 341-character text is capped at 20,000', args: [chars(341)], expected: 20_000 },
  { name: 'a 1,000-character text is 20,000', args: [chars(1_000)], expected: 20_000 },
  {
    name: 'contrast: 100 emoji are 100 characters, so 8,000 and not 13,000',
    args: [EMOJI.repeat(100)],
    expected: 8_000,
  },
];

// voteAskMs(accusedCount, voteSeconds) = round(max(min(8000, voteMs), min(15000, voteMs / accusedCount))).
const VOTE_ASK_ROWS: readonly Row<[number, number]>[] = [
  { name: '1 accused at 30 s is 15,000', args: [1, 30], expected: 15_000 },
  { name: '2 accused at 30 s is 15,000', args: [2, 30], expected: 15_000 },
  { name: 'contrast: 3 accused at 30 s is 10,000', args: [3, 30], expected: 10_000 },
  { name: 'contrast: 4 accused at 30 s is 8,000', args: [4, 30], expected: 8_000 },
  { name: '8 accused at 30 s is 8,000', args: [8, 30], expected: 8_000 },
  { name: 'a 5 s vote is not stretched: 1 accused is 5,000', args: [1, 5], expected: 5_000 },
  { name: 'a 5 s vote is not stretched: 4 accused is 5,000', args: [4, 5], expected: 5_000 },
  { name: '1 accused at 10 s is 10,000', args: [1, 10], expected: 10_000 },
  { name: 'contrast: 2 accused at 10 s is 8,000', args: [2, 10], expected: 8_000 },
  { name: '1 accused at 60 s is capped at 15,000', args: [1, 60], expected: 15_000 },
  { name: '4 accused at 60 s is 15,000', args: [4, 60], expected: 15_000 },
  { name: 'contrast: 5 accused at 60 s is 12,000', args: [5, 60], expected: 12_000 },
  { name: '7 accused at 100 s is 14,286 (14,285.71 rounds up)', args: [7, 100], expected: 14_286 },
  { name: '9 accused at 120 s is 13,333 (13,333.33 rounds down)', args: [9, 120], expected: 13_333 },
];

// statusVoteMs(voteSeconds) = min(15000, voteMs).
const STATUS_VOTE_ROWS: readonly Row<[number]>[] = [
  { name: 'statusVoteMs(30) is 15,000', args: [30], expected: 15_000 },
  { name: 'contrast: statusVoteMs(10) is 10,000', args: [10], expected: 10_000 },
  { name: 'statusVoteMs(5), the lowest allowed, is 5,000', args: [5], expected: 5_000 },
  { name: 'statusVoteMs(14) is 14,000', args: [14], expected: 14_000 },
  { name: 'statusVoteMs(15) is exactly 15,000', args: [15], expected: 15_000 },
  { name: 'contrast: statusVoteMs(16) is capped at 15,000', args: [16], expected: 15_000 },
  { name: 'statusVoteMs(120), the highest allowed, is 15,000', args: [120], expected: 15_000 },
];

// statusRequired(eligible) = floor(eligible / 2) + 1, a strict majority of all living players.
const STATUS_REQUIRED_ROWS: readonly Row<[number]>[] = [
  { name: '4 living players need 3 hands', args: [4], expected: 3 },
  { name: '5 living players need 3 hands', args: [5], expected: 3 },
  { name: '7 living players need 4 hands', args: [7], expected: 4 },
  { name: 'contrast: 3 living players need 2 hands', args: [3], expected: 2 },
  { name: 'contrast: 6 living players need 4 hands, not 3', args: [6], expected: 4 },
  { name: '2 living players need both hands', args: [2], expected: 2 },
  { name: '1 living player needs 1 hand', args: [1], expected: 1 },
  { name: '8 living players need 5 hands', args: [8], expected: 5 },
  { name: '15 living players need 8 hands', args: [15], expected: 8 },
  { name: '16 living players need 9 hands', args: [16], expected: 9 },
];

// pauseMs(ms, scale) = round(ms x scale).
const PAUSE_ROWS: readonly Row<[number, number]>[] = [
  { name: 'pauseMs(9,000, 0.01) is 90', args: [9_000, 0.01], expected: 90 },
  { name: 'contrast: pauseMs(9,000, 0.02) is 180', args: [9_000, 0.02], expected: 180 },
  { name: 'contrast: pauseMs(4,500, 0.01) is 45', args: [4_500, 0.01], expected: 45 },
  { name: 'scale 1 keeps the pause: pauseMs(9,000, 1) is 9,000', args: [9_000, 1], expected: 9_000 },
  { name: 'pauseMs(10,000, 0.5) is 5,000', args: [10_000, 0.5], expected: 5_000 },
  { name: 'scale 0 removes the pause: pauseMs(10,000, 0) is 0', args: [10_000, 0], expected: 0 },
  { name: 'a scale above 1 lengthens the pause: pauseMs(6,000, 2) is 12,000', args: [6_000, 2], expected: 12_000 },
  { name: 'pauseMs(1,200, 0.001) is 1 (1.2 rounds down)', args: [1_200, 0.001], expected: 1 },
  { name: 'pauseMs(9,000, 0.0001) is 1 (0.9 rounds up)', args: [9_000, 0.0001], expected: 1 },
];

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('ENG-RULE-08: the timing constants equal the brief literals (build/03 section 19)', () => {
  it.each(Object.entries(EXPECTED_CONSTANTS))('ENG-RULE-08: %s is %s', (name, expected) => {
    expect(EXPORTS[name]).toBe(expected);
  });
});

describe('ENG-RULE-06: readingMs', () => {
  it.each(READING_ROWS)('ENG-RULE-06: $name', ({ args, expected }) => {
    expect(readingMs(...args)).toBe(expected);
  });
});

describe('ENG-RULE-06: voteAskMs', () => {
  it.each(VOTE_ASK_ROWS)('ENG-RULE-06: $name', ({ args, expected }) => {
    expect(voteAskMs(...args)).toBe(expected);
  });
});

describe('ENG-RULE-06: statusVoteMs', () => {
  it.each(STATUS_VOTE_ROWS)('ENG-RULE-06: $name', ({ args, expected }) => {
    expect(statusVoteMs(...args)).toBe(expected);
  });
});

describe('ENG-RULE-06: statusRequired', () => {
  it.each(STATUS_REQUIRED_ROWS)('ENG-RULE-06: $name', ({ args, expected }) => {
    expect(statusRequired(...args)).toBe(expected);
  });
});

describe('ENG-SVC-03: pauseMs', () => {
  it.each(PAUSE_ROWS)('ENG-SVC-03: $name', ({ args, expected }) => {
    expect(pauseMs(...args)).toBe(expected);
  });
});

// One call per function with a literal result, shared by the purity tests.
const PURE_CALLS: ReadonlyArray<readonly [name: string, call: () => number, expected: number]> = [
  ['readingMs', () => readingMs(chars(100)), 8_000],
  ['voteAskMs', () => voteAskMs(3, 30), 10_000],
  ['statusVoteMs', () => statusVoteMs(10), 10_000],
  ['statusRequired', () => statusRequired(7), 4],
  ['pauseMs', () => pauseMs(9_000, 0.01), 90],
];

describe('ENG-MOD-01, ENG-RULE-09: the timing functions are pure', () => {
  it('ENG-RULE-09: repeated calls, in the given order and in reverse, return the same literal values', () => {
    for (const [name, call, expected] of PURE_CALLS) {
      expect(call(), name).toBe(expected);
    }
    for (const [name, call, expected] of [...PURE_CALLS].reverse()) {
      expect(call(), name).toBe(expected);
    }
  });

  it('ENG-MOD-01: every function runs while Math.random, Date.now, setTimeout and setInterval throw', () => {
    const stubs = [
      vi.spyOn(Math, 'random').mockImplementation(() => {
        throw new Error('Math.random must not be called');
      }),
      vi.spyOn(Date, 'now').mockImplementation(() => {
        throw new Error('Date.now must not be called');
      }),
      vi.spyOn(globalThis, 'setTimeout').mockImplementation(() => {
        throw new Error('setTimeout must not be called');
      }),
      vi.spyOn(globalThis, 'setInterval').mockImplementation(() => {
        throw new Error('setInterval must not be called');
      }),
    ];
    try {
      // Control: the stubs are live, so any call from the module would throw.
      expect(() => Math.random()).toThrow('Math.random must not be called');
      expect(() => Date.now()).toThrow('Date.now must not be called');
      expect(() => setTimeout(() => undefined, 0)).toThrow('setTimeout must not be called');
      expect(() => setInterval(() => undefined, 0)).toThrow('setInterval must not be called');

      for (const [name, call, expected] of PURE_CALLS) {
        expect(call(), name).toBe(expected);
      }
    } finally {
      for (const stub of stubs) {
        stub.mockRestore();
      }
    }
  });
});

describe('ENG-TEST-07: failing controls reject a defective constant or formula', () => {
  it('ENG-RULE-08: the constants check passes the real exports and rejects a changed or a missing constant', () => {
    expect(wrongConstants(EXPORTS)).toEqual([]);

    // Control: the reaction window taken from the 4,500 ms hands display.
    expect(wrongConstants({ ...EXPORTS, DAY_GESTURE_WINDOW_MS: 4_500 })).toEqual(['DAY_GESTURE_WINDOW_MS']);

    // Control: a constant that is not exported.
    const withoutHands = { ...EXPORTS };
    delete withoutHands.HANDS_MS;
    expect(wrongConstants(withoutHands)).toEqual(['HANDS_MS']);
  });

  const codePoints = (text: string | null): number => (text === null ? 0 : Array.from(text).length);

  it('ENG-RULE-06: a readingMs without the 20,000 cap fails the 341- and 1,000-character rows only', () => {
    const uncapped = (text: string | null): number => Math.max(6_000, 3_000 + 50 * codePoints(text));
    expect(wrongRows(READING_ROWS, uncapped)).toEqual([[chars(341)], [chars(1_000)]]);
  });

  it('ENG-RULE-06: a readingMs without the 6,000 minimum fails the null, empty and 10-character rows only', () => {
    const noMinimum = (text: string | null): number => Math.min(20_000, 3_000 + 50 * codePoints(text));
    expect(wrongRows(READING_ROWS, noMinimum)).toEqual([[null], [''], [chars(10)]]);
  });

  it('ENG-RULE-06: a readingMs that counts UTF-16 units fails the emoji row only', () => {
    const utf16Units = (text: string | null): number =>
      Math.min(20_000, Math.max(6_000, 3_000 + 50 * (text ?? '').length));
    expect(wrongRows(READING_ROWS, utf16Units)).toEqual([[EMOJI.repeat(100)]]);
  });

  const askWith =
    (round: (value: number) => number) =>
    (accusedCount: number, voteSeconds: number): number => {
      const voteMs = voteSeconds * 1_000;
      return round(Math.max(Math.min(8_000, voteMs), Math.min(15_000, voteMs / accusedCount)));
    };

  it('ENG-RULE-06: a voteAskMs that rounds down or up instead of to the nearest fails its own rounding row', () => {
    // The control builder with the right rounding is accepted, so each failure below is the rounding alone.
    expect(wrongRows(VOTE_ASK_ROWS, askWith(Math.round))).toEqual([]);
    expect(wrongRows(VOTE_ASK_ROWS, askWith(Math.floor))).toEqual([[7, 100]]);
    expect(wrongRows(VOTE_ASK_ROWS, askWith(Math.ceil))).toEqual([[9, 120]]);
  });

  it('ENG-RULE-06: a voteAskMs without the 8,000 minimum fails the rows where voteMs / accusedCount is below it', () => {
    const noMinimum = (accusedCount: number, voteSeconds: number): number => {
      const voteMs = voteSeconds * 1_000;
      return Math.round(Math.min(15_000, voteMs / accusedCount));
    };
    expect(wrongRows(VOTE_ASK_ROWS, noMinimum)).toEqual([
      [4, 30],
      [8, 30],
      [4, 5],
      [2, 10],
    ]);
  });

  it('ENG-RULE-06: a statusVoteMs without the 15,000 cap fails the 30, 16 and 120 s rows only', () => {
    const uncapped = (voteSeconds: number): number => voteSeconds * 1_000;
    expect(wrongRows(STATUS_VOTE_ROWS, uncapped)).toEqual([[30], [16], [120]]);
  });

  it('ENG-RULE-06: a statusRequired of ceil(eligible / 2) fails every even count and no odd count', () => {
    const notAStrictMajority = (eligible: number): number => Math.ceil(eligible / 2);
    expect(wrongRows(STATUS_REQUIRED_ROWS, notAStrictMajority)).toEqual([[4], [6], [2], [8], [16]]);
  });

  it('ENG-SVC-03: a pauseMs that rounds down or up instead of to the nearest fails its own rounding row', () => {
    expect(wrongRows(PAUSE_ROWS, (ms, scale) => Math.round(ms * scale))).toEqual([]);
    expect(wrongRows(PAUSE_ROWS, (ms, scale) => Math.floor(ms * scale))).toEqual([[9_000, 0.0001]]);
    expect(wrongRows(PAUSE_ROWS, (ms, scale) => Math.ceil(ms * scale))).toEqual([[1_200, 0.001]]);
  });
});
