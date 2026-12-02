# 02 — Architecture and build order

Design unverifAId as a new TypeScript application with an authoritative
game server and a browser client. This document defines component boundaries,
planned modules, shared engineering principles, the speaking-turn lifecycle,
and the dependency order for Kiro Feature Specs. It describes what to create,
not a source tree that must already exist.

## Implement the architecture in Kiro

Use [the Kiro workflow](00-kiro-implementation.md) and
[project setup](01-project-setup.md) to establish `00-foundation` and
`01-contracts` first. The roadmap in section 5 is the shared implementation
sequence. Give each feature spec its relevant domain documents and agreed
interfaces; the complete module inventory is reference material, not context
to reload for every small task.

After contracts stabilize, rules and account/room foundations can run in
parallel with explicit file ownership. Keep protocol edits under one owner.
Define test seams for clocks, randomness, providers, authenticated principals,
and transport before delegating independent implementation tasks. This lets
engine and UI work proceed with deterministic fixtures while live integrations
are being configured.

Architectural acceptance requires a working local build, enforced public/private
state boundaries, bounded asynchronous work, account-gated sockets, and a mock
game exercised through the real service boundaries. A typecheck of empty files
or a drawing of the components is not a completed milestone.

---

## 1. The big picture

The browser handles presentation and requests; one authoritative server owns
the game and its integration boundaries.

```
 Browser (Vite + Three.js, TypeScript)
 ┌──────────────────────────────────────────────────────────────┐
 │ index.html → main.ts  (landing → lobby → game; orchestration) │
 │   auth.ts   Clerk sign-in gate, access request/approval UI     │──── HTTPS /api/auth/* ───┐
 │   net.ts    WebSocket /ws, single-use ticket, auto-reconnect   │──── WSS /ws (JSON) ──────┤
 │   hud.ts    2D overlay: clocks, role card, action panel, box   │                          │
 │   scene/*   3D bunker room, table, characters, lighting, CRT   │                          │
 │   audio.ts, tutorial.ts, tours.ts, coach.ts, mechanics.ts      │                          │
 └──────────────────────────────────────────────────────────────┘                          │
                                                                                            ▼
 Node 24 server (Express + ws, run with tsx)                                     ┌──────────────────┐
 ┌──────────────────────────────────────────────────────────────┐              │ Clerk (accounts) │
 │ index.ts      HTTP app, /health, /api/auth router, static dist │◄────────────►│ Resend (emails)  │
 │ socket-auth   upgrade /ws only with a valid ticket            │              └──────────────────┘
 │ heartbeat     drop half-open sockets                          │
 │ runtime.ts    rooms by code, admission limits, message routing│
 │   room.ts     lobby: join/reconnect, host, config, start, end │
 │     game.ts   the engine: phases, timers, turns, reveals      │
 │       logic.ts · transcript.ts · narration.ts                 │
 │       agents/brain.ts (+ prompts, personality, typing) ───────┼──► xAI / OpenRouter / Anthropic
 │       moderator.ts (Narrator screening) ──────────────────────┼──► same providers
 │       icebreaker.ts (question pool) ──────────────────────────┼──► OpenRouter
 │   capacity.ts bounds decisions + screening (max 32 in flight) │
 └──────────────────────────────────────────────────────────────┘
```

**Start with one server process.** It owns rooms, timers, private state, model
requests, HTTP routes, and WebSocket connections. This is the first production
deployment target, and it stays the local and self-hosted arrangement. The
distributed deployment separates a public gateway from a single authoritative
game worker and uses Redis for relay and ticket coordination. It runs on Vercel
(decision D-22) as three processes: Vercel's CDN serves the built client; one
Vercel Function (`api/server.ts`) is the gateway for `/api/auth`, `/health`,
`/ready`, and `/ws`, holding browser sockets but never rooms; and one persistent
Vercel daemon (`Dockerfile.worker`, `src/server/worker.ts`) runs the unchanged
room Runtime as the only room authority. The topology was verified with a
deployed spike on the target account; do not assume that an arbitrary Function
product can host this design. Deployment contracts belong in
[accounts and hosting](09-accounts-hosting-and-deployment.md).

**Technology baseline:** Node.js 24.x, TypeScript with ESM, Express, `ws`, Zod,
Three.js, Vite, and Vitest. Development uses `tsx`, `concurrently`, and `dotenv`.
Accounts use Clerk; add provider SDKs, Resend, and `ioredis` as their features
begin. Resolve compatible dependency versions during `00-foundation`, verify
the APIs actually used, and commit a lockfile. Document version decisions in
the foundation design instead of prescribing copied package pins here.

---

## 2. Repository map

