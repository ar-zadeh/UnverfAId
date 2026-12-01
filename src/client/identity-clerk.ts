// Clerk browser adapter for the IdentityProvider seam (build/09 "Browser access and connection
// lifecycle"). It loads Clerk's browser bundle from the application's own Clerk Frontend API, the
// host encoded in the publishable key, so no SDK package is added to the manifest. Only the public
// publishable key is used here. A missing or malformed key fails `load()`, and the gate then shows
// "Sign-in is unavailable" with a retry action.

import { IDENTITY_LOAD_DEADLINE_MS, type IdentityProvider } from './auth.js';

/** The subset of the Clerk browser object this adapter calls. */
interface ClerkLike {
  load(options?: Record<string, unknown>): Promise<void>;
  readonly user: { id: string } | null | undefined;
  readonly session: { id: string; getToken(): Promise<string | null> } | null | undefined;
  openSignIn(options?: Record<string, unknown>): void;
  openUserProfile(options?: Record<string, unknown>): void;
  signOut(): Promise<void>;
  mountUserButton(element: HTMLDivElement, options?: Record<string, unknown>): void;
  unmountUserButton(element: HTMLDivElement): void;
  addListener(listener: (resources: unknown) => void): () => void;
}

const CLERK_JS_MAJOR = '6';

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
    this.loading = this.initialize().finally(() => {
      this.loading = null;
    });
    return this.loading;
  }

  private async initialize(): Promise<void> {
    const key = this.publishableKey ?? '';
    const host = frontendApiFromKey(key);
    if (host === null) throw new Error('Sign-in is not configured.');
    const win = this.doc.defaultView as (Window & { Clerk?: ClerkLike; __internal_ClerkUICtor?: unknown }) | null;
    if (win === null) throw new Error('No window.');
    const controller = new AbortController();
    const scripts: HTMLScriptElement[] = [];
    let timer: number | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = win.setTimeout(() => {
        controller.abort();
        reject(new Error('Sign-in loading timed out.'));
      }, IDENTITY_LOAD_DEADLINE_MS);
    });
    const script = (url: string, key?: string): Promise<void> =>
      new Promise<void>((resolve, reject) => {
        if (controller.signal.aborted) return reject(new Error('Sign-in loading cancelled.'));
        const script = this.doc.createElement('script');
        scripts.push(script);
        script.async = true;
        script.crossOrigin = 'anonymous';
        if (key !== undefined) script.dataset.clerkPublishableKey = key;
        script.src = url;
        const cleanup = (): void => {
          script.removeEventListener('load', loaded);
          script.removeEventListener('error', failed);
          controller.signal.removeEventListener('abort', failed);
        };
        const loaded = (): void => { cleanup(); resolve(); };
        const failed = (): void => {
          cleanup();
          script.remove();
          reject(new Error('Sign-in script failed to load.'));
        };
        script.addEventListener('load', loaded);
        script.addEventListener('error', failed);
        controller.signal.addEventListener('abort', failed, { once: true });
        this.doc.head.append(script);
      });
    const initialize = async (): Promise<void> => {
      // Core 3's prebuilt controls are a separate UI bundle, as in the main repository.
      if (win.__internal_ClerkUICtor === undefined) await script(`https://${host}/npm/@clerk/ui@1/dist/ui.browser.js`);
      if (win.__internal_ClerkUICtor === undefined) throw new Error('Account controls did not load.');
      if (win.Clerk === undefined) await script(`https://${host}/npm/@clerk/clerk-js@${CLERK_JS_MAJOR}/dist/clerk.browser.js`, key);
      const clerk = win.Clerk;
      if (clerk === undefined) throw new Error('Sign-in did not start.');
      await clerk.load({
        ui: { ClerkUI: win.__internal_ClerkUICtor },
        signInFallbackRedirectUrl: '/',
        // There is no Sign up button, but Clerk's sign-in window still creates the account on a first
        // sign-in (for example with Google), so that path returns to the game as well.
        signUpFallbackRedirectUrl: '/',
        appearance: {
          variables: {
            colorPrimary: '#e6bd78', colorBackground: '#17211e',
            colorInputBackground: '#0c1411', colorInputText: '#eeeae1',
            colorText: '#eeeae1', colorTextSecondary: '#a3b1b0',
            fontFamily: "'Segoe UI', system-ui, sans-serif",
          },
        },
      });
      // A late SDK completion after a timeout cannot attach listeners or approve an old attempt.
      if (controller.signal.aborted) return;
      this.clerk = clerk;
      clerk.addListener(() => {
        for (const listener of this.listeners) listener();
      });
    };
    try {
      await Promise.race([initialize(), timeout]);
    } catch (error) {
      controller.abort();
      for (const element of scripts) element.remove();
      throw error;
    } finally {
      if (timer !== undefined) win.clearTimeout(timer);
    }
  }

  userId(): string | null {
    return this.clerk?.user?.id ?? null;
  }

  sessionId(): string | null {
    return this.clerk?.session?.id ?? null;
  }

  async getToken(): Promise<string | null> {
    const session = this.clerk?.session;
    if (session === null || session === undefined) return null;
    return session.getToken();
  }

  openSignIn(): void {
    this.clerk?.openSignIn();
  }

  openProfile(): void {
    this.clerk?.openUserProfile();
  }

  async signOut(): Promise<void> {
    await this.clerk?.signOut();
  }

  mountUserButton(element: HTMLElement): boolean {
    if (this.clerk === null || element.tagName !== 'DIV') return false;
    this.clerk.mountUserButton(element as HTMLDivElement);
    return true;
  }

  unmountUserButton(element: HTMLElement): void {
    if (element.tagName === 'DIV') this.clerk?.unmountUserButton(element as HTMLDivElement);
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
