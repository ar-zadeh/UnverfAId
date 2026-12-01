// Client wiring (build/07 sections 3 and 6). One App per page. It routes validated server messages
// to the lobby, HUD, and table view, and turns player input into ClientMessages. The server is
// authoritative: the App renders the latest snapshot and never computes outcomes. A snapshot is never
// a replay: elimination effects fire only for live transitions, and every disconnect or reset clears
// the dedupe state so a reconnect snapshot restores without replaying sounds, falls, or badges.
// Saved games (build/16): every server message goes to the recorder first; a replay plays a saved game through
// the same view as an onlooker, and live traffic is then recorded but not shown.

import {
  roleLabel,
  type ClientGestureKind,
  type ClientMessage,
  type InfiltratorSide,
  type PrivateState,
  type PublicState,
  type Reveal,
  type ServerMessage,
} from '../shared/protocol.js';
import { SilentAudio, type GameAudio } from './audio.js';
import { ServerClock } from './clock.js';
import { Coach } from './coach.js';
import { byId, escapeHtml, isHtmlElement } from './dom.js';
import { newEliminations } from './eliminations.js';
import { GameRecorder, type RecordedMessage, type SavedGame } from './gameRecorder.js';
import type { GpuSupport } from './gpu.js';
import { Hud } from './hud.js';
import { codename, floorSeat, isSeated, seatsSelectable } from './hud-model.js';
import { LobbyView } from './lobby.js';
import { LobbyName, LobbyNameDialog } from './lobbyName.js';
import { MainMenu } from './menu.js';
import { MEMBERSHIP_KEY, type NetHandlers, type NetStatus } from './net.js';
import type { SafeStorage, Timers } from './platform.js';
import { PreferenceStore, type Preferences } from './preferences.js';
import { onlooker, ReplayEngine } from './replay.js';
import { ReplayControls, SavedGamesView } from './replayUi.js';
import type { GameStore } from './savedGames.js';
import { SHELL_ROOT_ID } from './shell.js';
import { accusationLines, litSeat } from './scene/lighting.js';
import { TableView } from './scene/table2d.js';
import type { SceneView } from './scene/types.js';
import { TourGuide } from './tours.js';
import { Tutorial, tutorialSeen } from './tutorial.js';
import { TutorialVoice } from './tutorialVoice.js';
import { ThemePicker, bindUiTheme, currentUiTheme } from './uiTheme.js';

export const INTRO_FOCUS_MS = 9_000;
export const RESULT_BADGE_MS = 9_000;
export const HANDS_BADGE_MS = 4_500;
export const REVEAL_TALK_MS = 7_000;
export { NAME_KEY } from './lobbyName.js';
export const ACCOUNT_KEY = 'aah.account';

/** Errors that end a stored seat (section 6.9). */
export const SESSION_ERROR = /not found|reconnect|session|credential|expired/i;

export const REPLACED_TEXT = 'This game is open in another tab. Continue there, or reload this tab to take your seat back.';
export const RECONNECTING_TEXT = 'Connection lost. Reconnecting…';
export const OFFLINE_TEXT = 'Connection lost. Reload the page to try again.';

/** The part of NetClient the App uses. */
export interface GameNet {
  connect(): void;
  close(): void;
  leave(): void;
  send(message: ClientMessage): boolean;
  getStatus(): NetStatus;
  accountChanged(): void;
}

export interface SceneOptions {
  onPick(seat: number): void;
  /** Table mode (build/15 section 2.2): the buttons on the characters send the same messages as the panel's. */
  onReact?(kind: ClientGestureKind): void;
  onChallenge?(raised: boolean): void;
  onGrant?(seat: number | null): void;
  timers: Timers;
  firstPerson: boolean;
  /** Live preferences, read every frame by the 3D scene. */
  preferences(): Readonly<Pick<Preferences, 'crt' | 'reducedMotion'>>;
  /** The GPU context was lost for good: the App swaps in the flat table and restores the view. */
  onFailure?(): void;
}

export interface AppDeps {
  doc: Document;
  timers: Timers;
  storage: SafeStorage;
  osReducedMotion: boolean;
  createNet(handlers: NetHandlers): GameNet;
  createScene?(host: HTMLElement, options: SceneOptions): SceneView;
  createAudio?(prefs: PreferenceStore): GameAudio;
  reload(): void;
  clipboard(text: string): Promise<void>;
  /** The socket was refused for access reasons: refresh the account gate. */
  onAccessProblem(): void;
  /** What draws WebGL on this device (gpu.ts). Without a graphics card the CRT screen stays off (D-12). Default `hardware`. */
  gpu?: GpuSupport;
  /** Where saved games are kept (IndexedDB). Null or absent: no recorder, and the menu says so (build/16 section 4). */
  savedGames?: GameStore | null;
  /** Saves a downloaded game. Defaults to a temporary download link. */
  download?(name: string, text: string): void;
}

type Screen = 'landing' | 'lobby' | 'game';

type StateMessage = Extract<ServerMessage, { t: 'state' }>;
type LobbyMessage = Extract<ServerMessage, { t: 'lobby' }>;
type NarrationMessage = Extract<ServerMessage, { t: 'narration' }>;

/**
 * The server clock, except that the guided practice table runs on its own frozen clock (build/12) and a replay
 * on the recorded server time at its position (build/16 section 8).
 */
class GameClock extends ServerClock {
  constructor(
    localNow: () => number,
    private readonly overrideNow: () => number | null,
  ) {
    super(localNow);
  }

  override now(): number {
    return this.overrideNow() ?? super.now();
  }

  /** The live estimate of the server clock, whatever the practice table or a replay shows. */
  liveNow(): number {
    return super.now();
  }
}

interface Replay {
  engine: ReplayEngine;
  controls: ReplayControls | null;
  /** The end card has been shown for the current end; a seek back clears it. */
  endShown: boolean;
}

