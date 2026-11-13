// Lights on, the erase, and the win check (02-rules-engine task 10.3). Covers ENG-LIGHT-01 to 03, ENG-OVER-02 (no winner
// before game over), ENG-RULE-04 (the win check after the erase), ENG-NARR-03 (logged narration), and the blackout erase
// path of the seat-elimination safeguards (reapStaleWork).
// Offline, fake clock, seeded rng, scripted Brains from tests/helpers. No Math.random and no Date.now.
//
// Literals: the three lightsOnDeath wordings, the two shielded and the two no-target lightsOnNoDeath wordings, the
// Transcript lines of build/05 section 6, and LIGHTS_ON_MS (9 s at scale 1). Mode 'ai' is used when a human Guardian is
// needed (the Hunter side is human there), and mode 'humans' when the Guardian must be an AI.

import { describe, expect, it } from 'vitest';
import type { BlackoutSignalContext, BrainFactory, ChooseContext } from '../../src/server/agents/contract.js';
import type { GameConfig, SnapshotSeat } from '../../src/shared/protocol.js';
import { settle } from '../helpers/fake-clock.js';
import { createGame, type GameDriver } from '../helpers/game-driver.js';
import { scriptedBrainFactory, type ScriptedBehaviors } from '../helpers/scripted-brain.js';
import { hunterSideSeatsOf, lastState, QUIET_CONFIG, narrationsOf, seatNamed, seatsWithRole } from '../helpers/engine-fixtures.js';

/** The seed of every table in this file. */
const SEED = 23;

/** LIGHTS_ON_MS at scale 1, in milliseconds. */
const LIGHTS_ON_MS = 9_000;

/** The three lightsOnDeath wordings, with the codename filled in (narration.ts, copied as templates). */
function deathLines(name: string): string[] {
  return [
    `The lights come back. ${name} has been erased. Their role stays hidden.`,
    `The power returns, and ${name} does not. Their role stays hidden.`,
    `The lights come back over an empty chair: ${name} is gone. Their role stays hidden.`,
  ];
}

/** The two shielded wordings of lightsOnNoDeath (narration.ts, copied as literals). */
const SHIELDED_LINES = [
  'The lights come back. Someone was targeted in the dark, but the Guardian got there first. Nobody was erased.',
  'The lights come back. There was an attempt, and there was a shield. Everyone is still here.',
];

/** The two no-target wordings of lightsOnNoDeath (narration.ts, copied as literals). */
const NO_TARGET_LINES = [
  'The lights come back. Remarkably, nobody was erased.',
  'The lights come back over a quiet table. Everyone is still here.',
];

/** The Transcript lines of the lights-on outcome (build/05 section 6, copied as literals). */
const NOBODY_ERASED_LINE = 'Lights on: nobody was erased.';
const SURVIVED_LINE = 'Lights on: someone was targeted but survived.';
const NO_TARGET_LINE = 'Infiltrators: no target was chosen.';

/** A Brain behaviour set in which the AI Mastermind names the first living Hunter-side player, or nobody. */
function mastermindBehaviors(pick: boolean): ScriptedBehaviors {
  return {
    blackoutSignal: (ctx: BlackoutSignalContext) => ({ target: pick ? (ctx.candidates[0] ?? null) : null }),
    choose: () => null,
    statusVote: () => false,
    speak: () => ({ text: null }),
    accuse: () => [],
  };
}

/** Mode 'ai', blackout-first by default: `ais` AI Infiltrators against `humans` humans, with the quiet flags. */
function aiTable(options: {
  brain: BrainFactory;
  humans?: number;
  ais?: number;
  config?: Partial<GameConfig>;
  pauseScale?: number;
  startWithDay?: boolean;
}): GameDriver {
  return createGame({
    mode: 'ai',
    humans: options.humans ?? 5,
    ais: options.ais ?? 2,
    seed: SEED,
    brain: options.brain,
    config: { ...QUIET_CONFIG, startWithDay: options.startWithDay ?? false, ...options.config },
    pauseScale: options.pauseScale,
  });
}

