// build/21: the plea's hands rise in front of the chest on every supplied avatar, and the arms hand off
// into the fall without a snap.
import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { AVATARS, type AvatarSpec } from '../../src/client/scene/avatars.js';
import { PLEAD_ARM_BONES, createFallPose, createPleadArms, fallVariantForSeat, sampleFallPose } from '../../src/client/scene/fallAnimation.js';
import { makeRig } from '../helpers/avatar-rig.js';

/**
 * The deepest chest or belly point of the supplied meshes, ahead of spine_03 at rest, measured from the
 * GLB vertices (0.20 m male and 0.14 m female at most, spine_03 sitting 0.02 m behind the origin).
 */
const CHEST_DEPTH: Record<AvatarSpec['folder'], number> = { 'male-characters': 0.23, 'female-characters': 0.16 };
/** Room for the hand's own half thickness and a little air. */
const HAND_CLEARANCE = 0.04;
const HAND_POINTS = ['hand', 'middle_01', 'index_01', 'pinky_01', 'thumb_04_leaf', 'middle_04_leaf'] as const;
const FRAME_MS = 16;
/** The hands are up from the third plea key (0.22 x 2800 ms) until support loss. */
const RAISED_FROM_MS = 624;

const angle = (a: Quaternion, b: Quaternion): number => a.clone().normalize().angleTo(b.clone().normalize());

function setUp(spec: AvatarSpec) {
  const { root, rig } = makeRig(spec);
  const position = (name: string): Vector3 => root.worldToLocal(rig.bone(name)!.getWorldPosition(new Vector3()));
  const pose = createFallPose();
  const arms = createPleadArms();
  rig.captureFallStart();
  const frame = (ms: number, variant = fallVariantForSeat(0)) => {
    const sample = sampleFallPose(ms, variant, pose, arms);
    rig.applyFall(sample);
    return sample;
  };
  return { rig, position, frame };
}

function checkRaisedHands(spec: AvatarSpec, position: (name: string) => Vector3, at: string): void {
  const chest = position('spine_03');
  const waist = position('spine_01');
  const neck = position('neck_01');
  const left = HAND_POINTS.map((name) => position(`${name}_l`));
  const right = HAND_POINTS.map((name) => position(`${name}_r`));
  for (const [i, point] of [...left, ...right].entries()) {
    const label = `${HAND_POINTS[i % HAND_POINTS.length]} ${i < left.length ? 'l' : 'r'} at ${at}`;
    // In front of the chest, clear of the deepest chest or belly of these meshes.
    expect(point.z - chest.z, `${label}: depth`).toBeGreaterThan(CHEST_DEPTH[spec.folder] + HAND_CLEARANCE);
    // Above the waist and below the neck: chest height.
    expect(point.y - waist.y, `${label}: above the waist`).toBeGreaterThan(0.05);
    expect(neck.y - point.y, `${label}: below the neck`).toBeGreaterThan(0);
  }
  // Close together, but never through each other or crossed over.
  for (const a of left) for (const b of right) expect(a.distanceTo(b), `hands apart at ${at}`).toBeGreaterThan(0.04);
  left.forEach((a, i) => expect(a.x - right[i]!.x, `${HAND_POINTS[i]} not crossed at ${at}`).toBeGreaterThan(0.04));
  for (const side of ['l', 'r'] as const) {
    const sign = side === 'l' ? 1 : -1;
    // Elbows at or outside the shoulders, so the forearms come in from outside the body.
    expect(sign * position(`lowerarm_${side}`).x, `elbow ${side} at ${at}`).toBeGreaterThan(sign * position(`upperarm_${side}`).x);
    // Palms toward each other.
    const along = position(`middle_01_${side}`).sub(position(`hand_${side}`));
    const across = side === 'l' ? position('index_01_l').sub(position('pinky_01_l')) : position('pinky_01_r').sub(position('index_01_r'));
    const palm = along.cross(across).normalize();
    expect(-sign * palm.x, `palm ${side} at ${at}`).toBeGreaterThan(0.5);
  }
}

describe('the plea on the supplied avatars (build/21)', () => {
  it.each(AVATARS.map((spec) => [spec.id, spec] as const))('%s raises both hands in front of the chest at the middle of the plea', (_id, spec) => {
    const { position, frame } = setUp(spec);
    for (let ms = 0; ms < 1_400; ms += FRAME_MS) frame(ms);
    frame(1_400);
    checkRaisedHands(spec, position, '1400 ms');
  });

  it.each(AVATARS.map((spec) => [spec.id, spec] as const))('%s keeps the raised hands clear through every pump', (_id, spec) => {
    const { position, frame } = setUp(spec);
    for (let ms = 0; ms < 2_800; ms += FRAME_MS) {
      frame(ms);
      if (ms >= RAISED_FROM_MS) checkRaisedHands(spec, position, `${ms} ms`);
    }
  });

  it.each(AVATARS.map((spec) => [spec.id, spec] as const))('%s hands its arms from the plea into the fall without a snap', (_id, spec) => {
    for (const variant of ['forward', 'left', 'vertical'] as const) {
      const { rig, frame } = setUp(spec);
      const bones = PLEAD_ARM_BONES.map((name) => rig.bone(name)!);
      let previous = bones.map((bone) => bone.quaternion.clone());
      for (let ms = FRAME_MS; ms <= 3_400; ms += FRAME_MS) {
        frame(ms, variant);
        bones.forEach((bone, i) => {
          const step = angle(previous[i]!, bone.quaternion);
          const label = `${PLEAD_ARM_BONES[i]} at ${ms} ms, ${variant}`;
          // Support loss itself moves nothing: the bridge starts from the last plea frame.
          if (ms === 2_800) expect(step, label).toBeLessThan(0.02);
          // A snap would turn the bone 1.5 rad or more at once.
          else expect(step, label).toBeLessThan(ms < 2_800 ? 0.25 : 0.45);
        });
        previous = bones.map((bone) => bone.quaternion.clone());
      }
      // After the bridge the arms play the fall clip exactly, as a rig that never pleaded would. The loop's
      // last frame is 3392 ms, so pose the played rig at 3400 ms too, the moment the fresh rig is posed.
      frame(3_400, variant);
      const fresh = setUp(spec);
      fresh.frame(3_400, variant);
      PLEAD_ARM_BONES.forEach((name, i) => {
        expect(angle(bones[i]!.quaternion, fresh.rig.bone(name)!.quaternion), `${name} after the bridge, ${variant}`).toBeLessThan(1e-6);
      });
    }
  });
});
