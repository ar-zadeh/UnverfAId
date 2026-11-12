# Completion Record: 01-contracts

Written 2026-11-12 by the orchestrator after the contract gate (task 9). Every check below was run after the last
code or test change. The developer's real `.env` was present at the Project root and was never read: its size
(324 bytes) and modification time were identical before and after each run.

## Summary

The version-one contracts are implemented and verified: wire types and constants, game settings, shared helpers,
text cleaning, strict client and server schemas, the Validator, public/private/lobby/event projections with phase
gating and game-end disclosure, the Brain and Screening contracts with scripted doubles and conformance suites, the
access contract, and 34 contract test files. All 117 requirement IDs are `implemented`. No check is `pending` or
`failed`. Foundation items EX-01 (SIGTERM on Linux or macOS) and EX-03 (offline run) remain pending in
`.kiro/specs/00-foundation/completion-record.md` and are not part of this spec.

## Checks

Commands ran from the Project root on Windows (PowerShell 7, Node 24.14.1, npm 11.21.2).

| Check | Command | Exit | Result |
| --- | --- | --- | --- |
| Typecheck | `npm run typecheck` | 0 | shared, client, and server configs exit 0; `tsconfig.json` includes `tests/`, so `expectTypeOf` and `@ts-expect-error` checks are compiled |
| Tests | `npm test` | 0 | 79 files, 2132 passed, 0 failed, 0 skipped |
| Contract tests | `npx vitest run tests/contracts --reporter=json` | 0 | 34 files, 1558 passed, 0 skipped or pending, 0 test names without a `CON-` ID |
| Build | `npm run build` | 0 | output hashes unchanged from the foundation run (`index.html` 5B0295F957D8, `index-Btm0xB2y.js` 9920E4586A5F, `index-y-W-Lk1Z.css` B64B1760E3A9, first 12 hex digits) |
| Brief untouched | `git status --porcelain build/` | 0 | empty |
| Boundary | search of `src/` for imports of `tests/` | n/a | 0 matches |

Evidence: `.tmp/evidence/01-contracts-gate.md`, `con-gate-typecheck.txt`, `con-gate-test.txt`, `con-gate-build.txt`,
`con-contracts.json`, and one line per task in `.tmp/evidence/review-log.md`.

Test-strength controls run by the orchestrator, each followed by a restore and a clean rerun: six groups of
temporary mutations of `src/server/validation.ts` and `src/server/projection.ts` (reserved field kept, invalid objects
accepted, role or winner published early, call-stage challenge hands published, marks published before reveal, wrong
partner or Mastermind data, other speaker's text, lobby account ID, wrong welcome token, sender in signal recipients,
ungated `statusVote`, `icebreaker`, `voteResult`, `blackoutRound`). Every mutant was killed by at least one test.
A scratch type mutation (renamed field, optional `players`) made `tsc` fail, which shows the schema/type equality checks work.

## Requirement status

Each requirement has exactly one status. `implemented` means the behavior exists and the listed tests pass.

