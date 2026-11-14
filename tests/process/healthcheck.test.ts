// Execute the actual image health command against isolated local listeners. No account services.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { spawnCommand } from '../helpers/process.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dockerfile = fs.readFileSync(path.join(ROOT, 'Dockerfile'), 'utf8');
const commandLine = /HEALTHCHECK[^\n]*\\\r?\n\s*CMD (\[[^\r\n]+\])/.exec(dockerfile)?.[1];
if (commandLine === undefined) {
  throw new Error('Image has no executable health command');
}
const command: unknown = JSON.parse(commandLine);
if (!Array.isArray(command) || command[0] !== 'node' || !command.every((arg): arg is string => typeof arg === 'string')) {
  throw new Error('Expected the image health check to use Node');
}
const args: string[] = command.slice(1);

async function probe(bind: string, status = 200): Promise<{ code: number | null; paths: string[] }> {
  const paths: string[] = [];
  const listener = http.createServer((req, res) => {
    paths.push(req.url ?? '');
    res.writeHead(status, { 'Content-Type': 'application/json', Connection: 'close' });
    res.end(JSON.stringify({ status: status === 200 ? 'ready' : 'unavailable' }));
  });
  const host = bind.replace(/^\[|\]$/g, '');
  try {
    await new Promise<void>((resolve, reject) => {
      listener.once('error', reject);
      listener.listen({ host, port: 0, ipv6Only: host.includes(':') }, resolve);
    });
    const address = listener.address();
    if (address === null || typeof address === 'string') {
      throw new Error('Listener has no TCP address');
    }
    const result = await spawnCommand(process.execPath, args, {
      cwd: ROOT,
      env: { BIND_HOST: bind, PORT: String(address.port) },
      timeoutMs: 8_000,
    });
    expect(result.timedOut).toBe(false);
    expect(result.stderr).toBe('');
    return { code: result.code, paths };
  } finally {
    listener.closeAllConnections();
    await new Promise<void>((resolve) => listener.close(() => resolve()));
  }
}

describe('container readiness command', () => {
  it.each(['0.0.0.0', '127.0.0.1', '::', '::1', '[::1]'])(
    'reaches /ready for the configured bind address %s',
    async (bind) => {
      expect(await probe(bind)).toEqual({ code: 0, paths: ['/ready'] });
    },
  );

  it('returns failure for an unready process even when the listener is reachable', async () => {
    expect(await probe('127.0.0.1', 503)).toEqual({ code: 1, paths: ['/ready'] });
  });
});
