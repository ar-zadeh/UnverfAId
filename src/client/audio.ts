// Audio (build/07 section 11). One `GameAudio` is created at boot and shared by the menu and the game.
//
//   recordings / oscillator -> per-sound envelope (GainNode) -> master GainNode -> limiter -> destination
//   music: a plain HTMLAudioElement, outside this graph
//
// Music policy (as in the reference game): the low looping score plays in the menu, the lobby and the game
// whenever sound is on, volume is above zero, and the tab is visible. The music element exists from construction.
//
// Elimination cues sit on the shared timeline (scene/timeline.ts): the plea ends 60 ms before the hatch
// releases at DROP_DELAY_MS, and the scream follows 100 ms after the hatch cue. Every cue carries a
// generation token and its context, so a recording that finishes decoding after a reset, a hidden tab, or
// muting can never revive a cancelled sound; a cue that is more than 120 ms late is skipped. A missing or
// undecodable recording is silent and never stops play.

import { AUDIO_URLS, type AudioUrls } from './audioAssets.js';
import type { Preferences } from './preferences.js';
import { DROP_DELAY_MS, PLEA_SOUND_LEAD_MS, SCREAM_DELAY_MS } from './scene/timeline.js';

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
  /** Kept for the menu's call; the score no longer depends on the screen. */
  setLandingActive(active: boolean): void;
  setVisible(visible: boolean): void;
  /** The settings Test sound button: unlock, decode, and play the gunshot if the request is still current. */
  testSound(): Promise<TestSoundResult>;
  /** Lowers the music while the practice tutorial reads a card aloud (build/12 section 9.3). */
  duck(on: boolean): void;
  /** Releases the context, the music element, and every listener. */
  dispose(): void;
}

/** The score plays in the menu, the lobby and the game: sound on, volume above zero, tab visible. */
export function menuMusicShouldPlay(prefs: Pick<Preferences, 'sound' | 'volume'>, visible: boolean): boolean {
  return prefs.sound && prefs.volume > 0 && visible;
}

/** Master gain: `sound ? volume x 0.7 : 0`. Music: `volume x 0.35`, or `volume x 0.12` while ducked under the tutorial voice. */
export function masterGain(prefs: Pick<Preferences, 'sound' | 'volume'>): number {
  return prefs.sound ? prefs.volume * 0.7 : 0;
}

export function musicVolume(prefs: Pick<Preferences, 'volume'>, ducked = false): number {
  return prefs.volume * (ducked ? 0.12 : 0.35);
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
  duck(_on: boolean): void {}
  dispose(): void {}
  testSound(): Promise<TestSoundResult> {
    const prefs = this.prefs();
    return Promise.resolve(prefs.sound && prefs.volume > 0 ? 'unavailable' : 'muted');
  }
}

// ---------------------------------------------------------------------------
// The Web Audio implementation
// ---------------------------------------------------------------------------

export interface AudioPrefs {
  get(): Readonly<Pick<Preferences, 'sound' | 'volume' | 'reducedMotion'>>;
  onChange(listener: () => void): () => void;
}

export interface AudioEnvironment {
  createContext(): AudioContext | null;
  fetchBytes(url: string): Promise<ArrayBuffer>;
  createMusic(url: string): HTMLAudioElement | null;
  urls: AudioUrls;
}

