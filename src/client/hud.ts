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
import { byId, escapeHtml, isEditable, isHtmlElement, setText, trapFocus } from './dom.js';
import {
  NO_TABLE_CHALLENGE,
  actionHtml,
  canPlay,
  challengeAtTable,
  colourOf,
  gameOverHtml,
  replayEndHtml,
  identityHtml,
  isIcebreaker,
  isSeated,
  phaseLabel,
  reactionsAtTable,
  replayRoleHtml,
  roleCardHtml,
  signalText,
  turnBanner,
  vignetteOn,
  type ActionOptions,
} from './hud-model.js';
import type { Timers } from './platform.js';
import { hideBrokenPictures, preloadRoleCards } from './roleCards.js';
import type { TableChallenge } from './scene/types.js';

export const NARRATION_MS = 8_000;
export const WIN_NARRATION_MS = 20_000;
export const TOAST_MS: Readonly<Record<NoticeLevel, number>> = Object.freeze({ info: 6_000, warn: 9_000, error: 9_000 });
/** How long the role card stays open before it shrinks to the role chip (build/13 section 6.2). */
export const ROLE_CARD_OPEN_MS = 15_000;
/** While a coach tip shows, the shrink waits this long and tries again: the tip may point at the card. */
export const ROLE_CARD_RETRY_MS = 3_000;
/** How long a new ice breaker question stays as the card in the middle before it shrinks into the panel (build/15 section 3). */
export const ICEBREAKER_DOCK_MS = 5_000;

export interface HudHandlers {
  onSend(text: string): void;
  onDraft(text: string): void;
  autoSend: boolean;
  onAutoSend(on: boolean): void;
  /** The "React at the table" preference at start; `setAtTable` follows later changes (build/15). */
  atTable: boolean;
  /** True when the table view draws thumbs and challenge controls on the characters (the 3D scene). */
  tableActions?(): boolean;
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
  /** True while the guided practice game is open and paused (build/12). */
  practicePaused?(): boolean;
  /** In practice, true while the ice breaker lesson is open: the card stays in the middle until then (build/12 section 17.4). */
  practiceHoldsIcebreaker?(): boolean;
  /** Watch again on the replay's game-over card (build/16 section 7). */
  onWatchAgain?(): void;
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
  /** The role chip countdown runs at most once per game; a player's own click also counts. */
  private roleArmed = false;
  private roleTimer: unknown = null;
  private modalOpener: HTMLElement | null = null;
  private practice = false;
  /** A saved game played back as an onlooker (build/16 section 7). */
  private replay = false;
  private savedAutoSend = false;
  private atTablePref: boolean;
  private lastTableMode = false;
  // The ice breaker card (build/15 section 3): one element that opens in the middle and shrinks into the panel.
  private iceQuestion: string | null = null;
  private iceDocked = false;
  private iceFlying = false;
  private iceTimer: unknown = null;
  private iceStage: HTMLElement | null = null;
  private icePending = false;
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
    this.atTablePref = handlers.atTable;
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
      {
        onSend: handlers.onSend,
        onDraft: handlers.onDraft,
        onAutoSend: handlers.onAutoSend,
        practicePaused: () => this.practicePaused(),
      },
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
      // The player's choice wins: the countdown never overrides it afterwards.
      if (target.closest('.role-chip') !== null) {
        this.chooseRoleCard(false);
        return;
      }
      if (target.closest('button.collapse') !== null) {
        this.chooseRoleCard(true);
        return;
      }
      if (target.closest('button.show-card') !== null) {
        // Reopens the dealt card; closing it again goes through hideIdentity as usual.
        this.identityDismissed = false;
        this.showIdentity();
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
    // A card picture or sign that fails to load uncovers the HTML face or the chip's shield icon.
    hideBrokenPictures(byId(doc, 'role-card'));
    hideBrokenPictures(byId(doc, 'identity'));

    byId(doc, 'gameover').addEventListener('click', (event) => {
      const target = event.target as Element;
      if (target.closest('#again') !== null) handlers.onAgain();
      else if (target.closest('#watch-again') !== null) handlers.onWatchAgain?.();
      else if (target.closest('#gameover-main-menu') !== null) handlers.onMainMenu();
    });

    this.keyListener = (event) => this.onKey(event);
    doc.addEventListener('keydown', this.keyListener);
  }

