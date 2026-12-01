import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseVersion, satisfies } from '../helpers/semver-range.js';
import { spawnCommand } from '../helpers/process.js';

type JsonObject = Record<string, unknown>;

const PROJECT_ROOT = fileURLToPath(new URL('../../', import.meta.url));

// 07-hosting: tsx starts the TypeScript server in production, so it is a runtime dependency. The client build bundles
// Three.js, and the server never imports it, so it is a build-time dependency kept out of the runtime image.
// ioredis is the Redis client of the optional Vercel relay (gateway Function and game worker).
const RUNTIME_DEPENDENCIES = ['dotenv', 'express', 'ioredis', 'tsx', 'ws', 'zod'];

const DEV_DEPENDENCIES = [
  '@types/express',
  '@types/node',
  '@types/three',
  '@types/ws',
  'concurrently',
  'fast-check',
  'happy-dom',
  'light-my-request',
  'three',
  'typescript',
  'vite',
  'vitest',
];

/** Exact package names, or `scope/*` for every package in that scope. */
const FORBIDDEN_PACKAGES = [
  // FND-DEPS-07: Clerk, Resend, and LLM provider SDKs. The relay's Redis client (ioredis) is allowed.
  '@clerk/*',
  'resend',
  'openai',
  '@anthropic-ai/sdk',
  '@ai-sdk/*',
  'ai',
  '@openrouter/*',
  'openrouter',
  '@xai/*',
  'groq-sdk',
  'cohere-ai',
  '@google/generative-ai',
  '@google/genai',
  '@mistralai/mistralai',
  'langchain',
  '@langchain/*',
  'ollama',
  'replicate',
];

const DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
] as const;

// Node versions read at test time. `process.version` is the installed 24.x release;
// the literal 24.99.99 stands in for any later 24.x release.
const INSTALLED_NODE = process.version.slice(1);
const ENGINE_ACCEPTED = ['24.0.0', INSTALLED_NODE, '24.99.99'];
const ENGINE_REJECTED = ['23.0.0', '23.11.0', '25.0.0'];

function readJsonFile(relativePath: string): JsonObject {
  const text = readFileSync(new URL(relativePath, new URL('../../', import.meta.url)), 'utf8');
  return JSON.parse(text) as JsonObject;
}

/** Reads a dependency field, treating an absent field as empty and rejecting non-string ranges. */
function fieldMap(manifest: JsonObject, field: string): Record<string, string> {
  const value = manifest[field];
  if (value === undefined) {
    return {};
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError(`${field} is not an object`);
  }
  const result: Record<string, string> = {};
  for (const [name, range] of Object.entries(value)) {
    if (typeof range !== 'string') {
      throw new TypeError(`${field}.${name} is not a string`);
    }
    result[name] = range;
  }
  return result;
}

function sameMap(a: Record<string, string>, b: Record<string, string>): boolean {
  const keysA = Object.keys(a).sort();
  const keysB = Object.keys(b).sort();
  return (
    keysA.length === keysB.length &&
    keysA.every((key, index) => key === keysB[index] && a[key] === b[key])
  );
}

function isForbidden(name: string): boolean {
  return FORBIDDEN_PACKAGES.some((pattern) =>
    pattern.endsWith('/*') ? name.startsWith(pattern.slice(0, -1)) : name === pattern,
  );
}

// Each checker returns a list of problems. An empty list means the manifest passes.

function typeProblems(manifest: JsonObject): string[] {
  return manifest.type === 'module' ? [] : [`type is ${JSON.stringify(manifest.type)}, expected "module"`];
}

function engineProblems(manifest: JsonObject): string[] {
  const engines = manifest.engines as JsonObject | undefined;
  const range = engines?.node;
  if (typeof range !== 'string') {
    return ['engines.node is missing'];
  }
  const problems: string[] = [];
  for (const version of ENGINE_ACCEPTED) {
    if (!satisfies(version, range)) {
      problems.push(`engines.node ${range} rejects ${version}`);
    }
  }
  for (const version of ENGINE_REJECTED) {
    if (satisfies(version, range)) {
      problems.push(`engines.node ${range} accepts ${version}`);
    }
  }
  return problems;
}

function runtimeProblems(manifest: JsonObject): string[] {
  const problems: string[] = [];
  const names = Object.keys(fieldMap(manifest, 'dependencies')).sort();
  if (JSON.stringify(names) !== JSON.stringify(RUNTIME_DEPENDENCIES)) {
    problems.push(`dependencies is [${names.join(', ')}], expected [${RUNTIME_DEPENDENCIES.join(', ')}]`);
  }
  const dev = fieldMap(manifest, 'devDependencies');
  for (const name of RUNTIME_DEPENDENCIES) {
    if (name in dev) {
      problems.push(`${name} is in devDependencies`);
    }
  }
  return problems;
}

