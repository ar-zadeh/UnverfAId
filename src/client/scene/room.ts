// The bunker: the council chamber of a concrete shelter with a surveillance aesthetic (build/08
// section 3). Bare concrete, electronics racks and tape machines on the side walls, a sealed steel door
// on the back wall, lockers and fuel drums on the front wall, a fluorescent tube over a round steel
// table. Everything is built from primitives; only three surfaces are photographs. The signs are the
// reference game's (roomPanels.SIGNS). Props are decorative: doors create no way back in.

import {
  AdditiveBlending,
  BoxGeometry,
  CapsuleGeometry,
  CircleGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  PointLight,
  Scene,
  Shape,
  Sprite,
  SpriteMaterial,
  SphereGeometry,
  Texture,
  TextureLoader,
  Vector2,
  Vector3,
  ExtrudeGeometry,
  Path,
  type Material,
  type WebGLRenderer,
} from 'three';
import { seatPlaces, tableRadius, tableScale, terminalRadius, ROOM_HEIGHT, TABLE_TOP_Y } from './layout.js';
import { Kit, point, seeded, tiledBox, tiledPlane } from './kit.js';
import type { PhaseLighting } from './phaseLighting.js';
import {
  RACKS_LEFT,
  RACKS_RIGHT,
  TAPE_MACHINES,
  FRONT_DRUMS,
  LOCKER_COUNT,
  WALLS,
  floorCablePath,
  wallVisible,
  FLOOR_CABLE_RUNS,
  type WallFrame,
} from './roomLayout.js';
import {
  SIGNS,
  breakerPanel,
  halo,
  hazardStripes,
  instrumentPanel,
  keyboardPanel,
  keypadPanel,
  lightShaft,
  lockerPanel,
  rackPanel,
  shade,
  signPlate,
  stencil,
  streaks,
  tapeControlPanel,
  tapeDeckPanel,
  tablePlate,
  terminalScreen,
  type RackLamp,
  type RackPanel,
} from './roomPanels.js';
import { Surfaces } from './roomSurfaces.js';
import { FallenAutomatons, type AutomatonFetcher } from './fallenAutomatons.js';

export const REEL_RADIANS_PER_SECOND = 2.2;
export const LAMP_TICK_MS = 160;
export const TRAY_Y = 3.36;
export const RACK = { width: 1.15, height: 3, depth: 0.68, faceWidth: 1.07, faceHeight: 2.76, faceY: 1.55 };
export const SCREEN_GLOW = { off: 0, idle: 0.35, active: 1.8 } as const;
export type TerminalState = keyof typeof SCREEN_GLOW;

const TUBE_Y = ROOM_HEIGHT - 0.4;

interface WallEntry {
  frame: WallFrame;
  group: Group;
}

interface Reel {
  mount: Group;
  odd: boolean;
}

interface RackVariant {
  panel: RackPanel;
  material: MeshStandardMaterial;
  texture: Texture;
  lampState: boolean[];
}

export interface RoomOptions {
  baseUrl: string;
  /** Replaces the photograph loader (tests). */
  loader?: TextureLoader;
  renderer?: WebGLRenderer | null;
  maxAnisotropy?: number;
  /** Replaces the fallen automatons' fetch (tests). Without it, they load only with a real renderer. */
  fetchAutomaton?: AutomatonFetcher;
}

export class BunkerRoom {
  readonly root = new Group();
  readonly surfaces: Surfaces;
  /** Table top and rim, scaled so the edge ends 0.85 m in front of every character. */
  readonly tableTop = new Group();
  readonly walls: WallEntry[] = [];
  readonly ceiling = new Group();
  /** Everything that is never cut away: the tube, the table, the door light. */
  readonly persistent = new Group();
  readonly doorLight = new PointLight(0xff3a24, 9, 10, 1.5);
  readonly terminals = new Map<number, { group: Group; screen: MeshStandardMaterial }>();
  /** The wrecked robots on the floor (build/17); null when the room never loads them (no renderer). */
  readonly automatons: FallenAutomatons | null;

  private readonly disposables: { dispose(): void }[] = [];
  private readonly tubeGlow = new MeshStandardMaterial({ color: 0x4a4436, roughness: 0.4 });
  private readonly emergencyGlow = new MeshStandardMaterial({ color: 0x3a1512, roughness: 0.4, emissive: 0xff2312, emissiveIntensity: 0 });
  private tubeHalo: SpriteMaterial | null = null;
  private tubeShaft: SpriteMaterial | null = null;
  private emergencyHalos: SpriteMaterial | null = null;
  private readonly reels: Reel[] = [];
  private reelsUntil = 0;
  private readonly rackVariants: RackVariant[] = [];
  private lampTick = 0;
  private lastBlink = 0;
  private readonly blinkRandom = seeded(4711);
  private terminalBody: Group | null = null;
  private screenGeometry: PlaneGeometry | null = null;
  private screenTexture: Texture | null = null;
  private disposed = false;
  private count = 0;

  constructor(
    private readonly scene: Scene,
    private readonly lighting: PhaseLighting,
    options: RoomOptions,
  ) {
    const s = (this.surfaces = new Surfaces({ baseUrl: options.baseUrl, renderer: options.renderer ?? null, maxAnisotropy: options.maxAnisotropy ?? 1, loader: options.loader }));
    lighting.setFixture(this.tubeGlow);
    lighting.setEmergencyFixture(this.emergencyGlow);

    const haloTexture = s.canvasTexture(halo());
    const shaftTexture = s.canvasTexture(lightShaft());
    const glowSprite = (map: Texture, color: number): SpriteMaterial =>
      new SpriteMaterial({ map, color, blending: AdditiveBlending, depthWrite: false, transparent: true, opacity: 0, fog: false });
    this.tubeHalo = glowSprite(haloTexture, 0xffffff);
    this.tubeShaft = glowSprite(shaftTexture, 0xffffff);
    this.emergencyHalos = glowSprite(haloTexture, 0xff2a16);
    this.disposables.push(this.tubeHalo, this.tubeShaft, this.emergencyHalos, this.tubeGlow, this.emergencyGlow);

    const screen = terminalScreen();
    this.screenTexture = s.canvasTexture(screen);
    this.screenGeometry = new PlaneGeometry(0.335, 0.212);
    this.disposables.push(this.screenGeometry);

    for (let i = 0; i < 5; i += 1) {
      const panel = rackPanel(seeded(900 + i * 31));
      const face = s.face(panel.painter);
      const material = s.material({ face, roughness: 0.55, metalness: 0.35, glow: 1.5, gleam: 0.5 });
      this.rackVariants.push({ panel, material, texture: face.emissiveMap, lampState: panel.lamps.map(() => false) });
    }

    this.root.name = 'bunker';
    this.root.add(this.persistent, this.ceiling);
    this.buildWalls();
    this.buildCeilingAndTube();
    this.buildTable();
    this.buildTerminalBody();
    this.persistent.add(this.doorLight);
    this.doorLight.position.set(0, 3.3, -7.9);
    scene.add(this.root);

    // Set dressing, loaded in the background; nothing waits for it and a failure leaves a bare floor.
    const hasRenderer = options.renderer !== undefined && options.renderer !== null;
    this.automatons =
      hasRenderer || options.fetchAutomaton !== undefined
        ? new FallenAutomatons({ baseUrl: options.baseUrl, surfaces: s, parent: this.persistent, fetcher: options.fetchAutomaton })
        : null;
    void this.automatons?.load();
  }

