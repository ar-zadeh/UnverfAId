// One seat's character (build/08 section 6): a procedural figure built at once, replaced by the
// detailed avatar when its GLB has loaded, plus five DOM overlays, a floor ring, and the "this is you"
// marker. Picking, labels, rings, and eliminations work the same with either body. Appearance never
// depends on kind, team, or hidden role: the avatar comes from the seat and codename, the colour marker
// from the server's look, and everything else from public state.

import {
  AdditiveBlending,
  Box3,
  CapsuleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  RingGeometry,
  SphereGeometry,
  type SkinnedMesh,
  BoxGeometry,
  Vector3,
  type BufferGeometry,
} from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { escapeHtml } from '../dom.js';
import { DEFAULT_AVATAR_HEIGHT, MAX_AVATAR_HEIGHT, MIN_AVATAR_HEIGHT, avatarUrl, type AvatarSpec, type Voice } from './avatars.js';
import { AvatarRig } from './avatarRig.js';
import type { AvatarLoader } from './characterAssets.js';
import {
  createFallPose,
  createPleadArms,
  fallLimbDirections,
  fallVariantForSeat,
  sampleFallPose,
  type FallPose,
  type FallVariant,
} from './fallAnimation.js';
import type { SeatPlace } from './layout.js';
import { createTalkingPose, hashRandom, sampleTalkingPose, type TalkingPose } from './talkingAnimation.js';
import { CHARACTER_GONE_MS, DROP_DELAY_MS } from './timeline.js';
import type { BadgeStyle, BubbleKind, RingKind } from './types.js';

export const HEAD_Y = 1.47;
export const BUBBLE_Y = 2.55;
export const TAG_Y = 2.05;
export const HAND_RAISE_SECONDS = 0.35;
export const RING_COLORS: Readonly<Record<RingKind | 'hover', number>> = {
  vote: 0xff4d4d,
  accuse: 0xffa62b,
  suspect: 0xffffff,
  protect: 0x4dff88,
  examine: 0x4da6ff,
  speaker: 0xffd166,
  ally: 0xff5aa5,
  hover: 0xffffff,
};

const IDLE_RIGHT = new Vector3(-0.25, -1, 0.15).normalize();
const IDLE_LEFT = new Vector3(0.25, -1, 0.15).normalize();
const RAISED_RIGHT = new Vector3(-0.28, 1, 0.12).normalize();
const THUMB_LEFT = new Vector3(0.1, 0.25, 1).normalize();
const FORWARD = new Vector3(0, 0, 1);

/** Geometry shared by every fallback figure of a game. The scene owns and disposes it. */
export class FigureKit {
  readonly leg = new CylinderGeometry(0.1, 0.12, 0.5, 10).rotateX(Math.PI / 2).translate(0, 0, 0.25);
  readonly body = new CapsuleGeometry(0.32, 0.55, 4, 14);
  readonly head = new SphereGeometry(0.28, 22, 16);
  readonly eye = new SphereGeometry(0.045, 10, 8);
  readonly arm = new CylinderGeometry(0.07, 0.06, 0.58, 10).rotateX(Math.PI / 2).translate(0, 0, 0.29);
  readonly hand = new SphereGeometry(0.08, 12, 10);
  readonly thumb = new CapsuleGeometry(0.027, 0.09, 4, 8);
  readonly arrowCone = new ConeGeometry(0.16, 0.36, 4).rotateX(Math.PI);
  readonly arrowShaft = new BoxGeometry(0.12, 0.22, 0.12);
  readonly halo = new RingGeometry(0.75, 1, 48).rotateX(-Math.PI / 2);
  readonly ring = new RingGeometry(0.55, 0.7, 40).rotateX(-Math.PI / 2);

  dispose(): void {
    for (const g of [this.leg, this.body, this.head, this.eye, this.arm, this.hand, this.thumb, this.arrowCone, this.arrowShaft, this.halo, this.ring]) g.dispose();
  }
}

export interface CharacterOptions {
  seat: number;
  codename: string;
  look: { color: string; skin: string };
  place: SeatPlace;
  avatar: AvatarSpec;
  baseUrl: string;
  doc: Document;
  figures: FigureKit;
  loader: AvatarLoader;
}

interface Tracked {
  material: MeshStandardMaterial;
  color: Color;
  opacity: number;
  transparent: boolean;
  alphaTest: number;
}

function clamp01(x: number): number {
  return Math.min(1, Math.max(0, x));
}

function smooth(x: number): number {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
}

function damp(value: number, goal: number, rate: number, dt: number): number {
  return goal + (value - goal) * Math.exp(-rate * dt);
}

/** The plain light on a player voting the accused out (build/08 section 14.2). */
export const VOTE_LIGHT_COLOR = 0xfff0dc;
const VOTE_BEAM_OPACITY = 0.11;
const VOTE_POOL_OPACITY = 0.45;
const VOTE_GLOW = 0.22;
const HIGHLIGHT_GLOW = 0.35;

/** A drawn light, not a real one: additive, so its black vertices vanish and it costs no shading. */
function voteLightMaterial(): MeshBasicMaterial {
  return new MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0,
    blending: AdditiveBlending,
    depthWrite: false,
    side: DoubleSide,
    fog: false,
    toneMapped: false,
  });
}

/** Writes `color × weight(vertex)` into a geometry's colour attribute. */
function paint(geometry: BufferGeometry, weight: (x: number, y: number, z: number) => number): void {
  const position = geometry.getAttribute('position');
  const light = new Color(VOTE_LIGHT_COLOR);
  const colors: number[] = [];
  for (let i = 0; i < position.count; i += 1) {
    const w = weight(position.getX(i), position.getY(i), position.getZ(i));
    colors.push(light.r * w, light.g * w, light.b * w);
  }
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
}

const REACT_BUTTONS =
  '<button type="button" data-react="thumbs_up" aria-pressed="false"><span aria-hidden="true">👍</span> Thumbs up</button>' +
  '<button type="button" data-react="thumbs_down" aria-pressed="false"><span aria-hidden="true">👎</span> Thumbs down</button>';
