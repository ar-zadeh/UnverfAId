// Cancellation and stale work (02-rules-engine task 12.8). Covers ENG-TEST-05, ENG-TEST-07, ENG-TEST-10, ENG-LIFE-03,
// ENG-LIFE-04, ENG-LIFE-05, ENG-LIFE-06, ENG-AI-05, ENG-SCR-08, and ENG-SVC-08 (Properties 11 and 12).
// Offline, fake clock, seeded rng, scripted Brains and Moderator doubles from tests/helpers. No Math.random and no Date.now.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { withBrainDoubles, withModeratorDouble } from '../helpers/engine-doubles.js';
import { QUIET_CONFIG, holdUntilDayTwo, humanSeatRecordsOf, noticeTexts, privateOf, quietBrainFactory, stepUntil } from '../helpers/engine-fixtures.js';
import { settle } from '../helpers/fake-clock.js';
import { allowAllModerator, createGame, playScripted, type GameDriver } from '../helpers/game-driver.js';
import {
  checkNoEarlyRoles,
  checkNoLateStatusHand,
  checkNoPendingTimers,
  lateStatusControl,
  leakControl,
  recordTrace,
  type Trace,
} from '../helpers/engine-controls.js';

/** Runs of each property. */
const RUNS = 100;

/** The fixed fast-check seed. */
const SEED = 20240619;

/** The timeout of one property, in milliseconds. */
const TIMEOUT_MS = 900_000;

/** A humans-and-AI day-first table with the quiet flags and the status vote on (it is off by default). Every AI raises a status hand when `raise` is set. */
function dayTable(seed: number, brain = quietBrainFactory()): GameDriver {
  return createGame({
    mode: 'humans',
    humans: 3,
    ais: 5,
    seed,
    brain,
    config: { ...QUIET_CONFIG, startWithDay: true, statusReports: true },
  });
}

/** Messages of a driver's members received so far, counted per member. */
function inboxSizes(driver: GameDriver): number[] {
  return driver.host.members().map((memberId) => driver.host.inbox(memberId).length);
}

/** Findings for any entry sent after `abortAt`. A clean trace has none. */
function checkNoMessageAfter(trace: Trace, abortAt: number): string[] {
  return trace.filter((entry) => entry.at > abortAt).map((entry) => `message to ${entry.memberId} at ${entry.at}`);
}

/**
 * The trace of a day with one AI status hand. `mode` decides when the held hand is answered: never ('none'), after its
 * window closed ('late'), or inside the window ('early'). Every AI status call is held by the doubles. The first vote is
 * the Day 2 morning, so Day 1 and its blackout are short holds and the case runs to the Day 2 result.
 */
async function statusCase(seed: number, mode: 'none' | 'late' | 'early'): Promise<{ trace: Trace; reportPublished: boolean }> {
  const doubles = withBrainDoubles(quietBrainFactory(), { statusVote: { kind: 'deferred' } });
  const driver = dayTable(seed, doubles.factory);
  holdUntilDayTwo(driver);
  const trace = recordTrace(driver);
  void driver.run();
  if (mode === 'early') {
    await driver.advanceToPhase('day_status_vote');
    await driver.clock.advance(1_000);
    for (const held of doubles.held.filter((entry) => entry.method === 'statusVote')) {
      held.resolve(true);
    }
  }
  await stepUntil(driver, () => driver.game.phase === 'day_result' && driver.game.snapshot().dayNumber === 2);
  if (mode === 'late') {
    for (const held of doubles.held.filter((entry) => entry.method === 'statusVote')) {
      held.resolve(true);
    }
  }
  await settle();
  return { trace, reportPublished: driver.game.snapshot().latestStatusReport !== null };
}

/**
 * A day with one human message under deferred screening. `mode` decides what happens to its verdict: never ('none'), a
 * verdict after the screening deadline ('late'), a verdict before the turn ends ('early'), or a replaced first message
 * whose verdict arrives after the replacement ('replaced'; the replacement is allowed in both runs).
 */
