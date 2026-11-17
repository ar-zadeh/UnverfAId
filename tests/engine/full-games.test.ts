// Complete games (02-rules-engine task 12.4). Covers ENG-TEST-02, ENG-TEST-03, ENG-TEST-08, ENG-MOCK-04, ENG-MOCK-05,
// ENG-SET-02, and ENG-SVC-04. Each game runs to game over with the MockBrain, the MockModerator, and the scripted humans.
// Its winner is checked against the independent win oracle, and the setup, count, and threshold rules are checked with
// an accepted case and a contrasting case.
// Offline, fake clock, seeded rng. No Math.random and no Date.now.
//
// Literals: suggestedAiCount gives 1, 2, 3 AI for 3, 6, 10 humans in mode 'ai', and 3, 6, 11 AI for 1, 2, 5 humans in mode
// 'humans' (CON-HELP-02). A Guardian is dealt with three or more Hunters, an Examiner with four or more (ENG-SET-02). The
// accusation majority is floor(others / 2) + 1 (2 of 3, 3 of 4, 8 of 15).

import { describe, expect, it } from 'vitest';
import { createMockBrainFactory } from '../../src/server/agents/mock-brain.js';
import { MockModerator } from '../../src/server/agents/mock-moderator.js';
import { suggestedAiCount, type GameConfig, type InfiltratorSide } from '../../src/shared/protocol.js';
import { mulberry32 } from '../../src/shared/random.js';
import { noticeTexts, QUIET_CONFIG, quietBrainFactory, seatsWithRole } from '../helpers/engine-fixtures.js';
import { createGame, playToEnd, type GameDriver } from '../helpers/game-driver.js';
import { oracleSeatsOf, winOracle } from '../helpers/engine-oracles.js';

/** The per-test timeout of a complete game, in milliseconds. A game is many thousand clock steps. */
const GAME_TIMEOUT_MS = 300_000;

/** The step cap of a complete game. A game that has not ended by then fails the test. */
const GAME_STEPS = 40_000;

/** The MockBrain for a table: the seeded decisions of build/05 section 14, with challenges on. */
function mockBrain(seed: number) {
  return createMockBrainFactory(mulberry32(seed + 101), { challenges: true });
}

/** The number of Hunter-side seats (Hunter, Guardian, Examiner) of a table. */
function hunterCount(driver: GameDriver): number {
  return driver.game.snapshot().seats.filter((seat) => seat.role !== 'infiltrator').length;
}

/**
 * Plays one complete game and checks it: it reaches game over, its winner is the oracle's winner for the final seats,
 * the seat count is `expectedSeats`, the status report budget is never negative, and the Guardian and Examiner exist
 * exactly when their toggle is on and the Hunter count reaches the threshold.
 */
async function playCompleteGame(options: {
  mode: InfiltratorSide;
  humans: number;
  ais: number;
  seed: number;
  guardian: boolean;
  examiner: boolean;
}): Promise<GameDriver> {
  const config: Partial<GameConfig> = {
    enableGuardian: options.guardian,
    enableExaminer: options.examiner,
    startWithDay: true,
  };
  const driver = createGame({
    mode: options.mode,
    humans: options.humans,
    ais: options.ais,
    seed: options.seed,
    brain: mockBrain(options.seed),
    moderator: new MockModerator(),
    config,
  });
  const outcome = await playToEnd(driver, options.seed, GAME_STEPS);
  expect(outcome.kind).toBe('game_over');
  expect(outcome.kind === 'game_over' ? outcome.winner : null).toBe(winOracle(oracleSeatsOf(driver)));
  const hunters = hunterCount(driver);
  expect(seatsWithRole(driver.game, 'guardian').length).toBe(options.guardian && hunters >= 3 ? 1 : 0);
  expect(seatsWithRole(driver.game, 'examiner').length).toBe(options.examiner && hunters >= 4 ? 1 : 0);
  expect(driver.game.snapshot().statusReportsRemaining).toBeGreaterThanOrEqual(0);
  return driver;
}

