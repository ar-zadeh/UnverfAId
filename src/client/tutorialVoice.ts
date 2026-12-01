/// <reference types="vite/client" />
// Read-aloud for the practice lesson cards (build/12 sections 8.1, 13.2 and 13.3). Each card has a
// pre-recorded clip in assets/tutorial-voice; the manifest stores the exact words of every clip and
// when each word starts, and a clip plays only when those words still match the card. A missing or
// stale clip is silence, never an error. Only the tutorial's own voice button turns the voice on and
// off (stored under `aah.tutorialVoice`), and its speed pill sets the reading speed
// (`aah.tutorialVoiceRate`). The main menu's Sound on/off mutes the music and effects, never the
// voice; the volume slider sets how loud the voice reads but cannot silence it (build/12 section 20).
// The audio element is created on the first clip, so loading this module touches no DOM.

import { PREFERENCES_KEY, parsePreferences, type Preferences } from './preferences.js';
import { SafeStorage, type StorageLike } from './platform.js';
import { cueWord } from './tutorialLessons.js';

export const TUTORIAL_VOICE_KEY = 'aah.tutorialVoice';
export const TUTORIAL_VOICE_RATE_KEY = 'aah.tutorialVoiceRate';
export const VOICE_RATES = Object.freeze([1, 1.25, 1.5] as const);
/** The quietest the volume slider makes the voice: a slider at 0 must not silence a voice that is switched on. */
export const VOICE_MIN_VOLUME = 0.2;

/** The voice's loudness for the game's volume setting (0 to 1): the setting itself, never below VOICE_MIN_VOLUME. */
export function voiceVolume(volume: number): number {
  return Number.isFinite(volume) ? Math.min(1, Math.max(VOICE_MIN_VOLUME, volume)) : 1;
}

/** A clip that was asked for but has not started yet counts as starting for this long. */
const START_GRACE_MS = 2000;

export interface VoiceManifest {
  voice: string;
  model: string;
  /** `words` holds the start time in seconds of each space-separated word of `text`. */
  clips: Record<string, { text: string; file: string; words?: number[] }>;
}

const MANIFESTS = import.meta.glob<VoiceManifest>('./assets/tutorial-voice/manifest.json', { eager: true, import: 'default' });
const CLIP_URLS = import.meta.glob<string>('./assets/tutorial-voice/*.mp3', { eager: true, query: '?url', import: 'default' });

/** The recorded manifest, or an empty one when it is missing. */
export const VOICE_MANIFEST: VoiceManifest = Object.values(MANIFESTS)[0] ?? { voice: '', model: '', clips: {} };

function clipUrl(file: string): string | undefined {
  return CLIP_URLS[`./assets/tutorial-voice/${file}`];
}

/** The game's preferences the voice reads: only the volume level. The sound on/off setting is not the voice's. */
export interface VoicePrefs {
  get(): Readonly<Pick<Preferences, 'volume'>>;
  onChange(listener: () => void): () => void;
}

export interface TutorialVoiceOptions {
  /** Where the on/off choice and the speed are kept. Defaults to the browser's local storage. */
  storage?: SafeStorage;
  /** The game's volume setting. Defaults to the stored preferences, read on each clip. */
  prefs?: VoicePrefs;
  /** Creates the audio element. Defaults to `new Audio()`. */
  createAudio?: () => HTMLAudioElement;
}

function browserStorage(): StorageLike | null {
  try {
    return (globalThis as { localStorage?: StorageLike }).localStorage ?? null;
  } catch {
    return null;
  }
}

function clockNow(): number {
  return globalThis.performance?.now() ?? Date.now();
}

interface Reading {
  clip: string;
  asked: number;
  playing: boolean;
}

export class TutorialVoice {
  private muted: boolean;
  private speed: number;
  private wanted: { clip: string; text: string } | null = null;
  private reading: Reading | null = null;
  private audio: HTMLAudioElement | null = null;
  private readonly storage: SafeStorage;
  private readonly prefs: VoicePrefs;

  constructor(
    private readonly onSpeaking?: (speaking: boolean) => void,
    private readonly options: TutorialVoiceOptions = {},
  ) {
    this.storage = options.storage ?? new SafeStorage(browserStorage());
    const storage = this.storage;
    this.prefs = options.prefs ?? {
      get: () => parsePreferences(storage.get(PREFERENCES_KEY), false),
      onChange: () => () => undefined,
    };
    this.muted = this.storage.get(TUTORIAL_VOICE_KEY) === 'off';
    const stored = Number(this.storage.get(TUTORIAL_VOICE_RATE_KEY));
    this.speed = (VOICE_RATES as readonly number[]).includes(stored) ? stored : 1;
    this.prefs.onChange(() => this.preferencesChanged());
  }

