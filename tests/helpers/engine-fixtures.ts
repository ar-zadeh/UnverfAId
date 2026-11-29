// Shared fixtures for the 02-rules-engine suites (ENG-TEST-01, ENG-TEST-08). Test-only: nothing under src/ imports it.
// Read helpers go through the public surfaces (the recording host and `Game.snapshot()`). Two helpers reach into the
// private table, slots or queue on purpose, and their declarations say so: `killSeats`, `holdUntilDayTwo` and `spyQueue`.
// Failing controls (host wrappers that cheat) live in engine-controls.ts. Expected values and oracles live in
// engine-oracles.ts. A suite's own scenario builders stay in that suite's file.

import type { BrainFactory } from '../../src/server/agents/contract.js';
import { FIXTURE_CONFIG } from './fixture-config.js';
import type { Game } from '../../src/server/game.js';
import {
  type GameConfig,
  type NarrationKind,
  type PrivateState,
  type PublicState,
  type Reveal,
  type Role,
  type ServerMessage,
  type SnapshotSeat,
} from '../../src/shared/protocol.js';
import { createGame, fallbackBrainFactory, MAX_STEPS, STEP_MS, type GameDriver } from './game-driver.js';
import { settle } from './fake-clock.js';
import type { RecordingHost } from './recording-host.js';
import { scriptedBrainFactory, type ScriptedBehaviors } from './scripted-brain.js';

/** The isolation flags of the standing rules: no ice breaker, no challenge windows, one discussion round. */
export const QUIET_CONFIG: Partial<GameConfig> = {
  icebreaker: false,
  challenges: false,
  discussionRounds: 1,
};

/** The default behaviour of every scripted Brain method: nothing visible happens. */
const QUIET_BEHAVIORS: ScriptedBehaviors = {
  speak: () => ({ text: null }),
  accuse: () => [],
  vote: () => null,
  statusVote: () => false,
  blackoutSignal: () => ({ target: null }),
  choose: () => null,
  react: () => null,
  challenge: () => false,
  grant: () => null,
};

/**
 * A BrainFactory of scripted Brains that do nothing visible: no speech, no accusation, no vote, no raised hand, no
 * suggestion, and no power pick. `overrides` replaces the behaviour of the named methods.
 */
export function quietBrainFactory(overrides: ScriptedBehaviors = {}): BrainFactory {
  return scriptedBrainFactory({ behaviors: { ...QUIET_BEHAVIORS, ...overrides } }).factory;
}

/** A BrainFactory that records each construction, then answers with the fallback Brain (the 01-contracts defaults). */
export interface ConstructedBrain {
  readonly identity: Parameters<BrainFactory>[0];
  readonly config: Parameters<BrainFactory>[1];
  readonly table: Parameters<BrainFactory>[2];
  readonly model: Parameters<BrainFactory>[3];
}

export function recordingBrains(): { factory: BrainFactory; calls: ConstructedBrain[] } {
  const calls: ConstructedBrain[] = [];
  const inner = fallbackBrainFactory();
  const factory: BrainFactory = (identity, config, table, model) => {
    calls.push({ identity, config, table, model });
    return inner(identity, config, table, model);
  };
  return { factory, calls };
}

/** The last `state` message a member received, or undefined when it received none. */
export function lastState(
  host: RecordingHost,
  memberId: string,
): Extract<ServerMessage, { t: 'state' }> | undefined {
  const states = host.messagesTo(memberId, 'state');
  return states[states.length - 1];
}

/** The newest `state` message a member received. Throws when none reached it, so a test fails at the read. */
export function requireLastState(host: RecordingHost, memberId: string): Extract<ServerMessage, { t: 'state' }> {
  const last = lastState(host, memberId);
  if (last === undefined) {
    throw new Error(`no state message reached ${memberId}`);
  }
  return last;
}

/** The public half of the newest `state` message a member received. Throws when none reached it. */
export function lastPubOf(host: RecordingHost, memberId: string): PublicState {
  return requireLastState(host, memberId).pub;
}

/** The public half of every `state` message a member received, in send order. */
export function publicStatesOf(host: RecordingHost, memberId: string): PublicState[] {
  return host.messagesTo(memberId, 'state').map((message) => message.pub);
}

