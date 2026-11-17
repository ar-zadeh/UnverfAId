import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseClientMessage } from '../../src/server/validation.js';

// Generators in this file are built from the field table in build/04-protocol-and-state.md section 2.
// They do not import the schema module, and they carry their own expected routed output.
// Refusal texts and the Validator's behavior are asserted as literals from the brief.

const RUN = { seed: 20250315, numRuns: 300 };
const INVALID = 'Invalid message.';
const MALFORMED = 'Malformed message';

type Case = {
  kind: string;
  message: Record<string, unknown>;
  expected: Record<string, unknown>;
};

const optional = <T>(arb: fc.Arbitrary<T>): fc.Arbitrary<T | undefined> =>
  fc.option(arb, { nil: undefined });

/** Removes keys whose value is undefined, so an absent optional field is absent, not undefined. */
function dropUndefined(o: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
}

const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');

// Seats: integers 0..15, with both boundaries weighted up.
const seatArb = fc.oneof(fc.constantFrom(0, 15), fc.integer({ min: 0, max: 15 }));
const nullableSeatArb = fc.oneof(seatArb, fc.constant(null));
const boolArb = fc.boolean();
const uuidArb = fc.uuid({ version: 4 });

// name: string of at most 100 UTF-16 code units (boundary 100 included).
const nameArb = fc.oneof(
  fc.constant('a'.repeat(100)),
  fc.constant('A'),
  fc.string({ minLength: 1, maxLength: 100 }).filter((s) => s.length <= 100),
  fc.string({ unit: 'grapheme', minLength: 1, maxLength: 50 }).filter((s) => s.length <= 100),
);

// say.text: string of at most 4000 UTF-16 code units (boundary 4000 included).
const textArb = fc.oneof(
  fc.constant('x'.repeat(4000)),
  fc.string({ minLength: 1, maxLength: 200 }),
  fc.string({ unit: 'grapheme', minLength: 1, maxLength: 1000 }).filter((s) => s.length <= 4000),
);

// reconnectToken: string of at most 128 UTF-16 code units (boundary 128 included).
const tokenArb = fc.oneof(
  fc.constant('k'.repeat(128)),
  fc.string({ minLength: 1, maxLength: 128 }).filter((s) => s.length <= 128),
);

// roomCode: four letters in mixed case with surrounding whitespace. `base` is the expected normalized code.
const roomCodeArb = fc
  .record({
    letters: fc.array(fc.constantFrom(...ALPHA), { minLength: 4, maxLength: 4 }),
    upper: fc.array(fc.boolean(), { minLength: 4, maxLength: 4 }),
    lead: fc.constantFrom('', ' ', '\t', '\n', '  '),
    trail: fc.constantFrom('', ' ', '\r\n', '\t '),
  })
  .map(({ letters, upper, lead, trail }) => {
    const base = letters.join('');
    const mixed = letters.map((c, i) => (upper[i] === true ? c : c.toLowerCase())).join('');
    return { base, raw: `${lead}${mixed}${trail}` };
  });

// Config: every GameConfig key from build/03 section 2.1. Numbers may be any finite value (CON-VAL-07).
const finiteNumArb = fc.oneof(
  fc.integer({ min: -1000, max: 1000 }),
  fc
    .double({ min: -1000, max: 1000, noNaN: true, noDefaultInfinity: true })
    .map((x) => (x === 0 ? 0 : x)), // never -0, so JSON round trips compare equal
);
const aiModelArb = fc.oneof(
  fc.string({ maxLength: 80 }).filter((s) => s.length <= 80),
  fc.string({ unit: 'grapheme', maxLength: 30 }).filter((s) => s.length <= 80),
);
const configArb = fc
  .record({
    infiltratorSide: optional(fc.constantFrom('ai', 'humans')),
    humanCount: optional(finiteNumArb),
    aiCount: optional(finiteNumArb),
    turnSeconds: optional(finiteNumArb),
    discussionRounds: optional(finiteNumArb),
    accuseSeconds: optional(finiteNumArb),
    voteSeconds: optional(finiteNumArb),
    blackoutRoundSeconds: optional(finiteNumArb),
    blackoutRounds: optional(finiteNumArb),
    maxMessageChars: optional(finiteNumArb),
    challengeSeconds: optional(finiteNumArb),
    enableGuardian: optional(boolArb),
    enableExaminer: optional(boolArb),
    startWithDay: optional(boolArb),
    statusReports: optional(boolArb),
    icebreaker: optional(boolArb),
    challenges: optional(boolArb),
    aiModels: optional(
      fc.oneof(
        fc.array(aiModelArb, { maxLength: 12 }),
        fc.constant(Array.from({ length: 12 }, () => 'm'.repeat(80))), // boundary: 12 entries of 80
      ),
    ),
  })
  .map((cfg) => dropUndefined(cfg));

