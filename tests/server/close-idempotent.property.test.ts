import http from 'node:http';
import net from 'node:net';
import fc from 'fast-check';
import { WebSocketServer } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer, type CloseResult, type ServerHandle } from '../../src/server/server.js';
import { startTestServer, useTestServers } from '../helpers/server.js';

// Requirements under test: FND-STOP-06 (Requirement 10.6). Loopback only, no OS signals.
// The spies below wrap the prototype methods with call-through, so the real shutdown runs.

useTestServers();

const NON_LISTENING_RUNS = 100;
const FORCE_TIMEOUT_MS = 200;
const HANG_PATH = '/hang';

type Gap =
  | { readonly kind: 'sameTick' }
  | { readonly kind: 'microtask' }
  | { readonly kind: 'immediate' }
  | { readonly kind: 'timer'; readonly ms: number }
  | { readonly kind: 'afterSettle' };

const gapArb: fc.Arbitrary<Gap> = fc.oneof(
  fc.constant<Gap>({ kind: 'sameTick' }),
  fc.constant<Gap>({ kind: 'microtask' }),
  fc.constant<Gap>({ kind: 'immediate' }),
  fc.integer({ min: 0, max: 30 }).map((ms): Gap => ({ kind: 'timer', ms })),
  fc.constant<Gap>({ kind: 'afterSettle' }),
);

function noop(): void {}

/** Waits for one generated gap. `first` is the promise returned by the first close call. */
async function waitForGap(gap: Gap, first: Promise<CloseResult>): Promise<void> {
  switch (gap.kind) {
    case 'sameTick':
      return;
    case 'microtask':
      await Promise.resolve();
      return;
    case 'immediate':
      await new Promise<void>((resolve) => setImmediate(resolve));
      return;
    case 'timer':
      await new Promise<void>((resolve) => setTimeout(resolve, gap.ms));
      return;
    case 'afterSettle':
      await first.then(noop, noop);
      return;
  }
}

/**
 * Issues close() once, then once more after each gap. Returns every promise
 * in call order. Gaps of kind `sameTick` issue the call without yielding.
 */
async function issueCloses(handle: ServerHandle, gaps: readonly Gap[]): Promise<Promise<CloseResult>[]> {
  const promises: Promise<CloseResult>[] = [handle.close()];
  for (const gap of gaps) {
    if (gap.kind !== 'sameTick') {
      await waitForGap(gap, promises[0]);
    }
    promises.push(handle.close());
  }
  return promises;
}

/** Counts calls to the two shutdown primitives. Call-through, so the real behaviour runs. */
function spyOnShutdown() {
  const httpClose = vi.spyOn(http.Server.prototype, 'close');
  const wsClose = vi.spyOn(WebSocketServer.prototype, 'close');
  return {
    httpClose,
    wsClose,
    restore(): void {
      httpClose.mockRestore();
      wsClose.mockRestore();
    },
  };
}

/** Asserts that every promise is the first object and settles with the first result. */
async function expectSameSettlement(promises: readonly Promise<CloseResult>[]): Promise<CloseResult> {
  const [first] = promises;
  if (first === undefined) {
    throw new Error('No close promise was returned');
  }
  for (const promise of promises) {
    expect(promise).toBe(first);
  }
  const settled = await Promise.all(promises);
  for (const result of settled) {
    expect(result).toEqual(settled[0]);
  }
  return settled[0] as CloseResult;
}

function openHangingClient(port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    // A reset after the server force-closes the socket is expected.
    socket.on('error', () => {});
    socket.once('error', reject);
    socket.once('connect', () => {
      socket.off('error', reject);
      socket.write(`GET ${HANG_PATH} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n`);
      resolve(socket);
    });
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('FND-STOP-06: repeated close calls during one shutdown', () => {
  // Feature: 00-foundation, Property 16: Close is idempotent
  it('FND-STOP-06: on a never-listened server, k >= 2 close calls at generated gaps return one promise, settle with one result, and run the WebSocket close once', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(gapArb, { minLength: 1, maxLength: 5 }), async (gaps) => {
        const spies = spyOnShutdown();
        try {
          const handle = createServer({ mode: 'development' });
          const promises = await issueCloses(handle, gaps);

          expect(promises.length).toBe(gaps.length + 1);
          const result = await expectSameSettlement(promises);
          expect(result).toEqual({ forced: false });
          expect(handle.state).toBe('stopped');

          // Never listened, so no HTTP close runs. The WebSocket close runs once for the whole shutdown.
          expect(spies.httpClose.mock.calls.length).toBe(0);
          expect(spies.wsClose.mock.calls.length).toBe(1);
        } finally {
          spies.restore();
        }
      }),
      { numRuns: NON_LISTENING_RUNS },
    );
  });
});

