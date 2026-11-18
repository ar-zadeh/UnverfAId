import { afterEach, describe, expect, it, vi } from 'vitest';
import { sanitizeConfig } from '../../src/server/logic.js';
import { DEFAULT_CONFIG, validateTable, type GameConfig } from '../../src/shared/protocol.js';
import { deepFreeze } from '../helpers/engine-fixtures.js';

// Expected values are literals typed here from build/03-game-rules.md sections 2.1 to 2.3, from the
// 02-rules-engine requirements (ENG-CFG-01 to ENG-CFG-04, ENG-RULE-09, ENG-MOD-01) and from the
// task brief. They are not computed by the module under test.

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * A valid table in mode 'humans'. Every value differs from DEFAULT_CONFIG and every flag is the
 * opposite of its default (false, except `statusReports`, which defaults to false), so "kept the
 * base" cannot be mistaken for "reset to the default".
 */
const BASE: GameConfig = {
  infiltratorSide: 'humans',
  humanCount: 3,
  aiCount: 8,
  turnSeconds: 45,
  discussionRounds: 2,
  accuseSeconds: 40,
  voteSeconds: 50,
  blackoutRoundSeconds: 20,
  blackoutRounds: 3,
  maxMessageChars: 300,
  enableGuardian: false,
  enableExaminer: false,
  startWithDay: false,
  statusReports: true,
  icebreaker: false,
  challenges: false,
  challengeSeconds: 60,
  aiModels: ['model-a', 'model-b'],
};

/** A copy of BASE with some values replaced. It never shares the aiModels array with BASE. */
function base(overrides: Partial<GameConfig> = {}): GameConfig {
  return { ...BASE, aiModels: [...BASE.aiModels], ...overrides };
}

/** A copy of BASE in which one setting is replaced by any value. */
function baseWith(field: keyof GameConfig, value: unknown): GameConfig {
  return { ...base(), [field]: value } as GameConfig;
}

/** A valid table in mode 'ai' with 8 humans and 5 AI. */
const AI_BASE: GameConfig = base({ infiltratorSide: 'ai', humanCount: 8, aiCount: 5 });

const NUMERIC_FIELDS = [
  'humanCount',
  'aiCount',
  'turnSeconds',
  'discussionRounds',
  'accuseSeconds',
  'voteSeconds',
  'blackoutRoundSeconds',
  'blackoutRounds',
  'maxMessageChars',
  'challengeSeconds',
] as const;

/** The settings with a plain range: [field, min, max, a value strictly inside], from the table in section 2.1. */
const PLAIN_LIMITS = [
  ['turnSeconds', 5, 120, 60],
  ['discussionRounds', 1, 3, 2],
  ['accuseSeconds', 5, 120, 60],
  ['voteSeconds', 5, 120, 60],
  ['blackoutRoundSeconds', 3, 60, 30],
  ['blackoutRounds', 1, 4, 2],
  ['maxMessageChars', 40, 600, 300],
  ['challengeSeconds', 10, 120, 60],
] as const;

const BOOLEAN_FIELDS = [
  'enableGuardian',
  'enableExaminer',
  'startWithDay',
  'statusReports',
  'icebreaker',
  'challenges',
] as const;

const ALL_CONFIG_KEYS = [
  'infiltratorSide',
  'humanCount',
  'aiCount',
  'turnSeconds',
  'discussionRounds',
  'accuseSeconds',
  'voteSeconds',
  'blackoutRoundSeconds',
  'blackoutRounds',
  'maxMessageChars',
  'enableGuardian',
  'enableExaminer',
  'startWithDay',
  'statusReports',
  'icebreaker',
  'challenges',
  'challengeSeconds',
  'aiModels',
] as const;

/** Values that are not finite numbers. A numeric setting set to one of them keeps the base value. */
const NOT_A_FINITE_NUMBER: ReadonlyArray<readonly [string, unknown]> = [
  ['NaN', Number.NaN],
  ['Infinity', Number.POSITIVE_INFINITY],
  ['-Infinity', Number.NEGATIVE_INFINITY],
  ['a numeric string', '45'],
  ['a word', 'many'],
  ['an empty string', ''],
  ['null', null],
  ['undefined', undefined],
  ['true', true],
  ['an array holding a number', [45]],
  ['an empty object', {}],
  ['a boxed Number', new Number(45)],
  ['a bigint', 10n],
];

const NOT_A_BOOLEAN: ReadonlyArray<readonly [string, unknown]> = [
  ['the string "true"', 'true'],
  ['the string "false"', 'false'],
  ['the number 1', 1],
  ['the number 0', 0],
  ['null', null],
  ['undefined', undefined],
  ['an empty object', {}],
  ['an array holding true', [true]],
  ['a boxed Boolean', new Boolean(false)],
];

