// Validator tests: CON-TEST-01 table for all 15 client messages, Malformed vs Invalid contrasts,
// prototype keys, numeric edge values, room-code normalization, and exception safety.
// Expected routed messages are literals written from build/04 section 2, never from the schemas.

import { describe, expect, it } from 'vitest';
import {
  parseClientMessage,
  type ParseResult,
  type RoutedClientMessage,
} from '../../src/server/validation.js';

const ID_A = '3f2b9c1e-7a4d-4e8b-9c2a-5d6e7f8a9b0c';
const ID_B = '7d1c4b2a-9e3f-4a6b-8c5d-0e1f2a3b4c5d';

/** Literal refusal for an invalid frame (CON-VAL-03). */
function invalidResult(): ParseResult {
  return { ok: false, error: { t: 'error', message: 'Invalid message.' } };
}

/** Literal refusal for a frame that is not JSON (CON-VAL-02). */
function malformedResult(): ParseResult {
  return { ok: false, error: { t: 'error', message: 'Malformed message' } };
}

function acceptedMessage(result: ParseResult): RoutedClientMessage {
  if (!result.ok) {
    throw new Error(`expected an accepted message, got ${result.error.message}`);
  }
  return result.message;
}

// One accepted frame per example: [label, frame, expected routed message].
// Covers all 15 Client_Message kinds (CON-TEST-01, CON-VAL-01, CON-VAL-06 to CON-VAL-09).
const ACCEPTED: ReadonlyArray<readonly [string, string, RoutedClientMessage]> = [
  ['create by name', '{"t":"create","name":"Ada"}', { t: 'create', name: 'Ada' }],
  [
    'create with a UUID playerId',
    `{"t":"create","name":"Ada","playerId":"${ID_A}"}`,
    { t: 'create', name: 'Ada', playerId: ID_A },
  ],
  [
    'join with a padded lower-case room code (CON-VAL-09)',
    `{"t":"join","roomCode":" abcd ","name":"Ada","playerId":"${ID_A}","reconnectToken":"tok-1"}`,
    { t: 'join', roomCode: 'ABCD', name: 'Ada', playerId: ID_A, reconnectToken: 'tok-1' },
  ],
  [
    'join with only the required fields',
    '{"t":"join","roomCode":"WXYZ","name":""}',
    { t: 'join', roomCode: 'WXYZ', name: '' },
  ],
  [
    'config with a numeric value and an aiModels list (CON-VAL-07)',
    '{"t":"config","config":{"turnSeconds":45,"aiModels":["m-1","m-2"]}}',
    { t: 'config', config: { turnSeconds: 45, aiModels: ['m-1', 'm-2'] } },
  ],
  [
    'config with a fractional number, which the schema accepts (CON-VAL-07)',
    '{"t":"config","config":{"humanCount":4.5}}',
    { t: 'config', config: { humanCount: 4.5 } },
  ],
  ['config with an empty partial', '{"t":"config","config":{}}', { t: 'config', config: {} }],
  // statusReports must reach the routed message: a key missing from the server's copy list would be dropped silently.
  ['config turning status reports on', '{"t":"config","config":{"statusReports":true}}', { t: 'config', config: { statusReports: true } }],
  ['config turning status reports off', '{"t":"config","config":{"statusReports":false}}', { t: 'config', config: { statusReports: false } }],
  ['start', '{"t":"start"}', { t: 'start' }],
  ['say with text', '{"t":"say","text":"hi there"}', { t: 'say', text: 'hi there' }],
  [
    'say with auto true',
    '{"t":"say","text":"hi","auto":true}',
    { t: 'say', text: 'hi', auto: true },
  ],
  [
    'accuse at the top seat',
    '{"t":"accuse","targetSeat":15,"accused":false}',
    { t: 'accuse', targetSeat: 15, accused: false },
  ],
  ['vote with null', '{"t":"vote","targetSeat":null}', { t: 'vote', targetSeat: null }],
  ['vote for seat 0', '{"t":"vote","targetSeat":0}', { t: 'vote', targetSeat: 0 }],
  [
    'status_vote raised',
    '{"t":"status_vote","raised":true}',
    { t: 'status_vote', raised: true },
  ],
  ['blackout with null', '{"t":"blackout","targetSeat":null}', { t: 'blackout', targetSeat: null }],
  [
    'gesture thumbs_up',
    '{"t":"gesture","kind":"thumbs_up"}',
    { t: 'gesture', kind: 'thumbs_up' },
  ],
  ['challenge lowered', '{"t":"challenge","raised":false}', { t: 'challenge', raised: false }],
  ['grant with null', '{"t":"grant","seat":null}', { t: 'grant', seat: null }],
  ['again', '{"t":"again"}', { t: 'again' }],
  ['end_game', '{"t":"end_game"}', { t: 'end_game' }],
  ['ping', '{"t":"ping"}', { t: 'ping' }],
];

