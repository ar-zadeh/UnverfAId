# Completion Record: 02-rules-engine

Written 2026-11-13 by the orchestrator after the final integration gate (task 13). The checks below ran after the last
code or test change. The developer's real `.env` at the Project root was never read: its size (324 bytes) and
modification time (`2026-11-06T20:14:40.8827402Z`) were identical before and after the gate.

## Summary

The server-side rules engine is implemented and verified: pure rules (`logic.ts`, `timing.ts`), fixed narration,
built-in ice breaker questions with a shared history, the role-filtered Transcript, the MockBrain and MockModerator, the
service seams (`Clock`, `GameHost`, `GameServices`), and `game.ts`, which runs complete games in both modes from the intro
to `game_over` or abort. 50 engine test files hold 1836 tests, including the 20 correctness properties. All 192
requirement IDs are `implemented`, and no 02 implementation work is open. P-03 (the intro role clause) was resolved by
user decision as an accepted interpretation. P-01 and P-02 are obligations of `05-ai-and-narrator`, not unfinished
02 work. The intermittent production-exit timing failure is recorded as a foundation follow-up (F-01). Nothing was
committed or pushed (latest user instruction).

## Checks

Commands ran from the Project root on Windows (PowerShell 7, Node 24.14.1).

| Check | Command | Exit | Result |
| --- | --- | --- | --- |
| Typecheck | `npm run typecheck` | 0 | shared, client, and server configs exit 0; `tsconfig.json` includes `tests/` |
| Tests | `npm test` | 0 | 129 files, 3968 passed, 0 failed, 0 skipped |
| Engine tests | `npx vitest run tests/engine --reporter=json --outputFile=.tmp/evidence/gate13-engine.json` | 0 | 50 files, 1836 passed, 0 pending or todo, 0 test names without an `ENG-` ID |
| Build | `npm run build` | 0 | output hashes unchanged from the foundation and `01-contracts` runs (`index.html` 5B0295F957D8, `index-Btm0xB2y.js` 9920E4586A5F, `index-y-W-Lk1Z.css` B64B1760E3A9, first 12 hex digits of SHA-256) |
| Brief untouched | `git status --porcelain build/` | 0 | empty |
| Property tags | search of `tests/engine/` for `// Feature: 02-rules-engine, Property <n>:` | n/a | each of 1 to 20 appears exactly once (table below) |
| Legacy prefix | `npx vitest run tests/tooling/legacy-prefix.test.ts` | 0 | passes, run after this record was written |

Evidence: `.tmp/evidence/02-rules-engine-gate.md`, `gate13-final-typecheck.txt`, `gate13-final-test.txt`,
`gate13-final-build.txt`, `gate13-engine.json`, and the batch entries in `.tmp/evidence/review-log.md`.

