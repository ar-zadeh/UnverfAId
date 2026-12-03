// Brain_Contract: the AI seat interface, its contexts and results, the decision
// schemas (05 section 4), and the fallback values. Server-only.
// Source: build/05-ai-players-and-prompts.md sections 3, 4, 7; design 01-contracts.
// Imports: zod and src/shared/protocol.ts only. Never import from src/client or tests.

import { z } from 'zod';
import type { GameConfig, InfiltratorSide, Phase, Role } from '../../shared/protocol.js';

// ---------------------------------------------------------------------------
// Persona and identity (05 section 7)
// ---------------------------------------------------------------------------

/** Typing habits, as chances per message or per word. There are no case habits: every message is lowercase (build/19). */
export interface TypingHabits {
  shorthand: number;
  typos: number;
  dropsWords: number;
  dropsLastDot: number;
  stopsEarly: number;
  silence: number;
  cutOff: number;
}

export interface Persona {
  vibe: string;
  style: string;
  typing: TypingHabits;
}

export interface BrainIdentity {
  seat: number;
  codename: string;
  role: Role;
  persona: Persona;
}

export interface TableInfo {
  playerCount: number;
  aiCount: number;
  humanCount: number;
  infiltratorSide: InfiltratorSide;
  hasGuardian: boolean;
  hasExaminer: boolean;
}

// ---------------------------------------------------------------------------
// Contexts (05 section 3)
// ---------------------------------------------------------------------------

export interface BaseContext {
  transcript: string;
  living: string[];
  allies: string[];
  day: number;
  signal: AbortSignal;
}

export interface SpeakContext extends BaseContext {
  round: number;
  totalRounds: number;
  maxChars: number;
  defending?: boolean;
  suspects?: string[];
  icebreaker?: string;
  challenge?: { to: string; message: string };
  /**
   * The latest messages other players said, oldest first, at most 8 (build/19): shown messages only,
   * from any day or phase, never struck or silent turns and never the speaker's own. Public information.
   */
  othersLines?: { name: string; text: string }[];
  /**
   * The message that appeared just as this turn began (build/20): the latest reveal, if it showed a message from another
   * seat at most 2 s before the turn opened. `namesYou` is true when its text names this seat. Public information.
   */
  justShown?: { name: string; text: string; namesYou: boolean };
}

export interface CandidatesContext extends BaseContext {
  candidates: string[];
}

export interface BlackoutSignalContext extends BaseContext {
  blackout: number;
  round: number;
  totalRounds: number;
  candidates: string[];
  signals: { from: string; target: string | null }[];
  mastermind: string | null;
  deciding: boolean;
}

export interface ChooseContext extends BaseContext {
  blackout: number;
  purpose: 'protect' | 'examine';
  candidates: string[];
}

export interface StatusVoteContext extends BaseContext {
  reportsRemaining: number;
  required: number;
}

export interface ReactContext extends BaseContext {
  phase: Phase;
  speaker: string;
  message: string;
}

export interface ChallengeContext extends BaseContext {
  speaker: string;
  message: string;
  seconds: number;
}

export interface GrantContext extends BaseContext {
  message: string;
  hands: string[];
}

// ---------------------------------------------------------------------------
// Brain interface (05 section 3)
// ---------------------------------------------------------------------------

export interface Brain {
  speak(ctx: SpeakContext, budgetMs: number): Promise<{ text: string | null }>;
  accuse(ctx: CandidatesContext, budgetMs: number): Promise<string[]>;
  vote(ctx: CandidatesContext, budgetMs: number): Promise<string | null>;
  blackoutSignal(ctx: BlackoutSignalContext, budgetMs: number): Promise<{ target: string | null }>;
  choose(ctx: ChooseContext, budgetMs: number): Promise<string | null>;
  statusVote?(ctx: StatusVoteContext, budgetMs: number): Promise<boolean>;
  react?(ctx: ReactContext, budgetMs: number): Promise<{ kind: 'thumbs_up' | 'thumbs_down' } | null>;
  challenge?(ctx: ChallengeContext, budgetMs: number): Promise<boolean>;
  grant?(ctx: GrantContext, budgetMs: number): Promise<{ to: string | null } | null>;
}

