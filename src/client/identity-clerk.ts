// Clerk browser adapter for the IdentityProvider seam (build/09 "Browser access and connection
// lifecycle"). It loads Clerk's browser bundle from the application's own Clerk Frontend API, the
// host encoded in the publishable key, so no SDK package is added to the manifest. Only the public
// publishable key is used here. A missing or malformed key fails `load()`, and the gate then shows
// "Sign-in is unavailable" with a retry action.

import { IDENTITY_LOAD_DEADLINE_MS, type IdentityProvider } from './auth.js';
import { GAME_NAME } from './shell.js';

/**
 * Every Clerk component string whose English default prints the application name (`{{applicationName}}`),
 * keyed by its localization path, with that default as written in `@clerk/localizations` 4.28.0 (`en-US`), the
 * version `@clerk/ui` 1.x loads. The Clerk dashboard still holds the project's old name; these strings are
 * what a player reads in the sign-in window and everything reachable from it (code and link verification,
 * sign-up continuation, organization and OAuth screens), so each one is overridden to say the game's name.
 * Other placeholders (`{{provider}}`, `{{identifier}}`, `{{domainAction}}`) are left for Clerk to fill.
 */
export const CLERK_APPLICATION_NAME_DEFAULTS: Readonly<Record<string, string>> = Object.freeze({
  'oauthConsent.clientIdentity.dynamic': '{{applicationName}} registered itself, so its name and logo are not verified.',
  'oauthConsent.redirectUriModal.subtitle': 'Make sure you trust {{applicationName}} and that this URL belongs to {{applicationName}}.',
  'oauthConsent.scopeList.privateMetadata': 'Your private metadata set by {{applicationName}}, which may include sensitive information',
  'oauthConsent.scopeList.title': 'This will allow {{applicationName}} access to:',
  'oauthConsent.subtitle': 'wants to access {{applicationName}} on behalf of {{identifier}}',
  'oauthConsent.warning': 'Make sure that you trust {{applicationName}} ({{domainAction}}). You may be sharing sensitive data with this site or app.',
  'oauthDeviceVerification.confirmation.scopeListTitle': 'This will allow {{applicationName}} access to:',
  'oauthDeviceVerification.confirmation.title': 'Allow {{applicationName}} to access your account?',
  'organizationList.subtitle': 'to continue to {{applicationName}}',
  'signIn.alternativePhoneCodeProvider.subtitle': 'to continue to {{applicationName}}',
  'signIn.emailCode.subtitle': 'to continue to {{applicationName}}',
  'signIn.emailCodeMfa.subtitle': 'to continue to {{applicationName}}',
  'signIn.emailLink.subtitle': 'to continue to {{applicationName}}',
  'signIn.emailLinkMfa.subtitle': 'to continue to {{applicationName}}',
  'signIn.phoneCode.subtitle': 'to continue to {{applicationName}}',
  'signIn.ssoBypass.code.subtitle': 'to continue to {{applicationName}}',
  'signIn.start.alternativePhoneCodeProvider.title': 'Sign in to {{applicationName}} with {{provider}}',
  'signIn.start.title': 'Sign in to {{applicationName}}',
  'signIn.start.titleCombined': 'Continue to {{applicationName}}',
  'signUp.emailLink.subtitle': 'to continue to {{applicationName}}',
  'signUp.start.alternativePhoneCodeProvider.title': 'Sign up to {{applicationName}} with {{provider}}',
});

type LocalizationTree = { [key: string]: string | LocalizationTree };

/** Builds Clerk's nested `localization` object from dotted paths, with the application name replaced. */
export function clerkLocalization(name: string = GAME_NAME): LocalizationTree {
  const root: LocalizationTree = {};
  for (const [path, english] of Object.entries(CLERK_APPLICATION_NAME_DEFAULTS)) {
    const keys = path.split('.');
    let node = root;
    for (const key of keys.slice(0, -1)) {
      const next = node[key];
      if (typeof next === 'object') {
        node = next;
      } else {
        const created: LocalizationTree = {};
        node[key] = created;
        node = created;
      }
    }
    node[keys[keys.length - 1] ?? path] = english.replaceAll('{{applicationName}}', name);
  }
  return root;
}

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
        // The dashboard's application name is the project's old one; every string that prints it says unverifAId.
        localization: clerkLocalization(),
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
