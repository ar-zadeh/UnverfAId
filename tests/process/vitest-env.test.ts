import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import config from '../../vitest.config.js';
import { makeSentinel } from '../helpers/env.js';
import { spawnCommand, type SpawnResult } from '../helpers/process.js';
import { useProjectFixtures, type ProjectFixture } from '../helpers/project-fixture.js';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// `npx` cannot run with shell: false on Windows, so the Vitest JS entry runs under Node directly.
const VITEST_ENTRY = path.join(PROJECT_ROOT, 'node_modules', 'vitest', 'vitest.mjs');
const VITEST_CONFIG_SOURCE = path.join(PROJECT_ROOT, 'vitest.config.ts');
const REPORTER_SOURCE = path.join(PROJECT_ROOT, 'tests', 'helpers', 'require-tests-reporter.ts');

const CHILD_DEADLINE_MS = 60_000;
const TEST_TIMEOUT_MS = 90_000;

const newFixture = useProjectFixtures();

interface DummyFile {
  name: string;
  entries: Record<string, string>;
}

interface DummySet {
  /** Entries for the fixture `.env`. */
  envEntries: Record<string, string>;
  /** Entries for `.env.local`, `.env.test` and `.env.test.local`. */
  files: DummyFile[];
  /** Every synthetic key name, VITE_ and non-VITE. */
  keys: string[];
  /** Every synthetic value. Used only to check that output never prints a value. */
  values: string[];
}

/**
 * Builds one unlisted VITE_ key and one non-VITE key per file. Values come from
 * makeSentinel, so no two runs share them.
 */
function buildDummySet(): DummySet {
  const plan: Array<{ file: string; viteKey: string; plainKey: string }> = [
    { file: '.env', viteKey: 'VITE_SYNTHETIC_ENV_PROBE', plainKey: 'SYNTHETIC_ENV_PLAIN' },
    { file: '.env.local', viteKey: 'VITE_SYNTHETIC_LOCAL_PROBE', plainKey: 'SYNTHETIC_LOCAL_PLAIN' },
    { file: '.env.test', viteKey: 'VITE_SYNTHETIC_TEST_PROBE', plainKey: 'SYNTHETIC_TEST_PLAIN' },
    {
      file: '.env.test.local',
      viteKey: 'VITE_SYNTHETIC_TEST_LOCAL_PROBE',
      plainKey: 'SYNTHETIC_TEST_LOCAL_PLAIN',
    },
  ];

  const keys: string[] = [];
  const values: string[] = [];
  const byFile = new Map<string, Record<string, string>>();
  for (const { file, viteKey, plainKey } of plan) {
    const entries: Record<string, string> = {};
    for (const key of [viteKey, plainKey]) {
      const value = makeSentinel(key);
      entries[key] = value;
      keys.push(key);
      values.push(value);
    }
    byFile.set(file, entries);
  }

  const envEntries = byFile.get('.env') ?? {};
  const files: DummyFile[] = plan
    .filter(({ file }) => file !== '.env')
    .map(({ file }) => ({ name: file, entries: byFile.get(file) ?? {} }));
  return { envEntries, files, keys, values };
}

function serializeEntries(entries: Record<string, string>): string {
  return Object.entries(entries)
    .map(([key, value]) => `${key}=${value}\n`)
    .join('');
}

/** Stages a fixture with the dummy `.env`, `.env.local`, `.env.test` and `.env.test.local` files. */
function stageDummyFiles(dummies: DummySet): ProjectFixture {
  const fixture = newFixture({ env: dummies.envEntries });
  for (const file of dummies.files) {
    fs.writeFileSync(path.join(fixture.root, file.name), serializeEntries(file.entries), 'utf8');
  }
  return fixture;
}

/** The probe lists the synthetic key names that the worker can see. It never prints a value. */
function probeSource(keys: readonly string[]): string {
  return [
    "import { expect, it } from 'vitest';",
    '',
    `const SYNTHETIC_KEYS: readonly string[] = ${JSON.stringify(keys)};`,
    '',
    "it('FND-TEST-05: no synthetic .env key is visible to the test worker', () => {",
    '  const visible = SYNTHETIC_KEYS.filter((key) => key in process.env || key in import.meta.env);',
    "  expect(visible, 'synthetic keys visible to the worker: ' + visible.join(', ')).toEqual([]);",
    '});',
    '',
  ].join('\n');
}

