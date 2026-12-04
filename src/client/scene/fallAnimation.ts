// The plea and the fall (build/08 section 6.14, build/21). A vote-out is one continuous action: the
// plea (hands up in front of the chest, head shaking, hatch shut) for 2800 ms, then support is lost and
// one of five fall variants plays. Body and head motion is computed from keyframes in degrees, played
// as shape-preserving cubic Hermite curves, and converted to radians on output. The plea's arms are
// keyed as character-space directions instead (PLEAD_ARM_KEYS), because the supplied rigs' local bone
// axes differ from character axes; the rig aims its arm bones along them.
//
// Provenance: the PLEAD_TIMES / PLEAD_CLIP / PLEAD_ARM_KEYS keyframes were created for this project and
// are dedicated to the public domain under CC0 1.0 (see assets/pleading-animation-LICENSE.txt). The
// fall clips are original authored animation as well; no motion-capture or third-party animation packs
// are used.

import { Euler, Vector3 } from 'three';
import { REST_LOWER_LEFT, REST_UPPER_LEFT } from './talkingAnimation.js';
import { CHARACTER_GONE_MS, DROP_DELAY_MS, DROP_DURATION_MS } from './timeline.js';

export const CHANNELS = [
  'pelvisPitch',
  'pelvisRoll',
  'pelvisYaw',
  'chestPitch',
  'chestRoll',
  'chestYaw',
  'head',
  'headYaw',
  'headRoll',
  'shoulderL',
  'shoulderR',
  'outL',
  'outR',
  'twistL',
  'twistR',
  'elbowL',
  'elbowR',
  'wristL',
  'wristR',
  'hipL',
  'hipR',
  'kneeL',
  'kneeR',
  'ankleL',
  'ankleR',
] as const;

export type Channel = (typeof CHANNELS)[number];
export type FallVariant = 'forward' | 'backward' | 'left' | 'right' | 'vertical';
export const FALL_VARIANTS: readonly FallVariant[] = ['forward', 'backward', 'left', 'right', 'vertical'];

/** Every channel in radians. */
export type FallPose = Record<Channel, number>;

export const PLEAD_TO_FALL_MS = 420;
export const POSE_BLEND_MS = 250;
export const DEG = Math.PI / 180;

/** A cubic Hermite curve with shape-preserving slopes. Sampling clamps, so the curve holds its end value. */
export class Curve {
  private readonly slopes: number[];

  constructor(
    private readonly times: readonly number[],
    private readonly values: readonly number[],
  ) {
    const n = values.length;
    this.slopes = new Array<number>(n).fill(0);
    const rate = (i: number): number => ((values[i + 1] as number) - (values[i] as number)) / ((times[i + 1] as number) - (times[i] as number));
    for (let i = 1; i < n - 1; i += 1) {
      const before = rate(i - 1);
      const after = rate(i);
      this.slopes[i] = before * after <= 0 ? 0 : Math.sign(before) * Math.min(Math.abs(before), Math.abs(after));
    }
  }

  private segment(t: number): number {
    const last = this.times.length - 2;
    let i = 0;
    while (i < last && t >= (this.times[i + 1] as number)) i += 1;
    return i;
  }

  sample(t: number): number {
    const i = this.segment(t);
    const t0 = this.times[i] as number;
    const t1 = this.times[i + 1] as number;
    const h = t1 - t0;
    const u = Math.min(1, Math.max(0, (t - t0) / h));
    const u2 = u * u;
    const u3 = u2 * u;
    return (
      (2 * u3 - 3 * u2 + 1) * (this.values[i] as number) +
      (u3 - 2 * u2 + u) * h * (this.slopes[i] as number) +
      (-2 * u3 + 3 * u2) * (this.values[i + 1] as number) +
      (u3 - u2) * h * (this.slopes[i + 1] as number)
    );
  }

  /** Derivative per second, by central difference over +-1 ms. */
  slope(t: number): number {
    return (this.sample(t + 0.001) - this.sample(t - 0.001)) / 0.002;
  }
}

const PLEAD_UNITS = [0, 0.1, 0.22, 0.34, 0.44, 0.55, 0.66, 0.78, 0.88, 1];
/** Plea key times in seconds. */
export const PLEAD_TIMES: readonly number[] = PLEAD_UNITS.map((u) => u * (DROP_DELAY_MS / 1000));

