import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createQuestionHistory, fallbackQuestion } from '../../src/server/questions.js';
import type { QuestionHistory } from '../../src/server/services.js';
import type { InfiltratorSide } from '../../src/shared/protocol.js';
import { MAX_SEED, mulberry32 } from '../../src/shared/random.js';

// Covers ENG-ICE-03 (fallbackQuestion prefers unseen questions, reuses the whole list when all are
// excluded, never blocks, never returns the other mode), ENG-ICE-04 (every served question is recorded,
// the latest 40 per mode are kept, modes never mix) and ENG-TEST-10 (fast-check, at least 100 runs).
// ENG-TEST-08 contrasts are included so the property is shown to reject a history-less engine.
//
// The expected lists are typed literals from build/06-narrator-screening-and-icebreaker.md section 6.5.
// The oracle below rebuilds each mode's recent window from the served sequence itself. It never calls
// fallbackQuestion or reads the history under test to compute an expectation.

const PROPERTY_RUNS = 200;
/** Fixed fast-check seed, so a failing run replays the same way on every machine. */
const PROPERTY_SEED = 1703;
/** Built-in questions per mode (section 6.5). */
const LIST_SIZE = 16;
/** Recent-window size per mode from ENG-ICE-04. */
const RECENT_WINDOW = 40;

const AI_IN_DISGUISE: readonly string[] = [
  'What do you do for a living, and what does a normal day of it actually look like?',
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
  'What is a skill you have that nobody would guess from looking at you?',
];

const HUMANS_IN_DISGUISE: readonly string[] = [
  'What is the prompt you hate getting the most, and why?',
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
  'What is the nicest thing a user has ever said to you?',
];

const SIDES: readonly InfiltratorSide[] = ['ai', 'humans'];
const LISTS: Readonly<Record<InfiltratorSide, readonly string[]>> = {
  ai: AI_IN_DISGUISE,
  humans: HUMANS_IN_DISGUISE,
};

interface GameSpec {
  readonly side: InfiltratorSide;
  readonly seed: number;
}

interface ServedGame {
  readonly side: InfiltratorSide;
  readonly question: string;
}

const gameArb: fc.Arbitrary<GameSpec> = fc.record({
  side: fc.constantFrom<InfiltratorSide>('ai', 'humans'),
  seed: fc.integer({ min: 0, max: MAX_SEED }),
});

function otherSide(side: InfiltratorSide): InfiltratorSide {
  return side === 'ai' ? 'humans' : 'ai';
}

/**
 * Oracle for ENG-ICE-03 and ENG-ICE-04, applied to the served sequence alone. For each game it
 * rebuilds the mode's recent window (its last 40 served questions) and checks two things:
 * the question belongs to the served mode's literal list, and when some list question is absent
 * from the window, the served question is not in the window. Returns a description of the first
 * violation, or null when the sequence is valid.
 */
function findViolation(served: readonly ServedGame[]): string | null {
  const past: Record<InfiltratorSide, string[]> = { ai: [], humans: [] };
  for (const [index, game] of served.entries()) {
    const list = LISTS[game.side];
    if (!list.includes(game.question)) {
      return `game ${index} (${game.side}) served a question outside its own list`;
    }
    const window = new Set(past[game.side].slice(-RECENT_WINDOW));
    const someUnseen = list.some((question) => !window.has(question));
    if (someUnseen && window.has(game.question)) {
      return `game ${index} (${game.side}) repeated a recent question while an unseen one remained`;
    }
    past[game.side].push(game.question);
  }
  return null;
}

/** Serves one game the way the Game does on a fallback, and records it. */
function serveGame(
  history: QuestionHistory,
  side: InfiltratorSide,
  rng: () => number,
): string {
  const question = fallbackQuestion(side, rng, history.recent(side));
  history.record(side, question);
  return question;
}

/**
 * Plays the games in order against one shared history and checks every invariant in the spec.
 * Expectations come from the literal lists, the oracle, and the served ledger.
 */
function playAndCheck(games: readonly GameSpec[]): void {
  const history = createQuestionHistory();
  const served: ServedGame[] = [];
  for (const game of games) {
    const other = otherSide(game.side);
    const otherBefore = history.recent(other);
    const question = serveGame(history, game.side, mulberry32(game.seed));
    served.push({ side: game.side, question });
    // Modes never mix: a game of one mode leaves the other mode's history unchanged.
    expect(history.recent(other)).toEqual(otherBefore);
  }

  // Invariants 1 and 2 (membership in the own list, no recent repeat while an unseen question
  // remains), and invariant 3 (games after the first 16 of a mode still return a valid question).
  expect(findViolation(served)).toBeNull();

  for (const side of SIDES) {
    const sideServed = served.filter((game) => game.side === side).map((game) => game.question);
    const recent = history.recent(side);
    // Invariant 4: size is min(N, 40) and the entries are the last served questions, in order.
    expect(recent).toHaveLength(Math.min(sideServed.length, RECENT_WINDOW));
    expect(recent).toEqual(sideServed.slice(-RECENT_WINDOW));
    // The first round of 16 games per mode serves each built-in question exactly once.
    const firstRound = sideServed.slice(0, LIST_SIZE);
    expect(new Set(firstRound).size).toBe(firstRound.length);
    if (sideServed.length >= LIST_SIZE) {
      expect([...firstRound].sort()).toEqual([...LISTS[side]].sort());
    }
  }
}

