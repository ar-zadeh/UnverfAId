# 04 — Protocol and state

Define this version-one contract before implementing the browser and server.
It specifies the authenticated WebSocket transport, validated messages, state
projections, visibility rules, shared helpers, and event sequences for the new
game. [Game rules](03-game-rules.md) own legal actions and outcomes;
[accounts and hosting](09-accounts-hosting-and-deployment.md) own authentication
and socket admission. Wire fields and visibility are shared requirements rather
than private implementation details.

## Implement this domain in Kiro

Use `01-contracts` after `00-foundation`. Follow
[Kiro implementation](00-kiro-implementation.md), loading the relevant message
or projection section and its rulebook counterpart for each task. Establish
these contracts before parallel server/client work. Assign one owner to changes
in shared protocol and validation; dependent specs consume reviewed types.

Split implementation into message validation, public/private projection
fixtures, pure helpers, and sequence tests. Acceptance must exercise valid and
invalid payloads, unknown fields, numeric bounds, out-of-phase actions, wrong
actors, and hidden data at every phase. Test reconnect snapshots independently
from incremental messages. An error in private visibility must fail acceptance
even when the client UI chooses not to display the leaked value.

The optional `say.pointAt` and `gesture.targetSeat` fields are reserved and
inert in this version: validate their shape, then discard them before routing.
They do not enable daytime pointing. `Reveal.pointAt` is always `null`.

## Planned module responsibilities

Create these modules in the new project. The wire contract does not prescribe
private helper names or a pre-existing source layout.

| Planned module | Responsibility |
| --- | --- |
| `src/shared/protocol.ts` | Every wire type, config defaults and limits, shared helpers |
| `src/server/validation.ts` | Zod schema that every incoming message must pass |
| `src/server/runtime.ts` | Socket message routing (create, join, ping, everything else) |
| `src/server/room.ts` | Lobby messages and `welcome`/`lobby` sends |
| `src/server/game.ts` | In-game messages, `publicState()`, `privateStateFor()` |

---

## 1. Transport

Use the same transport contract in local development and the selected production
deployment. Authenticate and authorize a socket before exposing game actions.

- One WebSocket per browser tab, at path `/ws` on the game server (Vite proxies it in development).
- Every frame is one JSON object with a string discriminator `t`.
- The socket is authenticated before the game sees it (a single-use ticket in the WebSocket protocol header; see [09](09-accounts-hosting-and-deployment.md)). The game layer receives a `principal.userId` for every socket.
- The client sends `ping` every 20 s (`src/client/main.ts`); the server answers `pong` with its clock. `serverNow` in every state lets the client correct its countdowns.
- While the socket is down, the client keeps only a pending `create`/`join`; any gameplay message sent meanwhile is dropped, never replayed against a newer game state (`src/client/net.ts`).
- Close code **4001** (`SESSION_REPLACED_CLOSE_CODE`) means a newer tab took this seat; the old tab must not reconnect.

---

## 2. Client → server messages

All incoming messages are validated by `parseClientMessage` (`src/server/validation.ts`) with strict Zod objects (unknown keys are rejected). A failure answers `{ t: 'error', message: 'Invalid message.' }`; a frame that is not JSON answers `{ t: 'error', message: 'Malformed message' }`. Common field types: `seat` is an integer 0–15; `nullableSeat` is a seat or `null`.

