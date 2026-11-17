/**
 * Authorized_Observation oracle and observation-preserving pair generators (CON-PUB-10,
 * CON-PRIV-10, CON-TEST-04, CON-TEST-07). TEST ONLY.
 *
 * ORACLE. publicObservation and privateObservation are written from build/04-protocol-and-state.md
 * sections 4 and 5 and the phase gates of CON-PUB-02..06 and CON-PRIV-02..07 in
 * .kiro/specs/01-contracts/requirements.md. They read TableSnapshot fields directly. They never
 * import or call src/server/projection.ts, so a privacy test that compares projections against
 * these functions does not use the code under test as its own judge. The only import from the
 * protocol module is type-only.
 *
 * PAIR GENERATORS. Each takes a snapshot and a seed (mulberry32) and returns a second snapshot
 * that differs only in data the observation hides, or null when the generator does not apply to
 * that phase or recipient. Tests check each pair with the oracle above before they trust it.
 */
import type {
  AccusationResult,
  BlackoutSignal,
  FinalReveal,
  GameConfig,
  HandCount,
  Phase,
  Reveal,
  Role,
  StatusReport,
  Team,
  TableSnapshot,
  VoteResult,
} from '../../src/shared/protocol.js';
import { mulberry32 } from '../../src/shared/random.js';
import {
  TURN_PHRASES,
  randomPick,
  randomSubset,
  swapHiddenIdentity,
  withAccusationMarks,
  withBallots,
  withBlackoutPicks,
  withChallengeHands,
  withExaminations,
  withHolderChoice,
  withMastermind,
  withPendingText,
  withPowerTargets,
  withWinner,
} from './snapshots.js';

// ---------------------------------------------------------------------------
// Oracle: Authorized_Observation
// ---------------------------------------------------------------------------

export interface PublicPlayerObservation {
  seat: number;
  codename: string;
  look: { color: string; skin: string };
  alive: boolean;
  eliminatedBy: 'blackout' | 'vote' | null;
}

export interface PublicObservation {
  roomCode: string;
  phase: Phase;
  dayNumber: number;
  statusReportsRemaining: number;
  config: GameConfig;
  phaseEndsAt: number | null;
  discussionRound: number;
  latestStatusReport: StatusReport | null;
  /** Every seat in seat order. Roles and kinds are absent (revealed only in gameOver). */
  players: PublicPlayerObservation[];
  statusVote: { hands: number[]; eligible: number; required: number; resolved: boolean; approved: boolean | null } | null;
  blackoutRound: number;
  currentSpeakerSeat: number | null;
  turnEndsAt: number | null;
  upcomingSpeakers: number[];
  lastReveal: Reveal | null;
  reviewing: boolean;
  icebreaker: { question: string | null } | null;
  challengesUsed: number[];
  challenge: { stage: 'call' | 'grant' | 'speaking'; holderSeat: number; hands: number[]; challengerSeat: number | null; endsAt: number } | null;
  voteCandidateSeat: number | null;
  hands: HandCount[];
  handsUp: boolean;
  accusationsRevealed: boolean;
  suspects: number[];
  accusationResult: AccusationResult | null;
  voteResult: VoteResult | null;
  /** Game-over disclosure. Non-null only when the phase is game_over. */
  gameOver: {
    winner: Team | null;
    roles: { seat: number; role: Role }[];
    finalPlayers: FinalReveal[];
  } | null;
}

export interface OwnObservation {
  seat: number;
  role: Role;
  partnerCount: number;
  isMastermind: boolean;
  blackoutPartners: number[];
  blackoutMastermindSeat: number | null;
  blackoutSignals: { fromSeat: number; targetSeat: number | null; at: number }[];
  examinations: { seat: number; team: 'infiltrator' | 'hunter'; blackout: number }[];
  submitted: boolean;
  sentText: string | null;
  yourAccusations: number[];
  yourVote: number | null;
  statusVoteRaised: boolean;
  blackoutTarget: number | null;
  challengeRaised: boolean;
  challengeChoice: number | 'keep' | null;
  canAct: boolean;
}

export interface PrivateObservation {
  public: PublicObservation;
  /** Null when the human has no seat. */
  own: OwnObservation | null;
}

const sortNumbers = (values: readonly number[]): number[] => [...values].sort((a, b) => a - b);

