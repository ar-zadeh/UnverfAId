// Game driver and engine doubles (02-rules-engine task 6.4). Covers ENG-TEST-01, ENG-SVC-04,
// ENG-SVC-06, ENG-SVC-07, ENG-SVC-09, ENG-MOD-06, ENG-MOCK-05, ENG-AI-02, ENG-AI-07, ENG-SCR-06,
// ENG-LIFE-04, ENG-LIFE-09. Offline, fake clock, no Math.random, no Date.now.
//
// The run() tests at the end (ENG-SVC-06) check the driver's run() promise: the same promise on
// every call, a separate promise per driver, and an outcome of aborted once abort() is called.

import { describe, expect, it, vi } from 'vitest';
import { neutralPersonas } from '../../src/server/agents/mock-brain.js';
import { DEFAULT_CONFIG, type GameConfig } from '../../src/shared/protocol.js';
import type { BrainFactory, BrainIdentity, Moderator, ScreenInput, TableInfo } from '../../src/server/agents/contract.js';
import { createFakeClock, settle } from '../helpers/fake-clock.js';
import { allowAllModerator, createGame, DEFAULT_START_MS, fallbackBrainFactory, MAX_STEPS, STEP_MS } from '../helpers/game-driver.js';
import { withBrainDoubles, withModeratorDouble, withReferenceModerator, withReferenceWrapper } from '../helpers/engine-doubles.js';
import { identityBrainWrapper, runBrainConformance } from '../helpers/brain-conformance.js';
import { createScriptedModerator } from '../helpers/scripted-moderator.js';
import { distinctiveContext, scriptedBrainFactory } from '../helpers/scripted-brain.js';
import { seatOfHuman } from '../helpers/engine-fixtures.js';

const IDENTITY: BrainIdentity = {
  seat: 0,
  codename: 'Ash',
  role: 'hunter',
  persona: neutralPersonas(1)[0],
};
const CONFIG: GameConfig = { ...DEFAULT_CONFIG };
const TABLE: TableInfo = {
  playerCount: 6,
  aiCount: 2,
  humanCount: 4,
  infiltratorSide: 'ai',
  hasGuardian: true,
  hasExaminer: true,
};

/** Creates one Brain from a factory, with the fixed identity, config, and table. */
function brainFrom(factory: BrainFactory) {
  return factory(IDENTITY, CONFIG, TABLE, null);
}

/** A screening input with a fresh signal, as the Game passes it. */
function screenInput(signal: AbortSignal): ScreenInput {
  return { message: 'Salt, please. NONCE-D', speaker: 'Birch', living: ['Birch', 'Cedar'], signal };
}

/** A Moderator from a scripted allow-all screener (the plain double). */
function plainModerator(): Moderator {
  return createScriptedModerator({ kind: 'allow' }).moderator;
}

describe('ENG-TEST-01 driver builds a Game that starts and aborts', () => {
  it('starts at intro, sends to every member before abort, and sends nothing and holds no timer after abort', () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    expect(driver.game.phase).toBe('intro');
    expect(driver.clock.now()).toBe(DEFAULT_START_MS);

    driver.game.push();
    expect(driver.host.publicLog).toHaveLength(4);

    driver.game.abort();
    driver.game.push();
    driver.game.pushStateTo('h0');
    expect(driver.host.publicLog).toHaveLength(4);
    expect(driver.clock.pendingCount()).toBe(0);
  });

  it('contrast: a driver with an extra seatless member sends one more state per push', () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1, extraMembers: ['spectator'] });
    driver.game.push();
    expect(driver.host.publicLog).toHaveLength(5);
    expect(driver.host.messagesTo('spectator', 'state')).toHaveLength(1);
  });
});

