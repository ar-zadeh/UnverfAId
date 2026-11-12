# 00 — Implement the project with Kiro

Use this document to turn the product specifications into a sequence of
reviewable Kiro Feature Specs. The application is a new project. Kiro's coding
agents implement it; the AI players and Narrator described in sections 05–06
are application services with their own prompts and credentials.

This is an implementation playbook, not generated or completed Kiro specs.
Create the artifacts in the new workspace as each milestone starts.

## 1. Start with this prompt

Open an empty project containing this specification folder at `docs/build/`.
Choose **Spec**, create a **Feature Spec**, and use Requirements-First for the
foundation. Paste the following prompt:

```text
Create a new project called AI Against Humanity from the specifications in
docs/build. Begin with the Feature Spec 00-foundation.

First read docs/build/README.md, 01-project-setup.md, 02-architecture.md,
and 11-decisions-and-release-gates.md. Treat all listed application paths as
files to create. The documentation is the product brief; do not assume any
application source, test suite, credentials, or infrastructure exists. The one
exception is art: `docs/buuild/assets/` already holds every finished model,
texture, image and sound. Copy it in (see its README); never generate, draw,
model, download or re-license those files.

Generate .kiro/specs/00-foundation/requirements.md, design.md, and tasks.md.
Limit this spec to the project scaffold, compatible locked dependencies,
separate browser/server TypeScript configurations, dev/build/test scripts,
a browser shell, a health route, environment template, and meaningful smoke
tests. Do not implement game rules or live service integrations in this spec.

Use stable requirement IDs and EARS-style acceptance criteria. Every task
must name its dependencies, owned files, requirement IDs, verification, and
observable completion condition. Keep required tests as required tasks.
Review requirements and design before implementation. Identify unresolved
product decisions without expanding the scope of this milestone.

Use mock providers in early milestones. The supplied assets may be copied in at
any point; procedural characters remain the required fallback. Automated tests
must not call paid models or require production credentials. Account fixtures
are test-only; they must never become a running-server authentication bypass.
```