/** The real browser services. */
export function browserAudioEnvironment(win: Window): AudioEnvironment {
  return {
    createContext() {
      const Ctor = (win as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext ?? (win as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctor === undefined) return null;
      try {
        return new Ctor();
      } catch {
        return null;
      }
    },
    async fetchBytes(url) {
      const response = await win.fetch(url);
      if (!response.ok) throw new Error(`Audio request failed: ${response.status}`);
      return response.arrayBuffer();
    },
    createMusic(url) {
      try {
        const element = win.document.createElement('audio');
        element.src = url;
        element.loop = true;
        element.preload = 'auto';
        return element;
      } catch {
        return null;
      }
    },
    urls: AUDIO_URLS,
  };
}

type SoundKey = 'gunshot' | 'electrocution' | 'pleadMale' | 'pleadFemale' | 'hatch' | 'screamMale' | 'screamFemale';
const SOUND_KEYS: readonly SoundKey[] = ['gunshot', 'electrocution', 'pleadMale', 'pleadFemale', 'hatch', 'screamMale', 'screamFemale'];

/** A cue more than this late is skipped; a slightly late cue starts at the matching clip offset. */
export const MAX_LATE_SECONDS = 0.12;

export class WebAudio implements GameAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private buffers = new Map<SoundKey, Promise<AudioBuffer | null>>();
  private readonly active = new Set<AudioScheduledSourceNode>();
  private generation = 0;
  private visible = true;
  private interacted = false;
  private music: HTMLAudioElement | null = null;
  private musicPending = false;
  private testRequest = 0;
  private disposed = false;
  private ducked = false;
  private reducedMotion: boolean;
  private readonly stopListening: () => void;

  constructor(
    private readonly prefs: AudioPrefs,
    private readonly env: AudioEnvironment,
  ) {
    this.reducedMotion = prefs.get().reducedMotion;
    const musicUrl = env.urls.music;
    this.music = musicUrl === undefined ? null : env.createMusic(musicUrl);
    this.stopListening = prefs.onChange(() => this.preferencesChanged());
  }

  // --- context -----------------------------------------------------------

  unlock(): void {
    if (this.disposed) return;
    const prefs = this.prefs.get();
    if (!prefs.sound) return;
    this.interacted = true;
    if (this.ctx === null) {
      const ctx = this.env.createContext();
      if (ctx !== null) {
        this.ctx = ctx;
        const master = ctx.createGain();
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -12;
        limiter.ratio.value = 8;
        master.connect(limiter);
        limiter.connect(ctx.destination);
        this.master = master;
        this.limiter = limiter;
        this.applyMaster();
        this.preload(ctx);
      }
    }
    if (this.ctx !== null && this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
    this.updateMusic();
  }

  private preload(ctx: AudioContext): void {
    for (const key of SOUND_KEYS) {
      const url = this.env.urls[key];
      if (url === undefined) continue;
      const promise = this.env
        .fetchBytes(url)
        .then((bytes) => ctx.decodeAudioData(bytes))
        .then(
          (buffer) => (this.ctx === ctx ? buffer : null),
          () => null,
        );
      this.buffers.set(key, promise);
    }
  }

  private applyMaster(): void {
    if (this.master === null || this.ctx === null) return;
    this.master.gain.setTargetAtTime(masterGain(this.prefs.get()), this.ctx.currentTime, 0.025);
  }

  private ready(): boolean {
    const prefs = this.prefs.get();
    return !this.disposed && prefs.sound && prefs.volume > 0 && this.visible && this.ctx !== null && this.ctx.state === 'running';
  }

  private preferencesChanged(): void {
    if (this.disposed) return;
    this.applyMaster();
    const prefs = this.prefs.get();
    if (!prefs.sound || prefs.volume <= 0 || (prefs.reducedMotion && !this.reducedMotion)) this.stopFallSounds();
    this.reducedMotion = prefs.reducedMotion;
    if (this.music !== null) this.music.volume = Math.min(1, Math.max(0, musicVolume(prefs, this.ducked)));
    this.updateMusic();
  }

  // --- music -------------------------------------------------------------

  setLandingActive(_active: boolean): void {
    // The score plays on every screen.
  }

  duck(on: boolean): void {
    this.ducked = on;
    if (this.disposed || this.music === null) return;
    this.music.volume = Math.min(1, Math.max(0, musicVolume(this.prefs.get(), this.ducked)));
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    if (!visible) this.stopFallSounds();
    this.updateMusic();
  }

  private updateMusic(): void {
    if (this.disposed) return;
    const prefs = this.prefs.get();
    if (this.music === null) return;
    if (!menuMusicShouldPlay(prefs, this.visible)) {
      if (!this.music.paused) this.music.pause();
      return;
    }
    if (!this.interacted) return;
    this.music.volume = Math.min(1, Math.max(0, musicVolume(prefs, this.ducked)));
    if (!this.music.paused || this.musicPending) return;
    // A blocked play() is retried by the next interaction; it never creates a second player.
    this.musicPending = true;
    void Promise.resolve(this.music.play()).then(
      () => {
        this.musicPending = false;
        if (!menuMusicShouldPlay(this.prefs.get(), this.visible) && this.music !== null) this.music.pause();
      },
      () => {
        this.musicPending = false;
      },
    );
  }

  get musicPlaying(): boolean {
    return this.music !== null && !this.music.paused;
  }

  // --- effects -----------------------------------------------------------

  click(): void {
    if (!this.ready() || this.ctx === null || this.master === null) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.setValueAtTime(480, t);
    osc.frequency.exponentialRampToValueAtTime(240, t + 0.045);
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.07, t + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t);
    osc.stop(t + 0.05);
    this.track(osc, [gain]);
  }

  gunshot(): void {
    this.blackoutSound('gunshot');
  }

  electrocution(): void {
    this.blackoutSound('electrocution');
  }

  private blackoutSound(key: SoundKey): void {
    if (!this.ready() || this.ctx === null) return;
    const ctx = this.ctx;
    const token = this.generation;
    const t0 = ctx.currentTime;
    this.whenDecoded(key, ctx, token, (buffer) => this.playEnveloped(ctx, buffer, t0, 0.9, 0.002, 0.025, this.master as GainNode));
  }

  hatch(voice: 'male' | 'female'): void {
    if (!this.ready() || this.ctx === null || this.master === null) return;
    const ctx = this.ctx;
    const token = this.generation;
    const t0 = ctx.currentTime;
    const reduced = this.prefs.get().reducedMotion;
    const wait = reduced ? 0 : DROP_DELAY_MS / 1000;
    if (!reduced) {
      // The plea ends just before the hatch releases and starts no earlier than 120 ms from now.
      this.whenDecoded(voice === 'male' ? 'pleadMale' : 'pleadFemale', ctx, token, (buffer) => {
        const end = t0 + wait - PLEA_SOUND_LEAD_MS / 1000;
        const start = Math.max(t0 + 0.12, end - buffer.duration);
        this.playEnveloped(ctx, buffer, start, 0.85, 0.012, 0.06, this.master as GainNode, end - start);
      });
    }
    this.whenDecoded('hatch', ctx, token, (buffer) => this.playEnveloped(ctx, buffer, t0 + wait, 0.8, 0.008, 0.04, this.master as GainNode));
    this.whenDecoded(voice === 'male' ? 'screamMale' : 'screamFemale', ctx, token, (buffer) =>
      this.playScream(ctx, buffer, t0 + wait + SCREAM_DELAY_MS / 1000),
    );
  }

  /** Runs `play` once the recording is decoded, unless the cue was cancelled meanwhile. */
  private whenDecoded(key: SoundKey, ctx: AudioContext, token: number, play: (buffer: AudioBuffer) => void): void {
    const pending = this.buffers.get(key);
    if (pending === undefined) return;
    void pending.then((buffer) => {
      if (buffer === null || this.disposed || this.generation !== token || this.ctx !== ctx || !this.ready()) return;
      try {
        play(buffer);
      } catch {
        // A cue that fails is silent; play goes on.
      }
    });
  }

  /** Starts a decoded cue at `start` (audio-clock seconds), skipping it when more than 120 ms late. */
  private playEnveloped(ctx: AudioContext, buffer: AudioBuffer, start: number, peak: number, attack: number, release: number, out: AudioNode, maxLength = Infinity): void {
    const late = ctx.currentTime - start;
    if (late > MAX_LATE_SECONDS) return;
    const length = Math.min(buffer.duration, maxLength);
    const offset = Math.max(0, late);
    const when = Math.max(start, ctx.currentTime);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    const clipStart = when - offset;
    const rise = Math.min(attack, length * 0.1);
    gain.gain.setValueAtTime(0, clipStart);
    gain.gain.linearRampToValueAtTime(peak, clipStart + rise);
    gain.gain.setValueAtTime(peak, clipStart + Math.max(rise, length - release));
    gain.gain.linearRampToValueAtTime(0, clipStart + length);
    source.connect(gain);
    gain.connect(out);
    source.start(when, offset, Math.max(0, length - offset));
    this.track(source, [gain]);
  }

  /** The scream: a low-pass sweep (the voice falls away down the shaft), a long fade, and one shaft echo. */
  private playScream(ctx: AudioContext, buffer: AudioBuffer, start: number): void {
    const master = this.master;
    if (master === null) return;
    const late = ctx.currentTime - start;
    if (late > MAX_LATE_SECONDS) return;
    const length = buffer.duration;
    const offset = Math.max(0, late);
    const when = Math.max(start, ctx.currentTime);
    const clipStart = when - offset;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(6500, clipStart);
    filter.frequency.exponentialRampToValueAtTime(850, clipStart + Math.min(1.3, length));
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, clipStart);
    gain.gain.linearRampToValueAtTime(0.75, clipStart + Math.min(0.025, length * 0.1));
    gain.gain.setValueAtTime(0.75, clipStart + Math.min(0.12, length * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.12, clipStart + length * 0.55);
    gain.gain.exponentialRampToValueAtTime(0.0001, clipStart + length);
    const delay = ctx.createDelay(0.5);
    delay.delayTime.value = 0.12;
    const echo = ctx.createGain();
    echo.gain.value = 0.16;
    source.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    gain.connect(delay);
    delay.connect(echo);
    echo.connect(master);
    source.start(when, offset, Math.max(0, length - offset));
    this.track(source, [filter, gain, delay, echo]);
  }

  private track(source: AudioScheduledSourceNode, nodes: AudioNode[]): void {
    this.active.add(source);
    source.addEventListener('ended', () => {
      this.active.delete(source);
      for (const node of [source, ...nodes]) {
        try {
          node.disconnect();
        } catch {
          // Already disconnected.
        }
      }
    });
  }

  stopFallSounds(): void {
    this.generation += 1;
    this.testRequest += 1;
    for (const source of this.active) {
      try {
        source.stop();
      } catch {
        // Not started or already stopped.
      }
      try {
        source.disconnect();
      } catch {
        // Already disconnected.
      }
    }
    this.active.clear();
  }

  get activeSounds(): number {
    return this.active.size;
  }

  async testSound(): Promise<TestSoundResult> {
    const request = (this.testRequest += 1);
    const prefs = this.prefs.get();
    if (!prefs.sound || prefs.volume <= 0) return 'muted';
    this.unlock();
    const ctx = this.ctx;
    if (ctx === null) return 'unavailable';
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        return 'unavailable';
      }
    }
    const pending = this.buffers.get('gunshot');
    if (pending === undefined) return 'unavailable';
    const buffer = await pending;
    if (buffer === null) return 'unavailable';
    const now = this.prefs.get();
    if (this.disposed || request !== this.testRequest || this.ctx !== ctx) return 'unavailable';
    if (!now.sound || now.volume <= 0) return 'muted';
    if (ctx.state !== 'running' || !this.visible) return 'unavailable';
    this.playEnveloped(ctx, buffer, ctx.currentTime, 0.9, 0.002, 0.025, this.master as GainNode);
    return 'played';
  }

  dispose(): void {
    if (this.disposed) return;
    this.stopFallSounds();
    this.disposed = true;
    this.stopListening();
    if (this.music !== null) {
      this.music.pause();
      this.music.removeAttribute('src');
      this.music.load();
      this.music = null;
    }
    this.master?.disconnect();
    this.limiter?.disconnect();
    this.master = null;
    this.limiter = null;
    const ctx = this.ctx;
    this.ctx = null;
    this.buffers = new Map();
    if (ctx !== null && ctx.state !== 'closed') void ctx.close().catch(() => undefined);
  }
}
