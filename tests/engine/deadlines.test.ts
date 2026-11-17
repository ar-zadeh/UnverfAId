// Deadlines and clock lag (02-rules-engine task 12.7). Covers ENG-SVC-02 (the Deadline_Rule), ENG-LIFE-11 (absolute round
// ends), ENG-TEST-01, ENG-TEST-04, ENG-TEST-07, ENG-TEST-10, and ENG-SVC-03 (fixed pauses scale, player clocks do not).
// Property 10: an action at deadline − 1 is accepted and at the deadline rejected, whether or not the timer ran.
// Property 19: under forward clock jumps, deadlines never move and late inputs never act.
// fast-check runs use 100 cases and a fixed seed. Offline, fake clock, seeded rng. No Math.random and no Date.now.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { GameConfig, SnapshotSeat } from '../../src/shared/protocol.js';
import { cappedClock } from '../helpers/engine-controls.js';
import { createFakeClock, settle } from '../helpers/fake-clock.js';
import { createGame, DEFAULT_START_MS, type GameDriver } from '../helpers/game-driver.js';
import { aiSeatRecordsOf, humanSeatRecordsOf, killSeats, lastPubOf, noticeTexts, QUIET_CONFIG, privateOf, quietBrainFactory, seatsWithRole } from '../helpers/engine-fixtures.js';

/** Runs of each fast-check property. */
const RUNS = 100;

/** The fixed fast-check seed. */
const SEED = 20240617;

/** The timeout of one property, in milliseconds. */
const TIMEOUT_MS = 600_000;

/** The human id of a seat. Throws for an AI seat. */
function idOf(seat: SnapshotSeat | undefined): string {
  if (seat?.humanId === null || seat === undefined) {
    throw new Error('expected a human seat');
  }
  return seat.humanId ?? '';
}

/** Steps the clock by one second until a human holds the speaking turn. */
async function humanTurn(driver: GameDriver): Promise<SnapshotSeat> {
  const humans = new Set(humanSeatRecordsOf(driver.game).map((seat) => seat.seat));
  await settle();
  for (let step = 0; step < 5_000; step += 1) {
    const speaker = driver.game.snapshot().turn?.speakerSeat;
    if (speaker !== undefined && humans.has(speaker)) {
      return driver.game.snapshot().seats[speaker] as SnapshotSeat;
    }
    await driver.clock.advance(1_000);
  }
  throw new Error('no human turn was reached');
}

/** The windows Property 10 covers. */
type Window = 'status' | 'accuse' | 'blackout' | 'turn' | 'vote' | 'challenge_call' | 'challenge_grant' | 'segment';

/** Four humans, no living AI, 10 s turns, challenges on: the table of challenge.test.ts. The Game is not started. */
function challengeTable(seed: number): GameDriver {
  const driver = createGame({
    mode: 'ai',
    humans: 4,
    ais: 2,
    seed,
    brain: quietBrainFactory(),
    config: { icebreaker: false, turnSeconds: 10, discussionRounds: 1, challengeSeconds: 10 },
  });
  killSeats(driver.game, [...driver.aiSeats]);
  return driver;
}

/** Starts a challenge table, lets the first speaker say a line, and steps to the call that follows its reveal. */
async function openCall(seed: number): Promise<{ driver: GameDriver; holder: number; others: number[] }> {
  const driver = challengeTable(seed);
  void driver.run();
  await driver.advanceToPhase('day_discussion');
  const holder = driver.game.snapshot().turn?.speakerSeat ?? -1;
  const turnEnd = driver.game.snapshot().turn?.endsAt ?? -1;
  driver.sendAs(holder, { t: 'say', text: 'Hello there' });
  await driver.clock.advanceTo(turnEnd);
  await settle();
  const others = humanSeatRecordsOf(driver.game)
    .map((seat) => seat.seat)
    .filter((seat) => seat !== holder);
  return { driver, holder, others };
}

/**
 * Runs one window of Property 10 and returns whether both boundary cases behaved: accepted at `deadline − 1`, and rejected at
 * `deadline`, with the timer callback still pending (so only the Deadline_Rule can refuse the action). With `lateClock` the
 * Game reads a clock that never passes `deadline − 1` (the failing control of ENG-TEST-07), which makes a late action
 * accepted. Only the status window supports it.
 */
