// Pose control for the supplied rigged avatars (build/08 sections 6.10 to 6.14). Every avatar shares
// Unreal-style bone names, but their hands and faces are not oriented alike, so axes are measured from
// the imported rig at load time instead of assumed. Missing bones are skipped silently: a rig without
// mouth bones simply cannot articulate speech.

import { Euler, Quaternion, Vector3, type Object3D } from 'three';
import { FALL_BONES, PLEAD_ARM_BONES, fallBoneEulers, type BoneName, type FallSample, type PleadArms } from './fallAnimation.js';
import {
  REST_LOWER_LEFT,
  REST_LOWER_RIGHT,
  REST_UPPER_LEFT,
  REST_UPPER_RIGHT,
  type TalkingPose,
  type Vec3Like,
} from './talkingAnimation.js';

export type Side = 'l' | 'r';

const FINGERS = ['index', 'middle', 'ring', 'pinky'] as const;
const FINGER_WEIGHT: Record<(typeof FINGERS)[number], number> = { index: 0.65, middle: 0.85, ring: 1.05, pinky: 1.2 };
const SEGMENT_WEIGHT = [1, 0.7, 0.4];
const LIP_BONES = ['lip_upper', 'lip_upper_l', 'lip_upper_r', 'lip_lower', 'lip_lower_l', 'lip_lower_r', 'mouth_corner_l', 'mouth_corner_r'] as const;

export const HIDDEN_HEAD_SCALE = 0.001;

const RAISED_UPPER_RIGHT = new Vector3(-0.28, 1, 0.12);
const RAISED_LOWER_RIGHT = new Vector3(-0.04, 1, 0.18);
const REACT_UPPER_LEFT = new Vector3(0.3, -1, 0.18);
const REACT_LOWER_LEFT = new Vector3(0.08, 0.35, 1);

const scratchA = new Vector3();
const scratchB = new Vector3();
const scratchC = new Vector3();
const quatA = new Quaternion();
const quatB = new Quaternion();
const quatC = new Quaternion();
const eulerA = new Euler();
// Plea scratch, kept apart from the scratch that aimBone uses.
const pleaDirection = new Vector3();
const pleaQuat = new Quaternion();
const chestDelta = new Quaternion();
const rootQuat = new Quaternion();
const PLEAD_ARM_SET: ReadonlySet<string> = new Set(PLEAD_ARM_BONES);

function toVector(v: Vec3Like): Vector3 {
  return new Vector3(v.x, v.y, v.z).normalize();
}

function smoothstep(x: number, lo = 0, hi = 1): number {
  const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
}

/**
 * Rotates `bone` from its rest so the bone-to-child direction points along `direction` (character space,
 * relative to `root`), keeping the rest of its bind twist.
 */
export function aimBone(root: Object3D, bone: Object3D, child: Object3D, direction: Vector3, rest: Quaternion): void {
  bone.quaternion.copy(rest);
  root.updateWorldMatrix(true, false);
  bone.updateMatrixWorld(true);
  bone.getWorldPosition(scratchA);
  child.getWorldPosition(scratchB);
  root.worldToLocal(scratchA);
  root.worldToLocal(scratchB);
  scratchB.sub(scratchA);
  if (scratchB.lengthSq() < 1e-12) return;
  scratchB.normalize();
  const swing = quatA.setFromUnitVectors(scratchB, direction);
  const parent = bone.parent;
  if (parent === null) return;
  parent.getWorldQuaternion(quatB);
  root.getWorldQuaternion(quatC);
  const parentInRoot = quatC.invert().multiply(quatB);
  bone.quaternion.copy(parentInRoot).invert().multiply(swing).multiply(parentInRoot).multiply(rest);
}

interface Finger {
  bones: Object3D[];
  tip: Object3D | null;
  /** Rotation axis in each bone's local frame, signed so that positive curls toward the palm. */
  axes: Vector3[];
  rests: Quaternion[];
  weight: number;
}

interface HandRig {
  hand: Object3D;
  rest: Quaternion;
  fingers: Finger[];
  thumbLocal: Vector3;
  twistAxis: Vector3;
  bendAxis: Vector3;
}

