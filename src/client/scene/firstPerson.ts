// First person: the table seen through your own character's eyes (build/08 section 7.5). This is
// plain maths: the head turn limits, the drag, the automatic turn toward a target, and the glide
// between the orbit camera and the eyes. The scene applies the result to the camera.

export const EYE_FOV = 66;
export const DEG = Math.PI / 180;
export const FALL_PITCH = 80 * DEG;
export const MAX_YAW = 115 * DEG;
export const MIN_PITCH = -25 * DEG;
export const MAX_PITCH = 40 * DEG;
export const REST_PITCH = -6 * DEG;
export const DRAG_RADIANS_PER_PIXEL = 0.0032;
export const TURN_RATE = 3;
export const GLIDE_SECONDS = 0.9;
/** Within this distance of the eyes the view hides your own head. */
export const HEAD_CLEARANCE = 1.7;
export const SPEAKER_GAZE_Y = 2;
export const TABLE_GAZE = Object.freeze({ x: 0, y: 1.35, z: 0 });

export interface Point3 {
  x: number;
  y: number;
  z: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Wraps an angle to (-PI, PI], the short way round. */
export function wrapToPi(angle: number): number {
  let wrapped = angle % (2 * Math.PI);
  if (wrapped > Math.PI) wrapped -= 2 * Math.PI;
  else if (wrapped <= -Math.PI) wrapped += 2 * Math.PI;
  return wrapped;
}

export function smoothstep01(x: number): number {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}

export class EyeView {
  /** Positive turns left. */
  yaw = 0;
  pitch = REST_PITCH;
  /** 0 is the orbit camera, 1 is behind the eyes. */
  blend = 0;

  /** A drag in pixels: moving right looks right, moving up looks up. */
  drag(dx: number, dy: number): void {
    this.yaw = clamp(this.yaw - dx * DRAG_RADIANS_PER_PIXEL, -MAX_YAW, MAX_YAW);
    this.pitch = clamp(this.pitch - dy * DRAG_RADIANS_PER_PIXEL, MIN_PITCH, MAX_PITCH);
  }

  /** Eases the head toward a yaw and pitch (already limited). */
  turn(yaw: number, pitch: number, dt: number): void {
    const k = 1 - Math.exp(-TURN_RATE * dt);
    this.yaw += (yaw - this.yaw) * k;
    this.pitch += (pitch - this.pitch) * k;
  }

  /** Turns toward a world point, the short way round, within the head limits. */
  turnTo(eye: Point3, target: Point3, facing: number, dt: number): void {
    const dx = target.x - eye.x;
    const dz = target.z - eye.z;
    const yaw = wrapToPi(Math.atan2(dx, dz) - facing);
    const pitch = Math.atan2(target.y - eye.y, Math.hypot(dx, dz));
    this.turn(clamp(yaw, -MAX_YAW, MAX_YAW), clamp(pitch, MIN_PITCH, MAX_PITCH), dt);
  }

  /** The unit look direction when the character faces `facing`. */
  direction(facing: number, out: Point3 = { x: 0, y: 0, z: 0 }): Point3 {
    const heading = facing + this.yaw;
    const cosPitch = Math.cos(this.pitch);
    out.x = Math.sin(heading) * cosPitch;
    out.y = Math.sin(this.pitch);
    out.z = Math.cos(heading) * cosPitch;
    return out;
  }

  /** Moves the blend toward 1 (inward) or 0 over 0.9 s; `instant` jumps. */
  glide(inward: boolean, dt: number, instant: boolean): void {
    const goal = inward ? 1 : 0;
    if (instant) {
      this.blend = goal;
      return;
    }
    const step = dt / GLIDE_SECONDS;
    this.blend = goal > this.blend ? Math.min(goal, this.blend + step) : Math.max(goal, this.blend - step);
  }

  get progress(): number {
    return smoothstep01(this.blend);
  }

  reset(): void {
    this.yaw = 0;
    this.pitch = REST_PITCH;
    this.blend = 0;
  }
}
