// Lobby screen (build/07 section 5). Renders every `lobby` message, keeps the host's in-progress
// edits and keyboard focus, and sends settings after a 250 ms debounce. Start flushes a pending
// edit first, so WebSocket ordering makes the visible settings the ones the game starts with.
// The client does not clamp numbers; the server validates them.

import {
  CONFIG_LIMITS,
  fitAiModels,
  suggestedAiCount,
  validateTable,
  type AiModelOption,
  type ClientMessage,
  type GameConfig,
  type InfiltratorSide,
  type ServerMessage,
} from '../shared/protocol.js';
import { byId, escapeHtml, isCheckbox, setText } from './dom.js';
import type { Timers } from './platform.js';

export const CONFIG_DEBOUNCE_MS = 250;

type LobbyMessage = Extract<ServerMessage, { t: 'lobby' }>;

const PROVIDER_SUFFIX = / \((?:OpenRouter|xAI|Anthropic)\)$/;

export function shortModelName(label: string): string {
  return label.replace(PROVIDER_SUFFIX, '');
}

export interface LobbyHandlers {
  send(message: ClientMessage): void;
  onHelp(): void;
  onMainMenu(): void;
  onCopyCode(code: string): void;
}

/** The AI model menu's Mixed entry. Not a model id: ids carry a provider prefix and a colon. */
const MIXED_VALUE = 'mixed';

export class LobbyView {
  private isHost = false;
  private config: GameConfig | null = null;
  private connected = 0;
  private models: AiModelOption[] = [];
  private picks: string[] = [];
  private configTimer: unknown = null;
  private modelRowsKey = '';
  /** The host chose Mixed in the AI model menu: it stays chosen, with the per-AI picker open, even while every pick matches. */
  private mixedChosen = false;
  private readonly form: HTMLFormElement;
  private statusIsError = false;
  private lastStatus = '';

  constructor(
    private readonly doc: Document,
    private readonly timers: Timers,
    private readonly handlers: LobbyHandlers,
  ) {
    this.form = byId<HTMLFormElement>(doc, 'config');
    this.form.addEventListener('submit', (event) => event.preventDefault());
    this.form.addEventListener('input', (event) => this.onConfigEdit(event));
    this.form.addEventListener('change', (event) => this.onConfigEdit(event));
    byId(doc, 'start').addEventListener('click', () => this.start());
    byId(doc, 'main-menu-lobby').addEventListener('click', () => handlers.onMainMenu());
    byId(doc, 'copy-lobby-code').addEventListener('click', () => handlers.onCopyCode(byId(doc, 'lobby-code').textContent ?? ''));
    byId(doc, 'lobby-help').addEventListener('click', (event) => {
      event.preventDefault();
      handlers.onHelp();
    });
  }

  private field<T extends HTMLInputElement | HTMLSelectElement>(name: string): T {
    const element = this.form.elements.namedItem(name);
    if (element === null) throw new Error(`config field ${name} not found`);
    return element as T;
  }

  host(): boolean {
    return this.isHost;
  }

  render(msg: LobbyMessage, myPlayerId: string | null): void {
    this.isHost = msg.youAreHost;
    if (!this.isHost || msg.phase !== 'lobby' ||
        (this.config !== null && byId(this.doc, 'lobby-code').textContent !== msg.roomCode)) this.cancelPending();
    this.config = msg.config;
    this.connected = msg.players.filter((p) => p.connected).length;

    const code = byId(this.doc, 'lobby-code');
    if (code.textContent !== msg.roomCode) {
      setText(byId(this.doc, 'table-invite-status'), '');
      code.textContent = msg.roomCode;
    }
    const mode = byId(this.doc, 'llm-mode');
    mode.className = `pill ${msg.llmMode}`;
    mode.textContent = msg.llmMode === 'live' ? 'Live AI agents' : 'Mock agents (no API key)';

    const list = byId(this.doc, 'lobby-players');
    list.innerHTML = msg.players
      .map((p) => {
        const classes = [p.isHost ? 'host' : '', p.connected ? '' : 'offline'].filter(Boolean).join(' ');
        const you = p.id === myPlayerId ? ' (you)' : '';
        const state = p.connected ? '' : ' <span class="visually-hidden">(offline)</span>';
        const host = p.isHost ? ' <span class="visually-hidden">(host)</span>' : '';
        return `<li${classes === '' ? '' : ` class="${classes}"`}>${escapeHtml(p.name)}${you}${host}${state}</li>`;
      })
      .join('');

    this.models = msg.models;
    if (this.configTimer === null) this.picks = [...msg.config.aiModels];
    this.writeConfigForm(msg.config);
    this.syncHumanCountChoices(
      this.configTimer !== null ? this.side() : msg.config.infiltratorSide,
      this.configTimer !== null ? Number(this.field<HTMLSelectElement>('humanCount').value) : msg.config.humanCount,
      false,
    );
    this.renderModels();
    this.renderStatus();
  }

