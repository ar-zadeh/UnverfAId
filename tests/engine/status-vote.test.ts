// Morning status vote (02-rules-engine task 7.2). Covers ENG-STAT-01 to ENG-STAT-09, ENG-AI-01,
// ENG-AI-02, ENG-AI-04, ENG-AI-05, ENG-AI-06, ENG-AI-07 (reference wrapper), ENG-LIFE-07, ENG-TRANS-04,
// ENG-TRANS-06, and ENG-NARR-03. Offline, fake clock, seeded rng, scripted or wrapped Brains. No
// Math.random and no Date.now.
//
// Private machinery is reached by bracket access. The kill helper edits a seat record of the private
// table. The vote is never held on Day 1 (build/03 section 5), so openVote holds every slot before Day 2
// (`holdUntilDayTwo`) and opens the first possible vote, the Day 2 morning. The day helper replaces the slots
// after the vote (discussion and later) with short holds, so a test can reach Day 3 and Day 4. Every accepted case
// has a contrasting case.

import { afterEach, describe, expect, it } from 'vitest';
import type { Game } from '../../src/server/game.js';
import type { Phase, PublicState, ServerMessage } from '../../src/shared/protocol.js';
import { settle } from '../helpers/fake-clock.js';
import { scriptedBrainFactory, type BrainCall, type ScriptedBrainFactory } from '../helpers/scripted-brain.js';
import { createGame, STEP_MS, type CreateGameOptions, type GameDriver } from '../helpers/game-driver.js';
import { withBrainDoubles, withReferenceWrapper } from '../helpers/engine-doubles.js';
import type { RecordingHost } from '../helpers/recording-host.js';
import { codenameOf, createDriverRegistry, holdUntilDayTwo, humanSeatsOf, killSeats, lastPubOf, livingCodenamesOf, narrowTo, phaseEndOf, stepUntil, requireLastState, seatAt } from '../helpers/engine-fixtures.js';

/** The status window: `statusVoteMs(30)` = min(15 000, 30 000) ms, unscaled. */
const WINDOW_MS = 15_000;
/** The AI budget margin: min(300, 10 % of the window). */
const AI_MARGIN_MS = 300;
/** The budget of every status-vote AI call: the window minus the margin. */
const AI_BUDGET_MS = 14_700;
/** The result hold: RESULT_MS at pauseScale 1. */
const RESULT_HOLD_MS = 9_000;
/** Step limit of the stepping helper. A day takes about 30 steps, so this covers three days. */
const MAX_STEPS = 600;

/** 6 living players: 4 humans and 2 AI (mode 'ai'). The 4 humans are the Hunters. Required: 4. */
const SIX: CreateGameOptions = { mode: 'ai', humans: 4, ais: 2, seed: 11 };
/** 7 living players: 4 humans and 3 AI (mode 'ai'). Required: 4. */
const SEVEN: CreateGameOptions = { mode: 'ai', humans: 4, ais: 3, seed: 11 };

const drivers = createDriverRegistry();

afterEach(() => {
  drivers.abortAll();
});

/**
 * Status reports are a host setting that is off by default (build/03 section 5). Every game in this file exercises
 * the vote, so it turns the setting on, and a test's own `config` is merged over it.
 */
function voteGame(options: CreateGameOptions): GameDriver {
  return drivers.track(createGame({ ...options, config: { statusReports: true, ...options.config } }));
}

/**
 * Builds a driver, applies `prepare` before the Game starts, starts it, and steps to the status window of
 * Day 2, the first morning that can hold one. Day 1 and the blackout after it are short holds, so nobody dies
 * and no Brain is asked before the window. The window is open when this returns.
 */
async function openVote(
  options: CreateGameOptions,
  prepare: (driver: GameDriver) => void = () => {},
): Promise<GameDriver> {
  const driver = voteGame(options);
  holdUntilDayTwo(driver);
  prepare(driver);
  void driver.run();
  await driver.advanceToPhase('day_status_vote');
  return driver;
}

/** The raised hands in the snapshot, or an empty list when no vote is recorded. */
function handsOf(driver: GameDriver): number[] {
  return driver.game.snapshot().statusVote?.raisedSeats ?? [];
}

/** The living human seats, ascending. */
function livingHumans(driver: GameDriver): number[] {
  const alive = new Set(driver.game.snapshot().seats.filter((seat) => seat.alive).map((seat) => seat.seat));
  return humanSeatsOf(driver.game).filter((seat) => alive.has(seat));
}

/** Sends a raised hand from each seat, in the order given. */
function raise(driver: GameDriver, seats: readonly number[]): void {
  for (const seat of seats) {
    driver.sendAs(seat, { t: 'status_vote', raised: true });
  }
}

/** Sends a lowered hand from each seat, in the order given. */
function lower(driver: GameDriver, seats: readonly number[]): void {
  for (const seat of seats) {
    driver.sendAs(seat, { t: 'status_vote', raised: false });
  }
}

/** Advances the clock to the close of the open window. The close timer fires at that moment. */
async function closeWindow(driver: GameDriver): Promise<void> {
  await driver.clock.advanceTo(phaseEndOf(driver.game));
}

/** How many state pushes reached the member so far. */
function stateCount(host: RecordingHost, memberId: string): number {
  return host.messagesTo(memberId, 'state').length;
}

/** Every Brain call of the statusVote method, across every scripted Brain. */
function statusCalls(scripted: ScriptedBrainFactory): BrainCall[] {
  return scripted.brains.flatMap((handle) => handle.calls).filter((call) => call.method === 'statusVote');
}

/**
 * Replaces the placeholder slots after the vote with short holds, so the day loop reaches Day 2 and Day 3. Each
 * hold sets its phase and waits `holdMs` on the Clock. The status vote itself is not changed.
 */
function passDayPhases(driver: GameDriver, holdMs = 1_000): void {
  const { game, clock } = driver;
  const hold = async (phase: Phase): Promise<void> => {
    game['beginPhase'](phase);
    await game['waitUntil'](clock.now() + holdMs);
  };
  game['discussion'] = () => hold('day_discussion');
  game['accusations'] = () => hold('day_accuse');
  game['dayResultNoTrial'] = () => hold('day_result');
  game['blackout'] = () => hold('blackout');
  game['lightsOn'] = () => hold('lights_on');
}

/** Every message that reached any member, in member order and send order, and the Transcript entries. */
function everything(driver: GameDriver): { messages: ServerMessage[]; entries: unknown[] } {
  const messages = driver.host.members().flatMap((memberId) => [...driver.host.inbox(memberId)]);
  return { messages, entries: [...driver.game['log'].entries()] };
}

/**
 * The leak check for team counts. It flags a count key (`hunters` or `infiltrators`) in a message or a Transcript
 * entry, a published `latestStatusReport`, and a vote narration that states a count of Hunters or Infiltrators.
 * It returns one text per finding. An empty list means no leak.
 */
