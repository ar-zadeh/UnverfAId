import { afterEach, describe, expect, it } from 'vitest';
import { AccountAccessSchema, RequestsPageSchema, TicketResponseSchema } from '../../src/shared/access.js';
import {
  request,
  startAccountServer,
  type AccountServer,
} from '../helpers/account-server.js';
import { httpRequest, startTestServer, useTestServers } from '../helpers/server.js';

useTestServers();

const NO_STORE = 'no-store';
let current: AccountServer | undefined;

async function setup(): Promise<AccountServer> {
  current = await startAccountServer();
  return current;
}

afterEach(() => {
  current = undefined;
});

describe('/api/auth when accounts are not configured', () => {
  it('fails closed: known endpoints answer 503, unknown ones 404, and nothing is anonymous', async () => {
    const server = await startTestServer();
    const session = await httpRequest(server.port, 'GET', '/api/auth/session');
    expect(session.status).toBe(503);
    expect(JSON.parse(session.body)).toMatchObject({ error: 'accounts_unavailable' });
    expect(session.headers['cache-control']).toBe(NO_STORE);

    const unknown = await httpRequest(server.port, 'GET', '/api/auth/nope');
    expect(unknown.status).toBe(404);
    expect(unknown.body).toBe('{"error":"not_found"}');
  });
});

describe('/api/auth/session', () => {
  it('returns the live account with no-store JSON, and validates against the shared schema', async () => {
    const a = await setup();
    const token = a.identity.addUser('pat');
    const response = await request(a, 'GET', '/api/auth/session', { token });
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe(NO_STORE);
    expect(response.headers['content-type']).toContain('application/json');
    const access = AccountAccessSchema.parse(response.json);
    expect(access).toMatchObject({ status: 'pending', isOwner: false, requested: false, notified: false });
  });

  it.each([
    ['no Authorization header', undefined],
    ['a malformed header', 'Token abc'],
    ['an unknown token', 'Bearer tok_nope'],
  ])('answers 401 for %s', async (_name, header) => {
    const a = await setup();
    const response = await request(a, 'GET', '/api/auth/session', header === undefined ? {} : { headers: { Authorization: header } });
    expect(response.status).toBe(401);
    expect(response.headers['cache-control']).toBe(NO_STORE);
  });

  it('answers 401 for a revoked session even with a valid token', async () => {
    const a = await setup();
    const token = a.identity.addUser('pat');
    a.identity.revokeSession('pat');
    expect((await request(a, 'GET', '/api/auth/session', { token })).status).toBe(401);
  });

  it('answers 503 for a provider outage, without raw provider text, tokens, or stack traces', async () => {
    const a = await setup();
    const token = a.identity.addUser('pat');
    a.identity.outage = true;
    const response = await request(a, 'GET', '/api/auth/session', { token });
    expect(response.status).toBe(503);
    expect(response.text).not.toContain('fake outage');
    expect(response.text).not.toContain(token);
    expect(response.text).not.toMatch(/\bat \w.*\(.*:\d+:\d+\)/);
  });

  it('refuses a disallowed or malformed Origin even on a read', async () => {
    const a = await setup();
    const token = a.identity.addUser('pat');
    for (const origin of ['https://evil.example', 'null', 'not a url', `${a.origin}/path`]) {
      const response = await request(a, 'GET', '/api/auth/session', { token, origin });
      expect(response.status, origin).toBe(403);
    }
    expect((await request(a, 'GET', '/api/auth/session', { token, origin: null })).status).toBe(200);
  });
});

