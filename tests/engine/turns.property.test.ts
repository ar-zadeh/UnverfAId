// Speech latency masking (02-rules-engine task 8.3, Property 9). Covers ENG-TURN-02, ENG-TURN-03, ENG-SCR-03,
// ENG-LIFE-08, ENG-TEST-04, and ENG-TEST-10.
//
// Feature: 02-rules-engine, Property 9: Speech latency masking
//
// For one speaking turn, the same final text is delivered at different times: a human sends it at a generated
// offset, or an AI's Brain answers after a generated delay. The trace delivered to every member except the
// speaker (each message with its fake-clock time, including the reveal's time and text and every public push)
// must be identical across the delivery times. Only the speaker's own view may differ. A verdict still out at
// the buzzer enters reviewing, and that case is checked separately against the original screening deadline,
// which starts at the send and never moves with the turn end.
//
// Offline and deterministic: a fake clock, a recording host wrapped by a timestamping layer built in this file,
// a scripted Brain, the allow-all Moderator or a deferred one, and fast-check with fixed seeds. No Math.random
// and no Date.now. The failing control is a test-local host wrapper that reveals early on a fast send. The same
// comparison that passes the honest runs must reject it.

import fc from 'fast-check';
import { isDeepStrictEqual } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import type { Moderator } from '../../src/server/agents/contract.js';
import type { Game } from '../../src/server/game.js';
import type { PublicState, Reveal, ServerMessage } from '../../src/shared/protocol.js';
import { MAX_SEED, MIN_SEED } from '../../src/shared/random.js';
import { withModeratorDouble } from '../helpers/engine-doubles.js';
import { settle, type FakeClock } from '../helpers/fake-clock.js';
import { allowAllModerator, createGame, type GameDriver } from '../helpers/game-driver.js';
import type { RecordingHost } from '../helpers/recording-host.js';
import { scriptedBrainFactory } from '../helpers/scripted-brain.js';
import { createDriverRegistry, humanSeatsOf, killSeats, lastPubOf, nth } from '../helpers/engine-fixtures.js';
import { traceDifferences, type TimedSend } from '../helpers/engine-oracles.js';

/** A speaking turn of `turnSeconds` 30 (ENG-TURN-01). */
const TURN_MS = 30_000;
/** The screening timeout (build/06 section 1). Its clock starts when the screening starts (ENG-SCR-06). */
const SCREEN_MS = 30_000;
/** The AI speak budget leaves min(2,000 ms, 10 % of the turn) before the buzzer (ENG-TURN-07). */
const SPEAK_MARGIN_MS = 2_000;
/** The latest AI answer that still arrives inside its call deadline: TURN_MS minus the margin, minus 1 ms. */
const AI_MAX_DELAY_MS = TURN_MS - SPEAK_MARGIN_MS - 1;
/** The control counts a send as fast when it arrives in the first half of the turn. */
const FAST_BEFORE_MS = 15_000;
/** Property run count (ENG-TEST-10) and the fixed fast-check seed (ENG-TEST-04). */
const RUNS = 100;
const SEED = 20_260_612;
/** Property tests run many games, so each gets more time than Vitest's default. */
const PROPERTY_TIMEOUT_MS = 600_000;
/** An earlier explicit send that the final send replaces. It never reaches a reveal. */
const EARLIER_TEXT = 'An earlier draft';

/** Notice texts (build/03 section 18, build/06 section 4). The same literals the engine tests use. */
const SENT = 'Sent. The table sees it when your turn ends, and you can still edit it until then.';
const TOO_LATE = 'Too late: your turn is over.';
const UNVERIFIED =
  'The Narrator struck your message. The Narrator could not verify this message before the deadline. Please try again on your next turn.';

type SpeakerKind = 'human' | 'ai';

/** A table the generator may produce. Both modes keep the human and AI counts legal (validateTable). */
interface Table {
  readonly mode: 'ai' | 'humans';
  readonly humans: number;
  readonly ais: number;
  readonly seed: number;
}

/** A final text as sent, and the text the table sees after cleaning (normaliseTyping: punctuation out, then lowercase; build/03 section 7.3). */
interface Pool {
  readonly sent: string;
  readonly shown: string;
}

const POOL: readonly Pool[] = [
  { sent: 'Hello there', shown: 'hello there' },
  { sent: 'Hello, there!', shown: 'hello there' },
  { sent: "Can't stop", shown: 'cant stop' },
  { sent: 'Line two.', shown: 'line two.' },
];