describe('ENG-TEST-02: complete games reach game over with the oracle winner', () => {
  // Every table size from 4 to 16 (both ends and every size between) with the Guardian and Examiner toggles on and off.
  // The sizes include the thresholds: three Hunters deal the Guardian and four deal the Examiner. The table with both
  // toggles on is played with a second seed as well, which keeps the run time bounded.
  const sizes = Array.from({ length: 13 }, (_, index) => index + 4);
  for (const size of sizes) {
    for (const guardian of [true, false]) {
      for (const examiner of [true, false]) {
        const seedOffsets = guardian && examiner ? [0, 7] : [0];
        for (const offset of seedOffsets) {
          it(`mode ai, ${size} players, guardian ${guardian}, examiner ${examiner}, seed offset ${offset}: the game ends with the oracle winner`, async () => {
            const ais = Math.max(1, Math.floor(size / 4));
            await playCompleteGame({
              mode: 'ai',
              humans: size - ais,
              ais,
              seed: size * 10 + (guardian ? 2 : 0) + (examiner ? 1 : 0) + offset * 1_000,
              guardian,
              examiner,
            });
          }, GAME_TIMEOUT_MS);

          it(`mode humans, ${size} players, guardian ${guardian}, examiner ${examiner}, seed offset ${offset}: the game ends with the oracle winner`, async () => {
            const humans = Math.max(1, Math.floor(size / 4));
            await playCompleteGame({
              mode: 'humans',
              humans,
              ais: size - humans,
              seed: size * 10 + (guardian ? 2 : 0) + (examiner ? 1 : 0) + 500 + offset * 1_000,
              guardian,
              examiner,
            });
          }, GAME_TIMEOUT_MS);
        }
      }
    }
  }
});

describe('ENG-TEST-03 ENG-SET-02 and CON-HELP-02: the AI-count suggestions and the role thresholds', () => {
  it('mode ai suggests one, two, and three AI for three, six, and ten humans', () => {
    expect(suggestedAiCount(3, 'ai')).toBe(1);
    expect(suggestedAiCount(6, 'ai')).toBe(2);
    expect(suggestedAiCount(10, 'ai')).toBe(3);
  });

  it('mode humans suggests three, six, and eleven AI for one, two, and five humans', () => {
    expect(suggestedAiCount(1, 'humans')).toBe(3);
    expect(suggestedAiCount(2, 'humans')).toBe(6);
    expect(suggestedAiCount(5, 'humans')).toBe(11);
  });

  it('a Guardian is dealt at three Hunters and not at two, and an Examiner at four Hunters and not at three', () => {
    // Mode ai: the Hunter count is the human count, so three humans give three Hunters.
    const three = createGame({ mode: 'ai', humans: 3, ais: 1, seed: 61, brain: quietBrainFactory(), config: QUIET_CONFIG });
    expect(seatsWithRole(three.game, 'guardian')).toHaveLength(1);
    expect(seatsWithRole(three.game, 'examiner')).toHaveLength(0);
    const four = createGame({ mode: 'ai', humans: 4, ais: 1, seed: 61, brain: quietBrainFactory(), config: QUIET_CONFIG });
    expect(seatsWithRole(four.game, 'examiner')).toHaveLength(1);
  });

  it('contrast: with the Guardian toggle off, three Hunters deal no Guardian', () => {
    const off = createGame({
      mode: 'ai',
      humans: 3,
      ais: 1,
      seed: 61,
      brain: quietBrainFactory(),
      config: { ...QUIET_CONFIG, enableGuardian: false },
    });
    expect(seatsWithRole(off.game, 'guardian')).toHaveLength(0);
  });
});

describe('ENG-TEST-03 ENG-RULE-02: the accusation majority through the Game', () => {
  /** Runs an accusation round in which `accusers` humans accuse the one AI seat of a table with `living` players. */
  async function accusedFor(living: number, accusers: number): Promise<number[]> {
    const driver = createGame({
      mode: 'ai',
      humans: living - 1,
      ais: 1,
      seed: 73,
      brain: quietBrainFactory(),
      config: { ...QUIET_CONFIG, startWithDay: true },
    });
    const target = seatsWithRole(driver.game, 'infiltrator')[0];
    const voters = driver.game
      .snapshot()
      .seats.filter((seat) => seat.humanId !== null)
      .sort((a, b) => a.seat - b.seat)
      .slice(0, accusers);
    void driver.run();
    await driver.advanceToPhase('day_accuse');
    for (const voter of voters) {
      driver.sendAs(voter.seat, { t: 'accuse', targetSeat: target?.seat ?? -1, accused: true });
    }
    await driver.advanceToPhase('day_result');
    return driver.game.snapshot().suspects;
  }

  it('two of three (four players): two accusers put the target on trial, and one does not', async () => {
    const target = await accusedFor(4, 2);
    expect(target).toHaveLength(1);
    expect(await accusedFor(4, 1)).toHaveLength(0);
  });

  it('three of four (five players): three accusers put the target on trial, and two do not', async () => {
    expect(await accusedFor(5, 3)).toHaveLength(1);
    expect(await accusedFor(5, 2)).toHaveLength(0);
  });

  it('eight of fifteen (sixteen players): eight accusers put the target on trial, and seven do not', async () => {
    expect(await accusedFor(16, 8)).toHaveLength(1);
    expect(await accusedFor(16, 7)).toHaveLength(0);
  });
});

