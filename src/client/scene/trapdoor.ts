// One steel hatch per seat, in the floor under the character's feet, over a real hole and an 11 m shaft
// (build/08 section 5.4). The leaves stay shut through the plea and drop open in 280 ms exactly when the
// character loses support. All timing comes from the shared elimination timeline.

import {
  BoxGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
} from 'three';
import { HATCH_HALF } from './layout.js';
import {
  DROP_DELAY_MS,
  DROP_DURATION_MS,
  ELIMINATION_DURATION_MS,
  HATCH_OPEN_DURATION_MS,
  PLEAD_DURATION_MS,
} from './timeline.js';

export { DROP_DELAY_MS, DROP_DURATION_MS, ELIMINATION_DURATION_MS, HATCH_OPEN_DURATION_MS, PLEAD_DURATION_MS, HATCH_HALF };

const WARNING_IDLE = 0xbb7650;
const WARNING_ALERT = 0xff6945;

/** The materials and geometry every hatch of a game shares; the scene owns and disposes them. */
export class TrapdoorKit {
  readonly steel = new MeshStandardMaterial({ color: 0x283431, metalness: 0.72, roughness: 0.56 });
  readonly frame = new MeshStandardMaterial({ color: 0x687162, metalness: 0.65, roughness: 0.53 });
  readonly dark = new MeshStandardMaterial({ color: 0x101817, roughness: 0.92, side: DoubleSide });
  readonly bottom = new MeshBasicMaterial({ color: 0x010202 });
  readonly frameBarLong = new BoxGeometry(0.12, 0.08, 1.54);
  readonly frameBarWide = new BoxGeometry(1.3, 0.08, 0.12);
  readonly shaftSide = new BoxGeometry(0.05, 11, 1.3);
  readonly shaftEnd = new BoxGeometry(1.3, 11, 0.05);
  readonly warning = new BoxGeometry(0.4, 0.007, 0.028);
  readonly bolt = new CylinderGeometry(0.025, 0.025, 0.018, 6);
  readonly leaf = new BoxGeometry(0.642, 0.055, 1.288);
  readonly rib = new BoxGeometry(0.51, 0.008, 0.018);
  readonly floorOfShaft = new PlaneGeometry(1.3, 1.3);

  dispose(): void {
    for (const item of [
      this.steel,
      this.frame,
      this.dark,
      this.bottom,
      this.frameBarLong,
      this.frameBarWide,
      this.shaftSide,
      this.shaftEnd,
      this.warning,
      this.bolt,
      this.leaf,
      this.rib,
      this.floorOfShaft,
    ]) {
      item.dispose();
    }
  }
}

export function leafAngle(t: number): number {
  return t * 0.48 * Math.PI;
}

/** The hatch opens in ease-out cubic, `HATCH_OPEN_DURATION_MS` after support is lost. */
export function openProgress(elapsedMs: number): number {
  const t = Math.min(1, Math.max(0, (elapsedMs - DROP_DELAY_MS) / HATCH_OPEN_DURATION_MS));
  return 1 - (1 - t) ** 3;
}

/** The warning strips pulse during the plea and hold once the hatch is open. */
export function warningOpacity(elapsedMs: number): number {
  return elapsedMs < DROP_DELAY_MS ? 0.6 + 0.3 * Math.sin(elapsedMs * 0.016) : 0.8;
}

export class Trapdoor {
  readonly group = new Group();
  private readonly leftPivot = new Group();
  private readonly rightPivot = new Group();
  private readonly warnings: MeshBasicMaterial;
  private opened = false;
  private startedAt: number | null = null;
  private angle = 0;

