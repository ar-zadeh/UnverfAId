# 10 — Verification and acceptance plan

Implement tests alongside the new game. This plan defines acceptance coverage,
deterministic fixtures, and release evidence. It does not assume tests already
exist or claim that any check has passed. Internal method names, HTML attribute
order, incidental whitespace, and historical test totals are not requirements.

Normative behavior is in [rules](03-game-rules.md),
[wire contracts](04-protocol-and-state.md), [AI players](05-ai-players-and-prompts.md),
[Narrator](06-narrator-screening-and-icebreaker.md),
[client/HUD](07-client-app-and-hud.md), [scene/assets](08-3d-scene-and-assets.md),
and [accounts/hosting](09-accounts-hosting-and-deployment.md).

## Implement verification in Kiro

Use the [Kiro workflow](00-kiro-implementation.md). Add the applicable acceptance
rows below to each feature spec's requirements and tasks. Keep the feature's
requirement IDs in test descriptions or a small traceability matrix. A task
states its behavior, fixture, assertion, and command before coding starts.
Tests ship with the behavior; release verification integrates them.

| Spec | Coverage to implement | Required evidence |
| --- | --- | --- |
| `00-foundation` | Tooling and fixtures | Type-check and deterministic fixture |
| `01-contracts` | Protocol, text, secrecy | Valid/invalid schemas and recipient isolation |
| `02-rules-engine` | Rules, timing, challenges, cancellation | Both modes and all legal table sizes |
| `03-rooms-and-access` | Accounts, sockets, capacity | Real HTTP/sockets with local identity fixtures |
| `04-client-hud` | Browser controls and recovery | DOM interaction, focus, screen transitions |
| `05-ai-and-narrator` | Providers, prompts, moderation, questions | Fake transports, strict output, cancellation |
| `06-scene-and-audio` | Assets, animation, cameras, audio | Actual manifest assets plus browser checks |
| `07-hosting` | Entry point and selected topology | Built-client, shutdown, optional relay integration |
| `08-release-verification` | Integrated release gates | Recorded full-suite and browser evidence |

Give Kiro bounded work: "Implement status-report acceptance against the approved
rules spec, using an injected clock and capacity-wrapped brains; include late
answers and hidden-count leakage." Attach that section and its contracts rather
than the entire documentation package. Parallelize independent families after
shared fixtures stabilize, with one owner for fixture/schema changes.

Use property-based tests for general invariants, plus explicit regression cases
at boundaries. Run focused tests, related integration tests, then full release
checks. Passing tests are evidence, not formal proof.

## Tooling and fixtures

Use Vitest for pure logic and Node integration, a DOM environment or browser
runner for UI interactions, and a real browser for WebGL, focus, responsive
layout, and audio unlock. Type-check client, server, shared types, and tests
without hiding client imports from TypeScript.

Create the following scripts during foundation work. Commands are usable after
the new project's configuration and named test files exist:

```text
npm run typecheck
npm test
npx vitest run tests/logic.test.ts
npx vitest run -t "status report"
npm run build
```

Separate unit, browser, process, and optional external-service suites. Set
startup/teardown deadlines below enclosing hook/test budgets. Built-client tests
build intentionally; a separate fixture checks missing-build diagnostics. A
leftover `dist/` directory must not silently change test coverage.

| Fixture | Control it must provide |
| --- | --- |
| Clock/scheduler | Set time, advance timers, simulate lag, inspect pending work |
| Seeded RNG | Reproducible roles, ordering, personas, cast, and probability gates |
| Recording game transport | Per-seat inboxes, broadcasts, connection state, public log |
| Scripted Brain | Every decision including `statusVote`; deferred, malformed, failed, and abort-ignoring replies |
| Scripted Narrator | Allow/block/unavailable, deferred screening, fixed local narration |
| Provider HTTP/SDK fake | Capture model/schema/budget/signal; simulate outages without paid calls |
| Identity backend | Isolated users/private metadata/live sessions, signed local JWTs, timeouts |
| Browser socket | Stale attempts/events, ticket delays, close codes, membership replies |
| Asset/audio loader | Readiness, failure, delay, caching, schedules, cancellation |
| Relay environment | Two gateways, one authority, isolated Redis, queue/lease faults |

Prefer injected public interfaces or an explicit state-machine test driver to
private-field mutation and half-built prototype objects. Default tests never
create real users, send mail, or call paid models. A loopback identity fixture
can create its own signing keys and emulate user/session endpoints. Test actual
JWT verification with valid, expired, tampered, mismatched, and revoked tokens.
Fake principals are injected only in tests; mock AI is not an auth bypass.

