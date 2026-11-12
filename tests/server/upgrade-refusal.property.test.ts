import net from 'node:net';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type ServerHandle } from '../../src/server/server.js';
import { withDeadline } from '../helpers/deadline.js';

// Literal expected bytes. Written out here, never produced by formatRefusal.
const REFUSAL_503 =
  'HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 19\r\n\r\nService Unavailable';
const REFUSAL_404 = 'HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 9\r\n\r\nNot Found';

const CLOSE_LIMIT_MS = 2_000;
const STARTUP_DEADLINE_MS = 5_000;
const TEARDOWN_DEADLINE_MS = 5_000;
const NUM_RUNS = 100;
const SEED = 1500;
const PROPERTY_TIMEOUT_MS = 60_000;

/** Header lines that let Node route a request to the upgrade handler. */
const ROUTING_HEADERS: readonly (readonly [string, string])[] = [
  ['Connection', 'Upgrade'],
  ['Upgrade', 'websocket'],
];

const VALID_KEY = 'dGhlIHNhbXBsZSBub25jZQ==';

interface RequestSpec {
  readonly method: string;
  readonly target: string;
  readonly headers: readonly (readonly [string, string])[];
}

type Header = readonly [string, string];

// One server per file. Started in beforeAll and closed in afterAll.
let server: ServerHandle;
let port: number;

beforeAll(async () => {
  server = createServer({ mode: 'development' });
  ({ port } = await withDeadline('startup', STARTUP_DEADLINE_MS, server.listen(0, '127.0.0.1')));
});

afterAll(async () => {
  await withDeadline('teardown', TEARDOWN_DEADLINE_MS, server.close());
});

/**
 * Independent oracle. The target is `ws` only when it starts with `/ws` and the
 * next character is `?` or the end of the string. Written as a regular expression
 * so it does not share code with classifyUpgradePath.
 */
function expectedRefusal(target: string): string {
  return /^\/ws(\?|$)/.test(target) ? REFUSAL_503 : REFUSAL_404;
}

function buildRequest(spec: RequestSpec): string {
  const headerLines = [...ROUTING_HEADERS, ...spec.headers]
    .map(([name, value]) => `${name}: ${value}\r\n`)
    .join('');
  return (
    `${spec.method} ${spec.target} HTTP/1.1\r\n` +
    `Host: 127.0.0.1:${port}\r\n` +
    headerLines +
    '\r\n'
  );
}

/**
 * Opens a fresh loopback connection, writes the request bytes, and returns every
 * byte received once the server closes. Rejects if the close does not happen
 * within CLOSE_LIMIT_MS or if the socket reports an error.
 */
function sendRaw(requestText: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const chunks: Buffer[] = [];
    let settled = false;

    const finish = (error?: Error): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) {
        reject(error);
      } else {
        resolve(Buffer.concat(chunks));
      }
    };

    const timer = setTimeout(() => {
      finish(new Error(`server did not close within ${CLOSE_LIMIT_MS} ms`));
    }, CLOSE_LIMIT_MS);

    socket.on('connect', () => {
      socket.write(requestText, 'latin1');
    });
    socket.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });
    socket.on('error', (error: Error) => {
      finish(error);
    });
    socket.on('close', () => {
      finish();
    });
  });
}

const EXACT_WS_PATHS = ['/ws'] as const;
const NEAR_MISS_PATHS = [
  '/ws/',
  '/WS',
  '/Ws',
  '/ws/x',
  '/wsx',
  '/w',
  '/',
  '//ws',
  '/ws%2F',
  '/%77s',
  '/api/ws',
] as const;

const SEGMENT_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~!$&\'()*+,;=:@'.split('');

const segmentArb = fc
  .array(fc.constantFrom(...SEGMENT_CHARS), { minLength: 1, maxLength: 6 })
  .map((chars) => chars.join(''));

const pathArb = fc.oneof(
  fc.constantFrom(...EXACT_WS_PATHS, ...NEAR_MISS_PATHS),
  fc.array(segmentArb, { minLength: 0, maxLength: 3 }).map((segments) => `/${segments.join('/')}`),
);

const queryValueArb = fc.oneof(
  segmentArb,
  fc.constantFrom('/ws', '/', '/ws/x', '', 'abc.def', '/other'),
);

const queryPairArb = fc
  .tuple(fc.constantFrom('ticket', 'token', 'user', 'role', 'x', 'redirect'), queryValueArb)
  .map(([key, value]) => `${key}=${value}`);

const queryArb = fc.oneof(
  fc.constant(''),
  fc.constant('?'),
  fc.array(queryPairArb, { minLength: 1, maxLength: 3 }).map((pairs) => `?${pairs.join('&')}`),
);

