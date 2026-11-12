import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  assertClientBuild,
  createServer,
  ListenError,
  MissingBuildError,
} from '../../src/server/server.js';
import { httpRequest, startTestServer, useTestServers } from '../helpers/server.js';
import { openRawUpgrade } from '../helpers/raw-socket.js';
import { useTmpDir } from '../helpers/tmp.js';

const BOOM_PATH = '/boom';
const BOOM_MESSAGE = 'test handler failure';
const REFUSAL_503 =
  'HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 19\r\n\r\nService Unavailable';

useTestServers();
const tmpDir = useTmpDir();

type ResourceCounts = Record<string, number>;

/** Counts the active resource kinds that matter for FND-HTTP-01 and FND-STOP-05. */
function resourceCounts(): ResourceCounts {
  const counts: ResourceCounts = { TCPServerWrap: 0, TCPSocketWrap: 0, Timeout: 0 };
  for (const kind of process.getActiveResourcesInfo()) {
    if (kind in counts) {
      counts[kind] = (counts[kind] ?? 0) + 1;
    }
  }
  return counts;
}

/**
 * Wraps the app listener so GET /boom reaches the real /health route through a
 * response whose first setHeader call throws. Express then routes the error to
 * the app's own error handler, which writes the 500 JSON body.
 */
function throwingBoomHook(inner: http.RequestListener): http.RequestListener {
  return (req, res) => {
    if (req.url !== BOOM_PATH) {
      inner(req, res);
      return;
    }
    req.url = '/health';
    const realSetHeader = res.setHeader.bind(res);
    let armed = true;
    res.setHeader = ((name: string, value: string | number | readonly string[]) => {
      if (armed) {
        armed = false;
        throw new Error(BOOM_MESSAGE);
      }
      return realSetHeader(name, value);
    }) as typeof res.setHeader;
    inner(req, res);
  };
}

describe('createServer and listen (FND-HTTP-01, FND-HTTP-04)', () => {
  it('FND-HTTP-01: createServer alone adds no TCP server, TCP socket, or timer resource', () => {
    const before = resourceCounts();

    const first = createServer({ mode: 'development' });
    const second = createServer({ mode: 'development' });

    expect(resourceCounts()).toEqual(before);
    expect(first.state).toBe('created');
    expect(second.state).toBe('created');
    expect(first.app).not.toBe(second.app);
  });

  it('FND-HTTP-01: listening adds exactly one TCP server resource, which is the contrast to the factory case', async () => {
    const before = resourceCounts();

    const server = await startTestServer();

    expect(resourceCounts().TCPServerWrap).toBe((before.TCPServerWrap ?? 0) + 1);
    expect(server.handle.state).toBe('listening');
  });

  it('FND-HTTP-04: HTTP and upgrade traffic share the one listening port', async () => {
    const server = await startTestServer();

    const health = await httpRequest(server.port, 'GET', '/health');
    const upgrade = await openRawUpgrade({ port: server.port, target: '/ws' });
    onTestFinished(() => {
      upgrade.destroy();
    });
    await upgrade.waitForClose(2_000);

    expect(health.status).toBe(200);
    expect(upgrade.bytes().toString('latin1')).toBe(REFUSAL_503);
  });

  it('FND-HTTP-04: after close the shared port refuses connections, so no other listener remains', async () => {
    const server = await startTestServer();
    expect((await httpRequest(server.port, 'GET', '/health')).status).toBe(200);

    await server.close();

    await expect(httpRequest(server.port, 'GET', '/health')).rejects.toMatchObject({
      code: 'ECONNREFUSED',
    });
  });

  it('FND-HTTP-08: listen on a free ephemeral port resolves with the bound port', async () => {
    const server = createServer({ mode: 'development' });
    onTestFinished(async () => {
      await server.close();
    });

    const { port } = await server.listen(0, '127.0.0.1');

    expect(port).toBeGreaterThan(0);
    expect(server.state).toBe('listening');
  });

  it('FND-HTTP-08: a second server on an occupied port rejects with ListenError naming the port and writes nothing', async () => {
    const occupied = await startTestServer();
    const stdout = vi.spyOn(process.stdout, 'write');
    const stderr = vi.spyOn(process.stderr, 'write');
    const second = createServer({ mode: 'development' });
    onTestFinished(async () => {
      await second.close();
    });

    const error: unknown = await second
      .listen(occupied.port, '127.0.0.1')
      .then(() => undefined, (reason: unknown) => reason);

    expect(error).toBeInstanceOf(ListenError);
    const listenError = error as ListenError;
    expect(listenError.port).toBe(occupied.port);
    expect(listenError.code).toBe('EADDRINUSE');
    expect(listenError.message).toBe(`Port ${occupied.port} is already in use.`);
    expect(second.state).toBe('created');
    expect(stdout).not.toHaveBeenCalled();
    expect(stderr).not.toHaveBeenCalled();
  });
});

describe('request failures (FND-HTTP-09)', () => {
  it('FND-HTTP-09: a throwing handler gives 500 JSON with no stack, and later GET /health gives 200', async () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const server = await startTestServer({ wrapRequestListener: throwingBoomHook });

    const before = await httpRequest(server.port, 'GET', '/health');
    const failed = await httpRequest(server.port, 'GET', BOOM_PATH);
    const after = await httpRequest(server.port, 'GET', '/health');

    expect(before.status).toBe(200);
    expect(failed.status).toBe(500);
    expect(failed.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(failed.body).toBe('{"error":"internal_error"}');
    expect(failed.body).not.toMatch(/\bat /);
    expect(failed.body).not.toContain(BOOM_MESSAGE);
    expect(after.status).toBe(200);
    expect(after.body).toBe('{"status":"ok"}');

    const logged = stderr.mock.calls.map((call) => String(call[0])).join('');
    expect(logged).toContain(BOOM_MESSAGE);
    expect(logged).not.toMatch(/\n\s+at /);
  });

  it('FND-HTTP-09: a request that does not throw gets no 500 from the same hook', async () => {
    const server = await startTestServer({ wrapRequestListener: throwingBoomHook });

    const response = await httpRequest(server.port, 'GET', '/health');

    expect(response.status).toBe(200);
    expect(response.body).not.toContain('internal_error');
  });
});

describe('assertClientBuild (FND-PROD-04)', () => {
  it('FND-PROD-04: an empty directory throws MissingBuildError naming the absolute index.html path and the build command', () => {
    const dir = tmpDir();
    const expectedPath = path.join(dir, 'index.html');

    let thrown: unknown;
    try {
      assertClientBuild(dir);
    } catch (error: unknown) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(MissingBuildError);
    const error = thrown as MissingBuildError;
    expect(error.path).toBe(expectedPath);
    expect(error.message).toBe(`Missing client build: ${expectedPath}. Run "npm run build" first.`);
  });

  it('FND-PROD-04: a directory that does not exist also throws MissingBuildError', () => {
    const dir = path.join(tmpDir(), 'absent');

    expect(() => assertClientBuild(dir)).toThrow(MissingBuildError);
  });

  it('FND-PROD-04: a directory with index.html passes, the contrast to the missing-build case', () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>shell</title>');

    expect(() => assertClientBuild(dir)).not.toThrow();
  });

  it('FND-PROD-04: an index.html that is a directory does not count as a build', () => {
    const dir = tmpDir();
    fs.mkdirSync(path.join(dir, 'index.html'));

    expect(() => assertClientBuild(dir)).toThrow(MissingBuildError);
  });
});
