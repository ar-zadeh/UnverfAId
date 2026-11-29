// The 3D table (build/08 sections 1, 2, 5, 7, 8). `GameScene` owns the renderer, the two cameras, the
// label layer, the lighting, the bunker, the floor, and one character and one hatch per seat. It
// implements the `SceneView` the HUD drives. It only ever sees public, projected state: the seat list,
// your own seat, and the rings and hands the App decides. Snapshots restore the current look without
// replaying eliminations; `clear()` and `dispose()` cancel every pending effect and release listeners
// and GPU resources.

import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  DoubleSide,
  LineSegments,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  ACESFilmicToneMapping,
  Quaternion,
  Raycaster,
  Scene,
  Shape,
  ShapeGeometry,
  type TextureLoader,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import type { ClientGestureKind, InfiltratorSide, Phase, PublicPlayer } from '../../shared/protocol.js';
import type { Elimination } from '../eliminations.js';
import { baseUrl } from '../env.js';
import { assignAvatars } from './avatars.js';
import {
  MAX_DISTANCE,
  MAX_POLAR_ANGLE,
  MIN_DISTANCE,
  SURVEILLANCE_POSITION,
  SURVEILLANCE_TARGET,
  USER_CAMERA_MS,
  eyeFov,
  findMeGoal,
  orbitFov,
  surveillanceGoal,
  voteOutGoal,
  type CameraGoal,
} from './cameraMath.js';
import { Character, FigureKit } from './character.js';
import { AvatarLoader, type AvatarFetcher } from './characterAssets.js';
import { CrtPipeline } from './crt.js';
import type { AutomatonFetcher } from './fallenAutomatons.js';
import { EyeView, FALL_PITCH, HEAD_CLEARANCE, SPEAKER_GAZE_Y, TABLE_GAZE } from './firstPerson.js';
import { ROOM_HALF_DEPTH, ROOM_HALF_WIDTH, hatchHoleCorners, seatPlace, seatPlaces } from './layout.js';
import { accusationArrows, type ArrowSizes, type PlanPoint } from './lighting.js';
import { PhaseLighting, VOTE_TARGET_SPOT } from './phaseLighting.js';
import { BunkerRoom } from './room.js';
import { ELIMINATION_DURATION_MS } from './timeline.js';
import { Trapdoor, TrapdoorKit } from './trapdoor.js';
import type { AccusationLine, BadgeStyle, BubbleKind, Rect, RingKind, SceneView, TableChallenge } from './types.js';

export const CLICK_SLOP_PX = 6;
export const ACCUSATION_LINE_Y = 1.3;
/** Accusation arrow sizes in metres: the tip stops at the accused's shoulders, and mutual arrows sit 0.28 m apart. */
export const ACCUSATION_ARROW: ArrowSizes = Object.freeze({ stop: 0.45, start: 0.3, head: 0.6, wing: 0.28, apart: 0.14 });
export const MAX_FRAME_SECONDS = 0.1;
export const INTRO_DEFAULT_FOCUS_MS = 6_000;

export interface ScenePreferences {
  crt: boolean;
  reducedMotion: boolean;
}

export interface SceneRendererLike {
  domElement: HTMLCanvasElement;
  setPixelRatio(ratio: number): void;
  setSize(width: number, height: number, updateStyle?: boolean): void;
  setAnimationLoop(callback: ((time: number) => void) | null): void;
  render(scene: Scene, camera: PerspectiveCamera): void;
  dispose(): void;
  forceContextLoss?(): void;
  info?: { render: { calls: number; triangles: number }; memory: { geometries: number; textures: number } };
  capabilities?: { getMaxAnisotropy(): number };
  shadowMap?: { enabled: boolean; type: number };
  toneMapping?: number;
  toneMappingExposure?: number;
}

export interface GameSceneOptions {
  onPick(seat: number): void;
  /** Table mode (build/15): a thumb under the message. */
  onReact?(kind: ClientGestureKind): void;
  /** Table mode: ✋ Challenge (true) or Hand up ✓ (false). */
  onChallenge?(raised: boolean): void;
  /** Table mode: Give the floor to a seat, or null to keep it. */
  onGrant?(seat: number | null): void;
  firstPerson: boolean;
  preferences(): ScenePreferences;
  /** Called when the GPU context is lost for good, so the App can fall back to the flat table. */
  onFailure?(): void;
  baseUrl?: string;
}

export interface GameSceneDeps {
  createRenderer?(): SceneRendererLike;
  now?(): number;
  fetchAvatar?: AvatarFetcher;
  /** Replaces the fallen automatons' fetch (tests); with a stub renderer they load only through this. */
  fetchAutomaton?: AutomatonFetcher;
  /** Replaces the photograph loader (tests). */
  textureLoader?: TextureLoader;
  /** Replaces the CRT pipeline (tests). */
  createCrt?(renderer: SceneRendererLike, scene: Scene, camera: PerspectiveCamera): { setSize(w: number, h: number): void; render(dt: number): void; dispose(): void; targetSize: { width: number; height: number } };
}

interface EliminationFocus {
  seat: number;
  until: number;
}

interface CaptionLine {
  seat: number;
  html: string;
  kind: BubbleKind;
}

export class GameScene implements SceneView {
  readonly supportsTableActions: boolean = true;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(48, 1, 0.1, 100);
  readonly view = new PerspectiveCamera(48, 1, 0.05, 100);
  readonly eyes = new EyeView();
  readonly characters = new Map<number, Character>();
  readonly hatches = new Map<number, Trapdoor>();

  private readonly container: HTMLElement;
  private readonly doc: Document;
  private readonly win: Window;
  private readonly renderer: SceneRendererLike;
  private readonly labelRenderer: CSS2DRenderer;
  private readonly controls: OrbitControls;
  private readonly lighting: PhaseLighting;
  private readonly room: BunkerRoom;
  private readonly caption: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly status: HTMLElement;
  private readonly raycaster = new Raycaster();
  private readonly pointer = new Vector2();
  private readonly loader: AvatarLoader;
  private readonly accusationMaterial = new LineBasicMaterial({ color: 0xff2a1a, toneMapped: false, fog: false });
  private readonly accusationLines = new LineSegments(new BufferGeometry(), this.accusationMaterial);
  /** The filled arrowheads at the accused's end of each accusation line. */
  private readonly accusationHeadMaterial = new MeshBasicMaterial({ color: 0xff2a1a, toneMapped: false, fog: false, side: DoubleSide });
  private readonly accusationHeads = new Mesh(new BufferGeometry(), this.accusationHeadMaterial);
  private readonly seatsGroup = new Group();
  private floor: Mesh | null = null;
  private figures: FigureKit | null = null;
  private hatchKit: TrapdoorKit | null = null;
  private crt: ReturnType<NonNullable<GameSceneDeps['createCrt']>> | null = null;
  private crtFailed = false;
  private observer: ResizeObserver | null = null;
  private disposed = false;
  private lost = false;

