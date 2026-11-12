# Implementation Plan: 01-contracts

## Overview

This plan implements `.kiro/specs/01-contracts/design.md` in TypeScript (ESM,
Node.js 24.x). It starts by pointing the steering at this spec, builds the
Protocol_Module in small steps, then the strict schemas and the Validator, then
snapshot fixtures and the projections with their privacy tests, then the Brain
and screening contracts with their conformance suites, then the access
contract, and closes with a checkpoint and the Completion_Record.

The foundation `.env` isolation repair (FU-02) is not part of this plan; it is
tracked in `.kiro/specs/00-foundation/completion-record.md`.

Every leaf task has **Depends on**, **Requirements**, **Owns**, **Verify**, and
**Done**. A task edits only the files it owns. Tasks that share a source file
(`src/shared/protocol.ts`, `src/shared/schemas.ts`, `src/server/projection.ts`,
`src/server/agents/contract.ts`) run one at a time.

Rules for every task:

- Never create, modify, rename, or delete anything under `build/`, and never edit `package.json` or `package-lock.json` (no dependency is needed). If one seems needed, stop and ask the user.
- Never write the legacy brief prefix (`docs` followed by `/build/`) into any file outside `build/`.
- `src/shared/` uses no Node or DOM globals and imports nothing from `src/server/`, `src/client/`, or `tests/`. Server relative imports end in `.js`.
- Tests run offline with loopback only, need no credentials, call no live provider, and never read the developer's Project-root `.env`.
- Test fixtures live only in `tests/helpers/`; nothing under `src/` imports from `tests/`. No code path under `src/` grants identity or approval from an unverified source (CON-ACC-07).
- Each test name cites its requirement IDs; each accepted case has a contrasting case; no test asserts on source text; expected values are literals from the brief or from the design, never output of the code under test.
- Property tests use `fast-check` with at least 100 runs and carry `// Feature: 01-contracts, Property <n>: <title>`.
- Shell commands target Windows PowerShell. Run focused tests with `npx vitest run <file>`; run `npm run typecheck` and the full suite at checkpoints.

## Tasks

- [x] 1. Activate the spec
  - [x] 1.1 Point the steering at 01-contracts
    - Change the active-spec line in `.kiro/steering/structure.md` to `.kiro/specs/01-contracts/`. Keep every other line and the 40-line body limit.
    - Change the active-spec assertion in `tests/tooling/steering.test.ts` so it accepts the spec folder named in `structure.md` when that folder exists under `.kiro/specs/` and has a `requirements.md`, with a contrasting in-memory case that names a non-existent spec and fails.
    - **Depends on:** none.
    - _Requirements: CON-EVID-02 (steering change recorded at close); decision CON-OD-10_
    - **Owns:** `.kiro/steering/structure.md`, `tests/tooling/steering.test.ts`.
    - **Verify:** `npx vitest run tests/tooling/steering.test.ts tests/tooling/legacy-prefix.test.ts` passes.
    - **Done:** steering names the active spec, and the steering test still enforces every FND-STEER rule.

