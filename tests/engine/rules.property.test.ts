// Property tests for the pure rules in src/server/logic.ts and src/server/timing.ts.
// Oracles are written in this file from the requirement text and the brief tables. They never call the
// function under test. The only protocol helpers used are validateTable (the legality filter for
// tables) and suggestedAiCount (the CON-HELP-02 helper that ENG-CFG-03 names).
// Randomness comes from fast-check (fixed seeds) and mulberry32. Math.random and real time are not used.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  assignSeats,
  checkWinner,
  sanitizeConfig,
  speakingOrder,
  tallyAccusations,
  tallyVotes,
} from '../../src/server/logic.js';
import {
  pauseMs,
  readingMs,
  statusRequired,
  statusVoteMs,
  voteAskMs,
} from '../../src/server/timing.js';
import {
  CODENAMES,
  CONFIG_LIMITS,
  DEFAULT_CONFIG,
  MARKER_COLORS,
  SKIN_TONES,
  suggestedAiCount,
  validateTable,
  type GameConfig,
  type HandCount,
  type InfiltratorSide,
  type Role,
} from '../../src/shared/protocol.js';
import { MAX_SEED, MIN_SEED, mulberry32 } from '../../src/shared/random.js';
import { deepFreeze } from '../helpers/engine-fixtures.js';

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** fast-check options: 200 runs and a fixed seed so every failure replays. */
const runs = (seed: number) => ({ numRuns: 200, seed });

/** An own property of `source`, or undefined. Mirrors the rule that inherited keys are ignored. */
function own(source: unknown, key: string): unknown {
  if (typeof source !== 'object' || source === null) {
    return undefined;
  }
  return Object.prototype.hasOwnProperty.call(source, key)
    ? (source as Record<string, unknown>)[key]
    : undefined;
}

const HUNTER_ROLES: readonly Role[] = ['hunter', 'guardian', 'examiner'];

const seedArb = fc.integer({ min: MIN_SEED, max: MAX_SEED });

// ---------------------------------------------------------------------------
// Property 1 generators: every legal table from the brief rules
// ---------------------------------------------------------------------------

interface Table {
  side: InfiltratorSide;
  humans: number;
  ai: number;
  startWithDay: boolean;
  enableGuardian: boolean;
  enableExaminer: boolean;
}

/**
 * Every table with 1 to 15 humans, 1 to 12 AI, 4 to 16 players in total, and the table rules of
 * validateTable (the legality filter the task allows). The three toggles take both values.
 */
const LEGAL_TABLES: Table[] = [];
for (const side of ['ai', 'humans'] as const) {
  for (let humans = 1; humans <= 15; humans += 1) {
    for (let ai = 1; ai <= 12; ai += 1) {
      const total = humans + ai;
      if (total < 4 || total > 16) {
        continue;
      }
      for (const startWithDay of [true, false]) {
        if (validateTable(humans, ai, side, startWithDay) !== null) {
          continue;
        }
        for (const enableGuardian of [true, false]) {
          for (const enableExaminer of [true, false]) {
            LEGAL_TABLES.push({ side, humans, ai, startWithDay, enableGuardian, enableExaminer });
          }
        }
      }
    }
  }
}

function configFor(t: Table): GameConfig {
  return {
    ...DEFAULT_CONFIG,
    aiModels: [],
    infiltratorSide: t.side,
    humanCount: t.humans,
    aiCount: t.ai,
    startWithDay: t.startWithDay,
    enableGuardian: t.enableGuardian,
    enableExaminer: t.enableExaminer,
  };
}

/** Human ids are unique; a table with h humans uses the first h of this pool. */
const idPool = fc.uniqueArray(fc.string({ minLength: 1, maxLength: 10 }), {
  minLength: 15,
  maxLength: 15,
});

// ---------------------------------------------------------------------------
// Property 2, 3, 4, 5 generators
// ---------------------------------------------------------------------------

const seatArb = fc.integer({ min: 0, max: 15 });

/** Distinct living seats in the order fast-check picks them (sorted or not). */
const livingArb = fc.uniqueArray(seatArb, { minLength: 1, maxLength: 16 });

// ---------------------------------------------------------------------------
// Property 1: Seat assignment invariants
// ---------------------------------------------------------------------------

