// Test-only fake of the Clerk Backend API and of a signing key pair, served on loopback. It lets the
// Clerk adapter run over real HTTP and real RS256 signatures without a network or a Clerk
// instance. Nothing under src/ imports this file.

import { createServer, type IncomingMessage, type Server } from 'node:http';
import { createSign, generateKeyPairSync, type KeyObject } from 'node:crypto';

export const FAKE_SECRET_KEY = 'sk_test_fixture_secret';

export interface FakeClerkEmail {
  id: string;
  email_address: string;
  verification: { status: string } | null;
}

export interface FakeClerkUser {
  id: string;
  banned: boolean;
  locked: boolean;
  first_name: string | null;
  last_name: string | null;
  username: string | null;
  primary_email_address_id: string | null;
  email_addresses: FakeClerkEmail[];
  private_metadata: Record<string, unknown>;
  public_metadata: Record<string, unknown>;
}

export interface FakeClerkSession {
  id: string;
  user_id: string;
  status: string;
  expire_at: number;
}

export interface KeyPair {
  readonly privateKey: KeyObject;
  readonly publicPem: string;
  readonly jwk: Record<string, unknown>;
  readonly kid: string;
}

export function makeKeyPair(kid: string): KeyPair {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    privateKey,
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    jwk: { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' },
    kid,
  };
}

function b64(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** A signed RS256 session token. `claims` overrides or removes (undefined) standard claims. */
export function signToken(
  pair: KeyPair,
  claims: Record<string, unknown> = {},
  header: Record<string, unknown> = {},
): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: Record<string, unknown> = { sub: 'user_pat', sid: 'sess_pat', iat: now, exp: now + 300, ...claims };
  for (const [key, value] of Object.entries(payload)) {
    if (value === undefined) {
      delete payload[key];
    }
  }
  const head = b64({ alg: 'RS256', typ: 'JWT', kid: pair.kid, ...header });
  const body = b64(payload);
  const signature = createSign('RSA-SHA256').update(`${head}.${body}`).sign(pair.privateKey).toString('base64url');
  return `${head}.${body}.${signature}`;
}

export function clerkUser(label: string, options: { verified?: boolean; email?: string | null; metadata?: Record<string, unknown> } = {}): FakeClerkUser {
  const email = options.email === undefined ? `${label}@example.test` : options.email;
  return {
    id: `user_${label}`,
    banned: false,
    locked: false,
    first_name: 'Pat',
    last_name: 'Player',
    username: null,
    primary_email_address_id: email === null ? null : `idn_${label}`,
    email_addresses:
      email === null
        ? []
        : [{ id: `idn_${label}`, email_address: email, verification: { status: options.verified === false ? 'unverified' : 'verified' } }],
    private_metadata: options.metadata ?? {},
    public_metadata: {},
  };
}

export interface FakeClerk {
  readonly url: string;
  readonly users: Map<string, FakeClerkUser>;
  readonly sessions: Map<string, FakeClerkSession>;
  readonly keys: KeyPair[];
  /** Every request as `METHOD path`, in order. */
  readonly calls: string[];
  /** Bodies of PATCH requests. */
  readonly patches: unknown[];
  /** Force this status for the next matching path prefix, once. */
  failNext: { prefix: string; status: number } | null;
  close(): Promise<void>;
}

export async function startFakeClerk(keys: KeyPair[], port = 0): Promise<FakeClerk> {
  const users = new Map<string, FakeClerkUser>();
  const sessions = new Map<string, FakeClerkSession>();
  const calls: string[] = [];
  const patches: unknown[] = [];
  const state: { failNext: { prefix: string; status: number } | null } = { failNext: null };

  const readBody = (req: IncomingMessage): Promise<string> =>
    new Promise((resolve) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        resolve(Buffer.concat(chunks).toString('utf8'));
      });
    });

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://localhost');
      calls.push(`${req.method} ${url.pathname}`);
      const send = (status: number, body: unknown): void => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      if (req.headers.authorization !== `Bearer ${FAKE_SECRET_KEY}`) {
        send(401, { errors: [{ message: 'bad secret' }] });
        return;
      }
      const forced = state.failNext;
      if (forced !== null && url.pathname.startsWith(forced.prefix)) {
        state.failNext = null;
        send(forced.status, { errors: [{ message: 'forced failure' }] });
        return;
      }
      const path = url.pathname;
      if (req.method === 'GET' && path === '/v1/jwks') {
        send(200, { keys: keys.map((key) => key.jwk) });
        return;
      }
      if (req.method === 'GET' && path === '/v1/users/count') {
        send(200, { object: 'total_count', total_count: users.size });
        return;
      }
      if (req.method === 'GET' && path === '/v1/users') {
        const offset = Number(url.searchParams.get('offset') ?? '0');
        const limit = Number(url.searchParams.get('limit') ?? '10');
        send(200, [...users.values()].slice(offset, offset + limit));
        return;
      }
      const userMatch = /^\/v1\/users\/([^/]+)(\/metadata)?$/.exec(path);
      if (userMatch !== null) {
        const user = users.get(decodeURIComponent(userMatch[1] ?? ''));
        if (user === undefined) {
          send(404, { errors: [{ message: 'not found' }] });
          return;
        }
        if (req.method === 'GET' && userMatch[2] === undefined) {
          send(200, user);
          return;
        }
        if (req.method === 'PATCH' && userMatch[2] !== undefined) {
          const body = JSON.parse(await readBody(req)) as { private_metadata?: Record<string, unknown> };
          patches.push(body);
          user.private_metadata = { ...user.private_metadata, ...(body.private_metadata ?? {}) };
          send(200, user);
          return;
        }
      }
      const sessionMatch = /^\/v1\/sessions\/([^/]+)$/.exec(path);
      if (sessionMatch !== null && req.method === 'GET') {
        const session = sessions.get(decodeURIComponent(sessionMatch[1] ?? ''));
        if (session === undefined) {
          send(404, { errors: [{ message: 'not found' }] });
          return;
        }
        send(200, session);
        return;
      }
      send(404, { errors: [{ message: 'no route' }] });
    })();
  });

  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  const address = server.address();
  const boundPort = typeof address === 'object' && address !== null ? address.port : 0;

  return {
    url: `http://127.0.0.1:${boundPort}`,
    users,
    sessions,
    keys,
    calls,
    patches,
    get failNext() {
      return state.failNext;
    },
    set failNext(value) {
      state.failNext = value;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}

/** A recording HTTP server standing in for the email provider. */
export interface FakeMailApi {
  readonly url: string;
  readonly requests: { headers: Record<string, string | string[] | undefined>; body: unknown }[];
  status: number;
  close(): Promise<void>;
}

export async function startFakeMailApi(): Promise<FakeMailApi> {
  const requests: FakeMailApi['requests'] = [];
  const state = { status: 200 };
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      requests.push({ headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') as unknown });
      res.writeHead(state.status, { 'Content-Type': 'application/json' });
      res.end('{}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    get status() {
      return state.status;
    },
    set status(value) {
      state.status = value;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => {
          resolve();
        });
      }),
  };
}