// One valid case per Client_Message kind (15 kinds). `expected` is the routed form built from the same data.
const createCase: fc.Arbitrary<Case> = fc
  .record({ name: nameArb, playerId: optional(uuidArb) })
  .map(({ name, playerId }) => ({
    kind: 'create',
    message: dropUndefined({ t: 'create', name, playerId }),
    expected: dropUndefined({ t: 'create', name, playerId }),
  }));

const joinCase: fc.Arbitrary<Case> = fc
  .record({
    room: roomCodeArb,
    name: nameArb,
    playerId: optional(uuidArb),
    reconnectToken: optional(tokenArb),
  })
  .map(({ room, name, playerId, reconnectToken }) => ({
    kind: 'join',
    message: dropUndefined({ t: 'join', roomCode: room.raw, name, playerId, reconnectToken }),
    expected: dropUndefined({ t: 'join', roomCode: room.base, name, playerId, reconnectToken }),
  }));

const configCase: fc.Arbitrary<Case> = configArb.map((cfg) => ({
  kind: 'config',
  message: { t: 'config', config: cfg },
  expected: { t: 'config', config: { ...cfg } },
}));

const bareCase: fc.Arbitrary<Case> = fc
  .constantFrom('start', 'again', 'end_game', 'ping')
  .map((t) => ({ kind: t, message: { t }, expected: { t } }));

const sayCase: fc.Arbitrary<Case> = fc
  .record({ text: textArb, auto: optional(boolArb), pointAt: optional(nullableSeatArb) })
  .map(({ text, auto, pointAt }) => ({
    kind: 'say',
    message: dropUndefined({ t: 'say', text, auto, pointAt }),
    expected: dropUndefined({ t: 'say', text, auto }), // pointAt is reserved and removed (CON-RES-01)
  }));

const accuseCase: fc.Arbitrary<Case> = fc
  .record({ targetSeat: seatArb, accused: boolArb })
  .map(({ targetSeat, accused }) => ({
    kind: 'accuse',
    message: { t: 'accuse', targetSeat, accused },
    expected: { t: 'accuse', targetSeat, accused },
  }));

const voteCase: fc.Arbitrary<Case> = nullableSeatArb.map((targetSeat) => ({
  kind: 'vote',
  message: { t: 'vote', targetSeat },
  expected: { t: 'vote', targetSeat },
}));

const statusVoteCase: fc.Arbitrary<Case> = boolArb.map((raised) => ({
  kind: 'status_vote',
  message: { t: 'status_vote', raised },
  expected: { t: 'status_vote', raised },
}));

const blackoutCase: fc.Arbitrary<Case> = nullableSeatArb.map((targetSeat) => ({
  kind: 'blackout',
  message: { t: 'blackout', targetSeat },
  expected: { t: 'blackout', targetSeat },
}));

const gestureCase: fc.Arbitrary<Case> = fc
  .record({
    kind: fc.constantFrom('thumbs_up', 'thumbs_down'),
    targetSeat: optional(nullableSeatArb),
  })
  .map(({ kind, targetSeat }) => ({
    kind: 'gesture',
    message: dropUndefined({ t: 'gesture', kind, targetSeat }),
    expected: { t: 'gesture', kind }, // targetSeat is reserved and removed (CON-RES-02)
  }));

const challengeCase: fc.Arbitrary<Case> = boolArb.map((raised) => ({
  kind: 'challenge',
  message: { t: 'challenge', raised },
  expected: { t: 'challenge', raised },
}));

const grantCase: fc.Arbitrary<Case> = nullableSeatArb.map((seat) => ({
  kind: 'grant',
  message: { t: 'grant', seat },
  expected: { t: 'grant', seat },
}));