/** The private state a member last received, or undefined when it received no state. */
export function privateOf(host: RecordingHost, memberId: string): PrivateState | undefined {
  return lastState(host, memberId)?.priv;
}

/** The texts of the notices a member received, in send order. */
export function noticeTexts(host: RecordingHost, memberId: string): string[] {
  return host.messagesTo(memberId, 'notice').map((message) => message.text);
}

/** The notices a member received, in send order, as their text and level. The first `skip` notices are left out. */
export function noticesOf(
  host: RecordingHost,
  memberId: string,
  skip = 0,
): { text: string; level: string }[] {
  return host
    .messagesTo(memberId, 'notice')
    .slice(skip)
    .map((message) => ({ text: message.text, level: message.level }));
}

/** The reveals a member received, in send order. */
export function revealsOf(host: RecordingHost, memberId: string): Reveal[] {
  return host.messagesTo(memberId, 'reveal').map((message) => message.reveal);
}

/** The narrations a member received, in send order. Every member receives the same narrations. */
export function narrationsOf(
  host: RecordingHost,
  memberId: string,
): { text: string; kind: NarrationKind }[] {
  return host.messagesTo(memberId, 'narration').map((message) => ({ text: message.text, kind: message.kind }));
}

/** The texts of the narrations a member received, in send order. */
export function narrationTexts(host: RecordingHost, memberId: string): string[] {
  return host.messagesTo(memberId, 'narration').map((message) => message.text);
}

/** The item at `index`. Throws when the list is shorter, so a test fails instead of reading undefined. */
export function nth<T>(list: readonly T[], index: number): T {
  const item = list[index];
  if (item === undefined) {
    throw new Error(`no item at index ${index} of ${list.length}`);
  }
  return item;
}

/** The seat at `index` of an ordered seat list. Throws when the index is out of range. */
export function seatAt(seats: readonly number[], index: number): number {
  const seat = seats[index];
  if (seat === undefined) {
    throw new Error(`no seat at index ${index} of [${seats.join(', ')}]`);
  }
  return seat;
}

/** The seat records that hold `role`, in ascending seat order. */
export function seatsWithRole(game: Game, role: Role): SnapshotSeat[] {
  return game
    .snapshot()
    .seats.filter((seat) => seat.role === role)
    .sort((a, b) => a.seat - b.seat);
}

/** The seat records that are not Infiltrators (the Hunter side, Guardian and Examiner included), ascending by seat. */
export function hunterSideSeatsOf(game: Game): SnapshotSeat[] {
  return game
    .snapshot()
    .seats.filter((seat) => seat.role !== 'infiltrator')
    .sort((a, b) => a.seat - b.seat);
}

/** The seat numbers that hold a human, ascending. */
export function humanSeatsOf(game: Game): number[] {
  return game
    .snapshot()
    .seats.filter((seat) => seat.humanId !== null)
    .map((seat) => seat.seat)
    .sort((a, b) => a - b);
}

/** The seat numbers that hold an AI, ascending. */
export function aiSeatsOf(game: Game): number[] {
  return game
    .snapshot()
    .seats.filter((seat) => seat.isAI)
    .map((seat) => seat.seat)
    .sort((a, b) => a - b);
}

/** The seat records that hold a human, ascending by seat. */
export function humanSeatRecordsOf(game: Game): SnapshotSeat[] {
  return game
    .snapshot()
    .seats.filter((seat) => seat.humanId !== null)
    .sort((a, b) => a.seat - b.seat);
}

/** The seat records that hold an AI, ascending by seat. */
export function aiSeatRecordsOf(game: Game): SnapshotSeat[] {
  return game
    .snapshot()
    .seats.filter((seat) => seat.isAI)
    .sort((a, b) => a.seat - b.seat);
}

/** The seat record that the table gave to the human `memberId`. Throws when no seat holds that id. */
export function seatRecordOfHuman(game: Game, memberId: string): SnapshotSeat {
  const seat = game.snapshot().seats.find((entry) => entry.humanId === memberId);
  if (seat === undefined) {
    throw new Error(`no seat for ${memberId}`);
  }
  return seat;
}

/** The seat number that the table gave to the human `memberId`. Throws when no seat holds that id. */
export function seatOfHuman(game: Game, memberId: string): number {
  return seatRecordOfHuman(game, memberId).seat;
}

