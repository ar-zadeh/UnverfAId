// Single-use WebSocket connection tickets (build/09 "Connection tickets and WebSocket admission").
// A ticket is 32 random bytes in base64url, bound to user, session, and the exact issuing origin,
// valid for 20 seconds, and consumed once, including when the origin check fails. Live entries are
// capped at 1,024 and expired entries are purged. Tickets live in memory in the single-process
// deployment (TicketStore). Relay hosting keeps them in Redis (RedisTicketStore), because the ticket
// request and the WebSocket upgrade may reach different gateway instances.

import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { TICKET_PATTERN, TICKET_TTL_MS, type Principal } from '../shared/access.js';

export const MAX_LIVE_TICKETS = 1024;

/** The store holds the maximum number of live tickets. */
export class TicketStoreFullError extends Error {
  constructor() {
    super('The ticket store is full.');
    this.name = 'TicketStoreFullError';
  }
}

/** The shared ticket storage did not answer. The message never names the storage address. */
export class TicketStoreUnavailableError extends Error {
  constructor() {
    super('The ticket store is unavailable.');
    this.name = 'TicketStoreUnavailableError';
  }
}

export type ConsumeResult =
  | { ok: true; principal: Principal; origin: string }
  | { ok: false; reason: 'invalid' | 'expired' | 'origin' | 'unavailable' };

/** Where tickets are kept. The in-memory store answers at once; the Redis store answers a promise. */
export interface SocketTicketStore {
  /** Issues a ticket for a principal and the exact origin of the requesting page. */
  issue(principal: Principal, origin: string): string | Promise<string>;
  /** Removes the ticket in every case. The principal is returned only for a live ticket and a matching origin. */
  consume(ticket: string, origin: string): ConsumeResult | Promise<ConsumeResult>;
}

interface TicketRecord {
  readonly userId: string;
  readonly sessionId: string;
  readonly origin: string;
  readonly expiresAt: number;
}

export interface TicketStoreOptions {
  now: () => number;
  /** Fills the 32 ticket bytes. Tests may inject a deterministic source. */
  randomBytes?: (size: number) => Buffer;
  maxLive?: number;
}

export class TicketStore implements SocketTicketStore {
  private readonly records = new Map<string, TicketRecord>();
  private readonly now: () => number;
  private readonly bytes: (size: number) => Buffer;
  private readonly maxLive: number;

  constructor(options: TicketStoreOptions) {
    this.now = options.now;
    this.bytes = options.randomBytes ?? randomBytes;
    this.maxLive = options.maxLive ?? MAX_LIVE_TICKETS;
  }

  /** Issues a ticket for a principal and the exact origin of the requesting page. */
  issue(principal: Principal, origin: string): string {
    this.purge();
    if (this.records.size >= this.maxLive) {
      throw new TicketStoreFullError();
    }
    let ticket = this.bytes(32).toString('base64url');
    // A source that repeats a value must not overwrite a live ticket.
    while (this.records.has(ticket)) {
      ticket = randomBytes(32).toString('base64url');
    }
    this.records.set(ticket, {
      userId: principal.userId,
      sessionId: principal.sessionId,
      origin,
      expiresAt: this.now() + TICKET_TTL_MS,
    });
    return ticket;
  }

  /** Removes the ticket in every case. The principal is returned only for a live ticket and a matching origin. */
  consume(ticket: string, origin: string): ConsumeResult {
    if (!TICKET_PATTERN.test(ticket)) {
      return { ok: false, reason: 'invalid' };
    }
    const record = this.records.get(ticket);
    this.records.delete(ticket);
    if (record === undefined || !isRecord(record)) {
      return { ok: false, reason: 'invalid' };
    }
    if (record.expiresAt <= this.now()) {
      return { ok: false, reason: 'expired' };
    }
    if (record.origin !== origin) {
      return { ok: false, reason: 'origin' };
    }
    return { ok: true, principal: { userId: record.userId, sessionId: record.sessionId }, origin: record.origin };
  }

  /** Number of stored tickets after purging expired ones. */
  size(): number {
    this.purge();
    return this.records.size;
  }

