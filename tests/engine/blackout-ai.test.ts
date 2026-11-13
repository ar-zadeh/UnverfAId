// Blackout AI rounds and the Guardian and Examiner powers (02-rules-engine task 10.2). Covers ENG-BLK-07 to 11, ENG-AI-02,
// ENG-AI-06, ENG-AI-08, ENG-RULE-05, and ENG-PRIV-03.
// Offline, fake clock, seeded rng, scripted Brains from tests/helpers. No Math.random and no Date.now.
//
// Literals: a blackout round lasts blackoutRoundSeconds (15 s by default). Mode 'ai' runs four rounds (three suggestion
// rounds and one decision round), and mode 'humans' runs blackoutRounds (2 by default). A suggestion call's budget is the
// round time left minus 800 ms, and a power call's budget is the blackout time left minus 1 s. The examination wording is
// narration.ts's, copied here.
//
// Seating: Guardian and Examiner AI exist only in mode 'humans' (the AI are the Hunter side there), and AI Infiltrators
// exist only in mode 'ai'. The seating of a table is deterministic for its seed and config, so a probe game with the same
// options tells a test which seat is the Mastermind, a partner, or a Guardian before the real table is built.

import { describe, expect, it } from 'vitest';
import type { BlackoutSignalContext, BrainFactory, ChooseContext } from '../../src/server/agents/contract.js';
import type { GameConfig, SnapshotSeat } from '../../src/shared/protocol.js';
import { createGame, type GameDriver } from '../helpers/game-driver.js';
import {
  createScriptedBrain,
  type BrainCall,
  type ScriptedBehaviors,
  type ScriptedBrainHandle,
} from '../helpers/scripted-brain.js';
import { humanIdOfSeat, killSeats, QUIET_CONFIG, narrationsOf, noticeTexts, privateOf, quietBrainFactory, seatNamed, seatsWithRole } from '../helpers/engine-fixtures.js';

/** The seed of every table in this file. */
const SEED = 11;

/** The default blackoutRoundSeconds, in milliseconds. */
const ROUND_MS = 15_000;

/** The margin a suggestion call keeps before its round ends (ENG-BLK-07). */
const SUGGESTION_MARGIN_MS = 800;

/** The margin a power call keeps before the blackout ends (ENG-BLK-10). */
const POWER_MARGIN_MS = 1_000;

/** The AI round count of mode 'ai' (three suggestion rounds and the decision round). */
const AI_ROUNDS = 4;

/** The options of one table of this file. */
interface TableOptions {
  readonly brain: BrainFactory;
  readonly mode: 'ai' | 'humans';
  readonly humans: number;
  readonly ais: number;
  readonly config?: Partial<GameConfig>;
  readonly extraMembers?: readonly string[];
}

/** A blackout-first table built from `options`, with the quiet isolation flags unless the config overrides them. */
function tableFor(options: TableOptions): GameDriver {
  return createGame({
    mode: options.mode,
    humans: options.humans,
    ais: options.ais,
    seed: SEED,
    brain: options.brain,
    config: { ...QUIET_CONFIG, startWithDay: false, ...options.config },
    extraMembers: [...(options.extraMembers ?? [])],
  });
}

/** The seats of a probe table built from the same options. The seating is deterministic, so these match the real table. */
function probeSeats(options: Omit<TableOptions, 'brain'>): SnapshotSeat[] {
  return tableFor({ ...options, brain: quietBrainFactory() }).game.snapshot().seats;
}

/** The seat numbers of the AI Infiltrators in mode 'ai', in ascending order, from a probe. */
function aiInfiltratorSeats(humans: number, ais: number): number[] {
  return probeSeats({ mode: 'ai', humans, ais })
    .filter((seat) => seat.role === 'infiltrator')
    .map((seat) => seat.seat)
    .sort((a, b) => a - b);
}

/** A BrainFactory whose Brain for each seat follows `behaviorFor(seat)`, plus the handles that record each seat's calls. */
interface SeatBrains {
  readonly factory: BrainFactory;
  readonly handles: Map<number, ScriptedBrainHandle>;
}

