import { describe, expect, it } from 'vitest';
import { AccessError, AccessService, requestIdFor, type Account } from '../../src/server/access.js';
import { TicketStore } from '../../src/server/socket-tickets.js';
import { FakeIdentity, FakeNotifier } from '../helpers/fake-identity.js';
import { principalFor, userIdFor } from '../helpers/identity.js';

const NOW = Date.parse('2025-06-01T12:00:00.000Z');
const OWNER_EMAIL = 'boss@example.test';

function setup(options: { notifier?: boolean; deadlineMs?: number } = {}) {
  let now = NOW;
  const identity = new FakeIdentity(() => now);
  const notifier = new FakeNotifier();
  const tickets = new TicketStore({ now: () => now });
  const revoked: string[] = [];
  const service = new AccessService({
    provider: identity,
    notifier: options.notifier === false ? null : notifier,
    ownerEmail: ` ${OWNER_EMAIL.toUpperCase()} `,
    tickets,
    now: () => now,
    deadlineMs: options.deadlineMs,
    onRevoked: (userId) => revoked.push(userId),
  });
  const owner = identity.addUser('boss', { email: OWNER_EMAIL });
  return {
    identity,
    notifier,
    service,
    revoked,
    ownerToken: owner,
    advance(ms: number) {
      now += ms;
    },
    auth: (token: string): Promise<Account> => service.authenticate(token),
  };
}

async function code(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return error instanceof AccessError ? `${error.status}:${error.code}` : `other:${String(error)}`;
  }
}

describe('session verification', () => {
  it('derives status in the documented order: unverified, owner, saved status, default pending', async () => {
    const s = setup();
    const unverified = s.identity.addUser('uv', { verified: false });
    const noEmail = s.identity.addUser('ne', { email: null });
    const plain = s.identity.addUser('pl');
    const approved = s.identity.addUser('ap');
    s.identity.setStatus('ap', 'approved');
    const denied = s.identity.addUser('dn');
    s.identity.setStatus('dn', 'denied');

    expect((await s.auth(unverified)).access).toMatchObject({ status: 'unverified', isOwner: false, requested: false });
    expect((await s.auth(noEmail)).access).toMatchObject({ status: 'unverified', email: null });
    expect((await s.auth(plain)).access).toMatchObject({ status: 'pending', requested: false, notified: false });
    expect((await s.auth(approved)).access).toMatchObject({ status: 'approved', isOwner: false, requested: true });
    expect((await s.auth(denied)).access).toMatchObject({ status: 'denied', requested: true });
    expect((await s.auth(s.ownerToken)).access).toMatchObject({ status: 'approved', isOwner: true });
  });

  it('matches the owner email case-insensitively but only for a verified primary address', async () => {
    const s = setup();
    const impostor = s.identity.addUser('imp', { email: OWNER_EMAIL.toUpperCase().replace('BOSS', 'Boss'), verified: false });
    expect((await s.auth(impostor)).access).toMatchObject({ status: 'unverified', isOwner: false });
    const mixedCase = s.identity.addUser('mixed', { email: 'BOSS@Example.Test' });
    expect((await s.auth(mixedCase)).access.isOwner).toBe(true);
  });

  it('ignores approval claimed anywhere except private metadata', async () => {
    const s = setup();
    const token = s.identity.addUser('sneaky', { extraMetadata: { approved: true, status: 'approved' } });
    expect((await s.auth(token)).access.status).toBe('pending');
  });

  it.each([
    ['a missing token', undefined],
    ['an empty token', ''],
    ['an unknown token', 'tok_nope'],
  ])('refuses %s with 401', async (_name, token) => {
    const s = setup();
    expect(await code(s.service.authenticate(token))).toBe('401:unauthenticated');
  });

  it('refuses an expired token, a revoked session, a banned user, and a locked user with 401', async () => {
    const s = setup();
    const expired = s.identity.addUser('exp');
    s.identity.tokens.set(expired, { userId: userIdFor('exp'), sessionId: 'sess_exp', expiresAt: NOW - 1 });
    s.identity.addUser('rev');
    s.identity.revokeSession('rev');
    const revoked = s.identity.issueToken('rev');
    const banned = s.identity.addUser('ban', { banned: true });
    const locked = s.identity.addUser('lock', { locked: true });
    for (const token of [expired, revoked, banned, locked]) {
      expect(await code(s.service.authenticate(token))).toBe('401:unauthenticated');
    }
  });

  it('refuses a session that belongs to another user even when the token is valid', async () => {
    const s = setup();
    const token = s.identity.addUser('one');
    s.identity.addUser('two');
    s.identity.tokens.set(token, { userId: userIdFor('one'), sessionId: 'sess_two', expiresAt: NOW + 60_000 });
    expect(await code(s.service.authenticate(token))).toBe('401:unauthenticated');
  });

  it('reports a provider outage as 503, never as a refusal, and times out at the deadline', async () => {
    const s = setup({ deadlineMs: 50 });
    const token = s.identity.addUser('pat');
    s.identity.outage = true;
    expect(await code(s.service.authenticate(token))).toBe('503:accounts_unavailable');
    s.identity.outage = false;
    s.identity.delayMs = 500;
    expect(await code(s.service.authenticate(token))).toBe('503:accounts_unavailable');
  });

  it('recheck distinguishes approved, denied, invalid, and unavailable', async () => {
    const s = setup();
    s.identity.addUser('ok');
    s.identity.setStatus('ok', 'approved');
    s.identity.addUser('no');
    s.identity.setStatus('no', 'denied');
    s.identity.addUser('gone');
    s.identity.revokeSession('gone');
    expect(await s.service.recheck(principalFor('ok'))).toBe('approved');
    expect(await s.service.recheck(principalFor('no'))).toBe('denied');
    expect(await s.service.recheck(principalFor('gone'))).toBe('invalid');
    expect(await s.service.recheck(principalFor('missing'))).toBe('invalid');
    s.identity.outage = true;
    expect(await s.service.recheck(principalFor('ok'))).toBe('unavailable');
  });
});

