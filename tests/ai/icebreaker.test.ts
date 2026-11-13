import { describe, expect, it } from 'vitest';
import { ChatClient } from '../../src/server/chat-client.js';
import { loadLlmSettings } from '../../src/server/config.js';
import {
  BATCH,
  IcebreakerPool,
  KEEP_READY,
  RECENT,
  RETRY_MS,
  TOPICS,
  buildIcebreakerSystemPrompt,
  buildIcebreakerUserPrompt,
  cleanQuestion,
  createIcebreakers,
  normalizeQuestion,
  questionProvider,
} from '../../src/server/icebreaker.js';
import { BUILT_IN_QUESTIONS, createQuestionHistory, fallbackQuestion } from '../../src/server/questions.js';
import { mulberry32 } from '../../src/shared/random.js';
import { createFakeClock, settle } from '../helpers/fake-clock.js';
import { chatCompletion, fakeFetch, json, type FakeFetch, type FakeReply } from '../helpers/fake-llm.js';

const QUESTIONS = [
  'What small thing quietly makes your week better?',
  'Which room in your home do you actually spend the most time in, and why?',
  'What is the last thing you bought that you did not really need?',
  'Who taught you to cook your go-to dinner, and what do you remember of it?',
];

function pool(script: (index: number) => FakeReply | Promise<FakeReply>, options: { history?: ReturnType<typeof createQuestionHistory> } = {}) {
  const clock = createFakeClock(1_000);
  const net: FakeFetch = fakeFetch((_request, index) => script(index));
  const client = new ChatClient({
    baseUrl: 'https://openrouter.example.test/api/v1',
    apiKey: 'k',
    label: 'OpenRouter',
    reasoning: 'openrouter',
    effort: 'high',
    requireParameters: true,
    clock,
    fetch: net.fetch,
  });
  const instance = new IcebreakerPool({
    client,
    model: 'writer/model',
    timeoutMs: 180_000,
    clock,
    rng: mulberry32(4),
    ...(options.history === undefined ? {} : { history: options.history }),
  });
  return { pool: instance, net, clock };
}

const batch = (questions: unknown[]) => chatCompletion({ questions });

describe('cleanQuestion (06 section 6.4)', () => {
  it('tidies a question and adds the mark', () => {
    expect(cleanQuestion('  "What did  you have\nfor dinner yesterday"  ')).toBe('What did you have for dinner yesterday?');
    expect(cleanQuestion('What’s the best part of your morning!')).toBe("What's the best part of your morning?");
    expect(cleanQuestion('\u201CWhat is your favorite food, and why?\u201D')).toBe('What is your favorite food, and why?');
    expect(cleanQuestion('What is your favorite food?')).toBe('What is your favorite food?');
  });

  it('rejects non-strings, bad lengths and questions that break the Narrator rule', () => {
    expect(cleanQuestion(7)).toBeNull();
    expect(cleanQuestion(null)).toBeNull();
    expect(cleanQuestion('Why?')).toBeNull();
    expect(cleanQuestion(`${'x'.repeat(200)}?`)).toBeNull();
    expect(cleanQuestion(`${'a'.repeat(179)}?`)).not.toBeNull();
    expect(cleanQuestion(`${'a'.repeat(180)}?`)).toBeNull();
    for (const bad of [
      'Are you a bot or just very quiet today?',
      'r u an AI like the rest of the table?',
      'Are you human enough to answer this one?',
      'Can you prove you had dinner yesterday evening?',
      'Are you a real person with a real breakfast?',
    ]) {
      expect(cleanQuestion(bad), bad).toBeNull();
    }
    expect(cleanQuestion('What do you wish a human assistant would stop doing?')).not.toBeNull();
  });

  it('normalises for de-duplication', () => {
    expect(normalizeQuestion("What's  your Favorite food?!")).toBe('what s your favorite food');
  });
});

describe('prompts (06 section 6.3)', () => {
  it('system prompts share everything but the side brief', () => {
    const ai = buildIcebreakerSystemPrompt('ai');
    const humans = buildIcebreakerSystemPrompt('humans');
    expect(ai.startsWith('You write the Narrator\'s ice breaker questions for "AI Against Humanity"')).toBe(true);
    expect(ai).toContain('This game: the AI are in disguise. Every seat claims to be human.');
    expect(humans).toContain('This game: the humans are in disguise. Every seat claims to be an AI.');
    expect(ai).not.toContain('This game: the humans are in disguise');
    expect(ai).toContain('Two questions of the right kind: "What do you do for a living, and what does a normal day of it actually look like?"');
    expect(humans).toContain('"What is the prompt you hate getting the most, and why?" and "What is your favorite kind of task to do, and what makes it fun?"');
    for (const text of [ai, humans]) {
      expect(text).toContain('Rules for every question:');
      expect(text).toContain('- Every question in a batch is about a different topic.');
      expect(text).toContain('between 8 and 22 words');
    }
    const strip = (text: string) => text.replace(/This game:[\s\S]*?\n\n(?=Rules)/, '');
    expect(strip(ai)).toBe(strip(humans));
  });

  it('the user prompt draws four topics and lists the questions to avoid', () => {
    const plain = buildIcebreakerUserPrompt('ai', [], mulberry32(1));
    const lines = plain.split('\n');
    expect(lines[0]).toBe('Write 4 new ice breaker questions for this game.');
    const topics = /: (.+)\.$/.exec(lines[1] as string)?.[1]?.split(', ') ?? [];
    expect(topics).toHaveLength(BATCH);
    expect(new Set(topics).size).toBe(BATCH);
    expect(topics.every((topic) => TOPICS.ai.includes(topic))).toBe(true);
    expect(lines).toHaveLength(3);
    expect(lines[2]).toBe('Return them in the "questions" list.');
    const avoided = buildIcebreakerUserPrompt('humans', ['What did you have for dinner yesterday, and was it any good?'], mulberry32(2));
    expect(avoided).toContain('Never repeat or closely paraphrase any of these earlier questions (JSON): ["What did you have for dinner yesterday, and was it any good?"].');
    expect(TOPICS.humans).toContain('prompts');
  });
});

