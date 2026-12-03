// Test-only local model provider: an OpenAI-compatible chat completions endpoint on loopback. The
// real server process talks to it over HTTP (XAI_BASE_URL), so provider schemas, screening, and
// cancellation run end to end without any live service or spend. Behavior is switchable per test.

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

export type Behavior = 'ok' | 'fail' | 'hang';

export interface FakeProvider {
  readonly url: string;
  /** Screening verdict requests. `fail` answers HTTP 500; `hang` never answers. */
  screening: Behavior;
  /** Every other decision request. */
  agents: Behavior;
  /** Requests received, by schema name. */
  readonly seen: Map<string, number>;
  /** Hung requests the client has since abandoned (the server aborted them). */
  aborted: number;
  /** Hung requests still open. */
  open: number;
  close(): Promise<void>;
}

function promptOf(body: { messages?: { content: string }[] }): string {
  return body.messages?.[1]?.content ?? '';
}

function answerFor(name: string, prompt: string): unknown {
  switch (name) {
    case 'screen_verdict':
      return { allowed: true, reason: '' };
    case 'speak_turn':
      return { notes: 'watching', message: 'Someone here keeps dodging and I do not like it' };
    case 'icebreaker_answers':
      return { notes: 'kept it simple', answers: ['toast with butter', 'cereal before bed', 'noodles with too much chili', 'fries dipped in a milkshake'] };
    case 'accusations':
      return { notes: 'n', accuse: /chosen from ([^.]+)\.\s/.exec(prompt)?.[1]?.split(', ') ?? [] };
    case 'vote':
      return { notes: 'n', vote: /you raise your hand for \(([^)]+)\)/.exec(prompt)?.[1]?.split(/, | or /)[0] ?? '' };
    case 'blackout_target': {
      const names = /(?:Possible targets \(the humans\)|Options): ([^.\n]+)\./.exec(prompt)?.[1]?.split(', ') ?? [];
      return { notes: 'n', target: names[0] ?? '' };
    }
    case 'status_vote':
      return { notes: 'n', raise: false };
    case 'day_reaction':
      return { notes: 'n', action: 'thumbs_up' };
    case 'challenge_request':
      return { notes: 'n', action: 'pass' };
    case 'challenge_grant':
      return { notes: 'n', give_floor_to: '' };
    default:
      return undefined;
  }
}

export async function startFakeProvider(): Promise<FakeProvider> {
  const state = { screening: 'ok' as Behavior, agents: 'ok' as Behavior, seen: new Map<string, number>(), aborted: 0, open: 0 };
  const respond = (res: ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      let body: { messages?: { content: string }[]; response_format?: { json_schema?: { name?: string } } };
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as typeof body;
      } catch {
        respond(res, 400, {});
        return;
      }
      const name = body.response_format?.json_schema?.name ?? 'unknown';
      state.seen.set(name, (state.seen.get(name) ?? 0) + 1);
      const behavior = name === 'screen_verdict' ? state.screening : state.agents;
      if (behavior === 'fail') {
        respond(res, 500, { error: 'provider unavailable' });
        return;
      }
      if (behavior === 'hang') {
        state.open += 1;
        res.on('close', () => {
          state.open -= 1;
          state.aborted += 1;
        });
        return;
      }
      const answer = answerFor(name, promptOf(body));
      if (answer === undefined) {
        respond(res, 400, {});
        return;
      }
      respond(res, 200, { choices: [{ message: { content: JSON.stringify(answer) } }] });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    get screening() {
      return state.screening;
    },
    set screening(value) {
      state.screening = value;
    },
    get agents() {
      return state.agents;
    },
    set agents(value) {
      state.agents = value;
    },
    seen: state.seen,
    get aborted() {
      return state.aborted;
    },
    get open() {
      return state.open;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  } as FakeProvider;
}