Changes made during the gate (task 13), recorded in the gate file: requirement IDs were added to describe titles that
lacked them (Properties 8, 10, 11, 12, 13, 16, 19, the fixture self-tests of task 12.10, and the blocks that cover
ENG-ACC-03, ENG-LIGHT-03, ENG-OVER-02, and ENG-TEST-03). `blackout.test.ts` gained two ENG-BLK-05 tests for mode
`'humans'` (partner picks alone erase nobody; the Mastermind's latest pick is erased). No assertion, literal, seed, or run
count changed, and no source file changed.

## Requirement status

Each requirement has exactly one status. `implemented` means the behavior exists and the listed tests pass. Evidence
lists the engine test files (under `tests/engine/`, without `.test.ts`) whose test names cite the ID, with the number of
citing tests.

| ID | Status | Evidence |
| --- | --- | --- |
| ENG-MOD-01 | implemented | `boundaries` (2), `rules-config` (7), `rules-setup` (8), `timing` (3) |
| ENG-MOD-02 | implemented | `boundaries` (2) |
| ENG-MOD-03 | implemented | `boundaries` (2) |
| ENG-MOD-04 | implemented | `boundaries` (1), `game-work` (2) |
| ENG-MOD-05 | implemented | `boundaries` (1), `game-handle` (2) |
| ENG-MOD-06 | implemented | `boundaries` (1), `engine-fixtures` (27) |
| ENG-SVC-01 | implemented | `fake-clock` (17), `services-types` (3) |
| ENG-SVC-02 | implemented | `deadlines` (5), `game-work` (8) |
| ENG-SVC-03 | implemented | `deadlines` (6), `services-types` (3), `setup-intro` (7), `timing` (19) |
| ENG-SVC-04 | implemented | `full-games.property` (1), `game-driver` (2), `services-types` (1) |
| ENG-SVC-05 | implemented | `game-core` (3), `recording-host` (32), `services-types` (2) |
| ENG-SVC-06 | implemented | `game-core` (5), `game-driver` (3), `services-types` (4) |
| ENG-SVC-07 | implemented | `game-core` (9), `game-driver` (5), `services-types` (2) |
| ENG-SVC-08 | implemented | `game-core` (2), `services-types` (2) |
| ENG-SVC-09 | implemented | `screening` (17), `services-types` (3) |
| ENG-CFG-01 | implemented | `rules-config` (118), `rules.property` (11) |
| ENG-CFG-02 | implemented | `rules-config` (38), `rules.property` (2) |
| ENG-CFG-03 | implemented | `rules-config` (40), `rules.property` (8) |
| ENG-CFG-04 | implemented | `rules-config` (26), `rules.property` (1) |
| ENG-SET-01 | implemented | `rules-setup` (18), `rules.property` (5) |
| ENG-SET-02 | implemented | `full-games` (6), `rules-setup` (27), `rules.property` (2) |
| ENG-SET-03 | implemented | `rules-setup` (10), `rules.property` (1) |
| ENG-SET-04 | implemented | `rules-setup` (14), `rules.property` (1) |
| ENG-SET-05 | implemented | `rules-setup` (8), `rules.property` (1) |
| ENG-SET-06 | implemented | `setup-intro` (7) |
| ENG-SET-07 | implemented | `setup-intro` (5) |
| ENG-SET-08 | implemented | `services-types` (3), `setup-intro` (4) |
| ENG-SET-09 | implemented | `setup-intro` (1) |
| ENG-RULE-01 | implemented | `engine-oracles` (2), `rules-order` (9), `rules.property` (4), `turns` (4) |
| ENG-RULE-02 | implemented | `accusations` (12), `engine-oracles` (5), `full-games` (3), `rules-tally` (21), `rules.property` (16) |
| ENG-RULE-03 | implemented | `engine-oracles` (5), `final-vote` (3), `rules-tally` (10), `rules.property` (6) |
| ENG-RULE-04 | implemented | `engine-oracles` (4), `final-vote` (3), `rules-tally` (10), `rules.property` (4) |
| ENG-RULE-05 | implemented | `rules-tally` (11) |
| ENG-RULE-06 | implemented | `final-vote` (6), `full-games` (3), `rules.property` (4), `timing` (91) |
| ENG-RULE-07 | implemented | `challenge` (4), `rules-order` (11) |
| ENG-RULE-08 | implemented | `timing` (35) |
| ENG-RULE-09 | implemented | `rules-config` (35), `timing` (3) |
| ENG-LIFE-01 | implemented | `setup-intro` (7), `turns` (2) |
| ENG-LIFE-02 | implemented | `setup-intro` (4) |
| ENG-LIFE-03 | implemented | `cancellation` (2), `final-vote` (2), `game-work` (34) |
| ENG-LIFE-04 | implemented | `cancellation` (5), `game-core` (2), `game-work` (11), `screening` (2), `status-vote` (1) |
| ENG-LIFE-05 | implemented | `cancellation` (4), `game-over` (3) |
| ENG-LIFE-06 | implemented | `cancellation` (1), `game-work` (3), `turns` (1) |
| ENG-LIFE-07 | implemented | `accusations` (3), `ai-orchestration` (3), `challenge` (2), `final-vote` (3), `game-handle` (12), `icebreaker` (7), `screening` (11), `status-vote` (2), `turns` (1) |
| ENG-LIFE-08 | implemented | `game-core` (10), `privacy` (1), `turns` (1), `turns.property` (1) |
| ENG-LIFE-09 | implemented | `accusations` (2), `final-vote` (2), `game-driver` (4), `game-handle` (73), `turns` (1) |
| ENG-LIFE-10 | implemented | `game-handle` (51), `turns` (1) |
| ENG-LIFE-11 | implemented | `deadlines` (2) |
| ENG-LIFE-12 | implemented | `game-core` (4) |
| ENG-INTRO-01 | implemented | `narration` (32), `setup-intro` (4); single-role tables get no role clause (accepted interpretation, P-03) |
| ENG-INTRO-02 | implemented | `narration` (26), `setup-intro` (6) |
| ENG-INTRO-03 | implemented | `setup-intro` (7) |
| ENG-INTRO-04 | implemented | `icebreaker` (6), `services-types` (2), `setup-intro` (4) |
| ENG-STAT-01 | implemented | `full-games.property` (1), `status-vote` (8) |
| ENG-STAT-02 | implemented | `status-vote` (12) |
| ENG-STAT-03 | implemented | `status-vote` (16) |
| ENG-STAT-04 | implemented | `full-games` (3), `status-vote` (33) |
| ENG-STAT-05 | implemented | `status-vote` (21) |
| ENG-STAT-06 | implemented | `status-vote` (13), `status-vote.property` (4) |
| ENG-STAT-07 | implemented | `status-vote` (24), `status-vote.property` (6) |
| ENG-STAT-08 | implemented | `status-vote` (1) |
| ENG-STAT-09 | implemented | `status-vote` (8) |
| ENG-ICE-01 | implemented | `icebreaker` (7) |
| ENG-ICE-02 | implemented | `icebreaker` (23), `services-types` (4) |
| ENG-ICE-03 | implemented | `icebreaker` (5), `questions` (26), `questions.property` (10) |
| ENG-ICE-04 | implemented | `icebreaker` (7), `questions` (16), `questions.property` (14), `services-types` (3) |
| ENG-ICE-05 | implemented | `icebreaker` (3) |
| ENG-ICE-06 | implemented | `icebreaker` (2) |
| ENG-ICE-07 | implemented | `icebreaker` (4) |
| ENG-ICE-08 | implemented | `icebreaker` (7) |
| ENG-TURN-01 | implemented | `turns` (5) |
| ENG-TURN-02 | implemented | `turns` (6), `turns.property` (3) |
| ENG-TURN-03 | implemented | `turns` (7), `turns.property` (1) |
| ENG-TURN-04 | implemented | `game-handle` (5), `trial` (2), `turns` (16) |
| ENG-TURN-05 | implemented | `turns` (9) |
| ENG-TURN-06 | implemented | `turns` (13) |
| ENG-TURN-07 | implemented | `ai-orchestration` (2), `turns` (17) |
| ENG-TURN-08 | implemented | `turns` (1) |
| ENG-TURN-09 | implemented | `mock-brain` (52), `trial` (4), `turns` (4) |
| ENG-TURN-10 | implemented | `turns` (2) |
| ENG-SCR-01 | implemented | `screening` (11) |
| ENG-SCR-02 | implemented | `screening` (5) |
| ENG-SCR-03 | implemented | `screening` (10), `turns.property` (3) |
| ENG-SCR-04 | implemented | `screening` (12), `turns` (1) |
| ENG-SCR-05 | implemented | `screening` (18) |
| ENG-SCR-06 | implemented | `game-driver` (9), `screening` (20), `turns.property` (2) |
| ENG-SCR-07 | implemented | `screening` (9) |
| ENG-SCR-08 | implemented | `cancellation` (2), `screening` (4), `turns.property` (1) |
| ENG-SCR-09 | implemented | `screening` (2) |
| ENG-SCR-10 | implemented | `screening` (12) |
| ENG-CHAL-01 | implemented | `challenge` (10) |
| ENG-CHAL-02 | implemented | `challenge` (6) |
| ENG-CHAL-03 | implemented | `challenge` (6) |
| ENG-CHAL-04 | implemented | `challenge` (4) |
| ENG-CHAL-05 | implemented | `challenge` (7) |
| ENG-CHAL-06 | implemented | `challenge` (22) |
| ENG-CHAL-07 | implemented | `challenge` (10) |
| ENG-CHAL-08 | implemented | `challenge` (5) |
| ENG-CHAL-09 | implemented | `challenge` (4) |
| ENG-CHAL-10 | implemented | `challenge` (6) |
| ENG-CHAL-11 | implemented | `challenge` (2) |
| ENG-CHAL-12 | implemented | `challenge` (3) |
| ENG-REACT-01 | implemented | `accusations` (3), `linger` (2), `reactions` (10) |
| ENG-REACT-02 | implemented | `reactions` (6), `reactions.property` (9) |
| ENG-REACT-03 | implemented | `accusations` (3), `linger` (1), `reactions` (2), `reactions.property` (7) |
| ENG-REACT-04 | implemented | `reactions` (7) |
| ENG-REACT-05 | implemented | `reactions` (6) |
| ENG-REACT-06 | implemented | `reactions` (2) |
| ENG-LING-01 | implemented | `linger` (7), `trial` (5) |
| ENG-LING-02 | implemented | `linger` (6) |
| ENG-ACC-01 | implemented | `accusations` (6) |
| ENG-ACC-02 | implemented | `accusations` (23) |
| ENG-ACC-03 | implemented | `accusations` (6) |
| ENG-ACC-04 | implemented | `accusations` (7), `deadlines` (1) |
| ENG-ACC-05 | implemented | `accusations` (6), `deadlines` (1) |
| ENG-ACC-06 | implemented | `accusations` (8) |
| ENG-TRIAL-01 | implemented | `trial` (13) |
| ENG-TRIAL-02 | implemented | `trial` (8) |
| ENG-TRIAL-03 | implemented | `trial` (8) |
| ENG-VOTE-01 | implemented | `final-vote` (1) |
| ENG-VOTE-02 | implemented | `final-vote` (9) |
| ENG-VOTE-03 | implemented | `final-vote` (6) |
| ENG-VOTE-04 | implemented | `deadlines` (1), `final-vote` (4) |
| ENG-VOTE-05 | implemented | `final-vote` (6) |
| ENG-VOTE-06 | implemented | `final-vote` (6) |
| ENG-VOTE-07 | implemented | `final-vote` (7) |
| ENG-VOTE-08 | implemented | `final-vote` (8) |
| ENG-VOTE-09 | implemented | `ai-orchestration` (1), `final-vote` (6) |
| ENG-BLK-01 | implemented | `blackout` (3) |
| ENG-BLK-02 | implemented | `blackout` (2) |
| ENG-BLK-03 | implemented | `blackout` (4) |
| ENG-BLK-04 | implemented | `blackout` (3) |
| ENG-BLK-05 | implemented | `blackout` (2) |
| ENG-BLK-06 | implemented | `blackout` (3) |
| ENG-BLK-07 | implemented | `blackout-ai` (6) |
| ENG-BLK-08 | implemented | `blackout-ai` (2) |
| ENG-BLK-09 | implemented | `blackout-ai` (3), `full-games` (4) |
| ENG-BLK-10 | implemented | `blackout-ai` (3), `full-games` (4) |
| ENG-BLK-11 | implemented | `blackout-ai` (3), `full-games` (4) |
| ENG-BLK-12 | implemented | `blackout` (1) |
| ENG-LIGHT-01 | implemented | `full-games` (4), `lights-on` (8) |
| ENG-LIGHT-02 | implemented | `lights-on` (3) |
| ENG-LIGHT-03 | implemented | `lights-on` (5) |
| ENG-OVER-01 | implemented | `game-over` (3) |
| ENG-OVER-02 | implemented | `game-over` (3), `lights-on` (3) |
| ENG-OVER-03 | implemented | `game-over` (4) |
| ENG-OVER-04 | implemented | `game-over` (2) |
| ENG-OVER-05 | implemented | `game-over` (3) |
| ENG-NARR-01 | implemented | `narration` (340), `narration.property` (104) |
| ENG-NARR-02 | implemented | `narration` (206), `narration.property` (13) |
| ENG-NARR-03 | implemented | `accusations` (2), `icebreaker` (1), `setup-intro` (3), `status-vote` (2) |
| ENG-NARR-04 | implemented | `narration` (54) |
| ENG-NARR-05 | implemented | `narration` (6), `narration.property` (11) |
| ENG-TRANS-01 | implemented | `transcript` (84) |
| ENG-TRANS-02 | implemented | `transcript` (19), `transcript.property` (4) |
| ENG-TRANS-03 | implemented | `transcript` (14), `transcript.property` (4) |
| ENG-TRANS-04 | implemented | `blackout` (1), `status-vote` (1), `transcript` (14) |
| ENG-TRANS-05 | implemented | `turns` (14) |
| ENG-TRANS-06 | implemented | `status-vote` (8), `transcript` (16) |
| ENG-AI-01 | implemented | `accusations` (8), `ai-orchestration` (2), `status-vote` (21), `turns` (14) |
| ENG-AI-02 | implemented | `ai-orchestration` (4), `blackout-ai` (3), `final-vote` (1), `game-driver` (13), `game-work` (8), `privacy` (2), `status-vote` (6), `turns` (16) |
| ENG-AI-03 | implemented | `accusations` (10), `ai-orchestration` (2), `final-vote` (4) |
| ENG-AI-04 | implemented | `ai-orchestration` (2), `challenge` (2) |
| ENG-AI-05 | implemented | `ai-orchestration` (3), `blackout-ai` (3), `cancellation` (2), `game-work` (3), `status-vote` (2), `turns` (1) |
| ENG-AI-06 | implemented | `accusations` (6), `ai-orchestration` (5), `blackout-ai` (5), `challenge` (5), `final-vote` (4), `game-handle` (8), `icebreaker` (5), `reactions` (2), `status-vote` (4), `turns` (1) |
| ENG-AI-07 | implemented | `ai-orchestration` (2), `game-driver` (5), `status-vote` (6) |
| ENG-AI-08 | implemented | `ai-orchestration` (3), `blackout-ai` (2), `final-vote` (2), `turns` (2) |
| ENG-MOCK-01 | implemented | `mock-brain` (144) |
| ENG-MOCK-02 | implemented | `mock-brain` (8) |
| ENG-MOCK-03 | implemented | `mock-brain` (44) |
| ENG-MOCK-04 | implemented | `mock-moderator` (22) |
| ENG-MOCK-05 | implemented | `game-driver` (1), `mock-moderator` (6) |
| ENG-MOCK-06 | implemented | `mock-brain` (14), `setup-intro` (1) |
| ENG-PRIV-01 | implemented | `blackout` (1), `privacy` (4) |
| ENG-PRIV-02 | implemented | `game-core` (3), `privacy` (1) |
| ENG-PRIV-03 | implemented | `blackout` (2), `challenge` (1), `privacy` (2) |
| ENG-PRIV-04 | implemented | `privacy` (2) |
| ENG-PRIV-05 | implemented | `privacy` (3) |
| ENG-TEST-01 | implemented | `engine-fixtures` (24), `fake-clock` (12), `game-driver` (8), `recording-host` (10), `scripted-humans` (3) |
| ENG-TEST-02 | implemented | `full-games` (130), `full-games.property` (1), `scripted-humans` (2) |
| ENG-TEST-03 | implemented | `full-games` (16) |
| ENG-TEST-04 | implemented | `deadlines` (4), `turns.property` (2) |
| ENG-TEST-05 | implemented | `cancellation` (3) |
| ENG-TEST-06 | implemented | `engine-oracles` (3), `privacy` (3) |
| ENG-TEST-07 | implemented | `cancellation` (1), `deadlines` (1), `engine-controls` (9), `engine-fixtures` (3), `narration.property` (6), `privacy` (2), `timing` (9) |
| ENG-TEST-08 | implemented | `narration.property` (109), `questions.property` (2), `rules.property` (22) |
| ENG-TEST-09 | implemented | `boundaries` (1) |
| ENG-TEST-10 | implemented | `narration.property` (4), `questions.property` (2), `reactions` (1), `rules.property` (7), `status-vote.property` (3), `transcript.property` (2), `turns.property` (1) |
| ENG-EVID-01 | implemented | this record: Checks, Requirement status, Files created and changed |
| ENG-EVID-02 | implemented | this record: Decisions, Steering change; `tests/tooling/steering.test.ts` |
| ENG-EVID-03 | implemented | this record: Open items and obligations, Checks not run |
| ENG-EVID-04 | implemented | this record: Mock-play gate, Carried handoffs (Q-01 as P-01) |

## Files created and changed

Created, engine source (`src/server/`): `game.ts`, `logic.ts`, `narration.ts`, `questions.ts`, `services.ts`,
`timing.ts`, `transcript.ts`, `agents/mock-brain.ts`, `agents/mock-moderator.ts`.

Created, test helpers (`tests/helpers/`): `engine-controls.ts`, `engine-doubles.ts`, `engine-fixtures.ts`,
`engine-oracles.ts`, `fake-clock.ts`, `game-driver.ts`, `recording-host.ts`.

Created, engine tests (`tests/engine/`, 50 files): `accusations`, `ai-orchestration`, `blackout`, `blackout-ai`,
`boundaries`, `cancellation`, `challenge`, `deadlines`, `engine-controls`, `engine-fixtures`, `engine-oracles`,
`fake-clock`, `final-vote`, `full-games`, `full-games.property`, `game-core`, `game-driver`, `game-handle`, `game-over`,
`game-work`, `icebreaker`, `lights-on`, `linger`, `mock-brain`, `mock-moderator`, `narration`, `narration.property`,
`privacy`, `questions`, `questions.property`, `reactions`, `reactions.property`, `recording-host`, `rules-config`,
`rules-order`, `rules-setup`, `rules-tally`, `rules.property`, `screening`, `scripted-humans`, `services-types`,
`setup-intro`, `status-vote`, `status-vote.property`, `timing`, `transcript`, `transcript.property`, `trial`, `turns`,
`turns.property` (each `.test.ts`).

Created, spec: `.kiro/specs/02-rules-engine/tasks.md`, `tasks.meta.json`, `.config.kiro`, and this record.

Changed: `.kiro/steering/structure.md` (active-spec line, task 1.1), `.kiro/specs/02-rules-engine/requirements.md` and
`design.md` (clarifications made during implementation and approved through the task plan).

Not changed: `src/shared/`, `src/server/projection.ts`, `src/server/validation.ts`, `src/server/agents/contract.ts`,
`package.json`, `package-lock.json`, `build/`, and the real `.env`. No module under `src/` imports `tests/`
(`boundaries.test.ts`, compiler API).

## Decisions

| ID | Resolution |
| --- | --- |
| ENG-OD-01 | `MockBrain`, `MockModerator`, the 32 built-in questions, `fallbackQuestion`, and `QuestionHistory` live in this spec; real providers, the generated pool, personalities, prompts, and wrappers stay in `05-ai-and-narrator`. |
| ENG-OD-02 | This spec defines `Clock`, `GameHost`, and `GameServices` (`src/server/services.ts`); `03-rooms-and-access` implements them over real timers and sockets. The engine sends only through `GameHost.send`. |
| ENG-OD-03 | The room layer sends the "host ended the game" notice and returns everyone to the lobby after `abort()`. The engine stops, sends nothing further, and resolves `{ kind: 'aborted' }`. |
| ENG-OD-04 | End of game order: phase `game_over` and state push with the full disclosure, then the `gameOver` narration, then the `game_over` message. No winner or public role disclosure earlier; authorized private disclosures stay permitted. |
| ENG-OD-05 | Text that cleans to nothing is `passed`: not screened and not struck. |
| ENG-OD-06 | A non-empty settled draft sets `submitted: true` and `sentText` without a notice; the first explicit send still gets "Sent.". Carried to `04-client-hud`. |
| ENG-OD-07 | Separate Reaction Segments for each turn, challenge call, challenge grant, accusation input, accusation display, and linger; one Segment for the whole final vote. Unscaled 4,000 ms buckets; a partial bucket flushes at Segment end with its nominal end stamp. |
| ENG-OD-08 | The engine applies deadlines, signals, shape checks, and fallbacks itself, whether or not a Brain or Moderator is wrapped. |
| ENG-OD-09 | Timing constants and formulas live in `src/server/timing.ts`, importable without the engine. |
| ENG-OD-10 | The engine takes any `() => number` random source; tests pass `mulberry32`; `03` chooses production randomness. |
| ENG-OD-11 | The steering switched to this spec when its first implementation task started (task 1.1). |

Interpretations recorded during implementation (also in `design.md` or `review-log.md`):

- A human Infiltrator may pick until the blackout's absolute end; round boundaries matter only to AI calls and the
  displayed `blackoutRound`. Every window stores absolute `startedAt` and `endsAt`; a late timer never extends a window.
- The AI decision round of a blackout reports `round: 4` with `totalRounds: 3` (`build/05` section 3).
- A human pick of `null` is signalled to partners with `targetSeat: null` and writes no Transcript line.
- The Mastermind passes to the next living Infiltrator that can act after the old seat, in cyclic seat order; only living
  human Infiltrators get the handover notices.
- The examination notice goes to a human Examiner; an AI Examiner gets the private Transcript line.
- Status-vote hands are published live for humans and AI; screening eligibility is decided when the message is queued.
- Intro role clause (P-03, accepted by the user on 2026-11-13): `introText` adds the combined sentence "Among the
  humans/AI there is a Guardian and an Examiner." only when both roles are dealt. A table with only a Guardian or only an
  Examiner gets no role clause, and 02 adds no single-role wording. `build/06` section 5 gives wording only for the
  combined case. Literal tests: `narration.test.ts` (both roles, Guardian only, Examiner only) and `setup-intro.test.ts`
  (both roles and neither role).

Proposed `build/11-decisions-and-release-gates.md` entry (not applied; `build/` is unchanged, and closure does not wait
for it). The ID is a placeholder for the next free number in the table:

| D-xx | Announce the power-role intro sentence only for the combined case | The intro says "Among the humans/AI there is a Guardian and an Examiner." only when both roles are dealt; a table with only one of them gets no role sentence, and no single-role wording is defined | `02-rules-engine` |

## Steering change

Task 1.1 changed one line of `.kiro/steering/structure.md`: the active spec moved from `.kiro/specs/01-contracts/` to
`.kiro/specs/02-rules-engine/`. Every other line is unchanged. `tests/tooling/steering.test.ts` passes.

## Mock-play gate

Passed. With the MockBrain, the MockModerator, and scripted humans on the fake clock and seeded rng,
`full-games.test.ts` (146 tests) plays complete deterministic games to `game_over` in mode `'ai'` and mode `'humans'` at
every table size from 4 to 16, with the Guardian and Examiner toggles on and off, over a set of seeds, and each ends with
the winner from the independent oracle (`tests/helpers/engine-oracles.ts`). Property 16 (`full-games.property`) checks
generated tables for the oracle winner, non-increasing living counts, at most one erase and one vote elimination per
cycle, final hands, and at most two status reports; Property 8 checks identical traces for the same seed. The major phases
(intro, status vote, ice breaker, turns and screening, reactions and linger, challenges, accusations, trial, final vote,
blackout with Mastermind, Guardian, and Examiner powers, lights on, game over) each have their own suite. Cancellation is
covered by `cancellation` (Properties 11 and 12), deadlines and clock lag by `deadlines` (Properties 10 and 19), and
whole-game privacy by `privacy` (Property 13), each with failing controls from `tests/helpers/engine-controls.ts`.

## Property tags

| Property | File | Property | File |
| --- | --- | --- | --- |
| 1-7 | `rules.property.test.ts` | 13 | `privacy.test.ts` |
| 8 | `full-games.property.test.ts` | 14 | `transcript.property.test.ts` |
| 9 | `turns.property.test.ts` | 15 | `narration.property.test.ts` |
| 10 | `deadlines.test.ts` | 16 | `full-games.property.test.ts` |
| 11 | `cancellation.test.ts` | 17 | `questions.property.test.ts` |
| 12 | `cancellation.test.ts` | 18 | `reactions.property.test.ts` |
| 19 | `deadlines.test.ts` | 20 | `status-vote.property.test.ts` |

Each property runs at least 100 fast-check runs.

## Carried handoffs

`03-rooms-and-access`:
- Implement `GameHost` (seated and seatless members in join order, accurate connection state), the real `Clock`, and
  production randomness.
- Pass only `parseClientMessage` output to `handle`; bind seats to `humanId`; use `sanitizeConfig` and `validateTable`.
- Call `pushStateTo` on reconnect.
- Own the server-wide per-side `QuestionHistory`, and prefetch on room creation and config changes.
- Send the host-ended notice and return to the lobby after an abort.
- For close code 1006, back off AND fetch a fresh account status and ticket before reconnecting. The single `backoff`
  policy value does not represent both steps.

`04-client-hud`:
- Treat state as truth and render the actual `phaseEndsAt` deadlines.
- Show a settled non-empty draft as `submitted` with `sentText` and no notice (ENG-OD-06).
- Show live status-vote hands for AI and humans.
- For 1006, back off and reauthorize.

`05-ai-and-narrator`:
- Supply the real `BrainFactory`, `Moderator`, `PersonaSource`, and `QuestionProvider`.
- Reuse the mocks, the 32 built-in questions, `fallbackQuestion`, and the shared history.
- Adapt provider `request` to pool `take(side, remainingMs, signal)`.
- Honor `defending` without random silence, and keep wrapper deadlines within the engine budgets.
- Run `runBrainConformance` and `runModeratorConformance` (including `statusVote`) against the live capacity wrapper for
  Q-01. This spec exercised only the `01-contracts` reference wrapper (ENG-AI-07, `ai-orchestration.test.ts`).
- Adapt provider speech output (P-02).

Other specs:
- `publicDir: false` stays until `06-scene-and-audio` enables public asset serving.
- `07-hosting` must resolve the loopback-only production binding before deployment.
- Foundation exceptions EX-01 (SIGTERM on Linux or macOS) and EX-03 (external network blocked, loopback allowed) remain
  `pending` in `.kiro/specs/00-foundation/completion-record.md` and are not closed by this spec.

## Open items and obligations

02 implementation items:

| Item | Status | Resolution |
| --- | --- | --- |
| Fixture consolidation (task 12.10) | implemented | Reusable fixtures live in `tests/helpers/engine-fixtures.ts` and `engine-controls.ts`, with self-tests in `engine-fixtures.test.ts` (27 tests) |
| P-03 Intro role clause for a single power role | resolved | Accepted interpretation (user decision, 2026-11-13): the combined sentence only when both roles are dealt, no single-role wording in 02. See Decisions. No code change; covered by existing literal tests |

Obligations of `05-ai-and-narrator` (not unfinished 02 work; 02 behaves correctly at its boundary):

| Item | Status | Reason | Completing step in `05` |
| --- | --- | --- | --- |
| P-01 Live capacity wrapper conformance for Q-01 | pending (`05`) | The live wrapper is built in `05`; 02 exercised the `01-contracts` reference-wrapper path (ENG-AI-07) | Run `runBrainConformance` and `runModeratorConformance` (including `statusVote`) against the live wrapper, then `npm test` |
| P-02 Provider speech adaptation | pending (`05`) | `SpeakTurnSchema` (provider output `{ notes, message }`) stays separate from `Brain.speak` results `{ text: string \| null }` (`acceptSpeak`); `contract.ts` was not changed to merge them (checked in task 10.5) | Adapt `{ notes, message }` into `{ text }` in the `05` Brain, then `npx vitest run tests/engine/ai-orchestration.test.ts` and the `05` conformance suites |

Foundation follow-up (not a 02 item; does not reopen the rules engine):

| Item | Status | Reason | Completing step |
| --- | --- | --- | --- |
| F-01 Intermittent production-exit timing failure | pending (foundation) | `tests/process/entry.test.ts` FND-PROD-04 failed once in the task 10 batch: the production child did not exit within 10 s under full parallel load (119 workers). The same file passed alone, and `npm test` passed in the checkpoint 11, 12.x, and final gate runs. Those passes do not show the flake is fixed. The file belongs to `00-foundation` and was not edited | In foundation scope: find the cause of the slow exit under load, then choose a fix (for example a longer child timeout or fewer workers for process tests), and run `npx vitest run tests/process/entry.test.ts` and repeated `npm test` runs |

## Checks not run, or run before the last change

- `npm test`, `npm run typecheck`, and `npm run build` ran at the final gate, before this record was written and before
  the P-03 and F-01 documentation edits. Those edits touch only this record and `tasks.md`, which none of those commands
  compile or execute, so the gate evidence still applies. `tests/tooling/legacy-prefix.test.ts`, which scans this
  record, ran after the record was first written and passed.
- EX-01 and EX-03 (foundation): `pending`, not run here; see the foundation record for their commands.
