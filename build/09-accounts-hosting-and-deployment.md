# 09 — Accounts, hosting, and deployment

Build a multiplayer service in which every player signs in, receives the game
owner's approval, and claims a private seat. The server owns rooms, clocks,
hidden roles, and model requests; the browser receives public state plus its own
private state. This document specifies the new project's account, connection,
capacity, and deployment contracts.

Use [game rules](03-game-rules.md) for gameplay,
[protocol and state](04-protocol-and-state.md) for messages, and
[AI players](05-ai-players-and-prompts.md) for model configuration. Start with
[project setup](01-project-setup.md).

## Implement this area in Kiro

Create requirements-first specs using the
[Kiro implementation workflow](00-kiro-implementation.md). Module paths here
name files to create; they do not assume a source tree already exists.

| Spec | Task context | Deliverable and verification |
| --- | --- | --- |
| `03-rooms-and-access` | Account, socket, membership, capacity, and browser sections here; contracts in 04 | Account adapter, approval, tickets, rooms, recovery; real HTTP/socket tests with local identity fixtures |
| `07-hosting` | Deployment, relay, and environment sections here; architecture in 02 | One-process service first; optional relay; built-client, shutdown, and target-platform tests |
| `08-release-verification` | Release checklist here and corresponding cases in 10 | Recorded evidence for the selected deployment and two-browser game flow |

Complete `01-contracts` first. Account adapters and room logic may run in parallel
once their interfaces are approved; assign one owner to session lifecycle and
shared messages. Attach relevant sections to each task instead of the entire
hosting and test documents. Include acceptance tests in each implementation task.

Mock model mode never disables authentication. Inject fake identities only in
automated tests, not through a production startup bypass. Track unresolved
choices in [decisions and release gates](11-decisions-and-release-gates.md).

## Runtime architecture

Start with one long-running Node process. A relay is a later deployment option,
not a prerequisite for the first playable game.

| Environment | Processes | Room authority | Tickets |
| --- | --- | --- | --- |
| Local | Vite on 5173; Node on `PORT`, default 3000 | Node | In memory |
| Single-process production | HTTPS proxy; Node serves client, accounts, and sockets | Node | In memory |
| Optional distributed hosting | Static CDN; gateways; Redis; one persistent worker | Worker only | Redis |

The distributed row is implemented for Vercel (decision D-22): the CDN serves `dist/client`, one Vercel
Function (`api/server.ts`) is the gateway, one Vercel daemon (`Dockerfile.worker`) is the worker, and
`REDIS_URL` connects them. DEPLOYMENT.md "Vercel" is the operator guide. The hosted game's public address,
and so its `APP_PUBLIC_URL`, is `https://unverifaid.vercel.app`. The single process stays the
local and self-hosted arrangement and uses none of it.

Proposed server modules are `auth.ts`, `access.ts`, `socket-tickets.ts`,
`socket-auth.ts`, `room.ts`, `runtime.ts`, `heartbeat.ts`, and `capacity.ts` under
`src/server/`. Put shared account/wire types in `src/shared/`, browser adapters
in `src/client/`, and relay adapters outside the game engine.

The trust sequence is session verification, server-side approval, ticket issue,
ticket consumption plus another approval check, account-bound membership, and
ongoing reauthorization. A browser-supplied user ID or public player ID grants
no authority. Never broadcast account identifiers, reconnect tokens, provider
keys, Clerk secrets, or another seat's private state.

## Accounts and owner approval

Mount the same router at `/api/auth` in every deployment. All responses are JSON
with `Cache-Control: no-store`. Without required account configuration, fail
closed: no anonymous game mode. Verify JWT identity and fetch the live user and
session in parallel with an eight-second deadline. Require matching user/session,
active status, future expiration, and a user who is neither banned nor locked.
A still-valid JWT cannot revive a revoked session.

