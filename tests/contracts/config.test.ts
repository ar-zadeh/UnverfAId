import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  CONFIG_LIMITS,
  DEFAULT_CONFIG,
  type GameConfig,
} from '../../src/shared/protocol.js';

// Expected values are literals typed here from build/03-game-rules.md section 2.1.
// They are not imported from the module under test.

const EXPECTED_DEFAULTS: Readonly<GameConfig> = {
  infiltratorSide: 'ai',
  humanCount: 3,
  aiCount: 1,
  turnSeconds: 30,
  discussionRounds: 1,
  accuseSeconds: 25,
  voteSeconds: 30,
  blackoutRoundSeconds: 15,
  blackoutRounds: 2,
  maxMessageChars: 240,
  enableGuardian: true,
  enableExaminer: false,
  startWithDay: true,
  statusReports: false,
  icebreaker: true,
  challenges: false,
  challengeSeconds: 30,
  aiModels: [],
};

const EXPECTED_FIELD_NAMES = [
  'accuseSeconds',
  'aiCount',
  'aiModels',
  'blackoutRoundSeconds',
  'blackoutRounds',
  'challengeSeconds',
  'challenges',
  'discussionRounds',
  'enableExaminer',
  'enableGuardian',
  'humanCount',
  'icebreaker',
  'infiltratorSide',
  'maxMessageChars',
  'startWithDay',
  'statusReports',
  'turnSeconds',
  'voteSeconds',
];

// Numeric fields with their min and max from the brief table (section 2.1).
const EXPECTED_NUMERIC_LIMITS = {
  humanCount: { min: 1, max: 15 },
  aiCount: { min: 1, max: 12 },
  turnSeconds: { min: 5, max: 120 },
  discussionRounds: { min: 1, max: 3 },
  accuseSeconds: { min: 5, max: 120 },
  voteSeconds: { min: 5, max: 120 },
  blackoutRoundSeconds: { min: 3, max: 60 },
  blackoutRounds: { min: 1, max: 4 },
  maxMessageChars: { min: 40, max: 600 },
  challengeSeconds: { min: 10, max: 120 },
} as const;

const EXPECTED_HUMAN_COUNT_BY_SIDE = {
  ai: { min: 3, max: 15 },
  humans: { min: 1, max: 7 },
} as const;

const EXPECTED_AI_MODELS_LIMITS = { maxEntries: 12, maxChars: 80 } as const;

type NumericField = keyof typeof EXPECTED_NUMERIC_LIMITS;

const NUMERIC_FIELDS = Object.keys(EXPECTED_NUMERIC_LIMITS) as NumericField[];

/** Test-local oracle for the aiModels limits, built only from the literal table above. */
function withinAiModelLimits(models: readonly string[]): boolean {
  return (
    models.length <= EXPECTED_AI_MODELS_LIMITS.maxEntries &&
    models.every((model) => model.length <= EXPECTED_AI_MODELS_LIMITS.maxChars)
  );
}

/** Writes a property through an unchecked reference. Strict-mode writes to frozen objects throw. */
function assignUnchecked(target: object, key: string, value: unknown): void {
  (target as Record<string, unknown>)[key] = value;
}

