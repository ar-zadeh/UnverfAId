// Schema_Module: strict Zod schemas for client messages and game settings.
// Source: build/04-protocol-and-state.md section 2 and the 01-contracts design.
// Every object schema is strict, so a key the schema does not list is refused, at every
// level including `config`. Schemas validate shape only. Reserved fields (`say.pointAt`,
// `gesture.targetSeat`) are validated here and discarded later by the Validator.
// This module imports only zod and ./protocol.js, reads no environment, and holds no
// mutable state.

import { z } from 'zod';
import {
  CLIENT_GESTURE_KINDS,
  CONFIG_LIMITS,
  GESTURE_KINDS,
  INFILTRATOR_SIDES,
  MAX_SEAT,
  NARRATION_KINDS,
  NOTICE_LEVELS,
  PHASES,
  ROLES,
  ROOM_CODE_PATTERN,
  TEAMS,
  type AccusationResult,
  type AccusationTally,
  type AiModelOption,
  type BlackoutSignal,
  type ChallengeState,
  type ClientMessage,
  type Examination,
  type FinalReveal,
  type Gesture,
  type GameConfig,
  type HandCount,
  type IcebreakerState,
  type LobbyPlayer,
  type Look,
  type PrivateState,
  type PublicPlayer,
  type PublicState,
  type Reveal,
  type ServerMessage,
  type StatusReport,
  type StatusVoteState,
  type VoteRecord,
  type VoteResult,
} from './protocol.js';

// ---------------------------------------------------------------------------
// Shared field schemas (CON-VAL-05, CON-VAL-06)
// ---------------------------------------------------------------------------

/**
 * A string of at most `max` UTF-16 code units (CON-VAL-06). Zod 4's string .max() counts
 * Unicode code points, so 100 emoji (200 code units) would pass it. This uses .length instead.
 */
function maxCodeUnits(max: number) {
  return z.string().refine((s) => s.length <= max, {
    message: `Must be at most ${max} UTF-16 code units.`,
  });
}

/** An integer seat from 0 to MAX_SEAT. Fractions, negatives, numeric strings and booleans are refused. */
export const SeatSchema = z.number().int().min(0).max(MAX_SEAT);

/** A seat or `null` (no target). */
export const NullableSeatSchema = SeatSchema.nullable();

/** Trimmed, upper-cased room code that matches ROOM_CODE_PATTERN. The output is normalized. */
const RoomCodeSchema = z
  .string()
  .transform((s) => s.trim().toUpperCase())
  .pipe(z.string().regex(ROOM_CODE_PATTERN));

// ---------------------------------------------------------------------------
// Game settings (CON-CFG-04, CON-VAL-07)
// ---------------------------------------------------------------------------

/** Every GameConfig field (18 keys). Ranges are not checked here; sanitizeConfig applies them. */
export const GameConfigSchema = z.strictObject({
  infiltratorSide: z.enum(INFILTRATOR_SIDES),
  humanCount: z.number(),
  aiCount: z.number(),
  turnSeconds: z.number(),
  discussionRounds: z.number(),
  accuseSeconds: z.number(),
  voteSeconds: z.number(),
  blackoutRoundSeconds: z.number(),
  blackoutRounds: z.number(),
  maxMessageChars: z.number(),
  enableGuardian: z.boolean(),
  enableExaminer: z.boolean(),
  startWithDay: z.boolean(),
  statusReports: z.boolean(),
  icebreaker: z.boolean(),
  challenges: z.boolean(),
  challengeSeconds: z.number(),
  aiModels: z
    .array(maxCodeUnits(CONFIG_LIMITS.aiModels.maxChars))
    .max(CONFIG_LIMITS.aiModels.maxEntries),
});

