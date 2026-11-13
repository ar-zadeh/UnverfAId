# Requirements Document

## Introduction

This spec builds the authoritative rules engine: the pure rules, the clock-driven
phase lifecycle for both game modes, AI and Narrator orchestration through the
`01-contracts` interfaces, deterministic fixed narration, the per-seat game log,
and the deterministic mock decision makers. It ends with complete, reproducible
games driven by a fake clock, a seeded random source, scripted Brains and
Moderators, and a recording transport.

The product brief is in `build/`. Inputs for this spec:

- `build/03-game-rules.md` (all sections; section 2.4 and section 16 only where the engine meets the room).
- `build/04-protocol-and-state.md` sections 2–3 (messages the engine handles and sends) and 4–5 (state it must project).
- `build/05-ai-players-and-prompts.md` sections 1, 3, 4 (calls, contexts, fallbacks), 6 (the game log), 12–14 (speaking turn, capacity wrapper completeness, the mock brain).
- `build/06-narrator-screening-and-icebreaker.md` sections 1, 4, 5 (screening flow, verdicts, every announcement template) and 6.4–6.5 (built-in questions, fallback history).
- `build/10-test-suite.md` sections "Tooling and fixtures", "Rules and hidden information", "Timing, challenges, and cancellation", "Narrator and transcript", and "Icebreaker" (the Day 1 behavior).
- `build/11-decisions-and-release-gates.md` D-01, D-02, D-03, Q-01 to Q-04, Q-18, and the mock-play gate.
- `.kiro/specs/01-contracts/` (completed): types, schemas, projections, `Brain` and `Moderator` interfaces, scripted doubles, snapshot fixtures. Its completion record lists two handoffs this spec must honor: engine rejection of actions from eliminated players, and event ordering at game end (CON-EVT-07).

This spec delivers the engine and its test doubles. It does not deliver rooms, sockets, accounts, providers, prompts, personalities, typing habits, capacity limiting, the generated question pool, or any UI.

Requirement IDs use the form `ENG-<AREA>-<NN>`. Each acceptance criterion begins with its stable ID in bold. The rules from `00-foundation` and `01-contracts` still apply: `src/shared/` uses no Node or DOM globals; server relative imports end in `.js`; tests run offline with loopback only and use no credentials; fixtures live in `tests/helpers/`; no code under `src/` grants identity or approval from an unverified source.

## Glossary

- **Game**: the engine object for one running game, created by the room layer (`03-rooms-and-access`) when the host starts a valid table. It runs one game from `intro` to `game_over` or abort.
- **Rules_Module**: `src/server/logic.ts`, the pure functions: configuration merging, seat assignment, speaking order, tallies, win check, Infiltrator target resolution, mention matching.
- **Questions_Module**: `src/server/questions.ts`, the built-in ice breaker lists, pure fallback selection, and injected per-side question history.
- **Timing_Module**: `src/server/timing.ts`, the timing constants and the pure timing formulas (`readingMs`, vote ask window, status vote length).
- **Narration_Module**: `src/server/narration.ts`, the fixed Narrator templates of `build/06` section 5.
- **Transcript**: `src/server/transcript.ts`, the game log that the AI read, rendered per seat.
- **Services**: the injected dependencies of a Game: `Clock`, `rng`, `pauseScale`, `GameHost`, `BrainFactory`, `Moderator`, `PersonaSource`, `QuestionProvider`, `QuestionHistory`, and screening options.
- **Clock**: the interface that supplies `now()` and cancellable timers. The Game never calls `Date.now`, `setTimeout`, or `Math.random` directly.
- **GameHost**: the interface the room layer implements for a Game: the list of room members (including members without a seat), whether each is connected, and delivery of one Server_Message to one member.
- **Deadline_Rule**: an action that needs an open window is accepted only when `clock.now()` is strictly before the window's deadline; at or after the deadline it is rejected, even when the timer callback has not yet run.
- **Token**: a generation identifying the lifetime of asynchronous work. The phase token changes on phase entry or exit; a window token changes at decision-window boundaries within that phase. Work captures its declared scope. Whole-blackout power choices and final-vote decisions use the phase token; turn, challenge, accusation, status-vote, and blackout-round decisions use the window token. Reaction calls additionally capture the Segment id and may span its Reaction_Windows. Screening also captures the pending-message id and remains valid during reviewing of that message. All work stops on abort, scope expiry, or its own deadline.
- **Audience**: at least one room member, seated or not, is connected.
- **Turn**: one speaking slot of a seat: a discussion turn, an ice breaker answer, a trial defence, or a challenge answer.
- **Message_Reveal**: the moment a turn's final screened message becomes public through a `reveal` message and `PublicState.lastReveal`.
- **Segment**: one interval with its own reaction windows: a speaking turn up to input close; a challenge call; a challenge grant; the accusation input round; the separate accusation-result display; each post-discussion or post-trial linger; or the whole final-vote phase, including all ask windows and hand displays. Reviewing and gaps between these intervals have no Segment. Each Segment has an absolute start, end, and unique id.
- **Reaction_Window**: a 4,000 ms interval aligned to the start of a segment in which each player's latest thumbs request is kept and published together when the window closes.
- **Scripted_Doubles**: `tests/helpers/scripted-brain.ts` and `tests/helpers/scripted-moderator.ts` from `01-contracts`.
- **Game_Driver**: the test fixture of this spec (`tests/helpers/game-driver.ts`) that builds a Game with a fake clock, a recording host, Scripted_Doubles, and a seeded random source, and exposes step helpers.
- **Mode**: `GameConfig.infiltratorSide`: `'ai'` (AI in disguise) or `'humans'` (humans in disguise).
- **Completion_Record**: `.kiro/specs/02-rules-engine/completion-record.md`, written when this spec closes.

## Requirements

### Requirement 1: Modules and boundaries (ENG-MOD)

**User Story:** As a developer of the room, client, and AI specs, I want the engine to depend only on explicit interfaces, so that each later spec plugs in without editing the engine.

#### Acceptance Criteria

1. **ENG-MOD-01** THE Rules_Module SHALL contain only pure functions: no clock, timer, input or output, `Math.random`, environment variable, or module-level mutable state, and every random choice SHALL take an `rng` argument.
2. **ENG-MOD-02** THE Game, Rules_Module, Timing_Module, Narration_Module, Transcript, and mock decision makers SHALL be server modules: `src/client/` SHALL NOT import them, and they SHALL import nothing from `src/client/` or `tests/`.
3. **ENG-MOD-03** THE Game SHALL depend only on the Services interfaces, `src/shared/`, the `01-contracts` server modules (`projection.ts`, `agents/contract.ts`), and the other engine modules. It SHALL import no room, socket, account, provider, prompt, capacity, or Narrator-provider module.
4. **ENG-MOD-04** THE Game SHALL call `Date.now`, `setTimeout`, `setInterval`, and `Math.random` nowhere; every wait SHALL go through the Clock and every random choice through `rng`.
5. **ENG-MOD-05** THE Game SHALL identify a player only by the public player id (`humanId`) that the room layer passes in, SHALL authenticate nobody, and SHALL contain no environment flag, header, or fixed identity that grants a seat, host, or approval (CON-ACC-07).
6. **ENG-MOD-06** THE Project SHALL keep the Clock fake, the recording host, the Game_Driver, scripted human players, and every engine fixture in `tests/helpers/`, and no module under `src/` SHALL import them.

### Requirement 2: Services and test seams (ENG-SVC)

**User Story:** As a test author, I want every source of time, randomness, delivery, and decision-making injected, so that complete games are reproducible.

#### Acceptance Criteria

1. **ENG-SVC-01** THE Clock interface SHALL provide `now()` in milliseconds and cancellable one-shot timers, and the Game SHALL use it for every wait, deadline, and timestamp it publishes.
2. **ENG-SVC-02** THE Game SHALL apply the Deadline_Rule to every action that needs an open window: an action received with `clock.now()` strictly before the deadline is accepted, and an action received at or after the deadline is rejected.
3. **ENG-SVC-03** THE Game SHALL scale each fixed pause (intro, lights on, results, raised hands, linger, challenge windows, accusation display, the ice breaker wait) as `round(ms × pauseScale)` with `pauseScale` defaulting to 1, and SHALL NOT scale player-facing clocks (turns, accusations, status and final votes, blackout rounds), screening timeouts, draft-settle delays, or the 4,000 ms Reaction_Window width.
4. **ENG-SVC-04** THE Game SHALL draw all randomness from the injected `rng`, so that two Games built with the same seed, services, and scripted inputs SHALL produce identical outbound message sequences, timestamps, and final outcomes.
5. **ENG-SVC-05** THE GameHost interface SHALL expose the member ids (seated or not) in join order, whether each member is connected, and `send(memberId, message)`; every message the Game sends SHALL be built with the `01-contracts` projections and builders and SHALL pass the strict `ServerMessageSchema`.
6. **ENG-SVC-06** THE Game SHALL expose `run()` (resolving to `{ kind: 'game_over', winner }` or `{ kind: 'aborted' }`), `handle(memberId, message)` for the routed client messages the engine owns (`say`, `accuse`, `vote`, `status_vote`, `blackout`, `gesture`, `challenge`, `grant`), `abort()`, `snapshot()` returning a `TableSnapshot`, and `pushStateTo(memberId)` for reconnects.
7. **ENG-SVC-07** IF the table passed to the Game fails `validateTable`, or the number of human ids differs from `config.humanCount`, THEN THE Game constructor SHALL throw a `RangeError` carrying the `validateTable` message or a message naming both counts, and no timer SHALL be started.
8. **ENG-SVC-08** THE Game SHALL keep no module-level mutable state, so that two Games in one process, and a second Game started right after the first, SHALL share no state, timers, tokens, or personas.
9. **ENG-SVC-09** THE Game SHALL treat the Brain factory and the Moderator as untrusted callers' results: it SHALL validate every result's shape, apply deadlines itself, and map a rejection, a timeout, or an invalid result to the documented fallback, whether or not the supplied implementation is wrapped (ENG-AI-02, ENG-SCR-06).