describe('ENG-TEST-01 seat-to-human mapping', () => {
  it('mode ai: four human seats map to h0..h3 and the two AI seats map to null', () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    expect(driver.humanBySeat.size).toBe(6);
    const humanIds = [...driver.humanBySeat.values()].filter((id) => id !== null).sort();
    expect(humanIds).toEqual(['h0', 'h1', 'h2', 'h3']);
    expect(driver.aiSeats).toHaveLength(2);
    for (const seat of driver.aiSeats) {
      expect(driver.humanBySeat.get(seat)).toBeNull();
    }
  });

  it('mode humans: three human seats map to h0..h2 and the nine AI seats map to null', () => {
    const driver = createGame({ mode: 'humans', humans: 3, ais: 9, seed: 1 });
    const humanIds = [...driver.humanBySeat.values()].filter((id) => id !== null).sort();
    expect(humanIds).toEqual(['h0', 'h1', 'h2']);
    expect(driver.aiSeats).toHaveLength(9);
    expect(driver.humanBySeat.get(driver.aiSeats[0] ?? -1)).toBeNull();
  });

  it('aiSeats matches the isAI flags of the snapshot, in ascending order', () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 9 });
    const fromSnapshot = driver.game
      .snapshot()
      .seats.filter((seat) => seat.isAI)
      .map((seat) => seat.seat);
    expect(driver.aiSeats).toEqual(fromSnapshot);
    expect([...driver.aiSeats].sort((a, b) => a - b)).toEqual(driver.aiSeats);
  });
});

describe('ENG-LIFE-09 sendAs', () => {
  it('routes a message from a human seat to that seat human id', () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    const handle = vi.spyOn(driver.game, 'handle');
    const message = { t: 'say', text: 'hello table' } as const;
    driver.sendAs(seatOfHuman(driver.game, 'h2'), message);
    expect(handle).toHaveBeenCalledWith('h2', message);
  });

  it('throws for an AI seat and routes nothing', () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    const handle = vi.spyOn(driver.game, 'handle');
    const aiSeat = driver.aiSeats[0] ?? -1;
    expect(() => driver.sendAs(aiSeat, { t: 'say', text: 'hello' })).toThrow(
      `sendAs: seat ${aiSeat} is an AI seat and has no human to send as`,
    );
    expect(handle).not.toHaveBeenCalled();
  });

  it('contrast: the same call to a human seat does not throw', () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    expect(() => driver.sendAs(seatOfHuman(driver.game, 'h0'), { t: 'say', text: 'hello' })).not.toThrow();
  });

  it('throws a RangeError for a seat the table does not have', () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    expect(() => driver.sendAs(9, { t: 'ping' })).toThrow(RangeError);
    expect(() => driver.sendAs(9, { t: 'ping' })).toThrow('sendAs: the table has no seat 9');
  });
});

describe('ENG-SVC-04 seeded seating', () => {
  it('the same seed gives the same seating, compared through the snapshot seats', () => {
    const first = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    const second = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    expect(second.game.snapshot().seats).toEqual(first.game.snapshot().seats);
  });

  it('a different seed gives a different seating', () => {
    const first = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    const other = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 2 });
    expect(other.game.snapshot().seats).not.toEqual(first.game.snapshot().seats);
  });
});

describe('ENG-SVC-07 construction and options', () => {
  it('surfaces the Game constructor RangeError unchanged for an invalid table', () => {
    expect(() => createGame({ mode: 'ai', humans: 4, ais: 0, seed: 1 })).toThrow(RangeError);
    expect(() => createGame({ mode: 'ai', humans: 4, ais: 0, seed: 1 })).toThrow(
      'Add at least one AI player.',
    );
  });

  it('contrast: one AI makes the same table valid', () => {
    expect(() => createGame({ mode: 'ai', humans: 4, ais: 1, seed: 1 })).not.toThrow();
  });

  it('merges a partial config over the defaults and lets mode, humans, and ais win', () => {
    const driver = createGame({
      mode: 'ai',
      humans: 4,
      ais: 2,
      seed: 1,
      config: { turnSeconds: 45, humanCount: 9 },
    });
    const config = driver.game.snapshot().config;
    expect(config.turnSeconds).toBe(45);
    expect(config.humanCount).toBe(4);
    expect(config.aiCount).toBe(2);
    expect(config.infiltratorSide).toBe('ai');
  });

  it('rejects an invalid seed with the mulberry32 RangeError', () => {
    expect(() => createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1.5 })).toThrow(
      'Invalid seed: 1.5',
    );
  });

  it('contrast: a valid integer seed builds', () => {
    expect(() => createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 })).not.toThrow();
  });
});

