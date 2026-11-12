import { existsSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, type TestContext } from 'vitest';
import { PortConfigError } from '../../src/shared/port.js';
import { readEnvFile } from '../../src/server/env.js';
import { spawnCommand } from '../helpers/process.js';
import { useProjectFixtures } from '../helpers/project-fixture.js';
import { resolveDevPort } from '../../vite.config.js';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const VITE_BIN = path.resolve(PROJECT_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const DEV_PORT = 5173;

const newFixture = useProjectFixtures();

/**
 * Returns true when something already accepts connections on the loopback
 * address. Returns false when the port is free. Any other error is rethrown.
 */
function listenerProbe(host: string): Promise<'free' | 'busy' | 'unsupported'> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') {
        resolve('busy');
      } else if (error.code === 'EADDRNOTAVAIL' || error.code === 'EAFNOSUPPORT') {
        resolve('unsupported');
      } else {
        reject(error);
      }
    });
    probe.listen(DEV_PORT, host, () => {
      probe.close(() => resolve('free'));
    });
  });
}

/** Resolves true when a TCP connect to the loopback port is refused. */
function isConnectionRefused(host: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port: DEV_PORT });
    socket.once('connect', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', (error: NodeJS.ErrnoException) => {
      socket.destroy();
      if (error.code === 'ECONNREFUSED') {
        resolve(true);
      } else {
        reject(error);
      }
    });
  });
}

/**
 * Checks that 5173 is free on loopback. Returns false and names the reason on the
 * test context when the port is busy, so the no-listen check would be unreliable.
 */
async function devPortIsFree(ctx: TestContext): Promise<boolean> {
  const ipv4 = await listenerProbe('127.0.0.1');
  const ipv6 = await listenerProbe('::1');
  if (ipv4 === 'busy' || ipv6 === 'busy') {
    ctx.skip(`port ${DEV_PORT} is already in use on loopback; the no-listen check would be unreliable`);
    return false;
  }
  return true;
}

describe('vite dev server with an invalid PORT', () => {
  it('FND-DEV-05, FND-DEV-06, FND-SCRIPT-13: exits non-zero naming PORT and 1 to 65535 without opening 5173', async (ctx) => {
    expect(existsSync(VITE_BIN), `Vite entry missing at ${VITE_BIN}`).toBe(true);
    const fixture = newFixture();
    if (!(await devPortIsFree(ctx))) {
      return;
    }

    const result = await spawnCommand(process.execPath, [VITE_BIN, '--strictPort'], {
      cwd: fixture.root,
      env: { PORT: 'abc' },
      timeoutMs: 20_000,
    });

    expect(result.timedOut).toBe(false);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('PORT');
    expect(result.stderr).toContain('1 to 65535');
    expect(result.stdout).not.toContain(String(DEV_PORT));
    expect(result.stdout).not.toContain('Local:');

    expect(await isConnectionRefused('127.0.0.1')).toBe(true);
  }, 30_000);

  it('FND-DEV-05, FND-CFG-09: a fixture .env with PORT=abc and no process PORT exits non-zero naming PORT and 1 to 65535 without opening 5173', async (ctx) => {
    expect(existsSync(VITE_BIN), `Vite entry missing at ${VITE_BIN}`).toBe(true);
    const fixture = newFixture({ env: { PORT: 'abc' } });
    if (!(await devPortIsFree(ctx))) {
      return;
    }

    const result = await spawnCommand(process.execPath, [VITE_BIN, '--strictPort'], {
      cwd: fixture.root,
      timeoutMs: 20_000,
    });

    expect(result.timedOut).toBe(false);
    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain('PORT');
    expect(result.stderr).toContain('1 to 65535');
    expect(result.stdout).not.toContain(String(DEV_PORT));
    expect(result.stdout).not.toContain('Local:');

    expect(await isConnectionRefused('127.0.0.1')).toBe(true);
  }, 30_000);

  it('FND-DEV-04, FND-CFG-06: a valid PORT from a fixture .env is accepted by the same resolver, and the process PORT wins over it', () => {
    const fixture = newFixture({ env: { PORT: '4000' } });
    const fileEnv = readEnvFile(path.join(fixture.root, '.env'));

    expect(resolveDevPort({}, fileEnv)).toBe(4000);
    expect(resolveDevPort({ PORT: '3000' }, fileEnv)).toBe(3000);
    expect(() => resolveDevPort({}, { PORT: 'abc' })).toThrow(PortConfigError);
  });

  it('FND-DEV-04: the same resolver accepts PORT=3000 and returns 3000, and defaults to 3000 when unset', () => {
    expect(resolveDevPort({ PORT: '3000' }, undefined)).toBe(3000);
    expect(resolveDevPort({}, undefined)).toBe(3000);
  });

  it('FND-DEV-05: the same resolver rejects PORT=abc with PortConfigError', () => {
    expect(() => resolveDevPort({ PORT: 'abc' }, undefined)).toThrow(PortConfigError);
  });
});