- [x] 2. Build the Protocol_Module
  - [x] 2.1 Enumerations, constants, and fixed lists
    - Create `src/shared/protocol.ts` with the frozen enum arrays and types (`PHASES`, `ROLES`, `TEAMS`, `INFILTRATOR_SIDES`, `NARRATION_KINDS`, `NOTICE_LEVELS`, `GESTURE_KINDS`, `CLIENT_GESTURE_KINDS`), the constants in CON-TYPE-04, `MAX_SEAT`, `CODENAMES`, `MARKER_COLORS`, `MARKER_NAMES`, `SKIN_TONES`, `ROOM_CODE_PATTERN`, `ROOM_CODE_ALPHABET`, and the refusal strings `Invalid message.`, `Malformed message`, `Join a room first.`.
    - Write `tests/contracts/protocol-constants.test.ts` with literal expectations from `build/03-game-rules.md` §2.5 and `build/04-protocol-and-state.md` §§2, 7, plus immutability contrasts (writing to a frozen array throws in strict mode or has no effect).
    - **Depends on:** 1.1.
    - _Requirements: CON-MOD-01, CON-MOD-03, CON-TYPE-02, CON-TYPE-04, CON-TYPE-05, CON-TYPE-06, CON-TYPE-07_
    - **Owns:** `src/shared/protocol.ts`, `tests/contracts/protocol-constants.test.ts`.
    - **Verify:** `npx vitest run tests/contracts/protocol-constants.test.ts` passes; `npm run typecheck` exits 0.
    - **Done:** every constant equals its brief literal, and the module has no import and no mutable state.

  - [x] 2.2 Settings defaults and limits
    - Add `GameConfig`, `DEFAULT_CONFIG`, and `CONFIG_LIMITS` (deep-frozen) as in the design.
    - Write `tests/contracts/config.test.ts`: the 17 defaults and every limit as literals from 03 §2.1, the per-mode `humanCount` ranges, the `aiModels` limits, every default inside its range, and contrasts showing a mutation attempt does not change later reads.
    - **Depends on:** 2.1.
    - _Requirements: CON-CFG-01, CON-CFG-02, CON-CFG-03_
    - **Owns:** `src/shared/protocol.ts`, `tests/contracts/config.test.ts`.
    - **Verify:** `npx vitest run tests/contracts/config.test.ts` passes; `npm run typecheck` exits 0.
    - **Done:** defaults and limits match the brief and cannot be changed by callers.

  - [x] 2.3 Rule and wording helpers
    - Add `validateTable`, `suggestedAiCount`, `fitAiModels`, `blackoutRoundCount`, `sideLabel`, `teamOf`, `kindOfTeam`, `winningKind`, `roleTitle`, `roleLabel`, `roleWithArticle`, `describeLook`, and `colorName` as in the design.
    - Write `tests/contracts/helpers.test.ts` (every `validateTable` message as a literal with a passing contrast; wording for all roles in both modes; all 16 marker colours; `colorName` for each hue bucket and for invalid input) and `tests/contracts/helpers.property.test.ts` with Property 13 and Property 14, including Property 14's exception: empty picks with a `null` or `''` fallback give `[]` for every count, contrasted with a non-empty fallback that fills `max(0, count)` entries.
    - **Depends on:** 2.2.
    - _Requirements: CON-HELP-01, CON-HELP-02, CON-HELP-03, CON-HELP-04, CON-HELP-05, CON-HELP-06, CON-HELP-07, CON-HELP-08_
    - **Owns:** `src/shared/protocol.ts`, `tests/contracts/helpers.test.ts`, `tests/contracts/helpers.property.test.ts`.
    - **Verify:** `npx vitest run tests/contracts/helpers.test.ts tests/contracts/helpers.property.test.ts` passes; `npm run typecheck` exits 0.
    - **Done:** every helper matches its oracle and literals, and no helper reads the clock, `Math.random`, or global state.

  - [x] 2.4 Text cleaning
    - Add `stripPunctuation` and `cleanMessage` following the design's six-step pipeline: lone-surrogate deletion in `cleanMessage` only, code-point cut, and a second trim after the cut.
    - Write `tests/contracts/text.test.ts` with literals: `don't` → `dont`; `…` → `...`; dots, digits, accents, emoji, and newlines survive `stripPunctuation`; no trimming in `stripPunctuation`; `cleanMessage('hello world', 6)` is `hello`; a lone surrogate between letters is deleted by `cleanMessage` and kept by `stripPunctuation`; 👍🏽 cut at one code point keeps 👍; `RangeError` for `max` of −1, 1.5, and `NaN`, contrasted with `0`.
    - Write `tests/contracts/text.property.test.ts` with Property 6 (independent per-code-point oracle) and Property 7 (all invariants, idempotence, generated lone surrogates and grapheme clusters).
    - **Depends on:** 2.3.
    - _Requirements: CON-TEXT-01, CON-TEXT-02, CON-TEXT-03, CON-TEXT-04, CON-TEXT-05, CON-TEXT-06_
    - **Owns:** `src/shared/protocol.ts`, `tests/contracts/text.test.ts`, `tests/contracts/text.property.test.ts`.
    - **Verify:** `npx vitest run tests/contracts/text.test.ts tests/contracts/text.property.test.ts` passes.
    - **Done:** the pipeline is idempotent, never emits a lone surrogate, and the `hello world` example holds.

  - [x] 2.5 Wire and snapshot types
    - Add the `ClientMessage` and `ServerMessage` unions, `PublicState`, `PublicPlayer`, `PrivateState`, every supporting type of 04 §6, `EMPTY_PRIVATE_STATE` (frozen), `TableSnapshot`, `SnapshotSeat`, and `LobbySnapshot` exactly as in the design.
    - Write `tests/contracts/protocol-types.test.ts` with `expectTypeOf` checks for discriminants, nullable fields, `revealedRole: Role | null`, the client gesture kinds, and `@ts-expect-error` contrasts for an unknown `t` and a `point` client gesture.
    - **Depends on:** 2.4.
    - _Requirements: CON-TYPE-01, CON-TYPE-03, CON-TYPE-07, CON-SNAP-01, CON-PRIV-02_
    - **Owns:** `src/shared/protocol.ts`, `tests/contracts/protocol-types.test.ts`.
    - **Verify:** `npx vitest run tests/contracts/protocol-types.test.ts` passes; `npm run typecheck` exits 0.
    - **Done:** every wire and snapshot type exists with the listed fields, and type-level contrasts fail as expected.

