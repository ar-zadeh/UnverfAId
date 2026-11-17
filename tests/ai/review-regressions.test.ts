import { readFileSync } from 'node:fs';
import { parse } from 'dotenv';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnthropicClient } from '../../src/server/anthropic-client.js';
import { ChatClient, parseModelJson } from '../../src/server/chat-client.js';
import { loadLlmSettings } from '../../src/server/config.js';
import { IcebreakerPool, cleanQuestion } from '../../src/server/icebreaker.js';
import { buildLlmRuntimeOptions } from '../../src/server/llm.js';
import { buildSystemPrompt, votePrompt } from '../../src/server/agents/prompts.js';
import { DECISION_JSON_SCHEMAS } from '../../src/server/agents/contract.js';
import type { Clock } from '../../src/server/services.js';
import { mulberry32 } from '../../src/shared/random.js';
import { cleanChildEnv } from '../helpers/env.js';
import { createFakeClock, settle } from '../helpers/fake-clock.js';
import { anthropicMessage, baseContext, chatCompletion, fakeFetch, gameConfig, json, seatIdentity, tableInfo } from '../helpers/fake-llm.js';
import { createRoomHarness, type RoomHarness } from '../helpers/rooms.js';

const QUESTIONS = [
  'What small thing quietly makes your week better?',
  'Which meal reminds you of a good weekend at home?',
  'What was the most useful thing you learned at your first job?',
  'What is something you keep putting off until tomorrow?',
];
const SETTINGS = [
  'ANTHROPIC_AUTH_TOKEN', 'AGENT_PROVIDER', 'MODERATOR_PROVIDER', 'GROK_MODEL',
  'GROK_MODERATOR_MODEL', 'XAI_BASE_URL', 'OPENROUTER_MODEL',
  'OPENROUTER_MODERATOR_MODEL', 'OPENROUTER_BASE_URL', 'AGENT_MODEL',
  'AGENT_EFFORT', 'MODERATOR_MODEL', 'MODERATOR_EFFORT', 'MODERATOR_TIMEOUT_MS',
  'ICEBREAKER_MODEL', 'ICEBREAKER_EFFORT', 'ICEBREAKER_TIMEOUT_MS',
];

afterEach(() => vi.unstubAllEnvs());

describe('05 review: environment and mock-game parity', () => {
  const template = parse(readFileSync(new URL('../../.env.example', import.meta.url)));

  it('documents every provider setting used by the main project', () => {
    for (const name of SETTINGS) expect(template, name).toHaveProperty(name);
  });

  it('a copied template selects live AI when a provider key is added', () => {
    expect(loadLlmSettings({ ...template, XAI_API_KEY: 'synthetic-key' }).agents).toBe('grok');
    expect(loadLlmSettings({ ...template, XAI_API_KEY: 'synthetic-key', LLM_MODE: 'mock' }).agents).toBe('mock');
  });

  it('child processes inherit no provider credentials or model settings unless supplied explicitly', () => {
    for (const name of SETTINGS) vi.stubEnv(name, 'synthetic-inherited-value');
    const inherited = cleanChildEnv();
    for (const name of SETTINGS) expect(inherited, name).not.toHaveProperty(name);
    expect(cleanChildEnv({ ANTHROPIC_AUTH_TOKEN: 'explicit-dummy-token', AGENT_PROVIDER: 'mock' }))
      .toMatchObject({ ANTHROPIC_AUTH_TOKEN: 'explicit-dummy-token', AGENT_PROVIDER: 'mock' });
  });

  it('production mock wiring gives each game fresh personalities and simulated AI latency', async () => {
    const clock = createFakeClock(0);
    const options = buildLlmRuntimeOptions(loadLlmSettings({ LLM_MODE: 'mock' }), { clock, rng: mulberry32(1) });
    const source = options.services?.personas;
    expect(source).toBeDefined();
    const personas = source?.create(3, mulberry32(42));
    expect(new Set(personas?.map(persona => persona.vibe)).size).toBe(3);
    const identity = seatIdentity('Cedar', 'infiltrator', 2);
    const brain = options.services?.brainFactory?.(identity, gameConfig(), tableInfo(), null);
    expect(brain).toBeDefined();
    const result = brain!.vote({ ...baseContext(new AbortController().signal), candidates: ['Ash'] }, 5_000);
    await settle();
    expect(clock.pendingCount()).toBeGreaterThan(0);
    await clock.advance(1_501);
    expect([null, 'Ash']).toContain(await result);
  });

  it('disabling ice breakers removes that phase from the challenge instructions', () => {
    const prompt = buildSystemPrompt(seatIdentity('Cedar', 'infiltrator'), gameConfig({ icebreaker: false, challenges: true }), tableInfo());
    expect(prompt).not.toContain('ice breaker');
    expect(prompt).toContain('There are no challenges in the trial.');
  });

  it('separates alternative vote targets with or, matching the original prompt', () => {
    // The complete-game fake provider also parses these alternatives when deciding its vote.
    const prompt = votePrompt(
      { codename: 'Cedar', side: 'ai', config: gameConfig(), notes: [] },
      { ...baseContext(new AbortController().signal), candidates: ['Ash', 'Birch'] },
      ['Ash', 'Birch'], ['Ash', 'Birch'],
    );
    expect(prompt).toContain('you raise your hand for (Ash or Birch), or empty');
  });
});

