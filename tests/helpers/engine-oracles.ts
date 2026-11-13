// Engine oracles for the 02-rules-engine suites (ENG-TEST-02, ENG-TEST-06, ENG-RULE-02, ENG-RULE-03, ENG-RULE-04).
// Test-only. The rules below are written from the brief tables (build/03-game-rules.md) and the requirements, not from
// src/server/logic.ts or src/server/game.ts. This file imports neither of them.
//
// The step checks wrap the 01-contracts observation oracles (tests/helpers/observations.ts), so a driver can compare
// every member's latest state message with the observation of the snapshot after every clock step.

import { isDeepStrictEqual } from 'node:util';
import type {
  PrivateState,
  PublicState,
  Role,
  ServerMessage,
  SnapshotSeat,
  Team,
  TableSnapshot,
} from '../../src/shared/protocol.js';
import type { GameDriver } from './game-driver.js';
import { privateObservation, publicObservation } from './observations.js';

// ---------------------------------------------------------------------------------------------------------------------
// Rule oracles (literal tables from the brief)
// ---------------------------------------------------------------------------------------------------------------------

/** One seat as the win rule sees it. Guardian and Examiner are Hunters for the count. */
export interface OracleSeat {
  readonly seat: number;
  readonly role: Role;
  readonly alive: boolean;
}

/**
 * The win check (ENG-RULE-04). No living Infiltrator means the Hunters win. Otherwise the Infiltrators win at parity or
 * better: a living Infiltrator count of at least the living Hunter count, where the Guardian and the Examiner count as
 * Hunters. Otherwise nobody has won yet.
 */
export function winOracle(seats: readonly OracleSeat[]): Team | null {
  const infiltrators = seats.filter((seat) => seat.role === 'infiltrator' && seat.alive).length;
  const hunters = seats.filter((seat) => seat.role !== 'infiltrator' && seat.alive).length;
  if (infiltrators === 0) {
    return 'hunter';
  }
  return infiltrators >= hunters ? 'infiltrator' : null;
}

/** One accusation mark: `accuserSeat` accuses `targetSeat` (ENG-RULE-02). */
export interface AccusationMark {
  readonly accuserSeat: number;
  readonly targetSeat: number;
}

/**
 * The accusation tally (ENG-RULE-02, build/03 section 7). A living target is on trial when the number of distinct living
 * accusers, not counting the target itself, reaches a majority of the other living players: floor(others / 2) + 1 with
 * others = living − 1. So 4 living players need 2 accusers (2 of 3), 5 need 3 (3 of 4), and 16 need 8 (8 of 15).
 * Marks from dead accusers, self marks, and repeats do not count. The result is in ascending seat order.
 */
export function accusationOracle(marks: readonly AccusationMark[], living: readonly number[]): number[] {
  const alive = new Set(living);
  const others = living.length - 1;
  const need = Math.floor(others / 2) + 1;
  const suspects: number[] = [];
  for (const target of living) {
    const accusers = new Set(
      marks
        .filter((mark) => mark.targetSeat === target && mark.accuserSeat !== target && alive.has(mark.accuserSeat))
        .map((mark) => mark.accuserSeat),
    );
    if (accusers.size >= need) {
      suspects.push(target);
    }
  }
  return suspects.sort((a, b) => a - b);
}

/** One hand of the final vote: `voterSeat` raised a hand for `targetSeat` (ENG-RULE-03). */
export interface BallotEntry {
  readonly voterSeat: number;
  readonly targetSeat: number;
}

/**
 * The vote tally (ENG-RULE-03, build/03 section 9). Only living voters count, one hand each, and only for an accused
 * seat. A hand for oneself does not count. The most hands wins. Abstentions count for nobody. No hands at all, or a tie
 * for the most, eliminates nobody. A single hand against abstentions is a plurality of one.
 */