/** The human id of a seat, read from its record. Throws when the seat is an AI seat. */
export function humanIdOfSeat(seat: SnapshotSeat): string {
  if (seat.humanId === null) {
    throw new Error(`seat ${seat.seat} is an AI seat`);
  }
  return seat.humanId;
}

/** The human id of a seat number. Throws when the seat is an AI seat or does not exist, so a test cannot use the wrong member. */
export function humanIdOf(game: Game, seat: number): string {
  const record = game.snapshot().seats.find((entry) => entry.seat === seat);
  if (record === undefined || record.humanId === null) {
    throw new Error(`seat ${seat} has no human`);
  }
  return record.humanId;
}

/** The public member ids of the human seats, in seat order. */
export function humanIdsOf(game: Game): string[] {
  return humanSeatsOf(game).map((seat) => humanIdOf(game, seat));
}

/** The codename of a seat. Throws when the table has no such seat. */
export function codenameOf(game: Game, seat: number): string {
  const record = game.snapshot().seats.find((entry) => entry.seat === seat);
  if (record === undefined) {
    throw new Error(`no seat ${seat}`);
  }
  return record.codename;
}

/** The seat record with the given codename. Throws when no seat has it. */
export function seatNamed(game: Game, codename: string): SnapshotSeat {
  const seat = game.snapshot().seats.find((entry) => entry.codename === codename);
  if (seat === undefined) {
    throw new Error(`no seat is named "${codename}"`);
  }
  return seat;
}

/** The codenames of the living seats, in seat order. */
export function livingCodenamesOf(game: Game): string[] {
  return game
    .snapshot()
    .seats.filter((seat) => seat.alive)
    .sort((a, b) => a.seat - b.seat)
    .map((seat) => seat.codename);
}

/** Whether `seat` is alive in the Game's current snapshot. */
export function isSeatAlive(game: Game, seat: number): boolean {
  return game.snapshot().seats.some((record) => record.seat === seat && record.alive);
}

/** The absolute end of the open phase. Throws when no phase end is set. */
export function phaseEndOf(game: Game): number {
  const endsAt = game.snapshot().phaseEndsAt;
  if (endsAt === null) {
    throw new Error('no phase end is set');
  }
  return endsAt;
}

/** The speaking seat of the open turn. Throws when no turn is open. */
export function speakerOf(game: Game): number {
  const turn = game.snapshot().turn;
  if (turn === null) {
    throw new Error('no turn is open');
  }
  return turn.speakerSeat;
}

/** A valid table config: an AI-infiltrator game with the given overrides applied over FIXTURE_CONFIG. */
export function validConfig(overrides: Partial<GameConfig> = {}): GameConfig {
  return {
    ...FIXTURE_CONFIG,
    infiltratorSide: 'ai',
    humanCount: 4,
    aiCount: 2,
    aiModels: [],
    ...overrides,
  };
}

/** A random source that returns `value` on every draw. */
export function constantRng(value: number): () => number {
  return () => value;
}

/** Freezes `value` and every object reachable from it, and returns the value. */
export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) {
      deepFreeze(nested);
    }
    Object.freeze(value);
  }
  return value;
}

/**
 * Test-only: marks the named seats dead, as an elimination would, by writing the seat record directly. It does not run
 * the elimination path, so no `reapStaleWork` call follows. Use it only to set up a table before the phase under test.
 */
export function killSeats(game: Game, seats: readonly number[]): void {
  const table = game['table'];
  for (const seat of seats) {
    const record = table.seats[seat];
    if (record === undefined) {
      throw new RangeError(`killSeats: the table has no seat ${seat}`);
    }
    record.alive = false;
  }
}

/** Test-only: marks every AI seat dead, through `killSeats`. */
export function killAiSeats(driver: GameDriver): void {
  killSeats(driver.game, aiSeatsOf(driver.game));
}

/** Test-only: marks every human seat dead, through `killSeats`. */
export function killHumanSeats(driver: GameDriver): void {
  killSeats(driver.game, humanSeatsOf(driver.game));
}

/**
 * Test-only: leaves `living` players alive. AI seats die first (highest seat first), then humans from the highest seat
 * down. The deaths go through `killSeats`, so no elimination path runs.
 */
