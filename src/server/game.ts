// Game: one room's table, its state record, its outbound state pushes, and its work machinery
// (02-rules-engine).
// Sources: .kiro/specs/02-rules-engine/design.md ("Components and Interfaces: Game", "Data Models:
// State", "Snapshot mapping", "Message recipients", "Error Handling", "Engine internals: Tokens,
// work, and abort; Waiting") and requirements ENG-SVC-01, -02, -04, -05..09, ENG-LIFE-03, -04, -06,
// ENG-MOD-04, ENG-AI-02, ENG-AI-05.
//
// Task 6.1: the constructor, the state record, `snapshot()`, `push()`, `pushStateTo()`, the `phase`
// getter, and the `handle()` and `run()` stubs.
//
// Task 6.2 (this revision): the token machinery and the abort path. It adds
//   - `phaseToken` and `windowToken` generations, bumped by `enterPhase`, `openWindow`, and
//     `enterGameOver`;
//   - a Segment with an id and absolute `startedAt`/`endsAt`, opened and ended by `openSegment` and
//     `endSegment`, plus a reveal id bumped by `advanceReveal`;
//   - a pending-message id (`beginPending`, `retirePending`) for screening scopes;
//   - `waitUntil(deadlineAt)` on the Clock, which rejects with `GameAborted` on abort;
//   - `work(...)`, the guarded helper that runs one Brain or Moderator call under a scope, an
//     absolute deadline, and an optional acting seat;
//   - `inTime(deadlineAt)`, the Deadline_Rule (`now() < deadlineAt`, strict);
//   - `abort()`, which stops every timer, wait, and call, and resolves the internal outcome as
//     aborted. `run()` returns the outcome promise, which `abort()` or an unexpected error settles
//     (task 7.1).
//
// Task 8.1: speaking turns and the discussion rounds. `discussion()` runs the rounds over
// `speakingOrder`. `runTurn` opens and closes one turn: its window, its Segment, the draft and explicit
// `say` rules (ENG-TURN-03 to 06), the AI `speak` call (ENG-TURN-07), the buzzer, and the reveal. The
// reaction gestures are task 8.5.
//
// Task 8.7: challenges (ENG-CHAL-01 to 12). After each discussion reveal, `afterDiscussionTurn` runs the call
// (`runChallenge`), the grant (`runGrant`), and, for a granted hand, the challenger's answer turn through `runTurn`.
// Early hands and call hands are private (`handMember`, `setCallHand`). The holder's choice is set by `onGrant` and
// `askHolderGrant`, and `grantPick` resolves it. Every AI call goes through `canStartCall()`.
//
// Task 8.5: reaction Segments and linger (ENG-REACT-01 to 06, ENG-LING-01, 02). Each Segment is cut into
// 4,000 ms buckets from its start. Requests are kept per seat and published in ascending seat order when a
// bucket ends (`publishBucket`, `reconcileSegment`, `armBucketTimer`). `endSegment` publishes the partial
// bucket before the next reveal or phase. AI reactions open at each window opening (`openReactionWindow`).
// `linger(reveal)` holds the table on the visible reveal after the last discussion turn.
//
// Task 8.4: the Day 1 ice breaker (ENG-ICE-01 to 08, ENG-INTRO-04). `discussion()` runs the ice breaker as round 0 on
// Day 1 when `icebreaker` is on, and otherwise announces `dayDiscussion`. `icebreakerQuestion` asks the optional
// QuestionProvider through the `game` scope until `icebreakerDeadlineAt`, and falls back to `fallbackQuestion`.
//
// Task 8.2: the screening adapter and Message_Reveal. `queue` decides eligibility at queue time (an Audience
// starts `moderator.screen` with a deadline anchored at its start; no Audience stores `noAudience`).
// `startScreening` runs the call under the `screening` scope. `storeVerdict` keeps a result only for the
// turn's live pending message. `runTurn` waits in reviewing (`awaitVerdict`) only until that verdict or its
// original deadline. `revealTurn` sends the reveal and, for a blocked message, the speaker's strike notice.
//
// Task 7.2: the morning status vote (ENG-STAT-01 to 09, ENG-AI-01, ENG-AI-04, ENG-TRANS-06). The
// window, the live hands, the AI asks, and the close are in the `statusVote` slot and its helpers.
// The run loop adds the Transcript day header `--- Day n ---` once per day.
//
// Task 9.1: accusations (ENG-ACC-01 to 06, ENG-AI-03). `accusations()` runs the input round for `accuseSeconds`
// (`onAccuse` for humans, `askAccuseAIs` and `applyAccuseAnswer` for AI seats). At the deadline it ends the Segment,
// tallies once with `tallyAccusations`, publishes the `accusations` message, and holds the result for `LINGER_MS` in
// its own Segment. `dayResultNoTrial()` runs only when nobody is on trial.
//
// Task 9.2: the trial (ENG-TRIAL-01 to 03, ENG-TURN-09, ENG-LING-01). `trial()` announces `trialStart`, then runs one
// `defence` turn per accused seat in ascending order through `runTurn`, with a one-round schedule over the accused. It
// skips a seat that is dead when reached, never calls `afterDiscussionTurn`, and lingers on the latest reveal.
// `finalVote()` runs the final vote (task 9.3, below).
//
// Task 9.3: the final vote (ENG-VOTE-01 to 09, ENG-AI-03, ENG-AI-08). `finalVote()` runs one ask window per accused in
// seat order, each `voteAskMs` long, with hands shown for `HANDS_MS`. The window accepts `vote` only while open. AI
// answers are asked once, held privately, and applied when their accused is called. The vote elimination calls
// `reapStaleWork()` right after it marks the seat dead. The winner is recorded in the snapshot and never projected
// before `game_over`.
//
// Task 10.x: the blackout, lights on, and game over (ENG-BLK-01 to 12, ENG-LIGHT-01 to 03, ENG-OVER-01 to 05).
// `blackout()` numbers the phase `dayNumber + 1`, refreshes the Mastermind (`refreshMastermind`), and runs the rounds on
// absolute ends counted from the blackout start. Human picks and power picks arrive through `onBlackout` (`recordPick`,
// `recordPower`). AI answers come from `askBlackoutAIs` and `askPowerAIs`, and each usable answer goes through the same
// recorders. `awardExamination` gives the Examiner its result before the erase. `lightsOn()` resolves the erase and the
// shield, announces the outcome, and holds for `LIGHTS_ON_MS`. `over()` sends the final disclosure, the `gameOver`
// narration, and the `game_over` message, in that order.
//
// Task 6.3: `handle(memberId, message)` routes the eight owned client types. The gates are the seat
// mapping by public player id, the type ownership, the eliminated-seat rule (with the explicit-`say`
// notice), the coarse phase gate, and the finished check. The owners are no-op stubs for later tasks.
// It also adds `hasAudience()` and the private `canStartCall()` guard. The guard is not yet wired
// into `work`, because later call sites add it.
//
// Interface extensions (design.md, "Tokens, work, and abort", list "Interface extensions"):
//   - `actorSeat`: an optional sixth argument of `work`. While that seat is alive the result is
//     accepted. Once the seat is eliminated the call expires and resolves `undefined`, with no fallback.
//   - `game` scope: the question request. It stays live until abort or game over, not until a phase
//     or window change. It still obeys its own absolute deadline (a live call past it yields the
//     fallback) and its signal aborts on abort and on every completion path.
//   - `screening` scope: captures the phase token, the window token of the turn that owns the pending
//     message, and the pending-message id. Closing turn input and entering reviewing change neither
//     token, so screening survives both. It expires on replacement (`beginPending`), reveal
//     (`retirePending`), its original absolute deadline (never extended), a phase or window change,
//     and abort.
//   - Segment controller: a Segment carries its own AbortController, so ending the Segment aborts its
//     calls directly.
//   - `abort()` before `game_over` stops every send and every timer. After `game_over` it changes
//     nothing, so `pushStateTo` (reconnect) and the closing messages keep working (ENG-LIFE-05).
//
// Seating decision (task 6.1): the constructor draws the seats with `assignSeats` and the injected
// `services.rng`. Setup in `run()` (design "Main loop") does not draw them again. The constructor
// starts no timer.
//
// Task 7.1: `run()` returns the outcome promise. Its setup (in this order, one rng stream):
//   1. the constructor's `assignSeats` draws (already before `run()`);
//   2. `aiModels` across the AI seats: shuffled only when there are two or more distinct picks, else
//      seat by seat in ascending order, with `null` for an AI seat that has no pick;
//   3. one persona per AI seat from `personas.create(aiCount, rng)`;
//   4. `brainFactory(identity, config, table, model)` once per AI seat, in ascending seat order.
// The Mastermind (ENG-SET-06) is the lowest-seated Infiltrator, set in the constructor's table, so
// the first state push already shows it. The intro then holds `intro` for `pauseMs(INTRO_MS)`, sends
// the narration and the role notices, and sets the ice breaker deadline. The run loop has one slot
// per later phase. In 7.1 each slot enters its phase, pushes, and parks until abort.
//
// Seating decision (task 6.1): the constructor draws the seats with `assignSeats` and the injected
// `services.rng`. Setup in `run()` (design "Main loop") does not draw them again. The constructor
// starts no timer.
//
// Clock rule: this file reads time only through `services.clock` and random values only through
// `services.rng`. It reads no ambient wall clock, timer global, or ambient random source.
//
// Imports: src/shared, logic.ts, projection.ts, services.ts (types), and validation.ts (type only).
// It never imports src/client, tests, or a room, socket, or provider module.

import {
  AI_SUGGESTION_ROUNDS,
  CHALLENGE_CALL_SECONDS,
  CHALLENGE_GRANT_SECONDS,
  STATUS_REPORT_LIMIT,
  blackoutRoundCount,
  cleanMessage,
  stripPunctuation,
  teamOf,
  validateTable,
  type BlackoutSignal,
  type GameConfig,
  type InfiltratorSide,
  type Phase,
  type ClientGestureKind,
  type Reveal,
  type ServerMessage,
  type SnapshotSeat,
  type TableSnapshot,
  type VoteResult,
} from '../shared/protocol.js';
import {
  assignSeats,
  checkWinner,
  mentions,
  resolveInfiltratorTarget,
  speakingOrder,
  tallyAccusations,
  tallyVotes,
} from './logic.js';
import {
  blackoutSignalRecipients,
  buildDayGesture,
  buildGameOver,
  projectPrivateState,
  projectPublicState,
} from './projection.js';
import {
  accuseStart,
  blackoutFalls,
  challengeGranted,
  challengeKept,
  challengeUsedNotice,
  dayDiscussion,
  examinationNotice,
  gameOver,
  icebreakerDone,
  icebreakerStart,
  introText,
  lightsOnDeath,
  lightsOnNoDeath,
  mastermindNotice,
  noTrial,
  notYourTurnNotice,
  roleNotice,
  trialStart,
  sentNotice,
  speakingTurnOnlyNotice,
  statusReport,
  statusVoteRejected,
  statusVoteStart,
  struckNotice,
  tooLateNotice,
  updatedNotice,
  voteEliminated,
  voteNobody,
  voteStart,
  type Narration,
  type NoticeText,
} from './narration.js';
import { fallbackQuestion } from './questions.js';
import {
  AI_REACTION_CHANCE,
  AI_REACTION_TIMEOUT_MS,
  DAY_GESTURE_WINDOW_MS,
  DRAFT_SETTLE_MS,
  HANDS_MS,
  ICEBREAKER_WAIT_MS,
  INTRO_MS,
  LIGHTS_ON_MS,
  LINGER_MS,
  MODERATOR_TIMEOUT_MS,
  RESULT_MS,
  pauseMs,
  readingMs,
  statusRequired,
  statusVoteMs,
  voteAskMs,
} from './timing.js';
import { Transcript, type SayOccasion } from './transcript.js';
import {
  BRAIN_FALLBACKS,
  SCREENING_REASONS,
  matchCandidateName,
  normalizeVerdict,
  type BaseContext,
  type Brain,
  type BrainIdentity,
  type BlackoutSignalContext,
  type CandidatesContext,
  type ChallengeContext,
  type ChooseContext,
  type GrantContext,
  type ReactContext,
  type ScreenInput,
  type ScreenVerdict,
  type SpeakContext,
  type StatusVoteContext,
  type TableInfo,
} from './agents/contract.js';
import type { GameHost, GameOptions, GameOutcome, GameServices, Timer } from './services.js';
import type { RoutedClientMessage } from './validation.js';

/**
 * Rejection reason for every wait that is open or started after `abort()`, and after game over
 * (ENG-LIFE-04). Later tasks catch it at the phase loop and stop.
 */
export class GameAborted extends Error {
  constructor() {
    super('game aborted');
    this.name = 'GameAborted';
  }
}

/**
 * A reaction Segment (design "Data Models: State"). It has an id, an absolute start and end, and its
 * own AbortController. Ending it aborts the calls scoped to it.
 *
 * Its reaction buckets are 4,000 ms wide and anchored at `startedAt` (ENG-REACT-02). Bucket `k` covers
 * `[startedAt + 4000 k, startedAt + 4000 (k + 1))`, and its nominal end is `startedAt + 4000 (k + 1)`.
 * `index` is the bucket that collects `requests`, the latest kept request of each seat. Every entry
 * point reconciles the overdue buckets before it touches `requests`, so a request never lands in an
 * expired bucket. `timer` is the next full-bucket boundary, or null when none is left. A Segment with
 * `allowAiReactions: false` (challenge call and grant) starts no AI reaction call.
 */
export interface Segment {
  readonly id: number;
  readonly phaseToken: number;
  readonly startedAt: number;
  readonly endsAt: number;
  readonly controller: AbortController;
  readonly allowAiReactions: boolean;
  /** Index of the bucket that collects `requests`. */
  index: number;
  /** The kept request of each seat in bucket `index`. A later request from the same seat replaces it. */
  readonly requests: Map<number, ClientGestureKind>;
  /** The Clock timer for the next full-bucket boundary, or null. */
  timer: Timer | null;
}

/** The answer of a reaction call (ENG-REACT-04): null for no gesture, or one thumbs kind. */
type ReactionAnswer = { kind: ClientGestureKind } | null;

/** Lead time kept free before a Segment's end, so an AI reply has time to arrive (ENG-REACT-04). */
const REACTION_LEAD_MS = 100;

/**
 * The scope a work call is bound to (design "Tokens, work, and abort"). A result is accepted only
 * while its scope is still live.
 *
 * - `phase`: alive until the phase token changes (phase exit).
 * - `window`: alive until the phase or window token changes.
 * - `segment`: alive while the Segment id, the reveal id, and the phase token match, and before the
 *   Segment's absolute end.
 * - `screening` (extension): alive while the pending-message id, the phase token, and the window token
 *   still match. It is retired by replacement, reveal, a phase or window change, its own absolute
 *   deadline (passed to `work`), and abort. Input close and reviewing do not retire it.
 * - `game` (extension): alive until abort or game over, through phase and window changes. Its own
 *   deadline (passed to `work`) still applies.
 */
export type WorkScope =
  | { kind: 'game' }
  | { kind: 'phase'; phaseToken: number }
  | { kind: 'window'; phaseToken: number; windowToken: number }
  | { kind: 'segment'; phaseToken: number; segmentId: number; revealId: number }
  | { kind: 'screening'; phaseToken: number; windowToken: number; pendingId: number };

/** One in-flight work call, registered until it settles. */
interface PendingCall {
  readonly scope: WorkScope;
  readonly actorSeat: number | undefined;
  readonly controller: AbortController;
  /** Settles the call as expired (resolves `undefined`) and aborts its signal. */
  expire(): void;
}

/** Machinery of one Game. It holds the tokens, the controllers, the timers, and the in-flight work. */
interface Bookkeeping {
  /** Game-wide signal. Aborted by `abort()` and by game over. */
  readonly controller: AbortController;
  phaseController: AbortController;
  windowController: AbortController;
  segment: Segment | null;
  phaseToken: number;
  windowToken: number;
  revealId: number;
  /** The current pending-message id, or null when no message is pending. */
  pendingId: number | null;
  nextSegmentId: number;
  nextPendingId: number;
  readonly timers: Set<Timer>;
  /** Rejectors of the open waits. Each one removes itself when it settles. */
  readonly waits: Set<(error: GameAborted) => void>;
  readonly pending: Set<PendingCall>;
  /** The internal outcome. `run()` returns its promise. `abort()` resolves it, and a bug rejects it. */
  readonly outcome: {
    promise: Promise<GameOutcome>;
    resolve: (outcome: GameOutcome) => void;
    reject: (error: unknown) => void;
  };
  /** Set by `abort()` or game over. Later timers and calls do nothing once this is true. */
  finished: boolean;
  /** Set by `abort()` only. Stops every send. */
  aborted: boolean;
}

/**
 * The state record of a freshly seated table, before the intro. Every field of TableSnapshot is
 * present. `mastermindSeat` is the lowest-seated Infiltrator (ENG-SET-06), or null for a table with
 * no Infiltrator (not reachable through `validateTable`).
 */
function initialTable(
  roomCode: string,
  config: GameConfig,
  seats: SnapshotSeat[],
  mastermindSeat: number | null,
): TableSnapshot {
  return {
    roomCode,
    phase: 'intro',
    dayNumber: 0,
    statusReportsRemaining: STATUS_REPORT_LIMIT,
    config,
    seats,
    phaseEndsAt: null,
    turn: null,
    upcomingSpeakers: [],
    discussionRound: 0,
    blackoutRound: 0,
    statusVote: null,
    latestStatusReport: null,
    icebreaker: null,
    challenge: null,
    earlyChallengeHands: [],
    challengesUsed: [],
    lastReveal: null,
    reviewing: false,
    accusationMarks: [],
    accusationsRevealed: false,
    accusationResult: null,
    suspects: [],
    vote: { candidateSeat: null, hands: [], handsUp: false, ballots: [], result: null },
    mastermindSeat,
    blackoutPicks: [],
    powerTargets: [],
    examinations: [],
    winner: null,
  };
}

/** A promise with its resolver and rejecter, built without a deferred executor on the class. */
function deferredOutcome(): Bookkeeping['outcome'] {
  let resolve: (outcome: GameOutcome) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<GameOutcome>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/**
 * The lowest-seated Infiltrator (ENG-SET-06), or null when no seat is an Infiltrator. Seats are
 * compared by number, so the order of the input does not matter.
 */
function lowestInfiltratorSeat(seats: readonly SnapshotSeat[]): number | null {
  let lowest: number | null = null;
  for (const seat of seats) {
    if (seat.role === 'infiltrator' && (lowest === null || seat.seat < lowest)) {
      lowest = seat.seat;
    }
  }
  return lowest;
}

/**
 * Fisher–Yates shuffle of a copy of `items`, one `rng` draw per swap from the last index down to 1.
 * The input is not changed. This matches the shuffle of `logic.ts`, which is not exported.
 */
function shuffled<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const held = out[i] as T;
    out[i] = out[j] as T;
    out[j] = held;
  }
  return out;
}

/**
 * The model for each AI seat, in ascending seat order (ENG-SET-07). With two or more distinct picks,
 * the picks are shuffled with `rng` and dealt to the AI seats in that order. With one distinct pick
 * or none, the picks keep their order and no draw is made. An AI seat past the last pick gets `null`
 * (mock mode). Picks past the number of AI seats are not used.
 */
function assignModels(aiCount: number, picks: readonly string[], rng: () => number): (string | null)[] {
  const ordered = new Set(picks).size > 1 ? shuffled(picks, rng) : [...picks];
  return Array.from({ length: aiCount }, (_, index) => (index < ordered.length ? (ordered[index] as string) : null));
}


/**
 * The largest margin, in ms, that an AI's status-vote answer must arrive before the window ends
 * (ENG-STAT-04). The margin is 10 % of the window when that is smaller.
 */
const STATUS_MARGIN_MAX_MS = 300;

/**
 * The largest margin, in ms, below a speaker's turn length that its `speak` answer must arrive within
 * (ENG-TURN-07). The margin is 10 % of the turn when that is smaller.
 */
const SPEAK_MARGIN_MAX_MS = 2_000;

/** The most lines of other players a speak context carries in `othersLines` (build/19 section 3). */
export const OTHERS_LINES = 8;

