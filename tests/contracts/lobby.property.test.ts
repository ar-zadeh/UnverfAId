import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildWelcome, projectLobby } from '../../src/server/projection.js';
import { ServerLobbyMessageSchema, ServerWelcomeMessageSchema } from '../../src/shared/schemas.js';
import type { LobbySnapshot, ServerMessage } from '../../src/shared/protocol.js';
import { buildLobby } from '../helpers/snapshots.js';

// Feature: 01-contracts, Property 18: Lobby payloads carry no credentials

/** Characters used in sentinel tokens. Letters and digits only, so JSON escaping never changes them. */
const SAFE_ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('');

const safeToken = fc.string({ unit: fc.constantFrom(...SAFE_ALPHABET), minLength: 6, maxLength: 16 });

interface LobbyCase {
  lobby: LobbySnapshot;
  /** Index of the host member in `lobby.members`. */
  hostIndex: number;
  /** Index of the recipient member in `lobby.members`. */
  recipientIndex: number;
}

/**
 * A lobby of 1 to 16 members. Each member gets a unique sentinel account id and reconnect token.
 * Uniqueness comes from the member number in the sentinel, and the random part comes from
 * fast-check. The host is one member, and the recipient is any member.
 */
const arbLobbyCase: fc.Arbitrary<LobbyCase> = fc
  .record({
    count: fc.integer({ min: 1, max: 16 }),
    hostRaw: fc.nat(),
    recipientRaw: fc.nat(),
    accountTokens: fc.array(safeToken, { minLength: 16, maxLength: 16 }),
    reconnectTokens: fc.array(safeToken, { minLength: 16, maxLength: 16 }),
    seed: fc.integer({ min: 1, max: 2_147_483_647 }),
  })
  .map((r): LobbyCase => {
    const hostIndex = r.hostRaw % r.count;
    const recipientIndex = r.recipientRaw % r.count;
    const base = buildLobby({
      members: Array.from({ length: r.count }, (_, i) => ({ name: `Player ${i + 1}`, connected: i % 2 === 0 })),
      host: hostIndex,
      seed: r.seed,
    });
    const members = base.members.map((member, i) => ({
      ...member,
      accountId: `user_SENTINEL_${i + 1}_${r.accountTokens[i]}`,
      reconnectToken: `SENTINEL_TOK_${i + 1}_${r.reconnectTokens[i]}`,
    }));
    return { lobby: { ...base, members }, hostIndex, recipientIndex };
  });

/** Every sentinel account id and reconnect token of the lobby, one list per member. */
function sentinelsOf(lobby: LobbySnapshot): string[] {
  return lobby.members.flatMap((member) => [member.accountId, member.reconnectToken]);
}

/**
 * A deliberately leaking local wrapper, used only as a control. It copies the first member's
 * account id into that member's lobby entry. Every test that uses it must see the schema refuse
 * it and the sentinel search find the leak.
 */
function leakingLobby(lobby: LobbySnapshot, recipientId: string): ServerMessage {
  const out = projectLobby(lobby, recipientId);
  const first = lobby.members[0];
  if (first === undefined) {
    throw new RangeError('leaking control needs a member');
  }
  return {
    ...out,
    players: out.players.map((player, i) => (i === 0 ? { ...player, accountId: first.accountId } : player)),
  } as unknown as ServerMessage;
}

const RUNS = { numRuns: 100, seed: 1800 };

describe('Property 18: lobby payloads carry no credentials', () => {
  it('CON-EVT-01 and CON-EVT-02: no sentinel account id or reconnect token reaches the lobby payload', () => {
    fc.assert(
      fc.property(arbLobbyCase, ({ lobby, hostIndex, recipientIndex }) => {
        const recipient = lobby.members[recipientIndex]!;
        const out = projectLobby(lobby, recipient.id);
        const text = JSON.stringify(out);
        for (const sentinel of sentinelsOf(lobby)) {
          expect(text.includes(sentinel)).toBe(false);
        }
        expect(ServerLobbyMessageSchema.safeParse(out).success).toBe(true);
        expect(out.players.map((p) => p.id)).toEqual(lobby.members.map((m) => m.id));
        expect(out.players.map((p) => p.name)).toEqual(lobby.members.map((m) => m.name));
        expect(out.youAreHost).toBe(recipientIndex === hostIndex);
        expect(out.players.filter((p) => p.isHost)).toHaveLength(1);
      }),
      RUNS,
    );
  });

  it('CON-EVT-02: the welcome carries only the recipient own reconnect token', () => {
    fc.assert(
      fc.property(arbLobbyCase, ({ lobby, recipientIndex }) => {
        const recipient = lobby.members[recipientIndex]!;
        const welcome = buildWelcome(lobby, recipient.id);
        const text = JSON.stringify(welcome);
        expect(text.includes(recipient.reconnectToken)).toBe(true);
        for (const [i, member] of lobby.members.entries()) {
          if (i === recipientIndex) continue;
          expect(text.includes(member.reconnectToken)).toBe(false);
          expect(text.includes(member.accountId)).toBe(false);
        }
        expect(text.includes(recipient.accountId)).toBe(false);
        expect(ServerWelcomeMessageSchema.safeParse(welcome).success).toBe(true);
      }),
      RUNS,
    );
  });

  it('CON-EVT-01, CON-SRV-04 and CON-TEST-07 control: a leaking wrapper is refused by the schema and found by the sentinel search', () => {
    fc.assert(
      fc.property(arbLobbyCase, ({ lobby, recipientIndex }) => {
        const recipient = lobby.members[recipientIndex]!;
        const leaked = leakingLobby(lobby, recipient.id);
        const first = lobby.members[0]!;
        expect(JSON.stringify(leaked).includes(first.accountId)).toBe(true);
        expect(ServerLobbyMessageSchema.safeParse(leaked).success).toBe(false);
      }),
      RUNS,
    );
  });
});
