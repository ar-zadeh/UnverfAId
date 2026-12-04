// The supplied avatars' bone hierarchies, posed and prepared the way character.ts does it, without
// decoding meshes or browser-only textures.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Group, Object3D } from 'three';
import { AvatarRig } from '../../src/client/scene/avatarRig.js';
import type { AvatarSpec } from '../../src/client/scene/avatars.js';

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
export function makeRig(spec: AvatarSpec): { root: Group; model: Group; rig: AvatarRig } {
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