/**
 * How many shown messages the Game keeps for `othersLines`. More than OTHERS_LINES, so that after the speaker's
 * own lines are left out there are still OTHERS_LINES lines of others whenever the game has that many.
 */
const SHOWN_LINES_KEPT = 64;

/**
 * A speak context carries `justShown` when the latest shown message was revealed at most this long before the turn
 * opened (build/20 section 1). Inside a round the next turn opens at the reveal; the first turn of a day and the first
 * defence come long after the last reveal, so they get none.
 */
export const JUST_SHOWN_MS = 2_000;

/** Accepts only a raised-hand boolean from a status-vote Brain call. Anything else is a wrong shape. */
function acceptBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

/**
 * Accepts the final-vote answer of a Brain (ENG-VOTE-05): a name string, or null for no vote. Anything else is a
 * wrong shape. The name is matched later, against the accused.
 */
function acceptVote(value: unknown): string | null | undefined {
  return typeof value === 'string' || value === null ? value : undefined;
}

/**
 * Accepts the `choose` answer of a Guardian or an Examiner (ENG-BLK-10): a name string, or null for no pick. It has the
 * same shape as a vote answer. Anything else is a wrong shape, and the name is matched later, against the candidates.
 */
function acceptChoice(value: unknown): string | null | undefined {
  return acceptVote(value);
}

/**
 * Accepts the blackout-signal answer of an AI Infiltrator (ENG-BLK-07): exactly `{ target }`, where the target is a
 * string or null. Anything else is a wrong shape.
 */
function acceptSignal(value: unknown): { target: string | null } | undefined {
  if (typeof value !== 'object' || value === null || !('target' in value) || Object.keys(value).length !== 1) {
    return undefined;
  }
  const target = value.target;
  return target === null || typeof target === 'string' ? { target } : undefined;
}

/**
 * The budget margin, in ms, between an AI suggestion's deadline and its round's end (ENG-BLK-07). The call's budget is
 * the time left in the round minus this margin.
 */
const BLACKOUT_CALL_MARGIN_MS = 800;

/** The margin, in ms, between the Guardian and Examiner calls' deadline and the blackout's end (ENG-BLK-10). */
const POWER_CALL_MARGIN_MS = 1_000;

/**
 * Accepts the accusation answer of a Brain (ENG-AI-03): an array whose items are all strings. An empty array
 * is a valid answer (no accusations). Anything else is a wrong shape. Names are matched later, against the
 * living players at the time the answer is applied.
 */
function acceptNames(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const items: unknown[] = value;
  const names: string[] = [];
  for (const item of items) {
    if (typeof item !== 'string') {
      return undefined;
    }
    names.push(item);
  }
  return names;
}

/**
 * The largest margin, in ms, below a challenge window's end that an AI's hand or grant answer must arrive
 * before (ENG-CHAL-04). The margin is 10 % of the window when that is smaller.
 */
const CHALLENGE_MARGIN_MAX_MS = 300;

/** The challenge record of the table snapshot (design "Data Models: State"). */
type ChallengeRecord = NonNullable<TableSnapshot['challenge']>;

/**
 * Returns `seats` with `seat` added or removed, in ascending order, as a new array. Returns null when the
 * set would not change, so the caller pushes only a real change (ENG-CHAL-03, ENG-CHAL-04).
 */
function withHand(seats: readonly number[], seat: number, raised: boolean): number[] | null {
  if (seats.includes(seat) === raised) {
    return null;
  }
  return raised ? [...seats, seat].sort((a, b) => a - b) : seats.filter((other) => other !== seat);
}

/**
 * Accepts the holder's grant answer from a Brain (ENG-CHAL-05, ENG-CHAL-06). `{ to: null }` keeps the floor
 * and gives `'keep'`. `{ to: codename }` gives the seat of the raised hand with that codename, compared
 * case-insensitively through `matchCandidateName`. Any other value, including a name that is not a raised
 * hand, is undefined, which `work` maps to no usable answer.
 */
function acceptGrant(
  value: unknown,
  hands: readonly { seat: number; codename: string }[],
): number | 'keep' | undefined {
  if (typeof value !== 'object' || value === null || !('to' in value) || Object.keys(value).length !== 1) {
    return undefined;
  }
  const to = value.to;
  if (to === null) {
    return 'keep';
  }
  const named = matchCandidateName(to, hands.map((hand) => hand.codename));
  if (named === null) {
    return undefined;
  }
  return hands.find((hand) => hand.codename === named)?.seat;
}

/**
 * Accepts a generated ice breaker question (ENG-ICE-02). It must be a string with some non-blank content.
 * The string is kept exactly as the provider wrote it (ENG-ICE-05). Anything else, including `null`, is
 * undefined, which `work` maps to the fallback.
 */
