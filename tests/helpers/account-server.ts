// Test-only account server: a real HTTP and WebSocket server on loopback with the real access
// service, ticket store, and origin policy over a fake identity provider and fake email sender.
// Nothing under src/ imports this file, and nothing here is reachable from a running application.

import http from 'node:http';
import { WebSocket, type RawData } from 'ws';
import { AccessService } from '../../src/server/access.js';
import { OriginPolicy } from '../../src/server/origin.js';
import { Runtime, type RuntimeOptions } from '../../src/server/runtime.js';
import { TicketStore } from '../../src/server/socket-tickets.js';
import type { CreateServerOptions } from '../../src/server/server.js';
import { ticketSubprotocols } from '../../src/shared/access.js';
import type { ClientMessage, ServerMessage } from '../../src/shared/protocol.js';
import { FakeIdentity, FakeNotifier } from './fake-identity.js';
import { startTestServer, type TestServer } from './server.js';

export const OWNER_EMAIL = 'boss@example.test';

/** The address of a running account server: all the HTTP and socket helpers below need. */
export interface AccountEndpoint {
  readonly port: number;
  readonly origin: string;
}

export interface AccountServer extends AccountEndpoint {
  readonly server: TestServer;
  readonly port: number;
  readonly origin: string;
  readonly identity: FakeIdentity;
  readonly notifier: FakeNotifier;
  readonly tickets: TicketStore;
  readonly runtime: Runtime;
  readonly ownerToken: string;
}

export interface AccountServerOptions {
  handshakeDeadlineMs?: number;
  heartbeatMs?: number;
  reauthMs?: number;
  runtime?: RuntimeOptions;
  server?: Partial<CreateServerOptions>;
}

/** The runtime is built here so the denial callback can reach it before the server exists. */
export async function startAccountServer(options: AccountServerOptions = {}): Promise<AccountServer> {
  const identity = new FakeIdentity();
  const notifier = new FakeNotifier();
  const tickets = new TicketStore({ now: () => Date.now() });
  const runtime = new Runtime(options.runtime);
  const service = new AccessService({
    provider: identity,
    notifier,
    ownerEmail: OWNER_EMAIL,
    tickets,
    now: () => Date.now(),
    onRevoked: (userId) => {
      runtime.closeUser(userId, 4003, 'Sign-in or approval required');
    },
  });
  const ownerToken = identity.addUser('boss', { email: OWNER_EMAIL });
  const server = await startTestServer({
    accounts: {
      service,
      tickets,
      origins: new OriginPolicy({ publicUrl: null, allowHostOrigin: true }),
      handshakeDeadlineMs: options.handshakeDeadlineMs,
    },
    runtime,
    heartbeatMs: options.heartbeatMs,
    reauthMs: options.reauthMs,
    ...options.server,
  });
  return {
    server,
    port: server.port,
    origin: `http://127.0.0.1:${server.port}`,
    identity,
    notifier,
    tickets,
    runtime,
    ownerToken,
  };
}

export interface JsonResponse {
  readonly status: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly text: string;
  readonly json: unknown;
}

export interface JsonRequest {
  token?: string;
  origin?: string | null;
  body?: string;
  headers?: Record<string, string>;
}

/** One HTTP request to the loopback server. `origin: null` sends no Origin header. */
export function request(account: AccountEndpoint, method: string, path: string, options: JsonRequest = {}): Promise<JsonResponse> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    if (options.token !== undefined) {
      headers.Authorization = `Bearer ${options.token}`;
    }
    const origin = options.origin === undefined ? account.origin : options.origin;
    if (origin !== null) {
      headers.Origin = origin;
    }
    if (options.body !== undefined) {
      headers['Content-Type'] ??= 'application/json';
      headers['Content-Length'] = String(Buffer.byteLength(options.body));
    }
    const req = http.request({ host: '127.0.0.1', port: account.port, method, path, headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json: unknown;
        try {
          json = JSON.parse(text);
        } catch {
          json = undefined;
        }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json });
      });
    });
    req.setTimeout(5_000, () => {
      req.destroy(new Error('request timed out'));
    });
    req.on('error', reject);
    req.end(options.body);
  });
}

/** Signs in a fake user with an approved status and returns its bearer token. */
export function approvedUser(account: Pick<AccountServer, 'identity'>, label: string): string {
  const token = account.identity.addUser(label);
  account.identity.setStatus(label, 'approved');
  return token;
}

