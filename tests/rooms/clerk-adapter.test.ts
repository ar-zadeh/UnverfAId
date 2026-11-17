import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, onTestFinished } from 'vitest';
import { IdentityError, type IdentityProvider } from '../../src/server/access.js';
import { buildAccounts, loadAccountSettings } from '../../src/server/accounts.js';
import { ClerkIdentityProvider } from '../../src/server/identity-clerk.js';
import { OriginPolicy } from '../../src/server/origin.js';
import { ResendNotifier } from '../../src/server/notifier-resend.js';
import {
  FAKE_SECRET_KEY,
  clerkUser,
  makeKeyPair,
  signToken,
  startFakeClerk,
  startFakeMailApi,
  type FakeClerk,
  type KeyPair,
} from '../helpers/fake-clerk.js';
import { httpRequest, startTestServer, useTestServers } from '../helpers/server.js';

useTestServers();

let pair: KeyPair;
let otherPair: KeyPair;

beforeAll(() => {
  pair = makeKeyPair('kid-main');
  otherPair = makeKeyPair('kid-other');
});

const signal = (): AbortSignal => new AbortController().signal;

async function failureKind(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    return 'resolved';
  } catch (error) {
    return error instanceof IdentityError ? error.kind : `other:${String(error)}`;
  }
}

