// Sign-in gate, account strip, and owner review page (build/07 section 2.2, build/09 "Browser
// access and connection lifecycle"). `#app` stays hidden and inert until the server confirms the
// signed-in account is approved. The server authorizes every operation; this module only decides
// what to show. Responses for an older user or an older check are ignored. At most one automatic
// access request is sent per account per page load. The review page never opens a game socket.

import {
  AUTH_BASE_PATH,
  AUTH_PATHS,
  AccountAccessSchema,
  OkResponseSchema,
  RequestsPageSchema,
  TARGET_USER_ID_PATTERN,
  type AccessDecision,
  type AccessRequest,
  type AccountAccess,
} from '../shared/access.js';
import { byId, escapeHtml } from './dom.js';
import type { Timers } from './platform.js';

/** The identity SDK seam. The Clerk adapter implements it; tests use a scripted fake. */
export interface IdentityProvider {
  load(): Promise<void>;
  userId(): string | null;
  getToken(): Promise<string | null>;
  openSignIn(): void;
  openSignUp(): void;
  openProfile(): void;
  signOut(): Promise<void>;
  /** Mounts the provider's user menu. Returns false when it has none (a Sign out button is shown). */
  mountUserButton(element: HTMLElement): boolean;
  onChange(listener: () => void): () => void;
}

export const IDENTITY_LOAD_DEADLINE_MS = 10_000;
export const ACCESS_REFRESH_MS = 60_000;
export const REVIEW_PATH = '/access-review';

export interface AccessGateHandlers {
  onApproved(userId: string): void;
  onLocked(): void;
}

export interface AccessGateOptions {
  doc: Document;
  identity: IdentityProvider;
  fetch: typeof fetch;
  timers: Timers;
  setInterval(fn: () => void, ms: number): unknown;
  path: string;
  isVisible(): boolean;
  handlers: AccessGateHandlers;
}

type Lock = { title: string; message: string; buttons?: ('request' | 'refresh' | 'profile')[] };

export const LOCKS = Object.freeze({
  signedOut: { title: 'Your seat starts here.', message: 'Sign up or sign in, then wait for the game owner to approve your access.' },
  checking: { title: 'Checking your access…', message: 'Confirming your account and owner approval.' },
  reconnecting: { title: 'Checking your access…', message: 'Confirming your account before reconnecting.' },
  unavailableSignIn: { title: 'Sign-in is unavailable', message: 'The sign-in service did not load. Check your connection and retry.' },
  unavailableAccounts: {
    title: 'Accounts are unavailable',
    message: 'The server cannot check accounts right now. Try again in a moment.',
    buttons: ['refresh'],
  },
  failed: { title: 'Access could not be checked', message: 'Check your connection and try again.', buttons: ['refresh'] },
  unverified: {
    title: 'Verify your email',
    message: 'Verify your primary email address, then check your approval again.',
    buttons: ['profile', 'refresh'],
  },
  denied: { title: 'Access declined', message: 'The game owner declined this account. Contact them if you think this is a mistake.' },
  ownerOnly: { title: 'Owner access required', message: 'Only the game owner can review access requests.' },
} satisfies Record<string, Lock>);

class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

export class AccessGate {
  private readonly doc: Document;
  private generation = 0;
  private unlockedFor: string | null = null;
  private lastUser: string | null = null;
  private autoRequested = new Set<string>();
  private access: AccountAccess | null = null;
  private loaded = false;
  private reviewOffset: number | null = 0;

  constructor(private readonly options: AccessGateOptions) {
    this.doc = options.doc;
    const doc = this.doc;
    byId(doc, 'account-sign-in').addEventListener('click', () => options.identity.openSignIn());
    byId(doc, 'account-sign-up').addEventListener('click', () => options.identity.openSignUp());
    byId(doc, 'account-sign-out').addEventListener('click', () => void options.identity.signOut());
    byId(doc, 'account-retry').addEventListener('click', () => void this.start());
    byId(doc, 'access-refresh').addEventListener('click', () => void this.refresh());
    byId(doc, 'access-profile').addEventListener('click', () => options.identity.openProfile());
    byId(doc, 'access-request').addEventListener('click', () => void this.requestAccess());
    byId(doc, 'review-refresh').addEventListener('click', () => void this.loadReview(true));
    byId(doc, 'review-more').addEventListener('click', () => void this.loadReview(false));
    byId(doc, 'review-requests').addEventListener('click', (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>('button[data-decision]');
      if (button === null) return;
      const userId = button.dataset.user ?? '';
      const decision = button.dataset.decision === 'approved' ? 'approved' : 'denied';
      void this.decide(userId, decision, button);
    });
  }

  private isReview(): boolean {
    return this.options.path === REVIEW_PATH;
  }