/** A minimal config with no envDir. Only used as the failing control. */
const LITERAL_CONFIG_WITHOUT_ENVDIR = [
  "import { defineConfig } from 'vitest/config';",
  '',
  'export default defineConfig({',
  '  test: {',
  "    include: ['tests/**/*.test.ts'],",
  '  },',
  '});',
  '',
].join('\n');

/** Copies the real config and reporter, then writes the probe into the fixture. */
function stageProbe(fixture: ProjectFixture, keys: readonly string[]): void {
  fs.copyFileSync(VITEST_CONFIG_SOURCE, path.join(fixture.root, 'vitest.config.ts'));
  const helpers = path.join(fixture.root, 'tests', 'helpers');
  fs.mkdirSync(helpers, { recursive: true });
  fs.copyFileSync(REPORTER_SOURCE, path.join(helpers, 'require-tests-reporter.ts'));
  fs.writeFileSync(path.join(fixture.root, 'tests', 'probe.test.ts'), probeSource(keys), 'utf8');
}

function runVitest(fixture: ProjectFixture): Promise<SpawnResult> {
  return spawnCommand(process.execPath, [VITEST_ENTRY, 'run'], {
    cwd: fixture.root,
    timeoutMs: CHILD_DEADLINE_MS,
  });
}

function output(result: SpawnResult): string {
  return `${result.stdout}\n${result.stderr}`.replace(/\x1b\[[0-9;]*m/g, '');
}

describe('FND-TEST-05: vitest.config.ts keeps Project-root .env files out of test workers', () => {
  it('FND-TEST-05: the real vitest config sets envDir to false at the top level', () => {
    expect(config.envDir).toBe(false);
  });

  it(
    'FND-TEST-05: a probe in a fixture with .env, .env.local, .env.test and .env.test.local sees no synthetic key',
    async () => {
      const dummies = buildDummySet();
      const fixture = stageDummyFiles(dummies);
      stageProbe(fixture, dummies.keys);

      const result = await runVitest(fixture);
      const text = output(result);

      expect(result.timedOut).toBe(false);
      expect(result.code, text).toBe(0);
      expect(text).toMatch(/Tests\s+1 passed \(1\)/);
      for (const value of dummies.values) {
        expect(text).not.toContain(value);
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-TEST-05: failing control, a config without envDir lets the probe see the synthetic VITE_ keys',
    async () => {
      const dummies = buildDummySet();
      const fixture = stageDummyFiles(dummies);
      stageProbe(fixture, dummies.keys);
      // Replace the copied config with the literal config that has no envDir.
      fs.writeFileSync(path.join(fixture.root, 'vitest.config.ts'), LITERAL_CONFIG_WITHOUT_ENVDIR, 'utf8');

      const result = await runVitest(fixture);
      const text = output(result);

      expect(result.timedOut).toBe(false);
      expect(result.code).not.toBe(0);
      for (const key of dummies.keys.filter((name) => name.startsWith('VITE_'))) {
        expect(text, `control did not report ${key}; Vitest did not load it`).toContain(key);
      }
      for (const value of dummies.values) {
        expect(text).not.toContain(value);
      }
    },
    TEST_TIMEOUT_MS,
  );
});

describe('FND-TEST-05: explicit and inherited variables reach a spawned child', () => {
  const CHILD_SCRIPT =
    'process.stdout.write(JSON.stringify({' +
    ' explicit: process.env.VITE_EXPLICIT_SYNTHETIC_PROBE ?? null,' +
    ' inherited: process.env.VITE_INHERITED_SYNTHETIC_PROBE ?? null }))';

  it(
    'FND-TEST-05, FND-TEST-08: a child sees an explicitly supplied VITE_ value and not an inherited VITE_ value',
    async () => {
      const explicit = makeSentinel('CHILD_EXPLICIT');
      const inherited = makeSentinel('CHILD_INHERITED');
      vi.stubEnv('VITE_INHERITED_SYNTHETIC_PROBE', inherited);

      const result = await spawnCommand(process.execPath, ['-e', CHILD_SCRIPT], {
        env: { VITE_EXPLICIT_SYNTHETIC_PROBE: explicit },
        timeoutMs: CHILD_DEADLINE_MS,
      });

      expect(result.timedOut).toBe(false);
      expect(result.code, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({ explicit, inherited: null });
    },
    TEST_TIMEOUT_MS,
  );
});
