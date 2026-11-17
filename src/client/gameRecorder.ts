// Saved games (build/16 sections 1 to 5). Each browser records the public part of the stream it already
// receives, so a recording is anonymous by construction: `priv`, notices and blackout signals are never kept.
// This module holds the shared file format, the reader for downloaded files, and the recorder itself. The
// recorder never touches the DOM; App hands it every server message before any other handling.

import type { InfiltratorSide, Phase, PublicState, ServerMessage, Team } from '../shared/protocol.js';
import type { SafeStorage, Timers } from './platform.js';
import type { GameStore } from './savedGames.js';

// ---------------------------------------------------------------------------
// The file format (section 5). Shared between players, so it must not drift.
// ---------------------------------------------------------------------------

export const SAVED_GAME_FORMAT = 'aah-replay';
export const SAVED_GAME_VERSION = 1;

/** The messages a recording keeps besides `state` (section 2). */
export const KEPT_MESSAGE_TYPES = Object.freeze(['state', 'reveal', 'gesture', 'narration', 'accusations', 'votes', 'game_over'] as const);
export type RecordedType = (typeof KEPT_MESSAGE_TYPES)[number];

export type RecordedState = { t: 'state'; pub: PublicState };
export type RecordedMessage = RecordedState | Extract<ServerMessage, { t: Exclude<RecordedType, 'state'> }>;

export interface RecordedEvent {
  at: number;
  msg: RecordedMessage;
}

export interface SavedGame {
  format: typeof SAVED_GAME_FORMAT;
  version: typeof SAVED_GAME_VERSION;
  id: string;
  roomCode: string;
  /** Server time of the first event. */
  startedAt: number;
  /** Server time of the last event. */
  endedAt: number;
  /** Browser time of the last save. */
  savedAt: number;
  infiltratorSide: InfiltratorSide;
  /** pub.players.length */
  playerCount: number;
  /** pub.config.aiCount */
  aiCount: number;
  /** The highest dayNumber seen. */
  days: number;
  winner: Team | null;
  finished: boolean;
  events: RecordedEvent[];
}

/** What the list shows: everything except the format, the version and the events (section 4). */
export type SavedGameSummary = Omit<SavedGame, 'format' | 'version' | 'events'>;