/**
 * The public view of the latest reveal (CON-RES-04, CON-SRV-03). `pointAt` is always null. `text`
 * is null when the Narrator struck the message (`blocked`) or nothing was sent (`passed`).
 */
function publicReveal(reveal: Reveal): Reveal {
  const hidden = reveal.blocked || reveal.passed;
  return { ...reveal, pointAt: null, text: hidden ? null : reveal.text };
}

function seatsInOrder(snapshot: TableSnapshot): TableSnapshot['seats'] {
  return [...snapshot.seats].sort((a, b) => a.seat - b.seat);
}

/** The public Authorized_Observation of a snapshot (CON-PUB-02..08, build/04 section 4). */
export function publicObservation(snapshot: TableSnapshot): PublicObservation {
  const phase = snapshot.phase;
  const speaking = phase === 'day_discussion' || phase === 'day_trial';
  const challenge = snapshot.challenge;
  const suspectsShown =
    (phase === 'day_accuse' && snapshot.accusationsRevealed) ||
    phase === 'day_trial' ||
    phase === 'day_vote' ||
    phase === 'day_result';
  const accusationShown =
    phase === 'day_discussion' ||
    (phase === 'day_accuse' && snapshot.accusationsRevealed) ||
    phase === 'day_trial' ||
    phase === 'day_vote' ||
    phase === 'day_result' ||
    phase === 'game_over';
  const sorted = seatsInOrder(snapshot);
  const result = snapshot.accusationResult;
  return {
    roomCode: snapshot.roomCode,
    phase,
    dayNumber: snapshot.dayNumber,
    statusReportsRemaining: snapshot.statusReportsRemaining,
    config: structuredClone(snapshot.config),
    phaseEndsAt: snapshot.phaseEndsAt,
    discussionRound: snapshot.discussionRound,
    latestStatusReport: snapshot.latestStatusReport ? { ...snapshot.latestStatusReport } : null,
    players: sorted.map((s) => ({
      seat: s.seat,
      codename: s.codename,
      look: { ...s.look },
      alive: s.alive,
      eliminatedBy: s.eliminatedBy,
    })),
    statusVote:
      phase === 'day_status_vote' && snapshot.statusVote
        ? {
            hands: sortNumbers(snapshot.statusVote.raisedSeats),
            eligible: snapshot.statusVote.eligible,
            required: snapshot.statusVote.required,
            resolved: snapshot.statusVote.resolved,
            approved: snapshot.statusVote.approved,
          }
        : null,
    blackoutRound: phase === 'blackout' ? snapshot.blackoutRound : 0,
    currentSpeakerSeat: speaking && snapshot.turn ? snapshot.turn.speakerSeat : null,
    turnEndsAt: speaking && snapshot.turn ? snapshot.turn.endsAt : null,
    upcomingSpeakers: speaking ? [...snapshot.upcomingSpeakers] : [],
    lastReveal: speaking && snapshot.lastReveal ? publicReveal(snapshot.lastReveal) : null,
    reviewing: speaking ? snapshot.reviewing : false,
    icebreaker: phase === 'day_discussion' && snapshot.icebreaker ? { ...snapshot.icebreaker } : null,
    challengesUsed: phase === 'day_discussion' ? sortNumbers(snapshot.challengesUsed) : [],
    challenge:
      phase === 'day_discussion' && challenge
        ? {
            stage: challenge.stage,
            holderSeat: challenge.holderSeat,
            hands: challenge.stage === 'call' ? [] : sortNumbers(challenge.raisedSeats),
            challengerSeat: challenge.challengerSeat,
            endsAt: challenge.endsAt,
          }
        : null,
    voteCandidateSeat: phase === 'day_vote' ? snapshot.vote.candidateSeat : null,
    hands:
      phase === 'day_vote' || phase === 'day_result'
        ? snapshot.vote.hands.map((h) => ({ seat: h.seat, voters: sortNumbers(h.voters) }))
        : [],
    handsUp: phase === 'day_vote' ? snapshot.vote.handsUp : false,
    accusationsRevealed: phase === 'day_accuse' ? snapshot.accusationsRevealed : false,
    suspects: suspectsShown ? sortNumbers(snapshot.suspects) : [],
    accusationResult:
      accusationShown && result
        ? {
            tallies: result.tallies.map((t) => ({
              seat: t.seat,
              accusers: [...t.accusers],
              eligible: t.eligible,
              onTrial: t.onTrial,
            })),
            suspects: [...result.suspects],
          }
        : null,
    voteResult:
      (phase === 'day_result' || phase === 'game_over') && snapshot.vote.result
        ? {
            votes: snapshot.vote.result.votes.map((v) => ({ ...v })),
            eliminatedSeat: snapshot.vote.result.eliminatedSeat,
            tie: snapshot.vote.result.tie,
          }
        : null,
    gameOver:
      phase === 'game_over'
        ? {
            winner: snapshot.winner,
            roles: snapshot.seats.map((s) => ({ seat: s.seat, role: s.role })),
            finalPlayers: snapshot.seats.map((s) => ({
              seat: s.seat,
              codename: s.codename,
              role: s.role,
              isAI: s.isAI,
              alive: s.alive,
            })),
          }
        : null,
  };
}

