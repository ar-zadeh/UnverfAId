/**
 * Server projections (CON-MOD-04). Pure functions that turn a TableSnapshot into the wire
 * shapes that clients receive. Every function returns freshly built objects and arrays, so no
 * reference from the input survives in the output (CON-PUB-09).
 *
 * Sections, in file order:
 *   1. Shared copy and ordering helpers
 *   2. Public projection (build/04 section 4, CON-PUB-01..09, CON-RES-04)
 *   3. Private projection (build/04 section 5, CON-PRIV-01..09)
 *   4. Lobby and event builders (build/04 sections 3 and 6, CON-EVT-01..07, CON-RES-04)
 */
import type {
  AccusationResult,
  BlackoutSignal,
  ChallengeState,
  FinalReveal,
  Gesture,
  GestureKind,
  GameConfig,
  HandCount,
  IcebreakerState,
  LobbySnapshot,
  Phase,
  PrivateState,
  PublicPlayer,
  PublicState,
  Reveal,
  ServerMessage,
  SnapshotSeat,
  StatusReport,
  StatusVoteState,
  TableSnapshot,
  Team,
  VoteResult,
} from '../shared/protocol.js';
import { EMPTY_PRIVATE_STATE } from '../shared/protocol.js';

// ---------------------------------------------------------------------------
// 1. Shared copy and ordering helpers
// ---------------------------------------------------------------------------

/** A new array with the seat numbers in ascending order. The input is not changed. */
function ascending(seats: readonly number[]): number[] {
  return [...seats].sort((a, b) => a - b);
}

/** A new copy of a seat's look. */
function copyLook(look: SnapshotSeat['look']): SnapshotSeat['look'] {
  return { color: look.color, skin: look.skin };
}

/** Seats sorted by seat number, as new objects. */
function seatsInSeatOrder(seats: readonly SnapshotSeat[]): SnapshotSeat[] {
  return [...seats].sort((a, b) => a.seat - b.seat);
}

function copyStatusReport(report: StatusReport | null): StatusReport | null {
  return report === null ? null : { day: report.day, hunters: report.hunters, infiltrators: report.infiltrators };
}

function copyConfig(config: GameConfig): GameConfig {
  return structuredClone(config);
}

function copyIcebreaker(icebreaker: IcebreakerState): IcebreakerState {
  return { question: icebreaker.question };
}

function copyAccusationResult(result: AccusationResult): AccusationResult {
  return {
    tallies: result.tallies.map((tally) => ({
      seat: tally.seat,
      accusers: [...tally.accusers],
      eligible: tally.eligible,
      onTrial: tally.onTrial,
    })),
    suspects: [...result.suspects],
  };
}

function copyVoteResult(result: VoteResult): VoteResult {
  return {
    votes: result.votes.map((vote) => ({ voterSeat: vote.voterSeat, targetSeat: vote.targetSeat })),
    eliminatedSeat: result.eliminatedSeat,
    tie: result.tie,
  };
}

/** Hand counts keep their list order. Each voter list is sorted ascending (CON-PUB-08). */
function copyHands(hands: readonly HandCount[]): HandCount[] {
  return hands.map((hand) => ({ seat: hand.seat, voters: ascending(hand.voters) }));
}

/**
 * The latest reveal as the public may see it (CON-RES-04, CON-SRV-03). `pointAt` is always null.
 * `text` is null when the message was blocked or passed. `challengeTo` is copied only when the
 * snapshot holds it, so no `challengeTo: undefined` key appears.
 */
function projectReveal(reveal: Reveal): Reveal {
  const hidden = reveal.blocked || reveal.passed;
  const out: Reveal = {
    seat: reveal.seat,
    text: hidden ? null : reveal.text,
    blocked: reveal.blocked,
    passed: reveal.passed,
    pointAt: null,
    at: reveal.at,
  };
  if (reveal.challengeTo !== undefined) {
    out.challengeTo = reveal.challengeTo;
  }
  return out;
}

// ---------------------------------------------------------------------------
// 2. Public projection (build/04 section 4; CON-PUB-01..09, CON-RES-04)
// ---------------------------------------------------------------------------

