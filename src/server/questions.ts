// Built-in ice breaker questions and the per-mode question history (02-rules-engine, ENG-ICE-03,
// ENG-ICE-04). Source: build/06-narrator-screening-and-icebreaker.md section 6.5, copied verbatim.
// Pure module: no Math.random, no clock, no I/O, no environment, no module-level mutable state.
// Imports: src/shared/protocol.ts (types) and the QuestionHistory type from ./services.ts only.

import type { InfiltratorSide } from '../shared/protocol.js';
import type { QuestionHistory } from './services.js';

/** How many served questions each mode keeps in its recent list (ENG-ICE-04). */
export const QUESTION_HISTORY_LIMIT = 40;

const AI_SIDE_QUESTIONS: readonly string[] = Object.freeze([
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
]);

const HUMANS_SIDE_QUESTIONS: readonly string[] = Object.freeze([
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
]);

/**
 * The built-in lists, keyed by mode. `ai` is the AI-in-disguise list (questions about human life);
 * `humans` is the humans-in-disguise list (questions about life as an AI). Deep-frozen.
 */
export const BUILT_IN_QUESTIONS: Readonly<Record<InfiltratorSide, readonly string[]>> =
  Object.freeze({
    ai: AI_SIDE_QUESTIONS,
    humans: HUMANS_SIDE_QUESTIONS,
  });

/**
 * Picks a built-in question for `side`. Chooses uniformly among the side's questions that are
 * not in `recent`, using one `rng()` draw (index = floor(rng() * count)). When every question of
 * the side is in `recent`, it chooses from the whole side list (controlled reuse). It never
 * blocks and never returns a question from the other mode. `recent` and the lists are not mutated.
 */
export function fallbackQuestion(
  side: InfiltratorSide,
  rng: () => number,
  recent: readonly string[],
): string {
  const all = BUILT_IN_QUESTIONS[side];
  const excluded = new Set(recent);
  const unseen = all.filter((question) => !excluded.has(question));
  const candidates = unseen.length > 0 ? unseen : all;
  const index = Math.min(Math.floor(rng() * candidates.length), candidates.length - 1);
  return candidates[index] as string;
}

/**
 * Creates an independent question history. Each side keeps its latest QUESTION_HISTORY_LIMIT
 * served questions, oldest first. `recent()` returns a new frozen copy on every call, so later
 * records and caller mutations do not change a list already returned. State lives in this closure.
 */
export function createQuestionHistory(): QuestionHistory {
  const served: Record<InfiltratorSide, string[]> = { ai: [], humans: [] };
  return {
    recent(side) {
      return Object.freeze([...served[side]]);
    },
    record(side, question) {
      const list = served[side];
      list.push(question);
      if (list.length > QUESTION_HISTORY_LIMIT) {
        list.splice(0, list.length - QUESTION_HISTORY_LIMIT);
      }
    },
  };
}
