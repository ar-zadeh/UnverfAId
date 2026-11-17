import { describe, expect, it } from 'vitest';
import { projectPrivateState } from '../../src/server/projection.js';
import { PrivateStateSchema } from '../../src/shared/schemas.js';
import {
  EMPTY_PRIVATE_STATE,
  PHASES,
  type InfiltratorSide,
  type Phase,
  type PrivateState,
  type Role,
  type TableSnapshot,
} from '../../src/shared/protocol.js';
import {
  PRIVATE_PAIR_GENERATORS,
  privateObservation,
  type OwnObservation,
} from '../helpers/observations.js';
import { buildTable, withChallenge, withEliminated } from '../helpers/snapshots.js';

// Literal fixture values. Every expectation below is typed here, not computed by the projection.
const AT_INFILTRATOR_ZERO = 1_700_000_000_500;
const AT_INFILTRATOR_FOUR = 1_700_000_000_600;
const TURN_ENDS_AT = 1_700_000_030_000;
const CHALLENGE_ENDS_AT = 1_700_000_009_000;
const PENDING_MARKER = 'PENDING-SENTINEL-7b2c-pv';
const UNKNOWN_HUMAN_ID = '00000000-0000-4000-8000-000000000000';

const MODES: readonly InfiltratorSide[] = ['ai', 'humans'];

/**
 * Seat roles: 0 Infiltrator, 1 Hunter, 2 Guardian, 3 Examiner, 4 Infiltrator, 5 Hunter.
 * Mode 'humans' makes seats 0 and 4 human. Mode 'ai' makes seats 1, 2, 3 and 5 human.
 */
const LAYOUT: readonly Role[] = ['infiltrator', 'hunter', 'guardian', 'examiner', 'infiltrator', 'hunter'];

/** Phases in the order of build/03 section 2.5 and 04 section 2. Gate strings index into this. */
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

/** The 17 keys of PrivateState (build/04 section 5), sorted. */
const PRIVATE_KEYS: readonly string[] = [
  'blackoutMastermindSeat',
  'blackoutPartners',
  'blackoutSignals',
  'blackoutTarget',
  'canAct',
  'challengeChoice',
  'challengeRaised',
  'examinations',
  'isMastermind',
  'partnerCount',
  'role',
  'sentText',
  'statusVoteRaised',
  'submitted',
  'yourAccusations',
  'yourSeat',
  'yourVote',
].sort();

const EMPTY_LITERAL: PrivateState = {
  yourSeat: null,
  role: null,
  partnerCount: 0,
  blackoutPartners: [],
  examinations: [],
  submitted: false,
  sentText: null,
  yourAccusations: [],
  yourVote: null,
  statusVoteRaised: false,
  blackoutTarget: null,
  isMastermind: false,
  blackoutMastermindSeat: null,
  blackoutSignals: [],
  challengeRaised: false,
  challengeChoice: null,
  canAct: false,
};

/**
 * A fully loaded snapshot for one mode and phase. Every gated field holds distinct non-empty data
 * in every phase, so the gate tables below check the projection's gating and not the fixture.
 * The speaking turn exists only in day_discussion and day_trial, as the engine has it.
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
  const speaking = phase === 'day_discussion' || phase === 'day_trial';
  return {
    ...base,
    // buildTable may eliminate a seat by vote in day_result or game_over. Every seat is alive
    // here, so the gate tables see one fixed set of living recipients. Elimination has its own tests.
    seats: base.seats.map((seat) => ({ ...seat, alive: true, eliminatedBy: null })),
    mastermindSeat: 0,
    statusVote: { raisedSeats: [0, 1], eligible: 6, required: 4, open: true, resolved: false, approved: null },
    turn: speaking ? { speakerSeat: 2, endsAt: TURN_ENDS_AT, open: true, pendingText: PENDING_MARKER, sentText: PENDING_MARKER } : null,
    blackoutPicks: [
      { fromSeat: 0, targetSeat: 3, at: AT_INFILTRATOR_ZERO },
      { fromSeat: 4, targetSeat: 1, at: AT_INFILTRATOR_FOUR },
    ],
    powerTargets: [
      { seat: 2, targetSeat: 5 },
      { seat: 3, targetSeat: 0 },
    ],
    examinations: [
      { examinerSeat: 3, seat: 0, team: 'infiltrator', blackout: 1 },
      { examinerSeat: 3, seat: 5, team: 'hunter', blackout: 2 },
      { examinerSeat: 2, seat: 4, team: 'infiltrator', blackout: 1 },
    ],
    accusationMarks: [
      { accuserSeat: 0, targetSeat: 5 },
      { accuserSeat: 0, targetSeat: 2 },
      { accuserSeat: 1, targetSeat: 5 },
      { accuserSeat: 4, targetSeat: 0 },
    ],
    vote: {
      candidateSeat: 5,
      hands: [],
      handsUp: false,
      ballots: [
        { voterSeat: 0, targetSeat: 5 },
        { voterSeat: 4, targetSeat: null },
        { voterSeat: 1, targetSeat: 2 },
      ],
      result: {
        votes: [
          { voterSeat: 0, targetSeat: 5 },
          { voterSeat: 4, targetSeat: null },
          { voterSeat: 1, targetSeat: 2 },
        ],
        eliminatedSeat: 5,
        tie: false,
      },
    },
    challenge: {
      stage: 'grant',
      holderSeat: 2,
      raisedSeats: [4, 1],
      challengerSeat: 4,
      endsAt: CHALLENGE_ENDS_AT,
      holderChoice: 'keep',
    },
    earlyChallengeHands: [3],
  };
}

/** The `humanId` of a seat that a human holds. Throws for an AI seat, so a test cannot mislabel one. */
function humanOf(snapshot: TableSnapshot, seat: number): string {
  const id = snapshot.seats[seat]?.humanId;
  if (typeof id !== 'string') {
    throw new RangeError(`seat ${seat} is not a human seat`);
  }
  return id;
}

