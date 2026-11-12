import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  PHASES,
  validateTable,
  type InfiltratorSide,
  type Phase,
  type Role,
  type TableSnapshot,
} from '../../src/shared/protocol.js';
import {
  FIXTURE_CLOCK_MS,
  arbTableOptions,
  arbTableSnapshot,
  buildLobby,
  buildTable,
  withAccusationMarks,
  withAccusationsRevealed,
  withBallots,
  withBlackoutPicks,
  withChallenge,
  withChallengeHands,
  withEliminated,
  withExaminations,
  withHolderChoice,
  withLastReveal,
  withMastermind,
  withPendingText,
  withPhase,
  withPowerTargets,
  withWinner,
  type BuildTableOptions,
} from '../helpers/snapshots.js';
import {
  PRIVATE_PAIR_GENERATORS,
  PUBLIC_PAIR_GENERATORS,
  privateObservation,
  publicObservation,
} from '../helpers/observations.js';

// Layouts used by the literal rows. Roles are fixed per seat so the expected values below can be
// read from this table instead of from the seeded shuffle.
//   Mode 'ai', 4 humans and 2 AI: seats 1 and 5 are AI Infiltrators, all other seats are human.
const AI_LAYOUT: Role[] = ['hunter', 'infiltrator', 'guardian', 'examiner', 'hunter', 'infiltrator'];
//   Mode 'humans', 2 humans and 3 AI: seats 0 and 2 are human Infiltrators, seats 1, 3 and 4 are AI.
const HUMAN_LAYOUT: Role[] = ['infiltrator', 'hunter', 'infiltrator', 'guardian', 'hunter'];

const SEED = 20260101;
const RUNS = 100;
const PROPERTY_SEED = 4242;

function table(
  mode: InfiltratorSide,
  phase: Phase,
  layout: Role[],
  extra: Partial<BuildTableOptions> = {},
): TableSnapshot {
  const humans = layout.filter((r) => (mode === 'ai' ? r !== 'infiltrator' : r === 'infiltrator')).length;
  const ais = layout.length - humans;
  return buildTable({ mode, humans, ais, phase, seed: SEED, layout, ...extra });
}

function humanIdAt(snapshot: TableSnapshot, seat: number): string {
  const id = snapshot.seats[seat]?.humanId;
  if (!id) {
    throw new Error(`seat ${seat} is not a human seat in this fixture`);
  }
  return id;
}

/** Stage 'call' challenge with raised and early hands set explicitly. */
function callStage(snapshot: TableSnapshot, holderSeat: number, raised: number[], early: number[]): TableSnapshot {
  const withLive = withChallenge(snapshot, {
    stage: 'call',
    holderSeat,
    raisedSeats: [],
    challengerSeat: null,
    endsAt: FIXTURE_CLOCK_MS + 6_000,
    holderChoice: null,
  });
  return withChallengeHands(withLive, raised, early);
}

function grantStage(snapshot: TableSnapshot, holderSeat: number, raised: number[]): TableSnapshot {
  return withChallenge(snapshot, {
    stage: 'grant',
    holderSeat,
    raisedSeats: raised,
    challengerSeat: raised[0] ?? null,
    endsAt: FIXTURE_CLOCK_MS + 6_000,
    holderChoice: null,
  });
}

// ---------------------------------------------------------------------------
// Literal observation rows (CON-TEST-03, CON-TEST-04). Expected values are typed from build/04
// sections 4 and 5 and the layouts above.
// ---------------------------------------------------------------------------