export type BrainFactory = (
  identity: BrainIdentity,
  config: GameConfig,
  table: TableInfo,
  model: string | null,
) => Brain;

export const BRAIN_METHODS = [
  'speak',
  'accuse',
  'vote',
  'statusVote',
  'blackoutSignal',
  'choose',
  'react',
  'challenge',
  'grant',
] as const;
export type BrainMethod = (typeof BRAIN_METHODS)[number];

export const OPTIONAL_BRAIN_METHODS = ['statusVote', 'react', 'challenge', 'grant'] as const;

// ---------------------------------------------------------------------------
// Decision schemas (05 section 4). Closed objects, every field required.
// ---------------------------------------------------------------------------

export const SpeakTurnSchema = z.strictObject({
  notes: z.string(),
  message: z.string(),
});

export const VoteDecisionSchema = z.strictObject({
  notes: z.string(),
  vote: z.string(),
});

export const BlackoutTargetSchema = z.strictObject({
  notes: z.string(),
  target: z.string(),
});

export const AccusationsSchema = z.strictObject({
  notes: z.string(),
  accuse: z.array(z.string()),
});

export const StatusVoteDecisionSchema = z.strictObject({
  notes: z.string(),
  raise: z.boolean(),
});

export const DayReactionSchema = z.strictObject({
  notes: z.string(),
  action: z.enum(['none', 'thumbs_up', 'thumbs_down']),
});

export const ChallengeRequestSchema = z.strictObject({
  notes: z.string(),
  action: z.enum(['challenge', 'pass']),
});

export const ChallengeGrantSchema = z.strictObject({
  notes: z.string(),
  give_floor_to: z.string(),
});

/**
 * The ice breaker answer (build/19): the model offers several answers and the game picks one. No
 * minItems or maxItems in the JSON schema, because some providers' strict mode rejects them.
 */
export const IcebreakerAnswersSchema = z.strictObject({
  notes: z.string(),
  answers: z.array(z.string()),
});

export const DECISION_SCHEMAS = {
  speak_turn: SpeakTurnSchema,
  icebreaker_answers: IcebreakerAnswersSchema,
  vote: VoteDecisionSchema,
  blackout_target: BlackoutTargetSchema,
  accusations: AccusationsSchema,
  status_vote: StatusVoteDecisionSchema,
  day_reaction: DayReactionSchema,
  challenge_request: ChallengeRequestSchema,
  challenge_grant: ChallengeGrantSchema,
} as const;

export const DECISION_NAMES = Object.freeze([
  'speak_turn',
  'icebreaker_answers',
  'vote',
  'blackout_target',
  'accusations',
  'status_vote',
  'day_reaction',
  'challenge_request',
  'challenge_grant',
] as const);
export type DecisionName = (typeof DECISION_NAMES)[number];

/** Recursively freezes a plain JSON-like value and returns it with its type. */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
}

/** JSON Schema derived from each decision schema, computed once and frozen. */
export const DECISION_JSON_SCHEMAS: Readonly<Record<DecisionName, Record<string, unknown>>> =
  deepFreeze({
    speak_turn: z.toJSONSchema(SpeakTurnSchema),
    icebreaker_answers: z.toJSONSchema(IcebreakerAnswersSchema),
    vote: z.toJSONSchema(VoteDecisionSchema),
    blackout_target: z.toJSONSchema(BlackoutTargetSchema),
    accusations: z.toJSONSchema(AccusationsSchema),
    status_vote: z.toJSONSchema(StatusVoteDecisionSchema),
    day_reaction: z.toJSONSchema(DayReactionSchema),
    challenge_request: z.toJSONSchema(ChallengeRequestSchema),
    challenge_grant: z.toJSONSchema(ChallengeGrantSchema),
  }) as Readonly<Record<DecisionName, Record<string, unknown>>>;