async function boundaryHolds(window: Window, seed: number, lateClock = false): Promise<boolean> {
  if (window === 'challenge_call') {
    const { driver, others } = await openCall(seed);
    const [first, second] = others;
    const deadline = driver.game.snapshot().challenge?.endsAt ?? -1;
    driver.clock.setNowWithoutTimers(deadline - 1);
    driver.sendAs(first ?? -1, { t: 'challenge', raised: true });
    driver.clock.setNowWithoutTimers(deadline);
    driver.sendAs(second ?? -1, { t: 'challenge', raised: true });
    await driver.clock.drainDueTimers();
    await settle();
    // One accepted hand means the challenger answers at once for challengeSeconds (10 s). The late second hand would have
    // made two hands and opened a grant window, with no answering turn.
    const turn = driver.game.snapshot().turn;
    return turn?.speakerSeat === first && turn?.endsAt === deadline + 10_000;
  }
  if (window === 'challenge_grant') {
    const { driver, holder, others } = await openCall(seed);
    const [first, second] = others;
    driver.sendAs(first ?? -1, { t: 'challenge', raised: true });
    driver.sendAs(second ?? -1, { t: 'challenge', raised: true });
    await driver.clock.advanceTo(driver.game.snapshot().challenge?.endsAt ?? -1);
    await settle();
    const deadline = driver.game.snapshot().challenge?.endsAt ?? -1;
    driver.clock.setNowWithoutTimers(deadline - 1);
    driver.sendAs(holder, { t: 'grant', seat: first ?? null });
    driver.clock.setNowWithoutTimers(deadline);
    driver.sendAs(holder, { t: 'grant', seat: second ?? null });
    await driver.clock.drainDueTimers();
    await settle();
    return driver.game.snapshot().turn?.speakerSeat === first;
  }
  if (window === 'segment') {
    const driver = challengeTable(seed);
    void driver.run();
    await driver.advanceToPhase('day_discussion');
    const speaker = driver.game.snapshot().turn?.speakerSeat ?? -1;
    const deadline = driver.game.snapshot().turn?.endsAt ?? -1;
    const [first, second] = humanSeatRecordsOf(driver.game)
      .map((seat) => seat.seat)
      .filter((seat) => seat !== speaker);
    driver.clock.setNowWithoutTimers(deadline - 1);
    driver.sendAs(first ?? -1, { t: 'gesture', kind: 'thumbs_up' });
    driver.clock.setNowWithoutTimers(deadline);
    driver.sendAs(second ?? -1, { t: 'gesture', kind: 'thumbs_up' });
    await driver.clock.drainDueTimers();
    await settle();
    const seen = driver.host.messagesTo(driver.humanBySeat.get(speaker) ?? '', 'gesture').map((message) => message.gesture.fromSeat);
    return JSON.stringify(seen) === JSON.stringify([first]);
  }
  if (window === 'status' || window === 'accuse') {
    let cap: number | null = null;
    const driver = createGame({
      mode: 'humans',
      humans: 3,
      ais: 5,
      seed,
      brain: quietBrainFactory(),
      config: { ...QUIET_CONFIG, startWithDay: true, statusReports: window === 'status' },
      ...(lateClock ? { clock: cappedClock(createFakeClock(DEFAULT_START_MS), () => cap) } : {}),
    });
    const humans = humanSeatRecordsOf(driver.game);
    void driver.run();
    await driver.advanceToPhase(window === 'status' ? 'day_status_vote' : 'day_accuse');
    const deadline = driver.game.snapshot().phaseEndsAt ?? -1;
    const [first, second] = humans;
    const target = aiSeatRecordsOf(driver.game)[0]?.seat ?? -1;
    driver.clock.setNowWithoutTimers(deadline - 1);
    if (window === 'status') {
      driver.sendAs(first?.seat ?? -1, { t: 'status_vote', raised: true });
    } else {
      driver.sendAs(first?.seat ?? -1, { t: 'accuse', targetSeat: target, accused: true });
    }
    driver.clock.setNowWithoutTimers(deadline);
    cap = lateClock ? deadline - 1 : null;
    if (window === 'status') {
      driver.sendAs(second?.seat ?? -1, { t: 'status_vote', raised: true });
      return privateOf(driver.host, idOf(first))?.statusVoteRaised === true && privateOf(driver.host, idOf(second))?.statusVoteRaised === false;
    }
    driver.sendAs(second?.seat ?? -1, { t: 'accuse', targetSeat: target, accused: true });
    return (privateOf(driver.host, idOf(first))?.yourAccusations ?? []).includes(target) &&
      (privateOf(driver.host, idOf(second))?.yourAccusations ?? []).length === 0;
  }
  if (window === 'blackout') {
    const driver = createGame({ mode: 'humans', humans: 3, ais: 5, seed, brain: quietBrainFactory(), config: { ...QUIET_CONFIG, startWithDay: false } });
    const picker = seatsWithRole(driver.game, 'infiltrator')[0];
    const hunters = aiSeatRecordsOf(driver.game).map((seat) => seat.seat);
    void driver.run();
    await driver.advanceToPhase('blackout');
    const deadline = driver.game.snapshot().phaseEndsAt ?? -1;
    driver.clock.setNowWithoutTimers(deadline - 1);
    driver.sendAs(picker?.seat ?? -1, { t: 'blackout', targetSeat: hunters[0] ?? null });
    driver.clock.setNowWithoutTimers(deadline);
    driver.sendAs(picker?.seat ?? -1, { t: 'blackout', targetSeat: hunters[1] ?? null });
    return privateOf(driver.host, idOf(picker))?.blackoutTarget === hunters[0];
  }
  if (window === 'turn') {
    const driver = createGame({ mode: 'humans', humans: 3, ais: 5, seed, brain: quietBrainFactory(), config: { ...QUIET_CONFIG, startWithDay: true } });
    void driver.run();
    await driver.advanceToPhase('day_discussion');
    const speaker = await humanTurn(driver);
    const deadline = driver.game.snapshot().turn?.endsAt ?? -1;
    driver.clock.setNowWithoutTimers(deadline - 1);
    driver.sendAs(speaker.seat, { t: 'say', text: 'Before the end.' });
    driver.clock.setNowWithoutTimers(deadline);
    driver.sendAs(speaker.seat, { t: 'say', text: 'After the end.' });
    return privateOf(driver.host, idOf(speaker))?.submitted === true && noticeTexts(driver.host, idOf(speaker)).includes('Too late: your turn is over.');
  }
  // vote: four humans accuse the first AI, the trial runs, and the first ask window is open.
  const driver = createGame({ mode: 'ai', humans: 5, ais: 3, seed, brain: quietBrainFactory(), config: { ...QUIET_CONFIG, startWithDay: true } });
  const humans = humanSeatRecordsOf(driver.game);
  const target = seatsWithRole(driver.game, 'infiltrator')[0]?.seat ?? -1;
  void driver.run();
  await driver.advanceToPhase('day_accuse');
  for (const voter of humans.slice(0, 4)) {
    driver.sendAs(voter.seat, { t: 'accuse', targetSeat: target, accused: true });
  }
  await driver.advanceToPhase('day_vote');
  const deadline = driver.game.snapshot().phaseEndsAt ?? -1;
  const candidate = driver.game.snapshot().vote.candidateSeat ?? -1;
  const [voterA, voterB] = humans.filter((seat) => seat.seat !== candidate);
  driver.clock.setNowWithoutTimers(deadline - 1);
  driver.sendAs(voterA?.seat ?? -1, { t: 'vote', targetSeat: candidate });
  driver.clock.setNowWithoutTimers(deadline);
  driver.sendAs(voterB?.seat ?? -1, { t: 'vote', targetSeat: candidate });
  return privateOf(driver.host, idOf(voterA))?.yourVote === candidate && privateOf(driver.host, idOf(voterB))?.yourVote === null;
}

