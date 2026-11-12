// Feature: 00-foundation, Property 4: Port resolution uses only supplied values and matches Vite
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../../src/server/config.js';
import { applyEnvFile } from '../../src/server/env.js';
import { PortConfigError, parsePort } from '../../src/shared/port.js';
import { createViteConfig, resolveDevPort } from '../../vite.config.js';

// Proxy key written out literally so the test checks the public Vite config shape.
const API_PROXY_KEY = '^/api(?:[/?]|$)';

type Supplied = Record<string, string>;
type Outcome = { ok: true; port: number } | { ok: false; ctor: unknown; message: string };

/** Runs a thunk and records either its port or the thrown error's constructor and message. */
function outcome(run: () => number): Outcome {
  try {
    return { ok: true, port: run() };
  } catch (error: unknown) {
    const err = error as Error;
    return { ok: false, ctor: err.constructor, message: err.message };
  }
}

/** Stubs the ambient PORT for one run and always restores the environment. */
function withAmbientPort(ambient: string, body: () => void): void {
  vi.stubEnv('PORT', ambient);
  try {
    body();
  } finally {
    vi.unstubAllEnvs();
  }
}

/** Independent check that a string is a canonical PORT: decimal digits with no padding, in 1 to 65535. */
function isCanonicalPort(value: string): boolean {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 65535 && String(n) === value;
}

// PORT values: canonical ports, the empty string, near-miss strings, and arbitrary text.
const canonicalPort = fc.integer({ min: 1, max: 65535 }).map(String);
const nearMissPort = fc.constantFrom('', '0', '65536', '080', ' 80', '+80', '1e3');
const portText = fc.oneof(canonicalPort, nearMissPort, fc.string());

// Unrelated keys never include PORT or the prototype key.
const unrelatedKey = fc.string().filter((key) => key !== 'PORT' && key !== '__proto__');
const unrelated = fc.dictionary(unrelatedKey, fc.string(), { maxKeys: 3 });

// Supplied environment S: no PORT, or a PORT with optional unrelated keys.
const suppliedEnv: fc.Arbitrary<Supplied> = fc.oneof(
  unrelated.map((extra) => ({ ...extra })),
  fc.tuple(portText, unrelated).map(([port, extra]) => ({ ...extra, PORT: port })),
);

// File environment F: absent, empty, or with a PORT. A fresh object each time.
const fileEnv: fc.Arbitrary<Record<string, string> | undefined> = fc.oneof(
  fc.constant(undefined),
  fc.constant(null).map(() => ({})),
  portText.map((port) => ({ PORT: port })),
);

// Ambient process.env.PORT for each run.
const ambientPort = portText;

describe('port resolution uses only supplied values and matches Vite', () => {
  it('FND-CFG-07: Property 4, loadConfig(S) equals parsePort(S.PORT) and ignores the ambient PORT', () => {
    const before = process.env.PORT;
    try {
      fc.assert(
        fc.property(suppliedEnv, ambientPort, (supplied, ambient) => {
          withAmbientPort(ambient, () => {
            expect(process.env.PORT).toBe(ambient);
            const snapshot = structuredClone(supplied);

            const actual = outcome(() => loadConfig(supplied).port);
            const expected = outcome(() => parsePort(supplied.PORT));
            expect(actual).toEqual(expected);

            // A supplied canonical PORT that differs from the ambient value wins over it.
            if (
              Object.hasOwn(supplied, 'PORT') &&
              isCanonicalPort(supplied.PORT) &&
              supplied.PORT !== ambient
            ) {
              expect(loadConfig(supplied).port).toBe(Number(supplied.PORT));
            }

            // An environment with no PORT gives the default port, whatever the ambient value.
            expect(loadConfig({}).port).toBe(3000);
            expect(supplied).toEqual(snapshot);
          });
        }),
        {
          numRuns: 200,
          examples: [
            [{}, '9999'],
            [{ PORT: '4321' }, 'abc'],
            [{}, '1'],
            [{ PORT: '' }, '8080'],
            [{ PORT: 'abc' }, '3000'],
          ],
        },
      );
    } finally {
      vi.unstubAllEnvs();
    }
    expect(process.env.PORT).toBe(before);
  });

  it('FND-DEV-04: Property 4, resolveDevPort(S, F) matches loadConfig(applyEnvFile(S, F)) and the Vite proxy target', () => {
    const before = process.env.PORT;
    try {
      fc.assert(
        fc.property(suppliedEnv, fileEnv, ambientPort, (supplied, file, ambient) => {
          withAmbientPort(ambient, () => {
            expect(process.env.PORT).toBe(ambient);
            const suppliedSnapshot = structuredClone(supplied);
            const fileSnapshot = structuredClone(file);

            const viaDev = outcome(() => resolveDevPort(supplied, file));
            const viaServer = outcome(() => loadConfig(applyEnvFile({ ...supplied }, file)).port);
            expect(viaDev).toEqual(viaServer);

            // Independent oracle: the effective PORT is S's own PORT, else F's PORT.
            const effective = Object.hasOwn(supplied, 'PORT') ? supplied.PORT : file?.PORT;
            expect(viaDev).toEqual(outcome(() => parsePort(effective)));

            expect(supplied).toEqual(suppliedSnapshot);
            expect(file).toEqual(fileSnapshot);

            if (viaDev.ok) {
              const config = createViteConfig('serve', supplied, file);
              const proxy = config.server?.proxy?.[API_PROXY_KEY];
              expect(typeof proxy === 'object' ? proxy.target : undefined).toBe(
                `http://localhost:${viaDev.port}`,
              );
            } else {
              expect(() => createViteConfig('serve', supplied, file)).toThrow(PortConfigError);
            }
          });
        }),
        {
          numRuns: 200,
          examples: [
            [{}, undefined, '9999'],
            [{ PORT: '4321' }, { PORT: '5000' }, 'abc'],
            [{}, { PORT: '5000' }, '1'],
            [{ PORT: '' }, { PORT: '5000' }, '8080'],
            [{ PORT: 'abc' }, undefined, '3000'],
          ],
        },
      );
    } finally {
      vi.unstubAllEnvs();
    }
    expect(process.env.PORT).toBe(before);
  });

  it('FND-CFG-07, FND-DEV-04: the documented examples resolve to the expected results', () => {
    withAmbientPort('9999', () => {
      expect(resolveDevPort({}, undefined)).toBe(3000);
      expect(loadConfig({}).port).toBe(3000);
    });
    withAmbientPort('abc', () => {
      expect(resolveDevPort({ PORT: '4321' }, { PORT: '5000' })).toBe(4321);
      expect(loadConfig({ PORT: '4321' }).port).toBe(4321);
    });
    withAmbientPort('1', () => {
      expect(resolveDevPort({}, { PORT: '5000' })).toBe(5000);
      expect(loadConfig(applyEnvFile({}, { PORT: '5000' })).port).toBe(5000);
    });
    withAmbientPort('8080', () => {
      expect(resolveDevPort({ PORT: '' }, { PORT: '5000' })).toBe(3000);
      expect(loadConfig(applyEnvFile({ PORT: '' }, { PORT: '5000' })).port).toBe(3000);
    });
    withAmbientPort('3000', () => {
      expect(() => resolveDevPort({ PORT: 'abc' }, undefined)).toThrow(PortConfigError);
      expect(() => loadConfig({ PORT: 'abc' })).toThrow(PortConfigError);
      expect(() => createViteConfig('serve', { PORT: 'abc' }, undefined)).toThrow(PortConfigError);
    });
  });
});