const COUNT_KEY = /"(hunters|infiltrators)"\s*:/;
const COUNT_TEXT = /\b\d+ (Hunters?|Infiltrators?)\b/;
function countLeaks(messages: readonly ServerMessage[], entries: readonly unknown[]): string[] {
  const found: string[] = [];
  messages.forEach((message, index) => {
    if (COUNT_KEY.test(JSON.stringify(message))) {
      found.push(`message ${index} carries a count key`);
    }
    if (message.t === 'state' && message.pub.latestStatusReport !== null) {
      found.push(`message ${index} publishes latestStatusReport`);
    }
    if (message.t === 'narration' && message.kind === 'vote' && COUNT_TEXT.test(message.text)) {
      found.push(`message ${index} announces a team count`);
    }
  });
  entries.forEach((entry, index) => {
    if (COUNT_KEY.test(JSON.stringify(entry))) {
      found.push(`transcript entry ${index} carries a count key`);
    }
  });
  return found;
}

// ---------------------------------------------------------------------------------------------
// ENG-STAT-01, ENG-STAT-02: the vote opens on Day 2 with its public fields and announcement
// ---------------------------------------------------------------------------------------------

describe('ENG-STAT-01 and ENG-STAT-02: Day 2 opens a status vote', () => {
  it('ENG-STAT-01 Day 2 opens the vote before discussion, with two reports left and no hands', async () => {
    const driver = await openVote(SIX);
    const snap = driver.game.snapshot();

    expect(snap.phase).toBe('day_status_vote');
    expect(snap.dayNumber).toBe(2);
    expect(snap.statusReportsRemaining).toBe(2);
    expect(snap.statusVote).toEqual({
      raisedSeats: [],
      eligible: 6,
      required: 4,
      open: true,
      resolved: false,
      approved: null,
    });
  });

  it('ENG-STAT-02 eligible is the living count and required is floor(eligible / 2) + 1', async () => {
    const six = await openVote(SIX);
    expect(six.game.snapshot().statusVote).toMatchObject({ eligible: 6, required: 4 });

    const seven = await openVote(SEVEN);
    expect(seven.game.snapshot().statusVote).toMatchObject({ eligible: 7, required: 4 });
  });

  it('ENG-STAT-02 the window is statusVoteMs(voteSeconds): 15 000 ms at the default, 5 000 ms at voteSeconds 5', async () => {
    const driver = await openVote(SIX);
    expect(phaseEndOf(driver.game) - driver.clock.now()).toBe(WINDOW_MS);

    const short = await openVote({ ...SIX, config: { voteSeconds: 5 } });
    expect(phaseEndOf(short.game) - short.clock.now()).toBe(5_000);
  });

  it('ENG-STAT-02 the window stays unscaled at pauseScale 0.5 (the player-facing clock)', async () => {
    const driver = await openVote({ ...SIX, pauseScale: 0.5 });
    expect(phaseEndOf(driver.game) - driver.clock.now()).toBe(WINDOW_MS);
  });

  it('ENG-STAT-02, ENG-NARR-03 statusVoteStart reaches every member as a vote narration and is logged', async () => {
    const driver = await openVote({ ...SIX, extraMembers: ['spectator'] });
    const text =
      'Before discussion, raise your hand if you want a status report. 4 hands are needed. The table has 2 reports left for the whole game. A failed vote spends none.';

    for (const memberId of driver.host.members()) {
      expect(driver.host.messagesTo(memberId, 'narration')).toContainEqual({ t: 'narration', text, kind: 'vote' });
    }
    expect(driver.game['log'].entries()).toContainEqual(expect.objectContaining({ kind: 'narration', text }));
  });

  it('ENG-TRANS-06 the Day 2 header is in the Transcript', async () => {
    const driver = await openVote(SIX);
    expect(driver.game['log'].entries()).toContainEqual(
      expect.objectContaining({ kind: 'phase', phase: 'day', number: 2 }),
    );
  });

  it('ENG-STAT-02 the public state carries the open vote and no report', async () => {
    const driver = await openVote(SIX);
    expect(lastPubOf(driver.host, 'h0')).toMatchObject({
      phase: 'day_status_vote',
      statusReportsRemaining: 2,
      latestStatusReport: null,
      statusVote: { hands: [], eligible: 6, required: 4, resolved: false, approved: null },
    });
  });
});

// ---------------------------------------------------------------------------------------------
// build/03 section 5: never on Day 1. Nobody has been voted out yet, so a report would only repeat the dealt
// counts. These run the real Day 1, with no held slots.
// ---------------------------------------------------------------------------------------------

describe('never on Day 1: the first possible vote is the Day 2 morning', () => {
  /** Quiet AI that would raise a status hand whenever asked. */
  function eagerAi(): ScriptedBrainFactory {
    return scriptedBrainFactory({
      behaviors: {
        speak: () => ({ text: null }),
        accuse: () => [],
        vote: () => null,
        react: () => null,
        challenge: () => false,
        statusVote: () => true,
      },
    });
  }

  it('with statusReports on, Day 1 goes straight to the discussion: no vote state, no AI statusVote call, and 2 reports left', async () => {
    const scripted = eagerAi();
    const driver = voteGame({ ...SIX, brain: scripted.factory, extraMembers: ['spectator'] });
    expect(driver.game.snapshot().config.statusReports).toBe(true);
    void driver.run();
    const dayOne: Phase[] = [];

    await stepUntil(
      driver,
      () => driver.game.phase === 'blackout',
      () => {
        if (driver.game.snapshot().dayNumber === 1) dayOne.push(driver.game.phase);
      },
    );
    await settle();

    expect(dayOne[0]).toBe('day_discussion');
    expect(dayOne).not.toContain('day_status_vote');
    expect(statusCalls(scripted)).toEqual([]);
    expect(driver.game.snapshot()).toMatchObject({ statusReportsRemaining: 2, statusVote: null, latestStatusReport: null });
    for (const memberId of driver.host.members()) {
      for (const state of driver.host.messagesTo(memberId, 'state')) {
        expect(state.pub.phase).not.toBe('day_status_vote');
        expect(state.pub.statusVote).toBeNull();
        expect(state.pub.statusReportsRemaining).toBe(2);
      }
      expect(driver.host.messagesTo(memberId, 'narration').some((message) => /status report/i.test(message.text))).toBe(false);
    }
    expect(JSON.stringify(driver.game['log'].entries())).not.toMatch(/"kind":"status(Vote|Report)"/);
  });

  it('contrast: Day 2 opens the vote before the first speaking turn, and asks each living AI once', async () => {
    const scripted = eagerAi();
    const driver = voteGame({ ...SIX, brain: scripted.factory });
    void driver.run();
    const dayTwo: string[] = [];

    await stepUntil(
      driver,
      () => driver.game.snapshot().dayNumber === 2 && driver.game.snapshot().turn !== null,
      () => {
        const snap = driver.game.snapshot();
        if (snap.dayNumber === 2) dayTwo.push(`${snap.phase}:${snap.turn === null ? 'no turn' : 'turn'}`);
      },
    );

    expect(dayTwo[0]).toBe('day_status_vote:no turn');
    const firstTurn = dayTwo.findIndex((entry) => entry.endsWith(':turn'));
    expect(firstTurn).toBeGreaterThan(0);
    expect(dayTwo[firstTurn]).toBe('day_discussion:turn');
    const living = driver.game.snapshot().seats.filter((seat) => seat.alive && driver.aiSeats.includes(seat.seat));
    expect(statusCalls(scripted)).toHaveLength(living.length);
    expect(statusCalls(scripted).every((call) => call.ctx.day === 2)).toBe(true);
    expect(driver.game['log'].entries()).toContainEqual(expect.objectContaining({ kind: 'statusVote', day: 2 }));
  });
});

