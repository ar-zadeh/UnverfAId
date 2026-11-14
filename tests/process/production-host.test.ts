// 07-hosting: the real server entry, started in production mode as a separate process against a
// fake Clerk backend on loopback. Offline: no live provider, no real email, dummy settings only.
// Covers startup output, health and readiness, client and media serving, SPA and error routes, the
// account gate (mock AI never bypasses it), exact origins, trusted-proxy accounting, and, off Windows,
// SIGINT and SIGTERM shutdown with 1012 closures.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { GameSocket } from '../helpers/account-server.js';
import { cleanChildEnv } from '../helpers/env.js';
import { clerkUser, FAKE_SECRET_KEY, makeKeyPair, signToken, startFakeClerk, type FakeClerk, type KeyPair } from '../helpers/fake-clerk.js';
import { useProjectFixtures, type ProjectFixture } from '../helpers/project-fixture.js';
import { ticketSubprotocols } from '../../src/shared/access.js';

const PUBLIC_URL = 'https://game.example.test';
const STARTUP_LINE = /^AI Against Humanity server listening on port (\d+) \(production\)\r?$/m;
const TEST_TIMEOUT_MS = 60_000;
const INDEX_HTML = '<!doctype html><html><title>fixture-shell</title></html>\n';
const CREDITS = 'Voice credits fixture\n';
const MODEL_BYTES = Buffer.from([0x67, 0x6c, 0x54, 0x46, 0x00, 0xff, 0x10]);

const newFixture = useProjectFixtures();
const running = new Set<Running>();

interface Running {
  readonly child: ChildProcess;
  readonly port: number;
  stdout: string;
  stderr: string;
  readonly exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

let pair: KeyPair;
let clerk: FakeClerk;
let token: string;

beforeAll(async () => {
  pair = makeKeyPair('kid_host');
  clerk = await startFakeClerk([pair]);
  clerk.users.set('user_pat', clerkUser('pat', { metadata: { gameAccess: { status: 'approved' } } }));
  clerk.users.set('user_new', clerkUser('new'));
  clerk.sessions.set('sess_pat', { id: 'sess_pat', user_id: 'user_pat', status: 'active', expire_at: Date.now() + 3_600_000 });
  token = signToken(pair, { sub: 'user_pat', sid: 'sess_pat', exp: Math.floor(Date.now() / 1000) + 3_600 });
});

afterAll(async () => {
  await clerk.close();
});

afterEach(async () => {
  const servers = [...running];
  running.clear();
  for (const server of servers) {
    kill(server.child);
  }
  // The project copy is deleted next, and the process must have released its working directory.
  await Promise.all(servers.map((server) => server.exited));
});

function kill(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    child.kill('SIGKILL');
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      probe.close(() => {
        resolve(port);
      });
    });
  });
}

function writeClient(fixture: ProjectFixture): string {
  const dir = path.join(fixture.root, 'dist', 'client');
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'models'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'index.html'), INDEX_HTML);
  fs.writeFileSync(path.join(dir, 'assets', 'app.js'), 'console.log("app");\n');
  fs.writeFileSync(path.join(dir, 'voice-credits.txt'), CREDITS);
  fs.writeFileSync(path.join(dir, 'models', 'a.glb'), MODEL_BYTES);
  return dir;
}

/** Starts `src/server/index.ts` in production mode from a disposable project copy. */
async function startProduction(extra: Record<string, string> = {}): Promise<Running> {
  const fixture = newFixture();
  writeClient(fixture);
  const port = await freePort();
  const env = cleanChildEnv({
    PORT: String(port),
    BIND_HOST: '127.0.0.1',
    LLM_MODE: 'mock',
    CLERK_SECRET_KEY: FAKE_SECRET_KEY,
    CLERK_API_URL: clerk.url,
    CLERK_JWT_KEY: pair.publicPem,
    GAME_OWNER_EMAIL: 'boss@example.test',
    APP_PUBLIC_URL: PUBLIC_URL,
    SHUTDOWN_TIMEOUT_MS: '3000',
    ...extra,
  });
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/server/index.ts', '--mode=production'], {
    cwd: fixture.root,
    env,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once('close', (code, signal) => {
      resolve({ code, signal });
    });
  });
  const state: Running = { child, port, stdout: '', stderr: '', exited };
  running.add(state);
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    state.stdout += chunk;
  });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    state.stderr += chunk;
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`no startup line. stdout: ${state.stdout} stderr: ${state.stderr}`));
    }, 30_000);
    const check = setInterval(() => {
      if (STARTUP_LINE.test(state.stdout) && state.stderr.includes('[host] Bound to')) {
        clearTimeout(timer);
        clearInterval(check);
        resolve();
      }
    }, 20);
    void exited.then(() => {
      clearTimeout(timer);
      clearInterval(check);
      reject(new Error(`exited before startup. stderr: ${state.stderr}`));
    });
  });
  return state;
}

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  text: string;
}

