import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  AccusationsSchema,
  BRAIN_FALLBACKS,
  BRAIN_METHODS,
  BlackoutTargetSchema,
  ChallengeGrantSchema,
  ChallengeRequestSchema,
  DECISION_JSON_SCHEMAS,
  DECISION_NAMES,
  DECISION_SCHEMAS,
  DayReactionSchema,
  IcebreakerAnswersSchema,
  OPTIONAL_BRAIN_METHODS,
  SpeakTurnSchema,
  StatusVoteDecisionSchema,
  VoteDecisionSchema,
  matchCandidateName,
  type Brain,
  type BrainFactory,
  type BrainIdentity,
  type BrainMethod,
  type CandidatesContext,
  type ChallengeContext,
  type ChooseContext,
  type GrantContext,
  type ReactContext,
  type SpeakContext,
  type StatusVoteContext,
  type TableInfo,
} from '../../src/server/agents/contract.js';
import type { GameConfig, Phase } from '../../src/shared/protocol.js';

// Literal expectations are typed from build/05-ai-players-and-prompts.md sections 3 and 4
// and from the 01-contracts design. They are not computed by the module under test.

// Each decision as a valid literal example, with its 05 section 4 field list.
const DECISIONS = {
  speak_turn: {
    schema: SpeakTurnSchema,
    fields: ['notes', 'message'],
    valid: { notes: 'Cedar is quiet.', message: 'Ash, why did you vote Birch?' },
  },
  icebreaker_answers: {
    schema: IcebreakerAnswersSchema,
    fields: ['notes', 'answers'],
    valid: { notes: 'Kept it ordinary.', answers: ['toast cut into triangles', 'cereal before bed', 'oreos twisted apart', 'fries in a milkshake'] },
  },
  vote: {
    schema: VoteDecisionSchema,
    fields: ['notes', 'vote'],
    valid: { notes: 'Stay consistent.', vote: 'Birch' },
  },
  blackout_target: {
    schema: BlackoutTargetSchema,
    fields: ['notes', 'target'],
    valid: { notes: 'Erase the loud one.', target: 'Ash' },
  },
  accusations: {
    schema: AccusationsSchema,
    fields: ['notes', 'accuse'],
    valid: { notes: 'Two suspects.', accuse: ['Ash', 'Birch'] },
  },
  status_vote: {
    schema: StatusVoteDecisionSchema,
    fields: ['notes', 'raise'],
    valid: { notes: 'Report is fine.', raise: true },
  },
  day_reaction: {
    schema: DayReactionSchema,
    fields: ['notes', 'action'],
    valid: { notes: 'Nice point.', action: 'thumbs_up' },
  },
  challenge_request: {
    schema: ChallengeRequestSchema,
    fields: ['notes', 'action'],
    valid: { notes: 'Worth a challenge.', action: 'challenge' },
  },
  challenge_grant: {
    schema: ChallengeGrantSchema,
    fields: ['notes', 'give_floor_to'],
    valid: { notes: 'Let Birch answer.', give_floor_to: 'Birch' },
  },
} as const;

type DecisionKey = keyof typeof DECISIONS;

// A literal value of the wrong type for each field name (used for the wrong-type case).
const WRONG_TYPE: Record<string, unknown> = {
  notes: 42,
  message: false,
  vote: null,
  target: ['Ash'],
  accuse: 'Ash',
  raise: 'yes',
  action: 'thumbs_sideways',
  give_floor_to: 7,
  answers: 'toast',
};

describe('CON-BRAIN-01: method names', () => {
  it('BRAIN_METHODS lists the nine methods in 05 section 3 order', () => {
    expect(BRAIN_METHODS).toEqual([
      'speak',
      'accuse',
      'vote',
      'statusVote',
      'blackoutSignal',
      'choose',
      'react',
      'challenge',
      'grant',
    ]);
  });

  it('OPTIONAL_BRAIN_METHODS lists exactly statusVote, react, challenge, grant', () => {
    expect(OPTIONAL_BRAIN_METHODS).toEqual(['statusVote', 'react', 'challenge', 'grant']);
  });

  it('CON-BRAIN-01: the five required methods are not optional and the four optional methods are', () => {
    expect(BRAIN_METHODS.filter((m) => !(OPTIONAL_BRAIN_METHODS as readonly string[]).includes(m))).toEqual([
      'speak',
      'accuse',
      'vote',
      'blackoutSignal',
      'choose',
    ]);
  });
});