| ID | Status | Evidence |
| --- | --- | --- |
| CON-MOD-01 | implemented | `src/shared/protocol.ts`; `protocol-constants`, `config`, `helpers`, `text`, `protocol-types` tests |
| CON-MOD-02 | implemented | `src/shared/schemas.ts` Equal/Assert checks (`ClientSchemaTypeChecks`, `ServerSchemaTypeChecks`); `client-schemas`, `server-schemas` tests; scratch mutation control (renamed field fails tsc) |
| CON-MOD-03 | implemented | `protocol.ts`, `schemas.ts`, `access.ts` import only `zod` and `./protocol.js`; `npm run typecheck`; `tests/tooling/typecheck-boundaries.test.ts` |
| CON-MOD-04 | implemented | `src/server/validation.ts`, `projection.ts`, `agents/contract.ts`; client config excludes `src/server`; `typecheck-boundaries.test.ts` |
| CON-MOD-05 | implemented | all fixtures under `tests/helpers/`; search of `src/` finds no import of `tests/` |
| CON-TYPE-01 | implemented | `protocol-types.test.ts` (discriminants), `server-schemas.test.ts`, `client-schemas.test.ts` |
| CON-TYPE-02 | implemented | `protocol-constants.test.ts` |
| CON-TYPE-03 | implemented | `protocol-types.test.ts` |
| CON-TYPE-04 | implemented | `protocol-constants.test.ts` |
| CON-TYPE-05 | implemented | `protocol-constants.test.ts` |
| CON-TYPE-06 | implemented | `protocol-constants.test.ts` |
| CON-TYPE-07 | implemented | `protocol-types.test.ts`, `protocol-constants.test.ts` |
| CON-CFG-01 | implemented | `config.test.ts` |
| CON-CFG-02 | implemented | `config.test.ts` |
| CON-CFG-03 | implemented | `config.test.ts` (frozen, mutation throws) |
| CON-CFG-04 | implemented | `client-schemas.test.ts` (DEFAULT_CONFIG passes strict schema), `config.test.ts` (inside limits) |
| CON-HELP-01 | implemented | `helpers.test.ts`, `helpers.property.test.ts` |
| CON-HELP-02 | implemented | `helpers.test.ts`, `helpers.property.test.ts` |
| CON-HELP-03 | implemented | `helpers.test.ts`, `helpers.property.test.ts` |
| CON-HELP-04 | implemented | `helpers.test.ts`, `helpers.property.test.ts` |
| CON-HELP-05 | implemented | `helpers.test.ts`, `helpers.property.test.ts` |
| CON-HELP-06 | implemented | `helpers.test.ts`, `helpers.property.test.ts` |
| CON-HELP-07 | implemented | `helpers.test.ts`, `helpers.property.test.ts` |
| CON-HELP-08 | implemented | `helpers.test.ts`, `helpers.property.test.ts` |
| CON-TEXT-01 | implemented | `text.test.ts`, `text.property.test.ts` |
| CON-TEXT-02 | implemented | `text.test.ts`, `text.property.test.ts` |
| CON-TEXT-03 | implemented | `text.test.ts`, `text.property.test.ts` |
| CON-TEXT-04 | implemented | `text.test.ts`, `text.property.test.ts` |
| CON-TEXT-05 | implemented | `text.test.ts`, `text.property.test.ts` |
| CON-TEXT-06 | implemented | `text.test.ts`, `text.property.test.ts` |
| CON-VAL-01 | implemented | `validation.test.ts`, `validation.property.test.ts`, `client-schemas.test.ts` |
| CON-VAL-02 | implemented | `validation.test.ts`, `validation.property.test.ts`, `client-schemas.test.ts` |
| CON-VAL-03 | implemented | `validation.test.ts`, `validation.property.test.ts`, `client-schemas.test.ts` |
| CON-VAL-04 | implemented | `validation.test.ts`, `validation.property.test.ts`, `client-schemas.test.ts` |
| CON-VAL-05 | implemented | `validation.test.ts`, `validation.property.test.ts`, `client-schemas.test.ts` |
| CON-VAL-06 | implemented | `validation.test.ts`, `validation.property.test.ts`, `client-schemas.test.ts` |
| CON-VAL-07 | implemented | `validation.test.ts`, `validation.property.test.ts`, `client-schemas.test.ts` |
| CON-VAL-08 | implemented | `validation.test.ts`, `validation.property.test.ts`, `client-schemas.test.ts` |
| CON-VAL-09 | implemented | `validation.test.ts`, `validation.property.test.ts`, `client-schemas.test.ts` |
| CON-VAL-10 | implemented | `validation.test.ts`, `validation.property.test.ts`, `client-schemas.test.ts` |
| CON-VAL-11 | implemented | `validation.test.ts`, `validation.property.test.ts`, `client-schemas.test.ts` |
| CON-RES-01 | implemented | `reserved.test.ts`, `reserved.property.test.ts` (Property 4) |
| CON-RES-02 | implemented | `reserved.test.ts`, `reserved.property.test.ts` |
| CON-RES-03 | implemented | `reserved.test.ts`, `client-schemas.test.ts`, `reserved.property.test.ts` |
| CON-RES-04 | implemented | `public-projection.test.ts`, `events.test.ts` (dirty `pointAt` forced to null) |
| CON-RES-05 | implemented | `reserved.test.ts`, `reserved.property.test.ts` |
| CON-RES-06 | implemented | design.md "D-09 (accepted here)" |
| CON-SRV-01 | implemented | `server-schemas.test.ts` |
| CON-SRV-02 | implemented | `server-schemas.test.ts` |
| CON-SRV-03 | implemented | `server-schemas.test.ts`, `events.test.ts` |
| CON-SRV-04 | implemented | `server-schemas.test.ts`, `lobby.property.test.ts` |
| CON-SRV-05 | implemented | `server-schemas.test.ts` |
| CON-PUB-01 | implemented | `public-projection.test.ts`, `projection.property.test.ts` (Property 12) |
| CON-PUB-02 | implemented | `public-projection.test.ts`, `game-end.test.ts`, `projection.property.test.ts` (Property 11) |
| CON-PUB-03 | implemented | `game-end.test.ts`, `projection.property.test.ts` |
| CON-PUB-04 | implemented | `public-projection.test.ts`, `visibility-matrix.test.ts`, `projection.property.test.ts` |
| CON-PUB-05 | implemented | `public-projection.test.ts`, `visibility-matrix.test.ts` |
| CON-PUB-06 | implemented | `public-projection.test.ts`, `visibility-matrix.test.ts` |
| CON-PUB-07 | implemented | `public-projection.test.ts`, `leak-detector.test.ts`, `non-disclosure.property.test.ts` |
| CON-PUB-08 | implemented | `public-projection.test.ts`, `projection.property.test.ts` |
| CON-PUB-09 | implemented | `public-projection.test.ts` (arity 2, deep-equal repeats, no shared references) |
| CON-PUB-10 | implemented | `non-disclosure.property.test.ts` (Property 8) |
| CON-PUB-11 | implemented | `game-end.test.ts`, `projection.property.test.ts` |
| CON-PRIV-01 | implemented | `private-projection.test.ts`, `projection.property.test.ts` |
| CON-PRIV-02 | implemented | `protocol-types.test.ts`, `private-projection.test.ts`, `visibility-matrix.test.ts` |
| CON-PRIV-03 | implemented | `private-projection.test.ts`, `visibility-matrix.test.ts` |
| CON-PRIV-04 | implemented | `private-projection.test.ts`, `non-disclosure.property.test.ts` (companions) |
| CON-PRIV-05 | implemented | `private-projection.test.ts` |
| CON-PRIV-06 | implemented | `private-projection.test.ts`, `visibility-matrix.test.ts` |
| CON-PRIV-07 | implemented | `private-projection.test.ts`, `visibility-matrix.test.ts` |
| CON-PRIV-08 | implemented | `non-disclosure.property.test.ts`, `leak-detector.test.ts` |
| CON-PRIV-09 | implemented | `private-projection.test.ts`, `projection.property.test.ts` |
| CON-PRIV-10 | implemented | `non-disclosure.property.test.ts` (Property 9) |
| CON-EVT-01 | implemented | `events.test.ts`, `lobby.property.test.ts` (Property 18), `leak-detector.test.ts` |
| CON-EVT-02 | implemented | `events.test.ts`, `lobby.property.test.ts`, `leak-detector.test.ts` |
| CON-EVT-03 | implemented | `events.test.ts` |
| CON-EVT-04 | implemented | `events.test.ts` |
| CON-EVT-05 | implemented | `events.test.ts` |
| CON-EVT-06 | implemented | `events.test.ts`, `game-end.test.ts`, `projection.property.test.ts` |
| CON-EVT-07 | implemented | `game-end.test.ts` |
| CON-SNAP-01 | implemented | `protocol-types.test.ts` |
| CON-SNAP-02 | implemented | `projection.property.test.ts` (Property 10) |
| CON-SNAP-03 | implemented | `reconnect.test.ts`, `sequences.test.ts` |
| CON-SNAP-04 | implemented | `projection.property.test.ts` |
| CON-SEQ-01 | implemented | `tests/helpers/sequences.ts`, `sequences.test.ts` |
| CON-SEQ-02 | implemented | `sequences.test.ts` |
| CON-SEQ-03 | implemented | `sequences.test.ts`, `reconnect.test.ts` |
| CON-BRAIN-01 | implemented | `brain-contract.test.ts` |
| CON-BRAIN-02 | implemented | `brain-contract.test.ts` |
| CON-BRAIN-03 | implemented | `brain-contract.test.ts`, `brain-schemas.property.test.ts` (Property 15) |
| CON-BRAIN-04 | implemented | `brain-contract.test.ts` |
| CON-BRAIN-05 | implemented | `brain-schemas.property.test.ts` (Property 16), `brain-contract.test.ts` |
| CON-BRAIN-06 | implemented | `tests/helpers/scripted-brain.ts`, `brain-conformance.ts`; `brain-conformance.test.ts` |
| CON-BRAIN-07 | implemented | `brain-conformance.test.ts` (reference wrapper passes; 7 defective controls fail; Property 20) |
| CON-SCR-01 | implemented | `screening-contract.test.ts` |
| CON-SCR-02 | implemented | `screening-contract.test.ts`, `screening.property.test.ts` (Property 19) |
| CON-SCR-03 | implemented | `screening-contract.test.ts`, `screening.property.test.ts` |
| CON-SCR-04 | implemented | `screening-contract.test.ts` (six strings found verbatim in build/03 and build/06) |
| CON-SCR-05 | implemented | `tests/helpers/scripted-moderator.ts`; `moderator-conformance.test.ts` (Property 20) |
| CON-SCR-06 | implemented | `agents/contract.ts` imports only `zod` and `src/shared/protocol.js` |
| CON-ACC-01 | implemented | `access.test.ts` |
| CON-ACC-02 | implemented | `access.test.ts` (strict offset cases) |
| CON-ACC-03 | implemented | `access.test.ts` |
| CON-ACC-04 | implemented | `access.test.ts`, `access.property.test.ts` (Property 17) |
| CON-ACC-05 | implemented | `access.test.ts` |
| CON-ACC-06 | implemented | `access.test.ts` (pinned export list has no creator functions) |
| CON-ACC-07 | implemented | task 8.2 review and the close-out re-check of `src/` (no header, query, cookie, env or hard-coded identity grants); `identity-fixtures.test.ts`; fixtures only in `tests/helpers/identity.ts` |
| CON-TEST-01 | implemented | `validation.test.ts`, `client-schemas.test.ts` |
| CON-TEST-02 | implemented | `validation.property.test.ts`, `reserved.property.test.ts` |
| CON-TEST-03 | implemented | `visibility-matrix.test.ts` |
| CON-TEST-04 | implemented | `non-disclosure.property.test.ts` (differential), `leak-detector.test.ts` (sentinels) |
| CON-TEST-05 | implemented | gate review (`.tmp/evidence/01-contracts-gate.md`): all 1558 contract test names cite a CON- ID |
| CON-TEST-06 | implemented | gate: no network, process.env or `.env` use in `tests/contracts`; real `.env` metadata unchanged |
| CON-TEST-07 | implemented | failing controls in `non-disclosure.property`, `leak-detector`, `brain-conformance`, `moderator-conformance`, `observations`, `visibility-matrix` |
| CON-EVID-01 | implemented | this record |
| CON-EVID-02 | implemented | this record (decisions table and steering section) |
| CON-EVID-03 | implemented | this record (no pending or failed checks) |

