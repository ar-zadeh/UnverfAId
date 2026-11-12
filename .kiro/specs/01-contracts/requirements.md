# Requirements Document

## Introduction

This spec defines the version-one contracts that every later spec consumes:
the wire types and constants, game settings defaults and limits, strict
validation of every client message, public and private state projections with
their phase gating, the inert reserved fields, server-to-client message shapes,
the AI `Brain` interface and decision schemas, the Narrator screening interface,
and the shared account and
socket-admission types. It ends with behavioral contract tests and shared test
fixtures that `02-rules-engine`, `03-rooms-and-access`, `04-client-hud`, and
`05-ai-and-narrator` reuse.

The product brief is in `build/`. Inputs for this spec:

- `build/04-protocol-and-state.md` (all sections) — wire fields, validation,
  projections, supporting types, shared helpers, sequences.
- `build/03-game-rules.md` sections 1, 2.1–2.3, 2.5 (constants only), 7.3,
  9, 13–14 (visibility facts only), 16 (wire-visible rules), 17, 18 (error and
  notice strings the contract names), and 19 (constants listed in 04 §7).
- `build/05-ai-players-and-prompts.md` sections 1, 3, 4, 7 (persona shape), 13
  (wrapper completeness), and 14 (only as the reference behavior for fixtures).
- `build/09-accounts-hosting-and-deployment.md` sections "Accounts and owner
  approval" (endpoint and type contract), "Connection tickets and WebSocket
  admission", "Liveness and close codes", and "Capacity and admission"
  (constants only).
- `build/06-narrator-screening-and-icebreaker.md` sections 1, 3 (screening
  input only), and 4 (verdict format and failure reasons) for the screening
  interface.
- `build/10-test-suite.md` section "Protocol, text, and secrecy".
- `build/11-decisions-and-release-gates.md` D-09, Q-01, Q-18, and the contract gate.

This spec delivers contracts, pure helpers, projections, and tests. It does not
implement the rules engine, rooms, sockets, accounts, providers, prompts, or UI.

Requirement IDs use the form `CON-<AREA>-<NN>`. Each acceptance criterion begins
with its stable ID in bold. The foundation rules from `00-foundation` still
apply: `src/shared/` uses no Node or DOM globals and imports nothing from
`src/server/`, `src/client/`, or `tests/`; server relative imports end in `.js`;
tests run offline and use only loopback sockets; identity fixtures live only in
`tests/helpers/`.

## Glossary

- **Protocol_Module**: `src/shared/protocol.ts`, the single source of wire types, constants, defaults, limits, and shared pure helpers.
- **Schema_Module**: `src/shared/schemas.ts`, the Zod schemas for every wire type in both directions.
- **Validator**: `src/server/validation.ts`, which turns one raw incoming frame into a routed client message or a refusal.
- **Projection_Module**: `src/server/projection.ts`, the pure functions that build `PublicState`, `PrivateState`, lobby messages, and privacy-sensitive event payloads from a Table_Snapshot.
- **Table_Snapshot**: the plain, serializable description of one room's authoritative game data that the engine (`02-rules-engine`) hands to the Projection_Module. It includes hidden facts (roles, kinds, picks, marks) that projections must filter.
- **Lobby_Snapshot**: the plain description of one room's lobby membership, including account IDs and reconnect tokens, that the room layer (`03-rooms-and-access`) hands to the Projection_Module.
- **Recipient**: one human room member identified by the public player ID of their seat (`humanId`), or a room member with no seat.
- **Seatless_Member**: a room member who has no seat in the running game.
- **Client_Message**: a message the browser sends (`create`, `join`, `config`, `start`, `say`, `accuse`, `vote`, `status_vote`, `blackout`, `gesture`, `challenge`, `grant`, `again`, `end_game`, `ping`).
- **Server_Message**: a message the server sends (`welcome`, `lobby`, `state`, `reveal`, `gesture`, `blackout_signal`, `narration`, `notice`, `accusations`, `votes`, `game_over`, `error`, `pong`).
- **Reserved_Field**: an optional input field that is validated for shape and then discarded before routing: `say.pointAt` and `gesture.targetSeat`. Also `Reveal.pointAt`, which is always `null`.
- **Seat**: an integer from 0 to 15 inclusive. **Nullable_Seat**: a Seat or `null`.
- **Brain_Contract**: `src/server/agents/contract.ts`, the `Brain` interface, its context and result types, the decision schemas, and the fallback values. The same file holds the Screening_Contract.
- **Access_Module**: `src/shared/access.ts`, the account, approval, ticket, socket-subprotocol, and close-code contract shared by server and client.
- **Contract_Fixtures**: deterministic test helpers under `tests/helpers/` that build Table_Snapshots, Lobby_Snapshots, scripted Brains, and identities for this and later specs.
- **Visibility_Matrix**: the table, per field and per phase, of what each recipient may see, as specified in `build/04-protocol-and-state.md` sections 4–5 and `build/03-game-rules.md` section 17.
- **Authorized_Observation**: the set of facts a recipient is entitled to receive at a given phase under the Visibility_Matrix. For the public it is every public field's permitted value at that phase (including approved status reports, eliminations, `eliminatedBy`, revealed results, and, at `game_over`, the final disclosure). For a human recipient R it is the public observation plus R's own private fields: R's seat and role; for an Infiltrator, `partnerCount`, `isMastermind`, and during `blackout` the partner seats, Mastermind seat, and shared signals; for an Examiner, R's own examination results; and R's own marks, ballot, picks, pending text, challenge hand, and grant choice in their phases. It is defined independently of the Projection_Module so that privacy tests do not use the code under test as their oracle.
- **Screening_Contract**: the part of `src/server/agents/contract.ts` that defines the Narrator screening interface (`Moderator.screen`), its input, its verdict, and its failure reasons, so that `02-rules-engine` can depend on a mockable screener without `05-ai-and-narrator`.
- **Mode**: the value of `GameConfig.infiltratorSide`: `'ai'` (AI in disguise) or `'humans'` (humans in disguise).
- **Test_Suite**: the Vitest tests under `tests/`, run by `npm test`.
- **Completion_Record**: the verification note `.kiro/specs/01-contracts/completion-record.md`, written when this spec closes.

## Requirements

### Requirement 1: Contract modules and boundaries (CON-MOD)

**User Story:** As a developer of a later spec, I want one owned location for each contract, so that server and client code consume the same reviewed definitions.

#### Acceptance Criteria

