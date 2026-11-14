// @vitest-environment happy-dom
// 04-client-hud: preferences, settings controls, the server clock, and the menu-music policy
// (build/07 sections 4, 7.3, 11.2, 12; D-06).
import { describe, expect, it } from 'vitest';
import { menuMusicShouldPlay } from '../../src/client/audio.js';
import { ServerClock } from '../../src/client/clock.js';
import { PREFERENCES_KEY, defaultPreferences, parsePreferences } from '../../src/client/preferences.js';
import { MemoryStorage, mountHud } from '../helpers/hud.js';

describe('preferences', () => {
  it('06: Settings links the audio credits, the character model licence, and the texture sources', () => {
    const h = mountHud();
    const dialog = h.$('#settings-credits').closest('dialog, section, div') as HTMLElement;
    const hrefs = [...dialog.querySelectorAll<HTMLAnchorElement>('.setting-credits a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['/voice-credits.txt', '/models/realistic/LICENSE.txt', '/textures/bunker/LICENSE.txt']);
    for (const link of dialog.querySelectorAll<HTMLAnchorElement>('.setting-credits a')) {
      expect(link.target).toBe('_blank');
      expect(link.rel).toContain('noopener');
      expect((link.textContent ?? '').trim().length).toBeGreaterThan(5);
    }
  });

  it('validates each field on read and falls back per field; unparsable JSON gives the defaults', () => {
    expect(parsePreferences('{not json', true)).toEqual(defaultPreferences(true));
    expect(parsePreferences('[1,2]', false)).toEqual(defaultPreferences(false));
    expect(parsePreferences(JSON.stringify({ sound: 'yes', volume: 7, crt: false, autoSend: true }), false)).toEqual({
      ...defaultPreferences(false),
      volume: 1,
      crt: false,
      autoSend: true,
    });
    expect(parsePreferences(JSON.stringify({ volume: Number.NaN }), false).volume).toBe(0.65);
  });

  it('settings apply live to the document and survive a storage that throws', () => {
    const h = mountHud({ storage: new MemoryStorage(true) });
    const motion = h.$('#settings-motion') as HTMLInputElement;
    motion.checked = true;
    motion.dispatchEvent(new Event('change', { bubbles: true }));
    expect(h.doc.documentElement.classList.contains('reduce-motion')).toBe(true);
    const crt = h.$('#settings-crt') as HTMLInputElement;
    expect(crt.checked).toBe(true);
    expect(h.doc.documentElement.classList.contains('crt-on')).toBe(true);
    crt.checked = false;
    crt.dispatchEvent(new Event('change', { bubbles: true }));
    expect(h.doc.documentElement.classList.contains('crt-on')).toBe(false);
    h.click('#menu-reveal');
    expect(h.$('#landing').classList.contains('menu-revealed')).toBe(true);
    expect(h.$('#menu-reveal').textContent).toBe('Dim the room');
    expect(h.app.prefs.get()).toMatchObject({ reducedMotion: true, crt: false, revealMenu: true });
  });

  it('saved preferences are written and read back', () => {
    const storage = new MemoryStorage();
    const h = mountHud({ storage });
    const volume = h.$('#settings-volume') as HTMLInputElement;
    volume.value = '30';
    volume.dispatchEvent(new Event('input', { bubbles: true }));
    expect(h.$('#settings-volume-value').textContent).toBe('30%');
    expect(JSON.parse(storage.getItem(PREFERENCES_KEY) ?? '{}').volume).toBeCloseTo(0.3);
    const again = mountHud({ storage });
    expect((again.$('#settings-volume') as HTMLInputElement).value).toBe('30');
  });

  it('Test sound gives visible feedback on the first click and is disabled while muted', async () => {
    const h = mountHud();
    h.click('#menu-settings');
    h.click('#settings-test');
    expect(h.$('#settings-test-status').textContent).toBe('Loading sound…');
    await Promise.resolve();
    await Promise.resolve();
    expect(h.$('#settings-test-status').textContent).toBe('Sound is unavailable on this device right now.');
    h.click('#menu-sound');
    expect((h.$('#settings-test') as HTMLButtonElement).disabled).toBe(true);
    expect(h.$('#menu-sound').textContent).toBe('Sound off');
  });

  it('closing the settings dialog returns focus to its opener', () => {
    const h = mountHud();
    const opener = h.$('#menu-settings');
    opener.focus();
    opener.click();
    expect((h.$('#settings-dialog') as HTMLDialogElement).open).toBe(true);
    h.click('#settings-done');
    expect((h.$('#settings-dialog') as HTMLDialogElement).open).toBe(false);
    expect(h.doc.activeElement).toBe(opener);
  });
});

describe('server clock', () => {
  it('takes the first sample as is, smooths later ones 0.7/0.3, and rounds seconds up, never below zero', () => {
    let local = 1_000;
    const clock = new ServerClock(() => local);
    clock.sync(11_000);
    expect(clock.now()).toBe(11_000);
    clock.sync(21_000); // sample offset 20_000
    expect(clock.now()).toBe(1_000 + 0.7 * 10_000 + 0.3 * 20_000);
    local = 0;
    clock.reset();
    clock.sync(0);
    expect(clock.secondsUntil(1_001)).toBe(2);
    expect(clock.secondsUntil(-5)).toBe(0);
  });
});

describe('menu music policy (D-06)', () => {
  it('plays only on the landing with sound on, volume above zero, and the tab visible', () => {
    const on = { sound: true, volume: 0.5 };
    expect(menuMusicShouldPlay(on, true, true)).toBe(true);
    expect(menuMusicShouldPlay(on, false, true)).toBe(false);
    expect(menuMusicShouldPlay(on, true, false)).toBe(false);
    expect(menuMusicShouldPlay({ sound: false, volume: 0.5 }, true, true)).toBe(false);
    expect(menuMusicShouldPlay({ sound: true, volume: 0 }, true, true)).toBe(false);
  });
});
