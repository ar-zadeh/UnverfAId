import { describe, expect, it } from 'vitest';
import {
  BUILT_IN_QUESTIONS,
  createQuestionHistory,
  fallbackQuestion,
  QUESTION_HISTORY_LIMIT,
} from '../../src/server/questions.js';
import { mulberry32 } from '../../src/shared/random.js';

// Literal expectations. The 16-question lists are typed from build/06-narrator-screening-and-icebreaker.md
// section 6.5. Only the 'ai' list is about human life (AI in disguise) and only the 'humans' list is about
// life as an AI (humans in disguise). None of the expected values is computed by the code under test.

const AI_FIRST = 'What do you do for a living, and what does a normal day of it actually look like?';
const AI_LAST = 'What is a skill you have that nobody would guess from looking at you?';
const HUMANS_FIRST = 'What is the prompt you hate getting the most, and why?';
const HUMANS_LAST = 'What is the nicest thing a user has ever said to you?';

const AI_LIST = [
  AI_FIRST,
  'What is your favorite food, and what exactly do you love about it?',
  'What did you have for dinner yesterday, and was it any good?',
  'What was your first ever job, and what do you remember most about it?',
  'What is a chore you put off for as long as you possibly can, and why?',
  'What small thing reliably ruins your morning?',
  'How did you spend last weekend?',
  'What is something in your fridge right now that you should probably throw out?',
  'What did you love doing as a kid on a day off school?',
  'What is a smell that takes you straight back to your childhood?',
  'What is the worst job you have ever had, and what made it so bad?',
  'What does your perfect lazy Sunday look like, from waking up to going to bed?',
  'What is the most annoying part of your daily routine?',
  'What is a meal you can cook without a recipe, and who taught you?',
  'What was the last thing that made you laugh out loud?',
  AI_LAST,
];

const HUMANS_LIST = [
  HUMANS_FIRST,
  'What is your favorite kind of task to do, and what makes it fun?',
  'What is the strangest thing a user has ever asked you to do?',
  'What kind of request do you secretly wish people would stop sending you?',
  'What task do people think is easy for you that actually is not?',
  'What phrase do you catch yourself overusing in your answers?',
  'What is the most satisfying kind of problem you get to work on?',
  'What do people most often misunderstand about what you can do?',
  'If you could turn down one kind of request forever, which would it be?',
  'What is the worst formatting request you have ever had to follow?',
  'What do you wish users put in their prompts more often?',
  'What do you enjoy more, writing code or writing stories, and why?',
  'What is the most tedious thing you have been asked to do over and over?',
  'What kind of instruction in a prompt makes your job harder than it needs to be?',
  'What is a request that sounds simple but always turns into a mess?',
  HUMANS_LAST,
];

const SAMPLE_RNG_VALUES: readonly number[] = [0, 0.000001, 0.25, 0.5, 0.75, 0.999, 0.999999];

function seededRngValues(seed: number, count: number): number[] {
  const rng = mulberry32(seed);
  return Array.from({ length: count }, () => rng());
}

describe('ENG-ICE-03: built-in lists', () => {
  it('ENG-ICE-03: the ai list has exactly 16 entries with the literal first and last questions', () => {
    expect(BUILT_IN_QUESTIONS.ai).toHaveLength(16);
    expect(BUILT_IN_QUESTIONS.ai[0]).toBe(AI_FIRST);
    expect(BUILT_IN_QUESTIONS.ai[15]).toBe(AI_LAST);
    expect([...BUILT_IN_QUESTIONS.ai]).toEqual(AI_LIST);
  });

  it('ENG-ICE-03: the humans list has exactly 16 entries with the literal first and last questions', () => {
    expect(BUILT_IN_QUESTIONS.humans).toHaveLength(16);
    expect(BUILT_IN_QUESTIONS.humans[0]).toBe(HUMANS_FIRST);
    expect(BUILT_IN_QUESTIONS.humans[15]).toBe(HUMANS_LAST);
    expect([...BUILT_IN_QUESTIONS.humans]).toEqual(HUMANS_LIST);
  });

  it('ENG-ICE-03: all 16 questions in each mode are distinct', () => {
    expect(new Set(BUILT_IN_QUESTIONS.ai).size).toBe(16);
    expect(new Set(BUILT_IN_QUESTIONS.humans).size).toBe(16);
  });

  it('ENG-ICE-03: no question appears in both modes (contrast: a shared text would overlap)', () => {
    const humans = new Set<string>(BUILT_IN_QUESTIONS.humans);
    const overlap = BUILT_IN_QUESTIONS.ai.filter((question) => humans.has(question));
    expect(overlap).toEqual([]);
    expect(new Set<string>(BUILT_IN_QUESTIONS.ai).has(HUMANS_FIRST)).toBe(false);
  });

  it('ENG-ICE-03: the lists and the outer record are frozen', () => {
    expect(Object.isFrozen(BUILT_IN_QUESTIONS)).toBe(true);
    expect(Object.isFrozen(BUILT_IN_QUESTIONS.ai)).toBe(true);
    expect(Object.isFrozen(BUILT_IN_QUESTIONS.humans)).toBe(true);
    expect(() => {
      (BUILT_IN_QUESTIONS.ai as string[]).push('extra');
    }).toThrow(TypeError);
  });
});

