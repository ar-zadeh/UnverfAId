// Engine oracles (02-rules-engine task 12.1). Covers ENG-TEST-02, ENG-TEST-06, ENG-RULE-02, ENG-RULE-03, and ENG-RULE-04.
// Literal cases come from build/03 (sections 5, 7, 9, and 10) and the rules text. Each accepted case has a contrast that
// changes one input and expects a different outcome, and a wrong input is flagged by the step check.
// Offline, fake clock, seeded rng, scripted Brains from tests/helpers. No Math.random and no Date.now.

import { describe, expect, it } from 'vitest';
import type { PublicState, Role, TableSnapshot } from '../../src/shared/protocol.js';
import {
  accusationOracle,
  publicDiscrepancies,
  speakingOrderOracle,
  stepDiscrepancies,
  voteOracle,
  winOracle,
  type OracleSeat,
} from '../helpers/engine-oracles.js';
import { QUIET_CONFIG, quietBrainFactory } from '../helpers/engine-fixtures.js';
import { createGame } from '../helpers/game-driver.js';

/** Builds seats for the win oracle: `infiltrators` Infiltrators, then the listed Hunter-side roles, alive unless listed. */
function table(infiltrators: number, hunterSide: readonly Role[], dead: readonly number[] = []): OracleSeat[] {
  const roles: Role[] = [...Array.from({ length: infiltrators }, () => 'infiltrator' as Role), ...hunterSide];
  return roles.map((role, seat) => ({ seat, role, alive: !dead.includes(seat) }));
}

describe('ENG-RULE-04: the win oracle', () => {
  it('two Infiltrators against three Hunters have no winner yet', () => {
    expect(winOracle(table(2, ['hunter', 'hunter', 'hunter']))).toBeNull();
  });

  it('three Infiltrators against three Hunters are at parity, and the Infiltrators win', () => {
    expect(winOracle(table(3, ['hunter', 'hunter', 'hunter']))).toBe('infiltrator');
  });

  it('the Guardian and the Examiner count as Hunters, so removing one of them brings parity', () => {
    const withBoth = table(2, ['hunter', 'guardian', 'examiner']);
    expect(winOracle(withBoth)).toBeNull();
    const examinerDead = table(2, ['hunter', 'guardian', 'examiner'], [4]);
    expect(winOracle(examinerDead)).toBe('infiltrator');
  });

  it('zero living Infiltrators give the Hunters the win, and one living Infiltrator does not', () => {
    expect(winOracle(table(1, ['hunter', 'hunter'], [0]))).toBe('hunter');
    expect(winOracle(table(1, ['hunter', 'hunter']))).toBeNull();
  });
});

describe('ENG-RULE-02: the accusation oracle', () => {
  it('two of three (four living players) puts the target on trial', () => {
    expect(accusationOracle([{ accuserSeat: 1, targetSeat: 0 }, { accuserSeat: 2, targetSeat: 0 }], [0, 1, 2, 3])).toEqual([0]);
  });

  it('contrast: one accuser short of two of three keeps the target off trial', () => {
    expect(accusationOracle([{ accuserSeat: 1, targetSeat: 0 }], [0, 1, 2, 3])).toEqual([]);
  });

  it('three of four (five living players) needs three accusers', () => {
    const living = [0, 1, 2, 3, 4];
    const two = [{ accuserSeat: 1, targetSeat: 0 }, { accuserSeat: 2, targetSeat: 0 }];
    expect(accusationOracle(two, living)).toEqual([]);
    expect(accusationOracle([...two, { accuserSeat: 3, targetSeat: 0 }], living)).toEqual([0]);
  });

  it('eight of fifteen (sixteen living players) needs eight accusers', () => {
    const living = Array.from({ length: 16 }, (_, seat) => seat);
    const seven = Array.from({ length: 7 }, (_, index) => ({ accuserSeat: index + 1, targetSeat: 0 }));
    expect(accusationOracle(seven, living)).toEqual([]);
    expect(accusationOracle([...seven, { accuserSeat: 8, targetSeat: 0 }], living)).toEqual([0]);
  });

  it('self marks, dead accusers, and repeats do not count', () => {
    expect(accusationOracle([{ accuserSeat: 0, targetSeat: 0 }, { accuserSeat: 1, targetSeat: 0 }], [0, 1, 2, 3])).toEqual([]);
    // Seat 2 is dead, so its mark does not count, and the target has one living accuser against two needed.
    expect(accusationOracle([{ accuserSeat: 1, targetSeat: 0 }, { accuserSeat: 2, targetSeat: 0 }], [0, 1, 3])).toEqual([]);
    expect(accusationOracle([{ accuserSeat: 1, targetSeat: 0 }, { accuserSeat: 1, targetSeat: 0 }], [0, 1, 2, 3])).toEqual([]);
  });
});