/** Twelve model ids, the most that aiModels keeps. */
const TWELVE_MODELS = [
  'm1',
  'm2',
  'm3',
  'm4',
  'm5',
  'm6',
  'm7',
  'm8',
  'm9',
  'm10',
  'm11',
  'm12',
] as const;

/** A partial that sets every given field to the same value. */
function partialOf(fields: readonly string[], value: unknown): Record<string, unknown> {
  return Object.fromEntries(fields.map((field) => [field, value]));
}

describe('ENG-CFG-01: infiltratorSide is taken only when it is exactly "ai" or "humans"', () => {
  it('ENG-CFG-01: "ai" and "humans" are taken, in both directions', () => {
    expect(sanitizeConfig({ infiltratorSide: 'ai' }, BASE).infiltratorSide).toBe('ai');
    expect(
      sanitizeConfig({ infiltratorSide: 'humans' }, base({ infiltratorSide: 'ai', humanCount: 5 }))
        .infiltratorSide,
    ).toBe('humans');
  });

  it.each([
    ['"AI" in capitals', 'AI'],
    ['"Humans" with a capital', 'Humans'],
    ['"human" in the singular', 'human'],
    ['" ai" with a space', ' ai'],
    ['an empty string', ''],
    ['null', null],
    ['the number 1', 1],
    ['true', true],
    ['an array holding "ai"', ['ai']],
    ['an object', { side: 'ai' }],
  ])('ENG-CFG-01: %s is not a side, so the base side is kept and nothing else changes', (_label, value) => {
    // Contrast: BASE is in mode 'humans', and a valid "ai" changes it (previous test).
    expect(sanitizeConfig({ infiltratorSide: value }, BASE)).toEqual(BASE);
  });
});

describe('ENG-CFG-01: numbers are rounded and clamped, and an unusable number keeps the base value', () => {
  it.each(PLAIN_LIMITS)(
    'ENG-CFG-01: %s is taken, rounded, and clamped to %d..%d',
    (field, min, max, inside) => {
      const atMin = baseWith(field, min);
      const atInside = baseWith(field, inside);

      // Accepted: an in-range request replaces the base value, which sits at the other end.
      expect(sanitizeConfig({ [field]: inside }, atMin)[field]).toBe(inside);
      expect(sanitizeConfig({ [field]: max }, atMin)[field]).toBe(max);
      expect(sanitizeConfig({ [field]: min }, atInside)[field]).toBe(min);
      // Contrast: outside the range the request is pulled to the nearest limit. It is neither
      // ignored (the base is inside) nor kept as sent.
      expect(sanitizeConfig({ [field]: min - 1 }, atInside)[field]).toBe(min);
      expect(sanitizeConfig({ [field]: max + 1 }, atInside)[field]).toBe(max);
      expect(sanitizeConfig({ [field]: -1000 }, atInside)[field]).toBe(min);
      expect(sanitizeConfig({ [field]: 1e9 }, atInside)[field]).toBe(max);
      // Rounding: a fraction of .4 goes down and a fraction of .6 goes up.
      expect(sanitizeConfig({ [field]: inside + 0.4 }, atMin)[field]).toBe(inside);
      expect(sanitizeConfig({ [field]: inside + 0.6 }, atMin)[field]).toBe(inside + 1);
    },
  );

  it.each(NOT_A_FINITE_NUMBER)(
    'ENG-CFG-01: %s is not a finite number, so every numeric setting keeps the base value',
    (_label, value) => {
      expect(sanitizeConfig(partialOf(NUMERIC_FIELDS, value), BASE)).toEqual(BASE);
    },
  );

  it('ENG-CFG-01: finite numbers in the same positions replace the base values (contrast)', () => {
    const requested = {
      humanCount: 5,
      aiCount: 4,
      turnSeconds: 90,
      discussionRounds: 3,
      accuseSeconds: 70,
      voteSeconds: 80,
      blackoutRoundSeconds: 25,
      blackoutRounds: 2,
      maxMessageChars: 200,
      challengeSeconds: 90,
    };

    expect(sanitizeConfig(requested, BASE)).toEqual({ ...BASE, ...requested });
  });

  it('ENG-CFG-01: a huge finite number clamps to the maximum, unlike Infinity, which keeps the base', () => {
    const result = sanitizeConfig(partialOf(NUMERIC_FIELDS, 1e308), BASE);

    expect(result).toEqual({
      ...BASE,
      humanCount: 7,
      aiCount: 12,
      turnSeconds: 120,
      discussionRounds: 3,
      accuseSeconds: 120,
      voteSeconds: 120,
      blackoutRoundSeconds: 60,
      blackoutRounds: 4,
      maxMessageChars: 600,
      challengeSeconds: 120,
    });
    expect(sanitizeConfig(partialOf(NUMERIC_FIELDS, Number.POSITIVE_INFINITY), BASE)).toEqual(BASE);
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['a string', '{"turnSeconds":99}'],
    ['a number', 42],
    ['true', true],
    ['an array', [99]],
  ])('ENG-CFG-01: a partial that is %s changes nothing and the result is a new object', (_label, partial) => {
    const result = sanitizeConfig(partial, BASE);

    expect(result).toEqual(BASE);
    expect(result).not.toBe(BASE);
    expect(result.aiModels).not.toBe(BASE.aiModels);
  });

  it('ENG-CFG-01: a setting that is only inherited through the prototype chain is ignored, an own one is taken', () => {
    const inherited: unknown = Object.create({
      turnSeconds: 99,
      infiltratorSide: 'ai',
      enableGuardian: true,
      aiModels: ['inherited'],
    });
    const own = Object.assign(Object.create(null) as object, { turnSeconds: 99 });

    expect(sanitizeConfig(inherited, BASE)).toEqual(BASE);
    expect(sanitizeConfig(own, BASE).turnSeconds).toBe(99);
  });

  it('ENG-CFG-01: a base value outside the limits is pulled inside too, so the result is always inside the limits', () => {
    const outside = base({
      aiCount: 99,
      turnSeconds: 9999,
      discussionRounds: 0,
      accuseSeconds: 1,
      voteSeconds: 500,
      blackoutRoundSeconds: 100,
      blackoutRounds: 9,
      maxMessageChars: 10,
      challengeSeconds: 5,
      aiModels: [...TWELVE_MODELS, 'm13'],
    });

    expect(sanitizeConfig({}, outside)).toEqual({
      ...BASE,
      aiCount: 12,
      turnSeconds: 120,
      discussionRounds: 1,
      accuseSeconds: 5,
      voteSeconds: 120,
      blackoutRoundSeconds: 60,
      blackoutRounds: 4,
      maxMessageChars: 40,
      challengeSeconds: 10,
      aiModels: [...TWELVE_MODELS],
    });
  });
});

