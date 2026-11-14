// OpenAI-compatible chat-completions client for xAI and OpenRouter (build/05 section 2.4), and the
// bounded JSON POST shared with the Anthropic client. Dependency-free: it uses global fetch.
// Every failure (HTTP error, API error body, timeout, cancellation, network error, oversized or
// unreadable reply) returns null and logs one line. A log line never contains a key, a prompt, or
// a response body. Time comes from the injected Clock so tests need no real timers.

import { createSystemClock } from './clock.js';
import type { Clock } from './services.js';

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

/** The largest reply body read from a provider. */
export const MAX_RESPONSE_CHARS = 1_000_000;

export interface PostJsonOptions {
  url: string;
  headers: Readonly<Record<string, string>>;
  body: unknown;
  /** Hard deadline for the whole call, headers and body. */
  timeoutMs: number;
  /** The game's abort signal. */
  signal: AbortSignal;
  clock: Clock;
  fetch: FetchLike;
  /** Provider name for log lines, such as `xAI`. */
  label: string;
  log: (line: string) => void;
}

/**
 * POSTs JSON and returns the parsed JSON reply, or null on any failure. The call settles with the
 * first of: the reply, the deadline, or the abort signal, even when `fetch` ignores its signal.
 */
export async function postJson(options: PostJsonOptions): Promise<unknown> {
  const { signal, label, log } = options;
  if (signal.aborted) {
    log(`${label}: cancelled because its game ended`);
    return null;
  }
  if (!(options.timeoutMs > 0)) {
    log(`${label}: no time left for the request`);
    return null;
  }
  const deadlineAt = options.clock.now() + options.timeoutMs;
  const controller = new AbortController();
  let stop: 'timeout' | 'cancel' | null = null;
  const halt = (reason: 'timeout' | 'cancel'): void => {
    if (stop === null) {
      stop = reason;
      controller.abort();
    }
  };
  const HALTED = Symbol('halted');
  const stopped = new Promise<typeof HALTED>((resolve) => {
    controller.signal.addEventListener('abort', () => resolve(HALTED), { once: true });
  });
  const timer = options.clock.after(options.timeoutMs, () => halt('timeout'));
  const onAbort = (): void => halt('cancel');
  signal.addEventListener('abort', onAbort, { once: true });

  const exchange = async (): Promise<unknown> => {
    const response = await options.fetch(options.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...options.headers },
      body: JSON.stringify(options.body),
      signal: controller.signal,
      redirect: 'error',
    });
    if (!response.ok) {
      log(`${label}: HTTP ${response.status}`);
      return null;
    }
    const text = await response.text();
    if (text.length > MAX_RESPONSE_CHARS) {
      log(`${label}: reply too large`);
      return null;
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      log(`${label}: reply was not JSON`);
      return null;
    }
  };

  try {
    const work = exchange().catch((): null => {
      if (stop === null) {
        log(`${label}: network error`);
      }
      return null;
    });
    const result = await Promise.race([work, stopped]);
    if (result === HALTED || stop !== null || (result !== null && options.clock.now() >= deadlineAt)) {
      log(
        stop !== 'cancel'
          ? `${label}: timed out after ${options.timeoutMs}ms`
          : `${label}: cancelled because its game ended`,
      );
      return null;
    }
    return result;
  } finally {
    timer.cancel();
    signal.removeEventListener('abort', onAbort);
    controller.abort();
  }
}

/**
 * Reads the JSON object in a model's text reply: trims, strips a surrounding ```json fence, parses,
 * and falls back to the outermost `{...}` when the model wrapped the object in a sentence.
 */