export function summaryOf(game: SavedGame): SavedGameSummary {
  const { format: _format, version: _version, events: _events, ...summary } = game;
  return summary;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

/** `ai-against-humanity-YYYY-MM-DD-HHMM-<ROOM>.json`, from the local time of `savedAt`. */
export function savedGameFileName(game: Pick<SavedGame, 'savedAt' | 'roomCode'>): string {
  const d = new Date(game.savedAt);
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const room = game.roomCode.replace(/[^A-Za-z0-9]/g, '');
  return `ai-against-humanity-${date}-${pad(d.getHours())}${pad(d.getMinutes())}-${room}.json`;
}

// ---------------------------------------------------------------------------
// Opening a file (section 5)
// ---------------------------------------------------------------------------

export const NOT_A_SAVED_GAME = 'This file is not a saved game.';
export const OTHER_VERSION = 'This saved game was made by another version of the game.';
export const DAMAGED = 'This saved game is damaged.';
export const NO_MOVES = 'This saved game has no moves in it.';

/** A file that cannot be replayed. The message is short and shown to the player as is. */
export class SavedGameError extends Error {
  override readonly name = 'SavedGameError';
}

const COLOUR = /^#[0-9a-f]{3,8}$/i;
const KEPT: ReadonlySet<string> = new Set(KEPT_MESSAGE_TYPES);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Colours end up in style attributes, so a player must match its seat and carry plain hex colours. */
function stateIsSound(msg: Record<string, unknown>): boolean {
  const pub = msg.pub;
  if (!isObject(pub)) return false;
  if (typeof pub.phase !== 'string' || typeof pub.roomCode !== 'string' || !isNumber(pub.serverNow)) return false;
  if (!isObject(pub.config) || !Array.isArray(pub.players)) return false;
  return pub.players.every((player: unknown, index) => {
    if (!isObject(player) || player.seat !== index) return false;
    if (typeof player.codename !== 'string' || typeof player.alive !== 'boolean') return false;
    const look = player.look;
    return isObject(look) && typeof look.color === 'string' && COLOUR.test(look.color) && typeof look.skin === 'string' && COLOUR.test(look.skin);
  });
}

/**
 * Checks a parsed saved game and returns it ready to replay: unknown message types dropped, events sorted by
 * time. Throws SavedGameError with the player-facing message.
 */
export function validateSavedGame(value: unknown): SavedGame {
  if (!isObject(value) || value.format !== SAVED_GAME_FORMAT) throw new SavedGameError(NOT_A_SAVED_GAME);
  if (value.version !== SAVED_GAME_VERSION) throw new SavedGameError(OTHER_VERSION);
  if (!Array.isArray(value.events) || typeof value.id !== 'string') throw new SavedGameError(DAMAGED);
  const events: RecordedEvent[] = [];
  for (const event of value.events as unknown[]) {
    if (!isObject(event) || !isNumber(event.at) || !isObject(event.msg) || typeof event.msg.t !== 'string') {
      throw new SavedGameError(DAMAGED);
    }
    if (!KEPT.has(event.msg.t)) continue;
    if (event.msg.t === 'state' && !stateIsSound(event.msg)) throw new SavedGameError(DAMAGED);
    events.push({ at: event.at, msg: event.msg as unknown as RecordedMessage });
  }
  const states = events.filter((event) => event.msg.t === 'state') as { at: number; msg: RecordedState }[];
  const first = states[0];
  if (first === undefined) throw new SavedGameError(NO_MOVES);
  // Array.prototype.sort is stable, so events stamped with the same time keep their recorded order.
  events.sort((a, b) => a.at - b.at);
  const start = events[0]?.at ?? first.at;
  const end = events.at(-1)?.at ?? first.at;
  const pub = first.msg.pub;
  const side = value.infiltratorSide === 'ai' || value.infiltratorSide === 'humans' ? value.infiltratorSide : pub.config.infiltratorSide;
  return {
    format: SAVED_GAME_FORMAT,
    version: SAVED_GAME_VERSION,
    id: value.id,
    roomCode: typeof value.roomCode === 'string' ? value.roomCode : pub.roomCode,
    startedAt: isNumber(value.startedAt) ? value.startedAt : start,
    endedAt: isNumber(value.endedAt) ? value.endedAt : end,
    savedAt: isNumber(value.savedAt) ? value.savedAt : 0,
    infiltratorSide: side === 'humans' ? 'humans' : 'ai',
    playerCount: isNumber(value.playerCount) ? value.playerCount : pub.players.length,
    aiCount: isNumber(value.aiCount) ? value.aiCount : 0,
    days: isNumber(value.days) ? value.days : 0,
    winner: value.winner === 'infiltrator' || value.winner === 'hunter' ? value.winner : null,
    finished: value.finished === true,
    events,
  };
}

/** Reads a downloaded file's text. Throws SavedGameError with the player-facing message. */
export function readSavedGame(text: string): SavedGame {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SavedGameError(NOT_A_SAVED_GAME);
  }
  return validateSavedGame(parsed);
}

// ---------------------------------------------------------------------------
// The recorder (sections 2 and 3)
// ---------------------------------------------------------------------------

/** The id of the recording in progress, so a reload continues it (section 3). */
export const RECORDING_KEY = 'aah.recording';
/** At most one save this often while a game runs. */
export const SAVE_INTERVAL_MS = 4_000;
/** A recording saved longer ago than this is not continued after a reload. */
export const RESUME_MAX_AGE_MS = 3 * 60 * 60 * 1_000;

export interface RecorderDeps {
  store: GameStore;
  storage: SafeStorage;
  timers: Timers;
  /** The client's estimate of the server clock (ServerClock.now()), never a practice or replay clock. */
  serverNow(): number;
}

/** A message reduced to what is kept, captured at arrival so later changes by the live view cannot reach it. */
type Captured = { kind: 'close' } | { kind: 'event'; at: number; msg: RecordedMessage };

interface Recording {
  game: SavedGame;
  cast: string;
  lastPhase: Phase;
  /** The previous recorded `pub` without `serverNow`, to skip snapshots that only moved the clock. */
  lastKey: string;
  lastAt: number;
}

function copy<T>(value: T): T {
  return structuredClone(value);
}

