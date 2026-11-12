import { describe, expect, it } from 'vitest';
import {
  blackoutSignalRecipients,
  buildDayGesture,
  buildReveal,
  buildWelcome,
  projectLobby,
} from '../../src/server/projection.js';
import {
  ServerGestureMessageSchema,
  ServerLobbyMessageSchema,
  ServerRevealMessageSchema,
  ServerWelcomeMessageSchema,
} from '../../src/shared/schemas.js';
import type { GestureKind, Role } from '../../src/shared/protocol.js';
import { buildLobby, buildTable, withEliminated, withPhase } from '../helpers/snapshots.js';

// Literal fixture values. Every expectation below is typed here, not computed by the projection.
const UNKNOWN_MEMBER_ID = '00000000-0000-4000-8000-000000000000';

/**
 * Join order is Mira, Bex, Oru. That order is not sorted by name, so an implementation that
 * sorts the players fails the ordering test. Bex (index 1) is the host, and Oru is offline.
 */
function threeMemberLobby() {
  return buildLobby({
    members: [{ name: 'Mira' }, { name: 'Bex' }, { name: 'Oru', connected: false }],
    host: 1,
    seed: 11,
    models: [{ id: 'openai/gpt-4o-mini', label: 'GPT-4o mini' }],
  });
}

/** Seat roles for mode 'ai' with 4 humans and 2 AIs: seats 0 and 4 are AI Infiltrators. */
const AI_LAYOUT: readonly Role[] = ['infiltrator', 'hunter', 'guardian', 'examiner', 'infiltrator', 'hunter'];

/**
 * Seat roles for mode 'humans' with 3 humans and 5 AIs. Seats 0, 1 and 3 are human Infiltrators.
 * Seats 2, 4, 5, 6 and 7 are AI Hunters: 1 Guardian (seat 4), 1 Examiner (seat 6), 3 plain Hunters.
 */
const HUMAN_LAYOUT: readonly Role[] = [
  'infiltrator',
  'infiltrator',
  'hunter',
  'infiltrator',
  'guardian',
  'hunter',
  'examiner',
  'hunter',
];

/** A blackout table in mode 'humans' with the layout above. */
function humanBlackout(seed: number) {
  return buildTable({ mode: 'humans', humans: 3, ais: 5, phase: 'blackout', seed, layout: HUMAN_LAYOUT });
}

describe('CON-EVT-01 projectLobby', () => {
  it('lists players in join order with exactly id, name, isHost and connected', () => {
    const lobby = threeMemberLobby();
    const out = projectLobby(lobby, lobby.members[0]!.id);
    expect(out.players.map((p) => p.name)).toEqual(['Mira', 'Bex', 'Oru']);
    expect(out.players[0]).toEqual({ id: lobby.members[0]!.id, name: 'Mira', isHost: false, connected: true });
    expect(out.players[1]).toEqual({ id: lobby.members[1]!.id, name: 'Bex', isHost: true, connected: true });
    expect(out.players[2]).toEqual({ id: lobby.members[2]!.id, name: 'Oru', isHost: false, connected: false });
    expect(Object.keys(out.players[0]!).sort()).toEqual(['connected', 'id', 'isHost', 'name']);
  });

  it('sets youAreHost only for the host recipient', () => {
    const lobby = threeMemberLobby();
    expect(projectLobby(lobby, lobby.members[1]!.id).youAreHost).toBe(true);
    expect(projectLobby(lobby, lobby.members[0]!.id).youAreHost).toBe(false);
    expect(projectLobby(lobby, lobby.members[2]!.id).youAreHost).toBe(false);
  });

  it('sets youAreHost to false for a recipient who is not a member', () => {
    const lobby = threeMemberLobby();
    expect(projectLobby(lobby, UNKNOWN_MEMBER_ID).youAreHost).toBe(false);
    expect(projectLobby(lobby, lobby.members[1]!.id).youAreHost).toBe(true);
  });

  it('copies config, llmMode, models, roomCode and phase from the snapshot', () => {
    const lobby = threeMemberLobby();
    const out = projectLobby(lobby, lobby.members[0]!.id);
    expect(out.roomCode).toBe(lobby.roomCode);
    expect(out.llmMode).toBe('mock');
    expect(out.models).toEqual([{ id: 'openai/gpt-4o-mini', label: 'GPT-4o mini' }]);
    expect(out.phase).toBe('lobby');
    expect(out.config).toEqual(lobby.config);
    expect(out.config).not.toBe(lobby.config);
    expect(out.models[0]).not.toBe(lobby.models[0]);
  });

  it('passes the strict ServerLobbyMessageSchema, and an extra account key fails it', () => {
    const lobby = threeMemberLobby();
    const out = projectLobby(lobby, lobby.members[0]!.id);
    expect(ServerLobbyMessageSchema.safeParse(out).success).toBe(true);
    const leaked = {
      ...out,
      players: [{ ...out.players[0]!, accountId: lobby.members[0]!.accountId }, ...out.players.slice(1)],
    };
    expect(ServerLobbyMessageSchema.safeParse(leaked).success).toBe(false);
  });
});