Every case gets fresh fixtures. Restore globals, time, environment, sockets,
processes, abort listeners, and browser state. Verify disposal where leaks could
change later games.

## Rules and hidden information

Drive public actions and inspect typed events/state. Sweep both modes, legal
counts, special-role toggles, and deterministic seeds. Include exact thresholds.

### Setup, teams, and order

Verify all of these initial-state contracts:

- Tables contain 4–16 players, at least one human and one AI, at most 12 AI,
  and more Hunters than Infiltrators. Enforce at room and engine boundaries.
- Mode `ai`: AI are Infiltrators, humans Hunters. Mode `humans`: humans are
  Infiltrators, AI Hunters. Special roles never change this mapping.
- Exactly one Guardian is dealt when enabled with at least three Hunters;
  exactly one Examiner when enabled with at least four. Test exact thresholds.
- Seats/codenames/human assignments are unique; seeded shuffling changes seat
  placement without changing totals. Speaking order rotates by day and skips
  eliminated players.
- Blackout-first is invalid when Hunters equal Infiltrators plus one, even with
  Guardian enabled. Day-first and larger safe margins remain valid.
- AI-count suggestions include 3→1, 6→2, 10→3 in mode `ai` and 1→3, 2→6, 5→11
  in mode `humans`. Configuration preserves booleans and documented bounds;
  challenge duration defaults 30 s, range 10–120 s, and turn minimum is 5 s.
- Marker phrases distinguish all 16 colors. Role labels, articles, counts, and
  winners use the correct mode and singular/plural wording.

### Accusations, trial, vote, and victory

Test outcomes and invalid attempts, not only happy paths:

- Trial requires `accusers * 2 > eligible`, excluding the target: 2 of 3,
  3 of 4, 8 of 15. Ignore self/dead/duplicate marks and bad targets.
- Multiple suspects each get one defense. Only suspects enter final voting;
  no suspect means no trial/vote.
- Call suspects sequentially. Two suspects on a nominal 30 s budget get 15 s
  each. Test the formula in 03, including total duration exceeding nominal
  budget when minimum ask windows require it.
- Count hands only for the current suspect; human/AI self-votes abstain.
  Permit changes before counting, but no switching to later suspects after a
  hand is counted. Each AI makes its specified single decision.
- Reveal sorted hands together, retain ballots including abstentions, and
  eliminate by plurality. Ties and all abstentions eliminate nobody.
- Hunters win at zero Infiltrators; Infiltrators at parity. Guardian/Examiner
  count as Hunters. Results survive reconnect. Host abort cannot rewrite a
  declared winner.

### Blackout and private roles

Cover both kinds of Infiltrator and the lone Mastermind:

- Only the human Mastermind's order erases; suggestions alone do not. Cancel
  means no target. Reject self/partner/invalid targets. Shield prevents erase;
  Guardian self-shield is valid.
- Human partners/Mastermind/signals exist only in authorized blackout private
  state. Hunter/public views never gain them. AI allies are introduced at the
  first blackout and may remain in that agent's private context thereafter.
- AI teams use three suggestion rounds plus one decision, independent of human
  round setting. Suggestions appear in later rounds; only Mastermind decides.
  Its decision overrides suggestions; failure uses the most-suggested legal
  target, and a lone Mastermind gets the specified retry.
- Reassign a disconnected Mastermind at the next blackout and privately notify
  the successor. All rounds share an absolute deadline despite event-loop lag.
  Reject inputs at or after it.
- Ordinary gestures produce no public thumbs or private signals in blackout.
  Examination results reach only the Examiner.
- Assert erased players' actual kinds in both modes. A count `>= 0` proves
  nothing. Preserve destination-day blackout numbering as a deliberate rule.

### Status reports and disclosure

Status hands are separate from elimination votes and reactions:

- `statusReports` is off by default. Prove that a default table goes from the
  intro (Day 1) and every later lights-on straight to discussion: no
  `day_status_vote` phase or record, no AI `statusVote` call, no report or vote
  narration or Transcript line, a stray `status_vote` ignored, and
  `statusReportsRemaining` still at the allowance. Prove the host-only lobby
  switch (default false, kept by unrelated edits, refused for a non-boolean),
  that `config.statusReports` is public and accurate in every phase and mode, and
  that the HUD role card, tours, AI prompt and lobby copy show reports only when
  the setting is on. Run a reconnect with it on and off.