describe('ENG-CFG-01: a boolean is taken only when it is a real boolean', () => {
  it.each(BOOLEAN_FIELDS)('ENG-CFG-01: %s takes true and false', (field) => {
    expect(sanitizeConfig({ [field]: true }, baseWith(field, false))[field]).toBe(true);
    expect(sanitizeConfig({ [field]: false }, baseWith(field, true))[field]).toBe(false);
  });

  it.each(BOOLEAN_FIELDS)(
    'ENG-CFG-01: %s keeps the base value for anything that is not a boolean',
    (field) => {
      // Truthy and falsy values are both tried against a false and a true base, so a coercion
      // in either direction shows.
      for (const [label, value] of NOT_A_BOOLEAN) {
        expect(
          sanitizeConfig({ [field]: value }, baseWith(field, false))[field],
          `${label} on a false base`,
        ).toBe(false);
        expect(
          sanitizeConfig({ [field]: value }, baseWith(field, true))[field],
          `${label} on a true base`,
        ).toBe(true);
      }
    },
  );
});

describe('ENG-CFG-02: humanCount is clamped per side after the general clamp', () => {
  it.each([
    [0, 3],
    [1, 3],
    [2, 3],
    [3, 3],
    [4, 4],
    [14, 14],
    [15, 15],
    [16, 15],
    [99, 15],
  ])('ENG-CFG-02: with "ai", a request for %d humans gives %d (range 3 to 15)', (requested, expected) => {
    expect(sanitizeConfig({ humanCount: requested }, AI_BASE).humanCount).toBe(expected);
  });

  it.each([
    [0, 1],
    [1, 1],
    [2, 2],
    [7, 7],
    [8, 7],
    [15, 7],
    [99, 7],
  ])('ENG-CFG-02: with "humans", a request for %d humans gives %d (range 1 to 7)', (requested, expected) => {
    expect(sanitizeConfig({ humanCount: requested }, BASE).humanCount).toBe(expected);
  });

  it('ENG-CFG-02: the same request gives a different count in the other mode (contrast)', () => {
    expect(sanitizeConfig({ humanCount: 2 }, AI_BASE).humanCount).toBe(3);
    expect(sanitizeConfig({ humanCount: 2 }, BASE).humanCount).toBe(2);
    expect(sanitizeConfig({ humanCount: 10 }, AI_BASE).humanCount).toBe(10);
    expect(sanitizeConfig({ humanCount: 10 }, BASE).humanCount).toBe(7);
  });

  it('ENG-CFG-02: the side in the same request decides the range, not the side of the base', () => {
    expect(sanitizeConfig({ infiltratorSide: 'humans', humanCount: 12 }, AI_BASE).humanCount).toBe(7);
    expect(sanitizeConfig({ humanCount: 12 }, AI_BASE).humanCount).toBe(12);
    expect(sanitizeConfig({ infiltratorSide: 'ai', humanCount: 2 }, BASE).humanCount).toBe(3);
    expect(sanitizeConfig({ humanCount: 2 }, BASE).humanCount).toBe(2);
  });

  it('ENG-CFG-02: switching the side alone starts at the new side minimum (rules 2.2.3 / build/18 section 6.2)', () => {
    const twelveHumans = base({ infiltratorSide: 'ai', humanCount: 12, aiCount: 3 });
    const twoHumans = base({ infiltratorSide: 'humans', humanCount: 2, aiCount: 6 });

    expect(sanitizeConfig({ infiltratorSide: 'humans' }, twelveHumans).humanCount).toBe(1);
    expect(sanitizeConfig({}, twelveHumans).humanCount).toBe(12);
    expect(sanitizeConfig({ infiltratorSide: 'ai' }, twoHumans).humanCount).toBe(3);
    expect(sanitizeConfig({}, twoHumans).humanCount).toBe(2);
  });
});

