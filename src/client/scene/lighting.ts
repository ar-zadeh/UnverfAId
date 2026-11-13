// Pure lighting and line helpers shared by the scene implementations (build/07 sections 6.2, 6.6).

import type { AccusationResult, Phase } from '../../shared/protocol.js';
import type { AccusationLine } from './types.js';

/** The seat the overhead light rests on: the current speaker, else the first suspect during the trial. */
export function litSeat(phase: Phase, currentSpeakerSeat: number | null, suspects: readonly number[]): number | null {
  if (currentSpeakerSeat !== null) return currentSpeakerSeat;
  if (phase === 'day_trial') return suspects[0] ?? null;
  return null;
}

/** One line per accuser to accused pair, only in `day_accuse` after the reveal. */
export function accusationLines(phase: Phase, revealed: boolean, result: AccusationResult | null): AccusationLine[] {
  if (phase !== 'day_accuse' || !revealed || result === null) return [];
  const lines: AccusationLine[] = [];
  for (const tally of result.tallies) {
    for (const accuser of tally.accusers) {
      lines.push({ from: accuser, to: tally.seat });
    }
  }
  return lines;
}
