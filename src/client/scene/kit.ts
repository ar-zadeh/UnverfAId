// Geometry helpers (build/08 section 3.4). `Kit` collects many small parts per material and bakes them
// into one merged mesh per material, so a rack made of hundreds of parts costs a handful of draw calls.

import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  Euler,
  Group,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
  TorusGeometry,
  TubeGeometry,
  Vector3,
  type Material,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const CONCRETE_TILE = 2;

/** Deterministic generator (mulberry32). Use stable per-prop seeds so adding a prop never moves another. */
export function seeded(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function scaleUv(geometry: BufferGeometry, groupSpans: readonly (readonly [number, number])[] | null, width: number, height: number): void {
  const uv = geometry.getAttribute('uv') as BufferAttribute;
  if (groupSpans === null) {
    for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) * (width / CONCRETE_TILE), uv.getY(i) * (height / CONCRETE_TILE));
    return;
  }
  // BoxGeometry: four vertices per face in the order +x, -x, +y, -y, +z, -z.
  groupSpans.forEach(([u, v], face) => {
    for (let i = face * 4; i < face * 4 + 4; i += 1) uv.setXY(i, uv.getX(i) * (u / CONCRETE_TILE), uv.getY(i) * (v / CONCRETE_TILE));
  });
  uv.needsUpdate = true;
}

/** A box whose UVs are scaled so concrete repeats every 2 m on every surface. */
export function tiledBox(w: number, h: number, d: number): BoxGeometry {
  const geometry = new BoxGeometry(w, h, d);
  scaleUv(
    geometry,
    [
      [d, h],
      [d, h],
      [w, d],
      [w, d],
      [w, h],
      [w, h],
    ],
    0,
    0,
  );
  return geometry;
}

export function tiledPlane(w: number, h: number): PlaneGeometry {
  const geometry = new PlaneGeometry(w, h);
  scaleUv(geometry, null, w, h);
  return geometry;
}

type Axis = 'x' | 'y' | 'z';

interface Frame {
  matrix: Matrix4;
}

/** Collects parts by material, then merges them into one mesh per material. */
export class Kit {
  private readonly parts = new Map<Material, BufferGeometry[]>();
  private frames: Frame[] = [{ matrix: new Matrix4() }];
  private readonly scratch = new Matrix4();

  /** Parts added inside `build` are placed relative to this point, turned by `turn` about the vertical. Frames nest. */
  within(x: number, y: number, z: number, turn: number, build: () => void): void {
    const parent = this.frames[this.frames.length - 1] as Frame;
    const local = new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(0, turn, 0)), new Vector3(1, 1, 1));
    this.frames.push({ matrix: new Matrix4().multiplyMatrices(parent.matrix, local) });
    try {
      build();
    } finally {
      this.frames.pop();
    }
  }

  add(geometry: BufferGeometry, material: Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): this {
    const baked = geometry.index === null ? geometry.clone() : geometry.toNonIndexed();
    for (const name of Object.keys(baked.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') baked.deleteAttribute(name);
    }
    if (baked.getAttribute('uv') === undefined) {
      baked.setAttribute('uv', new BufferAttribute(new Float32Array((baked.getAttribute('position') as BufferAttribute).count * 2), 2));
    }
    baked.clearGroups();
    const frame = this.frames[this.frames.length - 1] as Frame;
    this.scratch.compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(rx, ry, rz, 'XYZ')), new Vector3(1, 1, 1));
    baked.applyMatrix4(new Matrix4().multiplyMatrices(frame.matrix, this.scratch));
    const list = this.parts.get(material);
    if (list === undefined) this.parts.set(material, [baked]);
    else list.push(baked);
    if (baked !== geometry) geometry.dispose();
    return this;
  }

  box(w: number, h: number, d: number, material: Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0): this {
    return this.add(new BoxGeometry(w, h, d), material, x, y, z, rx, ry, rz);
  }

  rod(radius: number, length: number, axis: Axis, material: Material, x = 0, y = 0, z = 0, segments = 10, endRadius = radius): this {
    const geometry = new CylinderGeometry(endRadius, radius, length, segments);
    return this.add(geometry, material, x, y, z, axis === 'z' ? Math.PI / 2 : 0, 0, axis === 'x' ? Math.PI / 2 : 0);
  }

  ring(radius: number, thickness: number, axis: Axis, material: Material, x = 0, y = 0, z = 0, segments = 24): this {
    const geometry = new TorusGeometry(radius, thickness, 6, segments);
    return this.add(geometry, material, x, y, z, axis === 'y' ? Math.PI / 2 : 0, axis === 'x' ? Math.PI / 2 : 0, 0);
  }

  hose(points: readonly Vector3[], radius: number, material: Material, sides = 6, steps = points.length * 6): this {
    const curve = new CatmullRomCurve3([...points], false, 'centripetal');
    return this.add(new TubeGeometry(curve, steps, radius, sides, false), material);
  }

  /** Merges each material's parts into one mesh and adds the meshes to `parent`. */
  flush(parent: Group, castShadow = false, receiveShadow = true): Mesh[] {
    const meshes: Mesh[] = [];
    for (const [material, list] of this.parts) {
      const merged = mergeGeometries(list, false);
      for (const part of list) part.dispose();
      if (merged === null) continue;
      const mesh = new Mesh(merged, material);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      parent.add(mesh);
      meshes.push(mesh);
    }
    this.parts.clear();
    return meshes;
  }

  get partCount(): number {
    let n = 0;
    for (const list of this.parts.values()) n += list.length;
    return n;
  }
}

export function point(x: number, y: number, z: number): Vector3 {
  return new Vector3(x, y, z);
}