- [x] 3. Build the Schema_Module
  - [x] 3.1 Client message schemas
    - Create `src/shared/schemas.ts` with `seat`, `nullableSeat`, the strict `GameConfig` schema and its strict partial, one strict schema per client message, the discriminated `ClientMessageSchema`, and compile-time type-equality checks against `protocol.ts`.
    - Write `tests/contracts/client-schemas.test.ts`: one accepted example per message, the `DEFAULT_CONFIG` pass (CON-CFG-04), and refused contrasts for each CON-TEST-01 category at schema level.
    - **Depends on:** 2.5.
    - _Requirements: CON-MOD-02, CON-MOD-03, CON-CFG-04, CON-VAL-04, CON-VAL-05, CON-VAL-06, CON-VAL-07, CON-VAL-08, CON-RES-03_
    - **Owns:** `src/shared/schemas.ts`, `tests/contracts/client-schemas.test.ts`.
    - **Verify:** `npx vitest run tests/contracts/client-schemas.test.ts` passes; `npm run typecheck` exits 0; temporarily renaming a field in a scratch copy is not required (type equality is checked by the compiler).
    - **Done:** every client message has one strict schema that agrees with its type.

  - [x] 3.2 Server message and supporting schemas
    - Add strict schemas for every server message and supporting type, the `reveal` refinements, the exact `LobbyPlayer` and `FinalReveal` shapes, and type-equality checks.
    - Write `tests/contracts/server-schemas.test.ts` with an accepted example per message and contrasts: extra key, wrong enum, `reveal.pointAt` not null, text present on a blocked reveal, a lobby player carrying `accountId` or `reconnectToken`, an empty `error.message`.
    - **Depends on:** 3.1.
    - _Requirements: CON-MOD-02, CON-SRV-01, CON-SRV-02, CON-SRV-03, CON-SRV-04, CON-SRV-05_
    - **Owns:** `src/shared/schemas.ts`, `tests/contracts/server-schemas.test.ts`.
    - **Verify:** `npx vitest run tests/contracts/server-schemas.test.ts` passes; `npm run typecheck` exits 0.
    - **Done:** every server message has a strict schema, and credential-bearing lobby payloads fail it.

