import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { cleanChildEnv } from '../helpers/env.js';
import { useTmpDir } from '../helpers/tmp.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TMP_ROOT = path.join(ROOT, '.tmp');
const GIT_TIMEOUT_MS = 20_000;

// Repository-selection variables must not redirect git away from the directory under test.
const GIT_OWNED_VARIABLES = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_NAMESPACE'];

// Stops git discovery at .tmp/ so a temp repository never resolves to the outer repository.
const CEILING_ENV = { GIT_CEILING_DIRECTORIES: TMP_ROOT };

const newTmpDir = useTmpDir();

interface GitRun {
  code: number | null;
  stdout: string;
  stderr: string;
}

interface GitOptions {
  cwd?: string;
  input?: string;
  env?: Record<string, string>;
}

/**
 * Runs git with `shell: false` and a clean environment. Stdin is piped so that
 * `check-ignore --stdin` can receive NUL-separated paths.
 */
function runGit(args: readonly string[], options: GitOptions = {}): Promise<GitRun> {
  const env = cleanChildEnv(options.env);
  for (const name of GIT_OWNED_VARIABLES) {
    delete env[name];
  }

  return new Promise<GitRun>((resolve, reject) => {
    const child = spawn('git', [...args], {
      cwd: options.cwd ?? ROOT,
      env,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const timer = setTimeout(() => child.kill(), GIT_TIMEOUT_MS);

    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    // git may exit before reading stdin; the exit code reports that failure.
    child.stdin.on('error', () => undefined);
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        code,
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
      });
    });
    child.stdin.end(options.input ?? '');
  });
}

function splitNul(text: string): string[] {
  return text.split('\0').filter((part) => part.length > 0);
}

function toGitPath(filePath: string): string {
  return filePath.split(path.sep).join('/');
}

interface IgnoreOptions {
  cwd?: string;
  env?: Record<string, string>;
  /** Passed as `-c core.excludesFile=<path>` so only that file supplies patterns. */
  excludesFile?: string;
}

/**
 * Returns the subset of `paths` that `git check-ignore --no-index --stdin`
 * reports as ignored. Exit code 1 means no path matched and is not an error.
 */
async function ignoredPaths(paths: readonly string[], options: IgnoreOptions = {}): Promise<Set<string>> {
  const configArgs = options.excludesFile === undefined
    ? []
    : ['-c', `core.excludesFile=${toGitPath(options.excludesFile)}`];
  const run = await runGit([...configArgs, 'check-ignore', '--no-index', '--stdin', '-z'], {
    cwd: options.cwd,
    env: options.env,
    input: paths.map((entry) => `${entry}\0`).join(''),
  });
  if (run.code !== 0 && run.code !== 1) {
    throw new Error(`git check-ignore exited ${run.code}: ${run.stderr}`);
  }
  return new Set(splitNul(run.stdout));
}

/** Paths from `paths` that are not in `ignored`. */
function notIgnored(ignored: ReadonlySet<string>, paths: readonly string[]): string[] {
  return paths.filter((entry) => !ignored.has(entry));
}

async function createEmptyRepo(): Promise<string> {
  const dir = newTmpDir();
  const init = await runGit(['init', '--quiet'], { cwd: dir, env: CEILING_ENV });
  expect(init.code).toBe(0);
  return dir;
}

// FND-IGNORE-01 examples. Each one must be ignored outside build/.
const IGNORED_OUTSIDE_BUILD = [
  '.env',
  '.env.local',
  'apps/web/.env.local',
  '.env.production',
  'game-access.config.json',
  'server/game-access.config.json',
  'node_modules/left-pad/index.js',
  'packages/a/node_modules/x/index.js',
  'dist/client/index.html',
  'coverage/lcov.info',
  'recordings/session-1.webm',
  'trailer/cut.mp4',
  'assets/tmp/scene.blend',
  'assets/tmp/scene.blend1',
  'keys/server.pem',
  'keys/server.key',
  'keys/cert.p12',
  'keys/cert.pfx',
  '.tmp/cache/output.txt',
  'src/client/public/models/hero.glb',
  'src/client/public/textures/wall.png',
  'src/client/public/voice-credits.txt',
  'src/client/assets/sounds/ding.ogg',
];

// Contrast paths. None may be ignored. The build/ decoys look ignorable but
// the `!/build/**` rule re-includes them.
const NOT_IGNORED_CONTRAST = [
  '.env.example',
  'sub/.env.example',
  'package-lock.json',
  'src/client/main.ts',
  'src/client/public/other.txt',
  'x/src/client/assets/a.png',
  'src/client/assetsx/a.png',
  'build',
  'x/build',
  'build/node_modules/decoy.txt',
  'build/.env',
  'build/assets/pipeline/dist/decoy.txt',
];

