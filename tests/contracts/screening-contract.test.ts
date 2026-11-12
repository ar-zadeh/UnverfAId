import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  SCREEN_VERDICT_JSON_SCHEMA,
  SCREEN_VERDICT_SCHEMA,
  SCREENING_REASONS,
  normalizeVerdict,
  type Moderator,
  type ScreenInput,
  type ScreenVerdict,
} from '../../src/server/agents/contract.js';

// Reason literals typed from build/03-game-rules.md section 18 and build/06 sections 1, 4.
const BRIEF_REASONS = {
  unverified:
    'The Narrator could not verify this message before the deadline. Please try again on your next turn.',
  busy: 'The Narrator is busy and could not verify this message. Please try again on your next turn.',
  emptyReason: 'That breaks the rules of the table.',
  unavailable: 'Screening was unavailable.',
  noAudience: 'Nobody is watching.',
  replaced: 'Replaced by a newer message.',
};

describe('CON-SCR-04: system strike reasons', () => {
  it('CON-SCR-04: every constant equals its brief literal and no other constant exists', () => {
    expect({ ...SCREENING_REASONS }).toEqual(BRIEF_REASONS);
    expect(Object.keys(SCREENING_REASONS).sort()).toEqual(Object.keys(BRIEF_REASONS).sort());
  });

  it('CON-SCR-04: SCREENING_REASONS is deep-frozen, so a write throws and the literal is kept (contrast: a copy is writable)', () => {
    expect(Object.isFrozen(SCREENING_REASONS)).toBe(true);
    const mutable = SCREENING_REASONS as unknown as Record<string, string>;
    expect(() => {
      mutable.busy = 'changed';
    }).toThrow(TypeError);
    expect(SCREENING_REASONS.busy).toBe(BRIEF_REASONS.busy);

    const copy: Record<string, string> = { ...SCREENING_REASONS };
    copy.busy = 'changed';
    expect(copy.busy).toBe('changed');
    expect(SCREENING_REASONS.busy).toBe(BRIEF_REASONS.busy);
  });
});

describe('CON-SCR-02: screen_verdict schema', () => {
  it('CON-SCR-02: accepts a closed object with boolean allowed and string reason, including an empty reason', () => {
    expect(SCREEN_VERDICT_SCHEMA.safeParse({ allowed: true, reason: '' }).success).toBe(true);
    expect(SCREEN_VERDICT_SCHEMA.safeParse({ allowed: false, reason: 'x' }).success).toBe(true);
  });

  it('CON-SCR-02: refuses an extra key, a missing reason, a missing allowed, a string allowed, and a numeric reason (contrast with the accepted cases)', () => {
    expect(SCREEN_VERDICT_SCHEMA.safeParse({ allowed: true, reason: '', extra: 1 }).success).toBe(false);
    expect(SCREEN_VERDICT_SCHEMA.safeParse({ allowed: true }).success).toBe(false);
    expect(SCREEN_VERDICT_SCHEMA.safeParse({ reason: 'x' }).success).toBe(false);
    expect(SCREEN_VERDICT_SCHEMA.safeParse({ allowed: 'yes', reason: 'x' }).success).toBe(false);
    expect(SCREEN_VERDICT_SCHEMA.safeParse({ allowed: false, reason: 5 }).success).toBe(false);
  });
});

describe('CON-SCR-02: screen_verdict JSON Schema', () => {
  const schema = SCREEN_VERDICT_JSON_SCHEMA as Record<string, unknown>;
  const properties = schema.properties as Record<string, Record<string, unknown>>;

  it('CON-SCR-02: is a closed object with both fields required and typed boolean and string', () => {
    expect(schema.type).toBe('object');
    expect(schema.additionalProperties).toBe(false);
    expect([...(schema.required as string[])].sort()).toEqual(['allowed', 'reason']);
    expect(Object.keys(properties).sort()).toEqual(['allowed', 'reason']);
    expect(properties.allowed?.type).toBe('boolean');
    expect(properties.reason?.type).toBe('string');
  });

  it('CON-SCR-02: is deep-frozen, so changing the top level or a nested value throws (contrast: a copy is writable)', () => {
    expect(Object.isFrozen(SCREEN_VERDICT_JSON_SCHEMA)).toBe(true);
    expect(Object.isFrozen(properties)).toBe(true);
    expect(() => {
      (SCREEN_VERDICT_JSON_SCHEMA as Record<string, unknown>).additionalProperties = true;
    }).toThrow(TypeError);
    expect(() => {
      (properties.reason as Record<string, unknown>).type = 'number';
    }).toThrow(TypeError);
    expect(schema.additionalProperties).toBe(false);

    const copy: Record<string, unknown> = { ...schema };
    copy.additionalProperties = true;
    expect(copy.additionalProperties).toBe(true);
  });
});

