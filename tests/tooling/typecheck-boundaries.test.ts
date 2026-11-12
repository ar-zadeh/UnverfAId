
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { spawnCommand, type SpawnResult } from '../helpers/process.js';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP_ROOT = path.join(PROJECT_ROOT, '.tmp');
const TSC_ENTRY = path.join(PROJECT_ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
const TESTS_DIR = path.join(PROJECT_ROOT, 'tests');
const SRC_SERVER_DIR = path.join(PROJECT_ROOT, 'src', 'server');
const SRC_CLIENT_DIR = path.join(PROJECT_ROOT, 'src', 'client');

const CONFIG_FILES = {
  shared: 'tsconfig.json',
  client: 'tsconfig.client.json',
  server: 'tsconfig.server.json',
} as const;
type ConfigName = keyof typeof CONFIG_FILES;

/** Fixture directory that holds shared-side files, relative to a fixture root. */
const SHARED_DIR = 'src/shared';
const SHARED_MAIN = `${SHARED_DIR}/main.ts`;

/** Strict-family options that must never be set to false (FND-TS-05). */
const STRICT_FAMILY = [
  'noImplicitAny',
  'strictNullChecks',
  'strictFunctionTypes',
  'strictBindCallApply',
  'strictPropertyInitialization',
  'noImplicitThis',
  'alwaysStrict',
  'useUnknownInCatchVariables',
  'strictBuiltinIteratorReturn',
] as const;

/**
 * Expected boundaries per real config, checked against `--showConfig`.
 * `dom` and `node` are only checked when set. `dom: true` requires a DOM lib,
 * `dom: false` forbids one; `node` works the same way for `types`.
 */
interface BoundarySpec {
  requiredInclude: readonly string[];
  forbiddenInclude: readonly string[];
  moduleResolution?: string;
  dom?: boolean;
  node?: boolean;
}

const BOUNDARY_SPECS: Record<ConfigName, BoundarySpec> = {
  client: {
    requiredInclude: ['src/client', 'src/shared'],
    forbiddenInclude: ['src/server', 'tests'],
    moduleResolution: 'bundler',
    dom: true,
    node: false,
  },
  server: {
    requiredInclude: ['src/server', 'src/shared'],
    forbiddenInclude: ['src/client', 'tests'],
    moduleResolution: 'nodenext',
    dom: false,
    node: true,
  },
  shared: {
    requiredInclude: ['src/shared', 'tests', 'vite.config.ts', 'vitest.config.ts'],
    forbiddenInclude: ['src/client', 'src/server'],
  },
};

const TSC_TIMEOUT_MS = 60_000;
const TEST_TIMEOUT_MS = 120_000;
const ANSI_PATTERN = /\u001b\[[0-9;]*m/g;

const createdDirs = new Set<string>();

afterAll(() => {
  for (const dir of createdDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  createdDirs.clear();
});

/**
 * Writes `files` into a new `.tmp/tsb-<id>/` directory with a temp tsconfig.json
 * that extends the real config for `config`. `include` is cleared so that only
 * the fixture files are compiled.
 */
function writeFixture(
  config: ConfigName,
  files: Record<string, string>,
  compilerOptions: Record<string, unknown> = {},
): string {
  const dir = path.join(TMP_ROOT, `tsb-${randomUUID().slice(0, 8)}`);
  fs.mkdirSync(dir, { recursive: true });
  createdDirs.add(dir);

  for (const [name, text] of Object.entries(files)) {
    const target = path.join(dir, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }

  const extendsPath = path
    .relative(dir, path.join(PROJECT_ROOT, CONFIG_FILES[config]))
    .split(path.sep)
    .join('/');
  const tsconfig = {
    extends: extendsPath,
    compilerOptions,
    include: [],
    files: Object.keys(files),
  };
  fs.writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify(tsconfig, null, 2));
  return dir;
}

function typecheck(dir: string): Promise<SpawnResult> {
  return spawnCommand(
    process.execPath,
    [TSC_ENTRY, '-p', path.join(dir, 'tsconfig.json'), '--noEmit', '--pretty', 'false'],
    { timeoutMs: TSC_TIMEOUT_MS },
  );
}

/** Combined stdout and stderr with colour codes removed and forward slashes. */
function plainOutput(result: SpawnResult): string {
  return (result.stdout + result.stderr).replace(ANSI_PATTERN, '').replace(/\\/g, '/');
}

function diagnosticLines(output: string): string[] {
  return output.split(/\r?\n/).filter((line) => /error TS\d+:/.test(line));
}

/** True when a diagnostic names `<dirName>/<fileName>` and contains `fragment`. */
function hasDiagnostic(output: string, dirName: string, fileName: string, fragment: string): boolean {
  return diagnosticLines(output).some(
    (line) => line.includes(`${dirName}/${fileName}(`) && line.includes(fragment),
  );
}

/** Asserts that the fixture fails and that a diagnostic names the file and fragment. */
async function expectTypeError(
  config: ConfigName,
  files: Record<string, string>,
  fileName: string,
  fragment: string,
): Promise<void> {
  const dir = writeFixture(config, files);
  const result = await typecheck(dir);
  const output = plainOutput(result);

  expect(result.timedOut, output).toBe(false);
  expect(result.code, output).not.toBe(0);
  expect(hasDiagnostic(output, path.basename(dir), fileName, fragment), output).toBe(true);
}

/** Asserts that the fixture type-checks with exit 0 and no diagnostics. */
async function expectClean(config: ConfigName, files: Record<string, string>): Promise<void> {
  const dir = writeFixture(config, files);
  const result = await typecheck(dir);
  const output = plainOutput(result);

  expect(result.timedOut, output).toBe(false);
  expect(result.code, output).toBe(0);
  expect(diagnosticLines(output), output).toEqual([]);
}

/** `main.ts` imports `specifier` from `helper.ts`, both inside `dir` (fixture root when empty). */
function relativeImportFixture(specifier: string, dir = ''): Record<string, string> {
  return {
    [path.posix.join(dir, 'main.ts')]: `import { value } from '${specifier}';\nexport const out: number = value;\n`,
    [path.posix.join(dir, 'helper.ts')]: 'export const value: number = 1;\n',
  };
}

function globalFixture(expression: string, dir = ''): Record<string, string> {
  return { [path.posix.join(dir, 'main.ts')]: `export const seen: unknown = ${expression};\n` };
}

function staticFixture(dir = ''): Record<string, string> {
  return { [path.posix.join(dir, 'main.ts')]: "export const label: string = 'static';\n" };
}

/** `tsc --showConfig` output reduced to the fields the boundary checks read. */
interface ShowConfig {
  compilerOptions: Record<string, unknown>;
  include: string[];
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : [];
}

async function showConfig(configPath: string): Promise<ShowConfig> {
  const result = await spawnCommand(process.execPath, [TSC_ENTRY, '-p', configPath, '--showConfig'], {
    timeoutMs: TSC_TIMEOUT_MS,
  });
  expect(result.code, plainOutput(result)).toBe(0);
  const parsed = JSON.parse(result.stdout) as { compilerOptions?: Record<string, unknown>; include?: unknown };
  return {
    compilerOptions: parsed.compilerOptions ?? {},
    include: stringList(parsed.include),
  };
}

const realShowConfigs = new Map<ConfigName, Promise<ShowConfig>>();

/** Shows each real config once per test file run; the tests that need it share the result. */
function realShowConfig(name: ConfigName): Promise<ShowConfig> {
  let pending = realShowConfigs.get(name);
  if (pending === undefined) {
    pending = showConfig(path.join(PROJECT_ROOT, CONFIG_FILES[name]));
    realShowConfigs.set(name, pending);
  }
  return pending;
}

function strictFamilySetToFalse(options: Record<string, unknown>): string[] {
  return STRICT_FAMILY.filter((name) => options[name] === false);
}

/**
 * Reduces an include entry to a directory-style path: forward slashes, no leading `./`,
 * and no trailing glob suffix (`/**` or `/**` followed by `/*`) or trailing slash.
 */
function normalizeInclude(entry: string): string {
  let normalized = entry.replace(/\\/g, '/').replace(/^\.\//, '');
  normalized = normalized.replace(/\/\*\*(\/\*)?$/, '').replace(/\/+$/, '');
  return normalized === '.' ? '' : normalized;
}

/** True when `entry` is `dir`, an ancestor of `dir`, or a path inside `dir`. */
function coversDir(entry: string, dir: string): boolean {
  if (entry === '') {
    return true;
  }
  return entry === dir || dir.startsWith(`${entry}/`) || entry.startsWith(`${dir}/`);
}

function isDomLib(entry: string): boolean {
  return /^(lib\.)?dom(\.|$)/i.test(entry);
}

function isNodeTypes(entry: string): boolean {
  return /^(@types\/)?node(\/|$)/i.test(entry);
}

/**
 * Returns one message per boundary the config breaks. An empty array means the
 * `--showConfig` values match the spec for `name`.
 */
function checkBoundaries(name: ConfigName, config: ShowConfig): string[] {
  const spec = BOUNDARY_SPECS[name];
  const include = config.include.map(normalizeInclude);
  const problems: string[] = [];

  for (const dir of spec.requiredInclude) {
    if (!include.includes(dir)) {
      problems.push(`${name}: include does not list ${dir}`);
    }
  }
  for (const dir of spec.forbiddenInclude) {
    const hit = include.find((entry) => coversDir(entry, dir));
    if (hit !== undefined) {
      problems.push(`${name}: include entry "${hit}" reaches ${dir}`);
    }
  }

  const options = config.compilerOptions;
  if (spec.moduleResolution !== undefined) {
    const actual = String(options['moduleResolution'] ?? '').toLowerCase();
    if (actual !== spec.moduleResolution) {
      problems.push(`${name}: moduleResolution is "${actual}", expected ${spec.moduleResolution}`);
    }
  }
  if (spec.dom !== undefined) {
    const hasDom = stringList(options['lib']).some(isDomLib);
    if (hasDom !== spec.dom) {
      problems.push(`${name}: lib ${spec.dom ? 'must' : 'must not'} include DOM`);
    }
  }
  if (spec.node !== undefined) {
    const hasNode = stringList(options['types']).some(isNodeTypes);
    if (hasNode !== spec.node) {
      problems.push(`${name}: types ${spec.node ? 'must' : 'must not'} include node`);
    }
  }
  return problems;
}

function samePath(a: string, b: string): boolean {
  const normalize = (p: string): string =>
    process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p);
  return normalize(a) === normalize(b);
}

function isUnder(file: string, dir: string): boolean {
  const rel = path.relative(dir, file);
  return rel !== '' && rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel);
}

async function listedFiles(config: ConfigName): Promise<string[]> {
  const result = await spawnCommand(
    process.execPath,
    [TSC_ENTRY, '-p', CONFIG_FILES[config], '--noEmit', '--listFiles', '--pretty', 'false'],
    { timeoutMs: TSC_TIMEOUT_MS },
  );
  return plainOutput(result)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /\.[cm]?tsx?$/.test(line))
    .map((line) => path.resolve(PROJECT_ROOT, line));
}

describe('TypeScript boundaries (FND-TS-04, FND-TS-06, FND-TS-07)', () => {
  it(
    'FND-TS-04, FND-TS-02: an extensionless relative import in a server fixture fails and names the file',
    async () => {
      await expectTypeError('server', relativeImportFixture('./helper'), 'main.ts', 'explicit file extensions');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-TS-04, FND-TS-02: the same server fixture with a .js import passes',
    async () => {
      await expectClean('server', relativeImportFixture('./helper.js'));
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-TS-06, FND-TS-02: a document reference in a server fixture fails and names the file',
    async () => {
      await expectTypeError('server', globalFixture('document'), 'main.ts', "'document'");
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-TS-06, FND-TS-02: a server fixture without DOM globals passes',
    async () => {
      await expectClean('server', staticFixture());
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-TS-07, FND-TS-01: a process reference in a client fixture fails and names the file',
    async () => {
      await expectTypeError('client', globalFixture('process.env'), 'main.ts', "'process'");
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-TS-07, FND-TS-01: a client fixture without Node globals passes',
    async () => {
      await expectClean('client', staticFixture());
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-TS-07, FND-TS-01: a Buffer reference in a client fixture fails and names the file',
    async () => {
      await expectTypeError('client', globalFixture("Buffer.from('a')"), 'main.ts', "'Buffer'");
    },
    TEST_TIMEOUT_MS,
  );
});

describe('shared fixtures under both real configs (FND-REPO-02, FND-TS-04, FND-TS-06, FND-TS-07)', () => {
  // Each shared fixture lives at src/shared/ in a temp project. src/shared is in both the
  // client and server include lists (see the showConfig tests below), so each fixture is
  // checked under both configs and the outcome depends on the combination.

  it(
    'FND-REPO-02, FND-TS-04: an extensionless import in src/shared fails under the server config and names the file',
    async () => {
      await expectTypeError('server', relativeImportFixture('./helper', SHARED_DIR), SHARED_MAIN, 'explicit file extensions');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-REPO-02, FND-TS-04, FND-TS-09: the same extensionless import in src/shared passes under the client (bundler) config',
    async () => {
      await expectClean('client', relativeImportFixture('./helper', SHARED_DIR));
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-REPO-02, FND-TS-04: the .js import in src/shared passes under both the server and client configs',
    async () => {
      await expectClean('server', relativeImportFixture('./helper.js', SHARED_DIR));
      await expectClean('client', relativeImportFixture('./helper.js', SHARED_DIR));
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-REPO-02, FND-TS-06: window and document in src/shared fail under the server config (no DOM lib) and name the file',
    async () => {
      await expectTypeError('server', globalFixture('window', SHARED_DIR), SHARED_MAIN, "'window'");
      await expectTypeError('server', globalFixture('document', SHARED_DIR), SHARED_MAIN, "'document'");
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-REPO-02, FND-TS-06: window and document in src/shared pass under the client config (DOM lib)',
    async () => {
      await expectClean('client', globalFixture('window', SHARED_DIR));
      await expectClean('client', globalFixture('document', SHARED_DIR));
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-REPO-02, FND-TS-07: process and Buffer in src/shared fail under the client config (no Node types) and name the file',
    async () => {
      await expectTypeError('client', globalFixture('process.env', SHARED_DIR), SHARED_MAIN, "'process'");
      await expectTypeError('client', globalFixture("Buffer.from('a')", SHARED_DIR), SHARED_MAIN, "'Buffer'");
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-REPO-02, FND-TS-07: process and Buffer in src/shared pass under the server config (Node types)',
    async () => {
      await expectClean('server', globalFixture('process.env', SHARED_DIR));
      await expectClean('server', globalFixture("Buffer.from('a')", SHARED_DIR));
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-REPO-02, FND-TS-04, FND-TS-06, FND-TS-07: a neutral src/shared fixture passes under both the server and client configs',
    async () => {
      await expectClean('server', staticFixture(SHARED_DIR));
      await expectClean('client', staticFixture(SHARED_DIR));
    },
    TEST_TIMEOUT_MS,
  );
});

describe('client-to-client imports (FND-TS-09, FND-SHELL-04)', () => {
  it(
    'FND-TS-09, FND-SHELL-04: an extensionless client-to-client import passes under the client config',
    async () => {
      await expectClean('client', relativeImportFixture('./helper'));
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-TS-09, FND-TS-04: the same extensionless import fails under the server config, so the client pass is not vacuous',
    async () => {
      await expectTypeError('server', relativeImportFixture('./helper'), 'main.ts', 'explicit file extensions');
    },
    TEST_TIMEOUT_MS,
  );
});

describe('strict mode in every configuration (FND-TS-05)', () => {
  it(
    'FND-TS-05: showConfig reports strict true and no strict-family option set to false for shared, client, and server',
    async () => {
      const names = Object.keys(CONFIG_FILES) as ConfigName[];
      const summaries = await Promise.all(
        names.map(async (name) => {
          const { compilerOptions } = await realShowConfig(name);
          return { name, strict: compilerOptions['strict'], disabled: strictFamilySetToFalse(compilerOptions) };
        }),
      );

      expect(summaries).toEqual(names.map((name) => ({ name, strict: true, disabled: [] })));
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-TS-05: showConfig reports strict false and noImplicitAny false when a temp config sets them',
    async () => {
      const strictOff = writeFixture('client', staticFixture(), { strict: false });
      const flagOff = writeFixture('server', staticFixture(), { noImplicitAny: false });

      const strictOptions = (await showConfig(path.join(strictOff, 'tsconfig.json'))).compilerOptions;
      const flagOptions = (await showConfig(path.join(flagOff, 'tsconfig.json'))).compilerOptions;

      expect(strictOptions['strict']).toBe(false);
      expect(strictFamilySetToFalse(flagOptions)).toEqual(['noImplicitAny']);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('include, lib, module, and types boundaries from showConfig (FND-TS-01, FND-TS-02, FND-TS-03, FND-REPO-02, FND-SEC-06)', () => {
  it(
    'FND-TS-01, FND-TS-02, FND-TS-03, FND-SEC-06: each real config matches its include, lib, moduleResolution, and types boundary',
    async () => {
      const names = Object.keys(CONFIG_FILES) as ConfigName[];
      const problems: Record<string, string[]> = {};
      for (const name of names) {
        problems[name] = checkBoundaries(name, await realShowConfig(name));
      }

      expect(problems).toEqual({ shared: [], client: [], server: [] });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-REPO-02, FND-TS-01, FND-TS-02: src/shared is in the include list of both the client and server configs',
    async () => {
      const client = (await realShowConfig('client')).include.map(normalizeInclude);
      const server = (await realShowConfig('server')).include.map(normalizeInclude);

      expect(client).toContain('src/shared');
      expect(server).toContain('src/shared');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-TS-01, FND-TS-02: the checker reports a client config whose include also lists src/server',
    async () => {
      const real = await realShowConfig('client');
      const modified: ShowConfig = { ...real, include: [...real.include, 'src/server'] };

      const problems = checkBoundaries('client', modified);

      expect(problems).toEqual([expect.stringContaining('src/server')]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-TS-02, FND-TS-06: the checker reports a server config whose lib adds DOM',
    async () => {
      const real = await realShowConfig('server');
      const modified: ShowConfig = {
        ...real,
        compilerOptions: { ...real.compilerOptions, lib: [...stringList(real.compilerOptions['lib']), 'DOM'] },
      };

      const problems = checkBoundaries('server', modified);

      expect(problems).toEqual([expect.stringContaining('DOM')]);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('include boundaries from listFiles (FND-TS-01, FND-TS-02, FND-TS-03, FND-SEC-06, FND-REPO-02)', () => {
  it(
    'FND-SEC-06, FND-TS-01, FND-TS-02: client and server configs list no file under tests/, and the client config lists nothing under src/server/',
    async () => {
      const client = await listedFiles('client');
      const server = await listedFiles('server');

      expect(client.some((file) => samePath(file, path.join(SRC_CLIENT_DIR, 'shell.ts')))).toBe(true);
      expect(server.some((file) => samePath(file, path.join(SRC_SERVER_DIR, 'app.ts')))).toBe(true);

      expect(client.filter((file) => isUnder(file, TESTS_DIR))).toEqual([]);
      expect(server.filter((file) => isUnder(file, TESTS_DIR))).toEqual([]);
      expect(client.filter((file) => isUnder(file, SRC_SERVER_DIR))).toEqual([]);
      expect(server.filter((file) => isUnder(file, SRC_CLIENT_DIR))).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-TS-03, FND-SEC-06: the shared config does list files under tests/, so the empty client and server lists are not vacuous',
    async () => {
      const shared = await listedFiles('shared');

      expect(shared.filter((file) => isUnder(file, TESTS_DIR)).length).toBeGreaterThan(0);
    },
    TEST_TIMEOUT_MS,
  );
});
