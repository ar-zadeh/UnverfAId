// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDENTITY_LOAD_DEADLINE_MS } from '../../src/client/auth.js';
import { ClerkIdentity, clerkLocalization } from '../../src/client/identity-clerk.js';
import { CLERK_EN_US_APPLICATION_NAME, CLERK_LOCALIZATIONS_VERSION, stringLeaves } from '../helpers/clerk-application-name.js';

const key = `pk_test_${btoa('clerk.example.test$')}`;
const ui = () => undefined;

function sdk() {
  return {
    user: { id: 'user_alice' },
    session: { id: 'sess_one', getToken: vi.fn(() => Promise.resolve('dummy-token')) },
    load: vi.fn(() => Promise.resolve()),
    addListener: vi.fn(() => () => undefined),
    openSignIn: vi.fn(), openUserProfile: vi.fn(),
    signOut: vi.fn(() => Promise.resolve()),
    mountUserButton: vi.fn(), unmountUserButton: vi.fn(),
  };
}

function resource(fragment: string): HTMLScriptElement {
  const element = [...document.scripts].find((s) => s.src.includes(fragment));
  if (element === undefined) throw new Error(`Missing ${fragment} script`);
  return element;
}

beforeEach(() => {
  // Exercise real DOM load/error events, without asking happy-dom to download or execute a CDN file.
  const append = document.head.append.bind(document.head);
  vi.spyOn(document.head, 'append').mockImplementation((...nodes) => {
    for (const node of nodes) {
      if (typeof node !== 'string' && (node as Element).tagName === 'SCRIPT') {
        (node as HTMLScriptElement).type = 'application/json';
      }
    }
    append(...nodes);
  });
});

afterEach(() => {
  document.head.querySelectorAll('script').forEach((s) => s.remove());
  Reflect.deleteProperty(window, 'Clerk');
  Reflect.deleteProperty(window, '__internal_ClerkUICtor');
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the real Clerk browser adapter', () => {
  it('loads Core 3 and its UI with the public key, then exposes the active session and cleans up the user button', async () => {
    const identity = new ClerkIdentity(document, key);
    const loading = identity.load();
    const uiScript = resource('@clerk/ui@1');
    expect(uiScript.src).toBe('https://clerk.example.test/npm/@clerk/ui@1/dist/ui.browser.js');
    Reflect.set(window, '__internal_ClerkUICtor', ui);
    uiScript.dispatchEvent(new Event('load'));
    await Promise.resolve();
    const jsScript = resource('@clerk/clerk-js@6');
    expect(jsScript.dataset.clerkPublishableKey).toBe(key);
    const clerk = sdk();
    Reflect.set(window, 'Clerk', clerk);
    jsScript.dispatchEvent(new Event('load'));
    await loading;
    expect(clerk.load).toHaveBeenCalledWith(expect.objectContaining({ ui: { ClerkUI: ui } }));
    expect(identity.userId()).toBe('user_alice');
    expect(identity.sessionId()).toBe('sess_one');
    expect(await identity.getToken()).toBe('dummy-token');
    const button = document.createElement('div');
    expect(identity.mountUserButton(button)).toBe(true);
    identity.unmountUserButton(button);
    expect(clerk.unmountUserButton).toHaveBeenCalledWith(button);
  });

  it('removes a stalled script at the deadline and lets Retry start a fresh download', async () => {
    vi.useFakeTimers();
    const identity = new ClerkIdentity(document, key);
    const failed = identity.load().then(() => false, () => true);
    const stalled = resource('@clerk/ui');
    await vi.advanceTimersByTimeAsync(IDENTITY_LOAD_DEADLINE_MS);
    expect(await failed).toBe(true);
    expect(stalled.isConnected).toBe(false);
    const retry = identity.load();
    const fresh = resource('@clerk/ui');
    expect(fresh).not.toBe(stalled);
    Reflect.set(window, '__internal_ClerkUICtor', ui);
    Reflect.set(window, 'Clerk', sdk());
    fresh.dispatchEvent(new Event('load'));
    await retry;
    expect(identity.userId()).toBe('user_alice');
  });

  it('ignores an SDK load that resolves after its deadline and can recover on the next attempt', async () => {
    vi.useFakeTimers();
    let resolve!: () => void;
    const clerk = sdk();
    clerk.load.mockImplementationOnce(() => new Promise<void>((done) => { resolve = done; }));
    Reflect.set(window, '__internal_ClerkUICtor', ui);
    Reflect.set(window, 'Clerk', clerk);
    const identity = new ClerkIdentity(document, key);
    const failed = identity.load().then(() => false, () => true);
    await vi.advanceTimersByTimeAsync(IDENTITY_LOAD_DEADLINE_MS);
    expect(await failed).toBe(true);
    resolve();
    await Promise.resolve();
    expect(identity.userId()).toBeNull();
    expect(clerk.addListener).not.toHaveBeenCalled();
    await identity.load();
    expect(identity.userId()).toBe('user_alice');
    expect(clerk.addListener).toHaveBeenCalledTimes(1);
  });

  it('fails closed for an invalid key without injecting a script', async () => {
    const identity = new ClerkIdentity(document, 'not-a-publishable-key');
    await expect(identity.load()).rejects.toThrow();
    expect(document.scripts.length).toBe(0);
    expect(identity.userId()).toBeNull();
  });
});