describe('ENG-CFG-03 and ENG-RULE-09: the automatic AI count', () => {
  // The base has 5 AI and 8 humans in mode 'ai', so a suggested count never equals the kept one.
  it.each([
    [3, 1],
    [6, 2],
    [10, 3],
  ])('ENG-CFG-03: with "ai", %d humans suggest %d AI when the request leaves aiCount out', (humans, expectedAi) => {
    const result = sanitizeConfig({ humanCount: humans }, AI_BASE);

    expect(result.humanCount).toBe(humans);
    expect(result.aiCount).toBe(expectedAi);
  });

  // The base has 8 AI and 3 humans in mode 'humans'.
  it.each([
    [1, 3],
    [2, 6],
    [5, 11],
  ])('ENG-CFG-03: with "humans", %d humans suggest %d AI when the request leaves aiCount out', (humans, expectedAi) => {
    const result = sanitizeConfig({ humanCount: humans }, BASE);

    expect(result.humanCount).toBe(humans);
    expect(result.aiCount).toBe(expectedAi);
  });

  it('ENG-CFG-03: an unchanged side and humanCount keep the base aiCount (contrast)', () => {
    expect(sanitizeConfig({ humanCount: 8 }, AI_BASE).aiCount).toBe(5);
    expect(sanitizeConfig({ infiltratorSide: 'ai' }, AI_BASE).aiCount).toBe(5);
    expect(sanitizeConfig({ turnSeconds: 60 }, AI_BASE).aiCount).toBe(5);
    expect(sanitizeConfig({}, AI_BASE).aiCount).toBe(5);
    expect(sanitizeConfig({ humanCount: 3 }, BASE).aiCount).toBe(8);
  });

  it('ENG-CFG-03: "changed" is judged on the rounded value: 8.4 is the base 8, 8.6 is a change to 9', () => {
    expect(sanitizeConfig({ humanCount: 8.4 }, AI_BASE)).toEqual(AI_BASE);
    const changed = sanitizeConfig({ humanCount: 8.6 }, AI_BASE);

    expect(changed.humanCount).toBe(9);
    expect(changed.aiCount).toBe(3);
  });

  it('ENG-CFG-03: a changed side with the same humanCount suggests a new count; the same side does not', () => {
    const fiveHumansAi = base({ infiltratorSide: 'ai', humanCount: 5, aiCount: 1 });
    const fiveHumansDisguised = base({ infiltratorSide: 'humans', humanCount: 5, aiCount: 9 });

    // The side change names humanCount 5, so the count stays at the base value (rules 2.2.3).
    expect(sanitizeConfig({ infiltratorSide: 'humans', humanCount: 5 }, fiveHumansAi).aiCount).toBe(11);
    expect(sanitizeConfig({ infiltratorSide: 'ai' }, fiveHumansAi).aiCount).toBe(1);
    expect(sanitizeConfig({ infiltratorSide: 'ai', humanCount: 5 }, fiveHumansDisguised).aiCount).toBe(1);
    expect(sanitizeConfig({ infiltratorSide: 'humans' }, fiveHumansDisguised).aiCount).toBe(9);
  });

  it('ENG-CFG-03: a humanCount clamped back to the base value is no change, so aiCount is kept', () => {
    const sevenHumans = base({ infiltratorSide: 'humans', humanCount: 7, aiCount: 4 });
    const sixHumans = base({ infiltratorSide: 'humans', humanCount: 6, aiCount: 4 });

    expect(sanitizeConfig({ humanCount: 12 }, sevenHumans)).toEqual(sevenHumans);
    // Contrast: from 6 the same request moves to 7, which suggests min(12, 16 - 7) = 9.
    expect(sanitizeConfig({ humanCount: 12 }, sixHumans).aiCount).toBe(9);
  });

  it('ENG-CFG-03: the suggestion uses the clamped humanCount: 40 humans become 15 (1 AI) or 7 (9 AI)', () => {
    const inModeAi = sanitizeConfig({ humanCount: 40 }, AI_BASE);
    const inModeHumans = sanitizeConfig({ infiltratorSide: 'humans', humanCount: 40 }, AI_BASE);

    expect(inModeAi.humanCount).toBe(15);
    expect(inModeAi.aiCount).toBe(1);
    expect(inModeHumans.humanCount).toBe(7);
    expect(inModeHumans.aiCount).toBe(9);
  });

  it('ENG-CFG-03: an explicit aiCount is kept even when humanCount or the side changes', () => {
    expect(sanitizeConfig({ humanCount: 10, aiCount: 4 }, AI_BASE).aiCount).toBe(4);
    // Contrast: the same request without aiCount gets the suggestion.
    expect(sanitizeConfig({ humanCount: 10 }, AI_BASE).aiCount).toBe(3);

    const fiveHumansAi = base({ infiltratorSide: 'ai', humanCount: 5, aiCount: 1 });
    expect(sanitizeConfig({ infiltratorSide: 'humans', aiCount: 4 }, fiveHumansAi).aiCount).toBe(4);
    // The side change alone drops humanCount to 1 (rules 2.2.3), which suggests 3 AI.
    expect(sanitizeConfig({ infiltratorSide: 'humans' }, fiveHumansAi).aiCount).toBe(3);
  });

  it.each([
    [0, 1],
    [-4, 1],
    [1, 1],
    [12, 12],
    [13, 12],
    [99, 12],
    [2.6, 3],
    [2.4, 2],
  ])('ENG-CFG-01: an explicit aiCount of %s becomes %d (range 1 to 12, rounded)', (requested, expected) => {
    expect(sanitizeConfig({ aiCount: requested }, AI_BASE).aiCount).toBe(expected);
  });

  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['a numeric string', '4'],
    ['null', null],
  ])('ENG-CFG-03: an aiCount of %s counts as not set, so the suggestion applies after a change', (_label, value) => {
    expect(sanitizeConfig({ humanCount: 10, aiCount: value }, AI_BASE).aiCount).toBe(3);
    // Contrast: a finite aiCount in the same request is kept.
    expect(sanitizeConfig({ humanCount: 10, aiCount: 4 }, AI_BASE).aiCount).toBe(4);
    // With no change to the table, the same value keeps the base aiCount.
    expect(sanitizeConfig({ aiCount: value }, AI_BASE).aiCount).toBe(5);
  });
});

