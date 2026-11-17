import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  buildGameOver,
  buildWelcome,
  projectLobby,
  projectPrivateState,
  projectPublicState,
} from '../../src/server/projection.js';
import { PrivateStateSchema, PublicStateSchema } from '../../src/shared/schemas.js';
import {
  PHASES,
  type LobbySnapshot,
  type Phase,
  type PrivateState,
  type PublicState,
  type Role,
  type TableSnapshot,
} from '../../src/shared/protocol.js';
import { mulberry32 } from '../../src/shared/random.js';
import {
  FIXTURE_CLOCK_MS,
  arbTableSnapshot,
  buildLobby,
  buildTable,
  withPhase,
  withWinner,
  type Rng,
} from '../helpers/snapshots.js';

const NOW = 1_700_000_050_000;
const UNKNOWN_HUMAN_ID = '00000000-0000-4000-8000-0000000000ff';
const RUNS = 200;
const JUNK = 'junk-value';

// ---------------------------------------------------------------------------
// Test-local helpers. Nothing here is a fixture for other tests.
// ---------------------------------------------------------------------------

/** Every human id at the table, plus one id that has no seat. */
function recipientIds(snapshot: TableSnapshot): string[] {
  const humanIds = snapshot.seats.flatMap((seat) => (seat.humanId === null ? [] : [seat.humanId]));
  return [...humanIds, UNKNOWN_HUMAN_ID];
}

/** The public state and the private state of every recipient, in a fixed order. */
function projectAll(snapshot: TableSnapshot): unknown[] {
  return [
    projectPublicState(snapshot, NOW),
    ...recipientIds(snapshot).map((id) => projectPrivateState(snapshot, id)),
  ];
}

/** Every object and array reachable from `value`. */
function refsOf(value: unknown, out: Set<object> = new Set<object>()): Set<object> {
  if (value === null || typeof value !== 'object' || out.has(value)) {
    return out;
  }
  out.add(value);
  for (const child of Object.values(value)) {
    refsOf(child, out);
  }
  return out;
}

/** The references that two sets have in common. */
function sharedRefs(a: Set<object>, b: Set<object>): object[] {
  return [...a].filter((ref) => b.has(ref));
}

/**
 * Mutates every nested array and object in place. Arrays get junk pushed in and their primitives
 * overwritten. Objects get their primitives overwritten, some keys deleted, and a junk key added.
 * Nested containers are visited before the junk is added, so the walk ends.
 */
function mutateEverything(value: unknown, rng: Rng): void {
  if (value === null || typeof value !== 'object') {
    return;
  }
  if (Array.isArray(value)) {
    const items = value as unknown[];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item !== null && typeof item === 'object') {
        mutateEverything(item, rng);
      } else {
        items[i] = rng() < 0.5 ? -1 : JUNK;
      }
    }
    items.push(JUNK, { junk: JUNK }, [JUNK]);
    return;
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    const child = record[key];
    if (child !== null && typeof child === 'object') {
      mutateEverything(child, rng);
    } else {
      record[key] = JUNK;
    }
    if (rng() < 0.3) {
      delete record[key];
    }
  }
  record.junkKey = JUNK;
}

/** Shuffles in place with Fisher-Yates and a seeded stream. Returns the same array. */
function shuffleInPlace<T>(items: T[], rng: Rng): T[] {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = items[i] as T;
    items[i] = items[j] as T;
    items[j] = tmp;
  }
  return items;
}

function isAscending(values: readonly number[]): boolean {
  return values.every((value, i) => i === 0 || (values[i - 1] as number) < value);
}

// ---------------------------------------------------------------------------
// Property 10: Projections are pure and alias-free
// ---------------------------------------------------------------------------

// Feature: 01-contracts, Property 10: Projections are pure and alias-free