| `t` | Fields (validation) | Who / when it is accepted | Effect |
| --- | --- | --- | --- |
| `create` | `name: string ≤ 100`, `playerId?: uuid` | anyone authenticated; admission limits apply | New room with a fresh code; the sender joins it as host. Leaves any room this socket was in. |
| `join` | `roomCode` (trimmed, upper-cased, `/^[A-Z]{4}$/`), `name ≤ 100`, `playerId?: uuid`, `reconnectToken?: string ≤ 128` | room exists; join rules in [03 §16](03-game-rules.md#16-lobby-host-and-connection-rules) | Joins as a new player, or reclaims a seat when `playerId` + `reconnectToken` + same account match. |
| `config` | `config`: strict partial `GameConfig` (numbers finite, booleans, `infiltratorSide` enum, `aiModels` ≤ 12 strings ≤ 80) | host, lobby only | `sanitizeConfig` merge + room rules, then a `lobby` broadcast. |
| `start` | none | host, lobby only; admission limits apply | Starts the game if the table is valid. |
| `say` | `text: string ≤ 4000`, `auto?: boolean`, `pointAt?: nullableSeat` (reserved; validated and discarded) | living speaker, own open turn, `day_discussion` or `day_trial` | Queues (or replaces) this turn's message. `auto: true` marks an auto-send draft. |
| `accuse` | `targetSeat: seat`, `accused: boolean` | living player, `day_accuse` before the deadline | Adds/removes one mark. Not yourself; target must be living. |
| `vote` | `targetSeat: nullableSeat` | living player, `day_vote` ask window (hands not up), not the accused being asked about | `targetSeat` = the current accused raises your hand; `null` lowers it. Earlier hands are final. |
| `status_vote` | `raised: boolean` | living player, `day_status_vote` window open | Raises/lowers your hand. |
| `blackout` | `targetSeat: nullableSeat` | living Infiltrator, Guardian or Examiner during `blackout` | Infiltrator: select (Mastermind) or suggest; Guardian: shield; Examiner: examine. |
| `gesture` | `kind: 'thumbs_up' \| 'thumbs_down'`, `targetSeat?: nullableSeat` (reserved; validated and discarded) | living player in `day_discussion`, `day_accuse`, `day_trial`, `day_vote` | Queued in the current 4 s gesture window. |
| `challenge` | `raised: boolean` | eligible player while a discussion message is typed or during the 6 s call | Raises/lowers a hidden challenge hand. |
| `grant` | `seat: nullableSeat` | the holder during the 6 s grant window | Gives the floor to a raised hand, or `null` keeps it. |
| `again` | none | host, after game over | Back to the lobby with the same settings. |
| `end_game` | none | host, during an unfinished game | Abort, no winner, back to the lobby. |
| `ping` | none | any admitted socket | `pong` reply. |

Routing (`src/server/runtime.ts`): `ping`, `create` and `join` are handled by the runtime. Every other message requires that the socket has joined a room and is that seat's current socket ("Join a room first." otherwise). `Room.handle` takes `config`, `start`, `again`, `end_game`; everything else goes to `Game.handle`, which ignores it when no game runs. Rejected game actions are dropped silently unless a notice is listed in [03 §18](03-game-rules.md#18-every-player-facing-server-message).

---

## 3. Server → client messages

Send these messages only to the recipients named below. The server owns their
content and event ordering.

| `t` | Fields | Sent to | When |
| --- | --- | --- | --- |
| `welcome` | `playerId`, `roomCode`, `reconnectToken` | the joining socket | Every successful create/join/reconnect. The client keeps all three to reclaim the seat later. |
| `lobby` | `roomCode`, `players: LobbyPlayer[]`, `config`, `youAreHost`, `llmMode: 'live' \| 'mock'`, `models: AiModelOption[]`, `phase?` | every room member (each gets its own `youAreHost`) | On join, disconnect, config change, return to lobby. `players` is in join order. `phase` is the game's phase or `'lobby'`. |
| `state` | `pub: PublicState`, `priv: PrivateState` | every room member (`pushState`) or one (`pushStateTo`) | Whenever anything visible changes. The client treats it as the source of truth. |
| `reveal` | `reveal: Reveal` | everyone | At the end of each speaking turn (after the verdict). |
| `gesture` | `gesture: Gesture` | everyone | When a 4 s gesture window closes, one per queued gesture, in seat order. |
| `blackout_signal` | `signal: BlackoutSignal` | the other human Infiltrators | Each time an Infiltrator picks during a blackout. |
| `narration` | `text`, `kind: NarrationKind` | everyone | Every Narrator announcement. |
| `notice` | `text`, `level: 'info' \| 'warn' \| 'error'` | one player (or everyone for "host ended the game") | Private information and feedback. |
| `accusations` | `result: AccusationResult` | everyone | When the accusation clock runs out. |
| `votes` | `result: VoteResult` | everyone | When the final vote ends. |
| `game_over` | `winner: Team`, `players: FinalReveal[]` | everyone | After the game-over announcement. |
| `error` | `message` | one socket | A refused request. |
| `pong` | `now` (server ms) | one socket | Reply to `ping`. |

`NarrationKind` is one of `info`, `death`, `vote`, `lights_on`, `blackout`, `win`, `phase`; the client uses it for styling and sounds. Which announcement uses which kind is listed in [06](06-narrator-screening-and-icebreaker.md).

**Saved games.** Each browser keeps the public part of the stream it receives (`state` reduced to `pub`, and `reveal`, `gesture`, `narration`, `accusations`, `votes`, `game_over` as received) in the shared, versioned `aah-replay` file format of [build/16](16-saved-games-and-replay.md) section 5. `priv`, `notice`, `blackout_signal`, `welcome`, `lobby`, `error` and `pong` are never kept. Nothing on the wire changes: no message, field or recipient is added for it.

---

## 4. `PublicState` (same for everyone)

Project authoritative game data into this public shape for every recipient.
A helper such as `Game.publicState()` can implement the projection. Never send
the internal game object directly and rely on the client to hide fields.

| Field | Type | Filled when |
| --- | --- | --- |
| `roomCode` | string | always |
| `phase` | `Phase` | always (`lobby`, `intro`, `blackout`, `lights_on`, `day_status_vote`, `day_discussion`, `day_accuse`, `day_trial`, `day_vote`, `day_result`, `game_over`) |
| `dayNumber` | number | always (0 before Day 1) |
| `statusReportsRemaining` | number | always (starts at 2, whether or not the host turned on `config.statusReports`; the allowance belongs to the game. With the setting off, no vote ever runs and the client shows no report count) |
| `statusVote` | `StatusVoteState \| null` | only in `day_status_vote`; `hands` is the live set of raised hands, sorted |
| `latestStatusReport` | `StatusReport \| null` | after the first approved report, for the rest of the game |
| `players` | `PublicPlayer[]` | always, in seat order |
| `phaseEndsAt` | ms timestamp or null | while a phase-level clock runs (intro, blackout, status vote, accusations, challenge windows, vote windows, results, linger) |
| `currentSpeakerSeat` | seat or null | during a speaking turn |
| `turnEndsAt` | ms or null | during a speaking turn |
| `upcomingSpeakers` | seat[] | during speaking phases: who still speaks after the current speaker (or after the challenge holder), across later discussion rounds; in the trial, the remaining accused |
| `discussionRound` | number | 0 during the ice breaker and the trial, then 1, 2, … |
| `blackoutRound` | number | the current blackout round, 0 otherwise |
| `icebreaker` | `{ question: string \| null } \| null` | only in `day_discussion` while the ice breaker runs (`question: null` while the Narrator is choosing) |
| `challenge` | `ChallengeState \| null` | only in `day_discussion` while a challenge runs |
| `challengesUsed` | seat[] | only in `day_discussion`: seats given the floor today |
| `lastReveal` | `Reveal \| null` | the latest revealed message; cleared at phase changes |
| `reviewing` | boolean | input has closed and the final timely submission awaits a verdict within the independent screening timeout; no further submissions are accepted |
| `voteCandidateSeat` | seat or null | only in `day_vote`: the accused being asked about |
| `hands` | `HandCount[]` | in `day_vote` and `day_result`: one entry per accused already asked about |
| `handsUp` | boolean | only in `day_vote`: the latest `hands` entry is on display |
| `suspects` | seat[] | from the accusation reveal until the end of the day |
| `accusationsRevealed` | boolean | only in `day_accuse`, after the clock ran out |
| `winner` | `Team \| null` | once decided |
| `finalPlayers` | `FinalReveal[]` | only in `game_over` |
| `accusationResult` | `AccusationResult \| null` | in the day phases with gestures, `day_result` and `game_over`, once tallied |
| `voteResult` | `VoteResult \| null` | in `day_result` and `game_over`, once tallied |
| `config` | `GameConfig` | always |
| `serverNow` | ms | always: the server clock when the state was built |

`PublicPlayer`: `seat`, `codename`, `look: { color, skin }`, `alive`, `revealedRole` (**only at game over**; eliminations never reveal it), `eliminatedBy: 'blackout' | 'vote' | null`.

---

## 5. `PrivateState` (one per human)

Project the authenticated recipient's allowed data into this shape using a
helper such as `Game.privateStateFor(humanId)`. A room member without a seat
receives all-empty values. Never reuse one human's private projection for another
socket or include private projections in shared broadcast caches.

| Field | Meaning and gating |
| --- | --- |
| `yourSeat` | your seat number |
| `role` | your role, always |
| `partnerCount` | Infiltrators: how many other Infiltrators are alive. Always known |
| `blackoutPartners` | Infiltrators, **only during a blackout**: the other living Infiltrators' seats |
| `examinations` | Examiner: every result so far (`{ seat, team, blackout }`) |
| `submitted` | your turn only: you have sent a message this turn |
| `sentText` | your turn only: the message you last sent, as the table will see it |
| `yourAccusations` | only in `day_accuse`: the seats you are marking, sorted |
| `yourVote` | the accused your hand is raised for today, or null |
| `statusVoteRaised` | only in `day_status_vote`: your hand is up |
| `blackoutTarget` | Infiltrator: your current pick; Guardian: who you shield; Examiner: who you examine |
| `isMastermind` | Infiltrators: you are the Mastermind |
| `blackoutMastermindSeat` | Infiltrators, **only during a blackout**: the Mastermind's seat |
| `blackoutSignals` | Infiltrators, **only during a blackout**: the others' latest picks |
| `challengeRaised` | your challenge hand is up and still counts |
| `challengeChoice` | holder only, during the grant window: your pick (seat or `'keep'`) |
| `canAct` | alive and the phase expects input from you: any day phase with gestures, the open status vote, or a blackout if your role is not plain `hunter` |

---

## 6. Supporting types

Define these serializable structures in the shared contract. Preserve their
field types and the phase-dependent gating described above.

```ts
interface Look { color: string; skin: string }                // colour = name marker, skin = skin tone
interface Reveal {
  seat: number; text: string | null;
  blocked: boolean;          // struck by the Narrator
  passed: boolean;           // nothing was sent
  pointAt: number | null;    // reserved field; always null in this version
  at: number;                // server ms
  challengeTo?: number;      // this message answers that seat's message
}
interface ChallengeState { stage: 'call' | 'grant' | 'speaking'; holderSeat: number; hands: number[]; challengerSeat: number | null; endsAt: number }
interface StatusVoteState { hands: number[]; eligible: number; required: number; resolved: boolean; approved: boolean | null }
interface StatusReport { day: number; hunters: number; infiltrators: number }
interface IcebreakerState { question: string | null }
interface HandCount { seat: number; voters: number[] }
interface VoteRecord { voterSeat: number; targetSeat: number | null }
interface VoteResult { votes: VoteRecord[]; eliminatedSeat: number | null; tie: boolean }
interface AccusationTally { seat: number; accusers: number[]; eligible: number; onTrial: boolean }
interface AccusationResult { tallies: AccusationTally[]; suspects: number[] }
interface FinalReveal { seat: number; codename: string; role: Role; isAI: boolean; alive: boolean }
interface LobbyPlayer { id: string; name: string; isHost: boolean; connected: boolean }
interface AiModelOption { id: string; label: string }          // provider-qualified configured model id
interface Gesture { fromSeat: number; kind: 'point' | 'thumbs_up' | 'thumbs_down'; targetSeat: number | null; at: number }
interface BlackoutSignal { fromSeat: number; targetSeat: number | null; at: number }
interface Examination { seat: number; team: Team; blackout: number }
type Role = 'infiltrator' | 'hunter' | 'guardian' | 'examiner';
type Team = 'infiltrator' | 'hunter';
type InfiltratorSide = 'ai' | 'humans';
```

By day, only `thumbs_up` and `thumbs_down` gestures are sent. The shared
`Gesture.kind` also includes `point` to represent Infiltrator blackout picks
within the private AI transcript; the client `gesture` input does not accept it.

---

## 7. Shared helpers and constants

All in `src/shared/protocol.ts`, used by both server and client:

| Name | Purpose |
| --- | --- |
| `MIN_PLAYERS = 4`, `MAX_PLAYERS = 16` | table size |
| `AI_SUGGESTION_ROUNDS = 3` | AI Infiltrator suggestion rounds |
| `STATUS_REPORT_LIMIT = 2` | status reports per game |
| `CHALLENGE_CALL_SECONDS = 6`, `CHALLENGE_GRANT_SECONDS = 6` | challenge windows |
| `SESSION_REPLACED_CLOSE_CODE = 4001` | replaced-tab close code |
| `DEFAULT_CONFIG`, `CONFIG_LIMITS` | settings ([03 §2.1](03-game-rules.md#21-settings-gameconfig)) |
| `stripPunctuation(text)` | delete apostrophes, turn every other punctuation/symbol except dots into a space |
| `normaliseTyping(text)` | `stripPunctuation(text).toLowerCase()`: what the table sees of typed text; the compose box applies it as you type ([build/19](19-lowercase-and-colloquial-ai.md)) |
| `cleanMessage(text, max)` | control chars out, `normaliseTyping` (punctuation out, then lowercase), collapse whitespace, trim, cut; every message is lowercase |
| `MARKER_NAMES` | the word for each of the 16 marker colours |
| `describeLook(look)` | "the player with a red name marker" |
| `colorName(hex)` | rough colour word for any hex (fallback for `describeLook`) |
| `fitAiModels(picks, count, fallback)` | cut or extend the model picks to the AI count |
| `blackoutRoundCount(config)` | 4 for AI Infiltrators, `blackoutRounds` for human Infiltrators |
| `sideLabel(side)` | "the AI" / "the humans" |
| `validateTable(h, a, side, startWithDay)` | the start rules ([03 §2.3](03-game-rules.md#23-which-tables-can-start)) |
| `suggestedAiCount(h, side)` | one Infiltrator per three Hunters |
| `teamOf(role)`, `kindOfTeam(team, side)` | role → team, team → kind (`'ai'` or `'humans'`) |
| `roleTitle(role)`, `roleLabel(role, side)`, `roleWithArticle(role, side)` | "Guardian"; "Human Guardian"; "a Human Guardian" |
| `winningKind(winner, side)` | `'machines'` or `'humans'` |

---

## 8. Typical sequences

Use these sequences as integration scenarios. They abbreviate payloads for
readability; validation and state tables above define the complete contract.

**Create and fill a lobby**

```
A → create {name}
A ← welcome {playerId, roomCode, reconnectToken}
A ← lobby {players:[A], youAreHost:true, models, llmMode, config}
B → join {roomCode, name}
B ← welcome …
A,B ← lobby {players:[A,B]}
A → config {aiCount: 3}
A,B ← lobby {config…}
A → start
```

**Start and a speaking turn**

```
all ← state {phase:'intro', …}        all ← narration {kind:'info'}      each ← notice (role)
… ice breaker announcement (Day 1 never holds the status vote, even with `config.statusReports` on) …
all ← state {phase:'day_discussion', currentSpeakerSeat: 2, turnEndsAt}
P2 → say {text}                       P2 ← notice "Sent. …"   P2 ← state {priv.submitted:true, sentText}
P2 → say {text2}                      P2 ← notice "Updated. …"
(turn clock runs out; verdict pending)  all ← state {reviewing:true}
all ← reveal {seat:2, text, blocked:false, passed:false}
all ← state {challenge:{stage:'call'…}}   (6 s)  …  next turn
```

**Reconnect after a dropped connection**

```
→ join {roomCode, name, playerId, reconnectToken}     (same account)
← welcome …   ← lobby …   ← state {pub, priv}         (the game resumes where it is)
```

Outdated gameplay requests the client queued during an outage are discarded rather than replayed (client side, [09](09-accounts-hosting-and-deployment.md)).