function projectPublicPlayers(seats: readonly SnapshotSeat[], revealRoles: boolean): PublicPlayer[] {
  return seatsInSeatOrder(seats).map((seat) => ({
    seat: seat.seat,
    codename: seat.codename,
    look: copyLook(seat.look),
    alive: seat.alive,
    eliminatedBy: seat.eliminatedBy,
    revealedRole: revealRoles ? seat.role : null,
  }));
}

function projectFinalPlayers(seats: readonly SnapshotSeat[]): FinalReveal[] {
  return seatsInSeatOrder(seats).map((seat) => ({
    seat: seat.seat,
    codename: seat.codename,
    role: seat.role,
    isAI: seat.isAI,
    alive: seat.alive,
  }));
}

/**
 * The game-over disclosure: the winner and the final players, or null and [] outside game_over
 * (CON-PUB-02, CON-PUB-03, CON-EVT-06, CON-EVT-07). The public projection and buildGameOver both
 * read this function, so their winner and players cannot disagree.
 */
function gameOverDisclosure(snapshot: TableSnapshot): { winner: Team | null; finalPlayers: FinalReveal[] } {
  if (snapshot.phase !== 'game_over') {
    return { winner: null, finalPlayers: [] };
  }
  return { winner: snapshot.winner, finalPlayers: projectFinalPlayers(snapshot.seats) };
}

function projectStatusVote(statusVote: NonNullable<TableSnapshot['statusVote']>): StatusVoteState {
  return {
    hands: ascending(statusVote.raisedSeats),
    eligible: statusVote.eligible,
    required: statusVote.required,
    resolved: statusVote.resolved,
    approved: statusVote.approved,
  };
}

/** `hands` is [] in the call stage (CON-PUB-05). Raised hands are sorted in later stages. */
function projectChallenge(challenge: NonNullable<TableSnapshot['challenge']>): ChallengeState {
  return {
    stage: challenge.stage,
    holderSeat: challenge.holderSeat,
    hands: challenge.stage === 'call' ? [] : ascending(challenge.raisedSeats),
    challengerSeat: challenge.challengerSeat,
    endsAt: challenge.endsAt,
  };
}

/**
 * Builds the public state for every recipient (CON-PUB-01..09). It takes no recipient argument.
 * Each gated field holds its empty value outside its phases (CON-PUB-04). The game-over
 * disclosure (winner, revealedRole, finalPlayers) appears only in game_over (CON-PUB-02, 03).
 * `serverNow` is the caller's clock reading and is the only value taken from outside the snapshot.
 */