- With the setting on, Day 1 never votes: it goes straight to the discussion,
  with no `day_status_vote` state, no AI `statusVote` call, and both reports
  left. From Day 2, each morning votes before speaking while reports remain. Duration is `min(voteSeconds, 15)` seconds. Require more than
  half living players, for example four of six.
- Hands are immediately public, sorted, idempotent, and removable. Resolve only
  at deadline. Failure spends/reveals nothing; success spends one of two reports
  and records dated counts, including Guardian/Examiner as Hunters.
- Exhausted reports prevent further votes. Ignore spectators, eliminated players,
  wrong phases/types, thumbs, exact-deadline and post-resolution inputs.
- Ask every eligible AI once through the capacity-wrapped factory, not a direct
  fake that bypasses integration. Context contains public living data, budget,
  day, and threshold, never hidden counts. Test false, malformed, late, abort.
- Reconnect retains the original dated report rather than recounting later.
- A test that needs the vote, or whose absolute times include it, turns the
  setting on itself instead of relying on a default.
  Returned snapshots cannot mutate engine state.
- Before game over, public player roles stay null and final-player reveals stay
  absent in events, logs, and reconnect snapshots. Private views contain only
  their authorized role, partner, and examination information from 04; they
  must not disclose another seat's unrelated secrets. Normal game over reveals
  consistently; host abort returns to lobby without winner or new disclosure.

## Timing, challenges, and cancellation

Use injected time. Assert success just before each deadline and rejection exactly
at it, even before the timer callback runs.

### Speech, drafts, and reactions

The same latency-masking contracts apply to humans and AI:

- Send privately records text and `Sent.`; resend replaces it with `Updated.`.
  Explicit out-of-turn speech is refused; drafts are silently ignored.
- Never reveal before turn end. Screen ready AI speech immediately but hold
  reveal to the fixed deadline; clean identical text identically.
- A timely submission may stay `reviewing` after input closes until bounded
  screening completes. Screening has an independent configured timeout, not a
  zero budget from the elapsed input turn. Reject late submissions.
- Replacement aborts old screening; stale verdicts cannot win. Rejected or
  unavailable screening reveals blocked/null and a private reason. Punctuation
  alone is a pass. Abort cannot leak a later reveal.
- Drafts are silent; after 1,200 ms unchanged, screen early. At buzzer use the
  last eligible nonempty draft, including newer text than an explicit send.
  Blank updates do not erase it; Enter replaces pending draft.
- Reading time is `clamp(3000 + 50 * characters, 6000, 20000)` ms. Test null,
  short/middle/long text and final defense before vote.
- Batch human/AI reactions at 4,000 ms boundaries in seat order, stamped at the
  boundary. Latest seat request wins; flush the last partial window.
- Ask each eligible AI once per revealed message with 10 s timeout. Context
  names the reveal's author, not current speaker. No absent/passed/self reaction.
  Exercise both sides of the probability gate with injected randomness.
- Discard phase/turn-stale, eliminated, or aborted reactions; never extend a
  phase for a slow answer. Only untargeted thumbs publish. Clear at defined
  reveal/phase boundaries without confusing typing or non-reaction badges.

### Challenges

Exercise call, grant, extra message, and return to normal order:

- Eligible non-holder/non-next players can raise privately while text is typed.
  Hide hands through call, then reveal together. Silence opens no challenge.
- Only holder grants; pending choice stays private until deadline. Default
  keeps floor. Refusal does not spend challenger's allowance.
- Granted challenger gets one extra message with `challengeTo`, once per day.
  Resume after holder without consuming challenger's normal turn.
- No challenge in icebreaker, trial, or another challenge. Feature off removes
  calls, controls, and related prompt context.
- AI eligibility matches whole-word names case-insensitively; Cedar matches,
  cedars and ashamed do not. Hold fast AI grants until the same deadline.
- Public logs, private choices, upcoming-speaker lists, and HUD match every
  stage and perspective.

### Lifecycle and model capacity

Cover every active phase and Brain method:

- End game aborts model/screening/choices/reactions/status, clocks, and question
  waits. Preserve connected seats/tokens/config/host; emit lobby and no-winner
  notice, never game over. Non-host/stale sockets cannot do it.
- Immediate restart has independent state and new personas. Old responses
  cannot publish into the new game.
- Already-aborted signals reserve no slot or request. Midflight abort propagates
  and frees slots immediately. Abort-ignoring late success/failure cannot
  publish or release a reused slot twice. Remove abort listeners on every path.