/**
 * Plea keyframes in degrees for the body and head. Channels not listed are 0: the arm channels stay 0
 * through the plea, because the arms follow PLEAD_ARM_KEYS.
 */
export const PLEAD_CLIP: Readonly<Partial<Record<Channel, readonly number[]>>> = {
  chestPitch: [0, 2, 5, 8, 7, 9, 9, 10, 11, 12],
  chestYaw: [0, 0, -2, 2, -2, 1, 0, 0, 0, 0],
  head: [0, -3, -9, -7, -11, -8, -10, -9, -11, -13],
  headYaw: [0, 0, -10, 12, -12, 7, -2, 0, 0, 0],
  headRoll: [0, 0, -2, 3, -3, 2, -1, 0, 0, 0],
};

export type Direction = readonly [number, number, number];

/**
 * One plea arm key for the character's LEFT arm; the right arm mirrors x. Directions are unnormalised,
 * in chest space: character space (+x the character's left, +y up, +z forward) turned with the chest's
 * lean, so the hands stay in front of the chest while it bows.
 */
export interface PleadArmKey {
  /** Upper arm, shoulder to elbow. */
  upper: Direction;
  /** Forearm, elbow to wrist. */
  lower: Direction;
  /** Hand, wrist to middle knuckle. Applied with `handAim`. */
  hand: Direction;
  /** 0 keeps the wrist as it is at rest; 1 points the hand along `hand`. */
  handAim: number;
  /** The fallback figure's one-piece arm, shoulder pivot to hand. */
  figure: Direction;
}

const PLEAD_REST: PleadArmKey = {
  upper: [REST_UPPER_LEFT.x, REST_UPPER_LEFT.y, REST_UPPER_LEFT.z],
  lower: [REST_LOWER_LEFT.x, REST_LOWER_LEFT.y, REST_LOWER_LEFT.z],
  hand: [REST_LOWER_LEFT.x, REST_LOWER_LEFT.y, REST_LOWER_LEFT.z],
  handAim: 0,
  // The fallback figure's idle left arm (IDLE_LEFT in character.ts).
  figure: [0.25, -1, 0.15],
};
/** On the way up: elbows swing forward and out, forearms come forward before they turn in. */
const PLEAD_RISE: PleadArmKey = { upper: [0.29, -1, 0.45], lower: [0.04, -0.45, 0.9], hand: [0.02, -0.3, 0.95], handAim: 0.5, figure: [0.1, -0.5, 0.86] };
/** Hands up: elbows forward and outside the shoulders, forearms rising inward, hands up and forward, palms facing. */
const PLEAD_UP: PleadArmKey = { upper: [0.28, -1, 0.95], lower: [-0.52, 0.35, 0.78], hand: [-0.2, 0.7, 0.71], handAim: 1, figure: [-0.42, 0.12, 0.9] };
/** The low point of a pump: forearms and hands dip about 11 degrees and push a little forward. */
const PLEAD_DOWN: PleadArmKey = { upper: [0.28, -1, 1.03], lower: [-0.5, 0.16, 0.85], hand: [-0.2, 0.5, 0.86], handAim: 1, figure: [-0.4, -0.05, 0.92] };
/** The last appeal, held into support loss: hands a little higher. */
const PLEAD_FINAL: PleadArmKey = { upper: [0.28, -1, 0.98], lower: [-0.5, 0.42, 0.76], hand: [-0.2, 0.76, 0.65], handAim: 1, figure: [-0.42, 0.2, 0.88] };

/** Plea arm keys at PLEAD_TIMES: rest, rise, then up and down three times (three pumps), then the last appeal. */
export const PLEAD_ARM_KEYS: readonly PleadArmKey[] = [
  PLEAD_REST,
  PLEAD_RISE,
  PLEAD_UP,
  PLEAD_DOWN,
  PLEAD_UP,
  PLEAD_DOWN,
  PLEAD_UP,
  PLEAD_DOWN,
  PLEAD_UP,
  PLEAD_FINAL,
];

/** Fall key times in seconds relative to support loss; the keys before 0 only shape the slopes. */
export const FALL_TIMES: readonly number[] = [-0.75, -0.12, 0, 0.08, 0.17, 0.28, 0.42, 0.62, 0.88, 1.16, 1.45];

type Clip = Partial<Record<Channel, readonly number[]>>;