1. **CON-MOD-01** THE Project SHALL define every wire type, constant, default, limit, and shared helper named in `build/04-protocol-and-state.md` sections 6 and 7 in the Protocol_Module, and SHALL export each by the name given there.
2. **CON-MOD-02** THE Schema_Module SHALL define one strict Zod schema for every Client_Message, every Server_Message, and every supporting type in `build/04-protocol-and-state.md` section 6, and each schema SHALL be type-compatible with the matching Protocol_Module type, so that a change to either fails `npm run typecheck` until both agree.
3. **CON-MOD-03** THE Protocol_Module, the Schema_Module, and the Access_Module SHALL import nothing from `src/server/`, `src/client/`, `tests/`, or Node.js built-in modules, SHALL read no environment variable, and SHALL hold no module-level mutable state.
4. **CON-MOD-04** THE Validator, the Projection_Module, and the Brain_Contract SHALL be server modules: the Server_Config SHALL include them, the Client_Config SHALL not, and no module under `src/client/` SHALL import them.
5. **CON-MOD-05** THE Project SHALL keep test-only identities, scripted Brains and Moderators, reference wrappers, conformance suites, and snapshot builders in `tests/helpers/`, and no module under `src/` SHALL import them.

### Requirement 2: Wire types and constants (CON-TYPE)

**User Story:** As a client or server developer, I want the exact wire shapes and constants from the protocol, so that both sides agree on every field.

#### Acceptance Criteria

1. **CON-TYPE-01** THE Protocol_Module SHALL define the `ClientMessage` and `ServerMessage` unions as discriminated unions on the string field `t`, with exactly the members and fields listed in `build/04-protocol-and-state.md` sections 2 and 3.
2. **CON-TYPE-02** THE Protocol_Module SHALL define `Phase` as exactly `lobby`, `intro`, `blackout`, `lights_on`, `day_status_vote`, `day_discussion`, `day_accuse`, `day_trial`, `day_vote`, `day_result`, `game_over`; `Role` as `infiltrator`, `hunter`, `guardian`, `examiner`; `Team` as `infiltrator`, `hunter`; `InfiltratorSide` as `ai`, `humans`; `NarrationKind` as `info`, `death`, `vote`, `lights_on`, `blackout`, `win`, `phase`; and notice levels as `info`, `warn`, `error`. Each SHALL also be exported as a read-only array in the listed order.
3. **CON-TYPE-03** THE Protocol_Module SHALL define `PublicState`, `PublicPlayer`, `PrivateState`, and every supporting interface in `build/04-protocol-and-state.md` section 6 with the listed field names and types, where `PublicPlayer.revealedRole` has type `Role | null` and `PublicPlayer.eliminatedBy` has type `'blackout' | 'vote' | null`.
4. **CON-TYPE-04** THE Protocol_Module SHALL export the constants `MIN_PLAYERS = 4`, `MAX_PLAYERS = 16`, `AI_SUGGESTION_ROUNDS = 3`, `STATUS_REPORT_LIMIT = 2`, `CHALLENGE_CALL_SECONDS = 6`, `CHALLENGE_GRANT_SECONDS = 6`, and `SESSION_REPLACED_CLOSE_CODE = 4001`.
5. **CON-TYPE-05** THE Protocol_Module SHALL export the 16 codenames, the 16 name-marker colours with their `MARKER_NAMES` words, and the 6 skin tones from `build/03-game-rules.md` section 2.5, in the listed order, as read-only arrays.
6. **CON-TYPE-06** THE Protocol_Module SHALL export the room-code pattern `/^[A-Z]{4}$/`, the room-code generation alphabet `ABCDEFGHJKLMNPQRSTUVWXYZ`, and the refusal strings `Invalid message.`, `Malformed message`, and `Join a room first.` exactly as written in `build/04-protocol-and-state.md` section 2.
7. **CON-TYPE-07** THE `Gesture.kind` type SHALL include `point`, `thumbs_up`, and `thumbs_down`, and THE client `gesture` input type SHALL accept only `thumbs_up` and `thumbs_down`.

### Requirement 3: Game settings defaults and limits (CON-CFG)

**User Story:** As a host, I want the same settings defaults and limits on every screen and on the server, so that the lobby shows what the server will enforce.

#### Acceptance Criteria

1. **CON-CFG-01** THE Protocol_Module SHALL export `DEFAULT_CONFIG` with exactly the 17 `GameConfig` fields and default values in `build/03-game-rules.md` section 2.1 (`infiltratorSide: 'ai'`, `humanCount: 4`, `aiCount: 2`, `turnSeconds: 30`, `discussionRounds: 1`, `accuseSeconds: 25`, `voteSeconds: 30`, `blackoutRoundSeconds: 15`, `blackoutRounds: 2`, `maxMessageChars: 240`, `enableGuardian: true`, `enableExaminer: true`, `startWithDay: true`, `icebreaker: true`, `challenges: true`, `challengeSeconds: 30`, `aiModels: []`).
2. **CON-CFG-02** THE Protocol_Module SHALL export `CONFIG_LIMITS` with the minimum and maximum for every numeric `GameConfig` field in `build/03-game-rules.md` section 2.1, the per-mode `humanCount` ranges (`'ai'`: 3 to 15; `'humans'`: 1 to 7), and the `aiModels` limits (at most 12 entries, each at most 80 characters).
3. **CON-CFG-03** WHEN any code reads `DEFAULT_CONFIG` or `CONFIG_LIMITS`, THE Protocol_Module SHALL return values that the caller cannot change for later callers (frozen objects and arrays, or a fresh copy per call).
4. **CON-CFG-04** THE `DEFAULT_CONFIG` value SHALL pass the Schema_Module `GameConfig` schema, and every default numeric value SHALL lie within its `CONFIG_LIMITS` range.

### Requirement 4: Shared rule and wording helpers (CON-HELP)

**User Story:** As a server or client developer, I want the shared helpers to produce the exact values and wording in the brief, so that both sides describe the table the same way.

#### Acceptance Criteria