describe('ENG-SVC-06 run() through the driver', () => {
  // Task 7.1: run() returns the outcome promise. abort() resolves it as aborted.
  it('ENG-SVC-06 the driver run() returns the Game promise, the same one on every call, and starts the intro once', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    const first = driver.run();
    expect(driver.game.run()).toBe(first);
    expect(driver.run()).toBe(first);
    expect(driver.host.messagesTo('h0', 'narration')).toHaveLength(1);
    driver.game.abort();
    await expect(first).resolves.toEqual({ kind: 'aborted' });
  });

  it('contrast: a second driver has its own run() promise', async () => {
    const one = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    const two = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    const promiseOne = one.run();
    const promiseTwo = two.run();
    expect(one.run()).toBe(promiseOne);
    expect(two.run()).toBe(promiseTwo);
    expect(promiseTwo).not.toBe(promiseOne);

    let settledOne = false;
    let settledTwo = false;
    promiseOne.then(
      () => {
        settledOne = true;
      },
      () => {
        settledOne = true;
      },
    );
    promiseTwo.then(
      () => {
        settledTwo = true;
      },
      () => {
        settledTwo = true;
      },
    );
    await settle();
    expect(settledOne).toBe(false);
    expect(settledTwo).toBe(false);

    one.game.abort();
    two.game.abort();
    await expect(promiseOne).resolves.toEqual({ kind: 'aborted' });
    await expect(promiseTwo).resolves.toEqual({ kind: 'aborted' });
    expect(one.clock.pendingCount()).toBe(0);
    expect(two.clock.pendingCount()).toBe(0);
  });
});

describe('ENG-TEST-01 advanceToPhase and advanceThroughTurn', () => {
  it('returns at once, without moving the clock, when the phase already matches', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    await driver.advanceToPhase('intro');
    expect(driver.clock.now()).toBe(DEFAULT_START_MS);
  });

  it('throws the step-limit error when the phase can never be reached from the unstarted Game', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    await expect(driver.advanceToPhase('day_vote')).rejects.toThrow(
      `advanceToPhase(day_vote): not reached after ${MAX_STEPS} steps of ${STEP_MS} ms (phase intro`,
    );
    // Literal: DEFAULT_START_MS + MAX_STEPS * STEP_MS = 1_700_000_000_000 + 20_000_000.
    expect(driver.clock.now()).toBe(1_700_020_000_000);
  });

  it('throws when no turn is in progress, because the unstarted Game has none', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    await expect(driver.advanceThroughTurn()).rejects.toThrow(
      'advanceThroughTurn: no turn is in progress (phase intro)',
    );
    expect(driver.clock.now()).toBe(DEFAULT_START_MS);
  });
});

describe('ENG-AI-02 default brain and ENG-SCR-06 default moderator', () => {
  it('the default brain answers every method with the BRAIN_FALLBACKS value', async () => {
    const brain = brainFrom(fallbackBrainFactory());
    const controller = new AbortController();
    await expect(brain.speak(distinctiveContext('speak', controller.signal), 100)).resolves.toEqual({
      text: null,
    });
    await expect(brain.accuse(distinctiveContext('accuse', controller.signal), 100)).resolves.toEqual([]);
  });

  it('contrast: the plain scripted Brain answers with its scripted line', async () => {
    const brain = brainFrom(scriptedBrainFactory().factory);
    const controller = new AbortController();
    await expect(brain.speak(distinctiveContext('speak', controller.signal), 100)).resolves.toEqual({
      text: 'hello',
    });
  });

  it('the default moderator allows every message', async () => {
    const controller = new AbortController();
    await expect(allowAllModerator().screen(screenInput(controller.signal), 100)).resolves.toEqual({
      allowed: true,
    });
  });

  it('contrast: a blocking Moderator returns its block reason', async () => {
    const blocking = createScriptedModerator({ kind: 'block', reason: 'Too loud.' }).moderator;
    const controller = new AbortController();
    await expect(blocking.screen(screenInput(controller.signal), 100)).resolves.toEqual({
      allowed: false,
      reason: 'Too loud.',
    });
  });
});

