// Feature: 00-foundation, Property 13: Production static routing matches the model
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app.js';
import { useTmpDir } from '../helpers/tmp.js';
import { inject, type InjectedResponse } from '../helpers/inject.js';

const TEST_TIMEOUT_MS = 60_000;
const NUM_RUNS = 100;
// Fixed seed so a failing run repeats with the same generated trees.
const SEED = 1313;

const INDEX_BYTES = Buffer.from(
  '<!doctype html><html><head><title>Shell</title></head><body>SHELL-MARKER-6b2e</body></html>\n',
);
const NOT_FOUND_BODY = '{"error":"not_found"}';
const HEALTH_OK_BODY = '{"status":"ok"}';

/**
 * Oracle written from the requirement table, not from app.ts. Each extension
 * lists the media types a correct server may send, without parameters.
 */
const EXPECTED_MEDIA_TYPES: Readonly<Record<string, readonly string[]>> = {
  '.html': ['text/html'],
  '.js': ['text/javascript', 'application/javascript'],
  '.css': ['text/css'],
  '.glb': ['model/gltf-binary'],
  '.txt': ['text/plain'],
  '.json': ['application/json'],
  '.svg': ['image/svg+xml'],
  '.png': ['image/png'],
};
const FILE_EXTENSIONS = Object.keys(EXPECTED_MEDIA_TYPES);
/** Extensions for requests that name a missing file. Two have no media type in the oracle. */
const MISSING_EXTENSIONS = [...FILE_EXTENSIONS, '.map', '.bin'];

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;
/** `api`, `health`, and `ready` route before static files. `index` would replace the shell. */
const EXCLUDED_NAMES = new Set(['api', 'health', 'ready', 'index']);

const MODEL_BYTES = Buffer.from([0x67, 0x6c, 0x54, 0x46, 0x00, 0xff, 0x10, 0x00, 0xfe, 0x7f]);

interface NameParts {
  dirs: readonly string[];
  name: string;
  ext: string;
}

interface FileSpec extends NameParts {
  bytes: Buffer;
}

const safeName = fc
  .stringMatching(/^[a-z0-9_-]{1,8}$/)
  .filter((name) => !WINDOWS_RESERVED.test(name) && !EXCLUDED_NAMES.has(name));

const dirsGen = fc.array(safeName, { minLength: 0, maxLength: 2 });

// Every byte string starts with 0x00 and 0xff, then random bytes.
const bytesGen = fc
  .uint8Array({ minLength: 0, maxLength: 256 })
  .map((tail) => Buffer.concat([Buffer.from([0x00, 0xff]), Buffer.from(tail)]));

const fileGen: fc.Arbitrary<FileSpec> = fc.record({
  dirs: dirsGen,
  name: safeName,
  ext: fc.constantFrom(...FILE_EXTENSIONS),
  bytes: bytesGen,
});

const missingFileGen: fc.Arbitrary<NameParts> = fc.record({
  dirs: dirsGen,
  name: safeName,
  ext: fc.constantFrom(...MISSING_EXTENSIONS),
});

/** Segments with no dot, so the last segment is extensionless. */
const extensionlessGen = fc.array(safeName, { minLength: 1, maxLength: 3 });

const scenarioGen = fc.record({
  files: fc.array(fileGen, { minLength: 1, maxLength: 6 }),
  missingWithExtension: fc.array(missingFileGen, { minLength: 0, maxLength: 3 }),
  missingExtensionless: fc.array(extensionlessGen, { minLength: 0, maxLength: 3 }),
});

function relativePath(parts: NameParts): string {
  return [...parts.dirs, parts.name + parts.ext].join('/');
}

function uniqueByPath(files: readonly FileSpec[]): FileSpec[] {
  const seen = new Set<string>();
  const unique: FileSpec[] = [];
  for (const file of files) {
    const key = relativePath(file).toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(file);
    }
  }
  return unique;
}