export const FALL_CLIPS: Readonly<Record<FallVariant, Clip>> = {
  forward: {
    pelvisPitch: [0, 0, 0, -3, -7, -10, -11, -7, -3, 0, 2],
    chestPitch: [0, 1, 2, 6, 16, 26, 30, 24, 16, 9, 5],
    chestYaw: [0, 0, 0, 1, 3, 5, 4, 2, 0, -1, 0],
    head: [0, 4, 5, 2, -6, -11, -8, 0, 7, 11, 12],
    shoulderL: [0, 0, 0, -4, 13, 44, 85, 114, 125, 116, 104],
    shoulderR: [0, 0, 0, -3, 6, 30, 72, 103, 121, 118, 107],
    outL: [0, 0, 0, 3, 9, 14, 11, 7, 4, 3, 3],
    outR: [0, 0, 0, 2, 6, 11, 10, 7, 5, 4, 3],
    twistL: [0, 0, 0, 0, -4, -9, -12, -9, -4, 0, 0],
    twistR: [0, 0, 0, 0, 3, 7, 9, 7, 3, 0, 0],
    elbowL: [0, 2, 3, 7, 22, 55, 78, 73, 53, 36, 28],
    elbowR: [0, 2, 3, 5, 14, 42, 68, 75, 60, 42, 30],
    wristL: [0, 0, 0, -4, -9, -14, -10, 3, 10, 5, 0],
    wristR: [0, 0, 0, -3, -7, -12, -9, 1, 8, 4, 0],
    hipL: [0, 0, 1, 9, 24, 38, 40, 29, 17, 10, 6],
    hipR: [0, 0, 0, 5, 15, 29, 37, 32, 20, 12, 7],
    kneeL: [0, 1, 3, 17, 39, 61, 67, 57, 41, 28, 22],
    kneeR: [0, 1, 2, 10, 28, 48, 63, 61, 47, 33, 25],
    ankleL: [0, 0, 0, -4, -10, -16, -12, -4, 5, 10, 12],
    ankleR: [0, 0, 0, -2, -7, -12, -11, -4, 4, 9, 12],
  },
  backward: {
    pelvisPitch: [0, 0, -1, 3, 7, 11, 13, 10, 6, 2, 0],
    chestPitch: [0, 0, 0, -3, -9, -15, -13, -5, 5, 12, 14],
    chestYaw: [0, 0, 0, -1, -3, -4, -2, 1, 2, 1, 0],
    head: [0, 2, 2, -3, -11, -18, -12, 1, 11, 15, 14],
    shoulderL: [0, 0, 0, 5, 24, 49, 82, 109, 124, 120, 108],
    shoulderR: [0, 0, 0, 2, 17, 41, 77, 104, 120, 121, 110],
    outL: [0, 0, 0, 4, 12, 17, 15, 10, 6, 4, 3],
    outR: [0, 0, 0, 3, 9, 15, 15, 11, 7, 4, 3],
    elbowL: [0, 0, 1, 3, 10, 28, 47, 64, 69, 52, 35],
    elbowR: [0, 0, 1, 2, 7, 21, 42, 59, 67, 54, 38],
    wristL: [0, 0, 0, -4, -12, -19, -14, -3, 7, 8, 3],
    wristR: [0, 0, 0, -2, -9, -16, -13, -4, 5, 7, 3],
    hipL: [0, 0, 0, 4, 13, 29, 43, 42, 29, 17, 9],
    hipR: [0, 0, 0, 7, 22, 39, 48, 38, 24, 14, 8],
    kneeL: [0, 0, 1, 7, 19, 36, 52, 61, 51, 35, 26],
    kneeR: [0, 0, 1, 11, 28, 46, 59, 56, 43, 31, 24],
    ankleL: [0, 0, 0, 3, 8, 11, 6, -3, -4, 3, 9],
    ankleR: [0, 0, 0, 4, 10, 12, 4, -4, -3, 4, 10],
  },
  left: {
    pelvisPitch: [0, 0, 0, -1, -3, -5, -5, -3, 0, 1, 1],
    pelvisRoll: [0, 0, 0, 2, 5, 8, 9, 7, 4, 2, 1],
    pelvisYaw: [0, 0, 0, 0, 2, 5, 7, 7, 5, 3, 2],
    chestPitch: [0, 0, 1, 3, 7, 12, 16, 17, 13, 9, 7],
    chestRoll: [0, 0, 0, -1, -4, -7, -8, -6, -3, -1, 0],
    chestYaw: [0, 0, 0, 0, -1, -4, -7, -8, -5, -2, 0],
    head: [0, 2, 3, 2, -2, -8, -6, 1, 7, 10, 10],
    shoulderL: [0, 0, 0, 3, 20, 49, 87, 121, 137, 129, 115],
    shoulderR: [0, 0, 0, -4, 1, 15, 53, 87, 108, 114, 105],
    outL: [0, 0, 0, 4, 11, 14, 10, 6, 4, 3, 2],
    outR: [0, 0, 0, 3, 9, 14, 13, 9, 5, 3, 2],
    elbowL: [0, 1, 2, 7, 21, 41, 52, 49, 43, 34, 28],
    elbowR: [0, 1, 2, 5, 14, 34, 59, 78, 72, 50, 34],
    wristL: [0, 0, 0, -4, -12, -15, -7, 6, 11, 5, 0],
    wristR: [0, 0, 0, -2, -6, -10, -9, -2, 5, 4, 0],
    hipL: [0, 0, 0, 2, 8, 18, 24, 22, 16, 10, 7],
    hipR: [0, 0, 0, 9, 29, 45, 49, 36, 22, 13, 8],
    kneeL: [0, 0, 1, 7, 19, 33, 44, 49, 39, 28, 22],
    kneeR: [0, 0, 1, 16, 41, 66, 73, 63, 44, 29, 22],
    ankleL: [0, 0, 0, -2, -5, -8, -3, 3, 8, 11, 12],
    ankleR: [0, 0, 0, -4, -11, -17, -10, 0, 6, 10, 12],
  },
  right: {
    pelvisPitch: [0, 0, 0, -2, -4, -7, -8, -5, -1, 1, 1],
    pelvisRoll: [0, 0, 0, -2, -5, -8, -9, -6, -3, -1, 0],
    pelvisYaw: [0, 0, 0, -1, -3, -7, -10, -9, -6, -3, -1],
    chestPitch: [0, 1, 1, 4, 10, 19, 23, 19, 13, 9, 6],
    chestRoll: [0, 0, 0, 1, 4, 7, 8, 6, 3, 1, 0],
    chestYaw: [0, 0, 0, 0, 2, 5, 8, 9, 6, 3, 0],
    head: [0, 3, 4, 2, -4, -9, -6, 2, 8, 11, 11],
    shoulderL: [0, 0, 0, -3, 4, 21, 62, 94, 111, 116, 106],
    shoulderR: [0, 0, 0, 5, 27, 57, 93, 126, 138, 128, 113],
    outL: [0, 0, 0, 2, 7, 12, 13, 9, 5, 3, 2],
    outR: [0, 0, 0, 3, 9, 13, 11, 7, 4, 3, 2],
    elbowL: [0, 1, 2, 6, 19, 43, 68, 79, 64, 43, 31],
    elbowR: [0, 1, 2, 8, 26, 49, 58, 51, 42, 33, 26],
    wristL: [0, 0, 0, -2, -7, -11, -8, 0, 5, 4, 0],
    wristR: [0, 0, 0, -5, -13, -16, -6, 7, 10, 4, 0],
    hipL: [0, 0, 0, 10, 31, 46, 45, 32, 19, 11, 7],
    hipR: [0, 0, 0, 3, 9, 20, 30, 27, 18, 11, 7],
    kneeL: [0, 0, 2, 18, 44, 68, 70, 58, 40, 28, 22],
    kneeR: [0, 0, 1, 8, 23, 40, 51, 51, 38, 27, 21],
    ankleL: [0, 0, 0, -5, -12, -16, -8, 1, 7, 11, 12],
    ankleR: [0, 0, 0, -2, -6, -9, -3, 3, 8, 11, 12],
  },
  vertical: {
    pelvisPitch: [0, 0, 0, -1, -4, -7, -8, -6, -3, 0, 1],
    chestPitch: [0, 0, 1, 2, 5, 10, 16, 19, 16, 10, 7],
    chestYaw: [0, 0, 0, 0, 0, -2, -3, -2, 0, 1, 0],
    head: [0, 4, 5, 4, 2, -5, -10, -5, 4, 10, 12],
    shoulderL: [0, 0, 0, -2, -4, 7, 45, 88, 117, 123, 111],
    shoulderR: [0, 0, 0, -1, -3, 3, 35, 76, 110, 121, 112],
    outL: [0, 0, 0, 1, 3, 7, 12, 11, 7, 4, 2],
    outR: [0, 0, 0, 1, 2, 5, 10, 12, 8, 4, 2],
    elbowL: [0, 0, 1, 3, 7, 18, 42, 66, 72, 52, 34],
    elbowR: [0, 0, 1, 2, 5, 13, 33, 57, 69, 56, 37],
    wristL: [0, 0, 0, -1, -4, -9, -13, -8, 4, 7, 2],
    wristR: [0, 0, 0, -1, -3, -7, -11, -9, 2, 6, 2],
    hipL: [0, 0, 0, 5, 15, 29, 38, 34, 22, 13, 8],
    hipR: [0, 0, 0, 4, 12, 24, 34, 34, 24, 14, 8],
    kneeL: [0, 0, 1, 10, 25, 45, 61, 62, 47, 32, 24],
    kneeR: [0, 0, 1, 8, 21, 38, 56, 62, 50, 34, 25],
    ankleL: [0, 0, 0, -3, -8, -13, -11, -3, 5, 10, 12],
    ankleR: [0, 0, 0, -2, -6, -10, -10, -4, 4, 9, 12],
  },
};

