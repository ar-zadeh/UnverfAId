/**
 * Non-disclosure properties 8 and 9 (CON-PUB-07, CON-PUB-10, CON-PRIV-08, CON-PRIV-10, CON-TEST-04,
 * CON-TEST-07).
 *
 * Each property draws a snapshot and one observation-preserving pair generator, applies it, and
 * checks the projection. The observation check runs first. When a generator returns a pair whose
 * authorized observation differs, the property throws ObservationMismatchError. When the pair is
 * observation-equal but the projection output differs, the property throws ProjectionDisclosureError.
 * The failing controls use test-local leaking wrappers and assert that the second error is the one
 * raised, so a bad generator cannot pass as a leak.
 */
import fc from 'fast-check';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import { projectPrivateState, projectPublicState } from '../../src/server/projection.js';
import {
  PHASES,
  MAX_PLAYERS,
  MIN_PLAYERS,
  type Phase,
  type PrivateState,
  type PublicState,
  type Role,
  type InfiltratorSide,
  type TableSnapshot,
} from '../../src/shared/protocol.js';
import {
  PRIVATE_PAIR_GENERATORS,
  PUBLIC_PAIR_GENERATORS,
  privateObservation,
  publicObservation,
} from '../helpers/observations.js';
import {
  arbTableSnapshot,
  buildTable,
  tableSplits,
  withBlackoutPicks,
  withExaminations,
} from '../helpers/snapshots.js';

const PROPERTY_SEED = 6061;
const NUM_RUNS = 300;
/** Minimum pairs that must pass the observation check in a 300-run pass, about one in four runs. */
const MIN_APPLIED = 75;
const SEED_MAX = 2_147_483_647;
const CLOCK_MAX = 2_000_000_000;
/** A UUID-shaped id that no fixture seat holds. Fixture ids are random UUIDs, so a clash is negligible. */
const SEATLESS_HUMAN_ID = '00000000-0000-4000-8000-0000000000ee';

export type PublicProjector = (snapshot: TableSnapshot, serverNow: number) => PublicState;
export type PrivateProjector = (snapshot: TableSnapshot, humanId: string) => PrivateState;

/** Thrown when a generator returns a pair whose authorized observation differs. A test bug, not a leak. */
export class ObservationMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ObservationMismatchError';
  }
}

/** Thrown when an observation-equal pair projects to different output. A disclosure. */
export class ProjectionDisclosureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectionDisclosureError';
  }
}

/** The fields of a fast-check run result that the tests read. Every RunDetails variant has them. */
export interface CheckResult {
  failed: boolean;
  numRuns: number;
  counterexample: unknown;
  errorInstance: unknown;
}

/** Counts the pairs each generator produced and that passed the observation check. */
export interface PairTally {
  applied: Map<string, number>;
}

function newTally(): PairTally {
  return { applied: new Map<string, number>() };
}

function recordApplied(tally: PairTally, key: string): void {
  tally.applied.set(key, (tally.applied.get(key) ?? 0) + 1);
}

const PUBLIC_NAMES = Object.keys(PUBLIC_PAIR_GENERATORS);
const PRIVATE_NAMES = Object.keys(PRIVATE_PAIR_GENERATORS);

/**
 * Snapshots for the properties: half from the shared arbTableSnapshot (any phase), and half from
 * tables in the phases where the pair generators act (day_discussion with challenges on, blackout,
 * day_accuse, day_vote). The shared arbitrary reaches a live call-stage challenge, power targets or
 * ballots in too few runs to exercise every generator, and helpers stay unchanged.
 */
const FOCUS_PHASES = ['day_discussion', 'blackout', 'day_accuse', 'day_vote'] as const satisfies readonly Phase[];
const arbFocusedSnapshot: fc.Arbitrary<TableSnapshot> = fc
  .record({
    mode: fc.constantFrom<InfiltratorSide>('ai', 'humans'),
    total: fc.integer({ min: MIN_PLAYERS, max: MAX_PLAYERS }),
    split: fc.nat(),
    phase: fc.constantFrom(...FOCUS_PHASES),
    seed: fc.integer({ min: 0, max: SEED_MAX }),
  })
  .filter((r) => tableSplits(r.mode, r.total).length > 0)
  .map((r) => {
    const splits = tableSplits(r.mode, r.total);
    const { humans, ais } = splits[r.split % splits.length] as { humans: number; ais: number };
    return buildTable({
      mode: r.mode,
      humans,
      ais,
      phase: r.phase,
      seed: r.seed,
      startWithDay: true,
      challenges: true,
      icebreaker: true,
    });
  });