function devProblems(manifest: JsonObject): string[] {
  const problems: string[] = [];
  const dev = fieldMap(manifest, 'devDependencies');
  const runtime = fieldMap(manifest, 'dependencies');
  for (const name of DEV_DEPENDENCIES) {
    if (!(name in dev)) {
      problems.push(`${name} is missing from devDependencies`);
    }
    if (name in runtime) {
      problems.push(`${name} is in dependencies`);
    }
  }
  return problems;
}

function forbiddenProblems(manifest: JsonObject): string[] {
  const problems: string[] = [];
  for (const field of DEPENDENCY_FIELDS) {
    for (const name of Object.keys(fieldMap(manifest, field))) {
      if (isForbidden(name)) {
        problems.push(`${field} contains forbidden package ${name}`);
      }
    }
  }
  return problems;
}

function lockProblems(manifest: JsonObject, lock: JsonObject): string[] {
  const problems: string[] = [];
  if (lock.lockfileVersion !== 3) {
    problems.push(`lockfileVersion is ${JSON.stringify(lock.lockfileVersion)}, expected 3`);
  }
  const packages = (lock.packages ?? {}) as Record<string, JsonObject | undefined>;
  const root = packages[''] ?? {};
  for (const field of ['dependencies', 'devDependencies'] as const) {
    if (!sameMap(fieldMap(manifest, field), fieldMap(root, field))) {
      problems.push(`lockfile root ${field} differs from package.json`);
    }
  }
  const direct = {
    ...fieldMap(manifest, 'dependencies'),
    ...fieldMap(manifest, 'devDependencies'),
  };
  for (const [name, range] of Object.entries(direct)) {
    const entry = packages[`node_modules/${name}`];
    if (entry === undefined || typeof entry.version !== 'string') {
      problems.push(`lockfile has no resolved version for ${name}`);
      continue;
    }
    if (!satisfies(entry.version, range)) {
      problems.push(`${name} resolves to ${entry.version}, which does not satisfy ${range}`);
    }
  }
  return problems;
}

const manifest = readJsonFile('package.json');
const lock = readJsonFile('package-lock.json');

describe('FND-DEPS-01: module type and Node engine range', () => {
  it('declares "type": "module" and accepts 24.0.0 and the installed 24.x release', () => {
    expect(typeProblems(manifest)).toEqual([]);
    expect(engineProblems(manifest)).toEqual([]);
  });

  it('rejects a manifest without the module type (contrast)', () => {
    const copy = structuredClone(manifest);
    copy.type = 'commonjs';
    expect(typeProblems(copy).length).toBeGreaterThan(0);
    delete copy.type;
    expect(typeProblems(copy).length).toBeGreaterThan(0);
  });

  it('flags a range that admits 25.0.0 or rejects 24.0.0 (contrast)', () => {
    const admitsTwentyFive = structuredClone(manifest);
    admitsTwentyFive.engines = { node: '>=24.0.0' };
    expect(engineProblems(admitsTwentyFive)).toContain('engines.node >=24.0.0 accepts 25.0.0');

    const onlyTwentyThree = structuredClone(manifest);
    onlyTwentyThree.engines = { node: '^23.0.0' };
    expect(engineProblems(onlyTwentyThree)).toContain('engines.node ^23.0.0 rejects 24.0.0');
  });
});

describe('FND-DEPS-02: runtime dependencies are exactly six packages (tsx and ioredis joined in 07-hosting)', () => {
  it('lists exactly express, ws, zod, dotenv, tsx, and ioredis in dependencies, none in devDependencies', () => {
    expect(runtimeProblems(manifest)).toEqual([]);
  });

  it('flags an extra runtime package, a missing one, and a runtime package moved into devDependencies (contrast)', () => {
    const extra = structuredClone(manifest);
    (extra.dependencies as JsonObject).lodash = '^4.17.21';
    expect(runtimeProblems(extra)).toContain('dependencies is [dotenv, express, ioredis, lodash, tsx, ws, zod], expected [dotenv, express, ioredis, tsx, ws, zod]');

    const missing = structuredClone(manifest);
    delete (missing.dependencies as JsonObject).dotenv;
    expect(runtimeProblems(missing).length).toBeGreaterThan(0);

    const moved = structuredClone(manifest);
    delete (moved.dependencies as JsonObject).zod;
    (moved.devDependencies as JsonObject).zod = '^4.6.7';
    expect(runtimeProblems(moved)).toContain('zod is in devDependencies');
  });
});

