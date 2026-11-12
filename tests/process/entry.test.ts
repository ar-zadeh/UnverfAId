import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, type TestContext } from 'vitest';
import { cleanChildEnv, makeSentinel, SECRET_VARIABLE_NAMES } from '../helpers/env.js';
import { spawnEntry } from '../helpers/process.js';
import { useTmpDir } from '../helpers/tmp.js';

// This file lives in <root>/tests/process, so the Project root is two levels up.
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const ROOT_ENV_PATH = path.join(PROJECT_ROOT, '.env');
// The entry reads <root>/.env. These tests never create it. If one exists, the
// results would depend on its values, so the tests skip instead of guessing.
const ROOT_ENV_PRESENT = fs.existsSync(ROOT_ENV_PATH);
const ROOT_ENV_SKIP_REASON =
  `Project-root .env exists at ${ROOT_ENV_PATH}. These tests need a run without it, so they are skipped.`;

const STARTUP_PREFIX = 'AI Against Humanity server listening on port ';
const STARTUP_LINE_RE =
  /^AI Against Humanity server listening on port (\d+) \((development|production)\)\r?\n/m;
const SPAWN_TIMEOUT_MS = 20_000;
const PROBE_TIMEOUT_MS = 5_000;
const TEST_TIMEOUT_MS = 30_000;
const FIXTURE_MARKER = 'fixture-client-marker';
const FIXTURE_HTML = `<!doctype html><html lang="en"><title>${FIXTURE_MARKER}</title></html>\n`;

const newTmpDir = useTmpDir();

interface Output {
  stdout: string;
  stderr: string;
}

/** A started entry process. `port` is the port from its startup line. */
interface Running {
  readonly child: ChildProcess;
  readonly exited: Promise<void>;
  readonly output: Output;
  port: number;
}

/** The entry exited before printing its startup line. */
class StartupFailure extends Error {
  readonly code: number | null;
  readonly stderr: string;

  constructor(message: string, code: number | null, stderr: string) {
    super(message);
    this.name = 'StartupFailure';
    this.code = code;
    this.stderr = stderr;
  }
}

/** A raw HTTP exchange. `text` holds the status line, headers, and body as received. */
interface Transcript {
  status: number;
  body: string;
  text: string;
}

/** Every entry started by `startEntry`, so teardown kills it even when a test fails. */
const liveChildren = new Set<Running>();

function lines(text: string): string[] {
  return text.split(/\r?\n/).filter((line) => line.length > 0);
}

function containsSentinel(text: string, sentinel: string): boolean {
  return text.includes(sentinel);
}

/** Kills the child tree. On Windows this uses taskkill /T /F, as tests/helpers/process.ts does. */
function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) {
    return;
  }
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    return;
  }
  child.kill('SIGKILL');
}

/**
 * Starts `src/server/index.ts` with the given arguments and a clean environment
 * plus `env`. Resolves once a complete startup line is on stdout. Rejects with
 * StartupFailure if the process exits first.
 */
function startEntry(args: readonly string[], env: Record<string, string>): Promise<Running> {
  return new Promise<Running>((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/server/index.ts', ...args], {
      cwd: PROJECT_ROOT,
      env: cleanChildEnv(env),
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const output: Output = { stdout: '', stderr: '' };
    const exited = new Promise<void>((done) => {
      child.once('close', () => done());
    });
    const running: Running = { child, exited, output, port: 0 };
    liveChildren.add(running);

    let settled = false;
    const settle = (action: () => void): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      action();
    };
    const timer = setTimeout(() => {
      killTree(child);
    }, SPAWN_TIMEOUT_MS);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      output.stdout += chunk;
      const match = STARTUP_LINE_RE.exec(output.stdout);
      if (match) {
        settle(() => {
          running.port = Number(match[1]);
          resolve(running);
        });
      }
    });
    child.stderr.on('data', (chunk: string) => {
      output.stderr += chunk;
    });
    child.once('error', (error) => {
      settle(() => reject(error));
    });
    child.once('close', (code) => {
      settle(() =>
        reject(
          new StartupFailure(
            `Entry exited before its startup line (exit ${String(code)}). stderr: ${output.stderr}`,
            code,
            output.stderr,
          ),
        ),
      );
    });
  });
}

/** Binds 127.0.0.1:0, reads the port the OS chose, and releases it. */
function reserveFreePort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      probe.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolve(port);
        }
      });
    });
  });
}

/**
 * Starts the entry on a free port. If another process takes that port between
 * the reservation and the bind, it retries once with a new port.
 */
async function startWithFreePort(
  args: readonly string[],
  env: Record<string, string> = {},
): Promise<Running> {
  for (let attempt = 1; ; attempt += 1) {
    const port = await reserveFreePort();
    try {
      return await startEntry(args, { ...env, PORT: String(port) });
    } catch (error: unknown) {
      const raced = error instanceof StartupFailure && error.stderr.includes('already in use');
      if (!raced || attempt >= 2) {
        throw error;
      }
    }
  }
}