  // -------------------------------------------------------------------------
  // Walls
  // -------------------------------------------------------------------------

  private buildWalls(): void {
    const s = this.surfaces;
    const shadeMaterial = new MeshBasicMaterial({ map: s.canvasTexture(shade()), color: 0x000000, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const streakMaterial = new MeshStandardMaterial({ map: s.canvasTexture(streaks(seeded(77))), color: 0x000000, transparent: true, depthWrite: false, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const decal = (surface: ReturnType<typeof stencil>, opacity: number): MeshStandardMaterial =>
      new MeshStandardMaterial({ map: s.canvasTexture(surface), transparent: true, opacity, depthWrite: false, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.disposables.push(shadeMaterial, streakMaterial);

    for (const frame of WALLS) {
      const group = new Group();
      group.name = `wall-${frame.name}`;
      group.position.set(frame.origin.x, 0, frame.origin.z);
      group.rotation.y = frame.turn;
      this.root.add(group);
      this.walls.push({ frame, group });
      const random = seeded(40 + frame.index);
      const length = frame.length;

      const face = new Mesh(tiledPlane(length, 5.6), s.concrete);
      face.position.set(0, 2.8, 0);
      face.receiveShadow = true;
      const haunch = new Mesh(tiledBox(length, 0.45, 0.4), s.concrete);
      haunch.position.set(0, 5.375, 0.2);
      const kerb = new Mesh(tiledBox(length, 0.16, 0.12), s.concrete);
      kerb.position.set(0, 0.08, 0.06);
      for (const mesh of [face, haunch, kerb]) {
        mesh.receiveShadow = true;
        group.add(mesh);
        this.disposables.push(mesh.geometry);
      }
      if (frame.name === 'back' || frame.name === 'front') {
        for (const side of [-1, 1]) {
          const column = new Mesh(tiledBox(0.55, 5.6, 0.55), s.concrete);
          column.position.set(side * (length / 2 - 0.275), 2.8, 0.275);
          column.receiveShadow = true;
          column.castShadow = true;
          group.add(column);
          this.disposables.push(column.geometry);
        }
      }

      const shadeKit = new Kit();
      shadeKit.add(new PlaneGeometry(length, 1.7), shadeMaterial, 0, 1.01, 0.006);
      shadeKit.add(new PlaneGeometry(length, 1.3), shadeMaterial, 0, 4.5, 0.006, 0, 0, Math.PI);
      shadeKit.add(new PlaneGeometry(length, 1.9), shadeMaterial, 0, 0.004, 1.07, -Math.PI / 2, 0, Math.PI);
      for (let i = 0; i < 6; i += 1) {
        const x = (random() - 0.5) * (length - 2);
        const drop = 1.6 + random() * 2.4;
        const width = 0.8 + random() * 1.2;
        if (frame.name === 'back' && Math.abs(x) < 2) continue;
        shadeKit.add(new PlaneGeometry(width, drop), streakMaterial, x, 5.6 - 0.45 - drop / 2, 0.008);
      }
      this.track(shadeKit.flush(group, false, false));

      switch (frame.name) {
        case 'back':
          this.buildBackWall(group, decal);
          break;
        case 'left':
          this.buildLeftWall(group, frame, random);
          break;
        case 'right':
          this.buildRightWall(group, frame, random);
          break;
        case 'front':
          this.buildFrontWall(group, decal);
          break;
      }
      this.buildFloorCables(group, frame);
    }
    this.buildEmergencyLamps();
  }

  private track(meshes: Mesh[]): void {
    for (const mesh of meshes) this.disposables.push(mesh.geometry);
  }

  private buildFloorCables(group: Group, frame: WallFrame): void {
    const kit = new Kit();
    const s = this.surfaces;
    const random = seeded(300 + frame.index);
    for (const run of FLOOR_CABLE_RUNS.filter((r) => r.wall === frame.name)) {
      const path = floorCablePath(run, random);
      kit.hose(path.points.map((p) => point(p.x, p.y, p.z)), path.radius, path.grey ? s.cableGrey : s.rubber, 6, path.points.length * 8);
    }
    this.track(kit.flush(group, false, true));
  }

  private buildBackWall(group: Group, decal: (surface: ReturnType<typeof stencil>, opacity: number) => MeshStandardMaterial): void {
    const s = this.surfaces;
    const kit = new Kit();
    const keypad = s.material({ face: s.face(keypadPanel()), roughness: 0.5, metalness: 0.3, glow: 2, gleam: 0.3 });
    for (const side of [-1, 1]) {
      kit.box(0.3, 3.22, 0.34, s.steelDark, side * 1.21, 1.61, 0.17);
      kit.box(0.08, 3.06, 0.08, s.steel, side * 1.04, 1.53, 0.34);
      for (let i = 0; i < 8; i += 1) kit.rod(0.034, 0.03, 'z', s.steel, side * 1.25, 0.3 + i * 0.38, 0.35, 6);
      for (let i = 0; i < 12; i += 1) kit.rod(0.03, 0.03, 'z', s.steel, side * 0.98, 0.16 + i * 0.238, 0.245, 6);
      kit.box(0.1, 1.96, 0.05, s.steel, side * 0.62, 1.46, 0.255);
    }
    kit.box(2.72, 0.3, 0.34, s.steelDark, 0, 3.07, 0.17);
    for (let i = 0; i < 7; i += 1) kit.rod(0.034, 0.03, 'z', s.steel, -1.02 + i * 0.34, 3.1, 0.35, 6);
    kit.box(2.72, 0.05, 0.5, s.steelDark, 0, 0.025, 0.25);
    kit.box(2.1, 2.9, 0.18, s.plate, 0, 1.47, 0.14);
    for (const y of [0.42, 2.5]) kit.box(2.02, 0.12, 0.06, s.steel, 0, y, 0.26);
    for (let i = 0; i < 9; i += 1) for (const y of [0.16, 2.78]) kit.rod(0.03, 0.03, 'z', s.steel, -0.8 + i * 0.2, y, 0.245, 6);
    for (const y of [0.55, 1.46, 2.37]) {
      kit.rod(0.07, 0.36, 'y', s.steel, -1.07, y, 0.3, 12);
      kit.box(0.3, 0.22, 0.03, s.steel, -0.9, y, 0.245);
    }
    kit.rod(0.46, 0.04, 'z', s.steel, 0, 1.46, 0.25, 32);
    kit.rod(0.035, 1.9, 'x', s.steel, 0, 1.46, 0.29);
    kit.rod(0.035, 2.5, 'y', s.steel, 0, 1.47, 0.29);
    kit.rod(0.05, 0.18, 'z', s.steel, 0, 1.46, 0.36, 12);
    kit.ring(0.33, 0.036, 'z', s.redPaint, 0, 1.46, 0.44, 40);
    kit.rod(0.075, 0.07, 'z', s.redPaint, 0, 1.46, 0.44, 14);
    for (let i = 0; i < 5; i += 1) {
      const a = (i * Math.PI * 2) / 5 + 0.3;
      kit.rod(0.02, 0.33, 'y', s.redPaint, Math.cos(a) * 0.165, 1.46 + Math.sin(a) * 0.165, 0.44, 6);
    }
    kit.rod(0.13, 0.05, 'z', s.steelDark, 0, 3.95, 0.025, 14);
    kit.ring(0.115, 0.007, 'z', s.steelDark, 0, 3.95, 0.06, 16);
    kit.box(0.3, 0.44, 0.1, s.steelDark, 1.78, 1.36, 0.05);
    kit.rod(0.022, 2.74, 'y', s.galvanised, 1.78, 2.95, 0.05, 6);
    this.track(kit.flush(group, false, true));

    const keypadFace = new Mesh(new PlaneGeometry(0.26, 0.376), keypad);
    keypadFace.position.set(1.78, 1.36, 0.102);
    group.add(keypadFace);
    this.disposables.push(keypadFace.geometry);

    const sign = new Mesh(
      new BoxGeometry(1.7, 0.37, 0.04),
      [s.steelDark, s.steelDark, s.steelDark, s.steelDark, s.material({ face: s.face(signPlate(SIGNS.controlRoom), 1.2), roughness: 0.7, glow: 0.2 }), s.steelDark],
    );
    sign.position.set(0, 3.5, 0.03);
    group.add(sign);
    this.disposables.push(sign.geometry);

    const lamp = new Mesh(new SphereGeometry(0.09, 14, 10), new MeshStandardMaterial({ color: 0x5a1410, emissive: 0xff2a18, emissiveIntensity: 3 }));
    lamp.position.set(0, 3.95, 0.09);
    group.add(lamp);
    this.disposables.push(lamp.geometry, lamp.material as Material);
    const doorHalo = new Sprite(new SpriteMaterial({ map: this.tubeHalo?.map ?? null, color: 0xff3a22, blending: AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.55, fog: false }));
    doorHalo.scale.set(1.5, 1.5, 1);
    doorHalo.position.set(0, 3.95, 0.19);
    group.add(doorHalo);
    this.disposables.push(doorHalo.material);

    const stripes = new Mesh(
      new PlaneGeometry(2.9, 0.54),
      new MeshStandardMaterial({ map: s.canvasTexture(hazardStripes(seeded(5))), transparent: true, depthWrite: false, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    );
    stripes.rotation.x = -Math.PI / 2;
    stripes.position.set(0, 0.012, 0.82);
    stripes.receiveShadow = true;
    group.add(stripes);
    this.disposables.push(stripes.geometry, stripes.material as Material);

    // Pilasters, breaker cabinet, conduit, trolleys, stencils.
    const breaker = s.material({ face: s.face(breakerPanel(seeded(61))), roughness: 0.6, metalness: 0.3, glow: 1.6, gleam: 0.3 });
    for (const side of [-1, 1]) {
      const pilaster = new Mesh(tiledBox(0.6, 5.15, 0.32), s.concrete);
      pilaster.position.set(side * 3.5, 2.575, 0.16);
      pilaster.receiveShadow = true;
      group.add(pilaster);
      this.disposables.push(pilaster.geometry);
    }
    const extras = new Kit();
    extras.box(1.1, 1.5, 0.26, s.pipe, -5.5, 1.75, 0.13);
    for (const x of [-5.8, -5.5, -5.2]) extras.rod(0.024, 1.84, 'y', s.galvanised, x, 3.42, 0.06, 6);
    extras.rod(0.024, 10.9, 'x', s.galvanised, -3.65, 4.34, 0.06, 6);
    for (let i = 0; i < 8; i += 1) extras.box(0.08, 0.1, 0.1, s.steelDark, i === 7 ? 1.55 : -8.6 + 1.45 * i, 4.34, 0.05);
    extras.box(0.26, 0.26, 0.12, s.galvanised, 0, 4.34, 0.06);
    for (const side of [-1, 1]) {
      extras.within(side * 7.4, 0, 1.5, -0.55 * side, () => {
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) extras.rod(0.016, 0.86, 'y', s.chrome, sx * 0.3, 0.45, sz * 0.2, 6);
        for (const y of [0.22, 0.86]) extras.box(0.68, 0.025, 0.48, s.steelDark, 0, y, 0);
        extras.box(0.56, 0.46, 0.44, s.shellLight, 0, 1.105, 0);
        extras.box(0.5, 0.2, 0.36, s.shellDark, 0, 0.345, 0);
        extras.box(0.3, 0.03, 0.03, s.chrome, 0, 1.36, 0.1);
        extras.hose([point(0.2, 0.9, -0.2), point(0.34, 0.5, -0.34), point(0.3, 0.03, -0.6), point(-0.2 * side, 0.03, -1.05), point(0.3 * side, 0.03, -1.4)], 0.02, s.rubber, 5, 24);
      });
    }
    this.track(extras.flush(group, false, true));
    const breakerFace = new Mesh(new PlaneGeometry(1.04, 1.44), breaker);
    breakerFace.position.set(-5.5, 1.75, 0.262);
    group.add(breakerFace);
    this.disposables.push(breakerFace.geometry);
    for (const side of [-1, 1]) {
      const scope = new Mesh(new PlaneGeometry(0.52, 0.43), s.material({ face: s.face(instrumentPanel(seeded(62 + side))), roughness: 0.55, metalness: 0.3, glow: 1.7, gleam: 0.3 }));
      group.add(scope);
      this.disposables.push(scope.geometry);
      const cos = Math.cos(-0.55 * side);
      const sin = Math.sin(-0.55 * side);
      const local = { x: 0, z: 0.222 };
      scope.position.set(side * 7.4 + local.x * cos + local.z * sin, 1.105, 1.5 - local.x * sin + local.z * cos);
      scope.rotation.y = -0.55 * side;
    }
    for (const [lines, seed, opacity, w, x, y] of [
      [SIGNS.backStencil, 8, 0.72, 2.7, 5.9, 3.05],
      [SIGNS.backStencilSmall, 9, 0.6, 6, -7.4, 2.7],
    ] as const) {
      const surface = stencil(lines, seeded(seed));
      const mesh = new Mesh(new PlaneGeometry(w, (w * surface.canvas.height) / 1024), decal(surface, opacity));
      mesh.position.set(x, y, 0.012);
      group.add(mesh);
      this.disposables.push(mesh.geometry, mesh.material as Material);
    }
  }

  private buildLeftWall(group: Group, frame: WallFrame, random: () => number): void {
    const s = this.surfaces;
    const kit = new Kit();
    const sign = new Mesh(new PlaneGeometry(1.06, 0.17), s.material({ face: s.face(signPlate(SIGNS.sideDoor, 512, 96), 1.2), roughness: 0.7, glow: 0.12 }));
    kit.within(1.2, 0, 0, 0, () => {
      for (const side of [-1, 1]) kit.box(0.17, 2.6, 0.18, s.steelDark, side * 0.79, 1.3, 0.09);
      kit.box(1.75, 0.17, 0.18, s.steelDark, 0, 2.53, 0.09);
      kit.box(1.42, 2.44, 0.07, s.plate, 0, 1.23, 0.05);
      kit.box(1.36, 0.24, 0.012, s.steel, 0, 0.16, 0.09);
      kit.box(0.3, 0.46, 0.03, s.steelDark, 0.3, 1.92, 0.085);
      kit.box(0.22, 0.38, 0.034, s.glass, 0.3, 1.92, 0.086);
      kit.box(0.09, 0.26, 0.015, s.chrome, -0.58, 1.14, 0.092);
      kit.rod(0.014, 0.2, 'x', s.chrome, -0.5, 1.16, 0.16, 8);
      for (const y of [0.4, 1.25, 2.1]) kit.rod(0.028, 0.18, 'y', s.steel, 0.72, y, 0.1, 8);
      kit.box(1.1, 0.2, 0.03, s.steelDark, 0, 2.84, 0.015);
    });
    kit.rod(0.1, 17.2, 'x', s.pipe, 0, 4.78, 0.24, 14);
    kit.rod(0.055, 17.2, 'x', s.pipeRust, 0, 4.45, 0.15, 10);
    for (let i = 0; i < 9; i += 1) {
      const x = -8.2 + 2.05 * i;
      kit.rod(0.14, 0.06, 'x', s.pipe, x, 4.78, 0.24, 10);
      kit.box(0.06, 0.34, 0.04, s.steelDark, x + 0.4, 4.74, 0.02);
    }
    kit.rod(0.07, 4.7, 'y', s.pipe, -0.45, 2.38, 0.24, 10);
    kit.rod(0.09, 0.26, 'y', s.steelDark, -0.45, 1.35, 0.24, 10);
    kit.rod(0.016, 0.2, 'z', s.chrome, -0.45, 1.35, 0.4, 6);
    kit.ring(0.13, 0.016, 'z', s.redPaint, -0.45, 1.35, 0.5, 20);
    this.buildTray(kit, 4.1, 8.05, random);
    this.buildTray(kit, -6.25, -1.1, random);
    this.track(kit.flush(group, false, true));
    const rackKit = new Kit();
    this.buildRacks(group, rackKit, RACKS_LEFT, 0);
    this.track(rackKit.flush(group, true, true));
    const signMesh = sign;
    signMesh.position.set(1.2, 2.84, 0.032);
    group.add(signMesh);
    this.disposables.push(signMesh.geometry);
  }

  private buildRightWall(group: Group, frame: WallFrame, random: () => number): void {
    const s = this.surfaces;
    const kit = new Kit();
    kit.box(17.4, 0.45, 0.56, s.galvanised, 0, 4.62, 0.3);
    for (let i = 0; i < 13; i += 1) {
      const x = -8.7 + 1.45 * i;
      kit.box(0.04, 0.5, 0.61, s.galvanised, x, 4.62, 0.3);
      kit.box(0.04, 0.42, 0.03, s.steelDark, x + 0.72, 5.04, 0.3);
    }
    for (const x of [-6.5, -2.2, 2.2, 6.5]) {
      kit.box(0.76, 0.3, 0.02, s.steelDark, x, 4.62, 0.585);
      for (let i = 0; i < 6; i += 1) kit.box(0.7, 0.012, 0.03, s.galvanised, x, 4.51 + i * 0.044, 0.6, 0.5, 0, 0);
    }
    this.buildTray(kit, -8.05, 8.05, random);
    this.track(kit.flush(group, false, true));
    const rackKit = new Kit();
    this.buildRacks(group, rackKit, RACKS_RIGHT, 7);
    this.track(rackKit.flush(group, true, true));
    this.buildTapeMachines(group);
  }

  private buildFrontWall(group: Group, decal: (surface: ReturnType<typeof stencil>, opacity: number) => MeshStandardMaterial): void {
    const s = this.surfaces;
    const kit = new Kit();
    for (let i = 0; i < LOCKER_COUNT; i += 1) {
      const x = 3.6 + i * 0.47;
      kit.box(0.46, 1.92, 0.5, s.pipe, x, 1.02, 0.27);
      kit.box(0.4, 0.06, 0.4, s.steelDark, x, 0.03, 0.27);
      const door = new Mesh(new PlaneGeometry(0.44, 1.86), s.material({ face: s.face(lockerPanel(seeded(80 + i), 11 + i)), glow: 0, roughness: 0.6, metalness: 0.3, gleam: 0.35 }));
      door.position.set(x, 1.02, 0.522);
      group.add(door);
      this.disposables.push(door.geometry);
    }
    const profile = [
      [0, 0], [0.29, 0], [0.3, 0.02], [0.29, 0.04], [0.29, 0.28], [0.305, 0.3], [0.29, 0.32], [0.29, 0.58], [0.305, 0.6], [0.29, 0.62], [0.29, 0.86], [0.3, 0.88], [0.29, 0.9], [0.27, 0.9], [0.27, 0.87], [0, 0.87],
    ].map(([r, y]) => new Vector2(r as number, y as number));
    const drumMaterials = [s.drumBlue, s.pipeRust, s.drumBlue, s.redPaint];
    FRONT_DRUMS.forEach((drum, i) => {
      kit.add(new LatheGeometry(profile, 20), drumMaterials[i] as Material, drum.x, 0, drum.z);
      kit.rod(0.03, 0.02, 'y', s.steelDark, drum.x + 0.15, 0.885, drum.z + 0.1, 8);
    });
    kit.rod(0.024, 16, 'x', s.galvanised, 0, 4.4, 0.06, 6);
    for (let i = 0; i < 9; i += 1) kit.box(0.08, 0.1, 0.1, s.steelDark, -7.6 + 1.9 * i, 4.4, 0.05);
    this.track(kit.flush(group, false, true));
    const surface = stencil(SIGNS.frontStencil, seeded(10));
    const mesh = new Mesh(new PlaneGeometry(5.6, 1.575), decal(surface, 0.7));
    mesh.position.set(-1.2, 3.2, 0.012);
    group.add(mesh);
    this.disposables.push(mesh.geometry, mesh.material as Material);
  }

  private buildTray(kit: Kit, from: number, to: number, random: () => number): void {
    const s = this.surfaces;
    const mid = (from + to) / 2;
    for (const z of [0.14, 0.46]) kit.box(to - from, 0.06, 0.02, s.galvanised, mid, TRAY_Y, z);
    for (let x = from + 0.15; x < to; x += 0.3) kit.box(0.03, 0.02, 0.32, s.galvanised, x, TRAY_Y - 0.02, 0.3);
    for (let x = from + 0.4; x < to; x += 1.6) {
      kit.box(0.04, 0.04, 0.5, s.steelDark, x, 3.3, 0.25);
      kit.box(0.04, 0.3, 0.04, s.steelDark, x, 3.17, 0.02);
    }
    const mats = [s.rubber, s.rubber, s.cableGrey, s.cableRed, s.rubber, s.cableOchre];
    mats.forEach((material, i) => {
      const z = 0.19 + 0.045 * i;
      const points: Vector3[] = [];
      for (let x = from + 0.05; x < to - 0.05; x += 0.9) points.push(point(x, 3.38 + random() * 0.03 + (i % 2) * 0.03, z + (random() - 0.5) * 0.03));
      points.push(point(to - 0.05, 3.39, z));
      if (points.length >= 2) kit.hose(points, 0.02 + (i % 3) * 0.006, material, 5, points.length * 3);
    });
  }

  private buildRacks(group: Group, kit: Kit, positions: readonly number[], first: number): void {
    const s = this.surfaces;
    const random = seeded(200 + first);
    const cableMats = [s.rubber, s.rubber, s.cableRed, s.cableOchre, s.cableGrey];
    positions.forEach((x, i) => {
      const variantIndex = (i + first) % 5;
      const variant = this.rackVariants[variantIndex] as RackVariant;
      const shell = (i + first) % 2 === 1 ? s.shellLight : s.shellDark;
      kit.within(x, 0, 0.37, 0, () => {
        kit.box(1.11, 0.1, 0.6, s.steelDark, 0, 0.05, 0);
        kit.box(1.15, 2.9, 0.68, shell, 0, 1.55, 0);
        for (const side of [-1, 1]) kit.box(0.04, 2.9, 0.05, shell, side * 0.555, 1.55, 0.355);
        for (const y of [0.135, 2.965]) kit.box(1.15, 0.07, 0.05, shell, 0, y, 0.355);
        kit.box(0.5, 0.05, 0.4, s.steelDark, 0, 3.025, 0);
        for (const module of variant.panel.modules) {
          const heightM = module.height * RACK.faceHeight;
          const y = RACK.faceY + RACK.faceHeight / 2 - (module.top + module.height / 2) * RACK.faceHeight;
          if (heightM > 0.25) {
            for (const side of [-1, 1]) {
              kit.box(0.018, heightM * 0.5, 0.018, s.chrome, side * 0.492, y, 0.4);
              for (const d of [-1, 1]) kit.box(0.018, 0.018, 0.05, s.chrome, side * 0.492, y + d * heightM * 0.25, 0.38);
            }
          }
          if (module.kind === 'patch' && module.jacks.length > 1) this.patchCords(kit, module.jacks, random, cableMats);
        }
        for (const side of [-1, 1]) {
          kit.hose([point(0.15 * side, 3, 0), point(0.16 * side, 3.24, -0.02), point(0.3 * side, 3.42, -0.07), point(0.55 * side, 3.4, -0.07)], 0.024, s.rubber, 5, 12);
        }
      });
      const face = new Mesh(new PlaneGeometry(RACK.faceWidth, RACK.faceHeight), variant.material);
      face.position.set(x, RACK.faceY, 0.37 + 0.344);
      face.receiveShadow = true;
      group.add(face);
      this.disposables.push(face.geometry);
    });
  }

  private patchCords(kit: Kit, jacks: { fx: number; fy: number }[], random: () => number, cableMats: Material[]): void {
    const s = this.surfaces;
    const at = (j: { fx: number; fy: number }): Vector3 => point((j.fx - 0.5) * RACK.faceWidth, RACK.faceY + RACK.faceHeight / 2 - j.fy * RACK.faceHeight, 0.344);
    for (let attempt = 0; attempt < 7; attempt += 1) {
      const a = at(jacks[Math.floor(random() * jacks.length)] as { fx: number; fy: number });
      const b = at(jacks[Math.floor(random() * jacks.length)] as { fx: number; fy: number });
      if (Math.abs(a.x - b.x) < 0.08) continue;
      const sag = 0.12 + random() * 0.3 + Math.abs(a.x - b.x) * 0.25;
      const out = 0.07 + random() * 0.06;
      const low = Math.min(a.y, b.y) - sag;
      const material = cableMats[Math.floor(random() * cableMats.length)] as Material;
      kit.hose(
        [a, point(a.x, a.y - 0.02, a.z + out), point((2 * a.x + b.x) / 3, low + 0.15 * sag, a.z + out + 0.03), point((a.x + 2 * b.x) / 3, low, a.z + out + 0.03), point(b.x, b.y - 0.02, b.z + out), b],
        0.009,
        material,
        5,
        26,
      );
      for (const end of [a, b]) kit.rod(0.014, 0.05, 'z', s.plasticDark, end.x, end.y, end.z + 0.025, 6);
    }
  }

  private buildTapeMachines(group: Group): void {
    const s = this.surfaces;
    const kit = new Kit();
    const deck = s.material({ face: s.face(tapeDeckPanel(seeded(71))), glow: 0, roughness: 0.6, metalness: 0.3, gleam: 0.4 });
    const controls = s.material({ face: s.face(tapeControlPanel(seeded(72))), roughness: 0.55, metalness: 0.35, glow: 1.3, gleam: 0.4 });
    for (const x of TAPE_MACHINES) {
      kit.within(x, 0, 0.33, 0, () => {
        kit.box(1.94, 0.1, 0.52, s.steelDark, 0, 0.05, 0);
        kit.box(2, 2.8, 0.6, s.shellTape, 0, 1.5, 0);
        for (const side of [-1, 1]) {
          kit.box(0.07, 1.54, 0.09, s.shellTape, side * 0.935, 2.06, 0.335);
          kit.box(0.02, 0.5, 0.05, s.chrome, side * 0.955, 0.74, 0.33);
          kit.rod(0.04, 0.09, 'z', s.chrome, side * 0.685, 1.7, 0.345, 12);
          kit.rod(0.028, 0.09, 'z', s.chrome, side * 0.24, 1.56, 0.345, 10);
          kit.box(0.005, 0.5, 0.034, s.tape, side * 0.722, 1.95, 0.355);
          kit.box(0.47, 0.005, 0.034, s.tape, 0.462 * side, 1.63, 0.355, 0, 0, 0.305 * side);
        }
        for (const y of [1.325, 2.795]) kit.box(1.94, 0.07, 0.09, s.shellTape, 0, y, 0.335);
        kit.box(0.4, 0.22, 0.09, s.steelDark, 0, 1.55, 0.34);
        kit.box(0.26, 0.1, 0.03, s.chrome, 0, 1.6, 0.4);
      });
      const deckFace = new Mesh(new PlaneGeometry(1.8, 1.4), deck);
      deckFace.position.set(x, 2.06, 0.33 + 0.302);
      const controlFace = new Mesh(new PlaneGeometry(1.8, 1), controls);
      controlFace.position.set(x, 0.74, 0.33 + 0.302);
      group.add(deckFace, controlFace);
      this.disposables.push(deckFace.geometry, controlFace.geometry);
      for (const side of [-1, 1]) {
        const mount = new Group();
        mount.position.set(x + 0.46 * side, 2.26, 0.33 + 0.645);
        mount.rotation.z = 3 * x + side;
        mount.add(this.buildReel(side === -1 ? 1 : 0.72));
        group.add(mount);
        this.reels.push({ mount, odd: this.reels.length % 2 === 1 });
      }
    }
    this.track(kit.flush(group, true, true));
  }

  private buildReel(packScale: number): Group {
    const s = this.surfaces;
    const reel = new Group();
    const flange = new Shape();
    flange.absarc(0, 0, 0.36, 0, Math.PI * 2, false);
    for (let i = 0; i < 3; i += 1) {
      const a = (i * Math.PI * 2) / 3;
      const hole = new Path();
      hole.absarc(Math.cos(a) * 0.205, Math.sin(a) * 0.205, 0.105, 0, Math.PI * 2, true);
      flange.holes.push(hole);
    }
    const flangeGeometry = new ExtrudeGeometry(flange, { depth: 0.007, bevelEnabled: false, curveSegments: 20 });
    this.disposables.push(flangeGeometry);
    for (const z of [0, 0.046]) {
      const mesh = new Mesh(flangeGeometry, s.aluminium);
      mesh.position.z = z;
      reel.add(mesh);
    }
    const kit = new Kit();
    kit.rod(0.27, 0.039, 'z', s.tape, 0, 0, 0.0265, 36);
    const pack = kit.flush(reel, false, false);
    const hubKit = new Kit();
    hubKit.rod(0.09, 0.07, 'z', s.steelDark, 0, 0, 0.027, 20);
    hubKit.rod(0.032, 0.1, 'z', s.chrome, 0, 0, 0.03, 12);
    for (let i = 0; i < 3; i += 1) hubKit.rod(0.014, 0.085, 'z', s.chrome, Math.cos(i * 2.094 + 1) * 0.055, Math.sin(i * 2.094 + 1) * 0.055, 0.03, 6);
    this.track(hubKit.flush(reel, false, false));
    this.track(pack);
    (pack[0] as Mesh).scale.set(packScale, packScale, 1);
    return reel;
  }

  private buildEmergencyLamps(): void {
    const s = this.surfaces;
    const placements: [WallFrame | undefined, number][] = [
      [WALLS.find((w) => w.name === 'left'), 4],
      [WALLS.find((w) => w.name === 'right'), -4],
      [WALLS.find((w) => w.name === 'front'), 0],
    ];
    for (const [frame, along] of placements) {
      const entry = this.walls.find((w) => w.frame === frame);
      if (entry === undefined) continue;
      const kit = new Kit();
      kit.box(0.2, 0.26, 0.03, s.steelDark, along, 3.8, 0.015);
      kit.box(0.07, 0.07, 0.3, s.steelDark, along, 3.9, 0.15);
      kit.rod(0.1, 0.07, 'y', s.steelDark, along, 3.87, 0.3, 12);
      for (const y of [3.78, 3.7]) kit.ring(0.09, 0.006, 'y', s.steelDark, along, y, 0.3, 16);
      for (let i = 0; i < 4; i += 1) kit.rod(0.006, 0.2, 'y', s.steelDark, along + Math.cos((i * Math.PI) / 2) * 0.09, 3.73, 0.3 + Math.sin((i * Math.PI) / 2) * 0.09, 4);
      this.track(kit.flush(entry.group, false, true));
      const glass = new Mesh(new CapsuleGeometry(0.07, 0.09, 4, 12), this.emergencyGlow);
      glass.position.set(along, 3.75, 0.3);
      entry.group.add(glass);
      this.disposables.push(glass.geometry);
      const sprite = new Sprite(this.emergencyHalos as SpriteMaterial);
      sprite.scale.set(2.2, 2.2, 1);
      sprite.position.set(along, 3.75, 0.3);
      entry.group.add(sprite);
    }
  }

  // -------------------------------------------------------------------------
  // Ceiling, tube, table, terminals
  // -------------------------------------------------------------------------

  private buildCeilingAndTube(): void {
    const s = this.surfaces;
    const slab = new Mesh(tiledPlane(19, 18), s.concrete);
    slab.rotation.x = Math.PI / 2;
    slab.position.y = ROOM_HEIGHT;
    this.ceiling.add(slab);
    this.disposables.push(slab.geometry);
    for (const z of [-4.3, 4.3]) {
      const beam = new Mesh(tiledBox(19, 0.5, 0.45), s.concrete);
      beam.position.set(0, 5.35, z);
      this.ceiling.add(beam);
      this.disposables.push(beam.geometry);
    }
    const conduit = new Kit();
    conduit.rod(0.022, 9, 'z', s.galvanised, 0.4, 5.57, -4.5, 6);
    conduit.box(0.14, 0.06, 0.14, s.galvanised, 0.4, 5.57, 0);
    this.track(conduit.flush(this.ceiling, false, false));

    const kit = new Kit();
    kit.box(3.1, 0.07, 0.3, s.steelDark, 0, 5.3, 0);
    for (const side of [-1, 1]) {
      kit.box(3.02, 0.012, 0.13, s.galvanised, 0, 5.24, 0.19 * side, -0.7 * side);
      kit.box(0.05, 0.12, 0.32, s.steelDark, 1.5 * side, 5.24, 0);
      kit.rod(0.012, 0.27, 'y', s.steelDark, 1.2 * side, 5.47, 0, 5);
      kit.rod(0.04, 2.84, 'x', this.tubeGlow, 0, TUBE_Y - 0.0, 0.075 * side, 10);
      for (const end of [-1, 1]) kit.rod(0.046, 0.05, 'x', s.chrome, 1.44 * end, TUBE_Y, 0.075 * side, 10);
    }
    this.track(kit.flush(this.persistent, false, false));
    const halo = new Sprite(this.tubeHalo as SpriteMaterial);
    halo.scale.set(4.6, 1.1, 1);
    halo.position.set(0, 5.18, 0);
    const shaft = new Sprite(this.tubeShaft as SpriteMaterial);
    shaft.scale.set(6.5, 4.2, 1);
    shaft.position.set(0, 3.1, 0);
    this.persistent.add(halo, shaft);
  }

  private buildTable(): void {
    const s = this.surfaces;
    const plate = s.material({ face: s.face(tablePlate(seeded(3)), 1.6), glow: 0, roughness: 0.38, metalness: 0.7, gleam: 2 });
    const top = new Mesh(new CircleGeometry(1.975, 72), plate);
    top.rotation.x = -Math.PI / 2;
    top.position.y = TABLE_TOP_Y;
    top.receiveShadow = true;
    const profile = [[0.5, -0.085], [1.8, -0.085], [1.8, -0.2], [1.86, -0.2], [1.86, -0.085], [1.975, -0.085], [2, -0.07], [2, -0.012], [1.975, 0]].map(([r, y]) => new Vector2(r as number, y as number));
    const rim = new Mesh(new LatheGeometry(profile, 72), s.steel);
    rim.position.y = TABLE_TOP_Y;
    rim.castShadow = true;
    rim.receiveShadow = true;
    this.tableTop.add(top, rim);
    this.persistent.add(this.tableTop);
    this.disposables.push(top.geometry, rim.geometry);

    const pedestalProfile = [[0.95, 0], [0.95, 0.04], [0.82, 0.07], [0.64, 0.13], [0.6, 0.2], [0.6, 0.78], [0.7, 0.86], [0.7, 0.93]].map(([r, y]) => new Vector2(r as number, y as number));
    const kit = new Kit();
    kit.add(new LatheGeometry(pedestalProfile, 40), s.steel);
    for (const y of [0.3, 0.7]) kit.ring(0.602, 0.012, 'y', s.steelDark, 0, y, 0, 40);
    for (let i = 0; i < 10; i += 1) {
      const a = (i * Math.PI * 2) / 10;
      kit.rod(0.028, 0.03, 'y', s.chrome, Math.cos(a) * 0.88, 0.055, Math.sin(a) * 0.88, 6);
    }
    this.track(kit.flush(this.persistent, true, true));
  }

  private buildTerminalBody(): void {
    const s = this.surfaces;
    const tilt = -Math.atan2(0.045, 0.275);
    const profile = new Shape();
    const pts: [number, number][] = [[0.19, 0], [0.19, 0.03], [0.05, 0.075], [0.035, 0.11], [-0.01, 0.385], [-0.04, 0.4], [-0.16, 0.4], [-0.19, 0.33], [-0.19, 0]];
    profile.moveTo(pts[0]![0], pts[0]![1]);
    for (const [z, y] of pts.slice(1)) profile.lineTo(z, y);
    profile.closePath();
    const caseGeometry = new ExtrudeGeometry(profile, { depth: 0.44, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 2 });
    caseGeometry.rotateY(-Math.PI / 2);
    caseGeometry.translate(0.22, 0, 0);
    const kit = new Kit();
    kit.add(caseGeometry, s.plastic);
    const bezelShape = new Shape();
    bezelShape.moveTo(-0.2, -0.127);
    bezelShape.lineTo(0.2, -0.127);
    bezelShape.lineTo(0.2, 0.127);
    bezelShape.lineTo(-0.2, 0.127);
    bezelShape.closePath();
    const hole = new Path();
    hole.moveTo(-0.165, -0.104);
    hole.lineTo(-0.165, 0.104);
    hole.lineTo(0.165, 0.104);
    hole.lineTo(0.165, -0.104);
    hole.closePath();
    bezelShape.holes.push(hole);
    kit.add(new ExtrudeGeometry(bezelShape, { depth: 0.012, bevelEnabled: false }), s.plasticDark, 0, 0.249, 0.022, tilt);
    for (let i = 0; i < 6; i += 1) kit.box(0.3, 0.004, 0.012, s.plasticDark, 0, 0.402, -0.06 - 0.017 * i);
    kit.box(0.07, 0.016, 0.004, s.chrome, 0.15, 0.098, 0.048, tilt);
    const body = new Group();
    this.track(kit.flush(body, true, true));
    const keyboard = new Mesh(new PlaneGeometry(0.4, 0.13), s.material({ face: s.face(keyboardPanel(), 2.6), glow: 0, roughness: 0.6, gleam: 0.2 }));
    keyboard.position.set(0, 0.0635, 0.1235);
    keyboard.rotation.x = -(Math.PI / 2 - Math.atan2(0.045, 0.14));
    body.add(keyboard);
    this.disposables.push(keyboard.geometry);
    this.terminalBody = body;
  }

  /** Rebuilds the table scale and the terminals for a table of `count` seats. */
  layout(count: number): void {
    this.clearTerminals();
    this.count = count;
    this.automatons?.layout(count);
    if (count <= 0) {
      this.tableTop.scale.set(1, 1, 1);
      return;
    }
    const scale = tableScale(count);
    this.tableTop.scale.set(scale, 1, scale);
    const body = this.terminalBody;
    if (body === null || this.screenGeometry === null || this.screenTexture === null) return;
    const radius = terminalRadius(count);
    const tilt = -Math.atan2(0.045, 0.275);
    for (const place of seatPlaces(count)) {
      const group = body.clone(true);
      group.position.set(place.radial.x * radius, TABLE_TOP_Y, place.radial.z * radius);
      group.lookAt(place.x, TABLE_TOP_Y, place.z);
      const material = new MeshStandardMaterial({ color: 0x0c120e, roughness: 0.25, map: this.screenTexture, emissive: 0x63ff9b, emissiveMap: this.screenTexture, emissiveIntensity: SCREEN_GLOW.idle });
      const screen = new Mesh(this.screenGeometry, material);
      screen.position.set(0, 0.249, 0.027);
      screen.rotation.x = tilt;
      group.add(screen);
      this.persistent.add(group);
      this.terminals.set(place.seat, { group, screen: material });
    }
  }

  setTerminal(seat: number, state: TerminalState): void {
    const terminal = this.terminals.get(seat);
    if (terminal !== undefined) terminal.screen.emissiveIntensity = SCREEN_GLOW[state];
  }

  clearTerminals(): void {
    for (const { group, screen } of this.terminals.values()) {
      this.persistent.remove(group);
      screen.dispose();
    }
    this.terminals.clear();
  }

  get seatCount(): number {
    return this.count;
  }

  get tableRadius(): number {
    return this.count === 0 ? 0 : tableRadius(this.count);
  }

  // -------------------------------------------------------------------------
  // Per-frame
  // -------------------------------------------------------------------------

  /** The Narrator is speaking: the reels turn for `ms`. */
  runReels(ms: number, now: number): void {
    this.reelsUntil = Math.max(this.reelsUntil, now + ms);
  }

  stopReels(): void {
    this.reelsUntil = 0;
  }

  /** The rotation of every tape reel, in radians. */
  reelAngles(): number[] {
    return this.reels.map((reel) => reel.mount.rotation.z);
  }

  update(dt: number, now: number, view: Vector3, reducedMotion: boolean): void {
    if (this.disposed) return;
    if (!reducedMotion && now < this.reelsUntil) {
      for (const reel of this.reels) reel.mount.rotation.z -= dt * REEL_RADIANS_PER_SECOND * (reel.odd ? 1 : 0.8);
    }
    if (!reducedMotion && now - this.lastBlink >= LAMP_TICK_MS) {
      this.lastBlink = now;
      this.blinkLamps();
    }
    const tube = this.lighting.tubeLevel;
    this.surfaces.setLight(tube);
    if (this.tubeHalo !== null && this.tubeShaft !== null) {
      this.tubeHalo.color.copy(this.tubeGlow.emissive);
      this.tubeHalo.opacity = 0.7 * tube;
      this.tubeShaft.color.copy(this.tubeGlow.emissive);
      this.tubeShaft.opacity = 0.07 * tube;
    }
    if (this.emergencyHalos !== null) this.emergencyHalos.opacity = Math.min(0.7, this.emergencyGlow.emissiveIntensity * 0.3);
    for (const { frame, group } of this.walls) group.visible = wallVisible(frame, view);
    this.ceiling.visible = view.y < ROOM_HEIGHT;
  }

  /** Four lamps on the next rack variant in turn change; only their glow is repainted. */
  private blinkLamps(): void {
    const variant = this.rackVariants[this.lampTick++ % this.rackVariants.length] as RackVariant;
    const lamps = variant.panel.lamps;
    if (lamps.length === 0) return;
    for (let i = 0; i < 4; i += 1) {
      const index = Math.floor(this.blinkRandom() * lamps.length);
      const lamp = lamps[index] as RackLamp;
      variant.lampState[index] = !variant.lampState[index];
      variant.panel.painter.setLamp(lamp.x, lamp.y, lamp.r, variant.lampState[index] ? lamp.colour : null);
    }
    variant.texture.needsUpdate = true;
  }

  get objectCount(): number {
    let n = 0;
    this.root.traverse((o: Object3D) => {
      if ((o as Mesh).isMesh === true) n += 1;
    });
    return n;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearTerminals();
    this.automatons?.dispose();
    this.scene.remove(this.root);
    for (const item of this.disposables) item.dispose();
    this.disposables.length = 0;
    this.surfaces.dispose();
    this.screenTexture?.dispose();
    this.reels.length = 0;
  }
}
