// Client message schemas (01-contracts task 3.1). Schema-level tests only: the Validator's
// raw-frame behaviour is covered by tests/contracts/validation.test.ts.
// Every expected value below is a literal taken from build/04-protocol-and-state.md section 2
// or from requirements CON-VAL-04 to CON-VAL-08, never computed from the schema under test.

import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../../src/shared/protocol.js';
import {
  ClientMessageSchema,
  GameConfigPartialSchema,
  GameConfigSchema,
} from '../../src/shared/schemas.js';

const UUID_V4 = '3f2b8c1e-9d4a-4e6f-8a1b-2c3d4e5f6a7b';
const UUID_WRONG_VARIANT = '3f2b8c1e-9d4a-4e6f-7a1b-2c3d4e5f6a7b';

/** Parses a JSON text literal. JSON.parse makes `__proto__` an own key, unlike an object literal. */
function fromJson(text: string): unknown {
  return JSON.parse(text);
}

/** Runs the discriminated client schema on a value. */
function accepts(value: unknown): boolean {
  return ClientMessageSchema.safeParse(value).success;
}

describe('CON-VAL-06 accepted examples, one per client message', () => {
  it('accepts create with a name and returns the same fields', () => {
    const result = ClientMessageSchema.safeParse({ t: 'create', name: 'Ada' });
    expect(result.success).toBe(true);
    expect(result.data).toStrictEqual({ t: 'create', name: 'Ada' });
  });

  it('accepts create with a UUID playerId', () => {
    const result = ClientMessageSchema.safeParse({ t: 'create', name: 'Ada', playerId: UUID_V4 });
    expect(result.data).toStrictEqual({ t: 'create', name: 'Ada', playerId: UUID_V4 });
  });

  it('accepts join and normalizes roomCode to ABCD (CON-VAL-06, CON-VAL-09)', () => {
    const result = ClientMessageSchema.safeParse({
      t: 'join',
      roomCode: ' abcd ',
      name: 'Ada',
      playerId: UUID_V4,
      reconnectToken: 'tok-123',
    });
    expect(result.success).toBe(true);
    expect(result.data).toStrictEqual({
      t: 'join',
      roomCode: 'ABCD',
      name: 'Ada',
      playerId: UUID_V4,
      reconnectToken: 'tok-123',
    });
  });

  it('accepts config with a partial GameConfig (CON-VAL-07)', () => {
    const result = ClientMessageSchema.safeParse({
      t: 'config',
      config: { aiCount: 3, icebreaker: false, infiltratorSide: 'humans' },
    });
    expect(result.data).toStrictEqual({
      t: 'config',
      config: { aiCount: 3, icebreaker: false, infiltratorSide: 'humans' },
    });
  });

  it('accepts start with no other field', () => {
    expect(ClientMessageSchema.safeParse({ t: 'start' }).data).toStrictEqual({ t: 'start' });
  });

  it('accepts say and keeps the reserved pointAt value in the parsed output (CON-RES-03)', () => {
    const result = ClientMessageSchema.safeParse({ t: 'say', text: 'hi', auto: true, pointAt: 3 });
    expect(result.success).toBe(true);
    expect(result.data).toStrictEqual({ t: 'say', text: 'hi', auto: true, pointAt: 3 });
  });

  it('accepts accuse with a seat and a boolean', () => {
    const result = ClientMessageSchema.safeParse({ t: 'accuse', targetSeat: 2, accused: true });
    expect(result.data).toStrictEqual({ t: 'accuse', targetSeat: 2, accused: true });
  });

  it('accepts vote with a null target that lowers the hand', () => {
    const result = ClientMessageSchema.safeParse({ t: 'vote', targetSeat: null });
    expect(result.data).toStrictEqual({ t: 'vote', targetSeat: null });
  });

  it('accepts status_vote with a raised flag', () => {
    const result = ClientMessageSchema.safeParse({ t: 'status_vote', raised: true });
    expect(result.data).toStrictEqual({ t: 'status_vote', raised: true });
  });

  it('accepts blackout with a seat target', () => {
    const result = ClientMessageSchema.safeParse({ t: 'blackout', targetSeat: 4 });
    expect(result.data).toStrictEqual({ t: 'blackout', targetSeat: 4 });
  });

  it('accepts gesture with thumbs_up and a reserved targetSeat (CON-RES-03)', () => {
    const result = ClientMessageSchema.safeParse({ t: 'gesture', kind: 'thumbs_up', targetSeat: 1 });
    expect(result.data).toStrictEqual({ t: 'gesture', kind: 'thumbs_up', targetSeat: 1 });
  });

  it('accepts challenge with a raised flag', () => {
    const result = ClientMessageSchema.safeParse({ t: 'challenge', raised: false });
    expect(result.data).toStrictEqual({ t: 'challenge', raised: false });
  });

  it('accepts grant with null (keep the floor)', () => {
    const result = ClientMessageSchema.safeParse({ t: 'grant', seat: null });
    expect(result.data).toStrictEqual({ t: 'grant', seat: null });
  });

  it('accepts again, end_game and ping with no other field', () => {
    expect(ClientMessageSchema.safeParse({ t: 'again' }).data).toStrictEqual({ t: 'again' });
    expect(ClientMessageSchema.safeParse({ t: 'end_game' }).data).toStrictEqual({ t: 'end_game' });
    expect(ClientMessageSchema.safeParse({ t: 'ping' }).data).toStrictEqual({ t: 'ping' });
  });
});