Create the following modules as the corresponding specs begin. The names make
responsibilities concrete; you may split large modules when their interfaces
and behavior remain consistent. Keep browser code, server secrets, and shared
wire contracts separate. Asset paths name files that are already supplied in
[assets](assets/README.md) and copied in, not files to create; provenance and
fallback behavior are defined in
[scene and assets](08-3d-scene-and-assets.md).

### Shared

Shared modules contain serializable contracts and pure helpers, never provider
keys, account administration, or server-only state.

| Planned module | Responsibility |
| --- | --- |
| `src/shared/protocol.ts` | Wire protocol, game types, config defaults/limits, table validation, punctuation stripping ([04](04-protocol-and-state.md)) |
| `src/shared/access.ts` | Account/access types shared by server and client ([09](09-accounts-hosting-and-deployment.md)) |

### Server

Server modules enforce identity, legal actions, authoritative state, bounded
model calls, and lifecycle cleanup.

| Planned module | Responsibility |
| --- | --- |
| `src/server/index.ts` | Self-hosted entry: Express app, `/health`, auth router, static client, WebSocket server |
| `src/server/config.ts` | Environment settings, provider selection, lobby model list |
| `src/server/runtime.ts` | Room registry, room codes, admission limits, socket message routing, empty-room sweep |
| `src/server/room.ts` | Lobby: join/reconnect, host, config changes, start, end, return to lobby |
| `src/server/validation.ts` | Zod validation of every incoming message |
| `src/server/game.ts` | The game engine ([03](03-game-rules.md)) |
| `src/server/logic.ts` | Pure rules: config sanitising, seats, tallies, win check, speaking order, PRNG |
| `src/server/transcript.ts` | The game log, rendered per seat for the AI |
| `src/server/narration.ts` | Fixed Narrator announcements |
| `src/server/moderator.ts` | Narrator screening (LLM), mock Narrator |
| `src/server/icebreaker.ts` | Ice breaker question generation and pool, built-in questions |
| `src/server/chat-client.ts` | OpenAI-compatible client (xAI, OpenRouter) with strict JSON output |
| `src/server/capacity.ts` | Admission rate limits and the shared model-request limit/wrappers |
| `src/server/agents/brain.ts` | AI decision makers: `ChatBrain`, `ClaudeBrain`, `MockBrain`, factory |
| `src/server/agents/prompts.ts` | AI system and decision prompts, turn jobs ([05](05-ai-players-and-prompts.md)) |
| `src/server/agents/personality.ts` | Fresh personality per AI per game |
| `src/server/agents/typing.ts` | Human typing habits applied to model text |
| `src/server/heartbeat.ts` | Expires half-open WebSocket connections |
| `src/server/auth.ts` | Clerk setup and `/api/auth` routes |
| `src/server/access.ts` | Owner approval of accounts (Clerk private metadata) |
| `src/server/access-config.ts` | Owner email and app URL from env or `game-access.config.json` |
| `src/server/approval-email.ts` | Owner notification email via Resend |
| `src/server/socket-auth.ts` | Authenticated WebSocket upgrade |
| `src/server/socket-tickets.ts` | Single-use 20 s connection tickets |
| `src/server/relay-protocol.ts`, `relay-gateway.ts`, `relay-store.ts`, `relay-worker.ts` | Gateway/worker relay: envelopes and limits, browser-socket side, Redis behind one interface, relayed sockets and the worker lease |
| `src/server/game-socket.ts` | Binds one game socket (a `ws` socket or a relayed one) to the room runtime |
| `src/server/vercel-gateway.ts`, `src/server/vercel.ts`, `api/server.ts` | The Vercel Function: gateway built from the Express app pieces, exported as a Node HTTP server |
| `src/server/worker.ts` | The Vercel daemon: worker lease, room Runtime, relay loop, health on 8081 |

### Client

Client modules render authorized state, collect requests, and manage local
presentation. They do not calculate hidden roles or authorize game actions.