Authenticate before state changes. Reject cross-site mutations, malformed
origins, and origins outside the application's configured same-origin policy.
Evaluate the public origin consistently behind a trusted proxy; never trust
arbitrary forwarded headers. Preserve `Host`, `Origin`, and WebSocket
subprotocols through the development proxy. Limit JSON bodies to 2 KiB.

### Endpoints and errors

Implement the following wire contract. SDK call names are adapter details to
verify against the dependency version selected for this new project.

| Method and path | Authorization | Result |
| --- | --- | --- |
| `GET /api/auth/session` | Live signed-in account | `AccountAccess` |
| `POST /api/auth/request-access` | Verified primary email, not denied | Persist request, notify owner, return updated access |
| `POST /api/auth/socket-ticket` | Approved account | `{ ticket: string }` |
| `GET /api/auth/requests?offset=n` | Owner | `{ requests: AccessRequest[], nextOffset: number \| null }` |
| `POST /api/auth/requests/:userId` | Owner | Body `{ decision: 'approved' \| 'denied' }`; result `{ ok: true }` |

`AccountAccess` contains `userId`, `sessionId`, nullable `email`,
`status: 'approved' | 'pending' | 'denied' | 'unverified'`, `isOwner`, `requested`,
and `notified`. Each `AccessRequest` contains `userId`, `name`, `email`, `status`,
and the first request's ISO `requestedAt` timestamp.

Validate offset as a nonnegative safe integer, default 0; validate decisions
strictly. The proposed target ID pattern is `^user_[A-Za-z0-9_]{1,100}$`; revise
it deliberately if the selected identity provider changes that contract.
An email link or GET request must never approve an account.

| Condition | Status |
| --- | --- |
| Missing, tampered, expired, revoked, or mismatched session | 401 |
| Insufficient approval/owner authority or disallowed origin | 403 |
| Invalid JSON, identifier, decision, or pagination | 400 |
| Body over 2 KiB | 413 |
| Required configuration/provider/email/ticket storage unavailable | 503 |
| Unknown account endpoint | 404 JSON, never the SPA document |

Expose actionable messages without raw provider errors, tokens, stack traces,
or connection strings. Distinguish a temporary verification outage from an
actual denial while preventing unverified play.

### Approval persistence

Store `gameAccess` only in Clerk private metadata, with `status`, `requestedAt`,
`notifiedAt`, `reviewedAt`, and `reviewedBy`. Preserve fields during partial
updates; merge explicitly if the storage adapter replaces objects. Ignore
public and user-editable metadata for all authorization decisions.

The owner has a verified primary email equal to `GAME_OWNER_EMAIL`, ignoring
case. A matching unverified or secondary address is insufficient. Apply these
rules in order: missing owner configuration is unavailable; banned/locked users
are refused; unverified primary email gives `unverified`; verified owner gives
`approved`; other verified users use saved status, default `pending`.

A first request saves `pending` and a stable `requestedAt`. An approved account's
request is a no-op; denied or unverified accounts cannot request. Set
`notifiedAt` only after delivery succeeds. Failure leaves the pending request
available for review and retry, with the same first-request timestamp.

Serialize requests and decisions per target user. Distributed deployments need
shared atomic coordination: a process-local lock cannot prevent two gateways
from sending the first email twice. Persist a stable request identifier before
sending and reuse its notification idempotency key on retry.

The owner review list pages through 100 provider accounts at a time, retaining
those with a saved request. Advance offsets by the provider page, not by the
filtered request count: an empty request page can still have a next page. Do not
let the owner decide their own request, approve an unverified user, or decide an
account that never requested access. A denied account may later be approved.
Record reviewer and time for each decision.

Close affected local sockets immediately after a committed decision and
propagate revocation across gateways. Live checks every 30 seconds provide a
bounded fallback. Revalidate approval when consuming outstanding tickets.

### Notification email

Send only to the owner, using a server-side email adapter such as Resend. Include
requester name, verified email, request time, and
`<APP_PUBLIC_URL>/access-review?user=<userId>`. Say that opening the link does
not approve access. Include no bearer token or automatic decision capability.