describe('CON-CFG-04 default settings and CON-VAL-07 config partial', () => {
  it('accepts DEFAULT_CONFIG through the strict GameConfig schema (CON-CFG-04)', () => {
    const result = GameConfigSchema.safeParse(DEFAULT_CONFIG);
    expect(result.success).toBe(true);
  });

  it('refuses a GameConfig missing one required key (CON-CFG-04 contrast)', () => {
    const { turnSeconds: _omitted, ...withoutTurn } = DEFAULT_CONFIG;
    expect(GameConfigSchema.safeParse(withoutTurn).success).toBe(false);
  });

  it('accepts an empty config object (CON-VAL-07)', () => {
    expect(accepts({ t: 'config', config: {} })).toBe(true);
  });

  it('accepts fractional and out-of-range finite numbers in the partial (CON-VAL-07)', () => {
    expect(GameConfigPartialSchema.safeParse({ turnSeconds: 4.5, humanCount: 999 }).success).toBe(
      true,
    );
  });

  it('refuses Infinity and 1e400 (which parses to Infinity) as config numbers (CON-VAL-07)', () => {
    expect(GameConfigPartialSchema.safeParse({ turnSeconds: Infinity }).success).toBe(false);
    const parsed = fromJson('{"turnSeconds":1e400}');
    expect(GameConfigPartialSchema.safeParse(parsed).success).toBe(false);
    expect(accepts({ t: 'config', config: { turnSeconds: 30 } })).toBe(true);
  });

  it('refuses NaN as a config number (CON-VAL-07)', () => {
    expect(GameConfigPartialSchema.safeParse({ aiCount: NaN }).success).toBe(false);
  });

  it('accepts aiModels with exactly 12 entries of 80 code units (CON-VAL-07)', () => {
    const models = Array.from({ length: 12 }, () => 'm'.repeat(80));
    expect(GameConfigPartialSchema.safeParse({ aiModels: models }).success).toBe(true);
  });

  it('refuses aiModels with 13 entries (CON-VAL-07 contrast)', () => {
    const models = Array.from({ length: 13 }, () => 'm');
    expect(GameConfigPartialSchema.safeParse({ aiModels: models }).success).toBe(false);
  });

  it('refuses an aiModels entry of 81 code units (CON-VAL-07 contrast)', () => {
    expect(GameConfigPartialSchema.safeParse({ aiModels: ['m'.repeat(81)] }).success).toBe(false);
  });

  it('refuses infiltratorSide values other than ai or humans (CON-VAL-07)', () => {
    expect(GameConfigPartialSchema.safeParse({ infiltratorSide: 'bots' }).success).toBe(false);
    expect(GameConfigPartialSchema.safeParse({ infiltratorSide: 'humans' }).success).toBe(true);
  });

  it('refuses a boolean config field given as a string (CON-VAL-07)', () => {
    expect(GameConfigPartialSchema.safeParse({ challenges: 'yes' }).success).toBe(false);
    expect(GameConfigPartialSchema.safeParse({ challenges: false }).success).toBe(true);
  });
});