describe('IcebreakerPool (06 section 6.2)', () => {
  it('constants', () => {
    expect([BATCH, KEEP_READY, RECENT, RETRY_MS]).toEqual([4, 2, 40, 60_000]);
  });

  it('prefetch writes one batch with the documented request and keeps questions per side', async () => {
    const { pool: p, net } = pool(() => batch(QUESTIONS));
    p.prefetch('ai');
    p.prefetch('ai');
    await settle();
    expect(net.requests).toHaveLength(1);
    expect(net.requests[0]?.url).toBe('https://openrouter.example.test/api/v1/chat/completions');
    expect(net.requests[0]?.body).toMatchObject({
      model: 'writer/model',
      max_tokens: 20_000,
      reasoning: { effort: 'high' },
      provider: { require_parameters: true },
      response_format: { json_schema: { name: 'icebreaker_questions', strict: true } },
    });
    expect(p.readyCount('ai')).toBe(4);
    expect(p.readyCount('humans')).toBe(0);
    p.prefetch('ai');
    expect(net.requests).toHaveLength(1);
  });

  it('take returns a ready question at once and starts a new batch below the ready floor', async () => {
    const { pool: p, net } = pool((index) => (index === 0 ? batch(QUESTIONS) : batch(['What is on your windowsill right now, and why is it there?'])));
    p.prefetch('ai');
    await settle();
    const signal = new AbortController().signal;
    expect(await p.take('ai', 5_000, signal)).toBe(QUESTIONS[0]);
    expect(net.requests).toHaveLength(1);
    expect(await p.take('ai', 5_000, signal)).toBe(QUESTIONS[1]);
    expect(await p.take('ai', 5_000, signal)).toBe(QUESTIONS[2]);
    await settle();
    expect(net.requests).toHaveLength(2);
  });

  it('a cold take waits for a batch up to its limit, and the late batch is kept', async () => {
    let finish: (() => void) | undefined;
    const { pool: p, clock } = pool(
      () =>
        new Promise((resolve) => {
          finish = () => {
            resolve(batch(QUESTIONS));
          };
        }),
    );
    const signal = new AbortController().signal;
    const waiting = p.take('ai', 3_000, signal);
    await settle();
    await clock.advance(3_000);
    expect(await waiting).toBeNull();
    finish?.();
    await settle();
    expect(p.readyCount('ai')).toBe(4);
    expect(await p.take('ai', 3_000, signal)).toBe(QUESTIONS[0]);
  });

  it('a cold take that the batch beats returns the first question', async () => {
    const { pool: p } = pool(() => batch(QUESTIONS));
    expect(await p.take('humans', 40_000, new AbortController().signal)).toBe(QUESTIONS[0]);
  });

  it('a cancelled wait returns null and leaves the batch running', async () => {
    let finish: (() => void) | undefined;
    const { pool: p } = pool(
      () =>
        new Promise((resolve) => {
          finish = () => {
            resolve(batch(QUESTIONS));
          };
        }),
    );
    const controller = new AbortController();
    const waiting = p.take('ai', 40_000, controller.signal);
    await settle();
    controller.abort();
    expect(await waiting).toBeNull();
    finish?.();
    await settle();
    expect(p.readyCount('ai')).toBe(4);
  });

  it('never waits with no time left, nor with an aborted signal, but still prefetches', async () => {
    const { pool: p, net } = pool(() => batch(QUESTIONS));
    expect(await p.take('ai', 0, new AbortController().signal)).toBeNull();
    await settle();
    expect(net.requests).toHaveLength(1);
    const aborted = new AbortController();
    aborted.abort();
    const { pool: q } = pool(() => batch(QUESTIONS));
    expect(await q.take('ai', 5_000, aborted.signal)).toBeNull();
  });

  it('drops invalid, duplicate and recently served questions', async () => {
    const history = createQuestionHistory();
    history.record('ai', QUESTIONS[0] as string);
    const { pool: p } = pool(
      () =>
        batch([
          QUESTIONS[0],
          'what small thing quietly makes your WEEK better',
          QUESTIONS[1],
          QUESTIONS[1],
          'Are you a bot?',
          12,
          'Short?',
          QUESTIONS[2],
        ]),
      { history },
    );
    p.prefetch('ai');
    await settle();
    expect(p.readyCount('ai')).toBe(2);
    expect(await p.take('ai', 1_000, new AbortController().signal)).toBe(QUESTIONS[1]);
  });

  it('sends the earlier questions to avoid in the next request', async () => {
    const { pool: p, net } = pool((index) => (index === 0 ? batch(QUESTIONS) : batch([])));
    p.prefetch('ai');
    await settle();
    await p.take('ai', 1_000, new AbortController().signal);
    await p.take('ai', 1_000, new AbortController().signal);
    await p.take('ai', 1_000, new AbortController().signal);
    await settle();
    const prompt = (net.requests[1]?.body.messages as { content: string }[])[1]?.content ?? '';
    for (const served of QUESTIONS.slice(0, 4)) {
      expect(prompt).toContain(JSON.stringify(served).slice(1, -1));
    }
  });

  it('a failed or empty batch waits 60 seconds before the next attempt', async () => {
    const { pool: p, net, clock } = pool((index) => (index === 0 ? json(500, {}) : index === 1 ? batch([]) : batch(QUESTIONS)));
    const signal = new AbortController().signal;
    expect(await p.take('ai', 2_000, signal)).toBeNull();
    await settle();
    expect(net.requests).toHaveLength(1);
    p.prefetch('ai');
    expect(net.requests).toHaveLength(1);
    expect(await p.take('ai', 2_000, signal)).toBeNull();
    expect(net.requests).toHaveLength(1);
    await clock.advance(RETRY_MS);
    p.prefetch('ai');
    await settle();
    expect(net.requests).toHaveLength(2);
    await clock.advance(RETRY_MS);
    p.prefetch('ai');
    await settle();
    expect(net.requests).toHaveLength(3);
    expect(p.readyCount('ai')).toBe(4);
  });

  it('a malformed reply is an empty batch, and close stops a batch in flight', async () => {
    const { pool: p } = pool(() => chatCompletion({ questions: 'not a list' }));
    expect(await p.take('ai', 1_000, new AbortController().signal)).toBeNull();
    const hung = pool(() => null);
    hung.pool.prefetch('ai');
    await settle();
    hung.pool.close();
    await settle();
    expect(hung.net.requests[0]?.signal?.aborted).toBe(true);
  });
});