describe('CON-CFG-01: DEFAULT_CONFIG', () => {
  it('CON-CFG-01: DEFAULT_CONFIG equals the 18 brief defaults from section 2.1', () => {
    expect(DEFAULT_CONFIG).toEqual(EXPECTED_DEFAULTS);
  });

  it('CON-CFG-01: DEFAULT_CONFIG has exactly 18 keys', () => {
    expect(Object.keys(DEFAULT_CONFIG)).toHaveLength(18);
  });

  it('CON-CFG-01: DEFAULT_CONFIG keys are exactly the 18 GameConfig field names', () => {
    expect(Object.keys(DEFAULT_CONFIG).sort()).toEqual(EXPECTED_FIELD_NAMES);
  });

  it('CON-CFG-01: GameConfig has the 18 literal field names and no others', () => {
    expectTypeOf<keyof GameConfig>().toEqualTypeOf<
      | 'infiltratorSide'
      | 'humanCount'
      | 'aiCount'
      | 'turnSeconds'
      | 'discussionRounds'
      | 'accuseSeconds'
      | 'voteSeconds'
      | 'blackoutRoundSeconds'
      | 'blackoutRounds'
      | 'maxMessageChars'
      | 'enableGuardian'
      | 'enableExaminer'
      | 'startWithDay'
      | 'statusReports'
      | 'icebreaker'
      | 'challenges'
      | 'challengeSeconds'
      | 'aiModels'
    >();
  });

  it('CON-CFG-01: infiltratorSide defaults to ai, not humans (contrast)', () => {
    expect(DEFAULT_CONFIG.infiltratorSide).toBe('ai');
    expect(DEFAULT_CONFIG.infiltratorSide).not.toBe('humans');
  });

  it('CON-CFG-01: the three on-by-default booleans are true', () => {
    expect(DEFAULT_CONFIG.enableGuardian).toBe(true);
    expect(DEFAULT_CONFIG.startWithDay).toBe(true);
    expect(DEFAULT_CONFIG.icebreaker).toBe(true);
  });

  it('CON-CFG-01: the Examiner, challenges and status reports default to off (playtest 2026-11-18)', () => {
    expect(DEFAULT_CONFIG.enableExaminer).toBe(false);
    expect(DEFAULT_CONFIG.challenges).toBe(false);
    expect(DEFAULT_CONFIG.statusReports).toBe(false);
    const booleans = Object.entries(DEFAULT_CONFIG).filter(([, value]) => typeof value === 'boolean');
    expect(booleans.filter(([, value]) => value === false).map(([key]) => key).sort()).toEqual(['challenges', 'enableExaminer', 'statusReports']);
  });

  it('CON-CFG-01: aiModels defaults to an empty array (mock mode)', () => {
    expect(DEFAULT_CONFIG.aiModels).toEqual([]);
    expect(DEFAULT_CONFIG.aiModels).toHaveLength(0);
  });
});

describe('CON-CFG-02: CONFIG_LIMITS numeric ranges', () => {
  it.each(NUMERIC_FIELDS)('CON-CFG-02: %s has the brief min and max', (field) => {
    expect(CONFIG_LIMITS[field].min).toBe(EXPECTED_NUMERIC_LIMITS[field].min);
    expect(CONFIG_LIMITS[field].max).toBe(EXPECTED_NUMERIC_LIMITS[field].max);
  });

  it('CON-CFG-02: humanCount global range is 1 to 15', () => {
    expect(CONFIG_LIMITS.humanCount.min).toBe(1);
    expect(CONFIG_LIMITS.humanCount.max).toBe(15);
  });

  it('CON-CFG-02: humanCount per-side ranges are ai 3 to 15 and humans 1 to 7', () => {
    expect(CONFIG_LIMITS.humanCount.bySide.ai).toEqual(EXPECTED_HUMAN_COUNT_BY_SIDE.ai);
    expect(CONFIG_LIMITS.humanCount.bySide.humans).toEqual(EXPECTED_HUMAN_COUNT_BY_SIDE.humans);
  });

  it('CON-CFG-02: the ai and humans ranges are not the same (contrast)', () => {
    expect(CONFIG_LIMITS.humanCount.bySide.ai.min).not.toBe(
      CONFIG_LIMITS.humanCount.bySide.humans.min,
    );
    expect(CONFIG_LIMITS.humanCount.bySide.ai.max).not.toBe(
      CONFIG_LIMITS.humanCount.bySide.humans.max,
    );
  });

  it('CON-CFG-02: humanCount 8 is outside the humans range but inside the global range', () => {
    const humans = CONFIG_LIMITS.humanCount.bySide.humans;
    const global = CONFIG_LIMITS.humanCount;
    expect(8 >= humans.min && 8 <= humans.max).toBe(false);
    expect(8 >= global.min && 8 <= global.max).toBe(true);
  });

  it('CON-CFG-02: humanCount 4 is inside the ai range and the humans range', () => {
    const ai = CONFIG_LIMITS.humanCount.bySide.ai;
    const humans = CONFIG_LIMITS.humanCount.bySide.humans;
    expect(4 >= ai.min && 4 <= ai.max).toBe(true);
    expect(4 >= humans.min && 4 <= humans.max).toBe(true);
  });

  it('CON-CFG-02: humanCount 2 is outside the ai range but inside the humans range (contrast)', () => {
    const ai = CONFIG_LIMITS.humanCount.bySide.ai;
    const humans = CONFIG_LIMITS.humanCount.bySide.humans;
    expect(2 >= ai.min && 2 <= ai.max).toBe(false);
    expect(2 >= humans.min && 2 <= humans.max).toBe(true);
  });
});