// Methods known to Node's HTTP parser. Unknown tokens are rejected with 400 before the
// upgrade handler runs, which is a different behavior from the one under test.
const methodArb = fc.constantFrom(
  'GET',
  'POST',
  'PUT',
  'DELETE',
  'OPTIONS',
  'PATCH',
  'HEAD',
  'PROPFIND',
  'PURGE',
  'MKCOL',
);

const targetArb = fc.tuple(pathArb, queryArb).map(([path, query]) => `${path}${query}`);

const keyHeaderArb = fc.constantFrom<Header | undefined>(
  ['Sec-WebSocket-Key', VALID_KEY],
  undefined,
  ['Sec-WebSocket-Key', 'not base64 !!'],
  ['Sec-WebSocket-Key', 'AAAA'],
);

const versionHeaderArb = fc.constantFrom<Header | undefined>(
  ['Sec-WebSocket-Version', '13'],
  undefined,
  ['Sec-WebSocket-Version', '8'],
  ['Sec-WebSocket-Version', 'abc'],
);

const optionalHeaderArb = (header: Header): fc.Arbitrary<Header | undefined> =>
  fc.boolean().map((present) => (present ? header : undefined));

const headersArb = fc
  .tuple(
    keyHeaderArb,
    versionHeaderArb,
    optionalHeaderArb(['Sec-WebSocket-Protocol', 'chat, superchat']),
    optionalHeaderArb(['Sec-WebSocket-Extensions', 'permessage-deflate']),
    optionalHeaderArb(['Cookie', 'sid=abc; theme=dark']),
    optionalHeaderArb(['Authorization', 'Bearer abc.def']),
  )
  .map((optional) => optional.filter((header): header is Header => header !== undefined));

const requestArb: fc.Arbitrary<RequestSpec> = fc
  .record({
    method: methodArb,
    target: targetArb,
    headers: headersArb,
  });

describe('upgrade refusal property (Property 15)', () => {
  // Feature: 00-foundation, Property 15: Upgrade refusals follow the path rule
  it(
    'FND-WS-01, FND-WS-02, FND-WS-04, FND-WS-05: each upgrade gets exactly the 503 refusal for /ws and the 404 refusal otherwise, never 101',
    async () => {
      const outcomes = { 503: 0, 404: 0 };

      await fc.assert(
        fc.asyncProperty(requestArb, async (spec) => {
          const expected = expectedRefusal(spec.target);
          const received = (await sendRaw(buildRequest(spec))).toString('latin1');

          expect(received.startsWith('HTTP/1.1 101')).toBe(false);
          expect(received).toBe(expected);

          if (received === REFUSAL_503) {
            outcomes[503] += 1;
          } else if (received === REFUSAL_404) {
            outcomes[404] += 1;
          }
        }),
        {
          numRuns: NUM_RUNS,
          seed: SEED,
          examples: [
            [request('/ws')],
            [request('/ws?ticket=abc')],
            [request('/ws/')],
            [request('/WS')],
            [request('/ws/x')],
            [request('/')],
            [request('/wsx')],
            [request('/ws?x=/other')],
            [request('/ws', { headers: [['Sec-WebSocket-Version', '13']] })],
          ],
        },
      );

      // Contrast: a constant implementation would produce only one outcome.
      expect(outcomes[503]).toBeGreaterThan(0);
      expect(outcomes[404]).toBeGreaterThan(0);
    },
    PROPERTY_TIMEOUT_MS,
  );

  it.each([
    ['/ws', 503],
    ['/ws?ticket=abc', 503],
    ['/ws/', 404],
    ['/WS', 404],
    ['/ws/x', 404],
    ['/', 404],
    ['/wsx', 404],
    ['/ws?x=/other', 503],
  ] as const)(
    'FND-WS-01, FND-WS-02, FND-WS-04: fixed example %s gets the %i refusal and never 101',
    async (target, status) => {
      const received = (await sendRaw(buildRequest(request(target)))).toString('latin1');

      expect(received.startsWith('HTTP/1.1 101')).toBe(false);
      expect(received).toBe(status === 503 ? REFUSAL_503 : REFUSAL_404);
    },
  );

  it('FND-WS-02, FND-WS-05: a /ws request without Sec-WebSocket-Key gets the 503 refusal and never 101', async () => {
    const spec = request('/ws', { headers: [['Sec-WebSocket-Version', '13']] });
    const received = (await sendRaw(buildRequest(spec))).toString('latin1');

    expect(received.startsWith('HTTP/1.1 101')).toBe(false);
    expect(received).toBe(REFUSAL_503);
  });
});

function request(
  target: string,
  options: { method?: string; headers?: readonly Header[] } = {},
): RequestSpec {
  return {
    method: options.method ?? 'GET',
    target,
    headers: options.headers ?? [
      ['Sec-WebSocket-Version', '13'],
      ['Sec-WebSocket-Key', VALID_KEY],
    ],
  };
}