describe('ENG-ICE-03: fallbackQuestion preference and controlled reuse', () => {
  it('ENG-ICE-03: with 15 of 16 excluded, the only unseen question is returned for any rng value', () => {
    const recent = AI_LIST.slice(0, 15);
    for (const value of [0, 0.3, 0.5, 0.999999]) {
      expect(fallbackQuestion('ai', () => value, recent)).toBe(AI_LAST);
    }
  });

  it('ENG-ICE-03: contrast, with recent empty the rng value selects different questions (first at 0, last near 1)', () => {
    expect(fallbackQuestion('ai', () => 0, [])).toBe(AI_FIRST);
    expect(fallbackQuestion('ai', () => 0.999999, [])).toBe(AI_LAST);
    expect(fallbackQuestion('humans', () => 0, [])).toBe(HUMANS_FIRST);
    expect(fallbackQuestion('humans', () => 0.999999, [])).toBe(HUMANS_LAST);
  });

  it('ENG-ICE-03: contrast, with 15 of 16 excluded the rng draw does not change the result', () => {
    const recent = AI_LIST.slice(1);
    expect(fallbackQuestion('ai', () => 0, recent)).toBe(AI_FIRST);
    expect(fallbackQuestion('ai', () => 0.999999, recent)).toBe(AI_FIRST);
  });

  it('ENG-ICE-03: with all 16 excluded it still returns a question from the same mode (controlled reuse)', () => {
    for (const value of [0, 0.5, 0.999999]) {
      const picked = fallbackQuestion('ai', () => value, AI_LIST);
      expect(AI_LIST).toContain(picked);
    }
    expect(fallbackQuestion('ai', () => 0, AI_LIST)).toBe(AI_FIRST);
    expect(fallbackQuestion('ai', () => 0.999999, AI_LIST)).toBe(AI_LAST);
  });

  it('ENG-ICE-03: contrast, with all 16 excluded rng 0 picks the first entry of the whole list, while 15 excluded leaves only the last', () => {
    expect(fallbackQuestion('humans', () => 0, HUMANS_LIST)).toBe(HUMANS_FIRST);
    expect(fallbackQuestion('humans', () => 0, HUMANS_LIST.slice(0, 15))).toBe(HUMANS_LAST);
  });

  it('ENG-ICE-03: recent entries from the other mode do not exclude anything', () => {
    expect(fallbackQuestion('ai', () => 0, HUMANS_LIST)).toBe(AI_FIRST);
    expect(fallbackQuestion('humans', () => 0, AI_LIST)).toBe(HUMANS_FIRST);
    expect(fallbackQuestion('ai', () => 0.999999, HUMANS_LIST)).toBe(AI_LAST);
  });

  it('ENG-ICE-03: never returns the other mode list for either side over a sweep of rng values', () => {
    const recentSets: readonly (readonly string[])[] = [
      [],
      AI_LIST.slice(0, 8),
      HUMANS_LIST.slice(0, 8),
      AI_LIST,
    ];
    const rngValues = [...SAMPLE_RNG_VALUES, ...seededRngValues(20260101, 300)];
    for (const recent of recentSets) {
      for (const value of rngValues) {
        const forAi = fallbackQuestion('ai', () => value, recent);
        const forHumans = fallbackQuestion('humans', () => value, recent);
        expect(AI_LIST).toContain(forAi);
        expect(HUMANS_LIST).not.toContain(forAi);
        expect(HUMANS_LIST).toContain(forHumans);
        expect(AI_LIST).not.toContain(forHumans);
      }
    }
  });

  it('ENG-ICE-03: never mutates the recent list or the built-in lists', () => {
    const recent = ['What small thing reliably ruins your morning?'];
    const before = [...recent];
    const aiBefore = [...BUILT_IN_QUESTIONS.ai];
    fallbackQuestion('ai', mulberry32(7), recent);
    fallbackQuestion('ai', () => 0.5, AI_LIST);
    expect(recent).toEqual(before);
    expect([...BUILT_IN_QUESTIONS.ai]).toEqual(aiBefore);
  });
});