describe('seat assignment (ENG-SET-01..05)', () => {
  // Feature: 02-rules-engine, Property 1: Seat assignment invariants
  it('ENG-SET-01, ENG-SET-02, ENG-SET-03, ENG-SET-04, ENG-SET-05, ENG-TEST-10: every legal table seats each player with the right role, look and identity', () => {
    fc.assert(
      fc.property(fc.constantFrom(...LEGAL_TABLES), idPool, seedArb, (t, pool, seed) => {
        const ids = pool.slice(0, t.humans);
        const idsBefore = [...ids];
        const config = deepFreeze(configFor(t));
        const seats = assignSeats(ids, config, mulberry32(seed));
        const n = t.humans + t.ai;

        // Length, seats 0..N-1 exactly, and no duplicate seat.
        expect(seats).toHaveLength(n);
        expect(seats.map((s) => s.seat)).toEqual(Array.from({ length: n }, (_, i) => i));

        // Each human id appears exactly once; AI entries carry no human id.
        const humanSeats = seats.filter((s) => !s.isAI);
        const aiSeats = seats.filter((s) => s.isAI);
        expect(humanSeats).toHaveLength(t.humans);
        expect(aiSeats).toHaveLength(t.ai);
        expect(humanSeats.map((s) => s.humanId).sort()).toEqual([...ids].sort());
        expect(aiSeats.every((s) => s.humanId === null)).toBe(true);

        // Hunter side: humans in mode 'ai', AI in mode 'humans'. Hunter-side roles are hunter-type;
        // infiltrator-side seats are infiltrators.
        const onHunterSide = (isAI: boolean): boolean => (isAI ? t.side === 'humans' : t.side === 'ai');
        for (const s of seats) {
          if (onHunterSide(s.isAI)) {
            expect(HUNTER_ROLES).toContain(s.role);
          } else {
            expect(s.role).toBe('infiltrator');
          }
        }

        // Role counts from the rules: Guardian at 3+ Hunters, Examiner at 4+, the rest are hunters.
        const hunters = t.side === 'ai' ? t.humans : t.ai;
        const infiltrators = t.side === 'ai' ? t.ai : t.humans;
        const guardianExpected = t.enableGuardian && hunters >= 3 ? 1 : 0;
        const examinerExpected = t.enableExaminer && hunters >= 4 ? 1 : 0;
        const roleCount = (role: Role): number => seats.filter((s) => s.role === role).length;
        expect(roleCount('guardian')).toBe(guardianExpected);
        expect(roleCount('examiner')).toBe(examinerExpected);
        expect(roleCount('hunter')).toBe(hunters - guardianExpected - examinerExpected);
        expect(roleCount('infiltrator')).toBe(infiltrators);
        expect(seats.filter((s) => onHunterSide(s.isAI))).toHaveLength(hunters);

        // Codenames and colours are unique and come from the fixed lists. Skins come from SKIN_TONES.
        const names = seats.map((s) => s.codename);
        expect(new Set(names).size).toBe(n);
        for (const name of names) {
          expect(CODENAMES).toContain(name);
        }
        const colors = seats.map((s) => s.look.color);
        expect(new Set(colors).size).toBe(n);
        for (const color of colors) {
          expect(MARKER_COLORS).toContain(color);
        }
        for (const s of seats) {
          expect(SKIN_TONES).toContain(s.look.skin);
        }

        // Determinism and no mutation of the inputs.
        expect(assignSeats(ids, config, mulberry32(seed))).toEqual(seats);
        expect(ids).toEqual(idsBefore);
      }),
      runs(3401),
    );
  });

  it('ENG-SET-02, ENG-TEST-08: Guardian and Examiner appear only at their Hunter thresholds', () => {
    const counts = (t: Table) => {
      const seats = assignSeats(
        Array.from({ length: t.humans }, (_, i) => `p${i}`),
        deepFreeze(configFor(t)),
        mulberry32(1),
      );
      return {
        guardian: seats.filter((s) => s.role === 'guardian').length,
        examiner: seats.filter((s) => s.role === 'examiner').length,
        hunter: seats.filter((s) => s.role === 'hunter').length,
      };
    };
    // Three Hunters: a Guardian when enabled; no Examiner at three.
    const three: Table = { side: 'ai', humans: 3, ai: 1, startWithDay: true, enableGuardian: true, enableExaminer: true };
    expect(counts(three)).toEqual({ guardian: 1, examiner: 0, hunter: 2 });
    expect(counts({ ...three, enableGuardian: false })).toEqual({ guardian: 0, examiner: 0, hunter: 3 });
    // Four Hunters: an Examiner too, when enabled.
    const four: Table = { side: 'ai', humans: 4, ai: 1, startWithDay: true, enableGuardian: true, enableExaminer: true };
    expect(counts(four)).toEqual({ guardian: 1, examiner: 1, hunter: 2 });
    expect(counts({ ...four, enableExaminer: false })).toEqual({ guardian: 1, examiner: 0, hunter: 3 });
  });

  it('ENG-SET-01, ENG-TEST-08: a different seed gives a different seating, and invalid input is refused', () => {
    const table: Table = { side: 'humans', humans: 2, ai: 6, startWithDay: true, enableGuardian: true, enableExaminer: true };
    const ids = ['alpha', 'beta'];
    const first = assignSeats(ids, deepFreeze(configFor(table)), mulberry32(1));
    const second = assignSeats(ids, deepFreeze(configFor(table)), mulberry32(2));
    expect(second).not.toEqual(first);

    // Refused: a table where the Hunters do not outnumber the infiltrators (2 humans against 2 AI).
    const tied: Table = { side: 'ai', humans: 2, ai: 2, startWithDay: true, enableGuardian: true, enableExaminer: true };
    expect(() => assignSeats(['a', 'b'], configFor(tied), mulberry32(1))).toThrow(RangeError);

    // Refused: a repeated human id. The same table with unique ids is accepted.
    const legal: Table = { side: 'ai', humans: 4, ai: 1, startWithDay: true, enableGuardian: true, enableExaminer: true };
    expect(() => assignSeats(['a', 'a', 'b', 'c'], configFor(legal), mulberry32(1))).toThrow(RangeError);
    expect(assignSeats(['a', 'b', 'c', 'd'], configFor(legal), mulberry32(1))).toHaveLength(5);
  });
});