describe('CON-VAL-04 unknown keys are refused at every level', () => {
  it('refuses an unknown key on a bare ping (CON-VAL-04)', () => {
    expect(accepts({ t: 'ping', x: 1 })).toBe(false);
    expect(accepts({ t: 'ping' })).toBe(true);
  });

  it('refuses an unknown key on say and accepts the same message without it (CON-VAL-04)', () => {
    expect(accepts({ t: 'say', text: 'a', extra: true })).toBe(false);
    expect(accepts({ t: 'say', text: 'a' })).toBe(true);
  });

  it('refuses an unknown key nested inside config (CON-VAL-04)', () => {
    expect(accepts({ t: 'config', config: { turnSeconds: 30, foo: 1 } })).toBe(false);
    expect(accepts({ t: 'config', config: { turnSeconds: 30 } })).toBe(true);
  });

  it('refuses an unknown key inside a full GameConfig (CON-CFG-04 contrast)', () => {
    expect(GameConfigSchema.safeParse({ ...DEFAULT_CONFIG, foo: 1 }).success).toBe(false);
  });

  it('refuses a __proto__ own key at top level (CON-VAL-04)', () => {
    const frame = fromJson('{"t":"ping","__proto__":{}}');
    expect(Object.keys(frame as object)).toContain('__proto__');
    expect(accepts(frame)).toBe(false);
  });

  it('refuses a constructor key at top level (CON-VAL-04)', () => {
    expect(accepts({ t: 'start', constructor: {} })).toBe(false);
  });

  it('refuses a prototype key at top level (CON-VAL-04)', () => {
    expect(accepts({ t: 'again', prototype: {} })).toBe(false);
  });

  it('refuses a __proto__ own key inside config (CON-VAL-04)', () => {
    const frame = fromJson('{"t":"config","config":{"__proto__":{}}}');
    expect(accepts(frame)).toBe(false);
    expect(accepts({ t: 'config', config: {} })).toBe(true);
  });

  it('refuses constructor and prototype keys inside config (CON-VAL-04)', () => {
    expect(accepts({ t: 'config', config: { constructor: 1 } })).toBe(false);
    expect(accepts({ t: 'config', config: { prototype: 1 } })).toBe(false);
  });

  it('refuses a stray key on each no-field message (CON-VAL-08)', () => {
    for (const t of ['start', 'again', 'end_game', 'ping'] as const) {
      expect(accepts({ t, extra: 1 })).toBe(false);
      expect(accepts({ t })).toBe(true);
    }
  });
});

describe('CON-VAL-05 seat and nullable seat bounds', () => {
  it('accepts seats 0 and 15 at both ends (CON-VAL-05)', () => {
    expect(accepts({ t: 'accuse', targetSeat: 0, accused: true })).toBe(true);
    expect(accepts({ t: 'accuse', targetSeat: 15, accused: true })).toBe(true);
  });

  it('refuses seat 16 (CON-VAL-05)', () => {
    expect(accepts({ t: 'accuse', targetSeat: 16, accused: true })).toBe(false);
  });

  it('refuses seat -1 (CON-VAL-05)', () => {
    expect(accepts({ t: 'accuse', targetSeat: -1, accused: true })).toBe(false);
  });

  it('refuses fractional seat 1.5 (CON-VAL-05)', () => {
    expect(accepts({ t: 'accuse', targetSeat: 1.5, accused: true })).toBe(false);
  });

  it('refuses numeric string seat "3" (CON-VAL-05)', () => {
    expect(accepts({ t: 'accuse', targetSeat: '3', accused: true })).toBe(false);
  });

  it('refuses boolean seat true (CON-VAL-05)', () => {
    expect(accepts({ t: 'accuse', targetSeat: true, accused: true })).toBe(false);
  });

  it('refuses NaN seat (CON-VAL-05)', () => {
    expect(accepts({ t: 'accuse', targetSeat: NaN, accused: true })).toBe(false);
  });

  it('accepts null for a nullable seat (CON-VAL-05)', () => {
    expect(accepts({ t: 'vote', targetSeat: null })).toBe(true);
    expect(accepts({ t: 'grant', seat: null })).toBe(true);
    expect(accepts({ t: 'blackout', targetSeat: null })).toBe(true);
  });

  it('refuses the string "null" for a nullable seat (CON-VAL-05)', () => {
    expect(accepts({ t: 'vote', targetSeat: 'null' })).toBe(false);
    expect(accepts({ t: 'grant', seat: 'null' })).toBe(false);
    expect(accepts({ t: 'blackout', targetSeat: 'null' })).toBe(false);
  });

  it('refuses a fractional or out-of-range nullable seat (CON-VAL-05)', () => {
    expect(accepts({ t: 'vote', targetSeat: 2.5 })).toBe(false);
    expect(accepts({ t: 'vote', targetSeat: 16 })).toBe(false);
  });

  it('refuses a missing required seat on accuse (CON-VAL-03)', () => {
    expect(accepts({ t: 'accuse', accused: true })).toBe(false);
  });
});