export class AvatarRig {
  private readonly bones = new Map<string, Object3D>();
  private readonly rest = new Map<string, Quaternion>();
  private readonly hands: Partial<Record<Side, HandRig>> = {};
  private jawAxis: Vector3 | null = null;
  private readonly lipRest = new Map<string, Vector3>();
  private readonly lipAxes = new Map<string, { up: Vector3; across: Vector3; forward: Vector3 }>();
  private fallStart = new Map<string, Quaternion>();
  /** The arm bones' rotations on the latest plea frame: where the hand-off into the fall starts. */
  private pleaEnd = new Map<string, Quaternion>();
  /** spine_03's rest rotation in the root's frame, to turn the plea's arm directions with the chest. */
  private chestRest: Quaternion | null = null;
  /** middle_01_l/r: the hand bones' aim target in the plea. */
  private readonly knuckles = new Map<Side, Object3D>();
  private headScaleHidden = false;
  private reactionBasis: {
    rest: Quaternion;
    thumbAxis: Vector3;
    thumb: Object3D;
    thumbRest: Quaternion;
    thumbExtended: Quaternion;
    fingers: { bone: Object3D; rest: Quaternion; axis: Vector3; curl: number }[];
  } | null = null;
  private talkActive = false;

  constructor(
    readonly model: Object3D,
    private root: Object3D,
  ) {
    for (const name of [...FALL_BONES, 'jaw', ...LIP_BONES]) {
      const bone = model.getObjectByName(name);
      if (bone !== undefined) this.bones.set(name, bone);
    }
    for (const side of ['l', 'r'] as const) {
      const knuckle = model.getObjectByName(`middle_01_${side}`);
      if (knuckle !== undefined) this.knuckles.set(side, knuckle);
    }
  }

  setRoot(root: Object3D): void {
    this.root = root;
  }

  bone(name: string): Object3D | null {
    return this.bones.get(name) ?? this.model.getObjectByName(name) ?? null;
  }

  get hasSkeleton(): boolean {
    return this.bones.has('pelvis') && this.bones.has('upperarm_l') && this.bones.has('upperarm_r');
  }

  /** Aims the arms from the bind T-pose into the relaxed stance, then caches every rest rotation. */
  poseRelaxed(): void {
    for (const side of ['l', 'r'] as const) {
      const upper = this.bones.get(`upperarm_${side}`);
      const lower = this.bones.get(`lowerarm_${side}`);
      const hand = this.bones.get(`hand_${side}`);
      if (upper === undefined || lower === undefined || hand === undefined) continue;
      const restUpper = side === 'l' ? REST_UPPER_LEFT : REST_UPPER_RIGHT;
      const restLower = side === 'l' ? REST_LOWER_LEFT : REST_LOWER_RIGHT;
      aimBone(this.root, upper, lower, toVector(restUpper), upper.quaternion.clone());
      aimBone(this.root, lower, hand, toVector(restLower), lower.quaternion.clone());
    }
    this.model.updateMatrixWorld(true);
    for (const [name, bone] of this.bones) this.rest.set(name, bone.quaternion.clone());
    for (const name of LIP_BONES) {
      const bone = this.bones.get(name);
      if (bone !== undefined) this.lipRest.set(name, bone.position.clone());
    }
  }

  /** Measures axes from the posed rig. Call once the model is fitted and parented. */
  prepare(): void {
    this.root.updateWorldMatrix(true, true);
    const jaw = this.bones.get('jaw');
    if (jaw !== undefined) this.jawAxis = this.axisIn(jaw, new Vector3(1, 0, 0));
    for (const name of LIP_BONES) {
      const bone = this.bones.get(name);
      if (bone === undefined || bone.parent === null) continue;
      this.lipAxes.set(name, {
        up: this.axisIn(bone.parent, new Vector3(0, 1, 0)),
        across: this.axisIn(bone.parent, new Vector3(1, 0, 0)),
        forward: this.axisIn(bone.parent, new Vector3(0, 0, 1)),
      });
    }
    for (const side of ['l', 'r'] as const) this.prepareHand(side);
    this.prepareReactionHand();
    const chest = this.bones.get('spine_03');
    this.chestRest = chest === undefined ? null : this.inRoot(chest, new Quaternion());
  }

