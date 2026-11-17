// Test-only HUD fixtures (04-client-hud): an App mounted in a happy-dom document with a fake
// network, in-memory storage, and timers on the shared fake clock. Snapshots come from the real
// server projections over `buildTable` fixtures, so the HUD is driven by valid wire states.
// Nothing under src/ imports this file.

import { App, type AppDeps, type GameNet } from '../../src/client/app.js';
import type { NetHandlers, NetStatus } from '../../src/client/net.js';
import { SafeStorage, type StorageLike, type Timers } from '../../src/client/platform.js';
import { TableView } from '../../src/client/scene/table2d.js';
import type { TableChallenge } from '../../src/client/scene/types.js';
import { mountShell } from '../../src/client/shell.js';
import { projectPrivateState, projectPublicState } from '../../src/server/projection.js';
import type { ClientMessage, PrivateState, PublicState, ServerMessage, TableSnapshot } from '../../src/shared/protocol.js';
import { createFakeClock, settle, type FakeClock } from './fake-clock.js';
import { buildTable, FIXTURE_CLOCK_MS, type BuildTableOptions } from './snapshots.js';

export const HUD_START_MS = 1_700_000_000_000;

/** In-memory Web Storage. `failing` makes every call throw, like a blocked store. */
export class MemoryStorage implements StorageLike {
  private readonly map = new Map<string, string>();
  constructor(private readonly failing = false) {}
  get length(): number {
    if (this.failing) throw new Error('blocked');
    return this.map.size;
  }
  key(index: number): string | null {
    if (this.failing) throw new Error('blocked');
    return [...this.map.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    if (this.failing) throw new Error('blocked');
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.failing) throw new Error('blocked');
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    if (this.failing) throw new Error('blocked');
    this.map.delete(key);
  }
  clear(): void {
    this.map.clear();
  }
}

/** Timers on a fake clock. */
export function fakeTimers(clock: FakeClock): Timers {
  return {
    now: () => clock.now(),
    setTimeout: (fn, ms) => clock.after(ms, fn),
    clearTimeout: (handle) => (handle as { cancel(): void } | null)?.cancel(),
  };
}

/** A GameNet that records what the App sends. `status` decides whether gameplay goes out. */
export class FakeNet implements GameNet {
  readonly sent: ClientMessage[] = [];
  status: NetStatus = 'open';
  connects = 0;
  closes = 0;
  leaves = 0;
  accountChanges = 0;
  constructor(readonly handlers: NetHandlers) {}
  connect(): void {
    this.connects += 1;
  }
  close(): void {
    this.closes += 1;
  }
  leave(): void {
    this.leaves += 1;
  }
  accountChanged(): void {
    this.accountChanges += 1;
  }
  getStatus(): NetStatus {
    return this.status;
  }
  send(message: ClientMessage): boolean {
    if (this.status !== 'open') return message.t === 'create' || message.t === 'join';
    this.sent.push(message);
    return true;
  }
  setStatus(status: NetStatus): void {
    this.status = status;
    this.handlers.onStatus(status);
  }
  of<T extends ClientMessage['t']>(type: T): Extract<ClientMessage, { t: T }>[] {
    return this.sent.filter((m): m is Extract<ClientMessage, { t: T }> => m.t === type);
  }
  last<T extends ClientMessage['t']>(type: T): Extract<ClientMessage, { t: T }> | undefined {
    return this.of(type).at(-1);
  }
}

export interface HudHarness {
  doc: Document;
  app: App;
  net: FakeNet;
  clock: FakeClock;
  storage: MemoryStorage;
  reloads: number;
  copied: string[];
  accessProblems: number;
  receive(message: ServerMessage): void;
  /** Projects a table for one human and sends it as a `state` frame. */
  state(table: TableSnapshot, humanId: string, serverNow?: number): { pub: PublicState; priv: PrivateState };
  $(selector: string): HTMLElement;
  maybe(selector: string): HTMLElement | null;
  /** Visible buttons whose accessible text contains `text`. */
  buttons(text: string | RegExp, within?: string): HTMLButtonElement[];
  click(target: string | HTMLElement): void;
  type(text: string, selector?: string): void;
  key(key: string, init?: KeyboardEventInit, target?: EventTarget): void;
  advance(ms: number): Promise<void>;
}