/** The five recipients of the gate tables. Each seat is fixed by LAYOUT. */
const WHO = {
  infiltrator: { mode: 'humans', seat: 4 },
  mastermind: { mode: 'humans', seat: 0 },
  hunter: { mode: 'ai', seat: 1 },
  guardian: { mode: 'ai', seat: 2 },
  examiner: { mode: 'ai', seat: 3 },
} as const satisfies Record<string, { mode: InfiltratorSide; seat: number }>;
type Who = keyof typeof WHO;
const WHO_KEYS = Object.keys(WHO) as Who[];

const ALL_P = 'PPPPPPPPPPP';
const NONE = 'EEEEEEEEEEE';

interface Cell {
  /** Eleven characters, one per phase in ORDER: P (filled with `value`) or E (empty). */
  phases: string;
  value: unknown;
}

interface GateRow {
  citation: string;
  field: keyof PrivateState;
  /** The empty value of the field. */
  empty: unknown;
  /** Recipients not listed here never receive a value, so their cells are empty in every phase. */
  cells: Partial<Record<Who, Cell>>;
}

const GATE_ROWS: readonly GateRow[] = [
  {
    citation: 'CON-PRIV-01',
    field: 'yourSeat',
    empty: null,
    cells: {
      infiltrator: { phases: ALL_P, value: 4 },
      mastermind: { phases: ALL_P, value: 0 },
      hunter: { phases: ALL_P, value: 1 },
      guardian: { phases: ALL_P, value: 2 },
      examiner: { phases: ALL_P, value: 3 },
    },
  },
  {
    citation: 'CON-PRIV-01',
    field: 'role',
    empty: null,
    cells: {
      infiltrator: { phases: ALL_P, value: 'infiltrator' },
      mastermind: { phases: ALL_P, value: 'infiltrator' },
      hunter: { phases: ALL_P, value: 'hunter' },
      guardian: { phases: ALL_P, value: 'guardian' },
      examiner: { phases: ALL_P, value: 'examiner' },
    },
  },
  {
    citation: 'CON-PRIV-04',
    field: 'partnerCount',
    empty: 0,
    cells: {
      infiltrator: { phases: ALL_P, value: 1 },
      mastermind: { phases: ALL_P, value: 1 },
    },
  },
  {
    citation: 'CON-PRIV-05',
    field: 'isMastermind',
    empty: false,
    cells: {
      mastermind: { phases: ALL_P, value: true },
    },
  },
  {
    citation: 'CON-PRIV-03',
    field: 'blackoutPartners',
    empty: [],
    cells: {
      infiltrator: { phases: 'EEPEEEEEEEE', value: [0] },
      mastermind: { phases: 'EEPEEEEEEEE', value: [4] },
    },
  },
  {
    citation: 'CON-PRIV-03',
    field: 'blackoutMastermindSeat',
    empty: null,
    cells: {
      infiltrator: { phases: 'EEPEEEEEEEE', value: 0 },
      mastermind: { phases: 'EEPEEEEEEEE', value: 0 },
    },
  },
  {
    citation: 'CON-PRIV-03',
    field: 'blackoutSignals',
    empty: [],
    cells: {
      infiltrator: {
        phases: 'EEPEEEEEEEE',
        value: [{ fromSeat: 0, targetSeat: 3, at: AT_INFILTRATOR_ZERO }],
      },
      mastermind: {
        phases: 'EEPEEEEEEEE',
        value: [{ fromSeat: 4, targetSeat: 1, at: AT_INFILTRATOR_FOUR }],
      },
    },
  },
  {
    citation: 'CON-PRIV-05',
    field: 'examinations',
    empty: [],
    cells: {
      examiner: {
        phases: ALL_P,
        value: [
          { seat: 0, team: 'infiltrator', blackout: 1 },
          { seat: 5, team: 'hunter', blackout: 2 },
        ],
      },
    },
  },
  {
    citation: 'CON-PRIV-06',
    field: 'submitted',
    empty: false,
    cells: {
      guardian: { phases: 'EEEEEPEPEEE', value: true },
    },
  },
  {
    citation: 'CON-PRIV-06',
    field: 'sentText',
    empty: null,
    cells: {
      guardian: { phases: 'EEEEEPEPEEE', value: PENDING_MARKER },
    },
  },
  {
    citation: 'CON-PRIV-06',
    field: 'yourAccusations',
    empty: [],
    cells: {
      mastermind: { phases: 'EEEEEEPEEEE', value: [2, 5] },
      infiltrator: { phases: 'EEEEEEPEEEE', value: [0] },
      hunter: { phases: 'EEEEEEPEEEE', value: [5] },
    },
  },
  {
    citation: 'CON-PRIV-06',
    field: 'yourVote',
    empty: null,
    cells: {
      mastermind: { phases: 'EEEEEEEEPPE', value: 5 },
      hunter: { phases: 'EEEEEEEEPPE', value: 2 },
    },
  },
  {
    citation: 'CON-PRIV-06',
    field: 'statusVoteRaised',
    empty: false,
    cells: {
      mastermind: { phases: 'EEEEPEEEEEE', value: true },
      hunter: { phases: 'EEEEPEEEEEE', value: true },
    },
  },
  {
    citation: 'CON-PRIV-06',
    field: 'blackoutTarget',
    empty: null,
    cells: {
      infiltrator: { phases: 'EEPEEEEEEEE', value: 1 },
      mastermind: { phases: 'EEPEEEEEEEE', value: 3 },
      guardian: { phases: 'EEPEEEEEEEE', value: 5 },
      examiner: { phases: 'EEPEEEEEEEE', value: 0 },
    },
  },
  {
    citation: 'CON-PRIV-06',
    field: 'challengeRaised',
    empty: false,
    cells: {
      infiltrator: { phases: 'EEEEEPEEEEE', value: true },
      hunter: { phases: 'EEEEEPEEEEE', value: true },
      examiner: { phases: 'EEEEEPEEEEE', value: true },
    },
  },
  {
    citation: 'CON-PRIV-06',
    field: 'challengeChoice',
    empty: null,
    cells: {
      guardian: { phases: 'EEEEEPEEEEE', value: 'keep' },
    },
  },
  {
    citation: 'CON-PRIV-07',
    field: 'canAct',
    empty: false,
    cells: {
      infiltrator: { phases: 'EEPEPPPPPEE', value: true },
      mastermind: { phases: 'EEPEPPPPPEE', value: true },
      guardian: { phases: 'EEPEPPPPPEE', value: true },
      examiner: { phases: 'EEPEPPPPPEE', value: true },
      hunter: { phases: 'EEEEPPPPPEE', value: true },
    },
  },
];