/** A strict partial GameConfig: any subset of the 18 keys, with the same field rules. */
export const GameConfigPartialSchema = z.strictObject({
  infiltratorSide: GameConfigSchema.shape.infiltratorSide.optional(),
  humanCount: GameConfigSchema.shape.humanCount.optional(),
  aiCount: GameConfigSchema.shape.aiCount.optional(),
  turnSeconds: GameConfigSchema.shape.turnSeconds.optional(),
  discussionRounds: GameConfigSchema.shape.discussionRounds.optional(),
  accuseSeconds: GameConfigSchema.shape.accuseSeconds.optional(),
  voteSeconds: GameConfigSchema.shape.voteSeconds.optional(),
  blackoutRoundSeconds: GameConfigSchema.shape.blackoutRoundSeconds.optional(),
  blackoutRounds: GameConfigSchema.shape.blackoutRounds.optional(),
  maxMessageChars: GameConfigSchema.shape.maxMessageChars.optional(),
  enableGuardian: GameConfigSchema.shape.enableGuardian.optional(),
  enableExaminer: GameConfigSchema.shape.enableExaminer.optional(),
  startWithDay: GameConfigSchema.shape.startWithDay.optional(),
  statusReports: GameConfigSchema.shape.statusReports.optional(),
  icebreaker: GameConfigSchema.shape.icebreaker.optional(),
  challenges: GameConfigSchema.shape.challenges.optional(),
  challengeSeconds: GameConfigSchema.shape.challengeSeconds.optional(),
  aiModels: GameConfigSchema.shape.aiModels.optional(),
});

// ---------------------------------------------------------------------------
// Client messages (CON-MOD-02, CON-VAL-06 to CON-VAL-08, CON-RES-03)
// One strict schema per `t`. Each must agree with its ClientMessage member (checked below).
// ---------------------------------------------------------------------------

export const CreateMessageSchema = z.strictObject({
  t: z.literal('create'),
  name: maxCodeUnits(100),
  playerId: z.uuid().optional(),
});

export const JoinMessageSchema = z.strictObject({
  t: z.literal('join'),
  roomCode: RoomCodeSchema,
  name: maxCodeUnits(100),
  playerId: z.uuid().optional(),
  reconnectToken: maxCodeUnits(128).optional(),
});

export const ConfigMessageSchema = z.strictObject({
  t: z.literal('config'),
  config: GameConfigPartialSchema,
});

export const StartMessageSchema = z.strictObject({
  t: z.literal('start'),
});

export const SayMessageSchema = z.strictObject({
  t: z.literal('say'),
  text: maxCodeUnits(4000),
  auto: z.boolean().optional(),
  /** Reserved (CON-RES-03): validated, then discarded by the Validator. */
  pointAt: NullableSeatSchema.optional(),
});

export const AccuseMessageSchema = z.strictObject({
  t: z.literal('accuse'),
  targetSeat: SeatSchema,
  accused: z.boolean(),
});

export const VoteMessageSchema = z.strictObject({
  t: z.literal('vote'),
  targetSeat: NullableSeatSchema,
});

export const StatusVoteMessageSchema = z.strictObject({
  t: z.literal('status_vote'),
  raised: z.boolean(),
});

export const BlackoutMessageSchema = z.strictObject({
  t: z.literal('blackout'),
  targetSeat: NullableSeatSchema,
});

export const GestureMessageSchema = z.strictObject({
  t: z.literal('gesture'),
  kind: z.enum(CLIENT_GESTURE_KINDS),
  /** Reserved (CON-RES-03): validated, then discarded by the Validator. */
  targetSeat: NullableSeatSchema.optional(),
});

export const ChallengeMessageSchema = z.strictObject({
  t: z.literal('challenge'),
  raised: z.boolean(),
});

export const GrantMessageSchema = z.strictObject({
  t: z.literal('grant'),
  seat: NullableSeatSchema,
});

export const AgainMessageSchema = z.strictObject({
  t: z.literal('again'),
});

export const EndGameMessageSchema = z.strictObject({
  t: z.literal('end_game'),
});

export const PingMessageSchema = z.strictObject({
  t: z.literal('ping'),
});

