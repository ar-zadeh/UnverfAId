// Pure lighting and line helpers shared by the scene implementations (build/07 sections 6.2, 6.6).

import type { AccusationResult, Phase } from '../../shared/protocol.js';
import type { AccusationLine } from './types.js';

/** The seat the overhead light rests on: the current speaker, else the first suspect during the trial. */
export function litSeat(phase: Phase, currentSpeakerSeat: number | null, suspects: readonly number[]): number | null {
  if (currentSpeakerSeat !== null) return currentSpeakerSeat;
  if (phase === 'day_trial') return suspects[0] ?? null;
  return null;
}

/** A point on the floor plan: x across, y along (the 3D scene's z, or the flat table's top). */
export interface PlanPoint {
  x: number;
  y: number;
}

/** Sizes for `accusationArrows`, in the units of the points (metres in the 3D scene). */
export interface ArrowSizes {
  /** How far short of the accused's centre the arrow tip stops, so it does not vanish inside them. */
  stop: number;
  /** How far short of the accuser's centre the line starts. */
  start: number;
  /** The arrowhead's length along the line. */
  head: number;
  /** The arrowhead's half width. */
  wing: number;
  /** Two players who accuse each other: each line moves this far to its own right, so both arrows show. */
  apart: number;
}

/** One accusation drawn with direction: the shaft and a filled head whose tip points at the accused. */
export interface AccusationArrow {
  from: PlanPoint;
  to: PlanPoint;
  /** The head's triangle: the tip, then the two back corners. */
  head: [PlanPoint, PlanPoint, PlanPoint];
}

/**
 * Turns accusation lines into arrows from the accuser to the accused (playtest 2026-11-18): the head sits at the
 * accused's end, and a pair who accuse each other get two parallel arrows instead of one line that hides the
 * direction. Pairs without both places, or with both on one spot, are left out.
 */
export function accusationArrows(
  lines: readonly AccusationLine[],
  placeOf: (seat: number) => PlanPoint | undefined,
  sizes: ArrowSizes,
): AccusationArrow[] {
  const pairs = new Set(lines.map((line) => `${line.from}>${line.to}`));
  const arrows: AccusationArrow[] = [];
  for (const line of lines) {
    const a = placeOf(line.from);
    const b = placeOf(line.to);
    if (a === undefined || b === undefined) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length <= sizes.start + sizes.stop + sizes.head) continue;
    const ux = dx / length;
    const uy = dy / length;
    // The right-hand normal of the direction of travel.
    const nx = -uy;
    const ny = ux;
    const shift = pairs.has(`${line.to}>${line.from}`) ? sizes.apart : 0;
    const at = (along: number, side: number): PlanPoint => ({
      x: a.x + ux * along + nx * (shift + side),
      y: a.y + uy * along + ny * (shift + side),
    });
    const tip = length - sizes.stop;
    const back = tip - sizes.head;
    arrows.push({
      from: at(sizes.start, 0),
      to: at(back, 0),
      head: [at(tip, 0), at(back, sizes.wing), at(back, -sizes.wing)],
    });
  }
  return arrows;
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