describe('access requests', () => {
  it('persists a pending request with a stable timestamp, notifies the owner once, then records notifiedAt', async () => {
    const s = setup();
    const token = s.identity.addUser('newbie', { name: 'Nina Newbie' });
    const access = await s.service.requestAccess(await s.auth(token));
    expect(access).toMatchObject({ status: 'pending', requested: true, notified: true });
    expect(s.identity.saves.map((save) => save.record.status)).toEqual(['pending', 'pending']);
    const [first, second] = s.identity.saves.map((save) => save.record);
    expect(first?.requestedAt).toBe(new Date(NOW).toISOString());
    expect(first?.notifiedAt).toBeUndefined();
    expect(second?.requestedAt).toBe(first?.requestedAt);
    expect(second?.notifiedAt).toBeDefined();
    expect(first?.requestId).toBe(requestIdFor(userIdFor('newbie')));
    expect(s.notifier.sent).toHaveLength(1);
    expect(s.notifier.sent[0]).toMatchObject({ userId: userIdFor('newbie'), name: 'Nina Newbie', email: 'newbie@example.test' });
  });

  it('a failed delivery leaves the request pending and retryable with the same timestamp and idempotency key', async () => {
    const s = setup();
    const token = s.identity.addUser('retry');
    s.notifier.failNext = 1;
    const first = await s.service.requestAccess(await s.auth(token));
    expect(first).toMatchObject({ status: 'pending', requested: true, notified: false });
    const requestedAt = s.identity.user('retry').privateMetadata.gameAccess as { requestedAt: string };

    s.advance(5 * 60_000);
    const second = await s.service.requestAccess(await s.auth(token));
    expect(second).toMatchObject({ requested: true, notified: true });
    const saved = s.identity.user('retry').privateMetadata.gameAccess as { requestedAt: string; notifiedAt: string };
    expect(saved.requestedAt).toBe(requestedAt.requestedAt);
    expect(saved.notifiedAt).toBe(new Date(NOW + 5 * 60_000).toISOString());
    expect(s.notifier.calls).toBe(2);
    expect(s.notifier.sent).toHaveLength(1);
  });

  it('without an email sender the request persists and stays pending', async () => {
    const s = setup({ notifier: false });
    const token = s.identity.addUser('quiet');
    const access = await s.service.requestAccess(await s.auth(token));
    expect(access).toMatchObject({ status: 'pending', requested: true, notified: false });
  });

  it('concurrent requests by one account save and send one request', async () => {
    const s = setup();
    const token = s.identity.addUser('twice');
    const account = await s.auth(token);
    await Promise.all([s.service.requestAccess(account), s.service.requestAccess(account), s.service.requestAccess(account)]);
    expect(s.notifier.calls).toBe(1);
    expect(s.identity.saves.filter((save) => save.record.notifiedAt === undefined)).toHaveLength(1);
  });

  it('an approved account\'s request is a no-op, and denied or unverified accounts cannot request', async () => {
    const s = setup();
    s.identity.addUser('yes');
    s.identity.setStatus('yes', 'approved');
    const approved = await s.auth(s.identity.issueToken('yes'));
    expect((await s.service.requestAccess(approved)).status).toBe('approved');
    expect(s.identity.saves).toHaveLength(0);

    const denied = await s.auth(s.identity.addUser('no'));
    s.identity.setStatus('no', 'denied');
    const deniedNow = await s.auth(s.identity.issueToken('no'));
    expect(await code(s.service.requestAccess(deniedNow))).toBe('403:forbidden');
    expect(denied.access.status).toBe('pending');

    const unverified = await s.auth(s.identity.addUser('uv', { verified: false }));
    expect(await code(s.service.requestAccess(unverified))).toBe('403:forbidden');
    expect(s.notifier.calls).toBe(0);
  });

  it('keeps other private metadata when saving the request', async () => {
    const s = setup();
    const token = s.identity.addUser('meta', { extraMetadata: { favouriteColour: 'teal' } });
    await s.service.requestAccess(await s.auth(token));
    expect(s.identity.user('meta').privateMetadata.favouriteColour).toBe('teal');
  });
});

