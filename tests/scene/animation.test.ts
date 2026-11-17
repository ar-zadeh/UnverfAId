// 06-scene-and-audio: deterministic animation samplers, the shared elimination timeline, first-person
// maths, and the CRT's internal size.
import { describe, expect, it } from 'vitest';
import { internalSize, SCAN_LINES } from '../../src/client/scene/crt.js';
import {
  CHANNELS,
  Curve,
  FALL_TIMES,
  FALL_VARIANTS,
  PLEAD_TIMES,
  createFallPose,
  fallBoneEulers,
  fallLimbDirections,
  fallVariantForSeat,
  sampleFallPose,
} from '../../src/client/scene/fallAnimation.js';
import { EyeView, MAX_PITCH, MAX_YAW, MIN_PITCH, wrapToPi } from '../../src/client/scene/firstPerson.js';
import { createTalkingPose, sampleMouth, sampleTalkingPose } from '../../src/client/scene/talkingAnimation.js';
import * as timeline from '../../src/client/scene/timeline.js';
import { openProgress, warningOpacity, leafAngle } from '../../src/client/scene/trapdoor.js';

describe('the shared elimination timeline', () => {
  it('keeps the documented numbers in one place', () => {
    expect(timeline.PLEAD_DURATION_MS).toBe(2_800);
    expect(timeline.DROP_DELAY_MS).toBe(timeline.PLEAD_DURATION_MS);
    expect(timeline.DROP_DURATION_MS).toBe(1_450);
    expect(timeline.HATCH_OPEN_DURATION_MS).toBe(280);
    expect(timeline.ELIMINATION_DURATION_MS).toBe(4_950);
    expect(timeline.CHARACTER_GONE_MS).toBe(4_250);
  });

  it('opens the hatch leaves in an ease-out cubic exactly when support is lost', () => {
    expect(openProgress(0)).toBe(0);
    expect(openProgress(2_799)).toBe(0);
    expect(openProgress(2_800 + 140)).toBeCloseTo(0.875, 3);
    expect(openProgress(2_800 + 280)).toBe(1);
    expect(openProgress(10_000)).toBe(1);
    expect(leafAngle(1)).toBeCloseTo(0.48 * Math.PI, 9);
    expect(warningOpacity(0)).toBeCloseTo(0.6, 9);
    expect(warningOpacity(3_000)).toBe(0.8);
  });
});