export class App {
  readonly prefs: PreferenceStore;
  readonly clock: ServerClock;
  readonly audio: GameAudio;
  readonly menu: MainMenu;
  readonly lobby: LobbyView;
  readonly tutorial: Tutorial;
  readonly coach: Coach;
  readonly themePicker: ThemePicker;
  /** The lobby name (build/18 section 5) and the dialog that asks for it. */
  readonly lobbyName: LobbyName;
  readonly nameDialog: LobbyNameDialog;
  readonly net: GameNet;
  /** Null without IndexedDB (build/16 section 4). */
  readonly recorder: GameRecorder | null;
  readonly savedGames: SavedGamesView;
  /** False on a device without a graphics card: the CRT screen is off whatever the saved setting says. */
  readonly crtAvailable: boolean;
  private readonly doc: Document;
  private hud: Hud | null = null;
  private scene: SceneView | null = null;
  private pub: PublicState | null = null;
  private priv: PrivateState | null = null;
  private effectsState: PublicState | null = null;
  private lastRevealAt: number | null = null;
  private disclosureKey = '';
  private handsKey = '';
  private myPlayerId: string | null = null;
  private seated = false;
  private host = false;
  private outageNoticed = false;
  private screen: Screen = 'landing';
  private lobbyPhase: string = 'lobby';
  private endGameSent = false;
  // While guided practice is open, live traffic is kept here and rendered again when it closes.
  private practiceFrom: Screen = 'landing';
  private savedState: StateMessage | null = null;
  private savedLobby: LobbyMessage | null = null;
  private savedNarration: NarrationMessage | null = null;
  private replay: Replay | null = null;
  /** The mode card behind the last create; applied to the first lobby of the new table (build/18 section 4). */
  private pendingMode: InfiltratorSide | null = null;

  constructor(private readonly deps: AppDeps) {
    const doc = deps.doc;
    this.doc = doc;
    this.prefs = new PreferenceStore(deps.storage, deps.osReducedMotion);
    this.crtAvailable = (deps.gpu ?? 'hardware') === 'hardware';
    bindUiTheme(doc, this.prefs);
    this.themePicker = new ThemePicker(byId(doc, SHELL_ROOT_ID), this.prefs);
    this.lobbyName = new LobbyName(deps.storage);
    this.nameDialog = new LobbyNameDialog(doc, this.lobbyName);
    const clock = new GameClock(
      () => deps.timers.now(),
      () => (this.tutorial?.isOpen === true ? this.tutorial.now : (this.replay?.engine.now ?? null)),
    );
    this.clock = clock;
    const store = deps.savedGames ?? null;
    this.recorder = store === null ? null : new GameRecorder({ store, storage: deps.storage, timers: deps.timers, serverNow: () => clock.liveNow() });
    this.savedGames = new SavedGamesView(doc, store, { onReplay: (game) => this.startReplay(game) }, deps.download === undefined ? {} : { download: deps.download });
    this.audio = deps.createAudio?.(this.prefs) ?? new SilentAudio(() => this.prefs.get());
    this.coach = new Coach(byId(doc, 'coach'), deps.storage);
    this.tutorial = new Tutorial(byId(doc, 'tutorial'), deps.storage, {
      onStart: () => this.startPractice(),
      onState: (state) => this.applyState(state.pub, state.priv),
      onClose: () => this.endPractice(),
      onGesture: (kind) =>
        this.scene?.showReaction(2, kind === 'thumbs_up' ? '👍' : '👎', kind === 'thumbs_up' ? 'thumbs-up' : 'thumbs-down', this.tutorial.now),
      onNarration: (text) => this.hud?.setNarration(text, 'lights_on'),
      liveTable: () => this.pub !== null && this.pub.phase !== 'lobby' && this.pub.phase !== 'game_over',
      rectOf: (seat) => this.scene?.screenRectOf(seat) ?? null,
      deal: () => this.hud?.dealPracticeCard(),
      onRewind: () => this.rewindPractice(),
      // The speaker card names the look's colours, so it follows the look on screen (build/12 section 20).
      theme: () => currentUiTheme(doc),
      // Only practice started from the main menu ends with a way into a real game.
      launch: {
        available: () => this.practiceFrom === 'landing',
        open: (kind) => this.menu.openEntry(kind),
      },
      voice: new TutorialVoice((speaking) => this.audio.duck(speaking), {
        storage: deps.storage,
        prefs: this.prefs,
        createAudio: () => doc.createElement('audio'),
      }),
    });
    this.menu = new MainMenu(doc, this.prefs, this.audio, {
      onCreate: (mode) => this.createTable(mode),
      onJoin: () => this.joinCode(),
      onHelp: () => this.tutorial.open(),
      onSettingsClosed: () => this.resetEndGame(),
      onCompareThemes: () => this.themePicker.open(),
      onSavedGames: () => void this.savedGames.refresh(),
    }, { crtAvailable: this.crtAvailable, savedGames: store !== null, storage: deps.storage, lobbyName: this.lobbyName });
    this.lobby = new LobbyView(doc, deps.timers, {
      send: (message) => this.send(message),
      onHelp: () => this.tutorial.open(),
      onMainMenu: () => this.returnToMainMenu(),
      onCopyCode: (code) => void this.copyTableCode(code, false),
    });
    this.net = deps.createNet({
      onMessage: (message) => this.handle(message),
      onStatus: (status) => this.statusChanged(status),
    });

    byId(doc, 'end-game').addEventListener('click', () => {
      byId(doc, 'end-game').hidden = true;
      byId(doc, 'end-game-confirmation').hidden = false;
      byId(doc, 'cancel-end-game').focus();
    });
    byId(doc, 'cancel-end-game').addEventListener('click', () => {
      this.resetEndGame();
      byId(doc, 'end-game').focus();
    });
    byId(doc, 'confirm-end-game').addEventListener('click', () => this.confirmEndGame());
    byId(doc, 'settings-main-menu').addEventListener('click', () => this.returnToMainMenu());
    // Test stubs may have no window, or one without listeners.
    const view = doc.defaultView;
    if (typeof view?.addEventListener === 'function') view.addEventListener('pagehide', () => this.recorder?.flush());
    this.show('landing');
  }

