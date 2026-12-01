// Access_Module: account, owner-review, WebSocket admission, liveness, and close-code
// contracts shared by server and client. Source of truth: build/09-accounts-hosting-and-deployment.md
// sections "Accounts and owner approval", "Connection tickets and WebSocket admission",
// "Liveness and close codes", and the constants in "Capacity and admission" (none of the
// capacity limits are defined here; they are not part of this module).
// This module imports only zod and ./protocol.js, reads no environment, holds no mutable
// state, and creates no identity: it issues no ticket, verifies no session, decides no
// approval, and constructs no Principal. Exported objects are frozen.

import { z } from 'zod';
import { SESSION_REPLACED_CLOSE_CODE } from './protocol.js';

// ---------------------------------------------------------------------------
// Account access enumerations and schemas (CON-ACC-01, CON-ACC-02)
// ---------------------------------------------------------------------------

/** Account states from 09 "Accounts and owner approval": `status` of AccountAccess. */
export const ACCESS_STATUSES = Object.freeze(['approved', 'pending', 'denied', 'unverified'] as const);
export type AccessStatus = (typeof ACCESS_STATUSES)[number];

/**
 * Decisions an owner may send. 09 names the body `{ decision: 'approved' | 'denied' }`.
 */
export const ACCESS_DECISIONS = Object.freeze(['approved', 'denied'] as const);
export type AccessDecision = (typeof ACCESS_DECISIONS)[number];

/**
 * Status stored on each AccessRequest. 09 gives no explicit list for this field. It is
 * inferred from "Approval persistence": the saved status is `pending` on a first request,
 * and owner decisions set `approved` or `denied`. `unverified` is never saved, so it is
 * excluded here.
 */
export const ACCESS_REQUEST_STATUSES = Object.freeze(['pending', 'approved', 'denied'] as const);
export type AccessRequestStatus = (typeof ACCESS_REQUEST_STATUSES)[number];

/** Upper bound for review offsets: the largest safe integer. */
const MAX_SAFE_OFFSET = Number.MAX_SAFE_INTEGER;

/** Canonical decimal digits for a query-string offset: no sign, spaces, or leading zeros. */
const CANONICAL_DIGITS_RE = /^(0|[1-9][0-9]*)$/;

/** Target user ID pattern from 09 ("The proposed target ID pattern is ..."). */
const TARGET_USER_ID_RE = /^user_[A-Za-z0-9_]{1,100}$/;

/** `GET /api/auth/session` result, 09 "Endpoints and errors". */
export const AccountAccessSchema = z.strictObject({
  userId: z.string().regex(TARGET_USER_ID_RE),
  sessionId: z.string().min(1),
  email: z.string().min(1).nullable(),
  status: z.enum(ACCESS_STATUSES),
  isOwner: z.boolean(),
  requested: z.boolean(),
  notified: z.boolean(),
});
export type AccountAccess = z.infer<typeof AccountAccessSchema>;

/**
 * One owner review entry, 09: `userId`, `name`, `email`, `status`, and the first
 * request's ISO `requestedAt` timestamp.
 */
export const AccessRequestSchema = z.strictObject({
  userId: z.string().regex(TARGET_USER_ID_RE),
  name: z.string(),
  email: z.string().min(1),
  status: z.enum(ACCESS_REQUEST_STATUSES),
  requestedAt: z.iso.datetime(),
});
export type AccessRequest = z.infer<typeof AccessRequestSchema>;

/** Body of `POST /api/auth/requests/:userId`. No other key is accepted. */
export const DecisionBodySchema = z.strictObject({
  decision: z.enum(ACCESS_DECISIONS),
});
export type DecisionBody = z.infer<typeof DecisionBodySchema>;

/**
 * Review-list offset from 09: a nonnegative safe integer that defaults to 0.
 * Accepted inputs:
 * - `undefined` (absent), which parses to 0;
 * - a number that is a safe integer and `>= 0`. `-0` is accepted and parses to `0`;
 * - a string matching `^(0|[1-9][0-9]*)$` whose value is a safe integer, such as '25'.
 * Every other input is refused, including '', null, booleans, arrays, signed or spaced
 * strings, leading zeros, hex, exponent forms, and unsafe integers. `z.coerce` is not
 * used because `Number()` turns those inputs into numbers.
 */