// ---------------------------------------------------------------------------
// Property 2: Speaking order
// ---------------------------------------------------------------------------

describe('speaking order (ENG-RULE-01)', () => {
  // Feature: 02-rules-engine, Property 2: Speaking order
  it('ENG-RULE-01, ENG-TEST-10: the order is a rotation of the sorted living seats by day - 1', () => {
    // Dead seats are not an input here: the Game skips them when their turn comes, and speakingOrder
    // only sees the living list. The property checks the rotation over the living seats it is given.
    fc.assert(
      fc.property(livingArb, fc.integer({ min: 1, max: 40 }), (living, day) => {
        const before = [...living];
        const sorted = [...living].sort((a, b) => a - b);
        const n = sorted.length;
        const order = speakingOrder(living, day);

        // A permutation of the living seats.
        expect([...order].sort((a, b) => a - b)).toEqual(sorted);

        // The rotation, written as index arithmetic: result[i] === sorted[(i + day - 1) mod n].
        const expected = sorted.map((_, i) => sorted[(i + day - 1) % n]);
        expect(order).toEqual(expected);
        expect(order[0]).toBe(sorted[(day - 1) % n]);

        // The same seats in any input order give the same result.
        expect(speakingOrder(sorted, day)).toEqual(expected);

        // Contrast: the next day moves each speaker one position on. The sequence rotates by exactly one more.
        const next = speakingOrder(living, day + 1);
        for (let i = 0; i < n; i += 1) {
          expect(next[i]).toBe(order[(i + 1) % n]);
        }
        if (n > 1) {
          expect(next[0]).not.toBe(order[0]);
        }

        // Input not mutated.
        expect(living).toEqual(before);
      }),
      runs(3402),
    );
  });

  it('ENG-RULE-01, ENG-TEST-08: a fixed table rotates by one seat per day and the input order is irrelevant', () => {
    expect(speakingOrder([0, 1, 2, 3], 1)).toEqual([0, 1, 2, 3]);
    expect(speakingOrder([0, 1, 2, 3], 2)).toEqual([1, 2, 3, 0]);
    expect(speakingOrder([0, 1, 2, 3], 5)).toEqual([0, 1, 2, 3]);
    expect(speakingOrder([3, 1, 0, 2], 1)).toEqual([0, 1, 2, 3]);
  });
});

// ---------------------------------------------------------------------------
// Property 3: Accusation tally oracle
// ---------------------------------------------------------------------------

interface Mark {
  accuserSeat: number;
  targetSeat: number;
}

/** Oracle for ENG-RULE-02: for each living target, the living accusers other than the target, ascending. */
function accusationOracle(marks: readonly Mark[], living: readonly number[]) {
  const sortedLiving = [...living].sort((a, b) => a - b);
  const eligible = living.length - 1;
  const tallies = sortedLiving.map((target) => {
    // Walk the living accusers and ask whether each one marked this target.
    const accusers = sortedLiving.filter(
      (accuser) =>
        accuser !== target && marks.some((m) => m.accuserSeat === accuser && m.targetSeat === target),
    );
    return { seat: target, accusers, eligible, onTrial: accusers.length * 2 > eligible };
  });
  return {
    tallies,
    suspects: tallies.filter((t) => t.onTrial).map((t) => t.seat),
  };
}

/** Marks that put `accusers` on `target`. */
function marksAgainst(target: number, accusers: number[]): Mark[] {
  return accusers.map((accuserSeat) => ({ accuserSeat, targetSeat: target }));
}