describe('Clerk session token verification', () => {
  it('accepts permitted azp origins and supports a token without azp', async () => {
    const provider = new ClerkIdentityProvider({
      secretKey: FAKE_SECRET_KEY, jwtKey: pair.publicPem,
      isAuthorizedParty: origin => origin === 'https://game.example.test',
    });
    for (const claims of [{ azp: 'https://game.example.test' }, {}]) {
      expect(await provider.verifyToken(signToken(pair, claims), signal())).toMatchObject({ userId: 'user_pat' });
    }
  });

  it.each(['https://unrelated.example.test', '', null, ['https://game.example.test']])('refuses a correctly signed token with unauthorized azp %j', async (azp) => {
    const provider = new ClerkIdentityProvider({
      secretKey: FAKE_SECRET_KEY, jwtKey: pair.publicPem,
      isAuthorizedParty: origin => origin === 'https://game.example.test',
    });
    expect(await failureKind(provider.verifyToken(signToken(pair, { azp }), signal()))).toBe('unauthenticated');
  });

  it('does not silently allow an azp claim when no application origin policy was supplied', async () => {
    const provider = new ClerkIdentityProvider({ secretKey: FAKE_SECRET_KEY, jwtKey: pair.publicPem });
    expect(await failureKind(provider.verifyToken(signToken(pair, { azp: 'https://unrelated.example.test' }), signal()))).toBe('unauthenticated');
  });

  it('accepts a signed token with CLERK_JWT_KEY, as a PEM or as a one-line value with escaped newlines', async () => {
    const clerk = await startFakeClerk([pair]);
    onTestFinished(() => clerk.close());
    const token = signToken(pair);
    for (const jwtKey of [pair.publicPem, pair.publicPem.replace(/\n/g, '\\n'), pair.publicPem.split('\n').slice(1, -2).join('')]) {
      const provider = new ClerkIdentityProvider({ secretKey: FAKE_SECRET_KEY, apiUrl: clerk.url, jwtKey });
      const claims = await provider.verifyToken(token, signal());
      expect(claims).toMatchObject({ userId: 'user_pat', sessionId: 'sess_pat' });
    }
    expect(clerk.calls).toEqual([]);
  });

  it.each([
    ['an expired token', (p: KeyPair) => signToken(p, { exp: Math.floor(Date.now() / 1000) - 600 })],
    ['a token not valid yet', (p: KeyPair) => signToken(p, { nbf: Math.floor(Date.now() / 1000) + 600 })],
    ['a token without a session', (p: KeyPair) => signToken(p, { sid: undefined })],
    ['a token without a subject', (p: KeyPair) => signToken(p, { sub: undefined })],
    ['a token without an expiry', (p: KeyPair) => signToken(p, { exp: undefined })],
    ['a token signed by another key', () => signToken(otherPair)],
    ['an HS256 token', (p: KeyPair) => signToken(p, {}, { alg: 'HS256' })],
    ['an unsigned token', (p: KeyPair) => signToken(p, {}, { alg: 'none' })],
  ])('refuses %s as unauthenticated', async (_name, make) => {
    const provider = new ClerkIdentityProvider({ secretKey: FAKE_SECRET_KEY, jwtKey: pair.publicPem });
    expect(await failureKind(provider.verifyToken(make(pair), signal()))).toBe('unauthenticated');
  });

  it('refuses a tampered payload and a token that is not three parts', async () => {
    const provider = new ClerkIdentityProvider({ secretKey: FAKE_SECRET_KEY, jwtKey: pair.publicPem });
    const [head, , sig] = signToken(pair).split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 'user_boss', sid: 'sess_pat', exp: 4_102_444_800 })).toString('base64url');
    expect(await failureKind(provider.verifyToken(`${head}.${forged}.${sig}`, signal()))).toBe('unauthenticated');
    expect(await failureKind(provider.verifyToken('abc.def', signal()))).toBe('unauthenticated');
    expect(await failureKind(provider.verifyToken('', signal()))).toBe('unauthenticated');
  });

  it('without CLERK_JWT_KEY it reads the instance key set by secret key, caches it, and refetches for an unknown key id', async () => {
    const clerk = await startFakeClerk([pair]);
    onTestFinished(() => clerk.close());
    const provider = new ClerkIdentityProvider({ secretKey: FAKE_SECRET_KEY, apiUrl: clerk.url });
    await provider.verifyToken(signToken(pair), signal());
    await provider.verifyToken(signToken(pair), signal());
    expect(clerk.calls.filter((call) => call === 'GET /v1/jwks')).toHaveLength(1);

    const stranger = makeKeyPair('kid-unknown');
    expect(await failureKind(provider.verifyToken(signToken(stranger), signal()))).toBe('unauthenticated');
    expect(clerk.calls.filter((call) => call === 'GET /v1/jwks')).toHaveLength(2);
  });

  it('reports a key-set failure as unavailable, not as a bad token', async () => {
    const clerk = await startFakeClerk([pair]);
    onTestFinished(() => clerk.close());
    clerk.failNext = { prefix: '/v1/jwks', status: 500 };
    const provider = new ClerkIdentityProvider({ secretKey: FAKE_SECRET_KEY, apiUrl: clerk.url });
    expect(await failureKind(provider.verifyToken(signToken(pair), signal()))).toBe('unavailable');
    expect(await failureKind(new ClerkIdentityProvider({ secretKey: FAKE_SECRET_KEY, apiUrl: 'http://127.0.0.1:1' }).verifyToken(signToken(pair), signal()))).toBe('unavailable');
  });

  it('rejects a CLERK_JWT_KEY that is not a public key', () => {
    expect(() => new ClerkIdentityProvider({ secretKey: FAKE_SECRET_KEY, jwtKey: 'not a key' })).toThrow(IdentityError);
  });
});