describe('CON-BRAIN-04: BRAIN_FALLBACKS literals', () => {
  it('CON-BRAIN-04: speak falls back to { text: null }', () => {
    expect(BRAIN_FALLBACKS.speak).toEqual({ text: null });
  });

  it('CON-BRAIN-04: accuse falls back to an empty list', () => {
    expect(BRAIN_FALLBACKS.accuse).toEqual([]);
  });

  it('CON-BRAIN-04: vote, choose, react, and grant fall back to null', () => {
    expect(BRAIN_FALLBACKS.vote).toBeNull();
    expect(BRAIN_FALLBACKS.choose).toBeNull();
    expect(BRAIN_FALLBACKS.react).toBeNull();
    expect(BRAIN_FALLBACKS.grant).toBeNull();
  });

  it('CON-BRAIN-04: statusVote and challenge fall back to false', () => {
    expect(BRAIN_FALLBACKS.statusVote).toBe(false);
    expect(BRAIN_FALLBACKS.challenge).toBe(false);
  });

  it('CON-BRAIN-04: blackoutSignal falls back to { target: null }', () => {
    expect(BRAIN_FALLBACKS.blackoutSignal).toEqual({ target: null });
  });

  it('CON-BRAIN-04: the fallback table has exactly the nine method keys', () => {
    expect(Object.keys(BRAIN_FALLBACKS).sort()).toEqual([...BRAIN_METHODS].sort());
  });

  it('CON-BRAIN-04: the fallback table and its nested objects are frozen', () => {
    expect(Object.isFrozen(BRAIN_FALLBACKS)).toBe(true);
    expect(Object.isFrozen(BRAIN_FALLBACKS.accuse)).toBe(true);
    expect(Object.isFrozen(BRAIN_FALLBACKS.speak)).toBe(true);
  });

  it('CON-BRAIN-04: writing to a fallback throws TypeError', () => {
    const table = BRAIN_FALLBACKS as Record<string, unknown>;
    expect(() => {
      table.vote = 'Ash';
    }).toThrow(TypeError);
    expect(BRAIN_FALLBACKS.vote).toBeNull();
  });
});

describe('CON-BRAIN-03: decision schemas accept their literal examples', () => {
  for (const name of Object.keys(DECISIONS) as DecisionKey[]) {
    it(`CON-BRAIN-03: ${name} accepts its valid example and parses to the same object`, () => {
      const example = DECISIONS[name];
      expect(DECISIONS[name].schema.parse(example.valid)).toEqual(example.valid);
    });
  }

  it('CON-BRAIN-03: an example with an extra key fails for every decision', () => {
    for (const name of Object.keys(DECISIONS) as DecisionKey[]) {
      const withExtra = { ...DECISIONS[name].valid, extra: 'x' };
      expect(DECISIONS[name].schema.safeParse(withExtra).success).toBe(false);
    }
  });

  it('CON-BRAIN-03: the valid example without an extra key still passes (contrast)', () => {
    expect(SpeakTurnSchema.safeParse({ notes: 'n', message: 'm' }).success).toBe(true);
    expect(SpeakTurnSchema.safeParse({ notes: 'n', message: 'm', extra: 'x' }).success).toBe(false);
  });

  it('CON-BRAIN-03: an example missing any single field fails for every decision', () => {
    for (const name of Object.keys(DECISIONS) as DecisionKey[]) {
      const { fields, valid } = DECISIONS[name];
      for (const field of fields) {
        const { [field]: _removed, ...rest } = valid as Record<string, unknown>;
        expect(DECISIONS[name].schema.safeParse(rest).success, `${name} without ${field}`).toBe(false);
      }
    }
  });

  it('CON-BRAIN-03: a wrong-typed field fails for every decision (and the correct type passes)', () => {
    for (const name of Object.keys(DECISIONS) as DecisionKey[]) {
      const { fields, valid } = DECISIONS[name];
      for (const field of fields) {
        const wrong = { ...(valid as Record<string, unknown>), [field]: WRONG_TYPE[field] };
        expect(DECISIONS[name].schema.safeParse(wrong).success, `${name}.${field}`).toBe(false);
      }
    }
    expect(DECISION_SCHEMAS.vote.safeParse({ notes: 'n', vote: 'Ash' }).success).toBe(true);
    expect(DECISION_SCHEMAS.vote.safeParse({ notes: 'n', vote: null }).success).toBe(false);
  });

  it('CON-BRAIN-03: day_reaction and challenge_request accept only their listed enum values', () => {
    expect(DayReactionSchema.safeParse({ notes: '', action: 'none' }).success).toBe(true);
    expect(DayReactionSchema.safeParse({ notes: '', action: 'thumbs_down' }).success).toBe(true);
    expect(DayReactionSchema.safeParse({ notes: '', action: 'point' }).success).toBe(false);
    expect(ChallengeRequestSchema.safeParse({ notes: '', action: 'pass' }).success).toBe(true);
    expect(ChallengeRequestSchema.safeParse({ notes: '', action: 'grant' }).success).toBe(false);
  });

  it('CON-BRAIN-03: accusations accepts an empty list and refuses a non-string entry', () => {
    expect(AccusationsSchema.safeParse({ notes: '', accuse: [] }).success).toBe(true);
    expect(AccusationsSchema.safeParse({ notes: '', accuse: ['Ash', 3] }).success).toBe(false);
  });

  it('CON-BRAIN-03: DECISION_NAMES lists exactly the nine decision schemas', () => {
    expect([...DECISION_NAMES]).toEqual([
      'speak_turn',
      'icebreaker_answers',
      'vote',
      'blackout_target',
      'accusations',
      'status_vote',
      'day_reaction',
      'challenge_request',
      'challenge_grant',
    ]);
    expect(Object.keys(DECISION_SCHEMAS).sort()).toEqual([...DECISION_NAMES].sort());
    expect(Object.isFrozen(DECISION_NAMES)).toBe(true);
  });
});

