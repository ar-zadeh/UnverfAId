# Implementation Plan: 02-rules-engine

## Overview

This plan implements `.kiro/specs/02-rules-engine/design.md` in TypeScript (ESM, Node.js 24.x). It follows the design's
proposed outline in seven stages:

1. **Activate and foundations.** Switch the steering to this spec (task 1.1), then `timing.ts`, `services.ts`, and the fake clock (tasks 2.1–2.3).
2. **Pure modules, in parallel on disjoint files.** `logic.ts` (3.1–3.4, serialized because they share one file), `narration.ts` (3.5–3.6), and `questions.ts` (3.7–3.8).
3. **Support modules.** `transcript.ts` (4.1–4.2), `agents/mock-brain.ts` (4.3), `agents/mock-moderator.ts` (4.4), and the recording host (4.5). Checkpoint 5 follows.
4. **`game.ts` core.** State, snapshot, `push` versus `pushStateTo`, tokens and abort, `waitUntil`, segments, the `handle` skeleton with eliminated-player rejection, and the game driver core (6.1–6.4).
5. **Phases, one at a time in `game.ts`.** Setup and intro, status vote, turns and drafts, screening, ice breaker, reaction segments and linger, challenges, accusations, trial, final vote, blackout, lights on, game over, and an AI orchestration review (7.1–10.5). Checkpoint 11 follows.
6. **Suites.** Oracles, scripted humans, failing controls, whole games, privacy, deadlines and lag, cancellation, and module boundaries (12.1–12.9).
7. **Gate and close.** Checkpoint 13 runs the final gate; task 14.1 writes the Completion_Record.

Every leaf task has **Design**, **Depends on**, **Requirements**, **Owns**, **Verify**, and **Done** (test tasks that carry
a correctness property also have **Properties**). Dependencies form a DAG; the wave summary is at the end. All tasks that edit
`src/server/game.ts` (6.1–6.3, 7.1, 7.2, 8.1, 8.2, 8.4, 8.5, 8.7, 9.1–9.3, 10.1–10.5) form one chain through **Depends on**,
so exactly one of them edits it at a time. Tasks that run in the same wave own disjoint files.

Foundation items EX-01 (SIGTERM on Linux or macOS) and EX-03 (offline run with the network blocked) stay pending in
`.kiro/specs/00-foundation/completion-record.md`; this plan does not close them.

## Execution policy: batching and consolidated verification

This policy replaces the earlier per-task delegation, duplicate verification,
strict file-ownership approval stops, and per-task reporting workflow. It changes
execution overhead, not gameplay, contract behavior, or the required final tests.

- The primary agent implements directly in batches of 2-5 related tasks, keeping
  task IDs and dependency order. Do not delegate automatically.
- Read relevant spec excerpts once per batch. Implement, fix routine failures,
  and review the batch diff once. Do not reopen passing work without a concrete
  regression or dependency change.
- Treat **Owns** as expected scope. Extend it for necessary in-scope changes,
  including stale test assertions, fixture isolation, shared helpers, and small
  spec clarifications consistent with the brief/contracts. Record a concise
  reason; do not ask for approval for each file or assertion. Protected paths
  remain protected, and independent assertions must remain meaningful.
- Consolidate **Verify** commands: run the directly affected tests and relevant
  TypeScript configs once per batch after meaningful changes. One passing run
  satisfies every task it covers. Do not repeat it for an additional review.
- Defer leaf-task requests for a full engine/project suite to checkpoints 11
  and 13, unless a particular cross-cutting change/failure warrants one sooner.
  Keep each checkpoint's own verification and the final typecheck/test/build.
  Do not mark a deferred checkpoint gate passed. Existing completed checkpoints
  do not need a retrospective rerun merely because this policy changed.
- Preserve required property tests, independent privacy oracles, failing
  controls, deadlines, cancellation, no-Audience behavior, and final coverage.
  Add tests for missing behavior/regressions, not to inflate a test count.
- Keep one compact evidence entry and one completion report per batch: task IDs,
  commands/exit codes, and material unresolved findings. Do not produce a long
  per-assertion narrative or repeatedly scan unchanged files.
- Continue through ordinary tasks and successful checkpoints. Ask only about a
  genuinely unresolved product/contract conflict, new dependency, destructive or
  external action, or a blocker that cannot be resolved within scope.
- The latest user instruction is no commit or push. Earlier task text assigning
  a commit after a gate does not override it. Do not read or change the real
  `.env`, change `build/`, or weaken the protected contracts.

## Rules for every task

- Node.js 24.x, TypeScript, ESM. Server relative imports end in `.js`. `src/shared/` uses no Node or DOM globals and imports nothing from `src/server/`, `src/client/`, or `tests/`. `src/client/` never imports `src/server/`.
- The Game and every module it uses call no `Date.now`, `setTimeout`, `setInterval`, or `Math.random`. Waiting goes through the injected `Clock`, and randomness through the injected `rng`.
- Tests use the Seeded_RNG `mulberry32` from `src/shared/random.ts` and the fake clock. Fixtures and doubles live only in `tests/helpers/`; nothing under `src/` imports from `tests/`. Engine test files live in `tests/engine/`.
- Tests run offline with loopback only, use synthetic data, need no credentials, call no live provider, and never read or modify the developer's Project-root `.env`. At checkpoints, record its size and modification time before and after, without reading it.
- `build/` is read-only. Never create, modify, rename, or delete anything under `build/`. Never edit `package.json` or `package-lock.json`; no new dependency is needed (Zod 4, fast-check, and Vitest are installed).
- No task may modify `src/shared/`, `src/server/projection.ts`, `src/server/validation.ts`, `src/server/agents/contract.ts`, `package.json`, `package-lock.json`, or `build/`. If a task finds a contract defect, it stops and reports it instead of editing those files.
- A task starts from its **Owns** field; the execution policy above permits necessary in-scope additions without a separate approval. Tasks that share a file run one at a time.
- Placeholder-slot rule (user-approved after task 7.2): when a task replaces a placeholder phase slot in `src/server/game.ts`, it may also update earlier test assertions that specifically require that slot's placeholder behavior (for example "phaseEndsAt is null while the slot is parked" or "no timer is pending while it waits"). The task text names those assertions, the orchestrator records each change in `.tmp/evidence/review-log.md`, and every independent behavioral check in the same tests is kept. Other in-scope regressions are fixed under the execution policy above; genuine contract conflicts still require a decision.
- Never write the legacy brief prefix (`docs` followed by `/build/`) into any file outside `build/`.
- Each test name cites its ENG requirement IDs. Each accepted case has a contrasting case that expects a different outcome. No test asserts on source text. Expected wording, counts, and times are literals from the brief or the requirements, never output of the code under test. Every privacy, timing, and cancellation check has a failing control (ENG-TEST-07).
- Property tests use `fast-check` with at least 100 runs and carry `// Feature: 02-rules-engine, Property <n>: <title>`.
- Shell commands target Windows PowerShell. Run focused tests with `npx vitest run <files>`. Use `npx tsc -p tsconfig.server.json --noEmit` for `src/server/` changes and `npx tsc -p tsconfig.json --noEmit` for `tests/` changes (`tsconfig.json` includes `tests/`). `npm run typecheck` runs all three project configs.
- Do not stage or commit `.kiro/agents/`, `.kiro/settings/`, `.tmp/`, `.env`, restored assets, or evidence files. Implementers do not commit. The primary agent prepares the result after the final gate; the latest user instruction prohibits committing or pushing.

## Tasks

- [x] 1. Activate the spec
  - [x] 1.1 Point the steering at 02-rules-engine
    - Change the active-spec line in `.kiro/steering/structure.md` to `.kiro/specs/02-rules-engine/`. Keep every other line and the 40-line body limit. `tests/tooling/steering.test.ts` already accepts any existing spec folder with a `requirements.md`; do not edit it.
    - **Design:** Steering; Key design decisions (decision ENG-OD-11).
    - **Depends on:** none.
    - _Requirements: ENG-EVID-02 (steering change recorded at close); decision ENG-OD-11_
    - **Owns:** `.kiro/steering/structure.md`.
    - **Verify:** `npx vitest run tests/tooling/steering.test.ts tests/tooling/legacy-prefix.test.ts` passes.
    - **Done:** steering names `02-rules-engine` as the active spec, and the steering test still enforces every foundation steering rule.

