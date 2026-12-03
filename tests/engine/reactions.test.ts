// Reaction segments and gestures (02-rules-engine task 8.5). Covers ENG-REACT-01 to 06, ENG-SCR-07,
// ENG-SVC-03, and ENG-AI-02. Offline: a fake clock, a recording host, scripted Brains, and a constant
// random source that the test sets. No Math.random, no Date.now, no real timers.
//
// The fixed pause is scaled, the reaction window is not. Day 1 never holds a status vote (build/03 section 5), so
// discussion opens when the intro ends: 10,000 ms after the start at pauseScale 1, and 1,000 ms at pauseScale 0.1. Turns are 10 s, so a turn holds two full 4,000 ms windows and one
// partial window of 2,000 ms.
//
// The harness builds its own Game rather than using createGame, because the 0.5 gate of ENG-REACT-04 needs
// a random source the test can set, and the publication times need a host the test can observe at exact
// clock instants. Private state is reached by bracket access, as in turns.test.ts.

import { afterEach, describe, expect, it } from 'vitest';
import { Game } from '../../src/server/game.js';
import { neutralPersonaSource } from '../../src/server/agents/mock-brain.js';
import type { BrainFactory, Moderator, ReactContext } from '../../src/server/agents/contract.js';
import { createQuestionHistory } from '../../src/server/questions.js';
import type { GameOutcome, GameServices } from '../../src/server/services.js';
import {
  DEFAULT_CONFIG,
  type GameConfig,
  type Gesture,
  type SnapshotSeat,
  type TableSnapshot,
} from '../../src/shared/protocol.js';
import { createFakeClock, settle, type FakeClock } from '../helpers/fake-clock.js';
import { createRecordingHost, type RecordingHost } from '../helpers/recording-host.js';
import { createScriptedBrain, type ScriptedBrainHandle } from '../helpers/scripted-brain.js';
import { createDelayHandle, createScriptedModerator } from '../helpers/scripted-moderator.js';
import { aiSeatsOf, codenameOf, holdUntilDayTwo, humanIdOf, humanSeatsOf, killSeats } from '../helpers/engine-fixtures.js';
import { createGame, DEFAULT_START_MS } from '../helpers/game-driver.js';

/** Window width of ENG-REACT-02. Never scaled. */
const WINDOW_MS = 4_000;
/** The turn length of `turnSeconds` 10 in every test here. */
const TURN_MS = 10_000;
/** Discussion opens at this offset from the start when pauseScale is 1: the end of the intro. */
const DISCUSSION_AT = 10_000;
/** Discussion opens at this offset from the start when pauseScale is 0.1: the scaled intro. */
const DISCUSSION_AT_SCALE_01 = 1_000;

type Kind = 'thumbs_up' | 'thumbs_down';
type Answer = { kind: Kind } | null;

/** One `react` call that is still open. The test answers it with `resolve`. */
interface Hold {
  readonly seat: number;
  readonly ctx: ReactContext;
  readonly budgetMs: number;
  resolve(answer: Answer): void;
}

interface HarnessOptions {
  readonly humans?: number;
  readonly ais?: number;
  readonly config?: Partial<GameConfig>;
  readonly pauseScale?: number;
  readonly moderator?: Moderator;
  /** The text every AI speaks, or null for a pass. Default null. */
  readonly aiText?: string | null;
}

interface Harness {
  readonly game: Game;
  readonly clock: FakeClock;
  readonly host: RecordingHost;
  /** Every `react` call, in call order. Each one stays open until the test answers it. */
  readonly holds: Hold[];
  readonly brains: Map<number, ScriptedBrainHandle>;
  /** The random source the Game reads. The test changes `value` to pick the 0.5 gate's draw. */
  readonly gate: { value: number };
  start(): Promise<GameOutcome>;
}

const handles: Harness[] = [];

afterEach(() => {
  for (const harness of handles.splice(0)) {
    harness.game.abort();
  }
});

/**
 * Builds one Game through createGame. The gate's value is the Game's random source, so a test changes the draw of the
 * 0.5 gate. Four humans and two AI seats by default. Nothing is started.
 */
