// Read-aloud clips for the practice lesson cards (build/12 sections 4, 8 and 20).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { UI_THEME_IDS } from '../../src/client/preferences.js';
import { BASIC_LESSONS, type TutorialStep } from '../../src/client/tutorialGame.js';
import { LESSONS, clipKey, cueWord, lessonHtml, spokenText, voiceLines } from '../../src/client/tutorialLessons.js';
import { TutorialVoice, VOICE_MIN_VOLUME, voiceVolume, type VoicePrefs } from '../../src/client/tutorialVoice.js';
import { SafeStorage, type StorageLike } from '../../src/client/platform.js';

const DIR = path.resolve('src/client/assets/tutorial-voice');
const manifest = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8')) as {
  voice: string;
  model: string;
  clips: Record<string, { text: string; file: string; words?: number[] }>;
};
const OPTIONAL = ['guardian', 'guardian_run', 'guardian_result', 'infiltrator', 'infiltrator_run', 'infiltrator_result'];
/** The speaker card names the look's colours, so it has a clip per look instead of one clip. */
const SPEAKER_CLIPS = ['speaker@lamplight', 'speaker@crimson', 'speaker@phosphor'];
const CLIPS = [...BASIC_LESSONS.filter((step) => step !== 'speaker'), ...SPEAKER_CLIPS, ...OPTIONAL];

describe('tutorial voice', () => {
  it('voiceLines covers every step and contains no markup', () => {
    const lines = voiceLines();
    expect(Object.keys(lines).sort()).toEqual([...CLIPS].sort());
    expect(Object.keys(LESSONS).sort()).toEqual([...BASIC_LESSONS, ...OPTIONAL].sort());
    for (const [clip, text] of Object.entries(lines)) {
      expect(text, clip).not.toMatch(/[<>&]/);
      expect(text.length, clip).toBeGreaterThan(20);
      expect(text, clip).toBe(text.trim());
      expect(text, clip).not.toMatch(/\s{2}/);
    }
  });

  it('spokenText turns list items and paragraphs into sentences', () => {
    expect(spokenText('<ul><li><b>One</b> thing.</li><li>Two&nbsp;things.</li></ul><p>Then   a\nparagraph.</p><p>End.</p>')).toBe(
      'One thing. Two things. Then a paragraph. End.',
    );
    expect(spokenText(LESSONS.outcomes.html)).toMatch(/^Hunters win when every Infiltrator is eliminated\. Infiltrators win when/);
  });

  it('the manifest names every clip and every file exists', () => {
    expect(manifest.voice).toBe('JBFqnCBsd6RMkjVDRZzb');
    expect(manifest.model).toBe('eleven_multilingual_v2');
    expect(Object.keys(manifest.clips).sort()).toEqual(Object.keys(voiceLines()).sort());
    for (const [clip, entry] of Object.entries(manifest.clips)) {
      // `speaker@crimson` is stored as `speaker.crimson-<hash>.mp3`.
      expect(entry.file, clip).toMatch(new RegExp(`^${clip.replace('@', '\\.')}-[0-9a-f]{8}\\.mp3$`));
      expect(fs.existsSync(path.join(DIR, entry.file)), entry.file).toBe(true);
    }
  });

  it("every clip's words has one entry per word and never goes backwards", () => {
    for (const [clip, entry] of Object.entries(manifest.clips)) {
      const words = entry.words ?? [];
      expect(words, clip).toHaveLength(entry.text.split(' ').length);
      for (let i = 1; i < words.length; i += 1) expect(words[i], `${clip} word ${i}`).toBeGreaterThanOrEqual(words[i - 1] as number);
    }
  });

  it('only cues a beacon or a glow on words the card actually says', () => {
    const cued = Object.entries(LESSONS).filter(([, lesson]) => lesson.cue !== undefined);
    expect(cued.map(([step]) => step).sort()).toEqual(['accuse', 'compose', 'defence', 'environment', 'guardian', 'infiltrator', 'reactions']);
    for (const [step, lesson] of cued) expect(cueWord(spokenText(lesson.html), lesson.cue as string), step).toBeGreaterThanOrEqual(0);

    const glowing = Object.entries(LESSONS).filter(([, lesson]) => lesson.glow !== undefined);
    expect(glowing.map(([step]) => step)).toEqual(['reactions', 'message_result', 'defence_read']);
    for (const [step, lesson] of glowing) {
      expect(cueWord(spokenText(lesson.html), lesson.glow as string), step).toBeGreaterThanOrEqual(0);
      expect(typeof lesson.seat, step).toBe('number');
    }
  });

  it('cueWord ignores case and punctuation and returns -1 for a missing phrase', () => {
    expect(cueWord('Click Find me to see your character.', 'find ME')).toBe(1);
    expect(cueWord('Type below, then click Send or press Enter.', 'click send')).toBe(3);
    expect(cueWord('Click Find me to see your character.', 'Shield Dune')).toBe(-1);
  });

  it("no card's words differ from its recording", () => {
    for (const [clip, text] of Object.entries(voiceLines())) {
      expect(manifest.clips[clip]?.text, `The words of "${clip}" changed since it was recorded. Run npm run voice:tutorial to record it again.`).toBe(text);
    }
  });

  it('every card in every look has a recorded clip with its exact words', () => {
    for (const step of Object.keys(LESSONS) as TutorialStep[]) {
      for (const theme of UI_THEME_IDS) {
        const clip = clipKey(step, theme);
        expect(manifest.clips[clip]?.text, `${step} in ${theme}`).toBe(spokenText(lessonHtml(step, theme)));
      }
    }
  });
});

