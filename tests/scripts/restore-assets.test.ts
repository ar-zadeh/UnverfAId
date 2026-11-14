import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { spawnCommand, type SpawnResult } from '../helpers/process.js';
import { useTmpDir } from '../helpers/tmp.js';
import { mulberry32 } from '../../src/shared/random.js';
import { parseSums, restoreAssets } from '../../scripts/restore-assets.mjs';

const parse = parseSums;

const SCRIPT = 'scripts/restore-assets.mjs';

interface SourceFile {
  /** Path relative to the source root, forward slashes. */
  rel: string;
  bytes: Buffer;
  /** True when the SHA256SUMS line uses the `*` binary marker. */
  binary: boolean;
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Deterministic bytes from the Seeded_RNG, so every run writes identical fixtures. */
function seededBytes(length: number, seed: number): Buffer {
  const next = mulberry32(seed);
  const out = Buffer.alloc(length);
  for (let i = 0; i < length; i += 1) {
    out[i] = Math.floor(next() * 256);
  }
  return out;
}

/** Runtime fixture: 9 files under runtime/, covering binary bytes, CRLF text, and licence/credit files. */
function runtimeFiles(): SourceFile[] {
  const edgeBytes = Buffer.from([0x00, 0xff, 0x00, 0xff, 0x7f, 0x80, 0x0d, 0x0a]);
  return [
    {
      rel: 'runtime/public/models/realistic/model.bin',
      bytes: Buffer.concat([edgeBytes, seededBytes(4096, 7)]),
      binary: true,
    },
    {
      rel: 'runtime/public/models/realistic/LICENSE.txt',
      bytes: Buffer.from('Model licence line one\r\nLine two\r\n', 'utf8'),
      binary: false,
    },
    { rel: 'runtime/public/textures/bunker/wall.bin', bytes: seededBytes(2048, 9), binary: true },
    {
      rel: 'runtime/public/textures/bunker/LICENSE.txt',
      bytes: Buffer.from('Bunker texture licence\r\n', 'utf8'),
      binary: false,
    },
    {
      rel: 'runtime/public/voice-credits.txt',
      bytes: Buffer.from('Voice credits\r\nactor: Example Person\r\n', 'utf8'),
      binary: false,
    },
    {
      rel: 'runtime/client-assets/mark.svg',
      bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>\n', 'utf8'),
      binary: false,
    },
    { rel: 'runtime/client-assets/menu-room.png', bytes: seededBytes(512, 11), binary: true },
    {
      rel: 'runtime/client-assets/menu-room-LICENSE.txt',
      bytes: Buffer.from('Menu room licence\r\n', 'utf8'),
      binary: false,
    },
    {
      rel: 'runtime/client-assets/menu-room-SOURCE.txt',
      bytes: Buffer.from('Menu room source note\n', 'utf8'),
      binary: false,
    },
  ];
}

/** Destination paths the runtime fixture must produce, written out by hand. */
const EXPECTED_DEST_FILES = [
  'assets/mark.svg',
  'assets/menu-room-LICENSE.txt',
  'assets/menu-room-SOURCE.txt',
  'assets/menu-room.png',
  'public/models/realistic/LICENSE.txt',
  'public/models/realistic/model.bin',
  'public/textures/bunker/LICENSE.txt',
  'public/textures/bunker/wall.bin',
  'public/voice-credits.txt',
];

const RUNTIME_COUNT = 9;

/** Lists regular files and folders below `root` as a sorted map of relative path to digest. */
function snapshot(root: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!fs.existsSync(root)) {
    return out;
  }
  const walk = (dir: string, rel: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const childRel = rel === '' ? entry.name : `${rel}/${entry.name}`;
      const childPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        out.set(`${childRel}/`, 'dir');
        walk(childPath, childRel);
      } else if (entry.isFile()) {
        out.set(childRel, sha256(fs.readFileSync(childPath)));
      }
    }
  };
  walk(root, '');
  return new Map([...out.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

function sumsLine(file: SourceFile): string {
  return `${sha256(file.bytes)} ${file.binary ? '*' : ' '}${file.rel}\n`;
}

interface Tree {
  src: string;
  dest: string;
}

/** Runs the restore on a tree, typed as the script's options object. */
function restore(tree: Tree): ReturnType<typeof restoreAssets> {
  return restoreAssets({ sourceRoot: tree.src, destRoot: tree.dest });
}

describe('restore-assets', () => {
  const newTmpDir = useTmpDir();

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /**
   * Writes a source tree with the runtime fixture, two decoys (one listed under
   * pipeline/, one unlisted under reference/), and a SHA256SUMS.txt that lists the
   * runtime files and the pipeline decoy. Returns the source and destination roots.
   */
  function makeTree(): Tree {
    const root = newTmpDir();
    const src = path.join(root, 'build-assets');
    const dest = path.join(root, 'client');
    const decoyPipeline = {
      rel: 'pipeline/character-conversion/convert.py',
      bytes: Buffer.from('print("pipeline decoy")\r\n', 'utf8'),
      binary: false,
    };
    const files = [...runtimeFiles(), decoyPipeline];
    for (const file of files) {
      fs.mkdirSync(path.dirname(path.join(src, file.rel)), { recursive: true });
      fs.writeFileSync(path.join(src, file.rel), file.bytes);
    }
    const referenceDecoy = path.join(src, 'reference', 'notes', 'readme.md');
    fs.mkdirSync(path.dirname(referenceDecoy), { recursive: true });
    fs.writeFileSync(referenceDecoy, 'reference decoy, never copied\n');

    fs.writeFileSync(path.join(src, 'SHA256SUMS.txt'), files.map(sumsLine).join(''));
    fs.mkdirSync(dest, { recursive: true });
    return { src, dest };
  }

  function writeSums(src: string, lines: string): void {
    fs.writeFileSync(path.join(src, 'SHA256SUMS.txt'), lines);
  }

  function runCli(tree: Tree): Promise<SpawnResult> {
    return spawnCommand(process.execPath, [SCRIPT, '--source-root', tree.src, '--dest-root', tree.dest]);
  }

  it('FND-ASSET-06: the CLI restores every listed runtime file and prints the verified count, and a second run prints the same count', async () => {
    const tree = makeTree();

    const first = await runCli(tree);
    expect(first.code).toBe(0);
    expect(first.stdout.trim()).toBe(`Verified ${RUNTIME_COUNT} runtime asset files.`);

    const second = await runCli(tree);
    expect(second.code).toBe(0);
    expect(second.stdout.trim()).toBe(`Verified ${RUNTIME_COUNT} runtime asset files.`);
  });

  it('06: --if-needed restores a clean checkout, leaves matching files alone, repairs a changed one, and skips quietly when the source folder is absent', async () => {
    const tree = makeTree();
    const run = (args: string[]): Promise<SpawnResult> => spawnCommand(process.execPath, [SCRIPT, '--if-needed', ...args]);
    const first = await run(['--source-root', tree.src, '--dest-root', tree.dest]);
    expect(first.code, first.stderr).toBe(0);
    expect(first.stdout).toMatch(/Verified \d+ runtime asset files/);
    const credits = path.join(tree.dest, 'public', 'voice-credits.txt');
    const original = fs.readFileSync(credits);
    const past = new Date('2020-01-01T00:00:00Z');
    fs.utimesSync(credits, past, past);
    const second = await run(['--source-root', tree.src, '--dest-root', tree.dest]);
    expect(second.code, second.stderr).toBe(0);
    expect(fs.statSync(credits).mtime.getTime()).toBe(past.getTime());
    fs.writeFileSync(credits, 'changed');
    const third = await run(['--source-root', tree.src, '--dest-root', tree.dest]);
    expect(third.code, third.stderr).toBe(0);
    expect(fs.readFileSync(credits).equals(original)).toBe(true);

    // A deployment that ships only the built output has no asset source: nothing to do, and no failure.
    const emptyRoot = path.join(newTmpDir(), 'nothing-here');
    const skipped = await run(['--source-root', emptyRoot, '--dest-root', path.join(emptyRoot, 'out')]);
    expect(skipped.code).toBe(0);
    expect(skipped.stderr).toMatch(/skipped/i);
    expect(fs.existsSync(path.join(emptyRoot, 'out'))).toBe(false);
    // Without the flag the same situation still fails loudly.
    const strict = await spawnCommand(process.execPath, [SCRIPT, '--source-root', emptyRoot, '--dest-root', path.join(emptyRoot, 'out')]);
    expect(strict.code).not.toBe(0);
  });
  it('FND-ASSET-07: the CLI exits non-zero, names a missing SHA256SUMS.txt, and copies nothing', async () => {
    const tree = makeTree();
    fs.rmSync(path.join(tree.src, 'SHA256SUMS.txt'));
    fs.writeFileSync(path.join(tree.dest, 'stale.txt'), 'stale bytes');
    const before = snapshot(tree.dest);

    const result = await runCli(tree);

    expect(result.code).not.toBe(0);
    expect(result.stdout).not.toContain('Verified');
    expect(result.stderr).toContain(path.join(tree.src, 'SHA256SUMS.txt'));
    expect(snapshot(tree.dest)).toEqual(before);
  });

  it('FND-ASSET-07: a missing runtime/client-assets folder is reported by path, and nothing is copied', () => {
    const tree = makeTree();
    fs.rmSync(path.join(tree.src, 'runtime', 'client-assets'), { recursive: true });
    const before = snapshot(tree.dest);

    const report = restore(tree);

    expect(report.ok).toBe(false);
    expect(report.verified).toBe(0);
    expect(report.missing).toContain(path.join(tree.src, 'runtime', 'client-assets'));
    expect(snapshot(tree.dest)).toEqual(before);
  });

  it('FND-ASSET-03: licence, source, and credit files are copied byte for byte and hash-checked', () => {
    const tree = makeTree();

    const report = restore(tree);

    expect(report.ok).toBe(true);
    expect(report.verified).toBe(RUNTIME_COUNT);
    const licences = [
      'runtime/public/models/realistic/LICENSE.txt',
      'runtime/public/textures/bunker/LICENSE.txt',
      'runtime/public/voice-credits.txt',
      'runtime/client-assets/menu-room-LICENSE.txt',
      'runtime/client-assets/menu-room-SOURCE.txt',
    ];
    for (const rel of licences) {
      const source = runtimeFiles().find((file) => file.rel === rel);
      expect(source).toBeDefined();
      const destRel = rel.replace('runtime/public/', 'public/').replace('runtime/client-assets/', 'assets/');
      const copied = fs.readFileSync(path.join(tree.dest, destRel));
      expect(copied.equals(source?.bytes ?? Buffer.alloc(0))).toBe(true);
    }
  });

  it('FND-ASSET-03: a licence file changed in the source fails the restore, names it, and copies nothing', () => {
    const tree = makeTree();
    const licence = path.join(tree.src, 'runtime', 'client-assets', 'menu-room-LICENSE.txt');
    fs.writeFileSync(licence, 'edited licence text\r\n');
    const before = snapshot(tree.dest);

    const report = restore(tree);

    expect(report.ok).toBe(false);
    expect(report.mismatched).toEqual([licence]);
    expect(snapshot(tree.dest)).toEqual(before);
  });

  it('FND-ASSET-03: a credit file removed from the destination after copy fails the restore and names its path', () => {
    const tree = makeTree();
    const credit = path.join(tree.dest, 'public', 'voice-credits.txt');
    const realCopy = fs.copyFileSync;
    vi.spyOn(fs, 'copyFileSync').mockImplementation((...args) => {
      realCopy(...args);
      if (path.normalize(String(args[1])) === path.normalize(credit)) {
        fs.rmSync(credit);
      }
    });

    const report = restore(tree);

    expect(report.ok).toBe(false);
    expect(report.missing).toEqual([credit]);
    expect(report.verified).toBe(RUNTIME_COUNT - 1);
  });

  it('FND-ASSET-02: every destination file altered after copy is reported by its own path, not only the first', () => {
    const tree = makeTree();
    const alteredA = path.join(tree.dest, 'public', 'models', 'realistic', 'model.bin');
    const alteredB = path.join(tree.dest, 'assets', 'mark.svg');
    const altered = new Set([path.normalize(alteredA), path.normalize(alteredB)]);
    const realCopy = fs.copyFileSync;
    vi.spyOn(fs, 'copyFileSync').mockImplementation((...args) => {
      realCopy(...args);
      if (altered.has(path.normalize(String(args[1])))) {
        fs.writeFileSync(String(args[1]), 'changed after copy');
      }
    });

    const report = restore(tree);

    expect(report.ok).toBe(false);
    expect([...report.mismatched].sort()).toEqual([alteredA, alteredB].sort());
    expect(report.verified).toBe(RUNTIME_COUNT - 2);
  });

  it('FND-ASSET-02: an unaltered copy passes verification with every file counted (contrast to the altered-copy case)', () => {
    const tree = makeTree();

    const report = restore(tree);

    expect(report).toEqual({ ok: true, verified: RUNTIME_COUNT, missing: [], mismatched: [], unlisted: [] });
  });

  it('FND-ASSET-01: copied bytes match the source exactly, including 0x00, 0xff, and CRLF, and a stale destination file is overwritten', () => {
    const tree = makeTree();
    const staleTarget = path.join(tree.dest, 'public', 'voice-credits.txt');
    fs.mkdirSync(path.dirname(staleTarget), { recursive: true });
    fs.writeFileSync(staleTarget, 'stale credits, LF only\n');
    const expectedStale = Buffer.from('stale credits, LF only\n');
    expect(fs.readFileSync(staleTarget).equals(expectedStale)).toBe(true);

    const report = restore(tree);

    expect(report.ok).toBe(true);
    const model = fs.readFileSync(path.join(tree.dest, 'public', 'models', 'realistic', 'model.bin'));
    const sourceModel = runtimeFiles()[0]?.bytes ?? Buffer.alloc(0);
    expect(model.equals(sourceModel)).toBe(true);
    expect(model.subarray(0, 4).equals(Buffer.from([0x00, 0xff, 0x00, 0xff]))).toBe(true);
    const credits = fs.readFileSync(staleTarget);
    expect(credits.equals(Buffer.from('Voice credits\r\nactor: Example Person\r\n', 'utf8'))).toBe(true);
    expect(credits.equals(expectedStale)).toBe(false);
  });

  it('FND-ASSET-01: files under reference/ and pipeline/ are never copied, while the same kind of file under runtime/ is', () => {
    const tree = makeTree();

    const report = restore(tree);

    expect(report.ok).toBe(true);
    const copiedFiles = [...snapshot(tree.dest).keys()].filter((key) => !key.endsWith('/'));
    expect(copiedFiles.sort()).toEqual([...EXPECTED_DEST_FILES].sort());
    expect(copiedFiles.some((key) => key.includes('convert.py') || key.includes('readme'))).toBe(false);

    // Contrast: the identical decoy bytes, listed under runtime/, are copied.
    const contrast = makeTree();
    const runtimeDecoy = Buffer.from('print("pipeline decoy")\r\n', 'utf8');
    fs.mkdirSync(path.join(contrast.src, 'runtime', 'public', 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(contrast.src, 'runtime', 'public', 'scripts', 'convert.py'), runtimeDecoy);
    writeSums(
      contrast.src,
      fs.readFileSync(path.join(contrast.src, 'SHA256SUMS.txt'), 'utf8') +
        `${sha256(runtimeDecoy)} *runtime/public/scripts/convert.py\n`,
    );
    const contrastReport = restore(contrast);
    expect(contrastReport.ok).toBe(true);
    expect(contrastReport.verified).toBe(RUNTIME_COUNT + 1);
    expect(fs.existsSync(path.join(contrast.dest, 'public', 'scripts', 'convert.py'))).toBe(true);
  });

  it('FND-ASSET-07: source files that differ from their listed hash are all reported, and nothing is copied', () => {
    const tree = makeTree();
    const bad = [
      path.join(tree.src, 'runtime', 'public', 'models', 'realistic', 'model.bin'),
      path.join(tree.src, 'runtime', 'public', 'textures', 'bunker', 'wall.bin'),
    ];
    for (const file of bad) {
      fs.writeFileSync(file, Buffer.concat([fs.readFileSync(file), Buffer.from([0x00])]));
    }
    const before = snapshot(tree.dest);

    const report = restore(tree);

    expect(report.ok).toBe(false);
    expect(report.verified).toBe(0);
    expect([...report.mismatched].sort()).toEqual([...bad].sort());
    expect(report.missing).toEqual([]);
    expect(snapshot(tree.dest)).toEqual(before);
  });

  it('FND-ASSET-07: a listed runtime source file that is absent is reported by path, and nothing is copied', () => {
    const tree = makeTree();
    const gone = path.join(tree.src, 'runtime', 'client-assets', 'mark.svg');
    fs.rmSync(gone);
    const before = snapshot(tree.dest);

    const report = restore(tree);

    expect(report.ok).toBe(false);
    expect(report.missing).toEqual([gone]);
    expect(snapshot(tree.dest)).toEqual(before);
  });

  it('FND-ASSET-07: a runtime source file with no SHA256SUMS entry is reported as unlisted, and nothing is copied', () => {
    const tree = makeTree();
    const extra = path.join(tree.src, 'runtime', 'public', 'models', 'realistic', 'extra.bin');
    fs.writeFileSync(extra, Buffer.from([0x01, 0x02]));
    const before = snapshot(tree.dest);

    const report = restore(tree);

    expect(report.ok).toBe(false);
    expect(report.unlisted).toEqual([extra]);
    expect(snapshot(tree.dest)).toEqual(before);
  });

  it('FND-REPO-05: the source tree is byte-identical after a successful run and after a failing run', () => {
    const tree = makeTree();
    const sourceBefore = snapshot(tree.src);

    expect(restore(tree).ok).toBe(true);
    expect(snapshot(tree.src)).toEqual(sourceBefore);

    fs.writeFileSync(path.join(tree.src, 'runtime', 'public', 'voice-credits.txt'), 'changed');
    const sourceAfterEdit = snapshot(tree.src);
    expect(restore(tree).ok).toBe(false);
    expect(snapshot(tree.src)).toEqual(sourceAfterEdit);
  });

  it('FND-ASSET-02: a SHA256SUMS entry with a .. segment, an absolute path, or a short hash is rejected as malformed before any copy', () => {
    const tree = makeTree();
    const digest = sha256(Buffer.from('x'));
    const validSums = fs.readFileSync(path.join(tree.src, 'SHA256SUMS.txt'), 'utf8');
    const before = snapshot(tree.dest);
    const bad = [
      `${digest} *runtime/public/../escape.bin\n`,
      `${digest} *runtime\\public\\..\\escape.bin\n`,
      `${digest} */runtime/public/x.bin\n`,
      `${digest} *C:/runtime/public/x.bin\n`,
      `${digest.slice(0, 63)} *runtime/public/x.bin\n`,
    ];
    for (const line of bad) {
      writeSums(tree.src, line);
      expect(() => restore(tree)).toThrow(/malformed/);
    }
    expect(snapshot(tree.dest)).toEqual(before);

    // Contrast: the untouched, valid SHA256SUMS.txt restores normally.
    writeSums(tree.src, validSums);
    expect(restore(tree).ok).toBe(true);
  });

  it('FND-ASSET-02: the * and space markers and sha256sum backslash escapes parse to the same paths, and bad lines throw', () => {
    const digestA = sha256(Buffer.from('a'));
    const digestB = sha256(Buffer.from('b'));
    const digestC = sha256(Buffer.from('c'));
    const text = [
      `${digestA} *runtime/public/a.bin`,
      `${digestB}  runtime/public/b.txt`,
      `\\${digestC} *runtime/public/back\\\\slash.txt`,
      `\\${digestC} *runtime/public/line\\nbreak.txt`,
      '',
    ].join('\n');

    const parsed = parse(text, 'SHA256SUMS.txt');

    expect([...parsed.entries()]).toEqual([
      ['runtime/public/a.bin', digestA],
      ['runtime/public/b.txt', digestB],
      ['runtime/public/back\\slash.txt', digestC],
      ['runtime/public/line\nbreak.txt', digestC],
    ]);

    // Contrast: a line with a wrong separator, no marker, or a duplicate path is rejected.
    expect(() => parse(`${digestA}:runtime/public/a.bin\n`, 'SHA256SUMS.txt')).toThrow(/line 1 is malformed/);
    expect(() => parse(`${digestA}runtime/public/a.bin\n`, 'SHA256SUMS.txt')).toThrow(/line 1 is malformed/);
    expect(() =>
      parse(`${digestA} *runtime/public/a.bin\n${digestB} *runtime/public/a.bin\n`, 'SHA256SUMS.txt'),
    ).toThrow(/line 2 is malformed: duplicate entry/);
  });
});

describe('restore-assets CLI', () => {
  const newTmpDir = useTmpDir();

  it('FND-OD-03: a CLI run with an unknown argument exits 2 and copies nothing', async () => {
    const root = newTmpDir();
    const dest = path.join(root, 'client');
    fs.mkdirSync(dest, { recursive: true });
    const before = snapshot(dest);

    const result = await spawnCommand(process.execPath, [SCRIPT, '--bogus', 'x']);

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('unknown argument');
    expect(snapshot(dest)).toEqual(before);
  });

  it('FND-REPO-05: a CLI run refuses a destination inside the source root and leaves the source tree unchanged', async () => {
    const root = newTmpDir();
    const src = path.join(root, 'build-assets');
    const file = path.join(src, 'runtime', 'public', 'voice-credits.txt');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'credits\n');
    fs.writeFileSync(path.join(src, 'SHA256SUMS.txt'), `${sha256(Buffer.from('credits\n'))} *runtime/public/voice-credits.txt\n`);
    const before = snapshot(src);

    const result = await spawnCommand(process.execPath, [SCRIPT, '--source-root', src, '--dest-root', src]);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain('must not be inside the source root');
    expect(snapshot(src)).toEqual(before);
  });
});