describe('access request, review, and decision', () => {
  it('runs the whole approval flow over HTTP', async () => {
    const a = await setup();
    const player = a.identity.addUser('pat', { name: 'Pat Player' });

    const requested = await request(a, 'POST', '/api/auth/request-access', { token: player });
    expect(requested.status).toBe(200);
    expect(AccountAccessSchema.parse(requested.json)).toMatchObject({ status: 'pending', requested: true, notified: true });
    expect(a.notifier.sent).toHaveLength(1);

    const listed = await request(a, 'GET', '/api/auth/requests', { token: a.ownerToken });
    expect(listed.status).toBe(200);
    const page = RequestsPageSchema.parse(listed.json);
    expect(page.requests.map((r) => ({ userId: r.userId, name: r.name, status: r.status }))).toEqual([
      { userId: 'user_pat', name: 'Pat Player', status: 'pending' },
    ]);
    expect(page.nextOffset).toBeNull();

    expect((await request(a, 'POST', '/api/auth/socket-ticket', { token: player })).status).toBe(403);

    const approved = await request(a, 'POST', '/api/auth/requests/user_pat', {
      token: a.ownerToken,
      body: JSON.stringify({ decision: 'approved' }),
    });
    expect(approved.status).toBe(200);
    expect(approved.json).toEqual({ ok: true });

    const session = await request(a, 'GET', '/api/auth/session', { token: player });
    expect(AccountAccessSchema.parse(session.json).status).toBe('approved');
    const ticket = await request(a, 'POST', '/api/auth/socket-ticket', { token: player });
    expect(TicketResponseSchema.parse(ticket.json).ticket).toHaveLength(43);
    expect(ticket.text).not.toContain(player);
  });

  it('a GET or email-link style request never approves an account', async () => {
    const a = await setup();
    const player = a.identity.addUser('pat');
    await request(a, 'POST', '/api/auth/request-access', { token: player });
    const attempts = [
      request(a, 'GET', '/api/auth/requests/user_pat?decision=approved', { token: a.ownerToken }),
      request(a, 'GET', '/api/auth/access-review?user=user_pat', { token: a.ownerToken }),
      request(a, 'POST', '/api/auth/requests/user_pat?decision=approved', { token: a.ownerToken, body: '{}' }),
    ];
    for (const response of await Promise.all(attempts)) {
      expect([400, 404, 405]).toContain(response.status);
    }
    expect(a.identity.user('pat').privateMetadata.gameAccess).toMatchObject({ status: 'pending' });
  });

  it('refuses a mutation without an allowed Origin before it changes anything', async () => {
    const a = await setup();
    const player = a.identity.addUser('pat');
    for (const origin of [null, 'https://evil.example']) {
      const response = await request(a, 'POST', '/api/auth/request-access', { token: player, origin });
      expect(response.status).toBe(403);
    }
    expect(a.identity.saves).toHaveLength(0);
    expect(a.notifier.calls).toBe(0);
  });

  it('answers 403 to a non-owner on the review endpoints', async () => {
    const a = await setup();
    const player = a.identity.addUser('pat');
    expect((await request(a, 'GET', '/api/auth/requests', { token: player })).status).toBe(403);
    const decide = await request(a, 'POST', '/api/auth/requests/user_pat', { token: player, body: '{"decision":"approved"}' });
    expect(decide.status).toBe(403);
  });

  it('validates the offset, the target id, the decision, the JSON, and the body size', async () => {
    const a = await setup();
    const owner = a.ownerToken;
    for (const offset of ['-1', 'abc', '1.5', '01', '', '1e3', '9007199254740993']) {
      const response = await request(a, 'GET', `/api/auth/requests?offset=${encodeURIComponent(offset)}`, { token: owner });
      expect(response.status, `offset ${offset}`).toBe(400);
    }
    expect((await request(a, 'GET', '/api/auth/requests?offset=0', { token: owner })).status).toBe(200);
    expect((await request(a, 'GET', '/api/auth/requests', { token: owner })).status).toBe(200);

    const post = (path: string, body: string) => request(a, 'POST', path, { token: owner, body });
    expect((await post('/api/auth/requests/not-a-user', '{"decision":"approved"}')).status).toBe(400);
    expect((await post('/api/auth/requests/user_', '{"decision":"approved"}')).status).toBe(400);
    expect((await post('/api/auth/requests/user_pat', '{"decision":"maybe"}')).status).toBe(400);
    expect((await post('/api/auth/requests/user_pat', '{"decision":"approved","extra":1}')).status).toBe(400);
    expect((await post('/api/auth/requests/user_pat', '{"decision":')).status).toBe(400);
    expect((await post('/api/auth/requests/user_pat', '[]')).status).toBe(400);
    const big = JSON.stringify({ decision: 'approved', pad: 'x'.repeat(2_048) });
    expect((await post('/api/auth/requests/user_pat', big)).status).toBe(413);
  });

  it('refuses the owner deciding their own request and approving a user who never asked', async () => {
    const a = await setup();
    a.identity.addUser('idle');
    const self = await request(a, 'POST', '/api/auth/requests/user_boss', { token: a.ownerToken, body: '{"decision":"approved"}' });
    expect(self.status).toBe(403);
    const idle = await request(a, 'POST', '/api/auth/requests/user_idle', { token: a.ownerToken, body: '{"decision":"approved"}' });
    expect(idle.status).toBe(404);
  });

  it('answers unknown account endpoints and wrong methods with JSON, never the shell document', async () => {
    const a = await setup();
    const token = a.identity.addUser('pat');
    for (const path of ['/api/auth/nope', '/api/auth/session/extra', '/api/auth/', '/api/auth']) {
      const response = await request(a, 'GET', path, { token });
      expect(response.status, path).toBe(404);
      expect(response.headers['content-type']).toContain('application/json');
    }
    const wrong = await request(a, 'DELETE', '/api/auth/session', { token });
    expect(wrong.status).toBe(405);
    expect(wrong.headers.allow).toBe('GET, HEAD');
  });
});
