# Design Document: 02-rules-engine

## Overview

This design implements `.kiro/specs/02-rules-engine/requirements.md`. It adds the pure
rules, the timing module, the fixed narration, the per-seat game log, the mock
decision makers, and the `Game` object that runs a complete clock-driven game
through the `01-contracts` interfaces. Nothing here opens a socket, reads an
environment variable, or calls a provider. The room layer (`03`) supplies a
`GameHost`, a real `Clock`, and a random source; the AI spec (`05`) supplies real
Brains, a real Moderator, personalities, and the generated question pool.

Inputs: `build/03-game-rules.md` (all), `build/04-protocol-and-state.md` sections 2–5,
`build/05-ai-players-and-prompts.md` sections 1, 3, 4, 6, 12–14,
`build/06-narrator-screening-and-icebreaker.md` sections 1, 4, 5, 6.4–6.5,
`build/10-test-suite.md` ("Rules and hidden information", "Timing, challenges, and
cancellation", "Narrator and transcript", "Icebreaker"), `build/11-decisions-and-release-gates.md`
(D-01 to D-03, Q-01 to Q-04, Q-18), and the completed `01-contracts` code and record.

### Key design decisions

These resolutions incorporate the requested review corrections and match the
requirements decision table. Implementation remains a later step.

| ID | Resolution | Rationale |
| --- | --- | --- |
| ENG-OD-01 | `MockBrain`, `MockModerator`, built-in questions, `fallbackQuestion`, and `QuestionHistory` live here; real providers, the generated pool, personalities, prompts, and wrappers stay in `05` | The mock-play gate needs complete games without `05`; `05` plugs in through `BrainFactory`, `Moderator`, `PersonaSource`, `QuestionProvider` |
| ENG-OD-02 | This spec defines `Clock`, `GameHost`, and `GameServices`; `03` implements them over real timers and sockets | One seam for time, delivery, and decisions; no socket code in the engine |
| ENG-OD-03 | The room layer sends the "host ended the game" notice and moves everyone to the lobby after `abort()` | Lobby and host rules belong to `03` |
| ENG-OD-04 | End of game order: phase `game_over` and state push, then the `gameOver` narration, then the `game_over` message | No winner or public role/kind disclosure before `game_over`; authorized private disclosures remain permitted (CON-EVT-07) |
| ENG-OD-05 | Text that cleans to nothing is `passed`, not screened and not struck | `build/10`: "Punctuation alone is a pass" |
| ENG-OD-06 | A non-empty settled draft sets `submitted: true` and `sentText`, without a notice; first explicit send still gets "Sent." | Carry the behavior to `04-client-hud` |
| ENG-OD-07 | Separate segments for each turn, challenge call, challenge grant, accusation input, accusation display, and linger; one segment for the entire final vote. Unscaled 4 s buckets; partial bucket flushes at segment end with nominal end stamp | Partial flush is an explicit exception to normal boundary publication; no reactions during reviewing or gaps |
| ENG-OD-08 | The engine applies deadlines, signals, shape checks, and fallbacks itself | Defense in depth; scripted and raw implementations are safe |
| ENG-OD-09 | Timing constants and formulas in `src/server/timing.ts` | Importable without the engine |
| ENG-OD-10 | The engine takes any `() => number` random source; tests pass `mulberry32` | `03` chooses production randomness |
| ENG-OD-11 | The steering switch to this spec happens when its first implementation task starts | Same as `01-contracts` |

Additional resolved interpretations and specified public behavior:

- **Human blackout input window.** A human may pick at any time until the blackout's absolute end. Round boundaries inside a blackout matter to AI calls and to the displayed `blackoutRound`, not to human input.
- **Absolute deadlines everywhere.** Every window stores `startedAt` and `endsAt` from the Clock. Waiting is `waitUntil(endsAt)`. A late timer callback never extends that window. Expired rounds may be skipped, and observation timestamps may differ; Property 19 checks deadline safety and the outcome of timely accepted decisions, not identical traces under lag.

- **Live status hands.** Preserve immediate public status-vote hand updates for
  both humans and AI, including observable AI latency (ENG-STAT-03, 04).
- **Queue-time Audience.** Decide screening eligibility when the message is
  queued; later disconnection does not restart or replace its verdict.

## Architecture

```mermaid
flowchart LR
  subgraph Shared["src/shared (01-contracts)"]
    P[protocol.ts] --- S[schemas.ts]
  end
  subgraph Engine["src/server (this spec)"]
    L[logic.ts<br/>pure rules]
    T[timing.ts<br/>constants and formulas]
    N[narration.ts<br/>fixed templates]
    X[transcript.ts<br/>per-seat log]
    Q[questions.ts<br/>built-in questions, history]
    G[game.ts<br/>Game: lifecycle and phases]
    M[agents/mock-brain.ts<br/>agents/mock-moderator.ts]
  end
  subgraph C["01-contracts (server)"]
    J[projection.ts]
    B[agents/contract.ts]
  end
  G --> L & T & N & X & Q & J & B
  M --> B
  H[GameHost<br/>03 implements] <-- send / members / isConnected --> G
  K[Clock<br/>03 real, tests fake] --> G
  BF[BrainFactory, Moderator,<br/>PersonaSource, QuestionProvider<br/>05 implements] --> G
```

Data flow follows the visibility of the change. `push()` broadcasts only a public
state change: it builds `snapshot()`, calls `projectPublicState` once and
`projectPrivateState` per member, and sends `{ t: 'state', pub, priv }` through
`GameHost.send`. A private-only change uses `pushStateTo(memberId)` and never
causes a broadcast. Queueing an AI message sends no state. A human send, draft,
mark, early hand, grant choice, or blackout pick updates only its owner; changed
blackout partner projections go only to authorized affected Infiltrators, with
`blackout_signal` sent separately to its specified recipients. Unchanged private
requests do not trigger duplicate pushes. Events (`reveal`, `gesture`, `narration`, `notice`,
`accusations`, `votes`, `blackout_signal`, `game_over`) are built with the
`01-contracts` builders where one exists, validated against `ServerMessageSchema`
in tests, and sent to their recipients only.

### File inventory

| File | Responsibility | Requirements |
| --- | --- | --- |
| `src/server/timing.ts` | Constants of `build/03` section 19; `readingMs`, `voteAskMs`, `statusVoteMs`, `statusRequired`, `pauseMs` | ENG-RULE-06, 08, ENG-SVC-03 |
| `src/server/logic.ts` | `sanitizeConfig`, `assignSeats`, `speakingOrder`, `tallyAccusations`, `tallyVotes`, `checkWinner`, `resolveInfiltratorTarget`, `mentions` | ENG-CFG, ENG-SET, ENG-RULE |
| `src/server/narration.ts` | Every template of `build/06` section 5 and the notice texts of `build/03` sections 4, 18 as pure functions | ENG-NARR |
| `src/server/transcript.ts` | `Transcript` with `add*` methods and `renderFor(seat)` | ENG-TRANS |
| `src/server/questions.ts` | 2 × 16 built-in questions, `fallbackQuestion`, `createQuestionHistory`, `QuestionProvider` type | ENG-ICE |
| `src/server/services.ts` | Types: `Clock`, `Timer`, `GameHost`, `GameServices`, `GameOptions`, `PersonaSource`, `GameOutcome` | ENG-SVC |
| `src/server/game.ts` | `Game`: state, run loop, handlers, windows, AI orchestration, screening, snapshot | ENG-LIFE through ENG-PRIV |
| `src/server/agents/mock-brain.ts` | `MockBrain`, `createMockBrainFactory`, `neutralPersonas` | ENG-MOCK |
| `src/server/agents/mock-moderator.ts` | `MockModerator` (allow everything) | ENG-MOCK-04 |
| `tests/helpers/fake-clock.ts` | Fake `Clock` with `advance`, `pendingCount`, `settle` | ENG-TEST-01 |
| `tests/helpers/recording-host.ts` | `GameHost` that records per-member inboxes and a public log | ENG-TEST-01 |
| `tests/helpers/game-driver.ts` | Builds a Game with the fakes and Scripted_Doubles; step helpers; scripted human players | ENG-TEST-01, 02 |
| `tests/helpers/engine-oracles.ts` | Independent win, tally, order, and observation-by-step checks written from the brief | ENG-TEST-02, 06 |
| `tests/engine/*.test.ts` | The suites listed under Testing Strategy | ENG-TEST |

### Module names and reuse

The brief groups mocks with `agents/brain.ts` and `moderator.ts`, and questions
with `icebreaker.ts`. This spec deliberately uses `agents/mock-brain.ts`,
`agents/mock-moderator.ts`, and `questions.ts` so runtime mocks and deterministic
fallback data can ship before providers. These are module-location deviations,
not behavior changes. `05` imports the mocks, the 32 built-in questions,
`fallbackQuestion`, and `QuestionHistory`; it must not duplicate them.

No dependency is added. `package.json` and `package-lock.json` do not change.

## Components and Interfaces

### Services (`src/server/services.ts`)

```ts
export interface Timer { cancel(): void }
export interface Clock { now(): number; after(ms: number, fn: () => void): Timer }

export interface GameHost {
  members(): readonly string[];              // member ids in join order, seated or not
  isConnected(memberId: string): boolean;
  send(memberId: string, message: ServerMessage): void;
}

export interface PersonaSource { create(count: number, rng: () => number): Persona[] }
export interface QuestionProvider {
  request(side: InfiltratorSide, opts: { signal: AbortSignal; deadlineAt: number }): Promise<string | null>;
  prefetch?(side: InfiltratorSide): void;     // engine: intro; 03/05: room create/config change
}
export interface QuestionHistory { recent(side: InfiltratorSide): readonly string[]; record(side: InfiltratorSide, question: string): void }

export interface GameServices {
  clock: Clock; rng: () => number; pauseScale?: number;     // default 1
  brainFactory: BrainFactory; moderator: Moderator;
  personas: PersonaSource; history: QuestionHistory; questions?: QuestionProvider;
  screeningTimeoutMs?: number;                              // default 30_000
}
export interface GameOptions { roomCode: string; config: GameConfig; humanIds: readonly string[]; host: GameHost; services: GameServices }
export type GameOutcome = { kind: 'game_over'; winner: Team } | { kind: 'aborted' };
```

`humanIds` are the public player ids in join order (`SnapshotSeat.humanId`). The
Game does not learn accounts, tokens, or names.

`createQuestionHistory()` retains the latest 40 served questions per side and
returns immutable recent-list copies. `03` creates one server-wide instance and
injects it into every Game; `05` uses the same history for generated-pool
avoidance. Its provider adapter maps `request(side, { signal, deadlineAt })` to
`pool.take(side, max(0, deadlineAt - clock.now()), signal)`. Room creation and
ice-breaker-enabled config changes call pool prefetch in `03`/`05`; the engine
only triggers its own intro prefetch (ENG-ICE-03, 04, ENG-INTRO-04).

### Game (`src/server/game.ts`)

```ts
export class Game {
  constructor(options: GameOptions);                 // validates; throws RangeError (ENG-SVC-07)
  run(): Promise<GameOutcome>;                       // one call per Game; starts the intro
  handle(memberId: string, message: RoutedClientMessage): void;
  abort(): void;
  snapshot(): TableSnapshot;                         // fresh copy (ENG-PRIV-02)
  pushStateTo(memberId: string): void;               // reconnect (ENG-LIFE-12)
  readonly phase: Phase;
}
```

`handle` owns `say`, `accuse`, `vote`, `status_vote`, `blackout`, `gesture`,
`challenge`, `grant`. Unknown types and members without a seat are ignored.
Before dispatch, eliminated seats are denied every gameplay effect: an explicit
`say` receives only "You can only send during your speaking turn." during an
active game; drafts and all other eliminated-player actions remain silent.
Invalid-phase explicit speech uses ENG-TURN-04; every call after completion or
abort remains silent (ENG-LIFE-09, 10).
Every client-action state mutation is synchronous; asynchronous work only
resolves back into the Game through guarded callbacks (see Tokens and work).

### Pure rules (`src/server/logic.ts`, `src/server/timing.ts`)

```ts
sanitizeConfig(partial: unknown, base: GameConfig): GameConfig
assignSeats(humanIds: readonly string[], config: GameConfig, rng): SeatAssignment[]
  // SeatAssignment = { seat, codename, look: Look, role: Role, isAI: boolean, humanId: string | null }
speakingOrder(livingSeats: readonly number[], dayNumber: number): number[]
tallyAccusations(marks: {accuserSeat, targetSeat}[], livingSeats): AccusationResult
tallyVotes(candidates: readonly number[], hands: HandCount[]): { eliminatedSeat: number | null; tie: boolean }
checkWinner(seats: readonly {role: Role; alive: boolean}[]): Team | null
resolveInfiltratorTarget(picks: {seat, targetSeat}[], legalTargets: readonly number[], rng): number | null
mentions(text: string, codename: string): boolean
readingMs(text: string | null): number; voteAskMs(count: number, voteSeconds: number): number
statusVoteMs(voteSeconds: number): number; statusRequired(eligible: number): number; pauseMs(ms: number, scale: number): number
```

`mentions` builds the word match from the escaped codename with Unicode-aware word
boundaries (`(?<![\p{L}\p{N}_])name(?![\p{L}\p{N}_])` with the `iu` flags), so `Ash`
does not match in `ashamed` and `Cedar` does not match in `cedars`.

`assignSeats` order of draws, fixed so seeds are reproducible: (1) Hunter roles list
and its shuffle, (2) human order shuffle, (3) the entry list and its shuffle (position
is the seat), (4) codename shuffle, (5) colour shuffle, (6) one skin draw per seat in
seat order. Every shuffle is Fisher–Yates with `rng`.

`tallyVotes` takes the accused in ask order and the recorded hands; ties compare only
the maximum count.

### Narration (`src/server/narration.ts`)

Each template is a function returning `{ text: string; kind: NarrationKind; logged: boolean }`.
A variant is chosen by `rng`. A `nameList(names)` helper joins as "A, B and C". Functions:
`introText`, `blackoutFalls`, `lightsOnDeath`, `lightsOnNoDeath`, `statusVoteStart`,
`statusReport`, `statusVoteRejected`, `icebreakerStart`, `icebreakerDone`, `dayDiscussion`,
`challengeGranted`, `challengeKept`, `accuseStart`, `trialStart`, `noTrial`, `voteStart`,
`voteEliminated`, `voteNobody`, `gameOver`. Notice texts (`roleNotice`, `mastermindNotice`,
`examinationNotice`, `sentNotice`, `updatedNotice`, `struckNotice`, and the three send-error
notices, `challengeUsedNotice`) are in the same module. Tests assert every variant as a literal.

### Transcript (`src/server/transcript.ts`)

Entries are typed records (`say`, `phase`, `narration`, `challenge`, `thumbs`, `pick`,
`accusations`, `trial`, `vote`, `statusVote`, `statusReport`, `death`, `noDeath`,
`blackoutResult`, `private`, `intro`), each carrying a `visibility`: `all`,
`infiltrators`, or `seat:<n>`. `renderFor(seat)` filters by visibility, formats the lines
exactly as `build/05` section 6, replaces the viewer's own name with `{name} (you)`, and
never emits another seat's role or kind to an unauthorized viewer. Own-role
information, the Examiner's private results, and role-scoped Infiltrator knowledge
are permitted (ENG-TRANS-02, 03). `viewerIsInfiltrator(seat)` is decided by the Game when it adds the
entry (visibility is fixed at write time, from the seats' roles), so a later role change
cannot reveal earlier lines.

### Mock decision makers

`MockBrain(rng, { identity, challenges, latencyMs?, clock? })` implements the nine methods with the
probabilities and line lists of `build/05` section 14 (lists copied verbatim). `identity` is
`{ codename, role }`, required, because the mock must avoid itself and pick team-aware lines
and `Brain` contexts do not carry the seat's own codename or role. It reads only the context it
is given, plus that identity. `createMockBrainFactory(rng, { challenges, latencyMs?, clock? })`
returns a `BrainFactory` that fills `identity` from the seat's `BrainIdentity` and derives a
per-seat stream (`mulberry32(seedFrom(rng))`) at construction, so decision order does not couple
seats. `MockModerator.screen` resolves `{ allowed: true }` and rejects with the signal's reason
when the signal is already aborted (the Game maps that to the unverified strike).
`neutralPersonas(count)` returns a fixed persona list for tests.

Conformance. `runBrainConformance` and `runModeratorConformance` (`01-contracts`) test
wrappers: they check that a wrapper forwards context, budget, and signal to an inner decision
maker and maps its failures to the documented fallback. They do not apply to the mocks, which
have no inner decision maker. The mocks are checked directly (method coverage, result shapes,
documented behavior, cancellation, seeded determinism). The wrapper path is exercised by the
`01-contracts` reference wrapper in the engine's AI orchestration test (ENG-AI-07, task 10.5),
and the live capacity wrappers are tested in `05-ai-and-narrator`.

Recorded interpretations of `build/05` section 14 where the brief is silent. None changes
which team decides or how often; each keeps the stated probabilities.

- `react`: "names it or an ally" means the seat's own codename or an ally's codename appears in
  the message as a whole word, in any letter case (`mentions`).
- `blackoutSignal`: a tie for most-suggested goes to the earliest listed candidate; with no
  suggestion, or on the 20 % branch, the target is a uniformly random candidate.
- `accuse`: both the 35 % pass and the 70 % single fallback pick only from non-ally candidates
  other than itself, so the mock stays team-aware.
- `grant`: the 20 % keep branch returns `{ to: null }`; otherwise it picks among raised hands
  named in the message, or any raised hand. With no raised hand it returns `null`, which the
  engine treats as keeping the floor.
- `speak`: a defence (`defending: true`) is never silent. With no other living player, the
  mock returns `{ text: null }`.
- `challenge`: the mock applies only the 60 % gate and the `challenges` flag. Whether the
  message names the seat is checked by the Game (build/05 section 15).
- Latency: `latencyMs` is a fixed delay applied after the decision is drawn, on the injected
  Clock, and only when a Clock is supplied. It never changes the decision, so seeded results do
  not depend on it. The brief's "random latency (1.5 s)" is not modelled as a random draw
  because ENG-MOCK-01 specifies an optional latency and ENG-MOCK-02 requires identical decisions
  per seed.

## Data Models

The following records are engine-owned; only a copied `TableSnapshot` reaches the
projection layer. Services and decision interfaces are defined above.

### State

The Game keeps one mutable record `S` shaped like `TableSnapshot` plus private
bookkeeping that is not part of the snapshot:

| Group | Fields |
| --- | --- |
| Table | `roomCode`, `config`, `seats: SeatState[]` (adds `brain?`, `considered: Set<revealId>`, `reactionInFlight`) |
| Phase | `phase`, `dayNumber`, `phaseEndsAt`, `phaseToken`, `windowToken`, `discussionRound`, `blackoutRound`, `statusReportsRemaining`, `latestStatusReport` |
| Turn | `turn: { speakerSeat, endsAt, open, pending: Pending \| null, draft: Draft \| null, explicitSends }`, `upcomingSpeakers`, `lastReveal`, `reviewing` |
| Windows | `statusVote`, `icebreaker`, `challenge`, `earlyChallengeHands`, `challengesUsed`, `marks`, `accusationsRevealed`, `accusationResult`, `suspects`, `vote` |
| Blackout | `mastermindSeat`, `blackoutPicks`, `powerTargets`, `examinations`, `alliesIntroduced` |
| End | `winner` (internal until `game_over`), `outcome` |
| Machinery | `controller: AbortController` (game), `phaseController`, `windowController`, `timers: Set<Timer>`, `segment: Segment \| null`, `transcript`, `finished` |

`snapshot()` maps these fields one to one into a `TableSnapshot` and deep-copies them.
`Pending = { id, text, source: 'explicit' | 'draft', screening: ScreeningRun | null }`.
`ScreeningRun = { controller, phaseToken, windowToken, pendingId, startedAt,
deadlineAt, status: 'running' | 'done', verdict: ScreenVerdict | null }`.
`Draft = { text, receivedAt, revision, settleTimer }`; an explicit non-empty send
clears the earlier draft and cancels its timer, so only a later draft may replace
that explicit text at the buzzer.
`Segment = { id, phaseToken, startedAt, endsAt, index, requests }`; `index` is
derived from absolute time, and each bucket keeps the latest request per seat.

## Engine internals

The run loop coordinates the copied state, scoped work, and absolute deadlines.

### Tokens, work, and abort

The Game uses two token generations and a separate Segment identity. Entering or
leaving a phase increments `phaseToken`, aborts its controller, and invalidates
all children. Decision-window boundaries increment `windowToken` and abort only
window-scoped work; a 4-second reaction batch boundary changes neither token.
Closing turn input does not retire its screening scope: that ends after reveal.
An actual phase change also clears `lastReveal` so old text cannot cross phases.

| Work | Scope | Expiration |
| --- | --- | --- |
| `speak`, status vote, accuse, challenge/grant, AI Infiltrator round | phase + decision-window token | own budget/deadline, next decision window, actor elimination, abort |
| Guardian/Examiner `choose` | blackout phase token | own budget, blackout end, actor elimination, abort; not round boundaries |
| final `vote` decision and held answer | final-vote phase token | call budget for accepting a result; held choice survives later ask/hand windows until applied or phase exit |
| `react` | phase token + Segment id + reveal id | own budget, Segment end, superseding reveal, actor elimination, abort; not batch boundaries |
| screening | owning phase/window + pending-message id | original screening deadline, replacement, reveal, abort; not input close/reviewing |
| question request | game signal + ice breaker deadline | accepted question, deadline, abort; survives intro/status transitions |

```ts
type WorkScope =
  | { kind: 'game' }
  | { kind: 'phase'; phaseToken: number }
  | { kind: 'window'; phaseToken: number; windowToken: number }
  | { kind: 'segment'; phaseToken: number; segmentId: number; revealId: number }
  | { kind: 'screening'; phaseToken: number; windowToken: number; pendingId: number };
private work<T>(scope: WorkScope, deadlineAt: number, fallback: T,
  run: (signal: AbortSignal) => Promise<unknown>,
  accept: (value: unknown) => T | undefined,
  actorSeat?: number): Promise<T | undefined>;
```

Interface extensions (accepted in review of task 6.2):

- `actorSeat` (optional sixth argument): when given, a result is accepted only while that seat is
  alive. Elimination of the actor expires the call, and its result resolves `undefined` with no
  fallback, as for any expired scope.
- `game` scope (question request): live until abort or game over. It still obeys its own absolute
  `deadlineAt` (a live call whose deadline passes yields the fallback) and its signal aborts on
  abort and on every completion path. It is not retired by phase or window changes.
- `screening` scope: captures the phase token, the window token of the turn that owns the pending
  message, and the pending-message id. Closing turn input and entering reviewing change neither
  token, so screening survives both. It expires on replacement of the pending message
  (`beginPending`), on reveal (`retirePending`), at its original absolute screening deadline
  (`deadlineAt`, which the caller sets from `startedAt + screeningTimeoutMs` and never extends), on
  a phase or window change, and on abort.
- A `Segment` carries its own `AbortController`, so ending the Segment aborts its calls directly.
  `abort()` before `game_over` stops all sends; after `game_over` it changes nothing, and
  `pushStateTo` (reconnect) and the closing messages keep working (ENG-LIFE-05).

`work` checks the scope, actor, and `now() < deadlineAt` before accepting a result.
The scope guard includes its absolute end, even before its timer callback runs.
It uses a Clock timer for the remaining budget and aborts the call signal on
every completion path, including success. Rejection, timeout, or wrong shape in
a still-current scope yields the documented fallback. Scope expiry yields
`undefined`, which the caller ignores without applying a fallback to later work.
An abort-ignoring implementation cannot mutate a later decision. Non-positive
remaining budgets start no call. Stored final-vote choices are private until
their accused is asked about; ask-window changes cannot discard that choice.

`abort()` before `game_over` sets `finished`, aborts game/phase/window and pending
work controllers, cancels every timer, rejects waits with `GameAborted`, and
resolves `run()` as aborted. No later callback sends anything. After `game_over`,
abort preserves the final disclosure and normal closing order (ENG-LIFE-05).

### Waiting

`waitUntil(deadline)` returns a promise resolved by a Clock timer at `max(0, deadline − now)`,
registered in `timers`, and rejected on abort. Fixed pauses use `waitUntil(now + pauseMs(ms, scale))`.
Sequential windows compute `endsAt = startedAt + length` once and never re-derive it from
a later `now`.

### Main loop

```
run():
  setup (assignSeats, personas, brains, transcript, history) -> intro
  intro: phase=intro, announce introText, role notices, wait scaled INTRO_MS
  if !startWithDay: blackout(); lightsOn(); if winner -> over()
  loop:
    dayNumber++
    if reportsRemaining > 0: statusVote()
    discussion()            // ice breaker on Day 1 if on, else dayDiscussion
    accusations()
    if suspects.length === 0:
      dayResultNoTrial()    // scaled RESULT_MS; no extra win check
    else:
      trial(); finalVote()  // apply vote, checkWinner, day_result for scaled RESULT_MS
    if winner -> over()
    blackout(); lightsOn()  // checkWinner after erase; scaled LIGHTS_ON_MS; if winner -> over()
  over(): phase=game_over; push; announce gameOver; send game_over to every member
```

The win check runs after the final vote and after the erase only (ENG-LIGHT-02). When
a vote or erase leaves the game decided, the internal `winner` is set and the closing
pause (`day_result` or `lights_on`) still runs with `winner: null` in public state.

### Action table (`handle`)

| Message | Accepted when | Effect | Otherwise |
| --- | --- | --- | --- |
| `say` (explicit) | living speaker, turn open, now < `turnEndsAt` | clean, clear older draft/timer, replace pending, screen, private notice and `pushStateTo(sender)` | ENG-TURN-04 notice; eliminated: only-during-turn notice, no gameplay effect |
| `say` (`auto`) | living speaker, turn open, now < `turnEndsAt` | keep draft, arm settle timer; on queue, update only speaker private state | ignored, no notice |
| `status_vote` | living, phase `day_status_vote`, now < deadline, reports remain | raise/lower hand, push | ignored |
| `challenge` | living, eligible, discussion (not ice breaker), early (turn open) or call open | raise/lower hand | already floored: warn notice (ENG-CHAL-11); else ignored |
| `grant` | living holder, grant open | store choice if `null` (keep) or a raised living hand; an invalid seat never replaces the last accepted choice | ignored |
| `gesture` | living, allowed phase, open Segment, now < Segment deadline | keep latest request in the current absolute bucket | ignored, including reviewing and inter-segment gaps |
| `accuse` | living, `day_accuse`, now < deadline, target living and not self | idempotent set/clear by `accused`; private state to sender | ignored |
| `vote` | living, `day_vote`, ask window open, no earlier hand, not for self | raise (target = candidate) / lower (`null`, own current hand only) | ignored |
| `blackout` | living, `blackout`, role may act, now < blackout end | validate role target; owner-only state, authorized partner projections and signal recipients; no room-wide push | ignored |

### Phase algorithms

**Intro.** Enter phase `intro`; `phaseEndsAt = start + pauseMs(INTRO_MS, scale)`;
`announce(introText)`; send each human `roleNotice`; if `icebreaker`, set
`icebreakerDeadline = start + pauseMs(ICEBREAKER_WAIT_MS, scale)` and
call `questions.prefetch?.(side)` when an Audience exists; `push()`; `waitUntil(phaseEndsAt)`.

**Status vote.** Enter phase and open its decision window; build `statusVote { raisedSeats: [], eligible, required, open: true, resolved: false, approved: null }`;
`endsAt = now + statusVoteMs`; announce `statusVoteStart`; for each living AI with an Audience
start one window-scoped `work` call (budget `windowMs − min(300, 10 % of windowMs)`; absent method or failure
abstains); `waitUntil(endsAt)`; close the window (`open = false`), count living raised hands,
resolve, announce the right result, update `latestStatusReport`, `statusReportsRemaining`, the
Transcript; keep the result for scaled `RESULT_MS`. Human hands apply while `now < endsAt`.
Human and AI hand changes publish immediately, preserving the live status-hand rule.

**Ice breaker.** Enter the discussion phase; question source as ENG-ICE-02; `icebreaker = { question }` pushed;
announce `icebreakerStart`; `discussionRound = 0`; run one turn per living seat in `speakingOrder`
(kind `icebreaker`); announce `icebreakerDone`.

**Turn (`runTurn(seat, kind, lengthMs, ctx)`).**

1. Open a decision window; set `turn`, clear drafts and early hands; open the
   reaction Segment `[now, turn.endsAt)`; broadcast the public turn change.
2. For an AI seat with an Audience, start window-scoped `speak` with budget
   `lengthMs - min(2000, 0.1 × lengthMs)`; accept and queue only while input is
   open and the owning token is current. AI queueing pushes no state.
3. Draft changes arm a settle timer for `DRAFT_SETTLE_MS`. Settling a non-empty
   draft queues it silently and updates only the human speaker's private state.
   A non-empty explicit send cancels and clears any older unsettled draft/timer;
   a subsequently received draft may still win after settling or at input close.
4. Wait until the absolute `turn.endsAt` and close input. Apply the eligible
   non-empty buzzer draft rule; end the Segment and flush gestures before reveal.
5. If the final pending screening has not settled, set `reviewing = true`, push
   the public change, and wait only until its original `deadlineAt` or verdict.
   Keep that pending-message scope valid. Reviewing has no reaction Segment.
6. Reveal the final allowed text, strike, or pass. Set `lastReveal`, clear
   reviewing, broadcast `reveal`, log it, send a strike notice only now to its
   speaker if blocked, and broadcast state. Retire the turn scope after reveal.

`queue(text, source)` ignores cleaned-empty text without erasing an older pending
message. Otherwise it aborts the old screening and creates a fresh `Pending` id.
Evaluate Audience now: start screening if present, or store `noAudience` without
a call. Do not reconsider that eligibility at reveal. Human queueing updates
only that speaker's private `submitted`/`sentText`; drafts send no notice. AI
queueing sends no state to anyone (ENG-LIFE-08).

**Screening adapter (`screen(pending)`).** Build `ScreenInput` and record
`startedAt = clock.now()` and `deadlineAt = startedAt + screeningTimeoutMs` for
this candidate. Invoke `moderator.screen` with the same remaining budget and
an abort signal. Validate the strict result union; normalize a blank blocked
reason to `emptyReason`; map throws, rejections, invalid shapes, and timeouts to
`unverified`. Preserve valid blocked reasons, including `busy` from a later
wrapper. Guard storage by owning scope, pending id, deadline, and game liveness.
A replaced candidate is canceled silently; no `replaced` strike is emitted.
The required Moderator has no separate `unavailable` startup branch: inability
to start maps to `unverified`. The contract constants themselves do not change.
A verdict arriving during reviewing is valid before its original deadline;
the strike notice is deferred until reveal (ENG-SCR-01..10).

**Reaction windows.** Each Segment has `[startedAt, endsAt)`, an id, and 4,000 ms
buckets anchored to `startedAt`; bucket width is never scaled. Its scheduled
timer flushes a full bucket in ascending seat order, stamped with the nominal
end, and logs those gestures. After a delayed callback, reconcile the overdue
buckets before accepting requests into the bucket containing `now()`; never
backdate a new request into an expired bucket. `endSegment()` flushes a remaining
partial bucket at Segment end using its nominal end stamp, cancels its timer,
and aborts Segment work. This is the explicit early-publication exception and
must run before the next reveal/phase output, even when the stamp is later.

At each bucket opening, mark `(seat, revealId)` considered before drawing the
probability gate. One reaction call per seat/reveal uses the Segment scope and
budget `min(10000, segment.endsAt - now() - 100)`. A reply before Segment end may
enter a later current bucket of that same Segment; Segment end, a superseding
reveal, elimination, or abort discards it. Human reactions remain allowed in
challenge call/grant Segments; AI reaction calls do not run there.

| Segment | Starts | Ends |
| --- | --- | --- |
| Each discussion/ice-breaker/defence/challenge turn | input opens | fixed input deadline, before any reviewing/reveal |
| Each challenge call | call opens | call deadline |
| Each challenge grant | grant opens | grant deadline |
| Accusation input | accusation window opens | accusation deadline, before tally publication |
| Accusation-result display (separate) | after tally/result publication | scaled `LINGER_MS` display deadline |
| Each post-discussion/post-trial linger | after the last reveal and optional challenge resolution | scaled `readingMs` deadline for the latest visible reveal |
| Whole final vote | final-vote phase opens | last hand display ends, before results/`day_result` |

There is no Segment while reviewing or between the listed intervals. The final
vote retains one Segment across all accused ask windows and hand displays.
If the day's final discussion triggers a challenge answer, linger uses that
answer's reveal and text; otherwise it uses the holder's last reveal.

**Challenge.** After a revealed discussion message: compute `eligible` (ENG-CHAL-02); if empty, skip.
Call: open a window-scoped decision and its own reaction Segment; `challenge = { stage: 'call', holderSeat, raisedSeats: eligible early hands, … }` — early hands
are promoted to the call's raised set at the call's start and published only at the grant; AI hands from
`mentions` via `work`; `waitUntil(callEnd)`; if no hand, clear and return. Grant: end the call Segment, open a new decision window and Segment; stage `grant`, raised hands
published sorted; holder choice via `grant` message or `brain.grant` within `work`; `waitUntil(grantEnd)`;
resolve (ENG-CHAL-06: revalidate the accepted choice at the close; if it is `null`, absent, or no longer a raised living hand the holder keeps the floor; an AI holder with no usable answer, including when no call started because there was no Audience, gives the floor to the first raised hand its message named, else keeps it) and either announce `challengeKept` or run the answer turn with `challengeTo`.
Afterwards `upcomingSpeakers` is recomputed from the holder (ENG-CHAL-09).

**Accusations.** Enter `day_accuse`; open an accusation decision window and reaction Segment; announce `accuseStart`; one `work` accuse call per living AI;
`waitUntil(endsAt)`; end/flush the accusation-input Segment; tally; set `accusationResult`, `suspects`, `accusationsRevealed = true`; send `accusations`;
push; open a separate result-display Segment and `waitUntil(now + pauseMs(LINGER_MS, scale))`.

**Trial and final vote.** As ENG-TRIAL and ENG-VOTE. Enter `day_vote` once and
open one reaction Segment covering all ask windows and scaled hand displays.
Each AI `vote` call starts once before the first name (budget `firstAskMs - 1000`)
with the phase token. Store the validated answer privately, then apply it when
that accused is asked about. Per-accused decision-window changes do not invalidate
the call or held choice. Each ask uses `[t, t + askMs)` and closes before the
scaled `HANDS_MS` display. Final hands remain immutable. End/flush the vote
Segment before publishing results and entering `day_result`.

**Blackout.** Enter the blackout phase once; open a new decision window per AI round. At the start: number `dayNumber + 1`; announce; clear day data; refresh the
Mastermind; mark allies introduced; start Guardian and Examiner AI `choose` calls with the phase token (budget `blackoutMs - 1000`), so round changes do not discard them.
Human picks remain open throughout `[T0, blackoutEnd)` (test round 1, round 2, `blackoutEnd - 1`, and rejection at `blackoutEnd`).
Round loop with absolute deadlines `T0 + (r + 1) × roundMs`: `blackoutRound = r + 1`; use window-scoped work for AI Infiltrators in the
suggestion or decision call set (skipped when `now ≥ roundEnd`); `waitUntil(roundEnd)`. The erase target is the
Mastermind's last pick (humans) or the AI Mastermind's decision, falling back to `resolveInfiltratorTarget` (AI).
At the end: examination result, erase or shield, `lights_on`.

**Lights on and game over.** As ENG-LIGHT and ENG-OVER; `over()` order is fixed by ENG-OD-04.

### Snapshot mapping

`snapshot()` fills `TableSnapshot` as follows (fields not listed map directly): `turn` is `null`
outside a turn; `statusVote` is present only during the status vote window and for its result;
`challenge` carries `raisedSeats` (early hands are in `earlyChallengeHands` until the call opens);
`vote.ballots` are the recorded hands of the day; `blackoutPicks` and `powerTargets` are cleared when a
blackout ends; `examinations` accumulate for the game; `winner` is the internal decided winner (hidden by
the projection until `game_over`); in an aborted game `snapshot().phase` stays at the phase it was aborted
in, and the room layer, not the Game, moves the room to `lobby`. Clear `lastReveal`
on each actual phase transition; keep it through same-phase challenges/linger.
Window changes never clear authorized persistent examination results.

### Message recipients

| Message | Recipients |
| --- | --- |
| `state` | every member for a public change; only affected authorized members for private-only changes; one member for reconnect |
| `reveal`, `gesture`, `narration`, `accusations`, `votes`, `game_over` | every member |
| `notice` | the single recipient named in the requirement |
| `blackout_signal` | `blackoutSignalRecipients(snapshot, fromSeat)` after the sender passes ENG-LIFE-10 |

Humans in `GameHost.members()` without a seat receive the same broadcasts and an empty private state.

## Error Handling

| Condition | Behavior | Requirement |
| --- | --- | --- |
| Invalid table at construction | `RangeError` with the `validateTable` message; no timers | ENG-SVC-07 |
| Brain call rejects, times out, or returns the wrong shape | `BRAIN_FALLBACKS[method]`; signal aborted | ENG-AI-02 |
| Moderator rejects, times out, returns an invalid verdict | strike with `SCREENING_REASONS.unverified` | ENG-SCR-06 |
| Brain or Moderator result arrives after its declared scope, pending id, or deadline expires, or abort | ignored; no fallback applied to a later decision | ENG-LIFE-03, ENG-AI-05, ENG-SCR-08 |
| `handle` from an eliminated or seatless member | no gameplay effect; active-game explicit `say` from eliminated seat gets only the private turn notice; all seatless actions and invalid drafts are silent | ENG-LIFE-09, ENG-LIFE-10, ENG-TURN-04 |
| Question provider slow, failing, or aborted | built-in `fallbackQuestion` at the deadline | ENG-ICE-02 |
| `GameHost.send` throws | caught and ignored per member; the game continues (a dead socket must not stop the clock) | ENG-SVC-05 |
| Abort | `run()` resolves `{ kind: 'aborted' }`; no further `send` | ENG-LIFE-04 |

## Correctness Properties

*Each property is checked with fast-check (at least 100 runs) and tagged
`// Feature: 02-rules-engine, Property <n>: <title>`. Generators and oracles are
written independently of the code under test.*

### Property 1: Seat assignment invariants

For every legal table in both modes (4–16 players, Guardian and Examiner toggles), seats are unique and 0..N−1, each human id appears once, role counts match the thresholds (Guardian at ≥3 Hunters, Examiner at ≥4), Infiltrators are exactly the AI (mode `ai`) or exactly the humans (mode `humans`), and codenames and colours are unique. *Validates ENG-SET-01..05.*

### Property 2: Speaking order

The order is a rotation of the sorted living seats by `(day−1) mod n`; it is a permutation; dead seats are skipped at turn time. *ENG-RULE-01.*

### Property 3: Accusation tally oracle

`tallyAccusations` equals an independent count for random marks, including dead accusers, duplicates, self-marks. *ENG-RULE-02.*

### Property 4: Vote tally oracle

Plurality, ties, all-abstain, and a single hand against abstentions. *ENG-RULE-03.*

### Property 5: Win check oracle

Hunters at zero Infiltrators; Infiltrators at parity or more; Guardian and Examiner count as Hunters. *ENG-RULE-04.*

### Property 6: Timing formulas

`voteAskMs`, `readingMs`, `statusVoteMs`, `statusRequired` match literal tables over their domains. *ENG-RULE-06.*

### Property 7: Config merging

`sanitizeConfig` output is always within limits, never mutates its inputs, is idempotent for a valid config, and applies the automatic AI count only when specified. *ENG-CFG-01..04.*

### Property 8: Determinism

The same seed, services, and scripted inputs give identical outbound traces (messages, order, timestamps) and outcome. *ENG-SVC-04.*

### Property 9: Speech latency masking

For generated delivery times of the same final human/AI text, with all final
screening verdicts settled before turn end, hold the table, other accepted
inputs, verdicts, and reaction requests constant. The timestamped message trace
to every member except the speaker must be identical. Compare reveal time/text
and public pushes; assert separately that no other member receives a private
submission push. Speaker acknowledgments/state may vary with submission time.
Cases entering reviewing are checked separately for the original bounded
screening deadline, not identical trace timing. *Validates ENG-TURN-02, 03,
ENG-LIFE-08, ENG-SCR-03, ENG-TEST-04.*

### Property 10: Deadline boundary

For every window type, an action at `deadline − 1` is accepted and at `deadline` is rejected, whether or not the timer callback has run. *ENG-SVC-02.*

### Property 11: Stale work

A Brain or Moderator result delivered after its declared scope/deadline expires, its pending message is replaced, or abort leaves the trace identical to the no-result baseline. A final pending verdict during reviewing before its original deadline is a contrasting valid case; phase-scoped power/vote decisions and same-Segment reactions survive their allowed subwindow changes. *ENG-LIFE-03, ENG-AI-05, ENG-SCR-08.*

### Property 12: Abort anywhere

Abort at a random pre-game-over fake-clock time ends with `{ kind: 'aborted' }`, no later message or final disclosure, no pending timers, and every signal aborted. Earlier authorized own-role notices and private examination/blackout knowledge remain permitted; the abort discloses no additional role, kind, or winner. *ENG-LIFE-04.*

### Property 13: Whole-game privacy

After every step, each recipient's `state` equals the projection of the oracle observation; sentinel strings in Brain notes, personas, and unrevealed text appear in no message outside their permitted recipient. *ENG-PRIV, ENG-TEST-06.*

### Property 14: Transcript visibility

Infiltrator-only lines appear only in Infiltrators' renderings; examination lines only for the Examiner; no rendering contains another seat's role or kind for an unauthorized viewer before game over. Authorized examination and Infiltrator-only knowledge are explicit positive cases. *ENG-TRANS-02, 03.*

### Property 15: Narration facts

Every variant of every template renders with correct names, counts, plurals, and winning kind; the same facts reach the Transcript. *ENG-NARR.*

### Property 16: Complete games

For generated tables, seeds, and mock decisions, a game reaches `game_over` with the oracle winner; living counts never increase; at most one blackout erase and one vote elimination per cycle; hands are final; status reports never exceed two. *ENG-TEST-02.*

### Property 17: Question history

Across successive games sharing one history, no built-in question repeats until all 16 of a mode were served, then reuse continues without failure; modes never mix. *ENG-ICE-03, 04.*

### Property 18: Reaction batching

Gestures publish only at window boundaries (or the flushed segment end), in ascending seat order, one per seat, stamped with the nominal window end. *ENG-REACT-02, 03.*

### Property 19: Deadline safety under clock lag

Generate forward jumps with `setNowWithoutTimers`, then deliver input/results
before separately draining overdue callbacks at the same current time. Stored
window deadlines never move forward because a callback ran late. Inputs at or
after the absolute deadline, overdue AI results, and expired blackout-round
work cannot act; round endpoints remain anchored to blackout start. For fixed
timely accepted picks/ballots and tie-breaking draws, resolution equals the
independent rules oracle. Do not require equal traces, intermediate pushes, or
outcomes when lag skips different AI decision opportunities. Also contrast
ordinary `advance` through timers with lag-mode draining, proving the fixture
models both cases. *Validates ENG-SVC-02, ENG-LIFE-11, ENG-TEST-01, 04.*

### Property 20: Hidden-count leakage

A rejected status vote publishes no counts; a status report publishes exactly the counts at the time and is unchanged by later deaths. *ENG-STAT-06, 07.*

## Testing Strategy

Tests live in `tests/engine/` and use only `tests/helpers/` fixtures. They run
offline, open no sockets, use no real time, and never read the Project-root `.env`.

Fixtures:

- **Fake clock** (`createFakeClock(startMs)`): `now()`, `after()`, `advance(ms)` (runs due timers in time order, ties in creation order, awaiting a microtask settle between timers so promise continuations run before the next timer), `advanceTo(time)`, `setNowWithoutTimers(time)` (forward-only lag mode),
  `drainDueTimers()` (executes overdue callbacks without rewinding `now()`),
  `pendingCount()`, `nextDueAt()`. Ordinary `advance` and lag mode have distinct
  self-tests; no whole-trace equivalence is assumed between them.
- **Recording host**: per-member inboxes, a public log of broadcasts, connection toggles, and helpers `messagesTo(id, t)`; optional throwing `send` for the dead-socket case.
- **Game driver**: `createGame({ mode, humans, ais, seed, brain, moderator, config })` returning `{ game, clock, host, run, humanBySeat, aiSeats }`; `advanceToPhase(phase)`, `advanceThroughTurn()`, `sendAs(seat, message)` (maps a seat to its human id), and scripted human players with a deterministic policy (say a line each turn, accuse by a rule, vote by a rule, pick a target) for complete games.
- **Scripted Brain and Moderator** from `01-contracts`, extended in the driver with deferred, malformed, rejecting, and abort-ignoring replies; the reference wrapper to exercise the wrapper path (ENG-AI-07).
- **Engine oracles** (`engine-oracles.ts`): win, tallies, speaking order, step-by-step observation checks, written from the brief tables.

| File | Covers |
| --- | --- |
| `rules-config.test.ts`, `rules-setup.test.ts` | `sanitizeConfig`, `assignSeats`, thresholds, seeding (ENG-CFG, ENG-SET) |
| `rules-tally.test.ts`, `rules-order.test.ts`, `timing.test.ts` | tallies, win check, order, mentions, formulas (ENG-RULE) |
| `rules.property.test.ts` | Properties 1–7 |
| `narration.test.ts`, `narration.property.test.ts` | every template, variant, plural (ENG-NARR; Property 15) |
| `transcript.test.ts` | line formats, authorized private role/kind knowledge, no unauthorized disclosure (ENG-TRANS; Property 14) |
| `questions.test.ts` | built-in lists, fallback, history, exhaustion (ENG-ICE; Property 17) |
| `lifecycle.test.ts` | phase order, day numbering, tokens, abort, audience, restart (ENG-LIFE, ENG-OVER) |
| `intro-status.test.ts` | intro notices, status vote in both modes and through the reference wrapper (ENG-INTRO, ENG-STAT; Property 20) |
| `turns.test.ts`, `screening.test.ts` | send, replace, drafts, errors, latency masking, reviewing, strikes (ENG-TURN, ENG-SCR; Property 9) |
| `challenge.test.ts`, `reactions.test.ts`, `linger.test.ts` | ENG-CHAL, ENG-REACT, ENG-LING (Property 18) |
| `accusation-vote.test.ts` | ENG-ACC, ENG-TRIAL, ENG-VOTE |
| `blackout.test.ts` | ENG-BLK, ENG-LIGHT in both modes, Mastermind, shield, examine, lag (Property 19) |
| `privacy.test.ts` | whole-game observation and sentinel checks with failing controls (ENG-PRIV; Property 13) |
| `deadlines.test.ts`, `cancellation.test.ts` | boundary and stale-work properties (Properties 10–12) |
| `mock-brain.test.ts` | ENG-MOCK probabilities with seeded injection, both sides of each gate |
| `full-games.test.ts`, `full-games.property.test.ts` | ENG-TEST-02; Properties 8, 16 |

Failing controls (ENG-TEST-07): a test-local engine variant or wrapper for each check, built by
subclassing or wrapping the `GameHost`/services (an early reveal, a host that leaks a role in a
`narration`, a Moderator that settles after the abort, a Brain whose late result is applied, a
`send` that discloses `winner` in `lights_on`), each rejected by the same check.

## Traceability

This area overview is supplemented by the per-ID index below. Each future leaf
task must cite the individual ENG requirement IDs it implements and verifies,
name its design sections, and cover every criterion; an area prefix alone does
not establish coverage. Acceptance and contrasting cases must name the same
criterion where appropriate.

| Area | Primary components | Primary tests |
| --- | --- | --- |
| ENG-MOD, ENG-SVC | `services.ts`, `game.ts` | `lifecycle`, driver self-tests |
| ENG-CFG, ENG-SET, ENG-RULE | `logic.ts`, `timing.ts` | `rules-*`, `rules.property` |
| ENG-LIFE, ENG-OVER | `game.ts` | `lifecycle`, `cancellation`, `deadlines` |
| ENG-INTRO, ENG-STAT, ENG-ICE | `game.ts`, `questions.ts`, `narration.ts` | `intro-status`, `questions` |
| ENG-TURN, ENG-SCR, ENG-LING | `game.ts` | `turns`, `screening`, `linger` |
| ENG-CHAL, ENG-REACT | `game.ts` | `challenge`, `reactions` |
| ENG-ACC, ENG-TRIAL, ENG-VOTE | `game.ts` | `accusation-vote` |
| ENG-BLK, ENG-LIGHT | `game.ts` | `blackout` |
| ENG-NARR, ENG-TRANS | `narration.ts`, `transcript.ts` | `narration`, `transcript` |
| ENG-AI, ENG-MOCK | `game.ts`, `agents/mock-brain.ts` | `cancellation`, `mock-brain`, `full-games` |
| ENG-PRIV | `game.ts` over `projection.ts` | `privacy` |
| ENG-TEST, ENG-EVID | `tests/helpers/*` | the whole suite, Completion_Record |

### Per-requirement coverage index

Every row identifies the responsible design sections and planned validation.

| Requirement | Design sections | Planned validation |
| --- | --- | --- |
| ENG-MOD-01 | File inventory; Services | lifecycle; driver self-tests |
| ENG-MOD-02 | File inventory; Services | lifecycle; driver self-tests |
| ENG-MOD-03 | File inventory; Services | lifecycle; driver self-tests |
| ENG-MOD-04 | File inventory; Services | lifecycle; driver self-tests |
| ENG-MOD-05 | File inventory; Services | lifecycle; driver self-tests |
| ENG-MOD-06 | File inventory; Services | lifecycle; driver self-tests |
| ENG-SVC-01 | Services; Waiting; Tokens, work, and abort | lifecycle; deadlines; fixture self-tests |
| ENG-SVC-02 | Services; Waiting; Tokens, work, and abort | lifecycle; deadlines; fixture self-tests |
| ENG-SVC-03 | Services; Waiting; Tokens, work, and abort | lifecycle; deadlines; fixture self-tests |
| ENG-SVC-04 | Services; Waiting; Tokens, work, and abort | lifecycle; deadlines; fixture self-tests |
| ENG-SVC-05 | Services; Waiting; Tokens, work, and abort | lifecycle; deadlines; fixture self-tests |
| ENG-SVC-06 | Services; Waiting; Tokens, work, and abort | lifecycle; deadlines; fixture self-tests |
| ENG-SVC-07 | Services; Waiting; Tokens, work, and abort | lifecycle; deadlines; fixture self-tests |
| ENG-SVC-08 | Services; Waiting; Tokens, work, and abort | lifecycle; deadlines; fixture self-tests |
| ENG-SVC-09 | Services; Waiting; Tokens, work, and abort | lifecycle; deadlines; fixture self-tests |
| ENG-CFG-01 | Pure rules | rules-config; rules.property |
| ENG-CFG-02 | Pure rules | rules-config; rules.property |
| ENG-CFG-03 | Pure rules | rules-config; rules.property |
| ENG-CFG-04 | Pure rules | rules-config; rules.property |
| ENG-SET-01 | Pure rules; State | rules-setup; rules.property |
| ENG-SET-02 | Pure rules; State | rules-setup; rules.property |
| ENG-SET-03 | Pure rules; State | rules-setup; rules.property |
| ENG-SET-04 | Pure rules; State | rules-setup; rules.property |
| ENG-SET-05 | Pure rules; State | rules-setup; rules.property |
| ENG-SET-06 | Pure rules; State | rules-setup; rules.property |
| ENG-SET-07 | Pure rules; State | rules-setup; rules.property |
| ENG-SET-08 | Pure rules; State | rules-setup; rules.property |
| ENG-SET-09 | Pure rules; State | rules-setup; rules.property |
| ENG-RULE-01 | Pure rules; File inventory | rules-tally; rules-order; timing; rules.property |
| ENG-RULE-02 | Pure rules; File inventory | rules-tally; rules-order; timing; rules.property |
| ENG-RULE-03 | Pure rules; File inventory | rules-tally; rules-order; timing; rules.property |
| ENG-RULE-04 | Pure rules; File inventory | rules-tally; rules-order; timing; rules.property |
| ENG-RULE-05 | Pure rules; File inventory | rules-tally; rules-order; timing; rules.property |
| ENG-RULE-06 | Pure rules; File inventory | rules-tally; rules-order; timing; rules.property |
| ENG-RULE-07 | Pure rules; File inventory | rules-tally; rules-order; timing; rules.property |
| ENG-RULE-08 | Pure rules; File inventory | rules-tally; rules-order; timing; rules.property |
| ENG-RULE-09 | Pure rules; File inventory | rules-tally; rules-order; timing; rules.property |
| ENG-LIFE-01 | Tokens, work, and abort; Main loop; Message recipients | lifecycle; cancellation; deadlines; privacy |
| ENG-LIFE-02 | Tokens, work, and abort; Main loop; Message recipients | lifecycle; cancellation; deadlines; privacy |
| ENG-LIFE-03 | Tokens, work, and abort; Main loop; Message recipients | lifecycle; cancellation; deadlines; privacy |
| ENG-LIFE-04 | Tokens, work, and abort; Main loop; Message recipients | lifecycle; cancellation; deadlines; privacy |
| ENG-LIFE-05 | Tokens, work, and abort; Main loop; Message recipients | lifecycle; cancellation; deadlines; privacy |
| ENG-LIFE-06 | Tokens, work, and abort; Main loop; Message recipients | lifecycle; cancellation; deadlines; privacy |
| ENG-LIFE-07 | Tokens, work, and abort; Main loop; Message recipients | lifecycle; cancellation; deadlines; privacy |
| ENG-LIFE-08 | Tokens, work, and abort; Main loop; Message recipients | lifecycle; cancellation; deadlines; privacy |
| ENG-LIFE-09 | Tokens, work, and abort; Main loop; Message recipients | lifecycle; cancellation; deadlines; privacy |
| ENG-LIFE-10 | Tokens, work, and abort; Main loop; Message recipients | lifecycle; cancellation; deadlines; privacy |
| ENG-LIFE-11 | Tokens, work, and abort; Main loop; Message recipients | lifecycle; cancellation; deadlines; privacy |
| ENG-LIFE-12 | Tokens, work, and abort; Main loop; Message recipients | lifecycle; cancellation; deadlines; privacy |
| ENG-INTRO-01 | Phase algorithms: Intro; Narration | intro-status |
| ENG-INTRO-02 | Phase algorithms: Intro; Narration | intro-status |
| ENG-INTRO-03 | Phase algorithms: Intro; Narration | intro-status |
| ENG-INTRO-04 | Phase algorithms: Intro; Narration | intro-status |
| ENG-STAT-01 | Phase algorithms: Status vote; Snapshot mapping | intro-status |
| ENG-STAT-02 | Phase algorithms: Status vote; Snapshot mapping | intro-status |
| ENG-STAT-03 | Phase algorithms: Status vote; Snapshot mapping | intro-status |
| ENG-STAT-04 | Phase algorithms: Status vote; Snapshot mapping | intro-status |
| ENG-STAT-05 | Phase algorithms: Status vote; Snapshot mapping | intro-status |
| ENG-STAT-06 | Phase algorithms: Status vote; Snapshot mapping | intro-status |
| ENG-STAT-07 | Phase algorithms: Status vote; Snapshot mapping | intro-status |
| ENG-STAT-08 | Phase algorithms: Status vote; Snapshot mapping | intro-status |
| ENG-STAT-09 | Phase algorithms: Status vote; Snapshot mapping | intro-status |
| ENG-ICE-01 | Services; Phase algorithms: Ice breaker; Module names and reuse | questions; turns; cancellation |
| ENG-ICE-02 | Services; Phase algorithms: Ice breaker; Module names and reuse | questions; turns; cancellation |
| ENG-ICE-03 | Services; Phase algorithms: Ice breaker; Module names and reuse | questions; turns; cancellation |
| ENG-ICE-04 | Services; Phase algorithms: Ice breaker; Module names and reuse | questions; turns; cancellation |
| ENG-ICE-05 | Services; Phase algorithms: Ice breaker; Module names and reuse | questions; turns; cancellation |
| ENG-ICE-06 | Services; Phase algorithms: Ice breaker; Module names and reuse | questions; turns; cancellation |
| ENG-ICE-07 | Services; Phase algorithms: Ice breaker; Module names and reuse | questions; turns; cancellation |
| ENG-ICE-08 | Services; Phase algorithms: Ice breaker; Module names and reuse | questions; turns; cancellation |
| ENG-TURN-01 | Action table; Phase algorithms: Turn | turns; screening; deadlines |
| ENG-TURN-02 | Action table; Phase algorithms: Turn | turns; screening; deadlines |
| ENG-TURN-03 | Action table; Phase algorithms: Turn | turns; screening; deadlines |
| ENG-TURN-04 | Action table; Phase algorithms: Turn | turns; screening; deadlines |
| ENG-TURN-05 | Action table; Phase algorithms: Turn | turns; screening; deadlines |
| ENG-TURN-06 | Action table; Phase algorithms: Turn | turns; screening; deadlines |
| ENG-TURN-07 | Action table; Phase algorithms: Turn | turns; screening; deadlines |
| ENG-TURN-08 | Action table; Phase algorithms: Turn | turns; screening; deadlines |
| ENG-TURN-09 | Action table; Phase algorithms: Turn | turns; screening; deadlines |
| ENG-TURN-10 | Action table; Phase algorithms: Turn | turns; screening; deadlines |
| ENG-SCR-01 | Phase algorithms: Turn; Screening adapter; Error Handling | screening; cancellation; deadlines |
| ENG-SCR-02 | Phase algorithms: Turn; Screening adapter; Error Handling | screening; cancellation; deadlines |
| ENG-SCR-03 | Phase algorithms: Turn; Screening adapter; Error Handling | screening; cancellation; deadlines |
| ENG-SCR-04 | Phase algorithms: Turn; Screening adapter; Error Handling | screening; cancellation; deadlines |
| ENG-SCR-05 | Phase algorithms: Turn; Screening adapter; Error Handling | screening; cancellation; deadlines |
| ENG-SCR-06 | Phase algorithms: Turn; Screening adapter; Error Handling | screening; cancellation; deadlines |
| ENG-SCR-07 | Phase algorithms: Turn; Screening adapter; Error Handling | screening; cancellation; deadlines |
| ENG-SCR-08 | Phase algorithms: Turn; Screening adapter; Error Handling | screening; cancellation; deadlines |
| ENG-SCR-09 | Phase algorithms: Turn; Screening adapter; Error Handling | screening; cancellation; deadlines |
| ENG-SCR-10 | Phase algorithms: Turn; Screening adapter; Error Handling | screening; cancellation; deadlines |
| ENG-CHAL-01 | Action table; Phase algorithms: Challenge | challenge |
| ENG-CHAL-02 | Action table; Phase algorithms: Challenge | challenge |
| ENG-CHAL-03 | Action table; Phase algorithms: Challenge | challenge |
| ENG-CHAL-04 | Action table; Phase algorithms: Challenge | challenge |
| ENG-CHAL-05 | Action table; Phase algorithms: Challenge | challenge |
| ENG-CHAL-06 | Action table; Phase algorithms: Challenge | challenge |
| ENG-CHAL-07 | Action table; Phase algorithms: Challenge | challenge |
| ENG-CHAL-08 | Action table; Phase algorithms: Challenge | challenge |
| ENG-CHAL-09 | Action table; Phase algorithms: Challenge | challenge |
| ENG-CHAL-10 | Action table; Phase algorithms: Challenge | challenge |
| ENG-CHAL-11 | Action table; Phase algorithms: Challenge | challenge |
| ENG-CHAL-12 | Action table; Phase algorithms: Challenge | challenge |
| ENG-REACT-01 | Phase algorithms: Reaction windows; Segment boundary table | reactions; deadlines |
| ENG-REACT-02 | Phase algorithms: Reaction windows; Segment boundary table | reactions; deadlines |
| ENG-REACT-03 | Phase algorithms: Reaction windows; Segment boundary table | reactions; deadlines |
| ENG-REACT-04 | Phase algorithms: Reaction windows; Segment boundary table | reactions; deadlines |
| ENG-REACT-05 | Phase algorithms: Reaction windows; Segment boundary table | reactions; deadlines |
| ENG-REACT-06 | Phase algorithms: Reaction windows; Segment boundary table | reactions; deadlines |
| ENG-LING-01 | Phase algorithms: Reaction windows; Segment boundary table | linger |
| ENG-LING-02 | Phase algorithms: Reaction windows; Segment boundary table | linger |
| ENG-ACC-01 | Pure rules; Action table; Phase algorithms: Accusations | accusation-vote; rules-tally |
| ENG-ACC-02 | Pure rules; Action table; Phase algorithms: Accusations | accusation-vote; rules-tally |
| ENG-ACC-03 | Pure rules; Action table; Phase algorithms: Accusations | accusation-vote; rules-tally |
| ENG-ACC-04 | Pure rules; Action table; Phase algorithms: Accusations | accusation-vote; rules-tally |
| ENG-ACC-05 | Pure rules; Action table; Phase algorithms: Accusations | accusation-vote; rules-tally |
| ENG-ACC-06 | Pure rules; Action table; Phase algorithms: Accusations | accusation-vote; rules-tally |
| ENG-TRIAL-01 | Phase algorithms: Trial and final vote; Turn | accusation-vote; turns; linger |
| ENG-TRIAL-02 | Phase algorithms: Trial and final vote; Turn | accusation-vote; turns; linger |
| ENG-TRIAL-03 | Phase algorithms: Trial and final vote; Turn | accusation-vote; turns; linger |
| ENG-VOTE-01 | Phase algorithms: Trial and final vote; Tokens, work, and abort | accusation-vote; deadlines; cancellation |
| ENG-VOTE-02 | Phase algorithms: Trial and final vote; Tokens, work, and abort | accusation-vote; deadlines; cancellation |
| ENG-VOTE-03 | Phase algorithms: Trial and final vote; Tokens, work, and abort | accusation-vote; deadlines; cancellation |
| ENG-VOTE-04 | Phase algorithms: Trial and final vote; Tokens, work, and abort | accusation-vote; deadlines; cancellation |
| ENG-VOTE-05 | Phase algorithms: Trial and final vote; Tokens, work, and abort | accusation-vote; deadlines; cancellation |
| ENG-VOTE-06 | Phase algorithms: Trial and final vote; Tokens, work, and abort | accusation-vote; deadlines; cancellation |
| ENG-VOTE-07 | Phase algorithms: Trial and final vote; Tokens, work, and abort | accusation-vote; deadlines; cancellation |
| ENG-VOTE-08 | Phase algorithms: Trial and final vote; Tokens, work, and abort | accusation-vote; deadlines; cancellation |
| ENG-VOTE-09 | Phase algorithms: Trial and final vote; Tokens, work, and abort | accusation-vote; deadlines; cancellation |
| ENG-BLK-01 | Phase algorithms: Blackout; Tokens, work, and abort; Snapshot mapping | blackout; deadlines; privacy |
| ENG-BLK-02 | Phase algorithms: Blackout; Tokens, work, and abort; Snapshot mapping | blackout; deadlines; privacy |
| ENG-BLK-03 | Phase algorithms: Blackout; Tokens, work, and abort; Snapshot mapping | blackout; deadlines; privacy |
| ENG-BLK-04 | Phase algorithms: Blackout; Tokens, work, and abort; Snapshot mapping | blackout; deadlines; privacy |
| ENG-BLK-05 | Phase algorithms: Blackout; Tokens, work, and abort; Snapshot mapping | blackout; deadlines; privacy |
| ENG-BLK-06 | Phase algorithms: Blackout; Tokens, work, and abort; Snapshot mapping | blackout; deadlines; privacy |
| ENG-BLK-07 | Phase algorithms: Blackout; Tokens, work, and abort; Snapshot mapping | blackout; deadlines; privacy |
| ENG-BLK-08 | Phase algorithms: Blackout; Tokens, work, and abort; Snapshot mapping | blackout; deadlines; privacy |
| ENG-BLK-09 | Phase algorithms: Blackout; Tokens, work, and abort; Snapshot mapping | blackout; deadlines; privacy |
| ENG-BLK-10 | Phase algorithms: Blackout; Tokens, work, and abort; Snapshot mapping | blackout; deadlines; privacy |
| ENG-BLK-11 | Phase algorithms: Blackout; Tokens, work, and abort; Snapshot mapping | blackout; deadlines; privacy |
| ENG-BLK-12 | Phase algorithms: Blackout; Tokens, work, and abort; Snapshot mapping | blackout; deadlines; privacy |
| ENG-LIGHT-01 | Phase algorithms: Lights on and game over; Main loop | blackout; lifecycle |
| ENG-LIGHT-02 | Phase algorithms: Lights on and game over; Main loop | blackout; lifecycle |
| ENG-LIGHT-03 | Phase algorithms: Lights on and game over; Main loop | blackout; lifecycle |
| ENG-OVER-01 | Main loop; Phase algorithms: Lights on and game over; Message recipients | lifecycle; privacy; cancellation |
| ENG-OVER-02 | Main loop; Phase algorithms: Lights on and game over; Message recipients | lifecycle; privacy; cancellation |
| ENG-OVER-03 | Main loop; Phase algorithms: Lights on and game over; Message recipients | lifecycle; privacy; cancellation |
| ENG-OVER-04 | Main loop; Phase algorithms: Lights on and game over; Message recipients | lifecycle; privacy; cancellation |
| ENG-OVER-05 | Main loop; Phase algorithms: Lights on and game over; Message recipients | lifecycle; privacy; cancellation |
| ENG-NARR-01 | Narration | narration; narration.property |
| ENG-NARR-02 | Narration | narration; narration.property |
| ENG-NARR-03 | Narration | narration; narration.property |
| ENG-NARR-04 | Narration | narration; narration.property |
| ENG-NARR-05 | Narration | narration; narration.property |
| ENG-TRANS-01 | Transcript | transcript; privacy |
| ENG-TRANS-02 | Transcript | transcript; privacy |
| ENG-TRANS-03 | Transcript | transcript; privacy |
| ENG-TRANS-04 | Transcript | transcript; privacy |
| ENG-TRANS-05 | Transcript | transcript; privacy |
| ENG-TRANS-06 | Transcript | transcript; privacy |
| ENG-AI-01 | Tokens, work, and abort; Phase algorithms | cancellation; full-games; intro-status |
| ENG-AI-02 | Tokens, work, and abort; Phase algorithms | cancellation; full-games; intro-status |
| ENG-AI-03 | Tokens, work, and abort; Phase algorithms | cancellation; full-games; intro-status |
| ENG-AI-04 | Tokens, work, and abort; Phase algorithms | cancellation; full-games; intro-status |
| ENG-AI-05 | Tokens, work, and abort; Phase algorithms | cancellation; full-games; intro-status |
| ENG-AI-06 | Tokens, work, and abort; Phase algorithms | cancellation; full-games; intro-status |
| ENG-AI-07 | Tokens, work, and abort; Phase algorithms | cancellation; full-games; intro-status |
| ENG-AI-08 | Tokens, work, and abort; Phase algorithms | cancellation; full-games; intro-status |
| ENG-MOCK-01 | Mock decision makers; Module names and reuse | mock-brain; full-games |
| ENG-MOCK-02 | Mock decision makers; Module names and reuse | mock-brain; full-games |
| ENG-MOCK-03 | Mock decision makers; Module names and reuse | mock-brain; full-games |
| ENG-MOCK-04 | Mock decision makers; Module names and reuse | mock-brain; full-games |
| ENG-MOCK-05 | Mock decision makers; Module names and reuse | mock-brain; full-games |
| ENG-MOCK-06 | Mock decision makers; Module names and reuse | mock-brain; full-games |
| ENG-PRIV-01 | Architecture; Snapshot mapping; Message recipients | privacy; transcript |
| ENG-PRIV-02 | Architecture; Snapshot mapping; Message recipients | privacy; transcript |
| ENG-PRIV-03 | Architecture; Snapshot mapping; Message recipients | privacy; transcript |
| ENG-PRIV-04 | Architecture; Snapshot mapping; Message recipients | privacy; transcript |
| ENG-PRIV-05 | Architecture; Snapshot mapping; Message recipients | privacy; transcript |
| ENG-TEST-01 | Correctness Properties; Testing Strategy | engine suite and fixture self-tests |
| ENG-TEST-02 | Correctness Properties; Testing Strategy | engine suite and fixture self-tests |
| ENG-TEST-03 | Correctness Properties; Testing Strategy | engine suite and fixture self-tests |
| ENG-TEST-04 | Correctness Properties; Testing Strategy | engine suite and fixture self-tests |
| ENG-TEST-05 | Correctness Properties; Testing Strategy | engine suite and fixture self-tests |
| ENG-TEST-06 | Correctness Properties; Testing Strategy | engine suite and fixture self-tests |
| ENG-TEST-07 | Correctness Properties; Testing Strategy | engine suite and fixture self-tests |
| ENG-TEST-08 | Correctness Properties; Testing Strategy | engine suite and fixture self-tests |
| ENG-TEST-09 | Correctness Properties; Testing Strategy | engine suite and fixture self-tests |
| ENG-TEST-10 | Correctness Properties; Testing Strategy | engine suite and fixture self-tests |
| ENG-EVID-01 | Testing Strategy; Proposed implementation outline; Obligations for later specs | record final gate commands and completion evidence |
| ENG-EVID-02 | Testing Strategy; Proposed implementation outline; Obligations for later specs | record final gate commands and completion evidence |
| ENG-EVID-03 | Testing Strategy; Proposed implementation outline; Obligations for later specs | record final gate commands and completion evidence |
| ENG-EVID-04 | Testing Strategy; Proposed implementation outline; Obligations for later specs | record final gate commands and completion evidence |

## Obligations for later specs

These handoffs complement the `01-contracts` completion record.

| Spec | Obligation |
| --- | --- |
| `03-rooms-and-access` | Implement `GameHost` with seated/seatless members, accurate live connection state for Audience, and delivery; implement the real `Clock`; choose production randomness; pass only `parseClientMessage` output to `handle`; reject stale sockets and bind seats to `humanId`; use `sanitizeConfig`/`validateTable`; call `pushStateTo` on reconnect. Own the server-wide per-side QuestionHistory and inject it into Games and the `05` pool; trigger prefetch on room creation/config changes while ice breaker is enabled. After abort, send the host-ended notice and return to lobby. Close code 1006 requires backoff and reauthorization in both `03` and `04`. |
| `04-client-hud` | Treat state as truth; render actual `phaseEndsAt` deadlines (D-03). A settled non-empty draft sets `submitted: true` and `sentText` without a notice. Status-vote hands are live for AI and humans. After 1006, back off and reauthorize before reconnecting, together with `03`. |
| `05-ai-and-narrator` | Supply real BrainFactory, Moderator, PersonaSource, and QuestionProvider; reuse the existing MockBrain/MockModerator, built-in questions, fallback function, and shared QuestionHistory without duplication. Adapt provider `request` to pool `take(side, remainingMs, signal)` and cooperate with `03` on prefetch/history. Honor `defending` without random silence. Provider-to-Brain adaptation: `SpeakTurnSchema` in `contract.ts` describes the provider output `{ notes, message }`, while `Brain.speak` returns `{ text: string | null }`; the two interfaces stay separate and `05` must adapt the provider output into the Brain result (`message` becomes `text`, `notes` stay inside `05`) in its live Brain, with a test at that boundary; the engine accepts only `{ text }`. Wrapper deadlines cannot exceed engine budgets; run Brain/Moderator conformance including statusVote. Live wrappers add capacity limiting, while the engine retains its own validation/deadlines/fallbacks. |

Carried foundation handoffs: `publicDir: false` remains until
`06-scene-and-audio` enables public asset serving; `07-hosting` must resolve the
current loopback-only production binding before deployment. EX-01 (POSIX SIGTERM)
and EX-03 (external network blocked, loopback allowed) remain pending; this spec
does not silently close them.

## Steering

`.kiro/steering/structure.md` keeps naming `01-contracts` during review. When the first
implementation task of this spec starts it changes to `.kiro/specs/02-rules-engine/`
(ENG-OD-11). The steering test already accepts any existing spec folder.

## Proposed implementation outline (not yet a task plan)

After review approval, `tasks.md` is generated. The expected dependency waves:
(1) steering, `timing.ts`, `services.ts`, fake clock; (2) `logic.ts` pieces and their property tests,
`narration.ts`, `questions.ts` in parallel (disjoint files); (3) `transcript.ts`, mock Brain and Moderator,
recording host; (4) `game.ts` core (state, tokens, abort, waiting, push, snapshot, handle skeleton);
(5) phases one at a time in order: intro and status vote, turns and screening, ice breaker, reactions and
linger, challenges, accusations, trial and vote, blackout and lights on, game over; (6) driver, whole-game,
privacy, and cancellation suites; (7) checkpoint and Completion_Record. `game.ts` is edited by one task at a
time.
