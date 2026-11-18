// Three wrecked automatons on the bunker floor (build/17): set dressing in every game of up to 13 seats,
// tied to no player and no elimination. The three poses are fetched once each in the background; their
// materials are shared by name across the files and get the room reflection. A failed load leaves a
// bare floor and one warning. A load that lands after disposal is released at once and never added.

import { Group, type BufferGeometry, type Material, type Mesh, type MeshStandardMaterial, type Object3D, type Texture } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export type AutomatonPose = 'default' | 'hands_extended' | 'headless';

export interface AutomatonPlacement {
  pose: AutomatonPose;
  x: number;
  z: number;
  /** `rotation.y` in radians; at 0 the head points to −x. */
  yaw: number;
}

/** About 3.2 m head to toe as modelled; a little over 2.1 m in the room. */
export const AUTOMATON_SCALE = 0.66;
/** Bigger tables push the hatch frames out over the robots, so there they are left out. */
export const AUTOMATON_MAX_SEATS = 13;
/** Reflection strength of every robot material. */
export const AUTOMATON_GLEAM = 0.9;

export const AUTOMATON_PLACEMENTS: readonly AutomatonPlacement[] = [
  { pose: 'headless', x: -5.8, z: -3.8, yaw: 0.45 },
  { pose: 'hands_extended', x: 5.5, z: -3.4, yaw: Math.PI - 0.3 },
  { pose: 'default', x: -5.6, z: 4.4, yaw: -0.4 },
];

export function automatonUrl(pose: AutomatonPose, baseUrl: string): string {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return `${base}models/fallen-automaton/robot_${pose}.gltf`;
}

/** True when the robots are shown at a table of `count` seats. */
export function automatonsShown(count: number): boolean {
  return count <= AUTOMATON_MAX_SEATS;
}

export interface AutomatonSource {
  scene: Group;
}

export type AutomatonFetcher = (url: string) => Promise<AutomatonSource>;

/** What the robots need from `Surfaces`. */
export interface AutomatonReflector {
  reflect(material: MeshStandardMaterial, gleam: number): void;
}

export interface FallenAutomatonsOptions {
  baseUrl: string;
  surfaces: AutomatonReflector;
  /** Where the group goes once every robot is placed: the room's `persistent` group. */
  parent: Object3D;
  /** Replaces the GLTFLoader fetch (tests). */
  fetcher?: AutomatonFetcher;
}

function defaultFetcher(): AutomatonFetcher {
  const loader = new GLTFLoader();
  return (url) => loader.loadAsync(url).then((gltf) => ({ scene: gltf.scene }));
}

function meshesOf(root: Object3D): Mesh[] {
  const meshes: Mesh[] = [];
  root.traverse((object) => {
    if ((object as Mesh).isMesh === true) meshes.push(object as Mesh);
  });
  return meshes;
}

function materialsOf(mesh: Mesh): Material[] {
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

/**
 * Disposes of the geometry, materials and own textures under `root`. The room reflection (`envMap`)
 * belongs to `Surfaces` and is left alone.
 */
function release(root: Object3D): void {
  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  for (const mesh of meshesOf(root)) {
    geometries.add(mesh.geometry);
    for (const material of materialsOf(mesh)) materials.add(material);
  }
  const textures = new Set<Texture>();
  for (const material of materials) {
    for (const [key, value] of Object.entries(material)) {
      if (key !== 'envMap' && value !== null && typeof value === 'object' && (value as Texture).isTexture === true) textures.add(value as Texture);
    }
    material.dispose();
  }
  for (const texture of textures) texture.dispose();
  for (const geometry of geometries) geometry.dispose();
}

export class FallenAutomatons {
  /** The placed robots; added to the parent only once all of them are in it. */
  readonly group = new Group();
  private readonly fetcher: AutomatonFetcher;
  private loading: Promise<boolean> | null = null;
  private disposed = false;

  constructor(private readonly options: FallenAutomatonsOptions) {
    this.group.name = 'fallen-automatons';
    this.fetcher = options.fetcher ?? defaultFetcher();
  }

  /**
   * Fetches every pose once and places the robots. Resolves true when they are in the room, false on a
   * failure or after disposal; it never rejects. Calling it again returns the same load.
   */
  load(): Promise<boolean> {
    this.loading ??= this.fetchAll();
    return this.loading;
  }

  /** Shows the robots at tables of up to `AUTOMATON_MAX_SEATS` seats, all together. A later load keeps it. */
  layout(count: number): void {
    this.group.visible = automatonsShown(count);
  }

  get loaded(): boolean {
    return this.group.parent !== null;
  }

  private async fetchAll(): Promise<boolean> {
    const poses = [...new Set(AUTOMATON_PLACEMENTS.map((p) => p.pose))];
    const results = await Promise.allSettled(poses.map((pose) => this.fetcher(automatonUrl(pose, this.options.baseUrl))));
    const scenes = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value.scene] : []));
    if (this.disposed || scenes.length !== poses.length) {
      for (const scene of scenes) release(scene);
      if (!this.disposed) {
        const failure = results.find((result) => result.status === 'rejected');
        console.warn('The fallen automatons could not be loaded; the bunker floor stays bare.', failure?.reason);
      }
      return false;
    }
    this.shareMaterials(scenes);
    const sources = new Map(poses.map((pose, i) => [pose, scenes[i] as Group]));
    const used = new Set<AutomatonPose>();
    for (const placement of AUTOMATON_PLACEMENTS) {
      const source = sources.get(placement.pose) as Group;
      const robot = used.has(placement.pose) ? source.clone() : source;
      used.add(placement.pose);
      robot.name = `automaton-${placement.pose}`;
      robot.position.set(placement.x, 0, placement.z);
      robot.rotation.set(0, placement.yaw, 0);
      robot.scale.setScalar(AUTOMATON_SCALE);
      this.group.add(robot);
    }
    this.options.parent.add(this.group);
    return true;
  }

  /** Keeps one material per name across all files, disposes of the duplicates, and reflects the rest. */
  private shareMaterials(scenes: Group[]): void {
    const kept = new Map<string, Material>();
    const duplicates = new Set<Material>();
    const keep = (material: Material): Material => {
      const existing = kept.get(material.name);
      if (existing === undefined) {
        kept.set(material.name, material);
        return material;
      }
      if (existing !== material) duplicates.add(material);
      return existing;
    };
    for (const scene of scenes) {
      for (const mesh of meshesOf(scene)) {
        mesh.material = Array.isArray(mesh.material) ? mesh.material.map(keep) : keep(mesh.material);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    }
    for (const material of duplicates) material.dispose();
    for (const material of kept.values()) {
      if ((material as MeshStandardMaterial).isMeshStandardMaterial === true) this.options.surfaces.reflect(material as MeshStandardMaterial, AUTOMATON_GLEAM);
    }
  }

  /** Disposes of the robots' geometry and shared materials and takes the group out of the room. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    release(this.group);
    this.group.clear();
    this.group.removeFromParent();
  }
}