### Requirement 3: Configuration merging (ENG-CFG)

**User Story:** As the room layer, I want one tested function that turns a host's partial settings into a valid settings object, so that the lobby and the engine agree.

#### Acceptance Criteria

1. **ENG-CFG-01** THE Rules_Module SHALL export `sanitizeConfig(partial, base)` that returns a new `GameConfig` and modifies neither argument, taking `infiltratorSide` only when it is exactly `'ai'` or `'humans'`, rounding and clamping every number to `CONFIG_LIMITS`, keeping the base value for a missing or non-finite number, and taking a boolean only when it is a real boolean.
2. **ENG-CFG-02** THE `sanitizeConfig` function SHALL clamp `humanCount` per side after the general clamp: 3 to 15 with `'ai'`, and 1 to 7 with `'humans'`.
3. **ENG-CFG-03** IF the partial does not set `aiCount` and either the side or `humanCount` changed, THEN `sanitizeConfig` SHALL set `aiCount` to `suggestedAiCount(humanCount, side)`; otherwise it SHALL keep the requested or base `aiCount`.
4. **ENG-CFG-04** THE `sanitizeConfig` function SHALL keep only string entries of `aiModels`, at most 12, each cut to 80 characters, SHALL ignore unknown keys, and SHALL NOT check that the table is playable.

### Requirement 4: Table setup (ENG-SET)

**User Story:** As a player, I want a fair, hidden seating where nothing about a seat says who is human, so that the game is played by reading behavior.

#### Acceptance Criteria

1. **ENG-SET-01** THE Rules_Module SHALL export `assignSeats(humanIds, config, rng)` that validates the table again with `validateTable` and throws a `RangeError` carrying its message when the table is invalid.
2. **ENG-SET-02** THE `assignSeats` function SHALL treat the humans as Hunters in mode `'ai'` and the AI as Hunters in mode `'humans'`, SHALL deal one Guardian only when `enableGuardian` is true and there are at least 3 Hunters, SHALL deal one Examiner only when `enableExaminer` is true and there are at least 4 Hunters, and SHALL give every other Hunter the `hunter` role.
3. **ENG-SET-03** THE `assignSeats` function SHALL give the `infiltrator` role to every AI seat in mode `'ai'` and to every human seat in mode `'humans'`, and SHALL NOT give a human the Infiltrator role in mode `'ai'` or an AI any Hunter-side role in mode `'ai'`.
4. **ENG-SET-04** THE `assignSeats` function SHALL return one entry per player with unique seat numbers 0 to N−1 (N = humans + AI), each human id exactly once, all entries shuffled with `rng`, and the totals of humans, AI, Infiltrators, and each special role unchanged by the shuffle.
5. **ENG-SET-05** THE `assignSeats` function SHALL give seat `i` the `i`-th codename of a shuffled `CODENAMES` list and the `i`-th colour of a shuffled `MARKER_COLORS` list, and SHALL draw each seat's skin tone independently from `SKIN_TONES`.
6. **ENG-SET-06** THE Game SHALL start with the lowest-seated Infiltrator as the Mastermind.
7. **ENG-SET-07** THE Game SHALL assign the host's `aiModels` picks to the AI seats by shuffling them with `rng` across the AI seats when there is more than one distinct pick, and SHALL pass `null` as the model for an AI seat that has no pick (mock mode).
8. **ENG-SET-08** THE Game SHALL obtain one persona per AI seat from the PersonaSource at game start, and SHALL call `brainFactory(identity, config, table, model)` exactly once per AI seat with `identity = { seat, codename, role, persona }` and `table = { playerCount, aiCount, humanCount, infiltratorSide, hasGuardian, hasExaminer }`.
9. **ENG-SET-09** THE Game SHALL give every seat the same public presentation (codename, look, alive flag), SHALL NOT let the seat number, codename, colour, or skin tone depend on whether the seat is human or AI, and SHALL deal a Game started with a different seed a different seating.

### Requirement 5: Pure rules (ENG-RULE)

**User Story:** As a rules author, I want the counting rules as small pure functions with exact thresholds, so that every table size and mode is verifiable.

#### Acceptance Criteria

1. **ENG-RULE-01** THE Rules_Module SHALL export `speakingOrder(livingSeats, dayNumber)` that returns the living seats in ascending order rotated left by `(dayNumber − 1) mod livingCount`, and the Game SHALL skip any seat that is no longer alive when its turn is reached.
2. **ENG-RULE-02** THE Rules_Module SHALL export `tallyAccusations` that, for each living player, counts the distinct living accusers other than the target, sets `eligible` to the number of living players minus one, and marks the player `onTrial` exactly when `accusers × 2 > eligible`; marks by dead players, self-marks, duplicate marks, and marks on dead players SHALL NOT count.
3. **ENG-RULE-03** THE Rules_Module SHALL export `tallyVotes` that eliminates the accused with the most hands, eliminates nobody on a tie for the top spot, eliminates nobody when no hands were raised, and does not count abstentions as votes against anyone.
4. **ENG-RULE-04** THE Rules_Module SHALL export `checkWinner` that returns `'hunter'` when no Infiltrator is alive, `'infiltrator'` when the living Infiltrators are equal to or more than the living Hunters (the Guardian and Examiner counting as Hunters), and `null` otherwise.
5. **ENG-RULE-05** THE Rules_Module SHALL export `resolveInfiltratorTarget` that returns the most-suggested legal target among the living Infiltrators' picks, breaking ties with `rng`, and `null` when there are no picks.
6. **ENG-RULE-06** THE Timing_Module SHALL export `readingMs(text)` = `min(20000, max(6000, 3000 + 50 × characters))` (6,000 ms for `null` or empty text), `voteAskMs(accusedCount, voteSeconds)` = `round(max(min(8000, voteMs), min(15000, voteMs ÷ accusedCount)))`, `statusVoteMs(voteSeconds)` = `min(15000, voteMs)`, and `statusRequired(eligible)` = `floor(eligible ÷ 2) + 1`.
7. **ENG-RULE-07** THE Rules_Module SHALL export `mentions(text, codename)` that is true exactly when the codename appears in the text as a whole word in any letter case, so that `Cedar` matches in "I think Cedar did it" and "CEDAR" and does not match in "cedars" or "ashamed" for `Ash`.
8. **ENG-RULE-08** THE Timing_Module SHALL export every constant of `build/03-game-rules.md` section 19 with its stated value (INTRO_MS 10,000; LIGHTS_ON_MS 9,000; RESULT_MS 9,000; LINGER_MS 6,000; READ_LEAD_MS 3,000; READ_MS_PER_CHAR 50; READ_MAX_MS 20,000; DAY_GESTURE_WINDOW_MS 4,000; AI_REACTION_TIMEOUT_MS 10,000; AI_REACTION_CHANCE 0.5; VOTE_ASK_MIN_MS 8,000; VOTE_ASK_MAX_MS 15,000; HANDS_MS 4,500; STATUS_VOTE_MAX_MS 15,000; ICEBREAKER_WAIT_MS 40,000; DRAFT_SETTLE_MS 1,200; screening timeout 30,000).
9. **ENG-RULE-09** THE Rules_Module functions SHALL be deterministic and SHALL NOT modify their arguments.

### Requirement 6: Lifecycle, tokens, and abort (ENG-LIFE)

**User Story:** As a host and as a player, I want a clock-driven game that moves through its phases in the specified order, ignores stale work, and stops cleanly, so that nothing happens late or twice.

#### Acceptance Criteria

