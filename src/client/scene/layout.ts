// One seat layout drives the table, terminals, characters, hatches, and floor openings (build/08
// section 5.1). Everything here is pure maths so every count from 4 to 16 can be checked without
// WebGL. Units are metres; the table centre is the origin; seat 0 is on +z and seat numbers increase
// toward -x.

export const MIN_SEATS = 4;
export const MAX_SEATS = 16;
/** The hatch opening is 1.3 m square; the steel frame around it makes a 1.54 m square. */
export const HATCH_HALF = 0.65;
export const HATCH_FRAME_SIDE = 1.54;
export const TABLE_GAP = 0.85;
export const TERMINAL_INSET = 0.3;
export const TABLE_TOP_Y = 1.01;
export const MIN_SEAT_RADIUS = 3.2;
export const FRAME_CLEARANCE_M = 0.05;
/** Spare room beside a neighbouring frame's bounding circle (the 5 cm conservative bound). */
const FRAME_DIAMETER = Math.SQRT2 * HATCH_FRAME_SIDE;

export const ROOM_HALF_WIDTH = 9.5;
export const ROOM_HALF_DEPTH = 9;
export const ROOM_HEIGHT = 5.6;

export interface SeatPlace {
  seat: number;
  angle: number;
  x: number;
  z: number;
  /** `rotation.y` that turns local +z toward the table centre. */
  heading: number;
  /** Unit vector from the table centre toward the seat. */
  radial: { x: number; z: number };
}

export interface Point2 {
  x: number;
  z: number;
}

/** Distance from the table centre to each seat. */
export function seatRadius(count: number): number {
  const n = clampCount(count);
  return Math.max(MIN_SEAT_RADIUS, (FRAME_DIAMETER + FRAME_CLEARANCE_M) / (2 * Math.sin(Math.PI / n)));
}

export function tableRadius(count: number): number {
  return seatRadius(count) - TABLE_GAP;
}

export function terminalRadius(count: number): number {
  return tableRadius(count) - TERMINAL_INSET;
}

/** The table is modelled at radius 2 and scaled by this factor. */
export function tableScale(count: number): number {
  return tableRadius(count) / 2;
}

function clampCount(count: number): number {
  return Math.min(MAX_SEATS, Math.max(MIN_SEATS, Math.trunc(count)));
}

export function seatPlace(seat: number, count: number): SeatPlace {
  const n = clampCount(count);
  const radius = seatRadius(n);
  const angle = (seat / n) * Math.PI * 2 + Math.PI / 2;
  const radial = { x: Math.cos(angle), z: Math.sin(angle) };
  const x = radial.x * radius;
  const z = radial.z * radius;
  return { seat, angle, x, z, heading: Math.atan2(-x, -z), radial };
}

export function seatPlaces(count: number): SeatPlace[] {
  return Array.from({ length: clampCount(count) }, (_, seat) => seatPlace(seat, count));
}

/** A hatch-local point (x right, z forward in the hatch frame) turned into world x and z. */
export function hatchToWorld(place: SeatPlace, localX: number, localZ: number): Point2 {
  const sin = Math.sin(place.heading);
  const cos = Math.cos(place.heading);
  return { x: place.x + localX * cos + localZ * sin, z: place.z - localX * sin + localZ * cos };
}

/** The four corners of a square of half-side `half` around the seat, turned by its heading. */
export function squareCorners(place: SeatPlace, half: number): Point2[] {
  return [
    hatchToWorld(place, -half, -half),
    hatchToWorld(place, half, -half),
    hatchToWorld(place, half, half),
    hatchToWorld(place, -half, half),
  ];
}

/** The corners of the whole 1.54 m steel frame. */
export function hatchFrameCorners(place: SeatPlace): Point2[] {
  return squareCorners(place, HATCH_FRAME_SIDE / 2);
}

/** The corners of the floor opening. */
export function hatchHoleCorners(place: SeatPlace): Point2[] {
  return squareCorners(place, HATCH_HALF);
}

function pointToSegment(p: Point2, a: Point2, b: Point2): number {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / lengthSq));
  return Math.hypot(p.x - (a.x + t * dx), p.z - (a.z + t * dz));
}

function axes(poly: readonly Point2[]): Point2[] {
  return poly.map((point, i) => {
    const next = poly[(i + 1) % poly.length] as Point2;
    return { x: -(next.z - point.z), z: next.x - point.x };
  });
}

function project(poly: readonly Point2[], axis: Point2): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const p of poly) {
    const d = p.x * axis.x + p.z * axis.z;
    min = Math.min(min, d);
    max = Math.max(max, d);
  }
  return [min, max];
}

/** True when two convex polygons overlap or touch (separating-axis test). */
export function polygonsOverlap(a: readonly Point2[], b: readonly Point2[]): boolean {
  for (const axis of [...axes(a), ...axes(b)]) {
    const [aMin, aMax] = project(a, axis);
    const [bMin, bMax] = project(b, axis);
    if (aMax < bMin || bMax < aMin) return false;
  }
  return true;
}

/** Smallest gap between two convex polygons; 0 when they overlap. */
export function polygonGap(a: readonly Point2[], b: readonly Point2[]): number {
  if (polygonsOverlap(a, b)) return 0;
  let best = Infinity;
  for (const [from, to] of [
    [a, b],
    [b, a],
  ] as const) {
    for (const point of from) {
      for (let i = 0; i < to.length; i += 1) {
        best = Math.min(best, pointToSegment(point, to[i] as Point2, to[(i + 1) % to.length] as Point2));
      }
    }
  }
  return best;
}

/** Smallest gap between any two hatch frames at this table size. */
export function minFrameGap(count: number): number {
  const frames = seatPlaces(count).map(hatchFrameCorners);
  let best = Infinity;
  for (let i = 0; i < frames.length; i += 1) {
    for (let j = i + 1; j < frames.length; j += 1) {
      best = Math.min(best, polygonGap(frames[i] as Point2[], frames[j] as Point2[]));
    }
  }
  return best;
}

/** True when the point lies within one of the hatch frames (used by floor-prop clearance checks). */
export function pointInsideAnyFrame(point: Point2, count: number, margin = 0): boolean {
  return seatPlaces(count).some((place) => {
    const dx = point.x - place.x;
    const dz = point.z - place.z;
    const cos = Math.cos(place.heading);
    const sin = Math.sin(place.heading);
    const localX = dx * cos - dz * sin;
    const localZ = dx * sin + dz * cos;
    const half = HATCH_FRAME_SIDE / 2 + margin;
    return Math.abs(localX) <= half && Math.abs(localZ) <= half;
  });
}