describe('the QuestionProvider adapter and creation', () => {
  it('turns request(deadlineAt) into take(remaining time)', async () => {
    const { pool: p, clock } = pool(() => batch(QUESTIONS));
    const provider = questionProvider(p, clock);
    const question = await provider.request('ai', { signal: new AbortController().signal, deadlineAt: clock.now() + 30_000 });
    expect(question).toBe(QUESTIONS[0]);
    expect(await provider.request('humans', { signal: new AbortController().signal, deadlineAt: clock.now() })).toBeNull();
    provider.prefetch('humans');
    provider.close();
  });

  it('is created only with a live Narrator, an OpenRouter key, and generation not off', () => {
    const deps = { rng: mulberry32(1) };
    expect(createIcebreakers(loadLlmSettings({ XAI_API_KEY: 'k' }), deps)).toBeUndefined();
    expect(createIcebreakers(loadLlmSettings({ OPENROUTER_API_KEY: 'k', LLM_MODE: 'mock' }), deps)).toBeUndefined();
    expect(createIcebreakers(loadLlmSettings({ OPENROUTER_API_KEY: 'k', ICEBREAKER_MODEL: 'off' }), deps)).toBeUndefined();
    expect(createIcebreakers(loadLlmSettings({ OPENROUTER_API_KEY: 'k' }), deps)).toBeDefined();
  });

  it('the settings model, effort and timeout reach the batch request', async () => {
    const net = fakeFetch(() => batch(QUESTIONS));
    const clock = createFakeClock(0);
    const service = createIcebreakers(
      loadLlmSettings({ OPENROUTER_API_KEY: 'k', ICEBREAKER_MODEL: 'writer/other', ICEBREAKER_EFFORT: 'low' }),
      { rng: mulberry32(1), clock, fetch: net.fetch },
    );
    service?.prefetch('humans');
    await settle();
    expect(net.requests[0]?.body).toMatchObject({ model: 'writer/other', reasoning: { effort: 'low' } });
  });
});

describe('built-in fallback repeats (06 section 6.5)', () => {
  it('successive fallback games avoid repeats until the list is exhausted, then reuse without failing', () => {
    const history = createQuestionHistory();
    const rng = mulberry32(8);
    const served: string[] = [];
    for (let game = 0; game < 16; game += 1) {
      const question = fallbackQuestion('ai', rng, history.recent('ai'));
      history.record('ai', question);
      served.push(question);
    }
    expect(new Set(served).size).toBe(16);
    const next = fallbackQuestion('ai', rng, history.recent('ai'));
    expect(BUILT_IN_QUESTIONS.ai).toContain(next);
    expect(history.recent('humans')).toEqual([]);
  });
});
