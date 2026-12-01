// @vitest-environment happy-dom
// 04-client-hud: the sign-in gate and owner review page (build/07 section 2.2, build/09 browser access).
import { describe, expect, it } from 'vitest';
import { AccessGate, IDENTITY_LOAD_DEADLINE_MS, LOCKS, REVIEW_PATH, type IdentityProvider } from '../../src/client/auth.js';
import { frontendApiFromKey } from '../../src/client/identity-clerk.js';
import { mountShell } from '../../src/client/shell.js';
import type { AccountAccess } from '../../src/shared/access.js';
import { createFakeClock, settle } from '../helpers/fake-clock.js';
import { fakeTimers } from '../helpers/hud.js';
import { accessRequestFor, approvedAccount, ownerAccount, pendingAccount, unverifiedAccount } from '../helpers/identity.js';

class FakeIdentity implements IdentityProvider {
  user: string | null = null;
  session = 'session_one';
  loads = 0;
  failLoad = false;
  hangLoad = false;
  private listeners: (() => void)[] = [];
  load(): Promise<void> {
    this.loads += 1;
    if (this.hangLoad) return new Promise(() => undefined);
    return this.failLoad ? Promise.reject(new Error('down')) : Promise.resolve();
  }
  userId(): string | null {
    return this.user;
  }
  sessionId(): string | null {
    return this.user === null ? null : this.session;
  }
  getToken(): Promise<string | null> {
    return Promise.resolve(this.user === null ? null : `token-${this.user}`);
  }
  openSignIn(): void {}
  openProfile(): void {}
  signOut(): Promise<void> {
    this.user = null;
    this.emit();
    return Promise.resolve();
  }
  mountUserButton(): boolean {
    return false;
  }
  unmountUserButton(): void {}
  onChange(listener: () => void): () => void {
    this.listeners.push(listener);
    return () => undefined;
  }
  emit(): void {
    for (const l of this.listeners) l();
  }
}

interface Call {
  path: string;
  method: string;
  body: unknown;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function setup(path = '/') {
  document.body.innerHTML = '<div id="app"></div>';
  mountShell(document);
  const clock = createFakeClock(1_000);
  const identity = new FakeIdentity();
  const calls: Call[] = [];
  const responders: ((call: Call) => Response | Promise<Response> | undefined)[] = [];
  const approved: string[] = [];
  let locked = 0;
  const gate = new AccessGate({
    doc: document,
    identity,
    timers: fakeTimers(clock),
    setInterval: () => 0,
    path,
    isVisible: () => true,
    fetch: (input, init) => {
      const call = { path: String(input), method: init?.method ?? 'GET', body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) };
      calls.push(call);
      for (const respond of responders) {
        const response = respond(call);
        if (response !== undefined) return Promise.resolve(response);
      }
      return Promise.resolve(json(500, { error: 'unexpected' }));
    },
    handlers: {
      onApproved: (userId) => approved.push(userId),
      onLocked: () => {
        locked += 1;
      },
    },
  });
  const session = (access: AccountAccess | ((call: Call) => Response)) =>
    responders.push((call) =>
      call.path === '/api/auth/session' ? (typeof access === 'function' ? access(call) : json(200, access)) : undefined,
    );
  const app = document.getElementById('app') as HTMLElement;
  return { gate, identity, calls, responders, approved, clock, session, app, locked: () => locked, title: () => document.getElementById('access-title')?.textContent };
}