describe('CON-CFG-02: CONFIG_LIMITS aiModels limits', () => {
  it('CON-CFG-02: aiModels allows at most 12 entries', () => {
    expect(CONFIG_LIMITS.aiModels.maxEntries).toBe(12);
  });

  it('CON-CFG-02: aiModels allows at most 80 characters per entry', () => {
    expect(CONFIG_LIMITS.aiModels.maxChars).toBe(80);
  });

  it('CON-CFG-02: 12 entries of 80 characters pass the aiModels limits', () => {
    const models = Array.from({ length: 12 }, () => 'a'.repeat(80));
    expect(withinAiModelLimits(models)).toBe(true);
  });

  it('CON-CFG-02: 13 entries fail the aiModels limits (contrast)', () => {
    const models = Array.from({ length: 13 }, () => 'a');
    expect(withinAiModelLimits(models)).toBe(false);
  });

  it('CON-CFG-02: an 81-character entry fails the aiModels limits (contrast)', () => {
    expect(withinAiModelLimits(['a'.repeat(81)])).toBe(false);
  });

  it('CON-CFG-02: the empty default aiModels passes the aiModels limits', () => {
    expect(withinAiModelLimits(DEFAULT_CONFIG.aiModels)).toBe(true);
  });
});

describe('CON-CFG-02: every default lies within its range', () => {
  it.each(NUMERIC_FIELDS)('CON-CFG-02: default %s lies within its min and max', (field) => {
    const value = DEFAULT_CONFIG[field];
    expect(value).toBeGreaterThanOrEqual(EXPECTED_NUMERIC_LIMITS[field].min);
    expect(value).toBeLessThanOrEqual(EXPECTED_NUMERIC_LIMITS[field].max);
  });

  it('CON-CFG-02: default humanCount 3 lies within the ai side range for the default side', () => {
    expect(DEFAULT_CONFIG.infiltratorSide).toBe('ai');
    expect(DEFAULT_CONFIG.humanCount).toBeGreaterThanOrEqual(
      EXPECTED_HUMAN_COUNT_BY_SIDE.ai.min,
    );
    expect(DEFAULT_CONFIG.humanCount).toBeLessThanOrEqual(EXPECTED_HUMAN_COUNT_BY_SIDE.ai.max);
  });
});

