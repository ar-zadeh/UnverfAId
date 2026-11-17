// The light rig (build/08 sections 4.1 to 4.7). It is driven only by public state: the phase, the
// mode, and the seat that holds the turn. Transitions ease toward the goal preset; the tube flickers
// back on after a real blackout (never on a reconnect); reduced motion makes every change instant.

import {
  AmbientLight,
  Color,
  DirectionalLight,
  Object3D,
  PointLight,
  SpotLight,
  Vector3,
  type MeshStandardMaterial,
  type Scene,
} from 'three';
import type { InfiltratorSide, Phase } from '../../shared/protocol.js';
import { GroundFog } from './fog.js';
import { EMERGENCY_POSITIONS, FLICKER_MS, lightingFor, tubeFlicker, type LightingGoal } from './lightPresets.js';

/** The tube's emissive intensity that counts as fully lit. */
export const FIXTURE_FULL = 1.3;

/** The spotlight colour on the accused while the final vote asks about them (build/08 section 14.1). */
export const VOTE_TARGET_SPOT = 0xff2a1c;

export interface LiveLighting {
  ambient: number;
  sun: number;
  lamp: number;
  emergency: number;
  mist: number;
  backgroundColor: Color;
  fogColor: Color;
  ambientColor: Color;
  sunColor: Color;
  lampColor: Color;
  spotColor: Color;
}

function liveFrom(goal: LightingGoal): LiveLighting {
  return {
    ambient: goal.ambient,
    sun: goal.sun,
    lamp: goal.lamp,
    emergency: goal.emergency,
    mist: goal.mist,
    backgroundColor: goal.backgroundColor.clone(),
    fogColor: goal.fogColor.clone(),
    ambientColor: goal.ambientColor.clone(),
    sunColor: goal.sunColor.clone(),
    lampColor: goal.lampColor.clone(),
    spotColor: goal.spotColor.clone(),
  };
}

export class PhaseLighting {
  readonly ambient = new AmbientLight(0xffffff, 0.5);
  readonly sun = new DirectionalLight(0xffffff, 1);
  readonly lamp = new PointLight(0xffffff, 1, 18, 1.6);
  readonly spot = new SpotLight(0xffffff, 0, 20, 0.32, 0.6, 1);
  readonly emergency: PointLight[] = [];
  readonly fog = new GroundFog();
  private readonly spotTarget = new Object3D();
  private goal: LightingGoal;
  readonly live: LiveLighting;
  private phase: Phase = 'lobby';
  private side: InfiltratorSide = 'ai';
  private flickerFrom: number | null = null;
  private snapNext = true;
  private tube = 1;
  private tubeGlow: MeshStandardMaterial | null = null;
  private emergencyGlow: MeshStandardMaterial | null = null;
  private disposed = false;
  private spotTint: Color | null = null;

  constructor(private readonly scene: Scene) {
    this.goal = lightingFor(this.phase, this.side);
    this.live = liveFrom(this.goal);
    this.sun.position.set(6, 12, 4);
    this.sun.target.position.set(0, 0, 0);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.left = -8;
    this.sun.shadow.camera.right = 8;
    this.sun.shadow.camera.top = 8;
    this.sun.shadow.camera.bottom = -8;
    this.sun.shadow.camera.far = 40;
    this.sun.shadow.normalBias = 0.025;
    this.lamp.position.set(0, 4.7, 0);
    this.lamp.castShadow = true;
    this.spot.position.set(0, 7, 0);
    this.spot.target = this.spotTarget;
    for (const [x, y, z] of EMERGENCY_POSITIONS) {
      const light = new PointLight(0xff2312, 0, 18, 1.4);
      light.position.set(x, y, z);
      this.emergency.push(light);
    }
    scene.add(this.ambient, this.sun, this.sun.target, this.lamp, this.spot, this.spotTarget, ...this.emergency);
    scene.fog = this.fog.fog;
    scene.background = this.live.backgroundColor;
  }

  /** The room hands over the glass of the tube and of the emergency lamps. */
  setFixture(tubeGlow: MeshStandardMaterial): void {
    this.tubeGlow = tubeGlow;
  }

  setEmergencyFixture(emergencyGlow: MeshStandardMaterial): void {
    this.emergencyGlow = emergencyGlow;
  }

  /** Tube brightness 0..1 for the room's reflections and halos. */
  get tubeLevel(): number {
    return this.tubeGlow === null ? 1 : Math.min(1, this.tubeGlow.emissiveIntensity / FIXTURE_FULL);
  }

  get currentPhase(): Phase {
    return this.phase;
  }

  get flickering(): boolean {
    return this.flickerFrom !== null;
  }

  /** The goal preset in force, for the scene's diagnostics. */
  get goalPreset(): Readonly<LightingGoal> {
    return this.goal;
  }

