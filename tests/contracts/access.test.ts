import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  ACCESS_DECISIONS,
  ACCESS_STATUSES,
  AUTH_BASE_PATH,
  AUTH_BODY_LIMIT_BYTES,
  AUTH_PATHS,
  AccessRequestSchema,
  AccountAccessSchema,
  CLOSE_CODES,
  CLOSE_CODE_POLICY,
  DecisionBodySchema,
  GAME_PING_INTERVAL_MS,
  GAME_SUBPROTOCOL,
  HEARTBEAT_INTERVAL_MS,
  MAX_FRAME_BYTES,
  OkResponseSchema,
  RequestsPageSchema,
  ReviewOffsetSchema,
  TARGET_USER_ID_PATTERN,
  TICKET_PATTERN,
  TICKET_SUBPROTOCOL_PREFIX,
  TICKET_TTL_MS,
  TicketResponseSchema,
  readTicketSubprotocol,
  ticketSubprotocols,
  type AccessDecision,
  type AccessRequest,
  type AccountAccess,
  type Principal,
} from '../../src/shared/access.js';

// Literals below are typed from build/09-accounts-hosting-and-deployment.md.
const VALID_TICKET = 'A'.repeat(43);
const OTHER_TICKET = 'Zz09_-'.repeat(7).slice(0, 43);

const account = {
  userId: 'user_abc123',
  sessionId: 'sess_9',
  email: 'player@example.com',
  status: 'pending',
  isOwner: false,
  requested: true,
  notified: false,
};

const request = {
  userId: 'user_abc123',
  name: 'Ada',
  email: 'ada@example.com',
  status: 'pending',
  requestedAt: '2025-03-01T10:00:00.000Z',
};

describe('CON-ACC-01 access enumerations and shapes', () => {
  it('lists the four account statuses from 09', () => {
    expect(ACCESS_STATUSES).toEqual(['approved', 'pending', 'denied', 'unverified']);
  });

  it('lists the two owner decisions from 09', () => {
    expect(ACCESS_DECISIONS).toEqual(['approved', 'denied']);
  });

  it('accepts a full AccountAccess and refuses a status outside the four values', () => {
    expect(AccountAccessSchema.safeParse(account).success).toBe(true);
    expect(AccountAccessSchema.safeParse({ ...account, status: 'banned' }).success).toBe(false);
  });

  it('accepts a null email on AccountAccess and refuses a non-string email', () => {
    expect(AccountAccessSchema.safeParse({ ...account, email: null }).success).toBe(true);
    expect(AccountAccessSchema.safeParse({ ...account, email: 7 }).success).toBe(false);
  });

  it('refuses an AccountAccess with a missing or non-boolean requested or notified flag', () => {
    const { requested: _requested, ...withoutRequested } = account;
    expect(AccountAccessSchema.safeParse(withoutRequested).success).toBe(false);
    expect(AccountAccessSchema.safeParse({ ...account, notified: 'yes' }).success).toBe(false);
  });

  it('refuses an AccountAccess with an extra key', () => {
    expect(AccountAccessSchema.safeParse({ ...account, accountId: 'x' }).success).toBe(false);
  });

  it('accepts an AccessRequest with an ISO 8601 requestedAt and refuses a non-ISO value', () => {
    expect(AccessRequestSchema.safeParse(request).success).toBe(true);
    expect(AccessRequestSchema.safeParse({ ...request, requestedAt: 'Mar 1 2025' }).success).toBe(false);
    expect(AccessRequestSchema.safeParse({ ...request, requestedAt: '1700000000' }).success).toBe(false);
  });

  it('accepts AccessRequest statuses pending, approved, denied and refuses unverified', () => {
    for (const status of ['pending', 'approved', 'denied'] as const) {
      expect(AccessRequestSchema.safeParse({ ...request, status }).success).toBe(true);
    }
    expect(AccessRequestSchema.safeParse({ ...request, status: 'unverified' }).success).toBe(false);
  });

  it('refuses an AccessRequest with an extra key or a non-string name', () => {
    expect(AccessRequestSchema.safeParse({ ...request, reviewedBy: 'owner' }).success).toBe(false);
    expect(AccessRequestSchema.safeParse({ ...request, name: 42 }).success).toBe(false);
  });
});

