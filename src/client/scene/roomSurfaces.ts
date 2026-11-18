// Room materials (build/08 section 3.3). Three photographed surfaces are loaded from the public
// folder; every panel is a painted canvas. A photograph that fails to load leaves its material as the
// intentional flat concrete or steel, so the room is always playable.

import {
  CanvasTexture,
  Color,
  EquirectangularReflectionMapping,
  LinearSRGBColorSpace,
  MeshStandardMaterial,
  NoColorSpace,
  PMREMGenerator,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  type Material,
  type WebGLRenderer,
} from 'three';
import { Painter, createSurface, type Surface } from './roomPanels.js';

export type PhotoName = 'concrete_wall_006' | 'damaged_concrete_floor' | 'metal_plate_02';

/** The height canvas, blurred 0.7 px, turned into a tangent-space normal map. */
export function normalsFrom(relief: Surface, strength: number): Surface {
  const { width, height } = relief.canvas;
  const out = createSurface(width, height);
  if (!relief.real || !out.real) return out;
  const blurred = createSurface(width, height);
  blurred.ctx.filter = 'blur(0.7px)';
  blurred.ctx.drawImage(relief.canvas, 0, 0);
  const source = blurred.ctx.getImageData(0, 0, width, height).data;
  const image = out.ctx.createImageData(width, height);
  const h = (x: number, y: number): number => source[(Math.min(height - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))) * 4] as number;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dx = ((h(x - 1, y) - h(x + 1, y)) / 255) * strength;
      const dy = ((h(x, y + 1) - h(x, y - 1)) / 255) * strength;
      const length = Math.hypot(dx, dy, 1);
      const i = (y * width + x) * 4;
      image.data[i] = Math.round(((dx / length) * 0.5 + 0.5) * 255);
      image.data[i + 1] = Math.round(((dy / length) * 0.5 + 0.5) * 255);
      image.data[i + 2] = Math.round(((1 / length) * 0.5 + 0.5) * 255);
      image.data[i + 3] = 255;
    }
  }
  out.ctx.putImageData(image, 0, 0);
  return out;
}

/** The reflection every shiny surface sees: a bright ceiling band over a dark room with lamp dots. */
export function roomReflectionCanvas(): Surface {
  const s = createSurface(512, 256);
  const ctx = s.ctx;
  const gradient = ctx.createLinearGradient(0, 0, 0, 256);
  gradient.addColorStop(0, '#f4f4ea');
  gradient.addColorStop(0.12, '#d2d2c6');
  gradient.addColorStop(0.24, '#4a4c49');
  gradient.addColorStop(0.5, '#1a1c1b');
  gradient.addColorStop(0.75, '#0c0d0d');
  gradient.addColorStop(1, '#131413');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 512, 256);
  const r = (i: number): number => Math.abs((Math.sin(i * 127.1) * 43758.5453) % 1);
  for (let i = 0; i < 90; i += 1) {
    ctx.fillStyle = r(i) < 0.75 ? '#3dff8a' : '#ffb04a';
    const cx = i % 2 === 1 ? 128 : 384;
    ctx.fillRect(cx + (r(i + 300) - 0.5) * 150, 108 + r(i + 600) * 44, 3, 2);
  }
  ctx.fillStyle = '#ff4630';
  ctx.fillRect(250, 96, 12, 6);
  return s;
}

interface PhotoBinding {
  material: MeshStandardMaterial;
  metal: boolean;
  tint: Color;
  fallback: Color;
}

/** One photographed surface: colour, normal, and ARM maps loaded independently, bound to materials as they arrive. */
export class Photo {
  diff: Texture | null = null;
  nor: Texture | null = null;
  arm: Texture | null = null;
  private readonly bindings: PhotoBinding[] = [];
  private disposed = false;

  constructor(
    readonly name: PhotoName,
    private readonly repeat: number,
    private readonly baseUrl: string,
    private readonly anisotropy: number,
    private readonly loader: TextureLoader,
  ) {
    this.fetch('diff', SRGBColorSpace);
    this.fetch('nor_gl', NoColorSpace);
    this.fetch('arm', NoColorSpace);
  }