describe('CON-EVT-02 buildWelcome', () => {
  it('returns the recipient own id, room code and reconnect token', () => {
    const lobby = threeMemberLobby();
    expect(buildWelcome(lobby, lobby.members[0]!.id)).toEqual({
      t: 'welcome',
      playerId: lobby.members[0]!.id,
      roomCode: lobby.roomCode,
      reconnectToken: 'tok_test001',
    });
    expect(buildWelcome(lobby, lobby.members[2]!.id)).toEqual({
      t: 'welcome',
      playerId: lobby.members[2]!.id,
      roomCode: lobby.roomCode,
      reconnectToken: 'tok_test003',
    });
  });

  it('carries no other member token and no account id', () => {
    const lobby = threeMemberLobby();
    const text = JSON.stringify(buildWelcome(lobby, lobby.members[1]!.id));
    expect(text).toContain('tok_test002');
    expect(text).not.toContain('tok_test001');
    expect(text).not.toContain('tok_test003');
    expect(text).not.toContain('user_test');
  });

  it('passes ServerWelcomeMessageSchema', () => {
    const lobby = threeMemberLobby();
    expect(ServerWelcomeMessageSchema.safeParse(buildWelcome(lobby, lobby.members[0]!.id)).success).toBe(true);
  });

  it('throws RangeError for an unknown member id', () => {
    const lobby = threeMemberLobby();
    expect(() => buildWelcome(lobby, UNKNOWN_MEMBER_ID)).toThrow(RangeError);
  });
});

describe('CON-EVT-03 buildReveal and CON-RES-04 pointAt', () => {
  it('returns a clean message with text, pointAt null and no challengeTo key (CON-RES-04)', () => {
    const msg = buildReveal({ seat: 2, text: 'Count the pauses', blocked: false, passed: false, at: 1000, pointAt: 7 });
    expect(msg).toEqual({
      t: 'reveal',
      reveal: { seat: 2, text: 'Count the pauses', blocked: false, passed: false, pointAt: null, at: 1000 },
    });
    expect(Object.keys(msg.reveal).sort()).toEqual(['at', 'blocked', 'passed', 'pointAt', 'seat', 'text']);
    expect(ServerRevealMessageSchema.safeParse(msg).success).toBe(true);
  });

  it('nulls the text of a blocked message', () => {
    const msg = buildReveal({ seat: 3, text: 'a struck line', blocked: true, passed: false, at: 1001 });
    expect(msg.reveal.text).toBeNull();
    expect(msg.reveal.blocked).toBe(true);
    expect(msg.reveal.pointAt).toBeNull();
    expect(ServerRevealMessageSchema.safeParse(msg).success).toBe(true);
  });

  it('nulls the text of a passed message', () => {
    const msg = buildReveal({ seat: 4, text: null, blocked: false, passed: true, at: 1002 });
    expect(msg.reveal).toEqual({ seat: 4, text: null, blocked: false, passed: true, pointAt: null, at: 1002 });
    expect(ServerRevealMessageSchema.safeParse(msg).success).toBe(true);
  });

  it('keeps challengeTo when the input has it', () => {
    const msg = buildReveal({ seat: 1, text: 'Answer', blocked: false, passed: false, at: 1003, challengeTo: 4 });
    expect(msg.reveal.challengeTo).toBe(4);
    expect(Object.keys(msg.reveal)).toContain('challengeTo');
  });

  it('has no challengeTo key when the input lacks it', () => {
    const msg = buildReveal({ seat: 1, text: 'Answer', blocked: false, passed: false, at: 1003 });
    expect(Object.keys(msg.reveal)).not.toContain('challengeTo');
    expect(ServerRevealMessageSchema.safeParse(msg).success).toBe(true);
  });

  it('ignores a caller pointAt of any value (CON-RES-04)', () => {
    for (const pointAt of [7, 'x', { seat: 1 }, null]) {
      const msg = buildReveal({ seat: 0, text: 'hi', blocked: false, passed: false, at: 1, pointAt });
      expect(msg.reveal.pointAt).toBeNull();
    }
  });
});

