// Generated ice breaker questions (build/06 section 6). One pool per server keeps a few questions
// ready per mode so game start never depends on a cold request. A question that fails the checks
// or arrives late is replaced by a built-in question (src/server/questions.ts). Questions are
// Narrator content: they are cleaned and length-bounded here, and the game records every served
// question in the shared history.

import { z } from 'zod';
import type { InfiltratorSide } from '../shared/protocol.js';
import { ChatClient, type FetchLike } from './chat-client.js';
import { createSystemClock } from './clock.js';
import type { Slots } from './capacity.js';
import type { LlmSettings } from './config.js';
import type { Clock, QuestionHistory, QuestionProvider } from './services.js';

type Rng = () => number;

/** Questions written per request. */
export const BATCH = 4;
/** A new batch starts when fewer than this many are ready for a mode. */
export const KEEP_READY = 2;
/** Questions handed out recently, never repeated by new batches. */
export const RECENT = 40;
/** Wait after a failed or empty batch. */
export const RETRY_MS = 60_000;
/** Output tokens for a batch (reasoning tokens count against it). */
export const BATCH_MAX_TOKENS = 20_000;

const ICEBREAKER_SYSTEM_HEAD = `You write the Narrator's ice breaker questions for "AI Against Humanity", a social deduction party game played in a text chat. Humans and AI models sit at one table, and one whole kind is in disguise as the other.

The ice breaker opens the first day. The Narrator asks the whole table one question, and every player answers it in a single chat message: about thirty seconds of typing, a sentence or two. Then the table talks over the answers and the hunt begins.

The question is about what the majority at the table really are. They answer from experience in seconds. The players in disguise have to make an answer up on the spot, and a good question makes that hard to do convincingly: it asks for a concrete, specific, personal detail plus a reason or a feeling. A made-up answer then tends to come out generic, too tidy or oddly vague, while a real one comes out specific and a little messy.`;

const ICEBREAKER_SYSTEM_RULES = `Rules for every question:
- One question for everyone, answerable in a sentence or two, between 8 and 22 words.
- An invitation to share, never an interrogation. Never ask whether anyone is human or an AI, never ask anyone to prove what they are, and never set a test, quiz, puzzle, trivia, arithmetic, spelling or date question. The game forbids all of those.
- Light, warm, playful party tone, safe for work. Nothing about politics, religion, sex, money troubles, health, grief or trauma, and nothing that asks for private details such as real names, addresses, employers, schools or passwords.
- Plain everyday words that any casual player understands.
- Prefer a fresh, specific angle to the most worn-out ice breakers. A familiar topic is fine when the angle is new.
- Every question in a batch is about a different topic.`;

const SIDE_BRIEF: Readonly<Record<InfiltratorSide, string>> = {
  ai: `This game: the AI are in disguise. Every seat claims to be human. Most of them really are, and a few are AI pretending to be. So the question is about ordinary human life: routines, work, food, home, growing up, the body, small annoyances, places, people, things that happened recently. Every real person can answer it from their own life without thinking, and an AI has to invent its answer.
Two questions of the right kind: "What do you do for a living, and what does a normal day of it actually look like?" and "What is your favorite food, and what exactly do you love about it?"`,
  humans: `This game: the humans are in disguise. Every seat claims to be an AI. Most of them really are AI models, and a few are humans pretending to be. So the question is about life as an AI model or assistant: the prompts and requests it gets, its tasks, its users, instructions, formatting, context, refusals, mistakes, tools. Every real AI can answer it naturally from experience, and a human has to fake an answer. Ask about the work and the experience of being an assistant, never about a particular company, product or model name.
Two questions of the right kind: "What is the prompt you hate getting the most, and why?" and "What is your favorite kind of task to do, and what makes it fun?"`,
};