describe('ENG-CFG-04: aiModels, unknown keys, and no playability check', () => {
  it('ENG-CFG-04: only string entries are kept, in order', () => {
    const mixed = ['a', 1, null, 'b', {}, undefined, ['c'], 'd', true];

    expect(sanitizeConfig({ aiModels: mixed }, BASE).aiModels).toEqual(['a', 'b', 'd']);
  });

  it('ENG-CFG-04: at most 12 entries are kept; exactly 12 are all kept (contrast)', () => {
    expect(sanitizeConfig({ aiModels: [...TWELVE_MODELS, 'm13'] }, BASE).aiModels).toEqual([
      ...TWELVE_MODELS,
    ]);
    expect(sanitizeConfig({ aiModels: [...TWELVE_MODELS] }, BASE).aiModels).toEqual([
      ...TWELVE_MODELS,
    ]);
    expect(sanitizeConfig({ aiModels: [...TWELVE_MODELS.slice(0, 11)] }, BASE).aiModels).toHaveLength(11);
  });

  it('ENG-CFG-04: entries that are not strings do not use up the 12 places', () => {
    expect(sanitizeConfig({ aiModels: [1, null, ...TWELVE_MODELS] }, BASE).aiModels).toEqual([
      ...TWELVE_MODELS,
    ]);
  });

  it('ENG-CFG-04: each entry is cut to 80 characters; an entry of 80 is unchanged (contrast)', () => {
    const result = sanitizeConfig(
      {
        aiModels: [
          'a'.repeat(80) + 'b',
          'a'.repeat(79) + 'bc',
          'a'.repeat(80),
          'short',
          'a'.repeat(500),
        ],
      },
      BASE,
    ).aiModels;

    expect(result).toEqual([
      'a'.repeat(80),
      'a'.repeat(79) + 'b',
      'a'.repeat(80),
      'short',
      'a'.repeat(80),
    ]);
  });

  it.each([
    ['a string', 'model-x'],
    ['null', null],
    ['a number', 42],
    ['true', true],
    ['an array-like object', { 0: 'x', length: 1 }],
  ])('ENG-CFG-04: aiModels given as %s is not an array, so the base list is kept', (_label, value) => {
    expect(sanitizeConfig({ aiModels: value }, BASE).aiModels).toEqual(['model-a', 'model-b']);
  });

  it('ENG-CFG-04: an array replaces the base list, so [] clears it and one with no strings gives []', () => {
    expect(sanitizeConfig({ aiModels: [] }, BASE).aiModels).toEqual([]);
    expect(sanitizeConfig({ aiModels: [1, null] }, BASE).aiModels).toEqual([]);
    // Contrast: leaving the key out keeps the base picks.
    expect(sanitizeConfig({}, BASE).aiModels).toEqual(['model-a', 'model-b']);
    expect(sanitizeConfig({ aiModels: ['model-z'] }, BASE).aiModels).toEqual(['model-z']);
  });

  it('ENG-CFG-04: unknown keys are ignored and the result has exactly the 17 settings', () => {
    const requested = { isHost: true, token: 'secret', roomCode: 'ABCD', constructor: 5, turnSeconds: 90 };
    const result = sanitizeConfig(requested, BASE);

    expect(Object.keys(result).sort()).toEqual([...ALL_CONFIG_KEYS].sort());
    // Contrast: the known key in the same request was taken, and nothing else moved.
    expect(result).toEqual({ ...BASE, turnSeconds: 90 });
  });

  it('ENG-CFG-04: a "__proto__" key is ignored and pollutes nothing', () => {
    const requested: unknown = JSON.parse('{"__proto__":{"turnSeconds":99},"voteSeconds":77}');
    const result = sanitizeConfig(requested, BASE);

    expect(result.voteSeconds).toBe(77);
    expect(result.turnSeconds).toBe(45);
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect((Object.prototype as Record<string, unknown>).turnSeconds).toBeUndefined();
  });

  it('ENG-CFG-04: the table is not checked for playability; Start refuses it instead', () => {
    // 15 humans and 12 AI are 27 players, and 3 humans against 3 AI is a lost game in mode 'ai'.
    const tooMany = sanitizeConfig({ humanCount: 15, aiCount: 12 }, AI_BASE);
    const noMajority = sanitizeConfig({ humanCount: 3, aiCount: 3 }, AI_BASE);

    expect([tooMany.humanCount, tooMany.aiCount]).toEqual([15, 12]);
    expect([noMajority.humanCount, noMajority.aiCount]).toEqual([3, 3]);
    expect(validateTable(15, 12, 'ai', true)).toBe('At most 16 players fit at the table.');
    expect(validateTable(3, 3, 'ai', true)).toBe(
      'Humans must outnumber the AI, or the machines win before anyone types a word.',
    );
    // Contrast: a table that can start is returned the same way.
    const playable = sanitizeConfig({ humanCount: 3, aiCount: 1 }, AI_BASE);
    expect([playable.humanCount, playable.aiCount]).toEqual([3, 1]);
    expect(validateTable(3, 1, 'ai', true)).toBeNull();
  });
});

