// Browser entry point (build/07 section 3.1). Builds the page, then wires the real browser services
// into the App: the network client with a fresh ticket per attempt, the account gate, storage,
// timers, and the animation-frame loop. `#app` stays hidden and inert until the gate approves.

import { App } from './app.js';
import { WebAudio, browserAudioEnvironment } from './audio.js';
import { AccessGate } from './auth.js';
import { detectGpu } from './gpu.js';
import { ClerkIdentity } from './identity-clerk.js';
import { createMembershipStore, NetClient, type SocketLike } from './net.js';
import { SafeStorage, browserTimers } from './platform.js';
import { openSavedGames } from './savedGames.js';
import { createGameScene } from './scene/create.js';
import { mountShell } from './shell.js';

mountShell(document);

const win = window;
const timers = browserTimers(win);
const rawStorage = (() => {
  try {
    return win.localStorage;
  } catch {
    return null;
  }
})();
const storage = new SafeStorage(rawStorage);
const identity = new ClerkIdentity(document, import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string | undefined);
const membership = createMembershipStore({
  getItem: (key) => storage.get(key),
  setItem: (key, value) => {
    storage.set(key, value);
  },
  removeItem: (key) => storage.remove(key),
});

let gate: AccessGate | null = null;

const app = new App({
  doc: document,
  timers,
  storage,
  osReducedMotion: win.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
  createScene: (host, options) => createGameScene(host, options),
  createAudio: (prefs) => new WebAudio(prefs, browserAudioEnvironment(win)),
  createNet: (handlers) =>
    new NetClient(
      {
        accountId: () => identity.userId(),
        getToken: () => identity.getToken(),
        fetch: (input, init) => win.fetch(input, init),
        createSocket: (url, protocols) => new WebSocket(url, protocols) as unknown as SocketLike,
        origin: win.location.origin,
        store: membership,
        setTimeout: (fn, ms) => win.setTimeout(fn, ms),
        clearTimeout: (handle) => win.clearTimeout(handle as number),
        setInterval: (fn, ms) => win.setInterval(fn, ms),
        clearInterval: (handle) => win.clearInterval(handle as number),
        random: () => Math.random(),
      },
      handlers,
    ),
  reload: () => win.location.reload(),
  clipboard: (text) => win.navigator.clipboard.writeText(text),
  onAccessProblem: () => void gate?.refresh(true),
  gpu: detectGpu(document),
  // Every game this browser takes part in is kept in IndexedDB (build/16). Without it there is no recorder.
  savedGames: openSavedGames(() => win.indexedDB),
});

gate = new AccessGate({
  doc: document,
  identity,
  fetch: (input, init) => win.fetch(input, init),
  timers,
  setInterval: (fn, ms) => win.setInterval(fn, ms),
  path: win.location.pathname,
  isVisible: () => document.visibilityState === 'visible',
  handlers: {
    onApproved: (userId) => app.approved(userId),
    onLocked: () => app.locked(),
  },
});
void gate.start();

win.addEventListener('pointerdown', () => app.audio.unlock(), { passive: true });
win.addEventListener('keydown', () => app.audio.unlock());
document.addEventListener('visibilitychange', () => app.audio.setVisible(document.visibilityState === 'visible'));

// Browser checks can read the scene's own counters with ?debug=scene. Nothing secret lives there.
if (new URLSearchParams(win.location.search).get('debug') === 'scene') {
  Object.defineProperty(win, '__aah', { value: { app, scene: () => app.sceneView() }, configurable: true });
}

// Leaving the page releases the 3D context, the audio graph, and their listeners.
win.addEventListener('pagehide', () => app.dispose(), { once: true });

const loop = (): void => {
  app.frame();
  win.requestAnimationFrame(loop);
};
win.requestAnimationFrame(loop);
