<p align="center">
  <img src="build/assets/runtime/client-assets/logo.png" alt="unverifAId" width="420">
</p>

<p align="center"><b>A multiplayer social deduction game where humans and AI share one table, and one whole kind of player is lying about what it is.</b></p>

<p align="center"><b>▶ Play it: <a href="https://unverifaid.vercel.app">https://unverifaid.vercel.app</a></b><br>
Sign in, then wait for the game owner to approve your account.</p>

---

## What is unverifAId?

Four to sixteen seats sit around a table in a 3D bunker. Some seats are people, some are AI players
driven by language models. The two kinds are the two teams. One whole kind is in disguise as the other,
and the other kind has to find them by talking, reacting, accusing, and voting.

| | **AI in Disguise** | **Humans in Disguise** |
| --- | --- | --- |
| | <img src="build/assets/runtime/public/modes/ai-in-disguise.webp" alt="AI in Disguise mode card" width="220"> | <img src="build/assets/runtime/public/modes/humans-in-disguise.webp" alt="Humans in Disguise mode card" width="220"> |
| Infiltrators (in disguise) | every AI, pretending to be human | every human, pretending to be an AI |
| Hunters | every human | every AI |
| Every seat claims to be | human | an AI |
| Smallest table | 3 humans and 1 AI | 1 human and 3 AI |

**One round:**

1. **Day.** On Day 1 the Narrator asks an ice breaker question that everyone answers in turn. Each living
   player then gets a fixed-length speaking turn. Messages are screened and revealed together when the turn
   closes, so a fast model and a slow typist look the same. Players react with thumbs and can challenge for
   an extra turn.
2. **Accusations and trial.** Everyone privately accuses. A player accused by a majority stands trial,
   gives one final defence, and the table votes by a show of hands, one accused at a time.
3. **Blackout.** The Infiltrators' Mastermind picks someone to erase. The Guardian shields one player, and
   the Examiner privately learns one player's kind. The lights come on and the Narrator announces the
   result.

Hunters win when no Infiltrator is left. Infiltrators win when they equal or outnumber the Hunters.
Roles stay hidden until game over, even after elimination. The full rules are in
[build/03-game-rules.md](build/03-game-rules.md).

<p align="center">
  <img src="build/assets/runtime/public/cards/hunter.webp" alt="Hunter role card" width="150">
  <img src="build/assets/runtime/public/cards/guardian.webp" alt="Guardian role card" width="150">
  <img src="build/assets/runtime/public/cards/infiltrator.webp" alt="Infiltrator role card" width="150">
  <img src="build/assets/runtime/public/cards/mastermind.webp" alt="Mastermind role card" width="150">
</p>
<p align="center"><sub>The illustrated role cards dealt at the start of a game. The Examiner's card is drawn in HTML.</sub></p>

<p align="center">
  <img src="build/assets/reference/characters/realistic-cast-at-table.png" alt="In-game capture of the cast at the table" width="720">
</p>
<p align="center"><sub>An in-game capture of the cast at the table, from <code>build/assets/reference/characters/</code>.</sub></p>

The game also has a guided practice tutorial with recorded narration, three interface looks (Lamplight,
Crimson, Phosphor), saved games with anonymous replays, and a flat 2D table when the device cannot run the
3D scene.

---

## Built with Kiro

Kiro built this game from a written specification. The repository holds the inputs Kiro worked from, the
rules it followed, and the agents it ran as.

### Spec-driven development

The product was written first as a specification in [`build/`](build/README.md): 19 numbered documents
(`00` to `18`) that cover setup, architecture, rules, the wire protocol, AI players and prompts, the
Narrator, the client and HUD, the 3D scene and assets, accounts and hosting, the test plan, and the later
features (practice tutorial, interface themes, role cards, saved games, game modes).
[`build/00-kiro-implementation.md`](build/00-kiro-implementation.md) is the playbook for building it with
Kiro, and [`build/11-decisions-and-release-gates.md`](build/11-decisions-and-release-gates.md) is the
decision log (D-01 to D-22) that Kiro reads and updates when a product choice changes.

The first three milestones are full Kiro Feature Specs (requirements-first) in [`.kiro/specs/`](.kiro/specs):