export async function fetchTicket(account: AccountEndpoint, token: string, origin = account.origin): Promise<string> {
  const response = await request(account, 'POST', '/api/auth/socket-ticket', { token, origin });
  const ticket = (response.json as { ticket?: string } | undefined)?.ticket;
  if (response.status !== 200 || ticket === undefined) {
    throw new Error(`ticket request failed with ${response.status}: ${response.text}`);
  }
  return ticket;
}

export type SocketOutcome =
  | { kind: 'open'; socket: GameSocket }
  | { kind: 'refused'; status: number }
  | { kind: 'error'; message: string };

/** A game socket that records every frame and its close. */
export class GameSocket {
  readonly messages: ServerMessage[] = [];
  readonly raw: string[] = [];
  closed: { code: number; reason: string } | null = null;
  private readonly closeWaiters: ((value: { code: number; reason: string }) => void)[] = [];

  constructor(readonly ws: WebSocket) {
    ws.on('message', (data: RawData) => {
      const text = Buffer.isBuffer(data) ? data.toString('utf8') : Buffer.concat(data as Buffer[]).toString('utf8');
      this.raw.push(text);
      this.messages.push(JSON.parse(text) as ServerMessage);
    });
    ws.on('close', (code, reason) => {
      this.closed = { code, reason: reason.toString('utf8') };
      for (const waiter of this.closeWaiters.splice(0)) {
        waiter(this.closed);
      }
    });
    ws.on('error', () => undefined);
  }

  send(message: ClientMessage | string): void {
    this.ws.send(typeof message === 'string' ? message : JSON.stringify(message));
  }

  of<T extends ServerMessage['t']>(type: T): Extract<ServerMessage, { t: T }>[] {
    return this.messages.filter((m): m is Extract<ServerMessage, { t: T }> => m.t === type);
  }

  last<T extends ServerMessage['t']>(type: T): Extract<ServerMessage, { t: T }> | undefined {
    return this.of(type).at(-1);
  }

  waitFor(predicate: () => boolean, label: string, timeoutMs = 3_000): Promise<void> {
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const tick = (): void => {
        if (predicate()) {
          resolve();
        } else if (Date.now() - started > timeoutMs) {
          reject(new Error(`timed out waiting for ${label}; frames: ${this.raw.join(' | ')}`));
        } else {
          setTimeout(tick, 5);
        }
      };
      tick();
    });
  }

  waitForClose(timeoutMs = 3_000): Promise<{ code: number; reason: string }> {
    if (this.closed !== null) {
      return Promise.resolve(this.closed);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('socket did not close in time'));
      }, timeoutMs);
      this.closeWaiters.push((value) => {
        clearTimeout(timer);
        resolve(value);
      });
    });
  }

  close(): void {
    this.ws.terminate();
  }
}

export interface ConnectOptions {
  protocols?: string[];
  origin?: string | null;
  path?: string;
  autoPong?: boolean;
}

/** Opens a socket with an explicit subprotocol list and origin. */
export function connectRaw(account: AccountEndpoint, options: ConnectOptions = {}): Promise<SocketOutcome> {
  return new Promise((resolve) => {
    const headers: Record<string, string> = {};
    const origin = options.origin === undefined ? account.origin : options.origin;
    if (origin !== null) {
      headers.Origin = origin;
    }
    const ws = new WebSocket(`ws://127.0.0.1:${account.port}${options.path ?? '/ws'}`, options.protocols ?? [], {
      headers,
      autoPong: options.autoPong ?? true,
    });
    ws.once('open', () => {
      resolve({ kind: 'open', socket: new GameSocket(ws) });
    });
    ws.once('unexpected-response', (_req, res) => {
      res.resume();
      resolve({ kind: 'refused', status: res.statusCode ?? 0 });
    });
    ws.once('error', (error) => {
      resolve({ kind: 'error', message: error.message });
    });
  });
}

/** Fetches a fresh ticket and opens an authenticated game socket. Throws unless it opens. */
export async function openGameSocket(account: AccountEndpoint, token: string, options: ConnectOptions = {}): Promise<GameSocket> {
  const ticket = await fetchTicket(account, token, options.origin ?? account.origin);
  const outcome = await connectRaw(account, { ...options, protocols: ticketSubprotocols(ticket) });
  if (outcome.kind !== 'open') {
    throw new Error(`socket did not open: ${JSON.stringify(outcome)}`);
  }
  return outcome.socket;
}
