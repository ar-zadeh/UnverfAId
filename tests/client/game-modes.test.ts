// @vitest-environment happy-dom
// build/18: the "Who wears the mask?" mode screen, creating a table in the picked mode, the lobby name
// asked once, and the first-visit order (name, look, practice).
import { describe, expect, it, vi } from 'vitest';
import { SilentAudio } from '../../src/client/audio.js';
import { CONFIG_DEBOUNCE_MS } from '../../src/client/lobby.js';
import { NAME_KEY } from '../../src/client/lobbyName.js';
import { MainMenu, MODE_KEY, type MenuHandlers } from '../../src/client/menu.js';
import { SafeStorage } from '../../src/client/platform.js';
import { PREFERENCES_KEY, PreferenceStore } from '../../src/client/preferences.js';
import { mountShell } from '../../src/client/shell.js';
import { TUTORIAL_SEEN_KEY } from '../../src/client/tutorial.js';
import { CONFIG_LIMITS, type InfiltratorSide } from '../../src/shared/protocol.js';
import { ALICE_ID, MemoryStorage, lobbyMessage, mountHud, type HudHarness } from '../helpers/hud.js';

function storageWith(entries: Record<string, string>): MemoryStorage {
  const storage = new MemoryStorage();
  for (const [key, value] of Object.entries(entries)) storage.setItem(key, value);
  return storage;
}

const isOpen = (h: HudHarness, selector: string): boolean => (h.$(selector) as HTMLDialogElement).open;

/** The host alone at a new table, as the server sends it right after `create`. */
function newTable(config: Partial<ReturnType<typeof lobbyMessage>['config']> = {}, youAreHost = true): ReturnType<typeof lobbyMessage> {
  const base = lobbyMessage();
  return lobbyMessage({ youAreHost, players: base.players.slice(0, 1), config: { ...base.config, ...config } });
}

/** A MainMenu on a fresh shell with a recording create handler. */
function bareMenu(storage: MemoryStorage = new MemoryStorage()) {
  document.body.innerHTML = '<div id="app"></div>';
  const app = mountShell(document);
  // The shell starts hidden and inert until the account gate approves (build/07 section 2.2); happy-dom
  // refuses focus inside an inert tree, so unlock it the way AccessGate does for an approved player.
  app.hidden = false;
  app.inert = false;
  app.removeAttribute('inert');
  const safe = new SafeStorage(storage);
  const prefs = new PreferenceStore(safe, false);
  const audio = new SilentAudio(() => prefs.get());
  const click = vi.spyOn(audio, 'click');
  const created: InfiltratorSide[] = [];
  const handlers: MenuHandlers = {
    onCreate: (mode) => created.push(mode),
    onJoin: () => undefined,
    onHelp: () => undefined,
    onSettingsClosed: () => undefined,
    onCompareThemes: () => undefined,
  };
  const menu = new MainMenu(document, prefs, audio, handlers, { storage: safe });
  const $ = (selector: string): HTMLElement => document.querySelector<HTMLElement>(selector) as HTMLElement;
  return { menu, created, click, storage, $ };
}