describe('Property 10: projections are pure and alias-free', () => {
  it('CON-SNAP-02, CON-SNAP-04, CON-PUB-09, CON-PRIV-09: table projections are pure, JSON-safe, alias-free, and survive mutation', () => {
    const rng = mulberry32(1010);
    fc.assert(
      fc.property(arbTableSnapshot, (snapshot) => {
        const inputBefore = structuredClone(snapshot);
        const inputRefs = refsOf(snapshot);
        const outputs = projectAll(snapshot);

        // The input is not modified by projecting (CON-SNAP-02).
        expect(snapshot).toStrictEqual(inputBefore);

        // Deep copy taken right after projecting, to compare after the mutation.
        const copies = structuredClone(outputs);

        // JSON round trip keeps every value, and no undefined-valued key appears (CON-SNAP-04).
        for (const output of outputs) {
          expect(JSON.parse(JSON.stringify(output))).toStrictEqual(output);
        }

        // Equal inputs and equal serverNow give deep-equal outputs (CON-SNAP-04, CON-PUB-09).
        expect(projectAll(structuredClone(snapshot))).toStrictEqual(outputs);
        expect(projectAll(snapshot)).toStrictEqual(outputs);

        // No output shares an object or array with the input or with another recipient's output.
        const outputRefs = outputs.map((output) => refsOf(output));
        for (const [i, refs] of outputRefs.entries()) {
          expect(sharedRefs(refs, inputRefs)).toStrictEqual([]);
          for (const [j, other] of outputRefs.entries()) {
            if (j > i) {
              expect(sharedRefs(refs, other)).toStrictEqual([]);
            }
          }
        }

        // Mutating every nested value of the snapshot leaves the earlier outputs unchanged.
        mutateEverything(snapshot, rng);
        expect(outputs).toStrictEqual(copies);
      }),
      { numRuns: RUNS, seed: 1010 },
    );
  }, 120_000);

  it('CON-SNAP-02, CON-EVT-06: buildGameOver is pure and alias-free in game_over', () => {
    const rng = mulberry32(1011);
    fc.assert(
      fc.property(arbTableSnapshot, (snapshot) => {
        const over = withPhase(withWinner(snapshot, snapshot.winner ?? 'hunter'), 'game_over');
        const before = structuredClone(over);
        const inputRefs = refsOf(over);
        const first = buildGameOver(over);

        expect(over).toStrictEqual(before);
        expect(JSON.parse(JSON.stringify(first))).toStrictEqual(first);
        expect(buildGameOver(structuredClone(over))).toStrictEqual(first);
        expect(buildGameOver(over)).toStrictEqual(first);
        expect(sharedRefs(refsOf(first), inputRefs)).toStrictEqual([]);

        const copy = structuredClone(first);
        mutateEverything(over, rng);
        expect(first).toStrictEqual(copy);
      }),
      { numRuns: RUNS, seed: 1011 },
    );
  }, 120_000);

  it('CON-SNAP-02, CON-SNAP-04, CON-EVT-01, CON-EVT-02: lobby projections and welcomes are pure and alias-free', () => {
    const rng = mulberry32(1012);
    const arbLobby: fc.Arbitrary<LobbySnapshot> = fc
      .record({
        count: fc.integer({ min: 1, max: 16 }),
        host: fc.nat(),
        seed: fc.integer({ min: 1, max: 2_147_483_647 }),
        live: fc.boolean(),
      })
      .map((r) =>
        buildLobby({
          members: Array.from({ length: r.count }, (_, i) => ({
            name: `Player ${i + 1}`,
            connected: i % 2 === 0,
          })),
          host: r.host % r.count,
          seed: r.seed,
          llmMode: r.live ? 'live' : 'mock',
        }),
      );
    fc.assert(
      fc.property(arbLobby, (lobby) => {
        const before = structuredClone(lobby);
        const inputRefs = refsOf(lobby);
        const build = () => [
          ...lobby.members.map((member) => projectLobby(lobby, member.id)),
          ...lobby.members.map((member) => buildWelcome(lobby, member.id)),
        ];
        const outputs = build();

        expect(lobby).toStrictEqual(before);
        for (const output of outputs) {
          expect(JSON.parse(JSON.stringify(output))).toStrictEqual(output);
        }
        expect(build()).toStrictEqual(outputs);
        expect(structuredClone(lobby)).toStrictEqual(before);

        const outputRefs = outputs.map((output) => refsOf(output));
        for (const refs of outputRefs) {
          expect(sharedRefs(refs, inputRefs)).toStrictEqual([]);
        }

        const copies = structuredClone(outputs);
        mutateEverything(lobby, rng);
        expect(outputs).toStrictEqual(copies);
      }),
      { numRuns: RUNS, seed: 1012 },
    );
  }, 120_000);

  it('CON-SNAP-02: contrast, a wrapper that returns the snapshot config object shares a reference and changes with the input', () => {
    const snapshot = buildTable({
      mode: 'ai',
      humans: 4,
      ais: 2,
      phase: 'day_result',
      seed: 3,
    });
    const leaky = { ...projectPublicState(snapshot, NOW), config: snapshot.config };
    expect(sharedRefs(refsOf(leaky), refsOf(snapshot))).not.toStrictEqual([]);

    const before = structuredClone(leaky);
    snapshot.config.humanCount = 99;
    expect(leaky).not.toStrictEqual(before);
    expect(leaky.config.humanCount).toBe(99);
  });
});

