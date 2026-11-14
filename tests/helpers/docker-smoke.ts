// Test-only smoke driver for the Docker package. It is copied into a running container with
// tests/helpers/fake-clerk.ts and run there (`node --import tsx rv-smoke/docker-smoke.ts`), so it uses
// the container's own network namespace: the fake Clerk Backend API listens on 127.0.0.1 inside it, and
// the app is reached on loopback (IPv4 or IPv6). Dummy keys only; nothing leaves the container.
// Output: one JSON line per check, then a summary line. Exit code 1 when any check fails.
//
// Environment: SMOKE_BASE (default http://127.0.0.1:3000), SMOKE_ORIGIN (APP_PUBLIC_URL of the app),
// SMOKE_TRUSTED=1 when the app trusts 127.0.0.1 as its proxy, SMOKE_HOLD=1 to hold one socket open
// and record how it is closed (used while the container is stopped).

import fs from 'node:fs';
import http from 'node:http';
import { WebSocket } from 'ws';
import { clerkUser, makeKeyPair, signToken, startFakeClerk } from './fake-clerk.js';

const BASE = new URL(process.env.SMOKE_BASE ?? 'http://127.0.0.1:3000');
const ORIGIN = process.env.SMOKE_ORIGIN ?? 'https://game.example.test';
const TRUSTED = process.env.SMOKE_TRUSTED === '1';
const HOLD = process.env.SMOKE_HOLD === '1';

const results: { name: string; ok: boolean; detail?: string }[] = [];
function check(name: string, ok: boolean, detail = ''): void {
  results.push({ name, ok, detail });
  process.stdout.write(`${JSON.stringify({ name, ok, detail })}\n`);
}

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

function request(method: string, path: string, headers: Record<string, string> = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: BASE.hostname.replace(/^\[|\]$/g, ''), port: BASE.port, method, path, headers, agent: false }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) });
      });
    });
    req.on('error', reject);
    req.setTimeout(5_000, () => req.destroy(new Error(`HTTP request timed out: ${method} ${path}`)));
    req.end();
  });
}

const text = (reply: Reply): string => reply.body.toString('utf8');