  private players: PublicPlayer[] = [];
  /** The accused the final vote is asking about; the spotlight on them turns red (build/08 section 14). */
  private voteTargetSeat: number | null = null;
  private dealKey = '';
  private yourSeat: number | null = null;
  private side: InfiltratorSide = 'ai';
  private phase: Phase = 'lobby';
  private restingLitSeat: number | null = null;
  private focusSeat: number | null = null;
  private focusAfter: number | null = null;
  private selfFocusUntil = 0;
  private eliminationFocus: EliminationFocus | null = null;
  private autoCamera = true;
  private firstPersonOn: boolean;
  private userCameraUntil = 0;
  private selectable = new Set<number>();
  private hoverSeat: number | null = null;
  private keyboardSeat: number | null = null;
  private pressed: { x: number; y: number; lastX: number; lastY: number } | null = null;
  private dragging = false;
  private captionLine: CaptionLine | null = null;
  private captionKey = '';
  private bubbleReactions = false;
  private tableChallenge: TableChallenge = { offer: null, grant: null };
  private lineKey = '[]';
  private lastTime = 0;
  private framed = { count: 0, aspect: 0, goal: null as CameraGoal | null };
  private width = 1;
  private height = 1;
  private reduced = false;
  private lastFrameMs = 0;
  private listeners: [EventTarget, string, EventListenerOrEventListenerObject, AddEventListenerOptions | undefined][] = [];