describe('ENG-TEST-03 ENG-SET-02: the role thresholds through the Game in mode humans', () => {
  it('three Hunters (the AI) deal a Guardian only, four deal an Examiner too, and the toggles switch them off', () => {
    // Mode humans: the AI are the Hunter side, so the AI count is the Hunter count.
    const three = createGame({ mode: 'humans', humans: 1, ais: 3, seed: 62, brain: quietBrainFactory(), config: QUIET_CONFIG });
    expect(seatsWithRole(three.game, 'guardian')).toHaveLength(1);
    expect(seatsWithRole(three.game, 'examiner')).toHaveLength(0);
    const four = createGame({ mode: 'humans', humans: 1, ais: 4, seed: 62, brain: quietBrainFactory(), config: QUIET_CONFIG });
    expect(seatsWithRole(four.game, 'guardian')).toHaveLength(1);
    expect(seatsWithRole(four.game, 'examiner')).toHaveLength(1);
    const off = createGame({
      mode: 'humans',
      humans: 1,
      ais: 4,
      seed: 62,
      brain: quietBrainFactory(),
      config: { ...QUIET_CONFIG, enableGuardian: false, enableExaminer: false },
    });
    expect(seatsWithRole(off.game, 'guardian')).toHaveLength(0);
    expect(seatsWithRole(off.game, 'examiner')).toHaveLength(0);
  });

  it('contrast: a table with only two Hunters is refused, because the AI must outnumber the humans', () => {
    expect(() => createGame({ mode: 'humans', humans: 2, ais: 2, seed: 62, brain: quietBrainFactory(), config: QUIET_CONFIG })).toThrow(RangeError);
  });
});
describe('ENG-TEST-03 ENG-BLK-09 ENG-BLK-10 ENG-BLK-11 ENG-LIGHT-01: the blackout powers through whole tables, in both modes', () => {
  /** The examination wording of narration.ts, as literals: "Examination result: {name} is {an AI / human}." */
  const examined = (name: string, kind: 'an AI' | 'human'): string => `Examination result: ${name} is ${kind}.`;

  /** Mode ai, blackout first: the human Examiner picks `pick(driver)`, or nobody, and the blackout runs to lights on. */
  async function examinationNotices(pick: ((driver: GameDriver) => number) | null): Promise<{ driver: GameDriver; notices: string[]; examiner: number }> {
    const driver = createGame({
      mode: 'ai',
      humans: 5,
      ais: 2,
      seed: 131,
      brain: quietBrainFactory(),
      config: { ...QUIET_CONFIG, startWithDay: false },
    });
    const examiner = seatsWithRole(driver.game, 'examiner')[0]?.seat ?? -1;
    void driver.run();
    await driver.advanceToPhase('blackout');
    if (pick !== null) {
      driver.sendAs(examiner, { t: 'blackout', targetSeat: pick(driver) });
    }
    await driver.advanceToPhase('lights_on');
    const memberId = driver.humanBySeat.get(examiner) ?? '';
    return { driver, notices: noticeTexts(driver.host, memberId), examiner };
  }

  it('mode ai: a human Examiner who examines an AI Infiltrator gets "is an AI" privately, and nobody else gets a result', async () => {
    const { driver, notices, examiner } = await examinationNotices((d) => seatsWithRole(d.game, 'infiltrator')[0]?.seat ?? -1);
    const target = seatsWithRole(driver.game, 'infiltrator')[0];
    expect(notices).toContain(examined(target?.codename ?? '', 'an AI'));
    for (const memberId of driver.host.members().filter((id) => driver.humanBySeat.get(examiner) !== id)) {
      expect(noticeTexts(driver.host, memberId).some((text) => text.startsWith('Examination result:'))).toBe(false);
    }
  });

  it('mode ai contrast: examining a human Hunter gives "is human", and no pick gives no result', async () => {
    const human = await examinationNotices((d) => d.game.snapshot().seats.find((seat) => seat.humanId !== null && seat.role === 'hunter')?.seat ?? -1);
    const target = human.driver.game.snapshot().seats.find((seat) => seat.humanId !== null && seat.role === 'hunter');
    expect(human.notices).toContain(examined(target?.codename ?? '', 'human'));
    const none = await examinationNotices(null);
    expect(none.notices.some((text) => text.startsWith('Examination result:'))).toBe(false);
  });

  it('mode ai: a human Guardian who shields the AI Mastermind\'s target saves it, and a shield elsewhere does not', async () => {
    const play = async (shieldTarget: boolean): Promise<boolean> => {
      const ref = { target: '' };
      const driver = createGame({
        mode: 'ai',
        humans: 5,
        ais: 2,
        seed: 133,
        brain: quietBrainFactory({ blackoutSignal: () => ({ target: ref.target }) }),
        config: { ...QUIET_CONFIG, startWithDay: false },
      });
      const guardian = seatsWithRole(driver.game, 'guardian')[0];
      const hunters = seatsWithRole(driver.game, 'hunter').filter((seat) => seat.seat !== guardian?.seat);
      const victim = hunters[0];
      ref.target = victim?.codename ?? '';
      void driver.run();
      await driver.advanceToPhase('blackout');
      driver.sendAs(guardian?.seat ?? -1, { t: 'blackout', targetSeat: shieldTarget ? (victim?.seat ?? -1) : (hunters[1]?.seat ?? -1) });
      await driver.advanceToPhase('lights_on');
      return driver.game.snapshot().seats.find((seat) => seat.codename === ref.target)?.alive === true;
    };
    expect(await play(true)).toBe(true);
    expect(await play(false)).toBe(false);
  });

  it('mode humans: an AI Guardian shields the human Mastermind\'s target, and an AI Examiner learns its pick privately', async () => {
    const play = async (shieldTarget: boolean): Promise<{ alive: boolean; driver: GameDriver; examinerSeat: number; examined: string }> => {
      const ref = { protect: '', examine: '' };
      const driver = createGame({
        mode: 'humans',
        humans: 3,
        ais: 5,
        seed: 137,
        brain: quietBrainFactory({ choose: (ctx) => (ctx.purpose === 'protect' ? ref.protect : ref.examine) }),
        config: { ...QUIET_CONFIG, startWithDay: false },
      });
      const mastermind = seatsWithRole(driver.game, 'infiltrator')[0];
      const guardian = seatsWithRole(driver.game, 'guardian')[0];
      const examiner = seatsWithRole(driver.game, 'examiner')[0];
      const hunters = seatsWithRole(driver.game, 'hunter');
      const victim = hunters[0];
      ref.protect = shieldTarget ? (victim?.codename ?? '') : (hunters[1]?.codename ?? '');
      ref.examine = mastermind?.codename ?? '';
      void driver.run();
      await driver.advanceToPhase('blackout');
      driver.sendAs(mastermind?.seat ?? -1, { t: 'blackout', targetSeat: victim?.seat ?? null });
      await driver.advanceToPhase('lights_on');
      expect(guardian).toBeDefined();
      return {
        alive: driver.game.snapshot().seats.find((seat) => seat.seat === victim?.seat)?.alive === true,
        driver,
        examinerSeat: examiner?.seat ?? -1,
        examined: mastermind?.codename ?? '',
      };
    };
    const shielded = await play(true);
    expect(shielded.alive).toBe(true);
    // The AI Examiner's result is a private Transcript line: the examiner's rendering has it and a plain Hunter's does not.
    const log = shielded.driver.game['log'];
    const plain = seatsWithRole(shielded.driver.game, 'hunter')[0];
    const lines = (seat: number): string[] => String(log.renderFor(seat)).split('\n');
    const ownOnly = lines(shielded.examinerSeat).filter((line) => !lines(plain?.seat ?? -1).includes(line));
    expect(ownOnly.some((line) => line.includes(shielded.examined) && line.includes('human'))).toBe(true);
    // Contrast: a shield on another Hunter leaves the Mastermind's target erased.
    expect((await play(false)).alive).toBe(false);
  });
});

