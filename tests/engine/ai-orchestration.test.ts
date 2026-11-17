// AI orchestration review (02-rules-engine task 10.5). Covers ENG-AI-01 to 08 and ENG-MOCK-05 (the reference wrapper path),
// and the carry-forward safeguards of task 10.5: every Brain and Moderator start site passes canStartCall(), every
// seat-elimination path calls reapStaleWork(), and a message queued without an Audience still reveals as blocked.
// Offline, fake clock, seeded rng, scripted Brains from tests/helpers. No Math.random and no Date.now.
//
// Literals: the status-vote budget (a 15 s window minus 300 ms), the accusation budget (25 s minus 1 s), the speech budget
// (a 30 s turn minus 2 s), the noAudience reason ("Nobody is watching"), and the struck-notice wording of narration.ts.

import { describe, expect, it } from 'vitest';
import type { BaseContext, BrainFactory } from '../../src/server/agents/contract.js';
import type { Game } from '../../src/server/game.js';
import type { GameConfig, Reveal, SnapshotSeat } from '../../src/shared/protocol.js';
import { withBrainDoubles, withReferenceWrapper, type BrainDoubles } from '../helpers/engine-doubles.js';
import { settle } from '../helpers/fake-clock.js';
import { createGame, type GameDriver } from '../helpers/game-driver.js';
import { createScriptedModerator } from '../helpers/scripted-moderator.js';
import {
  scriptedBrainFactory,
  type BrainCall,
  type ScriptedBehaviors,
  type ScriptedBrainFactory,
  type ScriptedBrainHandle,
} from '../helpers/scripted-brain.js';
import { holdUntilDayTwo, killSeats, noticeTexts, QUIET_CONFIG, quietBrainFactory, seatOfHuman, seatRecordOfHuman, seatsWithRole, stepUntil } from '../helpers/engine-fixtures.js';

/** The seed of every table in this file. */
const SEED = 31;

/** The status-vote call budget: the 15 s window (statusVoteMs at 30 s) minus min(300 ms, 10 %). */
const STATUS_BUDGET_MS = 14_700;

/** The accusation call budget: accuseSeconds (25 s) minus 1 s. */
const ACCUSE_BUDGET_MS = 24_000;

/** The speech call budget: turnSeconds (30 s) minus min(2 s, 10 %). */
const SPEECH_BUDGET_MS = 28_000;

/** The noAudience reason of contract.ts, as the struck notice shows it. */
const NO_AUDIENCE_REASON = 'Nobody is watching';