export interface HarnessOptions {
  storage?: MemoryStorage;
  doc?: Document;
  clipboardFails?: boolean;
  deps?: Partial<AppDeps>;
}

function isShown(element: Element): boolean {
  return (element as HTMLElement).closest('[hidden]') === null;
}

export function mountHud(options: HarnessOptions = {}): HudHarness {
  const doc = options.doc ?? document;
  doc.body.innerHTML = '<div id="app"></div>';
  doc.documentElement.className = '';
  mountShell(doc);
  const clock = createFakeClock(HUD_START_MS);
  const storage = options.storage ?? new MemoryStorage();
  let net: FakeNet | null = null;
  const harness = {
    doc,
    clock,
    storage,
    reloads: 0,
    copied: [] as string[],
    accessProblems: 0,
  } as unknown as HudHarness;
  const app = new App({
    doc,
    timers: fakeTimers(clock),
    storage: new SafeStorage(storage),
    osReducedMotion: false,
    createNet: (handlers) => {
      net = new FakeNet(handlers);
      return net;
    },
    reload: () => {
      harness.reloads += 1;
    },
    clipboard: (text) => {
      if (options.clipboardFails === true) return Promise.reject(new Error('denied'));
      harness.copied.push(text);
      return Promise.resolve();
    },
    onAccessProblem: () => {
      harness.accessProblems += 1;
    },
    ...options.deps,
  });
  const appRoot = doc.getElementById('app');
  if (appRoot !== null) {
    appRoot.hidden = false;
    appRoot.inert = false;
    appRoot.removeAttribute('inert');
  }
  Object.assign(harness, {
    app,
    net: net as unknown as FakeNet,
    receive: (message: ServerMessage) => app.handle(message),
    state: (table: TableSnapshot, humanId: string, serverNow = clock.now()) => {
      const pub = projectPublicState(table, serverNow);
      const priv = projectPrivateState(table, humanId);
      app.handle({ t: 'state', pub, priv });
      return { pub, priv };
    },
    $: (selector: string) => {
      const found = doc.querySelector<HTMLElement>(selector);
      if (found === null) throw new Error(`${selector} not found`);
      return found;
    },
    maybe: (selector: string) => doc.querySelector<HTMLElement>(selector),
    buttons: (text: string | RegExp, within = 'body') =>
      [...doc.querySelectorAll<HTMLButtonElement>(`${within} button`)].filter((b) => {
        const label = `${b.textContent ?? ''} ${b.getAttribute('aria-label') ?? ''}`;
        return isShown(b) && (typeof text === 'string' ? label.includes(text) : text.test(label));
      }),
    click: (target: string | HTMLElement) => {
      const element = typeof target === 'string' ? harness.$(target) : target;
      element.click();
    },
    type: (text: string, selector = '#draft') => {
      const box = harness.$(selector) as HTMLTextAreaElement;
      box.value = text;
      box.setSelectionRange(text.length, text.length);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    },
    key: (key: string, init: KeyboardEventInit = {}, target: EventTarget = doc.body) => {
      target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
    },
    advance: async (ms: number) => {
      await clock.advance(ms);
      app.frame();
      await settle();
    },
  });
  return harness;
}

/**
 * The flat table, claiming to draw the table-mode controls on the characters like the 3D scene (build/15), and
 * recording what the App pushes to it.
 */
export class TableModeView extends TableView {
  override readonly supportsTableActions: boolean = true;
  readonly reactionCalls: boolean[] = [];
  readonly challengeCalls: TableChallenge[] = [];
  override setBubbleReactions(on: boolean): void {
    this.reactionCalls.push(on);
  }
  override setTableChallenge(state: TableChallenge): void {
    this.challengeCalls.push(state);
  }
  get lastReactions(): boolean | undefined {
    return this.reactionCalls.at(-1);
  }
  get lastChallenge(): TableChallenge | undefined {
    return this.challengeCalls.at(-1);
  }
}

/** A HUD whose table view supports table mode; `view()` is the recording view. */
export function mountTableHud(options: HarnessOptions = {}): HudHarness & { view(): TableModeView } {
  let made: TableModeView | null = null;
  const harness = mountHud({
    ...options,
    deps: {
      createScene: (host, sceneOptions) => {
        made = new TableModeView(host, sceneOptions);
        return made;
      },
      ...options.deps,
    },
  });
  return Object.assign(harness, {
    view: (): TableModeView => {
      if (made === null) throw new Error('the game screen is not open yet');
      return made;
    },
  });
}