// ---------------------------------------------------------------------------------------------
// ENG-STAT-05, ENG-STAT-07: the thresholds, each with a contrast one hand short
// ---------------------------------------------------------------------------------------------

const THRESHOLDS = [
  { living: 3, required: 2, short: 1 },
  { living: 4, required: 3, short: 2 },
  { living: 5, required: 3, short: 2 },
  { living: 7, required: 4, short: 3 },
] as const;

describe('ENG-STAT-05 and ENG-STAT-07: thresholds', () => {
  it.each(THRESHOLDS)(
    'ENG-STAT-05 with $living living players, $required raised hands approve the vote',
    async ({ living, required }) => {
      const driver = await openVote(SEVEN, (d) => narrowTo(d, living));
      expect(driver.game.snapshot().statusVote).toMatchObject({ eligible: living, required });
      expect(livingHumans(driver).length).toBeGreaterThanOrEqual(required);

      raise(driver, livingHumans(driver).slice(0, required));
      await closeWindow(driver);

      expect(driver.game.snapshot().statusVote).toMatchObject({ resolved: true, approved: true });
      expect(driver.game.snapshot().latestStatusReport).not.toBeNull();
      expect(driver.game.snapshot().statusReportsRemaining).toBe(1);
    },
  );

  it.each(THRESHOLDS)(
    'ENG-STAT-07 contrast: with $living living players, $short raised hands are one hand short and reject',
    async ({ living, short }) => {
      const driver = await openVote(SEVEN, (d) => narrowTo(d, living));
      raise(driver, livingHumans(driver).slice(0, short));
      await closeWindow(driver);

      expect(driver.game.snapshot().statusVote).toMatchObject({ resolved: true, approved: false });
      expect(driver.game.snapshot().latestStatusReport).toBeNull();
      expect(driver.game.snapshot().statusReportsRemaining).toBe(2);
    },
  );

  it('ENG-STAT-05 a hand that is raised and then removed by death does not count', async () => {
    const driver = await openVote(SEVEN, (d) => narrowTo(d, 4));
    const living = livingHumans(driver);
    raise(driver, living.slice(0, 3));
    killSeats(driver.game, [seatAt(living, 2)]);
    await closeWindow(driver);

    // Three hands were up, but the third seat died. Two living hands are below the required three.
    expect(driver.game.snapshot().statusVote).toMatchObject({ approved: false });
    expect(driver.game.snapshot().statusVote?.raisedSeats).toEqual(living.slice(0, 2));
    expect(driver.game.snapshot().latestStatusReport).toBeNull();
  });

  it('ENG-STAT-05 contrast: the same three hands approve when the third seat is still alive', async () => {
    const driver = await openVote(SEVEN, (d) => narrowTo(d, 4));
    const living = livingHumans(driver);
    raise(driver, living.slice(0, 3));
    await closeWindow(driver);

    expect(driver.game.snapshot().statusVote).toMatchObject({ approved: true });
  });
});

// ---------------------------------------------------------------------------------------------
// ENG-STAT-03: live hands and the deadline
// ---------------------------------------------------------------------------------------------

describe('ENG-STAT-03: live hands', () => {
  it('ENG-STAT-03 a raised hand is published at once to every member', async () => {
    const driver = await openVote(SIX);
    const seat = seatAt(livingHumans(driver), 0);
    const before = stateCount(driver.host, 'h0');

    raise(driver, [seat]);

    expect(lastPubOf(driver.host, 'h0').statusVote?.hands).toEqual([seat]);
    expect(stateCount(driver.host, 'h0')).toBe(before + 1);
  });

  it('ENG-STAT-03 a repeated raise is idempotent: the hands stay the same and nothing is pushed again', async () => {
    const driver = await openVote(SIX);
    const seat = seatAt(livingHumans(driver), 0);
    raise(driver, [seat]);
    const afterFirst = stateCount(driver.host, 'h0');

    raise(driver, [seat]);

    expect(handsOf(driver)).toEqual([seat]);
    expect(stateCount(driver.host, 'h0')).toBe(afterFirst);
  });

  it('ENG-STAT-03 lowering a raised hand removes it; lowering a hand never raised changes nothing', async () => {
    const driver = await openVote(SIX);
    const living = livingHumans(driver);
    const first = seatAt(living, 0);
    const second = seatAt(living, 1);
    raise(driver, [first]);
    lower(driver, [first]);
    expect(handsOf(driver)).toEqual([]);
    expect(lastPubOf(driver.host, 'h0').statusVote?.hands).toEqual([]);

    const before = stateCount(driver.host, 'h0');
    lower(driver, [second]);
    expect(handsOf(driver)).toEqual([]);
    expect(stateCount(driver.host, 'h0')).toBe(before);
  });

  it('ENG-STAT-03 hands stay in ascending seat order whatever the order of the messages', async () => {
    const driver = await openVote(SIX);
    const living = livingHumans(driver);
    raise(driver, [...living].reverse());

    expect(handsOf(driver)).toEqual(living);
    expect(lastPubOf(driver.host, 'h0').statusVote?.hands).toEqual(living);
  });

  it('ENG-STAT-03 an eliminated sender is ignored, and a living player still counts', async () => {
    const driver = await openVote(SIX);
    const living = livingHumans(driver);
    const dead = seatAt(living, 0);
    const alive = seatAt(living, 1);
    killSeats(driver.game, [dead]);

    raise(driver, [dead]);
    expect(handsOf(driver)).toEqual([]);

    raise(driver, [alive]);
    expect(handsOf(driver)).toEqual([alive]);
  });

  it('ENG-STAT-03 a seatless member is ignored, and a seated player still counts', async () => {
    const driver = await openVote({ ...SIX, extraMembers: ['spectator'] });
    const before = stateCount(driver.host, 'h0');

    driver.game.handle('spectator', { t: 'status_vote', raised: true });
    expect(handsOf(driver)).toEqual([]);
    expect(stateCount(driver.host, 'h0')).toBe(before);

    const seat = seatAt(livingHumans(driver), 0);
    raise(driver, [seat]);
    expect(handsOf(driver)).toEqual([seat]);
  });

  it('ENG-STAT-03 a raise at deadline - 1 counts; at the deadline it is ignored, before the timer runs', async () => {
    const driver = await openVote(SIX);
    const endsAt = phaseEndOf(driver.game);
    const living = livingHumans(driver);
    const seatFirst = seatAt(living, 0);
    const seatSecond = seatAt(living, 1);

    driver.clock.setNowWithoutTimers(endsAt - 1);
    raise(driver, [seatFirst]);
    expect(handsOf(driver)).toEqual([seatFirst]);

    driver.clock.setNowWithoutTimers(endsAt);
    raise(driver, [seatSecond]);
    lower(driver, [seatFirst]);
    expect(handsOf(driver)).toEqual([seatFirst]);

    await driver.clock.advance(0);
    expect(driver.game.snapshot().statusVote).toMatchObject({ resolved: true, approved: false });
  });

  it('ENG-STAT-03 a raise after the timer has closed the window is ignored', async () => {
    const driver = await openVote(SIX);
    const seat = seatAt(livingHumans(driver), 0);
    await closeWindow(driver);

    raise(driver, [seat]);

    expect(handsOf(driver)).toEqual([]);
    expect(driver.game.snapshot().statusVote).toMatchObject({ open: false, resolved: true });
  });
});

