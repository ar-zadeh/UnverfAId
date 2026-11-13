import { describe, expect, it } from 'vitest';
import {
  checkWinner,
  resolveInfiltratorTarget,
  tallyAccusations,
  tallyVotes,
} from '../../src/server/logic.js';
import { mulberry32 } from '../../src/shared/random.js';
import type { Role } from '../../src/shared/protocol.js';

// Expected values are literals derived from 02-rules-engine requirements ENG-RULE-02, ENG-RULE-03,
// ENG-RULE-04, ENG-RULE-05 and ENG-MOD-01, and from build/03-game-rules.md sections 11, 13, 14 and 2.
// They are typed by hand, never computed by the module under test. Random values come only from
// mulberry32 or from constant rng stubs.

/** An rng that fails the test if the module draws from it when it should not. */
const forbiddenRng = (): number => {
  throw new Error('rng must not be drawn here');
};

/** A list of `count` living seats, numbered from 1. */
function seatsFrom(first: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => first + i);
}

describe('ENG-RULE-02 accusation tally', () => {
  it('puts a 3-living player on trial with 2 accusers (2 of the 2 others)', () => {
    const living = Object.freeze([1, 2, 3]);
    const marks = Object.freeze([
      Object.freeze({ accuserSeat: 2, targetSeat: 1 }),
      Object.freeze({ accuserSeat: 3, targetSeat: 1 }),
    ]);
    const result = tallyAccusations(marks, living);
    expect(result).toEqual({
      tallies: [
        { seat: 1, accusers: [2, 3], eligible: 2, onTrial: true },
        { seat: 2, accusers: [], eligible: 2, onTrial: false },
        { seat: 3, accusers: [], eligible: 2, onTrial: false },
      ],
      suspects: [1],
    });
  });

  it('keeps a 3-living player off trial with one accuser (one hand short)', () => {
    const result = tallyAccusations([{ accuserSeat: 2, targetSeat: 1 }], [1, 2, 3]);
    expect(result.tallies[0]).toEqual({ seat: 1, accusers: [2], eligible: 2, onTrial: false });
    expect(result.suspects).toEqual([]);
  });

  it('puts a 4-living player on trial with 2 accusers (2 × 2 = 4 > eligible 3)', () => {
    const marks = [
      { accuserSeat: 2, targetSeat: 1 },
      { accuserSeat: 4, targetSeat: 1 },
    ];
    const result = tallyAccusations(marks, [1, 2, 3, 4]);
    expect(result.tallies[0]).toEqual({ seat: 1, accusers: [2, 4], eligible: 3, onTrial: true });
    expect(result.suspects).toEqual([1]);
  });

  it('keeps a 4-living player off trial with one accuser (1 × 2 = 2 is not > 3)', () => {
    const result = tallyAccusations([{ accuserSeat: 2, targetSeat: 1 }], [1, 2, 3, 4]);
    expect(result.tallies[0]).toEqual({ seat: 1, accusers: [2], eligible: 3, onTrial: false });
    expect(result.suspects).toEqual([]);
  });

  it('puts a 15-living player on trial with 8 accusers (8 × 2 = 16 > eligible 14)', () => {
    const living = seatsFrom(1, 15);
    const marks = seatsFrom(2, 8).map((accuserSeat) => ({ accuserSeat, targetSeat: 1 }));
    const result = tallyAccusations(marks, living);
    expect(result.tallies[0]).toEqual({
      seat: 1,
      accusers: seatsFrom(2, 8),
      eligible: 14,
      onTrial: true,
    });
    expect(result.suspects).toEqual([1]);
  });

  it('keeps a 15-living player off trial with 7 accusers (7 × 2 = 14 is not > 14)', () => {
    const living = seatsFrom(1, 15);
    const marks = seatsFrom(2, 7).map((accuserSeat) => ({ accuserSeat, targetSeat: 1 }));
    const result = tallyAccusations(marks, living);
    expect(result.tallies[0]).toEqual({
      seat: 1,
      accusers: seatsFrom(2, 7),
      eligible: 14,
      onTrial: false,
    });
    expect(result.suspects).toEqual([]);
  });

  it('ENG-RULE-02: 3 of 4 eligible accusers put a 5-living player on trial; 2 of 4 do not', () => {
    // 5 living players, so eligible = 4 (the other living players). 3 × 2 = 6 > 4.
    const living = [1, 2, 3, 4, 5];
    const threeAccusers = [
      { accuserSeat: 2, targetSeat: 1 },
      { accuserSeat: 3, targetSeat: 1 },
      { accuserSeat: 4, targetSeat: 1 },
    ];
    const onTrial = tallyAccusations(threeAccusers, living);
    expect(onTrial.tallies[0]).toEqual({ seat: 1, accusers: [2, 3, 4], eligible: 4, onTrial: true });
    expect(onTrial.suspects).toEqual([1]);
    // Contrast: 2 of 4 is one hand short. 2 × 2 = 4 is not > 4.
    const oneHandShort = tallyAccusations(threeAccusers.slice(0, 2), living);
    expect(oneHandShort.tallies[0]).toEqual({
      seat: 1,
      accusers: [2, 3],
      eligible: 4,
      onTrial: false,
    });
    expect(oneHandShort.suspects).toEqual([]);
  });

  it('ENG-RULE-02: 8 of 15 eligible accusers put a 16-living player on trial; 7 of 15 do not', () => {
    // 16 living players, so eligible = 15. 8 × 2 = 16 > 15.
    const living = seatsFrom(1, 16);
    const eightAccusers = seatsFrom(2, 8).map((accuserSeat) => ({ accuserSeat, targetSeat: 1 }));
    const onTrial = tallyAccusations(eightAccusers, living);
    expect(onTrial.tallies[0]).toEqual({
      seat: 1,
      accusers: seatsFrom(2, 8),
      eligible: 15,
      onTrial: true,
    });
    expect(onTrial.suspects).toEqual([1]);
    // Contrast: 7 of 15 is one hand short. 7 × 2 = 14 is not > 15.
    const oneHandShort = tallyAccusations(
      seatsFrom(2, 7).map((accuserSeat) => ({ accuserSeat, targetSeat: 1 })),
      living,
    );
    expect(oneHandShort.tallies[0]).toEqual({
      seat: 1,
      accusers: seatsFrom(2, 7),
      eligible: 15,
      onTrial: false,
    });
    expect(oneHandShort.suspects).toEqual([]);
  });

  it('ENG-RULE-02: non-contiguous living seats with dead marks use ascending order and eligible = living - 1', () => {
    // Living seats 0, 2, 5, 7, 9. Dead seats 1, 3, 4, 6, 8. Eligible for each living seat = 4.
    const living = [0, 2, 5, 7, 9];
    const livingAccusersOnFive = [
      { accuserSeat: 0, targetSeat: 5 },
      { accuserSeat: 7, targetSeat: 5 },
      { accuserSeat: 9, targetSeat: 5 },
    ];
    // Dead accusers mark seat 5 too. Their marks must not count.
    const deadAccusersOnFive = [1, 3, 4, 6, 8].map((accuserSeat) => ({
      accuserSeat,
      targetSeat: 5,
    }));
    // Marks on dead targets and from living players to living players that do not reach trial.
    const otherMarks = [
      { accuserSeat: 0, targetSeat: 3 },
      { accuserSeat: 2, targetSeat: 4 },
      { accuserSeat: 2, targetSeat: 0 },
    ];
    const result = tallyAccusations(
      [...deadAccusersOnFive, ...livingAccusersOnFive, ...otherMarks],
      living,
    );
    expect(result.tallies).toEqual([
      { seat: 0, accusers: [2], eligible: 4, onTrial: false },
      { seat: 2, accusers: [], eligible: 4, onTrial: false },
      { seat: 5, accusers: [0, 7, 9], eligible: 4, onTrial: true },
      { seat: 7, accusers: [], eligible: 4, onTrial: false },
      { seat: 9, accusers: [], eligible: 4, onTrial: false },
    ]);
    expect(result.suspects).toEqual([5]);
    // Contrast: with only the two living accusers 0 and 9, seat 5 is one hand short (2 × 2 = 4 is not > 4).
    // Counting the five dead marks would give 7 accusers and wrongly put seat 5 on trial.
    const contrast = tallyAccusations(
      [...deadAccusersOnFive, { accuserSeat: 0, targetSeat: 5 }, { accuserSeat: 9, targetSeat: 5 }],
      living,
    );
    expect(contrast.tallies.find((tally) => tally.seat === 5)).toEqual({
      seat: 5,
      accusers: [0, 9],
      eligible: 4,
      onTrial: false,
    });
    expect(contrast.suspects).toEqual([]);
  });

  it('does not count a mark by a dead player', () => {
    // Seats 4 and 5 are dead. Their marks on seat 1 are ignored, so seat 1 has no living accusers.
    const marks = [
      { accuserSeat: 4, targetSeat: 1 },
      { accuserSeat: 5, targetSeat: 1 },
    ];
    const result = tallyAccusations(marks, [1, 2, 3]);
    expect(result.tallies[0]).toEqual({ seat: 1, accusers: [], eligible: 2, onTrial: false });
    expect(result.suspects).toEqual([]);
  });

  it('counts only the living accuser when one of two accusers is dead', () => {
    // Seat 4 is dead. Only seat 2 counts, one hand short of the 2 needed among 3 living players.
    const marks = [
      { accuserSeat: 2, targetSeat: 1 },
      { accuserSeat: 4, targetSeat: 1 },
    ];
    const result = tallyAccusations(marks, [1, 2, 3]);
    expect(result.tallies[0]).toEqual({ seat: 1, accusers: [2], eligible: 2, onTrial: false });
    // Contrast: a second living accuser, seat 3, reaches the threshold.
    const withSecondLiving = [...marks, { accuserSeat: 3, targetSeat: 1 }];
    expect(tallyAccusations(withSecondLiving, [1, 2, 3]).suspects).toEqual([1]);
  });

  it('does not count a self-mark', () => {
    // Seat 1 marks itself and seat 2 marks seat 1. Only one other player accuses, so no trial.
    const marks = [
      { accuserSeat: 1, targetSeat: 1 },
      { accuserSeat: 2, targetSeat: 1 },
    ];
    const result = tallyAccusations(marks, [1, 2, 3]);
    expect(result.tallies[0]).toEqual({ seat: 1, accusers: [2], eligible: 2, onTrial: false });
    // Contrast: the self-mark does not add to the count. Seat 3 as the second accuser reaches 2.
    expect(
      tallyAccusations([...marks, { accuserSeat: 3, targetSeat: 1 }], [1, 2, 3]).suspects,
    ).toEqual([1]);
  });

  it('counts a repeated mark from the same accuser once', () => {
    const marks = [
      { accuserSeat: 2, targetSeat: 1 },
      { accuserSeat: 2, targetSeat: 1 },
      { accuserSeat: 2, targetSeat: 1 },
    ];
    const result = tallyAccusations(marks, [1, 2, 3]);
    expect(result.tallies[0]).toEqual({ seat: 1, accusers: [2], eligible: 2, onTrial: false });
    // Contrast: a second distinct living accuser reaches the threshold.
    const second = tallyAccusations([...marks, { accuserSeat: 3, targetSeat: 1 }], [1, 2, 3]);
    expect(second.tallies[0]).toEqual({ seat: 1, accusers: [2, 3], eligible: 2, onTrial: true });
  });

  it('ignores marks on dead players and never lists them as tallies', () => {
    // Seat 5 is dead. Marks on it are ignored and it has no tally.
    const marks = [
      { accuserSeat: 1, targetSeat: 5 },
      { accuserSeat: 2, targetSeat: 5 },
      { accuserSeat: 3, targetSeat: 5 },
      { accuserSeat: 2, targetSeat: 1 },
    ];
    const result = tallyAccusations(marks, [1, 2, 3, 4]);
    expect(result.tallies.map((tally) => tally.seat)).toEqual([1, 2, 3, 4]);
    expect(result.tallies.find((tally) => tally.seat === 5)).toBeUndefined();
    expect(result.suspects).toEqual([]);
  });

  it('keeps accusers ascending and distinct whatever the mark order', () => {
    const marks = [
      { accuserSeat: 3, targetSeat: 1 },
      { accuserSeat: 2, targetSeat: 1 },
    ];
    const result = tallyAccusations(marks, [1, 2, 3]);
    expect(result.tallies[0]?.accusers).toEqual([2, 3]);
    expect(result.suspects).toEqual([1]);
  });

  it('lists suspects in ascending seat order', () => {
    const marks = [
      { accuserSeat: 2, targetSeat: 3 },
      { accuserSeat: 3, targetSeat: 1 },
      { accuserSeat: 1, targetSeat: 3 },
      { accuserSeat: 2, targetSeat: 1 },
    ];
    const result = tallyAccusations(marks, [1, 2, 3]);
    expect(result.suspects).toEqual([1, 3]);
  });

  it('gives an empty result with no marks', () => {
    expect(tallyAccusations([], [1, 2, 3])).toEqual({
      tallies: [
        { seat: 1, accusers: [], eligible: 2, onTrial: false },
        { seat: 2, accusers: [], eligible: 2, onTrial: false },
        { seat: 3, accusers: [], eligible: 2, onTrial: false },
      ],
      suspects: [],
    });
  });

  it('does not modify frozen marks or living seats', () => {
    const marks = Object.freeze([
      Object.freeze({ accuserSeat: 3, targetSeat: 1 }),
      Object.freeze({ accuserSeat: 2, targetSeat: 1 }),
    ]);
    const living = Object.freeze([3, 1, 2]);
    expect(tallyAccusations(marks, living).suspects).toEqual([1]);
    expect(marks).toEqual([
      { accuserSeat: 3, targetSeat: 1 },
      { accuserSeat: 2, targetSeat: 1 },
    ]);
    expect(living).toEqual([3, 1, 2]);
  });
});