function livingInfiltratorSeatsExcept(snapshot: TableSnapshot, except: number): number[] {
  return snapshot.seats
    .filter((s) => s.alive && s.role === 'infiltrator' && s.seat !== except)
    .map((s) => s.seat)
    .sort((a, b) => a - b);
}

/** The private Authorized_Observation of one human (CON-PRIV-02..07, build/04 section 5). */
export function privateObservation(snapshot: TableSnapshot, humanId: string): PrivateObservation {
  const publicPart = publicObservation(snapshot);
  const me = snapshot.seats.find((s) => s.humanId !== null && s.humanId === humanId);
  if (!me) {
    return { public: publicPart, own: null };
  }
  const r = me.seat;
  const phase = snapshot.phase;
  const infiltrator = me.role === 'infiltrator';
  const blackout = phase === 'blackout';
  const shared = infiltrator && blackout;
  const partners = livingInfiltratorSeatsExcept(snapshot, r);
  const ownPick = snapshot.blackoutPicks.find((p) => p.fromSeat === r);
  const ownPower = snapshot.powerTargets.find((e) => e.seat === r);
  const turn = snapshot.turn;
  const speakingNow = (phase === 'day_discussion' || phase === 'day_trial') && turn !== null && turn.speakerSeat === r;
  const challenge = snapshot.challenge;
  const canActPhase =
    phase === 'day_discussion' ||
    phase === 'day_accuse' ||
    phase === 'day_trial' ||
    phase === 'day_vote' ||
    (phase === 'day_status_vote' && snapshot.statusVote !== null && snapshot.statusVote.open) ||
    (blackout && me.role !== 'hunter');
  const ownBlackoutTarget = blackout
    ? infiltrator
      ? (ownPick ? ownPick.targetSeat : null)
      : (ownPower ? ownPower.targetSeat : null)
    : null;
  const signals: BlackoutSignal[] = shared
    ? snapshot.blackoutPicks
        .filter((p) => partners.includes(p.fromSeat))
        .map((p) => ({ fromSeat: p.fromSeat, targetSeat: p.targetSeat, at: p.at }))
    : [];
  return {
    public: publicPart,
    own: {
      seat: r,
      role: me.role,
      partnerCount: infiltrator ? partners.length : 0,
      isMastermind: infiltrator && snapshot.mastermindSeat === r,
      blackoutPartners: shared ? partners : [],
      blackoutMastermindSeat: shared ? snapshot.mastermindSeat : null,
      blackoutSignals: signals,
      examinations:
        me.role === 'examiner'
          ? snapshot.examinations
              .filter((e) => e.examinerSeat === r)
              .map((e) => ({ seat: e.seat, team: e.team, blackout: e.blackout }))
          : [],
      submitted: speakingNow && turn !== null && (turn.sentText ?? null) !== null,
      sentText: speakingNow && turn !== null ? (turn.sentText ?? null) : null,
      yourAccusations:
        phase === 'day_accuse'
          ? sortNumbers(snapshot.accusationMarks.filter((m) => m.accuserSeat === r).map((m) => m.targetSeat))
          : [],
      yourVote:
        phase === 'day_vote' || phase === 'day_result'
          ? (snapshot.vote.ballots.find((b) => b.voterSeat === r)?.targetSeat ?? null)
          : null,
      statusVoteRaised:
        phase === 'day_status_vote' && snapshot.statusVote !== null && snapshot.statusVote.raisedSeats.includes(r),
      blackoutTarget: ownBlackoutTarget,
      challengeRaised:
        phase === 'day_discussion' &&
        (snapshot.earlyChallengeHands.includes(r) ||
          (challenge !== null &&
            (challenge.stage === 'call' || challenge.stage === 'grant') &&
            challenge.raisedSeats.includes(r))),
      challengeChoice:
        phase === 'day_discussion' && challenge !== null && challenge.stage === 'grant' && challenge.holderSeat === r
          ? challenge.holderChoice
          : null,
      canAct: me.alive && canActPhase,
    },
  };
}