describe('CON-SCR-03: normalizeVerdict', () => {
  it('CON-SCR-03: an allowed decision drops its reason and returns exactly { allowed: true }', () => {
    const result = normalizeVerdict({ allowed: true, reason: 'ignored' });
    expect(result).toEqual({ allowed: true });
    expect(Object.keys(result)).toEqual(['allowed']);
  });

  it('CON-SCR-03: an allowed decision with an empty reason also gives { allowed: true } (contrast: a blocked empty reason gives the strike)', () => {
    expect(normalizeVerdict({ allowed: true, reason: '' })).toEqual({ allowed: true });
    expect(normalizeVerdict({ allowed: false, reason: '' })).toEqual({
      allowed: false,
      reason: 'That breaks the rules of the table.',
    });
  });

  it('CON-SCR-03: a blocked decision with a non-blank reason returns that reason unchanged', () => {
    expect(normalizeVerdict({ allowed: false, reason: 'Too personal.' })).toEqual({
      allowed: false,
      reason: 'Too personal.',
    });
  });

  it('CON-SCR-03: a blocked reason is not trimmed (padding kept) and is not replaced (contrast with the blank cases)', () => {
    expect(normalizeVerdict({ allowed: false, reason: ' padded ' })).toEqual({
      allowed: false,
      reason: ' padded ',
    });
  });

  it('CON-SCR-03: a blocked decision with an empty, space-only, or newline-tab-only reason gets the empty-reason strike', () => {
    const strike = { allowed: false, reason: 'That breaks the rules of the table.' };
    expect(normalizeVerdict({ allowed: false, reason: '' })).toEqual(strike);
    expect(normalizeVerdict({ allowed: false, reason: '   ' })).toEqual(strike);
    expect(normalizeVerdict({ allowed: false, reason: '\n\t' })).toEqual(strike);
  });

  it('CON-SCR-03: returns a fresh object on each call (contrast: mutating one result does not change the next)', () => {
    const first = normalizeVerdict({ allowed: true, reason: '' });
    const second = normalizeVerdict({ allowed: true, reason: '' });
    expect(first).not.toBe(second);
    (first as { allowed: boolean }).allowed = false;
    expect(second).toEqual({ allowed: true });
    expect(normalizeVerdict({ allowed: true, reason: '' })).toEqual({ allowed: true });
  });
});

describe('CON-SCR-01: Moderator and ScreenInput types', () => {
  it('CON-SCR-01: Moderator.screen takes the input and budget and returns a promise of ScreenVerdict', () => {
    expectTypeOf<Moderator['screen']>().toEqualTypeOf<
      (input: ScreenInput, budgetMs: number) => Promise<ScreenVerdict>
    >();
  });

  it('CON-SCR-01: ScreenVerdict is the allowed or the blocked-with-reason union', () => {
    expectTypeOf<ScreenVerdict>().toEqualTypeOf<{ allowed: true } | { allowed: false; reason: string }>();
  });

  it('CON-SCR-01: icebreaker is optional and signal is an AbortSignal (contrast: a missing signal is a type error)', () => {
    expectTypeOf<ScreenInput['icebreaker']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<ScreenInput['signal']>().toEqualTypeOf<AbortSignal>();

    const minimal: ScreenInput = {
      message: 'hello',
      speaker: 'Alpha',
      living: ['Alpha', 'Beta'],
      signal: new AbortController().signal,
    };
    expect(minimal.icebreaker).toBeUndefined();

    // @ts-expect-error signal is required
    const withoutSignal: ScreenInput = { message: 'hello', speaker: 'Alpha', living: [] };
    expect(withoutSignal.message).toBe('hello');
  });

  it('CON-SCR-02: a blocked verdict without reason is a type error (the allowed verdict needs no reason)', () => {
    // @ts-expect-error a blocked verdict must carry a reason
    const blockedWithoutReason: ScreenVerdict = { allowed: false };
    const allowedVerdict: ScreenVerdict = { allowed: true };
    expect(blockedWithoutReason).toEqual({ allowed: false });
    expect(allowedVerdict).toEqual({ allowed: true });
  });
});