// ---------------------------------------------------------------------------
// Fallbacks: the value used when a decision is late, refused, or malformed.
// ---------------------------------------------------------------------------

export const BRAIN_FALLBACKS: {
  readonly [M in BrainMethod]: Awaited<ReturnType<Required<Brain>[M]>>;
} = deepFreeze({
  speak: { text: null },
  accuse: [],
  vote: null,
  statusVote: false,
  blackoutSignal: { target: null },
  choose: null,
  react: null,
  challenge: false,
  grant: null,
});

// ---------------------------------------------------------------------------
// Candidate matching (05 section 1, item 7)
// ---------------------------------------------------------------------------

/**
 * Returns the candidate whose codename equals the trimmed name, compared
 * case-insensitively. The candidate is returned as listed. Partial matches,
 * empty or whitespace-only names, and non-string values give `null`.
 */
export function matchCandidateName(name: unknown, candidates: readonly string[]): string | null {
  if (typeof name !== 'string') {
    return null;
  }
  const wanted = name.trim().toLowerCase();
  if (wanted === '') {
    return null;
  }
  for (const candidate of candidates) {
    if (candidate.toLowerCase() === wanted) {
      return candidate;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Screening_Contract (task 7.3) is appended below this line.
// ---------------------------------------------------------------------------

/** One screening call. `message` is already cleaned; `living` lists the codenames still in play. */
export interface ScreenInput {
  message: string;
  speaker: string;
  living: string[];
  icebreaker?: string;
  signal: AbortSignal;
}

/** The screening result: allowed, or blocked with a reason shown to the table. */
export type ScreenVerdict = { allowed: true } | { allowed: false; reason: string };

/**
 * Narrator screening. A failed, late, invalid, or refused screening is mapped to a blocked
 * verdict with SCREENING_REASONS.unverified by the wrapper, not by this interface.
 */
export interface Moderator {
  screen(input: ScreenInput, budgetMs: number): Promise<ScreenVerdict>;
}

/** Strict decision schema `screen_verdict`: a closed object with both fields required. */
export const SCREEN_VERDICT_SCHEMA = z.strictObject({ allowed: z.boolean(), reason: z.string() });

/** JSON Schema of SCREEN_VERDICT_SCHEMA for providers, computed once and frozen. */
export const SCREEN_VERDICT_JSON_SCHEMA = deepFreeze(
  z.toJSONSchema(SCREEN_VERDICT_SCHEMA),
) as Readonly<Record<string, unknown>>;

/** System strike reasons, verbatim from build/03-game-rules.md section 18 and build/06 sections 4 and 1. */
export const SCREENING_REASONS = deepFreeze({
  unverified:
    'The Narrator could not verify this message before the deadline. Please try again on your next turn.',
  busy: 'The Narrator is busy and could not verify this message. Please try again on your next turn.',
  emptyReason: 'That breaks the rules of the table.',
  unavailable: 'Screening was unavailable.',
  noAudience: 'Nobody is watching.',
  replaced: 'Replaced by a newer message.',
} as const);

/**
 * Turns a validated `screen_verdict` into a ScreenVerdict. An allowed decision drops its reason.
 * A blocked decision with an empty or whitespace-only reason gets SCREENING_REASONS.emptyReason.
 * Any other blocked reason is returned exactly as given. Each call returns a new object.
 */
export function normalizeVerdict(decision: z.infer<typeof SCREEN_VERDICT_SCHEMA>): ScreenVerdict {
  if (decision.allowed) {
    return { allowed: true };
  }
  if (decision.reason.trim() === '') {
    return { allowed: false, reason: SCREENING_REASONS.emptyReason };
  }
  return { allowed: false, reason: decision.reason };
}