- Saturation returns safe fallback without queueing. Decisions/screening share
  capacity. Wrap `speak`, `accuse`, `vote`, `blackoutSignal`, `choose`, `react`,
  `challenge`, `grant`, and `statusVote`, preserving arguments and signal.
- No human audience means no new brain/screening/narration work. Do not screen
  late speech after everyone leaves. Reclaim resumes future work; destruction
  releases all resources.

## Protocol, text, and secrecy

Generate invalid inputs: null, arrays, unexpected keys, wrong types, fractional
seats, invalid enums, excessive length, and malformed targets. Reject without
throwing or mutating state. Normalize room codes and allow null cancellation
only where 04 permits it.

Reserved `say.pointAt` and gesture `targetSeat` are accepted and dropped; assert
no game effect. `Reveal.pointAt` stays null. Only thumbs-up/down are accepted
client gestures; private transcript pointing remains scoped to blackout picks.
Incorrect status booleans and extra end-game keys are invalid.

Test text cleaning alone and through client/server: punctuation normalization
removes apostrophes, turns other punctuation/math/currency symbols into spacing,
and turns ellipsis into dots, preserving dots, emoji, accents, digits, and
newlines at that normalization stage. Final `cleanMessage` then collapses
whitespace, trims, and applies the configured length. Preserve caret and useful
trailing spaces while typing. Incidental notice trailing spaces are not
acceptance requirements.

Inspect serialized per-recipient views. Public state omits hidden kind/role,
Mastermind, partners/signals, examinations, private notes, and reconnect tokens
before authorized disclosure. Reconnect gets only its own private view.
Snapshot objects must not alias mutable engine state.

## Models, prompts, Narrator, and questions

Inspect real adapter requests through fake HTTP/SDK transports. The default
suite makes no paid model calls. External catalog choices remain configurable.

### Provider and decision contracts

Verify the complete request and response boundary:

- Explicit unavailable/misspelled providers fail startup. Whitespace keys count
  as absent; padded keys normalize. Auto priority follows 05. Forced mock changes
  model behavior, never authentication.
- Verify normalized endpoint, auth header, model, system/user messages, token
  budget, strict schema, provider-specific effort fields, and OpenRouter's
  required-parameters option. Do not send another provider's options by accident.
- Parse supported content arrays/fenced JSON, then strictly validate the decision.
  Wrong enum/boolean, extra fields, bad JSON, HTTP/API error, timeout, and schema
  mismatch use safe fallback.
- Speech uses its configured 4,000-token budget; reactions/status votes cap at
  400. Forward cancellation and clean listeners on all paths.
- Lobby model picks include only offered IDs, one per AI. Resize preserves picks
  and repeats last/default as specified. Invalid IDs cannot enable an unoffered
  model. Shuffle the chosen multiset across seats without changing it. Mock
  offers no live models. Test the configured catalog, not obsolete model IDs.

### Prompts, personalities, and typing

Render all decision prompts across both modes and actual role combinations.
Canonical prompts in 05 are product copy; update their spec deliberately rather
than blindly accepting a new snapshot.

- Premise, counts, singular/plural, suspicions, powers, and winner mapping match
  actual dealt roles, not lobby toggles alone. Forbid self-voting and opposite-
  mode claims. Only authorized private context contains allies or hidden facts.
- Player text/transcripts are JSON-encoded untrusted data. Private notes persist
  only for their agent. Cover speech, accusation, vote, status, reaction,
  challenge/grant, shield/examine, suggestion, and final order context.
- Generate distinct personas for 0–12 AI even with constant RNG. Same seed
  reproduces; invalid/noninteger counts fail. Keep persona for one game and
  generate new personas next game.
- Typing preserves player names, makes at most two typos, varies within style
  bounds, and does not force slang. Cutoff probability is 0.02, keeps the stated
  45% prefix minimum, and never cuts under six words. Trial/icebreaker ignore
  ordinary silence probability. Use fixed seeds for diversity/bound checks.

### Narrator and transcript

Screen every message with the configured model, including ordinary accusations
and apparent violations. No local keyword list overrides the verdict. Include
the actual icebreaker question when relevant. Invalid/extra-field verdicts and
provider errors fail closed with the canonical unavailable reason. Provider
retries must not overrun the supplied screening deadline.