function seatBrains(behaviorFor: (seat: number) => ScriptedBehaviors): SeatBrains {
  const handles = new Map<number, ScriptedBrainHandle>();
  const factory: BrainFactory = (identity) => {
    const handle = createScriptedBrain({ behaviors: behaviorFor(identity.seat) });
    handles.set(identity.seat, handle);
    return handle.brain;
  };
  return { factory, handles };
}

/** The recorded calls of one method for one seat, in call order. */
function callsOf(seats: SeatBrains, seat: number, method: string): BrainCall[] {
  return (seats.handles.get(seat)?.calls ?? []).filter((call) => call.method === method);
}

/** The rounds of a seat's `blackoutSignal` calls, in call order. */
function roundsOf(seats: SeatBrains, seat: number): number[] {
  return callsOf(seats, seat, 'blackoutSignal').map((call) => (call.ctx as BlackoutSignalContext).round);
}

/** Mode 'ai': three AI Infiltrators against five humans. Blackout-first, so the first blackout comes at once. */
const AI_TABLE = { mode: 'ai', humans: 5, ais: 3 } as const;

/** Mode 'humans': three human Infiltrators against five AI Hunter-side seats, which include a Guardian and an Examiner. */
const HUMAN_TABLE = { mode: 'humans', humans: 3, ais: 5 } as const;

/** The two shielded wordings of lightsOnNoDeath (narration.ts, copied as literals). */
const SHIELDED_LINES = [
  'The lights come back. Someone was targeted in the dark, but the Guardian got there first. Nobody was erased.',
  'The lights come back. There was an attempt, and there was a shield. Everyone is still here.',
];

describe('ENG-BLK-07: suggestion rounds and the decision round', () => {
  it('rounds 1 to 3 ask every living AI Infiltrator, and round 4 asks only the Mastermind to decide', async () => {
    const [mastermind, ...partners] = aiInfiltratorSeats(AI_TABLE.humans, AI_TABLE.ais);
    const seats = seatBrains(() => ({ blackoutSignal: () => ({ target: null }) }));
    const driver = tableFor({ ...AI_TABLE, brain: seats.factory });
    void driver.run();
    await driver.advanceToPhase('blackout');
    const start = driver.clock.now();
    await driver.advanceToPhase('lights_on');
    expect(driver.clock.now()).toBe(start + AI_ROUNDS * ROUND_MS);

    const decision = callsOf(seats, mastermind ?? -1, 'blackoutSignal');
    expect(decision.map((call) => (call.ctx as BlackoutSignalContext).round)).toEqual([1, 2, 3, 4]);
    expect(decision.map((call) => (call.ctx as BlackoutSignalContext).deciding)).toEqual([false, false, false, true]);
    for (const partner of partners) {
      expect(roundsOf(seats, partner)).toEqual([1, 2, 3]);
      expect(callsOf(seats, partner, 'blackoutSignal').every((call) => (call.ctx as BlackoutSignalContext).deciding === false)).toBe(true);
    }
    // Every suggestion call gets the same budget: the round time left minus 800 ms, measured from the round start.
    for (const call of decision) {
      expect(call.budgetMs).toBe(ROUND_MS - SUGGESTION_MARGIN_MS);
      expect((call.ctx as BlackoutSignalContext).totalRounds).toBe(3);
      expect((call.ctx as BlackoutSignalContext).candidates).toHaveLength(5);
      expect((call.ctx as BlackoutSignalContext).blackout).toBe(1);
    }
  });

  it('a Brain sees the others latest suggestions and the Mastermind by codename', async () => {
    const [mastermind, suggester] = aiInfiltratorSeats(AI_TABLE.humans, AI_TABLE.ais);
    const seats = seatBrains((seat) =>
      seat === suggester
        ? { blackoutSignal: (ctx: BlackoutSignalContext) => ({ target: ctx.candidates[0] ?? null }) }
        : { blackoutSignal: () => ({ target: null }) },
    );
    const driver = tableFor({ ...AI_TABLE, brain: seats.factory });
    void driver.run();
    await driver.advanceToPhase('lights_on');

    const round2 = callsOf(seats, mastermind ?? -1, 'blackoutSignal')[1]?.ctx as BlackoutSignalContext;
    expect(round2.mastermind).toBe(driver.game.snapshot().seats[mastermind ?? -1]?.codename);
    expect(round2.signals).toEqual([{ from: driver.game.snapshot().seats[suggester ?? -1]?.codename, target: round2.candidates[0] }]);
    expect(round2.deciding).toBe(false);
  });

  it('contrast: a table with no AI Infiltrator asks no suggestion at all', async () => {
    const seats = seatBrains(() => ({ blackoutSignal: () => ({ target: null }) }));
    const driver = tableFor({ ...HUMAN_TABLE, brain: seats.factory });
    void driver.run();
    await driver.advanceToPhase('lights_on');
    for (const seat of seatsWithRole(driver.game, 'hunter')) {
      expect(callsOf(seats, seat.seat, 'blackoutSignal')).toHaveLength(0);
    }
  });
});

