import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  GAME_SUBPROTOCOL,
  TICKET_SUBPROTOCOL_PREFIX,
  readTicketSubprotocol,
  ticketSubprotocols,
} from '../../src/shared/access.js';

// Base64url alphabet from build/09 ("32 random bytes encoded as base64url").
const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const ticketArb = fc
  .array(fc.constantFrom(...BASE64URL), { minLength: 43, maxLength: 43 })
  .map((chars) => chars.join(''));

// Malformed ticket candidates: wrong length, or one character outside the alphabet.
const badTicketArb = fc.oneof(
  fc.array(fc.constantFrom(...BASE64URL), { minLength: 0, maxLength: 42 }).map((c) => c.join('')),
  fc.array(fc.constantFrom(...BASE64URL), { minLength: 44, maxLength: 60 }).map((c) => c.join('')),
  fc
    .tuple(
      fc.array(fc.constantFrom(...BASE64URL), { minLength: 42, maxLength: 42 }),
      fc.constantFrom('+', '/', '=', ' ', '.'),
    )
    .map(([c, extra]) => `${c.join('')}${extra}`),
);

const SEED = 20_250_301;

describe('Property 17: ticket subprotocol round trip', () => {
  // Feature: 01-contracts, Property 17: Ticket subprotocol round trip
  it('CON-ACC-04: readTicketSubprotocol(ticketSubprotocols(t)) returns t for any 43-character ticket', () => {
    fc.assert(
      fc.property(ticketArb, (ticket) => {
        expect(readTicketSubprotocol(ticketSubprotocols(ticket))).toBe(ticket);
      }),
      { numRuns: 100, seed: SEED },
    );
  });

  it('CON-ACC-04: the built list is exactly [aah-game, ticket.<t>] for any valid ticket', () => {
    fc.assert(
      fc.property(ticketArb, (ticket) => {
        expect(ticketSubprotocols(ticket)).toEqual([GAME_SUBPROTOCOL, `${TICKET_SUBPROTOCOL_PREFIX}${ticket}`]);
      }),
      { numRuns: 100, seed: SEED },
    );
  });

  it('CON-ACC-04: a list with a malformed ticket entry reads back as null', () => {
    fc.assert(
      fc.property(badTicketArb, (bad) => {
        expect(readTicketSubprotocol([GAME_SUBPROTOCOL, `${TICKET_SUBPROTOCOL_PREFIX}${bad}`])).toBeNull();
      }),
      { numRuns: 100, seed: SEED },
    );
  });

  it('CON-ACC-04: a list with two well-formed ticket entries reads back as null', () => {
    fc.assert(
      fc.property(ticketArb, ticketArb, (first, second) => {
        expect(
          readTicketSubprotocol([GAME_SUBPROTOCOL, `${TICKET_SUBPROTOCOL_PREFIX}${first}`, `${TICKET_SUBPROTOCOL_PREFIX}${second}`]),
        ).toBeNull();
      }),
      { numRuns: 100, seed: SEED },
    );
  });

  it('CON-ACC-04: a list without aah-game reads back as null, whatever the ticket', () => {
    fc.assert(
      fc.property(ticketArb, (ticket) => {
        expect(readTicketSubprotocol([`${TICKET_SUBPROTOCOL_PREFIX}${ticket}`])).toBeNull();
      }),
      { numRuns: 100, seed: SEED },
    );
  });
});