/** Discriminated union on `t`. Non-objects, missing `t` and unknown `t` values are refused. */
export const ClientMessageSchema = z.discriminatedUnion('t', [
  CreateMessageSchema,
  JoinMessageSchema,
  ConfigMessageSchema,
  StartMessageSchema,
  SayMessageSchema,
  AccuseMessageSchema,
  VoteMessageSchema,
  StatusVoteMessageSchema,
  BlackoutMessageSchema,
  GestureMessageSchema,
  ChallengeMessageSchema,
  GrantMessageSchema,
  AgainMessageSchema,
  EndGameMessageSchema,
  PingMessageSchema,
]);

// ---------------------------------------------------------------------------
// Compile-time agreement with protocol.ts (CON-MOD-02)
// Equal is true only when the two types are identical. Each Assert line fails to compile
// when a field, optionality, literal or nullability differs between a schema and its type.
// Type-only: nothing is emitted at runtime.
// ---------------------------------------------------------------------------

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
  ? true
  : false;
type Assert<T extends true> = T;

export type ClientSchemaTypeChecks = [
  Assert<Equal<z.output<typeof CreateMessageSchema>, Extract<ClientMessage, { t: 'create' }>>>,
  Assert<Equal<z.output<typeof JoinMessageSchema>, Extract<ClientMessage, { t: 'join' }>>>,
  Assert<Equal<z.output<typeof ConfigMessageSchema>, Extract<ClientMessage, { t: 'config' }>>>,
  Assert<Equal<z.output<typeof StartMessageSchema>, Extract<ClientMessage, { t: 'start' }>>>,
  Assert<Equal<z.output<typeof SayMessageSchema>, Extract<ClientMessage, { t: 'say' }>>>,
  Assert<Equal<z.output<typeof AccuseMessageSchema>, Extract<ClientMessage, { t: 'accuse' }>>>,
  Assert<Equal<z.output<typeof VoteMessageSchema>, Extract<ClientMessage, { t: 'vote' }>>>,
  Assert<
    Equal<z.output<typeof StatusVoteMessageSchema>, Extract<ClientMessage, { t: 'status_vote' }>>
  >,
  Assert<Equal<z.output<typeof BlackoutMessageSchema>, Extract<ClientMessage, { t: 'blackout' }>>>,
  Assert<Equal<z.output<typeof GestureMessageSchema>, Extract<ClientMessage, { t: 'gesture' }>>>,
  Assert<Equal<z.output<typeof ChallengeMessageSchema>, Extract<ClientMessage, { t: 'challenge' }>>>,
  Assert<Equal<z.output<typeof GrantMessageSchema>, Extract<ClientMessage, { t: 'grant' }>>>,
  Assert<Equal<z.output<typeof AgainMessageSchema>, Extract<ClientMessage, { t: 'again' }>>>,
  Assert<Equal<z.output<typeof EndGameMessageSchema>, Extract<ClientMessage, { t: 'end_game' }>>>,
  Assert<Equal<z.output<typeof PingMessageSchema>, Extract<ClientMessage, { t: 'ping' }>>>,
  Assert<Equal<z.output<typeof ClientMessageSchema>, ClientMessage>>,
  Assert<Equal<z.output<typeof GameConfigSchema>, GameConfig>>,
  Assert<Equal<z.output<typeof GameConfigPartialSchema>, Partial<GameConfig>>>,
];

// ---------------------------------------------------------------------------
// Server message and supporting schemas (CON-MOD-02, CON-SRV-01 to CON-SRV-05)
// Source: build/04-protocol-and-state.md sections 3 to 6. Every object is strict, so an
// unlisted key is refused at every depth. Enumerations come from protocol.ts arrays.
// Field types follow the 01-contracts design: seats are SeatSchema, counts are integers
// from 0, timestamps are numbers, and `welcome.playerId` and `LobbyPlayer.id` are UUIDs.
// ---------------------------------------------------------------------------