const OffsetNumberSchema = z
  .number()
  .refine((n) => Number.isSafeInteger(n) && n >= 0)
  .transform((n) => (n === 0 ? 0 : n));

const OffsetDigitsSchema = z
  .string()
  .regex(CANONICAL_DIGITS_RE)
  .transform((s, ctx) => {
    const n = Number(s);
    if (!Number.isSafeInteger(n)) {
      ctx.addIssue({ code: 'custom', message: 'Offset exceeds the safe integer range.' });
      return z.NEVER;
    }
    return n;
  });

export const ReviewOffsetSchema = z.union([OffsetNumberSchema, OffsetDigitsSchema]).default(0);

/** `POST /api/auth/socket-ticket` result: `{ ticket: string }`. */
export const TicketResponseSchema = z.strictObject({
  ticket: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
export type TicketResponse = z.infer<typeof TicketResponseSchema>;

/** `GET /api/auth/requests?offset=n` result: `{ requests, nextOffset: number | null }`. */
export const RequestsPageSchema = z.strictObject({
  requests: z.array(AccessRequestSchema),
  nextOffset: z.number().int().min(0).max(MAX_SAFE_OFFSET).nullable(),
});
export type RequestsPage = z.infer<typeof RequestsPageSchema>;

/** Result of a committed decision: `{ ok: true }`. */
export const OkResponseSchema = z.strictObject({
  ok: z.literal(true),
});
export type OkResponse = z.infer<typeof OkResponseSchema>;

// ---------------------------------------------------------------------------
// Endpoints, patterns, and limits (CON-ACC-03)
// ---------------------------------------------------------------------------

/** Base path where the account router is mounted in every deployment (09). */
export const AUTH_BASE_PATH = '/api/auth';

/**
 * Sub-paths under AUTH_BASE_PATH. Each value is relative to the base. `decide` keeps the
 * `:userId` placeholder as written in 09. Callers substitute a validated target user ID.
 */
export const AUTH_PATHS = Object.freeze({
  session: '/session',
  requestAccess: '/request-access',
  socketTicket: '/socket-ticket',
  requests: '/requests',
  decide: '/requests/:userId',
} as const);

/** Target user ID accepted in `/requests/:userId` (09, proposed pattern). */
export const TARGET_USER_ID_PATTERN = TARGET_USER_ID_RE;

/** Maximum JSON body size for account endpoints: 2 KiB (09). */
export const AUTH_BODY_LIMIT_BYTES = 2048;

// ---------------------------------------------------------------------------
// Connection tickets and WebSocket subprotocols (CON-ACC-04)
// ---------------------------------------------------------------------------

/** Ticket format: 32 random bytes in base64url, 43 characters (09). */
export const TICKET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** Ticket lifetime after issue: 20,000 ms (09). */
export const TICKET_TTL_MS = 20_000;

/** The only subprotocol the server negotiates (09). */
export const GAME_SUBPROTOCOL = 'aah-game';

/** Prefix of the subprotocol entry that carries a ticket (09). */
export const TICKET_SUBPROTOCOL_PREFIX = 'ticket.';

/**
 * Builds the client's subprotocol list `['aah-game', 'ticket.<ticket>']`.
 * Throws a generic error for a malformed ticket. The message never contains the ticket.
 */
export function ticketSubprotocols(ticket: string): [string, string] {
  if (!TICKET_PATTERN.test(ticket)) {
    throw new Error('Invalid ticket format.');
  }
  return [GAME_SUBPROTOCOL, `${TICKET_SUBPROTOCOL_PREFIX}${ticket}`];
}

/**
 * Reads the ticket from an offered subprotocol list. Returns the ticket string only when
 * the list contains exactly one `aah-game` entry and exactly one `ticket.` entry whose
 * remainder is a well-formed ticket. Any other list returns `null`.
 */
export function readTicketSubprotocol(offered: readonly string[]): string | null {
  let gameCount = 0;
  const ticketEntries: string[] = [];
  for (const entry of offered) {
    if (entry === GAME_SUBPROTOCOL) {
      gameCount += 1;
    } else if (entry.startsWith(TICKET_SUBPROTOCOL_PREFIX)) {
      ticketEntries.push(entry);
    }
  }
  if (gameCount !== 1 || ticketEntries.length !== 1) {
    return null;
  }
  const ticket = ticketEntries[0].slice(TICKET_SUBPROTOCOL_PREFIX.length);
  return TICKET_PATTERN.test(ticket) ? ticket : null;
}

// ---------------------------------------------------------------------------
// Frame, heartbeat, and close codes (CON-ACC-05)
// ---------------------------------------------------------------------------

/** Maximum incoming WebSocket frame size: 16,384 bytes (09). */
export const MAX_FRAME_BYTES = 16_384;

/** Protocol heartbeat ping interval (09 "Liveness and close codes"). */
export const HEARTBEAT_INTERVAL_MS = 30_000;

/** Browser game ping interval (09 "Liveness and close codes"). */
export const GAME_PING_INTERVAL_MS = 20_000;

/** Normal WebSocket close reason used only for a deliberate room leave, not transport recovery. */
export const ROOM_LEAVE_REASON = 'Leaving room';

/**
 * Close reason of a relay gateway's planned connection refresh, sent with code 1012 before the hosting
 * platform's connection limit (build/09 "Optional distributed gateway and worker"). The browser reconnects
 * at once and quietly; the worker keeps the seat bound until the reclaim. Any other 1012 is a restart.
 */
export const PLANNED_REFRESH_REASON = 'Refreshing game connection.';

/** Close codes from the 09 "Liveness and close codes" table. */
export const CLOSE_CODES = Object.freeze({
  sessionReplaced: SESSION_REPLACED_CLOSE_CODE,
  authRequired: 4003,
  policy: 1008,
  tooLarge: 1009,
  restart: 1012,
  tryAgainLater: 1013,
  abnormal: 1006,
} as const);

/** Required client response for a close code, as named in the 09 table. */
export type ClosePolicyClient = 'stop' | 'reauthorize' | 'surface' | 'drop-frame' | 'reclaim' | 'backoff';

export interface ClosePolicy {
  readonly meaning: string;
  readonly client: ClosePolicyClient;
}

/**
 * Meaning and client response per close code, copied from the 09 table:
 * - 4001 "Stop automatic retries; permit deliberate takeover" → stop.
 * - 4003 "Stop game retries; refresh account status first" → reauthorize.
 * - 1008 "Surface the failure; do not replay rejected actions" → surface.
 * - 1009 "Never resend the invalid frame" → drop-frame.
 * - 1012 "Reauthorize and reclaim if the room still exists" → reclaim.
 * - 1013 "Back off before retrying" → backoff.
 * - 1006 "Back off and reauthorize". The policy field takes one value, so `backoff` is used
 *   and the reauthorize step is part of the same retry path. Recorded as a note in the report.
 */
export const CLOSE_CODE_POLICY: Readonly<Record<number, ClosePolicy>> = Object.freeze({
  [CLOSE_CODES.sessionReplaced]: Object.freeze({
    meaning: 'Another tab owns this seat.',
    client: 'stop',
  }),
  [CLOSE_CODES.authRequired]: Object.freeze({
    meaning: 'Sign-in or approval required.',
    client: 'reauthorize',
  }),
  [CLOSE_CODES.policy]: Object.freeze({
    meaning: 'Excessive or invalid queued relay actions.',
    client: 'surface',
  }),
  [CLOSE_CODES.tooLarge]: Object.freeze({
    meaning: 'Frame too large.',
    client: 'drop-frame',
  }),
  [CLOSE_CODES.restart]: Object.freeze({
    meaning: 'Planned refresh or server restart.',
    client: 'reclaim',
  }),
  [CLOSE_CODES.tryAgainLater]: Object.freeze({
    meaning: 'Temporary pressure or service unavailable.',
    client: 'backoff',
  }),
  [CLOSE_CODES.abnormal]: Object.freeze({
    meaning: 'Unexpected transport loss.',
    client: 'backoff',
  }),
});

// ---------------------------------------------------------------------------
// Socket principal (CON-ACC-06)
// ---------------------------------------------------------------------------

/**
 * Identity attached to an admitted socket. This module only declares the type. Nothing
 * here constructs a Principal; the server admission path does that after verification.
 */
export interface Principal {
  readonly userId: string;
  readonly sessionId: string;
}