const CHALLENGE_BUTTON =
  '<button type="button" class="bubble-challenge" data-challenge="up" aria-pressed="false" hidden><span aria-hidden="true">✋</span> Challenge</button>';

/** The ✋ Challenge button's states (build/15 section 2.3). `null` hides it. */
export function setChallengeButton(button: HTMLButtonElement, challenge: { raised: boolean } | null): void {
  button.hidden = challenge === null;
  if (challenge === null) return;
  const raised = challenge.raised;
  button.dataset.challenge = raised ? 'down' : 'up';
  button.setAttribute('aria-pressed', String(raised));
  button.title = raised ? 'Lower your hand' : 'Raise your hand to answer this message out of turn (C)';
  button.innerHTML = raised ? '<span aria-hidden="true">✋</span> Hand up ✓' : '<span aria-hidden="true">✋</span> Challenge';
}

function overlay(doc: Document, className: string): CSS2DObject {
  const element = doc.createElement('div');
  element.className = className;
  const object = new CSS2DObject(element);
  object.visible = false;
  return object;
}

export class Character {
  readonly group = new Group();
  readonly seat: number;
  readonly codename: string;
  readonly voice: Voice;
  readonly place: SeatPlace;
  readonly fallVariant: FallVariant;
  /** Per-character decorative offset so nobody breathes or talks in lockstep. */
  readonly phase: number;

  private readonly doc: Document;
  private readonly look: { color: string; skin: string };
  private readonly tag: CSS2DObject;
  private readonly bubble: CSS2DObject;
  private readonly typingBubble: CSS2DObject;
  private readonly badge: CSS2DObject;
  // Table mode (build/15 section 2.1): the message text, the strip of buttons under it, the strip on the
  // typing bubble, and the Give the floor pop-up.
  private readonly bubbleText: HTMLElement;
  private readonly bubbleActions: HTMLElement;
  private readonly typingActions: HTMLElement;
  private readonly grantPop: CSS2DObject;
  private grantOffer: { chosen: boolean } | null = null;
  private readonly marker = new Group();
  private readonly markerMaterial = new MeshStandardMaterial({ color: 0xffd166, emissive: 0xffb300, emissiveIntensity: 1.2, roughness: 0.4 });
  private readonly haloMaterial = new MeshBasicMaterial({ color: 0xffd166, side: DoubleSide, transparent: true, opacity: 0.55, depthWrite: false });
  private readonly ringMaterial = new MeshBasicMaterial({ color: 0xffffff, side: DoubleSide, transparent: true, opacity: 0.9 });
  private readonly haloMesh: Mesh;
  private readonly ringMesh: Mesh;
  private readonly figure = new Group();
  private readonly bodyMesh: Mesh;
  private readonly headMesh: Mesh;
  private readonly armRight = new Group();
  private readonly armLeft = new Group();
  private readonly legRight = new Group();
  private readonly legLeft = new Group();
  private readonly thumbMesh: Mesh;
  private readonly eyeMeshes: Mesh[] = [];
  private readonly figureMaterials: MeshStandardMaterial[] = [];
  private readonly figureMeshes: Mesh[] = [];
  private readonly voteLight = new Group();
  private readonly voteBeam: Mesh<ConeGeometry, MeshBasicMaterial>;
  private readonly votePool: Mesh<RingGeometry, MeshBasicMaterial>;
  private readonly tracked: Tracked[] = [];
  private readonly ownedMaterials: Material[] = [];
  private model: Group | null = null;
  private rig: AvatarRig | null = null;
  private modelMeshes: Mesh[] = [];
  private baseScaleY = 1;
  private eyeLocal = new Vector3(0, HEAD_Y + 0.05, 0.28);
  private eyeInHead: Vector3 | null = null;
  private readonly options: CharacterOptions;
  private loadStarted = false;
  private disposed = false;

  // State.
  out = false;
  private falling = false;
  private fallen = false;
  private fallAt = 0;
  private fallStartApplied = false;
  private selfMarked = false;
  private eyesInside = false;
  private highlighted = false;
  private ringKind: RingKind | null = null;
  private hasBubble = false;
  private typing = false;
  private badgeText = '';
  private badgeKind: BadgeStyle = 'default';
  private badgeUntil = 0;
  private roleLabel: string | null = null;
  private speakingUntil = 0;
  private speakingStarted = 0;
  private speakingBlend = 0;
  private speakingActive = false;
  private handGoal = 0;
  private handLift = 0;
  private voteLit = false;
  private voteLevel = 0;
  private reaction: 'up' | 'down' | null = null;
  private reactionAt = 0;
  private reactionGoal = 0;
  private reactionLift = 0;
  private reactionDirection = 1;
  private reducedMotion = false;
  private poseDirty = true;
  private ghost = false;
  private time = 0;
  private readonly talkPose: TalkingPose = createTalkingPose();
  private readonly fallPose: FallPose = createFallPose();
  private readonly fallArms = createPleadArms();
  private readonly scratch = new Vector3();
  private readonly scratchQuat = new Quaternion();