  /** Loads the identity SDK with a deadline, then checks access. */
  async start(): Promise<void> {
    const generation = ++this.generation;
    this.setStatus('Loading account…');
    byId(this.doc, 'account-retry').hidden = true;
    this.lock(LOCKS.checking);
    try {
      await withDeadline(this.options.identity.load(), IDENTITY_LOAD_DEADLINE_MS, this.options.timers);
    } catch {
      if (generation !== this.generation) return;
      this.setStatus('Sign-in is unavailable.');
      byId(this.doc, 'account-retry').hidden = false;
      this.lock(LOCKS.unavailableSignIn);
      return;
    }
    if (generation !== this.generation) return;
    if (!this.loaded) {
      this.loaded = true;
      this.options.identity.onChange(() => void this.refresh());
      this.options.setInterval(() => {
        if (this.options.isVisible()) void this.refresh();
      }, ACCESS_REFRESH_MS);
    }
    await this.refresh();
  }

  private setStatus(text: string): void {
    byId(this.doc, 'account-status').textContent = text;
  }

  private renderAccount(userId: string | null): void {
    const doc = this.doc;
    const signedIn = userId !== null;
    byId(doc, 'account-signed-out').hidden = signedIn;
    byId<HTMLButtonElement>(doc, 'account-sign-in').disabled = signedIn || !this.loaded;
    byId<HTMLButtonElement>(doc, 'account-sign-up').disabled = signedIn || !this.loaded;
    const user = byId(doc, 'account-user');
    if (signedIn && user.hidden) {
      const mounted = this.options.identity.mountUserButton(user);
      user.hidden = !mounted;
      byId(doc, 'account-sign-out').hidden = mounted;
    } else if (!signedIn) {
      user.hidden = true;
      byId(doc, 'account-sign-out').hidden = true;
    }
    byId(doc, 'account-review').hidden = !(this.access?.isOwner === true && signedIn);
  }

  /** Locks the app behind the gate. */
  private lock(state: Lock): void {
    const doc = this.doc;
    byId(doc, 'access-title').textContent = state.title;
    byId(doc, 'access-message').textContent = state.message;
    const buttons = new Set(state.buttons ?? []);
    byId(doc, 'access-request').hidden = !buttons.has('request');
    byId(doc, 'access-refresh').hidden = !buttons.has('refresh');
    byId(doc, 'access-profile').hidden = !buttons.has('profile');
    byId(doc, 'access-gate').hidden = false;
    byId(doc, 'access-review').hidden = true;
    const app = byId(doc, 'app');
    app.hidden = true;
    app.inert = true;
    app.setAttribute('inert', '');
    if (this.unlockedFor !== null) {
      this.unlockedFor = null;
      this.options.handlers.onLocked();
    }
  }

  private unlock(userId: string): void {
    const doc = this.doc;
    byId(doc, 'access-gate').hidden = true;
    const app = byId(doc, 'app');
    app.hidden = false;
    app.inert = false;
    app.removeAttribute('inert');
    if (this.unlockedFor !== userId) {
      this.unlockedFor = userId;
      this.options.handlers.onApproved(userId);
    }
  }

  isUnlocked(): boolean {
    return this.unlockedFor !== null;
  }

  /** Re-checks the account. `force` locks first (a socket access failure). */
  async refresh(force = false): Promise<void> {
    if (!this.loaded) return;
    const generation = ++this.generation;
    const identity = this.options.identity;
    const userId = identity.userId();
    if (userId !== this.lastUser) {
      this.lastUser = userId;
      this.access = null;
    }
    this.renderAccount(userId);
    if (userId === null) {
      this.setStatus('Signed out.');
      this.lock(LOCKS.signedOut);
      return;
    }
    if (force) this.lock(LOCKS.reconnecting);
    else if (this.unlockedFor === null) this.lock(LOCKS.checking);
    let access: AccountAccess;
    try {
      access = await this.call(AUTH_PATHS.session, 'GET', AccountAccessSchema);
    } catch (error) {
      if (!this.current(generation, userId)) return;
      this.lockForError(error);
      return;
    }
    if (!this.current(generation, userId)) return;
    if (access.userId !== userId) {
      this.lock(LOCKS.signedOut);
      return;
    }
    if (access.status === 'pending' && !access.requested && !this.autoRequested.has(userId)) {
      this.autoRequested.add(userId);
      try {
        access = await this.call(AUTH_PATHS.requestAccess, 'POST', AccountAccessSchema);
      } catch {
        // The request stays retryable from the gate.
      }
      if (!this.current(generation, userId)) return;
    }
    this.apply(access);
  }

  private current(generation: number, userId: string): boolean {
    return generation === this.generation && this.options.identity.userId() === userId;
  }

  private lockForError(error: unknown): void {
    if (error instanceof HttpError) {
      if (error.status === 401) {
        this.setStatus('Signed out.');
        this.lock(LOCKS.signedOut);
        return;
      }
      if (error.status === 503) {
        this.lock(LOCKS.unavailableAccounts);
        return;
      }
    }
    this.lock(LOCKS.failed);
  }