1. **CON-HELP-01** THE `validateTable(humanCount, aiCount, side, startWithDay)` helper SHALL return the first failing check's message, worded exactly as in `build/03-game-rules.md` section 2.3 and checked in the listed order, or `null` when every check passes, where Hunters are the humans and Infiltrators the AI in mode `'ai'`, and the reverse in mode `'humans'`.
2. **CON-HELP-02** THE `suggestedAiCount(humanCount, side)` helper SHALL return `floor(humanCount / 3)` in mode `'ai'` and `humanCount × 3` in mode `'humans'`, clamped to the range 1 to `min(12, 16 − humanCount)`.
3. **CON-HELP-03** THE `fitAiModels(picks, count, fallback)` helper SHALL return a new array and SHALL not modify `picks`. WHEN `picks` is empty and `fallback` is `null` or the empty string, THE helper SHALL return `[]` whatever `count` is. Otherwise it SHALL return exactly `max(0, count)` entries: the first `count` picks, followed (when picks run out) by repeats of the last pick, or by repeats of `fallback` when `picks` is empty.
4. **CON-HELP-04** THE `blackoutRoundCount(config)` helper SHALL return `AI_SUGGESTION_ROUNDS + 1` (4) in mode `'ai'` and `config.blackoutRounds` in mode `'humans'`.
5. **CON-HELP-05** THE `teamOf(role)` helper SHALL return `'infiltrator'` for the `infiltrator` role and `'hunter'` for the other three roles; THE `kindOfTeam(team, side)` helper SHALL return the mode's kind (`'ai'` or `'humans'`) for the Infiltrator team and the other kind for the Hunter team; THE `winningKind(winner, side)` helper SHALL return `'machines'` when the winning team's kind is `'ai'` and `'humans'` otherwise.
6. **CON-HELP-06** THE wording helpers SHALL produce: `sideLabel` → `the AI` / `the humans`; `roleTitle` → `Infiltrator`, `Hunter`, `Guardian`, `Examiner`; `roleLabel(role, side)` → the role's kind word (`Human` or `AI`) alone for a plain `hunter`, and followed by a space and the role title otherwise (for example `Human`, `AI`, `Human Guardian`, `AI Examiner`, `AI Infiltrator`, `Human Infiltrator`); `roleWithArticle` → `an` before a label that starts with `AI` and `a` otherwise.
7. **CON-HELP-07** THE `describeLook(look)` helper SHALL return `the player with a {word} name marker`, using the `MARKER_NAMES` word when `look.color` is one of the 16 marker colours (case-insensitive) and `colorName(look.color)` otherwise; THE `colorName(hex)` helper SHALL return a non-empty lowercase colour word for every valid `#rrggbb` or `#rgb` value and a defined neutral word for any other input, without throwing.
8. **CON-HELP-08** EVERY Protocol_Module helper SHALL be pure: its result SHALL depend only on its arguments, it SHALL not modify its arguments, and it SHALL not read the clock, `Math.random`, or any global state.

### Requirement 5: Message text cleaning (CON-TEXT)

**User Story:** As a player, I want every message cleaned the same way, so that nobody can be identified by punctuation style.

#### Acceptance Criteria

