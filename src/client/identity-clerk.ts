// Clerk browser adapter for the IdentityProvider seam (build/09 "Browser access and connection
// lifecycle"). It loads Clerk's browser bundle from the application's own Clerk Frontend API, the
// host encoded in the publishable key, so no SDK package is added to the manifest. Only the public
// publishable key is used here. A missing or malformed key fails `load()`, and the gate then shows
// "Sign-in is unavailable" with a retry action.

import type { IdentityProvider } from './auth.js';

/** The subset of the Clerk browser object this adapter calls. */
interface ClerkLike {
  load(options?: Record<string, unknown>): Promise<void>;
  readonly user: { id: string } | null | undefined;
  readonly session: { getToken(): Promise<string | null> } | null | undefined;
  openSignIn(options?: Record<string, unknown>): void;
  openSignUp(options?: Record<string, unknown>): void;
  openUserProfile(options?: Record<string, unknown>): void;
  signOut(): Promise<void>;
  mountUserButton(element: HTMLDivElement, options?: Record<string, unknown>): void;
  addListener(listener: (resources: unknown) => void): () => void;
}

const CLERK_JS_MAJOR = '5';

/** Decodes the Frontend API host from a publishable key `pk_(test|live)_<base64(host$)>`, or null. */
export function frontendApiFromKey(key: string): string | null {
  const match = /^pk_(?:test|live)_([A-Za-z0-9+/=_-]+)$/.exec(key.trim());
  if (match === null) return null;
  let decoded: string;
  try {
    decoded = atob((match[1] ?? '').replace(/-/g, '+').replace(/_/g, '/'));
  } catch {
    return null;
  }
  if (!decoded.endsWith('$')) return null;
  const host = decoded.slice(0, -1);
  return /^[A-Za-z0-9.-]+(?::\d+)?$/.test(host) ? host : null;
}

export class ClerkIdentity implements IdentityProvider {
  private clerk: ClerkLike | null = null;
  private loading: Promise<void> | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly doc: Document,
    private readonly publishableKey: string | undefined,
  ) {}

  load(): Promise<void> {
    if (this.clerk !== null) return Promise.resolve();
    if (this.loading !== null) return this.loading;
    this.loading = this.loadScript().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async loadScript(): Promise<void> {
    const key = this.publishableKey ?? '';
    const host = frontendApiFromKey(key);
    if (host === null) throw new Error('Sign-in is not configured.');
    const win = this.doc.defaultView as (Window & { Clerk?: ClerkLike }) | null;
    if (win === null) throw new Error('No window.');
    if (win.Clerk === undefined) {
      await new Promise<void>((resolve, reject) => {
        const script = this.doc.createElement('script');
        script.async = true;
        script.crossOrigin = 'anonymous';
        script.dataset.clerkPublishableKey = key;
        script.src = `https://${host}/npm/@clerk/clerk-js@${CLERK_JS_MAJOR}/dist/clerk.browser.js`;
        script.addEventListener('load', () => resolve());
        script.addEventListener('error', () => {
          script.remove();
          reject(new Error('Sign-in script failed to load.'));
        });
        this.doc.head.append(script);
      });
    }
    const clerk = win.Clerk;
    if (clerk === undefined) throw new Error('Sign-in did not start.');
    await clerk.load();
    this.clerk = clerk;
    clerk.addListener(() => {
      for (const listener of this.listeners) listener();
    });
  }

  userId(): string | null {
    return this.clerk?.user?.id ?? null;
  }

  async getToken(): Promise<string | null> {
    const session = this.clerk?.session;
    if (session === null || session === undefined) return null;
    return session.getToken();
  }

  openSignIn(): void {
    this.clerk?.openSignIn();
  }

  openSignUp(): void {
    this.clerk?.openSignUp();
  }

  openProfile(): void {
    this.clerk?.openUserProfile();
  }

  async signOut(): Promise<void> {
    await this.clerk?.signOut();
  }

  mountUserButton(element: HTMLElement): boolean {
    if (this.clerk === null || !(element instanceof HTMLDivElement)) return false;
    this.clerk.mountUserButton(element);
    return true;
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