// ---------------------------------------------------------------------------------------------
// ENG-STAT-04, ENG-AI-01, ENG-AI-02, ENG-AI-04, ENG-AI-05, ENG-AI-06: the AI asks
// ---------------------------------------------------------------------------------------------

describe('ENG-STAT-04 and ENG-AI-01: the AI asks', () => {
  it('ENG-STAT-04 each living AI is asked exactly once, with reportsRemaining, required, and budget = window - margin', async () => {
    const scripted = scriptedBrainFactory({ behaviors: { statusVote: false } });
    const driver = await openVote({ ...SIX, brain: scripted.factory });
    await closeWindow(driver);

    const calls = statusCalls(scripted);
    expect(calls).toHaveLength(2);
    for (const handle of scripted.brains) {
      expect(handle.calls.filter((call) => call.method === 'statusVote')).toHaveLength(1);
    }
    for (const call of calls) {
      expect(call.budgetMs).toBe(AI_BUDGET_MS);
      expect(call.ctx).toMatchObject({ reportsRemaining: 2, required: 4, day: 2 });
    }
  });

  it('ENG-AI-01 the status context carries the base fields and the two status fields, and no hidden count', async () => {
    const scripted = scriptedBrainFactory({ behaviors: { statusVote: false } });
    const driver = await openVote({ ...SIX, brain: scripted.factory });
    const living = livingCodenamesOf(driver.game);
    await closeWindow(driver);

    const [call] = statusCalls(scripted);
    if (call === undefined) {
      throw new Error('no statusVote call was made');
    }
    expect(Object.keys(call.ctx).sort()).toEqual([
      'allies',
      'day',
      'living',
      'reportsRemaining',
      'required',
      'signal',
      'transcript',
    ]);
    expect(call.ctx).toMatchObject({ transcript: expect.any(String), living, allies: expect.any(Array), day: 2 });
    expect(JSON.stringify(call.ctx)).not.toMatch(COUNT_KEY);
  });

  it('ENG-STAT-08 the status announcements are rendered locally: the only Brain method the vote calls is statusVote', async () => {
    const scripted = scriptedBrainFactory({ behaviors: { statusVote: false } });
    const driver = await openVote({ ...SIX, brain: scripted.factory });
    raise(driver, humanSeatsOf(driver.game).slice(0, 3));
    await closeWindow(driver);

    const methods = scripted.brains.flatMap((handle) => handle.calls.map((call) => call.method));
    expect(methods).toEqual(['statusVote', 'statusVote']);
    expect(driver.host.messagesTo('h0', 'narration').length).toBeGreaterThan(0);
  });

  it('ENG-TRANS-04 the first vote follows the first blackout, so each AI Infiltrator is told its partner', async () => {
    const scripted = scriptedBrainFactory({ behaviors: { statusVote: false } });
    const driver = await openVote({ ...SIX, brain: scripted.factory });
    await closeWindow(driver);

    const aiSeats = [...driver.aiSeats];
    scripted.brains.forEach((handle, index) => {
      const seat = scripted.received[index]?.identity.seat;
      const partners = aiSeats.filter((other) => other !== seat).map((other) => codenameOf(driver.game, other));
      const asks = handle.calls.filter((call) => call.method === 'statusVote');
      expect(asks).toHaveLength(1);
      expect(asks[0]?.ctx.allies).toEqual(partners);
    });
  });

  it('ENG-STAT-04 a true answer that arrives in the window raises the AI hand at once', async () => {
    const doubles = withBrainDoubles(scriptedBrainFactory({ behaviors: { statusVote: true } }).factory, {
      statusVote: { kind: 'deferred' },
    });
    const driver = await openVote({ ...SIX, brain: doubles.factory });
    await settle();
    const aiSeats = [...driver.aiSeats].sort((a, b) => a - b);
    expect(doubles.held).toHaveLength(2);

    const before = stateCount(driver.host, 'h0');
    doubles.held[0]?.resolve(true);
    await settle();

    expect(handsOf(driver)).toEqual([seatAt(aiSeats, 0)]);
    expect(stateCount(driver.host, 'h0')).toBe(before + 1);
  });

  it('ENG-STAT-04 contrast: a false answer raises nothing and pushes nothing', async () => {
    const doubles = withBrainDoubles(scriptedBrainFactory({ behaviors: { statusVote: false } }).factory, {
      statusVote: { kind: 'deferred' },
    });
    const driver = await openVote({ ...SIX, brain: doubles.factory });
    await settle();
    const before = stateCount(driver.host, 'h0');

    doubles.held[0]?.resolve(false);
    await settle();

    expect(handsOf(driver)).toEqual([]);
    expect(stateCount(driver.host, 'h0')).toBe(before);
  });

  it('ENG-STAT-04 an AI whose Brain has no statusVote method abstains without a call', async () => {
    const scripted = scriptedBrainFactory({ optional: false });
    const driver = await openVote({ ...SIX, brain: scripted.factory });
    await settle();
    await closeWindow(driver);

    expect(scripted.brains.every((handle) => !('statusVote' in handle.brain))).toBe(true);
    expect(statusCalls(scripted)).toEqual([]);
    expect(handsOf(driver)).toEqual([]);
    expect(driver.game.snapshot().statusVote).toMatchObject({ resolved: true, approved: false });
  });

  it('ENG-STAT-04 contrast: with statusVote present and true, both AI raise their hands', async () => {
    const scripted = scriptedBrainFactory({ optional: true, behaviors: { statusVote: true } });
    const driver = await openVote({ ...SIX, brain: scripted.factory });
    await settle();

    expect(handsOf(driver)).toEqual([...driver.aiSeats].sort((a, b) => a - b));
  });

  it('ENG-STAT-04 a rejecting call abstains; contrast: the same AI with a resolved true raises', async () => {
    const rejected = scriptedBrainFactory({ behaviors: { statusVote: { reject: new Error('provider down') } } });
    const failing = await openVote({ ...SIX, brain: rejected.factory });
    await settle();
    expect(handsOf(failing)).toEqual([]);
    expect(statusCalls(rejected)).toHaveLength(2);

    const working = await openVote({ ...SIX, brain: scriptedBrainFactory({ behaviors: { statusVote: true } }).factory });
    await settle();
    expect(handsOf(working)).toHaveLength(2);
  });

  it('ENG-AI-02 a rejection injected through withBrainDoubles abstains', async () => {
    const doubles = withBrainDoubles(scriptedBrainFactory({ behaviors: { statusVote: true } }).factory, {
      statusVote: { kind: 'rejecting', error: new Error('boom') },
    });
    const driver = await openVote({ ...SIX, brain: doubles.factory });
    await settle();
    expect(handsOf(driver)).toEqual([]);
  });

  it.each([['yes'], [1], [null], [{ raise: true }]])(
    'ENG-AI-02, ENG-STAT-04 a malformed answer (%j) abstains',
    async (value) => {
      const scripted = scriptedBrainFactory({ behaviors: { statusVote: true } });
      const doubles = withBrainDoubles(scripted.factory, { statusVote: { kind: 'malformed', value } });
      const driver = await openVote({ ...SIX, brain: doubles.factory });
      await settle();
      await closeWindow(driver);

      expect(handsOf(driver)).toEqual([]);
      expect(driver.game.snapshot().statusVote).toMatchObject({ approved: false });
    },
  );

  it('ENG-STAT-04 contrast: a well-formed true through the same doubles raises both AI hands', async () => {
    const doubles = withBrainDoubles(scriptedBrainFactory({ behaviors: { statusVote: true } }).factory, {});
    const driver = await openVote({ ...SIX, brain: doubles.factory });
    await settle();

    expect(handsOf(driver)).toEqual([...driver.aiSeats].sort((a, b) => a - b));
  });

  it('ENG-STAT-04 an answer one millisecond before the call deadline counts', async () => {
    const doubles = withBrainDoubles(scriptedBrainFactory({ behaviors: { statusVote: true } }).factory, {
      statusVote: { kind: 'deferred' },
    });
    const driver = await openVote({ ...SIX, brain: doubles.factory });
    await settle();
    const callDeadline = phaseEndOf(driver.game) - AI_MARGIN_MS;

    await driver.clock.advanceTo(callDeadline - 1);
    for (const held of doubles.held) {
      held.resolve(true);
    }
    await settle();

    expect(handsOf(driver)).toEqual([...driver.aiSeats].sort((a, b) => a - b));
  });

  it('ENG-AI-02 at the call deadline with no answer the call falls back to false, so no hand is raised', async () => {
    const doubles = withBrainDoubles(scriptedBrainFactory({ behaviors: { statusVote: true } }).factory, {
      statusVote: { kind: 'deferred' },
    });
    const driver = await openVote({ ...SIX, brain: doubles.factory });
    await settle();
    const callDeadline = phaseEndOf(driver.game) - AI_MARGIN_MS;

    await driver.clock.advanceTo(callDeadline);
    await settle();
    for (const held of doubles.held) {
      held.resolve(true);
    }
    await settle();

    expect(handsOf(driver)).toEqual([]);
    expect(doubles.held.every((held) => held.signal.aborted)).toBe(true);
  });

  it('ENG-AI-05 an answer that arrives after the window closed is ignored, and the AI signal is aborted at the close', async () => {
    const doubles = withBrainDoubles(scriptedBrainFactory({ behaviors: { statusVote: true } }).factory, {
      statusVote: { kind: 'deferred' },
    });
    const driver = await openVote({ ...SIX, brain: doubles.factory });
    await settle();
    expect(doubles.held.every((held) => !held.signal.aborted)).toBe(true);

    await closeWindow(driver);
    expect(doubles.held.every((held) => held.signal.aborted)).toBe(true);

    for (const held of doubles.held) {
      held.resolve(true);
    }
    await settle();
    expect(handsOf(driver)).toEqual([]);
    expect(driver.game.snapshot().statusVote).toMatchObject({ resolved: true, approved: false });
  });

  it('ENG-AI-05 an abort-ignoring answer released after the close is discarded; contrast: one released in the window counts', async () => {
    const doubles = withBrainDoubles(scriptedBrainFactory({ behaviors: { statusVote: true } }).factory, {
      statusVote: { kind: 'abortIgnoring', answerAfter: 'release' },
    });
    const driver = await openVote({ ...SIX, brain: doubles.factory });
    await settle();
    const aiSeats = [...driver.aiSeats].sort((a, b) => a - b);
    expect(doubles.held).toHaveLength(2);

    doubles.held[0]?.release();
    await settle();
    expect(handsOf(driver)).toEqual([seatAt(aiSeats, 0)]);

    await closeWindow(driver);
    doubles.held[1]?.release();
    await settle();
    expect(handsOf(driver)).toEqual([seatAt(aiSeats, 0)]);
    expect(driver.game.snapshot().statusVote).toMatchObject({ approved: false });
  });

  it('ENG-LIFE-04 abort in the window aborts the AI call signals and resolves the run as aborted', async () => {
    const doubles = withBrainDoubles(scriptedBrainFactory({ behaviors: { statusVote: true } }).factory, {
      statusVote: { kind: 'deferred' },
    });
    const driver = await openVote({ ...SIX, brain: doubles.factory });
    await settle();
    expect(doubles.held.every((held) => !held.signal.aborted)).toBe(true);

    driver.game.abort();

    expect(doubles.held.every((held) => held.signal.aborted)).toBe(true);
    await expect(driver.run()).resolves.toEqual({ kind: 'aborted' });
  });
});

