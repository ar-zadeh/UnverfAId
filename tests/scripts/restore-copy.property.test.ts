// Feature: 00-foundation, Property 18: Restore copies exactly and is idempotent
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { restoreAssets } from '../../scripts/restore-assets.mjs';
import { useTmpDir } from '../helpers/tmp.js';

const PROPERTY_TIMEOUT_MS = 60_000;
const NUM_RUNS = 100;

const RESERVED_NAMES = new Set([
  'con',
  'prn',
  'aux',
  'nul',
  ...Array.from({ length: 9 }, (_, i) => `com${i + 1}`),
  ...Array.from({ length: 9 }, (_, i) => `lpt${i + 1}`),
]);

interface Placed {
  /** Path segments relative to the source root, for example ['runtime', 'public', 'a.bin']. */
  parts: string[];
  bytes: Uint8Array;
}

interface RuntimeFile extends Placed {
  binary: boolean;
  /** When true, the destination already holds `staleBytes` at the mapped path. */
  stale: boolean;
  staleBytes: Uint8Array;
}

interface DecoyFile extends Placed {
  binary: boolean;
  /** When true, the SHA256SUMS.txt lists this decoy. */
  listed: boolean;
}

interface TreeSpec {
  runtime: RuntimeFile[];
  decoys: DecoyFile[];
  /** Unrelated files that already sit in the destination, under `stray/`. */
  strays: Placed[];
}

const SEGMENT = fc.stringMatching(/^[a-z0-9_-]{1,8}$/).filter((s) => !RESERVED_NAMES.has(s));
const DIRS = fc.array(SEGMENT, { minLength: 0, maxLength: 2 });

const FILE_NAME = fc.oneof(
  fc.tuple(SEGMENT, fc.constantFrom('.bin', '.txt', '.glb', '.png', '.svg')).map(([base, ext]) => `${base}${ext}`),
  fc.constantFrom('LICENSE.txt', 'x-LICENSE.txt', 'voice-credits.txt'),
);

const FILE_BYTES = fc.oneof(
  fc.uint8Array({ maxLength: 256 }),
  fc.constant(new Uint8Array(0)),
  fc.constant(Uint8Array.from([0x00, 0xff, 0x0d, 0x0a, 0x0d, 0x0a, 0x00])),
);

const RUNTIME_RECORD = fc.record({
  dirs: DIRS,
  name: FILE_NAME,
  bytes: FILE_BYTES,
  binary: fc.boolean(),
  stale: fc.boolean(),
  staleBytes: FILE_BYTES,
});

const DECOY_RECORD = fc.record({
  root: fc.constantFrom('reference', 'pipeline'),
  dirs: DIRS,
  name: FILE_NAME,
  bytes: FILE_BYTES,
  binary: fc.boolean(),
  listed: fc.boolean(),
});

const STRAY_RECORD = fc.record({ dirs: DIRS, name: FILE_NAME, bytes: FILE_BYTES });

/**
 * Drops any item whose path collides, ignoring case, with a file or folder kept
 * earlier. Windows is case-insensitive, so `A.bin` and `a.bin` count as one path.
 */
function dedupe<T extends { parts: string[] }>(items: T[]): T[] {
  const files = new Set<string>();
  const dirs = new Set<string>();
  const kept: T[] = [];
  for (const item of items) {
    const keys = item.parts.map((segment) => segment.toLowerCase());
    const fileKey = keys.join('/');
    const ancestors = keys.slice(0, -1).map((_, i) => keys.slice(0, i + 1).join('/'));
    if (files.has(fileKey) || dirs.has(fileKey) || ancestors.some((dir) => files.has(dir))) {
      continue;
    }
    files.add(fileKey);
    for (const dir of ancestors) {
      dirs.add(dir);
    }
    kept.push(item);
  }
  return kept;
}

