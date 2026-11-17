// build/16 section 12, browser check: a short game against the scripted agents is saved in the browser, listed
// under Saved games, downloaded, replayed as an onlooker (no role before the reveal, seek, H, Watch again), and
// opened again from the file in a fresh browser profile. Screenshots go to the OS temp folder. Opt-in:
//   $env:AAH_E2E='1'; npx vitest run tests/e2e/saved-games.test.ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Page } from '../helpers/browser.js';
import { playAll, screenshot, sleep } from '../helpers/e2e-play.js';
import { E2E_ENABLED, FAST_RULES, Session, table } from '../helpers/e2e-session.js';

const ROLE_WORDS = /\b(Mastermind|Guardian|Examiner|Hunters?|Infiltrators?)\b/;

/** Replaces the download link's click so the file's name and text can be read back. */
const CAPTURE_DOWNLOADS = `(() => {
  window.__downloads = [];
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.download) return click.call(this);
    const name = this.download;
    fetch(this.href).then((r) => r.text()).then((text) => window.__downloads.push({ name, text }));
  };
})()`;

/** Visible text on the game screen outside the Narrator's banner, which speaks of teams, never of a seat. */
const SCREEN_TEXT = `(() => {
  const game = document.getElementById('game');
  const banner = document.getElementById('narration');
  const text = game.innerText;
  return banner && !banner.hidden ? text.replace(banner.innerText, '') : text;
})()`;

const shown = (selector: string): string =>
  `(() => { const el = document.querySelector(${JSON.stringify(selector)}); return !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'; })()`;

