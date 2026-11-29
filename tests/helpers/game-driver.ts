// Game driver for the 02-rules-engine tests (ENG-TEST-01, ENG-SVC-04, ENG-MOD-06, ENG-MOCK-05).
// Test-only: this file lives in tests/helpers/ and nothing under src/ imports it (ENG-MOD-06).
// It uses no Math.random and no Date.now. Time moves only through the fake clock.
//
// createGame(options) builds one Game over a fake Clock, a recording host, a seeded rng, the
// neutral personas, and a fresh question history. It returns:
//   game            the Game under test (constructed, not started)
//   clock           the fake Clock the Game uses
//   host            the recording host. Members are the human ids in join order, then
//                   `extraMembers`. Each member is connected.
//   run()           starts game.run() once and returns its promise. A second call returns the same
//                   promise. If game.run() throws synchronously, the helper returns a rejected promise
//                   with that error.
//   humanBySeat     Map from seat to the seat's public human id, or null for an AI seat. Read from
//                   game.snapshot() when the driver is built.
//   aiSeats         the AI seats, ascending.
//   history         the question history the Game uses (the shared one when `history` is given).
//   advanceToPhase(phase)
//                   advances the fake clock by STEP_MS until game.phase equals `phase`. It returns at
//                   once when the phase already matches. It throws an Error naming the phase, the step
//                   count, and the current phase when the phase is not reached in MAX_STEPS steps.
//   advanceThroughTurn()
//                   advances the clock until the snapshot's `turn` is a different turn (or null). It
//                   throws when no turn is in progress, and throws the same step-limit error as
//                   advanceToPhase when the turn does not end.
//   sendAs(seat, message)
//                   calls game.handle with the seat's human id. It throws for an AI seat, and for a
//                   seat number that the table does not have.
//
// Options (createGame):
//   mode        'ai' or 'humans' (the infiltrator side). Written to config.infiltratorSide.
//   humans      human count. Written to config.humanCount and used for the ids 'h0'..'h{n-1}'.
//   ais         AI count. Written to config.aiCount.
//   seed        integer seed for mulberry32. The Game's rng is mulberry32(seed). An invalid seed throws
//               the RangeError from mulberry32.
//   brain       BrainFactory. Default: fallbackBrainFactory(), a scripted 01-contracts Brain whose
//               every method answers with BRAIN_FALLBACKS (the same values the Game uses for a
//               rejection, so a default Brain never has a visible effect).
//   moderator   Moderator. Default: a scripted 01-contracts Moderator that allows every message.
//   config      partial GameConfig merged over FIXTURE_CONFIG. Then `mode`, `humans`, and `ais`
//               overwrite infiltratorSide, humanCount, and aiCount. The merged config is not
//               sanitized: a value the Game rejects (for example aiCount 0) surfaces as the RangeError
//               from the Game constructor, unchanged.
//   extraMembers  seatless host members, appended after the humans. Default none.
//   pauseScale  services.pauseScale. Default 1.
//   startMs     the fake clock's start, in milliseconds. Default DEFAULT_START_MS.
//   clock, connected, roomCode, rng, personas, questions, history, wrapHost: see CreateGameOptions. Left out, each keeps the
//               standing behaviour: a fake clock, every member connected, room 'TEST', mulberry32(seed), the built-in
//               questions, a fresh history, and the recording host itself.
//
// Scripted human players and playToEnd are provided below (task 12.2).

