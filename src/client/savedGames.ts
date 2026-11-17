// Saved games in IndexedDB (build/16 section 4). Database `aah-saved-games`, version 1, two object stores
// keyed by `id`: `games` holds the full recordings and `summaries` the list fields, so the list opens without
// loading every recording. Both stores are written in one transaction, and each save keeps only the newest
// games. When IndexedDB is unavailable there is no store, so there is no recorder either.

import { summaryOf, type SavedGame, type SavedGameSummary } from './gameRecorder.js';

export const SAVED_GAMES_DB = 'aah-saved-games';
export const SAVED_GAMES_DB_VERSION = 1;
export const GAMES_STORE = 'games';
export const SUMMARIES_STORE = 'summaries';
/** After each save only this many games stay, newest first by `startedAt`. */
export const KEEP_GAMES = 40;

/** Where saved games live. IndexedDB in the browser; tests use an in-memory store with the same rules. */
export interface GameStore {
  /** Every summary, newest first. */
  list(): Promise<SavedGameSummary[]>;
  get(id: string): Promise<SavedGame | null>;
  /** Writes the game and its summary together, then keeps the newest KEEP_GAMES (never dropping this one). */
  put(game: SavedGame): Promise<void>;
  delete(id: string): Promise<void>;
}

/** Newest first by `startedAt`. */
export function newestFirst(summaries: readonly SavedGameSummary[]): SavedGameSummary[] {
  return [...summaries].sort((a, b) => b.startedAt - a.startedAt);
}

/** The ids to delete after saving `savedId`: everything past the newest `limit`, except the game just saved. */
export function idsToPrune(summaries: readonly SavedGameSummary[], savedId: string, limit = KEEP_GAMES): string[] {
  return newestFirst(summaries)
    .slice(limit)
    .map((summary) => summary.id)
    .filter((id) => id !== savedId);
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export class IdbGameStore implements GameStore {
  private opening: Promise<IDBDatabase> | null = null;

  constructor(private readonly factory: IDBFactory) {}

  private db(): Promise<IDBDatabase> {
    if (this.opening !== null) return this.opening;
    const opening = new Promise<IDBDatabase>((resolve, reject) => {
      const req = this.factory.open(SAVED_GAMES_DB, SAVED_GAMES_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(GAMES_STORE)) db.createObjectStore(GAMES_STORE, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(SUMMARIES_STORE)) db.createObjectStore(SUMMARIES_STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => {
        const db = req.result;
        // Another tab upgrading the database: let it, and open again on the next call.
        db.onversionchange = () => {
          db.close();
          this.opening = null;
        };
        resolve(db);
      };
      req.onerror = () => reject(req.error ?? new Error('IndexedDB unavailable'));
      req.onblocked = () => reject(new Error('IndexedDB blocked'));
    });
    // A failed open is tried again next time instead of failing for good.
    opening.catch(() => {
      if (this.opening === opening) this.opening = null;
    });
    this.opening = opening;
    return opening;
  }

  async list(): Promise<SavedGameSummary[]> {
    const db = await this.db();
    const tx = db.transaction(SUMMARIES_STORE, 'readonly');
    const all = await request(tx.objectStore(SUMMARIES_STORE).getAll() as IDBRequest<SavedGameSummary[]>);
    return newestFirst(all);
  }

  async get(id: string): Promise<SavedGame | null> {
    const db = await this.db();
    const tx = db.transaction(GAMES_STORE, 'readonly');
    const game = await request(tx.objectStore(GAMES_STORE).get(id) as IDBRequest<SavedGame | undefined>);
    return game ?? null;
  }

  async put(game: SavedGame): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([GAMES_STORE, SUMMARIES_STORE], 'readwrite');
    const finished = done(tx);
    const games = tx.objectStore(GAMES_STORE);
    const summaries = tx.objectStore(SUMMARIES_STORE);
    games.put(game);
    summaries.put(summaryOf(game));
    // The pruning reads and deletes inside the same transaction, after both writes.
    const all = summaries.getAll() as IDBRequest<SavedGameSummary[]>;
    all.onsuccess = () => {
      for (const id of idsToPrune(all.result, game.id)) {
        games.delete(id);
        summaries.delete(id);
      }
    };
    await finished;
  }

  async delete(id: string): Promise<void> {
    const db = await this.db();
    const tx = db.transaction([GAMES_STORE, SUMMARIES_STORE], 'readwrite');
    const finished = done(tx);
    tx.objectStore(GAMES_STORE).delete(id);
    tx.objectStore(SUMMARIES_STORE).delete(id);
    await finished;
  }
}

/** The browser's store, or null when this browser has no IndexedDB (or blocks reaching it). */
export function openSavedGames(getFactory: () => IDBFactory | null | undefined): GameStore | null {
  try {
    const factory = getFactory();
    return factory === null || factory === undefined ? null : new IdbGameStore(factory);
  } catch {
    return null;
  }
}
