// Test-only secrecy audit over the frames a browser actually received on its game socket. It checks
// what one recipient was told, using only the wire contract (build/04): no role reveal before game
// over, no private fields for a role that has none, and no other player's reconnect token. The
// audit also reports how many frames of each kind it inspected, so a vacuous pass is visible.

export interface Audit {
  violations: string[];
  states: number;
  gameOvers: number;
  roleSeen: string | null;
}

type Frame = Record<string, unknown>;

export function auditFrames(frames: Frame[], foreignTokens: readonly string[]): Audit {
  const audit: Audit = { violations: [], states: 0, gameOvers: 0, roleSeen: null };
  let over = false;
  let current: string | null = null;
  frames.forEach((frame, index) => {
    const raw = JSON.stringify(frame);
    for (const token of foreignTokens) {
      if (token !== '' && raw.includes(token)) audit.violations.push(`frame ${index} contains another player's reconnect token`);
    }
    if (frame.t === 'lobby' && frame.phase === 'lobby') {
      over = false;
      current = null;
      return;
    }
    if (frame.t === 'game_over') {
      over = true;
      audit.gameOvers += 1;
      return;
    }
    if (frame.t !== 'state') return;
    audit.states += 1;
    const pub = frame.pub as { phase: string; players: { seat: number; revealedRole: string | null }[] };
    const priv = frame.priv as { role: string | null; blackoutPartners: number[]; examinations: unknown[]; isMastermind: boolean; blackoutMastermindSeat: number | null };
    if (pub.phase !== 'game_over' && !over) {
      for (const player of pub.players) {
        if (player.revealedRole !== null) audit.violations.push(`frame ${index}: seat ${player.seat} role revealed (${player.revealedRole}) before game over`);
      }
    }
    if (priv.role !== null) {
      if (current !== null && current !== priv.role && !over) audit.violations.push(`frame ${index}: own role changed from ${current} to ${priv.role}`);
      current = priv.role;
      audit.roleSeen = priv.role;
    }
    if (priv.role !== 'infiltrator' && (priv.blackoutPartners.length > 0 || priv.isMastermind || priv.blackoutMastermindSeat !== null)) {
      audit.violations.push(`frame ${index}: non-Infiltrator received Infiltrator private fields`);
    }
    if (priv.role !== 'examiner' && priv.examinations.length > 0) audit.violations.push(`frame ${index}: non-Examiner received examination results`);
  });
  return audit;
}

/** The reconnect tokens carried by `welcome` frames, in order. */
export function tokensIn(frames: Frame[]): string[] {
  return frames.filter((f) => f.t === 'welcome').map((f) => String(f.reconnectToken));
}