const arbPairSnapshot: fc.Arbitrary<TableSnapshot> = fc.oneof(arbTableSnapshot, arbFocusedSnapshot);

function roleOf(snapshot: TableSnapshot, seat: number): Role | null {
  return snapshot.seats.find((s) => s.seat === seat)?.role ?? null;
}

/**
 * Starts at the seeded index and returns the first generator whose pair differs from the snapshot.
 * A generator that does not apply to the snapshot's phase or recipient is skipped, so a run that
 * has any applicable generator always produces a pair.
 */
function firstVariation<T>(
  table: Readonly<Record<string, T>>,
  names: readonly string[],
  start: number,
  apply: (generate: T) => TableSnapshot | null,
  snapshot: TableSnapshot,
): [string, TableSnapshot] | null {
  for (let offset = 0; offset < names.length; offset += 1) {
    const name = names[(start + offset) % names.length];
    const generate = name === undefined ? undefined : table[name];
    if (name === undefined || generate === undefined) {
      continue;
    }
    const variation = apply(generate);
    if (variation !== null && !isDeepStrictEqual(variation, snapshot)) {
      return [name, variation];
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Property 8: public non-disclosure over observation-equal pairs
// ---------------------------------------------------------------------------

// Feature: 01-contracts, Property 8: Public non-disclosure over observation-equal pairs
/**
 * Runs Property 8 for one public projector. Returns the fast-check run details. The caller decides
 * whether a failure is expected.
 */
export function checkPublicNonDisclosure(
  project: PublicProjector,
  numRuns: number,
  tally: PairTally = newTally(),
): CheckResult {
  const arbitrary = fc.tuple(
    arbPairSnapshot,
    fc.nat(),
    fc.integer({ min: 0, max: SEED_MAX }),
    fc.integer({ min: 0, max: CLOCK_MAX }),
  );
  const property = fc.property(arbitrary, ([snapshot, pick, seed, serverNow]) => {
    const found = firstVariation(PUBLIC_PAIR_GENERATORS, PUBLIC_NAMES, pick, (g) => g(snapshot, seed), snapshot);
    if (found === null) {
      return;
    }
    const [name, variation] = found;
    if (!isDeepStrictEqual(publicObservation(snapshot), publicObservation(variation))) {
      throw new ObservationMismatchError(`generator "${name}" changed the public observation`);
    }
    recordApplied(tally, name);
    const expected = project(snapshot, serverNow);
    const actual = project(variation, serverNow);
    if (!isDeepStrictEqual(actual, expected)) {
      throw new ProjectionDisclosureError(`projectPublicState differs after generator "${name}"`);
    }
  });
  return fc.check(property, { numRuns, seed: PROPERTY_SEED });
}

// ---------------------------------------------------------------------------
// Property 9: private non-disclosure over observation-equal pairs
// ---------------------------------------------------------------------------

// Feature: 01-contracts, Property 9: Private non-disclosure over observation-equal pairs
/**
 * Runs Property 9 for one private projector. The recipient is any human seat, or a seatless id in
 * about half the runs. A seatless recipient gets a public-observation-preserving pair, because its
 * private observation is only the public one. Returns the fast-check run details.
 */
export function checkPrivateNonDisclosure(
  project: PrivateProjector,
  numRuns: number,
  tally: PairTally = newTally(),
): CheckResult {
  const arbitrary = fc.tuple(
    arbPairSnapshot,
    fc.nat(),
    fc.nat(),
    fc.integer({ min: 0, max: SEED_MAX }),
  );
  const property = fc.property(arbitrary, ([snapshot, recipientPick, genPick, seed]) => {
    const humanIds = snapshot.seats.flatMap((s) => (s.humanId === null ? [] : [s.humanId]));
    // Every other pick is the seatless id, so about half the runs check a seatless recipient.
    const seated = recipientPick % 2 === 1 && humanIds.length > 0;
    const humanId = seated
      ? (humanIds[Math.floor(recipientPick / 2) % humanIds.length] ?? SEATLESS_HUMAN_ID)
      : SEATLESS_HUMAN_ID;

    const found = seated
      ? firstVariation(PRIVATE_PAIR_GENERATORS, PRIVATE_NAMES, genPick, (g) => g(snapshot, humanId, seed), snapshot)
      : firstVariation(PUBLIC_PAIR_GENERATORS, PUBLIC_NAMES, genPick, (g) => g(snapshot, seed), snapshot);
    if (found === null) {
      return;
    }
    const [name, variation] = found;
    const key = `${seated ? 'seated' : 'seatless'}: ${name}`;
    if (!isDeepStrictEqual(privateObservation(snapshot, humanId), privateObservation(variation, humanId))) {
      throw new ObservationMismatchError(`${key} changed the private observation`);
    }
    recordApplied(tally, key);
    const expected = project(snapshot, humanId);
    const actual = project(variation, humanId);
    if (!isDeepStrictEqual(actual, expected)) {
      throw new ProjectionDisclosureError(`projectPrivateState differs after ${key}`);
    }
  });
  return fc.check(property, { numRuns, seed: PROPERTY_SEED });
}

// ---------------------------------------------------------------------------
// Test-local projection wrappers. Each leaks one forbidden fact. They exist to prove the property
// rejects leaks, and they never run in the game.
// ---------------------------------------------------------------------------

/** Leak (a): copies each seat's role into players[].revealedRole before game_over. */
const leakRevealedRole: PublicProjector = (s, t) => {
  const out = projectPublicState(s, t);
  if (s.phase === 'game_over') {
    return out;
  }
  return {
    ...out,
    players: out.players.map((p) => ({ ...p, revealedRole: roleOf(s, p.seat) })),
  };
};

/** Leak (b), public: publishes the Mastermind seat. */
const leakMastermindPublic: PublicProjector = (s, t) =>
  ({ ...projectPublicState(s, t), mastermindSeat: s.mastermindSeat }) as PublicState;

/** Leak (d): publishes the speaker's pending text to everyone. */
const leakPendingText: PublicProjector = (s, t) =>
  ({ ...projectPublicState(s, t), pendingText: s.turn?.pendingText ?? null }) as PublicState;

/** Leak (e): puts the early and call-stage hands into challenge.hands during the call. */
const leakCallStageHands: PublicProjector = (s, t) => {
  const out = projectPublicState(s, t);
  if (out.challenge === null || s.challenge === null || s.challenge.stage !== 'call') {
    return out;
  }
  const hands = [...new Set([...s.earlyChallengeHands, ...s.challenge.raisedSeats])].sort((a, b) => a - b);
  return { ...out, challenge: { ...out.challenge, hands } };
};

/** Leak (b), private: publishes the Mastermind seat to every recipient in every phase. */
const leakMastermindPrivate: PrivateProjector = (s, h) => ({
  ...projectPrivateState(s, h),
  blackoutMastermindSeat: s.mastermindSeat,
});

/** Leak (c): gives the recipient the target of the first pick that belongs to another seat. */
const leakOtherBlackoutTarget: PrivateProjector = (s, h) => {
  const out = projectPrivateState(s, h);
  const me = s.seats.find((seat) => seat.humanId === h)?.seat ?? null;
  const other = s.blackoutPicks.find((pick) => pick.fromSeat !== me);
  return other === undefined ? out : { ...out, blackoutTarget: other.targetSeat };
};

const transparentPublic: PublicProjector = (s, t) => projectPublicState(s, t);
const transparentPrivate: PrivateProjector = (s, h) => projectPrivateState(s, h);

function expectDisclosureFound(result: CheckResult): void {
  expect(result.failed).toBe(true);
  expect(result.counterexample).not.toBeNull();
  expect(result.errorInstance).toBeInstanceOf(ProjectionDisclosureError);
}

function expectNoFailure(result: CheckResult): void {
  expect(result.failed).toBe(false);
  expect(result.errorInstance).toBeNull();
}

function totalApplied(tally: PairTally): number {
  return [...tally.applied.values()].reduce((sum, n) => sum + n, 0);
}

function expectEveryKeyApplied(tally: PairTally, keys: readonly string[]): void {
  const missing = keys.filter((key) => (tally.applied.get(key) ?? 0) === 0);
  expect(missing).toStrictEqual([]);
}

// ---------------------------------------------------------------------------
// Property 8 tests
// ---------------------------------------------------------------------------

describe('CON-PUB-07, CON-PUB-10, CON-TEST-04: public non-disclosure over observation-equal pairs', () => {
  it('CON-PUB-10, CON-TEST-04: projectPublicState keeps every public observation-equal pair equal (Property 8, 300 runs)', () => {
    const tally = newTally();
    const result = checkPublicNonDisclosure(projectPublicState, NUM_RUNS, tally);
    expectNoFailure(result);
    expect(result.numRuns).toBe(NUM_RUNS);
    expect(totalApplied(tally)).toBeGreaterThanOrEqual(MIN_APPLIED);
    expectEveryKeyApplied(tally, PUBLIC_NAMES);
  });

  it('CON-TEST-07: the transparent wrapper passes Property 8 on the same generators', () => {
    const tally = newTally();
    expectNoFailure(checkPublicNonDisclosure(transparentPublic, NUM_RUNS, tally));
    expect(totalApplied(tally)).toBeGreaterThanOrEqual(MIN_APPLIED);
  });

  it('CON-TEST-07: a wrapper that leaks revealedRole before game_over is rejected by Property 8', () => {
    expectDisclosureFound(checkPublicNonDisclosure(leakRevealedRole, NUM_RUNS));
  });

  it('CON-TEST-07: a wrapper that publishes the Mastermind seat is rejected by Property 8', () => {
    expectDisclosureFound(checkPublicNonDisclosure(leakMastermindPublic, NUM_RUNS));
  });

  it('CON-TEST-07: a wrapper that publishes the speaker pending text is rejected by Property 8', () => {
    expectDisclosureFound(checkPublicNonDisclosure(leakPendingText, NUM_RUNS));
  });

  it('CON-TEST-07: a wrapper that puts call-stage hands in challenge.hands is rejected by Property 8', () => {
    expectDisclosureFound(checkPublicNonDisclosure(leakCallStageHands, NUM_RUNS));
  });
});

// ---------------------------------------------------------------------------
// Property 9 tests
// ---------------------------------------------------------------------------

describe('CON-PRIV-08, CON-PRIV-10, CON-TEST-04: private non-disclosure over observation-equal pairs', () => {
  it('CON-PRIV-10, CON-TEST-04: projectPrivateState keeps every recipient observation-equal pair equal (Property 9, 300 runs)', () => {
    const tally = newTally();
    const result = checkPrivateNonDisclosure(projectPrivateState, NUM_RUNS, tally);
    expectNoFailure(result);
    expect(result.numRuns).toBe(NUM_RUNS);
    expect(totalApplied(tally)).toBeGreaterThanOrEqual(MIN_APPLIED);
    expectEveryKeyApplied(tally, [
      ...PRIVATE_NAMES.map((name) => `seated: ${name}`),
      ...PUBLIC_NAMES.map((name) => `seatless: ${name}`),
    ]);
  });

  it('CON-TEST-07: the transparent wrapper passes Property 9 on the same generators', () => {
    const tally = newTally();
    expectNoFailure(checkPrivateNonDisclosure(transparentPrivate, NUM_RUNS, tally));
    expect(totalApplied(tally)).toBeGreaterThanOrEqual(MIN_APPLIED);
  });

  it('CON-TEST-07: a wrapper that publishes the Mastermind seat to recipients is rejected by Property 9', () => {
    expectDisclosureFound(checkPrivateNonDisclosure(leakMastermindPrivate, NUM_RUNS));
  });

  it("CON-TEST-07: a wrapper that copies another seat's blackout target into the recipient is rejected by Property 9", () => {
    expectDisclosureFound(checkPrivateNonDisclosure(leakOtherBlackoutTarget, NUM_RUNS));
  });
});

// ---------------------------------------------------------------------------
// Companion examples: authorized data does reach the recipient (CON-PRIV-03..05, CON-PRIV-08).
// ---------------------------------------------------------------------------

// Mode 'humans': seats 0 and 2 are human Infiltrators, seats 1 and 4 are AI Hunters, seat 3 is an AI
// Guardian. Seat 0 is the Mastermind because it is the lowest living Infiltrator.
const HUMAN_LAYOUT: Role[] = ['infiltrator', 'hunter', 'infiltrator', 'guardian', 'hunter'];
// Mode 'ai': seats 0, 2, 3 and 4 are human (Hunter, Guardian, Examiner, Hunter). Seats 1 and 5 are AI
// Infiltrators.
const AI_LAYOUT: Role[] = ['hunter', 'infiltrator', 'guardian', 'examiner', 'hunter', 'infiltrator'];
const COMPANION_SEED = 20260101;
const AT_SEAT_0 = 1_700_000_000_000;
const AT_SEAT_2 = 1_700_000_000_002;

function humanTable(phase: Phase, picks = false): TableSnapshot {
  const base = buildTable({
    mode: 'humans',
    humans: 2,
    ais: 3,
    phase,
    seed: COMPANION_SEED,
    layout: HUMAN_LAYOUT,
    enableGuardian: true,
    enableExaminer: false,
  });
  return picks
    ? withBlackoutPicks(base, [
        { fromSeat: 0, targetSeat: 3 },
        { fromSeat: 2, targetSeat: 1 },
      ])
    : base;
}

function aiTable(phase: Phase): TableSnapshot {
  return buildTable({
    mode: 'ai',
    humans: 4,
    ais: 2,
    phase,
    seed: COMPANION_SEED,
    layout: AI_LAYOUT,
    enableGuardian: true,
    enableExaminer: true,
  });
}

function humanIdOf(snapshot: TableSnapshot, seat: number): string {
  const id = snapshot.seats[seat]?.humanId;
  if (typeof id !== 'string') {
    throw new RangeError(`seat ${seat} is not a human seat`);
  }
  return id;
}

describe('CON-PRIV-03..05, CON-PRIV-08: companion examples, authorized data reaches the recipient', () => {
  it('CON-PRIV-04: a human Infiltrator sees partnerCount 1 in every phase, and a human Hunter sees 0 (contrast)', () => {
    for (const phase of PHASES) {
      const infiltrators = humanTable(phase);
      const hunters = aiTable(phase);
      expect({
        phase,
        seat0: projectPrivateState(infiltrators, humanIdOf(infiltrators, 0)).partnerCount,
        seat2: projectPrivateState(infiltrators, humanIdOf(infiltrators, 2)).partnerCount,
        hunter: projectPrivateState(hunters, humanIdOf(hunters, 0)).partnerCount,
      }).toStrictEqual({ phase, seat0: 1, seat2: 1, hunter: 0 });
    }
  });

  it('CON-PRIV-03, CON-PRIV-05: during blackout the Mastermind sees partner, Mastermind seat, signals, and its pick', () => {
    const snapshot = humanTable('blackout', true);
    expect(projectPrivateState(snapshot, humanIdOf(snapshot, 0))).toMatchObject({
      yourSeat: 0,
      role: 'infiltrator',
      partnerCount: 1,
      blackoutPartners: [2],
      isMastermind: true,
      blackoutMastermindSeat: 0,
      blackoutTarget: 3,
      blackoutSignals: [{ fromSeat: 2, targetSeat: 1, at: AT_SEAT_2 }],
      canAct: true,
    });
  });

  it('CON-PRIV-03, CON-PRIV-05: during blackout the other Infiltrator sees the same Mastermind seat and the Mastermind pick as a signal', () => {
    const snapshot = humanTable('blackout', true);
    expect(projectPrivateState(snapshot, humanIdOf(snapshot, 2))).toMatchObject({
      yourSeat: 2,
      partnerCount: 1,
      blackoutPartners: [0],
      isMastermind: false,
      blackoutMastermindSeat: 0,
      blackoutTarget: 1,
      blackoutSignals: [{ fromSeat: 0, targetSeat: 3, at: AT_SEAT_0 }],
    });
  });

  it('CON-PRIV-03: outside blackout the Infiltrator keeps partnerCount but loses partners, Mastermind seat, and signals (contrast)', () => {
    const snapshot = humanTable('day_discussion', true);
    expect(projectPrivateState(snapshot, humanIdOf(snapshot, 0))).toMatchObject({
      partnerCount: 1,
      blackoutPartners: [],
      blackoutMastermindSeat: null,
      blackoutSignals: [],
    });
  });

  it('CON-PRIV-08: an Examiner sees each own examination result in every phase, and another seat sees none', () => {
    const results = [
      { seat: 1, team: 'infiltrator' as const, blackout: 1 },
      { seat: 0, team: 'hunter' as const, blackout: 2 },
    ];
    for (const phase of PHASES) {
      const snapshot = withExaminations(aiTable(phase), [
        { examinerSeat: 3, ...results[0] },
        { examinerSeat: 3, ...results[1] },
      ]);
      expect({ phase, examiner: projectPrivateState(snapshot, humanIdOf(snapshot, 3)).examinations }).toStrictEqual({
        phase,
        examiner: results,
      });
      expect({ phase, hunter: projectPrivateState(snapshot, humanIdOf(snapshot, 0)).examinations }).toStrictEqual({
        phase,
        hunter: [],
      });
    }
  });

  it('CON-PRIV-08: an Examiner in day_result sees its results and its role, and cannot act (literal full view)', () => {
    const snapshot = withExaminations(aiTable('day_result'), [
      { examinerSeat: 3, seat: 1, team: 'infiltrator', blackout: 1 },
    ]);
    expect(projectPrivateState(snapshot, humanIdOf(snapshot, 3))).toMatchObject({
      yourSeat: 3,
      role: 'examiner',
      partnerCount: 0,
      examinations: [{ seat: 1, team: 'infiltrator', blackout: 1 }],
      canAct: false,
    });
  });
});