1. **ENG-LIFE-01** THE Game SHALL start in phase `intro` and, with `startWithDay` true, run `intro`, then repeat days (status vote, ice breaker or opening line, discussion, accusations, trial and final vote or no-trial result) separated by `blackout` and `lights_on`, until a winner is decided and the phase becomes `game_over`; with `startWithDay` false it SHALL run a `blackout` and `lights_on` straight after `intro`.
2. **ENG-LIFE-02** THE Game SHALL set `dayNumber` to 0 before Day 1 and increment it at the start of each day, and SHALL number each blackout by the day it leads into (`dayNumber + 1`), so that a day-first game announces its first blackout as Blackout 2 and a blackout-first game announces Blackout 1 (D-02).
3. **ENG-LIFE-03** THE Game SHALL invalidate phase-scoped work on phase exit, window-scoped work on its decision-window change, and reaction work on its Segment end, and SHALL discard an expired result without applying even a fallback effect. A phase-scoped Guardian or Examiner choice SHALL survive blackout-round changes; a phase-scoped final-vote choice SHALL survive accused ask-window and hand-display changes. Reaction batch boundaries SHALL NOT invalidate a turn decision or a reaction call within the same Segment. Pending-message screening SHALL remain valid during its turn's reviewing interval and SHALL expire on replacement, reveal, its screening deadline, or abort.
4. **ENG-LIFE-04** WHEN `abort()` is called before `game_over`, THE Game SHALL reject its current wait, abort every in-flight Brain and Moderator signal, cancel every timer, send no further message, resolve `run()` with `{ kind: 'aborted' }`, declare no winner, and send neither a `game_over` message nor any role disclosure.
5. **ENG-LIFE-05** WHEN `abort()` is called after the phase has become `game_over`, THE Game SHALL leave the declared winner, the final disclosure, and the outcome unchanged; and calling `abort()` more than once SHALL have no further effect.
6. **ENG-LIFE-06** WHEN a Game finishes by `game_over` or abort, THE Game SHALL leave no pending timer in the Clock and no un-aborted signal, and its handlers SHALL ignore every later `handle` call.
7. **ENG-LIFE-07** THE Game SHALL compute the Audience from the GameHost, and WHILE there is no Audience it SHALL keep running its clocks and keep the seats, but SHALL start no new Brain call or screening. Screening eligibility SHALL be evaluated when the final candidate message is queued: no Audience then yields `SCREENING_REASONS.noAudience`, even if someone reconnects before reveal; screening already started with an Audience retains its own deadline and scope if the Audience later disappears.
8. **ENG-LIFE-08** WHEN public state changes, THE Game SHALL send every GameHost member a `state` message whose `pub` is `projectPublicState(snapshot, now)` built once for that push and whose `priv` is `projectPrivateState(snapshot, memberId)`, so that a member with no seat receives the empty private state. WHEN only one member's private state changes (including `submitted`, `sentText`, marks, early challenge hands, grant choice, or a blackout pick), THE Game SHALL send state only to that member; an AI queue SHALL produce no state push. Authorized blackout partner updates SHALL go only to affected Infiltrators, and the separately required `blackout_signal` fan-out SHALL retain its authorized recipients; neither SHALL trigger a room-wide push.
9. **ENG-LIFE-09** THE Game SHALL ignore, with no message and no state change, a `handle` call from a member with no seat or with a message type it does not own. Invalid-phase actions and eliminated-player actions SHALL also be ignored except for the explicit `say` notices of ENG-TURN-04; invalid drafts SHALL always remain silent. Every `handle` call after abort or `game_over` SHALL be ignored without a notice.
10. **ENG-LIFE-10** THE Game SHALL reject every gameplay effect from an eliminated player before dispatch, including a blackout pick and its `blackout_signal` fan-out, even when a `01-contracts` helper would accept that seat. Before returning, an explicit `say` from such a seat during an active game SHALL receive only the private warn notice "You can only send during your speaking turn."; an auto draft and every other eliminated-player action SHALL be silent (ENG-TURN-04).
11. **ENG-LIFE-11** THE Game SHALL compute each blackout round's end from the blackout's absolute start, so that a delayed timer callback skips expired rounds instead of extending the blackout, and SHALL reject inputs received at or after the absolute deadline of the window they belong to (for a blackout, the end of the last round).
12. **ENG-LIFE-12** THE Game SHALL expose `pushStateTo(memberId)` that sends that member the `state` message built from the current snapshot alone, equal field for field to what a continuously connected member with the same seat receives at the same moment (CON-SNAP-03).

### Requirement 7: Intro (ENG-INTRO)

**User Story:** As a player, I want a clear opening that tells me my side without telling me anyone else's, so that the game starts with the right information.

#### Acceptance Criteria

1. **ENG-INTRO-01** THE Game SHALL hold phase `intro` for `INTRO_MS`, send everyone the Narrator's `introText` for the mode with the player count, the Infiltrator count, and the Guardian and Examiner clause only when those roles were dealt, and add it to the Transcript.
2. **ENG-INTRO-02** WHEN the intro starts, THE Game SHALL send each human a private `info` notice worded by mode and role: in mode `'ai'`, "You are {codename}, {a Human / a Human Guardian / a Human Examiner}. Every human is on your side. One AI at this table is pretending to be human." (or "{n} AI at this table are pretending to be human."); in mode `'humans'`, "You are {codename}, a Human Infiltrator. Pass as an AI: every machine at this table is hunting for you." followed by the alone sentence, or the partner count and the Mastermind sentence of `build/03-game-rules.md` section 4.
3. **ENG-INTRO-03** THE Game SHALL tell a human Infiltrator how many partners it has and never who they are in the intro, SHALL send no intro notice naming another seat's role or kind, and SHALL tell the Mastermind it is the Mastermind and every other human Infiltrator that one of its partners (or "They are") is. Later authorized blackout and examination disclosures remain governed by ENG-BLK and ENG-PRIV.
4. **ENG-INTRO-04** WHEN the intro starts and `icebreaker` is on, THE Game SHALL set the ice breaker deadline to `gameStartedAt + round(ICEBREAKER_WAIT_MS × pauseScale)` and ask the QuestionProvider, if supplied and there is an Audience, to start preparing a question for the mode. The wait is a scaled fixed pause (ENG-SVC-03); prefetch on room creation and lobby configuration changes belongs to `03`/`05`.

### Requirement 8: Morning status vote (ENG-STAT)

**User Story:** As a living player, I want a limited, shared status report that gives exact team counts without naming anyone, so that the table can reason without revealing identities.

#### Acceptance Criteria

1. **ENG-STAT-01** WHILE at least one status report remains (`STATUS_REPORT_LIMIT = 2` per game), no winner is decided, and the game is not aborted, THE Game SHALL open phase `day_status_vote` at the start of every day, Day 1 included, before anything else (D-01).
2. **ENG-STAT-02** THE Game SHALL set `eligible` to the number of living players and `required` to `floor(eligible ÷ 2) + 1`, SHALL keep the window open for `statusVoteMs(voteSeconds)`, and SHALL announce it with `statusVoteStart` (kind `vote`, logged).
3. **ENG-STAT-03** WHEN a living player sends `status_vote` while the window is open, THE Game SHALL raise or lower that player's hand idempotently and publish `statusVote.hands` in ascending seat order immediately; WHEN the sender is eliminated, has no seat, or the window is closed or at its deadline, THE Game SHALL ignore the message.
4. **ENG-STAT-04** THE Game SHALL ask each living AI exactly once through `brain.statusVote` with a context holding `reportsRemaining` and `required` and never a hidden count, with the window minus a small margin as its budget, and SHALL raise that AI's hand only for a `true` answer; an AI whose Brain has no `statusVote`, whose call fails, is malformed, late, or aborted SHALL abstain.
5. **ENG-STAT-05** WHEN the window closes, THE Game SHALL count the raised hands of living players only, SHALL set `approved` to `hands ≥ required`, and SHALL stay in `day_status_vote` for `RESULT_MS` showing the result.
6. **ENG-STAT-06** WHEN a status vote is approved, THE Game SHALL spend exactly one report, publish `latestStatusReport = { day, hunters, infiltrators }` with the exact living counts (the Guardian and Examiner counted as Hunters) and no identities, announce `statusReport` (kind `vote`, not logged as narration), and add a structured Transcript line; the report SHALL stay as recorded for the rest of the game and SHALL NOT be recounted later.
7. **ENG-STAT-07** WHEN a status vote is rejected, THE Game SHALL spend no report, publish no counts, announce `statusVoteRejected` (not logged as narration), and add a structured Transcript line without the team counts.
8. **ENG-STAT-08** THE Game SHALL render the status announcements locally and SHALL NOT pass them to any language model.
9. **ENG-STAT-09** WHILE no report remains, THE Game SHALL open no status vote and SHALL ignore `status_vote` messages.

### Requirement 9: Ice breaker (ENG-ICE)

**User Story:** As a player on Day 1, I want one question everyone answers before accusations start, so that the table has material to read.

#### Acceptance Criteria

1. **ENG-ICE-01** WHEN Day 1 reaches discussion with `icebreaker` on, THE Game SHALL run the ice breaker right after the status vote as round 0 (`discussionRound = 0`), asking one question to which every living player answers on a turn of `turnSeconds` in the day's speaking order, and then run the discussion rounds with no further opening line.
2. **ENG-ICE-02** WHILE a QuestionProvider is supplied and there is an Audience, THE Game SHALL publish `icebreaker: { question: null }` while it waits for a generated question, wait at most until the ice breaker deadline, and then use `fallbackQuestion` when none arrived; WHEN no QuestionProvider is supplied or there is no Audience, THE Game SHALL use `fallbackQuestion` at once.
3. **ENG-ICE-03** THE Questions_Module (`src/server/questions.ts`), separate from the pure Rules_Module, SHALL export `fallbackQuestion(side, rng, recent)` and the built-in lists of 16 questions per mode from `build/06` section 6.5 verbatim. The function SHALL prefer questions not in `recent`, return one from the whole list when all are excluded (controlled reuse), never block, and never return a question from the other mode's list.
4. **ENG-ICE-04** THE Game SHALL record every question it serves, generated or built-in, in the injected QuestionHistory, retaining the latest 40 served questions independently per mode. Successive Games sharing that history SHALL avoid a built-in repeat while any built-in question of that mode is absent from the recent list and SHALL allow controlled reuse when the entire built-in list is excluded (Q-04). `03` SHALL own the server-wide history instance; `05` SHALL reuse it for pool recent-question avoidance.
5. **ENG-ICE-05** THE Game SHALL announce the ice breaker with `icebreakerStart` (the question exactly as written), pass the same question to the Moderator as `ScreenInput.icebreaker` for every ice breaker answer, add it to the Transcript, and close it with `icebreakerDone`.
6. **ENG-ICE-06** THE Game SHALL allow reactions but no challenges during the ice breaker, and SHALL treat each answer like a discussion message (ENG-TURN, ENG-SCR) with the Transcript suffix ` (answering the ice breaker)`.
7. **ENG-ICE-07** WHEN `icebreaker` is off, or on any day after Day 1, THE Game SHALL announce `dayDiscussion` instead and SHALL NOT repeat the ice breaker.
8. **ENG-ICE-08** WHEN the Game is aborted or the ice breaker deadline passes, THE Game SHALL discard a late generated question and SHALL announce nothing late.