  /** Tints the spotlight (the accused in the final vote), or clears the tint with null. */
  setSpotTint(color: number | null): void {
    if (color === null) this.spotTint = null;
    else if (this.spotTint === null) this.spotTint = new Color(color);
    else this.spotTint.setHex(color);
  }

  /** The next `setPhase` jumps straight to its preset (first snapshot, reconnect, reset). */
  snapOnNextPhase(): void {
    this.snapNext = true;
    this.flickerFrom = null;
  }

  setPhase(phase: Phase, side: InfiltratorSide, now: number, reducedMotion: boolean): void {
    if (this.snapNext) {
      this.snapNext = false;
      this.phase = phase;
      this.side = side;
      this.goal = lightingFor(phase, side);
      this.flickerFrom = null;
      this.copyGoalToLive();
      return;
    }
    if (phase === this.phase && side === this.side) return;
    const flicker = this.phase === 'blackout' && phase === 'lights_on' && !reducedMotion;
    this.phase = phase;
    this.side = side;
    this.goal = lightingFor(phase, side);
    this.flickerFrom = flicker ? now : null;
  }

  private copyGoalToLive(): void {
    const goal = this.goal;
    const live = this.live;
    live.ambient = goal.ambient;
    live.sun = goal.sun;
    live.lamp = goal.lamp;
    live.emergency = goal.emergency;
    live.mist = goal.mist;
    live.backgroundColor.copy(goal.backgroundColor);
    live.fogColor.copy(goal.fogColor);
    live.ambientColor.copy(goal.ambientColor);
    live.sunColor.copy(goal.sunColor);
    live.lampColor.copy(goal.lampColor);
    live.spotColor.copy(goal.spotColor);
  }

  update(dt: number, now: number, spotOn: Vector3 | null, reducedMotion: boolean): void {
    if (this.disposed) return;
    if (reducedMotion) this.flickerFrom = null;
    const goal = this.goal;
    const live = this.live;
    const flickering = this.flickerFrom !== null;
    const rate = this.phase === 'blackout' ? 7 : flickering ? 8 : 1.4;
    const k = reducedMotion ? 1 : Math.min(1, dt * rate);
    live.ambient += (goal.ambient - live.ambient) * k;
    live.sun += (goal.sun - live.sun) * k;
    live.lamp += (goal.lamp - live.lamp) * k;
    live.emergency += (goal.emergency - live.emergency) * k;
    live.mist += (goal.mist - live.mist) * k;
    live.backgroundColor.lerp(goal.backgroundColor, k);
    live.fogColor.lerp(goal.fogColor, k);
    live.ambientColor.lerp(goal.ambientColor, k);
    live.sunColor.lerp(goal.sunColor, k);
    live.lampColor.lerp(goal.lampColor, k);
    // The spot colour has its own, faster ease, so a tint lands with the question.
    live.spotColor.lerp(this.spotTint ?? goal.spotColor, reducedMotion ? 1 : Math.min(1, dt * 5));
    if (this.flickerFrom !== null && now - this.flickerFrom >= FLICKER_MS) this.flickerFrom = null;
    const tube = this.flickerFrom !== null ? tubeFlicker(now - this.flickerFrom) : 1;
    this.tube = tube;

    this.scene.background = live.backgroundColor;
    this.fog.update(live.fogColor, live.mist, dt, reducedMotion);
    this.ambient.color.copy(live.ambientColor);
    this.ambient.intensity = live.ambient * (0.35 + 0.65 * tube);
    this.sun.color.copy(live.sunColor);
    this.sun.intensity = live.sun * tube;
    this.lamp.color.copy(live.lampColor);
    this.lamp.intensity = live.lamp * tube;
    for (const light of this.emergency) light.intensity = live.emergency;
    if (this.emergencyGlow !== null) this.emergencyGlow.emissiveIntensity = live.emergency / 6;
    if (this.tubeGlow !== null) {
      this.tubeGlow.emissive.copy(live.lampColor);
      this.tubeGlow.emissiveIntensity = Math.min(1.6, live.lamp * tube * FIXTURE_FULL);
    }

    this.spot.color.copy(live.spotColor);
    if (spotOn !== null && goal.spot > 0) {
      this.spotTarget.position.lerp(spotOn, reducedMotion ? 1 : Math.min(1, dt * 6));
      this.spot.intensity += (goal.spot - this.spot.intensity) * (reducedMotion ? 1 : Math.min(1, dt * 4));
    } else {
      this.spot.intensity *= reducedMotion ? 0 : Math.max(0, 1 - dt * 3);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.sun.shadow.dispose();
    this.lamp.shadow.dispose();
    this.scene.remove(this.ambient, this.sun, this.sun.target, this.lamp, this.spot, this.spotTarget, ...this.emergency);
    if (this.scene.fog === this.fog.fog) this.scene.fog = null;
    this.tubeGlow = null;
    this.emergencyGlow = null;
  }
}
