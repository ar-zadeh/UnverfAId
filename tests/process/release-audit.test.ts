import { describe, expect, it } from 'vitest';
import { projectPrivateState, projectPublicState } from '../../src/server/projection.js';
import type { Phase, Role } from '../../src/shared/protocol.js';
import { buildTable } from '../helpers/snapshots.js';
import { auditFrames } from '../helpers/secrecy.js';

function state(phase: Phase = 'day_discussion', role: Role = 'hunter') {
  const snapshot = buildTable({
    mode: role === 'infiltrator' ? 'humans' : 'ai',
    humans: role === 'infiltrator' ? 1 : 3,
    ais: role === 'infiltrator' ? 3 : 1,
    phase,
    seed: 482,
  });
  const member = snapshot.seats.find((seat) => seat.role === role && seat.humanId !== null);
  if (member?.humanId == null) throw new Error(`fixture has no human ${role}`);
  return { t: 'state' as const, pub: projectPublicState(snapshot, 1000), priv: projectPrivateState(snapshot, member.humanId) };
}

describe('release secrecy audit detects deliberately leaked frames (Q-18)', () => {
  it('accepts authorized private information and the ordered final disclosure', () => {
    const end = state('game_over', 'infiltrator');
    const frames = [state('blackout', 'infiltrator'), end, { t: 'game_over', winner: end.pub.winner, players: end.pub.finalPlayers }];
    const audit = auditFrames(frames, []);
    expect(audit.violations).toEqual([]);
    expect(audit.states).toBe(2);
    expect(audit.gameOvers).toBe(1);
    expect(end.pub.players.some((player) => player.revealedRole !== null)).toBe(true);
  });

  it.each(['winner', 'finalPlayers'] as const)('rejects premature public %s disclosure', (field) => {
    const frame = state();
    const end = state('game_over');
    if (field === 'winner') frame.pub.winner = end.pub.winner;
    else frame.pub.finalPlayers = end.pub.finalPlayers;
    expect(auditFrames([frame], []).violations).not.toEqual([]);
    expect(auditFrames([state()], []).violations).toEqual([]);
  });

  it('rejects an early game_over event and still checks later nonfinal states', () => {
    const end = state('game_over');
    const event = { t: 'game_over', winner: end.pub.winner, players: end.pub.finalPlayers };
    expect(auditFrames([state(), event], []).violations).not.toEqual([]);
    const leaked = state();
    leaked.pub.players[0]!.revealedRole = 'infiltrator';
    expect(auditFrames([end, event, leaked], []).violations).not.toEqual([]);
  });

  it('rejects unknown wire fields such as a public isAI marker', () => {
    const frame = state();
    Object.assign(frame.pub.players[0]!, { isAI: true });
    expect(auditFrames([frame], []).violations).not.toEqual([]);
  });

  it('rejects Infiltrator partner counts and signals delivered to a Hunter', () => {
    const frame = state('blackout');
    frame.priv.partnerCount = 1;
    expect(auditFrames([frame], []).violations).not.toEqual([]);
    frame.priv.partnerCount = 0;
    frame.priv.blackoutSignals = [{ fromSeat: 0, targetSeat: 1, at: 1000 }];
    expect(auditFrames([frame], []).violations).not.toEqual([]);
    expect(auditFrames([state('blackout')], []).violations).toEqual([]);
  });

  it('rejects blackout_signal events outside an authorized blackout', () => {
    const signal = { t: 'blackout_signal', signal: { fromSeat: 0, targetSeat: 1, at: 1000 } };
    expect(auditFrames([state('blackout'), signal], []).violations).not.toEqual([]);
    expect(auditFrames([state('day_discussion', 'infiltrator'), signal], []).violations).not.toEqual([]);
    expect(auditFrames([state('blackout', 'infiltrator'), signal], []).violations).toEqual([]);
  });

  it('resets disclosure authorization on a lobby frame whose optional phase is absent', () => {
    const end = state('game_over');
    const lobby = { t: 'lobby', roomCode: end.pub.roomCode, players: [], config: end.pub.config, youAreHost: true, llmMode: 'mock', models: [] };
    const leaked = state();
    leaked.pub.players[0]!.revealedRole = 'infiltrator';
    expect(auditFrames([end, { t: 'game_over', winner: end.pub.winner, players: end.pub.finalPlayers }, lobby, leaked], []).violations).not.toEqual([]);
  });

  it('rejects a foreign reconnect token, including inside an otherwise valid notice', () => {
    const notice = { t: 'notice', text: 'foreign-token-for-audit', level: 'info' };
    expect(auditFrames([notice], ['foreign-token-for-audit']).violations).not.toEqual([]);
    expect(auditFrames([notice], ['different-token']).violations).toEqual([]);
  });
});