type CurveSet = Record<Channel, Curve>;

function buildCurves(times: readonly number[], clip: Clip): CurveSet {
  const zeros = times.map(() => 0);
  const set = {} as CurveSet;
  for (const channel of CHANNELS) set[channel] = new Curve(times, clip[channel] ?? zeros);
  return set;
}

const PLEAD_CURVES = buildCurves(PLEAD_TIMES, PLEAD_CLIP);
const FALL_CURVES: Record<FallVariant, CurveSet> = {
  forward: buildCurves(FALL_TIMES, FALL_CLIPS.forward),
  backward: buildCurves(FALL_TIMES, FALL_CLIPS.backward),
  left: buildCurves(FALL_TIMES, FALL_CLIPS.left),
  right: buildCurves(FALL_TIMES, FALL_CLIPS.right),
  vertical: buildCurves(FALL_TIMES, FALL_CLIPS.vertical),
};

type DirectionCurves = readonly [Curve, Curve, Curve];

function directionCurves(pick: (key: PleadArmKey) => Direction): DirectionCurves {
  const axis = (i: number): Curve => new Curve(PLEAD_TIMES, PLEAD_ARM_KEYS.map((key) => pick(key)[i] as number));
  return [axis(0), axis(1), axis(2)];
}

const PLEAD_ARM_CURVES = {
  upper: directionCurves((key) => key.upper),
  lower: directionCurves((key) => key.lower),
  hand: directionCurves((key) => key.hand),
  figure: directionCurves((key) => key.figure),
  handAim: new Curve(PLEAD_TIMES, PLEAD_ARM_KEYS.map((key) => key.handAim)),
};