  private purge(): void {
    const now = this.now();
    for (const [ticket, record] of this.records) {
      if (record.expiresAt <= now) {
        this.records.delete(ticket);
      }
    }
  }
}

function isRecord(record: TicketRecord): boolean {
  return (
    typeof record.userId === 'string' &&
    record.userId !== '' &&
    typeof record.sessionId === 'string' &&
    record.sessionId !== '' &&
    typeof record.origin === 'string' &&
    Number.isFinite(record.expiresAt)
  );
}

// ---------------------------------------------------------------------------
// Shared tickets for relay hosting
// ---------------------------------------------------------------------------

/** The two atomic operations a shared ticket store needs. The relay store implements them on Redis. */
export interface TicketBackend {
  /** `SET key value EX ttl NX`: true when stored, false when the key already exists. */
  putTicket(ticket: string, record: string, ttlSeconds: number): Promise<boolean>;
  /** `GETDEL key`: the stored value, removed in the same step, or null. */
  takeTicket(ticket: string): Promise<string | null>;
}

const StoredTicketSchema = z.strictObject({
  userId: z.string().min(1).max(256),
  sessionId: z.string().min(1).max(256),
  origin: z.string().min(1).max(2048),
  expiresAt: z.number(),
});

const ISSUE_ATTEMPTS = 3;

export interface RedisTicketStoreOptions {
  backend: TicketBackend;
  now: () => number;
  /** Fills the 32 ticket bytes. Tests may inject a deterministic source. */
  randomBytes?: (size: number) => Buffer;
}

/**
 * Tickets in Redis: a random 32-byte base64url key whose JSON value holds the principal, the origin
 * and the expiry, written with `SET EX 20 NX` and consumed with `GETDEL`, so a ticket issued by one
 * gateway instance is spent exactly once by whichever instance receives the upgrade. Redis expires
 * the key; the stored expiry is checked again on use.
 */
export class RedisTicketStore implements SocketTicketStore {
  private readonly backend: TicketBackend;
  private readonly now: () => number;
  private readonly bytes: (size: number) => Buffer;

  constructor(options: RedisTicketStoreOptions) {
    this.backend = options.backend;
    this.now = options.now;
    this.bytes = options.randomBytes ?? randomBytes;
  }

  async issue(principal: Principal, origin: string): Promise<string> {
    const record = JSON.stringify({
      userId: principal.userId,
      sessionId: principal.sessionId,
      origin,
      expiresAt: this.now() + TICKET_TTL_MS,
    });
    for (let attempt = 0; attempt < ISSUE_ATTEMPTS; attempt += 1) {
      // A source that repeats a value must not overwrite a live ticket, so later attempts use fresh bytes.
      const ticket = (attempt === 0 ? this.bytes(32) : randomBytes(32)).toString('base64url');
      let stored: boolean;
      try {
        stored = await this.backend.putTicket(ticket, record, TICKET_TTL_MS / 1000);
      } catch {
        throw new TicketStoreUnavailableError();
      }
      if (stored) {
        return ticket;
      }
    }
    throw new TicketStoreFullError();
  }

  async consume(ticket: string, origin: string): Promise<ConsumeResult> {
    if (!TICKET_PATTERN.test(ticket)) {
      return { ok: false, reason: 'invalid' };
    }
    let raw: string | null;
    try {
      raw = await this.backend.takeTicket(ticket);
    } catch {
      return { ok: false, reason: 'unavailable' };
    }
    if (raw === null) {
      return { ok: false, reason: 'invalid' };
    }
    let parsed: z.infer<typeof StoredTicketSchema>;
    try {
      const result = StoredTicketSchema.safeParse(JSON.parse(raw));
      if (!result.success) {
        return { ok: false, reason: 'invalid' };
      }
      parsed = result.data;
    } catch {
      return { ok: false, reason: 'invalid' };
    }
    if (parsed.expiresAt <= this.now()) {
      return { ok: false, reason: 'expired' };
    }
    if (parsed.origin !== origin) {
      return { ok: false, reason: 'origin' };
    }
    return { ok: true, principal: { userId: parsed.userId, sessionId: parsed.sessionId }, origin: parsed.origin };
  }
}