function gateValue(cell: Cell | undefined, index: number, empty: unknown): unknown {
  return cell !== undefined && cell.phases[index] === 'P' ? cell.value : empty;
}

describe('CON-PRIV-01, CON-PRIV-03..07: each field is filled only in its phases, for each role', () => {
  for (const row of GATE_ROWS) {
    it(`${row.citation}: ${row.field} holds its value only in the listed phases for each role`, () => {
      for (const cell of Object.values(row.cells)) {
        expect(cell?.phases).toHaveLength(ORDER.length);
      }
      for (const who of WHO_KEYS) {
        const { mode, seat } = WHO[who];
        for (const [index, phase] of ORDER.entries()) {
          const snapshot = loaded(mode, phase);
          const priv = projectPrivateState(snapshot, humanOf(snapshot, seat));
          const expected = gateValue(row.cells[who], index, row.empty);
          expect({ who, phase, value: priv[row.field] }).toStrictEqual({ who, phase, value: expected });
        }
      }
    });
  }
});

describe('CON-PRIV-01: full state for one recipient in one phase (literal expectations)', () => {
  it('CON-PRIV-03, CON-PRIV-04: a human Infiltrator in blackout gets partners, Mastermind seat, signals, and its pick', () => {
    const snapshot = loaded('humans', 'blackout');
    expect(projectPrivateState(snapshot, humanOf(snapshot, 4))).toStrictEqual({
      yourSeat: 4,
      role: 'infiltrator',
      partnerCount: 1,
      blackoutPartners: [0],
      examinations: [],
      submitted: false,
      sentText: null,
      yourAccusations: [],
      yourVote: null,
      statusVoteRaised: false,
      blackoutTarget: 1,
      isMastermind: false,
      blackoutMastermindSeat: 0,
      blackoutSignals: [{ fromSeat: 0, targetSeat: 3, at: AT_INFILTRATOR_ZERO }],
      challengeRaised: false,
      challengeChoice: null,
      canAct: true,
    });
  });

  it('CON-PRIV-03, CON-PRIV-05: the same Infiltrator in day_discussion keeps partnerCount but loses the blackout fields (contrast)', () => {
    const snapshot = loaded('humans', 'day_discussion');
    const priv = projectPrivateState(snapshot, humanOf(snapshot, 4));
    expect(priv.partnerCount).toBe(1);
    expect(priv.blackoutPartners).toStrictEqual([]);
    expect(priv.blackoutMastermindSeat).toBeNull();
    expect(priv.blackoutSignals).toStrictEqual([]);
    expect(priv.blackoutTarget).toBeNull();
    expect(priv.isMastermind).toBe(false);
  });

  it('CON-PRIV-05, CON-PRIV-06: the Mastermind in blackout is flagged, and its partners and signals are its own view', () => {
    const snapshot = loaded('humans', 'blackout');
    expect(projectPrivateState(snapshot, humanOf(snapshot, 0))).toStrictEqual({
      yourSeat: 0,
      role: 'infiltrator',
      partnerCount: 1,
      blackoutPartners: [4],
      examinations: [],
      submitted: false,
      sentText: null,
      yourAccusations: [],
      yourVote: null,
      statusVoteRaised: false,
      blackoutTarget: 3,
      isMastermind: true,
      blackoutMastermindSeat: 0,
      blackoutSignals: [{ fromSeat: 4, targetSeat: 1, at: AT_INFILTRATOR_FOUR }],
      challengeRaised: false,
      challengeChoice: null,
      canAct: true,
    });
  });

  it('CON-PRIV-06, CON-PRIV-07: a Guardian speaking in day_discussion sees its own text, its holder choice, and its action', () => {
    const snapshot = loaded('ai', 'day_discussion');
    expect(projectPrivateState(snapshot, humanOf(snapshot, 2))).toStrictEqual({
      yourSeat: 2,
      role: 'guardian',
      partnerCount: 0,
      blackoutPartners: [],
      examinations: [],
      submitted: true,
      sentText: PENDING_MARKER,
      yourAccusations: [],
      yourVote: null,
      statusVoteRaised: false,
      blackoutTarget: null,
      isMastermind: false,
      blackoutMastermindSeat: null,
      blackoutSignals: [],
      challengeRaised: false,
      challengeChoice: 'keep',
      canAct: true,
    });
  });

  it('CON-PRIV-05, CON-PRIV-06: an Examiner in day_result sees its own results and no ballot, and cannot act', () => {
    const snapshot = loaded('ai', 'day_result');
    expect(projectPrivateState(snapshot, humanOf(snapshot, 3))).toStrictEqual({
      yourSeat: 3,
      role: 'examiner',
      partnerCount: 0,
      blackoutPartners: [],
      examinations: [
        { seat: 0, team: 'infiltrator', blackout: 1 },
        { seat: 5, team: 'hunter', blackout: 2 },
      ],
      submitted: false,
      sentText: null,
      yourAccusations: [],
      yourVote: null,
      statusVoteRaised: false,
      blackoutTarget: null,
      isMastermind: false,
      blackoutMastermindSeat: null,
      blackoutSignals: [],
      challengeRaised: false,
      challengeChoice: null,
      canAct: false,
    });
  });

  it('CON-PRIV-07: a plain Hunter in blackout has no action, so canAct is false and it has no blackout target (contrast with the Guardian)', () => {
    const snapshot = loaded('ai', 'blackout');
    const hunter = projectPrivateState(snapshot, humanOf(snapshot, 1));
    expect(hunter.canAct).toBe(false);
    expect(hunter.blackoutTarget).toBeNull();
    const guardian = projectPrivateState(snapshot, humanOf(snapshot, 2));
    expect(guardian.canAct).toBe(true);
    expect(guardian.blackoutTarget).toBe(5);
  });
});