describe('ENG-BLK-08: a lone AI Infiltrator decides in every round until it has answered', () => {
  it('a lone AI Infiltrator with a usable answer is asked once, in round 1, as the decision', async () => {
    const seats = seatBrains(() => ({
      blackoutSignal: (ctx: BlackoutSignalContext) => ({ target: ctx.candidates[0] ?? null }),
    }));
    const driver = tableFor({ mode: 'ai', humans: 3, ais: 1, brain: seats.factory });
    const [lone] = aiInfiltratorSeats(3, 1);
    void driver.run();
    await driver.advanceToPhase('lights_on');
    const calls = callsOf(seats, lone ?? -1, 'blackoutSignal');
    expect(calls.map((call) => (call.ctx as BlackoutSignalContext).round)).toEqual([1]);
    expect((calls[0]?.ctx as BlackoutSignalContext).deciding).toBe(true);
    // The one answer is the erase order, so the candidate it named is erased at lights on.
    const named = (calls[0]?.ctx as BlackoutSignalContext).candidates[0] ?? '';
    expect(seatNamed(driver.game, named).alive).toBe(false);
  });

  it('contrast: a lone AI Infiltrator with no usable answer is asked again in every round', async () => {
    const seats = seatBrains(() => ({ blackoutSignal: () => ({ target: 'Nobody' }) }));
    const driver = tableFor({ mode: 'ai', humans: 3, ais: 1, brain: seats.factory });
    const [lone] = aiInfiltratorSeats(3, 1);
    void driver.run();
    await driver.advanceToPhase('lights_on');
    const calls = callsOf(seats, lone ?? -1, 'blackoutSignal');
    expect(calls.map((call) => (call.ctx as BlackoutSignalContext).round)).toEqual([1, 2, 3, 4]);
    expect(calls.every((call) => (call.ctx as BlackoutSignalContext).deciding)).toBe(true);
    expect(driver.game.snapshot().seats.every((seat) => seat.alive)).toBe(true);
  });
});

