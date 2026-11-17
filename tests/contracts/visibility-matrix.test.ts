import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import { projectPrivateState, projectPublicState } from '../../src/server/projection.js';
import type {
  AccusationResult,
  ChallengeState,
  FinalReveal,
  GameConfig,
  InfiltratorSide,
  Phase,
  PrivateState,
  PublicPlayer,
  PublicState,
  Reveal,
  Role,
  TableSnapshot,
  VoteResult,
} from '../../src/shared/protocol.js';
import { buildTable, withEliminated, withPhase } from '../helpers/snapshots.js';

// Visibility matrix (CON-TEST-03). Every expected value below is a literal typed from
// build/04-protocol-and-state.md sections 4 and 5 and build/03-game-rules.md section 17.
// Nothing here is computed by the projection under test.
//
// Every snapshot starts from one planted base per mode (PLANTED). The base fills every gated
// field with non-empty data, in every phase. Only the phase, the phase's own ungated counters
// (dayNumber, discussionRound), the speaking turn's open flag, the accusation reveal flag and
// the discussion challenge stage vary. A projection that leaks a field outside its gate therefore
// shows the planted value in a row whose literal expects null or [].

type Mode = InfiltratorSide;
type Variant = 'default' | 'call' | 'grant' | 'hidden' | 'revealed';

const MODES: readonly Mode[] = ['ai', 'humans'];