Use a verified production sender and an eight-second deadline. A suitable
idempotency key combines the user ID with a hash of the stable request ID.
Missing or failed notification keeps the request pending and visibly retryable;
the owner can still review it. Delivery must never grant access.

## Connection tickets and WebSocket admission

Generate 32 cryptographic random bytes encoded as base64url: 43 characters
matching `^[A-Za-z0-9_-]{43}$`. Bind the ticket to user ID, session ID, exact
origin, and an expiration 20 seconds after issue. Consume it once, including
when origin validation fails. Purge expired in-memory entries and cap live
entries at 1,024. Redis issue/consume must be atomic, for example expiring
`SET ... NX` followed by `GETDEL`; validate stored records before acceptance.

Fetch a fresh ticket before every connection attempt. Open `/ws` with exactly
`['aah-game', 'ticket.<ticket>']`, using `wss` on HTTPS pages. Neither tickets nor
Clerk JWTs travel in URLs. Negotiate only `aah-game`, never echo the ticket.

Check path, account configuration, ticket, exact issuing origin, and live
approval before upgrading, with an eight-second total handshake deadline. Stop
if the raw socket closes while checks run. Use 401 for bad tickets/sessions,
403 for denied approval, 503 for unavailable verification, and `404 Not Found`
for other upgrade paths. Incoming frames are capped at 16,384 bytes.

Parse JSON then validate strict game schemas before dispatch. Unparseable JSON
returns `Malformed message`; invalid schema returns `Invalid message.`. Neither
mutates membership or game state. The reserved inert fields in 04 remain inert.

### Liveness and close codes

Protocol heartbeat pings run every 30 seconds; terminate clients that miss the
previous pong. Dispose the timer when the server closes. Separately, browser
game pings run every 20 seconds and `pong.now` synchronizes countdowns.

| Code | Meaning | Client response |
| --- | --- | --- |
| 4001 | Another tab owns this seat | Stop automatic retries; permit deliberate takeover |
| 4003 | Sign-in/approval required | Stop game retries; refresh account status first |
| 1008 | Excessive or invalid queued relay actions | Surface the failure; do not replay rejected actions |
| 1009 | Frame too large | Never resend the invalid frame |
| 1012 | Planned refresh or server restart | Reauthorize and reclaim if the room still exists; for the relay's planned refresh (reason `PLANNED_REFRESH_REASON`, "Refreshing game connection.") reconnect at once and quietly, and show the normal reconnecting state only after 5 s without a socket |
| 1013 | Temporary pressure or service unavailable | Back off before retrying |
| 1006 | Unexpected transport loss | Back off and reauthorize |

Provider timeouts fail closed but must remain recoverable service failures,
not false statements that the owner declined the account.

## Rooms, seats, and recovery

Keep rooms in the authoritative process. Generate unused four-letter codes from
`ABCDEFGHJKLMNPQRSTUVWXYZ`; trim and uppercase join codes. A human seat has a
public UUID, join time, bound account ID, socket, and private random reconnect
token. Clean names to Unicode letters, digits, spaces, `_`, `.`, apostrophes,
and hyphens; trim to 20 characters and use `Player` when empty.

A new seat requires approval, available `humanCount` capacity, no running game,
and no other seat for the same account in that room. Reclaim requires the seat
ID, matching account, and constant-time reconnect-token comparison. Wrong or
missing credentials must not close or unbind the real occupant.

Make takeover atomic: bind the new socket before closing the old one with 4001,
or use an equivalent transaction. An old close event must not delete the new
seat, transfer its host role, or orphan a room. Verify both asynchronous real
sockets and relay sockets whose close event fires synchronously.

Send `welcome` and the reconnect token privately. Broadcast membership without
credentials. A reclaim also receives its public/private snapshot, including
completed results only when phase permits. Rejected create/join keeps the old
membership. Gameplay requires that the sender is still the seat's current
socket. Host authorization is enforced on the server.