describe('FND-STOP-06: fixed examples on a listening server', () => {
  // Feature: 00-foundation, Property 16: Close is idempotent
  it('FND-STOP-06: (a) two back-to-back close calls share one promise, and HTTP and WebSocket close each run once', async () => {
    const { handle } = await startTestServer();
    const spies = spyOnShutdown();

    const first = handle.close();
    const second = handle.close();
    expect(second).toBe(first);
    expect(await expectSameSettlement([first, second])).toEqual({ forced: false });

    expect(spies.httpClose.mock.calls.length).toBe(1);
    expect(spies.wsClose.mock.calls.length).toBe(1);
    expect(handle.state).toBe('stopped');
  });

  // Feature: 00-foundation, Property 16: Close is idempotent
  it('FND-STOP-06: (b) five close calls with mixed gaps, including calls after the first settles, all give forced:false and close runs once', async () => {
    const { handle } = await startTestServer();
    const spies = spyOnShutdown();
    // Four gaps give five calls in total.
    const gaps: Gap[] = [
      { kind: 'sameTick' },
      { kind: 'microtask' },
      { kind: 'immediate' },
      { kind: 'afterSettle' },
    ];

    const promises = await issueCloses(handle, gaps);
    expect(promises.length).toBe(5);
    expect(await expectSameSettlement(promises)).toEqual({ forced: false });

    expect(spies.httpClose.mock.calls.length).toBe(1);
    expect(spies.wsClose.mock.calls.length).toBe(1);
    expect(handle.state).toBe('stopped');
  });

  // Feature: 00-foundation, Property 16: Close is idempotent
  it('FND-STOP-06: (c) with a never-responding request in flight and shutdownTimeoutMs 200, every close call settles forced:true, and the force path runs once', async () => {
    let hangSeen!: () => void;
    const hangReceived = new Promise<void>((resolve) => {
      hangSeen = resolve;
    });
    const { handle, port } = await startTestServer({
      shutdownTimeoutMs: FORCE_TIMEOUT_MS,
      wrapRequestListener: (inner) => (req, res) => {
        if (req.url === HANG_PATH) {
          hangSeen();
          return;
        }
        inner(req, res);
      },
    });
    const client = await openHangingClient(port);
    try {
      await hangReceived;
      const spies = spyOnShutdown();

      const promises = await issueCloses(handle, [
        { kind: 'timer', ms: 50 },
        { kind: 'microtask' },
        { kind: 'timer', ms: 10 },
      ]);
      expect(await expectSameSettlement(promises)).toEqual({ forced: true });

      expect(spies.httpClose.mock.calls.length).toBe(1);
      expect(spies.wsClose.mock.calls.length).toBe(1);
      expect(handle.state).toBe('stopped');
    } finally {
      client.destroy();
    }
  });

  // Feature: 00-foundation, Property 16: Close is idempotent
  it('FND-STOP-06: contrast to (c): the same shape with no request in flight settles forced:false', async () => {
    const { handle } = await startTestServer({ shutdownTimeoutMs: FORCE_TIMEOUT_MS });

    const promises = await issueCloses(handle, [{ kind: 'timer', ms: 50 }, { kind: 'microtask' }]);
    expect(await expectSameSettlement(promises)).toEqual({ forced: false });
  });
});

describe('FND-STOP-06, FND-TEST-07: separate server instances', () => {
  // Feature: 00-foundation, Property 16: Close is idempotent
  it('FND-STOP-06, FND-TEST-07: two servers each closed once give two separate promises, and each server runs its own close sequence once', async () => {
    const a = await startTestServer();
    const b = await startTestServer();
    const spies = spyOnShutdown();

    const closeA = a.handle.close();
    const closeB = b.handle.close();

    // A shared global promise would make these the same object.
    expect(closeB).not.toBe(closeA);
    expect(await Promise.all([closeA, closeB])).toEqual([{ forced: false }, { forced: false }]);

    expect(spies.httpClose.mock.calls.length).toBe(2);
    expect(new Set(spies.httpClose.mock.contexts).size).toBe(2);
    expect(spies.wsClose.mock.calls.length).toBe(2);
    expect(new Set(spies.wsClose.mock.contexts).size).toBe(2);
  });

  // Feature: 00-foundation, Property 16: Close is idempotent
  it('FND-STOP-06, FND-TEST-07: closing one server leaves a second server listening and unaffected by repeated closes on the first', async () => {
    const a = await startTestServer();
    const b = await startTestServer();

    const firstA = a.handle.close();
    expect(a.handle.close()).toBe(firstA);
    await expect(firstA).resolves.toEqual({ forced: false });

    expect(b.handle.state).toBe('listening');
    expect(b.handle.close()).not.toBe(firstA);
  });
});