// ---------------------------------------------------------------------------
// Pair generators
// ---------------------------------------------------------------------------

export type PublicPairGenerator = (snapshot: TableSnapshot, seed: number) => TableSnapshot | null;
export type PrivatePairGenerator = (snapshot: TableSnapshot, humanId: string, seed: number) => TableSnapshot | null;

function livingSeats(snapshot: TableSnapshot): number[] {
  return snapshot.seats
    .filter((s) => s.alive)
    .map((s) => s.seat)
    .sort((a, b) => a - b);
}

function livingInfiltrators(snapshot: TableSnapshot): number[] {
  return snapshot.seats
    .filter((s) => s.alive && s.role === 'infiltrator')
    .map((s) => s.seat)
    .sort((a, b) => a - b);
}

/** Targets a seat may pick: no target, or any living seat other than itself. */
function targetChoices(living: readonly number[], except: number): (number | null)[] {
  return [null, ...living.filter((s) => s !== except)];
}

function teamOfRole(role: Role): 'infiltrator' | 'hunter' {
  return role === 'infiltrator' ? 'infiltrator' : 'hunter';
}

function seatOfHuman(snapshot: TableSnapshot, humanId: string): number | null {
  const found = snapshot.seats.find((s) => s.humanId !== null && s.humanId === humanId);
  return found ? found.seat : null;
}

/** Same-team seat pairs, skipping the seats in `skip`. */
function sameTeamPairs(snapshot: TableSnapshot, skip: ReadonlySet<number>): [number, number][] {
  const pairs: [number, number][] = [];
  for (const a of snapshot.seats) {
    for (const b of snapshot.seats) {
      if (
        a.seat < b.seat &&
        !skip.has(a.seat) &&
        !skip.has(b.seat) &&
        teamOfRole(a.role) === teamOfRole(b.role)
      ) {
        pairs.push([a.seat, b.seat]);
      }
    }
  }
  return pairs;
}

/** Public-facing generators. Each preserves publicObservation at every phase where it applies. */
export const PUBLIC_PAIR_GENERATORS: Readonly<Record<string, PublicPairGenerator>> = {
  'accusation marks before the reveal': (s, seed) => {
    if (s.phase !== 'day_accuse' || s.accusationsRevealed) return null;
    const rng = mulberry32(seed);
    const living = livingSeats(s);
    if (living.length < 2) return null;
    return withAccusationMarks(
      s,
      living.map((accuserSeat) => ({
        accuserSeat,
        targetSeat: randomPick(rng, living.filter((x) => x !== accuserSeat)),
      })),
    );
  },

  'ballots before the vote result exists': (s, seed) => {
    if (s.phase !== 'day_vote' || s.vote.result !== null) return null;
    const rng = mulberry32(seed);
    const living = livingSeats(s);
    if (living.length === 0) return null;
    const choices: (number | null)[] = [null, ...living];
    return withBallots(
      s,
      living.map((voterSeat) => ({ voterSeat, targetSeat: randomPick(rng, choices) })),
    );
  },

  'blackout picks': (s, seed) => {
    if (s.phase !== 'blackout' || s.blackoutPicks.length === 0) return null;
    const rng = mulberry32(seed);
    const living = livingSeats(s);
    return withBlackoutPicks(
      s,
      s.blackoutPicks.map((p) => ({
        fromSeat: p.fromSeat,
        targetSeat: randomPick(rng, targetChoices(living, p.fromSeat)),
      })),
    );
  },

  'power targets': (s, seed) => {
    if (s.powerTargets.length === 0) return null;
    const rng = mulberry32(seed);
    const living = livingSeats(s);
    return withPowerTargets(
      s,
      s.powerTargets.map((e) => ({
        seat: e.seat,
        targetSeat: randomPick(rng, targetChoices(living, e.seat)),
      })),
    );
  },

  'Mastermind seat among living Infiltrators': (s, seed) => {
    if (s.mastermindSeat === null) return null;
    const current = s.mastermindSeat;
    const others = livingInfiltrators(s).filter((x) => x !== current);
    if (others.length === 0) return null;
    return withMastermind(s, randomPick(mulberry32(seed), others));
  },

  'pending text of the speaker': (s, seed) => {
    if (s.turn === null) return null;
    const current = s.turn.pendingText;
    const options = TURN_PHRASES.filter((t) => t !== current);
    return withPendingText(s, randomPick(mulberry32(seed), options));
  },

  'call-stage challenge hands': (s, seed) => {
    if (s.challenge === null || s.challenge.stage !== 'call') return null;
    const rng = mulberry32(seed);
    const holder = s.challenge.holderSeat;
    const others = livingSeats(s).filter((x) => x !== holder);
    return withChallengeHands(
      s,
      randomSubset(rng, others),
      randomSubset(rng, others),
    );
  },

  'holder grant choice': (s, seed) => {
    if (s.challenge === null) return null;
    const rng = mulberry32(seed);
    const holder = s.challenge.holderSeat;
    const current = s.challenge.holderChoice;
    const choices: (number | 'keep' | null)[] = [null, 'keep', ...livingSeats(s).filter((x) => x !== holder)];
    return withHolderChoice(s, randomPick(rng, choices.filter((c) => c !== current)));
  },

  'decided winner before game over': (s, seed) => {
    if (s.phase === 'game_over') return null;
    const current = s.winner;
    const options: Team[] = ['hunter', 'infiltrator'];
    return withWinner(s, randomPick(mulberry32(seed), options.filter((t) => t !== current)));
  },

  'hidden identity of two same-team seats': (s, seed) => {
    if (s.phase === 'game_over') return null;
    const pairs = sameTeamPairs(s, new Set<number>());
    if (pairs.length === 0) return null;
    const [a, b] = randomPick(mulberry32(seed), pairs);
    return swapHiddenIdentity(s, a, b);
  },
};