/** The narration texts of kind `lights_on` or `death` that a member received, in order. */
function lightsOnTexts(driver: GameDriver, memberId: string): string[] {
  return narrationsOf(driver.host, memberId)
    .filter((line) => line.kind === 'lights_on' || line.kind === 'death')
    .map((line) => line.text);
}

describe('ENG-LIGHT-01 ENG-LIGHT-03: the three outcomes of the erase', () => {
  it('an unshielded target is erased, announced as a death, and logged with the Infiltrators line for the Infiltrators', async () => {
    const driver = aiTable({ brain: scriptedBrainFactory({ behaviors: mastermindBehaviors(true) }).factory });
    const infiltrator = seatsWithRole(driver.game, 'infiltrator')[0];
    const [target] = hunterSideSeatsOf(driver.game).filter((seat) => seat.alive);
    void driver.run();
    await driver.advanceToPhase('lights_on');
    const erased = seatNamed(driver.game, target?.codename ?? '');

    expect(erased.alive).toBe(false);
    expect(erased.eliminatedBy).toBe('blackout');
    expect(deathLines(erased.codename)).toContain(lightsOnTexts(driver, 'h0')[0] ?? '');
    // The public state keeps the erased role hidden until game over.
    const erasedPublic = lastState(driver.host, 'h0')?.pub.players.find((player) => player.seat === erased.seat);
    expect(erasedPublic?.alive).toBe(false);
    expect(erasedPublic?.revealedRole).toBeNull();

    // Everyone reads the death line, and only the Infiltrators read the final target line.
    expect(driver.game['log'].renderFor(erased.seat)).toContain(
      `Lights on: ${erased.codename} was erased. Their role remains hidden.`,
    );
    expect(driver.game['log'].renderFor(infiltrator?.seat ?? -1)).toContain(
      `Infiltrators: final target was ${erased.codename}.`,
    );
    expect(driver.game['log'].renderFor(erased.seat)).not.toContain(
      `Infiltrators: final target was ${erased.codename}.`,
    );
  });

  it('a target that the Guardian shields erases nobody, and the shielded wording is announced', async () => {
    const driver = aiTable({ brain: scriptedBrainFactory({ behaviors: mastermindBehaviors(true) }).factory, config: { enableGuardian: true } });
    const guardian = seatsWithRole(driver.game, 'guardian')[0];
    const infiltrator = seatsWithRole(driver.game, 'infiltrator')[0];
    const [target] = hunterSideSeatsOf(driver.game).filter((seat) => seat.alive);
    void driver.run();
    await driver.advanceToPhase('blackout');
    driver.sendAs(guardian?.seat ?? -1, { t: 'blackout', targetSeat: target?.seat ?? null });
    await driver.advanceToPhase('lights_on');

    expect(seatNamed(driver.game, target?.codename ?? '').alive).toBe(true);
    expect(SHIELDED_LINES).toContain(lightsOnTexts(driver, 'h0')[0] ?? '');
    expect(driver.game['log'].renderFor(0)).toContain(SURVIVED_LINE);
    expect(driver.game['log'].renderFor(infiltrator?.seat ?? -1)).toContain(
      `Infiltrators: final target was ${target?.codename}.`,
    );
  });

  it('contrast: a shield on a different player leaves the chosen target to be erased', async () => {
    const driver = aiTable({ brain: scriptedBrainFactory({ behaviors: mastermindBehaviors(true) }).factory, config: { enableGuardian: true } });
    const guardian = seatsWithRole(driver.game, 'guardian')[0];
    const [target, other] = hunterSideSeatsOf(driver.game).filter((seat) => seat.alive);
    void driver.run();
    await driver.advanceToPhase('blackout');
    driver.sendAs(guardian?.seat ?? -1, { t: 'blackout', targetSeat: other?.seat ?? null });
    await driver.advanceToPhase('lights_on');
    expect(seatNamed(driver.game, target?.codename ?? '').alive).toBe(false);
    expect(seatNamed(driver.game, other?.codename ?? '').alive).toBe(true);
    expect(driver.game['log'].renderFor(0)).not.toContain(SURVIVED_LINE);
  });

  it('with no target, nobody is erased, and the no-target wording and both Transcript lines are used', async () => {
    const driver = aiTable({ brain: scriptedBrainFactory({ behaviors: mastermindBehaviors(false) }).factory });
    const infiltrator = seatsWithRole(driver.game, 'infiltrator')[0];
    void driver.run();
    await driver.advanceToPhase('lights_on');
    expect(driver.game.snapshot().seats.every((seat) => seat.alive)).toBe(true);
    expect(NO_TARGET_LINES).toContain(lightsOnTexts(driver, 'h0')[0] ?? '');
    expect(driver.game['log'].renderFor(0)).toContain(NOBODY_ERASED_LINE);
    expect(driver.game['log'].renderFor(infiltrator?.seat ?? -1)).toContain(NO_TARGET_LINE);
  });

  it('contrast: a chosen target produces a death, never the no-target wording, and no no-target line', async () => {
    const driver = aiTable({ brain: scriptedBrainFactory({ behaviors: mastermindBehaviors(true) }).factory });
    const infiltrator = seatsWithRole(driver.game, 'infiltrator')[0];
    void driver.run();
    await driver.advanceToPhase('lights_on');
    expect(NO_TARGET_LINES).not.toContain(lightsOnTexts(driver, 'h0')[0] ?? '');
    expect(driver.game['log'].renderFor(infiltrator?.seat ?? -1)).not.toContain(NO_TARGET_LINE);
  });
});