During a game, retain disconnected seats for reclaim. In the lobby, an explicit
leave releases the seat; a transport refresh or brief outage must preserve its
identity/order/host role through a bounded grace period. Specify that duration
in the rooms design before coding. After expiry or explicit leave, transfer
host to the first remaining connected human in join order. Returning to the
lobby removes disconnected participants without silently changing table size.

Mark rooms empty when no human is connected and stop scheduling new brain,
screening, or narration work. Sweep every 30 seconds and destroy a room after
two minutes empty. Reconnect before removal clears the marker. Dispose all
timers, requests, and sockets. Late results from an aborted game cannot publish
into another game in the same room.

Initial games are in memory. Process restart ends them; account approval remains
in Clerk. Document that limitation rather than claiming durable game recovery.

## Capacity and admission

Enforce launch defaults at the authoritative runtime, not separately at each
gateway. Make the constants explicit and testable.

| Constraint | Default |
| --- | --- |
| Rooms, including lobbies | 64 |
| Running games | 8 |
| Concurrent AI decisions plus screening | 32 |
| Sliding admission window | 60 seconds |
| Creates per connection / IP | 3 / 12 per window |
| Starts per connection / IP | 3 / 12 per window |
| Tracked IP buckets | 4,096 |

Prune expired buckets. Check all constraints before recording an admission;
rejected actions consume no allowance. Validate table readiness before committing
a start, with reservation/rollback if needed. Preserve per-IP accounting across
reconnects. Accept forwarded IPs only from configured trusted ingress; document
when local proxy users share an address.

Model capacity never queues work past a phase deadline. On saturation/abort,
return safe fallbacks immediately: silence, empty accusations, abstain, no
target/reaction/grant, false challenge/status hand, or denied screening. Forward
every Brain method, including `statusVote`. Release slots exactly once on
success, failure, or abort; discard late results from providers that ignore
cancellation. Narration is local template rendering. Bound separate icebreaker
prefetch work through its own concurrency/backoff policy.

## Browser access and connection lifecycle

Keep the app hidden and inert until approved. Distinguish signed out, checking,
unverified, pending, denied, temporarily unavailable, and approved states.
Provide sign-in, verify email, request/retry notification, check approval,
and sign-out actions as appropriate. There is no separate sign-up step: a
player signs in (the identity provider's sign-in window creates the account on
a first sign-in) and then waits for the owner's approval. Only owners get the
review interface;
server checks still authorize every operation.

Load identity controls with a deadline and retry action through supported SDK
interfaces. Ignore responses belonging to an old user/session. Refresh approval
periodically while visible. Submit at most one automatic access request per
account per page load; repeated refreshes must not send repeated mail. The review
page supports pagination and explicit decisions but never connects to a game.

Keep one current socket attempt. Invalidate stale ticket promises and socket
events on close, sign-out, or newer attempts. Persist room, player ID, reconnect
token, and owning account together. Clear credentials on account change,
explicit leave, invalid credentials, or a missing room. A replaced tab clears
only its in-memory membership, preserving shared credentials for the new tab.

Before `welcome`, permit membership and ping traffic only. Keep at most one
unsent create/join while disconnected and drop gameplay actions. Suppress
gameplay while membership is pending; resolve it on welcome or a membership
error. If rejected membership preserves an old seat, resume that seat without
waiting for another welcome. Never replay stale votes or messages after outage.

Use capped exponential backoff with jitter for transient network/ticket/service
failures; record exact timings in the connection design and inject time for
tests. Reset after a stable connection. Code 4001 stops retries; 4003 requires
reauthorization. A failed ticket request followed by an approved session must
still respect backoff. Explicit close cancels timers and pending attempts.

## Local and single-process production

Use Node 24.x, TypeScript ESM, Vite, Express, `ws`, schema validation, and Vitest.
Create `dev`, `dev:server`, `dev:client`, `build`, `start`, `test`, and `typecheck`
scripts. Pin compatible versions in the new lockfile; `npm ci` requires that
lockfile to exist. Type-check client, server, shared contracts, and tests.