// Feature: 02-rules-engine, Property 10: Deadline boundary
describe('ENG-SVC-02 ENG-TEST-04 Property 10: an action at deadline − 1 is accepted and at the deadline rejected, timer pending or not', () => {
  it('every window type honours the boundary with the timer callback still pending', async () => {
    const generated = fc.record({
      window: fc.constantFrom<Window>('status', 'accuse', 'blackout', 'turn', 'vote', 'challenge_call', 'challenge_grant', 'segment'),
      seed: fc.integer({ min: 1, max: 100_000 }),
    });
    await fc.assert(
      fc.asyncProperty(generated, async ({ window, seed }) => {
        expect(await boundaryHolds(window, seed)).toBe(true);
      }),
      { numRuns: RUNS, seed: SEED },
    );
  }, TIMEOUT_MS);

  it('ENG-SVC-02 ENG-TEST-07 control: a clock wrapper that never passes deadline − 1 makes the Game accept a late hand, and the same check rejects it', async () => {
    expect(await boundaryHolds('status', 7)).toBe(true);
    expect(await boundaryHolds('status', 7, true)).toBe(false);
  });
});

/**
 * Property 19: a blackout with one timely pick by the Mastermind, under a forward clock jump of `lag` ms. Returns the seat
 * erased at lights on, the end the blackout reports at its close, and the start of the blackout.
 */
