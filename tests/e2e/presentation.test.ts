// 08-release-verification, presentation and accessibility gate in a real browser: keyboard paths,
// focus, narrow and wide screens, pixel ratios 1 and 2, reduced motion, audio controls, and missing
// media. Opt-in: $env:AAH_E2E='1'; npx vitest run tests/e2e/presentation.test.ts
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { screenshot, sleep } from '../helpers/e2e-play.js';
import { E2E_ENABLED, FAST_RULES, Session, table, type OpenedPlayer, type PlayerOptions } from '../helpers/e2e-session.js';

async function startSolo(session: Session, label: string, options: PlayerOptions = {}): Promise<OpenedPlayer> {
  const player = await session.player(label, table(1), options);
  await player.bot.createTable();
  await player.bot.configure({ side: 'humans', humans: 1, ai: 3, numbers: FAST_RULES });
  await sleep(600);
  await player.bot.start();
  await player.bot.waitScreen('game');
  return player;
}

const FOCUS_JS = `(() => { const a = document.activeElement; return a ? (a.id || (a.tagName + ':' + (a.textContent || '').trim().slice(0, 20))) : ''; })()`;

async function tabOrder(player: OpenedPlayer, presses: number): Promise<string[]> {
  const seen: string[] = [];
  for (let i = 0; i < presses; i += 1) {
    await player.page.press('Tab');
    seen.push(await player.page.eval<string>(FOCUS_JS));
  }
  return seen;
}