export function narrowTo(driver: GameDriver, living: number): void {
  const total = driver.game.snapshot().seats.length;
  const humansDescending = humanSeatsOf(driver.game).sort((a, b) => b - a);
  const aisDescending = aiSeatsOf(driver.game).sort((a, b) => b - a);
  killSeats(driver.game, [...aisDescending, ...humansDescending].slice(0, total - living));
  const alive = driver.game.snapshot().seats.filter((seat) => seat.alive).length;
  if (alive !== living) {
    throw new Error(`narrowTo: expected ${living} living players, found ${alive}`);
  }
}

/**
 * Test-only: replaces every slot before Day 2 with a short hold, so a test reaches the Day 2 morning (the first
 * possible status vote, build/03 section 5) with the table it set up. Day 1's discussion, accusations and result, and
 * the blackouts and lights on before Day 2, each set their phase and wait `holdMs` on the Clock. A held blackout still
 * writes its Transcript header, so the allies are introduced as after a real one. Nobody dies and no Brain is asked.
 * From Day 2 the real slots run. Call it before the Game starts.
 */
export function holdUntilDayTwo(driver: Pick<GameDriver, 'game' | 'clock'>, holdMs = 1_000): void {
  const { game, clock } = driver;
  const table = game['table'];
  const slots = {
    discussion: 'day_discussion',
    accusations: 'day_accuse',
    dayResultNoTrial: 'day_result',
    blackout: 'blackout',
    lightsOn: 'lights_on',
  } as const;
  for (const [slot, phase] of Object.entries(slots) as [keyof typeof slots, (typeof slots)[keyof typeof slots]][]) {
    const real = game[slot].bind(game);
    game[slot] = async (): Promise<void> => {
      if (table.dayNumber >= 2) {
        return real();
      }
      if (phase === 'blackout') {
        game['log'].addPhase('blackout', game['blackoutNumber']());
      }
      game['beginPhase'](phase);
      await game['waitUntil'](clock.now() + holdMs);
    };
  }
}

/** One queued speech call as the spy saw it: the text, its source, and the fake-clock time it was queued. */
export interface QueueCall {
  readonly text: string;
  readonly source: string;
  readonly at: number;
}

/**
 * Test-only: wraps the private `queue` step of the Game and records every call, in order, from now on. The spy only
 * records. It forwards each call unchanged.
 */
export function spyQueue(driver: GameDriver): QueueCall[] {
  const game = driver.game;
  const calls: QueueCall[] = [];
  const original = game['queue'].bind(game);
  game['queue'] = (run, text, source) => {
    calls.push({ text, source, at: driver.clock.now() });
    original(run, text, source);
  };
  return calls;
}

/** Drivers registered for cleanup. `abortAll` aborts each Game, which cancels its timers. */
export interface DriverRegistry {
  track<T extends GameDriver>(driver: T): T;
  abortAll(): void;
}

/** A registry that holds drivers until `abortAll`. Call `abortAll` from `afterEach`. */
export function createDriverRegistry(): DriverRegistry {
  const drivers: GameDriver[] = [];
  return {
    track: (driver) => {
      drivers.push(driver);
      return driver;
    },
    abortAll: () => {
      for (const driver of drivers.splice(0)) {
        driver.game.abort();
      }
    },
  };
}

/**
 * A small AI-infiltrator table of three humans and `ais` AI, with the quiet Brains and the day opening, so no scripted
 * behaviour is visible. Nothing is started.
 */
export function smallTable(seed: number, ais: number): GameDriver {
  return createGame({
    mode: 'ai',
    humans: 3,
    ais,
    seed,
    brain: quietBrainFactory(),
    config: { ...QUIET_CONFIG, startWithDay: true },
  });
}

/**
 * Steps the fake clock one STEP_MS at a time until done() is true, calling observe() before each check. Throws when
 * MAX_STEPS steps pass first, so a stuck game fails fast instead of hanging.
 */
export async function stepUntil(driver: GameDriver, done: () => boolean, observe: () => void = () => {}): Promise<void> {
  await settle();
  for (let step = 0; step <= MAX_STEPS; step += 1) {
    observe();
    if (done()) {
      return;
    }
    await driver.clock.advance(STEP_MS);
  }
  throw new Error(`not reached within ${MAX_STEPS} steps (phase ${driver.game.phase})`);
}