## Files created or changed

Source (new):

- `src/shared/protocol.ts`: types, constants, defaults, limits, helpers, text cleaning, snapshot types
- `src/shared/schemas.ts`: strict client and server schemas with compile-time equality checks
- `src/shared/access.ts`: account, ticket, close-code, and `Principal` contract
- `src/server/validation.ts`: `parseClientMessage`
- `src/server/projection.ts`: `projectPublicState`, `projectPrivateState`, `projectLobby`, `buildWelcome`, `buildReveal`, `buildDayGesture`, `blackoutSignalRecipients`, `buildGameOver`
- `src/server/agents/contract.ts`: Brain contract and Screening_Contract

Test fixtures (new, `tests/helpers/`): `snapshots.ts`, `observations.ts`, `leak.ts`, `sequences.ts`, `scripted-brain.ts`,
`brain-conformance.ts`, `scripted-moderator.ts`, `identity.ts`.

Tests (new, `tests/contracts/`, 34 files): `protocol-constants`, `config`, `helpers`, `helpers.property`, `text`,
`text.property`, `protocol-types`, `client-schemas`, `server-schemas`, `validation`, `validation.property`, `reserved`,
`reserved.property`, `observations`, `public-projection`, `private-projection`, `events`, `game-end`, `lobby.property`,
`visibility-matrix`, `non-disclosure.property`, `leak-detector`, `projection.property`, `reconnect`, `sequences`,
`brain-contract`, `brain-schemas.property`, `brain-conformance`, `screening-contract`, `screening.property`,
`moderator-conformance`, `access`, `access.property`, `identity-fixtures`.

