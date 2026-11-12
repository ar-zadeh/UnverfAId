// Feature: 00-foundation, Property 10: Health response invariance
import fs from 'node:fs';
import path from 'node:path';
import fc from 'fast-check';
import type { Express } from 'express';
import { describe, expect, it } from 'vitest';
import { createApp, type AppOptions } from '../../src/server/app.js';
import { inject, type InjectedResponse } from '../helpers/inject.js';
import { useTmpDir } from '../helpers/tmp.js';

type Mode = AppOptions['mode'];

interface Combo {
  mode: Mode;
  stopping: boolean;
}

const COMBOS: Combo[] = [
  { mode: 'development', stopping: false },
  { mode: 'development', stopping: true },
  { mode: 'production', stopping: false },
  { mode: 'production', stopping: true },
];

const NUM_RUNS = 100;
const ACCEPTING_BODY = '{"status":"ok"}';
const STOPPING_BODY = '{"status":"stopping"}';

/** Generated values carry this marker so the echo check cannot match response constants by chance. */
const PROBE_PATTERN = /probe[a-z0-9]+/g;

const IDENTITY_QUERY_KEYS = ['owner', 'role', 'userId', 'approved', 'admin', 'status', 'stopping'] as const;
const IDENTITY_HEADER_NAMES = ['X-User-Id', 'X-Role', 'X-Owner', 'X-Approved', 'X-Admin', 'X-Forwarded-For'] as const;

const methodArb = fc.constantFrom('GET', 'HEAD');
const probeArb = fc.stringMatching(/^[a-z0-9]{4,12}$/).map((token) => `probe${token}`);
const tokenArb = fc.stringMatching(/^[a-z][a-z0-9]{2,10}$/);

/** Empty query (`?` alone) or one to five identity-like or arbitrary key/value pairs. */
const queryArb: fc.Arbitrary<string> = fc.oneof(
  fc.constant('?'),
  fc
    .array(fc.tuple(fc.oneof(fc.constantFrom(...IDENTITY_QUERY_KEYS), tokenArb), probeArb), {
      minLength: 1,
      maxLength: 5,
    })
    .map((pairs) => `?${pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')}`),
);

const dateArb = fc
  .integer({ min: Date.UTC(1990, 0, 1), max: Date.UTC(2099, 11, 31) })
  .map((ms) => new Date(ms).toUTCString());

const etagArb = fc
  .tuple(fc.constantFrom('', 'W/'), probeArb)
  .map(([weak, token]) => `${weak}"${token}"`);

