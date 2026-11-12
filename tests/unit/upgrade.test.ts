import { describe, expect, it } from 'vitest';
import { classifyUpgradePath, formatRefusal } from '../../src/server/upgrade.js';

// Expected refusal bytes are literals copied from the design, not computed by the code under test.
const REFUSAL_503 =
  'HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 19\r\n\r\nService Unavailable';
const REFUSAL_404 = 'HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 9\r\n\r\nNot Found';

function bodyOf(raw: string): string {
  const split = raw.indexOf('\r\n\r\n');
  return raw.slice(split + 4);
}

function contentLengthOf(raw: string): number {
  const match = /\r\nContent-Length: (\d+)\r\n/.exec(raw);
  if (match === null) {
    throw new Error('Content-Length header missing');
  }
  return Number(match[1]);
}

describe('formatRefusal', () => {
  it('FND-WS-02, FND-WS-04: 503 buffer equals the exact design bytes', () => {
    expect(formatRefusal(503).toString('ascii')).toBe(REFUSAL_503);
  });

  it('FND-WS-01, FND-WS-04: 404 buffer equals the exact design bytes', () => {
    expect(formatRefusal(404).toString('ascii')).toBe(REFUSAL_404);
  });

  it('FND-WS-04: 503 and 404 buffers differ, so the status selects the response', () => {
    expect(formatRefusal(503).equals(formatRefusal(404))).toBe(false);
  });

  it('FND-WS-04: 503 Content-Length equals the body byte length (19)', () => {
    const raw = formatRefusal(503).toString('ascii');
    expect(contentLengthOf(raw)).toBe(19);
    expect(Buffer.byteLength(bodyOf(raw), 'ascii')).toBe(19);
  });

  it('FND-WS-04: 404 Content-Length equals the body byte length (9)', () => {
    const raw = formatRefusal(404).toString('ascii');
    expect(contentLengthOf(raw)).toBe(9);
    expect(Buffer.byteLength(bodyOf(raw), 'ascii')).toBe(9);
  });

  it('FND-WS-04: every line break is CRLF with no bare LF or bare CR, for 503 and 404', () => {
    for (const status of [503, 404] as const) {
      const raw = formatRefusal(status).toString('ascii');
      const lfCount = raw.split('\n').length - 1;
      const crlfCount = raw.split('\r\n').length - 1;
      expect(lfCount).toBe(crlfCount);
      expect(raw.split('\r\n').join('').includes('\r')).toBe(false);
      expect(crlfCount).toBe(4);
    }
  });

  it('FND-WS-04: headers are only Connection and Content-Length, in that order, after the status line', () => {
    const headerLines = formatRefusal(503).toString('ascii').split('\r\n\r\n')[0]?.split('\r\n');
    expect(headerLines).toEqual([
      'HTTP/1.1 503 Service Unavailable',
      'Connection: close',
      'Content-Length: 19',
    ]);
    const lines404 = formatRefusal(404).toString('ascii').split('\r\n\r\n')[0]?.split('\r\n');
    expect(lines404).toEqual(['HTTP/1.1 404 Not Found', 'Connection: close', 'Content-Length: 9']);
  });

  it('FND-WS-04: a 404 refusal is not identical to the 503 status line', () => {
    expect(formatRefusal(404).toString('ascii').startsWith('HTTP/1.1 503')).toBe(false);
    expect(formatRefusal(503).toString('ascii').startsWith('HTTP/1.1 404')).toBe(false);
  });
});

describe('classifyUpgradePath', () => {
  it('FND-WS-02, FND-OD-05: exact /ws classifies as ws', () => {
    expect(classifyUpgradePath('/ws')).toBe('ws');
  });

  it('FND-WS-02: /ws with a query string classifies as ws', () => {
    expect(classifyUpgradePath('/ws?x=1')).toBe('ws');
  });

  it('FND-WS-02: /ws? with an empty query classifies as ws', () => {
    expect(classifyUpgradePath('/ws?')).toBe('ws');
  });

  it('FND-WS-02: query values containing a path do not change the classification', () => {
    expect(classifyUpgradePath('/ws?x=/other')).toBe('ws');
  });

  it('FND-WS-01: trailing slash /ws/ classifies as other', () => {
    expect(classifyUpgradePath('/ws/')).toBe('other');
  });

  it('FND-WS-01: uppercase /WS classifies as other', () => {
    expect(classifyUpgradePath('/WS')).toBe('other');
  });

  it('FND-WS-01: sub-path /ws/x classifies as other', () => {
    expect(classifyUpgradePath('/ws/x')).toBe('other');
  });

  it('FND-WS-01: root / classifies as other', () => {
    expect(classifyUpgradePath('/')).toBe('other');
  });

  it('FND-WS-01: prefix-sharing /wsx classifies as other', () => {
    expect(classifyUpgradePath('/wsx')).toBe('other');
  });

  it('FND-WS-01: fragment-style /ws#x classifies as other', () => {
    expect(classifyUpgradePath('/ws#x')).toBe('other');
  });

  it('FND-WS-01: query-first ?/ws has an empty path and classifies as other', () => {
    expect(classifyUpgradePath('?/ws')).toBe('other');
  });

  it('FND-WS-01: empty target classifies as other', () => {
    expect(classifyUpgradePath('')).toBe('other');
  });
});