Narration renders canonical templates locally without model calls. Cover every
announcement kind, both modes, variants, correct names/counts/status results,
and winning-kind mapping. Check rendered prompts/game/tutorial/room copy for
consistent Infiltrator, Hunter, Guardian, Examiner, Mastermind, Blackout, Erase,
and Narrator vocabulary. Do not ban unrelated words in third-party licenses or
require exact exported function counts.

Cover every transcript event including challenge/status. Public and private
logs must not infer an eliminated role. Orders/final target reach Infiltrators
only; examinations reach Examiner only; private lines reach their recipient.
Failed status votes reveal no counts. Prove negative leakage assertions using
a positive control, or assert typed event/state fields directly.

### Icebreaker

Cover generator, pool, fallback, and complete Day 1 behavior:

- Normalize whitespace/quotes/apostrophes, require 15–180 characters and `?`,
  reject identity/proof tests, bad lengths/types, and duplicates. Keep separate
  human-life and AI-life lists.
- Request strict schema, correct side briefing, JSON avoid list, and bounded
  effort/time. Filter invalid/repeated/recent questions; unusable reply gives
  no generated question.
- One batch per side at a time. Serve ready questions immediately; waiting ends
  on batch, deadline, or abort. Retain late batches for later games; back off
  60 seconds after failure. Never serve one side's question to the other.
- Pass recent history to built-in fallback too; avoid repeats until fresh
  choices are exhausted. Disabling generation still permits built-in questions;
  disabling the host feature removes the icebreaker entirely.
- One round-0 question on Day 1, every living player answers in order before
  discussion. Show choosing state while waiting, then valid fallback. No later-
  day repeat. AI/screening/log/HUD use the same question; human answers use
  normal turn rules. Abort prevents late announcements.

## Accounts, sockets, and capacity

Use local identity fixtures with real HTTP/WebSocket servers on ephemeral ports.
Assert status and absence of unauthorized side effects:

- No-store responses and fail-closed missing settings. Cover bad/expired tokens,
  session mismatch/revocation, banned/locked users, unverified primary email,
  and lookup timeout.
- Only private metadata grants approval. Owner requires verified primary email,
  not a secondary address. Only owner lists/decides; no approval by GET.
- Persist requests before mail. Simultaneous requests across two instances use
  one stable identifier/notification. Failed mail grants nothing. Notification
  contains review link without secrets; pagination passes empty filtered pages.
- Tickets are random 43-character values, origin-bound, single-use, expire at
  20 s, and wrong-origin use spends them. Test cross-instance atomic consume,
  approval revoked after issue, saturation, and timeout.
- No socket opens before ticket delivery, no token enters URL, only `aah-game`
  is negotiated, and close during ticket fetch prevents later opening.
- Reclaim requires account, ID, and token. Invalid credentials do not disturb
  occupant. Second tab sends 4001 and stops displaced retries, even when old
  socket close fires synchronously. Stale closes cannot delete the new seat.
- Test planned lobby refresh, brief outage/grace expiry, active-game reconnect,
  explicit leave, and missing room. Preserve identity/order/host through the
  designed grace period; empty rooms cannot become immortal.
- Ignore stale socket events and identity responses. Code 4003 stops game retries
  pending reauthorization. Temporary failures use capped backoff/jitter,
  including ticket failure followed by an approved session response.
- Membership blocks gameplay until welcome/settled error. Failed changes retain
  an old seat; failed first join does not authenticate. Dropped gameplay never
  replays. A displaced tab may deliberately reclaim without a takeover loop.
- Heartbeat terminates missing-pong clients only and stops on shutdown. Game
  ping works before membership and supplies clock synchronization.
- Enforce 64 rooms, eight games, 32 model slots, per-connection/IP windows, and
  bounded IP buckets. Reconnect preserves IP accounting; expired buckets free
  space; rejected or not-ready starts consume no allowance.

## Browser and HUD

Use DOM semantics and actual interaction; reserve real-browser checks for
layout/focus. Drive valid snapshots rather than exact generated HTML strings.

- Keep app hidden/inert until approved. Account changes ignore old responses,
  clear prior credentials, and lock correctly. Owner review opens no game socket.
- Banner distinguishes own/other turn, defense, icebreaker, sent/editable,
  challenge stages, and no speaker. Waiting count includes current speaker as
  appropriate. Only own unsent turn has edge cue, urgent at five seconds.
- Send retains text; edits become Update. Draft/caret behavior is stable. At
  deadline Send does nothing. Preserve newly typed future text across turns.