describe('Clerk live reads and metadata writes', () => {
  let clerk: FakeClerk;
  let provider: IdentityProvider;

  beforeAll(async () => {
    clerk = await startFakeClerk([pair]);
    provider = new ClerkIdentityProvider({ secretKey: FAKE_SECRET_KEY, apiUrl: clerk.url, jwtKey: pair.publicPem });
  });
  afterAll(async () => {
    await clerk.close();
  });

  it('maps a user: verified primary email, flags, name, and private metadata only', async () => {
    clerk.users.set('user_pat', { ...clerkUser('pat', { metadata: { gameAccess: { status: 'pending' }, other: 1 } }), banned: true });
    clerk.users.get('user_pat')!.public_metadata = { gameAccess: { status: 'approved' } };
    const user = await provider.getUser('user_pat', signal());
    expect(user).toEqual({
      id: 'user_pat',
      name: 'Pat Player',
      banned: true,
      locked: false,
      primaryEmail: { address: 'pat@example.test', verified: true },
      privateMetadata: { gameAccess: { status: 'pending' }, other: 1 },
    });
  });

  it('treats an unverified or missing primary email as such, and ignores secondary addresses', async () => {
    clerk.users.set('user_unv', clerkUser('unv', { verified: false }));
    clerk.users.set('user_none', clerkUser('none', { email: null }));
    const secondary = clerkUser('sec');
    secondary.email_addresses.push({ id: 'idn_other', email_address: 'boss@example.test', verification: { status: 'verified' } });
    clerk.users.set('user_sec', secondary);
    expect((await provider.getUser('user_unv', signal())).primaryEmail).toEqual({ address: 'unv@example.test', verified: false });
    expect((await provider.getUser('user_none', signal())).primaryEmail).toBeNull();
    expect((await provider.getUser('user_sec', signal())).primaryEmail?.address).toBe('sec@example.test');
  });

  it('maps a session and answers 404 as unauthenticated for a session and not_found for a user', async () => {
    clerk.sessions.set('sess_pat', { id: 'sess_pat', user_id: 'user_pat', status: 'active', expire_at: Date.now() + 60_000 });
    clerk.sessions.set('sess_old', { id: 'sess_old', user_id: 'user_pat', status: 'revoked', expire_at: Date.now() + 60_000 });
    expect(await provider.getSession('sess_pat', signal())).toMatchObject({ userId: 'user_pat', active: true });
    expect((await provider.getSession('sess_old', signal())).active).toBe(false);
    expect(await failureKind(provider.getSession('sess_missing', signal()))).toBe('unauthenticated');
    expect(await failureKind(provider.getUser('user_missing', signal()))).toBe('not_found');
  });

  it('writes only private metadata and keeps its other keys; public metadata is never touched', async () => {
    clerk.users.set('user_w', clerkUser('w', { metadata: { keepMe: 'yes', gameAccess: { status: 'pending', requestedAt: 'old' } } }));
    await provider.saveGameAccess('user_w', { status: 'approved', requestedAt: 'old', reviewedBy: 'user_boss' }, signal());
    expect(clerk.users.get('user_w')?.private_metadata).toEqual({
      keepMe: 'yes',
      gameAccess: { status: 'approved', requestedAt: 'old', reviewedBy: 'user_boss' },
    });
    expect(clerk.users.get('user_w')?.public_metadata).toEqual({});
    const body = clerk.patches.at(-1) as Record<string, unknown>;
    expect(Object.keys(body)).toEqual(['private_metadata']);
  });

  it('lists a page with the total count', async () => {
    const listClerk = await startFakeClerk([pair]);
    onTestFinished(() => listClerk.close());
    for (let i = 0; i < 5; i += 1) {
      listClerk.users.set(`user_l${i}`, clerkUser(`l${i}`));
    }
    const live = new ClerkIdentityProvider({ secretKey: FAKE_SECRET_KEY, apiUrl: listClerk.url });
    const page = await live.listUsers(3, 100, signal());
    expect(page.users.map((u) => u.id)).toEqual(['user_l3', 'user_l4']);
    expect(page.totalCount).toBe(5);
  });

  it('maps provider rate limits, server errors, and rejected credentials to unavailable, never to a user refusal', async () => {
    const bad = new ClerkIdentityProvider({ secretKey: 'sk_wrong', apiUrl: clerk.url });
    expect(await failureKind(bad.getUser('user_pat', signal()))).toBe('unavailable');
    for (const status of [429, 500, 503]) {
      clerk.failNext = { prefix: '/v1/users/user_pat', status };
      expect(await failureKind(provider.getUser('user_pat', signal())), String(status)).toBe('unavailable');
    }
  });
});