// Refused frames: [message kind, refusal category, frame]. Each must give `Invalid message.`
// (CON-TEST-01: unknown keys, missing fields, wrong types, bad seats, bad enums, over-length strings).
const REFUSED: ReadonlyArray<readonly [string, string, string]> = [
  ['create', 'unknown key', '{"t":"create","name":"Ada","extra":1}'],
  ['create', 'missing required field', '{"t":"create"}'],
  ['create', 'wrong type', '{"t":"create","name":5}'],
  ['create', 'null field', '{"t":"create","name":null}'],
  ['create', 'over-length string', JSON.stringify({ t: 'create', name: 'a'.repeat(101) })],
  ['create', 'malformed UUID', '{"t":"create","name":"Ada","playerId":"nope"}'],
  ['create', 'UUID as number', '{"t":"create","name":"Ada","playerId":7}'],

  ['join', 'unknown key', '{"t":"join","roomCode":"ABCD","name":"Ada","seat":1}'],
  ['join', 'missing roomCode', '{"t":"join","name":"Ada"}'],
  ['join', 'room code of 3 letters', '{"t":"join","roomCode":"abc","name":"Ada"}'],
  ['join', 'room code of 5 letters', '{"t":"join","roomCode":"abcde","name":"Ada"}'],
  ['join', 'room code with a digit', '{"t":"join","roomCode":"ab1d","name":"Ada"}'],
  ['join', 'empty room code', '{"t":"join","roomCode":"","name":"Ada"}'],
  ['join', 'blank room code', '{"t":"join","roomCode":"    ","name":"Ada"}'],
  ['join', 'wrong type name', '{"t":"join","roomCode":"ABCD","name":null}'],
  [
    'join',
    'over-length name',
    JSON.stringify({ t: 'join', roomCode: 'ABCD', name: 'a'.repeat(101) }),
  ],
  [
    'join',
    'over-length reconnectToken',
    JSON.stringify({ t: 'join', roomCode: 'ABCD', name: 'Ada', reconnectToken: 't'.repeat(129) }),
  ],
  ['join', 'malformed UUID', '{"t":"join","roomCode":"ABCD","name":"Ada","playerId":"x"}'],

  ['config', 'unknown top-level key', '{"t":"config","config":{},"x":1}'],
  ['config', 'missing config', '{"t":"config"}'],
  ['config', 'null config', '{"t":"config","config":null}'],
  ['config', 'array config', '{"t":"config","config":[]}'],
  ['config', 'unknown config key', '{"t":"config","config":{"turnSecs":45}}'],
  ['config', 'numeric string', '{"t":"config","config":{"turnSeconds":"45"}}'],
  ['config', 'number for boolean', '{"t":"config","config":{"icebreaker":1}}'],
  ['config', 'number for the statusReports boolean', '{"t":"config","config":{"statusReports":1}}'],
  ['config', 'string for the statusReports boolean', '{"t":"config","config":{"statusReports":"true"}}'],
  ['config', 'invalid infiltratorSide', '{"t":"config","config":{"infiltratorSide":"both"}}'],
  [
    'config',
    'aiModels with 13 entries',
    JSON.stringify({ t: 'config', config: { aiModels: Array(13).fill('m') } }),
  ],
  [
    'config',
    'aiModels entry of 81 characters',
    JSON.stringify({ t: 'config', config: { aiModels: ['m'.repeat(81)] } }),
  ],
  ['config', 'aiModels entry that is a number', '{"t":"config","config":{"aiModels":[1]}}'],
  ['config', 'infinite number from 1e400', '{"t":"config","config":{"turnSeconds":1e400}}'],

  ['start', 'unknown key', '{"t":"start","config":{}}'],
  ['start', 'extra boolean', '{"t":"start","auto":true}'],

  ['say', 'unknown key', '{"t":"say","text":"hi","seat":1}'],
  ['say', 'missing text', '{"t":"say"}'],
  ['say', 'number for text', '{"t":"say","text":7}'],
  ['say', 'over-length text', JSON.stringify({ t: 'say', text: 'a'.repeat(4001) })],
  ['say', 'string for auto', '{"t":"say","text":"hi","auto":"true"}'],

  ['accuse', 'unknown key', '{"t":"accuse","targetSeat":1,"accused":true,"x":0}'],
  ['accuse', 'missing accused', '{"t":"accuse","targetSeat":1}'],
  ['accuse', 'missing targetSeat', '{"t":"accuse","accused":true}'],
  ['accuse', 'seat 16', '{"t":"accuse","targetSeat":16,"accused":true}'],
  ['accuse', 'seat -1', '{"t":"accuse","targetSeat":-1,"accused":true}'],
  ['accuse', 'fractional seat', '{"t":"accuse","targetSeat":1.5,"accused":true}'],
  ['accuse', 'numeric string seat', '{"t":"accuse","targetSeat":"3","accused":true}'],
  ['accuse', 'null seat (accuse takes no null)', '{"t":"accuse","targetSeat":null,"accused":true}'],
  ['accuse', 'string for accused', '{"t":"accuse","targetSeat":1,"accused":"yes"}'],

  ['vote', 'missing targetSeat', '{"t":"vote"}'],
  ['vote', 'seat 16', '{"t":"vote","targetSeat":16}'],
  ['vote', 'seat -1', '{"t":"vote","targetSeat":-1}'],
  ['vote', 'fractional seat', '{"t":"vote","targetSeat":2.5}'],
  ['vote', 'numeric string seat', '{"t":"vote","targetSeat":"3"}'],
  ['vote', 'boolean seat', '{"t":"vote","targetSeat":true}'],
  ['vote', 'unknown key', '{"t":"vote","targetSeat":3,"x":1}'],

  ['status_vote', 'string for raised', '{"t":"status_vote","raised":"yes"}'],
  ['status_vote', 'number for raised', '{"t":"status_vote","raised":1}'],
  ['status_vote', 'missing raised', '{"t":"status_vote"}'],
  ['status_vote', 'unknown key', '{"t":"status_vote","raised":true,"seat":1}'],

  ['blackout', 'seat 16', '{"t":"blackout","targetSeat":16}'],
  ['blackout', 'seat -1', '{"t":"blackout","targetSeat":-1}'],
  ['blackout', 'fractional seat', '{"t":"blackout","targetSeat":1.5}'],
  ['blackout', 'numeric string seat', '{"t":"blackout","targetSeat":"1"}'],
  ['blackout', 'missing targetSeat', '{"t":"blackout"}'],
  ['blackout', 'unknown key', '{"t":"blackout","targetSeat":1,"x":1}'],

  ['gesture', 'point is not a client kind', '{"t":"gesture","kind":"point"}'],
  ['gesture', 'unknown kind', '{"t":"gesture","kind":"wave"}'],
  ['gesture', 'upper-case kind', '{"t":"gesture","kind":"THUMBS_UP"}'],
  ['gesture', 'missing kind', '{"t":"gesture"}'],
  ['gesture', 'number for kind', '{"t":"gesture","kind":1}'],
  ['gesture', 'unknown key', '{"t":"gesture","kind":"thumbs_up","x":1}'],

  ['challenge', 'string for raised', '{"t":"challenge","raised":"true"}'],
  ['challenge', 'missing raised', '{"t":"challenge"}'],
  ['challenge', 'unknown key', '{"t":"challenge","raised":true,"seat":2}'],

  ['grant', 'seat 16', '{"t":"grant","seat":16}'],
  ['grant', 'seat -1', '{"t":"grant","seat":-1}'],
  ['grant', 'fractional seat', '{"t":"grant","seat":1.5}'],
  ['grant', 'numeric string seat', '{"t":"grant","seat":"2"}'],
  ['grant', 'missing seat', '{"t":"grant"}'],
  ['grant', 'unknown key', '{"t":"grant","seat":2,"x":1}'],

  ['again', 'unknown key', '{"t":"again","x":1}'],
  ['again', 'null seat', '{"t":"again","seat":null}'],
  ['end_game', 'unknown key', '{"t":"end_game","x":true}'],
  ['ping', 'unknown key', '{"t":"ping","now":1}'],
  ['ping', 'null extra field', '{"t":"ping","x":null}'],
];

