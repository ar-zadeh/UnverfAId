// @vitest-environment happy-dom
// 04-client-hud: interface looks, the first-visit look picker, and the role chip (build/13).
import { describe, expect, it, vi } from 'vitest';
import { COACH_OFF_KEY } from '../../src/client/coach.js';
import { ROLE_CARD_OPEN_MS } from '../../src/client/hud.js';
import { NAME_KEY } from '../../src/client/lobbyName.js';
import { PREFERENCES_KEY, parsePreferences } from '../../src/client/preferences.js';
import { TUTORIAL_SEEN_KEY, TUTORIAL_VERSION } from '../../src/client/tutorial.js';
import { UI_THEMES, currentUiTheme } from '../../src/client/uiTheme.js';
import type { TableSnapshot } from '../../src/shared/protocol.js';
import { stubFrames } from '../helpers/frames.js';
import { MemoryStorage, aiTable, humanAt, lobbyMessage, mountHud, turnFor, HUD_START_MS, type HudHarness } from '../helpers/hud.js';

function storageWith(entries: Record<string, string>): MemoryStorage {
  const storage = new MemoryStorage();
  for (const [key, value] of Object.entries(entries)) storage.setItem(key, value);
  return storage;
}

const dialogOpen = (h: HudHarness, selector: string): boolean => (h.$(selector) as HTMLDialogElement).open;

