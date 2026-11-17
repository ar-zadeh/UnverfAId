import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Group, Object3D, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { AvatarRig } from '../../src/client/scene/avatarRig.js';
import { AVATARS, type AvatarSpec } from '../../src/client/scene/avatars.js';
import { createTalkingPose } from '../../src/client/scene/talkingAnimation.js';

const MODELS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../build/assets/runtime/public/models/realistic');

interface GltfNode {
  name?: string;
  translation?: [number, number, number];
  rotation?: [number, number, number, number];
  scale?: [number, number, number];
  matrix?: number[];
  children?: number[];
}

/** Load the shipped bone transforms without decoding meshes or browser-only textures. */
function makeRig(spec: AvatarSpec): { root: Group; model: Group; rig: AvatarRig } {
  const bytes = readFileSync(path.join(MODELS, spec.folder, spec.file));
  const json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8')) as {
    nodes: GltfNode[];
    scenes: { nodes: number[] }[];
    scene?: number;
  };
  const nodes = json.nodes.map((entry) => {
    const node = new Object3D();
    node.name = entry.name ?? '';
    if (entry.matrix) {
      node.matrix.fromArray(entry.matrix);
      node.matrix.decompose(node.position, node.quaternion, node.scale);
    } else {
      if (entry.translation) node.position.fromArray(entry.translation);
      if (entry.rotation) node.quaternion.fromArray(entry.rotation);
      if (entry.scale) node.scale.fromArray(entry.scale);
    }
    return node;
  });
  json.nodes.forEach((entry, index) => entry.children?.forEach((child) => nodes[index]!.add(nodes[child]!)));
  const model = new Group();
  for (const index of json.scenes[json.scene ?? 0]!.nodes) model.add(nodes[index]!);
  const root = new Group();
  root.add(model);
  const rig = new AvatarRig(model, model);
  rig.poseRelaxed();
  root.position.set(2, 0.3, -4);
  root.rotation.y = 1.7;
  rig.setRoot(root);
  rig.prepare();
  // Breathing applies a slight nonuniform scale after the rig has been prepared.
  model.scale.y = 1.004;
  return { root, model, rig };
}

describe('avatar thumb reactions', () => {
  it.each(AVATARS.map((spec) => [spec.id, spec] as const))('%s keeps its wrist aligned through both gestures and restores its resting hand', (_id, spec) => {
    const { root, model, rig } = makeRig(spec);
    // Matrix decomposition under the breathing scale can return slightly nonunit quaternions.
    const angle = (a: Quaternion, b: Quaternion): number => a.clone().normalize().angleTo(b.clone().normalize());
    const position = (name: string): Vector3 => root.worldToLocal(rig.bone(name)!.getWorldPosition(new Vector3()));
    const direction = (from: string, to: string): Vector3 => position(to).sub(position(from)).normalize();
    const lower = rig.bone('lowerarm_l')!;
    const rests = new Map<Object3D, Quaternion>();
    model.traverse((bone) => rests.set(bone, bone.quaternion.clone()));
    rig.applyArms(null, 0, 1, 0, 1);
    const vote = ['upperarm_r', 'lowerarm_r', 'hand_r'].map((name) => rig.bone(name)!.quaternion.clone());
    for (const sign of [1, -1]) {
      rig.applyArms(null, 0, 1, 0, sign);
      let previous = lower.quaternion.clone();
      for (let frame = 1; frame <= 20; frame += 1) {
        rig.applyArms(null, 0, 1, frame / 20, sign);
        // The hand must extend the forearm, never fold back into the sleeve.
        const bend = direction('lowerarm_l', 'hand_l').angleTo(direction('hand_l', 'middle_01_l'));
        expect(bend, `wrist bend at frame ${frame}, sign ${sign}`).toBeLessThan(Math.PI / 6);
        expect(angle(previous, lower.quaternion), `forearm jump at frame ${frame}, sign ${sign}`).toBeLessThan(0.4);
        previous.copy(lower.quaternion);
      }
      expect(direction('thumb_01_l', 'thumb_04_leaf_l').y * sign).toBeGreaterThan(0.8);
      expect(angle(rig.bone('middle_02_l')!.quaternion, rests.get(rig.bone('middle_02_l')!)!)).toBeGreaterThan(1);
      ['upperarm_r', 'lowerarm_r', 'hand_r'].forEach((name, i) => {
        expect(angle(rig.bone(name)!.quaternion, vote[i]!)).toBeLessThan(0.001);
      });
      rig.applyArms(null, 0, 1, 1, sign);
      expect(angle(previous, lower.quaternion)).toBeLessThan(0.001);
      for (let frame = 19; frame >= 0; frame -= 1) {
        rig.applyArms(null, 0, 1, frame / 20, sign);
        expect(angle(previous, lower.quaternion), `lowering frame ${frame}, sign ${sign}`).toBeLessThan(0.4);
        previous.copy(lower.quaternion);
      }
      rig.applyArms(null, 0, 0, 0, sign);
      for (const [bone, rest] of rests) expect(angle(bone.quaternion, rest), bone.name).toBeLessThan(0.001);
      // A reaction can also end while the character is speaking.
      rig.applyArms(null, 0, 0, 1, sign);
      rig.applyArms(createTalkingPose(), 1, 0, 0, sign);
      const thumb = rig.bone('thumb_01_l')!;
      expect(angle(thumb.quaternion, rests.get(thumb)!)).toBeLessThan(0.001);
    }
  });
});