Proxy `/api` and `/ws` from Vite on 5173 to Node's `PORT`, preserving public
origin. Keep server/client environment loading consistent. Expose only intended
public `VITE_` values. Include all required placeholders in `.env.example`.
Changing the client publishable key requires a new browser build.

Production serves `dist/client`, accounts, health, and sockets. Restrict SPA
fallback to client GET routes such as `/` and `/access-review`; unknown APIs and
missing assets must not return 200 HTML. A missing production build must fail
readiness or startup. Terminate TLS at a proxy that forwards upgrades and keeps
idle timeouts above the heartbeat interval. Set a public HTTPS application URL.

On SIGTERM/SIGINT, become unready, stop admissions, abort rooms, send restart
closures, clear timers, and close services within a bounded shutdown period.
Check both startup and shutdown. Logs and health responses must exclude private
state and credentials.

If production starts TypeScript with `tsx`, install it as a runtime dependency;
alternatively compile the server for plain Node. Select one strategy in the
foundation spec. Do not copy `node_modules` between operating systems. Let the
lockfile install native bindings for each target; diagnose missing bindings
against selected versions instead of assuming a previous machine's workaround.

## Optional distributed gateway and worker

The Vercel topology was verified with a deployed spike on the target account before the manifest was
written: Functions on that account accept WebSocket upgrades, a connection lives at most the Function's
`maxDuration` (300 s), and a `daemons` entry keeps one Docker container running with the project's
environment variables. `vercel.json` uses exactly the verified `daemons` fields (`root`, `entrypoint`,
`instances`, `resources`, `livenessProbe`, `terminationGracePeriodSeconds`). Other platforms, plans, or
regions need the same verification first; a persistent external socket service is an alternative when a
function product lacks the needed connection behavior.

Modules: `relay-protocol.ts` (keys, limits, close reasons, strict envelopes), `relay-store.ts` (every
Redis call, behind the `RelayStore` interface; Lua for the bounded push, lease renewal and release, and
lock release), `relay-gateway.ts`, `relay-worker.ts` (relayed sockets, the worker loop, the lease),
`game-socket.ts` (the one socket binding both deployments use), `vercel-gateway.ts` and `vercel.ts` (the
Function), and `worker.ts` (the daemon). `api/server.ts` re-exports the Function's Node HTTP server.

Keep one room authority. Gateways authenticate and forward trusted principals;
browsers cannot access Redis. Version the private relay namespace separately
per environment. The Vercel deployment uses `aah:v2:`: the production Redis
database still holds an older, incompatible relay deployment under `aah:v1:`,
and a new prefix keeps the two from sharing a lease, a command list, or tickets
during a switchover. Bump the version whenever the envelopes change
incompatibly.

| Storage | Purpose | Baseline bound |
| --- | --- | --- |
| `aah:v2:commands` list | Ordered commands to worker | 2,000 entries; 120 s expiry after last push |
| `aah:v2:worker` lease | Sole worker's UUID epoch | 30 s TTL, renewed each 10 s |
| `aah:v2:gateway:<id>` channel | Events for one gateway | Confirm subscription before admitting sockets |
| `aah:v2:ticket:<ticket>` | Cross-gateway ticket | 20 s expiry, atomic consume |
| `aah:v2:lock:access:<userId>` | Per-user access-request lock across gateways | 15 s expiry; wait at most 8 s, then 503 |