### Requirement 10: Speaking turns (ENG-TURN)

**User Story:** As a player, I want every turn to last its full length for everyone, so that a fast typist and a fast model look the same.

#### Acceptance Criteria

1. **ENG-TURN-01** WHEN a turn opens, THE Game SHALL set `currentSpeakerSeat` and `turnEndsAt = now + turnSeconds` (`challengeSeconds` for a challenge answer), clear the earlier pending text, drafts, and early challenge hands, open the segment's Reaction_Window, and push state.
2. **ENG-TURN-02** THE Game SHALL keep every turn open for its full length: nothing SHALL end it early, and the message SHALL NOT be revealed before `turnEndsAt`, whatever the speaker's kind and however early the message arrived (latency masking).
3. **ENG-TURN-03** WHEN the living speaker sends `say` during its own open turn, THE Game SHALL clean the text with `cleanMessage(text, maxMessageChars)`, replace the pending message with it, start its screening, send the first explicit send in a turn the private info notice "Sent. The table sees it when your turn ends, and you can still edit it until then." and each later explicit send "Updated. The table sees this version when your turn ends.", and publish `submitted` and `sentText` to that speaker only.
4. **ENG-TURN-04** WHEN an explicit `say` cannot be accepted during an active game, THE Game SHALL first send "You can only send during your speaking turn." if the seated sender is eliminated, the phase is not a speaking phase, or that seat has no speaking slot in the current discussion/ice-breaker/trial schedule. Otherwise it SHALL send "Too late: your turn is over." if the sender is the current speaker at or after input close (including reviewing), or has completed its slots in that schedule; and SHALL send "Not your turn yet. Keep typing; send when the turn comes to you." if the sender is in `upcomingSpeakers`. A current closed turn takes precedence over a later scheduled slot. These are private warn notices with no gameplay effect; any invalid draft (`auto: true`) SHALL be ignored silently (ENG-LIFE-09, 10).
5. **ENG-TURN-05** WHEN a `say` with `auto: true` arrives during the sender's open turn, THE Game SHALL keep it as the draft without producing a notice; WHEN the draft stays unchanged for `DRAFT_SETTLE_MS` it SHALL be cleaned and queued as the pending message with its screening started early; AND at the turn's end a draft still waiting to settle SHALL replace whatever was queued when its cleaned text is non-empty.
6. **ENG-TURN-06** THE Game SHALL treat the latest non-empty cleaned submission, explicit or settled draft, as the pending message: empty or whitespace-only text, or text that cleans to empty, SHALL NOT take back a pending message. A non-empty explicit send SHALL replace any pending draft, clear an older unsettled draft, and cancel its settle timer; only a draft received after that explicit send may later replace it, after settling or at the buzzer.
7. **ENG-TURN-07** WHEN a living AI's turn opens and there is an Audience, THE Game SHALL call `brain.speak` once with a context holding `round`, `totalRounds`, `maxChars`, and, where they apply, `defending`, `suspects`, `icebreaker`, and `challenge: { to, message }`, and a budget of the turn length minus `min(2000 ms, 10 % of the turn)`; WHEN the result arrives while the turn is open and the Token is unchanged, THE Game SHALL clean and queue its text exactly as for a human, and an empty or `null` text SHALL mean silence.
8. **ENG-TURN-08** WHEN the turn's clock runs out, THE Game SHALL close input (a later `say` is rejected under ENG-TURN-04), apply the draft rule of ENG-TURN-05, and proceed to the Message_Reveal of ENG-SCR.
9. **ENG-TURN-09** THE Game SHALL pass `defending: true` to `brain.speak` for a trial defence. Random-silence policy belongs to the Brain: MockBrain SHALL always attempt a defence without its ordinary random-silence gate, and `05` SHALL honor that context. The Game SHALL still apply the normal silence fallback to an empty, invalid, failed, or late Brain result.
10. **ENG-TURN-10** THE Game SHALL give a speaker who sent nothing a revealed turn with `passed = true`.

### Requirement 11: Screening and reveal (ENG-SCR)

**User Story:** As a player, I want every message judged by the Narrator in context before the table sees it, and a message never struck for lack of time, so that the speech rule is enforced fairly.

#### Acceptance Criteria

1. **ENG-SCR-01** WHEN a non-empty candidate message is queued (human send, settled draft, or AI reply), THE Game SHALL evaluate Audience at that time and, if present, start screening immediately through `moderator.screen` with `ScreenInput { message, speaker, living, icebreaker?, signal }`. Its absolute deadline SHALL be `screeningStartedAt + screeningTimeoutMs` (30,000 ms by default), on the same path for humans and AI; replacement starts a new independent deadline. With no Audience it SHALL store `SCREENING_REASONS.noAudience` without a screening call (ENG-LIFE-07).
2. **ENG-SCR-02** WHEN a newer message replaces the pending one, THE Game SHALL abort the older screening's signal, ignore its verdict, and start the new screening; a verdict that carries a message id that is not the pending message SHALL be ignored.
3. **ENG-SCR-03** WHEN the turn ends and the final pending message's verdict is already in, THE Game SHALL use it; otherwise input SHALL still close on time, `reviewing` SHALL become true, and Message_Reveal SHALL wait only until that final message's verdict or its original screening deadline, whichever comes first. Input close SHALL neither restart the timeout nor invalidate that screening; no input SHALL reopen.
4. **ENG-SCR-04** WHEN the final pending message is blocked by the Moderator, its screening rejects, times out, or is invalid, or it was queued without an Audience, THE Game SHALL reveal it as blocked with `text = null`. At Message_Reveal, and never when an earlier verdict settles, it SHALL send only the speaker the warn notice "The Narrator struck your message. {reason}" with the reason's punctuation stripped by `stripPunctuation`. A replaced candidate SHALL cause neither a reveal nor a strike notice.
5. **ENG-SCR-05** THE Game SHALL use `SCREENING_REASONS.unverified` for an error, timeout, invalid verdict, or refusal; `emptyReason` for a blocked verdict with a blank string reason through `normalizeVerdict`; and `noAudience` when queued without an Audience. A valid Moderator-supplied blocked reason, including a later capacity wrapper's `busy` reason, SHALL be retained. The engine SHALL NOT emit the contract's `replaced` or `unavailable` reasons on invented paths: replaced work is discarded, and a required Moderator that cannot start or rejects maps to `unverified`; the shared constants remain unchanged.
6. **ENG-SCR-06** THE Game SHALL enforce screening deadlines with its Clock and validate the strict Moderator result union `{ allowed: true }` or `{ allowed: false, reason: string }`. Unknown keys and non-string reasons SHALL fail closed to `SCREENING_REASONS.unverified`; a blank string blocked reason SHALL normalize to `SCREENING_REASONS.emptyReason`. An implementation that throws, rejects, or never settles SHALL fail closed within the same deadline.
7. **ENG-SCR-07** WHEN Message_Reveal happens, THE Game SHALL first flush and close any remaining turn Reaction_Window, send everyone `reveal { seat, text, blocked, passed, pointAt: null, at, challengeTo? }`, set `PublicState.lastReveal` to it, add it to the Transcript, and push state; `text` SHALL be `null` when `blocked` or `passed`. The turn Segment SHALL already be closed during reviewing, so no gesture is accepted or flushed from that gap.
8. **ENG-SCR-08** THE Game SHALL give a verdict no effect after its screening deadline, after its pending message was replaced or revealed, after its owning turn scope ends, or after abort. A final pending verdict arriving during reviewing before its original screening deadline SHALL remain valid; reviewing SHALL last no later than that deadline, without resetting the timeout at turn end.
9. **ENG-SCR-09** THE Game SHALL treat a message whose cleaned text is empty as nothing sent (`passed`), SHALL NOT screen it, and SHALL NOT strike it.
10. **ENG-SCR-10** THE Game SHALL release every screening it started, aborting its signal, when the screening completes, is replaced, or the Game is aborted.

### Requirement 12: Challenges (ENG-CHAL)

**User Story:** As a player who was named, I want a short out-of-turn chance to answer, so that I can respond without breaking the turn order.

#### Acceptance Criteria