  private fetch(kind: 'diff' | 'nor_gl' | 'arm', colorSpace: string): void {
    const url = `${this.baseUrl}textures/bunker/${this.name}_${kind}.jpg`;
    this.loader.load(
      url,
      (texture) => {
        if (this.disposed) {
          texture.dispose();
          return;
        }
        texture.wrapS = texture.wrapT = RepeatWrapping;
        texture.repeat.set(this.repeat, this.repeat);
        texture.anisotropy = this.anisotropy;
        texture.colorSpace = colorSpace;
        if (kind === 'diff') this.diff = texture;
        else if (kind === 'nor_gl') this.nor = texture;
        else this.arm = texture;
        for (const binding of this.bindings) this.apply(binding);
      },
      undefined,
      () => {
        // A missing photograph keeps the flat fallback colour.
      },
    );
  }

  bind(material: MeshStandardMaterial, metal: boolean, tint: Color, fallback: Color): void {
    const binding = { material, metal, tint, fallback };
    this.bindings.push(binding);
    material.color.copy(fallback);
    this.apply(binding);
  }

  private apply({ material, metal, tint }: PhotoBinding): void {
    if (this.diff !== null) {
      material.map = this.diff;
      material.color.copy(tint);
    }
    if (this.nor !== null) material.normalMap = this.nor;
    if (this.arm !== null) {
      material.aoMap = this.arm;
      material.roughnessMap = this.arm;
      if (metal) material.metalnessMap = this.arm;
    }
    material.needsUpdate = true;
  }

  get loaded(): boolean {
    return this.diff !== null && this.nor !== null && this.arm !== null;
  }

  dispose(): void {
    this.disposed = true;
    this.diff?.dispose();
    this.nor?.dispose();
    this.arm?.dispose();
    this.bindings.length = 0;
  }
}

export interface Face {
  map: CanvasTexture;
  normalMap: CanvasTexture;
  emissiveMap: CanvasTexture;
  painter: Painter;
}

export interface MaterialOptions {
  color?: number;
  roughness?: number;
  metalness?: number;
  photo?: Photo;
  face?: Face;
  /** Emissive intensity of a painted face's glow map; 0 for none. */
  glow?: number;
  /** Reflection strength; scaled by the tube level every frame. */
  gleam?: number;
  tint?: [number, number, number];
  fallback?: number;
}

export interface SurfacesOptions {
  baseUrl: string;
  maxAnisotropy?: number;
  renderer?: WebGLRenderer | null;
  loader?: TextureLoader;
  /** A prebuilt room reflection (tests, which have no renderer). The caller keeps ownership of it. */
  environment?: Texture;
}

export class Surfaces {
  private readonly loader: TextureLoader;
  private readonly anisotropy: number;
  private readonly baseUrl: string;
  private readonly photos: Photo[] = [];
  private readonly textures: Texture[] = [];
  private readonly materials: MeshStandardMaterial[] = [];
  private readonly gleamers: { material: MeshStandardMaterial; gleam: number }[] = [];
  private environment: Texture | null = null;
  private pmrem: PMREMGenerator | null = null;
  private envTarget: { dispose(): void } | null = null;

  readonly concrete: MeshStandardMaterial;
  readonly floor: MeshStandardMaterial;
  readonly plate: MeshStandardMaterial;
  readonly steel: MeshStandardMaterial;
  readonly steelDark: MeshStandardMaterial;
  readonly chrome: MeshStandardMaterial;
  readonly shellLight: MeshStandardMaterial;
  readonly shellDark: MeshStandardMaterial;
  readonly shellTape: MeshStandardMaterial;
  readonly pipe: MeshStandardMaterial;
  readonly pipeRust: MeshStandardMaterial;
  readonly galvanised: MeshStandardMaterial;
  readonly redPaint: MeshStandardMaterial;
  readonly plastic: MeshStandardMaterial;
  readonly plasticDark: MeshStandardMaterial;
  readonly glass: MeshStandardMaterial;
  readonly rubber: MeshStandardMaterial;
  readonly cableRed: MeshStandardMaterial;
  readonly cableOchre: MeshStandardMaterial;
  readonly cableGrey: MeshStandardMaterial;
  readonly tape: MeshStandardMaterial;
  readonly aluminium: MeshStandardMaterial;
  readonly drumBlue: MeshStandardMaterial;

