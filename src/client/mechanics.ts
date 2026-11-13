// "Watch a round" replay (build/07 section 10). A local, deterministic illustration that never
// connects to the server. The table defaults to the player's view: name tags never show a role.
// Private facts appear only in beats whose view is explicitly labelled as an instructional
// cutaway, and final roles appear only in the labelled game-over beat. Durations, the phase strip,
// tallies, and counts are computed from the beat data and the shared rules.

import { DEFAULT_CONFIG, STATUS_REPORT_LIMIT, cleanMessage } from '../shared/protocol.js';
import { isHtmlElement } from './dom.js';
import { trapFocus } from './tutorial.js';
import type { Timers } from './platform.js';

export const REPLAY_SEATS = Object.freeze(['Ash', 'Birch', 'Cedar', 'Dune', 'Ember', 'Fern'] as const);
export type ReplaySeat = (typeof REPLAY_SEATS)[number];

/** Scenario facts. Not public UI state: only labelled cutaways and the game-over beat show them. */
export const REPLAY_ROLES: Readonly<Record<ReplaySeat, { role: string; kind: 'human' | 'AI' }>> = Object.freeze({
  Ash: { role: 'Examiner', kind: 'human' },
  Birch: { role: 'Infiltrator (Mastermind)', kind: 'AI' },
  Cedar: { role: 'Hunter (you)', kind: 'human' },
  Dune: { role: 'Hunter', kind: 'human' },
  Ember: { role: 'Infiltrator', kind: 'AI' },
  Fern: { role: 'Guardian', kind: 'human' },
});

const COLOURS: Readonly<Record<ReplaySeat, string>> = Object.freeze({
  Ash: '#e63946',
  Birch: '#2a9d8f',
  Cedar: '#e9c46a',
  Dune: '#8338ec',
  Ember: '#3a86ff',
  Fern: '#06d6a0',
});

export const REPLAY_PHASES = Object.freeze(['Blackout', 'Lights on', 'Status vote', 'Discussion', 'Accuse', 'Trial', 'Vote', 'Verdict'] as const);
export type ReplayPhase = (typeof REPLAY_PHASES)[number] | 'Introduction' | 'End conditions';

export type ReplayView = 'player' | 'private' | 'gameover';

export interface ReplaySeatState {
  ring?: 'ally' | 'protect' | 'examine' | 'vote' | 'accuse' | 'suspect' | 'speaker';
  bubble?: { html: string; kind: 'say' | 'pass' | 'typing' };
  badge?: string;
  hand?: boolean;
}

export interface Beat {
  phase: ReplayPhase;
  ms: number;
  caption: string;
  view: ReplayView;
  /** Required for `private` and `gameover` views: who can see this and why. */
  viewLabel?: string;
  out: ReplaySeat[];
  seats: Partial<Record<ReplaySeat, ReplaySeatState>>;
  /** Trusted panel HTML: a replica of the real HUD for this beat. */
  panel: string;
}

/** A strict majority of `n` voters. */
export function majorityOf(n: number): number {
  return Math.floor(n / 2) + 1;
}

/** Accusations needed with `living` players: a majority of the other living players. */
export function accusationThreshold(living: number): number {
  return Math.floor((living - 1) / 2) + 1;
}

const LIVING_AFTER_NIGHT: ReplaySeat[] = ['Ash', 'Birch', 'Cedar', 'Ember', 'Fern'];
const STATUS_HANDS: ReplaySeat[] = ['Ash', 'Cedar', 'Fern'];
const ACCUSE_BIRCH: ReplaySeat[] = ['Ash', 'Cedar', 'Fern'];
const ACCUSE_CEDAR: ReplaySeat[] = ['Birch', 'Ember'];
const VOTE_BIRCH: ReplaySeat[] = ['Ash', 'Cedar', 'Fern'];
export const REPLAY_MESSAGES = Object.freeze({
  icebreaker: 'the last time i got lost i asked a stranger for directions',
  first: 'ember answered that too fast. nobody remembers a bus route like that',
  second: 'i just like buses. birch is the one who stayed quiet all night',
  draft: 'birch gave a thumbs down before i said a word. why so quick',
  defence: 'i was thinking. quiet is not a crime',
});

function hands(seats: readonly ReplaySeat[]): Partial<Record<ReplaySeat, ReplaySeatState>> {
  return Object.fromEntries(seats.map((s) => [s, { hand: true }]));
}