describe('ENG-RULE-03 vote tally', () => {
  it('eliminates the accused with the most hands (plurality)', () => {
    const hands = [
      { seat: 1, voters: [4, 5] },
      { seat: 2, voters: [6] },
    ];
    expect(tallyVotes([1, 2, 3], hands)).toEqual({ eliminatedSeat: 1, tie: false });
  });

  it('eliminates nobody on a tie for the top spot', () => {
    const hands = [
      { seat: 1, voters: [4, 5] },
      { seat: 2, voters: [6, 7] },
    ];
    expect(tallyVotes([1, 2, 3], hands)).toEqual({ eliminatedSeat: null, tie: true });
  });

  it('eliminates nobody when no hands were raised', () => {
    expect(tallyVotes([1, 2], [])).toEqual({ eliminatedSeat: null, tie: false });
  });

  it('treats accused with empty hand lists as no votes', () => {
    expect(tallyVotes([1, 2], [{ seat: 1, voters: [] }, { seat: 2, voters: [] }])).toEqual({
      eliminatedSeat: null,
      tie: false,
    });
  });

  it('eliminates a single accused on one hand against abstentions', () => {
    expect(tallyVotes([1, 2], [{ seat: 2, voters: [5] }])).toEqual({
      eliminatedSeat: 2,
      tie: false,
    });
  });

  it('eliminates nobody when a single accused has zero hands', () => {
    // Contrast: the same accused with no voters is not eliminated, and there is no tie.
    expect(tallyVotes([2], [{ seat: 2, voters: [] }])).toEqual({
      eliminatedSeat: null,
      tie: false,
    });
  });

  it('ignores hands for seats that are not candidates', () => {
    const hands = [
      { seat: 9, voters: [3, 4, 5] },
      { seat: 2, voters: [6] },
    ];
    expect(tallyVotes([1, 2], hands)).toEqual({ eliminatedSeat: 2, tie: false });
    // Contrast: with only the non-candidate hands, nobody is eliminated.
    expect(tallyVotes([1, 2], [{ seat: 9, voters: [3, 4, 5] }])).toEqual({
      eliminatedSeat: null,
      tie: false,
    });
  });

  it('counts distinct voters, so repeated entries for one voter count once', () => {
    // Seat 1 has four entries but only one distinct voter. Seat 2 has two distinct voters.
    const hands = [
      { seat: 1, voters: [4, 4, 4] },
      { seat: 1, voters: [4] },
      { seat: 2, voters: [5, 6] },
    ];
    expect(tallyVotes([1, 2], hands)).toEqual({ eliminatedSeat: 2, tie: false });
  });

  it('compares only the maximum count when several accused have votes', () => {
    const hands = [
      { seat: 1, voters: [4] },
      { seat: 2, voters: [5, 6] },
      { seat: 3, voters: [7, 8] },
    ];
    expect(tallyVotes([1, 2, 3], hands)).toEqual({ eliminatedSeat: null, tie: true });
  });

  it('does not modify frozen candidates or hands', () => {
    const candidates = Object.freeze([1, 2]);
    const hands = Object.freeze([{ seat: 2, voters: [5] }]);
    expect(tallyVotes(candidates, hands)).toEqual({ eliminatedSeat: 2, tie: false });
    expect(hands).toEqual([{ seat: 2, voters: [5] }]);
  });
});