  // ---------------------------------------------------------------------------
  // Accounts and connection (3.1, 3.3)
  // ---------------------------------------------------------------------------

  /** The account gate approved this user. A different account must not reuse another's seat. */
  approved(userId: string): void {
    if (this.deps.storage.get(ACCOUNT_KEY) !== userId) {
      this.deps.storage.set(ACCOUNT_KEY, userId);
      this.net.accountChanged();
    }
    this.net.connect();
    // A first visit is asked for a lobby name, picks a look, then is offered the guided practice
    // (D-04, D-11, build/18 section 5.2). A player with a room to return to is never interrupted.
    const noRoom = (): boolean => this.deps.storage.get(MEMBERSHIP_KEY) === null;
    if (!noRoom() || this.themePicker.isOpen || this.nameDialog.isOpen) return;
    const lookThenPractice = (): void => {
      if (this.prefs.get().uiTheme === null) {
        this.themePicker.open(() => {
          if (noRoom() && !tutorialSeen(this.deps.storage)) this.tutorial.open();
        });
      } else if (!tutorialSeen(this.deps.storage)) {
        this.tutorial.open();
      }
    };
    if (this.lobbyName.get() === null) {
      this.nameDialog.open(() => {
        if (noRoom()) lookThenPractice();
      });
    } else {
      lookThenPractice();
    }
  }

  locked(): void {
    this.net.close();
    this.tutorial.close(false);
    this.resetGameView();
    this.show('landing');
  }

  private send(message: ClientMessage): boolean {
    return this.net.send(message);
  }

  /** A game action: to the practice table while it is open, otherwise to the server. Nothing during a replay. */
  private act(message: ClientMessage): boolean {
    if (this.replay !== null) return false;
    if (this.tutorial.isOpen) {
      this.tutorial.act(message);
      return true;
    }
    return this.send(message);
  }

  private statusChanged(status: NetStatus): void {
    if (this.replay !== null) {
      // The replay is not the live table: only the account gate hears about the connection.
      if (status === 'auth-required' || status === 'not-approved') this.deps.onAccessProblem();
      return;
    }
    if (status === 'open' || status === 'connecting' || status === 'idle') {
      if (status === 'open') this.outageNoticed = false;
      return;
    }
    if (status === 'refreshing') {
      // A planned connection refresh (build/09): the socket is reopened at once and the seat reclaimed.
      // The view, running effects, sounds and the message box stay as they are, with no notice. The seat
      // counts again only after the next welcome, so a failed reclaim still returns to the menu. If the
      // refresh takes too long the client reports `retrying`, and the normal outage handling below runs.
      this.seated = false;
      return;
    }
    // Any loss: the next snapshot is fresh and never replays elimination effects.
    const wasInRoom = this.seated || this.screen !== 'landing';
    this.seated = false;
    this.lobby.cancelPending();
    if (!this.tutorial.isOpen) this.hud?.setConnected(false);
    this.resetEndGame();
    this.effectsState = null;
    this.disclosureKey = '';
    this.handsKey = '';
    this.lastRevealAt = null;
    this.audio.stopFallSounds();
    this.scene?.cancelEffects();
    if (status === 'auth-required' || status === 'not-approved') {
      this.deps.onAccessProblem();
      return;
    }
    if (status === 'replaced') {
      this.tutorial.close(false);
      this.resetGameView();
      this.show('landing');
      this.menu.showError(REPLACED_TEXT);
      return;
    }
    if (status === 'retrying' && wasInRoom && !this.outageNoticed && !this.tutorial.isOpen) {
      this.outageNoticed = true;
      this.notify(RECONNECTING_TEXT, 'warn');
    } else if (status === 'offline' && wasInRoom) {
      this.notify(OFFLINE_TEXT, 'error');
    }
  }

  private notify(text: string, level: 'info' | 'warn' | 'error'): void {
    if (this.screen === 'game' && this.hud !== null) this.hud.toast(text, level);
    else if (this.screen === 'lobby') this.lobby.showNotice(text, level === 'error');
    else if (level !== 'info') this.menu.showError(text);
  }

  /** The saved lobby name, or "Player". */
  private playerName(): string {
    return this.lobbyName.forTable();
  }

  /** Runs `then` at once with a saved name; otherwise asks for one first and runs it when the question closes. */
  private withLobbyName(then: () => void): void {
    if (this.lobbyName.get() !== null) then();
    else this.nameDialog.open(then);
  }

  /** A mode card was clicked (build/18 section 4): create the table, then set its mode on the first lobby. */
  private createTable(mode: InfiltratorSide): void {
    this.withLobbyName(() => {
      this.pendingMode = mode;
      this.send({ t: 'create', name: this.playerName() });
    });
  }

  private joinCode(): void {
    const roomCode = byId<HTMLInputElement>(this.doc, 'code').value.trim().toUpperCase();
    if (roomCode.length !== 4) {
      this.menu.showError('Table codes are 4 letters.');
      return;
    }
    this.withLobbyName(() => {
      this.pendingMode = null;
      this.send({ t: 'join', roomCode, name: this.playerName() });
    });
  }

  /** Releases the seat, forgets it, and reloads into the main menu. A replay only reloads: a live seat stays saved. */
  returnToMainMenu(): void {
    if (this.replay !== null) {
      this.endReplay();
      this.deps.reload();
      return;
    }
    this.net.leave();
    this.tutorial.close(false);
    this.deps.reload();
  }

  async copyTableCode(code: string, inGame: boolean): Promise<void> {
    let ok = true;
    try {
      await this.deps.clipboard(code);
    } catch {
      ok = false;
    }
    const text = ok
      ? `Table code ${code} copied. Share it with your friends.`
      : `Copy is unavailable. Share the table code ${code} with your friends.`;
    if (inGame) this.hud?.toast(text, ok ? 'info' : 'warn');
    else byId(this.doc, 'table-invite-status').textContent = text;
  }