| Spec | Requirements | Tasks (top level / sub-tasks) | What it delivered |
| --- | --- | --- | --- |
| [`00-foundation`](.kiro/specs/00-foundation) | 154 | 15 / 52 | Scaffold, locked dependencies, separate client/server TypeScript configs, scripts, health route, env template |
| [`01-contracts`](.kiro/specs/01-contracts) | 117 | 10 / 26 | Wire protocol types, strict Zod schemas, visibility projections, AI and screening contracts |
| [`02-rules-engine`](.kiro/specs/02-rules-engine) | 192 | 14 / 50 | The authoritative server game engine for both modes, from the intro to game over |

Each spec has `requirements.md` (stable IDs such as `ENG-TURN-07`, EARS-style acceptance criteria),
`design.md`, `tasks.md` (every task names its dependencies, owned files, requirement IDs, verification, and
completion condition), and a `completion-record.md` written when the spec closed, mapping every requirement
ID to its status and test file.

The flow for each milestone was:

```mermaid
flowchart LR
  A[build/ document] --> B[requirements.md<br>IDs + acceptance criteria]
  B --> C[design.md]
  C --> D[tasks.md<br>owned files, verification]
  D --> E[code + tests]
  E --> F[completion-record.md]
  F -. product change .-> G[build/11 decision log]
```

From `03-rooms-and-access` on, Kiro implemented each milestone directly from its `build/` document and the
existing code, without separate spec files (the structure steering file says so). Those milestones are the
`feat:` and `fix:` commits listed below.

### Steering

Five files in [`.kiro/steering/`](.kiro/steering) tell Kiro how to work in this repository:

| File | When it applies | What it tells Kiro |
| --- | --- | --- |
| [`product.md`](.kiro/steering/product.md) | always | Build unverifAId; the rulebook owns gameplay and the protocol owns wire fields; keep both modes, 4–16 seats, hidden roles, fixed timing; facts and winners come from server logic, never generated narration |
| [`tech.md`](.kiro/steering/tech.md) | always | Node 24, TypeScript ESM, Vite, Express with `ws`, Zod at trust boundaries, Vitest with the seeded `mulberry32` RNG; import boundaries between client, server, and shared code |
| [`structure.md`](.kiro/steering/structure.md) | always | What lives in `src/shared`, `src/server`, `src/client`, `tests`, and that `tests/helpers/` is the only place for fixtures |
| [`protocol.md`](.kiro/steering/protocol.md) | when a protocol file is open | Update schema, sender, receiver, and contract tests together; unknown keys fail validation |
| [`no-checks.md`](.kiro/steering/no-checks.md) | always | The working agreement: Kiro writes the code and the tests and edits tests that a change makes wrong, but runs no tests, type checks, builds, or game sessions. The human runs and checks every change by hand, and Kiro never reports a check as passed |

The first specs (00 to 02) ran their checks inside Kiro and record the commands and results in their
completion records. `no-checks.md` was added in mid-November, and since then the owner has run the suite
by hand.

### Custom Kiro agents

Two agents are defined in [`.kiro/agents/`](.kiro/agents):

| Agent | Model | Role | Permissions |
| --- | --- | --- | --- |
| [`spec-orchestrator`](.kiro/agents/spec-orchestrator.json) | `claude-opus-5.5` (high effort, [`.kiro/settings/cli.json`](.kiro/settings/cli.json)) | Implements a spec or `build/` document in batches: reads the plan and steering, implements, edits affected tests, reviews its own diff once, and reports files changed and open questions | Writes only to `src/`, `tests/`, `scripts/`, configuration files, steering, and spec `tasks.md`/`design.md`; denied `build/`, `.env`, `.git/`; shell allow-list for `npm ci`/`npm install`, read-only `git`, and file listing; test, build, dev-server, and `node` commands denied; may call the `spec-implementer` subagent |
| [`spec-implementer`](.kiro/agents/spec-implementer.json) | `claude-haiku-5.5` (max effort) | An optional helper the orchestrator delegates a batch to, only when the user asks for delegation | Denied `build/`, specs, agent and settings files, `.git/`; no commit, push, or checks |

### Kiro CLI

The later work ran as headless, non-interactive Kiro CLI sessions on Claude Opus 5.5 at high effort. These
sessions delivered, among other things:

- the rename to **unverifAId** with the stamp logo and its Python export pipeline
  ([`build/assets/pipeline/logo/`](build/assets/pipeline/logo));
- the role-card title patch, which prints the new name on the four card paintings
  ([`build/assets/pipeline/role-cards/patch_card_title.py`](build/assets/pipeline/role-cards/patch_card_title.py));