describe('CON-PRIV-04, CON-PRIV-05: partner counts and the Mastermind follow living Infiltrators', () => {
  it('CON-PRIV-04: a dead Mastermind is not counted as a partner, and the Mastermind seat moves to the living Infiltrator', () => {
    const snapshot = withEliminated(loaded('humans', 'blackout'), 0, 'blackout');
    const priv = projectPrivateState(snapshot, humanOf(snapshot, 4));
    expect(priv.partnerCount).toBe(0);
    expect(priv.blackoutPartners).toStrictEqual([]);
    expect(priv.blackoutSignals).toStrictEqual([]);
    expect(priv.isMastermind).toBe(true);
    expect(priv.blackoutMastermindSeat).toBe(4);
  });

  it('CON-PRIV-04: contrast, with the Mastermind alive the same seat counts one partner and is not the Mastermind', () => {
    const snapshot = loaded('humans', 'blackout');
    const priv = projectPrivateState(snapshot, humanOf(snapshot, 4));
    expect(priv.partnerCount).toBe(1);
    expect(priv.isMastermind).toBe(false);
  });
});

describe('CON-PRIV-02: seatless recipients get the empty private state', () => {
  it('CON-PRIV-02: an unknown humanId gets an object equal to the empty state, but not the frozen constant', () => {
    const snapshot = loaded('humans', 'day_discussion');
    const result = projectPrivateState(snapshot, UNKNOWN_HUMAN_ID);
    expect(result).toStrictEqual(EMPTY_LITERAL);
    expect(result).not.toBe(EMPTY_PRIVATE_STATE);
    expect(Object.isFrozen(result)).toBe(false);
    expect(result.blackoutPartners).not.toBe(EMPTY_PRIVATE_STATE.blackoutPartners);
  });

  it('CON-PRIV-02: mutating an empty result leaves EMPTY_PRIVATE_STATE and later results unchanged', () => {
    const snapshot = loaded('humans', 'day_discussion');
    const result = projectPrivateState(snapshot, UNKNOWN_HUMAN_ID);
    result.blackoutPartners.push(9);
    result.yourAccusations.push(9);
    result.examinations.push({ seat: 1, team: 'hunter', blackout: 1 });
    result.canAct = true;
    expect(EMPTY_PRIVATE_STATE).toStrictEqual(EMPTY_LITERAL);
    expect(Object.isFrozen(EMPTY_PRIVATE_STATE)).toBe(true);
    expect(projectPrivateState(snapshot, UNKNOWN_HUMAN_ID)).toStrictEqual(EMPTY_LITERAL);
  });

  it('CON-PRIV-02: contrast, a known human on the same snapshot gets a seat, not the empty state', () => {
    const snapshot = loaded('humans', 'day_discussion');
    expect(projectPrivateState(snapshot, humanOf(snapshot, 0)).yourSeat).toBe(0);
    expect(projectPrivateState(snapshot, UNKNOWN_HUMAN_ID).yourSeat).toBeNull();
  });

  it('CON-PRIV-02: an AI seat holds humanId null and cannot match, so a null id gets the empty state', () => {
    const snapshot = loaded('ai', 'blackout');
    const aiSeats = snapshot.seats.filter((seat) => seat.isAI);
    expect(aiSeats.length).toBeGreaterThan(0);
    for (const seat of aiSeats) {
      expect(seat.humanId).toBeNull();
    }
    // A null id is outside the string type. The cast tests the runtime guard for AI seats.
    expect(projectPrivateState(snapshot, null as unknown as string)).toStrictEqual(EMPTY_LITERAL);
    expect(projectPrivateState(snapshot, humanOf(snapshot, 1)).yourSeat).toBe(1);
  });

  it('CON-PRIV-02: an eliminated human still has a seat, so the empty state is not returned (contrast)', () => {
    const snapshot = withEliminated(loaded('ai', 'day_discussion'), 1, 'vote');
    expect(projectPrivateState(snapshot, humanOf(snapshot, 1)).yourSeat).toBe(1);
  });
});