describe('CON-ACC-02 strict request and response schemas', () => {
  it('accepts decision approved and denied', () => {
    expect(DecisionBodySchema.safeParse({ decision: 'approved' }).success).toBe(true);
    expect(DecisionBodySchema.safeParse({ decision: 'denied' }).success).toBe(true);
  });

  it('refuses pending, an extra key beside decision, and an empty body', () => {
    expect(DecisionBodySchema.safeParse({ decision: 'pending' }).success).toBe(false);
    expect(DecisionBodySchema.safeParse({ decision: 'approved', extra: 1 }).success).toBe(false);
    expect(DecisionBodySchema.safeParse({}).success).toBe(false);
  });

  it('accepts a page with nextOffset as a number or null and refuses other shapes', () => {
    expect(RequestsPageSchema.safeParse({ requests: [request], nextOffset: 100 }).success).toBe(true);
    expect(RequestsPageSchema.safeParse({ requests: [], nextOffset: null }).success).toBe(true);
    expect(RequestsPageSchema.safeParse({ requests: [], nextOffset: -1 }).success).toBe(false);
    expect(RequestsPageSchema.safeParse({ requests: [], nextOffset: 1.5 }).success).toBe(false);
    expect(RequestsPageSchema.safeParse({ requests: [] }).success).toBe(false);
    expect(RequestsPageSchema.safeParse({ requests: [{ ...request, status: 'x' }], nextOffset: null }).success).toBe(false);
  });

  it('accepts the ticket response and refuses a ticket of 42 or 44 characters', () => {
    expect(TicketResponseSchema.safeParse({ ticket: VALID_TICKET }).success).toBe(true);
    expect(TicketResponseSchema.safeParse({ ticket: 'A'.repeat(42) }).success).toBe(false);
    expect(TicketResponseSchema.safeParse({ ticket: 'A'.repeat(44) }).success).toBe(false);
    expect(TicketResponseSchema.safeParse({ ticket: VALID_TICKET, extra: true }).success).toBe(false);
  });

  it('accepts { ok: true } only', () => {
    expect(OkResponseSchema.safeParse({ ok: true }).success).toBe(true);
    expect(OkResponseSchema.safeParse({ ok: false }).success).toBe(false);
    expect(OkResponseSchema.safeParse({ ok: true, extra: 1 }).success).toBe(false);
  });

  it('defaults an absent review offset to 0', () => {
    expect(ReviewOffsetSchema.safeParse(undefined)).toEqual({ success: true, data: 0 });
  });

  it('parses the query-string offsets 0 and 25 to numbers', () => {
    expect(ReviewOffsetSchema.safeParse('0')).toEqual({ success: true, data: 0 });
    expect(ReviewOffsetSchema.safeParse('25')).toEqual({ success: true, data: 25 });
    expect(ReviewOffsetSchema.safeParse(25)).toEqual({ success: true, data: 25 });
  });

  it('refuses -1, 1.5, "1.5", unsafe integers, "abc", and NaN', () => {
    expect(ReviewOffsetSchema.safeParse(-1).success).toBe(false);
    expect(ReviewOffsetSchema.safeParse(1.5).success).toBe(false);
    expect(ReviewOffsetSchema.safeParse('1.5').success).toBe(false);
    expect(ReviewOffsetSchema.safeParse(9007199254740992).success).toBe(false);
    expect(ReviewOffsetSchema.safeParse('abc').success).toBe(false);
    expect(ReviewOffsetSchema.safeParse(Number.NaN).success).toBe(false);
  });

  it('accepts the largest safe integer as an offset', () => {
    expect(ReviewOffsetSchema.safeParse(Number.MAX_SAFE_INTEGER).success).toBe(true);
  });

  it('CON-ACC-02 accepts undefined as 0, numbers 0, 25, and MAX_SAFE_INTEGER, and canonical digit strings', () => {
    expect(ReviewOffsetSchema.safeParse(undefined)).toEqual({ success: true, data: 0 });
    expect(ReviewOffsetSchema.safeParse(0)).toEqual({ success: true, data: 0 });
    expect(ReviewOffsetSchema.safeParse(25)).toEqual({ success: true, data: 25 });
    expect(ReviewOffsetSchema.safeParse(9007199254740991)).toEqual({ success: true, data: 9007199254740991 });
    expect(ReviewOffsetSchema.safeParse('0')).toEqual({ success: true, data: 0 });
    expect(ReviewOffsetSchema.safeParse('25')).toEqual({ success: true, data: 25 });
    expect(ReviewOffsetSchema.safeParse('9007199254740991')).toEqual({ success: true, data: 9007199254740991 });
  });

  it('CON-ACC-02 accepts -0 as a number and parses it to +0 (documented choice)', () => {
    const result = ReviewOffsetSchema.safeParse(-0);
    expect(result.success).toBe(true);
    expect(Object.is(result.success && result.data, 0)).toBe(true);
  });

  it.each([
      ['empty string', ''],
      ['null', null],
      ['true', true],
      ['false', false],
      ['empty array', []],
      ['array holding "5"', ['5']],
      ['empty object', {}],
      ['leading space', ' 5'],
      ['trailing space', '5 '],
      ['plus sign', '+5'],
      ['negative string', '-1'],
      ['negative zero string', '-0'],
      ['leading zero', '05'],
      ['hex string', '0x10'],
      ['exponent string', '1e3'],
      ['decimal string', '1.5'],
      ['letters', 'abc'],
      ['NaN string', 'NaN'],
      ['Infinity string', 'Infinity'],
      ['NaN number', Number.NaN],
      ['Infinity number', Number.POSITIVE_INFINITY],
      ['negative number', -1],
      ['fractional number', 1.5],
      ['unsafe number', 9007199254740992],
      ['unsafe digit string', '9007199254740992'],
      ['unsafe digit string above 2^53', '9007199254740993'],
  ])('CON-ACC-02 refuses offset: %s', (_label, value) => {
    expect(ReviewOffsetSchema.safeParse(value).success).toBe(false);
  });
});