describe('ENG-LIGHT-02 ENG-OVER-02: the win check and the hold', () => {
  it('a winner decided by the erase stays out of every message until game over', async () => {
    // Day first: three humans and two AI, so one erase of a human gives the Infiltrators parity, and the game is decided.
    const driver = aiTable({ brain: scriptedBrainFactory({ behaviors: mastermindBehaviors(true) }).factory, humans: 3, ais: 2, startWithDay: true });
    void driver.run();
    await driver.advanceToPhase('lights_on');
    expect(driver.game.snapshot().winner).not.toBeNull();
    expect(driver.game.phase).toBe('lights_on');

    const states = driver.host.messagesTo('h0', 'state');
    expect(states.every((state) => state.pub.winner === null)).toBe(true);
    expect(driver.host.messagesTo('h0', 'game_over')).toHaveLength(0);
    expect(narrationsOf(driver.host, 'h0').some((line) => line.kind === 'win')).toBe(false);

    await driver.advanceToPhase('game_over');
    expect(driver.host.messagesTo('h0', 'game_over')).toHaveLength(1);
  });

  it('the lights-on hold is LIGHTS_ON_MS after the announcement, scaled by pauseScale', async () => {
    // The hold can be shorter than a one-second step, so the test moves the clock to the blackout's end exactly.
    const scaled = aiTable({ brain: scriptedBrainFactory({ behaviors: mastermindBehaviors(true) }).factory, pauseScale: 0.01 });
    void scaled.run();
    await scaled.advanceToPhase('blackout');
    const scaledEnd = scaled.game.snapshot().phaseEndsAt ?? -1;
    await scaled.clock.advanceTo(scaledEnd);
    await settle();
    expect(scaled.game.phase).toBe('lights_on');
    expect(scaled.game.snapshot().phaseEndsAt).toBe(scaledEnd + 90);

    const full = aiTable({ brain: scriptedBrainFactory({ behaviors: mastermindBehaviors(true) }).factory });
    void full.run();
    await full.advanceToPhase('blackout');
    const fullEnd = full.game.snapshot().phaseEndsAt ?? -1;
    await full.clock.advanceTo(fullEnd);
    await settle();
    expect(full.game.phase).toBe('lights_on');
    expect(full.game.snapshot().phaseEndsAt).toBe(fullEnd + LIGHTS_ON_MS);
  });

  it('a day cycle continues when no winner is decided', async () => {
    const driver = aiTable({ brain: scriptedBrainFactory({ behaviors: mastermindBehaviors(true) }).factory });
    void driver.run();
    await driver.advanceToPhase('lights_on');
    expect(driver.game.snapshot().winner).toBeNull();
    await driver.advanceToPhase('day_status_vote');
    expect(driver.game.snapshot().dayNumber).toBe(1);
  });
});

