import http from 'node:http';
import net from 'node:net';
import { performance } from 'node:perf_hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createServer,
  type CloseResult,
  type ServerHandle,
} from '../../src/server/server.js';
import { inject } from '../helpers/inject.js';
import { httpRequest } from '../helpers/server.js';
import { openRawUpgrade } from '../helpers/raw-socket.js';

// Requirements under test: FND-STOP-01 to FND-STOP-08, FND-TEST-02, FND-TEST-08.
// Every shutdown here uses the programmatic close(). No test sends an OS signal.

const WAIT_MS = 5_000;
const PROMPT_MS = 2_000;
const FORCE_MS = 10_000;

type Deferred = { promise: Promise<void>; resolve: () => void };

function deferred(): Deferred {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/** Rejects with a named message when `promise` has not settled within `ms`. */
async function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${what} not settled within ${ms} ms`));
    }, ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** A raw TCP connection that records every byte the server sends. */
class Connection {
  private readonly chunks: Buffer[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly closed: Promise<void>;

  private constructor(private readonly socket: net.Socket) {
    socket.on('data', (chunk: Buffer) => {
      this.chunks.push(chunk);
      for (const listener of [...this.listeners]) {
        listener();
      }
    });
    // A reset after the server destroys the socket is expected here.
    socket.on('error', () => {});
    this.closed = new Promise<void>((resolve) => {
      socket.once('close', () => resolve());
    });
  }

  static open(port: number): Promise<Connection> {
    return new Promise((resolve, reject) => {
      const socket = net.connect({ host: '127.0.0.1', port });
      socket.once('error', reject);
      socket.once('connect', () => {
        socket.off('error', reject);
        resolve(new Connection(socket));
      });
    });
  }

  write(text: string): void {
    this.socket.write(text);
  }

  text(): string {
    return Buffer.concat(this.chunks).toString('utf8');
  }

  waitFor(predicate: (text: string) => boolean, what: string): Promise<void> {
    return within(
      new Promise<void>((resolve) => {
        const check = (): void => {
          if (predicate(this.text())) {
            this.listeners.delete(check);
            resolve();
          }
        };
        this.listeners.add(check);
        check();
      }),
      WAIT_MS,
      what,
    );
  }

  waitForEnd(ms = WAIT_MS): Promise<void> {
    return within(this.closed, ms, 'server end of connection');
  }

  destroy(): void {
    this.socket.destroy();
  }
}

interface ParsedResponse {
  readonly statusLine: string;
  readonly status: number;
  readonly headers: ReadonlyMap<string, string>;
  readonly body: string;
}

function parseResponse(raw: string): ParsedResponse {
  const split = raw.indexOf('\r\n\r\n');
  if (split === -1) {
    throw new Error(`No complete response head in: ${JSON.stringify(raw)}`);
  }
  const [statusLine = '', ...headerLines] = raw.slice(0, split).split('\r\n');
  const headers = new Map<string, string>();
  for (const line of headerLines) {
    const colon = line.indexOf(':');
    headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
  }
  return {
    statusLine,
    status: Number(statusLine.split(' ')[1]),
    headers,
    body: raw.slice(split + 4),
  };
}

const HEALTH_REQUEST = 'GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n';

function upgradeRequest(target: string): string {
  return (
    `GET ${target} HTTP/1.1\r\n` +
    'Host: 127.0.0.1\r\n' +
    'Connection: Upgrade\r\n' +
    'Upgrade: websocket\r\n' +
    'Sec-WebSocket-Version: 13\r\n' +
    'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n' +
    '\r\n'
  );
}

/** Routes used only by these tests. `/slow` waits for a release, `/hang` never answers. */
interface Holds {
  readonly slowSeen: Deferred;
  readonly slowRelease: Deferred;
  readonly hangSeen: Deferred;
}

function makeHolds(): Holds {
  return { slowSeen: deferred(), slowRelease: deferred(), hangSeen: deferred() };
}

function routeWrap(holds: Holds) {
  return (inner: http.RequestListener): http.RequestListener =>
    (req, res) => {
      if (req.url === '/slow') {
        holds.slowSeen.resolve();
        void holds.slowRelease.promise.then(() => {
          // Written by hand so the connection stays keep-alive. The app
          // alone adds `Connection: close` to stopping responses.
          res.writeHead(200, { 'Content-Type': 'text/plain', 'Content-Length': '4' });
          res.end('slow');
        });
        return;
      }
      if (req.url === '/hang') {
        holds.hangSeen.resolve();
        return;
      }
      inner(req, res);
    };
}

const servers: ServerHandle[] = [];
const sockets: Connection[] = [];

async function startServer(holds?: Holds): Promise<{ handle: ServerHandle; port: number }> {
  const handle = createServer({
    mode: 'development',
    wrapRequestListener: holds === undefined ? undefined : routeWrap(holds),
  });
  servers.push(handle);
  const { port } = await within(handle.listen(0, '127.0.0.1'), WAIT_MS, 'startup');
  return { handle, port };
}

/**
 * Opens a keep-alive connection, parks a `/slow` request on it, starts
 * shutdown, then releases the request. The connection is busy when close runs,
 * so closeIdleConnections leaves it open for a later request.
 */
async function openConnectionDuringShutdown(
  handle: ServerHandle,
  port: number,
  holds: Holds,
): Promise<{ conn: Connection; closing: Promise<CloseResult> }> {
  const conn = await Connection.open(port);
  sockets.push(conn);
  conn.write('GET /slow HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n');
  await within(holds.slowSeen.promise, WAIT_MS, 'slow request received');
  const closing = handle.close();
  holds.slowRelease.resolve();
  await conn.waitFor((text) => text.includes('\r\n\r\nslow'), 'slow response');
  return { conn, closing };
}

afterEach(async () => {
  vi.useRealTimers();
  for (const conn of sockets.splice(0)) {
    conn.destroy();
  }
  const handles = servers.splice(0);
  const results = await Promise.allSettled(
    handles.map((handle) => within(handle.close(), WAIT_MS, 'teardown')),
  );
  const failure = results.find((result) => result.status === 'rejected');
  if (failure !== undefined) {
    throw failure.reason;
  }
});

describe('FND-TEST-02 and FND-STOP-02: injected health before and after close', () => {
  it('FND-TEST-02, FND-STOP-02: inject GET /health gives 200 while accepting and 503 stopping after close', async () => {
    const handle = createServer({ mode: 'development' });
    servers.push(handle);

    const before = await inject(handle.app, { method: 'GET', url: '/health' });
    expect(before.statusCode).toBe(200);
    expect(String(before.headers['content-type'])).toMatch(/^application\/json/);
    expect(before.headers['cache-control']).toBe('no-store');
    expect(before.payload).toBe('{"status":"ok"}');

    await expect(handle.close()).resolves.toEqual({ forced: false });

    const after = await inject(handle.app, { method: 'GET', url: '/health' });
    expect(after.statusCode).toBe(503);
    expect(String(after.headers['content-type'])).toMatch(/^application\/json/);
    expect(after.headers['cache-control']).toBe('no-store');
    expect(after.payload).toBe('{"status":"stopping"}');
  });
});

describe('FND-STOP-01 and FND-STOP-02: connections that exist during shutdown', () => {
  it('FND-STOP-02, FND-STOP-01: a keep-alive connection opened before shutdown gets the 503 health response with Connection: close', async () => {
    const holds = makeHolds();
    const { handle, port } = await startServer(holds);
    const { conn, closing } = await openConnectionDuringShutdown(handle, port, holds);

    // Contrast: the parked request was answered before shutdown changed the response.
    const slow = parseResponse(conn.text());
    expect(slow.status).toBe(200);
    expect(slow.headers.get('connection')).toBe('keep-alive');

    const mark = conn.text().length;
    conn.write(HEALTH_REQUEST);
    await conn.waitForEnd();
    const probe = parseResponse(conn.text().slice(mark));

    expect(probe.statusLine).toBe('HTTP/1.1 503 Service Unavailable');
    expect(probe.headers.get('connection')).toBe('close');
    expect(probe.headers.get('cache-control')).toBe('no-store');
    expect(probe.headers.get('content-type')).toMatch(/^application\/json/);
    expect(probe.body).toBe('{"status":"stopping"}');

    // FND-STOP-03: the connection was the last one, so shutdown finishes without forcing.
    await expect(within(closing, PROMPT_MS, 'close')).resolves.toEqual({ forced: false });
    expect(handle.state).toBe('stopped');
  });

  it('FND-STOP-07, FND-STOP-01: an upgrade during stopping gets the 503 refusal and no 101, and a listening server gives 404 for the same path', async () => {
    // Contrast while listening: /other is refused as 404.
    const listening = await startServer();
    const beforeClose = await openRawUpgrade({ port: listening.port, target: '/other' });
    await beforeClose.waitForEnd(PROMPT_MS);
    expect(beforeClose.bytes().toString('ascii').startsWith('HTTP/1.1 404 Not Found\r\n')).toBe(true);

    const holds = makeHolds();
    const { handle, port } = await startServer(holds);
    const { conn, closing } = await openConnectionDuringShutdown(handle, port, holds);

    const mark = conn.text().length;
    conn.write(upgradeRequest('/other'));
    await conn.waitForEnd();
    const refusal = conn.text().slice(mark);

    // During stopping the same path gets 503, which proves the stopping check decides the status.
    expect(refusal.startsWith('HTTP/1.1 503 Service Unavailable\r\n')).toBe(true);
    expect(refusal).not.toContain('101');
    expect(refusal.endsWith('Service Unavailable')).toBe(true);
    await expect(within(closing, PROMPT_MS, 'close')).resolves.toEqual({ forced: false });
  });

  it('FND-STOP-01, FND-STOP-08: a new TCP connection after close is refused with ECONNREFUSED, and the same port accepted one before close', async () => {
    const { handle, port } = await startServer();

    const before = await Connection.open(port);
    before.destroy();
    const response = await httpRequest(port, 'GET', '/health');
    expect(response.status).toBe(200);

    await expect(handle.close()).resolves.toEqual({ forced: false });

    await expect(Connection.open(port)).rejects.toMatchObject({ code: 'ECONNREFUSED' });
  });
});

describe('FND-STOP-04 and FND-STOP-06: forced shutdown and the 10 s limit', () => {
  it('FND-STOP-04, FND-TEST-08: a never-responding request leaves close unsettled at 9,999 ms and settles forced at 10,000 ms', async () => {
    const holds = makeHolds();
    const { handle, port } = await startServer(holds);
    const hang = await Connection.open(port);
    sockets.push(hang);
    hang.write('GET /hang HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n');
    await within(holds.hangSeen.promise, WAIT_MS, 'hang request received');

    // Faked after the request arrived, so the force timer is the first fake timer.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let settled: CloseResult | undefined;
    const closing = handle.close().then((result) => {
      settled = result;
      return result;
    });

    await vi.advanceTimersByTimeAsync(FORCE_MS - 1);
    expect(settled).toBeUndefined();
    expect(handle.state).toBe('stopping');
    // The force timer is the only Server timer, and it is pending.
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toEqual({ forced: true });
    await expect(closing).resolves.toEqual({ forced: true });
    expect(handle.state).toBe('stopped');
    expect(vi.getTimerCount()).toBe(0);

    vi.useRealTimers();
    hang.destroy();
  });

  it('FND-STOP-06, FND-STOP-04: a second close call returns the same promise and keeps the limit measured from the first call', async () => {
    const holds = makeHolds();
    const { handle, port } = await startServer(holds);
    const hang = await Connection.open(port);
    sockets.push(hang);
    hang.write('GET /hang HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n');
    await within(holds.hangSeen.promise, WAIT_MS, 'hang request received');

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    let settled: CloseResult | undefined;
    const first = handle.close();
    first.then((result) => {
      settled = result;
    });

    await vi.advanceTimersByTimeAsync(5_000);
    const second = handle.close();
    expect(second).toBe(first);

    // If the second call restarted the limit, nothing would settle at 10,000 ms.
    await vi.advanceTimersByTimeAsync(FORCE_MS - 5_000 - 1);
    expect(settled).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await expect(second).resolves.toEqual({ forced: true });

    vi.useRealTimers();
    hang.destroy();
  });
});

describe('FND-STOP-03 and FND-STOP-05: normal and programmatic close', () => {
  it('FND-STOP-05, FND-STOP-03: close with no request in flight resolves forced:false and leaves no Server timer', async () => {
    const { handle, port } = await startServer();
    const response = await httpRequest(port, 'GET', '/health');
    expect(response.status).toBe(200);

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const result = await handle.close();
    expect(result).toEqual({ forced: false });
    expect(handle.state).toBe('stopped');
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it('FND-STOP-05, FND-STOP-03: an idle keep-alive connection is closed by the server, and close settles forced:false well before 10 s', async () => {
    const { handle, port } = await startServer();
    const conn = await Connection.open(port);
    sockets.push(conn);
    conn.write(HEALTH_REQUEST);
    await conn.waitFor((text) => text.includes('{"status":"ok"}'), 'health response');

    // Contrast: the connection really is keep-alive, so the server had to close it.
    const first = parseResponse(conn.text());
    expect(first.headers.get('connection')).toBe('keep-alive');

    const started = performance.now();
    await expect(within(handle.close(), PROMPT_MS, 'close with idle keep-alive')).resolves.toEqual({
      forced: false,
    });
    expect(performance.now() - started).toBeLessThan(PROMPT_MS);
    await conn.waitForEnd(PROMPT_MS);
  });

  it('FND-STOP-05: a server that never listened closes at once with forced:false and ends stopped', async () => {
    const handle = createServer({ mode: 'development' });
    servers.push(handle);
    expect(handle.state).toBe('created');

    await expect(within(handle.close(), PROMPT_MS, 'close')).resolves.toEqual({ forced: false });
    expect(handle.state).toBe('stopped');
    await expect(handle.listen(0, '127.0.0.1')).rejects.toThrow(/stopped/);
  });
});

describe('FND-STOP-05 and FND-STOP-08: repeated start and close leave no leftover handles', () => {
  type Snapshot = Readonly<
    Record<'sigint' | 'sigterm' | 'tcpServer' | 'tcpSocket' | 'timeout', number>
  >;

  // Node counts Timeout resources for the whole process. Vitest's worker creates and clears
  // its own timers while these tests run, so one sample of that count can be off by one in
  // either direction. A leaked Server timer never goes away, so the timer check polls until
  // the count drops to the baseline. A leak keeps it above the baseline for the whole window.
  const TIMER_POLL_MS = 1_000;
  const TIMER_POLL_STEP_MS = 10;

  function snapshot(): Snapshot {
    const names = process.getActiveResourcesInfo();
    const count = (name: string): number => names.filter((item) => item === name).length;
    return {
      sigint: process.listenerCount('SIGINT'),
      sigterm: process.listenerCount('SIGTERM'),
      tcpServer: count('TCPServerWrap'),
      tcpSocket: count('TCPSocketWrap'),
      timeout: count('Timeout'),
    };
  }

  /** The counts that are compared with strict equality. */
  function strictCounts(current: Snapshot): Omit<Snapshot, 'timeout'> {
    return {
      sigint: current.sigint,
      sigterm: current.sigterm,
      tcpServer: current.tcpServer,
      tcpSocket: current.tcpSocket,
    };
  }

  async function settleTicks(): Promise<void> {
    for (let i = 0; i < 3; i += 1) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }

  /** Samples until `done` holds or TIMER_POLL_MS passes, then returns the last sample. */
  async function pollSnapshot(done: (current: Snapshot) => boolean): Promise<Snapshot> {
    const deadline = performance.now() + TIMER_POLL_MS;
    for (;;) {
      await settleTicks();
      const current = snapshot();
      if (done(current) || performance.now() >= deadline) {
        return current;
      }
      await new Promise<void>((resolve) => setTimeout(resolve, TIMER_POLL_STEP_MS));
    }
  }

  it('FND-STOP-05, FND-STOP-03, FND-TEST-08: 20 start and close cycles on port 0 leave listener and handle counts unchanged', async () => {
    await settleTicks();
    const before = snapshot();

    for (let cycle = 0; cycle < 20; cycle += 1) {
      const handle = createServer({ mode: 'development' });
      const { port } = await within(handle.listen(0, '127.0.0.1'), WAIT_MS, 'startup');
      const response = await httpRequest(port, 'GET', '/health');
      expect(response.status).toBe(200);
      await expect(within(handle.close(), PROMPT_MS, 'close')).resolves.toEqual({ forced: false });
    }

    await settleTicks();
    const after = await pollSnapshot((current) => current.timeout <= before.timeout);
    expect(strictCounts(after)).toEqual(strictCounts(before));
    expect(after.timeout).toBeLessThanOrEqual(before.timeout);
  });

  it('FND-STOP-05, FND-TEST-08: contrast, a listening server raises the TCPServerWrap count until it is closed', async () => {
    await settleTicks();
    const before = snapshot();

    const { handle } = await startServer();
    const listening = snapshot();
    expect(listening.tcpServer).toBe(before.tcpServer + 1);
    expect(listening.sigint).toBe(before.sigint);
    expect(listening.sigterm).toBe(before.sigterm);

    // Timer contrast: a timer that stays alive must be visible to the same polling check.
    // Baseline is sampled right before the leak so that only the leaked timer differs.
    const baseline = await pollSnapshot(() => true);
    const leaked = setInterval(() => {}, 60_000);
    try {
      const seen = await pollSnapshot((current) => current.timeout >= baseline.timeout + 1);
      expect(seen.timeout).toBeGreaterThanOrEqual(baseline.timeout + 1);
    } finally {
      clearInterval(leaked);
    }

    await expect(handle.close()).resolves.toEqual({ forced: false });
    const after = await pollSnapshot((current) => current.timeout <= before.timeout);
    expect(strictCounts(after)).toEqual(strictCounts(before));
    expect(after.timeout).toBeLessThanOrEqual(before.timeout);
  });
});
