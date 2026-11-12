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
| D-01 | Offer a status vote on Day 1 while reports remain | Keep a consistent morning sequence; accepting a report still consumes one of the two reports | `02-rules-engine` |
| D-02 | Number blackouts by the day they lead into | A day-first game starts with Blackout 2; explain this consistently in narration/tutorials | `02-rules-engine` |
| D-03 | Preserve a minimum response window per accused | Total final-vote duration can exceed nominal `voteSeconds`; show actual server deadlines | `02-rules-engine`, `04-client-hud` |
| D-04 | Open the tutorial on request | Keep Help available; first-game contextual guidance follows its own preference/state rules | `04-client-hud` |
| D-05 | Use a fixed surveillance view in automatic camera mode | The speaker spotlight follows the speaker; camera movement is reserved for documented Find me/elimination behavior | `06-scene-and-audio` |
| D-06 | Play menu music only in the landing/menu experience | Proposed audio default: stop or fade on entry to lobby/game; phase audio remains separate | `04-client-hud`, `06-scene-and-audio` |
| D-07 | Use Narrator-consistent bunker signage | Keep the industrial surveillance art direction without introducing an unexplained alternate referee/story | `06-scene-and-audio` |
| D-08 | Deliver single-process hosting first | Distributed gateway/Redis/worker hosting is a separate selected deployment milestone | `07-hosting` |
| D-09 | Keep explicitly reserved wire fields inert | `say.pointAt`, gesture target input, and reveal pointing have no daytime gameplay effect; undocumented keys still fail validation | `01-contracts` |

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