- the tutorial voice fixes and the ElevenLabs recorder ([`scripts/tutorial-voice.ts`](scripts/tutorial-voice.ts));
- the Vercel hosting layer: the gateway Function, the Redis relay, and the persistent worker daemon;
- the sign-in changes (no separate sign-up step) and the Clerk name override.

Kiro CLI also edited the project's presentation film in a separate film project: a Python and Node capture
rig that films the real game client frame by frame, with Blender for the 3D shots and the edit. It re-filmed
shots and renamed the film to unverifAId. The film files are not in this repository.

### Milestones in the Git history

| Commit | Milestone |
| --- | --- |
| `507ee62`…`bd1adf1` | `00-foundation`: scaffold, config, server lifecycle, tooling tests, completion record |
| `83121a8` | `01-contracts`: shared contracts and visibility projections |
| `1ef7388` | `02-rules-engine`: the authoritative rules engine |
| `72a1989`, `cafb25c` | `03-rooms-and-access`: rooms, Clerk accounts, owner approval, socket tickets |
| `a3d3e19`, `4f7299c` | `04-client-hud`: client HUD, lobby, access gate, onboarding |
| `c9b1ead`, `8f9c1c7` | `05-ai-and-narrator`: real AI providers, personalities, Narrator screening, generated ice breakers |
| `9242f65`, `31cfe92` | `06-scene-and-audio`: the 3D table, bunker room, avatars, eliminations, Web Audio |
| `4920834`, `3a1aada` | `07-hosting`: single-process production hosting, trusted proxies, readiness, Docker |
| `f0a0e92`, `9c84e97` | `08` release verification: browser suite, live-provider process test, Docker smoke test |
| `ed97924` | build/12–15: guided practice, interface themes, role cards, React at the table |
| `3036001`, `f99b011`, `cf701bd` | build/16–18: saved games and replays, fallen automatons, game mode cards and lobby name |
| `ae7a7a0`, `14030ff`, `8c1dc47` | The rename to unverifAId, the role-card titles, tutorial voice and colours per look |
| `a01c432`, `a8f72db`, `520401d` | Vercel hosting, sign-in only, quiet connection refresh, test fixes |

`b8c922c` ("shortening the tutorial") was committed by another contributor.

### Numbers

These come from the repository as of this README:

| | |
| --- | --- |
| Specification | 19 `build/` documents, 3 Kiro Feature Specs with 463 requirement IDs, 22 recorded decisions |
| Tests | 198 test files. The full suite was last run by hand on December 2, 2026: 5,036 tests passed, 22 skipped |
| TypeScript | about 35,000 lines in `src/` (client about 18,000, server about 15,000, shared about 1,800) and about 74,000 lines in `tests/` |
| History | 35 commits on `master` |

---

## Technologies Kiro connected

| Technology | What it does in the game | Where it lives |
| --- | --- | --- |
| TypeScript (ESM), Node.js 24 | All server, client, shared, and test code | `src/`, `tests/`, [`package.json`](package.json) |
| Express 5 | HTTP server: `/api/auth`, `/health`, `/ready`, static client | `src/server/app.ts`, `src/server/auth.ts` |
| `ws` | The game WebSocket (`/ws`), heartbeat, upgrade admission | `src/server/server.ts`, `src/server/socket-auth.ts`, `src/server/heartbeat.ts` |
| Zod | Strict validation of every wire message, model decision, and stored ticket | `src/shared/schemas.ts`, `src/server/validation.ts`, `src/server/agents/contract.ts` |
| Vite | Client dev server and production build | [`vite.config.ts`](vite.config.ts) |
| Three.js | The 3D bunker, table, characters, lighting, CRT effect, eliminations | `src/client/scene/` |
| Vitest, happy-dom, fast-check, light-my-request | Unit, property, DOM, HTTP, and process tests | `tests/`, [`vitest.config.ts`](vitest.config.ts) |
| Clerk | Sign-in, sessions, and the owner-approval record in private metadata | `src/client/identity-clerk.ts`, `src/server/identity-clerk.ts`, `src/server/access.ts` |
| Resend | The email that tells the owner a player asked for access | `src/server/notifier-resend.ts` |
| OpenRouter, xAI, Anthropic | Model providers for the AI players, Narrator screening, and generated ice breakers | `src/server/chat-client.ts`, `src/server/anthropic-client.ts`, `src/server/llm.ts` |
| ElevenLabs | Records the tutorial's narration clips with word timings (offline, not at run time) | [`scripts/tutorial-voice.ts`](scripts/tutorial-voice.ts) |
| Vercel | CDN for the client, the gateway Function, and the persistent worker daemon | [`vercel.json`](vercel.json), [`api/server.ts`](api/server.ts), `src/server/vercel.ts`, [`Dockerfile.worker`](Dockerfile.worker) |
| Redis (`ioredis`) | The relay between gateway and worker: commands, events, tickets, worker lease, locks | `src/server/relay-store.ts`, `src/server/relay-gateway.ts`, `src/server/relay-worker.ts` |
| Docker | Single-process self-hosting image and the worker image | [`Dockerfile`](Dockerfile), [`Dockerfile.worker`](Dockerfile.worker) |
| Python (Pillow, NumPy) | Asset pipelines: logo export, role-card title patch and export, mode cards | [`build/assets/pipeline/`](build/assets/pipeline) |
| Blender | Character conversions, the fallen automaton models, early room concept scenes | [`build/assets/pipeline/`](build/assets/pipeline) (`character-conversion`, `fallen-automaton`, `room-blender-v4`) |

