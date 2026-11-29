/**
 * Test fixtures for TableSnapshot and LobbySnapshot (CON-TEST-03, CON-TEST-04).
 *
 * This file is a FIXTURE, not an oracle. It builds deterministic snapshots for both modes and
 * all 11 phases from a seed (mulberry32), fills every hidden field that a projection could leak
 * (roles, kinds, picks, marks, ballots, challenge hands, pending text, examinations, a decided
 * winner), and offers pure mutators and fast-check arbitraries.
 *
 * It decides nothing about what a recipient may see. That rule lives in observations.ts, written
 * from build/04 sections 4 and 5. Nothing here imports the projection module.
 */
import fc from 'fast-check';
import { FIXTURE_CONFIG } from './fixture-config.js';
import {
  CODENAMES,
  CONFIG_LIMITS,
  DEFAULT_CONFIG,
  INFILTRATOR_SIDES,
  MARKER_COLORS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  PHASES,
  ROOM_CODE_ALPHABET,
  SKIN_TONES,
  STATUS_REPORT_LIMIT,
  blackoutRoundCount,
  teamOf,
  validateTable,
  type AccusationResult,
  type AiModelOption,
  type BlackoutSignal,
  type GameConfig,
  type HandCount,
  type InfiltratorSide,
  type LobbySnapshot,
  type Phase,
  type Reveal,
  type Role,
  type SnapshotSeat,
  type TableSnapshot,
  type Team,
  type VoteRecord,
} from '../../src/shared/protocol.js';
import { mulberry32 } from '../../src/shared/random.js';

export type Rng = () => number;

/** Clock origin for every fixture timestamp, in milliseconds. */
export const FIXTURE_CLOCK_MS = 1_700_000_000_000;

/** Phrases used for pending text and reveals. Plain text with no sentinel meaning. */
export const TURN_PHRASES: readonly string[] = [
  'I saw nothing strange tonight',
  'Seat two keeps dodging the question',
  'Maybe the lights were the lie',
  'I trust the person beside me',
  'Count the pauses, not the words',
  'Nobody has said anything useful yet',
];

/** Ice-breaker questions for day_discussion fixtures. */
export const ICEBREAKER_QUESTIONS: readonly string[] = [
  'Which player would you trust with your keys?',
  'What did the room sound like when the lights went out?',
];

// ---------------------------------------------------------------------------
// Seeded helpers. Every random choice comes from a mulberry32 stream; Math.random is never used.
// ---------------------------------------------------------------------------

export function randomInt(rng: Rng, bound: number): number {
  return Math.floor(rng() * bound);
}

export function randomPick<T>(rng: Rng, items: readonly T[]): T {
  if (items.length === 0) {
    throw new RangeError('randomPick needs at least one item');
  }
  return items[randomInt(rng, items.length)] as T;
}

export function randomPickOrNull<T>(rng: Rng, items: readonly T[]): T | null {
  return items.length === 0 ? null : randomPick(rng, items);
}

export function randomSubset<T>(rng: Rng, items: readonly T[]): T[] {
  return items.filter(() => rng() < 0.5);
}

function shuffled<T>(rng: Rng, items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = randomInt(rng, i + 1);
    const tmp = out[i] as T;
    out[i] = out[j] as T;
    out[j] = tmp;
  }
  return out;
}