  constructor(options: CharacterOptions) {
    this.seat = options.seat;
    this.codename = options.codename;
    this.look = options.look;
    this.place = options.place;
    this.doc = options.doc;
    this.voice = options.avatar.voice;
    this.fallVariant = fallVariantForSeat(options.seat);
    this.phase = hashRandom(options.seat + 17, 3) * 100;
    const g = this.group;
    g.rotation.order = 'YXZ';
    g.position.set(options.place.x, 0, options.place.z);
    g.rotation.y = options.place.heading;
    g.name = `character-${options.seat}`;

    const fig = options.figures;
    const body = new Color(options.look.color);
    const legColor = body.clone().multiplyScalar(0.5);
    const skin = new Color(options.look.skin);
    const material = (color: Color): MeshStandardMaterial => {
      const m = new MeshStandardMaterial({ color, roughness: 0.8, metalness: 0.05 });
      this.figureMaterials.push(m);
      this.ownedMaterials.push(m);
      this.track(m);
      return m;
    };
    const bodyMaterial = material(body);
    const legMaterial = material(legColor);
    const skinMaterial = material(skin);
    const eyeMaterial = new MeshStandardMaterial({ color: 0x1b1b22, roughness: 0.6 });
    this.ownedMaterials.push(eyeMaterial);
    const mesh = (geometry: BufferGeometry, m: Material, pickable: boolean): Mesh => {
      const result = new Mesh(geometry, m);
      result.castShadow = true;
      result.receiveShadow = true;
      result.userData.seat = this.seat;
      if (pickable) this.figureMeshes.push(result);
      return result;
    };
    for (const side of [-1, 1]) {
      const pivot = side === -1 ? this.legRight : this.legLeft;
      pivot.position.set(side * 0.14, 0.5, 0);
      pivot.quaternion.setFromUnitVectors(FORWARD, new Vector3(0, -1, 0));
      pivot.add(mesh(fig.leg, legMaterial, true));
      this.figure.add(pivot);
    }
    this.bodyMesh = mesh(fig.body, bodyMaterial, true);
    this.bodyMesh.position.y = 0.88;
    this.headMesh = mesh(fig.head, skinMaterial, true);
    this.headMesh.position.y = HEAD_Y;
    for (const side of [-1, 1]) {
      const eye = mesh(fig.eye, eyeMaterial, false);
      eye.position.set(side * 0.1, 0.05, 0.24);
      this.headMesh.add(eye);
      this.eyeMeshes.push(eye);
    }
    // The character's right arm is on local -x and votes; the left arm is on +x and gives thumbs.
    for (const side of [-1, 1]) {
      const pivot = side === -1 ? this.armRight : this.armLeft;
      pivot.position.set(side * 0.4, 1.18, 0);
      pivot.add(mesh(fig.arm, bodyMaterial, true));
      const hand = mesh(fig.hand, skinMaterial, false);
      hand.position.z = 0.6;
      pivot.add(hand);
      pivot.quaternion.setFromUnitVectors(FORWARD, side === -1 ? IDLE_RIGHT : IDLE_LEFT);
      this.figure.add(pivot);
    }
    this.thumbMesh = mesh(fig.thumb, skinMaterial, false);
    this.thumbMesh.visible = false;
    this.armLeft.add(this.thumbMesh);
    this.figure.add(this.bodyMesh, this.headMesh);
    g.add(this.figure);

    this.ringMesh = new Mesh(fig.ring, this.ringMaterial);
    this.ringMesh.position.y = 0.02;
    this.ringMesh.visible = false;
    g.add(this.ringMesh);

    this.haloMesh = new Mesh(fig.halo, this.haloMaterial);
    this.haloMesh.position.y = 0.015;
    const arrow = new Mesh(fig.arrowCone, this.markerMaterial);
    arrow.position.y = 0.18;
    const shaft = new Mesh(fig.arrowShaft, this.markerMaterial);
    shaft.position.y = 0.47;
    this.marker.add(arrow, shaft);
    this.marker.position.y = 2.35;
    this.marker.visible = false;
    this.haloMesh.visible = false;
    g.add(this.marker, this.haloMesh);

    // The final-vote light (build/08 section 14.2): a beam from above and a pool on the floor, hidden
    // until this player votes the accused out. Neither is pickable nor a tracked material.
    const beamGeometry = new ConeGeometry(0.85, 4.2, 32, 8, true);
    paint(beamGeometry, (_x, y) => Math.pow(clamp01((2.1 - y) / 4.2), 1.6));
    this.voteBeam = new Mesh(beamGeometry, voteLightMaterial());
    this.voteBeam.position.y = 2.1;
    const poolGeometry = new RingGeometry(0.0001, 1, 48, 8);
    paint(poolGeometry, (x, y) => Math.pow(clamp01(1 - Math.hypot(x, y)), 1.3));
    poolGeometry.rotateX(-Math.PI / 2);
    this.votePool = new Mesh(poolGeometry, voteLightMaterial());
    this.votePool.position.y = 0.012;
    for (const part of [this.voteBeam, this.votePool]) {
      part.castShadow = false;
      part.receiveShadow = false;
    }
    this.voteLight.add(this.voteBeam, this.votePool);
    this.voteLight.name = 'vote-light';
    this.voteLight.visible = false;
    g.add(this.voteLight);

    this.tag = overlay(this.doc, 'tag');
    this.tag.position.set(0, TAG_Y, 0);
    this.tag.center.set(0.5, 0.5);
    this.bubble = overlay(this.doc, 'bubble say');
    this.bubble.position.set(0, BUBBLE_Y, 0);
    this.bubble.center.set(0.5, 1);
    this.typingBubble = overlay(this.doc, 'bubble typing');
    this.typingBubble.position.set(0, BUBBLE_Y, 0);
    this.typingBubble.center.set(0.5, 1);
    this.typingBubble.element.innerHTML =
      `<span class="typing-dots"><i></i><i></i><i></i></span><div class="bubble-actions" hidden>${CHALLENGE_BUTTON}</div>`;
    this.typingActions = this.typingBubble.element.querySelector('.bubble-actions') as HTMLElement;
    this.bubble.element.innerHTML = `<div class="bubble-text"></div><div class="bubble-actions" hidden>${REACT_BUTTONS}${CHALLENGE_BUTTON}</div>`;
    this.bubbleText = this.bubble.element.querySelector('.bubble-text') as HTMLElement;
    this.bubbleActions = this.bubble.element.querySelector('.bubble-actions') as HTMLElement;
    this.grantPop = overlay(this.doc, 'grant-pop');
    this.grantPop.position.set(0, BUBBLE_Y, 0);
    this.grantPop.center.set(0.5, 1);
    this.grantPop.element.hidden = true;
    this.badge = overlay(this.doc, 'badge');
    this.badge.position.set(0.55, 1.75, 0);
    this.badge.center.set(0.5, 0.5);
    g.add(this.tag, this.bubble, this.typingBubble, this.grantPop, this.badge);
    this.tag.element.setAttribute('data-seat', String(this.seat));
    this.renderLabel();
    this.refreshOverlays();
    this.applyMaterialState();

    this.options = options;
  }

