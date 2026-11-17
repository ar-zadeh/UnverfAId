import { describe, expect, it } from 'vitest';
import { projectPublicState } from '../../src/server/projection.js';
import { PublicStateSchema } from '../../src/shared/schemas.js';
import {
  PHASES,
  type InfiltratorSide,
  type Phase,
  type PublicState,
  type Role,
  type TableSnapshot,
} from '../../src/shared/protocol.js';
import { publicObservation } from '../helpers/observations.js';
import {
  buildTable,
  withChallenge,
  withEliminated,
  withLastReveal,
  withWinner,
} from '../helpers/snapshots.js';

// Literal fixture values. Every expectation below is typed here, not computed by the projection.
const NOW = 1_700_000_050_000;
const TURN_ENDS_AT = 1_700_000_030_000;
const CHALLENGE_ENDS_AT = 1_700_000_009_000;
const REVEAL_AT = 1_700_000_001_234;
const PENDING_MARKER = 'PENDING-SENTINEL-4d1e-zz';
const ICEBREAKER_QUESTION = 'Which player would you trust with your keys?';
const REVEAL_TEXT = 'Maybe the lights were the lie';

const MODES: readonly InfiltratorSide[] = ['ai', 'humans'];

/** Seat order of the fixture layout: seats 0..5. */
const LAYOUT: readonly Role[] = ['infiltrator', 'hunter', 'guardian', 'examiner', 'infiltrator', 'hunter'];

/** The 29 keys of PublicState (build/04 section 4), sorted. */
const PUBLIC_KEYS: readonly string[] = [
  'accusationResult',
  'accusationsRevealed',
  'blackoutRound',
  'challenge',
  'challengesUsed',
  'config',
  'currentSpeakerSeat',
  'discussionRound',
  'dayNumber',
  'finalPlayers',
  'hands',
  'handsUp',
  'icebreaker',
  'lastReveal',
  'latestStatusReport',
  'phase',
  'phaseEndsAt',
  'players',
  'roomCode',
  'reviewing',
  'serverNow',
  'statusReportsRemaining',
  'statusVote',
  'suspects',
  'turnEndsAt',
  'upcomingSpeakers',
  'voteCandidateSeat',
  'voteResult',
  'winner',
].sort();

/** Phases in the order of build/03 section 2.5 and 04 section 2. Gate rows index into this. */
const ORDER: readonly Phase[] = [
  'lobby',
  'intro',
  'blackout',
  'lights_on',
  'day_status_vote',
  'day_discussion',
  'day_accuse',
  'day_trial',
  'day_vote',
  'day_result',
  'game_over',
];

/**
 * A fully loaded snapshot for one phase. Every hidden and gated field holds a non-empty literal
 * value in every phase, so the gate table below checks the projection's phase gating, not the
 * fixture's data.
 */