  constructor(
    container: HTMLElement,
    private readonly options: GameSceneOptions,
    private readonly deps: GameSceneDeps = {},
  ) {
    this.container = container;
    this.doc = container.ownerDocument;
    this.win = (this.doc.defaultView ?? window) as Window;
    this.firstPersonOn = options.firstPerson;
    this.loader = new AvatarLoader(deps.fetchAvatar);
    this.renderer =
      deps.createRenderer?.() ??
      (() => {
        const created = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
        return created as unknown as SceneRendererLike;
      })();
    const renderer = this.renderer;
    renderer.setPixelRatio(Math.min(this.win.devicePixelRatio || 1, 2));
    if (renderer.shadowMap !== undefined) {
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = PCFShadowMap;
    }
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1;
    this.canvas = renderer.domElement;
    this.canvas.style.display = 'block';
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('role', 'application');
    this.canvas.setAttribute('aria-label', 'Table view. Orbit with the arrow keys, zoom with plus and minus. When players can be chosen, arrow keys move between them and Enter picks one.');

    this.labelRenderer = new CSS2DRenderer();
    const labels = this.labelRenderer.domElement;
    labels.style.position = 'absolute';
    labels.style.top = '0';
    labels.style.left = '0';
    labels.style.pointerEvents = 'none';
    labels.className = 'scene-labels';
    this.listen(labels, 'click', (event) => this.onLabelClick(event));

    this.caption = this.doc.createElement('div');
    this.caption.className = 'caption';
    this.caption.hidden = true;
    this.status = this.doc.createElement('div');
    this.status.className = 'sr-only';
    this.status.setAttribute('role', 'status');
    this.status.setAttribute('aria-live', 'polite');
    container.append(this.canvas, labels, this.caption, this.status);

    this.camera.position.set(SURVEILLANCE_POSITION.x, SURVEILLANCE_POSITION.y, SURVEILLANCE_POSITION.z);
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.target.set(SURVEILLANCE_TARGET.x, SURVEILLANCE_TARGET.y, SURVEILLANCE_TARGET.z);
    this.controls.enablePan = false;
    this.controls.enableDamping = true;
    this.controls.minDistance = MIN_DISTANCE;
    this.controls.maxDistance = MAX_DISTANCE;
    this.controls.maxPolarAngle = MAX_POLAR_ANGLE;
    this.controls.update();
    const onStart = (): void => {
      this.userCameraUntil = this.now() + USER_CAMERA_MS;
    };
    this.controls.addEventListener('start', onStart);

    this.lighting = new PhaseLighting(this.scene);
    this.accusationLines.frustumCulled = false;
    this.accusationLines.name = 'accusation-lines';
    this.accusationHeads.frustumCulled = false;
    this.accusationHeads.name = 'accusation-heads';
    this.scene.add(this.accusationLines, this.accusationHeads, this.seatsGroup);
    this.room = new BunkerRoom(this.scene, this.lighting, {
      baseUrl: options.baseUrl ?? baseUrl(),
      renderer: deps.createRenderer === undefined ? (renderer as unknown as WebGLRenderer) : null,
      maxAnisotropy: renderer.capabilities?.getMaxAnisotropy() ?? 1,
      loader: deps.textureLoader,
      fetchAutomaton: deps.fetchAutomaton,
    });
    this.buildFloor([]);

    this.listen(this.canvas, 'pointerdown', (e) => this.onPointerDown(e as PointerEvent));
    this.listen(this.canvas, 'pointermove', (e) => this.onPointerMove(e as PointerEvent));
    this.listen(this.canvas, 'pointerup', (e) => this.onPointerUp(e as PointerEvent));
    this.listen(this.canvas, 'pointercancel', () => this.cancelPress());
    this.listen(this.canvas, 'pointerleave', () => this.setHover(null));
    this.listen(this.canvas, 'keydown', (e) => this.onKeyDown(e as KeyboardEvent));
    this.listen(this.canvas, 'blur', () => this.setKeyboardSeat(null));
    this.listen(this.canvas, 'webglcontextlost', (e) => {
      e.preventDefault();
      this.onContextLost();
    });
    this.listen(this.win, 'resize', () => this.resize());
    this.cleanups.push(() => this.controls.removeEventListener('start', onStart));
    const Observer = (this.win as unknown as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    if (Observer !== undefined) {
      this.observer = new Observer(() => this.resize());
      this.observer.observe(container);
    }
    this.resize();
    this.lastTime = this.now();
    renderer.setAnimationLoop(() => this.frame());
  }

  private readonly cleanups: (() => void)[] = [];

  private listen(target: EventTarget, type: string, listener: EventListenerOrEventListenerObject, options?: AddEventListenerOptions): void {
    target.addEventListener(type, listener, options);
    this.listeners.push([target, type, listener, options]);
  }

  private now(): number {
    return this.deps.now?.() ?? performance.now();
  }

  // -------------------------------------------------------------------------
  // Resize, framing
  // -------------------------------------------------------------------------

  resize(): void {
    if (this.disposed) return;
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.width = w;
    this.height = h;
    const aspect = w / h;
    this.renderer.setPixelRatio(Math.min(this.win.devicePixelRatio || 1, 2));
    this.camera.aspect = this.view.aspect = aspect;
    this.camera.fov = orbitFov(aspect);
    this.camera.updateProjectionMatrix();
    this.view.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.labelRenderer.setSize(w, h);
    this.crt?.setSize(w, h);
    this.updateFraming();
  }

  /** Pulls the surveillance camera back as far as the table size and screen shape need. */
  private updateFraming(): void {
    const count = this.players.length;
    const aspect = this.width / this.height;
    if (count === 0) {
      this.framed = { count, aspect, goal: null };
      this.controls.maxDistance = MAX_DISTANCE;
      return;
    }
    if (this.framed.count === count && Math.abs(this.framed.aspect - aspect) < 1e-6 && this.framed.goal !== null) return;
    const goal = surveillanceGoal(count, aspect);
    this.framed = { count, aspect, goal };
    this.controls.maxDistance = Math.max(MAX_DISTANCE, goal.position.distanceTo(goal.target) * 1.15);
    if (this.options.preferences().reducedMotion && this.autoCamera && this.selfFocusUntil === 0 && this.now() > this.userCameraUntil) {
      this.camera.position.copy(goal.position);
      this.controls.target.copy(goal.target);
      this.controls.update();
    }
  }

  // -------------------------------------------------------------------------
  // SceneView: players, phase, state
  // -------------------------------------------------------------------------

  get firstPerson(): boolean {
    return this.firstPersonOn;
  }

  setFirstPerson(on: boolean): void {
    this.firstPersonOn = on;
    if (on) this.userCameraUntil = 0;
  }

  setAutoCamera(on: boolean): void {
    this.autoCamera = on;
  }

  setPlayers(players: readonly PublicPlayer[], yourSeat: number | null, eliminations: readonly Elimination[], side: InfiltratorSide): void {
    if (this.disposed) return;
    const now = this.now();
    const reduced = this.options.preferences().reducedMotion;
    const key = players.map((p) => `${p.seat}:${p.codename}`).join('|');
    if (key !== this.dealKey || this.characters.size === 0) this.rebuild(players, key);
    this.players = [...players];
    this.yourSeat = yourSeat;
    this.side = side;
    for (const player of players) {
      const character = this.characters.get(player.seat);
      const hatch = this.hatches.get(player.seat);
      if (character === undefined || hatch === undefined) continue;
      character.markSelf(player.seat === yourSeat);
      character.setDead(!player.alive);
      if (!player.alive && player.eliminatedBy === 'vote') {
        const live = eliminations.some((e) => e.seat === player.seat && e.cause === 'vote');
        const animate = live && !reduced && !character.isFalling;
        hatch.trigger(now, !animate);
        character.fall(now, !animate);
        if (animate) {
          this.clearBubbles();
          this.eliminationFocus = { seat: player.seat, until: now + ELIMINATION_DURATION_MS };
          this.setHover(null);
        }
      } else if (player.alive && hatch.isOpen) {
        hatch.reset();
      }
    }
    this.refreshTerminals();
  }

  /** Builds the seating for a new deal: layout, characters, hatches, terminals, and the floor with its openings. */
  private rebuild(players: readonly PublicPlayer[], key: string): void {
    this.disposeSeating();
    this.dealKey = key;
    const count = players.length;
    this.framed = { count: 0, aspect: 0, goal: null };
    this.players = [...players];
    this.room.layout(count);
    this.figures = new FigureKit();
    this.hatchKit = new TrapdoorKit();
    const cast = assignAvatars(players);
    for (const player of players) {
      const place = seatPlace(player.seat, count);
      const spec = cast.get(player.seat);
      if (spec === undefined) continue;
      const character = new Character({
        seat: player.seat,
        codename: player.codename,
        look: player.look,
        place,
        avatar: spec,
        baseUrl: this.options.baseUrl ?? baseUrl(),
        doc: this.doc,
        figures: this.figures,
        loader: this.loader,
      });
      character.setReducedMotion(this.reduced);
      const hatch = new Trapdoor(player.seat, place.x, place.z, place.heading, this.hatchKit);
      this.characters.set(player.seat, character);
      this.hatches.set(player.seat, hatch);
      this.seatsGroup.add(character.group, hatch.group);
    }
    this.buildFloor(seatPlaces(count));
    this.updateFraming();
    for (const character of this.characters.values()) void character.loadAvatar();
    this.lighting.snapOnNextPhase();
  }

  private disposeSeating(): void {
    for (const character of this.characters.values()) character.dispose();
    for (const hatch of this.hatches.values()) hatch.dispose();
    this.characters.clear();
    this.hatches.clear();
    this.figures?.dispose();
    this.hatchKit?.dispose();
    this.figures = null;
    this.hatchKit = null;
    this.room.clearTerminals();
    this.eliminationFocus = null;
    this.focusSeat = null;
    this.focusAfter = null;
    this.selfFocusUntil = 0;
    this.captionLine = null;
    this.hoverSeat = null;
    this.keyboardSeat = null;
  }

  private buildFloor(places: ReturnType<typeof seatPlaces>): void {
    if (this.floor !== null) {
      this.scene.remove(this.floor);
      this.floor.geometry.dispose();
    }
    const shape = new Shape();
    shape.moveTo(-ROOM_HALF_WIDTH, -ROOM_HALF_DEPTH);
    shape.lineTo(ROOM_HALF_WIDTH, -ROOM_HALF_DEPTH);
    shape.lineTo(ROOM_HALF_WIDTH, ROOM_HALF_DEPTH);
    shape.lineTo(-ROOM_HALF_WIDTH, ROOM_HALF_DEPTH);
    shape.closePath();
    for (const place of places) {
      const corners = hatchHoleCorners(place);
      const hole = new Shape();
      corners.forEach((corner, i) => (i === 0 ? hole.moveTo(corner.x, -corner.z) : hole.lineTo(corner.x, -corner.z)));
      hole.closePath();
      shape.holes.push(hole);
    }
    const floor = new Mesh(new ShapeGeometry(shape), this.room.surfaces.floor);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    floor.name = 'floor';
    this.floor = floor;
    this.scene.add(floor);
  }

  setPhase(phase: Phase, side: InfiltratorSide, litSeat: number | null): void {
    if (this.disposed) return;
    this.phase = phase;
    this.side = side;
    this.restingLitSeat = litSeat;
    this.lighting.setPhase(phase, side, this.now(), this.options.preferences().reducedMotion);
    this.refreshTerminals();
  }

  /** A screen is off in the blackout or when its owner is out, active for the turn holder, idle otherwise. */
  private refreshTerminals(): void {
    for (const player of this.players) {
      const state = this.phase === 'blackout' || !player.alive ? 'off' : player.seat === this.restingLitSeat ? 'active' : 'idle';
      this.room.setTerminal(player.seat, state);
    }
  }

  clear(): void {
    if (this.disposed) return;
    this.disposeSeating();
    this.dealKey = '';
    this.players = [];
    this.yourSeat = null;
    this.bubbleReactions = false;
    this.tableChallenge = { offer: null, grant: null };
    this.phase = 'lobby';
    this.restingLitSeat = null;
    this.voteTargetSeat = null;
    this.selectable.clear();
    this.pressed = null;
    this.setHover(null);
    this.room.stopReels();
    this.room.layout(0);
    this.lineKey = '[]';
    this.setLines([]);
    this.hideCaption();
    this.eyes.reset();
    this.framed = { count: 0, aspect: 0, goal: null };
    this.lighting.snapOnNextPhase();
    this.buildFloor([]);
    this.canvas.style.cursor = 'grab';
  }

  /** A lost connection cancels effects; the next snapshot establishes the current phase directly. */
  cancelEffects(): void {
    if (this.disposed) return;
    for (const character of this.characters.values()) {
      character.finishFall();
      character.stopSpeaking();
      character.setBadge('', 'default', 0, 0);
      character.setTyping(false);
    }
    for (const hatch of this.hatches.values()) hatch.finish();
    this.clearBubbles();
    this.room.stopReels();
    this.eliminationFocus = null;
    this.selfFocusUntil = 0;
    this.focusSeat = this.focusAfter = null;
    this.cancelPress();
    this.setHover(null);
    this.lighting.snapOnNextPhase();
  }

  // -------------------------------------------------------------------------
  // SceneView: characters
  // -------------------------------------------------------------------------

  setSelectable(seats: readonly number[] | null): void {
    this.selectable = new Set(seats ?? []);
    if (this.hoverSeat !== null && !this.selectable.has(this.hoverSeat)) this.setHover(null);
    if (this.keyboardSeat !== null && !this.selectable.has(this.keyboardSeat)) this.setKeyboardSeat(null);
    this.updateCursor();
  }

  private updateCursor(): void {
    this.canvas.style.cursor = this.hoverSeat !== null ? 'pointer' : this.selectable.size > 0 ? 'default' : 'grab';
  }

  clearRings(): void {
    for (const character of this.characters.values()) character.setRing(null);
  }

  setRing(seat: number, kind: RingKind): void {
    this.characters.get(seat)?.setRing(kind);
  }

  showBubble(seat: number, html: string, kind: BubbleKind): void {
    this.clearBubbles();
    const character = this.characters.get(seat);
    if (character === undefined) return;
    character.setBubble(html, kind);
    this.captionLine = { seat, html, kind };
    this.placeTableActions();
  }

  clearBubbles(): void {
    for (const character of this.characters.values()) character.setBubble(null, 'say');
    this.captionLine = null;
    this.captionKey = '';
    this.hideCaption();
  }

  setTyping(seat: number | null): void {
    for (const [s, character] of this.characters) character.setTyping(s === seat);
  }

  // -------------------------------------------------------------------------
  // SceneView: table mode (build/15 sections 2 and 4)
  // -------------------------------------------------------------------------

  setBubbleReactions(on: boolean): void {
    this.bubbleReactions = on;
    this.placeTableActions();
  }

  setTableChallenge(state: TableChallenge): void {
    this.tableChallenge = state;
    this.placeTableActions();
  }

  /** Puts the thumbs, the ✋ Challenge button and the Give the floor pop-ups on the right characters. */
  private placeTableActions(): void {
    const { offer, grant } = this.tableChallenge;
    for (const [seat, character] of this.characters) {
      const thumbs = this.bubbleReactions && character.bubbleShown && seat !== this.yourSeat;
      const challenge = offer !== null && offer.seat === seat ? { raised: offer.raised } : null;
      character.setBubbleActions(thumbs, challenge);
      character.setTypingActions(challenge);
      character.setGrantOffer(grant !== null && grant.seats.includes(seat) ? { chosen: grant.chosen === seat } : null);
    }
  }

  /** One delegated listener on the label layer: only these buttons take clicks there. */
  private onLabelClick(event: Event): void {
    const button = (event.target as Element | null)?.closest<HTMLButtonElement>('button[data-react], button[data-challenge], button[data-grant]');
    if (button === null || button === undefined || button.disabled) return;
    const data = button.dataset;
    if (data.challenge !== undefined) {
      this.options.onChallenge?.(data.challenge === 'up');
    } else if (data.grant !== undefined) {
      this.options.onGrant?.(data.grant === 'keep' ? null : Number(data.grant));
    } else if (data.react === 'thumbs_up' || data.react === 'thumbs_down') {
      // The latest choice replaces the earlier one, as on the server.
      for (const thumb of button.parentElement?.querySelectorAll('button[data-react]') ?? []) {
        thumb.setAttribute('aria-pressed', String(thumb === button));
      }
      this.options.onReact?.(data.react);
    }
  }

  setSpeaker(seat: number | null, talkMs = 7_000): void {
    const now = this.now();
    // Only the other characters are stopped: a repeat call for the same speaker extends the phrase
    // instead of restarting the mouth and gesture clock (the reference does the same).
    for (const [otherSeat, character] of this.characters) {
      if (otherSeat !== seat) character.stopSpeaking();
    }
    if (this.selfFocusUntil > 0) this.focusAfter = seat;
    else this.focusSeat = seat;
    if (seat !== null) {
      const speaker = this.characters.get(seat);
      if (talkMs > 0) speaker?.setSpeaking(talkMs, now);
      else speaker?.stopSpeaking();
    }
  }

  showReaction(seat: number, emoji: string, style: BadgeStyle, at: number): void {
    this.characters.get(seat)?.showReaction(emoji, style, at);
  }

  clearReactions(before = Infinity): void {
    for (const character of this.characters.values()) character.clearReaction(before);
  }

  showBadge(seat: number, text: string, ms: number, style: BadgeStyle = 'default'): void {
    this.characters.get(seat)?.setBadge(text, style, this.now(), ms);
  }

  setHands(seats: readonly number[]): void {
    const up = new Set(seats);
    for (const [seat, character] of this.characters) character.setHandRaised(up.has(seat));
  }

  /** Final vote lights: red spotlight on `target`, a plain light on each voter; null puts them all out. */
  setVoteLights(target: number | null, voters: Iterable<number>): void {
    this.voteTargetSeat = target;
    const lit = new Set(target === null ? [] : voters);
    const instant = this.options.preferences().reducedMotion;
    for (const [seat, character] of this.characters) character.setVoteLit(lit.has(seat), instant);
  }

  /** The accused the final vote is asking about, or null. */
  get voteTarget(): number | null {
    return this.voteTargetSeat;
  }

  setAccusationLines(lines: readonly AccusationLine[]): void {
    const key = JSON.stringify(lines);
    if (key === this.lineKey) return;
    this.lineKey = key;
    this.setLines(lines);
  }

  /** Accusations as arrows from the accuser to the accused; a pair who accuse each other get two side by side. */
  private setLines(lines: readonly AccusationLine[]): void {
    const placeOf = (seat: number): PlanPoint | undefined => {
      const place = this.characters.get(seat)?.place;
      return place === undefined ? undefined : { x: place.x, y: place.z };
    };
    const y = ACCUSATION_LINE_Y;
    const positions: number[] = [];
    const heads: number[] = [];
    for (const arrow of accusationArrows(lines, placeOf, ACCUSATION_ARROW)) {
      const [tip, left, right] = arrow.head;
      positions.push(arrow.from.x, y, arrow.from.y, arrow.to.x, y, arrow.to.y);
      // The head's outline too, so it still reads where the filled triangle is seen edge on.
      positions.push(left.x, y, left.y, tip.x, y, tip.y, right.x, y, right.y, tip.x, y, tip.y);
      heads.push(tip.x, y, tip.y, left.x, y, left.y, right.x, y, right.y);
    }
    this.accusationLines.geometry.dispose();
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
    this.accusationLines.geometry = geometry;
    this.accusationHeads.geometry.dispose();
    const headGeometry = new BufferGeometry();
    headGeometry.setAttribute('position', new Float32BufferAttribute(heads, 3));
    this.accusationHeads.geometry = headGeometry;
  }

  setRoleTags(tags: ReadonlyMap<number, string>): void {
    for (const [seat, character] of this.characters) character.setRevealedRole(tags.get(seat) ?? null);
  }

  runReels(ms: number): void {
    this.room.runReels(ms, this.now());
  }

  voiceForSeat(seat: number): 'male' | 'female' {
    return this.characters.get(seat)?.voice ?? 'male';
  }

  /** The screen box of a whole character, for the in-game guide. */
  screenRectOf(seat: number): Rect | null {
    const character = this.characters.get(seat);
    if (character === undefined || !character.isVisible) return null;
    const group = character.group;
    group.updateWorldMatrix(true, false);
    this.view.updateMatrixWorld(true);
    const box = this.canvas.getBoundingClientRect();
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    const point = new Vector3();
    for (const [x, y, z] of [
      [0.55, 0, 0],
      [-0.55, 0, 0],
      [0, 0, 0.45],
      [0, 0, -0.45],
      [0.55, 2.25, 0],
      [-0.55, 2.25, 0],
      [0, 2.25, 0.45],
      [0, 2.25, -0.45],
    ] as const) {
      point.set(x, y, z).applyMatrix4(group.matrixWorld);
      const eye = point.clone().applyMatrix4(this.view.matrixWorldInverse);
      if (eye.z >= 0) return null;
      point.project(this.view);
      const px = box.left + ((point.x + 1) / 2) * box.width;
      const py = box.top + ((1 - point.y) / 2) * box.height;
      left = Math.min(left, px);
      right = Math.max(right, px);
      top = Math.min(top, py);
      bottom = Math.max(bottom, py);
    }
    return { left, top, width: right - left, height: bottom - top };
  }

  // -------------------------------------------------------------------------
  // Focus, Find me
  // -------------------------------------------------------------------------

  /** Find me: the camera glides across the table from your seat and the spotlight rests on you. */
  focusSelf(ms = INTRO_DEFAULT_FOCUS_MS): boolean {
    if (this.disposed || this.yourSeat === null) return false;
    const self = this.characters.get(this.yourSeat);
    if (self === undefined || !self.isVisible) return false;
    const now = this.now();
    if (this.selfFocusUntil === 0) this.focusAfter = this.focusSeat;
    this.selfFocusUntil = now + ms;
    this.focusSeat = this.yourSeat;
    this.userCameraUntil = 0;
    if (this.options.preferences().reducedMotion) {
      const goal = findMeGoal(self.place);
      this.camera.position.copy(goal.position);
      this.controls.target.copy(goal.target);
      this.controls.update();
    }
    return true;
  }

  // -------------------------------------------------------------------------
  // Pointer and keyboard
  // -------------------------------------------------------------------------

  private pickAt(event: { clientX: number; clientY: number }): number | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    this.pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    this.view.updateMatrixWorld(true);
    this.raycaster.setFromCamera(this.pointer, this.view);
    const meshes: Mesh[] = [];
    for (const [seat, character] of this.characters) {
      if (character.out && !character.isFalling) continue;
      if (this.eyes.blend > 0 && seat === this.yourSeat && !this.selectable.has(seat)) continue;
      meshes.push(...character.pickables());
    }
    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    const seat = hit?.object.userData.seat;
    return typeof seat === 'number' ? seat : null;
  }