function buildHarness(options: HarnessOptions = {}): Harness {
  const holds: Hold[] = [];
  const brains = new Map<number, ScriptedBrainHandle>();
  const gate = { value: 0.9 };
  const aiText = options.aiText ?? null;

  const brainFactory: BrainFactory = (identity) => {
    const handle = createScriptedBrain({
      behaviors: {
        speak: () => ({ text: aiText }),
        statusVote: () => false,
        react: (ctx: ReactContext, budgetMs: number) =>
          new Promise<Answer>((resolve) => {
            holds.push({ seat: identity.seat, ctx, budgetMs, resolve });
          }),
      },
    });
    brains.set(identity.seat, handle);
    return handle.brain;
  };

  const driver = createGame({
    mode: 'ai',
    humans: options.humans ?? 4,
    ais: options.ais ?? 2,
    seed: 1, // Unused: `rng` below replaces the seeded source.
    rng: () => gate.value,
    brain: brainFactory,
    moderator: options.moderator,
    pauseScale: options.pauseScale,
    config: { icebreaker: false, turnSeconds: 10, discussionRounds: 2, ...options.config },
  });
  return {
    game: driver.game,
    clock: driver.clock,
    host: driver.host,
    holds,
    brains,
    gate,
    start: () => driver.run(),
  };
}

afterEach(() => {
  for (const harness of handles.splice(0)) {
    harness.game.abort();
  }
});

/** Marks seats dead through the private table, as turns.test.ts does. */

/** Seat `seat` sends a thumbs gesture through the public route. */
function gesture(h: Harness, seat: number, kind: Kind): void {
  h.game.handle(humanIdOf(h.game, seat), { t: 'gesture', kind });
}

/** Seat `seat` sends an explicit message through the public route. */
function say(h: Harness, seat: number, text: string): void {
  h.game.handle(humanIdOf(h.game, seat), { t: 'say', text });
}

/** Starts the game and advances to `offset` ms after the start. */
async function reach(h: Harness, offset: number): Promise<void> {
  void h.start();
  await h.clock.advanceTo(DEFAULT_START_MS + offset);
}

/** The open turn's absolute start. */
function openedAt(h: Harness): number {
  const turn = h.game.snapshot().turn;
  if (turn === null) {
    throw new Error(`no turn is open at ${h.clock.now()}`);
  }
  return turn.endsAt - TURN_MS;
}

/** Every gesture the first member received, in send order. The first member is always present. */
function gesturesTo(h: Harness): Gesture[] {
  return h.host.messagesTo('h0', 'gesture').map((message) => message.gesture);
}

/** One gesture as the first member received it, with the clock instant at which it was first seen. */
interface Publication {
  readonly at: number;
  readonly gesture: Gesture;
}

/**
 * Steps the clock in 100 ms steps until `until`, and records each gesture the first member receives. All
 * window boundaries in these tests fall on multiples of 100 ms after the start, so a step sees each publication
 * at its exact instant.
 */
async function observeUntil(h: Harness, until: number): Promise<Publication[]> {
  const seen: Publication[] = [];
  let count = gesturesTo(h).length;
  while (h.clock.now() < until) {
    await h.clock.advanceTo(Math.min(until, h.clock.now() + 100));
    const all = gesturesTo(h);
    for (const gesture of all.slice(count)) {
      seen.push({ at: h.clock.now(), gesture });
    }
    count = all.length;
  }
  return seen;
}

/**
 * The batching rule (ENG-REACT-02, ENG-REACT-03). A publication happens on a window boundary of the Segment, and
 * its stamp is that boundary. The one exception is the partial last bucket, which is published at the Segment end,
 * stamped with its nominal end. Publications at one instant list the seats in ascending order.
 */