async function main(): Promise<void> {
  const pair = makeKeyPair('kid_docker');
  // The app was started with CLERK_API_URL pointing at this fixed port.
  const clerk = await startFakeClerk([pair], 4555);
  const approved = clerkUser('dock', { metadata: { gameAccess: { status: 'approved', requestedAt: new Date().toISOString() } } });
  clerk.users.set(approved.id, approved);
  clerk.sessions.set('sess_dock', { id: 'sess_dock', user_id: approved.id, status: 'active', expire_at: Date.now() + 3_600_000 });
  const token = signToken(pair, { sub: approved.id, sid: 'sess_dock', azp: ORIGIN, exp: Math.floor(Date.now() / 1000) + 3_600 });
  const authed = (extra: Record<string, string> = {}): Record<string, string> => ({ Authorization: `Bearer ${token}`, Origin: ORIGIN, ...extra });

  const health = await request('GET', '/health');
  check('GET /health is 200 {"status":"ok"}', health.status === 200 && text(health) === '{"status":"ok"}', text(health));
  const ready = await request('GET', '/ready');
  check('GET /ready is 200 {"status":"ready"}', ready.status === 200 && text(ready) === '{"status":"ready"}', text(ready));

  const index = await request('GET', '/');
  const html = text(index);
  check('GET / serves the built shell', index.status === 200 && /^text\/html/.test(String(index.headers['content-type'])) && html.includes('<div id="app">'));
  const script = /src="([^"]+\.js)"/.exec(html)?.[1] ?? '';
  const js = await request('GET', script.replace(/^\./, ''));
  check('the bundled script is served as JavaScript', js.status === 200 && /javascript/.test(String(js.headers['content-type'])) && js.body.length > 100_000, `${script} ${js.body.length} bytes`);
  for (const route of ['/access-review', '/access-review?user=user_abc']) {
    const reply = await request('GET', route);
    check(`SPA route ${route}`, reply.status === 200 && text(reply) === html);
  }
  const model = await request('GET', '/models/realistic/male-characters/Business_Male_01.glb');
  check('a character model is served as glTF binary', model.status === 200 && model.headers['content-type'] === 'model/gltf-binary' && model.body.length > 500_000 && model.body.subarray(0, 4).toString() === 'glTF', `${model.body.length} bytes`);
  const texture = await request('GET', '/textures/bunker/concrete_wall_006_diff.jpg');
  check('a texture is served as an image', texture.status === 200 && /image\/jpeg/.test(String(texture.headers['content-type'])));
  const credits = await request('GET', '/voice-credits.txt');
  check('voice credits are served', credits.status === 200 && credits.body.length > 100);
  const licence = await request('GET', '/models/realistic/LICENSE.txt');
  check('the character model licence is served', licence.status === 200);
  for (const route of ['/models/missing.glb', '/assets/missing.js', '/api/nope', '/lobby']) {
    const reply = await request('GET', route);
    check(`${route} is a JSON 404, not the shell`, reply.status === 404 && /^application\/json/.test(String(reply.headers['content-type'])) && text(reply) === '{"error":"not_found"}');
  }
  check('path traversal is refused', (await request('GET', '/%2e%2e%2fpackage.json')).status === 400);
  check('POST /health is 405', (await request('POST', '/health')).status === 405);

  // Account gate.
  const anonymous = await request('GET', '/api/auth/session', { Origin: ORIGIN });
  check('no token: 401 with no-store', anonymous.status === 401 && anonymous.headers['cache-control'] === 'no-store');
  const session = await request('GET', '/api/auth/session', authed());
  check('approved account: 200 approved', session.status === 200 && (JSON.parse(text(session)) as { status?: string }).status === 'approved', text(session));
  const wrongOrigin = await request('POST', '/api/auth/socket-ticket', authed({ Origin: 'https://evil.example.test', 'Content-Length': '0' }));
  check('ticket request from another origin is 403', wrongOrigin.status === 403);

  const open = (ticket: string | null, origin: string, forwarded?: string): Promise<{ status: number; ws?: WebSocket }> =>
    new Promise((resolve) => {
      const ws = new WebSocket(`ws://${BASE.hostname.startsWith('[') ? BASE.hostname : BASE.hostname}:${BASE.port}/ws`, ticket === null ? ['aah-game'] : ['aah-game', `ticket.${ticket}`], {
        headers: { Origin: origin, ...(forwarded === undefined ? {} : { 'X-Forwarded-For': forwarded }) },
      });
      const timer = setTimeout(() => { ws.terminate(); finish({ status: 0 }); }, 10_000);
      const finish = (result: { status: number; ws?: WebSocket }): void => { clearTimeout(timer); resolve(result); };
      ws.once('open', () => {
        finish({ status: 101, ws });
      });
      ws.once('unexpected-response', (_req, res) => {
        res.resume();
        finish({ status: res.statusCode ?? 0 });
      });
      ws.once('error', () => finish({ status: 0 }));
    });
  const ticket = async (): Promise<string> => {
    const reply = await request('POST', '/api/auth/socket-ticket', authed({ 'Content-Length': '0' }));
    return (JSON.parse(text(reply)) as { ticket: string }).ticket;
  };
  check('socket without a ticket is 401', (await open(null, ORIGIN)).status === 401);
  const spent = await ticket();
  check('socket with a ticket from the wrong origin is 403', (await open(spent, 'https://evil.example.test')).status === 403);
  check('the wrongly used ticket is spent', (await open(spent, ORIGIN)).status === 401);

  const messages = (ws: WebSocket): Record<string, unknown>[] => {
    const seen: Record<string, unknown>[] = [];
    ws.on('message', (data) => seen.push(JSON.parse(String(data)) as Record<string, unknown>));
    return seen;
  };
  const waitFor = async (predicate: () => boolean, label: string, ms = 5_000): Promise<boolean> => {
    const started = Date.now();
    while (!predicate()) {
      if (Date.now() - started > ms) {
        check(`timed out: ${label}`, false);
        return false;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return true;
  };
  const good = await open(await ticket(), ORIGIN);
  check('socket with a valid ticket opens', good.status === 101);
  if (good.ws !== undefined) {
    const seen = messages(good.ws);
    good.ws.send(JSON.stringify({ t: 'ping' }));
    check('ping is answered with pong', await waitFor(() => seen.some((m) => m.t === 'pong'), 'pong'));
    good.ws.send(JSON.stringify({ t: 'create', name: 'Dock' }));
    check('a table can be created', await waitFor(() => seen.some((m) => m.t === 'welcome'), 'welcome'));
    good.ws.close();
  }

  // Proxy accounting: twelve creates per address per window. Forwarded addresses count only from a trusted peer.
  const accepted = async (forwarded: (i: number) => string, connections: number): Promise<number> => {
    let total = 0;
    for (let i = 0; i < connections; i += 1) {
      const { ws } = await open(await ticket(), ORIGIN, forwarded(i));
      if (ws === undefined) continue;
      const seen = messages(ws);
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const welcomes = seen.filter((m) => m.t === 'welcome').length;
        const errors = seen.filter((m) => m.t === 'error').length;
        ws.send(JSON.stringify({ t: 'create', name: 'Dock' }));
        await waitFor(() => seen.filter((m) => m.t === 'welcome').length > welcomes || seen.filter((m) => m.t === 'error').length > errors, 'create answer');
        if (seen.filter((m) => m.t === 'welcome').length > welcomes) total += 1;
      }
      ws.terminate();
    }
    return total;
  };
  const sharedAddress = await accepted(() => '203.0.113.10', 5);
  const distinctAddresses = await accepted((i) => `203.0.113.${20 + i}`, 5);
  if (TRUSTED) {
    check('trusted proxy: one forwarded address shares one allowance', sharedAddress === 12, String(sharedAddress));
    check('trusted proxy: distinct forwarded addresses keep their own', distinctAddresses === 15, String(distinctAddresses));
  } else {
    check('no trusted proxy: forwarded addresses are ignored', sharedAddress + distinctAddresses <= 12, `${sharedAddress} + ${distinctAddresses}`);
  }

  const failed = results.filter((r) => !r.ok);
  process.stdout.write(`${JSON.stringify({ summary: { total: results.length, failed: failed.length } })}\n`);
  if (HOLD) {
    // Hold a seated socket open and record exactly how the server ends it.
    const held = await open(await ticket(), ORIGIN);
    if (held.ws !== undefined) {
      const seen = messages(held.ws);
      held.ws.send(JSON.stringify({ t: 'create', name: 'Hold' }));
      if (!await waitFor(() => seen.some((m) => m.t === 'welcome'), 'hold welcome')) {
        held.ws.terminate();
        await clerk.close();
        process.exit(1);
      }
      held.ws.on('close', (code) => {
        fs.writeFileSync('/tmp/rv-close-code', String(code));
        process.stdout.write(`${JSON.stringify({ heldSocketClosedWith: code })}\n`);
        process.exit(failed.length === 0 ? 0 : 1);
      });
      fs.writeFileSync('/tmp/rv-holding', '1');
      process.stdout.write('{"holding":true}\n');
      await new Promise(() => undefined);
    }
  }
  await clerk.close();
  process.exit(failed.length === 0 ? 0 : 1);
}

void main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
