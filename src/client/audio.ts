// Audio port (build/07 section 11). The HUD calls these cues on the shared elimination timeline;
// 06-scene-and-audio supplies the Web Audio implementation and the licensed recordings. Until then,
// and whenever recordings fail, `SilentAudio` keeps every call safe and reports the test sample as
// unavailable, so gameplay never waits on sound (build/11 Q-16).
//
// Music policy (D-06, accepted here): the low looping score plays only on the landing, while sound is
// on, volume is above zero, and the tab is visible. It pauses in the lobby and the game.

import type { Preferences } from './preferences.js';

export type TestSoundResult = 'played' | 'unavailable' | 'muted';

export interface GameAudio {
  /** Runs on every pointerdown and keydown; first use creates the audio graph after a real interaction. */
  unlock(): void;
  click(): void;
  gunshot(): void;
  electrocution(): void;
  hatch(voice: 'male' | 'female'): void;
  /** Stops and invalidates every queued or playing elimination sound. */
  stopFallSounds(): void;
  setLandingActive(active: boolean): void;
  setVisible(visible: boolean): void;
  /** The settings Test sound button: unlock, decode, and play the gunshot if the request is still current. */
  testSound(): Promise<TestSoundResult>;
}

/** D-06: menu music plays only on the landing with sound on, volume above zero, and the tab visible. */
export function menuMusicShouldPlay(prefs: Pick<Preferences, 'sound' | 'volume'>, landingActive: boolean, visible: boolean): boolean {
  return prefs.sound && prefs.volume > 0 && landingActive && visible;
}

/** Master gain: `sound ? volume × 0.7 : 0`. Music: `volume × 0.35`. */
export function masterGain(prefs: Pick<Preferences, 'sound' | 'volume'>): number {
  return prefs.sound ? prefs.volume * 0.7 : 0;
}

/** No sound at all. Every call is a no-op; the test sample is unavailable. */
export class SilentAudio implements GameAudio {
  constructor(private readonly prefs: () => Pick<Preferences, 'sound' | 'volume'>) {}
  unlock(): void {}
  click(): void {}
  gunshot(): void {}
  electrocution(): void {}
  hatch(_voice: 'male' | 'female'): void {}
  stopFallSounds(): void {}
  setLandingActive(_active: boolean): void {}
  setVisible(_visible: boolean): void {}
  testSound(): Promise<TestSoundResult> {
    const prefs = this.prefs();
    return Promise.resolve(prefs.sound && prefs.volume > 0 ? 'unavailable' : 'muted');
  }
}