  private onPointerDown(event: PointerEvent): void {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    this.pressed = { x: event.clientX, y: event.clientY, lastX: event.clientX, lastY: event.clientY };
    this.dragging = false;
    if (this.eyes.blend > 0 && this.eyes.blend === 1) {
      try {
        this.canvas.setPointerCapture(event.pointerId);
      } catch {
        // Capture is only a convenience.
      }
    }
  }

  private onPointerMove(event: PointerEvent): void {
    const pressed = this.pressed;
    if (pressed !== null && this.eyes.blend === 1 && (event.buttons & 1) === 1) {
      const dx = event.clientX - pressed.x;
      const dy = event.clientY - pressed.y;
      if (this.dragging || Math.hypot(dx, dy) > CLICK_SLOP_PX) {
        this.dragging = true;
        this.eyes.drag(event.clientX - pressed.lastX, event.clientY - pressed.lastY);
        pressed.lastX = event.clientX;
        pressed.lastY = event.clientY;
        this.userCameraUntil = this.now() + USER_CAMERA_MS;
        this.setHover(null);
        return;
      }
    }
    if (event.buttons !== 0 && pressed !== null) return;
    const seat = this.pickAt(event);
    this.setHover(seat !== null && this.selectable.has(seat) ? seat : null);
  }

