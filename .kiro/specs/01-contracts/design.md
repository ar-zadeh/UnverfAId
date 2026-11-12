# Design Document: 01-contracts

## Overview

This design implements `.kiro/specs/01-contracts/requirements.md`. It adds four
contract modules, one server-side validator, one server-side projection module,
and a contract test suite with reusable fixtures. Nothing here runs a game,
opens a socket, or calls a provider; later specs plug their state and transport
into these contracts.

Inputs: `build/04-protocol-and-state.md` (all), `build/03-game-rules.md`
§§1, 2.1–2.3, 2.5, 7.3, 9, 13–19, `build/05-ai-players-and-prompts.md`
§§1, 3, 4, 7, 13, `build/06-narrator-screening-and-icebreaker.md` §§1, 3–4
(screening interface only), `build/09-accounts-hosting-and-deployment.md`
(accounts, tickets, close codes, capacity constants), `build/10-test-suite.md`
"Protocol, text, and secrecy", and `build/11-decisions-and-release-gates.md`
(D-09, Q-01, Q-18, contract gate).

### Key design decisions

The user reviewed the requirements and this design on 2026-11-12, approved the
structure, and requested six corrections. The table records the resulting
decisions; the requirements' "Decisions" section is authoritative.

| ID | Resolution | Rationale |
| --- | --- | --- |
| CON-OD-01 | Approved: projection is pure code in `src/server/projection.ts` over a `TableSnapshot`; the engine builds snapshots | The visibility matrix is testable now with fixtures, and the engine cannot leak by forgetting a gate |
| CON-OD-02 | Approved: server-message schemas live in `src/shared/schemas.ts` | One strict shape per message serves as the test oracle now and inbound-frame validation in `04-client-hud` later |
| CON-OD-03 | Approved: Brain types and decision schemas in `src/server/agents/contract.ts` | Server-only; `05` adds providers, `MockBrain`, and wrappers without editing the contract |
| CON-OD-04 | Changed: the `Moderator.screen` interface, verdict schema, normalization, and strike reasons are in `contract.ts` (Screening_Contract); a scripted Moderator is a shared fixture | `02-rules-engine` can build and test turn reveals against a mock screener without depending on `05-ai-and-narrator` |
| CON-OD-05 | Approved: `blackoutTarget` only during `blackout`; `yourVote` only in `day_vote`/`day_result`; `blackout_signal` to living human Infiltrators only | Picks and ballots reset per blackout and per day |
| CON-OD-06 | Approved: `revealedRole: Role \| null` always present | One strict shape; `null` is easy to assert |
| CON-OD-07 | Changed: code-point cut, then a second trim; lone surrogates deleted by `cleanMessage` and passed through by `stripPunctuation`; graphemes may be split into whole code points | `cleanMessage('hello world', 6)` is `hello` and stays idempotent; no lone surrogate is ever produced or kept |
| CON-OD-08 | Approved: `playerId` accepts any RFC 9562 UUID (`z.uuid()`) | Server issues v4 |
| CON-OD-09 | Approved: decision JSON Schemas come from `z.toJSONSchema()` | Verified on Zod 4.6.7: a strict object yields `additionalProperties: false` and full `required` |
| CON-OD-10 | Approved: `structure.md` names `01-contracts` as active when the first implementation task starts | Keeps steering truthful without breaking the foundation test |
| CON-OD-11 | Changed: `winner`, `revealedRole`, and `finalPlayers` are published only when the phase is `game_over`, together in one `PublicState`; the `game_over` event follows the announcement; an aborted game discloses nothing | A decided winner during `lights_on` or `day_result` must not leak ahead of the final announcement |

**D-09 (accepted here):** `say.pointAt` and `gesture.targetSeat` are validated as
Nullable_Seats and discarded before routing; `Reveal.pointAt` is always `null`;
every undocumented key still fails validation.

## Architecture

```mermaid
flowchart LR
  subgraph Shared["src/shared (no Node/DOM, no server imports)"]
    P[protocol.ts<br/>types, constants, defaults,<br/>limits, pure helpers]
    S[schemas.ts<br/>strict Zod schemas<br/>both directions]
    A[access.ts<br/>account, ticket, close codes]
  end
  subgraph Server["src/server"]
    V[validation.ts<br/>parseClientMessage]
    J[projection.ts<br/>public/private/lobby/events]
    B[agents/contract.ts<br/>Brain, decisions, fallbacks]
  end
  S --> P
  A --> P
  V --> S
  J --> P
  B --> P
  E[02 engine state] -- TableSnapshot --> J
  R[03 room state] -- LobbySnapshot --> J
  F[raw frame] --> V -- routed ClientMessage --> R
  J -- PublicState / PrivateState / events --> W[03 socket send]
```

Data flow for one incoming frame: raw text → `JSON.parse` (failure:
`Malformed message`) → strict schema per `t` (failure: `Invalid message.`) →
build a fresh routed object with reserved fields removed and the room code
normalized → hand to the room/runtime.

Data flow for one outgoing state: engine state → engine builds a
`TableSnapshot` (plain data, may contain hidden facts) → `projectPublicState`
once and `projectPrivateState` once per human → `{ t: 'state', pub, priv }` per
recipient. Only projection output is sent.

## Components and Interfaces

### File inventory