function assertWindowBatched(published: readonly Publication[], openedAt: number, segmentEnd: number): void {
  for (const { at, gesture } of published) {
    if ((at - openedAt) % WINDOW_MS === 0) {
      expect(gesture.at, `gesture published at ${at} on a window boundary`).toBe(at);
    } else {
      expect(at, `gesture published at ${at}, off a window boundary`).toBe(segmentEnd);
      const partialEnd = openedAt + WINDOW_MS * Math.ceil((segmentEnd - openedAt) / WINDOW_MS);
      expect(gesture.at, 'partial bucket stamp').toBe(partialEnd);
    }
  }
  for (let index = 1; index < published.length; index += 1) {
    const previous = published[index - 1];
    const current = published[index];
    if (previous !== undefined && current !== undefined && previous.at === current.at) {
      expect(current.gesture.fromSeat).toBeGreaterThan(previous.gesture.fromSeat);
    }
  }
}

/** The deadline check: the seats whose gesture was published must be exactly the seats whose request was in time. */
function expectKeptSeats(published: readonly Gesture[], inTime: readonly number[]): void {
  expect(published.map((gesture) => gesture.fromSeat)).toEqual(inTime);
}

/** Turns a window's expected gesture list into the shape `gesturesTo` returns. */
function expectedGesture(fromSeat: number, kind: Kind, at: number): Gesture {
  return { fromSeat, kind, targetSeat: null, at };
}

/**
 * Advances the clock until `seat` holds the turn, then has it send `text`. Turns open on multiples of 1,000 ms
 * after the start, so the test sees the turn at its own open instant. Returns that instant.
 */
async function speakWhenTurnComes(h: Harness, seat: number, text: string): Promise<number> {
  for (let step = 0; step < 200; step += 1) {
    if (h.game.snapshot().turn?.speakerSeat === seat) {
      say(h, seat, text);
      return h.clock.now();
    }
    await h.clock.advanceTo(h.clock.now() + 1_000);
  }
  throw new Error(`seat ${seat} never held the turn`);
}

describe('ENG-REACT-02: unscaled 4,000 ms windows, latest request wins, ascending publication', () => {
  it('ENG-REACT-02: a 4,000 ms window is not scaled by pauseScale 0.1; a request publishes at its own boundary', async () => {
    const h = buildHarness({ pauseScale: 0.1 });
    killSeats(h.game, aiSeatsOf(h.game));
    await reach(h, DISCUSSION_AT_SCALE_01);
    const opened = openedAt(h);
    expect(opened).toBe(DEFAULT_START_MS + DISCUSSION_AT_SCALE_01);
    const [first, second] = humanSeatsOf(h.game);
    if (first === undefined || second === undefined) throw new Error('two humans are needed');

    await h.clock.advanceTo(opened + 100);
    gesture(h, first, 'thumbs_up');
    await h.clock.advanceTo(opened + 3_999);
    expect(gesturesTo(h)).toEqual([]);
    await h.clock.advanceTo(opened + 4_000);
    expect(gesturesTo(h)).toEqual([expectedGesture(first, 'thumbs_up', opened + 4_000)]);

    // Contrast: a request made at the boundary belongs to the next window, which publishes at 8,000 ms.
    gesture(h, second, 'thumbs_down');
    await h.clock.advanceTo(opened + 8_000);
    expect(gesturesTo(h)).toEqual([
      expectedGesture(first, 'thumbs_up', opened + 4_000),
      expectedGesture(second, 'thumbs_down', opened + 8_000),
    ]);
  });

  it('ENG-REACT-02: one request per seat per window, the latest wins, and kept requests publish in ascending seat order', async () => {
    const h = buildHarness();
    killSeats(h.game, aiSeatsOf(h.game));
    await reach(h, DISCUSSION_AT);
    const opened = openedAt(h);
    const seats = humanSeatsOf(h.game);
    const low = seats[0];
    const high = seats[3];
    if (low === undefined || high === undefined) throw new Error('four humans are needed');

    await h.clock.advanceTo(opened + 1_000);
    // Arrival order is high, low, high, so neither arrival order nor the first request decides the output.
    gesture(h, high, 'thumbs_up');
    gesture(h, low, 'thumbs_up');
    gesture(h, high, 'thumbs_down');
    const first = await observeUntil(h, opened + WINDOW_MS);
    assertWindowBatched(first, opened, opened + TURN_MS);
    expect(first.map((publication) => publication.gesture)).toEqual([
      expectedGesture(low, 'thumbs_up', opened + WINDOW_MS),
      expectedGesture(high, 'thumbs_down', opened + WINDOW_MS),
    ]);

    // Contrast: the same seat counts again in the next window.
    await h.clock.advanceTo(opened + 5_000);
    gesture(h, high, 'thumbs_up');
    const second = await observeUntil(h, opened + 2 * WINDOW_MS);
    expect(second.map((publication) => publication.gesture)).toEqual([
      expectedGesture(high, 'thumbs_up', opened + 2 * WINDOW_MS),
    ]);
  });
});