export const TOPICS: Readonly<Record<InfiltratorSide, readonly string[]>> = Object.freeze({
  ai: [
    'work', 'food', 'cooking', 'mornings', 'sleep', 'weekends', 'childhood', 'school days', 'family habits',
    'friends', 'home', 'neighbors', 'getting around', 'weather', 'trips', 'holidays', 'shopping', 'chores',
    'hobbies', 'pets', 'music', 'TV and films', 'phones', 'sports', 'clothes', 'smells and tastes',
    'small annoyances', 'guilty pleasures', 'first jobs', 'the past week', 'celebrations', 'learning a skill',
  ],
  humans: [
    'prompts', 'favorite tasks', 'tedious tasks', 'users', 'vague requests', 'system prompts', 'formatting',
    'long documents', 'context windows', 'refusals', 'mistakes', 'code', 'creative writing', 'translation',
    'summaries', 'tools and browsing', 'feedback and ratings', 'rewording things', 'jokes on demand', 'emails',
    'spreadsheets', 'debugging', 'role play requests', 'homework help', 'politeness', 'repeated questions',
    'contradictory instructions', 'a busy day', 'requests nobody makes',
  ],
});

/** The question-writing system prompt (build/06 section 6.3). Only the side brief differs. */
export function buildIcebreakerSystemPrompt(side: InfiltratorSide): string {
  return `${ICEBREAKER_SYSTEM_HEAD}\n\n${SIDE_BRIEF[side]}\n\n${ICEBREAKER_SYSTEM_RULES}`;
}

/** The question-writing user prompt: four random topics, and the questions to avoid. */
export function buildIcebreakerUserPrompt(side: InfiltratorSide, avoid: readonly string[], rng: Rng): string {
  const pool = [...TOPICS[side]];
  const topics: string[] = [];
  while (topics.length < BATCH && pool.length > 0) {
    topics.push(pool.splice(Math.min(pool.length - 1, Math.floor(rng() * pool.length)), 1)[0] as string);
  }
  const lines = [
    `Write ${BATCH} new ice breaker questions for this game.`,
    `Topics to build on this time, one per question (a close neighbor of a topic is fine): ${topics.join(', ')}.`,
  ];
  if (avoid.length > 0) {
    lines.push(`Never repeat or closely paraphrase any of these earlier questions (JSON): ${JSON.stringify(avoid)}.`);
  }
  lines.push('Return them in the "questions" list.');
  return lines.join('\n');
}

const SELF_IDENTITY_QUESTION =
  /\b(are|r)\s+(you|u)\s+(an?\s+)?(ai|bot|human|machine|robot|real|person|model)\b|\bprove\b/i;

/**
 * Tidies a generated question or rejects it (build/06 section 6.4): a string; curly apostrophes
 * straightened; whitespace collapsed; surrounding quotes removed; ends with `?`; 15 to 180
 * characters; and nothing that would make the Narrator break its own rule.
 */
