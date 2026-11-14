// Deterministic talking generator (build/08 section 6.10). It is not synchronised to any audio or
// text: a phrase clock turns a per-character phase and elapsed seconds into mouth shapes, arm
// gestures, and a small head motion. Same inputs always give the same pose, whatever the frame rate.

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface TalkingPose {
  /** Jaw opening 0..1. */
  mouth: number;
  /** Lip spread, negative when pursed. */
  spread: number;
  round: number;
  /** Lips pressed together. */
  press: number;
  gestureLeft: number;
  gestureRight: number;
  /** Strongest gesture, for the head. */
  gesture: number;
  upperLeft: Vec3Like;
  lowerLeft: Vec3Like;
  upperRight: Vec3Like;
  lowerRight: Vec3Like;
  wristLeft: number;
  wristRight: number;
  curlLeft: number;
  curlRight: number;
  headPitch: number;
  headYaw: number;
}

export const BLOCK_SECONDS = 8.4;

export const REST_UPPER_LEFT: Readonly<Vec3Like> = { x: 0.2, y: -1, z: 0.08 };
export const REST_LOWER_LEFT: Readonly<Vec3Like> = { x: 0.08, y: -1, z: 0.16 };
export const REST_UPPER_RIGHT: Readonly<Vec3Like> = { x: -0.2, y: -1, z: 0.08 };
export const REST_LOWER_RIGHT: Readonly<Vec3Like> = { x: -0.08, y: -1, z: 0.16 };

export function createTalkingPose(): TalkingPose {
  return {
    mouth: 0,
    spread: 0,
    round: 0,
    press: 0,
    gestureLeft: 0,
    gestureRight: 0,
    gesture: 0,
    upperLeft: { ...REST_UPPER_LEFT },
    lowerLeft: { ...REST_LOWER_LEFT },
    upperRight: { ...REST_UPPER_RIGHT },
    lowerRight: { ...REST_LOWER_RIGHT },
    wristLeft: 0,
    wristRight: 0,
    curlLeft: 0,
    curlRight: 0,
    headPitch: 0,
    headYaw: 0,
  };
}

/** Hash to [0, 1). */
export function hashRandom(seed: number, index: number): number {
  let v = (seed ^ Math.imul(index + 1, 0x9e3779b9)) >>> 0;
  v = Math.imul(v ^ (v >>> 16), 0x21f0aaad);
  v = Math.imul(v ^ (v >>> 15), 0x735a2d97);
  return ((v ^ (v >>> 15)) >>> 0) / 4294967296;
}

export function ease(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}

/** Vowel rows: mouth, spread, round, press. */
const VOWELS: readonly (readonly [number, number, number, number])[] = [
  [0.76, 0.12, 0.02, 0],
  [0.38, 0.82, 0, 0],
  [0.42, -0.68, 0.88, 0],
  [0.23, 0.3, 0.08, 0],
  [0.025, -0.04, 0, 0.82],
  [0.56, -0.18, 0.3, 0],
];

interface Shape {
  mouth: number;
  spread: number;
  round: number;
  press: number;
}

const CLOSED: Shape = { mouth: 0, spread: 0, round: 0, press: 0.5 };

function vowelAt(seed: number, i: number): readonly [number, number, number, number] {
  return VOWELS[Math.min(5, Math.floor(6 * hashRandom(seed, 13 * i + 17)))] as readonly [number, number, number, number];
}

/** The lip shape between syllable `b - 1` and `b` of a phrase. The first and last boundaries are fully closed. */
function boundary(seed: number, b: number, count: number): Shape {
  if (b <= 0 || b >= count) return CLOSED;
  const before = vowelAt(seed, b - 1);
  const after = vowelAt(seed, b);
  const c = hashRandom(seed, 13 * b + 47);
  const spread = 0.27 * (before[1] + after[1]);
  const round = 0.3 * (before[2] + after[2]);
  return c < 0.32
    ? { mouth: 0, spread, round, press: 0.3 + c }
    : { mouth: 0.025 + 0.1 * c, spread, round, press: 0 };
}

function mix(from: Shape, to: Shape, amount: number): Shape {
  return {
    mouth: from.mouth + (to.mouth - from.mouth) * amount,
    spread: from.spread + (to.spread - from.spread) * amount,
    round: from.round + (to.round - from.round) * amount,
    press: from.press + (to.press - from.press) * amount,
  };
}

/** Mouth channels for one phrase. All channels are 0 outside the active span. */
export function sampleMouth(phraseTime: number, duration: number, seed: number, out: Shape = { mouth: 0, spread: 0, round: 0, press: 0 }): Shape {
  out.mouth = out.spread = out.round = out.press = 0;
  const onset = 0.09 + 0.13 * hashRandom(seed, 1);
  const length = duration - onset - 0.38 - 0.4 * hashRandom(seed, 2);
  const t = phraseTime - onset;
  if (length <= 0 || t < 0 || t > length) return out;
  const count = 9 + Math.floor(4 * hashRandom(seed, 3));
  const weights: number[] = [];
  let total = 0;
  for (let i = 0; i < count; i += 1) {
    const w = 0.68 + 0.72 * hashRandom(seed, 13 * i + 31) + (i === count - 1 ? 0.36 : 0);
    weights.push(w);
    total += w;
  }
  let at = (t / length) * total;
  let index = 0;
  while (index < count - 1 && at >= (weights[index] as number)) {
    at -= weights[index] as number;
    index += 1;
  }
  const p = Math.min(1, Math.max(0, at / (weights[index] as number)));
  const vowel = vowelAt(seed, index);
  const emphasis = 0.76 + 0.24 * hashRandom(seed, 13 * index + 71);
  const target: Shape = { mouth: vowel[0] * emphasis, spread: vowel[1], round: vowel[2], press: vowel[3] };
  const holdEnd = 0.46 + 0.14 * hashRandom(seed, 13 * index + 59);
  let shape: Shape;
  if (p < 0.43) {
    shape = mix(boundary(seed, index, count), target, ease(p / 0.43));
  } else if (p < holdEnd) {
    shape = target;
  } else {
    shape = mix(boundary(seed, index + 1, count), target, 1 - ease((p - holdEnd) / (1 - holdEnd)));
  }
  out.mouth = shape.mouth;
  out.spread = shape.spread;
  out.round = shape.round;
  out.press = shape.press;
  return out;
}