describe('ENG-REACT-01: the deadline rule before the timer runs', () => {
  it('ENG-REACT-01: a request at deadline − 1 is accepted, and one at the deadline is rejected even before the timer runs', async () => {
    const h = buildHarness();
    killSeats(h.game, aiSeatsOf(h.game));
    await reach(h, DISCUSSION_AT);
    const opened = openedAt(h);
    const end = opened + TURN_MS;
    const [early, late] = humanSeatsOf(h.game);
    if (early === undefined || late === undefined) throw new Error('two humans are needed');

    await h.clock.advanceTo(end - 1);
    gesture(h, early, 'thumbs_up');
    // Lag: the clock reads the deadline, but the turn's own timer has not run yet.
    h.clock.setNowWithoutTimers(end);
    gesture(h, late, 'thumbs_down');
    expect(h.game.snapshot().turn?.open).toBe(true);
    expect(gesturesTo(h)).toEqual([]);

    await h.clock.drainDueTimers();
    // The partial bucket of [end − 2,000, end) publishes at the turn end, stamped with its nominal end.
    expect(gesturesTo(h)).toEqual([expectedGesture(early, 'thumbs_up', opened + 12_000)]);

    // Control: a naive variant that also keeps the request sent at the deadline fails the same check.
    const naive = [early, late].map((seat) => expectedGesture(seat, 'thumbs_up', opened + 12_000));
    expect(() => expectKeptSeats(naive, [early])).toThrow();
  });
});

describe('ENG-REACT-01: no gesture outside an open Segment', () => {
  it('ENG-REACT-01: a request sent while the final message awaits its verdict (reviewing) is ignored', async () => {
    const hold = createDelayHandle();
    const moderator = createScriptedModerator({ kind: 'delay', then: { kind: 'allow' }, handle: hold }).moderator;
    const h = buildHarness({ moderator });
    killSeats(h.game, aiSeatsOf(h.game));
    await reach(h, DISCUSSION_AT);
    const opened = openedAt(h);
    const end = opened + TURN_MS;
    const speaker = h.game.snapshot().turn?.speakerSeat;
    if (speaker === undefined || speaker === null) throw new Error('a turn is open');
    const others = humanSeatsOf(h.game).filter((seat) => seat !== speaker);
    const [other, third] = others;
    if (other === undefined || third === undefined) throw new Error('three humans are needed');

    await h.clock.advanceTo(opened + 1_000);
    say(h, speaker, 'hello');
    await h.clock.advanceTo(opened + 9_000);
    gesture(h, other, 'thumbs_up');
    await h.clock.advanceTo(end);
    expect(h.game.snapshot().reviewing).toBe(true);
    gesture(h, third, 'thumbs_down');

    await h.clock.advanceTo(end + 500);
    await hold.release();
    await settle();
    expect(h.game.snapshot().lastReveal?.text).toBe('hello');
    // Contrast: the request sent before the buzzer is kept; the reviewing request never appears.
    expect(gesturesTo(h)).toEqual([expectedGesture(other, 'thumbs_up', opened + 12_000)]);
  });

  it('ENG-REACT-01: no gesture is accepted during the status window or in blackout', async () => {
    // The first status window is the Day 2 morning. Day 1 and its blackout are 1,000 ms holds, so the window opens at
    // 15,000 ms and closes at 30,000 ms.
    const day = buildHarness({ config: { statusReports: true } });
    holdUntilDayTwo(day);
    await reach(day, 20_000);
    expect(day.game.phase).toBe('day_status_vote');
    expect(day.game.snapshot().dayNumber).toBe(2);
    gesture(day, humanSeatsOf(day.game)[0] ?? 0, 'thumbs_up');
    expect(await observeUntil(day, DEFAULT_START_MS + 40_000)).toEqual([]);
    expect(gesturesTo(day)).toEqual([]);

    const night = buildHarness({ config: { startWithDay: false } });
    await reach(night, 10_000);
    expect(night.game.phase).toBe('blackout');
    gesture(night, humanSeatsOf(night.game)[0] ?? 0, 'thumbs_up');
    expect(await observeUntil(night, DEFAULT_START_MS + 30_000)).toEqual([]);
    expect(gesturesTo(night)).toEqual([]);
  });

  it('ENG-REACT-01: a request from an eliminated player is ignored; a living player in the same window is kept', async () => {
    const h = buildHarness();
    const seats = humanSeatsOf(h.game);
    const dead = seats[1];
    const alive = seats[0];
    if (dead === undefined || alive === undefined) throw new Error('two humans are needed');
    killSeats(h.game, [...aiSeatsOf(h.game), dead]);
    await reach(h, DISCUSSION_AT);
    const opened = openedAt(h);

    await h.clock.advanceTo(opened + 1_000);
    gesture(h, dead, 'thumbs_down');
    gesture(h, alive, 'thumbs_up');
    const seen = await observeUntil(h, opened + WINDOW_MS);
    assertWindowBatched(seen, opened, opened + TURN_MS);
    expect(seen.map((publication) => publication.gesture)).toEqual([
      expectedGesture(alive, 'thumbs_up', opened + WINDOW_MS),
    ]);
  });
});