  /** A bone's world rotation expressed in the root's frame (character space). */
  private inRoot(bone: Object3D, out: Quaternion): Quaternion {
    bone.getWorldQuaternion(out);
    return out.premultiply(this.root.getWorldQuaternion(rootQuat).invert());
  }

  /** Measures a straight-wrist fist and the thumb's outward direction from the supplied rig. */
  private prepareReactionHand(): void {
    const model = this.model;
    const hand = model.getObjectByName('hand_l');
    const thumb = model.getObjectByName('thumb_01_l');
    const thumbTip = model.getObjectByName('thumb_04_leaf_l');
    const index = model.getObjectByName('index_01_l');
    const middle = model.getObjectByName('middle_01_l');
    const pinky = model.getObjectByName('pinky_01_l');
    if (!hand || !thumb?.parent || !thumbTip || !index || !middle || !pinky) return;
    model.updateWorldMatrix(true, true);
    const position = (bone: Object3D): Vector3 => bone.getWorldPosition(new Vector3());
    const length = position(middle).sub(position(hand)).normalize();
    const across = position(index).sub(position(pinky)).normalize();
    const palmNormal = length.clone().cross(across).normalize();
    const inverseHand = hand.getWorldQuaternion(new Quaternion()).invert();
    const thumbDirection = position(thumbTip).sub(position(thumb)).normalize();
    const outward = thumbDirection.clone().projectOnPlane(length).normalize();
    const thumbAxis = outward.clone().applyQuaternion(inverseHand);
    const thumbRest = thumb.quaternion.clone();
    const thumbParentInverse = thumb.parent.getWorldQuaternion(new Quaternion()).invert();
    const thumbExtended = new Quaternion().setFromUnitVectors(
      thumbDirection.clone().applyQuaternion(thumbParentInverse),
      outward.clone().applyQuaternion(thumbParentInverse),
    ).multiply(thumbRest);
    const fingers: { bone: Object3D; rest: Quaternion; axis: Vector3; curl: number }[] = [];
    for (const finger of FINGERS) {
      for (let segment = 1; segment <= 3; segment += 1) {
        const bone = model.getObjectByName(`${finger}_0${segment}_l`);
        const child = model.getObjectByName(segment === 3 ? `${finger}_04_leaf_l` : `${finger}_0${segment + 1}_l`);
        if (!bone || !child) continue;
        const direction = position(child).sub(position(bone)).normalize();
        const axis = direction.cross(palmNormal).normalize().applyQuaternion(bone.getWorldQuaternion(new Quaternion()).invert());
        fingers.push({ bone, rest: bone.quaternion.clone(), axis, curl: segment === 1 ? 1.6 : segment === 2 ? 1.65 : 1.1 });
      }
    }
    this.reactionBasis = { rest: hand.quaternion.clone(), thumbAxis, thumb, thumbRest, thumbExtended, fingers };
  }


  /** A character-space axis expressed in a bone's own local frame. */
  private axisIn(frame: Object3D, axis: Vector3): Vector3 {
    frame.getWorldQuaternion(quatA);
    this.root.getWorldQuaternion(quatB);
    return axis.clone().applyQuaternion(quatB).applyQuaternion(quatA.invert()).normalize();
  }