describe('the access gate', () => {
  it('locks an approved account immediately when the active user changes, before the new check resolves', async () => {
    const t = setup();
    t.identity.user = 'user_alice';
    t.session(approvedAccount('alice'));
    await t.gate.start();
    expect(t.app.hidden).toBe(false);
    let release!: (response: Response) => void;
    t.responders.unshift((call) => call.path === '/api/auth/session' ? new Promise<Response>((resolve) => { release = resolve; }) : undefined);
    t.identity.user = 'user_bob';
    t.identity.emit();
    await settle();
    expect(t.app.hidden).toBe(true);
    expect(t.locked()).toBe(1);
    release(json(200, approvedAccount('bob')));
    await settle();
    expect(t.approved).toEqual(['user_alice', 'user_bob']);
  });

  it('ignores an old response after the same user changes sessions without a second check finishing', async () => {
    const t = setup();
    t.identity.user = 'user_alice';
    t.session(approvedAccount('alice'));
    await t.gate.start();
    let release!: (response: Response) => void;
    t.responders.unshift((call) => call.path === '/api/auth/session' ? new Promise<Response>((resolve) => { release = resolve; }) : undefined);
    const checking = t.gate.refresh(true);
    await settle();
    t.identity.session = 'session_two';
    release(json(200, approvedAccount('alice')));
    await checking;
    expect(t.app.hidden).toBe(true);
    expect(t.approved).toEqual(['user_alice']);
  });
  it('keeps the app hidden and inert until the server approves the signed-in account', async () => {
    const t = setup();
    expect(t.app.hidden).toBe(true);
    expect(t.app.hasAttribute('inert')).toBe(true);
    t.identity.user = 'user_alice';
    t.session(approvedAccount('alice'));
    await t.gate.start();
    expect(t.app.hidden).toBe(false);
    expect(t.app.hasAttribute('inert')).toBe(false);
    expect(t.approved).toEqual(['user_alice']);
    expect(document.getElementById('access-gate')?.hidden).toBe(true);
  });

  it('distinguishes signed out, unverified, pending, and an unavailable account service, and stays locked', async () => {
    const t = setup();
    await t.gate.start();
    expect(t.title()).toBe(LOCKS.signedOut.title);
    expect(document.getElementById('access-message')?.textContent).toBe('Sign in, then wait for the game owner to approve your access.');
    expect((document.getElementById('account-sign-in') as HTMLButtonElement).disabled).toBe(false);
    // Signing in is the only step: there is no separate Sign up button.
    expect(document.getElementById('account-sign-up')).toBeNull();
    expect([...document.querySelectorAll('#account-signed-out button')].map((button) => button.textContent)).toEqual(['Sign in']);
    t.identity.user = 'user_alice';
    let next: Response = json(200, unverifiedAccount('alice'));
    t.session(() => next);
    await t.gate.refresh();
    expect(t.title()).toBe('Verify your email');
    expect(document.getElementById('access-profile')?.hidden).toBe(false);
    next = json(503, { error: 'accounts_unavailable' });
    await t.gate.refresh();
    expect(t.title()).toBe('Accounts are unavailable');
    next = json(200, pendingAccount('alice'));
    await t.gate.refresh();
    expect(t.title()).toBe('Waiting for the owner');
    expect(t.app.hidden).toBe(true);
    expect(t.approved).toEqual([]);
  });

  it('sends at most one automatic access request per account per page load', async () => {
    const t = setup();
    t.identity.user = 'user_alice';
    // The session keeps saying "not requested" (for example a failed save): still only one automatic request.
    t.session({ ...pendingAccount('alice'), requested: false, notified: false });
    t.responders.push((call) => (call.path === '/api/auth/request-access' ? json(200, { ...pendingAccount('alice'), notified: false }) : undefined));
    await t.gate.start();
    expect(document.getElementById('access-message')?.textContent).toContain('could not be emailed yet');
    await t.gate.refresh();
    await t.gate.refresh();
    expect(t.calls.filter((c) => c.path === '/api/auth/request-access')).toHaveLength(1);
    expect(document.getElementById('access-message')?.textContent).toBe('Ask the game owner for a seat.');
    expect(document.getElementById('access-request')?.hidden).toBe(false);
    // The visible Request access button is the deliberate retry.
    (document.getElementById('access-request') as HTMLButtonElement).click();
    await settle();
    expect(t.calls.filter((c) => c.path === '/api/auth/request-access')).toHaveLength(2);
  });

  it('ignores a response that belongs to an older user, and locks when approval is revoked', async () => {
    const t = setup();
    t.identity.user = 'user_alice';
    let release: (r: Response) => void = () => undefined;
    let first = true;
    t.session(() => {
      if (first) {
        first = false;
        // Alice's check is slow; by the time it answers, Bob is signed in.
        return new Promise<Response>((resolve) => {
          release = resolve;
        }) as unknown as Response;
      }
      return json(200, approvedAccount('bob'));
    });
    const slow = t.gate.start();
    await settle();
    t.identity.user = 'user_bob';
    await t.gate.refresh();
    release(json(200, approvedAccount('alice')));
    await slow;
    expect(t.approved).toEqual(['user_bob']);
    t.responders.unshift((call) => (call.path === '/api/auth/session' ? json(200, { ...approvedAccount('bob'), status: 'denied' }) : undefined));
    await t.gate.refresh();
    expect(t.title()).toBe('Access declined');
    expect(t.locked()).toBe(1);
    expect(t.app.hidden).toBe(true);
  });

  it('a socket access failure locks with the reconnecting message before checking again', async () => {
    const t = setup();
    t.identity.user = 'user_alice';
    t.session(approvedAccount('alice'));
    await t.gate.start();
    const pending = t.gate.refresh(true);
    expect(t.title()).toBe('Checking your access…');
    expect(document.getElementById('access-message')?.textContent).toBe('Confirming your account before reconnecting.');
    expect(t.locked()).toBe(1);
    await pending;
    expect(t.approved).toEqual(['user_alice', 'user_alice']);
  });

  it(`the identity SDK has a ${IDENTITY_LOAD_DEADLINE_MS} ms deadline and a retry action`, async () => {
    const t = setup();
    t.identity.hangLoad = true;
    const started = t.gate.start();
    await t.clock.advance(IDENTITY_LOAD_DEADLINE_MS);
    await started;
    expect(t.title()).toBe('Sign-in is unavailable');
    expect(document.getElementById('account-retry')?.hidden).toBe(false);
    t.identity.hangLoad = false;
    t.session(approvedAccount('alice'));
    t.identity.user = 'user_alice';
    (document.getElementById('account-retry') as HTMLButtonElement).click();
    await settle();
    expect(t.approved).toEqual(['user_alice']);
  });
});