/** A reveal as one member received it, with the time of its send. */
interface RevealSend {
  readonly at: number;
  readonly memberId: string;
  readonly reveal: Reveal;
}

/** A turn opened in a fresh Game, with every outbound message timestamped from the start. */
interface OpenedTurn {
  readonly driver: GameDriver;
  readonly sends: TimedSend[];
  readonly seat: number;
  readonly speakerId: string | null;
  readonly openedAt: number;
}

interface OpenOptions {
  readonly table: Table;
  readonly speaker: SpeakerKind;
  readonly pool: Pool;
  /** AI speaker only: the delay before its Brain answers. */
  readonly brainDelayMs?: number;
  readonly moderator?: Moderator;
  /** Control only: the test-local early reveal is installed for sends in the turn's first `fastBefore` ms. */
  readonly fastBefore?: number;
  /** Whether Day 1 opens with the ice breaker. Default true, as in the game. Honest plays set it false. */
  readonly icebreaker?: boolean;
}

/** What one honest play observed. `others` is the trace to every member except the speaker. */
interface Play {
  readonly seat: number;
  readonly speakerId: string | null;
  readonly openedAt: number;
  readonly memberCount: number;
  readonly others: TimedSend[];
  readonly own: TimedSend[];
}

/** What one reviewing play observed. */
interface ReviewPlay {
  readonly seat: number;
  readonly openedAt: number;
  readonly memberIds: readonly string[];
  readonly reviewingAtBuzzer: boolean;
  readonly revealsBeforeVerdict: number;
  readonly reviewingAfter: boolean;
  readonly reveals: readonly RevealSend[];
  readonly speakerNotices: readonly string[];
}

const drivers = createDriverRegistry();

afterEach(() => {
  drivers.abortAll();
});

/** Marks the given seats dead in the private table. The Game reads `alive` from that record. */

/** The reveals of a trace, in send order. */
function revealsIn(sends: readonly TimedSend[]): RevealSend[] {
  const out: RevealSend[] = [];
  for (const send of sends) {
    if (send.message.t === 'reveal') {
      out.push({ at: send.at, memberId: send.memberId, reveal: send.message.reveal });
    }
  }
  return out;
}

/**
 * The latency-masking check (Property 9). It throws when the two traces to the non-speakers differ anywhere, so
 * the honest runs must pass it and the failing control must not.
 */
function assertLatencyMasked(base: readonly TimedSend[], other: readonly TimedSend[]): void {
  const differences = traceDifferences(base, other);
  if (differences.length > 0) {
    throw new Error(`latency leaks into the trace:\n${differences.join('\n')}`);
  }
}

/**
 * The failing control: a test-local wrapper that reveals early on a fast send. It replaces the turn's wait so
 * that, when an explicit send arrives in the first `fastBefore` ms of the turn, the wait resolves at once. The
 * buzzer then closes input and reveals at the send time instead of `turnEndsAt`. The original wait stays
 * registered, so `abort()` still cancels it. Nothing here runs in the honest path.
 */
function installEarlyReveal(driver: GameDriver, fastBefore: number): void {
  const game = driver.game;
  const waitUntil = game['waitUntil'].bind(game);
  const queue = game['queue'].bind(game);
  let release: (() => void) | null = null;
  game['waitUntil'] = (deadlineAt: number): Promise<void> => {
    const turn = game.snapshot().turn;
    if (turn === null || turn.endsAt !== deadlineAt) {
      return waitUntil(deadlineAt);
    }
    return new Promise<void>((resolve, reject) => {
      release = (): void => resolve();
      waitUntil(deadlineAt).then(resolve, reject);
    });
  };
  game['queue'] = (run, text, source) => {
    queue(run, text, source);
    const turn = game.snapshot().turn;
    if (source === 'explicit' && turn !== null && driver.clock.now() < turn.endsAt - TURN_MS + fastBefore) {
      release?.();
    }
  };
}

/**
 * Builds one Game, starts it, and advances to the first discussion turn. Every outbound send is timestamped by a
 * wrapper around the recording host's `send`, installed before the Game runs. The speaker is the first speaker of
 * the day, read from the snapshot. A human speaker kills every AI. An AI speaker kills every human and every AI but
 * the lowest-seated one, so that AI is the only living speaker and its turn is the first one.
 */