  private prepareHand(side: Side): void {
    const hand = this.bones.get(`hand_${side}`) ?? this.model.getObjectByName(`hand_${side}`);
    if (hand === undefined || hand === null) return;
    const rootSpace = (o: Object3D, out: Vector3): Vector3 => this.root.worldToLocal(o.getWorldPosition(out));
    const wrist = rootSpace(hand, new Vector3());
    const middle = this.model.getObjectByName(`middle_01_${side}`);
    const index = this.model.getObjectByName(`index_01_${side}`);
    const pinky = this.model.getObjectByName(`pinky_01_${side}`);
    const thumb = this.model.getObjectByName(`thumb_02_${side}`) ?? this.model.getObjectByName(`thumb_01_${side}`);
    const along = middle !== undefined && middle !== null ? rootSpace(middle, new Vector3()).sub(wrist).normalize() : new Vector3(0, -1, 0);
    const across =
      index !== undefined && index !== null && pinky !== undefined && pinky !== null
        ? rootSpace(index, new Vector3()).sub(rootSpace(pinky, new Vector3())).normalize()
        : new Vector3(0, 0, 1);
    const palm = new Vector3(side === 'l' ? -1 : 1, 0, 0);
    const inHand = (v: Vector3): Vector3 => this.axisIn(hand, v);
    const thumbLocal =
      thumb !== undefined && thumb !== null ? inHand(rootSpace(thumb, new Vector3()).sub(wrist).normalize()) : inHand(new Vector3(0, 0, 1));
    const fingers: Finger[] = [];
    for (const name of FINGERS) {
      const chain: Object3D[] = [];
      for (let i = 1; i <= 3; i += 1) {
        const bone = this.model.getObjectByName(`${name}_0${i}_${side}`);
        if (bone !== undefined && bone !== null) chain.push(bone);
      }
      const first = chain[0];
      if (first === undefined) continue;
      const tip = this.model.getObjectByName(`${name}_04_leaf_${side}`) ?? this.model.getObjectByName(`${name}_04_${side}`) ?? chain[chain.length - 1] ?? null;
      // Choose the sign that curls the fingertip toward the palm (toward the body), for every segment alike.
      let flip = 1;
      if (tip !== null) {
        const before = rootSpace(tip, new Vector3());
        const saved = first.quaternion.clone();
        first.quaternion.multiply(quatC.setFromAxisAngle(this.axisIn(first, across), 0.4));
        first.updateMatrixWorld(true);
        const moved = rootSpace(tip, new Vector3()).sub(before);
        if (moved.dot(palm) < 0) flip = -1;
        first.quaternion.copy(saved);
        first.updateMatrixWorld(true);
      }
      const axes = chain.map((bone) => this.axisIn(bone, across).multiplyScalar(flip));
      fingers.push({ bones: chain, tip, axes, rests: chain.map((b) => b.quaternion.clone()), weight: FINGER_WEIGHT[name] });
    }
    this.hands[side] = {
      hand,
      rest: hand.quaternion.clone(),
      fingers,
      thumbLocal,
      twistAxis: inHand(along),
      bendAxis: inHand(side === 'l' ? across.clone().negate() : across),
    };
  }

  /** Face, hands, and arms back to exact rest. */
  resetTalking(): void {
    this.talkActive = false;
    this.applyFace(null, 0);
    this.applyArms(null, 0, 0, 0, 0);
  }

  /** Mouth, lips, and head. `null` poses the face at zero weight (rest). */
  applyFace(pose: TalkingPose | null, blend: number): void {
    const jaw = this.bones.get('jaw');
    const jawRest = this.rest.get('jaw');
    const opening = pose === null ? 0 : pose.mouth * (1 - 0.65 * pose.press) * blend;
    if (jaw !== undefined && jawRest !== undefined && this.jawAxis !== null) {
      jaw.quaternion.copy(jawRest).multiply(quatA.setFromAxisAngle(this.jawAxis, opening * 0.14));
    }
    const spread = pose === null ? 0 : pose.spread * blend;
    const round = pose === null ? 0 : pose.round * blend;
    const press = pose === null ? 0 : pose.press * blend;
    for (const name of LIP_BONES) {
      const bone = this.bones.get(name);
      const base = this.lipRest.get(name);
      const axes = this.lipAxes.get(name);
      if (bone === undefined || base === undefined || axes === undefined) continue;
      const corner = name.startsWith('mouth_corner');
      const upper = name.startsWith('lip_upper');
      const centre = name === 'lip_upper' || name === 'lip_lower';
      const lateral = name.endsWith('_l') ? 1 : name.endsWith('_r') ? -1 : 0;
      const width = (0.0018 * spread - 0.0028 * round) * lateral;
      const lift = corner ? -0.00025 * opening : upper ? 0.001 * opening - 0.0004 * press : -0.0005 * opening + 0.0005 * press;
      const forward = round * (corner ? -0.0003 : centre ? 0.0019 : 0.0012);
      bone.position.copy(base).addScaledVector(axes.across, width).addScaledVector(axes.up, lift).addScaledVector(axes.forward, forward);
    }
    const head = this.bones.get('Head');
    const headRest = this.rest.get('Head');
    if (head !== undefined && headRest !== undefined && !this.headScaleHidden) {
      head.quaternion.copy(headRest);
      if (pose !== null && blend > 0) {
        head.rotateY(pose.headYaw * blend);
        head.rotateX(pose.headPitch * blend);
      }
    }
  }

