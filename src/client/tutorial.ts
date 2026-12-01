/// <reference types="vite/client" />
// Guided practice tutorial (build/12 sections 5 and 13 to 18). A welcome dialog offers a scripted
// practice game on the real game screen; one floating lesson card walks the player through it, with a
// spotlight on what to look at and a beacon on the control to click, timed to the voice. Progress is
// remembered, so a later visit can resume or jump to a chapter. The practice table (tutorialGame.ts)
// lives only in this tab: every action goes to it, never to the server. Loading this module touches
// no window or document; the voice player comes in as an option.

import type { ClientMessage, PrivateState, PublicState } from '../shared/protocol.js';
import type { SafeStorage } from './platform.js';
import type { UiTheme } from './preferences.js';
import {
  BASIC_LESSONS,
  TUTORIAL_BOT_SECONDS,
  TutorialGame,
  type BasicLesson,
  type TutorialBranch,
  type TutorialStep,
} from './tutorialGame.js';
import { placeTutorialCallout, type TutorialObstacle, type TutorialRect } from './tutorialLayout.js';
import { LESSONS, clipKey, lessonHtml, spokenText, type Lesson } from './tutorialLessons.js';
import './tutorial.css';

export const TUTORIAL_VERSION = 12;
export const TUTORIAL_SEEN_KEY = 'aah.tutorialSeen';
export const TUTORIAL_PROGRESS_KEY = 'aah.tutorialProgress';

/** True once this browser has seen the current tutorial. False when storage fails. */
export function tutorialSeen(storage: SafeStorage): boolean {
  const value = Number(storage.get(TUTORIAL_SEEN_KEY));
  return Number.isFinite(value) && value >= TUTORIAL_VERSION;
}

/** The furthest basic lesson ever reached and the blackout lessons finished. */
export interface TutorialProgress {
  step: BasicLesson;
  completed: TutorialBranch[];
}

const BRANCH_NAMES: readonly TutorialBranch[] = ['guardian', 'infiltrator'];

function basicIndex(step: string): number {
  return (BASIC_LESSONS as readonly string[]).indexOf(step);
}

/**
 * Cards that earlier versions of the tutorial had, and the card that teaches the same thing now. Progress saved on one
 * of them resumes from there instead of being forgotten.
 */
const RETIRED_STEPS: Readonly<Record<string, BasicLesson>> = Object.freeze({
  bot_message: 'speaker',
  thumbs_up: 'reactions',
  thumbs_down: 'reactions',
  compose_options: 'compose',
  bot_defence: 'defence_intro',
  defence_result: 'defence',
});