Changed: `.kiro/steering/structure.md` (active spec line), `tests/tooling/steering.test.ts` (active-spec check now
follows the folder named in `structure.md`; non-existent and missing-line contrasts added), and this spec's
`design.md` and `tasks.md`. `package.json`, `package-lock.json`, and `build/` did not change.

## Decisions

| ID | Resolution | Implemented in |
| --- | --- | --- |
| CON-OD-01 | Approved. Pure projections over `TableSnapshot` in `src/server/projection.ts`; the engine builds the snapshot. | `projection.ts` |
| CON-OD-02 | Approved. Server schemas live in `src/shared/schemas.ts`. | `schemas.ts` |
| CON-OD-03 | Approved. Brain contract in `src/server/agents/contract.ts`. | `contract.ts` |
| CON-OD-04 | Changed (correction 6). Screening interface, verdict schema, normalization, and strike reasons are in `contract.ts`; scripted Moderator in `tests/helpers/scripted-moderator.ts`. | `contract.ts`, `scripted-moderator.ts` |
| CON-OD-05 | Approved. `blackoutTarget` only in `blackout`; `yourVote` only in `day_vote` and `day_result`; `blackout_signal` to other living human Infiltrators. | `projection.ts` |
| CON-OD-06 | Approved. `revealedRole` always present, `null` until `game_over`. | `protocol.ts`, `projection.ts` |
| CON-OD-07 | Changed (correction 1). Code-point cut, second trim, lone surrogates deleted by `cleanMessage` and passed through by `stripPunctuation`. | `protocol.ts` |
| CON-OD-08 | Approved. `playerId` uses `z.uuid()`. | `schemas.ts` |
| CON-OD-09 | Approved. Decision JSON Schemas use `z.toJSONSchema()`. | `contract.ts` |
| CON-OD-10 | Approved. `structure.md` names `.kiro/specs/01-contracts/` as active. | steering |
| CON-OD-11 | Changed (correction 6). Winner, `revealedRole`, and `finalPlayers` appear only in `game_over`, together; aborted games disclose nothing. | `projection.ts` |
| D-09 | Accepted. Reserved fields are validated, then discarded; `Reveal.pointAt` and daytime `Gesture.targetSeat` are always `null`; undocumented keys still fail. | design.md, `validation.ts`, `projection.ts` |

