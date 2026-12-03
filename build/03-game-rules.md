# 03 — Game rules and server requirements

Build the rules engine for **unverifAId**, a new multiplayer social
deduction game. This document defines table setup, roles, phase order, timing,
allowed actions, outcomes, information boundaries, and player-facing messages.
Quoted copy and protocol identifiers are product contracts. Module and helper
names describe the planned implementation; they do not require pre-existing
source files or a particular arrangement of private methods.

The server is the only authority. The client shows state and sends requests; every rule below is checked on the server, and a request that breaks one is silently dropped (or answered with a notice where stated).

## Implement this domain in Kiro

Use the `02-rules-engine` feature spec after `01-contracts` defines the wire
types and state projections. Follow the shared workflow in
[Kiro implementation](00-kiro-implementation.md). Give each task only the
relevant numbered sections below plus the matching part of
[protocol and state](04-protocol-and-state.md); keep this detailed rulebook out
of always-loaded steering.

| Task | Read for this task | Required result |
| --- | --- | --- |
| Configuration and pure rules | Sections 1–2, 11, 13–14 | Valid table bounds, role assignment, tallies, and winner calculation with seeded tests |
| Phase lifecycle | Sections 3–6, 15–17, 19 | A complete clock-driven game, abort handling, reconnect state, and private/public projections |
| Speech and reactions | Sections 7–10, 18–19 | Equal turn/reveal timing for humans and AI; screening, challenges, and batched gestures |
| Voting and blackout | Sections 5, 11–14, 17 | Majority report/accusation rules, plurality elimination, role powers, and hidden identities |
| Integration verification | Relevant checklist in [10](10-test-suite.md), plus [05](05-ai-players-and-prompts.md) and [06](06-narrator-screening-and-icebreaker.md) contracts | Both disguise modes work through the same server actions with mock AI and a scripted Narrator |

Translate these invariants into testable requirements before generating tasks:

- When a turn closes, the server shall reveal only its final screened message;
  neither early human submission nor fast model completion reveals it sooner.
- While a game is active, public state shall hide each player's kind and role;
  private state shall contain only the recipient's permitted knowledge.
- When a status vote fails, the server shall spend no report; when it passes,
  it shall spend exactly one and publish exact team counts without identities.
- When work completes after its phase or game ends, the server shall discard
  it and release any model-capacity reservation.

Use fake clocks and seeded randomness for automated acceptance. Preserve the
optional status vote (off by default; when the host turns it on, every morning
from Day 2 and never on Day 1), destination-day blackout numbering, and per-candidate vote
windows defined below; changing one is a product decision recorded in
[decisions and release gates](11-decisions-and-release-gates.md).

## Planned module responsibilities

These paths organize the new implementation. The observable rules remain the
acceptance contract if internal helpers are refactored.

| Planned module | Responsibility |
| --- | --- |
| `src/server/game.ts` | The phase state machine, timers, turn/reveal logic, AI orchestration, every in-game rule |
| `src/server/logic.ts` | Pure rules: config sanitising, seat assignment, tallies, win check, speaking order |
| `src/shared/protocol.ts` | Config defaults and limits, table validation, punctuation stripping, phase/role types |
| `src/server/room.ts` | Lobby rules: joining, host, config changes, starting, ending |
| `src/server/narration.ts` | Fixed Narrator announcements (quoted in full in [06](06-narrator-screening-and-icebreaker.md)) |
| `src/server/transcript.ts` | The game log the AI read (rendering rules in [05](05-ai-players-and-prompts.md)) |

---

## 1. The premise and the one hard rule

Humans and AI players sit at one table. **The two kinds of player are the two teams.** One whole kind is in disguise as the other kind; they are the **Infiltrators**. The other whole kind are the **Hunters**. There is never a mixed team, so every player knows that their own kind is their team.

`GameConfig.infiltratorSide` picks the mode:

| `infiltratorSide` | Infiltrators (in disguise) | Hunters | Every seat claims to be | Example |
| --- | --- | --- | --- | --- |
| `'ai'` (default) | every AI, pretending to be human | every human | human | 4 humans + 2 AI |
| `'humans'` | every human, pretending to be an AI | every AI | an AI | 1 human + 3 AI |

Rule invariants:

- A human Infiltrator exists only in `'humans'` mode; a human Hunter, Guardian or Examiner only in `'ai'` mode. AI Infiltrators exist only in `'ai'` mode. So a player's role fixes the mode, and role-specific text can rely on that.
- Roles: `infiltrator`, `hunter` (no power), `guardian` (Shield), `examiner` (Examine). Teams: `infiltrator` and `hunter`; `teamOf(role)` is `infiltrator` for the Infiltrator role and `hunter` for the other three.
- The table calls a role by the player's kind: `roleLabel(role, side)` gives "Human", "AI", "Human Guardian", "AI Examiner", "AI Infiltrator", "Human Infiltrator" and so on (`src/shared/protocol.ts`); `roleWithArticle` adds "a"/"an" ("an AI Infiltrator", "a Human").
- The game is told as **unverifAId**, humans and AI at one table, never as any other party game. Vocabulary: Infiltrators, Hunters, Guardian, Examiner, Mastermind, Erase, Blackout, Lights on, Vote out, Narrator. Add vocabulary tests that reject names from unrelated games in player-facing copy.

**Win conditions** (`src/server/logic.ts`): the Hunters win when no Infiltrator is left. The Infiltrators win when the living Infiltrators are equal to or more than the living Hunters (Guardian and Examiner count as Hunters). The check runs only after an elimination: after the lights come on and after the final vote.

---

## 2. Table setup

### 2.1 Settings (`GameConfig`)

Defaults are `DEFAULT_CONFIG` (`src/shared/protocol.ts`); limits are `CONFIG_LIMITS` (`src/shared/protocol.ts`). The host changes them in the lobby only.