describe('CON-PRIV-07, CON-PRIV-06: eliminated recipients', () => {
  it('CON-PRIV-07: an eliminated Infiltrator cannot act, but keeps its role, partner count and blackout view', () => {
    const snapshot = withEliminated(loaded('humans', 'blackout'), 4, 'vote');
    expect(projectPrivateState(snapshot, humanOf(snapshot, 4))).toStrictEqual({
      yourSeat: 4,
      role: 'infiltrator',
      partnerCount: 1,
      blackoutPartners: [0],
      examinations: [],
      submitted: false,
      sentText: null,
      yourAccusations: [],
      yourVote: null,
      statusVoteRaised: false,
      blackoutTarget: 1,
      isMastermind: false,
      blackoutMastermindSeat: 0,
      blackoutSignals: [{ fromSeat: 0, targetSeat: 3, at: AT_INFILTRATOR_ZERO }],
      challengeRaised: false,
      challengeChoice: null,
      canAct: false,
    });
  });

  it('CON-PRIV-07: an eliminated Hunter loses canAct in an open status vote but keeps its raised hand (CON-PRIV-06 has no alive gate)', () => {
    const snapshot = withEliminated(loaded('ai', 'day_status_vote'), 1, 'blackout');
    const priv = projectPrivateState(snapshot, humanOf(snapshot, 1));
    expect(priv.canAct).toBe(false);
    expect(priv.statusVoteRaised).toBe(true);
  });

  it('CON-PRIV-07: contrast, the same living Hunter can act in the open status vote', () => {
    const snapshot = loaded('ai', 'day_status_vote');
    expect(projectPrivateState(snapshot, humanOf(snapshot, 1)).canAct).toBe(true);
  });

  it('CON-PRIV-07: a closed status vote gives canAct false, and the raised hand is still reported in that phase', () => {
    const base = loaded('ai', 'day_status_vote');
    const snapshot: TableSnapshot = {
      ...base,
      statusVote: base.statusVote === null ? null : { ...base.statusVote, open: false, resolved: true, approved: true },
    };
    const priv = projectPrivateState(snapshot, humanOf(snapshot, 1));
    expect(priv.canAct).toBe(false);
    expect(priv.statusVoteRaised).toBe(true);
  });
});

