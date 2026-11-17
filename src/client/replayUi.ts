// The Saved games dialog and the replay bar (build/16 sections 6 and 9). The dialog itself is a menu dialog
// (menu.ts opens and closes it); this module fills its list and handles Replay, Download, Delete and the file
// picker. The bar drives a ReplayEngine and owns the replay's keys, the clean view and the idle fade.

import { winningKind } from '../shared/protocol.js';
import { byId, escapeHtml, setText } from './dom.js';
import { readSavedGame, savedGameFileName, SavedGameError, validateSavedGame, type SavedGame, type SavedGameSummary } from './gameRecorder.js';
import { SAVED_UNAVAILABLE_TEXT } from './menu.js';
import type { Timers } from './platform.js';
import type { ReplayEngine } from './replay.js';
import type { GameStore } from './savedGames.js';

export const GONE_TEXT = 'That saved game is gone.';
export const UNREADABLE_TEXT = 'That saved game could not be opened.';
export const EMPTY_TEXT = 'No saved games yet. Play one and it appears here.';
export const DELETE_CONFIRM_TEXT = 'Delete for good?';
/** While playing, the bar fades and the cursor hides this long after the pointer last moved. */
export const REPLAY_IDLE_MS = 2_500;
/** ← and → seek this far. */
export const REPLAY_STEP_MS = 10_000;

// ---------------------------------------------------------------------------
// Words for the list (section 6)
// ---------------------------------------------------------------------------

