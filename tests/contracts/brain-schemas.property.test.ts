import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DECISION_JSON_SCHEMAS,
  DECISION_NAMES,
  DECISION_SCHEMAS,
  matchCandidateName,
  type DecisionName,
} from '../../src/server/agents/contract.js';

const SEED = 20_250_315;
const RUNS = 200;

// Field lists typed from build/05-ai-players-and-prompts.md section 4. Generators below
// are written from these literals and do not call the code under test.
const FIELDS: Record<DecisionName, readonly string[]> = {
  speak_turn: ['notes', 'message'],
  icebreaker_answers: ['notes', 'answers'],
  vote: ['notes', 'vote'],
  blackout_target: ['notes', 'target'],
  accusations: ['notes', 'accuse'],
  status_vote: ['notes', 'raise'],
  day_reaction: ['notes', 'action'],
  challenge_request: ['notes', 'action'],
  challenge_grant: ['notes', 'give_floor_to'],
};

const text = fc.string({ maxLength: 40 });
const name = fc.string({ minLength: 1, maxLength: 12 });

// One valid value generator per field name, shared across decisions.
const fieldArb: Record<string, fc.Arbitrary<unknown>> = {
  notes: text,
  message: text,
  vote: name,
  target: name,
  accuse: fc.array(name, { maxLength: 5 }),
  raise: fc.boolean(),
  action: fc.constantFrom('none', 'thumbs_up', 'thumbs_down'),
  give_floor_to: name,
  answers: fc.array(text, { maxLength: 6 }),
};

function validArb(decision: DecisionName): fc.Arbitrary<Record<string, unknown>> {
  const shape: Record<string, fc.Arbitrary<unknown>> = {};
  for (const field of FIELDS[decision]) {
    shape[field] = fieldArb[field] as fc.Arbitrary<unknown>;
  }
  // Challenge actions are narrower than the shared action generator.
  if (decision === 'challenge_request') {
    shape.action = fc.constantFrom('challenge', 'pass');
  }
  return fc.record(shape);
}

// Keys that are not listed by any decision, so they can never be a legitimate field.
const extraKeyArb = fc
  .string({ minLength: 1, maxLength: 12 })
  .filter((key) => !Object.values(FIELDS).some((list) => list.includes(key)));

describe('Property 15: decision schemas are closed', () => {
  // Feature: 01-contracts, Property 15: Decision schemas are closed
  it('CON-BRAIN-03: every derived JSON Schema is closed with required equal to the property names', () => {
    for (const decision of DECISION_NAMES) {
      const schema = DECISION_JSON_SCHEMAS[decision];
      expect(schema.type, decision).toBe('object');
      expect(schema.additionalProperties, decision).toBe(false);
      const properties = Object.keys(schema.properties as object).sort();
      const required = [...(schema.required as string[])].sort();
      expect(properties, decision).toEqual([...FIELDS[decision]].sort());
      expect(required, decision).toEqual(properties);
    }
  });

  it('CON-BRAIN-03: for generated valid decisions, the Zod schema accepts the object', () => {
    for (const decision of DECISION_NAMES) {
      fc.assert(
        fc.property(validArb(decision), (value) => {
          expect(DECISION_SCHEMAS[decision].safeParse(value).success).toBe(true);
        }),
        { numRuns: RUNS, seed: SEED },
      );
    }
  });

  it('CON-BRAIN-03: adding an unlisted key to a generated valid decision makes the Zod schema refuse it', () => {
    for (const decision of DECISION_NAMES) {
      fc.assert(
        fc.property(validArb(decision), extraKeyArb, fc.anything(), (value, key, extra) => {
          const withExtra = { ...value, [key]: extra };
          expect(DECISION_SCHEMAS[decision].safeParse(withExtra).success).toBe(false);
        }),
        { numRuns: RUNS, seed: SEED },
      );
    }
  });

  it('CON-BRAIN-03: removing any one field from a generated valid decision makes the Zod schema refuse it', () => {
    for (const decision of DECISION_NAMES) {
      fc.assert(
        fc.property(validArb(decision), fc.nat(), (value, pick) => {
          const fields = FIELDS[decision];
          const dropped = fields[pick % fields.length] as string;
          const { [dropped]: _removed, ...rest } = value;
          expect(DECISION_SCHEMAS[decision].safeParse(rest).success).toBe(false);
        }),
        { numRuns: RUNS, seed: SEED },
      );
    }
  });
});

