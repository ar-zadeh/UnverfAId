// Light presets per phase and mode (build/08 sections 4.2 to 4.5). The lighting depends only on the
// phase, the mode, and who holds the turn, all public, so what the room looks like can never say what
// happened in secret. Brightness is the same in both modes; only the colour differs.

import { Color } from 'three';
import type { InfiltratorSide, Phase } from '../../shared/protocol.js';

export interface LightLevels {
  background: number;
  ambient: number;
  sun: number;
  lamp: number;
  emergency: number;
  spot: number;
  /** Fog optical depth per metre at floor level. */
  mist: number;
  /** How much light the mist catches. */
  haze: number;
}

const NEUTRAL: LightLevels = { background: 0.8, ambient: 0.5, sun: 0.9, lamp: 1.2, emergency: 0, spot: 16, mist: 0.54, haze: 0.5 };
const BRIGHT: LightLevels = { background: 1, ambient: 0.62, sun: 1.5, lamp: 1.5, emergency: 0, spot: 16, mist: 0.48, haze: 0.62 };
const TRIAL: LightLevels = { background: 0.3, ambient: 0.13, sun: 0.1, lamp: 0.25, emergency: 0, spot: 46, mist: 0.9, haze: 0.16 };

export const LEVELS: Readonly<Record<Phase, LightLevels>> = {
  lobby: NEUTRAL,
  intro: NEUTRAL,
  blackout: { background: 0.3, ambient: 0.14, sun: 0, lamp: 0, emergency: 16, spot: 0, mist: 0.9, haze: 0.16 },
  lights_on: BRIGHT,
  day_status_vote: BRIGHT,
  day_discussion: { background: 0.8, ambient: 0.58, sun: 1.05, lamp: 1.2, emergency: 0, spot: 26, mist: 0.64, haze: 0.5 },
  day_accuse: { background: 0.6, ambient: 0.32, sun: 0.5, lamp: 0.8, emergency: 3, spot: 20, mist: 0.72, haze: 0.32 },
  day_trial: TRIAL,
  day_vote: TRIAL,
  day_result: { background: 0.5, ambient: 0.28, sun: 0.4, lamp: 0.6, emergency: 0, spot: 30, mist: 0.72, haze: 0.28 },
  game_over: NEUTRAL,
};

export interface Tone {
  background: number;
  fog: number;
  ambient: number;
  sun: number;
  lamp: number;
  spot: number;
}

/** `ai`: AI Infiltrators among human Hunters (warm, desperate). `humans`: human Infiltrators among AI (cold, clinical). */
export const TONES: Readonly<Record<InfiltratorSide, Tone>> = {
  ai: { background: 0x2a2118, fog: 0xb09a7c, ambient: 0xffd9ad, sun: 0xffdca6, lamp: 0xffb35e, spot: 0xffe6bb },
  humans: { background: 0x17252f, fog: 0x8aa5bd, ambient: 0xbcd6ff, sun: 0xd2e5ff, lamp: 0xc6e0ff, spot: 0xe9f4ff },
};

export const BLACKOUT_AMBIENT = 0xff4a38;
export const FLICKER_MS = 1_600;

export interface LightingGoal extends LightLevels {
  backgroundColor: Color;
  fogColor: Color;
  ambientColor: Color;
  sunColor: Color;
  lampColor: Color;
  spotColor: Color;
}

/** Levels plus resolved colours. The multiplications act on three's linear colour values. */
export function lightingFor(phase: Phase, side: InfiltratorSide): LightingGoal {
  const levels = LEVELS[phase];
  const tone = TONES[side];
  const blackout = phase === 'blackout';
  return {
    ...levels,
    backgroundColor: new Color(tone.background).multiplyScalar(levels.background),
    fogColor: new Color(blackout ? BLACKOUT_AMBIENT : tone.fog).multiplyScalar(levels.haze),
    ambientColor: new Color(blackout ? BLACKOUT_AMBIENT : tone.ambient),
    sunColor: new Color(tone.sun),
    lampColor: new Color(tone.lamp),
    spotColor: new Color(tone.spot),
  };
}

/** Tube brightness while it catches after the blackout: two short flashes, well under three a second. */
export function tubeFlicker(ms: number): number {
  if (ms >= FLICKER_MS) return 1;
  if ((ms >= 300 && ms < 430) || (ms >= 950 && ms < 1_080)) return 0.8;
  return 0.04;
}

export const EMERGENCY_POSITIONS: readonly (readonly [number, number, number])[] = [
  [-9.2, 3.8, -4],
  [9.2, 3.8, -4],
  [0, 3.8, 8.7],
];
