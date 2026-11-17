// DOM fallback for the table view (build/07 section 7.9, build/11 Q-16). Seats sit on an ellipse
// with name tags, rings, the single speech bubble, reaction and count badges, raised hands, and
// accusation lines. It needs no WebGL or media, so the game stays playable when they fail. The
// figures are mouse targets only (tabindex -1): the action panel is the keyboard path to every pick.

import type { InfiltratorSide, Phase, PublicPlayer } from '../../shared/protocol.js';
import { escapeHtml } from '../dom.js';
import type { Elimination } from '../eliminations.js';
import type { Timers } from '../platform.js';
import type { AccusationLine, BadgeStyle, BubbleKind, Rect, RingKind, SceneView, TableChallenge } from './types.js';

interface Reaction {
  seat: number;
  at: number;
  element: HTMLElement;
}

export interface TableViewOptions {
  onPick(seat: number): void;
  timers: Timers;
  firstPerson: boolean;
}

export class TableView implements SceneView {
  private readonly root: HTMLElement;
  private readonly seatsList: HTMLOListElement;
  private readonly lines: SVGSVGElement;
  private readonly caption: HTMLElement;
  private seats = new Map<number, HTMLLIElement>();
  private players: PublicPlayer[] = [];
  private yourSeat: number | null = null;
  private selectable = new Set<number>();
  private reactions: Reaction[] = [];
  private bubbleSeat: number | null = null;
  private dealKey = '';
  private first: boolean;
  private readonly effectTimers = new Set<unknown>();

  constructor(
    private readonly host: HTMLElement,
    private readonly options: TableViewOptions,
  ) {
    const doc = host.ownerDocument;
    this.first = options.firstPerson;
    this.root = doc.createElement('div');
    this.root.className = 'table2d';
    this.root.innerHTML = '<div class="table2d-felt" aria-hidden="true"></div>';
    this.lines = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.lines.setAttribute('class', 'table2d-lines');
    this.lines.setAttribute('viewBox', '0 0 100 100');
    this.lines.setAttribute('preserveAspectRatio', 'none');
    this.lines.setAttribute('aria-hidden', 'true');
    this.seatsList = doc.createElement('ol');
    this.seatsList.className = 'table2d-seats';
    this.seatsList.setAttribute('aria-label', 'Players at the table');
    this.caption = doc.createElement('div');
    this.caption.className = 'caption';
    this.caption.hidden = true;
    this.root.append(this.lines, this.seatsList);
    host.append(this.root, this.caption);
    this.seatsList.addEventListener('click', (event) => {
      const figure = (event.target as Element).closest<HTMLElement>('[data-pick]');
      const seat = Number(figure?.dataset.pick);
      if (figure !== null && Number.isInteger(seat) && this.selectable.has(seat)) {
        this.options.onPick(seat);
      }
    });
  }

  /** The flat table keeps the thumbs and challenge controls in the action panel (build/15 section 1). */
  readonly supportsTableActions: boolean = false;

  get firstPerson(): boolean {
    return this.first;
  }

  setBubbleReactions(_on: boolean): void {
    // The action panel keeps the thumbs.
  }

  setTableChallenge(_state: TableChallenge): void {
    // The action panel keeps the challenge controls.
  }

  setPlayers(players: readonly PublicPlayer[], yourSeat: number | null, eliminations: readonly Elimination[], _side: InfiltratorSide): void {
    const key = players.map((p) => `${p.seat}:${p.codename}`).join('|');
    this.players = [...players];
    this.yourSeat = yourSeat;
    if (key !== this.dealKey) {
      this.dealKey = key;
      this.build();
    }
    for (const player of players) {
      const li = this.seats.get(player.seat);
      if (li === undefined) continue;
      li.classList.toggle('dead', !player.alive);
      const name = li.querySelector<HTMLElement>('.tag-name');
      if (name !== null) name.textContent = player.alive ? player.codename : `✕ ${player.codename}`;
    }
    for (const elimination of eliminations) {
      const li = this.seats.get(elimination.seat);
      li?.classList.add(elimination.cause === 'vote' ? 'falling' : 'struck');
    }
  }