/** The seat:codename pairs. A different cast is a different game. */
function castOf(pub: PublicState): string {
  return pub.players.map((player) => `${player.seat}:${player.codename}`).join(',');
}

function keyOf(pub: PublicState): string {
  const { serverNow: _serverNow, ...rest } = pub;
  return JSON.stringify(rest);
}

function pastIntro(game: SavedGame): boolean {
  return game.events.some((event) => event.msg.t === 'state' && event.msg.pub.phase !== 'intro');
}

function lastState(game: SavedGame): PublicState | null {
  for (let i = game.events.length - 1; i >= 0; i -= 1) {
    const msg = game.events[i]?.msg;
    if (msg?.t === 'state') return msg.pub;
  }
  return null;
}

export class GameRecorder {
  /** Resolves once the recording left by a reload has been looked up and the queued messages are recorded. */
  readonly ready: Promise<void>;
  private current: Recording | null = null;
  /** Messages that arrived while the lookup ran, in order. Null once it is done. */
  private queue: Captured[] | null = null;
  /** A recording to continue, decided by the first state after the reload; undefined when there is none. */
  private candidate: SavedGame | undefined;
  private timer: unknown = null;
  private lastSaveAt = Number.NEGATIVE_INFINITY;

  constructor(private readonly deps: RecorderDeps) {
    const id = deps.storage.get(RECORDING_KEY);
    if (id === null) {
      this.ready = Promise.resolve();
      return;
    }
    this.queue = [];
    this.ready = deps.store
      .get(id)
      .then((game) => {
        const fresh = game !== null && !game.finished && deps.timers.now() - game.savedAt < RESUME_MAX_AGE_MS;
        if (fresh) this.candidate = game;
        else deps.storage.remove(RECORDING_KEY);
      })
      .catch(() => {
        deps.storage.remove(RECORDING_KEY);
      })
      .then(() => {
        const queued = this.queue ?? [];
        this.queue = null;
        for (const entry of queued) this.apply(entry);
      });
  }

  /** Every server message, in arrival order, before App handles it. */
  record(message: ServerMessage): void {
    const entry = this.capture(message);
    if (entry === null) return;
    if (this.queue !== null) this.queue.push(entry);
    else this.apply(entry);
  }

  /** Saves the recording in progress now (pagehide). */
  flush(): void {
    if (this.current !== null) this.saveNow();
  }

  /** The id of the recording in progress, if any. */
  get recordingId(): string | null {
    return this.current?.game.id ?? null;
  }

  private capture(message: ServerMessage): Captured | null {
    switch (message.t) {
      case 'state':
        if (message.pub.phase === 'lobby') return { kind: 'close' };
        // A deep copy of pub only: priv is never kept.
        return { kind: 'event', at: message.pub.serverNow, msg: { t: 'state', pub: copy(message.pub) } };
      case 'lobby':
        return message.phase === 'lobby' ? { kind: 'close' } : null;
      case 'reveal':
      case 'gesture':
      case 'narration':
      case 'accusations':
      case 'votes':
      case 'game_over':
        return { kind: 'event', at: this.deps.serverNow(), msg: copy(message) };
      default:
        return null;
    }
  }

  private apply(entry: Captured): void {
    if (entry.kind === 'close') {
      this.close();
      return;
    }
    if (entry.msg.t === 'state') {
      this.onState(entry.msg, entry.at);
      return;
    }
    const recording = this.current;
    if (recording === null) return;
    this.push(recording, entry.msg, entry.at);
    if (entry.msg.t === 'game_over') {
      recording.game.finished = true;
      recording.game.winner = entry.msg.winner;
      this.saveNow();
    } else {
      this.scheduleSave();
    }
  }

  private onState(msg: RecordedState, at: number): void {
    const pub = msg.pub;
    if (this.candidate !== undefined) this.decideResume(pub);
    const current = this.current;
    if (current !== null) {
      const newGame = current.game.roomCode !== pub.roomCode || current.cast !== castOf(pub) || (pub.phase === 'intro' && current.lastPhase !== 'intro');
      if (newGame) this.close();
    }
    const recording = this.current ?? this.begin(pub, at);
    const key = keyOf(pub);
    if (key === recording.lastKey) return;
    recording.lastKey = key;
    recording.lastPhase = pub.phase;
    recording.cast = castOf(pub);
    const game = recording.game;
    game.roomCode = pub.roomCode;
    game.infiltratorSide = pub.config.infiltratorSide;
    game.playerCount = pub.players.length;
    game.aiCount = pub.config.aiCount;
    game.days = Math.max(game.days, pub.dayNumber);
    this.push(recording, msg, at);
    if (pub.phase === 'game_over') {
      game.finished = true;
      game.winner = pub.winner;
      this.saveNow();
    } else {
      this.scheduleSave();
    }
  }

