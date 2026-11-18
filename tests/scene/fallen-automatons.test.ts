// 06-scene-and-audio, build/17: the fallen automatons. The real glTF files (format, node tree, and where
// every vertex lands in the room), then the loader through BunkerRoom with fake robot scenes.
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { Group, Mesh, MeshStandardMaterial, Scene, Texture, Vector3, type Material, type TextureLoader } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AUTOMATON_MAX_SEATS,
  AUTOMATON_PLACEMENTS,
  AUTOMATON_SCALE,
  FallenAutomatons,
  automatonUrl,
  type AutomatonPose,
  type AutomatonSource,
} from '../../src/client/scene/fallenAutomatons.js';
import { HATCH_FRAME_SIDE, MAX_SEATS, MIN_SEATS, ROOM_HALF_DEPTH, ROOM_HALF_WIDTH, pointInsideAnyFrame, seatRadius } from '../../src/client/scene/layout.js';
import { PhaseLighting } from '../../src/client/scene/phaseLighting.js';
import { BunkerRoom } from '../../src/client/scene/room.js';
import { Surfaces } from '../../src/client/scene/roomSurfaces.js';
import {
  AUTOMATON_DIR,
  AUTOMATON_MATERIALS,
  childNames,
  fakeAutomatonFetcher,
  fakeAutomatonScene,
  placedVertices,
  poseFromUrl,
  readAutomatonFile,
} from '../helpers/automatons.js';

const NEVER_LOADS = { load: () => undefined } as unknown as TextureLoader;
const POSES: readonly AutomatonPose[] = ['default', 'hands_extended', 'headless'];
const placementOf = (pose: AutomatonPose) => AUTOMATON_PLACEMENTS.find((p) => p.pose === pose)!;

const rooms: BunkerRoom[] = [];

function room(fetchAutomaton?: (url: string) => Promise<AutomatonSource>): BunkerRoom {
  const scene = new Scene();
  const made = new BunkerRoom(scene, new PhaseLighting(scene), { baseUrl: '/', loader: NEVER_LOADS, fetchAutomaton });
  rooms.push(made);
  return made;
}

afterEach(() => {
  for (const r of rooms.splice(0)) r.dispose();
});

function materialsIn(root: Group): Set<Material> {
  const found = new Set<Material>();
  root.traverse((object) => {
    const mesh = object as Mesh;
    if (mesh.isMesh !== true) return;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) found.add(material);
  });
  return found;
}

function watchDisposal(materials: readonly Material[]): Set<Material> {
  const disposed = new Set<Material>();
  for (const material of materials) material.addEventListener('dispose', () => disposed.add(material));
  return disposed;
}

/** A fetcher whose answers the test releases by hand. */
function deferredFetcher(): { fetch: (url: string) => Promise<AutomatonSource>; resolveAll(): void; scenes: Group[] } {
  const pending: { pose: AutomatonPose; resolve: (source: AutomatonSource) => void }[] = [];
  const scenes: Group[] = [];
  return {
    scenes,
    fetch: (url) => new Promise((resolve) => pending.push({ pose: poseFromUrl(url), resolve })),
    resolveAll() {
      for (const { pose, resolve } of pending.splice(0)) {
        const scene = fakeAutomatonScene(pose);
        scenes.push(scene);
        resolve({ scene });
      }
    },
  };
}