describe('FND-DEPS-03: development dependencies', () => {
  it('lists all twelve development packages in devDependencies and none in dependencies', () => {
    expect(devProblems(manifest)).toEqual([]);
  });

  it('flags a missing development package and a development package in dependencies (contrast)', () => {
    const missing = structuredClone(manifest);
    delete (missing.devDependencies as JsonObject)['happy-dom'];
    expect(devProblems(missing)).toContain('happy-dom is missing from devDependencies');

    const leaked = structuredClone(manifest);
    (leaked.dependencies as JsonObject).vite = '^8.3.8';
    expect(devProblems(leaked)).toContain('vite is in dependencies');
  });
});

describe('FND-DEPS-07 and FND-OD-06: forbidden packages', () => {
  it('has no Clerk, Resend, or LLM provider package in any dependency field', () => {
    expect(forbiddenProblems(manifest)).toEqual([]);
  });

  it('pins Three.js and its types to the r185 API family (resolved in 06-scene-and-audio)', () => {
    const packages = (lock.packages ?? {}) as Record<string, JsonObject | undefined>;
    const dev = fieldMap(manifest, 'devDependencies');
    expect(dev.three).toMatch(/^\^0\.185\./);
    expect(dev['@types/three']).toMatch(/^\^0\.185\./);
    expect(String(packages['node_modules/three']?.version)).toMatch(/^0\.185\./);
    expect(String(packages['node_modules/@types/three']?.version)).toMatch(/^0\.185\./);
  });

  it('flags forbidden names in every dependency field (contrast)', () => {
    const planted: [string, string][] = [
      ['dependencies', '@clerk/express'],
      ['devDependencies', 'resend'],
      ['optionalDependencies', 'groq-sdk'],
      ['peerDependencies', 'openai'],
      ['dependencies', '@ai-sdk/openai'],
      ['devDependencies', '@anthropic-ai/sdk'],
    ];
    for (const [field, name] of planted) {
      const copy = structuredClone(manifest);
      const target = (copy[field] ?? {}) as JsonObject;
      target[name] = '^1.0.0';
      copy[field] = target;
      expect(forbiddenProblems(copy)).toContain(`${field} contains forbidden package ${name}`);
    }
  });

  it('does not flag packages that only share a prefix with a forbidden name (contrast)', () => {
    const lookalikes = structuredClone(manifest);
    (lookalikes.dependencies as JsonObject)['@clerkish/tool'] = '^1.0.0';
    (lookalikes.devDependencies as JsonObject)['three-utils-lite'] = '^1.0.0';
    expect(forbiddenProblems(lookalikes)).toEqual([]);
  });
});

describe('FND-DEPS-04: lockfile records versions that satisfy the declared ranges', () => {
  it('declares lockfileVersion 3 and one resolved version per direct dependency inside its range', () => {
    expect(lock.lockfileVersion).toBe(3);
    expect(lockProblems(manifest, lock)).toEqual([]);
  });

  it('flags a resolved version outside its range (contrast)', () => {
    const outside = structuredClone(lock) as { packages: Record<string, JsonObject> };
    outside.packages['node_modules/express'].version = '4.21.2';
    expect(lockProblems(manifest, outside)).toContain('express resolves to 4.21.2, which does not satisfy ^5.3.0');
  });

  it('flags a missing resolved entry, a root range that differs from package.json, and an old lockfileVersion (contrast)', () => {
    const missing = structuredClone(lock) as { packages: Record<string, JsonObject> };
    delete missing.packages['node_modules/zod'];
    expect(lockProblems(manifest, missing)).toContain('lockfile has no resolved version for zod');

    const rootRange = structuredClone(lock) as { packages: Record<string, JsonObject> };
    (rootRange.packages[''].dependencies as JsonObject).ws = '^8.0.0';
    expect(lockProblems(manifest, rootRange)).toContain('lockfile root dependencies differs from package.json');

    const oldVersion = structuredClone(lock);
    oldVersion.lockfileVersion = 2;
    expect(lockProblems(manifest, oldVersion)).toContain('lockfileVersion is 2, expected 3');
  });
});

describe('FND-DEPS-04: the committed lockfile is not ignored by Git', () => {
  it('git check-ignore reports nothing for package-lock.json', async () => {
    const result = await spawnCommand('git', ['check-ignore', '--no-index', 'package-lock.json'], {
      cwd: PROJECT_ROOT,
    });
    expect(result.timedOut).toBe(false);
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
  });

  it('git check-ignore reports node_modules/x as ignored (contrast)', async () => {
    const result = await spawnCommand('git', ['check-ignore', '--no-index', 'node_modules/x'], {
      cwd: PROJECT_ROOT,
    });
    expect(result.timedOut).toBe(false);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain('node_modules/x');
  });
});