export function projectPublicState(snapshot: TableSnapshot, serverNow: number): PublicState {
  const phase: Phase = snapshot.phase;
  const disclosure = gameOverDisclosure(snapshot);

  // Phase gates. Each name matches one row of the design's public projection table.
  const isStatusVote = phase === 'day_status_vote';
  const isDiscussion = phase === 'day_discussion';
  const isTrial = phase === 'day_trial';
  const isSpeaking = isDiscussion || isTrial;
  const isAccuse = phase === 'day_accuse';
  const isVote = phase === 'day_vote';
  const isResult = phase === 'day_result';
  const isBlackout = phase === 'blackout';
  const isGameOver = phase === 'game_over';
  const accusationRevealed = isAccuse && snapshot.accusationsRevealed;
  const showSuspects = accusationRevealed || isTrial || isVote || isResult;
  const showAccusationResult = isDiscussion || accusationRevealed || isTrial || isVote || isResult || isGameOver;

  const turn = snapshot.turn;
  const vote = snapshot.vote;

  return {
    roomCode: snapshot.roomCode,
    phase,
    dayNumber: snapshot.dayNumber,
    statusReportsRemaining: snapshot.statusReportsRemaining,
    statusVote: isStatusVote && snapshot.statusVote !== null ? projectStatusVote(snapshot.statusVote) : null,
    latestStatusReport: copyStatusReport(snapshot.latestStatusReport),
    players: projectPublicPlayers(snapshot.seats, isGameOver),
    phaseEndsAt: snapshot.phaseEndsAt,
    currentSpeakerSeat: isSpeaking && turn !== null ? turn.speakerSeat : null,
    turnEndsAt: isSpeaking && turn !== null ? turn.endsAt : null,
    upcomingSpeakers: isSpeaking ? [...snapshot.upcomingSpeakers] : [],
    discussionRound: snapshot.discussionRound,
    blackoutRound: isBlackout ? snapshot.blackoutRound : 0,
    icebreaker: isDiscussion && snapshot.icebreaker !== null ? copyIcebreaker(snapshot.icebreaker) : null,
    challenge: isDiscussion && snapshot.challenge !== null ? projectChallenge(snapshot.challenge) : null,
    challengesUsed: isDiscussion ? ascending(snapshot.challengesUsed) : [],
    lastReveal: isSpeaking && snapshot.lastReveal !== null ? projectReveal(snapshot.lastReveal) : null,
    reviewing: isSpeaking ? snapshot.reviewing : false,
    voteCandidateSeat: isVote ? vote.candidateSeat : null,
    hands: isVote || isResult ? copyHands(vote.hands) : [],
    handsUp: isVote ? vote.handsUp : false,
    suspects: showSuspects ? ascending(snapshot.suspects) : [],
    accusationsRevealed: isAccuse ? snapshot.accusationsRevealed : false,
    winner: disclosure.winner,
    finalPlayers: disclosure.finalPlayers,
    accusationResult:
      showAccusationResult && snapshot.accusationResult !== null
        ? copyAccusationResult(snapshot.accusationResult)
        : null,
    voteResult: (isResult || isGameOver) && vote.result !== null ? copyVoteResult(vote.result) : null,
    config: copyConfig(snapshot.config),
    serverNow,
  };
}
// ---------------------------------------------------------------------------
// 3. Private projection (build/04 section 5; CON-PRIV-01..09)
// ---------------------------------------------------------------------------

/**
 * The speaker's own explicit send (G `sentText`). A settled draft, the AI's answer and the buzzer never change it,
 * so the speaker's box reads "Sent" only after a real Send. It lasts through the buzzer and the reviewing wait until the
 * turn record is cleared at the reveal, and only in the speaking phases (G `speaking && currentSpeakerSeat === seat`).
 */
function ownSentText(snapshot: TableSnapshot, seat: number): string | null {
  const turn = snapshot.turn;
  const speaking = snapshot.phase === 'day_discussion' || snapshot.phase === 'day_trial';
  return speaking && turn !== null && turn.speakerSeat === seat ? (turn.sentText ?? null) : null;
}

/**
 * The target of the recipient's own night action (CON-PRIV-06). An Infiltrator sees its pick.
 * A Guardian or Examiner sees its power target. A plain Hunter has no night action.
 */
function ownBlackoutTarget(snapshot: TableSnapshot, seat: number, role: PrivateState['role']): number | null {
  if (role === 'infiltrator') {
    return snapshot.blackoutPicks.find((pick) => pick.fromSeat === seat)?.targetSeat ?? null;
  }
  if (role === 'guardian' || role === 'examiner') {
    return snapshot.powerTargets.find((entry) => entry.seat === seat)?.targetSeat ?? null;
  }
  return null;
}

/**
 * Builds the private state for one human (CON-PRIV-01..09). The recipient is the seat whose
 * `humanId` equals the argument. AI seats hold `humanId: null` and never match. A `humanId` with
 * no seat gets a fresh, unfrozen copy of EMPTY_PRIVATE_STATE (CON-PRIV-02). The function reads
 * only the snapshot and `humanId`, and every nested value in the result is a new object, so no
 * reference from the snapshot or from another projection survives (CON-PRIV-09).
 */
