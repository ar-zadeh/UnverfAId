// Interface looks (build/13 sections 3 and 4). The look is a `data-ui-theme` attribute on the root
// element; the stylesheets under themes/ do the rest, so the 3D room never changes. The picker dialog
// lets the player compare the looks side by side: picking one previews it at once, and closing the
// dialog, by any route, saves the selected look.

import { escapeHtml } from './dom.js';
import { SafeStorage } from './platform.js';
import { PREFERENCES_KEY, parsePreferences, type PreferenceStore, type UiTheme } from './preferences.js';

export interface UiThemeInfo {
  id: UiTheme;
  name: string;
  blurb: string;
}

/** In picker order. */
export const UI_THEMES: readonly UiThemeInfo[] = Object.freeze([
  { id: 'lamplight', name: 'Lamplight', blurb: 'Warm brass on dark glass. The original look.' },
  { id: 'crimson', name: 'Crimson', blurb: 'Clean and simple. Quiet glass panels with one red edge for what matters.' },
  { id: 'phosphor', name: 'Phosphor', blurb: 'A green terminal screen, like the old machines around the room.' },
]);

const THEME_COLOR: Readonly<Record<UiTheme, string>> = Object.freeze({
  lamplight: '#101b20',
  crimson: '#0b0b0c',
  phosphor: '#020a04',
});

interface ThemeState {
  prefs: PreferenceStore | null;
  preview: UiTheme | null;
}

// Per document, so several Apps in separate test documents never share a look.
const states = new WeakMap<Document, ThemeState>();

function stateOf(doc: Document): ThemeState {
  let state = states.get(doc);
  if (state === undefined) {
    state = { prefs: null, preview: null };
    states.set(doc, state);
  }
  return state;
}

/** Before the App binds its preference store: the saved look straight from this device's storage. */
function storedTheme(): UiTheme | null {
  let raw: Storage | null = null;
  try {
    raw = globalThis.localStorage ?? null;
  } catch {
    raw = null;
  }
  return parsePreferences(new SafeStorage(raw).get(PREFERENCES_KEY), false).uiTheme;
}

/** The look being previewed in the open picker, else the saved look, else Lamplight. */
export function currentUiTheme(doc: Document = document): UiTheme {
  const state = stateOf(doc);
  const saved = state.prefs !== null ? state.prefs.get().uiTheme : storedTheme();
  return state.preview ?? saved ?? 'lamplight';
}

/** Puts the current look on the root element and the browser's theme colour. */
export function applyUiTheme(doc: Document = document): void {
  const theme = currentUiTheme(doc);
  doc.documentElement.dataset.uiTheme = theme;
  doc.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme]);
}

/** The App's preference store owns the saved look from here on; every change re-applies it. */
export function bindUiTheme(doc: Document, prefs: PreferenceStore): () => void {
  const state = stateOf(doc);
  state.prefs = prefs;
  state.preview = null;
  applyUiTheme(doc);
  return prefs.onChange(() => applyUiTheme(doc));
}

function setPreview(doc: Document, theme: UiTheme | null): void {
  stateOf(doc).preview = theme;
  applyUiTheme(doc);
}

// Applied once at load, before any screen shows.
if (typeof document !== 'undefined') applyUiTheme(document);

// ---------------------------------------------------------------------------
// The picker (section 4.1)
// ---------------------------------------------------------------------------

const ROOM_SHOT = new URL('./assets/theme-preview-room.jpg', import.meta.url).href;

const SHIELD = '<svg viewBox="0 0 16 16"><path d="M8 1.5 13.5 3.6v4c0 3.3-2.3 5.7-5.5 6.9C4.8 13.3 2.5 10.9 2.5 7.6v-4Z" /></svg>';

/** The same miniature table for every option; the CSS draws it in that option's look. */
const PREVIEW_HTML =
  '<span class="tp-shot" aria-hidden="true">' +
  `<img class="tp-room" src="${escapeHtml(ROOM_SHOT)}" alt="" />` +
  `<span class="tp-top"><span class="tp-chip">${SHIELD}Hunter</span><span class="tp-day">Day 2</span></span>` +
  '<span class="tp-bubble"><b>Birch</b>i remember how cold it was that morning</span>' +
  '<span class="tp-reacts"><span>Thumbs up</span><span>Thumbs down</span></span>' +
  '<span class="tp-clock"><small>Discussion</small>00:18</span>' +
  '<span class="tp-draft"><span>Draft a reply…</span><i>Send</i></span>' +
  '</span>';