| Planned module | Responsibility |
| --- | --- |
| `src/client/index.html` | Every screen's markup |
| `src/client/main.ts` | App wiring: landing → lobby → game; owns socket, scene and HUD |
| `src/client/net.ts` | WebSocket wrapper with reconnect and outbound queue |
| `src/client/auth.ts` | Clerk sign-in gate and access screens |
| `src/client/hud.ts` | 2D overlay: phase/timer, role card, action panel, compose box, narration, toasts; no chat log |
| `src/client/clock.ts` | Smoothed server-clock estimate for countdowns |
| `src/client/audio.ts` | Soundtrack, recorded voices, synthesized effects |
| `src/client/preferences.ts` | Saved player preferences |
| `src/client/menu.ts`, `menu.css` | Landing menu (flashlight effect, music) |
| `src/client/tutorial.ts` | Manually opened step-by-step tutorial |
| `src/client/tours.ts`, `coach.ts` | First-game spotlight guide on the real interface |
| `src/client/mechanics.ts` | "Watch a round": animated example round |
| `src/client/eliminations.ts` | Elimination helpers for the client |
| `src/client/styles.css`, `theme.css` | Styling and theme tokens |
| `src/client/scene/scene.ts` | The 3D scene: table, fixed surveillance camera, independent speaker light, picking |
| `src/client/scene/character.ts`, `characterAssets.ts` | Characters (glTF models with primitive fallback), name tags, bubbles, rings, hands |
| `src/client/scene/firstPerson.ts` | First-person camera maths |
| `src/client/scene/trapdoor.ts` | The hatch under an eliminated player |
| `src/client/scene/room.ts`, `roomKit.ts`, `roomPanels.ts`, `roomSurfaces.ts` | The bunker room geometry and material components |
| `src/client/scene/lighting.ts`, `fog.ts`, `crt.ts` | Per-phase lighting, ground fog, CRT monitor look |
| `src/client/scene/fallAnimation.ts`, `talkingAnimation.ts` | Fall and talking animations |
| `src/client/assets/` | Licensed menu media and game sounds, with optional loading and fallbacks |
| `src/client/public/models/` | The 16 supplied realistic character GLBs (copied from `assets/runtime/public/models/`) |
| `src/client/public/textures/bunker/` | Concrete and steel textures with recorded source and license |

### Tooling

Create `package.json`, `package-lock.json`, `tsconfig.json` (shared and tests),
`tsconfig.client.json` (DOM), `tsconfig.server.json` (NodeNext),
`vite.config.ts` (root `src/client`, proxy `/api` and `/ws`), `vitest.config.ts`,
`.env.example`, and `.gitignore`. Add deployment manifests such as
`vercel.json`, `Dockerfile.worker`, `.vercelignore`, and `.dockerignore` only
for the deployment design actually selected. The root `README.md` introduces the
project on its repository page (what the game is, how it was built with Kiro, how
to run it) and links here for detail. Organize `tests/` around the
behavioral requirements in [verification](10-test-suite.md); create isolated
authentication fixtures under `tests/helpers/`.

Keep authoring scenes, raw downloads, renders, recordings, trailers, and caches
outside the runtime asset manifest and deployment package. The browser may load
only licensed runtime outputs or procedural fallbacks; building the game must
not depend on private local paths or an artist's working directory.

---

## 3. Design principles

Apply these requirements across all feature specs and component boundaries.

1. **The server is the only authority.** Clients render `state` and send requests; every rule is checked on the server, and invalid requests are dropped.
2. **The two kinds of player are the two teams.** `infiltratorSide` flips which kind is in disguise; never mix.
3. **Latency masking.** A slow model and a slow typist must look identical: every turn lasts its full length, no message is revealed before its turn ends, gestures publish in shared 4 s windows in seat order, challenge windows have fixed lengths, vote hands go up together, and blackout length never depends on who is signalling.
4. **Asymmetric memory.** Humans see only the latest message (no chat log anywhere); every AI gets the full log, filtered to what its role may know.
5. **Failures are silence.** Every model call has a deadline. Failed, late, or invalid decisions use their defined fallback: silence, abstention, or no new pick. Failed screening withholds the message. The input window never extends; a timely submitted message may remain in reviewing until the independent screening deadline.
6. **Game facts are deterministic.** Render factual announcements locally from fixed templates; models never decide eliminations, team counts, or winners. Screening judgments are a separate validated model output and cannot change those facts.
7. **One hard speech rule, judged in context.** The LLM Narrator strikes identity questions, proof demands, tests and injections, with no keyword filter.
8. **Untrusted data stays data.** Player text, the log and notes go into prompts as JSON strings labelled untrusted; models answer in strict JSON validated before it touches the game.
9. **Stale work is discarded.** A token increments on every turn/round/window change; results carrying an old token are ignored. Ending a game aborts all its model requests.
10. **No model work without an audience.** If no human is connected, clocks run but no model is called.
11. **The game's own vocabulary** (unverifAId: AI and humans at one table), in code, UI and docs.

---

## 4. The life of one speaking turn

This example uses the default 30-second turn. Model generation uses the turn
budget minus a margin; screening has its own bounded timeout. Closing input
does not bypass screening, and waiting for screening does not reopen input.

```
server  runTurn(seat): token++, currentSpeakerSeat=seat, turnEndsAt=now+30s, gesture windows open
server  → all: state {currentSpeakerSeat, turnEndsAt}
client  everyone: banner "{name} is typing"; speaker: red screen border, box enabled
        (AI seat) server → brain.speak(ctx, 28 s) → model → JSON → typeOut → cleanMessage → queue
        (human)   client → say {text}; server cleans, queues, → notice "Sent…", state {submitted}
server  queue = start Narrator screening (a newer message cancels the older screening)
        … 4 s windows: thumbs collected, flushed in seat order → all: gesture …
server  turnEndsAt reached: turnOpen=false; auto-send draft (if any) replaces the message
server  verdict pending? → all: state {reviewing:true}; wait only to the screening deadline
server  → all: reveal {seat, text | blocked | passed}; transcript += say
server  runChallenge: 6 s call → (hands?) 6 s grant → (granted?) challenge turn
server  next seat
```