describe('CON-BRAIN-03: derived JSON Schemas are closed', () => {
  for (const name of Object.keys(DECISIONS) as DecisionKey[]) {
    it(`CON-BRAIN-03: ${name} JSON Schema is an object with additionalProperties false and every field required`, () => {
      const schema = DECISION_JSON_SCHEMAS[name];
      const { fields } = DECISIONS[name];
      expect(schema.type).toBe('object');
      expect(schema.additionalProperties).toBe(false);
      expect(Object.keys(schema.properties as object).sort()).toEqual([...fields].sort());
      expect([...(schema.required as string[])].sort()).toEqual([...fields].sort());
    });
  }

  it('CON-BRAIN-03: the accusations JSON Schema types accuse as an array of strings', () => {
    const properties = DECISION_JSON_SCHEMAS.accusations.properties as Record<string, unknown>;
    expect(properties.accuse).toMatchObject({ type: 'array', items: { type: 'string' } });
  });

  it('CON-BRAIN-03: the icebreaker_answers JSON Schema types answers as an array of strings, with no item limits (build/19)', () => {
    const properties = DECISION_JSON_SCHEMAS.icebreaker_answers.properties as Record<string, Record<string, unknown>>;
    expect(properties.answers).toMatchObject({ type: 'array', items: { type: 'string' } });
    expect(properties.answers).not.toHaveProperty('minItems');
    expect(properties.answers).not.toHaveProperty('maxItems');
    expect(IcebreakerAnswersSchema.safeParse({ notes: '', answers: [] }).success).toBe(true);
    expect(IcebreakerAnswersSchema.safeParse({ notes: '', answers: Array.from({ length: 9 }, () => 'x') }).success).toBe(true);
    expect(IcebreakerAnswersSchema.safeParse({ notes: '', answers: ['toast', 3] }).success).toBe(false);
  });

  it('CON-BRAIN-03: the day_reaction JSON Schema lists exactly the three action values', () => {
    const properties = DECISION_JSON_SCHEMAS.day_reaction.properties as Record<string, unknown>;
    expect(properties.action).toMatchObject({ enum: ['none', 'thumbs_up', 'thumbs_down'] });
  });

  it('CON-BRAIN-03: the derived JSON Schema objects are frozen', () => {
    expect(Object.isFrozen(DECISION_JSON_SCHEMAS)).toBe(true);
    expect(Object.isFrozen(DECISION_JSON_SCHEMAS.vote)).toBe(true);
  });
});

describe('CON-BRAIN-05: matchCandidateName', () => {
  const candidates = ['Ash', 'Birch', 'Cedar'];

  it('CON-BRAIN-05: returns the candidate as listed for a case-insensitive exact match', () => {
    expect(matchCandidateName('ash', candidates)).toBe('Ash');
    expect(matchCandidateName('BIRCH', candidates)).toBe('Birch');
  });

  it('CON-BRAIN-05: trims surrounding whitespace before matching', () => {
    expect(matchCandidateName('  Cedar \t', candidates)).toBe('Cedar');
  });

  it('CON-BRAIN-05: refuses partial matches, empty and whitespace-only names, and non-strings (contrast)', () => {
    expect(matchCandidateName('Ash ', ['Ashton'])).toBeNull();
    expect(matchCandidateName('As', candidates)).toBeNull();
    expect(matchCandidateName('Ashe', candidates)).toBeNull();
    expect(matchCandidateName('', candidates)).toBeNull();
    expect(matchCandidateName('   ', candidates)).toBeNull();
    expect(matchCandidateName(null, candidates)).toBeNull();
    expect(matchCandidateName(undefined, candidates)).toBeNull();
    expect(matchCandidateName(['Ash'], candidates)).toBeNull();
    expect(matchCandidateName(1, candidates)).toBeNull();
  });

  it('CON-BRAIN-05: returns the first matching candidate in list order and null for an empty list', () => {
    expect(matchCandidateName('ash', ['Ash', 'ASH'])).toBe('Ash');
    expect(matchCandidateName('Ash', [])).toBeNull();
  });
});