1. **ENG-CHAL-01** WHEN a discussion turn (not an ice breaker answer, not a trial defence, not a challenge answer) was revealed with text and `challenges` is on and at least one player is eligible, THE Game SHALL run a challenge; otherwise it SHALL run none, and no challenge SHALL follow a struck or silent message.
2. **ENG-CHAL-02** THE Game SHALL treat a living player as eligible to raise a hand unless it is the message's sender (the holder), whoever speaks next (the first speaker of the next round on the last turn of a round, nobody on the day's very last turn), or a player who has already been given the floor today.
3. **ENG-CHAL-03** WHILE a discussion message is still being typed, THE Game SHALL let an eligible player raise or lower an early hand with `challenge { raised }`, keep early hands private (only `PrivateState.challengeRaised`), carry them into the call as raised hands, and clear them when the next turn opens.
4. **ENG-CHAL-04** THE Game SHALL open the call for `CHALLENGE_CALL_SECONDS` with `challenge = { stage: 'call', holderSeat, hands: [] }` and `phaseEndsAt` at the call's end, let eligible players raise and lower hands, ask an AI to raise a hand only when the message names it (ENG-RULE-07), with the window minus `min(300 ms, 10 %)` as its budget, and end the challenge silently when no hand is up at the end of the call.
5. **ENG-CHAL-05** WHEN the call ends with at least one hand up, THE Game SHALL open the grant for `CHALLENGE_GRANT_SECONDS`, publish all raised hands together in ascending seat order, and let the holder choose one of them or keep the floor: a human holder sends `grant { seat }` (`null` keeps), an AI holder is asked through `brain.grant` with the message and the raised hands' names; the choice SHALL stay private (`PrivateState.challengeChoice`) until the window closes.
6. **ENG-CHAL-06** WHEN the grant window closes, THE Game SHALL resolve it: an invalid `grant` message (a seat that is not a raised living hand) SHALL be ignored when it arrives and SHALL NOT replace the last accepted choice, while an explicit `null` is a valid choice to keep the floor; at the close the Game SHALL revalidate the accepted choice, so a human holder who never chose, who chose `null`, or whose accepted choice is no longer a raised living hand keeps the floor; an AI holder with no usable answer, including when no model call was started because there was no Audience, gives the floor to the first raised hand its own message named, else keeps it; the pick SHALL be one of the raised hands and alive.
7. **ENG-CHAL-07** WHEN the holder keeps the floor, THE Game SHALL announce `challengeKept` (kind `info`, not logged as narration) with the waiting players named, spend nobody's allowance, and add the structured Transcript line "{names} raised their hands to challenge {holder}. {holder} kept the floor.".
8. **ENG-CHAL-08** WHEN the holder grants the floor, THE Game SHALL announce `challengeGranted`, mark the challenger as given the floor today, set `stage = 'speaking'`, give the challenger one turn of `challengeSeconds` that is sent, screened, and revealed like any message with `challengeTo = holderSeat`, and add the structured Transcript line "... {holder} gave the floor to {name}.".
9. **ENG-CHAL-09** WHEN a challenge ends, THE Game SHALL continue the normal speaking order from the holder (the next seat after the holder speaks next) without consuming the challenger's normal turn, and SHALL anchor `upcomingSpeakers` on the holder during the challenge.
10. **ENG-CHAL-10** A challenge answer SHALL NOT itself be challengeable, there SHALL be no challenge in the ice breaker or the trial, and with `challenges` off the Game SHALL run no call, accept no `challenge` or `grant` message, and put no challenge context in any Brain context.
11. **ENG-CHAL-11** IF a player who has already been given the floor today raises a hand, THEN THE Game SHALL send that player the warn notice "You have had your challenge today. Each player gets one a day." and SHALL NOT raise the hand.
12. **ENG-CHAL-12** THE Game SHALL give both challenge windows the same length whoever decides, so that an instant answer by an AI holder and a slow click by a human holder resolve at the same deadline.

### Requirement 13: Reactions (ENG-REACT)

**User Story:** As a player, I want thumbs reactions that publish in shared batches, so that neither click time nor model speed shows.

#### Acceptance Criteria