- Buttons are keyboard reachable, named, and expose `aria-pressed`; use polite
  status updates and restore focus to the same logical choice after rerender.
  Query role/label rather than attribute order or private render methods.
- Challenge controls appear only to eligible players/holder. Trial explains
  defending/waiting/finished/listening. Spectators/out players see but cannot act.
- Status hands, elimination hands, and thumbs are separate. Budget display uses
  shared limit, not hard-coded `/2`. Dated reports remain historical snapshots;
  final vote stays visible when later suspects are called.
- HUD and character target selection enforce identical role/phase restrictions.
  Private signals never become public badges or pointing.
- Pending lobby config sends before Start. Model picks survive intermediate
  count edits. Invalid table/opening disables Start and explains why.
- Copy shares only table code, with manual fallback on clipboard failure; new
  room clears stale success text.
- Host End game requires confirm/cancel, sends once, and can retry after outage.
  Losing host closes confirmation. Lobby return resets drafts, scene, dialogs,
  and audio without disclosure.
- Membership updates during play/results do not reset screens. Reconnect
  restores result/host/evidence/private choices without one-shot events.
- Show below-threshold accusation marks and abstentions. Current-day evidence
  hides in blackout. Accusation/vote badges last 9,000 ms, hands 4,500 ms;
  reactions persist until the specified clear event.
- Elimination effects fire once only for live alive-to-out transitions with an
  authoritative cause: never initial/reconnect/duplicate/new room/new deal,
  missing cause, shield, or tied vote.
- Tutorial uses real controls, timing, hidden roles and terminology. Check
  responsive overflow, reduced motion, keyboard paths, and meaningful
  loading/failure states.

### Guided practice tutorial (build/12)

- **Practice table** (`tests/client/tutorial-game.test.ts`): starts on
  `environment` with the minimal config (Guardian on; Examiner, challenges and
  icebreaker off; 15 s turns), no status reports, you as seat 2 Hunter, and
  `DEFAULT_CONFIG` unchanged. `environment` needs Find me and reading time is
  unlimited. A bot turn runs exactly 15 s and pauses on the revealed message;
  pausing and a hidden tab keep the remaining time. Thumbs up then thumbs down
  are required in order and never become votes. Your turn stays paused, updates
  are allowed and only the final text is revealed; the latest auto-send draft is
  accepted with the real message limit. Accusations stay private until resumed,
  support undo and use a majority of the other players. The bot defence pauses,
  then your own defence is required. A pending hand can be lowered before it is
  revealed. Every basic stage is taught before the optional roles. The Guardian
  can confirm, cancel and change the shield before a save; the Infiltrator erases
  only a confirmed Hunter and partners are hidden when the lights return.
  Unrelated live-room actions are refused, and earlier snapshots stay unchanged.
- **Interface** (`tests/client/guide.test.ts`): the invitation shows without a
  table or redirected input, and opening it twice is harmless; the table starts
  only after Start guided practice, and starting twice is harmless. Skip leaves
  the screen alone, marks the tutorial seen once and restores focus;
  `close(false)` marks nothing. `tutorialSeen()` handles a first visit, version
  10 against 11, and storage that throws; a first visit after approval opens the
  welcome. A full practice game plays through the real controls without sending
  anything, and a live table behind practice comes back at its latest state.
- **HUD** (`tests/client/guide.test.ts`): practice mode stops the coach and
  restores auto-send; the status-report block appears only outside practice; the
  clock reads "Paused" and then "15s"; practice narration has no timer, while
  live narration hides after 8,000 ms.
- **Placement** (`tests/client/tutorial-layout.test.ts`): the card moves from
  beside the role card to above the message box, picks a clear side rather than
  covering controls, shortens itself above mobile controls in an offset
  viewport, points into a panel from outside it, slides beside a speaking
  character rather than hide the turn banner, holds its spot through a near-tie
  while a character sways, steps along the message box on a short screen, and is
  centred only when there is no target.
- **Voice** (`tests/client/tutorial-voice.test.ts`): `voiceLines()` covers every
  step, with one clip per interface look for the speaker card (`speaker@<look>`),
  with no `<`, `>` or `&`; `spokenText` turns list items into sentences; the
  manifest names every clip and every file exists; no card's words, in any look,
  differ from its recording, and the failure message says to run
  `npm run voice:tutorial`. The voice plays with the game's sound off and stops
  only for its own button ([build/12](12-guided-practice-tutorial.md) section 20). The client build bundles each clip once
  (`tests/build/client-build.test.ts`).

## Scene, assets, animation, and audio