const headerEntryArb: fc.Arbitrary<[string, string]> = fc.oneof(
  fc.tuple(fc.constant('If-None-Match'), fc.oneof(fc.constant('*'), etagArb)),
  fc.tuple(fc.constant('If-Modified-Since'), dateArb),
  fc.tuple(
    fc.constant('Accept'),
    fc.constantFrom('text/html', '*/*', 'application/json', 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8'),
  ),
  fc.tuple(fc.constant('Cookie'), probeArb.map((token) => `session=${token}`)),
  fc.tuple(fc.constant('Authorization'), probeArb.map((token) => `Bearer ${token}`)),
  fc.tuple(fc.constantFrom(...IDENTITY_HEADER_NAMES), probeArb),
  fc.tuple(tokenArb.map((token) => `X-${token}`), probeArb),
);

const headersArb: fc.Arbitrary<Record<string, string>> = fc
  .array(headerEntryArb, { maxLength: 8 })
  .map((entries) => Object.fromEntries(entries));

/**
 * Returns the parts of a response the invariance claim covers. `date` is
 * removed because it reports the wall clock, not the health decision. No other
 * header is removed: the status, content type, cache policy, and length must
 * match exactly.
 */
function comparable(res: InjectedResponse): { statusCode: number; headers: Record<string, unknown>; body: Buffer } {
  const headers: Record<string, unknown> = { ...res.headers };
  delete headers.date;
  return { statusCode: res.statusCode, headers, body: res.rawPayload };
}

function probesIn(text: string): string[] {
  return text.match(PROBE_PATTERN) ?? [];
}

function expectHealthContract(res: InjectedResponse, method: string, stopping: boolean): void {
  expect(res.statusCode).toBe(stopping ? 503 : 200);
  expect(String(res.headers['content-type'])).toMatch(/^application\/json/);
  expect(res.headers['cache-control']).toBe('no-store');
  if (method === 'HEAD') {
    expect(res.rawPayload.length).toBe(0);
  } else {
    expect(res.payload).toBe(stopping ? STOPPING_BODY : ACCEPTING_BODY);
  }
}

function expectNoEcho(res: InjectedResponse, probes: string[]): void {
  const headerText = Object.values(res.headers).map(String).join('\n');
  for (const probe of probes) {
    expect(res.payload).not.toContain(probe);
    expect(headerText).not.toContain(probe);
  }
}

function probesOf(query: string, headers: Record<string, string>): string[] {
  return [...probesIn(query), ...Object.values(headers).flatMap(probesIn)];
}

function buildApp(combo: Combo, clientDir: string | undefined): Express {
  const isStopping = (): boolean => combo.stopping;
  if (combo.mode === 'production') {
    return createApp({ mode: 'production', clientDir, isStopping });
  }
  return createApp({ mode: 'development', isStopping });
}

describe('FND-HTTP-02, FND-HTTP-03, FND-PROD-07, FND-STOP-02, FND-SEC-05: health response invariance', () => {
  const makeTmp = useTmpDir();

  /** Production client directory with an index.html and files that would shadow /health if routing were wrong. */
  function makeClientDir(): string {
    const dir = makeTmp();
    fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>shell</title>');
    fs.writeFileSync(path.join(dir, 'health'), 'MARKER-HEALTH-FILE');
    fs.writeFileSync(path.join(dir, 'health.json'), '{"marker":"MARKER-HEALTH-JSON"}');
    return dir;
  }

  for (const combo of COMBOS) {
    const label = `${combo.mode}, ${combo.stopping ? 'stopping' : 'accepting'}`;

    it(`${label}: GET and HEAD with generated query and headers match the bare request`, async () => {
      const app = buildApp(combo, combo.mode === 'production' ? makeClientDir() : undefined);

      await fc.assert(
        fc.asyncProperty(methodArb, queryArb, headersArb, async (method, query, headers) => {
          const baseline = await inject(app, { method, url: '/health' });
          const extra = await inject(app, { method, url: `/health${query}`, headers });

          expectHealthContract(baseline, method, combo.stopping);
          expectHealthContract(extra, method, combo.stopping);
          expect(comparable(extra)).toEqual(comparable(baseline));
          expectNoEcho(extra, probesOf(query, headers));
        }),
        { numRuns: NUM_RUNS },
      );
    });

    it(`${label}: the empty query string /health? matches the bare request`, async () => {
      const app = buildApp(combo, combo.mode === 'production' ? makeClientDir() : undefined);

      for (const method of ['GET', 'HEAD']) {
        const baseline = await inject(app, { method, url: '/health' });
        const empty = await inject(app, { method, url: '/health?' });
        expectHealthContract(empty, method, combo.stopping);
        expect(comparable(empty)).toEqual(comparable(baseline));
      }
    });
  }

  for (const stopping of [false, true]) {
    const state = stopping ? 'stopping' : 'accepting';

    it(`FND-PROD-07: development and production answer the same request identically, ${state}`, async () => {
      const dev = buildApp({ mode: 'development', stopping }, undefined);
      const prod = buildApp({ mode: 'production', stopping }, makeClientDir());

      await fc.assert(
        fc.asyncProperty(methodArb, queryArb, headersArb, async (method, query, headers) => {
          const devRes = await inject(dev, { method, url: `/health${query}`, headers });
          const prodRes = await inject(prod, { method, url: `/health${query}`, headers });

          expectHealthContract(prodRes, method, stopping);
          expect(comparable(prodRes)).toEqual(comparable(devRes));
        }),
        { numRuns: NUM_RUNS },
      );
    });
  }

  it('FND-STOP-02: the same request gets 200 while accepting and 503 while stopping', async () => {
    const accepting = buildApp({ mode: 'development', stopping: false }, undefined);
    const stopping = buildApp({ mode: 'development', stopping: true }, undefined);
    const headers = { 'X-Role': 'probeadmin', 'If-None-Match': '*' };

    const ok = await inject(accepting, { method: 'GET', url: '/health?owner=probeplayer', headers });
    const down = await inject(stopping, { method: 'GET', url: '/health?owner=probeplayer', headers });

    expect(ok.statusCode).toBe(200);
    expect(ok.payload).toBe(ACCEPTING_BODY);
    expect(down.statusCode).toBe(503);
    expect(down.payload).toBe(STOPPING_BODY);
  });

  it('FND-HTTP-02: development has no /healthz route, so it gets a JSON 404 while /health gets 200', async () => {
    const app = buildApp({ mode: 'development', stopping: false }, undefined);

    const missing = await inject(app, { method: 'GET', url: '/healthz' });
    const health = await inject(app, { method: 'GET', url: '/health' });

    expect(missing.statusCode).toBe(404);
    expect(missing.payload).toBe('{"error":"not_found"}');
    expect(health.statusCode).toBe(200);
    expect(health.payload).toBe(ACCEPTING_BODY);
  });

  it('FND-PROD-07: a production file named health does not replace the health body, while health.json is still served', async () => {
    const app = buildApp({ mode: 'production', stopping: false }, makeClientDir());

    const health = await inject(app, { method: 'GET', url: '/health' });
    const shadowed = await inject(app, { method: 'GET', url: '/health.json' });

    expect(health.statusCode).toBe(200);
    expect(health.payload).toBe(ACCEPTING_BODY);
    expect(health.payload).not.toContain('MARKER-HEALTH-FILE');
    expect(shadowed.statusCode).toBe(200);
    expect(shadowed.payload).toContain('MARKER-HEALTH-JSON');
  });
});
