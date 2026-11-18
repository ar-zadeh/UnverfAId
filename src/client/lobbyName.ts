// The lobby name (build/18 section 5). It only shows in the lobby's player list, because every seat
// gets a codename in the game, so it is asked once on the first visit and changed in Settings. It is
// kept under `aah.name`, so a name typed before this screen existed is never asked for again.

import { byId } from './dom.js';
import type { SafeStorage } from './platform.js';

export const NAME_KEY = 'aah.name';
export const NAME_MAX_CHARS = 20;
/** Sent with create and join when no name is saved. */
export const FALLBACK_NAME = 'Player';

/** Trims a typed name and cuts it to 20 characters. */
export function cleanLobbyName(raw: string): string {
  return Array.from(raw.trim()).slice(0, NAME_MAX_CHARS).join('').trim();
}

/** The saved lobby name. A blocked storage keeps it in memory for the page. */
export class LobbyName {
  private memory: string | null = null;

  constructor(private readonly storage: SafeStorage) {}

  /** The saved name, or null when there is none. */
  get(): string | null {
    if (this.memory !== null) return this.memory;
    const stored = cleanLobbyName(this.storage.get(NAME_KEY) ?? '');
    return stored !== '' ? stored : null;
  }

  /** Saves a name and returns what is saved now. An empty value never overwrites a saved name. */
  save(raw: string): string | null {
    const name = cleanLobbyName(raw);
    if (name === '') return this.get();
    this.memory = name;
    this.storage.set(NAME_KEY, name);
    return name;
  }

  /** The name to send with create and join. */
  forTable(): string {
    return this.get() ?? FALLBACK_NAME;
  }
}

/** "What should we call you?" (`#name-dialog`). It has no close button; Escape dismisses it. */
export class LobbyNameDialog {
  private readonly dialog: HTMLDialogElement;
  private readonly input: HTMLInputElement;
  private readonly button: HTMLButtonElement;
  private waiting: (() => void)[] = [];

  constructor(
    doc: Document,
    private readonly name: LobbyName,
  ) {
    this.dialog = byId<HTMLDialogElement>(doc, 'name-dialog');
    this.input = byId<HTMLInputElement>(doc, 'name-input');
    this.button = byId<HTMLButtonElement>(doc, 'name-save');
    this.input.addEventListener('input', () => this.sync());
    this.input.addEventListener('keydown', (event) => {
      if ((event as KeyboardEvent).key !== 'Enter') return;
      event.preventDefault();
      this.save();
    });
    this.button.addEventListener('click', () => this.save());
    // Escape closes the dialog natively without saving; any close runs the waiting callbacks.
    this.dialog.addEventListener('close', () => this.finish());
  }

  get isOpen(): boolean {
    return this.dialog.open;
  }

  /** Opens with the saved name filled in. `onDone` runs once, after the dialog closes, answered or not. */
  open(onDone?: () => void): void {
    if (onDone !== undefined) this.waiting.push(onDone);
    if (this.dialog.open) return;
    this.input.value = this.name.get() ?? '';
    this.sync();
    if (typeof this.dialog.showModal === 'function') {
      try {
        this.dialog.showModal();
      } catch {
        this.dialog.setAttribute('open', '');
      }
    } else {
      this.dialog.setAttribute('open', '');
    }
    this.input.focus();
  }

  close(): void {
    if (!this.dialog.open) return;
    if (typeof this.dialog.close === 'function') this.dialog.close();
    else {
      this.dialog.removeAttribute('open');
      this.finish();
    }
  }

  private sync(): void {
    this.button.disabled = cleanLobbyName(this.input.value) === '';
  }

  private save(): void {
    if (cleanLobbyName(this.input.value) === '') return;
    this.name.save(this.input.value);
    this.close();
  }

  private finish(): void {
    const waiting = this.waiting;
    this.waiting = [];
    for (const done of waiting) done();
  }
}