describe('CON-TEST-03: literal Authorized_Observation rows', () => {
  it('CON-TEST-03: mode humans, blackout: the Mastermind sees its partner, shared picks, and Mastermind seat', () => {
    const snapshot = withBlackoutPicks(
      withPowerTargets(table('humans', 'blackout', HUMAN_LAYOUT), [{ seat: 3, targetSeat: 1 }]),
      [
        { fromSeat: 0, targetSeat: 4 },
        { fromSeat: 2, targetSeat: 3 },
      ],
    );
    const { public: pub, own } = privateObservation(snapshot, humanIdAt(snapshot, 0));
    expect(own).toMatchObject({
      seat: 0,
      role: 'infiltrator',
      partnerCount: 1,
      isMastermind: true,
      blackoutPartners: [2],
      blackoutMastermindSeat: 0,
      blackoutTarget: 4,
      canAct: true,
    });
    expect(own?.blackoutSignals.map((s) => [s.fromSeat, s.targetSeat])).toEqual([[2, 3]]);
    expect(pub.gameOver).toBeNull();
    expect(pub.players[0]).not.toHaveProperty('role');
  });

  it('CON-TEST-03: mode humans, blackout: the other Infiltrator is not the Mastermind and sees the same shared data', () => {
    const snapshot = withBlackoutPicks(
      withPowerTargets(table('humans', 'blackout', HUMAN_LAYOUT), [{ seat: 3, targetSeat: 1 }]),
      [
        { fromSeat: 0, targetSeat: 4 },
        { fromSeat: 2, targetSeat: 3 },
      ],
    );
    const { own } = privateObservation(snapshot, humanIdAt(snapshot, 2));
    expect(own).toMatchObject({
      seat: 2,
      partnerCount: 1,
      isMastermind: false,
      blackoutPartners: [0],
      blackoutMastermindSeat: 0,
      blackoutTarget: 3,
    });
    expect(own?.blackoutSignals.map((s) => [s.fromSeat, s.targetSeat])).toEqual([[0, 4]]);
  });

  it('CON-TEST-03: mode ai, day_accuse before the reveal: marks stay private and no result is public', () => {
    const snapshot = withAccusationMarks(table('ai', 'day_accuse', AI_LAYOUT), [
      { accuserSeat: 0, targetSeat: 1 },
      { accuserSeat: 3, targetSeat: 5 },
      { accuserSeat: 4, targetSeat: 1 },
    ]);
    const accuser = privateObservation(snapshot, humanIdAt(snapshot, 0));
    expect(accuser.public).toMatchObject({
      phase: 'day_accuse',
      accusationsRevealed: false,
      accusationResult: null,
      suspects: [],
    });
    expect(accuser.own).toMatchObject({ seat: 0, role: 'hunter', yourAccusations: [1], canAct: true });
    expect(privateObservation(snapshot, humanIdAt(snapshot, 3)).own).toMatchObject({
      role: 'examiner',
      yourAccusations: [5],
    });
    expect(privateObservation(snapshot, humanIdAt(snapshot, 2)).own).toMatchObject({
      role: 'guardian',
      yourAccusations: [],
    });
  });

  it('CON-TEST-03: mode ai, day_discussion call stage: raised hands are hidden from the public, early hands are private', () => {
    const snapshot = callStage(table('ai', 'day_discussion', AI_LAYOUT), 4, [2], [0]);
    expect(publicObservation(snapshot).challenge).toMatchObject({ stage: 'call', holderSeat: 4, hands: [] });
    expect(privateObservation(snapshot, humanIdAt(snapshot, 2)).own).toMatchObject({
      seat: 2,
      challengeRaised: true,
      challengeChoice: null,
    });
    expect(privateObservation(snapshot, humanIdAt(snapshot, 0)).own).toMatchObject({ challengeRaised: true });
    expect(privateObservation(snapshot, humanIdAt(snapshot, 3)).own).toMatchObject({ challengeRaised: false });
    expect(privateObservation(snapshot, humanIdAt(snapshot, 4)).own).toMatchObject({
      challengeRaised: false,
      challengeChoice: null,
    });
  });

  it('CON-TEST-03: mode ai, game_over: the winner, roles, and kinds are disclosed to everyone', () => {
    const snapshot = table('ai', 'game_over', AI_LAYOUT, { winner: 'infiltrator' });
    const { public: pub, own } = privateObservation(snapshot, humanIdAt(snapshot, 0));
    expect(pub.gameOver?.winner).toBe('infiltrator');
    expect(pub.gameOver?.roles).toEqual([
      { seat: 0, role: 'hunter' },
      { seat: 1, role: 'infiltrator' },
      { seat: 2, role: 'guardian' },
      { seat: 3, role: 'examiner' },
      { seat: 4, role: 'hunter' },
      { seat: 5, role: 'infiltrator' },
    ]);
    expect(pub.gameOver?.finalPlayers.map((p) => p.isAI)).toEqual([false, true, false, false, false, true]);
    expect(own).toMatchObject({ seat: 0, role: 'hunter', canAct: false });
  });

  it('CON-TEST-03: mode ai, lights_on with a decided winner: the winner stays hidden until game_over', () => {
    const snapshot = table('ai', 'lights_on', AI_LAYOUT, { winner: 'hunter' });
    expect(snapshot.winner).toBe('hunter');
    expect(publicObservation(snapshot).gameOver).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Pair generators (CON-TEST-04, CON-PUB-10, CON-PRIV-10). Each generator is checked by the
// oracle, first on fixtures where it applies, then on random snapshots.
// ---------------------------------------------------------------------------

interface PublicCase {
  name: keyof typeof PUBLIC_PAIR_GENERATORS;
  fixture: () => TableSnapshot;
}

const PUBLIC_CASES: PublicCase[] = [
  {
    name: 'accusation marks before the reveal',
    fixture: () => table('ai', 'day_accuse', AI_LAYOUT),
  },
  {
    name: 'ballots before the vote result exists',
    fixture: () => table('ai', 'day_vote', AI_LAYOUT),
  },
  {
    name: 'blackout picks',
    fixture: () => table('ai', 'blackout', AI_LAYOUT),
  },
  {
    name: 'power targets',
    fixture: () => table('ai', 'blackout', AI_LAYOUT),
  },
  {
    name: 'Mastermind seat among living Infiltrators',
    fixture: () => table('ai', 'day_discussion', AI_LAYOUT),
  },
  {
    name: 'pending text of the speaker',
    fixture: () => table('ai', 'day_discussion', AI_LAYOUT),
  },
  {
    name: 'call-stage challenge hands',
    fixture: () => callStage(table('ai', 'day_discussion', AI_LAYOUT), 4, [2], [0]),
  },
  {
    name: 'holder grant choice',
    fixture: () => grantStage(table('ai', 'day_discussion', AI_LAYOUT), 4, [2]),
  },
  {
    name: 'decided winner before game over',
    fixture: () => table('ai', 'day_result', AI_LAYOUT),
  },
  {
    name: 'hidden identity of two same-team seats',
    fixture: () => table('ai', 'day_result', AI_LAYOUT),
  },
];

interface PrivateCase {
  name: keyof typeof PRIVATE_PAIR_GENERATORS;
  recipientSeat: number;
  fixture: () => TableSnapshot;
}

const PRIVATE_CASES: PrivateCase[] = [
  {
    name: "other seats' marks before the reveal",
    recipientSeat: 0,
    fixture: () => table('ai', 'day_accuse', AI_LAYOUT),
  },
  {
    name: "other voters' ballots",
    recipientSeat: 0,
    fixture: () => table('ai', 'day_vote', AI_LAYOUT),
  },
  {
    name: 'blackout picks the recipient cannot see',
    recipientSeat: 0,
    fixture: () => table('ai', 'blackout', AI_LAYOUT),
  },
  {
    name: "other seats' power targets",
    recipientSeat: 0,
    fixture: () => table('ai', 'blackout', AI_LAYOUT),
  },
  {
    name: "other speakers' pending text",
    recipientSeat: 2,
    fixture: () => table('ai', 'day_discussion', AI_LAYOUT),
  },
  {
    name: "other seats' call-stage challenge hands",
    recipientSeat: 3,
    fixture: () => callStage(table('ai', 'day_discussion', AI_LAYOUT), 4, [2], [0]),
  },
  {
    name: "holder's grant choice when the recipient is not the holder",
    recipientSeat: 0,
    fixture: () => grantStage(table('ai', 'day_discussion', AI_LAYOUT), 4, [2]),
  },
  {
    name: "other examiner's results",
    recipientSeat: 0,
    fixture: () =>
      withExaminations(table('ai', 'day_status_vote', AI_LAYOUT), [
        { examinerSeat: 3, seat: 1, team: 'infiltrator', blackout: 1 },
      ]),
  },
  {
    name: 'identities of two other same-team seats',
    recipientSeat: 0,
    fixture: () => table('ai', 'day_result', AI_LAYOUT),
  },
  {
    name: 'Mastermind seat outside the blackout',
    recipientSeat: 0,
    fixture: () => table('ai', 'day_discussion', AI_LAYOUT),
  },
];

describe('CON-TEST-04: pair generators preserve the observation they hide from', () => {
  for (const { name, fixture } of PUBLIC_CASES) {
    it(`CON-TEST-04: ${name} keeps the public observation and changes a hidden field (fixture)`, () => {
      const snapshot = fixture();
      const pair = PUBLIC_PAIR_GENERATORS[name]?.(snapshot, SEED);
      expect(pair, 'the generator must apply to this fixture').not.toBeNull();
      if (!pair) return;
      expect(publicObservation(pair)).toEqual(publicObservation(snapshot));
      expect(JSON.stringify(pair)).not.toBe(JSON.stringify(snapshot));
    });
  }

  for (const { name, recipientSeat, fixture } of PRIVATE_CASES) {
    it(`CON-PRIV-10: ${name} keeps the recipient's observation and changes a hidden field (fixture)`, () => {
      const snapshot = fixture();
      const humanId = humanIdAt(snapshot, recipientSeat);
      const pair = PRIVATE_PAIR_GENERATORS[name]?.(snapshot, humanId, SEED);
      expect(pair, 'the generator must apply to this fixture').not.toBeNull();
      if (!pair) return;
      expect(publicObservation(pair)).toEqual(publicObservation(snapshot));
      expect(privateObservation(pair, humanId)).toEqual(privateObservation(snapshot, humanId));
      expect(JSON.stringify(pair)).not.toBe(JSON.stringify(snapshot));
    });
  }

  for (const [name, generate] of Object.entries(PUBLIC_PAIR_GENERATORS)) {
    it(`CON-PUB-10: ${name} keeps the public observation across random snapshots (property, ${RUNS} runs)`, () => {
      // Feature: 01-contracts, Property 8 companion: public pair generators preserve publicObservation
      fc.assert(
        fc.property(arbTableSnapshot, fc.integer({ min: 0, max: 2_147_483_647 }), (snapshot, seed) => {
          const pair = generate(snapshot, seed);
          if (pair !== null) {
            expect(publicObservation(pair)).toEqual(publicObservation(snapshot));
          }
        }),
        { numRuns: RUNS, seed: PROPERTY_SEED },
      );
    });
  }

  for (const [name, generate] of Object.entries(PRIVATE_PAIR_GENERATORS)) {
    it(`CON-PRIV-10: ${name} keeps each recipient's observation across random snapshots (property, ${RUNS} runs)`, () => {
      // Feature: 01-contracts, Property 9 companion: private pair generators preserve privateObservation
      fc.assert(
        fc.property(
          arbTableSnapshot,
          fc.nat(),
          fc.integer({ min: 0, max: 2_147_483_647 }),
          (snapshot, pick, seed) => {
            const humanIds = snapshot.seats.flatMap((s) => (s.humanId === null ? [] : [s.humanId]));
            const humanId = humanIds[pick % humanIds.length] as string;
            const pair = generate(snapshot, humanId, seed);
            if (pair !== null) {
              expect(publicObservation(pair)).toEqual(publicObservation(snapshot));
              expect(privateObservation(pair, humanId)).toEqual(privateObservation(snapshot, humanId));
            }
          },
        ),
        { numRuns: RUNS, seed: PROPERTY_SEED },
      );
    });
  }
});

// ---------------------------------------------------------------------------
// Contrasts (CON-TEST-07). A change that alters what a recipient may see must alter the observation.
// ---------------------------------------------------------------------------

describe('CON-TEST-07: changes that leak or alter authorized facts make the observation differ', () => {
  it('CON-TEST-07: killing one Infiltrator changes the other Infiltrator\'s partner count and public alive flag', () => {
    const before = table('humans', 'blackout', HUMAN_LAYOUT);
    const after = withEliminated(before, 2, 'vote');
    const me = humanIdAt(before, 0);
    expect(privateObservation(before, me).own?.partnerCount).toBe(1);
    expect(privateObservation(after, me).own?.partnerCount).toBe(0);
    expect(privateObservation(after, me)).not.toEqual(privateObservation(before, me));
    expect(publicObservation(after)).not.toEqual(publicObservation(before));
  });

  it('CON-TEST-07: moving the Mastermind seat changes isMastermind and the blackout Mastermind seat', () => {
    const before = table('humans', 'blackout', HUMAN_LAYOUT);
    const after = withMastermind(before, 2);
    expect(privateObservation(before, humanIdAt(before, 2)).own?.isMastermind).toBe(false);
    expect(privateObservation(after, humanIdAt(after, 2)).own?.isMastermind).toBe(true);
    expect(privateObservation(after, humanIdAt(after, 0)).own?.blackoutMastermindSeat).toBe(2);
    expect(privateObservation(before, humanIdAt(before, 0)).own?.blackoutMastermindSeat).toBe(0);
  });

  it('CON-TEST-07: revealing marks by flipping accusationsRevealed in day_accuse changes the public observation', () => {
    const before = table('ai', 'day_accuse', AI_LAYOUT);
    const after = withAccusationsRevealed(before, true);
    expect(publicObservation(before).accusationsRevealed).toBe(false);
    expect(publicObservation(after).accusationsRevealed).toBe(true);
    expect(publicObservation(after)).not.toEqual(publicObservation(before));
  });

  it('CON-TEST-07: a decided winner is hidden until game over, and setting game_over discloses it', () => {
    const decided = withWinner(table('ai', 'day_result', AI_LAYOUT), 'infiltrator');
    const before = publicObservation(decided);
    expect(before.gameOver).toBeNull();
    const over = withPhase(decided, 'game_over');
    expect(publicObservation(over).gameOver?.winner).toBe('infiltrator');
    expect(publicObservation(over)).not.toEqual(before);
  });

  it('CON-TEST-07: call-stage hands are hidden from the public and grant-stage hands are published', () => {
    const call = callStage(table('ai', 'day_discussion', AI_LAYOUT), 4, [2], []);
    const grant = withChallenge(call, { ...call.challenge!, stage: 'grant', raisedSeats: [2], challengerSeat: 2 });
    expect(publicObservation(call).challenge?.hands).toEqual([]);
    expect(publicObservation(grant).challenge?.hands).toEqual([2]);
  });

  it("CON-TEST-07: a recipient's own marks change that recipient's observation", () => {
    const before = withAccusationMarks(table('ai', 'day_accuse', AI_LAYOUT), [
      { accuserSeat: 0, targetSeat: 1 },
      { accuserSeat: 3, targetSeat: 1 },
    ]);
    const after = withAccusationMarks(before, [
      { accuserSeat: 0, targetSeat: 5 },
      { accuserSeat: 3, targetSeat: 1 },
    ]);
    expect(privateObservation(before, humanIdAt(before, 0)).own?.yourAccusations).toEqual([1]);
    expect(privateObservation(after, humanIdAt(after, 0)).own?.yourAccusations).toEqual([5]);
    expect(privateObservation(after, humanIdAt(after, 3))).toEqual(privateObservation(before, humanIdAt(before, 3)));
  });

  it("CON-TEST-07: a recipient's own ballot changes yourVote, and other ballots stay hidden before the result", () => {
    const ballots = [0, 1, 2, 3, 4, 5].map((voterSeat) => ({ voterSeat, targetSeat: 1 }));
    const before = withBallots(table('ai', 'day_vote', AI_LAYOUT), ballots);
    const after = withBallots(
      before,
      ballots.map((b) => (b.voterSeat === 0 ? { ...b, targetSeat: null } : { ...b })),
    );
    expect(privateObservation(before, humanIdAt(before, 0)).own?.yourVote).toBe(1);
    expect(privateObservation(after, humanIdAt(after, 0)).own?.yourVote).toBeNull();
    expect(publicObservation(after)).toEqual(publicObservation(before));
  });

  it('CON-TEST-07: a changed pending text reaches only the speaker', () => {
    const before = table('ai', 'day_discussion', AI_LAYOUT);
    const speaker = before.turn?.speakerSeat ?? 0;
    const after = withPendingText(before, 'A brand new message');
    const speakerHuman = humanIdAt(after, speaker);
    expect(privateObservation(after, speakerHuman).own?.sentText).toBe('A brand new message');
    const other = before.seats.find((s) => s.humanId !== null && s.seat !== speaker);
    expect(privateObservation(after, other?.humanId ?? '').own?.sentText ?? null).toBeNull();
  });

  it('CON-TEST-07: holder choice changes the holder\'s observation and nobody else\'s', () => {
    const before = grantStage(table('ai', 'day_discussion', AI_LAYOUT), 4, [2]);
    const after = withHolderChoice(before, 'keep');
    expect(privateObservation(after, humanIdAt(after, 4)).own?.challengeChoice).toBe('keep');
    expect(privateObservation(before, humanIdAt(before, 4)).own?.challengeChoice).toBeNull();
    expect(privateObservation(after, humanIdAt(after, 0))).toEqual(privateObservation(before, humanIdAt(before, 0)));
  });

  it('CON-TEST-07: a changed examiner result shows only to the Examiner', () => {
    const before = withExaminations(table('ai', 'day_status_vote', AI_LAYOUT), [
      { examinerSeat: 3, seat: 1, team: 'infiltrator', blackout: 1 },
    ]);
    const after = withExaminations(before, [{ examinerSeat: 3, seat: 0, team: 'hunter', blackout: 1 }]);
    expect(privateObservation(after, humanIdAt(after, 3))).not.toEqual(privateObservation(before, humanIdAt(before, 3)));
    expect(privateObservation(after, humanIdAt(after, 0))).toEqual(privateObservation(before, humanIdAt(before, 0)));
  });
});

// ---------------------------------------------------------------------------
// Fixture builder checks (CON-TEST-03, CON-TEST-04): determinism, coverage, refusals.
// ---------------------------------------------------------------------------

describe('CON-TEST-03: buildTable is deterministic and covers both modes and all phases', () => {
  const options: BuildTableOptions = { mode: 'ai', humans: 4, ais: 2, phase: 'day_vote', seed: 99 };

  it('CON-TEST-03: the same options give deep-equal snapshots', () => {
    expect(buildTable(options)).toEqual(buildTable({ ...options }));
  });

  it('CON-TEST-03: different seeds give different hidden data', () => {
    expect(JSON.stringify(buildTable({ ...options, seed: 1 }))).not.toBe(
      JSON.stringify(buildTable({ ...options, seed: 2 })),
    );
  });

  it('CON-TEST-03: both modes and all eleven phases build with the expected seat count', () => {
    expect(PHASES).toHaveLength(11);
    for (const phase of PHASES) {
      const ai = buildTable({ mode: 'ai', humans: 4, ais: 2, phase, seed: 5 });
      const humans = buildTable({ mode: 'humans', humans: 2, ais: 3, phase, seed: 5 });
      expect(ai.phase).toBe(phase);
      expect(ai.seats).toHaveLength(6);
      expect(humans.phase).toBe(phase);
      expect(humans.seats).toHaveLength(5);
    }
  });

  it('CON-TEST-03: in mode ai the Infiltrators are AI, and in mode humans the Infiltrators are human', () => {
    const ai = buildTable({ mode: 'ai', humans: 4, ais: 2, phase: 'lobby', seed: 3, layout: AI_LAYOUT });
    expect(ai.seats.filter((s) => s.role === 'infiltrator').every((s) => s.isAI && s.humanId === null)).toBe(true);
    const humans = buildTable({ mode: 'humans', humans: 2, ais: 3, phase: 'lobby', seed: 3, layout: HUMAN_LAYOUT });
    expect(humans.seats.filter((s) => s.role === 'infiltrator').every((s) => !s.isAI && s.humanId !== null)).toBe(true);
    expect(humans.seats.filter((s) => s.role !== 'infiltrator').every((s) => s.isAI)).toBe(true);
  });

  it('CON-TEST-03: impossible tables throw, and a valid table with the same counts builds', () => {
    expect(() => buildTable({ mode: 'ai', humans: 2, ais: 2, phase: 'lobby', seed: 1 })).toThrow(RangeError);
    expect(() => buildTable({ mode: 'humans', humans: 2, ais: 1, phase: 'lobby', seed: 1 })).toThrow(RangeError);
    expect(() => buildTable({ mode: 'ai', humans: 2, ais: 1, phase: 'lobby', seed: 1 })).toThrow(RangeError);
    expect(() => buildTable({ mode: 'ai', humans: 9, ais: 8, phase: 'lobby', seed: 1 })).toThrow(RangeError);
    expect(() => buildTable({ mode: 'ai', humans: 3, ais: 2, phase: 'lobby', seed: 1, startWithDay: false })).toThrow(
      RangeError,
    );
    expect(() => buildTable({ mode: 'ai', humans: 3, ais: 2, phase: 'lobby', seed: 1 })).not.toThrow();
  });

  it('CON-TEST-03: a layout that breaks the role rules throws', () => {
    expect(() =>
      buildTable({ mode: 'ai', humans: 4, ais: 2, phase: 'lobby', seed: 1, layout: AI_LAYOUT.slice(0, 5) }),
    ).toThrow(RangeError);
    expect(() =>
      buildTable({
        mode: 'ai',
        humans: 4,
        ais: 2,
        phase: 'lobby',
        seed: 1,
        layout: ['hunter', 'infiltrator', 'hunter', 'hunter', 'hunter', 'infiltrator'],
      }),
    ).toThrow(RangeError);
  });

  it('CON-TEST-03: the arbitrary builds only tables that validateTable accepts, with 4 to 16 seats', () => {
    fc.assert(
      fc.property(arbTableOptions, (o) => {
        const snapshot = buildTable(o);
        expect(validateTable(o.humans, o.ais, o.mode, snapshot.config.startWithDay)).toBeNull();
        expect(snapshot.seats.length).toBeGreaterThanOrEqual(4);
        expect(snapshot.seats.length).toBeLessThanOrEqual(16);
      }),
      { numRuns: RUNS, seed: PROPERTY_SEED },
    );
  });

  it('CON-TEST-03: mutators return new values and leave their input unchanged', () => {
    const input = table('ai', 'day_accuse', AI_LAYOUT);
    const frozen = structuredClone(input);
    const next = withAccusationMarks(input, []);
    withPhase(input, 'game_over');
    withEliminated(input, 1, 'vote');
    expect(input).toEqual(frozen);
    expect(next).not.toBe(input);
    expect(next.accusationMarks).toEqual([]);
  });
});

describe('CON-TEST-03: buildLobby gives synthetic account IDs and tokens', () => {
  it('CON-TEST-03: members keep join order, the host index, and synthetic IDs and tokens', () => {
    const lobby = buildLobby({ members: [{ name: 'Ada' }, { name: 'Bo', connected: false }], host: 1 });
    expect(lobby.members[0]).toMatchObject({
      name: 'Ada',
      isHost: false,
      connected: true,
      accountId: 'user_test001',
      reconnectToken: 'tok_test001',
    });
    expect(lobby.members[1]).toMatchObject({
      name: 'Bo',
      isHost: true,
      connected: false,
      accountId: 'user_test002',
      reconnectToken: 'tok_test002',
    });
    expect(lobby.members[0]?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('CON-TEST-03: a host index outside the member list, and an empty lobby, are refused', () => {
    expect(() => buildLobby({ members: [{ name: 'Ada' }], host: 1 })).toThrow(RangeError);
    expect(() => buildLobby({ members: [] })).toThrow(RangeError);
  });
});

// ---------------------------------------------------------------------------
// Ordering of the public and private observations (CON-PUB-05, CON-PUB-08, CON-PRIV-03, CON-PRIV-06).
// Only the lists the rules name as ascending are sorted. Queues and records stay in snapshot order.
// ---------------------------------------------------------------------------

// Mode 'humans', 4 human Infiltrators and 5 AI: seats 0 to 3 are human Infiltrators, so seat 0 has
// three human partners.
const RING_LAYOUT: Role[] = [
  'infiltrator',
  'infiltrator',
  'infiltrator',
  'infiltrator',
  'hunter',
  'guardian',
  'hunter',
  'examiner',
  'hunter',
];

describe('CON-PUB-08: the public observation keeps queues and records in snapshot order', () => {
  it('CON-PUB-08: two snapshots that differ only in upcomingSpeakers order give different public observations', () => {
    const before = table('ai', 'day_discussion', AI_LAYOUT);
    expect(before.upcomingSpeakers.length).toBeGreaterThanOrEqual(2);
    const reversed = [...before.upcomingSpeakers].reverse();
    const after: TableSnapshot = { ...structuredClone(before), upcomingSpeakers: reversed };
    expect(publicObservation(before).upcomingSpeakers).toEqual(before.upcomingSpeakers);
    expect(publicObservation(after).upcomingSpeakers).toEqual(reversed);
    expect(publicObservation(after)).not.toEqual(publicObservation(before));
  });

  it('CON-PUB-08: a vote record order change in day_result changes the public voteResult.votes order', () => {
    const before = table('ai', 'day_result', AI_LAYOUT);
    expect(before.vote.result).not.toBeNull();
    const votes = before.vote.result?.votes ?? [];
    expect(votes.length).toBeGreaterThanOrEqual(2);
    const after = structuredClone(before);
    if (after.vote.result) after.vote.result.votes = [...votes].reverse();
    expect(publicObservation(after).voteResult?.votes).toEqual([...votes].reverse());
    expect(publicObservation(after)).not.toEqual(publicObservation(before));
  });

  it('CON-PUB-08: HandCount voters are sorted ascending whatever order the snapshot holds', () => {
    const before = table('ai', 'day_vote', AI_LAYOUT);
    const after = structuredClone(before);
    after.vote.hands = [{ seat: 1, voters: [5, 0, 3] }];
    expect(publicObservation(after).hands).toEqual([{ seat: 1, voters: [0, 3, 5] }]);
    expect(publicObservation(after).hands).not.toEqual([{ seat: 1, voters: [5, 0, 3] }]);
  });
});

describe('CON-RES-04: the public view of lastReveal', () => {
  it('CON-RES-04: a blocked reveal with pointAt 7 and text x shows pointAt null and text null', () => {
    const snapshot = withLastReveal(table('ai', 'day_discussion', AI_LAYOUT), {
      seat: 2,
      text: 'x',
      blocked: true,
      passed: false,
      pointAt: 7,
      at: FIXTURE_CLOCK_MS,
    });
    expect(publicObservation(snapshot).lastReveal).toEqual({
      seat: 2,
      text: null,
      blocked: true,
      passed: false,
      pointAt: null,
      at: FIXTURE_CLOCK_MS,
    });
    // The snapshot itself keeps the value; only the public view hides it.
    expect(snapshot.lastReveal?.pointAt).toBe(7);
  });

  it('CON-RES-04: a reveal with blocked false and passed false keeps text x and shows pointAt null', () => {
    const snapshot = withLastReveal(table('ai', 'day_discussion', AI_LAYOUT), {
      seat: 2,
      text: 'x',
      blocked: false,
      passed: false,
      pointAt: 7,
      at: FIXTURE_CLOCK_MS,
    });
    expect(publicObservation(snapshot).lastReveal).toMatchObject({ text: 'x', blocked: false, passed: false, pointAt: null });
  });

  it('CON-RES-04: a passed reveal shows text null even when it is not blocked', () => {
    const snapshot = withLastReveal(table('ai', 'day_discussion', AI_LAYOUT), {
      seat: 2,
      text: 'x',
      blocked: false,
      passed: true,
      pointAt: null,
      at: FIXTURE_CLOCK_MS,
    });
    expect(publicObservation(snapshot).lastReveal).toMatchObject({ text: null, passed: true, pointAt: null });
  });
});

describe('CON-PRIV-03 and CON-PRIV-06: private lists keep the order the rules give', () => {
  it('CON-PRIV-03: blackoutPartners is ascending and blackoutSignals keep snapshot order', () => {
    const base = table('humans', 'blackout', RING_LAYOUT);
    const snapshot = withBlackoutPicks(base, [
      { fromSeat: 3, targetSeat: 1 },
      { fromSeat: 1, targetSeat: 4 },
      { fromSeat: 2, targetSeat: 6 },
    ]);
    const own = privateObservation(snapshot, humanIdAt(snapshot, 0)).own;
    expect(own?.blackoutPartners).toEqual([1, 2, 3]);
    expect(own?.blackoutSignals.map((s) => s.fromSeat)).toEqual([3, 1, 2]);
    expect(own?.partnerCount).toBe(3);
  });

  it('CON-PRIV-03: reversing the picks reverses blackoutSignals but leaves blackoutPartners ascending', () => {
    const base = table('humans', 'blackout', RING_LAYOUT);
    const snapshot = withBlackoutPicks(base, [
      { fromSeat: 2, targetSeat: 6 },
      { fromSeat: 1, targetSeat: 4 },
      { fromSeat: 3, targetSeat: 1 },
    ]);
    const own = privateObservation(snapshot, humanIdAt(snapshot, 0)).own;
    expect(own?.blackoutSignals.map((s) => s.fromSeat)).toEqual([2, 1, 3]);
    expect(own?.blackoutPartners).toEqual([1, 2, 3]);
  });

  it('CON-PRIV-06: yourAccusations is ascending, and examinations keep snapshot order', () => {
    const accusing = withAccusationMarks(table('ai', 'day_accuse', AI_LAYOUT), [
      { accuserSeat: 0, targetSeat: 5 },
      { accuserSeat: 0, targetSeat: 2 },
    ]);
    expect(privateObservation(accusing, humanIdAt(accusing, 0)).own?.yourAccusations).toEqual([2, 5]);

    const examined = withExaminations(table('ai', 'day_status_vote', AI_LAYOUT), [
      { examinerSeat: 3, seat: 1, team: 'infiltrator', blackout: 2 },
      { examinerSeat: 3, seat: 4, team: 'hunter', blackout: 1 },
    ]);
    expect(privateObservation(examined, humanIdAt(examined, 3)).own?.examinations).toEqual([
      { seat: 1, team: 'infiltrator', blackout: 2 },
      { seat: 4, team: 'hunter', blackout: 1 },
    ]);
  });
});