/** Releases the seek slider at a fraction of its track, as a viewer would. */
async function seekTo(page: Page, fraction: number): Promise<void> {
  await page.eval(`(() => { const s = document.getElementById('replay-seek'); s.value = String(Math.round(${fraction} * 1000)); s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
}

/** Puts a file into the dialog's picker through DevTools, like choosing it in the file chooser. */
async function pickFile(page: Page, file: string): Promise<void> {
  const { root } = await page.send<{ root: { nodeId: number } }>('DOM.getDocument', { depth: 0 });
  const { nodeId } = await page.send<{ nodeId: number }>('DOM.querySelector', { nodeId: root.nodeId, selector: '#saved-file' });
  await page.send('DOM.setFileInputFiles', { nodeId, files: [file] });
}

interface FileEvent {
  at: number;
  msg: { t: string; pub?: { phase: string; players: { revealedRole: string | null }[] } };
}

describe.skipIf(!E2E_ENABLED)('saved games and replays in the browser', () => {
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

  it('saves a game across a reload, lists it, downloads it, replays it anonymously, and opens the file in a fresh profile', async () => {
    const shots: string[] = [];
    const pat = await session.player('Pat', table(1));
    const { page, bot } = pat;
    await bot.createTable();
    await bot.configure({
      side: 'humans',
      humans: 1,
      ai: 3,
      numbers: FAST_RULES,
      checks: { challenges: false, enableGuardian: false, enableExaminer: false },
    });
    await sleep(600);
    await bot.start();
    await bot.waitScreen('game');

    // 1. Play to the end. Once Day 1 starts, reload: the recording must carry on.
    let reloaded = false;
    await playAll(() => [bot], 480_000, async () => {
      if (reloaded) return;
      const phase = (await bot.snap()).phase;
      if (!/^Day 1/.test(phase)) return;
      reloaded = true;
      await page.reload();
      await page.waitFor('document.querySelector("#game:not([hidden])")', { label: 'back in game after reload', timeoutMs: 30_000 });
    });
    expect(reloaded).toBe(true);
    const notices = page.serverMessages().flatMap((m) => (m.t === 'notice' ? [String(m.text)] : []));
    expect(notices.length, 'the socket carried private notices').toBeGreaterThan(0);

    // 2. Back to the menu: five options, and the game is listed.
    await page.click('#gameover-main-menu');
    await bot.waitScreen('landing');
    await page.eval('document.getElementById("menu-reveal").click()');
    expect(await page.eval<string[]>('[...document.querySelectorAll(".room-option")].map((b) => b.id)')).toEqual([
      'menu-new',
      'menu-join',
      'menu-settings',
      'landing-help',
      'menu-saved',
    ]);
    await sleep(500);
    shots.push(await screenshot(page, 'saved-1-menu'));
    await page.click('#menu-saved');
    await page.waitFor('document.querySelector("#saved-dialog[open] .saved-row")', { label: 'saved game row', timeoutMs: 15_000 });
    const rows = await page.eval<string[]>('[...document.querySelectorAll(".saved-row")].map((r) => r.innerText)');
    expect(rows, 'one game, reload included').toHaveLength(1);
    expect(rows[0]).toMatch(/\w{3}, \w{3} \d{1,2}, \d{1,2}:\d{2}\s?[AP]M/);
    expect(rows[0]).toMatch(/4 players · Humans in disguise · \d+ days? · \d+:\d{2}/);
    expect(rows[0]).toMatch(/The (machines|humans) won/);
    shots.push(await screenshot(page, 'saved-2-dialog'));

    // 3. Download, and audit the file.
    await page.eval(CAPTURE_DOWNLOADS);
    await page.click('.saved-row button[data-saved="download"]');
    await page.waitFor('window.__downloads.length === 1', { label: 'download captured' });
    const download = await page.eval<{ name: string; text: string }>('window.__downloads[0]');
    expect(download.name).toMatch(/^ai-against-humanity-\d{4}-\d{2}-\d{2}-\d{4}-[A-Z]{4}\.json$/);
    for (const secret of ['yourSeat', 'blackoutPartners', 'isMastermind', '"priv"', '"notice"', '"welcome"', '"lobby"']) {
      expect(download.text, `file holds ${secret}`).not.toContain(secret);
    }
    for (const text of notices) expect(download.text, `file holds the notice "${text}"`).not.toContain(text);
    expect(download.text, 'file holds the lobby name').not.toMatch(/\bPat\b/);
    const saved = JSON.parse(download.text) as { format: string; version: number; finished: boolean; events: FileEvent[] };
    expect(saved).toMatchObject({ format: 'aah-replay', version: 1, finished: true });
    const statePhases = saved.events.flatMap((e) => (e.msg.t === 'state' ? [e.msg.pub?.phase ?? ''] : []));
    expect(statePhases[0]).toBe('intro');
    expect(statePhases.at(-1)).toBe('game_over');
    const overIndex = saved.events.findIndex((e) => e.msg.t === 'state' && e.msg.pub?.phase === 'game_over');
    const early = saved.events.slice(0, overIndex).filter((e) => e.msg.t === 'state');
    expect(early.every((e) => e.msg.pub?.players.every((p) => p.revealedRole === null)), 'a role before the reveal').toBe(true);
    const file = path.join(os.tmpdir(), 'aah-release-shots', download.name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, download.text);

    // 4. Replay: nobody's role until the reveal.
    await page.click('.saved-row button[data-saved="replay"]');
    await page.waitFor('document.querySelector("#game.replay-mode:not([hidden])")', { label: 'replay started' });
    await page.waitFor('document.getElementById("phase").textContent.length > 0', { label: 'replay phase' });
    expect(await page.eval<string>('document.querySelector("#role-card .role-chip").textContent')).toContain('Replay');
    for (const hidden of ['#action', '#compose', '#copy-game-code', '#help', '#turn-vignette']) {
      expect(await page.eval<boolean>(shown(hidden)), `${hidden} hidden in a replay`).toBe(false);
    }
    expect(await page.eval<boolean>('document.getElementById("autocam").checked')).toBe(true);
    const sample = async (label: string): Promise<void> => {
      const text = await page.eval<string>(SCREEN_TEXT);
      expect(text, `${label}: role word on screen`).not.toMatch(ROLE_WORDS);
      expect(await page.eval<boolean>('!!document.querySelector("#role-card .public-reveals")'), `${label}: revealed roles`).toBe(false);
    };
    for (let i = 0; i < 6; i += 1) {
      await sample(`playing ${i}`);
      await sleep(700);
    }
    await page.press('ArrowRight');
    await sample('after →');
    await seekTo(page, 0.6);
    await sleep(1_500);
    await sample('at 60 %');
    expect(await page.eval<string>('document.getElementById("replay-time").textContent')).toMatch(/^\d+:\d{2} \/ \d+:\d{2}$/);
    await page.eval('document.activeElement && document.activeElement.blur()');
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 640, y: 760 });
    await sleep(300);
    shots.push(await screenshot(page, 'saved-3-bar'));

    // H: the clean view keeps the table and hides every control.
    await page.press('h');
    await page.waitFor('document.getElementById("game").classList.contains("replay-clean")', { label: 'clean view' });
    for (const gone of ['#replay-bar', '#role-card', '#game-settings', '#main-menu-game', '#autocam']) {
      expect(await page.eval<boolean>(shown(gone)), `${gone} in the clean view`).toBe(false);
    }
    for (const kept of ['.hud-mark', '#phase', '#scene']) expect(await page.eval<boolean>(shown(kept)), `${kept} in the clean view`).toBe(true);
    shots.push(await screenshot(page, 'saved-4-clean'));
    await page.press('h');
    await page.waitFor('!document.getElementById("game").classList.contains("replay-clean")', { label: 'controls back' });

    // The end: the reveal, then Watch again.
    await seekTo(page, 1);
    await page.waitFor('!document.getElementById("gameover").hidden', { label: 'reveal card' });
    expect(await page.eval<boolean>('!!document.getElementById("watch-again") && !document.getElementById("again")')).toBe(true);
    expect(await page.eval<string>('document.getElementById("gameover").innerText')).toMatch(ROLE_WORDS);
    expect(await page.eval<string>('document.getElementById("replay-play").getAttribute("aria-label")')).toBe('Watch again');
    await sleep(800);
    shots.push(await screenshot(page, 'saved-5-reveal'));
    await page.click('#watch-again');
    await page.waitFor('document.getElementById("gameover").hidden', { label: 'reveal closed by Watch again' });
    expect(await page.eval<string>('document.getElementById("replay-time").textContent')).toMatch(/^0:0\d \//);
    expect(await page.eval<string>('document.getElementById("replay-play").getAttribute("aria-label")')).toBe('Pause');
    await page.eval('document.activeElement && document.activeElement.blur()');
    await page.press(' ');
    expect(await page.eval<string>('document.getElementById("replay-play").getAttribute("aria-label")')).toBe('Play');
    expect(page.pageErrors).toEqual([]);

    // 5. A fresh browser profile opens the downloaded file; a file that is not a saved game shows the error.
    const fresh = await session.player('Fay', table(1));
    await fresh.bot.dismissFirstVisit();
    expect(await fresh.page.eval<string>('document.querySelector("#menu-saved small").textContent')).toBe('Watch it all again');
    await fresh.page.eval('document.getElementById("menu-saved").click()');
    await fresh.page.waitFor('document.querySelector("#saved-dialog[open]")', { label: 'fresh dialog' });
    expect(await fresh.page.eval<string>('document.getElementById("saved-empty").textContent')).toBe('No saved games yet. Play one and it appears here.');
    const junk = path.join(os.tmpdir(), 'aah-release-shots', 'not-a-saved-game.json');
    fs.writeFileSync(junk, '{"a":1}');
    await pickFile(fresh.page, junk);
    await fresh.page.waitFor('!document.getElementById("saved-error").hidden', { label: 'file error' });
    expect(await fresh.page.eval<string>('document.getElementById("saved-error").textContent')).toBe('This file is not a saved game.');
    await pickFile(fresh.page, file);
    await fresh.page.waitFor('document.querySelector("#game.replay-mode:not([hidden])")', { label: 'file replay started' });
    await fresh.page.waitFor('document.getElementById("phase").textContent.length > 0', { label: 'file replay phase' });
    expect(await fresh.page.eval<string>('document.querySelector("#role-card .role-chip").textContent')).toContain('Replay');
    expect(fresh.page.pageErrors).toEqual([]);

    console.log(`saved-games screenshots:\n${shots.join('\n')}\nfile: ${file}`);
  }, 900_000);
});