describe('CON-VAL-06 field rules', () => {
  it('accepts a name of exactly 100 code units and refuses 101 (CON-VAL-06)', () => {
    expect(accepts({ t: 'create', name: 'a'.repeat(100) })).toBe(true);
    expect(accepts({ t: 'create', name: 'a'.repeat(101) })).toBe(false);
  });

  it('counts name length in UTF-16 code units: 50 emoji are 100 units (CON-VAL-06)', () => {
    expect(accepts({ t: 'create', name: '😀'.repeat(50) })).toBe(true);
    expect(accepts({ t: 'create', name: '😀'.repeat(51) })).toBe(false);
  });

  it('counts say text in UTF-16 code units: 2000 emoji are 4000 units, 2001 are refused (CON-VAL-06)', () => {
    expect(accepts({ t: 'say', text: '😀'.repeat(2000) })).toBe(true);
    expect(accepts({ t: 'say', text: '😀'.repeat(2001) })).toBe(false);
  });

  it('counts aiModels entries in UTF-16 code units: 40 emoji are 80 units (CON-VAL-07)', () => {
    expect(GameConfigPartialSchema.safeParse({ aiModels: ['😀'.repeat(40)] }).success).toBe(true);
    expect(GameConfigPartialSchema.safeParse({ aiModels: ['😀'.repeat(41)] }).success).toBe(false);
  });

  it('refuses a numeric name (CON-VAL-06)', () => {
    expect(accepts({ t: 'create', name: 5 })).toBe(false);
  });

  it('accepts a valid RFC 9562 v4 UUID playerId and refuses a wrong-variant UUID (CON-OD-08)', () => {
    expect(accepts({ t: 'create', name: 'a', playerId: UUID_V4 })).toBe(true);
    expect(accepts({ t: 'create', name: 'a', playerId: UUID_WRONG_VARIANT })).toBe(false);
  });

  it('refuses a non-UUID playerId (CON-VAL-06)', () => {
    expect(accepts({ t: 'create', name: 'a', playerId: 'not-a-uuid' })).toBe(false);
    expect(accepts({ t: 'join', roomCode: 'ABCD', name: 'a', playerId: 42 })).toBe(false);
  });

  it('accepts the nil UUID, which Zod 4 z.uuid() allows (CON-VAL-06 observed behaviour)', () => {
    expect(accepts({ t: 'create', name: 'a', playerId: '00000000-0000-0000-0000-000000000000' })).toBe(
      true,
    );
  });

  it('accepts a reconnectToken of 128 code units and refuses 129 (CON-VAL-06)', () => {
    const ok = { t: 'join', roomCode: 'ABCD', name: 'a', reconnectToken: 'x'.repeat(128) };
    const tooLong = { t: 'join', roomCode: 'ABCD', name: 'a', reconnectToken: 'x'.repeat(129) };
    expect(accepts(ok)).toBe(true);
    expect(accepts(tooLong)).toBe(false);
  });

  it('accepts say text of 4000 code units and refuses 4001 (CON-VAL-06)', () => {
    expect(accepts({ t: 'say', text: 'a'.repeat(4000) })).toBe(true);
    expect(accepts({ t: 'say', text: 'a'.repeat(4001) })).toBe(false);
  });

  it('refuses a non-boolean auto flag (CON-VAL-06)', () => {
    expect(accepts({ t: 'say', text: 'a', auto: 'yes' })).toBe(false);
    expect(accepts({ t: 'say', text: 'a', auto: false })).toBe(true);
  });

  it('refuses a non-boolean accused flag with the literal "yes" (CON-VAL-06)', () => {
    expect(accepts({ t: 'accuse', targetSeat: 1, accused: 'yes' })).toBe(false);
    expect(accepts({ t: 'accuse', targetSeat: 1, accused: true })).toBe(true);
  });

  it('refuses a non-boolean raised flag on status_vote and challenge (CON-VAL-06)', () => {
    expect(accepts({ t: 'status_vote', raised: 1 })).toBe(false);
    expect(accepts({ t: 'challenge', raised: 'yes' })).toBe(false);
    expect(accepts({ t: 'status_vote', raised: true })).toBe(true);
  });

  it('accepts roomCode ABCD and the trimmed lower-case form, and refuses malformed codes', () => {
    expect(accepts({ t: 'join', roomCode: 'ABCD', name: 'a' })).toBe(true);
    expect(accepts({ t: 'join', roomCode: '\tabcd\n', name: 'a' })).toBe(true);
    expect(accepts({ t: 'join', roomCode: 'abc', name: 'a' })).toBe(false);
    expect(accepts({ t: 'join', roomCode: 'ABCDE', name: 'a' })).toBe(false);
    expect(accepts({ t: 'join', roomCode: 'AB1D', name: 'a' })).toBe(false);
    expect(accepts({ t: 'join', roomCode: 'AB CD', name: 'a' })).toBe(false);
    expect(accepts({ t: 'join', roomCode: 5, name: 'a' })).toBe(false);
  });

  it('refuses a join missing roomCode (CON-VAL-03)', () => {
    expect(accepts({ t: 'join', name: 'a' })).toBe(false);
  });

  it('refuses a gesture kind other than thumbs_up or thumbs_down (CON-VAL-06)', () => {
    expect(accepts({ t: 'gesture', kind: 'thumbs_up' })).toBe(true);
    expect(accepts({ t: 'gesture', kind: 'thumbs_down' })).toBe(true);
    expect(accepts({ t: 'gesture', kind: 'point' })).toBe(false);
    expect(accepts({ t: 'gesture', kind: 'wave' })).toBe(false);
  });
});

