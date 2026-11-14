#!/usr/bin/env node
// Asset_Restore: copies the runtime assets listed in build/assets/SHA256SUMS.txt
// into src/client, then verifies every copy by SHA-256. Node built-ins only.
// Run from the Project root with: node scripts/restore-assets.mjs

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_SOURCE_ROOT = path.join(PROJECT_ROOT, 'build', 'assets');
const DEFAULT_DEST_ROOT = path.join(PROJECT_ROOT, 'src', 'client');

const SUMS_FILE_NAME = 'SHA256SUMS.txt';
const SUMS_LINE_PATTERN = /^([0-9a-fA-F]{64}) ([ *])(.*)$/;

/**
 * Each source prefix (relative to the source root) and the destination prefix
 * (relative to the destination root) it is copied to. Both use forward slashes.
 */
const MAPPINGS = [
  { source: 'runtime/public/', dest: 'public/' },
  { source: 'runtime/client-assets/', dest: 'assets/' },
];

/**
 * @typedef {object} RestoreReport
 * @property {boolean} ok True when nothing is missing, mismatched, or unlisted.
 * @property {number} verified Number of destination files whose hash matched.
 * @property {string[]} missing Paths of listed or enumerated items that do not exist.
 * @property {string[]} mismatched Paths whose SHA-256 differs from the listed value.
 * @property {string[]} unlisted Source files that have no SHA256SUMS entry.
 */

/**
 * @param {string} dirPath
 * @returns {boolean}
 */
function isDirectory(dirPath) {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

/**
 * @param {string} filePath
 * @returns {boolean}
 */
function isRegularFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/**
 * Returns the lowercase SHA-256 hex digest, or null when the file cannot be read.
 * @param {string} filePath
 * @returns {string | null}
 */
function sha256OrNull(filePath) {
  try {
    return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  } catch {
    return null;
  }
}

/**
 * Maps a forward-slash path relative to a root onto the local OS path.
 * @param {string} root
 * @param {string} relPath
 * @returns {string}
 */
function toOsPath(root, relPath) {
  return path.join(root, ...relPath.split('/'));
}

/**
 * Lists every regular file below `dirPath` as a forward-slash path that starts
 * with `relPrefix`.
 * @param {string} dirPath
 * @param {string} relPrefix
 * @returns {string[]}
 */
function listFiles(dirPath, relPrefix) {
  if (!isDirectory(dirPath)) {
    return [];
  }
  /** @type {string[]} */
  const found = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const childPath = path.join(dirPath, entry.name);
    const childRel = `${relPrefix}/${entry.name}`;
    if (entry.isDirectory()) {
      found.push(...listFiles(childPath, childRel));
    } else if (entry.isFile()) {
      found.push(childRel);
    }
  }
  return found;
}

/**
 * Decodes the body of a backslash-escaped sha256sum line. Only `\\` and `\n`
 * are valid escapes.
 * @param {string} raw
 * @param {string} label
 * @param {number} lineNo
 * @returns {string}
 */
function unescapePath(raw, label, lineNo) {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw.charAt(i);
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = raw.charAt(i + 1);
    if (next === '\\') {
      out += '\\';
    } else if (next === 'n') {
      out += '\n';
    } else {
      throw new Error(`${label} line ${lineNo} is malformed: invalid escape in path`);
    }
    i += 1;
  }
  return out;
}

/**
 * Rejects absolute paths, drive letters, and any `.`, `..`, or empty segment.
 * Both separators are checked, so a Windows-style `..\` cannot slip through.
 * @param {string} entryPath
 * @param {string} label
 * @param {number} lineNo
 */
function validateEntryPath(entryPath, label, lineNo) {
  const fail = (/** @type {string} */ reason) => {
    throw new Error(`${label} line ${lineNo} is malformed: ${reason}`);
  };
  if (entryPath === '') {
    fail('empty path');
  }
  if (entryPath.startsWith('/') || entryPath.startsWith('\\') || /^[A-Za-z]:/.test(entryPath)) {
    fail('absolute path');
  }
  for (const segment of entryPath.split(/[\\/]/)) {
    if (segment === '' || segment === '.' || segment === '..') {
      fail('path has an empty, "." or ".." segment');
    }
  }
}