describe('CON-EVT-04 buildDayGesture and CON-RES-04 targetSeat', () => {
  it('accepts thumbs_up and thumbs_down with targetSeat null, ignoring the caller targetSeat', () => {
    expect(buildDayGesture({ fromSeat: 1, kind: 'thumbs_up', targetSeat: 3, at: 2000 })).toEqual({
      t: 'gesture',
      gesture: { fromSeat: 1, kind: 'thumbs_up', targetSeat: null, at: 2000 },
    });
    expect(buildDayGesture({ fromSeat: 5, kind: 'thumbs_down', at: 2001 })).toEqual({
      t: 'gesture',
      gesture: { fromSeat: 5, kind: 'thumbs_down', targetSeat: null, at: 2001 },
    });
    expect(ServerGestureMessageSchema.safeParse(buildDayGesture({ fromSeat: 1, kind: 'thumbs_up', at: 2 })).success).toBe(true);
  });

  it.each([
    ['point', 'point'],
    ['a wave', 'wave'],
    ['undefined', undefined],
    ['a number', 5],
  ])('refuses %s with RangeError', (_label, kind) => {
    expect(() => buildDayGesture({ fromSeat: 1, kind: kind as unknown as GestureKind, at: 2000 })).toThrow(RangeError);
  });
});

describe('CON-EVT-05 blackoutSignalRecipients', () => {
  it('returns the other living human Infiltrators in ascending seat order, sender excluded', () => {
    const snap = humanBlackout(21);
    expect(blackoutSignalRecipients(snap, 0)).toEqual([snap.seats[1]!.humanId, snap.seats[3]!.humanId]);
    expect(blackoutSignalRecipients(snap, 3)).toEqual([snap.seats[0]!.humanId, snap.seats[1]!.humanId]);
    expect(blackoutSignalRecipients(snap, 0)).toHaveLength(2);
  });

  it('excludes a dead Infiltrator', () => {
    const snap = withEliminated(humanBlackout(21), 3, 'vote');
    expect(blackoutSignalRecipients(snap, 0)).toEqual([snap.seats[1]!.humanId]);
  });

  it('returns [] outside the blackout phase', () => {
    const base = humanBlackout(21);
    expect(blackoutSignalRecipients(withPhase(base, 'lights_on'), 0)).toEqual([]);
    expect(blackoutSignalRecipients(withPhase(base, 'day_discussion'), 0)).toEqual([]);
    expect(blackoutSignalRecipients(base, 0)).toHaveLength(2);
  });

  it('returns [] when the sender is a Hunter', () => {
    const snap = humanBlackout(21);
    expect(blackoutSignalRecipients(snap, 2)).toEqual([]);
  });

  it('returns [] in mode ai, where every Infiltrator is an AI seat without a humanId', () => {
    const snap = buildTable({ mode: 'ai', humans: 4, ais: 2, phase: 'blackout', seed: 22, layout: AI_LAYOUT });
    expect(snap.seats[0]!.isAI).toBe(true);
    expect(snap.seats[0]!.humanId).toBeNull();
    expect(blackoutSignalRecipients(snap, 0)).toEqual([]);
    expect(blackoutSignalRecipients(snap, 4)).toEqual([]);
  });

  it('returns [] for a seat that does not exist', () => {
    expect(blackoutSignalRecipients(humanBlackout(21), 9)).toEqual([]);
  });
});