function pick(h: HudHarness, id: string): void {
  const radio = h.$(`.theme-picker input[value="${id}"]`) as HTMLInputElement;
  radio.checked = true;
  radio.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('interface look preference', () => {
  it('uiTheme defaults to null, keeps a valid id, and drops an unknown value', () => {
    expect(parsePreferences(null, false).uiTheme).toBeNull();
    expect(parsePreferences('{}', false).uiTheme).toBeNull();
    for (const id of ['lamplight', 'crimson', 'phosphor']) {
      expect(parsePreferences(JSON.stringify({ uiTheme: id }), false).uiTheme).toBe(id);
    }
    for (const bad of ['neon', 'Crimson', '', 3, true, ['crimson'], { id: 'crimson' }]) {
      expect(parsePreferences(JSON.stringify({ uiTheme: bad, crt: false }), false)).toMatchObject({ uiTheme: null, crt: false });
    }
  });

  it('the saved look is on the root element and the browser theme colour; Lamplight shows until one is picked', () => {
    const meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.content = '#101b20';
    document.head.append(meta);
    try {
      const fresh = mountHud();
      expect(fresh.doc.documentElement.dataset.uiTheme).toBe('lamplight');
      expect(currentUiTheme(fresh.doc)).toBe('lamplight');
      const saved = mountHud({ storage: storageWith({ [PREFERENCES_KEY]: JSON.stringify({ uiTheme: 'phosphor' }) }) });
      expect(saved.doc.documentElement.dataset.uiTheme).toBe('phosphor');
      expect(meta.content).toBe('#020a04');
      saved.app.prefs.save({ uiTheme: 'crimson' });
      expect(saved.doc.documentElement.dataset.uiTheme).toBe('crimson');
      expect(meta.content).toBe('#0b0b0c');
    } finally {
      meta.remove();
    }
  });

  it('Settings shows the current look, saves a change at once, and opens the picker to compare', () => {
    const storage = new MemoryStorage();
    const h = mountHud({ storage });
    const select = h.$('#settings-theme') as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(UI_THEMES.map((t) => t.id));
    expect(select.value).toBe('lamplight');
    h.click('#menu-settings');
    select.value = 'crimson';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(JSON.parse(storage.getItem(PREFERENCES_KEY) ?? '{}').uiTheme).toBe('crimson');
    expect(h.doc.documentElement.dataset.uiTheme).toBe('crimson');
    h.click('#settings-theme-compare');
    expect(dialogOpen(h, '.theme-picker')).toBe(true);
    expect(dialogOpen(h, '#settings-dialog')).toBe(true);
    expect((h.$('.theme-picker input[value="crimson"]') as HTMLInputElement).checked).toBe(true);
    pick(h, 'phosphor');
    h.click('[data-theme-confirm]');
    expect(select.value).toBe('phosphor');
    expect(dialogOpen(h, '#settings-dialog')).toBe(true);
  });

  it('the picker previews a look at once, offers it on the button, and saves it whenever it closes', () => {
    const h = mountHud();
    h.app.themePicker.open();
    const picker = h.$('.theme-picker');
    expect(h.app.themePicker.isOpen).toBe(true);
    expect(picker.parentElement?.id).toBe('app');
    expect([...picker.querySelectorAll('.theme-option')].map((o) => (o as HTMLElement).dataset.themeOption)).toEqual(['lamplight', 'crimson', 'phosphor']);
    expect(picker.querySelectorAll('.tp-shot img.tp-room')).toHaveLength(3);
    expect(h.doc.activeElement).toBe(h.$('.theme-picker input[value="lamplight"]'));
    expect(h.$('[data-theme-confirm]').textContent).toBe('Use Lamplight');
    pick(h, 'phosphor');
    expect(h.doc.documentElement.dataset.uiTheme).toBe('phosphor');
    expect(h.$('[data-theme-confirm]').textContent).toBe('Use Phosphor');
    expect(h.app.prefs.get().uiTheme).toBeNull();
    pick(h, 'crimson');
    expect((h.$('.theme-picker input[value="phosphor"]') as HTMLInputElement).checked).toBe(false);
    // Escape (or any other close) saves the selection too.
    (picker as HTMLDialogElement).close();
    expect(h.app.themePicker.isOpen).toBe(false);
    expect(h.app.prefs.get().uiTheme).toBe('crimson');
    expect(h.doc.documentElement.dataset.uiTheme).toBe('crimson');
  });
});

// A saved lobby name skips the name question that otherwise comes first (game-modes.test.ts).
describe('first entry', () => {
  it('with no look saved and the tutorial unseen, approval opens the picker first, then the invitation once', () => {
    const h = mountHud({ storage: storageWith({ [NAME_KEY]: 'Ada' }) });
    const invite = vi.spyOn(h.app.tutorial, 'open');
    h.app.approved('user_a');
    expect(dialogOpen(h, '.theme-picker')).toBe(true);
    expect(dialogOpen(h, '.practice-welcome')).toBe(false);
    // A second approval while the picker is open does not stack anything.
    h.app.approved('user_a');
    expect(invite).not.toHaveBeenCalled();
    h.click('[data-theme-confirm]');
    expect(dialogOpen(h, '.theme-picker')).toBe(false);
    expect(dialogOpen(h, '.practice-welcome')).toBe(true);
    expect(invite).toHaveBeenCalledTimes(1);
    expect(h.app.prefs.get().uiTheme).toBe('lamplight');
  });

  it('with no look saved and the tutorial seen, the picker opens and nothing follows it', () => {
    const h = mountHud({ storage: storageWith({ [NAME_KEY]: 'Ada', [TUTORIAL_SEEN_KEY]: String(TUTORIAL_VERSION) }) });
    h.app.approved('user_a');
    expect(dialogOpen(h, '.theme-picker')).toBe(true);
    h.click('[data-theme-confirm]');
    expect(dialogOpen(h, '.practice-welcome')).toBe(false);
  });

  it('with a saved look the invitation opens directly', () => {
    const h = mountHud({ storage: storageWith({ [NAME_KEY]: 'Ada', [PREFERENCES_KEY]: JSON.stringify({ uiTheme: 'crimson' }) }) });
    h.app.approved('user_a');
    expect(dialogOpen(h, '.theme-picker')).toBe(false);
    expect(dialogOpen(h, '.practice-welcome')).toBe(true);
  });

  it('with a room to return to, neither opens', () => {
    const h = mountHud({ storage: storageWith({ 'aah.membership': '{}' }) });
    h.app.approved('user_a');
    expect(dialogOpen(h, '.theme-picker')).toBe(false);
    expect(dialogOpen(h, '.practice-welcome')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The role chip (section 6)
// ---------------------------------------------------------------------------

/** A HUD with the coach tours switched off, so a tip never holds the countdown unless a test shows one. */
function quietHud(): HudHarness {
  return mountHud({ storage: storageWith({ [COACH_OFF_KEY]: '1' }) });
}

function enter(h: HudHarness, table: TableSnapshot, seat = 1): void {
  h.receive({ t: 'welcome', playerId: humanAt(table, seat), roomCode: 'QMTR', reconnectToken: 'tok' });
  h.receive(lobbyMessage({ phase: table.phase }));
  h.state(table, humanAt(table, seat), HUD_START_MS);
}

const collapsed = (h: HudHarness): boolean => h.$('#role-card').classList.contains('collapsed');
const discussion = (): TableSnapshot => aiTable('day_discussion', { turn: turnFor(2), upcomingSpeakers: [1] });

describe('role chip', () => {
  it('the chip names the role; the shrink button has its new title', () => {
    const h = quietHud();
    enter(h, discussion(), 1);
    expect(h.$('#role-card .role-chip .role-chip-name').textContent).toBe('Guardian');
    expect(h.$('#role-card .role-details .role-sheet .you-name')).toBeTruthy();
    const shrink = h.$('#role-card button.collapse');
    expect(shrink.title).toBe('Shrink to your role name');
    expect(shrink.getAttribute('aria-label')).toBe('Shrink the role card');
    const hunter = quietHud();
    enter(hunter, aiTable('day_discussion', {}, { eliminated: [{ seat: 3, by: 'blackout' }] }), 3);
    expect(hunter.$('#role-card .role-chip .role-chip-name').textContent).toBe('Hunter · out');
  });

  it('stays open for 15 s, then shrinks', async () => {
    const h = quietHud();
    enter(h, discussion());
    await h.advance(ROLE_CARD_OPEN_MS - 1);
    expect(collapsed(h)).toBe(false);
    await h.advance(1);
    expect(collapsed(h)).toBe(true);
    expect(h.$('#role-card button.collapse').getAttribute('aria-expanded')).toBe('false');
  });

  it('arming twice does not restart the countdown', async () => {
    const h = quietHud();
    const table = discussion();
    enter(h, table);
    await h.advance(10_000);
    h.state({ ...table, dayNumber: table.dayNumber + 1 }, humanAt(table, 1), HUD_START_MS);
    await h.advance(ROLE_CARD_OPEN_MS - 10_000);
    expect(collapsed(h)).toBe(true);
  });

  it('waits while the identity card shows, and dismissing it shrinks the card at once (build/14 section 2.3)', async () => {
    const h = quietHud();
    enter(h, aiTable('intro'));
    expect(h.app.snapshot().pub?.phase).toBe('intro');
    expect(h.$('#identity').hidden).toBe(false);
    await h.advance(ROLE_CARD_OPEN_MS * 3);
    expect(collapsed(h)).toBe(false);
    h.click('#identity-ok');
    expect(collapsed(h)).toBe(true);
    expect(h.$('#role-card button.collapse').getAttribute('aria-expanded')).toBe('false');
    // It counts as the player's choice: an open chip is never shrunk again by the countdown.
    h.click('#role-card .role-chip');
    expect(collapsed(h)).toBe(false);
    await h.advance(ROLE_CARD_OPEN_MS * 3);
    expect(collapsed(h)).toBe(false);
  });


  it('retries every 3 s while the coach shows', async () => {
    const h = quietHud();
    enter(h, discussion());
    const coach = h.$('#coach');
    coach.hidden = false;
    await h.advance(ROLE_CARD_OPEN_MS);
    expect(collapsed(h)).toBe(false);
    await h.advance(3_000);
    expect(collapsed(h)).toBe(false);
    coach.hidden = true;
    await h.advance(2_999);
    expect(collapsed(h)).toBe(false);
    await h.advance(1);
    expect(collapsed(h)).toBe(true);
  });

  it('a player click stops the countdown for good', async () => {
    const early = quietHud();
    enter(early, discussion());
    early.click('#role-card button.collapse');
    expect(collapsed(early)).toBe(true);
    early.click('#role-card .role-chip span');
    expect(collapsed(early)).toBe(false);
    expect(early.$('#role-card button.collapse').getAttribute('aria-expanded')).toBe('true');
    await early.advance(ROLE_CARD_OPEN_MS * 4);
    expect(collapsed(early)).toBe(false);

    const late = quietHud();
    const table = discussion();
    enter(late, table);
    await late.advance(ROLE_CARD_OPEN_MS);
    expect(collapsed(late)).toBe(true);
    late.click('#role-card .role-chip');
    expect(collapsed(late)).toBe(false);
    late.state({ ...table, dayNumber: table.dayNumber + 1 }, humanAt(table, 1), HUD_START_MS);
    await late.advance(ROLE_CARD_OPEN_MS * 4);
    expect(collapsed(late)).toBe(false);
  });

  it('practice starts on the chip with no countdown, and leaving practice opens the whole card again', async () => {
    stubFrames();
    const h = quietHud();
    enter(h, discussion());
    h.click('#role-card .role-chip');
    expect(collapsed(h)).toBe(false);
    h.app.tutorial.open();
    h.click('[data-practice-start]');
    expect(h.app.tutorial.isOpen).toBe(true);
    // As after a real deal (build/12 section 17.4).
    expect(collapsed(h)).toBe(true);
    expect(h.$('#role-card .find-me')).toBeTruthy();
    h.click('#role-card .role-chip');
    expect(collapsed(h)).toBe(false);
    await h.advance(ROLE_CARD_OPEN_MS * 3);
    expect(collapsed(h)).toBe(false);
    h.click('#role-card button.collapse');
    expect(collapsed(h)).toBe(true);
    h.click('[data-practice-close]');
    expect(h.app.tutorial.isOpen).toBe(false);
    // Back at the live table: the whole card, and a fresh countdown.
    expect(collapsed(h)).toBe(false);
    await h.advance(ROLE_CARD_OPEN_MS);
    expect(collapsed(h)).toBe(true);
  });

  it('a new game’s intro reopens the card and the countdown runs again', async () => {
    const h = quietHud();
    const table = discussion();
    enter(h, table);
    h.click('#role-card button.collapse');
    expect(collapsed(h)).toBe(true);
    const next = aiTable('intro');
    h.state(next, humanAt(next, 1), HUD_START_MS);
    expect(collapsed(h)).toBe(false);
    expect(h.$('#identity').hidden).toBe(false);
    h.click('#identity-ok');
    await h.advance(ROLE_CARD_OPEN_MS);
    expect(collapsed(h)).toBe(true);
  });
});