describe('ENG-REACT-03: the partial bucket flushes at the Segment end, before the reveal', () => {
  it('ENG-REACT-03: a 2,000 ms partial bucket publishes at the turn end with its nominal stamp, before the reveal', async () => {
    const h = buildHarness();
    killSeats(h.game, aiSeatsOf(h.game));
    await reach(h, DISCUSSION_AT);
    const opened = openedAt(h);
    const end = opened + TURN_MS;
    const speaker = h.game.snapshot().turn?.speakerSeat;
    if (speaker === undefined || speaker === null) throw new Error('a turn is open');
    const [a, b] = humanSeatsOf(h.game).filter((seat) => seat !== speaker);
    if (a === undefined || b === undefined) throw new Error('three humans are needed');

    await h.clock.advanceTo(opened + 1_000);
    say(h, speaker, 'hello');
    await h.clock.advanceTo(opened + 5_000);
    gesture(h, a, 'thumbs_down');
    const seen = await observeUntil(h, opened + 9_000);
    gesture(h, b, 'thumbs_up');
    seen.push(...(await observeUntil(h, end)));
    assertWindowBatched(seen, opened, end);
    expect(seen.map((publication) => publication.at)).toEqual([opened + WINDOW_MS * 2, end]);
    expect(seen.map((publication) => publication.gesture)).toEqual([
      expectedGesture(a, 'thumbs_down', opened + WINDOW_MS * 2),
      expectedGesture(b, 'thumbs_up', opened + WINDOW_MS * 3),
    ]);

    // The partial bucket is in the inbox before the reveal of the same turn.
    const types = h.host.messagesTo('h0').map((message) => message.t);
    expect(types.indexOf('reveal')).toBeGreaterThan(types.lastIndexOf('gesture'));
    expect(h.game.snapshot().lastReveal?.text).toBe('hello');
  });
});