- [x] 4. Build the Validator
  - [x] 4.1 `parseClientMessage` and reserved-field handling
    - Create `src/server/validation.ts` as in the design: JSON parse, strict schema, fresh routed object per `t` without reserved fields, normalized room code, total exception safety.
    - Write `tests/contracts/validation.test.ts` (the CON-TEST-01 table for all 15 messages, `Malformed message` vs `Invalid message.` contrasts, `__proto__`/`constructor`/`prototype` keys at top level and inside `config`, `1e400`, room-code normalization, no shared objects with the input) and `tests/contracts/reserved.test.ts` (reserved fields accepted and removed, wrong-typed reserved values refused).
    - **Depends on:** 3.1.
    - _Requirements: CON-MOD-04, CON-VAL-01, CON-VAL-02, CON-VAL-03, CON-VAL-04, CON-VAL-05, CON-VAL-06, CON-VAL-07, CON-VAL-08, CON-VAL-09, CON-VAL-10, CON-VAL-11, CON-RES-01, CON-RES-02, CON-RES-03, CON-RES-05, CON-TEST-01_
    - **Owns:** `src/server/validation.ts`, `tests/contracts/validation.test.ts`, `tests/contracts/reserved.test.ts`.
    - **Verify:** `npx vitest run tests/contracts/validation.test.ts tests/contracts/reserved.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** every frame gets exactly one of the two refusals or one routed message, and reserved fields never reach routing.

  - [x] 4.2 Validator properties
    - Write `tests/contracts/validation.property.test.ts` (Properties 1, 2, 3, 5) and `tests/contracts/reserved.property.test.ts` (Property 4), with generators independent of the schemas (built from the 04 §2 table).
    - **Depends on:** 4.1.
    - _Requirements: CON-VAL-01, CON-VAL-04, CON-VAL-05, CON-VAL-10, CON-VAL-11, CON-RES-05, CON-TEST-02_
    - **Owns:** `tests/contracts/validation.property.test.ts`, `tests/contracts/reserved.property.test.ts`.
    - **Verify:** both files pass with at least 100 runs per property.
    - **Done:** the four properties pass.

- [x] 5. Checkpoint: contracts so far
  - **Depends on:** 1.1, 2.1–2.5, 3.1, 3.2, 4.1, 4.2.
  - **Owns:** nothing.
  - **Verify:** `npm run typecheck` and `npm test` exit 0; `git status --porcelain build/` is empty.
  - **Done:** both commands exit 0. Ask the user if questions arise.

- [x] 6. Build projections and their privacy tests
  - [x] 6.1 Snapshot fixtures and the Authorized_Observation oracle
    - Write `tests/helpers/snapshots.ts` (deterministic `buildTable` for both modes and every phase, seeded with `mulberry32`, mutators, and fast-check arbitraries) and `tests/helpers/observations.ts` (`publicObservation`, `privateObservation`, and observation-preserving pair generators, all written from the 04 §§4–5 tables without importing `src/server/projection.ts`).
    - Write `tests/contracts/observations.test.ts`: literal observation rows for representative snapshots, a check that each pair generator preserves observations, and a contrast where a deliberately non-preserving change (for example moving an Infiltrator so a partner count changes) makes observations differ.
    - **Depends on:** 2.5.
    - _Requirements: CON-TEST-03, CON-TEST-04, CON-TEST-07_
    - **Owns:** `tests/helpers/snapshots.ts`, `tests/helpers/observations.ts`, `tests/contracts/observations.test.ts`.
    - **Verify:** `npx vitest run tests/contracts/observations.test.ts` passes; `npx tsc -p tsconfig.json --noEmit` exits 0.
    - **Done:** fixtures cover both modes and all 11 phases, and the observation oracle is independent of the code under test.

  - [x] 6.2 Public projection
    - Create `src/server/projection.ts` with `projectPublicState` following the design's per-field table, including `winner`, `revealedRole`, and `finalPlayers` only in `game_over`, sorted arrays, `lastReveal.pointAt` forced to `null`, and fresh objects.
    - Write `tests/contracts/public-projection.test.ts`: every gate in and out of its phases, call-stage vs grant-stage challenge hands, marks before and after the accusation reveal, a decided winner hidden in `lights_on` and `day_result`, strict-schema pass, deep equality for repeated calls.
    - **Depends on:** 3.2, 6.1.
    - _Requirements: CON-MOD-04, CON-PUB-01, CON-PUB-02, CON-PUB-03, CON-PUB-04, CON-PUB-05, CON-PUB-06, CON-PUB-07, CON-PUB-08, CON-PUB-09, CON-RES-04_
    - **Owns:** `src/server/projection.ts`, `tests/contracts/public-projection.test.ts`.
    - **Verify:** `npx vitest run tests/contracts/public-projection.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** the public projection follows every gate and passes its strict schema in all phases.

  - [x] 6.3 Private projection
    - Add `projectPrivateState` following the design's table, with `EMPTY_PRIVATE_STATE` for seatless recipients.
    - Write `tests/contracts/private-projection.test.ts`: each field in and out of its phase for each role in both modes, the authorized data each role must receive (partner count always, blackout partners and signals only in `blackout`, own examinations), seatless members, eliminated recipients, separate objects for two recipients.
    - **Depends on:** 6.2.
    - _Requirements: CON-PRIV-01, CON-PRIV-02, CON-PRIV-03, CON-PRIV-04, CON-PRIV-05, CON-PRIV-06, CON-PRIV-07, CON-PRIV-09_
    - **Owns:** `src/server/projection.ts`, `tests/contracts/private-projection.test.ts`.
    - **Verify:** `npx vitest run tests/contracts/private-projection.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** each recipient receives exactly its authorized private fields.

  - [x] 6.4 Lobby, event builders, and game-end disclosure
    - Add `projectLobby`, `buildWelcome`, `buildReveal`, `buildDayGesture`, `blackoutSignalRecipients`, and `buildGameOver` (sharing the code path for winner and final players with the public projection).
    - Write `tests/contracts/events.test.ts`, `tests/contracts/game-end.test.ts` (decided winner hidden before `game_over`; winner, roles, and final players together in `game_over`; reconnect in `game_over`; `end_game` to `lobby` discloses nothing and `buildGameOver` throws), and `tests/contracts/lobby.property.test.ts` (Property 18).
    - **Depends on:** 6.3.
    - _Requirements: CON-EVT-01, CON-EVT-02, CON-EVT-03, CON-EVT-04, CON-EVT-05, CON-EVT-06, CON-EVT-07, CON-PUB-11, CON-RES-04_
    - **Owns:** `src/server/projection.ts`, `tests/contracts/events.test.ts`, `tests/contracts/game-end.test.ts`, `tests/contracts/lobby.property.test.ts`.
    - **Verify:** the three files pass; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** event payloads carry only documented content, and game-end disclosure happens only in `game_over`.

  - [x] 6.5 Visibility matrix
    - Write `tests/contracts/visibility-matrix.test.ts`: 11 phases × 2 modes × roles (Mastermind, other Infiltrator, plain Hunter, Guardian, Examiner, eliminated, seatless), inspecting serialized public state and each recipient's serialized private state against literal rows, including a simulated reconnect per phase.
    - **Depends on:** 6.4.
    - _Requirements: CON-TEST-03, CON-PUB-04, CON-PRIV-03, CON-PRIV-06, CON-PRIV-07_
    - **Owns:** `tests/contracts/visibility-matrix.test.ts`.
    - **Verify:** `npx vitest run tests/contracts/visibility-matrix.test.ts` passes.
    - **Done:** every matrix row matches its literal expectation.

  - [x] 6.6 Non-disclosure properties
    - Write `tests/contracts/non-disclosure.property.test.ts` with Properties 8 and 9 over observation-equal pairs (asserting observation equality first), the authorized-data companion examples, and the failing controls (test-local projection wrappers that leak `revealedRole`, the Mastermind seat, or another seat's `blackoutTarget`, each of which the property must reject).
    - **Depends on:** 6.4.
    - _Requirements: CON-PUB-07, CON-PUB-10, CON-PRIV-08, CON-PRIV-10, CON-TEST-04, CON-TEST-07_
    - **Owns:** `tests/contracts/non-disclosure.property.test.ts`.
    - **Verify:** `npx vitest run tests/contracts/non-disclosure.property.test.ts` passes, and each failing control is shown to fail inside the test.
    - **Done:** both properties pass for the real projection and fail for every leaking control.

  - [x] 6.7 String sentinel leak detector
    - Write `tests/helpers/leak.ts` and `tests/contracts/leak-detector.test.ts`: plant sentinels in pending text, persona and note strings carried by snapshot fixtures, account IDs, and reconnect tokens; assert none appears outside its permitted recipient and phase in any projection or event payload; failing control: a test-local wrapper that copies a sentinel into a public field is detected.
    - **Depends on:** 6.4.
    - _Requirements: CON-TEST-04, CON-TEST-07, CON-PUB-07, CON-EVT-01, CON-EVT-02_
    - **Owns:** `tests/helpers/leak.ts`, `tests/contracts/leak-detector.test.ts`.
    - **Verify:** `npx vitest run tests/contracts/leak-detector.test.ts` passes.
    - **Done:** no sentinel leaks, and the deliberate leak is caught.

  - [x] 6.8 Purity, gates, and reconnect
    - Write `tests/contracts/projection.property.test.ts` (Properties 10, 11, 12) and `tests/contracts/reconnect.test.ts` (CON-SNAP-03 for every phase in both modes).
    - **Depends on:** 6.4.
    - _Requirements: CON-SNAP-02, CON-SNAP-03, CON-SNAP-04, CON-PUB-01, CON-PUB-02, CON-PUB-03, CON-PUB-04, CON-PUB-08, CON-PRIV-01, CON-PRIV-09_
    - **Owns:** `tests/contracts/projection.property.test.ts`, `tests/contracts/reconnect.test.ts`.
    - **Verify:** both files pass.
    - **Done:** projections are pure, alias-free, gated, and reconnect-equivalent.

  - [x] 6.9 Sequence fixtures
    - Write `tests/helpers/sequences.ts` (the three 04 §8 sequences as client frames, snapshots, and expected per-recipient server messages built with the projection functions) and `tests/contracts/sequences.test.ts` (every frame validates; every server message passes its strict schema; the reconnect `state` is built from the snapshot alone).
    - **Depends on:** 4.1, 6.4.
    - _Requirements: CON-SEQ-01, CON-SEQ-02, CON-SEQ-03_
    - **Owns:** `tests/helpers/sequences.ts`, `tests/contracts/sequences.test.ts`.
    - **Verify:** `npx vitest run tests/contracts/sequences.test.ts` passes.
    - **Done:** the three sequences are valid, checked fixtures that later specs can import.

- [x] 7. Build the Brain and screening contracts
  - [x] 7.1 Brain contract
    - Create `src/server/agents/contract.ts` with the Brain types, `BrainFactory`, `BRAIN_METHODS`, `OPTIONAL_BRAIN_METHODS`, the eight decision schemas, `DECISION_JSON_SCHEMAS`, `BRAIN_FALLBACKS`, and `matchCandidateName`.
    - Write `tests/contracts/brain-contract.test.ts` (fallback literals, JSON Schema structure for each decision, type-level checks that optional methods are optional) and `tests/contracts/brain-schemas.property.test.ts` (Properties 15, 16).
    - **Depends on:** 2.5.
    - _Requirements: CON-MOD-04, CON-BRAIN-01, CON-BRAIN-02, CON-BRAIN-03, CON-BRAIN-04, CON-BRAIN-05_
    - **Owns:** `src/server/agents/contract.ts`, `tests/contracts/brain-contract.test.ts`, `tests/contracts/brain-schemas.property.test.ts`.
    - **Verify:** both files pass; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** the Brain contract matches 05 §§3–4 and its schemas are closed.

  - [x] 7.2 Scripted Brain, reference wrapper, and conformance suite
    - Write `tests/helpers/scripted-brain.ts` and `tests/helpers/brain-conformance.ts` (`referenceBrainWrapper`, `runBrainConformance`, and the failing-control wrappers) as in the design.
    - Write `tests/contracts/brain-conformance.test.ts`: no findings for the reference wrapper; specific findings for the identity wrapper (rejection not converted), a `statusVote`-dropping wrapper, an optional-method-adding wrapper, a signal-dropping wrapper, and a budget-altering wrapper; Property 20 for Brains.
    - **Depends on:** 7.1.
    - _Requirements: CON-BRAIN-06, CON-BRAIN-07, CON-MOD-05_
    - **Owns:** `tests/helpers/scripted-brain.ts`, `tests/helpers/brain-conformance.ts`, `tests/contracts/brain-conformance.test.ts`.
    - **Verify:** `npx vitest run tests/contracts/brain-conformance.test.ts` passes.
    - **Done:** the suite passes its compliant control and catches every defective control.

  - [x] 7.3 Screening contract
    - Add the Screening_Contract to `src/server/agents/contract.ts`: `ScreenInput`, `ScreenVerdict`, `Moderator`, `SCREEN_VERDICT_SCHEMA`, `SCREEN_VERDICT_JSON_SCHEMA`, `normalizeVerdict`, and `SCREENING_REASONS` with the exact strings.
    - Write `tests/contracts/screening-contract.test.ts` (reason literals, schema and JSON Schema structure, normalization examples with contrasts) and `tests/contracts/screening.property.test.ts` (Property 19).
    - **Depends on:** 7.1.
    - _Requirements: CON-SCR-01, CON-SCR-02, CON-SCR-03, CON-SCR-04, CON-SCR-06_
    - **Owns:** `src/server/agents/contract.ts`, `tests/contracts/screening-contract.test.ts`, `tests/contracts/screening.property.test.ts`.
    - **Verify:** both files pass; `npx tsc -p tsconfig.server.json --noEmit` exits 0; the contract file imports nothing but `zod` and `src/shared/` modules.
    - **Done:** `02-rules-engine` can type against `Moderator` with no dependency on `05-ai-and-narrator`.

  - [x] 7.4 Scripted Moderator and conformance suite
    - Write `tests/helpers/scripted-moderator.ts` (allow, block with reason, controlled delay, reject, hang until abort; call recording; `referenceModeratorWrapper`; `runModeratorConformance`; failing-control wrappers).
    - Write `tests/contracts/moderator-conformance.test.ts`: each scripted behavior, no findings for the reference wrapper, findings for the identity, signal-dropping, and budget-altering wrappers; Property 20 for Moderators.
    - **Depends on:** 7.3.
    - _Requirements: CON-SCR-05, CON-MOD-05_
    - **Owns:** `tests/helpers/scripted-moderator.ts`, `tests/contracts/moderator-conformance.test.ts`.
    - **Verify:** `npx vitest run tests/contracts/moderator-conformance.test.ts` passes.
    - **Done:** a mockable screener and its conformance suite are ready for `02` and `05`.

- [x] 8. Build the access contract
  - [x] 8.1 Access module
    - Create `src/shared/access.ts` with the types, strict schemas, endpoint paths, patterns and limits, ticket helpers, close codes with their client policy, intervals, and `Principal`, as in the design.
    - Write `tests/contracts/access.test.ts` (literals from 09; schema accepts and refuses; offset default 0 and refusal of −1, 1.5, and unsafe integers; ticket helper errors never echo the ticket) and `tests/contracts/access.property.test.ts` (Property 17).
    - **Depends on:** 2.1.
    - _Requirements: CON-MOD-03, CON-ACC-01, CON-ACC-02, CON-ACC-03, CON-ACC-04, CON-ACC-05, CON-ACC-06_
    - **Owns:** `src/shared/access.ts`, `tests/contracts/access.test.ts`, `tests/contracts/access.property.test.ts`.
    - **Verify:** both files pass; `npm run typecheck` exits 0.
    - **Done:** the shared account and admission contract matches 09 and creates no identity.

  - [x] 8.2 Identity fixtures and the bypass review
    - Write `tests/helpers/identity.ts` (test-only `Principal` and `AccountAccess` builders for approved, pending, denied, unverified, and owner accounts) and `tests/contracts/identity-fixtures.test.ts` (builders produce values that pass the access schemas; a contrast with a malformed user ID fails).
    - Review `src/` for CON-ACC-07: no module grants identity, approval, owner, or administrator role from an unverified source, and nothing under `src/` imports `tests/`. Record the result in the task report.
    - **Depends on:** 8.1.
    - _Requirements: CON-ACC-07, CON-MOD-05_
    - **Owns:** `tests/helpers/identity.ts`, `tests/contracts/identity-fixtures.test.ts`.
    - **Verify:** `npx vitest run tests/contracts/identity-fixtures.test.ts` passes; `npx vitest run tests/tooling/typecheck-boundaries.test.ts` passes (client and server configs still include no `tests/` file, and the client config includes nothing under `src/server/`).
    - **Done:** identity fixtures exist only in `tests/helpers/`, and the review finds no bypass.

- [x] 9. Checkpoint: contract gate
  - **Depends on:** 5, 6.1–6.9, 7.1–7.4, 8.1, 8.2.
  - **Requirements:** CON-TEST-05 (review that every contract test name cites IDs, every accepted case has a contrast, and no test asserts on source text), CON-TEST-06 (run offline with no credentials).
  - **Owns:** `.tmp/evidence/01-contracts-gate.md` only.
  - **Verify:** run `npm run typecheck`, `npm test`, and `npm run build`; record file and test counts; confirm `git status --porcelain build/` is empty and that the developer's `.env` metadata (size, modification time) is unchanged, without reading it.
  - **Done:** all three commands exit 0 with no skipped contract test. Ask the user if questions arise.

- [x] 10. Close the spec
  - [x] 10.1 Write the Completion_Record
    - Write `.kiro/specs/01-contracts/completion-record.md`: every requirement ID with one status, created and changed files, the checkpoint commands with exit codes and counts, the decisions CON-OD-01 to CON-OD-11 with their resolutions, D-09 as accepted, the steering change from task 1.1, and the handoffs to `02-rules-engine` (snapshot builder, `Moderator` and Brain doubles, sequence fixtures), `03-rooms-and-access` (Validator, access contract, lobby projection), `04-client-hud` (shared schemas and types), and `05-ai-and-narrator` (conformance suites for Q-01 and `wrapModerator`).
    - Mark any check not run, run before the last change, or failed as `pending` or `failed` with the reason and command.
    - **Depends on:** 9.
    - _Requirements: CON-EVID-01, CON-EVID-02, CON-EVID-03, CON-RES-06_
    - **Owns:** `.kiro/specs/01-contracts/completion-record.md`.
    - **Verify:** every requirement ID appears exactly once with one status; `npx vitest run tests/tooling/legacy-prefix.test.ts` still passes.
    - **Done:** the record exists, and every pending item names its reason and completing command.

## Notes

- Parent tasks are done when all sub-tasks are done. Checkpoints change no source files.
- Tasks 2.1–2.5 share `src/shared/protocol.ts`; 3.1–3.2 share `src/shared/schemas.ts`; 6.2–6.4 share `src/server/projection.ts`; 7.1 and 7.3 share `src/server/agents/contract.ts`. These run one at a time.
- Tasks 6.5–6.9 own disjoint test files and may run in parallel after 6.4. Task 6.1 may run in parallel with 3.1–4.2; tasks 7.1 and 8.1 may start after 2.5 and 2.1 respectively.
- Tasks 1.1 (steering), 9 (checkpoint), and 10.1 (spec document) are run by the orchestrator, not delegated.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2", "8.1"] },
    { "id": 3, "tasks": ["2.3", "8.2"] },
    { "id": 4, "tasks": ["2.4"] },
    { "id": 5, "tasks": ["2.5"] },
    { "id": 6, "tasks": ["3.1", "6.1", "7.1"] },
    { "id": 7, "tasks": ["3.2", "4.1", "7.2", "7.3"] },
    { "id": 8, "tasks": ["4.2", "6.2", "7.4"] },
    { "id": 9, "tasks": ["5"] },
    { "id": 10, "tasks": ["6.3"] },
    { "id": 11, "tasks": ["6.4"] },
    { "id": 12, "tasks": ["6.5", "6.6", "6.7", "6.8", "6.9"] },
    { "id": 13, "tasks": ["9"] },
    { "id": 14, "tasks": ["10.1"] }
  ]
}
```