  constructor(options: SurfacesOptions) {
    this.baseUrl = options.baseUrl.endsWith('/') ? options.baseUrl : `${options.baseUrl}/`;
    this.anisotropy = Math.min(8, options.maxAnisotropy ?? 1);
    this.loader = options.loader ?? new TextureLoader();
    if (options.environment !== undefined) this.environment = options.environment;
    else this.buildEnvironment(options.renderer ?? null);
    const concretePhoto = this.photo('concrete_wall_006', 1);
    const floorPhoto = this.photo('damaged_concrete_floor', 1 / 6.3);
    const platePhoto = this.photo('metal_plate_02', 1);
    this.concrete = this.material({ photo: concretePhoto, tint: [1.75, 1.9, 1.95], fallback: 0x70777a, roughness: 1 });
    this.floor = this.material({ photo: floorPhoto, tint: [2, 2.1, 2.1], fallback: 0x4d5254, roughness: 1 });
    this.plate = this.material({ photo: platePhoto, tint: [1.25, 1.3, 1.35], fallback: 0x59636a, roughness: 1, metalness: 0.55, gleam: 0.9 });
    const plain = (color: number, roughness: number, metalness: number, gleam: number): MeshStandardMaterial =>
      this.material({ color, roughness, metalness, gleam });
    this.steel = plain(0x5b6064, 0.42, 0.85, 1);
    this.steelDark = plain(0x23262a, 0.5, 0.6, 0.7);
    this.chrome = plain(0xc3c6c8, 0.22, 1, 1.5);
    this.shellLight = plain(0x8f8e80, 0.58, 0.25, 0.4);
    this.shellDark = plain(0x3b4044, 0.55, 0.4, 0.5);
    this.shellTape = plain(0x5a6058, 0.55, 0.3, 0.45);
    this.pipe = plain(0x47503f, 0.5, 0.45, 0.6);
    this.pipeRust = plain(0x5c3d26, 0.75, 0.35, 0.25);
    this.galvanised = plain(0x858a8c, 0.46, 0.8, 0.8);
    this.redPaint = plain(0x8c2f24, 0.5, 0.3, 0.4);
    this.plastic = plain(0x8d8a79, 0.6, 0.05, 0.25);
    this.plasticDark = plain(0x131415, 0.5, 0, 0.3);
    this.glass = plain(0x050807, 0.06, 0, 2);
    this.rubber = plain(0x0d0d0e, 0.7, 0, 0.25);
    this.cableRed = plain(0x5e1d16, 0.6, 0, 0.25);
    this.cableOchre = plain(0x7c6426, 0.6, 0, 0.25);
    this.cableGrey = plain(0x5a5e60, 0.6, 0, 0.25);
    this.tape = plain(0x2a1b12, 0.3, 0, 0.8);
    this.aluminium = plain(0xc9ccce, 0.3, 1, 1.4);
    this.drumBlue = plain(0x2d4250, 0.55, 0.5, 0.5);
  }

  private buildEnvironment(renderer: WebGLRenderer | null): void {
    if (renderer === null || typeof renderer.getContext !== 'function') return;
    try {
      const source = roomReflectionCanvas();
      if (!source.real) return;
      const equirect = new CanvasTexture(source.canvas);
      equirect.mapping = EquirectangularReflectionMapping;
      equirect.colorSpace = SRGBColorSpace;
      this.pmrem = new PMREMGenerator(renderer);
      const target = this.pmrem.fromEquirectangular(equirect);
      this.envTarget = target;
      this.environment = target.texture;
      equirect.dispose();
    } catch {
      this.environment = null;
    }
  }

  photo(name: PhotoName, repeat = 1): Photo {
    const photo = new Photo(name, repeat, this.baseUrl, this.anisotropy, this.loader);
    this.photos.push(photo);
    return photo;
  }