| Field | Default | Min | Max | Meaning |
| --- | --- | --- | --- | --- |
| `infiltratorSide` | `'ai'` | | | Which kind is in disguise. |
| `humanCount` | 3 | 1 | 15 | Humans expected at the table, host included. Narrowed further per side (2.2). The default is the fewest humans AI in Disguise allows ([build/18](18-game-modes-and-lobby-name.md)). |
| `aiCount` | 1 | 1 | 12 | AI players. The default table is the smallest AI in Disguise table: 3 humans and 1 AI. |
| `turnSeconds` | 30 | 5 | 120 | Length of every speaking turn (discussion, ice breaker, trial defence). |
| `discussionRounds` | 1 | 1 | 3 | How many times every living player speaks per day. |
| `accuseSeconds` | 25 | 5 | 120 | Length of the accusation round. |
| `voteSeconds` | 30 | 5 | 120 | Input for the per-candidate vote window formula in section 13, not a hard cap on the full phase; also caps the morning status vote at 15 s. |
| `blackoutRoundSeconds` | 15 | 3 | 60 | Length of one blackout round. |
| `blackoutRounds` | 2 | 1 | 4 | Blackout rounds when the **humans** are the Infiltrators. AI Infiltrators always get 4 (section 14). |
| `maxMessageChars` | 240 | 40 | 600 | Longest message, after cleaning. |
| `enableGuardian` | true | | | One Hunter becomes the Guardian (needs at least 3 Hunters). |
| `enableExaminer` | true | | | One Hunter becomes the Examiner (needs at least 4 Hunters). |
| `startWithDay` | true | | | Open with Day 1. When false, open with a blackout. |
| `statusReports` | **false** | | | Offer the morning status vote (section 5). Off by default: every day goes from the lights straight to the discussion. Turned on, the vote is offered from Day 2; Day 1 never holds one. |
| `icebreaker` | true | | | Day 1 opens with the Narrator's ice breaker question. |
| `challenges` | true | | | Allow challenges after discussion messages. |
| `challengeSeconds` | 30 | 10 | 120 | Turn length for a challenge answer. |
| `aiModels` | `[]` | | 12 entries, 80 chars each | One lobby model id per AI. Empty in mock mode. |

### 2.2 How a config change is accepted

`sanitizeConfig(partial, base)` (`src/server/logic.ts`) merges the host's partial config into the current one:

1. `infiltratorSide` is taken if it is exactly `'ai'` or `'humans'`, else kept.
2. Every number is rounded and clamped to `CONFIG_LIMITS`; a missing or non-finite value keeps the base value. Booleans must be real booleans.
3. `humanCount` is then clamped per side: with `'ai'`, 3 to 15 (`MIN_PLAYERS - 1` to `MAX_PLAYERS - 1`); with `'humans'`, 1 to 7 (`floor((16 - 1) / 2)`). **A mode change starts at the new mode's minimum:** if `infiltratorSide` changed and the request carries no `humanCount`, the count becomes that side's minimum (3 for `'ai'`, 1 for `'humans'`) instead of the base value. A request that does carry `humanCount` keeps it (still clamped).
4. **Automatic AI count.** If the request does not set `aiCount` and either the side changed or `humanCount` changed, `aiCount` becomes `suggestedAiCount(humanCount, side)`: `floor(humans / 3)` with `'ai'`, `humans × 3` with `'humans'`, clamped to `[1, min(12, 16 − humans)]`.
5. `aiModels` keeps only strings, at most 12, each cut to 80 characters.

The room then applies more rules (`src/server/room.ts`):

- Only the host may change the config, and only while no game is running.
- If more humans are connected than the new side allows (more than 15, or more than 7 for `'humans'`), the whole change is ignored.
- If `humanCount` is now below the number of connected humans, it is raised to that number (and `aiCount` is re-suggested unless the host set it).
- `aiModels` is fitted to the models the lobby offers: one entry per AI. An unknown id keeps that AI's previous pick, or else the server's default model; extra AI repeat the last pick (`fitAiModels`, `src/shared/protocol.ts`). With no models offered (mock mode) it is `[]`.
- Every change re-broadcasts the lobby and, while the ice breaker is on, asks the question pool to have questions ready for the (possibly new) side.

`sanitizeConfig` does not check that the table is playable. The lobby can show an invalid table; **Start** refuses it.

### 2.3 Which tables can start

`validateTable(humanCount, aiCount, side, startWithDay)` (`src/shared/protocol.ts`) returns the first problem, worded exactly as below, or null:

| Check | Message |
| --- | --- |
| `aiCount < 1` | "Add at least one AI player." |
| `humanCount < 1` | "At least one human has to be at the table." |
| total < 4 | "Need at least 4 players (humans + AI)." |
| total > 16 | "At most 16 players fit at the table." |
| Hunters ≤ Infiltrators, side `'ai'` | "Humans must outnumber the AI, or the machines win before anyone types a word." |
| Hunters ≤ Infiltrators, side `'humans'` | "The AI must outnumber the humans, or the humans win before anyone types a word." |
| blackout-first and Hunters = Infiltrators + 1, side `'ai'` | "Start with a day or add a human: the opening blackout could hand the machines the win before anyone speaks." |
| same, side `'humans'` | "Start with a day or add an AI: the opening blackout could hand the humans the win before anyone speaks." |

So the smallest "AI in disguise" game is 3 humans + 1 AI, and the smallest "humans in disguise" game is 1 human + 3 AI. About one Infiltrator per three Hunters plays well.

### 2.4 Starting a game

`Room.start` (`src/server/room.ts`):

- Only the host may start ("Only the host can start the game."). A room has one game at a time.
- The number of **connected** humans must equal `humanCount` exactly. Otherwise: "Waiting for N more human player(s)." or "This room is set for N human player(s)."
- `validateTable` must pass (its message is sent as an error).
- Lobby members who are not connected are dropped; they would be empty chairs.
- Humans are passed to the game in join order; the game shuffles everything (2.5).
- The server's admission control may refuse a start when too many games run (see [09](09-accounts-hosting-and-deployment.md)).

### 2.5 Seats, roles, names and looks

`assignSeats(humanCount, cfg, rng)` (`src/server/logic.ts`):