/** The ranges of section 2.1, as literals, used to check a whole result. */
function expectInsideLimits(config: GameConfig, context: string): void {
  const ranges: Record<(typeof NUMERIC_FIELDS)[number], readonly [number, number]> = {
    humanCount: config.infiltratorSide === 'ai' ? [3, 15] : [1, 7],
    aiCount: [1, 12],
    turnSeconds: [5, 120],
    discussionRounds: [1, 3],
    accuseSeconds: [5, 120],
    voteSeconds: [5, 120],
    blackoutRoundSeconds: [3, 60],
    blackoutRounds: [1, 4],
    maxMessageChars: [40, 600],
    challengeSeconds: [10, 120],
  };
  for (const field of NUMERIC_FIELDS) {
    const [min, max] = ranges[field];
    const value = config[field];
    expect(Number.isInteger(value), `${context}: ${field} is an integer, got ${String(value)}`).toBe(true);
    expect(value, `${context}: ${field} is at least ${min}`).toBeGreaterThanOrEqual(min);
    expect(value, `${context}: ${field} is at most ${max}`).toBeLessThanOrEqual(max);
  }
  expect(config.aiModels.length, `${context}: at most 12 aiModels`).toBeLessThanOrEqual(12);
  for (const model of config.aiModels) {
    expect(typeof model, `${context}: every aiModels entry is a string`).toBe('string');
    expect(model.length, `${context}: every aiModels entry has at most 80 characters`).toBeLessThanOrEqual(80);
  }
}