  /**
   * Arms, wrists, and fingers. Talking gestures fade out with `blend`; a raised right hand (the vote) and a
   * left-hand reaction keep their own pose, independent of each other and of speech.
   */
  applyArms(pose: TalkingPose | null, blend: number, rightLift: number, reactionLift: number, reactionUp: number): void {
    const talking = pose !== null && blend > 0;
    this.talkActive = talking;
    const root = this.root;
    const slerpBack = talking ? 1 - blend * smoothstep((pose as TalkingPose).gesture, 0, 0.1) : 1;
    for (const side of ['l', 'r'] as const) {
      const upper = this.bones.get(`upperarm_${side}`);
      const lower = this.bones.get(`lowerarm_${side}`);
      const hand = this.bones.get(`hand_${side}`);
      const upperRest = this.rest.get(`upperarm_${side}`);
      const lowerRest = this.rest.get(`lowerarm_${side}`);
      if (upper === undefined || lower === undefined || hand === undefined || upperRest === undefined || lowerRest === undefined) continue;
      const left = side === 'l';
      const busy = left ? reactionLift > 0 : rightLift > 0;
      if (busy) {
        const lift = left ? reactionLift : rightLift;
        const t = smoothstep(lift);
        const upperDir = left
          ? scratchA.copy(toVector(REST_UPPER_LEFT)).lerp(REACT_UPPER_LEFT, t)
          : scratchA.copy(toVector(REST_UPPER_RIGHT)).lerp(RAISED_UPPER_RIGHT, t);
        const lowerDir = left
          ? scratchC.copy(toVector(REST_LOWER_LEFT)).lerp(REACT_LOWER_LEFT, t)
          : scratchC.copy(toVector(REST_LOWER_RIGHT)).lerp(RAISED_LOWER_RIGHT, t);
        if (upperDir.lengthSq() < 1e-6) upperDir.set(-1, 0, 0.1);
        if (lowerDir.lengthSq() < 1e-6) lowerDir.set(-1, 0, 0.1);
        aimBone(root, upper, lower, upperDir.clone().normalize(), upperRest);
        aimBone(root, lower, hand, lowerDir.clone().normalize(), lowerRest);
        if (left) this.poseReactionHand(t, reactionUp);
        else this.poseHandRest(side);
        continue;
      }
      if (talking) {
        const p = pose as TalkingPose;
        const upperDir = toVector(left ? p.upperLeft : p.upperRight);
        const lowerDir = toVector(left ? p.lowerLeft : p.lowerRight);
        aimBone(root, upper, lower, upperDir, upperRest);
        aimBone(root, lower, hand, lowerDir, lowerRest);
        upper.quaternion.slerp(upperRest, slerpBack);
        lower.quaternion.slerp(lowerRest, slerpBack);
        this.poseHandTalk(side, left ? p.wristLeft : p.wristRight, left ? p.curlLeft : p.curlRight, left ? p.gestureLeft : p.gestureRight, blend);
      } else {
        upper.quaternion.copy(upperRest);
        lower.quaternion.copy(lowerRest);
        this.poseHandRest(side);
      }
    }
  }

  private poseHandRest(side: Side): void {
    const rig = this.hands[side];
    if (rig === undefined) return;
    rig.hand.quaternion.copy(rig.rest);
    if (side === 'l' && this.reactionBasis) this.reactionBasis.thumb.quaternion.copy(this.reactionBasis.thumbRest);
    for (const finger of rig.fingers) finger.bones.forEach((bone, i) => bone.quaternion.copy(finger.rests[i] as Quaternion));
  }