describe('ENG-LIGHT-01 and the blackout erase safeguards', () => {
  it('the erase calls reapStaleWork after it marks the seat dead', async () => {
    const driver = aiTable({ brain: scriptedBrainFactory({ behaviors: mastermindBehaviors(true) }).factory });
    const game = driver.game;
    const original = game['reapStaleWork'];
    let deadAtReap: boolean[] = [];
    let reaped = 0;
    game['reapStaleWork'] = (): void => {
      reaped += 1;
      deadAtReap = game.snapshot().seats.map((seat) => !seat.alive);
      original.call(game);
    };
    void driver.run();
    await driver.advanceToPhase('lights_on');
    expect(reaped).toBeGreaterThan(0);
    // The last reap follows the erase, so the erased seat already reads as dead when the reap runs.
    expect(deadAtReap.some((dead) => dead)).toBe(true);
  });

  it('a late answer of an erased AI Guardian is discarded, while a living AI Examiner still has its answer applied', async () => {
    // Humans mode: the human Mastermind erases the AI Guardian. The Guardian's choose answers during the blackout (round 2),
    // and the Examiner's answers at the same moment. The answer of the erased Guardian is delivered after the lights are on.
    const probe = createGame({ mode: 'humans', humans: 3, ais: 5, seed: SEED, brain: scriptedBrainFactory().factory, config: { ...QUIET_CONFIG, startWithDay: false } });
    const guardian = seatsWithRole(probe.game, 'guardian')[0];
    const examiner = seatsWithRole(probe.game, 'examiner')[0];
    const mastermind = seatsWithRole(probe.game, 'infiltrator')[0];
    const ref: { current: GameDriver | undefined } = { current: undefined };
    const driver = createGame({
      mode: 'humans',
      humans: 3,
      ais: 5,
      seed: SEED,
      brain: scriptedBrainFactory({
        behaviors: {
          blackoutSignal: () => ({ target: null }),
          statusVote: () => false,
          speak: () => ({ text: null }),
          accuse: () => [],
          choose: (ctx: ChooseContext) =>
            new Promise<string | null>((resolve) => {
              const late = ctx.purpose === 'protect';
              ref.current?.clock.after(late ? 31_000 : 20_000, () => resolve(ctx.candidates[0] ?? null));
            }),
        },
      }).factory,
      config: { ...QUIET_CONFIG, startWithDay: false },
    });
    ref.current = driver;
    const applied: number[] = [];
    const original = driver.game['applyPowerAnswer'];
    driver.game['applyPowerAnswer'] = (seat: number, name: string | null, purpose: 'protect' | 'examine'): void => {
      // Only a real answer counts as applied. A fallback (null) at the deadline does nothing.
      if (name !== null) {
        applied.push(seat);
      }
      original.call(driver.game, seat, name, purpose);
    };
    void driver.run();
    await driver.advanceToPhase('blackout');
    driver.sendAs(mastermind?.seat ?? -1, { t: 'blackout', targetSeat: guardian?.seat ?? -1 });
    await driver.advanceToPhase('lights_on');
    expect(seatNamed(driver.game, guardian?.codename ?? '').alive).toBe(false);
    expect(applied).not.toContain(guardian?.seat);
    await driver.clock.advanceTo(driver.clock.now() + 12_000);
    expect(applied).not.toContain(guardian?.seat);
    expect(applied).toContain(examiner?.seat);
  });

  it('after the erase only the lights-on hold is pending', async () => {
    const driver = aiTable({ brain: scriptedBrainFactory({ behaviors: mastermindBehaviors(true) }).factory });
    void driver.run();
    await driver.advanceToPhase('lights_on');
    expect(driver.clock.pendingCount()).toBe(1);
  });
});