// Non-object JSON: valid JSON, but not one object accepted by a schema (CON-VAL-03).
const NON_OBJECT_JSON = [
  'null',
  '[]',
  '5',
  '"ping"',
  'true',
  '{}',
  '{"t":"nope"}',
  '{"name":"Ada"}',
  '[{"t":"ping"}]',
];

// Text that is not JSON (CON-VAL-02).
const NON_JSON = ['', '{', 'not json', '{"t":"ping"', 'undefined', "{'t':'ping'}"];

describe('CON-TEST-01 accepted examples per Client_Message', () => {
  it.each(ACCEPTED)('CON-VAL-01 accepts %s and routes the literal expected message', (_l, frame, expected) => {
    expect(parseClientMessage(frame)).toStrictEqual({ ok: true, message: expected });
  });

  it('CON-TEST-01 covers all 15 Client_Message kinds', () => {
    const kinds = [...new Set(ACCEPTED.map(([, , expected]) => expected.t))].sort();
    expect(kinds).toEqual([
      'accuse',
      'again',
      'blackout',
      'challenge',
      'config',
      'create',
      'end_game',
      'gesture',
      'grant',
      'join',
      'ping',
      'say',
      'start',
      'status_vote',
      'vote',
    ]);
  });

  it.each(ACCEPTED)('CON-VAL-03 %s: an added unknown key is refused', (_l, frame) => {
    const withExtra = { ...(JSON.parse(frame) as Record<string, unknown>), zzExtra: 1 };
    expect(parseClientMessage(JSON.stringify(withExtra))).toStrictEqual(invalidResult());
  });
});