// Restored-asset roots from build/assets/SHA256SUMS.txt.
const RESTORE_PREFIXES: ReadonlyArray<readonly [from: string, to: string]> = [
  ['runtime/public/', 'src/client/public/'],
  ['runtime/client-assets/', 'src/client/assets/'],
];

interface SumsEntry {
  hash: string;
  path: string;
}

function unescapeName(name: string): string {
  return name.replace(/\\(\\|n)/g, (_match, code: string) => (code === 'n' ? '\n' : '\\'));
}

/**
 * Parses `sha256sum` output: `<64 hex><space><space or *><path>`. A line that
 * starts with a backslash has an escaped name. Any other line is an error.
 */
function parseSha256Sums(text: string): SumsEntry[] {
  const entries: SumsEntry[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (raw === '') {
      continue;
    }
    const escaped = raw.startsWith('\\');
    const line = escaped ? raw.slice(1) : raw;
    const match = /^([0-9a-f]{64}) [ *](.+)$/.exec(line);
    if (!match) {
      throw new Error(`unparseable SHA256SUMS line: ${raw}`);
    }
    entries.push({ hash: match[1], path: escaped ? unescapeName(match[2]) : match[2] });
  }
  return entries;
}

function restoredDestination(entry: string): string {
  for (const [from, to] of RESTORE_PREFIXES) {
    if (entry.startsWith(from)) {
      return to + entry.slice(from.length);
    }
  }
  throw new Error(`no restore destination for manifest entry ${entry}`);
}

interface EditorConfigFile {
  preamble: Map<string, string>;
  sections: Map<string, Map<string, string>>;
}

/** Minimal INI reader for .editorconfig: sections, key = value, and # or ; comments. */
function parseEditorConfig(text: string): EditorConfigFile {
  const preamble = new Map<string, string>();
  const sections = new Map<string, Map<string, string>>();
  let current = preamble;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#') || line.startsWith(';')) {
      continue;
    }
    const header = /^\[(.+)\]$/.exec(line);
    if (header) {
      const name = header[1];
      if (sections.has(name)) {
        throw new Error(`duplicate .editorconfig section [${name}]`);
      }
      current = new Map<string, string>();
      sections.set(name, current);
      continue;
    }
    const pair = /^([^=]+?)\s*=\s*(.*)$/.exec(line);
    if (!pair) {
      throw new Error(`unparseable .editorconfig line: ${raw}`);
    }
    // EditorConfig keys and values are case-insensitive.
    current.set(pair[1].trim().toLowerCase(), pair[2].trim().toLowerCase());
  }
  return { preamble, sections };
}

const ROOT_SETTINGS: Readonly<Record<string, string>> = {
  charset: 'utf-8',
  end_of_line: 'lf',
  insert_final_newline: 'true',
  indent_style: 'space',
  indent_size: '2',
  trim_trailing_whitespace: 'true',
};

const BUILD_PROPERTIES = Object.keys(ROOT_SETTINGS);

/** Returns one message per FND-IGNORE-05 setting that does not hold. */
function editorConfigViolations(file: EditorConfigFile): string[] {
  const problems: string[] = [];

  if (file.preamble.get('root') !== 'true') {
    problems.push('root must be true');
  }

  const root = file.sections.get('*');
  if (!root) {
    problems.push('missing [*] section');
  } else {
    for (const [key, expected] of Object.entries(ROOT_SETTINGS)) {
      const found = root.get(key) ?? 'absent';
      if (found !== expected) {
        problems.push(`[*] ${key} must be ${expected}, found ${found}`);
      }
    }
  }

  const markdown = file.sections.get('*.md')?.get('trim_trailing_whitespace');
  if (markdown !== 'false') {
    problems.push(`[*.md] trim_trailing_whitespace must be false, found ${markdown ?? 'absent'}`);
  }

  const build = file.sections.get('build/**');
  if (!build) {
    problems.push('missing [build/**] section');
  } else {
    for (const key of BUILD_PROPERTIES) {
      const found = build.get(key) ?? 'absent';
      if (found !== 'unset') {
        problems.push(`[build/**] ${key} must be unset, found ${found}`);
      }
    }
  }
  return problems;
}

interface AttrRecord {
  [attribute: string]: string;
}