const CountSchema = z.number().int().min(0);
const TimestampSchema = z.number();
const NonEmptyStringSchema = z.string().min(1);
const RoomCodeStringSchema = z.string().regex(ROOM_CODE_PATTERN);
const SeatListSchema = z.array(SeatSchema);
const PhaseSchema = z.enum(PHASES);
const RoleSchema = z.enum(ROLES);
const TeamSchema = z.enum(TEAMS);
const NarrationKindSchema = z.enum(NARRATION_KINDS);
const NoticeLevelSchema = z.enum(NOTICE_LEVELS);
const GestureKindSchema = z.enum(GESTURE_KINDS);

/** A seat's name-marker colour and skin tone (build/04 section 6). */
export const LookSchema = z.strictObject({
  color: z.string(),
  skin: z.string(),
});

/**
 * A revealed message (CON-SRV-03). `pointAt` is reserved and must be null. `text` must be
 * null when the message was blocked or passed, because nothing was shown in those cases.
 */
export const RevealSchema = z
  .strictObject({
    seat: SeatSchema,
    text: z.string().nullable(),
    blocked: z.boolean(),
    passed: z.boolean(),
    pointAt: z.null(),
    at: TimestampSchema,
    challengeTo: SeatSchema.optional(),
  })
  .superRefine((reveal, ctx) => {
    if ((reveal.blocked || reveal.passed) && reveal.text !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['text'],
        message: 'text must be null when blocked or passed is true.',
      });
    }
  });

export const ChallengeStateSchema = z.strictObject({
  stage: z.enum(['call', 'grant', 'speaking']),
  holderSeat: SeatSchema,
  hands: SeatListSchema,
  challengerSeat: NullableSeatSchema,
  endsAt: TimestampSchema,
});

export const StatusVoteStateSchema = z.strictObject({
  hands: SeatListSchema,
  eligible: CountSchema,
  required: CountSchema,
  resolved: z.boolean(),
  approved: z.boolean().nullable(),
});

export const StatusReportSchema = z.strictObject({
  day: CountSchema,
  hunters: CountSchema,
  infiltrators: CountSchema,
});

export const IcebreakerStateSchema = z.strictObject({
  question: z.string().nullable(),
});

export const HandCountSchema = z.strictObject({
  seat: SeatSchema,
  voters: SeatListSchema,
});

export const VoteRecordSchema = z.strictObject({
  voterSeat: SeatSchema,
  targetSeat: NullableSeatSchema,
});

export const VoteResultSchema = z.strictObject({
  votes: z.array(VoteRecordSchema),
  eliminatedSeat: NullableSeatSchema,
  tie: z.boolean(),
});

export const AccusationTallySchema = z.strictObject({
  seat: SeatSchema,
  accusers: SeatListSchema,
  eligible: CountSchema,
  onTrial: z.boolean(),
});

export const AccusationResultSchema = z.strictObject({
  tallies: z.array(AccusationTallySchema),
  suspects: SeatListSchema,
});

/** One seat in game-over disclosure (CON-SRV-05). Exactly these five keys. */
export const FinalRevealSchema = z.strictObject({
  seat: SeatSchema,
  codename: z.string(),
  role: RoleSchema,
  isAI: z.boolean(),
  alive: z.boolean(),
});

/** One lobby entry (CON-SRV-04). Account IDs and reconnect tokens are not part of this shape. */
export const LobbyPlayerSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  isHost: z.boolean(),
  connected: z.boolean(),
});

/** A configured provider-qualified model id with its label. */
export const AiModelOptionSchema = z.strictObject({
  id: z.string(),
  label: z.string(),
});

export const GestureSchema = z.strictObject({
  fromSeat: SeatSchema,
  kind: GestureKindSchema,
  targetSeat: NullableSeatSchema,
  at: TimestampSchema,
});

export const BlackoutSignalSchema = z.strictObject({
  fromSeat: SeatSchema,
  targetSeat: NullableSeatSchema,
  at: TimestampSchema,
});