/**
 * Parses SHA256SUMS.txt content. Each line is `<64 hex><space><' ' or '*'><path>`.
 * A line that starts with a backslash uses sha256sum escaping for its path.
 * Malformed lines and duplicate paths throw, because the file is then untrusted.
 * @param {string} text
 * @param {string} label Name of the file, used in error messages.
 * @returns {Map<string, string>} Entry path (forward slashes) to lowercase hex digest.
 */
export function parseSums(text, label = SUMS_FILE_NAME) {
  /** @type {Map<string, string>} */
  const entries = new Map();
  const lines = text.replace(/^\uFEFF/, '').split('\n');
  lines.forEach((rawLine, index) => {
    const lineNo = index + 1;
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line === '') {
      return;
    }
    const escaped = line.startsWith('\\');
    const body = escaped ? line.slice(1) : line;
    const match = SUMS_LINE_PATTERN.exec(body);
    if (match === null) {
      throw new Error(`${label} line ${lineNo} is malformed: expected 64 hex digits, a space, a space or '*' marker, then a path`);
    }
    const digest = match[1].toLowerCase();
    const entryPath = escaped ? unescapePath(match[3], label, lineNo) : match[3];
    validateEntryPath(entryPath, label, lineNo);
    if (entries.has(entryPath)) {
      throw new Error(`${label} line ${lineNo} is malformed: duplicate entry for ${entryPath}`);
    }
    entries.set(entryPath, digest);
  });
  return entries;
}

/**
 * Maps a source entry path (for example `runtime/public/voice-credits.txt`) to
 * its destination path relative to the destination root.
 * @param {string} relPath
 * @returns {string}
 */
function mapDestination(relPath) {
  for (const mapping of MAPPINGS) {
    if (relPath.startsWith(mapping.source)) {
      return mapping.dest + relPath.slice(mapping.source.length);
    }
  }
  throw new Error(`no destination mapping for ${relPath}`);
}

/**
 * Refuses a destination inside the source root, so the source tree is never written.
 * @param {string} sourceRoot Absolute source root.
 * @param {string} destRoot Absolute destination root.
 */