export function projectPrivateState(snapshot: TableSnapshot, humanId: string): PrivateState {
  const me = snapshot.seats.find((seat) => seat.humanId !== null && seat.humanId === humanId);
  if (me === undefined) {
    return structuredClone(EMPTY_PRIVATE_STATE);
  }

  const seat = me.seat;
  const role = me.role;
  const phase: Phase = snapshot.phase;
  const isInfiltrator = role === 'infiltrator';
  const isBlackout = phase === 'blackout';
  const isDay = phase === 'day_discussion';
  const challenge = snapshot.challenge;
  const turn = snapshot.turn;

  // Living Infiltrators other than the recipient. Ascending, because seats are scanned in order.
  const partners = ascending(
    snapshot.seats
      .filter((other) => other.alive && other.role === 'infiltrator' && other.seat !== seat)
      .map((other) => other.seat),
  );
  const text = ownSentText(snapshot, seat);

  const challengeRaisedNow =
    challenge !== null && (challenge.stage === 'call' || challenge.stage === 'grant') && challenge.raisedSeats.includes(seat);
  const ballot = snapshot.vote.ballots.find((entry) => entry.voterSeat === seat);

  return {
    yourSeat: seat,
    role,
    partnerCount: isInfiltrator ? partners.length : 0,
    blackoutPartners: isBlackout && isInfiltrator ? [...partners] : [],
    examinations:
      role === 'examiner'
        ? snapshot.examinations
            .filter((entry) => entry.examinerSeat === seat)
            .map((entry) => ({ seat: entry.seat, team: entry.team, blackout: entry.blackout }))
        : [],
    submitted: text !== null,
    sentText: text,
    yourAccusations:
      phase === 'day_accuse'
        ? ascending(snapshot.accusationMarks.filter((mark) => mark.accuserSeat === seat).map((mark) => mark.targetSeat))
        : [],
    yourVote: (phase === 'day_vote' || phase === 'day_result') && ballot !== undefined ? ballot.targetSeat : null,
    statusVoteRaised:
      phase === 'day_status_vote' && snapshot.statusVote !== null && snapshot.statusVote.raisedSeats.includes(seat),
    blackoutTarget: isBlackout ? ownBlackoutTarget(snapshot, seat, role) : null,
    isMastermind: isInfiltrator && snapshot.mastermindSeat === seat,
    blackoutMastermindSeat: isBlackout && isInfiltrator ? snapshot.mastermindSeat : null,
    blackoutSignals:
      isBlackout && isInfiltrator
        ? snapshot.blackoutPicks
            .filter((pick) => partners.includes(pick.fromSeat))
            .map((pick) => ({ fromSeat: pick.fromSeat, targetSeat: pick.targetSeat, at: pick.at }))
        : [],
    challengeRaised:
      isDay && (snapshot.earlyChallengeHands.includes(seat) || challengeRaisedNow),
    challengeChoice:
      isDay && challenge !== null && challenge.stage === 'grant' && challenge.holderSeat === seat
        ? challenge.holderChoice
        : null,
    canAct:
      me.alive &&
      (phase === 'day_discussion' ||
        phase === 'day_accuse' ||
        phase === 'day_trial' ||
        phase === 'day_vote' ||
        (phase === 'day_status_vote' && snapshot.statusVote !== null && snapshot.statusVote.open) ||
        (isBlackout && role !== 'hunter')),
  };
}
// ---------------------------------------------------------------------------
// 4. Lobby and event builders (build/04 sections 3 and 6; CON-EVT-01..07, CON-RES-04)
// ---------------------------------------------------------------------------

/** Input to buildReveal. A `pointAt` of any value is accepted and ignored (CON-RES-04). */
export interface RevealInput {
  seat: number;
  text: string | null;
  blocked: boolean;
  passed: boolean;
  at: number;
  challengeTo?: number;
  pointAt?: unknown;
}

/** Input to buildDayGesture. A `targetSeat` of any value is accepted and ignored (CON-RES-04). */
export interface DayGestureInput {
  fromSeat: number;
  kind: GestureKind;
  targetSeat?: unknown;
  at: number;
}

const DAY_GESTURE_KINDS: readonly string[] = ['thumbs_up', 'thumbs_down'];

/**
 * The lobby as one recipient sees it (CON-EVT-01). Players keep the snapshot's join order and
 * carry only id, name, isHost and connected. Account IDs and reconnect tokens never leave the
 * snapshot. `youAreHost` is true only when the recipient is the host member.
 */