1. Validate the table again (throws on a problem).
2. Hunters are the humans when side is `'ai'`, the AI when side is `'humans'`.
3. Build the Hunter roles: `guardian` if `enableGuardian` and at least 3 Hunters; `examiner` if `enableExaminer` and at least 4 Hunters; fill the rest with `hunter`. Shuffle this list.
4. Shuffle the human order.
5. Make one entry per AI (role `infiltrator` when the AI are in disguise, else the next shuffled Hunter role) and one per human (the next shuffled Hunter role, or `infiltrator` when the humans are in disguise).
6. Shuffle all entries; the position after the shuffle is the seat number (0 to N−1).
7. Codenames: shuffle `Ash, Birch, Cedar, Dune, Ember, Flint, Gale, Hazel, Iris, Juniper, Kestrel, Lark, Moss, Nova, Onyx, Pearl` and give seat *i* the *i*-th name.
8. Name-marker colours: shuffle the 16 colours `#e63946 #f4a261 #e9c46a #2a9d8f #457b9d #8338ec #ff006e #3a86ff #06d6a0 #ffbe0b #fb5607 #8ac926 #1982c4 #6a4c93 #ff595e #b5838d` and give seat *i* the *i*-th. Each colour has one word in `MARKER_NAMES` (red, orange, sand, teal, steel blue, violet, magenta, blue, mint, yellow, tangerine, lime, cobalt, plum, coral, dusty pink).
9. Skin tone: one of `#f1c27d #e0ac69 #c68642 #8d5524 #ffdbac #a86b3c`, drawn independently per seat.

Nothing about a seat (number, name, colour, look) says who is human. The randomness is `Math.random` in real games; tests inject the seeded `mulberry32` PRNG.

**Models.** The host's `aiModels` picks are shuffled across the AI seats when there is more than one distinct pick, so the order in the lobby leaks nothing (`src/server/game.ts`). Each AI also gets a freshly generated personality ([05](05-ai-players-and-prompts.md)).

**The Mastermind** starts as the Infiltrator with the lowest seat number (`src/server/game.ts`).

---

## 3. The game loop

```
intro (10 s)
if not startWithDay: blackout → lights_on
repeat until a winner:
    day:
        day_status_vote        (from Day 2, only when statusReports is on and reports remain)
        day_discussion         ice breaker (Day 1, if on) or the day's opening line,
                               then discussionRounds × (every living player: turn, then a possible challenge),
                               then the last message lingers
        day_accuse             accusations, then their public display (6 s)
        if nobody reached a majority: day_result (no trial) → end of day
        day_trial              one defence turn per accused, then the last defence lingers
        day_vote               show of hands, one accused at a time
        day_result             verdict (9 s)
    if a winner: stop
    blackout → lights_on (9 s)
game_over
```

`Game.run` (`src/server/game.ts`) drives this with real timers. Every wait is an awaited timer, so the game is a straight async function. Two mechanisms keep it safe:

- **Tokens.** `this.token` is incremented on every turn, round and window change. Every model call captures the token when it starts, and its result is thrown away if the token has moved on. A late answer can never land in the wrong turn.
- **Abort.** `abort()` (host ends the game, room destroyed) rejects the current wait with `GameAborted`, aborts every in-flight model request through one `AbortController`, and ends the loop.

**Audience rule.** `hasAudience()` is true while at least one human in the room is connected. Without an audience the game keeps its clocks running and keeps seats for reconnects, but starts no new model work: AI do not speak, vote or signal, and screening returns "Nobody is watching." (`src/server/game.ts`).

**Pause scale.** Fixed pauses (intro, lights on, results, hands, challenge windows, linger, the ice breaker wait) go through `pause(ms) = round(ms × pauseScale)`. Real games use 1; tests use a tiny value. Player-facing clocks set in the lobby (turns, accusations, votes, blackout rounds) are not scaled.

### 3.1 Phases and their lengths

| Phase (`Phase`) | Length | Who can act |
| --- | --- | --- |
| `lobby` | until Start | host edits settings |
| `intro` | 10 s (`INTRO_MS`) | nobody |
| `blackout` | rounds × `blackoutRoundSeconds` (AI Infiltrators: 4 × 15 s = 60 s; human Infiltrators: `blackoutRounds` × 15 s = 30 s by default) | Infiltrators, Guardian, Examiner |
| `lights_on` | announcement, then 9 s (`LIGHTS_ON_MS`) | nobody |
| `day_status_vote` | `min(15 s, voteSeconds)`, then 9 s result; only when `statusReports` is on, from Day 2 | every living player |
| `day_discussion` | turns of `turnSeconds`, challenge windows, linger | the speaker types; everyone reacts |
| `day_accuse` | `accuseSeconds`, then 6 s display | every living player |
| `day_trial` | one `turnSeconds` turn per accused, then linger | the accused speak; everyone reacts |
| `day_vote` | per accused: an ask window of 8–15 s, then 4.5 s of raised hands | every living player except the one being asked about |
| `day_result` | 9 s (`RESULT_MS`) | nobody |
| `game_over` | until the host returns everyone to the lobby | nobody |

---

## 4. Intro

`src/server/game.ts`. The phase becomes `intro` for 10 s. The Narrator's welcome (`introText`, quoted in [06](06-narrator-screening-and-icebreaker.md)) goes to everyone and into the AI's log. At the same time the ice breaker deadline is set to 40 s from now, and if the ice breaker is on the server starts writing questions for this side.

Every human gets a private notice, worded by mode:

- **AI in disguise:** "You are {codename}, {a Human / a Human Guardian / a Human Examiner}. Every human is on your side. One AI at this table is pretending to be human." (or "{n} AI at this table are pretending to be human.")
- **Humans in disguise:** "You are {codename}, a Human Infiltrator. Pretend to be an AI: every machine at this table is hunting for you." followed by one of:
  - alone: "You are the only human here, so the choice in every blackout is yours."
  - with partners: "You have {1 partner / n partners} at this table. You will see who during a blackout." then either "You are the Mastermind: during a blackout only your Erase counts." or "{They are / One of them is} the Mastermind: during a blackout they make the call and you suggest."

Human Infiltrators are told how many partners they have, never who they are.

---

## 5. The morning status vote

The morning vote lets living players spend a shared, limited supply of exact
team-count reports without revealing individual identities.