/** A behaviour set in which every method does nothing visible, and every optional method is present. */
const SILENT: ScriptedBehaviors = {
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

/** The Brain handle of every AI seat, keyed by seat, from the factory's construction records. */
function handlesBySeat(factory: ScriptedBrainFactory): Map<number, ScriptedBrainHandle> {
  const handles = new Map<number, ScriptedBrainHandle>();
  factory.received.forEach((entry, index) => {
    const handle = factory.brains[index];
    if (handle !== undefined) {
      handles.set(entry.identity.seat, handle);
    }
  });
  return handles;
}

/** The recorded calls of one method of one seat, in call order. */
function callsNamed(factory: ScriptedBrainFactory, seat: number, method: string): BrainCall[] {
  return (handlesBySeat(factory).get(seat)?.calls ?? []).filter((call) => call.method === method);
}

/** Every outbound message of every member, as JSON, in member order. Used to compare two runs. */
function traceOf(driver: GameDriver): string[] {
  return driver.host.members().map((memberId) => JSON.stringify(driver.host.inbox(memberId)));
}

/**
 * Steps until the table is in `phase` on Day `day`. Held Day 1 slots use the same phase names as Day 2, so the phase
 * alone does not say which day it is. The first status vote is the Day 2 morning (build/03 section 5).
 */
async function toPhaseOn(driver: GameDriver, phase: string, day: number): Promise<void> {
  await stepUntil(driver, () => driver.game.phase === phase && driver.game.snapshot().dayNumber === day);
}
/** The seats of the AI, as a set. */
function aiSeatSet(driver: GameDriver): Set<number> {
  return new Set(driver.game.snapshot().seats.filter((seat) => seat.isAI).map((seat) => seat.seat));
}

/**
 * Runs the discussion until a turn of an AI speaker is open, and returns that speaker's seat. Turns are the only speech
 * calls, so the turn's `speak` call is the one that is open at this point.
 */
async function openAiTurn(driver: GameDriver): Promise<number> {
  const ai = aiSeatSet(driver);
  await stepUntil(driver, () => ai.has(driver.game.snapshot().turn?.speakerSeat ?? -1));
  return driver.game.snapshot().turn?.speakerSeat ?? -1;
}

/** Waits until the turn of `speaker` has ended, so its reveal has been published. */
async function endTurnOf(driver: GameDriver, speaker: number): Promise<void> {
  await stepUntil(driver, () => driver.game.snapshot().turn?.speakerSeat !== speaker);
}

/** Mode 'humans' with three human Infiltrators and five AI Hunter-side seats. Day first, with the quiet flags and the status vote on (it is off by default). */
function humansDay(brain: BrainFactory, seed = SEED, config: Partial<GameConfig> = {}): GameDriver {
  return createGame({
    mode: 'humans',
    humans: 3,
    ais: 5,
    seed,
    brain,
    config: { ...QUIET_CONFIG, startWithDay: true, statusReports: true, ...config },
  });
}

/** Mode 'ai' with five humans and three AI Infiltrators. Day first, with the quiet flags and the status vote on (it is off by default). */
function aiDay(brain: BrainFactory, extraMembers: string[] = []): GameDriver {
  return createGame({
    mode: 'ai',
    humans: 5,
    ais: 3,
    seed: SEED,
    brain,
    config: { ...QUIET_CONFIG, startWithDay: true, statusReports: true },
    extraMembers,
  });
}

describe('ENG-AI-01: the base context of every call', () => {
  it('every call carries the base fields, and allies list fellow Infiltrators only from the first blackout', async () => {
    const scripted = scriptedBrainFactory({ behaviors: SILENT });
    const driver = aiDay(scripted.factory);
    void driver.run();
    await driver.advanceToPhase('blackout');
    const infiltrators = seatsWithRole(driver.game, 'infiltrator');
    const living = 8; // three AI Infiltrators and five humans, none eliminated before the blackout

    for (const seat of infiltrators) {
      const calls = handlesBySeat(scripted).get(seat.seat)?.calls ?? [];
      expect(new Set(calls.map((call) => call.method))).toEqual(
        // Day 1 never holds the status vote, so no statusVote call is made before this blackout.
        new Set(['accuse', 'speak', 'blackoutSignal']),
      );
      for (const call of calls) {
        const ctx = call.ctx as BaseContext;
        expect(typeof ctx.transcript).toBe('string');
        expect(ctx.living).toHaveLength(living);
        expect(ctx.day).toBe(1);
        expect(ctx.signal).toBeInstanceOf(AbortSignal);
        const fellows = infiltrators.filter((other) => other.seat !== seat.seat).map((other) => other.codename);
        expect(ctx.allies).toEqual(call.method === 'blackoutSignal' ? fellows : []);
      }
    }
  });

  it('contrast: an AI Hunter gets no allies and no blackout call', async () => {
    const scripted = scriptedBrainFactory({ behaviors: SILENT });
    const driver = humansDay(scripted.factory);
    void driver.run();
    await driver.advanceToPhase('blackout');
    for (const hunter of driver.game.snapshot().seats.filter((seat) => seat.isAI && seat.role === 'hunter')) {
      expect(callsNamed(scripted, hunter.seat, 'blackoutSignal')).toHaveLength(0);
      for (const call of handlesBySeat(scripted).get(hunter.seat)?.calls ?? []) {
        expect((call.ctx as BaseContext).allies).toEqual([]);
      }
    }
  });
});

describe('ENG-AI-02: one call per decision point, an absolute budget, and an own signal', () => {
  it('on Day 2 each AI gets one status call and one accusation call, budgeted to its window, each with its own signal', async () => {
    const scripted = scriptedBrainFactory({ behaviors: SILENT });
    const driver = humansDay(scripted.factory);
    holdUntilDayTwo(driver);
    void driver.run();
    await toPhaseOn(driver, 'blackout', 2);
    const signals: AbortSignal[] = [];
    for (const seat of driver.game.snapshot().seats.filter((entry) => entry.isAI)) {
      const status = callsNamed(scripted, seat.seat, 'statusVote');
      const accuse = callsNamed(scripted, seat.seat, 'accuse');
      expect(status).toHaveLength(1);
      expect(accuse).toHaveLength(1);
      expect(status[0]?.budgetMs).toBe(STATUS_BUDGET_MS);
      expect(accuse[0]?.budgetMs).toBe(ACCUSE_BUDGET_MS);
      signals.push(status[0]?.signal as AbortSignal, accuse[0]?.signal as AbortSignal);
    }
    expect(new Set(signals).size).toBe(signals.length);
    // Each call's signal is aborted when the call completes, so none stays live.
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });

  it('contrast: every speech call is budgeted to the turn minus min(2 s, 10 %)', async () => {
    const scripted = scriptedBrainFactory({ behaviors: SILENT });
    const driver = humansDay(scripted.factory);
    void driver.run();
    await driver.advanceToPhase('blackout');
    const budgets: number[] = [];
    for (const seat of aiSeatSet(driver)) {
      budgets.push(...callsNamed(scripted, seat, 'speak').map((call) => call.budgetMs));
    }
    expect(budgets.length).toBeGreaterThan(0);
    expect(budgets.every((budget) => budget === SPEECH_BUDGET_MS)).toBe(true);
  });
});

describe('ENG-AI-03: names match exactly, after trimming and case folding', () => {
  it('a name equal to the codename after trimming and case folding is accepted', async () => {
    let targetName = '';
    const scripted = scriptedBrainFactory({
      behaviors: { ...SILENT, accuse: () => (targetName === '' ? [] : [`  ${targetName.toUpperCase()}  `]) },
    });
    const driver = humansDay(scripted.factory);
    targetName = seatRecordOfHuman(driver.game, 'h0').codename;
    const targetSeat = seatOfHuman(driver.game, 'h0');
    void driver.run();
    await driver.advanceToPhase('day_result');
    const tally = driver.game.snapshot().accusationResult?.tallies.find((entry) => entry.seat === targetSeat);
    expect(tally?.accusers.length).toBe(aiSeatSet(driver).size);
  });

  it('contrast: a name with extra words matches nobody', async () => {
    let targetName = '';
    const scripted = scriptedBrainFactory({
      behaviors: { ...SILENT, accuse: () => (targetName === '' ? [] : [`${targetName} Jr`]) },
    });
    const driver = humansDay(scripted.factory);
    targetName = seatRecordOfHuman(driver.game, 'h0').codename;
    void driver.run();
    await driver.advanceToPhase('day_result');
    const tallies = driver.game.snapshot().accusationResult?.tallies ?? [];
    expect(tallies.every((tally) => tally.accusers.length === 0)).toBe(true);
  });
});

describe('ENG-AI-04: an absent optional method is a fallback, not a failure', () => {
  it('a Brain without statusVote, react, challenge, or grant runs the day and blackout without failing', async () => {
    const scripted = scriptedBrainFactory({
      optional: false,
      behaviors: {
        speak: () => ({ text: null }),
        accuse: () => [],
        vote: () => null,
        blackoutSignal: () => ({ target: null }),
        choose: () => null,
      },
    });
    const driver = humansDay(scripted.factory);
    holdUntilDayTwo(driver);
    let failure: unknown;
    driver.run().catch((error: unknown) => {
      failure = error;
    });
    await toPhaseOn(driver, 'blackout', 2);
    await settle();
    expect(failure).toBeUndefined();
    expect(driver.game.snapshot().latestStatusReport).toBeNull();
  });

  it('contrast: a Brain that raises its statusVote hand publishes the report', async () => {
    const scripted = scriptedBrainFactory({ behaviors: { ...SILENT, statusVote: () => true } });
    const driver = humansDay(scripted.factory);
    holdUntilDayTwo(driver);
    void driver.run();
    await toPhaseOn(driver, 'day_discussion', 2);
    expect(driver.game.snapshot().latestStatusReport).not.toBeNull();
  });
});

describe('ENG-AI-05: a late or abort-ignoring answer has no effect and runs once', () => {
  it('a status answer that arrives after the call deadline is ignored, and each call runs once', async () => {
    const ref: { current: GameDriver | undefined } = { current: undefined };
    const scripted = scriptedBrainFactory({
      behaviors: {
        ...SILENT,
        statusVote: () =>
          new Promise<boolean>((resolve) => {
            ref.current?.clock.after(STATUS_BUDGET_MS + 100, () => resolve(true));
          }),
      },
    });
    const driver = humansDay(scripted.factory);
    holdUntilDayTwo(driver);
    ref.current = driver;
    void driver.run();
    await toPhaseOn(driver, 'day_discussion', 2);
    await settle();
    expect(driver.game.snapshot().latestStatusReport).toBeNull();
    for (const seat of aiSeatSet(driver)) {
      expect(callsNamed(scripted, seat, 'statusVote')).toHaveLength(1);
    }
  });

  it('contrast: a status answer inside the deadline is counted and the report is published', async () => {
    const ref: { current: GameDriver | undefined } = { current: undefined };
    const scripted = scriptedBrainFactory({
      behaviors: {
        ...SILENT,
        statusVote: () =>
          new Promise<boolean>((resolve) => {
            ref.current?.clock.after(STATUS_BUDGET_MS - 500, () => resolve(true));
          }),
      },
    });
    const driver = humansDay(scripted.factory);
    holdUntilDayTwo(driver);
    ref.current = driver;
    void driver.run();
    await toPhaseOn(driver, 'day_discussion', 2);
    await settle();
    expect(driver.game.snapshot().latestStatusReport).not.toBeNull();
  });

  it('an abort-ignoring Brain answers after its window and changes nothing, and its call is not repeated', async () => {
    const scripted = scriptedBrainFactory({ behaviors: SILENT });
    const doubles: BrainDoubles = withBrainDoubles(scripted.factory, { statusVote: { kind: 'deferred' } });
    const driver = humansDay(doubles.factory);
    holdUntilDayTwo(driver);
    void driver.run();
    await toPhaseOn(driver, 'day_discussion', 2);
    const statusHeld = doubles.held.filter((held) => held.method === 'statusVote');
    expect(statusHeld).toHaveLength(5);
    for (const held of statusHeld) {
      held.resolve(true);
    }
    await settle();
    expect(driver.game.snapshot().latestStatusReport).toBeNull();
    expect(doubles.held.filter((held) => held.method === 'statusVote')).toHaveLength(5);
  });
});

describe('ENG-AI-06: no call without an Audience, and calls resume when one returns', () => {
  it('with no Audience the day asks no accusation or speech call, and the blackout asks again once one returns', async () => {
    const scripted = scriptedBrainFactory({ behaviors: SILENT });
    const driver = aiDay(scripted.factory, ['spectator']);
    for (const memberId of [...driver.host.members()]) {
      driver.host.setConnected(memberId, false);
    }
    void driver.run();
    await driver.advanceToPhase('day_result');
    for (const handle of scripted.brains) {
      expect(handle.calls).toHaveLength(0);
    }
    driver.host.setConnected('h0', true);
    await driver.advanceToPhase('blackout');
    for (const seat of seatsWithRole(driver.game, 'infiltrator')) {
      expect(callsNamed(scripted, seat.seat, 'blackoutSignal').length).toBeGreaterThan(0);
    }
  });

  it('contrast: with an Audience the same day asks each AI Infiltrator for an accusation (and no status: Day 1 never holds the vote)', async () => {
    const scripted = scriptedBrainFactory({ behaviors: SILENT });
    const driver = aiDay(scripted.factory);
    void driver.run();
    await driver.advanceToPhase('day_result');
    for (const seat of seatsWithRole(driver.game, 'infiltrator')) {
      expect(callsNamed(scripted, seat.seat, 'statusVote')).toHaveLength(0);
      expect(callsNamed(scripted, seat.seat, 'accuse')).toHaveLength(1);
    }
  });
});

describe('ENG-AI-07: the reference wrapper path behaves identically', () => {
  it('a run to the Day 2 blackout is identical with and without the reference wrapper, including the Day 2 status vote in mode humans', async () => {
    const behaviors = { ...SILENT, statusVote: () => true };
    const direct = humansDay(scriptedBrainFactory({ behaviors }).factory);
    const viaWrapper = humansDay(withReferenceWrapper(scriptedBrainFactory({ behaviors }).factory));
    void direct.run();
    void viaWrapper.run();
    await toPhaseOn(direct, 'blackout', 2);
    await toPhaseOn(viaWrapper, 'blackout', 2);

    expect(traceOf(viaWrapper)).toEqual(traceOf(direct));
    expect(JSON.stringify(viaWrapper.game.snapshot())).toEqual(JSON.stringify(direct.game.snapshot()));
    // The AI are the majority of this table, so the status vote was approved in both runs.
    expect(direct.game.snapshot().latestStatusReport).not.toBeNull();
  });

  it('contrast: another seed gives another trace', async () => {
    const first = humansDay(scriptedBrainFactory({ behaviors: SILENT }).factory, SEED);
    const second = humansDay(scriptedBrainFactory({ behaviors: SILENT }).factory, SEED + 1);
    void first.run();
    void second.run();
    await first.advanceToPhase('blackout');
    await second.advanceToPhase('blackout');
    expect(traceOf(second)).not.toEqual(traceOf(first));
  });
});

describe('ENG-AI-08: an eliminated AI gets no further call, and its in-flight answer is discarded', () => {
  it('the speech of an AI speaker eliminated before its answer arrives is never revealed with that text', async () => {
    const scripted = scriptedBrainFactory({ behaviors: SILENT });
    const doubles = withBrainDoubles(scripted.factory, { speak: { kind: 'deferred' } });
    const driver = humansDay(doubles.factory);
    void driver.run();
    await driver.advanceToPhase('day_discussion');
    const speaker = await openAiTurn(driver);
    const pending = doubles.held.at(-1);
    expect(pending?.method).toBe('speak');
    killSeats(driver.game, [speaker]);
    pending?.resolve({ text: 'Late line.' });
    await settle();
    await endTurnOf(driver, speaker);
    const reveal = driver.host.messagesTo('h0', 'reveal').find((message) => message.reveal.seat === speaker);
    expect(reveal?.reveal.text).toBeNull();
  });

  it('contrast: the same speaker, still alive, has its answer revealed', async () => {
    const scripted = scriptedBrainFactory({ behaviors: SILENT });
    const doubles = withBrainDoubles(scripted.factory, { speak: { kind: 'deferred' } });
    const driver = humansDay(doubles.factory);
    void driver.run();
    await driver.advanceToPhase('day_discussion');
    const speaker = await openAiTurn(driver);
    doubles.held.at(-1)?.resolve({ text: 'Late line.' });
    await settle();
    await endTurnOf(driver, speaker);
    const reveal = driver.host.messagesTo('h0', 'reveal').find((message) => message.reveal.seat === speaker);
    expect(reveal?.reveal.text).toBe('Late line.');
  });
});

describe('ENG-AI-02, ENG-TURN-07: a Brain speaks with { text } only', () => {
  /** The reveal of the first AI speaker's turn, once that turn has ended. */
  async function firstAiReveal(driver: GameDriver): Promise<Reveal | undefined> {
    void driver.run();
    await driver.advanceToPhase('day_discussion');
    const speaker = await openAiTurn(driver);
    await endTurnOf(driver, speaker);
    return driver.host.messagesTo('h0', 'reveal').find((message) => message.reveal.seat === speaker)?.reveal;
  }

  it('a provider-shaped answer is not a Brain answer, so the turn is silent', async () => {
    const scripted = scriptedBrainFactory({
      behaviors: {
        ...SILENT,
        speak: () => ({ notes: 'thinking', message: 'Hello table.' }) as unknown as { text: string },
      },
    });
    const reveal = await firstAiReveal(humansDay(scripted.factory));
    expect(reveal?.text).toBeNull();
  });

  it('contrast: the same turn answered with { text } reveals the text', async () => {
    const scripted = scriptedBrainFactory({ behaviors: { ...SILENT, speak: () => ({ text: 'Hello table.' }) } });
    const reveal = await firstAiReveal(humansDay(scripted.factory));
    expect(reveal?.text).toBe('Hello table.');
  });
});

describe('ENG-AI-06, ENG-LIFE-07: every start site passes canStartCall', () => {
  it('with no Audience no Brain call starts in a whole day and blackout, in mode ai or mode humans', async () => {
    for (const mode of ['ai', 'humans'] as const) {
      const scripted = scriptedBrainFactory({ behaviors: SILENT });
      const driver = createGame({
        mode,
        humans: mode === 'ai' ? 5 : 3,
        ais: mode === 'ai' ? 3 : 5,
        seed: SEED,
        brain: scripted.factory,
        config: { ...QUIET_CONFIG, startWithDay: true },
      });
      for (const memberId of [...driver.host.members()]) {
        driver.host.setConnected(memberId, false);
      }
      void driver.run();
      await driver.advanceToPhase('lights_on');
      for (const handle of scripted.brains) {
        expect(handle.calls).toHaveLength(0);
      }
    }
  });

  it('a message queued without an Audience reveals as blocked with noAudience, is not dropped, and the Moderator is not called', async () => {
    const moderator = createScriptedModerator({ kind: 'allow' });
    const driver = createGame({
      mode: 'humans',
      humans: 3,
      ais: 5,
      seed: SEED,
      brain: quietBrainFactory(),
      moderator: moderator.moderator,
      config: { ...QUIET_CONFIG, startWithDay: true },
    });
    void driver.run();
    await driver.advanceToPhase('day_discussion');
    const humans = new Set(driver.game.snapshot().seats.filter((seat) => seat.humanId !== null).map((seat) => seat.seat));
    await stepUntil(driver, () => humans.has(driver.game.snapshot().turn?.speakerSeat ?? -1));
    const speaker = driver.game.snapshot().turn?.speakerSeat ?? -1;
    const memberId = driver.game.snapshot().seats[speaker]?.humanId ?? '';

    // Nobody is connected when the message is queued. The speaker reconnects before the reveal.
    for (const id of [...driver.host.members()]) {
      driver.host.setConnected(id, false);
    }
    driver.game.handle(memberId, { t: 'say', text: 'Hello table.' });
    driver.host.setConnected(memberId, true);
    await endTurnOf(driver, speaker);

    const reveal = driver.host.messagesTo(memberId, 'reveal').find((message) => message.reveal.seat === speaker);
    expect(reveal?.reveal.blocked).toBe(true);
    expect(reveal?.reveal.text).toBeNull();
    expect(moderator.calls).toHaveLength(0);
    expect(noticeTexts(driver.host, memberId).some((text) => text.includes(NO_AUDIENCE_REASON))).toBe(true);
    expect(seatOfHuman(driver.game, memberId)).toBe(speaker);
  });

  it('contrast: a message queued with an Audience is screened by the Moderator', async () => {
    const moderator = createScriptedModerator({ kind: 'allow' });
    const driver = createGame({
      mode: 'humans',
      humans: 3,
      ais: 5,
      seed: SEED,
      brain: quietBrainFactory(),
      moderator: moderator.moderator,
      config: { ...QUIET_CONFIG, startWithDay: true },
    });
    void driver.run();
    await driver.advanceToPhase('day_discussion');
    const humans = new Set(driver.game.snapshot().seats.filter((seat) => seat.humanId !== null).map((seat) => seat.seat));
    await stepUntil(driver, () => humans.has(driver.game.snapshot().turn?.speakerSeat ?? -1));
    const speaker = driver.game.snapshot().turn?.speakerSeat ?? -1;
    const memberId = driver.game.snapshot().seats[speaker]?.humanId ?? '';
    driver.game.handle(memberId, { t: 'say', text: 'Hello table.' });
    await endTurnOf(driver, speaker);
    expect(moderator.calls.length).toBeGreaterThan(0);
    const reveal = driver.host.messagesTo(memberId, 'reveal').find((message) => message.reveal.seat === speaker);
    expect(reveal?.reveal.blocked).toBe(false);
    expect(reveal?.reveal.text).toBe('Hello table.');
  });
});

describe('ENG-VOTE-09, ENG-AI-08: a vote elimination calls reapStaleWork after it marks the seat dead', () => {
  it('the vote-eliminated seat is dead when a reap runs, and a living seat is not', async () => {
    let targetName = '';
    const scripted = scriptedBrainFactory({
      behaviors: {
        ...SILENT,
        accuse: () => (targetName === '' ? [] : [targetName]),
        vote: () => (targetName === '' ? null : targetName),
      },
    });
    const driver = humansDay(scripted.factory);
    const game = driver.game;
    const target = seatRecordOfHuman(game, 'h0');
    targetName = target.codename;
    const bystander = game.snapshot().seats.find((seat) => seat.isAI && seat.seat !== target.seat)?.seat ?? -1;

    const deadAtReap: boolean[][] = [];
    const original = game['reapStaleWork'];
    game['reapStaleWork'] = (): void => {
      deadAtReap.push(game.snapshot().seats.map((seat) => !seat.alive));
      original.call(game);
    };
    void driver.run();
    await driver.advanceToPhase('blackout');

    expect(game.snapshot().seats[target.seat]?.alive).toBe(false);
    expect(game.snapshot().seats[target.seat]?.eliminatedBy).toBe('vote');
    expect(deadAtReap.some((dead) => dead[target.seat] === true)).toBe(true);
    expect(deadAtReap.every((dead) => dead[bystander] === false)).toBe(true);
  });
});