import { createQuestionHistory } from '../../src/server/questions.js';
import { FIXTURE_CONFIG } from './fixture-config.js';
import { neutralPersonaSource } from '../../src/server/agents/mock-brain.js';
import {
  BRAIN_FALLBACKS,
  type BrainFactory,
  type Moderator,
} from '../../src/server/agents/contract.js';
import { Game } from '../../src/server/game.js';
import type { GameHost, GameOutcome, GameServices, PersonaSource, QuestionHistory, QuestionProvider } from '../../src/server/services.js';
import type { RoutedClientMessage } from '../../src/server/validation.js';
import {
  type GameConfig,
  type InfiltratorSide,
  type Phase,
} from '../../src/shared/protocol.js';
import { mulberry32 } from '../../src/shared/random.js';
import { createFakeClock, settle, type FakeClock } from './fake-clock.js';
import { createRecordingHost, type RecordingHost } from './recording-host.js';
import { scriptedBrainFactory, type ScriptedBehaviors } from './scripted-brain.js';
import { createScriptedModerator } from './scripted-moderator.js';

/** Fake clock start used when no `startMs` is given (milliseconds). */
export const DEFAULT_START_MS = 1_700_000_000_000;

/** Clock step of advanceToPhase and advanceThroughTurn, in milliseconds. */
export const STEP_MS = 1000;

/** Step limit of advanceToPhase and advanceThroughTurn. The limit fails a hung test fast. */
export const MAX_STEPS = 20_000;

/** The room code given to every driver Game. Any four capital letters. */
const ROOM_CODE = 'TEST';

export interface CreateGameOptions {
  mode: InfiltratorSide;
  humans: number;
  ais: number;
  /** Integer seed for mulberry32. Unused when `rng` is given. */
  seed: number;
  brain?: BrainFactory;
  moderator?: Moderator;
  /** Persona source. Default: the neutral personas. */
  personas?: PersonaSource;
  /** Question provider. Default: the Game uses its built-in questions. */
  questions?: QuestionProvider;
  /** Question history, which can be shared by several Games. Default: a fresh history. */
  history?: QuestionHistory;
  config?: Partial<GameConfig>;
  extraMembers?: readonly string[];
  /** Members connected at the start. Default: every member. */
  connected?: readonly string[];
  pauseScale?: number;
  startMs?: number;
  /** The clock the Game uses. Default: a fake clock that starts at `startMs`. */
  clock?: FakeClock;
  /** Room code. Default: 'TEST'. */
  roomCode?: string;
  /** Random source the Game reads, in place of mulberry32(seed). */
  rng?: () => number;
  /** Wraps the recording host before the Game sends through it. The driver's `host` stays the recording host. */
  wrapHost?: (host: RecordingHost) => GameHost;
}

export interface GameDriver {
  readonly game: Game;
  readonly clock: FakeClock;
  readonly host: RecordingHost;
  /** The question history the Game uses. */
  readonly history: QuestionHistory;
  run(): Promise<GameOutcome>;
  readonly humanBySeat: ReadonlyMap<number, string | null>;
  readonly aiSeats: readonly number[];
  advanceToPhase(phase: Phase): Promise<void>;
  advanceThroughTurn(): Promise<void>;
  sendAs(seat: number, message: RoutedClientMessage): void;
}

/**
 * The default Brain: a scripted 01-contracts Brain whose every method answers with
 * BRAIN_FALLBACKS. Each call gets a fresh copy of the fallback, so a caller cannot change the
 * frozen constant.
 */
export function fallbackBrainFactory(): BrainFactory {
  const behaviors: ScriptedBehaviors = {
    speak: () => structuredClone(BRAIN_FALLBACKS.speak),
    accuse: () => structuredClone(BRAIN_FALLBACKS.accuse),
    vote: () => structuredClone(BRAIN_FALLBACKS.vote),
    statusVote: () => structuredClone(BRAIN_FALLBACKS.statusVote),
    blackoutSignal: () => structuredClone(BRAIN_FALLBACKS.blackoutSignal),
    choose: () => structuredClone(BRAIN_FALLBACKS.choose),
    react: () => structuredClone(BRAIN_FALLBACKS.react),
    challenge: () => structuredClone(BRAIN_FALLBACKS.challenge),
    grant: () => structuredClone(BRAIN_FALLBACKS.grant),
  };
  return scriptedBrainFactory({ behaviors }).factory;
}