describe('accusation tally (ENG-RULE-02)', () => {
  // Feature: 02-rules-engine, Property 3: Accusation tally oracle
  it('ENG-RULE-02, ENG-TEST-10: tallies match the oracle for random living sets and marks, including dead, duplicate, self and out-of-range marks', () => {
    const markArb = fc.record({
      accuserSeat: fc.integer({ min: -1, max: 17 }),
      targetSeat: fc.integer({ min: -1, max: 17 }),
    });
    fc.assert(
      fc.property(livingArb, fc.array(markArb, { maxLength: 80 }), (living, marks) => {
        const frozenMarks = deepFreeze(marks.map((m) => ({ ...m })));
        const marksBefore = JSON.stringify(frozenMarks);
        const livingBefore = [...living];

        const result = tallyAccusations(frozenMarks, living);

        expect(result).toEqual(accusationOracle(frozenMarks, living));
        expect(JSON.stringify(frozenMarks)).toBe(marksBefore);
        expect(living).toEqual(livingBefore);
      }),
      runs(3403),
    );
  });

  it.each([
    // [living players, accusers of seat 0, expected onTrial of seat 0]
    [4, 2, true], // 2 of 3 eligible
    [4, 1, false], // one short of 2 of 3
    [5, 3, true], // 3 of 4 eligible
    [5, 2, false], // one short of 3 of 4
    [16, 8, true], // 8 of 15 eligible
    [16, 7, false], // one short of 8 of 15
  ])(
    'ENG-RULE-02, ENG-TEST-08: %i living players with %i accusers puts seat 0 on trial: %s',
    (living, accusers, onTrial) => {
      const seats = Array.from({ length: living }, (_, i) => i);
      const others = Array.from({ length: accusers }, (_, i) => i + 1);
      const result = tallyAccusations(marksAgainst(0, others), seats);
      expect(result.tallies[0]).toEqual({ seat: 0, accusers: others, eligible: living - 1, onTrial });
      expect(result.suspects.includes(0)).toBe(onTrial);
    },
  );

  it('ENG-RULE-02, ENG-TEST-08: a mark from a dead player does not count toward the threshold', () => {
    // Living 0, 1 and 3 (eligible 2). Seat 2 is dead, so its mark is ignored and only seat 1 counts.
    // One of two eligible is not more than half, so seat 0 is not on trial.
    const withDeadAccuser = tallyAccusations(marksAgainst(0, [1, 2]), [0, 1, 3]);
    expect(withDeadAccuser.suspects).toEqual([]);
    expect(withDeadAccuser.tallies[0]).toEqual({ seat: 0, accusers: [1], eligible: 2, onTrial: false });

    // Contrast: with seat 2 alive, two of three eligible are on trial.
    const withLiveAccuser = tallyAccusations(marksAgainst(0, [1, 2]), [0, 1, 2, 3]);
    expect(withLiveAccuser.suspects).toEqual([0]);
    expect(withLiveAccuser.tallies[0]).toEqual({ seat: 0, accusers: [1, 2], eligible: 3, onTrial: true });
  });
});

// ---------------------------------------------------------------------------
// Property 4: Vote tally oracle
// ---------------------------------------------------------------------------

describe('vote tally (ENG-RULE-03)', () => {
  // Feature: 02-rules-engine, Property 4: Vote tally oracle
  it('ENG-RULE-03, ENG-TEST-10: the elimination matches a count of distinct voters per candidate, with ties and abstentions', () => {
    const candidatesArb = fc.uniqueArray(seatArb, { minLength: 1, maxLength: 5 });
    const handsArb = fc.array(
      fc.record({ seat: seatArb, voters: fc.array(seatArb, { maxLength: 8 }) }),
      { maxLength: 12 },
    );
    fc.assert(
      fc.property(candidatesArb, handsArb, (candidates, hands) => {
        const frozenHands: HandCount[] = deepFreeze(hands.map((h) => ({ seat: h.seat, voters: [...h.voters] })));
        const handsBefore = JSON.stringify(frozenHands);

        // Oracle: distinct voters per candidate. Hands for other seats are ignored.
        const counts = candidates.map((candidate) => ({
          seat: candidate,
          votes: new Set(
            frozenHands.filter((h) => h.seat === candidate).flatMap((h) => h.voters),
          ).size,
        }));
        const top = Math.max(...counts.map((c) => c.votes));
        const leaders = counts.filter((c) => c.votes === top);
        const expected =
          top === 0
            ? { eliminatedSeat: null, tie: false }
            : leaders.length === 1
              ? { eliminatedSeat: leaders[0]?.seat ?? null, tie: false }
              : { eliminatedSeat: null, tie: true };

        expect(tallyVotes(candidates, frozenHands)).toEqual(expected);

        // Hands for seats that are not candidates never change the result.
        const onlyCandidates = frozenHands.filter((h) => candidates.includes(h.seat));
        expect(tallyVotes(candidates, frozenHands)).toEqual(tallyVotes(candidates, onlyCandidates));
        expect(JSON.stringify(frozenHands)).toBe(handsBefore);
      }),
      runs(3404),
    );
  });

  it('ENG-RULE-03, ENG-TEST-08: a tie for the top count eliminates nobody, a unique top eliminates one seat', () => {
    expect(
      tallyVotes([1, 2], [
        { seat: 1, voters: [0, 3] },
        { seat: 2, voters: [4, 5] },
      ]),
    ).toEqual({ eliminatedSeat: null, tie: true });
    expect(
      tallyVotes([1, 2], [
        { seat: 1, voters: [0, 3] },
        { seat: 2, voters: [4] },
      ]),
    ).toEqual({ eliminatedSeat: 1, tie: false });
    // A voter listed twice for one candidate counts once, so 1 and 2 still tie at one vote each.
    expect(
      tallyVotes([1, 2], [
        { seat: 1, voters: [0] },
        { seat: 1, voters: [0] },
        { seat: 2, voters: [3] },
      ]),
    ).toEqual({ eliminatedSeat: null, tie: true });
  });

  it('ENG-RULE-03, ENG-TEST-08: abstentions never count, and a single hand eliminates its candidate', () => {
    // Players who appear in no hand are abstentions. With one hand against seat 2, seat 2 goes.
    expect(tallyVotes([2, 5], [{ seat: 2, voters: [0] }])).toEqual({ eliminatedSeat: 2, tie: false });
    // With no hands at all, nobody is eliminated and there is no tie.
    expect(tallyVotes([2, 5], [])).toEqual({ eliminatedSeat: null, tie: false });
  });
});