describe('the owner review page', () => {
  it('does not send an old owner decision if identity changes while obtaining its bearer token', async () => {
    const t = setup(REVIEW_PATH);
    t.identity.user = 'user_boss';
    t.session(ownerAccount('boss'));
    t.responders.push((call) => call.path === '/api/auth/requests?offset=0'
      ? json(200, { requests: [accessRequestFor('carol')], nextOffset: null }) : undefined);
    await t.gate.start();
    await settle();
    let release!: (token: string) => void;
    t.identity.getToken = () => new Promise<string>((resolve) => { release = resolve; });
    (document.querySelector('#review-requests button[data-decision="approved"]') as HTMLButtonElement).click();
    await settle();
    await t.identity.signOut();
    release('dummy-old-owner-token');
    await settle();
    expect(t.calls.some((c) => c.path === '/api/auth/requests/user_carol')).toBe(false);
    expect(document.querySelectorAll('#review-requests li')).toHaveLength(0);
  });
  it('clears owner data on sign-out and ignores requests that complete afterwards', async () => {
    const t = setup(REVIEW_PATH);
    t.identity.user = 'user_boss';
    t.session(ownerAccount('boss'));
    t.responders.push((call) => call.path === '/api/auth/requests?offset=0' ? json(200, { requests: [accessRequestFor('carol')], nextOffset: null }) : undefined);
    await t.gate.start();
    await settle();
    expect(document.querySelectorAll('#review-requests li')).toHaveLength(1);
    let release!: (response: Response) => void;
    t.responders.unshift((call) => call.path === '/api/auth/requests?offset=0' ? new Promise<Response>((resolve) => { release = resolve; }) : undefined);
    (document.getElementById('review-refresh') as HTMLButtonElement).click();
    await settle();
    await t.identity.signOut();
    await settle();
    release(json(200, { requests: [accessRequestFor('dave')], nextOffset: null }));
    await settle();
    expect(document.querySelectorAll('#review-requests li')).toHaveLength(0);
    expect(document.getElementById('access-review')?.hidden).toBe(true);
    expect(t.approved).toEqual([]);
  });

  it('keeps loaded pages when approval is refreshed and ignores repeated Load more clicks', async () => {
    const t = setup(REVIEW_PATH);
    t.identity.user = 'user_boss';
    t.session(ownerAccount('boss'));
    let release!: (response: Response) => void;
    t.responders.push((call) => {
      if (call.path === '/api/auth/requests?offset=0') return json(200, { requests: [accessRequestFor('carol')], nextOffset: 100 });
      if (call.path === '/api/auth/requests?offset=100') return new Promise<Response>((resolve) => { release = resolve; });
      return undefined;
    });
    await t.gate.start();
    await settle();
    const more = document.getElementById('review-more') as HTMLButtonElement;
    more.click();
    more.click();
    await settle();
    expect(t.calls.filter((c) => c.path.endsWith('offset=100'))).toHaveLength(1);
    release(json(200, { requests: [accessRequestFor('dave')], nextOffset: null }));
    await settle();
    await t.gate.refresh();
    await settle();
    expect(document.querySelectorAll('#review-requests li')).toHaveLength(2);
  });
  it('pages through requests and sends explicit decisions without ever unlocking the game', async () => {
    const t = setup(REVIEW_PATH);
    t.identity.user = 'user_boss';
    t.session(ownerAccount('boss'));
    t.responders.push((call) => {
      if (call.path === '/api/auth/requests?offset=0') return json(200, { requests: [accessRequestFor('carol')], nextOffset: 100 });
      if (call.path === '/api/auth/requests?offset=100') return json(200, { requests: [accessRequestFor('dave')], nextOffset: null });
      if (call.path.startsWith('/api/auth/requests/')) return json(200, { ok: true });
      return undefined;
    });
    await t.gate.start();
    await settle();
    expect(document.getElementById('access-review')?.hidden).toBe(false);
    expect(t.app.hidden).toBe(true);
    expect(t.approved).toEqual([]);
    (document.getElementById('review-more') as HTMLButtonElement).click();
    await settle();
    expect(document.querySelectorAll('#review-requests li')).toHaveLength(2);
    expect(document.getElementById('review-more')?.hidden).toBe(true);
    (document.querySelector('#review-requests button[data-decision="approved"]') as HTMLButtonElement).click();
    await settle();
    expect(t.calls.at(-1)).toEqual({ path: '/api/auth/requests/user_carol', method: 'POST', body: { decision: 'approved' } });
    expect(t.calls.some((c) => c.path.includes('socket-ticket'))).toBe(false);
  });

  it('a non-owner sees "Owner access required"', async () => {
    const t = setup(REVIEW_PATH);
    t.identity.user = 'user_alice';
    t.session(approvedAccount('alice'));
    await t.gate.start();
    expect(t.title()).toBe('Owner access required');
    expect(t.approved).toEqual([]);
  });
});

describe('Clerk publishable key', () => {
  it('decodes the Frontend API host and refuses malformed keys', () => {
    const key = `pk_test_${btoa('clerk.example.test$')}`;
    expect(frontendApiFromKey(key)).toBe('clerk.example.test');
    expect(frontendApiFromKey('pk_test_bm90LWEtaG9zdA==')).toBeNull();
    expect(frontendApiFromKey('sk_test_abc')).toBeNull();
    expect(frontendApiFromKey(`pk_live_${btoa('evil.test/x$')}`)).toBeNull();
    expect(frontendApiFromKey('')).toBeNull();
  });
});