1. **CON-TEXT-01** THE `stripPunctuation(text)` helper SHALL replace each `…` with `...`; delete the apostrophe and its look-alikes `'`, `‘`, `’`, `ʼ`, `` ` ``, `´`; replace every other character in the Unicode categories `P`, `Sm`, and `Sc`, and the character `^`, with a space, except the full stop `.`; and collapse each run of U+0020 spaces to one space.
2. **CON-TEXT-02** THE `stripPunctuation` helper SHALL keep letters (including accented letters), digits, emoji, full stops, and line breaks, SHALL pass lone surrogate code units through unchanged, and SHALL not trim leading or trailing spaces, so that a client can apply it while the player types.
3. **CON-TEXT-03** THE `cleanMessage(text, max)` helper SHALL, in this order: (a) delete the control characters U+0000–U+0008, U+000B–U+001F, and U+007F, and delete every lone surrogate (a UTF-16 code unit in U+D800–U+DFFF that is not half of a valid pair); (b) apply `stripPunctuation`; (c) replace every run of whitespace with one space; (d) trim; (e) keep at most the first `max` Unicode code points; (f) trim again, so that a cut that ends on a space leaves no trailing space. For example, `cleanMessage('hello world', 6)` SHALL return `hello`.
4. **CON-TEXT-04** THE `cleanMessage` helper SHALL be idempotent: for any text and any integer `max ≥ 0`, `cleanMessage(cleanMessage(text, max), max)` SHALL equal `cleanMessage(text, max)`, and the output SHALL contain no lone surrogate.
5. **CON-TEXT-05** WHEN `max` is not a non-negative integer, THE `cleanMessage` helper SHALL throw a `RangeError` and return no text.
6. **CON-TEXT-06** THE cut in CON-TEXT-03(e) SHALL count Unicode code points, so it never splits a surrogate pair; it SHALL NOT be required to keep a multi-code-point grapheme (for example an emoji with a skin-tone modifier, a flag, or a zero-width-joiner sequence) whole, and a cut inside such a grapheme SHALL leave only complete code points.

### Requirement 6: Client message validation (CON-VAL)

**User Story:** As the server, I want every incoming frame validated strictly before routing, so that malformed or hostile input cannot reach game or room logic.

#### Acceptance Criteria

1. **CON-VAL-01** THE Validator SHALL expose `parseClientMessage(raw)` that takes one raw text frame and returns either `{ ok: true, message }` with a routed Client_Message or `{ ok: false, error }` where `error` is the Server_Message `{ t: 'error', message }`.
2. **CON-VAL-02** IF the raw frame is not valid JSON, THEN THE Validator SHALL return the error message `Malformed message`.
3. **CON-VAL-03** IF the frame is valid JSON but is not an object accepted by exactly one Client_Message schema (including `null`, arrays, numbers, strings, a missing or unknown `t`, a wrong field type, or a missing required field), THEN THE Validator SHALL return the error message `Invalid message.`.
4. **CON-VAL-04** THE Client_Message schemas SHALL be strict: IF a message object or any nested object (including `config`) contains a key that the schema does not list, including `__proto__`, `constructor`, or `prototype`, THEN THE Validator SHALL return `Invalid message.`.
5. **CON-VAL-05** THE Validator SHALL accept a `seat` field only when it is an integer from 0 to 15, and a Nullable_Seat field only when it is such an integer or `null`; fractional numbers, negative numbers, numbers above 15, numeric strings, and booleans SHALL be refused.
6. **CON-VAL-06** THE Validator SHALL apply the field rules in `build/04-protocol-and-state.md` section 2: `name` a string of at most 100 UTF-16 code units; `playerId` an RFC 9562 UUID string; `reconnectToken` a string of at most 128 code units; `roomCode` trimmed and upper-cased before it is matched against `/^[A-Z]{4}$/`; `say.text` a string of at most 4000 code units; `auto` a boolean; `accused`, `raised` booleans; `gesture.kind` exactly `thumbs_up` or `thumbs_down`.
7. **CON-VAL-07** THE `config` message SHALL accept a strict partial `GameConfig`: each present numeric field a finite number (fractional and out-of-range finite values accepted, because `sanitizeConfig` in `02-rules-engine` rounds and clamps them), each boolean field a boolean, `infiltratorSide` exactly `'ai'` or `'humans'`, and `aiModels` an array of at most 12 strings of at most 80 code units each.
8. **CON-VAL-08** THE `start`, `again`, `end_game`, and `ping` messages SHALL accept no field other than `t`.
9. **CON-VAL-09** WHEN the Validator accepts a `join` message, THE routed message SHALL carry the normalized room code (trimmed and upper-cased), not the raw value.
10. **CON-VAL-10** THE Validator SHALL never throw for any input string, SHALL return a new message object that shares no object with the parsed input, and SHALL keep no state between calls, so that a refused frame cannot change any later result.
11. **CON-VAL-11** WHEN the Validator accepts a message, THE routed message SHALL equal the input message with Reserved_Fields removed and the room code normalized, and nothing else changed.

### Requirement 7: Reserved inert fields (CON-RES)

**User Story:** As a product owner, I want the documented reserved fields accepted but inert, so that older or future clients do not break while daytime pointing stays out of the game (D-09).

#### Acceptance Criteria

1. **CON-RES-01** WHEN a `say` message carries `pointAt` with a Nullable_Seat value, THE Validator SHALL accept the message and SHALL remove `pointAt` from the routed message.
2. **CON-RES-02** WHEN a `gesture` message carries `targetSeat` with a Nullable_Seat value, THE Validator SHALL accept the message and SHALL remove `targetSeat` from the routed message.
3. **CON-RES-03** IF a Reserved_Field holds a value that is not a Nullable_Seat, THEN THE Validator SHALL return `Invalid message.`.
4. **CON-RES-04** THE Projection_Module and every event builder SHALL set `Reveal.pointAt` to `null` and every daytime `Gesture.targetSeat` to `null`, whatever value the Table_Snapshot or caller supplies.
5. **CON-RES-05** WHEN two otherwise identical messages differ only in a Reserved_Field, THE Validator SHALL route identical messages.
6. **CON-RES-06** THE Project SHALL record decision D-09 (reserved wire fields stay inert; undocumented keys still fail validation) as accepted in this spec's design.

### Requirement 8: Server message shapes (CON-SRV)

**User Story:** As a client developer, I want every server message to have a strict, checkable shape, so that a leaked or misspelled field is caught before release.

#### Acceptance Criteria

1. **CON-SRV-01** THE Schema_Module SHALL provide a strict schema for every Server_Message listed in `build/04-protocol-and-state.md` section 3, with the fields and recipients' payload types listed there, and IF a Server_Message object contains a key the schema does not list, THEN the schema SHALL reject it.
2. **CON-SRV-02** THE `error` and `notice` schemas SHALL require a non-empty `message` or `text` string, and THE `notice` schema SHALL require `level` to be `info`, `warn`, or `error`.
3. **CON-SRV-03** THE `reveal` schema SHALL require `pointAt` to be `null`, SHALL require `text` to be `null` when `blocked` or `passed` is true, and SHALL accept `challengeTo` only as an optional Seat.
4. **CON-SRV-04** THE `lobby` schema SHALL accept `LobbyPlayer` entries with exactly `id`, `name`, `isHost`, and `connected`, so that a lobby payload that contains an account ID, reconnect token, or any other extra key fails the schema.
5. **CON-SRV-05** THE `game_over` and `PublicState.finalPlayers` schemas SHALL accept `FinalReveal` entries with exactly `seat`, `codename`, `role`, `isAI`, and `alive`.

### Requirement 9: Public state projection (CON-PUB)

**User Story:** As a player, I want public state to carry only what everyone may know at the current phase, so that hidden kinds, roles, and picks never reach any browser early.

#### Acceptance Criteria

1. **CON-PUB-01** THE Projection_Module SHALL expose `projectPublicState(snapshot, serverNow)` that returns a new `PublicState` containing exactly the fields in `build/04-protocol-and-state.md` section 4, and the result SHALL pass the strict `PublicState` schema.
2. **CON-PUB-02** WHILE the phase is not `game_over`, THE public projection SHALL set `winner` to `null`, SHALL set `revealedRole` to `null` for every player (including eliminated players), SHALL set `finalPlayers` to `[]`, and SHALL contain no field or value that discloses a player's role or kind, even when the snapshot already records a decided winner.
3. **CON-PUB-03** WHEN the phase is `game_over`, THE public projection SHALL disclose, in the same `PublicState`, the `winner`, each player's `revealedRole`, and one `FinalReveal` per seat in seat order with role, kind (`isAI`), and survival; this final disclosure SHALL appear in every later `game_over` projection, including a reconnect snapshot, and SHALL disappear when the room returns to `lobby`.
4. **CON-PUB-04** THE public projection SHALL apply the phase gates of `build/04-protocol-and-state.md` section 4: `statusVote` only in `day_status_vote`; `icebreaker`, `challenge`, and `challengesUsed` only in `day_discussion`; `currentSpeakerSeat`, `turnEndsAt`, `upcomingSpeakers`, `lastReveal`, and `reviewing` only in `day_discussion` and `day_trial`; `voteCandidateSeat` and `handsUp` only in `day_vote`; `hands` only in `day_vote` and `day_result`; `accusationsRevealed` only in `day_accuse`; `suspects` only in `day_accuse` (after the reveal), `day_trial`, `day_vote`, and `day_result`; `accusationResult` only in `day_discussion`, `day_accuse`, `day_trial`, `day_vote`, `day_result`, and `game_over`; `voteResult` only in `day_result` and `game_over`; `blackoutRound` 0 outside `blackout`. Outside its phases a gated field SHALL hold its empty value (`null`, `[]`, `false`, or `0`).
5. **CON-PUB-05** WHILE the phase is `day_discussion` and a challenge is in its `call` stage, THE public projection SHALL publish `challenge.hands` as `[]`; WHEN the challenge enters the `grant` stage, THE projection SHALL publish the raised hands in ascending seat order.
6. **CON-PUB-06** WHILE the phase is `day_accuse` and the accusation clock has not run out, THE public projection SHALL publish no player's marks, and `accusationResult` SHALL be `null`.
7. **CON-PUB-07** THE public projection SHALL never disclose, in any phase, the Mastermind's seat, Infiltrator partners, blackout picks or signals, Guardian or Examiner targets, examination results, the holder's grant choice, early or call-stage challenge hands, accusation marks before their reveal, ballots before their window closes, a speaker's unrevealed text, AI notes or personas, account IDs, or reconnect tokens. This requirement concerns disclosure by the projection; it does not require that these facts be impossible to deduce from public gameplay such as eliminations, approved status reports, or vote records.
8. **CON-PUB-08** THE public projection SHALL list `players` in seat order and SHALL list `statusVote.hands`, `challengesUsed`, `suspects`, and every `HandCount.voters` array in ascending seat order.
9. **CON-PUB-09** THE public projection SHALL be identical for every recipient: it SHALL take no recipient argument, and two calls with equal snapshots and equal `serverNow` SHALL return deep-equal results.
10. **CON-PUB-10** WHEN two snapshots have identical public Authorized_Observations at their (equal) phase, THE public projection SHALL return deep-equal results for both, whatever their other hidden fields hold.
11. **CON-PUB-11** WHEN a game is aborted (`end_game`) and the room returns to `lobby` without a winner, THE projections SHALL disclose no role, kind, or winner, and no `game_over` message SHALL be built.

### Requirement 10: Private state projection (CON-PRIV)

**User Story:** As a player, I want my private state to hold exactly my own permitted knowledge, so that I learn nothing about another seat's secrets.

#### Acceptance Criteria

1. **CON-PRIV-01** THE Projection_Module SHALL expose `projectPrivateState(snapshot, humanId)` that returns a new `PrivateState` with exactly the fields in `build/04-protocol-and-state.md` section 5, and the result SHALL pass the strict `PrivateState` schema.
2. **CON-PRIV-02** IF `humanId` has no seat in the snapshot, THEN THE private projection SHALL return the empty private state: `yourSeat: null`, `role: null`, `partnerCount: 0`, `isMastermind: false`, `submitted: false`, `sentText: null`, `yourVote: null`, `statusVoteRaised: false`, `blackoutTarget: null`, `blackoutMastermindSeat: null`, `challengeRaised: false`, `challengeChoice: null`, `canAct: false`, and every array empty.
3. **CON-PRIV-03** THE private projection SHALL fill `blackoutPartners`, `blackoutMastermindSeat`, and `blackoutSignals` only WHILE the phase is `blackout` and only for a recipient whose role is `infiltrator`; `blackoutPartners` SHALL list the other living Infiltrators' seats in ascending order.
4. **CON-PRIV-04** THE private projection SHALL set `partnerCount` to the number of other living Infiltrators for an Infiltrator recipient in every phase, and to 0 for every other role.
5. **CON-PRIV-05** THE private projection SHALL set `isMastermind` true only for the Infiltrator recipient who is the current Mastermind, and SHALL give `examinations` only to the Examiner recipient, with every recorded result.
6. **CON-PRIV-06** THE private projection SHALL fill `submitted` and `sentText` only WHILE the recipient is the current speaker of an open turn, `yourAccusations` (ascending) only in `day_accuse`, `statusVoteRaised` only in `day_status_vote`, `yourVote` only in `day_vote` and `day_result`, `challengeChoice` only for the holder during the `grant` stage, and `blackoutTarget` only in `blackout`.
7. **CON-PRIV-07** THE private projection SHALL set `canAct` true only WHEN the recipient is alive AND the phase is `day_discussion`, `day_accuse`, `day_trial`, `day_vote`, or `day_status_vote` (while its window is open), or the phase is `blackout` and the recipient's role is not `hunter`.
8. **CON-PRIV-08** THE private projection for one recipient SHALL not disclose any value that only another seat may know (that seat's role or kind when the recipient is not authorized to know it, marks, ballots, picks other than shared blackout signals, shield or examine target, examination results, unrevealed text, challenge hand, grant choice), in either Mode and in every phase. Values the recipient is authorized to observe (its partner count, its own examinations, the shared blackout partners, Mastermind seat and signals for an Infiltrator during `blackout`, and all public data) SHALL still be disclosed.
9. **CON-PRIV-09** THE private projection SHALL depend only on the snapshot and `humanId`: two recipients SHALL receive separate objects that share no nested object, and the projection for one recipient SHALL not change when the projection for another is built or modified.
10. **CON-PRIV-10** WHEN two snapshots have identical private Authorized_Observations for recipient R at their (equal) phase, THE private projection for R SHALL return deep-equal results for both, whatever other seats' private fields hold.

### Requirement 11: Lobby and event payloads (CON-EVT)

**User Story:** As a player, I want lobby updates and game events to carry only their documented content, so that credentials and private picks reach only their owners.

#### Acceptance Criteria

1. **CON-EVT-01** THE Projection_Module SHALL expose `projectLobby(lobbySnapshot, recipientId)` that returns a `lobby` Server_Message with players in join order, `youAreHost` true only for the host recipient, and no account ID or reconnect token anywhere in the payload.
2. **CON-EVT-02** THE Projection_Module SHALL expose `buildWelcome(lobbySnapshot, memberId)` that returns `{ t: 'welcome', playerId, roomCode, reconnectToken }` for the member whose id is `memberId` only (the room code comes from the lobby snapshot), and SHALL throw a `RangeError` when no member has that id.
3. **CON-EVT-03** THE Projection_Module SHALL expose `buildReveal(input)` that returns a `reveal` Server_Message with `pointAt: null`, and `text: null` whenever the message was blocked or nothing was sent.
4. **CON-EVT-04** THE Projection_Module SHALL expose `buildDayGesture(input)` that accepts only `thumbs_up` or `thumbs_down` and returns a `gesture` Server_Message whose `targetSeat` is `null`.
5. **CON-EVT-05** THE Projection_Module SHALL expose `blackoutSignalRecipients(snapshot, fromSeat)` that returns the `humanId`s of the other living human Infiltrators, in seat order, and an empty list outside the `blackout` phase or when the sender is not an Infiltrator.
6. **CON-EVT-06** THE Projection_Module SHALL expose `buildGameOver(snapshot)` that returns the `game_over` Server_Message only WHEN the snapshot's phase is `game_over` and a winner is set, and SHALL throw a `RangeError` otherwise; its `winner` and `players` SHALL equal the `winner` and `finalPlayers` of the `game_over` public projection of the same snapshot.
7. **CON-EVT-07** THE disclosure order at game end SHALL be: while the engine has decided a winner but the phase is not yet `game_over` (for example during `lights_on` or `day_result`), nothing about the winner, roles, or kinds is published; WHEN the phase becomes `game_over`, the `state` messages carry the final disclosure (CON-PUB-03); the `game_over` event is sent after the game-over announcement (`build/04-protocol-and-state.md` section 3). `02-rules-engine` SHALL send events in this order; this spec provides the gates and builders that make an earlier disclosure impossible through projections.

### Requirement 12: Snapshots, reconnects, and aliasing (CON-SNAP)

**User Story:** As a reconnecting player, I want the snapshot I receive to equal what I would have seen had I stayed, so that a reconnect neither loses nor leaks information.

#### Acceptance Criteria

1. **CON-SNAP-01** THE Protocol_Module SHALL define the `TableSnapshot` and `LobbySnapshot` input types consumed by the Projection_Module, as serializable data with no functions, class instances, or shared references required.
2. **CON-SNAP-02** THE Projection_Module SHALL not modify its inputs, and IF a caller modifies a snapshot or any nested value after a projection is built, THEN the projection already returned SHALL not change.
3. **CON-SNAP-03** WHEN a recipient reconnects, THE `state` message built for that recipient from the current snapshot SHALL equal, field for field, the `state` message a continuously connected recipient with the same seat would receive at the same moment.
4. **CON-SNAP-04** THE projections SHALL be deterministic: the same snapshot, recipient, and `serverNow` SHALL always produce deep-equal output, and the output SHALL survive `JSON.parse(JSON.stringify(x))` unchanged.

### Requirement 13: Sequence contract fixtures (CON-SEQ)

**User Story:** As an integrator, I want the protocol's typical sequences encoded as checked fixtures, so that rooms, engine, and client tests start from frames that are known to be valid.

#### Acceptance Criteria

1. **CON-SEQ-01** THE Contract_Fixtures SHALL encode the three sequences in `build/04-protocol-and-state.md` section 8 (create and fill a lobby; start and a speaking turn; reconnect after a dropped connection) as ordered lists of client frames and expected server messages per recipient.
2. **CON-SEQ-02** EVERY client frame in those fixtures SHALL be accepted by the Validator, and EVERY server message in them SHALL pass its strict Server_Message schema.
3. **CON-SEQ-03** THE reconnect sequence fixture SHALL show that the reconnecting recipient's `state` is built from the snapshot alone (CON-SNAP-03), independent of the incremental messages that recipient missed.

### Requirement 14: AI Brain contract (CON-BRAIN)

**User Story:** As the developer of the rules engine and the AI providers, I want one typed Brain interface with strict decision schemas and defined fallbacks, so that the engine, providers, mocks, and capacity wrapper agree on every call.

#### Acceptance Criteria

1. **CON-BRAIN-01** THE Brain_Contract SHALL define the `Brain` interface with required methods `speak`, `accuse`, `vote`, `blackoutSignal`, and `choose`, and optional methods `statusVote`, `react`, `challenge`, and `grant`, each taking a context object and a time budget in milliseconds and returning a promise of the result type in `build/05-ai-players-and-prompts.md` section 3.
2. **CON-BRAIN-02** THE Brain_Contract SHALL define the base context (`transcript`, `living`, `allies`, `day`, `signal`), every method-specific context field in `build/05-ai-players-and-prompts.md` section 3, the brain identity (`seat`, `codename`, `role`, `persona`), the persona shape (`vibe`, `style`, `typing` with the habits in section 7), the table description (`playerCount`, `aiCount`, `humanCount`, `infiltratorSide`, `hasGuardian`, `hasExaminer`), and the `BrainFactory` signature `(identity, config, table, model) => Brain`.
3. **CON-BRAIN-03** THE Brain_Contract SHALL define the eight decision schemas in `build/05-ai-players-and-prompts.md` section 4 (`speak_turn`, `vote`, `blackout_target`, `accusations`, `status_vote`, `day_reaction`, `challenge_request`, `challenge_grant`) as strict Zod objects with every field required, and SHALL derive from each a JSON Schema with `additionalProperties: false` and every property listed in `required`.
4. **CON-BRAIN-04** THE Brain_Contract SHALL export the fallback result for every method: `speak` → `{ text: null }`, `accuse` → `[]`, `vote` → `null`, `statusVote` → `false`, `blackoutSignal` → `{ target: null }`, `choose` → `null`, `react` → `null`, `challenge` → `false`, `grant` → `null`.
5. **CON-BRAIN-05** THE Brain_Contract SHALL export `matchCandidateName(name, candidates)` that returns the candidate whose codename equals the trimmed name case-insensitively, and `null` for any other input, including partial matches, empty strings, and non-string values.
6. **CON-BRAIN-06** THE Contract_Fixtures SHALL provide (a) a scripted Brain that implements all nine methods, returns scripted results or scripted rejections, and records every call with its context, budget, and signal; (b) a compliant reference wrapper `(factory) => factory` that forwards every method with its context, budget, and abort signal, returns the inner result, keeps each optional method present exactly when the inner Brain has it, and returns the CON-BRAIN-04 fallback when the inner method rejects; and (c) a reusable conformance suite `runBrainConformance(wrapper)` that returns a list of findings after checking those four behaviors for all nine methods against inner Brains with and without the optional methods.
7. **CON-BRAIN-07** THE conformance suite SHALL return no findings for the compliant reference wrapper (passing control) and SHALL return at least one specific finding for each failing control: the identity wrapper `(f) => f` (a rejection propagates instead of the fallback), a wrapper that drops `statusVote`, a wrapper that adds an optional method the inner Brain lacks, a wrapper that does not propagate the abort signal, and a wrapper that alters the budget. `05-ai-and-narrator` SHALL run the same suite against its capacity wrapper for Q-01.

### Requirement 15: Narrator screening contract (CON-SCR)

**User Story:** As the developer of the rules engine, I want a typed, mockable screening interface with defined verdicts and failure reasons, so that I can build and test turn reveals before any Narrator provider exists.

#### Acceptance Criteria

1. **CON-SCR-01** THE Screening_Contract SHALL define the `Moderator` interface with one method `screen(input, budgetMs)` that returns a promise of a `ScreenVerdict`, where `input` holds the cleaned `message`, the `speaker` codename, the `living` codenames, an optional `icebreaker` question, and the abort `signal` (`build/06-narrator-screening-and-icebreaker.md` sections 1 and 3).
2. **CON-SCR-02** THE Screening_Contract SHALL define `ScreenVerdict` as `{ allowed: true }` or `{ allowed: false; reason: string }` with a non-empty `reason`, and the strict decision schema `screen_verdict` (`{ allowed: boolean, reason: string }`, closed, both fields required) with its derived JSON Schema.
3. **CON-SCR-03** THE Screening_Contract SHALL export `normalizeVerdict(decision)` that turns a validated `screen_verdict` into a `ScreenVerdict`: an allowed decision drops its reason; a blocked decision with an empty or whitespace-only reason gets `That breaks the rules of the table.`.
4. **CON-SCR-04** THE Screening_Contract SHALL export the exact system strike reasons from `build/03-game-rules.md` section 18 and `build/06-narrator-screening-and-icebreaker.md` section 4 as constants: unverified before the deadline (used for errors, timeouts, invalid verdicts, and refusals), Narrator busy (capacity full), empty-reason block, screening unavailable, nobody watching, and replaced by a newer message.
5. **CON-SCR-05** THE Contract_Fixtures SHALL provide a scripted Moderator for `02-rules-engine` tests that can allow, block with a reason, resolve after a controlled delay, reject, or never settle until its signal aborts, and that records every call; and a compliant reference wrapper plus `runModeratorConformance(wrapper)`, which returns no findings for the reference wrapper and findings for an identity wrapper (rejection propagates instead of the unverified strike), a wrapper that drops the signal, and a wrapper that alters the budget.
6. **CON-SCR-06** THE Screening_Contract SHALL not depend on any provider, prompt, or capacity module, so that `02-rules-engine` compiles and tests against it before `05-ai-and-narrator` exists.

### Requirement 16: Account and socket-admission contract (CON-ACC)

**User Story:** As the developer of accounts, rooms, and the browser connection, I want shared account types and admission constants, so that the server and browser agree on approval states, tickets, and close codes.

#### Acceptance Criteria

1. **CON-ACC-01** THE Access_Module SHALL define `AccessStatus` (`approved`, `pending`, `denied`, `unverified`), `AccountAccess` (`userId`, `sessionId`, `email: string | null`, `status`, `isOwner`, `requested`, `notified`), `AccessRequest` (`userId`, `name`, `email`, `status`, `requestedAt` as an ISO 8601 string), `AccessDecision` (`approved`, `denied`), and the response shapes `{ ticket }`, `{ requests, nextOffset: number | null }`, and `{ ok: true }` from `build/09-accounts-hosting-and-deployment.md`.
2. **CON-ACC-02** THE Access_Module SHALL export strict Zod schemas for those shapes and for the request bodies: the decision body `{ decision }` with no other key, and the review-list offset as a non-negative safe integer that defaults to 0.
3. **CON-ACC-03** THE Access_Module SHALL export the endpoint paths under `/api/auth` (`/session`, `/request-access`, `/socket-ticket`, `/requests`, `/requests/:userId`), the target user ID pattern `^user_[A-Za-z0-9_]{1,100}$`, and the 2 KiB JSON body limit.
4. **CON-ACC-04** THE Access_Module SHALL export the ticket format `^[A-Za-z0-9_-]{43}$`, the ticket lifetime of 20,000 ms, the WebSocket subprotocol `aah-game`, the ticket subprotocol prefix `ticket.`, and helpers that build the client subprotocol list `['aah-game', 'ticket.<ticket>']` and read a ticket back from an offered subprotocol list, returning `null` for any list that does not contain exactly one well-formed ticket entry and the `aah-game` entry.
5. **CON-ACC-05** THE Access_Module SHALL export the close codes 4001, 4003, 1008, 1009, 1012, 1013, and 1006 with their meanings and required client responses from `build/09-accounts-hosting-and-deployment.md` "Liveness and close codes", the 16,384-byte incoming frame limit, the 30 s protocol heartbeat interval, and the 20 s game ping interval.
6. **CON-ACC-06** THE Access_Module SHALL define the socket `Principal` type (`userId`, `sessionId`) that the room layer receives for an admitted socket, and SHALL contain no function that creates a Principal or decides approval.
7. **CON-ACC-07** THE Project SHALL contain no authentication or approval bypass: no code path under `src/` SHALL grant an account identity, an approval, or an owner or administrator role from an unverified source, such as an environment flag, a request header, a query parameter, a cookie value, a client-supplied user or player ID, or a hard-coded identity. This SHALL NOT prohibit identity established by verified session authentication or the owner role granted by the configured verified-owner policy (a verified primary email equal to `GAME_OWNER_EMAIL`), both specified in `build/09-accounts-hosting-and-deployment.md` and implemented in `03-rooms-and-access`. Test identities SHALL exist only in `tests/helpers/` and reach code under test only through test-supplied inputs, never through a production startup switch.

### Requirement 17: Contract test quality (CON-TEST)

**User Story:** As a reviewer, I want contract tests that would catch a wrong implementation, so that the contract gate means something.

#### Acceptance Criteria

1. **CON-TEST-01** THE Test_Suite SHALL exercise every Client_Message with at least one accepted example and contrasting refused examples for each of: unknown keys, missing required fields, wrong types, fractional, negative, and out-of-range seats, invalid enum values, over-length strings, non-object JSON, and non-JSON text.
2. **CON-TEST-02** THE Test_Suite SHALL include property tests (fast-check, at least 100 runs, tagged `// Feature: 01-contracts, Property <n>: <title>`) showing that the Validator never throws for arbitrary strings and JSON values, accepts every generated valid message, refuses every generated message with an added unknown key, and that Reserved_Fields never change the routed message.
3. **CON-TEST-03** THE Test_Suite SHALL check the Visibility_Matrix for every phase in both Modes and for every role (Infiltrator including Mastermind and non-Mastermind, plain Hunter, Guardian, Examiner, eliminated player, Seatless_Member), by inspecting the serialized public state and every recipient's serialized private state, including after a simulated reconnect, with expected values written as literals per row.
4. **CON-TEST-04** THE Test_Suite SHALL detect unauthorized disclosure in two complementary ways: (a) differential tests over pairs of snapshots with identical Authorized_Observations for the recipient that differ only in unauthorized data, asserting deep-equal projections; this is the method for typed values (roles, kinds, booleans, seats, enum values), where a sentinel cannot be planted; and (b) a sentinel leak detector for string fields that can hold a unique value (unrevealed text, persona and note strings, account IDs, reconnect tokens), asserting that no sentinel appears in any projection or event payload outside its permitted recipient and phase.
5. **CON-TEST-05** EVERY test name SHALL cite the requirement IDs it covers; EVERY accepted case SHALL have a contrasting case that expects a different outcome; no test SHALL assert on source text; expected wording, counts, and colours SHALL be literals from the brief, not values computed by the code under test.
6. **CON-TEST-06** THE Test_Suite SHALL run offline with no credentials, no live provider, and no read of the developer's Project-root `.env`.
7. **CON-TEST-07** EACH privacy test method (differential pairs, sentinels, conformance suites) SHALL have a failing control: a deliberately leaking or defective variant built in the test (for example a projection wrapper that publishes `revealedRole` before `game_over`, or copies a sentinel into a public field) that the same assertion rejects, so that a vacuous oracle cannot pass. The pair generators SHALL also assert, through the independent Authorized_Observation function, that both snapshots of a pair really are observation-equal.