  private build(): void {
    this.seatsList.replaceChildren();
    this.seats.clear();
    this.reactions = [];
    this.bubbleSeat = null;
    const doc = this.host.ownerDocument;
    const count = this.players.length;
    const mineIndex = this.players.findIndex((p) => p.seat === this.yourSeat);
    this.players.forEach((player, index) => {
      // Your seat sits at the bottom of the ellipse; the rest follow clockwise.
      const offset = mineIndex >= 0 ? index - mineIndex : index;
      const angle = Math.PI / 2 + (2 * Math.PI * offset) / Math.max(1, count);
      const x = 50 + 40 * Math.cos(angle);
      const y = 50 + 36 * Math.sin(angle);
      const li = doc.createElement('li');
      li.className = 'seat';
      li.dataset.seat = String(player.seat);
      li.style.setProperty('--x', `${x.toFixed(2)}%`);
      li.style.setProperty('--y', `${y.toFixed(2)}%`);
      li.style.setProperty('--c', player.look.color);
      li.style.setProperty('--s', player.look.skin);
      const mine = player.seat === this.yourSeat;
      if (mine) li.classList.add('me');
      li.innerHTML =
        `<div class="seat-bubble" hidden></div>` +
        `<div class="seat-badges"></div>` +
        `<span class="seat-hand" hidden aria-hidden="true">✋</span>` +
        `<button type="button" class="seat-figure" tabindex="-1" data-pick="${player.seat}" aria-label="${escapeHtml(player.codename)}">` +
        `${mine ? '<span class="seat-arrow" aria-hidden="true">▼</span>' : ''}` +
        `<span class="seat-head"></span><span class="seat-body"></span></button>` +
        `<span class="tag"><span class="swatch"></span>${mine ? '<span class="you">YOU</span>' : ''}` +
        `<span class="tag-name">${escapeHtml(player.codename)}</span><span class="tag-role"></span></span>`;
      this.seatsList.append(li);
      this.seats.set(player.seat, li);
    });
  }

  setPhase(phase: Phase, _side: InfiltratorSide, lit: number | null): void {
    this.root.dataset.phase = phase;
    for (const [seat, li] of this.seats) li.classList.toggle('lit', seat === lit);
  }

  setSelectable(seats: readonly number[] | null): void {
    this.selectable = new Set(seats ?? []);
    this.root.classList.toggle('selecting', this.selectable.size > 0);
    for (const [seat, li] of this.seats) li.classList.toggle('selectable', this.selectable.has(seat));
  }

  clearRings(): void {
    for (const li of this.seats.values()) {
      for (const name of [...li.classList]) if (name.startsWith('ring-')) li.classList.remove(name);
      delete li.dataset.ring;
    }
  }

  setRing(seat: number, kind: RingKind): void {
    const li = this.seats.get(seat);
    if (li === undefined) return;
    for (const name of [...li.classList]) if (name.startsWith('ring-')) li.classList.remove(name);
    li.classList.add(`ring-${kind}`);
    li.dataset.ring = kind;
  }

  showBubble(seat: number, html: string, kind: BubbleKind): void {
    this.clearBubbles();
    const li = this.seats.get(seat);
    const bubble = li?.querySelector<HTMLElement>('.seat-bubble');
    if (li === undefined || bubble === null || bubble === undefined) return;
    bubble.className = `seat-bubble bubble ${kind}`;
    bubble.innerHTML = html;
    bubble.hidden = false;
    this.bubbleSeat = seat;
    this.updateCaption(seat, html, kind);
  }

  private updateCaption(seat: number, html: string, kind: BubbleKind): void {
    const player = this.players.find((p) => p.seat === seat);
    // In the flat view you can see every bubble, so a caption only shows for your own message in first person.
    if (!this.first || seat !== this.yourSeat || player?.alive !== true) {
      this.caption.hidden = true;
      return;
    }
    this.caption.className = `caption ${kind}`;
    this.caption.innerHTML = `<b>You</b><span>${html}</span>`;
    this.caption.hidden = false;
  }

  clearBubbles(): void {
    for (const li of this.seats.values()) {
      const bubble = li.querySelector<HTMLElement>('.seat-bubble');
      if (bubble !== null && !bubble.classList.contains('typing')) {
        bubble.hidden = true;
        bubble.innerHTML = '';
        bubble.className = 'seat-bubble';
      }
    }
    this.bubbleSeat = null;
    this.caption.hidden = true;
  }

  setTyping(seat: number | null): void {
    for (const [s, li] of this.seats) {
      const typing = s === seat;
      li.classList.toggle('typing', typing);
      const bubble = li.querySelector<HTMLElement>('.seat-bubble');
      if (bubble === null) continue;
      if (typing && this.bubbleSeat !== s) {
        bubble.className = 'seat-bubble bubble typing';
        bubble.innerHTML = '<span aria-hidden="true">• • •</span>';
        bubble.hidden = false;
      } else if (!typing && bubble.classList.contains('typing')) {
        bubble.className = 'seat-bubble';
        bubble.innerHTML = '';
        bubble.hidden = true;
      }
    }
  }

  setSpeaker(seat: number | null, talkMs = 0): void {
    for (const [s, li] of this.seats) {
      li.classList.toggle('spotlight', s === seat);
      li.classList.toggle('talking', s === seat && talkMs > 0);
    }
  }

  showReaction(seat: number, emoji: string, style: BadgeStyle, at: number): void {
    const li = this.seats.get(seat);
    const badges = li?.querySelector<HTMLElement>('.seat-badges');
    if (badges === null || badges === undefined) return;
    const element = this.host.ownerDocument.createElement('span');
    element.className = `badge ${style}`;
    element.textContent = emoji;
    badges.append(element);
    this.reactions.push({ seat, at, element });
  }