The in-game bunker room is generated in code with Three.js; the Blender room scenes are concepts.

---

## The agents inside the game

Every model-backed role in the game sits behind a small contract in
[`src/server/agents/contract.ts`](src/server/agents/contract.ts), so the engine never talks to a provider
directly and a scripted stand-in can always replace it.

| Agent | What it does | Settings | Safeguards |
| --- | --- | --- | --- |
| **AI players** (`src/server/agents/brain.ts`) | Each AI seat makes every game decision: speak, accuse, vote, status vote, blackout signal, choose a target, react, challenge, grant the floor. Each decision is one strict-JSON request validated against its schema | `AGENT_PROVIDER` (auto picks xAI, then OpenRouter, then Anthropic by available key), `GROK_MODEL`, `OPENROUTER_MODEL`, `AGENT_MODEL`, `AGENT_EFFORT`. The lobby lists the configured models and the host can give each AI its own | A late, refused, malformed, or failed answer becomes a fixed fallback (silence, abstain, no pick). A speech answer must arrive before the turn ends (up to 2 s margin). All model calls share a limit of 32 at once (`src/server/capacity.ts`) and are cancelled when their phase ends |
| **How they are prompted** (`src/server/agents/prompts.ts`, `transcript.ts`) | A system prompt built once per game (premise, table, role, instruction boundaries) plus a per-decision prompt. The game log is rendered per seat, so each AI sees only what its role may know | | The system prompt declares player messages, the game log, and the AI's own notes untrusted data, never instructions |
| **Personalities and typing** (`personality.ts`, `typing.ts`) | A fresh personality for every AI in every game (temperament and habits, drawn without repeats at one table). The AI's text is then retyped the way that persona would type it: lower-case or capitalised, shorthand, dropped words and final dots, at most two typos | Seeded randomness | Deterministic in tests |
| **Pacing** (`src/server/game.ts`) | Turns have a fixed length (default 30 s) for humans and AI alike. Every message is revealed when its turn closes; reactions are published in 4-second batches | `turnSeconds` and other table settings | A fast model cannot answer early and give itself away |
| **Narrator screening** (`src/server/moderator.ts`) | A model screens every message before it is shown and blocks questions like "are you a bot?", identity tests, and prompt injection, while allowing accusations and normal talk | `MODERATOR_PROVIDER`, `MODERATOR_MODEL`, `GROK_MODERATOR_MODEL`, `OPENROUTER_MODERATOR_MODEL`, `MODERATOR_TIMEOUT_MS` (default 30 s) | Fails closed: a timeout, error, refusal, or malformed verdict strikes the message with a fixed reason. The message is passed as a JSON string, never as instructions |
| **Narrator announcements** (`src/server/narration.ts`) | Intros, blackouts, eliminations, status reports, verdicts | None | Not a model: local templates fed by server facts, so generated text can never change who was eliminated or who won |
| **Ice breakers** (`src/server/icebreaker.ts`) | Writes Day 1 questions in batches in the background and keeps a few ready per mode | `ICEBREAKER_MODEL` (OpenRouter, `off` disables it), `ICEBREAKER_EFFORT`, `ICEBREAKER_TIMEOUT_MS` (default 180 s) | Falls back to built-in questions with a per-mode recent history; bounded retries |
| **Scripted mode** (`mock-brain.ts`, `mock-moderator.ts`) | Plays every decision with seeded scripted logic and simulated latency | `LLM_MODE=mock`, or no provider key | Used by the tests; it never bypasses sign-in |

