// Feature: 00-foundation, Property 19: Restore reports every source problem and copies nothing
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { useTmpDir } from '../helpers/tmp.js';
import { restoreAssets } from '../../scripts/restore-assets.mjs';

const NUM_RUNS = 100;
const TEST_TIMEOUT_MS = 60_000;
const SUMS_NAME = 'SHA256SUMS.txt';

type Folder = 'runtime/public' | 'runtime/client-assets';
const FOLDERS: Folder[] = ['runtime/public', 'runtime/client-assets'];

/** Destination prefix each source folder is copied to. Modelled here, not read from the script. */
const DEST_PREFIX: Record<Folder, string> = {
  'runtime/public': 'public',
  'runtime/client-assets': 'assets',
};

interface Body {
  dirs: string[];
  name: string;
  ext: string;
  bytes: Uint8Array;
}

interface Listed {
  /** Source path relative to the source root, forward slashes. */
  rel: string;
  folder: Folder;
  bytes: Uint8Array;
}

interface Decoy {
  rel: string;
  bytes: Uint8Array;
}

interface Tree {
  listed: Listed[];
  decoys: Decoy[];
}

interface Added {
  rel: string;
  folder: Folder;
  bytes: Uint8Array;
}

interface Faults {
  /** Runtime folders removed entirely. */
  folders: Folder[];
  /** True when SHA256SUMS.txt is removed. */
  sums: boolean;
  /** Listed source files removed while their folder remains. */
  removed: string[];
  /** Listed source files whose bytes are changed (one byte appended). */
  changed: string[];
  /** Source files added under a runtime folder with no SHA256SUMS entry. */
  added: Added[];
}

interface Noise {
  /** Destination path relative to the destination root. */
  rel: string;
  bytes: Uint8Array;
}

const segmentArb = fc.stringMatching(/^[a-z0-9_-]{1,8}$/);
const extArb = fc.constantFrom('.txt', '.bin', '.svg', '.png');
const bodyArb: fc.Arbitrary<Body> = fc.record({
  dirs: fc.array(segmentArb, { minLength: 0, maxLength: 2 }),
  name: segmentArb,
  ext: extArb,
  bytes: fc.uint8Array({ minLength: 1, maxLength: 48 }),
});

function relOf(prefix: string, body: Body): string {
  return [prefix, ...body.dirs, `${body.name}${body.ext}`].join('/');
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function osPath(root: string, rel: string): string {
  return path.join(root, ...rel.split('/'));
}

function destRelOf(sourceRel: string): string {
  for (const folder of FOLDERS) {
    if (sourceRel.startsWith(`${folder}/`)) {
      return DEST_PREFIX[folder] + sourceRel.slice(folder.length);
    }
  }
  throw new Error(`no destination for ${sourceRel}`);
}

function writeFileAt(root: string, rel: string, bytes: Uint8Array): void {
  const target = osPath(root, rel);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, bytes);
}

/** Relative path and bytes of every file in a tree, sorted, so snapshots compare by value. */
function snapshot(root: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  if (!fs.existsSync(root)) {
    return out;
  }
  const walk = (dir: string, rel: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const childRel = rel === '' ? entry.name : `${rel}/${entry.name}`;
      const childPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        out.push([`${childRel}/`, 'dir']);
        walk(childPath, childRel);
      } else if (entry.isFile()) {
        out.push([childRel, fs.readFileSync(childPath).toString('base64')]);
      }
    }
  };
  walk(root, '');
  return out.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

function sorted(paths: string[]): string[] {
  return [...paths].sort();
}

function folderFiles(folder: Folder): fc.Arbitrary<Listed[]> {
  return fc
    .uniqueArray(bodyArb, {
      selector: (body) => relOf(folder, body),
      minLength: 1,
      maxLength: 3,
    })
    .map((bodies) => bodies.map((body) => ({ rel: relOf(folder, body), folder, bytes: body.bytes })));
}

