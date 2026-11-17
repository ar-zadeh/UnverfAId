// Test-only saved-game fixtures (build/16 section 11): an in-memory GameStore with the IndexedDB store's rules,
// wire snapshots projected from a humans-in-disguise table (seat 0 is the human Mastermind, so its private
// state carries every secret a recording must leave out), a recorder rig that can "reload", and hand-built
// saved games for the replay engine. Nothing under src/ imports this file.

import { GameRecorder, summaryOf, type RecordedEvent, type RecordedMessage, type SavedGame } from '../../src/client/gameRecorder.js';
import { SafeStorage } from '../../src/client/platform.js';
import { idsToPrune, newestFirst, type GameStore } from '../../src/client/savedGames.js';
import { projectPrivateState, projectPublicState } from '../../src/server/projection.js';
import type { Phase, PrivateState, PublicState, ServerMessage, TableSnapshot } from '../../src/shared/protocol.js';
import { createFakeClock, settle, type FakeClock } from './fake-clock.js';
import { fakeTimers, humanAt, humansTable, HUD_START_MS, MemoryStorage } from './hud.js';

/** The IndexedDB store's behaviour over a Map: copies in and out, newest 40 kept after each put. */
export class MemoryGameStore implements GameStore {
  readonly games = new Map<string, SavedGame>();
  puts = 0;
  readonly deleted: string[] = [];

  list(): Promise<ReturnType<typeof summaryOf>[]> {
    return Promise.resolve(newestFirst([...this.games.values()].map(summaryOf)));
  }

  get(id: string): Promise<SavedGame | null> {
    const game = this.games.get(id);
    return Promise.resolve(game === undefined ? null : structuredClone(game));
  }

  put(game: SavedGame): Promise<void> {
    this.puts += 1;
    this.games.set(game.id, structuredClone(game));
    for (const id of idsToPrune([...this.games.values()].map(summaryOf), game.id)) this.games.delete(id);
    return Promise.resolve();
  }

  delete(id: string): Promise<void> {
    this.deleted.push(id);
    this.games.delete(id);
    return Promise.resolve();
  }

  /** The one stored game; throws when there is not exactly one. */
  only(): SavedGame {
    const all = [...this.games.values()];
    if (all.length !== 1) throw new Error(`expected one stored game, found ${all.length}`);
    return all[0] as SavedGame;
  }
}

/** The seat whose private state is projected: the human Mastermind. */
export const MASTERMIND_SEAT = 0;

/** A projected snapshot of the fixture table in a phase, for the Mastermind's socket. */
export function tableState(phase: Phase, serverNow: number, patch: Partial<TableSnapshot> = {}): { pub: PublicState; priv: PrivateState } {
  const table = humansTable(phase, { roomCode: 'QMTR', ...patch });
  return { pub: projectPublicState(table, serverNow), priv: projectPrivateState(table, humanAt(table, MASTERMIND_SEAT)) };
}

/** The `state` frame the Mastermind's socket receives. */
export function stateMessage(phase: Phase, serverNow: number, patch: Partial<TableSnapshot> = {}): Extract<ServerMessage, { t: 'state' }> {
  const { pub, priv } = tableState(phase, serverNow, patch);
  return { t: 'state', pub, priv };
}

export interface RecorderRig {
  recorder: GameRecorder;
  store: MemoryGameStore;
  storage: MemoryStorage;
  clock: FakeClock;
  /** Records one message, then lets the recorder's promises settle. */
  feed(...messages: ServerMessage[]): Promise<void>;
  /** A new recorder over the same store, storage and clock: the page was reloaded. */
  reload(): Promise<RecorderRig>;
}

/** A recorder on a fake clock whose server estimate equals local time. */
export async function recorderRig(
  shared: { store?: MemoryGameStore; storage?: MemoryStorage; clock?: FakeClock } = {},
): Promise<RecorderRig> {
  const store = shared.store ?? new MemoryGameStore();
  const storage = shared.storage ?? new MemoryStorage();
  const clock = shared.clock ?? createFakeClock(HUD_START_MS);
  const recorder = new GameRecorder({ store, storage: new SafeStorage(storage), timers: fakeTimers(clock), serverNow: () => clock.now() });
  await recorder.ready;
  const rig: RecorderRig = {
    recorder,
    store,
    storage,
    clock,
    feed: async (...messages) => {
      for (const message of messages) recorder.record(message);
      await settle();
    },
    reload: () => recorderRig({ store, storage, clock }),
  };
  return rig;
}

/** A saved game straight from events, with its summary fields worked out the way the recorder does. */
export function savedGameOf(events: { at: number; msg: RecordedMessage }[], overrides: Partial<SavedGame> = {}): SavedGame {
  const sorted: RecordedEvent[] = [...events].sort((a, b) => a.at - b.at);
  const states = sorted.flatMap((event) => (event.msg.t === 'state' ? [event.msg.pub] : []));
  const first = states[0];
  if (first === undefined) throw new Error('a saved game needs a state');
  return {
    format: 'aah-replay',
    version: 1,
    id: `${first.roomCode}-${first.serverNow}`,
    roomCode: first.roomCode,
    startedAt: sorted[0]?.at ?? 0,
    endedAt: sorted.at(-1)?.at ?? 0,
    savedAt: HUD_START_MS,
    infiltratorSide: first.config.infiltratorSide,
    playerCount: first.players.length,
    aiCount: first.config.aiCount,
    days: Math.max(...states.map((pub) => pub.dayNumber)),
    winner: null,
    finished: false,
    events: sorted,
    ...overrides,
  };
}

/** A recorded `state` for the engine: the fixture's pub with the given deadlines. */
export function recordedState(
  phase: Phase,
  at: number,
  deadlines: { turnEndsAt?: number | null; phaseEndsAt?: number | null } = {},
): { at: number; msg: RecordedMessage } {
  const pub = tableState(phase, at).pub;
  return { at, msg: { t: 'state', pub: { ...pub, turnEndsAt: deadlines.turnEndsAt ?? null, phaseEndsAt: deadlines.phaseEndsAt ?? null, challenge: null } } };
}

/** A recorded narration, easy to tell apart in a dispatch log. */
export function recordedNarration(at: number, text: string): { at: number; msg: RecordedMessage } {
  return { at, msg: { t: 'narration', text, kind: 'info' } };
}