describe('ENG-RULE-04 win check', () => {
  it('returns hunter when no Infiltrator is alive', () => {
    const seats: { role: Role; alive: boolean }[] = [
      { role: 'infiltrator', alive: false },
      { role: 'hunter', alive: true },
      { role: 'guardian', alive: true },
    ];
    expect(checkWinner(seats)).toBe('hunter');
  });

  it('returns null while a living Infiltrator is still outnumbered', () => {
    // Contrast: one Infiltrator alive against two Hunters is not parity.
    const seats: { role: Role; alive: boolean }[] = [
      { role: 'infiltrator', alive: true },
      { role: 'hunter', alive: true },
      { role: 'hunter', alive: true },
    ];
    expect(checkWinner(seats)).toBe(null);
  });

  it('returns infiltrator at parity, with equal living Infiltrators and Hunters', () => {
    const seats: { role: Role; alive: boolean }[] = [
      { role: 'infiltrator', alive: true },
      { role: 'infiltrator', alive: true },
      { role: 'hunter', alive: true },
      { role: 'hunter', alive: true },
    ];
    expect(checkWinner(seats)).toBe('infiltrator');
  });

  it('returns null with two Infiltrators against three Hunters', () => {
    // Contrast: one more Hunter than Infiltrators means the game goes on.
    const seats: { role: Role; alive: boolean }[] = [
      { role: 'infiltrator', alive: true },
      { role: 'infiltrator', alive: true },
      { role: 'hunter', alive: true },
      { role: 'hunter', alive: true },
      { role: 'hunter', alive: true },
    ];
    expect(checkWinner(seats)).toBe(null);
  });

  it('counts the Guardian and the Examiner as Hunters at parity', () => {
    const seats: { role: Role; alive: boolean }[] = [
      { role: 'infiltrator', alive: true },
      { role: 'infiltrator', alive: true },
      { role: 'guardian', alive: true },
      { role: 'examiner', alive: true },
    ];
    expect(checkWinner(seats)).toBe('infiltrator');
  });

  it('counts a living Examiner as a Hunter, so one Infiltrator against a Guardian and Examiner is not parity', () => {
    // One Infiltrator, one Guardian and one Examiner alive: 1 against 2, the game goes on.
    const seats: { role: Role; alive: boolean }[] = [
      { role: 'infiltrator', alive: true },
      { role: 'guardian', alive: true },
      { role: 'examiner', alive: true },
    ];
    expect(checkWinner(seats)).toBe(null);
    // Contrast: the same table with the Examiner dead is 1 against 1, which is parity.
    const examinerDead: { role: Role; alive: boolean }[] = [
      { role: 'infiltrator', alive: true },
      { role: 'guardian', alive: true },
      { role: 'examiner', alive: false },
    ];
    expect(checkWinner(examinerDead)).toBe('infiltrator');
  });

  it('does not count dead Hunters', () => {
    const seats: { role: Role; alive: boolean }[] = [
      { role: 'infiltrator', alive: true },
      { role: 'hunter', alive: true },
      { role: 'hunter', alive: false },
    ];
    expect(checkWinner(seats)).toBe('infiltrator');
  });

  it('does not count dead Infiltrators toward the Infiltrator side', () => {
    const seats: { role: Role; alive: boolean }[] = [
      { role: 'infiltrator', alive: true },
      { role: 'infiltrator', alive: false },
      { role: 'hunter', alive: true },
      { role: 'hunter', alive: true },
    ];
    expect(checkWinner(seats)).toBe(null);
  });

  it('checks zero Infiltrators first, so an empty table is a hunter win', () => {
    expect(checkWinner([])).toBe('hunter');
    expect(checkWinner([{ role: 'hunter', alive: false }])).toBe('hunter');
  });

  it('does not modify a frozen seat list', () => {
    const seats = Object.freeze([
      Object.freeze({ role: 'infiltrator' as Role, alive: true }),
      Object.freeze({ role: 'hunter' as Role, alive: true }),
      Object.freeze({ role: 'hunter' as Role, alive: true }),
    ]);
    expect(checkWinner(seats)).toBe(null);
    expect(seats[0]).toEqual({ role: 'infiltrator', alive: true });
  });
});