describe('CON-TEST-01 refused examples per Client_Message', () => {
  it.each(REFUSED)('CON-VAL-03 %s refuses %s with Invalid message.', (_kind, _category, frame) => {
    expect(parseClientMessage(frame)).toStrictEqual(invalidResult());
  });

  it.each(NON_OBJECT_JSON)('CON-VAL-03 refuses valid non-object JSON %s with Invalid message.', (frame) => {
    expect(parseClientMessage(frame)).toStrictEqual(invalidResult());
  });

  it.each(NON_JSON)('CON-VAL-02 refuses non-JSON text %j with Malformed message', (frame) => {
    expect(parseClientMessage(frame)).toStrictEqual(malformedResult());
  });

  it('CON-VAL-02 contrast: the same ping written as valid JSON is accepted', () => {
    expect(parseClientMessage('{"t":"ping"}')).toStrictEqual({ ok: true, message: { t: 'ping' } });
    expect(parseClientMessage('{"t":"ping"')).toStrictEqual(malformedResult());
  });

  it('CON-VAL-02 vs CON-VAL-03 contrast: valid JSON with a bad shape is Invalid, not Malformed', () => {
    expect(parseClientMessage('{"t":"nope"}')).toStrictEqual(invalidResult());
    expect(parseClientMessage('{"t":"nope"')).toStrictEqual(malformedResult());
  });
});