async function screenCase(seed: number, mode: 'none' | 'late' | 'early' | 'replaced' | 'replaced-none'): Promise<Trace> {
  const screen = withModeratorDouble(allowAllModerator(), { kind: 'deferred' });
  const driver = createGame({
    mode: 'humans',
    humans: 3,
    ais: 5,
    seed,
    brain: quietBrainFactory(),
    moderator: screen.moderator,
    config: { ...QUIET_CONFIG, startWithDay: true },
  });
  const trace = recordTrace(driver);
  void driver.run();
  await driver.advanceToPhase('day_discussion');
  const humans = new Set(humanSeatRecordsOf(driver.game).map((seat) => seat.seat));
  for (let step = 0; step < 5_000 && !humans.has(driver.game.snapshot().turn?.speakerSeat ?? -1); step += 1) {
    await driver.clock.advance(1_000);
  }
  const speaker = driver.game.snapshot().turn?.speakerSeat ?? -1;
  const turnEnd = driver.game.snapshot().turn?.endsAt ?? -1;
  driver.sendAs(speaker, { t: 'say', text: 'First line.' });
  // Screening starts once the draft has settled (DRAFT_SETTLE_MS 1,200), so wait past it.
  await driver.clock.advance(2_000);
  if (mode === 'replaced' || mode === 'replaced-none') {
    driver.sendAs(speaker, { t: 'say', text: 'Second line.' });
    await driver.clock.advance(2_000);
    screen.held[1]?.resolve({ allowed: true });
    if (mode === 'replaced') {
      screen.held[0]?.resolve({ allowed: false, reason: 'Stop it' });
    }
  }
  if (mode === 'early') {
    screen.held[0]?.resolve({ allowed: true });
  }
  // Let the resolved verdicts reach the Game before the clock moves on.
  await settle();
  await driver.clock.advanceTo(turnEnd + 31_000);
  if (mode === 'late') {
    screen.held[0]?.resolve({ allowed: true });
  }
  await settle();
  await driver.clock.advanceTo(turnEnd + 40_000);
  driver.game.abort();
  return trace;
}

// Feature: 02-rules-engine, Property 11: Stale work
describe('ENG-LIFE-03 ENG-AI-05 ENG-SCR-08 ENG-TEST-05 Property 11: a Brain answer that arrives after its window changes nothing, and a timely one counts', () => {
  it('the trace with a late answer is identical to the trace where no answer ever comes, and an early answer differs', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 100_000 }), async (seed) => {
        const none = await statusCase(seed, 'none');
        const late = await statusCase(seed, 'late');
        expect(JSON.stringify(late.trace)).toBe(JSON.stringify(none.trace));
        expect(late.reportPublished).toBe(false);
        const early = await statusCase(seed, 'early');
        expect(early.reportPublished).toBe(true);
        expect(JSON.stringify(early.trace)).not.toBe(JSON.stringify(none.trace));
      }),
      { numRuns: RUNS, seed: SEED },
    );
  }, TIMEOUT_MS);

  it('a Moderator verdict after the screening deadline, or for a replaced message, leaves the trace as if it never came; a timely verdict differs', async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 100_000 }), async (seed) => {
        const none = JSON.stringify(await screenCase(seed, 'none'));
        expect(JSON.stringify(await screenCase(seed, 'late'))).toBe(none);
        expect(JSON.stringify(await screenCase(seed, 'replaced'))).toBe(JSON.stringify(await screenCase(seed, 'replaced-none')));
        // Contrasts: a verdict before the turn ends is used, and a replaced message leaves a different trace than a kept one.
        expect(JSON.stringify(await screenCase(seed, 'early'))).not.toBe(none);
        expect(JSON.stringify(await screenCase(seed, 'replaced-none'))).not.toBe(none);
      }),
      { numRuns: RUNS, seed: SEED },
    );
  }, TIMEOUT_MS);
});