export function voteOracle(
  ballots: readonly BallotEntry[],
  accused: readonly number[],
  living: readonly number[],
): { eliminated: number | null; tie: boolean } {
  const alive = new Set(living);
  const counts = new Map<number, number>(accused.map((seat) => [seat, 0]));
  const voted = new Set<number>();
  for (const ballot of ballots) {
    if (!alive.has(ballot.voterSeat) || !counts.has(ballot.targetSeat)) continue;
    if (ballot.voterSeat === ballot.targetSeat || voted.has(ballot.voterSeat)) continue;
    voted.add(ballot.voterSeat);
    counts.set(ballot.targetSeat, (counts.get(ballot.targetSeat) ?? 0) + 1);
  }
  const top = Math.max(0, ...counts.values());
  if (top === 0) {
    return { eliminated: null, tie: false };
  }
  const leaders = [...counts].filter(([, hands]) => hands === top).map(([seat]) => seat);
  if (leaders.length === 1) {
    return { eliminated: leaders[0] ?? null, tie: false };
  }
  return { eliminated: null, tie: true };
}

/**
 * The speaking order of a day (ENG-RULE-01, build/03 section 5). The living seats in ascending order, rotated by
 * `(day − 1) mod n`, so Day 1 starts at the lowest living seat and each later day starts one seat further on.
 */
export function speakingOrderOracle(living: readonly number[], day: number): number[] {
  const order = [...living].sort((a, b) => a - b);
  if (order.length === 0) {
    return [];
  }
  const shift = (((day - 1) % order.length) + order.length) % order.length;
  return [...order.slice(shift), ...order.slice(0, shift)];
}

// ---------------------------------------------------------------------------------------------------------------------
// Step checks: a state message against the 01-contracts observation of the snapshot
// ---------------------------------------------------------------------------------------------------------------------