  constructor(
    readonly seat: number,
    x: number,
    z: number,
    heading: number,
    private readonly kit: TrapdoorKit,
  ) {
    const g = this.group;
    g.position.set(x, 0, z);
    g.rotation.y = heading;
    this.warnings = new MeshBasicMaterial({ color: WARNING_IDLE, transparent: true, opacity: 0.5 });
    const fixed = (geometry: BoxGeometry | CylinderGeometry | PlaneGeometry, material: MeshStandardMaterial | MeshBasicMaterial, x0: number, y0: number, z0: number): Mesh => {
      const mesh = new Mesh(geometry, material);
      mesh.position.set(x0, y0, z0);
      mesh.receiveShadow = true;
      g.add(mesh);
      return mesh;
    };
    for (const side of [-1, 1]) {
      fixed(kit.frameBarLong, kit.frame, side * 0.71, -0.02, 0);
      fixed(kit.frameBarWide, kit.frame, 0, -0.02, side * 0.71);
      fixed(kit.shaftSide, kit.dark, side * 0.65, -5.5, 0);
      fixed(kit.shaftEnd, kit.dark, 0, -5.5, side * 0.65);
      fixed(kit.warning, this.warnings, 0, 0.026, side * 0.71);
      for (const bz of [-1, 1]) fixed(kit.bolt, kit.steel, side * 0.71, 0.028, bz * 0.7);
    }
    const bottom = fixed(kit.floorOfShaft, kit.bottom, 0, -10.9, 0);
    bottom.rotation.x = -Math.PI / 2;
    bottom.receiveShadow = false;

    this.leftPivot.position.set(-HATCH_HALF, 0, 0);
    this.rightPivot.position.set(HATCH_HALF, 0, 0);
    for (const [pivot, side] of [
      [this.leftPivot, 1],
      [this.rightPivot, -1],
    ] as const) {
      const leaf = new Mesh(kit.leaf, kit.steel);
      leaf.position.set(0.325 * side, -0.022, 0);
      leaf.castShadow = true;
      leaf.receiveShadow = true;
      pivot.add(leaf);
      for (let i = -4; i <= 4; i += 1) {
        const rib = new Mesh(kit.rib, kit.frame);
        rib.position.set(0.325 * side, 0.009, 0.13 * i);
        pivot.add(rib);
      }
      g.add(pivot);
    }
    this.setAngle(0);
  }

  get isOpen(): boolean {
    return this.opened;
  }

  /** 0 closed, 1 fully open. */
  get openness(): number {
    return this.angle;
  }

  setAngle(t: number): void {
    this.angle = t;
    const a = leafAngle(t);
    this.leftPivot.rotation.z = -a;
    this.rightPivot.rotation.z = a;
  }

  /** Opens the hatch. Ignored if it is already open; `instant` skips the plea and the opening. */
  trigger(now: number, instant: boolean): void {
    if (this.opened) return;
    this.opened = true;
    if (instant) {
      this.startedAt = null;
      this.setAngle(1);
      this.warnings.color.setHex(WARNING_ALERT);
      this.warnings.opacity = 0.8;
    } else {
      this.startedAt = now;
      this.warnings.color.setHex(WARNING_ALERT);
    }
  }

  get animating(): boolean {
    return this.startedAt !== null;
  }

  /** Completes an opening already in progress without triggering a closed hatch. */
  finish(): void {
    if (!this.opened) return;
    this.startedAt = null;
    this.setAngle(1);
    this.warnings.color.setHex(WARNING_ALERT);
    this.warnings.opacity = 0.8;
  }

  update(now: number): void {
    if (this.startedAt === null) return;
    const elapsed = now - this.startedAt;
    this.setAngle(openProgress(elapsed));
    this.warnings.opacity = warningOpacity(elapsed);
    if (elapsed >= ELIMINATION_DURATION_MS) {
      this.startedAt = null;
      this.setAngle(1);
      this.warnings.opacity = 0.8;
    }
  }

  /** Closed again, warning back to idle, and any pending opening cancelled. */
  reset(): void {
    this.opened = false;
    this.startedAt = null;
    this.setAngle(0);
    this.warnings.color.setHex(WARNING_IDLE);
    this.warnings.opacity = 0.5;
  }

  dispose(): void {
    this.warnings.dispose();
    this.group.removeFromParent();
    this.group.clear();
  }
}