describe('ENG-BLK-07 and ENG-BLK-09: kept picks and the fallback erase', () => {
  it('a failed, empty, or malformed later answer keeps the earlier pick, and it is the erase order', async () => {
    const [mastermind] = aiInfiltratorSeats(AI_TABLE.humans, AI_TABLE.ais);
    const seats = seatBrains((seat) =>
      seat === mastermind
        ? {
            blackoutSignal: (ctx: BlackoutSignalContext) => {
              if (ctx.round === 1) return { target: ctx.candidates[0] ?? null };
              if (ctx.round === 2) return { target: null };
              if (ctx.round === 3) return { target: 5 as unknown as string };
              throw new Error('the model failed');
            },
          }
        : { blackoutSignal: () => ({ target: null }) },
    );
    const driver = tableFor({ ...AI_TABLE, brain: seats.factory });
    void driver.run();
    await driver.advanceToPhase('lights_on');
    const first = (callsOf(seats, mastermind ?? -1, 'blackoutSignal')[0]?.ctx as BlackoutSignalContext).candidates[0] ?? '';
    expect(seatNamed(driver.game, first).alive).toBe(false);
    expect(seatNamed(driver.game, first).eliminatedBy).toBe('blackout');
  });

  it('contrast: a valid round 4 decision replaces the round 1 pick', async () => {
    const [mastermind] = aiInfiltratorSeats(AI_TABLE.humans, AI_TABLE.ais);
    const seats = seatBrains((seat) =>
      seat === mastermind
        ? {
            blackoutSignal: (ctx: BlackoutSignalContext) => ({
              target: (ctx.round < 4 ? ctx.candidates[0] : ctx.candidates[1]) ?? null,
            }),
          }
        : { blackoutSignal: () => ({ target: null }) },
    );
    const driver = tableFor({ ...AI_TABLE, brain: seats.factory });
    void driver.run();
    await driver.advanceToPhase('lights_on');
    const calls = callsOf(seats, mastermind ?? -1, 'blackoutSignal');
    const earlier = (calls[0]?.ctx as BlackoutSignalContext).candidates[0] ?? '';
    const decided = (calls[3]?.ctx as BlackoutSignalContext).candidates[1] ?? '';
    expect(seatNamed(driver.game, earlier).alive).toBe(true);
    expect(seatNamed(driver.game, decided).alive).toBe(false);
  });

  it('an AI Mastermind that never decided erases the most-suggested target, and no suggestion means no erase', async () => {
    const [mastermind, ...partners] = aiInfiltratorSeats(AI_TABLE.humans, AI_TABLE.ais);
    const suggesting = seatBrains((seat) =>
      seat === mastermind
        ? { blackoutSignal: () => ({ target: null }) }
        : { blackoutSignal: (ctx: BlackoutSignalContext) => ({ target: ctx.candidates[2] ?? null }) },
    );
    const driver = tableFor({ ...AI_TABLE, brain: suggesting.factory });
    void driver.run();
    await driver.advanceToPhase('lights_on');
    const suggested = (callsOf(suggesting, mastermind ?? -1, 'blackoutSignal')[0]?.ctx as BlackoutSignalContext).candidates[2] ?? '';
    expect(partners).toHaveLength(2);
    expect(seatNamed(driver.game, suggested).alive).toBe(false);
    expect(narrationsOf(driver.host, 'h0').filter((line) => line.kind === 'death')).toHaveLength(1);

    // Contrast: nobody suggests anybody, so the lights come on over an unchanged table.
    const silent = seatBrains(() => ({ blackoutSignal: () => ({ target: null }) }));
    const quiet = tableFor({ ...AI_TABLE, brain: silent.factory });
    void quiet.run();
    await quiet.advanceToPhase('lights_on');
    expect(quiet.game.snapshot().seats.every((seat) => seat.alive)).toBe(true);
    expect(narrationsOf(quiet.host, 'h0').filter((line) => line.kind === 'death')).toHaveLength(0);
  });
});

