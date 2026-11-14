// Where the bunker's walls, furniture, and floor cables are (build/08 sections 3.1 to 3.14). The numbers
// live here, apart from any WebGL code, so the build and the clearance tests read the same layout.
// A "wall frame" has x along the wall to the right of someone facing it, y up, and z out into the room.

import { seeded } from './kit.js';
import { ROOM_HALF_DEPTH, ROOM_HALF_WIDTH, type Point2 } from './layout.js';

export type WallName = 'back' | 'left' | 'right' | 'front';

export interface WallFrame {
  name: WallName;
  index: number;
  origin: Point2;
  /** `rotation.y` of the wall group. */
  turn: number;
  length: number;
  /** Unit vector from the wall toward the room centre. */
  inward: Point2;
}

export const WALLS: readonly WallFrame[] = [
  { name: 'back', index: 0, origin: { x: 0, z: -ROOM_HALF_DEPTH }, turn: 0, length: 19, inward: { x: 0, z: 1 } },
  { name: 'left', index: 1, origin: { x: -ROOM_HALF_WIDTH, z: 0 }, turn: Math.PI / 2, length: 18, inward: { x: 1, z: 0 } },
  { name: 'right', index: 2, origin: { x: ROOM_HALF_WIDTH, z: 0 }, turn: -Math.PI / 2, length: 18, inward: { x: -1, z: 0 } },
  { name: 'front', index: 3, origin: { x: 0, z: ROOM_HALF_DEPTH }, turn: Math.PI, length: 19, inward: { x: 0, z: -1 } },
];

export function wallByName(name: WallName): WallFrame {
  return WALLS.find((wall) => wall.name === name) as WallFrame;
}

/** A wall-frame point (x along the wall, z out of it) in world x and z. */
export function wallToWorld(wall: WallFrame, x: number, z: number): Point2 {
  const sin = Math.sin(wall.turn);
  const cos = Math.cos(wall.turn);
  return { x: x * cos + z * sin + wall.origin.x, z: -x * sin + z * cos + wall.origin.z };
}

/** The cut-away rule: a wall is drawn only while the camera is on its room side. */
export function wallVisible(wall: WallFrame, view: { x: number; z: number }): boolean {
  return (view.x - wall.origin.x) * wall.inward.x + (view.z - wall.origin.z) * wall.inward.z > 0;
}

export const RACKS_LEFT: readonly number[] = [7.3, 6.05, 4.8, -1.8, -3.05, -4.3, -5.55];
export const RACKS_RIGHT: readonly number[] = [-7.3, -6.05, 3.6, 4.85, 6.1, 7.35];
export const TAPE_MACHINES: readonly number[] = [-3.6, -1.2, 1.2];
export const LOCKER_COUNT = 6;
export const FRONT_DRUMS: readonly { x: number; z: number }[] = [
  { x: -6.1, z: 0.5 },
  { x: -6.85, z: 0.62 },
  { x: -6.45, z: 1.2 },
  { x: -7.7, z: 0.5 },
];
export const TROLLEY_OFFSET = { x: 7.4, z: 1.5 };

