// Test-only browser player. It plays a table through the page's real controls (menu buttons, lobby
// form, message box, accuse/vote/blackout buttons) and reads only what a player sees in the DOM. It
// stands in for a person at the keyboard, so it never reads or writes game state any other way.

import os from 'node:os';
import path from 'node:path';
import type { Page } from './browser.js';

/** Codenames of the human seats, filled as each bot reads its own role card. */
export interface TableKnowledge {
  humanCodenames: Set<string>;
  expectedHumans: number;
}

export interface Snap {
  screen: 'landing' | 'lobby' | 'game' | null;
  dialogOpen: boolean;
  gate: boolean;
  phase: string;
  code: string;
  lobbyCode: string;
  startDisabled: boolean;
  hint: string;
  players: string[];
  identity: boolean;
  gameover: boolean;
  gameoverText: string;
  composeShown: boolean;
  openTurn: boolean;
  sendDisabled: boolean;
  sendLabel: string;
  draft: string;
  banner: string;
  narration: string;
  action: string;
  btns: { t: string; d: Record<string, string>; dis: boolean; p: string | null }[];
  /** React at the table (build/15): the visible buttons on the characters (thumbs, ✋ Challenge, Give the floor). */
  tableBtns: { t: string; d: Record<string, string>; dis: boolean; p: string | null }[];
  role: string;
  codename: string;
  toasts: string[];
  overlayOpen: string;
  question: string;
  coach: boolean;
}

const SNAP_JS = `(() => {
  const $ = (s) => document.querySelector(s);
  const shown = (el) => !!el && !el.hidden && !el.closest('[hidden]');
  const screens = ['landing', 'lobby', 'game'].filter((id) => shown(document.getElementById(id)));
  const overlays = document.querySelector('#tutorial[data-mode="practice"]') ? ['tutorial'] : [];
  if (document.querySelector('dialog[open]')) overlays.push(document.querySelector('dialog[open]').id);
  const gameover = shown($('#gameover'));
  return {
    screen: screens[0] || null,
    dialogOpen: !!document.querySelector('dialog[open]'),
    gate: shown($('#access-gate')),
    phase: ($('#phase') || {}).textContent || '',
    code: ($('#room') || {}).textContent || '',
    lobbyCode: ($('#lobby-code') || {}).textContent || '',
    startDisabled: !!($('#start') || {}).disabled,
    hint: ($('#lobby-hint') || {}).textContent || '',
    players: [...document.querySelectorAll('#lobby-players li')].map((li) => li.textContent),
    identity: shown($('#identity')),
    gameover,
    gameoverText: gameover ? $('#gameover').innerText : '',
    composeShown: shown($('#compose')),
    openTurn: $('#compose') ? $('#compose').classList.contains('open-turn') : false,
    sendDisabled: !!($('#send') || {}).disabled,
    sendLabel: (($('#send') || {}).textContent || '').trim(),
    draft: ($('#draft') || {}).value || '',
    banner: shown($('#turn-banner')) ? $('#turn-text').textContent : '',
    narration: shown($('#narration')) ? $('#narration').textContent : '',
    action: ($('#action') || {}).innerText || '',
    btns: [...document.querySelectorAll('#action button')].map((b) => ({ t: b.textContent.trim(), d: { ...b.dataset }, dis: b.disabled, p: b.getAttribute('aria-pressed') })),
    tableBtns: [...document.querySelectorAll('#scene .bubble-actions button, #scene .grant-pop button')]
      .filter((b) => !b.hidden && !b.closest('[hidden]') && b.getClientRects().length > 0)
      .map((b) => ({ t: b.textContent.trim(), d: { ...b.dataset }, dis: b.disabled, p: b.getAttribute('aria-pressed') })),
    role: ($('#role-card') || {}).innerText || '',
    codename: (document.querySelector('#role-card .you-name') || {}).textContent || '',
    toasts: [...document.querySelectorAll('#toasts .toast')].map((t) => t.textContent),
    overlayOpen: overlays.join(','),
    // The ice breaker question from whichever copy is visible: the compose box, the card in the middle, or the panel (build/15).
    question: ($('#compose-question') && !$('#compose-question').hidden) ? $('#compose-question').textContent
      : $('.icebreaker-stage .icebreaker-question') ? $('.icebreaker-stage .icebreaker-question').textContent
      : $('#action .icebreaker-question') ? $('#action .icebreaker-question').textContent : '',
    coach: shown($('#coach')),
  };
})()`;

