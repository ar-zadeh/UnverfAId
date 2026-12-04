# unverifAId: new project specification

Build a multiplayer social deduction game in which humans and AI share a table
and one entire kind of player is in disguise. These documents define a **new
project to implement in Kiro**, beginning with an empty workspace. Create the
source, tests, and configuration described here. Do not build or acquire the
art: every model, texture, image and sound is already supplied in
[assets](assets/README.md) and is copied in, not authored.

The product combines an authoritative TypeScript server, timed conversation,
private roles, a Narrator, and a 3D bunker setting. Detailed rules, prompts, wire
messages, and interface behavior are requirements. Module paths describe the
proposed organization; they do not imply files already exist.

## Start in Kiro

Use focused Feature Specs with explicit dependencies and observable completion
criteria.

1. Read [the Kiro workflow](00-kiro-implementation.md) and use its kickoff prompt.
2. Follow [project setup](01-project-setup.md) in an empty workspace.
3. Establish [architecture](02-architecture.md) and the
   [protocol contract](04-protocol-and-state.md) before engine/client work.
4. Load only the domain sections needed by the active task.
5. Use [verification requirements](10-test-suite.md) and the
   [decision ledger](11-decisions-and-release-gates.md) before closing each spec.

The first playable milestone uses deterministic mock AI and placeholder art.
The finished art is in [assets](assets/README.md), ready to copy into the project.
Live models, finished assets, and hosting follow once the rules and privacy
boundaries work. Mock AI does not bypass account access in a running application.

## Product invariants

Preserve these requirements across every feature:

- Support 4–16 seats and both modes: AI in disguise and humans in disguise.
  Humans form one team; AI form the other.
- The server owns phases, clocks, legal actions, eliminations, and winners.
- Another player's kind and role stay hidden until game over, including after
  elimination. Role-specific information goes only to authorized recipients.
- Mask model latency with full-length turns, timed reveals, grouped reactions,
  fixed challenge windows, and synchronized vote displays.
- Humans see the latest message without a conversation history; AI receive
  only the transcript their role permits.
- Validate model decisions and screening. Use deterministic factual narration.
- Cancel superseded work and ignore late results. Failed decisions become
  silence or abstention; failed screening blocks the message.
- Keep the HUD usable when optional assets or audio fail.

## Domain specifications

Use each document for its assigned responsibility, rather than attaching the
whole folder to every Kiro session.

| Document | Responsibility |
| --- | --- |
| [Setup](01-project-setup.md) | Tooling, scripts, environment template, first run |
| [Architecture](02-architecture.md) | Components, proposed modules, dependencies |
| [Rules](03-game-rules.md) | Settings, roles, phases, timing, actions, wins |
| [Protocol](04-protocol-and-state.md) | Validated messages and state visibility |
| [AI](05-ai-players-and-prompts.md) | Providers, decisions, personalities, transcript, prompts |
| [Narrator](06-narrator-screening-and-icebreaker.md) | Screening, announcements, questions, fallbacks |
| [Client](07-client-app-and-hud.md) | Screens, controls, onboarding, preferences, audio |
| [Scene](08-3d-scene-and-assets.md) | Art direction, camera, lighting, animation, asset sourcing |
| [Interface themes](13-interface-themes-and-role-chip.md) | The Lamplight, Crimson and Phosphor looks, the first-visit look picker, and the shrinking role chip |
| [Role cards and speaking order](14-role-cards-and-speaking-order.md) | The illustrated role cards at the deal and in the role chip, an AI opening every day when the humans are in disguise, and the lobby's Main menu button |
| [React at the table and the role sheet](15-react-at-the-table-and-role-sheet.md) | The "React at the table" setting (thumbs under messages, the ice breaker card that shrinks into the panel, challenges on the characters), the shorter role sheet that never names partners, the empty intro panel and the "Pretend to be an AI" notice |
| [Saved games and replays](16-saved-games-and-replay.md) | Every game saved in the player's browser, the shared `aah-replay` file format, the Saved games menu option, and anonymous replays with a control bar and a clean view for recording |
| [Game modes and the lobby name](18-game-modes-and-lobby-name.md) | The two named modes (AI in Disguise, Humans in Disguise) as picture cards on a "Who wears the mask?" screen that creates the table, the lobby name asked once on the first visit, and every table starting at its mode's smallest size |
| [Fallen automatons](17-fallen-automatons.md) | Three wrecked robots on the bunker floor at tables of up to 13 seats: the model files, their placement, the room reflection on their metal, background loading and disposal |
| [Lowercase and colloquial AI](19-lowercase-and-colloquial-ai.md) | Every message shown in lowercase, a human opening every day when the AI are in disguise, the AI copying how the table types, colloquial English without game jargon, and ice breaker answers picked from four |
| [The last message](20-the-last-message.md) | The AI give the message that appeared as their turn began little weight unless it attacks them, as people who typed before it appeared do |
| [Pleading hands](21-pleading-hands.md) | The vote-out plea's arms keyed as chest-space directions and aimed on the rig, so the hands rise in front of the chest instead of into the body, and the arms' hand-off into the fall |
| [Hosting](09-accounts-hosting-and-deployment.md) | Accounts, sockets, capacity, environment, deployment |
| [Verification](10-test-suite.md) | Tests to implement and acceptance evidence |
| [Assets](assets/README.md) | The finished models, textures, sounds and images, reference art, and the scripts that made them |

## Requirement authority

The rulebook owns gameplay; the protocol owns wire fields and visibility.
Prompts, UI, scene effects, and tests must agree with those contracts. The
[decision ledger](11-decisions-and-release-gates.md) resolves listed choices.
Record other conflicts in the active spec and resolve them before dependent work.

Generated Kiro requirements, design, and tasks implement these inputs. When a
reviewed decision changes the product, update the domain document, generated
spec, and tests together. Private methods, object layouts, and rendering
techniques are design guidance unless explicitly marked as public contracts.

## Glossary

Use these terms in the interface, prompts, tests, and code.

| Term | Meaning | Identifier |
| --- | --- | --- |
| Infiltrators | The entire kind of player in disguise | `team: 'infiltrator'` |
| Hunters | The other kind, including Guardian and Examiner | `team: 'hunter'` |
| AI in disguise / humans in disguise | The two modes | `infiltratorSide: 'ai' \| 'humans'` |
| Guardian | Hunter who shields a player | `role: 'guardian'` |
| Examiner | Hunter who privately learns a player's kind | `role: 'examiner'` |
| Mastermind | Infiltrator whose choice determines the attempted erasure | `mastermindSeat` |
| Erase / Suggest | Mastermind order / partner suggestion | `order: 'erase' \| 'suggest'` |
| Blackout / Lights on | Private actions / public resolution | `blackout`, `lights_on` |
| Accusations / Trial / Final vote | Daytime elimination stages | `day_accuse`, `day_trial`, `day_vote` |
| Status report | One of two living-team-count announcements | `STATUS_REPORT_LIMIT` |
| Challenge | Request to answer out of turn | `challenge`, `grant` |
| Ice breaker | Narrator's Day 1 opening question | `icebreaker` |
| Narrator | Referee for screening and announcements | Screening/narration services |
| Codename | Public name assigned to a seat | `codename` |

## Completion standard

A feature is complete when required acceptance criteria have passing evidence,
visibility boundaries are tested, and its spec reflects the delivered behavior.
Record unperformed browser, provider, asset, or hosting checks as pending; do not
claim they passed because automated tests succeeded.