/** The default Moderator: a scripted 01-contracts Moderator that allows every message. */
export function allowAllModerator(): Moderator {
  return createScriptedModerator({ kind: 'allow' }).moderator;
}

/** Identity of a turn for comparison: the speaker and the absolute end time. */
function turnKey(turn: { speakerSeat: number; endsAt: number } | null): string | null {
  return turn === null ? null : `${turn.speakerSeat}@${turn.endsAt}`;
}

/** Builds the config a Game receives from the driver options. */
function buildConfig(options: CreateGameOptions): GameConfig {
  return {
    ...FIXTURE_CONFIG,
    ...options.config,
    infiltratorSide: options.mode,
    humanCount: options.humans,
    aiCount: options.ais,
  };
}

/** Builds one driver. The Game is constructed, not started. See the header for the options. */
export function createGame(options: CreateGameOptions): GameDriver {
  if (!Number.isInteger(options.humans) || options.humans < 0) {
    throw new RangeError(`humans must be a non-negative integer, got ${options.humans}`);
  }
  const humanIds = Array.from({ length: options.humans }, (_, index) => `h${index}`);
  const extra = options.extraMembers ?? [];

  const clock = options.clock ?? createFakeClock(options.startMs ?? DEFAULT_START_MS);
  const host = createRecordingHost({ members: [...humanIds, ...extra], connected: options.connected });
  const history = options.history ?? createQuestionHistory();
  const services: GameServices = {
    clock,
    rng: options.rng ?? mulberry32(options.seed),
    pauseScale: options.pauseScale ?? 1,
    brainFactory: options.brain ?? fallbackBrainFactory(),
    moderator: options.moderator ?? allowAllModerator(),
    personas: options.personas ?? neutralPersonaSource,
    history,
    ...(options.questions === undefined ? {} : { questions: options.questions }),
  };

  const game = new Game({
    roomCode: options.roomCode ?? ROOM_CODE,
    config: buildConfig(options),
    humanIds,
    host: options.wrapHost === undefined ? host : options.wrapHost(host),
    services,
  });

  const seats = game.snapshot().seats;
  const humanBySeat = new Map<number, string | null>();
  for (const seat of seats) {
    humanBySeat.set(seat.seat, seat.humanId);
  }
  const aiSeats = seats
    .filter((seat) => seat.isAI)
    .map((seat) => seat.seat)
    .sort((a, b) => a - b);

  let started: Promise<GameOutcome> | undefined;
  const run = (): Promise<GameOutcome> => {
    if (started === undefined) {
      try {
        started = game.run();
      } catch (error) {
        started = Promise.reject(error);
      }
    }
    return started;
  };

  /** Steps the clock until `done()` holds. Throws the step-limit error when it never does. */
  const advanceUntil = async (done: () => boolean, label: string): Promise<void> => {
    await settle();
    for (let step = 0; step < MAX_STEPS; step += 1) {
      if (done()) {
        return;
      }
      await clock.advance(STEP_MS);
    }
    if (done()) {
      return;
    }
    throw new Error(
      `${label}: not reached after ${MAX_STEPS} steps of ${STEP_MS} ms (phase ${game.phase}, now ${clock.now()})`,
    );
  };

  const advanceToPhase = (phase: Phase): Promise<void> =>
    advanceUntil(() => game.phase === phase, `advanceToPhase(${phase})`);

  const advanceThroughTurn = async (): Promise<void> => {
    const startTurn = turnKey(game.snapshot().turn);
    if (startTurn === null) {
      throw new Error(`advanceThroughTurn: no turn is in progress (phase ${game.phase})`);
    }
    await advanceUntil(
      () => turnKey(game.snapshot().turn) !== startTurn,
      'advanceThroughTurn',
    );
  };

  const sendAs = (seat: number, message: RoutedClientMessage): void => {
    if (!humanBySeat.has(seat)) {
      throw new RangeError(`sendAs: the table has no seat ${seat}`);
    }
    const humanId = humanBySeat.get(seat);
    if (humanId === null || humanId === undefined) {
      throw new Error(`sendAs: seat ${seat} is an AI seat and has no human to send as`);
    }
    game.handle(humanId, message);
  };

  return {
    game,
    clock,
    host,
    history,
    run,
    humanBySeat,
    aiSeats,
    advanceToPhase,
    advanceThroughTurn,
    sendAs,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Scripted human players (task 12.2, ENG-TEST-01, ENG-TEST-02). A deterministic policy plays every living seated human
// from the snapshot: one line per turn, accusations, final-vote hands, blackout picks, status and challenge hands, and
// gestures. Each human draws from its own mulberry32 stream, seeded by the script seed and the seat, so a script repeats
// exactly for the same table and seed.
// ---------------------------------------------------------------------------------------------------------------------

/** One action a scripted human sent, in send order. */
export interface ScriptedAction {
  readonly at: number;
  readonly seat: number;
  readonly message: RoutedClientMessage;
}

/** The result of a scripted play: the outcome (null when the play stopped before the Game ended), and the actions. */
export interface ScriptedPlay {
  readonly outcome: GameOutcome | null;
  readonly actions: readonly ScriptedAction[];
}

export interface ScriptedPlayOptions {
  /** Seed of the human policy. The same seed and table give the same actions. */
  readonly scriptSeed: number;
  /** Clock steps before the play gives up. Default MAX_STEPS. */
  readonly maxSteps?: number;
  /** Stops the play, without an outcome, once this returns true after a step. */
  readonly until?: (driver: GameDriver) => boolean;
}

/** Lines the scripted humans say. Plain sentences, so the cleaning rules leave them as written. */
const SCRIPT_LINES: readonly string[] = [
  'I think this table is quiet.',
  'Watch the quiet ones.',
  'Nobody here has said much.',
  'I trust nobody yet.',
  'Let us hear the accused.',
];

/** The phases in which a gesture can be kept (ENG-REACT-01). */
const GESTURE_PHASE_SET: ReadonlySet<Phase> = new Set<Phase>(['day_discussion', 'day_accuse', 'day_trial', 'day_vote']);

/**
 * Plays every living human seat once for the current snapshot. Each decision is keyed, so a human acts at most once per
 * decision point (per status window, turn, accusation round, vote candidate, blackout round, challenge call, or gesture
 * bucket). Draws come from the seat's stream in a fixed order, so the same states give the same draws.
 */
function actScripted(
  driver: GameDriver,
  streamOf: (seat: number) => () => number,
  acted: Set<string>,
  actions: ScriptedAction[],
): void {
  const snap = driver.game.snapshot();
  const living = snap.seats.filter((seat) => seat.alive);
  const bucket = Math.floor(driver.clock.now() / 4_000);
  for (const seat of living) {
    if (seat.humanId === null) {
      continue;
    }
    const rng = streamOf(seat.seat);
    const send = (key: string, message: RoutedClientMessage): void => {
      if (acted.has(key)) {
        return;
      }
      acted.add(key);
      driver.sendAs(seat.seat, message);
      actions.push({ at: driver.clock.now(), seat: seat.seat, message });
    };
    const others = living.filter((other) => other.seat !== seat.seat);

    if (snap.phase === 'day_status_vote') {
      send(`sv:${snap.dayNumber}:${seat.seat}`, { t: 'status_vote', raised: rng() < 0.5 });
    }
    const turn = snap.turn;
    if (turn !== null && turn.open && turn.speakerSeat === seat.seat && rng() < 0.8) {
      const line = SCRIPT_LINES[Math.floor(rng() * SCRIPT_LINES.length)] ?? SCRIPT_LINES[0] ?? '';
      send(`say:${turn.endsAt}:${seat.seat}`, { t: 'say', text: line });
    }
    if (snap.phase === 'day_accuse' && others.length > 0) {
      // Rule: accuse the lowest-seated living AI that is not the accuser, or else the lowest-seated other player.
      const aiOthers = others.filter((other) => other.isAI);
      const target = (aiOthers[0] ?? others[0])?.seat ?? seat.seat;
      send(`acc:${snap.dayNumber}:${seat.seat}`, { t: 'accuse', targetSeat: target, accused: true });
    }
    const candidate = snap.vote.candidateSeat;
    if (snap.phase === 'day_vote' && candidate !== null && candidate !== seat.seat) {
      // Rule: every human votes for the accused on the floor.
      send(`vote:${candidate}:${seat.seat}`, { t: 'vote', targetSeat: candidate });
    }
    if (snap.phase === 'blackout') {
      // Rules: an Infiltrator picks the lowest-seated living Hunter-side player, a Guardian shields itself, and an Examiner
      // examines the lowest-seated other living player.
      const legal = living.filter((other) => other.role !== 'infiltrator');
      if (seat.role === 'infiltrator' && legal.length > 0) {
        send(`bo:${snap.blackoutRound}:${seat.seat}`, { t: 'blackout', targetSeat: legal[0]?.seat ?? null });
      } else if (seat.role === 'guardian') {
        send(`bo:${snap.blackoutRound}:${seat.seat}`, { t: 'blackout', targetSeat: seat.seat });
      } else if (seat.role === 'examiner' && others.length > 0) {
        send(`bo:${snap.blackoutRound}:${seat.seat}`, { t: 'blackout', targetSeat: others[0]?.seat ?? null });
      }
    }
    if (snap.challenge !== null && snap.challenge.stage === 'call' && rng() < 0.3) {
      send(`ch:${snap.challenge.endsAt}:${seat.seat}`, { t: 'challenge', raised: true });
    }
    if (GESTURE_PHASE_SET.has(snap.phase) && rng() < 0.4) {
      send(`g:${bucket}:${seat.seat}`, { t: 'gesture', kind: rng() < 0.5 ? 'thumbs_up' : 'thumbs_down' });
    }
  }
}

/**
 * Starts the game, then steps the fake clock one second at a time, and lets the scripted humans act after each step.
 * It stops when the Game ends (`outcome` is set), or when `until` returns true, or when `maxSteps` run out. Running out of
 * steps with no `until` throws, so a stuck game fails rather than hanging.
 */
export async function playScripted(driver: GameDriver, options: ScriptedPlayOptions): Promise<ScriptedPlay> {
  const maxSteps = options.maxSteps ?? MAX_STEPS;
  const streams = new Map<number, () => number>();
  const streamOf = (seat: number): (() => number) => {
    let stream = streams.get(seat);
    if (stream === undefined) {
      stream = mulberry32(options.scriptSeed * 1_000 + seat);
      streams.set(seat, stream);
    }
    return stream;
  };
  const actions: ScriptedAction[] = [];
  const acted = new Set<string>();
  const state: { outcome: GameOutcome | null; finished: boolean } = { outcome: null, finished: false };
  driver.run().then(
    (value) => {
      state.outcome = value;
      state.finished = true;
    },
    () => {
      state.finished = true;
    },
  );
  await settle();
  for (let step = 0; step < maxSteps; step += 1) {
    if (state.finished || (options.until?.(driver) ?? false)) {
      break;
    }
    actScripted(driver, streamOf, acted, actions);
    await driver.clock.advance(STEP_MS);
  }
  if (!state.finished && options.until === undefined) {
    throw new Error(`playScripted: no outcome after ${maxSteps} steps (phase ${driver.game.phase})`);
  }
  return { outcome: state.outcome, actions };
}

/** Plays a game to its outcome with the scripted humans, and returns the outcome. Throws when the game does not end. */
export async function playToEnd(driver: GameDriver, scriptSeed: number, maxSteps = MAX_STEPS): Promise<GameOutcome> {
  const play = await playScripted(driver, { scriptSeed, maxSteps });
  if (play.outcome === null) {
    throw new Error('playToEnd: the game did not end');
  }
  return play.outcome;
}