/** Sends a plain GET over loopback and records the status line, headers, and body. */
function httpGet(port: number, requestPath: string): Promise<Transcript> {
  return new Promise<Transcript>((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: requestPath,
        method: 'GET',
        agent: false,
        timeout: PROBE_TIMEOUT_MS,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => {
          chunks.push(chunk);
        });
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          const headerLines: string[] = [];
          for (let i = 0; i < res.rawHeaders.length; i += 2) {
            headerLines.push(`${res.rawHeaders[i]}: ${res.rawHeaders[i + 1]}`);
          }
          const statusLine = `HTTP/${res.httpVersion} ${String(res.statusCode)} ${res.statusMessage ?? ''}`;
          resolve({
            status: res.statusCode ?? 0,
            body,
            text: [statusLine, ...headerLines, '', body].join('\r\n'),
          });
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error(`HTTP probe to ${requestPath} timed out`));
    });
    req.on('error', reject);
    req.end();
  });
}

/**
 * Sends a WebSocket upgrade request over a raw socket and records every byte
 * the server writes before it closes the connection.
 */
function rawUpgrade(port: number, requestPath: string): Promise<Transcript> {
  return new Promise<Transcript>((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`upgrade probe to ${requestPath} timed out`));
    }, PROBE_TIMEOUT_MS);

    socket.on('connect', () => {
      socket.write(
        `GET ${requestPath} HTTP/1.1\r\n` +
          `Host: 127.0.0.1:${port}\r\n` +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n' +
          'Sec-WebSocket-Version: 13\r\n' +
          '\r\n',
      );
    });
    socket.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });
    socket.on('error', (error) => {
      // A reset after the refusal arrived is expected. Keep the bytes and let close resolve.
      if (chunks.length === 0) {
        clearTimeout(timer);
        reject(error);
      }
    });
    socket.on('close', () => {
      clearTimeout(timer);
      const raw = Buffer.concat(chunks).toString('latin1');
      const headEnd = raw.indexOf('\r\n\r\n');
      if (headEnd === -1) {
        reject(new Error(`upgrade probe to ${requestPath} received no complete response head`));
        return;
      }
      const statusLine = raw.slice(0, raw.indexOf('\r\n'));
      const status = Number(/^HTTP\/1\.1 (\d{3})/.exec(statusLine)?.[1]);
      resolve({ status, body: raw.slice(headEnd + 4), text: raw });
    });
  });
}