  /** A painted face: colour map, a normal map from its height canvas, and its glow as the emissive map. */
  face(painter: Painter, relief = 2.2): Face {
    const map = this.track(new CanvasTexture(painter.colour.canvas));
    map.colorSpace = SRGBColorSpace;
    const normalMap = this.track(new CanvasTexture(normalsFrom(painter.relief, relief).canvas));
    normalMap.colorSpace = NoColorSpace;
    const emissiveMap = this.track(new CanvasTexture(painter.glow.canvas));
    emissiveMap.colorSpace = SRGBColorSpace;
    for (const texture of [map, normalMap, emissiveMap]) {
      texture.anisotropy = this.anisotropy;
      texture.wrapS = texture.wrapT = RepeatWrapping;
    }
    return { map, normalMap, emissiveMap, painter };
  }

  /** A texture drawn from a plain canvas (decals, sprites). */
  canvasTexture(surface: Surface, colorSpace: string = SRGBColorSpace): CanvasTexture {
    const texture = this.track(new CanvasTexture(surface.canvas));
    texture.colorSpace = colorSpace;
    texture.anisotropy = this.anisotropy;
    return texture;
  }

  private track<T extends Texture>(texture: T): T {
    this.textures.push(texture);
    return texture;
  }

  material(options: MaterialOptions = {}): MeshStandardMaterial {
    const material = new MeshStandardMaterial({
      color: options.color ?? 0xffffff,
      roughness: options.roughness ?? 0.6,
      metalness: options.metalness ?? 0,
    });
    if (options.photo !== undefined) {
      const tint = options.tint ?? [1, 1, 1];
      options.photo.bind(
        material,
        (options.metalness ?? 0) !== 0,
        new Color().setRGB(tint[0], tint[1], tint[2], LinearSRGBColorSpace),
        new Color(options.fallback ?? 0x70777a),
      );
    }
    if (options.face !== undefined) {
      material.map = options.face.map;
      material.normalMap = options.face.normalMap;
      if (options.glow !== 0) {
        material.emissiveMap = options.face.emissiveMap;
        material.emissive = new Color(0xffffff);
        material.emissiveIntensity = options.glow ?? 1;
      }
    }
    this.reflect(material, options.gleam ?? 0);
    this.materials.push(material);
    return material;
  }

  /**
   * Gives a material the room reflection at strength `gleam`, scaled by the tube through `setLight`.
   * Does nothing without an environment (no real renderer) or for a zero gleam. It does not take
   * ownership: a material from outside this factory is still disposed of by its owner.
   */
  reflect(material: MeshStandardMaterial, gleam: number): void {
    if (gleam === 0 || this.environment === null) return;
    material.envMap = this.environment;
    material.envMapIntensity = gleam;
    this.gleamers.push({ material, gleam });
  }

  /** Lifts a photographed surface that is darker than the room needs. */
  tinted(material: MeshStandardMaterial, r: number, g: number, b: number): MeshStandardMaterial {
    material.color.setRGB(r, g, b, LinearSRGBColorSpace);
    return material;
  }

  /** Reflections fade out with the tube, so at blackout the metal stops gleaming. */
  setLight(level: number): void {
    for (const { material, gleam } of this.gleamers) material.envMapIntensity = gleam * level;
  }

  get hasEnvironment(): boolean {
    return this.environment !== null;
  }

  get photosLoaded(): boolean {
    return this.photos.every((photo) => photo.loaded);
  }

  /** Materials in this factory, so owners can dispose of what they track. */
  allMaterials(): readonly Material[] {
    return this.materials;
  }

  dispose(): void {
    for (const photo of this.photos) photo.dispose();
    this.photos.length = 0;
    for (const texture of this.textures) texture.dispose();
    this.textures.length = 0;
    for (const material of this.materials) material.dispose();
    this.materials.length = 0;
    this.gleamers.length = 0;
    this.envTarget?.dispose();
    this.pmrem?.dispose();
    this.envTarget = null;
    this.pmrem = null;
    this.environment = null;
  }
}
