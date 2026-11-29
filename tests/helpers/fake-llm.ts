// Test-only fake provider transport and fixtures for the 05 AI and Narrator tests. Offline: the
// fake `fetch` answers from a script and never opens a socket. Lives under tests/helpers and is
// never imported from src/.

import { FIXTURE_CONFIG } from './fixture-config.js';
import {
  neutralPersonas,
} from '../../src/server/agents/mock-brain.js';
import type { BrainIdentity, TableInfo } from '../../src/server/agents/contract.js';
import type { FetchLike } from '../../src/server/chat-client.js';
import { type GameConfig, type Role } from '../../src/shared/protocol.js';

export interface RecordedRequest {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  signal: AbortSignal | null | undefined;
}

export type FakeReply = Response | Record<string, unknown> | string | null | Error;

export interface FakeFetch {
  fetch: FetchLike;
  requests: RecordedRequest[];
}

/**
 * A JSON reply. It is a small Response look-alike whose `text()` settles in microtasks, so a game
 * driven only by a fake clock sees provider answers without any real timer or I/O turn.
 */
export function json(status: number, body: unknown): Response {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: () => Promise.resolve(text),
  } as unknown as Response;
}

/** An OpenAI-compatible completion whose assistant text is `content`. */
export function chatCompletion(content: unknown): Response {
  return json(200, { choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }] });
}

/** An Anthropic Messages reply whose first text block is `content`. */
export function anthropicMessage(content: unknown, stopReason = 'end_turn'): Response {
  return json(200, {
    type: 'message',
    stop_reason: stopReason,
    content: [{ type: 'text', text: typeof content === 'string' ? content : JSON.stringify(content) }],
  });
}

/**
 * A fake `fetch`. `script` returns the reply for each request: a Response, an object (sent as a
 * chat completion), a string (the assistant text), null (never answers, and ignores abort), or an
 * Error (a network failure).
 */
export function fakeFetch(script: (request: RecordedRequest, index: number) => FakeReply | Promise<FakeReply>): FakeFetch {
  const requests: RecordedRequest[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries((init.headers ?? {}) as Record<string, string>)) {
      headers[key.toLowerCase()] = value;
    }
    const request: RecordedRequest = {
      url,
      headers,
      body: JSON.parse(String(init.body)) as Record<string, unknown>,
      signal: init.signal,
    };
    const index = requests.length;
    requests.push(request);
    const reply = await script(request, index);
    if (reply === null) {
      return new Promise<Response>(() => undefined);
    }
    if (reply instanceof Error) {
      throw reply;
    }
    if (typeof (reply as { text?: unknown }).text === 'function') {
      return reply as Response;
    }
    return chatCompletion(reply);
  };
  return { fetch: fetchImpl, requests };
}

/** The persona habits are all zero, so typing variation never changes a reply. */
export function seatIdentity(codename: string, role: Role, seat = 0): BrainIdentity {
  return { seat, codename, role, persona: neutralPersonas(1)[0] as BrainIdentity['persona'] };
}

export function tableInfo(overrides: Partial<TableInfo> = {}): TableInfo {
  return {
    playerCount: 6,
    aiCount: 2,
    humanCount: 4,
    infiltratorSide: 'ai',
    hasGuardian: true,
    hasExaminer: true,
    ...overrides,
  };
}

export function gameConfig(overrides: Partial<GameConfig> = {}): GameConfig {
  return { ...structuredClone(FIXTURE_CONFIG), ...overrides } as GameConfig;
}

/** A Brain base context. */
export function baseContext(signal: AbortSignal, overrides: Record<string, unknown> = {}) {
  return {
    transcript: '--- Day 1 ---\nAsh: "cedar has been way too quiet"',
    living: ['Ash', 'Birch', 'Cedar', 'Dune', 'Ember', 'Flint'],
    allies: [] as string[],
    day: 1,
    signal,
    ...overrides,
  };
}