/** The plea's arm directions at one moment: unit vectors in chest space, the right arm mirroring the left. */
export interface PleadArms {
  upperL: Vector3;
  upperR: Vector3;
  lowerL: Vector3;
  lowerR: Vector3;
  handL: Vector3;
  handR: Vector3;
  /** 0 keeps the wrists as at rest; 1 points the hands along handL/handR. */
  handAim: number;
  /** The fallback figure's arms, shoulder pivot to hand. */
  figureL: Vector3;
  figureR: Vector3;
}

export function createPleadArms(): PleadArms {
  return {
    upperL: new Vector3(),
    upperR: new Vector3(),
    lowerL: new Vector3(),
    lowerR: new Vector3(),
    handL: new Vector3(),
    handR: new Vector3(),
    handAim: 0,
    figureL: new Vector3(),
    figureR: new Vector3(),
  };
}

function sampleDirection(curves: DirectionCurves, t: number, left: Vector3, right: Vector3): void {
  left.set(curves[0].sample(t), curves[1].sample(t), curves[2].sample(t)).normalize();
  right.set(-left.x, left.y, left.z);
}

/** The plea's arms `elapsedMs` after the plea began; past 2800 ms they hold the last appeal. */
export function samplePleadArms(elapsedMs: number, out: PleadArms = createPleadArms()): PleadArms {
  const t = Math.min(DROP_DELAY_MS, Math.max(0, elapsedMs)) / 1000;
  sampleDirection(PLEAD_ARM_CURVES.upper, t, out.upperL, out.upperR);
  sampleDirection(PLEAD_ARM_CURVES.lower, t, out.lowerL, out.lowerR);
  sampleDirection(PLEAD_ARM_CURVES.hand, t, out.handL, out.handR);
  sampleDirection(PLEAD_ARM_CURVES.figure, t, out.figureL, out.figureR);
  out.handAim = Math.min(1, Math.max(0, PLEAD_ARM_CURVES.handAim.sample(t)));
  return out;
}