  private onPointerUp(event: PointerEvent): void {
    const pressed = this.pressed;
    this.pressed = null;
    const wasDrag = this.dragging;
    this.dragging = false;
    try {
      this.canvas.releasePointerCapture(event.pointerId);
    } catch {
      // Not captured.
    }
    if (pressed === null || wasDrag) return;
    if (Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > CLICK_SLOP_PX) return;
    const seat = this.pickAt(event);
    if (seat !== null && this.selectable.has(seat)) this.options.onPick(seat);
  }

  private cancelPress(): void {
    this.pressed = null;
    this.dragging = false;
  }

  private setHover(seat: number | null): void {
    if (seat === this.hoverSeat) return;
    const before = this.hoverSeat;
    this.hoverSeat = seat;
    if (before !== null) this.syncHighlight(before);
    if (seat !== null) this.syncHighlight(seat);
    this.updateCursor();
  }

  private setKeyboardSeat(seat: number | null): void {
    if (seat === this.keyboardSeat) return;
    const before = this.keyboardSeat;
    this.keyboardSeat = seat;
    if (before !== null) this.syncHighlight(before);
    if (seat !== null) {
      this.syncHighlight(seat);
      const character = this.characters.get(seat);
      this.status.textContent = character === undefined ? '' : `${character.codename}. Press Enter to choose.`;
    } else {
      this.status.textContent = '';
    }
  }

