// Feature: 00-foundation, Property 11: Health rejects other methods
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app.js';
import { inject, type InjectedResponse } from '../helpers/inject.js';
import { useTmpDir } from '../helpers/tmp.js';

const SHELL_HTML = '<!doctype html><html><head><title>Shell marker</title></head><body>index</body></html>';
const MODES = ['development', 'production'] as const;
const MIN_METHOD_COUNT = 25;

/**
 * Every method token in Node's `http.METHODS` except GET and HEAD. Each one
 * reaches the app through light-my-request and gets 405 from the probe run
 * (CONNECT included), so no token is excluded.
 */
const METHOD_TOKENS: readonly string[] = http.METHODS.filter((m) => m !== 'GET' && m !== 'HEAD');

const tmpDir = useTmpDir();

function buildApp(mode: (typeof MODES)[number], isStopping: () => boolean) {
  if (mode === 'development') {
    return createApp({ mode, isStopping });
  }
  const clientDir = tmpDir();
  fs.writeFileSync(path.join(clientDir, 'index.html'), SHELL_HTML);
  return createApp({ mode, clientDir, isStopping });
}

/**
 * Checks every part of the FND-HTTP-07 answer. `label` is shown in failures so
 * the failing mode, method, and URL are visible.
 */
function assertMethodRejected(response: InjectedResponse, label: string): void {
  expect(response.statusCode, label).toBe(405);

  const allow = response.headers.allow;
  expect(typeof allow, label).toBe('string');
  const listed = String(allow).split(',').map((item) => item.trim());
  expect(new Set(listed), label).toEqual(new Set(['GET', 'HEAD']));

  expect(String(response.headers['content-type']), label).toMatch(/^application\/json/);
  expect(response.payload, label).not.toBe(SHELL_HTML);

  // JSON.parse throws on a non-JSON body, which fails the test.
  const body: unknown = JSON.parse(response.payload);
  expect(typeof body === 'object' && body !== null && !Array.isArray(body), label).toBe(true);
  expect(body, label).toHaveProperty('error');
}

const modeArb = fc.constantFrom(...MODES);
const stoppingArb = fc.boolean();
const methodArb = fc.record({
  token: fc.constantFrom(...METHOD_TOKENS),
  // light-my-request uppercases the method, so this exercises the same route.
  lowercase: fc.boolean(),
});
const queryArb = fc.oneof(fc.constant(''), fc.stringMatching(/^\?[a-z]{1,6}=[0-9]{0,4}$/));
// Bodies are optional. They do not change the 405 answer for any method.
const bodyArb = fc.oneof(fc.constant(undefined), fc.string({ maxLength: 32 }));

describe('Property 11: health rejects other methods (FND-HTTP-07)', () => {
  it('FND-HTTP-07: the method set holds at least 25 tokens', () => {
    expect(METHOD_TOKENS.length).toBeGreaterThanOrEqual(MIN_METHOD_COUNT);
  });

  it('FND-HTTP-07: any method other than GET or HEAD gets 405, Allow GET and HEAD, a JSON type, and a JSON object body', async () => {
    await fc.assert(
      fc.asyncProperty(
        modeArb,
        stoppingArb,
        methodArb,
        queryArb,
        bodyArb,
        async (mode, stopping, { token, lowercase }, query, payload) => {
          const method = lowercase ? token.toLowerCase() : token;
          const url = `/health${query}`;
          const app = buildApp(mode, () => stopping);
          const response = await inject(app, { method, url, payload });
          assertMethodRejected(response, `${mode} stopping=${stopping} ${method} ${url}`);
        },
      ),
      { numRuns: 100 },
    );
  });

  it.each(METHOD_TOKENS)(
    'FND-HTTP-07: %s on /health gets 405 in both modes, while stopping and accepting',
    async (method) => {
      for (const mode of MODES) {
        for (const stopping of [false, true]) {
          const app = buildApp(mode, () => stopping);
          const response = await inject(app, { method, url: '/health' });
          assertMethodRejected(response, `${mode} stopping=${stopping} ${method}`);
        }
      }
    },
  );

  // Contrast: a constant-405 handler would pass the checks above. GET and HEAD
  // on the same apps must still reach the health answer, with no Allow header.
  it('FND-HTTP-07: GET and HEAD on the same apps give 200 or 503 with no Allow header', async () => {
    await fc.assert(
      fc.asyncProperty(modeArb, stoppingArb, async (mode, stopping) => {
        const app = buildApp(mode, () => stopping);
        for (const method of ['GET', 'HEAD']) {
          const response = await inject(app, { method, url: '/health' });
          expect(response.statusCode, `${mode} stopping=${stopping} ${method}`).toBe(
            stopping ? 503 : 200,
          );
          expect(response.headers.allow, `${mode} stopping=${stopping} ${method}`).toBeUndefined();
        }
      }),
      { numRuns: 100 },
    );
  });
});