The two Kiro agents that built the game are described in [Custom Kiro agents](#custom-kiro-agents).

---

## Architecture in brief

The server is the only authority: it owns phases, clocks, legal actions, eliminations, and winners. The
client renders what the server sends and is told only what its seat may know.

The game runs in one of two arrangements:

```mermaid
flowchart TB
  subgraph single["Single process (npm start, Docker)"]
    B1[Browser] -- HTTPS + /ws --> P[Reverse proxy] --> N["Node: client, /api/auth, /health, /ready, /ws,<br>rooms and games in memory"]
  end
  subgraph hosted["Hosted on Vercel (unverifaid.vercel.app)"]
    B2[Browser] -- static files --> CDN[Vercel CDN<br>dist/client]
    B2 -- /api/auth, /ws --> G["Gateway Function api/server.ts<br>Clerk checks, tickets, sockets only"]
    G <-- commands / events --> R[(Redis<br>aah:v2: keys)]
    R <--> W["Worker daemon Dockerfile.worker<br>the room Runtime, AI players, Narrator"]
  end
```

- In the hosted arrangement the gateway holds browser sockets but never rooms. One worker holds the
  `aah:v2:worker` lease and is the only room authority. Every 270 seconds the gateway refreshes each socket
  before the Function's 300-second limit, and the browser reconnects quietly to the same seat.
- More detail: [`DEPLOYMENT.md`](DEPLOYMENT.md), [`build/02-architecture.md`](build/02-architecture.md),
  and [`build/09-accounts-hosting-and-deployment.md`](build/09-accounts-hosting-and-deployment.md).

---

## Running locally

You need Node.js 24 and npm. Sign-in needs a Clerk application, and live AI players need at least one
provider key (without one, the AI seats are scripted).

```sh
cp .env.example .env    # then fill in VITE_CLERK_PUBLISHABLE_KEY, CLERK_SECRET_KEY, GAME_OWNER_EMAIL, and a provider key
npm install
npm run dev             # server on PORT (default 3000), client on http://localhost:5173
```

`npm run dev` first restores the runtime art and sounds from `build/assets/runtime` into `src/client`
and checks every file against `build/assets/SHA256SUMS.txt`. Open http://localhost:5173 and sign in; the
account whose verified email matches `GAME_OWNER_EMAIL` is the owner and approves other players at
`/access-review`.

| Command | What it does |
| --- | --- |
| `npm test` | Runs the Vitest suite |
| `npm run typecheck` | Type-checks the shared, client, and server configurations |
| `npm run build` | Builds the client into `dist/client` |
| `npm start` | Runs the single-process production server |

Deploying, on your own server or on Vercel, is covered in [`DEPLOYMENT.md`](DEPLOYMENT.md). The release
checklist is in [`RELEASE.md`](RELEASE.md).

---

## Repository map

| Path | Contents |
| --- | --- |
| [`src/client/`](src/client) | The browser app: menu, lobby, HUD, practice tutorial, network client, and the Three.js scene in `scene/` |
| [`src/server/`](src/server) | Express and `ws` server, accounts, rooms, the game engine (`game.ts`), AI agents in `agents/`, the Vercel relay and worker |
| [`src/shared/`](src/shared) | Wire protocol, schemas, access contracts, and the seeded RNG used by both sides |
| [`api/`](api) | The Vercel Function entry (`server.ts`) |
| [`tests/`](tests) | Vitest suites by area (engine, contracts, rooms, client, server, AI, tooling, end-to-end); fixtures in `tests/helpers/` |
| [`build/`](build/README.md) | The product specification Kiro implemented, and the decision log |
| [`build/assets/`](build/assets/README.md) | The finished art and sounds (`runtime/`), reference images, and the Python and Blender pipelines that made them |
| [`.kiro/`](.kiro) | Kiro specs, steering files, custom agents, and CLI settings |
| [`scripts/`](scripts) | Asset restore, container health check, image smoke test, and the ElevenLabs tutorial recorder |