describe('ENG-AI-02 deferred Brain replies', () => {
  it('a deferred speak stays pending until the test resolves it, and records its arguments', async () => {
    const doubles = withBrainDoubles(scriptedBrainFactory().factory, { speak: { kind: 'deferred' } });
    const brain = brainFrom(doubles.factory);
    const controller = new AbortController();
    const ctx = distinctiveContext('speak', controller.signal);

    let answer: unknown = 'unset';
    brain.speak(ctx, 500).then((value) => {
      answer = value;
    });
    await settle();
    expect(answer).toBe('unset');
    expect(doubles.held).toHaveLength(1);

    const [held] = doubles.held;
    expect(held?.method).toBe('speak');
    expect(held?.context).toBe(ctx);
    expect(held?.budgetMs).toBe(500);
    expect(held?.signal).toBe(controller.signal);

    held?.resolve({ text: 'late line' });
    await settle();
    expect(answer).toEqual({ text: 'late line' });
  });

  it('contrast: a plain speak resolves at once and records no held call', async () => {
    const doubles = withBrainDoubles(scriptedBrainFactory().factory);
    const brain = brainFrom(doubles.factory);
    const controller = new AbortController();
    await expect(brain.speak(distinctiveContext('speak', controller.signal), 500)).resolves.toEqual({
      text: 'hello',
    });
    expect(doubles.held).toHaveLength(0);
  });

  it('release() settles a deferred call with the inner answer, and a later resolve is ignored', async () => {
    const doubles = withBrainDoubles(scriptedBrainFactory().factory, { speak: { kind: 'deferred' } });
    const brain = brainFrom(doubles.factory);
    const controller = new AbortController();
    const pending = brain.speak(distinctiveContext('speak', controller.signal), 500);
    const [held] = doubles.held;
    held?.release();
    held?.resolve({ text: 'ignored' });
    await expect(pending).resolves.toEqual({ text: 'hello' });
  });
});

describe('ENG-AI-02 malformed and rejecting Brain replies', () => {
  it('a malformed speak resolves with the configured wrong-shape value', async () => {
    const doubles = withBrainDoubles(scriptedBrainFactory().factory, {
      speak: { kind: 'malformed', value: { text: 42 } },
    });
    const brain = brainFrom(doubles.factory);
    const controller = new AbortController();
    await expect(brain.speak(distinctiveContext('speak', controller.signal), 500)).resolves.toEqual({
      text: 42,
    });
    expect(doubles.answers).toEqual([{ method: 'speak', outcome: 'resolved', signalAborted: false }]);
  });

  it('contrast: the plain speak returns a valid shape', async () => {
    const brain = brainFrom(withBrainDoubles(scriptedBrainFactory().factory).factory);
    const controller = new AbortController();
    await expect(brain.speak(distinctiveContext('speak', controller.signal), 500)).resolves.toEqual({
      text: 'hello',
    });
  });

  it('a rejecting vote rejects with the configured error and records the rejection', async () => {
    const doubles = withBrainDoubles(scriptedBrainFactory().factory, {
      vote: { kind: 'rejecting', error: new Error('scripted outage') },
    });
    const brain = brainFrom(doubles.factory);
    const controller = new AbortController();
    await expect(brain.vote(distinctiveContext('vote', controller.signal), 500)).rejects.toThrow(
      'scripted outage',
    );
    expect(doubles.answers).toEqual([{ method: 'vote', outcome: 'rejected', signalAborted: false }]);
  });

  it('contrast: a method without a plan still answers, so only the planned method rejects', async () => {
    const doubles = withBrainDoubles(scriptedBrainFactory().factory, {
      vote: { kind: 'rejecting', error: new Error('scripted outage') },
    });
    const brain = brainFrom(doubles.factory);
    const controller = new AbortController();
    await expect(brain.accuse(distinctiveContext('accuse', controller.signal), 500)).resolves.toEqual([
      'Ash',
    ]);
  });
});