function envelope(p: number): number {
  if (p <= 0 || p >= 1) return 0;
  if (p < 0.24) return 0.24 * ease(p / 0.24);
  if (p < 0.46) return 0.24 + 0.76 * ease((p - 0.24) / 0.22);
  if (p < 0.61) return 1 - 0.12 * ease((p - 0.46) / 0.15);
  return 0.88 * (1 - ease((p - 0.61) / 0.39));
}

/** Arm, wrist, finger, and head channels for one phrase. */
export function sampleGesture(phraseTime: number, duration: number, seed: number, phraseIndex: number, pose: TalkingPose): TalkingPose {
  const onset = 0.19 + 0.46 * hashRandom(seed, 101);
  const length = Math.min(duration - onset - 0.3, 1.75 + 0.65 * hashRandom(seed, 102));
  const has = phraseIndex < 3 || hashRandom(seed, 103) > 0.18;
  const strength = 0.64 + 0.28 * hashRandom(seed, 104);
  const active = has && length > 0;
  const g = active ? envelope((phraseTime - onset) / length) * strength : 0;
  const follow = active ? envelope((phraseTime - 0.085 - onset) / length) * strength : 0;
  const leadsLeft = phraseIndex % 2 === 0;
  const joins = hashRandom(seed, 105) > 0.9;
  const left = leadsLeft ? g : joins ? 0.3 * g : 0;
  const right = leadsLeft ? (joins ? 0.3 * g : 0) : g;
  const followLeft = leadsLeft ? follow : joins ? 0.3 * follow : 0;
  const followRight = leadsLeft ? (joins ? 0.3 * follow : 0) : follow;
  const lateral = 0.1 + 0.16 * hashRandom(seed, 106);
  const reach = 0.67 + 0.25 * hashRandom(seed, 107);
  const wrist = -0.16 + 0.36 * hashRandom(seed, 108);
  const curl = 0.1 + 0.2 * hashRandom(seed, 109);

  set(pose.upperLeft, 0.2 + 0.08 * left, -1, 0.08 + 0.16 * left);
  set(pose.lowerLeft, 0.08 + lateral * left, -1 + 0.87 * left, 0.16 + reach * left);
  set(pose.upperRight, -0.2 - 0.08 * right, -1, 0.08 + 0.16 * right);
  set(pose.lowerRight, -0.08 - lateral * right, -1 + 0.87 * right, 0.16 + reach * right);
  pose.gestureLeft = left;
  pose.gestureRight = right;
  pose.gesture = Math.max(left, right);
  pose.wristLeft = wrist * followLeft;
  pose.wristRight = -wrist * followRight;
  pose.curlLeft = curl * followLeft;
  pose.curlRight = curl * followRight;
  const time = phraseTime;
  const attentive = ease(time / 0.45) * (1 - ease((time - duration + 0.6) / 0.6));
  pose.headPitch = -0.008 * attentive + 0.025 * pose.gesture;
  pose.headYaw = (hashRandom(seed, 110) - 0.5) * 0.074 * attentive;
  return pose;
}

function set(v: Vec3Like, x: number, y: number, z: number): void {
  v.x = x;
  v.y = y;
  v.z = z;
}

/** The full pose `seconds` after the speaking span started, for a character with this `phase`. */
export function sampleTalkingPose(seconds: number, phase: number, pose: TalkingPose = createTalkingPose()): TalkingPose {
  const time = Math.max(0, seconds);
  const seed = Math.round(phase * 100003) | 0;
  const block = Math.floor(time / BLOCK_SECONDS);
  const blockTime = time - BLOCK_SECONDS * block;
  const split = 3.65 + 1.1 * hashRandom(seed, 157 * block + 401);
  const second = blockTime >= split;
  const phrase = 2 * block + (second ? 1 : 0);
  const phraseTime = second ? blockTime - split : blockTime;
  const duration = second ? BLOCK_SECONDS - split : split;
  const phraseSeed = (seed ^ Math.imul(phrase + 1, 0x6c8e9cf5)) | 0;
  const mouth = sampleMouth(phraseTime, duration, phraseSeed);
  pose.mouth = mouth.mouth;
  pose.spread = mouth.spread;
  pose.round = mouth.round;
  pose.press = mouth.press;
  sampleGesture(phraseTime, duration, phraseSeed, phrase + Math.floor(2 * hashRandom(seed, 409)), pose);
  return pose;
}