  private poseHandTalk(side: Side, wrist: number, curl: number, gesture: number, blend: number): void {
    const rig = this.hands[side];
    if (rig === undefined) return;
    const w = wrist * blend * (side === 'l' ? 1 : -1);
    if (side === 'l' && this.reactionBasis) this.reactionBasis.thumb.quaternion.copy(this.reactionBasis.thumbRest);
    rig.hand.quaternion
      .copy(rig.rest)
      .multiply(quatA.setFromAxisAngle(rig.twistAxis, w))
      .multiply(quatB.setFromAxisAngle(rig.bendAxis, 0.055 * gesture * blend));
    for (const finger of rig.fingers) {
      finger.bones.forEach((bone, i) => {
        bone.quaternion
          .copy(finger.rests[i] as Quaternion)
          .multiply(quatA.setFromAxisAngle(finger.axes[i] as Vector3, curl * blend * finger.weight * (SEGMENT_WEIGHT[i] ?? 0.4)));
      });
    }
  }

  /** Roll the forearm into a thumbs gesture while keeping the wrist in its neutral pose. */
  private poseReactionHand(lift: number, up: number): void {
    const r = this.reactionBasis;
    const hand = this.hands.l?.hand;
    const lower = this.bones.get('lowerarm_l');
    if (!r || !hand || !lower) return;
    hand.quaternion.copy(r.rest);
    const forearmAxis = hand.getWorldPosition(new Vector3()).sub(lower.getWorldPosition(new Vector3())).normalize();
    const currentThumb = r.thumbAxis.clone().applyQuaternion(hand.getWorldQuaternion(new Quaternion())).projectOnPlane(forearmAxis).normalize();
    const targetThumb = new Vector3(0, up >= 0 ? 1 : -1, 0)
      .applyQuaternion(this.root.getWorldQuaternion(new Quaternion())).projectOnPlane(forearmAxis).normalize();
    const roll = Math.atan2(forearmAxis.dot(currentThumb.clone().cross(targetThumb)), currentThumb.dot(targetThumb));
    const localAxis = forearmAxis.applyQuaternion(lower.getWorldQuaternion(new Quaternion()).invert()).normalize();
    lower.quaternion.multiply(quatA.setFromAxisAngle(localAxis, roll * lift));
    r.thumb.quaternion.slerpQuaternions(r.thumbRest, r.thumbExtended, lift);
    for (const joint of r.fingers) joint.bone.quaternion.copy(joint.rest).multiply(quatA.setFromAxisAngle(joint.axis, joint.curl * lift));
  }

  /** Records the current rotation of every fall bone as the blend start. */
  captureFallStart(): void {
    this.fallStart = new Map();
    this.pleaEnd = new Map();
    for (const name of FALL_BONES) {
      const bone = this.bones.get(name);
      if (bone === undefined) continue;
      this.fallStart.set(name, bone.quaternion.clone());
      if (PLEAD_ARM_SET.has(name)) this.pleaEnd.set(name, bone.quaternion.clone());
    }
  }

  /**
   * Every fall bone found on the rig is `slerp(start, rest x pose, blend)`, except the arms during the
   * plea: those are aimed along the plea's chest-space directions (build/21). From support loss the arms
   * slerp from their last plea rotation into the fall clip by `armHandoff`.
   */
  applyFall(sample: FallSample): void {
    const eulers = fallBoneEulers(sample.pose);
    for (const name of FALL_BONES as readonly BoneName[]) {
      if (!sample.dropping && PLEAD_ARM_SET.has(name)) continue;
      const bone = this.bones.get(name);
      const rest = this.rest.get(name);
      const start = this.fallStart.get(name);
      if (bone === undefined || rest === undefined || start === undefined) continue;
      const [x, y, z] = eulers[name];
      quatA.setFromEuler(eulerA.set(x, y, z, 'YXZ'));
      quatB.copy(rest).multiply(quatA);
      bone.quaternion.slerpQuaternions(start, quatB, sample.blend);
    }
    if (!sample.dropping) this.aimPleadArms(sample.arms, sample.blend);
    else if (sample.armHandoff < 1) this.handOffArms(sample.armHandoff);
  }

