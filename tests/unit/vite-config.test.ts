import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProxyOptions, UserConfig } from 'vite';
import { describe, expect, it, vi } from 'vitest';
import { PortConfigError } from '../../src/shared/port.js';
import {
  API_PROXY_PATTERN,
  WS_PROXY_PATTERN,
  createViteConfig,
  resolveDevPort,
} from '../../vite.config.js';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Throws unless the config disables Vite's public directory. Omitted, 'public', or true all fail. */
function assertPublicDirDisabled(config: UserConfig): void {
  if (config.publicDir !== false) {
    throw new Error(`publicDir must be false, got ${String(config.publicDir)}`);
  }
}

function proxyOf(config: UserConfig, key: string): ProxyOptions {
  const entry = config.server?.proxy?.[key];
  if (entry === undefined || typeof entry === 'string') {
    throw new Error(`expected an object proxy entry for ${key}`);
  }
  return entry;
}

describe('public directory (FND-SHELL-05, FND-ASSET-05, FND-SCRIPT-05)', () => {
  it('FND-SHELL-05, FND-ASSET-05, FND-SCRIPT-05: disables publicDir in the serve config', () => {
    const config = createViteConfig('serve', { PORT: '4321' }, undefined);

    expect(config.publicDir).toBe(false);
    expect(() => assertPublicDirDisabled(config)).not.toThrow();
  });

  it('FND-SHELL-05, FND-ASSET-05, FND-SCRIPT-05: disables publicDir in the build config', () => {
    const config = createViteConfig('build', {}, undefined);

    expect(config.publicDir).toBe(false);
    expect(() => assertPublicDirDisabled(config)).not.toThrow();
  });

  it('FND-SHELL-05, FND-ASSET-05: the checker rejects a config that omits publicDir', () => {
    const withoutPublicDir: UserConfig = { ...createViteConfig('build', {}, undefined) };
    delete withoutPublicDir.publicDir;

    expect(() => assertPublicDirDisabled(withoutPublicDir)).toThrow('publicDir must be false');
  });

  it('FND-SHELL-05, FND-ASSET-05: the checker rejects a config that sets publicDir to "public"', () => {
    const config: UserConfig = { ...createViteConfig('build', {}, undefined), publicDir: 'public' };

    expect(() => assertPublicDirDisabled(config)).toThrow('publicDir must be false');
  });
});

describe('createViteConfig serve', () => {
  it('FND-DEV-06, FND-SCRIPT-13: serves on fixed port 5173 with strictPort on localhost', () => {
    const config = createViteConfig('serve', { PORT: '4321' }, undefined);

    expect(config.server?.port).toBe(5173);
    expect(config.server?.strictPort).toBe(true);
    expect(config.server?.host).toBe('localhost');
  });

  it('FND-SCRIPT-02, FND-ENV-04: uses src/client as root, the project root as envDir, and the VITE_ prefix', () => {
    const config = createViteConfig('serve', { PORT: '4321' }, undefined);

    expect(config.root).toBe(path.resolve(PROJECT_ROOT, 'src/client'));
    expect(config.envDir).toBe(PROJECT_ROOT);
    expect(config.envPrefix).toBe('VITE_');
  });

  it('FND-ENV-04, FND-ENV-05: defines no process.env replacements', () => {
    const config = createViteConfig('serve', { PORT: '4321' }, undefined);

    expect(config.define).toBeUndefined();
  });

  it('FND-DEV-01, FND-DEV-02: proxies /api and /ws to the PORT target with regular-expression keys', () => {
    const config = createViteConfig('serve', { PORT: '4321' }, undefined);

    expect(API_PROXY_PATTERN).toBe('^/api(?:[/?]|$)');
    expect(WS_PROXY_PATTERN).toBe('^/ws(?:[/?]|$)');
    expect(proxyOf(config, API_PROXY_PATTERN)).toEqual({
      target: 'http://localhost:4321',
      changeOrigin: false,
    });
    expect(proxyOf(config, WS_PROXY_PATTERN)).toEqual({
      target: 'http://localhost:4321',
      changeOrigin: false,
      ws: true,
    });
  });

  it('FND-DEV-04, FND-DEV-05: rejects an invalid PORT with PortConfigError when serving', () => {
    expect(() => createViteConfig('serve', { PORT: 'abc' }, undefined)).toThrow(PortConfigError);
  });

  it('FND-DEV-04, FND-CFG-07: a PORT in the supplied .env file is used when the process has none', () => {
    const config = createViteConfig('serve', {}, { PORT: '5000' });

    expect(proxyOf(config, API_PROXY_PATTERN).target).toBe('http://localhost:5000');
  });

  it('FND-CFG-07: ignores an ambient PORT and targets the default port 3000 when supplied env has none', () => {
    vi.stubEnv('PORT', '9999');

    const config = createViteConfig('serve', {}, undefined);

    expect(proxyOf(config, API_PROXY_PATTERN).target).toBe('http://localhost:3000');
    expect(proxyOf(config, WS_PROXY_PATTERN).target).toBe('http://localhost:3000');
  });
});

describe('createViteConfig build', () => {
  it('FND-SCRIPT-05, FND-ENV-06: writes to dist/client, empties it first, and disables sourcemaps', () => {
    const config = createViteConfig('build', { PORT: 'abc' }, undefined);

    expect(config.build?.outDir).toBe(path.resolve(PROJECT_ROOT, 'dist/client'));
    expect(config.build?.emptyOutDir).toBe(true);
    expect(config.build?.sourcemap).toBe(false);
  });

  it('FND-ENV-06: resolves without throwing when PORT is invalid, because build does not read PORT', () => {
    expect(() => createViteConfig('build', { PORT: 'abc' }, undefined)).not.toThrow();
  });

  it('FND-SCRIPT-02, FND-ENV-04: keeps the client root, envDir, and VITE_ prefix', () => {
    const config = createViteConfig('build', {}, undefined);

    expect(config.root).toBe(path.resolve(PROJECT_ROOT, 'src/client'));
    expect(config.envDir).toBe(PROJECT_ROOT);
    expect(config.envPrefix).toBe('VITE_');
    expect(config.define).toBeUndefined();
  });
});

describe('resolveDevPort', () => {
  it('FND-DEV-04: returns 3000 when PORT is unset or empty', () => {
    expect(resolveDevPort({}, undefined)).toBe(3000);
    expect(resolveDevPort({ PORT: '' }, undefined)).toBe(3000);
  });

  it('FND-DEV-04: returns the canonical PORT value and rejects a non-canonical one', () => {
    expect(resolveDevPort({ PORT: '3000' }, undefined)).toBe(3000);
    expect(() => resolveDevPort({ PORT: 'abc' }, undefined)).toThrow(PortConfigError);
  });

  it('FND-CFG-07: the process value wins over the .env value, and .env is used only when the process has no PORT', () => {
    expect(resolveDevPort({ PORT: '4321' }, { PORT: '5000' })).toBe(4321);
    expect(resolveDevPort({}, { PORT: '5000' })).toBe(5000);
  });

  it('FND-CFG-07: does not mutate its inputs', () => {
    const processEnv = { PORT: '4321' };
    const fileEnv = { PORT: '5000', EXTRA: 'value' };

    resolveDevPort(processEnv, fileEnv);

    expect(processEnv).toEqual({ PORT: '4321' });
    expect(fileEnv).toEqual({ PORT: '5000', EXTRA: 'value' });
  });
});