function settleWithin(promise: Promise<void>, ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    void promise.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

describe('server entry process', () => {
  afterEach(async () => {
    const children = [...liveChildren];
    liveChildren.clear();
    for (const running of children) {
      killTree(running.child);
    }
    await Promise.all(children.map((running) => settleWithin(running.exited, 5_000)));
  });

  it('FND-PROD-04, FND-SCRIPT-11, FND-TEST-11: production without index.html exits 1 within 10 s, with one stderr line naming the path and npm run build, and no startup line', async (ctx: TestContext) => {
    if (ROOT_ENV_PRESENT) {
      ctx.skip(ROOT_ENV_SKIP_REASON);
      return;
    }
    const dir = newTmpDir();

    const result = await spawnEntry(['--mode=production', `--client-dir=${dir}`], { timeoutMs: 10_000 });

    expect(result.timedOut).toBe(false);
    expect(result.code).toBe(1);
    expect(lines(result.stderr)).toEqual([
      `Missing client build: ${path.join(dir, 'index.html')}. Run "npm run build" first.`,
    ]);
    expect(result.stdout).not.toContain(STARTUP_PREFIX);
  }, TEST_TIMEOUT_MS);

  it('FND-CFG-04: PORT=abc exits 1 with one stderr line naming PORT and 1 to 65535, and prints no startup line', async (ctx: TestContext) => {
    if (ROOT_ENV_PRESENT) {
      ctx.skip(ROOT_ENV_SKIP_REASON);
      return;
    }

    // The entry rejects PORT before it calls listen, so no startup line means no socket was opened.
    const result = await spawnEntry([], { env: { PORT: 'abc' }, timeoutMs: 10_000 });

    expect(result.timedOut).toBe(false);
    expect(result.code).toBe(1);
    const errorLines = lines(result.stderr);
    expect(errorLines).toHaveLength(1);
    expect(errorLines[0]).toContain('PORT');
    expect(errorLines[0]).toContain('1 to 65535');
    expect(result.stdout).not.toContain(STARTUP_PREFIX);
  }, TEST_TIMEOUT_MS);

  it('FND-CFG-04, FND-HTTP-05: the same entry with a valid free PORT starts in development and reports that port', async (ctx: TestContext) => {
    if (ROOT_ENV_PRESENT) {
      ctx.skip(ROOT_ENV_SKIP_REASON);
      return;
    }

    const running = await startWithFreePort([]);

    expect(lines(running.output.stdout)).toEqual([
      `AI Against Humanity server listening on port ${running.port} (development)`,
    ]);
    const health = await httpGet(running.port, '/health');
    expect(health.status).toBe(200);
    expect(health.body).toBe('{"status":"ok"}');
  }, TEST_TIMEOUT_MS);

  it('FND-HTTP-08: an occupied port exits 1 with one stderr line naming the port and no startup line; after the port is freed, the same entry starts', async (ctx: TestContext) => {
    if (ROOT_ENV_PRESENT) {
      ctx.skip(ROOT_ENV_SKIP_REASON);
      return;
    }

    const occupier = net.createServer();
    const port = await new Promise<number>((resolve, reject) => {
      occupier.once('error', reject);
      occupier.listen(0, '127.0.0.1', () => {
        const address = occupier.address();
        resolve(typeof address === 'object' && address !== null ? address.port : 0);
      });
    });

    try {
      const result = await spawnEntry([], { env: { PORT: String(port) }, timeoutMs: SPAWN_TIMEOUT_MS });

      expect(result.timedOut).toBe(false);
      expect(result.code).toBe(1);
      expect(lines(result.stderr)).toEqual([`Port ${port} is already in use.`]);
      expect(result.stdout).not.toContain(STARTUP_PREFIX);
    } finally {
      await new Promise<void>((resolve) => {
        occupier.close(() => resolve());
      });
    }

    // Contrast: with the occupier closed, the same PORT starts.
    const running = await startEntry([], { PORT: String(port) });
    expect(lines(running.output.stdout)).toEqual([
      `AI Against Humanity server listening on port ${port} (development)`,
    ]);
  }, TEST_TIMEOUT_MS);

  it('FND-HTTP-05, FND-SCRIPT-06: production with a fixture client prints one startup line with the port and production, and serves /health and the fixture', async (ctx: TestContext) => {
    if (ROOT_ENV_PRESENT) {
      ctx.skip(ROOT_ENV_SKIP_REASON);
      return;
    }
    const dir = newTmpDir();
    fs.writeFileSync(path.join(dir, 'index.html'), FIXTURE_HTML);

    const running = await startWithFreePort(['--mode=production', `--client-dir=${dir}`]);

    const health = await httpGet(running.port, '/health');
    expect(health.status).toBe(200);
    expect(health.body).toBe('{"status":"ok"}');

    const home = await httpGet(running.port, '/');
    expect(home.status).toBe(200);
    expect(home.body).toContain(FIXTURE_MARKER);

    // Checked after the requests, so any extra output from serving would fail here.
    expect(lines(running.output.stdout)).toEqual([
      `AI Against Humanity server listening on port ${running.port} (production)`,
    ]);
  }, TEST_TIMEOUT_MS);

  it('FND-SEC-03, FND-SEC-07, FND-HTTP-05: no Secret_Variable sentinel appears in output, status lines, headers, or bodies for /health, /api/x, /nope.js, or a /ws upgrade', async (ctx: TestContext) => {
    if (ROOT_ENV_PRESENT) {
      ctx.skip(ROOT_ENV_SKIP_REASON);
      return;
    }
    const dir = newTmpDir();
    fs.writeFileSync(path.join(dir, 'index.html'), FIXTURE_HTML);

    expect(SECRET_VARIABLE_NAMES).toEqual(
      expect.arrayContaining([
        'CLERK_SECRET_KEY',
        'GAME_OWNER_EMAIL',
        'APP_PUBLIC_URL',
        'OPENROUTER_API_KEY',
        'XAI_API_KEY',
        'ANTHROPIC_API_KEY',
        'RESEND_API_KEY',
      ]),
    );
    const sentinels: Record<string, string> = {};
    for (const name of SECRET_VARIABLE_NAMES) {
      sentinels[name] = makeSentinel(name, 24);
    }
    const values = Object.values(sentinels);
    expect(new Set(values).size).toBe(values.length);

    const running = await startWithFreePort(['--mode=production', `--client-dir=${dir}`], sentinels);

    const health = await httpGet(running.port, '/health');
    const api = await httpGet(running.port, '/api/x');
    const nope = await httpGet(running.port, '/nope.js');
    const ws = await rawUpgrade(running.port, '/ws');
    const other = await rawUpgrade(running.port, '/other');

    const observed = [
      running.output.stdout,
      running.output.stderr,
      health.text,
      api.text,
      nope.text,
      ws.text,
      other.text,
    ];
    const leaked = values.filter((value) => observed.some((text) => containsSentinel(text, value)));
    expect(leaked).toEqual([]);

    // Contrast: the search finds a sentinel that is planted in text, and does not invent matches.
    expect(containsSentinel(`planted ${values[0]} inside text`, values[0])).toBe(true);
    expect(containsSentinel('no secret in this text', values[0])).toBe(false);

    // Contrast: the probed responses are real answers, not empty output.
    expect(health.status).toBe(200);
    expect(health.body).toBe('{"status":"ok"}');
    expect(api.status).toBe(404);
    expect(JSON.parse(api.body)).toEqual({ error: 'not_found' });
    expect(nope.status).toBe(404);
    expect(ws.status).toBe(503);
    expect(other.status).toBe(404);

    expect(lines(running.output.stdout)).toEqual([
      `AI Against Humanity server listening on port ${running.port} (production)`,
    ]);
  }, TEST_TIMEOUT_MS);
});