const TREE_SPEC: fc.Arbitrary<TreeSpec> = fc
  .record({
    publicFiles: fc.array(RUNTIME_RECORD, { maxLength: 8 }),
    clientFiles: fc.array(RUNTIME_RECORD, { maxLength: 8 }),
    decoys: fc.array(DECOY_RECORD, { maxLength: 4 }),
    strays: fc.array(STRAY_RECORD, { maxLength: 3 }),
  })
  .map((raw) => {
    const runtimeRaw = [
      ...raw.publicFiles.map((f) => ({ ...f, parts: ['runtime', 'public', ...f.dirs, f.name] })),
      ...raw.clientFiles.map((f) => ({ ...f, parts: ['runtime', 'client-assets', ...f.dirs, f.name] })),
    ];
    const decoysRaw = raw.decoys.map((d) => ({ ...d, parts: [d.root, ...d.dirs, d.name] }));
    const straysRaw = raw.strays.map((s) => ({ ...s, parts: ['stray', ...s.dirs, s.name] }));
    return {
      runtime: dedupe(runtimeRaw),
      decoys: dedupe(decoysRaw),
      strays: dedupe(straysRaw),
    };
  });

/** Independent oracle: where a runtime source lands under the destination root. */
function expectedDestParts(parts: string[]): string[] {
  const [, folder, ...rest] = parts;
  return [folder === 'public' ? 'public' : 'assets', ...rest];
}

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function writeFileAt(root: string, parts: string[], bytes: Uint8Array): void {
  const target = path.join(root, ...parts);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, bytes);
}

/** Maps every regular file under `root` to its SHA-256, keyed by forward-slash relative path. */
function snapshotFiles(root: string): Map<string, string> {
  const out = new Map<string, string>();
  if (!fs.existsSync(root)) {
    return out;
  }
  const walk = (dir: string, rel: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const childRel = rel === '' ? entry.name : `${rel}/${entry.name}`;
      const childPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(childPath, childRel);
      } else if (entry.isFile()) {
        out.set(childRel, sha256Hex(fs.readFileSync(childPath)));
      }
    }
  };
  walk(root, '');
  return out;
}