function assertDestOutsideSource(sourceRoot, destRoot) {
  const rel = path.relative(sourceRoot, destRoot);
  const insideOrSame =
    rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${path.sep}`));
  if (insideOrSame) {
    throw new Error(`destination ${destRoot} must not be inside the source root ${sourceRoot}`);
  }
}

/**
 * Restores the runtime assets. Runs four steps: preflight, copy, verify, report.
 * Preflight failures copy nothing. This function never calls process.exit.
 * @param {{ sourceRoot: string, destRoot: string }} options
 * @returns {RestoreReport}
 */
export function restoreAssets({ sourceRoot, destRoot }) {
  const src = path.resolve(sourceRoot);
  const dest = path.resolve(destRoot);
  assertDestOutsideSource(src, dest);

  /** @type {RestoreReport} */
  const report = { ok: false, verified: 0, missing: [], mismatched: [], unlisted: [] };

  // 1. Preflight: every required source item must exist and match its hash.
  const publicDir = path.join(src, 'runtime', 'public');
  const clientAssetsDir = path.join(src, 'runtime', 'client-assets');
  const sumsPath = path.join(src, SUMS_FILE_NAME);
  for (const dir of [publicDir, clientAssetsDir]) {
    if (!isDirectory(dir)) {
      report.missing.push(dir);
    }
  }
  if (!isRegularFile(sumsPath)) {
    report.missing.push(sumsPath);
    return report;
  }

  let parsed;
  try {
    parsed = parseSums(fs.readFileSync(sumsPath, 'utf8'), sumsPath);
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error));
  }

  /** @type {Map<string, string>} */
  const selected = new Map();
  for (const [entryPath, digest] of parsed) {
    if (MAPPINGS.some((mapping) => entryPath.startsWith(mapping.source))) {
      selected.set(entryPath, digest);
    }
  }

  for (const [relPath, digest] of selected) {
    const sourceFile = toOsPath(src, relPath);
    const actual = sha256OrNull(sourceFile);
    if (actual === null) {
      report.missing.push(sourceFile);
    } else if (actual !== digest) {
      report.mismatched.push(sourceFile);
    }
  }

  const enumerated = [
    ...listFiles(publicDir, 'runtime/public'),
    ...listFiles(clientAssetsDir, 'runtime/client-assets'),
  ];
  for (const relPath of enumerated) {
    if (!selected.has(relPath)) {
      report.unlisted.push(toOsPath(src, relPath));
    }
  }

  if (report.missing.length > 0 || report.mismatched.length > 0 || report.unlisted.length > 0) {
    return report;
  }

  // 2. Copy: only the files listed under the two runtime folders are read.
  // A destination file that already matches its listed hash is left alone, so a repeat run is cheap.
  for (const [relPath, digest] of selected) {
    const target = toOsPath(dest, mapDestination(relPath));
    if (sha256OrNull(target) === digest) {
      continue;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(toOsPath(src, relPath), target);
  }

  // 3. Verify: every destination file must match the listed hash.
  let verified = 0;
  for (const [relPath, digest] of selected) {
    const target = toOsPath(dest, mapDestination(relPath));
    const actual = sha256OrNull(target);
    if (actual === null) {
      report.missing.push(target);
    } else if (actual !== digest) {
      report.mismatched.push(target);
    } else {
      verified += 1;
    }
  }

  // 4. Report.
  report.verified = verified;
  report.ok = report.missing.length === 0 && report.mismatched.length === 0;
  return report;
}

/**
 * @param {string[]} argv Arguments after the script name.
 * @returns {{ sourceRoot: string, destRoot: string, ifNeeded: boolean }}
 */
function parseArgs(argv) {
  const options = { sourceRoot: DEFAULT_SOURCE_ROOT, destRoot: DEFAULT_DEST_ROOT, ifNeeded: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--if-needed') {
      options.ifNeeded = true;
      continue;
    }
    const eq = arg.indexOf('=');
    const name = eq === -1 ? arg : arg.slice(0, eq);
    if (name !== '--source-root' && name !== '--dest-root') {
      throw new Error(`unknown argument: ${arg}`);
    }
    let value = eq === -1 ? argv[i + 1] : arg.slice(eq + 1);
    if (eq === -1) {
      i += 1;
    }
    if (value === undefined || value === '' || value.startsWith('--')) {
      throw new Error(`${name} needs a path`);
    }
    if (name === '--source-root') {
      options.sourceRoot = value;
    } else {
      options.destRoot = value;
    }
  }
  return options;
}

/**
 * CLI entry. Success prints the verified count to stdout. Failures print each
 * problem path to stderr and set a non-zero exit code.
 * @param {string[]} argv
 */
export function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`Asset restore: ${error instanceof Error ? error.message : String(error)}`);
    console.error('Usage: node scripts/restore-assets.mjs [--if-needed] [--source-root <dir>] [--dest-root <dir>]');
    process.exitCode = 2;
    return;
  }

  // --if-needed is for build scripts: without the asset source folder (a deployment that ships only the
  // built output) there is nothing to restore, and the build uses whatever is already in place.
  if (options.ifNeeded && !isRegularFile(path.join(path.resolve(options.sourceRoot), SUMS_FILE_NAME))) {
    console.warn(`Asset restore skipped: ${options.sourceRoot} has no ${SUMS_FILE_NAME}. Building with the assets already in place.`);
    process.exitCode = 0;
    return;
  }

  let report;
  try {
    report = restoreAssets({ sourceRoot: options.sourceRoot, destRoot: options.destRoot });
  } catch (error) {
    console.error(`Asset restore failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
    return;
  }

  if (report.ok) {
    console.log(`Verified ${report.verified} runtime asset files.`);
    process.exitCode = 0;
    return;
  }

  console.error('Asset restore failed. Problem paths:');
  for (const item of report.missing) {
    console.error(`  missing: ${item}`);
  }
  for (const item of report.mismatched) {
    console.error(`  mismatched: ${item}`);
  }
  for (const item of report.unlisted) {
    console.error(`  unlisted: ${item}`);
  }
  process.exitCode = 1;
}

/** True when this file was started directly, not imported. */
function isEntryPoint() {
  const entry = process.argv[1];
  if (entry === undefined || entry === '') {
    return false;
  }
  const expected = pathToFileURL(path.resolve(entry)).href;
  const actual = import.meta.url;
  return process.platform === 'win32'
    ? expected.toLowerCase() === actual.toLowerCase()
    : expected === actual;
}

if (isEntryPoint()) {
  main(process.argv.slice(2));
}
