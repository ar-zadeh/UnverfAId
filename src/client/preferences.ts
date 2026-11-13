// Per-device settings (build/07 section 12). One JSON object under `aah.preferences`. Each field is
// validated on read and falls back to its own default; unparsable JSON gives all defaults. A storage
// failure on save is ignored, so the change still applies for this visit.

import type { SafeStorage } from './platform.js';

export const PREFERENCES_KEY = 'aah.preferences';

export interface Preferences {
  sound: boolean;
  /** 0 to 1. */
  volume: number;
  revealMenu: boolean;
  reducedMotion: boolean;
  firstPerson: boolean;
  crt: boolean;
  autoSend: boolean;
}

export function defaultPreferences(osReducedMotion: boolean): Preferences {
  return {
    sound: true,
    volume: 0.65,
    revealMenu: false,
    reducedMotion: osReducedMotion,
    firstPerson: false,
    crt: true,
    autoSend: false,
  };
}

const BOOLEAN_FIELDS = ['sound', 'revealMenu', 'reducedMotion', 'firstPerson', 'crt', 'autoSend'] as const;

/** Reads stored preferences; each malformed field keeps its default. */
export function parsePreferences(raw: string | null, osReducedMotion: boolean): Preferences {
  const result = defaultPreferences(osReducedMotion);
  if (raw === null) return result;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return result;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return result;
  const record = value as Record<string, unknown>;
  for (const field of BOOLEAN_FIELDS) {
    if (typeof record[field] === 'boolean') result[field] = record[field];
  }
  const volume = record.volume;
  if (typeof volume === 'number' && Number.isFinite(volume)) {
    result.volume = Math.min(1, Math.max(0, volume));
  }
  return result;
}

/** The live preference object plus a change event. */
export class PreferenceStore {
  readonly changes = new EventTarget();
  private current: Preferences;

  constructor(
    private readonly storage: SafeStorage,
    osReducedMotion: boolean,
  ) {
    this.current = parsePreferences(storage.get(PREFERENCES_KEY), osReducedMotion);
  }

  get(): Readonly<Preferences> {
    return this.current;
  }

  /** Merges the change, writes it, and dispatches `change`. */
  save(change: Partial<Preferences>): void {
    const next = { ...this.current };
    for (const field of BOOLEAN_FIELDS) {
      const v = change[field];
      if (typeof v === 'boolean') next[field] = v;
    }
    if (typeof change.volume === 'number' && Number.isFinite(change.volume)) {
      next.volume = Math.min(1, Math.max(0, change.volume));
    }
    this.current = next;
    this.storage.set(PREFERENCES_KEY, JSON.stringify(next));
    this.changes.dispatchEvent(new Event('change'));
  }

  onChange(listener: () => void): () => void {
    this.changes.addEventListener('change', listener);
    return () => this.changes.removeEventListener('change', listener);
  }
}