// Feature: 02-rules-engine, Property 12: Abort anywhere
describe('ENG-LIFE-04 ENG-LIFE-06 ENG-TEST-05 Property 12: an abort at any time before game over ends the game and nothing is sent after it', () => {
  it('after an abort at a random time, the outcome is aborted, no message follows, and no timer is left', async () => {
    await fc.assert(
      fc.asyncProperty(fc.record({ abortAt: fc.integer({ min: 1_000, max: 60_000 }), seed: fc.integer({ min: 1, max: 100_000 }) }), async ({ abortAt, seed }) => {
        // Every AI status vote and speech is held open, so calls are in flight at the abort and their signals can be read.
        const doubles = withBrainDoubles(quietBrainFactory(), { statusVote: { kind: 'deferred' }, speak: { kind: 'deferred' } });
        const driver = dayTable(seed, doubles.factory);
        const trace = recordTrace(driver);
        const outcome = driver.run();
        const start = driver.clock.now();
        await playScripted(driver, { scriptSeed: seed, maxSteps: 10_000, until: (game) => game.clock.now() >= start + abortAt });
        if (driver.game.phase === 'game_over') {
          return;
        }
        const sizes = inboxSizes(driver);
        const abortedAt = driver.clock.now();
        const humanIds = driver.host.members();
        const roleNotices = humanIds.map((memberId) => noticeTexts(driver.host, memberId)[0]);
        driver.game.abort();
        // Input and results after the abort must do nothing.
        driver.game.handle(driver.game.snapshot().seats.find((seat) => seat.humanId !== null)?.humanId ?? 'h0', { t: 'say', text: 'Late.' });
        await driver.clock.advance(120_000);
        expect(await outcome).toEqual({ kind: 'aborted' });
        expect(inboxSizes(driver)).toEqual(sizes);
        expect(checkNoMessageAfter(trace, abortedAt)).toEqual([]);
        expect(checkNoPendingTimers(driver)).toEqual([]);
        // Every call signal is aborted, and each member keeps the role notice it had before the abort.
        expect(doubles.held.every((held) => held.signal.aborted)).toBe(true);
        expect(humanIds.map((memberId) => noticeTexts(driver.host, memberId)[0])).toEqual(roleNotices);
        expect(roleNotices.every((text) => text === undefined || text.startsWith('You are '))).toBe(true);
        // The abort discloses nothing: no game_over, no winner, and no role or kind beyond the member's own notices.
        expect(checkNoEarlyRoles(trace)).toEqual([]);
        expect(trace.some((entry) => entry.message.t === 'game_over')).toBe(false);
        expect(trace.every((entry) => entry.message.t !== 'state' || entry.message.pub.winner === null)).toBe(true);
      }),
      { numRuns: RUNS, seed: SEED },
    );
  }, TIMEOUT_MS);
});