describe('CON-CFG-03: frozen objects and arrays', () => {
  it('CON-CFG-03: DEFAULT_CONFIG is frozen', () => {
    expect(Object.isFrozen(DEFAULT_CONFIG)).toBe(true);
  });

  it('CON-CFG-03: DEFAULT_CONFIG.aiModels is frozen', () => {
    expect(Object.isFrozen(DEFAULT_CONFIG.aiModels)).toBe(true);
  });

  it('CON-CFG-03: CONFIG_LIMITS and every nested object are frozen', () => {
    const nested: readonly object[] = [
      CONFIG_LIMITS,
      CONFIG_LIMITS.humanCount,
      CONFIG_LIMITS.humanCount.bySide,
      CONFIG_LIMITS.humanCount.bySide.ai,
      CONFIG_LIMITS.humanCount.bySide.humans,
      CONFIG_LIMITS.aiCount,
      CONFIG_LIMITS.turnSeconds,
      CONFIG_LIMITS.discussionRounds,
      CONFIG_LIMITS.accuseSeconds,
      CONFIG_LIMITS.voteSeconds,
      CONFIG_LIMITS.blackoutRoundSeconds,
      CONFIG_LIMITS.blackoutRounds,
      CONFIG_LIMITS.maxMessageChars,
      CONFIG_LIMITS.challengeSeconds,
      CONFIG_LIMITS.aiModels,
    ];
    for (const object of nested) {
      expect(Object.isFrozen(object)).toBe(true);
    }
  });

  it('CON-CFG-03: assigning a scalar on DEFAULT_CONFIG throws TypeError', () => {
    expect(() => assignUnchecked(DEFAULT_CONFIG, 'humanCount', 9)).toThrow(TypeError);
    expect(DEFAULT_CONFIG.humanCount).toBe(3);
  });

  it('CON-CFG-03: pushing to DEFAULT_CONFIG.aiModels throws TypeError and leaves it empty', () => {
    expect(() => (DEFAULT_CONFIG.aiModels as string[]).push('model-x')).toThrow(TypeError);
    expect(DEFAULT_CONFIG.aiModels).toEqual([]);
  });

  it('CON-CFG-03: a plain array accepts push (contrast for the frozen aiModels check)', () => {
    const plain: string[] = [];
    plain.push('model-x');
    expect(plain).toEqual(['model-x']);
  });

  it('CON-CFG-03: assigning a nested CONFIG_LIMITS value throws and the later read is unchanged', () => {
    expect(() => assignUnchecked(CONFIG_LIMITS.humanCount.bySide.ai, 'min', 1)).toThrow(TypeError);
    expect(CONFIG_LIMITS.humanCount.bySide.ai.min).toBe(3);
  });

  it('CON-CFG-03: assigning a top-level CONFIG_LIMITS entry throws and the later read is unchanged', () => {
    expect(() =>
      assignUnchecked(CONFIG_LIMITS, 'turnSeconds', { min: 1, max: 999 }),
    ).toThrow(TypeError);
    expect(CONFIG_LIMITS.turnSeconds).toEqual({ min: 5, max: 120 });
  });

  it('CON-CFG-03: a failed write to CONFIG_LIMITS.aiModels leaves maxEntries at 12', () => {
    expect(() => assignUnchecked(CONFIG_LIMITS.aiModels, 'maxEntries', 99)).toThrow(TypeError);
    expect(CONFIG_LIMITS.aiModels.maxEntries).toBe(12);
  });

  it('CON-CFG-03: a later read of DEFAULT_CONFIG after failed writes equals the brief defaults', () => {
    expect(() => assignUnchecked(DEFAULT_CONFIG, 'infiltratorSide', 'humans')).toThrow(TypeError);
    expect(() => assignUnchecked(DEFAULT_CONFIG, 'enableGuardian', false)).toThrow(TypeError);
    expect(DEFAULT_CONFIG).toEqual(EXPECTED_DEFAULTS);
  });

  it('CON-CFG-03: a spread copy is mutable and leaves DEFAULT_CONFIG unchanged (contrast)', () => {
    const copy: GameConfig = { ...DEFAULT_CONFIG, aiModels: [] };
    copy.humanCount = 9;
    expect(copy.humanCount).toBe(9);
    expect(DEFAULT_CONFIG.humanCount).toBe(3);
  });

  it('CON-CFG-03: a spread copy still shares the frozen aiModels array, so pushing to it throws', () => {
    const copy: GameConfig = { ...DEFAULT_CONFIG };
    expect(() => copy.aiModels.push('model-x')).toThrow(TypeError);
    expect(DEFAULT_CONFIG.aiModels).toEqual([]);
  });
});
