// Single-use WebSocket connection tickets (build/09 "Connection tickets and WebSocket admission").
// A ticket is 32 random bytes in base64url, bound to user, session, and the exact issuing origin,
// valid for 20 seconds, and consumed once, including when the origin check fails. Live entries are
// capped at 1,024 and expired entries are purged. Tickets live in memory in the single-process
// deployment. A shared store for relay hosting belongs to 07-hosting.

import { randomBytes } from 'node:crypto';
import { TICKET_PATTERN, TICKET_TTL_MS, type Principal } from '../shared/access.js';

export const MAX_LIVE_TICKETS = 1024;

/** The store holds the maximum number of live tickets. */
export class TicketStoreFullError extends Error {
  constructor() {
    super('The ticket store is full.');
    this.name = 'TicketStoreFullError';
  }
}

export type ConsumeResult =
  | { ok: true; principal: Principal; origin: string }
  | { ok: false; reason: 'invalid' | 'expired' | 'origin' };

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

export class TicketStore {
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
