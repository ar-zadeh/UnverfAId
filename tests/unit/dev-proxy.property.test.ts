// Feature: 00-foundation, Property 5: Dev proxy prefix rules
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  API_PROXY_PATTERN,
  WS_PROXY_PATTERN,
  createViteConfig,
} from '../../vite.config.js';

type ProxyEntry = string | { ws?: boolean; target?: unknown };

// Vite's proxy keys come from the real config, not from this file. Vite treats a key
// that starts with "^" as a RegExp and tests it against req.url (path plus query).
const proxy = createViteConfig('serve', { PORT: '4321' }, undefined).server?.proxy ?? {};
const proxyKeys = Object.keys(proxy);

function wsFlag(entry: ProxyEntry | undefined): boolean {
  return typeof entry === 'object' && entry !== null && entry.ws === true;
}

const apiKey = proxyKeys.find((key) => !wsFlag(proxy[key]));
const wsKey = proxyKeys.find((key) => wsFlag(proxy[key]));

const apiRegex = new RegExp(apiKey ?? '^$');
const wsRegex = new RegExp(wsKey ?? '^$');

// Independent oracle. It uses no regex and no value from the config.
const pathOf = (t: string): string => t.split('?')[0] ?? '';
const apiExpected = (t: string): boolean => {
  const p = pathOf(t);
  return p === '/api' || p.startsWith('/api/');
};
const wsExpected = (t: string): boolean => {
  const p = pathOf(t);
  return p === '/ws' || p.startsWith('/ws/');
};

const segment = fc.oneof(
  fc.constantFrom('api', 'ws', 'apix', 'wsx', 'health', 'API', 'WS', 'a', '', 'api.', 'ws-'),
  fc.stringMatching(/^[A-Za-z0-9._~-]{0,6}$/),
);

const pathGen = fc
  .array(segment, { minLength: 0, maxLength: 4 })
  .map((segments) => '/' + segments.join('/'));

// Suffixes avoid "?", "#", and whitespace, so the path part of the target stays well formed.
const suffix = fc.string({ maxLength: 12 }).filter((s) => !/[?#\s]/.test(s));

// Near-miss prefixes such as "/apix", "/api-", and "/api.json" are common here.
const nearMissPathGen = fc
  .tuple(fc.constantFrom('/api', '/ws'), suffix)
  .map(([prefix, rest]) => prefix + rest);

const pathOnlyGen = fc.oneof(pathGen, nearMissPathGen);

const queryGen = fc.oneof(
  fc.constant(''),
  fc.stringMatching(/^[A-Za-z0-9=&%._~/-]{0,10}$/).map((q) => '?' + q),
);

const targetGen = fc.tuple(pathOnlyGen, queryGen).map(([p, q]) => p + q);

const EXAMPLE_TARGETS: [string][] = [
  ['/api'],
  ['/api/'],
  ['/api/x/y'],
  ['/api?x=1'],
  ['/apix'],
  ['/api-x'],
  ['/wsx'],
  ['/ws'],
  ['/ws/'],
  ['/ws?token=1'],
  ['/health'],
  ['/health?next=/api/x'],
  ['/'],
  ['/API'],
  ['/x/api'],
];

describe('Dev proxy prefix rules', () => {
  it('FND-DEV-01, FND-DEV-02, FND-DEV-03: derives exactly two proxy keys from createViteConfig, equal to the exported patterns', () => {
    expect(proxyKeys).toHaveLength(2);
    expect(proxyKeys.every((key) => key.startsWith('^'))).toBe(true);
    expect([...proxyKeys].sort()).toEqual([API_PROXY_PATTERN, WS_PROXY_PATTERN].sort());
    expect(apiKey).toBe(API_PROXY_PATTERN);
    expect(wsKey).toBe(WS_PROXY_PATTERN);
  });

  // FND-DEV-02 and FND-DEV-03 (contrast): only the ws entry sets ws: true.
  it('FND-DEV-03, FND-DEV-02: only the /ws entry has ws: true; the /api entry does not', () => {
    expect(wsFlag(proxy[API_PROXY_PATTERN])).toBe(false);
    expect(wsFlag(proxy[WS_PROXY_PATTERN])).toBe(true);
    expect(proxyKeys.filter((key) => wsFlag(proxy[key]))).toEqual([WS_PROXY_PATTERN]);
  });

  // Feature: 00-foundation, Property 5: Dev proxy prefix rules
  it('FND-DEV-01, FND-DEV-02, FND-DEV-03: for any request target, each proxy rule matches exactly when its prefix oracle does, and never both', () => {
    fc.assert(
      fc.property(targetGen, (t) => {
        expect(apiRegex.test(t)).toBe(apiExpected(t));
        expect(wsRegex.test(t)).toBe(wsExpected(t));
        expect(apiRegex.test(t) && wsRegex.test(t)).toBe(false);
      }),
      { numRuns: 500, examples: EXAMPLE_TARGETS },
    );
  });

  // Feature: 00-foundation, Property 5: Dev proxy prefix rules
  it('FND-DEV-01: no proxy rule matches a near-miss prefix such as /apix, /api-, /api.json, or /wsx', () => {
    fc.assert(
      fc.property(nearMissPathGen, queryGen, (p, q) => {
        const t = p + q;
        const pathNoQuery = pathOf(t);
        const isExactOrSlashPrefix =
          pathNoQuery === '/api' ||
          pathNoQuery.startsWith('/api/') ||
          pathNoQuery === '/ws' ||
          pathNoQuery.startsWith('/ws/');
        const matched = apiRegex.test(t) || wsRegex.test(t);
        expect(matched).toBe(isExactOrSlashPrefix);
      }),
      { numRuns: 500 },
    );
  });

  it.each<[string, boolean, boolean]>([
    ['/api', true, false],
    ['/api/', true, false],
    ['/api/x/y', true, false],
    ['/api?x=1', true, false],
    ['/apix', false, false],
    ['/api-x', false, false],
    ['/wsx', false, false],
    ['/ws', false, true],
    ['/ws/', false, true],
    ['/ws?token=1', false, true],
    ['/health', false, false],
    ['/health?next=/api/x', false, false],
    ['/', false, false],
    ['/API', false, false],
    ['/x/api', false, false],
  ])('FND-DEV-01, FND-DEV-02, FND-DEV-03: %s matches api=%s ws=%s', (t, api, ws) => {
    expect(apiExpected(t)).toBe(api);
    expect(wsExpected(t)).toBe(ws);
    expect(apiRegex.test(t)).toBe(api);
    expect(wsRegex.test(t)).toBe(ws);
  });
});