describe('ENG-AI-02 abort-ignoring Brain replies', () => {
  it('answers after the fake-clock delay with the signal aborted, and a live call records false', async () => {
    const clock = createFakeClock(0);
    const doubles = withBrainDoubles(scriptedBrainFactory().factory, {
      speak: { kind: 'abortIgnoring', answerAfter: { clock, ms: 500 } },
    });
    const brain = brainFrom(doubles.factory);

    const aborted = new AbortController();
    let first: unknown = 'unset';
    brain.speak(distinctiveContext('speak', aborted.signal), 900).then((value) => {
      first = value;
    });
    aborted.abort();
    await clock.advance(499);
    expect(first).toBe('unset');
    await clock.advance(1);
    expect(first).toEqual({ text: 'hello' });
    expect(doubles.answers).toEqual([{ method: 'speak', outcome: 'resolved', signalAborted: true }]);
    expect(clock.pendingCount()).toBe(0);

    const live = new AbortController();
    let second: unknown = 'unset';
    brain.speak(distinctiveContext('speak', live.signal), 900).then((value) => {
      second = value;
    });
    await clock.advance(500);
    expect(second).toEqual({ text: 'hello' });
    expect(doubles.answers[1]).toEqual({ method: 'speak', outcome: 'resolved', signalAborted: false });
  });

  it('a release-style abort-ignoring call answers only on release', async () => {
    const doubles = withBrainDoubles(scriptedBrainFactory().factory, {
      vote: { kind: 'abortIgnoring', answerAfter: 'release' },
    });
    const brain = brainFrom(doubles.factory);
    const controller = new AbortController();
    const pending = brain.vote(distinctiveContext('vote', controller.signal), 500);
    controller.abort();
    await settle();
    expect(doubles.held).toHaveLength(1);
    doubles.held[0]?.release();
    await expect(pending).resolves.toBe('Ash');
    expect(doubles.answers[0]).toEqual({ method: 'vote', outcome: 'resolved', signalAborted: true });
  });
});

describe('ENG-MOCK-05 Brain factory shape through the doubles', () => {
  it('a wrapped Brain keeps exactly the optional methods of the inner Brain', () => {
    const withOptional = brainFrom(withBrainDoubles(scriptedBrainFactory().factory).factory);
    const withoutOptional = brainFrom(
      withBrainDoubles(scriptedBrainFactory({ optional: false }).factory).factory,
    );
    expect(typeof withOptional.statusVote).toBe('function');
    expect(withoutOptional.statusVote).toBeUndefined();
    expect(withoutOptional.react).toBeUndefined();
  });
});