/** A random RFC 9562 version 4 UUID string. */
function uuidV4(rng: Rng): string {
  const hex = Array.from({ length: 32 }, () => randomInt(rng, 16).toString(16));
  hex[12] = '4';
  hex[16] = randomPick(rng, ['8', '9', 'a', 'b']);
  const h = hex.join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

function roomCodeFrom(rng: Rng): string {
  const letters = ROOM_CODE_ALPHABET.split('');
  return Array.from({ length: 4 }, () => randomPick(rng, letters)).join('');
}

// ---------------------------------------------------------------------------
// Table builder
// ---------------------------------------------------------------------------

export interface Elimination {
  seat: number;
  by: 'blackout' | 'vote';
}

export interface BuildTableOptions {
  /** 'ai': Infiltrators are AI. 'humans': Infiltrators are humans. */
  mode: InfiltratorSide;
  /** Human seats. In mode 'ai' they are Hunters; in mode 'humans' they are Infiltrators. */
  humans: number;
  /** AI seats. In mode 'ai' they are Infiltrators; in mode 'humans' they are Hunters. */
  ais: number;
  phase: Phase;
  seed: number;
  startWithDay?: boolean;
  enableGuardian?: boolean;
  enableExaminer?: boolean;
  icebreaker?: boolean;
  challenges?: boolean;
  statusReports?: boolean;
  /** Day number override. Default: 0 before the first day, otherwise 1. */
  dayNumber?: number;
  /** Exact role per seat, in seat order. Counts must match the rules or the builder throws. */
  layout?: readonly Role[];
  /** Seats that are out of the game before this phase's data is built. */
  eliminated?: readonly Elimination[];
  /** Decided winner. Hidden in every phase except game_over, where it defaults to 'hunter'. */
  winner?: Team | null;
}

const MARK_PHASES: ReadonlySet<Phase> = new Set<Phase>([
  'day_accuse',
  'day_trial',
  'day_vote',
  'day_result',
  'game_over',
]);
const REVEALED_PHASES: ReadonlySet<Phase> = new Set<Phase>([
  'day_trial',
  'day_vote',
  'day_result',
  'game_over',
]);
const VOTE_PHASES: ReadonlySet<Phase> = new Set<Phase>(['day_vote', 'day_result', 'game_over']);
const RESULT_PHASES: ReadonlySet<Phase> = new Set<Phase>(['day_result', 'game_over']);
const NIGHT_KEPT_PHASES: ReadonlySet<Phase> = new Set<Phase>(['blackout', 'lights_on']);
const EXAMINATION_PHASES: ReadonlySet<Phase> = new Set<Phase>([
  'lights_on',
  'day_status_vote',
  'day_discussion',
  'day_accuse',
  'day_trial',
  'day_vote',
  'day_result',
  'game_over',
]);

function defaultDayNumber(phase: Phase, startWithDay: boolean): number {
  if (phase === 'lobby' || phase === 'intro') return 0;
  if (phase === 'blackout' || phase === 'lights_on') return startWithDay ? 1 : 0;
  // The first status vote is the Day 2 morning (build/03 section 5).
  if (phase === 'day_status_vote') return 2;
  return 1;
}

function phaseClockSeconds(phase: Phase, config: GameConfig): number | null {
  switch (phase) {
    case 'intro':
      return 10;
    case 'blackout':
      return config.blackoutRoundSeconds;
    case 'lights_on':
      return 4;
    case 'day_status_vote':
      return 30;
    case 'day_accuse':
      return config.accuseSeconds;
    case 'day_vote':
      return config.voteSeconds;
    case 'day_result':
      return 5;
    default:
      return null;
  }
}

function assertConfigFits(config: GameConfig): void {
  const problem = validateTable(
    config.humanCount,
    config.aiCount,
    config.infiltratorSide,
    config.startWithDay,
  );
  if (problem !== null) {
    throw new RangeError(`Impossible table: ${problem}`);
  }
  const humanRange = CONFIG_LIMITS.humanCount.bySide[config.infiltratorSide];
  if (config.humanCount < humanRange.min || config.humanCount > humanRange.max) {
    throw new RangeError(`humans must be ${humanRange.min} to ${humanRange.max} in this mode`);
  }
  if (config.aiCount < CONFIG_LIMITS.aiCount.min || config.aiCount > CONFIG_LIMITS.aiCount.max) {
    throw new RangeError(`ais must be ${CONFIG_LIMITS.aiCount.min} to ${CONFIG_LIMITS.aiCount.max}`);
  }
}

function roleCounts(config: GameConfig): {
  infiltrators: number;
  guardians: number;
  examiners: number;
  plainHunters: number;
} {
  const hunters = config.infiltratorSide === 'ai' ? config.humanCount : config.aiCount;
  const infiltrators = config.infiltratorSide === 'ai' ? config.aiCount : config.humanCount;
  const guardians = config.enableGuardian && hunters >= 3 ? 1 : 0;
  const examiners = config.enableExaminer && hunters >= 4 ? 1 : 0;
  return { infiltrators, guardians, examiners, plainHunters: hunters - guardians - examiners };
}

function checkedLayout(
  layout: readonly Role[],
  counts: ReturnType<typeof roleCounts>,
  total: number,
): Role[] {
  if (layout.length !== total) {
    throw new RangeError(`layout needs ${total} roles, got ${layout.length}`);
  }
  const tally = (role: Role): number => layout.filter((r) => r === role).length;
  const matches =
    tally('infiltrator') === counts.infiltrators &&
    tally('guardian') === counts.guardians &&
    tally('examiner') === counts.examiners &&
    tally('hunter') === counts.plainHunters;
  if (!matches) {
    throw new RangeError('layout does not match the role rules for this table');
  }
  return [...layout];
}

function mastermindOf(seats: readonly SnapshotSeat[]): number | null {
  const first = seats.find((s) => s.alive && s.role === 'infiltrator');
  return first ? first.seat : null;
}

function livingSeats(snapshot: TableSnapshot): number[] {
  return snapshot.seats.filter((s) => s.alive).map((s) => s.seat);
}

/** Accusation tallies from marks. Every target is a suspect, and every tally is on trial. */
function tallyMarks(
  marks: readonly { accuserSeat: number; targetSeat: number }[],
  eligible: number,
): AccusationResult {
  const targets = [...new Set(marks.map((m) => m.targetSeat))].sort((a, b) => a - b);
  return {
    tallies: targets.map((seat) => ({
      seat,
      accusers: marks
        .filter((m) => m.targetSeat === seat)
        .map((m) => m.accuserSeat)
        .sort((a, b) => a - b),
      eligible,
      onTrial: true,
    })),
    suspects: targets,
  };
}

/**
 * Builds one deterministic table snapshot. Throws RangeError for an impossible table (validateTable,
 * the per-mode humanCount range, the aiCount range) or a layout that breaks the role rules.
 */
export function buildTable(options: BuildTableOptions): TableSnapshot {
  const { mode, humans, ais, phase, seed } = options;
  const startWithDay = options.startWithDay ?? DEFAULT_CONFIG.startWithDay;
  const config: GameConfig = {
    ...FIXTURE_CONFIG,
    infiltratorSide: mode,
    humanCount: humans,
    aiCount: ais,
    startWithDay,
    enableGuardian: options.enableGuardian ?? DEFAULT_CONFIG.enableGuardian,
    enableExaminer: options.enableExaminer ?? FIXTURE_CONFIG.enableExaminer,
    icebreaker: options.icebreaker ?? DEFAULT_CONFIG.icebreaker,
    challenges: options.challenges ?? FIXTURE_CONFIG.challenges,
    statusReports: options.statusReports ?? DEFAULT_CONFIG.statusReports,
    aiModels: [],
  };
  assertConfigFits(config);

  const total = humans + ais;
  const rng = mulberry32(seed);
  const counts = roleCounts(config);

  // Seat assignment: roles, codenames, looks, public player IDs.
  const roleList: Role[] = [
    ...Array<Role>(counts.infiltrators).fill('infiltrator'),
    ...Array<Role>(counts.guardians).fill('guardian'),
    ...Array<Role>(counts.examiners).fill('examiner'),
    ...Array<Role>(counts.plainHunters).fill('hunter'),
  ];
  const roles = options.layout
    ? checkedLayout(options.layout, counts, total)
    : shuffled(rng, roleList);
  const roomCode = roomCodeFrom(rng);
  const codenames = shuffled(rng, [...CODENAMES]).slice(0, total);
  const colors = shuffled(rng, [...MARKER_COLORS]).slice(0, total);

  const seats: SnapshotSeat[] = roles.map((role, seat) => {
    // Mode 'ai': Infiltrators are AI. Mode 'humans': Infiltrators are the humans.
    const isAI = mode === 'ai' ? role === 'infiltrator' : role !== 'infiltrator';
    return {
      seat,
      codename: codenames[seat] as string,
      look: { color: colors[seat] as string, skin: randomPick(rng, SKIN_TONES) },
      alive: true,
      eliminatedBy: null,
      role,
      isAI,
      humanId: isAI ? null : uuidV4(rng),
    };
  });

  for (const elimination of options.eliminated ?? []) {
    const seat = seats[elimination.seat];
    if (!seat) {
      throw new RangeError(`eliminated seat ${elimination.seat} is not at the table`);
    }
    if (!seat.alive) {
      throw new RangeError(`seat ${elimination.seat} is eliminated twice`);
    }
    seat.alive = false;
    seat.eliminatedBy = elimination.by;
  }
  const living = seats.filter((s) => s.alive).map((s) => s.seat);

  // Accusation marks and suspects. Marks stay hidden until the reveal (day_accuse, unrevealed).
  const marks: { accuserSeat: number; targetSeat: number }[] = MARK_PHASES.has(phase)
    ? living.flatMap((accuserSeat) => {
        const others = living.filter((s) => s !== accuserSeat);
        return others.length > 0
          ? [{ accuserSeat, targetSeat: randomPick(rng, others) }]
          : [];
      })
    : [];
  const revealed = REVEALED_PHASES.has(phase);
  const accusationsRevealed = phase === 'day_accuse' ? false : revealed;
  const accusationResult = revealed ? tallyMarks(marks, living.length) : null;
  const suspects = accusationResult ? accusationResult.suspects : [];

  // The speaker, the turn, the ice breaker, the challenge, and early hands.
  const speaker: number | null =
    phase === 'day_discussion'
      ? randomPickOrNull(rng, living)
      : phase === 'day_trial'
        ? (suspects[0] ?? null)
        : null;
  const reviewing = speaker !== null && rng() < 0.2;
  const turn =
    speaker === null
      ? null
      : {
          speakerSeat: speaker,
          endsAt: FIXTURE_CLOCK_MS + config.turnSeconds * 1000,
          open: !reviewing,
          ...mirroredText(rng() < 0.5 ? null : randomPick(rng, TURN_PHRASES)),
        };
  const upcomingSpeakers =
    speaker === null
      ? []
      : phase === 'day_trial'
        ? suspects.filter((s) => s !== speaker)
        : living.filter((s) => s !== speaker);
  const lastReveal: Reveal | null =
    speaker !== null && rng() < 0.5
      ? {
          seat: randomPick(rng, living),
          text: randomPick(rng, TURN_PHRASES),
          blocked: false,
          passed: false,
          pointAt: null,
          at: FIXTURE_CLOCK_MS,
        }
      : null;

  let icebreaker: TableSnapshot['icebreaker'] = null;
  let challenge: TableSnapshot['challenge'] = null;
  let earlyChallengeHands: number[] = [];
  let challengesUsed: number[] = [];
  if (phase === 'day_discussion') {
    icebreaker = config.icebreaker
      ? { question: rng() < 0.5 ? null : randomPick(rng, ICEBREAKER_QUESTIONS) }
      : null;
    challengesUsed = living.filter(() => rng() < 0.3);
    if (speaker !== null) {
      const others = living.filter((s) => s !== speaker);
      earlyChallengeHands = others.filter(() => rng() < 0.3);
      if (config.challenges) {
        const stage = randomPick(rng, ['call', 'grant', 'speaking'] as const);
        const raisedSeats = others.filter(() => rng() < 0.4);
        const holderChoices: (number | 'keep' | null)[] = [null, 'keep', ...others];
        challenge = {
          stage,
          holderSeat: speaker,
          raisedSeats,
          challengerSeat: stage === 'call' ? null : (raisedSeats[0] ?? null),
          endsAt: FIXTURE_CLOCK_MS + config.challengeSeconds * 1000,
          holderChoice: stage === 'grant' ? randomPick(rng, holderChoices) : null,
        };
      }
    }
  }

  const statusVote: TableSnapshot['statusVote'] =
    phase === 'day_status_vote'
      ? {
          raisedSeats: randomSubset(rng, living),
          eligible: living.length,
          required: Math.floor(living.length / 2) + 1,
          open: true,
          resolved: false,
          approved: null,
        }
      : null;

  // Vote data: candidate, hands, secret ballots, and the result once tallied.
  const candidate: number | null =
    suspects.length > 0 ? (suspects[0] as number) : (living[0] ?? null);
  const ballots: VoteRecord[] =
    VOTE_PHASES.has(phase) && candidate !== null
      ? living.map((voterSeat) => ({
          voterSeat,
          targetSeat: rng() < 0.8 ? candidate : null,
        }))
      : [];
  const hands: HandCount[] =
    VOTE_PHASES.has(phase) && candidate !== null
      ? [{ seat: candidate, voters: randomSubset(rng, living) }]
      : [];
  let voteEliminated: number | null = null;
  let voteResult: TableSnapshot['vote']['result'] = null;
  if (RESULT_PHASES.has(phase) && candidate !== null) {
    voteEliminated = rng() < 0.7 ? candidate : null;
    voteResult = {
      votes: ballots.map((b) => ({ ...b })),
      eliminatedSeat: voteEliminated,
      tie: voteEliminated === null,
    };
  }

  // Night data. Picks and power targets persist through lights_on only. Examinations persist
  // from lights_on onward.
  const blackoutRound =
    phase === 'blackout' ? 1 + randomInt(rng, blackoutRoundCount(config)) : 0;
  const rawPicks: BlackoutSignal[] = living
    .filter((s) => seats[s]?.role === 'infiltrator')
    .map((fromSeat) => {
      const others = living.filter((s) => s !== fromSeat);
      return {
        fromSeat,
        targetSeat: rng() < 0.2 ? null : randomPickOrNull(rng, others),
        at: FIXTURE_CLOCK_MS + fromSeat,
      };
    });
  const rawPower = living
    .filter((s) => seats[s]?.role === 'guardian' || seats[s]?.role === 'examiner')
    .map((seat) => ({
      seat,
      targetSeat: randomPickOrNull(
        rng,
        living.filter((s) => s !== seat),
      ),
    }));
  const examiner = seats.find((s) => s.role === 'examiner');
  const examinerPick = examiner
    ? (rawPower.find((e) => e.seat === examiner.seat)?.targetSeat ?? null)
    : null;
  const examinations: TableSnapshot['examinations'] =
    examiner && examinerPick !== null && EXAMINATION_PHASES.has(phase)
      ? [
          {
            examinerSeat: examiner.seat,
            seat: examinerPick,
            team: teamOf(seats[examinerPick]?.role ?? 'hunter'),
            blackout: 1,
          },
        ]
      : [];

  // Eliminations from the day vote happen after the vote data above.
  if (voteEliminated !== null) {
    const seat = seats[voteEliminated];
    if (seat) {
      seat.alive = false;
      seat.eliminatedBy = 'vote';
    }
  }

  const aliveSeats = seats.filter((s) => s.alive);
  const dayNumber = options.dayNumber ?? defaultDayNumber(phase, startWithDay);
  // The first status vote is the Day 2 morning (build/03 section 5), so the fixture spends one report each morning from
  // Day 2: a report exists from Day 3, and it is the previous morning's.
  const latestStatusReport =
    dayNumber >= 3
      ? {
          day: dayNumber - 1,
          hunters: aliveSeats.filter((s) => s.role !== 'infiltrator').length,
          infiltrators: aliveSeats.filter((s) => s.role === 'infiltrator').length,
        }
      : null;
  const clockSeconds = phaseClockSeconds(phase, config);

  return {
    roomCode,
    phase,
    dayNumber,
    statusReportsRemaining: Math.max(0, STATUS_REPORT_LIMIT - Math.max(0, dayNumber - 2)),
    config,
    seats,
    phaseEndsAt: clockSeconds === null ? null : FIXTURE_CLOCK_MS + clockSeconds * 1000,
    turn,
    upcomingSpeakers,
    discussionRound: phase === 'day_discussion' || phase === 'day_accuse' || phase === 'day_vote' || phase === 'day_result' ? 1 : 0,
    blackoutRound,
    statusVote,
    latestStatusReport,
    icebreaker,
    challenge,
    earlyChallengeHands,
    challengesUsed,
    lastReveal,
    reviewing: turn !== null && reviewing,
    accusationMarks: marks.map((m) => ({ ...m })),
    accusationsRevealed,
    accusationResult,
    suspects: [...suspects],
    vote: {
      candidateSeat: phase === 'day_vote' || RESULT_PHASES.has(phase) ? candidate : null,
      hands,
      handsUp: phase === 'day_vote' && candidate !== null,
      ballots,
      result: voteResult,
    },
    mastermindSeat: mastermindOf(seats),
    blackoutPicks: NIGHT_KEPT_PHASES.has(phase) ? rawPicks : [],
    powerTargets: NIGHT_KEPT_PHASES.has(phase)
      ? rawPower.map((e) => ({ ...e }))
      : [],
    examinations,
    winner: phase === 'game_over' ? (options.winner ?? 'hunter') : (options.winner ?? null),
  };
}

// ---------------------------------------------------------------------------
// Lobby builder
// ---------------------------------------------------------------------------

export interface LobbyMemberSpec {
  name: string;
  connected?: boolean;
}

export interface BuildLobbyOptions {
  members: readonly LobbyMemberSpec[];
  /** Index of the host in `members`. Default 0. */
  host?: number;
  seed?: number;
  config?: GameConfig;
  llmMode?: 'live' | 'mock';
  models?: readonly AiModelOption[];
  phase?: Phase;
}

/**
 * Builds a LobbySnapshot. Account IDs are `user_test001`, `user_test002`, ...; reconnect tokens are
 * `tok_test001`, ... These are synthetic values for tests only.
 */
export function buildLobby(options: BuildLobbyOptions): LobbySnapshot {
  const count = options.members.length;
  if (count < 1 || count > MAX_PLAYERS) {
    throw new RangeError(`A lobby holds 1 to ${MAX_PLAYERS} members`);
  }
  const host = options.host ?? 0;
  if (!Number.isInteger(host) || host < 0 || host >= count) {
    throw new RangeError('host must index a member');
  }
  const rng = mulberry32(options.seed ?? 1);
  const roomCode = roomCodeFrom(rng);
  const members = options.members.map((member, index) => {
    const number = String(index + 1).padStart(3, '0');
    return {
      id: uuidV4(rng),
      name: member.name,
      isHost: index === host,
      connected: member.connected ?? true,
      accountId: `user_test${number}`,
      reconnectToken: `tok_test${number}`,
    };
  });
  return {
    roomCode,
    config: options.config ? structuredClone(options.config) : { ...FIXTURE_CONFIG, aiModels: [] },
    llmMode: options.llmMode ?? 'mock',
    models: (options.models ?? []).map((m) => ({ ...m })),
    phase: options.phase ?? 'lobby',
    members,
  };
}

// ---------------------------------------------------------------------------
// Pure mutators. Each returns a new snapshot and never changes its input.
// ---------------------------------------------------------------------------

function clone(snapshot: TableSnapshot): TableSnapshot {
  return structuredClone(snapshot);
}

function seatAt(snapshot: TableSnapshot, seat: number): SnapshotSeat {
  const found = snapshot.seats[seat];
  if (!found || found.seat !== seat) {
    throw new RangeError(`no seat ${seat} at this table`);
  }
  return found;
}

export function withPhase(snapshot: TableSnapshot, phase: Phase): TableSnapshot {
  const next = clone(snapshot);
  next.phase = phase;
  return next;
}

export function withWinner(snapshot: TableSnapshot, winner: Team | null): TableSnapshot {
  const next = clone(snapshot);
  next.winner = winner;
  return next;
}

export function withAccusationMarks(
  snapshot: TableSnapshot,
  marks: readonly { accuserSeat: number; targetSeat: number }[],
): TableSnapshot {
  const next = clone(snapshot);
  next.accusationMarks = marks.map((m) => ({ ...m }));
  return next;
}

/**
 * Sets the accusation reveal flag. Revealing computes the result and suspects from the marks,
 * as the engine does at the reveal. Hiding clears both.
 */
export function withAccusationsRevealed(snapshot: TableSnapshot, revealed: boolean): TableSnapshot {
  const next = clone(snapshot);
  next.accusationsRevealed = revealed;
  if (revealed) {
    const result = tallyMarks(next.accusationMarks, livingSeats(next).length);
    next.accusationResult = result;
    next.suspects = result.suspects;
  } else {
    next.accusationResult = null;
    next.suspects = [];
  }
  return next;
}

export function withBallots(snapshot: TableSnapshot, ballots: readonly VoteRecord[]): TableSnapshot {
  const next = clone(snapshot);
  next.vote.ballots = ballots.map((b) => ({ ...b }));
  return next;
}

/** Replaces the Infiltrators' picks for this blackout. Each pick is stamped with a fixed time. */
export function withBlackoutPicks(
  snapshot: TableSnapshot,
  picks: readonly { fromSeat: number; targetSeat: number | null }[],
): TableSnapshot {
  const next = clone(snapshot);
  next.blackoutPicks = picks.map((p) => ({
    fromSeat: p.fromSeat,
    targetSeat: p.targetSeat,
    at: FIXTURE_CLOCK_MS + p.fromSeat,
  }));
  return next;
}

export function withExaminations(
  snapshot: TableSnapshot,
  examinations: TableSnapshot['examinations'],
): TableSnapshot {
  const next = clone(snapshot);
  next.examinations = examinations.map((e) => ({ ...e }));
  return next;
}

export function withPowerTargets(
  snapshot: TableSnapshot,
  targets: readonly { seat: number; targetSeat: number | null }[],
): TableSnapshot {
  const next = clone(snapshot);
  next.powerTargets = targets.map((t) => ({ ...t }));
  return next;
}

/** Sets the Mastermind seat. The fixture does not check that the seat is a living Infiltrator. */
export function withMastermind(snapshot: TableSnapshot, seat: number | null): TableSnapshot {
  const next = clone(snapshot);
  next.mastermindSeat = seat;
  return next;
}

export function withChallenge(
  snapshot: TableSnapshot,
  challenge: TableSnapshot['challenge'],
): TableSnapshot {
  const next = clone(snapshot);
  next.challenge = challenge === null ? null : structuredClone(challenge);
  return next;
}

/** Sets the raised hands of a live challenge and the early hands. Throws when no challenge runs. */
export function withChallengeHands(
  snapshot: TableSnapshot,
  raisedSeats: readonly number[],
  earlyChallengeHands: readonly number[],
): TableSnapshot {
  if (snapshot.challenge === null) {
    throw new RangeError('no challenge is running');
  }
  const next = clone(snapshot);
  if (next.challenge) {
    next.challenge.raisedSeats = [...raisedSeats];
  }
  next.earlyChallengeHands = [...earlyChallengeHands];
  return next;
}

export function withHolderChoice(
  snapshot: TableSnapshot,
  choice: number | 'keep' | null,
): TableSnapshot {
  if (snapshot.challenge === null) {
    throw new RangeError('no challenge is running');
  }
  const next = clone(snapshot);
  if (next.challenge) {
    next.challenge.holderChoice = choice;
  }
  return next;
}

export function withPendingText(snapshot: TableSnapshot, text: string | null): TableSnapshot {
  if (snapshot.turn === null) {
    throw new RangeError('no turn is running');
  }
  const next = clone(snapshot);
  if (next.turn) {
    next.turn.pendingText = text;
    next.turn.sentText = text;
  }
  return next;
}

/**
 * Sets the latest reveal exactly as given, including values the public view must hide (a
 * non-null pointAt, or text on a blocked or passed reveal). Tests use it to check the public
 * reveal rules (CON-RES-04, CON-SRV-03).
 */
export function withLastReveal(snapshot: TableSnapshot, reveal: Reveal | null): TableSnapshot {
  const next = clone(snapshot);
  next.lastReveal = reveal === null ? null : structuredClone(reveal);
  return next;
}

/**
 * Marks a seat eliminated. If the Mastermind dies, the Mastermind seat moves to the lowest living
 * Infiltrator, as the rules say.
 */
export function withEliminated(
  snapshot: TableSnapshot,
  seat: number,
  by: 'blackout' | 'vote',
): TableSnapshot {
  const next = clone(snapshot);
  const target = seatAt(next, seat);
  target.alive = false;
  target.eliminatedBy = by;
  if (next.mastermindSeat === seat) {
    next.mastermindSeat = mastermindOf(next.seats);
  }
  return next;
}

/**
 * Swaps the role and human identity (public player ID) of two seats on the same team. Both seats
 * keep their kind (`isAI`), since a team fixes it per mode. Seat references that follow a role
 * (power targets and examiner seats) move with it. Picks, marks, ballots and the Mastermind seat
 * are seat-level facts and stay put.
 */
export function swapHiddenIdentity(snapshot: TableSnapshot, a: number, b: number): TableSnapshot {
  if (a === b) {
    throw new RangeError('swap needs two different seats');
  }
  const next = clone(snapshot);
  const x = seatAt(next, a);
  const y = seatAt(next, b);
  if (teamOf(x.role) !== teamOf(y.role)) {
    throw new RangeError('identity swap needs seats on the same team');
  }
  if (x.isAI !== y.isAI) {
    throw new RangeError('identity swap needs seats of the same kind');
  }
  [x.role, y.role] = [y.role, x.role];
  [x.humanId, y.humanId] = [y.humanId, x.humanId];
  const follow = (seat: number): number => (seat === a ? b : seat === b ? a : seat);
  next.powerTargets = next.powerTargets.map((e) => ({ seat: follow(e.seat), targetSeat: e.targetSeat }));
  next.examinations = next.examinations.map((e) => ({ ...e, examinerSeat: follow(e.examinerSeat) }));
  return next;
}

// ---------------------------------------------------------------------------
// Arbitraries. All randomness comes from fast-check inputs or from mulberry32(seed) inside
// buildTable. Math.random is never used.
// ---------------------------------------------------------------------------

/** True when humans/ais form a valid table in this mode with startWithDay true. */
export function tableFits(mode: InfiltratorSide, humans: number, ais: number): boolean {
  if (validateTable(humans, ais, mode, true) !== null) {
    return false;
  }
  const humanRange = CONFIG_LIMITS.humanCount.bySide[mode];
  return (
    humans >= humanRange.min &&
    humans <= humanRange.max &&
    ais >= CONFIG_LIMITS.aiCount.min &&
    ais <= CONFIG_LIMITS.aiCount.max
  );
}

/** Every valid human/AI split for a table of `total` seats in one mode. */
export function tableSplits(mode: InfiltratorSide, total: number): { humans: number; ais: number }[] {
  const out: { humans: number; ais: number }[] = [];
  for (let infiltrators = 1; infiltrators < total; infiltrators += 1) {
    const hunters = total - infiltrators;
    const humans = mode === 'ai' ? hunters : infiltrators;
    const ais = mode === 'ai' ? infiltrators : hunters;
    if (tableFits(mode, humans, ais)) {
      out.push({ humans, ais });
    }
  }
  return out;
}

export const arbTableOptions: fc.Arbitrary<BuildTableOptions> = fc
  .record({
    mode: fc.constantFrom(...INFILTRATOR_SIDES),
    total: fc.integer({ min: MIN_PLAYERS, max: MAX_PLAYERS }),
    split: fc.nat({ max: 99 }),
    seed: fc.integer({ min: 0, max: 2_147_483_647 }),
    phase: fc.constantFrom(...PHASES),
    startWithDayCoin: fc.boolean(),
    winner: fc.constantFrom<Team | null>('hunter', 'infiltrator', null),
    eliminate: fc.array(fc.nat({ max: 15 }), { maxLength: 4 }),
  })
  .map((r): BuildTableOptions => {
    const splits = tableSplits(r.mode, r.total);
    const split = splits[r.split % splits.length] as { humans: number; ais: number };
    const hunters = r.mode === 'ai' ? split.humans : split.ais;
    const infiltrators = r.mode === 'ai' ? split.ais : split.humans;
    // An opening blackout that would hand the win to the Infiltrators is refused by validateTable.
    const startWithDay = hunters === infiltrators + 1 ? true : r.startWithDayCoin;
    const eliminated: Elimination[] = [];
    const total = split.humans + split.ais;
    if (PHASES.indexOf(r.phase) >= PHASES.indexOf('lights_on')) {
      const seen = new Set<number>();
      for (const raw of r.eliminate) {
        const seat = raw % total;
        if (seen.has(seat) || seen.size >= total - 1) {
          continue;
        }
        seen.add(seat);
        eliminated.push({ seat, by: seat % 2 === 0 ? 'blackout' : 'vote' });
      }
    }
    return {
      mode: r.mode,
      humans: split.humans,
      ais: split.ais,
      phase: r.phase,
      seed: r.seed,
      startWithDay,
      winner: r.phase === 'game_over' ? (r.winner ?? 'hunter') : r.winner,
      eliminated,
    };
  });

/** Arbitrary table snapshots: both modes, 4 to 16 seats, all 11 phases, random hidden data. */
export const arbTableSnapshot: fc.Arbitrary<TableSnapshot> = arbTableOptions.map((o) => buildTable(o));

/** A generated turn text: queued for screening and sent by the speaker (G `sentText` follows explicit sends). */
function mirroredText(text: string | null): { pendingText: string | null; sentText: string | null } {
  return { pendingText: text, sentText: text };
}
