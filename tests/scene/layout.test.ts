// 06-scene-and-audio: seat layout, hatch clearance, props, and camera framing for every table size.
import { describe, expect, it } from 'vitest';
import { framingScale, surveillanceGoal, fitFov, widenFov, orbitFov, eyeFov } from '../../src/client/scene/cameraMath.js';
import {
  HATCH_FRAME_SIDE,
  MAX_SEATS,
  MIN_SEATS,
  ROOM_HALF_DEPTH,
  ROOM_HALF_WIDTH,
  hatchFrameCorners,
  hatchHoleCorners,
  minFrameGap,
  pointInsideAnyFrame,
  polygonGap,
  polygonsOverlap,
  seatPlace,
  seatPlaces,
  seatRadius,
  tableRadius,
  terminalRadius,
  type Point2,
} from '../../src/client/scene/layout.js';
import { cableWorldPoints, floorCablePaths, floorFootprints, wallVisible, WALLS } from '../../src/client/scene/roomLayout.js';

const COUNTS = Array.from({ length: MAX_SEATS - MIN_SEATS + 1 }, (_, i) => MIN_SEATS + i);

describe('seat layout', () => {
  it('puts seat 0 on +z, numbers seats toward -x, and turns every character toward the table centre', () => {
    for (const count of COUNTS) {
      const zero = seatPlace(0, count);
      expect(zero.x).toBeCloseTo(0, 9);
      expect(zero.z).toBeCloseTo(seatRadius(count), 9);
      const one = seatPlace(1, count);
      expect(one.x).toBeLessThan(0);
      for (const place of seatPlaces(count)) {
        // A character's local +z, turned by its heading, points at the centre.
        const forward = { x: Math.sin(place.heading), z: Math.cos(place.heading) };
        expect(forward.x).toBeCloseTo(-place.radial.x, 9);
        expect(forward.z).toBeCloseTo(-place.radial.z, 9);
      }
    }
  });

  it('keeps every neighbouring 1.54 m hatch frame apart with positive clearance, for every count 4 to 16', () => {
    for (const count of COUNTS) {
      const gap = minFrameGap(count);
      expect(gap, `${count} seats`).toBeGreaterThan(0.02);
      const frames = seatPlaces(count).map(hatchFrameCorners);
      for (let i = 0; i < frames.length; i += 1) {
        for (let j = i + 1; j < frames.length; j += 1) {
          expect(polygonsOverlap(frames[i] as Point2[], frames[j] as Point2[]), `${count} seats: ${i} and ${j}`).toBe(false);
        }
      }
    }
  });

  it('detects overlapping frames (contrast): a smaller circle than the bound would collide', () => {
    const a = seatPlace(0, 16);
    const squeezed = { ...seatPlace(1, 16), x: a.x + 1, z: a.z };
    expect(polygonsOverlap(hatchFrameCorners(a), hatchFrameCorners(squeezed))).toBe(true);
    expect(polygonGap(hatchFrameCorners(a), hatchFrameCorners(squeezed))).toBe(0);
  });

  it('aligns each floor opening inside its frame, with the table edge 0.85 m short of every character', () => {
    for (const count of COUNTS) {
      expect(seatRadius(count) - tableRadius(count)).toBeCloseTo(0.85, 9);
      expect(tableRadius(count) - terminalRadius(count)).toBeCloseTo(0.3, 9);
      for (const place of seatPlaces(count)) {
        const hole = hatchHoleCorners(place);
        const frame = hatchFrameCorners(place);
        expect(hole).toHaveLength(4);
        const side = Math.hypot(hole[1]!.x - hole[0]!.x, hole[1]!.z - hole[0]!.z);
        expect(side).toBeCloseTo(1.3, 9);
        expect(Math.hypot(frame[1]!.x - frame[0]!.x, frame[1]!.z - frame[0]!.z)).toBeCloseTo(HATCH_FRAME_SIDE, 9);
        // The table, its terminals, and every frame stay inside the room.
        for (const corner of frame) {
          expect(Math.abs(corner.x)).toBeLessThan(ROOM_HALF_WIDTH - 1);
          expect(Math.abs(corner.z)).toBeLessThan(ROOM_HALF_DEPTH - 1);
        }
      }
    }
  });

  it('keeps floor-standing props and every floor cable clear of the hatch frames at every table size', () => {
    const footprints = floorFootprints();
    const cables = floorCablePaths();
    expect(footprints.length).toBeGreaterThan(20);
    expect(cables.length).toBeGreaterThan(8);
    for (const count of COUNTS) {
      for (const f of footprints) {
        // Sample the footprint's corners and edge midpoints.
        const points: Point2[] = [];
        for (const x of [f.x0, (f.x0 + f.x1) / 2, f.x1]) for (const z of [f.z0, (f.z0 + f.z1) / 2, f.z1]) points.push({ x, z });
        for (const p of points) expect(pointInsideAnyFrame(p, count, 0.1), `${f.name} at ${count} seats`).toBe(false);
      }
      for (const cable of cables) {
        for (const p of cableWorldPoints(cable)) expect(pointInsideAnyFrame(p, count, 0.1), `cable at ${count} seats`).toBe(false);
      }
    }
  });
});

describe('the cut-away rule', () => {
  it('hides a wall exactly when the camera is outside it', () => {
    const [back, left, right, front] = WALLS;
    const camera = { x: 0, z: 12.6 };
    expect(wallVisible(back!, camera)).toBe(true);
    expect(wallVisible(front!, camera)).toBe(false);
    expect(wallVisible(left!, camera)).toBe(true);
    expect(wallVisible(right!, camera)).toBe(true);
    expect(wallVisible(front!, { x: 0, z: 8 })).toBe(true);
    expect(wallVisible(left!, { x: -12, z: 0 })).toBe(false);
  });
});

describe('field of view and framing', () => {
  it('reproduces the documented orbit and eye fields of view', () => {
    const cases: [number, number, number, number][] = [
      [16 / 9, 51.9, 70.73, 81.72],
      [16 / 10, 52.0, 70.66, 75.93],
      [4 / 3, 52.27, 70.67, 66.39],
      [21 / 9, 51.84, 71.16, 97.18],
    ];
    for (const [aspect, orbit, eye, across] of cases) {
      expect(orbitFov(aspect)).toBeCloseTo(orbit, 1);
      expect(eyeFov(aspect)).toBeCloseTo(eye, 1);
      const horizontal = (2 * Math.atan(Math.tan((orbitFov(aspect) * Math.PI) / 360) * aspect) * 180) / Math.PI;
      expect(horizontal).toBeCloseTo(across, 1);
    }
    expect(fitFov(48, 0.5)).toBeGreaterThan(48);
    expect(widenFov(48, 16 / 9)).toBeGreaterThan(48);
  });

  it('keeps the fixed surveillance pose for a small table and pulls back so every seat fits a 16-seat table on any screen', () => {
    expect(framingScale(4, 16 / 9)).toBe(1);
    for (const aspect of [21 / 9, 16 / 9, 4 / 3, 1, 9 / 16]) {
      let previous = 0;
      for (const count of COUNTS) {
        const scale = framingScale(count, aspect);
        expect(scale, `${count} seats at ${aspect}`).toBeLessThan(2.4);
        expect(scale).toBeGreaterThanOrEqual(previous);
        previous = scale;
      }
    }
    expect(framingScale(16, 9 / 16)).toBeGreaterThan(framingScale(16, 16 / 9));
    const goal = surveillanceGoal(16, 9 / 16);
    expect(goal.position.y).toBeGreaterThan(6.4);
  });
});