describe('CON-PRIV-03, CON-PRIV-04: Infiltrators exist only among AI seats in mode ai', () => {
  it('CON-PRIV-04, CON-PRIV-03: in mode ai every human has partnerCount 0 and no blackout partner data in every phase', () => {
    for (const phase of ORDER) {
      const snapshot = loaded('ai', phase);
      for (const seat of snapshot.seats.filter((s) => !s.isAI)) {
        const priv = projectPrivateState(snapshot, humanOf(snapshot, seat.seat));
        expect({ phase, seat: seat.seat, partnerCount: priv.partnerCount, isMastermind: priv.isMastermind }).toStrictEqual({
          phase,
          seat: seat.seat,
          partnerCount: 0,
          isMastermind: false,
        });
        expect({ phase, seat: seat.seat, blackoutPartners: priv.blackoutPartners, blackoutMastermindSeat: priv.blackoutMastermindSeat, blackoutSignals: priv.blackoutSignals }).toStrictEqual({
          phase,
          seat: seat.seat,
          blackoutPartners: [],
          blackoutMastermindSeat: null,
          blackoutSignals: [],
        });
      }
    }
  });

  it('CON-PRIV-03: contrast, the same phase in mode humans gives a human Infiltrator the blackout fields', () => {
    const snapshot = loaded('humans', 'blackout');
    expect(projectPrivateState(snapshot, humanOf(snapshot, 4)).blackoutPartners).toStrictEqual([0]);
  });
});

describe('CON-PRIV-09: separate objects for two recipients', () => {
  it('CON-PRIV-09: two recipients share no array or object, and none is a reference into the snapshot', () => {
    const snapshot = loaded('humans', 'blackout');
    const first = projectPrivateState(snapshot, humanOf(snapshot, 0));
    const second = projectPrivateState(snapshot, humanOf(snapshot, 4));
    const firstRefs = new Set<object>();
    const secondRefs = new Set<object>();
    const snapshotRefs = new Set<object>();
    collectRefs(first, firstRefs);
    collectRefs(second, secondRefs);
    collectRefs(snapshot, snapshotRefs);
    expect([...firstRefs].filter((ref) => secondRefs.has(ref))).toStrictEqual([]);
    expect([...firstRefs].filter((ref) => snapshotRefs.has(ref))).toStrictEqual([]);
    expect([...secondRefs].filter((ref) => snapshotRefs.has(ref))).toStrictEqual([]);
  });

  it('CON-PRIV-09: mutating one recipient leaves the other and a fresh recomputation of the other unchanged', () => {
    const snapshot = loaded('humans', 'blackout');
    const first = projectPrivateState(snapshot, humanOf(snapshot, 0));
    const second = projectPrivateState(snapshot, humanOf(snapshot, 4));
    const secondBefore = structuredClone(second);
    const firstBefore = structuredClone(first);
    first.blackoutPartners.push(9);
    first.blackoutSignals[0]!.at = 1;
    first.examinations.push({ seat: 1, team: 'hunter', blackout: 1 });
    expect(second).toStrictEqual(secondBefore);
    expect(projectPrivateState(snapshot, humanOf(snapshot, 4))).toStrictEqual(secondBefore);
    expect(projectPrivateState(snapshot, humanOf(snapshot, 0))).toStrictEqual(firstBefore);
  });

  it('CON-PRIV-09: a call does not mutate the snapshot, which stays deep-equal to a clone taken before', () => {
    const snapshot = loaded('humans', 'blackout');
    const before = structuredClone(snapshot);
    for (const seat of snapshot.seats.filter((s) => !s.isAI)) {
      projectPrivateState(snapshot, humanOf(snapshot, seat.seat));
    }
    projectPrivateState(snapshot, UNKNOWN_HUMAN_ID);
    expect(snapshot).toStrictEqual(before);
  });

  it('CON-PRIV-09: the projection depends only on the snapshot and humanId, so a repeat call after a rebuilt snapshot is deep-equal (reconnect)', () => {
    const first = projectPrivateState(loaded('humans', 'day_discussion'), humanOf(loaded('humans', 'day_discussion'), 0));
    const again = projectPrivateState(loaded('humans', 'day_discussion'), humanOf(loaded('humans', 'day_discussion'), 0));
    expect(again).toStrictEqual(first);
    expect(again).not.toBe(first);
  });
});

