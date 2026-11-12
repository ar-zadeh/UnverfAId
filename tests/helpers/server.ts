import http from 'node:http';
import { afterEach } from 'vitest';
import {
  createServer,
  type CloseResult,
  type CreateServerOptions,
  type ServerHandle,
} from '../../src/server/server.js';
import { withDeadline } from './deadline.js';

const STARTUP_DEADLINE_MS = 5_000;
const TEARDOWN_DEADLINE_MS = 5_000;
const REQUEST_TIMEOUT_MS = 5_000;

export type TestServerOptions = Partial<CreateServerOptions>;

export interface TestServer {
  readonly handle: ServerHandle;
  readonly port: number;
  close(): Promise<CloseResult>;
}

/** Every handle created by `startTestServer` in the current test file. */
const started: ServerHandle[] = [];

/**
 * Registers an `afterEach` hook that closes every server started in this file,
 * including one whose startup failed or timed out. Call it at the top of a test file.
 */
export function useTestServers(): void {
  afterEach(async () => {
    const handles = started.splice(0);
    const results = await Promise.allSettled(
      handles.map((handle) => withDeadline('teardown', TEARDOWN_DEADLINE_MS, handle.close())),
    );
    const failure = results.find((result) => result.status === 'rejected');
    if (failure !== undefined) {
      throw failure.reason;
    }
  });
}

/**
 * Starts a development-mode server on 127.0.0.1 with an ephemeral port.
 * Startup and teardown each run under a 5,000 ms deadline.
 */
export async function startTestServer(options: TestServerOptions = {}): Promise<TestServer> {
  const handle = createServer({ mode: 'development', ...options });
  started.push(handle);
  const { port } = await withDeadline(
    'startup',
    STARTUP_DEADLINE_MS,
    handle.listen(0, '127.0.0.1'),
  );
  return {
    handle,
    port,
    close: () => withDeadline('teardown', TEARDOWN_DEADLINE_MS, handle.close()),
  };
}

export interface HttpResult {
  readonly status: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly body: string;
}

/** Sends one HTTP request to 127.0.0.1 without connection reuse. */
export function httpRequest(port: number, method: string, target: string): Promise<HttpResult> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      { host: '127.0.0.1', port, method, path: target, agent: false },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('error', reject);
        response.on('end', () => {
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    request.setTimeout(REQUEST_TIMEOUT_MS, () => {
      request.destroy(new Error(`HTTP request timed out after ${REQUEST_TIMEOUT_MS} ms`));
    });
    request.on('error', reject);
    request.end();
  });
}
