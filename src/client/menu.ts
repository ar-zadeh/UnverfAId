// Landing room, the "Who wears the mask?" mode screen, the join dialog, and the settings dialog
// (build/07 sections 4, 12, 14; build/18 sections 3 and 5.3). The options are always in the DOM; the
// flashlight only decides what is visible. Dialogs open with showModal(), trap focus natively, close on
// Escape or a backdrop click, and return focus to their opener.

import { INFILTRATOR_SIDES, type InfiltratorSide } from '../shared/protocol.js';
import type { GameAudio, TestSoundResult } from './audio.js';
import { byId, isHtmlElement } from './dom.js';
import type { LobbyName } from './lobbyName.js';
import type { SafeStorage } from './platform.js';
import { isUiTheme, type PreferenceStore } from './preferences.js';
import { currentUiTheme } from './uiTheme.js';

/** The last mode card picked. It only decides which card has focus next time (build/18 section 4). */
export const MODE_KEY = 'aah.mode';

function isInfiltratorSide(value: unknown): value is InfiltratorSide {
  return typeof value === 'string' && (INFILTRATOR_SIDES as readonly string[]).includes(value);
}

export interface MenuHandlers {
  /** A mode card was clicked: create a table in that mode. */
  onCreate(mode: InfiltratorSide): void;
  onJoin(): void;
  onHelp(): void;
  /** The settings dialog closed (any way). */
  onSettingsClosed(): void;
  /** "Compare them side by side": opens the look picker over Settings (build/13 section 4.3). */
  onCompareThemes(): void;
  /** The Saved games dialog opened (build/16 section 6): fill its list. */
  onSavedGames?(): void;
}

export type EntryKind = 'create' | 'join';

export interface MenuOptions {
  /** False on a device without a graphics card: the CRT row shows as off and cannot be turned on (D-12). */
  crtAvailable?: boolean;
  /** False when this browser cannot keep saved games (no IndexedDB): the option says so (build/16 section 4). */
  savedGames?: boolean;
  /** Where the last picked mode (`aah.mode`) is kept. Without it the choice lasts for the page. */
  storage?: SafeStorage;
  /** The lobby name shown and changed in Settings (build/18 section 5.3). */
  lobbyName?: LobbyName;
}

/** The Saved games option's subtitle when this browser has no IndexedDB. */
export const SAVED_UNAVAILABLE_TEXT = 'This browser cannot keep saved games.';

/** The CRT row's note on a device without a graphics card. */
export const CRT_UNAVAILABLE_TEXT = 'Off on this device: there is no graphics card, and the effect would slow the picture down.';

const TEST_STATUS: Readonly<Record<TestSoundResult, string>> = Object.freeze({
  played: '',
  unavailable: 'Sound is unavailable on this device right now.',
  muted: 'Turn sound on and raise the volume to test it.',
});

function openDialog(dialog: HTMLDialogElement): void {
  if (dialog.open) return;
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}

function closeDialog(dialog: HTMLDialogElement): void {
  if (!dialog.open) return;
  if (typeof dialog.close === 'function') dialog.close();
  else {
    dialog.removeAttribute('open');
    dialog.dispatchEvent(new Event('close'));
  }
}

export class MainMenu {
  private active = true;
  private readonly landing: HTMLElement;
  private readonly modes: HTMLDialogElement;
  private readonly entry: HTMLDialogElement;
  private readonly settings: HTMLDialogElement;
  private readonly saved: HTMLDialogElement;
  private openers = new Map<HTMLDialogElement, HTMLElement | null>();
  private frame: number | null = null;
  private pending: { x: number; y: number } | null = null;
  private testGeneration = 0;
  private readonly crtAvailable: boolean;
  private readonly storage: SafeStorage | null;
  private readonly lobbyName: LobbyName | null;
  private pickedMode: InfiltratorSide | null = null;