function questionPool() {
  const clock = createFakeClock(1_000);
  const net = fakeFetch(() => chatCompletion({ questions: QUESTIONS }));
  const client = new ChatClient({
    baseUrl: 'https://provider.example.test/v1', apiKey: 'dummy', label: 'fake',
    reasoning: 'none', effort: null, requireParameters: true, clock, fetch: net.fetch,
  });
  const pool = new IcebreakerPool({ client, model: 'writer', timeoutMs: 10_000, clock, rng: mulberry32(1) });
  return { pool, clock, net };
}

describe('05 review: question pool lifetime', () => {
  it('an aborted request leaves ready questions for the next game', async () => {
    const { pool } = questionPool();
    pool.prefetch('ai');
    await settle();
    const aborted = new AbortController();
    aborted.abort();
    expect(await pool.take('ai', 5_000, aborted.signal)).toBeNull();
    expect(pool.readyCount('ai')).toBe(4);
    expect(await pool.take('ai', 5_000, new AbortController().signal)).toBe(QUESTIONS[0]);
    pool.close();
  });

  it('abort wins when a batch becomes ready before the waiting caller resumes', async () => {
    const { pool } = questionPool();
    const controller = new AbortController();
    const pending = pool.take('ai', 5_000, controller.signal);
    controller.abort();
    await settle();
    expect(await pending).toBeNull();
    expect(pool.readyCount('ai')).toBe(4);
    pool.close();
  });

  it('an expired request leaves ready questions untouched', async () => {
    const { pool } = questionPool();
    pool.prefetch('ai');
    await settle();
    expect(await pool.take('ai', 0, new AbortController().signal)).toBeNull();
    expect(pool.readyCount('ai')).toBe(4);
    pool.close();
  });

  it('a closed pool cannot serve or start work', async () => {
    const { pool, net, clock } = questionPool();
    pool.prefetch('ai');
    await settle();
    pool.close();
    expect(await pool.take('ai', 5_000, new AbortController().signal)).toBeNull();
    pool.prefetch('humans');
    await settle();
    expect(net.requests).toHaveLength(1);
    expect(clock.pendingCount()).toBe(0);
  });

  it('cleans surrounding single quotes and the modifier apostrophe like the original', () => {
    expect(cleanQuestion("'What small thing makes your morning better?'"))
      .toBe('What small thing makes your morning better?');
    expect(cleanQuestion('Whatʼs the best part of your morning?'))
      .toBe("What's the best part of your morning?");
  });

  it('question generation uses the same server-wide capacity as game decisions', async () => {
    let finishBatch!: (response: Response) => void;
    const net = fakeFetch((_request, index) => index === 0
      ? new Promise<Response>(resolve => { finishBatch = resolve; })
      : null);
    let harness!: RoomHarness;
    const clock: Clock = { now: () => harness.clock.now(), after: (ms, fn) => harness.clock.after(ms, fn) };
    const { clock: _clock, gameRandom: _random, ...options } = buildLlmRuntimeOptions(
      loadLlmSettings({ XAI_API_KEY: 'dummy-xai', OPENROUTER_API_KEY: 'dummy-or' }),
      { clock, rng: mulberry32(1), fetch: net.fetch },
    );
    harness = createRoomHarness({ ...options, limits: { maxModelCalls: 1 } });
    try {
      const host = harness.createRoom('alice');
      await settle();
      expect(net.requests).toHaveLength(1);
      expect(harness.runtime.stats().modelCalls).toBe(1);
      harness.configure(host.conn, { infiltratorSide: 'humans', humanCount: 1, aiCount: 3, icebreaker: false, challenges: false });
      await settle();
      expect(net.requests).toHaveLength(1);
      expect(harness.runtime.stats().modelCalls).toBe(1);
      harness.send(host.conn, { t: 'start' });
      await settle();
      await harness.clock.advance(10_000);
      // Day 1 opens with the discussion (it never holds a status vote), and an AI has the first turn. Its speech must
      // fall back while the question batch holds the only slot.
      expect(host.conn.last('state')?.pub.phase).toBe('day_discussion');
      expect(host.conn.last('state')?.pub.currentSpeakerSeat).not.toBe(host.conn.last('state')?.priv.yourSeat);
      expect(net.requests).toHaveLength(1);
      finishBatch(chatCompletion({ questions: QUESTIONS }));
      await settle();
      expect(harness.runtime.stats().modelCalls).toBe(0);
      // Later speaking turns can use capacity as soon as it is available again.
      for (let step = 0; step < 90 && net.requests.length === 1; step += 1) {
        await harness.clock.advance(1_000);
      }
      expect(net.requests[1]?.url).toBe('https://api.x.ai/v1/chat/completions');
      expect(harness.runtime.stats().modelCalls).toBe(1);
    } finally {
      harness.runtime.shutdown();
      await settle();
    }
    expect(net.requests.every(request => request.signal?.aborted)).toBe(true);
    expect(harness.runtime.stats().modelCalls).toBe(0);
    expect(harness.clock.pendingCount()).toBe(0);
  });
});

