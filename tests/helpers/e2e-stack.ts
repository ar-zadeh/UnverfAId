// Test-only release stack for the browser suite: the real production server process, started from a
// disposable project copy, behind a local TLS proxy (self-signed certificate, loopback only), with a
// fake Clerk Backend API and a fake Clerk browser script. Identities and keys are generated here and
// are dummy. No live service, email, or provider is contacted; the real .env is never read because
// the server runs from a copy that has none.

import { spawn, spawnSync, execFileSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanChildEnv } from './env.js';
import { clerkUser, FAKE_SECRET_KEY, makeKeyPair, signToken, startFakeClerk, type FakeClerk, type KeyPair } from './fake-clerk.js';
import { createProjectFixture, type ProjectFixture } from './project-fixture.js';
import type { RouteResponse } from './browser.js';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const VITE_BIN = path.join(PROJECT_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
export const E2E_HOST = 'aah.test';
export const CLERK_HOST = 'clerk.aah.test';
const CLIENT_CACHE = path.join(PROJECT_ROOT, '.tmp', 'e2e-client');
const PUBLISHABLE_KEY = `pk_test_${Buffer.from(`${CLERK_HOST}$`).toString('base64')}`;

export interface E2eIdentity {
  label: string;
  userId: string;
  sessionId: string;
  token: string;
}

function newestMtime(dir: string): number {
  let newest = 0;
  for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) newest = Math.max(newest, fs.statSync(path.join(entry.parentPath, entry.name)).mtimeMs);
  }
  return newest;
}

