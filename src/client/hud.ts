// The 2D HUD over the table (build/07 section 7). There is no chat log anywhere: the only message
// on display is the single bubble in the table view. The HUD renders from the latest snapshot and
// sends player actions through its handlers; it never computes outcomes.

import type {
  BlackoutSignal,
  ClientGestureKind,
  FinalReveal,
  NarrationKind,
  NoticeLevel,
  PrivateState,
  PublicState,
  Team,
} from '../shared/protocol.js';
import type { ServerClock } from './clock.js';
import { Compose } from './compose.js';
import { byId, isEditable, isHtmlElement, setText } from './dom.js';
import {
  actionHtml,
  canPlay,
  colourOf,
  gameOverHtml,
  identityHtml,
  isSeated,
  phaseLabel,
  roleCardHtml,
  signalText,
  turnBanner,
  vignetteOn,
} from './hud-model.js';
import type { Timers } from './platform.js';
import { trapFocus } from './tutorial.js';

export const NARRATION_MS = 8_000;
export const WIN_NARRATION_MS = 20_000;
export const TOAST_MS: Readonly<Record<NoticeLevel, number>> = Object.freeze({ info: 6_000, warn: 9_000, error: 9_000 });

export interface HudHandlers {
  onSend(text: string): void;
  onDraft(text: string): void;
  autoSend: boolean;
  onAutoSend(on: boolean): void;
  onVote(seat: number | null): void;
  onBlackout(seat: number | null): void;
  onSelectSeat(seat: number): void;
  onAimChange(): void;
  onGesture(kind: ClientGestureKind): void;
  onStatusVote(raised: boolean): void;
  onChallenge(raised: boolean): void;
  onGrant(seat: number | null): void;
  onAgain(): void;
  onMainMenu(): void;
  onAutoCamera(on: boolean): void;
  firstPerson: boolean;
  /** persist is false when the HUD forces first person off (you are out), so the preference is kept. */
  onFirstPerson(on: boolean, persist: boolean): void;
  onFindMe(): void;
  onHelp(): void;
  onSettings(): void;
  onCopyCode(): void;
  /** True when a dialog or overlay covers the game, or the game screen is hidden. */
  isCovered(): boolean;
}

/** The guide hooks the HUD calls (section 8.2). */
export interface HudGuide {
  phaseChanged(pub: PublicState, priv: PrivateState): void;
  challengeCall(pub: PublicState, priv: PrivateState): void;
  identityHidden(pub: PublicState, priv: PrivateState): void;
  stop(): void;
}

export class Hud {
  private pub: PublicState | null = null;
  private priv: PrivateState | null = null;
  private aim: number | null = null;
  private identityDismissed = false;
  private identityVisible = false;
  private lastPhase: string | null = null;
  private lastActionHtml = '';
  private lastRoleHtml = '';
  private lastChallengeKey = '';
  private narrationTimer: unknown = null;
  private modalOpener: HTMLElement | null = null;
  private readonly compose: Compose;
  private readonly doc: Document;
  private readonly keyListener: (event: KeyboardEvent) => void;

