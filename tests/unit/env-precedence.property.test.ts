// Feature: 00-foundation, Property 3: Environment file precedence
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/server/config.js';
import { applyEnvFile } from '../../src/server/env.js';

type Entries = [string, string][];

// Keys: a small shared pool so P and F overlap often, plus arbitrary strings
// (including the empty string key).
const keyArb = fc.oneof(
  fc.constantFrom('PORT', 'A', 'B', 'EMPTY', '', '__proto__', 'constructor'),
  fc.string(),
);
// Values: the empty string is always possible.
const valueArb = fc.oneof(fc.constant(''), fc.string());
const entriesArb: fc.Arbitrary<Entries> = fc.uniqueArray(fc.tuple(keyArb, valueArb), {
  selector: ([key]) => key,
  maxLength: 8,
});

const overlapExamples: [Entries, Entries][] = [
  [
    [['PORT', '']],
    [['PORT', '8080']],
  ],
  [[], [['PORT', '']]],
  [
    [['A', '1']],
    [
      ['A', ''],
      ['B', ''],
    ],
  ],
  [[], []],
  [
    [],
    [
      ['__proto__', 'x'],
      ['B', ''],
    ],
  ],
  [[['__proto__', 'p']], [['__proto__', 'x']]],
];

function toRecord(entries: Entries): Record<string, string> {
  return Object.fromEntries(entries);
}

/** Reads an own data property, so keys such as '__proto__' are compared as data. */
function ownValue(target: Record<string, string | undefined>, key: string): string | undefined {
  return Object.getOwnPropertyDescriptor(target, key)?.value as string | undefined;
}

type Outcome =
  | { ok: true; port: number }
  | { ok: false; ctor: unknown; message: string };

function outcomeOf(run: () => { port: number }): Outcome {
  try {
    return { ok: true, port: run().port };
  } catch (error: unknown) {
    const err = error as Error;
    return { ok: false, ctor: err.constructor, message: err.message };
  }
}

describe('environment file precedence', () => {
  it('FND-CFG-06, FND-CFG-09: Property 3, applyEnvFile keeps process values and adds only file-only keys', () => {
    fc.assert(
      fc.property(entriesArb, entriesArb, (processEntries, fileEntries) => {
        const P: Record<string, string | undefined> = toRecord(processEntries);
        const F = toRecord(fileEntries);
        const before = { ...P };

        const result = applyEnvFile(P, F);

        // Independent oracle: must not call applyEnvFile.
        const expected = new Map<string, string | undefined>();
        for (const key of Object.keys(before)) {
          expected.set(key, before[key]);
        }
        for (const key of Object.keys(F)) {
          if (!Object.hasOwn(before, key)) {
            expected.set(key, F[key]);
          }
        }

        expect(result).toBe(P);
        expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
        expect(Object.keys(result).sort()).toEqual([...expected.keys()].sort());
        for (const [key, value] of expected) {
          expect(ownValue(result, key)).toBe(value);
        }
      }),
      {
        numRuns: 100,
        examples: overlapExamples.map(([p, f]) => [p, f] as [Entries, Entries]),
      },
    );
  });

  it('FND-CFG-06: Property 3, a process-only key with an empty value keeps that empty value', () => {
    fc.assert(
      fc.property(entriesArb, (processEntries) => {
        const P: Record<string, string | undefined> = toRecord(processEntries);
        const before = { ...P };

        const result = applyEnvFile(P, undefined);

        expect(result).toBe(P);
        expect(Object.keys(result).sort()).toEqual(Object.keys(before).sort());
        for (const key of Object.keys(before)) {
          expect(ownValue(result, key)).toBe(before[key]);
        }
      }),
      { numRuns: 100, examples: [[[]], [[['PORT', '']]], [[['', '']]]] },
    );
  });

  it('FND-CFG-09: Property 3, a PORT from .env behaves exactly like a process PORT', () => {
    const portValueArb = fc.oneof(
      fc.constant(''),
      fc.string(),
      fc.integer({ min: -10, max: 70000 }).map(String),
    );

    fc.assert(
      fc.property(portValueArb, (value) => {
        const viaFile = outcomeOf(() => loadConfig(applyEnvFile({}, { PORT: value })));
        const direct = outcomeOf(() => loadConfig({ PORT: value }));

        expect(viaFile.ok).toBe(direct.ok);
        if (viaFile.ok && direct.ok) {
          expect(viaFile.port).toBe(direct.port);
        } else if (!viaFile.ok && !direct.ok) {
          expect(viaFile.ctor).toBe(direct.ctor);
          expect(viaFile.message).toBe(direct.message);
        }
      }),
      {
        numRuns: 100,
        examples: [[''], ['8080'], ['abc'], ['0'], ['65536']],
      },
    );
  });

  it('FND-CFG-09: Property 3, a process PORT wins over any .env PORT', () => {
    const portValueArb = fc.oneof(
      fc.constant(''),
      fc.string(),
      fc.integer({ min: -10, max: 70000 }).map(String),
    );

    fc.assert(
      fc.property(portValueArb, (value) => {
        const config = loadConfig(applyEnvFile({ PORT: '4321' }, { PORT: value }));
        expect(config.port).toBe(4321);
      }),
      { numRuns: 100, examples: [[''], ['8080'], ['abc']] },
    );
  });

  it('FND-CFG-06, FND-CFG-09: an empty process PORT is kept over a file PORT', () => {
    // The process value '' keeps precedence, so the default port applies instead of 8080.
    expect(loadConfig(applyEnvFile({ PORT: '' }, { PORT: '8080' })).port).toBe(3000);
  });

  it('FND-CFG-09: a file PORT is used when the process has no PORT', () => {
    expect(loadConfig(applyEnvFile({}, { PORT: '8080' })).port).toBe(8080);
  });
});