/**
 * Recipient-facing generators. Each preserves privateObservation for the human `humanId` and
 * publicObservation, and changes only data that human may not observe.
 */
export const PRIVATE_PAIR_GENERATORS: Readonly<Record<string, PrivatePairGenerator>> = {
  "other seats' marks before the reveal": (s, humanId, seed) => {
    const r = seatOfHuman(s, humanId);
    if (r === null || s.phase !== 'day_accuse' || s.accusationsRevealed) return null;
    const rng = mulberry32(seed);
    const living = livingSeats(s);
    const others = living.filter((a) => a !== r);
    if (others.length === 0) return null;
    const own = s.accusationMarks.filter((m) => m.accuserSeat === r);
    return withAccusationMarks(s, [
      ...own,
      ...others.map((accuserSeat) => ({
        accuserSeat,
        targetSeat: randomPick(rng, living.filter((x) => x !== accuserSeat)),
      })),
    ]);
  },

  "other voters' ballots": (s, humanId, seed) => {
    const r = seatOfHuman(s, humanId);
    if (r === null || s.phase !== 'day_vote' || s.vote.result !== null) return null;
    const rng = mulberry32(seed);
    const living = livingSeats(s);
    const others = living.filter((x) => x !== r);
    if (others.length === 0) return null;
    const choices: (number | null)[] = [null, ...living];
    const own = s.vote.ballots.filter((b) => b.voterSeat === r);
    return withBallots(s, [
      ...own,
      ...others.map((voterSeat) => ({ voterSeat, targetSeat: randomPick(rng, choices) })),
    ]);
  },

  'blackout picks the recipient cannot see': (s, humanId, seed) => {
    const r = seatOfHuman(s, humanId);
    if (r === null || (s.phase !== 'blackout' && s.phase !== 'lights_on')) return null;
    const amInfiltrator = s.seats[r]?.role === 'infiltrator';
    const isShared = (fromSeat: number): boolean =>
      s.phase === 'blackout' &&
      amInfiltrator &&
      s.seats[fromSeat] !== undefined &&
      s.seats[fromSeat]?.alive === true &&
      s.seats[fromSeat]?.role === 'infiltrator' &&
      fromSeat !== r;
    const visible = (fromSeat: number): boolean =>
      isShared(fromSeat) || (s.phase === 'blackout' && fromSeat === r);
    if (!s.blackoutPicks.some((p) => !visible(p.fromSeat))) return null;
    const rng = mulberry32(seed);
    const living = livingSeats(s);
    return withBlackoutPicks(
      s,
      s.blackoutPicks.map((p) =>
        visible(p.fromSeat)
          ? { fromSeat: p.fromSeat, targetSeat: p.targetSeat }
          : { fromSeat: p.fromSeat, targetSeat: randomPick(rng, targetChoices(living, p.fromSeat)) },
      ),
    );
  },

  "other seats' power targets": (s, humanId, seed) => {
    const r = seatOfHuman(s, humanId);
    if (r === null || !s.powerTargets.some((e) => e.seat !== r)) return null;
    const rng = mulberry32(seed);
    const living = livingSeats(s);
    return withPowerTargets(
      s,
      s.powerTargets.map((e) =>
        e.seat === r
          ? { seat: e.seat, targetSeat: e.targetSeat }
          : { seat: e.seat, targetSeat: randomPick(rng, targetChoices(living, e.seat)) },
      ),
    );
  },

  "other speakers' pending text": (s, humanId, seed) => {
    const r = seatOfHuman(s, humanId);
    if (r === null || s.turn === null || s.turn.speakerSeat === r) return null;
    const current = s.turn.pendingText;
    return withPendingText(s, randomPick(mulberry32(seed), TURN_PHRASES.filter((t) => t !== current)));
  },

  "other seats' call-stage challenge hands": (s, humanId, seed) => {
    const r = seatOfHuman(s, humanId);
    if (r === null || s.challenge === null || s.challenge.stage !== 'call') return null;
    const holder = s.challenge.holderSeat;
    const others = livingSeats(s).filter((x) => x !== r && x !== holder);
    if (others.length === 0) return null;
    const rng = mulberry32(seed);
    const mineRaised = s.challenge.raisedSeats.includes(r);
    const mineEarly = s.earlyChallengeHands.includes(r);
    const raised = [...randomSubset(rng, others), ...(mineRaised ? [r] : [])].sort((a, b) => a - b);
    const early = [...randomSubset(rng, others), ...(mineEarly ? [r] : [])].sort((a, b) => a - b);
    return withChallengeHands(s, raised, early);
  },

  "holder's grant choice when the recipient is not the holder": (s, humanId, seed) => {
    const r = seatOfHuman(s, humanId);
    if (r === null || s.challenge === null || s.challenge.holderSeat === r) return null;
    const holder = s.challenge.holderSeat;
    const current = s.challenge.holderChoice;
    const choices: (number | 'keep' | null)[] = [null, 'keep', ...livingSeats(s).filter((x) => x !== holder)];
    return withHolderChoice(s, randomPick(mulberry32(seed), choices.filter((c) => c !== current)));
  },

  "other examiner's results": (s, humanId, seed) => {
    const r = seatOfHuman(s, humanId);
    if (r === null || s.examinations.length === 0 || s.seats[r]?.role === 'examiner') return null;
    const rng = mulberry32(seed);
    const living = livingSeats(s);
    const candidatesFor = (e: { examinerSeat: number; seat: number }): number[] =>
      living.filter((x) => x !== e.examinerSeat && x !== e.seat);
    if (s.examinations.some((e) => candidatesFor(e).length === 0)) return null;
    const rewritten = s.examinations.map((e) => {
      const seat = randomPick(rng, candidatesFor(e));
      const role = s.seats[seat]?.role ?? 'hunter';
      return { examinerSeat: e.examinerSeat, seat, team: teamOfRole(role), blackout: e.blackout };
    });
    return withExaminations(s, rewritten);
  },

  'identities of two other same-team seats': (s, humanId, seed) => {
    const r = seatOfHuman(s, humanId);
    if (r === null || s.phase === 'game_over') return null;
    const pairs = sameTeamPairs(s, new Set<number>([r]));
    if (pairs.length === 0) return null;
    const [a, b] = randomPick(mulberry32(seed), pairs);
    return swapHiddenIdentity(s, a, b);
  },

  'Mastermind seat outside the blackout': (s, humanId, seed) => {
    const r = seatOfHuman(s, humanId);
    if (r === null || s.phase === 'blackout' || s.mastermindSeat === null || s.mastermindSeat === r) return null;
    const current = s.mastermindSeat;
    const candidates = livingInfiltrators(s).filter((x) => x !== r && x !== current);
    if (candidates.length === 0) return null;
    return withMastermind(s, randomPick(mulberry32(seed), candidates));
  },
};
