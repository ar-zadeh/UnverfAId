import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnCommand, type SpawnResult } from '../helpers/process.js';
import { useTmpDir } from '../helpers/tmp.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// `npx` cannot run with shell: false on Windows, so the Vitest JS entry runs under Node directly.
const VITEST_ENTRY = path.join(ROOT, 'node_modules', 'vitest', 'vitest.mjs');
const RUN_TIMEOUT_MS = 90_000;
const LIST_TIMEOUT_MS = 90_000;

// A small, existing test file with stable names (its describe and it titles are fixed).
const SMALL_FILE = 'tests/unit/deadline.test.ts';
const MATCHING_NAME = 'FND-TEST-09: resolves with the value when the promise settles before the deadline';

const DIST = path.join(ROOT, 'dist');
const PROBE_DIR = path.join(DIST, 'probe');
const PROBE_FILE = path.join(PROBE_DIR, 'probe.test.ts');

const PROBE_SOURCE = `import { expect, it } from 'vitest';

it('FND-SCRIPT-08: probe test that exists only for the listing comparison', () => {
  expect(true).toBe(true);
});
`;

const newTmpDir = useTmpDir();

function vitest(args: readonly string[], timeoutMs = RUN_TIMEOUT_MS): Promise<SpawnResult> {
  return spawnCommand(process.execPath, [VITEST_ENTRY, ...args], { timeoutMs });
}

function combined(result: SpawnResult): string {
  // A child vitest colours its report when the parent run did (for example in a container).
  return `${result.stdout}\n${result.stderr}`.replace(/\x1b\[[0-9;]*m/g, '');
}

// Vitest prints file paths with a platform-specific root prefix; keep only the path tail.
function normalizeListedFiles(stdout: string): string[] {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.replace(/\x1b\[[0-9;]*m/g, '').trim())
    .filter((line) => /\.test\.ts$/.test(line));
  const relative = lines.map((line) => {
    const normalized = line.split('\\').join('/');
    const index = normalized.indexOf('tests/');
    const distIndex = normalized.indexOf('dist/');
    if (distIndex !== -1) {
      return normalized.slice(distIndex);
    }
    return index === -1 ? normalized : normalized.slice(index);
  });
  return [...new Set(relative)].sort();
}

describe('FND-SCRIPT-10: vitest run selects by path and name, and fails on zero matches', () => {
  it('FND-SCRIPT-10: a path filter that matches no file exits non-zero and reports no tests', async () => {
    const result = await vitest(['run', 'tests/no-such.test.ts']);

    expect(result.timedOut).toBe(false);
    expect(result.code).not.toBe(0);
    expect(combined(result)).toMatch(/No test(s)? (files )?(found|ran)/);
  }, 120_000);

  it('FND-SCRIPT-10: a name filter that matches no test exits non-zero and reports No tests ran', async () => {
    const unmatched = `unmatched-${randomUUID()}`;
    const result = await vitest(['run', SMALL_FILE, '-t', unmatched]);

    expect(result.timedOut).toBe(false);
    expect(result.code).not.toBe(0);
    expect(combined(result)).toContain('No tests ran');
  }, 120_000);

  it('FND-SCRIPT-09: a directory with zero test files exits non-zero', async () => {
    // .tmp/ is excluded by vitest.config.ts, so this run finds nothing whatever the directory
    // contains. It still shows that an empty scan fails. The config exclusion is documented in NOTES.
    const emptyDir = newTmpDir();
    const result = await vitest(['run', '--dir', emptyDir]);

    expect(result.timedOut).toBe(false);
    expect(result.code).not.toBe(0);
    expect(combined(result)).toMatch(/No test(s)? (files )?(found|ran)/);
  }, 120_000);

  it('FND-SCRIPT-10: a name filter that matches one test on a small fixture exits 0 and runs it', async () => {
    const result = await vitest(['run', SMALL_FILE, '-t', MATCHING_NAME]);

    expect(result.timedOut).toBe(false);
    expect(result.code).toBe(0);
    expect(combined(result)).toMatch(/Tests\s+.*\b[1-9]\d* passed/);
  }, 120_000);
});

describe('FND-SCRIPT-08: the file set does not depend on dist/', () => {
  let distExistedBefore = false;

  beforeAll(() => {
    distExistedBefore = fs.existsSync(DIST);
  });

  afterAll(() => {
    // Remove only the probe. Remove dist/ itself only when this test created it and nothing else is in it.
    fs.rmSync(PROBE_DIR, { recursive: true, force: true });
    if (!distExistedBefore) {
      try {
        fs.rmdirSync(DIST);
      } catch {
        // dist/ holds other content (for example a client build); leave it alone.
      }
    }
  });

  it('FND-SCRIPT-08: vitest list --filesOnly gives the same file set with and without dist/probe', async () => {
    expect(fs.existsSync(PROBE_FILE)).toBe(false);
    const without = await vitest(['list', '--filesOnly'], LIST_TIMEOUT_MS);
    expect(without.code).toBe(0);

    fs.mkdirSync(PROBE_DIR, { recursive: true });
    fs.writeFileSync(PROBE_FILE, PROBE_SOURCE, 'utf8');
    expect(fs.existsSync(PROBE_FILE)).toBe(true);

    const withProbe = await vitest(['list', '--filesOnly'], LIST_TIMEOUT_MS);
    expect(withProbe.code).toBe(0);

    const filesWithout = normalizeListedFiles(without.stdout);
    const filesWith = normalizeListedFiles(withProbe.stdout);

    expect(filesWithout.length).toBeGreaterThan(0);
    expect(filesWith).toEqual(filesWithout);
    expect(filesWith.some((file) => file.startsWith('dist/'))).toBe(false);
  }, 240_000);
});