describe('CON-ACC-03 endpoint paths, target pattern, and body limit', () => {
  it('uses /api/auth as the base path', () => {
    expect(AUTH_BASE_PATH).toBe('/api/auth');
  });

  it('lists the five sub-paths from 09', () => {
    expect(AUTH_PATHS.session).toBe('/session');
    expect(AUTH_PATHS.requestAccess).toBe('/request-access');
    expect(AUTH_PATHS.socketTicket).toBe('/socket-ticket');
    expect(AUTH_PATHS.requests).toBe('/requests');
    expect(AUTH_PATHS.decide).toBe('/requests/:userId');
  });

  it('accepts user_abc123 and user_ followed by 100 characters', () => {
    expect(TARGET_USER_ID_PATTERN.test('user_abc123')).toBe(true);
    expect(TARGET_USER_ID_PATTERN.test(`user_${'a'.repeat(100)}`)).toBe(true);
  });

  it('refuses user_ alone, user_ followed by 101 characters, usr_x, and user_a-b', () => {
    expect(TARGET_USER_ID_PATTERN.test('user_')).toBe(false);
    expect(TARGET_USER_ID_PATTERN.test(`user_${'a'.repeat(101)}`)).toBe(false);
    expect(TARGET_USER_ID_PATTERN.test('usr_x')).toBe(false);
    expect(TARGET_USER_ID_PATTERN.test('user_a-b')).toBe(false);
  });

  it('sets the JSON body limit to 2048 bytes', () => {
    expect(AUTH_BODY_LIMIT_BYTES).toBe(2048);
  });
});