| File | Responsibility | Requirements |
| --- | --- | --- |
| `src/shared/protocol.ts` | Wire types, enums as arrays, constants, `DEFAULT_CONFIG`, `CONFIG_LIMITS`, codename/colour/skin lists, snapshot input types, pure helpers, text cleaning | CON-MOD-01, 03, CON-TYPE-*, CON-CFG-*, CON-HELP-*, CON-TEXT-*, CON-SNAP-01 |
| `src/shared/schemas.ts` | Strict Zod schemas for every client and server message and supporting type; compile-time equality checks against `protocol.ts` types | CON-MOD-02, CON-SRV-*, CON-VAL-04..08 |
| `src/shared/access.ts` | Account/approval types and schemas, endpoint paths, ticket format and subprotocol helpers, close codes and intervals, `Principal` | CON-ACC-* |
| `src/server/validation.ts` | `parseClientMessage(raw)` | CON-VAL-*, CON-RES-01..03, 05 |
| `src/server/projection.ts` | `projectPublicState`, `projectPrivateState`, `projectLobby`, `buildWelcome`, `buildReveal`, `buildDayGesture`, `blackoutSignalRecipients`, `buildGameOver` | CON-PUB-*, CON-PRIV-*, CON-EVT-*, CON-RES-04, CON-SNAP-02..04 |
| `src/server/agents/contract.ts` | `Brain`, contexts, results, identity, persona, table, `BrainFactory`, decision schemas, JSON Schemas, fallbacks, `matchCandidateName`; Screening_Contract: `Moderator`, `ScreenInput`, `ScreenVerdict`, `screen_verdict` schema, `normalizeVerdict`, `SCREENING_REASONS` | CON-BRAIN-01..05, CON-SCR-01..04, 06 |
| `tests/helpers/snapshots.ts` | Deterministic `TableSnapshot`/`LobbySnapshot` builders for both modes and every phase (seeded with `mulberry32`), mutators, fast-check arbitraries | CON-TEST-03, 04 |
| `tests/helpers/observations.ts` | `publicObservation(snapshot)` and `privateObservation(snapshot, humanId)`: the Authorized_Observation, written from the 04 §§4–5 tables without calling the Projection_Module; observation-preserving pair generators | CON-PUB-10, CON-PRIV-10, CON-TEST-04, 07 |
| `tests/helpers/leak.ts` | Sentinel planting in string fields and serialized-payload search | CON-TEST-04 |
| `tests/helpers/sequences.ts` | The three 04 §8 sequences as frames and expected messages | CON-SEQ-* |
| `tests/helpers/scripted-brain.ts` | Scripted, call-recording Brain and factory (results or rejections) | CON-BRAIN-06 |
| `tests/helpers/brain-conformance.ts` | Compliant reference wrapper, `runBrainConformance(wrapper)` returning findings, and the failing-control wrappers | CON-BRAIN-06, 07 |
| `tests/helpers/scripted-moderator.ts` | Scripted Moderator (allow, block, delay, reject, hang until abort), reference wrapper, `runModeratorConformance(wrapper)` | CON-SCR-05 |
| `tests/helpers/identity.ts` | Test-only `Principal`/`AccountAccess` builders | CON-ACC-07, CON-MOD-05 |
| `tests/contracts/*.test.ts` | Example and property tests listed under Testing Strategy | CON-TEST-* |
| `.kiro/steering/structure.md`, `tests/tooling/steering.test.ts` | Active-spec update (CON-OD-10) | CON-EVID-02 |

No dependency is added. `package.json` and `package-lock.json` do not change.

### Protocol_Module (`src/shared/protocol.ts`)

Enumerations are exported both as types and as frozen arrays:

```ts
export const PHASES = ['lobby','intro','blackout','lights_on','day_status_vote','day_discussion',
  'day_accuse','day_trial','day_vote','day_result','game_over'] as const;
export type Phase = (typeof PHASES)[number];
export const ROLES = ['infiltrator','hunter','guardian','examiner'] as const;
export const TEAMS = ['infiltrator','hunter'] as const;
export const INFILTRATOR_SIDES = ['ai','humans'] as const;
export const NARRATION_KINDS = ['info','death','vote','lights_on','blackout','win','phase'] as const;
export const NOTICE_LEVELS = ['info','warn','error'] as const;
export const GESTURE_KINDS = ['point','thumbs_up','thumbs_down'] as const;
export const CLIENT_GESTURE_KINDS = ['thumbs_up','thumbs_down'] as const;
```

Constants (04 §7, 03 §2.5): `MIN_PLAYERS`, `MAX_PLAYERS`, `MAX_SEAT = 15`,
`AI_SUGGESTION_ROUNDS`, `STATUS_REPORT_LIMIT`, `CHALLENGE_CALL_SECONDS`,
`CHALLENGE_GRANT_SECONDS`, `SESSION_REPLACED_CLOSE_CODE`, `CODENAMES` (16),
`MARKER_COLORS` (16 hex), `MARKER_NAMES` (16 words, same order), `SKIN_TONES`
(6), `ROOM_CODE_PATTERN`, `ROOM_CODE_ALPHABET`, `INVALID_MESSAGE`,
`MALFORMED_MESSAGE`, `JOIN_ROOM_FIRST`.

`GameConfig` has the 17 fields of 03 §2.1. `DEFAULT_CONFIG` and `CONFIG_LIMITS`
are deep-frozen:

```ts
export const CONFIG_LIMITS = deepFreeze({
  humanCount: { min: 1, max: 15, bySide: { ai: { min: 3, max: 15 }, humans: { min: 1, max: 7 } } },
  aiCount: { min: 1, max: 12 }, turnSeconds: { min: 5, max: 120 }, discussionRounds: { min: 1, max: 3 },
  accuseSeconds: { min: 5, max: 120 }, voteSeconds: { min: 5, max: 120 },
  blackoutRoundSeconds: { min: 3, max: 60 }, blackoutRounds: { min: 1, max: 4 },
  maxMessageChars: { min: 40, max: 600 }, challengeSeconds: { min: 10, max: 120 },
  aiModels: { maxEntries: 12, maxChars: 80 },
});
```

Helper signatures (all pure, CON-HELP-08):

```ts
validateTable(humanCount: number, aiCount: number, side: InfiltratorSide, startWithDay: boolean): string | null
suggestedAiCount(humanCount: number, side: InfiltratorSide): number
fitAiModels(picks: readonly string[], count: number, fallback: string | null): string[]
blackoutRoundCount(config: Pick<GameConfig, 'infiltratorSide' | 'blackoutRounds'>): number
sideLabel(side): 'the AI' | 'the humans'
teamOf(role): Team; kindOfTeam(team, side): InfiltratorSide; winningKind(winner, side): 'machines' | 'humans'
roleTitle(role); roleLabel(role, side); roleWithArticle(role, side)
describeLook(look: Look): string; colorName(hex: string): string
stripPunctuation(text: string): string; cleanMessage(text: string, max: number): string
```

`validateTable` evaluates the 03 §2.3 checks in table order with
`hunters = side === 'ai' ? humanCount : aiCount` and
`infiltrators = side === 'ai' ? aiCount : humanCount`; the blackout-first check is
`!startWithDay && hunters === infiltrators + 1`.