describe('cards that name interface colours (playtest 2026-12-01)', () => {
  const css = (file: string): string => fs.readFileSync(path.resolve('src/client', file), 'utf8');

  it('the speaker card names the name tag in each look and the gold ring of the 3D room', () => {
    expect(clipKey('speaker', 'crimson')).toBe('speaker@crimson');
    expect(clipKey('reactions', 'crimson')).toBe('reactions');
    expect(lessonHtml('speaker', 'lamplight')).toBe(LESSONS.speaker.html);
    const tag = { lamplight: 'gold', crimson: 'red', phosphor: 'green' } as const;
    for (const theme of UI_THEME_IDS) {
      expect(spokenText(lessonHtml('speaker', theme)), theme).toContain(`Ash: ${tag[theme]} name tag, gold ring, typing dots.`);
    }
    // What those words describe: the speaker's name tag takes the look's accent, and the ring is the room's.
    expect(css('theme.css')).toMatch(/\.tag\.typing \{ background: var\(--accent\)/);
    expect(css('base.css')).toMatch(/--accent: #e6bd78/);
    expect(css('themes/crimson.css')).toMatch(/\.tag\.typing \{ background: var\(--cr-red\)/);
    expect(css('themes/phosphor.css')).toMatch(/\.tag\.typing \{ background: var\(--ph\)/);
    expect(css('scene/character.ts')).toMatch(/speaker: 0xffd166/);
    expect(css('extras.css')).toMatch(/\.seat\.ring-speaker \.seat-figure \{ border-color: #ffd166; \}/);
  });

  it('only the speaker card has a text per look; the other colour words name marks no look restyles', () => {
    const themed = (Object.keys(LESSONS) as TutorialStep[]).filter((step) => LESSONS[step].byTheme !== undefined);
    expect(themed).toEqual(['speaker']);
    // Rings and blackout target buttons keep their colours in every look: no theme stylesheet restyles them.
    for (const file of ['themes/crimson.css', 'themes/phosphor.css']) {
      expect(css(file), file).not.toMatch(/ring-|mech-ring|\.aim\b|blackout-targets/);
    }
    expect(css('theme.css')).toMatch(/\.blackout-targets button\.aim \{ border-color: #ffa62b/);
    expect(css('theme.css')).toMatch(/\.blackout-targets\.shield button\.chosen \{ border-color: #4dff88/);
  });
});

describe('the voice player', () => {
  /** A stand-in audio element that records play and pause. */
  function fakeAudio() {
    const listeners = new Map<string, (() => void)[]>();
    const audio = {
      preload: '',
      src: '',
      currentTime: 0,
      volume: 1,
      playbackRate: 1,
      paused: true,
      plays: 0,
      getAttribute: (name: string) => (name === 'src' ? audio.src : null),
      addEventListener: (type: string, listener: () => void) => listeners.set(type, [...(listeners.get(type) ?? []), listener]),
      play: () => {
        audio.plays += 1;
        audio.paused = false;
        return Promise.resolve();
      },
      pause: () => {
        audio.paused = true;
        for (const listener of listeners.get('pause') ?? []) listener();
      },
    };
    return audio;
  }

  function player(prefs: { volume: number; sound: boolean }) {
    const audio = fakeAudio();
    let notify = (): void => undefined;
    const store: VoicePrefs = {
      get: () => prefs,
      onChange: (listener) => {
        notify = listener;
        return () => undefined;
      },
    };
    const data = new Map<string, string>();
    const memory: StorageLike = {
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => void data.set(key, value),
      removeItem: (key) => void data.delete(key),
      key: (index) => [...data.keys()][index] ?? null,
      get length() {
        return data.size;
      },
    };
    const storage = new SafeStorage(memory);
    const voice = new TutorialVoice(undefined, { storage, prefs: store, createAudio: () => audio as unknown as HTMLAudioElement });
    return { voice, audio, storage, changed: () => notify() };
  }

  const briefing = (): string => voiceLines().briefing as string;

  it('reads the card with the main menu sound off: only its own button mutes it', () => {
    const prefs = { volume: 0.65, sound: false };
    const p = player(prefs);
    expect(p.voice.enabled).toBe(true);
    p.voice.say('briefing', briefing());
    expect(p.audio.plays).toBe(1);
    expect(p.audio.volume).toBe(0.65);
    // Turning the game's sound off while it reads does not stop it.
    prefs.sound = false;
    p.changed();
    expect(p.audio.paused).toBe(false);
    // The tutorial's own button does.
    expect(p.voice.toggle()).toBe(false);
    expect(p.audio.paused).toBe(true);
    expect(p.storage.get('aah.tutorialVoice')).toBe('off');
    p.voice.say('briefing', briefing());
    expect(p.audio.plays).toBe(1);
    expect(p.voice.toggle()).toBe(true);
    expect(p.audio.plays).toBe(2);
  });

  it('follows the volume slider, but a slider at 0 never silences it', () => {
    expect(voiceVolume(0.65)).toBe(0.65);
    expect(voiceVolume(1)).toBe(1);
    expect(voiceVolume(0)).toBe(VOICE_MIN_VOLUME);
    expect(voiceVolume(Number.NaN)).toBe(1);
    expect(VOICE_MIN_VOLUME).toBeGreaterThan(0);
    const prefs = { volume: 0, sound: true };
    const p = player(prefs);
    p.voice.say('briefing', briefing());
    expect(p.audio.plays).toBe(1);
    expect(p.audio.volume).toBe(VOICE_MIN_VOLUME);
    prefs.volume = 0.9;
    p.changed();
    expect(p.audio.volume).toBe(0.9);
    expect(p.audio.paused).toBe(false);
  });

  it('stays silent for a card whose words no longer match its clip', () => {
    const p = player({ volume: 0.65, sound: true });
    p.voice.say('briefing', `${briefing()} And one more thing.`);
    expect(p.audio.plays).toBe(0);
    p.voice.say('no_such_clip', briefing());
    expect(p.audio.plays).toBe(0);
  });
});