/** Parses `git check-attr -z` triples (`path NUL attribute NUL value NUL`). */
async function checkAttr(attributes: readonly string[], paths: readonly string[]): Promise<Map<string, AttrRecord>> {
  const run = await runGit(['check-attr', '-z', ...attributes, '--', ...paths]);
  if (run.code !== 0) {
    throw new Error(`git check-attr exited ${run.code}: ${run.stderr}`);
  }
  const parts = run.stdout.split('\0');
  const records = new Map<string, AttrRecord>();
  for (let index = 0; index + 2 < parts.length; index += 3) {
    const [entry, attribute, value] = [parts[index], parts[index + 1], parts[index + 2]];
    const record = records.get(entry) ?? {};
    record[attribute] = value;
    records.set(entry, record);
  }
  return records;
}

const BINARY_EXTENSIONS = [
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'ico', 'glb', 'bin', 'ktx2', 'hdr', 'exr',
  'ogg', 'mp3', 'wav', 'blend', 'blend1', 'woff', 'woff2', 'zip',
];

const TEXT_SAMPLES = ['src/server/index.ts', 'tests/x.ts', 'README.md', '.kiro/steering/tech.md'];

async function trackedBuildPaths(): Promise<string[]> {
  const run = await runGit(['ls-files', '-z', '--', 'build/']);
  if (run.code !== 0) {
    throw new Error(`git ls-files exited ${run.code}: ${run.stderr}`);
  }
  return splitNul(run.stdout);
}

// Real repository status, captured before any test in this file runs.
let baselineStatus = '';
let baselineLocalConfig = '';

beforeAll(async () => {
  const status = await runGit(['status', '--porcelain']);
  const config = await runGit(['config', '--local', '--list']);
  expect(status.code).toBe(0);
  expect(config.code).toBe(0);
  baselineStatus = status.stdout;
  baselineLocalConfig = config.stdout;
});

describe('FND-IGNORE-01/02 .gitignore matches the ignore policy', () => {
  it('ignores every FND-IGNORE-01 example outside build/, including nested .env.local and *.blend (FND-IGNORE-01)', async () => {
    const ignored = await ignoredPaths(IGNORED_OUTSIDE_BUILD);
    expect(notIgnored(ignored, IGNORED_OUTSIDE_BUILD)).toEqual([]);
  });

  it('does not ignore .env.example, the lockfile, source files, or non-restored public and client paths (FND-IGNORE-01, FND-IGNORE-02)', async () => {
    const ignored = await ignoredPaths([
      '.env.example',
      'package-lock.json',
      'src/client/main.ts',
      'src/client/public/other.txt',
      'x/src/client/assets/a.png',
    ]);
    expect([...ignored]).toEqual([]);
  });

  it('does not ignore any path under build/ tracked in the index, and the file list is not empty (FND-IGNORE-02, FND-OD-11)', async () => {
    const tracked = await trackedBuildPaths();
    expect(tracked.length).toBeGreaterThan(0);
    expect(tracked.some((entry) => entry.endsWith('.blend'))).toBe(true);
    const ignored = await ignoredPaths(tracked);
    expect([...ignored]).toEqual([]);
  });

  it('does not ignore the nested-directory decoys under build/ or contrast paths that look ignorable (FND-IGNORE-02)', async () => {
    const ignored = await ignoredPaths(NOT_IGNORED_CONTRAST);
    expect([...ignored]).toEqual([]);
  });

  it('ignores every runtime/ manifest entry at its restored destination (FND-IGNORE-01, FND-OD-04)', async () => {
    const sums = parseSha256Sums(fs.readFileSync(path.join(ROOT, 'build', 'assets', 'SHA256SUMS.txt'), 'utf8'));
    const runtimeEntries = sums.map((entry) => entry.path).filter((entry) => entry.startsWith('runtime/'));
    // The design expects 49 entries. The count is reported, not hard-coded.
    expect(runtimeEntries.length).toBeGreaterThan(0);

    const destinations = runtimeEntries.map(restoredDestination);
    const ignored = await ignoredPaths(destinations);
    expect(notIgnored(ignored, destinations)).toEqual([]);
  });

  it('keeps the same restored entries unignored under an x/ prefix (FND-IGNORE-01 contrast)', async () => {
    const sums = parseSha256Sums(fs.readFileSync(path.join(ROOT, 'build', 'assets', 'SHA256SUMS.txt'), 'utf8'));
    const shadowed = sums
      .map((entry) => entry.path)
      .filter((entry) => entry.startsWith('runtime/'))
      .map((entry) => `x/${restoredDestination(entry)}`);
    expect(shadowed.length).toBeGreaterThan(0);
    const ignored = await ignoredPaths(shadowed);
    expect([...ignored]).toEqual([]);
  });
});