### Requirement 18: Completion evidence (CON-EVID)

**User Story:** As a project lead, I want this spec closed with recorded evidence, so that dependent specs start from verified contracts.

#### Acceptance Criteria

1. **CON-EVID-01** WHEN the spec closes, THE Completion_Record (`.kiro/specs/01-contracts/completion-record.md`) SHALL list every requirement ID in this document with exactly one status (`implemented` or `pending`), the files created or changed, and the results of `npm run typecheck`, `npm test` (file and test counts), and `npm run build`, each with its command line and exit code.
2. **CON-EVID-02** THE Completion_Record SHALL list each open decision in this document with its resolution and SHALL record any change to `.kiro/steering/` made by this spec.
3. **CON-EVID-03** IF a check was not run, was run before the last file change, or failed, THEN THE Completion_Record SHALL list it as `pending` or `failed` with the reason and the command that completes it.

## Decisions

Reviewed by the user on 2026-11-12. The structure was approved with the
corrections noted below; the resolutions are now requirements.

| ID | Question | Resolution | Affects |
| --- | --- | --- | --- |
| CON-OD-01 | Who owns the projection code? | Approved: this spec owns pure projection functions over a `TableSnapshot`; `02-rules-engine` builds the snapshot from its state and calls them. | CON-PUB, CON-PRIV, CON-SNAP |
| CON-OD-02 | Where do the server-to-client schemas live? | Approved: `src/shared/schemas.ts`, used as test oracles now and for inbound-frame validation in `04-client-hud` later. | CON-MOD-02, CON-SRV |
| CON-OD-03 | Where does the Brain contract live? | Approved: `src/server/agents/contract.ts` (server-only); `05-ai-and-narrator` builds providers, `MockBrain`, and wrappers on it. | CON-BRAIN |
| CON-OD-04 | Is the Narrator screening interface in this spec? | Changed by correction 6: yes, as an interface only (Screening_Contract, CON-SCR) with a scripted Moderator fixture, so `02-rules-engine` can mock screening without `05-ai-and-narrator`. Providers, prompts, and the capacity wrapper stay in `05`. | CON-SCR |
| CON-OD-05 | When are `blackoutTarget` and `yourVote` filled; who receives `blackout_signal`? | Approved: `blackoutTarget` only during `blackout`; `yourVote` only in `day_vote` and `day_result`; `blackout_signal` only to the other living human Infiltrators. | CON-PRIV-06, CON-EVT-05 |
| CON-OD-06 | Is `PublicPlayer.revealedRole` always present? | Approved: always present, `null` until `game_over`. | CON-TYPE-03, CON-PUB-02 |
| CON-OD-07 | How does `cleanMessage` cut text, and what about lone surrogates? | Changed by correction 1: cut by code points (never splitting a surrogate pair, not grapheme-preserving), trim again after the cut, delete lone surrogates in `cleanMessage`, pass them through in `stripPunctuation`. | CON-TEXT-02..04, CON-TEXT-06 |
| CON-OD-08 | Which UUIDs does `playerId` accept? | Approved: any RFC 9562 UUID (`z.uuid()`); the server issues v4. | CON-VAL-06 |
| CON-OD-09 | How are decision JSON Schemas produced? | Approved: derived with Zod 4's `z.toJSONSchema()` and checked by tests. | CON-BRAIN-03, CON-SCR-02 |
| CON-OD-10 | When does the steering point at the new spec? | Approved: when this spec's first implementation task starts, `structure.md` names `.kiro/specs/01-contracts/` as active and the foundation steering test accepts the current active spec. | Steering |
| CON-OD-11 | When are the winner and final roles published? | Changed by correction 6: only when the phase is `game_over`, together with `revealedRole` and `finalPlayers`, in the same `PublicState`; never during `lights_on` or `day_result` even if the engine has decided; the `game_over` event follows the announcement; an aborted game discloses nothing. | CON-PUB-02, 03, 11, CON-EVT-06, 07 |