  // ---------------------------------------------------------------------------
  // Screens (3.2)
  // ---------------------------------------------------------------------------

  currentScreen(): Screen {
    return this.screen;
  }

  private show(screen: Screen): void {
    this.screen = screen;
    for (const id of ['landing', 'lobby', 'game'] as const) byId(this.doc, id).hidden = id !== screen;
    this.menu.setActive(screen === 'landing');
    if (screen !== 'lobby') this.lobby.clearNotice();
    if (screen === 'game') this.ensureGame();
  }

  private ensureGame(): void {
    if (this.hud !== null) return;
    const doc = this.doc;
    const sceneOptions: SceneOptions = {
      onPick: (seat) => this.onPick(seat),
      onReact: (kind) => this.act({ t: 'gesture', kind }),
      onChallenge: (raised) => this.act({ t: 'challenge', raised }),
      onGrant: (seat) => this.act({ t: 'grant', seat }),
      timers: this.deps.timers,
      firstPerson: this.prefs.get().firstPerson,
      preferences: () => {
        const prefs = this.prefs.get();
        return { crt: prefs.crt && this.crtAvailable, reducedMotion: prefs.reducedMotion };
      },
      onFailure: () => this.recoverScene(),
    };
    const sceneHost = byId(doc, 'scene');
    this.scene = this.deps.createScene?.(sceneHost, sceneOptions) ?? new TableView(sceneHost, sceneOptions);
    const guide = new TourGuide(
      doc,
      this.coach,
      () => (this.pub !== null && this.priv !== null ? { pub: this.pub, priv: this.priv } : null),
      (seat) => this.scene?.screenRectOf(seat) ?? null,
      () => this.hud?.tableMode === true,
    );
    this.hud = new Hud(
      doc,
      this.clock,
      this.deps.timers,
      {
        onSend: (text) => this.act({ t: 'say', text }),
        onDraft: (text) => this.act({ t: 'say', text, auto: true }),
        autoSend: this.prefs.get().autoSend,
        onAutoSend: (on) => {
          if (!this.tutorial.isOpen) this.prefs.save({ autoSend: on });
        },
        atTable: this.prefs.get().atTable,
        tableActions: () => this.scene?.supportsTableActions === true,
        onVote: (seat) => this.act({ t: 'vote', targetSeat: seat }),
        onBlackout: (seat) => this.act({ t: 'blackout', targetSeat: seat }),
        onSelectSeat: (seat) => this.onPick(seat),
        onAimChange: () => this.renderRings(),
        onGesture: (kind) => this.act({ t: 'gesture', kind }),
        onStatusVote: (raised) => this.act({ t: 'status_vote', raised }),
        onChallenge: (raised) => this.act({ t: 'challenge', raised }),
        onGrant: (seat) => this.act({ t: 'grant', seat }),
        onAgain: () => this.act({ t: 'again' }),
        onWatchAgain: () => this.replay?.engine.restart(),
        onMainMenu: () => this.returnToMainMenu(),
        onAutoCamera: (on) => this.scene?.setAutoCamera(on),
        firstPerson: this.scene.firstPerson,
        onFirstPerson: (on, persist) => {
          this.scene?.setFirstPerson(on);
          if (persist) this.prefs.save({ firstPerson: on });
        },
        onFindMe: () => {
          if (this.scene?.focusSelf(6_000) !== true) this.hud?.toast('You are not seated at this table.', 'warn');
          this.tutorial.findSelf();
        },
        onHelp: () => {
          if (this.replay === null) this.tutorial.open();
        },
        onSettings: () => this.menu.openSettings(),
        onCopyCode: () => {
          if (this.pub !== null) void this.copyTableCode(this.pub.roomCode, true);
        },
        isCovered: () => this.isCovered(),
        practicePaused: () => this.tutorial.isOpen && this.tutorial.paused,
        practiceHoldsIcebreaker: () => this.tutorial.step === 'icebreaker',
      },
      guide,
    );
    this.prefs.onChange(() => {
      this.hud?.setAtTable(this.prefs.get().atTable);
      this.renderTableActions();
    });
  }

  /** Table mode (build/15): the thumbs and challenge controls on the characters follow the HUD. */
  private renderTableActions(): void {
    const hud = this.hud;
    const scene = this.scene;
    if (hud === null || scene === null) return;
    scene.setBubbleReactions(hud.reactAtTable);
    scene.setTableChallenge(hud.tableChallenge);
  }

  /**
   * The GPU context was lost for good. The flat table takes the 3D view's place and the current snapshot
   * is restored on it without replaying any effect, so the game stays playable.
   */
  private recoverScene(): void {
    const old = this.scene;
    if (old === null) return;
    old.dispose();
    const host = byId(this.doc, 'scene');
    host.replaceChildren();
    this.scene = new TableView(host, {
      onPick: (seat) => this.onPick(seat),
      timers: this.deps.timers,
      firstPerson: this.prefs.get().firstPerson,
    });
    this.hud?.toast('The 3D view stopped. Showing the flat table instead.', 'warn');
    this.restoreScene();
    // The flat table keeps the thumbs and challenge controls in the panel.
    this.hud?.setAtTable(this.prefs.get().atTable);
    this.renderTableActions();
  }

  /** Re-applies the latest snapshot to a fresh view. Never replays an elimination. */
  private restoreScene(): void {
    const scene = this.scene;
    const pub = this.pub;
    const priv = this.priv;
    if (scene === null || pub === null || priv === null || pub.phase === 'lobby') return;
    const side = pub.config.infiltratorSide;
    scene.setPlayers(pub.players, priv.yourSeat, [], side);
    scene.setPhase(pub.phase, side, litSeat(pub.phase, pub.currentSpeakerSeat, pub.suspects));
    scene.setSelectable(this.selectable(pub, priv));
    scene.setFirstPerson(this.prefs.get().firstPerson);
    const speaking = pub.phase === 'day_discussion' || pub.phase === 'day_trial';
    scene.setTyping(speaking ? pub.currentSpeakerSeat : null);
    if (pub.lastReveal !== null) this.showReveal(pub.lastReveal);
    this.handsKey = '';
    this.disclosureKey = '';
    this.renderRings();
    this.renderHands();
    this.renderDisclosures();
    this.renderFinalResults();
  }