export interface Footprint {
  name: string;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

function footprint(name: string, wall: WallFrame, x0: number, x1: number, z0: number, z1: number): Footprint {
  const corners = [wallToWorld(wall, x0, z0), wallToWorld(wall, x1, z0), wallToWorld(wall, x0, z1), wallToWorld(wall, x1, z1)];
  const xs = corners.map((c) => c.x);
  const zs = corners.map((c) => c.z);
  return { name, x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
}

/** Floor-standing props as world rectangles, for clearance checks against the seats. */
export function floorFootprints(): Footprint[] {
  const back = wallByName('back');
  const left = wallByName('left');
  const right = wallByName('right');
  const front = wallByName('front');
  const list: Footprint[] = [];
  for (const x of RACKS_LEFT) list.push(footprint('rack', left, x - 0.58, x + 0.58, 0.03, 0.71));
  for (const x of RACKS_RIGHT) list.push(footprint('rack', right, x - 0.58, x + 0.58, 0.03, 0.71));
  for (const x of TAPE_MACHINES) list.push(footprint('tape machine', right, x - 1, x + 1, 0.03, 0.63));
  for (let i = 0; i < LOCKER_COUNT; i += 1) list.push(footprint('locker', front, 3.6 + i * 0.47 - 0.23, 3.6 + i * 0.47 + 0.23, 0.02, 0.52));
  for (const drum of FRONT_DRUMS) list.push(footprint('drum', front, drum.x - 0.31, drum.x + 0.31, drum.z - 0.31, drum.z + 0.31));
  list.push(footprint('breaker cabinet', back, -6.05, -4.95, 0, 0.26));
  for (const side of [-1, 1]) {
    const centre = wallToWorld(back, side * TROLLEY_OFFSET.x, TROLLEY_OFFSET.z);
    list.push({ name: 'trolley', x0: centre.x - 0.5, x1: centre.x + 0.5, z0: centre.z - 0.5, z1: centre.z + 0.5 });
  }
  for (const wall of [back, front]) {
    for (const side of [-1, 1]) list.push(footprint('corner column', wall, side * (wall.length / 2 - 0.275) - 0.275, side * (wall.length / 2 - 0.275) + 0.275, 0, 0.55));
  }
  return list;
}

export interface CableRun {
  wall: WallName;
  from: number;
  to: number;
  spread: number;
}

/** Floor cable runs between rack and tape machine positions (section 3.9 to 3.11). */
export const FLOOR_CABLE_RUNS: readonly CableRun[] = [
  ...[
    [7.3, 4.8],
    [-1.8, -5.55],
    [6.05, -3.05],
    [-4.3, -5.55],
  ].map(([from, to]) => ({ wall: 'left' as const, from: from as number, to: to as number, spread: 0.8 })),
  ...[
    [-7.3, -3.6],
    [-6.05, 3.6],
    [1.2, 6.1],
    [4.85, 7.35],
    [-1.2, 4.85],
  ].map(([from, to]) => ({ wall: 'right' as const, from: from as number, to: to as number, spread: 0.8 })),
  ...[
    [-5, 2.6],
    [1.5, -3],
  ].map(([from, to]) => ({ wall: 'front' as const, from: from as number, to: to as number, spread: 0.55 })),
];

export interface CablePath {
  wall: WallName;
  radius: number;
  /** Wall-frame points (x, y, z). */
  points: { x: number; y: number; z: number }[];
  grey: boolean;
}

/**
 * One floor cable: it leaves the wall, bows out across the floor, and returns. The bow is capped so every
 * cable stays well clear of the seats' hatch frames at a 16-seat table.
 */
export function floorCablePath(run: CableRun, random: () => number): CablePath {
  const radius = 0.024 + random() * 0.016;
  const points = [
    { x: run.from, y: 0.2, z: 0.72 },
    { x: run.from, y: radius, z: 0.86 },
  ];
  const steps = Math.max(3, Math.round(Math.abs(run.to - run.from) / 1.1));
  const reach = (0.55 + random() * 0.55) * run.spread;
  for (let i = 1; i < steps; i += 1) {
    const t = i / steps;
    points.push({
      x: run.from + (run.to - run.from) * t + (random() - 0.5) * 0.5,
      y: radius,
      z: 0.9 + Math.sin(t * Math.PI) * reach + (random() - 0.5) * 0.35,
    });
  }
  points.push({ x: run.to, y: radius, z: 0.86 }, { x: run.to, y: 0.2, z: 0.72 });
  return { wall: run.wall, radius, points, grey: random() >= 0.75 };
}

/** Every floor cable of the room, built with the same seeds the room uses. */
export function floorCablePaths(): CablePath[] {
  const paths: CablePath[] = [];
  for (const wall of WALLS) {
    const random = seeded(300 + wall.index);
    for (const run of FLOOR_CABLE_RUNS.filter((r) => r.wall === wall.name)) paths.push(floorCablePath(run, random));
  }
  return paths;
}

/** The point of a cable path in the world. */
export function cableWorldPoints(path: CablePath): Point2[] {
  const wall = wallByName(path.wall);
  return path.points.map((p) => wallToWorld(wall, p.x, p.z));
}