async function openFirstTurn(options: OpenOptions): Promise<OpenedTurn> {
  const world: { clock: FakeClock | null } = { clock: null };
  const brainDelay = options.brainDelayMs ?? 0;
  const brains = scriptedBrainFactory({
    behaviors: {
      speak: () =>
        new Promise<{ text: string }>((resolve) => {
          if (world.clock === null) {
            throw new Error('the clock is not ready');
          }
          world.clock.after(brainDelay, () => resolve({ text: options.pool.sent }));
        }),
    },
  });
  const driver = drivers.track(
    createGame({
      mode: options.table.mode,
      humans: options.table.humans,
      ais: options.table.ais,
      seed: options.table.seed,
      brain: brains.factory,
      moderator: options.moderator,
      config: { icebreaker: options.icebreaker ?? true },
    }),
  );
  world.clock = driver.clock;

  if (options.speaker === 'human') {
    killSeats(driver.game, driver.aiSeats);
  } else {
    const keep = nth(driver.aiSeats, 0);
    killSeats(driver.game, [...humanSeatsOf(driver.game), ...driver.aiSeats.filter((seat) => seat !== keep)]);
  }

  const sends: TimedSend[] = [];
  const host = driver.host;
  const sendInner = host.send.bind(host);
  host.send = (memberId, message) => {
    sendInner(memberId, message);
    sends.push({ at: driver.clock.now(), memberId, message });
  };
  if (options.fastBefore !== undefined) {
    installEarlyReveal(driver, options.fastBefore);
  }

  void driver.run();
  await driver.advanceToPhase('day_discussion');
  await settle();

  const turn = driver.game.snapshot().turn;
  if (turn === null) {
    throw new Error('the first discussion turn did not open');
  }
  const seat = turn.speakerSeat;
  const record = driver.game.snapshot().seats.find((candidate) => candidate.seat === seat);
  if (record === undefined || record.isAI !== (options.speaker === 'ai')) {
    throw new Error(`the first speaker of the day is not a ${options.speaker}`);
  }
  const openedAt = turn.endsAt - TURN_MS;
  if (driver.clock.now() !== openedAt) {
    throw new Error(`the turn opened at ${openedAt}, but the clock reads ${driver.clock.now()}`);
  }
  return { driver, sends, seat, speakerId: driver.humanBySeat.get(seat) ?? null, openedAt };
}

/**
 * One honest play. A human sends the final text at `delivery` ms into the turn (after an optional earlier send at
 * `early`). An AI's Brain answers after `delivery` ms. The clock then runs past the buzzer and one turn beyond it,
 * so every timer of the turn has fired before the Game is aborted.
 */
async function playHonest(
  table: Table,
  speaker: SpeakerKind,
  pool: Pool,
  delivery: number,
  early: number | null,
  fastBefore?: number,
): Promise<Play> {
  const opened = await openFirstTurn({
    table,
    speaker,
    pool,
    brainDelayMs: speaker === 'ai' ? delivery : undefined,
    fastBefore,
    icebreaker: false,
  });
  const { driver, seat, openedAt, sends, speakerId } = opened;
  if (speaker === 'human') {
    if (early !== null) {
      await driver.clock.advanceTo(openedAt + early);
      driver.sendAs(seat, { t: 'say', text: EARLIER_TEXT });
      await settle();
    }
    await driver.clock.advanceTo(openedAt + delivery);
    driver.sendAs(seat, { t: 'say', text: pool.sent });
    await settle();
  }
  await driver.clock.advanceTo(openedAt + TURN_MS);
  await settle();
  await driver.clock.advanceTo(openedAt + TURN_MS + 1_000);
  await settle();

  driver.game.abort();
  expect(driver.clock.pendingCount()).toBe(0);
  return {
    seat,
    speakerId,
    openedAt,
    memberCount: table.humans,
    others: sends.filter((send) => send.memberId !== speakerId),
    own: sends.filter((send) => send.memberId === speakerId),
  };
}

/**
 * Checks what an honest play delivered: every non-speaker gets exactly one reveal at the turn's end, with the
 * cleaned text and no strike; no non-speaker gets a private submission (`submitted` or `sentText`) or a notice
 * during the turn; and the speaker's own reveal is at the same turn end.
 */