describe('the fallen automaton files', () => {
  it.each(POSES)('%s parses, references only its own .bin, and has no extensions, images or textures', (pose) => {
    const { json, bin } = readAutomatonFile(pose);
    expect(json.asset.version).toBe('2.0');
    expect(json.buffers).toEqual([{ uri: `robot_${pose}.bin`, byteLength: bin.byteLength }]);
    expect(existsSync(path.join(AUTOMATON_DIR, `robot_${pose}.bin`))).toBe(true);
    expect(statSync(path.join(AUTOMATON_DIR, `robot_${pose}.bin`)).size).toBe(bin.byteLength);
    expect(json.extensionsRequired).toBeUndefined();
    expect(json.extensionsUsed).toBeUndefined();
    expect(json.images).toBeUndefined();
    expect(json.textures).toBeUndefined();
    const expected = AUTOMATON_MATERIALS.filter((name) => pose !== 'headless' || name !== 'Automaton | dead lenses');
    expect(json.materials.map((m) => m.name).sort()).toEqual([...expected].sort());
    expect(json.materials.every((m) => m.doubleSided !== true)).toBe(true);
    for (const mesh of json.meshes) for (const primitive of mesh.primitives) expect(Object.keys(primitive.attributes).sort()).toEqual(['NORMAL', 'POSITION']);
  });

  it('has the node tree of each pose: the stumps, and the severed pieces straight under the root', () => {
    const names = (pose: AutomatonPose) => new Set(readAutomatonFile(pose).json.nodes.map((n) => n.name));
    const body = ['FallenAutomaton', 'torso', 'debris', 'upper_arm_L', 'lower_arm_L', 'hand_L', 'upper_arm_R', 'lower_arm_R', 'hand_R', 'thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R'];

    const plain = names('default');
    for (const name of [...body, 'head']) expect(plain.has(name), name).toBe(true);
    for (const name of ['neck_stump', 'wrist_stump_L', 'wrist_stump_R', 'knee_stump_R']) expect(plain.has(name), name).toBe(false);

    const headless = readAutomatonFile('headless').json;
    const headlessNames = names('headless');
    expect(headlessNames.has('head')).toBe(false);
    for (const name of [...body, 'neck_stump', 'wrist_stump_L', 'wrist_stump_R']) expect(headlessNames.has(name), name).toBe(true);
    expect(childNames(headless, 'FallenAutomaton')).toEqual(expect.arrayContaining(['hand_L', 'hand_R', 'torso', 'debris']));
    expect(childNames(headless, 'torso')).toContain('neck_stump');
    expect(childNames(headless, 'lower_arm_L')).toEqual(['wrist_stump_L']);
    expect(childNames(headless, 'lower_arm_R')).toEqual(['wrist_stump_R']);

    const arms = readAutomatonFile('hands_extended').json;
    const armsNames = names('hands_extended');
    for (const name of [...body, 'head', 'knee_stump_R']) expect(armsNames.has(name), name).toBe(true);
    expect(childNames(arms, 'FallenAutomaton')).toEqual(expect.arrayContaining(['shin_R', 'torso', 'debris']));
    expect(childNames(arms, 'shin_R')).toEqual(['foot_R']);
    expect(childNames(arms, 'thigh_R')).toEqual(['knee_stump_R']);
  });

  it.each(POSES)('%s, placed in the room, lies on the floor with at least 2 m to every wall', (pose) => {
    const points = placedVertices(readAutomatonFile(pose), placementOf(pose));
    expect(points.length).toBeGreaterThan(10_000);
    let lowest = Infinity;
    let margin = Infinity;
    for (const p of points) {
      lowest = Math.min(lowest, p.y);
      margin = Math.min(margin, ROOM_HALF_WIDTH - Math.abs(p.x), ROOM_HALF_DEPTH - Math.abs(p.z));
    }
    expect(lowest).toBeCloseTo(0, 3);
    expect(margin).toBeGreaterThanOrEqual(2);
  });

  it('scales the modelled pose to about 2.1 m head to toe', () => {
    // Unturned at the origin, the head points to −x, so the x extent is head to toe.
    const xs = placedVertices(readAutomatonFile('default'), { pose: 'default', x: 0, z: 0, yaw: 0 }).map((p) => p.x);
    const length = Math.max(...xs) - Math.min(...xs);
    expect(length).toBeGreaterThan(2.05);
    expect(length).toBeLessThan(2.2);
    expect(length / AUTOMATON_SCALE).toBeCloseTo(3.2, 1);
  });

  it(`keeps every vertex out of every hatch frame at every table of up to ${AUTOMATON_MAX_SEATS} seats`, () => {
    const placed = POSES.map((pose) => ({ pose, points: placedVertices(readAutomatonFile(pose), placementOf(pose)) }));
    const reach = HATCH_FRAME_SIDE / 2 * Math.SQRT2;
    const inside = (points: Vector3[], count: number): number => {
      // Only a point within the frame corners' circle can be inside a frame.
      const limit = seatRadius(count) + reach;
      return points.filter((p) => Math.hypot(p.x, p.z) <= limit && pointInsideAnyFrame({ x: p.x, z: p.z }, count)).length;
    };
    for (let count = MIN_SEATS; count <= AUTOMATON_MAX_SEATS; count += 1) {
      for (const { pose, points } of placed) expect(inside(points, count), `${pose} at ${count} seats`).toBe(0);
    }
    // Contrast: at the biggest table the ring does reach the robots, which is why they are left out there.
    expect(placed.reduce((sum, { points }) => sum + inside(points, MAX_SEATS), 0)).toBeGreaterThan(0);
  });
});