---

## 5. Build order: how to implement the game from scratch

Each row is a focused Kiro Feature Spec with requirements, design, and tasks.
The first playable milestone uses mock AI and simple presentation with working
account controls. Live providers, finished visuals, and hosting follow. Required
dependencies must be complete before dependent work starts; independent work
may run concurrently within a stage when its file ownership is clear.

| Spec | Dependencies | Scope and inputs | Completion evidence |
| --- | --- | --- | --- |
| `00-foundation` | None | Toolchain, scripts, build separation, configuration templates, starter modules; [setup](01-project-setup.md) | Actual modules typecheck, a meaningful starter test passes, and the browser shell builds |
| `01-contracts` | `00-foundation` | Messages, state projections, configuration, shared helpers, validation; [protocol](04-protocol-and-state.md), rules section 2 | Schema boundary tests, table validation, cleaning, and visibility fixtures pass |
| `02-rules-engine` | `01-contracts` | Pure rules, full phase lifecycle, mock decisions, scoped transcripts, deterministic narration, timing, cancellation; [rules](03-game-rules.md), AI/Narrator contracts | Both modes finish deterministic games; no hidden-state leaks or late-action effects; status/challenge/blackout boundaries pass |
| `03-rooms-and-access` | `01-contracts`; integrate the engine after `02-rules-engine` | Clerk access, owner approval, tickets, socket routing, rooms, host, reconnect, admission, heartbeat; [hosting](09-accounts-hosting-and-deployment.md), rules section 16 | Unapproved sockets are refused; approved identities create/join/reconnect; session replacement cannot remove a newer seat |
| `04-client-hud` | `01-contracts`; engine/rooms/access for integration | Screens, authenticated networking, clocks, action panels, compose/send/drafts, latest-message presentation, preferences, manual tutorial and first-game guide; [client](07-client-app-and-hud.md) | Both modes are playable with mock AI and basic visuals; every action and reconnect uses the agreed protocol |
| `05-ai-and-narrator` | `01-contracts`, `02-rules-engine` | Providers, strict decisions, canonical prompts, personality, typing, complete capacity wrappers, screening, question pool; [AI](05-ai-players-and-prompts.md), [Narrator](06-narrator-screening-and-icebreaker.md) | Deterministic provider/contract tests and wrapper coverage pass; configured live checks are recorded separately |
| `06-scene-and-audio` | `04-client-hud` | Bunker, fixed surveillance camera, lighting, fog, CRT, character/asset fallback, animation, hatches, first person, audio; [scene](08-3d-scene-and-assets.md), client media contract | Tables of 4, 8, and 16 remain usable; missing assets and muted audio degrade safely; hidden identities remain hidden |
| `07-hosting` | Integrated rooms/access/client/game; selected provider and media features for release | One-process production first; optional verified gateway/worker/Redis target, package exclusions and shutdown; [hosting](09-accounts-hosting-and-deployment.md) | Production build works; approved access, reconnect, capacity, shutdown, and selected platform behavior have evidence |
| `08-release-verification` | All selected release features, including `07-hosting` | Automated and browser acceptance, asset provenance, provider and deployment checks; [verification](10-test-suite.md), [release gates](11-decisions-and-release-gates.md) | Tests, typecheck, and build pass; required browser/release checks pass or remain explicitly pending with release blocked |

The account foundation may progress alongside the engine, but a runnable
browser/server application always enforces authentication and approval.
Dependency-injected principals belong only in isolated tests; do not add an
environment flag, request header, or fixed principal that bypasses live access.
Likewise, mock AI replaces model calls, not account checks. Keep tutorial launch
manual and the default camera fixed in the surveillance view; speaker lighting
is independent of camera motion.

---

## 6. Code conventions

Use consistent module boundaries and testable service interfaces throughout the
new project.

- ESM everywhere (`"type": "module"`). Server files import siblings with explicit `.js` extensions (needed by the hosted functions' NodeNext resolution); the client uses bundler resolution without extensions.
- Plain, direct English in every player-facing string; follow the glossary ([README](README.md#glossary)).
- Adopt a consistent repository line-ending and formatting policy when the foundation is created; do not embed machine-specific workarounds in feature requirements.
- Tests may inject `rng` (seeded `mulberry32`), `now`, and `pauseScale` into `Game` through `GameServices`.