const PICKER_HTML =
  '<p class="eyebrow">Before you take a seat</p>' +
  '<h2 id="theme-picker-title">Which look do you like best?</h2>' +
  '<p id="theme-picker-lede" class="theme-picker-lede">Pick the style of the panels, buttons and speech bubbles. The room itself stays the same. Click one to see it in the previews; you can switch any time in Settings.</p>' +
  '<fieldset class="theme-options"><legend class="visually-hidden">Interface style</legend>' +
  UI_THEMES.map(
    (theme) =>
      `<label class="theme-option" data-theme-option="${theme.id}">` +
      `<input type="radio" name="ui-theme" value="${theme.id}" />` +
      PREVIEW_HTML +
      `<span class="theme-option-text"><b>${escapeHtml(theme.name)}</b><small>${escapeHtml(theme.blurb)}</small></span>` +
      '</label>',
  ).join('') +
  '</fieldset>' +
  '<div class="theme-picker-actions"><button class="primary" data-theme-confirm>Use Lamplight</button></div>';

function themeInfo(id: UiTheme): UiThemeInfo {
  return UI_THEMES.find((theme) => theme.id === id) ?? (UI_THEMES[0] as UiThemeInfo);
}

export class ThemePicker {
  private readonly doc: Document;
  private readonly dialog: HTMLDialogElement;
  private selected: UiTheme = 'lamplight';
  private onDone: (() => void) | null = null;

  constructor(
    root: HTMLElement,
    private readonly prefs: PreferenceStore,
  ) {
    this.doc = root.ownerDocument;
    const dialog = this.doc.createElement('dialog');
    dialog.className = 'theme-picker';
    dialog.setAttribute('aria-labelledby', 'theme-picker-title');
    dialog.setAttribute('aria-describedby', 'theme-picker-lede');
    dialog.innerHTML = PICKER_HTML;
    root.append(dialog);
    this.dialog = dialog;

    dialog.addEventListener('change', (event) => {
      const input = event.target as HTMLInputElement;
      if (input.name !== 'ui-theme') return;
      const theme = UI_THEMES.find((t) => t.id === input.value);
      if (theme === undefined) return;
      this.select(theme.id);
      setPreview(this.doc, theme.id);
    });
    dialog.querySelector('[data-theme-confirm]')?.addEventListener('click', () => this.close());
    // Escape closes the dialog natively; the close handler below saves the selection either way.
    dialog.addEventListener('close', () => this.finish());
  }

  get isOpen(): boolean {
    return this.dialog.open;
  }

  /** Opens with the current look selected; `onDone` runs once, after the dialog closes. */
  open(onDone?: () => void): void {
    if (this.dialog.open) return;
    this.onDone = onDone ?? null;
    this.select(currentUiTheme(this.doc));
    try {
      this.dialog.showModal();
    } catch {
      this.dialog.setAttribute('open', '');
    }
    this.radio(this.selected)?.focus();
  }

  close(): void {
    if (!this.dialog.open) return;
    if (typeof this.dialog.close === 'function') this.dialog.close();
    else {
      this.dialog.removeAttribute('open');
      this.finish();
    }
  }

  private finish(): void {
    setPreview(this.doc, null);
    this.prefs.save({ uiTheme: this.selected });
    const done = this.onDone;
    this.onDone = null;
    done?.();
  }

  private radio(id: UiTheme): HTMLInputElement | null {
    return this.dialog.querySelector<HTMLInputElement>(`input[name="ui-theme"][value="${id}"]`);
  }

  private select(id: UiTheme): void {
    this.selected = id;
    for (const input of this.dialog.querySelectorAll<HTMLInputElement>('input[name="ui-theme"]')) {
      input.checked = input.value === id;
    }
    const button = this.dialog.querySelector('[data-theme-confirm]');
    if (button !== null) button.textContent = `Use ${themeInfo(id).name}`;
  }
}
