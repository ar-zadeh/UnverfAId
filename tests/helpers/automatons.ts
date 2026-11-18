// Fixtures for the fallen automatons (build/17): the real glTF files read straight from build/assets,
// without a browser or GLTFLoader, and small fake robot scenes for the loader.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BoxGeometry, Group, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { AUTOMATON_SCALE, type AutomatonFetcher, type AutomatonPlacement, type AutomatonPose } from '../../src/client/scene/fallenAutomatons.js';

export const AUTOMATON_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../build/assets/runtime/public/models/fallen-automaton');

export const AUTOMATON_MATERIALS = [
  'Automaton | worn steel',
  'Automaton | edge steel',
  'Automaton | blackened iron',
  'Automaton | tarnished brass',
  'Automaton | joints and sockets',
  'Automaton | dead lenses',
  'Automaton | old copper wires',
] as const;

export interface GltfNode {
  name?: string;
  mesh?: number;
  children?: number[];
  translation?: [number, number, number];
  rotation?: [number, number, number, number];
  scale?: [number, number, number];
  matrix?: number[];
}

export interface GltfJson {
  asset: { version: string };
  scene?: number;
  scenes: { nodes: number[] }[];
  nodes: GltfNode[];
  meshes: { primitives: { attributes: Record<string, number> }[] }[];
  accessors: { bufferView: number; byteOffset?: number; count: number; componentType: number; type: string }[];
  bufferViews: { buffer: number; byteOffset?: number }[];
  buffers: { uri?: string; byteLength: number }[];
  materials: { name: string; doubleSided?: boolean }[];
  images?: unknown[];
  textures?: unknown[];
  extensionsUsed?: string[];
  extensionsRequired?: string[];
}

export interface AutomatonFile {
  json: GltfJson;
  bin: Buffer;
}

export function readAutomatonFile(pose: AutomatonPose): AutomatonFile {
  const json = JSON.parse(readFileSync(path.join(AUTOMATON_DIR, `robot_${pose}.gltf`), 'utf8')) as GltfJson;
  const uri = json.buffers[0]?.uri ?? '';
  return { json, bin: readFileSync(path.join(AUTOMATON_DIR, uri)) };
}

function local(node: GltfNode): Matrix4 {
  if (node.matrix !== undefined) return new Matrix4().fromArray(node.matrix);
  return new Matrix4().compose(
    new Vector3(...(node.translation ?? [0, 0, 0])),
    new Quaternion(...(node.rotation ?? [0, 0, 0, 1])),
    new Vector3(...(node.scale ?? [1, 1, 1])),
  );
}

/** Every vertex of the file in room coordinates, placed as the game places it. */
export function placedVertices({ json, bin }: AutomatonFile, placement: AutomatonPlacement, scale = AUTOMATON_SCALE): Vector3[] {
  const place = new Matrix4().compose(
    new Vector3(placement.x, 0, placement.z),
    new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), placement.yaw),
    new Vector3(scale, scale, scale),
  );
  const points: Vector3[] = [];
  const walk = (index: number, parent: Matrix4): void => {
    const node = json.nodes[index] as GltfNode;
    const world = parent.clone().multiply(local(node));
    if (node.mesh !== undefined) {
      for (const primitive of json.meshes[node.mesh]?.primitives ?? []) {
        const accessor = json.accessors[primitive.attributes.POSITION as number]!;
        const view = json.bufferViews[accessor.bufferView]!;
        const offset = bin.byteOffset + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
        const data = new Float32Array(bin.buffer.slice(offset, offset + accessor.count * 12));
        for (let i = 0; i < accessor.count; i += 1) points.push(new Vector3(data[i * 3], data[i * 3 + 1], data[i * 3 + 2]).applyMatrix4(world));
      }
    }
    for (const child of node.children ?? []) walk(child, world);
  };
  for (const root of json.scenes[json.scene ?? 0]?.nodes ?? []) walk(root, place);
  return points;
}

/** Names of the direct children of the node called `name`. */
export function childNames(json: GltfJson, name: string): string[] {
  const node = json.nodes.find((n) => n.name === name);
  return (node?.children ?? []).map((i) => json.nodes[i]?.name ?? '');
}

export function poseFromUrl(url: string): AutomatonPose {
  const match = /robot_(default|hands_extended|headless)\.gltf$/.exec(url);
  if (match === null) throw new Error(`Not an automaton URL: ${url}`);
  return match[1] as AutomatonPose;
}

export interface FakeAutomatonFetcher {
  fetch: AutomatonFetcher;
  urls: string[];
  /** Every material handed out, duplicates included. */
  made: MeshStandardMaterial[];
}

/** Answers every pose at once with `fakeAutomatonScene`. */
export function fakeAutomatonFetcher(): FakeAutomatonFetcher {
  const urls: string[] = [];
  const made: MeshStandardMaterial[] = [];
  return {
    urls,
    made,
    fetch: (url) => {
      urls.push(url);
      return Promise.resolve({ scene: fakeAutomatonScene(poseFromUrl(url), made) });
    },
  };
}

/**
 * A stand-in for one loaded pose: a 3.2 m × 0.5 m × 1 m body lying on the floor along x, one mesh per
 * material name, each with its own fresh material, as GLTFLoader gives every file its own materials.
 * Every material made is pushed to `made`.
 */
export function fakeAutomatonScene(pose: AutomatonPose, made: MeshStandardMaterial[] = []): Group {
  const scene = new Group();
  const root = new Group();
  root.name = 'FallenAutomaton';
  scene.add(root);
  const names = AUTOMATON_MATERIALS.filter((name) => pose !== 'headless' || name !== 'Automaton | dead lenses');
  names.forEach((name, i) => {
    const material = new MeshStandardMaterial({ name, metalness: 0.8, roughness: 0.4 });
    made.push(material);
    const part = new Mesh(new BoxGeometry(3.2 / names.length, 0.5, 1), material);
    part.name = `part-${i}`;
    part.position.set(-1.6 + (3.2 / names.length) * (i + 0.5), 0.25, 0);
    root.add(part);
  });
  return scene;
}