// ---------------------------------------------------------------------------
// Property 11: Game-end disclosure happens only in game_over, completely
// ---------------------------------------------------------------------------

// Feature: 01-contracts, Property 11: Game-end disclosure happens only in game_over, completely

describe('Property 11: game-end disclosure happens only in game_over, completely', () => {
  it('CON-PUB-02, CON-PUB-03, CON-PUB-11, CON-EVT-06: no disclosure outside game_over, decided winner or not', () => {
    fc.assert(
      fc.property(arbTableSnapshot, (snapshot) => {
        for (const phase of PHASES) {
          if (phase === 'game_over') {
            continue;
          }
          for (const winner of ['hunter', 'infiltrator'] as const) {
            const snap = withPhase(withWinner(snapshot, winner), phase);
            const pub = projectPublicState(snap, NOW);
            expect({ phase, winner: pub.winner }).toStrictEqual({ phase, winner: null });
            expect({ phase, roles: pub.players.map((p) => p.revealedRole) }).toStrictEqual({
              phase,
              roles: Array<null>(snap.seats.length).fill(null),
            });
            expect({ phase, finalPlayers: pub.finalPlayers }).toStrictEqual({ phase, finalPlayers: [] });
            expect(() => buildGameOver(snap)).toThrow(RangeError);
          }
        }
      }),
      { numRuns: RUNS, seed: 1101 },
    );
  }, 120_000);

  it('CON-PUB-03, CON-EVT-06: in game_over the public winner, roles, and final players come from the seats', () => {
    fc.assert(
      fc.property(arbTableSnapshot, (snapshot) => {
        const over = withPhase(snapshot, 'game_over');
        const seatsInOrder = [...over.seats].sort((a, b) => a.seat - b.seat);
        const pub = projectPublicState(over, NOW);

        // The snapshot's winner, not a value the projection computed.
        expect(pub.winner).toBe(over.winner);

        // One final entry per seat, in seat order, with that seat's role, kind and survival.
        expect((pub.finalPlayers ?? []).map((f) => f.seat)).toStrictEqual(seatsInOrder.map((s) => s.seat));
        expect(pub.finalPlayers).toStrictEqual(
          seatsInOrder.map((s) => ({
            seat: s.seat,
            codename: s.codename,
            role: s.role,
            isAI: s.isAI,
            alive: s.alive,
          })),
        );

        // Every player's revealed role equals the seat's role.
        expect(pub.players.map((p) => p.seat)).toStrictEqual(seatsInOrder.map((s) => s.seat));
        expect(pub.players.map((p) => p.revealedRole)).toStrictEqual(seatsInOrder.map((s) => s.role));

        if (over.winner === null) {
          expect(() => buildGameOver(over)).toThrow(RangeError);
          return;
        }
        const message = buildGameOver(over);
        expect(message.t).toBe('game_over');
        expect(message.winner).toBe(pub.winner);
        expect(message.players).toStrictEqual(pub.finalPlayers);
      }),
      { numRuns: RUNS, seed: 1102 },
    );
  }, 120_000);

  it('CON-PUB-02, CON-PUB-03: contrast, the same snapshot discloses in game_over and not in day_result', () => {
    const snapshot = buildTable({ mode: 'humans', humans: 2, ais: 4, phase: 'day_result', seed: 5, winner: 'infiltrator' });
    const hidden = projectPublicState(withWinner(snapshot, 'infiltrator'), NOW);
    const shown = projectPublicState(withPhase(withWinner(snapshot, 'infiltrator'), 'game_over'), NOW);
    expect(hidden.winner).toBeNull();
    expect(shown.winner).toBe('infiltrator');
    expect(shown.finalPlayers).toHaveLength(6);
  });
});