- [x] 2. Build the foundations
  - [x] 2.1 Timing module
    - Create `src/server/timing.ts` with every constant of `build/03-game-rules.md` section 19 (INTRO_MS 10,000; LIGHTS_ON_MS 9,000; RESULT_MS 9,000; LINGER_MS 6,000; READ_LEAD_MS 3,000; READ_MS_PER_CHAR 50; READ_MAX_MS 20,000; DAY_GESTURE_WINDOW_MS 4,000; AI_REACTION_TIMEOUT_MS 10,000; AI_REACTION_CHANCE 0.5; VOTE_ASK_MIN_MS 8,000; VOTE_ASK_MAX_MS 15,000; HANDS_MS 4,500; STATUS_VOTE_MAX_MS 15,000; ICEBREAKER_WAIT_MS 40,000; DRAFT_SETTLE_MS 1,200; the 30,000 ms screening timeout) and the pure functions `readingMs`, `voteAskMs`, `statusVoteMs`, `statusRequired`, and `pauseMs(ms, scale) = round(ms × scale)`.
    - Write `tests/engine/timing.test.ts` with literals: `readingMs(null)` and `readingMs('')` are 6,000; a 100-character text gives 8,000; a 1,000-character text gives 20,000; `voteAskMs` is 15,000 for one or two accused, 10,000 for three, 8,000 for four or more at 30 s; `statusVoteMs(30)` is 15,000 and `statusVoteMs(10)` is 10,000; `statusRequired` of 4, 5, and 7 is 3, 3, and 4; `pauseMs(9000, 0.01)` is 90. Add contrasts that change one input and expect a different result.
    - **Design:** File inventory; Pure rules (`timing.ts`).
    - **Depends on:** 1.1.
    - _Requirements: ENG-RULE-06, ENG-RULE-08, ENG-RULE-09, ENG-SVC-03, ENG-MOD-01_
    - **Owns:** `src/server/timing.ts`, `tests/engine/timing.test.ts`.
    - **Verify:** `npx vitest run tests/engine/timing.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** every constant equals its brief literal, the formulas match their literals, and the module has no import of a clock, `Math.random`, or mutable state.

  - [x] 2.2 Services interfaces
    - Create `src/server/services.ts` with the types `Timer`, `Clock`, `GameHost`, `PersonaSource`, `QuestionProvider`, `QuestionHistory`, `GameServices`, `GameOptions`, and `GameOutcome` exactly as in the design.
    - Write `tests/engine/services-types.test.ts` with `expectTypeOf` checks for each interface member, and `@ts-expect-error` contrasts (a `GameHost` without `send`, a `GameOutcome` with an unknown kind).
    - **Design:** Components and Interfaces: Services.
    - **Depends on:** 1.1.
    - _Requirements: ENG-SVC-01, ENG-SVC-05, ENG-SVC-06, ENG-SVC-09_
    - **Owns:** `src/server/services.ts`, `tests/engine/services-types.test.ts`.
    - **Verify:** `npx vitest run tests/engine/services-types.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` and `npx tsc -p tsconfig.json --noEmit` exit 0.
    - **Done:** the seam types exist with the listed members, import only `src/shared/` and `01-contracts` server modules, and the type-level contrasts fail as expected.

  - [x] 2.3 Fake clock
    - Write `tests/helpers/fake-clock.ts`: `createFakeClock(startMs)` with `now()`, `after()`, `advance(ms)` (runs due timers in time order, ties in creation order, awaiting a microtask settle between timers), `advanceTo(time)`, `setNowWithoutTimers(time)` (forward only), `drainDueTimers()` (runs overdue callbacks without rewinding `now()`), `pendingCount()`, and `nextDueAt()`.
    - Write `tests/engine/fake-clock.test.ts`: timer order and tie order, cancelled timers never fire, `advanceTo` into the past is refused, lag mode (`setNowWithoutTimers` then `drainDueTimers`) leaves `now()` at the jumped time, and a contrast showing that ordinary `advance` through the same timers fires them at their own times.
    - **Design:** Testing Strategy: Fixtures (fake clock).
    - **Depends on:** 2.2.
    - _Requirements: ENG-SVC-01, ENG-TEST-01, ENG-MOD-06_
    - **Owns:** `tests/helpers/fake-clock.ts`, `tests/engine/fake-clock.test.ts`.
    - **Verify:** `npx vitest run tests/engine/fake-clock.test.ts` passes; `npx tsc -p tsconfig.json --noEmit` exits 0.
    - **Done:** the fake clock implements the `Clock` interface with both advance and lag modes, and only `tests/` imports it.

- [x] 3. Build the pure rule, narration, and question modules
  - [x] 3.1 Configuration merging
    - Create `src/server/logic.ts` with `sanitizeConfig(partial, base)`. It returns a new `GameConfig` without modifying its arguments; takes `infiltratorSide` only when exactly `'ai'` or `'humans'`; rounds and clamps numbers to `CONFIG_LIMITS`; keeps the base for a missing or non-finite number; takes a boolean only when real; clamps `humanCount` per side after the general clamp (3–15 with `'ai'`, 1–7 with `'humans'`); sets `aiCount` to `suggestedAiCount(humanCount, side)` only when the partial omits it and the side or `humanCount` changed; keeps at most 12 string `aiModels` cut to 80 characters; ignores unknown keys; does not check playability.
    - Write `tests/engine/rules-config.test.ts` with literals and contrasts for each rule: `3` humans gives 1 AI, `6` gives 2, `10` gives 3 in mode `'ai'`; `1`, `2`, `5` humans give 3, 6, 11 AI in mode `'humans'`; `NaN`, `Infinity`, strings, and `null` keep the base value; the clamp at 15 and 7; an explicit `aiCount` is kept; inputs are not mutated.
    - **Design:** Pure rules (`sanitizeConfig`).
    - **Depends on:** 1.1.
    - _Requirements: ENG-CFG-01, ENG-CFG-02, ENG-CFG-03, ENG-CFG-04, ENG-RULE-09, ENG-MOD-01_
    - **Owns:** `src/server/logic.ts`, `tests/engine/rules-config.test.ts`.
    - **Verify:** `npx vitest run tests/engine/rules-config.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** `sanitizeConfig` always returns a config inside the limits and leaves its inputs unchanged.

  - [x] 3.2 Seat assignment
    - Add `assignSeats(humanIds, config, rng)` to `src/server/logic.ts` using the fixed draw order in the design: Hunter roles and their shuffle, human order, entry list shuffle, codenames, colours, then one skin draw per seat. It validates with `validateTable` and throws `RangeError` with that message. The Guardian is dealt only with `enableGuardian` and at least 3 Hunters; the Examiner only with `enableExaminer` and at least 4 Hunters; Infiltrators are the AI in mode `'ai'` and the humans in mode `'humans'`; each human id appears exactly once; seats are 0 to N−1.
    - Write `tests/engine/rules-setup.test.ts`: the thresholds at 2, 3 (Guardian) and 3, 4 (Examiner) Hunters with toggles on and off, both modes, invalid tables, uniqueness, seeded repeatability and a contrast with a different seed, and totals unchanged by the shuffle.
    - **Design:** Pure rules (`assignSeats`).
    - **Depends on:** 3.1.
    - _Requirements: ENG-SET-01, ENG-SET-02, ENG-SET-03, ENG-SET-04, ENG-SET-05, ENG-MOD-01_
    - **Owns:** `src/server/logic.ts`, `tests/engine/rules-setup.test.ts`.
    - **Verify:** `npx vitest run tests/engine/rules-setup.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** role thresholds, mode assignment, uniqueness, and seeded determinism hold in both modes.

  - [x] 3.3 Counting rules
    - Add `speakingOrder`, `tallyAccusations`, `tallyVotes`, `checkWinner`, `resolveInfiltratorTarget`, and `mentions` to `src/server/logic.ts`. `mentions` uses Unicode-aware word boundaries from the escaped codename (`iu` flags). No function modifies its arguments.
    - Write `tests/engine/rules-tally.test.ts` and `tests/engine/rules-order.test.ts`: rotation by `(day − 1) mod n`; accusation thresholds 2 of 3, 3 of 4, and 8 of 15 with contrasts one hand short; dead accusers, self-marks, duplicates, and marks on dead players not counting; plurality, tie, all-abstain, and a single hand against abstentions; win check at zero Infiltrators and at parity with the Guardian and Examiner counted as Hunters; target resolution with a tie broken by a seeded `rng` and `null` with no picks; `mentions` for "I think Cedar did it", "CEDAR", "cedars", and `Ash` in "ashamed".
    - **Design:** Pure rules.
    - **Depends on:** 3.2.
    - _Requirements: ENG-RULE-01, ENG-RULE-02, ENG-RULE-03, ENG-RULE-04, ENG-RULE-05, ENG-RULE-07, ENG-RULE-09, ENG-MOD-01_
    - **Owns:** `src/server/logic.ts`, `tests/engine/rules-tally.test.ts`, `tests/engine/rules-order.test.ts`.
    - **Verify:** `npx vitest run tests/engine/rules-tally.test.ts tests/engine/rules-order.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** every counting rule matches its literal thresholds and the module has no clock, `Math.random`, or module-level mutable state.

  - [x] 3.4 Rule property tests
    - Write `tests/engine/rules.property.test.ts` with generators built from the brief tables, independent of `logic.ts`:
    - **Property 1: Seat assignment invariants** (both modes, 4–16 players, toggles; roles, uniqueness, Infiltrator sets).
    - **Property 2: Speaking order** (rotation, permutation).
    - **Property 3: Accusation tally oracle** (dead accusers, duplicates, self-marks).
    - **Property 4: Vote tally oracle** (plurality, ties, abstentions).
    - **Property 5: Win check oracle** (parity, Guardian and Examiner as Hunters).
    - **Property 6: Timing formulas** (literal tables over their domains).
    - **Property 7: Config merging** (limits, no mutation, idempotence, automatic AI count).
    - **Design:** Correctness Properties 1–7; Testing Strategy.
    - **Depends on:** 3.3, 2.1.
    - _Requirements: ENG-SET-01, ENG-SET-02, ENG-SET-03, ENG-SET-04, ENG-SET-05, ENG-RULE-01, ENG-RULE-02, ENG-RULE-03, ENG-RULE-04, ENG-RULE-06, ENG-CFG-01, ENG-CFG-02, ENG-CFG-03, ENG-CFG-04, ENG-TEST-08, ENG-TEST-10_
    - **Owns:** `tests/engine/rules.property.test.ts`.
    - **Verify:** `npx vitest run tests/engine/rules.property.test.ts` passes with at least 100 runs per property; `npx tsc -p tsconfig.json --noEmit` exits 0.
    - **Done:** seven properties pass, each tagged `// Feature: 02-rules-engine, Property <n>: <title>`.

  - [x] 3.5 Fixed narration
    - Create `src/server/narration.ts`: `nameList` ("A, B and C", one name alone, two as "A and B"), every template of `build/06-narrator-screening-and-icebreaker.md` section 5 (`introText`, `blackoutFalls`, `lightsOnDeath`, `lightsOnNoDeath`, `statusVoteStart`, `statusReport`, `statusVoteRejected`, `icebreakerStart`, `icebreakerDone`, `dayDiscussion`, `challengeGranted`, `challengeKept`, `accuseStart`, `trialStart`, `noTrial`, `voteStart`, `voteEliminated`, `voteNobody`, `gameOver`) returning `{ text, kind, logged }`, variants chosen with `rng`, and the notice texts of `build/03-game-rules.md` sections 4 and 18 (`roleNotice`, `mastermindNotice`, `examinationNotice`, `sentNotice`, `updatedNotice`, `struckNotice`, the three send-error notices, `challengeUsedNotice`) using `roleLabel`, `roleWithArticle`, and `sideLabel`. No model call, no timer.
    - Write `tests/engine/narration.test.ts` asserting every variant as a literal, plural forms ("report/reports", "hand was/hands were", "Hunter remains/Hunters remain", "stands/stand", "their turn/their turns", "them/them all", "the accused/them") at counts 1, 2, and 3, the mode's word for machines or humans, and that no text contains a name from an unrelated party game.
    - **Design:** Components and Interfaces: Narration.
    - **Depends on:** 1.1.
    - _Requirements: ENG-NARR-01, ENG-NARR-02, ENG-NARR-03, ENG-NARR-04, ENG-NARR-05, ENG-INTRO-01, ENG-INTRO-02_
    - **Owns:** `src/server/narration.ts`, `tests/engine/narration.test.ts`.
    - **Verify:** `npx vitest run tests/engine/narration.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** every template and notice matches the brief literally, with its kind and logged flag.

  - [x] 3.6 Narration property test
    - Write `tests/engine/narration.property.test.ts`:
    - **Property 15: Narration facts** (every variant of every template renders with correct names, counts, plurals, and winning kind; the logged flag matches the brief).
    - **Design:** Correctness Property 15.
    - **Depends on:** 3.5.
    - _Requirements: ENG-NARR-01, ENG-NARR-02, ENG-NARR-05, ENG-TEST-10_
    - **Owns:** `tests/engine/narration.property.test.ts`.
    - **Verify:** `npx vitest run tests/engine/narration.property.test.ts` passes with at least 100 runs; `npx tsc -p tsconfig.json --noEmit` exits 0.
    - **Done:** the property passes and carries its tag comment.

  - [x] 3.7 Built-in questions and history
    - Create `src/server/questions.ts`: the 16 questions per mode from `build/06` section 6.5 verbatim, `fallbackQuestion(side, rng, recent)`, and `createQuestionHistory()` retaining the latest 40 served questions per side and returning immutable copies. `fallbackQuestion` prefers questions not in `recent`, reuses from the whole list when all are excluded, never blocks, and never returns the other mode's question.
    - Write `tests/engine/questions.test.ts`: both lists verbatim (count and a literal first and last entry), preference for unseen questions with a contrast when all are excluded, mode separation, the 40-entry cap with a contrast at 39, and immutable recent copies.
    - **Design:** File inventory; Services (`QuestionHistory`).
    - **Depends on:** 2.2.
    - _Requirements: ENG-ICE-03, ENG-ICE-04, ENG-TEST-08_
    - **Owns:** `src/server/questions.ts`, `tests/engine/questions.test.ts`.
    - **Verify:** `npx vitest run tests/engine/questions.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** the built-in lists match the brief and the fallback function never blocks or crosses modes.

  - [x] 3.8 Question history property test
    - Write `tests/engine/questions.property.test.ts`:
    - **Property 17: Question history** (across successive games sharing one history, no built-in question repeats until all 16 of a mode were served, then reuse continues without failure; modes never mix).
    - **Design:** Correctness Property 17.
    - **Depends on:** 3.7.
    - _Requirements: ENG-ICE-03, ENG-ICE-04, ENG-TEST-10_
    - **Owns:** `tests/engine/questions.property.test.ts`.
    - **Verify:** `npx vitest run tests/engine/questions.property.test.ts` passes with at least 100 runs; `npx tsc -p tsconfig.json --noEmit` exits 0.
    - **Done:** the property passes and carries its tag comment.