describe('ENG-LIFE-04 and ENG-LIFE-05: the cancellation cases', () => {
  it('an abort at each phase ends the game with aborted and sends nothing afterwards', async () => {
    for (const phase of ['day_status_vote', 'day_discussion', 'day_accuse', 'blackout', 'lights_on'] as const) {
      const driver = dayTable(79);
      const outcome = driver.run();
      await driver.advanceToPhase(phase);
      const sizes = inboxSizes(driver);
      driver.game.abort();
      await driver.clock.advance(60_000);
      expect(await outcome).toEqual({ kind: 'aborted' });
      expect(inboxSizes(driver)).toEqual(sizes);
      expect(checkNoPendingTimers(driver)).toEqual([]);
    }
  }, TIMEOUT_MS);

  it('an abort during screening sends no reveal and no strike notice', async () => {
    const screen = withModeratorDouble(allowAllModerator(), { kind: 'deferred' });
    const driver = createGame({
      mode: 'humans',
      humans: 3,
      ais: 5,
      seed: 83,
      brain: quietBrainFactory(),
      moderator: screen.moderator,
      config: { ...QUIET_CONFIG, startWithDay: true },
    });
    const outcome = driver.run();
    await driver.advanceToPhase('day_discussion');
    const speaker = driver.game.snapshot().seats.find((seat) => seat.seat === driver.game.snapshot().turn?.speakerSeat);
    if (speaker?.humanId !== null && speaker?.humanId !== undefined) {
      driver.game.handle(speaker.humanId, { t: 'say', text: 'Held for screening.' });
    }
    await driver.clock.advance(2_000);
    const sizes = inboxSizes(driver);
    driver.game.abort();
    screen.held.forEach((held) => held.resolve({ allowed: false, reason: 'Stop it' }));
    await driver.clock.advance(60_000);
    expect(await outcome).toEqual({ kind: 'aborted' });
    expect(inboxSizes(driver)).toEqual(sizes);
    expect(driver.host.members().flatMap((memberId) => noticeTexts(driver.host, memberId)).some((text) => text.includes('struck'))).toBe(false);
  }, TIMEOUT_MS);

  it('a Brain that ignores its signal and answers after the abort sends nothing', async () => {
    const doubles = withBrainDoubles(quietBrainFactory(), { speak: { kind: 'deferred' } });
    const driver = dayTable(89, doubles.factory);
    const outcome = driver.run();
    await driver.advanceToPhase('day_discussion');
    const sizes = inboxSizes(driver);
    driver.game.abort();
    for (const held of doubles.held) {
      held.resolve({ text: 'Too late, machine.' });
    }
    await settle();
    expect(await outcome).toEqual({ kind: 'aborted' });
    expect(inboxSizes(driver)).toEqual(sizes);
  });

  it('a restarted table has independent state, so one abort leaves the other game running', async () => {
    const first = dayTable(97);
    const second = dayTable(97);
    const firstOutcome = first.run();
    const secondOutcome = second.run();
    await first.advanceToPhase('day_discussion');
    await second.advanceToPhase('day_discussion');
    first.game.abort();
    await second.advanceToPhase('day_result');
    expect(await firstOutcome).toEqual({ kind: 'aborted' });
    expect(second.game.phase).toBe('day_result');
    second.game.abort();
    expect(await secondOutcome).toEqual({ kind: 'aborted' });
  });
});

describe('ENG-TEST-07: the failing controls of the cancellation checks', () => {
  it('a message sent after the abort is rejected, and a Brain result applied after its window is rejected', async () => {
    const driver = dayTable(101);
    const trace = recordTrace(driver);
    const outcome = driver.run();
    await driver.advanceToPhase('day_discussion');
    const abortedAt = driver.clock.now();
    driver.game.abort();
    await driver.clock.advance(5_000);
    expect(await outcome).toEqual({ kind: 'aborted' });
    expect(checkNoMessageAfter(trace, abortedAt)).toEqual([]);
    expect(checkNoMessageAfter(leakControl(trace, 'late', 'h0', abortedAt + 1), abortedAt)).not.toEqual([]);

    // A late status hand is applied only in the trace of a window the control reopens, so the late-hand check rejects it.
    const doubles = withBrainDoubles(quietBrainFactory(), { statusVote: { kind: 'deferred' } });
    const statusDriver = dayTable(103, doubles.factory);
    holdUntilDayTwo(statusDriver);
    const statusTrace = recordTrace(statusDriver);
    void statusDriver.run();
    await stepUntil(statusDriver, () => statusDriver.game.phase === 'day_discussion' && statusDriver.game.snapshot().dayNumber === 2);
    expect(checkNoLateStatusHand(statusTrace)).toEqual([]);
    expect(checkNoLateStatusHand(lateStatusControl(statusTrace, 'h0'))).not.toEqual([]);
    expect(privateOf(statusDriver.host, 'h0')?.statusVoteRaised).toBe(false);
  });
});