const caseArb: fc.Arbitrary<Case> = fc.oneof(
  createCase,
  joinCase,
  configCase,
  bareCase,
  sayCase,
  accuseCase,
  voteCase,
  statusVoteCase,
  blackoutCase,
  gestureCase,
  challengeCase,
  grantCase,
);

// Keys the brief allows per kind (build/04 section 2). Reserved fields are allowed where documented.
const ALLOWED_KEYS: Readonly<Record<string, readonly string[]>> = {
  create: ['t', 'name', 'playerId'],
  join: ['t', 'roomCode', 'name', 'playerId', 'reconnectToken'],
  config: ['t', 'config'],
  start: ['t'],
  again: ['t'],
  end_game: ['t'],
  ping: ['t'],
  say: ['t', 'text', 'auto', 'pointAt'],
  accuse: ['t', 'targetSeat', 'accused'],
  vote: ['t', 'targetSeat'],
  status_vote: ['t', 'raised'],
  blackout: ['t', 'targetSeat'],
  gesture: ['t', 'kind', 'targetSeat'],
  challenge: ['t', 'raised'],
  grant: ['t', 'seat'],
};

// Every GameConfig key from build/03 section 2.1.
const CONFIG_KEYS: readonly string[] = [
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
];

const PROTO_KEYS = ['__proto__', 'constructor', 'prototype'] as const;

/** Parses a text, returning false when JSON.parse throws. Used only as a test oracle. */
function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------------------------
// Property 1: Validator totality
// ---------------------------------------------------------------------------------------------

const MUTATIONS = [
  '',
  '{',
  '}',
  '[',
  ']',
  '"',
  ',',
  ':',
  '\\',
  'null',
  '1e400',
  '\u0000',
  '\uD800',
  'x',
  ' ',
  '__proto__',
];

const validJsonArb = caseArb.map((c) => JSON.stringify(c.message));

const protoTextArb = fc.oneof(
  fc.constantFrom(
    '{"__proto__":{}}',
    '{"t":"ping","__proto__":1}',
    '{"__proto__":{"t":"ping"}}',
    '{"t":"ping","__proto__":{"t":"start"}}',
    '["__proto__"]',
    '{"constructor":{"prototype":{}}}',
  ),
  fc.string().map((s) => `{"__proto__":${JSON.stringify(s)}}`),
);

const unitTextArb = fc.oneof(
  { weight: 2, arbitrary: fc.string() },
  { weight: 2, arbitrary: fc.string({ unit: 'grapheme' }) },
  { weight: 2, arbitrary: fc.string({ unit: 'binary' }) }, // any code units, including lone surrogates
  { weight: 2, arbitrary: fc.jsonValue().map((v) => JSON.stringify(v)) },
  { weight: 2, arbitrary: fc.json() },
  {
    weight: 2,
    arbitrary: validJsonArb.chain((text) =>
      fc.integer({ min: 0, max: text.length }).map((i) => text.slice(0, i)),
    ),
  },
  {
    weight: 2,
    arbitrary: validJsonArb.chain((text) =>
      fc
        .tuple(fc.integer({ min: 0, max: text.length - 1 }), fc.constantFrom(...MUTATIONS))
        .map(([i, m]) => text.slice(0, i) + m + text.slice(i + 1)),
    ),
  },
  { weight: 2, arbitrary: protoTextArb },
);