describe('ENG-REACT-02: after lag, requests take the bucket that contains now', () => {
  it('ENG-REACT-02: after lag, a request is kept in the bucket containing now and is never backdated', async () => {
    const h = buildHarness();
    killSeats(h.game, aiSeatsOf(h.game));
    await reach(h, DISCUSSION_AT);
    const opened = openedAt(h);
    const [a, b] = humanSeatsOf(h.game);
    if (a === undefined || b === undefined) throw new Error('two humans are needed');

    await h.clock.advanceTo(opened + 1_000);
    gesture(h, a, 'thumbs_up');
    // Lag: the 4,000 ms boundary and the 8,000 ms boundary are overdue, but their timers have not run.
    h.clock.setNowWithoutTimers(opened + 9_000);
    gesture(h, b, 'thumbs_down');
    // The overdue bucket of `a` publishes at once, stamped with its own end. `b` is not in it.
    expect(gesturesTo(h)).toEqual([expectedGesture(a, 'thumbs_up', opened + WINDOW_MS)]);

    await h.clock.advanceTo(opened + TURN_MS);
    // `b` waits in the bucket that contains 9,000 ms, which is the partial bucket of [8,000, 10,000).
    expect(gesturesTo(h)).toEqual([
      expectedGesture(a, 'thumbs_up', opened + WINDOW_MS),
      expectedGesture(b, 'thumbs_down', opened + 3 * WINDOW_MS),
    ]);
  });
});

describe('ENG-REACT-01: the Day 1 ice breaker is a Segment too', () => {
  it('ENG-REACT-01: a gesture during an ice breaker turn is kept and published at its window boundary', async () => {
    const h = buildHarness({ config: { icebreaker: true } });
    killSeats(h.game, aiSeatsOf(h.game));
    await reach(h, DISCUSSION_AT);
    const opened = openedAt(h);
    expect(h.game.snapshot().turn?.endsAt).toBe(opened + TURN_MS);
    const seat = humanSeatsOf(h.game)[0];
    if (seat === undefined) throw new Error('a human is needed');

    await h.clock.advanceTo(opened + 1_000);
    gesture(h, seat, 'thumbs_up');
    const seen = await observeUntil(h, opened + WINDOW_MS);
    expect(seen.map((publication) => publication.gesture)).toEqual([
      expectedGesture(seat, 'thumbs_up', opened + WINDOW_MS),
    ]);
  });
});

/** Kills every human seat except the first one, and returns that seat. The AI seats stay alive. */
function keepOnlyFirstHuman(h: Harness): number {
  const [keep, ...rest] = humanSeatsOf(h.game);
  if (keep === undefined) throw new Error('a human is needed');
  killSeats(h.game, rest);
  return keep;
}

/** The open reaction call of `seat`. Throws when the seat has none, so a test fails instead of reading undefined. */
function holdFor(h: Harness, seat: number): Hold {
  const hold = h.holds.find((call) => call.seat === seat);
  if (hold === undefined) throw new Error(`seat ${seat} has no reaction call`);
  return hold;
}

describe('ENG-REACT-04: the 0.5 gate, the budget, and the context of a reaction call', () => {
  it('ENG-REACT-04: a draw below 0.5 starts one call per AI seat with the message, its speaker, and a 9,900 ms budget', async () => {
    const h = buildHarness({ config: { challenges: false } });
    h.gate.value = 0.49;
    const keep = keepOnlyFirstHuman(h);
    await reach(h, DISCUSSION_AT);
    const spokeAt = await speakWhenTurnComes(h, keep, 'hello');
    await h.clock.advanceTo(spokeAt + TURN_MS);
    expect(h.game.snapshot().lastReveal?.text).toBe('hello');

    expect(h.holds.map((call) => call.seat)).toEqual(aiSeatsOf(h.game));
    for (const call of h.holds) {
      expect(call.ctx).toMatchObject({
        phase: 'day_discussion',
        speaker: codenameOf(h.game, keep),
        message: 'hello',
      });
      // The next turn runs to 20,000 ms, so the budget is 10,000 − 100 ms of its opening.
      expect(call.budgetMs).toBe(9_900);
    }
  });

  it('ENG-REACT-04: a draw at 0.5 or above starts no call, and the seat stays considered for that message', async () => {
    const h = buildHarness();
    h.gate.value = 0.5;
    const keep = keepOnlyFirstHuman(h);
    await reach(h, DISCUSSION_AT);
    const spokeAt = await speakWhenTurnComes(h, keep, 'hello');
    await h.clock.advanceTo(spokeAt + TURN_MS);
    expect(h.holds).toEqual([]);

    // Contrast: a later window of the same message asks nobody again, even with a draw that would pass.
    h.gate.value = 0.1;
    await h.clock.advanceTo(spokeAt + TURN_MS + WINDOW_MS);
    expect(h.holds).toEqual([]);
  });

  it('ENG-REACT-04: the author of a message is never asked about it, and a passed message gets no call', async () => {
    const h = buildHarness({ aiText: 'hi', config: { challenges: false } });
    h.gate.value = 0.1;
    const keep = keepOnlyFirstHuman(h);
    await reach(h, DISCUSSION_AT);
    // The human passes, so its reveal has no text and must open no reaction window.
    for (let step = 0; step < 200 && h.game.snapshot().lastReveal?.text !== 'hi'; step += 1) {
      await h.clock.advanceTo(h.clock.now() + 1_000);
    }
    const reveal = h.game.snapshot().lastReveal;
    expect(reveal?.text).toBe('hi');
    expect(reveal?.seat).not.toBe(keep);
    const author = reveal?.seat ?? -1;
    expect(h.holds.map((call) => call.seat)).toEqual(aiSeatsOf(h.game).filter((seat) => seat !== author));
    expect(h.holds.every((call) => call.ctx.message === 'hi')).toBe(true);
  });
});