describe('CON-VAL-04 prototype keys are refused at every level', () => {
  it.each([
    ['__proto__ at top level', '{"t":"ping","__proto__":{"x":1}}'],
    ['__proto__ inside config', '{"t":"config","config":{"__proto__":{"turnSeconds":9}}}'],
    ['constructor on say', '{"t":"say","text":"a","constructor":{}}'],
    ['prototype on say', '{"t":"say","text":"a","prototype":1}'],
    ['constructor inside config', '{"t":"config","config":{"constructor":{}}}'],
    ['prototype inside config', '{"t":"config","config":{"prototype":1}}'],
  ])('CON-VAL-04 refuses %s', (_label, frame) => {
    expect(parseClientMessage(frame)).toStrictEqual(invalidResult());
  });

  it('CON-VAL-04 contrast: a normal config with a known key is accepted', () => {
    expect(parseClientMessage('{"t":"config","config":{"turnSeconds":30}}')).toStrictEqual({
      ok: true,
      message: { t: 'config', config: { turnSeconds: 30 } },
    });
  });

  it('CON-VAL-04 accepted messages keep the ordinary prototype', () => {
    const message = acceptedMessage(parseClientMessage('{"t":"config","config":{"turnSeconds":30}}'));
    expect(Object.getPrototypeOf(message)).toBe(Object.prototype);
    expect(Object.getPrototypeOf((message as { config: object }).config)).toBe(Object.prototype);
  });
});

describe('CON-VAL-07 and CON-VAL-06 numeric and length edges', () => {
  it('CON-VAL-07 refuses 1e400 (Infinity) in a config number', () => {
    expect(parseClientMessage('{"t":"config","config":{"turnSeconds":1e400}}')).toStrictEqual(
      invalidResult(),
    );
  });

  it('CON-VAL-07 contrast: the largest finite double is accepted', () => {
    expect(
      parseClientMessage('{"t":"config","config":{"turnSeconds":1.7976931348623157e308}}'),
    ).toStrictEqual({ ok: true, message: { t: 'config', config: { turnSeconds: 1.7976931348623157e308 } } });
  });

  it('CON-VAL-06 name of 100 ASCII code units is accepted', () => {
    const name = 'a'.repeat(100);
    expect(parseClientMessage(JSON.stringify({ t: 'create', name }))).toStrictEqual({
      ok: true,
      message: { t: 'create', name: 'a'.repeat(100) },
    });
  });

  it('CON-VAL-06 name of 101 ASCII code units is refused', () => {
    expect(parseClientMessage(JSON.stringify({ t: 'create', name: 'a'.repeat(101) }))).toStrictEqual(
      invalidResult(),
    );
  });

  it('CON-VAL-06 name of 50 emoji (100 UTF-16 code units) is accepted', () => {
    const name = '\u{1F600}'.repeat(50);
    expect(name.length).toBe(100);
    expect(parseClientMessage(JSON.stringify({ t: 'create', name }))).toStrictEqual({
      ok: true,
      message: { t: 'create', name: '\u{1F600}'.repeat(50) },
    });
  });

  it('CON-VAL-06 name of 51 emoji (102 UTF-16 code units) is refused', () => {
    const name = '\u{1F600}'.repeat(51);
    expect(name.length).toBe(102);
    expect(parseClientMessage(JSON.stringify({ t: 'create', name }))).toStrictEqual(invalidResult());
  });

  it('CON-VAL-06 say text of 4000 code units is accepted and 4001 is refused', () => {
    expect(parseClientMessage(JSON.stringify({ t: 'say', text: 'a'.repeat(4000) }))).toStrictEqual({
      ok: true,
      message: { t: 'say', text: 'a'.repeat(4000) },
    });
    expect(parseClientMessage(JSON.stringify({ t: 'say', text: 'a'.repeat(4001) }))).toStrictEqual(
      invalidResult(),
    );
  });

  it('CON-VAL-06 reconnectToken of 128 characters is accepted and 129 is refused', () => {
    const accepted = parseClientMessage(
      JSON.stringify({ t: 'join', roomCode: 'ABCD', name: 'Ada', reconnectToken: 't'.repeat(128) }),
    );
    expect(accepted).toStrictEqual({
      ok: true,
      message: { t: 'join', roomCode: 'ABCD', name: 'Ada', reconnectToken: 't'.repeat(128) },
    });
  });

  it('CON-VAL-06 aiModels with 12 entries of 80 characters is accepted', () => {
    const models = Array.from({ length: 12 }, () => 'm'.repeat(80));
    expect(parseClientMessage(JSON.stringify({ t: 'config', config: { aiModels: models } }))).toStrictEqual({
      ok: true,
      message: { t: 'config', config: { aiModels: models.map((m) => m) } },
    });
  });
});