  constructor(
    doc: Document,
    private readonly clock: ServerClock,
    private readonly timers: Timers,
    private readonly handlers: HudHandlers,
    private readonly guide: HudGuide,
  ) {
    this.doc = doc;
    this.compose = new Compose(
      {
        panel: byId(doc, 'compose'),
        question: byId(doc, 'compose-question'),
        box: byId<HTMLTextAreaElement>(doc, 'draft'),
        count: byId(doc, 'draft-count'),
        status: byId(doc, 'compose-status'),
        autoSend: byId<HTMLInputElement>(doc, 'auto-send'),
        send: byId<HTMLButtonElement>(doc, 'send'),
      },
      clock,
      timers,
      { onSend: handlers.onSend, onDraft: handlers.onDraft, onAutoSend: handlers.onAutoSend },
      handlers.autoSend,
    );

    const autocam = byId<HTMLInputElement>(doc, 'autocam');
    autocam.addEventListener('change', () => handlers.onAutoCamera(autocam.checked));
    const first = byId<HTMLInputElement>(doc, 'first-person');
    first.checked = handlers.firstPerson;
    first.addEventListener('change', () => this.setFirstPerson(first.checked));
    byId(doc, 'copy-game-code').addEventListener('click', () => handlers.onCopyCode());
    byId(doc, 'game-settings').addEventListener('click', () => handlers.onSettings());
    byId(doc, 'main-menu-game').addEventListener('click', () => handlers.onMainMenu());
    byId(doc, 'help').addEventListener('click', () => handlers.onHelp());

    byId(doc, 'role-card').addEventListener('click', (event) => {
      const target = event.target as Element;
      const collapse = target.closest<HTMLButtonElement>('button.collapse');
      if (collapse !== null) {
        const card = byId(doc, 'role-card');
        const collapsed = card.classList.toggle('collapsed');
        collapse.setAttribute('aria-expanded', String(!collapsed));
        return;
      }
      if (target.closest('button.find-me') !== null) handlers.onFindMe();
    });

    byId(doc, 'action').addEventListener('click', (event) => this.onActionClick(event));

    byId(doc, 'identity').addEventListener('click', (event) => {
      const target = event.target as Element;
      if (target.closest('#identity-find') !== null) {
        handlers.onFindMe();
        this.hideIdentity();
      } else if (target.closest('#identity-ok') !== null) {
        this.hideIdentity();
      } else if (target.closest('#identity-menu') !== null) {
        handlers.onMainMenu();
      } else if (target === byId(doc, 'identity')) {
        this.hideIdentity();
      }
    });

    byId(doc, 'gameover').addEventListener('click', (event) => {
      const target = event.target as Element;
      if (target.closest('#again') !== null) handlers.onAgain();
      else if (target.closest('#gameover-main-menu') !== null) handlers.onMainMenu();
    });

    this.keyListener = (event) => this.onKey(event);
    doc.addEventListener('keydown', this.keyListener);
  }

  get aimedSeat(): number | null {
    return this.aim;
  }

  private setFirstPerson(on: boolean): void {
    const first = byId<HTMLInputElement>(this.doc, 'first-person');
    first.checked = on;
    this.handlers.onFirstPerson(on, true);
    if (on) this.toast('First person: drag to look around. Press V to step back out.', 'info');
  }