export const ExaminationSchema = z.strictObject({
  seat: SeatSchema,
  team: TeamSchema,
  blackout: CountSchema,
});

/** One seat as every recipient sees it. `revealedRole` is null until game over. */
export const PublicPlayerSchema = z.strictObject({
  seat: SeatSchema,
  codename: z.string(),
  look: LookSchema,
  alive: z.boolean(),
  revealedRole: RoleSchema.nullable(),
  eliminatedBy: z.enum(['blackout', 'vote']).nullable(),
});

/**
 * The table state for every recipient (build/04 section 4). 29 keys, and `finalPlayers` is present only in
 * `game_over`, so a state frame from G (which omits it before then) passes.
 */
export const PublicStateSchema = z.strictObject({
  roomCode: RoomCodeStringSchema,
  phase: PhaseSchema,
  dayNumber: CountSchema,
  statusReportsRemaining: CountSchema,
  statusVote: StatusVoteStateSchema.nullable(),
  latestStatusReport: StatusReportSchema.nullable(),
  players: z.array(PublicPlayerSchema),
  phaseEndsAt: TimestampSchema.nullable(),
  currentSpeakerSeat: NullableSeatSchema,
  turnEndsAt: TimestampSchema.nullable(),
  upcomingSpeakers: SeatListSchema,
  discussionRound: CountSchema,
  blackoutRound: CountSchema,
  icebreaker: IcebreakerStateSchema.nullable(),
  challenge: ChallengeStateSchema.nullable(),
  challengesUsed: SeatListSchema,
  lastReveal: RevealSchema.nullable(),
  reviewing: z.boolean(),
  voteCandidateSeat: NullableSeatSchema,
  hands: z.array(HandCountSchema),
  handsUp: z.boolean(),
  suspects: SeatListSchema,
  accusationsRevealed: z.boolean(),
  winner: TeamSchema.nullable(),
  finalPlayers: z.array(FinalRevealSchema).optional(),
  accusationResult: AccusationResultSchema.nullable(),
  voteResult: VoteResultSchema.nullable(),
  config: GameConfigSchema,
  serverNow: TimestampSchema,
});

/** The authenticated recipient's allowed data (build/04 section 5). Exactly 17 keys. */
export const PrivateStateSchema = z.strictObject({
  yourSeat: NullableSeatSchema,
  role: RoleSchema.nullable(),
  partnerCount: CountSchema,
  blackoutPartners: SeatListSchema,
  examinations: z.array(ExaminationSchema),
  submitted: z.boolean(),
  sentText: z.string().nullable(),
  yourAccusations: SeatListSchema,
  yourVote: NullableSeatSchema,
  statusVoteRaised: z.boolean(),
  blackoutTarget: NullableSeatSchema,
  isMastermind: z.boolean(),
  blackoutMastermindSeat: NullableSeatSchema,
  blackoutSignals: z.array(BlackoutSignalSchema),
  challengeRaised: z.boolean(),
  challengeChoice: z.union([SeatSchema, z.literal('keep'), z.null()]),
  canAct: z.boolean(),
});

// ---------------------------------------------------------------------------
// Server messages (CON-SRV-01 to CON-SRV-05)
// One strict schema per `t`, listed in build/04 section 3.
// ---------------------------------------------------------------------------

export const ServerWelcomeMessageSchema = z.strictObject({
  t: z.literal('welcome'),
  playerId: z.uuid(),
  roomCode: RoomCodeStringSchema,
  /** Non-empty. The server issues it; the client only stores it. */
  reconnectToken: NonEmptyStringSchema,
});

/** Lobby broadcast (CON-SRV-04). Its players carry only the four LobbyPlayer keys. */
export const ServerLobbyMessageSchema = z.strictObject({
  t: z.literal('lobby'),
  roomCode: RoomCodeStringSchema,
  players: z.array(LobbyPlayerSchema),
  config: GameConfigSchema,
  youAreHost: z.boolean(),
  llmMode: z.enum(['live', 'mock']),
  models: z.array(AiModelOptionSchema),
  phase: PhaseSchema.optional(),
});