function get(server: Running, method: string, urlPath: string, headers: Record<string, string> = {}, body?: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port: server.port, method, path: urlPath, headers, agent: false },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const buffer = Buffer.concat(chunks);
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: buffer, text: buffer.toString('utf8') });
        });
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

function authed(extra: Record<string, string> = {}): Record<string, string> {
  return { Authorization: `Bearer ${token}`, Origin: PUBLIC_URL, ...extra };
}

async function ticket(server: Running): Promise<string> {
  const reply = await get(server, 'POST', '/api/auth/socket-ticket', authed({ 'Content-Length': '0' }));
  expect(reply.status).toBe(200);
  return (JSON.parse(reply.text) as { ticket: string }).ticket;
}

async function openSocket(server: Running, forwardedFor?: string): Promise<GameSocket> {
  const value = await ticket(server);
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`, ticketSubprotocols(value), {
    headers: { Origin: PUBLIC_URL, ...(forwardedFor === undefined ? {} : { 'X-Forwarded-For': forwardedFor }) },
  });
  const socket = new GameSocket(ws);
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => {
      resolve();
    });
    ws.once('error', reject);
    ws.once('unexpected-response', (_req, res) => {
      reject(new Error(`refused with ${String(res.statusCode)}`));
    });
  });
  return socket;
}

/** Creates rooms on `connections` sockets, three per socket, and counts accepted creates. */
async function acceptedCreates(server: Running, forwarded: (index: number) => string, connections: number): Promise<number> {
  let accepted = 0;
  const sockets: GameSocket[] = [];
  for (let index = 0; index < connections; index += 1) {
    const socket = await openSocket(server, forwarded(index));
    sockets.push(socket);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const welcomes = socket.of('welcome').length;
      const errors = socket.of('error').length;
      socket.send({ t: 'create', name: 'Pat' });
      await socket.waitFor(() => socket.of('welcome').length > welcomes || socket.of('error').length > errors, 'create answer');
      if (socket.of('welcome').length > welcomes) {
        accepted += 1;
      }
    }
  }
  for (const socket of sockets) {
    socket.close();
  }
  return accepted;
}

describe('production host process', () => {
  it('starts, reports its bindings, and answers health and readiness', async () => {
    const server = await startProduction({ TRUSTED_PROXIES: '127.0.0.1, 10.0.0.0/8' });
    expect(server.stderr).toContain('[host] Bound to 127.0.0.1; trusted proxies: 2; shutdown timeout: 3000 ms');
    const health = await get(server, 'GET', '/health');
    expect(health.status).toBe(200);
    expect(health.text).toBe('{"status":"ok"}');
    const ready = await get(server, 'GET', '/ready');
    expect(ready.status).toBe(200);
    expect(ready.text).toBe('{"status":"ready"}');
    for (const secret of [FAKE_SECRET_KEY, pair.publicPem, 'boss@example.test']) {
      expect(`${health.text}${ready.text}${server.stdout}${server.stderr}`).not.toContain(secret);
    }
  }, TEST_TIMEOUT_MS);

  it('serves the shell, client routes, assets, and media, and keeps proper errors for everything else', async () => {
    const server = await startProduction();
    for (const url of ['/', '/access-review', '/access-review?user=user_abc']) {
      const reply = await get(server, 'GET', url);
      expect(reply.status, url).toBe(200);
      expect(reply.headers['content-type'], url).toMatch(/^text\/html/);
      expect(reply.text, url).toBe(INDEX_HTML);
    }
    const script = await get(server, 'GET', '/assets/app.js');
    expect(script.status).toBe(200);
    expect(script.headers['content-type']).toMatch(/javascript/);
    const credits = await get(server, 'GET', '/voice-credits.txt');
    expect(credits.status).toBe(200);
    expect(credits.text).toBe(CREDITS);
    const model = await get(server, 'GET', '/models/a.glb');
    expect(model.status).toBe(200);
    expect(model.headers['content-type']).toBe('model/gltf-binary');
    expect(model.body.equals(MODEL_BYTES)).toBe(true);

    for (const url of ['/assets/missing.js', '/models/missing.glb', '/lobby', '/api/nope', '/api']) {
      const reply = await get(server, 'GET', url);
      expect(reply.status, url).toBe(404);
      expect(reply.headers['content-type'], url).toMatch(/^application\/json/);
      expect(reply.text, url).toBe('{"error":"not_found"}');
    }
    expect((await get(server, 'GET', '/%2e%2e%2fpackage.json')).status).toBe(400);
    expect((await get(server, 'POST', '/health')).status).toBe(405);
  }, TEST_TIMEOUT_MS);

  it('keeps the account gate: no anonymous access with mock AI, exact origin, one-time tickets', async () => {
    const server = await startProduction();
    const anonymous = await get(server, 'GET', '/api/auth/session', { Origin: PUBLIC_URL });
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers['cache-control']).toBe('no-store');

    const session = await get(server, 'GET', '/api/auth/session', authed());
    expect(session.status).toBe(200);
    expect(JSON.parse(session.text)).toMatchObject({ userId: 'user_pat', status: 'approved' });

    const wrongOrigin = await get(server, 'POST', '/api/auth/socket-ticket', authed({ Origin: 'https://evil.example.test', 'Content-Length': '0' }));
    expect(wrongOrigin.status).toBe(403);

    const unauthenticatedSocket = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`, ['aah-game'], { headers: { Origin: PUBLIC_URL } });
      ws.once('unexpected-response', (_req, res) => {
        resolve(res.statusCode ?? 0);
      });
      ws.once('open', () => {
        ws.terminate();
        resolve(101);
      });
      ws.once('error', () => undefined);
    });
    expect(unauthenticatedSocket).toBe(401);

    const value = await ticket(server);
    const attempt = (origin: string): Promise<number> =>
      new Promise((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`, ticketSubprotocols(value), { headers: { Origin: origin } });
        ws.once('unexpected-response', (_req, res) => {
          resolve(res.statusCode ?? 0);
        });
        ws.once('open', () => {
          ws.terminate();
          resolve(101);
        });
        ws.once('error', () => undefined);
      });
    expect(await attempt('https://evil.example.test')).toBe(403);
    expect(await attempt(PUBLIC_URL)).toBe(401);

    const socket = await openSocket(server);
    socket.send({ t: 'ping' });
    await socket.waitFor(() => socket.of('pong').length === 1, 'pong');
    socket.close();
  }, TEST_TIMEOUT_MS);

  it('counts forwarded addresses only from a configured proxy', async () => {
    const trusting = await startProduction({ TRUSTED_PROXIES: '127.0.0.1' });
    // Five sockets share one forwarded address: its twelve-create allowance ends after four sockets.
    expect(await acceptedCreates(trusting, () => '203.0.113.10', 5)).toBe(12);
    // Five different forwarded addresses each keep their own allowance.
    expect(await acceptedCreates(trusting, (index) => `203.0.113.${20 + index}`, 5)).toBe(15);

    const ignoring = await startProduction();
    // Without a configured proxy the header is ignored, so different forwarded addresses share the peer's allowance.
    expect(await acceptedCreates(ignoring, (index) => `203.0.113.${40 + index}`, 5)).toBe(12);
  }, TEST_TIMEOUT_MS);

  it('reports readiness failure and refuses sockets when accounts are not configured', async () => {
    const server = await startProduction({ CLERK_SECRET_KEY: '' });
    expect(server.stderr).toContain('Accounts are not configured or are invalid');
    expect((await get(server, 'GET', '/health')).status).toBe(200);
    const ready = await get(server, 'GET', '/ready');
    expect(ready.status).toBe(503);
    expect(JSON.parse(ready.text)).toEqual({ status: 'unavailable', reason: 'accounts_not_configured' });
    expect((await get(server, 'GET', '/api/auth/session')).status).toBe(503);
  }, TEST_TIMEOUT_MS);

  it('refuses an invalid BIND_HOST, TRUSTED_PROXIES, or SHUTDOWN_TIMEOUT_MS before listening', async () => {
    const invalid: Record<string, string>[] = [{ BIND_HOST: 'example.test' }, { TRUSTED_PROXIES: '*' }, { SHUTDOWN_TIMEOUT_MS: '5' }];
    for (const extra of invalid) {
      await expect(startProduction(extra)).rejects.toThrow(/exited before startup/);
    }
  }, TEST_TIMEOUT_MS);
});

describe.skipIf(process.platform === 'win32')('graceful shutdown by signal', () => {
  it.each(['SIGTERM', 'SIGINT'] as const)('%s: closes sockets with 1012, stops listening, and exits 0 within the limit', async (signal) => {
    const server = await startProduction();
    const socket = await openSocket(server);
    socket.send({ t: 'create', name: 'Pat' });
    await socket.waitFor(() => socket.of('welcome').length === 1, 'welcome');

    const started = Date.now();
    server.child.kill(signal);
    const closed = await socket.waitForClose(5_000);
    expect(closed.code).toBe(1012);
    const exit = await Promise.race([
      server.exited,
      new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error('process did not exit')), 8_000)),
    ]);
    expect(exit).toEqual({ code: 0, signal: null });
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(server.stderr).toContain(`[host] Received ${signal}; shutting down.`);
    // The listener is gone.
    await expect(get(server, 'GET', '/health')).rejects.toThrow();
  }, TEST_TIMEOUT_MS);

  it('a client that never answers the close frame cannot hold the process past the shutdown limit', async () => {
    const server = await startProduction({ SHUTDOWN_TIMEOUT_MS: '1000' });
    const socket = await openSocket(server);
    socket.send({ t: 'create', name: 'Pat' });
    await socket.waitFor(() => socket.of('welcome').length === 1, 'welcome');
    (socket.ws as unknown as { _socket: { pause(): void } })._socket.pause();

    const started = Date.now();
    server.child.kill('SIGTERM');
    const exit = await Promise.race([
      server.exited,
      new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error('process did not exit')), 8_000)),
    ]);
    expect(exit.code).toBe(1);
    expect(Date.now() - started).toBeLessThan(6_000);
  }, TEST_TIMEOUT_MS);
});