export function fallVariantForSeat(seat: number): FallVariant {
  return FALL_VARIANTS[((seat % 5) + 5) % 5] as FallVariant;
}

export function createFallPose(): FallPose {
  const pose = {} as FallPose;
  for (const channel of CHANNELS) pose[channel] = 0;
  return pose;
}

export interface FallSample {
  pose: FallPose;
  /** Height of the whole character: 0 until support is lost, then -10 d^2. */
  height: number;
  /** Blend from the pose the character was in into the clip: smoothstep over the first 250 ms. */
  blend: number;
  /** True from support loss (2800 ms) until the character is hidden. */
  dropping: boolean;
  /** True once the fall has finished and the character is hidden. */
  gone: boolean;
  /** The plea's arm directions: live during the plea, held at the last appeal from support loss on. */
  arms: PleadArms;
  /**
   * How far the arms have been handed from the plea to the fall clip: 0 through the plea, then
   * smoothstep from 0 to 1 over the PLEAD_TO_FALL_MS after support loss.
   */
  armHandoff: number;
}

function smooth(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}

/** The pose `elapsedMs` after the plea began, for the fall variant fixed by the seat. */
export function sampleFallPose(
  elapsedMs: number,
  variant: FallVariant,
  out: FallPose = createFallPose(),
  arms: PleadArms = createPleadArms(),
): FallSample {
  const elapsed = Math.max(0, elapsedMs);
  const falls = FALL_CURVES[variant];
  const blend = smooth(elapsed / POSE_BLEND_MS);
  samplePleadArms(elapsed, arms);
  if (elapsed < DROP_DELAY_MS) {
    const t = elapsed / 1000;
    for (const channel of CHANNELS) out[channel] = PLEAD_CURVES[channel].sample(t) * DEG;
    return { pose: out, height: 0, blend, dropping: false, gone: false, arms, armHandoff: 0 };
  }
  const since = elapsed - DROP_DELAY_MS;
  if (since < PLEAD_TO_FALL_MS) {
    const j = since / PLEAD_TO_FALL_MS;
    const j2 = j * j;
    const j3 = j2 * j;
    const h00 = 2 * j3 - 3 * j2 + 1;
    const h01 = -2 * j3 + 3 * j2;
    const h11 = j3 - j2;
    const target = PLEAD_TO_FALL_MS / 1000;
    for (const channel of CHANNELS) {
      const takeoff = PLEAD_CURVES[channel].sample(DROP_DELAY_MS / 1000);
      const curve = falls[channel];
      out[channel] = (h00 * takeoff + h01 * curve.sample(target) + h11 * target * curve.slope(target)) * DEG;
    }
  } else {
    const t = since / 1000;
    for (const channel of CHANNELS) out[channel] = falls[channel].sample(t) * DEG;
  }
  const d = Math.min(1, since / DROP_DURATION_MS);
  return {
    pose: out,
    height: -10 * d * d,
    blend,
    dropping: true,
    gone: elapsed >= CHARACTER_GONE_MS,
    arms,
    armHandoff: smooth(since / PLEAD_TO_FALL_MS),
  };
}

export type BoneName =
  | 'pelvis'
  | 'spine_01'
  | 'spine_02'
  | 'spine_03'
  | 'neck_01'
  | 'Head'
  | 'clavicle_l'
  | 'clavicle_r'
  | 'upperarm_l'
  | 'upperarm_r'
  | 'lowerarm_l'
  | 'lowerarm_r'
  | 'hand_l'
  | 'hand_r'
  | 'thigh_l'
  | 'thigh_r'
  | 'calf_l'
  | 'calf_r'
  | 'foot_l'
  | 'foot_r';