/** The saved progress, or null when there is none or it cannot be read. */
export function readTutorialProgress(storage: SafeStorage): TutorialProgress | null {
  const raw = storage.get(TUTORIAL_PROGRESS_KEY);
  if (raw === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const record = value as { step?: unknown; completed?: unknown };
  if (typeof record.step !== 'string') return null;
  const step = basicIndex(record.step) >= 0 ? (record.step as BasicLesson) : Object.hasOwn(RETIRED_STEPS, record.step) ? RETIRED_STEPS[record.step] : undefined;
  if (step === undefined) return null;
  const completed = Array.isArray(record.completed)
    ? BRANCH_NAMES.filter((branch) => (record.completed as unknown[]).includes(branch))
    : [];
  return { step, completed };
}

export interface TutorialVoicePlayer {
  readonly enabled: boolean;
  /** The reading speed. */
  readonly rate: number;
  say(clip: string, text: string): void;
  stop(): void;
  toggle(): boolean;
  /** Steps to the next reading speed and returns it. */
  cycleRate(): number;
  /** Seconds into `clip` while it plays, 0 while it starts, null when the voice should not be waited for. */
  position(clip: string): number | null;
  /** When the voice says `phrase` in `clip`, in seconds, or null. */
  cueAt(clip: string, phrase: string): number | null;
}

export interface TutorialOptions {
  /** Take over the game screen. */
  onStart(): void;
  /** Render a practice snapshot. */
  onState(state: { t: 'state'; pub: PublicState; priv: PrivateState }): void;
  /** Restore what was there before. */
  onClose(): void;
  onGesture(kind: 'thumbs_up' | 'thumbs_down'): void;
  onNarration(text: string): void;
  /** A real game is running behind practice. */
  liveTable(): boolean;
  /** A character's screen rectangle. */
  rectOf(seat: number): TutorialRect | null;
  voice?: TutorialVoicePlayer;
  /** Opens a real game from the end of the tutorial, when practice started from the main menu. */
  launch?: { available(): boolean; open(kind: 'create' | 'join'): void };
  /** Deals the role card, as a real game does, when the first lesson asks for it. */
  deal?(): void;
  /** Back is about to show an earlier step: drop what the table view drew since, so the next state redraws it. */
  onRewind?(): void;
  /** The interface look on screen, for the cards that name its colours. Lamplight when absent. */
  theme?(): UiTheme;
}

// ---------------------------------------------------------------------------
// Icons (24-unit grid, stroke currentColor)
// ---------------------------------------------------------------------------

const svg = (paths: string, cls = ''): string =>
  `<svg${cls === '' ? '' : ` class="${cls}"`} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;

const MARK =
  '<svg class="practice-mark" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="1" y="1" width="22" height="22" rx="6" fill="#12212a" stroke="#e6bd78" stroke-opacity=".5"/><path d="M12 5.5 18.5 12 12 18.5 5.5 12Z" fill="#e6bd78"/></svg>';
const EYE = svg('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>');
const TALK = svg('<path d="M4 5h16v11H9l-5 4Z"/><path d="M8 9.5h8M8 12.5h5"/>');
const MOON = svg('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/>');
const PACE = svg('<circle cx="12" cy="12" r="9"/><path d="M10 9v6M14 9v6"/>');
const SHIELD = svg('<path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6Z"/><path d="m9 12 2 2 4-4"/>');
const TARGET = svg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>');
const CHECK = svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>', 'practice-icon-check');
const CURSOR = svg('<path d="M6 3l12 9-5.5 1.2L15 20l-2.6 1.1-2.6-6.6L6 18Z"/>', 'practice-icon-cursor');
const SPEAKER = svg(
  '<path d="M4 9h4l5-4v14l-5-4H4Z"/><path class="practice-voice-wave" d="M16.5 9a4 4 0 0 1 0 6M19 6.5a7.5 7.5 0 0 1 0 11"/><path class="practice-voice-off" d="m16 9.5 5 5M21 9.5l-5 5"/>',
);
const POINTER =
  '<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false"><g class="practice-burst" fill="none" stroke="#e6bd78" stroke-width="2" stroke-linecap="round"><path d="M9 2.5v3.5M2.5 9H6M4.2 4.2l2.4 2.4"/></g>' +
  '<path d="M10 9l14 10-6.4 1.3 3.6 7.2-3 1.4-3.6-7.3L10 26Z" fill="#fff" stroke="#12212a" stroke-width="1.5" stroke-linejoin="round"/></svg>';

// ---------------------------------------------------------------------------
// Chapters and jumps
// ---------------------------------------------------------------------------

interface Chapter {
  name: string;
  title: string;
  steps: TutorialStep[];
}

/** The five basic chapters, in order, counted over the basic lessons except `lessons`. */
const CHAPTERS: readonly Chapter[] = (() => {
  const chapters: Chapter[] = [];
  for (const step of BASIC_LESSONS) {
    if (step === 'lessons') continue;
    const name = LESSONS[step].chapter;
    let chapter = chapters.find((c) => c.name === name);
    if (chapter === undefined) {
      chapter = { name, title: name.includes(' / ') ? name.slice(name.indexOf(' / ') + 3) : name, steps: [] };
      chapters.push(chapter);
    }
    chapter.steps.push(step);
  }
  return chapters;
})();

/** The welcome dialog's chapter chips: the first step of each basic chapter, plus the blackout lessons. */
export const JUMPS: readonly { label: string; step: TutorialStep }[] = Object.freeze([
  { label: 'The room', step: 'briefing' },
  { label: 'The ice breaker', step: 'icebreaker' },
  { label: 'React and speak', step: 'reactions' },
  { label: 'The trial', step: 'accuse' },
  { label: 'The verdict', step: 'vote' },
  { label: 'Blackout roles', step: 'lessons' },
]);

/**
 * Where Continue resumes: the first step of the saved step's chapter. Null without progress, before
 * `icebreaker`, or at `lessons`.
 */
export function resumePoint(progress: TutorialProgress | null): { step: TutorialStep; chapter: string } | null {
  if (progress === null || progress.step === 'lessons' || basicIndex(progress.step) < basicIndex('icebreaker')) return null;
  const chapter = CHAPTERS.find((c) => c.steps.includes(progress.step));
  const first = chapter?.steps[0];
  return chapter === undefined || first === undefined ? null : { step: first, chapter: chapter.title };
}

// ---------------------------------------------------------------------------
// Markup
// ---------------------------------------------------------------------------

const PREVIEW: readonly [string, string, string][] = [
  [EYE, 'Find your bearings', 'Get your role card and find your character in the room.'],
  [TALK, 'Break the ice', 'Answer the Narrator’s question, react to others, and take part in a trial.'],
  [MOON, 'Learn what happens next', 'Defend yourself, vote, then try the blackout roles.'],
];

const WELCOME_HTML =
  '<dialog class="practice-welcome" aria-labelledby="practice-welcome-title" aria-describedby="practice-welcome-description">' +
  '<button type="button" class="practice-welcome-x" data-practice-decline aria-label="Close" title="Close"><span aria-hidden="true">✕</span></button>' +
  '<div class="practice-welcome-art" aria-hidden="true"></div>' +
  '<div class="practice-welcome-inner">' +
  `<p class="practice-kicker">${MARK}<span>Before you join a table</span></p>` +
  '<h2 id="practice-welcome-title">Let’s show you around<span class="practice-period">.</span></h2>' +
  '<p id="practice-welcome-description">This game is about reading the people at the table and finding the players in disguise. Try a guided practice game to learn how it works.</p>' +
  `<ol class="practice-preview">${PREVIEW.map(([icon, title, text]) => `<li><span class="practice-preview-icon">${icon}</span><b>${title}</b><span class="practice-preview-text">${text}</span></li>`).join('')}</ol>` +
  `<div class="practice-expectation"><span class="practice-expectation-icon">${PACE}</span><p><b>About 9 minutes.</b> Leave whenever you like; next time you can pick up where you left off.</p></div>` +
  '<p class="practice-welcome-live" hidden>Your live table will keep running while you practise. You can close practice to return.</p>' +
  '<div class="practice-welcome-actions"><button type="button" class="primary" data-practice-start autofocus>Start guided practice</button>' +
  '<button type="button" data-practice-restart hidden>Start from the beginning</button>' +
  '<button type="button" data-practice-decline>Skip for now</button></div>' +
  '<div class="practice-jump" hidden><span class="practice-jump-label">Or jump to a chapter</span><div class="practice-jump-chips">' +
  `${JUMPS.map((j) => `<button type="button" data-jump="${j.step}">${j.label}</button>`).join('')}</div></div>` +
  '<p class="practice-return">You can open this again from How to play.</p>' +
  '</div></dialog>';

const CARD_HTML =
  '<div class="practice-spotlight" hidden></div>' +
  // The glow sits under the beacon, so the beacon draws over it.
  '<div class="practice-glow" aria-hidden="true" hidden></div>' +
  `<div class="practice-hotspot" hidden><span class="practice-pointer">${POINTER}</span></div>` +
  '<section class="practice-card" role="region" aria-labelledby="practice-title" hidden><div class="practice-card-scroll">' +
  `<header class="practice-head">${MARK}<span class="practice-label">Guided practice</span>` +
  '<button type="button" class="practice-rate" data-practice-rate aria-label="Reading speed" title="Reading speed">1×</button>' +
  `<button type="button" class="practice-voice" data-practice-voice aria-label="Read cards aloud" title="Read cards aloud" aria-pressed="true">${SPEAKER}</button>` +
  '<button type="button" class="practice-min" data-practice-min aria-label="Hide the guide to see the table" title="Hide the guide to see the table"><span aria-hidden="true">–</span></button>' +
  '<button type="button" class="practice-x" data-practice-close aria-label="Exit guided practice"><span aria-hidden="true">✕</span> Exit</button></header>' +
  '<div class="practice-meter">' +
  `<div class="practice-progress" style="grid-template-columns:${CHAPTERS.map((c) => `${c.steps.length}fr`).join(' ')}">` +
  `${CHAPTERS.map((c) => `<span title="${c.title}"></span>`).join('')}</div><span class="practice-counter"></span></div>` +
  '<p class="practice-chapter"></p><h2 id="practice-title" tabindex="-1"></h2>' +
  '<div class="practice-body"></div>' +
  `<div class="practice-task" role="status"><span class="practice-task-icon">${CURSOR}${CHECK}</span><span><span class="practice-task-label"></span><span class="practice-task-text"></span></span></div>` +
  '<div class="practice-choices" hidden></div>' +
  '<p class="practice-clock" role="status"></p>' +
  '<div class="practice-nav"><button type="button" class="practice-back" data-practice-back aria-label="Back to the previous step" hidden><span aria-hidden="true">←</span> Back</button>' +
  '<button type="button" class="primary" data-practice-next></button></div>' +
  '<p class="practice-live" hidden>Your live table keeps running. Exit practice to return.</p>' +
  '</div></section>' +
  // The guide while it is hidden: one button that brings it back, out of the way of the table.
  `<button type="button" class="practice-restore" data-practice-restore hidden>${MARK}<span>Show guide</span><span class="practice-restore-step"></span></button>`;

const PANELS = '#action, #role-card, #compose';
/** Room the spotlight leaves on the left, top and right of a speech bubble it joins, so the glow has space. */
const BUBBLE_ROOM = 12;
const OBSTACLES: readonly [string, number][] = [
  ['#topbar', 3],
  ['#turn-banner', 6],
  ['#narration', 4],
  ['#role-card', 1],
  ['#action', 1],
  ['#compose', 1],
  ['.bubble:not(.typing)', 4],
  ['.bubble.typing', 2],
];
const BRANCHES: readonly { branch: TutorialBranch; name: string; note: string; icon: string }[] = [
  { branch: 'guardian', name: 'Guardian', note: 'Choose a player and prevent an erase', icon: SHIELD },
  { branch: 'infiltrator', name: 'Infiltrator Mastermind', note: 'Signal a target and confirm an erase', icon: TARGET },
];

function setTextOf(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

function isElement(value: unknown): value is Element {
  return typeof value === 'object' && value !== null && (value as Node).nodeType === 1;
}

function rectOfElement(element: Element): TutorialRect {
  const box = element.getBoundingClientRect();
  return { left: box.left, top: box.top, width: box.width, height: box.height };
}

function intersect(a: TutorialRect, b: TutorialRect): TutorialRect | null {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const width = Math.min(a.left + a.width, b.left + b.width) - left;
  const height = Math.min(a.top + a.height, b.top + b.height) - top;
  return width < 2 || height < 2 ? null : { left, top, width, height };
}

function union(a: TutorialRect, b: TutorialRect): TutorialRect {
  const left = Math.min(a.left, b.left);
  const top = Math.min(a.top, b.top);
  return {
    left,
    top,
    width: Math.max(a.left + a.width, b.left + b.width) - left,
    height: Math.max(a.top + a.height, b.top + b.height) - top,
  };
}

function visible(element: Element): boolean {
  if ((element as HTMLElement).hidden || element.closest('[hidden]') !== null) return false;
  const box = element.getBoundingClientRect();
  return box.width > 0 && box.height > 0;
}

/** The selectors as a list: a lesson target may be one selector or several. */
function selectors(target: string | string[] | undefined): string[] {
  return target === undefined ? [] : typeof target === 'string' ? [target] : target;
}

export class Tutorial {
  private model: TutorialGame | null = null;
  private inviting = false;
  private live = false;
  private opener: HTMLElement | null = null;
  private frameId: number | null = null;
  private lastFrame: number | null = null;
  private lastStep: TutorialStep | null = null;
  private lastClip: string | null = null;
  /** The interface look the card on screen was written for. A change of look re-renders the card and its clip. */
  private shownTheme: UiTheme | null = null;
  private narrated: TutorialStep | null = null;
  private placementKey: string | null = null;
  /** The card whose message glow has lit. It stays lit until the card changes, so a late clip cannot make it flicker. */
  private glowing: TutorialStep | null = null;
  private readonly doc: Document;
  private readonly dialog: HTMLDialogElement;
  private readonly card: HTMLElement;
  private readonly scroll: HTMLElement;
  private readonly spotlight: HTMLElement;
  private readonly hotspot: HTMLElement;
  private readonly glow: HTMLElement;
  private readonly restore: HTMLButtonElement;
  /** The guide is hidden so the table can be seen; the practice table keeps going. */
  private minimized = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly storage: SafeStorage,
    private readonly options: TutorialOptions,
  ) {
    this.doc = root.ownerDocument;
    root.className = 'practice-guide';
    root.hidden = true;
    root.innerHTML = WELCOME_HTML + CARD_HTML;
    this.dialog = root.querySelector('.practice-welcome') as HTMLDialogElement;
    this.card = root.querySelector('.practice-card') as HTMLElement;
    this.scroll = root.querySelector('.practice-card-scroll') as HTMLElement;
    this.spotlight = root.querySelector('.practice-spotlight') as HTMLElement;
    this.hotspot = root.querySelector('.practice-hotspot') as HTMLElement;
    this.glow = root.querySelector('.practice-glow') as HTMLElement;
    this.restore = root.querySelector('.practice-restore') as HTMLButtonElement;
    const voice = options.voice;
    const voiceButton = this.$('[data-practice-voice]');
    voiceButton.hidden = voice === undefined;
    voiceButton.setAttribute('aria-pressed', String(voice?.enabled ?? false));
    const rateButton = this.$('[data-practice-rate]');
    rateButton.hidden = voice === undefined;
    if (voice !== undefined) rateButton.textContent = `${voice.rate}×`;

    this.dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      this.close();
    });
    root.addEventListener('click', (event) => this.onClick(event));
    const keys = (event: KeyboardEvent): void => {
      if (!root.isConnected) {
        this.doc.removeEventListener('keydown', keys);
        return;
      }
      if (event.key !== 'Escape' || !this.isOpen || event.defaultPrevented) return;
      // An open dialog or the dealt role card takes Escape for itself.
      if (this.doc.querySelector('dialog[open], #identity:not([hidden])') !== null) return;
      event.preventDefault();
      this.close();
    };
    this.doc.addEventListener('keydown', keys);
    // A hidden tab gets 0 ms per frame, so the clock already stands still; only the baseline resets.
    const visibility = (): void => {
      if (!root.isConnected) {
        this.doc.removeEventListener('visibilitychange', visibility);
        return;
      }
      this.lastFrame = null;
    };
    this.doc.addEventListener('visibilitychange', visibility);
  }

  /** True once practice has started; false while only the welcome dialog shows. */
  get isOpen(): boolean {
    return this.model !== null;
  }

  /** The practice clock, or the wall clock when no practice table exists. */
  get now(): number {
    return this.model?.now ?? Date.now();
  }

  /** The lesson on screen, or null outside practice. */
  get step(): TutorialStep | null {
    return this.model?.step ?? null;
  }

  get paused(): boolean {
    const model = this.model;
    return model === null || !model.running || model.paused;
  }

  open(): void {
    if (this.isOpen || this.inviting) return;
    const active = this.doc.activeElement;
    this.opener = isElement(active) && typeof (active as HTMLElement).focus === 'function' && active !== this.doc.body ? (active as HTMLElement) : null;
    this.inviting = true;
    this.root.hidden = false;
    this.root.dataset.mode = 'invitation';
    this.card.hidden = true;
    this.spotlight.hidden = true;
    this.glow.hidden = true;
    this.hotspot.hidden = true;
    this.$('.practice-welcome-live').hidden = !this.options.liveTable();
    const progress = readTutorialProgress(this.storage);
    const resume = resumePoint(progress);
    this.$('[data-practice-start]').textContent = resume === null ? 'Start guided practice' : `Continue: ${resume.chapter}`;
    this.$('[data-practice-restart]').hidden = resume === null;
    this.$('.practice-jump').hidden = progress === null;
    try {
      if (!this.dialog.open) this.dialog.showModal();
    } catch {
      this.dialog.setAttribute('open', '');
    }
  }

  close(dismissed = true): void {
    if (!this.isOpen && !this.inviting) return;
    const started = this.isOpen;
    this.stopLoop();
    this.options.voice?.stop();
    if (this.dialog.open) this.dialog.close();
    this.model = null;
    this.inviting = false;
    this.lastStep = null;
    this.lastClip = null;
    this.shownTheme = null;
    this.narrated = null;
    this.placementKey = null;
    this.glowing = null;
    this.minimized = false;
    this.restore.hidden = true;
    this.root.classList.remove('practice-minimized');
    this.root.hidden = true;
    this.card.hidden = true;
    this.spotlight.hidden = true;
    this.glow.hidden = true;
    this.hotspot.hidden = true;
    this.root.classList.remove('practice-dim');
    delete this.root.dataset.mode;
    delete this.root.dataset.step;
    if (dismissed) this.markSeen();
    if (started) this.options.onClose();
    const opener = this.opener;
    this.opener = null;
    if (opener !== null && opener.isConnected && opener.closest('[hidden]') === null) opener.focus();
  }

  findSelf(): void {
    if (this.model === null) return;
    this.model.findSelf();
    this.render();
  }

  act(message: ClientMessage): void {
    const model = this.model;
    if (model === null || !model.act(message)) return;
    this.publish();
    if (message.t === 'gesture') this.options.onGesture(message.kind);
  }

  // ---------------------------------------------------------------------------

  private $(selector: string): HTMLElement {
    return this.root.querySelector(selector) as HTMLElement;
  }

  private markSeen(): void {
    if (!tutorialSeen(this.storage)) this.storage.set(TUTORIAL_SEEN_KEY, String(TUTORIAL_VERSION));
  }

  /** Keeps the furthest basic lesson reached and every blackout lesson finished. */
  private saveProgress(model: TutorialGame): void {
    const saved = readTutorialProgress(this.storage);
    let step: BasicLesson | null = saved?.step ?? null;
    const here = basicIndex(model.step);
    if (here >= 0 && (step === null || here > basicIndex(step))) step = model.step as BasicLesson;
    if (step === null) return;
    const done = new Set<TutorialBranch>([...(saved?.completed ?? []), ...model.completed]);
    const progress: TutorialProgress = { step, completed: BRANCH_NAMES.filter((b) => done.has(b)) };
    this.storage.set(TUTORIAL_PROGRESS_KEY, JSON.stringify(progress));
  }

  private begin(start: TutorialStep = 'briefing'): void {
    if (this.isOpen) return;
    if (this.dialog.open) this.dialog.close();
    this.inviting = false;
    this.live = this.options.liveTable();
    const model = new TutorialGame();
    for (const branch of readTutorialProgress(this.storage)?.completed ?? []) model.completed.add(branch);
    if (start !== 'briefing') model.skipTo(start);
    this.model = model;
    this.root.hidden = false;
    this.root.dataset.mode = 'practice';
    this.card.hidden = false;
    this.options.onStart();
    this.publish();
    this.startLoop();
  }

  private onClick(event: Event): void {
    const target = event.target as Element | null;
    if (target === null || typeof target.closest !== 'function') return;
    if (target.closest('[data-practice-start]') !== null) {
      return this.begin(resumePoint(readTutorialProgress(this.storage))?.step ?? 'briefing');
    }
    if (target.closest('[data-practice-restart]') !== null) return this.begin('briefing');
    const jump = target.closest<HTMLElement>('[data-jump]');
    if (jump !== null) {
      const chip = JUMPS.find((j) => j.step === jump.dataset.jump);
      if (chip !== undefined) this.begin(chip.step);
      return;
    }
    if (target.closest('[data-practice-decline], [data-practice-close]') !== null) return this.close();
    const model = this.model;
    if (model === null) return;
    if (target.closest('[data-practice-back]') !== null) {
      if (model.back()) {
        this.options.onRewind?.();
        // The same step again (a running turn restarts): its card, voice and glow start over.
        this.lastStep = null;
        this.lastClip = null;
        this.narrated = null;
        this.glowing = null;
        this.publish();
      }
      return;
    }
    if (target.closest('[data-practice-min]') !== null) return this.setMinimized(true);
    if (target.closest('[data-practice-restore]') !== null) return this.setMinimized(false);
    if (target.closest('[data-practice-next]') !== null) {
      const auto = this.doc.getElementById('auto-send') as HTMLInputElement | null;
      if (auto?.checked === true) {
        const draft = this.doc.getElementById('draft') as HTMLTextAreaElement | null;
        model.act({ t: 'say', text: draft?.value ?? '', auto: true });
      }
      if (model.next()) this.publish();
      else this.render();
      return;
    }
    const voice = this.options.voice;
    if (target.closest('[data-practice-voice]') !== null) {
      if (voice !== undefined) this.$('[data-practice-voice]').setAttribute('aria-pressed', String(voice.toggle()));
      return;
    }
    if (target.closest('[data-practice-rate]') !== null) {
      if (voice !== undefined) this.$('[data-practice-rate]').textContent = `${voice.cycleRate()}×`;
      return;
    }
    const launch = target.closest<HTMLElement>('[data-launch]');
    if (launch !== null) {
      const kind = launch.dataset.launch;
      if (kind === 'create' || kind === 'join') {
        this.close();
        this.options.launch?.open(kind);
      }
      return;
    }
    if (target.closest('[data-finish]') !== null) return this.close();
    const choice = target.closest<HTMLElement>('[data-lesson]');
    if (choice !== null) {
      const branch = choice.dataset.lesson;
      if ((branch === 'guardian' || branch === 'infiltrator') && model.choose(branch)) this.publish();
    }
  }

  private startLoop(): void {
    const raf = globalThis.requestAnimationFrame;
    if (typeof raf !== 'function') return;
    this.lastFrame = null;
    const frame = (time: number): void => {
      if (this.model === null) return;
      const elapsed = this.lastFrame === null ? 0 : time - this.lastFrame;
      this.lastFrame = time;
      if (this.model.tick(this.doc.hidden ? 0 : elapsed)) this.publish();
      else if (this.theme() !== this.shownTheme) this.render();
      this.renderClock();
      this.layout();
      this.frameId = raf(frame);
    };
    this.frameId = raf(frame);
  }

  private stopLoop(): void {
    if (this.frameId !== null && typeof globalThis.cancelAnimationFrame === 'function') globalThis.cancelAnimationFrame(this.frameId);
    this.frameId = null;
    this.lastFrame = null;
  }

  private publish(): void {
    const model = this.model;
    if (model === null) return;
    this.options.onState(model.snapshot());
    if (model.step !== this.narrated) {
      if (model.step === 'guardian_result') {
        this.options.onNarration('Lights on. Nobody was erased: the Guardian protected Dune.');
      } else if (model.step === 'infiltrator_result') {
        const dead = model.pub.players.find((p) => !p.alive && p.eliminatedBy === 'blackout');
        this.options.onNarration(`Lights on. ${dead?.codename ?? 'The target'} was erased. Their role stays hidden.`);
      }
      this.narrated = model.step;
    }
    this.render();
  }

  private lesson(): Lesson | null {
    return this.model === null ? null : LESSONS[this.model.step];
  }

  private theme(): UiTheme {
    return this.options.theme?.() ?? 'lamplight';
  }

  private render(): void {
    const model = this.model;
    const lesson = this.lesson();
    if (model === null || lesson === null) return;
    const step = model.step;
    const changed = step !== this.lastStep;
    this.root.dataset.step = step;

    // Chapter, title and body.
    const chapter = this.$('.practice-chapter');
    const split = lesson.chapter.indexOf(' / ');
    if (split < 0) {
      chapter.dataset.kind = 'done';
      chapter.textContent = lesson.chapter;
    } else {
      const tag = lesson.chapter.slice(0, split);
      chapter.dataset.kind = tag === 'Optional' ? 'optional' : 'chapter';
      chapter.innerHTML = `<span>${tag}</span>${lesson.chapter.slice(split + 3)}`;
    }
    // The text and the clip of the look on screen: a card that names colours has one per look.
    const theme = this.theme();
    this.shownTheme = theme;
    const html = lessonHtml(step, theme);
    this.$('#practice-title').textContent = lesson.title;
    const body = this.$('.practice-body');
    if (body.innerHTML !== html) body.innerHTML = html;

    // Voice.
    const clip = clipKey(step, theme);
    if (clip !== this.lastClip) {
      this.lastClip = clip;
      this.options.voice?.say(clip, spokenText(html));
    }

    // Task.
    const can = model.canContinue;
    this.renderTask();

    // Continue: shown during a scripted turn only when that turn can be skipped.
    const next = this.$('[data-practice-next]') as HTMLButtonElement;
    next.hidden = (model.running && !can) || step === 'lessons';
    next.disabled = !can;
    // A running blackout keeps its card; the button then ends the blackout at once.
    next.textContent = model.running ? 'Continue' : (lesson.cta ?? 'Continue');
    this.$('[data-practice-back]').hidden = !model.canGoBack;
    this.card.classList.toggle('can-continue', can);
    this.card.classList.toggle('is-running', model.running);
    this.$('.practice-live').hidden = !this.live;

    // The optional lessons, and a real game when practice started from the main menu.
    const choices = this.$('.practice-choices');
    if (step === 'lessons') {
      this.markSeen();
      const both = BRANCHES.every((b) => model.completed.has(b.branch));
      const options =
        BRANCHES.map((b) => {
          const done = model.completed.has(b.branch);
          return (
            `<button type="button" class="practice-choice" data-lesson="${b.branch}" data-done="${done}">` +
            `<span class="practice-choice-icon">${b.icon}</span><span class="practice-choice-text"><b>${b.name}</b>` +
            `<span class="practice-choice-note">${done ? '✓ Practised · try again' : b.note}</span></span><span class="practice-choice-go" aria-hidden="true">→</span></button>`
          );
        }).join('');
      const ending =
        this.options.launch?.available() === true
          ? '<div class="practice-launch"><h3 class="practice-launch-title">Ready for a real game?</h3><div class="practice-launch-row">' +
            `<button type="button" class="${both ? 'primary' : ''}" data-launch="create">Create a table</button>` +
            '<button type="button" data-launch="join">Join with a code</button></div>' +
            '<button type="button" class="practice-finish quiet" data-finish>Finish tutorial</button></div>'
          : `<button type="button" class="practice-finish${both ? ' primary' : ''}" data-finish>Finish tutorial</button>`;
      const markup = options + ending;
      if (choices.innerHTML !== markup) choices.innerHTML = markup;
      choices.hidden = false;
    } else {
      choices.hidden = true;
      choices.innerHTML = '';
    }

    // Counter and progress.
    const index = basicIndex(step);
    this.$('.practice-counter').textContent = index >= 0 ? `${index + 1} / ${BASIC_LESSONS.length}` : 'Optional lesson';
    const segments = [...this.root.querySelectorAll<HTMLElement>('.practice-progress span')];
    CHAPTERS.forEach((c, i) => {
      const segment = segments[i];
      if (segment === undefined) return;
      const reached = index < 0 ? c.steps.length : c.steps.filter((s) => basicIndex(s) <= index).length;
      segment.style.setProperty('--fill', String(reached / c.steps.length));
      segment.classList.toggle('current', c.steps.includes(step));
    });

    this.renderClock();

    const counter = this.$('.practice-counter').textContent ?? '';
    setTextOf(this.$('.practice-restore-step'), counter === '' ? '' : `· ${counter}`);

    if (changed) {
      // A new card always shows, even when the guide was hidden for a running turn.
      if (this.minimized) this.setMinimized(false, false);
      this.lastStep = step;
      this.saveProgress(model);
      this.placementKey = null;
      this.card.dataset.enter = this.card.dataset.enter === 'a' ? 'b' : 'a';
      this.scroll.scrollTop = 0;
      const target = this.lessonTarget(lesson);
      if (target !== null && typeof (target as HTMLElement).scrollIntoView === 'function') {
        (target as HTMLElement).scrollIntoView({ block: 'nearest' });
      }
      (this.$('#practice-title') as HTMLElement).focus({ preventScroll: true });
      // A real game deals the role card at the start; practice deals it when the first lesson asks for it.
      if (step === 'environment' && !model.found) this.options.deal?.();
    }
    this.layout();
  }

  /**
   * The task line. Called by render() and every frame, because Got it puts the dealt card away without a
   * state change. Writes only what changed.
   */
  private renderTask(): void {
    const model = this.model;
    const lesson = this.lesson();
    if (model === null || lesson === null) return;
    const can = model.canContinue;
    const task = this.$('.practice-task');
    const hidden = lesson.task === undefined;
    if (task.hidden !== hidden) task.hidden = hidden;
    if (task.classList.contains('complete') !== can) task.classList.toggle('complete', can);
    const label = can ? 'Done' : 'Try it';
    const labelElement = this.$('.practice-task-label');
    if (labelElement.textContent !== label) labelElement.textContent = label;
    const alt = lesson.altTask;
    const text = can
      ? 'Continue when you are ready.'
      : alt !== undefined && this.doc.querySelector(alt.gone) === null
        ? alt.task
        : (lesson.task ?? '');
    const textElement = this.$('.practice-task-text');
    if (textElement.textContent !== text) textElement.textContent = text;
  }

  /** The lesson's spotlight target: the first selector whose element is on screen, more than 1 px each way. */
  private lessonTarget(lesson: Lesson): Element | null {
    for (const selector of selectors(lesson.target)) {
      const element = this.doc.querySelector(selector);
      if (element === null) continue;
      const box = element.getBoundingClientRect();
      if (box.width > 1 && box.height > 1) return element;
    }
    return null;
  }

  private renderClock(): void {
    const model = this.model;
    if (model === null) return;
    const clock = this.$('.practice-clock');
    const state = !model.running ? 'paused' : model.paused ? 'held' : 'running';
    clock.dataset.state = state;
    const text = state === 'paused' ? 'Game paused · continue when you’re ready' : `Game running · ${model.secondsRemaining}s left`;
    if (clock.textContent !== text) clock.textContent = text;
    const end = model.pub.phaseEndsAt ?? model.pub.turnEndsAt;
    const left = !model.running || end === null ? 1 : Math.min(1, Math.max(0, (end - model.now) / (TUTORIAL_BOT_SECONDS * 1000)));
    clock.style.setProperty('--left', String(left));
  }

  /**
   * Hides the guide so the table shows in full, or brings it back (playtest 2026-11-18). Only the Show guide button
   * stays on screen; the table keeps every click, so a task can still be done with the guide hidden.
   */
  private setMinimized(on: boolean, focus = true): void {
    if (this.model === null || on === this.minimized) return;
    this.minimized = on;
    this.root.classList.toggle('practice-minimized', on);
    this.card.hidden = on;
    this.restore.hidden = !on;
    if (on) {
      this.spotlight.hidden = true;
      this.glow.hidden = true;
      this.hotspot.hidden = true;
      this.root.classList.remove('practice-dim');
      if (focus) this.restore.focus({ preventScroll: true });
    } else {
      this.placementKey = null;
      this.layout();
      if (focus) (this.$('#practice-title') as HTMLElement).focus({ preventScroll: true });
    }
  }

  // ---------------------------------------------------------------------------
  // Layout (every frame)
  // ---------------------------------------------------------------------------

  private viewport(): TutorialRect {
    const view = globalThis as unknown as { visualViewport?: VisualViewport | null; innerWidth?: number; innerHeight?: number };
    const vv = view.visualViewport;
    if (vv !== undefined && vv !== null && vv.width > 0 && vv.height > 0) {
      return { left: vv.offsetLeft, top: vv.offsetTop, width: vv.width, height: vv.height };
    }
    return { left: 0, top: 0, width: view.innerWidth ?? 1024, height: view.innerHeight ?? 768 };
  }

  /**
   * The target's box, clipped to the viewport and to the panel holding it; null when under 2 px. A collapsed
   * role card does not clip: the chip's hover sheet hangs below the chip, outside its box.
   */
  private visibleRect(target: Element | TutorialRect, viewport: TutorialRect): TutorialRect | null {
    if (isElement(target)) {
      if (!visible(target)) return null;
      let rect = intersect(rectOfElement(target), viewport);
      const panel = target.closest(PANELS);
      const clips = panel !== null && panel !== target && !(panel.id === 'role-card' && panel.classList.contains('collapsed'));
      if (rect !== null && clips) rect = intersect(rect, rectOfElement(panel));
      return rect;
    }
    return intersect(target, viewport);
  }

  /** The speech bubbles over a character's head: shown, at least 2 px wide, centred over them, bottom near their head. */
  private bubblesOver(rect: TutorialRect): Element[] {
    const found: Element[] = [];
    for (const bubble of this.doc.querySelectorAll('.bubble')) {
      if (!visible(bubble)) continue;
      const box = rectOfElement(bubble);
      if (box.width < 2) continue;
      const centre = box.left + box.width / 2;
      const bottom = box.top + box.height;
      if (centre >= rect.left && centre <= rect.left + rect.width && bottom >= rect.top - 160 && bottom <= rect.top + rect.height / 2) {
        found.push(bubble);
      }
    }
    return found;
  }

  /** A character's box joined with the speech bubbles over their head, leaving room around each bubble but none below. */
  private withBubble(rect: TutorialRect | null): TutorialRect | null {
    if (rect === null) return null;
    let joined = rect;
    for (const bubble of this.bubblesOver(rect)) {
      const box = rectOfElement(bubble);
      joined = union(joined, {
        left: box.left - BUBBLE_ROOM,
        top: box.top - BUBBLE_ROOM,
        width: box.width + BUBBLE_ROOM * 2,
        height: box.height + BUBBLE_ROOM,
      });
    }
    return joined;
  }

  /**
   * True once the voice has said `phrase` in the current clip, or when there is nothing to wait for: no phrase,
   * no clip playing, or a clip without those words.
   */
  private voiceReached(phrase: string | undefined): boolean {
    const voice = this.options.voice;
    const clip = this.lastClip;
    if (phrase === undefined || voice === undefined || clip === null) return true;
    const position = voice.position(clip);
    if (position === null) return true;
    const at = voice.cueAt(clip, phrase);
    return at === null || position >= at;
  }

  private targetOf(lesson: Lesson, model: TutorialGame): Element | TutorialRect | null {
    if (model.step === 'environment' && model.found) return this.options.rectOf(2);
    if (lesson.seat !== undefined) return this.withBubble(this.options.rectOf(lesson.seat));
    return this.lessonTarget(lesson);
  }

  private layout(): void {
    const model = this.model;
    const lesson = this.lesson();
    if (model === null || lesson === null || this.card.hidden) return;
    this.renderTask();
    const viewport = this.viewport();
    const target = this.targetOf(lesson, model);
    const shown = target === null ? null : this.visibleRect(target, viewport);

    let anchor: TutorialRect | null = shown;
    if (shown !== null && isElement(target)) {
      const panel = target.closest(PANELS);
      if (panel !== null && panel !== target) anchor = intersect(rectOfElement(panel), viewport) ?? shown;
    }

    // The room is the viewport below the top bar.
    let room = viewport;
    const topbar = this.doc.getElementById('topbar');
    if (topbar !== null && visible(topbar)) {
      const box = rectOfElement(topbar);
      const bottom = box.top + box.height;
      if (box.height > 0 && bottom > viewport.top && bottom <= viewport.top + viewport.height / 3) {
        room = { left: viewport.left, top: bottom, width: viewport.width, height: viewport.top + viewport.height - bottom };
      }
    }

    // Natural size, measured without a scrollbar so the text width never flips between frames.
    const width = Math.min(372, viewport.width - 24);
    this.card.style.width = `${width}px`;
    const overflow = this.scroll.style.overflowY;
    this.scroll.style.overflowY = 'hidden';
    const height = this.scroll.scrollHeight + 2;
    this.scroll.style.overflowY = overflow;

    const obstacles: TutorialObstacle[] = [];
    for (const [selector, weight] of OBSTACLES) {
      for (const element of this.doc.querySelectorAll(selector)) {
        if (this.root.contains(element) || !visible(element)) continue;
        obstacles.push({ ...rectOfElement(element), weight });
      }
    }

    const placement = placeTutorialCallout(anchor, { width, height }, room, obstacles, shown, this.placementKey);
    this.placementKey = placement.key;
    const style = this.card.style;
    style.left = `${Math.round(placement.left)}px`;
    style.top = `${Math.round(placement.top)}px`;
    style.maxHeight = `${Math.round(placement.height)}px`;
    this.scroll.style.maxHeight = `${Math.max(0, Math.round(placement.height) - 2)}px`;
    this.card.dataset.arrow = placement.arrow;
    style.setProperty('--ax', `${Math.round(placement.arrowX)}px`);
    style.setProperty('--ay', `${Math.round(placement.arrowY)}px`);

    // Spotlight.
    if (shown !== null) {
      this.root.classList.remove('practice-dim');
      this.spotlight.hidden = false;
      const s = this.spotlight.style;
      s.left = `${Math.round(shown.left - 6)}px`;
      s.top = `${Math.round(shown.top - 6)}px`;
      s.width = `${Math.round(shown.width + 12)}px`;
      s.height = `${Math.round(shown.height + 12)}px`;
      s.setProperty('--sx', `${Math.round(shown.left + shown.width / 2)}px`);
      s.setProperty('--sy', `${Math.round(shown.top + shown.height / 2)}px`);
      s.setProperty('--sr', `${Math.round(Math.hypot(shown.width, shown.height) / 2 + 40)}px`);
    } else {
      this.spotlight.hidden = true;
      this.root.classList.toggle('practice-dim', target === null);
    }

    // The voice: the card is "speaking" while the clip plays. The glow and the beacon wait for their words.
    const voice = this.options.voice;
    const clip = this.lastClip;
    this.card.classList.toggle('speaking', voice !== undefined && clip !== null && voice.position(clip) !== null);

    // Glow on the message the card talks about, hugging the bubble with no padding and no transition.
    const step = model.step;
    if (this.glowing !== step) this.glowing = lesson.glow !== undefined && this.voiceReached(lesson.glow) ? step : null;
    let glow: TutorialRect | null = null;
    if (this.glowing !== null && lesson.seat !== undefined) {
      const seat = this.options.rectOf(lesson.seat);
      const bubble = seat === null ? undefined : this.bubblesOver(seat).find((b) => !b.classList.contains('typing'));
      if (bubble !== undefined) glow = this.visibleRect(bubble, viewport);
    }
    if (glow === null) {
      this.glow.hidden = true;
    } else {
      this.glow.hidden = false;
      const g = this.glow.style;
      g.left = `${Math.round(glow.left)}px`;
      g.top = `${Math.round(glow.top)}px`;
      g.width = `${Math.round(glow.width)}px`;
      g.height = `${Math.round(glow.height)}px`;
    }

    // Beacon on the control to click, never on a text box.
    let beacon: TutorialRect | null = null;
    if (lesson.task !== undefined && lesson.hotspot !== undefined && !model.canContinue && !model.running && this.voiceReached(lesson.cue)) {
      for (const selector of lesson.hotspot) {
        const element = this.doc.querySelector(selector);
        const rect = element === null ? null : this.visibleRect(element, viewport);
        if (rect !== null) {
          beacon = rect;
          break;
        }
      }
    }
    if (beacon === null) {
      this.hotspot.hidden = true;
    } else {
      this.hotspot.hidden = false;
      const h = this.hotspot.style;
      h.left = `${Math.round(beacon.left - 3)}px`;
      h.top = `${Math.round(beacon.top - 3)}px`;
      h.width = `${Math.round(beacon.width + 6)}px`;
      h.height = `${Math.round(beacon.height + 6)}px`;
      const compose = this.doc.getElementById('compose');
      this.hotspot.classList.toggle('quiet', compose !== null && compose.contains(this.doc.activeElement));
    }
  }
}