  get enabled(): boolean {
    return !this.muted;
  }

  /** The reading speed, one of VOICE_RATES. */
  get rate(): number {
    return this.speed;
  }

  say(clip: string, text: string): void {
    this.wanted = { clip, text };
    this.reading = null;
    this.audio?.pause();
    this.play();
  }

  stop(): void {
    this.wanted = null;
    this.reading = null;
    this.audio?.pause();
  }

  toggle(): boolean {
    this.muted = !this.muted;
    this.storage.set(TUTORIAL_VOICE_KEY, this.muted ? 'off' : 'on');
    if (this.muted) {
      this.reading = null;
      this.audio?.pause();
    } else {
      this.play();
    }
    return this.enabled;
  }

  /** Steps to the next reading speed, stores it, and applies it to the clip that is playing. */
  cycleRate(): number {
    const index = (VOICE_RATES as readonly number[]).indexOf(this.speed);
    this.speed = VOICE_RATES[(index + 1) % VOICE_RATES.length] ?? 1;
    this.storage.set(TUTORIAL_VOICE_RATE_KEY, String(this.speed));
    if (this.audio !== null) this.audio.playbackRate = this.speed;
    return this.speed;
  }

  /**
   * Where the voice is in `clip`, in seconds: the playback time while it plays, 0 while it is still
   * starting (for up to two seconds), and null otherwise. Null means "do not wait for the voice".
   */
  position(clip: string): number | null {
    const reading = this.reading;
    if (reading === null || reading.clip !== clip || this.audio === null) return null;
    if (reading.playing) return this.audio.currentTime;
    return clockNow() - reading.asked <= START_GRACE_MS ? 0 : null;
  }

  /** When the voice says `phrase` in `clip`, in seconds, or null when the clip, its timings or the phrase are missing. */
  cueAt(clip: string, phrase: string): number | null {
    const entry = VOICE_MANIFEST.clips[clip];
    if (entry === undefined || entry.words === undefined) return null;
    const index = cueWord(entry.text, phrase);
    if (index < 0) return null;
    return entry.words[index] ?? null;
  }

  private play(): void {
    const wanted = this.wanted;
    if (wanted === null || this.muted) return;
    const entry = VOICE_MANIFEST.clips[wanted.clip];
    if (entry === undefined || entry.text !== wanted.text) return;
    const url = clipUrl(entry.file);
    if (url === undefined) return;
    const audio = this.element();
    if (audio === null) return;
    const reading: Reading = { clip: wanted.clip, asked: clockNow(), playing: false };
    this.reading = reading;
    try {
      if (audio.getAttribute('src') !== url) audio.src = url;
      audio.currentTime = 0;
      audio.volume = voiceVolume(this.prefs.get().volume);
      audio.playbackRate = this.speed;
      void Promise.resolve(audio.play()).catch(() => {
        // Swapping clips rejects the previous request; only this call's own reading ends here.
        if (this.reading === reading) this.reading = null;
      });
    } catch {
      // A clip that cannot play is silence.
      if (this.reading === reading) this.reading = null;
    }
  }

  private element(): HTMLAudioElement | null {
    if (this.audio !== null) return this.audio;
    try {
      const audio = this.options.createAudio?.() ?? new Audio();
      audio.preload = 'auto';
      audio.addEventListener('playing', () => {
        if (this.reading !== null) this.reading.playing = true;
        this.onSpeaking?.(true);
      });
      audio.addEventListener('pause', () => {
        // A swap pauses the old clip and starts the new one at once; its late pause is not the end.
        if (!audio.paused) return;
        this.reading = null;
        this.onSpeaking?.(false);
      });
      for (const type of ['ended', 'error']) {
        audio.addEventListener(type, () => {
          this.reading = null;
          this.onSpeaking?.(false);
        });
      }
      this.audio = audio;
    } catch {
      return null;
    }
    return this.audio;
  }

  /** A new volume applies to the clip that is playing. Turning the game's sound off does not stop the voice. */
  private preferencesChanged(): void {
    if (this.audio !== null) this.audio.volume = voiceVolume(this.prefs.get().volume);
  }
}