/** Writes index.html at the root and each file at its relative path. */
function writeClient(clientDir: string, files: readonly FileSpec[]): void {
  fs.mkdirSync(clientDir, { recursive: true });
  fs.writeFileSync(path.join(clientDir, 'index.html'), INDEX_BYTES);
  for (const file of files) {
    const target = path.join(clientDir, ...file.dirs, file.name + file.ext);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, file.bytes);
  }
}

function productionApp(clientDir: string) {
  return createApp({ mode: 'production', clientDir, isStopping: () => false });
}

function developmentApp(clientDir: string) {
  return createApp({ mode: 'development', clientDir, isStopping: () => false });
}

/** The media type from Content-Type, with parameters such as `; charset=utf-8` removed. */
function mediaTypeOf(response: InjectedResponse): string {
  return String(response.headers['content-type'] ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
}

function expectExistingFile(response: InjectedResponse, file: FileSpec, method: 'GET' | 'HEAD'): void {
  expect(response.statusCode).toBe(200);
  expect(EXPECTED_MEDIA_TYPES[file.ext]).toContain(mediaTypeOf(response));
  if (method === 'HEAD') {
    expect(response.rawPayload.length).toBe(0);
    return;
  }
  expect(response.rawPayload).toEqual(file.bytes);
}

function expectShell(response: InjectedResponse, method: 'GET' | 'HEAD'): void {
  expect(response.statusCode).toBe(200);
  expect(mediaTypeOf(response)).toBe('text/html');
  if (method === 'HEAD') {
    expect(response.rawPayload.length).toBe(0);
    return;
  }
  expect(response.rawPayload).toEqual(INDEX_BYTES);
}

function expectMissingWithExtension(response: InjectedResponse, method: 'GET' | 'HEAD'): void {
  expect(response.statusCode).toBe(404);
  expect(response.rawPayload.equals(INDEX_BYTES)).toBe(false);
  if (method === 'HEAD') {
    expect(response.rawPayload.length).toBe(0);
    return;
  }
  expect(response.payload).toBe(NOT_FOUND_BODY);
}

const tmpDir = useTmpDir();

describe('Property 13: production static routing matches the model', () => {
  it('FND-PROD-01, FND-PROD-03, FND-PROD-08: for generated client trees, the production app matches the routing model', async () => {
    await fc.assert(
      fc.asyncProperty(scenarioGen, async (scenario) => {
        const clientDir = path.join(tmpDir(), 'client');
        const files = uniqueByPath(scenario.files);
        writeClient(clientDir, files);
        const app = productionApp(clientDir);

        // Existing files: 200, exact bytes, and the extension's media type.
        for (const file of files) {
          const response = await inject(app, { method: 'GET', url: '/' + relativePath(file) });
          expectExistingFile(response, file, 'GET');
        }

        // Existing directories with no extension are not client routes: 404 JSON, never the shell.
        const directoryUrls = new Set<string>();
        for (const file of files) {
          for (let depth = 1; depth <= file.dirs.length; depth += 1) {
            directoryUrls.add('/' + file.dirs.slice(0, depth).join('/'));
          }
        }
        for (const url of directoryUrls) {
          expectMissingWithExtension(await inject(app, { method: 'GET', url }), 'GET');
        }

        // Missing paths with an extension: 404 JSON, never index.html.
        const known = new Set(files.map((file) => relativePath(file).toLowerCase()));
        const missingWithExtension = scenario.missingWithExtension.filter(
          (parts) => !known.has(relativePath(parts).toLowerCase()),
        );
        for (const parts of missingWithExtension) {
          expectMissingWithExtension(await inject(app, { method: 'GET', url: '/' + relativePath(parts) }), 'GET');
        }

        // Missing extensionless paths are not client routes either.
        const missingExtensionless = scenario.missingExtensionless;
        for (const segments of missingExtensionless) {
          expectMissingWithExtension(await inject(app, { method: 'GET', url: '/' + segments.join('/') }), 'GET');
        }

        // The client routes receive the shell.
        expectShell(await inject(app, { method: 'GET', url: '/' }), 'GET');
        expectShell(await inject(app, { method: 'GET', url: '/access-review' }), 'GET');

        // HEAD sample: same status and media type as GET, no body.
        const [firstFile] = files;
        if (firstFile !== undefined) {
          expectExistingFile(await inject(app, { method: 'HEAD', url: '/' + relativePath(firstFile) }), firstFile, 'HEAD');
        }
        const [firstMissing] = missingWithExtension;
        if (firstMissing !== undefined) {
          expectMissingWithExtension(
            await inject(app, { method: 'HEAD', url: '/' + relativePath(firstMissing) }),
            'HEAD',
          );
        }
        expectShell(await inject(app, { method: 'HEAD', url: '/access-review' }), 'HEAD');

        // The server keeps answering after the misses.
        const health = await inject(app, { method: 'GET', url: '/health' });
        expect(health.statusCode).toBe(200);
        expect(health.payload).toBe(HEALTH_OK_BODY);
      }),
      { numRuns: NUM_RUNS, seed: SEED },
    );
  }, TEST_TIMEOUT_MS);
});

describe('Property 13: explicit production routing examples', () => {
  /** Fixed tree shared by the examples below. */
  function buildExampleClient(): { clientDir: string } {
    const clientDir = path.join(tmpDir(), 'client');
    writeClient(clientDir, [
      { dirs: ['models'], name: 'a', ext: '.glb', bytes: MODEL_BYTES },
      { dirs: ['assets'], name: 'app', ext: '.js', bytes: Buffer.from('console.log("APP-MARKER-3d7a");\n') },
    ]);
    return { clientDir };
  }

  it('FND-PROD-01: GET /models/a.glb returns model/gltf-binary with the exact bytes, including 0x00 and 0xff', async () => {
    const { clientDir } = buildExampleClient();
    const response = await inject(productionApp(clientDir), { method: 'GET', url: '/models/a.glb' });
    expect(response.statusCode).toBe(200);
    expect(mediaTypeOf(response)).toBe('model/gltf-binary');
    expect(response.rawPayload).toEqual(MODEL_BYTES);
  });

  it('FND-PROD-03: GET /assets/missing.js returns 404 JSON, not index.html, and the server keeps answering', async () => {
    const { clientDir } = buildExampleClient();
    const app = productionApp(clientDir);
    const missing = await inject(app, { method: 'GET', url: '/assets/missing.js' });
    expect(missing.statusCode).toBe(404);
    expect(missing.payload).toBe(NOT_FOUND_BODY);
    expect(missing.rawPayload.equals(INDEX_BYTES)).toBe(false);
    const health = await inject(app, { method: 'GET', url: '/health' });
    expect(health.statusCode).toBe(200);
  });

  it('FND-PROD-08: GET /access-review returns text/html with the exact bytes of index.html', async () => {
    const { clientDir } = buildExampleClient();
    const response = await inject(productionApp(clientDir), { method: 'GET', url: '/access-review' });
    expect(response.statusCode).toBe(200);
    expect(mediaTypeOf(response)).toBe('text/html');
    expect(response.rawPayload).toEqual(INDEX_BYTES);
  });

  it('FND-PROD-01, FND-PROD-03, FND-PROD-08: contrast, development mode answers the same paths with 404 JSON and no file or index.html', async () => {
    const { clientDir } = buildExampleClient();
    const app = developmentApp(clientDir);
    for (const url of ['/models/a.glb', '/assets/app.js', '/access-review', '/assets/missing.js']) {
      const response = await inject(app, { method: 'GET', url });
      expect(response.statusCode).toBe(404);
      expect(response.payload).toBe(NOT_FOUND_BODY);
    }
  });
});