describe('the mode screen (build/18 section 3)', () => {
  it('New game opens "Who wears the mask?" with one card per mode, focused on AI in Disguise', () => {
    const h = mountHud();
    const opener = h.$('#menu-new');
    opener.focus();
    h.click(opener);
    expect(isOpen(h, '#mode-dialog')).toBe(true);
    expect(isOpen(h, '#entry-dialog')).toBe(false);
    expect(h.app.menu.isAnyDialogOpen()).toBe(true);
    expect(h.$('#mode-title').textContent).toBe('Who wears the mask?');
    expect(h.$('#mode-description').textContent).toBe('Every seat claims to be the same thing. Choose who is lying.');
    const cards = [...h.$('#mode-dialog').querySelectorAll<HTMLButtonElement>('.mode-card')];
    expect(cards.map((c) => c.dataset.mode)).toEqual(['ai', 'humans']);
    expect(cards.map((c) => c.querySelector('strong')?.textContent)).toEqual(['AI in Disguise', 'Humans in Disguise']);
    expect(cards.map((c) => c.querySelector('img')?.getAttribute('src'))).toEqual(['/modes/ai-in-disguise.webp', '/modes/humans-in-disguise.webp']);
    expect(cards[0]?.querySelector('.mode-card-line b')?.textContent).toBe(
      `Needs at least ${CONFIG_LIMITS.humanCount.bySide.ai.min} human players.`,
    );
    expect(cards.map((c) => c.querySelector('.mode-card-cta')?.textContent)).toEqual(['Hunt the AI ↗', 'Wear the mask ↗']);
    expect(h.doc.activeElement).toBe(cards[0]);
    h.click('#mode-close');
    expect(isOpen(h, '#mode-dialog')).toBe(false);
    expect(h.doc.activeElement).toBe(opener);
    expect(h.net.sent).toEqual([]);
  });

  it('the entry dialog is join only: no name field, no create button, focus on the code', () => {
    const h = mountHud();
    expect(h.maybe('#name')).toBeNull();
    expect(h.maybe('#create')).toBeNull();
    h.click('#menu-join');
    expect(isOpen(h, '#entry-dialog')).toBe(true);
    expect(h.$('#join-fields').hidden).toBe(false);
    expect(h.$('#entry-title').textContent).toBe('Someone is expecting you.');
    expect(h.$('#entry-description').textContent).toBe('Enter the four-letter code shared by your host.');
    expect(h.doc.activeElement?.id).toBe('code');
  });

  it('a card calls onCreate with its mode, plays the click, saves aah.mode and closes; reopening focuses that card', () => {
    const m = bareMenu();
    m.menu.openEntry('create');
    const dialog = m.$('#mode-dialog') as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    expect(document.activeElement?.getAttribute('data-mode')).toBe('ai');
    m.$('.mode-card[data-mode="humans"]').click();
    expect(m.created).toEqual(['humans']);
    expect(m.click).toHaveBeenCalledTimes(1);
    expect(m.storage.getItem(MODE_KEY)).toBe('humans');
    expect(dialog.open).toBe(false);
    m.menu.openModes();
    expect(document.activeElement?.getAttribute('data-mode')).toBe('humans');
    m.$('.mode-card[data-mode="ai"]').click();
    expect(m.created).toEqual(['humans', 'ai']);
    expect(m.storage.getItem(MODE_KEY)).toBe('ai');
    // A later visit focuses the card saved last time.
    const later = bareMenu(storageWith({ [MODE_KEY]: 'humans' }));
    later.menu.openModes();
    expect(document.activeElement?.getAttribute('data-mode')).toBe('humans');
    // With storage blocked the pick is remembered for the page.
    const blocked = bareMenu(new MemoryStorage(true));
    blocked.menu.openModes();
    expect(document.activeElement?.getAttribute('data-mode')).toBe('ai');
    blocked.$('.mode-card[data-mode="humans"]').click();
    blocked.menu.openModes();
    expect(document.activeElement?.getAttribute('data-mode')).toBe('humans');
  });

  it('leaving the landing closes the mode screen', () => {
    const h = mountHud();
    h.click('#menu-new');
    h.receive({ t: 'welcome', playerId: ALICE_ID, roomCode: 'QMTR', reconnectToken: 'tok' });
    h.receive(lobbyMessage());
    expect(h.app.currentScreen()).toBe('lobby');
    expect(isOpen(h, '#mode-dialog')).toBe(false);
  });
});