  /** Aims the upper arms, forearms and hands along the plea's directions, turned with the chest. */
  private aimPleadArms(arms: PleadArms, blend: number): void {
    const root = this.root;
    const chest = this.bones.get('spine_03');
    if (chest !== undefined && this.chestRest !== null) this.inRoot(chest, chestDelta).multiply(pleaQuat.copy(this.chestRest).invert());
    else chestDelta.identity();
    for (const side of ['l', 'r'] as const) {
      const left = side === 'l';
      const upper = this.bones.get(`upperarm_${side}`);
      const lower = this.bones.get(`lowerarm_${side}`);
      const hand = this.bones.get(`hand_${side}`);
      const upperRest = this.rest.get(`upperarm_${side}`);
      const lowerRest = this.rest.get(`lowerarm_${side}`);
      const handRest = this.rest.get(`hand_${side}`);
      if (upper === undefined || lower === undefined || hand === undefined) continue;
      if (upperRest === undefined || lowerRest === undefined || handRest === undefined) continue;
      aimBone(root, upper, lower, pleaDirection.copy(left ? arms.upperL : arms.upperR).applyQuaternion(chestDelta), upperRest);
      aimBone(root, lower, hand, pleaDirection.copy(left ? arms.lowerL : arms.lowerR).applyQuaternion(chestDelta), lowerRest);
      const knuckle = this.knuckles.get(side);
      if (knuckle !== undefined) {
        aimBone(root, hand, knuckle, pleaDirection.copy(left ? arms.handL : arms.handR).applyQuaternion(chestDelta), handRest);
        hand.quaternion.slerpQuaternions(handRest, pleaQuat.copy(hand.quaternion), arms.handAim);
      } else {
        hand.quaternion.copy(handRest);
      }
      this.blendPleaBone(`upperarm_${side}`, upper, blend);
      this.blendPleaBone(`lowerarm_${side}`, lower, blend);
      this.blendPleaBone(`hand_${side}`, hand, blend);
    }
  }

  /** Blends an aimed arm bone in from its fall start and remembers it as the hand-off start. */
  private blendPleaBone(name: string, bone: Object3D, blend: number): void {
    const start = this.fallStart.get(name);
    if (start !== undefined) bone.quaternion.slerpQuaternions(start, pleaQuat.copy(bone.quaternion), blend);
    this.pleaEnd.get(name)?.copy(bone.quaternion);
  }

  /** `slerp(last plea rotation, fall clip rotation, handoff)` for the arm bones. */
  private handOffArms(handoff: number): void {
    for (const name of PLEAD_ARM_BONES) {
      const bone = this.bones.get(name);
      const end = this.pleaEnd.get(name);
      if (bone === undefined || end === undefined) continue;
      bone.quaternion.slerpQuaternions(end, pleaQuat.copy(bone.quaternion), Math.max(0, handoff));
    }
  }

  /** Head collapses to a point so your own head never fills your view. */
  hideHead(hidden: boolean): void {
    const head = this.bones.get('Head');
    if (head === undefined) return;
    this.headScaleHidden = hidden;
    head.scale.setScalar(hidden ? HIDDEN_HEAD_SCALE : 1);
  }

  /** Head bone world position and rotation for the fall's eye point (never affected by head hiding). */
  headPose(position: Vector3, quaternion: Quaternion): boolean {
    const head = this.bones.get('Head');
    if (head === undefined) return false;
    const saved = head.scale.x;
    if (this.headScaleHidden) {
      head.scale.setScalar(1);
      head.updateMatrixWorld(true);
    }
    head.getWorldPosition(position);
    head.getWorldQuaternion(quaternion);
    if (this.headScaleHidden) {
      head.scale.setScalar(saved);
      head.updateMatrixWorld(true);
    }
    return true;
  }

  dispose(): void {
    this.bones.clear();
    this.rest.clear();
    this.lipRest.clear();
    this.lipAxes.clear();
    this.fallStart.clear();
    this.pleaEnd.clear();
    this.knuckles.clear();
  }
}