`colorName` parses `#rgb`/`#rrggbb` (case-insensitive), converts to HSL, and
returns `gray` when saturation < 0.15 (with `black` below lightness 0.12 and
`white` above 0.9), otherwise one of 12 hue words in 30° buckets (`red`,
`orange`, `yellow`, `lime`, `green`, `teal`, `cyan`, `blue`, `indigo`, `violet`,
`magenta`, `pink`). Any unparseable input returns `gray`. The exact table is a
test literal.

Text cleaning, in order (CON-TEXT-01..06):

1. `cleanMessage` only: delete every lone surrogate from the original text
   (`/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g`),
   then delete `[\u0000-\u0008\u000B-\u001F\u007F]`. Surrogates go first, so a
   control character between two halves cannot turn them into a surviving pair
   (`'\uD800\u0001\uDC00'` gives `''`). Recorded in the task 2.4 review.
2. `stripPunctuation`: `…` → `...`; delete `['‘’ʼ\`´]`; replace each
   character matching `[\p{P}\p{Sm}\p{Sc}^]` other than `.` with a space;
   replace `/ {2,}/g` with one space. Newlines, tabs, and lone surrogates are
   untouched here (the function runs on partial input while a player types).
3. `cleanMessage` only: replace `/\s+/gu` with one space, trim, keep the first
   `max` code points (`Array.from(text).slice(0, max).join('')`), then trim
   again. Example literals in tests: `cleanMessage('hello world', 6) === 'hello'`;
   `cleanMessage('a\uD800b', 10) === 'ab'`; a 👍🏽 (two code points) cut at 1 keeps
   only 👍.

The pipeline is idempotent: after step 3 the text has no control character, no
lone surrogate, nothing step 2 changes, single spaces, no edge whitespace, and
at most `max` code points, so a second pass changes nothing. Code-point cutting
never splits a surrogate pair but may split a grapheme cluster (skin-tone
modifiers, flags, ZWJ sequences) into its whole code points; that is accepted
(CON-TEXT-06).

`cleanMessage` throws `RangeError` when `max` is not a non-negative integer.

`TableSnapshot` and `LobbySnapshot` (CON-SNAP-01) are plain interfaces:

```ts
export interface SnapshotSeat {
  seat: number; codename: string; look: Look; alive: boolean;
  eliminatedBy: 'blackout' | 'vote' | null;
  role: Role; isAI: boolean;
  humanId: string | null;            // public player id; null for AI seats
}
export interface TableSnapshot {
  roomCode: string; phase: Phase; dayNumber: number; statusReportsRemaining: number;
  config: GameConfig; seats: SnapshotSeat[]; phaseEndsAt: number | null;
  turn: { speakerSeat: number; endsAt: number; open: boolean; pendingText: string | null } | null;
  upcomingSpeakers: number[]; discussionRound: number; blackoutRound: number;
  statusVote: { raisedSeats: number[]; eligible: number; required: number;
                open: boolean; resolved: boolean; approved: boolean | null } | null;
  latestStatusReport: StatusReport | null;
  icebreaker: IcebreakerState | null;
  challenge: { stage: 'call' | 'grant' | 'speaking'; holderSeat: number; raisedSeats: number[];
               challengerSeat: number | null; endsAt: number; holderChoice: number | 'keep' | null } | null;
  earlyChallengeHands: number[];     // hands raised while the message is typed (private)
  challengesUsed: number[];
  lastReveal: Reveal | null; reviewing: boolean;
  accusationMarks: { accuserSeat: number; targetSeat: number }[];
  accusationsRevealed: boolean; accusationResult: AccusationResult | null; suspects: number[];
  vote: { candidateSeat: number | null; hands: HandCount[]; handsUp: boolean;
          ballots: VoteRecord[]; result: VoteResult | null };
  mastermindSeat: number | null;
  blackoutPicks: BlackoutSignal[];   // Infiltrators' latest picks this blackout
  powerTargets: { seat: number; targetSeat: number | null }[];  // Guardian shield, Examiner pick
  examinations: { examinerSeat: number; seat: number; team: Team; blackout: number }[];
  winner: Team | null;
}
export interface LobbySnapshot {
  roomCode: string; config: GameConfig; llmMode: 'live' | 'mock'; models: AiModelOption[];
  phase: Phase;
  members: { id: string; name: string; isHost: boolean; connected: boolean;
             accountId: string; reconnectToken: string }[];   // join order
}
```

### Schema_Module (`src/shared/schemas.ts`)

- Every object schema is `z.strictObject(...)`. Shared field schemas:
  `seat = z.number().int().min(0).max(15)`, `nullableSeat = seat.nullable()`.
- Client messages: one schema per `t`, combined with `z.discriminatedUnion('t', …)`.
  `join.roomCode` is `z.string().transform(s => s.trim().toUpperCase()).pipe(z.string().regex(ROOM_CODE_PATTERN))`.
  `config.config` is `GameConfigSchema.partial()` built from strict fields;
  numbers use `z.number().finite()` (fractional allowed, CON-VAL-07).
- Reserved fields appear in their schemas as `.optional()` Nullable_Seats so a
  wrong type is refused; the Validator strips them afterwards.
- Server messages and supporting types use strict schemas with refinements for
  CON-SRV-03 (`pointAt` literal `null`; `text` null when `blocked || passed`).
- Type agreement (CON-MOD-02): a compile-time helper
  `type Equal<A, B>` with `const _check: Equal<z.infer<typeof X>, ProtocolX> = true`
  for each pair, so `npm run typecheck` fails when the two drift. Input
  transforms (room code) are checked on `z.output`.

### Validator (`src/server/validation.ts`)

```ts
export type ParseResult =
  | { ok: true; message: RoutedClientMessage }
  | { ok: false; error: { t: 'error'; message: 'Invalid message.' | 'Malformed message' } };
export function parseClientMessage(raw: string): ParseResult;
```

1. `try { value = JSON.parse(raw) } catch { return malformed }`.
2. `ClientMessageSchema.safeParse(value)`; failure → invalid. Zod never throws
   for `safeParse`; the whole body is still wrapped so any unexpected exception
   maps to `Invalid message.` (CON-VAL-10).
3. Build the routed message from the parsed output with a fresh object literal
   per `t` (no spread of the input), omitting `pointAt`/`targetSeat`
   (CON-RES-01, 02, CON-VAL-11). `RoutedClientMessage` is the `ClientMessage`
   union without the reserved keys, so the type system prevents later code from
   reading them.

`JSON.parse` creates an own `__proto__` property for a `"__proto__"` key; the
strict schema rejects it as unknown (CON-VAL-04).