Kiro Feature Specs contain requirements, design, and tasks. Use their review
stages to establish the contract before executing tasks. This project's
milestone decomposition is a project recommendation, not a requirement imposed
by Kiro. [Kiro specs](https://kiro.dev/docs/specs/)

## 2. Follow the dependency plan

Create one spec per milestone. The section references below are context routes,
not instructions to load every referenced document in full on every turn.

| Spec directory | Prerequisites | Focused inputs | Completion gate |
| --- | --- | --- | --- |
| `00-foundation` | None | README, 01, architecture overview | Install, smoke test, typecheck, browser build |
| `01-contracts` | Foundation | 04; settings/visibility in 03; account and Brain interfaces in 09/05 | Typed messages, strict schemas, visibility matrix, shared interface fixtures |
| `02-rules-engine` | Contracts | Relevant phases in 03; transcript/mock contracts in 05; fixed narration in 06 | Deterministic complete games, both modes, privacy/deadline/cancellation tests |
| `03-rooms-and-access` | Contracts; engine for game integration | Account/socket/room sections in 09; lobby rules in 03; transport in 04 | Authenticated create/join/play, host rules, tickets, replacement/reconnect, capacity |
| `04-client-hud` | Contracts; rooms/access for integration | 07 by screen or phase; matching state fields in 04 | A full game playable through HUD; role privacy, input, clocks, onboarding |
| `05-ai-and-narrator` | Contracts and engine | 05/06 by provider or decision; corresponding rule sections | Schema/deadline/failure tests, all wrapper methods, configured live smoke test |
| `06-scene-and-audio` | Contracts and client HUD | 08 by subsystem; audio/preferences in 07 | Scene at 4/8/16 seats, event timing, fallbacks, asset provenance |
| `07-hosting` | Integrated account/client/game flow | Deployment/environment sections in 09 | Single-process production smoke; optional distributed-host checks if selected |
| `08-release-verification` | Selected release features | Acceptance matrix in 10 and ledger in 11 | All required automated, browser, media, and hosting evidence |

After contracts are settled, pure rules and account foundations can run in
parallel with separate file ownership. The HUD can initially use typed state
fixtures. Live provider work and scene polish can proceed in parallel once the
mock game is stable. Integration gates still require their real dependencies.

Use a Design-First spec only for a focused technical feasibility question, such
as a hosting provider's gateway/worker arrangement. Keep it separate from
unrelated product features. After an accepted requirement change, revise the
design and use **Sync Files** to reconcile tasks.
[Spec iteration](https://kiro.dev/docs/specs/best-practices/)

## 3. Keep context focused

Each task needs a small set of authoritative inputs. Before implementation,
write a context note in its design or task description containing:

- The exact document sections and requirement IDs it implements.
- The public types/interfaces it consumes and the files it may change.
- The other spec or task that supplies each dependency.
- The acceptance examples and failure cases that prove completion.
- Any unresolved decision that blocks this task rather than the whole project.

Read large UI, scene, and prompt documents by the named subsystem. Load a full
canonical prompt when editing that prompt; keep unrelated prompts out of the
session. Read test requirements for the active behavior rather than asking an
agent to memorize the complete verification plan.

Do not put whole domain documents, generated assets, model binaries, or the
entire test specification into always-on steering. Keep a short project summary
always available and open detailed material on demand. Do not attach `#codebase`
as a substitute for explicit requirements in an empty project.

## 4. Create small steering files

During foundation setup, create `.kiro/steering/product.md`, `tech.md`, and
`structure.md`. The following examples are templates for that new workspace;
they do not install configuration in this repository.

Use this content for `product.md`:

```markdown
---
inclusion: always
---
# Product
Build AI Against Humanity as a new multiplayer browser game.
The rulebook owns gameplay; the protocol owns wire fields and visibility.
Preserve both modes, 4–16 seats, hidden roles until game over, fixed timing,
latest-message-only human UI, and role-filtered AI transcripts.
Facts and winners come from server logic, never generated narration.
Read docs/build/README.md and the active domain sections when needed.
Track product choices in docs/build/11-decisions-and-release-gates.md.
```

Keep `tech.md` short: Node 24.x, TypeScript/ESM, Vite, Express/WebSocket,
Three.js, Zod, deterministic Vitest fixtures, dependency boundaries, and the
implemented scripts. Keep `structure.md` to module responsibilities, the active
spec, and contract ownership. Avoid duplicating the full architecture.

A focused `protocol.md` can use conditional inclusion:

```markdown
---
inclusion: fileMatch
fileMatchPattern: ["src/shared/**/*.ts", "src/server/validation.ts", "src/client/net.ts"]
---
# Protocol changes
Read the relevant sections of docs/build/04-protocol-and-state.md.
Update schema, sender, receiver, and contract tests together.
Unknown keys fail; documented reserved fields remain inert.
Test public/private projections across roles, modes, phases, and reconnects.
```

Steering supports `always`, `fileMatch`, and manual inclusion. Use manual
guidance for occasional release or asset work. Check effective resources when
using custom agents; inheritance varies across documented versions.
[Steering configuration](https://kiro.dev/docs/steering/)

## 5. Make tasks independently verifiable

Give each requirement a stable identifier, such as `WIRE-PRIV-01` or
`TURN-REVEAL-01`. A useful acceptance criterion is:

> WHEN a player is eliminated before game over, THE server SHALL keep that
> player's kind and role absent from public state and public event payloads.

The associated task must implement and test that behavior in both modes,
including an elimination event and a reconnect snapshot. Prefer behavioral
evidence over source-text matches, private field names, or a historical number
of test files.

Use this task shape in each generated `tasks.md`:

```markdown
- [ ] Implement elimination visibility projection.
  - Depends on: shared state schemas and deterministic player fixture.
  - Requirements: WIRE-PRIV-01; game-over reveal requirement.
  - Owns: server state projection and its behavioral tests.
  - Verify: eliminate a player in both modes; inspect every recipient's state
    and events; reconnect; finish the game and verify the final reveal.
  - Done: all assertions pass, no private role leaks, contract docs agree.
```

Mark gameplay, privacy, account, and release checks as required tasks. Use
optional tasks only for genuine enhancements outside the selected release.
Run focused tests during each task; run the complete suite, typecheck, and build
at integration gates.

## 6. Use parallel agents and hooks deliberately

Assign bounded roles such as rules implementer, UI implementer, scene
implementer, or read-only contract reviewer. Supply each with its scoped inputs
and owned files. Reviewers must report evidence and actionable findings rather
than rewrite another agent's work at the same time.

Shared protocol, package manifests, and central runtime wiring need one editor
at a time. A subagent task is not isolated merely because it has separate chat
context. Use Kiro's task dependencies to schedule concurrent work only after
contracts are established. **Run all Tasks** uses dependency waves.
[Task execution](https://kiro.dev/docs/specs/)

Add automation only after its command exists. An optional IDE hook can run
typechecking after a spec task; create and validate the hook through the
installed Kiro UI/schema. Use focused tests for affected behavior and the full
suite at milestone boundaries. Do not run an expensive full suite after every
file save or create hooks that recursively edit their own inputs. Current
event-driven hooks run in IDE/CLI, not Web.
[Kiro hooks](https://kiro.dev/docs/hooks/)

MCP, Powers, skills, and background workflows are optional helpers. Add an
integration only when an implementation task needs it—for example, browser
verification. Asset authoring is not needed: the assets are supplied. They are not dependencies of the game runtime.

## 7. Protect execution boundaries

Keep credentials and bulky authoring files out of routine agent context. A
starting `.kiroignore` in the new workspace can include:

```gitignore
.env
.env.*
!.env.example
game-access.config.json
node_modules/
dist/
.tmp/
recordings/
trailer/
docs/build/assets/
*.blend
*.blend1
```

Keep runtime manifests and license notes readable. Kiroignore covers supported
IDE/CLI operations, not every external tool or cloud surface. Store secrets in
the appropriate local/provider environment and keep permission rules separate
from product instructions. [Kiroignore](https://kiro.dev/docs/kiroignore/)

Use Git checkpoints between milestones. Kiro checkpoints do not capture all
shell/MCP edits. Cloud sessions clone repository content; selecting a repository
does not transfer uncommitted local source or assets.
[Checkpoints](https://kiro.dev/docs/checkpoints/),
[cloud sessions](https://kiro.dev/docs/cloud-sessions/)

## 8. Close a spec with evidence

Record requirement IDs implemented, files changed, commands run with outcomes,
browser scenarios checked, and remaining decisions. Keep `requirements.md`,
`design.md`, and `tasks.md` aligned. Never mark a pending service integration,
missing licensed asset, or unperformed hosted check as verified.

Use [the verification plan](10-test-suite.md) for test coverage and
[release gates](11-decisions-and-release-gates.md) for cross-feature completion.
The next spec begins from that recorded state rather than from a fresh,
unbounded instruction to build the whole game.