describe('loading the fallen automatons', () => {
  it('fetches each pose once and places the three robots in the persistent group at their spot, yaw and scale', async () => {
    const fake = fakeAutomatonFetcher();
    const r = room(fake.fetch);
    expect(await r.automatons!.load()).toBe(true);
    expect(fake.urls.sort()).toEqual(POSES.map((pose) => automatonUrl(pose, '/')).sort());
    expect(fake.urls).toContain('/models/fallen-automaton/robot_hands_extended.gltf');
    const group = r.automatons!.group;
    expect(group.name).toBe('fallen-automatons');
    expect(group.parent).toBe(r.persistent);
    expect(group.children.map((c) => c.name).sort()).toEqual(['automaton-default', 'automaton-hands_extended', 'automaton-headless']);
    for (const placement of AUTOMATON_PLACEMENTS) {
      const robot = group.getObjectByName(`automaton-${placement.pose}`)!;
      expect(robot.position.toArray()).toEqual([placement.x, 0, placement.z]);
      expect(robot.rotation.y).toBeCloseTo(placement.yaw, 12);
      expect(robot.scale.toArray()).toEqual([AUTOMATON_SCALE, AUTOMATON_SCALE, AUTOMATON_SCALE]);
    }
    group.traverse((object) => {
      const mesh = object as Mesh;
      if (mesh.isMesh !== true) return;
      expect(mesh.castShadow).toBe(true);
      expect(mesh.receiveShadow).toBe(true);
    });
    // A second call is the same load, not a new fetch.
    expect(await r.automatons!.load()).toBe(true);
    expect(fake.urls).toHaveLength(3);
  });

  it('shares one material per name across all robots and disposes of every duplicate', async () => {
    const fake = fakeAutomatonFetcher();
    const r = room(fake.fetch);
    // The room asks for all three files at once; each file brings its own materials (7 + 7 + 6).
    expect(fake.made).toHaveLength(20);
    const disposed = watchDisposal(fake.made);
    expect(await r.automatons!.load()).toBe(true);
    const kept = materialsIn(r.automatons!.group);
    expect(kept.size).toBe(7);
    expect([...kept].map((m) => m.name).sort()).toEqual([...AUTOMATON_MATERIALS].sort());
    for (const material of fake.made) expect(disposed.has(material), material.name).toBe(!kept.has(material));
    expect(disposed.size).toBe(13);
    // Surfaces does not own the robots' materials; the room disposes of them through the automatons.
    for (const material of kept) expect(r.surfaces.allMaterials()).not.toContain(material);
  });

  it('gives every robot material the room reflection at 0.9, scaled with the tube like the racks', async () => {
    const environment = new Texture();
    const surfaces = new Surfaces({ baseUrl: '/', loader: NEVER_LOADS, environment });
    const automatons = new FallenAutomatons({ baseUrl: '/', surfaces, parent: new Group(), fetcher: fakeAutomatonFetcher().fetch });
    expect(surfaces.hasEnvironment).toBe(true);
    expect(await automatons.load()).toBe(true);
    const kept = [...materialsIn(automatons.group)] as MeshStandardMaterial[];
    expect(kept).toHaveLength(7);
    for (const material of kept) {
      expect(material.envMap).toBe(environment);
      expect(material.envMapIntensity).toBe(0.9);
    }
    // The room's own materials go through the same path.
    expect(surfaces.steel.envMap).toBe(environment);
    expect(surfaces.steel.envMapIntensity).toBe(1);
    surfaces.setLight(0.25);
    for (const material of kept) expect(material.envMapIntensity).toBeCloseTo(0.225, 12);
    expect(surfaces.steel.envMapIntensity).toBeCloseTo(0.25, 12);
    surfaces.setLight(1);
    for (const material of kept) expect(material.envMapIntensity).toBeCloseTo(0.9, 12);
    automatons.dispose();
    surfaces.dispose();
  });

  it('leaves a material untouched without an environment', async () => {
    const surfaces = new Surfaces({ baseUrl: '/', loader: NEVER_LOADS });
    expect(surfaces.hasEnvironment).toBe(false);
    const material = new MeshStandardMaterial();
    surfaces.reflect(material, 0.9);
    surfaces.setLight(0.25);
    expect(material.envMap).toBeNull();
    expect(material.envMapIntensity).toBe(1);
    const r = room(fakeAutomatonFetcher().fetch);
    await r.automatons!.load();
    r.surfaces.setLight(0.25);
    for (const robot of materialsIn(r.automatons!.group) as Set<MeshStandardMaterial>) {
      expect(robot.envMap).toBeNull();
      expect(robot.envMapIntensity).toBe(1);
    }
    surfaces.dispose();
  });

  it('keeps the room working with a bare floor and one warning when a file fails to load', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const made: MeshStandardMaterial[] = [];
    const r = room((url) =>
      poseFromUrl(url) === 'headless' ? Promise.reject(new Error('404')) : Promise.resolve({ scene: fakeAutomatonScene(poseFromUrl(url), made) }),
    );
    const disposed = watchDisposal(made);
    expect(await r.automatons!.load()).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toMatch(/fallen automatons/);
    expect(r.persistent.getObjectByName('fallen-automatons')).toBeUndefined();
    expect(r.root.getObjectByName('automaton-default')).toBeUndefined();
    // The poses that did arrive are released.
    expect(made.length).toBeGreaterThan(0);
    for (const material of made) expect(disposed.has(material)).toBe(true);
    r.layout(8);
    r.update(1 / 60, 1_000, new Vector3(0, 6.4, 12.6), false);
    expect(r.terminals.size).toBe(8);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('disposes of a load that finishes after the room was disposed, and adds nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const deferred = deferredFetcher();
    const r = room(deferred.fetch);
    const load = r.automatons!.load();
    r.dispose();
    deferred.resolveAll();
    expect(deferred.scenes).toHaveLength(3);
    const materials = deferred.scenes.flatMap((scene) => [...materialsIn(scene)]);
    const disposed = watchDisposal(materials);
    let geometries = 0;
    for (const scene of deferred.scenes) {
      scene.traverse((object) => {
        if ((object as Mesh).isMesh === true) (object as Mesh).geometry.addEventListener('dispose', () => (geometries += 1));
      });
    }
    expect(await load).toBe(false);
    expect(disposed.size).toBe(materials.length);
    expect(geometries).toBe(20);
    expect(r.persistent.getObjectByName('fallen-automatons')).toBeUndefined();
    expect(r.automatons!.group.parent).toBeNull();
    expect(r.automatons!.group.children).toHaveLength(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it('disposes of the robots\' geometry and materials with the room', async () => {
    const r = room(fakeAutomatonFetcher().fetch);
    await r.automatons!.load();
    const group = r.automatons!.group;
    const materials = [...materialsIn(group)];
    const disposed = watchDisposal(materials);
    let geometries = 0;
    group.traverse((object) => {
      if ((object as Mesh).isMesh === true) (object as Mesh).geometry.addEventListener('dispose', () => (geometries += 1));
    });
    r.dispose();
    expect(disposed.size).toBe(7);
    expect(geometries).toBe(7 + 7 + 6);
    expect(group.parent).toBeNull();
  });

  it(`hides all three robots at tables over ${AUTOMATON_MAX_SEATS} seats and shows them again at a smaller table`, async () => {
    const r = room(fakeAutomatonFetcher().fetch);
    await r.automatons!.load();
    const group = r.automatons!.group;
    expect(group.visible).toBe(true);
    for (const count of [14, 15, 16]) {
      r.layout(count);
      expect(group.visible, `${count} seats`).toBe(false);
      r.layout(8);
      expect(group.visible).toBe(true);
    }
    r.layout(AUTOMATON_MAX_SEATS);
    expect(group.visible).toBe(true);
    for (const robot of group.children) expect(robot.visible).toBe(true);
    const where = group.children.map((robot) => robot.position.toArray());
    r.layout(16);
    expect(group.children.map((robot) => robot.position.toArray())).toEqual(where);
  });

  it('shows the robots before any layout, and a load that lands after a 16-seat layout arrives hidden', async () => {
    const early = deferredFetcher();
    const before = room(early.fetch);
    early.resolveAll();
    expect(await before.automatons!.load()).toBe(true);
    expect(before.automatons!.group.visible).toBe(true);

    const late = deferredFetcher();
    const r = room(late.fetch);
    r.layout(16);
    late.resolveAll();
    expect(await r.automatons!.load()).toBe(true);
    expect(r.automatons!.group.parent).toBe(r.persistent);
    expect(r.automatons!.group.visible).toBe(false);
    r.layout(8);
    expect(r.automatons!.group.visible).toBe(true);
  });

  it('never starts a fetch in a room built without a renderer', () => {
    const loadAsync = vi.spyOn(GLTFLoader.prototype, 'loadAsync');
    const r = room();
    expect(r.automatons).toBeNull();
    r.layout(16);
    r.layout(8);
    expect(loadAsync).not.toHaveBeenCalled();
    expect(r.persistent.getObjectByName('fallen-automatons')).toBeUndefined();
  });
});