/** The bones the fall drives. */
export const FALL_BONES: readonly BoneName[] = [
  'pelvis',
  'spine_01',
  'spine_02',
  'spine_03',
  'neck_01',
  'Head',
  'clavicle_l',
  'clavicle_r',
  'upperarm_l',
  'upperarm_r',
  'lowerarm_l',
  'lowerarm_r',
  'hand_l',
  'hand_r',
  'thigh_l',
  'thigh_r',
  'calf_l',
  'calf_r',
  'foot_l',
  'foot_r',
];

/** The bones the plea aims along PLEAD_ARM_KEYS instead of rotating them by channels. */
export const PLEAD_ARM_BONES: readonly BoneName[] = ['upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r', 'hand_l', 'hand_r'];

export type EulerTriple = readonly [number, number, number];

/** Each bone's rotation as Euler angles (order 'YXZ'), multiplied onto the bone's rest rotation. */
export function fallBoneEulers(pose: FallPose): Record<BoneName, EulerTriple> {
  const p = pose;
  return {
    pelvis: [p.pelvisPitch, p.pelvisYaw, p.pelvisRoll],
    spine_01: [0.35 * p.chestPitch, 0.25 * p.chestYaw, 0.35 * p.chestRoll],
    spine_02: [0.35 * p.chestPitch, 0.35 * p.chestYaw, 0.35 * p.chestRoll],
    spine_03: [0.3 * p.chestPitch, 0.4 * p.chestYaw, 0.3 * p.chestRoll],
    neck_01: [0.45 * p.head, 0.35 * p.headYaw - 0.25 * p.chestYaw, 0.45 * p.headRoll - 0.2 * p.chestRoll],
    Head: [0.55 * p.head, 0.65 * p.headYaw - 0.15 * p.chestYaw, 0.55 * p.headRoll - 0.1 * p.chestRoll],
    clavicle_l: [0, 0, 0.12 * p.outL],
    clavicle_r: [0, 0, -0.12 * p.outR],
    upperarm_l: [p.shoulderL, p.twistL, p.outL],
    upperarm_r: [p.shoulderR, p.twistR, -p.outR],
    lowerarm_l: [p.elbowL, 0, 0],
    lowerarm_r: [p.elbowR, 0, 0],
    hand_l: [p.wristL, 0, 0],
    hand_r: [p.wristR, 0, 0],
    thigh_l: [-p.hipL, 0, 0],
    thigh_r: [-p.hipR, 0, 0],
    calf_l: [p.kneeL, 0, 0],
    calf_r: [p.kneeR, 0, 0],
    foot_l: [p.ankleL, 0, 0],
    foot_r: [p.ankleR, 0, 0],
  };
}

export interface LimbDirections {
  armL: Vector3;
  armR: Vector3;
  legL: Vector3;
  legR: Vector3;
  headPitch: number;
  headRoll: number;
}

/**
 * Limb directions for the procedural fallback figure (character space, +z forward). The character's
 * left arm hangs at +x and its right arm at -x; a positive `out` swings the arm away from the body and
 * a positive shoulder angle swings it forward. With `arms`, the arms follow the plea's figure
 * directions, handed over to the channel directions by `handoff` (0 is all plea, 1 all fall).
 */
export function fallLimbDirections(pose: FallPose, arms: PleadArms | null = null, handoff = 1): LimbDirections {
  const arm = (sign: number, shoulder: number, out: number): Vector3 =>
    new Vector3(0.2 * sign, -1, 0.08).normalize().applyEuler(new Euler(-shoulder, 0, sign * out));
  const leg = (hip: number): Vector3 => new Vector3(0, -1, 0).applyEuler(new Euler(-hip, 0, 0));
  let armL = arm(1, pose.shoulderL, pose.outL);
  let armR = arm(-1, pose.shoulderR, pose.outR);
  if (arms !== null && handoff < 1) {
    const w = Math.max(0, handoff);
    armL = arms.figureL.clone().lerp(armL, w).normalize();
    armR = arms.figureR.clone().lerp(armR, w).normalize();
  }
  return {
    armL,
    armR,
    legL: leg(pose.hipL),
    legR: leg(pose.hipR),
    headPitch: pose.head,
    headRoll: pose.headRoll,
  };
}