  /** The page is going away: release the scene, the audio graph, and every listener they hold. */
  dispose(): void {
    this.scene?.dispose();
    this.scene = null;
    this.audio.dispose();
  }

  /** Test and browser-check seam: the live table view. */
  sceneView(): SceneView | null {
    return this.scene;
  }

  private isCovered(): boolean {
    return (
      this.screen !== 'game' ||
      this.menu.isAnyDialogOpen() ||
      this.themePicker.isOpen ||
      this.nameDialog.isOpen ||
      byId(this.doc, 'tutorial').querySelector('dialog[open]') !== null ||
      this.hud?.isIdentityVisible() === true ||
      !byId(this.doc, 'gameover').hidden
    );
  }

  /** Every animation frame: countdowns and the guide layout. */
  frame(): void {
    const replay = this.replay;
    if (replay !== null) {
      replay.engine.tick(this.deps.timers.now());
      replay.controls?.render();
      if (replay.engine.ended !== replay.endShown) {
        replay.endShown = replay.engine.ended;
        if (replay.engine.ended) this.showReplayEnd();
      }
    }
    this.hud?.tick();
    this.coach.tick();
  }

  // ---------------------------------------------------------------------------
  // Messages (6.1)
  // ---------------------------------------------------------------------------

  /** Every live server message: recorded first, then shown, unless a replay has the game screen. */
  handle(message: ServerMessage): void {
    this.recorder?.record(message);
    if (this.replay !== null) return;
    this.route(message);
  }

  private route(message: ServerMessage): void {
    if (this.tutorial.isOpen && this.holdForPractice(message)) return;
    switch (message.t) {
      case 'welcome':
        this.myPlayerId = message.playerId;
        this.seated = true;
        this.menu.hideError();
        return;
      case 'lobby': {
        // The server always sends the phase; a lobby packet without it is refused here.
        if (message.phase === undefined) return;
        this.host = message.youAreHost;
        this.lobbyPhase = message.phase;
        this.lobby.render(message, this.myPlayerId);
        // The server creates every table in the default mode; the host's card picks the real one.
        const mode = this.pendingMode;
        this.pendingMode = null;
        if (mode !== null && message.youAreHost && message.config.infiltratorSide !== mode) this.lobby.chooseMode(mode);
        if (message.phase === 'lobby') {
          this.endGameSent = false;
          if (this.pub !== null && this.pub.phase !== 'lobby') this.resetGameView();
          this.show('lobby');
        }
        this.renderEndGameControls();
        this.renderFinalResults();
        return;
      }
      case 'state':
        this.applyState(message.pub, message.priv);
        return;
      case 'reveal':
        this.showReveal(message.reveal);
        return;
      case 'gesture': {
        const gesture = message.gesture;
        if (gesture.kind === 'thumbs_up') this.scene?.showReaction(gesture.fromSeat, '👍', 'thumbs-up', gesture.at);
        else if (gesture.kind === 'thumbs_down') this.scene?.showReaction(gesture.fromSeat, '👎', 'thumbs-down', gesture.at);
        return;
      }
      case 'blackout_signal':
        this.hud?.announceSignal(message.signal);
        return;
      case 'accusations':
        if (this.pub !== null && this.priv !== null) {
          this.pub = { ...this.pub, accusationResult: message.result };
          this.renderDisclosures();
          this.hud?.setState(this.pub, this.priv);
          this.renderTableActions();
        }
        return;
      case 'votes':
        if (this.pub !== null && this.priv !== null) {
          this.pub = { ...this.pub, voteResult: message.result };
          this.renderDisclosures();
          this.hud?.setState(this.pub, this.priv);
          this.renderTableActions();
        }
        return;
      case 'narration':
        this.hud?.setNarration(message.text, message.kind);
        this.scene?.runReels(message.text.length * 60);
        return;
      case 'notice':
        if (this.screen === 'lobby' && this.lobbyPhase === 'lobby') this.lobby.showNotice(message.text, message.level === 'error');
        else if (this.screen === 'game' || (this.screen === 'lobby' && this.lobbyPhase !== 'lobby')) {
          // A game is running (its first snapshot may still be on the way): the notice is a toast.
          this.ensureGame();
          this.hud?.toast(message.text, message.level);
        } else if (message.level !== 'info') this.menu.showError(message.text);
        return;
      case 'game_over':
        if (this.pub !== null) {
          this.pub = { ...this.pub, winner: message.winner, finalPlayers: message.players };
          this.renderFinalResults();
        }
        return;
      case 'error':
        this.onError(message.message);
        return;
      case 'pong':
        this.clock.sync(message.now);
        return;
    }
  }

  /**
   * Live traffic while guided practice owns the game screen (build/12 section 9.1). Returns true when
   * the message was kept for later instead of rendered. Welcome and pong pass through; an error ends
   * practice first.
   */
  private holdForPractice(message: ServerMessage): boolean {
    const saved = this.savedState;
    switch (message.t) {
      case 'welcome':
      case 'pong':
        return false;
      case 'error':
        this.tutorial.close(false);
        return false;
      case 'state':
        if (message.pub.phase === 'lobby') {
          this.savedState = null;
          this.practiceFrom = 'lobby';
        } else {
          this.savedState = message;
        }
        return true;
      case 'lobby':
        this.savedLobby = message;
        if (message.phase === 'lobby') {
          this.savedState = null;
          this.practiceFrom = 'lobby';
        }
        return true;
      case 'narration':
        this.savedNarration = message;
        return true;
      case 'reveal':
        if (saved !== null) this.savedState = { ...saved, pub: { ...saved.pub, lastReveal: message.reveal } };
        return true;
      case 'accusations':
        if (saved !== null) this.savedState = { ...saved, pub: { ...saved.pub, accusationResult: message.result } };
        return true;
      case 'votes':
        if (saved !== null) this.savedState = { ...saved, pub: { ...saved.pub, voteResult: message.result } };
        return true;
      case 'game_over':
        if (saved !== null) {
          this.savedState = { ...saved, pub: { ...saved.pub, phase: 'game_over', winner: message.winner, finalPlayers: message.players } };
        }
        return true;
      default:
        return true;
    }
  }

