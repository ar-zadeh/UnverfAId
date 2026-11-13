import { describe, expect, it } from 'vitest';
import { TICKET_PATTERN, TICKET_TTL_MS } from '../../src/shared/access.js';
import { MAX_LIVE_TICKETS, TicketStore, TicketStoreFullError } from '../../src/server/socket-tickets.js';
import { principalFor } from '../helpers/identity.js';

const ORIGIN = 'http://localhost:5173';

function store(start = 1_000_000) {
  let now = start;
  const tickets = new TicketStore({ now: () => now });
  return {
    tickets,
    advance(ms: number) {
      now += ms;
    },
  };
}

describe('socket tickets', () => {
  it('issues 43-character base64url tickets bound to user, session, and origin', () => {
    const { tickets } = store();
    const ticket = tickets.issue(principalFor('alice'), ORIGIN);
    expect(ticket).toMatch(TICKET_PATTERN);
    expect(tickets.consume(ticket, ORIGIN)).toEqual({
      ok: true,
      principal: principalFor('alice'),
      origin: ORIGIN,
    });
  });

  it('issues a different ticket every time', () => {
    const { tickets } = store();
    const seen = new Set(Array.from({ length: 50 }, () => tickets.issue(principalFor('alice'), ORIGIN)));
    expect(seen.size).toBe(50);
  });

  it('consumes a ticket once', () => {
    const { tickets } = store();
    const ticket = tickets.issue(principalFor('alice'), ORIGIN);
    expect(tickets.consume(ticket, ORIGIN).ok).toBe(true);
    expect(tickets.consume(ticket, ORIGIN)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('consumes a ticket even when the origin does not match, so the same ticket cannot be retried', () => {
    const { tickets } = store();
    const ticket = tickets.issue(principalFor('alice'), ORIGIN);
    expect(tickets.consume(ticket, 'https://evil.example')).toEqual({ ok: false, reason: 'origin' });
    expect(tickets.consume(ticket, ORIGIN)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('expires a ticket 20 seconds after issue, and not before', () => {
    const { tickets, advance } = store();
    const early = tickets.issue(principalFor('alice'), ORIGIN);
    advance(TICKET_TTL_MS - 1);
    expect(tickets.consume(early, ORIGIN).ok).toBe(true);

    const late = tickets.issue(principalFor('alice'), ORIGIN);
    advance(TICKET_TTL_MS);
    expect(tickets.consume(late, ORIGIN)).toEqual({ ok: false, reason: 'expired' });
  });

  it('rejects malformed and unknown tickets without a lookup result', () => {
    const { tickets } = store();
    expect(tickets.consume('short', ORIGIN)).toEqual({ ok: false, reason: 'invalid' });
    expect(tickets.consume('A'.repeat(43), ORIGIN)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('caps live tickets at 1,024 and purges expired ones to make room', () => {
    const { tickets, advance } = store();
    for (let i = 0; i < MAX_LIVE_TICKETS; i += 1) {
      tickets.issue(principalFor('alice'), ORIGIN);
    }
    expect(() => tickets.issue(principalFor('alice'), ORIGIN)).toThrow(TicketStoreFullError);
    expect(tickets.size()).toBe(MAX_LIVE_TICKETS);

    advance(TICKET_TTL_MS);
    expect(() => tickets.issue(principalFor('alice'), ORIGIN)).not.toThrow();
    expect(tickets.size()).toBe(1);
  });
});