/** The welcome and a lobby message for a seated host or guest. */
export function lobbyMessage(overrides: Partial<Extract<ServerMessage, { t: 'lobby' }>> = {}): Extract<ServerMessage, { t: 'lobby' }> {
  return {
    t: 'lobby',
    roomCode: 'QMTR',
    players: [
      { id: '00000000-0000-4000-8000-000000000001', name: 'Alice', isHost: true, connected: true },
      { id: '00000000-0000-4000-8000-000000000002', name: 'Bob', isHost: false, connected: true },
      { id: '00000000-0000-4000-8000-000000000003', name: 'Cara', isHost: false, connected: true },
    ],
    config: {
      infiltratorSide: 'ai',
      humanCount: 3,
      aiCount: 1,
      turnSeconds: 30,
      discussionRounds: 1,
      accuseSeconds: 25,
      voteSeconds: 30,
      blackoutRoundSeconds: 15,
      blackoutRounds: 2,
      maxMessageChars: 240,
      enableGuardian: true,
      enableExaminer: true,
      startWithDay: true,
      statusReports: false,
      icebreaker: true,
      challenges: true,
      challengeSeconds: 30,
      aiModels: [],
    },
    youAreHost: true,
    llmMode: 'mock',
    models: [],
    phase: 'lobby',
    ...overrides,
  };
}

export const ALICE_ID = '00000000-0000-4000-8000-000000000001';

// ---------------------------------------------------------------------------
// Controlled tables for HUD tests
// ---------------------------------------------------------------------------

export { FIXTURE_CLOCK_MS };

/**
 * A 5-seat AI-in-disguise table: seat 0 AI Infiltrator, seat 1 Guardian, seat 2 Examiner,
 * seats 3 and 4 plain Hunters. Seats 1 to 4 are humans. Random phase data from `buildTable`
 * is cleared, then `patch` sets exactly what the test needs.
 */
export function aiTable(phase: TableSnapshot['phase'], patch: Partial<TableSnapshot> = {}, options: Partial<BuildTableOptions> = {}): TableSnapshot {
  const base = buildTable({
    mode: 'ai',
    humans: 4,
    ais: 1,
    phase,
    seed: 3,
    layout: ['infiltrator', 'guardian', 'examiner', 'hunter', 'hunter'],
    ...options,
  });
  return {
    ...base,
    roomCode: 'QMTR',
    turn: null,
    upcomingSpeakers: [],
    icebreaker: null,
    challenge: null,
    earlyChallengeHands: [],
    challengesUsed: [],
    lastReveal: null,
    reviewing: false,
    accusationMarks: [],
    accusationsRevealed: false,
    accusationResult: null,
    suspects: [],
    vote: { candidateSeat: null, hands: [], handsUp: false, ballots: [], result: null },
    blackoutPicks: [],
    powerTargets: [],
    examinations: [],
    statusVote: null,
    ...patch,
  };
}

/**
 * A 6-seat humans-in-disguise table: seats 0 and 1 human Infiltrators (seat 0 the Mastermind),
 * seats 2 to 5 AI Hunters.
 */
export function humansTable(phase: TableSnapshot['phase'], patch: Partial<TableSnapshot> = {}): TableSnapshot {
  const base = buildTable({
    mode: 'humans',
    humans: 2,
    ais: 4,
    phase,
    seed: 5,
    layout: ['infiltrator', 'infiltrator', 'guardian', 'examiner', 'hunter', 'hunter'],
  });
  return aiTable(phase, { ...base, roomCode: 'QMTR', mastermindSeat: 0, ...patch });
}

/** The public player id of a human seat. */
export function humanAt(table: TableSnapshot, seat: number): string {
  const id = table.seats[seat]?.humanId;
  if (id === null || id === undefined) throw new Error(`seat ${seat} is not human`);
  return id;
}

/** An open speaking turn for `seat` ending `ms` after the fixture clock. */
export function turnFor(seat: number, ms = 30_000, pendingText: string | null = null): NonNullable<TableSnapshot['turn']> {
  return { speakerSeat: seat, endsAt: FIXTURE_CLOCK_MS + ms, open: true, pendingText, sentText: pendingText };
}