- **It is a host setting, `statusReports`, and it is off by default** (section 2.1). With it off, nothing in this section happens: the table never enters `day_status_vote`, no hand is raised or asked for, no report is spent, and the Narrator, the HUD role card and the AI prompts say nothing about reports. `statusReportsRemaining` still starts at the shared allowance, because the allowance belongs to the game, not to the setting.
- The rest of this section describes a table that turned the setting on.
- The table shares **two** status reports for the whole game (`STATUS_REPORT_LIMIT = 2`).
- At the start of every day from Day 2, before anything else, while at least one report remains (and no winner, not aborted), the phase becomes `day_status_vote`. The vote is held from Day 2, never on Day 1: on Day 1 nobody has been voted out yet, so a report would only repeat the counts everyone was dealt. In a blackout-first game the only loss so far is a Hunter everyone saw erased.
- `eligible` = living players; `required = floor(eligible / 2) + 1`, a strict majority of all living players (not of voters).
- The window is `min(15 s, voteSeconds)`.
- The Narrator opens it (logged): "Before discussion, raise your hand if you want a status report. {required} hands are needed. The table has {n} {report/reports} left for the whole game. A failed vote spends none."
- Humans send `{ t: 'status_vote', raised }` to raise or lower their hand while the window is open. Hands are public live: `PublicState.statusVote.hands` updates with every change.
- Each living AI is asked once (`brain.statusVote`), with the window minus a small network margin as its budget. A true answer raises its hand.
- When the clock runs out: the raised hands of living players are counted. `approved = hands ≥ required`.
  - **Approved:** one report is spent and the Narrator states the exact counts (not logged as narration; the log gets a structured line): "The status report is approved. {h} {Hunter remains / Hunters remain} and {i} {Infiltrator remains / Infiltrators remain}. {r} {report remains / reports remain} for the whole game." `PublicState.latestStatusReport` keeps `{ day, hunters, infiltrators }` for the rest of the game.
  - **Rejected:** nothing is spent: "{n} {hand was / hands were} raised; {required} were needed. No status report. The table still has {r} {report/reports} left."
- The result stays on screen for 9 s, then the day continues.
- These announcements are never passed to a language model, because exact counts are authoritative facts.

**Implementation requirement:** the live capacity wrapper must forward
`statusVote` with the same deadline and game-abort signal as the underlying
brain, falling back to `false` on failure. Verify a status vote through the
wrapped factory in both modes, including a humans-in-disguise table where AI
votes are needed for a majority. Direct tests of a raw brain are insufficient.

---

## 6. The ice breaker (Day 1)

`src/server/game.ts`. Runs on Day 1 only, when `config.icebreaker` is on, as the first thing of the day (Day 1 never holds the status vote). It is an extra round before the discussion rounds and does not count as one of them (`discussionRound` is 0 during it).

1. **Choosing the question.** If the server has a question source and someone is watching, the table first sees `icebreaker: { question: null }` (the Narrator is choosing). The game takes a generated question, waiting at most until the deadline set at the intro (40 s after the game started). If none arrives in time, or there is no source (no OpenRouter key, mock Narrator, `ICEBREAKER_MODEL=off`), it picks one from the built-in list for the side. Generation and the lists are in [06](06-narrator-screening-and-icebreaker.md).
2. The question is always about **what the majority really are**: ordinary human life when the AI are in disguise, life as an AI when the humans are. Only the players in disguise have to invent an answer.
3. The Narrator asks it (template `icebreakerStart`, which includes the question exactly as written).
4. Every living player answers on a turn of their own (`turnSeconds`), in the day's speaking order. Answers are sent, replaced, screened and revealed exactly like discussion messages (7). The Narrator's screening is told the question, so answering it is play even if it is about prompts.
5. There are no challenges during the ice breaker. Reactions are allowed (the phase is `day_discussion`).
6. The Narrator closes it (`icebreakerDone`), and the discussion rounds begin with no further opening line.

When the ice breaker is off, or on later days, the day opens with `dayDiscussion` instead ("Day {n}. The table gathers to talk. Choose your words carefully." or "Day {n} begins. Everyone gets a turn to speak.").

---

## 7. Discussion turns

### 7.1 Speaking order

`speakingOrder(livingSeats, dayNumber)` (`src/server/logic.ts`): the living seats in ascending order, rotated so that the start moves one place each day: `offset = (day − 1) mod livingCount`. Each discussion round goes through the whole order. Skip any seat that is no longer alive when its turn is reached, even if it
appeared in the order generated earlier.

**The Hunters' kind always opens.** The start of the day's order moves forward to the next seat of the Hunters' kind: a human when the AI are in disguise, an AI when the humans are. The same order drives the ice breaker, every discussion round, the challenge rule's next speaker and `upcomingSpeakers`.

### 7.2 One turn

`src/server/game.ts`. For each seat:

1. The turn opens: `currentSpeakerSeat = seat`, `turnEndsAt = now + turnSeconds` (or `challengeSeconds` for a challenge answer). Earlier pending text, drafts and early challenge hands are cleared. Gesture windows open.
2. **The turn always lasts its full length.** Nothing ends it early, not even a message sent at once. The message is revealed only when the clock runs out. This is the core of the game: a model that answers in 2 seconds and a person who types for 29 look the same from outside.
3. **A human speaker** may send at any time during their own turn (`{ t: 'say', text }`), and may send again as often as they like. Each send **replaces** the previous message, and the last version is the one revealed. Server notices: first send "Sent. The table sees it when your turn ends, and you can still edit it until then."; later sends "Updated. The table sees this version when your turn ends." `PrivateState.submitted` and `sentText` tell the speaker's client what was last sent.
4. **Auto-send** (a client preference, off by default): the client streams the message box as `{ t: 'say', text, auto: true }` while the player types. A draft that sits unchanged for 1.2 s (`DRAFT_SETTLE_MS`) is queued for screening. At the buzzer, a draft still waiting to settle replaces whatever was queued. Drafts never produce notices. An empty box never takes back a sent message.
5. **An AI speaker** is asked once (`brain.speak`) when the turn opens, with a budget of the turn minus `min(2 s, 10 %)`. Its text is cleaned and queued like a human's. Details in [05](05-ai-players-and-prompts.md).
6. **Errors.** Sending outside your turn: "Not your turn yet. Keep typing; send when the turn comes to you." After your turn: "Too late: your turn is over." Outside a speaking phase or when out: "You can only send during your speaking turn."

### 7.3 Cleaning every message