async function lagRun(lag: number, lateProbe: boolean): Promise<{ erased: number | undefined; endsAt: number; start: number; lightsEnds: number | null; pendingAfterDrain: number }> {
  const driver = createGame({ mode: 'humans', humans: 3, ais: 5, seed: 67, brain: quietBrainFactory(), config: { ...QUIET_CONFIG, startWithDay: false } });
  const infiltrators = seatsWithRole(driver.game, 'infiltrator');
  const mastermind = infiltrators[0];
  const hunters = aiSeatRecordsOf(driver.game).map((seat) => seat.seat);
  void driver.run();
  await driver.advanceToPhase('blackout');
  const start = driver.clock.now();
  const endsAt = driver.game.snapshot().phaseEndsAt ?? -1;
  driver.sendAs(mastermind?.seat ?? -1, { t: 'blackout', targetSeat: hunters[0] ?? null });

  driver.clock.setNowWithoutTimers(start + lag);
  if (lateProbe && start + lag >= endsAt) {
    driver.sendAs(mastermind?.seat ?? -1, { t: 'blackout', targetSeat: hunters[1] ?? null });
  }
  await driver.clock.drainDueTimers();
  await settle();
  const pendingAfterDrain = driver.clock.pendingCount();
  if (driver.game.phase === 'blackout') {
    expect(driver.game.snapshot().phaseEndsAt).toBe(endsAt);
    await driver.advanceToPhase('lights_on');
  }
  const erased = driver.game.snapshot().seats.find((seat) => !seat.alive && seat.eliminatedBy === 'blackout');
  return {
    erased: erased?.seat,
    endsAt,
    start,
    lightsEnds: driver.game.snapshot().phaseEndsAt,
    pendingAfterDrain,
  };
}

// Feature: 02-rules-engine, Property 19: Deadline safety under clock lag
describe('ENG-LIFE-11 ENG-SVC-02 ENG-TEST-04 Property 19: under forward clock jumps, the blackout end holds and a late pick never acts', () => {
  it('the erase equals the timely pick, the end never moves, and a late pick does not change the outcome', async () => {
    const generated = fc.record({ lag: fc.integer({ min: 1, max: 60_000 }), late: fc.boolean() });
    await fc.assert(
      fc.asyncProperty(generated, async ({ lag, late }) => {
        const result = await lagRun(lag, late);
        // The timely pick is the Mastermind's first hunter, so the erase must be that seat, whatever the lag.
        const hunters = await (async () => {
          const driver = createGame({ mode: 'humans', humans: 3, ais: 5, seed: 67, brain: quietBrainFactory(), config: { ...QUIET_CONFIG, startWithDay: false } });
          return aiSeatRecordsOf(driver.game)[0]?.seat;
        })();
        expect(result.erased).toBe(hunters);
        // The blackout ends at its absolute end, or at the moment of the late drain, and never later.
        if (lag < 30_000) {
          expect(result.lightsEnds).toBe(result.endsAt + 9_000);
        } else {
          expect(result.lightsEnds).toBe(result.start + lag + 9_000);
        }
      }),
      { numRuns: RUNS, seed: SEED },
    );
  }, TIMEOUT_MS);

  it('contrast: the same table with ordinary advance ends the blackout at its absolute end', async () => {
    const result = await lagRun(1_000, false);
    expect(result.lightsEnds).toBe(result.endsAt + 9_000);
  });
});