export function projectLobby(lobby: LobbySnapshot, recipientId: string): Extract<ServerMessage, { t: 'lobby' }> {
  return {
    t: 'lobby',
    roomCode: lobby.roomCode,
    players: lobby.members.map((member) => ({
      id: member.id,
      name: member.name,
      isHost: member.isHost,
      connected: member.connected,
    })),
    config: copyConfig(lobby.config),
    youAreHost: lobby.members.some((member) => member.id === recipientId && member.isHost),
    llmMode: lobby.llmMode,
    models: lobby.models.map((model) => ({ id: model.id, label: model.label })),
    phase: lobby.phase,
  };
}

/**
 * The welcome frame for one member (CON-EVT-02). It carries that member's own reconnect token
 * and no other member's data. Throws RangeError when no member has the id.
 */
export function buildWelcome(lobby: LobbySnapshot, memberId: string): Extract<ServerMessage, { t: 'welcome' }> {
  const member = lobby.members.find((entry) => entry.id === memberId);
  if (member === undefined) {
    throw new RangeError(`no lobby member with id ${memberId}`);
  }
  return {
    t: 'welcome',
    playerId: member.id,
    roomCode: lobby.roomCode,
    reconnectToken: member.reconnectToken,
  };
}

/**
 * The reveal frame for a spoken message (CON-EVT-03, CON-RES-04). It shares projectReveal with the
 * public state, so `pointAt` is null and `text` is null for a blocked or passed message. The key
 * `challengeTo` is set only when the input has it.
 */
export function buildReveal(input: RevealInput): Extract<ServerMessage, { t: 'reveal' }> {
  const reveal: Reveal = {
    seat: input.seat,
    text: input.text,
    blocked: input.blocked,
    passed: input.passed,
    pointAt: null,
    at: input.at,
  };
  if (input.challengeTo !== undefined) {
    reveal.challengeTo = input.challengeTo;
  }
  return { t: 'reveal', reveal: projectReveal(reveal) };
}

/**
 * The daytime gesture frame (CON-EVT-04, CON-RES-04). Only `thumbs_up` and `thumbs_down` pass.
 * Any other value, including `point`, a non-string, or a missing kind, throws RangeError.
 * `targetSeat` is always null in the output, whatever the caller passes.
 */
export function buildDayGesture(input: DayGestureInput): Extract<ServerMessage, { t: 'gesture' }> {
  if (typeof input.kind !== 'string' || !DAY_GESTURE_KINDS.includes(input.kind)) {
    throw new RangeError(`day gesture kind must be thumbs_up or thumbs_down, got ${String(input.kind)}`);
  }
  const gesture: Gesture = {
    fromSeat: input.fromSeat,
    kind: input.kind,
    targetSeat: null,
    at: input.at,
  };
  return { t: 'gesture', gesture };
}

/**
 * The human ids that receive a blackout signal from `fromSeat` (CON-EVT-05). They are the other
 * living human Infiltrators, in ascending seat order. The result is [] outside the blackout phase,
 * when the sender is not an Infiltrator seat, or when the seat does not exist. AI seats have no
 * humanId and are never included.
 */
export function blackoutSignalRecipients(snapshot: TableSnapshot, fromSeat: number): string[] {
  if (snapshot.phase !== 'blackout') {
    return [];
  }
  const sender = snapshot.seats.find((seat) => seat.seat === fromSeat);
  if (sender === undefined || sender.role !== 'infiltrator') {
    return [];
  }
  return seatsInSeatOrder(snapshot.seats)
    .filter((seat) => seat.seat !== fromSeat && seat.alive && seat.role === 'infiltrator')
    .flatMap((seat) => (seat.humanId === null ? [] : [seat.humanId]));
}

/**
 * The game_over frame (CON-EVT-06, CON-EVT-07). It exists only when the phase is game_over and a
 * winner is decided. Its winner and players come from the same helper as the public state.
 * Throws RangeError in every other case, so no disclosure happens before game over.
 */
export function buildGameOver(snapshot: TableSnapshot): Extract<ServerMessage, { t: 'game_over' }> {
  const disclosure = gameOverDisclosure(snapshot);
  if (disclosure.winner === null) {
    throw new RangeError('game_over needs phase game_over and a decided winner');
  }
  return { t: 'game_over', winner: disclosure.winner, players: disclosure.finalPlayers };
}