1. **ENG-REACT-01** THE Game SHALL accept `gesture { kind }` with `thumbs_up` or `thumbs_down` from living players only while a Segment is open and `clock.now() < segment.endsAt` in `day_discussion` (ice breaker and challenge windows included), `day_accuse`, `day_trial`, or `day_vote`. It SHALL ignore gestures during reviewing, between Segments, in any other phase (including blackout), at or after the Segment deadline, or from eliminated players.
2. **ENG-REACT-02** THE Game SHALL use unscaled 4,000 ms Reaction_Windows aligned to each Segment's absolute start, retain at most one request per seat per window with the latest winning, and publish the kept requests together in ascending seat order as `gesture` messages (`buildDayGesture`, `targetSeat: null`) stamped with the nominal window end. An expired window SHALL reject new requests even if its timer has not run; after lag, requests SHALL be assigned by the current absolute interval, never an expired bucket.
3. **ENG-REACT-03** WHEN a Segment ends before its final Reaction_Window's nominal end, THE Game SHALL flush that partial bucket immediately at Segment end, stamped with the nominal window end; this is the explicit exception to full-window boundary publication. Turn gestures SHALL flush before the reveal, and phase-ending gestures before the next phase's output. Every turn, challenge call, challenge grant, accusation input round, separate accusation-result display, linger, and whole final-vote phase SHALL be a separate Segment; final-vote ask windows and hand displays SHALL share that vote Segment.
4. **ENG-REACT-04** WHEN a window opens, THE Game SHALL, for each living AI that did not send the latest revealed message, has not yet considered it, and has no reaction request in flight, mark the message considered and, when `rng() < AI_REACTION_CHANCE`, call `brain.react` with `phase`, `speaker` (the reveal's author, not the current speaker), `message`, and a budget of `min(AI_REACTION_TIMEOUT_MS, time left in the Segment − 100 ms)`.
5. **ENG-REACT-05** THE Game SHALL make no AI reaction call for an absent, passed, struck, or self-sent message, during challenge call/grant windows, or without an Audience. A valid result arriving in a later Reaction_Window of the same Segment before its deadline SHALL enter that current bucket. A result at or after Segment end, after the AI is eliminated, after its reveal is superseded, or after abort SHALL be discarded without extending any phase; batch-window changes alone SHALL NOT cancel it.
6. **ENG-REACT-06** THE Game SHALL add each published gesture to the Transcript as "  {name} gave thumbs up." or "  {name} gave thumbs down." and SHALL publish identical gestures for identical requests whatever the order in which human clicks and model replies arrived.

### Requirement 14: Linger (ENG-LING)

**User Story:** As a player, I want the last message to stay readable before the next phase wipes it.

#### Acceptance Criteria

1. **ENG-LING-01** AFTER the last discussion turn of the day and its optional challenge have finished, and after the last trial defence, THE Game SHALL linger on the latest reveal then visible for `readingMs(text)` before moving on, with its own reaction Segment and `phaseEndsAt`. If a challenge answer follows the last discussion turn, the linger SHALL show and measure that answer; if the holder kept the floor or nobody challenged, it SHALL show the original last discussion reveal.
2. **ENG-LING-02** WHEN the last message was struck or silent, THE Game SHALL linger for the 6,000 ms minimum.

### Requirement 15: Accusations (ENG-ACC)

**User Story:** As a living player, I want to mark everyone I distrust privately and see the result all at once.

#### Acceptance Criteria

1. **ENG-ACC-01** WHEN discussion ends, THE Game SHALL open phase `day_accuse` for `accuseSeconds`, announce `accuseStart`, and accept `accuse { targetSeat, accused }` from living players until the Deadline_Rule closes it.
2. **ENG-ACC-02** THE Game SHALL set the sender's mark on `targetSeat` when `accused: true` and clear it when `accused: false`, idempotently: repeated sets or clears SHALL cause no additional change. It SHALL ignore self, dead, or nonexistent targets, keep each player's marks private (`PrivateState.yourAccusations`, ascending) until the clock runs out, and keep unrevealed marks out of public state and events.
3. **ENG-ACC-03** THE Game SHALL ask each living AI once through `brain.accuse` with `candidates` (every other living player) and a budget of `accuseSeconds` minus 1 s; the answer SHALL replace that AI's marks, and names that are unknown, dead, or the AI's own SHALL be ignored.
4. **ENG-ACC-04** WHEN the clock runs out, THE Game SHALL tally with `tallyAccusations`, send everyone an `accusations` message with every tally, set `suspects` to the seats on trial and `accusationsRevealed` to true, and keep the result on display for `LINGER_MS` with reactions open.
5. **ENG-ACC-05** IF no player is on trial, THEN THE Game SHALL announce `noTrial`, enter `day_result` with no trial for `RESULT_MS`, and continue to the blackout (or game over when a winner is decided).
6. **ENG-ACC-06** THE Game SHALL measure the accusation majority against the other living players (`eligible = living − 1`), unlike the status vote, which measures a majority of all living players.

### Requirement 16: Trial (ENG-TRIAL)

**User Story:** As an accused player, I want one defence turn before the vote.

#### Acceptance Criteria

1. **ENG-TRIAL-01** WHEN at least one player is on trial, THE Game SHALL enter `day_trial`, announce `trialStart` with the accused names joined as "A, B and C", and give each accused, in ascending seat order, one turn of `turnSeconds` that is sent, replaced, screened, and revealed like a discussion message with the Transcript suffix ` (defending)`.
2. **ENG-TRIAL-02** THE Game SHALL publish the remaining accused as `upcomingSpeakers` during the trial, allow reactions, allow no challenge, and linger on the last defence under ENG-LING-01.
3. **ENG-TRIAL-03** THE Game SHALL skip an accused whose seat is no longer alive when their turn is reached.

### Requirement 17: Final vote (ENG-VOTE)

**User Story:** As a living player, I want a show of hands on each accused, one at a time, with hands that cannot be taken back.

#### Acceptance Criteria

1. **ENG-VOTE-01** WHEN the last defence has lingered, THE Game SHALL enter `day_vote`, announce `voteStart`, and handle the accused one at a time in ascending seat order, setting `voteCandidateSeat` to the accused being asked about.
2. **ENG-VOTE-02** THE Game SHALL give each accused an ask window of `voteAskMs(accusedCount, voteSeconds)` (15 s each for one or two accused, 10 s each for three, 8 s each for four or more with the default 30 s), so that the total can exceed `voteSeconds` (D-03), and SHALL publish the actual deadline of each window as `phaseEndsAt`.
3. **ENG-VOTE-03** WHEN a living player sends `vote { targetSeat }` during the ask window of the current accused, THE Game SHALL raise that player's hand when `targetSeat` equals the current accused and lower it when `targetSeat` is `null`; it SHALL ignore a vote for any other seat, a vote from the accused being asked about for itself, and any vote at or after the window's deadline.
4. **ENG-VOTE-04** THE Game SHALL treat a hand raised for an earlier accused as final: it cannot be lowered, and the same player cannot raise a hand for a later accused (one vote per day); abstaining is saying no every time.
5. **ENG-VOTE-05** THE Game SHALL ask each living AI once before the first name is called through `brain.vote` with `candidates` (the accused) and a budget of the first ask window minus 1 s; an AI that names itself or returns no usable name abstains, and its hand goes up when its chosen accused is called.
6. **ENG-VOTE-06** WHEN an accused's window closes, THE Game SHALL publish `hands` with `{ seat, voters }` (voters ascending), set `handsUp` to true for `HANDS_MS`, then move to the next accused; a player cannot vote for itself even when on trial.
7. **ENG-VOTE-07** WHEN the last accused's hands have been shown, THE Game SHALL tally with `tallyVotes`, send everyone a `votes` message and set `voteResult` with the full record including abstentions, and enter `day_result` for `RESULT_MS`.
8. **ENG-VOTE-08** THE Game SHALL announce `voteEliminated` (kind `vote`) when somebody is eliminated, and `voteNobody` for a tie or for no votes (the right variant for each), without revealing any role, and SHALL set `eliminatedBy = 'vote'` publicly.
9. **ENG-VOTE-09** THE Game SHALL run the win check after the vote has been applied, record the winner internally without publishing it before `game_over`, and move to the blackout or to game over after `RESULT_MS`.

### Requirement 18: Blackout (ENG-BLK)

**User Story:** As an Infiltrator, I want to choose a target in the dark; as a Hunter with a power, I want to use it; and everyone's identities must stay hidden.

#### Acceptance Criteria

1. **ENG-BLK-01** WHEN a blackout starts, THE Game SHALL enter phase `blackout` numbered `dayNumber + 1`, announce `blackoutFalls` (kind `blackout`, logged), clear the previous day's accusation and vote data, refresh the Mastermind under ENG-BLK-02, and introduce the AI Infiltrators to each other (from now on their prompts list their partners).
2. **ENG-BLK-02** WHEN a blackout starts and the Mastermind is out, or is a disconnected human, THE Game SHALL pass the Mastermind role to the next living Infiltrator that can act (alive and either an AI or a connected human), or to the first living Infiltrator when none can; and SHALL tell human Infiltrators: the new Mastermind "You are now the Mastermind: only your Erase counts this blackout.", every other human Infiltrator "{name} is now the Mastermind.".
3. **ENG-BLK-03** THE Game SHALL run `blackoutRoundCount(config)` rounds of `blackoutRoundSeconds` (4 when the AI are the Infiltrators, `blackoutRounds` when the humans are), independent of how many Infiltrators are left, each round ending at an absolute deadline (ENG-LIFE-11).
4. **ENG-BLK-04** WHEN a living human Infiltrator sends `blackout { targetSeat }` during a round, THE Game SHALL accept a living Hunter-side seat that is not itself and not another Infiltrator, or `null` to clear the pick; and SHALL reject a self, partner, dead, or non-existent target, a pick from an eliminated player, and a pick received at or after the blackout's end (the last round's absolute deadline); the round boundaries inside the blackout SHALL NOT close human input.
5. **ENG-BLK-05** THE Game SHALL let the Mastermind's latest pick be the erase order and treat every other Infiltrator's pick as a suggestion; no selection SHALL mean no erase; suggestions alone SHALL erase nobody.
6. **ENG-BLK-06** WHEN a human Infiltrator picks, THE Game SHALL send the other living human Infiltrators a `blackout_signal` to the recipients returned by `blackoutSignalRecipients` (after ENG-LIFE-10 has accepted the sender), and SHALL fill `blackoutPartners`, `blackoutMastermindSeat`, and `blackoutSignals` for Infiltrators only in phase `blackout`.
7. **ENG-BLK-07** THE Game SHALL, when the AI are the Infiltrators, run rounds 1–3 as suggestion rounds in which every living AI Infiltrator (the Mastermind included) is asked through `brain.blackoutSignal` with the others' latest suggestions, run round 4 as the decision round in which only the Mastermind is asked and its answer is the erase order, keep the earlier pick when an answer fails or is empty, and give each call the time left in the round minus 800 ms as its budget.
8. **ENG-BLK-08** THE Game SHALL, for a lone (or last remaining) AI Infiltrator, treat every round as a decision round: it decides in round 1 and is asked again only if its model gave no usable answer.
9. **ENG-BLK-09** IF the AI Mastermind never decided, THEN THE Game SHALL erase the most-suggested legal target among the living Infiltrators' picks (`resolveInfiltratorTarget`, ties broken with `rng`), and no suggestions SHALL mean no erase.
10. **ENG-BLK-10** THE Game SHALL let a living Guardian pick one living player to shield, itself included, and a living Examiner pick one living player other than itself to examine, through the same `blackout` message for a human and through one `brain.choose` call per blackout for an AI, launched as the blackout starts with the time left in the blackout minus 1 s as its budget; a Guardian or Examiner pick from an eliminated player SHALL be rejected.
11. **ENG-BLK-11** WHEN the blackout ends, THE Game SHALL give an Examiner that is alive at that moment, before the erase is applied, and that picked someone, the private notice "Examination result: {name} is {an AI / human}.", add the result `{ examinerSeat, seat, team, blackout }` to its examinations, and write a private Transcript line; the result SHALL reach only the Examiner.
12. **ENG-BLK-12** THE Game SHALL send no thumbs and no private signal in a blackout other than the Infiltrator signals of ENG-BLK-06, and SHALL start no AI work for a role that has no blackout action (a plain Hunter).

### Requirement 19: Lights on and the win check (ENG-LIGHT)

**User Story:** As a player, I want the morning to say what happened without leaking who anyone is.

#### Acceptance Criteria

1. **ENG-LIGHT-01** WHEN the blackout ends, THE Game SHALL resolve the erase: a chosen target that is not shielded SHALL be erased (`eliminatedBy = 'blackout'`) and announced with `lightsOnDeath` (kind `death`); a target equal to the Guardian's shield SHALL erase nobody and be announced with the shielded variant of `lightsOnNoDeath` (kind `lights_on`); no target SHALL erase nobody and be announced with the no-target variant of `lightsOnNoDeath`.
2. **ENG-LIGHT-02** THE Game SHALL run the win check after the erase and after the final vote only, record the result internally, publish nothing about it before `game_over`, and let `lights_on` last `LIGHTS_ON_MS` after the announcement before continuing to the next day or to game over.
3. **ENG-LIGHT-03** THE Game SHALL write the matching Transcript lines: the death or "no death" line for everyone, and "Infiltrators: final target was {name}." or "Infiltrators: no target was chosen." for Infiltrators only.

### Requirement 20: Game over and abort (ENG-OVER)

**User Story:** As a player, I want the disguises to come off together at the end, and an abort to reveal nothing.

#### Acceptance Criteria

1. **ENG-OVER-01** WHEN a winner is decided and the closing pause has elapsed, THE Game SHALL set the phase to `game_over` and push state in which `winner`, every `revealedRole`, and `finalPlayers` appear together (CON-PUB-03), and only then announce `gameOver` (kind `win`, logged) and send the `game_over` message built with `buildGameOver`.
2. **ENG-OVER-02** BEFORE phase `game_over`, THE Game SHALL name no winner in any message, narration, or event, including in `lights_on` and `day_result` after a winner was internally decided. Another seat's role or kind SHALL reach only a recipient authorized by the `01-contracts` visibility rules, including an Examiner's private result and Infiltrator blackout knowledge; a player's own role notice is permitted. No public role/kind disclosure SHALL occur before the final atomic disclosure.
3. **ENG-OVER-03** THE Game SHALL choose the `gameOver` variant by the winning team and use `winningKind` for `{who}` ("The machines win this one." or "Humanity wins this one.").
4. **ENG-OVER-04** AFTER `game_over`, THE Game SHALL ignore every `handle` call, keep serving `pushStateTo` with the same final disclosure (including on reconnect), and leave returning to the lobby to the room layer.
5. **ENG-OVER-05** WHEN the Game is aborted, THE Game SHALL leave the host-visible notice and the return to the lobby to the room layer, and the snapshot of an aborted game SHALL NOT be used to disclose roles, kinds, or a winner.

### Requirement 21: Fixed narration (ENG-NARR)

**User Story:** As a player, I want factual announcements rendered from fixed templates, so that counts, names, and winners are never generated text.

#### Acceptance Criteria