describe('plea and fall poses', () => {
  it('uses shape-preserving curves: no overshoot between keys', () => {
    const curve = new Curve([0, 1, 2, 3], [0, 10, 10, 0]);
    for (let t = 0; t <= 3; t += 0.01) {
      const v = curve.sample(t);
      expect(v).toBeGreaterThanOrEqual(-1e-9);
      expect(v).toBeLessThanOrEqual(10 + 1e-9);
    }
    expect(curve.sample(-5)).toBe(0);
    expect(curve.sample(99)).toBe(0);
  });

  it('assigns the five fall variants by seat', () => {
    expect(FALL_VARIANTS).toEqual(['forward', 'backward', 'left', 'right', 'vertical']);
    for (let seat = 0; seat < 16; seat += 1) expect(fallVariantForSeat(seat)).toBe(FALL_VARIANTS[seat % 5]);
    expect(PLEAD_TIMES[PLEAD_TIMES.length - 1]).toBeCloseTo(2.8, 9);
    expect(FALL_TIMES).toHaveLength(11);
  });

  it.each(FALL_VARIANTS)('the %s fall is continuous from the plea into the fall, with no jump and no restart from rest', (variant) => {
    let previous = createFallPose();
    sampleFallPose(0, variant, previous);
    expect(Math.max(...CHANNELS.map((c) => Math.abs(previous[c])))).toBe(0);
    let maxStep = 0;
    for (let ms = 16; ms <= 4_300; ms += 16) {
      const sample = sampleFallPose(ms, variant);
      for (const channel of CHANNELS) {
        const step = Math.abs(sample.pose[channel] - previous[channel]);
        maxStep = Math.max(maxStep, step);
      }
      previous = { ...sample.pose };
    }
    // The authored falls move fast (the left fall's shoulder swings 34 degrees in 0.12 s) but never snap.
    expect(maxStep).toBeLessThan((5 * Math.PI) / 180);
    // Across the support-loss boundary the pose carries straight on from the plea.
    const before = sampleFallPose(2_784, variant).pose;
    const after = sampleFallPose(2_816, variant).pose;
    for (const channel of CHANNELS) expect(Math.abs(after[channel] - before[channel])).toBeLessThan((6 * Math.PI) / 180);
    // The hands are still raised at support loss: the plea does not reset to rest first.
    const atLoss = sampleFallPose(2_800, variant).pose;
    expect(Math.abs(atLoss.elbowL)).toBeGreaterThan(1);
  });

  it('drops the whole character 10 m down the shaft only after support is lost', () => {
    expect(sampleFallPose(2_799, 'forward').height).toBe(0);
    expect(sampleFallPose(2_800, 'forward').height).toBeCloseTo(0, 9);
    const mid = sampleFallPose(2_800 + 725, 'forward');
    expect(mid.height).toBeCloseTo(-10 * 0.25, 6);
    expect(mid.dropping).toBe(true);
    const end = sampleFallPose(4_250, 'forward');
    expect(end.height).toBeCloseTo(-10, 6);
    expect(end.gone).toBe(true);
    expect(sampleFallPose(4_249, 'forward').gone).toBe(false);
    // The pose blends in over the first 250 ms.
    expect(sampleFallPose(0, 'left').blend).toBe(0);
    expect(sampleFallPose(125, 'left').blend).toBeCloseTo(0.5, 6);
    expect(sampleFallPose(300, 'left').blend).toBe(1);
  });

  it('maps channels to bones and to the fallback figure limbs', () => {
    const sample = sampleFallPose(3_500, 'right').pose;
    const eulers = fallBoneEulers(sample);
    expect(eulers.upperarm_l).toEqual([sample.shoulderL, sample.twistL, sample.outL]);
    expect(eulers.upperarm_r[2]).toBeCloseTo(-sample.outR, 12);
    expect(eulers.thigh_r[0]).toBeCloseTo(-sample.hipR, 12);
    expect(eulers.lowerarm_l).toEqual([sample.elbowL, 0, 0]);
    const rest = fallLimbDirections(createFallPose());
    // At rest the character's left arm hangs on +x and its right arm on -x.
    expect(rest.armL.x).toBeGreaterThan(0);
    expect(rest.armR.x).toBeLessThan(0);
    expect(rest.legL.y).toBeCloseTo(-1, 9);
  });
});

describe('talking', () => {
  it('is deterministic for a phase and time, whatever the frame rate', () => {
    const a = sampleTalkingPose(3.217, 12.5);
    const b = sampleTalkingPose(3.217, 12.5);
    expect(a).toEqual(b);
    expect(sampleTalkingPose(3.217, 13.5)).not.toEqual(a);
  });

  it('closes the mouth outside the speaking span and between phrases', () => {
    let closed = 0;
    let open = 0;
    for (let t = 0; t < 40; t += 0.01) {
      const pose = sampleTalkingPose(t, 7.7);
      expect(pose.mouth).toBeGreaterThanOrEqual(0);
      expect(pose.mouth).toBeLessThan(1);
      if (pose.mouth < 0.05) closed += 1;
      if (pose.mouth > 0.3) open += 1;
    }
    expect(closed).toBeGreaterThan(300);
    expect(open).toBeGreaterThan(300);
    const outside = sampleMouth(0.01, 4, 1234);
    expect(outside).toEqual({ mouth: 0, spread: 0, round: 0, press: 0 });
  });

  it('moves smoothly: no jaw or arm jump between frames over a minute of speech', () => {
    let previous = createTalkingPose();
    sampleTalkingPose(0, 3.3, previous);
    let jaw = 0;
    let arm = 0;
    for (let t = 1 / 60; t <= 60; t += 1 / 60) {
      const pose = sampleTalkingPose(t, 3.3);
      jaw = Math.max(jaw, Math.abs(pose.mouth - previous.mouth));
      arm = Math.max(arm, Math.abs(pose.lowerLeft.y - previous.lowerLeft.y), Math.abs(pose.lowerRight.y - previous.lowerRight.y));
      previous = pose;
    }
    expect(jaw).toBeLessThan(0.25);
    expect(arm).toBeLessThan(0.12);
  });

  it('starts every gesture from the relaxed rest pose and uses one hand at a time', () => {
    const rest = sampleTalkingPose(0.001, 5);
    expect(rest.upperLeft).toEqual({ x: 0.2, y: -1, z: 0.08 });
    expect(rest.lowerRight).toEqual({ x: -0.08, y: -1, z: 0.16 });
    let both = 0;
    let either = 0;
    for (let t = 0; t < 60; t += 0.05) {
      const pose = sampleTalkingPose(t, 5);
      if (pose.gestureLeft > 0.2 || pose.gestureRight > 0.2) either += 1;
      if (pose.gestureLeft > 0.5 && pose.gestureRight > 0.5) both += 1;
    }
    expect(either).toBeGreaterThan(100);
    expect(both).toBe(0);
  });
});

