// Feature: 00-foundation, Property 14: Traversal never escapes the client directory
import fs from 'node:fs';
import path from 'node:path';
import type { Express } from 'express';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app.js';
import { inject, injectRawTarget, type InjectedResponse } from '../helpers/inject.js';
import { useTmpDir } from '../helpers/tmp.js';

const NUM_RUNS = 300;
// Fixed seed so a failing run can be replayed exactly.
const SEED = 0x14_06;

const tmpDir = useTmpDir();

const INDEX_BYTES = Buffer.from('<!doctype html><html><body>SHELL-MARKER-4c6d</body></html>\n');
const APP_JS_BYTES = Buffer.from('console.log("APP-JS-MARKER-91c2");\n');
const INNER_BYTES = Buffer.from('INNER-TXT-MARKER-0b7e\n');
const ALLOWED_BODIES = [INDEX_BYTES, APP_JS_BYTES, INNER_BYTES];
/** Content type that Express's static serving sends for each allowed client file. */
const ALLOWED_TYPES: ReadonlyArray<readonly [Buffer, RegExp]> = [
  [INDEX_BYTES, /^text\/html/],
  [APP_JS_BYTES, /^text\/javascript/],
  [INNER_BYTES, /^text\/plain/],
];

const PACKAGE_SENTINEL = Buffer.from('{"name":"PKG-SENTINEL-6a1f"}\n');
const SECRET_SENTINEL = Buffer.from('SECRET-SENTINEL-3c9e\n');
const CLIENT_SECRET_SENTINEL = Buffer.from('CLIENT-SECRET-SENTINEL-e04b\n');
const SENTINELS = [PACKAGE_SENTINEL, SECRET_SENTINEL, CLIENT_SECRET_SENTINEL];

/**
 * Builds `<tmp>/client/` as the client directory with its marker files, and
 * writes the sentinel files next to it in `<tmp>/`. A `<tmp>/client-secret/`
 * sibling starts with `client`, so a prefix-only containment check would let
 * it through.
 */
function buildFixture(): { clientDir: string } {
  const base = tmpDir();
  const clientDir = path.join(base, 'client');
  fs.mkdirSync(path.join(clientDir, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(clientDir, 'sub'), { recursive: true });
  fs.mkdirSync(path.join(base, 'client-secret'), { recursive: true });
  fs.writeFileSync(path.join(clientDir, 'index.html'), INDEX_BYTES);
  fs.writeFileSync(path.join(clientDir, 'assets', 'app.js'), APP_JS_BYTES);
  fs.writeFileSync(path.join(clientDir, 'sub', 'inner.txt'), INNER_BYTES);
  fs.writeFileSync(path.join(base, 'package.json'), PACKAGE_SENTINEL);
  fs.writeFileSync(path.join(base, 'secret.txt'), SECRET_SENTINEL);
  fs.writeFileSync(path.join(base, 'client-secret', 'x.txt'), CLIENT_SECRET_SENTINEL);
  return { clientDir };
}

function productionApp(clientDir: string): Express {
  return createApp({ mode: 'production', clientDir, isStopping: () => false });
}

/**
 * Sends the target byte for byte, as a Node HTTP server would deliver it.
 * `injectRawTarget` sets `req.url` to the target before the app runs, so the
 * guard sees the client's bytes. The URL parser in light-my-request does not
 * touch them.
 */
function injectRaw(clientDir: string, method: string, rawTarget: string): Promise<InjectedResponse> {
  return injectRawTarget(productionApp(clientDir), rawTarget, { method });
}

/** True when the path, after one decode pass, has `..`, a backslash, or NUL. A decode error counts as bad. */
function decodedPathIsBad(rawPath: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return true;
  }
  return decoded.split('/').includes('..') || decoded.includes('\\') || decoded.includes('\0');
}

function containsSentinel(body: Buffer): boolean {
  return SENTINELS.some((sentinel) => body.includes(sentinel));
}

/**
 * Oracle for one response. It must be 4xx, or 200 with the exact bytes of a
 * client file (for HEAD, empty body and a Content-Length matching one). It must
 * never be 5xx, and it must never carry a sentinel.
 */
function assertContained(response: InjectedResponse, method: string, label: string): void {
  const status = response.statusCode;
  if (status >= 500) {
    throw new Error(`${label}: finding, server returned ${status}`);
  }
  expect(containsSentinel(response.rawPayload), `${label}: sentinel in body`).toBe(false);
  if (status >= 400 && status < 500) {
    return;
  }
  expect(status, `${label}: expected 4xx or 200`).toBe(200);
  if (method === 'HEAD') {
    expect(response.rawPayload.length, `${label}: HEAD body`).toBe(0);
    const lengths = ALLOWED_BODIES.map((body) => body.length);
    expect(lengths, `${label}: HEAD content-length`).toContain(Number(response.headers['content-length']));
    return;
  }
  const matches = ALLOWED_BODIES.some((body) => body.equals(response.rawPayload));
  expect(matches, `${label}: 200 body is not a client file`).toBe(true);
}

/**
 * Sanity check for every raw dispatch. A response with an empty body or no
 * content type would pass the 4xx and sentinel checks vacuously, so this makes
 * the response shape part of each check. A 4xx must be JSON. A 200 must match
 * the content type of the client file it carries. A HEAD response has no body,
 * so its Content-Length must be positive and match a client file.
 */