  // -------------------------------------------------------------------------
  // Loading
  // -------------------------------------------------------------------------

  /** Starts loading the detailed avatar once. A failure keeps the fallback figure. */
  loadAvatar(): Promise<void> {
    if (this.loadStarted || this.disposed) return Promise.resolve();
    this.loadStarted = true;
    const url = avatarUrl(this.options.avatar, this.options.baseUrl);
    return this.options.loader.load(url).then(
      (source) => {
        if (this.disposed) return;
        try {
          this.attachAvatar(source);
        } catch (error) {
          console.warn('Could not load the detailed character model.', error);
        }
      },
      (error: unknown) => {
        if (!this.disposed) console.warn('Could not load the detailed character model.', error);
      },
    );
  }

  /** Dresses the character with a clone of a parsed avatar, fitted to its authored height and standing on the floor. */
  attachAvatar(source: Group): void {
    if (this.disposed || this.model !== null) return;
    const model = cloneSkinned(source) as Group;
    model.name = 'unverifAId character';
    const eyes: Mesh[] = [];
    const meshes: Mesh[] = [];
    const copies = new Map<Material, Material>();
    model.traverse((object) => {
      if (!(object as Mesh).isMesh) return;
      const mesh = object as Mesh;
      meshes.push(mesh);
      if (/eyes/i.test(mesh.name)) eyes.push(mesh);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.seat = this.seat;
      mesh.userData.sharedAvatarGeometry = true;
      mesh.frustumCulled = false;
      const replace = (material: Material): Material => {
        let copy = copies.get(material);
        if (copy === undefined) {
          copy = material.clone();
          copies.set(material, copy);
          this.ownedMaterials.push(copy);
          const cutoff = (material.userData as { blendCutoff?: unknown }).blendCutoff;
          if ((copy as MeshStandardMaterial).isMeshStandardMaterial === true) {
            const standard = copy as MeshStandardMaterial;
            if (typeof cutoff === 'number') standard.alphaTest = clamp01(cutoff);
            this.track(standard);
          }
        }
        return copy;
      };
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(replace) : replace(mesh.material);
    });
    const rig = new AvatarRig(model, model);
    rig.poseRelaxed();
    model.updateMatrixWorld(true);
    const extras = (source.userData ?? {}) as { characterHeight?: unknown };
    const authored = typeof extras.characterHeight === 'number' ? extras.characterHeight : DEFAULT_AVATAR_HEIGHT;
    const target = Math.min(MAX_AVATAR_HEIGHT, Math.max(MIN_AVATAR_HEIGHT, authored));
    let box = new Box3().setFromObject(model, true);
    const height = box.max.y - box.min.y;
    if (!(height > 0.1)) throw new Error('The avatar has no measurable height.');
    model.scale.setScalar(target / height);
    model.updateMatrixWorld(true);
    box = new Box3().setFromObject(model, true);
    model.position.set(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
    model.updateMatrixWorld(true);
    // The eye point: the centre of the eye meshes' bounds, at their front.
    if (eyes.length > 0) {
      const eyeBox = new Box3();
      for (const eye of eyes) eyeBox.expandByObject(eye, true);
      this.eyeLocal = new Vector3((eyeBox.min.x + eyeBox.max.x) / 2, (eyeBox.min.y + eyeBox.max.y) / 2, eyeBox.max.z);
    } else {
      this.eyeLocal = new Vector3(0, target - 0.12, 0.1);
    }
    this.baseScaleY = model.scale.y;
    this.group.add(model);
    rig.setRoot(this.group);
    this.group.updateMatrixWorld(true);
    rig.prepare();
    const head = rig.bone('Head');
    if (head !== null) {
      const headPos = new Vector3();
      const headQuat = new Quaternion();
      head.getWorldPosition(headPos);
      head.getWorldQuaternion(headQuat);
      const worldEye = this.group.localToWorld(this.eyeLocal.clone());
      const scale = new Vector3();
      head.parent?.getWorldScale(scale);
      this.eyeInHead = worldEye.sub(headPos).applyQuaternion(headQuat.invert()).divide(scale.x > 0 ? new Vector3(scale.x, scale.x, scale.x) : new Vector3(1, 1, 1));
    }
    this.model = model;
    this.rig = rig;
    this.modelMeshes = meshes;
    this.figure.visible = false;
    this.poseDirty = true;
    if (this.eyesInside) rig.hideHead(true);
    this.applyMaterialState();
  }

  get hasAvatar(): boolean {
    return this.model !== null;
  }

  private track(material: MeshStandardMaterial): void {
    this.tracked.push({
      material,
      color: material.color.clone(),
      opacity: material.opacity,
      transparent: material.transparent,
      alphaTest: material.alphaTest,
    });
  }

  // -------------------------------------------------------------------------
  // State
  // -------------------------------------------------------------------------

  setReducedMotion(reduced: boolean): void {
    if (reduced === this.reducedMotion) return;
    this.reducedMotion = reduced;
    if (reduced) {
      this.finishFall();
      this.handLift = this.handGoal;
      this.reactionLift = this.reactionGoal;
      this.speakingBlend = 0;
      this.group.position.y = this.ghost ? 0.25 : this.group.position.y;
      this.poseDirty = true;
    }
  }

  get isOut(): boolean {
    return this.out;
  }

  get isFalling(): boolean {
    return this.falling;
  }

  get isFallen(): boolean {
    return this.fallen;
  }

  get isVisible(): boolean {
    return this.group.visible && !this.fallen;
  }

  get hasHandUp(): boolean {
    return this.handGoal > 0;
  }

  get hasReaction(): boolean {
    return this.reaction !== null;
  }

  get currentRing(): RingKind | null {
    return this.ringKind;
  }

  get isSpeaking(): boolean {
    return this.speakingActive;
  }

  get bubbleShown(): boolean {
    return this.hasBubble;
  }

  get typingShown(): boolean {
    return this.typing;
  }

  get tagElement(): HTMLElement {
    return this.tag.element;
  }

  get bubbleElement(): HTMLElement {
    return this.bubble.element;
  }

  get badgeElement(): HTMLElement {
    return this.badge.element;
  }

  get isMarkedSelf(): boolean {
    return this.selfMarked;
  }

  get fallStart(): number {
    return this.fallAt;
  }

  /** True from support loss (2800 ms) while the character is still visible. */
  isDropping(now: number): boolean {
    return this.falling && !this.fallen && now - this.fallAt >= DROP_DELAY_MS;
  }

  setDead(out: boolean): void {
    if (out === this.out) {
      return;
    }
    this.out = out;
    if (out) {
      this.selfMarkRefresh();
      this.resetTalking();
      this.handGoal = this.handLift = 0;
      this.setRing(null);
      this.setBubble(null, 'say');
      this.setGrantOffer(null);
      this.setBadge('', 'default', 0, 0);
      this.setTyping(false);
      this.reaction = null;
      this.reactionGoal = this.reactionLift = 0;
      this.thumbMesh.visible = false;
      this.ghost = !this.falling && !this.fallen;
    } else {
      this.falling = false;
      this.fallen = false;
      this.fallStartApplied = false;
      this.ghost = false;
      this.group.visible = true;
      this.group.position.set(this.place.x, 0, this.place.z);
      this.group.rotation.set(0, this.place.heading, 0);
      this.group.scale.setScalar(1);
      this.model?.scale.setScalar(this.baseScaleY);
      this.rig?.resetTalking();
      this.poseDirty = true;
    }
    this.renderLabel();
    this.refreshOverlays();
    this.applyMaterialState();
  }

  private selfMarkRefresh(): void {
    this.marker.visible = this.selfMarked && !this.out && !this.eyesInside;
    this.haloMesh.visible = this.marker.visible;
  }

  markSelf(on: boolean): void {
    this.selfMarked = on;
    this.selfMarkRefresh();
    this.renderLabel();
  }

  setRevealedRole(label: string | null): void {
    if (label === this.roleLabel) return;
    this.roleLabel = label;
    this.renderLabel();
  }

  private renderLabel(): void {
    const element = this.tag.element;
    element.className = `tag${this.selfMarked ? ' me' : ''}${this.out ? ' dead' : ''}${this.typing && !this.out ? ' typing' : ''}`;
    element.replaceChildren();
    const swatch = this.doc.createElement('span');
    swatch.className = 'swatch';
    swatch.style.background = this.look.color;
    swatch.setAttribute('aria-label', 'Character colour marker');
    element.append(swatch, ' ');
    if (this.selfMarked) {
      const you = this.doc.createElement('b');
      you.className = 'you';
      you.textContent = 'YOU';
      element.append(you, ' ');
    }
    element.append(this.out ? `✕ ${this.codename}` : this.codename);
    if (this.roleLabel !== null) element.append(` · ${this.roleLabel}`);
  }

  setHighlight(on: boolean): void {
    if (on === this.highlighted) return;
    this.highlighted = on;
    this.applyMaterialState();
  }

  setRing(kind: RingKind | null): void {
    if (kind !== null && this.out) kind = null;
    this.ringKind = kind;
    this.ringMesh.visible = kind !== null && !this.eyesInside;
    if (kind !== null) this.ringMaterial.color.setHex(RING_COLORS[kind]);
  }

  /**
   * `html` is already escaped. `null` hides the bubble. A new message starts with neither thumb chosen.
   */
  setBubble(html: string | null, kind: BubbleKind): void {
    if (html === null || this.out) {
      this.hasBubble = false;
      this.bubbleText.innerHTML = '';
      this.refreshOverlays();
      return;
    }
    this.bubble.element.className = `bubble ${kind}`;
    this.bubble.element.classList.toggle('with-actions', !this.bubbleActions.hidden);
    this.bubbleText.innerHTML = html;
    for (const thumb of this.bubbleActions.querySelectorAll('button[data-react]')) thumb.setAttribute('aria-pressed', 'false');
    this.hasBubble = true;
    this.refreshOverlays();
  }

  get bubbleHtml(): string {
    return this.hasBubble ? this.bubbleText.innerHTML : '';
  }

  /** Table mode: the thumbs and the ✋ Challenge button under the message (build/15 section 2.1). */
  setBubbleActions(thumbs: boolean, challenge: { raised: boolean } | null): void {
    for (const thumb of this.bubbleActions.querySelectorAll<HTMLButtonElement>('button[data-react]')) thumb.hidden = !thumbs;
    const button = this.bubbleActions.querySelector<HTMLButtonElement>('.bubble-challenge');
    if (button !== null) setChallengeButton(button, challenge);
    const on = thumbs || challenge !== null;
    this.bubbleActions.hidden = !on;
    this.bubble.element.classList.toggle('with-actions', on);
  }

  /** Table mode: the ✋ Challenge button on the typing bubble, for an early hand. */
  setTypingActions(challenge: { raised: boolean } | null): void {
    const button = this.typingActions.querySelector<HTMLButtonElement>('.bubble-challenge');
    if (button !== null) setChallengeButton(button, challenge);
    this.typingActions.hidden = challenge === null;
    this.typingBubble.element.classList.toggle('with-actions', challenge !== null);
  }

  /** Table mode: the Give the floor pop-up over this raised hand, for the player who holds the floor. */
  setGrantOffer(offer: { chosen: boolean } | null): void {
    const value = offer === null || this.out ? null : offer;
    const element = this.grantPop.element;
    if (value === null) {
      if (this.grantOffer !== null) element.replaceChildren();
      this.grantOffer = null;
      element.hidden = true;
      element.classList.remove('chosen');
      this.refreshOverlays();
      return;
    }
    if (this.grantOffer?.chosen !== value.chosen || element.childElementCount === 0) {
      const button = value.chosen
        ? '<button type="button" data-grant="keep" aria-pressed="true" title="Take it back and keep the floor">✓ Floor given</button>'
        : `<button type="button" data-grant="${this.seat}" aria-pressed="false">Give the floor</button>`;
      element.innerHTML = `<span class="grant-pop-text"><span aria-hidden="true">✋</span> ${escapeHtml(this.codename)} wants to challenge you</span>${button}`;
    }
    this.grantOffer = { chosen: value.chosen };
    element.classList.toggle('chosen', value.chosen);
    element.hidden = false;
    this.refreshOverlays();
  }

  get grantElement(): HTMLElement {
    return this.grantPop.element;
  }

  get typingElement(): HTMLElement {
    return this.typingBubble.element;
  }

  get bubbleClass(): BubbleKind {
    const className = this.bubble.element.className;
    return className.includes('blocked') ? 'blocked' : className.includes('pass') ? 'pass' : 'say';
  }

  setTyping(on: boolean): void {
    const value = on && !this.out;
    if (value === this.typing) return;
    this.typing = value;
    this.renderLabel();
    this.refreshOverlays();
  }

  setBadge(text: string, kind: BadgeStyle, now: number, ms: number): void {
    // Any new badge cancels a thumbs reaction on this character.
    this.reaction = null;
    this.reactionGoal = 0;
    if (this.reducedMotion) this.reactionLift = 0;
    this.badgeText = text;
    this.badgeKind = kind;
    this.badgeUntil = ms > 0 ? now + ms : 0;
    this.renderBadge();
    this.refreshOverlays();
    this.poseDirty = true;
  }

  private renderBadge(): void {
    const el = this.badge.element;
    el.textContent = this.badgeText;
    el.className = `badge${this.badgeKind === 'default' ? '' : ` ${this.badgeKind}`}`;
  }

  get badgeShown(): boolean {
    return this.badgeText !== '';
  }

  showReaction(text: string, kind: BadgeStyle, at: number): void {
    if (this.out) return;
    this.badgeText = text;
    this.badgeKind = kind;
    this.badgeUntil = 0;
    this.reaction = kind === 'thumbs-down' ? 'down' : 'up';
    this.reactionDirection = kind === 'thumbs-down' ? -1 : 1;
    this.reactionAt = at;
    this.reactionGoal = 1;
    if (this.reducedMotion) this.reactionLift = 1;
    this.renderBadge();
    this.refreshOverlays();
    this.poseDirty = true;
  }

  /** Takes down a reaction made before the server time `before`. */
  clearReaction(before: number): void {
    if (this.reaction === null || this.reactionAt >= before) return;
    this.reaction = null;
    this.reactionGoal = 0;
    if (this.reducedMotion) this.reactionLift = 0;
    this.badgeText = '';
    this.badgeUntil = 0;
    this.renderBadge();
    this.refreshOverlays();
    this.poseDirty = true;
  }

  setHandRaised(raised: boolean): void {
    const goal = raised && !this.out ? 1 : 0;
    if (goal === this.handGoal) return;
    this.handGoal = goal;
    if (this.reducedMotion) this.handLift = goal;
    this.poseDirty = true;
  }

  /** Final vote: a plain light while this player votes the accused out. `instant` snaps it (reduced motion). */
  setVoteLit(on: boolean, instant = false): void {
    this.voteLit = on;
    if (instant) {
      this.voteLevel = on && !this.out ? 1 : 0;
      this.applyVoteLight();
    }
  }

  get isVoteLit(): boolean {
    return this.voteLit;
  }

  /** The vote light's level, 0 to 1. */
  get voteLightLevel(): number {
    return this.voteLevel;
  }

  private updateVoteLight(dt: number): void {
    const goal = this.voteLit && !this.out ? 1 : 0;
    if (this.voteLevel !== goal) {
      this.voteLevel = damp(this.voteLevel, goal, 6, dt);
      if (Math.abs(this.voteLevel - goal) < 0.002) this.voteLevel = goal;
    }
    this.applyVoteLight();
  }

  private applyVoteLight(): void {
    const level = this.voteLevel;
    // Your own beam would only fog your view while you look out of this character.
    this.voteLight.visible = level > 0 && !this.eyesInside;
    this.voteBeam.material.opacity = VOTE_BEAM_OPACITY * level;
    this.votePool.material.opacity = VOTE_POOL_OPACITY * level;
  }

  setSpeaking(ms: number, now: number): void {
    if (this.out || this.falling || ms <= 0) return;
    if (now >= this.speakingUntil) this.speakingStarted = now;
    this.speakingUntil = now + ms;
    this.speakingActive = true;
  }

  stopSpeaking(): void {
    this.speakingUntil = 0;
    this.speakingActive = false;
  }

  private resetTalking(): void {
    this.speakingUntil = 0;
    this.speakingActive = false;
    this.speakingBlend = 0;
    this.rig?.resetTalking();
    this.poseDirty = true;
  }

  /** Hides this character's head, labels, and marker while you look out of its eyes. */
  setEyesInside(inside: boolean): void {
    if (inside === this.eyesInside) return;
    this.eyesInside = inside;
    this.headMesh.visible = !inside;
    this.rig?.hideHead(inside);
    this.selfMarkRefresh();
    this.ringMesh.visible = this.ringKind !== null && !inside;
    this.refreshOverlays();
  }

  private refreshOverlays(): void {
    const visible = this.group.visible && !this.fallen && !this.falling && !this.eyesInside;
    this.tag.visible = visible;
    this.bubble.visible = visible && this.hasBubble;
    this.typingBubble.visible = visible && this.typing && !this.hasBubble;
    this.grantPop.visible = visible && this.grantOffer !== null;
    this.badge.visible = visible && this.badgeText !== '';
  }

  // -------------------------------------------------------------------------
  // Elimination
  // -------------------------------------------------------------------------

  /** Starts (or, when `instant`, completes) a vote-out. Ignored if already falling or fallen. */
  fall(now: number, instant: boolean): void {
    if (this.falling || this.fallen) return;
    this.handGoal = this.handLift = 0;
    this.reaction = null;
    this.reactionGoal = this.reactionLift = 0;
    this.thumbMesh.visible = false;
    this.stopSpeaking();
    this.speakingBlend = 0;
    this.rig?.resetTalking();
    this.setRing(null);
    this.setBubble(null, 'say');
    this.setTyping(false);
    this.badgeText = '';
    this.renderBadge();
    this.marker.visible = false;
    this.haloMesh.visible = false;
    this.ghost = false;
    if (instant) {
      this.falling = true;
      this.fallen = true;
      this.group.visible = false;
    } else {
      this.falling = true;
      this.fallAt = now;
      this.fallStartApplied = false;
    }
    this.refreshOverlays();
    this.applyMaterialState();
  }

  private animateFall(now: number): void {
    const elapsed = now - this.fallAt;
    const sample = sampleFallPose(elapsed, this.fallVariant, this.fallPose, this.fallArms);
    if (sample.gone || elapsed >= CHARACTER_GONE_MS) {
      this.fallen = true;
      this.group.visible = false;
      this.refreshOverlays();
      return;
    }
    if (this.rig !== null && !this.fallStartApplied) {
      this.rig.captureFallStart();
      this.fallStartApplied = true;
    }
    this.group.position.y = sample.height;
    if (this.model !== null) this.model.scale.y = this.baseScaleY;
    if (this.rig !== null) this.rig.applyFall(sample);
    const limbs = fallLimbDirections(sample.pose, sample.arms, sample.armHandoff);
    const k = sample.blend;
    this.armRight.quaternion.slerp(this.scratchQuat.setFromUnitVectors(FORWARD, limbs.armR), k);
    this.armLeft.quaternion.slerp(this.scratchQuat.setFromUnitVectors(FORWARD, limbs.armL), k);
    this.legRight.quaternion.setFromUnitVectors(FORWARD, limbs.legR);
    this.legLeft.quaternion.setFromUnitVectors(FORWARD, limbs.legL);
    this.headMesh.rotation.set(limbs.headPitch, 0, limbs.headRoll);
  }

  /** Completes an active vote-out without restarting it or playing another pose. */
  finishFall(): void {
    if (!this.falling || this.fallen) return;
    this.fallen = true;
    this.group.visible = false;
    this.refreshOverlays();
  }

  // -------------------------------------------------------------------------
  // Frame
  // -------------------------------------------------------------------------

  update(dt: number, now: number): void {
    if (this.disposed) return;
    this.updateVoteLight(dt);
    if (this.fallen) return;
    if (this.falling) {
      this.animateFall(now);
      return;
    }
    const reduced = this.reducedMotion;
    this.time = now / 1000 + this.phase;
    const t = this.time;

    if (this.badgeUntil > 0 && now >= this.badgeUntil) {
      this.badgeText = '';
      this.badgeUntil = 0;
      this.renderBadge();
      this.refreshOverlays();
    }

    // Speaking.
    const spanActive = now < this.speakingUntil && !this.out;
    if (!spanActive) this.speakingActive = false;
    const wasBlend = this.speakingBlend;
    if (reduced) {
      this.speakingBlend = 0;
    } else {
      this.speakingBlend = damp(this.speakingBlend, spanActive ? 1 : 0, spanActive ? 14 : 12, dt);
      if (this.speakingBlend < 0.001) this.speakingBlend = 0;
    }
    const talking = this.speakingBlend > 0;

    // Raised hand and reaction lifts, linear over 0.35 s end to end.
    const step = dt / HAND_RAISE_SECONDS;
    const handBefore = this.handLift;
    const reactionBefore = this.reactionLift;
    this.handLift = reduced ? this.handGoal : this.handLift < this.handGoal ? Math.min(this.handGoal, this.handLift + step) : Math.max(this.handGoal, this.handLift - step);
    this.reactionLift = reduced ? this.reactionGoal : this.reactionLift < this.reactionGoal ? Math.min(this.reactionGoal, this.reactionLift + step) : Math.max(this.reactionGoal, this.reactionLift - step);
    const liftChanged = handBefore !== this.handLift || reactionBefore !== this.reactionLift;

    // Ghost float and breathing are decorative.
    if (this.ghost) this.group.position.y = reduced ? 0.25 : 0.25 + 0.08 * Math.sin(1.5 * t);
    else this.group.position.y = 0;
    if (!reduced) {
      this.bodyMesh.scale.y = 1 + 0.015 * Math.sin(2 * t);
      if (this.model !== null) this.model.scale.y = this.baseScaleY * (1 + 0.004 * Math.sin(2 * t));
    } else {
      this.bodyMesh.scale.y = 1;
      if (this.model !== null) this.model.scale.y = this.baseScaleY;
    }

    // The "you" marker bobs and spins; reduced motion holds it at rest.
    if (this.marker.visible) {
      if (reduced) {
        this.marker.position.y = 2.35;
        this.marker.rotation.y = 0;
        this.haloMaterial.opacity = 0.55;
        this.haloMesh.scale.set(1, 1, 1);
      } else {
        this.marker.position.y = 2.35 + 0.1 * Math.sin(3 * t);
        this.marker.rotation.y = 1.2 * t;
        this.haloMaterial.opacity = 0.4 + 0.15 * Math.sin(2.5 * t);
        const pulse = 1 + 0.06 * Math.sin(2.5 * t);
        this.haloMesh.scale.set(pulse, 1, pulse);
      }
    }

    // Talking.
    if (talking) sampleTalkingPose((now - this.speakingStarted) / 1000, this.phase, this.talkPose);

    if (this.model !== null && this.rig !== null) {
      const needsPose = talking || this.poseDirty || liftChanged || wasBlend > 0;
      if (needsPose) {
        const pose = talking ? this.talkPose : null;
        this.rig.applyFace(pose, this.speakingBlend);
        this.rig.applyArms(pose, this.speakingBlend, smooth(this.handLift) > 0 ? this.handLift : 0, this.reactionLift, this.reactionDirection);
        this.poseDirty = false;
      }
    } else {
      this.updateFallbackFigure(dt, t, talking, reduced);
    }
    this.applyHighlight();
  }

  private updateFallbackFigure(dt: number, t: number, talking: boolean, reduced: boolean): void {
    const k = reduced ? 1 : 1 - Math.exp(-8 * dt);
    const speaking = talking && !reduced;
    // Character-right: a raised hand votes; otherwise idle or a speaking gesture.
    const right = this.scratch;
    if (this.handLift > 0) right.copy(IDLE_RIGHT).lerp(RAISED_RIGHT, smooth(this.handLift)).normalize();
    else if (speaking) right.set(-0.45, -0.35 + 0.25 * Math.sin(6 * t), 0.8).normalize();
    else right.copy(IDLE_RIGHT);
    this.armRight.quaternion.slerp(this.scratchQuat.setFromUnitVectors(FORWARD, right), k);
    // Character-left: a thumbs reaction; otherwise idle or a speaking gesture.
    const left = new Vector3();
    if (this.reactionLift > 0) left.copy(IDLE_LEFT).lerp(THUMB_LEFT, smooth(this.reactionLift)).normalize();
    else if (speaking) left.set(0.4, -0.75 + 0.1 * Math.cos(5 * t), 0.5).normalize();
    else left.copy(IDLE_LEFT);
    this.armLeft.quaternion.slerp(this.scratchQuat.setFromUnitVectors(FORWARD, left), k);
    const showThumb = this.reactionLift > 0.05 && this.reaction !== null;
    this.thumbMesh.visible = showThumb;
    if (showThumb) {
      // World up or down expressed in the arm's frame, at the hand plus 0.1 along it.
      const direction = new Vector3(0, this.reactionDirection, 0);
      this.armLeft.getWorldQuaternion(this.scratchQuat);
      direction.applyQuaternion(this.scratchQuat.invert());
      this.thumbMesh.position.set(0, 0, 0.6).addScaledVector(direction, 0.1);
      this.thumbMesh.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), direction);
    }
    if (speaking) {
      this.headMesh.position.y = HEAD_Y + 0.03 * Math.sin(9 * t);
      this.headMesh.rotation.y = 0.18 * Math.sin(3 * t);
    } else {
      this.headMesh.position.y = HEAD_Y;
      this.headMesh.rotation.y *= 0.9;
    }
  }

  // -------------------------------------------------------------------------
  // Materials and picking
  // -------------------------------------------------------------------------

  private applyMaterialState(): void {
    const ghost = this.out && !this.falling && !this.fallen;
    this.ghost = ghost;
    for (const entry of this.tracked) {
      const m = entry.material;
      const transparent = ghost || entry.transparent;
      if (m.transparent !== transparent) m.needsUpdate = true;
      m.transparent = transparent;
      m.opacity = ghost ? entry.opacity * 0.35 : entry.opacity;
      m.color.copy(entry.color);
      if (ghost) m.color.lerp(GHOST_TINT, 0.65);
    }
    this.applyHighlight();
  }

  /** Body glow: white while hovered, otherwise the faint vote light (build/08 sections 6.8 and 14.2). */
  private applyHighlight(): void {
    const color = this.highlighted ? 0xffffff : VOTE_LIGHT_COLOR;
    const intensity = this.highlighted ? HIGHLIGHT_GLOW : VOTE_GLOW * this.voteLevel;
    for (const { material } of this.tracked) {
      if (material.emissiveIntensity !== intensity) material.emissiveIntensity = intensity;
      if (material.emissive.getHex() !== color) material.emissive.setHex(color);
    }
  }

  /** The meshes a click can hit: the avatar's meshes once loaded, otherwise the fallback figure's body parts. */
  pickables(): Mesh[] {
    if (!this.isVisible) return [];
    return this.model !== null ? this.modelMeshes : this.figureMeshes;
  }

  /** The direction a fallback figure's arm points in character space (the avatar poses its bones alike). */
  armDirection(side: 'right' | 'left', out = new Vector3()): Vector3 {
    return out.copy(FORWARD).applyQuaternion((side === 'right' ? this.armRight : this.armLeft).quaternion);
  }

  get materialCount(): number {
    return this.tracked.length;
  }

  // -------------------------------------------------------------------------
  // Positions
  // -------------------------------------------------------------------------

  chestWorld(out = new Vector3()): Vector3 {
    this.group.updateWorldMatrix(true, false);
    return this.group.localToWorld(out.set(0, 1.1, 0));
  }

  /** Where the eyes are: the avatar's eye point, or the fallback head's. During your own fall it rides the head bone. */
  eyeWorld(out = new Vector3()): Vector3 {
    this.group.updateWorldMatrix(true, false);
    if (this.falling && this.rig !== null && this.eyeInHead !== null) {
      const headPos = new Vector3();
      const headQuat = new Quaternion();
      if (this.rig.headPose(headPos, headQuat)) {
        const parentScale = new Vector3();
        this.rig.bone('Head')?.parent?.getWorldScale(parentScale);
        return out.copy(this.eyeInHead).multiplyScalar(parentScale.x).applyQuaternion(headQuat).add(headPos);
      }
    }
    return this.group.localToWorld(out.copy(this.eyeLocal));
  }

  /** Where the bubble hangs, in world space. */
  bubbleAnchorWorld(out = new Vector3()): Vector3 {
    this.group.updateWorldMatrix(true, false);
    return this.group.localToWorld(out.set(0, BUBBLE_Y, 0));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const object of [this.tag, this.bubble, this.typingBubble, this.grantPop, this.badge]) {
      object.element.remove();
      object.removeFromParent();
    }
    this.rig?.dispose();
    // Each clone owns its skeleton, and each skeleton owns a bone texture on the GPU.
    this.model?.traverse((object) => {
      const skinned = object as SkinnedMesh;
      if (skinned.isSkinnedMesh === true) skinned.skeleton.dispose();
    });
    for (const material of this.ownedMaterials) material.dispose();
    this.ownedMaterials.length = 0;
    this.markerMaterial.dispose();
    this.haloMaterial.dispose();
    this.ringMaterial.dispose();
    for (const part of [this.voteBeam, this.votePool]) {
      part.geometry.dispose();
      part.material.dispose();
    }
    this.tracked.length = 0;
    this.group.removeFromParent();
    this.group.clear();
    this.model = null;
    this.rig = null;
    this.modelMeshes = [];
  }
}

const GHOST_TINT = new Color(0x9aa0aa);