/** Phases in build/03 section 2.5 order. Every row names one of these. */
const PHASE_ORDER: readonly Phase[] = [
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

// ---------------------------------------------------------------------------
// Shared literals
// ---------------------------------------------------------------------------

const NOW = 1_700_000_050_000;
const ROOM = 'KQMT';
const PHASE_ENDS_AT = 1_700_000_020_000;
const TURN_ENDS_AT = 1_700_000_030_000;
const CHALLENGE_ENDS_AT = 1_700_000_009_000;
const REVEAL_AT = 1_700_000_001_234;
const MARKER = 'PENDING-SENTINEL-matrix-1';
const REVEAL_TEXT = 'Maybe the lights were the lie';
const ICEBREAKER = 'Which player would you trust with your keys?';

const NAMES = ['Ash', 'Birch', 'Cedar', 'Dune', 'Ember', 'Fern', 'Gale'] as const;
const LOOKS = [
  { color: '#e63946', skin: '#f1c27d' },
  { color: '#f4a261', skin: '#e0ac69' },
  { color: '#2a9d8f', skin: '#c68642' },
  { color: '#264653', skin: '#8d5524' },
  { color: '#e9c46a', skin: '#ffdbac' },
  { color: '#8ab17d', skin: '#f1c27d' },
  { color: '#6d597a', skin: '#c68642' },
] as const;
/** Public player ids for human seats. AI seats hold null in the snapshot. */
const HUMAN_IDS = [
  '00000000-0000-4000-8000-000000000000',
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000002',
  '00000000-0000-4000-8000-000000000003',
  '00000000-0000-4000-8000-000000000004',
  '00000000-0000-4000-8000-000000000005',
  '00000000-0000-4000-8000-000000000006',
] as const;
const UNKNOWN_HUMAN_ID = '99999999-9999-4999-8999-999999999999';

/** Ungated values per phase (build/04 sections 4 and 5, discussionRound per section 4). */
const PHASE_BASE: Record<Phase, { phase: Phase; dayNumber: number; discussionRound: number }> = {
  lobby: { phase: 'lobby', dayNumber: 0, discussionRound: 0 },
  intro: { phase: 'intro', dayNumber: 0, discussionRound: 0 },
  blackout: { phase: 'blackout', dayNumber: 1, discussionRound: 0 },
  lights_on: { phase: 'lights_on', dayNumber: 1, discussionRound: 0 },
  day_status_vote: { phase: 'day_status_vote', dayNumber: 1, discussionRound: 0 },
  day_discussion: { phase: 'day_discussion', dayNumber: 1, discussionRound: 0 },
  day_accuse: { phase: 'day_accuse', dayNumber: 1, discussionRound: 1 },
  day_trial: { phase: 'day_trial', dayNumber: 1, discussionRound: 0 },
  day_vote: { phase: 'day_vote', dayNumber: 1, discussionRound: 1 },
  day_result: { phase: 'day_result', dayNumber: 1, discussionRound: 1 },
  game_over: { phase: 'game_over', dayNumber: 1, discussionRound: 1 },
};

const LAST_REVEAL: Reveal = {
  seat: 1,
  text: REVEAL_TEXT,
  blocked: false,
  passed: false,
  pointAt: null,
  at: REVEAL_AT,
};

const CONFIG_AI: GameConfig = {
  infiltratorSide: 'ai',
  humanCount: 4,
  aiCount: 2,
  turnSeconds: 30,
  discussionRounds: 1,
  accuseSeconds: 25,
  voteSeconds: 30,
  blackoutRoundSeconds: 15,
  blackoutRounds: 2,
  maxMessageChars: 240,
  enableGuardian: true,
  enableExaminer: true,
  startWithDay: true,
  statusReports: false,
  icebreaker: true,
  challenges: true,
  challengeSeconds: 30,
  aiModels: [],
};
const CONFIG_HUMANS: GameConfig = { ...CONFIG_AI, infiltratorSide: 'humans', humanCount: 3, aiCount: 4 };

// ---------------------------------------------------------------------------
// Mode fixtures
// Mode 'ai': seats 0 Hunter (human), 1 Infiltrator (AI, Mastermind), 2 Guardian (human, speaker),
//            3 Examiner (human), 4 Infiltrator (AI), 5 Hunter (human, eliminated by vote).
// Mode 'humans': seats 0 Infiltrator (human, Mastermind, speaker), 1 Guardian (AI), 2 Hunter (AI),
//            3 Infiltrator (human), 4 Examiner (AI), 5 Hunter (AI), 6 Infiltrator (human, eliminated by blackout).
// ---------------------------------------------------------------------------

const AR_AI: AccusationResult = {
  tallies: [
    { seat: 1, accusers: [0, 2], eligible: 5, onTrial: false },
    { seat: 2, accusers: [0, 3, 4], eligible: 5, onTrial: true },
  ],
  suspects: [2],
};
const AR_HUMANS: AccusationResult = {
  tallies: [
    { seat: 0, accusers: [2, 5], eligible: 6, onTrial: true },
    { seat: 2, accusers: [0], eligible: 6, onTrial: false },
    { seat: 5, accusers: [0, 3], eligible: 6, onTrial: true },
  ],
  suspects: [0, 5],
};
const VR_AI: VoteResult = {
  votes: [
    { voterSeat: 0, targetSeat: 2 },
    { voterSeat: 1, targetSeat: null },
    { voterSeat: 2, targetSeat: null },
    { voterSeat: 3, targetSeat: null },
    { voterSeat: 4, targetSeat: 2 },
  ],
  eliminatedSeat: null,
  tie: false,
};
const VR_HUMANS: VoteResult = {
  votes: [
    { voterSeat: 0, targetSeat: 5 },
    { voterSeat: 1, targetSeat: 0 },
    { voterSeat: 2, targetSeat: null },
    { voterSeat: 3, targetSeat: 0 },
    { voterSeat: 4, targetSeat: 5 },
    { voterSeat: 5, targetSeat: 0 },
  ],
  eliminatedSeat: null,
  tie: false,
};

interface ModeFixture {
  layout: readonly Role[];
  humans: number;
  ais: number;
  config: GameConfig;
  eliminated: { seat: number; by: 'vote' | 'blackout' };
  mastermind: number;
  speaker: number;
  eligible: number;
  required: number;
  statusRaised: number[];
  challengeRaised: number[];
  challenger: number;
  early: number[];
  picks: { fromSeat: number; targetSeat: number | null; at: number }[];
  powerTargets: { seat: number; targetSeat: number | null }[];
  examinations: TableSnapshot['examinations'];
  marks: { accuserSeat: number; targetSeat: number }[];
  ballots: { voterSeat: number; targetSeat: number | null }[];
  candidate: number;
  hands: { seat: number; voters: number[] }[];
  upcoming: number[];
  challengesUsed: number[];
  suspects: number[];
  accusation: AccusationResult;
  voteResult: VoteResult;
}

const FIXTURE: Record<Mode, ModeFixture> = {
  ai: {
    layout: ['hunter', 'infiltrator', 'guardian', 'examiner', 'infiltrator', 'hunter'],
    humans: 4,
    ais: 2,
    config: CONFIG_AI,
    eliminated: { seat: 5, by: 'vote' },
    mastermind: 1,
    speaker: 2,
    eligible: 5,
    required: 3,
    statusRaised: [0, 3],
    challengeRaised: [0, 3],
    challenger: 0,
    early: [1],
    picks: [
      { fromSeat: 1, targetSeat: 3, at: 1_700_000_000_101 },
      { fromSeat: 4, targetSeat: 0, at: 1_700_000_000_104 },
    ],
    powerTargets: [
      { seat: 2, targetSeat: 5 },
      { seat: 3, targetSeat: 1 },
    ],
    examinations: [
      { examinerSeat: 3, seat: 1, team: 'infiltrator', blackout: 1 },
      { examinerSeat: 3, seat: 5, team: 'hunter', blackout: 2 },
    ],
    marks: [
      { accuserSeat: 0, targetSeat: 2 },
      { accuserSeat: 0, targetSeat: 1 },
      { accuserSeat: 3, targetSeat: 2 },
      { accuserSeat: 2, targetSeat: 1 },
      { accuserSeat: 4, targetSeat: 2 },
    ],
    ballots: [
      { voterSeat: 0, targetSeat: 2 },
      { voterSeat: 1, targetSeat: null },
      { voterSeat: 2, targetSeat: null },
      { voterSeat: 3, targetSeat: null },
      { voterSeat: 4, targetSeat: 2 },
    ],
    candidate: 2,
    hands: [{ seat: 2, voters: [0, 4] }],
    upcoming: [0, 3],
    challengesUsed: [1, 4],
    suspects: [2],
    accusation: AR_AI,
    voteResult: VR_AI,
  },
  humans: {
    layout: ['infiltrator', 'guardian', 'hunter', 'infiltrator', 'examiner', 'hunter', 'infiltrator'],
    humans: 3,
    ais: 4,
    config: CONFIG_HUMANS,
    eliminated: { seat: 6, by: 'blackout' },
    mastermind: 0,
    speaker: 0,
    eligible: 6,
    required: 4,
    statusRaised: [0, 3],
    challengeRaised: [3, 5],
    challenger: 3,
    early: [2],
    picks: [
      { fromSeat: 0, targetSeat: 5, at: 1_700_000_000_201 },
      { fromSeat: 3, targetSeat: 1, at: 1_700_000_000_203 },
      { fromSeat: 6, targetSeat: 0, at: 1_700_000_000_206 },
    ],
    powerTargets: [
      { seat: 1, targetSeat: 4 },
      { seat: 4, targetSeat: 0 },
    ],
    examinations: [{ examinerSeat: 4, seat: 0, team: 'infiltrator', blackout: 1 }],
    marks: [
      { accuserSeat: 0, targetSeat: 5 },
      { accuserSeat: 0, targetSeat: 2 },
      { accuserSeat: 3, targetSeat: 5 },
      { accuserSeat: 5, targetSeat: 0 },
      { accuserSeat: 2, targetSeat: 0 },
    ],
    ballots: [
      { voterSeat: 0, targetSeat: 5 },
      { voterSeat: 1, targetSeat: 0 },
      { voterSeat: 2, targetSeat: null },
      { voterSeat: 3, targetSeat: 0 },
      { voterSeat: 4, targetSeat: 5 },
      { voterSeat: 5, targetSeat: 0 },
    ],
    candidate: 0,
    hands: [{ seat: 0, voters: [1, 3, 5] }],
    upcoming: [3, 5],
    challengesUsed: [1, 4],
    suspects: [0, 5],
    accusation: AR_HUMANS,
    voteResult: VR_HUMANS,
  },
};

/**
 * One planted base per mode. Every gated field holds non-empty data here, in every phase.
 * Built once from buildTable (seed 7, fixed layout), then every seat's identity is fixed and
 * every hidden and gated field is set from FIXTURE. The base is never handed out directly:
 * `loaded` clones it.
 */
function plantedBase(mode: Mode): TableSnapshot {
  const fx = FIXTURE[mode];
  const built = buildTable({
    mode,
    humans: fx.humans,
    ais: fx.ais,
    phase: 'day_discussion',
    seed: 7,
    layout: fx.layout,
  });
  // buildTable may eliminate a vote candidate by itself. Reset every seat, then apply this mode's
  // single fixed elimination.
  const allAlive: TableSnapshot = {
    ...built,
    seats: built.seats.map((seat) => ({ ...seat, alive: true, eliminatedBy: null })),
  };
  const settled = withEliminated(allAlive, fx.eliminated.seat, fx.eliminated.by);
  return {
    ...settled,
    roomCode: ROOM,
    statusReportsRemaining: 2,
    config: structuredClone(fx.config),
    seats: settled.seats.map((seat) => ({
      ...seat,
      codename: NAMES[seat.seat] as string,
      look: { ...(LOOKS[seat.seat] as (typeof LOOKS)[number]) },
      humanId: seat.isAI ? null : (HUMAN_IDS[seat.seat] as string),
    })),
    phaseEndsAt: PHASE_ENDS_AT,
    turn: { speakerSeat: fx.speaker, endsAt: TURN_ENDS_AT, open: true, pendingText: MARKER, sentText: MARKER },
    upcomingSpeakers: [...fx.upcoming],
    blackoutRound: 2,
    statusVote: {
      raisedSeats: [...fx.statusRaised],
      eligible: fx.eligible,
      required: fx.required,
      open: true,
      resolved: false,
      approved: null,
    },
    latestStatusReport: null,
    icebreaker: { question: ICEBREAKER },
    challenge: {
      stage: 'grant',
      holderSeat: fx.speaker,
      raisedSeats: [...fx.challengeRaised],
      challengerSeat: fx.challenger,
      endsAt: CHALLENGE_ENDS_AT,
      holderChoice: 'keep',
    },
    earlyChallengeHands: [...fx.early],
    challengesUsed: [...fx.challengesUsed],
    lastReveal: { ...LAST_REVEAL },
    reviewing: true,
    accusationMarks: fx.marks.map((m) => ({ ...m })),
    accusationsRevealed: true,
    accusationResult: structuredClone(fx.accusation),
    suspects: [...fx.suspects],
    vote: {
      candidateSeat: fx.candidate,
      hands: fx.hands.map((h) => ({ seat: h.seat, voters: [...h.voters] })),
      handsUp: true,
      ballots: fx.ballots.map((b) => ({ ...b })),
      result: structuredClone(fx.voteResult),
    },
    mastermindSeat: fx.mastermind,
    blackoutPicks: fx.picks.map((p) => ({ ...p })),
    powerTargets: fx.powerTargets.map((p) => ({ ...p })),
    examinations: fx.examinations.map((e) => ({ ...e })),
    winner: 'infiltrator',
  };
}

const PLANTED: Record<Mode, TableSnapshot> = { ai: plantedBase('ai'), humans: plantedBase('humans') };

/**
 * The planted base in one phase. Only these fields vary by phase:
 * - dayNumber and discussionRound (PHASE_BASE);
 * - turn.open, true only in day_discussion (a speaking turn is open for its speaker; trial is the
 *   review after input closed, and no other phase has an open turn);
 * - accusationsRevealed: false in day_accuse with variant 'hidden', true elsewhere;
 * - the discussion challenge stage: 'call' or 'grant' (default grant).
 */
function loaded(mode: Mode, phase: Phase, variant: Variant = 'default'): TableSnapshot {
  const snapshot = withPhase(PLANTED[mode], phase);
  snapshot.dayNumber = PHASE_BASE[phase].dayNumber;
  snapshot.discussionRound = PHASE_BASE[phase].discussionRound;
  if (snapshot.turn !== null) {
    snapshot.turn.open = phase === 'day_discussion';
  }
  snapshot.accusationsRevealed = phase === 'day_accuse' ? variant === 'revealed' : true;
  if (phase === 'day_discussion' && variant === 'call' && snapshot.challenge !== null) {
    snapshot.challenge = { ...snapshot.challenge, stage: 'call', challengerSeat: null, holderChoice: null };
  }
  return snapshot;
}

// ---------------------------------------------------------------------------
// Public expectations
// ---------------------------------------------------------------------------

const PLAYERS_AI: PublicPlayer[] = [
  { seat: 0, codename: 'Ash', look: { color: '#e63946', skin: '#f1c27d' }, alive: true, eliminatedBy: null, revealedRole: null },
  { seat: 1, codename: 'Birch', look: { color: '#f4a261', skin: '#e0ac69' }, alive: true, eliminatedBy: null, revealedRole: null },
  { seat: 2, codename: 'Cedar', look: { color: '#2a9d8f', skin: '#c68642' }, alive: true, eliminatedBy: null, revealedRole: null },
  { seat: 3, codename: 'Dune', look: { color: '#264653', skin: '#8d5524' }, alive: true, eliminatedBy: null, revealedRole: null },
  { seat: 4, codename: 'Ember', look: { color: '#e9c46a', skin: '#ffdbac' }, alive: true, eliminatedBy: null, revealedRole: null },
  { seat: 5, codename: 'Fern', look: { color: '#8ab17d', skin: '#f1c27d' }, alive: false, eliminatedBy: 'vote', revealedRole: null },
];
const PLAYERS_AI_OVER: PublicPlayer[] = PLAYERS_AI.map((p, i) => ({
  ...p,
  revealedRole: (['hunter', 'infiltrator', 'guardian', 'examiner', 'infiltrator', 'hunter'] as const)[i] as Role,
}));
const PLAYERS_HUMANS: PublicPlayer[] = [
  { seat: 0, codename: 'Ash', look: { color: '#e63946', skin: '#f1c27d' }, alive: true, eliminatedBy: null, revealedRole: null },
  { seat: 1, codename: 'Birch', look: { color: '#f4a261', skin: '#e0ac69' }, alive: true, eliminatedBy: null, revealedRole: null },
  { seat: 2, codename: 'Cedar', look: { color: '#2a9d8f', skin: '#c68642' }, alive: true, eliminatedBy: null, revealedRole: null },
  { seat: 3, codename: 'Dune', look: { color: '#264653', skin: '#8d5524' }, alive: true, eliminatedBy: null, revealedRole: null },
  { seat: 4, codename: 'Ember', look: { color: '#e9c46a', skin: '#ffdbac' }, alive: true, eliminatedBy: null, revealedRole: null },
  { seat: 5, codename: 'Fern', look: { color: '#8ab17d', skin: '#f1c27d' }, alive: true, eliminatedBy: null, revealedRole: null },
  { seat: 6, codename: 'Gale', look: { color: '#6d597a', skin: '#c68642' }, alive: false, eliminatedBy: 'blackout', revealedRole: null },
];
const PLAYERS_HUMANS_OVER: PublicPlayer[] = PLAYERS_HUMANS.map((p, i) => ({
  ...p,
  revealedRole: (['infiltrator', 'guardian', 'hunter', 'infiltrator', 'examiner', 'hunter', 'infiltrator'] as const)[i] as Role,
}));

/** Every public field at its empty value for each mode. Phase-dependent fields come from PHASE_BASE. */
const PUBLIC_EMPTY: Record<Mode, PublicState> = {
  ai: {
    roomCode: ROOM,
    phase: 'lobby',
    dayNumber: 0,
    statusReportsRemaining: 2,
    statusVote: null,
    latestStatusReport: null,
    players: PLAYERS_AI,
    phaseEndsAt: PHASE_ENDS_AT,
    currentSpeakerSeat: null,
    turnEndsAt: null,
    upcomingSpeakers: [],
    discussionRound: 0,
    blackoutRound: 0,
    icebreaker: null,
    challenge: null,
    challengesUsed: [],
    lastReveal: null,
    reviewing: false,
    voteCandidateSeat: null,
    hands: [],
    handsUp: false,
    suspects: [],
    accusationsRevealed: false,
    winner: null,
    finalPlayers: [],
    accusationResult: null,
    voteResult: null,
    config: CONFIG_AI,
    serverNow: NOW,
  },
  humans: {
    roomCode: ROOM,
    phase: 'lobby',
    dayNumber: 0,
    statusReportsRemaining: 2,
    statusVote: null,
    latestStatusReport: null,
    players: PLAYERS_HUMANS,
    phaseEndsAt: PHASE_ENDS_AT,
    currentSpeakerSeat: null,
    turnEndsAt: null,
    upcomingSpeakers: [],
    discussionRound: 0,
    blackoutRound: 0,
    icebreaker: null,
    challenge: null,
    challengesUsed: [],
    lastReveal: null,
    reviewing: false,
    voteCandidateSeat: null,
    hands: [],
    handsUp: false,
    suspects: [],
    accusationsRevealed: false,
    winner: null,
    finalPlayers: [],
    accusationResult: null,
    voteResult: null,
    config: CONFIG_HUMANS,
    serverNow: NOW,
  },
};

const FINAL_AI: FinalReveal[] = [
  { seat: 0, codename: 'Ash', role: 'hunter', isAI: false, alive: true },
  { seat: 1, codename: 'Birch', role: 'infiltrator', isAI: true, alive: true },
  { seat: 2, codename: 'Cedar', role: 'guardian', isAI: false, alive: true },
  { seat: 3, codename: 'Dune', role: 'examiner', isAI: false, alive: true },
  { seat: 4, codename: 'Ember', role: 'infiltrator', isAI: true, alive: true },
  { seat: 5, codename: 'Fern', role: 'hunter', isAI: false, alive: false },
];
const FINAL_HUMANS: FinalReveal[] = [
  { seat: 0, codename: 'Ash', role: 'infiltrator', isAI: false, alive: true },
  { seat: 1, codename: 'Birch', role: 'guardian', isAI: true, alive: true },
  { seat: 2, codename: 'Cedar', role: 'hunter', isAI: true, alive: true },
  { seat: 3, codename: 'Dune', role: 'infiltrator', isAI: false, alive: true },
  { seat: 4, codename: 'Ember', role: 'examiner', isAI: true, alive: true },
  { seat: 5, codename: 'Fern', role: 'hunter', isAI: true, alive: true },
  { seat: 6, codename: 'Gale', role: 'infiltrator', isAI: false, alive: false },
];

/** Literal challenge objects (public ChallengeState, build/04 section 6). */
const CHALLENGE_AI_CALL: ChallengeState = { stage: 'call', holderSeat: 2, hands: [], challengerSeat: null, endsAt: CHALLENGE_ENDS_AT };
const CHALLENGE_AI_GRANT: ChallengeState = { stage: 'grant', holderSeat: 2, hands: [0, 3], challengerSeat: 0, endsAt: CHALLENGE_ENDS_AT };
const CHALLENGE_HUMANS_CALL: ChallengeState = { stage: 'call', holderSeat: 0, hands: [], challengerSeat: null, endsAt: CHALLENGE_ENDS_AT };
const CHALLENGE_HUMANS_GRANT: ChallengeState = { stage: 'grant', holderSeat: 0, hands: [3, 5], challengerSeat: 3, endsAt: CHALLENGE_ENDS_AT };

interface PublicRow {
  mode: Mode;
  phase: Phase;
  variant?: 'call' | 'grant' | 'hidden' | 'revealed';
  /** Non-empty public fields only. Every other field must equal its empty value. */
  fields: Partial<PublicState>;
}

const PUBLIC_ROWS: readonly PublicRow[] = [
  // mode ai
  { mode: 'ai', phase: 'lobby', fields: {} },
  { mode: 'ai', phase: 'intro', fields: {} },
  { mode: 'ai', phase: 'blackout', fields: { blackoutRound: 2 } },
  { mode: 'ai', phase: 'lights_on', fields: {} },
  { mode: 'ai', phase: 'day_status_vote', fields: { statusVote: { hands: [0, 3], eligible: 5, required: 3, resolved: false, approved: null } } },
  {
    mode: 'ai',
    phase: 'day_discussion',
    variant: 'call',
    fields: {
      currentSpeakerSeat: 2,
      turnEndsAt: TURN_ENDS_AT,
      upcomingSpeakers: [0, 3],
      icebreaker: { question: ICEBREAKER },
      challenge: CHALLENGE_AI_CALL,
      challengesUsed: [1, 4],
      lastReveal: { ...LAST_REVEAL },
      reviewing: true,
      accusationResult: AR_AI,
    },
  },
  {
    mode: 'ai',
    phase: 'day_discussion',
    variant: 'grant',
    fields: {
      currentSpeakerSeat: 2,
      turnEndsAt: TURN_ENDS_AT,
      upcomingSpeakers: [0, 3],
      icebreaker: { question: ICEBREAKER },
      challenge: CHALLENGE_AI_GRANT,
      challengesUsed: [1, 4],
      lastReveal: { ...LAST_REVEAL },
      reviewing: true,
      accusationResult: AR_AI,
    },
  },
  { mode: 'ai', phase: 'day_accuse', variant: 'hidden', fields: { accusationsRevealed: false } },
  {
    mode: 'ai',
    phase: 'day_accuse',
    variant: 'revealed',
    fields: { accusationsRevealed: true, suspects: [2], accusationResult: AR_AI },
  },
  {
    mode: 'ai',
    phase: 'day_trial',
    fields: {
      currentSpeakerSeat: 2,
      turnEndsAt: TURN_ENDS_AT,
      upcomingSpeakers: [0, 3],
      lastReveal: { ...LAST_REVEAL },
      reviewing: true,
      suspects: [2],
      accusationResult: AR_AI,
    },
  },
  {
    mode: 'ai',
    phase: 'day_vote',
    fields: {
      voteCandidateSeat: 2,
      hands: [{ seat: 2, voters: [0, 4] }],
      handsUp: true,
      suspects: [2],
      accusationResult: AR_AI,
    },
  },
  {
    mode: 'ai',
    phase: 'day_result',
    fields: { hands: [{ seat: 2, voters: [0, 4] }], suspects: [2], accusationResult: AR_AI, voteResult: VR_AI },
  },
  {
    mode: 'ai',
    phase: 'game_over',
    fields: {
      players: PLAYERS_AI_OVER,
      winner: 'infiltrator',
      finalPlayers: FINAL_AI,
      accusationResult: AR_AI,
      voteResult: VR_AI,
    },
  },
  // mode humans
  { mode: 'humans', phase: 'lobby', fields: {} },
  { mode: 'humans', phase: 'intro', fields: {} },
  { mode: 'humans', phase: 'blackout', fields: { blackoutRound: 2 } },
  { mode: 'humans', phase: 'lights_on', fields: {} },
  { mode: 'humans', phase: 'day_status_vote', fields: { statusVote: { hands: [0, 3], eligible: 6, required: 4, resolved: false, approved: null } } },
  {
    mode: 'humans',
    phase: 'day_discussion',
    variant: 'call',
    fields: {
      currentSpeakerSeat: 0,
      turnEndsAt: TURN_ENDS_AT,
      upcomingSpeakers: [3, 5],
      icebreaker: { question: ICEBREAKER },
      challenge: CHALLENGE_HUMANS_CALL,
      challengesUsed: [1, 4],
      lastReveal: { ...LAST_REVEAL },
      reviewing: true,
      accusationResult: AR_HUMANS,
    },
  },
  {
    mode: 'humans',
    phase: 'day_discussion',
    variant: 'grant',
    fields: {
      currentSpeakerSeat: 0,
      turnEndsAt: TURN_ENDS_AT,
      upcomingSpeakers: [3, 5],
      icebreaker: { question: ICEBREAKER },
      challenge: CHALLENGE_HUMANS_GRANT,
      challengesUsed: [1, 4],
      lastReveal: { ...LAST_REVEAL },
      reviewing: true,
      accusationResult: AR_HUMANS,
    },
  },
  { mode: 'humans', phase: 'day_accuse', variant: 'hidden', fields: { accusationsRevealed: false } },
  {
    mode: 'humans',
    phase: 'day_accuse',
    variant: 'revealed',
    fields: { accusationsRevealed: true, suspects: [0, 5], accusationResult: AR_HUMANS },
  },
  {
    mode: 'humans',
    phase: 'day_trial',
    fields: {
      currentSpeakerSeat: 0,
      turnEndsAt: TURN_ENDS_AT,
      upcomingSpeakers: [3, 5],
      lastReveal: { ...LAST_REVEAL },
      reviewing: true,
      suspects: [0, 5],
      accusationResult: AR_HUMANS,
    },
  },
  {
    mode: 'humans',
    phase: 'day_vote',
    fields: {
      voteCandidateSeat: 0,
      hands: [{ seat: 0, voters: [1, 3, 5] }],
      handsUp: true,
      suspects: [0, 5],
      accusationResult: AR_HUMANS,
    },
  },
  {
    mode: 'humans',
    phase: 'day_result',
    fields: {
      hands: [{ seat: 0, voters: [1, 3, 5] }],
      suspects: [0, 5],
      accusationResult: AR_HUMANS,
      voteResult: VR_HUMANS,
    },
  },
  {
    mode: 'humans',
    phase: 'game_over',
    fields: {
      players: PLAYERS_HUMANS_OVER,
      winner: 'infiltrator',
      finalPlayers: FINAL_HUMANS,
      accusationResult: AR_HUMANS,
      voteResult: VR_HUMANS,
    },
  },
];

function publicExpected(row: PublicRow): PublicState {
  return { ...PUBLIC_EMPTY[row.mode], ...PHASE_BASE[row.phase], ...row.fields } as PublicState;
}

// ---------------------------------------------------------------------------
// Private expectations
// ---------------------------------------------------------------------------

const EMPTY_PRIVATE: PrivateState = {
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

/** The fields each recipient always holds: seat, role, and the always-known Infiltrator facts. */
const ALWAYS: Record<string, Partial<PrivateState>> = {
  hunter: { yourSeat: 0, role: 'hunter' },
  guardian: { yourSeat: 2, role: 'guardian' },
  examiner: {
    yourSeat: 3,
    role: 'examiner',
    examinations: [
      { seat: 1, team: 'infiltrator', blackout: 1 },
      { seat: 5, team: 'hunter', blackout: 2 },
    ],
  },
  elimHunter: { yourSeat: 5, role: 'hunter' },
  mastermind: { yourSeat: 0, role: 'infiltrator', partnerCount: 1, isMastermind: true },
  otherInfiltrator: { yourSeat: 3, role: 'infiltrator', partnerCount: 1 },
  elimInfiltrator: { yourSeat: 6, role: 'infiltrator', partnerCount: 2 },
};

/** The seat of each recipient role in each mode. */
const RECIPIENT_SEAT: Record<Mode, Record<string, number | null>> = {
  ai: { hunter: 0, guardian: 2, examiner: 3, elimHunter: 5, mastermind: null, otherInfiltrator: null, elimInfiltrator: null },
  humans: { hunter: null, guardian: null, examiner: null, elimHunter: null, mastermind: 0, otherInfiltrator: 3, elimInfiltrator: 6 },
};

interface PrivateRow {
  who: string;
  phase: Phase;
  variant?: 'call' | 'grant';
  fields: Partial<PrivateState>;
}

const SENT = { submitted: true, sentText: MARKER } as const;
const BLACKOUT_AI_GUARDIAN = { blackoutTarget: 5, canAct: true } as const;
const SIG_HUMANS_MASTER = [{ fromSeat: 3, targetSeat: 1, at: 1_700_000_000_203 }];
const SIG_HUMANS_OTHER = [{ fromSeat: 0, targetSeat: 5, at: 1_700_000_000_201 }];
const SIG_HUMANS_ELIM = [
  { fromSeat: 0, targetSeat: 5, at: 1_700_000_000_201 },
  { fromSeat: 3, targetSeat: 1, at: 1_700_000_000_203 },
];

const PRIVATE_ROWS: Record<Mode, PrivateRow[]> = {
  ai: [
    // Plain Hunter, seat 0.
    { who: 'hunter', phase: 'lobby', fields: {} },
    { who: 'hunter', phase: 'intro', fields: {} },
    { who: 'hunter', phase: 'blackout', fields: {} },
    { who: 'hunter', phase: 'lights_on', fields: {} },
    { who: 'hunter', phase: 'day_status_vote', fields: { statusVoteRaised: true, canAct: true } },
    { who: 'hunter', phase: 'day_discussion', variant: 'grant', fields: { challengeRaised: true, canAct: true } },
    { who: 'hunter', phase: 'day_accuse', fields: { yourAccusations: [1, 2], canAct: true } },
    { who: 'hunter', phase: 'day_trial', fields: { canAct: true } },
    { who: 'hunter', phase: 'day_vote', fields: { yourVote: 2, canAct: true } },
    { who: 'hunter', phase: 'day_result', fields: { yourVote: 2 } },
    { who: 'hunter', phase: 'game_over', fields: {} },
    // Guardian, seat 2 (speaker in discussion and trial).
    { who: 'guardian', phase: 'lobby', fields: {} },
    { who: 'guardian', phase: 'intro', fields: {} },
    { who: 'guardian', phase: 'blackout', fields: BLACKOUT_AI_GUARDIAN },
    { who: 'guardian', phase: 'lights_on', fields: {} },
    { who: 'guardian', phase: 'day_status_vote', fields: { canAct: true } },
    { who: 'guardian', phase: 'day_discussion', variant: 'call', fields: { ...SENT, canAct: true } },
    { who: 'guardian', phase: 'day_discussion', variant: 'grant', fields: { ...SENT, challengeChoice: 'keep', canAct: true } },
    { who: 'guardian', phase: 'day_accuse', fields: { yourAccusations: [1], canAct: true } },
    { who: 'guardian', phase: 'day_trial', fields: { ...SENT, canAct: true } },
    { who: 'guardian', phase: 'day_vote', fields: { canAct: true } },
    { who: 'guardian', phase: 'day_result', fields: {} },
    { who: 'guardian', phase: 'game_over', fields: {} },
    // Examiner, seat 3.
    { who: 'examiner', phase: 'lobby', fields: {} },
    { who: 'examiner', phase: 'intro', fields: {} },
    { who: 'examiner', phase: 'blackout', fields: { blackoutTarget: 1, canAct: true } },
    { who: 'examiner', phase: 'lights_on', fields: {} },
    { who: 'examiner', phase: 'day_status_vote', fields: { statusVoteRaised: true, canAct: true } },
    { who: 'examiner', phase: 'day_discussion', variant: 'grant', fields: { challengeRaised: true, canAct: true } },
    { who: 'examiner', phase: 'day_accuse', fields: { yourAccusations: [2], canAct: true } },
    { who: 'examiner', phase: 'day_trial', fields: { canAct: true } },
    { who: 'examiner', phase: 'day_vote', fields: { canAct: true } },
    { who: 'examiner', phase: 'day_result', fields: {} },
    { who: 'examiner', phase: 'game_over', fields: {} },
    // Eliminated Hunter, seat 5 (eliminated by vote in every phase).
    ...PHASE_ORDER.map((phase): PrivateRow => ({ who: 'elimHunter', phase, fields: {} })),
  ],
  humans: [
    // Mastermind, seat 0 (speaker in discussion and trial).
    { who: 'mastermind', phase: 'lobby', fields: {} },
    { who: 'mastermind', phase: 'intro', fields: {} },
    {
      who: 'mastermind',
      phase: 'blackout',
      fields: { blackoutPartners: [3], blackoutMastermindSeat: 0, blackoutSignals: SIG_HUMANS_MASTER, blackoutTarget: 5, canAct: true },
    },
    { who: 'mastermind', phase: 'lights_on', fields: {} },
    { who: 'mastermind', phase: 'day_status_vote', fields: { statusVoteRaised: true, canAct: true } },
    { who: 'mastermind', phase: 'day_discussion', variant: 'call', fields: { ...SENT, canAct: true } },
    { who: 'mastermind', phase: 'day_discussion', variant: 'grant', fields: { ...SENT, challengeChoice: 'keep', canAct: true } },
    { who: 'mastermind', phase: 'day_accuse', fields: { yourAccusations: [2, 5], canAct: true } },
    { who: 'mastermind', phase: 'day_trial', fields: { ...SENT, canAct: true } },
    { who: 'mastermind', phase: 'day_vote', fields: { yourVote: 5, canAct: true } },
    { who: 'mastermind', phase: 'day_result', fields: { yourVote: 5 } },
    { who: 'mastermind', phase: 'game_over', fields: {} },
    // Other Infiltrator, seat 3.
    { who: 'otherInfiltrator', phase: 'lobby', fields: {} },
    { who: 'otherInfiltrator', phase: 'intro', fields: {} },
    {
      who: 'otherInfiltrator',
      phase: 'blackout',
      fields: { blackoutPartners: [0], blackoutMastermindSeat: 0, blackoutSignals: SIG_HUMANS_OTHER, blackoutTarget: 1, canAct: true },
    },
    { who: 'otherInfiltrator', phase: 'lights_on', fields: {} },
    { who: 'otherInfiltrator', phase: 'day_status_vote', fields: { statusVoteRaised: true, canAct: true } },
    { who: 'otherInfiltrator', phase: 'day_discussion', variant: 'call', fields: { challengeRaised: true, canAct: true } },
    { who: 'otherInfiltrator', phase: 'day_discussion', variant: 'grant', fields: { challengeRaised: true, canAct: true } },
    { who: 'otherInfiltrator', phase: 'day_accuse', fields: { yourAccusations: [5], canAct: true } },
    { who: 'otherInfiltrator', phase: 'day_trial', fields: { canAct: true } },
    { who: 'otherInfiltrator', phase: 'day_vote', fields: { yourVote: 0, canAct: true } },
    { who: 'otherInfiltrator', phase: 'day_result', fields: { yourVote: 0 } },
    { who: 'otherInfiltrator', phase: 'game_over', fields: {} },
    // Eliminated Infiltrator, seat 6 (eliminated by blackout in every phase).
    {
      who: 'elimInfiltrator',
      phase: 'blackout',
      fields: { blackoutPartners: [0, 3], blackoutMastermindSeat: 0, blackoutSignals: SIG_HUMANS_ELIM, blackoutTarget: 0 },
    },
    ...PHASE_ORDER.filter((phase) => phase !== 'blackout').map((phase): PrivateRow => ({ who: 'elimInfiltrator', phase, fields: {} })),
  ],
};

function privateExpected(row: PrivateRow): PrivateState {
  return { ...EMPTY_PRIVATE, ...ALWAYS[row.who], ...row.fields } as PrivateState;
}

/** Literal humanId for a recipient seat. Throws for an AI seat so a test cannot mislabel one. */
function humanOf(snapshot: TableSnapshot, seat: number): string {
  const id = snapshot.seats[seat]?.humanId;
  if (typeof id !== 'string') {
    throw new RangeError(`seat ${seat} is not a human seat`);
  }
  return id;
}

function roundTrip(snapshot: TableSnapshot): TableSnapshot {
  return JSON.parse(JSON.stringify(snapshot)) as TableSnapshot;
}

// ---------------------------------------------------------------------------
// Row checks. Each check returns mismatch descriptions, so the real projections and the
// control wrappers below go through the same code. An empty list means every row matched.
// ---------------------------------------------------------------------------

type PublicProjector = (snapshot: TableSnapshot, serverNow: number) => PublicState;
type PrivateProjector = (snapshot: TableSnapshot, humanId: string) => PrivateState;

function plain(value: object): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function describeValue(value: unknown): string {
  return value === undefined ? 'absent' : JSON.stringify(value);
}

/** One line per field that differs, or that exists on only one side. Key order does not matter. */
function fieldMismatches(expected: Record<string, unknown>, actual: Record<string, unknown>): string[] {
  const keys = [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort();
  return keys.flatMap((key) => {
    const matches =
      key in expected && key in actual && isDeepStrictEqual(expected[key], actual[key]);
    return matches
      ? []
      : [`${key}: expected ${describeValue(expected[key])}, got ${describeValue(actual[key])}`];
  });
}

function publicLabel(row: PublicRow): string {
  return `mode ${row.mode} ${row.phase}${row.variant ? ` (${row.variant})` : ''}`;
}

function privateLabel(mode: Mode, row: PrivateRow): string {
  return `mode ${mode} ${row.who} ${row.phase}${row.variant ? ` (${row.variant})` : ''}`;
}

function publicRowMismatches(row: PublicRow, project: PublicProjector): string[] {
  const snapshot = loaded(row.mode, row.phase, row.variant ?? 'default');
  return fieldMismatches(plain(publicExpected(row)), plain(project(snapshot, NOW)));
}

/** Every public row against one projection. Returns "row: field ..." lines. */
function checkPublicRows(project: PublicProjector): string[] {
  return PUBLIC_ROWS.flatMap((row) =>
    publicRowMismatches(row, project).map((line) => `${publicLabel(row)}: ${line}`),
  );
}

function privateRowMismatches(mode: Mode, row: PrivateRow, project: PrivateProjector): string[] {
  const seat = RECIPIENT_SEAT[mode][row.who];
  if (seat === null || seat === undefined) {
    return ['no human recipient in this mode'];
  }
  const snapshot = loaded(mode, row.phase, row.variant ?? 'default');
  return fieldMismatches(plain(privateExpected(row)), plain(project(snapshot, humanOf(snapshot, seat))));
}

/** Every private row against one projection. Returns "row: field ..." lines. */
function checkPrivateRows(project: PrivateProjector): string[] {
  return MODES.flatMap((mode) =>
    PRIVATE_ROWS[mode].flatMap((row) =>
      privateRowMismatches(mode, row, project).map((line) => `${privateLabel(mode, row)}: ${line}`),
    ),
  );
}

// Control wrappers. Each one leaks a field outside its gate. The row checks must catch them.

/** Leaks statusVote in every phase, as if the day_status_vote gate were missing. */
const ungatedStatusVote: PublicProjector = (snapshot, serverNow) => {
  const vote = snapshot.statusVote;
  return {
    ...projectPublicState(snapshot, serverNow),
    statusVote:
      vote === null
        ? null
        : {
            hands: [...vote.raisedSeats].sort((a, b) => a - b),
            eligible: vote.eligible,
            required: vote.required,
            resolved: vote.resolved,
            approved: vote.approved,
          },
  };
};

/** Leaks the discussion challenge in every phase, as if the day_discussion gate were missing. */
const ungatedChallenge: PublicProjector = (snapshot, serverNow) => {
  const challenge = snapshot.challenge;
  return {
    ...projectPublicState(snapshot, serverNow),
    challenge:
      challenge === null
        ? null
        : {
            stage: challenge.stage,
            holderSeat: challenge.holderSeat,
            hands: challenge.stage === 'call' ? [] : [...challenge.raisedSeats].sort((a, b) => a - b),
            challengerSeat: challenge.challengerSeat,
            endsAt: challenge.endsAt,
          },
  };
};

/** Leaks the recipient's night target outside the blackout phase. */
const leakingBlackoutTarget: PrivateProjector = (snapshot, humanId) => {
  const me = snapshot.seats.find((seat) => seat.humanId !== null && seat.humanId === humanId);
  let leaked: number | null = null;
  if (me !== undefined) {
    leaked =
      me.role === 'infiltrator'
        ? (snapshot.blackoutPicks.find((pick) => pick.fromSeat === me.seat)?.targetSeat ?? null)
        : (snapshot.powerTargets.find((entry) => entry.seat === me.seat)?.targetSeat ?? null);
  }
  return { ...projectPrivateState(snapshot, humanId), blackoutTarget: leaked };
};

// ---------------------------------------------------------------------------
// Public rows
// ---------------------------------------------------------------------------

describe('CON-TEST-03, CON-PUB-04: public state rows, serialized, per mode and phase', () => {
  for (const row of PUBLIC_ROWS) {
    const name = `CON-TEST-03, CON-PUB-04: ${publicLabel(row)}`;
    it(name, () => {
      const snapshot = loaded(row.mode, row.phase, row.variant ?? 'default');
      const text = JSON.stringify(projectPublicState(snapshot, NOW));
      const parsed: unknown = JSON.parse(text);
      expect(Object.keys(parsed as object).sort()).toStrictEqual(Object.keys(PUBLIC_EMPTY.ai).sort());
      expect(publicRowMismatches(row, projectPublicState)).toStrictEqual([]);

      // Simulated reconnect: rebuild the snapshot from its JSON copy, project again, compare text.
      const again = JSON.stringify(projectPublicState(roundTrip(snapshot), NOW));
      expect(again).toBe(text);
    });
  }

  it('CON-PUB-04: the same planted snapshot shows statusVote in day_status_vote and nothing in day_trial', () => {
    const statusVote = loaded('ai', 'day_status_vote');
    const trial = withPhase(statusVote, 'day_trial');
    expect(projectPublicState(statusVote, NOW).statusVote).toStrictEqual({
      hands: [0, 3],
      eligible: 5,
      required: 3,
      resolved: false,
      approved: null,
    });
    expect(projectPublicState(trial, NOW).statusVote).toBeNull();
    expect(JSON.stringify(projectPublicState(trial, NOW))).not.toBe(JSON.stringify(projectPublicState(statusVote, NOW)));
  });
});

describe('CON-TEST-03, CON-PUB-04: row checks catch ungated public fields', () => {
  it('CON-TEST-03, CON-PUB-04: the real projection passes every public row', () => {
    expect(checkPublicRows(projectPublicState)).toStrictEqual([]);
  });

  it('CON-TEST-03, CON-PUB-04: a statusVote that ignores its gate fails at least one public row', () => {
    const mismatches = checkPublicRows(ungatedStatusVote);
    expect(mismatches.length).toBeGreaterThan(0);
    expect(mismatches.some((line) => line.includes('statusVote: expected null'))).toBe(true);
  });

  it('CON-TEST-03, CON-PUB-04: a challenge that ignores its gate fails at least one public row', () => {
    const mismatches = checkPublicRows(ungatedChallenge);
    expect(mismatches.length).toBeGreaterThan(0);
    expect(mismatches.some((line) => line.includes('challenge: expected null'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Private rows
// ---------------------------------------------------------------------------

describe('CON-TEST-03, CON-PRIV-03, CON-PRIV-06, CON-PRIV-07: private rows, serialized, per mode and phase', () => {
  for (const mode of MODES) {
    for (const row of PRIVATE_ROWS[mode]) {
      const seat = RECIPIENT_SEAT[mode][row.who];
      const name = `CON-TEST-03, CON-PRIV-03: ${privateLabel(mode, row)}`;
      it(name, () => {
        if (seat === null || seat === undefined) {
          throw new RangeError(`${row.who} is not a human recipient in mode ${mode}`);
        }
        const snapshot = loaded(mode, row.phase, row.variant ?? 'default');
        const humanId = humanOf(snapshot, seat);
        const text = JSON.stringify(projectPrivateState(snapshot, humanId));
        expect(privateRowMismatches(mode, row, projectPrivateState)).toStrictEqual([]);

        // Simulated reconnect with the same snapshot copy and the same humanId.
        expect(JSON.stringify(projectPrivateState(roundTrip(snapshot), humanId))).toBe(text);
      });
    }
  }

  it('CON-TEST-03, CON-PRIV-03: the real projection passes every private row', () => {
    expect(checkPrivateRows(projectPrivateState)).toStrictEqual([]);
  });

  it('CON-TEST-03, CON-PRIV-03: a blackoutTarget that leaks outside the blackout fails at least one private row', () => {
    const mismatches = checkPrivateRows(leakingBlackoutTarget);
    expect(mismatches.length).toBeGreaterThan(0);
    expect(mismatches.some((line) => line.includes('blackoutTarget: expected null'))).toBe(true);
  });
});

describe('CON-PRIV-02: seatless member gets the empty private state in every phase', () => {
  for (const mode of MODES) {
    for (const phase of PHASE_ORDER) {
      it(`CON-TEST-03, CON-PRIV-02: mode ${mode} seatless ${phase}`, () => {
        const snapshot = loaded(mode, phase);
        const text = JSON.stringify(projectPrivateState(snapshot, UNKNOWN_HUMAN_ID));
        expect(JSON.parse(text)).toStrictEqual(EMPTY_PRIVATE);
        expect(JSON.stringify(projectPrivateState(roundTrip(snapshot), UNKNOWN_HUMAN_ID))).toBe(text);
      });
    }
  }
});

// ---------------------------------------------------------------------------
// N/A cells and contrasts
// ---------------------------------------------------------------------------

describe('CON-TEST-03, CON-PRIV-03: N/A cells. Roles that are AI in a mode have no human recipient', () => {
  it('CON-TEST-03: mode ai has no human Infiltrator, so the AI Infiltrator seats hold null and match no recipient (N/A: mastermind, otherInfiltrator)', () => {
    for (const phase of PHASE_ORDER) {
      const snapshot = loaded('ai', phase);
      for (const seat of snapshot.seats.filter((s) => s.role === 'infiltrator')) {
        expect(seat.humanId).toBeNull();
        // A null id is outside the string type. The cast tests the guard for an AI seat's null id.
        expect(JSON.parse(JSON.stringify(projectPrivateState(snapshot, null as unknown as string)))).toStrictEqual(EMPTY_PRIVATE);
      }
    }
  });

  it('CON-TEST-03: mode humans has no human Hunter, Guardian or Examiner, so their AI seats hold null (N/A: hunter, guardian, examiner)', () => {
    for (const phase of PHASE_ORDER) {
      const snapshot = loaded('humans', phase);
      for (const seat of snapshot.seats.filter((s) => s.role !== 'infiltrator')) {
        expect(seat.humanId).toBeNull();
        expect(JSON.parse(JSON.stringify(projectPrivateState(snapshot, null as unknown as string)))).toStrictEqual(EMPTY_PRIVATE);
      }
    }
  });
});

describe('CON-PRIV-03, CON-PRIV-06, CON-PRIV-07: contrasts inside the matrix', () => {
  it('CON-PRIV-03: a blackout Infiltrator pick is absent from the plain Hunter row in the same phase', () => {
    const snapshot = loaded('ai', 'blackout');
    const hunter = JSON.stringify(projectPrivateState(snapshot, humanOf(snapshot, 0)));
    expect(hunter).not.toContain('"blackoutSignals":[{');
    expect(hunter).not.toContain('"fromSeat":1');
    expect(hunter).not.toContain('"fromSeat":4');
  });

  it('CON-PRIV-05: the Examiner results are absent from the Guardian row in every phase', () => {
    for (const phase of PHASE_ORDER) {
      const snapshot = loaded('ai', phase);
      const guardian = projectPrivateState(snapshot, humanOf(snapshot, 2));
      expect({ phase, examinations: guardian.examinations }).toStrictEqual({ phase, examinations: [] });
    }
  });

  it('CON-PRIV-06: another seat\'s sentText is absent from every non-speaker row in day_discussion and day_trial', () => {
    for (const mode of MODES) {
      const speaker = FIXTURE[mode].speaker;
      for (const phase of ['day_discussion', 'day_trial'] as const) {
        const snapshot = loaded(mode, phase);
        for (const seat of snapshot.seats.filter((s) => !s.isAI && s.seat !== speaker)) {
          const text = JSON.stringify(projectPrivateState(snapshot, humanOf(snapshot, seat.seat)));
          expect({ mode, phase, seat: seat.seat, found: text.includes(MARKER) }).toStrictEqual({ mode, phase, seat: seat.seat, found: false });
        }
      }
    }
  });

  it('CON-PUB-07: the public serialized state holds no humanId, no hidden mark, and no pending text in any phase', () => {
    for (const mode of MODES) {
      for (const phase of PHASE_ORDER) {
        const snapshot = loaded(mode, phase);
        const text = JSON.stringify(projectPublicState(snapshot, NOW));
        expect(text).not.toContain(MARKER);
        for (const seat of snapshot.seats) {
          if (seat.humanId !== null) {
            expect(text).not.toContain(seat.humanId);
          }
        }
      }
    }
  });

  it('CON-PRIV-07: an eliminated Hunter has canAct false in an open status vote while its alive counterpart has canAct true', () => {
    const snapshot = loaded('ai', 'day_status_vote');
    expect(projectPrivateState(snapshot, humanOf(snapshot, 0)).canAct).toBe(true);
    expect(projectPrivateState(snapshot, humanOf(snapshot, 5)).canAct).toBe(false);
  });
});