- [x] 4. Build the transcript, mock decision makers, and recording host
  - [x] 4.1 Transcript
    - Create `src/server/transcript.ts`: typed entries each with a fixed `visibility` (`all`, `infiltrators`, `seat:<n>`), `add*` methods for every event of `build/05-ai-players-and-prompts.md` section 6, and `renderFor(seat)`. Line formats exactly as the brief, including `(you)`, ` (defending)`, ` (answering the ice breaker)`, ` (challenge, answering {holder})`, the structured challenge, thumbs, status report, and status rejection lines. A rejected status vote carries no team counts; an approved report carries counts and who raised a hand. Allies are listed only from the first blackout.
    - Write `tests/engine/transcript.test.ts` with literal lines per entry kind, Infiltrator-only lines present for Infiltrators and absent for others, an examination only for its Examiner, a `[Private]` line only for its seat, and no role or kind for an unauthorized viewer, including for eliminated seats.
    - **Design:** Components and Interfaces: Transcript.
    - **Depends on:** 1.1.
    - _Requirements: ENG-TRANS-01, ENG-TRANS-02, ENG-TRANS-03, ENG-TRANS-04, ENG-TRANS-06_
    - **Owns:** `src/server/transcript.ts`, `tests/engine/transcript.test.ts`.
    - **Verify:** `npx vitest run tests/engine/transcript.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** every line format matches the brief, and per-seat renderings follow the visibility rules.

  - [x] 4.2 Transcript property test
    - Write `tests/engine/transcript.property.test.ts`:
    - **Property 14: Transcript visibility** (Infiltrator-only lines appear only in Infiltrator renderings; examination lines only for the Examiner; no rendering contains another seat's role or kind for an unauthorized viewer before game over; authorized examination and Infiltrator-only knowledge are explicit positive cases). Include a failing control: a test-local renderer that ignores visibility must fail the same check.
    - **Design:** Correctness Property 14.
    - **Depends on:** 4.1.
    - _Requirements: ENG-TRANS-02, ENG-TRANS-03, ENG-TEST-10_
    - **Owns:** `tests/engine/transcript.property.test.ts`.
    - **Verify:** `npx vitest run tests/engine/transcript.property.test.ts` passes with at least 100 runs; `npx tsc -p tsconfig.json --noEmit` exits 0.
    - **Done:** the property passes, the failing control is rejected inside the test, and the tag comment is present.

  - [x] 4.3 MockBrain and neutral personas
    - Create `src/server/agents/mock-brain.ts`: `MockBrain(rng, { identity, challenges, latencyMs?, clock? })` (`identity` is the required `{ codename, role }`, filled in by `createMockBrainFactory` from the seat's `BrainIdentity`) implementing all nine Brain methods with the probabilities and verbatim line lists of `build/05` section 14; `createMockBrainFactory(rng, opts)` deriving a per-seat stream with `mulberry32` so decision order does not couple seats; `neutralPersonas(count)` returning a deterministic neutral persona per seat that carries no information about kind. `statusVote` never raises on Day 1 and later raises with probability 0.35 (Infiltrator) or 0.65 (Hunter); `vote` abstains 10 % of the time and never picks itself or an ally; `blackoutSignal` follows the most-suggested target 80 % of the time; `grant` keeps the floor 20 % of the time; `speak` with `defending: true` always attempts a defence without the random-silence gate. No `Math.random`.
    - Write `tests/engine/mock-brain.test.ts` with seeded injection testing both sides of each probability gate, identical decisions for the same seed and contexts and different decisions for a different seed, persona neutrality, and direct checks of all nine methods (method coverage, result shapes, the recorded interpretations of `build/05` section 14 in the design, cancellation through the call signal, and the factory's per-seat identity and independent streams). `runBrainConformance` tests wrappers, not Brains, and is not applied to the MockBrain; the wrapper path is task 10.5 (ENG-AI-07).
    - **Design:** Components and Interfaces: Mock decision makers.
    - **Depends on:** 2.2.
    - _Requirements: ENG-MOCK-01, ENG-MOCK-02, ENG-MOCK-03, ENG-MOCK-06, ENG-TURN-09_
    - **Owns:** `src/server/agents/mock-brain.ts`, `tests/engine/mock-brain.test.ts`.
    - **Verify:** `npx vitest run tests/engine/mock-brain.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** the MockBrain follows the brief's probabilities and lines, is deterministic per seed, implements all nine methods with contract-shaped results, honors cancellation, and takes its identity from the factory. Wrapper conformance (`runBrainConformance`) is out of scope here: the reference-wrapper path is exercised by task 10.5 (ENG-AI-07) and the live wrappers by `05-ai-and-narrator`.

  - [x] 4.4 MockModerator
    - Create `src/server/agents/mock-moderator.ts`: `MockModerator.screen` resolves `{ allowed: true }` and respects the abort signal.
    - Write `tests/engine/mock-moderator.test.ts`: it allows every message, rejects with the signal's reason when the signal is already aborted, and goes through the same `Moderator` interface as the scripted double (a contrast using the scripted blocking double shows a different outcome through the same call). `runModeratorConformance` tests wrappers, not Moderators, and is not applied to the mock; the wrapper path is task 10.5 (ENG-AI-07).
    - **Design:** Components and Interfaces: Mock decision makers.
    - **Depends on:** 1.1.
    - _Requirements: ENG-MOCK-04, ENG-MOCK-05_
    - **Owns:** `src/server/agents/mock-moderator.ts`, `tests/engine/mock-moderator.test.ts`.
    - **Verify:** `npx vitest run tests/engine/mock-moderator.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** the mock Moderator allows every message, honors an aborted signal, and is interchangeable with any `Moderator` through the same call. Wrapper conformance (`runModeratorConformance`) is out of scope here: the reference-wrapper path is exercised by task 10.5 (ENG-AI-07) and the live wrappers by `05-ai-and-narrator`.

  - [x] 4.5 Recording host
    - Write `tests/helpers/recording-host.ts`: a `GameHost` with per-member inboxes in join order, a public log of broadcasts, `messagesTo(id, t)`, connection toggles, seatless members, and an optional throwing `send` for the dead-socket case. Every recorded message is checked against `ServerMessageSchema` on receipt.
    - Write `tests/engine/recording-host.test.ts`: ordering, filtering, connection toggles, and a message that fails the strict schema is reported.
    - **Design:** Testing Strategy: Fixtures (recording host).
    - **Depends on:** 2.2.
    - _Requirements: ENG-TEST-01, ENG-SVC-05_
    - **Owns:** `tests/helpers/recording-host.ts`, `tests/engine/recording-host.test.ts`.
    - **Verify:** `npx vitest run tests/engine/recording-host.test.ts` passes; `npx tsc -p tsconfig.json --noEmit` exits 0.
    - **Done:** the host records per-member and public traffic and rejects schema-invalid messages.

- [x] 5. Checkpoint: foundations
  - **Depends on:** 1.1, 2.1–2.3, 3.1–3.8, 4.1–4.5.
  - **Requirements:** ENG-TEST-08 (review that every engine test name so far cites IDs and every accepted case has a contrast), ENG-TEST-09 (offline, no `.env` read).
  - **Owns:** nothing.
  - **Verify:** `npm run typecheck` and `npm test` exit 0; `git status --porcelain build/` is empty; the Project-root `.env` size and modification time are unchanged.
  - **Done:** both commands exit 0 with no skipped test. Ask the user if questions arise.

- [x] 6. Build the Game core
  - [x] 6.1 Game shell, state, snapshot, and pushes
    - Create `src/server/game.ts` with the `Game` class: constructor validating the table with `validateTable` and the human count (throws `RangeError` carrying the `validateTable` message or a message naming both counts, starts no timer); the internal state record and bookkeeping groups of the design; no module-level mutable state.
    - `snapshot()` returns a fresh deep-copied `TableSnapshot` that shares no object with internal state. `push()` builds the snapshot once, calls `projectPublicState` once, and sends each member `{ t: 'state', pub, priv }` with `projectPrivateState` (the empty private state for a seatless member). `pushStateTo(memberId)` sends one member a state equal field for field to a connected member's at the same moment. A private-only change sends state only to its owner and never broadcasts. A throwing `GameHost.send` is caught per member.
    - Write `tests/engine/game-core.test.ts` using a minimal in-test harness: constructor errors with a contrast for a valid table; no timers after a failed construction; snapshot isolation (mutating the copy does not change a later snapshot); one projection per broadcast; seatless members receive the empty private state; `pushStateTo` equals a broadcast for the same seat; private push reaches only its owner; two Games share no state; a throwing host does not stop the Game.
    - **Design:** Components and Interfaces: Game; Data Models: State; Snapshot mapping; Message recipients; Error Handling.
    - **Depends on:** 5.
    - _Requirements: ENG-SVC-05, ENG-SVC-06, ENG-SVC-07, ENG-SVC-08, ENG-LIFE-08, ENG-LIFE-12, ENG-PRIV-01, ENG-PRIV-02_
    - **Owns:** `src/server/game.ts`, `tests/engine/game-core.test.ts`.
    - **Verify:** `npx vitest run tests/engine/game-core.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** every outbound state is derived from `snapshot()` through the `01-contracts` projections, and private-only changes never broadcast.

  - [x] 6.2 Tokens, work, waiting, segments, and abort
    - In `src/server/game.ts` add the token machinery of the design: `phaseToken` and `windowToken` generations, a Segment object with an id and absolute start and end, `waitUntil(deadline)` on the Clock rejecting on abort, and the guarded `work(scope, deadlineAt, fallback, run, accept)` helper.
    - Scopes: a phase-scoped choice (Guardian or Examiner `choose`, the AI final-vote call) survives blackout-round and ask-window changes; a window-scoped call (speak, status vote, accuse, challenge, grant, Infiltrator round) expires at its window change; a segment-scoped reaction call also captures the Segment id and reveal id and survives reaction batch boundaries; screening also captures the pending-message id. A result for an expired scope is discarded without applying a fallback to a later decision. A rejection, timeout, or wrong shape in a live scope maps to `BRAIN_FALLBACKS[method]`. Non-positive remaining budgets start no call. Every call has its own `AbortSignal`, aborted on every completion path.
    - Implement the Deadline_Rule helper (`now() < deadline` strictly, even before the timer callback runs). `abort()` before `game_over` aborts every controller, cancels every timer, rejects the current wait, sends no further message, and resolves `run()` as aborted; a second call has no effect. After `game_over` or abort, no pending timer or un-aborted signal remains. Apply no `Date.now`, `setTimeout`, `setInterval`, or `Math.random`.
    - Write `tests/engine/game-work.test.ts` using the fake clock and a minimal harness: the scope table in both directions (a result accepted in scope and discarded out of scope for each scope kind, including a Guardian choice that survives a blackout-round change and a final-vote call that survives an ask-window change); fallback mapping for rejection, timeout, and wrong shape; an abort-ignoring Brain cannot mutate later state; the Deadline_Rule at `deadline − 1` and `deadline`; abort leaves `pendingCount() === 0`; repeated abort is a no-op.
    - **Design:** Engine internals: Tokens, work, and abort; Waiting; Segment definitions.
    - **Depends on:** 6.1.
    - _Requirements: ENG-SVC-01, ENG-SVC-02, ENG-SVC-04, ENG-SVC-09, ENG-MOD-04, ENG-LIFE-03, ENG-LIFE-04, ENG-LIFE-06, ENG-AI-02, ENG-AI-05_
    - **Owns:** `src/server/game.ts`, `tests/engine/game-work.test.ts`, `tests/engine/game-core.test.ts` (limited to replacing the obsolete 6.1 "abort is a safe no-op" assertion with the required behavior: `push()` after `abort()` sends nothing; every other game-core test stays as it is).
    - **Verify:** `npx vitest run tests/engine/game-work.test.ts tests/engine/game-core.test.ts` passes; `npm run typecheck` exits 0 (it includes `tsconfig.json`, which covers `tests/`).
    - **Done:** stale work never applies, abort leaves no timer or live signal, and the guards use absolute deadlines. Interface extensions beyond the original design, documented in `design.md` (Tokens, work, and abort) and in `game.ts`: `actorSeat` rejects results from eliminated actors; `game`-scoped work still obeys its deadline and abort; `screening` survives input close and reviewing but expires on replacement, reveal, its original deadline, or abort. Abort before `game_over` sends nothing; abort after `game_over` changes nothing, so the final disclosure and `pushStateTo` keep working.

  - [x] 6.3 Handle skeleton, eliminated-player rejection, and Audience
    - In `src/server/game.ts` add `handle(memberId, message)` for `say`, `accuse`, `vote`, `status_vote`, `blackout`, `gesture`, `challenge`, and `grant`, mapping the member to a seat by the public player id only. The skeleton routes each type to an owner stub filled in by later tasks, and ignores with no message and no state change: a member with no seat, an unowned type, an invalid phase, and every call after abort or `game_over`.
    - Reject every gameplay effect from an eliminated player before dispatch, including a blackout pick and its `blackout_signal` fan-out, even when a `01-contracts` helper would accept that seat. An explicit `say` from an eliminated seat during an active game receives only the private warn notice "You can only send during your speaking turn."; an auto draft and every other eliminated-player action are silent.
    - Add the `hasAudience()` helper (at least one room member, seated or not, connected) and the rule that no Brain call or screening starts without an Audience while clocks keep running.
    - Write `tests/engine/game-handle.test.ts`: seatless and unknown-type messages are silent with a contrast for a valid seated message; the eliminated `say` notice (one warn notice, nothing else) with contrasts for an eliminated `accuse`, `vote`, `status_vote`, `gesture`, and `blackout` that produce nothing; no `blackout_signal` from an eliminated Infiltrator; calls after abort are silent; Audience toggling.
    - **Design:** Action table; Components and Interfaces: Game; Error Handling.
    - **Depends on:** 6.2.
    - _Requirements: ENG-LIFE-07, ENG-LIFE-09, ENG-LIFE-10, ENG-MOD-05, ENG-SVC-06, ENG-AI-06_
    - **Owns:** `src/server/game.ts`, `tests/engine/game-handle.test.ts`.
    - **Verify:** `npx vitest run tests/engine/game-handle.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** the Game identifies players only by public player id, grants nothing from an unverified source, and rejects eliminated-player actions before dispatch.

  - [x] 6.4 Game driver core and engine doubles
    - Write `tests/helpers/game-driver.ts`: `createGame({ mode, humans, ais, seed, brain, moderator, config })` returning `{ game, clock, host, run, humanBySeat, aiSeats }`, with `advanceToPhase(phase)`, `advanceThroughTurn()`, and `sendAs(seat, message)`. Wire the seeded `mulberry32`, the fake clock, the recording host, `neutralPersonas`, a history, and the `01-contracts` scripted doubles.
    - Write `tests/helpers/engine-doubles.ts`: scripted Brain and Moderator wrappers adding deferred, malformed, rejecting, and abort-ignoring replies, plus a reference-wrapper helper for the wrapper path.
    - Write `tests/engine/game-driver.test.ts`: the driver builds a Game that starts, reaches `intro`, and aborts cleanly; seat-to-human mapping; each double behaves as described; the same seed gives the same seating and a different seed a different one.
    - **Design:** Testing Strategy: Fixtures (game driver, scripted doubles).
    - **Depends on:** 6.3.
    - _Requirements: ENG-TEST-01, ENG-SVC-04, ENG-MOD-06, ENG-MOCK-05_
    - **Owns:** `tests/helpers/game-driver.ts`, `tests/helpers/engine-doubles.ts`, `tests/engine/game-driver.test.ts`.
    - **Verify:** `npx vitest run tests/engine/game-driver.test.ts` passes; `npx tsc -p tsconfig.json --noEmit` exits 0.
    - **Done:** later phase tasks can build a Game in a few lines, and only `tests/` imports the driver.

- [x] 7. Build setup, intro, and the status vote
  - [x] 7.1 Setup, intro, and the run loop
    - In `src/server/game.ts` add `run()`: setup (`assignSeats`, the lowest-seated Infiltrator as Mastermind, the host's `aiModels` shuffled across AI seats with `rng` when more than one distinct pick, `null` model for an AI seat without a pick, one persona per AI seat from the PersonaSource, `brainFactory(identity, config, table, model)` exactly once per AI seat), then the `intro` phase.
    - Intro: hold `intro` for the scaled `INTRO_MS` (`pauseMs`); announce `introText` through one `announce()` function that sends `{ t: 'narration', text, kind }` to everyone, adds `Narrator: …` to the Transcript only when the template is marked logged, and uses no model slot; send each human the mode-and-role private notice (a human Infiltrator is told its partner count and never who, the Mastermind is told it is the Mastermind); when `icebreaker` is on, set the ice breaker deadline to `gameStartedAt + pauseMs(ICEBREAKER_WAIT_MS)` and call `questions.prefetch?.(side)` when there is an Audience. Wire the run loop skeleton (setup, intro, `dayNumber` 0 before Day 1, day-first versus blackout-first start, blackout numbered `dayNumber + 1`); later tasks fill each phase slot.
    - Identical public presentation for every seat; a different seed gives a different seating.
    - Mastermind: the seats are drawn in the constructor (task 6.1), so 7.1 sets `mastermindSeat` to the lowest-seated Infiltrator before the Game can send any externally visible state. That means in the constructor's initial table, or at the latest before `run()` first calls `push()`, and `pushStateTo`/`snapshot()` on a freshly built Game must already show it. Replace the 6.1 test "run throws a clear not-implemented error" in `tests/engine/game-core.test.ts` when `run()` is implemented (that file is added to this task's Owns for that one change).
    - Write `tests/engine/setup-intro.test.ts`: factory call count and arguments per AI seat; Mastermind choice; `aiModels` assignment with contrasts for one pick and none; the exact notice texts in both modes with a contrast per role; nothing in any intro message names another seat's role or kind; narration logging; phase order and timing at scale 1 and at a small `pauseScale`; the day-first versus blackout-first numbering (a day-first game announces Blackout 2 first).
    - **Design:** Phase algorithms: Intro; Main loop; Narration; Services (`QuestionProvider.prefetch`).
    - **Depends on:** 6.4.
    - _Requirements: ENG-SET-06, ENG-SET-07, ENG-SET-08, ENG-SET-09, ENG-INTRO-01, ENG-INTRO-02, ENG-INTRO-03, ENG-INTRO-04, ENG-LIFE-01, ENG-LIFE-02, ENG-SVC-03, ENG-NARR-03, ENG-NARR-04, ENG-MOCK-06, ENG-TRANS-01_
    - **Owns:** `src/server/game.ts`, `tests/engine/setup-intro.test.ts`, `tests/engine/game-core.test.ts` (only the "run throws not implemented" stub test), `tests/engine/game-driver.test.ts` (only the tests and header comment that pin the 6.1 `run()` stub as a rejected promise: the stub test and its dependent "a second driver has its own run() promise" contrast), `tests/helpers/game-driver.ts` (comment-only: the `run()` description that still says it throws until 7.1). Replace both stub tests with meaningful checks of the implemented `run()` (it resolves with the outcome, it can be aborted, a second call returns the same promise or is refused as documented).
    - **Verify:** `npx vitest run tests/engine/setup-intro.test.ts tests/engine/game-core.test.ts tests/engine/game-driver.test.ts` passes; `npm run typecheck` exits 0.
    - **Done:** a Game starts, announces the intro, informs each human of its own side only, the Mastermind is set before the first visible intro state, and the run loop exposes a slot per later phase. The intro start path does not start a question prefetch without an Audience (`canStartCall()`).

  - [x] 7.2 Morning status vote
    - In `src/server/game.ts` implement `day_status_vote` at the start of every day, Day 1 included, while a report remains (`STATUS_REPORT_LIMIT = 2`): `eligible` = living players, `required = statusRequired(eligible)`, window `statusVoteMs(voteSeconds)`, `statusVoteStart` announced (logged). Live hands: a living player's `status_vote` raises or lowers its hand idempotently and publishes `statusVote.hands` in ascending seat order at once, for humans and AI alike; an eliminated or seatless sender, a closed window, or a message at or after the deadline is ignored.
    - Ask each living AI exactly once through `brain.statusVote` (context has `reportsRemaining` and `required`, never a hidden count; window-scoped; budget the window minus a small margin); an absent method, failure, malformed, late, or aborted answer abstains.
    - On close count living raised hands; approved when `hands ≥ required`; hold `day_status_vote` for the scaled `RESULT_MS`. An approved vote spends one report, publishes `latestStatusReport = { day, hunters, infiltrators }` with exact living counts (Guardian and Examiner as Hunters), announces `statusReport` (kind `vote`, not logged as narration), and adds a structured Transcript line with counts and voters; the report is never recounted. A rejected vote spends nothing, publishes no counts, announces `statusVoteRejected`, and adds a Transcript line without counts. Status announcements are rendered locally. With no report left, open no vote and ignore `status_vote`.
    - Write `tests/engine/status-vote.test.ts`: Day 1 opens a vote; the 2-of-3, 3-of-4 thresholds with contrasts one hand short; deadline acceptance at `deadline − 1` and rejection at `deadline`; idempotent hands; AI abstain on absent method, rejection, wrong shape, and late reply; no hidden count in the AI context; report counts unchanged by later deaths; rejection publishes no counts; no vote after two reports; a status vote in mode `'humans'` where the AI form the majority; the same outcomes through the `01-contracts` reference wrapper.
    - **Design:** Phase algorithms: Status vote; Action table; Snapshot mapping.
    - **Depends on:** 7.1.
    - _Requirements: ENG-STAT-01, ENG-STAT-02, ENG-STAT-03, ENG-STAT-04, ENG-STAT-05, ENG-STAT-06, ENG-STAT-07, ENG-STAT-08, ENG-STAT-09, ENG-AI-01, ENG-AI-04, ENG-TRANS-06, ENG-NARR-03_
    - **Owns:** `src/server/game.ts`, `tests/engine/status-vote.test.ts`, `tests/engine/setup-intro.test.ts` (only two placeholder-pinning assertions in "ENG-LIFE-01 and ENG-SVC-03: the intro holds for the scaled INTRO_MS": in "scale 1: intro holds until 10,000 ms, then day 1 starts its status vote" the expectation that `phaseEndsAt` is null during `day_status_vote`, which becomes `statusVoteStartedAt + min(15000, voteSeconds * 1000)` (25,000 ms after game start only because that fixture has the 10,000 ms intro followed at once by the default 15,000 ms vote; the vote itself is never given a 25,000 ms window); and in "a placeholder slot parks: no timer is left, and no state is sent while it waits" the expectation of `pendingCount() === 0` while the status vote runs, which becomes the timer count that follows from that fixture. Keep that test's timer-cleanup check after abort and every independent check.).
    - **Verify:** `npx vitest run tests/engine/status-vote.test.ts` passes; `npm run typecheck` exits 0.
    - **Done:** status votes follow every threshold and deadline, publish counts only on approval, and never exceed two reports. Call-start safeguard: every start path of this task goes through `canStartCall()` (finished Game or no Audience starts nothing, while clocks keep running), and a test shows that with no Audience no new call starts and that calls resume at the next decision point once an Audience returns (ENG-LIFE-07, ENG-AI-06).

  - [x] 7.3 Hidden-count leakage property test
    - Write `tests/engine/status-vote.property.test.ts`:
    - **Property 20: Hidden-count leakage** (a rejected status vote publishes no counts in any message to any member; an approved report publishes exactly the counts at the time and is unchanged by later deaths). Include a failing control: a test-local host wrapper that adds counts to a rejection is rejected by the same check.
    - **Design:** Correctness Property 20.
    - **Depends on:** 7.2.
    - _Requirements: ENG-STAT-06, ENG-STAT-07, ENG-TEST-10_
    - **Owns:** `tests/engine/status-vote.property.test.ts`.
    - **Verify:** `npx vitest run tests/engine/status-vote.property.test.ts` passes with at least 100 runs; `npx tsc -p tsconfig.json --noEmit` exits 0.
    - **Done:** the property passes, its failing control is rejected, and the tag comment is present.

- [x] 8. Build turns, screening, the ice breaker, reactions, and challenges
  - [x] 8.1 Speaking turns, drafts, and discussion rounds
    - In `src/server/game.ts` implement `runTurn(seat, kind, lengthMs, ctx)` and the discussion rounds (speaking order from `speakingOrder`, a seat no longer alive is skipped when reached). A turn sets `currentSpeakerSeat` and `turnEndsAt = now + turnSeconds` (`challengeSeconds` for a challenge answer), clears the pending text, drafts, and early challenge hands, opens a decision window and the turn's Segment, and pushes state. Every turn stays open for its full length for everyone; no message is revealed before `turnEndsAt` (latency masking).
    - Explicit `say`: clean with `cleanMessage(text, maxMessageChars)`, replace the pending message, send the first explicit send "Sent. The table sees it when your turn ends, and you can still edit it until then." and each later one "Updated. The table sees this version when your turn ends.", and update `submitted` and `sentText` for the speaker only through a private push. A non-empty explicit send replaces any draft, clears an older unsettled draft, and cancels its settle timer. Auto drafts: no notice; settle after `DRAFT_SETTLE_MS`, then queue silently and update the speaker's private state only; at the buzzer an unsettled non-empty draft replaces what was queued. Empty or cleaned-empty text never takes back a pending message (a message that cleans to nothing is `passed`, not screened, not struck).
    - A rejected explicit `say` gets exactly one of: "You can only send during your speaking turn." (eliminated, not a speaking phase, or no slot in the schedule), "Too late: your turn is over." (current speaker at or after input close, including reviewing, or slots completed), "Not your turn yet. Keep typing; send when the turn comes to you." (in `upcomingSpeakers`), in that precedence; invalid drafts are silent.
    - A living AI speaker with an Audience gets one `brain.speak` per turn with `round`, `totalRounds`, `maxChars`, and where they apply `defending`, `suspects`, `icebreaker`, and `challenge: { to, message }`, budget the turn length minus `min(2000 ms, 10 % of the turn)`; the text is cleaned and queued exactly like a human's; empty or `null` text is silence. A speaker who sent nothing is revealed `passed`. AI queueing sends no state. Render each AI decision's `transcript` from the Transcript at call time, never passing its internal objects. The reveal sends everyone `reveal` and sets `lastReveal` (the hook for screening is a fail-closed stub that stores `unverified` until task 8.2).
    - Write `tests/engine/turns.test.ts`: full-length turns for human and AI; the notice texts; the three rejection notices and their precedence with contrasts; draft settle and buzzer rules; explicit send replacing a draft and a later draft replacing it after settle; the AI context fields and budget; silence and `passed`; skipped dead seats; no state push for AI queueing; the AI context's transcript is a rendered string.
    - **Design:** Phase algorithms: Turn; Action table; Snapshot mapping.
    - **Depends on:** 7.2.
    - _Requirements: ENG-TURN-01, ENG-TURN-02, ENG-TURN-03, ENG-TURN-04, ENG-TURN-05, ENG-TURN-06, ENG-TURN-07, ENG-TURN-08, ENG-TURN-09, ENG-TURN-10, ENG-TRANS-05, ENG-AI-01, ENG-AI-02, ENG-AI-06, ENG-LIFE-01, ENG-LIFE-08, ENG-RULE-01, ENG-SCR-09_
    - **Owns:** `src/server/game.ts`, `tests/engine/turns.test.ts`, `tests/engine/setup-intro.test.ts` (only the placeholder-pinning assertions of the test "a placeholder slot parks: no timer is left, and no state is sent while it waits (discussion placeholder)": discussion is no longer a parked placeholder, so the "no timer pending" and "no state sent for 60,000 ms" expectations at `day_discussion` are replaced by the equivalent facts of the real first turn; the `day_status_vote` timing tests are not touched).
    - **Verify:** `npx vitest run tests/engine/turns.test.ts tests/engine/setup-intro.test.ts` passes; `npm run typecheck` exits 0; `npx vitest run tests/engine` exits 0.
    - **Done:** turns last their full length, the speaker's private acknowledgments reach only the speaker, and AI queueing broadcasts nothing. Call-start safeguard: every start path of this task goes through `canStartCall()` (finished Game or no Audience starts nothing, while clocks keep running), and a test shows that with no Audience no new call starts and that calls resume at the next decision point once an Audience returns (ENG-LIFE-07, ENG-AI-06).

  - [x] 8.2 Screening and Message_Reveal
    - In `src/server/game.ts` replace the screening stub with the screening adapter. When a non-empty candidate is queued, evaluate the Audience at that moment: with an Audience start `moderator.screen` immediately with `ScreenInput { message, speaker, living, icebreaker?, signal }` and an absolute deadline `screeningStartedAt + screeningTimeoutMs` (30,000 ms by default), the same path for humans and AI; with no Audience store `SCREENING_REASONS.noAudience` without a call, even if someone reconnects before reveal. Screening already started with an Audience keeps its deadline and scope if the Audience later disappears.
    - A replacement aborts the older screening's signal, ignores its verdict, and starts a new independent deadline; a verdict carrying a non-pending message id is ignored. Validate the strict result union: unknown keys or non-string reasons and any throw, rejection, or never-settling implementation fail closed to `SCREENING_REASONS.unverified` within the same deadline; a blank blocked reason becomes `SCREENING_REASONS.emptyReason`; a valid reason (including `busy`) is kept. Never emit `replaced` or `unavailable`.
    - At turn end use a settled verdict; otherwise close input on time, set `reviewing`, and wait only until that final message's verdict or its original screening deadline, without restarting the timeout or invalidating the screening. At Message_Reveal flush and close the turn's reaction window first (the flush body is completed in task 8.5; call the segment end hook here), then send `reveal { seat, text, blocked, passed, pointAt: null, at, challengeTo? }`, set `lastReveal`, add the Transcript line, and push state; `text` is `null` when blocked or passed. Send the strike notice "The Narrator struck your message. {reason}" (reason through `stripPunctuation`) only to the speaker and only at reveal. A replaced candidate causes no reveal and no notice. Release every screening (abort its signal) on completion, replacement, or Game abort; a verdict has no effect after its deadline, replacement, reveal, scope end, or abort.
    - Write `tests/engine/screening.test.ts`: allow and block with the exact notice; a blocked reason with punctuation stripped; verdict before and during reviewing with the same reveal rules; a verdict at the original deadline versus one millisecond earlier; replacement ignoring the older verdict; throw, reject, hang, wrong shape, extra key, non-string reason, and blank reason cases; queue-time Audience with a contrast for reconnecting before reveal; the strike notice sent only at reveal; the screening deadline anchored at screening start rather than at turn end; signals aborted in every path.
    - **Design:** Phase algorithms: Turn (steps 5–6) and Screening adapter; Error Handling; Tokens, work, and abort.
    - **Depends on:** 8.1.
    - _Requirements: ENG-SCR-01, ENG-SCR-02, ENG-SCR-03, ENG-SCR-04, ENG-SCR-05, ENG-SCR-06, ENG-SCR-07, ENG-SCR-08, ENG-SCR-09, ENG-SCR-10, ENG-LIFE-07, ENG-SVC-09_
    - **Owns:** `src/server/game.ts`, `tests/engine/screening.test.ts`, `tests/engine/turns.test.ts` (only the assertions that pin the 8.1 fail-closed screening stub: expectations that any queued text reveals as blocked with the `unverified` reason and strike notice because no Moderator is called; they change to the real behavior with the default allow-all Moderator, and the independent checks of those tests are kept), `tests/engine/setup-intro.test.ts` (only if a placeholder-pinning assertion there is affected, named in the report).
    - **Verify:** `npx vitest run tests/engine/screening.test.ts tests/engine/turns.test.ts` passes; `npm run typecheck` exits 0; `npx vitest run tests/engine` exits 0.
    - **Done:** a message is never struck for lack of time, every failure path fails closed to the documented reason, and the strike notice is private and at reveal only. Screening start path: eligibility is decided when the candidate is queued through `canStartCall()`. With no Audience at that moment the queued message is NOT dropped: it is kept as the pending message, no Moderator call starts, and it reveals as blocked with `SCREENING_REASONS.noAudience`, even if someone reconnects before reveal; tests show the contrast (an Audience at queue time starts screening, and one that disappears later keeps its own deadline and verdict).

  - [x] 8.3 Speech latency masking property test
    - Write `tests/engine/turns.property.test.ts`:
    - **Property 9: Speech latency masking** (for generated delivery times of the same final human or AI text, with every final screening verdict settled before turn end, hold the table, other accepted inputs, verdicts, and reaction requests constant; the timestamped trace delivered to every member except the speaker, including reveal time and text and public pushes, is identical; no other member receives a private submission push; the speaker's acknowledgments may vary; cases that enter reviewing are checked separately against the original bounded screening deadline). Include a failing control: a test-local host wrapper that reveals early on fast delivery changes the trace and is rejected.
    - **Design:** Correctness Property 9; Testing Strategy.
    - **Depends on:** 8.2.
    - _Requirements: ENG-TURN-02, ENG-TURN-03, ENG-SCR-03, ENG-LIFE-08, ENG-TEST-04, ENG-TEST-10_
    - **Owns:** `tests/engine/turns.property.test.ts`.
    - **Verify:** `npx vitest run tests/engine/turns.property.test.ts` passes with at least 100 runs; `npx tsc -p tsconfig.json --noEmit` exits 0.
    - **Done:** the property passes, the failing control is rejected, and the tag comment is present.

  - [x] 8.4 Ice breaker
    - In `src/server/game.ts` implement the Day 1 ice breaker after the status vote as round 0 (`discussionRound = 0`) when `icebreaker` is on: with a QuestionProvider and an Audience publish `icebreaker: { question: null }`, wait at most until the ice breaker deadline, then use `fallbackQuestion(side, rng, history.recent(side))` when none arrived; with no provider or no Audience use the fallback at once. Record every served question in the injected history. Announce `icebreakerStart` with the question exactly as written, pass it as `ScreenInput.icebreaker` for every answer, add it to the Transcript, run one turn per living player (kind `icebreaker`, Transcript suffix ` (answering the ice breaker)`; reactions allowed, no challenges), close with `icebreakerDone`, then run the discussion rounds with no further opening line. With `icebreaker` off or after Day 1 announce `dayDiscussion`. On abort or after the deadline, discard a late generated question and announce nothing late.
    - Write `tests/engine/icebreaker.test.ts`: generated question versus fallback at the deadline; no provider and no Audience; the question text in the screening input; history recording across two successive Games with no built-in repeat while an unseen one remains and controlled reuse once all 16 were served; mode separation; Day 2 announces `dayDiscussion`; no challenge window during the ice breaker; a late question after abort announces nothing; intro prefetch called once.
    - **Design:** Phase algorithms: Ice breaker; Services (`QuestionProvider`, `QuestionHistory`).
    - **Depends on:** 8.2.
    - _Requirements: ENG-ICE-01, ENG-ICE-02, ENG-ICE-03, ENG-ICE-04, ENG-ICE-05, ENG-ICE-06, ENG-ICE-07, ENG-ICE-08, ENG-INTRO-04, ENG-NARR-03_
    - **Owns:** `src/server/game.ts`, `tests/engine/icebreaker.test.ts`, and earlier engine tests (`tests/engine/turns.test.ts`, `turns.property.test.ts`, `screening.test.ts`, `status-vote.test.ts`, `status-vote.property.test.ts`, `setup-intro.test.ts`) only where a test fails solely because Day 1 now opens with the ice breaker (default `icebreaker: true`) or `dayDiscussion` is now announced, while the test is about a plain discussion turn: fix by setting `icebreaker: false` in that test's fixture config, or by adapting a timing expectation that counted the missing opening line. The task report lists each such test, its old and new setup or expectation; no independent check is weakened (placeholder-slot rule, discussion() had no opening line or round 0 until this task).
    - **Verify:** `npx vitest run tests/engine/icebreaker.test.ts` passes; `npm run typecheck` exits 0; `npx vitest run tests/engine` exits 0.
    - **Done:** Day 1 runs the ice breaker once, every served question is recorded, and nothing late is announced. Call-start safeguard: the question-request start path goes through `canStartCall()` (finished Game or no Audience starts nothing, while clocks keep running), and a test shows that with no Audience no new call starts and that calls resume at the next decision point once an Audience returns (ENG-LIFE-07, ENG-AI-06).

  - [x] 8.5 Reaction segments and linger
    - In `src/server/game.ts` complete the Segment machinery. Gestures: accept `gesture { kind }` of `thumbs_up` or `thumbs_down` from living players only while a Segment is open and `now() < segment.endsAt` in `day_discussion` (ice breaker and challenge windows included), `day_accuse`, `day_trial`, or `day_vote`; ignore gestures during reviewing, between Segments, in any other phase (blackout included), at or after the deadline, and from eliminated players.
    - Windows are unscaled 4,000 ms aligned to each Segment's absolute start; keep at most one request per seat per window with the latest winning; publish the kept requests together in ascending seat order as `gesture` messages built with `buildDayGesture` (`targetSeat: null`) stamped with the nominal window end. After lag, assign requests by the current absolute interval and never into an expired bucket. When a Segment ends before its final window's nominal end, flush the partial bucket immediately stamped with the nominal end, before the next reveal or phase output. Separate Segments: each turn, challenge call, challenge grant, accusation input round, accusation-result display, linger, and the whole final-vote phase.
    - AI reactions: at each window opening, for each living AI that did not send the latest revealed message, has not considered it, and has no call in flight, mark the message considered and when `rng() < AI_REACTION_CHANCE` call `brain.react` with `phase`, `speaker` (the reveal's author), `message`, and budget `min(AI_REACTION_TIMEOUT_MS, time left − 100 ms)`. No AI reaction call for an absent, passed, struck, or self-sent message, during challenge call or grant windows, or without an Audience. A reply in a later window of the same Segment before its deadline enters the current bucket; a reply after Segment end, after elimination, after a superseding reveal, or after abort is discarded and extends nothing. Add each published gesture to the Transcript ("  {name} gave thumbs up." / "thumbs down.").
    - Linger: after the last discussion turn (and its optional challenge) and after the last trial defence, linger on the latest visible reveal for `readingMs(text)` (6,000 ms for struck or silent) with its own Segment and `phaseEndsAt`; a challenge answer after the last turn is the text shown and measured, otherwise the original last reveal. Scale lingers with `pauseMs`.
    - Write `tests/engine/reactions.test.ts` and `tests/engine/linger.test.ts`: window width unscaled even with a small `pauseScale`; latest-wins and ascending order; deadline acceptance at `deadline − 1` and rejection at `deadline` including before the timer runs; no gestures in reviewing, gaps, blackout, or from the dead; partial flush before the reveal with the nominal stamp; AI reaction gating on the 0.5 chance with both sides, the considered flag, late-reply discard, and a later-bucket reply entering; linger lengths for a 100-character text, a struck message, and silence; the challenge-answer linger.
    - **Design:** Phase algorithms: Reaction windows and the Segment table; Linger; Tokens, work, and abort.
    - **Depends on:** 8.4.
    - _Requirements: ENG-REACT-01, ENG-REACT-02, ENG-REACT-03, ENG-REACT-04, ENG-REACT-05, ENG-REACT-06, ENG-LING-01, ENG-LING-02, ENG-SCR-07, ENG-SVC-03, ENG-AI-02_
    - **Owns:** `src/server/game.ts`, `tests/engine/reactions.test.ts`, `tests/engine/linger.test.ts`, and earlier engine tests (`turns.test.ts`, `turns.property.test.ts`, `screening.test.ts`, `icebreaker.test.ts`, `status-vote*.test.ts`, `setup-intro.test.ts`) only where a test fails solely because (a) the discussion slot now lingers for `readingMs` after its last reveal before the accusations slot starts, (b) the end of a turn Segment now flushes a partial gesture bucket, or (c) a gesture message is no longer ignored by a stub: fix by adapting that timing expectation or fixture, listing each test with old and new expectation; no independent check is weakened (placeholder-slot rule).
    - **Verify:** `npx vitest run tests/engine/reactions.test.ts tests/engine/linger.test.ts` passes; `npm run typecheck` exits 0; `npx vitest run tests/engine` exits 0.
    - **Done:** reactions publish in shared batches independent of click or model order, and no gesture is accepted outside an open Segment. Call-start safeguard: every AI reaction call start goes through `canStartCall()` (finished Game or no Audience starts nothing, while clocks keep running), and a test shows that with no Audience no new call starts and that calls resume at the next decision point once an Audience returns (ENG-LIFE-07, ENG-AI-06).

  - [x] 8.6 Reaction batching property test
    - Write `tests/engine/reactions.property.test.ts`:
    - **Property 18: Reaction batching** (gestures publish only at window boundaries or the flushed segment end, in ascending seat order, one per seat, stamped with the nominal window end; identical requests give identical gestures whatever the arrival order). Include a failing control: a test-local host wrapper that reorders or restamps gestures is rejected.
    - **Design:** Correctness Property 18.
    - **Depends on:** 8.5.
    - _Requirements: ENG-REACT-02, ENG-REACT-03, ENG-TEST-10_
    - **Owns:** `tests/engine/reactions.property.test.ts`.
    - **Verify:** `npx vitest run tests/engine/reactions.property.test.ts` passes with at least 100 runs; `npx tsc -p tsconfig.json --noEmit` exits 0.
    - **Done:** the property passes, its failing control is rejected, and the tag comment is present.

  - [x] 8.7 Challenges
    - In `src/server/game.ts` implement challenges after a revealed discussion message (not an ice breaker answer, defence, or challenge answer) when `challenges` is on and at least one player is eligible; none after a struck or silent message. Eligible: a living player that is not the holder, not the next speaker, and not already given the floor today. Early hands: `challenge { raised }` while the message is being typed, private (`PrivateState.challengeRaised` through a private push only), carried into the call, cleared when the next turn opens.
    - Call: `CHALLENGE_CALL_SECONDS` with `challenge = { stage: 'call', holderSeat, hands: [] }`, `phaseEndsAt` at the call end, its own Segment; an AI raises a hand only when the message names it (`mentions`) with the window minus `min(300 ms, 10 %)` as budget; no hand at the end ends the challenge silently. Grant: `CHALLENGE_GRANT_SECONDS`, all raised hands published together in ascending seat order, its own Segment; the holder chooses via `grant { seat }` (`null` keeps) or `brain.grant`; the choice stays private (`PrivateState.challengeChoice`) until the window closes. Both windows have the same length whoever decides.
    - Resolution at the close: an invalid `grant` is ignored when it arrives and never replaces the last accepted choice, an explicit `null` keeps the floor, and the accepted choice is revalidated at the close (a human holder with no choice, `null`, or a choice that is no longer a raised living hand keeps the floor); an AI holder with no usable answer (including when no call started for lack of an Audience) gives the floor to the first raised hand its message named, else keeps it; the pick is a raised living hand. Keeping the floor announces `challengeKept` (kind `info`, not logged) naming the waiting players, spends nobody's allowance, and writes "{names} raised their hands to challenge {holder}. {holder} kept the floor." Granting announces `challengeGranted`, marks the challenger as given the floor today, sets `stage = 'speaking'`, gives it one turn of `challengeSeconds` screened and revealed with `challengeTo = holderSeat`, and writes "... {holder} gave the floor to {name}.". The normal order continues from the holder without consuming the challenger's turn; `upcomingSpeakers` is anchored on the holder. A challenge answer is not challengeable; no challenge in the ice breaker or trial. A player already given the floor who raises a hand gets "You have had your challenge today. Each player gets one a day." and no hand. With `challenges` off: no call, `challenge` and `grant` ignored, and no challenge context in any Brain context.
    - Write `tests/engine/challenge.test.ts`: eligibility with a contrast per exclusion; early hands private and carried; AI hand only when named; empty call ending silently; grant publication order; private choice until close; human default keep, a valid choice followed by an invalid `grant` (the valid one stands), an explicit `null` keep, a chosen hand that is no longer a raised living hand at the close (keeps the floor), and AI fallback to the first named hand (also with no Audience); both announcements and Transcript lines literally; order continuation; no allowance spent on keep versus spent on grant; the second-challenge notice; challenges off.
    - **Design:** Phase algorithms: Challenge; Action table; Segment table.
    - **Depends on:** 8.5.
    - _Requirements: ENG-CHAL-01, ENG-CHAL-02, ENG-CHAL-03, ENG-CHAL-04, ENG-CHAL-05, ENG-CHAL-06, ENG-CHAL-07, ENG-CHAL-08, ENG-CHAL-09, ENG-CHAL-10, ENG-CHAL-11, ENG-CHAL-12, ENG-RULE-07, ENG-AI-04, ENG-TRANS-01_
    - **Owns:** `src/server/game.ts`, `tests/engine/challenge.test.ts`, and earlier engine tests (`turns.test.ts`, `turns.property.test.ts`, `screening.test.ts`, `icebreaker.test.ts`, `reactions.test.ts`, `reactions.property.test.ts`, `linger.test.ts`, `status-vote*.test.ts`, `setup-intro.test.ts`, `game-handle.test.ts`, `game-driver.test.ts`) only where a test fails solely because a challenge call now follows a revealed discussion message (default `challenges: true`) or `challenge`/`grant` messages are no longer ignored by their stubs, while the test is about something else: fix by setting `challenges: false` in that test's fixture config, or by adapting a timing expectation that counted the missing call window, or (for a test that routes `challenge`/`grant` to the stub through a spy) leaving the spy as is. The task report lists each such test with old and new setup or expectation; no independent check is weakened (placeholder-slot rule).
    - **Verify:** `npx vitest run tests/engine/challenge.test.ts` passes; `npm run typecheck` exits 0; `npx vitest run tests/engine` exits 0.
    - **Done:** challenges follow the call, grant, keep, and speak paths, and early hands and the holder's choice stay private until published. Call-start safeguard: every start path of this task goes through `canStartCall()` (finished Game or no Audience starts nothing, while clocks keep running), and a test shows that with no Audience no new call starts and that calls resume at the next decision point once an Audience returns (ENG-LIFE-07, ENG-AI-06).

- [x] 9. Build accusations, trial, and the final vote
  - [x] 9.1 Accusations
    - In `src/server/game.ts` implement `day_accuse` for `accuseSeconds` with `accuseStart` announced and its own reaction Segment. `accuse { targetSeat, accused }` from a living player sets or clears the sender's mark idempotently until the Deadline_Rule closes the window; self, dead, and nonexistent targets are ignored; marks are private (`PrivateState.yourAccusations`, ascending) and absent from public state and events until revealed. Each living AI is asked once through `brain.accuse` with `candidates` (every other living player) and a budget of `accuseSeconds` minus 1 s; the answer replaces that AI's marks and names matched with `matchCandidateName` that are unknown, dead, or its own are ignored.
    - When the clock runs out, end the input Segment, tally with `tallyAccusations` (`eligible = living − 1`, majority measured against the other living players, unlike the status vote), send everyone `accusations`, set `suspects` and `accusationsRevealed`, and keep the result on display for scaled `LINGER_MS` in its own Segment. With nobody on trial announce `noTrial`, enter `day_result` for scaled `RESULT_MS`, and continue to the blackout (no extra win check).
    - Write `tests/engine/accusations.test.ts`: private marks versus the revealed tally; set, clear, and repeat idempotence; invalid targets; the 2-of-3, 3-of-4, and 8-of-15 thresholds through the Game with contrasts; AI candidates and unknown-name handling; deadline acceptance and rejection; the no-trial path with its announcement.
    - **Design:** Phase algorithms: Accusations; Action table.
    - **Depends on:** 8.7.
    - _Requirements: ENG-ACC-01, ENG-ACC-02, ENG-ACC-03, ENG-ACC-04, ENG-ACC-05, ENG-ACC-06, ENG-RULE-02, ENG-AI-01, ENG-AI-03, ENG-REACT-03, ENG-NARR-03_
    - **Owns:** `src/server/game.ts`, `tests/engine/accusations.test.ts`, and earlier engine tests only where an assertion specifically requires the parked `accusations` placeholder (phase `day_accuse` with no timer and no state change), or a fixture now needs the isolation flag of the standing rules; each edit is named in the report and the review log, and no independent assertion is weakened.
    - **Verify:** `npx vitest run tests/engine/accusations.test.ts` passes; `npm run typecheck` exits 0; `npx vitest run tests/engine` exits 0.
    - **Done:** marks stay private until the simultaneous tally, and the majority is measured against the other living players. Call-start safeguard: every start path of this task goes through `canStartCall()` (finished Game or no Audience starts nothing, while clocks keep running), and a test shows that with no Audience no new call starts and that calls resume at the next decision point once an Audience returns (ENG-LIFE-07, ENG-AI-06).

  - [x] 9.2 Trial
    - In `src/server/game.ts` implement `day_trial` when at least one player is on trial: announce `trialStart` with the accused names joined as "A, B and C", give each accused in ascending seat order one turn of `turnSeconds` sent, replaced, screened, and revealed like a discussion message with the Transcript suffix ` (defending)` and `defending: true` in the Brain context. Publish the remaining accused as `upcomingSpeakers`, allow reactions, allow no challenge, skip an accused no longer alive when reached, and linger on the last defence.
    - Write `tests/engine/trial.test.ts`: names joined for one, two, and three accused; the order and suffix; `defending` reaching the Brain; no challenge windows; reactions open; skipped dead accused; the linger on the last defence.
    - **Design:** Phase algorithms: Turn; Trial and final vote.
    - **Depends on:** 9.1.
    - _Requirements: ENG-TRIAL-01, ENG-TRIAL-02, ENG-TRIAL-03, ENG-TURN-09, ENG-LING-01_
    - **Owns:** `src/server/game.ts`, `tests/engine/trial.test.ts`, and earlier engine tests only where an assertion specifically requires the parked `trial` placeholder (phase `day_trial` with no turn, no timer, and no state change) or a fixture needs the isolation flag of the standing rules; each edit is named in the report and the review log, and no independent assertion is weakened.
    - **Verify:** `npx vitest run tests/engine/trial.test.ts` passes; `npm run typecheck` exits 0; `npx vitest run tests/engine` exits 0.
    - **Done:** each accused gets one defence turn with no challenge and a linger after the last one.

  - [x] 9.3 Final vote
    - In `src/server/game.ts` implement `day_vote` with `voteStart` announced, one reaction Segment across all ask windows and hand displays, and the accused handled one at a time in ascending seat order (`voteCandidateSeat`). Each ask window is `voteAskMs(accusedCount, voteSeconds)` with its actual deadline published as `phaseEndsAt` (the total may exceed `voteSeconds`). A living player's `vote { targetSeat }` raises its hand when `targetSeat` equals the current accused and lowers it when `null`; a vote for another seat, a self-vote by the accused, and any vote at or after the deadline are ignored. A hand raised for an earlier accused is final and the same player cannot raise a hand for a later accused.
    - Ask each living AI once before the first name through `brain.vote` (phase-scoped, budget the first ask window minus 1 s); store the validated answer privately and apply it when its accused is called; an AI that names itself or gives no usable name abstains. After each window publish `hands` (`{ seat, voters }`, voters ascending), set `handsUp` for scaled `HANDS_MS`, then move on. After the last hands, end the vote Segment, tally with `tallyVotes`, send `votes`, set `voteResult` with abstentions, and enter `day_result` for scaled `RESULT_MS`. Announce `voteEliminated` or `voteNobody` (no role revealed), set `eliminatedBy = 'vote'`, run the win check once after the vote, record the winner internally without publishing it, and continue to the blackout or game over.
    - Write `tests/engine/final-vote.test.ts`: ask windows of 15, 10, and 8 s for 1–2, 3, and 4+ accused with a contrast per boundary; deadline acceptance and rejection; final hands and the one-vote-per-day rule with contrasts; the AI choice held across ask-window changes; self-vote; tie, no votes, and plurality outcomes with the right announcement; the winner stays out of every message after the vote.
    - **Design:** Phase algorithms: Trial and final vote; Tokens, work, and abort.
    - **Depends on:** 9.2.
    - _Requirements: ENG-VOTE-01, ENG-VOTE-02, ENG-VOTE-03, ENG-VOTE-04, ENG-VOTE-05, ENG-VOTE-06, ENG-VOTE-07, ENG-VOTE-08, ENG-VOTE-09, ENG-RULE-03, ENG-RULE-06, ENG-AI-03, ENG-REACT-03_
    - **Owns:** `src/server/game.ts`, `tests/engine/final-vote.test.ts`, and earlier engine tests only where an assertion specifically requires the parked `finalVote` placeholder (phase `day_vote` that parks with no timer and no state change, or a loop that never leaves `day_vote`), or a fixture needs the isolation flag of the standing rules; each edit is named in the report and the review log, and no independent assertion is weakened.
    - **Verify:** `npx vitest run tests/engine/final-vote.test.ts` passes; `npm run typecheck` exits 0; `npx vitest run tests/engine` exits 0.
    - **Done:** hands are final, ask windows follow `voteAskMs`, and the decided winner is not published before `game_over`. Seat elimination: the vote elimination path calls `reapStaleWork()` after marking the seat dead, and tests show the eliminated seat's in-flight Brain results (a pending vote, reaction, or speech) and its actions cannot affect the game afterwards, with a contrast for a living seat. Call-start safeguard: every start path of this task goes through `canStartCall()` (finished Game or no Audience starts nothing, while clocks keep running), and a test shows that with no Audience no new call starts and that calls resume at the next decision point once an Audience returns (ENG-LIFE-07, ENG-AI-06).

- [x] 10. Build the blackout, lights on, game over, and the AI review
  - [x] 10.1 Blackout core: Mastermind, human picks, and signals
    - In `src/server/game.ts` implement the `blackout` phase numbered `dayNumber + 1` (announce `blackoutFalls`, logged), clear the previous day's accusation and vote data, mark Infiltrators as introduced to each other (allies in Brain contexts and Transcript only from now on), and refresh the Mastermind: if it is out or a disconnected human, pass the role to the next living Infiltrator that can act (alive and either an AI or a connected human), else the first living Infiltrator; tell the new Mastermind "You are now the Mastermind: only your Erase counts this blackout." and every other human Infiltrator "{name} is now the Mastermind.".
    - Run `blackoutRoundCount(config)` rounds of `blackoutRoundSeconds` (4 when the AI are the Infiltrators), each round ending at an absolute deadline computed from the blackout's start so a delayed timer skips expired rounds and never extends the blackout. A living human Infiltrator's `blackout { targetSeat }` is accepted at any time strictly before the last round's absolute end (round boundaries do not close human input) for a living Hunter-side seat that is not itself or another Infiltrator, or `null` to clear; it is rejected for a self, partner, dead, or nonexistent target, an eliminated player, and anything at or after the blackout's end. The Mastermind's latest pick is the erase order; other Infiltrators' picks are suggestions; no selection means no erase; suggestions alone erase nobody.
    - On a human pick, after the eliminated-player check, send `blackout_signal` to `blackoutSignalRecipients`, update the pick owner and the authorized partners through private pushes only (never a room-wide push), and fill `blackoutPartners`, `blackoutMastermindSeat`, and `blackoutSignals` for Infiltrators in `blackout` only. No thumbs and no other private signal in a blackout, and no AI work for a role without a blackout action (a plain Hunter).
    - Write `tests/engine/blackout.test.ts`: numbering in day-first and blackout-first games; the Mastermind handover for an eliminated and a disconnected Mastermind with the exact notices and contrasts; round count in both modes; human pick accepted in round 1, round 2, and at `blackoutEnd − 1` and rejected at `blackoutEnd`; the target legality table with contrasts; the Mastermind versus suggestion rule; signal recipients and no room-wide push; no pick or signal from an eliminated Infiltrator; gestures rejected in blackout.
    - **Design:** Phase algorithms: Blackout; Action table; Message recipients.
    - **Depends on:** 9.3.
    - _Requirements: ENG-BLK-01, ENG-BLK-02, ENG-BLK-03, ENG-BLK-04, ENG-BLK-05, ENG-BLK-06, ENG-BLK-12, ENG-LIFE-02, ENG-LIFE-10, ENG-LIFE-11, ENG-TRANS-04, ENG-RULE-05, ENG-SVC-02, ENG-NARR-03, ENG-PRIV-03_
    - **Owns:** `src/server/game.ts`, `tests/engine/blackout.test.ts`, and earlier engine tests only where an assertion specifically requires the parked `blackout` placeholder (phase `blackout` that parks with no timer and no state change, no `blackout_signal`), or a fixture needs the isolation flag of the standing rules; each edit is named in the report and the review log, and no independent assertion is weakened.
    - **Verify:** `npx vitest run tests/engine/blackout.test.ts` passes; `npm run typecheck` exits 0; `npx vitest run tests/engine` exits 0.
    - **Done:** human picks are accepted until the absolute blackout end, and signals and partner data reach only authorized Infiltrators.

  - [x] 10.2 Blackout AI rounds and the Guardian and Examiner powers
    - In `src/server/game.ts` add the AI blackout. When the AI are the Infiltrators, rounds 1–3 are suggestion rounds in which every living AI Infiltrator (Mastermind included) is asked through `brain.blackoutSignal` with the others' latest suggestions, and round 4 is the decision round in which only the Mastermind is asked and its answer is the erase order; an earlier pick is kept when an answer fails or is empty; each call is window-scoped with the time left in the round minus 800 ms as budget and skipped when `now ≥ roundEnd`. A lone or last remaining AI Infiltrator treats every round as a decision round: it decides in round 1 and is asked again only if its model gave no usable answer. If the AI Mastermind never decided, erase the most-suggested legal target with `resolveInfiltratorTarget` (ties with `rng`); no suggestions means no erase.
    - A living Guardian picks one living player to shield (itself included) and a living Examiner one living player other than itself to examine, through `blackout` for a human and one `brain.choose` call per blackout for an AI, launched as the blackout starts, phase-scoped, budget the time left minus 1 s, surviving round changes. A pick from an eliminated player is rejected. When the blackout ends, give an Examiner that is alive then, before the erase is applied, and that picked someone, the private notice "Examination result: {name} is {an AI / human}.", add `{ examinerSeat, seat, team, blackout }` to its examinations, and write a private Transcript line; it reaches only the Examiner. Do not call an eliminated AI and discard its in-flight results.
    - Write `tests/engine/blackout-ai.test.ts`: suggestion and decision rounds with the call set per round; the lone-Infiltrator path; the fallback when no decision exists; the power calls surviving round changes (a Guardian choice made in round 1 and delivered in round 3 is applied); the examination notice text and recipient; an Examiner eliminated before the end gets none; a plain Hunter triggers no call; scripted late and malformed replies.
    - **Design:** Phase algorithms: Blackout; Tokens, work, and abort.
    - **Depends on:** 10.1.
    - _Requirements: ENG-BLK-07, ENG-BLK-08, ENG-BLK-09, ENG-BLK-10, ENG-BLK-11, ENG-AI-02, ENG-AI-08, ENG-RULE-05, ENG-TRANS-04, ENG-PRIV-03_
    - **Owns:** `src/server/game.ts`, `tests/engine/blackout-ai.test.ts`.
    - **Verify:** `npx vitest run tests/engine/blackout-ai.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** AI Infiltrators decide in the specified rounds, powers survive round changes, and examination results reach only the Examiner. Call-start safeguard: every start path of this task goes through `canStartCall()` (finished Game or no Audience starts nothing, while clocks keep running), and a test shows that with no Audience no new call starts and that calls resume at the next decision point once an Audience returns (ENG-LIFE-07, ENG-AI-06).

  - [x] 10.3 Lights on, the erase, and the win check
    - In `src/server/game.ts` implement `lights_on` after the blackout: an erase target that is not shielded is erased (`eliminatedBy = 'blackout'`) and announced with `lightsOnDeath` (kind `death`); a target equal to the shield erases nobody and uses the shielded `lightsOnNoDeath`; no target erases nobody and uses the no-target variant. Run the win check after the erase (and after the final vote only), record the result internally, publish nothing about it before `game_over`, and hold `lights_on` for the scaled `LIGHTS_ON_MS` after the announcement before the next day or game over. Write the Transcript lines: the death or "no death" line for everyone, and "Infiltrators: final target was {name}." or "Infiltrators: no target was chosen." for Infiltrators only.
    - Write `tests/engine/lights-on.test.ts`: the three outcomes with their announcements and kinds; shield equals target versus a different target; a winner decided by the erase stays out of every message during `lights_on`; the Transcript lines and their visibility; a day cycle continues when no winner is decided.
    - **Design:** Phase algorithms: Lights on and game over; Main loop.
    - **Depends on:** 10.2.
    - _Requirements: ENG-LIGHT-01, ENG-LIGHT-02, ENG-LIGHT-03, ENG-OVER-02, ENG-RULE-04, ENG-NARR-03_
    - **Owns:** `src/server/game.ts`, `tests/engine/lights-on.test.ts`.
    - **Verify:** `npx vitest run tests/engine/lights-on.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** the erase, shield, and no-target outcomes are announced correctly and no winner is published early. Seat elimination: the blackout erase path calls `reapStaleWork()` after marking the seat dead, and tests show the eliminated seat's in-flight Brain results (a pending power choice or suggestion) and its actions cannot affect the game afterwards, with a contrast for a living seat.

  - [x] 10.4 Game over and abort semantics
    - In `src/server/game.ts` implement `over()`: when a winner is decided and the closing pause has elapsed, set the phase to `game_over` and push state in which `winner`, every `revealedRole`, and `finalPlayers` appear together; only then announce `gameOver` (kind `win`, logged, variant by the winning team, `{who}` from `winningKind`); then send the `game_over` message built with `buildGameOver`. Before `game_over` no winner appears in any message, narration, or event; another seat's role or kind reaches only authorized recipients (own role notices, an Examiner's result, role-scoped Infiltrator knowledge). After `game_over`, ignore every `handle` call, keep serving `pushStateTo` with the same final disclosure (including reconnect), and leave the lobby to the room layer. An abort before `game_over` sends no `game_over` message, no role disclosure, and no winner, and the aborted snapshot is never used to disclose; an abort after `game_over` leaves the winner, the disclosure, and the outcome unchanged.
    - Write `tests/engine/game-over.test.ts`: the three-step order (state with winner, roles, and final players; narration; event) with a contrast that every earlier state has none of them; the `gameOver` variant and `{who}` text for both winners and both modes; `pushStateTo` after `game_over` equal to the final state; abort before `game_over` at several phases discloses nothing; abort after `game_over` leaves everything unchanged; `run()` resolves `game_over` or `aborted` correctly; no timer left in either case.
    - **Design:** Main loop; Phase algorithms: Lights on and game over; Message recipients.
    - **Depends on:** 10.3.
    - _Requirements: ENG-OVER-01, ENG-OVER-02, ENG-OVER-03, ENG-OVER-04, ENG-OVER-05, ENG-LIFE-01, ENG-LIFE-05, ENG-LIFE-06, ENG-PRIV-04, ENG-PRIV-05, ENG-NARR-01_
    - **Owns:** `src/server/game.ts`, `tests/engine/game-over.test.ts`.
    - **Verify:** `npx vitest run tests/engine/game-over.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** the disguises come off atomically in the fixed order, and an abort before `game_over` discloses nothing.

  - [x] 10.5 AI orchestration review
    - Review every Brain call site in `src/server/game.ts` against the ENG-AI requirements listed below and fix any gap (this task may edit `src/server/game.ts` for such fixes only; if the defect is in a `01-contracts` file, stop and report instead). Write `tests/engine/ai-orchestration.test.ts`: base context fields (`transcript`, `living`, `allies`, `day`, `signal`) on every method with `allies` only for Infiltrators and only from the first blackout; at most one call per decision point; absolute deadline and own signal on every call; name matching exact (trimmed, case-insensitive) with an unmatched contrast; an absent optional method (`statusVote`, `react`, `challenge`, `grant`) falls back without failure; a late or abort-ignoring result has no effect and runs nothing twice; no call without an Audience and calls resume when it returns; the whole run is identical with and without the `01-contracts` reference wrapper, including a status vote in mode `'humans'`; an eliminated AI gets no further call and its in-flight result is discarded; the speech boundary: `Brain.speak` results are accepted only as `{ text: string | null }` (`acceptSpeak`), `SpeakTurnSchema` (provider output `{ notes, message }`) is a separate interface and `contract.ts` is not changed to merge them, and the provider-to-Brain adaptation is recorded as an obligation for `05`.
    - **Design:** Engine internals: Tokens, work, and abort; Phase algorithms.
    - **Depends on:** 10.4.
    - _Requirements: ENG-AI-01, ENG-AI-02, ENG-AI-03, ENG-AI-04, ENG-AI-05, ENG-AI-06, ENG-AI-07, ENG-AI-08, ENG-MOCK-05_
    - **Owns:** `src/server/game.ts`, `tests/engine/ai-orchestration.test.ts`.
    - **Verify:** `npx vitest run tests/engine/ai-orchestration.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** every AI decision point is bounded, validated, and cancellable, and the wrapper path behaves identically. Final audit of the carry-forward safeguards: every Brain and Moderator start site goes through `canStartCall()` (a test per site family shows no new call without an Audience and a resume once it returns), every seat-elimination path (final vote, blackout erase) calls `reapStaleWork()` (a test per path shows the eliminated actor's pending results cannot affect the game), and a message queued without an Audience still reveals as blocked with `SCREENING_REASONS.noAudience` instead of being dropped.

- [x] 11. Checkpoint: engine complete
  - **Depends on:** 5, 6.1–6.4, 7.1–7.3, 8.1–8.7, 9.1–9.3, 10.1–10.5.
  - **Requirements:** ENG-TEST-08 (every engine test name cites IDs, every accepted case has a contrast, no test asserts source text).
  - **Owns:** nothing.
  - **Verify:** `npm run typecheck` and `npm test` exit 0; `git status --porcelain build/` is empty; the Project-root `.env` size and modification time are unchanged.
  - **Done:** both commands exit 0 with no skipped test. Ask the user if questions arise.

- [x] 12. Build the whole-game, privacy, timing, and cancellation suites
  - [x] 12.1 Engine oracles
    - Write `tests/helpers/engine-oracles.ts`, written from the brief tables and importing nothing from `src/server/logic.ts` or `game.ts`: win check, accusation and vote tallies, speaking order, and step-by-step observation checking that wraps the `publicObservation` and `privateObservation` oracles of `01-contracts` (`tests/helpers/observations.ts`) so a driver can check every outbound message after every step.
    - Write `tests/engine/engine-oracles.test.ts`: literal cases for each oracle and a contrast where a deliberately wrong input is flagged.
    - **Design:** Testing Strategy: Fixtures (engine oracles).
    - **Depends on:** 5.
    - _Requirements: ENG-TEST-02, ENG-TEST-06, ENG-RULE-02, ENG-RULE-03, ENG-RULE-04_
    - **Owns:** `tests/helpers/engine-oracles.ts`, `tests/engine/engine-oracles.test.ts`.
    - **Verify:** `npx vitest run tests/engine/engine-oracles.test.ts` passes; `npx tsc -p tsconfig.json --noEmit` exits 0.
    - **Done:** the oracles are independent of the code under test and reject wrong inputs.

  - [x] 12.2 Scripted human players
    - Extend `tests/helpers/game-driver.ts` with scripted human players using a deterministic policy (say a line each turn, accuse by a rule, vote by a rule, pick a target by a rule, optionally raise challenge hands and send gestures) and a `playToEnd()` helper that advances the fake clock until `run()` resolves.
    - Write `tests/engine/scripted-humans.test.ts`: the policy is deterministic per seed, a different seed gives a different script, and `playToEnd()` ends a small game.
    - **Design:** Testing Strategy: Fixtures (game driver).
    - **Depends on:** 11.
    - _Requirements: ENG-TEST-01, ENG-TEST-02_
    - **Owns:** `tests/helpers/game-driver.ts`, `tests/engine/scripted-humans.test.ts`.
    - **Verify:** `npx vitest run tests/engine/scripted-humans.test.ts tests/engine/game-driver.test.ts` passes; `npx tsc -p tsconfig.json --noEmit` exits 0.
    - **Done:** complete games can be driven to the end without real time.

  - [x] 12.3 Failing-control helpers
    - Write `tests/helpers/engine-controls.ts`: reusable controls that corrupt a recorded trace or wrap a host or service in a way that models each defect of ENG-TEST-07: early reveal, early winner or role disclosure, an accepted late action, a Brain result applied after the token moved, a leaking message, a reordered or restamped gesture, and a timer left pending after abort. A control returns a corrupted trace or wrapped host for the same check function to run on.
    - Write `tests/engine/engine-controls.test.ts`: each control produces a trace that the matching clean-trace check rejects, with a contrast that the unmodified trace passes.
    - **Design:** Testing Strategy: Failing controls.
    - **Depends on:** 11, 12.1.
    - _Requirements: ENG-TEST-07, ENG-TEST-06_
    - **Owns:** `tests/helpers/engine-controls.ts`, `tests/engine/engine-controls.test.ts`.
    - **Verify:** `npx vitest run tests/engine/engine-controls.test.ts` passes; `npx tsc -p tsconfig.json --noEmit` exits 0.
    - **Done:** every control is rejected by its check and the clean trace is accepted.

  - [x] 12.4 Complete games
    - Write `tests/engine/full-games.test.ts`: complete games to `game_over` with the MockBrain, the MockModerator, and scripted humans, in mode `'ai'` and mode `'humans'`, for table sizes 4 to 16 including every size boundary and with the Guardian and Examiner toggles on and off, over a set of seeds; each game ends with the winner given by the independent oracle. Also cover setup thresholds (Guardian at 3 and Examiner at 4 Hunters), the AI-count suggestions (3, 6, 10 humans give 1, 2, 3 AI; 1, 2, 5 humans give 3, 6, 11 AI), accusation and vote thresholds (2 of 3, 3 of 4, 8 of 15), blackout powers in both modes, and status-report boundaries, each with an accepted and a contrasting case.
    - **Design:** Testing Strategy; Correctness Properties (context).
    - **Depends on:** 12.2, 12.1.
    - _Requirements: ENG-TEST-02, ENG-TEST-03, ENG-TEST-08, ENG-MOCK-04, ENG-MOCK-05, ENG-SET-02, ENG-SVC-04_
    - **Owns:** `tests/engine/full-games.test.ts`.
    - **Verify:** `npx vitest run tests/engine/full-games.test.ts` passes with zero skips.
    - **Done:** complete deterministic games in both modes at every size end with the oracle's winner, and the mock-play gate evidence is ready for the record.

  - [x] 12.5 Whole-game properties
    - Write `tests/engine/full-games.property.test.ts`:
    - **Property 8: Determinism** (the same seed, services, and scripted inputs give identical outbound traces with timestamps and outcome; a different seed differs).
    - **Property 16: Complete games** (for generated tables, seeds, and mock decisions, a game reaches `game_over` with the oracle winner; living counts never increase; at most one blackout erase and one vote elimination per cycle; hands are final; status reports never exceed two).
    - **Design:** Correctness Properties 8 and 16.
    - **Depends on:** 12.2, 12.1.
    - _Requirements: ENG-SVC-04, ENG-TEST-02, ENG-TEST-10, ENG-STAT-01_
    - **Owns:** `tests/engine/full-games.property.test.ts`.
    - **Verify:** `npx vitest run tests/engine/full-games.property.test.ts` passes with at least 100 runs per property (use small tables or a lower table range if the run time exceeds the test timeout, but keep at least 100 runs).
    - **Done:** both properties pass and carry their tag comments.

  - [x] 12.6 Whole-game privacy
    - Write `tests/engine/privacy.test.ts`:
    - **Property 13: Whole-game privacy** (after every step, each recipient's `state` equals the projection of the oracle observation; sentinel strings planted in Brain notes, personas, and unrevealed text appear in no message outside their permitted recipient; a decided winner stays out of every message until `game_over`; the final disclosure is identical in later `state` messages and on reconnect; scheduled private facts reach only authorized recipients; snapshot isolation).
    - Failing controls from `tests/helpers/engine-controls.ts`: an early reveal, an early winner disclosure, a leaking narration, and a leaked sentinel are each rejected by the same check.
    - **Design:** Correctness Property 13; Testing Strategy.
    - **Depends on:** 12.3, 12.2, 12.1.
    - _Requirements: ENG-PRIV-01, ENG-PRIV-02, ENG-PRIV-03, ENG-PRIV-04, ENG-PRIV-05, ENG-TEST-06, ENG-TEST-07, ENG-TRANS-03, ENG-LIFE-08, ENG-TEST-10_
    - **Owns:** `tests/engine/privacy.test.ts`.
    - **Verify:** `npx vitest run tests/engine/privacy.test.ts` passes with at least 100 runs for the property.
    - **Done:** the property passes for the real engine and fails for every control, and the tag comment is present.

  - [x] 12.7 Deadlines and clock lag
    - Write `tests/engine/deadlines.test.ts` (it also covers the fixed-pause scaling gap found in 9.3, ENG-SVC-03: with a small `pauseScale`, `HANDS_MS`, `RESULT_MS`, `LINGER_MS`, `LIGHTS_ON_MS`, and the challenge and linger holds scale while player-facing clocks (turns, accusations, status and final-vote windows, blackout rounds) and the 4,000 ms reaction window do not):
    - **Property 10: Deadline boundary** (for every window type — status vote, turn, challenge call and grant, accusation, final-vote ask window, blackout, reaction Segment — an action at `deadline − 1` is accepted and at `deadline` is rejected, whether or not the timer callback has run).
    - **Property 19: Deadline safety under clock lag** (forward jumps with `setNowWithoutTimers`, then input and results delivered before `drainDueTimers`; stored deadlines never move forward because a callback ran late; inputs at or after the absolute deadline, overdue AI results, and expired blackout-round work cannot act; blackout round endpoints stay anchored to the blackout start; for fixed timely accepted picks and ballots plus tie-break draws, the resolution equals the rules oracle. Do not require identical traces, intermediate pushes, or outcomes across different available AI decision rounds. A contrast runs ordinary `advance` through the same timers to show the fixture models both modes.)
    - Failing control: a variant host or clock wrapper that accepts a late action is rejected.
    - **Design:** Correctness Properties 10 and 19; Testing Strategy: Fixtures (fake clock).
    - **Depends on:** 12.3, 12.2.
    - _Requirements: ENG-SVC-02, ENG-LIFE-11, ENG-TEST-01, ENG-TEST-04, ENG-TEST-07, ENG-TEST-10_
    - **Owns:** `tests/engine/deadlines.test.ts`.
    - **Verify:** `npx vitest run tests/engine/deadlines.test.ts` passes with at least 100 runs per property.
    - **Done:** both properties pass, the failing control is rejected, and tag comments are present.

  - [x] 12.8 Cancellation and stale work
    - Write `tests/engine/cancellation.test.ts`: abort at every phase; abort during screening; a Brain that ignores its signal; late results after a phase or turn change; a restart with independent state; no pending timers or un-aborted signals afterwards.
    - **Property 11: Stale work** (a Brain or Moderator result delivered after its declared scope or deadline expires, its pending message is replaced, or abort leaves the trace identical to the no-result baseline; a final pending verdict during reviewing before its original deadline, phase-scoped power and vote decisions, and same-Segment reactions survive their allowed subwindow changes as contrasting valid cases).
    - **Property 12: Abort anywhere** (abort at a random pre-`game_over` fake-clock time ends with `{ kind: 'aborted' }`, no later message or final disclosure, no pending timer, every signal aborted; earlier own-role notices and private examination or blackout knowledge remain; the abort discloses no additional role, kind, or winner).
    - Failing controls: a Brain result applied after the token moved and a message sent after abort are rejected.
    - **Design:** Correctness Properties 11 and 12; Engine internals: Tokens, work, and abort.
    - **Depends on:** 12.3, 12.2.
    - _Requirements: ENG-TEST-05, ENG-TEST-07, ENG-TEST-10, ENG-LIFE-03, ENG-LIFE-04, ENG-LIFE-05, ENG-LIFE-06, ENG-AI-05, ENG-SCR-08, ENG-SVC-08_
    - **Owns:** `tests/engine/cancellation.test.ts`.
    - **Verify:** `npx vitest run tests/engine/cancellation.test.ts` passes with at least 100 runs per property.
    - **Done:** both properties pass, every failing control is rejected, and tag comments are present.

  - [x] 12.9 Module boundaries and ambient-global isolation
    - Write `tests/engine/boundaries.test.ts`: run a short complete game with `Date.now`, `Math.random`, `setTimeout`, and `setInterval` replaced by throwing stubs (the fake clock and injected `rng` carry all time and randomness) and with a contrasting run proving the stubs do throw if called; use the TypeScript compiler API (`ts.createProgram` with resolved modules, not text search) to assert that no module in `src/client/` resolves into `src/server/`, that engine modules resolve no import from `src/client/`, `tests/`, rooms, sockets, accounts, providers, prompts, capacity, or Narrator-provider code, and that nothing under `src/` resolves into `tests/helpers/`; assert behaviorally that the Game grants nothing from an environment variable, header-like field, or fixed identity and recognizes only the public player ids it was given; `tests/tooling/typecheck-boundaries.test.ts` still passes.
    - **Design:** Architecture; File inventory.
    - **Depends on:** 11.
    - _Requirements: ENG-MOD-01, ENG-MOD-02, ENG-MOD-03, ENG-MOD-04, ENG-MOD-05, ENG-MOD-06, ENG-TEST-09_
    - **Owns:** `tests/engine/boundaries.test.ts`.
    - **Verify:** `npx vitest run tests/engine/boundaries.test.ts tests/tooling/typecheck-boundaries.test.ts` passes; `npx tsc -p tsconfig.json --noEmit` exits 0.
    - **Done:** a game runs with every ambient time and randomness global disabled, and the import boundaries hold.

  - [x] 12.10 Consolidate reusable engine fixtures (pending, user-approved after task 8.7)
    - Move the reusable fixtures and failing-control helpers that tasks 6.2 to 12.8 defined inside test files into `tests/helpers/engine-fixtures.ts` (and `tests/helpers/engine-controls.ts` from 12.3 where a control belongs there), and make every engine test import them. At minimum: `killSeats`, `narrowTo`, `spyQueue`, the forging and leaking host wrappers, timestamping/trace-recording host wrappers, the settable-rng and custom-host Game builders (`reactions.test.ts`, `icebreaker.test.ts`, `status-vote.property.test.ts`), the question-provider and shared-history options (extend `createGame` with a `questions` option and a shared `history`), and the timing/trace comparison helpers used by more than one file. Change only fixture plumbing: keep every assertion, expected literal, test name, seed, and run count.
    - Write `tests/engine/engine-fixtures.test.ts`: a literal self-test per consolidated helper with a contrast (for example `killSeats` makes exactly the named seats dead and no others; a forging host differs from the clean host).
    - **Design:** Testing Strategy: Fixtures.
    - **Depends on:** 12.9 (and so on 11, 12.1 to 12.8).
    - _Requirements: ENG-TEST-01, ENG-TEST-07, ENG-MOD-06_
    - **Owns:** `tests/helpers/engine-fixtures.ts`, `tests/helpers/game-driver.ts` (only the `questions`, shared `history`, custom `rng`, and host-wrapper options), `tests/engine/engine-fixtures.test.ts`, and every `tests/engine/*.test.ts` that defines a helper being moved (import changes and deletion of the local copy only).
    - **Verify:** `npx vitest run tests/engine` passes with the same test count as before the move plus the new self-tests; `npm run typecheck` exits 0; a search of `tests/engine/` shows each moved helper defined only in `tests/helpers/`; the orchestrator compares the list of test names before and after (no test lost, renamed, or weakened).
    - **Done:** no reusable fixture or control is defined inline in two or more engine test files, every moved helper has a self-test, and the Completion_Record marks this item `pending` until this task has passed, then `implemented`.


- [x] 13. Checkpoint: final integration gate
  - **Depends on:** 11, 12.1–12.10.
  - **Requirements:** ENG-TEST-08 (name, contrast, and literal review across `tests/engine/`), ENG-TEST-09 (offline, no credentials, no `.env` read), ENG-TEST-10 (all 20 property tags present exactly once).
  - **Owns:** `.tmp/evidence/02-rules-engine-gate.md` only.
  - **Verify:** run `npm run typecheck`, `npm test`, `npm run build`, and `git status --porcelain build/`; record file and test counts and exit codes; confirm `git status --porcelain build/` is empty and the Project-root `.env` size and modification time are unchanged, without reading it; search `tests/engine/` for the 20 tag comments `// Feature: 02-rules-engine, Property <n>:` and confirm each number 1 to 20 appears in exactly one file; confirm no engine test is skipped.
  - **Done:** all three commands exit 0 with no skipped test, `build/` is untouched, and the evidence file records the results. The orchestrator, not an implementer, commits after this gate. Ask the user if questions arise.

- [x] 14. Close the spec
  - [x] 14.1 Write the Completion_Record
    - Write `.kiro/specs/02-rules-engine/completion-record.md` with: every requirement ID of `requirements.md` with exactly one status (`implemented` or `pending`) and evidence; created and changed files; the commands `npm run typecheck`, `npm test` (file and test counts), and `npm run build`, each with its command line and exit code; the decisions ENG-OD-01 to ENG-OD-11 with their resolutions; the steering change from task 1.1; the mock-play gate result (complete deterministic games in both modes, the major phases, powers, challenges, reactions, status reporting, cancellation, and winners); the Property tag check; and every check not run, run before the last change, or failed, marked `pending` or `failed` with the reason and the command that completes it.
    - Carried handoffs: `03-rooms-and-access` must implement `GameHost` (seated and seatless members, accurate connection state), the real `Clock`, and production randomness; pass only `parseClientMessage` output to `handle`; bind seats to `humanId`; use `sanitizeConfig` and `validateTable`; call `pushStateTo` on reconnect; own the server-wide per-side `QuestionHistory` and prefetch on room creation and config changes; send the host-ended notice and return to the lobby after an abort; and, for close code 1006, back off AND fetch a fresh account status and ticket before reconnecting (the single `backoff` policy value does not represent both steps). `04-client-hud` must treat state as truth, render the actual `phaseEndsAt` deadlines, treat a settled non-empty draft as `submitted` with `sentText` and no notice, show live status-vote hands for AI and humans, and, for 1006, back off and reauthorize. `05-ai-and-narrator` must supply the real `BrainFactory`, `Moderator`, `PersonaSource`, and `QuestionProvider`, reuse the mocks, the 32 built-in questions, `fallbackQuestion`, and the shared history, adapt provider `request` to pool `take(side, remainingMs, signal)`, honor `defending` without random silence, keep wrapper deadlines within engine budgets, and run `runBrainConformance` and `runModeratorConformance` (including `statusVote`) against the live capacity wrapper for Q-01. Also carry: `publicDir: false` stays until `06-scene-and-audio` enables public asset serving; `07-hosting` must resolve the loopback-only production binding before deployment; foundation exceptions EX-01 (POSIX SIGTERM) and EX-03 (external network blocked, loopback allowed) remain `pending` and are not closed by this spec.
    - Pending items to carry (user-approved): (a) fixture consolidation, task 12.10, `pending` until it passes; (b) `05` must adapt provider speech output `{ notes, message }` into `Brain.speak` results `{ text: string | null }` (`SpeakTurnSchema` stays a separate interface, verified at the engine boundary in 10.5). `introText` shows the "Among the humans/AI there is a Guardian and an Examiner" clause only when both roles are dealt, because `build/06` section 5 gives wording only for that case; a table with only one of the two roles gets no role clause. Either confirm that is intended and say so in the record, or get wording for the single-role cases added to the brief (no change under `build/` without the user) and implement it in `src/server/narration.ts` with a test. Mark this `pending` in the record if it is still open.
    - **Design:** Obligations for later specs; Steering; Traceability.
    - **Depends on:** 13.
    - _Requirements: ENG-EVID-01, ENG-EVID-02, ENG-EVID-03, ENG-EVID-04_
    - **Owns:** `.kiro/specs/02-rules-engine/completion-record.md`.
    - **Verify:** every ID of `requirements.md` appears exactly once with one status; `npx vitest run tests/tooling/legacy-prefix.test.ts` still passes.
    - **Done:** the record exists, every pending item names its reason and completing command, and the handoffs above are listed. The orchestrator commits the record and the implementation after reviewing it; no implementer commits.

## Notes

- Parent tasks are done when all sub-tasks are done. Checkpoints change no source files.
- Tasks 6.1–6.3, 7.1, 7.2, 8.1, 8.2, 8.4, 8.5, 8.7, 9.1–9.3, 10.1–10.5 all edit `src/server/game.ts` and run strictly in that order. `src/server/logic.ts` is edited by 3.1, 3.2, 3.3 in order. `tests/helpers/game-driver.ts` is edited by 6.4 and then 12.2.
- Tasks 3.5–3.6, 3.7–3.8, 4.1–4.2, 4.3, 4.4, and 4.5 own disjoint files and may run in parallel with the `logic.ts` chain once their dependencies are done.
- Tasks 7.3, 8.3, and 8.6 are test-only and may run in parallel with the next `game.ts` task, because they own disjoint files.
- Tasks 1.1, 5, 11, 13, and 14.1 are run by the orchestrator, not delegated, except that 14.1 may be delegated for drafting.
- If any task finds a defect in `src/shared/`, `src/server/projection.ts`, `src/server/validation.ts`, or `src/server/agents/contract.ts`, it stops and reports.


## Requirement Coverage

Every ID of 
equirements.md maps to at least one task. The first task listed implements the behavior; later ones verify or extend it. Self-check: 192 IDs, 0 unmapped.

| Requirement | Tasks |
| --- | --- |
| ENG-MOD-01 | 2.1, 3.1, 3.2, 3.3, 12.9 |
| ENG-MOD-02 | 12.9 |
| ENG-MOD-03 | 12.9 |
| ENG-MOD-04 | 6.2, 12.9 |
| ENG-MOD-05 | 6.3, 12.9 |
| ENG-MOD-06 | 2.3, 6.4, 12.9 |
| ENG-SVC-01 | 2.2, 2.3, 6.2 |
| ENG-SVC-02 | 6.2, 10.1, 12.7 |
| ENG-SVC-03 | 2.1, 7.1, 8.5 |
| ENG-SVC-04 | 6.2, 6.4, 12.4, 12.5 |
| ENG-SVC-05 | 2.2, 4.5, 6.1 |
| ENG-SVC-06 | 2.2, 6.1, 6.3 |
| ENG-SVC-07 | 6.1 |
| ENG-SVC-08 | 6.1, 12.8 |
| ENG-SVC-09 | 2.2, 6.2, 8.2 |
| ENG-CFG-01 | 3.1, 3.4 |
| ENG-CFG-02 | 3.1, 3.4 |
| ENG-CFG-03 | 3.1, 3.4 |
| ENG-CFG-04 | 3.1, 3.4 |
| ENG-SET-01 | 3.2, 3.4 |
| ENG-SET-02 | 3.2, 3.4, 12.4 |
| ENG-SET-03 | 3.2, 3.4 |
| ENG-SET-04 | 3.2, 3.4 |
| ENG-SET-05 | 3.2, 3.4 |
| ENG-SET-06 | 7.1 |
| ENG-SET-07 | 7.1 |
| ENG-SET-08 | 7.1 |
| ENG-SET-09 | 7.1 |
| ENG-RULE-01 | 3.3, 3.4, 8.1 |
| ENG-RULE-02 | 3.3, 3.4, 9.1, 12.1 |
| ENG-RULE-03 | 3.3, 3.4, 9.3, 12.1 |
| ENG-RULE-04 | 3.3, 3.4, 10.3, 12.1 |
| ENG-RULE-05 | 3.3, 10.1, 10.2 |
| ENG-RULE-06 | 2.1, 3.4, 9.3 |
| ENG-RULE-07 | 3.3, 8.7 |
| ENG-RULE-08 | 2.1 |
| ENG-RULE-09 | 2.1, 3.1, 3.3 |
| ENG-LIFE-01 | 7.1, 8.1, 10.4 |
| ENG-LIFE-02 | 7.1, 10.1 |
| ENG-LIFE-03 | 6.2, 12.8 |
| ENG-LIFE-04 | 6.2, 12.8 |
| ENG-LIFE-05 | 10.4, 12.8 |
| ENG-LIFE-06 | 6.2, 10.4, 12.8 |
| ENG-LIFE-07 | 6.3, 8.2 |
| ENG-LIFE-08 | 6.1, 8.1, 8.3, 12.6 |
| ENG-LIFE-09 | 6.3 |
| ENG-LIFE-10 | 6.3, 10.1 |
| ENG-LIFE-11 | 10.1, 12.7 |
| ENG-LIFE-12 | 6.1 |
| ENG-INTRO-01 | 3.5, 7.1 |
| ENG-INTRO-02 | 3.5, 7.1 |
| ENG-INTRO-03 | 7.1 |
| ENG-INTRO-04 | 7.1, 8.4 |
| ENG-STAT-01 | 7.2, 12.5 |
| ENG-STAT-02 | 7.2 |
| ENG-STAT-03 | 7.2 |
| ENG-STAT-04 | 7.2 |
| ENG-STAT-05 | 7.2 |
| ENG-STAT-06 | 7.2, 7.3 |
| ENG-STAT-07 | 7.2, 7.3 |
| ENG-STAT-08 | 7.2 |
| ENG-STAT-09 | 7.2 |
| ENG-ICE-01 | 8.4 |
| ENG-ICE-02 | 8.4 |
| ENG-ICE-03 | 3.7, 3.8, 8.4 |
| ENG-ICE-04 | 3.7, 3.8, 8.4 |
| ENG-ICE-05 | 8.4 |
| ENG-ICE-06 | 8.4 |
| ENG-ICE-07 | 8.4 |
| ENG-ICE-08 | 8.4 |
| ENG-TURN-01 | 8.1 |
| ENG-TURN-02 | 8.1, 8.3 |
| ENG-TURN-03 | 8.1, 8.3 |
| ENG-TURN-04 | 8.1 |
| ENG-TURN-05 | 8.1 |
| ENG-TURN-06 | 8.1 |
| ENG-TURN-07 | 8.1 |
| ENG-TURN-08 | 8.1 |
| ENG-TURN-09 | 4.3, 8.1, 9.2 |
| ENG-TURN-10 | 8.1 |
| ENG-SCR-01 | 8.2 |
| ENG-SCR-02 | 8.2 |
| ENG-SCR-03 | 8.2, 8.3 |
| ENG-SCR-04 | 8.2 |
| ENG-SCR-05 | 8.2 |
| ENG-SCR-06 | 8.2 |
| ENG-SCR-07 | 8.2, 8.5 |
| ENG-SCR-08 | 8.2, 12.8 |
| ENG-SCR-09 | 8.1, 8.2 |
| ENG-SCR-10 | 8.2 |
| ENG-CHAL-01 | 8.7 |
| ENG-CHAL-02 | 8.7 |
| ENG-CHAL-03 | 8.7 |
| ENG-CHAL-04 | 8.7 |
| ENG-CHAL-05 | 8.7 |
| ENG-CHAL-06 | 8.7 |
| ENG-CHAL-07 | 8.7 |
| ENG-CHAL-08 | 8.7 |
| ENG-CHAL-09 | 8.7 |
| ENG-CHAL-10 | 8.7 |
| ENG-CHAL-11 | 8.7 |
| ENG-CHAL-12 | 8.7 |
| ENG-REACT-01 | 8.5 |
| ENG-REACT-02 | 8.5, 8.6 |
| ENG-REACT-03 | 8.5, 8.6, 9.1, 9.3 |
| ENG-REACT-04 | 8.5 |
| ENG-REACT-05 | 8.5 |
| ENG-REACT-06 | 8.5 |
| ENG-LING-01 | 8.5, 9.2 |
| ENG-LING-02 | 8.5 |
| ENG-ACC-01 | 9.1 |
| ENG-ACC-02 | 9.1 |
| ENG-ACC-03 | 9.1 |
| ENG-ACC-04 | 9.1 |
| ENG-ACC-05 | 9.1 |
| ENG-ACC-06 | 9.1 |
| ENG-TRIAL-01 | 9.2 |
| ENG-TRIAL-02 | 9.2 |
| ENG-TRIAL-03 | 9.2 |
| ENG-VOTE-01 | 9.3 |
| ENG-VOTE-02 | 9.3 |
| ENG-VOTE-03 | 9.3 |
| ENG-VOTE-04 | 9.3 |
| ENG-VOTE-05 | 9.3 |
| ENG-VOTE-06 | 9.3 |
| ENG-VOTE-07 | 9.3 |
| ENG-VOTE-08 | 9.3 |
| ENG-VOTE-09 | 9.3 |
| ENG-BLK-01 | 10.1 |
| ENG-BLK-02 | 10.1 |
| ENG-BLK-03 | 10.1 |
| ENG-BLK-04 | 10.1 |
| ENG-BLK-05 | 10.1 |
| ENG-BLK-06 | 10.1 |
| ENG-BLK-07 | 10.2 |
| ENG-BLK-08 | 10.2 |
| ENG-BLK-09 | 10.2 |
| ENG-BLK-10 | 10.2 |
| ENG-BLK-11 | 10.2 |
| ENG-BLK-12 | 10.1 |
| ENG-LIGHT-01 | 10.3 |
| ENG-LIGHT-02 | 10.3 |
| ENG-LIGHT-03 | 10.3 |
| ENG-OVER-01 | 10.4 |
| ENG-OVER-02 | 10.3, 10.4 |
| ENG-OVER-03 | 10.4 |
| ENG-OVER-04 | 10.4 |
| ENG-OVER-05 | 10.4 |
| ENG-NARR-01 | 3.5, 3.6, 10.4 |
| ENG-NARR-02 | 3.5, 3.6 |
| ENG-NARR-03 | 3.5, 7.1, 7.2, 8.4, 9.1, 10.1, 10.3 |
| ENG-NARR-04 | 3.5, 7.1 |
| ENG-NARR-05 | 3.5, 3.6 |
| ENG-TRANS-01 | 4.1, 7.1, 8.7 |
| ENG-TRANS-02 | 4.1, 4.2 |
| ENG-TRANS-03 | 4.1, 4.2, 12.6 |
| ENG-TRANS-04 | 4.1, 10.1, 10.2 |
| ENG-TRANS-05 | 8.1 |
| ENG-TRANS-06 | 4.1, 7.2 |
| ENG-AI-01 | 7.2, 8.1, 9.1, 10.5 |
| ENG-AI-02 | 6.2, 8.1, 8.5, 10.2, 10.5 |
| ENG-AI-03 | 9.1, 9.3, 10.5 |
| ENG-AI-04 | 7.2, 8.7, 10.5 |
| ENG-AI-05 | 6.2, 10.5, 12.8 |
| ENG-AI-06 | 6.3, 8.1, 10.5 |
| ENG-AI-07 | 10.5 |
| ENG-AI-08 | 10.2, 10.5 |
| ENG-MOCK-01 | 4.3 |
| ENG-MOCK-02 | 4.3 |
| ENG-MOCK-03 | 4.3 |
| ENG-MOCK-04 | 4.4, 12.4 |
| ENG-MOCK-05 | 4.4, 6.4, 10.5, 12.4 |
| ENG-MOCK-06 | 4.3, 7.1 |
| ENG-PRIV-01 | 6.1, 12.6 |
| ENG-PRIV-02 | 6.1, 12.6 |
| ENG-PRIV-03 | 10.1, 10.2, 12.6 |
| ENG-PRIV-04 | 10.4, 12.6 |
| ENG-PRIV-05 | 10.4, 12.6 |
| ENG-TEST-01 | 2.3, 4.5, 6.4, 12.2, 12.7 |
| ENG-TEST-02 | 12.1, 12.2, 12.4, 12.5 |
| ENG-TEST-03 | 12.4 |
| ENG-TEST-04 | 8.3, 12.7 |
| ENG-TEST-05 | 12.8 |
| ENG-TEST-06 | 12.1, 12.3, 12.6 |
| ENG-TEST-07 | 12.3, 12.6, 12.7, 12.8 |
| ENG-TEST-08 | 3.4, 3.7, 12.4 |
| ENG-TEST-09 | 12.9 |
| ENG-TEST-10 | 3.4, 3.6, 3.8, 4.2, 7.3, 8.3, 8.6, 12.5, 12.6, 12.7, 12.8 |
| ENG-EVID-01 | 14.1 |
| ENG-EVID-02 | 1.1, 14.1 |
| ENG-EVID-03 | 14.1 |
| ENG-EVID-04 | 14.1 |

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1", "2.2", "3.1", "3.5", "4.1", "4.4"] },
    { "id": 2, "tasks": ["2.3", "3.2", "3.6", "3.7", "4.2", "4.3", "4.5"] },
    { "id": 3, "tasks": ["3.3", "3.8"] },
    { "id": 4, "tasks": ["3.4"] },
    { "id": 5, "tasks": ["6.1", "12.1"] },
    { "id": 6, "tasks": ["6.2"] },
    { "id": 7, "tasks": ["6.3"] },
    { "id": 8, "tasks": ["6.4"] },
    { "id": 9, "tasks": ["7.1"] },
    { "id": 10, "tasks": ["7.2"] },
    { "id": 11, "tasks": ["7.3", "8.1"] },
    { "id": 12, "tasks": ["8.2"] },
    { "id": 13, "tasks": ["8.3", "8.4"] },
    { "id": 14, "tasks": ["8.5"] },
    { "id": 15, "tasks": ["8.6", "8.7"] },
    { "id": 16, "tasks": ["9.1"] },
    { "id": 17, "tasks": ["9.2"] },
    { "id": 18, "tasks": ["9.3"] },
    { "id": 19, "tasks": ["10.1"] },
    { "id": 20, "tasks": ["10.2"] },
    { "id": 21, "tasks": ["10.3"] },
    { "id": 22, "tasks": ["10.4"] },
    { "id": 23, "tasks": ["10.5"] },
    { "id": 24, "tasks": ["12.2", "12.3", "12.9"] },
    { "id": 25, "tasks": ["12.4", "12.5", "12.6", "12.7", "12.8"] },
    { "id": 26, "tasks": ["12.10"] },
  ]
}
```