  clearReactions(before?: number): void {
    this.reactions = this.reactions.filter((reaction) => {
      if (before === undefined || reaction.at < before) {
        reaction.element.remove();
        return false;
      }
      return true;
    });
  }

  showBadge(seat: number, text: string, ms: number, style: BadgeStyle = 'default'): void {
    const badges = this.seats.get(seat)?.querySelector<HTMLElement>('.seat-badges');
    if (badges === null || badges === undefined) return;
    const element = this.host.ownerDocument.createElement('span');
    element.className = `badge count ${style === 'default' ? '' : style}`.trim();
    element.textContent = text;
    badges.append(element);
    this.afterEffect(() => element.remove(), ms);
  }

  setHands(seats: readonly number[]): void {
    const up = new Set(seats);
    for (const [seat, li] of this.seats) {
      const hand = li.querySelector<HTMLElement>('.seat-hand');
      if (hand !== null) hand.hidden = !up.has(seat);
      li.classList.toggle('hand-up', up.has(seat));
    }
  }

  /** Final vote lights (build/08 section 14): the flat table only marks the seats. */
  setVoteLights(target: number | null, voters: Iterable<number>): void {
    const lit = new Set(target === null ? [] : voters);
    for (const [seat, li] of this.seats) {
      li.classList.toggle('vote-target', seat === target);
      li.classList.toggle('vote-lit', lit.has(seat));
    }
  }

  setAccusationLines(lines: readonly AccusationLine[]): void {
    const doc = this.host.ownerDocument;
    this.lines.replaceChildren();
    for (const line of lines) {
      const from = this.seats.get(line.from);
      const to = this.seats.get(line.to);
      if (from === undefined || to === undefined) continue;
      const element = doc.createElementNS('http://www.w3.org/2000/svg', 'line');
      element.setAttribute('x1', from.style.getPropertyValue('--x').replace('%', ''));
      element.setAttribute('y1', from.style.getPropertyValue('--y').replace('%', ''));
      element.setAttribute('x2', to.style.getPropertyValue('--x').replace('%', ''));
      element.setAttribute('y2', to.style.getPropertyValue('--y').replace('%', ''));
      element.setAttribute('class', 'accusation-line');
      this.lines.append(element);
    }
  }

  setRoleTags(tags: ReadonlyMap<number, string>): void {
    for (const [seat, li] of this.seats) {
      const tag = li.querySelector<HTMLElement>('.tag-role');
      if (tag !== null) tag.textContent = tags.has(seat) ? ` · ${tags.get(seat) ?? ''}` : '';
    }
  }

  focusSelf(_ms: number): boolean {
    if (this.yourSeat === null) return false;
    const li = this.seats.get(this.yourSeat);
    if (li === undefined) return false;
    li.classList.add('found');
    this.afterEffect(() => li.classList.remove('found'), 1600);
    return true;
  }

  setAutoCamera(_on: boolean): void {
    // The flat view has no camera.
  }

  setFirstPerson(on: boolean): void {
    this.first = on;
    this.root.classList.toggle('first-person', on);
  }

  runReels(_ms: number): void {
    // No reels in the flat view.
  }

  voiceForSeat(seat: number): 'male' | 'female' {
    return seat % 2 === 0 ? 'male' : 'female';
  }

  screenRectOf(seat: number): Rect | null {
    const figure = this.seats.get(seat)?.querySelector<HTMLElement>('.seat-figure');
    if (figure === null || figure === undefined) return null;
    const box = figure.getBoundingClientRect();
    return { left: box.left, top: box.top, width: box.width, height: box.height };
  }

  private afterEffect(callback: () => void, ms: number): void {
    const handle = this.options.timers.setTimeout(() => {
      this.effectTimers.delete(handle);
      callback();
    }, ms);
    this.effectTimers.add(handle);
  }

  cancelEffects(): void {
    for (const handle of this.effectTimers) this.options.timers.clearTimeout(handle);
    this.effectTimers.clear();
    this.clearBubbles();
    this.clearReactions();
    for (const li of this.seats.values()) {
      li.classList.remove('found');
      li.querySelector('.seat-badges')?.replaceChildren();
    }
  }

  clear(): void {
    this.cancelEffects();
    this.seatsList.replaceChildren();
    this.lines.replaceChildren();
    this.seats.clear();
    this.players = [];
    this.reactions = [];
    this.dealKey = '';
    this.bubbleSeat = null;
    this.caption.hidden = true;
  }

  dispose(): void {
    this.clear();
    this.root.remove();
    this.caption.remove();
  }

  /** Test and guide helper: the seat element. */
  seatElement(seat: number): HTMLElement | null {
    return this.seats.get(seat) ?? null;
  }
}