export function buildBeats(): Beat[] {
  const living = LIVING_AFTER_NIGHT.length;
  const required = majorityOf(living);
  const needed = accusationThreshold(living);
  const hunters = LIVING_AFTER_NIGHT.filter((s) => REPLAY_ROLES[s].kind === 'human').length;
  const infiltrators = living - hunters;
  const draftCount = Array.from(cleanMessage(REPLAY_MESSAGES.draft, DEFAULT_CONFIG.maxMessageChars)).length;
  const birchOnTrial = ACCUSE_BIRCH.length >= needed;
  const cedarOnTrial = ACCUSE_CEDAR.length >= needed;
  const report = `Day 1 morning report: <b>${hunters} Hunters</b> and <b>${infiltrators} Infiltrators</b> remained.`;
  return [
    {
      phase: 'Introduction',
      ms: 7_000,
      view: 'private',
      viewLabel: "Cedar's own screen: only Cedar sees the YOU marker and Cedar's role card",
      caption: 'Six seats, shuffled codenames and looks. A look says nothing about a team. You are Cedar.',
      out: [],
      seats: { Cedar: { ring: 'speaker' } },
      panel: '<p class="hint">Your role card: <b>Cedar</b> · Human · the Hunters.</p>',
    },
    {
      phase: 'Blackout',
      ms: 6_000,
      view: 'private',
      viewLabel: 'Instructional view: only the Infiltrators see their partners, and only during a blackout',
      caption: 'The lights go out. The Infiltrators see their partners with a pink ring. Nobody else does.',
      out: [],
      seats: { Birch: { ring: 'ally' }, Ember: { ring: 'ally' } },
      panel: '<p class="hint">Hunters see only the dark. Cedar has nothing to click.</p>',
    },
    {
      phase: 'Blackout',
      ms: 6_000,
      view: 'private',
      viewLabel: 'Instructional view: the Mastermind’s screen',
      caption: 'The Mastermind lines up Dune, then presses Erase to confirm. Only a confirmed selection counts.',
      out: [],
      seats: { Dune: { ring: 'vote' } },
      panel: '<p class="selected">You have selected <b>Dune</b> to erase.</p>',
    },
    {
      phase: 'Blackout',
      ms: 6_000,
      view: 'private',
      viewLabel: 'Instructional view: what the partner sees',
      caption: 'A partner presses Suggest. A suggestion is a signal; it erases nobody by itself.',
      out: [],
      seats: { Ash: { ring: 'accuse' } },
      panel: '<ul class="blackout-feed"><li>Birch has selected Dune to erase</li><li>Ember has suggested Ash to erase</li></ul>',
    },
    {
      phase: 'Blackout',
      ms: 6_500,
      view: 'private',
      viewLabel: 'Instructional view: the Guardian and Examiner act privately',
      caption: 'The Guardian shields Ash. The Examiner examines Ember. Nobody else learns either choice.',
      out: [],
      seats: { Ash: { ring: 'protect' }, Ember: { ring: 'examine' } },
      panel: '<p class="selected">Fern shielded <b>Ash</b>. Ash is examining <b>Ember</b>.</p>',
    },
    {
      phase: 'Lights on',
      ms: 7_000,
      view: 'player',
      caption: 'Dune is out. The table sees no role. Only the Examiner gets the examination result.',
      out: ['Dune'],
      seats: {},
      panel: '<p class="hint">The lights are back. Listen to the Narrator.</p>',
    },
    {
      phase: 'Status vote',
      ms: 7_500,
      view: 'player',
      caption: `${STATUS_HANDS.length} of ${living} living players raise a hand; ${required} are needed. The table hears ${hunters} Hunters and ${infiltrators} Infiltrators remain, and one of ${STATUS_REPORT_LIMIT} reports is spent.`,
      out: ['Dune'],
      seats: hands(STATUS_HANDS),
      panel:
        `<p class="tally"><b>${STATUS_HANDS.length}/${living}</b> hands raised. <b>${required}</b> needed. <b>${STATUS_REPORT_LIMIT - 1}/${STATUS_REPORT_LIMIT}</b> reports remain.</p>` +
        `<p class="status-report-last">${report}</p>`,
    },
    {
      phase: 'Discussion',
      ms: 8_000,
      view: 'player',
      caption: 'Day 1 opens with an ice breaker about ordinary human life, what most of this table really are. The AI have to make their answers up.',
      out: ['Dune'],
      seats: { Ash: { ring: 'speaker', bubble: { html: REPLAY_MESSAGES.icebreaker, kind: 'say' } } },
      panel: '<div class="icebreaker-question"><span>Ice breaker</span>When did you last ask a stranger for help</div>',
    },
    {
      phase: 'Discussion',
      ms: 5_500,
      view: 'player',
      caption: 'Turns go in seat order. While Birch types, nobody sees the text until the turn ends.',
      out: ['Dune'],
      seats: { Birch: { ring: 'speaker', bubble: { html: '• • •', kind: 'typing' } } },
      panel: '<p class="hint"><b>Birch</b> is typing.</p>',
    },
    {
      phase: 'Discussion',
      ms: 6_500,
      view: 'player',
      caption: "Birch's turn ends and the message appears. Thumbs go up together after a short interval.",
      out: ['Dune'],
      seats: { Birch: { ring: 'speaker', bubble: { html: REPLAY_MESSAGES.first, kind: 'say' } }, Ash: { badge: '👍' }, Fern: { badge: '👎' } },
      panel: '<p class="muted">Public gestures appear together after a short interval.</p>',
    },
    {
      phase: 'Discussion',
      ms: 7_000,
      view: 'player',
      caption: "Ember's message replaces Birch's. There is no speech log: remember who said what.",
      out: ['Dune'],
      seats: { Ember: { ring: 'speaker', bubble: { html: REPLAY_MESSAGES.second, kind: 'say' } } },
      panel: '<p class="hint"><b>Ember</b> spoke. The previous bubble is gone.</p>',
    },
    {
      phase: 'Discussion',
      ms: 6_000,
      view: 'private',
      viewLabel: "Cedar's own screen: the red border and gold box are only on your turn, only for you",
      caption: 'Your turn: the screen edges flush red and the box glows gold. Send, edit, and send again before the deadline.',
      out: ['Dune'],
      seats: { Cedar: { ring: 'speaker' } },
      panel: `<p class="muted">${draftCount}/${DEFAULT_CONFIG.maxMessageChars} · Your turn: 12s to send.</p>`,
    },
    {
      phase: 'Accuse',
      ms: 8_000,
      view: 'player',
      caption: `${ACCUSE_BIRCH.length} of the other ${living - 1} accuse Birch; ${ACCUSE_CEDAR.length} of ${living - 1} accuse Cedar. ${needed} are needed, so only ${birchOnTrial ? 'Birch' : 'nobody'} stands trial.`,
      out: ['Dune'],
      seats: { Birch: { ring: 'suspect', badge: `ON TRIAL · ${ACCUSE_BIRCH.length}/${living - 1}` }, Cedar: { badge: `${ACCUSE_CEDAR.length}/${living - 1}` } },
      panel: `<p class="hint">Birch: Ash, Cedar and Fern (${ACCUSE_BIRCH.length}/${living - 1}${birchOnTrial ? '; on trial' : ''}). Cedar: Birch and Ember (${ACCUSE_CEDAR.length}/${living - 1}${cedarOnTrial ? '; on trial' : ''}).</p>`,
    },
    {
      phase: 'Trial',
      ms: 6_500,
      view: 'player',
      caption: 'Each accused player gets one defence turn. Everyone else can react, not speak.',
      out: ['Dune'],
      seats: { Birch: { ring: 'speaker', bubble: { html: REPLAY_MESSAGES.defence, kind: 'say' } } },
      panel: '<p class="hint"><b>Trial.</b> <b>Birch</b> is defending now. You cannot speak now.</p>',
    },
    {
      phase: 'Vote',
      ms: 7_000,
      view: 'player',
      caption: 'The accused are called in turn. Birch cannot vote for Birch. Each player has one vote, shown when the hands go up together.',
      out: ['Dune'],
      seats: { ...hands(VOTE_BIRCH), Birch: { ring: 'suspect', badge: `${VOTE_BIRCH.length} votes` } },
      panel: `<ul class="hand-tally"><li><b>Birch</b>: ${VOTE_BIRCH.length} hands (Ash, Cedar and Fern)</li></ul>`,
    },
    {
      phase: 'Verdict',
      ms: 7_000,
      view: 'player',
      caption: 'Birch is voted out. The role stays hidden, and the dated morning report does not change.',
      out: ['Dune', 'Birch'],
      seats: {},
      panel: `<p class="status-report-last">${report}</p>`,
    },
    {
      phase: 'End conditions',
      ms: 8_000,
      view: 'gameover',
      viewLabel: 'Game over example: only now does every seat show its role',
      caption: 'Hunters win by voting out every Infiltrator. Infiltrators win once they equal or outnumber the Hunters. Roles are shown only at game over.',
      out: ['Dune', 'Birch'],
      seats: {},
      panel: `<ul class="replay-roles">${REPLAY_SEATS.map((s) => `<li><b>${s}</b>: ${REPLAY_ROLES[s].role} · ${REPLAY_ROLES[s].kind}</li>`).join('')}</ul>`,
    },
  ];
}