Test the runtime manifest, not unused models. Numerical samples establish
geometry/timing; rendered review establishes presentation and readability.

### Assets and cast

Validate all 16 approved characters: eight female/eight male, valid self-contained
glTF 2.0, embedded geometry/images, required joints/fingers/eyes/face skinning,
finite transforms, distinct actors/textures, and 1.6–1.98 m height. Check actual
provenance/license against the manifest; a brand string is not proof of rights
or quality. Missing/unlicensed assets require an approved fallback or block
release. Verify URLs and credits in the built output.

Same seed gives same cast order across browsers; different seed changes it
without changing the set. Exercise late loads/failures and primitive fallback.
Hair cutout/glasses transparency survive highlight, ghosting, fall, revive,
and first-person hiding.

### Fallen automatons (build/17)

- **The real files** (`tests/scene/fallen-automatons.test.ts`, read from
  `build/assets/runtime/public/models/fallen-automaton/` without a browser):
  each pose parses as glTF 2.0, references only its own `.bin`, and has no
  extensions, images or textures; the seven material names (six in headless)
  are single-sided. The node tree matches: no `head` in headless, with
  `neck_stump`, `wrist_stump_L/R`, and `hand_L`/`hand_R` straight under
  `FallenAutomaton`; `shin_R` straight under the root and `knee_stump_R` under
  `thigh_R` in hands_extended. Placed, every vertex lies on the floor with at
  least 2 m to every wall, and the modelled pose is about 2.1 m long. For every
  table from 4 to `AUTOMATON_MAX_SEATS` (13) seats, no vertex lies inside a
  hatch frame, measured with `seatRadius` and `pointInsideAnyFrame`; at 16 seats
  some vertex does (contrast).
- **Loader** (same file, fake robot scenes from `tests/helpers/automatons.ts`):
  three fetches, one per pose, and three robots in the room's `persistent` group
  at the coordinates, yaw and scale of build/17, all casting and receiving
  shadows; seven shared materials, every one of the 13 duplicates disposed of,
  none owned by `Surfaces`; with a prebuilt environment every material has it at
  0.9 and `setLight(0.25)` makes 0.225, while without one `reflect` leaves the
  material untouched; a failed file adds nothing, releases the poses that
  arrived and warns once while the room keeps working; a load that lands after
  disposal is disposed of and adds nothing; disposal releases the geometry and
  materials; layouts of 14, 15 and 16 seats hide the group and 8 shows it again,
  without moving a robot; the robots show before any layout, and a load after a
  16-seat layout arrives hidden; a room without a renderer never fetches.
- **Picking** (`tests/scene/scene.test.ts`): at 8 seats, a click on each robot,
  where the ray hits the robot and no character, picks nobody; the same click on
  a character picks it.
- **Build** (`tests/build/client-build.test.ts`): the six files are packaged
  byte for byte and served.

### Fall and talking

Sample every shipped rig and all forward/backward/left/right/vertical variants:

- Plea 2,800 ms with planted feet; drop 1,450 ms; visible until completion then
  hidden. Repeated snapshots never restart it. Instant/reduced-motion behavior
  follows 07/08's policy.
- Hatch stays closed until release and opens over 280 ms. No lateral seat drift;
  heading stays fixed. Plea/drop transition is continuous, and late-loaded rigs
  join the right timeline.
- From 616 ms to support loss every rig's hands (wrist, knuckles, thumb and
  middle fingertip) are in front of the chest by at least the meshes' deepest
  chest or belly plus 4 cm, above the waist and below the neck, apart and not
  crossed, with elbows outside the shoulders and palms facing; the fallback
  figure's hands and outer arm stay clear of its body and head; the arms hand
  off into the fall from their last plea rotation without a snap
  ([build/21](21-pleading-hands.md)).
- Eyes and skinned vertices remain finite and inside 0.625 m shaft interior.
  Check every model/variant and table sizes 11–16 for overlapping hatch frames.
- Elbows/knees do not hyperextend and remain within 130° flexion. Quaternions
  normalize. Updates at 16 ms, 137 ms, or one elapsed-time jump agree.
- Revive restores pose/materials/visibility/controls. Eyes track the animated
  head without moving when its visible mesh is hidden.
- Talking is stateless by time/phase, bounded, continuous, varied, with pauses
  and no obvious short loop. Dead characters do not talk; speech stop restores
  rest. Parameterize channel limits from 08.