function acceptQuestion(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/**
 * Accepts exactly the Brain's `{ text }` answer, with a string or null text and no other key. The
 * contract's `SpeakTurnSchema` describes the provider's `{ notes, message }` output, not this result, so
 * the check is local. Anything else is a wrong shape.
 */
function acceptSpeak(value: unknown): { text: string | null } | undefined {
  if (typeof value !== 'object' || value === null || Object.keys(value).length !== 1) {
    return undefined;
  }
  if (!('text' in value)) {
    return undefined;
  }
  const text = value.text;
  if (text === null) {
    return { text: null };
  }
  return typeof text === 'string' ? { text } : undefined;
}

/**
 * Accepts a reaction answer (ENG-AI-02, ENG-REACT-05): exactly `null` (no gesture), or an object whose only
 * key is `kind` with `thumbs_up` or `thumbs_down`. Anything else is undefined, which `work` maps to the
 * fallback `null`.
 */
function acceptReaction(value: unknown): ReactionAnswer | undefined {
  if (value === null) {
    return null;
  }
  if (typeof value !== 'object' || !('kind' in value) || Object.keys(value).length !== 1) {
    return undefined;
  }
  const kind = value.kind;
  return kind === 'thumbs_up' || kind === 'thumbs_down' ? { kind } : undefined;
}

/** The verdict of a screening that failed closed (ENG-SCR-05, ENG-SCR-06). Each call returns a new object. */
function unverifiedVerdict(): ScreenVerdict {
  return { allowed: false, reason: SCREENING_REASONS.unverified };
}

/**
 * Accepts the strict Moderator result union (ENG-SCR-06): exactly `{ allowed: true }`, or exactly
 * `{ allowed: false, reason }` with a string reason. A blank reason becomes `emptyReason` through
 * `normalizeVerdict`, and any other reason is kept as given, including `busy`. Every other value (an extra
 * key, a non-string reason, a wrong `allowed`, or a non-object) is undefined, which `work` maps to `unverified`.
 */
function acceptVerdict(value: unknown): ScreenVerdict | undefined {
  if (typeof value !== 'object' || value === null || !('allowed' in value)) {
    return undefined;
  }
  const keys = Object.keys(value).sort();
  if (value.allowed === true) {
    return keys.length === 1 && keys[0] === 'allowed' ? { allowed: true } : undefined;
  }
  if (value.allowed !== false || keys.length !== 2 || keys[0] !== 'allowed' || keys[1] !== 'reason') {
    return undefined;
  }
  const reason: unknown = 'reason' in value ? value.reason : undefined;
  return typeof reason === 'string' ? normalizeVerdict({ allowed: false, reason }) : undefined;
}

/** The kinds of speaking turn (ENG-TURN-01). Each kind names its Transcript occasion. */
export type TurnKind = 'discussion' | 'icebreaker' | 'defence' | 'challenge';

/**
 * The optional Brain context of a turn. Each field applies only to the turn kinds named here. A
 * defence turn sets `defending: true` on its `speak` call, so `defending` is not a field here.
 */
export interface TurnContext {
  /** Codenames the defence answers. */
  suspects?: readonly string[];
  /** The ice breaker question. */
  icebreaker?: string;
  /** The message a challenge answer responds to, with its holder's seat, codename, and text. */
  challenge?: { holderSeat: number; to: string; message: string };
}

/**
 * A candidate message waiting for its reveal (ENG-TURN-06). `verdict` is the screening result, or
 * null while the screening is still open. `deadlineAt` is the absolute screening deadline, fixed when the
 * screening starts, or null when no screening started (no Audience). `verdictWaiters` holds the reviewing
 * wait, which is woken when the verdict is stored.
 */
interface Pending {
  readonly id: number;
  readonly text: string;
  readonly source: 'explicit' | 'draft' | 'ai';
  verdict: ScreenVerdict | null;
  deadlineAt: number | null;
  readonly verdictWaiters: Set<() => void>;
}

/** An auto draft that has not settled yet (ENG-TURN-05). `timer` is its settle timer. */
interface Draft {
  readonly text: string;
  timer: Timer | null;
}

/** One open speaking turn and its private machinery. Nothing here is in the snapshot except the speaker and the pending text. */
interface TurnRun {
  readonly seat: number;
  readonly kind: TurnKind;
  readonly endsAt: number;
  /** When the turn opened, for `justShown` (build/20). */
  readonly openedAt: number;
  readonly occasion: SayOccasion;
  readonly context: TurnContext;
  open: boolean;
  pending: Pending | null;
  draft: Draft | null;
  /** Explicit sends this turn, so the first gets `sentNotice` and each later one `updatedNotice`. */
  explicitSends: number;
}

/** The speaking schedule of the discussion (ENG-RULE-01). Null outside a schedule. */
interface Schedule {
  readonly day: number;
  readonly totalRounds: number;
  /** Seats that had a slot when the schedule began. */
  readonly scheduled: ReadonlySet<number>;
  /** The current round: 0 during the ice breaker, then 1, 2, ... for the discussion rounds. */
  round: number;
  /** The current round's order, from `speakingOrder`. */
  order: number[];
  /** Index in `order` of the current speaker, or of the last one reached. */
  index: number;
}

/** Access to an explicit send: open for this seat's turn, or the notice that refuses it (ENG-TURN-04). */
type SayAccess = { open: true; run: TurnRun } | { open: false; notice: NoticeText };

/** Client message types this Game routes (design "Action table (`handle`)"). */
type OwnedType = 'say' | 'accuse' | 'vote' | 'status_vote' | 'blackout' | 'gesture' | 'challenge' | 'grant';

/** The routed client message of one owned type. */
type Owned<T extends OwnedType> = Extract<RoutedClientMessage, { t: T }>;

type OwnedMessage = Owned<OwnedType>;

/** The phases in which a gesture can be kept (ENG-REACT-01). Each one has its own Segments. */
const GESTURE_PHASES: readonly Phase[] = ['day_discussion', 'day_accuse', 'day_trial', 'day_vote'];

/**
 * The phases in which each owned type except `say` can reach its owner. This is a coarse gate: later
 * tasks (7.2, 8.x, 9.x, 10.x) check the exact window, turn, Segment, or role inside each owner.
 *
 * `say` has no entry. A defence is a speaking turn in `day_trial`, and the explicit-`say` notices of
 * ENG-TURN-04 are sent in phases that are not speaking phases. So a living seat's `say` always reaches
 * `onSay` in every phase, and `onSay` decides all phase, turn, and notice outcomes (ENG-TURN-04).
 */
const OWNED_PHASES: Readonly<Record<Exclude<OwnedType, 'say'>, readonly Phase[]>> = {
  status_vote: ['day_status_vote'],
  accuse: ['day_accuse'],
  vote: ['day_vote'],
  blackout: ['blackout'],
  gesture: GESTURE_PHASES,
  challenge: ['day_discussion'],
  grant: ['day_discussion'],
};

function isOwnedMessage(message: RoutedClientMessage): message is OwnedMessage {
  return message.t === 'say' || Object.hasOwn(OWNED_PHASES, message.t);
}

export class Game {
  private readonly host: GameHost;
  private readonly services: GameServices;
  private readonly table: TableSnapshot;
  private readonly bookkeeping: Bookkeeping;
  /** Set by setup. Holds the Narrator's log of this game (ENG-TRANS-01). */
  private transcript: Transcript | null = null;
  /** One Brain per AI seat, built in setup (ENG-SET-08). Never part of the snapshot. */
  private readonly brains = new Map<number, Brain>();
  /** Clock time when `run()` started. Base of the ice breaker deadline. */
  private startedAt = 0;
  /** Absolute ice breaker deadline (ENG-INTRO-04), or null while the ice breaker is off. */
  private icebreakerDeadlineAt: number | null = null;
  /** Absolute end of the open status-vote window (ENG-STAT-02), or null when no window is open. */
  private statusVoteEndsAt: number | null = null;
  /** Absolute end of the open accusation input round (ENG-ACC-01), or null when no round is open. */
  private accuseEndsAt: number | null = null;
  /** The promise `run()` returns, built on the first call. */
  private runPromise: Promise<GameOutcome> | null = null;
  /** The open speaking turn, or null between turns and outside the discussion (ENG-TURN-01). */
  private turn: TurnRun | null = null;
  /** The discussion's speaking schedule (ENG-RULE-01), or null outside a schedule. */
  private schedule: Schedule | null = null;
  /**
   * The reveals each AI seat has considered for a reaction (ENG-REACT-04), by reveal id. A seat marks a reveal
   * before its 0.5 draw, so it is asked at most once per reveal.
   */
  private readonly considered = new Map<number, Set<number>>();
  /** The AI seats whose reaction call is still open (ENG-REACT-04). One call per seat at a time. */
  private readonly reactionsInFlight = new Set<number>();
  /**
   * The latest shown messages, oldest first, with their seats (build/19). Struck and silent turns are never
   * added. Kept short; `speakContext` takes the last OTHERS_LINES of other seats from it.
   */
  private readonly shownLines: { seat: number; text: string }[] = [];

  /** The accused of the open vote, in ascending seat order (task 9.3). */
  private voteOrder: number[] = [];
  /** Index in `voteOrder` of the accused whose window has started, or -1 before the first window. */
  private voteIndex = -1;
  /** Absolute end of the open ask window (ENG-VOTE-02), or null when no window accepts hands. */
  private voteEndsAt: number | null = null;
  /** The AI seats that already had their one `vote` call this vote (ENG-VOTE-05). */
  private readonly voteAsked = new Set<number>();
  /** Validated AI answers for accused that are not called yet: AI seat to accused seat (ENG-VOTE-05). */
  private readonly voteAnswers = new Map<number, number>();

  /**
   * Absolute end of the open blackout (ENG-BLK-04), or null outside a blackout. Human picks and power picks are accepted
   * strictly before it, and round boundaries do not close them.
   */
  private blackoutEndsAt: number | null = null;
  /** The AI Infiltrators that gave a usable answer in this blackout (ENG-BLK-08). A lone one stops asking after it. */
  private readonly blackoutAnswered = new Set<number>();

  /**
   * Validates the table and seats the humans and AI. Throws RangeError when `validateTable` rejects
   * the table, when `humanIds.length` differs from `config.humanCount`, or when a human id repeats.
   * The validation runs before anything is stored, so a failed construction leaves no state behind.
   * Starts no timer (ENG-SVC-07).
   */
  constructor(options: GameOptions) {
    const { roomCode, config, humanIds, host, services } = options;

    const problem = validateTable(
      config.humanCount,
      config.aiCount,
      config.infiltratorSide,
      config.startWithDay,
    );
    if (problem !== null) {
      throw new RangeError(problem);
    }
    if (humanIds.length !== config.humanCount) {
      throw new RangeError(
        `humanIds lists ${humanIds.length} players but config.humanCount is ${config.humanCount}`,
      );
    }

    const assigned = assignSeats(humanIds, config, services.rng);
    const seats: SnapshotSeat[] = assigned.map((seat) => ({
      seat: seat.seat,
      codename: seat.codename,
      look: { color: seat.look.color, skin: seat.look.skin },
      alive: true,
      eliminatedBy: null,
      role: seat.role,
      isAI: seat.isAI,
      humanId: seat.humanId,
    }));

    this.host = host;
    this.services = services;
    this.table = initialTable(roomCode, structuredClone(config), seats, lowestInfiltratorSeat(seats));
    this.bookkeeping = {
      controller: new AbortController(),
      phaseController: new AbortController(),
      windowController: new AbortController(),
      segment: null,
      phaseToken: 0,
      windowToken: 0,
      revealId: 0,
      pendingId: null,
      nextSegmentId: 0,
      nextPendingId: 0,
      timers: new Set<Timer>(),
      waits: new Set<(error: GameAborted) => void>(),
      pending: new Set<PendingCall>(),
      outcome: deferredOutcome(),
      finished: false,
      aborted: false,
    };
  }

  /** The current phase. */
  get phase(): Phase {
    return this.table.phase;
  }

  /**
   * A fresh deep copy of the state record (ENG-PRIV-02). The caller may change it freely. No object
   * of the copy is shared with the Game, so a later call returns the unchanged state.
   */
  snapshot(): TableSnapshot {
    return structuredClone(this.table);
  }

  /**
   * Broadcasts the current public state (ENG-LIFE-08). The snapshot and the public projection are
   * built once. Every host member, seated or not, gets `{ t: 'state', pub, priv }`, where `priv` is
   * `projectPrivateState(snapshot, memberId)` (the empty private state for a seatless member).
   * Each send is isolated: one throwing send does not stop the others. After `abort()` nothing is
   * sent (ENG-LIFE-04).
   *
   * Internal: later tasks call this after a public change. It is public so the tests can drive it.
   */
  push(): void {
    const snap = this.snapshot();
    const pub = projectPublicState(snap, this.services.clock.now());
    for (const memberId of this.host.members()) {
      this.deliver(memberId, { t: 'state', pub, priv: projectPrivateState(snap, memberId) });
    }
  }

  /**
   * Sends one member the current state, built from the current snapshot alone (ENG-LIFE-12). Use it
   * for a private-only change (sent to its owner only, never broadcast) and for a reconnect. The
   * message equals the one a connected member with the same seat receives at the same moment.
   */
  pushStateTo(memberId: string): void {
    const snap = this.snapshot();
    const pub = projectPublicState(snap, this.services.clock.now());
    this.deliver(memberId, { t: 'state', pub, priv: projectPrivateState(snap, memberId) });
  }

  /**
   * Routes one client action (ENG-LIFE-09, ENG-LIFE-10, ENG-MOD-05). The gates run in this order, and
   * every gate that fails returns without a message or a state change, except where noted:
   *
   * 1. A finished Game (aborted or `game_over`) ignores everything.
   * 2. The member maps to a seat only by its public player id (`humanId`). A seatless member is ignored.
   * 3. A type the Game does not own is ignored.
   * 4. An eliminated seat gets no effect. An explicit `say` in an active game gets the private warn
   *    notice. An auto draft and every other action are silent.
   * 5. Gate 5 applies to every owned type except `say`: a type outside its allowed phases
   *    (`OWNED_PHASES`) is ignored. `say` is not subject to it. A living seated sender's `say` always
   *    reaches `onSay` in any phase, because the `say` owner decides every phase, turn, and notice
   *    outcome (ENG-TURN-04, ENG-LIFE-09).
   *
   * Then the owner for the type runs. The owners are stubs in this task. Later tasks fill them in
   * without changing these gates.
   */
  handle(memberId: string, message: RoutedClientMessage): void {
    if (this.bookkeeping.finished) {
      return;
    }
    const seat = this.seatOf(memberId);
    if (seat === undefined) {
      return;
    }
    if (!isOwnedMessage(message)) {
      return;
    }
    if (!seat.alive) {
      if (message.t === 'say' && message.auto !== true) {
        this.deliver(memberId, { t: 'notice', ...speakingTurnOnlyNotice() });
      }
      return;
    }
    if (message.t !== 'say' && !OWNED_PHASES[message.t].includes(this.table.phase)) {
      return;
    }
    this.dispatch(seat.seat, message);
  }

  /** The seat whose public player id is `memberId`, or undefined. Nothing else identifies a player. */
  private seatOf(memberId: string): SnapshotSeat | undefined {
    return this.table.seats.find((seat) => seat.humanId === memberId);
  }

  /** Calls the owner of `message`. Each case narrows the type, so an unhandled type fails to compile. */
  private dispatch(seat: number, message: OwnedMessage): void {
    switch (message.t) {
      case 'say':
        this.onSay(seat, message);
        return;
      case 'accuse':
        this.onAccuse(seat, message);
        return;
      case 'vote':
        this.onVote(seat, message);
        return;
      case 'status_vote':
        this.onStatusVote(seat, message);
        return;
      case 'blackout':
        this.onBlackout(seat, message);
        return;
      case 'gesture':
        this.onGesture(seat, message);
        return;
      case 'challenge':
        this.onChallenge(seat, message);
        return;
      case 'grant':
        this.onGrant(seat, message);
        return;
      default: {
        const unhandled: never = message;
        throw new Error(`Unhandled owned message: ${JSON.stringify(unhandled)}`);
      }
    }
  }

  // Owner stubs. Each is a no-op that a later task replaces. Tests reach them by bracket access, so a
  // test can replace one with a spy and check the routing.

  private onSay(seat: number, message: Owned<'say'>): void {
    const access = this.sayAccess(seat);
    if (message.auto === true) {
      // An auto draft that is not accepted is silent (ENG-TURN-04).
      if (access.open) {
        this.onDraft(access.run, message.text);
      }
      return;
    }
    if (!access.open) {
      const memberId = this.humanOf(seat);
      if (memberId !== null) {
        this.deliver(memberId, { t: 'notice', ...access.notice });
      }
      return;
    }
    this.onExplicit(access.run, message.text);
  }

  /**
   * `accuse { targetSeat, accused }` (ENG-ACC-02). A living sender sets (`accused: true`) or clears (`false`) its
   * mark on a living player other than itself, only while the input round is open (`accuseWindowOpen`). A repeat
   * of the current state changes nothing and sends nothing. A real change goes to the sender only, through
   * `pushStateTo`, because marks stay private until the tally.
   */
  private onAccuse(seat: number, message: Owned<'accuse'>): void {
    if (!this.accuseWindowOpen()) {
      return;
    }
    const targetSeat = message.targetSeat;
    const target = this.table.seats[targetSeat];
    if (target === undefined || target.alive !== true || targetSeat === seat) {
      return;
    }
    const accused: unknown = message.accused;
    if (typeof accused !== 'boolean') {
      return;
    }
    const marked = this.table.accusationMarks.some(
      (mark) => mark.accuserSeat === seat && mark.targetSeat === targetSeat,
    );
    if (marked === accused) {
      return;
    }
    this.table.accusationMarks = accused
      ? [...this.table.accusationMarks, { accuserSeat: seat, targetSeat }]
      : this.table.accusationMarks.filter(
          (mark) => !(mark.accuserSeat === seat && mark.targetSeat === targetSeat),
        );
    const memberId = this.humanOf(seat);
    if (memberId !== null) {
      this.pushStateTo(memberId);
    }
  }

  /**
   * `vote { targetSeat }` (ENG-VOTE-03, ENG-VOTE-04). It acts only while the ask window of the current accused is open.
   * A raise is accepted for the current accused only, never for the sender itself, and only when the sender has no
   * hand yet, so a hand for an earlier accused stays final. `null` lowers only the sender's own hand for the current
   * accused. Any other value is ignored. A real change goes to the voter alone, because public hands appear when the
   * window closes.
   */
  private onVote(seat: number, message: Owned<'vote'>): void {
    if (!this.voteWindowOpen()) {
      return;
    }
    const vote = this.table.vote;
    const current = vote.candidateSeat;
    if (current === null) {
      return;
    }
    const own = vote.ballots.find((ballot) => ballot.voterSeat === seat);
    if (message.targetSeat === null) {
      if (own === undefined || own.targetSeat !== current) {
        return;
      }
      this.removeBallot(seat);
    } else {
      if (message.targetSeat !== current || seat === current || own !== undefined) {
        return;
      }
      this.addBallot(seat, current);
    }
    const memberId = this.humanOf(seat);
    if (memberId !== null) {
      this.pushStateTo(memberId);
    }
  }

  private onStatusVote(seat: number, message: Owned<'status_vote'>): void {
    if (!this.statusWindowOpen() || this.table.seats[seat]?.alive !== true) {
      return;
    }
    if (this.setHand(seat, message.raised)) {
      this.push();
    }
  }

  /**
   * `blackout { targetSeat }` (ENG-BLK-04, ENG-BLK-10, ENG-BLK-12). A living human acts by its role. An Infiltrator picks
   * a living Hunter-side seat, or clears its pick with `null`. A Guardian shields a living player, itself included. An
   * Examiner examines a living player other than itself. A plain Hunter has no blackout action. Every pick needs an open
   * blackout (`blackoutOpen`), so a round boundary does not close human input.
   */
  private onBlackout(seat: number, message: Owned<'blackout'>): void {
    const actor = this.table.seats[seat];
    if (!this.blackoutOpen() || actor === undefined || actor.isAI) {
      return;
    }
    const target = message.targetSeat;
    switch (actor.role) {
      case 'infiltrator':
        this.humanPick(seat, target);
        return;
      case 'guardian':
        this.recordPower(seat, target, true);
        return;
      case 'examiner':
        this.recordPower(seat, target, false);
        return;
      default:
        return;
    }
  }

  /** True while the blackout accepts picks and AI answers: the phase is `blackout` and `now() < blackoutEndsAt`. */
  private blackoutOpen(): boolean {
    return this.table.phase === 'blackout' && this.blackoutEndsAt !== null && this.inTime(this.blackoutEndsAt);
  }

  /**
   * A human Infiltrator's pick (ENG-BLK-04). A living Hunter-side seat is accepted; a self, partner, dead, or unknown
   * target is ignored. `null` clears the pick.
   */
  private humanPick(seat: number, targetSeat: number | null): void {
    if (targetSeat !== null) {
      const picked = this.table.seats[targetSeat];
      if (picked === undefined || !picked.alive || picked.role === 'infiltrator') {
        return;
      }
    }
    this.recordPick(seat, targetSeat);
  }

  /**
   * Stores one Infiltrator's latest pick (ENG-BLK-05, ENG-BLK-06). Each Infiltrator has one entry. A repeat of the
   * current pick, or a clear with nothing to clear, changes nothing. A non-null pick is written to the Infiltrators'
   * log. A human pick is sent as `blackout_signal` to the living human partners and is pushed privately to the picker
   * and to those partners. AI picks have no member to push to, so only the log and the store change.
   */
  private recordPick(seat: number, targetSeat: number | null): void {
    const picks = this.table.blackoutPicks;
    const previous = picks.find((pick) => pick.fromSeat === seat);
    if (previous === undefined ? targetSeat === null : previous.targetSeat === targetSeat) {
      return;
    }
    const signal: BlackoutSignal = { fromSeat: seat, targetSeat, at: this.services.clock.now() };
    this.table.blackoutPicks = [...picks.filter((pick) => pick.fromSeat !== seat), signal].sort(
      (a, b) => a.fromSeat - b.fromSeat,
    );
    if (targetSeat !== null) {
      this.log.addBlackoutPick({ seat, targetSeat, mastermind: seat === this.table.mastermindSeat });
    }
    const recipients = blackoutSignalRecipients(this.snapshot(), seat);
    for (const memberId of recipients) {
      this.deliver(memberId, { t: 'blackout_signal', signal: structuredClone(signal) });
    }
    // The signal message goes to the living partners only. The private state of every human Infiltrator seat changes,
    // living or not, because the projection shows the living partners' picks to any Infiltrator seat (ENG-PRIV-01).
    const owner = this.humanOf(seat);
    if (owner !== null) {
      this.pushStateTo(owner);
    }
    for (const partner of this.table.seats) {
      if (partner.role === 'infiltrator' && partner.seat !== seat && partner.humanId !== null) {
        this.pushStateTo(partner.humanId);
      }
    }
  }

  /**
   * A Guardian's shield or an Examiner's pick (ENG-BLK-10). The target is a living player, or `null` to clear. A shield
   * may name its own Guardian (`selfAllowed`), and an examination may not name its Examiner. A repeat changes nothing.
   * Only the owner's private state changes, so the owner alone gets the push (ENG-BLK-12).
   */
  private recordPower(seat: number, targetSeat: number | null, selfAllowed: boolean): void {
    if (targetSeat !== null) {
      const picked = this.table.seats[targetSeat];
      if (picked === undefined || !picked.alive || (!selfAllowed && targetSeat === seat)) {
        return;
      }
    }
    const entries = this.table.powerTargets;
    const previous = entries.find((entry) => entry.seat === seat);
    if (previous === undefined ? targetSeat === null : previous.targetSeat === targetSeat) {
      return;
    }
    this.table.powerTargets = [...entries.filter((entry) => entry.seat !== seat), { seat, targetSeat }].sort(
      (a, b) => a.seat - b.seat,
    );
    const memberId = this.humanOf(seat);
    if (memberId !== null) {
      this.pushStateTo(memberId);
    }
  }

  /** The living Hunter-side seats in ascending order. These are the only legal erase, suggestion, and examination targets. */
  private legalTargetSeats(): number[] {
    return this.livingSeats()
      .filter((seat) => seat.role !== 'infiltrator')
      .map((seat) => seat.seat);
  }

  private onGesture(seat: number, message: Owned<'gesture'>): void {
    const segment = this.bookkeeping.segment;
    if (segment === null || !GESTURE_PHASES.includes(this.table.phase) || this.table.seats[seat]?.alive !== true) {
      return;
    }
    const kind: unknown = message.kind;
    if (kind !== 'thumbs_up' && kind !== 'thumbs_down') {
      return;
    }
    if (!this.inTime(segment.endsAt)) {
      return;
    }
    this.keepRequest(segment, seat, kind);
  }

  /**
   * `challenge { raised }` (ENG-CHAL-03, ENG-CHAL-04, ENG-CHAL-11). While the holder's discussion message is still
   * open for input, the hand is an early hand: it is stored privately and pushed to its owner only. During the
   * call window it is a call hand, which is also private until the grant publishes the hands. Outside those
   * windows, and in ice breaker or challenge turns, the message is ignored.
   */
  private onChallenge(seat: number, message: Owned<'challenge'>): void {
    if (!this.table.config.challenges) {
      return;
    }
    const run = this.turn;
    if (run !== null && run.kind === 'discussion' && this.inputOpen(run)) {
      const memberId = this.handMember(run.seat, seat, message.raised);
      if (memberId === null) {
        return;
      }
      const hands = withHand(this.table.earlyChallengeHands, seat, message.raised);
      if (hands === null) {
        return;
      }
      this.table.earlyChallengeHands = hands;
      this.pushStateTo(memberId);
      return;
    }
    const challenge = this.table.challenge;
    if (challenge !== null && challenge.stage === 'call' && this.inTime(challenge.endsAt)) {
      const memberId = this.handMember(challenge.holderSeat, seat, message.raised);
      if (memberId !== null && this.setCallHand(seat, message.raised)) {
        this.pushStateTo(memberId);
      }
    }
  }

  /**
   * `grant { seat }` (ENG-CHAL-05, ENG-CHAL-06). The holder of an open grant chooses a raised living hand, or
   * `null` to keep the floor. The last valid choice counts. An invalid seat is ignored and changes nothing.
   * The choice is stored in the snapshot and pushed to the holder only, so no one else sees it.
   */
  private onGrant(seat: number, message: Owned<'grant'>): void {
    const challenge = this.table.challenge;
    if (
      !this.table.config.challenges ||
      challenge === null ||
      challenge.stage !== 'grant' ||
      challenge.holderSeat !== seat ||
      !this.inTime(challenge.endsAt)
    ) {
      return;
    }
    let choice: number | 'keep';
    if (message.seat === null) {
      choice = 'keep';
    } else if (challenge.raisedSeats.includes(message.seat) && this.table.seats[message.seat]?.alive === true) {
      choice = message.seat;
    } else {
      return;
    }
    challenge.holderChoice = choice;
    const memberId = this.humanOf(seat);
    if (memberId !== null) {
      this.pushStateTo(memberId);
    }
  }

  /**
   * True when at least one room member, seated or not, is connected (ENG-LIFE-07). The members come
   * from `GameHost`, so the Audience is the room's, not the Game's.
   */
  private hasAudience(): boolean {
    return this.host.members().some((memberId) => this.host.isConnected(memberId));
  }

  /**
   * The guard that a Brain call or a screening start must pass (ENG-AI-06, ENG-LIFE-07). It is false
   * after abort or game over and when no Audience exists. Clocks keep running either way, and the
   * seats are kept. Later call sites use it before they start work.
   */
  private canStartCall(): boolean {
    return !this.bookkeeping.finished && this.hasAudience();
  }

  /**
   * Stops the game (ENG-LIFE-04). Before `game_over`, the first call sets `finished` and `aborted`,
   * aborts the game, phase, window, segment, and pending-call controllers, cancels every timer,
   * rejects the open waits with `GameAborted`, and resolves the internal outcome as
   * `{ kind: 'aborted' }`. Later calls do nothing. After `game_over` the call does nothing too, so
   * the final disclosure and the closing order stay as they were (ENG-LIFE-05).
   */
  abort(): void {
    const bk = this.bookkeeping;
    if (bk.finished) {
      return;
    }
    bk.finished = true;
    bk.aborted = true;
    this.closeMachinery();
    bk.outcome.resolve({ kind: 'aborted' });
  }

  /**
   * Runs the game to its outcome (ENG-SVC-06). The first call starts setup and the intro, and returns the
   * outcome promise. Later calls return that same promise and start nothing. The promise resolves
   * `{ kind: 'aborted' }` on `abort()`. It resolves `{ kind: 'game_over', winner }` only from `over()`,
   * which a later task fills in. After an abort that came before the first call, the promise is already
   * resolved and no setup runs. Errors other than `GameAborted` are bugs and reject the promise.
   */
  run(): Promise<GameOutcome> {
    if (this.runPromise === null) {
      this.runPromise = this.bookkeeping.outcome.promise;
      if (!this.bookkeeping.finished) {
        void this.start();
      }
    }
    return this.runPromise;
  }

  /**
   * The body of `run()`. It never rejects: `GameAborted` ends it quietly, because `abort()` has already
   * resolved the outcome, and any other error fails the Game through `fail()`.
   */
  private async start(): Promise<void> {
    try {
      this.startedAt = this.services.clock.now();
      this.setup();
      await this.intro();
      await this.loop();
    } catch (error) {
      if (!(error instanceof GameAborted)) {
        this.fail(error);
      }
    }
  }

  /** Stops the Game after an unexpected error: no further send or timer, and `run()` rejects with `error`. */
  private fail(error: unknown): void {
    const bk = this.bookkeeping;
    if (bk.finished) {
      return;
    }
    bk.finished = true;
    bk.aborted = true;
    this.closeMachinery();
    bk.outcome.reject(error);
  }

  // -------------------------------------------------------------------------------------------
  // Setup and intro (ENG-SET, ENG-INTRO, ENG-MOCK-06)
  // -------------------------------------------------------------------------------------------

  /** The Narrator's log. It exists only after setup, so reading it earlier is a bug. */
  private get log(): Transcript {
    if (this.transcript === null) {
      throw new Error('the transcript exists only after setup');
    }
    return this.transcript;
  }

  /** The fixed pause multiplier (ENG-SVC-03). */
  private pauseScale(): number {
    return this.services.pauseScale ?? 1;
  }

  /**
   * Builds what the game needs before the intro: the models, the personas, one Brain per AI seat, and the
   * Transcript. The order of the rng draws is fixed (see the header). Nothing is sent here.
   */
  private setup(): void {
    const { config, seats } = this.table;
    const rng = this.services.rng;
    const aiSeats = seats
      .filter((seat) => seat.isAI)
      .sort((a, b) => a.seat - b.seat);

    const models = assignModels(aiSeats.length, config.aiModels, rng);
    const personas = this.services.personas.create(aiSeats.length, rng);
    const table: TableInfo = {
      playerCount: seats.length,
      aiCount: config.aiCount,
      humanCount: config.humanCount,
      infiltratorSide: config.infiltratorSide,
      hasGuardian: seats.some((seat) => seat.role === 'guardian'),
      hasExaminer: seats.some((seat) => seat.role === 'examiner'),
    };
    aiSeats.forEach((seat, index) => {
      const identity: BrainIdentity = {
        seat: seat.seat,
        codename: seat.codename,
        role: seat.role,
        persona: personas[index] as BrainIdentity['persona'],
      };
      const brain = this.services.brainFactory(
        identity,
        structuredClone(config),
        { ...table },
        models[index] ?? null,
      );
      this.brains.set(seat.seat, brain);
    });

    this.transcript = new Transcript(
      seats.map((seat) => ({ seat: seat.seat, codename: seat.codename, role: seat.role })),
    );
  }

  /**
   * The intro (ENG-INTRO-01 to 04): phase `intro` for the scaled `INTRO_MS`. The Narrator's welcome goes
   * to everyone and into the log. Each human gets its own role notice, and AI seats get none. With the
   * ice breaker on, the deadline is set and the question prefetch starts (only with an Audience). The
   * state push comes after the phase and its end are set, and the wait holds the intro.
   */
  private async intro(): Promise<void> {
    this.enterPhase('intro');
    const { config, seats } = this.table;
    const scale = this.pauseScale();
    const endsAt = this.startedAt + pauseMs(INTRO_MS, scale);
    this.table.phaseEndsAt = endsAt;
    // State first, then the Narrator's welcome, then the role notices (G intro order). The client builds its HUD on
    // the first state, so a narration that came first would be dropped on the first game of a page session.
    this.push();

    const line = introText({
      side: config.infiltratorSide,
      playerCount: seats.length,
      infiltratorCount: seats.filter((seat) => seat.role === 'infiltrator').length,
      hasGuardian: seats.some((seat) => seat.role === 'guardian'),
      hasExaminer: seats.some((seat) => seat.role === 'examiner'),
    });
    this.announce(line);
    this.log.addIntro(line.text);

    for (const seat of seats) {
      if (seat.humanId !== null) {
        this.deliver(seat.humanId, { t: 'notice', ...this.introNoticeFor(seat) });
      }
    }

    if (config.icebreaker) {
      this.icebreakerDeadlineAt = this.startedAt + pauseMs(ICEBREAKER_WAIT_MS, scale);
      if (this.canStartCall()) {
        this.services.questions?.prefetch?.(config.infiltratorSide);
      }
    }

    await this.waitUntil(endsAt);
  }

  /**
   * The private intro notice of one human seat (ENG-INTRO-02, ENG-INTRO-03). In mode 'humans' every
   * Infiltrator is human: it learns its partner count and whether it is the Mastermind, never who the
   * others are. In mode 'ai' a human holds a Hunter-side role and learns the AI count.
   */
  private introNoticeFor(seat: SnapshotSeat): NoticeText {
    const { config, seats } = this.table;
    if (config.infiltratorSide === 'humans') {
      const partnerCount = seats.filter(
        (other) => other.role === 'infiltrator' && other.seat !== seat.seat,
      ).length;
      return roleNotice({
        side: 'humans',
        codename: seat.codename,
        partnerCount,
        isMastermind: this.table.mastermindSeat === seat.seat,
      });
    }
    if (seat.role === 'infiltrator') {
      throw new Error(`seat ${seat.seat} is an Infiltrator in mode 'ai', which has no human Infiltrators`);
    }
    return roleNotice({
      side: 'ai',
      codename: seat.codename,
      role: seat.role,
      infiltratorCount: config.aiCount,
    });
  }

  /**
   * The one function that announces a narration (ENG-NARR-03). It sends `{ t: 'narration', text, kind }`
   * to every host member, seated or not, and adds `Narrator: {text}` to the log only when the template is
   * logged. It takes no model slot and starts no timer.
   */
  private announce(line: Narration): void {
    for (const memberId of this.host.members()) {
      this.deliver(memberId, { t: 'narration', text: line.text, kind: line.kind });
    }
    if (line.logged) {
      this.log.addNarration(line.text);
    }
  }

  // -------------------------------------------------------------------------------------------
  // Run loop (ENG-LIFE-01, ENG-LIFE-02). Phase slots 7.2 onwards replace the placeholder bodies.
  // -------------------------------------------------------------------------------------------

  /**
   * The run loop after the intro. A day-first game repeats: day number up, status vote (only when the host
   * turned `statusReports` on, from Day 2, and while a report remains), discussion, accusations, then the result (no trial,
   * or trial and final vote), then blackout and lights on. A blackout-first game starts with blackout and
   * lights on. A decided game ends in `over()`. Each slot takes its own phase, and the loop keeps no other state.
   */
  private async loop(): Promise<void> {
    if (!this.table.config.startWithDay) {
      await this.blackout();
      await this.lightsOn();
      if (await this.endIfDecided()) {
        return;
      }
    }
    for (;;) {
      this.table.dayNumber += 1;
      this.table.discussionRound = 0;
      this.log.addPhase('day', this.table.dayNumber);
      // Status reports are a host setting and are off by default (build/03 section 5). With the setting off the
      // table never enters `day_status_vote`, so no hand, no AI ask and no report is ever spent. With it on, the
      // first vote is the Day 2 morning: on Day 1 nobody has been voted out, so a report would only repeat the
      // dealt counts (or, after a first blackout, the Hunter everyone saw erased).
      if (this.table.config.statusReports && this.table.dayNumber >= 2 && this.table.statusReportsRemaining > 0) {
        await this.statusVote();
      }
      await this.discussion();
      await this.accusations();
      if (this.table.suspects.length === 0) {
        await this.dayResultNoTrial();
      } else {
        await this.trial();
        await this.finalVote();
      }
      if (await this.endIfDecided()) {
        return;
      }
      await this.blackout();
      await this.lightsOn();
      if (await this.endIfDecided()) {
        return;
      }
    }
  }

  /** True and `over()` run when the table has a winner. The check is made after a vote or an erase only. */
  private async endIfDecided(): Promise<boolean> {
    if (this.table.winner === null) {
      return false;
    }
    await this.over();
    return true;
  }

  /**
   * The number of the blackout that leads into the current day (ENG-LIFE-02): `dayNumber + 1`. Day 0 is
   * before Day 1, so a blackout-first game is Blackout 1, and a day-first game is Blackout 2 before its
   * first blackout. The blackout slot will announce this number (task 8.x).
   */
  private blackoutNumber(): number {
    return this.table.dayNumber + 1;
  }

  /**
   * Enters `phase` for a slot that has no deadline yet: clears `phaseEndsAt`, then pushes the public change.
   * Later tasks set their own end before they push.
   */
  private beginPhase(phase: Phase): void {
    this.enterPhase(phase);
    this.table.phaseEndsAt = null;
    this.push();
  }

  /**
   * Parks the Game until `abort()`. It sets no timer and no deadline, so nothing spins. It rejects with `GameAborted`,
   * which `start()` takes as the end. A Game that already finished rejects at once. The engine no longer parks a
   * phase itself; tests hold a phase with it.
   */
  private parkUntilEnd(): Promise<never> {
    const bk = this.bookkeeping;
    if (bk.finished) {
      return Promise.reject(new GameAborted());
    }
    return new Promise<never>((_, reject) => {
      bk.waits.add(reject);
    });
  }

  /**
   * Phase slot: the morning status vote (ENG-STAT-01 to 07, ENG-AI-04). It opens the window for the
   * unscaled `statusVoteMs(voteSeconds)`, asks each living AI once, waits for the window to end, counts
   * the living raised hands, and holds the result for the scaled `RESULT_MS`.
   */
  private async statusVote(): Promise<void> {
    this.enterPhase('day_status_vote');
    const windowMs = statusVoteMs(this.table.config.voteSeconds);
    const endsAt = this.services.clock.now() + windowMs;
    const eligible = this.livingSeats().length;
    const required = statusRequired(eligible);

    this.statusVoteEndsAt = endsAt;
    this.table.statusVote = { raisedSeats: [], eligible, required, open: true, resolved: false, approved: null };
    this.table.phaseEndsAt = endsAt;
    this.announce(statusVoteStart({ required, reportsRemaining: this.table.statusReportsRemaining }));
    this.push();

    this.askStatusAIs(endsAt, Math.min(STATUS_MARGIN_MAX_MS, Math.round(windowMs / 10)), required);
    await this.waitUntil(endsAt);

    const holdEndsAt = this.closeStatusVote();
    await this.waitUntil(holdEndsAt);
    this.table.statusVote = null;
  }

  /**
   * Starts one window-scoped `statusVote` call for each living AI seat (ENG-STAT-04, ENG-AI-06). Nothing
   * starts without an Audience. A seat whose Brain has no `statusVote` abstains without a call. The call's
   * deadline is `endsAt - marginMs`. Its budget is the time left until that deadline. A `true` answer
   * raises the seat's hand, and only while the window is still open. Every other result changes nothing.
   */
  private askStatusAIs(endsAt: number, marginMs: number, required: number): void {
    if (!this.canStartCall()) {
      return;
    }
    const callDeadlineAt = endsAt - marginMs;
    for (const seat of this.livingSeats()) {
      const brain = this.brains.get(seat.seat);
      if (!seat.isAI || brain === undefined || brain.statusVote === undefined) {
        continue;
      }
      const ask = brain.statusVote;
      const seatNumber = seat.seat;
      void this.work<boolean>(
        this.windowScope(),
        callDeadlineAt,
        BRAIN_FALLBACKS.statusVote,
        (signal) => {
          const ctx: StatusVoteContext = {
            ...this.baseContext(seatNumber, signal),
            reportsRemaining: this.table.statusReportsRemaining,
            required,
          };
          const budgetMs = Math.max(0, callDeadlineAt - this.services.clock.now());
          return ask.call(brain, ctx, budgetMs);
        },
        acceptBoolean,
        seatNumber,
      ).then((answer) => {
        if (answer === true && this.statusWindowOpen() && this.setHand(seatNumber, true)) {
          this.push();
        }
      });
    }
  }

  /**
   * Closes the status window (ENG-STAT-05). It counts the raised hands of living players, sets
   * `approved = hands ≥ required`, and publishes the close. An approved vote spends one report and
   * publishes the exact living counts. Both outcomes are announced and written to the Transcript. The
   * result hold is `RESULT_MS` scaled by `pauseScale`, measured from the close. Returns the hold's end.
   */
  private closeStatusVote(): number {
    const vote = this.table.statusVote;
    if (vote === null) {
      throw new Error('closeStatusVote: no status vote is open');
    }
    // A new window token expires the AI asks that are still in flight (ENG-AI-05).
    this.openWindow();
    this.statusVoteEndsAt = null;

    const raisedSeats = vote.raisedSeats.filter((seat) => this.table.seats[seat]?.alive === true);
    const hands = raisedSeats.length;
    const approved = hands >= vote.required;
    vote.raisedSeats = raisedSeats;
    vote.open = false;
    vote.resolved = true;
    vote.approved = approved;

    const living = this.livingSeats();
    const hunters = living.filter((seat) => seat.role !== 'infiltrator').length;
    const infiltrators = living.length - hunters;
    const day = this.table.dayNumber;
    if (approved) {
      this.table.statusReportsRemaining -= 1;
      this.table.latestStatusReport = { day, hunters, infiltrators };
    }
    const reportsRemaining = this.table.statusReportsRemaining;

    const holdEndsAt = this.services.clock.now() + pauseMs(RESULT_MS, this.pauseScale());
    this.table.phaseEndsAt = holdEndsAt;
    this.push();

    this.log.addStatusVote({
      day,
      raisedSeats,
      eligible: vote.eligible,
      required: vote.required,
      approved,
      reportsRemaining,
    });
    if (approved) {
      this.announce(statusReport({ hunters, infiltrators, reportsRemaining }));
      this.log.addStatusReport({ day, hunters, infiltrators });
    } else {
      this.announce(statusVoteRejected({ hands, required: vote.required, reportsRemaining }));
    }
    return holdEndsAt;
  }

  /**
   * True while a status vote accepts hands: the phase is `day_status_vote`, the window is open and
   * `now() < endsAt` (ENG-STAT-03), and a report remains (ENG-STAT-09).
   */
  private statusWindowOpen(): boolean {
    const vote = this.table.statusVote;
    return (
      this.table.phase === 'day_status_vote' &&
      vote !== null &&
      vote.open &&
      this.table.statusReportsRemaining > 0 &&
      this.statusVoteEndsAt !== null &&
      this.inTime(this.statusVoteEndsAt)
    );
  }

  /**
   * Sets or clears one seat's raised hand, keeping the hands in ascending seat order. Returns true when
   * the set changed, so the caller pushes only a real change. Repeating a hand is a no-op (ENG-STAT-03).
   */
  private setHand(seat: number, raised: boolean): boolean {
    const vote = this.table.statusVote;
    if (vote === null || vote.raisedSeats.includes(seat) === raised) {
      return false;
    }
    vote.raisedSeats = raised
      ? [...vote.raisedSeats, seat].sort((a, b) => a - b)
      : vote.raisedSeats.filter((other) => other !== seat);
    return true;
  }

  /** The living seats in ascending seat order. */
  private livingSeats(): SnapshotSeat[] {
    return this.table.seats.filter((seat) => seat.alive).sort((a, b) => a.seat - b.seat);
  }

  /**
   * The fields every Brain context carries (ENG-AI-01): the seat's rendered transcript, the living codenames,
   * its allies, the day, and the call's signal. The Transcript is the only source of `allies`. Its
   * `alliesFor` lists fellow Infiltrators only from the first blackout header on (ENG-TRANS-04), so no
   * Game field is needed for that rule. Later decision tasks reuse this helper. Transcript objects are never
   * passed.
   */
  private baseContext(seat: number, signal: AbortSignal): BaseContext {
    return {
      transcript: this.log.renderFor(seat),
      living: this.livingSeats().map((living) => living.codename),
      allies: this.log.alliesFor(seat),
      day: this.table.dayNumber,
      signal,
    };
  }

  /**
   * Phase slot: discussion (ENG-TURN-01, ENG-RULE-01, ENG-ICE-01, ENG-ICE-07). One schedule covers the whole
   * slot. On Day 1 with `icebreaker` on, the ice breaker runs first as round 0. Otherwise `dayDiscussion` is
   * announced. Then the discussion rounds 1 to `discussionRounds` run over `speakingOrder`, and a seat that is no
   * longer alive when its turn comes is skipped. After each discussion reveal, `afterDiscussionTurn` runs the
   * challenge (ENG-CHAL-01). After the last turn's reveal the slot
   * lingers on the latest visible reveal (ENG-LING-01), and only then does the loop go on to the accusations slot.
   */
  private async discussion(): Promise<void> {
    this.enterPhase('day_discussion');
    this.table.phaseEndsAt = null;
    const day = this.table.dayNumber;
    const totalRounds = this.table.config.discussionRounds;
    const schedule: Schedule = {
      day,
      totalRounds,
      scheduled: new Set(this.livingNumbers()),
      round: 0,
      order: [],
      index: -1,
    };
    this.schedule = schedule;
    this.table.discussionRound = 0;
    this.table.challengesUsed = [];
    if (this.table.config.icebreaker && day === 1) {
      await this.icebreaker(schedule);
    } else {
      this.announce(dayDiscussion(day, this.services.rng));
    }
    for (let round = 1; round <= totalRounds; round += 1) {
      schedule.round = round;
      schedule.order = this.dayOrder(day);
      this.table.discussionRound = round;
      for (const [index, seat] of schedule.order.entries()) {
        if (this.table.seats[seat]?.alive !== true) {
          continue;
        }
        schedule.index = index;
        const reveal = await this.runTurn(seat, 'discussion', this.turnMs(), {});
        await this.afterDiscussionTurn(seat, reveal);
      }
    }
    this.schedule = null;
    this.table.upcomingSpeakers = [];
    await this.linger(this.table.lastReveal);
  }

  /**
   * The Day 1 ice breaker, discussion round 0 (ENG-ICE-01, 05, 06). It takes the question (see
   * `icebreakerQuestion`), records it once in the history, and publishes it with `icebreaker = { question }`. It
   * then announces `icebreakerStart`, which carries the question into the Transcript. One turn runs for each living
   * seat in `speakingOrder`, with kind `icebreaker` and the same question on every `speak` and screening input. The
   * snapshot's `icebreaker` ends with the ice breaker, and `icebreakerDone` closes it. Challenges do not open here.
   */
  private async icebreaker(schedule: Schedule): Promise<void> {
    const side = this.table.config.infiltratorSide;
    const question = await this.icebreakerQuestion(side);
    this.services.history.record(side, question);
    this.table.icebreaker = { question };
    this.push();
    this.announce(icebreakerStart({ day: schedule.day, question }, this.services.rng));

    schedule.round = 0;
    schedule.order = this.dayOrder(schedule.day);
    for (const [index, seat] of schedule.order.entries()) {
      if (this.table.seats[seat]?.alive !== true) {
        continue;
      }
      schedule.index = index;
      await this.runTurn(seat, 'icebreaker', this.turnMs(), { icebreaker: question });
    }
    this.table.icebreaker = null;
    this.push();
    this.announce(icebreakerDone(this.services.rng));
  }

  /**
   * The ice breaker question of `side` (ENG-ICE-02, ENG-ICE-08). With a QuestionProvider, an Audience, and a deadline
   * still ahead, the Game publishes `icebreaker: { question: null }` and asks the provider through the `game` scope.
   * That call waits at most until `icebreakerDeadlineAt`. A string that arrives before the deadline is used. A
   * result at or after the deadline, or a rejection, a wrong shape, or a blank string, gives the fallback. Without a
   * provider, an Audience, or time left, the fallback is used at once and no call starts. If the Game finished
   * while waiting, the question is discarded and `GameAborted` ends the Game without an announcement.
   */
  private async icebreakerQuestion(side: InfiltratorSide): Promise<string> {
    const deadlineAt = this.icebreakerDeadlineAt;
    if (deadlineAt === null) {
      throw new Error('the ice breaker deadline is set in the intro');
    }
    const provider = this.services.questions;
    if (provider !== undefined && this.canStartCall() && this.inTime(deadlineAt)) {
      this.table.icebreaker = { question: null };
      this.push();
      const generated = await this.work<string | null>(
        this.gameScope(),
        deadlineAt,
        null,
        (signal) => provider.request(side, { signal, deadlineAt }),
        acceptQuestion,
      );
      if (generated === undefined) {
        throw new GameAborted();
      }
      if (generated !== null) {
        return generated;
      }
    }
    return fallbackQuestion(side, this.services.rng, this.services.history.recent(side));
  }


  // -------------------------------------------------------------------------------------------
  // Challenges (ENG-CHAL-01 to 12, ENG-RULE-07, ENG-AI-04)
  // -------------------------------------------------------------------------------------------

  /** The seat that speaks after the current turn, or null when nobody does (ENG-CHAL-02). */
  private nextSpeakerSeat(): number | null {
    return this.remainingSpeakers()[0] ?? null;
  }

  /**
   * The living seats that may raise a hand against `holder`, ascending (ENG-CHAL-02). A seat is excluded when it
   * is the holder, when it speaks next, or when it was already given the floor today.
   */
  private challengeEligible(holder: number): number[] {
    const next = this.nextSpeakerSeat();
    return this.livingNumbers().filter(
      (seat) => seat !== holder && seat !== next && !this.table.challengesUsed.includes(seat),
    );
  }

  /** The codename of a seat, or '' for an unknown seat. Used only for wording of an existing seat. */
  private codenameOf(seat: number): string {
    return this.table.seats[seat]?.codename ?? '';
  }

  /** The open challenge record. Throws when no challenge is open, which is a bug in the caller. */
  private activeChallenge(): ChallengeRecord {
    const challenge = this.table.challenge;
    if (challenge === null) {
      throw new Error('no challenge is open');
    }
    return challenge;
  }

  /**
   * Runs the challenge that follows a discussion reveal (ENG-CHAL-01, ENG-CHAL-02, ENG-CHAL-03). The early hands are
   * taken first and cleared, as the call is about to open. Nothing runs when `challenges` is off, when the message
   * was struck, passed, or silent, or when no player is eligible. Otherwise the call and, when a hand is up, the grant
   * run before the next turn opens.
   */
  private async afterDiscussionTurn(holder: number, reveal: Reveal): Promise<void> {
    const early = this.table.earlyChallengeHands;
    this.table.earlyChallengeHands = [];
    const message = reveal.text;
    if (!this.table.config.challenges || message === null) {
      return;
    }
    const eligible = this.challengeEligible(holder);
    if (eligible.length === 0) {
      return;
    }
    await this.runChallenge(holder, message, early.filter((seat) => eligible.includes(seat)));
  }

  /**
   * The call (ENG-CHAL-04, ENG-CHAL-12). It opens for `CHALLENGE_CALL_SECONDS` in its own window and Segment, with
   * the early hands as its first raised hands. Each eligible AI whose message names it may raise a hand, within the
   * window minus `min(300 ms, 10 %)`. The call ends at its absolute end. With no hand up, the challenge ends silently.
   */
  private async runChallenge(holder: number, message: string, carried: readonly number[]): Promise<void> {
    const callMs = CHALLENGE_CALL_SECONDS * 1000;
    const callEnd = this.services.clock.now() + callMs;
    this.openWindow();
    this.table.upcomingSpeakers = this.remainingSpeakers();
    this.table.challenge = {
      stage: 'call',
      holderSeat: holder,
      raisedSeats: [...carried].sort((a, b) => a - b),
      challengerSeat: null,
      endsAt: callEnd,
      holderChoice: null,
    };
    this.table.phaseEndsAt = callEnd;
    this.openSegment(callEnd, false);
    this.push();

    this.askChallengeAIs(holder, message, callEnd - Math.min(CHALLENGE_MARGIN_MAX_MS, Math.round(callMs / 10)));
    await this.waitUntil(callEnd);

    if (this.activeChallenge().raisedSeats.length === 0) {
      this.endSegment();
      this.table.challenge = null;
      this.table.phaseEndsAt = null;
      this.push();
      return;
    }
    await this.runGrant(holder, message);
  }

  /**
   * Starts one window-scoped `challenge` call for each eligible AI seat whose message names it (ENG-RULE-07,
   * ENG-AI-04). Nothing starts without an Audience (ENG-AI-06). A seat with no `challenge` method abstains. A `true`
   * answer raises the seat's hand while the call is still open, and pushes the room.
   */
  private askChallengeAIs(holder: number, message: string, deadlineAt: number): void {
    if (!this.canStartCall()) {
      return;
    }
    const holderName = this.codenameOf(holder);
    for (const seat of this.challengeEligible(holder)) {
      const record = this.table.seats[seat];
      const brain = this.brains.get(seat);
      if (record === undefined || !record.isAI || brain === undefined || brain.challenge === undefined) {
        continue;
      }
      if (!mentions(message, record.codename)) {
        continue;
      }
      const ask = brain.challenge;
      void this.work<boolean>(
        this.windowScope(),
        deadlineAt,
        BRAIN_FALLBACKS.challenge,
        (signal) => {
          const ctx: ChallengeContext = {
            ...this.baseContext(seat, signal),
            speaker: holderName,
            message,
            seconds: CHALLENGE_CALL_SECONDS,
          };
          return ask.call(brain, ctx, Math.max(0, deadlineAt - this.services.clock.now()));
        },
        acceptBoolean,
        seat,
      ).then((raised) => {
        // An AI's hand is stored silently and stays hidden until the grant (G game.ts runChallenge). A broadcast here
        // would tell anyone watching the socket which named player is an AI.
        if (raised === true && this.table.challenge?.stage === 'call') {
          this.setCallHand(seat, true);
        }
      });
    }
  }

  /**
   * Changes one call hand of the open challenge (ENG-CHAL-04). Returns true when the set changed. The caller decides
   * who is pushed.
   */
  private setCallHand(seat: number, raised: boolean): boolean {
    const challenge = this.activeChallenge();
    const hands = withHand(challenge.raisedSeats, seat, raised);
    if (hands === null) {
      return false;
    }
    challenge.raisedSeats = hands;
    return true;
  }

  /**
   * The member id of a human who may change a hand against `holder` now, or null (ENG-CHAL-02, ENG-CHAL-11). A
   * player who was already given the floor today and raises a hand gets the warn notice and no hand. The holder and
   * the next speaker are refused silently. An AI seat has no member, so it returns null.
   */
  private handMember(holder: number, seat: number, raised: boolean): string | null {
    const sender = this.table.seats[seat];
    const memberId = this.humanOf(seat);
    if (sender === undefined || !sender.alive || memberId === null || seat === holder) {
      return null;
    }
    if (raised && this.table.challengesUsed.includes(seat)) {
      this.deliver(memberId, { t: 'notice', ...challengeUsedNotice() });
      return null;
    }
    if (seat === this.nextSpeakerSeat()) {
      return null;
    }
    return memberId;
  }

  /**
   * The grant (ENG-CHAL-05, ENG-CHAL-06, ENG-CHAL-12). It opens for `CHALLENGE_GRANT_SECONDS` in its own window and
   * Segment. All raised hands are published in ascending seat order when the window opens. A human holder chooses
   * through `grant`, and an AI holder through `brain.grant`. The choice stays private until the window closes, and
   * the window runs its full length whoever decides. Then the pick is resolved and applied.
   */
  private async runGrant(holder: number, message: string): Promise<void> {
    const grantMs = CHALLENGE_GRANT_SECONDS * 1000;
    const grantEnd = this.services.clock.now() + grantMs;
    this.openWindow();
    this.openSegment(grantEnd, false);
    const challenge = this.activeChallenge();
    challenge.stage = 'grant';
    challenge.endsAt = grantEnd;
    this.table.phaseEndsAt = grantEnd;
    this.push();

    this.askHolderGrant(holder, message, grantEnd - Math.min(CHALLENGE_MARGIN_MAX_MS, Math.round(grantMs / 10)));
    await this.waitUntil(grantEnd);
    this.endSegment();

    const hands = [...challenge.raisedSeats];
    const pick = this.grantPick(holder, message);
    const holderName = this.codenameOf(holder);
    this.table.phaseEndsAt = null;

    if (pick === null) {
      // Keeping the floor spends no allowance (ENG-CHAL-07).
      this.announce(
        challengeKept(
          { holder: holderName, challengers: hands.map((seat) => this.codenameOf(seat)) },
          this.services.rng,
        ),
      );
      this.log.addChallenge({ holderSeat: holder, handSeats: hands, grantedTo: null });
      this.table.challenge = null;
      this.push();
      return;
    }

    this.announce(
      challengeGranted(
        {
          holder: holderName,
          challenger: this.codenameOf(pick),
          seconds: this.table.config.challengeSeconds,
        },
        this.services.rng,
      ),
    );
    this.log.addChallenge({ holderSeat: holder, handSeats: hands, grantedTo: pick });
    this.table.challengesUsed = [...this.table.challengesUsed, pick].sort((a, b) => a - b);
    challenge.stage = 'speaking';
    challenge.challengerSeat = pick;
    challenge.holderChoice = null;
    await this.runTurn(pick, 'challenge', this.table.config.challengeSeconds * 1000, {
      challenge: { holderSeat: holder, to: holderName, message },
    });
    this.table.challenge = null;
    this.push();
  }

  /**
   * Starts the AI holder's one `grant` call (ENG-CHAL-05, ENG-AI-06). The call is window-scoped and bounded like the
   * call window. A usable answer is stored as the holder's choice. `{ to: null }` is an answer to keep the floor. An
   * unusable answer leaves the choice empty, so the resolution applies ENG-CHAL-06. A human holder has no call.
   */
  private askHolderGrant(holder: number, message: string, deadlineAt: number): void {
    const record = this.table.seats[holder];
    const brain = this.brains.get(holder);
    if (record === undefined || !record.isAI || brain === undefined || brain.grant === undefined) {
      return;
    }
    if (!this.canStartCall()) {
      return;
    }
    const challenge = this.activeChallenge();
    const hands = challenge.raisedSeats.map((seat) => ({ seat, codename: this.codenameOf(seat) }));
    const ask = brain.grant;
    void this.work<number | 'keep' | null>(
      this.windowScope(),
      deadlineAt,
      null,
      (signal) => {
        const ctx: GrantContext = {
          ...this.baseContext(holder, signal),
          message,
          hands: hands.map((hand) => hand.codename),
        };
        return ask.call(brain, ctx, Math.max(0, deadlineAt - this.services.clock.now()));
      },
      (value) => acceptGrant(value, hands),
      holder,
    ).then((answer) => {
      const current = this.table.challenge;
      if (answer === undefined || answer === null || current === null || current.stage !== 'grant') {
        return;
      }
      current.holderChoice = answer;
    });
  }

  /**
   * The raised hand the grant gives the floor to, or null to keep it (ENG-CHAL-06). Only a living raised hand can be
   * picked. A human holder with no valid choice keeps the floor. An AI holder with no usable answer (a `null`
   * choice) gives the floor to the first raised hand its own message named, and keeps it when none was named.
   */
  private grantPick(holder: number, message: string): number | null {
    const challenge = this.activeChallenge();
    const hands = challenge.raisedSeats.filter((seat) => this.table.seats[seat]?.alive === true);
    const choice = challenge.holderChoice;
    if (typeof choice === 'number') {
      return hands.includes(choice) ? choice : null;
    }
    if (choice === 'keep') {
      return null;
    }
    if (this.table.seats[holder]?.isAI !== true) {
      return null;
    }
    return hands.find((seat) => mentions(message, this.codenameOf(seat))) ?? null;
  }

  /** The length of a regular speaking turn in milliseconds (ENG-TURN-01). Not scaled by `pauseScale`. */
  private turnMs(): number {
    return this.table.config.turnSeconds * 1000;
  }

  /**
   * Day `day`'s speaking order over the living seats (ENG-RULE-01). The start moves forward to the next seat of the
   * Hunters' kind, so it opens the ice breaker and every discussion round: an AI when the humans are in disguise
   * (build/14 section 3), a human when the AI are (build/19 section 2). While a game runs the Hunters' kind always
   * has a living seat: the Infiltrators win the moment they equal the Hunters.
   */
  private dayOrder(day: number): number[] {
    const hunterIsAI = this.table.config.infiltratorSide === 'humans';
    const canOpen = (seat: number): boolean => (this.table.seats[seat]?.isAI === true) === hunterIsAI;
    return speakingOrder(this.livingNumbers(), day, canOpen);
  }

  /** The living seat numbers, ascending. */
  private livingNumbers(): number[] {
    return this.livingSeats().map((seat) => seat.seat);
  }

  /** The public player id of a human seat, or null for an AI seat (or an unknown seat). */
  private humanOf(seat: number): string | null {
    return this.table.seats[seat]?.humanId ?? null;
  }

  /**
   * Runs one speaking turn (ENG-TURN-01 to 10, ENG-TRANS-05, ENG-AI-01, ENG-AI-02, ENG-AI-06). In order:
   *
   * 1. Open: a decision window, a fresh turn record (no pending text, drafts, or early hands), the
   *    reaction Segment `[now, endsAt)`, and a public push. `endsAt` is `now + lengthMs`, fixed here.
   * 2. A living AI speaker with an Audience gets one `speak` call (`startSpeak`). Its answer is queued
   *    silently.
   * 3. Wait until the absolute `endsAt`. Nothing ends the turn early, and no message is revealed before it
   *    (ENG-TURN-02, latency masking).
   * 4. Close input: the buzzer rule for an unsettled draft, the Segment end, and a public push.
   * 5. Screening and reveal (`revealTurn`).
   *
   * `lengthMs` is the turn's full length (`turnSeconds`, or `challengeSeconds` for a challenge answer).
   * `runTurn` throws when a challenge answer has no challenge context. It returns the turn's reveal.
   */
  private async runTurn(seat: number, kind: TurnKind, lengthMs: number, context: TurnContext): Promise<Reveal> {
    const speaker = this.table.seats[seat];
    if (speaker === undefined) {
      throw new RangeError(`runTurn: the table has no seat ${seat}`);
    }
    const occasion = this.occasionFor(kind, context);
    const openedAt = this.services.clock.now();
    const endsAt = openedAt + lengthMs;

    this.openWindow();
    const run: TurnRun = {
      seat,
      kind,
      endsAt,
      openedAt,
      occasion,
      context,
      open: true,
      pending: null,
      draft: null,
      explicitSends: 0,
    };
    this.turn = run;
    this.table.turn = { speakerSeat: seat, endsAt, open: true, pendingText: null, sentText: null };
    this.table.reviewing = false;
    this.table.earlyChallengeHands = [];
    if (kind === 'challenge' && this.table.challenge !== null) {
      // The answer's window is its own turn window, so the public challenge state shows its end (ENG-CHAL-08).
      this.table.challenge.endsAt = endsAt;
    }
    this.table.upcomingSpeakers = this.remainingSpeakers();
    this.openSegment(endsAt);
    this.push();

    if (speaker.isAI) {
      this.startSpeak(run, openedAt, lengthMs);
    }
    await this.waitUntil(endsAt);
    this.closeInput(run);
    // Reviewing (ENG-SCR-03): if the final message has no verdict at the buzzer, the table sees the Narrator is
    // reading, and the reveal waits for that verdict or the message's original screening deadline. Input stays
    // closed, and the screening scope and its timeout are left as they were.
    const final = run.pending;
    if (final !== null && final.verdict === null && final.deadlineAt !== null) {
      this.table.reviewing = true;
      this.push();
      await this.awaitVerdict(final, final.deadlineAt);
    }
    return this.revealTurn(run);
  }

  /** The Transcript occasion of a turn kind. A challenge answer needs the challenge it answers. */
  private occasionFor(kind: TurnKind, context: TurnContext): SayOccasion {
    switch (kind) {
      case 'discussion':
        return { kind: 'discussion' };
      case 'icebreaker':
        return { kind: 'icebreaker' };
      case 'defence':
        return { kind: 'defence' };
      case 'challenge':
        if (context.challenge === undefined) {
          throw new Error('runTurn: a challenge answer needs the challenge it answers');
        }
        return { kind: 'challenge', holderSeat: context.challenge.holderSeat };
    }
  }

  /**
   * The speakers still to come after the current one (ENG-TURN-04). These are the
   * living seats left in this round, then one full `speakingOrder` for each later round. Empty outside a
   * schedule.
   */
  private remainingSpeakers(): number[] {
    const schedule = this.schedule;
    if (schedule === null) {
      return [];
    }
    const living = new Set(this.livingNumbers());
    const rest = schedule.order.slice(schedule.index + 1).filter((seat) => living.has(seat));
    for (let round = schedule.round + 1; round <= schedule.totalRounds; round += 1) {
      rest.push(...this.dayOrder(schedule.day));
    }
    return rest;
  }

  /** True while the turn accepts input: it is open and `now() < endsAt` (ENG-TURN-02, ENG-LIFE-11). */
  private inputOpen(run: TurnRun): boolean {
    return run.open && this.inTime(run.endsAt);
  }

  /**
   * Decides whether a `say` from `seat` may be accepted, and the notice when it may not (ENG-TURN-04).
   * The checks run in precedence order:
   *
   * 1. "You can only send during your speaking turn." when the phase is not a speaking phase, or the seat
   *    has no slot in the current schedule.
   * 2. "Too late: your turn is over." when the seat is the current speaker and input is closed (including
   *    reviewing), or when the seat is not the speaker and not in `upcomingSpeakers` (its slots are used).
   * 3. "Not your turn yet. Keep typing; send when the turn comes to you." when the seat is in
   *    `upcomingSpeakers`.
   */
  private sayAccess(seat: number): SayAccess {
    const schedule = this.schedule;
    const speaking = this.table.phase === 'day_discussion' || this.table.phase === 'day_trial';
    if (!speaking || schedule === null || !schedule.scheduled.has(seat)) {
      return { open: false, notice: speakingTurnOnlyNotice() };
    }
    const run = this.turn;
    if (run !== null && run.seat === seat) {
      return this.inputOpen(run) ? { open: true, run } : { open: false, notice: tooLateNotice() };
    }
    if (this.table.upcomingSpeakers.includes(seat)) {
      return { open: false, notice: notYourTurnNotice() };
    }
    return { open: false, notice: tooLateNotice() };
  }

  /**
   * An explicit send in an open turn (ENG-TURN-03, ENG-TURN-06). Text that cleans to nothing is ignored
   * without a notice and does not take back the pending message. Otherwise the send cancels and clears
   * any unsettled draft, replaces the pending message, and sends the first-send or later-send notice to
   * the speaker. A public push is not sent. The speaker alone gets a state push.
   */
  private onExplicit(run: TurnRun, rawText: string): void {
    const text = cleanMessage(rawText, this.table.config.maxMessageChars);
    if (text === '') {
      return;
    }
    this.cancelDraft(run);
    run.explicitSends += 1;
    this.queue(run, text, 'explicit');
    if (this.table.turn !== null) {
      // The speaker's own "Sent" state comes from explicit sends only (G sentText). Drafts and the AI never set it.
      this.table.turn.sentText = text;
    }
    const memberId = this.humanOf(run.seat);
    if (memberId === null) {
      return;
    }
    this.deliver(memberId, { t: 'notice', ...(run.explicitSends === 1 ? sentNotice() : updatedNotice()) });
    this.pushStateTo(memberId);
  }

  /**
   * An auto draft in an open turn (ENG-TURN-05). It produces no notice. Text that cleans to nothing is
   * ignored. A draft that was already waiting is replaced, and the settle timer restarts from now.
   */
  private onDraft(run: TurnRun, rawText: string): void {
    const text = cleanMessage(rawText, this.table.config.maxMessageChars);
    if (text === '') {
      return;
    }
    this.cancelDraft(run);
    const draft: Draft = { text, timer: null };
    draft.timer = this.armTimer(DRAFT_SETTLE_MS, () => this.settleDraft(run, draft));
    run.draft = draft;
  }

  /**
   * A draft that stayed unchanged for `DRAFT_SETTLE_MS` (ENG-TURN-05). It queues silently and sends nothing,
   * not even to the speaker: the speaker's `submitted` and `sentText` come from explicit sends only (G queueDraft).
   * A draft that settles after input closed stays unsettled, so the buzzer rule applies to it.
   */
  private settleDraft(run: TurnRun, draft: Draft): void {
    if (run.draft !== draft || !this.inputOpen(run)) {
      return;
    }
    run.draft = null;
    this.queue(run, draft.text, 'draft');
  }

  /** Cancels the run's unsettled draft and its settle timer. A no-op when no draft is waiting. */
  private cancelDraft(run: TurnRun): void {
    const draft = run.draft;
    if (draft === null) {
      return;
    }
    run.draft = null;
    if (draft.timer !== null) {
      this.cancelTimer(draft.timer);
      draft.timer = null;
    }
  }

  /**
   * Makes `text` the pending message of the turn (ENG-TURN-06, ENG-SCR-01, ENG-SCR-02). The older pending
   * message is replaced. `beginPending` expires its screening scope, which aborts its signal, so its verdict
   * can no longer be stored. Eligibility is decided here, when the candidate is queued (ENG-LIFE-07): with an
   * Audience the screening starts at once; with none the message is kept with `noAudience`, and no call is
   * made. Nothing here re-reads the Audience before the reveal. A push is the caller's job, so AI queueing
   * sends no state.
   */
  private queue(run: TurnRun, text: string, source: Pending['source']): void {
    const id = this.beginPending();
    const pending: Pending = { id, text, source, verdict: null, deadlineAt: null, verdictWaiters: new Set() };
    run.pending = pending;
    if (this.table.turn !== null) {
      this.table.turn.pendingText = text;
    }
    if (!this.canStartCall()) {
      pending.verdict = { allowed: false, reason: SCREENING_REASONS.noAudience };
      return;
    }
    this.startScreening(run, pending);
  }

  /**
   * The screening adapter (ENG-SCR-01, ENG-SCR-05, ENG-SCR-06, ENG-SVC-09). It calls `moderator.screen` once for
   * the pending message, through `work` under the `screening` scope. The absolute deadline is
   * `screeningStartedAt + screeningTimeoutMs`. It is fixed here and never moved by input close or reviewing. The
   * input is the cleaned message, the speaker's codename, the living codenames, and the ice breaker question when
   * the turn carries one. The budget is the time left at call start. `work` maps a throw, a rejection, a wrong
   * shape, and a call still running at the deadline to `unverified`, and it aborts the call's signal on every
   * path. `storeVerdict` keeps the result.
   */
  private startScreening(run: TurnRun, pending: Pending): void {
    const speaker = this.table.seats[run.seat];
    if (speaker === undefined) {
      throw new RangeError(`startScreening: the table has no seat ${run.seat}`);
    }
    const deadlineAt = this.screeningDeadlineAt(this.services.clock.now());
    pending.deadlineAt = deadlineAt;
    const moderator = this.services.moderator;
    const icebreaker = run.context.icebreaker;
    void this.work<ScreenVerdict>(
      this.screeningScope(),
      deadlineAt,
      unverifiedVerdict(),
      (signal) => {
        const input: ScreenInput = {
          message: pending.text,
          speaker: speaker.codename,
          living: this.livingSeats().map((seat) => seat.codename),
          ...(icebreaker === undefined ? {} : { icebreaker }),
          signal,
        };
        return moderator.screen(input, Math.max(0, deadlineAt - this.services.clock.now()));
      },
      acceptVerdict,
    ).then((verdict) => this.storeVerdict(run, pending, verdict));
  }

  /** The absolute screening deadline of a screening that starts at `startedAt` (ENG-SCR-01, ENG-SVC-02). */
  private screeningDeadlineAt(startedAt: number): number {
    return startedAt + (this.services.screeningTimeoutMs ?? MODERATOR_TIMEOUT_MS);
  }

  /**
   * Keeps the screening result of `pending` (ENG-SCR-02, ENG-SCR-08). A result counts only while its message is
   * still the turn's pending message and has no verdict yet. A replaced, revealed, aborted, or expired screening
   * passes `undefined` here, and nothing changes. A stored verdict wakes a reviewing wait.
   */
  private storeVerdict(run: TurnRun, pending: Pending, verdict: ScreenVerdict | undefined): void {
    if (verdict === undefined || pending.verdict !== null || this.turn !== run || run.pending !== pending) {
      return;
    }
    pending.verdict = verdict;
    for (const wake of [...pending.verdictWaiters]) {
      wake();
    }
  }

  /**
   * The reviewing wait (ENG-SCR-03, ENG-SCR-08). It resolves when the pending message's verdict is stored, or at
   * its original screening deadline, whichever comes first. The deadline is `pending.deadlineAt`, which
   * `startScreening` set and nothing extends. `work` stores `unverified` at that same moment, so the wait never
   * restarts the timeout. Abort rejects the wait. Every path removes the waiter and cancels the timer.
   */
  private awaitVerdict(pending: Pending, deadlineAt: number): Promise<void> {
    const bk = this.bookkeeping;
    if (bk.finished) {
      return Promise.reject(new GameAborted());
    }
    if (pending.verdict !== null) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      let timer: Timer | undefined;
      const finish = (): void => {
        pending.verdictWaiters.delete(onVerdict);
        bk.waits.delete(onAbort);
        if (timer !== undefined) {
          this.cancelTimer(timer);
          timer = undefined;
        }
      };
      const onVerdict = (): void => {
        finish();
        resolve();
      };
      const onAbort = (error: GameAborted): void => {
        finish();
        reject(error);
      };
      pending.verdictWaiters.add(onVerdict);
      bk.waits.add(onAbort);
      timer = this.armTimer(Math.max(0, deadlineAt - this.services.clock.now()), () => {
        timer = undefined;
        finish();
        resolve();
      });
    });
  }


  /**
   * Closes the turn's input at its buzzer (ENG-TURN-08). An unsettled, non-empty draft replaces the
   * queued message silently. The Segment ends, which expires its calls, and the closed turn is pushed
   * to everyone. Nothing here reveals text.
   */
  private closeInput(run: TurnRun): void {
    run.open = false;
    const draft = run.draft;
    if (draft !== null) {
      this.cancelDraft(run);
      this.queue(run, draft.text, 'draft');
    }
    if (this.table.turn !== null) {
      this.table.turn.open = false;
    }
    this.endSegment();
    this.push();
  }

  /**
   * Reveals the turn's final message (ENG-TURN-10, ENG-SCR-04, ENG-SCR-07). A turn with no pending message
   * is `passed`. A message whose verdict is allowed is shown. Any other verdict is `blocked` with text
   * `null`, and the speaker gets the strike notice here and nowhere else. The reveal goes to everyone, is
   * logged, sets `lastReveal`, and is followed by a public push. The turn record is cleared.
   *
   * A pending message still without a verdict fails closed to `unverified`. `runTurn` waits for the verdict
   * before it calls this, so the fallback is reached only when the deadline has passed.
   */
  private revealTurn(run: TurnRun): Reveal {
    // Message_Reveal first flushes and closes the turn's reaction window (ENG-SCR-07). `endSegment` publishes the
    // partial bucket before anything below is sent. `closeInput` has already ended the Segment, so this call is
    // a no-op. It stays here so that a reveal can never be sent with a Segment still open.
    this.endSegment();
    const pending = run.pending;
    const passed = pending === null;
    let text: string | null = null;
    let reason: string | null = null;
    if (pending !== null) {
      const verdict: ScreenVerdict = pending.verdict ?? unverifiedVerdict();
      if (verdict.allowed) {
        text = pending.text;
      } else {
        reason = verdict.reason;
      }
    }
    const blocked = reason !== null;

    this.retirePending();
    run.pending = null;
    this.advanceReveal();
    const challengeTo = run.kind === 'challenge' ? run.context.challenge?.holderSeat : undefined;
    const reveal: Reveal = {
      seat: run.seat,
      text,
      blocked,
      passed,
      pointAt: null,
      at: this.services.clock.now(),
      ...(challengeTo === undefined ? {} : { challengeTo }),
    };

    this.table.lastReveal = reveal;
    this.table.reviewing = false;
    this.table.turn = null;
    this.turn = null;
    for (const memberId of this.host.members()) {
      this.deliver(memberId, { t: 'reveal', reveal });
    }
    if (text !== null) {
      this.shownLines.push({ seat: run.seat, text });
      if (this.shownLines.length > SHOWN_LINES_KEPT) {
        this.shownLines.splice(0, this.shownLines.length - SHOWN_LINES_KEPT);
      }
      this.log.addSay({ seat: run.seat, occasion: run.occasion, outcome: 'said', text });
    } else if (blocked) {
      this.log.addSay({ seat: run.seat, occasion: run.occasion, outcome: 'struck' });
    } else {
      this.log.addSay({ seat: run.seat, occasion: run.occasion, outcome: 'silent' });
    }
    const memberId = this.humanOf(run.seat);
    if (reason !== null && memberId !== null) {
      this.deliver(memberId, { t: 'notice', ...struckNotice(stripPunctuation(reason)) });
    }
    this.push();
    return reveal;
  }

  /**
   * Starts the AI speaker's one `speak` call for this turn (ENG-TURN-07, ENG-AI-02, ENG-AI-06). The call is
   * guarded by `canStartCall()`, so no call starts without an Audience. Its budget is the turn length minus
   * `min(2000 ms, 10 % of the turn)`, and its absolute deadline is `openedAt + budget`. The call is scoped
   * to the turn's window and to the speaker's seat, so a late result or an eliminated speaker has no
   * effect. Its answer goes through `onAiSpeech`.
   */
  private startSpeak(run: TurnRun, openedAt: number, lengthMs: number): void {
    const brain = this.brains.get(run.seat);
    if (brain === undefined || !this.canStartCall()) {
      return;
    }
    const budgetMs = lengthMs - Math.min(SPEAK_MARGIN_MAX_MS, Math.round(lengthMs / 10));
    void this.work<{ text: string | null }>(
      this.windowScope(),
      openedAt + budgetMs,
      BRAIN_FALLBACKS.speak,
      (signal) => brain.speak(this.speakContext(run, signal), budgetMs),
      acceptSpeak,
      run.seat,
    ).then((answer) => this.onAiSpeech(run, answer));
  }

  /**
   * Queues an AI speaker's answer (ENG-TURN-07). It is cleaned and queued exactly like a human's message.
   * An expired, wrong-shaped, or failed answer, a `null` or empty text, and an answer that arrives after
   * input closed are all silence. Queueing sends no state (ENG-LIFE-08).
   */
  private onAiSpeech(run: TurnRun, answer: { text: string | null } | undefined): void {
    if (answer === undefined || answer.text === null || this.turn !== run || !this.inputOpen(run)) {
      return;
    }
    const text = cleanMessage(answer.text, this.table.config.maxMessageChars);
    if (text === '') {
      return;
    }
    this.queue(run, text, 'ai');
  }

  /**
   * The Brain context of a speak call (ENG-AI-01, ENG-TRANS-05). The base fields are built at call time, so
   * the transcript is a rendered string and no Transcript object is passed. `round` is 0 for an ice breaker
   * turn (ENG-ICE-01, `discussionRound = 0`) and 1-based in the discussion rounds. `totalRounds` is the
   * discussion's round count (1 outside a schedule). `defending` is set only for a
   * defence, and the other optional fields only when the turn carries them. `othersLines` is always set: the
   * latest OTHERS_LINES messages other seats said that were shown, oldest first (build/19 section 3). `justShown` is set
   * when the message that appeared as the turn began came from another seat (`justShownFor`, build/20).
   */
  private speakContext(run: TurnRun, signal: AbortSignal): SpeakContext {
    const schedule = this.schedule;
    const ctx: SpeakContext = {
      ...this.baseContext(run.seat, signal),
      round: schedule?.round ?? 1,
      totalRounds: schedule?.totalRounds ?? 1,
      maxChars: this.table.config.maxMessageChars,
      othersLines: this.shownLines
        .filter((line) => line.seat !== run.seat)
        .slice(-OTHERS_LINES)
        .map((line) => ({ name: this.codenameOf(line.seat), text: line.text })),
    };
    const justShown = this.justShownFor(run);
    if (justShown !== null) {
      ctx.justShown = justShown;
    }
    if (run.kind === 'defence') {
      ctx.defending = true;
    }
    const { suspects, icebreaker, challenge } = run.context;
    if (suspects !== undefined) {
      ctx.suspects = [...suspects];
    }
    if (icebreaker !== undefined) {
      ctx.icebreaker = icebreaker;
    }
    if (challenge !== undefined) {
      ctx.challenge = { to: challenge.to, message: challenge.message };
    }
    return ctx;
  }

  /**
   * The message that appeared just as this turn began (build/20 section 1), or null. It is the table's `lastReveal` when
   * that showed a message (text, not struck) from another seat, revealed at most JUST_SHOWN_MS before the turn opened.
   * `namesYou` says whether the text names the speaker. The prompts use it in discussion and defence turns only.
   */
  private justShownFor(run: TurnRun): { name: string; text: string; namesYou: boolean } | null {
    const reveal = this.table.lastReveal;
    if (reveal === null || reveal.text === null || reveal.blocked || reveal.seat === run.seat) {
      return null;
    }
    if (run.openedAt - reveal.at > JUST_SHOWN_MS) {
      return null;
    }
    const text = reveal.text;
    return { name: this.codenameOf(reveal.seat), text, namesYou: mentions(text, this.codenameOf(run.seat)) };
  }
  /**
   * Arms a Clock timer that is registered in `bookkeeping.timers`, so `abort()` cancels it. The timer removes
   * itself when it fires.
   */
  private armTimer(ms: number, fn: () => void): Timer {
    const bk = this.bookkeeping;
    const timer = this.services.clock.after(ms, () => {
      bk.timers.delete(timer);
      fn();
    });
    bk.timers.add(timer);
    return timer;
  }

  /** Cancels a timer from `armTimer` and removes it from the registry. */
  private cancelTimer(timer: Timer): void {
    timer.cancel();
    this.bookkeeping.timers.delete(timer);
  }

  /** Phase slot: accusations (ENG-ACC-01 to 04). See the file header for the task 9.1 note. */
  private async accusations(): Promise<void> {
    this.enterPhase('day_accuse');
    const endsAt = this.services.clock.now() + this.table.config.accuseSeconds * 1000;
    this.accuseEndsAt = endsAt;
    this.table.phaseEndsAt = endsAt;
    this.table.accusationMarks = [];
    this.table.suspects = [];
    this.table.accusationsRevealed = false;
    this.table.accusationResult = null;
    this.announce(accuseStart(this.services.rng));
    this.openSegment(endsAt);
    this.push();

    this.askAccuseAIs(endsAt);
    await this.waitUntil(endsAt);

    // Input closes: the Segment flushes its partial bucket, and the window token expires any AI answer still in flight.
    this.endSegment();
    this.openWindow();
    this.accuseEndsAt = null;

    const result = tallyAccusations(this.table.accusationMarks, this.livingNumbers());
    this.table.accusationResult = result;
    this.table.suspects = [...result.suspects];
    this.table.accusationsRevealed = true;
    for (const memberId of this.host.members()) {
      this.deliver(memberId, { t: 'accusations', result: structuredClone(result) });
    }
    this.log.addAccusations(result);

    const displayEnd = this.services.clock.now() + pauseMs(LINGER_MS, this.pauseScale());
    this.table.phaseEndsAt = displayEnd;
    this.openSegment(displayEnd);
    this.push();
    await this.waitUntil(displayEnd);
    this.endSegment();
  }

  /**
   * Starts one `accuse` call for each living AI seat, once per round (ENG-AI-01, ENG-AI-06). Nothing starts
   * without an Audience (`canStartCall`), and the round still runs its clock. The candidates are every other
   * living player. The budget is `accuseSeconds` minus 1 s, so the call's deadline is `endsAt - 1000`. A round
   * that started without an Audience asks nobody. The next round asks again.
   */
  private askAccuseAIs(endsAt: number): void {
    if (!this.canStartCall()) {
      return;
    }
    const callDeadlineAt = endsAt - 1000;
    const living = this.livingSeats();
    for (const seat of living) {
      const brain = this.brains.get(seat.seat);
      if (!seat.isAI || brain === undefined) {
        continue;
      }
      const seatNumber = seat.seat;
      const candidates = living.filter((other) => other.seat !== seatNumber).map((other) => other.codename);
      void this.work<string[]>(
        this.windowScope(),
        callDeadlineAt,
        BRAIN_FALLBACKS.accuse,
        (signal) => {
          const ctx: CandidatesContext = { ...this.baseContext(seatNumber, signal), candidates };
          const budgetMs = Math.max(0, callDeadlineAt - this.services.clock.now());
          return brain.accuse(ctx, budgetMs);
        },
        acceptNames,
        seatNumber,
      ).then((names) => {
        if (names !== undefined) {
          this.applyAccuseAnswer(seatNumber, names);
        }
      });
    }
  }

  /**
   * Replaces the marks of one AI seat with the answer (ENG-AI-03). Each name is matched with `matchCandidateName`
   * against the living players other than the AI itself, so unknown, dead, and its own names are ignored. Repeated
   * names count once. AI marks are never pushed to anyone; they are published only through the tally. A late
   * answer changes nothing.
   */
  private applyAccuseAnswer(seat: number, names: readonly string[]): void {
    if (!this.accuseWindowOpen()) {
      return;
    }
    const others = this.livingSeats().filter((other) => other.seat !== seat);
    const codenames = others.map((other) => other.codename);
    const targets = new Set<number>();
    for (const name of names) {
      const named = matchCandidateName(name, codenames);
      const target = others.find((other) => other.codename === named);
      if (target !== undefined) {
        targets.add(target.seat);
      }
    }
    const kept = this.table.accusationMarks.filter((mark) => mark.accuserSeat !== seat);
    const own = [...targets].sort((a, b) => a - b).map((targetSeat) => ({ accuserSeat: seat, targetSeat }));
    this.table.accusationMarks = [...kept, ...own];
  }

  /**
   * True while the accusation input round accepts marks and AI answers: the phase is `day_accuse`, the tally has
   * not been published, and `now() < accuseEndsAt` (ENG-ACC-01, ENG-ACC-02).
   */
  private accuseWindowOpen(): boolean {
    return (
      this.table.phase === 'day_accuse' &&
      !this.table.accusationsRevealed &&
      this.accuseEndsAt !== null &&
      this.inTime(this.accuseEndsAt)
    );
  }

  /**
   * Phase slot: the trial and its defences (ENG-TRIAL-01 to 03, ENG-TURN-09, ENG-LING-01). The loop calls it only
   * when `suspects` is not empty. The announcement names the accused in seat order. The schedule holds one round
   * over the accused seats in ascending order, so `upcomingSpeakers` lists the accused still to come. Each accused
   * that is still alive when its turn is reached gets one defence turn of `turnSeconds`, with reactions open and
   * no challenge (`afterDiscussionTurn` is not called). A dead accused is skipped. After the last turn the slot
   * lingers on the latest visible reveal, which is the last defence, or the 6 s minimum when nothing was revealed.
   * The loop then runs `finalVote()`.
   */
  private async trial(): Promise<void> {
    this.enterPhase('day_trial');
    this.table.phaseEndsAt = null;
    this.table.discussionRound = 0;
    const accused = [...this.table.suspects].sort((a, b) => a - b);
    const names = accused.map((seat) => this.codenameOf(seat));
    const schedule: Schedule = {
      day: this.table.dayNumber,
      totalRounds: 1,
      scheduled: new Set(accused),
      round: 1,
      order: accused,
      index: -1,
    };
    this.schedule = schedule;
    this.announce(trialStart(names, this.services.rng));
    for (const [index, seat] of accused.entries()) {
      schedule.index = index;
      if (this.table.seats[seat]?.alive !== true) {
        continue;
      }
      await this.runTurn(seat, 'defence', this.turnMs(), { suspects: names });
    }
    this.schedule = null;
    this.table.upcomingSpeakers = [];
    await this.linger(this.table.lastReveal);
  }

  /**
   * Phase slot: the final vote (ENG-VOTE-01 to 09, ENG-RULE-03, ENG-AI-03). The accused are handled one at a time
   * in ascending seat order. One reaction Segment covers every ask window and hand display, and it ends before the
   * votes are published. Each window is `voteAskMs` long and its absolute end is published as `phaseEndsAt`. After
   * the window closes, the hands display lasts the scaled `HANDS_MS`. After the last one, the tally, `votes`, and
   * `voteResult` come first. Then an eliminated seat is marked dead and its phase-scoped calls expire at once, and
   * the table holds `day_result` for the scaled `RESULT_MS`. The winner is recorded without being published.
   */
  private async finalVote(): Promise<void> {
    this.enterPhase('day_vote');
    const accused = [...this.table.suspects].sort((a, b) => a - b);
    this.voteOrder = accused;
    this.voteIndex = -1;
    this.voteEndsAt = null;
    this.voteAsked.clear();
    this.voteAnswers.clear();
    this.table.vote = { candidateSeat: null, hands: [], handsUp: false, ballots: [], result: null };

    const scale = this.pauseScale();
    const askMs = voteAskMs(accused.length, this.table.config.voteSeconds);
    const handsMs = pauseMs(HANDS_MS, scale);
    const start = this.services.clock.now();
    this.announce(voteStart(accused.map((seat) => this.codenameOf(seat)), this.services.rng));
    this.openSegment(start + accused.length * (askMs + handsMs));

    let windowStart = start;
    for (const [index, seat] of accused.entries()) {
      const askEnd = windowStart + askMs;
      const handsEnd = askEnd + handsMs;
      this.openWindow();
      this.voteIndex = index;
      this.table.vote.candidateSeat = seat;
      this.voteEndsAt = askEnd;
      this.table.phaseEndsAt = askEnd;
      this.askVoteAIs(askEnd - 1000);
      this.applyHeldAnswers(seat);
      this.push();
      await this.waitUntil(askEnd);
      this.closeVoteWindow(seat, handsEnd);
      await this.waitUntil(handsEnd);
      this.table.vote.handsUp = false;
      windowStart = handsEnd;
    }

    this.endSegment();
    this.table.vote.candidateSeat = null;
    const outcome = tallyVotes(accused, this.table.vote.hands);
    const ballots = this.table.vote.ballots;
    // Every living voter appears once. A voter who raised no hand is an abstention (targetSeat null).
    const votes = this.livingNumbers().map((voter) => ({
      voterSeat: voter,
      targetSeat: ballots.find((ballot) => ballot.voterSeat === voter)?.targetSeat ?? null,
    }));
    const result: VoteResult = { votes, eliminatedSeat: outcome.eliminatedSeat, tie: outcome.tie };
    this.table.vote.result = result;
    for (const memberId of this.host.members()) {
      this.deliver(memberId, { t: 'votes', result: structuredClone(result) });
    }
    this.log.addVote(result);

    const eliminated = outcome.eliminatedSeat;
    if (eliminated !== null) {
      const record = this.table.seats[eliminated];
      if (record === undefined) {
        throw new RangeError(`finalVote: the table has no seat ${eliminated}`);
      }
      record.alive = false;
      record.eliminatedBy = 'vote';
      this.voteAnswers.delete(eliminated);
      // The eliminated seat's in-flight results (ENG-AI-08) expire now, before anything else is announced.
      this.reapStaleWork();
      this.log.addDeath(eliminated, 'vote');
      this.announce(voteEliminated(record.codename, this.services.rng));
    } else {
      this.announce(voteNobody({ tie: outcome.tie }, this.services.rng));
    }

    this.enterPhase('day_result');
    this.voteOrder = [];
    this.voteIndex = -1;
    this.voteAnswers.clear();
    this.table.winner = checkWinner(this.table.seats);
    const endsAt = this.services.clock.now() + pauseMs(RESULT_MS, scale);
    this.table.phaseEndsAt = endsAt;
    this.push();
    await this.waitUntil(endsAt);
  }

  /** True while the ask window of the current accused accepts hands (ENG-VOTE-02, ENG-VOTE-03). */
  private voteWindowOpen(): boolean {
    return this.table.phase === 'day_vote' && this.voteEndsAt !== null && this.inTime(this.voteEndsAt);
  }

  /** Records one hand. The ballots stay in ascending voter order. */
  private addBallot(voter: number, target: number): void {
    this.table.vote.ballots = [...this.table.vote.ballots, { voterSeat: voter, targetSeat: target }].sort(
      (a, b) => a.voterSeat - b.voterSeat,
    );
  }

  /** Removes the hand of `voter`, if any. */
  private removeBallot(voter: number): void {
    this.table.vote.ballots = this.table.vote.ballots.filter((ballot) => ballot.voterSeat !== voter);
  }

  /**
   * Starts one phase-scoped `vote` call for each living AI that has not been asked yet in this vote (ENG-VOTE-05,
   * ENG-AI-06). The first ask window passes `firstAskEnd − 1000`, and a later window passes its own `askEnd − 1000`.
   * So an AI that could not be asked (no Audience) is asked at the next decision point. Nothing starts without an
   * Audience. The candidates are the accused codenames in ascending seat order.
   */
  private askVoteAIs(deadlineAt: number): void {
    if (!this.canStartCall()) {
      return;
    }
    const candidates = this.voteOrder.map((seat) => this.codenameOf(seat));
    for (const living of this.livingSeats()) {
      const seat = living.seat;
      const brain = this.brains.get(seat);
      if (!living.isAI || brain === undefined || this.voteAsked.has(seat)) {
        continue;
      }
      this.voteAsked.add(seat);
      void this.work<string | null>(
        this.phaseScope(),
        deadlineAt,
        BRAIN_FALLBACKS.vote,
        (signal) => {
          const ctx: CandidatesContext = { ...this.baseContext(seat, signal), candidates: [...candidates] };
          return brain.vote(ctx, Math.max(0, deadlineAt - this.services.clock.now()));
        },
        acceptVote,
        seat,
      ).then((name) => {
        if (name !== undefined && name !== null) {
          this.receiveVoteAnswer(seat, name);
        }
      });
    }
  }

  /**
   * Validates one AI answer and decides where it goes (ENG-VOTE-05, ENG-AI-03, ENG-LIFE-03). A name is matched
   * against the accused with `matchCandidateName`. A name that is the AI's own, that matches no accused, or that
   * is null abstains. A valid answer for the open window is applied now. An answer for a later accused is held
   * until that accused is called. An answer for an accused whose window has already closed is dropped, so it never
   * moves to another accused.
   */
  private receiveVoteAnswer(seat: number, name: string): void {
    const codenames = this.voteOrder.map((accused) => this.codenameOf(accused));
    const named = matchCandidateName(name, codenames);
    if (named === null) {
      return;
    }
    const target = this.voteOrder.find((accused) => this.codenameOf(accused) === named);
    if (target === undefined || target === seat) {
      return;
    }
    const index = this.voteOrder.indexOf(target);
    if (index === this.voteIndex) {
      if (this.voteWindowOpen() && this.table.vote.ballots.every((ballot) => ballot.voterSeat !== seat)) {
        this.addBallot(seat, target);
      }
    } else if (index > this.voteIndex) {
      this.voteAnswers.set(seat, target);
    }
  }

  /** Applies the held AI answers for `target`, now that it is called. A voter with a hand already keeps it. */
  private applyHeldAnswers(target: number): void {
    for (const [voter, accused] of [...this.voteAnswers]) {
      if (accused !== target) {
        continue;
      }
      this.voteAnswers.delete(voter);
      if (this.table.vote.ballots.every((ballot) => ballot.voterSeat !== voter)) {
        this.addBallot(voter, target);
      }
    }
  }

  /**
   * Closes the ask window of `seat` (ENG-VOTE-06). The window's hands become public, in `hands` with voters in
   * ascending order, and `handsUp` is set for the hands display until `handsEnd`. No later hand can change them.
   */
  private closeVoteWindow(seat: number, handsEnd: number): void {
    this.voteEndsAt = null;
    const vote = this.table.vote;
    const voters = vote.ballots
      .filter((ballot) => ballot.targetSeat === seat)
      .map((ballot) => ballot.voterSeat)
      .sort((a, b) => a - b);
    vote.hands = [...vote.hands, { seat, voters }];
    vote.handsUp = true;
    this.table.phaseEndsAt = handsEnd;
    this.push();
  }

  /**
   * Phase slot: the no-trial result (ENG-ACC-05). The loop calls it only when the tally put nobody on trial. It
   * announces `noTrial`, holds `day_result` for the scaled `RESULT_MS`, and returns. The loop then goes on to the
   * blackout. No win check runs here.
   */
  private async dayResultNoTrial(): Promise<void> {
    this.enterPhase('day_result');
    this.announce(noTrial(this.services.rng));
    const endsAt = this.services.clock.now() + pauseMs(RESULT_MS, this.pauseScale());
    this.table.phaseEndsAt = endsAt;
    this.push();
    await this.waitUntil(endsAt);
  }

  /**
   * Phase slot: blackout (ENG-BLK-01, 03, 07 to 12). It is numbered `dayNumber + 1`, and it clears the day's accusation
   * and vote data. The Mastermind is refreshed, and then the Transcript introduces the Infiltrators to each other. The
   * `blackoutRoundCount` rounds run on absolute ends counted from the blackout start, so a round that has already ended
   * is skipped and never extends the blackout. The power calls start with the blackout. When the blackout ends, a living
   * Examiner that picked someone learns the result. The erase itself waits for `lightsOn()`.
   */
  private async blackout(): Promise<void> {
    const number = this.blackoutNumber();
    this.enterPhase('blackout');
    this.clearDayData();
    this.refreshMastermind();
    this.blackoutAnswered.clear();
    this.log.addPhase('blackout', number);
    const { config } = this.table;
    this.announce(blackoutFalls({ blackout: number, side: config.infiltratorSide }, this.services.rng));

    const count = blackoutRoundCount(config);
    const roundMs = config.blackoutRoundSeconds * 1000;
    const start = this.services.clock.now();
    const endsAt = start + count * roundMs;
    this.blackoutEndsAt = endsAt;
    this.table.phaseEndsAt = endsAt;
    this.table.blackoutRound = 0;
    this.askPowerAIs(number, endsAt);
    this.push();

    for (let index = 0; index < count; index += 1) {
      const roundEnd = start + (index + 1) * roundMs;
      if (!this.inTime(roundEnd)) {
        continue;
      }
      this.table.blackoutRound = index + 1;
      this.openWindow();
      this.askBlackoutAIs(index + 1, number, roundEnd);
      this.push();
      await this.waitUntil(roundEnd);
    }
    this.awardExamination(number);
  }

  /**
   * Phase slot: lights on (ENG-LIGHT-01 to 03). The erase is resolved and announced here. A chosen target that is not
   * shielded is erased (`eliminatedBy = 'blackout'`), and the erased seat's pending results expire at once. A target that
   * equals the shield erases nobody, and no target erases nobody. The Transcript gets the death or no-death line for
   * everyone and the final target line for the Infiltrators only. The win check runs after the erase and stays internal.
   * The phase holds for the scaled `LIGHTS_ON_MS` after the announcement.
   */
  private async lightsOn(): Promise<void> {
    this.enterPhase('lights_on');
    this.blackoutEndsAt = null;
    this.table.blackoutRound = 0;
    const rng = this.services.rng;

    const target = this.resolveErase();
    const shield = this.shieldTarget();
    if (target !== null && target !== shield) {
      const record = this.table.seats[target];
      record.alive = false;
      record.eliminatedBy = 'blackout';
      this.reapStaleWork();
      this.log.addDeath(target, 'blackout');
      this.announce(lightsOnDeath(record.codename, rng));
    } else if (target !== null) {
      this.log.addNoDeath('shielded');
      this.announce(lightsOnNoDeath({ shielded: true }, rng));
    } else {
      this.log.addNoDeath('no_target');
      this.announce(lightsOnNoDeath({ shielded: false }, rng));
    }
    this.log.addBlackoutResult(target);
    this.table.blackoutPicks = [];
    this.table.powerTargets = [];
    this.table.winner = checkWinner(this.table.seats);

    const endsAt = this.services.clock.now() + pauseMs(LIGHTS_ON_MS, this.pauseScale());
    this.table.phaseEndsAt = endsAt;
    this.push();
    await this.waitUntil(endsAt);
  }

  /**
   * Phase slot: game over (ENG-OVER-01 to 05, ENG-OD-04). It runs once a winner is decided and the closing pause has
   * elapsed. The phase becomes `game_over`, and one state push carries the winner, every revealed role, and the final
   * players. Then the `gameOver` narration goes out, and the `game_over` message follows. The outcome resolves with the
   * winner. Nothing is sent after an abort, because `deliver` checks for it.
   */
  private async over(): Promise<void> {
    const winner = this.table.winner;
    if (winner === null) {
      throw new Error('over() needs a decided winner');
    }
    this.enterGameOver();
    this.table.phaseEndsAt = null;
    this.push();
    this.announce(gameOver({ winner, side: this.table.config.infiltratorSide }, this.services.rng));
    const message = buildGameOver(this.snapshot());
    for (const memberId of this.host.members()) {
      this.deliver(memberId, structuredClone(message));
    }
    this.bookkeeping.outcome.resolve({ kind: 'game_over', winner });
  }

  /** Clears the previous day's accusation and vote data when a blackout starts (ENG-BLK-01). */
  private clearDayData(): void {
    this.table.accusationMarks = [];
    this.table.suspects = [];
    this.table.accusationsRevealed = false;
    this.table.accusationResult = null;
    this.table.vote = { candidateSeat: null, hands: [], handsUp: false, ballots: [], result: null };
    this.accuseEndsAt = null;
    this.voteEndsAt = null;
    this.voteOrder = [];
    this.voteIndex = -1;
    this.voteAsked.clear();
    this.voteAnswers.clear();
  }

  /**
   * Passes the Mastermind role when the holder is out or is a disconnected human (ENG-BLK-02). The new Mastermind is the
   * next living Infiltrator in seat order after the old one that can act (an AI, or a connected human). When none can act,
   * it is the first living Infiltrator. Each living human Infiltrator is told who holds the role.
   */
  private refreshMastermind(): void {
    const current = this.table.mastermindSeat;
    const holder = current === null ? undefined : this.table.seats[current];
    const away =
      holder === undefined ||
      !holder.alive ||
      (holder.humanId !== null && !this.host.isConnected(holder.humanId));
    if (!away) {
      return;
    }
    const infiltrators = this.table.seats
      .filter((seat) => seat.role === 'infiltrator' && seat.alive)
      .sort((a, b) => a.seat - b.seat);
    const first = infiltrators[0];
    if (first === undefined) {
      return;
    }
    const canAct = infiltrators.filter(
      (seat) => seat.isAI || (seat.humanId !== null && this.host.isConnected(seat.humanId)),
    );
    const next = canAct.find((seat) => current !== null && seat.seat > current) ?? canAct[0] ?? first;
    this.table.mastermindSeat = next.seat;
    for (const infiltrator of infiltrators) {
      if (infiltrator.humanId === null) {
        continue;
      }
      const line = mastermindNotice({
        name: next.codename,
        recipientIsMastermind: infiltrator.seat === next.seat,
      });
      this.deliver(infiltrator.humanId, { t: 'notice', ...line });
    }
  }

  /**
   * The Examiner's result (ENG-BLK-11). When the blackout ends, a living Examiner that picked someone learns that player's
   * kind. The result joins the game's examinations, and the Examiner's Transcript gets a private line. A human Examiner
   * also gets the private notice. This runs before the erase, so an Examiner erased in this blackout still gets its result.
   */
  private awardExamination(number: number): void {
    const examiner = this.livingSeats().find((seat) => seat.role === 'examiner');
    if (examiner === undefined) {
      return;
    }
    const picked = this.table.powerTargets.find((entry) => entry.seat === examiner.seat)?.targetSeat ?? null;
    if (picked === null) {
      return;
    }
    const target = this.table.seats[picked];
    const team = teamOf(target.role);
    this.table.examinations = [
      ...this.table.examinations,
      { examinerSeat: examiner.seat, seat: target.seat, team, blackout: number },
    ];
    this.log.addExamination({
      examinerSeat: examiner.seat,
      targetSeat: target.seat,
      blackout: number,
      isAI: target.isAI,
    });
    if (examiner.humanId !== null) {
      const notice = examinationNotice({ name: target.codename, team, side: this.table.config.infiltratorSide });
      this.deliver(examiner.humanId, { t: 'notice', ...notice });
    }
  }

  /**
   * The erase target of this blackout (ENG-BLK-05, ENG-BLK-09). The Mastermind's latest pick is the order when it is a
   * legal target. No pick means no erase, and suggestions alone never erase anybody. Only an AI Mastermind that never
   * picked falls back to the most-suggested legal target among the living Infiltrators' picks (`resolveInfiltratorTarget`,
   * ties broken with `rng`).
   */
  private resolveErase(): number | null {
    const mastermind = this.table.mastermindSeat;
    if (mastermind === null) {
      return null;
    }
    const legal = this.legalTargetSeats();
    const picks = this.table.blackoutPicks.filter((pick) => {
      const picker = this.table.seats[pick.fromSeat];
      return picker !== undefined && picker.alive && picker.role === 'infiltrator';
    });
    const order = picks.find((pick) => pick.fromSeat === mastermind)?.targetSeat ?? null;
    if (order !== null && legal.includes(order)) {
      return order;
    }
    if (this.table.seats[mastermind]?.isAI !== true) {
      return null;
    }
    return resolveInfiltratorTarget(
      picks.map((pick) => ({ seat: pick.fromSeat, targetSeat: pick.targetSeat })),
      legal,
      this.services.rng,
    );
  }

  /** The Guardian's shield for this blackout, or null when no living Guardian shielded anyone (ENG-BLK-10). */
  private shieldTarget(): number | null {
    const guardian = this.table.seats.find((seat) => seat.role === 'guardian' && seat.alive);
    if (guardian === undefined) {
      return null;
    }
    return this.table.powerTargets.find((entry) => entry.seat === guardian.seat)?.targetSeat ?? null;
  }

  /**
   * Starts this round's `blackoutSignal` calls for the living AI Infiltrators (ENG-BLK-07, ENG-BLK-08). Rounds 1 to 3 ask
   * every living AI Infiltrator, the Mastermind included, for a suggestion. Round 4, the decision round, asks only the
   * Mastermind. A lone AI Infiltrator is asked in every round as a decision, until it gives a usable answer. Each call is
   * window-scoped, and its deadline is the round end minus 800 ms. Nothing starts without an Audience, and nothing starts
   * at or after the round end. The next round asks again.
   */
  private askBlackoutAIs(round: number, number: number, roundEnd: number): void {
    if (!this.canStartCall() || !this.inTime(roundEnd)) {
      return;
    }
    const deadlineAt = roundEnd - BLACKOUT_CALL_MARGIN_MS;
    const infiltrators = this.livingSeats().filter((seat) => seat.role === 'infiltrator' && seat.isAI);
    const lone = infiltrators.length === 1;
    const decisionRound = round > AI_SUGGESTION_ROUNDS;
    const mastermind = this.table.mastermindSeat;
    const candidates = this.legalTargetSeats().map((seat) => this.codenameOf(seat));
    for (const infiltrator of infiltrators) {
      const brain = this.brains.get(infiltrator.seat);
      const seatNumber = infiltrator.seat;
      if (brain === undefined) {
        continue;
      }
      if (lone) {
        if (this.blackoutAnswered.has(seatNumber)) {
          continue;
        }
      } else if (decisionRound && seatNumber !== mastermind) {
        continue;
      }
      const deciding = lone || decisionRound;
      const signals = this.table.blackoutPicks
        .filter((pick) => {
          const other = this.table.seats[pick.fromSeat];
          return pick.fromSeat !== seatNumber && other !== undefined && other.alive && other.role === 'infiltrator';
        })
        .map((pick) => ({
          from: this.codenameOf(pick.fromSeat),
          target: pick.targetSeat === null ? null : this.codenameOf(pick.targetSeat),
        }));
      const mastermindName =
        mastermind === null || this.table.seats[mastermind]?.alive !== true ? null : this.codenameOf(mastermind);
      void this.work<{ target: string | null }>(
        this.windowScope(),
        deadlineAt,
        BRAIN_FALLBACKS.blackoutSignal,
        (signal) => {
          const ctx: BlackoutSignalContext = {
            ...this.baseContext(seatNumber, signal),
            blackout: number,
            round,
            totalRounds: AI_SUGGESTION_ROUNDS,
            candidates: [...candidates],
            signals: signals.map((entry) => ({ ...entry })),
            mastermind: mastermindName,
            deciding,
          };
          return brain.blackoutSignal(ctx, Math.max(0, deadlineAt - this.services.clock.now()));
        },
        acceptSignal,
        seatNumber,
      ).then((answer) => {
        if (answer !== undefined) {
          this.applyBlackoutAnswer(seatNumber, answer.target);
        }
      });
    }
  }

  /**
   * Applies one AI suggestion or decision (ENG-BLK-07). The name is matched with `matchCandidateName` against the living
   * Hunter-side players. A failed, empty, or unmatched answer changes nothing, so the earlier pick is kept. A usable answer
   * becomes the pick, and the seat is marked as having answered.
   */
  private applyBlackoutAnswer(seat: number, name: string | null): void {
    if (name === null || !this.blackoutOpen()) {
      return;
    }
    const legal = this.legalTargetSeats();
    const named = matchCandidateName(
      name,
      legal.map((candidate) => this.codenameOf(candidate)),
    );
    const target = legal.find((candidate) => this.codenameOf(candidate) === named);
    if (target === undefined) {
      return;
    }
    this.blackoutAnswered.add(seat);
    this.recordPick(seat, target);
  }

  /**
   * Starts one phase-scoped `choose` call for each living AI Guardian and AI Examiner, once per blackout (ENG-BLK-10,
   * ENG-AI-06). Its deadline is one second before the blackout ends, and it survives round changes. Nothing starts without
   * an Audience. The call is answered once and applied only while the blackout is open.
   */
  private askPowerAIs(number: number, endsAt: number): void {
    if (!this.canStartCall()) {
      return;
    }
    const deadlineAt = endsAt - POWER_CALL_MARGIN_MS;
    for (const seat of this.livingSeats()) {
      const brain = this.brains.get(seat.seat);
      if (!seat.isAI || brain === undefined || (seat.role !== 'guardian' && seat.role !== 'examiner')) {
        continue;
      }
      const seatNumber = seat.seat;
      const purpose: 'protect' | 'examine' = seat.role === 'guardian' ? 'protect' : 'examine';
      const candidates = this.powerCandidates(seatNumber, purpose).map((candidate) => candidate.codename);
      void this.work<string | null>(
        this.phaseScope(),
        deadlineAt,
        BRAIN_FALLBACKS.choose,
        (signal) => {
          const ctx: ChooseContext = {
            ...this.baseContext(seatNumber, signal),
            blackout: number,
            purpose,
            candidates: [...candidates],
          };
          return brain.choose(ctx, Math.max(0, deadlineAt - this.services.clock.now()));
        },
        acceptChoice,
        seatNumber,
      ).then((name) => {
        if (name !== undefined) {
          this.applyPowerAnswer(seatNumber, name, purpose);
        }
      });
    }
  }

  /** The living players a Guardian (`protect`, itself included) or an Examiner (`examine`, not itself) may pick. */
  private powerCandidates(seat: number, purpose: 'protect' | 'examine'): SnapshotSeat[] {
    return this.livingSeats().filter((other) => purpose === 'protect' || other.seat !== seat);
  }

  /** Applies one AI power answer while the blackout is open (ENG-BLK-10). An unmatched or empty answer changes nothing. */
  private applyPowerAnswer(seat: number, name: string | null, purpose: 'protect' | 'examine'): void {
    if (name === null || !this.blackoutOpen()) {
      return;
    }
    const candidates = this.powerCandidates(seat, purpose);
    const named = matchCandidateName(
      name,
      candidates.map((candidate) => candidate.codename),
    );
    const target = candidates.find((candidate) => candidate.codename === named);
    if (target === undefined) {
      return;
    }
    this.recordPower(seat, target.seat, purpose === 'protect');
  }


  // -------------------------------------------------------------------------------------------
  // Deadline rule and waits
  // -------------------------------------------------------------------------------------------

  /**
   * The Deadline_Rule (ENG-SVC-02). An action or result is in time only when `now() < deadlineAt`,
   * strictly. The check reads the clock directly, so it holds even before a timer callback runs.
   */
  private inTime(deadlineAt: number): boolean {
    return this.services.clock.now() < deadlineAt;
  }

  /**
   * Resolves at `deadlineAt` through a Clock timer, fired after `max(0, deadlineAt − now())`. The
   * wait is registered in `timers`. `abort()` rejects it with `GameAborted`. A wait started after
   * `finished` rejects at once and starts no timer.
   */
  private waitUntil(deadlineAt: number): Promise<void> {
    const bk = this.bookkeeping;
    if (bk.finished) {
      return Promise.reject(new GameAborted());
    }
    return new Promise<void>((resolve, reject) => {
      let timer: Timer | undefined;
      const waiter = (error: GameAborted): void => {
        bk.waits.delete(waiter);
        if (timer !== undefined) {
          timer.cancel();
          bk.timers.delete(timer);
          timer = undefined;
        }
        reject(error);
      };
      bk.waits.add(waiter);
      const delay = Math.max(0, deadlineAt - this.services.clock.now());
      const armed = this.services.clock.after(delay, () => {
        if (timer !== undefined) {
          bk.timers.delete(timer);
        }
        timer = undefined;
        bk.waits.delete(waiter);
        resolve();
      });
      timer = armed;
      bk.timers.add(armed);
    });
  }

  // -------------------------------------------------------------------------------------------
  // Tokens and Segments
  // -------------------------------------------------------------------------------------------

  /**
   * Enters `phase`. Bumps `phaseToken`, aborts the phase controller, starts a new one, and resets
   * the window (a child of the phase). Ends the open Segment. An actual phase change clears
   * `lastReveal`, so old text cannot cross phases. Expires every call whose scope is no longer live.
   */
  private enterPhase(phase: Phase): void {
    const bk = this.bookkeeping;
    bk.phaseToken += 1;
    bk.phaseController.abort();
    bk.phaseController = new AbortController();
    this.endSegment();
    this.openWindow();
    if (phase !== this.table.phase) {
      this.table.lastReveal = null;
    }
    this.table.phase = phase;
    this.reapStaleWork();
  }

  /**
   * Opens a new decision window. Bumps `windowToken`, aborts the window controller, starts a new
   * one, and expires the window-scoped calls. Phase-scoped calls are untouched.
   */
  private openWindow(): number {
    const bk = this.bookkeeping;
    bk.windowToken += 1;
    bk.windowController.abort();
    bk.windowController = new AbortController();
    this.reapStaleWork();
    return bk.windowToken;
  }

  /**
   * Opens a reaction Segment that starts now and ends at the absolute `endsAt`. Any open Segment is
   * ended first, which publishes its partial bucket. The end is computed once by the caller and is never
   * re-derived from a later `now`. The Segment arms its first bucket timer, and then opens its first
   * reaction window (ENG-REACT-04), at its own start. `allowAiReactions` is false for a challenge call or
   * grant, so no AI reaction call starts in that Segment.
   */
  private openSegment(endsAt: number, allowAiReactions = true): Segment {
    this.endSegment();
    const bk = this.bookkeeping;
    bk.nextSegmentId += 1;
    const segment: Segment = {
      id: bk.nextSegmentId,
      phaseToken: bk.phaseToken,
      startedAt: this.services.clock.now(),
      endsAt,
      controller: new AbortController(),
      allowAiReactions,
      index: 0,
      requests: new Map<number, ClientGestureKind>(),
      timer: null,
    };
    bk.segment = segment;
    this.openReactionWindow(segment);
    if (this.bucketTimerDue(segment)) {
      this.armBucketTimer(segment);
    }
    return segment;
  }

  /**
   * Ends the open Segment (ENG-REACT-03, ENG-OD-07). The steps run in this order, and each one comes before the
   * next reveal or phase output:
   *
   * 1. Publish every overdue full bucket, in ascending order, with its nominal end.
   * 2. Publish the remaining partial bucket, if it has requests, stamped with its nominal end. The stamp can be
   *    later than the actual end time, and that is the explicit early-publication exception.
   * 3. Cancel the bucket timer.
   * 4. Abort the Segment's calls.
   *
   * It is a no-op when no Segment is open, so a second call (from `revealTurn` after `closeInput`) does nothing.
   */
  private endSegment(): void {
    const bk = this.bookkeeping;
    const segment = bk.segment;
    if (segment === null) {
      return;
    }
    bk.segment = null;
    if (segment.timer !== null) {
      this.cancelTimer(segment.timer);
      segment.timer = null;
    }
    this.reconcileSegment(segment);
    this.publishBucket(segment);
    segment.controller.abort();
    this.reapStaleWork();
  }

  /**
   * The index of the 4,000 ms bucket that contains `at`, counted from the Segment's start (ENG-REACT-02).
   * Bucket `k` covers `[startedAt + 4000 k, startedAt + 4000 (k + 1))`.
   */
  private bucketIndexAt(segment: Segment, at: number): number {
    return Math.floor((at - segment.startedAt) / DAY_GESTURE_WINDOW_MS);
  }

  /** The nominal end of bucket `index`, which stamps its gestures (ENG-REACT-02). It can be past `endsAt`. */
  private bucketEnd(segment: Segment, index: number): number {
    return segment.startedAt + DAY_GESTURE_WINDOW_MS * (index + 1);
  }

  /**
   * Publishes the kept requests of bucket `segment.index` (ENG-REACT-02, ENG-REACT-06). The requests go out in
   * ascending seat order, one `gesture` per seat, to every host member, and each one is added to the Transcript.
   * The map is cleared before the sends, so a re-entrant call publishes nothing twice. An empty bucket publishes
   * nothing. No state is pushed.
   */
  private publishBucket(segment: Segment): void {
    if (segment.requests.size === 0) {
      return;
    }
    const stamp = this.bucketEnd(segment, segment.index);
    const kept = [...segment.requests].sort(([a], [b]) => a - b);
    segment.requests.clear();
    for (const [seat, kind] of kept) {
      const message = buildDayGesture({ fromSeat: seat, kind, targetSeat: null, at: stamp });
      for (const memberId of this.host.members()) {
        this.deliver(memberId, message);
      }
      this.log.addThumbs(seat, kind);
    }
  }

  /**
   * Publishes every bucket that is overdue at the current time and whose nominal end is inside the Segment
   * (ENG-REACT-02). A late timer or a late request therefore never leaves a full bucket unpublished, and never
   * assigns a request to an expired bucket. The partial last bucket is left for `endSegment`. Afterwards
   * `segment.index` is the bucket that contains `now`, for a Segment that is still running.
   */
  private reconcileSegment(segment: Segment): void {
    const current = this.bucketIndexAt(segment, this.services.clock.now());
    while (segment.index < current && this.bucketEnd(segment, segment.index) <= segment.endsAt) {
      this.publishBucket(segment);
      segment.index += 1;
    }
  }

  /**
   * Arms the Clock timer for the next full-bucket boundary of `segment` (ENG-REACT-02). The timer exists only while
   * the Segment has work for a boundary: a kept request waiting for publication, or a reaction window that could
   * still open (`bucketTimerDue`). An idle Segment holds no timer. When the timer fires, the overdue buckets are
   * published, the next reaction window opens, and the timer is armed again if it is still due. No timer is armed
   * when the next bucket is partial, because `endSegment` publishes that one.
   */
  private armBucketTimer(segment: Segment): void {
    const boundary = this.bucketEnd(segment, segment.index);
    if (boundary >= segment.endsAt) {
      segment.timer = null;
      return;
    }
    segment.timer = this.armTimer(Math.max(0, boundary - this.services.clock.now()), () => {
      segment.timer = null;
      if (this.bookkeeping.segment !== segment) {
        return;
      }
      this.reconcileSegment(segment);
      if (this.inTime(segment.endsAt)) {
        this.openReactionWindow(segment);
      }
      if (this.bucketTimerDue(segment)) {
        this.armBucketTimer(segment);
      }
    });
  }

  /**
   * True when `segment` needs a bucket boundary: a kept request is waiting in the current bucket, or a reaction
   * window could still open for some AI seat. The second case ignores the Audience, so a window keeps coming
   * while nobody is connected, and an Audience that returns is asked at the next window (ENG-AI-06).
   */
  private bucketTimerDue(segment: Segment): boolean {
    return segment.requests.size > 0 || this.reactionCandidateExists(segment);
  }

  /**
   * True when a reaction window of `segment` could still ask some AI seat about the latest revealed message: the
   * reveal has text, the Segment allows AI reactions, and a living AI that is not its author and has a `react`
   * method has not considered it yet. A seat in flight has already been marked, so it is not counted again.
   */
  private reactionCandidateExists(segment: Segment): boolean {
    const reveal = this.table.lastReveal;
    if (!segment.allowAiReactions || reveal === null || reveal.text === null) {
      return false;
    }
    const revealId = this.bookkeeping.revealId;
    return this.livingSeats().some(
      (living) =>
        living.isAI &&
        living.seat !== reveal.seat &&
        this.brains.get(living.seat)?.react !== undefined &&
        this.considered.get(living.seat)?.has(revealId) !== true,
    );
  }


  /**
   * Keeps one request in the current bucket of `segment` (ENG-REACT-02). The caller has checked that the Segment
   * is open and `now() < endsAt`. The overdue buckets are reconciled first, so the request lands in the bucket
   * that contains `now`. The latest request of a seat replaces its earlier one in that bucket.
   */
  private keepRequest(segment: Segment, seat: number, kind: ClientGestureKind): void {
    this.reconcileSegment(segment);
    segment.requests.set(seat, kind);
    if (segment.timer === null) {
      this.armBucketTimer(segment);
    }
  }

  /**
   * Opens one reaction window of `segment` (ENG-REACT-04, ENG-REACT-05). It runs at the Segment start and at each
   * bucket boundary before the Segment end. The latest revealed message is the subject. Every seat is checked
   * in ascending order:
   *
   * - The seat must be a living AI, must not have sent that message, and must have a `react` method.
   * - It must not have a reaction call in flight, and must not have considered this reveal.
   * - `canStartCall()` must pass (ENG-AI-06). Without an Audience nothing starts and nothing is marked, so
   *   the seat can still be asked at a later window of this reveal.
   * - The budget `min(10,000 ms, segment end − now − 100 ms)` must be positive. Otherwise nothing is marked.
   *
   * Only after those checks does the seat get marked considered. Then one draw `rng() < 0.5` decides.
   * An absent, passed, or struck message (null text) opens no window. A Segment with `allowAiReactions` false
   * (challenge call or grant) opens none either.
   */
  private openReactionWindow(segment: Segment): void {
    const reveal = this.table.lastReveal;
    if (!segment.allowAiReactions || reveal === null) {
      return;
    }
    const message = reveal.text;
    if (message === null) {
      return;
    }
    const revealId = this.bookkeeping.revealId;
    for (const living of this.livingSeats()) {
      const seat = living.seat;
      if (!living.isAI || seat === reveal.seat) {
        continue;
      }
      const brain = this.brains.get(seat);
      if (brain === undefined || brain.react === undefined) {
        continue;
      }
      if (this.reactionsInFlight.has(seat) || this.considered.get(seat)?.has(revealId) === true) {
        continue;
      }
      if (!this.canStartCall()) {
        return;
      }
      const budgetMs = Math.min(
        AI_REACTION_TIMEOUT_MS,
        segment.endsAt - this.services.clock.now() - REACTION_LEAD_MS,
      );
      if (budgetMs <= 0) {
        return;
      }
      const marks = this.considered.get(seat) ?? new Set<number>();
      marks.add(revealId);
      this.considered.set(seat, marks);
      if (this.services.rng() < AI_REACTION_CHANCE) {
        this.startReaction(brain, seat, reveal, message, budgetMs);
      }
    }
  }

  /**
   * Starts one `react` call for `seat` (ENG-REACT-04, ENG-REACT-05). It is scoped to the Segment and the reveal,
   * so it expires at the Segment end, at a superseding reveal, at the seat's elimination, and on abort. Its
   * absolute deadline is `now + budgetMs`. A valid answer (null, or exactly `{ kind }`) goes into the current
   * bucket, but only if the scope is still live when the answer arrives. Anything else is discarded.
   */
  private startReaction(brain: Brain, seat: number, reveal: Reveal, message: string, budgetMs: number): void {
    const ask = brain.react;
    if (ask === undefined) {
      return;
    }
    const scope = this.segmentScope();
    const speaker = this.table.seats[reveal.seat]?.codename ?? '';
    const deadlineAt = this.services.clock.now() + budgetMs;
    this.reactionsInFlight.add(seat);
    void this.work<ReactionAnswer>(
      scope,
      deadlineAt,
      null,
      (signal) => {
        const ctx: ReactContext = {
          ...this.baseContext(seat, signal),
          phase: this.table.phase,
          speaker,
          message,
        };
        return ask.call(brain, ctx, budgetMs);
      },
      acceptReaction,
      seat,
    ).then((answer) => {
      this.reactionsInFlight.delete(seat);
      const current = this.bookkeeping.segment;
      if (answer !== undefined && answer !== null && current !== null && this.scopeLive(scope, seat)) {
        this.keepRequest(current, seat, answer.kind);
      }
    });
  }

  /**
   * The linger on a reveal (ENG-LING-01, ENG-LING-02). The table stays on `reveal` for the scaled `readingMs` of its
   * text. A null reveal, or a null text (struck, passed, or silent), gives the 6,000 ms minimum. The linger has its
   * own Segment, so reactions stay open during it, and `phaseEndsAt` is its end. The caller passes the reveal that
   * is visible: the last discussion reveal, a challenge answer after it (task 8.7), or a trial defence (task 9.2).
   */
  private async linger(reveal: Reveal | null): Promise<void> {
    const endsAt = this.services.clock.now() + pauseMs(readingMs(reveal?.text ?? null), this.pauseScale());
    this.openSegment(endsAt);
    this.table.phaseEndsAt = endsAt;
    this.push();
    await this.waitUntil(endsAt);
    this.endSegment();
  }


  /** Starts a new reveal. Expires every Segment-scoped call of the earlier reveal. Returns the new reveal id. */
  private advanceReveal(): number {
    this.bookkeeping.revealId += 1;
    this.reapStaleWork();
    return this.bookkeeping.revealId;
  }

  /** Starts a new pending message. Its id replaces the earlier one, which expires its screening scope. */
  private beginPending(): number {
    const bk = this.bookkeeping;
    bk.nextPendingId += 1;
    bk.pendingId = bk.nextPendingId;
    this.reapStaleWork();
    return bk.pendingId;
  }

  /** Clears the pending message. Its screening scope expires. */
  private retirePending(): void {
    this.bookkeeping.pendingId = null;
    this.reapStaleWork();
  }

  /** Scope constructors for the current tokens. They capture the values now, so later bumps expire them. */
  private gameScope(): WorkScope {
    return { kind: 'game' };
  }

  private phaseScope(): WorkScope {
    return { kind: 'phase', phaseToken: this.bookkeeping.phaseToken };
  }

  private windowScope(): WorkScope {
    return {
      kind: 'window',
      phaseToken: this.bookkeeping.phaseToken,
      windowToken: this.bookkeeping.windowToken,
    };
  }

  private segmentScope(): WorkScope {
    const segment = this.bookkeeping.segment;
    if (segment === null) {
      throw new Error('segmentScope: no Segment is open');
    }
    return {
      kind: 'segment',
      phaseToken: this.bookkeeping.phaseToken,
      segmentId: segment.id,
      revealId: this.bookkeeping.revealId,
    };
  }

  private screeningScope(): WorkScope {
    const pendingId = this.bookkeeping.pendingId;
    if (pendingId === null) {
      throw new Error('screeningScope: no pending message');
    }
    return {
      kind: 'screening',
      phaseToken: this.bookkeeping.phaseToken,
      windowToken: this.bookkeeping.windowToken,
      pendingId,
    };
  }

  /**
   * True while `scope` is still current: the Game is not finished, the acting seat (when given) is
   * alive, and the scope's own tokens, ids, and absolute end still match. A segment scope is also
   * dead at its `endsAt`, even before its timer runs.
   */
  private scopeLive(scope: WorkScope, actorSeat: number | undefined): boolean {
    const bk = this.bookkeeping;
    if (bk.finished) {
      return false;
    }
    if (actorSeat !== undefined && this.table.seats[actorSeat]?.alive !== true) {
      return false;
    }
    switch (scope.kind) {
      case 'game':
        return true;
      case 'phase':
        return scope.phaseToken === bk.phaseToken;
      case 'window':
        return scope.phaseToken === bk.phaseToken && scope.windowToken === bk.windowToken;
      case 'segment': {
        const segment = bk.segment;
        return (
          segment !== null &&
          scope.phaseToken === bk.phaseToken &&
          scope.segmentId === segment.id &&
          scope.revealId === bk.revealId &&
          this.inTime(segment.endsAt)
        );
      }
      case 'screening':
        return (
          bk.pendingId !== null &&
          scope.pendingId === bk.pendingId &&
          scope.phaseToken === bk.phaseToken &&
          scope.windowToken === bk.windowToken
        );
    }
  }

  /** The signal that aborts when the scope's own controller aborts. */
  private scopeSignal(scope: WorkScope): AbortSignal {
    const bk = this.bookkeeping;
    switch (scope.kind) {
      case 'game':
        return bk.controller.signal;
      case 'phase':
        return bk.phaseController.signal;
      case 'window':
      case 'screening':
        return bk.windowController.signal;
      case 'segment':
        return (bk.segment?.controller ?? { signal: bk.controller.signal }).signal;
    }
  }

  /** Expires every in-flight call whose scope is no longer live. */
  private reapStaleWork(): void {
    for (const call of [...this.bookkeeping.pending]) {
      if (!this.scopeLive(call.scope, call.actorSeat)) {
        call.expire();
      }
    }
  }

  // -------------------------------------------------------------------------------------------
  // Guarded work
  // -------------------------------------------------------------------------------------------

  /**
   * Runs one Brain or Moderator call under a scope and an absolute deadline (ENG-AI-02, ENG-AI-05,
   * ENG-LIFE-03, ENG-SVC-09). It resolves once, with one of three outcomes:
   *
   * - `undefined`: the scope expired (or the acting seat was eliminated, or the Game finished)
   *   before the result. The caller ignores it, and no fallback is applied to later work.
   * - `fallback`: the scope is still live and the call rejected, its deadline passed, or `accept`
   *   returned `undefined` or threw (wrong shape).
   * - the accepted value: the scope is live, `now() < deadlineAt`, and `accept` returned a value.
   *
   * A scope that is already dead, or a deadline already reached, starts no call. The call gets its
   * own AbortSignal, which is aborted on every completion path, including success. The remaining
   * budget runs on one Clock timer, which `work` cancels when the call settles.
   *
   * `actorSeat` (extension, see the header): while that seat is alive the result is accepted. Once the
   * seat is eliminated, the call expires and resolves `undefined` with no fallback. Elimination is
   * checked when the result arrives or the deadline fires. Later tasks that eliminate seats must also
   * call `reapStaleWork()` so the call expires at elimination itself.
   */
  private work<T>(
    scope: WorkScope,
    deadlineAt: number,
    fallback: T,
    run: (signal: AbortSignal) => Promise<unknown>,
    accept: (value: unknown) => T | undefined,
    actorSeat?: number,
  ): Promise<T | undefined> {
    const bk = this.bookkeeping;
    if (!this.scopeLive(scope, actorSeat)) {
      return Promise.resolve(undefined);
    }
    if (!this.inTime(deadlineAt)) {
      return Promise.resolve(fallback);
    }

    return new Promise<T | undefined>((resolve) => {
      const own = new AbortController();
      const signal = AbortSignal.any([
        own.signal,
        this.scopeSignal(scope),
        bk.controller.signal,
      ]);
      let timer: Timer | undefined;
      let settled = false;

      const settle = (value: T | undefined): void => {
        if (settled) {
          return;
        }
        settled = true;
        if (timer !== undefined) {
          timer.cancel();
          bk.timers.delete(timer);
          timer = undefined;
        }
        bk.pending.delete(call);
        own.abort();
        resolve(value);
      };

      const call: PendingCall = {
        scope,
        actorSeat,
        controller: own,
        expire: () => settle(undefined),
      };

      const onValue = (raw: unknown): void => {
        if (!this.scopeLive(scope, actorSeat)) {
          settle(undefined);
          return;
        }
        if (!this.inTime(deadlineAt)) {
          settle(fallback);
          return;
        }
        let accepted: T | undefined;
        try {
          accepted = accept(raw);
        } catch {
          accepted = undefined;
        }
        settle(accepted === undefined ? fallback : accepted);
      };

      const onFailure = (): void => {
        settle(this.scopeLive(scope, actorSeat) ? fallback : undefined);
      };

      if (signal.aborted) {
        settle(undefined);
        return;
      }
      signal.addEventListener('abort', () => settle(undefined), { once: true });

      bk.pending.add(call);
      const delay = Math.max(0, deadlineAt - this.services.clock.now());
      const armed = this.services.clock.after(delay, () => {
        if (timer !== undefined) {
          bk.timers.delete(timer);
        }
        timer = undefined;
        settle(this.scopeLive(scope, actorSeat) ? fallback : undefined);
      });
      timer = armed;
      bk.timers.add(armed);

      let started: Promise<unknown>;
      try {
        started = Promise.resolve(run(signal));
      } catch (error) {
        started = Promise.reject(error);
      }
      started.then(onValue, onFailure);
    });
  }

  // -------------------------------------------------------------------------------------------
  // Abort and game over
  // -------------------------------------------------------------------------------------------

  /**
   * Aborts everything the Game owns: the game, phase, window, and Segment controllers, every
   * in-flight call, every timer, and every open wait (rejected with `GameAborted`). Used by abort
   * and by game over. After it returns, no timer or live signal of this Game remains.
   */
  private closeMachinery(): void {
    const bk = this.bookkeeping;
    bk.controller.abort();
    bk.phaseController.abort();
    bk.windowController.abort();
    const segment = bk.segment;
    bk.segment = null;
    segment?.controller.abort();
    for (const timer of [...bk.timers]) {
      timer.cancel();
    }
    bk.timers.clear();
    for (const call of [...bk.pending]) {
      call.expire();
    }
    for (const reject of [...bk.waits]) {
      reject(new GameAborted());
    }
    bk.waits.clear();
  }

  /**
   * Enters `game_over` and ends the Game's machinery: no timer or live signal remains afterwards
   * (ENG-LIFE-06). Sends stay enabled, so the final disclosure and the closing order can go out.
   */
  private enterGameOver(): void {
    this.enterPhase('game_over');
    this.bookkeeping.finished = true;
    this.closeMachinery();
  }

  /**
   * Sends one message to one member. A throwing `GameHost.send` is caught here, so a dead socket
   * stops neither the other sends nor the Game (ENG-SVC-05). The error is dropped without logging,
   * because its text may hold connection detail. After `abort()`, nothing is sent (ENG-LIFE-04).
   */
  private deliver(memberId: string, message: ServerMessage): void {
    if (this.bookkeeping.aborted) {
      return;
    }
    try {
      this.host.send(memberId, message);
    } catch {
      // Ignored by design: see the comment above.
    }
  }
}