// ---------------------------------------------------------------------------
// Property 5: Win check oracle
// ---------------------------------------------------------------------------

describe('win check (ENG-RULE-04)', () => {
  // Feature: 02-rules-engine, Property 5: Win check oracle
  it('ENG-RULE-04, ENG-TEST-10: the winner matches the parity oracle, with Guardian and Examiner counted as Hunters', () => {
    const roleArb = fc.constantFrom<Role>('infiltrator', 'hunter', 'guardian', 'examiner');
    const seatsArb = fc.array(fc.record({ role: roleArb, alive: fc.boolean() }), { maxLength: 16 });
    fc.assert(
      fc.property(seatsArb, fc.constantFrom<Role>('guardian', 'examiner'), (seats, swapRole) => {
        const living = seats.filter((s) => s.alive);
        const infiltrators = living.filter((s) => s.role === 'infiltrator').length;
        const hunters = living.length - infiltrators;
        const expected = infiltrators === 0 ? 'hunter' : infiltrators >= hunters ? 'infiltrator' : null;
        expect(checkWinner(seats)).toBe(expected);

        // Contrast: turning a hunter into a Guardian or Examiner with the same alive flag never changes the result.
        const swapped = seats.map((s) => (s.role === 'hunter' ? { ...s, role: swapRole } : s));
        expect(checkWinner(swapped)).toBe(checkWinner(seats));
      }),
      runs(3405),
    );
  });

  it('ENG-RULE-04, ENG-TEST-08: one fewer infiltrator than hunters ends the game, parity does not, and dead seats do not count', () => {
    // Parity: one living infiltrator against one living hunter is enough for the Infiltrators.
    expect(
      checkWinner([
        { role: 'infiltrator', alive: true },
        { role: 'hunter', alive: true },
      ]),
    ).toBe('infiltrator');
    // One infiltrator against two hunters: the game goes on.
    expect(
      checkWinner([
        { role: 'infiltrator', alive: true },
        { role: 'hunter', alive: true },
        { role: 'hunter', alive: true },
      ]),
    ).toBeNull();
    // A Guardian counts as a Hunter: one infiltrator and one Guardian is parity.
    expect(
      checkWinner([
        { role: 'infiltrator', alive: true },
        { role: 'guardian', alive: true },
      ]),
    ).toBe('infiltrator');
    // A dead infiltrator is no longer counted, so the Hunters win.
    expect(
      checkWinner([
        { role: 'infiltrator', alive: false },
        { role: 'hunter', alive: true },
      ]),
    ).toBe('hunter');
  });
});

// ---------------------------------------------------------------------------
// Property 6: Timing formulas
// ---------------------------------------------------------------------------

/** Closed form of ENG-RULE-06 reading time for `len` characters. */
function closedReading(len: number): number {
  return Math.min(20000, Math.max(6000, 3000 + 50 * len));
}

/** Closed form of ENG-RULE-06 final-vote ask window. */
function closedVoteAsk(accused: number, voteSeconds: number): number {
  const voteMs = voteSeconds * 1000;
  return Math.round(Math.max(Math.min(8000, voteMs), Math.min(15000, voteMs / accused)));
}