describe('the application name in Clerk components', () => {
  it('passes a localization override to Clerk next to the appearance', async () => {
    const clerk = sdk();
    Reflect.set(window, '__internal_ClerkUICtor', ui);
    Reflect.set(window, 'Clerk', clerk);
    await new ClerkIdentity(document, key).load();
    const options = (clerk.load.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(options.appearance).toBeDefined();
    expect(options.localization).toEqual(clerkLocalization());
    const localization = options.localization as { signIn: { start: { title: string; titleCombined: string } } };
    expect(localization.signIn.start.title).toBe('Sign in to unverifAId');
    expect(localization.signIn.start.titleCombined).toBe('Continue to unverifAId');
  });

  it(`overrides every Clerk ${CLERK_LOCALIZATIONS_VERSION} English string that prints {{applicationName}}, and nothing else`, () => {
    const overridden = new Map(stringLeaves(clerkLocalization()));
    expect([...overridden.keys()].sort()).toEqual(Object.keys(CLERK_EN_US_APPLICATION_NAME).sort());
    for (const [path, english] of Object.entries(CLERK_EN_US_APPLICATION_NAME)) {
      const text = overridden.get(path);
      expect(text, path).toBe(english.replaceAll('{{applicationName}}', 'unverifAId'));
      expect(text, path).not.toContain('{{applicationName}}');
      expect(text, path).toContain('unverifAId');
    }
    // Clerk still fills its other placeholders.
    expect(overridden.get('signIn.start.alternativePhoneCodeProvider.title')).toBe('Sign in to unverifAId with {{provider}}');
    expect(overridden.get('oauthConsent.subtitle')).toBe('wants to access unverifAId on behalf of {{identifier}}');
  });

  it('keeps the exact casing of the game name', () => {
    const texts = stringLeaves(clerkLocalization()).map(([, text]) => text);
    expect(texts.every((text) => !/unverifaid|UNVERIFAID|Unverifaid/.test(text))).toBe(true);
    expect(clerkLocalization('Other').signIn).toMatchObject({ start: { title: 'Sign in to Other' } });
  });

  it('matches the installed @clerk/localizations English strings when the package is present', async () => {
    const specifier = '@clerk/localizations';
    let enUS: unknown = null;
    try {
      enUS = ((await import(/* @vite-ignore */ specifier)) as { enUS?: unknown }).enUS ?? null;
    } catch {
      // The game loads Clerk from its CDN, so the package is normally not installed; the recorded list covers it.
    }
    if (enUS === null) {
      return;
    }
    const naming = stringLeaves(enUS).filter(([, text]) => text.includes('{{applicationName}}')).map(([path]) => path);
    const overridden = new Set(stringLeaves(clerkLocalization()).map(([path]) => path));
    expect(naming.filter((path) => !overridden.has(path))).toEqual([]);
  });
});
