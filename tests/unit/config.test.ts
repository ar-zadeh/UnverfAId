import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CliConfigError, loadConfig, parseCliArgs } from '../../src/server/config.js';
import { PortConfigError } from '../../src/shared/port.js';

// Built from path.resolve so the test has no hard-coded drive letter.
const PROJECT_ROOT = path.resolve('.tmp', 'config-root');

function thrownBy(action: () => unknown): unknown {
  try {
    action();
  } catch (error: unknown) {
    return error;
  }
  throw new Error('expected the call to throw');
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('loadConfig', () => {
  it('FND-CFG-01, FND-CFG-07, FND-SEC-01, FND-TEST-01: supplied env without PORT gives 3000 while ambient PORT=4321 is stubbed', () => {
    vi.stubEnv('PORT', '4321');
    expect(loadConfig({})).toEqual({ port: 3000 });
  });

  it('FND-CFG-02, FND-CFG-07, FND-TEST-07: supplied PORT=4321 gives 4321 as the contrast to the ambient case', () => {
    vi.stubEnv('PORT', '4321');
    expect(loadConfig({ PORT: '4321' })).toEqual({ port: 4321 });
  });

  it('FND-CFG-02, FND-CFG-07, FND-TEST-07: supplied PORT=8080 gives 8080', () => {
    expect(loadConfig({ PORT: '8080' })).toEqual({ port: 8080 });
  });

  it('FND-CFG-03, FND-CFG-04, FND-TEST-07: PORT=abc throws a PortConfigError naming PORT and the 1 to 65535 range', () => {
    const error = thrownBy(() => loadConfig({ PORT: 'abc' }));
    expect(error).toBeInstanceOf(PortConfigError);
    expect((error as PortConfigError).setting).toBe('PORT');
    expect((error as PortConfigError).message).toContain('PORT');
    expect((error as PortConfigError).message).toContain('1 to 65535');
  });

  it('FND-CFG-03, FND-CFG-07, FND-TEST-07: PORT=0 throws while PORT=1 is accepted', () => {
    expect(loadConfig({ PORT: '1' })).toEqual({ port: 1 });
    expect(thrownBy(() => loadConfig({ PORT: '0' }))).toBeInstanceOf(PortConfigError);
  });

  it('FND-CFG-07, FND-SEC-01, FND-TEST-07: ambient NODE_ENV=production does not add or change port fields', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(loadConfig({ PORT: '8080' })).toEqual({ port: 8080 });
  });
});

describe('parseCliArgs', () => {
  it('FND-OD-09, FND-TEST-01: --mode=production parses to production', () => {
    expect(parseCliArgs(['--mode=production'], PROJECT_ROOT).mode).toBe('production');
  });

  it('FND-OD-09, FND-TEST-07: no arguments parse to development while --mode=production is the contrast', () => {
    expect(parseCliArgs([], PROJECT_ROOT).mode).toBe('development');
    expect(parseCliArgs(['--mode=production'], PROJECT_ROOT).mode).toBe('production');
  });

  it('FND-OD-09, FND-CFG-04, FND-TEST-07: --mode=staging throws a CliConfigError naming --mode', () => {
    const error = thrownBy(() => parseCliArgs(['--mode=staging'], PROJECT_ROOT));
    expect(error).toBeInstanceOf(CliConfigError);
    expect((error as CliConfigError).setting).toBe('--mode');
    expect((error as CliConfigError).message).toContain('--mode');
  });

  it('FND-OD-09, FND-CFG-04, FND-TEST-07: --mode with an empty value throws while --mode=development is accepted', () => {
    expect(parseCliArgs(['--mode=development'], PROJECT_ROOT).mode).toBe('development');
    const error = thrownBy(() => parseCliArgs(['--mode='], PROJECT_ROOT));
    expect(error).toBeInstanceOf(CliConfigError);
    expect((error as CliConfigError).message).toContain('--mode');
  });

  it('FND-OD-09, FND-CFG-04, FND-TEST-07: --mode with no value throws a CliConfigError naming --mode', () => {
    const error = thrownBy(() => parseCliArgs(['--mode'], PROJECT_ROOT));
    expect(error).toBeInstanceOf(CliConfigError);
    expect((error as CliConfigError).setting).toBe('--mode');
    expect((error as CliConfigError).message).toContain('--mode');
  });

  it('FND-CFG-04, FND-SEC-07, FND-TEST-07: unknown flag --unknown throws a CliConfigError naming the flag', () => {
    const error = thrownBy(() => parseCliArgs(['--unknown'], PROJECT_ROOT));
    expect(error).toBeInstanceOf(CliConfigError);
    expect((error as CliConfigError).setting).toBe('--unknown');
    expect((error as CliConfigError).message).toContain('--unknown');
  });

  it('FND-CFG-04, FND-SEC-07, FND-TEST-07: an unknown flag with a value does not echo the value', () => {
    const secret = 'sentinel_unknown_flag_value_0123456789';
    const error = thrownBy(() => parseCliArgs([`--unknown=${secret}`], PROJECT_ROOT));
    expect(error).toBeInstanceOf(CliConfigError);
    expect((error as CliConfigError).message).toContain('--unknown');
    expect((error as CliConfigError).message).not.toContain(secret);
  });

  it('FND-CFG-04, FND-SEC-07, FND-TEST-07: a positional argument throws without echoing its value', () => {
    const secret = 'sentinel_positional_value_0123456789';
    const error = thrownBy(() => parseCliArgs([secret], PROJECT_ROOT));
    expect(error).toBeInstanceOf(CliConfigError);
    expect((error as CliConfigError).message).not.toContain(secret);
  });

  it('FND-SEC-01, FND-TEST-07: ambient NODE_ENV=production does not change the parsed mode', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(parseCliArgs([], PROJECT_ROOT).mode).toBe('development');
  });

  it('FND-CFG-04, FND-TEST-07: ambient NODE_ENV=production leaves --mode=development unchanged while --mode=production is set explicitly', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(parseCliArgs(['--mode=development'], PROJECT_ROOT).mode).toBe('development');
    expect(parseCliArgs(['--mode=production'], PROJECT_ROOT).mode).toBe('production');
  });

  it('FND-CFG-04, FND-TEST-07: default --client-dir resolves to an absolute path under the project root', () => {
    const { clientDir } = parseCliArgs([], PROJECT_ROOT);
    expect(path.isAbsolute(clientDir)).toBe(true);
    expect(clientDir).toBe(path.resolve(PROJECT_ROOT, 'dist/client'));
  });

  it('FND-CFG-04, FND-TEST-07: explicit relative --client-dir resolves to an absolute path under the project root', () => {
    const { clientDir } = parseCliArgs(['--client-dir=build-out/web'], PROJECT_ROOT);
    expect(path.isAbsolute(clientDir)).toBe(true);
    expect(clientDir).toBe(path.resolve(PROJECT_ROOT, 'build-out/web'));
  });

  it('FND-CFG-04, FND-TEST-07: explicit absolute --client-dir is kept, while an empty value throws', () => {
    const absolute = path.resolve('.tmp', 'empty-client');
    expect(parseCliArgs([`--client-dir=${absolute}`], PROJECT_ROOT).clientDir).toBe(absolute);
    const error = thrownBy(() => parseCliArgs(['--client-dir='], PROJECT_ROOT));
    expect(error).toBeInstanceOf(CliConfigError);
    expect((error as CliConfigError).setting).toBe('--client-dir');
  });
});