// ---------------------------------------------------------------------------
// Property 12: Phase gates hold
// ---------------------------------------------------------------------------

// Feature: 01-contracts, Property 12: Phase gates hold

/**
 * Gate table for the public state, written from build/04 section 4 and CON-PUB-04. Each row lists
 * the phases where the field may hold a value. `accuseWhenRevealed` opens day_accuse only after
 * the accusation reveal (CON-PUB-06). Values are the empty values of the field.
 */
interface PublicGate {
  field: keyof PublicState;
  empty: unknown;
  phases: readonly Phase[];
  accuseWhenRevealed?: boolean;
}

const SPEAKING: readonly Phase[] = ['day_discussion', 'day_trial'];
const PUBLIC_GATES: readonly PublicGate[] = [
  { field: 'statusVote', empty: null, phases: ['day_status_vote'] },
  { field: 'icebreaker', empty: null, phases: ['day_discussion'] },
  { field: 'challenge', empty: null, phases: ['day_discussion'] },
  { field: 'challengesUsed', empty: [], phases: ['day_discussion'] },
  { field: 'currentSpeakerSeat', empty: null, phases: SPEAKING },
  { field: 'turnEndsAt', empty: null, phases: SPEAKING },
  { field: 'upcomingSpeakers', empty: [], phases: SPEAKING },
  { field: 'lastReveal', empty: null, phases: SPEAKING },
  { field: 'reviewing', empty: false, phases: SPEAKING },
  { field: 'blackoutRound', empty: 0, phases: ['blackout'] },
  { field: 'voteCandidateSeat', empty: null, phases: ['day_vote'] },
  { field: 'handsUp', empty: false, phases: ['day_vote'] },
  { field: 'hands', empty: [], phases: ['day_vote', 'day_result'] },
  { field: 'accusationsRevealed', empty: false, phases: ['day_accuse'] },
  {
    field: 'suspects',
    empty: [],
    phases: ['day_trial', 'day_vote', 'day_result'],
    accuseWhenRevealed: true,
  },
  {
    field: 'accusationResult',
    empty: null,
    phases: ['day_discussion', 'day_trial', 'day_vote', 'day_result', 'game_over'],
    accuseWhenRevealed: true,
  },
  { field: 'voteResult', empty: null, phases: ['day_result', 'game_over'] },
  { field: 'winner', empty: null, phases: ['game_over'] },
  { field: 'finalPlayers', empty: [], phases: ['game_over'] },
];

/**
 * Gate table for the private state, written from CON-PRIV-03..07. `roles`, when present, limits the
 * field to recipients of those roles. A field with no roles and a phase list is gated by phase
 * alone. Only the empty side of each gate is checked here, because the filled side needs data
 * that the random snapshot does not promise. The filled side is checked by literal tests in
 * private-projection.test.ts.
 */
interface PrivateGate {
  field: keyof PrivateState;
  empty: unknown;
  phases: readonly Phase[];
  roles?: readonly Role[];
}

const ALL_PHASES: readonly Phase[] = PHASES;
const PRIVATE_GATES: readonly PrivateGate[] = [
  { field: 'partnerCount', empty: 0, phases: ALL_PHASES, roles: ['infiltrator'] },
  { field: 'isMastermind', empty: false, phases: ALL_PHASES, roles: ['infiltrator'] },
  { field: 'blackoutPartners', empty: [], phases: ['blackout'], roles: ['infiltrator'] },
  { field: 'blackoutMastermindSeat', empty: null, phases: ['blackout'], roles: ['infiltrator'] },
  { field: 'blackoutSignals', empty: [], phases: ['blackout'], roles: ['infiltrator'] },
  { field: 'examinations', empty: [], phases: ALL_PHASES, roles: ['examiner'] },
  { field: 'submitted', empty: false, phases: SPEAKING },
  { field: 'sentText', empty: null, phases: SPEAKING },
  { field: 'yourAccusations', empty: [], phases: ['day_accuse'] },
  { field: 'yourVote', empty: null, phases: ['day_vote', 'day_result'] },
  { field: 'statusVoteRaised', empty: false, phases: ['day_status_vote'] },
  { field: 'blackoutTarget', empty: null, phases: ['blackout'] },
  { field: 'challengeRaised', empty: false, phases: ['day_discussion'] },
  { field: 'challengeChoice', empty: null, phases: ['day_discussion'] },
  {
    field: 'canAct',
    empty: false,
    phases: ['day_discussion', 'day_accuse', 'day_trial', 'day_vote', 'day_status_vote', 'blackout'],
  },
];