  private apply(access: AccountAccess): void {
    this.access = access;
    this.renderAccount(access.userId);
    this.setStatus(access.email !== null ? `Signed in as ${access.email}` : 'Signed in');
    if (this.isReview()) {
      if (!access.isOwner) this.lock(LOCKS.ownerOnly);
      else this.showReview();
      return;
    }
    switch (access.status) {
      case 'approved':
        this.unlock(access.userId);
        return;
      case 'unverified':
        this.lock(LOCKS.unverified);
        return;
      case 'denied':
        this.lock(LOCKS.denied);
        return;
      case 'pending':
        if (!access.requested) {
          this.lock({ title: 'Waiting for the owner', message: 'Ask the game owner for a seat.', buttons: ['request', 'refresh'] });
        } else if (!access.notified) {
          this.lock({
            title: 'Waiting for the owner',
            message: 'Your request is saved, but the owner could not be emailed yet. Send it again, or check back later.',
            buttons: ['request', 'refresh'],
          });
        } else {
          this.lock({
            title: 'Waiting for the owner',
            message: 'Your request is with the game owner. This page checks again every minute.',
            buttons: ['refresh'],
          });
        }
    }
  }

  private async requestAccess(): Promise<void> {
    const userId = this.options.identity.userId();
    if (userId === null) return;
    const generation = ++this.generation;
    try {
      const access = await this.call(AUTH_PATHS.requestAccess, 'POST', AccountAccessSchema);
      if (this.current(generation, userId)) this.apply(access);
    } catch (error) {
      if (this.current(generation, userId)) this.lockForError(error);
    }
  }

  private async call<T>(path: string, method: 'GET' | 'POST', schema: { parse(value: unknown): T }, body?: unknown): Promise<T> {
    const token = await this.options.identity.getToken();
    if (token === null) throw new HttpError(401);
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await this.options.fetch(`${AUTH_BASE_PATH}${path}`, {
      method,
      headers,
      cache: 'no-store',
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new HttpError(response.status);
    return schema.parse(await response.json());
  }

  // ---------------------------------------------------------------------------
  // Owner review page
  // ---------------------------------------------------------------------------

  private showReview(): void {
    const doc = this.doc;
    byId(doc, 'access-gate').hidden = true;
    byId(doc, 'access-review').hidden = false;
    const app = byId(doc, 'app');
    app.hidden = true;
    app.inert = true;
    void this.loadReview(true);
  }

  private async loadReview(reset: boolean): Promise<void> {
    const doc = this.doc;
    const list = byId(doc, 'review-requests');
    const status = byId(doc, 'review-status');
    if (reset) {
      this.reviewOffset = 0;
      list.innerHTML = '';
    }
    if (this.reviewOffset === null) return;
    status.textContent = 'Loading requests…';
    try {
      const page = await this.call(`${AUTH_PATHS.requests}?offset=${this.reviewOffset}`, 'GET', RequestsPageSchema);
      list.insertAdjacentHTML('beforeend', page.requests.map(reviewItem).join(''));
      this.reviewOffset = page.nextOffset;
      byId(doc, 'review-more').hidden = page.nextOffset === null;
      status.textContent = list.children.length === 0 ? (page.nextOffset === null ? 'No access requests.' : 'No requests on this page. Load more to keep looking.') : '';
    } catch (error) {
      status.textContent =
        error instanceof HttpError && error.status === 403 ? 'Only the game owner can review access requests.' : 'Requests could not be loaded. Try again.';
    }
  }

  private async decide(userId: string, decision: AccessDecision, button: HTMLButtonElement): Promise<void> {
    if (!TARGET_USER_ID_PATTERN.test(userId)) return;
    const item = button.closest('li');
    for (const b of item?.querySelectorAll('button') ?? []) b.disabled = true;
    const status = byId(this.doc, 'review-status');
    try {
      await this.call(AUTH_PATHS.decide.replace(':userId', encodeURIComponent(userId)), 'POST', OkResponseSchema, { decision });
      const label = item?.querySelector('.review-state');
      if (label !== null && label !== undefined) label.textContent = decision === 'approved' ? 'approved' : 'denied';
      status.textContent = decision === 'approved' ? 'Access approved.' : 'Access declined.';
    } catch {
      status.textContent = 'The decision could not be saved. Try again.';
    } finally {
      for (const b of item?.querySelectorAll('button') ?? []) b.disabled = false;
    }
  }
}

function reviewItem(request: AccessRequest): string {
  const when = new Date(request.requestedAt).toLocaleString();
  return (
    `<li><span><b>${escapeHtml(request.name)}</b> ${escapeHtml(request.email)} <span class="muted">requested ${escapeHtml(when)}</span> · <span class="review-state">${request.status}</span></span>` +
    `<span class="btns"><button type="button" class="small primary" data-decision="approved" data-user="${escapeHtml(request.userId)}">Approve</button>` +
    `<button type="button" class="small" data-decision="denied" data-user="${escapeHtml(request.userId)}">Decline</button></span></li>`
  );
}

/** Rejects when the promise does not settle within `ms`. */
export function withDeadline<T>(promise: Promise<T>, ms: number, timers: Timers): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const handle = timers.setTimeout(() => reject(new Error('deadline')), ms);
    promise.then(
      (value) => {
        timers.clearTimeout(handle);
        resolve(value);
      },
      (error: unknown) => {
        timers.clearTimeout(handle);
        reject(error instanceof Error ? error : new Error('failed'));
      },
    );
  });
}
