import { describe, expect, it } from 'vitest';
import { DEFAULT_PORT, PortConfigError, parsePort } from '../../src/shared/port.js';

// Returns the error that parsePort throws for the value, or fails the test when it returns instead.
function thrownBy(value: string): PortConfigError {
  try {
    parsePort(value);
  } catch (error: unknown) {
    return error as PortConfigError;
  }
  throw new Error(`parsePort did not throw for ${JSON.stringify(value)}`);
}

function expectRejected(value: string): void {
  const error = thrownBy(value);
  expect(error).toBeInstanceOf(PortConfigError);
  expect(error.setting).toBe('PORT');
  expect(error.message).toContain('PORT');
  expect(error.message).toContain('1 to 65535');
  expect(error.message).toContain(JSON.stringify(value));
}

describe('parsePort', () => {
  it('FND-CFG-01, FND-TEST-03: uses 3000 when the value is unset', () => {
    expect(DEFAULT_PORT).toBe(3000);
    expect(parsePort(undefined)).toBe(3000);
  });

  it('FND-CFG-01, FND-CFG-03, FND-TEST-07: uses 3000 for the empty string and rejects a single space', () => {
    expect(parsePort('')).toBe(3000);
    expectRejected(' ');
  });

  it('FND-CFG-02, FND-CFG-03, FND-TEST-03: maps 1 to 1 and rejects 0', () => {
    expect(parsePort('1')).toBe(1);
    expectRejected('0');
  });

  it('FND-CFG-02, FND-TEST-03: maps 3000 to 3000', () => {
    expect(parsePort('3000')).toBe(3000);
  });

  it('FND-CFG-02, FND-CFG-03, FND-TEST-03: maps 65535 to 65535 and rejects 65536', () => {
    expect(parsePort('65535')).toBe(65535);
    expectRejected('65536');
  });

  it('FND-CFG-02, FND-CFG-05: maps 80, 9999, and 10000 to their integer values', () => {
    expect(parsePort('80')).toBe(80);
    expect(parsePort('9999')).toBe(9999);
    expect(parsePort('10000')).toBe(10000);
  });

  it('FND-CFG-03, FND-TEST-03: rejects 0, 65536, and -1 with the range message', () => {
    expectRejected('0');
    expectRejected('65536');
    expectRejected('-1');
  });

  it('FND-CFG-03, FND-TEST-03, FND-TEST-07: rejects +3000 while 3000 is accepted', () => {
    expect(parsePort('3000')).toBe(3000);
    expectRejected('+3000');
  });

  it('FND-CFG-03, FND-TEST-03, FND-TEST-07: rejects 3000.5 while 3000 is accepted', () => {
    expect(parsePort('3000')).toBe(3000);
    expectRejected('3000.5');
  });

  it('FND-CFG-03, FND-TEST-03, FND-TEST-07: rejects a leading space while 3000 is accepted', () => {
    expect(parsePort('3000')).toBe(3000);
    expectRejected(' 3000');
  });

  it('FND-CFG-03, FND-TEST-03, FND-TEST-07: rejects a trailing space while 3000 is accepted', () => {
    expect(parsePort('3000')).toBe(3000);
    expectRejected('3000 ');
  });

  it('FND-CFG-03, FND-TEST-03: rejects non-digit text', () => {
    expectRejected('abc');
  });

  it('FND-CFG-03, FND-TEST-03, FND-TEST-07: rejects hexadecimal 0x10 while decimal 16 is accepted', () => {
    expect(parsePort('16')).toBe(16);
    expectRejected('0x10');
  });

  it('FND-CFG-03, FND-TEST-07: rejects a leading zero 080 while 80 is accepted', () => {
    expect(parsePort('80')).toBe(80);
    expectRejected('080');
  });

  it('FND-CFG-03, FND-TEST-07: rejects exponent notation 1e3 while 1000 is accepted', () => {
    expect(parsePort('1000')).toBe(1000);
    expectRejected('1e3');
  });

  it('FND-CFG-03, FND-TEST-07: rejects a decimal zero fraction 80.0 while 80 is accepted', () => {
    expect(parsePort('80')).toBe(80);
    expectRejected('80.0');
  });

  it('FND-CFG-03, FND-TEST-07: rejects a whitespace-only string while the empty string is accepted', () => {
    expect(parsePort('')).toBe(3000);
    expectRejected('   ');
  });

  it('FND-CFG-03, FND-TEST-07: rejects a value of six digits even when the number is in range', () => {
    expect(parsePort('65535')).toBe(65535);
    expectRejected('065535');
  });
});
