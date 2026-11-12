import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PortConfigError, parsePort } from '../../src/shared/port.js';

const MIN_PORT = 1;
const MAX_PORT = 65535;

describe('PORT round trip', () => {
  // Feature: 00-foundation, Property 1: PORT round trip
  it('FND-CFG-02, FND-CFG-05: parsePort(String(n)) returns n for every port 1..65535', () => {
    fc.assert(
      fc.property(fc.integer({ min: MIN_PORT, max: MAX_PORT }), (n) => {
        expect(parsePort(String(n))).toBe(n);
      }),
      { numRuns: 1000, examples: [[1], [65535]] },
    );
  });

  // Contrasting case (FND-TEST-07): an implementation that returns a constant or
  // accepts any input would pass the round trip above but fails these checks.
  it('FND-TEST-07: rejects a leading-zero form of every port 1..65535', () => {
    fc.assert(
      fc.property(fc.integer({ min: MIN_PORT, max: MAX_PORT }), (n) => {
        expect(() => parsePort('0' + String(n))).toThrow(PortConfigError);
      }),
      { numRuns: 1000, examples: [[1], [65535]] },
    );
  });

  it('FND-TEST-07: rejects every value above 65535 built from a valid port', () => {
    fc.assert(
      fc.property(fc.integer({ min: MIN_PORT, max: MAX_PORT }), (n) => {
        expect(() => parsePort(String(n + MAX_PORT))).toThrow(PortConfigError);
      }),
      { numRuns: 1000, examples: [[1], [65535]] },
    );
  });
});
