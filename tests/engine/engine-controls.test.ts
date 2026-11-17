// Failing controls (02-rules-engine task 12.3). Covers ENG-TEST-07 and ENG-TEST-06: each control produces a trace or a timer
// state that its matching clean-trace check rejects, while the unmodified trace of a real game passes every check.
// Offline, fake clock, seeded rng, scripted Brains and scripted humans from tests/helpers. No Math.random and no Date.now.

import { describe, expect, it } from 'vitest';
import { QUIET_CONFIG, quietBrainFactory } from '../helpers/engine-fixtures.js';
import {
  checkGestureBatches,
  checkNoEarlyReveal,
  checkNoEarlyRoles,
  checkNoEarlyWinner,
  checkNoLateStatusHand,
  checkNoLeak,
  checkNoPendingTimers,
  checkNoStaleStatusVote,
  earlyRevealControl,
  earlyRoleControl,
  earlyWinnerControl,
  lateStatusControl,
  leakControl,
  leakTimerControl,
  recordTrace,
  restampGestureControl,
  staleStatusControl,
  type Trace,
} from '../helpers/engine-controls.js';
import { createGame, playScripted, type GameDriver } from '../helpers/game-driver.js';

/** The sentinel planted in private data for the leak control. It is not a real codename or word of the rules. */
const SENTINEL = 'SENTINEL-7-PRIVATE';

/**
 * A real game recorded from its first message to the Day 2 blackout: scripted humans, three humans and two AI, day first.
 * The recording starts before the game runs, so the trace holds the intro, the discussions, the reveals, and the Day 2
 * status vote (the first one a game can hold: there is none on Day 1).
 */
async function recordedGame(): Promise<{ driver: GameDriver; trace: Trace }> {
  const driver = createGame({
    mode: 'ai',
    humans: 3,
    ais: 2,
    seed: 17,
    brain: quietBrainFactory(),
    config: { ...QUIET_CONFIG, startWithDay: true, statusReports: true },
  });
  const trace = recordTrace(driver);
  await playScripted(driver, {
    scriptSeed: 4,
    until: (game) => game.game.phase === 'blackout' && game.game.snapshot().dayNumber === 2,
  });
  return { driver, trace };
}

describe('ENG-TEST-07: the clean trace of a real game passes every check', () => {
  it('no check finds anything in the recorded trace, and the trace holds what each control needs', async () => {
    const { trace } = await recordedGame();
    expect(trace.some((entry) => entry.message.t === 'reveal')).toBe(true);
    expect(trace.some((entry) => entry.message.t === 'state' && entry.message.pub.phase === 'day_status_vote')).toBe(true);
    expect(trace.some((entry) => entry.message.t === 'gesture')).toBe(true);
    expect(checkNoEarlyWinner(trace)).toEqual([]);
    expect(checkNoEarlyRoles(trace)).toEqual([]);
    expect(checkNoEarlyReveal(trace)).toEqual([]);
    expect(checkNoLateStatusHand(trace)).toEqual([]);
    expect(checkNoStaleStatusVote(trace)).toEqual([]);
    expect(checkGestureBatches(trace)).toEqual([]);
    expect(checkNoLeak(trace, SENTINEL, ['h0', 'h1', 'h2'])).toEqual([]);
  });
});

describe('ENG-TEST-07: each control is rejected by its matching check', () => {
  it('an early reveal is rejected by the reveal timing check', async () => {
    const { trace } = await recordedGame();
    expect(checkNoEarlyReveal(earlyRevealControl(trace)).length).toBeGreaterThan(0);
  });

  it('an early winner is rejected by the winner check', async () => {
    const { trace } = await recordedGame();
    expect(checkNoEarlyWinner(earlyWinnerControl(trace)).length).toBeGreaterThan(0);
  });

  it('an early role disclosure is rejected by the role check', async () => {
    const { trace } = await recordedGame();
    expect(checkNoEarlyRoles(earlyRoleControl(trace)).length).toBeGreaterThan(0);
  });

  it('a hand accepted after the status deadline is rejected by the late-hand check', async () => {
    const { trace } = await recordedGame();
    expect(checkNoLateStatusHand(lateStatusControl(trace, 'h0')).length).toBeGreaterThan(0);
  });

  it('a Brain decision shown in another phase is rejected by the stale-decision check', async () => {
    const { trace } = await recordedGame();
    expect(checkNoStaleStatusVote(staleStatusControl(trace)).length).toBeGreaterThan(0);
  });

  it('a message that leaks a sentinel to an unauthorized member is rejected by the leak check', async () => {
    const { driver, trace } = await recordedGame();
    const leaked = leakControl(trace, SENTINEL, 'h1', driver.clock.now());
    expect(checkNoLeak(leaked, SENTINEL, ['h0']).length).toBeGreaterThan(0);
  });

  it('a restamped gesture is rejected by the gesture batch check', async () => {
    const { trace } = await recordedGame();
    expect(checkGestureBatches(restampGestureControl(trace)).length).toBeGreaterThan(0);
  });

  it('a timer left pending after abort is rejected by the timer check, and the aborted game leaves none', async () => {
    const { driver } = await recordedGame();
    driver.game.abort();
    expect(checkNoPendingTimers(driver)).toEqual([]);
    leakTimerControl(driver.clock);
    expect(checkNoPendingTimers(driver)).toEqual(['1 timer(s) still pending']);
  });
});