describe('ENG-AI-02 and ENG-AI-05: late and malformed replies have no effect', () => {
  /** A table whose Mastermind answers round 1 after `delayMs`, with the target it names, or nothing when `delayMs` is null. */
  function delayedMastermind(delayMs: number, driverRef: { current: GameDriver | undefined }): SeatBrains {
    const [mastermind] = aiInfiltratorSeats(AI_TABLE.humans, AI_TABLE.ais);
    return seatBrains((seat) =>
      seat === mastermind
        ? {
            blackoutSignal: (ctx: BlackoutSignalContext) => {
              if (ctx.round !== 1) return { target: null };
              return new Promise<{ target: string | null }>((resolve) => {
                driverRef.current?.clock.after(delayMs, () => resolve({ target: ctx.candidates[0] ?? null }));
              });
            },
          }
        : { blackoutSignal: () => ({ target: null }) },
    );
  }

  it('a suggestion that arrives after its round deadline is ignored', async () => {
    const [mastermind] = aiInfiltratorSeats(AI_TABLE.humans, AI_TABLE.ais);
    const ref = { current: undefined as GameDriver | undefined };
    const seats = delayedMastermind(ROUND_MS - SUGGESTION_MARGIN_MS + 300, ref);
    const driver = tableFor({ ...AI_TABLE, brain: seats.factory });
    ref.current = driver;
    void driver.run();
    await driver.advanceToPhase('lights_on');
    const named = (callsOf(seats, mastermind ?? -1, 'blackoutSignal')[0]?.ctx as BlackoutSignalContext).candidates[0] ?? '';
    expect(seatNamed(driver.game, named).alive).toBe(true);
  });

  it('contrast: the same answer sent inside the deadline is the erase order', async () => {
    const [mastermind] = aiInfiltratorSeats(AI_TABLE.humans, AI_TABLE.ais);
    const ref = { current: undefined as GameDriver | undefined };
    const seats = delayedMastermind(ROUND_MS - SUGGESTION_MARGIN_MS - 300, ref);
    const driver = tableFor({ ...AI_TABLE, brain: seats.factory });
    ref.current = driver;
    void driver.run();
    await driver.advanceToPhase('lights_on');
    const named = (callsOf(seats, mastermind ?? -1, 'blackoutSignal')[0]?.ctx as BlackoutSignalContext).candidates[0] ?? '';
    expect(seatNamed(driver.game, named).alive).toBe(false);
  });

  it('a malformed answer changes nothing, and a later valid answer still counts', async () => {
    const [mastermind] = aiInfiltratorSeats(AI_TABLE.humans, AI_TABLE.ais);
    const seats = seatBrains((seat) =>
      seat === mastermind
        ? {
            blackoutSignal: (ctx: BlackoutSignalContext) => {
              if (ctx.round === 1) return { target: 5 as unknown as string };
              if (ctx.round === 2) return { target: ctx.candidates[0] ?? null };
              // An extra key makes the answer malformed, so it must not replace the round 2 pick.
              return { target: ctx.candidates[1] ?? null, extra: true } as unknown as { target: string };
            },
          }
        : { blackoutSignal: () => ({ target: null }) },
    );
    const driver = tableFor({ ...AI_TABLE, brain: seats.factory });
    void driver.run();
    await driver.advanceToPhase('lights_on');
    const valid = (callsOf(seats, mastermind ?? -1, 'blackoutSignal')[1]?.ctx as BlackoutSignalContext).candidates[0] ?? '';
    const malformed = (callsOf(seats, mastermind ?? -1, 'blackoutSignal')[2]?.ctx as BlackoutSignalContext).candidates[1] ?? '';
    expect(seatNamed(driver.game, valid).alive).toBe(false);
    expect(seatNamed(driver.game, malformed).alive).toBe(true);
  });
});