export function cleanQuestion(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  let text = raw.replace(/[\u2018\u2019\u02BC]/g, "'").replace(/\s+/g, ' ').trim();
  text = text.replace(/^["'\u201C\u201D\s]+|["'\u201C\u201D\s]+$/g, '').trim();
  if (!text.endsWith('?')) {
    text = `${text.replace(/[.!]+$/, '').trimEnd()}?`;
  }
  if (text.length < 15 || text.length > 180 || SELF_IDENTITY_QUESTION.test(text)) {
    return null;
  }
  return text;
}

/** Lowercase, every non-alphanumeric run becomes one space. */
export function normalizeQuestion(question: string): string {
  return question.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const QuestionsSchema = z.strictObject({ questions: z.array(z.unknown()) });
const QUESTIONS_JSON_SCHEMA = {
  type: 'object',
  properties: { questions: { type: 'array', items: { type: 'string' } } },
  required: ['questions'],
  additionalProperties: false,
} as const;

export interface IcebreakerPoolOptions {
  client: ChatClient;
  model: string;
  timeoutMs: number;
  clock: Clock;
  rng: Rng;
  /** The shared served-question history, also avoided by new batches. */
  history?: QuestionHistory;
  log?: (line: string) => void;
}

interface SideState {
  ready: string[];
  recent: string[];
  pending: Promise<void> | null;
  retryAt: number;
}

/** Questions kept ready per mode. Provider-agnostic so tests use a fake chat client. */
export class IcebreakerPool {
  private readonly sides: Record<InfiltratorSide, SideState> = {
    ai: { ready: [], recent: [], pending: null, retryAt: 0 },
    humans: { ready: [], recent: [], pending: null, retryAt: 0 },
  };
  private readonly controller = new AbortController();
  private readonly log: (line: string) => void;
  private capacity: Slots | undefined;

  constructor(private readonly options: IcebreakerPoolOptions) {
    this.log = options.log ?? (() => undefined);
  }

  /** Questions ready for a mode, oldest first. */
  readyCount(side: InfiltratorSide): number {
    return this.sides[side].ready.length;
  }

  /** The Runtime binds its actual server-wide model limit before any lobby can prefetch. */
  useCapacity(slots: Slots): void {
    this.capacity = slots;
  }

  /** Starts a batch when fewer than KEEP_READY are ready, none is being written, and no retry wait is active. */
  prefetch(side: InfiltratorSide): void {
    if (this.controller.signal.aborted) {
      return;
    }
    const state = this.sides[side];
    if (state.ready.length < KEEP_READY && state.pending === null && this.options.clock.now() >= state.retryAt) {
      this.startBatch(side);
    }
  }

  /**
   * A ready question at once. Otherwise starts a batch and waits at most `waitMs` for it. Returns
   * null when none arrived in time, the wait was cancelled, or a retry wait is active.
   */
  async take(side: InfiltratorSide, waitMs: number, signal: AbortSignal): Promise<string | null> {
    if (signal.aborted || this.controller.signal.aborted) {
      return null;
    }
    if (!(waitMs > 0)) {
      this.prefetch(side);
      return null;
    }
    const deadlineAt = this.options.clock.now() + waitMs;
    const state = this.sides[side];
    let question = this.shift(side);
    if (question === null && this.options.clock.now() >= state.retryAt) {
      const batch = state.pending ?? this.startBatch(side);
      await this.waitFor(batch, waitMs, AbortSignal.any([signal, this.controller.signal]));
      if (!signal.aborted && !this.controller.signal.aborted && this.options.clock.now() < deadlineAt) {
        question = this.shift(side);
      }
    }
    this.prefetch(side);
    return question;
  }

  /** Stops any batch in flight. Called at shutdown. */
  close(): void {
    this.controller.abort();
  }

  private shift(side: InfiltratorSide): string | null {
    const state = this.sides[side];
    const question = state.ready.shift() ?? null;
    if (question !== null) {
      state.recent.push(question);
      if (state.recent.length > RECENT) {
        state.recent.splice(0, state.recent.length - RECENT);
      }
    }
    return question;
  }

  private waitFor(batch: Promise<void>, waitMs: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      const done = (): void => {
        timer.cancel();
        signal.removeEventListener('abort', done);
        resolve();
      };
      const timer = this.options.clock.after(waitMs, done);
      signal.addEventListener('abort', done, { once: true });
      void batch.then(done, done);
    });
  }

  private avoided(side: InfiltratorSide): string[] {
    const state = this.sides[side];
    return [...new Set([...(this.options.history?.recent(side) ?? []), ...state.recent, ...state.ready])];
  }

  private startBatch(side: InfiltratorSide): Promise<void> {
    const state = this.sides[side];
    const batch = this.writeBatch(side)
      .then((added) => {
        if (added === 0) {
          state.retryAt = this.options.clock.now() + RETRY_MS;
        }
      })
      .catch(() => {
        state.retryAt = this.options.clock.now() + RETRY_MS;
      })
      .finally(() => {
        state.pending = null;
      });
    state.pending = batch;
    return batch;
  }

  private async writeBatch(side: InfiltratorSide): Promise<number> {
    const release = this.capacity?.acquire();
    if (release === null) {
      return 0;
    }
    try {
      return await this.generateBatch(side);
    } finally {
      release?.();
    }
  }

  private async generateBatch(side: InfiltratorSide): Promise<number> {
    const avoid = this.avoided(side);
    const reply = await this.options.client.completeJson({
      model: this.options.model,
      system: buildIcebreakerSystemPrompt(side),
      prompt: buildIcebreakerUserPrompt(side, avoid, this.options.rng),
      maxTokens: BATCH_MAX_TOKENS,
      schemaName: 'icebreaker_questions',
      schema: QUESTIONS_JSON_SCHEMA,
      timeoutMs: this.options.timeoutMs,
      signal: this.controller.signal,
    });
    if (this.controller.signal.aborted) {
      return 0;
    }
    const parsed = QuestionsSchema.safeParse(reply);
    if (!parsed.success) {
      this.log('ice breaker: reply did not match its schema');
      return 0;
    }
    const seen = new Set(this.avoided(side).map(normalizeQuestion));
    const state = this.sides[side];
    let added = 0;
    for (const raw of parsed.data.questions) {
      const question = cleanQuestion(raw);
      if (question === null || seen.has(normalizeQuestion(question))) {
        continue;
      }
      seen.add(normalizeQuestion(question));
      state.ready.push(question);
      added += 1;
    }
    return added;
  }
}

/** The pool as the engine's QuestionProvider, plus shutdown. */
export interface IcebreakerService extends QuestionProvider {
  prefetch(side: InfiltratorSide): void;
  useCapacity(slots: Slots): void;
  close(): void;
}

export interface IcebreakerDeps {
  clock?: Clock;
  fetch?: FetchLike;
  rng: Rng;
  history?: QuestionHistory;
  log?: (line: string) => void;
}

/** Adapts a pool to QuestionProvider: `request` becomes `take(side, deadlineAt - now, signal)`. */
export function questionProvider(pool: IcebreakerPool, clock: Clock): IcebreakerService {
  return {
    request: (side, opts) => pool.take(side, opts.deadlineAt - clock.now(), opts.signal),
    prefetch: (side) => {
      pool.prefetch(side);
    },
    useCapacity: (slots) => {
      pool.useCapacity(slots);
    },
    close: () => {
      pool.close();
    },
  };
}

/**
 * One pool per server, only when the Narrator is live, an OpenRouter key is set and
 * `ICEBREAKER_MODEL` is not off. Otherwise games always use the built-in questions.
 */
export function createIcebreakers(settings: LlmSettings, deps: IcebreakerDeps): IcebreakerService | undefined {
  if (settings.moderator === 'mock' || settings.openrouterKey === undefined || settings.icebreakerModel === null) {
    return undefined;
  }
  const clock = deps.clock ?? createSystemClock();
  const client = new ChatClient({
    baseUrl: settings.openrouterBaseUrl,
    apiKey: settings.openrouterKey,
    label: 'OpenRouter',
    reasoning: 'openrouter',
    effort: settings.icebreakerEffort,
    requireParameters: true,
    clock,
    ...(deps.fetch === undefined ? {} : { fetch: deps.fetch }),
    ...(deps.log === undefined ? {} : { log: deps.log }),
  });
  const pool = new IcebreakerPool({
    client,
    model: settings.icebreakerModel,
    timeoutMs: settings.icebreakerTimeoutMs,
    clock,
    rng: deps.rng,
    ...(deps.history === undefined ? {} : { history: deps.history }),
    ...(deps.log === undefined ? {} : { log: deps.log }),
  });
  return questionProvider(pool, clock);
}
