// Relay envelopes and limits (build/09 "Optional distributed gateway and worker").
// Gateways own browser sockets and send commands to the one worker through a Redis list; the worker
// owns rooms and answers each gateway on its own Redis channel. Every key lives under a versioned
// prefix (`aah:v2:`, an internal id that keeps the old letters, decision D-20). Both directions are
// validated with strict schemas: unknown keys fail, and a command for another worker epoch, or one
// that is too old or from too far in the future, is dropped by the worker.
//
// Why v2: the production Redis database still holds an older, incompatible relay deployment under
// `aah:v1:` (its own worker lease and a different command format). Bump the version whenever the
// envelopes change incompatibly, so two deployments never share a lease, a command list, or tickets,
// even while both run during a switchover.

import { z } from 'zod';
import { CLOSE_CODES, MAX_FRAME_BYTES, PLANNED_REFRESH_REASON } from '../shared/access.js';

export const RELAY_PREFIX = 'aah:v2:';

export interface RelayKeys {
  /** The ordered command list the worker reads. */
  readonly commands: string;
  /** The worker lease, holding the owning worker's epoch. */
  readonly worker: string;
  /** The event channel of one gateway instance. */
  gateway(id: string): string;
  /** One socket ticket. */
  ticket(ticket: string): string;
  /** A shared lock, such as the per-user access-request lock. */
  lock(name: string): string;
}

export function relayKeys(prefix: string = RELAY_PREFIX): RelayKeys {
  return {
    commands: `${prefix}commands`,
    worker: `${prefix}worker`,
    gateway: (id) => `${prefix}gateway:${id}`,
    ticket: (ticket) => `${prefix}ticket:${ticket}`,
    lock: (name) => `${prefix}lock:${name}`,
  };
}

export interface RelayLimits {
  /** Worker lease lifetime. */
  readonly leaseTtlMs: number;
  /** Worker lease renewal interval. */
  readonly leaseRenewMs: number;
  /** Interval between attempts to take a lease that another worker holds. */
  readonly leaseRetryMs: number;
  /** Commands the list may hold; a push beyond this is refused. */
  readonly maxQueuedCommands: number;
  /** The command list expires this long after the last push. */
  readonly commandsExpirySeconds: number;
  /** BLPOP timeout. */
  readonly popTimeoutSeconds: number;
  /** A command older than this is dropped. */
  readonly maxCommandAgeMs: number;
  /** A command stamped further in the future than this is dropped. */
  readonly maxCommandLeadMs: number;
  /** Gateway pulse interval. */
  readonly pulseMs: number;
  /** The worker closes a relayed connection it has not heard from for this long. */
  readonly connectionExpiryMs: number;
  /** How often the worker looks for expired connections. */
  readonly expirySweepMs: number;
  /** Unsent frames per browser socket before it is closed with 1008. */
  readonly maxPendingFrames: number;
  /** Output buffered for one browser socket before it is closed with 1013. */
  readonly maxBufferedBytes: number;
  /** A gateway socket is closed with 1012 this long after it opened, before the function limit. */
  readonly refreshMs: number;
  /** How often a gateway compares its sockets' epoch with the lease. */
  readonly leaseCheckMs: number;
  /** A socket the worker has not confirmed within this time is closed with 1013. */
  readonly readyTimeoutMs: number;
  /**
   * After a planned refresh the worker keeps the old relayed socket bound for this long, so the seat
   * stays connected (no lobby flicker, no lost Audience, no Mastermind handover) until the browser
   * reclaims it from its new socket.
   */
  readonly refreshHoldMs: number;
}

export const RELAY_LIMITS: RelayLimits = Object.freeze({
  leaseTtlMs: 30_000,
  leaseRenewMs: 10_000,
  leaseRetryMs: 1_000,
  maxQueuedCommands: 2_000,
  commandsExpirySeconds: 120,
  popTimeoutSeconds: 30,
  maxCommandAgeMs: 15_000,
  maxCommandLeadMs: 5_000,
  pulseMs: 20_000,
  connectionExpiryMs: 55_000,
  expirySweepMs: 5_000,
  maxPendingFrames: 64,
  maxBufferedBytes: 1024 * 1024,
  // 270 s under the verified 300 s maxDuration of api/server.ts (vercel.json).
  refreshMs: 270_000,
  leaseCheckMs: 5_000,
  readyTimeoutMs: 10_000,
  refreshHoldMs: 10_000,
});