describe('ENG-SVC-03: fixed pauses scale, and player clocks and the reaction bucket do not', () => {
  /** Scenario 1: a day with no accusation. Returns the display hold and the no-trial result hold, in ms. */
  async function accusationHolds(pauseScale: number): Promise<[number, number]> {
    const driver = createGame({
      mode: 'humans',
      humans: 3,
      ais: 5,
      seed: 75,
      brain: quietBrainFactory(),
      pauseScale,
      config: { ...QUIET_CONFIG, startWithDay: true },
    });
    void driver.run();
    await driver.advanceToPhase('day_accuse');
    const accuseEnd = driver.game.snapshot().phaseEndsAt ?? -1;
    await driver.clock.advanceTo(accuseEnd);
    await settle();
    const displayEnd = driver.game.snapshot().phaseEndsAt ?? -1;
    await driver.clock.advanceTo(displayEnd);
    await settle();
    expect(driver.game.phase).toBe('day_result');
    return [displayEnd - accuseEnd, (driver.game.snapshot().phaseEndsAt ?? -1) - displayEnd];
  }

  /** Scenario 2: four humans accuse the Infiltrator and nobody votes. Returns the ask window, the hands hold, and the result hold. */
  async function voteHolds(pauseScale: number): Promise<[number, number, number]> {
    const driver = createGame({
      mode: 'ai',
      humans: 5,
      ais: 3,
      seed: 77,
      brain: quietBrainFactory(),
      pauseScale,
      config: { ...QUIET_CONFIG, startWithDay: true },
    });
    const humans = humanSeatRecordsOf(driver.game);
    const target = seatsWithRole(driver.game, 'infiltrator')[0]?.seat ?? -1;
    void driver.run();
    await driver.advanceToPhase('day_accuse');
    for (const voter of humans.slice(0, 4)) {
      driver.sendAs(voter.seat, { t: 'accuse', targetSeat: target, accused: true });
    }
    await driver.advanceToPhase('day_vote');
    const askStart = driver.clock.now();
    const askEnd = driver.game.snapshot().phaseEndsAt ?? -1;
    await driver.clock.advanceTo(askEnd);
    await settle();
    const handsEnd = driver.game.snapshot().phaseEndsAt ?? -1;
    await driver.clock.advanceTo(handsEnd);
    await settle();
    expect(driver.game.phase).toBe('day_result');
    return [askEnd - askStart, handsEnd - askEnd, (driver.game.snapshot().phaseEndsAt ?? -1) - handsEnd];
  }

  it('ENG-SVC-03 ENG-ACC-04 ENG-ACC-05: the accusation display and the no-trial result scale to 60 ms and 90 ms at 0.01', async () => {
    expect(await accusationHolds(0.01)).toEqual([60, 90]);
    // Contrast: unscaled they are LINGER_MS 6,000 and RESULT_MS 9,000.
    expect(await accusationHolds(1)).toEqual([6_000, 9_000]);
  });

  it('ENG-SVC-03 ENG-VOTE-04: the vote hands hold and the result scale to 45 ms and 90 ms at 0.01, and the ask window stays unscaled', async () => {
    const [ask, hands, result] = await voteHolds(0.01);
    expect([hands, result]).toEqual([45, 90]);
    // The ask window is a player-facing clock: voteAskMs(1 accused, 30 s) is 15,000 ms at any pauseScale. advanceToPhase steps
    // in whole seconds, so the measured window is the 15,000 ms less the part of a step already spent.
    expect(ask).toBeGreaterThan(14_000);
    expect(ask).toBeLessThanOrEqual(15_000);
    // Contrast: unscaled they are HANDS_MS 4,500 and RESULT_MS 9,000.
    const unscaled = await voteHolds(1);
    expect([unscaled[1], unscaled[2]]).toEqual([4_500, 9_000]);
  });

  it('with a small pauseScale the status window keeps its 15 s length', async () => {
    const driver = createGame({
      mode: 'humans',
      humans: 3,
      ais: 5,
      seed: 71,
      brain: quietBrainFactory(),
      pauseScale: 0.01,
      config: { ...QUIET_CONFIG, startWithDay: true, statusReports: true } satisfies Partial<GameConfig>,
    });
    void driver.run();
    await driver.advanceToPhase('day_status_vote');
    // The window's deadline is at least 14 s away one step into the phase. A window scaled by 0.01 would be 150 ms.
    const remaining = (driver.game.snapshot().phaseEndsAt ?? 0) - driver.clock.now();
    expect(remaining).toBeGreaterThanOrEqual(14_000);
    expect(remaining).toBeLessThanOrEqual(15_000);
  });

  it('with a small pauseScale a gesture still waits the unscaled 4 s bucket before it is published', async () => {
    const driver = createGame({
      mode: 'humans',
      humans: 3,
      ais: 5,
      seed: 73,
      brain: quietBrainFactory(),
      pauseScale: 0.01,
      config: { ...QUIET_CONFIG, startWithDay: true },
    });
    void driver.run();
    await driver.advanceToPhase('day_discussion');
    const speaker = await humanTurn(driver);
    const other = humanSeatRecordsOf(driver.game).find((seat) => seat.seat !== speaker.seat);
    driver.game.handle(idOf(speaker), { t: 'gesture', kind: 'thumbs_up' });
    await driver.clock.advance(1_000);
    expect(driver.host.messagesTo(idOf(other), 'gesture')).toHaveLength(0);
    await driver.clock.advance(4_000);
    expect(driver.host.messagesTo(idOf(other), 'gesture').length).toBeGreaterThan(0);
  });
});