describe('CON-BRAIN-01/02: type-level contract', () => {
  it('CON-BRAIN-01: the five required methods have no undefined in their type; the four optional methods do', () => {
    expectTypeOf<Brain['speak']>().toEqualTypeOf<
      (ctx: SpeakContext, budgetMs: number) => Promise<{ text: string | null }>
    >();
    expectTypeOf<Brain['vote']>().toEqualTypeOf<
      (ctx: CandidatesContext, budgetMs: number) => Promise<string | null>
    >();
    expectTypeOf<Brain['choose']>().toEqualTypeOf<
      (ctx: ChooseContext, budgetMs: number) => Promise<string | null>
    >();
    expectTypeOf<Brain['statusVote']>().toEqualTypeOf<
      ((ctx: StatusVoteContext, budgetMs: number) => Promise<boolean>) | undefined
    >();
    expectTypeOf<Brain['react']>().toEqualTypeOf<
      | ((ctx: ReactContext, budgetMs: number) => Promise<{ kind: 'thumbs_up' | 'thumbs_down' } | null>)
      | undefined
    >();
    expectTypeOf<Brain['challenge']>().toEqualTypeOf<
      ((ctx: ChallengeContext, budgetMs: number) => Promise<boolean>) | undefined
    >();
    expectTypeOf<Brain['grant']>().toEqualTypeOf<
      ((ctx: GrantContext, budgetMs: number) => Promise<{ to: string | null } | null>) | undefined
    >();
  });

  it('CON-BRAIN-01: a scripted object with only the five required methods implements Brain', () => {
    const scripted: Brain = {
      speak: async () => ({ text: null }),
      accuse: async () => [],
      vote: async () => null,
      blackoutSignal: async () => ({ target: null }),
      choose: async () => null,
    };
    expect(scripted.statusVote).toBeUndefined();
    expect(typeof scripted.speak).toBe('function');
  });

  it('CON-BRAIN-01: an object missing the required vote method does not implement Brain', () => {
    const missingVote = {
      speak: async () => ({ text: null }),
      accuse: async () => [],
      blackoutSignal: async () => ({ target: null }),
      choose: async () => null,
    };
    // @ts-expect-error CON-BRAIN-01: vote is required on Brain.
    const refused: Brain = missingVote;
    expect(refused).toBe(missingVote);
  });

  it('CON-BRAIN-02: BrainFactory takes (identity, config, table, model) and returns a Brain', () => {
    expectTypeOf<BrainFactory>().parameters.toEqualTypeOf<[BrainIdentity, GameConfig, TableInfo, string | null]>();
    expectTypeOf<BrainFactory>().returns.toEqualTypeOf<Brain>();
  });

  it('CON-BRAIN-02: BrainIdentity has exactly seat, codename, role, and persona', () => {
    expectTypeOf<keyof BrainIdentity>().toEqualTypeOf<'seat' | 'codename' | 'role' | 'persona'>();
  });

  it('CON-BRAIN-02: TableInfo has exactly the six table fields', () => {
    expectTypeOf<keyof TableInfo>().toEqualTypeOf<
      'playerCount' | 'aiCount' | 'humanCount' | 'infiltratorSide' | 'hasGuardian' | 'hasExaminer'
    >();
  });

  it('CON-BRAIN-02: the method-specific contexts carry the 05 section 3 fields', () => {
    expectTypeOf<SpeakContext['challenge']>().toEqualTypeOf<{ to: string; message: string } | undefined>();
    expectTypeOf<ChooseContext['purpose']>().toEqualTypeOf<'protect' | 'examine'>();
    expectTypeOf<ReactContext['phase']>().toEqualTypeOf<Phase>();
    expectTypeOf<ChallengeContext['seconds']>().toEqualTypeOf<number>();
    expectTypeOf<GrantContext['hands']>().toEqualTypeOf<string[]>();
  });

  it('CON-BRAIN-04: BRAIN_FALLBACKS entries have the result types of their methods', () => {
    expectTypeOf<BrainMethod>().toEqualTypeOf<
      'speak' | 'accuse' | 'vote' | 'statusVote' | 'blackoutSignal' | 'choose' | 'react' | 'challenge' | 'grant'
    >();
    expectTypeOf<(typeof BRAIN_FALLBACKS)['statusVote']>().toEqualTypeOf<boolean>();
    expectTypeOf<(typeof BRAIN_FALLBACKS)['vote']>().toEqualTypeOf<string | null>();
  });
});