describe('FND-IGNORE-03/07 .kiroignore hides the policy paths and keeps the brief visible', () => {
  const HIDDEN = [
    '.env',
    '.env.local',
    'apps/a/.env.production',
    'game-access.config.json',
    'sub/game-access.config.json',
    'node_modules/x/index.js',
    'dist/client/index.html',
    'recordings/run.webm',
    'trailer/cut.mp4',
    '.tmp/cache/output.txt',
    '.tmp/x.txt',
    '.tmp/evidence/x.pem',
    '.tmp/evidence/.env',
    '.tmp/evidence/.env.local',
    '.tmp/evidence/nested/deeper/.env.local',
    'build/assets/reference/xiii-room-blender/scene.blend',
    'build/assets/other.md',
    'build/assets/pipeline/character-conversion/inspect_character.py',
    'src/client/public/models/hero.glb',
    'src/client/public/textures/wall.png',
    'assets/x.blend',
    'assets/x.blend1',
    'keys/a.pem',
    'keys/a.key',
    'keys/a.p12',
    'keys/a.pfx',
  ];

  it('hides every FND-IGNORE-03 path, including non-evidence .tmp and secrets in evidence (FND-IGNORE-03)', async () => {
    const repo = await createEmptyRepo();
    const ignored = await ignoredPaths(HIDDEN, { cwd: repo, env: CEILING_ENV, excludesFile: path.join(ROOT, '.kiroignore') });
    expect(notIgnored(ignored, HIDDEN)).toEqual([]);
  });

  it('keeps the Markdown files directly under build/, build/assets/README.md, SHA256SUMS.txt, and the evidence files visible (FND-IGNORE-03, FND-IGNORE-07)', async () => {
    const repo = await createEmptyRepo();
    const topLevelMarkdown = fs
      .readdirSync(path.join(ROOT, 'build'), { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
      .map((entry) => `build/${entry.name}`);
    expect(topLevelMarkdown.length).toBeGreaterThan(0);

    const visible = [
      ...topLevelMarkdown,
      'build/assets/README.md',
      'build/assets/SHA256SUMS.txt',
      '.tmp/evidence/environment.md',
      '.tmp/evidence/review-log.md',
      '.tmp/evidence/nested/deeper/report.md',
    ];
    const ignored = await ignoredPaths(visible, { cwd: repo, env: CEILING_ENV, excludesFile: path.join(ROOT, '.kiroignore') });
    expect([...ignored]).toEqual([]);
  });

  it('keeps ordinary source and the env template visible, so the file does not hide everything (FND-IGNORE-03 contrast)', async () => {
    const repo = await createEmptyRepo();
    const contrast = ['.env.example', 'src/client/main.ts', 'package-lock.json', 'x/src/client/public/models/a.glb'];
    const ignored = await ignoredPaths(contrast, { cwd: repo, env: CEILING_ENV, excludesFile: path.join(ROOT, '.kiroignore') });
    expect([...ignored]).toEqual([]);
  });
});

describe('FND-IGNORE-08 untracked and add -A skip ignored and restored files', () => {
  it('leaves ignored and restored files out of the untracked list and of git add -A (FND-IGNORE-08)', async () => {
    const repo = newTmpDir();
    fs.copyFileSync(path.join(ROOT, '.gitignore'), path.join(repo, '.gitignore'));
    const files = {
      visible: [
        '.env.example',
        'build/README.md',
        'build/node_modules/decoy.txt',
        'src/client/main.ts',
        'src/client/public/other.txt',
        'x/src/client/assets/a.png',
      ],
      ignored: [
        '.env.local',
        'dist/x.js',
        'node_modules/x/i.js',
        'assets/x.blend',
        'src/client/public/models/hero.glb',
        'src/client/public/textures/wall.png',
        'src/client/public/voice-credits.txt',
        'src/client/assets/a.png',
      ],
    };
    for (const file of [...files.visible, ...files.ignored]) {
      const target = path.join(repo, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, 'x\n');
    }
    expect((await runGit(['init', '--quiet'], { cwd: repo, env: CEILING_ENV })).code).toBe(0);

    const status = await runGit(['status', '--porcelain', '--untracked-files=all'], { cwd: repo, env: CEILING_ENV });
    expect(status.code).toBe(0);
    const untracked = status.stdout
      .split(/\r?\n/)
      .filter((line) => line.startsWith('?? '))
      .map((line) => line.slice(3))
      .sort();
    expect(untracked).toEqual(['.gitignore', ...files.visible].sort());

    const dryRun = await runGit(['add', '--dry-run', '-A'], { cwd: repo, env: CEILING_ENV });
    expect(dryRun.code).toBe(0);
    const added = dryRun.stdout
      .split(/\r?\n/)
      .map((line) => /^add '(.*)'$/.exec(line))
      .filter((match): match is RegExpExecArray => match !== null)
      .map((match) => match[1])
      .sort();
    expect(added).toEqual(['.gitignore', ...files.visible].sort());
  });
});

describe('FND-IGNORE-04 .gitattributes line endings and binary types', () => {
  it('marks sample text paths outside build/ as eol: lf (FND-IGNORE-04)', async () => {
    const attrs = await checkAttr(['eol', 'binary'], TEXT_SAMPLES);
    for (const entry of TEXT_SAMPLES) {
      expect(attrs.get(entry)?.eol, entry).toBe('lf');
    }
  });

  it('marks each FND-IGNORE-04 extension as binary and keeps a text sample non-binary (FND-IGNORE-04)', async () => {
    const samples = BINARY_EXTENSIONS.map((extension) => `asset/sample.${extension}`);
    const attrs = await checkAttr(['binary', 'text'], samples);
    for (const entry of samples) {
      expect(attrs.get(entry)?.binary, entry).toBe('set');
      expect(attrs.get(entry)?.text, entry).toBe('unset');
    }

    const contrast = await checkAttr(['binary', 'text'], ['asset/sample.txt', 'src/server/index.ts']);
    expect(contrast.get('asset/sample.txt')?.binary).toBe('unspecified');
    expect(contrast.get('src/server/index.ts')?.binary).toBe('unspecified');
    expect(contrast.get('src/server/index.ts')?.text).toBe('auto');
  });

  it('marks every file under build/ as -text while source stays text (FND-OD-11, FND-IGNORE-04)', async () => {
    const tracked = await trackedBuildPaths();
    const buildPaths = [...tracked, 'build/README.md', 'build/assets/SHA256SUMS.txt'];
    const attrs = await checkAttr(['text'], buildPaths);
    for (const entry of buildPaths) {
      expect(attrs.get(entry)?.text, entry).toBe('unset');
    }

    const source = await checkAttr(['text'], ['src/server/index.ts']);
    expect(source.get('src/server/index.ts')?.text).toBe('auto');
  });
});

describe('FND-IGNORE-05 .editorconfig matches the format policy', () => {
  it('parses to the root [*], [*.md], and [build/**] settings (FND-IGNORE-05)', () => {
    const text = fs.readFileSync(path.join(ROOT, '.editorconfig'), 'utf8');
    const file = parseEditorConfig(text);
    expect(editorConfigViolations(file)).toEqual([]);
    expect(file.sections.get('*.md')?.get('trim_trailing_whitespace')).toBe('false');
  });

  it('reports each broken setting when the same checker reads an in-memory variant (FND-IGNORE-05 contrast)', () => {
    const text = fs.readFileSync(path.join(ROOT, '.editorconfig'), 'utf8');

    const trimMarkdown = parseEditorConfig(text);
    trimMarkdown.sections.get('*.md')?.set('trim_trailing_whitespace', 'true');
    expect(editorConfigViolations(trimMarkdown)).toEqual([
      '[*.md] trim_trailing_whitespace must be false, found true',
    ]);

    const buildCharset = parseEditorConfig(text);
    buildCharset.sections.get('build/**')?.set('charset', 'utf-8');
    expect(editorConfigViolations(buildCharset)).toEqual([
      '[build/**] charset must be unset, found utf-8',
    ]);

    const rootIndent = parseEditorConfig(text);
    rootIndent.sections.get('*')?.set('indent_size', '4');
    expect(editorConfigViolations(rootIndent)).toEqual([
      '[*] indent_size must be 2, found 4',
    ]);
  });
});

describe('real repository state is unchanged by these checks', () => {
  it('leaves git status and the local git config identical to the start of the file (FND-IGNORE-08)', async () => {
    const status = await runGit(['status', '--porcelain']);
    const config = await runGit(['config', '--local', '--list']);
    expect(status.stdout).toBe(baselineStatus);
    expect(config.stdout).toBe(baselineLocalConfig);
  });
});