Commands carry `gateway`, `connection`, `epoch`, `at`, and `connect` (principal,
IP), `message` (wire data; `binary: true` for a binary frame), `disconnect`
(the browser's close code and reason, so a deliberate leave stays a leave),
`pulse` (active IDs), or `revoke` (an account the owner denied; the worker
closes its sockets on every gateway with 4003). `pulse` and `revoke` carry an
empty `connection`. Events carry connection ID and `ready`, `message`
(serialized server data), or `close` (code/reason). Validate envelopes and
preserve per-connection/per-recipient ordering. Attach browser listeners
immediately, then confirm subscription before enqueueing connect so the first
membership frame cannot disappear. A socket the worker has not confirmed with
`ready` within 10 seconds is closed with 1013.

Use atomic queue-bound checks. Bound unsent per-socket commands to 64 and browser
output buffering to 1 MiB. Bound Redis deadlines/retries, use separate blocking
and subscriber clients, and do not replay uncertain non-idempotent commands
without deduplication.

Acquire leases atomically; renew/release only the matching epoch. A contender
is unready while another worker owns the lease. Stop mutating rooms if renewal
fails. Reject wrong-epoch commands and commands more than 15 seconds old or five
seconds in the future. Keep clocks within that tolerance.

Gateways pulse each 20 seconds; expire connections after 55 seconds without
traffic/pulse. A changed lease closes old-epoch connections, without bouncing a
new connection already admitted into the new epoch. If hosting requires periodic
refresh, schedule it with margin and preserve lobby and game seats. On Vercel the
gateway closes every socket with 1012 "Refreshing game connection." 270 seconds
after it opened, under the verified 300-second `maxDuration`. The worker keeps a
refreshed seat bound to its old relayed socket for up to 10 seconds (output to it
is dropped) until the browser reclaims it from its new socket; the reclaim
replaces the old socket without a 4001 and sends a fresh snapshot. Other players
never see the seat drop, and the game does not count the player as away (for
the Audience check or the Mastermind handover). A seat not reclaimed in time is
detached as after any transport loss. The browser matches the close reason
(`PLANNED_REFRESH_REASON` in `src/shared/access.ts`, shared by both sides), so
the refresh is silent there too: the client reconnects at once with a new
ticket, without backoff, a toast, a sound, or the message box's "Connection
lost" status, and falls back to the normal reconnecting state only when the new
socket has not opened within 5 seconds or the ticket request fails. Player
actions sent during the refresh are held and sent in order after the welcome of
the reclaim; a fallback, a refused reclaim, or a missing welcome drops them.

Close reasons the relay sends: 1008 "Too many pending actions." (over 64 unsent
frames), 1013 "The game server is temporarily unavailable. Reconnecting." (no
Redis, no lease, no `ready`, or a dropped subscription), 1013 "The game server
is busy. Reconnecting." (full command list), 1013 "Connection is too slow."
(over 1 MiB buffered), 1013 "The game connection timed out. Reconnecting."
(55-second expiry), and 1012 "The game server restarted. Reconnecting." (a new
lease epoch, or the worker stopping).

The gateway takes the client address for per-IP limits from the first entry of
`x-vercel-forwarded-for`, which Vercel sets at its ingress, and sends it with
`connect`. The gateway runs the protocol heartbeat and the 30-second
reauthorization for its own sockets; the worker enforces every capacity and
admission limit, because it is the only runtime. Redis errors can contain the
connection URL: clients get a no-op `error` listener, and only fixed sentences
are logged.

Health reflects actual worker lease ownership. On worker shutdown, abort rooms,
send restart closures, finish bounded publishes, release only the owned lease,
and close Redis. A crashed worker's lease expires; successors start with empty
rooms. Browsers handle a missing room by returning to the menu. Durable game
recovery is a separate feature. The worker's health server listens on 8081 and
answers 200 only while it holds the lease; the gateway's `/ready` answers 503
`worker_unavailable` while no worker holds it.

## Environment contract

Keep browser build settings separate from runtime secrets. Provide placeholders
in `.env.example`, validate configuration, and use the host's secret store.

| Variable | Consumer | Contract |
| --- | --- | --- |
| `PORT` | Node and Vite proxy | Default 3000; legal TCP port |
| `NODE_ENV` | Runtime/tooling | Production requires HTTPS public URL |
| `VITE_CLERK_PUBLISHABLE_KEY` | Client build; server fallback | Public, same Clerk application |
| `CLERK_PUBLISHABLE_KEY` | Account server/gateway | Overrides server fallback |
| `CLERK_SECRET_KEY` | Account server/gateway only | Live checks/private metadata |
| `CLERK_JWT_KEY` | Account adapter | Optional public verification key |
| `CLERK_API_URL` | Account adapter | Test backend seam or approved endpoint |
| `GAME_OWNER_EMAIL` | Account server/gateway | Verified primary owner email; trim/lowercase |
| `APP_PUBLIC_URL` | Account/notification adapter | HTTP(S); HTTPS in production; no URL credentials |
| `RESEND_API_KEY` | Notification adapter | Optional; requests persist without email |
| `APPROVAL_EMAIL_FROM` | Notification adapter | Verified production sender |
| `REDIS_URL` | Distributed gateways/worker | Required only for relay; secret; the single process ignores it |
| `LLM_MODE` | Game authority | `mock` selects scripted AI, not anonymous access |
| `AGENT_PROVIDER`, `MODERATOR_PROVIDER` | Game authority | Provider choices in 05; reject unsupported explicit values |
| `XAI_API_KEY`, `OPENROUTER_API_KEY` | Game authority | Provider secrets |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` | Game authority | Provider credentials per selected adapter |
| `GROK_MODEL`, `GROK_MODERATOR_MODEL`, `XAI_BASE_URL` | Game authority | xAI configuration in 05 |
| `OPENROUTER_MODEL`, `OPENROUTER_MODERATOR_MODEL`, `OPENROUTER_BASE_URL` | Game authority | OpenRouter configuration in 05 |
| `AGENT_MODEL`, `AGENT_EFFORT`, `MODERATOR_MODEL`, `MODERATOR_EFFORT` | Game authority | Claude configuration in 05 |
| `MODERATOR_TIMEOUT_MS` | Game authority | Default 30,000 ms; independent of input-turn closure |
| `ICEBREAKER_MODEL`, `ICEBREAKER_EFFORT`, `ICEBREAKER_TIMEOUT_MS` | Question service | Settings in 06; off/none/builtin disables generated questions; default batch timeout 180,000 ms |
| `RUN_REDIS_INTEGRATION` | Tests only | Opt-in `1` with disposable isolated Redis |

Canonical narration is local and needs no model timeout variable. Vite's
`BASE_URL` controls public asset paths. Keep model IDs/defaults centralized in
05/06 rather than duplicating a dated catalog in deployment code.

On Vercel, `PORT`, `BIND_HOST`, `TRUSTED_PROXIES`, and the client build check do
not apply. Neither `.env` nor `game-access.config.json` is uploaded, so the hosted
deployment works from the project's environment variables alone. DEPLOYMENT.md
"Vercel" lists which part reads which variable.

An optional ignored `game-access.config.json` can hold `ownerEmail` and `appUrl`,
with environment variables taking precedence. Validate JSON, email, URL scheme,
and absence of URL credentials. Do not ship this local file. Specify whether
`.env.local` is supported and avoid browser/server configuration drift.

## Release evidence

Deploy runtime source/build artifacts and licensed runtime assets only. Exclude
secrets, local identity links, Git metadata, caches, test output, recordings,
trailers, Blender authoring files, temporary exports, and unused asset packs.
Inspect upload size and the asset manifest; a container context must not include
local secrets or the full art workspace.

Record these checks in the hosting spec tasks:

- Owner/player sign-in, request, approval, denial, reapproval, and revocation.
- No secret or cross-seat disclosure through bundles, logs, health, or sockets.
- A full two-browser game, network recovery, and tab takeover in lobby and play.
- Provider outage, delayed tickets, overload, restart, and graceful shutdown,
  with no retry storm or stale-game output.
- Built assets, SPA routes, API 404s, TLS, upgrades, readiness, and actual platform
  duration/region/resource behavior.
- Applicable [verification cases](10-test-suite.md), including isolated real
  Redis tests when relay hosting is selected; report skips explicitly.
- Production identity settings, sender domain, origin rules, secret placement,
  operating cost constraints, and rollback procedure.

These are requirements and planned checks; documentation does not imply any
account, deployment, or game implementation already exists.