describe('ENG-RULE-05 Infiltrator target', () => {
  it('returns null with no picks and does not draw from rng', () => {
    expect(resolveInfiltratorTarget([], [1, 2, 3], forbiddenRng)).toBe(null);
  });

  it('returns null when every pick names an illegal target', () => {
    const picks = [
      { seat: 1, targetSeat: 9 },
      { seat: 2, targetSeat: 8 },
    ];
    expect(resolveInfiltratorTarget(picks, [1, 2, 3], forbiddenRng)).toBe(null);
  });

  it('returns the most-suggested legal target without drawing from rng', () => {
    const picks = [
      { seat: 1, targetSeat: 5 },
      { seat: 2, targetSeat: 5 },
      { seat: 3, targetSeat: 7 },
    ];
    expect(resolveInfiltratorTarget(picks, [5, 7, 9], forbiddenRng)).toBe(5);
  });

  it('ignores a suggestion that names a target not in legalTargets', () => {
    // Seat 1 and seat 2 both name 9, which is not legal. Seat 3 names 5, the only legal pick.
    const picks = [
      { seat: 1, targetSeat: 9 },
      { seat: 2, targetSeat: 9 },
      { seat: 3, targetSeat: 5 },
    ];
    expect(resolveInfiltratorTarget(picks, [5, 7], forbiddenRng)).toBe(5);
    // Contrast: when 5 is not legal, the illegal picks leave nothing.
    expect(resolveInfiltratorTarget(picks, [7], forbiddenRng)).toBe(null);
  });

  it('breaks a two-way tie with the rng index in ascending target order', () => {
    // Seat 1 suggests 7 and seat 2 suggests 5. Tied targets sorted ascending are [5, 7].
    const picks = [
      { seat: 1, targetSeat: 7 },
      { seat: 2, targetSeat: 5 },
    ];
    // Index floor(0 × 2) = 0 picks 5.
    expect(resolveInfiltratorTarget(picks, [5, 7, 9], () => 0)).toBe(5);
    // Index floor(0.99 × 2) = 1 picks 7.
    expect(resolveInfiltratorTarget(picks, [5, 7, 9], () => 0.99)).toBe(7);
    // Contrast: a single pick of 7 is not tied and never draws from rng.
    expect(resolveInfiltratorTarget([{ seat: 1, targetSeat: 7 }], [5, 7, 9], forbiddenRng)).toBe(7);
  });

  it('breaks a three-way tie with the rng index in ascending target order', () => {
    const picks = [
      { seat: 1, targetSeat: 9 },
      { seat: 2, targetSeat: 5 },
      { seat: 3, targetSeat: 3 },
    ];
    // Tied targets sorted ascending: [3, 5, 9].
    expect(resolveInfiltratorTarget(picks, [3, 5, 9], () => 0)).toBe(3);
    // Index floor(0.5 × 3) = 1 picks 5.
    expect(resolveInfiltratorTarget(picks, [3, 5, 9], () => 0.5)).toBe(5);
    expect(resolveInfiltratorTarget(picks, [3, 5, 9], () => 0.99)).toBe(9);
  });

  it('breaks a tie reproducibly with a seeded mulberry32 rng', () => {
    const picks = [
      { seat: 1, targetSeat: 7 },
      { seat: 2, targetSeat: 5 },
    ];
    const first = resolveInfiltratorTarget(picks, [5, 7], mulberry32(20240607));
    const second = resolveInfiltratorTarget(picks, [5, 7], mulberry32(20240607));
    expect([5, 7]).toContain(first);
    expect(second).toBe(first);
  });

  it('uses the latest pick of a seat that appears twice', () => {
    // Seat 1 suggests 7, then changes to 5. Seat 2 suggests 7. Latest picks: 5 once, 7 once, a tie.
    // Counting every entry would give 7 two votes, so the tie with rng is the proof.
    const picks = [
      { seat: 1, targetSeat: 7 },
      { seat: 1, targetSeat: 5 },
      { seat: 2, targetSeat: 7 },
    ];
    expect(resolveInfiltratorTarget(picks, [5, 7], () => 0)).toBe(5);
    // Contrast: without the second pick of seat 1, seat 1 would suggest 7 and 7 wins outright.
    expect(
      resolveInfiltratorTarget(
        [
          { seat: 1, targetSeat: 7 },
          { seat: 2, targetSeat: 7 },
        ],
        [5, 7],
        forbiddenRng,
      ),
    ).toBe(7);
  });

  it('lets a null latest pick clear the seat pick', () => {
    // Seat 1 suggests 5 and then clears. Only seat 2's pick of 7 remains.
    const picks = [
      { seat: 1, targetSeat: 5 },
      { seat: 1, targetSeat: null },
      { seat: 2, targetSeat: 7 },
    ];
    expect(resolveInfiltratorTarget(picks, [5, 7], forbiddenRng)).toBe(7);
    // Contrast: without the clear, seat 1's pick of 5 would tie with 7 and draw from rng.
    expect(
      resolveInfiltratorTarget(
        [
          { seat: 1, targetSeat: 5 },
          { seat: 2, targetSeat: 7 },
        ],
        [5, 7],
        () => 0,
      ),
    ).toBe(5);
  });

  it('returns null when every seat has cleared its pick', () => {
    const picks = [
      { seat: 1, targetSeat: 5 },
      { seat: 1, targetSeat: null },
    ];
    expect(resolveInfiltratorTarget(picks, [5, 7], forbiddenRng)).toBe(null);
  });

  it('does not modify frozen picks or legal targets', () => {
    const picks = Object.freeze([
      Object.freeze({ seat: 2, targetSeat: 5 as number | null }),
      Object.freeze({ seat: 1, targetSeat: 7 as number | null }),
    ]);
    const legal = Object.freeze([7, 5]);
    expect(resolveInfiltratorTarget(picks, legal, () => 0)).toBe(5);
    expect(picks).toEqual([
      { seat: 2, targetSeat: 5 },
      { seat: 1, targetSeat: 7 },
    ]);
    expect(legal).toEqual([7, 5]);
  });
});