describe('owner notification email', () => {
  it('sends to the owner only, with a stable idempotency key, a review link, and no approval capability', async () => {
    const mail = await startFakeMailApi();
    onTestFinished(() => mail.close());
    const notifier = new ResendNotifier({
      apiKey: 're_fixture',
      from: 'Game <noreply@example.test>',
      ownerEmail: 'boss@example.test',
      appUrl: 'https://game.example.test',
      apiUrl: mail.url,
    });
    await notifier.notify(
      { idempotencyKey: 'user_pat:abc123', userId: 'user_pat', name: 'Pat\r\nBcc: x@evil.test', email: 'pat@example.test', requestedAt: '2025-01-01T00:00:00.000Z' },
      signal(),
    );
    const sent = mail.requests[0];
    expect(sent?.headers.authorization).toBe('Bearer re_fixture');
    expect(sent?.headers['idempotency-key']).toBe('user_pat:abc123');
    const body = sent?.body as { from: string; to: string[]; subject: string; text: string };
    expect(body.to).toEqual(['boss@example.test']);
    expect(body.from).toBe('Game <noreply@example.test>');
    expect(body.subject).toBe('Access request from Pat Bcc: x@evil.test');
    expect(body.text).toContain('https://game.example.test/access-review?user=user_pat');
    expect(body.text).toContain('pat@example.test');
    expect(body.text).toContain('Opening this link does not approve access.');
    expect(body.text).not.toMatch(/token|secret|re_fixture|approve=|decision=/i);
  });

  it('fails when the provider refuses, so the request stays pending and retryable', async () => {
    const mail = await startFakeMailApi();
    onTestFinished(() => mail.close());
    mail.status = 422;
    const notifier = new ResendNotifier({
      apiKey: 're_fixture',
      from: 'noreply@example.test',
      ownerEmail: 'boss@example.test',
      appUrl: 'https://game.example.test',
      apiUrl: mail.url,
    });
    await expect(
      notifier.notify({ idempotencyKey: 'k', userId: 'user_pat', name: 'Pat', email: 'pat@example.test', requestedAt: 'x' }, signal()),
    ).rejects.toThrow(/422/);
  });
});

