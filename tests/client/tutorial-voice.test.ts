// Read-aloud clips for the practice lesson cards (build/12 sections 4 and 8).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BASIC_LESSONS } from '../../src/client/tutorialGame.js';
import { FOUND_HTML, LESSONS, cueWord, spokenText, voiceLines } from '../../src/client/tutorialLessons.js';

const DIR = path.resolve('src/client/assets/tutorial-voice');
const manifest = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8')) as {
  voice: string;
  model: string;
  clips: Record<string, { text: string; file: string; words?: number[] }>;
};
const OPTIONAL = ['guardian', 'guardian_run', 'guardian_result', 'infiltrator', 'infiltrator_run', 'infiltrator_result'];

describe('tutorial voice', () => {
  it('voiceLines covers every step plus environment_found and contains no markup', () => {
    const lines = voiceLines();
    expect(Object.keys(lines).sort()).toEqual([...BASIC_LESSONS, ...OPTIONAL, 'environment_found'].sort());
    expect(Object.keys(LESSONS).sort()).toEqual([...BASIC_LESSONS, ...OPTIONAL].sort());
    for (const [clip, text] of Object.entries(lines)) {
      expect(text, clip).not.toMatch(/[<>&]/);
      expect(text.length, clip).toBeGreaterThan(20);
      expect(text, clip).toBe(text.trim());
      expect(text, clip).not.toMatch(/\s{2}/);
    }
    expect(lines.environment_found).toBe(spokenText(FOUND_HTML));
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
      expect(entry.file, clip).toMatch(new RegExp(`^${clip}-[0-9a-f]{8}\\.mp3$`));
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
    expect(cued.map(([step]) => step).sort()).toEqual(['accuse', 'compose', 'defence', 'environment', 'guardian', 'infiltrator', 'thumbs_down', 'thumbs_up']);
    for (const [step, lesson] of cued) expect(cueWord(spokenText(lesson.html), lesson.cue as string), step).toBeGreaterThanOrEqual(0);

    const glowing = Object.entries(LESSONS).filter(([, lesson]) => lesson.glow !== undefined);
    expect(glowing.map(([step]) => step)).toEqual(['thumbs_up', 'message_result', 'defence_read', 'defence_result']);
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
});