  get aimedSeat(): number | null {
    return this.aim;
  }

  get practiceMode(): boolean {
    return this.practice;
  }

  /**
   * Table mode (build/15 section 1): the preference is on or this is practice, which always teaches the
   * default interface (build/12 section 17.4), and the table view draws the controls on the characters
   * (not the flat fallback).
   */
  get tableMode(): boolean {
    return (this.atTablePref || this.practice) && this.handlers.tableActions?.() === true;
  }

  /** Thumbs under the message: table mode, and exactly when the panel used to show them (section 2.4). */
  get reactAtTable(): boolean {
    return this.tableMode && this.pub !== null && this.priv !== null && reactionsAtTable(this.pub, this.priv);
  }

  /** The challenge controls on the characters (section 4.1); none outside table mode. */
  get tableChallenge(): TableChallenge {
    if (!this.tableMode || this.pub === null || this.priv === null) return NO_TABLE_CHALLENGE;
    return challengeAtTable(this.pub, this.priv);
  }

  /** The "React at the table" preference changed, or the table view did (a fallback to the flat table). */
  setAtTable(on: boolean): void {
    this.atTablePref = on;
    this.syncTableMode();
    if (this.pub === null || this.priv === null) return;
    this.compose.setState(this.pub, this.priv);
    this.renderAction();
  }

  /**
   * Keeps the compose box in step with table mode. When the mode changes mid-question the card goes away and
   * the question goes straight to the panel.
   */
  private syncTableMode(): void {
    const mode = this.tableMode;
    this.compose.setAtTable(mode);
    if (mode === this.lastTableMode) return;
    this.lastTableMode = mode;
    if (this.iceQuestion === null) return;
    this.clearIceCard();
    this.iceDocked = true;
  }

  private practicePaused(): boolean {
    return this.practice && this.handlers.practicePaused?.() === true;
  }

  /** In practice the ice breaker card has no timer: it stays up while its lesson is open. */
  private practiceHoldsIcebreaker(): boolean {
    return this.practice && this.handlers.practiceHoldsIcebreaker?.() === true;
  }

  /**
   * The guided practice table takes over (or gives back) the game screen (build/12 section 9.2).
   * The live coach stops, the identity card waits for its lesson, the draft clears, and the auto-send box is
   * unticked for practice and restored afterwards without touching the saved preference.
   */
  setPracticeMode(on: boolean): void {
    if (on === this.practice) return;
    this.practice = on;
    // The question is forgotten either way; practice asks its own.
    this.resetIcebreaker();
    this.syncTableMode();
    this.guide.stop();
    // The identity card goes first: hiding a visible card collapses the chip, and the reset must win.
    this.hideIdentity(false);
    this.identityDismissed = true;
    // Practice looks like a real game after the deal: the role card waits as the chip (build/12 section 17.4).
    this.resetRoleChip();
    if (on) this.setRoleCollapsed(true);
    this.lastPhase = null;
    this.lastActionHtml = '';
    this.compose.clear();
    const autoSend = byId<HTMLInputElement>(this.doc, 'auto-send');
    if (on) {
      this.savedAutoSend = autoSend.checked;
      autoSend.checked = false;
    } else {
      autoSend.checked = this.savedAutoSend;
    }
  }

  /**
   * Guided practice went back a step: the next snapshot redraws the panel, the banner and the ice breaker from
   * scratch. The draft box keeps its text, so a step that asks for Send again can be sent at once.
   */
  rewindPractice(): void {
    if (!this.practice) return;
    this.resetIcebreaker();
    this.lastPhase = null;
    this.lastActionHtml = '';
    byId(this.doc, 'narration').hidden = true;
  }
  get replayMode(): boolean {
    return this.replay;
  }