describe('account settings', () => {
  it('permits only the configured application origin in production, with loopback development origins as a local fallback', () => {
    const production = new OriginPolicy({ publicUrl: 'https://game.example.test', allowHostOrigin: false });
    const development = new OriginPolicy({ publicUrl: 'https://game.example.test', allowHostOrigin: true });
    expect(production.isAuthorizedParty('https://game.example.test')).toBe(true);
    for (const origin of ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://[::1]:5173']) {
      expect(production.isAuthorizedParty(origin)).toBe(false);
      expect(development.isAuthorizedParty(origin)).toBe(true);
    }
    for (const origin of ['https://unrelated.example.test', 'http://localhost.evil.test:5173', 'null', 'https://game.example.test/path']) {
      expect(production.isAuthorizedParty(origin)).toBe(false);
      expect(development.isAuthorizedParty(origin)).toBe(false);
    }
  });

  it('SE-03: a request that reached this machine on a loopback host may carry that same host as its origin, in any mode', () => {
    const production = new OriginPolicy({ publicUrl: 'https://game.example.test', allowHostOrigin: false });
    expect(production.isAllowed('https://game.example.test', 'game.example.test')).toBe(true);
    for (const [origin, host] of [
      ['http://localhost:3000', 'localhost:3000'],
      ['http://127.0.0.1:3000', '127.0.0.1:3000'],
      ['http://[::1]:3000', '[::1]:3000'],
      ['https://localhost:3000', 'localhost:3000'],
    ] as const) {
      expect(production.isAllowed(origin, host)).toBe(true);
    }
    // Every other case keeps the exact-origin rule: another port, another host, a non-loopback Host.
    for (const [origin, host] of [
      ['http://localhost:3001', 'localhost:3000'],
      ['http://evil.example.test', 'localhost:3000'],
      ['http://game.example.test', 'game.example.test'],
      ['http://192.168.1.20:3000', '192.168.1.20:3000'],
      ['http://localhost:3000', 'localhost:3000@evil.test'],
      ['http://localhost:3000', undefined],
    ] as const) {
      expect(production.isAllowed(origin, host)).toBe(false);
    }
  });

  it('SE-03: a loopback authorized party is accepted only by a local server, never by a public production one', () => {
    const local = new OriginPolicy({ publicUrl: 'http://localhost:5173', allowHostOrigin: false });
    expect(local.isAuthorizedParty('http://localhost:3000')).toBe(true);
    expect(local.isAuthorizedParty('http://localhost:5173')).toBe(true);
    expect(local.isAuthorizedParty('https://unrelated.example.test')).toBe(false);
    const publicProduction = new OriginPolicy({ publicUrl: 'https://game.example.test', allowHostOrigin: false });
    expect(publicProduction.isAuthorizedParty('http://localhost:3000')).toBe(false);
  });

  const base = {
    GAME_OWNER_EMAIL: ' Boss@Example.Test ',
    CLERK_SECRET_KEY: 'sk_test_x',
    APP_PUBLIC_URL: 'http://localhost:5173/',
  };

  it('reads and normalizes the settings', () => {
    expect(loadAccountSettings(base, 'development')).toMatchObject({
      ownerEmail: 'boss@example.test',
      appUrl: 'http://localhost:5173',
      resendApiKey: undefined,
    });
  });

  it.each([
    ['no owner email', { ...base, GAME_OWNER_EMAIL: '' }],
    ['an owner value that is not an email', { ...base, GAME_OWNER_EMAIL: 'sentinel_GAME_OWNER_EMAIL_abc' }],
    ['no secret key', { ...base, CLERK_SECRET_KEY: undefined }],
    ['an app URL with credentials', { ...base, APP_PUBLIC_URL: 'https://user:pw@game.example.test' }],
    ['an app URL that is not http(s)', { ...base, APP_PUBLIC_URL: 'ftp://game.example.test' }],
    ['an app URL that is not a URL', { ...base, APP_PUBLIC_URL: 'sentinel_APP_PUBLIC_URL_abc' }],
    ['an API URL that is not a URL', { ...base, CLERK_API_URL: 'nope' }],
  ])('refuses %s', (_name, env) => {
    expect(loadAccountSettings(env, 'development')).toBeNull();
  });

  it('requires an HTTPS public URL in production, and allows no public URL only in development', () => {
    expect(loadAccountSettings({ ...base, APP_PUBLIC_URL: 'http://game.example.test' }, 'production')).toBeNull();
    expect(loadAccountSettings({ ...base, APP_PUBLIC_URL: undefined }, 'production')).toBeNull();
    expect(loadAccountSettings({ ...base, APP_PUBLIC_URL: 'https://game.example.test' }, 'production')).not.toBeNull();
    expect(loadAccountSettings({ ...base, APP_PUBLIC_URL: undefined }, 'development')?.appUrl).toBeNull();
  });

  it('SE-03: production accepts an http app URL only for this machine and keeps https for every other host', () => {
    for (const url of ['http://localhost:5173', 'http://127.0.0.1:3000', 'http://[::1]:3000']) {
      expect(loadAccountSettings({ ...base, APP_PUBLIC_URL: url }, 'production')?.appUrl).toBe(url);
    }
    for (const url of ['http://game.example.test', 'http://localhost.evil.test:5173', 'http://192.168.1.20:3000']) {
      expect(loadAccountSettings({ ...base, APP_PUBLIC_URL: url }, 'production')).toBeNull();
    }
  });

  it('SE-01: the sender of the owner email defaults, and APPROVAL_EMAIL_FROM overrides it', () => {
    expect(loadAccountSettings({ ...base, RESEND_API_KEY: 're_x' }, 'production')).toMatchObject({
      resendApiKey: 're_x',
      approvalEmailFrom: 'AI Against Humanity <onboarding@resend.dev>',
    });
    const custom = loadAccountSettings({ ...base, RESEND_API_KEY: 're_x', APPROVAL_EMAIL_FROM: 'Game <noreply@example.test>' }, 'production');
    expect(custom?.approvalEmailFrom).toBe('Game <noreply@example.test>');
  });

  it('lets the environment override game-access.config.json, and refuses an invalid file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aah-access-'));
    onTestFinished(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });
    fs.writeFileSync(path.join(dir, 'game-access.config.json'), JSON.stringify({ ownerEmail: 'file@example.test', appUrl: 'https://file.example.test' }));
    const fromFile = loadAccountSettings({ CLERK_SECRET_KEY: 'sk' }, 'production', dir);
    expect(fromFile).toMatchObject({ ownerEmail: 'file@example.test', appUrl: 'https://file.example.test' });
    const overridden = loadAccountSettings({ CLERK_SECRET_KEY: 'sk', GAME_OWNER_EMAIL: 'env@example.test' }, 'production', dir);
    expect(overridden?.ownerEmail).toBe('env@example.test');

    fs.writeFileSync(path.join(dir, 'game-access.config.json'), JSON.stringify({ ownerEmail: 'file@example.test', extra: true }));
    expect(loadAccountSettings({ CLERK_SECRET_KEY: 'sk' }, 'production', dir)).toBeNull();
    fs.writeFileSync(path.join(dir, 'game-access.config.json'), '{ not json');
    expect(loadAccountSettings({ CLERK_SECRET_KEY: 'sk', GAME_OWNER_EMAIL: 'env@example.test', APP_PUBLIC_URL: 'https://x.example.test' }, 'production', dir)).toBeNull();
  });

  it('buildAccounts returns nothing for incomplete settings, so the server fails closed', () => {
    expect(buildAccounts({ env: {}, mode: 'development' })).toBeUndefined();
    expect(buildAccounts({ env: { ...base, CLERK_JWT_KEY: 'not a key' }, mode: 'development' })).toBeUndefined();
  });
});