describe('CON-VAL-09 room code normalization', () => {
  it.each([
    ['" abcd "', ' abcd ', 'ABCD'],
    ['"wxyz"', 'wxyz', 'WXYZ'],
    ['"AbCd"', 'AbCd', 'ABCD'],
  ])('CON-VAL-09 normalizes the room code %s to %s', (_raw, input, expected) => {
    expect(parseClientMessage(JSON.stringify({ t: 'join', roomCode: input, name: 'Ada' }))).toStrictEqual({
      ok: true,
      message: { t: 'join', roomCode: expected, name: 'Ada' },
    });
  });

  it.each(['abc', 'abcde', 'ab1d', '', '    '])(
    'CON-VAL-09 refuses the room code %j after trimming',
    (code) => {
      expect(parseClientMessage(JSON.stringify({ t: 'join', roomCode: code, name: 'Ada' }))).toStrictEqual(
        invalidResult(),
      );
    },
  );
});

describe('CON-VAL-10 total function with no shared state', () => {
  it.each([
    ['undefined', undefined],
    ['null', null],
    ['the number 5', 5],
    ['an object', {}],
  ])('CON-VAL-10 treats non-string input %s as Malformed message without throwing', (_label, value) => {
    const input = value as unknown as string;
    expect(() => parseClientMessage(input)).not.toThrow();
    expect(parseClientMessage(input)).toStrictEqual(malformedResult());
  });

  it('CON-VAL-10 does not throw for a 100,000-deep nested array', () => {
    const raw = '['.repeat(100000);
    expect(() => parseClientMessage(raw)).not.toThrow();
    expect(parseClientMessage(raw).ok).toBe(false);
  });

  it('CON-VAL-10 does not throw for a closed 100,000-deep nested array, which is Invalid message.', () => {
    const raw = '['.repeat(100000) + ']'.repeat(100000);
    expect(() => parseClientMessage(raw)).not.toThrow();
    expect(parseClientMessage(raw)).toStrictEqual(invalidResult());
  });

  it('CON-VAL-10 returns a new message object on each call, never the same reference', () => {
    const raw = '{"t":"config","config":{"turnSeconds":45,"aiModels":["m-1"]}}';
    const first = acceptedMessage(parseClientMessage(raw));
    const second = acceptedMessage(parseClientMessage(raw));
    expect(second).not.toBe(first);
    expect((second as { config: object }).config).not.toBe((first as { config: object }).config);
  });

  it('CON-VAL-10 mutating a returned message (including nested config and aiModels) does not change the next result', () => {
    const raw = '{"t":"config","config":{"turnSeconds":45,"aiModels":["m-1"]}}';
    const first = acceptedMessage(parseClientMessage(raw)) as {
      t: 'config';
      config: { turnSeconds?: number; aiModels?: string[] };
    };
    first.config.aiModels?.push('evil');
    first.config.turnSeconds = 1;
    const second = parseClientMessage(raw);
    expect(second).toStrictEqual({
      ok: true,
      message: { t: 'config', config: { turnSeconds: 45, aiModels: ['m-1'] } },
    });
  });

  it('CON-VAL-10 shares no aiModels array with a previous result', () => {
    const raw = '{"t":"config","config":{"aiModels":["m-1","m-2"]}}';
    const first = acceptedMessage(parseClientMessage(raw)) as { config: { aiModels?: string[] } };
    const second = acceptedMessage(parseClientMessage(raw)) as { config: { aiModels?: string[] } };
    expect(second.config.aiModels).not.toBe(first.config.aiModels);
    expect(second.config.aiModels).toStrictEqual(['m-1', 'm-2']);
  });

  it('CON-VAL-10 returns a fresh error object on each refusal', () => {
    expect(parseClientMessage('{').ok).toBe(false);
    const a = parseClientMessage('{');
    const b = parseClientMessage('{');
    if (a.ok || b.ok) {
      throw new Error('expected refusals');
    }
    expect(b.error).not.toBe(a.error);
    expect(b.error).toStrictEqual({ t: 'error', message: 'Malformed message' });
  });

  it('CON-VAL-10 keeps no state: refused frames do not change the next accepted frame', () => {
    expect(parseClientMessage('{"t":"join","roomCode":"abcde","name":"x"}')).toStrictEqual(invalidResult());
    expect(parseClientMessage('{')).toStrictEqual(malformedResult());
    expect(parseClientMessage('{"t":"join","roomCode":"abcd","name":"Ada"}')).toStrictEqual({
      ok: true,
      message: { t: 'join', roomCode: 'ABCD', name: 'Ada' },
    });
  });

  it('CON-VAL-10 keeps no state: an accepted frame does not make the next refused frame pass', () => {
    expect(parseClientMessage('{"t":"ping"}')).toStrictEqual({ ok: true, message: { t: 'ping' } });
    expect(parseClientMessage('{"t":"ping","x":1}')).toStrictEqual(invalidResult());
  });
});