function loaded(mode: InfiltratorSide, phase: Phase): TableSnapshot {
  const base = buildTable({
    mode,
    humans: mode === 'ai' ? 4 : 2,
    ais: mode === 'ai' ? 2 : 4,
    phase,
    seed: 7,
    layout: LAYOUT,
  });
  return {
    ...base,
    winner: 'hunter',
    statusVote: { raisedSeats: [5, 1], eligible: 6, required: 4, open: true, resolved: false, approved: null },
    turn: { speakerSeat: 2, endsAt: TURN_ENDS_AT, open: true, pendingText: PENDING_MARKER, sentText: PENDING_MARKER },
    upcomingSpeakers: [3, 1, 3],
    reviewing: true,
    lastReveal: {
      seat: 0,
      text: REVEAL_TEXT,
      blocked: false,
      passed: false,
      pointAt: null,
      at: REVEAL_AT,
    },
    blackoutRound: 2,
    icebreaker: { question: ICEBREAKER_QUESTION },
    challengesUsed: [4, 2],
    challenge: {
      stage: 'grant',
      holderSeat: 2,
      raisedSeats: [4, 2],
      challengerSeat: 4,
      endsAt: CHALLENGE_ENDS_AT,
      holderChoice: 'keep',
    },
    earlyChallengeHands: [1],
    accusationMarks: [
      { accuserSeat: 1, targetSeat: 5 },
      { accuserSeat: 5, targetSeat: 2 },
    ],
    accusationsRevealed: true,
    accusationResult: {
      tallies: [
        { seat: 5, accusers: [1], eligible: 6, onTrial: false },
        { seat: 2, accusers: [5], eligible: 6, onTrial: true },
      ],
      suspects: [5, 2],
    },
    suspects: [5, 2],
    vote: {
      candidateSeat: 3,
      hands: [{ seat: 3, voters: [5, 1] }],
      handsUp: true,
      ballots: [{ voterSeat: 1, targetSeat: 3 }],
      result: {
        votes: [{ voterSeat: 1, targetSeat: 3 }],
        eliminatedSeat: 3,
        tie: false,
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Gate table. One row per gated field; one character per phase in ORDER (P = present, E = empty).
// ---------------------------------------------------------------------------

interface GateRow {
  field: string;
  /** Eleven characters, one per phase in ORDER: P or E. */
  phases: string;
  read: (pub: PublicState) => unknown;
  present: (snapshot: TableSnapshot) => unknown;
  empty: unknown;
}

const SPEAKING_TURN_END = TURN_ENDS_AT;

const GATE_TABLE: readonly GateRow[] = [
  {
    field: 'statusVote',
    //                 lob intro blk  lit  sv   disc acc  trial vote res  over
    phases: 'EEEEPEEEEEE',
    read: (pub) => pub.statusVote,
    present: () => ({ hands: [1, 5], eligible: 6, required: 4, resolved: false, approved: null }),
    empty: null,
  },
  {
    field: 'currentSpeakerSeat',
    phases: 'EEEEEPEPEEE',
    read: (pub) => pub.currentSpeakerSeat,
    present: () => 2,
    empty: null,
  },
  {
    field: 'turnEndsAt',
    phases: 'EEEEEPEPEEE',
    read: (pub) => pub.turnEndsAt,
    present: () => SPEAKING_TURN_END,
    empty: null,
  },
  {
    field: 'upcomingSpeakers',
    phases: 'EEEEEPEPEEE',
    read: (pub) => pub.upcomingSpeakers,
    present: () => [3, 1, 3],
    empty: [],
  },
  {
    field: 'lastReveal',
    phases: 'EEEEEPEPEEE',
    read: (pub) => pub.lastReveal,
    present: () => ({
      seat: 0,
      text: REVEAL_TEXT,
      blocked: false,
      passed: false,
      pointAt: null,
      at: REVEAL_AT,
    }),
    empty: null,
  },
  {
    field: 'reviewing',
    phases: 'EEEEEPEPEEE',
    read: (pub) => pub.reviewing,
    present: () => true,
    empty: false,
  },
  {
    field: 'blackoutRound',
    phases: 'EEPEEEEEEEE',
    read: (pub) => pub.blackoutRound,
    present: () => 2,
    empty: 0,
  },
  {
    field: 'icebreaker',
    phases: 'EEEEEPEEEEE',
    read: (pub) => pub.icebreaker,
    present: () => ({ question: ICEBREAKER_QUESTION }),
    empty: null,
  },
  {
    field: 'challengesUsed',
    phases: 'EEEEEPEEEEE',
    read: (pub) => pub.challengesUsed,
    present: () => [2, 4],
    empty: [],
  },
  {
    field: 'challenge',
    phases: 'EEEEEPEEEEE',
    read: (pub) => pub.challenge,
    present: () => ({
      stage: 'grant',
      holderSeat: 2,
      hands: [2, 4],
      challengerSeat: 4,
      endsAt: CHALLENGE_ENDS_AT,
    }),
    empty: null,
  },
  {
    field: 'voteCandidateSeat',
    phases: 'EEEEEEEEPEE',
    read: (pub) => pub.voteCandidateSeat,
    present: () => 3,
    empty: null,
  },
  {
    field: 'handsUp',
    phases: 'EEEEEEEEPEE',
    read: (pub) => pub.handsUp,
    present: () => true,
    empty: false,
  },
  {
    field: 'hands',
    phases: 'EEEEEEEEPPE',
    read: (pub) => pub.hands,
    present: () => [{ seat: 3, voters: [1, 5] }],
    empty: [],
  },
  {
    field: 'accusationsRevealed',
    phases: 'EEEEEEPEEEE',
    read: (pub) => pub.accusationsRevealed,
    present: () => true,
    empty: false,
  },
  {
    field: 'suspects',
    phases: 'EEEEEEPPPPE',
    read: (pub) => pub.suspects,
    present: () => [2, 5],
    empty: [],
  },
  {
    field: 'accusationResult',
    phases: 'EEEEEPPPPPP',
    read: (pub) => pub.accusationResult,
    present: () => ({
      tallies: [
        { seat: 5, accusers: [1], eligible: 6, onTrial: false },
        { seat: 2, accusers: [5], eligible: 6, onTrial: true },
      ],
      suspects: [5, 2],
    }),
    empty: null,
  },
  {
    field: 'voteResult',
    phases: 'EEEEEEEEEPP',
    read: (pub) => pub.voteResult,
    present: () => ({
      votes: [{ voterSeat: 1, targetSeat: 3 }],
      eliminatedSeat: 3,
      tie: false,
    }),
    empty: null,
  },
  {
    field: 'winner',
    phases: 'EEEEEEEEEEP',
    read: (pub) => pub.winner,
    present: () => 'hunter',
    empty: null,
  },
  {
    field: 'finalPlayers',
    phases: 'EEEEEEEEEEP',
    read: (pub) => pub.finalPlayers,
    present: (snapshot) =>
      snapshot.seats.map((s) => ({
        seat: s.seat,
        codename: s.codename,
        role: s.role,
        isAI: s.isAI,
        alive: s.alive,
      })),
    empty: [],
  },
  {
    field: 'players[].revealedRole',
    phases: 'EEEEEEEEEEP',
    read: (pub) => pub.players.map((p) => p.revealedRole),
    present: () => [...LAYOUT],
    empty: [null, null, null, null, null, null],
  },
];

describe('CON-PUB-04: gated fields hold their literal value only in their phases', () => {
  for (const row of GATE_TABLE) {
    it(`CON-PUB-04: ${row.field} is ${row.phases} across ${ORDER.join(', ')}`, () => {
      expect(row.phases).toHaveLength(ORDER.length);
      for (const mode of MODES) {
        for (const [index, phase] of ORDER.entries()) {
          const snapshot = loaded(mode, phase);
          const pub = projectPublicState(snapshot, NOW);
          const expected = row.phases[index] === 'P' ? row.present(snapshot) : row.empty;
          expect({ mode, phase, value: row.read(pub) }).toStrictEqual({ mode, phase, value: expected });
        }
      }
    });
  }

  it('CON-PUB-04: config.statusReports is public in every mode and phase, matches the table in both states, and is a copy', () => {
    for (const statusReports of [false, true]) {
      for (const mode of MODES) {
        for (const phase of ORDER) {
          const snapshot = loaded(mode, phase);
          snapshot.config.statusReports = statusReports;
          const pub = projectPublicState(snapshot, NOW);
          expect({ mode, phase, flag: pub.config.statusReports }).toStrictEqual({ mode, phase, flag: statusReports });
          expect(PublicStateSchema.safeParse(pub).success).toBe(true);
          // The projection copies the config, so a later change to the table never reaches a state already sent.
          snapshot.config.statusReports = !statusReports;
          expect(pub.config.statusReports).toBe(statusReports);
        }
      }
    }
  });

  it('CON-PUB-04: the ungated fields are present in every phase', () => {
    for (const mode of MODES) {
      for (const phase of ORDER) {
        const snapshot = loaded(mode, phase);
        const pub = projectPublicState(snapshot, NOW);
        expect({ mode, phase, roomCode: pub.roomCode, dayNumber: pub.dayNumber }).toStrictEqual({
          mode,
          phase,
          roomCode: snapshot.roomCode,
          dayNumber: snapshot.dayNumber,
        });
        expect(pub.config).toStrictEqual(snapshot.config);
        expect(pub.latestStatusReport).toStrictEqual(snapshot.latestStatusReport);
        expect(pub.discussionRound).toBe(snapshot.discussionRound);
        expect(pub.phaseEndsAt).toBe(snapshot.phaseEndsAt);
        expect(pub.statusReportsRemaining).toBe(snapshot.statusReportsRemaining);
        expect(pub.serverNow).toBe(NOW);
      }
    }
  });
});

describe('CON-PUB-01: the public state has exactly the 29 fields of build/04 section 4', () => {
  it('CON-PUB-01: projection keys equal the 29 listed fields in every phase and mode', () => {
    expect(PUBLIC_KEYS).toHaveLength(29);
    for (const mode of MODES) {
      for (const phase of ORDER) {
        const pub = projectPublicState(loaded(mode, phase), NOW);
        expect({ mode, phase, keys: Object.keys(pub).sort() }).toStrictEqual({
          mode,
          phase,
          keys: PUBLIC_KEYS,
        });
      }
    }
  });

  it('CON-PUB-01: a snapshot key that is not in the projection never reaches the output', () => {
    const pub = projectPublicState(loaded('ai', 'day_discussion'), NOW);
    expect(Object.keys(pub)).not.toContain('mastermindSeat');
    expect(Object.keys(pub)).not.toContain('earlyChallengeHands');
    expect(Object.keys(pub)).not.toContain('accusationMarks');
    expect(Object.keys(pub)).not.toContain('vote');
  });
});

describe('CON-PUB-05: challenge hands by stage', () => {
  const base = loaded('ai', 'day_discussion');
  const challengeWith = (stage: 'call' | 'grant' | 'speaking') => ({
    stage,
    holderSeat: 2,
    raisedSeats: [4, 2],
    challengerSeat: stage === 'call' ? null : 4,
    endsAt: CHALLENGE_ENDS_AT,
    holderChoice: stage === 'grant' ? ('keep' as const) : null,
  });

  it('CON-PUB-05: call stage publishes challenge.hands as [] for raised seats [4,2]', () => {
    const pub = projectPublicState(withChallenge(base, challengeWith('call')), NOW);
    expect(pub.challenge?.hands).toStrictEqual([]);
    expect(pub.challenge?.stage).toBe('call');
  });

  it('CON-PUB-05: grant stage publishes raised hands ascending as [2,4]', () => {
    const pub = projectPublicState(withChallenge(base, challengeWith('grant')), NOW);
    expect(pub.challenge?.hands).toStrictEqual([2, 4]);
  });

  it('CON-PUB-05: speaking stage publishes raised hands ascending as [2,4]', () => {
    const pub = projectPublicState(withChallenge(base, challengeWith('speaking')), NOW);
    expect(pub.challenge?.hands).toStrictEqual([2, 4]);
  });

  it('CON-PUB-05: a call stage and a grant stage differ only in the hands list', () => {
    const call = projectPublicState(withChallenge(base, challengeWith('call')), NOW);
    const grant = projectPublicState(withChallenge(base, challengeWith('grant')), NOW);
    expect(call.challenge).toStrictEqual({ stage: 'call', holderSeat: 2, hands: [], challengerSeat: null, endsAt: CHALLENGE_ENDS_AT });
    expect(grant.challenge).toStrictEqual({ stage: 'grant', holderSeat: 2, hands: [2, 4], challengerSeat: 4, endsAt: CHALLENGE_ENDS_AT });
  });

  it('CON-PUB-07: the challenge object has exactly the five public keys, never the holder choice or early hands', () => {
    for (const stage of ['call', 'grant', 'speaking'] as const) {
      const pub = projectPublicState(withChallenge(base, challengeWith(stage)), NOW);
      expect(pub.challenge).not.toBeNull();
      expect(Object.keys(pub.challenge ?? {}).sort()).toStrictEqual(['challengerSeat', 'endsAt', 'hands', 'holderSeat', 'stage']);
    }
  });
});

describe('CON-PUB-06: accusation marks before and after the reveal', () => {
  const marks = [
    { accuserSeat: 1, targetSeat: 5 },
    { accuserSeat: 5, targetSeat: 2 },
  ];

  it('CON-PUB-06: day_accuse before the clock runs out publishes no marks and accusationResult null', () => {
    const snapshot: TableSnapshot = {
      ...loaded('ai', 'day_accuse'),
      accusationMarks: marks,
      accusationsRevealed: false,
      accusationResult: {
        tallies: [{ seat: 2, accusers: [5], eligible: 6, onTrial: false }],
        suspects: [2],
      },
      suspects: [2],
    };
    const pub = projectPublicState(snapshot, NOW);
    expect(pub.accusationsRevealed).toBe(false);
    expect(pub.accusationResult).toBeNull();
    expect(pub.suspects).toStrictEqual([]);
  });

  it('CON-PUB-06: the same marks after the reveal publish the result, with suspects sorted', () => {
    const snapshot: TableSnapshot = {
      ...loaded('ai', 'day_accuse'),
      accusationMarks: marks,
      accusationsRevealed: true,
      accusationResult: {
        tallies: [
          { seat: 5, accusers: [1], eligible: 6, onTrial: true },
          { seat: 2, accusers: [5], eligible: 6, onTrial: true },
        ],
        suspects: [5, 2],
      },
      suspects: [5, 2],
    };
    const pub = projectPublicState(snapshot, NOW);
    expect(pub.accusationsRevealed).toBe(true);
    expect(pub.accusationResult).toStrictEqual({
      tallies: [
        { seat: 5, accusers: [1], eligible: 6, onTrial: true },
        { seat: 2, accusers: [5], eligible: 6, onTrial: true },
      ],
      suspects: [5, 2],
    });
    expect(pub.suspects).toStrictEqual([2, 5]);
  });

  it('CON-PUB-06: a hidden accusation result and a revealed one differ only by the reveal', () => {
    const hidden = projectPublicState({ ...loaded('ai', 'day_accuse'), accusationsRevealed: false }, NOW);
    const shown = projectPublicState(loaded('ai', 'day_accuse'), NOW);
    expect(hidden.accusationResult).toBeNull();
    expect(shown.accusationResult).not.toBeNull();
  });
});

describe('CON-PUB-02, CON-PUB-03: a decided winner stays hidden until game_over', () => {
  for (const phase of ['lights_on', 'day_result'] as const) {
    it(`CON-PUB-02: ${phase} with winner hunter publishes no winner, role, or final list`, () => {
      for (const mode of MODES) {
        const snapshot = withWinner(
          buildTable({ mode, humans: mode === 'ai' ? 4 : 2, ais: mode === 'ai' ? 2 : 4, phase, seed: 7, layout: LAYOUT }),
          'hunter',
        );
        const pub = projectPublicState(snapshot, NOW);
        expect(pub.winner).toBeNull();
        expect(pub.players.map((p) => p.revealedRole)).toStrictEqual([null, null, null, null, null, null]);
        expect(pub.finalPlayers).toStrictEqual([]);
      }
    });
  }

  it('CON-PUB-02: a winner in lights_on is not revealed even by a dead seat', () => {
    const snapshot = withEliminated(
      withWinner(buildTable({ mode: 'ai', humans: 4, ais: 2, phase: 'lights_on', seed: 7, layout: LAYOUT }), 'infiltrator'),
      4,
      'vote',
    );
    const pub = projectPublicState(snapshot, NOW);
    expect(pub.winner).toBeNull();
    expect(pub.players[4]).toStrictEqual({
      seat: 4,
      codename: snapshot.seats[4]?.codename,
      look: snapshot.seats[4]?.look,
      alive: false,
      eliminatedBy: 'vote',
      revealedRole: null,
    });
  });

  it('CON-PUB-03: game_over publishes winner, every revealedRole, and finalPlayers in seat order', () => {
    const snapshot = withEliminated(
      withWinner(buildTable({ mode: 'ai', humans: 4, ais: 2, phase: 'game_over', seed: 7, layout: LAYOUT }), 'hunter'),
      4,
      'vote',
    );
    const pub = projectPublicState(snapshot, NOW);
    expect(pub.winner).toBe('hunter');
    expect(pub.players.map((p) => p.revealedRole)).toStrictEqual(['infiltrator', 'hunter', 'guardian', 'examiner', 'infiltrator', 'hunter']);
    expect((pub.finalPlayers ?? []).map((f) => f.seat)).toStrictEqual([0, 1, 2, 3, 4, 5]);
    expect((pub.finalPlayers ?? []).map((f) => f.role)).toStrictEqual(['infiltrator', 'hunter', 'guardian', 'examiner', 'infiltrator', 'hunter']);
    // mode 'ai': the Infiltrators are the AI, so seats 0 and 4 are isAI; the rest are humans.
    expect((pub.finalPlayers ?? []).map((f) => f.isAI)).toStrictEqual([true, false, false, false, true, false]);
    expect((pub.finalPlayers ?? [])[4]).toStrictEqual({
      seat: 4,
      codename: snapshot.seats[4]?.codename,
      role: 'infiltrator',
      isAI: true,
      alive: false,
    });
  });

  it('CON-PUB-03: in mode humans the Infiltrators are human, so isAI is the reverse', () => {
    const snapshot = withWinner(buildTable({ mode: 'humans', humans: 2, ais: 4, phase: 'game_over', seed: 7, layout: LAYOUT }), 'infiltrator');
    const pub = projectPublicState(snapshot, NOW);
    expect(pub.winner).toBe('infiltrator');
    expect((pub.finalPlayers ?? []).map((f) => f.isAI)).toStrictEqual([false, true, true, true, false, true]);
  });

  it('CON-PUB-03: every later game_over projection repeats the same disclosure', () => {
    const snapshot = withWinner(buildTable({ mode: 'ai', humans: 4, ais: 2, phase: 'game_over', seed: 7, layout: LAYOUT }), 'hunter');
    const first = projectPublicState(snapshot, 1_000);
    const later = projectPublicState(snapshot, 2_000);
    expect(later.winner).toBe(first.winner);
    expect(later.players).toStrictEqual(first.players);
    expect(later.finalPlayers).toStrictEqual(first.finalPlayers);
  });

  it('CON-PUB-03: game_over with no recorded winner publishes winner null and still lists every seat', () => {
    const noWinner = projectPublicState(
      withWinner(buildTable({ mode: 'ai', humans: 4, ais: 2, phase: 'game_over', seed: 7, layout: LAYOUT }), null),
      NOW,
    );
    expect(noWinner.winner).toBeNull();
    expect(noWinner.finalPlayers).toHaveLength(6);
  });
});

describe('CON-RES-04, CON-SRV-03: the public lastReveal has pointAt null and no text when hidden', () => {
  const snapshotWith = (reveal: NonNullable<TableSnapshot['lastReveal']>) =>
    withLastReveal(loaded('ai', 'day_discussion'), reveal);

  it('CON-RES-04: a dirty blocked reveal projects pointAt null and text null, and the snapshot is unchanged', () => {
    const snapshot = snapshotWith({ seat: 0, text: 'struck text', blocked: true, passed: false, pointAt: 7, at: 55 });
    const pub = projectPublicState(snapshot, NOW);
    expect(pub.lastReveal).toStrictEqual({ seat: 0, text: null, blocked: true, passed: false, pointAt: null, at: 55 });
    expect(snapshot.lastReveal?.pointAt).toBe(7);
    expect(snapshot.lastReveal?.text).toBe('struck text');
  });

  it('CON-RES-04: a passed reveal projects text null', () => {
    const pub = projectPublicState(snapshotWith({ seat: 3, text: 'anything', blocked: false, passed: true, pointAt: 2, at: 60 }), NOW);
    expect(pub.lastReveal).toStrictEqual({ seat: 3, text: null, blocked: false, passed: true, pointAt: null, at: 60 });
  });

  it('CON-RES-04: a shown reveal keeps its text and still has pointAt null (contrast with the blocked case)', () => {
    const pub = projectPublicState(snapshotWith({ seat: 3, text: 'kept text', blocked: false, passed: false, pointAt: 9, at: 61 }), NOW);
    expect(pub.lastReveal).toStrictEqual({ seat: 3, text: 'kept text', blocked: false, passed: false, pointAt: null, at: 61 });
  });

  it('CON-SRV-03: the projected reveal with pointAt 7 and blocked text still passes the strict schema', () => {
    const pub = projectPublicState(snapshotWith({ seat: 0, text: 'struck text', blocked: true, passed: false, pointAt: 7, at: 55 }), NOW);
    expect(PublicStateSchema.safeParse(pub).success).toBe(true);
  });

  it('CON-RES-04: challengeTo is copied only when present, with no undefined key', () => {
    const without = projectPublicState(snapshotWith({ seat: 0, text: 'x', blocked: false, passed: false, pointAt: null, at: 1 }), NOW);
    expect(without.lastReveal).not.toBeNull();
    expect(Object.keys(without.lastReveal ?? {})).not.toContain('challengeTo');

    const withChallengeTo = projectPublicState(
      snapshotWith({ seat: 0, text: 'x', blocked: false, passed: false, pointAt: null, at: 1, challengeTo: 4 }),
      NOW,
    );
    expect(withChallengeTo.lastReveal).toStrictEqual({ seat: 0, text: 'x', blocked: false, passed: false, pointAt: null, at: 1, challengeTo: 4 });
  });
});

describe('CON-PUB-08: ordering', () => {
  it('CON-PUB-08: upcomingSpeakers [3,1,3] keeps its snapshot order and duplicates', () => {
    const pub = projectPublicState(loaded('ai', 'day_discussion'), NOW);
    expect(pub.upcomingSpeakers).toStrictEqual([3, 1, 3]);
  });

  it('CON-PUB-08: suspects [9,2] are published sorted as [2,9]', () => {
    const snapshot: TableSnapshot = { ...buildTable({ mode: 'ai', humans: 8, ais: 2, phase: 'day_result', seed: 9 }), suspects: [9, 2] };
    const pub = projectPublicState(snapshot, NOW);
    expect(pub.suspects).toStrictEqual([2, 9]);
  });

  it('CON-PUB-08: the same suspects list stays unsorted in accusationResult.suspects, which keeps snapshot order', () => {
    const snapshot: TableSnapshot = {
      ...buildTable({ mode: 'ai', humans: 8, ais: 2, phase: 'day_result', seed: 9 }),
      suspects: [9, 2],
      accusationResult: {
        tallies: [{ seat: 9, accusers: [4, 1], eligible: 10, onTrial: true }],
        suspects: [9, 2],
      },
    };
    const pub = projectPublicState(snapshot, NOW);
    expect(pub.accusationResult).toStrictEqual({
      tallies: [{ seat: 9, accusers: [4, 1], eligible: 10, onTrial: true }],
      suspects: [9, 2],
    });
  });

  it('CON-PUB-08: every HandCount voter list is ascending and the hand list keeps its order', () => {
    const base = loaded('ai', 'day_vote');
    const snapshot: TableSnapshot = {
      ...base,
      vote: {
        ...base.vote,
        hands: [
          { seat: 3, voters: [5, 1, 4] },
          { seat: 1, voters: [2, 0] },
        ],
      },
    };
    const pub = projectPublicState(snapshot, NOW);
    expect(pub.hands).toStrictEqual([
      { seat: 3, voters: [1, 4, 5] },
      { seat: 1, voters: [0, 2] },
    ]);
  });

  it('CON-PUB-08: statusVote.hands and challengesUsed are sorted, while voteResult.votes keep snapshot order', () => {
    const statusSnapshot: TableSnapshot = {
      ...loaded('ai', 'day_status_vote'),
      statusVote: { raisedSeats: [5, 1], eligible: 6, required: 4, open: true, resolved: false, approved: null },
    };
    expect(projectPublicState(statusSnapshot, NOW).statusVote?.hands).toStrictEqual([1, 5]);

    const discussionSnapshot: TableSnapshot = { ...loaded('ai', 'day_discussion'), challengesUsed: [4, 2] };
    expect(projectPublicState(discussionSnapshot, NOW).challengesUsed).toStrictEqual([2, 4]);

    const base = loaded('ai', 'day_result');
    const snapshot: TableSnapshot = {
      ...base,
      vote: {
        ...base.vote,
        result: {
          votes: [
            { voterSeat: 5, targetSeat: 3 },
            { voterSeat: 1, targetSeat: null },
          ],
          eliminatedSeat: 3,
          tie: false,
        },
      },
    };
    const pub = projectPublicState(snapshot, NOW);
    expect(pub.voteResult).toStrictEqual({
      votes: [
        { voterSeat: 5, targetSeat: 3 },
        { voterSeat: 1, targetSeat: null },
      ],
      eliminatedSeat: 3,
      tie: false,
    });
  });

  it('CON-PUB-08: players are in seat order even when the snapshot lists seats in reverse', () => {
    const base = loaded('ai', 'day_discussion');
    const snapshot: TableSnapshot = { ...base, seats: [...base.seats].reverse() };
    const pub = projectPublicState(snapshot, NOW);
    expect(pub.players.map((p) => p.seat)).toStrictEqual([0, 1, 2, 3, 4, 5]);
    expect(pub.players.map((p) => p.codename)).toStrictEqual(base.seats.map((s) => s.codename));
  });
});

describe('CON-PUB-07: hidden facts never appear in any phase', () => {
  const HIDDEN_KEY_NAMES = [
    'mastermindSeat',
    'blackoutPicks',
    'powerTargets',
    'examinations',
    'earlyChallengeHands',
    'accusationMarks',
    'ballots',
    'holderChoice',
    'humanId',
    'accountId',
    'reconnectToken',
    'pendingText',
    'blackoutTarget',
  ];

  for (const mode of MODES) {
    it(`CON-PUB-07: mode ${mode} serialized projections contain no sentinel, humanId, or hidden key in every phase`, () => {
      for (const phase of ORDER) {
        const snapshot = loaded(mode, phase);
        const serialized = JSON.stringify(projectPublicState(snapshot, NOW));
        expect(serialized).not.toContain(PENDING_MARKER);
        for (const seat of snapshot.seats) {
          if (seat.humanId !== null) {
            expect(serialized).not.toContain(seat.humanId);
          }
        }
        for (const name of HIDDEN_KEY_NAMES) {
          expect({ mode, phase, name, found: serialized.includes(`"${name}"`) }).toStrictEqual({
            mode,
            phase,
            name,
            found: false,
          });
        }
      }
    });
  }

  it('CON-PUB-07: a contrast: the same serialized check finds the marker when the test plants it in a public text field', () => {
    const snapshot = withLastReveal(loaded('ai', 'day_discussion'), {
      seat: 0,
      text: PENDING_MARKER,
      blocked: false,
      passed: false,
      pointAt: null,
      at: REVEAL_AT,
    });
    const serialized = JSON.stringify(projectPublicState(snapshot, NOW));
    expect(serialized).toContain(PENDING_MARKER);
  });

  it('CON-PUB-07: the public projection is the same for a pending speaker text and a passed turn', () => {
    const base = loaded('ai', 'day_discussion');
    const withText = projectPublicState(base, NOW);
    const withoutText = projectPublicState({ ...base, turn: base.turn ? { ...base.turn, pendingText: null, sentText: null } : null }, NOW);
    expect(withText).toStrictEqual(withoutText);
  });
});

describe('CON-PUB-04: the observation oracle agrees with the projection', () => {
  for (const mode of MODES) {
    for (const phase of ORDER) {
      it(`CON-PUB-04: mode ${mode} phase ${phase} matches publicObservation field by field`, () => {
        const snapshot = loaded(mode, phase);
        const pub = projectPublicState(snapshot, NOW);
        const obs = publicObservation(snapshot);
        expect({
          phase: pub.phase,
          statusVote: pub.statusVote,
          currentSpeakerSeat: pub.currentSpeakerSeat,
          turnEndsAt: pub.turnEndsAt,
          upcomingSpeakers: pub.upcomingSpeakers,
          lastReveal: pub.lastReveal,
          reviewing: pub.reviewing,
          blackoutRound: pub.blackoutRound,
          icebreaker: pub.icebreaker,
          challengesUsed: pub.challengesUsed,
          challenge: pub.challenge,
          voteCandidateSeat: pub.voteCandidateSeat,
          hands: pub.hands,
          handsUp: pub.handsUp,
          accusationsRevealed: pub.accusationsRevealed,
          suspects: pub.suspects,
          accusationResult: pub.accusationResult,
          voteResult: pub.voteResult,
          players: pub.players.map(({ revealedRole: _role, ...rest }) => rest),
        }).toStrictEqual({
          phase: obs.phase,
          statusVote: obs.statusVote,
          currentSpeakerSeat: obs.currentSpeakerSeat,
          turnEndsAt: obs.turnEndsAt,
          upcomingSpeakers: obs.upcomingSpeakers,
          lastReveal: obs.lastReveal,
          reviewing: obs.reviewing,
          blackoutRound: obs.blackoutRound,
          icebreaker: obs.icebreaker,
          challengesUsed: obs.challengesUsed,
          challenge: obs.challenge,
          voteCandidateSeat: obs.voteCandidateSeat,
          hands: obs.hands,
          handsUp: obs.handsUp,
          accusationsRevealed: obs.accusationsRevealed,
          suspects: obs.suspects,
          accusationResult: obs.accusationResult,
          voteResult: obs.voteResult,
          players: obs.players,
        });
        expect(pub.winner).toBe(obs.gameOver?.winner ?? null);
        expect(pub.finalPlayers).toStrictEqual(obs.gameOver?.finalPlayers ?? []);
      });
    }
  }
});

describe('CON-PUB-09, CON-PUB-10: deterministic output and no shared references', () => {
  it('CON-PUB-09: equal snapshots and equal serverNow give deep-equal results', () => {
    const a = projectPublicState(loaded('humans', 'day_trial'), NOW);
    const b = projectPublicState(loaded('humans', 'day_trial'), NOW);
    expect(a).toStrictEqual(b);
  });

  it('CON-PUB-09: a different serverNow changes only serverNow (contrast)', () => {
    const snapshot = loaded('ai', 'day_trial');
    const a = projectPublicState(snapshot, NOW);
    const b = projectPublicState(snapshot, NOW + 1);
    expect(b).toStrictEqual({ ...a, serverNow: NOW + 1 });
    expect(a.serverNow).toBe(NOW);
  });

  it('CON-PUB-09: mutating the snapshot after projecting leaves the earlier output unchanged', () => {
    const snapshot = loaded('ai', 'day_trial');
    const first = projectPublicState(snapshot, NOW);
    const expected = structuredClone(first);
    snapshot.seats[0]!.look.color = '#000000';
    snapshot.config.humanCount = 99;
    snapshot.suspects.push(9);
    snapshot.upcomingSpeakers.push(8);
    if (snapshot.accusationResult) {
      snapshot.accusationResult.suspects.push(7);
      snapshot.accusationResult.tallies[0]!.accusers.push(0);
    }
    if (snapshot.lastReveal) {
      snapshot.lastReveal.text = 'mutated';
    }
    expect(first).toStrictEqual(expected);
  });

  it('CON-PUB-09: mutating the output leaves a fresh projection of the snapshot unchanged', () => {
    const snapshot = loaded('ai', 'day_trial');
    const first = projectPublicState(snapshot, NOW);
    first.players[0]!.look.color = 'MUTATED';
    first.suspects.push(99);
    first.config.aiModels.push('extra');
    if (first.accusationResult) {
      first.accusationResult.tallies.length = 0;
    }
    const second = projectPublicState(snapshot, NOW);
    expect(second.players[0]!.look.color).toBe(snapshot.seats[0]!.look.color);
    expect(second.suspects).toStrictEqual([2, 5]);
    expect(second.config.aiModels).toStrictEqual(snapshot.config.aiModels);
    expect(second.accusationResult?.tallies).toHaveLength(2);
    expect(second).toStrictEqual(projectPublicState(loaded('ai', 'day_trial'), NOW));
  });

  it('CON-PUB-09: the projection takes two arguments and no recipient', () => {
    expect(projectPublicState.length).toBe(2);
  });

  it('CON-PUB-10: two snapshots with identical public observations give deep-equal results', () => {
    const a = loaded('ai', 'day_discussion');
    const b: TableSnapshot = {
      ...a,
      winner: null,
      accusationMarks: [{ accuserSeat: 0, targetSeat: 1 }],
      earlyChallengeHands: [5],
      mastermindSeat: 4,
      turn: a.turn ? { ...a.turn, pendingText: 'a different hidden text', sentText: 'a different hidden text' } : null,
    };
    expect(publicObservation(a)).toStrictEqual(publicObservation(b));
    expect(projectPublicState(a, NOW)).toStrictEqual(projectPublicState(b, NOW));
  });
});

describe('CON-PUB-01, CON-PUB-03: strict schema and JSON round trip', () => {
  for (const mode of MODES) {
    for (const phase of ORDER) {
      it(`CON-PUB-01: mode ${mode} phase ${phase} passes the strict PublicState schema`, () => {
        const pub = projectPublicState(loaded(mode, phase), NOW);
        expect(PublicStateSchema.safeParse(pub).success).toBe(true);
      });
    }
  }

  it('CON-PUB-01: an extra key on the projection fails the strict schema (contrast)', () => {
    const pub = projectPublicState(loaded('ai', 'day_discussion'), NOW);
    expect(PublicStateSchema.safeParse({ ...pub, humanId: 'x' }).success).toBe(false);
  });

  it('CON-PUB-03: a game_over projection with a role outside the Role enum fails the strict schema (contrast)', () => {
    const pub = projectPublicState(withWinner(loaded('ai', 'game_over'), 'hunter'), NOW);
    expect(PublicStateSchema.safeParse(pub).success).toBe(true);
    const bogus = { ...pub, players: pub.players.map((p, i) => (i === 0 ? { ...p, revealedRole: 'wizard' } : p)) };
    expect(PublicStateSchema.safeParse(bogus).success).toBe(false);
  });

  it('CON-PUB-01: the projection survives a JSON round trip unchanged', () => {
    for (const phase of ORDER) {
      const pub = projectPublicState(loaded('humans', phase), NOW);
      expect(JSON.parse(JSON.stringify(pub))).toStrictEqual(pub);
    }
  });
});