describe('first person', () => {
  it('clamps the head turn and drag, wraps the short way round, and glides in 0.9 s', () => {
    const eyes = new EyeView();
    eyes.drag(-100_000, 100_000);
    expect(eyes.yaw).toBeCloseTo(MAX_YAW, 9);
    expect(eyes.pitch).toBeCloseTo(MIN_PITCH, 9);
    eyes.drag(200_000, -200_000);
    expect(eyes.yaw).toBeCloseTo(-MAX_YAW, 9);
    expect(eyes.pitch).toBeCloseTo(MAX_PITCH, 9);
    expect(wrapToPi(3 * Math.PI)).toBeCloseTo(Math.PI, 9);
    expect(wrapToPi(-3 * Math.PI)).toBeCloseTo(Math.PI, 9);
    expect(wrapToPi(0.5)).toBe(0.5);

    const glide = new EyeView();
    glide.glide(true, 0.45, false);
    expect(glide.blend).toBeCloseTo(0.5, 9);
    glide.glide(true, 5, false);
    expect(glide.blend).toBe(1);
    glide.glide(false, 0.9, false);
    expect(glide.blend).toBeCloseTo(0, 9);
    glide.glide(true, 0.0001, true);
    expect(glide.blend).toBe(1);
    expect(glide.progress).toBe(1);
  });

  it('turns toward a target by the short way round and never beyond the head limits', () => {
    const eyes = new EyeView();
    const facing = Math.PI;
    for (let i = 0; i < 200; i += 1) eyes.turnTo({ x: 0, y: 1.6, z: 5 }, { x: -4, y: 1.6, z: 5 }, facing, 0.05);
    // Facing -z, a target on -x is to the character's left (positive yaw).
    expect(eyes.yaw).toBeGreaterThan(0.3);
    for (let i = 0; i < 400; i += 1) eyes.turnTo({ x: 0, y: 1.6, z: 5 }, { x: 0, y: 1.6, z: 9 }, facing, 0.05);
    expect(Math.abs(eyes.yaw)).toBeLessThanOrEqual(MAX_YAW + 1e-9);
    const direction = eyes.direction(facing);
    expect(Math.hypot(direction.x, direction.y, direction.z)).toBeCloseTo(1, 9);
  });
});

describe('the CRT size', () => {
  it('is 720 pixels on the short side whatever the screen, and never enlarges a smaller one', () => {
    expect(SCAN_LINES).toBe(720);
    expect(internalSize(1280, 720)).toEqual({ width: 1280, height: 720 });
    expect(internalSize(1280, 800)).toEqual({ width: 1152, height: 720 });
    expect(internalSize(1366, 768)).toEqual({ width: 1281, height: 720 });
    expect(internalSize(1920, 1080)).toEqual({ width: 1280, height: 720 });
    expect(internalSize(2560, 1440)).toEqual({ width: 1280, height: 720 });
    expect(internalSize(720, 1280)).toEqual({ width: 720, height: 1280 });
    expect(internalSize(390, 844)).toEqual({ width: 390, height: 844 });
    expect(internalSize(0, 0)).toEqual({ width: 1, height: 1 });
  });
});