  /** Guided practice takes over the game screen; the live table, if any, keeps running unseen. */
  private startPractice(): void {
    this.practiceFrom = this.screen;
    this.savedState = this.pub !== null && this.priv !== null ? { t: 'state', pub: this.pub, priv: this.priv } : null;
    this.savedLobby = null;
    this.savedNarration = null;
    this.resetGameView();
    const game = byId(this.doc, 'game');
    game.classList.add('practice-mode');
    this.show('game');
    // The HUD collapses the role card to the chip itself, as after a real deal.
    this.hud?.setPracticeMode(true);
  }

  /**
   * Guided practice went back a step (playtest 2026-11-18). The table is redrawn from the earlier snapshot, so a
   * player out after a later vote stands again and old bubbles, rings and lines go.
   */
  private rewindPractice(): void {
    this.audio.stopFallSounds();
    this.effectsState = null;
    this.lastRevealAt = null;
    this.disclosureKey = '';
    this.handsKey = '';
    this.scene?.clear();
    this.hud?.rewindPractice();
  }
  /** Practice closed: put back the lobby or the live table, or the screen the player came from. */
  private endPractice(): void {
    const saved = this.savedState;
    const lobby = this.savedLobby;
    const narration = this.savedNarration;
    this.savedState = null;
    this.savedLobby = null;
    this.savedNarration = null;
    this.resetGameView();
    byId(this.doc, 'game').classList.remove('practice-mode');
    this.hud?.setPracticeMode(false);
    // Already recorded when it arrived.
    if (lobby !== null) this.route(lobby);
    if (saved !== null && saved.pub.phase !== 'lobby') {
      this.applyState(saved.pub, saved.priv);
      if (narration !== null) this.hud?.setNarration(narration.text, narration.kind);
    } else if (lobby === null || lobby.phase !== 'lobby') {
      this.show(this.practiceFrom === 'game' ? 'landing' : this.practiceFrom);
    }
  }

  private onError(text: string): void {
    this.resetEndGame();
    if (!this.seated && SESSION_ERROR.test(text)) {
      // A failed reclaim or a missing room: the seat is gone. A refused move while seated keeps it.
      this.resetGameView();
      this.show('landing');
    }
    if (this.screen === 'lobby') this.lobby.showNotice(text, true);
    else if (this.screen === 'game' && this.hud !== null) this.hud.toast(text, 'error');
    else this.menu.showError(text);
  }

  // ---------------------------------------------------------------------------
  // Snapshots (6.2 to 6.8)
  // ---------------------------------------------------------------------------

  private applyState(pub: PublicState, priv: PrivateState): void {
    const previousPhase = this.pub?.phase ?? null;
    const eliminations = newEliminations(this.effectsState, pub);
    this.effectsState = pub;
    this.pub = pub;
    this.priv = priv;
    this.renderEndGameControls();
    const practice = this.tutorial.isOpen;
    const replaying = this.replay !== null;
    // A replay never syncs the clock: its countdowns read the replay's own clock.
    if (!practice && !replaying) this.clock.sync(pub.serverNow);
    if (pub.phase === 'lobby') return;
    this.show('game');
    const scene = this.scene;
    const hud = this.hud;
    if (scene === null || hud === null) return;
    hud.setConnected(practice || replaying || this.net.getStatus() === 'open');
    const side = pub.config.infiltratorSide;
    scene.setPlayers(pub.players, priv.yourSeat, eliminations, side);
    for (const elimination of eliminations) {
      if (elimination.cause === 'blackout') {
        if (side === 'humans') this.audio.gunshot();
        else this.audio.electrocution();
      } else {
        this.audio.hatch(scene.voiceForSeat(elimination.seat));
      }
    }
    scene.setPhase(pub.phase, side, litSeat(pub.phase, pub.currentSpeakerSeat, pub.suspects));
    hud.setState(pub, priv);
    this.renderTableActions();
    scene.setSelectable(this.selectable(pub, priv));
    if (pub.phase !== previousPhase) {
      if (pub.phase === 'intro' && isSeated(priv)) scene.focusSelf(INTRO_FOCUS_MS);
      if (['blackout', 'lights_on', 'day_status_vote', 'day_accuse', 'day_trial', 'day_vote', 'intro'].includes(pub.phase)) {
        scene.clearBubbles();
        scene.clearReactions();
        scene.setSpeaker(null);
      }
      if (pub.phase === 'day_discussion') scene.clearRings();
      if (pub.phase !== 'game_over') hud.hideGameOver();
    }
    const speaking = pub.phase === 'day_discussion' || pub.phase === 'day_trial';
    scene.setTyping(speaking ? pub.currentSpeakerSeat : null);
    if (pub.lastReveal !== null && pub.lastReveal.at !== this.lastRevealAt) this.showReveal(pub.lastReveal);
    this.renderRings();
    this.renderHands();
    this.renderDisclosures();
    this.renderFinalResults();
  }

