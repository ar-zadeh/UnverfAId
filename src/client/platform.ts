// Injected browser services. Every client module takes time, timers, and storage from here, so
// tests run the HUD against a controlled clock and in-memory storage (build/10 "Tooling and fixtures").

export interface Timers {
  /** Local wall-clock milliseconds (Date.now in the browser). */
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

/** Storage that never throws. A blocked or full store reads as empty and ignores writes. */
export class SafeStorage {
  constructor(private readonly storage: StorageLike | null) {}

  get(key: string): string | null {
    try {
      return this.storage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  /** Returns false when the write failed. */
  set(key: string, value: string): boolean {
    try {
      if (this.storage === null) return false;
      this.storage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  }

  remove(key: string): void {
    try {
      this.storage?.removeItem(key);
    } catch {
      // Nothing to remove.
    }
  }

  /** Every key that starts with the prefix. */
  keys(prefix: string): string[] {
    const found: string[] = [];
    try {
      if (this.storage === null) return found;
      for (let i = 0; i < this.storage.length; i += 1) {
        const key = this.storage.key(i);
        if (key !== null && key.startsWith(prefix)) found.push(key);
      }
    } catch {
      // Treat as empty.
    }
    return found;
  }

  /** True when storage is usable. Coach marks count as seen when it is not. */
  usable(): boolean {
    try {
      if (this.storage === null) return false;
      const probe = 'aah.probe';
      this.storage.setItem(probe, '1');
      this.storage.removeItem(probe);
      return true;
    } catch {
      return false;
    }
  }
}

/** Browser timers bound to a window. */
export function browserTimers(win: Window): Timers {
  return {
    now: () => Date.now(),
    setTimeout: (fn, ms) => win.setTimeout(fn, ms),
    clearTimeout: (handle) => win.clearTimeout(handle as number),
  };
}