/** Valid base tree: at least one listed file per runtime folder, plus decoys outside the runtime folders. */
const treeArb: fc.Arbitrary<Tree> = fc
  .record({
    publicFiles: folderFiles('runtime/public'),
    clientFiles: folderFiles('runtime/client-assets'),
    decoys: fc.uniqueArray(
      fc
        .record({ prefix: fc.constantFrom('reference', 'pipeline'), body: bodyArb })
        .map(({ prefix, body }) => ({ rel: relOf(prefix, body), bytes: body.bytes })),
      { selector: (decoy) => decoy.rel, minLength: 1, maxLength: 2 },
    ),
  })
  .map(({ publicFiles, clientFiles, decoys }) => ({
    listed: [...publicFiles, ...clientFiles],
    decoys,
  }));

const addedArb: fc.Arbitrary<Added> = fc
  .record({ folder: fc.constantFrom(...FOLDERS), body: bodyArb })
  .map(({ folder, body }) => ({ rel: relOf(folder, body), folder, bytes: body.bytes }));

function isEmptyFaults(faults: Faults): boolean {
  return (
    faults.folders.length === 0 &&
    !faults.sums &&
    faults.removed.length === 0 &&
    faults.changed.length === 0 &&
    faults.added.length === 0
  );
}

/**
 * Drops fault combinations the model cannot express: a file inside a removed folder
 * is already gone, and a file gets at most one fault. Guarantees a non-empty set.
 */
function normalize(tree: Tree, raw: Faults): Faults {
  const inRemovedFolder = (rel: string): boolean =>
    raw.folders.some((folder) => rel.startsWith(`${folder}/`));
  const existing = new Set([...tree.listed, ...tree.decoys].map((item) => item.rel));

  const removed = [...new Set(raw.removed)].filter((rel) => !inRemovedFolder(rel));
  const changed = [...new Set(raw.changed)].filter(
    (rel) => !inRemovedFolder(rel) && !removed.includes(rel),
  );
  const added = raw.added.filter((item) => !existing.has(item.rel) && !inRemovedFolder(item.rel));
  const faults: Faults = { folders: raw.folders, sums: raw.sums, removed, changed, added };

  if (isEmptyFaults(faults)) {
    return { ...faults, removed: [tree.listed[0].rel] };
  }
  return faults;
}

function faultsArb(tree: Tree): fc.Arbitrary<Faults> {
  const rels = tree.listed.map((item) => item.rel);
  return fc
    .record({
      folders: fc.subarray([...FOLDERS]),
      sums: fc.boolean(),
      removed: fc.subarray(rels),
      changed: fc.subarray(rels),
      added: fc.uniqueArray(addedArb, { selector: (item) => item.rel, maxLength: 2 }),
    })
    .map((raw) => normalize(tree, raw));
}

/** Pre-existing destination content. Some files sit at paths a successful restore would overwrite. */
function noiseArb(tree: Tree): fc.Arbitrary<Noise[]> {
  const mapped = tree.listed.map((item) => destRelOf(item.rel));
  const staleArb = fc
    .record({ name: segmentArb, ext: extArb })
    .map(({ name, ext }) => `stale/${name}${ext}`);
  return fc
    .array(
      fc.record({
        rel: fc.oneof(fc.constantFrom(...mapped), staleArb),
        bytes: fc.uint8Array({ minLength: 0, maxLength: 32 }),
      }),
      { maxLength: 6 },
    )
    .map((items) => {
      const byRel = new Map<string, Uint8Array>();
      for (const item of items) {
        byRel.set(item.rel, item.bytes);
      }
      return [...byRel].map(([rel, bytes]) => ({ rel, bytes }));
    });
}

function seedDestination(dest: string, noise: Noise[]): void {
  fs.mkdirSync(path.join(dest, 'stale', 'empty'), { recursive: true });
  for (const item of noise) {
    writeFileAt(dest, item.rel, item.bytes);
  }
}