describe('owner decisions and review list', () => {
  async function pendingUser(s: ReturnType<typeof setup>, label: string, options: { verified?: boolean } = {}) {
    const token = s.identity.addUser(label, options);
    await s.service.requestAccess(await s.auth(token));
    return token;
  }

  it('approves and denies with reviewer and time recorded, preserving the request fields; a denied account can be approved later', async () => {
    const s = setup();
    await pendingUser(s, 'pat');
    const owner = await s.auth(s.ownerToken);
    const before = s.identity.user('pat').privateMetadata.gameAccess as Record<string, string>;

    s.advance(60_000);
    await s.service.decide(owner, userIdFor('pat'), 'denied');
    let saved = s.identity.user('pat').privateMetadata.gameAccess as Record<string, string>;
    expect(saved).toMatchObject({
      status: 'denied',
      reviewedBy: owner.principal.userId,
      reviewedAt: new Date(NOW + 60_000).toISOString(),
      requestedAt: before.requestedAt,
      requestId: before.requestId,
      notifiedAt: before.notifiedAt,
    });
    expect(s.revoked).toEqual([userIdFor('pat')]);

    await s.service.decide(owner, userIdFor('pat'), 'approved');
    saved = s.identity.user('pat').privateMetadata.gameAccess as Record<string, string>;
    expect(saved.status).toBe('approved');
    expect(s.revoked).toEqual([userIdFor('pat')]);
  });

  it('refuses non-owners, self-decisions, never-requested accounts, unverified approvals, and malformed ids', async () => {
    const s = setup();
    const playerToken = await pendingUser(s, 'pat');
    await pendingUser(s, 'quinn');
    const player = await s.auth(playerToken);
    const owner = await s.auth(s.ownerToken);
    s.identity.addUser('idle');
    s.identity.addUser('shaky', { verified: false });
    s.identity.setStatus('shaky', 'pending');

    expect(await code(s.service.decide(player, userIdFor('quinn'), 'approved'))).toBe('403:forbidden');
    expect(await code(s.service.decide(owner, owner.principal.userId, 'approved'))).toBe('403:forbidden');
    expect(await code(s.service.decide(owner, userIdFor('idle'), 'approved'))).toBe('404:not_found');
    expect(await code(s.service.decide(owner, userIdFor('shaky'), 'approved'))).toBe('403:forbidden');
    expect(await code(s.service.decide(owner, userIdFor('nobody'), 'approved'))).toBe('404:not_found');
    expect(await code(s.service.decide(owner, 'not-a-user', 'approved'))).toBe('400:bad_request');
    expect(s.identity.user('quinn').privateMetadata.gameAccess).toMatchObject({ status: 'pending' });
  });

  it('pages by the provider page, keeping only users with a request, and advances past an empty filtered page', async () => {
    const s = setup();
    for (let i = 0; i < 150; i += 1) {
      s.identity.addUser(`u${String(i).padStart(3, '0')}`);
    }
    // Only the last user (index 150 after the owner) has requested access.
    s.identity.setStatus('u149', 'pending');
    const owner = await s.auth(s.ownerToken);

    const first = await s.service.listRequests(owner, 0);
    expect(first.requests).toEqual([]);
    expect(first.nextOffset).toBe(100);
    const second = await s.service.listRequests(owner, first.nextOffset ?? 0);
    expect(second.requests.map((r) => r.userId)).toEqual([userIdFor('u149')]);
    expect(second.nextOffset).toBeNull();
    expect(second.requests[0]).toMatchObject({ status: 'pending', requestedAt: '2025-01-01T00:00:00.000Z' });
  });

  it('only the owner can list requests', async () => {
    const s = setup();
    const player = await s.auth(s.identity.addUser('pat'));
    expect(await code(s.service.listRequests(player, 0))).toBe('403:forbidden');
  });
});

describe('ticket issue', () => {
  it('issues only for an approved account', async () => {
    const s = setup();
    const approved = await s.auth(s.ownerToken);
    await expect(s.service.issueTicket(approved, 'http://localhost:5173')).resolves.toMatch(/^[A-Za-z0-9_-]{43}$/);
    const pending = await s.auth(s.identity.addUser('pat'));
    await expect(s.service.issueTicket(pending, 'http://localhost:5173')).rejects.toThrow(AccessError);
  });
});

describe('serialization failure isolation', () => {
  it('a failed request does not block the next request for the same user', async () => {
    const s = setup();
    const token = s.identity.addUser('flaky');
    const account = await s.auth(token);
    s.identity.outage = true;
    expect(await code(s.service.requestAccess(account))).toBe('503:accounts_unavailable');
    s.identity.outage = false;
    const access = await s.service.requestAccess(account);
    expect(access).toMatchObject({ status: 'pending', requested: true });
  });
});