  /** The first state after a reload continues the stored recording only when it is the same game (section 3). */
  private decideResume(pub: PublicState): void {
    const game = this.candidate;
    this.candidate = undefined;
    if (game === undefined) return;
    const last = lastState(game);
    const same = last !== null && pub.phase !== 'intro' && last.roomCode === pub.roomCode && castOf(last) === castOf(pub);
    if (!same || last === null) {
      this.abandon(game);
      return;
    }
    this.current = {
      game,
      cast: castOf(last),
      lastPhase: last.phase,
      lastKey: keyOf(last),
      lastAt: game.events.at(-1)?.at ?? game.endedAt,
    };
  }

  /** A recording left behind by a reload that will not be continued: forget it, and drop it if it is only an intro. */
  private abandon(game: SavedGame): void {
    this.deps.storage.remove(RECORDING_KEY);
    if (!pastIntro(game)) void this.deps.store.delete(game.id).catch(() => undefined);
  }

  private begin(pub: PublicState, at: number): Recording {
    const id = `${pub.roomCode}-${pub.serverNow}`;
    const recording: Recording = {
      game: {
        format: SAVED_GAME_FORMAT,
        version: SAVED_GAME_VERSION,
        id,
        roomCode: pub.roomCode,
        startedAt: at,
        endedAt: at,
        savedAt: 0,
        infiltratorSide: pub.config.infiltratorSide,
        playerCount: pub.players.length,
        aiCount: pub.config.aiCount,
        days: pub.dayNumber,
        winner: null,
        finished: false,
        events: [],
      },
      cast: castOf(pub),
      lastPhase: pub.phase,
      lastKey: '',
      lastAt: Number.NEGATIVE_INFINITY,
    };
    this.current = recording;
    this.lastSaveAt = Number.NEGATIVE_INFINITY;
    this.deps.storage.set(RECORDING_KEY, id);
    return recording;
  }

  /** Stamps never go backwards. */
  private push(recording: Recording, msg: RecordedMessage, stamp: number): void {
    const at = Math.max(stamp, recording.lastAt);
    recording.lastAt = at;
    const game = recording.game;
    if (game.events.length === 0) game.startedAt = at;
    game.events.push({ at, msg });
    game.endedAt = at;
  }

  /** A state in phase lobby, or a lobby message in phase lobby: the game is over at this table. */
  private close(): void {
    const candidate = this.candidate;
    if (candidate !== undefined) {
      this.candidate = undefined;
      this.abandon(candidate);
    }
    const recording = this.current;
    if (recording === null) return;
    this.cancelSave();
    this.deps.storage.remove(RECORDING_KEY);
    if (pastIntro(recording.game)) this.saveNow();
    else void this.deps.store.delete(recording.game.id).catch(() => undefined);
    this.current = null;
  }

  private scheduleSave(): void {
    if (this.timer !== null) return;
    const delay = Math.max(0, this.lastSaveAt + SAVE_INTERVAL_MS - this.deps.timers.now());
    this.timer = this.deps.timers.setTimeout(() => {
      this.timer = null;
      if (this.current !== null) this.saveNow();
    }, delay);
  }

  private cancelSave(): void {
    if (this.timer !== null) this.deps.timers.clearTimeout(this.timer);
    this.timer = null;
  }

  /** Saves a copy: the recording keeps growing while IndexedDB writes it. */
  private saveNow(): void {
    const recording = this.current;
    if (recording === null) return;
    this.cancelSave();
    const now = this.deps.timers.now();
    this.lastSaveAt = now;
    recording.game.savedAt = now;
    const snapshot: SavedGame = { ...recording.game, events: recording.game.events.slice() };
    void this.deps.store.put(snapshot).catch(() => undefined);
  }
}