describe('ENG-RULE-03: the vote oracle', () => {
  it('the most hands eliminates one accused seat', () => {
    const ballots = [
      { voterSeat: 1, targetSeat: 0 },
      { voterSeat: 2, targetSeat: 0 },
      { voterSeat: 3, targetSeat: 1 },
    ];
    expect(voteOracle(ballots, [0, 1], [0, 1, 2, 3])).toEqual({ eliminated: 0, tie: false });
  });

  it('a tie for the most hands eliminates nobody and is reported as a tie', () => {
    const ballots = [
      { voterSeat: 1, targetSeat: 0 },
      { voterSeat: 2, targetSeat: 1 },
    ];
    expect(voteOracle(ballots, [0, 1], [0, 1, 2])).toEqual({ eliminated: null, tie: true });
  });

  it('no hands, or only abstentions, eliminates nobody and is not a tie', () => {
    expect(voteOracle([], [0, 1], [0, 1, 2])).toEqual({ eliminated: null, tie: false });
  });

  it('a single hand against abstentions is a plurality of one, and removing the hand removes the elimination', () => {
    expect(voteOracle([{ voterSeat: 2, targetSeat: 1 }], [0, 1], [0, 1, 2])).toEqual({ eliminated: 1, tie: false });
    expect(voteOracle([], [0, 1], [0, 1, 2])).toEqual({ eliminated: null, tie: false });
  });

  it('a self vote and a vote from a dead player do not count', () => {
    expect(voteOracle([{ voterSeat: 0, targetSeat: 0 }], [0, 1], [0, 1, 2])).toEqual({ eliminated: null, tie: false });
    const withDeadVoter = [
      { voterSeat: 3, targetSeat: 1 },
      { voterSeat: 2, targetSeat: 0 },
    ];
    expect(voteOracle(withDeadVoter, [0, 1], [0, 1, 2])).toEqual({ eliminated: 0, tie: false });
  });
});

describe('ENG-RULE-01: the speaking order oracle', () => {
  it('Day 1 starts at the lowest living seat, and each day moves the start one seat on', () => {
    const living = [2, 5, 7];
    expect(speakingOrderOracle(living, 1)).toEqual([2, 5, 7]);
    expect(speakingOrderOracle(living, 2)).toEqual([5, 7, 2]);
    expect(speakingOrderOracle(living, 3)).toEqual([7, 2, 5]);
    expect(speakingOrderOracle(living, 4)).toEqual([2, 5, 7]);
  });

  it('contrast: a different living set gives a different order for the same day', () => {
    expect(speakingOrderOracle([2, 5], 2)).toEqual([5, 2]);
    expect(speakingOrderOracle([2, 5, 7], 2)).toEqual([5, 7, 2]);
  });
});

describe('ENG-TEST-06: the step checks against the observation oracles', () => {
  /** A short quiet table, day first, run to the end of its first blackout. */
  function shortGame() {
    return createGame({
      mode: 'humans',
      humans: 3,
      ais: 5,
      seed: 17,
      brain: quietBrainFactory(),
      config: { ...QUIET_CONFIG, startWithDay: true },
    });
  }

  it('every step of a short real game matches the observation of its snapshot', async () => {
    const driver = shortGame();
    void driver.run();
    const steps: string[][] = [];
    await driver.advanceToPhase('day_discussion');
    for (let step = 0; step < 240; step += 1) {
      steps.push(stepDiscrepancies(driver.game.snapshot(), driver.host));
      if (driver.game.phase === 'blackout') break;
      await driver.clock.advance(1_000);
    }
    expect(steps.flat()).toEqual([]);
  });

  it('contrast: a public state whose phase is wrong is reported', async () => {
    const driver = shortGame();
    void driver.run();
    await driver.advanceToPhase('day_discussion');
    const snapshot = driver.game.snapshot();
    const real = driver.host.messagesTo('h0', 'state').at(-1);
    expect(real).toBeDefined();
    const wrong: PublicState = { ...(real?.pub as PublicState), phase: 'blackout' };
    expect(publicDiscrepancies(wrong, snapshot).some((line) => line.startsWith('phase:'))).toBe(true);
  });

  it('contrast: a seat whose elimination is wrong in the public state is reported', async () => {
    const driver = shortGame();
    void driver.run();
    await driver.advanceToPhase('day_discussion');
    const snapshot: TableSnapshot = driver.game.snapshot();
    const real = driver.host.messagesTo('h0', 'state').at(-1)?.pub as PublicState;
    const flipped: PublicState = {
      ...real,
      players: real.players.map((player, index) => (index === 0 ? { ...player, alive: !player.alive } : player)),
    };
    const found = publicDiscrepancies(flipped, snapshot);
    expect(found.some((line) => line.startsWith('players:'))).toBe(true);
    // The unmodified state has no difference, so the flagged line comes from the flipped seat alone.
    expect(publicDiscrepancies(real, snapshot)).toEqual([]);
  });
});