  /**
   * A replay takes over the game screen (build/16 section 7): no coach or tour, the role card waits as the
   * Replay chip, and the game-over card offers Watch again.
   */
  setReplayMode(on: boolean): void {
    if (on === this.replay) return;
    this.replay = on;
    this.guide.stop();
    this.lastRoleHtml = '';
    this.resetRoleChip();
    if (on) {
      // No countdown: the chip stays until the viewer opens it.
      this.roleArmed = true;
      this.setRoleCollapsed(true);
    }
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
    if (this.pub === null || this.handlers.isCovered()) return;
    const key = event.key.toLowerCase();
    const tag = (event.target as Element | null)?.tagName ?? '';
    // C is ignored only while a field has the keyboard, exactly like the reference.
    if (key === 'c' ? ['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) : isEditable(event.target)) return;
    if (key === 'v') {
      const first = byId<HTMLInputElement>(this.doc, 'first-person');
      if (first.disabled) return;
      event.preventDefault();
      this.setFirstPerson(!first.checked);
    } else if (key === 'c') {
      const button = byId(this.doc, 'action').querySelector<HTMLButtonElement>('button[data-challenge]');
      if (button !== null) {
        if (!button.disabled) {
          event.preventDefault();
          button.click();
        }
        return;
      }
      // Table mode: the ✋ Challenge button sits on the character (build/15 section 4.1).
      const offer = this.tableChallenge.offer;
      if (offer !== null) {
        event.preventDefault();
        this.handlers.onChallenge(!offer.raised);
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
    preloadRoleCards();
    if (pub.phase !== 'blackout') this.aim = null;
    setText(byId(this.doc, 'room'), pub.roomCode);
    const first = byId<HTMLInputElement>(this.doc, 'first-person');
    first.disabled = !canPlay(pub, priv);
    if (first.disabled && first.checked) {
      first.checked = false;
      this.handlers.onFirstPerson(false, false);
    }
    setText(byId(this.doc, 'phase'), phaseLabel(pub, this.practice));
    this.syncTableMode();
    this.trackIcebreaker(pub);
    this.renderRole();
    this.renderAction();
    // The card is measured against the panel, so it opens once the panel shows this snapshot.
    if (this.icePending) this.openIceCard();
    this.compose.setState(pub, priv);
    this.renderComposeVisibility();
    this.renderTurn();

    if (pub.phase !== this.lastPhase) {
      const previous = this.lastPhase;
      this.lastPhase = pub.phase;
      if (this.practice) {
        // Practice teaches each phase itself: no coach and no stale announcement. Its dealt card belongs to
        // the intro, so it goes away when the day starts.
        byId(this.doc, 'narration').hidden = true;
        if (pub.phase !== 'intro' && this.identityVisible) this.hideIdentity(false);
      } else if (this.replay) {
        // An onlooker is never dealt a card, and a replay runs no coach or tour.
      } else if (pub.phase === 'intro') {
        this.resetRoleChip();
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
      if (challengeKey !== '' && !this.practice && !this.replay) this.guide.challengeCall(pub, priv);
    }
    if (!this.identityVisible) this.armRoleChip();
    this.tick();
  }

  /** Starts the 15-second countdown to the role chip, once per game and never in practice. */
  private armRoleChip(): void {
    if (this.roleArmed || this.practice || this.replay || this.lastRoleHtml === '') return;
    this.roleArmed = true;
    this.scheduleRoleChip(ROLE_CARD_OPEN_MS);
  }

  private scheduleRoleChip(ms: number): void {
    this.roleTimer = this.timers.setTimeout(() => {
      this.roleTimer = null;
      const coach = this.doc.getElementById('coach');
      if (coach !== null && !coach.hidden) this.scheduleRoleChip(ROLE_CARD_RETRY_MS);
      else this.setRoleCollapsed(true);
    }, ms);
  }

  private cancelRoleChip(): void {
    if (this.roleTimer !== null) this.timers.clearTimeout(this.roleTimer);
    this.roleTimer = null;
  }

  /** A click on the chip (open) or on the shrink button (collapsed). */
  private chooseRoleCard(collapsed: boolean): void {
    this.cancelRoleChip();
    this.roleArmed = true;
    this.setRoleCollapsed(collapsed);
  }

  /** A new game or a switch in or out of practice: the whole card again, and a fresh countdown. */
  private resetRoleChip(): void {
    this.cancelRoleChip();
    this.roleArmed = false;
    this.setRoleCollapsed(false);
  }

  private setRoleCollapsed(collapsed: boolean): void {
    const card = byId(this.doc, 'role-card');
    card.classList.toggle('collapsed', collapsed);
    card.querySelector('button.collapse')?.setAttribute('aria-expanded', String(!collapsed));
  }

  private renderRole(): void {
    if (this.pub === null || this.priv === null) return;
    const html = this.replay ? replayRoleHtml(this.pub) : roleCardHtml(this.pub, this.priv, this.practice);
    if (html === this.lastRoleHtml) return;
    this.lastRoleHtml = html;
    const card = byId(this.doc, 'role-card');
    const collapsed = card.classList.contains('collapsed');
    card.innerHTML = html;
    card.querySelector('button.collapse')?.setAttribute('aria-expanded', String(!collapsed));
  }

  private renderAction(): void {
    if (this.pub === null || this.priv === null) return;
    const options: ActionOptions = this.tableMode
      ? { atTable: true, icebreaker: !this.iceDocked ? 'card' : this.iceFlying ? 'arriving' : 'docked' }
      : {};
    const html = actionHtml(this.pub, this.priv, this.aim, this.practice, options);
    const panel = byId(this.doc, 'action');
    panel.hidden = html === '';
    // A practice table that is running a scripted turn takes no input at all.
    const locked = this.practice && !this.priv.canAct;
    const key = locked ? `locked|${html}` : html;
    if (key === this.lastActionHtml) return;
    this.lastActionHtml = key;
    const active = this.doc.activeElement;
    const focusKey = isHtmlElement(active) && panel.contains(active) ? (active.dataset.focusKey ?? null) : null;
    const openDetails = new Set(
      [...panel.querySelectorAll<HTMLDetailsElement>('details')].map((d) => `${d.querySelector('summary')?.textContent ?? ''}|${d.open}`),
    );
    panel.innerHTML = html;
    if (locked) for (const button of panel.querySelectorAll<HTMLButtonElement>('button')) button.disabled = true;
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
    swatch.style.background = colourOf(pub, state.swatchSeat) ?? 'transparent';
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
    const paused = this.practicePaused();
    const text = paused ? 'Paused' : deadline === null ? '' : `${this.clock.secondsUntil(deadline)}s`;
    setText(timer, text);
    setText(byId(this.doc, 'turn-clock'), text);
    const urgent = !paused && pub.turnEndsAt !== null && this.clock.secondsUntil(pub.turnEndsAt) <= 5;
    timer.classList.toggle('urgent', urgent);
    vignette.classList.toggle('urgent', urgent);
    this.compose.tick();
    this.releasePracticeIce();
  }

  setConnected(connected: boolean): void {
    this.compose.setConnected(connected);
  }

  setNarration(text: string, kind: NarrationKind): void {
    // The ice breaker card replaces the Narrator's banner that reads the question out (build/15 section 3.1).
    if (this.iceStage !== null && this.iceQuestion !== null && text.includes(this.iceQuestion)) return;
    const banner = byId(this.doc, 'narration');
    banner.textContent = text;
    banner.className = `banner ${kind}`;
    banner.hidden = false;
    if (this.narrationTimer !== null) this.timers.clearTimeout(this.narrationTimer);
    this.narrationTimer = null;
    // Practice narration stays until the next phase: the lesson card asks the player to read it.
    if (this.practice) return;
    this.narrationTimer = this.timers.setTimeout(
      () => {
        banner.hidden = true;
        this.narrationTimer = null;
      },
      kind === 'win' ? WIN_NARRATION_MS : NARRATION_MS,
    );
  }

  // ---------------------------------------------------------------------------
  // The ice breaker card (build/15 section 3)
  // ---------------------------------------------------------------------------

  /** A new question starts over: in table mode it opens as the card once the panel is rendered. */
  private trackIcebreaker(pub: PublicState): void {
    const question = isIcebreaker(pub) ? (pub.icebreaker?.question ?? null) : null;
    if (question === this.iceQuestion) return;
    this.clearIceCard();
    this.iceQuestion = question;
    this.iceDocked = false;
    this.iceFlying = false;
    if (question === null) return;
    // A practice that starts past the ice breaker lesson puts the question straight into the panel.
    if (this.tableMode && (!this.practice || this.practiceHoldsIcebreaker())) this.icePending = true;
    else this.iceDocked = true;
  }

  /** Practice has no 5-second timer: the card docks once its lesson is no longer open. */
  private releasePracticeIce(): void {
    if (this.practice && this.iceStage !== null && !this.iceDocked && !this.practiceHoldsIcebreaker()) this.dockIce();
  }

  private openIceCard(): void {
    this.icePending = false;
    const question = this.iceQuestion;
    if (question === null || !this.showIceCard(question)) {
      this.iceDocked = true;
      this.renderAction();
      return;
    }
    const banner = byId(this.doc, 'narration');
    if (!banner.hidden && (banner.textContent ?? '').includes(question)) {
      banner.hidden = true;
      if (this.narrationTimer !== null) this.timers.clearTimeout(this.narrationTimer);
      this.narrationTimer = null;
    }
    if (this.practice) return;
    this.iceTimer = this.timers.setTimeout(() => {
      this.iceTimer = null;
      this.dockIce();
    }, ICEBREAKER_DOCK_MS);
  }

  private motionAllowed(): boolean {
    return !this.doc.documentElement.classList.contains('reduce-motion');
  }

  /** Puts the card in the middle, sized line for line like the panel's copy. False when there is no room for it. */
  private showIceCard(question: string): boolean {
    const panel = byId(this.doc, 'action');
    const view = this.doc.defaultView;
    if (panel.hidden || view === null) return false;
    const style = view.getComputedStyle(panel);
    const width = panel.clientWidth - (Number.parseFloat(style.paddingLeft) || 0) - (Number.parseFloat(style.paddingRight) || 0);
    if (!(width > 0)) return false;
    const stage = this.doc.createElement('div');
    stage.className = 'icebreaker-stage';
    stage.setAttribute('role', 'status');
    stage.innerHTML =
      '<div class="icebreaker-stage-back"></div>' +
      `<div class="icebreaker-question" style="width: ${width}px"><span>Ice breaker</span>${escapeHtml(question)}</div>` +
      '<p class="icebreaker-stage-note">Everyone answers in turn.</p>';
    byId(this.doc, 'hud').append(stage);
    this.iceStage = stage;
    const own = stage.offsetWidth;
    const scale = own > 0 ? Math.min(1.75, Math.max(1, Math.min(820, view.innerWidth - 80) / own)) : 1;
    const x = Math.round((view.innerWidth - own * scale) / 2);
    const y = Math.round(Math.max(150, view.innerHeight * 0.19));
    const transform = `translate(${x}px, ${y}px) scale(${scale})`;
    stage.style.transform = transform;
    if (this.motionAllowed() && typeof stage.animate === 'function') {
      stage.animate(
        [
          { opacity: 0, transform: `translate(${x}px, ${y + 14}px) scale(${scale})` },
          { opacity: 1, transform },
        ],
        { duration: 420, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' },
      );
    }
    return true;
  }

  /** The card shrinks onto the panel's copy of the question and lands exactly on it. */
  private dockIce(): void {
    const stage = this.iceStage;
    const motion = stage !== null && this.motionAllowed() && typeof stage.animate === 'function';
    this.iceDocked = true;
    this.iceFlying = motion;
    this.renderAction();
    if (stage === null || !motion) {
      this.removeIceStage();
      return;
    }
    const target = byId(this.doc, 'action').querySelector<HTMLElement>('.icebreaker-question');
    const card = stage.querySelector<HTMLElement>('.icebreaker-question');
    const to = target?.getBoundingClientRect();
    if (target === null || card === null || to === undefined || to.width === 0 || card.offsetWidth === 0) {
      this.removeIceStage();
      this.landIce();
      return;
    }
    const endScale = to.width / card.offsetWidth;
    const end = `translate(${to.left - card.offsetLeft * endScale}px, ${to.top - card.offsetTop * endScale}px) scale(${endScale})`;
    const move = stage.animate([{ transform: stage.style.transform }, { transform: end }], {
      duration: 900,
      easing: 'cubic-bezier(0.65, 0, 0.35, 1)',
      fill: 'forwards',
    });
    stage.querySelector<HTMLElement>('.icebreaker-stage-note')?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, fill: 'forwards' });
    stage
      .querySelector<HTMLElement>('.icebreaker-stage-back')
      ?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 380, delay: 520, easing: 'ease-in', fill: 'forwards' });
    // The panel makes room for the question as it comes, so its text slides down instead of jumping.
    const margin = this.doc.defaultView?.getComputedStyle(target).marginBottom ?? '0px';
    target.animate(
      [
        { height: '0px', marginBottom: '0px' },
        { height: `${to.height}px`, marginBottom: margin },
      ],
      { duration: 630, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' },
    );
    move.addEventListener('finish', () => {
      if (this.iceStage !== stage) return;
      this.landIce();
      this.removeIceStage();
    });
  }

  private landIce(): void {
    this.iceFlying = false;
    this.renderAction();
  }

  private removeIceStage(): void {
    this.iceStage?.remove();
    this.iceStage = null;
  }

  /** Stops the countdown and takes the card away. */
  private clearIceCard(): void {
    if (this.iceTimer !== null) this.timers.clearTimeout(this.iceTimer);
    this.iceTimer = null;
    this.icePending = false;
    this.removeIceStage();
    if (this.iceFlying) this.iceFlying = false;
  }

  /** Forgets the question altogether (practice, a reset). */
  private resetIcebreaker(): void {
    this.clearIceCard();
    this.iceQuestion = null;
    this.iceDocked = false;
    this.iceFlying = false;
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

  /** Practice deals its role card when the first lesson asks for it (build/12 section 17.4). Only in practice. */
  dealPracticeCard(): void {
    if (!this.practice) return;
    this.identityDismissed = false;
    this.showIdentity();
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
    overlay.innerHTML = identityHtml(pub, priv, this.practice);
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
    // Dismissing the dealt card shrinks the role card to the chip at once, as the player's own choice (build/14
    // section 2.3), in practice too. Without a dealt card (a reload mid-game) the countdown still runs.
    if (wasVisible) this.chooseRoleCard(true);
    // The first-game intro tips start only outside practice.
    if (wasVisible && startTour && !this.practice && this.pub !== null && this.priv !== null) {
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
    const html = gameOverHtml(this.pub, winner, players, isHost, this.replay);
    if (overlay.innerHTML !== html) overlay.innerHTML = html;
    overlay.hidden = false;
    this.syncModal();
    if (opening || focusId !== null) {
      (focusId ? this.doc.getElementById(focusId) : overlay.querySelector('button'))?.focus();
    }
  }

  /** The replay reached its end without a winner: the end card, with Watch again. */
  showReplayEnd(): void {
    const overlay = byId(this.doc, 'gameover');
    const opening = overlay.hidden;
    if (opening) this.rememberModalFocus();
    const html = replayEndHtml();
    if (overlay.innerHTML !== html) overlay.innerHTML = html;
    overlay.hidden = false;
    this.syncModal();
    if (opening) overlay.querySelector<HTMLElement>('#watch-again')?.focus();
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
    // A replay seeks by clearing the view: the role card keeps the viewer's choice of chip or sheet.
    const keepCollapsed = this.replay ? byId(this.doc, 'role-card').classList.contains('collapsed') : null;
    this.pub = null;
    this.priv = null;
    this.aim = null;
    this.lastPhase = null;
    this.lastActionHtml = '';
    this.lastRoleHtml = '';
    this.lastChallengeKey = '';
    this.identityDismissed = false;
    // The identity card goes first: hiding a visible card collapses the chip, and the reset must win.
    this.hideIdentity(false);
    this.resetRoleChip();
    if (keepCollapsed !== null) {
      this.roleArmed = true;
      this.setRoleCollapsed(keepCollapsed);
    }
    this.guide.stop();
    this.hideGameOver();
    this.compose.clear();
    this.resetIcebreaker();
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