### Projection_Module (`src/server/projection.ts`)

Every function returns freshly built objects and arrays (no input reference
survives, CON-SNAP-02). Arrays that must be ordered are sorted copies.

Public projection, per field (`E` = empty value outside the gate):

| Field | Source | Gate (else E) |
| --- | --- | --- |
| `roomCode`, `phase`, `dayNumber`, `statusReportsRemaining`, `config`, `phaseEndsAt`, `discussionRound`, `latestStatusReport` | snapshot | always |
| `serverNow` | argument | always |
| `players[]` | seats → `{ seat, codename, look, alive, eliminatedBy, revealedRole }` | `revealedRole` = role only in `game_over`, else `null` |
| `statusVote` | `{ hands: sorted raisedSeats, eligible, required, resolved, approved }` | `day_status_vote` |
| `currentSpeakerSeat`, `turnEndsAt` | `turn` | `day_discussion`, `day_trial` |
| `upcomingSpeakers`, `lastReveal` (with `pointAt: null`), `reviewing` | snapshot | `day_discussion`, `day_trial` |
| `blackoutRound` | snapshot | `blackout` (else 0) |
| `icebreaker`, `challengesUsed` | snapshot | `day_discussion` |
| `challenge` | `{ stage, holderSeat, hands, challengerSeat, endsAt }`, `hands = []` in `call`, sorted `raisedSeats` otherwise | `day_discussion` |
| `voteCandidateSeat`, `handsUp` | `vote` | `day_vote` |
| `hands` | `vote.hands` (voters sorted) | `day_vote`, `day_result` |
| `accusationsRevealed` | snapshot | `day_accuse` |
| `suspects` | sorted copy | `day_accuse` only after reveal, `day_trial`, `day_vote`, `day_result` |
| `accusationResult` | snapshot | `day_discussion`, `day_accuse` (only once revealed), `day_trial`, `day_vote`, `day_result`, `game_over` |
| `voteResult` | `vote.result` | `day_result`, `game_over` |
| `winner` | snapshot | `game_over` only (null in every other phase, even when the snapshot records a decided winner) |
| `finalPlayers` | seats → `FinalReveal` | `game_over` |

Private projection for `humanId` (seat `s`, role `r`):

| Field | Rule |
| --- | --- |
| `yourSeat`, `role` | always |
| `partnerCount` | `r === 'infiltrator'` ? living Infiltrators other than `s` : 0 |
| `isMastermind` | `r === 'infiltrator' && mastermindSeat === s` |
| `blackoutPartners`, `blackoutMastermindSeat`, `blackoutSignals` | `blackout` and `r === 'infiltrator'`; signals = picks by other Infiltrators |
| `examinations` | `r === 'examiner'`: entries with `examinerSeat === s` as `{ seat, team, blackout }` |
| `submitted`, `sentText` | `turn.open && turn.speakerSeat === s` (`submitted = pendingText !== null`) |
| `yourAccusations` | `day_accuse`: sorted targets of marks with `accuserSeat === s` |
| `yourVote` | `day_vote`/`day_result`: this voter's ballot target, else `null` |
| `statusVoteRaised` | `day_status_vote`: `raisedSeats.includes(s)` |
| `blackoutTarget` | `blackout`: own pick (Infiltrator) or own power target (Guardian/Examiner) |
| `challengeRaised` | `day_discussion`: `s` in `earlyChallengeHands` or `challenge.raisedSeats` (call/grant) |
| `challengeChoice` | `challenge.stage === 'grant' && holderSeat === s` ? `holderChoice` : `null` |
| `canAct` | alive and (`day_discussion`/`day_accuse`/`day_trial`/`day_vote`, or `day_status_vote` with `open`, or `blackout` with `r !== 'hunter'`) |

A `humanId` with no seat gets `EMPTY_PRIVATE_STATE` (a fresh copy, CON-PRIV-02).

Event helpers: `projectLobby` maps members to `{ id, name, isHost, connected }`
(join order) and sets `youAreHost` from the recipient's member entry;
`buildWelcome(lobby, memberId)` copies the named member's own `id`, the lobby's
room code, and that member's token, and throws `RangeError` for an unknown id;
`buildReveal` forces `pointAt: null` and nulls `text` when blocked or passed;
`buildDayGesture` refuses `point` with a `RangeError` and sets `targetSeat:
null`; `blackoutSignalRecipients` returns `humanId`s of other living human
Infiltrators in seat order, `[]` outside `blackout` (it is a recipient helper, not an authorization check: `02-rules-engine` rejects actions from eliminated players before it calls this helper); `buildGameOver` throws
`RangeError` unless `phase === 'game_over' && winner !== null`, and builds its
`winner` and `players` from the same code path as `PublicState.winner` and
`finalPlayers`, so the two can never disagree.

Game-end disclosure order (CON-PUB-02, 03, 11, CON-EVT-07). The engine may
record `winner` in the snapshot as soon as the win check runs (after
`lights_on` or the final vote). Until `phase === 'game_over'` the public
projection still sends `winner: null`, every `revealedRole: null`, and
`finalPlayers: []`. In `game_over` all three appear together in one
`PublicState`; `02-rules-engine` then sends the game-over narration and the
`game_over` event, in that order. A reconnect during `game_over` receives the
same disclosure. `end_game` moves the room to `lobby` with no winner, so nothing
is disclosed and `buildGameOver` refuses.

### Brain_Contract (`src/server/agents/contract.ts`)

```ts
export interface TypingHabits { lowercase: number; capitalizes: number; shorthand: number; typos: number;
  dropsWords: number; dropsLastDot: number; stopsEarly: number; silence: number; cutOff: number }
export interface Persona { vibe: string; style: string; typing: TypingHabits }
export interface BrainIdentity { seat: number; codename: string; role: Role; persona: Persona }
export interface TableInfo { playerCount: number; aiCount: number; humanCount: number;
  infiltratorSide: InfiltratorSide; hasGuardian: boolean; hasExaminer: boolean }
export interface BaseContext { transcript: string; living: string[]; allies: string[]; day: number; signal: AbortSignal }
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
export type BrainFactory = (identity: BrainIdentity, config: GameConfig, table: TableInfo, model: string | null) => Brain;
export const BRAIN_METHODS = ['speak','accuse','vote','statusVote','blackoutSignal','choose','react','challenge','grant'] as const;
export const OPTIONAL_BRAIN_METHODS = ['statusVote','react','challenge','grant'] as const;
export const BRAIN_FALLBACKS: { readonly [M in BrainMethod]: Awaited<ReturnType<Required<Brain>[M]>> };
```

