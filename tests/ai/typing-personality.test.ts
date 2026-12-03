import { describe, expect, expectTypeOf, it } from 'vitest';
import type { TypingHabits } from '../../src/server/agents/contract.js';
import {
  CADENCES,
  HUMORS,
  PRESSURE_RESPONSES,
  SOCIAL_APPROACHES,
  TEMPERAMENTS,
  TYPICAL_LINES,
  WRITING_HABITS,
  generatePersonalities,
  personaSource,
} from '../../src/server/agents/personality.js';
import { MAX_TYPOS, fitLength, typeOut } from '../../src/server/agents/typing.js';
import { mulberry32 } from '../../src/shared/random.js';

const ZERO: TypingHabits = {
  shorthand: 0,
  typos: 0,
  dropsWords: 0,
  dropsLastDot: 0,
  stopsEarly: 0,
  silence: 0,
  cutOff: 0,
};
const NAMES = ['Ash', 'Birch', 'Cedar'];
const MODEL_LINE =
  'I think Cedar is a bot because he agreed with every single person today, and that is suspicious. Probably Dune too, to be honest.';

describe('personalities (05 section 7)', () => {
  it('are fresh and reproducible for a seed, and distinct temperaments within one game', () => {
    const first = generatePersonalities(8, mulberry32(42));
    const again = generatePersonalities(8, mulberry32(42));
    expect(again).toEqual(first);
    expect(generatePersonalities(8, mulberry32(43))).not.toEqual(first);
    const temperaments = first.map((persona) => TEMPERAMENTS.find((entry) => persona.vibe.startsWith(`${entry};`)));
    expect(temperaments.every((entry) => entry !== undefined)).toBe(true);
    expect(new Set(temperaments).size).toBe(8);
    expect(generatePersonalities(16, mulberry32(1)).map((p) => p.vibe.split(';')[0])).toHaveLength(16);
    expect(personaSource.create(0, mulberry32(1))).toEqual([]);
    expect(() => generatePersonalities(-1, mulberry32(1))).toThrow(RangeError);
  });

  it('use the documented list sizes and compose the vibe and style strings', () => {
    expect([TEMPERAMENTS, SOCIAL_APPROACHES, PRESSURE_RESPONSES, HUMORS, CADENCES, WRITING_HABITS, TYPICAL_LINES].map((l) => l.length)).toEqual([
      20, 12, 10, 8, 8, 10, 18,
    ]);
    const [persona] = generatePersonalities(1, mulberry32(7));
    expect(persona?.vibe).toMatch(
      /^.+; tend to .+; under pressure, .+\. For this individual, confidence is \d{1,3}\/100 \(cautious to assertive\), social warmth is \d{1,3}\/100 \(reserved to open\), and trust comes \d{1,3}\/100 easily \(slowly to readily\)\. These are tendencies, not obligations; the evidence and your team's goal still guide decisions$/,
    );
    expect(persona?.style).toMatch(
      /^.+; .+\. Humor: .+\. Talkativeness is \d{1,3}\/100 within the message limit \(minimal to conversational\), and emotional expressiveness is \d{1,3}\/100 \(restrained to open\)\. The kind of thing this player types, with X and Y as anyone's names: ("[^"]+"(, )?){4}\. Match this voice and this level of substance, in your own words\. Express the combination naturally, without mentioning scores, your profile, or adopting a catchphrase$/,
    );
    const quoted = [...(persona?.style.matchAll(/"([^"]+)"/g) ?? [])].map((m) => m[1]);
    expect(new Set(quoted).size).toBe(4);
    expect(quoted.every((line) => TYPICAL_LINES.includes(line as string))).toBe(true);
  });

  it('draw typing habits inside the documented ranges', () => {
    const personas = generatePersonalities(200, mulberry32(99));
    for (const { typing } of personas) {
      expect(Object.keys(typing)).not.toContain('lowercase');
      expect(Object.keys(typing)).not.toContain('capitalizes');
      expect(typing.shorthand).toBeGreaterThanOrEqual(0.05);
      expect(typing.shorthand).toBeLessThan(0.4);
      expect(typing.typos).toBeGreaterThanOrEqual(0.004);
      expect(typing.typos).toBeLessThan(0.032);
      expect(typing.dropsWords).toBeLessThan(0.12);
      expect(typing.dropsLastDot).toBeGreaterThanOrEqual(0.8);
      expect(typing.stopsEarly).toBeLessThan(0.15);
      expect(typing.silence).toBeGreaterThanOrEqual(0.03);
      expect(typing.silence).toBeLessThan(0.15);
      expect(typing.cutOff).toBe(0.02);
    }
  });

  it('have no case habits: TypingHabits has no lowercase or capitalizes (build/19)', () => {
    type CaseHabit = Extract<keyof TypingHabits, 'lowercase' | 'capitalizes'>;
    expectTypeOf<CaseHabit>().toEqualTypeOf<never>();
    expect(Object.keys(ZERO).sort()).toEqual(['cutOff', 'dropsLastDot', 'dropsWords', 'shorthand', 'silence', 'stopsEarly', 'typos']);
  });

  it('use colloquial writing habits and all-lowercase typical lines (build/19)', () => {
    expect(WRITING_HABITS.some((habit) => habit.includes('second language'))).toBe(false);
    for (const line of TYPICAL_LINES) {
      expect(line.replace(/[XY]/g, '')).toBe(line.replace(/[XY]/g, '').toLowerCase());
      expect(line).not.toContain(' read');
    }
  });
});

describe('typeOut (05 section 11)', () => {
  const type = (text: string, habits: Partial<TypingHabits>, seed = 1, names = NAMES) =>
    typeOut(text, { ...ZERO, ...habits }, names, mulberry32(seed));

  it('strips punctuation, lowercases, and leaves a plain message alone with zero habits', () => {
    expect(type(MODEL_LINE, {})).toBe(
      'i think cedar is a bot because he agreed with every single person today and that is suspicious. probably dune too to be honest.',
    );
    expect(type("don't  panic!!", {})).toBe('dont panic');
    expect(type('   ', {})).toBe('');
  });

  it('applies shorthand, longest phrases first, and never invents text', () => {
    const out = type('i do not know. to be honest you are right now kind of sure because people are suspicious', { shorthand: 1 });
    expect(out).toBe('idk. tbh ur rn kinda sure bc ppl are sus');
    expect(type('I am sure you cannot', { shorthand: 1 })).toBe('im sure u cant');
  });

  it('stops early at the first single dot followed by a space', () => {
    expect(type('first thing here. second thing there. third', { stopsEarly: 1 })).toBe('first thing here.');
    expect(type('wait... what is that. then more', { stopsEarly: 1 })).toBe('wait... what is that.');
    expect(type('no dot at all', { stopsEarly: 1 })).toBe('no dot at all');
  });

  it('drops small words and the verb after a question word', () => {
    expect(type('why is the quiet one a bot', { dropsWords: 1 })).toBe('why quiet one bot');
    expect(type('who are the people', { dropsWords: 1 })).toBe('who people');
  });

  it('always lowercases and handles the final dot', () => {
    expect(type('Ash Is Quiet.', {})).toBe('ash is quiet.');
    expect(type('ASH is quiet', {})).toBe('ash is quiet');
    expect(type('ash is quiet.', { dropsLastDot: 1 })).toBe('ash is quiet');
    expect(type('ash is quiet...', { dropsLastDot: 1 })).toBe('ash is quiet...');
  });

  it('makes at most two typos, never in names or the first letter, and keeps short words', () => {
    for (let seed = 1; seed <= 100; seed += 1) {
      const out = type('Cedar keeps defending Birch while everybody else stays quiet today', { typos: 1 }, seed);
      const words = out.split(' ');
      expect(words[0]).toBe('cedar');
      expect(words[3]).toBe('birch');
      const original = 'cedar keeps defending birch while everybody else stays quiet today'.split(' ');
      const changed = words.filter((word, index) => word !== original[index]).length;
      expect(changed).toBeLessThanOrEqual(MAX_TYPOS);
      expect(words.length).toBe(original.length);
      words.forEach((word, index) => {
        expect(word[0]?.toLowerCase()).toBe((original[index] as string)[0]?.toLowerCase());
      });
    }
  });

  it('cuts a message of 6 or more words at 45 to 85 percent, and leaves short ones whole', () => {
    const text = 'one two three four five six seven eight nine ten';
    for (let seed = 1; seed <= 50; seed += 1) {
      const out = type(text, { cutOff: 1 }, seed);
      expect(out.length).toBeGreaterThanOrEqual(Math.floor(text.length * 0.45) - 1);
      expect(out.length).toBeLessThanOrEqual(Math.floor(text.length * 0.85));
      expect(text.startsWith(out)).toBe(true);
    }
    expect(type('only five words in here', { cutOff: 1 })).toBe('only five words in here');
  });

  it('is reproducible for a seed and differs across seeds', () => {
    const habits = { shorthand: 0.3, typos: 0.03, dropsWords: 0.1, stopsEarly: 0.1, cutOff: 0.02 };
    expect(type(MODEL_LINE, habits, 5)).toBe(type(MODEL_LINE, habits, 5));
    const outputs = new Set(Array.from({ length: 40 }, (_, seed) => type(MODEL_LINE, habits, seed + 1)));
    expect(outputs.size).toBeGreaterThan(5);
  });

  it('never returns an upper-case letter, over many seeds and mixed-case input (build/19)', () => {
    const inputs = [MODEL_LINE, 'ASH Is QUIET. Birch Knows WHY', 'Cedar, You Are LYING!', 'I Am Not Sure About Dune Or Ember'];
    const habits = { shorthand: 0.3, typos: 0.03, dropsWords: 0.1, dropsLastDot: 0.9, stopsEarly: 0.1, cutOff: 0.02 };
    for (let seed = 1; seed <= 300; seed += 1) {
      for (const input of inputs) {
        const out = type(input, habits, seed);
        expect(out).toBe(out.toLowerCase());
        expect(/\p{Lu}/u.test(out)).toBe(false);
      }
    }
  });

  it('matches the configured cut-off and typo rates over seeded inputs', () => {
    const text = 'cedar voted birch the second birch went after him thats payback not a read';
    let cut = 0;
    let typoWords = 0;
    let candidateWords = 0;
    const runs = 4000;
    for (let seed = 1; seed <= runs; seed += 1) {
      const out = typeOut(text, { ...ZERO, cutOff: 0.02, typos: 0.032 }, ['cedar', 'birch'], mulberry32(seed));
      if (out.length < text.length - 5) {
        cut += 1;
      }
      const words = out.split(' ');
      const original = text.split(' ');
      original.forEach((word, index) => {
        if (index < words.length - 1 && /^[a-z]{4,}$/.test(word) && word !== 'cedar' && word !== 'birch') {
          candidateWords += 1;
          if (words[index] !== word) typoWords += 1;
        }
      });
    }
    expect(cut / runs).toBeGreaterThan(0.005);
    expect(cut / runs).toBeLessThan(0.05);
    expect(typoWords / candidateWords).toBeGreaterThan(0.015);
    expect(typoWords / candidateWords).toBeLessThan(0.05);
  });
});

describe('fitLength (05 section 11, ice breaker budget)', () => {
  it('leaves text that fits untouched', () => {
    expect(fitLength('i had pasta. it was fine', 40)).toBe('i had pasta. it was fine');
    expect(fitLength('abcd', 4)).toBe('abcd');
  });

  it('ends at the last complete sentence when that keeps at least half the budget', () => {
    const text = 'i had pasta yesterday. it was fine but the sauce was way too salty for me honestly';
    expect(fitLength(text, 40)).toBe('i had pasta yesterday.');
  });

  it('cuts at the last space when the sentence would keep too little', () => {
    expect(fitLength('ok. i had pasta with way too much salt in it again', 30)).toBe('ok. i had pasta with way too');
    expect(fitLength('pasta with way too much salt again', 20)).toBe('pasta with way too');
    expect(fitLength('abcd efgh', 4)).toBe('abcd');
  });

  it('cuts plainly only when there is no space, and counts code points', () => {
    expect(fitLength('abcdefghij', 4)).toBe('abcd');
    expect(fitLength('😀😀😀 abc', 3)).toBe('😀😀😀');
    expect(fitLength('   abcdef', 2)).not.toBe('');
  });

  it('never cuts mid-word when a space exists inside the limit', () => {
    const rng = mulberry32(9);
    const vocab = ['pasta', 'ok', 'honestly', 'the', 'sauce', 'was', 'salty.', 'i', 'cooked', 'it', 'myself.'];
    for (let run = 0; run < 300; run += 1) {
      const words = Array.from({ length: 5 + Math.floor(rng() * 40) }, () => vocab[Math.floor(rng() * vocab.length)] as string);
      const text = words.join(' ');
      const max = 40 + Math.floor(rng() * 161);
      const out = fitLength(text, max);
      expect(out.length).toBeGreaterThan(0);
      expect(out.length).toBeLessThanOrEqual(max);
      expect(text.startsWith(out)).toBe(true);
      if (out.length < text.length) {
        expect(text[out.length]).toBe(' ');
      }
    }
  });
});