export const ServerStateMessageSchema = z.strictObject({
  t: z.literal('state'),
  pub: PublicStateSchema,
  priv: PrivateStateSchema,
});

export const ServerRevealMessageSchema = z.strictObject({
  t: z.literal('reveal'),
  reveal: RevealSchema,
});

export const ServerGestureMessageSchema = z.strictObject({
  t: z.literal('gesture'),
  gesture: GestureSchema,
});

export const ServerBlackoutSignalMessageSchema = z.strictObject({
  t: z.literal('blackout_signal'),
  signal: BlackoutSignalSchema,
});

export const ServerNarrationMessageSchema = z.strictObject({
  t: z.literal('narration'),
  text: z.string(),
  kind: NarrationKindSchema,
});

/** Notice (CON-SRV-02): non-empty text and a fixed level. */
export const ServerNoticeMessageSchema = z.strictObject({
  t: z.literal('notice'),
  text: NonEmptyStringSchema,
  level: NoticeLevelSchema,
});

export const ServerAccusationsMessageSchema = z.strictObject({
  t: z.literal('accusations'),
  result: AccusationResultSchema,
});

export const ServerVotesMessageSchema = z.strictObject({
  t: z.literal('votes'),
  result: VoteResultSchema,
});

export const ServerGameOverMessageSchema = z.strictObject({
  t: z.literal('game_over'),
  winner: TeamSchema,
  players: z.array(FinalRevealSchema),
});

/** Refused request (CON-SRV-02): the message must be non-empty. */
export const ServerErrorMessageSchema = z.strictObject({
  t: z.literal('error'),
  message: NonEmptyStringSchema,
});

export const ServerPongMessageSchema = z.strictObject({
  t: z.literal('pong'),
  now: TimestampSchema,
});

/** Discriminated union on `t` for every Server_Message. */
export const ServerMessageSchema = z.discriminatedUnion('t', [
  ServerWelcomeMessageSchema,
  ServerLobbyMessageSchema,
  ServerStateMessageSchema,
  ServerRevealMessageSchema,
  ServerGestureMessageSchema,
  ServerBlackoutSignalMessageSchema,
  ServerNarrationMessageSchema,
  ServerNoticeMessageSchema,
  ServerAccusationsMessageSchema,
  ServerVotesMessageSchema,
  ServerGameOverMessageSchema,
  ServerErrorMessageSchema,
  ServerPongMessageSchema,
]);

// ---------------------------------------------------------------------------
// Compile-time agreement with protocol.ts for the server side (CON-MOD-02)
// `pointAt` is `null` in every schema (CON-SRV-03), but protocol.ts types it `number | null`.
// The check therefore compares each output with a "wire" type that narrows `pointAt` to
// `null`, then confirms that the wire type is assignable to the protocol type. Equal checks
// stay exact for every other field.
// ---------------------------------------------------------------------------

/** Reveal as the schema emits it: `pointAt` narrowed to null. */
type WireReveal = { [K in keyof Reveal]: K extends 'pointAt' ? null : Reveal[K] };

/** PublicState as the schema emits it: `lastReveal` uses WireReveal. */
type WirePublicState = {
  [K in keyof PublicState]: K extends 'lastReveal' ? WireReveal | null : PublicState[K];
};

/** ServerMessage as the schema emits it: reveal and state members use the wire types. */
type WireServerMessage = ServerMessage extends infer M
  ? M extends { t: 'reveal' }
    ? { t: 'reveal'; reveal: WireReveal }
    : M extends { t: 'state' }
      ? { t: 'state'; pub: WirePublicState; priv: PrivateState }
      : M
  : never;

type Extends<A, B> = A extends B ? true : false;