  private onKey(event: KeyboardEvent): void {
    const overlay = this.identityVisible ? byId(this.doc, 'identity') :
      !byId(this.doc, 'gameover').hidden ? byId(this.doc, 'gameover') : null;
    if (overlay !== null) {
      if (event.key === 'Tab') trapFocus(overlay, event);
      else if (event.key === 'Escape' && this.identityVisible) {
        event.preventDefault();
        this.hideIdentity();
      }
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    if (this.pub === null || this.handlers.isCovered() || isEditable(event.target)) return;
    const key = event.key.toLowerCase();
    if (key === 'v') {
      const first = byId<HTMLInputElement>(this.doc, 'first-person');
      if (first.disabled) return;
      event.preventDefault();
      this.setFirstPerson(!first.checked);
    } else if (key === 'c') {
      const button = byId(this.doc, 'action').querySelector<HTMLButtonElement>('button[data-challenge]');
      if (button !== null && !button.disabled) {
        event.preventDefault();
        button.click();
      }
    }
  }

  private onActionClick(event: Event): void {
    const button = (event.target as Element).closest<HTMLButtonElement>('button');
    if (button === null || button.disabled) return;
    const data = button.dataset;
    if (data.g === 'thumbs_up' || data.g === 'thumbs_down') {
      this.handlers.onGesture(data.g);
    } else if (data.aim !== undefined) {
      this.aimAt(Number(data.aim));
    } else if (data.selectSeat !== undefined) {
      this.handlers.onSelectSeat(Number(data.selectSeat));
    } else if (data.hand !== undefined) {
      this.handlers.onVote(data.hand === 'up' ? (this.pub?.voteCandidateSeat ?? null) : null);
    } else if (data.statusVote !== undefined) {
      this.handlers.onStatusVote(data.statusVote === 'up');
    } else if (data.order !== undefined) {
      if (this.aim !== null) {
        this.handlers.onBlackout(this.aim);
        this.aim = null;
        this.handlers.onAimChange();
        this.renderAction();
      }
    } else if (data.n === 'clear') {
      this.handlers.onBlackout(null);
    } else if (data.challenge !== undefined) {
      this.handlers.onChallenge(data.challenge === 'up');
    } else if (data.grant !== undefined) {
      this.handlers.onGrant(data.grant === 'keep' ? null : Number(data.grant));
    }
  }

  /** Lines up a blackout target (Infiltrator or Guardian), or clears it when already lined up. */
  aimAt(seat: number): void {
    if (this.pub?.phase !== 'blackout') return;
    this.aim = this.aim === seat ? null : seat;
    this.handlers.onAimChange();
    this.renderAction();
  }

  setState(pub: PublicState, priv: PrivateState): void {
    this.pub = pub;
    this.priv = priv;
    if (pub.phase !== 'blackout') this.aim = null;
    setText(byId(this.doc, 'room'), pub.roomCode);
    const first = byId<HTMLInputElement>(this.doc, 'first-person');
    first.disabled = !canPlay(pub, priv);
    if (first.disabled && first.checked) {
      first.checked = false;
      this.handlers.onFirstPerson(false, false);
    }
    setText(byId(this.doc, 'phase'), phaseLabel(pub));
    this.renderRole();
    this.renderAction();
    this.compose.setState(pub, priv);
    this.renderComposeVisibility();
    this.renderTurn();

    if (pub.phase !== this.lastPhase) {
      const previous = this.lastPhase;
      this.lastPhase = pub.phase;
      if (pub.phase === 'intro') {
        this.identityDismissed = false;
        this.guide.stop();
        this.showIdentity();
      } else {
        this.hideIdentity(previous === 'intro');
        this.guide.phaseChanged(pub, priv);
      }
    }
    const challenge = pub.challenge;
    const challengeKey = challenge?.stage === 'call' ? `${pub.dayNumber}|${challenge.holderSeat}|${challenge.endsAt}` : '';
    if (challengeKey !== this.lastChallengeKey) {
      this.lastChallengeKey = challengeKey;
      if (challengeKey !== '') this.guide.challengeCall(pub, priv);
    }
    this.tick();
  }

  private renderRole(): void {
    if (this.pub === null || this.priv === null) return;
    const html = roleCardHtml(this.pub, this.priv);
    if (html === this.lastRoleHtml) return;
    this.lastRoleHtml = html;
    const card = byId(this.doc, 'role-card');
    const collapsed = card.classList.contains('collapsed');
    card.innerHTML = html;
    card.querySelector('button.collapse')?.setAttribute('aria-expanded', String(!collapsed));
  }

  private renderAction(): void {
    if (this.pub === null || this.priv === null) return;
    const html = actionHtml(this.pub, this.priv, this.aim);
    const panel = byId(this.doc, 'action');
    panel.hidden = html === '';
    if (html === this.lastActionHtml) return;
    this.lastActionHtml = html;
    const active = this.doc.activeElement;
    const focusKey = isHtmlElement(active) && panel.contains(active) ? (active.dataset.focusKey ?? null) : null;
    const openDetails = new Set(
      [...panel.querySelectorAll<HTMLDetailsElement>('details')].map((d) => `${d.querySelector('summary')?.textContent ?? ''}|${d.open}`),
    );
    panel.innerHTML = html;
    // Keep a player's own open/closed choice on the evidence lists across rerenders.
    for (const details of panel.querySelectorAll<HTMLDetailsElement>('details')) {
      const label = details.querySelector('summary')?.textContent ?? '';
      if (openDetails.has(`${label}|true`)) details.open = true;
      else if (openDetails.has(`${label}|false`)) details.open = false;
    }
    if (focusKey !== null) {
      const again = [...panel.querySelectorAll<HTMLElement>('[data-focus-key]')].find((e) => e.dataset.focusKey === focusKey);
      (again as HTMLButtonElement | undefined)?.focus();
    }
  }

  private renderComposeVisibility(): void {
    const pub = this.pub;
    const priv = this.priv;
    const show = pub !== null && priv !== null && canPlay(pub, priv) && pub.phase !== 'game_over' && pub.phase !== 'lobby';
    byId(this.doc, 'compose').hidden = !show;
  }

  private renderTurn(): void {
    const pub = this.pub;
    const priv = this.priv;
    const banner = byId(this.doc, 'turn-banner');
    const vignette = byId(this.doc, 'turn-vignette');
    if (pub === null || priv === null) {
      banner.hidden = true;
      vignette.classList.remove('on', 'urgent');
      return;
    }
    const state = turnBanner(pub, priv);
    banner.hidden = state.state === 'hidden';
    banner.dataset.state = state.state;
    setText(byId(this.doc, 'turn-text'), state.text);
    const swatch = byId(this.doc, 'turn-swatch');
    swatch.style.setProperty('--c', colourOf(pub, state.swatchSeat) ?? 'transparent');
    const wait = byId(this.doc, 'turn-wait');
    wait.hidden = state.wait === null;
    setText(wait, state.wait ?? '');
    vignette.classList.toggle('on', vignetteOn(pub, priv));
  }

  /** Every animation frame: clocks, urgency, and the compose state on your own turn. */
  tick(): void {
    const pub = this.pub;
    const timer = byId(this.doc, 'timer');
    const vignette = byId(this.doc, 'turn-vignette');
    if (pub === null) {
      setText(timer, '');
      return;
    }
    const deadline = pub.turnEndsAt ?? pub.phaseEndsAt;
    const text = deadline === null ? '' : `${this.clock.secondsUntil(deadline)}s`;
    setText(timer, text);
    setText(byId(this.doc, 'turn-clock'), text);
    const urgent = pub.turnEndsAt !== null && this.clock.secondsUntil(pub.turnEndsAt) <= 5;
    timer.classList.toggle('urgent', urgent);
    vignette.classList.toggle('urgent', urgent);
    this.compose.tick();
  }

  setConnected(connected: boolean): void {
    this.compose.setConnected(connected);
  }

  setNarration(text: string, kind: NarrationKind): void {
    const banner = byId(this.doc, 'narration');
    banner.textContent = text;
    banner.className = `banner ${kind}`;
    banner.hidden = false;
    if (this.narrationTimer !== null) this.timers.clearTimeout(this.narrationTimer);
    this.narrationTimer = this.timers.setTimeout(
      () => {
        banner.hidden = true;
        this.narrationTimer = null;
      },
      kind === 'win' ? WIN_NARRATION_MS : NARRATION_MS,
    );
  }

  toast(text: string, level: NoticeLevel): void {
    const toasts = byId(this.doc, 'toasts');
    const element = this.doc.createElement('div');
    element.className = `toast ${level}`;
    element.setAttribute('role', level === 'error' ? 'alert' : 'status');
    element.textContent = text;
    toasts.append(element);
    this.timers.setTimeout(() => element.remove(), TOAST_MS[level]);
  }

  announceSignal(signal: BlackoutSignal): void {
    if (this.pub === null || this.priv === null) return;
    this.toast(signalText(this.pub, this.priv, signal), 'info');
  }

  private showIdentity(): void {
    const pub = this.pub;
    const priv = this.priv;
    const overlay = byId(this.doc, 'identity');
    if (pub === null || priv === null || !isSeated(priv) || this.identityDismissed) return;
    this.rememberModalFocus();
    overlay.innerHTML = identityHtml(pub, priv);
    overlay.hidden = false;
    this.identityVisible = true;
    this.syncModal();
    overlay.querySelector<HTMLButtonElement>('#identity-ok')?.focus();
  }

  /** Hides the identity card; the intro tour starts when it was visible. */
  hideIdentity(startTour = true): void {
    const overlay = byId(this.doc, 'identity');
    const wasVisible = this.identityVisible;
    overlay.hidden = true;
    overlay.innerHTML = '';
    this.identityVisible = false;
    this.identityDismissed = true;
    this.syncModal();
    if (wasVisible) this.restoreModalFocus();
    if (wasVisible && startTour && this.pub !== null && this.priv !== null) {
      this.guide.identityHidden(this.pub, this.priv);
    }
  }

  isIdentityVisible(): boolean {
    return this.identityVisible;
  }

  showGameOver(winner: Team, players: readonly FinalReveal[], isHost: boolean): void {
    if (this.pub === null) return;
    const overlay = byId(this.doc, 'gameover');
    const opening = overlay.hidden;
    if (opening) this.rememberModalFocus();
    const focusId = overlay.contains(this.doc.activeElement) ? this.doc.activeElement?.id : null;
    const html = gameOverHtml(this.pub, winner, players, isHost);
    if (overlay.innerHTML !== html) overlay.innerHTML = html;
    overlay.hidden = false;
    this.syncModal();
    if (opening || focusId !== null) {
      (focusId ? this.doc.getElementById(focusId) : overlay.querySelector('button'))?.focus();
    }
  }

  hideGameOver(): void {
    const overlay = byId(this.doc, 'gameover');
    const showing = !overlay.hidden;
    overlay.hidden = true;
    overlay.innerHTML = '';
    this.syncModal();
    if (showing) this.restoreModalFocus();
  }

  private rememberModalFocus(): void {
    const active = this.doc.activeElement;
    this.modalOpener = isHtmlElement(active) && active !== this.doc.body ? active : null;
  }

  private restoreModalFocus(): void {
    const opener = this.modalOpener;
    this.modalOpener = null;
    if (opener !== null && opener.isConnected && !opener.closest('[hidden],[inert]')) opener.focus();
    else if (!byId(this.doc, 'game').hidden) byId(this.doc, 'help').focus();
  }

  /** Modal cards keep the table and the other HUD controls out of the keyboard focus order. */
  private syncModal(): void {
    const active = this.identityVisible ? 'identity' : !byId(this.doc, 'gameover').hidden ? 'gameover' : null;
    for (const element of byId(this.doc, 'hud').children) {
      if (isHtmlElement(element)) element.inert = active !== null && element.id !== active;
    }
    byId(this.doc, 'scene').inert = active !== null;
  }

  /** Forget everything for a reset (section 6.9). */
  clear(): void {
    this.pub = null;
    this.priv = null;
    this.aim = null;
    this.lastPhase = null;
    this.lastActionHtml = '';
    this.lastRoleHtml = '';
    this.lastChallengeKey = '';
    this.identityDismissed = false;
    this.guide.stop();
    this.hideIdentity(false);
    this.hideGameOver();
    this.compose.clear();
    if (this.narrationTimer !== null) this.timers.clearTimeout(this.narrationTimer);
    this.narrationTimer = null;
    byId(this.doc, 'toasts').replaceChildren();
    byId(this.doc, 'action').innerHTML = '';
    byId(this.doc, 'role-card').innerHTML = '';
    byId(this.doc, 'narration').hidden = true;
    byId(this.doc, 'turn-banner').hidden = true;
    byId(this.doc, 'turn-vignette').classList.remove('on', 'urgent');
    setText(byId(this.doc, 'timer'), '');
  }

  dispose(): void {
    this.doc.removeEventListener('keydown', this.keyListener);
  }
}