describe('CON-ACC-04 ticket format and subprotocol helpers', () => {
  it('accepts a 43-character base64url ticket and refuses 42 or 44 characters and +, /, =', () => {
    expect(TICKET_PATTERN.test(VALID_TICKET)).toBe(true);
    expect(TICKET_PATTERN.test('A'.repeat(42))).toBe(false);
    expect(TICKET_PATTERN.test('A'.repeat(44))).toBe(false);
    expect(TICKET_PATTERN.test(`${'A'.repeat(42)}+`)).toBe(false);
    expect(TICKET_PATTERN.test(`${'A'.repeat(42)}/`)).toBe(false);
    expect(TICKET_PATTERN.test(`${'A'.repeat(42)}=`)).toBe(false);
  });

  it('uses 20,000 ms as the ticket lifetime, aah-game, and the ticket. prefix', () => {
    expect(TICKET_TTL_MS).toBe(20_000);
    expect(GAME_SUBPROTOCOL).toBe('aah-game');
    expect(TICKET_SUBPROTOCOL_PREFIX).toBe('ticket.');
  });

  it('builds the client list as aah-game then ticket.<ticket>', () => {
    expect(ticketSubprotocols(VALID_TICKET)).toEqual(['aah-game', `ticket.${VALID_TICKET}`]);
  });

  it('reads the ticket back from a well-formed list', () => {
    expect(readTicketSubprotocol(['aah-game', `ticket.${VALID_TICKET}`])).toBe(VALID_TICKET);
    expect(readTicketSubprotocol([`ticket.${VALID_TICKET}`, 'aah-game'])).toBe(VALID_TICKET);
  });

  it('returns null for a list without aah-game', () => {
    expect(readTicketSubprotocol([`ticket.${VALID_TICKET}`])).toBeNull();
  });

  it('returns null for a list without a ticket entry', () => {
    expect(readTicketSubprotocol(['aah-game'])).toBeNull();
  });

  it('returns null for a list with two ticket entries', () => {
    expect(readTicketSubprotocol(['aah-game', `ticket.${VALID_TICKET}`, `ticket.${OTHER_TICKET}`])).toBeNull();
  });

  it('returns null for a malformed ticket entry', () => {
    expect(readTicketSubprotocol(['aah-game', `ticket.${'A'.repeat(42)}`])).toBeNull();
    expect(readTicketSubprotocol(['aah-game', `ticket.${VALID_TICKET}+`])).toBeNull();
  });

  it('returns null for an empty list', () => {
    expect(readTicketSubprotocol([])).toBeNull();
  });

  it('accepts a list that carries an unrelated extra subprotocol', () => {
    expect(readTicketSubprotocol(['aah-game', `ticket.${VALID_TICKET}`, 'other'])).toBe(VALID_TICKET);
  });

  it('refuses to build a list for a malformed ticket', () => {
    expect(() => ticketSubprotocols('short')).toThrow();
    expect(() => ticketSubprotocols(`${'A'.repeat(43)}=`)).toThrow();
  });

  it('never echoes the ticket in the error from ticketSubprotocols', () => {
    const secret = `${'Q'.repeat(42)}!`;
    let message = '';
    try {
      ticketSubprotocols(secret);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).not.toBe('');
    expect(message).not.toContain(secret);
    expect(message).not.toContain('Q'.repeat(42));
  });
});