describe('creating the table in the picked mode (build/18 section 4)', () => {
  it('Humans in Disguise: the first host lobby sends one config with the mode and its smallest table', async () => {
    const h = mountHud({ storage: storageWith({ [NAME_KEY]: 'Alice' }) });
    h.click('#menu-new');
    h.click('.mode-card[data-mode="humans"]');
    expect(h.net.sent).toEqual([{ t: 'create', name: 'Alice' }]);
    h.receive({ t: 'welcome', playerId: ALICE_ID, roomCode: 'QMTR', reconnectToken: 'tok' });
    h.receive(newTable());
    expect(h.net.of('config')).toHaveLength(1);
    expect(h.net.last('config')?.config).toMatchObject({
      infiltratorSide: 'humans',
      humanCount: CONFIG_LIMITS.humanCount.bySide.humans.min,
      aiCount: 3,
    });
    // A second lobby (here one sent before the change arrived) sends nothing more, now or after the debounce.
    h.receive(newTable());
    await h.advance(CONFIG_DEBOUNCE_MS);
    expect(h.net.of('config')).toHaveLength(1);
    // The server's answer: 1 human and 3 AI, ready to start.
    h.receive(newTable({ infiltratorSide: 'humans', humanCount: 1, aiCount: 3 }));
    expect(h.$('#lobby-hint').textContent).toBe('1/1 humans (in disguise); 3 AI (hunting) will join. Ready to start.');
  });

  it('AI in Disguise on a table that came back in the other mode resets to 3 humans and 1 AI', () => {
    const h = mountHud({ storage: storageWith({ [NAME_KEY]: 'Alice' }) });
    h.click('#menu-new');
    h.click('.mode-card[data-mode="ai"]');
    h.receive({ t: 'welcome', playerId: ALICE_ID, roomCode: 'QMTR', reconnectToken: 'tok' });
    h.receive(newTable({ infiltratorSide: 'humans', humanCount: 1, aiCount: 3 }));
    expect(h.net.of('config')).toHaveLength(1);
    expect(h.net.last('config')?.config).toMatchObject({ infiltratorSide: 'ai', humanCount: 3, aiCount: 1 });
  });

  it('a table already in the picked mode, or a guest lobby, sends no config', async () => {
    const same = mountHud({ storage: storageWith({ [NAME_KEY]: 'Alice' }) });
    same.click('#menu-new');
    same.click('.mode-card[data-mode="ai"]');
    same.receive(newTable());
    await same.advance(CONFIG_DEBOUNCE_MS);
    expect(same.net.of('config')).toHaveLength(0);

    const guest = mountHud({ storage: storageWith({ [NAME_KEY]: 'Alice' }) });
    guest.click('#menu-new');
    guest.click('.mode-card[data-mode="humans"]');
    guest.receive(newTable({}, false));
    // The pick is used up by the first lobby: a later host lobby sends nothing either.
    guest.receive(newTable());
    await guest.advance(CONFIG_DEBOUNCE_MS);
    expect(guest.net.of('config')).toHaveLength(0);
  });

  it('create without a saved name asks first, then creates in the picked mode; dismissed, it sends "Player"', () => {
    const h = mountHud();
    h.click('#menu-new');
    h.click('.mode-card[data-mode="humans"]');
    expect(h.net.of('create')).toHaveLength(0);
    expect(isOpen(h, '#name-dialog')).toBe(true);
    const input = h.$('#name-input') as HTMLInputElement;
    input.value = 'Mira';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    h.click('#name-save');
    expect(h.net.sent).toEqual([{ t: 'create', name: 'Mira' }]);
    h.receive(newTable());
    expect(h.net.last('config')?.config.infiltratorSide).toBe('humans');

    const dismissed = mountHud();
    dismissed.click('#menu-new');
    dismissed.click('.mode-card[data-mode="ai"]');
    (dismissed.$('#name-dialog') as HTMLDialogElement).close();
    expect(dismissed.net.sent).toEqual([{ t: 'create', name: 'Player' }]);
    expect(dismissed.storage.getItem(NAME_KEY)).toBeNull();
  });
});