describe('the real adapter behind the real server', () => {
  it('wires the configured public origin into Clerk JWT verification', async () => {
    const clerk = await startFakeClerk([pair]);
    onTestFinished(() => clerk.close());
    clerk.users.set('user_pat', clerkUser('pat', { metadata: { gameAccess: { status: 'approved' } } }));
    clerk.sessions.set('sess_pat', { id: 'sess_pat', user_id: 'user_pat', status: 'active', expire_at: Date.now() + 60_000 });
    const accounts = buildAccounts({
      mode: 'production',
      env: {
        GAME_OWNER_EMAIL: 'boss@example.test', CLERK_SECRET_KEY: FAKE_SECRET_KEY,
        CLERK_API_URL: clerk.url, CLERK_JWT_KEY: pair.publicPem, APP_PUBLIC_URL: 'https://game.example.test',
      },
    });
    if (accounts === undefined) throw new Error('test accounts are not configured');
    expect((await accounts.service.authenticate(signToken(pair, { azp: 'https://game.example.test' }))).access.status).toBe('approved');
    await expect(accounts.service.authenticate(signToken(pair, { azp: 'https://unrelated.example.test' }))).rejects.toMatchObject({ status: 401 });
  });

  it('SE-01: with only a Resend key and an app URL the owner is mailed, from the default sender', async () => {
    const clerk = await startFakeClerk([pair]);
    onTestFinished(() => clerk.close());
    const mail = await startFakeMailApi();
    onTestFinished(() => mail.close());
    clerk.users.set('user_pat', clerkUser('pat'));
    clerk.sessions.set('sess_pat', { id: 'sess_pat', user_id: 'user_pat', status: 'active', expire_at: Date.now() + 600_000 });
    const accounts = buildAccounts({
      env: {
        GAME_OWNER_EMAIL: 'boss@example.test',
        CLERK_SECRET_KEY: FAKE_SECRET_KEY,
        CLERK_API_URL: clerk.url,
        CLERK_JWT_KEY: pair.publicPem,
        RESEND_API_KEY: 're_fixture',
        APP_PUBLIC_URL: 'http://localhost:5173',
      },
      mode: 'production',
      fetch: (input, init) => fetch(String(input).replace('https://api.resend.com', mail.url), init),
    });
    if (accounts === undefined) throw new Error('test accounts are not configured');
    const account = await accounts.service.authenticate(signToken(pair, { sub: 'user_pat', sid: 'sess_pat' }));
    expect(await accounts.service.requestAccess(account)).toMatchObject({ requested: true, notified: true });
    expect(mail.requests).toHaveLength(1);
    expect(JSON.stringify(mail.requests[0])).toContain('onboarding@resend.dev');
  });

  it('signs in with a Clerk-style token, requests access, is approved by the owner, and gets a ticket', async () => {
    const clerk = await startFakeClerk([pair]);
    onTestFinished(() => clerk.close());
    const mail = await startFakeMailApi();
    onTestFinished(() => mail.close());
    clerk.users.set('user_boss', clerkUser('boss', { email: 'boss@example.test' }));
    clerk.users.set('user_pat', clerkUser('pat'));
    for (const label of ['boss', 'pat']) {
      clerk.sessions.set(`sess_${label}`, { id: `sess_${label}`, user_id: `user_${label}`, status: 'active', expire_at: Date.now() + 600_000 });
    }

    const accounts = buildAccounts({
      env: {
        GAME_OWNER_EMAIL: 'boss@example.test',
        CLERK_SECRET_KEY: FAKE_SECRET_KEY,
        CLERK_API_URL: clerk.url,
        CLERK_JWT_KEY: pair.publicPem,
        RESEND_API_KEY: 're_fixture',
        APPROVAL_EMAIL_FROM: 'noreply@example.test',
        APP_PUBLIC_URL: 'http://127.0.0.1',
      },
      mode: 'development',
      // The email adapter's base URL is fixed in production; the test redirects it here.
      fetch: (input, init) => {
        const url = String(input).replace('https://api.resend.com', mail.url);
        return fetch(url, init);
      },
    });
    expect(accounts).toBeDefined();
    const server = await startTestServer({ accounts });
    const origin = `http://127.0.0.1`;
    // Allowed origins: APP_PUBLIC_URL's origin, or the request's own Host in development.
    const call = async (method: string, target: string, token: string, body?: string) => {
      const response = await fetch(`http://127.0.0.1:${server.port}${target}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, Origin: origin, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body,
      });
      return { status: response.status, json: (await response.json()) as Record<string, unknown> };
    };
    const pat = signToken(pair, { sub: 'user_pat', sid: 'sess_pat' });
    const boss = signToken(pair, { sub: 'user_boss', sid: 'sess_boss' });

    expect((await call('GET', '/api/auth/session', pat)).json).toMatchObject({ status: 'pending', isOwner: false });
    expect((await call('GET', '/api/auth/session', boss)).json).toMatchObject({ status: 'approved', isOwner: true });
    const requested = await call('POST', '/api/auth/request-access', pat);
    expect(requested.json).toMatchObject({ status: 'pending', requested: true, notified: true });
    expect(mail.requests).toHaveLength(1);
    expect((await call('POST', '/api/auth/socket-ticket', pat)).status).toBe(403);

    const decided = await call('POST', '/api/auth/requests/user_pat', boss, JSON.stringify({ decision: 'approved' }));
    expect(decided.status).toBe(200);
    expect((await call('POST', '/api/auth/socket-ticket', pat)).status).toBe(200);
    expect(clerk.users.get('user_pat')?.private_metadata.gameAccess).toMatchObject({
      status: 'approved',
      reviewedBy: 'user_boss',
    });

    // An expired token and a forged one are refused before any provider read of the user.
    const expired = signToken(pair, { sub: 'user_pat', sid: 'sess_pat', exp: Math.floor(Date.now() / 1000) - 600 });
    expect((await call('GET', '/api/auth/session', expired)).status).toBe(401);
    expect((await call('GET', '/api/auth/session', signToken(otherPair, { sub: 'user_boss', sid: 'sess_boss' }))).status).toBe(401);
    expect((await httpRequest(server.port, 'GET', '/health')).status).toBe(200);
  });
});