1. **ENG-NARR-01** THE Narration_Module SHALL render every template of `build/06-narrator-screening-and-icebreaker.md` section 5 verbatim, with its kind and logged flag, choosing between variants with `rng`, and SHALL make no model call and use no timer to do so.
2. **ENG-NARR-02** THE Narration_Module SHALL join name lists as "A, B and C" (one name alone, two names as "A and B"), inflect singular and plural forms ("report/reports", "hand was/hands were", "Hunter remains/Hunters remain", "stands/stand", "their turn/their turns", "them/them all", "the accused/them") correctly for every count, and use the mode's word for machines or humans.
3. **ENG-NARR-03** THE Game SHALL announce through one function that sends `{ t: 'narration', text, kind }` to everyone, adds `Narrator: {text}` to the Transcript only when the template is marked logged, and consumes no model-capacity slot.
4. **ENG-NARR-04** THE Narration_Module SHALL render the role and notice texts of `build/03-game-rules.md` sections 4 and 18 exactly, using `roleLabel`, `roleWithArticle`, and `sideLabel` from the Protocol_Module.
5. **ENG-NARR-05** THE rendered player-facing text SHALL use the AI-against-humanity vocabulary (Infiltrators, Hunters, Guardian, Examiner, Mastermind, Erase, Blackout, Lights on, Vote out, Narrator) and SHALL contain no name from an unrelated party game.

### Requirement 22: Transcript (ENG-TRANS)

**User Story:** As an AI player, I want the full log of what my role may know, and as a human, I want it to leak nothing.

#### Acceptance Criteria

1. **ENG-TRANS-01** THE Transcript SHALL record every event of `build/05-ai-players-and-prompts.md` section 6 with the line formats exactly as written there: intro, phase headers (`--- Day {n} ---`, `--- Blackout {n} ---`), say (including struck, silent, `(you)`, ` (defending)`, ` (answering the ice breaker)`, and ` (challenge, answering {holder})`), challenge, thumbs, blackout picks, accusations, trial, vote, status vote, status report, death, no death, blackout result, private lines, and narration.
2. **ENG-TRANS-02** THE Transcript SHALL render `renderFor(seat)` so that Infiltrator-only lines (blackout picks, the final target) appear only for living or eliminated Infiltrator seats, an examination appears only for its Examiner, a `[Private]` line only for its seat, and every other line for every seat.
3. **ENG-TRANS-03** BEFORE game over, THE Transcript SHALL disclose another seat's role or kind only to a viewer authorized to know it, including private examination results for that Examiner and Infiltrator-only knowledge under ENG-TRANS-02, 04. No unauthorized viewer SHALL learn a role or kind through a rendering, including for eliminated seats; public phase and death lines SHALL disclose neither.
4. **ENG-TRANS-04** THE Transcript SHALL list a seat's fellow Infiltrators only from the first blackout on (ENG-BLK-01), and SHALL put `allies` in a Brain context only for Infiltrators and only from that blackout.
5. **ENG-TRANS-05** THE Game SHALL render each AI decision's `transcript` from the Transcript at the time of the call and SHALL NOT pass the Transcript's internal objects to a Brain.
6. **ENG-TRANS-06** THE Transcript SHALL record a failed status vote without team counts and SHALL record an approved report with the counts and who raised a hand.

### Requirement 23: AI orchestration (ENG-AI)

**User Story:** As a game owner, I want every AI decision bounded, validated, and cancellable, so that a slow or broken model never changes the game.

#### Acceptance Criteria

1. **ENG-AI-01** THE Game SHALL build each Brain context with the base fields `transcript`, `living` (living codenames), `allies`, `day`, and `signal`, plus the method-specific fields of `build/05` section 3, and SHALL call a Brain method at most once per documented decision point.
2. **ENG-AI-02** THE Game SHALL give every Brain call an absolute Clock deadline for its budget and its own AbortSignal, aborting it on completion, Game abort, expiration of the call's declared phase/window/Segment scope, or when no longer wanted. A rejection, timeout, or wrong-shaped result within a live scope SHALL map to `BRAIN_FALLBACKS[method]`; an expired scope SHALL cause no effect, including no fallback applied to a later decision (ENG-LIFE-03).
3. **ENG-AI-03** THE Game SHALL match names returned by a Brain to seats with `matchCandidateName` against the allowed living candidates, and SHALL ignore a name that does not match exactly (trimmed, case-insensitive).
4. **ENG-AI-04** THE Game SHALL treat an optional Brain method that is absent (`statusVote`, `react`, `challenge`, `grant`) as its fallback (abstain, no reaction, no hand, no grant) and SHALL NOT fail.
5. **ENG-AI-05** THE Game SHALL accept a late or abort-ignoring Brain result without effect: it SHALL not publish, change a pick, extend a phase, or run twice.
6. **ENG-AI-06** THE Game SHALL start no Brain call when there is no Audience, and SHALL resume starting calls for future decision points when an Audience returns.
7. **ENG-AI-07** WHEN the supplied BrainFactory is wrapped by the `01-contracts` reference wrapper, THE Game SHALL behave identically to the unwrapped factory in every decision, including a status vote in mode `'humans'` where the AI form the majority, so that the wrapper path of Q-01 is exercised; the live capacity wrapper itself is tested in `05-ai-and-narrator`.
8. **ENG-AI-08** THE Game SHALL give an AI that has been eliminated no further call and SHALL discard its in-flight results.

### Requirement 24: Mock decision makers (ENG-MOCK)

**User Story:** As a developer, I want deterministic mock AI and a mock Narrator, so that complete games run without a model.

#### Acceptance Criteria