  private writeConfigForm(config: GameConfig): void {
    const active = this.doc.activeElement;
    for (const element of [...this.form.elements]) {
      const input = element as HTMLInputElement | HTMLSelectElement;
      const name = input.name as keyof GameConfig;
      if (name === undefined || name === ('' as keyof GameConfig) || !(name in config)) continue;
      input.disabled = !this.isHost;
      if (input === active || this.configTimer !== null) continue;
      const value = config[name];
      if (isCheckbox(input)) input.checked = value === true;
      else if (typeof value !== 'object') input.value = String(value);
    }
  }

  private side(): InfiltratorSide {
    return this.field<HTMLSelectElement>('infiltratorSide').value === 'humans' ? 'humans' : 'ai';
  }

  private aiCount(): number {
    const value = Number(this.field<HTMLInputElement>('aiCount').value);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : (this.config?.aiCount ?? 1);
  }

  private syncHumanCountChoices(side: InfiltratorSide, preferred: number, updateAiCount: boolean): void {
    const bounds = CONFIG_LIMITS.humanCount.bySide[side];
    const min = Math.max(bounds.min, this.connected);
    const select = this.field<HTMLSelectElement>('humanCount');
    let chosen = preferred;
    const allowed: number[] = [];
    for (const option of [...select.options]) {
      const value = Number(option.value);
      option.disabled = value < min || value > bounds.max;
      if (!option.disabled) allowed.push(value);
    }
    if (!allowed.includes(chosen) && allowed.length > 0) {
      chosen = allowed.reduce((best, v) => (Math.abs(v - preferred) < Math.abs(best - preferred) ? v : best), allowed[0] ?? preferred);
    }
    if (select !== this.doc.activeElement || updateAiCount) select.value = String(chosen);
    const sideSelect = this.field<HTMLSelectElement>('infiltratorSide');
    const humansOption = [...sideSelect.options].find((o) => o.value === 'humans');
    if (humansOption !== undefined) humansOption.disabled = this.connected > CONFIG_LIMITS.humanCount.bySide.humans.max;
    setText(byId(this.doc, 'ai-label'), side === 'ai' ? 'AI players (in disguise)' : 'AI players (hunting)');
    this.field<HTMLInputElement>('blackoutRounds').disabled = !this.isHost || side === 'ai';
    setText(byId(this.doc, 'blackout-rounds-label'), side === 'ai' ? 'Blackout rounds (3 + Mastermind)' : 'Blackout rounds');
    if (updateAiCount) this.field<HTMLInputElement>('aiCount').value = String(suggestedAiCount(chosen, side));
  }

  private firstOfferedId(): string | null {
    return this.models[0]?.id ?? null;
  }

  shownModelPicks(): string[] {
    const offered = new Set(this.models.map((m) => m.id));
    const first = this.firstOfferedId();
    return fitAiModels(this.picks, this.aiCount(), first).map((id) => (offered.has(id) ? id : (first ?? id)));
  }