describe('the lobby name (build/18 section 5)', () => {
  it('join without a saved name opens the name dialog and sends join after it closes', () => {
    const h = mountHud();
    h.click('#menu-join');
    (h.$('#code') as HTMLInputElement).value = 'qmtr';
    h.click('#join');
    expect(h.net.of('join')).toHaveLength(0);
    expect(isOpen(h, '#name-dialog')).toBe(true);
    const input = h.$('#name-input') as HTMLInputElement;
    input.value = ' Bee ';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    h.key('Enter', {}, input);
    expect(h.net.sent).toEqual([{ t: 'join', roomCode: 'QMTR', name: 'Bee' }]);
    expect(h.storage.getItem(NAME_KEY)).toBe('Bee');

    const dismissed = mountHud();
    dismissed.click('#menu-join');
    (dismissed.$('#code') as HTMLInputElement).value = 'QMTR';
    dismissed.click('#join');
    (dismissed.$('#name-dialog') as HTMLDialogElement).close();
    expect(dismissed.net.sent).toEqual([{ t: 'join', roomCode: 'QMTR', name: 'Player' }]);
  });

  it('a wrong code is refused before the name is asked', () => {
    const h = mountHud();
    h.click('#menu-join');
    (h.$('#code') as HTMLInputElement).value = 'ab';
    h.click('#join');
    expect(h.$('#landing-error').textContent).toBe('Table codes are 4 letters.');
    expect(isOpen(h, '#name-dialog')).toBe(false);
  });

  it('with storage blocked the name lasts for the page', () => {
    const h = mountHud({ storage: new MemoryStorage(true) });
    h.app.nameDialog.open();
    const input = h.$('#name-input') as HTMLInputElement;
    input.value = 'Kay';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    h.click('#name-save');
    expect(h.app.lobbyName.get()).toBe('Kay');
    h.click('#menu-new');
    h.click('.mode-card[data-mode="ai"]');
    expect(h.net.sent).toEqual([{ t: 'create', name: 'Kay' }]);
    h.click('#menu-settings');
    expect((h.$('#settings-name') as HTMLInputElement).value).toBe('Kay');
  });

  it('the name dialog has no close button and reports whether it is open', () => {
    const h = mountHud();
    expect(h.$('#name-dialog').querySelector('.dialog-close')).toBeNull();
    expect(h.$('#name-title').textContent).toBe('What should we call you?');
    h.app.nameDialog.open();
    expect(h.app.nameDialog.isOpen).toBe(true);
    h.app.nameDialog.close();
    expect(h.app.nameDialog.isOpen).toBe(false);
  });
});

describe('first visit order (build/18 section 5.2)', () => {
  it('no saved name: the name question, then the look picker, then the practice offer; a second approval asks nothing', () => {
    const h = mountHud();
    const invite = vi.spyOn(h.app.tutorial, 'open');
    h.app.approved('user_a');
    expect(isOpen(h, '#name-dialog')).toBe(true);
    expect(isOpen(h, '.theme-picker')).toBe(false);
    expect(invite).not.toHaveBeenCalled();
    // A second approval while the question is open stacks nothing.
    h.app.approved('user_a');
    const input = h.$('#name-input') as HTMLInputElement;
    input.value = 'Ada';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    h.key('Enter', {}, input);
    expect(isOpen(h, '#name-dialog')).toBe(false);
    expect(isOpen(h, '.theme-picker')).toBe(true);
    expect(invite).not.toHaveBeenCalled();
    h.click('[data-theme-confirm]');
    expect(isOpen(h, '.theme-picker')).toBe(false);
    expect(isOpen(h, '.practice-welcome')).toBe(true);
    expect(invite).toHaveBeenCalledTimes(1);
    h.click('[data-practice-decline]');
    expect(h.storage.getItem(NAME_KEY)).toBe('Ada');
    expect(h.storage.getItem(TUTORIAL_SEEN_KEY)).not.toBeNull();

    h.app.approved('user_a');
    expect(isOpen(h, '#name-dialog')).toBe(false);
    expect(isOpen(h, '.theme-picker')).toBe(false);
    expect(isOpen(h, '.practice-welcome')).toBe(false);
    expect(invite).toHaveBeenCalledTimes(1);
  });

  it('a dismissed name question still leads on to the look picker', () => {
    const h = mountHud();
    h.app.approved('user_a');
    (h.$('#name-dialog') as HTMLDialogElement).close();
    expect(h.storage.getItem(NAME_KEY)).toBeNull();
    expect(isOpen(h, '.theme-picker')).toBe(true);
  });

  it('a saved name keeps the old chain; a saved room is never interrupted', () => {
    const named = mountHud({ storage: storageWith({ [NAME_KEY]: 'Ada', [PREFERENCES_KEY]: JSON.stringify({ uiTheme: 'crimson' }) }) });
    named.app.approved('user_a');
    expect(isOpen(named, '#name-dialog')).toBe(false);
    expect(isOpen(named, '.practice-welcome')).toBe(true);
    const back = mountHud({ storage: storageWith({ 'aah.membership': '{}' }) });
    back.app.approved('user_a');
    expect(isOpen(back, '#name-dialog')).toBe(false);
    expect(isOpen(back, '.theme-picker')).toBe(false);
  });
});