Everything said at the table, typed or generated, goes through `cleanMessage(text, maxChars)` (`src/shared/protocol.ts`) on the server:

1. Remove control characters (code points 0–8, 11–31 and 127).
2. `normaliseTyping` (`src/shared/protocol.ts`): `stripPunctuation`, then lowercase. `stripPunctuation`:
   - `…` becomes `...`;
   - apostrophes and look-alikes (`' ‘ ’ ʼ ` ´`) are deleted, so "don't" becomes "dont";
   - every other punctuation mark (Unicode `\p{P}`), maths symbol (`\p{Sm}`), currency sign (`\p{Sc}`) and `^` becomes a space, **except the dot**;
   - runs of spaces collapse to one.

   Then every capital letter becomes lowercase.
3. Collapse all whitespace to single spaces, trim, cut to `maxMessageChars` (the cut comes after lowercasing).

Letters, digits, emoji and dots survive, all in lowercase. This is so nobody can be spotted by punctuation style or capitals, human or AI. The client applies the same `normaliseTyping` while you type, so the box and the server never disagree. Fixed Narrator announcements, the ice breaker question, codenames and the interface text keep their punctuation and capitals ([build/19](19-lowercase-and-colloquial-ai.md)).

### 7.4 Screening and the reveal

Every queued message is screened by the Narrator ([06](06-narrator-screening-and-icebreaker.md)) as soon as it is queued. A newer message cancels the screening of the one it replaces. At the end of the turn (`src/server/game.ts`):

- If the final message's verdict is already in, it is used.
- If not, the turn still ends on time but the reveal waits: `PublicState.reviewing` becomes true (the table sees "the Narrator is reading") until the verdict arrives. The only limit is the screening timeout (30 s by default). A late verdict never strikes a message for lack of time; a failed or timed-out screening does strike it.
- A struck message is revealed as blocked (no text), and its speaker alone gets: "The Narrator struck your message. {reason}" (the reason with punctuation stripped).
- The `reveal` message goes to everyone: `{ seat, text, blocked, passed, pointAt: null, at, challengeTo? }`. `passed` means nothing was sent this turn. The reveal becomes `PublicState.lastReveal`; humans only ever see this latest message (there is no chat log by design), while the AI get every message in their log.

---

## 8. Challenges

A challenge is a short out-of-turn slot to answer a revealed discussion
message. Implement its eligibility, windows, and public result on the server.

**When.** After every discussion turn (not ice breaker, not trial) whose message was revealed with text, provided `config.challenges` is on and at least one player is eligible.

**Who may raise a hand** (`challengeEligible`, `src/server/game.ts`): every living player except
- the sender of the message (the holder),
- whoever speaks next (their turn is coming anyway; on the last turn of a round, the first speaker of the next round if one remains; nobody on the very last turn of the day),
- anyone already given the floor today (each player gets the floor at most once a day).

**Steps.**

1. **Early hands.** While a discussion message is still being typed, an eligible player may already raise a hand for it (`{ t: 'challenge', raised: true }`), in case it is about them. Hands are private until step 3.
2. **The call: 6 s** (`CHALLENGE_CALL_SECONDS`). No speaker, `phaseEndsAt` is the call's end, `PublicState.challenge = { stage: 'call', holderSeat, hands: [] }`. Players raise or lower hands. An AI considers raising a hand **only if the message names it** (its codename as a whole word, any case; `mentions()` at `src/server/game.ts`). Humans can still react with thumbs, but the AI do not react during these short windows; they react to that message during the next turn instead.
3. If no hand is up when the call ends, the challenge silently ends.
4. **The grant: 6 s** (`CHALLENGE_GRANT_SECONDS`). All raised hands go up together, in seat order (`stage: 'grant'`). The holder picks one of them or keeps the floor: a human sends `{ t: 'grant', seat }` (`seat: null` keeps it); an AI holder is asked (`brain.grant`). The choice is private until the window closes.
5. **Resolution.** A human holder who never chose keeps the floor. An AI holder with no usable answer gives the floor to the first raised hand its own message named, or else keeps it. The pick must be one of the raised hands and still alive.
   - Kept: the Narrator says "{holder} keeps the floor. {names} will have to wait for {their turn / their turns}." or "{holder} refuses the challenge. The table moves on."
   - Granted: "{holder} gives the floor to {challenger}. {challenger} has {s} seconds to answer." or "{challenger} gets the challenge. {s} seconds to answer {holder}." The challenger is marked as used for the day, `stage` becomes `'speaking'`, and they get one turn of `challengeSeconds`, sent, screened and revealed like any message. The reveal carries `challengeTo: holderSeat`.
6. The normal order carries on from the holder (the next seat after the holder speaks next). `upcomingSpeakers` is anchored on the holder during a challenge.

**Limits.** A challenge answer cannot itself be challenged. There is no challenge after a struck or silent message. A player who already had the floor today and tries to raise a hand gets: "You have had your challenge today. Each player gets one a day." Both windows last the same no matter who decides, so a model's instant answer and a person's slow click look identical.

---

## 9. Reactions (thumbs up / thumbs down)

Daytime reactions are thumbs up and thumbs down. Daytime pointing, nodding,
and head shaking are outside the interaction contract. The reserved
`gesture.targetSeat` and `say.pointAt` inputs have no gameplay effect;
`Reveal.pointAt` is always `null`.

- Allowed in `day_discussion` (ice breaker included), `day_accuse`, `day_trial` and `day_vote`, by living players: `{ t: 'gesture', kind: 'thumbs_up' | 'thumbs_down' }`.
- **Shared windows.** Time is cut into 4 s windows (`DAY_GESTURE_WINDOW_MS`) aligned to the start of each turn or phase segment. During a window each player's latest request is kept (at most one per player). When it closes, all of them are published together in seat order, stamped with the window's end time, as `gesture` messages to everyone and as log lines. Neither the click time nor the order in which human clicks and model replies arrived leaks.
- **AI reactions.** When a window opens, each living AI that has not yet considered the latest revealed message (and did not send it, and has no reaction request in flight) marks it as considered, and with 50 % chance (`AI_REACTION_CHANCE`) asks its model whether to react. The model usually says none. Budget: `min(10 s, time left in the turn or phase − 0.1 s)`. So an AI considers each message at most once, and only in answer to a message it has just seen.
- Thumbs stay up on screen until the next message appears (client).

---

## 10. Linger: the last message stays readable

After the last discussion turn and after the last trial defence, the last message would be wiped by the next phase. It stays up first (`src/server/game.ts`) for `readingMs(text) = min(20 s, max(6 s, 3 s + 50 ms × characters))` (`src/server/game.ts`). Reactions stay open meanwhile.

---

## 11. Accusations

`src/server/game.ts`. Phase `day_accuse` for `accuseSeconds`.

- Narrator: "The talking is over. Mark everyone you suspect; anyone named by more than half of the other remaining players stands trial." or "Accusations. Mark every player you do not trust. More than half of the other remaining players must accuse someone to send them to trial."
- Every living player marks **any number** of other living players: `{ t: 'accuse', targetSeat, accused: true|false }` toggles one mark. You cannot accuse yourself. Marks are private (`PrivateState.yourAccusations`) until the clock runs out.
- Each living AI is asked once (`brain.accuse`) with a budget of the round minus 1 s. Its answer replaces its marks; unknown names and its own name are ignored.
- **Tally** (`tallyAccusations`, `src/server/logic.ts`): for each living player, `eligible = living − 1` (everyone else), and they go **on trial when `accusers × 2 > eligible`**, that is, marked by more than half of the other living players. Marks by dead players never count.
- The result is public at once: an `accusations` message with every tally (who accused whom, counts, on trial), `PublicState.suspects`, and `accusationsRevealed = true`. It stays on display for 6 s (`LINGER_MS`), with reactions open, before the trial (or the end of the day).
- **No majority, no trial:** phase `day_result`, Narrator "Nobody was accused by a majority. The table cannot agree, and nobody stands trial today." or "No suspect gathers a majority. The day ends without a trial.", 9 s, then the blackout.

**Product rule:** accusation majority is measured against the other living
players because a player cannot accuse themselves. It differs from a status
vote, which requires a majority of all living players.

---

## 12. Trial

`src/server/game.ts`. Phase `day_trial`.

- Narrator: "{names} {stands/stand} trial. The accused may speak in their own defence." or "The table has named {names}. Let {the accused / them} answer for it."
- The accused speak one turn each, in seat order, with `turnSeconds`. A defence is sent, replaced, screened and revealed like a discussion message (7.2–7.4). An AI on trial always tries to speak (no random silence).
- No challenges during the trial. Reactions are allowed.
- The last defence lingers (10), then the vote.

---

## 13. Final vote

`src/server/game.ts`. Phase `day_vote`. A show of hands, one accused at a time.

- Narrator: "The defence is over. Vote among the accused: {names}." or "Time to decide. Cast your vote for {names}, or spare {them / them all}."
- **Ask window per accused:** `askMs = round(max(min(8 s, voteMs), min(15 s, voteMs / accusedCount)))`. With the default 30 s: 15 s each for one or two accused, 10 s each for three, 8 s each for four or more. The total can exceed `voteSeconds` when there are many accused.
- For each accused in seat order: `voteCandidateSeat` names them ("who votes to eliminate Cedar"). Each living player answers yes (`{ t: 'vote', targetSeat: candidate }` raises your hand) or no (`targetSeat: null` lowers it) before the window closes.
- **One vote per day.** A hand raised for an earlier accused is final; it cannot be lowered or moved later. Saying no every time abstains.
- **You cannot vote for yourself**, even when you are on trial.
- **AI** decide once, before the first name is called (`brain.vote`, budget the first ask window minus 1 s). An AI that names itself abstains. Its hand goes up when its chosen accused is called.
- When an accused's window closes, the hands of everyone who voted for them go up together (`hands` gets `{ seat, voters }`, `handsUp = true`) for 4.5 s (`HANDS_MS`). Then the next accused.
- **Tally** (`tallyVotes`, `src/server/logic.ts`): plurality among the accused. A tie for the top spot eliminates nobody; no votes at all eliminates nobody. Abstentions do not count as "spare" votes, so a single accused can be voted out by one hand if everyone else abstains. This is the specified plurality rule, not a majority-to-eliminate rule.
- The full record of who voted for whom is public (`votes` message, `PublicState.voteResult`).
- **Verdict** (phase `day_result`, 9 s): "The table has spoken. {name} is out. Their role stays hidden." or "{name} is voted out and leaves the table. Their role stays hidden."; tie: "The vote is tied. Nobody leaves the table today." or "A deadlock. The table cannot agree, and nobody is eliminated."; no votes: "Nobody voted. The table shrugs and nobody is eliminated." or "No votes were cast. Everyone stays."
- **Roles stay hidden** until game over. `PublicPlayer.eliminatedBy` (`'vote'` or `'blackout'`) is public so a reconnecting client can show the empty hatch.

---

## 14. Blackout

`src/server/game.ts`. Phase `blackout`. Nobody talks, the Infiltrators included.

**Numbering.** A blackout is numbered `dayNumber + 1`, the day it leads into. With the default "start with a day", the first blackout is therefore announced as **Blackout 2**. With a blackout-first game it is Blackout 1. Use this destination-day convention consistently in narration, prompts, state, and UI; do not maintain a separate sequential blackout counter.

**Opening.** The Narrator: "The lights die. Blackout {n}: the table goes silent, and the {machines/humans} stop pretending." / "The power cuts out. Blackout {n}: the {machines/humans} signal in the dark." / "Every light in the room goes out. Blackout {n} begins." The previous day's accusation and vote data are cleared. The Mastermind is refreshed (14.1). AI Infiltrators count as introduced to each other from this moment on (14.3).

**Length.** `blackoutRoundCount(config)` rounds of `blackoutRoundSeconds`: 4 rounds (3 suggestion rounds + 1 decision round) when the AI are the Infiltrators, `blackoutRounds` when the humans are. The length never depends on how many Infiltrators are left. A stalled event loop skips expired rounds rather than extending the blackout.

### 14.1 The Mastermind

One Infiltrator is the Mastermind: only their pick is erased. It starts as the lowest-seated Infiltrator. At the start of every blackout (`src/server/game.ts`), if the Mastermind is out, or is a disconnected human, the role passes to the next living Infiltrator who can act (alive and either an AI or a connected human), or to the first living Infiltrator. Human Infiltrators are told: the new Mastermind gets "You are now the Mastermind: only your Erase counts this blackout.", the others "{name} is now the Mastermind."

### 14.2 Human Infiltrators (humans in disguise)

- They click whenever they like during the blackout: `{ t: 'blackout', targetSeat }`. The target must be a living Hunter, not themselves and not another Infiltrator; `null` clears the pick.
- **The Mastermind's latest click is the erase order** (the button reads Erase). Partners' clicks are suggestions only (Suggest).
- Every Infiltrator sees the others' picks live: a `blackout_signal` message, shown as "{X} has selected {Y} to erase" / "{Z} has suggested {K} to erase" (the client's wording).
- **They only know who their partners are during a blackout.** `PrivateState.blackoutPartners`, `blackoutMastermindSeat` and `blackoutSignals` are filled only in phase `blackout`; by day nothing on their screen marks a partner, so on a Day 1 before the first blackout they do not know each other. `partnerCount` is always known.
- No nods, shakes or thumbs in a blackout.
- At the end: the Mastermind's last selection is the target. **No selection means no erase.** Suggestions never erase anyone.

### 14.3 AI Infiltrators (AI in disguise)

- AI Infiltrators **do not know each other until the first blackout**; from then on each AI's prompts list its fellow Infiltrators by name. On a Day 1 before that blackout they may suspect a partner.
- Rounds 1–3 are **suggestion rounds**: every living AI Infiltrator (the Mastermind included) suggests a target and sees the others' latest suggestions in its prompt.
- Round 4 is the **decision round**: only the Mastermind is asked, and its answer is the erase order.
- A **lone Infiltrator** (or the last one left) has nobody to hear from, so every round is a decision round for it: it decides in round 1 and is only asked again if its model gave no usable answer.
- A failed or empty answer keeps the pick from the earlier round.
- If the AI Mastermind never decided, the most-suggested target among the living Infiltrators' picks is erased, ties broken at random; no suggestions at all means no erase (`resolveInfiltratorTarget`, `src/server/logic.ts`).
- Each model call's budget is the time left in the round minus 0.8 s.

### 14.4 Guardian

- Picks one living player to **shield** for this blackout, **themselves included**: `{ t: 'blackout', targetSeat }` (human), or one model call per blackout (AI), launched as the blackout starts, with the whole blackout minus 1 s as budget.
- If the Infiltrators' target is the shielded player, nobody is erased.

### 14.5 Examiner

- Picks one living player other than themselves to **examine**. Same input path as the Guardian.
- When the blackout ends, if the Examiner is alive at that moment (checked before the erase is applied, so an Examiner erased this blackout still gets the result) and picked someone, they learn that player's kind: private notice "Examination result: {name} is {an AI / human}." and a private log line for an AI Examiner. `PrivateState.examinations` keeps all results.

### 14.6 Lights on

`src/server/game.ts`. Phase `lights_on`.

- Target chosen and not shielded: the player is erased (`eliminatedBy = 'blackout'`). Narrator: "The lights come back. {name} has been erased. Their role stays hidden." / "The power returns, and {name} does not. Their role stays hidden." / "The lights come back over an empty chair: {name} is gone. Their role stays hidden."
- Target shielded: "The lights come back. Someone was targeted in the dark, but the Guardian got there first. Nobody was erased." / "The lights come back. There was an attempt, and there was a shield. Everyone is still here."
- No target: "The lights come back. Remarkably, nobody was erased." / "The lights come back over a quiet table. Everyone is still here."
- The win check runs, then 9 s pass before the next day (or game over).

---

## 15. Game over and returning to the lobby

`src/server/game.ts`.

- Phase `game_over`. The Narrator: Infiltrators won: "The {AI/humans} now equal or outnumber the {humans/AI}. {who}" / "It is over. The disguises come off and the table belongs to the {AI/humans}. {who}"; Hunters won: "The last {AI/human} in disguise has been found. {who}" / "Every {AI/human} in disguise is out. {who}", where {who} is "The machines win this one." or "Humanity wins this one." (`winningKind`).
- Every seat is revealed: a `game_over` message with every player's role, kind (`isAI`) and whether they survived; `PublicState.finalPlayers` and `players[].revealedRole` carry the same after the fact, including on reconnect.
- The host sends `{ t: 'again' }` to return everyone to the lobby with the same settings. Disconnected seats are dropped.

**Ending a stalled game.** The host may send `{ t: 'end_game' }` during any unfinished game. The game is aborted, no winner is declared, no roles are revealed, connected players return to the lobby with their settings, disconnected seats are removed, and everyone gets: "The host ended the game. Everyone is back in the lobby; no winner was declared." A non-host gets "Only the host can end the game." There is no automatic round limit or draw rule.

---

## 16. Lobby, host and connection rules

`src/server/room.ts`. (Authentication, tickets and reconnect tokens are in [09](09-accounts-hosting-and-deployment.md).)

- **Room codes** are 4 letters from `ABCDEFGHJKLMNPQRSTUVWXYZ` (no I or O).
- **Names** are cleaned to letters, digits, spaces and `_ . ' -`, cut to 20 characters; empty becomes "Player". (Names are only shown in the lobby; in a game everyone is a codename.)
- **Host:** the first player in. Preserve host identity through atomic socket replacement and the bounded reconnect grace defined in the rooms design. After explicit leave or grace expiry, elect the first remaining connected player in join order. A joining player must not take ownership merely because a reconnect is in progress.
- **Joining errors:** "This game has already started." (new player, game running); "Your account already has a seat at this table. Reconnect using your original tab."; "This room is full (N human player(s)). Ask the host to raise the human-player limit." (connected humans already reach `humanCount`); "Room {code} not found."
- **Reconnecting:** a seat is reclaimed only with the same account and the private reconnect token (compared in constant time). Errors: "This seat belongs to another account." and "Reconnect credentials are invalid. Return to the main menu to join a lobby." A newer tab takes the seat; the older socket is closed with code 4001 ("This session was opened in another tab.").
- **Disconnects:** retain a lobby seat during a bounded transport-recovery grace period; explicit leave or expiry releases it. During a game, keep the seat for authenticated reclaim. Replacement sockets must be bound atomically so an old close event cannot remove the seat. Define and test the grace duration in the rooms design; see [09](09-accounts-hosting-and-deployment.md).
- **Empty rooms** are removed 2 minutes after the last person disconnects, checked every 30 s.
- **Seatless sockets:** `Game.handle` ignores actions from a room member who has no seat, and `privateStateFor` gives such a member an empty private state. Keep this defensive check even though a running game accepts no new players
and everyone connected at Start receives a seat.

---

## 17. Who knows what

| Information | Humans see | AI see (in their log) |
| --- | --- | --- |
| Messages | Only the latest one (`lastReveal`); no chat history, by design | Every message, with struck and silent turns marked |
| Narration | Each line as it is spoken | Each line, except those with a structured log entry instead |
| Own role | Role card from the start | System prompt |
| Fellow Infiltrators | Human Infiltrators: only during a blackout (names, rings, arm pointing). The count is always known | From the first blackout on, listed in every prompt |
| Infiltrator picks | Human Infiltrators, live, during a blackout | Infiltrator-only log lines ("X suggested Y to erase", "X selected Y to erase", "final target was Y") |
| Examination results | The Examiner, privately | The AI Examiner, private log line |
| Accusations | Own marks while marking; everyone's after the clock | Full tallies with accusers |
| Votes | Hands per accused as they go up; the full record after | Full record ("A->B, C->abstain") |
| Status report | The counts when approved | Same, plus who raised a hand |
| Roles of eliminated players | Hidden until game over | Hidden until game over |
| Who is human or AI | Revealed at game over | Never (the game ends) |

`PublicState` fields are gated by phase so nothing leaks early (exact rules in [04](04-protocol-and-state.md)).

---

## 18. Every player-facing server message

Notices (`{ t: 'notice' }`, info unless marked warn):

| When | Text |
| --- | --- |
| Intro | the role notices in 4 |
| Mastermind changes | "You are now the Mastermind: only your Erase counts this blackout." / "{name} is now the Mastermind." |
| Examination | "Examination result: {name} is {an AI / human}." |
| First send in a turn | "Sent. The table sees it when your turn ends, and you can still edit it until then." |
| Later send | "Updated. The table sees this version when your turn ends." |
| Struck message (warn) | "The Narrator struck your message. {reason}" |
| Send outside your turn (warn) | "Not your turn yet. Keep typing; send when the turn comes to you." |
| Send after your turn (warn) | "Too late: your turn is over." |
| Send outside a speaking phase (warn) | "You can only send during your speaking turn." |
| Second challenge in a day (warn) | "You have had your challenge today. Each player gets one a day." |
| Host ended the game | "The host ended the game. Everyone is back in the lobby; no winner was declared." |

Strike reasons that come from the system rather than the model: "The Narrator could not verify this message before the deadline. Please try again on your next turn." (screening failed or timed out), "The Narrator is busy and could not verify this message. Please try again on your next turn." (model capacity full), "That breaks the rules of the table." (blocked with an empty reason), "Screening was unavailable.", "Nobody is watching.", "Replaced by a newer message." (the last three are internal and rarely seen).

Errors (`{ t: 'error' }`): the table and start messages in 2.3 and 2.4, the joining messages in 16, "Only the host can start the game.", "Only the host can end the game.", "Invalid message." (failed validation), "Malformed message" (not JSON), "Join a room first.", "The action could not be completed. Please try again.", and the admission messages in [09](09-accounts-hosting-and-deployment.md).

---

## 19. Timing reference

| Constant | Value | Where |
| --- | --- | --- |
| `INTRO_MS` | 10 000 ms | intro |
| `LIGHTS_ON_MS` | 9 000 ms | after the lights-on announcement |
| `RESULT_MS` | 9 000 ms | day result, no trial, status vote result |
| `LINGER_MS` | 6 000 ms | accusation display; minimum reading time |
| `READ_LEAD_MS` / `READ_MS_PER_CHAR` / `READ_MAX_MS` | 3 000 / 50 / 20 000 ms | `readingMs` |
| `DAY_GESTURE_WINDOW_MS` | 4 000 ms | reaction windows |
| `AI_REACTION_TIMEOUT_MS` | 10 000 ms | one AI reaction call |
| `AI_REACTION_CHANCE` | 0.5 | chance an AI considers reacting to a message |
| `VOTE_ASK_MIN_MS` / `VOTE_ASK_MAX_MS` | 8 000 / 15 000 ms | final vote ask window |
| `HANDS_MS` | 4 500 ms | raised hands on display |
| `STATUS_VOTE_MAX_MS` | 15 000 ms | cap on the status vote window |
| `ICEBREAKER_WAIT_MS` | 40 000 ms from game start | waiting for a generated question |
| `DRAFT_SETTLE_MS` | 1 200 ms | auto-send draft screened early |
| `CHALLENGE_CALL_SECONDS` / `CHALLENGE_GRANT_SECONDS` | 6 / 6 s | challenge windows |
| `AI_SUGGESTION_ROUNDS` | 3 | AI Infiltrator suggestion rounds (+1 decision round) |
| `STATUS_REPORT_LIMIT` | 2 | status reports per game |
| Fixed narration | local, no model wait | render authoritative templates directly |
| Screening timeout | 30 000 ms (`MODERATOR_TIMEOUT_MS`) | Narrator verdict |
| AI speak budget | turn − min(2 s, 10 %) | discussion, ice breaker, trial, challenge turns |
| AI accuse budget | `accuseSeconds` − 1 s | accusations |
| AI vote budget | first ask window − 1 s | final vote |
| AI blackout signal budget | time left in the round − 0.8 s | blackout |
| AI Guardian/Examiner budget | time left in the blackout − 1 s | blackout |
| AI status vote / challenge / grant budget | window − min(0.3 s, 10 %) | `windowBudget` |

A default 6-player day with one discussion round, no challenge and one accused takes about 6 × 30 s + linger + 25 s + 6 s + 30 s (defence) + linger + 15 s + 4.5 s + 9 s, roughly 5 minutes. A table that turned status reports on adds 15 s + 9 s for the morning vote from Day 2. An AI-Infiltrator blackout adds 60 s plus the announcements and 9 s of lights on.