function expectDelivered(play: Play, pool: Pool, table: Table, speaker: SpeakerKind): void {
  const turnEnd = play.openedAt + TURN_MS;
  const expected: Reveal = {
    seat: play.seat,
    text: pool.shown,
    blocked: false,
    passed: false,
    pointAt: null,
    at: turnEnd,
  };
  const reveals = revealsIn(play.others);
  expect(reveals.length).toBeGreaterThan(0);
  expect(reveals).toHaveLength(play.memberCount - (play.speakerId === null ? 0 : 1));
  for (const reveal of reveals) {
    expect(reveal.at).toBe(turnEnd);
    expect(reveal.reveal).toEqual(expected);
  }
  for (const send of play.others) {
    if (send.message.t === 'state') {
      expect(send.message.priv.submitted).toBe(false);
      expect(send.message.priv.sentText).toBeNull();
    }
    if (send.at >= play.openedAt && send.at <= turnEnd) {
      expect(send.message.t).not.toBe('notice');
    }
  }
  if (speaker === 'human') {
    expect(revealsIn(play.own)).toEqual([{ at: turnEnd, memberId: play.speakerId ?? '', reveal: expected }]);
  }
  expect(play.memberCount).toBe(table.humans);
}

/**
 * One reviewing play for a human speaker. The verdict is held by a deferred Moderator, and the test releases it at
 * `verdictAt` ms into the turn. The send is at `sendAt` ms, so the screening deadline is `sendAt + 30,000` ms.
 */
async function playReviewing(table: Table, pool: Pool, sendAt: number, verdictAt: number): Promise<ReviewPlay> {
  const held = withModeratorDouble(allowAllModerator(), { kind: 'deferred' });
  const opened = await openFirstTurn({ table, speaker: 'human', pool, moderator: held.moderator });
  const { driver, seat, openedAt, speakerId } = opened;
  if (speakerId === null) {
    throw new Error('the first speaker has no human id');
  }
  const host = driver.host;

  await driver.clock.advanceTo(openedAt + sendAt);
  driver.sendAs(seat, { t: 'say', text: pool.sent });
  await settle();
  const screen = nth(held.held, 0);

  // The buzzer passes while the verdict is still out. Input closes on time, and the table is reviewing.
  await driver.clock.advanceTo(openedAt + TURN_MS);
  await settle();
  const reviewingAtBuzzer = lastPubOf(host, speakerId).reviewing;
  const revealsBeforeVerdict = host.messagesTo(speakerId, 'reveal').length;
  driver.sendAs(seat, { t: 'say', text: 'After the buzzer' });
  await settle();

  const deadline = openedAt + sendAt + SCREEN_MS;
  const verdictTime = openedAt + verdictAt;
  if (verdictTime < deadline) {
    await driver.clock.advanceTo(verdictTime);
    screen.resolve({ allowed: true });
  } else {
    // The deadline fires first. The late verdict is resolved afterwards, and it must change nothing.
    await driver.clock.advanceTo(deadline);
    await driver.clock.advanceTo(verdictTime);
    screen.resolve({ allowed: true });
  }
  await settle();

  const reviewingAfter = lastPubOf(host, speakerId).reviewing;
  const memberIds = host.members();
  const reveals = revealsIn(opened.sends);
  const speakerNotices = host
    .messagesTo(speakerId, 'notice')
    .slice(1)
    .map((message) => message.text);

  driver.game.abort();
  expect(driver.clock.pendingCount()).toBe(0);
  return { seat, openedAt, memberIds, reviewingAtBuzzer, revealsBeforeVerdict, reviewingAfter, reveals, speakerNotices };
}

/** Expected outcome of a reviewing play. The reveal is at the earlier of the verdict and the original deadline. */
function expectReviewOutcome(play: ReviewPlay, pool: Pool, sendAt: number, verdictAt: number): void {
  const deadline = play.openedAt + sendAt + SCREEN_MS;
  const verdictTime = play.openedAt + verdictAt;
  const usesVerdict = verdictTime < deadline;
  const at = Math.min(verdictTime, deadline);
  const expected: Reveal = usesVerdict
    ? { seat: play.seat, text: pool.shown, blocked: false, passed: false, pointAt: null, at }
    : { seat: play.seat, text: null, blocked: true, passed: false, pointAt: null, at };

  expect(play.reviewingAtBuzzer).toBe(true);
  expect(play.revealsBeforeVerdict).toBe(0);
  expect(play.reveals).toHaveLength(play.memberIds.length);
  for (const memberId of play.memberIds) {
    const own = play.reveals.filter((reveal) => reveal.memberId === memberId);
    expect(own).toEqual([{ at, memberId, reveal: expected }]);
  }
  expect(play.speakerNotices).toEqual(usesVerdict ? [SENT, TOO_LATE] : [SENT, TOO_LATE, UNVERIFIED]);
  expect(play.reviewingAfter).toBe(false);
}