describe('CON-ACC-05 close codes, frame limit, and intervals', () => {
  it('maps the seven close codes to the 09 literals', () => {
    expect(CLOSE_CODES).toEqual({
      sessionReplaced: 4001,
      authRequired: 4003,
      policy: 1008,
      tooLarge: 1009,
      restart: 1012,
      tryAgainLater: 1013,
      abnormal: 1006,
    });
  });

  it('gives each close code the client response named in 09', () => {
    expect(CLOSE_CODE_POLICY[4001]?.client).toBe('stop');
    expect(CLOSE_CODE_POLICY[4003]?.client).toBe('reauthorize');
    expect(CLOSE_CODE_POLICY[1008]?.client).toBe('surface');
    expect(CLOSE_CODE_POLICY[1009]?.client).toBe('drop-frame');
    expect(CLOSE_CODE_POLICY[1012]?.client).toBe('reclaim');
    expect(CLOSE_CODE_POLICY[1013]?.client).toBe('backoff');
    expect(CLOSE_CODE_POLICY[1006]?.client).toBe('backoff');
  });

  it('gives every policy entry a non-empty meaning and no unknown close code', () => {
    for (const code of [4001, 4003, 1008, 1009, 1012, 1013, 1006]) {
      expect(CLOSE_CODE_POLICY[code]?.meaning.length).toBeGreaterThan(0);
    }
    expect(CLOSE_CODE_POLICY[1000]).toBeUndefined();
  });

  it('sets the frame limit to 16,384 bytes', () => {
    expect(MAX_FRAME_BYTES).toBe(16_384);
  });

  it('sets the protocol heartbeat to 30,000 ms and the game ping to 20,000 ms', () => {
    expect(HEARTBEAT_INTERVAL_MS).toBe(30_000);
    expect(GAME_PING_INTERVAL_MS).toBe(20_000);
  });

  it('freezes CLOSE_CODES, CLOSE_CODE_POLICY, AUTH_PATHS, and the access enumerations', () => {
    expect(Object.isFrozen(CLOSE_CODES)).toBe(true);
    expect(Object.isFrozen(CLOSE_CODE_POLICY)).toBe(true);
    expect(Object.isFrozen(AUTH_PATHS)).toBe(true);
    expect(Object.isFrozen(ACCESS_STATUSES)).toBe(true);
    expect(Object.isFrozen(ACCESS_DECISIONS)).toBe(true);
  });

  it('throws when a caller mutates a frozen close code or policy entry', () => {
    expect(() => {
      (CLOSE_CODES as { authRequired: number }).authRequired = 1;
    }).toThrow(TypeError);
    expect(() => {
      (CLOSE_CODE_POLICY[4001] as { client: string }).client = 'backoff';
    }).toThrow(TypeError);
  });
});

describe('CON-ACC-06 Principal and export surface', () => {
  it('declares Principal with exactly two readonly string fields', () => {
    expectTypeOf<Principal>().toEqualTypeOf<{ readonly userId: string; readonly sessionId: string }>();
  });

  it('types AccountAccess, AccessRequest, and AccessDecision from the schemas', () => {
    expectTypeOf<AccountAccess['status']>().toEqualTypeOf<'approved' | 'pending' | 'denied' | 'unverified'>();
    expectTypeOf<AccessRequest['status']>().toEqualTypeOf<'pending' | 'approved' | 'denied'>();
    expectTypeOf<AccessDecision>().toEqualTypeOf<'approved' | 'denied'>();
  });

  it('exports exactly the expected runtime names, so a new creator or verifier fails this test', async () => {
    const access = await import('../../src/shared/access.js');
    const names = Object.keys(access).sort();
    expect(access.ROOM_LEAVE_REASON).toBe('Leaving room');
    expect(access.PLANNED_REFRESH_REASON).toBe('Refreshing game connection.');
    expect(names).toStrictEqual(
      [
        'ACCESS_DECISIONS',
        'ACCESS_REQUEST_STATUSES',
        'ACCESS_STATUSES',
        'AUTH_BASE_PATH',
        'AUTH_BODY_LIMIT_BYTES',
        'AUTH_PATHS',
        'AccessRequestSchema',
        'AccountAccessSchema',
        'CLOSE_CODES',
        'CLOSE_CODE_POLICY',
        'DecisionBodySchema',
        'GAME_PING_INTERVAL_MS',
        'GAME_SUBPROTOCOL',
        'HEARTBEAT_INTERVAL_MS',
        'MAX_FRAME_BYTES',
        'OkResponseSchema',
        'PLANNED_REFRESH_REASON',
        'ROOM_LEAVE_REASON',
        'RequestsPageSchema',
        'ReviewOffsetSchema',
        'TARGET_USER_ID_PATTERN',
        'TICKET_PATTERN',
        'TICKET_SUBPROTOCOL_PREFIX',
        'TICKET_TTL_MS',
        'TicketResponseSchema',
        'readTicketSubprotocol',
        'ticketSubprotocols',
      ].sort(),
    );
  });
});