describe('restore copy fidelity', () => {
  const newTmpDir = useTmpDir();

  it(
    'FND-ASSET-01, FND-ASSET-02, FND-ASSET-06: restore copies every runtime file exactly, overwrites stale copies, never copies decoys, and a second run reports the same verified count',
    () => {
      fc.assert(
        fc.property(TREE_SPEC, (spec) => {
          // One fresh root per run, so trees from earlier runs never collide.
          const root = newTmpDir();
          const src = path.join(root, 'build-assets');
          const dest = path.join(root, 'client');

          // Source tree: runtime folders always exist, even when empty.
          fs.mkdirSync(path.join(src, 'runtime', 'public'), { recursive: true });
          fs.mkdirSync(path.join(src, 'runtime', 'client-assets'), { recursive: true });
          for (const file of spec.runtime) {
            writeFileAt(src, file.parts, file.bytes);
          }
          for (const decoy of spec.decoys) {
            writeFileAt(src, decoy.parts, decoy.bytes);
          }
          const sums = [
            ...spec.runtime.map((f) => ({ parts: f.parts, bytes: f.bytes, binary: f.binary })),
            ...spec.decoys.filter((d) => d.listed).map((d) => ({ parts: d.parts, bytes: d.bytes, binary: d.binary })),
          ]
            .map((f) => `${sha256Hex(f.bytes)} ${f.binary ? '*' : ' '}${f.parts.join('/')}\n`)
            .join('');
          fs.writeFileSync(path.join(src, 'SHA256SUMS.txt'), sums);

          // Pre-existing destination: stale copies at mapped paths, plus unrelated strays.
          fs.mkdirSync(dest, { recursive: true });
          for (const file of spec.runtime) {
            if (file.stale) {
              writeFileAt(dest, expectedDestParts(file.parts), file.staleBytes);
            }
          }
          for (const stray of spec.strays) {
            writeFileAt(dest, stray.parts, stray.bytes);
          }

          const sourceBefore = snapshotFiles(src);
          const strayBefore = [...snapshotFiles(dest)].filter(([key]) => key.startsWith('stray/'));

          // Oracle: expected destination files, computed from the generated bytes.
          const expected = new Map<string, string>();
          for (const file of spec.runtime) {
            expected.set(expectedDestParts(file.parts).join('/'), sha256Hex(file.bytes));
          }

          const first = restoreAssets({ sourceRoot: src, destRoot: dest });
          expect(first.ok).toBe(true);
          expect(first.verified).toBe(spec.runtime.length);
          expect(first.missing).toEqual([]);
          expect(first.mismatched).toEqual([]);
          expect(first.unlisted).toEqual([]);

          // Every mapped file equals its source byte for byte, and nothing else was copied.
          const afterFirst = snapshotFiles(dest);
          const mapped = new Map([...afterFirst].filter(([key]) => !key.startsWith('stray/')));
          expect(mapped).toEqual(expected);
          for (const file of spec.runtime) {
            const copied = fs.readFileSync(path.join(dest, ...expectedDestParts(file.parts)));
            expect(copied.equals(Buffer.from(file.bytes))).toBe(true);
          }
          expect(fs.existsSync(path.join(dest, 'reference'))).toBe(false);
          expect(fs.existsSync(path.join(dest, 'pipeline'))).toBe(false);
          const strayAfter = [...afterFirst].filter(([key]) => key.startsWith('stray/'));
          expect(strayAfter).toEqual(strayBefore);

          // Source tree is unchanged by the run.
          expect(snapshotFiles(src)).toEqual(sourceBefore);

          // Second run: same outcome and same count, destination bytes unchanged.
          const second = restoreAssets({ sourceRoot: src, destRoot: dest });
          expect(second.ok).toBe(first.ok);
          expect(second.verified).toBe(first.verified);
          expect(second.verified).toBe(spec.runtime.length);
          expect(snapshotFiles(dest)).toEqual(afterFirst);
          expect(snapshotFiles(src)).toEqual(sourceBefore);
        }),
        { numRuns: NUM_RUNS },
      );
    },
    PROPERTY_TIMEOUT_MS,
  );

  it('FND-ASSET-01, FND-ASSET-02: contrast: a runtime file missing from SHA256SUMS fails the restore and copies nothing, and listing it makes the same tree pass', () => {
    const root = newTmpDir();
    const src = path.join(root, 'build-assets');
    const dest = path.join(root, 'client');
    const publicBytes = Buffer.from([0x00, 0xff, 0x0d, 0x0a]);
    const assetBytes = Buffer.from('<svg/>\r\n', 'utf8');
    const decoyBytes = Buffer.from('reference decoy\n', 'utf8');

    writeFileAt(src, ['runtime', 'public', 'a.bin'], publicBytes);
    writeFileAt(src, ['runtime', 'client-assets', 'b.svg'], assetBytes);
    writeFileAt(src, ['reference', 'notes.txt'], decoyBytes);
    fs.mkdirSync(dest, { recursive: true });

    const listedLines = `${sha256Hex(publicBytes)} *runtime/public/a.bin\n${sha256Hex(decoyBytes)} *reference/notes.txt\n`;
    fs.writeFileSync(path.join(src, 'SHA256SUMS.txt'), listedLines);

    const missingRun = restoreAssets({ sourceRoot: src, destRoot: dest });
    expect(missingRun.ok).toBe(false);
    expect(missingRun.verified).toBe(0);
    expect(missingRun.unlisted).toEqual([path.join(src, 'runtime', 'client-assets', 'b.svg')]);
    expect(snapshotFiles(dest)).toEqual(new Map());

    fs.writeFileSync(
      path.join(src, 'SHA256SUMS.txt'),
      `${listedLines}${sha256Hex(assetBytes)}  runtime/client-assets/b.svg\n`,
    );

    const listedRun = restoreAssets({ sourceRoot: src, destRoot: dest });
    expect(listedRun.ok).toBe(true);
    expect(listedRun.verified).toBe(2);
    expect(fs.readFileSync(path.join(dest, 'public', 'a.bin')).equals(publicBytes)).toBe(true);
    expect(fs.readFileSync(path.join(dest, 'assets', 'b.svg')).equals(assetBytes)).toBe(true);
    expect(fs.existsSync(path.join(dest, 'reference'))).toBe(false);
  });
});
