// Test-only secrecy audit over the frames a browser actually received on its game socket. It checks
// what one recipient was told, using only the wire contract (build/04): no role reveal before game
// over, no private fields for a role that has none, and no other player's reconnect token. The
// audit also reports how many frames of each kind it inspected, so a vacuous pass is visible.

import { ServerMessageSchema } from '../../src/shared/schemas.js';
import type { Phase, Role } from '../../src/shared/protocol.js';

export interface Audit {
  violations: string[];
  states: number;
  gameOvers: number;
  roleSeen: string | null;
}

type Frame = Record<string, unknown>;

export function auditFrames(frames: Frame[], foreignTokens: readonly string[]): Audit {
  const audit: Audit = { violations: [], states: 0, gameOvers: 0, roleSeen: null };
  let current: Role | null = null;
  let phase: Phase | null = null;
  let living = false;
  let finalState: { winner: unknown; players: unknown } | null = null;
  frames.forEach((frame, index) => {
    const raw = JSON.stringify(frame);
    for (const token of foreignTokens) {
      if (token !== '' && raw.includes(token)) audit.violations.push(`frame ${index} contains another player's reconnect token`);
    }
    const parsed = ServerMessageSchema.safeParse(frame);
    if (!parsed.success) {
      audit.violations.push(`frame ${index}: invalid wire shape or unexpected fields`);
      return;
    }
    const message = parsed.data;
    if (message.t === 'lobby' && (message.phase === undefined || message.phase === 'lobby')) {
      current = null;
      phase = null;
      living = false;
      finalState = null;
      return;
    }
    if (message.t === 'game_over') {
      if (phase !== 'game_over' || finalState === null || message.winner !== finalState.winner || JSON.stringify(message.players) !== JSON.stringify(finalState.players)) {
        audit.violations.push(`frame ${index}: game_over does not follow the matching final state`);
      }
      audit.gameOvers += 1;
      return;
    }
    if (message.t === 'blackout_signal' && (phase !== 'blackout' || current !== 'infiltrator' || !living)) {
      audit.violations.push(`frame ${index}: unauthorized blackout signal event`);
    }
    if (message.t !== 'state') return;
    audit.states += 1;
    const { pub, priv } = message;
    phase = pub.phase;
    living = pub.players.some((player) => player.seat === priv.yourSeat && player.alive);
    finalState = phase === 'game_over' ? { winner: pub.winner, players: pub.finalPlayers } : null;
    if (phase !== 'game_over') {
      if (pub.winner !== null || (pub.finalPlayers ?? []).length > 0) audit.violations.push(`frame ${index}: premature final disclosure`);
      for (const player of pub.players) {
        if (player.revealedRole !== null) audit.violations.push(`frame ${index}: seat ${player.seat} role revealed (${player.revealedRole}) before game over`);
      }
    }
    if (priv.role !== null) {
      if (current !== null && current !== priv.role) audit.violations.push(`frame ${index}: own role changed from ${current} to ${priv.role}`);
      current = priv.role;
      audit.roleSeen = priv.role;
    }
    if (priv.role !== 'infiltrator' && (priv.partnerCount > 0 || priv.blackoutPartners.length > 0 || priv.blackoutSignals.length > 0 || priv.isMastermind || priv.blackoutMastermindSeat !== null)) {
      audit.violations.push(`frame ${index}: non-Infiltrator received Infiltrator private fields`);
    }
    if (priv.role !== 'examiner' && priv.examinations.length > 0) audit.violations.push(`frame ${index}: non-Examiner received examination results`);
    if (phase !== 'blackout' && (priv.blackoutPartners.length > 0 || priv.blackoutSignals.length > 0 || priv.blackoutMastermindSeat !== null || priv.blackoutTarget !== null)) {
      audit.violations.push(`frame ${index}: blackout-only private fields outside blackout`);
    }
  });
  return audit;
}

/** The reconnect tokens carried by `welcome` frames, in order. */
export function tokensIn(frames: Frame[]): string[] {
  return frames.filter((f) => f.t === 'welcome').map((f) => String(f.reconnectToken));
}