Method contexts follow 05 §3 exactly (`SpeakContext` adds `round`,
`totalRounds`, `maxChars`, `defending?`, `suspects?`, `icebreaker?`,
`challenge?: { to, message }`; `BlackoutSignalContext` adds `blackout`, `round`,
`totalRounds`, `candidates`, `signals: { from: string; target: string | null }[]`,
`mastermind: string | null`, `deciding: boolean`; and so on).

Decision schemas: `DECISION_SCHEMAS = { speak_turn, vote, blackout_target,
accusations, status_vote, day_reaction, challenge_request, challenge_grant }`,
each `z.strictObject` with the 05 §4 fields; `DECISION_JSON_SCHEMAS` maps the
same names to `z.toJSONSchema(schema)` results, computed once and frozen.

`matchCandidateName(name: unknown, candidates: readonly string[]): string | null`
returns the candidate `c` with `c.toLowerCase() === name.trim().toLowerCase()`
for a string `name` with non-empty trimmed value; otherwise `null`.

### Screening_Contract (also in `src/server/agents/contract.ts`)

```ts
export interface ScreenInput { message: string; speaker: string; living: string[];
  icebreaker?: string; signal: AbortSignal }
export type ScreenVerdict = { allowed: true } | { allowed: false; reason: string };
export interface Moderator { screen(input: ScreenInput, budgetMs: number): Promise<ScreenVerdict> }
export const SCREEN_VERDICT_SCHEMA = z.strictObject({ allowed: z.boolean(), reason: z.string() });
export const SCREEN_VERDICT_JSON_SCHEMA = z.toJSONSchema(SCREEN_VERDICT_SCHEMA);  // frozen
export function normalizeVerdict(d: z.infer<typeof SCREEN_VERDICT_SCHEMA>): ScreenVerdict;
export const SCREENING_REASONS = {
  unverified: 'The Narrator could not verify this message before the deadline. Please try again on your next turn.',
  busy: 'The Narrator is busy and could not verify this message. Please try again on your next turn.',
  emptyReason: 'That breaks the rules of the table.',
  unavailable: 'Screening was unavailable.',
  noAudience: 'Nobody is watching.',
  replaced: 'Replaced by a newer message.',
} as const;
```

`02-rules-engine` receives a `Moderator` through its services and tests with the
scripted Moderator from `tests/helpers/scripted-moderator.ts`. A failed, late,
invalid, or refused screening maps to `{ allowed: false, reason:
SCREENING_REASONS.unverified }`; that mapping is the wrapper's job, which the
reference wrapper demonstrates and `05`'s capacity wrapper must match
(`runModeratorConformance`). Narration stays local templates (`06` §5) and is not
part of this interface.

### Access_Module (`src/shared/access.ts`)

Types and strict schemas for `AccessStatus`, `AccountAccess`, `AccessRequest`,
`AccessDecision`, `DecisionBody`, `TicketResponse`, `RequestsPage`, `OkResponse`;
`ReviewOffsetSchema`, which accepts `undefined` (result 0), an integer number in
0..`Number.MAX_SAFE_INTEGER`, or a query-string of canonical decimal digits
(`^(0|[1-9][0-9]*)$`) that converts to such a number. It refuses `''`, `null`,
booleans, arrays, signs, spaces, hex, and exponent forms. (`z.coerce.number()`
alone is not used: it turns `''`, `null`, and `'0x10'` into numbers. Found in
task 8.1 review.)
Constants: `AUTH_BASE_PATH = '/api/auth'`, `AUTH_PATHS`,
`TARGET_USER_ID_PATTERN`, `AUTH_BODY_LIMIT_BYTES = 2048`, `TICKET_PATTERN`,
`TICKET_TTL_MS = 20_000`, `GAME_SUBPROTOCOL = 'aah-game'`,
`TICKET_SUBPROTOCOL_PREFIX = 'ticket.'`, `MAX_FRAME_BYTES = 16_384`,
`HEARTBEAT_INTERVAL_MS = 30_000`, `GAME_PING_INTERVAL_MS = 20_000`, and

```ts
export const CLOSE_CODES = { sessionReplaced: 4001, authRequired: 4003, policy: 1008,
  tooLarge: 1009, restart: 1012, tryAgainLater: 1013, abnormal: 1006 } as const;
export const CLOSE_CODE_POLICY: Record<number, { meaning: string;
  client: 'stop' | 'reauthorize' | 'surface' | 'drop-frame' | 'reclaim' | 'backoff' }>;
export function ticketSubprotocols(ticket: string): [string, string];   // throws on bad ticket
export function readTicketSubprotocol(offered: readonly string[]): string | null;
export interface Principal { readonly userId: string; readonly sessionId: string }
```

Close code 1006 requires both backoff and reauthorization (build/09); the policy table holds the single value `backoff` for it, so the connection code must perform both steps. `sessionReplaced` is imported from `SESSION_REPLACED_CLOSE_CODE` so the value has
one source. Nothing in this module issues tickets, verifies sessions, or
constructs a `Principal`.

## Data Models

| Type | Defined in | Used by |
| --- | --- | --- |
| `ClientMessage`, `RoutedClientMessage` | protocol / validation | rooms and engine routing |
| `ServerMessage` and members | protocol | socket send, client |
| `PublicState`, `PublicPlayer`, `PrivateState` | protocol | projection output, client |
| Supporting types (04 §6) | protocol | everywhere |
| `GameConfig`, `DEFAULT_CONFIG`, `CONFIG_LIMITS` | protocol | lobby, engine, client |
| `TableSnapshot`, `LobbySnapshot` | protocol (server-produced data) | projection input from `02`/`03` |
| `ParseResult` | validation | runtime |
| `Brain`, contexts, `BrainFactory`, decision schemas, `BRAIN_FALLBACKS` | agents/contract | engine, providers, capacity wrapper |
| `AccountAccess`, `AccessRequest`, `Principal`, close codes | access | auth router, socket admission, client |

`TableSnapshot` lives in the shared module so the client-side HUD fixtures
(`04-client-hud`) can reuse it, but only server code may build one from real
data. It carries hidden facts by design; it never crosses the wire.