describe('CON-PRIV-01: every projection passes the strict schema and has exactly 17 keys', () => {
  for (const mode of MODES) {
    for (const phase of ORDER) {
      it(`CON-PRIV-01: mode ${mode} phase ${phase} passes PrivateStateSchema for every human and for a seatless id`, () => {
        const snapshot = loaded(mode, phase);
        const humans = snapshot.seats.filter((s) => !s.isAI);
        expect(humans.length).toBeGreaterThan(0);
        for (const seat of humans) {
          const priv = projectPrivateState(snapshot, humanOf(snapshot, seat.seat));
          expect({ mode, phase, seat: seat.seat, keys: Object.keys(priv).sort() }).toStrictEqual({
            mode,
            phase,
            seat: seat.seat,
            keys: PRIVATE_KEYS,
          });
          expect(PrivateStateSchema.safeParse(priv).success).toBe(true);
        }
        const seatless = projectPrivateState(snapshot, UNKNOWN_HUMAN_ID);
        expect(Object.keys(seatless).sort()).toStrictEqual(PRIVATE_KEYS);
        expect(PrivateStateSchema.safeParse(seatless).success).toBe(true);
      });
    }
  }

  it('CON-PRIV-01: contrast, a projection with one extra key fails the strict schema', () => {
    const snapshot = loaded('humans', 'blackout');
    const priv = projectPrivateState(snapshot, humanOf(snapshot, 4));
    expect(PrivateStateSchema.safeParse({ ...priv, extra: 1 }).success).toBe(false);
  });
});

/** Adds every object and array reachable from `value` to `out`. */
function collectRefs(value: unknown, out: Set<object>): void {
  if (value === null || typeof value !== 'object' || out.has(value)) {
    return;
  }
  out.add(value);
  for (const child of Object.values(value)) {
    collectRefs(child, out);
  }
}

/** Maps the oracle's own observation to PrivateState field names. */
function fromOracle(own: OwnObservation): PrivateState {
  return {
    yourSeat: own.seat,
    role: own.role,
    partnerCount: own.partnerCount,
    blackoutPartners: own.blackoutPartners,
    examinations: own.examinations,
    submitted: own.submitted,
    sentText: own.sentText,
    yourAccusations: own.yourAccusations,
    yourVote: own.yourVote,
    statusVoteRaised: own.statusVoteRaised,
    blackoutTarget: own.blackoutTarget,
    isMastermind: own.isMastermind,
    blackoutMastermindSeat: own.blackoutMastermindSeat,
    blackoutSignals: own.blackoutSignals,
    challengeRaised: own.challengeRaised,
    challengeChoice: own.challengeChoice,
    canAct: own.canAct,
  };
}

describe('CON-PRIV-01..09: the projection agrees with the privateObservation oracle', () => {
  for (const mode of MODES) {
    for (const phase of ORDER) {
      it(`CON-PRIV-01: mode ${mode} phase ${phase} matches privateObservation(...).own for every human`, () => {
        const snapshot = loaded(mode, phase);
        for (const seat of snapshot.seats.filter((s) => !s.isAI)) {
          const humanId = humanOf(snapshot, seat.seat);
          const observed = privateObservation(snapshot, humanId).own;
          expect(observed).not.toBeNull();
          expect({ mode, phase, seat: seat.seat, priv: projectPrivateState(snapshot, humanId) }).toStrictEqual({
            mode,
            phase,
            seat: seat.seat,
            priv: fromOracle(observed as OwnObservation),
          });
        }
      });
    }
  }

  it('CON-PRIV-02: the oracle has no own observation for a seatless id, as the projection returns the empty state', () => {
    const snapshot = loaded('humans', 'blackout');
    expect(privateObservation(snapshot, UNKNOWN_HUMAN_ID).own).toBeNull();
    expect(projectPrivateState(snapshot, UNKNOWN_HUMAN_ID)).toStrictEqual(EMPTY_LITERAL);
  });
});