describe('timing formulas (ENG-RULE-06)', () => {
  // Feature: 02-rules-engine, Property 6: Timing formulas
  it('ENG-RULE-06, ENG-TEST-10: every formula matches its literal table over the full domain', () => {
    // Reading time: every length 0..400, plus null, against the closed form.
    for (let len = 0; len <= 400; len += 1) {
      expect(readingMs('x'.repeat(len))).toBe(closedReading(len));
    }
    expect(readingMs(null)).toBe(6000);
    expect(readingMs('')).toBe(6000);
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 400 }), (len) => {
        expect(readingMs('x'.repeat(len))).toBe(closedReading(len));
      }),
      runs(3406),
    );

    // Final-vote ask window and status-vote window: every accused count 1..8 and every voteSeconds in the limits.
    const { min, max } = CONFIG_LIMITS.voteSeconds;
    for (let seconds = min; seconds <= max; seconds += 1) {
      expect(statusVoteMs(seconds)).toBe(Math.min(15000, seconds * 1000));
      for (let accused = 1; accused <= 8; accused += 1) {
        expect(voteAskMs(accused, seconds)).toBe(closedVoteAsk(accused, seconds));
      }
    }
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 8 }), fc.integer({ min, max }), (accused, seconds) => {
        expect(voteAskMs(accused, seconds)).toBe(closedVoteAsk(accused, seconds));
      }),
      runs(3407),
    );

    // Status majority: every eligible count 1..16.
    const expectedRequired = [1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9];
    expectedRequired.forEach((required, index) => {
      expect(statusRequired(index + 1)).toBe(required);
    });

    // Pause scaling: a sampled grid of millisecond values and scales.
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 40000 }),
        fc.constantFrom(0, 0.01, 0.25, 0.5, 1, 2),
        (ms, scale) => {
          expect(pauseMs(ms, scale)).toBe(Math.round(ms * scale));
        },
      ),
      runs(3408),
    );
  });

  it('ENG-RULE-06, ENG-TEST-08: literal spot values at the boundaries', () => {
    // Reading time: boundaries 60 (6000 floor), 61, 340 (20000 ceiling) and 341. 100 and 1000 are the spot values.
    expect(readingMs('x'.repeat(60))).toBe(6000);
    expect(readingMs('x'.repeat(61))).toBe(6050);
    expect(readingMs('x'.repeat(100))).toBe(8000);
    expect(readingMs('x'.repeat(339))).toBe(19950);
    expect(readingMs('x'.repeat(340))).toBe(20000);
    expect(readingMs('x'.repeat(341))).toBe(20000);
    expect(readingMs('x'.repeat(1000))).toBe(20000);

    // Final-vote ask window at 30 seconds: 15000 for one or two accused, 10000 for three, 8000 for four or more.
    expect(voteAskMs(1, 30)).toBe(15000);
    expect(voteAskMs(2, 30)).toBe(15000);
    expect(voteAskMs(3, 30)).toBe(10000);
    expect(voteAskMs(4, 30)).toBe(8000);
    expect(voteAskMs(8, 30)).toBe(8000);
    // A short vote is never stretched past its own length.
    expect(voteAskMs(1, 5)).toBe(5000);

    expect(statusVoteMs(30)).toBe(15000);
    expect(statusVoteMs(10)).toBe(10000);
    expect(pauseMs(9000, 0.01)).toBe(90);
  });
});

// ---------------------------------------------------------------------------
// Property 7: Config merging
// ---------------------------------------------------------------------------

const CONFIG_KEYS = [
  'infiltratorSide',
  'humanCount',
  'aiCount',
  'turnSeconds',
  'discussionRounds',
  'accuseSeconds',
  'voteSeconds',
  'blackoutRoundSeconds',
  'blackoutRounds',
  'maxMessageChars',
  'enableGuardian',
  'enableExaminer',
  'startWithDay',
  'statusReports',
  'icebreaker',
  'challenges',
  'challengeSeconds',
  'aiModels',
] as const;

const NUMERIC_KEYS = [
  'aiCount',
  'turnSeconds',
  'discussionRounds',
  'accuseSeconds',
  'voteSeconds',
  'blackoutRoundSeconds',
  'blackoutRounds',
  'maxMessageChars',
  'challengeSeconds',
] as const;

const BOOLEAN_KEYS = [
  'enableGuardian',
  'enableExaminer',
  'startWithDay',
  'statusReports',
  'icebreaker',
  'challenges',
] as const;

type NumericKey = (typeof NUMERIC_KEYS)[number];
type BooleanKey = (typeof BOOLEAN_KEYS)[number];