const LINES = [
  'I keep thinking about who answered the quickest',
  'Something about that last answer felt rehearsed to me',
  'I would like to hear more from the quiet seats',
  'My gut says we should compare what everyone said earlier',
  'That sounded natural but a little too neat',
  'Let us not rush and look at who changed their story',
  'I agree with the point about timing',
  'Nobody has explained why they stayed so calm',
];

/** How long the bot waits, after confirming the look picker, for the practice invitation to open. */
const INVITATION_WAIT_MS = 3_000;

export interface BotOptions {
  /** Raise a challenge hand once when allowed. */
  challenge?: boolean;
  /** Answer the status vote with a raised hand. */
  statusUp?: boolean;
  /** Never accuse or vote out the AI, to keep the game going (used by long-table checks). */
  passive?: boolean;
  /** Send a thumbs reaction once per phase. */
  react?: boolean;
}

export class PlayerBot {
  readonly log: string[] = [];
  readonly phases = new Set<string>();
  readonly narrations: string[] = [];
  private lines = 0;
  private lastAction = '';
  private challengedKey = '';
  private reactedPhase = '';
  private sentKey = '';
  private readonly done = new Set<string>();
  gameOver: string | null = null;

  constructor(
    readonly page: Page,
    readonly name: string,
    private readonly table: TableKnowledge,
    private readonly options: BotOptions = {},
  ) {}

  snap(): Promise<Snap> {
    return this.page.eval<Snap>(SNAP_JS);
  }

  async waitScreen(screen: 'landing' | 'lobby' | 'game', timeoutMs = 30_000): Promise<void> {
    try {
      await this.page.waitFor(`(${SNAP_JS}).screen === ${JSON.stringify(screen)}`, { label: `${this.name} on ${screen}`, timeoutMs });
    } catch (error) {
      const s = await this.snap().catch(() => null);
      const file = path.join(os.tmpdir(), 'aah-release-shots', `fail-${this.name}.png`);
      await this.page.screenshot(file).catch(() => undefined);
      throw new Error(`${error instanceof Error ? error.message : String(error)}; screen=${String(s?.screen)} hint="${s?.hint ?? ''}" dialog=${String(s?.dialogOpen)} shot=${file}`);
    }
  }

  async open(url: string): Promise<void> {
    await this.page.goto(url);
    await this.page.waitFor('document.getElementById("access-gate") && document.getElementById("access-gate").hidden && !document.getElementById("app").hidden && !document.getElementById("app").inert', { label: `${this.name} approved`, timeoutMs: 30_000 });
    await this.page.waitFor('document.querySelector("#landing:not([hidden])") || document.querySelector("#lobby:not([hidden])") || document.querySelector("#game:not([hidden])")', { label: `${this.name} first screen`, timeoutMs: 30_000 });
  }

  /** Closes a dialog left open by an earlier attempt, as a person would with its close button. */
  private async closeDialog(): Promise<void> {
    await this.dismissFirstVisit();
    if ((await this.snap()).dialogOpen) {
      const modes = await this.page.eval<boolean>('!!document.querySelector("#mode-dialog[open]")');
      await this.page.click(modes ? '#mode-close' : '#entry-close');
      await this.page.waitFor('!document.querySelector("dialog[open]")', { label: 'dialog closed' });
    }
  }

  /**
   * A first visit asks for a lobby name (build/18 section 5.2), then an interface look, then offers the
   * guided practice (build/13 section 4.2). The bot types its name and presses Enter, keeps the selected
   * look and skips the practice like a returning player. With `keyboard` it does the last two with
   * Escape, which keeps the look on screen and closes the invitation.
   */
  async dismissFirstVisit(options: { keyboard?: boolean } = {}): Promise<void> {
    const welcome = '!!document.querySelector(".practice-welcome[open]")';
    const picker = '!!document.querySelector(".theme-picker[open]")';
    if (await this.page.eval<boolean>('!!document.querySelector("#name-dialog[open]")')) {
      await this.answerName();
      // The look picker opens from the name dialog's close event; give it time to appear.
      await this.appears(`${picker} || ${welcome}`, INVITATION_WAIT_MS);
    }
    let offered: boolean;
    if (await this.page.eval<boolean>(picker)) {
      if (options.keyboard === true) await this.page.press('Escape');
      else await this.page.click('[data-theme-confirm]');
      await this.page.waitFor('!document.querySelector(".theme-picker[open]")', { label: 'look picker closed' });
      // The picker loses [open] at once, but the invitation opens from its close event in a later
      // task. Give it time to appear, or the next click lands on the invitation's backdrop.
      offered = await this.appears(welcome, INVITATION_WAIT_MS);
    } else {
      offered = await this.page.eval<boolean>(welcome);
    }
    if (!offered) return;
    if (options.keyboard === true) await this.page.press('Escape');
    else await this.page.click('[data-practice-decline]');
    await this.page.waitFor('!document.querySelector(".practice-welcome[open]")', { label: 'practice welcome closed' });
  }