describe('FND-DEPS-01, FND-DEPS-04: semver evaluator', () => {
  it('accepts 24.0.0 and 24.99.99 for ^24.0.0 and rejects 23.11.0, 25.0.0, and 24.0.0-rc.1', () => {
    expect(satisfies('24.0.0', '^24.0.0')).toBe(true);
    expect(satisfies('24.99.99', '^24.0.0')).toBe(true);
    expect(satisfies('23.11.0', '^24.0.0')).toBe(false);
    expect(satisfies('25.0.0', '^24.0.0')).toBe(false);
    expect(satisfies('24.0.0-rc.1', '^24.0.0')).toBe(false);
  });

  it('applies ^0.Y.Z semantics: ^0.2.3 accepts 0.2.9 and rejects 0.3.0 and 0.2.2', () => {
    expect(satisfies('0.2.9', '^0.2.3')).toBe(true);
    expect(satisfies('0.3.0', '^0.2.3')).toBe(false);
    expect(satisfies('0.2.2', '^0.2.3')).toBe(false);
  });

  it('applies ^0.0.Z semantics: ^0.0.3 accepts 0.0.3 and rejects 0.0.4', () => {
    expect(satisfies('0.0.3', '^0.0.3')).toBe(true);
    expect(satisfies('0.0.4', '^0.0.3')).toBe(false);
  });

  it('supports comparator AND sets and || alternatives', () => {
    const range = '>=22.12.0 <23.0.0 || >=24.0.0';
    expect(satisfies('22.12.0', range)).toBe(true);
    expect(satisfies('22.99.0', range)).toBe(true);
    expect(satisfies('24.0.0', range)).toBe(true);
    expect(satisfies('25.1.0', range)).toBe(true);
    expect(satisfies('22.11.9', range)).toBe(false);
    expect(satisfies('23.0.0', range)).toBe(false);
  });

  it('accepts an operator followed by a space, and bare or = exact versions', () => {
    expect(satisfies('24.0.0', '>= 24.0.0')).toBe(true);
    expect(satisfies('23.9.9', '>= 24.0.0')).toBe(false);
    expect(satisfies('1.2.3', '1.2.3')).toBe(true);
    expect(satisfies('1.2.3', '=1.2.3')).toBe(true);
    expect(satisfies('1.2.4', '=1.2.3')).toBe(false);
  });

  it('applies caret ranges for major versions above zero: ^1.2.3 rejects 1.2.2 and 2.0.0', () => {
    expect(satisfies('1.2.3', '^1.2.3')).toBe(true);
    expect(satisfies('1.9.0', '^1.2.3')).toBe(true);
    expect(satisfies('1.2.2', '^1.2.3')).toBe(false);
    expect(satisfies('2.0.0', '^1.2.3')).toBe(false);
  });

  it('throws on unsupported range syntax instead of passing', () => {
    for (const range of ['~1.2.3', '*', '24.x', '1.2.3 - 2.0.0', '^24', '>=24.0.0-rc.1', '', '>=24.0.0 ||']) {
      expect(() => satisfies('24.0.0', range), `range ${JSON.stringify(range)}`).toThrow();
    }
  });

  it('throws on a malformed version and accepts only plain MAJOR.MINOR.PATCH', () => {
    for (const version of ['24.0', 'v24.0.0', '024.0.0', ' 24.0.0', '24.0.0+build.1']) {
      expect(() => parseVersion(version), `version ${JSON.stringify(version)}`).toThrow();
      expect(() => satisfies(version, '^24.0.0'), `version ${JSON.stringify(version)}`).toThrow();
    }
    expect(parseVersion('24.0.0')).toEqual({ major: 24, minor: 0, patch: 0 });
  });

  // Property: for X >= 1, ^X.Y.Z accepts every later patch on X.Y, rejects the next major,
  // and rejects any earlier patch on X.Y.
  it('property: ^X.Y.Z with X >= 1 accepts X.Y.(Z+k) and rejects (X+1).0.0 and X.Y.(Z-1)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 200 }),
        fc.integer({ min: 0, max: 200 }),
        fc.integer({ min: 0, max: 200 }),
        fc.integer({ min: 0, max: 200 }),
        (x, y, z, k) => {
          const range = `^${x}.${y}.${z}`;
          expect(satisfies(`${x}.${y}.${z + k}`, range)).toBe(true);
          expect(satisfies(`${x + 1}.0.0`, range)).toBe(false);
          if (z > 0) {
            expect(satisfies(`${x}.${y}.${z - 1}`, range)).toBe(false);
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