// Candidate names are short strings. The case-variant property uses ASCII letters only,
// because a per-character toUpperCase of a letter such as ß (to "SS") does not round-trip
// through toLowerCase, so such a variant is not a case variant of the candidate.
const candidateName = fc.stringMatching(/^[A-Za-zÀ-ÿ]{1,8}$/);
const asciiName = fc.stringMatching(/^[A-Za-z]{1,8}$/);
const candidateList = fc.array(candidateName, { maxLength: 8 });

// Whitespace padding and random case changes applied to a candidate.
const whitespace = fc.stringMatching(/^[ \t\n]{0,3}$/);
function caseVariant(value: string, flips: boolean[]): string {
  return Array.from(value, (ch, i) => (flips[i % Math.max(flips.length, 1)] ? ch.toUpperCase() : ch.toLowerCase())).join('');
}

describe('Property 16: candidate matching is exact', () => {
  // Feature: 01-contracts, Property 16: Candidate matching is exact
  it('CON-BRAIN-05: a returned candidate equals the trimmed, lower-cased input and is listed', () => {
    fc.assert(
      fc.property(candidateList, fc.string({ maxLength: 12 }), (candidates, input) => {
        const result = matchCandidateName(input, candidates);
        if (result !== null) {
          expect(candidates).toContain(result);
          expect(result.toLowerCase()).toBe(input.trim().toLowerCase());
          expect(input.trim()).not.toBe('');
        }
      }),
      { numRuns: RUNS, seed: SEED },
    );
  });

  it('CON-BRAIN-05: a candidate with any whitespace padding and case variant matches and returns the listed casing', () => {
    fc.assert(
      fc.property(
        fc.array(asciiName, { minLength: 1, maxLength: 8 }),
        fc.nat(),
        whitespace,
        whitespace,
        fc.array(fc.boolean(), { minLength: 1, maxLength: 8 }),
        (candidates, pick, lead, trail, flips) => {
          const target = candidates[pick % candidates.length] as string;
          const input = `${lead}${caseVariant(target, flips)}${trail}`;
          // The first list entry whose lower-case form equals the target lower-case form.
          const expected = candidates.find((c) => c.toLowerCase() === target.toLowerCase()) ?? null;
          expect(matchCandidateName(input, candidates)).toBe(expected);
          expect(expected).not.toBeNull();
        },
      ),
      { numRuns: RUNS, seed: SEED },
    );
  });

  it('CON-BRAIN-05: a name that is a strict prefix or extension of a candidate does not match (contrast)', () => {
    fc.assert(
      fc.property(
        candidateName.filter((c) => c.length >= 2),
        fc.nat(),
        (candidate, cut) => {
          const shorter = candidate.slice(0, 1 + (cut % (candidate.length - 1)));
          const longer = `${candidate}x`;
          expect(matchCandidateName(shorter, [candidate])).toBeNull();
          expect(matchCandidateName(longer, [candidate])).toBeNull();
          expect(matchCandidateName(candidate, [candidate])).toBe(candidate);
        },
      ),
      { numRuns: RUNS, seed: SEED },
    );
  });

  it('CON-BRAIN-05: non-string inputs and blank strings always return null', () => {
    fc.assert(
      fc.property(
        candidateList,
        fc.oneof(
          fc.integer(),
          fc.boolean(),
          fc.constant(null),
          fc.constant(undefined),
          fc.array(candidateName),
          fc.stringMatching(/^[ \t\n]*$/),
        ),
        (candidates, input) => {
          expect(matchCandidateName(input, candidates)).toBeNull();
        },
      ),
      { numRuns: RUNS, seed: SEED },
    );
  });
});