  /** True as soon as `expression` holds, false once `timeoutMs` passes without it. Never throws on timeout. */
  private async appears(expression: string, timeoutMs: number): Promise<boolean> {
    const started = Date.now();
    for (;;) {
      if ((await this.page.eval<boolean>(`Boolean(${expression})`)) === true) return true;
      if (Date.now() - started > timeoutMs) return false;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  /** Types the bot's name into the open "What should we call you?" dialog and presses Enter. */
  private async answerName(): Promise<void> {
    await this.page.type('#name-input', this.name);
    await this.page.press('Enter');
    await this.page.waitFor('!document.querySelector("#name-dialog[open]")', { label: 'name dialog closed' });
  }

  /** New game: clicks the card of the wanted mode (build/18 section 3). The table opens in that mode. */
  async createTable(mode: 'ai' | 'humans' = 'ai'): Promise<string> {
    await this.closeDialog();
    await this.page.click('#menu-new');
    await this.page.waitFor('document.querySelector("#mode-dialog[open]")', { label: 'mode screen' });
    await this.page.click(`.mode-card[data-mode="${mode}"]`);
    if (await this.appears('document.querySelector("#name-dialog[open]")', 500)) await this.answerName();
    await this.waitScreen('lobby');
    await this.page.waitFor('document.getElementById("lobby-code").textContent.length === 4', { label: 'lobby code' });
    await this.page.waitFor(`document.querySelector('select[name=infiltratorSide]').value === ${JSON.stringify(mode)}`, { label: `${mode} mode` });
    return (await this.snap()).lobbyCode;
  }

  /** Join a game: the code only; the name was asked on the first visit. */
  async joinTable(code: string): Promise<void> {
    await this.closeDialog();
    await this.page.click('#menu-join');
    await this.page.waitFor('document.querySelector("#entry-dialog[open]")', { label: 'entry dialog' });
    await this.page.type('#code', code);
    await this.page.click('#join');
    if (await this.appears('document.querySelector("#name-dialog[open]")', 500)) await this.answerName();
    await this.waitScreen('lobby');
  }

  /** Sets lobby fields the way a person does: selects by value, numbers by typing, checkboxes by click. */
  async configure(settings: { side?: 'ai' | 'humans'; humans?: number; ai?: number; numbers?: Record<string, number>; checks?: Record<string, boolean> }): Promise<void> {
    const page = this.page;
    if (settings.side !== undefined) {
      await page.eval(`(() => { const s = document.querySelector('select[name=infiltratorSide]'); s.value = ${JSON.stringify(settings.side)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    }
    if (settings.humans !== undefined) {
      await page.eval(`(() => { const s = document.querySelector('select[name=humanCount]'); s.value = ${JSON.stringify(String(settings.humans))}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    }
    const numbers = { ...(settings.ai === undefined ? {} : { aiCount: settings.ai }), ...(settings.numbers ?? {}) };
    for (const [name, value] of Object.entries(numbers)) {
      await page.eval(`document.querySelector('details.advanced-config').open = true`);
      await page.type(`input[name=${name}]`, String(value));
      await page.eval(`document.querySelector('input[name=${name}]').dispatchEvent(new Event('change', { bubbles: true }))`);
    }
    for (const [name, want] of Object.entries(settings.checks ?? {})) {
      await page.eval(`document.querySelector('details.advanced-config').open = true`);
      const checked = await page.eval<boolean>(`document.querySelector('input[name=${name}]').checked`);
      if (checked !== want) await page.click(`input[name=${name}]`);
    }
  }

  /** Waits for the identity card with a diagnostic (snapshot and screenshot) when it never shows. */
  async waitIdentity(timeoutMs = 60_000): Promise<void> {
    try {
      await this.page.waitFor('document.getElementById("identity") && !document.getElementById("identity").hidden', { label: `${this.name} identity card`, timeoutMs });
    } catch (error) {
      const s = await this.snap().catch(() => null);
      const file = path.join(os.tmpdir(), 'aah-release-shots', `fail-identity-${this.name}.png`);
      await this.page.screenshot(file).catch(() => undefined);
      const visibility = await this.page.eval<string>('document.visibilityState').catch(() => '?');
      const idLog = await this.page.eval<string>('JSON.stringify(window.__idLog)').catch(() => '?');
      throw new Error(`${error instanceof Error ? error.message : String(error)}; screen=${String(s?.screen)} phase=${s?.phase ?? ''} visibility=${visibility} identityLog=${idLog} shot=${file}`);
    }
  }

  async start(): Promise<void> {
    await this.page.waitFor('!document.getElementById("start").disabled', { label: `${this.name} start enabled`, timeoutMs: 20_000 });
    await this.page.click('#start');
  }

  private note(text: string): void {
    this.log.push(text);
  }

  private isAi(name: string): boolean {
    return this.table.humanCodenames.size >= this.table.expectedHumans && !this.table.humanCodenames.has(name);
  }

  /** One decision. Returns a short label for what it did, or null when it waited. */
  async act(): Promise<string | null> {
    const s = await this.snap();
    if (s.screen !== 'game') return null;
    if (s.phase !== '') this.phases.add(s.phase);
    if (s.narration !== '' && this.narrations.at(-1) !== s.narration) this.narrations.push(s.narration);
    if (s.codename !== '') this.table.humanCodenames.add(s.codename);
    if (s.gameover) {
      this.gameOver = s.gameoverText;
      return 'gameover';
    }
    const page = this.page;
    const click = async (selector: string, label: string): Promise<string> => {
      await page.click(selector);
      this.note(`${s.phase}: ${label}`);
      return label;
    };
    const once = async (key: string, selector: string, label: string): Promise<string | null> => {
      const full = `${s.phase}|${key}`;
      if (this.done.has(full)) return null;
      this.done.add(full);
      return click(selector, label);
    };
    if (s.identity) {
      this.done.clear();
      return click('#identity-ok', 'dismiss identity');
    }
    if (s.overlayOpen !== '') return null;
    if (s.coach) {
      const dismissed = await page.eval<boolean>(`(() => { const b = document.querySelector('#coach .coach-off'); if (!b) return false; b.click(); return true; })()`);
      if (dismissed) this.note(`${s.phase}: turned guide hints off`);
    }

    // The message box: only on this player's own open turn.
    if (s.composeShown && s.openTurn) {
      const key = `${s.phase}|${s.banner}`;
      if (s.sendLabel === 'Send' && s.sendDisabled && s.draft.trim() === '') {
        const text = LINES[this.lines++ % LINES.length] ?? LINES[0] ?? '';
        await page.type('#draft', text);
        this.note(`${s.phase}: typed message`);
        this.sentKey = key;
        return 'type';
      }
      if (s.sendLabel === 'Send' && !s.sendDisabled) return click('#send', 'send message');
    }

    const buttons = s.btns.filter((b) => !b.dis);
    const find = (predicate: (b: Snap['btns'][number]) => boolean): Snap['btns'][number] | undefined => buttons.find(predicate);
    // With React at the table on (the default), thumbs and challenge controls sit on the characters instead.
    const atTable = s.tableBtns.filter((b) => !b.dis);
    const findAnywhere = (predicate: (b: Snap['btns'][number]) => boolean): Snap['btns'][number] | undefined =>
      find(predicate) ?? atTable.find(predicate);

    // Challenge: raise one hand per turn, or grant the floor. In table mode keeping the floor means doing nothing.
    const grant = findAnywhere((b) => b.d.grant !== undefined && b.p !== 'true');
    if (grant !== undefined && !this.options.passive) {
      const key = `${s.phase}|grant|${s.action.slice(0, 40)}`;
      if (key !== this.lastAction) {
        this.lastAction = key;
        const seat = grant.d.grant;
        return click(`#action button[data-grant="${seat}"], .grant-pop button[data-grant="${seat}"]`, `grant ${grant.t}`);
      }
    }
    const raise = findAnywhere((b) => b.d.challenge === 'up');
    if (raise !== undefined && this.options.challenge === true) {
      const key = `${s.phase}|${s.banner}`;
      if (key !== this.challengedKey) {
        this.challengedKey = key;
        return click('#action button[data-challenge="up"], .bubble-challenge[data-challenge="up"]:not([hidden])', 'raise challenge hand');
      }
    }

    // Status report vote.
    const statusButton = find((b) => b.d.statusVote === (this.options.statusUp === true ? 'up' : 'down') && b.p !== 'true');
    if (statusButton !== undefined) return once('status', `#action button[data-status-vote="${statusButton.d.statusVote}"]`, `status vote ${statusButton.d.statusVote}`);

    // Accusations.
    const accuse = s.btns.filter((b) => b.d.selectSeat !== undefined && /^Accuse /.test(b.t));
    if (accuse.length > 0 && this.table.humanCodenames.size >= this.table.expectedHumans) {
      for (const button of accuse) {
        const target = button.t.replace(/^Accuse\s+/, '');
        const wanted = !this.options.passive && this.isAi(target);
        if (wanted && button.p !== 'true' && !button.dis && !this.done.has(`${s.phase}|accuse|${target}`)) {
          return once(`accuse|${target}`, `#action button[data-select-seat="${button.d.selectSeat}"]`, `accuse ${target}`);
        }
      }
      return null;
    }

    // Final vote.
    const up = find((b) => b.d.hand === 'up');
    const down = find((b) => b.d.hand === 'down');
    if (up !== undefined && down !== undefined) {
      const candidate = await page.eval<string>(`(document.querySelector('#action .question b') || {}).textContent || ''`);
      const raise = !this.options.passive && this.isAi(candidate);
      if (raise && up.p !== 'true') return once(`vote|${candidate}`, '#action button[data-hand="up"]', `raise hand for ${candidate}`);
      if (!raise && down.p !== 'true') return once(`vote|${candidate}`, '#action button[data-hand="down"]', 'keep hand down');
      return null;
    }

    // Blackout orders: the Mastermind erases, partners suggest, the Guardian shields, the Examiner examines.
    const order = find((b) => b.d.order !== undefined);
    if (order !== undefined) return once('order', '#action button[data-order]', `blackout order: ${order.t}`);
    const aims = buttons.filter((b) => b.d.aim !== undefined && b.p !== 'true');
    if (aims.length > 0 && s.phase.toLowerCase().includes('blackout')) {
      const key = `${s.phase}|aim`;
      if (key !== this.lastAction) {
        this.lastAction = key;
        const aimed = aims.find((b) => this.isAi(b.t)) ?? aims[0];
        if (aimed !== undefined) return click(`#action button[data-aim="${aimed.d.aim}"]`, `aim at ${aimed.t}`);
      }
    }
    const examine = find((b) => b.d.selectSeat !== undefined && /^Examine /.test(b.t) && b.p !== 'true');
    if (examine !== undefined) {
      const key = `${s.phase}|examine`;
      if (key !== this.lastAction) {
        this.lastAction = key;
        return click(`#action button[data-select-seat="${examine.d.selectSeat}"]`, `${examine.t}`);
      }
    }

    // A reaction once per phase.
    if (this.options.react === true && this.reactedPhase !== s.phase) {
      const thumb = findAnywhere((b) => b.d.g === 'thumbs_up' || b.d.react === 'thumbs_up');
      if (thumb !== undefined) {
        this.reactedPhase = s.phase;
        return click('#action button[data-g="thumbs_up"], .bubble-actions button[data-react="thumbs_up"]:not([hidden])', 'thumbs up');
      }
    }
    return null;
  }

  /** Keeps acting until the game-over card shows, or the deadline passes. */
  async playUntilOver(timeoutMs: number): Promise<string> {
    const started = Date.now();
    for (;;) {
      let result: string | null = null;
      try {
        result = await this.act();
      } catch (error) {
        // A button that moved between reading and clicking; the next pass sees the new state.
        this.note(`act error: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
      }
      if (this.gameOver !== null) return this.gameOver;
      if (Date.now() - started > timeoutMs) throw new Error(`${this.name} did not finish in ${timeoutMs} ms; last log: ${this.log.slice(-5).join(' | ')}`);
      await new Promise((resolve) => setTimeout(resolve, result === null ? 250 : 120));
    }
  }
}