## Steering change (CON-EVID-02)

Task 1.1 changed one line of `.kiro/steering/structure.md`: `Active spec: .kiro/specs/01-contracts/ (requirements.md, design.md, tasks.md).`
No other steering file changed. The steering test accepts any spec folder that exists with a `requirements.md`, so the
next spec only needs to change that line.

## Interpretations and deviations to know about

1. `buildWelcome(lobby, memberId)` takes the lobby snapshot and a member id (the room code comes from the lobby). The requirement and design were aligned with this signature before the commit. It throws `RangeError` for an unknown member.
2. `ReviewOffsetSchema` does not use `z.coerce`. `z.coerce.number()` turned `''`, `null`, and `'0x10'` into numbers. It now accepts `undefined`, safe non-negative integers, and canonical digit strings. Design updated.
3. Zod 4 `.max(n)` counts code points. String limits stated in UTF-16 code units use a `.length` refinement (`maxCodeUnits`).
4. `z.uuid()` accepts the nil and max UUIDs. Both are accepted by the schemas; tests record this.
5. `Reveal.pointAt` stays `number | null` in `protocol.ts` (brief §6), while the schema requires `null` (CON-SRV-03). The equality checks compare against `Wire*` types that narrow `pointAt` to `null` and check that each is assignable to the protocol type.
6. `cleanMessage` deletes lone surrogates before control characters, so a control character between two halves cannot create a surviving pair. Design updated.
7. Close code 1006 maps to the policy value `backoff`, but the brief requires BOTH steps: "Back off and reauthorize". The policy field holds one value, so the reauthorization step is not represented in `CLOSE_CODE_POLICY`. See the connection handoff below. 1012 maps to `reclaim`.
8. `AccessRequest.status` is `pending | approved | denied` (inferred from "Approval persistence"; the brief gives no list). `ticketSubprotocols` throws `Error('Invalid ticket format.')`; design error table updated.
9. `readTicketSubprotocol` requires exactly one `aah-game` entry and exactly one well-formed ticket entry.
10. `challengeChoice` and `challengeRaised` are gated to `day_discussion`. `submitted` and `sentText` follow "own open turn" with no phase check (own data only; the engine builds a turn only in speaking phases). An eliminated Infiltrator still receives blackout partner, Mastermind and signal data during `blackout`, because the current written contract (CON-PRIV-03) gates those fields by phase and role, not by survival. This is team knowledge, and the eliminated player still cannot act (`canAct` is false). See the engine handoff below.
11. `suspects` is not published in `game_over` (CON-PUB-04 lists `day_accuse` after reveal, `day_trial`, `day_vote`, `day_result`).
12. The Moderator conformance suite also checks that an invalid verdict (wrong shape, blocked without a reason) maps to the unverified strike. `05-ai-and-narrator`'s capacity wrapper must match.
13. `blackoutSignalRecipients` does not require a living sender: it returns the other living human Infiltrators for any Infiltrator seat in `blackout`, including an eliminated one. It is a recipient helper, not an authorization check. See the engine handoff below.
14. The `humans`-mode fixtures use tables that `validateTable` accepts (for example 3 humans and 5 AI), because 4 humans against 2 AI is refused.

