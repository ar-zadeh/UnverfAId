// The message box (build/07 section 7.8). Draft any time; send only on your open turn. Punctuation
// is stripped and capitals are lowered as you type (normaliseTyping) with the caret kept in place, and IME composition is never interrupted.
// Send keeps the text so it can be edited and sent again. Auto-send streams the box at most every
// DRAFT_THROTTLE_MS and flushes at once in the last FINAL_DRAFT_MS of the turn. Nothing here changes
// what other players see: the server reveals the message only when the turn ends.

import { cleanMessage, DEFAULT_CONFIG, normaliseTyping, type PrivateState, type PublicState } from '../shared/protocol.js';
import type { ServerClock } from './clock.js';
import { setText } from './dom.js';
import { composeStatus, isIcebreaker, isMySpeakingTurn, myTurnOpen } from './hud-model.js';
import type { Timers } from './platform.js';

export const DRAFT_THROTTLE_MS = 300;
export const FINAL_DRAFT_MS = 400;

const DEFAULT_PLACEHOLDER =
  'Type any time. You can only send on your turn, and the table sees it when your turn ends.';
const ICEBREAKER_PLACEHOLDER = "Type your answer to the Narrator's question. You can send it on your turn.";

export interface ComposeElements {
  panel: HTMLElement;
  question: HTMLElement;
  box: HTMLTextAreaElement;
  count: HTMLElement;
  status: HTMLElement;
  autoSend: HTMLInputElement;
  send: HTMLButtonElement;
}

export interface ComposeHandlers {
  onSend(text: string): void;
  onDraft(text: string): void;
  onAutoSend(on: boolean): void;
  /** True while the guided practice game is paused on a lesson card (build/12). */
  practicePaused?(): boolean;
}

export class Compose {
  private pub: PublicState | null = null;
  private priv: PrivateState | null = null;
  private composing = false;
  private turnKey = '';
  private lastSent = '';
  private lastDraft = '';
  private draftTimer: unknown = null;
  private connected = true;
  private atTable = false;