- Vote uses right hand and overrides speech there; thumbs use left, without
  changing vote/head pose. Mouth continues. Verify actual thumb world direction
  on rigs and fallback; clear returns fingers/badge to rest.

### Cameras, lighting, and CRT

Verify rendered behavior as well as pure calculations:

- First person leaves orbit camera unchanged; glides unless reduced motion,
  hides own head/overlays before clipping, restores correctly, and keeps finite
  eyes/FOV. Enforce actual yaw ±115°, pitch −25°/+40° bounds.
- Drag directions, short rotation across wrap, and targeting all seats work.
  Recent manual input suppresses auto-turn. Find me respects reduced motion
  without changing saved preferences. Spectators/out players return to orbit.
- Own fall looks up only after release and cuts out when hidden. Caption own
  line or off-screen speaker bubble; do not duplicate visible/out-player text.
- Blackout uses emergency light only; trial is dimmer with harder spot. Mode
  `ai` is warm and `humans` cold at equal brightness. Spotlight tracks speaker
  or first suspect; camera uses the separately approved surveillance policy.
- Fog stays low, varies by phase, clears table center, and freezes drift under
  reduced motion. Assert appearance/math rather than shader identifier strings.
  Flicker is fewer than three flashes in any second with accessibility controls.
- Accusation lines appear only after permitted reveal. CRT targets 720 on short
  side, keeps aspect, never enlarges small screens. Verify DPR 1 and 2 so the
  renderer does not double intended line count; HUD remains readable.

### Audio lifecycle

Use fake Web Audio schedules plus a browser gesture-unlock check:

- No context/playback before gesture. Fetch/decode seven elimination recordings
  once each and cache. Mute, zero volume, hidden tab, or suspended context play
  nothing.
- Erase plays one full gunshot in mode `humans` or electrocution in `ai`, through
  gain/limiter. No hatch/scream or synthesized substitute on failed download.
- Vote-out plea uses matching voice/original pitch, ends 60 ms before hatch at
  2.8 s; scream begins 100 ms later. Long plea truncates to fit. Reduced motion
  skips plea and follows 07/08's immediate sequence.
- Drop clips over 0.12 s late; absorb smaller delay as buffer offset. Failed/late
  plea does not suppress hatch/scream. Cache late data without stale playback.
- Scream fades and lowpass conveys distance. Mute/zero/hidden/reset cancels
  active and pending cues. Disconnect finished nodes once; late cancelled loads
  cannot play. UI clicks survive asset failure. Verify music policy and credits.

## Entry point and optional distributed integration

Build deliberately, then spawn the actual server with local identity fixtures
and scripted models on an ephemeral port. Verify health, HTML, JS content types,
manifest asset bytes, accounts, sockets, create/join/config/start/play/end/restart,
private state, and shutdown. Unknown API paths/missing assets are not 200 SPA.

If relay hosting is selected, use two gateways, one worker, and isolated
disposable Redis with a test-specific namespace. Refuse a live game lease;
never flush production data. Explicit opt-in without required configuration is
an error, not a silent pass. Report default skips honestly.

Verify cross-gateway tickets/replay rejection, command/event ordering, recipient
privacy, synchronous takeover, lobby refresh, reconnect, subscription readiness,
queue/backpressure, stale epoch/time rejection, lease contention/loss, worker
restart, first new-epoch connection, and disposal. Only one authority may mutate
rooms. A deployment smoke test must verify actual provider routes, duration,
environment, and readiness; local relay success is not hosted-platform proof.

## Completion and evidence quality

A task is complete when acceptance passes and evidence is recorded. Avoid
vacuous assertions: counts `>= 0`, negative patterns that match no real positive
case, or camera checks that ignore NaN. Prefer typed events for meaning,
role/label UI queries, and golden strings only for deliberate canonical copy
and wire contracts.

Release evidence includes:

- Commands and results for type-check, focused/full tests, build, integration,
  and browser checks, including all skipped scenarios.
- Both modes, role toggles, status/challenge/trial/blackout, host abort/restart,
  and real two-browser reconnect.
- No premature role disclosure, cross-seat data, or credentials exposed.
- Keyboard/responsive/reduced-motion checks, readable HUD, audio controls,
  licensed assets, and failure/fallback presentation.
- Chosen hosting readiness, resource bounds, retry/shutdown/restart behavior,
  and operator recovery procedure.

Record the suite actually implemented and run, never a previous test count or
pass summary. Deferred checks have an owner and gate in
[decisions and release gates](11-decisions-and-release-gates.md).