/**
 * Fills every gated field with non-empty data, so a leak would show. Seats 0 and 1 exist at every
 * table (MIN_PLAYERS is 4). The accusation reveal flag keeps the snapshot's own random value.
 */
function fillGated(snapshot: TableSnapshot): TableSnapshot {
  const living = snapshot.seats.length;
  const next = structuredClone(snapshot);
  next.statusVote = {
    raisedSeats: [1, 0],
    eligible: living,
    required: Math.floor(living / 2) + 1,
    open: true,
    resolved: false,
    approved: null,
  };
  next.turn = { speakerSeat: 0, endsAt: FIXTURE_CLOCK_MS + 60_000, open: true, pendingText: 'PENDING-P12', sentText: 'PENDING-P12' };
  next.upcomingSpeakers = [1, 2];
  next.lastReveal = { seat: 1, text: 'REVEAL-P12', blocked: false, passed: false, pointAt: null, at: FIXTURE_CLOCK_MS };
  next.reviewing = true;
  next.blackoutRound = 2;
  next.icebreaker = { question: 'ICEBREAKER-P12' };
  next.challengesUsed = [1, 0];
  next.challenge = {
    stage: 'grant',
    holderSeat: 0,
    raisedSeats: [1, 0],
    challengerSeat: 1,
    endsAt: FIXTURE_CLOCK_MS + 30_000,
    holderChoice: 'keep',
  };
  next.earlyChallengeHands = [1];
  next.accusationResult = {
    tallies: [{ seat: 0, accusers: [1], eligible: living, onTrial: true }],
    suspects: [0],
  };
  next.suspects = [0];
  next.vote = {
    candidateSeat: 0,
    hands: [{ seat: 0, voters: [1, 0] }],
    handsUp: true,
    ballots: [{ voterSeat: 1, targetSeat: 0 }],
    result: { votes: [{ voterSeat: 1, targetSeat: 0 }], eliminatedSeat: 0, tie: false },
  };
  next.winner = 'hunter';
  return next;
}

/** Shuffles seat order and every list the projection must sort, so the test checks sorting. */
function shuffleOrders(snapshot: TableSnapshot, rng: Rng): TableSnapshot {
  const next = structuredClone(snapshot);
  shuffleInPlace(next.seats, rng);
  if (next.statusVote !== null) {
    shuffleInPlace(next.statusVote.raisedSeats, rng);
  }
  shuffleInPlace(next.challengesUsed, rng);
  shuffleInPlace(next.suspects, rng);
  if (next.challenge !== null) {
    shuffleInPlace(next.challenge.raisedSeats, rng);
  }
  for (const hand of next.vote.hands) {
    shuffleInPlace(hand.voters, rng);
  }
  return next;
}

/**
 * Moves the filled snapshot into a phase. The engine holds a speaking turn only in day_discussion
 * and day_trial, so the turn is cleared elsewhere. `submitted` and `sentText` depend on the turn
 * alone (design: `turn.open && turn.speakerSeat === s`), so an open turn outside those phases
 * would be an unreachable state, not a gate case.
 */
function inPhase(filled: TableSnapshot, phase: Phase): TableSnapshot {
  const snap = withPhase(filled, phase);
  if (!SPEAKING.includes(phase)) {
    snap.turn = null;
  }
  return snap;
}

function publicGateOpen(gate: PublicGate, snapshot: TableSnapshot): boolean {
  if (gate.phases.includes(snapshot.phase)) {
    return true;
  }
  return gate.accuseWhenRevealed === true && snapshot.phase === 'day_accuse' && snapshot.accusationsRevealed;
}

function privateGateOpen(gate: PrivateGate, phase: Phase, role: Role | null): boolean {
  const roleOk = gate.roles === undefined || (role !== null && gate.roles.includes(role));
  return roleOk && gate.phases.includes(phase);
}

