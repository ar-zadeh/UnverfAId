// Anthropic Messages client with structured output (build/05 section 2.4, ClaudeBrain.ask).
// The brief describes the Anthropic SDK; this project has no SDK dependency, so the same request is
// sent with global fetch: the system prompt is one cached text block, `output_config` carries the
// effort and the JSON schema, there are no retries, and a `refusal` stop reason is no answer.

import { parseModelJson, postJson, providerSchema, type FetchLike } from './chat-client.js';
import { createSystemClock } from './clock.js';
import type { AnthropicCredential } from './config.js';
import type { Clock } from './services.js';

export const ANTHROPIC_VERSION = '2023-06-01';
export const ANTHROPIC_BASE_URL = 'https://api.anthropic.com';

export interface AnthropicClientOptions {
  credential: AnthropicCredential;
  baseUrl?: string;
  clock?: Clock;
  fetch?: FetchLike;
  log?: (line: string) => void;
}

export interface AnthropicRequest {
  model: string;
  system: string;
  prompt: string;
  maxTokens: number;
  effort: string;
  schema: Readonly<Record<string, unknown>>;
  timeoutMs: number;
  signal: AbortSignal;
}

export class AnthropicClient {
  private readonly clock: Clock;
  private readonly fetchImpl: FetchLike;
  private readonly log: (line: string) => void;
  private readonly baseUrl: string;

  constructor(private readonly options: AnthropicClientOptions) {
    this.clock = options.clock ?? createSystemClock();
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.log = options.log ?? (() => undefined);
    this.baseUrl = (options.baseUrl ?? ANTHROPIC_BASE_URL).replace(/\/+$/, '');
  }

  /** The JSON object Claude wrote, or null on any failure or refusal. */
  async completeJson(request: AnthropicRequest): Promise<Record<string, unknown> | null> {
    const { credential } = this.options;
    const headers: Record<string, string> = { 'anthropic-version': ANTHROPIC_VERSION };
    if (credential.kind === 'api-key') {
      headers['x-api-key'] = credential.value;
    } else {
      headers.authorization = `Bearer ${credential.value}`;
    }
    const reply = await postJson({
      url: `${this.baseUrl}/v1/messages`,
      headers,
      body: {
        model: request.model,
        max_tokens: request.maxTokens,
        system: [{ type: 'text', text: request.system, cache_control: { type: 'ephemeral' } }],
        messages: [{ role: 'user', content: request.prompt }],
        output_config: {
          effort: request.effort,
          format: { type: 'json_schema', schema: providerSchema(request.schema) },
        },
      },
      timeoutMs: request.timeoutMs,
      signal: request.signal,
      clock: this.clock,
      fetch: this.fetchImpl,
      label: 'Anthropic',
      log: this.log,
    });
    if (typeof reply !== 'object' || reply === null) {
      return null;
    }
    const record = reply as { type?: unknown; stop_reason?: unknown; content?: unknown };
    if (record.type === 'error') {
      this.log('Anthropic: error in reply');
      return null;
    }
    if (record.stop_reason === 'refusal') {
      this.log('Anthropic: refused');
      return null;
    }
    if (record.stop_reason === 'max_tokens') {
      this.log('Anthropic: reply reached its token limit');
      return null;
    }
    const blocks = Array.isArray(record.content) ? (record.content as unknown[]) : [];
    for (const block of blocks) {
      if (typeof block !== 'object' || block === null) {
        continue;
      }
      const { type, text } = block as { type?: unknown; text?: unknown };
      if (type === 'text' && typeof text === 'string') {
        return parseModelJson(text);
      }
    }
    this.log('Anthropic: empty reply');
    return null;
  }
}