  constructor(
    private readonly doc: Document,
    private readonly prefs: PreferenceStore,
    private readonly audio: GameAudio,
    private readonly handlers: MenuHandlers,
    options: MenuOptions = {},
  ) {
    this.crtAvailable = options.crtAvailable ?? true;
    this.storage = options.storage ?? null;
    this.lobbyName = options.lobbyName ?? null;
    this.landing = byId(doc, 'landing');
    this.modes = byId<HTMLDialogElement>(doc, 'mode-dialog');
    this.entry = byId<HTMLDialogElement>(doc, 'entry-dialog');
    this.settings = byId<HTMLDialogElement>(doc, 'settings-dialog');
    this.saved = byId<HTMLDialogElement>(doc, 'saved-dialog');

    byId(doc, 'menu-new').addEventListener('click', () => this.openModes());
    byId(doc, 'menu-join').addEventListener('click', () => this.openEntry('join'));
    byId(doc, 'menu-settings').addEventListener('click', () => this.openSettings());
    byId(doc, 'landing-help').addEventListener('click', () => handlers.onHelp());
    byId(doc, 'menu-saved').addEventListener('click', () => this.openSaved());
    if (options.savedGames === false) {
      const note = byId(doc, 'menu-saved').querySelector('small');
      if (note !== null) note.textContent = SAVED_UNAVAILABLE_TEXT;
    }
    this.landing.addEventListener('click', (event) => {
      if ((event.target as Element).closest('button') !== null) audio.click();
    });

    // The cards are outside #landing, so the landing's click sound does not cover them.
    for (const card of this.modes.querySelectorAll<HTMLButtonElement>('.mode-card')) {
      card.addEventListener('click', () => {
        const mode = card.dataset.mode;
        if (!isInfiltratorSide(mode)) return;
        audio.click();
        this.pickedMode = mode;
        this.storage?.set(MODE_KEY, mode);
        closeDialog(this.modes);
        handlers.onCreate(mode);
      });
    }
    byId(doc, 'mode-close').addEventListener('click', () => closeDialog(this.modes));
    byId(doc, 'join').addEventListener('click', () => handlers.onJoin());
    byId(doc, 'code').addEventListener('keydown', (event) => {
      if ((event as KeyboardEvent).key === 'Enter') {
        event.preventDefault();
        handlers.onJoin();
      }
    });
    byId(doc, 'entry-close').addEventListener('click', () => closeDialog(this.entry));
    byId(doc, 'settings-close').addEventListener('click', () => closeDialog(this.settings));
    byId(doc, 'settings-done').addEventListener('click', () => closeDialog(this.settings));
    byId(doc, 'saved-close').addEventListener('click', () => closeDialog(this.saved));

    for (const dialog of [this.modes, this.entry, this.settings, this.saved]) {
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog && this.outside(dialog, event as MouseEvent)) closeDialog(dialog);
      });
      dialog.addEventListener('close', () => {
        const opener = this.openers.get(dialog) ?? null;
        this.openers.delete(dialog);
        if (dialog === this.settings) handlers.onSettingsClosed();
        if (opener !== null && opener.isConnected && !opener.closest('[hidden],[inert]')) opener.focus();
      });
    }

    // The lobby name is not a preference: it stays in `aah.name`. An emptied box shows the saved name again.
    const name = byId<HTMLInputElement>(doc, 'settings-name');
    name.addEventListener('change', () => {
      name.value = this.lobbyName?.save(name.value) ?? '';
    });
    const sound = byId<HTMLInputElement>(doc, 'settings-sound');
    sound.addEventListener('change', () => {
      prefs.save({ sound: sound.checked });
      if (sound.checked) audio.unlock();
    });
    byId(doc, 'menu-sound').addEventListener('click', () => {
      const on = !prefs.get().sound;
      prefs.save({ sound: on });
      if (on) audio.unlock();
    });
    const volume = byId<HTMLInputElement>(doc, 'settings-volume');
    volume.addEventListener('input', () => prefs.save({ volume: Number(volume.value) / 100 }));
    const reveal = byId<HTMLInputElement>(doc, 'settings-reveal');
    reveal.addEventListener('change', () => prefs.save({ revealMenu: reveal.checked }));
    byId(doc, 'menu-reveal').addEventListener('click', () => prefs.save({ revealMenu: !prefs.get().revealMenu }));
    const motion = byId<HTMLInputElement>(doc, 'settings-motion');
    motion.addEventListener('change', () => prefs.save({ reducedMotion: motion.checked }));
    const crt = byId<HTMLInputElement>(doc, 'settings-crt');
    crt.addEventListener('change', () => {
      if (this.crtAvailable) prefs.save({ crt: crt.checked });
    });
    if (!this.crtAvailable) {
      // The saved setting is kept, so the same storage on a device with a graphics card still has it.
      crt.disabled = true;
      const row = crt.closest('.setting-row');
      row?.classList.add('unavailable');
      const note = row?.querySelector('small');
      if (note) note.textContent = CRT_UNAVAILABLE_TEXT;
    }
    const atTable = byId<HTMLInputElement>(doc, 'settings-at-table');
    atTable.addEventListener('change', () => prefs.save({ atTable: atTable.checked }));
    const theme = byId<HTMLSelectElement>(doc, 'settings-theme');
    theme.addEventListener('change', () => {
      if (isUiTheme(theme.value)) prefs.save({ uiTheme: theme.value });
    });
    byId(doc, 'settings-theme-compare').addEventListener('click', () => handlers.onCompareThemes());
    byId(doc, 'settings-test').addEventListener('click', () => void this.testSound());

    this.landing.addEventListener('pointermove', (event) => {
      if (this.active && !this.isAnyDialogOpen()) this.aim(event.clientX, event.clientY);
    });
    this.landing.addEventListener('focusin', (event) => {
      const option = (event.target as Element).closest<HTMLElement>('.room-option');
      if (option !== null) {
        const box = option.getBoundingClientRect();
        this.aim(box.left + box.width / 2, box.top + box.height / 2);
      }
    });
    const view = doc.defaultView;
    view?.addEventListener('resize', () => {
      if (this.active) this.initialAim();
    });

    prefs.onChange(() => this.sync());
    this.sync();
    this.initialAim();
  }

  private outside(dialog: HTMLDialogElement, event: MouseEvent): boolean {
    const box = dialog.getBoundingClientRect();
    if (box.width === 0 && box.height === 0) return true;
    return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
  }

  private remember(dialog: HTMLDialogElement): void {
    if (dialog.open) return;
    const active = this.doc.activeElement;
    this.openers.set(dialog, isHtmlElement(active) && active !== this.doc.body ? active : null);
  }

  /** `create` opens the mode screen (a table is created from its cards); `join` opens the join dialog. */
  openEntry(kind: EntryKind): void {
    if (kind === 'create') {
      this.openModes();
      return;
    }
    byId(this.doc, 'landing-error').hidden = true;
    this.remember(this.entry);
    openDialog(this.entry);
    byId(this.doc, 'code').focus();
  }

  /** New game: "Who wears the mask?", with the card of the last mode picked focused. */
  openModes(): void {
    this.remember(this.modes);
    openDialog(this.modes);
    const mode = this.lastMode();
    this.modes.querySelector<HTMLElement>(`.mode-card[data-mode="${mode}"]`)?.focus();
  }

  private lastMode(): InfiltratorSide {
    if (this.pickedMode !== null) return this.pickedMode;
    const stored = this.storage?.get(MODE_KEY);
    return isInfiltratorSide(stored) ? stored : 'ai';
  }

  /** The landing's error display: opens the entry dialog in join mode when it is closed. */
  showError(text: string): void {
    if (!this.entry.open) this.openEntry('join');
    const error = byId(this.doc, 'landing-error');
    error.textContent = text;
    error.hidden = false;
  }

  hideError(): void {
    byId(this.doc, 'landing-error').hidden = true;
  }

  openSettings(): void {
    if (!this.settings.open) byId<HTMLInputElement>(this.doc, 'settings-name').value = this.lobbyName?.get() ?? '';
    this.remember(this.settings);
    openDialog(this.settings);
    byId(this.doc, 'settings-close').focus();
  }

  closeSettings(): void {
    closeDialog(this.settings);
  }

  closeEntry(): void {
    closeDialog(this.entry);
  }

  /** Saved games (build/16 section 6). */
  openSaved(): void {
    this.remember(this.saved);
    openDialog(this.saved);
    byId(this.doc, 'saved-close').focus();
    this.handlers.onSavedGames?.();
  }

  closeSaved(): void {
    closeDialog(this.saved);
  }

  isAnyDialogOpen(): boolean {
    return this.modes.open || this.entry.open || this.settings.open || this.saved.open;
  }

  /** Called by show(): leaving the landing closes the landing's dialogs. */
  setActive(active: boolean): void {
    const leaving = this.active && !active;
    this.active = active;
    this.audio.setLandingActive(active);
    if (!active) {
      closeDialog(this.modes);
      closeDialog(this.entry);
      closeDialog(this.saved);
      if (leaving) closeDialog(this.settings);
      if (this.frame !== null) {
        this.doc.defaultView?.cancelAnimationFrame?.(this.frame);
        this.frame = null;
      }
    } else {
      this.initialAim();
    }
    byId(this.doc, 'settings-main-menu').hidden = active;
  }

  private aim(x: number, y: number): void {
    this.pending = { x, y };
    const view = this.doc.defaultView;
    if (this.frame !== null) return;
    const apply = (): void => {
      this.frame = null;
      if (this.pending === null) return;
      this.landing.style.setProperty('--beam-x', `${Math.round(this.pending.x)}px`);
      this.landing.style.setProperty('--beam-y', `${Math.round(this.pending.y)}px`);
    };
    if (typeof view?.requestAnimationFrame === 'function') this.frame = view.requestAnimationFrame(apply);
    else apply();
  }

  private initialAim(): void {
    const box = byId(this.doc, 'menu-new').getBoundingClientRect();
    if (box.width > 0) this.aim(box.left + box.width * 0.45, box.top + box.height * 0.6);
  }

  private async testSound(): Promise<void> {
    const button = byId<HTMLButtonElement>(this.doc, 'settings-test');
    const status = byId(this.doc, 'settings-test-status');
    const generation = ++this.testGeneration;
    button.setAttribute('aria-busy', 'true');
    status.textContent = '';
    this.audio.unlock();
    const result = await this.audio.testSound();
    if (generation !== this.testGeneration) return;
    button.removeAttribute('aria-busy');
    status.textContent = TEST_STATUS[result];
  }

  /** Writes every preference to its controls and the document classes. */
  sync(): void {
    const prefs = this.prefs.get();
    const root = this.doc.documentElement;
    byId<HTMLInputElement>(this.doc, 'settings-sound').checked = prefs.sound;
    const volume = Math.round(prefs.volume * 100);
    const slider = byId<HTMLInputElement>(this.doc, 'settings-volume');
    if (slider.value !== String(volume)) slider.value = String(volume);
    byId(this.doc, 'settings-volume-value').textContent = `${volume}%`;
    byId<HTMLButtonElement>(this.doc, 'settings-test').disabled = !prefs.sound || prefs.volume === 0;
    byId<HTMLInputElement>(this.doc, 'settings-reveal').checked = prefs.revealMenu;
    byId<HTMLInputElement>(this.doc, 'settings-motion').checked = prefs.reducedMotion;
    const crtOn = prefs.crt && this.crtAvailable;
    byId<HTMLInputElement>(this.doc, 'settings-crt').checked = crtOn;
    byId<HTMLInputElement>(this.doc, 'settings-at-table').checked = prefs.atTable;
    byId<HTMLSelectElement>(this.doc, 'settings-theme').value = currentUiTheme(this.doc);
    const menuSound = byId(this.doc, 'menu-sound');
    menuSound.textContent = prefs.sound ? 'Sound on' : 'Sound off';
    menuSound.setAttribute('aria-pressed', String(prefs.sound));
    const menuReveal = byId(this.doc, 'menu-reveal');
    menuReveal.textContent = prefs.revealMenu ? 'Dim the room' : 'Reveal menu';
    menuReveal.setAttribute('aria-pressed', String(prefs.revealMenu));
    this.landing.classList.toggle('menu-revealed', prefs.revealMenu);
    root.classList.toggle('reduce-motion', prefs.reducedMotion);
    root.classList.toggle('crt-on', crtOn);
  }
}