describe('CON-RES-03 reserved fields are shape-checked', () => {
  it('accepts say.pointAt as a seat or null (CON-RES-03)', () => {
    expect(accepts({ t: 'say', text: 'a', pointAt: 3 })).toBe(true);
    expect(accepts({ t: 'say', text: 'a', pointAt: null })).toBe(true);
  });

  it('refuses say.pointAt as a string or as 99 (CON-RES-03)', () => {
    expect(accepts({ t: 'say', text: 'a', pointAt: 'x' })).toBe(false);
    expect(accepts({ t: 'say', text: 'a', pointAt: 99 })).toBe(false);
  });

  it('accepts gesture.targetSeat as a seat, null, or omitted (CON-RES-03)', () => {
    expect(accepts({ t: 'gesture', kind: 'thumbs_down', targetSeat: 15 })).toBe(true);
    expect(accepts({ t: 'gesture', kind: 'thumbs_down', targetSeat: null })).toBe(true);
    expect(accepts({ t: 'gesture', kind: 'thumbs_down' })).toBe(true);
  });

  it('refuses gesture.targetSeat as a string or as 99 (CON-RES-03)', () => {
    expect(accepts({ t: 'gesture', kind: 'thumbs_down', targetSeat: 'x' })).toBe(false);
    expect(accepts({ t: 'gesture', kind: 'thumbs_down', targetSeat: 99 })).toBe(false);
  });
});

describe('CON-VAL-03 non-objects, missing or unknown discriminators, missing fields', () => {
  it.each([null, [], 5, 'ping', true])('refuses the non-object input %j (CON-VAL-03)', (value) => {
    expect(accepts(value)).toBe(false);
  });

  it('refuses a message with no t field (CON-VAL-03)', () => {
    expect(accepts({ name: 'Ada' })).toBe(false);
  });

  it('refuses an unknown t value and a server-only t value (CON-VAL-03)', () => {
    expect(accepts({ t: 'nope' })).toBe(false);
    expect(accepts({ t: 'pong', now: 1 })).toBe(false);
    expect(accepts({ t: 5 })).toBe(false);
  });

  it('refuses create without a name (CON-VAL-03)', () => {
    expect(accepts({ t: 'create' })).toBe(false);
    expect(accepts({ t: 'create', name: 'Ada' })).toBe(true);
  });

  it('refuses say without text (CON-VAL-03)', () => {
    expect(accepts({ t: 'say' })).toBe(false);
  });

  it('refuses vote without targetSeat (CON-VAL-03)', () => {
    expect(accepts({ t: 'vote' })).toBe(false);
  });

  it('refuses status_vote and challenge without raised (CON-VAL-03)', () => {
    expect(accepts({ t: 'status_vote' })).toBe(false);
    expect(accepts({ t: 'challenge' })).toBe(false);
  });

  it('refuses config without its config object (CON-VAL-03)', () => {
    expect(accepts({ t: 'config' })).toBe(false);
  });

  it('refuses a config value that is not an object (CON-VAL-03)', () => {
    expect(accepts({ t: 'config', config: 'turnSeconds' })).toBe(false);
  });
});

describe('CON-MOD-02 each message schema agrees with its type', () => {
  it('parses each shape through the single discriminated union', () => {
    expect(accepts({ t: 'challenge', raised: true })).toBe(true);
    expect(accepts({ t: 'grant', seat: 7 })).toBe(true);
    expect(accepts({ t: 'blackout', targetSeat: null })).toBe(true);
    expect(accepts({ t: 'accuse', targetSeat: 0, accused: false })).toBe(true);
  });

  it('refuses a challenge with a grant-only field (CON-VAL-04 across the union)', () => {
    expect(accepts({ t: 'challenge', raised: true, seat: 1 })).toBe(false);
  });
});