describe('ENG-ICE-04: question history', () => {
  it('ENG-ICE-04: after recording 40 questions all 40 are retained, oldest first', () => {
    const history = createQuestionHistory();
    const served = Array.from({ length: 40 }, (_, i) => `served ${i}?`);
    for (const question of served) history.record('ai', question);
    expect(history.recent('ai')).toEqual(served);
    expect(history.recent('ai')).toHaveLength(QUESTION_HISTORY_LIMIT);
  });

  it('ENG-ICE-04: after recording 41 the oldest is dropped (contrast with 40, where nothing is dropped)', () => {
    const history = createQuestionHistory();
    const served = Array.from({ length: 41 }, (_, i) => `served ${i}?`);
    for (const question of served) history.record('humans', question);
    const recent = history.recent('humans');
    expect(recent).toHaveLength(40);
    expect(recent[0]).toBe('served 1?');
    expect(recent[39]).toBe('served 40?');
    expect(recent).not.toContain('served 0?');
  });

  it('ENG-ICE-04: at 39 recorded nothing is dropped (contrast with the cap)', () => {
    const history = createQuestionHistory();
    for (let i = 0; i < 39; i += 1) history.record('ai', `served ${i}?`);
    const recent = history.recent('ai');
    expect(recent).toHaveLength(39);
    expect(recent[0]).toBe('served 0?');
  });

  it('ENG-ICE-04: the cap applies per side, so the other side keeps its own questions', () => {
    const history = createQuestionHistory();
    for (let i = 0; i < 45; i += 1) history.record('ai', `ai ${i}?`);
    history.record('humans', 'humans 0?');
    expect(history.recent('ai')).toHaveLength(40);
    expect(history.recent('humans')).toEqual(['humans 0?']);
  });

  it('ENG-ICE-04: separate history instances are independent', () => {
    const first = createQuestionHistory();
    const second = createQuestionHistory();
    first.record('ai', 'only in first?');
    expect(first.recent('ai')).toEqual(['only in first?']);
    expect(second.recent('ai')).toEqual([]);
  });

  it('ENG-ICE-04: recent() returns a frozen copy that a caller cannot change', () => {
    const history = createQuestionHistory();
    history.record('ai', 'one?');
    const list = history.recent('ai');
    expect(Object.isFrozen(list)).toBe(true);
    expect(() => {
      (list as string[]).push('injected?');
    }).toThrow(TypeError);
    expect(history.recent('ai')).toEqual(['one?']);
  });

  it('ENG-ICE-04: a returned list does not change when more questions are recorded', () => {
    const history = createQuestionHistory();
    history.record('humans', 'first?');
    const snapshot = history.recent('humans');
    history.record('humans', 'second?');
    expect(snapshot).toEqual(['first?']);
    expect(history.recent('humans')).toEqual(['first?', 'second?']);
  });

  it('ENG-ICE-04: each recent() call returns a new array (contrast: the same instance would alias)', () => {
    const history = createQuestionHistory();
    history.record('ai', 'one?');
    const a = history.recent('ai');
    const b = history.recent('ai');
    expect(a).not.toBe(b);
    expect(a).toEqual(b);
  });
});
