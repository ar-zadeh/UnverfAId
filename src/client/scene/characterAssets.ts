// Loads the supplied avatar GLBs (build/08 section 6.3). Each file is fetched and parsed once per URL (a
// cached promise); every seat that uses it gets its own `SkeletonUtils.clone` that shares geometry and
// textures. A failed load leaves the cache so a later seat can retry. After `dispose()` a late arrival
// is released at once, so a torn-down scene never keeps a model alive.

import { Group, Mesh, type BufferGeometry, type Material, type Object3D, type Texture } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export interface AvatarSource {
  scene: Group;
}

export type AvatarFetcher = (url: string) => Promise<AvatarSource>;

function defaultFetcher(): AvatarFetcher {
  const loader = new GLTFLoader();
  return (url) => loader.loadAsync(url).then((gltf) => ({ scene: gltf.scene }));
}

export class AvatarLoader {
  private readonly cache = new Map<string, Promise<Group>>();
  private readonly loaded = new Set<Group>();
  private readonly fetcher: AvatarFetcher;
  private disposed = false;

  constructor(fetcher?: AvatarFetcher) {
    this.fetcher = fetcher ?? defaultFetcher();
  }

  /** The parsed source scene for `url`. Callers must clone it before use. */
  load(url: string): Promise<Group> {
    if (this.disposed) return Promise.reject(new Error('The avatar loader was disposed.'));
    const existing = this.cache.get(url);
    if (existing !== undefined) return existing;
    const promise = this.fetcher(url).then(
      (source) => {
        if (this.disposed) {
          releaseObject(source.scene);
          throw new Error('The avatar loader was disposed.');
        }
        this.loaded.add(source.scene);
        return source.scene;
      },
      (error: unknown) => {
        this.cache.delete(url);
        throw error;
      },
    );
    this.cache.set(url, promise);
    return promise;
  }

  get cachedCount(): number {
    return this.cache.size;
  }

  get loadedCount(): number {
    return this.loaded.size;
  }

  dispose(): void {
    this.disposed = true;
    for (const scene of this.loaded) releaseObject(scene);
    this.loaded.clear();
    this.cache.clear();
  }
}

/** Disposes the geometry, materials, and textures of a source scene. */
export function releaseObject(root: Object3D): void {
  const textures = new Set<Texture>();
  const materials = new Set<Material>();
  const geometries = new Set<BufferGeometry>();
  root.traverse((object) => {
    if (!(object as Mesh).isMesh) return;
    const mesh = object as Mesh;
    geometries.add(mesh.geometry);
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(material);
  });
  for (const material of materials) {
    for (const value of Object.values(material)) {
      if (value !== null && typeof value === 'object' && (value as Texture).isTexture === true) textures.add(value as Texture);
    }
    material.dispose();
  }
  for (const texture of textures) texture.dispose();
  for (const geometry of geometries) geometry.dispose();
}