describe('Property 12: phase gates hold', () => {
  it('CON-PUB-01, CON-PUB-04, CON-PUB-08: every public field outside its gate is empty, in every phase, and every output passes the schema', () => {
    fc.assert(
      fc.property(arbTableSnapshot, fc.integer({ min: 1, max: 2_147_483_647 }), (raw, seed) => {
        const filled = shuffleOrders(fillGated(raw), mulberry32(seed));
        const living = filled.seats.map((s) => s.seat);
        for (const phase of PHASES) {
          const snap = inPhase(filled, phase);
          const pub = projectPublicState(snap, NOW);
          expect(pub.phase).toBe(phase);

          for (const gate of PUBLIC_GATES) {
            if (!publicGateOpen(gate, snap)) {
              expect({ phase, field: gate.field, value: pub[gate.field] }).toStrictEqual({
                phase,
                field: gate.field,
                value: gate.empty,
              });
            }
          }
          if (phase !== 'game_over') {
            expect({ phase, revealed: pub.players.map((p) => p.revealedRole) }).toStrictEqual({
              phase,
              revealed: Array<null>(living.length).fill(null),
            });
          }

          // CON-PUB-08: players in seat order, and the sorted lists ascending.
          expect(pub.players.map((p) => p.seat)).toStrictEqual([...living].sort((a, b) => a - b));
          if (pub.statusVote !== null) {
            expect(isAscending(pub.statusVote.hands)).toBe(true);
          }
          expect(isAscending(pub.challengesUsed)).toBe(true);
          expect(isAscending(pub.suspects)).toBe(true);
          for (const hand of pub.hands) {
            expect(isAscending(hand.voters)).toBe(true);
          }

          expect(PublicStateSchema.safeParse(pub).success).toBe(true);
        }
      }),
      { numRuns: RUNS, seed: 1201 },
    );
  }, 120_000);

  it('CON-PRIV-01, CON-PRIV-03..07: every private field outside its gate is empty for every human and a seatless id, in every phase', () => {
    fc.assert(
      fc.property(arbTableSnapshot, fc.integer({ min: 1, max: 2_147_483_647 }), (raw, seed) => {
        const filled = shuffleOrders(fillGated(raw), mulberry32(seed));
        for (const phase of PHASES) {
          const snap = inPhase(filled, phase);
          const recipients: { who: string; role: Role | null; id: string }[] = [
            ...snap.seats.flatMap((seat) =>
              seat.humanId === null ? [] : [{ who: `seat ${seat.seat}`, role: seat.role, id: seat.humanId }],
            ),
            { who: 'seatless', role: null, id: UNKNOWN_HUMAN_ID },
          ];
          for (const recipient of recipients) {
            const priv = projectPrivateState(snap, recipient.id);
            for (const gate of PRIVATE_GATES) {
              if (!privateGateOpen(gate, phase, recipient.role)) {
                expect({ who: recipient.who, phase, field: gate.field, value: priv[gate.field] }).toStrictEqual({
                  who: recipient.who,
                  phase,
                  field: gate.field,
                  value: gate.empty,
                });
              }
            }
            expect(PrivateStateSchema.safeParse(priv).success).toBe(true);
          }
        }
      }),
      { numRuns: RUNS, seed: 1202 },
    );
  }, 120_000);

  it('CON-PUB-04, CON-PUB-01: contrast, a wrapper that leaks statusVote into day_result is caught by its gate row, and an extra key is refused', () => {
    const snapshot = withPhase(
      fillGated(buildTable({ mode: 'ai', humans: 4, ais: 2, phase: 'day_result', seed: 9 })),
      'day_result',
    );
    const pub = projectPublicState(snapshot, NOW);
    const gate = PUBLIC_GATES.find((row) => row.field === 'statusVote');
    expect(gate).toBeDefined();
    expect(publicGateOpen(gate as PublicGate, snapshot)).toBe(false);
    expect(pub.statusVote).toStrictEqual(gate?.empty);

    const leaked = { ...pub, statusVote: { hands: [1], eligible: 6, required: 4, resolved: false, approved: null } };
    expect(leaked.statusVote).not.toStrictEqual(gate?.empty);
    expect(PublicStateSchema.safeParse({ ...pub, extra: 1 }).success).toBe(false);
  });
});