describe('ENG-SCR-06 Moderator doubles', () => {
  it('a deferred screen stays pending until resolved and keeps its input', async () => {
    const doubles = withModeratorDouble(plainModerator(), { kind: 'deferred' });
    const controller = new AbortController();
    const input = screenInput(controller.signal);
    let verdict: unknown = 'unset';
    doubles.moderator.screen(input, 800).then((value) => {
      verdict = value;
    });
    await settle();
    expect(verdict).toBe('unset');
    expect(doubles.held[0]?.context).toBe(input);
    expect(doubles.held[0]?.budgetMs).toBe(800);

    doubles.held[0]?.resolve({ allowed: false, reason: 'Too loud.' });
    await settle();
    expect(verdict).toEqual({ allowed: false, reason: 'Too loud.' });
  });

  it('contrast: a plain screen allows at once and holds nothing', async () => {
    const doubles = withModeratorDouble(plainModerator());
    const controller = new AbortController();
    await expect(doubles.moderator.screen(screenInput(controller.signal), 800)).resolves.toEqual({
      allowed: true,
    });
    expect(doubles.held).toHaveLength(0);
  });

  it('a malformed screen resolves with the wrong-shape value', async () => {
    const doubles = withModeratorDouble(plainModerator(), {
      kind: 'malformed',
      value: { allowed: 'yes' },
    });
    const controller = new AbortController();
    await expect(doubles.moderator.screen(screenInput(controller.signal), 800)).resolves.toEqual({
      allowed: 'yes',
    });
  });

  it('a rejecting screen rejects, and the contrast plain screen does not', async () => {
    const rejecting = withModeratorDouble(plainModerator(), {
      kind: 'rejecting',
      error: new Error('screener down'),
    });
    const controller = new AbortController();
    await expect(rejecting.moderator.screen(screenInput(controller.signal), 800)).rejects.toThrow(
      'screener down',
    );
    const plain = withModeratorDouble(plainModerator());
    await expect(plain.moderator.screen(screenInput(controller.signal), 800)).resolves.toEqual({
      allowed: true,
    });
  });

  it('an abort-ignoring screen answers after the clock delay with the signal aborted', async () => {
    const clock = createFakeClock(0);
    const doubles = withModeratorDouble(plainModerator(), {
      kind: 'abortIgnoring',
      answerAfter: { clock, ms: 300 },
    });
    const controller = new AbortController();
    let verdict: unknown = 'unset';
    doubles.moderator.screen(screenInput(controller.signal), 800).then((value) => {
      verdict = value;
    });
    controller.abort();
    await clock.advance(300);
    expect(verdict).toEqual({ allowed: true });
    expect(doubles.answers).toEqual([{ method: 'screen', outcome: 'resolved', signalAborted: true }]);
  });
});

describe('ENG-AI-07 reference wrappers', () => {
  it('the reference Brain wrapper turns a rejection into the fallback, and the plain factory rejects', async () => {
    const behaviors = { speak: { reject: new Error('scripted outage') } };
    const wrapped = brainFrom(withReferenceWrapper(scriptedBrainFactory({ behaviors }).factory));
    const plain = brainFrom(scriptedBrainFactory({ behaviors }).factory);
    const controller = new AbortController();
    await expect(wrapped.speak(distinctiveContext('speak', controller.signal), 500)).resolves.toEqual({
      text: null,
    });
    await expect(plain.speak(distinctiveContext('speak', controller.signal), 500)).rejects.toThrow(
      'scripted outage',
    );
  });

  it('the reference wrapper passes the 01-contracts Brain conformance suite', async () => {
    expect(await runBrainConformance(withReferenceWrapper)).toEqual([]);
  });

  it('contrast: the identity wrapper fails the same conformance suite', async () => {
    expect((await runBrainConformance(identityBrainWrapper)).length).toBeGreaterThan(0);
  });

  it('the reference Moderator wrapper turns a rejection into the unverified strike', async () => {
    const controller = new AbortController();
    const rejecting = createScriptedModerator({
      kind: 'reject',
      error: new Error('screener down'),
    });
    const wrapped = withReferenceModerator(rejecting.moderator);
    await expect(wrapped.screen(screenInput(controller.signal), 800)).resolves.toEqual({
      allowed: false,
      reason:
        'The Narrator could not verify this message before the deadline. Please try again on your next turn.',
    });
  });

  it('contrast: without the wrapper the same rejection propagates', async () => {
    const controller = new AbortController();
    const rejecting = createScriptedModerator({
      kind: 'reject',
      error: new Error('screener down'),
    });
    await expect(rejecting.moderator.screen(screenInput(controller.signal), 800)).rejects.toThrow(
      'screener down',
    );
  });
});