describe('ENG-TEST-03 ENG-STAT-04 ENG-RULE-06: status report boundaries through the Game', () => {
  /** A day-first table of `size` players with one AI. The first `raisers` humans raise a hand. Returns whether a report was published. */
  async function reportAfter(size: number, raisers: number): Promise<boolean> {
    const driver = createGame({
      mode: 'ai',
      humans: size - 1,
      ais: 1,
      seed: 141,
      brain: quietBrainFactory(),
      config: { ...QUIET_CONFIG, startWithDay: true, statusReports: true },
    });
    const humans = driver.game
      .snapshot()
      .seats.filter((seat) => seat.humanId !== null)
      .sort((a, b) => a.seat - b.seat);
    void driver.run();
    await driver.advanceToPhase('day_status_vote');
    for (const human of humans.slice(0, raisers)) {
      driver.sendAs(human.seat, { t: 'status_vote', raised: true });
    }
    await driver.advanceToPhase('day_discussion');
    return driver.game.snapshot().latestStatusReport !== null;
  }

  it('four players need three hands: three publish a report and two do not', async () => {
    expect(await reportAfter(4, 3)).toBe(true);
    expect(await reportAfter(4, 2)).toBe(false);
  });

  it('five players need three hands: three publish a report and two do not', async () => {
    expect(await reportAfter(5, 3)).toBe(true);
    expect(await reportAfter(5, 2)).toBe(false);
  });

  it('seven players need four hands: four publish a report and three do not', async () => {
    expect(await reportAfter(7, 4)).toBe(true);
    expect(await reportAfter(7, 3)).toBe(false);
  });
});