export type ServerSchemaTypeChecks = [
  Assert<Equal<z.output<typeof LookSchema>, Look>>,
  Assert<Equal<z.output<typeof RevealSchema>, WireReveal>>,
  Assert<Extends<WireReveal, Reveal>>,
  Assert<Equal<z.output<typeof ChallengeStateSchema>, ChallengeState>>,
  Assert<Equal<z.output<typeof StatusVoteStateSchema>, StatusVoteState>>,
  Assert<Equal<z.output<typeof StatusReportSchema>, StatusReport>>,
  Assert<Equal<z.output<typeof IcebreakerStateSchema>, IcebreakerState>>,
  Assert<Equal<z.output<typeof HandCountSchema>, HandCount>>,
  Assert<Equal<z.output<typeof VoteRecordSchema>, VoteRecord>>,
  Assert<Equal<z.output<typeof VoteResultSchema>, VoteResult>>,
  Assert<Equal<z.output<typeof AccusationTallySchema>, AccusationTally>>,
  Assert<Equal<z.output<typeof AccusationResultSchema>, AccusationResult>>,
  Assert<Equal<z.output<typeof FinalRevealSchema>, FinalReveal>>,
  Assert<Equal<z.output<typeof LobbyPlayerSchema>, LobbyPlayer>>,
  Assert<Equal<z.output<typeof AiModelOptionSchema>, AiModelOption>>,
  Assert<Equal<z.output<typeof GestureSchema>, Gesture>>,
  Assert<Equal<z.output<typeof BlackoutSignalSchema>, BlackoutSignal>>,
  Assert<Equal<z.output<typeof ExaminationSchema>, Examination>>,
  Assert<Equal<z.output<typeof PublicPlayerSchema>, PublicPlayer>>,
  Assert<Equal<z.output<typeof PublicStateSchema>, WirePublicState>>,
  Assert<Extends<WirePublicState, PublicState>>,
  Assert<Equal<z.output<typeof PrivateStateSchema>, PrivateState>>,
  Assert<Equal<z.output<typeof ServerWelcomeMessageSchema>, Extract<ServerMessage, { t: 'welcome' }>>>,
  Assert<Equal<z.output<typeof ServerLobbyMessageSchema>, Extract<ServerMessage, { t: 'lobby' }>>>,
  Assert<Equal<z.output<typeof ServerStateMessageSchema>, Extract<WireServerMessage, { t: 'state' }>>>,
  Assert<Equal<z.output<typeof ServerRevealMessageSchema>, Extract<WireServerMessage, { t: 'reveal' }>>>,
  Assert<Equal<z.output<typeof ServerGestureMessageSchema>, Extract<ServerMessage, { t: 'gesture' }>>>,
  Assert<
    Equal<z.output<typeof ServerBlackoutSignalMessageSchema>, Extract<ServerMessage, { t: 'blackout_signal' }>>
  >,
  Assert<Equal<z.output<typeof ServerNarrationMessageSchema>, Extract<ServerMessage, { t: 'narration' }>>>,
  Assert<Equal<z.output<typeof ServerNoticeMessageSchema>, Extract<ServerMessage, { t: 'notice' }>>>,
  Assert<Equal<z.output<typeof ServerAccusationsMessageSchema>, Extract<ServerMessage, { t: 'accusations' }>>>,
  Assert<Equal<z.output<typeof ServerVotesMessageSchema>, Extract<ServerMessage, { t: 'votes' }>>>,
  Assert<Equal<z.output<typeof ServerGameOverMessageSchema>, Extract<ServerMessage, { t: 'game_over' }>>>,
  Assert<Equal<z.output<typeof ServerErrorMessageSchema>, Extract<ServerMessage, { t: 'error' }>>>,
  Assert<Equal<z.output<typeof ServerPongMessageSchema>, Extract<ServerMessage, { t: 'pong' }>>>,
  Assert<Equal<z.output<typeof ServerMessageSchema>, WireServerMessage>>,
  Assert<Extends<WireServerMessage, ServerMessage>>,
];