## Correctness Properties

*A property is a statement that holds for every valid input; each is checked
with fast-check (at least 100 runs) and tagged
`// Feature: 01-contracts, Property <n>: <title>`.*

### Property 1: Validator totality
*For any* string, `parseClientMessage` returns a `ParseResult` without
throwing, and an `ok: false` result carries exactly `Invalid message.` or
`Malformed message`. **Validates:** CON-VAL-01..03, CON-VAL-10.

### Property 2: Valid messages are accepted unchanged
*For any* generated valid Client_Message (all 15 kinds, boundary seats, maximum
lengths, optional fields present or absent), the Validator accepts it and the
routed message equals the input with reserved fields removed and the room code
normalized. **Validates:** CON-VAL-05..09, CON-VAL-11.

### Property 3: Unknown keys are refused
*For any* generated valid message and any key not in its schema (including
`__proto__`, `constructor`, `prototype`, and keys inside `config`), adding the
key makes the Validator return `Invalid message.`. **Validates:** CON-VAL-04.

### Property 4: Reserved fields are inert
*For any* valid `say` or `gesture` message and any two Nullable_Seat values for
its Reserved_Field (or absent), the routed messages are deep-equal and contain
no Reserved_Field; *for any* non-Nullable_Seat value the message is refused.
**Validates:** CON-RES-01..03, CON-RES-05.

### Property 5: Seat bounds
*For any* number or JSON value placed in a seat field, the Validator accepts it
exactly when it is an integer in 0..15 (or `null` where nullable).
**Validates:** CON-VAL-05.

### Property 6: Punctuation rule matches a per-character oracle
*For any* string, `stripPunctuation` equals an independent per-code-point
oracle written in the test (ellipsis, apostrophe set, category test,
space-run collapse). **Validates:** CON-TEXT-01, CON-TEXT-02.

### Property 7: Cleaned text invariants
*For any* string (including generated lone surrogates, control characters,
surrogate pairs, and grapheme clusters) and any integer `max` in 0..600,
`cleanMessage` output has at most `max` code points, no control characters, no
lone surrogate, no leading or trailing whitespace (also after a cut that lands
on a space), no run of two whitespace characters, no character the punctuation
rule removes, every code point of the output appears in order in the
punctuation-normalized input, and the output is a fixed point of
`cleanMessage` with the same `max`. Fixed examples: `('hello world', 6)` →
`hello`; a lone surrogate between letters is deleted; an emoji with a skin-tone
modifier cut after one code point keeps the base emoji. **Validates:**
CON-TEXT-03, 04, 06.