  private renderModels(): void {
    const all = byId<HTMLSelectElement>(this.doc, 'ai-model-all');
    const mix = byId<HTMLDetailsElement>(this.doc, 'ai-model-mix');
    const list = byId(this.doc, 'ai-model-list');
    if (this.models.length === 0) {
      all.innerHTML = '<option>Scripted agents (no API key)</option>';
      all.disabled = true;
      mix.hidden = true;
      list.innerHTML = '';
      this.picks = [];
      this.modelRowsKey = '';
      return;
    }
    mix.hidden = false;
    const shown = this.shownModelPicks();
    const common = shown.length > 0 && shown.every((id) => id === shown[0]) ? (shown[0] ?? '') : '';
    const options = this.models.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`).join('');
    // Mixed is a real choice once two AI could differ: it opens the per-AI picker below (playtest 2026-11-18).
    const canMix = this.models.length > 1 && shown.length > 1;
    if (!canMix) this.mixedChosen = false;
    const mixed = common === '' || this.mixedChosen;
    const allHtml = options + (canMix || common === '' ? `<option value="${MIXED_VALUE}">Mixed: pick a model for each AI</option>` : '');
    if (all.innerHTML !== allHtml) all.innerHTML = allHtml;
    all.value = mixed ? MIXED_VALUE : common;
    all.disabled = !this.isHost;

    const rowsKey = `${this.models.map((m) => m.id).join(',')}|${shown.length}|${this.isHost}`;
    const shortOptions = this.models
      .map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(shortModelName(m.label))}</option>`)
      .join('');
    if (rowsKey !== this.modelRowsKey) {
      this.modelRowsKey = rowsKey;
      list.innerHTML = shown
        .map(
          (_id, i) =>
            `<label><span>AI ${i + 1}</span><select data-ai-index="${i}" aria-label="Model for AI ${i + 1}"${this.isHost ? '' : ' disabled'}>${shortOptions}</select></label>`,
        )
        .join('');
    }
    for (const select of list.querySelectorAll<HTMLSelectElement>('select[data-ai-index]')) {
      const index = Number(select.dataset.aiIndex);
      const value = shown[index] ?? '';
      if (select.value !== value) select.value = value;
    }
    const counts = new Map<string, number>();
    for (const id of shown) counts.set(id, (counts.get(id) ?? 0) + 1);
    const label = (id: string): string => shortModelName(this.models.find((m) => m.id === id)?.label ?? id);
    const note =
      common !== ''
        ? `(every AI on ${label(common)})`
        : `(${[...counts].map(([id, n]) => `${n} × ${label(id)}`).join(', ')})`;
    setText(byId(this.doc, 'ai-model-mix-note'), note);
    if (mixed && shown.length > 0) mix.open = true;
  }

  private renderStatus(): void {
    const config = this.config;
    if (config === null) return;
    const aiCount = config.aiCount;
    const side = config.infiltratorSide;
    setText(byId(this.doc, 'human-seat-count'), `${this.connected}/${config.humanCount} seats filled`);
    const waiting = config.humanCount - this.connected;
    const problem =
      waiting > 0
        ? `Waiting for ${waiting} more human player${waiting === 1 ? '' : 's'}. Share the code to fill the seats.`
        : validateTable(this.connected, aiCount, side, config.startWithDay);
    byId<HTMLButtonElement>(this.doc, 'start').disabled = !this.isHost || problem !== null;
    const humans = side === 'ai' ? 'hunting' : 'in disguise';
    const ai = side === 'ai' ? 'in disguise' : 'hunting';
    const text =
      `${this.connected}/${config.humanCount} humans (${humans}); ${aiCount} AI (${ai}) will join. ` +
      (problem ?? 'Ready to start.') +
      (this.isHost ? '' : ' Waiting for the host.');
    this.lastStatus = text;
    this.setHint(text, false);
  }

  /** A server notice or error in the lobby (section 5.2). The next lobby status replaces it. */
  showNotice(text: string, error: boolean): void {
    this.setHint(text, error);
  }

  /** Leaving the lobby drops a shown notice or error, so it never outlives its screen. */
  clearNotice(): void {
    if (byId(this.doc, 'lobby-hint').textContent !== this.lastStatus) this.setHint(this.lastStatus, false);
  }

  /** Writes the lobby hint. Errors carry role="alert"; a normal status removes it. */
  setHint(text: string, error: boolean): void {
    const hint = byId(this.doc, 'lobby-hint');
    if (error) hint.setAttribute('role', 'alert');
    else if (this.statusIsError || hint.hasAttribute('role')) hint.removeAttribute('role');
    this.statusIsError = error;
    setText(hint, text);
  }

  private onConfigEdit(event: Event): void {
    if (!this.isHost) return;
    const target = event.target as HTMLInputElement | HTMLSelectElement;
    if (target.id === 'ai-model-all') {
      if (target.value === MIXED_VALUE) {
        // Nothing changes yet: the per-AI picker opens with the current picks.
        this.mixedChosen = true;
        this.renderModels();
        byId(this.doc, 'ai-model-list').querySelector<HTMLSelectElement>('select[data-ai-index]')?.focus();
        return;
      }
      if (target.value !== '') {
        this.mixedChosen = false;
        this.picks = this.shownModelPicks().map(() => target.value);
        this.renderModels();
      }
    } else if (target.dataset.aiIndex !== undefined) {
      const index = Number(target.dataset.aiIndex);
      const shown = this.shownModelPicks();
      const next = [...shown, ...this.picks.slice(shown.length)];
      next[index] = target.value;
      this.picks = next;
      this.renderModels();
    } else if (target.name === 'infiltratorSide') {
      // A mode change starts at the new mode's smallest table (build/18 section 6.3).
      const side = this.side();
      this.syncHumanCountChoices(side, CONFIG_LIMITS.humanCount.bySide[side].min, true);
      this.renderModels();
    } else if (target.name === 'humanCount') {
      this.syncHumanCountChoices(this.side(), Number(this.field<HTMLSelectElement>('humanCount').value), true);
      this.renderModels();
    } else if (target.name === 'aiCount') {
      this.renderModels();
    }
    this.queueConfigUpdate();
  }

  private queueConfigUpdate(): void {
    if (this.configTimer !== null) this.timers.clearTimeout(this.configTimer);
    this.configTimer = this.timers.setTimeout(() => {
      this.configTimer = null;
      this.handlers.send({ t: 'config', config: this.readConfigForm() });
    }, CONFIG_DEBOUNCE_MS);
  }

  /**
   * Sets the mode as picking it in the select does, and sends the settings at once without the
   * debounce: the table the host created from a mode card starts in that mode (build/18 section 4).
   */
  chooseMode(mode: InfiltratorSide): void {
    if (!this.isHost) return;
    this.cancelPending();
    this.field<HTMLSelectElement>('infiltratorSide').value = mode;
    this.syncHumanCountChoices(mode, CONFIG_LIMITS.humanCount.bySide[mode].min, true);
    this.renderModels();
    this.handlers.send({ t: 'config', config: this.readConfigForm() });
  }

  /** Sends a pending debounced edit now. Returns whether one was pending. */
  flushConfig(): boolean {
    if (this.configTimer === null) return false;
    this.timers.clearTimeout(this.configTimer);
    this.configTimer = null;
    this.handlers.send({ t: 'config', config: this.readConfigForm() });
    return true;
  }

  readConfigForm(): Partial<GameConfig> {
    const out: Record<string, unknown> = {};
    for (const element of [...this.form.elements]) {
      const input = element as HTMLInputElement | HTMLSelectElement;
      if (input.name === '' || input.name === undefined) continue;
      if (isCheckbox(input)) out[input.name] = input.checked;
      else if (input.name === 'infiltratorSide') out[input.name] = input.value;
      else out[input.name] = Number(input.value);
    }
    if (this.models.length > 0) out.aiModels = this.shownModelPicks();
    return out as Partial<GameConfig>;
  }

  private start(): void {
    this.flushConfig();
    this.handlers.send({ t: 'start' });
  }

  /** Drops a pending edit (a reset or leaving the lobby). */
  cancelPending(): void {
    if (this.configTimer !== null) this.timers.clearTimeout(this.configTimer);
    this.configTimer = null;
  }
}
