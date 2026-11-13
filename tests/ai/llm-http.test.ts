import { describe, expect, it } from 'vitest';
import { AnthropicClient } from '../../src/server/anthropic-client.js';
import { ChatClient, parseModelJson, type ChatRequest } from '../../src/server/chat-client.js';
import { DECISION_JSON_SCHEMAS } from '../../src/server/agents/contract.js';
import { anthropicMessage, chatCompletion, fakeFetch, json } from '../helpers/fake-llm.js';
import { createFakeClock, settle } from '../helpers/fake-clock.js';

function request(signal: AbortSignal, overrides: Partial<ChatRequest> = {}): ChatRequest {
  return {
    model: 'm-1',
    system: 'SYSTEM',
    prompt: 'PROMPT',
    maxTokens: 321,
    schemaName: 'vote',
    schema: DECISION_JSON_SCHEMAS.vote,
    timeoutMs: 5_000,
    signal,
    ...overrides,
  };
}

function chat(
  fetchImpl: ReturnType<typeof fakeFetch>,
  clock = createFakeClock(0),
  extra: Partial<ConstructorParameters<typeof ChatClient>[0]> = {},
  lines: string[] = [],
) {
  return new ChatClient({
    baseUrl: 'https://llm.example.test/v1',
    apiKey: 'sentinel-key',
    label: 'xAI',
    reasoning: 'xai',
    effort: 'low',
    requireParameters: false,
    clock,
    fetch: fetchImpl.fetch,
    log: (line) => lines.push(line),
    ...extra,
  });
}

describe('ChatClient request shape (05 section 2.4)', () => {
  it('posts the documented xAI body with the bearer key', async () => {
    const net = fakeFetch(() => chatCompletion({ notes: 'n', vote: 'Ash' }));
    const result = await chat(net).completeJson(request(new AbortController().signal));
    expect(result).toEqual({ notes: 'n', vote: 'Ash' });
    const sent = net.requests[0];
    expect(sent?.url).toBe('https://llm.example.test/v1/chat/completions');
    expect(sent?.headers.authorization).toBe('Bearer sentinel-key');
    expect(sent?.body).toMatchObject({
      model: 'm-1',
      max_tokens: 321,
      reasoning_effort: 'low',
      messages: [
        { role: 'system', content: 'SYSTEM' },
        { role: 'user', content: 'PROMPT' },
      ],
      response_format: { type: 'json_schema', json_schema: { name: 'vote', strict: true } },
    });
    expect(sent?.body).not.toHaveProperty('reasoning');
    expect(sent?.body).not.toHaveProperty('provider');
    const schema = (sent?.body.response_format as { json_schema: { schema: Record<string, unknown> } }).json_schema.schema;
    expect(schema).not.toHaveProperty('$schema');
    expect(schema.additionalProperties).toBe(false);
  });

  it('sends the OpenRouter reasoning object and require_parameters, or no reasoning for custom models', async () => {
    const net = fakeFetch(() => chatCompletion({ ok: true }));
    await chat(net, createFakeClock(0), { reasoning: 'openrouter', requireParameters: true }).completeJson(
      request(new AbortController().signal),
    );
    expect(net.requests[0]?.body).toMatchObject({ reasoning: { effort: 'low' }, provider: { require_parameters: true } });
    expect(net.requests[0]?.body).not.toHaveProperty('reasoning_effort');

    const custom = fakeFetch(() => chatCompletion({ ok: true }));
    await chat(custom, createFakeClock(0), { reasoning: 'none', effort: null, requireParameters: true }).completeJson(
      request(new AbortController().signal),
    );
    expect(custom.requests[0]?.body).not.toHaveProperty('reasoning');
    expect(custom.requests[0]?.body).not.toHaveProperty('reasoning_effort');
    expect(custom.requests[0]?.body).toMatchObject({ provider: { require_parameters: true } });
  });

  it('refuses to follow redirects with the key attached', async () => {
    let seen: RequestInit | undefined;
    const client = new ChatClient({
      baseUrl: 'https://llm.example.test/v1',
      apiKey: 'k',
      label: 'xAI',
      reasoning: 'none',
      effort: null,
      requireParameters: false,
      clock: createFakeClock(0),
      fetch: (_url, init) => {
        seen = init;
        return Promise.resolve(chatCompletion({ ok: true }));
      },
    });
    await client.completeJson(request(new AbortController().signal));
    expect(seen?.redirect).toBe('error');
  });
});