describe('ENG-CFG-01: the result is always inside the limits', () => {
  const EXTREME_VALUES: ReadonlyArray<readonly [string, unknown]> = [
    ['-1e308', -1e308],
    ['minus one billion', -1e9],
    ['-1', -1],
    ['-0.5', -0.5],
    ['0', 0],
    ['0.1', 0.1],
    ['1', 1],
    ['2.5', 2.5],
    ['7', 7],
    ['15.5', 15.5],
    ['16', 16],
    ['121', 121],
    ['601', 601],
    ['one billion', 1e9],
    ['Number.MAX_VALUE', Number.MAX_VALUE],
    ...NOT_A_FINITE_NUMBER,
  ];

  it.each(['ai', 'humans'] as const)(
    'ENG-CFG-01: any value for every numeric setting gives integers inside the limits in mode %s',
    (side) => {
      for (const [label, value] of EXTREME_VALUES) {
        const requested = {
          ...partialOf(NUMERIC_FIELDS, value),
          infiltratorSide: side,
          aiModels: [value, 'x'.repeat(200), ...TWELVE_MODELS, ...TWELVE_MODELS],
        };

        expectInsideLimits(sanitizeConfig(requested, BASE), `${label} in mode ${side}`);
      }
    },
  );

  it('ENG-CFG-01: the failing control: the limit check rejects a result that is outside the limits', () => {
    expect(() => expectInsideLimits(base({ turnSeconds: 121 }), 'control')).toThrow();
    expect(() => expectInsideLimits(base({ humanCount: 8 }), 'control')).toThrow();
    expect(() => expectInsideLimits(base({ infiltratorSide: 'ai', humanCount: 2 }), 'control')).toThrow();
    expect(() => expectInsideLimits(base({ aiModels: ['a'.repeat(81)] }), 'control')).toThrow();
    // Contrast: a result inside the limits passes.
    expect(() => expectInsideLimits(base(), 'control')).not.toThrow();
  });
});

describe('ENG-RULE-09 and ENG-MOD-01: sanitizeConfig is pure', () => {
  const REQUESTED = {
    infiltratorSide: 'ai',
    humanCount: 10,
    turnSeconds: 99,
    enableGuardian: true,
    aiModels: ['x'.repeat(100), 7, 'b'],
  };

  it.each([
    ['ordinary objects', <T>(value: T): T => value],
    ['deep-frozen objects', deepFreeze],
  ])('ENG-RULE-09: %s as arguments are left unchanged', (_label, prepare) => {
    const partial = prepare(structuredClone(REQUESTED));
    const current = prepare(base());
    const partialBefore = structuredClone(partial);
    const currentBefore = structuredClone(current);

    const result = sanitizeConfig(partial, current);

    expect(partial).toEqual(partialBefore);
    expect(current).toEqual(currentBefore);
    // Contrast: the call did work. The result differs from the base while the base is intact.
    expect(result.turnSeconds).toBe(99);
    expect(result.infiltratorSide).toBe('ai');
    expect(result.humanCount).toBe(10);
    expect(result.aiCount).toBe(3);
    expect(result.aiModels).toEqual(['x'.repeat(80), 'b']);
    expect(current.turnSeconds).toBe(45);
    expect(current.infiltratorSide).toBe('humans');
  });

  it('ENG-RULE-09: the failing control: a frozen argument rejects a write', () => {
    const frozen = deepFreeze(base());

    expect(() => {
      frozen.turnSeconds = 1;
    }).toThrow(TypeError);
    expect(() => {
      frozen.aiModels.push('model-c');
    }).toThrow(TypeError);
  });

  it('ENG-RULE-09: the frozen DEFAULT_CONFIG works as a base and the result is an ordinary mutable copy', () => {
    const result = sanitizeConfig({ turnSeconds: 60 }, DEFAULT_CONFIG);

    expect(result).toEqual({ ...DEFAULT_CONFIG, turnSeconds: 60 });
    expect(sanitizeConfig({}, DEFAULT_CONFIG)).toEqual(DEFAULT_CONFIG);
    expect(Object.isFrozen(result)).toBe(false);
    expect(Object.isFrozen(result.aiModels)).toBe(false);
    result.aiModels.push('model-c');
    expect(DEFAULT_CONFIG.aiModels).toEqual([]);
    // Contrast: the default itself stays frozen.
    expect(Object.isFrozen(DEFAULT_CONFIG)).toBe(true);
  });

  it('ENG-RULE-09: equal arguments give equal results that share nothing, whatever was called before', () => {
    const first = sanitizeConfig(REQUESTED, BASE);
    // A different call in between must not change a later answer to the first call.
    sanitizeConfig({ infiltratorSide: 'ai', humanCount: 3, aiModels: ['other'] }, AI_BASE);
    const second = sanitizeConfig(REQUESTED, BASE);

    expect(second).toEqual(first);
    expect(second).not.toBe(first);
    expect(second.aiModels).not.toBe(first.aiModels);

    // Changing one result changes nothing that a later call returns.
    first.turnSeconds = 1;
    first.aiModels.push('changed');
    expect(sanitizeConfig(REQUESTED, BASE)).toEqual(second);
    // Contrast: a different base gives a different result.
    expect(sanitizeConfig(REQUESTED, base({ voteSeconds: 77 }))).not.toEqual(second);
  });

  it('ENG-MOD-01: sanitizeConfig reads no clock, uses no Math.random, and starts no timer', () => {
    const random = vi.spyOn(Math, 'random');
    const now = vi.spyOn(Date, 'now');
    const timeout = vi.spyOn(globalThis, 'setTimeout');
    const interval = vi.spyOn(globalThis, 'setInterval');

    sanitizeConfig(REQUESTED, BASE);
    sanitizeConfig({ humanCount: 10 }, AI_BASE);
    sanitizeConfig({}, DEFAULT_CONFIG);

    expect(random).not.toHaveBeenCalled();
    expect(now).not.toHaveBeenCalled();
    expect(timeout).not.toHaveBeenCalled();
    expect(interval).not.toHaveBeenCalled();

    // The failing control: each spy does register a direct call.
    Math.random();
    Date.now();
    clearTimeout(setTimeout(() => undefined, 0));
    clearInterval(setInterval(() => undefined, 1000));
    expect(random).toHaveBeenCalledTimes(1);
    expect(now).toHaveBeenCalledTimes(1);
    expect(timeout).toHaveBeenCalledTimes(1);
    expect(interval).toHaveBeenCalledTimes(1);
  });
});