/** `m:ss`, rounded down. Minutes are not capped at 59. */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1_000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** The local date and time a game started, e.g. "Tue, Nov 17, 1:58 PM". */
export function savedWhen(startedAt: number): string {
  return new Date(startedAt).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** `{n} players · AI in disguise · {d} day(s) · m:ss`. */
export function savedMeta(summary: SavedGameSummary): string {
  const mode = summary.infiltratorSide === 'humans' ? 'Humans in disguise' : 'AI in disguise';
  const days = `${summary.days} ${summary.days === 1 ? 'day' : 'days'}`;
  return `${summary.playerCount} players · ${mode} · ${days} · ${formatClock(summary.endedAt - summary.startedAt)}`;
}

/** The outcome: the winning kind, "Finished" without a winner, or "Ended early" for an unfinished game. */
export function savedOutcome(summary: SavedGameSummary): { text: string; early: boolean } {
  if (!summary.finished) return { text: 'Ended early', early: true };
  if (summary.winner === null) return { text: 'Finished', early: false };
  return { text: winningKind(summary.winner, summary.infiltratorSide) === 'machines' ? 'The machines won' : 'The humans won', early: false };
}

function rowHtml(summary: SavedGameSummary, index: number, confirming: boolean): string {
  const outcome = savedOutcome(summary);
  return (
    `<li class="saved-row" data-index="${index}"><div class="saved-info">` +
    `<strong class="saved-when">${escapeHtml(savedWhen(summary.startedAt))}</strong>` +
    `<span class="saved-meta">${escapeHtml(savedMeta(summary))}</span>` +
    `<span class="saved-outcome${outcome.early ? ' early' : ''}">${escapeHtml(outcome.text)}</span></div>` +
    '<div class="saved-actions">' +
    '<button type="button" class="primary small" data-saved="replay">Replay</button>' +
    '<button type="button" class="small" data-saved="download">Download</button>' +
    `<button type="button" class="small" data-saved="delete">${confirming ? DELETE_CONFIRM_TEXT : 'Delete'}</button>` +
    '</div></li>'
  );
}

/** Saves text as a file through a temporary link. */
export function downloadText(doc: Document, name: string, text: string): void {
  const view = doc.defaultView;
  if (view === null) return;
  const url = view.URL.createObjectURL(new view.Blob([text], { type: 'application/json' }));
  const link = doc.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  doc.body.append(link);
  link.click();
  link.remove();
  view.setTimeout(() => view.URL.revokeObjectURL(url), 10_000);
}

// ---------------------------------------------------------------------------
// The dialog's content (section 6)
// ---------------------------------------------------------------------------

export interface SavedGamesHandlers {
  onReplay(game: SavedGame): void;
}

export interface SavedGamesOptions {
  /** Defaults to a temporary download link. */
  download?(name: string, text: string): void;
}

export class SavedGamesView {
  private summaries: SavedGameSummary[] = [];
  private confirming: string | null = null;
  private generation = 0;
  private readonly list: HTMLElement;
  private readonly empty: HTMLElement;
  private readonly error: HTMLElement;
  private readonly download: (name: string, text: string) => void;

  constructor(
    private readonly doc: Document,
    private readonly store: GameStore | null,
    private readonly handlers: SavedGamesHandlers,
    options: SavedGamesOptions = {},
  ) {
    this.list = byId(doc, 'saved-list');
    this.empty = byId(doc, 'saved-empty');
    this.error = byId(doc, 'saved-error');
    this.download = options.download ?? ((name, text) => downloadText(doc, name, text));
    this.list.addEventListener('click', (event) => {
      const button = (event.target as Element).closest<HTMLButtonElement>('button[data-saved]');
      const row = button?.closest<HTMLElement>('.saved-row');
      const summary = this.summaries[Number(row?.dataset.index)];
      if (button === null || button === undefined || summary === undefined) return;
      void this.act(button.dataset.saved ?? '', summary);
    });
    const file = byId<HTMLInputElement>(doc, 'saved-file');
    file.addEventListener('change', () => {
      const picked = file.files?.[0];
      // Cleared after each pick, so the same file can be picked again.
      file.value = '';
      if (picked !== undefined) void this.openFile(picked);
    });
  }

  /** Reloads the list, newest first. */
  async refresh(): Promise<void> {
    const generation = ++this.generation;
    this.confirming = null;
    this.hideError();
    if (this.store === null) {
      this.render([], SAVED_UNAVAILABLE_TEXT);
      return;
    }
    let summaries: SavedGameSummary[];
    try {
      summaries = await this.store.list();
    } catch {
      if (generation === this.generation) this.render([], SAVED_UNAVAILABLE_TEXT);
      return;
    }
    if (generation === this.generation) this.render(summaries, EMPTY_TEXT);
  }

  private render(summaries: SavedGameSummary[], emptyText: string): void {
    this.summaries = summaries;
    this.list.innerHTML = summaries.map((summary, index) => rowHtml(summary, index, summary.id === this.confirming)).join('');
    this.list.hidden = summaries.length === 0;
    this.empty.textContent = emptyText;
    this.empty.hidden = summaries.length > 0;
  }

  private showError(text: string): void {
    this.error.textContent = text;
    this.error.hidden = false;
  }

  private hideError(): void {
    this.error.hidden = true;
    this.error.textContent = '';
  }

  private async act(action: string, summary: SavedGameSummary): Promise<void> {
    this.hideError();
    if (action === 'delete') {
      if (this.confirming !== summary.id) {
        this.confirming = summary.id;
        this.render(this.summaries, EMPTY_TEXT);
        return;
      }
      try {
        await this.store?.delete(summary.id);
      } catch {
        // The refresh shows whatever is still there.
      }
      await this.refresh();
      return;
    }
    if (this.confirming !== null) {
      this.confirming = null;
      this.render(this.summaries, EMPTY_TEXT);
    }
    let game: SavedGame | null;
    try {
      game = (await this.store?.get(summary.id)) ?? null;
    } catch {
      this.showError(UNREADABLE_TEXT);
      return;
    }
    if (game === null) {
      this.showError(GONE_TEXT);
      return;
    }
    if (action === 'download') {
      this.download(savedGameFileName(game), JSON.stringify(game));
      return;
    }
    if (action === 'replay') this.replay(() => validateSavedGame(game));
  }

  private async openFile(file: File): Promise<void> {
    this.hideError();
    let text: string;
    try {
      text = await file.text();
    } catch {
      this.showError(UNREADABLE_TEXT);
      return;
    }
    this.replay(() => readSavedGame(text));
  }

  private replay(read: () => SavedGame): void {
    let game: SavedGame;
    try {
      game = read();
    } catch (error) {
      this.showError(error instanceof SavedGameError ? error.message : UNREADABLE_TEXT);
      return;
    }
    this.handlers.onReplay(game);
  }
}

// ---------------------------------------------------------------------------
// The replay bar, the keys and the clean view (section 9)
// ---------------------------------------------------------------------------

export interface ReplayControlsHandlers {
  onExit(): void;
}

type PlayState = 'paused' | 'playing' | 'ended';

const PLAY_BUTTON: Readonly<Record<PlayState, { text: string; label: string }>> = Object.freeze({
  paused: { text: '▶', label: 'Play' },
  playing: { text: '❚❚', label: 'Pause' },
  ended: { text: '↺', label: 'Watch again' },
});

/** Keys are the replay's only when focus is not in a field or a dialog. */
function keyBlocked(target: EventTarget | null): boolean {
  const element = target as Element | null;
  if (element === null || typeof element.closest !== 'function') return false;
  return element.closest('input, select, textarea, dialog, [contenteditable=""], [contenteditable="true"]') !== null;
}

export class ReplayControls {
  private readonly game: HTMLElement;
  private readonly bar: HTMLElement;
  private readonly play: HTMLButtonElement;
  private readonly time: HTMLElement;
  private readonly seek: HTMLInputElement;
  private readonly speed: HTMLSelectElement;
  private dragging = false;
  private overBar = false;
  private idleTimer: unknown = null;
  private wasPlaying = false;
  private disposed = false;
  private readonly onKey = (event: KeyboardEvent): void => this.key(event);
  private readonly onPointer = (): void => this.wake();
  private readonly onEnter = (): void => {
    this.overBar = true;
    this.wake();
  };
  private readonly onLeave = (): void => {
    this.overBar = false;
    this.wake();
  };

  constructor(
    private readonly doc: Document,
    private readonly engine: ReplayEngine,
    private readonly timers: Timers,
    private readonly handlers: ReplayControlsHandlers,
  ) {
    this.game = byId(doc, 'game');
    this.bar = byId(doc, 'replay-bar');
    this.play = byId<HTMLButtonElement>(doc, 'replay-play');
    this.time = byId(doc, 'replay-time');
    this.seek = byId<HTMLInputElement>(doc, 'replay-seek');
    this.speed = byId<HTMLSelectElement>(doc, 'replay-speed');
    this.bar.hidden = false;
    this.speed.value = String(engine.speed);
    this.play.onclick = () => this.engine.toggle();
    this.seek.oninput = () => {
      this.dragging = true;
      setText(this.time, `${formatClock(this.target())} / ${formatClock(this.engine.duration)}`);
    };
    this.seek.onchange = () => {
      this.dragging = false;
      this.engine.seek(this.target());
      this.render();
    };
    this.speed.onchange = () => this.engine.setSpeed(Number(this.speed.value));
    byId(doc, 'replay-exit').onclick = () => handlers.onExit();
    doc.addEventListener('keydown', this.onKey);
    doc.addEventListener('pointermove', this.onPointer);
    doc.addEventListener('pointerdown', this.onPointer);
    this.bar.addEventListener('pointerenter', this.onEnter);
    this.bar.addEventListener('pointerleave', this.onLeave);
    this.render();
  }

  get clean(): boolean {
    return this.game.classList.contains('replay-clean');
  }

  get idle(): boolean {
    return this.game.classList.contains('replay-idle');
  }

  private target(): number {
    return (Number(this.seek.value) / 1_000) * this.engine.duration;
  }

  /** Every animation frame: the play button, the time and the slider follow the engine. */
  render(): void {
    if (this.disposed) return;
    const engine = this.engine;
    const state: PlayState = engine.ended ? 'ended' : engine.playing ? 'playing' : 'paused';
    const button = PLAY_BUTTON[state];
    setText(this.play, button.text);
    if (this.play.getAttribute('aria-label') !== button.label) {
      this.play.setAttribute('aria-label', button.label);
      this.play.title = `${button.label} (space)`;
    }
    if (!this.dragging) {
      setText(this.time, `${formatClock(engine.position)} / ${formatClock(engine.duration)}`);
      const value = String(engine.duration > 0 ? Math.round((engine.position / engine.duration) * 1_000) : 0);
      if (this.seek.value !== value) this.seek.value = value;
    }
    if (engine.playing !== this.wasPlaying) {
      this.wasPlaying = engine.playing;
      this.wake();
    }
  }

  private key(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey || keyBlocked(event.target) || keyBlocked(this.doc.activeElement)) return;
    const key = event.key;
    if (key === ' ' || key === 'Spacebar') {
      // Enter and Space on a focused button keep their usual meaning.
      if ((this.doc.activeElement as Element | null)?.closest('button') != null) return;
      event.preventDefault();
      this.engine.toggle();
    } else if (key === 'ArrowLeft' || key === 'ArrowRight') {
      event.preventDefault();
      this.engine.seek(this.engine.position + (key === 'ArrowLeft' ? -REPLAY_STEP_MS : REPLAY_STEP_MS));
    } else if ((key === 'h' || key === 'H') && !event.repeat) {
      event.preventDefault();
      this.game.classList.toggle('replay-clean');
    } else {
      return;
    }
    this.render();
  }

  /** The pointer moved (or playback started or stopped): show the bar and the cursor, then fade again later. */
  private wake(): void {
    if (this.disposed) return;
    this.game.classList.remove('replay-idle');
    if (this.idleTimer !== null) this.timers.clearTimeout(this.idleTimer);
    this.idleTimer = null;
    if (!this.engine.playing) return;
    this.idleTimer = this.timers.setTimeout(() => {
      this.idleTimer = null;
      if (this.engine.playing && !this.overBar && !this.disposed) this.game.classList.add('replay-idle');
    }, REPLAY_IDLE_MS);
  }

  /** The replay ends: the listeners go, and the bar and view classes with them. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.idleTimer !== null) this.timers.clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.doc.removeEventListener('keydown', this.onKey);
    this.doc.removeEventListener('pointermove', this.onPointer);
    this.doc.removeEventListener('pointerdown', this.onPointer);
    this.bar.removeEventListener('pointerenter', this.onEnter);
    this.bar.removeEventListener('pointerleave', this.onLeave);
    this.play.onclick = null;
    this.seek.oninput = null;
    this.seek.onchange = null;
    this.speed.onchange = null;
    byId(this.doc, 'replay-exit').onclick = null;
    this.bar.hidden = true;
    this.game.classList.remove('replay-clean', 'replay-idle');
  }
}
