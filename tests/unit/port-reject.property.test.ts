import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PortConfigError, parsePort } from '../../src/shared/port.js';

// Independent oracle: the 65535 canonical decimal strings for integers 1 to 65535.
// Built with String(n) so the test never reuses the parser's own regex or logic.
const canonical = new Set<string>(Array.from({ length: 65535 }, (_, index) => String(index + 1)));

// Returns the error thrown by parsePort, or undefined when it returned a value.
function rejectionOf(s: string): unknown {
  try {
    parsePort(s);
  } catch (error: unknown) {
    return error;
  }
  return undefined;
}

function expectRejected(s: string): void {
  const error = rejectionOf(s);
  expect(error).toBeInstanceOf(PortConfigError);
  const port = error as PortConfigError;
  expect(port.setting).toBe('PORT');
  expect(port.message).toContain('PORT');
  expect(port.message).toContain(JSON.stringify(s));
  expect(port.message).toContain('1 to 65535');
}

const MUTATIONS: ReadonlyArray<(n: number) => string> = [
  (n) => `+${n}`,
  (n) => `-${n}`,
  (n) => `0${n}`,
  (n) => `00${n}`,
  (n) => ` ${n}`,
  (n) => `${n} `,
  (n) => `\t${n}`,
  (n) => `${n}\n`,
  (n) => `${n}.0`,
  (n) => `${n}.5`,
  (n) => `${n}e0`,
  (n) => `${n}e3`,
  (n) => `0x${n.toString(16)}`,
  (n) => `0X${n.toString(16).toUpperCase()}`,
];

const canonicalInteger = fc.integer({ min: 1, max: 65535 });
const mutatedCanonical = fc
  .tuple(canonicalInteger, fc.constantFrom(...MUTATIONS))
  .map(([n, mutate]) => mutate(n));
const aboveRange = fc.oneof(
  fc.integer({ min: 65536, max: 10_000_000 }).map((n) => String(n)),
  fc.constant('0'),
);
const whitespaceOnly = fc
  .array(fc.constantFrom(' ', '\t', '\n', '\r'), { minLength: 1, maxLength: 8 })
  .map((chars) => chars.join(''));
const arbitraryText = fc.oneof(
  fc.string({ minLength: 1 }),
  fc.string({ unit: 'grapheme', minLength: 1 }),
);

const nonCanonical = fc
  .oneof(arbitraryText, mutatedCanonical, aboveRange, whitespaceOnly)
  .filter((s) => !canonical.has(s));

describe('parsePort rejects non-canonical PORT values', () => {
  // Feature: 00-foundation, Property 2: Non-canonical PORT values are rejected
  it('FND-CFG-03, FND-CFG-05: every non-canonical non-empty string throws a PortConfigError naming PORT and 1 to 65535', () => {
    fc.assert(
      fc.property(nonCanonical, (s) => {
        expectRejected(s);
      }),
      {
        numRuns: 1000,
        examples: [
          ['0'],
          ['65536'],
          ['-1'],
          ['+80'],
          ['80.0'],
          ['1e3'],
          ['0x50'],
          ['080'],
          [' 80'],
          ['80 '],
          ['   '],
          ['abc'],
        ],
      },
    );
  });

  // Feature: 00-foundation, Property 2: Non-canonical PORT values are rejected
  it('FND-CFG-03, FND-CFG-05: canonical values mutated with signs, zeros, whitespace, decimals, exponents, hex, or large values throw', () => {
    fc.assert(
      fc.property(
        fc
          .oneof(mutatedCanonical, aboveRange, whitespaceOnly)
          .filter((s) => !canonical.has(s)),
        (s) => {
          expectRejected(s);
        },
      ),
      { numRuns: 1000 },
    );
  });

  it('FND-TEST-07, FND-CFG-03: canonical strings 1, 80 and 65535 do not throw and return their numeric values', () => {
    expect(rejectionOf('1')).toBeUndefined();
    expect(parsePort('1')).toBe(1);
    expect(rejectionOf('80')).toBeUndefined();
    expect(parsePort('80')).toBe(80);
    expect(rejectionOf('65535')).toBeUndefined();
    expect(parsePort('65535')).toBe(65535);
  });
});
