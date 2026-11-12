import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  SCREEN_VERDICT_SCHEMA,
  normalizeVerdict,
} from '../../src/server/agents/contract.js';

const SEED = 20_250_315;
const RUNS = 200;

// Oracle written from build/06 section 4 and build/03 section 18, independent of the code under test.
// `/^\s*$/` matches the same characters that String.prototype.trim removes (WhiteSpace and LineTerminator).
const BLANK = /^\s*$/;
const EMPTY_REASON_LITERAL = 'That breaks the rules of the table.';

type Decision = { allowed: boolean; reason: string };

function oracle(decision: Decision): { allowed: boolean; reason?: string } {
  if (decision.allowed) {
    return { allowed: true };
  }
  if (BLANK.test(decision.reason)) {
    return { allowed: false, reason: EMPTY_REASON_LITERAL };
  }
  return { allowed: false, reason: decision.reason };
}

// Reason generators: free text, whitespace-only text, and non-blank text with padding.
const whitespaceOnly = fc.oneof(
  fc.stringMatching(/^\s*$/),
  fc.array(fc.constantFrom(' ', '\t', '\n', '\r'), { maxLength: 8 }).map((chars) => chars.join('')),
);
const nonBlankCore = fc.string({ minLength: 1, maxLength: 30 }).filter((s) => !BLANK.test(s));
const paddedNonBlank = fc
  .tuple(whitespaceOnly, nonBlankCore, whitespaceOnly)
  .map(([lead, core, trail]) => `${lead}${core}${trail}`);
const anyReason = fc.oneof(fc.string({ maxLength: 40 }), whitespaceOnly, paddedNonBlank);

const decisionArb: fc.Arbitrary<Decision> = fc.record({ allowed: fc.boolean(), reason: anyReason });

describe('Property 19: screening verdicts normalize as specified', () => {
  // Feature: 01-contracts, Property 19: Screening verdicts normalize as specified
  it('CON-SCR-02, CON-SCR-03: every accepted decision normalizes to the oracle result', () => {
    fc.assert(
      fc.property(decisionArb, (decision) => {
        expect(SCREEN_VERDICT_SCHEMA.safeParse(decision).success).toBe(true);
        expect(normalizeVerdict(decision)).toStrictEqual(oracle(decision));
      }),
      { numRuns: RUNS, seed: SEED },
    );
  });

  // Feature: 01-contracts, Property 19: Screening verdicts normalize as specified
  it('CON-SCR-03: an allowed decision never keeps its reason, whatever the reason is', () => {
    fc.assert(
      fc.property(anyReason, (reason) => {
        expect(normalizeVerdict({ allowed: true, reason })).toStrictEqual({ allowed: true });
      }),
      { numRuns: RUNS, seed: SEED },
    );
  });

  // Feature: 01-contracts, Property 19: Screening verdicts normalize as specified
  it('CON-SCR-03: a blocked decision with a non-blank reason returns that reason unchanged (contrast: blank reasons are replaced)', () => {
    fc.assert(
      fc.property(paddedNonBlank, (reason) => {
        expect(normalizeVerdict({ allowed: false, reason })).toStrictEqual({ allowed: false, reason });
      }),
      { numRuns: RUNS, seed: SEED },
    );
    fc.assert(
      fc.property(whitespaceOnly, (reason) => {
        expect(normalizeVerdict({ allowed: false, reason })).toStrictEqual({
          allowed: false,
          reason: EMPTY_REASON_LITERAL,
        });
      }),
      { numRuns: RUNS, seed: SEED },
    );
  });

  // Feature: 01-contracts, Property 19: Screening verdicts normalize as specified
  it('CON-SCR-02: any object with an extra key is refused, and the same object without the extra key is accepted (contrast)', () => {
    const extraKeyArb = fc
      .string({ minLength: 1, maxLength: 12 })
      .filter((key) => key !== 'allowed' && key !== 'reason');
    fc.assert(
      fc.property(decisionArb, extraKeyArb, fc.anything(), (decision, key, extra) => {
        expect(SCREEN_VERDICT_SCHEMA.safeParse(decision).success).toBe(true);
        expect(SCREEN_VERDICT_SCHEMA.safeParse({ ...decision, [key]: extra }).success).toBe(false);
      }),
      { numRuns: RUNS, seed: SEED },
    );
  });

  // Feature: 01-contracts, Property 19: Screening verdicts normalize as specified
  it('CON-SCR-02: any object missing one of the two required fields is refused (contrast: the complete object is accepted)', () => {
    fc.assert(
      fc.property(decisionArb, fc.constantFrom('allowed', 'reason'), (decision, dropped) => {
        expect(SCREEN_VERDICT_SCHEMA.safeParse(decision).success).toBe(true);
        const { [dropped]: _removed, ...rest } = decision;
        expect(SCREEN_VERDICT_SCHEMA.safeParse(rest).success).toBe(false);
      }),
      { numRuns: RUNS, seed: SEED },
    );
  });
});