  private showReveal(reveal: Reveal): void {
    const scene = this.scene;
    const pub = this.pub;
    if (scene === null || pub === null) return;
    this.lastRevealAt = reveal.at;
    let html: string;
    let kind: 'say' | 'pass' | 'blocked';
    if (reveal.blocked) {
      html = 'Struck by the Narrator';
      kind = 'blocked';
    } else if (reveal.passed || reveal.text === null || reveal.text === '') {
      html = 'says nothing';
      kind = 'pass';
    } else {
      html = escapeHtml(reveal.text);
      kind = 'say';
    }
    if (reveal.challengeTo !== undefined) {
      html = `<span class="bubble-tag">Challenge to ${escapeHtml(codename(pub, reveal.challengeTo))}</span>${html}`;
    }
    scene.clearReactions(pub.turnEndsAt ?? reveal.at);
    scene.showBubble(reveal.seat, html, kind);
    scene.setSpeaker(reveal.seat, kind === 'say' ? REVEAL_TALK_MS : 0);
  }

  /** Seats that respond to a click. A practice table that is running a scripted turn takes none. */
  private selectable(pub: PublicState, priv: PrivateState): number[] | null {
    if (this.tutorial.isOpen && !priv.canAct) return null;
    return seatsSelectable(pub, priv);
  }

  private onPick(seat: number): void {
    const pub = this.pub;
    const priv = this.priv;
    if (pub === null || priv === null) return;
    const allowed = this.selectable(pub, priv);
    if (allowed === null || !allowed.includes(seat)) return;
    if (pub.phase === 'blackout') {
      if (priv.role === 'infiltrator' || priv.role === 'guardian') this.hud?.aimAt(seat);
      else if (priv.role === 'examiner') this.act({ t: 'blackout', targetSeat: priv.blackoutTarget === seat ? null : seat });
    } else if (pub.phase === 'day_accuse') {
      this.act({ t: 'accuse', targetSeat: seat, accused: !priv.yourAccusations.includes(seat) });
    }
  }

  private renderRings(): void {
    const scene = this.scene;
    const pub = this.pub;
    const priv = this.priv;
    if (scene === null || pub === null || priv === null) return;
    scene.clearRings();
    const seated = isSeated(priv);
    if (seated) {
      if (pub.phase === 'blackout') {
        for (const partner of priv.blackoutPartners) scene.setRing(partner, 'ally');
        if (priv.blackoutTarget !== null) {
          scene.setRing(priv.blackoutTarget, priv.role === 'guardian' ? 'protect' : priv.role === 'examiner' ? 'examine' : 'vote');
        }
      }
      if (pub.phase === 'day_accuse') for (const seat of priv.yourAccusations) scene.setRing(seat, 'accuse');
      if (pub.phase === 'day_trial' || pub.phase === 'day_vote' || pub.phase === 'day_result') {
        for (const seat of pub.suspects) scene.setRing(seat, 'suspect');
      }
      if (pub.phase === 'day_vote' && priv.yourVote !== null) scene.setRing(priv.yourVote, 'vote');
      const aimed = this.hud?.aimedSeat ?? null;
      if (aimed !== null) scene.setRing(aimed, 'accuse');
    }
    const floor = floorSeat(pub);
    if (floor !== null) scene.setRing(floor, 'speaker');
  }

  private renderHands(): void {
    const scene = this.scene;
    const pub = this.pub;
    if (scene === null || pub === null) return;
    const challenge = pub.challenge;
    const key = JSON.stringify([
      pub.dayNumber,
      pub.phase,
      pub.voteCandidateSeat,
      pub.handsUp,
      challenge?.stage === 'grant' ? challenge.hands : null,
      pub.statusVote?.hands ?? null,
      pub.hands.length,
    ]);
    if (key === this.handsKey) return;
    this.handsKey = key;
    if (pub.phase === 'day_status_vote') {
      scene.setVoteLights(null, []);
      scene.setHands(pub.statusVote?.hands ?? []);
      return;
    }
    if (pub.phase === 'day_discussion' && challenge?.stage === 'grant') {
      scene.setVoteLights(null, []);
      scene.setHands(challenge.hands);
      return;
    }
    const latest = pub.hands.at(-1);
    scene.setHands(pub.handsUp && latest !== undefined ? latest.voters : []);
    // Final vote lights (build/08 section 14): red on the accused being asked about, a plain light on
    // each of their voters once the hands are up; out for the next candidate and at the verdict.
    const candidate = pub.phase === 'day_vote' ? pub.voteCandidateSeat : null;
    const shown = pub.handsUp ? latest : undefined;
    scene.setVoteLights(candidate, shown !== undefined && shown.seat === candidate ? shown.voters : []);
    if (pub.phase === 'day_vote' && pub.voteCandidateSeat !== null) {
      scene.setSpeaker(pub.voteCandidateSeat, 0);
      if (pub.handsUp && latest !== undefined && latest.seat === pub.voteCandidateSeat) {
        const n = latest.voters.length;
        scene.showBadge(pub.voteCandidateSeat, `${n} ${n === 1 ? 'hand' : 'hands'}`, HANDS_BADGE_MS);
      }
    }
  }

  private renderDisclosures(): void {
    const scene = this.scene;
    const pub = this.pub;
    if (scene === null || pub === null) return;
    scene.setAccusationLines(accusationLines(pub.phase, pub.accusationsRevealed, pub.accusationResult));
    const result = pub.voteResult ?? pub.accusationResult;
    const showable = pub.voteResult !== null || (pub.phase === 'day_accuse' && pub.accusationsRevealed);
    const key = JSON.stringify([pub.dayNumber, result]);
    if (result === null || !showable || key === this.disclosureKey) return;
    this.disclosureKey = key;
    scene.clearBubbles();
    scene.clearReactions();
    if (pub.voteResult !== null) {
      const counts = new Map<number, number>();
      for (const vote of pub.voteResult.votes) {
        if (vote.targetSeat !== null) counts.set(vote.targetSeat, (counts.get(vote.targetSeat) ?? 0) + 1);
      }
      for (const [seat, n] of counts) scene.showBadge(seat, `${n} ${n === 1 ? 'vote' : 'votes'}`, RESULT_BADGE_MS);
      if (pub.voteResult.eliminatedSeat !== null) scene.setSpeaker(pub.voteResult.eliminatedSeat, 0);
    } else if (pub.accusationResult !== null) {
      for (const tally of pub.accusationResult.tallies) {
        if (tally.accusers.length === 0) continue;
        const text = `${tally.accusers.length}/${tally.eligible}`;
        if (tally.onTrial) scene.showBadge(tally.seat, `ON TRIAL · ${text}`, RESULT_BADGE_MS, 'thumbs-down');
        else scene.showBadge(tally.seat, text, RESULT_BADGE_MS);
      }
    }
  }