### Property 8: Public non-disclosure over observation-equal pairs
*For any* generated `TableSnapshot` S1 and any variation S2 produced by an
observation-preserving generator (for example: swapping the roles of two
Hunter-team seats, which keeps teams, kinds, partner counts, and examination
results; swapping the complete hidden identity of two seats with the same
public status while keeping every approved report count; changing marks before
their reveal, ballots before their window closes, blackout picks, power
targets, the Mastermind seat, pending text, early or call-stage challenge hands,
the holder's choice, or a decided winner before `game_over`), where the test
first asserts `publicObservation(S1)` deep-equals `publicObservation(S2)` using
the independent function in `tests/helpers/observations.ts`,
`projectPublicState(S1, t)` deep-equals `projectPublicState(S2, t)`. Pairs that
differ in an authorized observation are excluded by construction, so the
property does not claim that hidden facts cannot be deduced from public play.
**Validates:** CON-PUB-02, CON-PUB-05..07, CON-PUB-10.

### Property 9: Private non-disclosure over observation-equal pairs
*For any* snapshot S1, recipient R, and variation S2 produced by an
observation-preserving generator for R (changes to other seats' marks,
ballots, unshared picks, power targets, pending text, challenge hands, grant
choice, or other examinations, and role swaps that keep R's partner count, R's
blackout partner list, Mastermind seat, and shared signals, and R's own
examination results), where the test first asserts
`privateObservation(S1, R)` deep-equals `privateObservation(S2, R)`,
`projectPrivateState(S1, R)` deep-equals `projectPrivateState(S2, R)`. A
companion example set confirms that authorized data does reach R: an
Infiltrator sees `partnerCount` in every phase and partners, Mastermind seat,
and signals during `blackout`; an Examiner sees each own result. **Validates:**
CON-PRIV-03..05, CON-PRIV-08, CON-PRIV-10.

Failing controls for Properties 8 and 9 (CON-TEST-07): the same property, run
with a test-local projection wrapper that copies `revealedRole` before
`game_over`, or publishes the Mastermind seat, or copies another seat's
`blackoutTarget` into R's private state, must find a counterexample.

### Property 10: Projections are pure and alias-free
*For any* snapshot, projecting, then mutating every nested array and object of
the snapshot, leaves the earlier output unchanged; output survives a JSON round
trip; equal inputs give deep-equal outputs. **Validates:** CON-SNAP-02..04.

### Property 11: Game-end disclosure happens only in `game_over`, completely
*For any* snapshot whose phase is not `game_over`, including snapshots with a
decided `winner` in `lights_on` or `day_result` and aborted rooms back in
`lobby`, the public projection has `winner: null`, every `revealedRole: null`,
and `finalPlayers: []`, and `buildGameOver` throws; *for any* `game_over`
snapshot, `winner` equals the snapshot's winner, `finalPlayers` has exactly one
entry per seat in seat order with that seat's role, `isAI`, and `alive`, every
`players[].revealedRole` equals the seat's role, and `buildGameOver` returns the
same winner and players. **Validates:** CON-PUB-02, 03, 11, CON-EVT-06.

### Property 12: Phase gates hold
*For any* snapshot and phase, every public and private field outside its gate
holds its empty value, and every output passes its strict schema.
**Validates:** CON-PUB-01, 04, 08, CON-PRIV-01..07.

### Property 13: Table validation matches an oracle
*For any* `humanCount` and `aiCount` in −2..20, both modes, and both
`startWithDay` values, `validateTable` equals an independent oracle built from
the 03 §2.3 table with literal messages. **Validates:** CON-HELP-01.

### Property 14: AI suggestions and model fitting
*For any* `humanCount` in 1..15 and mode, `suggestedAiCount` lies in
`[1, min(12, 16 − humanCount)]` and equals the clamped formula. *For any*
picks, integer count in −3..20, and fallback (`null`, `''`, or a model id):
`picks` is unchanged afterwards; IF `picks` is empty and the fallback is `null`
or `''`, THEN the result is `[]` whatever the count; otherwise the result has
length `max(0, count)`, its first `min(count, picks.length)` entries equal the
picks in order, and every later entry equals the last pick, or the fallback
when `picks` is empty. **Validates:** CON-HELP-02, 03.

### Property 15: Decision schemas are closed
*For each* decision schema, the derived JSON Schema has `type: 'object'`,
`additionalProperties: false`, and `required` equal to its property names; *for
any* valid decision, adding a key or removing a field makes the Zod schema
reject it. **Validates:** CON-BRAIN-03.

### Property 16: Candidate matching is exact
*For any* candidate list and input, `matchCandidateName` returns a candidate
only when the trimmed, lower-cased input equals that candidate lower-cased.
**Validates:** CON-BRAIN-05.

### Property 17: Ticket subprotocol round trip
*For any* 43-character base64url ticket, `readTicketSubprotocol(ticketSubprotocols(t))`
returns `t`; *for any* list with a malformed ticket, no ticket, two tickets, or
no `aah-game`, it returns `null`. **Validates:** CON-ACC-04.

### Property 18: Lobby payloads carry no credentials
*For any* `LobbySnapshot` with sentinel account IDs and reconnect tokens and any
member as recipient, the serialized `projectLobby` output contains no sentinel
and passes the strict `lobby` schema; `buildWelcome(lobby, memberId)` contains only
that member's own token. **Validates:** CON-EVT-01, 02, CON-SRV-04.

### Property 19: Screening verdicts normalize as specified
*For any* `screen_verdict` decision accepted by `SCREEN_VERDICT_SCHEMA`,
`normalizeVerdict` returns `{ allowed: true }` with no reason when `allowed` is
true, the trimmed-non-empty reason unchanged when blocked with a reason, and
`SCREENING_REASONS.emptyReason` when blocked with an empty or whitespace-only
reason; *for any* object with an extra key or a missing field, the schema
rejects it. **Validates:** CON-SCR-02, 03.

### Property 20: Conformance suites separate compliant from defective wrappers
*For any* scripted inner Brain or Moderator (results, rejections, delays, with
and without the optional Brain methods), the compliant reference wrapper yields
no findings, and each failing control (identity wrapper, method-dropping,
method-adding, signal-dropping, budget-altering) yields at least one finding of
the expected kind. **Validates:** CON-BRAIN-06, 07, CON-SCR-05.

## Error Handling

| Condition | Where | Behavior | Requirement |
| --- | --- | --- | --- |
| Frame is not JSON | Validator | `{ t:'error', message:'Malformed message' }`, nothing routed | CON-VAL-02 |
| JSON fails every schema (incl. unknown key, wrong type, bad enum, bounds) | Validator | `{ t:'error', message:'Invalid message.' }` | CON-VAL-03..08 |
| Unexpected exception inside validation | Validator | caught, mapped to `Invalid message.` | CON-VAL-10 |
| Reserved field with bad shape | Validator | `Invalid message.` | CON-RES-03 |
| `cleanMessage` with bad `max` | Protocol | `RangeError` | CON-TEXT-05 |
| `buildDayGesture` with `point` | Projection | `RangeError` | CON-EVT-04 |
| `buildGameOver` before game over | Projection | `RangeError` | CON-EVT-06 |
| `ticketSubprotocols` with malformed ticket | Access | `Error` with the fixed message `Invalid ticket format.`, never echoing the value (task 8.1 review) | CON-ACC-04 |
| Wrapped Brain method rejects | wrapper (reference wrapper in tests; capacity wrapper in `05`) | returns `BRAIN_FALLBACKS[method]` | CON-BRAIN-04, 06 |
| Wrapped `Moderator.screen` rejects, times out, or returns an invalid verdict | wrapper | returns `{ allowed: false, reason: SCREENING_REASONS.unverified }` | CON-SCR-04, 05 |
| `buildGameOver` while a decided winner waits for `game_over` | Projection | `RangeError`; public state still discloses nothing | CON-EVT-06, 07 |

No error message includes ticket values, reconnect tokens, account IDs, or input
text.

## Testing Strategy

Tests live in `tests/contracts/` and use only `tests/helpers/` fixtures. They
run offline, open no sockets, and never read the Project-root `.env`
(CON-TEST-06).

| File | Covers |
| --- | --- |
| `protocol-constants.test.ts` | enum arrays, constants, codename/colour/skin literals (CON-TYPE-*) |
| `config.test.ts` | `DEFAULT_CONFIG`, `CONFIG_LIMITS`, immutability, schema pass (CON-CFG-*) |
| `helpers.test.ts`, `helpers.property.test.ts` | Properties 13, 14; wording literals for all roles × modes (CON-HELP-*) |
| `text.test.ts`, `text.property.test.ts` | 03 §7.3 and 10 examples (emoji, accents, digits, newlines, `…`, `don't`, `('hello world', 6)` → `hello`, lone surrogates deleted, a skin-tone emoji cut to its base), Properties 6, 7 (CON-TEXT-*) |
| `validation.test.ts`, `validation.property.test.ts` | table of accepted and refused frames per message kind; Properties 1–3, 5 (CON-VAL-*, CON-TEST-01, 02) |
| `reserved.test.ts`, `reserved.property.test.ts` | Property 4; `Reveal.pointAt` and daytime gesture targets forced null (CON-RES-*) |
| `server-schemas.test.ts` | strict server-message schemas with extra-key and value contrasts (CON-SRV-*) |
| `visibility-matrix.test.ts` | table-driven: 11 phases × 2 modes × roles (Mastermind, other Infiltrator, Hunter, Guardian, Examiner, eliminated, seatless); expected values written per row from 04 §4–5, including the authorized data each role must receive (CON-PUB-*, CON-PRIV-*, CON-TEST-03) |
| `observations.test.ts` | the independent Authorized_Observation functions against literal rows, and the pair generators' preservation of observations (CON-TEST-07) |
| `non-disclosure.property.test.ts` | Properties 8, 9 and their failing controls (CON-PUB-10, CON-PRIV-10, CON-TEST-04a, 07) |
| `projection.property.test.ts` | Properties 10–12 |
| `game-end.test.ts` | decided winner in `lights_on`/`day_result` stays hidden; `game_over` discloses winner, roles, final players together; reconnect in `game_over`; `end_game` to `lobby` discloses nothing (CON-PUB-02, 03, 11, CON-EVT-06, 07) |
| `leak-detector.test.ts` | sentinels in hidden string fields only (pending text, persona and note strings, account IDs, reconnect tokens); deliberate-leak failing control (CON-TEST-04b, 07) |
| `events.test.ts`, `lobby.property.test.ts` | CON-EVT-*, Property 18 |
| `reconnect.test.ts` | CON-SNAP-03: snapshot-built `state` equals the continuously connected recipient's |
| `sequences.test.ts` | CON-SEQ-*: every frame validates, every server message passes its schema |
| `brain-contract.test.ts`, `brain-schemas.property.test.ts` | interface shape via the scripted Brain, fallbacks, Properties 15, 16 |
| `brain-conformance.test.ts` | reference wrapper → no findings (passing control); identity, `statusVote`-dropping, method-adding, signal-dropping, budget-altering wrappers → specific findings (failing controls); Property 20 (CON-BRAIN-06, 07) |
| `screening-contract.test.ts`, `screening.property.test.ts` | verdict schema and JSON Schema, `normalizeVerdict`, strike-reason literals; Property 19 (CON-SCR-01..04, 06) |
| `moderator-conformance.test.ts` | scripted Moderator behaviors, `runModeratorConformance` passing and failing controls; Property 20 for Moderators (CON-SCR-05) |
| `access.test.ts`, `access.property.test.ts` | schemas, constants, close-code policy, Property 17 (CON-ACC-01..06) |

Fixture rules:

- `tests/helpers/snapshots.ts` exposes `buildTable({ mode, humans, ais, phase, seed, … })`
  that assigns seats deterministically with `mulberry32` (it does not reuse
  `02`'s `assignSeats`, which does not exist yet), plus small mutators
  (`withAccusationMarks`, `withBlackoutPicks`, `withChallenge`, …) for matrix
  rows and generators (`arbTableSnapshot`) for properties.
- Expected values in the visibility matrix are literals per row, never
  `projectPublicState` output (Q-18).
- `tests/helpers/observations.ts` implements `publicObservation` and
  `privateObservation` directly from the 04 §§4–5 tables over the snapshot
  fields; it never calls the Projection_Module. Pair generators produce only
  observation-preserving variations, and every property run asserts the
  observation equality before comparing projections. Differential pairs cover
  typed values (roles, kinds, booleans, seats, enums); sentinels cover only
  string fields that can carry a unique value.
- The Brain conformance suite (`runBrainConformance(wrapper): Promise<Finding[]>`)
  builds scripted inner Brains with all nine methods and without the optional
  four, wraps them, calls each method with a distinctive context, budget, and an
  `AbortController` signal, makes selected inner calls reject, aborts the outer
  signal in a separate call, and reports a finding for any difference in
  forwarded context or budget, result, optional-method presence, abort
  propagation to the inner signal, or fallback after a rejection. The passing
  control is `referenceBrainWrapper` in `tests/helpers/brain-conformance.ts`
  (forward, preserve presence, catch rejection → `BRAIN_FALLBACKS`); the
  identity wrapper is a failing control because rejections propagate. The
  Moderator suite follows the same pattern with `SCREENING_REASONS.unverified`
  as the fallback. Capacity limits, slot release, and late-result handling stay
  in `05-ai-and-narrator`'s own tests.

## Traceability

| Requirement IDs | Component | Verification |
| --- | --- | --- |
| CON-MOD-01..03 | protocol, schemas, access | typecheck; `tests/tooling/typecheck-boundaries.test.ts` already enforces shared boundaries |
| CON-MOD-04, 05 | validation, projection, contract; helpers | `--listFiles` boundary test extended to the new server modules; review |
| CON-TYPE-01..07 | protocol | `protocol-constants.test.ts`; schema type equality |
| CON-CFG-01..04 | protocol, schemas | `config.test.ts` |
| CON-HELP-01..08 | protocol | `helpers*.test.ts`; Properties 13, 14 |
| CON-TEXT-01..06 | protocol | `text*.test.ts`; Properties 6, 7 |
| CON-VAL-01..11 | validation, schemas | `validation*.test.ts`; Properties 1–3, 5 |
| CON-RES-01..05 | validation, projection | `reserved*.test.ts`; Property 4 |
| CON-RES-06 | this design (D-09 accepted) | review |
| CON-SRV-01..05 | schemas | `server-schemas.test.ts` |
| CON-PUB-01..11 | projection | matrix, `game-end.test.ts`, Properties 8, 10–12, leak detector |
| CON-PRIV-01..10 | projection | matrix, Properties 9, 10, 12, leak detector |
| CON-EVT-01..07 | projection | `events.test.ts`, `game-end.test.ts`; Properties 11, 18 |
| CON-SNAP-01..04 | protocol, projection | `reconnect.test.ts`; Property 10 |
| CON-SEQ-01..03 | sequence fixtures | `sequences.test.ts` |
| CON-BRAIN-01..07 | agents/contract, fixtures | `brain-*.test.ts`; Properties 15, 16, 20 |
| CON-SCR-01..06 | agents/contract, fixtures | `screening*.test.ts`; Properties 19, 20; typecheck shows no provider import |
| CON-ACC-01..06 | access | `access*.test.ts`; Property 17 |
| CON-ACC-07 | `src/`, identity fixtures | review: no unverified identity or approval source; fixtures only in `tests/helpers/` |
| CON-TEST-01..07 | tests | failing controls in each privacy and conformance file; review checklist at close |
| CON-EVID-01..03 | completion record | final task |

## Steering

When the first task of this spec starts (CON-OD-10), `.kiro/steering/structure.md`
changes its active-spec line to `.kiro/specs/01-contracts/`, and
`tests/tooling/steering.test.ts` changes its active-spec check to accept the
spec named in `structure.md` when that folder exists. `protocol.md` already
matches `src/shared/**/*.ts` and `src/server/validation.ts`; no change is
needed there.

## Tasks

Implementation tasks are in `.kiro/specs/01-contracts/tasks.md`. The `.env`
isolation repair for the foundation tests (FU-02) is tracked in
`.kiro/specs/00-foundation/completion-record.md` and is not part of this spec.
