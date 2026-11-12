import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { startTestServer, httpRequest, useTestServers } from '../helpers/server.js';
import { openRawUpgrade, type RawUpgradeClient } from '../helpers/raw-socket.js';

// Literal expected bytes. Written out here, never produced by formatRefusal.
const REFUSAL_503 =
  'HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 19\r\n\r\nService Unavailable';
const REFUSAL_404 = 'HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 9\r\n\r\nNot Found';
const CLOSE_LIMIT_MS = 2_000;

useTestServers();

async function connect(port: number, target: string, method?: string): Promise<RawUpgradeClient> {
  const client = await openRawUpgrade({ port, target, method });
  onTestFinished(() => {
    client.destroy();
  });
  return client;
}

describe('upgrade refusal (FND-TEST-04)', () => {
  it('FND-WS-02, FND-TEST-04: /ws gets exactly the 503 refusal, is not 101, and closes within 2,000 ms', async () => {
    const server = await startTestServer();
    const client = await connect(server.port, '/ws');

    const closedAt = await client.waitForClose(CLOSE_LIMIT_MS);

    expect(client.bytes().toString('latin1')).toBe(REFUSAL_503);
    expect(client.bytes().toString('latin1').startsWith('HTTP/1.1 101')).toBe(false);
    expect(closedAt - (client.firstByteAt() ?? Number.NaN)).toBeLessThanOrEqual(CLOSE_LIMIT_MS);
    expect(client.errors()).toEqual([]);
  });

  it('FND-WS-01, FND-TEST-04: /other gets exactly the 404 refusal, is not 101, and closes within 2,000 ms', async () => {
    const server = await startTestServer();
    const client = await connect(server.port, '/other');

    const closedAt = await client.waitForClose(CLOSE_LIMIT_MS);

    expect(client.bytes().toString('latin1')).toBe(REFUSAL_404);
    expect(client.bytes().toString('latin1').startsWith('HTTP/1.1 101')).toBe(false);
    expect(closedAt - (client.firstByteAt() ?? Number.NaN)).toBeLessThanOrEqual(CLOSE_LIMIT_MS);
  });

  it('FND-WS-02: /ws?room=1 is still the ws class and gets the 503 refusal; the query is ignored', async () => {
    const server = await startTestServer();
    const client = await connect(server.port, '/ws?room=1');

    await client.waitForClose(CLOSE_LIMIT_MS);

    expect(client.bytes().toString('latin1')).toBe(REFUSAL_503);
  });

  it.each(['/ws/', '/WS', '/ws/x', '/wsx', '/'])(
    'FND-WS-01: %s is not exactly /ws and gets the 404 refusal, not 503',
    async (target) => {
      const server = await startTestServer();
      const client = await connect(server.port, target);

      await client.waitForClose(CLOSE_LIMIT_MS);

      expect(client.bytes().toString('latin1')).toBe(REFUSAL_404);
    },
  );

  it('FND-WS-01: a POST upgrade to /ws gets the same 503 refusal as GET, with no 101', async () => {
    const server = await startTestServer();
    const client = await connect(server.port, '/ws', 'POST');

    await client.waitForClose(CLOSE_LIMIT_MS);

    expect(client.bytes().toString('latin1')).toBe(REFUSAL_503);
  });

  it('FND-WS-03, FND-TEST-04: a client that never closes is still disconnected by the server within 2,000 ms', async () => {
    const server = await startTestServer();
    // This client never calls end() and never sends anything after the request.
    const client = await connect(server.port, '/ws');

    const endedAt = await client.waitForEnd(CLOSE_LIMIT_MS);

    expect(endedAt - (client.firstByteAt() ?? Number.NaN)).toBeLessThanOrEqual(CLOSE_LIMIT_MS);
    expect(client.bytes().toString('latin1')).toBe(REFUSAL_503);
  });

  it('FND-WS-03: a client that pauses reading still gets the refusal and a server FIN once it resumes', async () => {
    const server = await startTestServer();
    const client = await connect(server.port, '/other');
    client.pause();

    // Wait past the 1,000 ms bound in FND-WS-03 while the client does not read.
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    client.resume();

    await client.waitForEnd(1_000);
    expect(client.bytes().toString('latin1')).toBe(REFUSAL_404);
  });

  it('FND-WS-06: upgrade requests reset immediately raise no uncaughtException and GET /health still gives 200', async () => {
    const server = await startTestServer();
    const uncaught = vi.fn();
    process.on('uncaughtException', uncaught);
    onTestFinished(() => {
      process.off('uncaughtException', uncaught);
    });

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const client = await openRawUpgrade({ port: server.port, target: '/ws' });
      client.resetAndDestroy();
    }
    // Let the server process every reset before checking for an uncaught exception.
    await new Promise((resolve) => setTimeout(resolve, 200));

    expect(uncaught).not.toHaveBeenCalled();
    const health = await httpRequest(server.port, 'GET', '/health');
    expect(health.status).toBe(200);
    expect(health.body).toBe('{"status":"ok"}');
  });

  it('FND-WS-06, FND-TEST-04: a normal upgrade still gets its refusal after another client was reset', async () => {
    const server = await startTestServer();
    const reset = await openRawUpgrade({ port: server.port, target: '/ws' });
    reset.resetAndDestroy();

    const client = await connect(server.port, '/ws');
    await client.waitForClose(CLOSE_LIMIT_MS);

    expect(client.bytes().toString('latin1')).toBe(REFUSAL_503);
  });
});