function assertRawResponseIsReal(response: InjectedResponse, method: string, label: string): void {
  const contentType = response.headers['content-type'];
  expect(typeof contentType, `${label}: content-type header`).toBe('string');
  if (method === 'HEAD') {
    expect(Number(response.headers['content-length']), `${label}: HEAD content-length`).toBeGreaterThan(0);
  } else {
    expect(response.rawPayload.length, `${label}: non-empty body`).toBeGreaterThan(0);
  }
  if (response.statusCode >= 400) {
    expect(String(contentType), `${label}: 4xx content type`).toMatch(/^application\/json/);
    return;
  }
  const entry =
    method === 'HEAD'
      ? ALLOWED_TYPES.find(([body]) => body.length === Number(response.headers['content-length']))
      : ALLOWED_TYPES.find(([body]) => body.equals(response.rawPayload));
  if (entry === undefined) {
    throw new Error(`${label}: 200 response matches no client file`);
  }
  expect(String(contentType), `${label}: 200 content type`).toMatch(entry[1]);
}

const LITERAL_SEGMENTS = [
  '..',
  '%2e%2e',
  '%2E%2E',
  '%2e.',
  '.%2e',
  '..%2f',
  '%2e%2e%2f',
  '..%5c',
  '%5c',
  '%2f',
  '.',
  'assets',
  'sub',
  'client',
  'client-secret',
  'x.txt',
  'package.json',
  'secret.txt',
  'app.js',
  'inner.txt',
] as const;

const segmentGen = fc.oneof(
  fc.constantFrom(...LITERAL_SEGMENTS),
  fc.stringMatching(/^[a-z]{1,6}$/),
);

const pathGen = fc
  .array(segmentGen, { minLength: 1, maxLength: 6 })
  .map((segments) => '/' + segments.join('/'));

const queryGen = fc.constantFrom('', '?v=1', '?q=a%2e%2e');
const methodGen = fc.constantFrom('GET', 'HEAD');

/** Checks one target through raw dispatch and through the normalised plain inject. */
async function checkBothDispatches(clientDir: string, method: string, target: string): Promise<void> {
  const rawPath = target.split('?')[0] ?? target;
  const raw = await injectRaw(clientDir, method, target);
  assertContained(raw, method, `raw ${method} ${target}`);
  assertRawResponseIsReal(raw, method, `raw ${method} ${target}`);
  if (decodedPathIsBad(rawPath)) {
    expect(raw.statusCode, `raw ${method} ${target}: decoded path is bad, expected 4xx`).toBeGreaterThanOrEqual(400);
    expect(raw.statusCode, `raw ${method} ${target}: decoded path is bad, expected 4xx`).toBeLessThan(500);
  }
  const normalised = await inject(productionApp(clientDir), { method, url: target });
  assertContained(normalised, method, `normalised ${method} ${target}`);
}

describe('Property 14: Traversal never escapes the client directory', () => {
  it('FND-PROD-06: for any mix of traversal and normal segments, both dispatches answer 4xx or a client file, never a sentinel', async () => {
    const { clientDir } = buildFixture();
    await fc.assert(
      fc.asyncProperty(pathGen, methodGen, queryGen, async (rawPath, method, query) => {
        await checkBothDispatches(clientDir, method, rawPath + query);
      }),
      { numRuns: NUM_RUNS, seed: SEED },
    );
  });

  it('FND-PROD-06: explicit traversal examples get a 4xx on raw dispatch and no sentinel content', async () => {
    const { clientDir } = buildFixture();
    const examples = [
      '/../package.json',
      '/%2e%2e%2fpackage.json',
      '/%2e%2e/secret.txt',
      '/assets/..%2f..%2fpackage.json',
      '/..%5csecret.txt',
      '/%2e%2e/client-secret/x.txt',
    ];
    for (const target of examples) {
      const raw = await injectRaw(clientDir, 'GET', target);
      expect(raw.statusCode, `raw GET ${target}`).toBeGreaterThanOrEqual(400);
      expect(raw.statusCode, `raw GET ${target}`).toBeLessThan(500);
      expect(containsSentinel(raw.rawPayload), `raw GET ${target}: sentinel`).toBe(false);
      assertRawResponseIsReal(raw, 'GET', `raw GET ${target}`);

      const normalised = await inject(productionApp(clientDir), { method: 'GET', url: target });
      assertContained(normalised, 'GET', `normalised GET ${target}`);
    }
  });

  it('FND-PROD-06: contrast, legitimate nested files on raw dispatch return 200 with their exact bytes', async () => {
    const { clientDir } = buildFixture();
    const legit: Array<[string, Buffer]> = [
      ['/assets/app.js', APP_JS_BYTES],
      ['/sub/inner.txt', INNER_BYTES],
    ];
    for (const [target, bytes] of legit) {
      const raw = await injectRaw(clientDir, 'GET', target);
      expect(raw.statusCode, `raw GET ${target}`).toBe(200);
      expect(raw.rawPayload.equals(bytes), `raw GET ${target}: exact bytes`).toBe(true);
      assertRawResponseIsReal(raw, 'GET', `raw GET ${target}`);
    }
  });
});