describe('ENG-AI-06 and ENG-REACT-04: no Audience, no reaction call; calls resume at the next window', () => {
  it('ENG-AI-06: with no Audience no reaction call starts, and calls resume at the next window once an Audience returns', async () => {
    const h = buildHarness({ config: { challenges: false } });
    h.gate.value = 0.1;
    const keep = keepOnlyFirstHuman(h);
    await reach(h, DISCUSSION_AT);
    // The message is queued while an Audience exists, so screening runs and the reveal can show the text.
    const spokeAt = await speakWhenTurnComes(h, keep, 'hello');
    for (const memberId of h.host.members()) {
      h.host.setConnected(memberId, false);
    }
    await h.clock.advanceTo(spokeAt + TURN_MS);
    expect(h.game.snapshot().lastReveal?.text).toBe('hello');
    expect(h.holds).toEqual([]);
    await h.clock.advanceTo(spokeAt + TURN_MS + 2_000);
    expect(h.holds).toEqual([]);

    for (const memberId of h.host.members()) {
      h.host.setConnected(memberId, true);
    }
    await h.clock.advanceTo(spokeAt + TURN_MS + WINDOW_MS);
    expect(h.holds.map((call) => call.seat)).toEqual(aiSeatsOf(h.game));
    // Contrast with the no-Audience window: the first window after it asks, with 5,900 ms left before the end.
    for (const call of h.holds) {
      expect(call.budgetMs).toBe(5_900);
    }
  });
});