describe.skipIf(!E2E_ENABLED)('presentation and accessibility in a real browser', () => {
  let session: Session;
  beforeAll(async () => {
    session = await Session.start();
  }, 300_000);
  afterEach(async () => {
    await session.closePlayers();
  });
  afterAll(async () => {
    await session.close();
  }, 120_000);

  it('keyboard: the menu, dialogs, identity card, HUD and message box work without a mouse and focus returns where it came from', async () => {
    const player = await session.player('Kay', table(1));
    const { page, bot } = player;
    // First visit: the lobby name is asked first with focus in its box, and Enter saves it (build/18
    // section 5.2). The look picker follows with focus inside it; Escape keeps the look on screen, and
    // Escape also closes the practice invitation that follows.
    await page.waitFor('document.querySelector("#name-dialog[open]")', { label: 'name question on first visit' });
    expect(await page.eval<string>(FOCUS_JS)).toBe('name-input');
    await page.type('#name-input', 'Kay');
    await page.press('Enter');
    await page.waitFor('!document.querySelector("#name-dialog[open]")', { label: 'name saved by Enter' });
    await page.waitFor('document.querySelector(".theme-picker[open]")', { label: 'look picker on first visit' });
    expect(await page.eval<boolean>('document.querySelector(".theme-picker").contains(document.activeElement)'), 'focus inside the look picker').toBe(true);
    await bot.dismissFirstVisit({ keyboard: true });
    expect(await page.eval<boolean>('!!document.querySelector("dialog[open]")'), 'first-visit dialogs closed by Escape').toBe(false);
    // Landing: Tab walks the five menu options in order, each with a visible focus indicator.
    await page.focus('body');
    const order = await tabOrder(player, 14);
    const menu = ['menu-new', 'menu-join', 'menu-settings', 'landing-help', 'menu-saved'];
    expect(menu.every((id) => order.includes(id)), `tab order ${order.join(' > ')}`).toBe(true);
    expect(menu.map((id) => order.indexOf(id))).toEqual([...menu.map((id) => order.indexOf(id))].sort((a, b) => a - b));
    for (const id of menu) {
      await page.focus(`#${id}`);
      await page.press('Tab', { shift: true });
      await page.focus(`#${id}`);
      const visible = await page.eval<boolean>(`(() => { const s = getComputedStyle(document.getElementById(${JSON.stringify(id)})); return (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none'; })()`);
      expect(visible, `${id} focus indicator`).toBe(true);
    }
    // Enter opens the mode screen with focus on a card; Escape closes it and focus returns to the opener.
    await page.focus('#menu-new');
    await page.press('Enter');
    await page.waitFor('document.querySelector("#mode-dialog[open]")', { label: 'mode screen opened by keyboard' });
    expect(await page.eval<string | undefined>('document.activeElement?.dataset.mode')).toBe('ai');
    await page.press('Escape');
    await page.waitFor('!document.querySelector("dialog[open]")', { label: 'mode screen closed by Escape' });
    expect(await page.eval<string>(FOCUS_JS)).toBe('menu-new');
    // Create a table entirely from the keyboard: Tab to the second card and press Enter.
    await page.press('Enter');
    await page.waitFor('document.querySelector("#mode-dialog[open]")', { label: 'mode screen again' });
    await page.press('Tab');
    expect(await page.eval<string | undefined>('document.activeElement?.dataset.mode')).toBe('humans');
    await page.press('Enter');
    await bot.waitScreen('lobby');
    await page.waitFor(`document.querySelector('select[name=infiltratorSide]').value === 'humans'`, { label: 'table in Humans in Disguise' });
    await bot.configure({ side: 'humans', humans: 1, ai: 3, numbers: FAST_RULES });
    await sleep(600);
    await page.focus('#start');
    await page.press('Enter');
    await bot.waitScreen('game');

    // The identity card holds focus: Tab cycles inside it, Escape dismisses it.
    await page.waitFor('!document.getElementById("identity").hidden', { label: 'identity card' });
    for (let i = 0; i < 8; i += 1) {
      await page.press('Tab');
      expect(await page.eval<boolean>(`document.getElementById('identity').contains(document.activeElement)`), `focus left identity card on Tab ${i + 1}`).toBe(true);
    }
    await page.press('Escape');
    await page.waitFor('document.getElementById("identity").hidden', { label: 'identity closed' });
    // HUD controls are reachable in order and named.
    await page.eval('document.querySelector("#coach .coach-off")?.click()');
    await page.focus('body');
    const hud = await tabOrder(player, 30);
    for (const id of ['game-settings', 'help']) expect(hud.includes(id), `${id} reachable; order ${hud.join(' > ')}`).toBe(true);
    const unnamed = await page.eval<string[]>(`[...document.querySelectorAll('#hud button, #hud input, #hud select, #hud textarea')].filter((e) => !e.closest('[hidden]') && !(e.getAttribute('aria-label') || e.labels?.length || (e.textContent || '').trim() || e.title)).map((e) => e.id || e.className)`);
    expect(unnamed).toEqual([]);
    // Settings dialog from the keyboard and focus back to the gear.
    await page.focus('#game-settings');
    await page.press('Enter');
    await page.waitFor('document.querySelector("#settings-dialog[open]")', { label: 'settings by keyboard' });
    await page.press('Escape');
    await page.waitFor('!document.querySelector("dialog[open]")', { label: 'settings closed' });
    expect(await page.eval<string>(FOCUS_JS)).toBe('game-settings');
    // The message box: type and send on the player's own turn, with Enter.
    await page.waitFor('document.getElementById("compose").classList.contains("open-turn")', { label: 'own turn', timeoutMs: 120_000 });
    await page.focus('#draft');
    await page.eval('document.getElementById("draft").value = ""');
    await page.send('Input.insertText', { text: 'keyboard only answer' });
    await page.press('Enter');
    await page.waitFor('document.getElementById("send").textContent.trim() === "Sent"', { label: 'sent by Enter' });
    expect(page.pageErrors).toEqual([]);
  }, 400_000);

  it('screen sizes: no horizontal overflow and the message box stays usable from phone to desktop', async () => {
    const player = await session.player('Wyn', table(1), { viewport: { width: 360, height: 640, dpr: 2, mobile: true } });
    const { page, bot } = player;
    const sizes = [
      { width: 360, height: 640, dpr: 2, mobile: true },
      { width: 390, height: 844, dpr: 3, mobile: true },
      { width: 768, height: 1024, dpr: 2, mobile: false },
      { width: 1024, height: 768, dpr: 1, mobile: false },
      { width: 1920, height: 1080, dpr: 1, mobile: false },
    ];
    // On a phone the layout viewport grows to fit overflowing content, so the width must equal the device width.
    const overflow = (): Promise<{ scroll: number; inner: number }> => page.eval('({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth })');
    for (const size of sizes) {
      await page.setViewport(size.width, size.height, size.dpr, size.mobile);
      await sleep(300);
      const landing = await overflow();
      expect(landing.inner, `landing viewport at ${size.width}`).toBe(size.width);
      expect(landing.scroll, `landing at ${size.width}`).toBeLessThanOrEqual(landing.inner + 1);
    }
    await page.setViewport(360, 640, 2, true);
    await bot.dismissFirstVisit();
    await page.click('#menu-join');
    await page.waitFor('document.querySelector("#entry-dialog[open]")', { label: 'dialog' });
    const dialog = await page.eval<{ w: number; right: number; inner: number }>('(() => { const r = document.getElementById("entry-dialog").getBoundingClientRect(); return { w: r.width, right: r.right, inner: window.innerWidth }; })()');
    expect(dialog.right).toBeLessThanOrEqual(dialog.inner + 1);
    await screenshot(page, 'phone-entry-dialog');
    await page.click('#entry-close');
    await page.waitFor('!document.querySelector("dialog[open]")', { label: 'dialog closed' });
    // The mode screen is laid out for desktop (build/18); here it is only used from the keyboard.
    await page.click('#menu-new');
    await page.waitFor('document.querySelector("#mode-dialog[open]")', { label: 'mode screen' });
    await page.focus('.mode-card[data-mode="ai"]');
    await page.press('Enter');
    await bot.waitScreen('lobby');
    const lobby = await overflow();
    expect(lobby.inner, 'lobby layout width at 360').toBe(360);
    expect(lobby.scroll, 'lobby at 360').toBeLessThanOrEqual(361);
    await screenshot(page, 'phone-lobby');
    await page.eval('document.querySelector("details.advanced-config").open = true');
    const clipped = await page.eval<string[]>(`[...document.querySelectorAll('#lobby input, #lobby select, #lobby .card, #lobby button')]
      .filter((e) => e.getClientRects().length > 0 && e.getBoundingClientRect().right > window.innerWidth + 1)
      .map((e) => (e.id || e.getAttribute('name') || e.className) + ':' + Math.round(e.getBoundingClientRect().right))`);
    expect(clipped, 'lobby controls cut off by the right edge at 360 px').toEqual([]);
    await bot.configure({ side: 'humans', humans: 1, ai: 3, numbers: FAST_RULES });
    await sleep(600);
    await bot.start();
    await bot.waitScreen('game');
    // The identity card shows only for a few seconds of the Roles phase, so it may already be gone.
    if (await bot.waitIdentity(8_000).then(() => true, () => false)) await screenshot(page, 'phone-identity');
    await bot.act();
    await page.eval('document.querySelector("#coach .coach-off")?.click()');
    for (const size of sizes) {
      await page.setViewport(size.width, size.height, size.dpr, size.mobile);
      await sleep(500);
      const game = await overflow();
      expect(game.inner, `game viewport at ${size.width}`).toBe(size.width);
      expect(game.scroll, `game at ${size.width}`).toBeLessThanOrEqual(game.inner + 1);
      const hud = await page.eval<{ gear: boolean; compose: boolean }>(`(() => {
        const inView = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.left >= -1 && r.right <= window.innerWidth + 1 && r.top >= -1 && r.bottom <= window.innerHeight + 1; };
        return { gear: inView(document.getElementById('game-settings')), compose: inView(document.getElementById('compose')) };
      })()`);
      expect(hud.gear, `settings button in view at ${size.width}`).toBe(true);
      expect(hud.compose, `message box in view at ${size.width}x${size.height}`).toBe(true);
      await screenshot(page, `game-${size.width}x${size.height}`);
    }
    // On the phone, sending still works by touch-sized controls.
    await page.setViewport(360, 640, 2, true);
    await page.waitFor('document.getElementById("compose").classList.contains("open-turn")', { label: 'own turn', timeoutMs: 120_000 });
    await page.type('#draft', 'phone sized answer');
    const sendBox = await page.eval<{ h: number }>('(() => { const r = document.getElementById("send").getBoundingClientRect(); return { h: r.height }; })()');
    expect(sendBox.h).toBeGreaterThanOrEqual(32);
    await page.click('#send');
    await page.waitFor('document.getElementById("send").textContent.trim() === "Sent"', { label: 'sent on phone' });
    expect(page.pageErrors).toEqual([]);
  }, 400_000);

  it('pixel ratio 1 and 2: the same CSS layout, a backing store no larger than the screen, and a readable HUD', async () => {
    const player = await startSolo(session, 'Dot', { viewport: { width: 1280, height: 800, dpr: 1 } });
    const { page, bot } = player;
    await bot.act();
    await page.eval('document.querySelector("#coach .coach-off")?.click()');
    const metrics: Record<number, { cw: number; ch: number; w: number; h: number; dpr: number; crt: boolean }> = {};
    for (const dpr of [1, 2]) {
      await page.setViewport(1280, 800, dpr);
      await sleep(1_500);
      metrics[dpr] = await page.eval(`(() => { const c = document.querySelector('#scene canvas'); const crt = getComputedStyle(document.getElementById('crt-overlay')); return { cw: c.clientWidth, ch: c.clientHeight, w: c.width, h: c.height, dpr: window.devicePixelRatio, crt: crt.display !== 'none' }; })()`);
      await screenshot(page, `dpr${dpr}-game`);
    }
    expect(metrics[1]?.dpr).toBe(1);
    expect(metrics[2]?.dpr).toBe(2);
    expect(metrics[1]?.cw).toBe(metrics[2]?.cw);
    expect(metrics[1]?.ch).toBe(metrics[2]?.ch);
    // The drawing buffer follows the screen's pixel density but never more than that.
    for (const dpr of [1, 2]) {
      const m = metrics[dpr];
      expect(m !== undefined && m.w <= m.cw * dpr + 1 && m.h <= m.ch * dpr + 1, `canvas ${JSON.stringify(m)} at dpr ${dpr}`).toBe(true);
      expect(m?.crt, 'CRT overlay on').toBe(true);
    }
    // HUD text is DOM text at the same CSS size at both ratios.
    const fonts = await page.eval<string[]>(`['phase', 'turn-text'].map((id) => getComputedStyle(document.getElementById(id)).fontSize)`);
    expect(fonts.every((size) => parseFloat(size) >= 12)).toBe(true);
    expect(page.pageErrors).toEqual([]);
  }, 300_000);

  it('reduced motion and audio: the OS preference is honoured, controls respond, and no audio starts before a gesture', async () => {
    const counter = `(() => { window.__ac = { created: 0 }; const Orig = window.AudioContext; if (Orig) window.AudioContext = new Proxy(Orig, { construct(t, a) { window.__ac.created += 1; return Reflect.construct(t, a); } }); })();`;
    const { page, bot } = await session.player('Rae', table(1), { reducedMotion: true, noOpen: true });
    await page.addInitScript(counter);
    await bot.open(`${session.stack.publicUrl}/`);
    await sleep(1_500);
    expect(await page.eval<number>('window.__ac.created'), 'audio context before any gesture').toBe(0);
    await bot.dismissFirstVisit();
    await page.click('#menu-settings');
    await page.waitFor('document.querySelector("#settings-dialog[open]")', { label: 'settings' });
    expect(await page.eval<boolean>('document.getElementById("settings-motion").checked'), 'reduce motion follows the OS').toBe(true);
    expect(await page.eval<boolean>('document.documentElement.classList.contains("reduce-motion")')).toBe(true);
    // Sound is a switch the player controls: turn it on, set the volume, and test it.
    if (!(await page.eval<boolean>('document.getElementById("settings-sound").checked'))) await page.click('#settings-sound');
    expect(await page.eval<boolean>('document.getElementById("settings-sound").checked')).toBe(true);
    await page.eval('(() => { const s = document.getElementById("settings-volume"); s.value = "30"; s.dispatchEvent(new Event("input", { bubbles: true })); })()');
    expect(await page.eval<string>('document.getElementById("settings-volume-value").textContent')).toBe('30%');
    expect(await page.eval<string>('JSON.stringify({ sound: document.getElementById("settings-sound").checked, disabled: document.getElementById("settings-test").disabled, volume: document.getElementById("settings-volume").value })'), 'state before Test sound').toBe('{"sound":true,"disabled":false,"volume":"30"}');
    await page.click('#settings-test');
    await page.waitFor('!document.getElementById("settings-test").hasAttribute("aria-busy")', { label: 'test sound finished', timeoutMs: 20_000 });
    const status = await page.eval<string>('document.getElementById("settings-test-status").textContent');
    expect(status, 'test sound result: a played test leaves no message').toBe('');
    expect(await page.eval<number>('window.__ac.created'), 'one audio context after the gesture').toBe(1);
    // Mute: the switch turns off, the test button is disabled, and the menu says so.
    await page.click('#settings-sound');
    expect(await page.eval<boolean>('document.getElementById("settings-sound").checked')).toBe(false);
    expect(await page.eval<boolean>('document.getElementById("settings-test").disabled')).toBe(true);
    expect(await page.eval<string>('document.getElementById("menu-sound").textContent')).toBe('Sound off');
    // Zero volume also disables the test.
    await page.click('#settings-sound');
    await page.eval('(() => { const s = document.getElementById("settings-volume"); s.value = "0"; s.dispatchEvent(new Event("input", { bubbles: true })); })()');
    expect(await page.eval<boolean>('document.getElementById("settings-test").disabled')).toBe(true);
    // Turning reduce motion off is possible without changing the OS setting.
    await page.click('#settings-motion');
    expect(await page.eval<boolean>('document.getElementById("settings-motion").checked')).toBe(false);
    expect(await page.eval<boolean>('document.documentElement.classList.contains("reduce-motion")')).toBe(false);
    await page.press('Escape');
    expect(await page.eval<boolean>('window.matchMedia("(prefers-reduced-motion: reduce)").matches')).toBe(true);
    expect(page.pageErrors).toEqual([]);
  }, 120_000);

  it('missing media: with every model, texture and sound refused, the game still plays through the first day', async () => {
    let refused = 0;
    const refuse = (request: { url: string }): { status: number; body: string } | undefined => {
      if (!/\/(models|textures)\//.test(request.url) && !/\.(mp3|wav|glb)(\?|$)/.test(request.url)) return undefined;
      refused += 1;
      return { status: 404, body: 'gone' };
    };
    const player = await startSolo(session, 'Moe', {
      routes: [{ pattern: `${session.stack.publicUrl}/*`, handler: refuse }],
    });
    const { page, bot } = player;
    const started = Date.now();
    while (Date.now() - started < 240_000) {
      await bot.act().catch(() => null);
      if ([...bot.phases].some((phase) => phase.includes('accusations')) && bot.log.some((line) => /send message/.test(line))) break;
      await sleep(150);
    }
    expect(bot.log.some((line) => /send message/.test(line)), bot.log.join(' / ')).toBe(true);
    expect([...bot.phases].some((phase) => phase.includes('accusations'))).toBe(true);
    expect(await page.eval<number>('document.getElementById("scene").children.length')).toBeGreaterThan(0);
    expect(page.pageErrors).toEqual([]);
    // Positive control: the refusals really happened.
    expect(refused, 'media requests that were refused').toBeGreaterThan(0);
    await screenshot(page, 'missing-media-game');
  }, 400_000);
});