  constructor(
    private readonly el: ComposeElements,
    private readonly clock: ServerClock,
    private readonly timers: Timers,
    private readonly handlers: ComposeHandlers,
    autoSend: boolean,
  ) {
    el.autoSend.checked = autoSend;
    el.box.placeholder = DEFAULT_PLACEHOLDER;
    el.box.addEventListener('compositionstart', () => {
      this.composing = true;
    });
    el.box.addEventListener('compositionend', () => {
      this.composing = false;
      this.onInput();
    });
    el.box.addEventListener('input', (event) => {
      if (this.composing || (event as InputEvent).isComposing === true) return;
      this.onInput();
    });
    el.box.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing || this.composing) return;
      event.preventDefault();
      if (!this.el.send.disabled) this.send();
    });
    el.send.addEventListener('click', () => this.send());
    el.autoSend.addEventListener('change', () => {
      this.handlers.onAutoSend(el.autoSend.checked);
      if (el.autoSend.checked) this.flushDraft();
      this.render();
    });
  }

  private max(): number {
    return this.pub?.config.maxMessageChars ?? DEFAULT_CONFIG.maxMessageChars;
  }

  /** What the table would see: the server's cleaning of the box. */
  typed(): string {
    return cleanMessage(this.el.box.value, this.max());
  }

  isOpen(): boolean {
    return this.connected && this.pub !== null && this.priv !== null && myTurnOpen(this.pub, this.priv, this.clock.now());
  }

  /** Drop pending traffic on disconnect. Only fresh input or a new turn may start a draft again. */
  setConnected(connected: boolean): void {
    this.connected = connected;
    if (!connected) this.cancelTimer();
    this.render();
  }

  private onInput(): void {
    const box = this.el.box;
    const value = box.value;
    const caret = box.selectionStart ?? value.length;
    const stripped = normaliseTyping(value).slice(0, this.max());
    if (stripped !== value) {
      const position = Math.min(stripped.length, normaliseTyping(value.slice(0, caret)).length);
      box.value = stripped;
      box.setSelectionRange(position, position);
    }
    this.scheduleDraft();
    this.render();
  }

  /** Table mode (build/15): the ice breaker question stays out of the compose box. Applies on the next snapshot. */
  setAtTable(on: boolean): void {
    this.atTable = on;
  }

  /** Called on every snapshot. */
  setState(pub: PublicState, priv: PrivateState): void {
    this.pub = pub;
    this.priv = priv;
    const question = isIcebreaker(pub) ? (pub.icebreaker?.question ?? null) : null;
    if (question !== null) {
      this.el.question.innerHTML = '';
      const label = this.el.question.ownerDocument.createElement('span');
      label.textContent = 'Ice breaker';
      this.el.question.append(label, this.el.question.ownerDocument.createTextNode(question));
      // In table mode the question is the card in the middle, then the panel's copy (build/15 section 3.1).
      this.el.question.hidden = this.atTable;
      this.el.box.placeholder = ICEBREAKER_PLACEHOLDER;
    } else {
      this.el.question.hidden = true;
      this.el.box.placeholder = DEFAULT_PLACEHOLDER;
    }
    if (isMySpeakingTurn(pub, priv) && priv.sentText !== null) this.lastSent = priv.sentText;
    this.trackTurn();
    this.render();
  }

  /** The turn is identified by its end time; a challenge answer is a new turn. */
  private trackTurn(): void {
    const pub = this.pub;
    const priv = this.priv;
    if (pub === null || priv === null) return;
    const key = isMySpeakingTurn(pub, priv) && pub.turnEndsAt !== null ? String(pub.turnEndsAt) : '';
    if (key === this.turnKey) return;
    if (this.lastSent !== '' && this.typed() === this.lastSent) this.el.box.value = '';
    this.turnKey = key;
    this.lastSent = isMySpeakingTurn(pub, priv) && priv.sentText !== null ? priv.sentText : '';
    this.lastDraft = '';
    this.cancelTimer();
    if (key !== '') this.flushDraft();
  }

  private cancelTimer(): void {
    if (this.draftTimer !== null) {
      this.timers.clearTimeout(this.draftTimer);
      this.draftTimer = null;
    }
  }

  private scheduleDraft(): void {
    if (!this.el.autoSend.checked || this.draftTimer !== null || !this.isOpen()) return;
    this.draftTimer = this.timers.setTimeout(() => {
      this.draftTimer = null;
      this.flushDraft();
    }, DRAFT_THROTTLE_MS);
  }

  private flushDraft(): void {
    this.cancelTimer();
    if (!this.el.autoSend.checked || !this.isOpen()) return;
    const typed = this.typed();
    if (typed === '' || typed === this.lastDraft) return;
    this.lastDraft = typed;
    this.lastSent = typed;
    this.handlers.onDraft(this.el.box.value.trim());
  }

  send(): void {
    if (!this.isOpen()) return;
    const typed = this.typed();
    if (typed === '') return;
    this.cancelTimer();
    this.lastSent = typed;
    this.lastDraft = typed;
    this.handlers.onSend(this.el.box.value.trim());
    this.render();
  }

  /** Every animation frame. */
  tick(): void {
    if (this.pub === null || this.priv === null) return;
    if (this.draftTimer !== null && this.pub.turnEndsAt !== null && this.clock.msUntil(this.pub.turnEndsAt) < FINAL_DRAFT_MS) {
      this.flushDraft();
    }
    if (isMySpeakingTurn(this.pub, this.priv)) this.render();
  }

  render(): void {
    const pub = this.pub;
    const priv = this.priv;
    const typed = this.typed();
    const max = this.max();
    setText(this.el.count, `${this.el.box.value.length}/${max}`);
    if (pub === null || priv === null) {
      this.el.send.disabled = true;
      return;
    }
    const open = this.isOpen();
    const panel = this.el.panel;
    panel.classList.remove('my-turn', 'sent', 'edited');
    let label = 'Send';
    let enabled = false;
    if (open) {
      const sentText = priv.submitted ? priv.sentText : null;
      if (sentText === null) {
        panel.classList.add('my-turn');
        enabled = typed !== '';
      } else if (typed === sentText) {
        panel.classList.add('sent');
        label = 'Sent';
      } else {
        panel.classList.add('edited');
        label = 'Update';
        enabled = typed !== '';
      }
    }
    setText(this.el.send, label);
    this.el.send.disabled = !enabled;
    this.el.panel.classList.toggle('open-turn', open);
    const seconds = pub.turnEndsAt !== null ? this.clock.secondsUntil(pub.turnEndsAt) : 0;
    let status: string;
    if (!this.connected) status = 'Connection lost. Keep drafting; send after reconnecting.';
    else if (open && this.handlers.practicePaused?.() === true) {
      status = priv.submitted ? 'Saved. You can update it before resuming the tutorial.' : 'Practice is paused. Take your time to type and send.';
    } else status = composeStatus(pub, priv, { open, seconds, typed, autoSend: this.el.autoSend.checked });
    setText(this.el.status, status);
  }

  /** Empties the box and resets the turn tracking (a game reset). */
  clear(): void {
    this.cancelTimer();
    this.el.box.value = '';
    this.turnKey = '';
    this.lastSent = '';
    this.lastDraft = '';
    this.pub = null;
    this.priv = null;
    this.render();
  }
}