export interface RelayClose {
  readonly code: number;
  readonly reason: string;
}

/** Close codes and reasons the relay sends to browsers. The client retries on 1012 and 1013. */
export const RELAY_CLOSE = Object.freeze({
  /** The worker epoch changed or the worker stopped: rooms are gone, so the client returns to the menu. */
  restarted: Object.freeze({ code: 1012, reason: 'The game server restarted. Reconnecting.' }),
  /**
   * Planned refresh before the function's maximum duration. Seats are kept for the reclaim, and the
   * browser recognises the reason (shared with the client) and reconnects without an outage notice.
   */
  refresh: Object.freeze({ code: CLOSE_CODES.restart, reason: PLANNED_REFRESH_REASON }),
  unavailable: Object.freeze({ code: 1013, reason: 'The game server is temporarily unavailable. Reconnecting.' }),
  busy: Object.freeze({ code: 1013, reason: 'The game server is busy. Reconnecting.' }),
  slow: Object.freeze({ code: 1013, reason: 'Connection is too slow.' }),
  timedOut: Object.freeze({ code: 1013, reason: 'The game connection timed out. Reconnecting.' }),
  tooManyPending: Object.freeze({ code: 1008, reason: 'Too many pending actions.' }),
} satisfies Record<string, RelayClose>);

/** Gateway, connection, and epoch ids: UUIDs or other short url-safe ids. */
const IdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const AtSchema = z.number().int().nonnegative();
const CodeSchema = z.number().int().min(1000).max(4999);
/** A WebSocket close reason is at most 123 bytes. */
const ReasonSchema = z.string().max(123);

const PrincipalSchema = z.strictObject({
  userId: z.string().min(1).max(256),
  sessionId: z.string().min(1).max(256),
});

const base = { gateway: IdSchema, epoch: IdSchema, at: AtSchema };

export const RelayCommandSchema = z.discriminatedUnion('kind', [
  z.strictObject({ ...base, connection: IdSchema, kind: z.literal('connect'), principal: PrincipalSchema, ip: z.string().min(1).max(64) }),
  z.strictObject({
    ...base,
    connection: IdSchema,
    kind: z.literal('message'),
    data: z.string().max(MAX_FRAME_BYTES),
    binary: z.literal(true).optional(),
  }),
  z.strictObject({ ...base, connection: IdSchema, kind: z.literal('disconnect'), code: CodeSchema, reason: ReasonSchema }),
  z.strictObject({ ...base, connection: z.literal(''), kind: z.literal('pulse'), connections: z.array(IdSchema).max(10_000) }),
  z.strictObject({ ...base, connection: z.literal(''), kind: z.literal('revoke'), userId: z.string().min(1).max(256) }),
]);
export type RelayCommand = z.infer<typeof RelayCommandSchema>;

/** A command without its envelope stamp, as a gateway builds it. */
export type RelayCommandBody =
  | { kind: 'connect'; principal: { userId: string; sessionId: string }; ip: string }
  | { kind: 'message'; data: string; binary?: true }
  | { kind: 'disconnect'; code: number; reason: string };

export const RelayEventSchema = z.discriminatedUnion('kind', [
  z.strictObject({ connection: IdSchema, kind: z.literal('ready') }),
  z.strictObject({ connection: IdSchema, kind: z.literal('message'), data: z.string() }),
  z.strictObject({ connection: IdSchema, kind: z.literal('close'), code: CodeSchema, reason: ReasonSchema }),
]);
export type RelayEvent = z.infer<typeof RelayEventSchema>;

function parseWith<T>(schema: z.ZodType<T>, raw: string): T | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** A validated command, or null for anything malformed. */
export function parseCommand(raw: string): RelayCommand | null {
  return parseWith(RelayCommandSchema, raw);
}

/** A validated event, or null for anything malformed. */
export function parseEvent(raw: string): RelayEvent | null {
  return parseWith(RelayEventSchema, raw);
}

/** Cuts a close reason to the 123 bytes a close frame allows. */
export function clipReason(reason: string): string {
  if (Buffer.byteLength(reason, 'utf8') <= 123) {
    return reason;
  }
  let clipped = reason;
  while (Buffer.byteLength(clipped, 'utf8') > 123) {
    clipped = clipped.slice(0, -1);
  }
  return clipped;
}