describe('ChatClient failures return null and log one safe line', () => {
  it('HTTP errors, API error bodies, empty content and non-JSON replies', async () => {
    const lines: string[] = [];
    const replies = [
      json(429, { error: { message: 'secret prompt text' } }),
      json(200, { error: { message: 'bad' } }),
      json(200, { choices: [{ message: { content: '' } }] }),
      json(200, { choices: [] }),
      new Response('<html>oops</html>', { status: 200 }),
      chatCompletion('I cannot help with that'),
    ];
    const net = fakeFetch((_req, index) => replies[index] ?? chatCompletion({}));
    const client = chat(net, createFakeClock(0), {}, lines);
    for (let index = 0; index < replies.length; index += 1) {
      expect(await client.completeJson(request(new AbortController().signal))).toBeNull();
    }
    expect(lines).toContain('xAI: HTTP 429');
    expect(lines.join('\n')).not.toContain('secret prompt text');
    expect(lines.join('\n')).not.toContain('sentinel-key');
  });

  it('a network failure is no answer', async () => {
    const lines: string[] = [];
    const net = fakeFetch(() => new Error('connect ECONNREFUSED'));
    expect(await chat(net, createFakeClock(0), {}, lines).completeJson(request(new AbortController().signal))).toBeNull();
    expect(lines).toEqual(['xAI: network error']);
  });

  it('times out at its own deadline even when fetch ignores abort, and cancels with the game', async () => {
    const lines: string[] = [];
    const clock = createFakeClock(0);
    const net = fakeFetch(() => null);
    const client = chat(net, clock, {}, lines);

    const slow = client.completeJson(request(new AbortController().signal, { timeoutMs: 1_500 }));
    await settle();
    await clock.advance(1_499);
    let settled = false;
    void slow.then(() => {
      settled = true;
    });
    await settle();
    expect(settled).toBe(false);
    await clock.advance(1);
    expect(await slow).toBeNull();
    expect(lines).toContain('xAI: timed out after 1500ms');
    expect(net.requests[0]?.signal?.aborted).toBe(true);

    const controller = new AbortController();
    const cancelled = client.completeJson(request(controller.signal));
    await settle();
    controller.abort();
    expect(await cancelled).toBeNull();
    expect(lines).toContain('xAI: cancelled because its game ended');
    expect(clock.pendingCount()).toBe(0);
  });

  it('does not call the provider with an aborted signal or no time left', async () => {
    const net = fakeFetch(() => chatCompletion({ ok: true }));
    const client = chat(net);
    const aborted = new AbortController();
    aborted.abort();
    expect(await client.completeJson(request(aborted.signal))).toBeNull();
    expect(await client.completeJson(request(new AbortController().signal, { timeoutMs: 0 }))).toBeNull();
    expect(net.requests).toEqual([]);
  });

  it('rejects an oversized reply', async () => {
    const lines: string[] = [];
    const net = fakeFetch(() => new Response('x'.repeat(1_000_001), { status: 200 }));
    expect(await chat(net, createFakeClock(0), {}, lines).completeJson(request(new AbortController().signal))).toBeNull();
    expect(lines).toEqual(['xAI: reply too large']);
  });
});

describe('parseModelJson', () => {
  it('strips a fence, and finds the outermost object inside a sentence', () => {
    expect(parseModelJson('  {"a":1} ')).toEqual({ a: 1 });
    expect(parseModelJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseModelJson('```\n{"a":{"b":2}}\n```')).toEqual({ a: { b: 2 } });
    expect(parseModelJson('Sure! Here you go: {"a":{"b":2}} hope that helps')).toEqual({ a: { b: 2 } });
  });

  it('returns null for anything that is not a JSON object', () => {
    for (const text of ['', 'nope', '[1,2]', '3', '"text"', '{"a":', 'null']) {
      expect(parseModelJson(text), text).toBeNull();
    }
  });
});

describe('AnthropicClient', () => {
  const credential = { kind: 'api-key', value: 'sentinel-claude' } as const;
  const claudeRequest = (signal: AbortSignal) => ({
    model: 'claude-test',
    system: 'SYSTEM',
    prompt: 'PROMPT',
    maxTokens: 6000,
    effort: 'medium',
    schema: DECISION_JSON_SCHEMAS.vote,
    timeoutMs: 4_000,
    signal,
  });

  it('sends a cached system block, effort and the JSON schema, with no retries', async () => {
    const net = fakeFetch(() => anthropicMessage({ notes: 'n', vote: '' }));
    const client = new AnthropicClient({ credential, clock: createFakeClock(0), fetch: net.fetch });
    expect(await client.completeJson(claudeRequest(new AbortController().signal))).toEqual({ notes: 'n', vote: '' });
    expect(net.requests).toHaveLength(1);
    const sent = net.requests[0];
    expect(sent?.url).toBe('https://api.anthropic.com/v1/messages');
    expect(sent?.headers['x-api-key']).toBe('sentinel-claude');
    expect(sent?.headers['anthropic-version']).toBe('2023-06-01');
    expect(sent?.body).toMatchObject({
      model: 'claude-test',
      max_tokens: 6000,
      system: [{ type: 'text', text: 'SYSTEM', cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: 'PROMPT' }],
      output_config: { effort: 'medium', format: { type: 'json_schema' } },
    });
  });

  it('uses a bearer header for an auth token', async () => {
    const net = fakeFetch(() => anthropicMessage({ ok: 1 }));
    const client = new AnthropicClient({
      credential: { kind: 'bearer', value: 'tok' },
      clock: createFakeClock(0),
      fetch: net.fetch,
    });
    await client.completeJson(claudeRequest(new AbortController().signal));
    expect(net.requests[0]?.headers.authorization).toBe('Bearer tok');
    expect(net.requests[0]?.headers).not.toHaveProperty('x-api-key');
  });

  it('a refusal, an API error, an empty reply and a timeout are all no answer', async () => {
    const clock = createFakeClock(0);
    const replies = [
      anthropicMessage('I will not', 'refusal'),
      json(200, { type: 'error', error: { message: 'overloaded' } }),
      json(200, { type: 'message', stop_reason: 'end_turn', content: [] }),
      json(529, { type: 'error' }),
    ];
    const net = fakeFetch((_req, index) => replies[index] ?? null);
    const client = new AnthropicClient({ credential, clock, fetch: net.fetch });
    for (let index = 0; index < replies.length; index += 1) {
      expect(await client.completeJson(claudeRequest(new AbortController().signal))).toBeNull();
    }
    const hung = client.completeJson(claudeRequest(new AbortController().signal));
    await settle();
    await clock.advance(4_000);
    expect(await hung).toBeNull();
  });
});