/** Builds the client with a dummy publishable key into a cache that is rebuilt when sources change. */
function ensureClient(): string {
  const index = path.join(CLIENT_CACHE, 'index.html');
  const sources = Math.max(newestMtime(path.join(PROJECT_ROOT, 'src')), fs.statSync(path.join(PROJECT_ROOT, 'vite.config.ts')).mtimeMs);
  if (fs.existsSync(index) && fs.statSync(index).mtimeMs > sources) return CLIENT_CACHE;
  const fixture = createProjectFixture({ assets: true });
  try {
    const result = spawnSync(process.execPath, [VITE_BIN, 'build', '--outDir', CLIENT_CACHE, '--emptyOutDir'], {
      cwd: fixture.root,
      env: cleanChildEnv({ VITE_CLERK_PUBLISHABLE_KEY: PUBLISHABLE_KEY }),
      encoding: 'utf8',
      timeout: 240_000,
      windowsHide: true,
    });
    if (result.status !== 0) throw new Error(`client build failed:\n${result.stdout}\n${result.stderr}`);
  } finally {
    fixture.cleanup();
  }
  return CLIENT_CACHE;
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

function selfSigned(): { key: string; cert: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aah-cert-'));
  try {
    const config = path.join(dir, 'req.cnf');
    fs.writeFileSync(config, `[req]\ndistinguished_name=dn\nx509_extensions=v3\nprompt=no\n[dn]\nCN=${E2E_HOST}\n[v3]\nsubjectAltName=DNS:${E2E_HOST}\n`);
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'), '-days', '2', '-config', config], {
      stdio: 'ignore',
      windowsHide: true,
    });
    return { key: fs.readFileSync(path.join(dir, 'k.pem'), 'utf8'), cert: fs.readFileSync(path.join(dir, 'c.pem'), 'utf8') };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** True when the tools the browser suite needs (openssl) are present. */
export function haveOpenssl(): boolean {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

interface TlsProxy {
  readonly port: number;
  dropAll(): number;
  close(): Promise<void>;
}

async function startTlsProxy(targetPort: number): Promise<TlsProxy> {
  const sockets = new Set<net.Socket>();
  const { key, cert } = selfSigned();
  const server = https.createServer({ key, cert }, (req, res) => {
    const upstream = http.request(
      { host: '127.0.0.1', port: targetPort, method: req.method, path: req.url, headers: { ...req.headers, 'x-forwarded-for': req.socket.remoteAddress ?? '127.0.0.1' }, agent: false },
      (reply) => {
        res.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.pipe(res);
      },
    );
    upstream.on('error', () => {
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end();
    });
    req.pipe(upstream);
  });
  server.on('secureConnection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.on('upgrade', (req, duplex, head) => {
    const socket = duplex as net.Socket;
    const upstream = net.connect(targetPort, '127.0.0.1');
    sockets.add(upstream);
    upstream.on('close', () => sockets.delete(upstream));
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
    upstream.on('connect', () => {
      const lines = [`${req.method ?? 'GET'} ${req.url ?? '/'} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        if (req.rawHeaders[i]?.toLowerCase() !== 'x-forwarded-for') lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      }
      lines.push(`X-Forwarded-For: ${socket.remoteAddress ?? '127.0.0.1'}`, '', '');
      upstream.write(lines.join('\r\n'));
      if (head.length > 0) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    port: typeof address === 'object' && address !== null ? address.port : 0,
    dropAll: () => {
      const count = sockets.size;
      for (const socket of sockets) socket.destroy();
      return count;
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => {
          resolve();
        });
      }),
  };
}

export interface ServerProcess {
  readonly child: ChildProcess;
  stdout: string;
  stderr: string;
  readonly exited: Promise<number | null>;
}

export interface E2eStack {
  /** The only browser origin, for example https://aah.test:4443. */
  readonly publicUrl: string;
  readonly resolverRules: string;
  readonly serverPort: number;
  readonly clerk: FakeClerk;
  server: ServerProcess;
  addUser(label: string, options?: { approved?: boolean; owner?: boolean }): E2eIdentity;
  /** Fake Clerk browser scripts for one identity, for `page.route`. */
  clerkRoute(identity: E2eIdentity): (request: { url: string }) => RouteResponse | undefined;
  /** Stops the server process abruptly (a crash), without touching the proxy. */
  killServer(): Promise<void>;
  startServer(extraEnv?: Record<string, string>): Promise<void>;
  dropConnections(): number;
  close(): Promise<void>;
}

function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  else child.kill('SIGKILL');
}

export async function startStack(extraEnv: Record<string, string> = {}, options: { stubClient?: boolean } = {}): Promise<E2eStack> {
  const fixture: ProjectFixture = createProjectFixture();
  let clientDir: string;
  if (options.stubClient === true) {
    clientDir = path.join(fixture.root, 'dist', 'client');
    fs.mkdirSync(clientDir, { recursive: true });
    fs.writeFileSync(path.join(clientDir, 'index.html'), '<!doctype html><title>stub</title>');
  } else {
    clientDir = ensureClient();
  }
  const pair: KeyPair = makeKeyPair('kid_e2e');
  const clerk = await startFakeClerk([pair]);
  const serverPort = await freePort();
  // A stub client needs no browser, so it needs no TLS front either: sockets connect with the public origin header.
  const proxy = options.stubClient === true ? null : await startTlsProxy(serverPort);
  const publicUrl = proxy === null ? `https://${E2E_HOST}` : `https://${E2E_HOST}:${proxy.port}`;
  let server!: ServerProcess;

  const launch = async (more: Record<string, string>): Promise<ServerProcess> => {
    const env = cleanChildEnv({
      PORT: String(serverPort),
      BIND_HOST: '127.0.0.1',
      LLM_MODE: 'mock',
      CLERK_SECRET_KEY: FAKE_SECRET_KEY,
      CLERK_API_URL: clerk.url,
      CLERK_JWT_KEY: pair.publicPem,
      GAME_OWNER_EMAIL: 'boss@example.test',
      APP_PUBLIC_URL: publicUrl,
      TRUSTED_PROXIES: '127.0.0.1',
      SHUTDOWN_TIMEOUT_MS: '3000',
      ...extraEnv,
      ...more,
    });
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/server/index.ts', '--mode=production', `--client-dir=${clientDir}`], {
      cwd: fixture.root,
      env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const exited = new Promise<number | null>((resolve) => {
      child.once('close', (code) => {
        resolve(code);
      });
    });
    const state: ServerProcess = { child, stdout: '', stderr: '', exited };
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      state.stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      state.stderr += chunk;
    });
    const started = Date.now();
    while (!/listening on port \d+/.test(state.stdout)) {
      if (child.exitCode !== null) throw new Error(`server exited early: ${state.stderr}`);
      if (Date.now() - started > 30_000) {
        killTree(child);
        throw new Error(`server did not start: ${state.stderr}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return state;
  };

  server = await launch({});
  const stack: E2eStack = {
    publicUrl,
    resolverRules: `MAP *.${E2E_HOST} 127.0.0.1, MAP ${E2E_HOST} 127.0.0.1`,
    serverPort,
    clerk,
    get server() {
      return server;
    },
    set server(value) {
      server = value;
    },
    addUser(label, options = {}) {
      const owner = options.owner === true;
      const user = clerkUser(label, {
        email: owner ? 'boss@example.test' : `${label}@example.test`,
        metadata: options.approved === false ? {} : { gameAccess: { status: 'approved', requestedAt: new Date().toISOString() } },
      });
      clerk.users.set(user.id, user);
      const sessionId = `sess_${label}`;
      clerk.sessions.set(sessionId, { id: sessionId, user_id: user.id, status: 'active', expire_at: Date.now() + 3_600_000 });
      const token = signToken(pair, { sub: user.id, sid: sessionId, azp: publicUrl, exp: Math.floor(Date.now() / 1000) + 3_600 });
      return { label, userId: user.id, sessionId, token };
    },
    clerkRoute(identity) {
      return (request) => {
        if (!request.url.startsWith(`https://${CLERK_HOST}/`)) return undefined;
        const headers = { 'content-type': 'application/javascript' };
        if (request.url.includes('@clerk/ui')) return { headers, body: 'window.__internal_ClerkUICtor = function ClerkUI() {};' };
        return {
          headers,
          body: `(() => {
  const ids = ${JSON.stringify({ userId: identity.userId, sessionId: identity.sessionId })};
  let token = ${JSON.stringify(identity.token)};
  let signedIn = true;
  const listeners = new Set();
  window.__fakeClerk = { setToken(next) { token = next; }, signOut() { signedIn = false; listeners.forEach((l) => l({})); } };
  window.Clerk = {
    load: () => Promise.resolve(),
    get user() { return signedIn ? { id: ids.userId } : null; },
    get session() { return signedIn ? { id: ids.sessionId, getToken: () => Promise.resolve(token) } : null; },
    openSignIn() {}, openSignUp() {}, openUserProfile() {},
    signOut() { signedIn = false; listeners.forEach((l) => l({})); return Promise.resolve(); },
    mountUserButton(el) { el.textContent = 'account'; }, unmountUserButton(el) { el.textContent = ''; },
    addListener(l) { listeners.add(l); return () => listeners.delete(l); },
  };
})();`,
        };
      };
    },
    async killServer() {
      killTree(server.child);
      await server.exited;
    },
    async startServer(more = {}) {
      server = await launch(more);
    },
    dropConnections: () => proxy?.dropAll() ?? 0,
    async close() {
      killTree(server.child);
      await server.exited;
      await proxy?.close();
      await clerk.close();
      fixture.cleanup();
    },
  };
  return stack;
}