  private syncHighlight(seat: number): void {
    this.characters.get(seat)?.setHighlight(seat === this.hoverSeat || seat === this.keyboardSeat);
  }

  /** Arrow keys move between the players you can choose and Enter picks one; otherwise they orbit and zoom. */
  private onKeyDown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const seats = [...this.selectable].sort((a, b) => a - b);
    if (seats.length > 0) {
      if (event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
        const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
        const index = this.keyboardSeat === null ? (forward ? -1 : 0) : seats.indexOf(this.keyboardSeat);
        const next = seats[(index + (forward ? 1 : -1) + seats.length * 2) % seats.length] as number;
        this.setKeyboardSeat(next);
        event.preventDefault();
        return;
      }
      if ((event.key === 'Enter' || event.key === ' ') && this.keyboardSeat !== null) {
        this.options.onPick(this.keyboardSeat);
        event.preventDefault();
        return;
      }
      if (event.key === 'Escape') {
        this.setKeyboardSeat(null);
        return;
      }
    }
    if (this.eyes.blend > 0) {
      const step = 0.05;
      const turn: Record<string, [number, number]> = { ArrowLeft: [-step / 0.0032 / 10, 0], ArrowRight: [step / 0.0032 / 10, 0], ArrowUp: [0, -step / 0.0032 / 10], ArrowDown: [0, step / 0.0032 / 10] };
      const delta = turn[event.key];
      if (delta !== undefined) {
        this.eyes.drag(delta[0], delta[1]);
        this.userCameraUntil = this.now() + USER_CAMERA_MS;
        event.preventDefault();
      }
      return;
    }
    const offset = this.camera.position.clone().sub(this.controls.target);
    const spherical = { r: offset.length(), theta: Math.atan2(offset.x, offset.z), phi: Math.acos(Math.min(1, Math.max(-1, offset.y / offset.length()))) };
    let handled = true;
    switch (event.key) {
      case 'ArrowLeft':
        spherical.theta -= 0.12;
        break;
      case 'ArrowRight':
        spherical.theta += 0.12;
        break;
      case 'ArrowUp':
        spherical.phi = Math.max(0.2, spherical.phi - 0.08);
        break;
      case 'ArrowDown':
        spherical.phi = Math.min(MAX_POLAR_ANGLE, spherical.phi + 0.08);
        break;
      case '+':
      case '=':
        spherical.r = Math.max(this.controls.minDistance, spherical.r * 0.9);
        break;
      case '-':
      case '_':
        spherical.r = Math.min(this.controls.maxDistance, spherical.r / 0.9);
        break;
      case 'Home':
        this.userCameraUntil = 0;
        break;
      default:
        handled = false;
    }
    if (!handled) return;
    if (event.key !== 'Home') {
      this.camera.position.set(
        this.controls.target.x + spherical.r * Math.sin(spherical.phi) * Math.sin(spherical.theta),
        this.controls.target.y + spherical.r * Math.cos(spherical.phi),
        this.controls.target.z + spherical.r * Math.sin(spherical.phi) * Math.cos(spherical.theta),
      );
      this.controls.update();
      this.userCameraUntil = this.now() + USER_CAMERA_MS;
    }
    event.preventDefault();
  }

  // -------------------------------------------------------------------------
  // Frame
  // -------------------------------------------------------------------------

  private frame(): void {
    if (this.disposed || this.lost) return;
    const now = this.now();
    const dt = Math.min(MAX_FRAME_SECONDS, Math.max(0, (now - this.lastTime) / 1000));
    this.lastTime = now;
    const prefs = this.options.preferences();
    const reduced = prefs.reducedMotion;
    if (reduced !== this.reduced) {
      this.reduced = reduced;
      for (const character of this.characters.values()) character.setReducedMotion(reduced);
      this.controls.enableDamping = !reduced;
      if (reduced) {
        for (const hatch of this.hatches.values()) hatch.finish();
        this.eliminationFocus = null;
      }
    }
    for (const character of this.characters.values()) character.update(dt, now);
    for (const hatch of this.hatches.values()) hatch.update(now);
    if (this.eliminationFocus !== null && now > this.eliminationFocus.until) this.eliminationFocus = null;
    if (this.selfFocusUntil > 0 && now > this.selfFocusUntil) {
      this.selfFocusUntil = 0;
      this.focusSeat = this.focusAfter;
      this.focusAfter = null;
    }
    const focusSeat = this.eliminationFocus?.seat ?? this.focusSeat;
    const focusCharacter = focusSeat === null ? undefined : this.characters.get(focusSeat);
    const focus = focusCharacter !== undefined && (!focusCharacter.out || this.eliminationFocus !== null) ? focusCharacter : null;
    const restingCharacter = this.restingLitSeat === null ? undefined : this.characters.get(this.restingLitSeat);
    const resting = restingCharacter !== undefined && !restingCharacter.out ? restingCharacter : null;
    const lit = focus ?? resting;
    const spot = lit === null ? null : this.eliminationFocus !== null ? new Vector3(lit.place.x, 0.2, lit.place.z) : lit.chestWorld(new Vector3());
    // Red only ever falls on the accused; a spotlight moved elsewhere keeps its normal colour.
    this.lighting.setSpotTint(lit !== null && lit.seat === this.voteTargetSeat ? VOTE_TARGET_SPOT : null);
    this.lighting.update(dt, now, spot, reduced);

    this.autoCameraStep(dt, now, reduced);
    this.controls.update();
    this.updateView(dt, now, focus, reduced);
    this.room.update(dt, now, this.view.position, reduced);
    this.renderFrame(dt, prefs.crt);
    this.renderCaption();
    this.lastFrameMs = this.now() - now;
  }

  private renderFrame(dt: number, crtOn: boolean): void {
    if (crtOn && !this.crtFailed) {
      if (this.crt === null) {
        try {
          this.crt = this.deps.createCrt?.(this.renderer, this.scene, this.view) ?? new CrtPipeline(this.renderer as unknown as WebGLRenderer, this.scene, this.view);
          this.crt.setSize(this.width, this.height);
        } catch (error) {
          console.warn('The CRT effect is unavailable.', error);
          this.crt = null;
          this.crtFailed = true;
        }
      }
      if (this.crt !== null) {
        this.crt.render(dt);
        this.labelRenderer.render(this.scene, this.view);
        return;
      }
    }
    this.renderer.render(this.scene, this.view);
    this.labelRenderer.render(this.scene, this.view);
  }

  /** The automatic orbit camera: surveillance view, Find me, and the vote-out shot. */
  private autoCameraStep(dt: number, now: number, reduced: boolean): void {
    const findingSelf = this.selfFocusUntil > 0;
    const shot = this.eliminationFocus !== null && this.autoCamera;
    if (!((this.autoCamera || findingSelf) && !reduced && (now > this.userCameraUntil || shot))) return;
    let goal: CameraGoal | null = null;
    if (this.eliminationFocus !== null && this.autoCamera) {
      const place = this.characters.get(this.eliminationFocus.seat)?.place;
      if (place !== undefined) goal = voteOutGoal(place);
    } else if (findingSelf && this.focusSeat === this.yourSeat && this.yourSeat !== null) {
      const place = this.characters.get(this.yourSeat)?.place;
      if (place !== undefined) goal = findMeGoal(place);
    }
    if (goal === null) {
      if (!this.autoCamera) return;
      this.updateFraming();
      goal = this.framed.goal ?? {
        position: new Vector3(SURVEILLANCE_POSITION.x, SURVEILLANCE_POSITION.y, SURVEILLANCE_POSITION.z),
        target: new Vector3(SURVEILLANCE_TARGET.x, SURVEILLANCE_TARGET.y, SURVEILLANCE_TARGET.z),
        rate: 1.6,
      };
    }
    const k = Math.min(1, goal.rate * dt);
    this.camera.position.lerp(goal.position, k);
    this.controls.target.lerp(goal.target, k);
  }

  private updateView(dt: number, now: number, focus: Character | null, reduced: boolean): void {
    const self = this.yourSeat === null ? undefined : this.characters.get(this.yourSeat);
    const eliminating = this.eliminationFocus !== null && this.eliminationFocus.seat === this.yourSeat;
    const selfVisible = self !== undefined && self.isVisible;
    const inward = this.firstPersonOn && selfVisible && (!self.out || eliminating) && this.selfFocusUntil === 0;
    this.eyes.glide(inward, dt, reduced || !selfVisible);
    this.controls.enabled = !inward && this.eyes.blend === 0;
    const t = this.eyes.progress;
    this.view.position.copy(this.camera.position);
    this.view.quaternion.copy(this.camera.quaternion);
    let inside = false;
    if (self !== undefined && selfVisible && t > 0) {
      const eye = self.eyeWorld(new Vector3());
      const facing = self.place.heading;
      this.aimHead(self, eye, facing, dt, now, focus, eliminating && self.isDropping(now), reduced);
      const direction = this.eyes.direction(facing);
      const look = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(new Vector3(), new Vector3(direction.x, direction.y, direction.z), new Vector3(0, 1, 0)));
      this.view.position.lerpVectors(this.camera.position, eye, t);
      this.view.quaternion.slerpQuaternions(this.camera.quaternion, look, t);
      inside = this.view.position.distanceTo(eye) < HEAD_CLEARANCE;
    }
    for (const [seat, character] of this.characters) character.setEyesInside(inside && seat === this.yourSeat);
    const fov = this.camera.fov + (eyeFov(this.view.aspect) - this.camera.fov) * t;
    if (Math.abs(this.view.fov - fov) > 1e-4) {
      this.view.fov = fov;
      this.view.updateProjectionMatrix();
    }
    this.view.updateMatrixWorld(true);
  }

  /** The first-person version of the automatic camera: where your head turns by itself. */
  private aimHead(self: Character, eye: Vector3, facing: number, dt: number, now: number, focus: Character | null, falling: boolean, reduced: boolean): void {
    if (falling) {
      this.eyes.turn(0, FALL_PITCH, dt);
      return;
    }
    const shot = this.eliminationFocus !== null;
    if (!this.autoCamera || reduced || (now <= this.userCameraUntil && !shot)) return;
    let target: { x: number; y: number; z: number } = TABLE_GAZE;
    if (shot && this.eliminationFocus !== null && this.eliminationFocus.seat !== this.yourSeat) {
      const place = this.characters.get(this.eliminationFocus.seat)?.place;
      if (place !== undefined) target = { x: place.x, y: 0.2, z: place.z };
    } else if (focus !== null && focus !== self) {
      target = { x: focus.place.x, y: SPEAKER_GAZE_Y, z: focus.place.z };
    }
    this.eyes.turnTo(eye, target, facing, dt);
  }

  private renderCaption(): void {
    const line = this.captionLine;
    const speaker = line === null ? undefined : this.characters.get(line.seat);
    let show = false;
    if (line !== null && speaker !== undefined && this.eyes.blend === 1 && !speaker.out) {
      if (line.seat === this.yourSeat) show = true;
      else {
        const anchor = speaker.bubbleAnchorWorld(new Vector3()).project(this.view);
        show = !(anchor.z < 1 && Math.abs(anchor.x) < 0.85 && anchor.y > -1 && anchor.y < 0.7);
      }
    }
    if (!show || line === null) {
      this.hideCaption();
      return;
    }
    const key = `${line.seat}|${line.kind}|${line.html}`;
    if (key !== this.captionKey) {
      this.captionKey = key;
      this.caption.className = `caption ${line.kind}`;
      this.caption.replaceChildren();
      const name = this.doc.createElement('b');
      name.textContent = line.seat === this.yourSeat ? 'You' : (speaker?.codename ?? '');
      const text = this.doc.createElement('span');
      text.innerHTML = line.html;
      this.caption.append(name, text);
    }
    this.caption.hidden = false;
  }

  private hideCaption(): void {
    this.caption.hidden = true;
    this.captionKey = '';
  }

  // -------------------------------------------------------------------------
  // Failure, diagnostics, teardown
  // -------------------------------------------------------------------------

  private onContextLost(): void {
    if (this.lost || this.disposed) return;
    this.lost = true;
    this.renderer.setAnimationLoop(null);
    this.options.onFailure?.();
  }

  /** Counts for tests and browser checks. Nothing here is secret: it is the scene's own bookkeeping. */
  diagnostics(): SceneDiagnostics {
    return {
      characters: this.characters.size,
      hatches: this.hatches.size,
      avatars: [...this.characters.values()].filter((c) => c.hasAvatar).length,
      terminals: this.room.terminals.size,
      labels: this.labelRenderer.domElement.childElementCount,
      meshes: this.scene.children.length,
      pixelRatio: Math.min(this.win.devicePixelRatio || 1, 2),
      canvas: { width: this.canvas.width, height: this.canvas.height },
      crt: this.crt === null ? null : this.crt.targetSize,
      calls: this.renderer.info?.render.calls ?? 0,
      triangles: this.renderer.info?.render.triangles ?? 0,
      geometries: this.renderer.info?.memory.geometries ?? 0,
      textures: this.renderer.info?.memory.textures ?? 0,
      listeners: this.listeners.length,
      lightCount: this.activeLights(),
      phase: this.phase,
      framed: this.framed.goal === null ? 1 : this.framed.goal.position.distanceTo(this.framed.goal.target),
      eyesBlend: this.eyes.blend,
      eliminationShot: this.eliminationFocus?.seat ?? null,
      findingSelf: this.selfFocusUntil > 0,
      photosLoaded: this.room.surfaces.photosLoaded,
      frameMs: this.lastFrameMs,
      cameraPosition: this.view.position.toArray(),
      background: (this.scene.background as Color | null)?.getHex() ?? 0,
    };
  }

  /** Lights that currently shine: every ancestor is visible, so a cut-away wall never extinguishes one. */
  activeLights(): number {
    let count = 0;
    this.scene.traverseVisible((object) => {
      if ((object as { isLight?: boolean }).isLight === true) count += 1;
    });
    return count;
  }

  /** Test seams. */
  get lightingRig(): PhaseLighting {
    return this.lighting;
  }

  get bunker(): BunkerRoom {
    return this.room;
  }

  get orbitControls(): OrbitControls {
    return this.controls;
  }

  /** Runs one frame by hand (tests and the browser harness). */
  step(): void {
    this.frame();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    for (const [target, type, listener, options] of this.listeners) target.removeEventListener(type, listener, options);
    this.listeners.length = 0;
    for (const cleanup of this.cleanups) cleanup();
    this.cleanups.length = 0;
    this.observer?.disconnect();
    this.observer = null;
    this.controls.dispose();
    this.disposeSeating();
    this.crt?.dispose();
    this.crt = null;
    this.room.dispose();
    this.lighting.dispose();
    if (this.floor !== null) {
      this.scene.remove(this.floor);
      this.floor.geometry.dispose();
      this.floor = null;
    }
    this.accusationLines.geometry.dispose();
    this.accusationMaterial.dispose();
    this.accusationHeads.geometry.dispose();
    this.accusationHeadMaterial.dispose();
    this.loader.dispose();
    this.labelRenderer.domElement.remove();
    this.caption.remove();
    this.status.remove();
    this.renderer.dispose();
    this.renderer.forceContextLoss?.();
    this.canvas.remove();
  }
}

export interface SceneDiagnostics {
  characters: number;
  hatches: number;
  avatars: number;
  terminals: number;
  labels: number;
  meshes: number;
  pixelRatio: number;
  canvas: { width: number; height: number };
  crt: { width: number; height: number } | null;
  calls: number;
  triangles: number;
  geometries: number;
  textures: number;
  listeners: number;
  lightCount: number;
  phase: Phase;
  framed: number;
  eyesBlend: number;
  eliminationShot: number | null;
  findingSelf: boolean;
  photosLoaded: boolean;
  frameMs: number;
  cameraPosition: number[];
  background: number;
}