describe('CON-VAL-11 routed message equals the input without reserved fields', () => {
  it('CON-VAL-11 keeps every optional field that is present and nothing else', () => {
    const routed = acceptedMessage(
      parseClientMessage(`{"t":"join","roomCode":"ABCD","name":"Ada","playerId":"${ID_B}"}`),
    );
    expect(Object.keys(routed)).toStrictEqual(['t', 'roomCode', 'name', 'playerId']);
    expect(routed).toStrictEqual({ t: 'join', roomCode: 'ABCD', name: 'Ada', playerId: ID_B });
  });

  it('CON-VAL-11 adds no key with an undefined value for absent optional fields', () => {
    const routed = acceptedMessage(parseClientMessage('{"t":"create","name":"Ada"}'));
    expect(Object.keys(routed)).toStrictEqual(['t', 'name']);
  });

  it('CON-VAL-11 omits absent optional fields in config and copies only present keys', () => {
    const routed = acceptedMessage(parseClientMessage('{"t":"config","config":{"challenges":false}}'));
    expect(Object.keys((routed as { config: object }).config)).toStrictEqual(['challenges']);
  });
});

describe('CON-VAL-03 and CON-VAL-08 bare messages accept no extra field', () => {
  it.each(['start', 'again', 'end_game', 'ping'])(
    'CON-VAL-08 %s with an extra field is refused',
    (kind) => {
      expect(parseClientMessage(`{"t":"${kind}","extra":true}`)).toStrictEqual(invalidResult());
    },
  );
});