// ---------------------------------------------------------------------------------------------
// ENG-LIFE-07, ENG-AI-06: no Audience, no call, and calls resume at the next vote
// ---------------------------------------------------------------------------------------------

describe('ENG-AI-06 and ENG-LIFE-07: the Audience gate', () => {
  it('ENG-AI-06 with no Audience no call starts, the window still runs its clock, and calls resume at the next day vote once an Audience returns', async () => {
    const scripted = scriptedBrainFactory({ behaviors: { statusVote: true } });
    const driver = voteGame({ ...SIX, brain: scripted.factory });
    for (const memberId of driver.host.members()) {
      driver.host.setConnected(memberId, false);
    }
    passDayPhases(driver);
    void driver.run();
    await driver.advanceToPhase('day_status_vote');
    expect(driver.game.snapshot().statusVote).toMatchObject({ open: true, eligible: 6 });

    await closeWindow(driver);

    expect(statusCalls(scripted)).toEqual([]);
    expect(driver.game.snapshot().statusVote).toMatchObject({ resolved: true, approved: false });

    driver.host.setConnected('h0', true);
    await stepUntil(driver, () => driver.game.phase === 'day_status_vote' && driver.game.snapshot().dayNumber === 3);

    expect(statusCalls(scripted)).toHaveLength(2);
    for (const call of statusCalls(scripted)) {
      expect(call.ctx).toMatchObject({ reportsRemaining: 2, day: 3 });
    }
  });

  it('ENG-AI-06 contrast: with an Audience connected, Day 2 asks each AI once', async () => {
    const scripted = scriptedBrainFactory({ behaviors: { statusVote: true } });
    const driver = await openVote({ ...SIX, brain: scripted.factory });
    await settle();

    expect(statusCalls(scripted)).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------------------------
// ENG-STAT-05, ENG-STAT-06, ENG-STAT-07: the close, the hold, the approved report, the rejection
// ---------------------------------------------------------------------------------------------

describe('ENG-STAT-05 and ENG-STAT-06: the close and the hold', () => {
  it('ENG-STAT-05 the close is published before the hold, and the phase holds for RESULT_MS', async () => {
    const driver = await openVote(SIX);
    const endsAt = phaseEndOf(driver.game);

    await driver.clock.advanceTo(endsAt);

    expect(lastPubOf(driver.host, 'h0').statusVote).toMatchObject({ hands: [], resolved: true, approved: false });
    expect(phaseEndOf(driver.game)).toBe(endsAt + RESULT_HOLD_MS);
    await driver.clock.advanceTo(endsAt + RESULT_HOLD_MS - 1);
    expect(driver.game.phase).toBe('day_status_vote');

    await driver.clock.advance(1);
    expect(driver.game.phase).toBe('day_discussion');
    expect(driver.game.snapshot().statusVote).toBeNull();
  });

  it('ENG-STAT-05 contrast: at pauseScale 0.5 the hold is 4 500 ms and the window is still 15 000 ms', async () => {
    const driver = await openVote({ ...SIX, pauseScale: 0.5 });
    const endsAt = phaseEndOf(driver.game);
    expect(endsAt - driver.clock.now()).toBe(WINDOW_MS);

    await driver.clock.advanceTo(endsAt);
    expect(phaseEndOf(driver.game)).toBe(endsAt + 4_500);
    await driver.clock.advanceTo(endsAt + 4_499);
    expect(driver.game.phase).toBe('day_status_vote');
    await driver.clock.advance(1);
    expect(driver.game.phase).toBe('day_discussion');
  });
});

describe('ENG-STAT-06: an approved report', () => {
  it('ENG-STAT-06 an approved vote spends one report and publishes the exact living counts', async () => {
    const driver = await openVote(SIX);
    raise(driver, humanSeatsOf(driver.game));
    await closeWindow(driver);

    const snap = driver.game.snapshot();
    expect(snap.statusReportsRemaining).toBe(1);
    expect(snap.latestStatusReport).toEqual({ day: 2, hunters: 4, infiltrators: 2 });
    expect(lastPubOf(driver.host, 'h0').latestStatusReport).toEqual({ day: 2, hunters: 4, infiltrators: 2 });
    expect(snap.statusVote).toMatchObject({ approved: true, resolved: true });
  });

  it('ENG-STAT-06 the Guardian and the Examiner are counted as Hunters', async () => {
    const driver = await openVote(SIX);
    const roles = driver.game.snapshot().seats.map((seat) => seat.role);
    expect(roles).toEqual(expect.arrayContaining(['guardian', 'examiner']));

    raise(driver, humanSeatsOf(driver.game));
    await closeWindow(driver);

    expect(driver.game.snapshot().latestStatusReport).toEqual({ day: 2, hunters: 4, infiltrators: 2 });
  });

  it('ENG-STAT-06 contrast: with the Guardian and Examiner switched off, the same four Hunters are plain hunters and the count is still four', async () => {
    const driver = await openVote({ ...SIX, config: { enableGuardian: false, enableExaminer: false } });
    const roles = driver.game.snapshot().seats.map((seat) => seat.role);
    expect(roles).not.toEqual(expect.arrayContaining(['guardian', 'examiner']));

    raise(driver, humanSeatsOf(driver.game));
    await closeWindow(driver);

    expect(driver.game.snapshot().latestStatusReport).toEqual({ day: 2, hunters: 4, infiltrators: 2 });
  });

  it('ENG-STAT-06, ENG-NARR-03 the statusReport announcement is a vote narration and is not logged', async () => {
    const driver = await openVote(SIX);
    raise(driver, humanSeatsOf(driver.game));
    await closeWindow(driver);

    expect(driver.host.messagesTo('h0', 'narration')).toContainEqual({
      t: 'narration',
      kind: 'vote',
      text: 'The status report is approved. 4 Hunters remain and 2 Infiltrators remain. 1 report remains for the whole game.',
    });
    expect(JSON.stringify(driver.game['log'].entries())).not.toContain('The status report is approved');
  });

  it('ENG-TRANS-06 an approved report adds a vote line with the raised hands and a report line with the counts', async () => {
    const driver = await openVote(SIX);
    const humans = humanSeatsOf(driver.game);
    raise(driver, humans);
    await closeWindow(driver);

    const entries = driver.game['log'].entries();
    expect(entries).toContainEqual(
      expect.objectContaining({
        kind: 'statusVote',
        day: 2,
        raisedSeats: humans,
        eligible: 6,
        required: 4,
        approved: true,
        reportsRemaining: 1,
      }),
    );
    expect(entries).toContainEqual(expect.objectContaining({ kind: 'statusReport', day: 2, hunters: 4, infiltrators: 2 }));
  });

  it('ENG-STAT-06 the report is never recounted: a later death leaves it unchanged; contrast: the living count does change', async () => {
    const driver = await openVote(SIX);
    raise(driver, humanSeatsOf(driver.game));
    await closeWindow(driver);
    const approved = driver.game.snapshot().latestStatusReport;

    const hunters = humanSeatsOf(driver.game);
    killSeats(driver.game, [seatAt(hunters, 0), seatAt(hunters, 1)]);

    expect(driver.game.snapshot().latestStatusReport).toEqual(approved);
    expect(driver.game.snapshot().latestStatusReport).toEqual({ day: 2, hunters: 4, infiltrators: 2 });
    expect(driver.game.snapshot().seats.filter((seat) => seat.alive && seat.role !== 'infiltrator')).toHaveLength(2);
  });
});

describe('ENG-STAT-07 and ENG-TRANS-06: a rejected vote', () => {
  it('ENG-STAT-07 a rejected vote spends nothing, publishes no counts, and announces statusVoteRejected', async () => {
    const driver = await openVote(SIX);
    raise(driver, humanSeatsOf(driver.game).slice(0, 3));
    await closeWindow(driver);

    const snap = driver.game.snapshot();
    expect(snap.statusReportsRemaining).toBe(2);
    expect(snap.latestStatusReport).toBeNull();
    expect(lastPubOf(driver.host, 'h0').latestStatusReport).toBeNull();
    expect(driver.host.messagesTo('h0', 'narration')).toContainEqual({
      t: 'narration',
      kind: 'vote',
      text: '3 hands were raised; 4 were needed. No status report. The table still has 2 reports left.',
    });
  });

  it('ENG-TRANS-06 a rejected vote adds a vote line with the voters and no counts; contrast: an approved vote adds a report line', async () => {
    const driver = await openVote(SIX);
    const humans = humanSeatsOf(driver.game).slice(0, 3);
    raise(driver, humans);
    await closeWindow(driver);

    const entries = driver.game['log'].entries();
    expect(entries).toContainEqual(
      expect.objectContaining({ kind: 'statusVote', raisedSeats: humans, approved: false, reportsRemaining: 2 }),
    );
    expect(entries.some((entry) => JSON.stringify(entry).includes('"kind":"statusReport"'))).toBe(false);
  });

  it('ENG-STAT-07 a rejected vote leaks no team counts to any member or to the Transcript', async () => {
    const driver = await openVote({ ...SIX, extraMembers: ['spectator'] });
    raise(driver, humanSeatsOf(driver.game).slice(0, 3));
    await closeWindow(driver);
    const { messages, entries } = everything(driver);

    expect(countLeaks(messages, entries)).toEqual([]);
  });

  it('ENG-STAT-07 control: a rejection harness that adds a count is flagged by the same check', async () => {
    const driver = await openVote({ ...SIX, extraMembers: ['spectator'] });
    raise(driver, humanSeatsOf(driver.game).slice(0, 3));
    await closeWindow(driver);
    const { messages, entries } = everything(driver);
    const state = requireLastState(driver.host, 'h0');

    const narrationControl: ServerMessage = {
      t: 'narration',
      kind: 'vote',
      text: 'The status report is approved. 4 Hunters remain and 2 Infiltrators remain. 1 report remains for the whole game.',
    };
    const stateControl: ServerMessage = {
      ...state,
      pub: { ...state.pub, latestStatusReport: { day: 2, hunters: 4, infiltrators: 2 } },
    };

    expect(countLeaks([...messages, narrationControl], entries)).not.toEqual([]);
    expect(countLeaks([...messages, stateControl], entries)).not.toEqual([]);
    expect(countLeaks(messages, [...entries, { kind: 'statusReport', day: 2, hunters: 4, infiltrators: 2 }])).not.toEqual([]);
  });

  it('ENG-STAT-07 contrast: an approved vote is flagged by the same check, so the check sees real counts', async () => {
    const driver = await openVote({ ...SIX, extraMembers: ['spectator'] });
    raise(driver, humanSeatsOf(driver.game));
    await closeWindow(driver);
    const { messages, entries } = everything(driver);

    expect(countLeaks(messages, entries)).not.toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------
// ENG-STAT-08, ENG-STAT-09: no report left, no vote
// ---------------------------------------------------------------------------------------------

describe('ENG-STAT-09: no vote once no report remains', () => {
  it('ENG-STAT-09 with no report left, Day 2 opens no vote and the phases go straight to discussion', async () => {
    const driver = voteGame(SIX);
    holdUntilDayTwo(driver);
    driver.game['table'].statusReportsRemaining = 0;
    void driver.run();
    const seen = new Set<string>();

    await stepUntil(
      driver,
      () => driver.game.phase === 'day_discussion' && driver.game.snapshot().dayNumber === 2,
      () => seen.add(driver.game.phase),
    );

    expect(seen.has('day_status_vote')).toBe(false);
    expect(driver.game.snapshot().statusVote).toBeNull();
  });

  it('ENG-STAT-09 contrast: with one report left, the same table opens the vote', async () => {
    const driver = await openVote(SIX, (d) => {
      d.game['table'].statusReportsRemaining = 1;
    });

    expect(driver.game.snapshot().statusVote).toMatchObject({ open: true, eligible: 6 });
  });

  it('ENG-STAT-09 status_vote is ignored when no report is left, even if the vote phase is forced', async () => {
    const driver = voteGame(SIX);
    driver.game['table'].statusReportsRemaining = 0;
    void driver.run();
    await driver.advanceToPhase('day_discussion');
    driver.game['enterPhase']('day_status_vote');
    const before = stateCount(driver.host, 'h0');

    raise(driver, humanSeatsOf(driver.game));

    expect(driver.game.snapshot().statusVote).toBeNull();
    expect(stateCount(driver.host, 'h0')).toBe(before);
  });

  it('ENG-STAT-09 two approved reports spend both on Day 2 and Day 3, and Day 4 opens no vote', async () => {
    const driver = voteGame(SIX);
    passDayPhases(driver);
    void driver.run();
    const seen: string[] = [];
    const observe = (): void => {
      const snap = driver.game.snapshot();
      seen.push(`${snap.dayNumber}:${snap.phase}`);
    };

    for (const day of [2, 3]) {
      await stepUntil(
        driver,
        () => driver.game.phase === 'day_status_vote' && driver.game.snapshot().dayNumber === day,
        observe,
      );
      raise(driver, humanSeatsOf(driver.game));
      await closeWindow(driver);
    }
    await stepUntil(
      driver,
      () => driver.game.phase === 'day_discussion' && driver.game.snapshot().dayNumber === 4,
      observe,
    );

    expect(seen.filter((entry) => entry.startsWith('1:day_status_vote'))).toEqual([]);
    expect(seen).toContain('2:day_status_vote');
    expect(seen).toContain('3:day_status_vote');
    expect(seen.filter((entry) => entry.startsWith('4:day_status_vote'))).toEqual([]);
    expect(driver.game.snapshot()).toMatchObject({
      statusReportsRemaining: 0,
      latestStatusReport: { day: 3, hunters: 4, infiltrators: 2 },
    });

    const before = stateCount(driver.host, 'h0');
    raise(driver, humanSeatsOf(driver.game));
    expect(driver.game.snapshot().statusVote).toBeNull();
    expect(stateCount(driver.host, 'h0')).toBe(before);
  });
});

// ---------------------------------------------------------------------------------------------
// build/03 section 5: status reports are a host setting that is off by default
// ---------------------------------------------------------------------------------------------

describe('the statusReports setting: off by default, nothing of the vote happens', () => {
  /** Runs three days with the default config (no `statusReports`), and every AI would raise a hand if it were asked. */
  async function threeDaysOff(options: CreateGameOptions): Promise<{ driver: GameDriver; seen: string[]; scripted: ScriptedBrainFactory }> {
    const scripted = scriptedBrainFactory({ behaviors: { statusVote: true } });
    const driver = drivers.track(createGame({ ...options, brain: scripted.factory }));
    expect(driver.game.snapshot().config.statusReports).toBe(false);
    passDayPhases(driver);
    void driver.run();
    const seen: string[] = [];
    await stepUntil(
      driver,
      () => driver.game.phase === 'day_discussion' && driver.game.snapshot().dayNumber === 3,
      () => {
        const snap = driver.game.snapshot();
        seen.push(`${snap.dayNumber}:${snap.phase}`);
      },
    );
    return { driver, seen, scripted };
  }

  it('Day 1, Day 2 and Day 3 go from the lights straight to the discussion, with no vote phase or record', async () => {
    const { driver, seen } = await threeDaysOff(SIX);
    expect(seen.filter((entry) => entry.endsWith(':day_status_vote'))).toEqual([]);
    expect(seen).toContain('1:day_discussion');
    expect(seen).toContain('2:day_discussion');
    expect(driver.game.snapshot().statusVote).toBeNull();
    // The shared allowance is untouched: nothing was ever spent, and no report was ever published.
    expect(driver.game.snapshot()).toMatchObject({ statusReportsRemaining: 2, latestStatusReport: null });
  });

  it('no AI is asked for a hand, and neither the Narrator nor the Transcript mentions a report', async () => {
    const { driver, scripted } = await threeDaysOff(SIX);
    await settle();
    expect(statusCalls(scripted)).toEqual([]);
    const { messages, entries } = everything(driver);
    const narrations = messages.filter((message): message is Extract<ServerMessage, { t: 'narration' }> => message.t === 'narration');
    expect(narrations.some((message) => /status report/i.test(message.text))).toBe(false);
    expect(JSON.stringify(entries)).not.toMatch(/status ?report|statusVote|statusReport/i);
    expect(countLeaks(messages, entries)).toEqual([]);
  });

  it('a status_vote message from a player is ignored in every phase, and nothing is pushed', async () => {
    const { driver } = await threeDaysOff(SIX);
    const before = stateCount(driver.host, 'h0');
    raise(driver, humanSeatsOf(driver.game));
    expect(driver.game.snapshot().statusVote).toBeNull();
    expect(driver.game.snapshot().latestStatusReport).toBeNull();
    expect(stateCount(driver.host, 'h0')).toBe(before);
  });

  it('every state and every private state a member received shows no vote, in both modes', async () => {
    for (const options of [SIX, { mode: 'humans', humans: 2, ais: 4, seed: 5 } as CreateGameOptions]) {
      const { driver } = await threeDaysOff(options);
      for (const memberId of driver.host.members()) {
        for (const state of driver.host.messagesTo(memberId, 'state')) {
          expect(state.pub.phase).not.toBe('day_status_vote');
          expect(state.pub.statusVote).toBeNull();
          expect(state.pub.config.statusReports).toBe(false);
          expect(state.priv.statusVoteRaised).toBe(false);
        }
      }
    }
  });

  it('contrast: the same table with the setting on opens the vote on Day 2 and asks each AI once', async () => {
    const scripted = scriptedBrainFactory({ behaviors: { statusVote: true } });
    const driver = await openVote({ ...SIX, brain: scripted.factory });
    await settle();
    expect(driver.game.snapshot().config.statusReports).toBe(true);
    expect(driver.game.snapshot().statusVote).toMatchObject({ open: true, eligible: 6 });
    expect(statusCalls(scripted)).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------------------------
// ENG-STAT-02, ENG-STAT-05: mode 'humans', where the AI form the majority
// ---------------------------------------------------------------------------------------------

describe("mode 'humans': the AI form the majority of the vote", () => {
  const HUMANS_MODE: CreateGameOptions = { mode: 'humans', humans: 2, ais: 4, seed: 5 };

  it('ENG-STAT-04, ENG-STAT-05 the AI hands approve the vote, and the report counts the AI as Hunters', async () => {
    const scripted = scriptedBrainFactory({ behaviors: { statusVote: true } });
    const driver = await openVote({ ...HUMANS_MODE, brain: scripted.factory });
    await settle();
    const aiSeats = [...driver.aiSeats].sort((a, b) => a - b);

    expect(lastPubOf(driver.host, 'h0').statusVote?.hands).toEqual(aiSeats);
    await closeWindow(driver);

    expect(driver.game.snapshot().statusVote).toMatchObject({ approved: true, eligible: 6, required: 4 });
    expect(driver.game.snapshot().latestStatusReport).toEqual({ day: 2, hunters: 4, infiltrators: 2 });
  });

  it('ENG-STAT-07 contrast: with the AI abstaining, the two humans alone cannot approve and nothing is spent', async () => {
    const scripted = scriptedBrainFactory({ behaviors: { statusVote: false } });
    const driver = await openVote({ ...HUMANS_MODE, brain: scripted.factory });
    raise(driver, humanSeatsOf(driver.game));
    await closeWindow(driver);

    expect(driver.game.snapshot().statusVote).toMatchObject({ approved: false, resolved: true });
    expect(driver.game.snapshot().statusReportsRemaining).toBe(2);
    expect(driver.game.snapshot().latestStatusReport).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// ENG-AI-07: the same outcomes through the 01-contracts reference wrapper
// ---------------------------------------------------------------------------------------------

interface Outcome {
  approved: boolean;
  handCount: number;
  aiHands: number;
  report: { day: number; hunters: number; infiltrators: number } | null;
  asks: number;
  budgets: number[];
}

interface Scenario {
  name: string;
  optional: boolean;
  behaviors: { statusVote?: boolean | { reject: Error } };
  humansRaise: number;
  expected: Outcome;
}

const SCENARIOS: readonly Scenario[] = [
  {
    name: 'both AI answer true, two humans raise',
    optional: true,
    behaviors: { statusVote: true },
    humansRaise: 2,
    expected: {
      approved: true,
      handCount: 4,
      aiHands: 2,
      report: { day: 2, hunters: 4, infiltrators: 2 },
      asks: 2,
      budgets: [AI_BUDGET_MS, AI_BUDGET_MS],
    },
  },
  {
    name: 'both AI reject, three humans raise',
    optional: true,
    behaviors: { statusVote: { reject: new Error('provider down') } },
    humansRaise: 3,
    expected: {
      approved: false,
      handCount: 3,
      aiHands: 0,
      report: null,
      asks: 2,
      budgets: [AI_BUDGET_MS, AI_BUDGET_MS],
    },
  },
  {
    name: 'no statusVote method, three humans raise',
    optional: false,
    behaviors: {},
    humansRaise: 3,
    expected: { approved: false, handCount: 3, aiHands: 0, report: null, asks: 0, budgets: [] },
  },
];

async function outcomeOf(scenario: Scenario, wrap: (factory: ScriptedBrainFactory['factory']) => ScriptedBrainFactory['factory']): Promise<Outcome> {
  const scripted = scriptedBrainFactory({ optional: scenario.optional, behaviors: scenario.behaviors });
  const driver = await openVote({ ...SIX, brain: wrap(scripted.factory) });
  await settle();
  raise(driver, humanSeatsOf(driver.game).slice(0, scenario.humansRaise));
  await closeWindow(driver);

  const snap = driver.game.snapshot();
  const hands = snap.statusVote?.raisedSeats ?? [];
  const calls = statusCalls(scripted);
  return {
    approved: snap.statusVote?.approved === true,
    handCount: hands.length,
    aiHands: hands.filter((seat) => driver.aiSeats.includes(seat)).length,
    report: snap.latestStatusReport,
    asks: calls.length,
    budgets: calls.map((call) => call.budgetMs),
  };
}

describe('ENG-AI-07: the same outcomes through the reference wrapper', () => {
  for (const scenario of SCENARIOS) {
    it(`ENG-AI-07 ${scenario.name}: the plain Brain and the wrapped Brain agree, and match the expected outcome`, async () => {
      const plain = await outcomeOf(scenario, (factory) => factory);
      const wrapped = await outcomeOf(scenario, (factory) => withReferenceWrapper(factory));

      expect(wrapped).toEqual(plain);
      expect(plain).toEqual(scenario.expected);
    });
  }
});