export const REPLAY_BEATS: readonly Beat[] = Object.freeze(buildBeats());

export function totalDurationMs(beats: readonly Beat[] = REPLAY_BEATS): number {
  return beats.reduce((sum, beat) => sum + beat.ms, 0);
}

/** "About 2 minutes" style text, computed from the beat data. */
export function durationText(beats: readonly Beat[] = REPLAY_BEATS): string {
  const seconds = Math.round(totalDurationMs(beats) / 1000);
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes} min ${String(rest).padStart(2, '0')} s`;
}

export interface MechanicsHandlers {
  onDone(): void;
  onMainMenu(): void;
}

export class Mechanics {
  private index = 0;
  private playing = false;
  private timer: unknown = null;
  private opener: HTMLElement | null = null;
  private readonly card: HTMLElement;

  constructor(
    private readonly root: HTMLElement,
    private readonly timers: Timers,
    private readonly handlers: MechanicsHandlers,
    private readonly beats: readonly Beat[] = REPLAY_BEATS,
  ) {
    root.innerHTML =
      '<div class="card mech-card" role="dialog" aria-modal="true" aria-labelledby="mech-title">' +
      '<div class="mech-head"><h2 id="mech-title">Watch a round</h2><span class="mech-duration muted"></span>' +
      '<button type="button" class="small mech-close" aria-label="Close replay" title="Close (Esc)">✕</button></div>' +
      `<div class="mech-strip">${REPLAY_PHASES.map((p) => `<span class="tut-pill" data-phase="${p}">${p}</span>`).join('')}</div>` +
      '<p class="mech-view" hidden></p><div class="mech-stage"><ol class="mech-seats" aria-label="Example table"></ol></div>' +
      '<div class="mech-panel"></div><p class="mech-caption" aria-live="polite"></p>' +
      '<div class="mech-progress" role="progressbar" aria-label="Replay progress" aria-valuemin="0"><span></span></div>' +
      '<div class="tut-nav"><button type="button" class="mech-home">Main menu</button><div class="spacer"></div>' +
      '<button type="button" class="mech-back">Back</button><button type="button" class="mech-play">Pause</button>' +
      '<button type="button" class="primary mech-next">Next</button></div></div>';
    this.card = root.querySelector('.mech-card') as HTMLElement;
    (root.querySelector('.mech-duration') as HTMLElement).textContent = durationText(beats);
    root.addEventListener('click', (event) => {
      const target = event.target as Element;
      if (target === root || target.closest('.mech-close') !== null) return this.close();
      if (target.closest('.mech-home') !== null) return handlers.onMainMenu();
      if (target.closest('.mech-back') !== null) return this.step(-1);
      if (target.closest('.mech-next') !== null) {
        if (this.index >= this.beats.length - 1) {
          this.close();
          handlers.onDone();
        } else this.step(1);
        return;
      }
      if (target.closest('.mech-play') !== null) this.toggle();
    });
    root.addEventListener('keydown', (event) => {
      if (root.hidden) return;
      const keys = ['Escape', 'ArrowLeft', 'ArrowRight', ' '];
      if (keys.includes(event.key)) {
        event.preventDefault();
        event.stopPropagation();
      }
      if (event.key === 'Escape') this.close();
      else if (event.key === 'ArrowLeft') this.step(-1);
      else if (event.key === 'ArrowRight') this.step(1);
      else if (event.key === ' ') this.toggle();
      else if (event.key === 'Tab') trapFocus(this.card, event);
    });
  }

  isOpen(): boolean {
    return !this.root.hidden;
  }

  beatIndex(): number {
    return this.index;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  open(): void {
    const active = this.root.ownerDocument.activeElement;
    this.opener = isHtmlElement(active) && !this.root.contains(active) ? active : null;
    this.root.hidden = false;
    this.index = 0;
    this.playing = true;
    this.render();
    this.schedule();
    (this.root.querySelector('.mech-next') as HTMLElement).focus();
  }

  close(): void {
    if (this.root.hidden) return;
    this.cancel();
    this.playing = false;
    this.root.hidden = true;
    const opener = this.opener;
    this.opener = null;
    if (opener !== null && opener.isConnected) opener.focus();
  }

  private cancel(): void {
    if (this.timer !== null) this.timers.clearTimeout(this.timer);
    this.timer = null;
  }

  private schedule(): void {
    this.cancel();
    if (!this.playing) return;
    const beat = this.beats[this.index];
    if (beat === undefined) return;
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      if (this.index >= this.beats.length - 1) {
        this.playing = false;
        this.render();
        return;
      }
      this.index += 1;
      this.render();
      this.schedule();
    }, beat.ms);
  }

  private toggle(): void {
    this.playing = !this.playing;
    if (this.playing && this.index >= this.beats.length - 1) this.index = 0;
    this.render();
    this.schedule();
  }

  private step(delta: number): void {
    this.index = Math.min(this.beats.length - 1, Math.max(0, this.index + delta));
    this.render();
    this.schedule();
  }

  private render(): void {
    const beat = this.beats[this.index];
    if (beat === undefined) return;
    for (const pill of this.root.querySelectorAll<HTMLElement>('.mech-strip .tut-pill')) {
      pill.classList.toggle('active', pill.dataset.phase === beat.phase);
    }
    const view = this.root.querySelector('.mech-view') as HTMLElement;
    view.hidden = beat.view === 'player';
    view.textContent = beat.viewLabel ?? '';
    view.dataset.view = beat.view;
    const seats = this.root.querySelector('.mech-seats') as HTMLElement;
    seats.innerHTML = REPLAY_SEATS.map((name, i) => {
      const state = beat.seats[name] ?? {};
      const out = beat.out.includes(name);
      const angle = Math.PI / 2 + (2 * Math.PI * (i - 2)) / REPLAY_SEATS.length;
      const x = 50 + 38 * Math.cos(angle);
      const y = 50 + 34 * Math.sin(angle);
      const tag = beat.view === 'gameover' ? `${name} · ${REPLAY_ROLES[name].role.replace(' (you)', '')}` : out ? `✕ ${name}` : name;
      const bubble = state.bubble !== undefined ? `<span class="bubble ${state.bubble.kind}">${state.bubble.html}</span>` : '';
      const badge = state.badge !== undefined ? `<span class="badge">${state.badge}</span>` : '';
      const hand = state.hand === true ? '<span class="seat-hand" aria-label="hand raised">✋</span>' : '';
      return (
        `<li class="mech-seat${out ? ' dead' : ''}${state.ring !== undefined ? ` ring-${state.ring}` : ''}" style="--x:${x.toFixed(1)}%;--y:${y.toFixed(1)}%;--c:${COLOURS[name]}">` +
        `${bubble}${badge}${hand}<span class="seat-figure" aria-hidden="true"></span><span class="tag">${tag}${out && beat.view !== 'gameover' ? ' <small>out</small>' : ''}</span></li>`
      );
    }).join('');
    (this.root.querySelector('.mech-panel') as HTMLElement).innerHTML = beat.panel;
    (this.root.querySelector('.mech-caption') as HTMLElement).textContent = beat.caption;
    const elapsed = this.beats.slice(0, this.index + 1).reduce((s, b) => s + b.ms, 0);
    const progress = this.root.querySelector('.mech-progress') as HTMLElement;
    progress.setAttribute('aria-valuemax', String(totalDurationMs(this.beats)));
    progress.setAttribute('aria-valuenow', String(elapsed));
    (progress.querySelector('span') as HTMLElement).style.width = `${((elapsed / totalDurationMs(this.beats)) * 100).toFixed(1)}%`;
    (this.root.querySelector('.mech-back') as HTMLButtonElement).disabled = this.index === 0;
    (this.root.querySelector('.mech-play') as HTMLElement).textContent = this.playing ? 'Pause' : 'Play';
    (this.root.querySelector('.mech-next') as HTMLElement).textContent = this.index === this.beats.length - 1 ? "Let's play" : 'Next';
  }
}
