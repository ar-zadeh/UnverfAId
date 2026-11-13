// Live eliminations (build/07 section 6.8). A snapshot is never a replay: effects fire only for an
// alive-to-out transition between two snapshots of the same deal, with an authoritative cause.

import type { PublicState } from '../shared/protocol.js';

export interface Elimination {
  seat: number;
  cause: 'blackout' | 'vote';
}

/**
 * Returns `[]` when there is no previous snapshot, the room code changed, the previous phase was
 * `lobby`, or the next phase is `intro`. Otherwise one entry per player alive in `previous`, not
 * alive in `next`, with the same codename in both, and with `eliminatedBy` set.
 */
export function newEliminations(previous: PublicState | null, next: PublicState): Elimination[] {
  if (previous === null || previous.roomCode !== next.roomCode || previous.phase === 'lobby' || next.phase === 'intro') {
    return [];
  }
  const found: Elimination[] = [];
  for (const player of next.players) {
    const before = previous.players.find((p) => p.seat === player.seat);
    if (
      before !== undefined &&
      before.alive &&
      !player.alive &&
      before.codename === player.codename &&
      player.eliminatedBy !== null
    ) {
      found.push({ seat: player.seat, cause: player.eliminatedBy });
    }
  }
  return found;
}
