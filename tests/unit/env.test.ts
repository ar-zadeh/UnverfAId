import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyEnvFile, EnvFileError, readEnvFile } from '../../src/server/env.js';
import { loadConfig } from '../../src/server/config.js';
import { PortConfigError } from '../../src/shared/port.js';
import { useTmpDir } from '../helpers/tmp.js';

const newTmpDir = useTmpDir();

function writeEnv(dir: string, contents: string): string {
  const file = path.join(dir, '.env');
  fs.writeFileSync(file, contents, 'utf8');
  return file;
}

function thrownBy(action: () => unknown): unknown {
  try {
    action();
  } catch (error: unknown) {
    return error;
  }
  throw new Error('expected the call to throw');
}

describe('readEnvFile', () => {
  it('FND-CFG-08, FND-TEST-07: a missing .env returns undefined without throwing', () => {
    const dir = newTmpDir();
    expect(readEnvFile(path.join(dir, '.env'))).toBeUndefined();
  });

  it('FND-CFG-06, FND-CFG-08, FND-TEST-07: an existing .env returns the parsed map, the contrast to the missing case', () => {
    const dir = newTmpDir();
    const file = writeEnv(dir, 'PORT=8080\nOTHER=value\n');
    expect(readEnvFile(file)).toEqual({ PORT: '8080', OTHER: 'value' });
  });

  it('FND-SEC-07, FND-TEST-07: a directory path throws an EnvFileError that names the path and a non-ENOENT code', () => {
    const dir = newTmpDir();
    const error = thrownBy(() => readEnvFile(dir));
    expect(error).toBeInstanceOf(EnvFileError);
    const envError = error as EnvFileError;
    expect(envError.message).toContain(dir);
    expect(envError.path).toBe(dir);
    expect(typeof envError.code).toBe('string');
    expect(envError.code).not.toBe('');
    expect(envError.code).not.toBe('ENOENT');
  });
});

describe('applyEnvFile', () => {
  it('FND-CFG-06, FND-CFG-09, FND-TEST-07: a process PORT of empty string is kept over the file value', () => {
    const target = applyEnvFile({ PORT: '' }, { PORT: '8080' });
    expect(target.PORT).toBe('');
  });

  it('FND-CFG-06, FND-CFG-09, FND-TEST-07: a key absent from the target takes the file value, the contrast to the empty process value', () => {
    const target = applyEnvFile({}, { PORT: '8080' });
    expect(target.PORT).toBe('8080');
  });

  it('FND-CFG-06, FND-TEST-07: a non-empty process value wins over the file value', () => {
    const target = applyEnvFile({ PORT: '4321' }, { PORT: '8080' });
    expect(target.PORT).toBe('4321');
  });

  it('FND-CFG-06, FND-TEST-07: a file-only key is added to the target', () => {
    const target = applyEnvFile({ PORT: '4321' }, { EXTRA: 'from-file' });
    expect(target).toEqual({ PORT: '4321', EXTRA: 'from-file' });
  });

  it('FND-CFG-08, FND-TEST-07: parsed undefined returns the target unchanged, the same object', () => {
    const target: Record<string, string | undefined> = { PORT: '4321' };
    const result = applyEnvFile(target, undefined);
    expect(result).toBe(target);
    expect(result).toEqual({ PORT: '4321' });
  });

  it('FND-CFG-06, FND-TEST-07: only keys present in the parsed file are added, and no key outside it appears', () => {
    const target = applyEnvFile({ A: '1' }, { B: '2' });
    expect(Object.keys(target).sort()).toEqual(['A', 'B']);
  });

  it('FND-CFG-06, FND-TEST-07: a file-only __proto__ key becomes an own data property and the prototype is unchanged', () => {
    const parsed = Object.fromEntries([
      ['__proto__', 'x'],
      ['B', '2'],
    ]);
    const result = applyEnvFile({}, parsed);
    expect(Object.keys(result).sort()).toEqual(['B', '__proto__']);
    expect(Object.getOwnPropertyDescriptor(result, '__proto__')?.value).toBe('x');
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
  });

  it('FND-CFG-06, FND-TEST-07: an existing own __proto__ in the target is kept over the file value, the contrast to the file-only case', () => {
    const target = Object.defineProperty({}, '__proto__', {
      value: 'p',
      writable: true,
      enumerable: true,
      configurable: true,
    }) as Record<string, string | undefined>;
    const parsed = Object.fromEntries([['__proto__', 'x']]);
    const result = applyEnvFile(target, parsed);
    expect(Object.getOwnPropertyDescriptor(result, '__proto__')?.value).toBe('p');
  });
});

describe('PORT precedence and validation through loadConfig', () => {
  it('FND-CFG-09, FND-SEC-07, FND-TEST-07: a file PORT of abc is rejected with the same class as a process PORT of abc', () => {
    const dir = newTmpDir();
    const file = writeEnv(dir, 'PORT=abc\n');

    const fromFile = thrownBy(() => loadConfig(applyEnvFile({}, readEnvFile(file))));
    const fromProcess = thrownBy(() => loadConfig({ PORT: 'abc' }));

    expect(fromFile).toBeInstanceOf(PortConfigError);
    expect(fromProcess).toBeInstanceOf(PortConfigError);
    expect((fromFile as PortConfigError).setting).toBe('PORT');
    expect((fromFile as PortConfigError).message).toBe((fromProcess as PortConfigError).message);
    expect((fromFile as PortConfigError).message).toContain('1 to 65535');
  });

  it('FND-CFG-09, FND-TEST-07: a file PORT of 8080 gives 8080, the contrast to the rejected abc file', () => {
    const dir = newTmpDir();
    const file = writeEnv(dir, 'PORT=8080\n');
    expect(loadConfig(applyEnvFile({}, readEnvFile(file)))).toEqual({ port: 8080 });
  });

  it('FND-CFG-06, FND-CFG-09, FND-TEST-07: a process PORT of empty string keeps the default 3000 over a file PORT of 8080', () => {
    const dir = newTmpDir();
    const file = writeEnv(dir, 'PORT=8080\n');
    expect(loadConfig(applyEnvFile({ PORT: '' }, readEnvFile(file)))).toEqual({ port: 3000 });
  });

  it('FND-CFG-08, FND-TEST-07: a missing .env leaves the process PORT in effect without an error', () => {
    const dir = newTmpDir();
    const target = applyEnvFile({ PORT: '4321' }, readEnvFile(path.join(dir, '.env')));
    expect(loadConfig(target)).toEqual({ port: 4321 });
  });
});
