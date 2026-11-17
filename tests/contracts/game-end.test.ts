import { describe, expect, it } from 'vitest';
import { buildGameOver, projectPublicState } from '../../src/server/projection.js';
import { ServerGameOverMessageSchema, PublicStateSchema } from '../../src/shared/schemas.js';
import type { Phase, Role, TableSnapshot } from '../../src/shared/protocol.js';
import { buildTable, withWinner } from '../helpers/snapshots.js';

// Literal fixture values. Every expectation below is typed here, not computed by the projection.
const NOW = 1_700_000_050_000;

/** Seat roles by seat number for mode 'ai' with 4 humans and 2 AIs. */
const LAYOUT: readonly Role[] = ['infiltrator', 'hunter', 'guardian', 'examiner', 'infiltrator', 'hunter'];

/** Phases where a winner may be decided before the game-over screen. */
const PRE_GAME_OVER_PHASES: readonly Phase[] = [
  'lobby',
  'intro',
  'blackout',
  'lights_on',
  'day_status_vote',
  'day_discussion',
  'day_accuse',
  'day_trial',
  'day_vote',
  'day_result',
];

function table(phase: Phase, winner: 'hunter' | 'infiltrator' | null): TableSnapshot {
  // buildTable replaces a null winner with 'hunter' in game_over, so withWinner sets the value exactly.
  return withWinner(buildTable({ mode: 'ai', humans: 4, ais: 2, phase, seed: 31, layout: LAYOUT }), winner);
}

describe('CON-EVT-06 and CON-EVT-07 decided winner is hidden before game_over', () => {
  it.each(PRE_GAME_OVER_PHASES)('hides the winner, roles and final players in phase %s', (phase) => {
    const snap = table(phase, 'infiltrator');
    const pub = projectPublicState(snap, NOW);
    expect(pub.winner).toBeNull();
    expect(pub.finalPlayers).toEqual([]);
    expect(pub.players.map((p) => p.revealedRole)).toEqual([null, null, null, null, null, null]);
    expect(PublicStateSchema.safeParse(pub).success).toBe(true);
  });

  it.each(PRE_GAME_OVER_PHASES)('buildGameOver throws RangeError in phase %s', (phase) => {
    expect(() => buildGameOver(table(phase, 'infiltrator'))).toThrow(RangeError);
  });

  it('hides a hunter winner set during day_result (CON-EVT-07)', () => {
    const snap = table('day_result', 'hunter');
    expect(projectPublicState(snap, NOW).winner).toBeNull();
    expect(() => buildGameOver(snap)).toThrow(RangeError);
  });
});

describe('CON-EVT-06 game_over discloses winner, roles and final players together', () => {
  it('returns the winner, the roles and the final players in game_over', () => {
    const snap = table('game_over', 'infiltrator');
    const pub = projectPublicState(snap, NOW);
    const msg = buildGameOver(snap);
    expect(msg.t).toBe('game_over');
    expect(msg.winner).toBe('infiltrator');
    expect(msg.players.map((p) => p.seat)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(msg.players.map((p) => p.role)).toEqual(LAYOUT);
    expect(pub.winner).toBe('infiltrator');
    expect(pub.players.map((p) => p.revealedRole)).toEqual(LAYOUT);
    expect((pub.finalPlayers ?? []).map((p) => p.role)).toEqual(LAYOUT);
  });

  it('shares winner and players with the public projection (CON-EVT-06)', () => {
    const snap = table('game_over', 'hunter');
    const pub = projectPublicState(snap, NOW);
    const msg = buildGameOver(snap);
    expect(msg.winner).toBe(pub.winner);
    expect(msg.players).toEqual(pub.finalPlayers);
    expect(msg.winner).toBe('hunter');
  });

  it('passes ServerGameOverMessageSchema, and an infiltrator winner is not the hunter winner', () => {
    const hunterMsg = buildGameOver(table('game_over', 'hunter'));
    const infiltratorMsg = buildGameOver(table('game_over', 'infiltrator'));
    expect(ServerGameOverMessageSchema.safeParse(hunterMsg).success).toBe(true);
    expect(ServerGameOverMessageSchema.safeParse(infiltratorMsg).success).toBe(true);
    expect(infiltratorMsg.winner).not.toBe(hunterMsg.winner);
  });

  it('throws RangeError in game_over when winner is null', () => {
    const snap = table('game_over', null);
    expect(snap.winner).toBeNull();
    expect(() => buildGameOver(snap)).toThrow(RangeError);
    expect(projectPublicState(snap, NOW).winner).toBeNull();
  });
});

describe('CON-EVT-07 reconnect in game_over gives the same disclosure', () => {
  it('projects a cloned game_over snapshot to the same public state', () => {
    const snap = table('game_over', 'infiltrator');
    const first = projectPublicState(snap, NOW);
    const rebuilt = structuredClone(snap);
    const second = projectPublicState(rebuilt, NOW);
    expect(second).toEqual(first);
    expect(second.winner).toBe('infiltrator');
    expect(second.finalPlayers).toEqual(first.finalPlayers);
  });

  it('gives the same game_over message after a rebuild', () => {
    const snap = table('game_over', 'hunter');
    expect(buildGameOver(structuredClone(snap))).toEqual(buildGameOver(snap));
  });
});

describe('CON-EVT-07 and CON-PUB-11 end_game to lobby discloses nothing', () => {
  it('projects a lobby room with no winner or roles after a mid-game day_discussion', () => {
    const mid = table('day_discussion', null);
    const ended: TableSnapshot = { ...structuredClone(mid), phase: 'lobby', winner: null };
    const pub = projectPublicState(ended, NOW);
    expect(pub.phase).toBe('lobby');
    expect(pub.winner).toBeNull();
    expect(pub.finalPlayers).toEqual([]);
    expect(pub.players.map((p) => p.revealedRole)).toEqual([null, null, null, null, null, null]);
    expect(() => buildGameOver(ended)).toThrow(RangeError);
  });

  it('ignores a stale winner left in the lobby phase', () => {
    const mid = table('day_discussion', null);
    const stale: TableSnapshot = { ...structuredClone(mid), phase: 'lobby', winner: 'infiltrator' };
    const pub = projectPublicState(stale, NOW);
    expect(pub.winner).toBeNull();
    expect(pub.finalPlayers).toEqual([]);
    expect(pub.players.map((p) => p.revealedRole)).toEqual([null, null, null, null, null, null]);
    expect(() => buildGameOver(stale)).toThrow(RangeError);
  });

  it('keeps the disclosure for a real game_over with the same winner (contrast)', () => {
    const over = withWinner({ ...structuredClone(table('day_discussion', null)), phase: 'game_over' }, 'infiltrator');
    expect(projectPublicState(over, NOW).winner).toBe('infiltrator');
    expect(buildGameOver(over).winner).toBe('infiltrator');
  });
});