export function parseModelJson(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  const fenced = /^```[a-zA-Z]*\s*\n?([\s\S]*?)\n?```$/.exec(trimmed);
  const candidates = [fenced?.[1]?.trim() ?? trimmed];
  const first = trimmed.indexOf('{');
  const last = trimmed.lastIndexOf('}');
  if (first !== -1 && last > first) {
    candidates.push(trimmed.slice(first, last + 1));
  }
  for (const candidate of candidates) {
    try {
      const value: unknown = JSON.parse(candidate);
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        return value as Record<string, unknown>;
      }
      // Valid JSON of another shape is an invalid decision, not prose around an object.
      return null;
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

export type ReasoningStyle = 'xai' | 'openrouter' | 'none';

export interface ChatClientOptions {
  baseUrl: string;
  apiKey: string;
  /** Provider name for log lines. */
  label: string;
  /** `xai` sends `reasoning_effort`, `openrouter` sends `reasoning: { effort }`, `none` sends neither. */
  reasoning: ReasoningStyle;
  effort: string | null;
  /** OpenRouter only: route to endpoints that support structured output. */
  requireParameters: boolean;
  clock?: Clock;
  fetch?: FetchLike;
  log?: (line: string) => void;
}

export interface ChatRequest {
  model: string;
  system: string;
  prompt: string;
  maxTokens: number;
  schemaName: string;
  schema: Readonly<Record<string, unknown>>;
  timeoutMs: number;
  signal: AbortSignal;
}

/** Removes the `$schema` keyword, which strict structured-output endpoints reject. */
export function providerSchema(schema: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = schema;
  return rest;
}

export class ChatClient {
  private readonly clock: Clock;
  private readonly fetchImpl: FetchLike;
  private readonly log: (line: string) => void;

  constructor(private readonly options: ChatClientOptions) {
    this.clock = options.clock ?? createSystemClock();
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.log = options.log ?? (() => undefined);
  }

  /** The assistant text of one completion, or null. */
  async complete(request: ChatRequest): Promise<string | null> {
    const { options } = this;
    const body: Record<string, unknown> = {
      model: request.model,
      messages: [
        { role: 'system', content: request.system },
        { role: 'user', content: request.prompt },
      ],
      max_tokens: request.maxTokens,
      response_format: {
        type: 'json_schema',
        json_schema: { name: request.schemaName, schema: providerSchema(request.schema), strict: true },
      },
    };
    if (options.effort !== null) {
      if (options.reasoning === 'xai') {
        body.reasoning_effort = options.effort;
      } else if (options.reasoning === 'openrouter') {
        body.reasoning = { effort: options.effort };
      }
    }
    if (options.requireParameters) {
      body.provider = { require_parameters: true };
    }
    const reply = await postJson({
      url: `${options.baseUrl}/chat/completions`,
      headers: { authorization: `Bearer ${options.apiKey}` },
      body,
      timeoutMs: request.timeoutMs,
      signal: request.signal,
      clock: this.clock,
      fetch: this.fetchImpl,
      label: options.label,
      log: this.log,
    });
    return this.contentOf(reply);
  }

  /** The JSON object a model wrote, or null. */
  async completeJson(request: ChatRequest): Promise<Record<string, unknown> | null> {
    const text = await this.complete(request);
    return text === null ? null : parseModelJson(text);
  }

  private contentOf(reply: unknown): string | null {
    if (typeof reply !== 'object' || reply === null) {
      return null;
    }
    const record = reply as { error?: unknown; choices?: unknown };
    if (record.error !== undefined && record.error !== null) {
      this.log(`${this.options.label}: error in reply`);
      return null;
    }
    const choice = Array.isArray(record.choices)
      ? (record.choices[0] as { message?: unknown; finish_reason?: unknown } | null | undefined)
      : undefined;
    const message = choice?.message;
    const refusal = (message as { refusal?: unknown } | null | undefined)?.refusal;
    if ((typeof refusal === 'string' && refusal.trim() !== '') || choice?.finish_reason === 'content_filter') {
      this.log(`${this.options.label}: refused`);
      return null;
    }
    if (choice?.finish_reason === 'length') {
      this.log(`${this.options.label}: reply reached its token limit`);
      return null;
    }
    const content = (message as { content?: unknown } | undefined)?.content;
    if (typeof content !== 'string' || content.trim() === '') {
      this.log(`${this.options.label}: empty reply`);
      return null;
    }
    return content;
  }
}