function sumsText(listed: Listed[]): string {
  return listed
    .map((item) => {
      const marker = item.rel.endsWith('.bin') ? '*' : ' ';
      return `${sha256Hex(item.bytes)} ${marker}${item.rel}\n`;
    })
    .join('');
}

function buildSource(src: string, tree: Tree): void {
  for (const item of tree.listed) {
    writeFileAt(src, item.rel, item.bytes);
  }
  for (const decoy of tree.decoys) {
    writeFileAt(src, decoy.rel, decoy.bytes);
  }
  fs.writeFileSync(path.join(src, SUMS_NAME), sumsText(tree.listed));
}

function applyFaults(src: string, tree: Tree, faults: Faults): void {
  for (const folder of faults.folders) {
    fs.rmSync(osPath(src, folder), { recursive: true, force: true });
  }
  if (faults.sums) {
    fs.rmSync(path.join(src, SUMS_NAME), { force: true });
  }
  for (const rel of faults.removed) {
    fs.rmSync(osPath(src, rel), { force: true });
  }
  for (const rel of faults.changed) {
    const original = tree.listed.find((item) => item.rel === rel);
    if (original === undefined) {
      throw new Error(`changed file is not listed: ${rel}`);
    }
    // Appending one byte always changes the length, so the new bytes never match the listed hash.
    writeFileAt(src, rel, Buffer.concat([Buffer.from(original.bytes), Buffer.from([0])]));
  }
  for (const item of faults.added) {
    writeFileAt(src, item.rel, item.bytes);
  }
}

/** Expected problem paths, derived from the applied faults and not from the script's report. */
function expectedProblems(src: string, tree: Tree, faults: Faults): {
  missing: string[];
  mismatched: string[];
  unlisted: string[];
} {
  const folderPaths = faults.folders.map((folder) => osPath(src, folder));
  if (faults.sums) {
    // Without SHA256SUMS.txt the restore cannot check listed files, so only these paths are reported.
    return {
      missing: sorted([...folderPaths, path.join(src, SUMS_NAME)]),
      mismatched: [],
      unlisted: [],
    };
  }
  const inRemovedFolder = (rel: string): boolean =>
    faults.folders.some((folder) => rel.startsWith(`${folder}/`));

  const missing = [...folderPaths];
  const mismatched: string[] = [];
  for (const item of tree.listed) {
    if (inRemovedFolder(item.rel) || faults.removed.includes(item.rel)) {
      missing.push(osPath(src, item.rel));
    } else if (faults.changed.includes(item.rel)) {
      mismatched.push(osPath(src, item.rel));
    }
  }
  const unlisted = faults.added
    .filter((item) => !inRemovedFolder(item.rel))
    .map((item) => osPath(src, item.rel));

  return { missing: sorted(missing), mismatched: sorted(mismatched), unlisted: sorted(unlisted) };
}