// ---------------------------------------------------------------------------
// Generators (independent of the engine; ranges come from the brief and the requirements)
// ---------------------------------------------------------------------------

/** A mode 'ai' table: humans outnumber the AI, and the total is 4 to 16 (validateTable). */
const aiModeTable = fc.integer({ min: 3, max: 6 }).chain((humans) =>
  fc.integer({ min: Math.max(1, 4 - humans), max: humans - 1 }).map((ais) => ({ mode: 'ai' as const, humans, ais })),
);

/** A mode 'humans' table: the AI outnumber the humans, and the total is 4 to 16 (validateTable). */
const humansModeTable = fc.integer({ min: 3, max: 6 }).chain((ais) =>
  fc.integer({ min: Math.max(1, 4 - ais), max: ais - 1 }).map((humans) => ({ mode: 'humans' as const, humans, ais })),
);

const tableArb: fc.Arbitrary<Table> = fc
  .tuple(fc.oneof(aiModeTable, humansModeTable), fc.integer({ min: MIN_SEED, max: MAX_SEED }))
  .map(([shape, seed]) => ({ ...shape, seed }));

/** A table with at least two humans, so the trace has a non-speaker human to observe (the human-speaker cases). */
const observedTableArb: fc.Arbitrary<Table> = tableArb.filter((table) => table.humans >= 2);

const poolArb: fc.Arbitrary<Pool> = fc.constantFrom(...POOL);

interface HonestScenario {
  readonly speaker: SpeakerKind;
  readonly table: Table;
  readonly pool: Pool;
  /** Human only: an earlier explicit send, kept only when it comes before every delivery. */
  readonly early: number | null;
  /** Human: ms into the turn of the final send. AI: ms before its Brain answers. Two or three per case. */
  readonly deliveries: number[];
}

const honestHumanArb: fc.Arbitrary<HonestScenario> = fc
  .record({
    table: observedTableArb,
    pool: poolArb,
    early: fc.option(fc.integer({ min: 0, max: TURN_MS - 2 }), { nil: null }),
    deliveries: fc.array(fc.integer({ min: 0, max: TURN_MS - 1 }), { minLength: 2, maxLength: 3 }),
  })
  .map((scenario) => ({ ...scenario, speaker: 'human' as const }));

const honestAiArb: fc.Arbitrary<HonestScenario> = fc
  .record({
    table: tableArb,
    pool: poolArb,
    deliveries: fc.array(fc.integer({ min: 0, max: AI_MAX_DELAY_MS }), { minLength: 2, maxLength: 3 }),
  })
  .map((scenario) => ({ ...scenario, speaker: 'ai' as const, early: null }));

const honestArb: fc.Arbitrary<HonestScenario> = fc.oneof(honestHumanArb, honestAiArb);

/** A reviewing case: the send, and a verdict that arrives during reviewing or after the deadline. */
interface ReviewScenario {
  readonly table: Table;
  readonly pool: Pool;
  readonly sendAt: number;
  readonly verdictAt: number;
}

const reviewArb: fc.Arbitrary<ReviewScenario> = fc
  .record({
    table: tableArb,
    pool: poolArb,
    sendAt: fc.integer({ min: 1, max: TURN_MS - 1 }),
  })
  .chain((base) =>
    fc
      .integer({ min: TURN_MS, max: base.sendAt + SCREEN_MS + 2_000 })
      .map((verdictAt) => ({ ...base, verdictAt })),
  );

/** The control case: a fast and a slow delivery of the same human send. */
const controlArb = fc.record({
  table: observedTableArb,
  pool: poolArb,
  fast: fc.integer({ min: 0, max: FAST_BEFORE_MS - 1 }),
  slow: fc.integer({ min: FAST_BEFORE_MS, max: TURN_MS - 1 }),
});

const FIXED_TABLE: Table = { mode: 'ai', humans: 4, ais: 2, seed: 301 };
const FIXED_POOL: Pool = { sent: 'Hello there', shown: 'hello there' };