describe('ENG-BLK-10 and ENG-AI-06: the Guardian and Examiner AI calls', () => {
  /** The codename of the first AI Hunter-side seat, from a probe, and the seats of the Guardian and Examiner. */
  function powerSeats(): { target: string; guardian: number; examiner: number; mastermind: number } {
    const seats = probeSeats({ mode: 'humans', humans: HUMAN_TABLE.humans, ais: HUMAN_TABLE.ais });
    const hunter = seats.find((seat) => seat.role === 'hunter' && seat.isAI);
    const guardian = seats.find((seat) => seat.role === 'guardian');
    const examiner = seats.find((seat) => seat.role === 'examiner');
    const mastermind = seats.find((seat) => seat.role === 'infiltrator');
    return {
      target: hunter?.codename ?? '',
      guardian: guardian?.seat ?? -1,
      examiner: examiner?.seat ?? -1,
      mastermind: mastermind?.seat ?? -1,
    };
  }

  /** A table whose AI Guardian answers `choose` after `delayMs` with the target. The Mastermind is a human. */
  function shieldingGuardian(delayMs: number, ref: { current: GameDriver | undefined }): SeatBrains {
    const { target, guardian } = powerSeats();
    return seatBrains((seat) =>
      seat === guardian
        ? {
            choose: (ctx: ChooseContext) =>
              new Promise<string | null>((resolve) => {
                ref.current?.clock.after(delayMs, () => resolve(ctx.candidates.includes(target) ? target : null));
              }),
          }
        : { choose: () => null, blackoutSignal: () => ({ target: null }) },
    );
  }

  /** Runs the human Mastermind's pick of `target` against the Guardian's shield, and returns the target's seat record. */
  async function eraseWithShield(delayMs: number): Promise<{ alive: boolean; lightsOn: string[] }> {
    const { target, mastermind } = powerSeats();
    const ref = { current: undefined as GameDriver | undefined };
    const seats = shieldingGuardian(delayMs, ref);
    const driver = tableFor({ ...HUMAN_TABLE, brain: seats.factory });
    ref.current = driver;
    const picker = driver.game.snapshot().seats[mastermind];
    void driver.run();
    await driver.advanceToPhase('blackout');
    driver.sendAs(picker?.seat ?? -1, { t: 'blackout', targetSeat: seatNamed(driver.game, target).seat });
    await driver.advanceToPhase('lights_on');
    return {
      alive: seatNamed(driver.game, target).alive,
      lightsOn: narrationsOf(driver.host, 'h0')
        .filter((line) => line.kind === 'lights_on' || line.kind === 'death')
        .map((line) => line.text),
    };
  }

  it('a Guardian choice made in round 1 and delivered in round 2 shields the target', async () => {
    const outcome = await eraseWithShield(ROUND_MS + 2_000);
    expect(outcome.alive).toBe(true);
    // The shielded wording is one of two, chosen by the rng, so either may appear.
    expect(outcome.lightsOn.some((text) => SHIELDED_LINES.includes(text))).toBe(true);
    expect(outcome.lightsOn.some((text) => text.includes('was erased'))).toBe(false);
  });

  it('contrast: a Guardian choice that arrives after the blackout deadline shields nobody', async () => {
    const outcome = await eraseWithShield(2 * ROUND_MS - POWER_MARGIN_MS + 500);
    expect(outcome.alive).toBe(false);
  });

  it('the Guardian call budget is the blackout time left minus 1 s, and plain Hunters make no blackout call', async () => {
    const { guardian, examiner } = powerSeats();
    const seats = seatBrains(() => ({ choose: () => null, blackoutSignal: () => ({ target: null }) }));
    const driver = tableFor({ ...HUMAN_TABLE, brain: seats.factory });
    void driver.run();
    await driver.advanceToPhase('blackout');
    await driver.advanceToPhase('lights_on');

    const guardianCalls = callsOf(seats, guardian, 'choose');
    expect(guardianCalls).toHaveLength(1);
    expect(guardianCalls[0]?.budgetMs).toBe(2 * ROUND_MS - POWER_MARGIN_MS);
    expect((guardianCalls[0]?.ctx as ChooseContext).purpose).toBe('protect');
    const examinerCalls = callsOf(seats, examiner, 'choose');
    expect(examinerCalls).toHaveLength(1);
    expect((examinerCalls[0]?.ctx as ChooseContext).purpose).toBe('examine');
    for (const hunter of seatsWithRole(driver.game, 'hunter').filter((seat) => seat.isAI)) {
      expect(seats.handles.get(hunter.seat)?.calls ?? []).toHaveLength(0);
    }
  });
});