describe('rules 2.2.3 / build/18 section 6.2: default table and the human count on a mode change', () => {
  /** A mode 'ai' table with 5 humans and 1 AI, built from the defaults. */
  const FIVE_HUMANS_AI: GameConfig = {
    ...DEFAULT_CONFIG,
    aiModels: [],
    infiltratorSide: 'ai',
    humanCount: 5,
    aiCount: 1,
  };

  it('the defaults are 3 humans and 1 AI, and an empty request keeps them', () => {
    expect(DEFAULT_CONFIG.humanCount).toBe(3);
    expect(DEFAULT_CONFIG.aiCount).toBe(1);

    const result = sanitizeConfig({}, DEFAULT_CONFIG);
    expect(result.humanCount).toBe(3);
    expect(result.aiCount).toBe(1);
  });

  it('a switch to "humans" with no humanCount starts at 1 human, which suggests 3 AI', () => {
    const result = sanitizeConfig({ infiltratorSide: 'humans' }, FIVE_HUMANS_AI);

    expect(result.infiltratorSide).toBe('humans');
    expect(result.humanCount).toBe(1);
    expect(result.aiCount).toBe(3);
  });

  it('a switch back to "ai" with no humanCount starts at 3 humans, which suggests 1 AI', () => {
    const disguised = sanitizeConfig({ infiltratorSide: 'humans' }, FIVE_HUMANS_AI);
    const result = sanitizeConfig({ infiltratorSide: 'ai' }, disguised);

    expect(result.infiltratorSide).toBe('ai');
    expect(result.humanCount).toBe(3);
    expect(result.aiCount).toBe(1);
  });

  it('an explicit humanCount with a side change is kept, and the AI count follows it', () => {
    const result = sanitizeConfig({ infiltratorSide: 'humans', humanCount: 4 }, FIVE_HUMANS_AI);

    expect(result.humanCount).toBe(4);
    // min(12, 16 - 4) = 12, and 4 * 3 = 12.
    expect(result.aiCount).toBe(12);
  });

  it('a change that keeps the side keeps the base humanCount and aiCount (contrast)', () => {
    const result = sanitizeConfig({ turnSeconds: 40 }, FIVE_HUMANS_AI);

    expect(result.turnSeconds).toBe(40);
    expect(result.humanCount).toBe(5);
    expect(result.aiCount).toBe(1);
  });

  it('a non-finite humanCount with a side change counts as not set', () => {
    const result = sanitizeConfig({ infiltratorSide: 'humans', humanCount: Number.NaN }, FIVE_HUMANS_AI);

    expect(result.humanCount).toBe(1);
  });
});