describe('Property 9: Speech latency masking', () => {
  it('ENG-TURN-02 ENG-TURN-03 ENG-LIFE-08 ENG-TEST-04: for generated delivery times of the same final text, the trace to every non-speaker is identical', async () => {
    await fc.assert(
      fc.asyncProperty(honestArb, async (scenario) => {
        // An earlier send is kept only when it comes before every delivery, so it is the same in every run.
        const earliest = Math.min(...scenario.deliveries);
        const early =
          scenario.speaker === 'human' && scenario.early !== null && scenario.early < earliest ? scenario.early : null;

        const plays: Play[] = [];
        for (const delivery of scenario.deliveries) {
          plays.push(await playHonest(scenario.table, scenario.speaker, scenario.pool, delivery, early));
        }
        const base = nth(plays, 0);
        expectDelivered(base, scenario.pool, scenario.table, scenario.speaker);
        for (const other of plays.slice(1)) {
          expectDelivered(other, scenario.pool, scenario.table, scenario.speaker);
          assertLatencyMasked(base.others, other.others);
        }
      }),
      { numRuns: RUNS, seed: SEED },
    );
  }, PROPERTY_TIMEOUT_MS);

  it('ENG-TURN-02 ENG-TEST-10 control: a test-local host that reveals early on a fast send is rejected by the same trace check', async () => {
    await fc.assert(
      fc.asyncProperty(controlArb, async (scenario) => {
        const honestFast = await playHonest(scenario.table, 'human', scenario.pool, scenario.fast, null);
        const honestSlow = await playHonest(scenario.table, 'human', scenario.pool, scenario.slow, null);
        assertLatencyMasked(honestFast.others, honestSlow.others);

        const controlFast = await playHonest(
          scenario.table,
          'human',
          scenario.pool,
          scenario.fast,
          null,
          FAST_BEFORE_MS,
        );
        const controlSlow = await playHonest(
          scenario.table,
          'human',
          scenario.pool,
          scenario.slow,
          null,
          FAST_BEFORE_MS,
        );
        // The early reveal happened: every non-speaker got the first turn's reveal at the fast send, not at the turn end.
        const earlyAts = [
          ...new Set(
            revealsIn(controlFast.others)
              .filter((reveal) => reveal.reveal.seat === controlFast.seat)
              .map((reveal) => reveal.at),
          ),
        ];
        expect(earlyAts).toEqual([controlFast.openedAt + scenario.fast]);
        // The same check that passes the honest pair rejects the control.
        expect(() => assertLatencyMasked(controlFast.others, controlSlow.others)).toThrow(/latency leaks/);
      }),
      { numRuns: RUNS, seed: SEED },
    );
  }, PROPERTY_TIMEOUT_MS);

  it('ENG-SCR-03 ENG-TURN-02 ENG-TEST-04: a verdict still out at the buzzer is revealed at the earlier of the verdict and the send-anchored deadline', async () => {
    await fc.assert(
      fc.asyncProperty(reviewArb, async (scenario) => {
        const play = await playReviewing(scenario.table, scenario.pool, scenario.sendAt, scenario.verdictAt);
        expectReviewOutcome(play, scenario.pool, scenario.sendAt, scenario.verdictAt);
      }),
      { numRuns: RUNS, seed: SEED },
    );
  }, PROPERTY_TIMEOUT_MS);

  it('ENG-SCR-03 ENG-SCR-06 contrast: a verdict one millisecond before the deadline is used, and the reveal is at that verdict', async () => {
    // The send is at +1,000 ms, so the deadline is +31,000 ms. The verdict at +30,999 ms is in time.
    const play = await playReviewing(FIXED_TABLE, FIXED_POOL, 1_000, 30_999);
    expectReviewOutcome(play, FIXED_POOL, 1_000, 30_999);
    expect(play.speakerNotices).toEqual([SENT, TOO_LATE]);
  });

  it('ENG-SCR-03 ENG-SCR-06 ENG-SCR-08: a verdict at the deadline is too late, so the message is struck as unverified at the deadline', async () => {
    const play = await playReviewing(FIXED_TABLE, FIXED_POOL, 1_000, 31_000);
    expectReviewOutcome(play, FIXED_POOL, 1_000, 31_000);
    expect(play.speakerNotices).toEqual([SENT, TOO_LATE, UNVERIFIED]);
  });
});