Corrections applied from the review: text trimming after truncation and lone
surrogates (CON-TEXT-02..06); the model-fitting exception in Property 14
(CON-HELP-03); a compliant reference wrapper as the conformance passing control
(CON-BRAIN-06, 07; CON-SCR-05); privacy tests over observation-equal snapshot
pairs and sentinels for strings only (Authorized_Observation, CON-PUB-07, 10,
CON-PRIV-08, 10, CON-TEST-04, 07); bypass-only wording for authentication
(CON-ACC-07); a mockable screening contract and explicit game-end disclosure
timing (CON-SCR, CON-PUB-02, 03, 11, CON-EVT-07).

## Out of scope

- `sanitizeConfig`, `assignSeats`, tallies, win checks, speaking order, timers, and every phase transition (`02-rules-engine`).
- Room codes generation, name cleaning, host election, join and reconnect rules, frame-size enforcement, routing, accounts, tickets storage, Clerk, email, admission limits (`03-rooms-and-access`).
- Client networking, HUD, clocks, and any rendering (`04-client-hud`).
- Provider adapters, prompts, personalities, `MockBrain`, capacity wrappers, transcripts, Narrator providers and prompts, fixed narration templates, and the ice breaker (`05-ai-and-narrator`; narration templates may be built in `02-rules-engine`). This spec defines only the `Brain` and `Moderator` interfaces and their test doubles.
- Any change to `build/`, `package.json`, or `package-lock.json` (no new dependency is needed: Zod 4 and fast-check are installed).