/** Compares two values as JSON and records a difference by field name. */
function compareField(found: string[], name: string, got: unknown, expected: unknown): void {
  if (JSON.stringify(got) !== JSON.stringify(expected)) {
    found.push(`${name}: got ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
  }
}

/**
 * Differences between a public state and the public observation of `snapshot` (ENG-PRIV-01, ENG-TEST-06). The fields
 * compared are the ones every recipient sees: phase, day, report count, the phase deadline, the seats (codename, alive,
 * elimination cause), and the winner, which is visible only at game over. An empty list means no difference.
 */
export function publicDiscrepancies(pub: PublicState, snapshot: TableSnapshot): string[] {
  const expected = publicObservation(snapshot);
  const found: string[] = [];
  compareField(found, 'phase', pub.phase, expected.phase);
  compareField(found, 'dayNumber', pub.dayNumber, expected.dayNumber);
  compareField(found, 'statusReportsRemaining', pub.statusReportsRemaining, expected.statusReportsRemaining);
  compareField(found, 'phaseEndsAt', pub.phaseEndsAt, expected.phaseEndsAt);
  const seats = (players: readonly { seat: number; codename: string; alive: boolean; eliminatedBy: unknown }[]) =>
    players.map((player) => ({
      seat: player.seat,
      codename: player.codename,
      alive: player.alive,
      eliminatedBy: player.eliminatedBy,
    }));
  compareField(found, 'players', seats(pub.players), seats(expected.players));
  compareField(found, 'winner', pub.winner, expected.gameOver?.winner ?? null);
  return found;
}

/**
 * Differences between one member's private state and its private observation (ENG-PRIV-01 to 03). A member with no seat
 * must hold the empty private state. The fields compared are the ones that depend on the viewer: role, partners, the
 * Mastermind, blackout targets and signals, and examinations.
 */
export function privateDiscrepancies(priv: PrivateState, snapshot: TableSnapshot, memberId: string): string[] {
  const observed = privateObservation(snapshot, memberId);
  const own = observed.own;
  const found: string[] = [];
  if (own === null) {
    compareField(found, 'role', priv.role, null);
    compareField(found, 'blackoutSignals', priv.blackoutSignals, []);
    compareField(found, 'examinations', priv.examinations, []);
    return found;
  }
  compareField(found, 'role', priv.role, own.role);
  compareField(found, 'partnerCount', priv.partnerCount, own.partnerCount);
  compareField(found, 'isMastermind', priv.isMastermind, own.isMastermind);
  compareField(found, 'blackoutPartners', priv.blackoutPartners, own.blackoutPartners);
  compareField(found, 'blackoutMastermindSeat', priv.blackoutMastermindSeat, own.blackoutMastermindSeat);
  compareField(found, 'blackoutTarget', priv.blackoutTarget, own.blackoutTarget);
  compareField(found, 'blackoutSignals', priv.blackoutSignals, own.blackoutSignals);
  compareField(found, 'examinations', priv.examinations, own.examinations);
  compareField(found, 'yourAccusations', priv.yourAccusations, own.yourAccusations);
  return found;
}

/** The host surface a step check reads: the members and what each one received. */
export interface ObservedHost {
  members(): readonly string[];
  inbox(memberId: string): readonly ServerMessage[];
}

/**
 * One step check of a whole table (ENG-TEST-06). For every member, the latest state it received is compared with the
 * observation of `snapshot`: the public part for every member, and the private part for a seated member. A member that
 * has received no state yet is skipped. The result lists every difference, labelled with the member, and is empty when
 * every member's state matches the oracle.
 */
export function stepDiscrepancies(snapshot: TableSnapshot, host: ObservedHost): string[] {
  const found: string[] = [];
  for (const memberId of host.members()) {
    const states = host.inbox(memberId).filter((message): message is Extract<ServerMessage, { t: 'state' }> => message.t === 'state');
    const last = states[states.length - 1];
    if (last === undefined) {
      continue;
    }
    for (const difference of publicDiscrepancies(last.pub, snapshot)) {
      found.push(`${memberId} public ${difference}`);
    }
    for (const difference of privateDiscrepancies(last.priv, snapshot, memberId)) {
      found.push(`${memberId} private ${difference}`);
    }
  }
  return found;
}

// ---------------------------------------------------------------------------------------------------------------------
// Expectations shared by more than one suite (task 12.10).
// ---------------------------------------------------------------------------------------------------------------------

/** The opening wording of every approved status-report narration. */
export const APPROVED_PREFIX = 'The status report is approved.';

/** The living counts of a snapshot: Infiltrators are the living `infiltrator` seats, Hunters the rest. */
export function livingCounts(seats: readonly SnapshotSeat[]): { hunters: number; infiltrators: number } {
  const living = seats.filter((seat) => seat.alive);
  const infiltrators = living.filter((seat) => seat.role === 'infiltrator').length;
  return { hunters: living.length - infiltrators, infiltrators };
}

/** The seats of a driver's Game in the form the win oracle reads. */
export function oracleSeatsOf(driver: GameDriver): OracleSeat[] {
  return driver.game.snapshot().seats.map((seat) => ({ seat: seat.seat, role: seat.role, alive: seat.alive }));
}

/** One message as the host received it, with the fake-clock time of the send. */
export interface TimedSend {
  readonly at: number;
  readonly memberId: string;
  readonly message: ServerMessage;
}

/**
 * The differences between two timestamped traces: one line per position where the send time, the recipient, or the
 * message disagrees. An empty list means the traces match. A position past the end of one trace is a difference.
 */
export function traceDifferences(base: readonly TimedSend[], other: readonly TimedSend[]): string[] {
  const differences: string[] = [];
  const count = Math.max(base.length, other.length);
  for (let index = 0; index < count; index += 1) {
    const left = base[index];
    const right = other[index];
    const same =
      left !== undefined &&
      right !== undefined &&
      left.at === right.at &&
      left.memberId === right.memberId &&
      isDeepStrictEqual(left.message, right.message);
    if (!same) {
      const summary = (entry: TimedSend | undefined): string =>
        entry === undefined ? 'nothing' : `${entry.message.t} to ${entry.memberId} at ${entry.at} ms`;
      differences.push(`entry ${index}: ${summary(left)} vs ${summary(right)}`);
    }
  }
  return differences;
}