describe('restore fault reporting', () => {
  const newTmpDir = useTmpDir();

  const faultyScenarioArb = treeArb.chain((tree) =>
    fc
      .record({ faults: faultsArb(tree), noise: noiseArb(tree) })
      .map((rest) => ({ tree, ...rest })),
  );

  it(
    'FND-ASSET-02, FND-ASSET-07: any non-empty fault set fails, reports every faulty path, and leaves the destination byte-identical',
    () => {
      fc.assert(
        fc.property(faultyScenarioArb, ({ tree, faults, noise }) => {
          const root = newTmpDir();
          try {
            const src = path.join(root, 'build-assets');
            const dest = path.join(root, 'client');
            buildSource(src, tree);
            applyFaults(src, tree, faults);
            seedDestination(dest, noise);

            const before = snapshot(dest);
            const report = restoreAssets({ sourceRoot: src, destRoot: dest });
            const after = snapshot(dest);

            expect(report.ok).toBe(false);
            expect(report.verified).toBe(0);
            expect(after).toEqual(before);

            const expected = expectedProblems(src, tree, faults);
            expect(sorted(report.missing)).toEqual(expected.missing);
            expect(sorted(report.mismatched)).toEqual(expected.mismatched);
            expect(sorted(report.unlisted)).toEqual(expected.unlisted);
          } finally {
            fs.rmSync(root, { recursive: true, force: true });
          }
        }),
        { numRuns: NUM_RUNS },
      );
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'FND-ASSET-02, FND-ASSET-07: the same valid trees with no faults restore every listed file and report ok',
    () => {
      fc.assert(
        fc.property(
          treeArb.chain((tree) => noiseArb(tree).map((noise) => ({ tree, noise }))),
          ({ tree, noise }) => {
            const root = newTmpDir();
            try {
              const src = path.join(root, 'build-assets');
              const dest = path.join(root, 'client');
              buildSource(src, tree);
              seedDestination(dest, noise);

              const before = snapshot(dest);
              const report = restoreAssets({ sourceRoot: src, destRoot: dest });

              expect(report.ok).toBe(true);
              expect(report.verified).toBe(tree.listed.length);
              expect(report.missing).toEqual([]);
              expect(report.mismatched).toEqual([]);
              expect(report.unlisted).toEqual([]);
              expect(snapshot(dest)).not.toEqual(before);
              for (const item of tree.listed) {
                const copied = fs.readFileSync(osPath(dest, destRelOf(item.rel)));
                expect(copied.equals(Buffer.from(item.bytes))).toBe(true);
              }
            } finally {
              fs.rmSync(root, { recursive: true, force: true });
            }
          },
        ),
        { numRuns: NUM_RUNS },
      );
    },
    TEST_TIMEOUT_MS,
  );

  it('FND-ASSET-02, FND-ASSET-07: a fixed tree reports each fault path and copies nothing, while the clean tree restores', () => {
    const tree: Tree = {
      listed: [
        { rel: 'runtime/public/models/a.bin', folder: 'runtime/public', bytes: Buffer.from([1, 2, 3]) },
        { rel: 'runtime/public/notes.txt', folder: 'runtime/public', bytes: Buffer.from('notes\n') },
        { rel: 'runtime/client-assets/mark.svg', folder: 'runtime/client-assets', bytes: Buffer.from('<svg/>') },
      ],
      decoys: [{ rel: 'pipeline/convert.py', bytes: Buffer.from('print(1)\n') }],
    };
    const noise: Noise[] = [{ rel: 'public/notes.txt', bytes: Buffer.from('old') }];

    const clean = newTmpDir();
    const cleanSrc = path.join(clean, 'build-assets');
    const cleanDest = path.join(clean, 'client');
    buildSource(cleanSrc, tree);
    seedDestination(cleanDest, noise);
    const cleanReport = restoreAssets({ sourceRoot: cleanSrc, destRoot: cleanDest });
    expect(cleanReport.ok).toBe(true);
    expect(cleanReport.verified).toBe(3);

    const faulty = newTmpDir();
    const src = path.join(faulty, 'build-assets');
    const dest = path.join(faulty, 'client');
    buildSource(src, tree);
    fs.rmSync(osPath(src, 'runtime/public/notes.txt'));
    writeFileAt(src, 'runtime/client-assets/mark.svg', Buffer.from('<svg/>!'));
    writeFileAt(src, 'runtime/client-assets/extra.png', Buffer.from([9]));
    seedDestination(dest, noise);

    const before = snapshot(dest);
    const report = restoreAssets({ sourceRoot: src, destRoot: dest });
    expect(report.ok).toBe(false);
    expect(report.verified).toBe(0);
    expect(report.missing).toEqual([osPath(src, 'runtime/public/notes.txt')]);
    expect(report.mismatched).toEqual([osPath(src, 'runtime/client-assets/mark.svg')]);
    expect(report.unlisted).toEqual([osPath(src, 'runtime/client-assets/extra.png')]);
    expect(snapshot(dest)).toEqual(before);
  });
});