describe('05 review: provider refusal and malformed envelopes', () => {
  const signal = new AbortController().signal;
  const request = {
    model: 'test', system: 'SYSTEM', prompt: 'PROMPT', maxTokens: 400,
    schemaName: 'vote', schema: DECISION_JSON_SCHEMAS.vote, timeoutMs: 5_000, signal,
  };

  it('a valid JSON array is the wrong result shape, not a prose-wrapped object', () => {
    expect(parseModelJson('[{"notes":"n","vote":"Ash"}]')).toBeNull();
    expect(parseModelJson('Here is my answer: {"notes":"n","vote":"Ash"}'))
      .toEqual({ notes: 'n', vote: 'Ash' });
  });

  it('a late provider reply is discarded even when a delayed event loop has not fired the timer', async () => {
    const clock = createFakeClock(0);
    let finish!: (response: Response) => void;
    const net = fakeFetch(() => new Promise<Response>(resolve => { finish = resolve; }));
    const client = new ChatClient({ baseUrl: 'https://fake.test', apiKey: 'dummy', label: 'fake', reasoning: 'none', effort: null, requireParameters: false, clock, fetch: net.fetch });
    const pending = client.completeJson(request);
    clock.setNowWithoutTimers(5_000);
    finish(chatCompletion({ notes: 'late private note', vote: 'Ash' }));
    expect(await pending).toBeNull();
    expect(clock.pendingCount()).toBe(0);
  });

  it.each(['refusal', 'content_filter', 'length'])('chat %s is no answer even if content happens to be valid JSON', async reason => {
    const message = { content: JSON.stringify({ notes: 'n', vote: 'Ash' }), ...(reason === 'refusal' ? { refusal: 'declined' } : {}) };
    const net = fakeFetch(() => json(200, { choices: [{ message, finish_reason: reason === 'refusal' ? 'stop' : reason }] }));
    const client = new ChatClient({ baseUrl: 'https://fake.test', apiKey: 'dummy', label: 'fake', reasoning: 'none', effort: null, requireParameters: false, clock: createFakeClock(0), fetch: net.fetch });
    expect(await client.completeJson(request)).toBeNull();
  });

  it('Anthropic ignores malformed blocks and reads a valid text block', async () => {
    const net = fakeFetch(() => json(200, { type: 'message', stop_reason: 'end_turn', content: [null, 3, { type: 'text', text: '{"notes":"n","vote":"Ash"}' }] }));
    const client = new AnthropicClient({ credential: { kind: 'api-key', value: 'dummy' }, clock: createFakeClock(0), fetch: net.fetch });
    expect(await client.completeJson({ ...request, effort: 'low' })).toEqual({ notes: 'n', vote: 'Ash' });
  });

  it('Anthropic token exhaustion is no answer, while a completed message is accepted', async () => {
    const net = fakeFetch((_request, index) => anthropicMessage({ notes: 'n', vote: 'Ash' }, index === 0 ? 'max_tokens' : 'end_turn'));
    const client = new AnthropicClient({ credential: { kind: 'api-key', value: 'dummy' }, clock: createFakeClock(0), fetch: net.fetch });
    expect(await client.completeJson({ ...request, effort: 'low' })).toBeNull();
    expect(await client.completeJson({ ...request, effort: 'low' })).toEqual({ notes: 'n', vote: 'Ash' });
  });
});
