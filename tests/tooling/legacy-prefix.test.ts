import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { cleanChildEnv } from '../helpers/env.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const GIT_TIMEOUT_MS = 30_000;

// Built at runtime so this file never contains the legacy prefix literally.
const LEGACY_PREFIX = ['docs', 'build', ''].join('/');

// Files that are binary by extension are skipped before any read.
const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.glb', '.gltf', '.blend', '.blend1',
  '.mp3', '.ogg', '.wav', '.woff', '.woff2', '.ttf', '.zip', '.pdf',
]);

const BINARY_SNIFF_BYTES = 8192;

interface Hit {
  path: string;
  line: number;
}

/** Finds `needle` in `text` and returns one entry per matching line (1-based line numbers). */
function findLines(text: string, needle: string): number[] {
  const lines: number[] = [];
  text.split(/\r?\n/).forEach((line, index) => {
    if (line.includes(needle)) {
      lines.push(index + 1);
    }
  });
  return lines;
}

function runGitList(): Promise<string> {
  const env = cleanChildEnv();
  return new Promise<string>((resolve, reject) => {
    const child = spawn('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: ROOT,
      env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const timer = setTimeout(() => child.kill(), GIT_TIMEOUT_MS);
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`git ls-files exited ${code}: ${Buffer.concat(stderr).toString('utf8')}`));
        return;
      }
      resolve(Buffer.concat(stdout).toString('utf8'));
    });
  });
}

/** Tracked and untracked-but-not-ignored paths, relative to the Project root, with forward slashes. */
async function listCandidatePaths(): Promise<string[]> {
  const output = await runGitList();
  return output
    .split('\0')
    .filter((entry) => entry.length > 0)
    .map((entry) => entry.split(path.sep).join('/'));
}

function isOutsideBuild(relative: string): boolean {
  return !relative.startsWith('build/');
}

function isBinary(buffer: Buffer): boolean {
  return buffer.subarray(0, BINARY_SNIFF_BYTES).includes(0);
}

/**
 * Reads each path that exists on disk, skips binaries, and returns the lines that
 * contain `needle`. Paths that no longer exist (deleted but still in the index) are skipped.
 */
function scanPaths(paths: readonly string[], needle: string): { hits: Hit[]; scanned: string[] } {
  const hits: Hit[] = [];
  const scanned: string[] = [];
  for (const relative of paths) {
    if (BINARY_EXTENSIONS.has(path.extname(relative).toLowerCase())) {
      continue;
    }
    const absolute = path.join(ROOT, relative);
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) {
      continue;
    }
    const buffer = fs.readFileSync(absolute);
    if (isBinary(buffer)) {
      continue;
    }
    scanned.push(relative);
    for (const line of findLines(buffer.toString('utf8'), needle)) {
      hits.push({ path: relative, line });
    }
  }
  return { hits, scanned };
}

function formatHits(hits: readonly Hit[]): string {
  return hits.map((hit) => `${hit.path}:${hit.line}`).join('\n');
}

describe('FND-REPO-03: the legacy brief prefix is absent outside build/', () => {
  it('FND-REPO-03: no tracked or untracked-not-ignored file outside build/ contains the legacy prefix', async () => {
    const candidates = (await listCandidatePaths()).filter(isOutsideBuild);
    const { hits, scanned } = scanPaths(candidates, LEGACY_PREFIX);

    // The scan must reach the spec documents, or a zero-hit result proves nothing.
    expect(scanned).toContain('.kiro/specs/00-foundation/requirements.md');
    expect(scanned).toContain('.kiro/specs/00-foundation/design.md');

    expect(formatHits(hits)).toBe('');
  });

  it('FND-REPO-03: the search finds the prefix in an in-memory string that contains it', () => {
    const sample = 'see ' + LEGACY_PREFIX + 'README.md';
    expect(findLines(sample, LEGACY_PREFIX)).toEqual([1]);
  });

  it('FND-REPO-03: the search does not match the correct mapping or a bare docs/building path', () => {
    expect(findLines('see build/README.md', LEGACY_PREFIX)).toEqual([]);
    expect(findLines('docs/building', LEGACY_PREFIX)).toEqual([]);
  });

  it('FND-REPO-07: the same search finds the prefix in real build/ data, proving it works on real files', async () => {
    const all = await listCandidatePaths();
    const buildPaths = all.filter((relative) => relative.startsWith('build/'));
    const { hits } = scanPaths(buildPaths, LEGACY_PREFIX);

    // FND-REPO-07 says some build/ files contain the prefix. If none does, this contrast
    // cannot be shown, so the test fails rather than passing silently.
    expect(hits.length, 'at least one build/ file should contain the legacy prefix').toBeGreaterThan(0);
  });

  it('FND-REPO-07: build/ is excluded from the scanned set', async () => {
    const candidates = (await listCandidatePaths()).filter(isOutsideBuild);
    expect(candidates.some((relative) => relative.startsWith('build/'))).toBe(false);
  });
});
