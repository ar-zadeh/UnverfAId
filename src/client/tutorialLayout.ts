// Where the practice lesson card goes (build/12 section 6). Pure functions over screen rectangles.
// Candidate spots beside, below and above the target are scored by what they cover, how much they
// shrink and how far they slide; the previous spot gets a large bonus so the card stays put
// through small movements of characters, bubbles or the camera.

export interface TutorialRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export type TutorialArrow = 'top' | 'bottom' | 'left' | 'right' | 'none';

export interface TutorialPlacement extends TutorialRect {
  arrow: TutorialArrow;
  arrowX: number;
  arrowY: number;
  key: string;
}

export interface TutorialObstacle extends TutorialRect {
  weight?: number;
}

const MARGIN = 12;
const GAP = 18;
/** The arrow stays this far from a card corner. */
const ARROW_EDGE = 22;
const GRID = 16;

/** Area shared by two rectangles. */
export function overlapArea(a: TutorialRect, b: TutorialRect): number {
  const w = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const h = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high));
}

interface Candidate {
  rect: TutorialRect;
  arrow: TutorialArrow;
  key: string;
  shift: number;
}

export function placeTutorialCallout(
  target: TutorialRect | null,
  card: { width: number; height: number },
  viewport: TutorialRect,
  obstacles: readonly TutorialObstacle[] = [],
  pointAt: TutorialRect | null = target,
  previous: string | null = null,
): TutorialPlacement {
  const bounds: TutorialRect = {
    left: viewport.left + MARGIN,
    top: viewport.top + MARGIN,
    width: Math.max(0, viewport.width - MARGIN * 2),
    height: Math.max(0, viewport.height - MARGIN * 2),
  };
  const right = bounds.left + bounds.width;
  const bottom = bounds.top + bounds.height;
  const width = Math.min(card.width, bounds.width);
  const height = Math.min(card.height, bounds.height);
  const focus = pointAt ?? target;
  const fit = (left: number, top: number, h: number): TutorialRect => ({
    left: clamp(left, bounds.left, right - width),
    top: clamp(top, bounds.top, bottom - h),
    width,
    height: h,
  });
  const arrowAt = (rect: TutorialRect): { arrowX: number; arrowY: number } => {
    if (focus === null) return { arrowX: rect.width / 2, arrowY: rect.height / 2 };
    return {
      arrowX: clamp(focus.left + focus.width / 2 - rect.left, ARROW_EDGE, rect.width - ARROW_EDGE),
      arrowY: clamp(focus.top + focus.height / 2 - rect.top, ARROW_EDGE, rect.height - ARROW_EDGE),
    };
  };

  if (target === null || focus === null) {
    const rect = fit(bounds.left + (bounds.width - width) / 2, bounds.top + (bounds.height - height) / 2, height);
    return { ...rect, arrow: 'none', key: 'centre', ...arrowAt(rect) };
  }

  const whole = focus === target;
  const fx = focus.left + focus.width / 2;
  const fy = focus.top + focus.height / 2;

  /** Card positions along one axis: centred on the focus first, then a fixed grid of arrow offsets. */
  const slide = (centre: number, size: number, span: number): { pos: number; offset: number }[] => {
    const list = [{ pos: centre - size / 2, offset: size / 2 }];
    const low = whole ? Math.min(ARROW_EDGE, 2 * ARROW_EDGE - span / 2) : ARROW_EDGE;
    const high = whole ? Math.max(size - ARROW_EDGE, size - 2 * ARROW_EDGE + span / 2) : size - ARROW_EDGE;
    const first = ARROW_EDGE + Math.ceil((low - ARROW_EDGE) / GRID) * GRID;
    for (let offset = first; offset <= high; offset += GRID) list.push({ pos: centre - offset, offset });
    return list;
  };

  const candidates: Candidate[] = [];
  const add = (rect: TutorialRect, centred: TutorialRect, arrow: TutorialArrow, key: string): void => {
    candidates.push({ rect, arrow, key, shift: Math.abs(rect.left - centred.left) + Math.abs(rect.top - centred.top) });
  };
  const sideways = (left: number, arrow: TutorialArrow): void => {
    const steps = slide(fy, height, focus.height);
    const centred = fit(left, (steps[0] as { pos: number }).pos, height);
    for (const step of steps) add(fit(left, step.pos, height), centred, arrow, `${arrow}@${Math.round(step.offset)}`);
  };
  const vertical = (top: (h: number) => number, h: number, arrow: TutorialArrow): void => {
    const steps = slide(fx, width, focus.width);
    const centred = fit((steps[0] as { pos: number }).pos, top(h), h);
    for (const step of steps) add(fit(step.pos, top(h), h), centred, arrow, `${arrow}@${Math.round(step.offset)}`);
  };

  const targetRight = target.left + target.width;
  const targetBottom = target.top + target.height;
  // 1. Right of the target, the arrow on the card's left edge.
  if (targetRight + GAP + width <= right) sideways(targetRight + GAP, 'left');
  // 2. Left of the target.
  if (target.left - GAP - width >= bounds.left) sideways(target.left - GAP - width, 'right');
  // 3. Below and 4. above, shortened to the space when needed.
  const below = bottom - (targetBottom + GAP);
  const above = target.top - GAP - bounds.top;
  const enough = Math.min(150, height);
  if (below >= enough) vertical(() => targetBottom + GAP, Math.min(height, below), 'top');
  if (above >= enough) vertical((h) => target.top - GAP - h, Math.min(height, above), 'bottom');
  // 5. One squeezed card in the larger space.
  if (candidates.length === 0 && Math.max(above, below) > 60) {
    const useBelow = below >= above;
    const h = Math.min(height, useBelow ? below : above);
    const rect = fit(fx - width / 2, useBelow ? targetBottom + GAP : target.top - GAP - h, h);
    candidates.push({ rect, arrow: useBelow ? 'top' : 'bottom', key: 'squeezed', shift: 0 });
  }
  // 6. The corners.
  if (candidates.length === 0) {
    for (const [left, top] of [
      [bounds.left, bounds.top],
      [right - width, bounds.top],
      [bounds.left, bottom - height],
      [right - width, bottom - height],
    ] as const) {
      const rect = fit(left, top, height);
      candidates.push({ rect, arrow: 'none', key: `corner@${Math.round(rect.left)},${Math.round(rect.top)}`, shift: 0 });
    }
  }

  let best: Candidate | null = null;
  let bestScore = Infinity;
  for (const candidate of candidates) {
    const rect = candidate.rect;
    let score = overlapArea(rect, target) * 100;
    for (const obstacle of obstacles) score += overlapArea(rect, obstacle) * (obstacle.weight ?? 1);
    score += (height - rect.height) * width * 0.25;
    score += candidate.shift * 2;
    if (candidate.key === previous) score -= width * 32;
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  const chosen = best as Candidate;
  return { ...chosen.rect, arrow: chosen.arrow, key: chosen.key, ...arrowAt(chosen.rect) };
}