/** Clamp after rounding, as ENG-CFG-01 requires. */
function clampRounded(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** Independent oracle for ENG-CFG-01 to ENG-CFG-04, written from the requirement text. */
function configOracle(partial: unknown, base: GameConfig): GameConfig {
  const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const numberFrom = (key: NumericKey, min: number, max: number): number => {
    const requested = own(partial, key);
    const value = isFiniteNumber(requested) ? requested : (base[key] as number);
    return clampRounded(value, min, max);
  };
  const booleanFrom = (key: BooleanKey): boolean => {
    const requested = own(partial, key);
    return typeof requested === 'boolean' ? requested : base[key];
  };

  const requestedSide = own(partial, 'infiltratorSide');
  const side: InfiltratorSide =
    requestedSide === 'ai' || requestedSide === 'humans' ? requestedSide : base.infiltratorSide;

  // Rules 2.2.3 / build/18 section 6.2: a side change with no usable humanCount starts at the new
  // side's minimum (3 with 'ai', 1 with 'humans') instead of the base count.
  const humanFallback = side !== base.infiltratorSide ? (side === 'ai' ? 3 : 1) : base.humanCount;
  // ENG-CFG-02: the general clamp first, then the range for the resulting side.
  const generalHumans = isFiniteNumber(own(partial, 'humanCount'))
    ? clampRounded(own(partial, 'humanCount') as number, 1, 15)
    : clampRounded(humanFallback, 1, 15);
  const humanCount =
    side === 'ai' ? clampRounded(generalHumans, 3, 15) : clampRounded(generalHumans, 1, 7);

  // ENG-CFG-03: an unset aiCount follows the table when side or humanCount changed.
  const requestedAi = own(partial, 'aiCount');
  const tableChanged = side !== base.infiltratorSide || humanCount !== base.humanCount;
  const aiCount =
    !isFiniteNumber(requestedAi) && tableChanged
      ? suggestedAiCount(humanCount, side)
      : clampRounded(isFiniteNumber(requestedAi) ? requestedAi : base.aiCount, 1, 12);

  // ENG-CFG-04: only string entries, at most 12, each cut to 80 characters.
  const requestedModels = own(partial, 'aiModels');
  const modelSource: readonly unknown[] = Array.isArray(requestedModels) ? requestedModels : base.aiModels;
  const aiModels = modelSource
    .filter((entry): entry is string => typeof entry === 'string')
    .slice(0, 12)
    .map((entry) => entry.slice(0, 80));

  return {
    infiltratorSide: side,
    humanCount,
    aiCount,
    turnSeconds: numberFrom('turnSeconds', CONFIG_LIMITS.turnSeconds.min, CONFIG_LIMITS.turnSeconds.max),
    discussionRounds: numberFrom(
      'discussionRounds',
      CONFIG_LIMITS.discussionRounds.min,
      CONFIG_LIMITS.discussionRounds.max,
    ),
    accuseSeconds: numberFrom('accuseSeconds', CONFIG_LIMITS.accuseSeconds.min, CONFIG_LIMITS.accuseSeconds.max),
    voteSeconds: numberFrom('voteSeconds', CONFIG_LIMITS.voteSeconds.min, CONFIG_LIMITS.voteSeconds.max),
    blackoutRoundSeconds: numberFrom(
      'blackoutRoundSeconds',
      CONFIG_LIMITS.blackoutRoundSeconds.min,
      CONFIG_LIMITS.blackoutRoundSeconds.max,
    ),
    blackoutRounds: numberFrom('blackoutRounds', CONFIG_LIMITS.blackoutRounds.min, CONFIG_LIMITS.blackoutRounds.max),
    maxMessageChars: numberFrom(
      'maxMessageChars',
      CONFIG_LIMITS.maxMessageChars.min,
      CONFIG_LIMITS.maxMessageChars.max,
    ),
    enableGuardian: booleanFrom('enableGuardian'),
    enableExaminer: booleanFrom('enableExaminer'),
    startWithDay: booleanFrom('startWithDay'),
    statusReports: booleanFrom('statusReports'),
    icebreaker: booleanFrom('icebreaker'),
    challenges: booleanFrom('challenges'),
    challengeSeconds: numberFrom(
      'challengeSeconds',
      CONFIG_LIMITS.challengeSeconds.min,
      CONFIG_LIMITS.challengeSeconds.max,
    ),
    aiModels,
  };
}

/** Three valid bases: the defaults, a mode 'ai' table, and a mode 'humans' table. */
const BASES: GameConfig[] = [
  deepFreeze({ ...DEFAULT_CONFIG, aiModels: [] }),
  deepFreeze({
    ...DEFAULT_CONFIG,
    infiltratorSide: 'ai',
    humanCount: 6,
    aiCount: 2,
    enableGuardian: false,
    aiModels: ['model-a', 'model-b'],
  }),
  deepFreeze({
    ...DEFAULT_CONFIG,
    infiltratorSide: 'humans',
    humanCount: 2,
    aiCount: 6,
    startWithDay: false,
    blackoutRounds: 4,
    aiModels: [],
  }),
];

const scalarArb = fc.oneof(
  fc.integer({ min: -200, max: 300 }),
  fc.constantFrom<unknown>(
    NaN,
    Infinity,
    -Infinity,
    2.5,
    -0.5,
    1e9,
    'ai',
    'humans',
    'bogus',
    '12',
    null,
    undefined,
    true,
    false,
  ),
  fc.string({ maxLength: 12 }),
);

const aiModelsArb = fc.array(
  fc.oneof(
    fc.string({ maxLength: 200 }),
    fc.string({ minLength: 81, maxLength: 200 }),
    fc.integer(),
    fc.constant(null),
    fc.constant(undefined),
  ),
  { maxLength: 20 },
);

const partialArb = fc.dictionary(
  fc.constantFrom(...CONFIG_KEYS, 'unknownKey', 'extra'),
  fc.oneof(scalarArb, aiModelsArb),
  { maxKeys: 20 },
);

describe('config merging (ENG-CFG-01..04)', () => {
  // Feature: 02-rules-engine, Property 7: Config merging
  it('ENG-CFG-01, ENG-CFG-02, ENG-CFG-03, ENG-CFG-04, ENG-TEST-10: merged settings match the oracle, stay inside the limits, and leave the inputs unchanged', () => {
    fc.assert(
      fc.property(partialArb, fc.constantFrom(...BASES), (rawPartial, base) => {
        const partial = deepFreeze(rawPartial);
        const partialBefore = JSON.stringify(partial);
        const baseBefore = JSON.stringify(base);

        const out = sanitizeConfig(partial, base);

        // Inputs unchanged.
        expect(JSON.stringify(partial)).toBe(partialBefore);
        expect(JSON.stringify(base)).toBe(baseBefore);

        // A new object and a new aiModels array.
        expect(out).not.toBe(base);
        expect(out).not.toBe(partial);
        expect(out.aiModels).not.toBe(base.aiModels);
        const requestedModels = own(partial, 'aiModels');
        if (Array.isArray(requestedModels)) {
          expect(out.aiModels).not.toBe(requestedModels);
        }

        // Only the known keys appear.
        expect(Object.keys(out).sort()).toEqual([...CONFIG_KEYS].sort());

        // Every number is an integer inside its limit.
        for (const key of NUMERIC_KEYS) {
          const value = out[key];
          expect(Number.isInteger(value)).toBe(true);
          expect(value).toBeGreaterThanOrEqual(CONFIG_LIMITS[key].min);
          expect(value).toBeLessThanOrEqual(CONFIG_LIMITS[key].max);
        }
        const sideRange = CONFIG_LIMITS.humanCount.bySide[out.infiltratorSide];
        expect(out.humanCount).toBeGreaterThanOrEqual(sideRange.min);
        expect(out.humanCount).toBeLessThanOrEqual(sideRange.max);
        expect(['ai', 'humans']).toContain(out.infiltratorSide);

        // Booleans are real booleans.
        for (const key of BOOLEAN_KEYS) {
          expect(typeof out[key]).toBe('boolean');
        }

        // aiModels: at most 12 strings, each at most 80 characters.
        expect(out.aiModels.length).toBeLessThanOrEqual(12);
        for (const entry of out.aiModels) {
          expect(typeof entry).toBe('string');
          expect(entry.length).toBeLessThanOrEqual(80);
        }

        // Matches the rules-written oracle exactly.
        expect(out).toEqual(configOracle(partial, base));

        // Idempotent: merging the output into itself returns the same settings.
        expect(sanitizeConfig(out, out)).toEqual(out);
      }),
      runs(3409),
    );
  });

  it.each([
    // [humanCount, expected aiCount] in mode 'ai' when the side is unchanged from the default 'ai'
    [3, 1],
    [6, 2],
    [10, 3],
  ])('ENG-CFG-03, ENG-TEST-08: mode ai with %i humans gives %i AI', (humanCount, aiCount) => {
    expect(sanitizeConfig({ humanCount }, DEFAULT_CONFIG).aiCount).toBe(aiCount);
  });

  it.each([
    // [humanCount, expected aiCount] in mode 'humans'; the side change triggers the suggestion
    [1, 3],
    [2, 6],
    [5, 11],
  ])('ENG-CFG-03, ENG-TEST-08: mode humans with %i humans gives %i AI', (humanCount, aiCount) => {
    expect(sanitizeConfig({ infiltratorSide: 'humans', humanCount }, DEFAULT_CONFIG).aiCount).toBe(aiCount);
  });

  it('ENG-CFG-03, ENG-TEST-08: an explicit aiCount is kept, and an unchanged table keeps the base aiCount', () => {
    // An explicit aiCount wins over the suggestion (the suggestion for 3 humans is 1).
    expect(sanitizeConfig({ humanCount: 3, aiCount: 5 }, DEFAULT_CONFIG).aiCount).toBe(5);
    // humanCount and side unchanged from the base (4 humans, mode 'ai'): the base aiCount 2 stays, not the suggestion 1.
    expect(sanitizeConfig({ humanCount: 4 }, { ...DEFAULT_CONFIG, humanCount: 4, aiCount: 2 }).aiCount).toBe(2);
    // An explicit aiCount is clamped to 12.
    expect(sanitizeConfig({ aiCount: 99 }, DEFAULT_CONFIG).aiCount).toBe(12);
  });

  it('ENG-CFG-01, ENG-CFG-02, ENG-TEST-08: missing or non-finite numbers keep the base, and humanCount clamps per side', () => {
    expect(sanitizeConfig({ turnSeconds: Number.NaN }, DEFAULT_CONFIG).turnSeconds).toBe(DEFAULT_CONFIG.turnSeconds);
    expect(sanitizeConfig({ turnSeconds: Infinity }, DEFAULT_CONFIG).turnSeconds).toBe(DEFAULT_CONFIG.turnSeconds);
    expect(sanitizeConfig({ turnSeconds: '45' }, DEFAULT_CONFIG).turnSeconds).toBe(DEFAULT_CONFIG.turnSeconds);
    // A non-boolean keeps the base boolean.
    expect(sanitizeConfig({ startWithDay: 'yes' }, DEFAULT_CONFIG).startWithDay).toBe(true);
    // Mode 'humans' allows 1 to 7 humans, so 12 becomes 7; mode 'ai' allows 3 to 15, so 2 becomes 3.
    expect(sanitizeConfig({ infiltratorSide: 'humans', humanCount: 12 }, DEFAULT_CONFIG).humanCount).toBe(7);
    expect(sanitizeConfig({ humanCount: 2 }, DEFAULT_CONFIG).humanCount).toBe(3);
    // An unknown side keeps the base side.
    expect(sanitizeConfig({ infiltratorSide: 'robots' }, DEFAULT_CONFIG).infiltratorSide).toBe('ai');
  });
});