  private renderFinalResults(): void {
    const pub = this.pub;
    if (pub === null || this.hud === null) return;
    if (pub.phase !== 'game_over' || pub.winner === null) return;
    this.hud.showGameOver(pub.winner, pub.finalPlayers ?? [], this.host);
    const tags = new Map<number, string>();
    for (const player of pub.players) {
      if (player.revealedRole !== null) tags.set(player.seat, roleLabel(player.revealedRole, pub.config.infiltratorSide));
    }
    this.scene?.setRoleTags(tags);
  }

  // ---------------------------------------------------------------------------
  // End game (6.11) and reset (6.9)
  // ---------------------------------------------------------------------------

  private canEndGame(): boolean {
    return !this.tutorial.isOpen && this.replay === null && this.host && this.pub !== null && this.pub.phase !== 'lobby' && this.pub.phase !== 'game_over';
  }

  private renderEndGameControls(): void {
    const controls = byId(this.doc, 'end-game-controls');
    if (!this.canEndGame()) {
      controls.hidden = true;
      this.resetEndGame();
      return;
    }
    controls.hidden = false;
  }

  private resetEndGame(): void {
    byId(this.doc, 'end-game').hidden = false;
    byId(this.doc, 'end-game-confirmation').hidden = true;
    byId<HTMLButtonElement>(this.doc, 'confirm-end-game').disabled = false;
    this.endGameSent = false;
  }

  private confirmEndGame(): void {
    if (this.endGameSent) return;
    // During a planned refresh the request is held and sent once the seat is reclaimed (net.ts).
    const status = this.net.getStatus();
    if ((status !== 'open' && status !== 'refreshing') || !this.send({ t: 'end_game' })) {
      this.resetEndGame();
      this.hud?.toast('Wait for the connection to return before ending the game.', 'warn');
      return;
    }
    this.endGameSent = true;
    byId<HTMLButtonElement>(this.doc, 'confirm-end-game').disabled = true;
  }

  resetGameView(): void {
    this.audio.stopFallSounds();
    this.pub = null;
    this.priv = null;
    this.effectsState = null;
    this.lastRevealAt = null;
    this.disclosureKey = '';
    this.handsKey = '';
    this.hud?.clear();
    this.scene?.clear();
    this.coach.stop();
    byId(this.doc, 'end-game-controls').hidden = true;
    this.resetEndGame();
    this.menu.closeSettings();
    this.menu.closeEntry();
    this.lobby.cancelPending();
  }

  // ---------------------------------------------------------------------------
  // Replays (build/16 sections 7 and 8)
  // ---------------------------------------------------------------------------

  /** Plays a saved game through the normal game view, as an onlooker, from its first moment. */
  startReplay(game: SavedGame): void {
    this.menu.closeSaved();
    this.tutorial.close(false);
    this.endReplay();
    this.resetGameView();
    const engine = new ReplayEngine(game, {
      reset: () => this.resetGameView(),
      dispatch: (msg, catchingUp) => this.replayMessage(msg, catchingUp),
    });
    const replay: Replay = { engine, controls: null, endShown: false };
    this.replay = replay;
    byId(this.doc, 'game').classList.add('replay-mode');
    this.show('game');
    // The closed dialog hands focus back to its opener on the hidden menu, where Space would not reach the replay.
    const active = this.doc.activeElement;
    if (isHtmlElement(active) && !byId(this.doc, 'game').contains(active)) active.blur();
    this.hud?.setReplayMode(true);
    // Auto camera is on for every replay.
    byId<HTMLInputElement>(this.doc, 'autocam').checked = true;
    this.scene?.setAutoCamera(true);
    replay.controls = new ReplayControls(this.doc, engine, this.deps.timers, { onExit: () => this.returnToMainMenu() });
    engine.restart();
    replay.controls.render();
  }

  /** Test and browser-check seam: the replay in progress. */
  replayEngine(): ReplayEngine | null {
    return this.replay?.engine ?? null;
  }

  /**
   * One recorded message, deep-copied so a later seek shows it exactly as recorded. Snapshots go through applyState
   * with the onlooker's private state; everything else through the normal message path. While a seek rebuilds the
   * moment, no elimination is replayed.
   */
  private replayMessage(msg: RecordedMessage, catchingUp: boolean): void {
    const message = structuredClone(msg);
    if (message.t === 'state') {
      if (catchingUp) this.effectsState = null;
      this.applyState(message.pub, onlooker());
    } else {
      this.route(message);
    }
  }

  /**
   * The replay reached its last moment (playtest 2026-11-18). A finished game shows its game-over card with the
   * winning side; a game that stopped early gets the replay's own end card. Either way the viewer sees it is over.
   */
  private showReplayEnd(): void {
    const pub = this.pub;
    if (pub !== null && pub.phase === 'game_over' && pub.winner !== null) this.renderFinalResults();
    else this.hud?.showReplayEnd();
  }

  private endReplay(): void {
    const replay = this.replay;
    if (replay === null) return;
    replay.controls?.dispose();
    this.replay = null;
    this.hud?.setReplayMode(false);
    byId(this.doc, 'game').classList.remove('replay-mode');
  }

  /** Test seam: the latest snapshot the App rendered. */
  snapshot(): { pub: PublicState | null; priv: PrivateState | null } {
    return { pub: this.pub, priv: this.priv };
  }
}
