// Camera maths shared by the scene and its tests (build/08 sections 2.3, 2.4, 7.1, 7.3, 7.4):
// field-of-view fitting for any aspect ratio, the automatic camera's goals, and the framing scale that
// keeps every seat on screen at any table size.

import { PerspectiveCamera, Vector3 } from 'three';
import { EYE_FOV } from './firstPerson.js';
import { seatPlaces } from './layout.js';

export const ORBIT_FOV = 48;
export const WIDER_DEG = 5;
export const USER_CAMERA_MS = 25_000;
export const SURVEILLANCE_POSITION = Object.freeze({ x: 0, y: 6.4, z: 12.6 });
export const SURVEILLANCE_TARGET = Object.freeze({ x: 0, y: 1.2, z: -1.5 });
export const MIN_DISTANCE = 4;
export const MAX_DISTANCE = 18;
/** Maximum polar angle: the camera cannot go under the floor. */
export const MAX_POLAR_ANGLE = 1.45;

const RAD = Math.PI / 180;

/** Keeps the horizontal view of a 1:1 screen on portrait screens. Result in degrees. */
export function fitFov(fov: number, aspect: number): number {
  return (2 * Math.atan(Math.tan((fov * RAD) / 2) / Math.min(1, aspect))) / RAD;
}

/** Widens the horizontal view by 5 degrees (capped at 170). Result is the vertical FOV in degrees. */
export function widenFov(fov: number, aspect: number): number {
  const across = Math.min(170, (2 * Math.atan(Math.tan((fov * RAD) / 2) * aspect)) / RAD + WIDER_DEG);
  return (2 * Math.atan(Math.tan((across * RAD) / 2) / aspect)) / RAD;
}

export function orbitFov(aspect: number): number {
  return widenFov(fitFov(ORBIT_FOV, aspect), aspect);
}

export function eyeFov(aspect: number): number {
  return widenFov(fitFov(EYE_FOV, aspect), aspect);
}

export interface CameraGoal {
  position: Vector3;
  target: Vector3;
  /** Ease rate per second. */
  rate: number;
}

export interface GroundPoint {
  x: number;
  z: number;
}

/** Outside and above the falling character's seat, looking at its hatch. */
export function voteOutGoal(p: GroundPoint): CameraGoal {
  const length = Math.hypot(p.x, p.z) || 1;
  return {
    position: new Vector3((p.x / length) * 7.6, 5.8, (p.z / length) * 7.6),
    target: new Vector3(0.85 * p.x, 0.2, 0.85 * p.z),
    rate: 3.8,
  };
}

/** Across the table from your own seat. */
export function findMeGoal(p: GroundPoint): CameraGoal {
  const length = Math.hypot(p.x, p.z) || 1;
  return {
    position: new Vector3((-p.x / length) * 5.6, 4.2, (-p.z / length) * 5.6),
    target: new Vector3(0.6 * p.x, 1.2, 0.6 * p.z),
    rate: 1.6,
  };
}

/** Where the points of one table must stay inside the frame. */
function framePoints(count: number): Vector3[] {
  const points: Vector3[] = [];
  for (const place of seatPlaces(count)) {
    for (const [dx, dz] of [
      [0.55, 0.55],
      [-0.55, 0.55],
      [0.55, -0.55],
      [-0.55, -0.55],
    ] as const) {
      points.push(new Vector3(place.x + dx, 0, place.z + dz));
    }
    // The name tag sits above the head.
    points.push(new Vector3(place.x, 2.7, place.z));
  }
  return points;
}

/** True when every point lies inside the central part of the view of a camera. */
export function pointsInView(camera: PerspectiveCamera, points: readonly Vector3[], limit: number): boolean {
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  const p = new Vector3();
  return points.every((point) => {
    p.copy(point).project(camera);
    return p.z < 1 && Math.abs(p.x) <= limit && Math.abs(p.y) <= limit;
  });
}

/**
 * How far to pull the surveillance camera back, along its own direction, so every seat of a table of
 * `count` fits on screen. 1 keeps the fixed surveillance pose; larger tables or narrow screens need more.
 */
export function framingScale(count: number, aspect: number): number {
  const camera = new PerspectiveCamera(orbitFov(aspect), aspect, 0.1, 100);
  const target = new Vector3(SURVEILLANCE_TARGET.x, SURVEILLANCE_TARGET.y, SURVEILLANCE_TARGET.z);
  const offset = new Vector3(SURVEILLANCE_POSITION.x, SURVEILLANCE_POSITION.y, SURVEILLANCE_POSITION.z).sub(target);
  const points = framePoints(count);
  for (let scale = 1; scale <= 2.4; scale += 0.02) {
    camera.position.copy(target).addScaledVector(offset, scale);
    camera.lookAt(target);
    if (pointsInView(camera, points, 0.94)) return Math.round(scale * 100) / 100;
  }
  return 2.4;
}

/** The surveillance pose for a table, pulled back by the framing scale. */
export function surveillanceGoal(count: number, aspect: number): CameraGoal {
  const scale = framingScale(count, aspect);
  const target = new Vector3(SURVEILLANCE_TARGET.x, SURVEILLANCE_TARGET.y, SURVEILLANCE_TARGET.z);
  const position = new Vector3(SURVEILLANCE_POSITION.x, SURVEILLANCE_POSITION.y, SURVEILLANCE_POSITION.z);
  position.sub(target).multiplyScalar(scale).add(target);
  return { position, target, rate: 1.6 };
}