## Handoffs

- `02-rules-engine`: build `TableSnapshot` from engine state and call the projections; use `tests/helpers/snapshots.ts` and `sequences.ts`, the scripted `Moderator` and `Brain` doubles, `validateTable`, `suggestedAiCount`, `fitAiModels`, `blackoutRoundCount`, `cleanMessage`, and `SCREENING_REASONS`. It owns `sanitizeConfig` (rounding and clamping), win checks, and sending events in the CON-EVT-07 order. **Explicit handoff (eliminated players):** `02-rules-engine` MUST reject every action from an eliminated player before dispatching anything, including a blackout pick and the resulting `blackout_signal` fan-out, even when a projection helper (`blackoutSignalRecipients`, `projectPrivateState`) would accept that seat. An eliminated Infiltrator keeps the team data it is shown, but it cannot act; the engine checks `alive` itself and never relies on the projection helpers to do so.
- `03-rooms-and-access`: use `parseClientMessage`, the access contract (`access.ts`), and `projectLobby`/`buildWelcome`. Owner policy must compare `GAME_OWNER_EMAIL` only with a verified primary email (CON-ACC-07). Frame-size limits and close codes are constants in `access.ts`. Foundation follow-up FU-01 (dev watcher on startup failure) belongs to the first spec that touches the dev scripts. **Explicit handoff (close code 1006):** the brief requires both steps for 1006, "back off and reauthorize". `CLOSE_CODE_POLICY[1006].client` is the single value `backoff`, so the connection implementation (`03-rooms-and-access` server side, `04-client-hud` client side) must back off AND fetch a fresh account status and ticket before reconnecting. It must not treat `backoff` alone as sufficient.
- `04-client-hud`: import the types and schemas from `src/shared/`. `ServerMessageSchema` validates inbound frames.
- `05-ai-and-narrator`: run `runBrainConformance` (Q-01) and `runModeratorConformance` against the capacity wrapper and `wrapModerator`; map failed, late, invalid, or refused screening to `SCREENING_REASONS.unverified`; build providers on `BrainFactory` and the decision JSON Schemas.

## Pending and failed checks (CON-EVID-03)

None for this spec. The foundation exceptions EX-01 (SIGTERM on Linux or macOS, completing command in the foundation record) and EX-03 (offline `npm test` run) are unchanged.
