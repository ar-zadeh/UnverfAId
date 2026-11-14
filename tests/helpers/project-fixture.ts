import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach } from 'vitest';

// This file lives in <root>/tests/helpers, so the Project root is two levels up.
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP_ROOT = path.join(PROJECT_ROOT, '.tmp');
const FIXTURE_PREFIX = 'fixture-';

/** Project files a spawned process needs. Node and Vite find node_modules by walking up to the real Project root. */
const COPIED_FILES = [
  'package.json',
  'tsconfig.json',
  'tsconfig.client.json',
  'tsconfig.server.json',
  'vite.config.ts',
] as const;
const COPIED_DIRS = ['src'] as const;
/** Restored by `npm run assets:restore`; fixtures leave them out unless asked, like a clean checkout. */
const RESTORED_ASSET_DIRS = ['src/client/public', 'src/client/assets'] as const;

function isInside(candidate: string, directory: string): boolean {
  const relative = path.relative(directory, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
// Plain characters only, so the written line parses the same way in dotenv and in a reader.
const ENV_VALUE_PATTERN = /^[A-Za-z0-9_.:@/+=,-]*$/;

export interface ProjectFixtureOptions {
  /** Synthetic `.env` entries with dummy values. Null or absent writes no `.env`. */
  env?: Record<string, string> | null;
  /**
   * Copies the restored runtime assets (`src/client/public` and `src/client/assets`, about 80 MB) too.
   * Absent or false gives a clean checkout without them, which must still build.
   */
  assets?: boolean;
}

export interface ProjectFixture {
  /** Absolute path of the disposable project copy, always `<root>/.tmp/fixture-<random>`. */
  readonly root: string;
  /** Replaces the fixture `.env` with `entries`, written as LF `KEY=value` lines. */
  writeEnv(entries: Record<string, string>): void;
  /** Deletes the fixture `.env` when it exists. */
  removeEnv(): void;
  /** Deletes the whole fixture. Safe to call more than once. */
  cleanup(): void;
}

/**
 * Throws unless `root` is a direct child of `<Project root>/.tmp/` and is not
 * the Project root. A fixture outside this location could hold the real `.env`.
 */
function assertDisposableRoot(root: string): void {
  const resolved = path.resolve(root);
  if (resolved === PROJECT_ROOT) {
    throw new Error('refusing to use the Project root as a fixture root');
  }
  if (path.dirname(resolved) !== TMP_ROOT || !path.basename(resolved).startsWith(FIXTURE_PREFIX)) {
    throw new Error(`refusing fixture root outside ${TMP_ROOT}: ${resolved}`);
  }
}

function serializeEnv(entries: Record<string, string>): string {
  const lines: string[] = [];
  for (const [key, value] of Object.entries(entries)) {
    if (!ENV_KEY_PATTERN.test(key)) {
      throw new RangeError(`invalid .env key ${JSON.stringify(key)}`);
    }
    if (!ENV_VALUE_PATTERN.test(value)) {
      throw new RangeError(`value for ${key} has characters outside the fixture value set`);
    }
    lines.push(`${key}=${value}`);
  }
  return lines.map((line) => `${line}\n`).join('');
}

/**
 * Creates `.tmp/fixture-<random>/` with copies of the spawned-process inputs
 * (never the Project-root `.env`, and never `node_modules`). Files are copied,
 * not linked. A synthetic `.env` is written only when `options.env` is an object.
 */
export function createProjectFixture(options: ProjectFixtureOptions = {}): ProjectFixture {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const root = path.join(TMP_ROOT, `${FIXTURE_PREFIX}${randomBytes(8).toString('hex')}`);
  assertDisposableRoot(root);
  // mkdirSync without `recursive` fails if the folder exists, so an existing fixture is never reused.
  fs.mkdirSync(root);

  const fixture: ProjectFixture = {
    root,
    writeEnv(entries) {
      fs.writeFileSync(path.join(root, '.env'), serializeEnv(entries), { encoding: 'utf8' });
    },
    removeEnv() {
      assertDisposableRoot(root);
      fs.rmSync(path.join(root, '.env'), { force: true });
    },
    cleanup() {
      assertDisposableRoot(root);
      fs.rmSync(root, { recursive: true, force: true });
    },
  };

  try {
    for (const file of COPIED_FILES) {
      fs.copyFileSync(path.join(PROJECT_ROOT, file), path.join(root, file));
    }
    for (const dir of COPIED_DIRS) {
      fs.cpSync(path.join(PROJECT_ROOT, dir), path.join(root, dir), {
        recursive: true,
        dereference: true,
        errorOnExist: true,
        force: false,
        filter: (source) => options.assets === true || !RESTORED_ASSET_DIRS.some((asset) => isInside(source, path.join(PROJECT_ROOT, asset))),
      });
    }
    if (options.env !== undefined && options.env !== null) {
      fixture.writeEnv(options.env);
    }
  } catch (error: unknown) {
    fixture.cleanup();
    throw error;
  }
  return fixture;
}

/**
 * Registers an `afterEach` hook that deletes every fixture created through the
 * returned factory, including after a failed test. Call once per test file.
 */
export function useProjectFixtures(): (options?: ProjectFixtureOptions) => ProjectFixture {
  const created: ProjectFixture[] = [];

  afterEach(() => {
    for (const fixture of created.splice(0)) {
      fixture.cleanup();
    }
  });

  return (options) => {
    const fixture = createProjectFixture(options);
    created.push(fixture);
    return fixture;
  };
}