describe('ENG-ICE-03, ENG-ICE-04, ENG-TEST-10: question history property', () => {
  // Feature: 02-rules-engine, Property 17: Question history
  it('ENG-ICE-03, ENG-ICE-04, ENG-TEST-10: across interleaved games sharing one history, built-in questions do not repeat until all 16 of a mode were served, reuse then works, and modes never mix', () => {
    fc.assert(
      fc.property(fc.array(gameArb, { minLength: 1, maxLength: 120 }), (games) => {
        playAndCheck(games);
      }),
      { numRuns: PROPERTY_RUNS, seed: PROPERTY_SEED },
    );
  });
});

describe('ENG-ICE-03, ENG-ICE-04: deterministic history sequences', () => {
  it('ENG-ICE-03, ENG-ICE-04: 120 alternating games (60 per mode) keep the 40-entry window and pass every invariant', () => {
    const games: GameSpec[] = Array.from({ length: 120 }, (_, index) => ({
      side: index % 2 === 0 ? 'ai' : 'humans',
      seed: 5000 + index,
    }));
    playAndCheck(games);
  });

  it('ENG-ICE-04: with a shared history, the first 16 games of each mode serve every built-in question once, for each fixed seed', () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      for (const side of SIDES) {
        const history = createQuestionHistory();
        const rng = mulberry32(seed);
        const served = Array.from({ length: LIST_SIZE }, () => serveGame(history, side, rng));
        expect([...served].sort()).toEqual([...LISTS[side]].sort());
      }
    }
  });

  it('ENG-ICE-03, ENG-ICE-04: with 15 of 16 recorded, the only unseen question is served, then the next game reuses from the full list', () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const history = createQuestionHistory();
      for (const question of AI_IN_DISGUISE.slice(0, LIST_SIZE - 1)) {
        history.record('ai', question);
      }
      const sixteenth = serveGame(history, 'ai', mulberry32(seed));
      expect(sixteenth).toBe(AI_IN_DISGUISE[LIST_SIZE - 1]);

      const seventeenth = serveGame(history, 'ai', mulberry32(seed + 1000));
      expect(AI_IN_DISGUISE).toContain(seventeenth);
      expect(history.recent('ai')).toContain(seventeenth);
      expect(history.recent('ai')).toHaveLength(LIST_SIZE + 1);
    }
  });

  it('ENG-ICE-04: after all 16 are in the recent list, a built-in question repeats (controlled reuse, no block)', () => {
    let sawReuse = false;
    for (let seed = 1; seed <= 20 && !sawReuse; seed += 1) {
      const history = createQuestionHistory();
      const rng = mulberry32(seed);
      const served = Array.from({ length: LIST_SIZE + 24 }, () => serveGame(history, 'humans', rng));
      expect(findViolation(served.map((question) => ({ side: 'humans' as const, question })))).toBeNull();
      sawReuse = new Set(served).size < served.length;
    }
    expect(sawReuse).toBe(true);
  });

  it('ENG-TEST-08, ENG-ICE-04: contrast, a history-less engine repeats within its first 16 games for at least one fixed seed', () => {
    const seeds = Array.from({ length: 20 }, (_, index) => index + 1);
    const violations = seeds.map((seed) => {
      const rng = mulberry32(seed);
      const served: ServedGame[] = Array.from({ length: LIST_SIZE }, () => ({
        side: 'ai' as const,
        question: fallbackQuestion('ai', rng, []),
      }));
      return findViolation(served);
    });
    expect(violations.some((violation) => violation !== null)).toBe(true);
  });

  it('ENG-TEST-08, ENG-ICE-04: contrast, the same seeds with a shared history produce no violation', () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const history = createQuestionHistory();
      const rng = mulberry32(seed);
      const served: ServedGame[] = Array.from({ length: LIST_SIZE }, () => ({
        side: 'ai' as const,
        question: serveGame(history, 'ai', rng),
      }));
      expect(findViolation(served)).toBeNull();
    }
  });
});
