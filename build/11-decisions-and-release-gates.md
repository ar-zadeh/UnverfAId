# 11 — Product decisions and release gates

Use this ledger when generating Kiro requirements. It separates intentional
product choices from correctness requirements so implementation does not
silently change the game or treat defects as required behavior.

The defaults below are the proposed starting decisions for the new project.
Review them in the owning Feature Spec. A changed default must update the
rulebook, relevant prompts/UI, and tests before dependent tasks proceed.

## 1. Product defaults

Record the accepted choice in each owning spec's design. These choices do not
block unrelated foundation work.

| ID | Starting decision | Reason and implementation consequence | Owning spec |
| --- | --- | --- | --- |
| D-01 | Status reports are a host setting (`statusReports`), **off by default**, and never on Day 1. When the host turns them on, offer the vote every morning from Day 2 while reports remain | The game opens straight into the discussion unless the table asks for reports. On Day 1 nobody has been voted out yet, so a report would only repeat the counts everyone was dealt; in a blackout-first game the only loss so far is a Hunter everyone saw erased. From Day 2, keep a consistent morning sequence; accepting a report still consumes one of the two reports | `02-rules-engine`, `04-client-hud` |
| D-02 | Number blackouts by the day they lead into | A day-first game starts with Blackout 2; explain this consistently in narration/tutorials | `02-rules-engine` |
| D-03 | Preserve a minimum response window per accused | Total final-vote duration can exceed nominal `voteSeconds`; show actual server deadlines | `02-rules-engine`, `04-client-hud` |
| D-04 | Offer the guided practice tutorial on a first visit, and on request | A first visit (signed in, no saved room, tutorial not yet seen) opens the welcome dialog, which offers the practice game; Skip records the tutorial as seen (`aah.tutorialSeen`, version 12). How to play, the lobby link and the in-game `?` reopen it at any time. First-game contextual guidance follows its own preference/state rules ([build/12](12-guided-practice-tutorial.md)) | `04-client-hud` |
| D-05 | Use a fixed surveillance view in automatic camera mode | The speaker spotlight follows the speaker; camera movement is reserved for documented Find me/elimination behavior | `06-scene-and-audio` |
| D-06 | Play menu music only in the landing/menu experience | Proposed audio default: stop or fade on entry to lobby/game; phase audio remains separate | `04-client-hud`, `06-scene-and-audio` |
| D-07 | Use Narrator-consistent bunker signage | Keep the industrial surveillance art direction without introducing an unexplained alternate referee/story | `06-scene-and-audio` |
| D-08 | Deliver single-process hosting first | Distributed gateway/Redis/worker hosting is a separate selected deployment milestone; it was selected for Vercel in D-22 | `07-hosting` |
| D-09 | Keep explicitly reserved wire fields inert | `say.pointAt`, gesture target input, and reveal pointing have no daytime gameplay effect; undocumented keys still fail validation | `01-contracts` |
| D-10 | Render the CRT picture at 720 lines with smooth edges and colour gradients, gentle scanlines and colour fringing, and the same glow | The "CRT screen" setting keeps its place and default (on). The 3D picture is multisampled and enlarged with linear filtering instead of square pixels; the palette has 64 levels per channel; the scanline overlay peaks at 9% black; colour fringing is 1 texel at the middle of each screen edge; the glow keeps its threshold, strength and on-screen size | `06-scene-and-audio`, `04-client-hud` |
| D-11 | Offer three interface looks (Lamplight, Crimson, Phosphor) and ask for one on the first visit | `uiTheme` in `aah.preferences` starts `null`; a first visit with no room opens the look picker before the practice invitation, and closing it by any route saves the selected look. Lamplight shows until then and stays the original look. Themes restyle DOM only: the 3D room and the main menu look the same in all three. The role card shrinks to the role chip as soon as the dealt card is dismissed; the 15-second countdown applies only when no card was dealt (a reload mid-game) ([build/13](13-interface-themes-and-role-chip.md), [build/14](14-role-cards-and-speaking-order.md)) | `04-client-hud` |
| D-12 | Turn the CRT screen off on a device without a graphics card | At start-up `gpu.ts` opens one throwaway WebGL context. A context that fails `failIfMajorPerformanceCaveat`, a software renderer name (SwiftShader, llvmpipe, softpipe, Microsoft Basic Render Driver) or no WebGL at all means no graphics card: the scene renders without the CRT pipeline, `html.crt-on` is not set, and the "CRT screen" row in Settings shows off, cannot be changed and says why. The saved `crt` preference is kept. An unexpected error during the check counts as a graphics card | `04-client-hud`, `06-scene-and-audio` |
| D-13 | The illustrated role cards follow the restored-asset rule, like the models and textures | The source PNGs are in `build/assets/reference/role-cards/` (made from the paintings in `original/` by `patch_card_title.py`, which prints "unverifAId" in place of the old name, D-20), the export script is in `build/assets/pipeline/role-cards/`, and the eight web files are in `build/assets/runtime/public/cards/`, listed in `build/assets/SHA256SUMS.txt`. `npm run assets:restore` copies and verifies them into `src/client/public/cards/`, which is gitignored and not committed. The build packages all eight under `cards/` (Q-16, Q-17). There is no Examiner picture: its card is drawn in HTML ([build/14](14-role-cards-and-speaking-order.md)) | `04-client-hud` |
| D-14 | "React at the table" is on by default: the thumbs sit under the message bubble, the ice breaker question opens as a card in the middle and shrinks into the action panel after 5 s, and the challenge button and "Give the floor" pop-ups sit on the characters | Only where the controls sit changes; the protocol and the rules do not. Table mode needs the setting or practice, and the 3D scene (`SceneView.supportsTableActions`): practice always teaches the default interface, and its ice breaker card waits for its lesson instead of a 5 s timer; the 2D fallback keeps every control in the panel ([build/12](12-guided-practice-tutorial.md) §17). The role sheet is short (kind, Objective, Ability, findings, the latest approved status report) and never names partners or the Mastermind, not even during a blackout: Infiltrators learn their partners from the blackouts. The intro has no action panel. The browser bot clicks either copy of each control ([build/15](15-react-at-the-table-and-role-sheet.md)) | `04-client-hud`, `06-scene-and-audio` |
| D-15 | Save every game a player takes part in in their own browser, and replay it as an onlooker | Saves are client-side because hosted worker files are ephemeral and cannot be fetched, so the server writes nothing. Only the public stream is kept (`pub` and the public messages; never `priv`, notices or blackout signals), so a replay is anonymous until the final reveal, whoever recorded it. The `aah-replay` file format is shared and versioned (`version: 1`), and a file is validated when it is opened. IndexedDB keeps the newest 40 games; without it there is no recorder and the menu says so, while downloaded files still open. Replays hide every control and offer a clean view for screen recording. No protocol, server or rule change ([build/16](16-saved-games-and-replay.md)) | `04-client-hud` |
| D-16 | Three fallen automatons lie on the bunker floor in every game of up to 13 seats, as set dressing | They are not tied to eliminations, to any player or to the game's state, and never block a click (picking stays character-only). At 14–16 seats the larger seat ring leaves no clear floor where they lie: the hatch frames reach them from 14 seats (`hands_extended`), 15 (`headless`) and 16 (`default`), so there the whole group is hidden (`AUTOMATON_MAX_SEATS = 13`). The models have no textures: flat PBR factors keep all three poses at 2.95 MB, and the metal gets the room reflection through `Surfaces.reflect`. They load in the background and are optional to play: a failed load leaves a bare floor and one console warning. The files follow the restored-asset rule (`build/assets/runtime/public/models/fallen-automaton/`, listed in `SHA256SUMS.txt`) ([build/17](17-fallen-automatons.md)) | `06-scene-and-audio` |
| D-17 | The two modes are named **AI in Disguise** (`'ai'`) and **Humans in Disguise** (`'humans'`), and New game opens on a picture card for each | The names say plainly who is pretending; the owner turned down vaguer names (Deep Fake / Deep Cover and others). New game opens its own screen, "Who wears the mask?", with two tall portrait cards floating over the blurred main menu (no panel). Clicking a card is the choice and creates the table at once in that mode. The AI in Disguise card says, in bold, that it needs at least 3 human players. The pictures follow the restored-asset rule (`build/assets/runtime/public/modes/`, source portraits in `reference/game-modes/`, export script in `pipeline/game-modes/`) ([build/18](18-game-modes-and-lobby-name.md)) | `04-client-hud` |
| D-18 | The player's name is a **lobby name**, asked once on the first visit, not at every table | The name is only ever shown in the lobby's player list; in a game every seat has a codename. A first visit asks "What should we call you?" before the look picker and the practice offer; Settings can change it; New game and Join no longer have a name field. Create or join without a saved name asks for it first, and dismissing the question falls back to "Player" ([build/18](18-game-modes-and-lobby-name.md)) | `04-client-hud` |
| D-19 | Every table starts at its mode's smallest size | `DEFAULT_CONFIG` is 3 humans and 1 AI (the smallest AI in Disguise table). Switching the mode, on a card or in the lobby, resets the human count to that mode's minimum (3 or 1, never below the humans already connected) and re-suggests the AI count, so Humans in Disguise starts at 1 human and 3 AI ([build/18](18-game-modes-and-lobby-name.md), rules 2.1 and 2.2) | `02-rules-engine`, `04-client-hud` |
| D-20 | The game is called **unverifAId** (lower-case u, capital A and I, lower-case d), and its logo is the red rubber-stamp word with a cream "AI" | Write the name exactly so in every title, label, prompt and doc; CSS never uppercases it (`.brand-name`). The main menu shows the stamp image (`logo.png`) instead of title text, and the favicon and HUD mark are the square stamp icon (`logo-icon.png`); the source art and its export script follow the restored-asset rule (`build/assets/reference/logo/`, `build/assets/pipeline/logo/`). Identifiers that saved data, the wire or hosting depend on keep the old prefix: the `aah.*` storage keys, the `aah-saved-games` database, the `aah-replay` file format, the `aah-game` subprotocol, the `aah:v2:` Redis keys, `AAH_E2E`, the package name `ai-against-humanity` and the repository | `04-client-hud`, `05-ai-and-narrator`, `07-hosting` |
| D-21 | The practice tutorial's voice answers only to its own controls, and its cards name the colours of the interface look on screen | The voice button on the card (`aah.tutorialVoice`) and its speed pill are the only voice controls: the game's Sound on/off mutes music and effects, never the voice, and the volume slider sets its loudness but never below 20%, so a muted game is never a silent tutorial. A card whose colour words change with the look (the speaker card's name tag) has a text and a recorded clip per look (`speaker@crimson`); rings, markers and target buttons keep their colours in every look, so their words stay one text. Each card has its own number: no bot turn runs under a card ([build/12](12-guided-practice-tutorial.md) section 20) | `04-client-hud` |
| D-22 | The hosted game runs on Vercel in the distributed arrangement: Vercel's CDN serves the client, one Function (`api/server.ts`, `maxDuration` 300 s) is the gateway, one persistent daemon (`Dockerfile.worker`) is the only room authority, and Redis (`REDIS_URL`, `ioredis`) connects them. The single process stays for local and self-hosted runs | The owner wants the game live on Vercel, and a deployed spike on the target account showed that its Functions accept WebSocket upgrades and that a daemon stays running. A Function cannot keep rooms between requests, so rooms stay in one worker process, as in the single process, and a redeploy that replaces the worker ends running games (players return to the menu). Every socket is refreshed with 1012 after 270 s, inside the 300 s limit; the browser recognises that planned refresh (1012 "Refreshing game connection."), reconnects at once and reclaims its seat without a notice, falling back to the normal reconnecting notice only when the new socket has not opened within 5 s. The hosted address is `https://unverifaid.vercel.app`, and the relay keys use `aah:v2:` so they never meet the older, incompatible relay under `aah:v1:` in the same Redis database. Tickets, the worker lease and the access-request lock are in Redis, so any Function instance can serve any request. The verified `daemons` field names are kept exactly. `ioredis` is a runtime dependency; `npm run dev`, `npm start` and `Dockerfile` do not use it ([build/09](09-accounts-hosting-and-deployment.md) "Optional distributed gateway and worker", DEPLOYMENT.md "Vercel") | `07-hosting` |
| D-23 | Each AI ice breaker answer gets its own random length budget, 40 to 200 characters | Uniformly long, detailed ice breaker answers gave the AI seats away. Each answer draws an integer budget from 40 to 200 inclusive (never above `maxMessageChars`); the prompt asks for at most that many characters and about budget / 6 words, and `fitLength` trims the typed text to the budget at a sentence or word boundary. Discussion, defence and challenge turns are unchanged ([build/05](05-ai-players-and-prompts.md) sections 9.4, 10 and 11) | `05-ai-and-narrator` |
| D-24 | Every message a player sends, human or AI, is shown in lowercase | A live game showed players spotting each other by capitals: a human who typed with capitals and full sentences was voted out as the bot. Lowercasing works like the punctuation rule: `normaliseTyping` (`stripPunctuation`, then lowercase) runs in `cleanMessage` before the cut and in the compose box as you type, so the box and the server never disagree. Narrator lines, the ice breaker question, codenames, the UI, the tutorial cards and old saved games keep their capitals. The AI typing habits `lowercase` and `capitalizes` are gone ([build/19](19-lowercase-and-colloquial-ai.md) section 1) | `01-contracts`, `04-client-hud`, `05-ai-and-narrator` |
| D-25 | The Hunters' kind always opens the day: a human when the AI are in disguise, an AI when the humans are | In the same game the two AI happened to sit in seats 0 and 1 and answered the ice breaker before any human had typed. A human opener gives the AI real people's typing to copy. It mirrors the build/14 rule and drives the ice breaker, every discussion round, the challenge rule's next speaker and `upcomingSpeakers`; the AI prompts do not mention it ([build/03](03-game-rules.md) §7.1) | `03-game-engine` |
| D-26 | When the AI are in disguise, every speak prompt shows the latest 8 lines of the others and asks the AI to type the way they do, and the ice breaker budget follows an earlier answer (0.7 to 1.3 times its length, 20 to 200) | The AI ignored how people typed in the JSON log and came out "too polished" and "too descriptive". `othersLines` is public: shown messages only, never struck or silent turns and never the speaker's own. When the humans are in disguise there is no such block, because there the humans copy the AI ([build/19](19-lowercase-and-colloquial-ai.md) section 3) | `05-ai-and-narrator` |
| D-27 | The AI write colloquial English with no game jargon, and the model offers 4 ice breaker answers of which the game picks one | The AI wrote little legal cases ("thats a pile on not a read") and gave the obvious answer every model gives (cold pizza, ramen with an egg). New style lines, moves and typical lines push everyday words, hedging and gut feelings; a new `icebreaker_answers` decision (no `minItems`/`maxItems`, for strict providers) lets the seat pick one answer uniformly with its own rng and note it ([build/19](19-lowercase-and-colloquial-ai.md) section 4) | `05-ai-and-narrator` |

The detailed timing equations and phase gates remain in
[game rules](03-game-rules.md). This ledger does not override them with a rough
summary. Final AI/Narrator prompt text must match the accepted choices.

## 2. Required correctness outcomes

Translate these requirements into traceable tasks and behavioral tests in the
owning spec. They apply even when a feature's private implementation differs
from the proposed module layout.

| ID | Required outcome | Evidence |
| --- | --- | --- |
| Q-01 | Capacity/cancellation wrappers forward every Brain operation, including status voting | Exercise all methods through the same wrapper used by live providers; run a status vote with AI Hunters |
| Q-02 | Turn input closes on time; bounded screening resolves or blocks the reveal | Fake-clock tests for slow, failed, replaced, and aborted screening; no indefinite reviewing state |
| Q-03 | Factual announcements use local authoritative templates | Verify counts, eliminations, roles, and winners without a model rewrite or unused narration-timeout setting |
| Q-04 | Built-in fallback questions use per-side recent history | Avoid repeats until candidates are exhausted; then allow controlled reuse without blocking the game |
| Q-05 | Session replacement preserves the seat and host identity | Simulate synchronous old-socket close during replacement, duplicate tabs, and scheduled connection refresh in lobby and gameplay |
| Q-06 | Reconnect retries are bounded and distinguish authentication failure from service outage | Test backoff/jitter, cancellation, retry caps, ticket failure, and temporary account-provider outage |
| Q-07 | Concurrent access requests produce idempotent owner notifications | Exercise shared-store contention across two application instances |
| Q-08 | Start admission is transactional | Invalid/refused starts do not consume successful-start capacity; failed reservations release; abuse throttles remain separate |
| Q-09 | Unsupported upgrades return valid HTTP errors and processes shut down cleanly | Verify wrong paths, heartbeat cleanup, stopped timers, aborted models, closed relay connections, and health behavior |
| Q-10 | Status-report UI reads the shared report count | Change the fixture's configured allowance and verify the display rather than hard-coded text |
| Q-11 | The tutorial replay follows real secrecy and phase rules | Include status voting and no pre-game-over role reveal; derive duration copy from the replay timeline |
| Q-12 | Contextual trial guides have distinct state identities | Verify witness/defense guidance independently and avoid suppressing one with the other's dismissal |
| Q-13 | CRT output and HUD rendering meet the visual contract at multiple pixel ratios | Verify the intended physical scanline count and a crisp HUD at DPR 1 and 2 |
| Q-14 | Geometry and animation remain correct at maximum table size | Inspect hatch clearance at 4/8/16 seats, consistent hands for model/fallback characters, and camera-independent room indicators |
| Q-15 | Runtime rendering APIs match the selected Three.js version | Typecheck and browser smoke test without relying on deprecated clock/shadow behavior |
| Q-16 | Optional media failure preserves gameplay; shipped media has provenance | Test missing models/audio/textures and inspect license/attribution records |
| Q-17 | Deployment packages contain only required runtime material | Inspect package contents and size; exclude caches, recordings, trailers, authoring files, and secrets |
| Q-18 | Assertions can detect incorrect behavior | Include valid and invalid cases; avoid tautologies, unmatched negative patterns, source-text coupling, and unexplained private-field requirements |

For domain-specific detail, use [AI](05-ai-players-and-prompts.md),
[Narrator](06-narrator-screening-and-icebreaker.md),
[client](07-client-app-and-hud.md), [scene](08-3d-scene-and-assets.md),
[hosting](09-accounts-hosting-and-deployment.md), and
[verification](10-test-suite.md).

## 3. Integration gates

Close each gate with evidence, not a claim based on the number of implemented
files or tests.

- **Contract gate:** both game modes, role/phase visibility matrix, validated
  wire schemas, stale-action handling, and private-event boundaries pass.
- **Mock-play gate:** deterministic complete games exercise the major phases,
  powers, challenges, reactions, status reporting, cancellation, and winners.
- **Browser gate:** approved players create/join/play/reconnect; all required
  controls work without the 3D scene becoming the sole input path.
- **Live-provider gate:** configured smoke checks exercise schema validation,
  screening, cancellation, and failure behavior. Automated regressions remain
  isolated from live spending.
- **Presentation gate:** scene/audio, reduced-motion preferences, missing-media
  paths, and licensed runtime assets meet their acceptance criteria.
- **Deployment gate:** production startup, account access, socket lifecycle,
  health, shutdown, environment validation, and package contents are verified
  on the selected hosting arrangement.

## 4. Record verification honestly

Each Kiro spec's completion note must list requirement IDs, commands and exit
results, browser scenarios, environment used, and any remaining gaps. A skipped
Redis integration, unavailable live model, missing licensed recording, or
untested target device stays pending. Do not infer a pass from a mock substitute.

Use the release spec to collect evidence from all selected features. A feature
outside the release must be explicitly deferred rather than left half-connected
in the interface or advertised as available.