describe('Validator totality (CON-VAL-01, CON-VAL-02, CON-VAL-03, CON-VAL-10)', () => {
  // Feature: 01-contracts, Property 1: Validator totality
  it('never throws, and a refusal carries exactly the Invalid or Malformed error', () => {
    fc.assert(
      fc.property(unitTextArb, (raw) => {
        const jsonOk = isJson(raw);
        const result = parseClientMessage(raw);
        if (!jsonOk) {
          // Oracle: text that is not JSON is malformed (CON-VAL-02).
          expect(result).toStrictEqual({ ok: false, error: { t: 'error', message: MALFORMED } });
        } else if (!result.ok) {
          // Oracle: JSON that is not one accepted message is invalid (CON-VAL-03).
          expect(result.error).toStrictEqual({ t: 'error', message: INVALID });
        }
      }),
      RUN,
    );
  });

  // Feature: 01-contracts, Property 1: Validator totality (non-JSON text gives Malformed message)
  it('gives Malformed message for any text that JSON.parse rejects (CON-VAL-02)', () => {
    fc.assert(
      fc.property(fc.oneof(fc.string(), fc.string({ unit: 'binary' })).filter((s) => !isJson(s)), (raw) => {
        expect(parseClientMessage(raw)).toStrictEqual({
          ok: false,
          error: { t: 'error', message: MALFORMED },
        });
      }),
      RUN,
    );
  });

  // Feature: 01-contracts, Property 1: Validator totality (contrast: JSON values are never Malformed)
  it('never answers Malformed message for stringified JSON values (CON-VAL-03 contrast)', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        const result = parseClientMessage(JSON.stringify(value));
        if (!result.ok) {
          expect(result.error).toStrictEqual({ t: 'error', message: INVALID });
        }
      }),
      RUN,
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Property 2: Valid messages are accepted unchanged
// ---------------------------------------------------------------------------------------------

describe('Valid messages are accepted unchanged (CON-VAL-05, 06, 07, 08, 09, 11)', () => {
  // Feature: 01-contracts, Property 2: Valid messages are accepted unchanged
  it('routes every valid message to exactly its expected routed form', () => {
    fc.assert(
      fc.property(caseArb, (c) => {
        const result = parseClientMessage(JSON.stringify(c.message));
        expect(result).toStrictEqual({ ok: true, message: c.expected });
      }),
      RUN,
    );
  });

  // Feature: 01-contracts, Property 2: Valid messages are accepted unchanged (contrast: over-limit refused)
  it('refuses one unit past each documented maximum (CON-VAL-06, 07)', () => {
    const overLimitArb = fc.oneof(
      fc.constant({ t: 'create', name: 'n'.repeat(101) }),
      fc.constant({ t: 'join', roomCode: 'ABCD', name: 'n'.repeat(101) }),
      fc.constant({ t: 'join', roomCode: 'ABCD', name: 'Ann', reconnectToken: 'k'.repeat(129) }),
      fc.constant({ t: 'say', text: 'x'.repeat(4001) }),
      fc.constant({ t: 'config', config: { aiModels: Array.from({ length: 13 }, () => 'm') } }),
      fc.constant({ t: 'config', config: { aiModels: ['m'.repeat(81)] } }),
      fc.constant({ t: 'join', roomCode: 'ABCDE', name: 'Ann' }),
      fc.constant({ t: 'join', roomCode: 'AB1D', name: 'Ann' }),
    );
    fc.assert(
      fc.property(overLimitArb, (message) => {
        expect(parseClientMessage(JSON.stringify(message))).toStrictEqual({
          ok: false,
          error: { t: 'error', message: INVALID },
        });
      }),
      RUN,
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Property 3: Unknown keys are refused
// ---------------------------------------------------------------------------------------------

const identifierArb = fc.stringMatching(/^[A-Za-z_][A-Za-z0-9_]{0,15}$/);
const extraValueArb = fc.oneof(
  fc.integer(),
  fc.constant(1),
  fc.string({ maxLength: 8 }),
  fc.boolean(),
  fc.constant(null),
);

/** Lists where an extra key may go: top-level for every message, and inside `config` for config messages. */
function targetsFor(c: Case): ('top' | 'nested')[] {
  return c.kind === 'config' ? ['top', 'nested'] : ['top'];
}

/**
 * Builds the JSON text with one extra own key. The text is spliced, not produced by an object
 * literal, so `__proto__` becomes an own key on parse (JSON.parse defines it as data).
 */
function injectKey(c: Case, target: 'top' | 'nested', key: string, value: unknown): string {
  const member = `${JSON.stringify(key)}:${JSON.stringify(value)}`;
  if (target === 'top') {
    const body = JSON.stringify(c.message);
    return `${body.slice(0, -1)},${member}}`;
  }
  const cfgBody = JSON.stringify(c.message.config);
  const separator = cfgBody === '{}' ? '' : ',';
  // The config object closes after the member, and the outer message object closes after that.
  return `{"t":"config","config":${cfgBody.slice(0, -1)}${separator}${member}}}`;
}

describe('Unknown keys are refused (CON-VAL-04)', () => {
  // Feature: 01-contracts, Property 3: Unknown keys are refused
  it('refuses a valid message with one extra key, and accepts the same message without it', () => {
    const withExtraKeyArb = caseArb.chain((c) =>
      fc.tuple(fc.constant(c), fc.constantFrom(...targetsFor(c))).chain(([cs, target]) =>
        fc.tuple(
          fc.constant(cs),
          fc.constant(target),
          fc.oneof(
            identifierArb.filter((k) =>
              target === 'nested' ? !CONFIG_KEYS.includes(k) : !ALLOWED_KEYS[cs.kind]?.includes(k),
            ),
            fc.constantFrom(...PROTO_KEYS),
          ),
          extraValueArb,
        ),
      ),
    );
    fc.assert(
      fc.property(withExtraKeyArb, ([c, target, key, value]) => {
        const text = injectKey(c, target, key, value);
        const parsed: Record<string, unknown> = JSON.parse(text);
        const holder = target === 'nested' ? (parsed.config as Record<string, unknown>) : parsed;
        // Oracle: the key really is an own property of the text the Validator reads.
        expect(Object.hasOwn(holder, key)).toBe(true);
        expect(parseClientMessage(text)).toStrictEqual({
          ok: false,
          error: { t: 'error', message: INVALID },
        });
        // Contrast: the same message without the extra key is accepted.
        expect(parseClientMessage(JSON.stringify(c.message))).toStrictEqual({
          ok: true,
          message: c.expected,
        });
      }),
      RUN,
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Property 5: Seat bounds
// ---------------------------------------------------------------------------------------------

type SeatField = {
  name: string;
  nullable: boolean;
  build: (value: unknown) => Record<string, unknown>;
};

const SEAT_FIELDS: readonly SeatField[] = [
  {
    name: 'accuse.targetSeat',
    nullable: false,
    build: (value) => ({ t: 'accuse', targetSeat: value, accused: true }),
  },
  { name: 'vote.targetSeat', nullable: true, build: (value) => ({ t: 'vote', targetSeat: value }) },
  {
    name: 'blackout.targetSeat',
    nullable: true,
    build: (value) => ({ t: 'blackout', targetSeat: value }),
  },
  { name: 'grant.seat', nullable: true, build: (value) => ({ t: 'grant', seat: value }) },
];

/** Oracle written from the brief: an integer 0..15, or null where the field is nullable. */
function seatOracle(value: unknown, nullable: boolean): boolean {
  if (nullable && value === null) {
    return true;
  }
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 15;
}

const seatValueArb = fc.oneof(
  fc.integer({ min: -50, max: 50 }),
  fc.double({ min: -50, max: 50, noNaN: true, noDefaultInfinity: true }),
  fc.constantFrom('0', '5', '15', '-1', '3.0', '', ' 4 ', 'seven'),
  fc.boolean(),
  fc.constant(null),
  fc.array(fc.integer({ min: 0, max: 15 }), { maxLength: 2 }),
  fc.dictionary(fc.constantFrom('targetSeat', 'seat', 'a'), fc.integer({ min: 0, max: 15 }), {
    maxKeys: 2,
  }),
);

describe('Seat bounds (CON-VAL-05)', () => {
  // Feature: 01-contracts, Property 5: Seat bounds
  it('accepts a seat field exactly when the value is an integer 0..15 (or null where nullable)', () => {
    fc.assert(
      fc.property(fc.constantFrom(...SEAT_FIELDS), seatValueArb, (field, value) => {
        const result = parseClientMessage(JSON.stringify(field.build(value)));
        expect(result.ok).toBe(seatOracle(value, field.nullable));
        if (!result.ok) {
          expect(result.error).toStrictEqual({ t: 'error', message: INVALID });
        }
      }),
      RUN,
    );
  });

  // Feature: 01-contracts, Property 5: Seat bounds (literal text cases; NaN and Infinity are not JSON)
  it('refuses 1e400 (parses to Infinity) and accepts 1.5e1 (parses to 15) in a seat field', () => {
    expect(parseClientMessage('{"t":"vote","targetSeat":1e400}')).toStrictEqual({
      ok: false,
      error: { t: 'error', message: INVALID },
    });
    expect(parseClientMessage('{"t":"vote","targetSeat":1.5e1}')).toStrictEqual({
      ok: true,
      message: { t: 'vote', targetSeat: 15 },
    });
  });
});