describe('CON-PRIV-06, CON-PRIV-08: another speaker\'s text never reaches a recipient', () => {
  it('CON-PRIV-06: the marker appears in the serialized state of the open speaker only, in day_discussion and day_trial', () => {
    for (const mode of MODES) {
      for (const phase of ['day_discussion', 'day_trial'] as const) {
        const snapshot = loaded(mode, phase);
        for (const seat of snapshot.seats.filter((s) => !s.isAI)) {
          const serialized = JSON.stringify(projectPrivateState(snapshot, humanOf(snapshot, seat.seat)));
          const isSpeaker = seat.seat === 2;
          expect({ mode, phase, seat: seat.seat, found: serialized.includes(PENDING_MARKER) }).toStrictEqual({
            mode,
            phase,
            seat: seat.seat,
            found: isSpeaker && mode === 'ai',
          });
        }
      }
    }
  });

  it('CON-PRIV-06: a reviewing speaker (turn not open) keeps submitted and its own sentText, as in G', () => {
    const base = loaded('ai', 'day_discussion');
    const snapshot: TableSnapshot = { ...base, turn: base.turn === null ? null : { ...base.turn, open: false } };
    const priv = projectPrivateState(snapshot, humanOf(snapshot, 2));
    expect(priv.submitted).toBe(true);
    expect(priv.sentText).toBe(PENDING_MARKER);
  });

  it('CON-PRIV-06: a settled draft or the AI answer queues pendingText only, so the speaker is not told it was sent', () => {
    const base = loaded('ai', 'day_discussion');
    const snapshot: TableSnapshot = {
      ...base,
      turn: base.turn === null ? null : { ...base.turn, pendingText: PENDING_MARKER, sentText: null },
    };
    const priv = projectPrivateState(snapshot, humanOf(snapshot, 2));
    expect(priv.submitted).toBe(false);
    expect(priv.sentText).toBeNull();
    expect(JSON.stringify(priv)).not.toContain(PENDING_MARKER);
  });

  it('CON-PRIV-06: a speaker who has not sent anything has submitted false and sentText null', () => {
    const base = loaded('ai', 'day_discussion');
    const snapshot: TableSnapshot = { ...base, turn: base.turn === null ? null : { ...base.turn, pendingText: null, sentText: null } };
    const priv = projectPrivateState(snapshot, humanOf(snapshot, 2));
    expect(priv.submitted).toBe(false);
    expect(priv.sentText).toBeNull();
  });

  it('CON-PRIV-08: other seats\' ballots, marks and picks never appear in a recipient\'s serialized state', () => {
    const snapshot = loaded('humans', 'blackout');
    const ballotOfSeatOne = snapshot.vote.ballots.find((b) => b.voterSeat === 1);
    expect(ballotOfSeatOne?.targetSeat).toBe(2);
    const serialized = JSON.stringify(projectPrivateState(snapshot, humanOf(snapshot, 0)));
    // Seat 4's pick reaches seat 0 as a shared blackout signal (CON-PRIV-03). Seat 0 sees no
    // other seat's ballot outside the vote phase.
    expect(serialized).toContain('"fromSeat":4');
    expect(serialized).not.toContain('"yourVote":2');
  });

  it('CON-PRIV-08: in day_vote a recipient sees its own ballot (5) and never another seat\'s ballot (2)', () => {
    const snapshot = loaded('humans', 'day_vote');
    const serialized = JSON.stringify(projectPrivateState(snapshot, humanOf(snapshot, 0)));
    expect(serialized).toContain('"yourVote":5');
    expect(serialized).not.toContain('"yourVote":2');
  });
});

describe('CON-PRIV-10: recipients\' results depend only on their own private Authorized_Observation', () => {
  it('CON-PRIV-10: for each private pair generator, equal oracle observations give deep-equal projections', () => {
    let applied = 0;
    for (const mode of MODES) {
      for (const phase of ORDER) {
        for (const base of challengeStageVariants(loaded(mode, phase))) {
          for (const seat of base.seats.filter((s) => !s.isAI)) {
            const humanId = humanOf(base, seat.seat);
            for (const [name, generate] of Object.entries(PRIVATE_PAIR_GENERATORS)) {
              const other = generate(base, humanId, 11);
              if (other === null) {
                continue;
              }
              applied += 1;
              const label = { mode, phase, seat: seat.seat, name };
              expect({ ...label, own: privateObservation(other, humanId).own }).toStrictEqual({
                ...label,
                own: privateObservation(base, humanId).own,
              });
              expect({ ...label, priv: projectPrivateState(other, humanId) }).toStrictEqual({
                ...label,
                priv: projectPrivateState(base, humanId),
              });
            }
          }
        }
      }
    }
    expect(applied).toBeGreaterThan(0);
  });
});

/** The snapshot as it is, and copies with the challenge in the call and speaking stages. */
function challengeStageVariants(snapshot: TableSnapshot): TableSnapshot[] {
  if (snapshot.challenge === null) {
    return [snapshot];
  }
  return [
    snapshot,
    withChallenge(snapshot, { ...snapshot.challenge, stage: 'call', holderChoice: null }),
    withChallenge(snapshot, { ...snapshot.challenge, stage: 'speaking', holderChoice: null }),
  ];
}