describe('ENG-BLK-11: the examination result reaches only the Examiner', () => {
  it('a human Examiner learns the kind of its pick privately, and nobody else hears it', async () => {
    const driver = createGame({
      mode: 'ai',
      humans: 5,
      ais: 2,
      seed: SEED,
      brain: quietBrainFactory(),
      config: { ...QUIET_CONFIG, startWithDay: false },
    });
    const examiner = seatsWithRole(driver.game, 'examiner')[0];
    const machine = seatsWithRole(driver.game, 'infiltrator')[0];
    void driver.run();
    await driver.advanceToPhase('blackout');
    driver.sendAs(examiner?.seat ?? -1, { t: 'blackout', targetSeat: machine?.seat ?? -1 });
    await driver.advanceToPhase('lights_on');

    const notice = `Examination result: ${machine?.codename} is an AI.`;
    expect(noticeTexts(driver.host, humanIdOfSeat(examiner as SnapshotSeat))).toContain(notice);
    for (const seat of seatsWithRole(driver.game, 'hunter')) {
      expect(noticeTexts(driver.host, humanIdOfSeat(seat))).not.toContain(notice);
    }
    expect(driver.game.snapshot().examinations).toEqual([
      { examinerSeat: examiner?.seat, seat: machine?.seat, team: 'infiltrator', blackout: 1 },
    ]);
    expect(privateOf(driver.host, humanIdOfSeat(examiner as SnapshotSeat))?.examinations).toEqual([
      { seat: machine?.seat, team: 'infiltrator', blackout: 1 },
    ]);
  });

  it('contrast: an Examiner that picks a human Hunter learns "human"', async () => {
    const driver = createGame({
      mode: 'ai',
      humans: 5,
      ais: 2,
      seed: SEED,
      brain: quietBrainFactory(),
      config: { ...QUIET_CONFIG, startWithDay: false },
    });
    const examiner = seatsWithRole(driver.game, 'examiner')[0];
    const fellowHuman = seatsWithRole(driver.game, 'hunter')[0];
    void driver.run();
    await driver.advanceToPhase('blackout');
    driver.sendAs(examiner?.seat ?? -1, { t: 'blackout', targetSeat: fellowHuman?.seat ?? -1 });
    await driver.advanceToPhase('lights_on');
    expect(noticeTexts(driver.host, humanIdOfSeat(examiner as SnapshotSeat))).toContain(
      `Examination result: ${fellowHuman?.codename} is human.`,
    );
  });

  /** The number of examinations recorded when the Examiner is eliminated during the blackout, or left alive. */
  async function examinationsWhen(eliminated: boolean): Promise<number> {
    const driver = createGame({
      mode: 'ai',
      humans: 5,
      ais: 2,
      seed: SEED,
      brain: quietBrainFactory(),
      config: { ...QUIET_CONFIG, startWithDay: false },
    });
    const examiner = seatsWithRole(driver.game, 'examiner')[0];
    const machine = seatsWithRole(driver.game, 'infiltrator')[0];
    void driver.run();
    await driver.advanceToPhase('blackout');
    driver.sendAs(examiner?.seat ?? -1, { t: 'blackout', targetSeat: machine?.seat ?? -1 });
    if (eliminated) {
      await driver.clock.advanceTo(driver.clock.now() + ROUND_MS);
      killSeats(driver.game, [examiner?.seat ?? -1]);
    }
    await driver.advanceToPhase('lights_on');
    return driver.game.snapshot().examinations.length;
  }

  it('an Examiner eliminated before the blackout ends gets no result, while a living one does', async () => {
    expect(await examinationsWhen(true)).toBe(0);
    expect(await examinationsWhen(false)).toBe(1);
  });
});

describe('ENG-AI-06 and ENG-AI-08: Audience gating and eliminated AI', () => {
  it('with no Audience no blackout call starts, and calls resume at the next round once one returns', async () => {
    const seats = seatBrains(() => ({ blackoutSignal: () => ({ target: null }) }));
    const driver = tableFor({ ...AI_TABLE, brain: seats.factory, extraMembers: ['spectator'] });
    for (const memberId of [...driver.host.members()]) {
      driver.host.setConnected(memberId, false);
    }
    void driver.run();
    await driver.advanceToPhase('blackout');
    const start = driver.clock.now();
    await driver.clock.advanceTo(start + ROUND_MS - 100);
    driver.host.setConnected('h0', true);
    await driver.clock.advanceTo(start + ROUND_MS + 1);

    for (const seat of aiInfiltratorSeats(AI_TABLE.humans, AI_TABLE.ais)) {
      expect(roundsOf(seats, seat)).toEqual([2]);
    }

    // Contrast: with an Audience in round 1, the same round asks every AI Infiltrator.
    const control = seatBrains(() => ({ blackoutSignal: () => ({ target: null }) }));
    const connected = tableFor({ ...AI_TABLE, brain: control.factory });
    void connected.run();
    await connected.advanceToPhase('blackout');
    for (const seat of aiInfiltratorSeats(AI_TABLE.humans, AI_TABLE.ais)) {
      expect(roundsOf(control, seat)).toEqual([1]);
    }
  });

  it('an eliminated AI Infiltrator gets no further call, and the Mastermind keeps all four rounds', async () => {
    const [mastermind, , partner] = aiInfiltratorSeats(AI_TABLE.humans, AI_TABLE.ais);
    const seats = seatBrains(() => ({ blackoutSignal: () => ({ target: null }) }));
    const driver = tableFor({ ...AI_TABLE, brain: seats.factory });
    void driver.run();
    await driver.advanceToPhase('blackout');
    const start = driver.clock.now();
    await driver.clock.advanceTo(start + ROUND_MS + 1);
    killSeats(driver.game, [partner ?? -1]);
    await driver.advanceToPhase('lights_on');

    expect(roundsOf(seats, partner ?? -1)).toEqual([1, 2]);
    expect(roundsOf(seats, mastermind ?? -1)).toEqual([1, 2, 3, 4]);
  });
});
