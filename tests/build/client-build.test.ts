import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { SECRET_VARIABLE_NAMES, makeSentinel } from '../helpers/env.js';
import { spawnCommand, type SpawnResult } from '../helpers/process.js';
import { useProjectFixtures, type ProjectFixture } from '../helpers/project-fixture.js';
import { useTmpDir } from '../helpers/tmp.js';

// This file lives in <root>/tests/build, so the Project root is two levels up.
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const VITE_BIN = path.join(PROJECT_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
const BUILD_DIR = path.join(PROJECT_ROOT, 'build');
const DIST_CLIENT_DIR = path.join(PROJECT_ROOT, 'dist', 'client');

const TEST_TIMEOUT_MS = 120_000;
const BUILD_TIMEOUT_MS = 90_000;
const UNLISTED_NAME = 'AAH_UNLISTED_SECRET';
const CONTRAST_NAME = 'VITE_CLERK_PUBLISHABLE_KEY';

/** Helper function names from tests/helpers/ that must never reach the client bundle (FND-SEC-06). */
const TEST_HELPER_NAMES = ['makeSentinel', 'cleanChildEnv', 'useTmpDir', 'useProjectFixtures'];

/** Name fragments that must not appear in any output file name (FND-SHELL-05, FND-ASSET-05). */
const FORBIDDEN_NAME_FRAGMENTS = [
  'mark',
  'menu-room',
  'table',
  '.svg',
  '.png',
  '.jpg',
  '.glb',
  '.mp3',
  '.wav',
  'voice-credits',
  'license',
];

const makeTmp = useTmpDir();
const newFixture = useProjectFixtures();

function describeResult(result: SpawnResult): string {
  return `exit ${String(result.code)}, signal ${String(result.signal)}, timedOut ${String(result.timedOut)}\nstderr:\n${result.stderr}\nstdout:\n${result.stdout}`;
}

/**
 * Runs `vite build` from the fixture root with an absolute out dir. The CLI flag
 * replaces the config outDir, so emptyOutDir is explicit.
 */
function runBuild(
  fixture: ProjectFixture,
  outDir: string,
  env: Record<string, string> = {},
): Promise<SpawnResult> {
  return spawnCommand(
    process.execPath,
    [VITE_BIN, 'build', '--outDir', outDir, '--emptyOutDir'],
    { cwd: fixture.root, env, timeoutMs: BUILD_TIMEOUT_MS },
  );
}

/** Lists every file under root as a relative path with forward slashes. */
function listFiles(root: string): string[] {
  if (!fs.existsSync(root)) {
    return [];
  }
  return fs
    .readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/'))
    .sort();
}

/** Returns name -> kind:size:mtime for every entry under root. Empty when root is missing. */
function snapshotTree(root: string): Map<string, string> {
  const snapshot = new Map<string, string>();
  if (!fs.existsSync(root)) {
    return snapshot;
  }
  for (const rel of fs.readdirSync(root, { recursive: true }) as string[]) {
    const stat = fs.statSync(path.join(root, rel));
    snapshot.set(rel, `${stat.isDirectory() ? 'd' : 'f'}:${stat.size}:${stat.mtimeMs}`);
  }
  return snapshot;
}

interface SentinelHit {
  file: string;
  sentinel: string;
}

/** Searches every file under root for each sentinel, case-sensitively, as UTF-8 and as latin1 text. */
function findSentinelHits(root: string, sentinels: readonly string[]): SentinelHit[] {
  const hits: SentinelHit[] = [];
  for (const file of listFiles(root)) {
    const bytes = fs.readFileSync(path.join(root, file));
    const utf8 = bytes.toString('utf8');
    const latin1 = bytes.toString('latin1');
    for (const sentinel of sentinels) {
      if (utf8.includes(sentinel) || latin1.includes(sentinel)) {
        hits.push({ file, sentinel });
      }
    }
  }
  return hits;
}

describe('client build (FND-ENV-04..06, FND-SCRIPT-05, FND-SHELL-05, FND-ASSET-05, FND-SEC-06)', () => {
  let buildBefore: Map<string, string>;
  let distBefore: Map<string, string>;
  let distExistedBefore: boolean;

  beforeAll(() => {
    buildBefore = snapshotTree(BUILD_DIR);
    distExistedBefore = fs.existsSync(DIST_CLIENT_DIR);
    distBefore = snapshotTree(DIST_CLIENT_DIR);
  });

  it(
    'FND-ENV-04, FND-ENV-05: a build with every Secret_Variable and an unlisted non-VITE variable set to sentinels writes none of them',
    async () => {
      const fixture = newFixture();
      const outDir = path.join(makeTmp(), 'out');
      const env: Record<string, string> = {};
      for (const name of SECRET_VARIABLE_NAMES) {
        env[name] = makeSentinel(name);
      }
      env[UNLISTED_NAME] = makeSentinel('UNLISTED');
      const sentinels = Object.values(env);

      const result = await runBuild(fixture, outDir, env);
      expect(result.timedOut, describeResult(result)).toBe(false);
      expect(result.code, describeResult(result)).toBe(0);

      // The sentinels were handed to the child process: a child reads one back unchanged.
      const probe = await spawnCommand(
        process.execPath,
        ['-e', 'process.stdout.write(process.env.CLERK_SECRET_KEY ?? "")'],
        { env: { CLERK_SECRET_KEY: env.CLERK_SECRET_KEY ?? '' } },
      );
      expect(probe.stdout).toBe(env.CLERK_SECRET_KEY);

      // The search must see the built files, and must find a sentinel when one is present.
      expect(listFiles(outDir).length).toBeGreaterThan(0);
      const probeDir = makeTmp();
      const planted = sentinels[0] ?? '';
      fs.writeFileSync(path.join(probeDir, 'probe.txt'), `prefix ${planted} suffix`);
      expect(findSentinelHits(probeDir, [planted])).toEqual([{ file: 'probe.txt', sentinel: planted }]);

      expect(findSentinelHits(outDir, sentinels)).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-ENV-04, FND-ENV-05: a build whose synthetic fixture .env holds every Secret_Variable, an unlisted variable, and VITE_CLERK_PUBLISHABLE_KEY writes only the public publishable key',
    async () => {
      const sentinels: Record<string, string> = {};
      for (const name of SECRET_VARIABLE_NAMES) {
        sentinels[name] = makeSentinel(name);
      }
      sentinels[UNLISTED_NAME] = makeSentinel('UNLISTED');
      const publishable = makeSentinel('CLERK_PUBLISHABLE');
      const values = Object.values(sentinels);
      const fixture = newFixture({ env: { ...sentinels, [CONTRAST_NAME]: publishable } });
      const outDir = path.join(makeTmp(), 'out');

      // The process environment holds none of these names. The values come only from the fixture .env.
      const result = await runBuild(fixture, outDir, {});
      expect(result.timedOut, describeResult(result)).toBe(false);
      expect(result.code, describeResult(result)).toBe(0);
      expect(listFiles(outDir).length).toBeGreaterThan(0);

      // The search must find a planted sentinel, so a miss below is meaningful.
      const probeDir = makeTmp();
      const planted = values[0] ?? '';
      fs.writeFileSync(path.join(probeDir, 'probe.txt'), `prefix ${planted} suffix`);
      expect(findSentinelHits(probeDir, [planted])).toEqual([{ file: 'probe.txt', sentinel: planted }]);

      expect(findSentinelHits(outDir, values)).toEqual([]);
      // 04-client-hud: the browser sign-in reads the public publishable key (build/09 environment contract).
      expect(findSentinelHits(outDir, [publishable]).length).toBeGreaterThan(0);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-ENV-04: a build with the VITE-prefixed publishable key set embeds that public key and no secret',
    async () => {
      const fixture = newFixture();
      const outDir = path.join(makeTmp(), 'out');
      const sentinel = makeSentinel('CLERK_PUBLISHABLE');
      const secret = makeSentinel('CLERK_SECRET_KEY');

      const result = await runBuild(fixture, outDir, { [CONTRAST_NAME]: sentinel, CLERK_SECRET_KEY: secret });
      expect(result.timedOut, describeResult(result)).toBe(false);
      expect(result.code, describeResult(result)).toBe(0);
      expect(listFiles(outDir).length).toBeGreaterThan(0);

      expect(findSentinelHits(outDir, [sentinel]).length).toBeGreaterThan(0);
      expect(findSentinelHits(outDir, [secret])).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-ENV-06, FND-SCRIPT-05: a build with no Env_Template variable exits 0, writes index.html, and removes stale files',
    async () => {
      const fixture = newFixture();
      const outDir = path.join(makeTmp(), 'out');
      fs.mkdirSync(path.join(outDir, 'assets'), { recursive: true });
      fs.writeFileSync(path.join(outDir, 'stale-from-previous-build.txt'), 'stale');
      fs.writeFileSync(path.join(outDir, 'assets', 'old.js'), 'stale();');

      const result = await runBuild(fixture, outDir);
      expect(result.timedOut, describeResult(result)).toBe(false);
      expect(result.code, describeResult(result)).toBe(0);

      expect(fs.existsSync(path.join(outDir, 'index.html'))).toBe(true);
      expect(fs.existsSync(path.join(outDir, 'stale-from-previous-build.txt'))).toBe(false);
      expect(fs.existsSync(path.join(outDir, 'assets', 'old.js'))).toBe(false);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-SHELL-05, FND-ASSET-05, FND-SEC-06: the output holds only index.html, one CSS file and the main.ts JavaScript graph',
    async () => {
      const fixture = newFixture();
      const outDir = path.join(makeTmp(), 'out');
      const result = await runBuild(fixture, outDir);
      expect(result.timedOut, describeResult(result)).toBe(false);
      expect(result.code, describeResult(result)).toBe(0);

      const files = listFiles(outDir);
      const topLevel = files.filter((file) => !file.includes('/'));
      expect(topLevel).toEqual(['index.html']);

      const nested = files.filter((file) => file.includes('/'));
      for (const file of nested) {
        expect(file.startsWith('assets/'), file).toBe(true);
        expect(file.endsWith('.js') || file.endsWith('.css'), file).toBe(true);
      }
      expect(files.filter((file) => file.endsWith('.map'))).toEqual([]);

      const jsFiles = files.filter((file) => file.endsWith('.js'));
      const cssFiles = files.filter((file) => file.endsWith('.css'));
      expect(jsFiles.length).toBeGreaterThan(0);
      expect(cssFiles).toHaveLength(1);

      for (const file of files) {
        const lower = file.toLowerCase();
        for (const fragment of FORBIDDEN_NAME_FRAGMENTS) {
          expect(lower.includes(fragment), `${file} contains ${fragment}`).toBe(false);
        }
      }

      // Every URL that index.html references resolves to an output file, and the referenced
      // scripts and styles are exactly the emitted .js and .css files.
      const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
      expect(html).toContain('<div id="app">');
      const references = [...html.matchAll(/\b(?:src|href)\s*=\s*(["'])(.*?)\1/g)].map(
        (match) => match[2] ?? '',
      );
      const resolved = references.map((ref) => {
        expect(/^[a-z]+:/i.test(ref) || ref.startsWith('//'), `external reference ${ref}`).toBe(false);
        const clean = ref.split(/[?#]/)[0] ?? '';
        const relative = clean.replace(/^\.?\//, '');
        expect(files, `unresolved reference ${ref}`).toContain(relative);
        return relative;
      });
      const referencedAssets = resolved
        .filter((file) => file.endsWith('.js') || file.endsWith('.css'))
        .sort();
      expect(referencedAssets).toEqual([...jsFiles, ...cssFiles].sort());

      // The bundle is the main.ts graph (contrast: the heading text is present), and it carries no test code.
      const jsText = jsFiles.map((file) => fs.readFileSync(path.join(outDir, file), 'utf8')).join('\n');
      expect(jsText).toContain('AI Against Humanity');
      expect(jsText.includes('tests/'), 'JS contains tests/').toBe(false);
      expect(jsText.includes('tests\\'), 'JS contains tests\\').toBe(false);
      for (const helperName of TEST_HELPER_NAMES) {
        expect(jsText.includes(helperName), `JS contains ${helperName}`).toBe(false);
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-SCRIPT-05: the guard for this file leaves build/ and dist/client unchanged',
    () => {
      expect(snapshotTree(BUILD_DIR)).toEqual(buildBefore);
      expect(fs.existsSync(DIST_CLIENT_DIR)).toBe(distExistedBefore);
      expect(snapshotTree(DIST_CLIENT_DIR)).toEqual(distBefore);
    },
  );
});