1. **ENG-MOCK-01** THE MockBrain SHALL implement all nine Brain methods, be constructed with an `rng`, its own `identity` (`codename` and `role`, supplied by the factory from the seat's identity), a `challenges` flag, and an optional latency, and behave as `build/05` section 14: random but team-aware, with the stated probabilities and the stated line lists verbatim.
2. **ENG-MOCK-02** THE MockBrain SHALL, for the same seed and the same contexts, return the same decisions, and SHALL never use `Math.random`.
3. **ENG-MOCK-03** THE MockBrain's `statusVote` SHALL never raise a hand on Day 1 and later raise with probability 0.35 for an Infiltrator and 0.65 for a Hunter; its `vote` SHALL pick a random accused that is not itself or an ally, abstaining 10 % of the time; its `blackoutSignal` SHALL follow the most-suggested target 80 % of the time; its `grant` SHALL keep the floor 20 % of the time.
4. **ENG-MOCK-04** THE MockModerator SHALL allow every message, and a Game using it SHALL still apply every rule of ENG-SCR.
5. **ENG-MOCK-05** THE Game SHALL accept the MockBrain and MockModerator through the same factory and interface as any other implementation, and mock mode SHALL NOT bypass any engine rule or any account check of `03-rooms-and-access`.
6. **ENG-MOCK-06** THE default PersonaSource of this spec SHALL return a deterministic neutral persona per seat for tests, SHALL carry no per-seat information about kind, and the real personalities SHALL come from `05-ai-and-narrator`.

### Requirement 25: Privacy of engine output (ENG-PRIV)

**User Story:** As a player, I want nothing in the engine's output to reveal what I am not allowed to know, at any moment.

#### Acceptance Criteria

1. **ENG-PRIV-01** THE Game SHALL derive every `state` message from `snapshot()` through the `01-contracts` projections and SHALL send no object built from internal state directly.
2. **ENG-PRIV-02** THE `snapshot()` function SHALL return a fresh `TableSnapshot` that shares no object with the Game's internal state, so that a caller cannot change the engine through it.
3. **ENG-PRIV-03** THE Game SHALL send each private fact (a role notice, examination result, Mastermind change, struck message, challenge refusal, or `blackout_signal`) only to its authorized recipients. Another seat's unrevealed text, marks, ballots, picks, shield/examine target, challenge hand, or grant choice SHALL reach a recipient only when that recipient and phase are authorized by the `01-contracts` visibility gates; public publication at the specified reveal is permitted.
4. **ENG-PRIV-04** BEFORE `game_over`, THE Game SHALL reveal a player's role or kind only to authorized recipients under `01-contracts`: own role notices, Examiner results, and role-scoped blackout knowledge remain permitted. Public state and broadcasts SHALL reveal no individual role or kind. Brain notes, personas, and internal Transcript text SHALL appear in no outbound message to a human; rendering a Transcript for an authorized Brain context is governed by ENG-TRANS.
5. **ENG-PRIV-05** THE Game SHALL keep a decided winner out of every message until `game_over` and SHALL keep the final disclosure identical in later `state` messages and on reconnect.

### Requirement 26: Deterministic complete games and test quality (ENG-TEST)

**User Story:** As a reviewer, I want evidence that complete games finish correctly in both modes at every table size and that the tests can fail.

#### Acceptance Criteria

1. **ENG-TEST-01** THE Test_Suite SHALL provide a Game_Driver and fixtures (fake Clock, recording GameHost with per-member inboxes and a public log, scripted human players, seeded random source) in `tests/helpers/`. The Clock SHALL support orderly timer advancement, setting `now()` forward without firing callbacks (lag mode), separately draining overdue callbacks without rewinding `now()`, and reporting pending work.
2. **ENG-TEST-02** THE Test_Suite SHALL play complete games to `game_over` with the MockBrain, the MockModerator, and scripted human players, in mode `'ai'` and mode `'humans'`, for table sizes from 4 to 16 (including every size boundary and with the Guardian and Examiner toggles on and off), over a set of seeds, and SHALL check that each game ends with the winner given by an independent win-check oracle.
3. **ENG-TEST-03** THE Test_Suite SHALL cover setup (roles, thresholds for the Guardian at 3 and the Examiner at 4 Hunters, uniqueness, seeded shuffling, AI-count suggestions (3, 6, and 10 humans give 1, 2, and 3 AI in mode `'ai'`; 1, 2, and 5 humans give 3, 6, and 11 AI in mode `'humans'`)), speaking order and skipping, accusation and vote thresholds (2 of 3, 3 of 4, 8 of 15), blackout powers in both modes, and status-report boundaries, each with accepted and contrasting cases.
4. **ENG-TEST-04** THE Test_Suite SHALL assert acceptance just before every deadline and rejection exactly at it, including in lag mode before timer callbacks run. Latency-masking tests SHALL vary only delivery times of the same final speech with every final screening verdict settled before turn end, keep other accepted inputs and reaction requests fixed, and compare the timestamped trace to every recipient except the speaker. That trace SHALL be identical; the speaker's private acknowledgments/state and runs whose screening continues into reviewing SHALL be tested separately against their own timing contracts. Clock-lag tests SHALL verify absolute deadlines, expired-input rejection, skipped obsolete work, and outcomes derived from the same timely accepted decisions; they SHALL NOT require identical traces or outcomes from different available AI decision rounds.
5. **ENG-TEST-05** THE Test_Suite SHALL cover cancellation: abort at every phase, abort during screening, a Brain that ignores its signal, late results after a phase or turn change, a restart with independent state, and no pending timers or un-aborted signals afterwards.
6. **ENG-TEST-06** THE Test_Suite SHALL check privacy over whole games: after every step, every outbound message to every recipient SHALL be checked against the independent `publicObservation` and `privateObservation` oracles of `01-contracts`, and sentinel strings planted in Brain notes, personas, and unrevealed text SHALL appear in no message outside their permitted recipient.
7. **ENG-TEST-07** THE Test_Suite SHALL give every privacy, timing, and cancellation method a failing control: a deliberately defective engine variant or test-local wrapper (early reveal, early winner disclosure, accepted late action, a Brain result applied after the Token moved, a leaking message) that the same check rejects.
8. **ENG-TEST-08** EVERY test name SHALL cite the requirement IDs it covers; EVERY accepted case SHALL have a contrasting case that expects a different outcome; no test SHALL assert on source text; expected wording, counts, and times SHALL be literals from the brief, not values computed by the code under test; and tests SHALL use the seeded random source and fake Clock, never real time.
9. **ENG-TEST-09** THE Test_Suite SHALL run offline with no credentials, no live provider, and no read of the developer's Project-root `.env`.
10. **ENG-TEST-10** THE Test_Suite SHALL include property tests (fast-check, at least 100 runs, tagged `// Feature: 02-rules-engine, Property <n>: <title>`) for the properties listed in the design.

### Requirement 27: Completion evidence (ENG-EVID)

**User Story:** As a project lead, I want this spec closed with recorded evidence, so that the rooms, client, and AI specs start from a verified engine.

#### Acceptance Criteria

1. **ENG-EVID-01** WHEN the spec closes, THE Completion_Record SHALL list every requirement ID in this document with exactly one status (`implemented` or `pending`), the files created or changed, and the results of `npm run typecheck`, `npm test` (file and test counts), and `npm run build`, each with its command line and exit code.
2. **ENG-EVID-02** THE Completion_Record SHALL list each open decision in this document with its resolution and SHALL record any change to `.kiro/steering/` made by this spec.
3. **ENG-EVID-03** IF a check was not run, was run before the last file change, or failed, THEN THE Completion_Record SHALL list it as `pending` or `failed` with the reason and the command that completes it.
4. **ENG-EVID-04** THE Completion_Record SHALL state the mock-play gate result (complete deterministic games in both modes, the major phases, powers, challenges, reactions, status reporting, cancellation, and winners) and SHALL list what remains for `03-rooms-and-access`, `04-client-hud`, and `05-ai-and-narrator`, including the live capacity wrapper evidence for Q-01.

## Decisions

These resolutions incorporate the requested review corrections. They settle the product and interface choices for task planning; they do not authorize implementation. The design records the consequences and handoffs.

| ID | Question | Resolution | Affects |
| --- | --- | --- | --- |
| ENG-OD-01 | Where do the mock decision makers, built-in ice breaker questions, and fallback history live? | In this spec: `MockBrain` and `MockModerator` (`build/00` lists "mock decisions" for the engine; the mock-play gate needs them), and the 32 built-in questions with `fallbackQuestion` and `QuestionHistory`. `05-ai-and-narrator` keeps real providers, the generated question pool, personalities, typing, prompts, and capacity wrappers, and reuses these mocks, lists, and shared history without duplication. `05` adapts `QuestionProvider.request` to pool `take(side, waitMs, signal)`; `03` owns server-wide history and room/config prefetch with `05`. The design records the module-name deviations from the brief. | ENG-MOCK, ENG-ICE |
| ENG-OD-02 | Who defines the interface between the engine and the room layer? | This spec defines `GameHost`, `Clock`, and `GameServices`; `03-rooms-and-access` implements `GameHost` over real sockets and `Clock` over real timers. The engine sends messages only through `GameHost.send` and never touches a socket. | ENG-SVC |
| ENG-OD-03 | Who sends the "host ended the game" notice and the return to the lobby after an abort? | The room layer. The engine only stops (`abort()`), sends nothing further, and reports `{ kind: 'aborted' }`. This keeps the lobby and host rules in `03-rooms-and-access`. | ENG-LIFE-04, ENG-OVER-05 |
| ENG-OD-04 | In what order does the engine send the end-of-game messages? | Set phase `game_over` and push state (final disclosure), then the `gameOver` narration, then the `game_over` message. No winner or public role disclosure is sent before `game_over`; authorized private role/kind disclosures remain permitted (CON-EVT-07, ENG-PRIV-04). | ENG-OVER-01, ENG-OVER-02 |
| ENG-OD-05 | What does a message that cleans to nothing (for example only punctuation) do? | It is treated as nothing sent: `passed`, not screened, not struck. `build/10` says "Punctuation alone is a pass". | ENG-SCR-09, ENG-TURN-06 |
| ENG-OD-06 | Does a settled draft show as `submitted`/`sentText`? | Yes: a non-empty settled draft sets `submitted: true` and appears in `sentText`, without a notice; the first explicit send still receives "Sent." Carry that client behavior to `04-client-hud`. | ENG-TURN-03, ENG-TURN-05 |
| ENG-OD-07 | Which timed parts have their own Reaction_Windows, and how is a partial last window stamped? | Segments are each speaking turn until input close, each challenge call, each challenge grant, the accusation input round, a separate accusation-result display, each linger, and the entire final-vote phase (all ask windows and hand displays). Windows are unscaled 4,000 ms; a partial window flushes at Segment end before the next reveal/phase output with its nominal end stamp. Reviewing and gaps accept no gestures; a timely reaction reply may move to a later bucket of the same Segment. | ENG-REACT-02, ENG-REACT-03 |
| ENG-OD-08 | Does the engine rely on the capacity and moderation wrappers for deadlines and fallbacks? | No. The engine applies deadlines, signals, shape validation, and fallbacks itself (defense in depth), so a raw or scripted implementation behaves safely. The live wrappers add capacity limiting in `05`; Q-01 evidence here uses the `01-contracts` reference wrapper and `05` repeats it with the live wrapper. | ENG-SVC-09, ENG-SCR-06, ENG-AI-07 |
| ENG-OD-09 | Where do timing constants and formulas live? | `src/server/timing.ts`, so the lobby, tests, and later specs can import them without importing the engine. | ENG-RULE-06, ENG-RULE-08 |
| ENG-OD-10 | What randomness does the real server use? | The engine takes any `() => number` in [0, 1). Tests pass `mulberry32`. `03-rooms-and-access` chooses the production source; the engine never calls `Math.random`. | ENG-SVC-04 |
| ENG-OD-11 | Does the engine own the steering switch? | Yes, as the `01-contracts` precedent: when the first implementation task of this spec starts, `structure.md` names `.kiro/specs/02-rules-engine/` as active. It is not changed during review. | ENG-EVID-02 |

Additional review resolutions:

- Human blackout picks remain open for the whole blackout, including between AI
  rounds, strictly before its absolute end (ENG-BLK-04, 10).
- Absolute deadlines prevent delayed callbacks from extending an existing window;
  clock jumps need not reproduce intermediate pushes or skipped AI decisions.
- Status-vote hands remain live for humans and AI (ENG-STAT-03, 04). AI answer
  latency may be observable in that specified public behavior; there is no added
  fixed-time hold for status votes.
- Screening evaluates Audience at queue time, and sends strike notices only at
  reveal (ENG-LIFE-07, ENG-SCR-01, 04).

## Out of scope

- Rooms, lobby membership, host election, reconnect credentials, admission limits, and `Room.start` checks beyond the table validation the engine repeats (`03-rooms-and-access`).
- Sockets, tickets, accounts, heartbeat, close codes, frame limits, and routing of `create`, `join`, `config`, `start`, `again`, `end_game`, and `ping` (`03-rooms-and-access`).
- Providers, prompts, personalities, typing habits, the live capacity wrapper and its 32-request limit, the Narrator provider and its prompts, the generated ice breaker pool, and provider timeouts (`05-ai-and-narrator`).
- Client networking, HUD, clocks, and any rendering or audio (`04-client-hud`, `06-scene-and-audio`).
- Any change to `build/`, `package.json`, or `package-lock.json`. No new dependency is needed: Zod 4 and fast-check are installed.