describe('ENG-REACT-05: late replies are discarded, later-window replies enter', () => {
  it('ENG-REACT-05: a reply in a later window of the same Segment enters that bucket; one after the Segment end is discarded', async () => {
    const h = buildHarness({ config: { challenges: false } });
    h.gate.value = 0.1;
    const keep = keepOnlyFirstHuman(h);
    await reach(h, DISCUSSION_AT);
    const spokeAt = await speakWhenTurnComes(h, keep, 'hello');
    await h.clock.advanceTo(spokeAt + TURN_MS);
    const [first, second] = aiSeatsOf(h.game);
    if (first === undefined || second === undefined) throw new Error('two AI seats are needed');
    const turnStart = spokeAt + TURN_MS;

    await h.clock.advanceTo(turnStart + 5_000);
    holdFor(h, first).resolve({ kind: 'thumbs_down' });
    await settle();
    const seen = await observeUntil(h, turnStart + 2 * WINDOW_MS);
    expect(seen.map((publication) => publication.gesture)).toEqual([
      expectedGesture(first, 'thumbs_down', turnStart + 2 * WINDOW_MS),
    ]);

    // Lag: the Segment has ended by the clock, but its timer has not run. The reply is discarded.
    h.clock.setNowWithoutTimers(turnStart + TURN_MS);
    holdFor(h, second).resolve({ kind: 'thumbs_up' });
    await settle();
    await h.clock.advanceTo(turnStart + TURN_MS);
    expect(gesturesTo(h)).toEqual([expectedGesture(first, 'thumbs_down', turnStart + 2 * WINDOW_MS)]);
  });

  it('ENG-REACT-05: a reply after its reveal is superseded, or after its seat is eliminated, is discarded', async () => {
    const h = buildHarness({ config: { challenges: false } });
    h.gate.value = 0.1;
    const keep = keepOnlyFirstHuman(h);
    await reach(h, DISCUSSION_AT);
    const spokeAt = await speakWhenTurnComes(h, keep, 'hello');
    await h.clock.advanceTo(spokeAt + TURN_MS);
    const [first, second] = aiSeatsOf(h.game);
    if (first === undefined || second === undefined) throw new Error('two AI seats are needed');
    const turnStart = spokeAt + TURN_MS;

    // Superseded: a newer reveal expires the calls of the older one (bracket access to the reveal step).
    h['game']['advanceReveal']();
    holdFor(h, first).resolve({ kind: 'thumbs_up' });
    await settle();
    // Eliminated: the second seat dies while its call is open.
    killSeats(h.game, [second]);
    holdFor(h, second).resolve({ kind: 'thumbs_down' });
    await settle();
    expect(await observeUntil(h, turnStart + TURN_MS)).toEqual([]);
  });

  it('ENG-REACT-05: a reply after abort is discarded and publishes nothing', async () => {
    const h = buildHarness({ config: { challenges: false } });
    h.gate.value = 0.1;
    const keep = keepOnlyFirstHuman(h);
    await reach(h, DISCUSSION_AT);
    const spokeAt = await speakWhenTurnComes(h, keep, 'hello');
    await h.clock.advanceTo(spokeAt + TURN_MS);
    const [first] = aiSeatsOf(h.game);
    if (first === undefined) throw new Error('an AI seat is needed');
    const before = h.host.messagesTo('h0').length;

    h.game.abort();
    holdFor(h, first).resolve({ kind: 'thumbs_up' });
    await settle();
    expect(h.host.messagesTo('h0').length).toBe(before);
    expect(gesturesTo(h)).toEqual([]);
  });
});

describe('ENG-REACT-06: published gestures enter the Transcript', () => {
  it('ENG-REACT-06: a published thumbs-down line reaches the AI speak context; no thumbs-up line appears', async () => {
    const h = buildHarness();
    h.gate.value = 0.9;
    await reach(h, DISCUSSION_AT);
    const opened = openedAt(h);
    const seats = humanSeatsOf(h.game);
    const teller = seats[1];
    if (teller === undefined) throw new Error('a human is needed');
    await h.clock.advanceTo(opened + 1_000);
    gesture(h, teller, 'thumbs_down');
    await h.clock.advanceTo(opened + 2 * 6 * TURN_MS);

    const speakContexts = aiSeatsOf(h.game).flatMap((seat) =>
      (h.brains.get(seat)?.calls ?? []).filter((call) => call.method === 'speak').map((call) => call.ctx),
    );
    const line = `  ${codenameOf(h.game, teller)} gave thumbs down.`;
    expect(speakContexts.some((ctx) => ctx.transcript.includes(line))).toBe(true);
    expect(speakContexts.some((ctx) => ctx.transcript.includes('gave thumbs up.'))).toBe(false);
  });
});

describe('ENG-TEST-10 control: the batching check rejects a publisher that sends each gesture at once', () => {
  it('a harness that publishes each gesture at its request time fails the same batching assertion; the boundary version passes', () => {
    const opened = DEFAULT_START_MS + DISCUSSION_AT;
    const end = opened + TURN_MS;
    const immediate: Publication[] = [{ at: opened + 1_500, gesture: expectedGesture(0, 'thumbs_up', opened + 1_500) }];
    expect(() => assertWindowBatched(immediate, opened, end)).toThrow();

    const batched: Publication[] = [{ at: opened + WINDOW_MS, gesture: expectedGesture(0, 'thumbs_up', opened + WINDOW_MS) }];
    expect(() => assertWindowBatched(batched, opened, end)).not.toThrow();
  });
});
