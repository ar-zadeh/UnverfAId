# Deployment

unverifAId runs in one of two arrangements:

- **Single process** (this section and the Docker, proxy and health sections below): one long-running
  Node 24 process serves the built client, the account endpoints (`/api/auth`), the health endpoints, and
  the game WebSocket (`/ws`). Put an HTTPS reverse proxy in front of it.
- **Vercel** (see [Vercel](#vercel) at the end): Vercel's CDN serves the client, one Vercel Function is the
  gateway for `/api/auth`, `/health`, `/ready` and `/ws`, one persistent Vercel daemon runs the game
  worker, and Redis connects them.

**Single process: run one replica.** Rooms, running games, and socket tickets are kept in memory by that
process. A restart ends every active game, and a second instance would not share rooms or tickets. The
single process does not use Redis, gateways, or a separate worker; that is the Vercel arrangement.

Account approval is stored in Clerk and survives a restart. Players whose game ended return to the menu and
start a new room.

## Settings

Set these in the container or process environment (use your host's secret store, not the image). Names
marked *build* are read when the client is built.

| Variable | Required | Meaning |
| --- | --- | --- |
| `VITE_CLERK_PUBLISHABLE_KEY` | yes, *build* | Public Clerk key embedded in the browser bundle. Changing it needs a rebuild. |
| `CLERK_SECRET_KEY` | yes | Clerk secret key for live user and session checks. |
| `GAME_OWNER_EMAIL` | yes | Verified primary email of the owner who approves players. |
| `APP_PUBLIC_URL` | yes | Public `https://` URL with no credentials or path, for example `https://game.example.com` for a self-hosted server (the hosted game on Vercel uses `https://unverifaid.vercel.app`). It is the only browser origin the server accepts. |
| `PORT` | no | Listening port. Default 3000. |
| `BIND_HOST` | no | Address to bind in production: an IP such as `0.0.0.0` (default) or `::`. Development always binds `127.0.0.1` and ignores this. |
| `TRUSTED_PROXIES` | no | Comma-separated IPs or CIDR subnets of your reverse proxy. Only these peers may supply `X-Forwarded-For`. Blank trusts none. |
| `SHUTDOWN_TIMEOUT_MS` | no | Graceful shutdown limit, 1000 to 120000. Default 10000. |
| `LLM_MODE` | no | `mock` selects scripted AI players. It never disables sign-in. |
| `CLERK_JWT_KEY`, `CLERK_API_URL`, `RESEND_API_KEY`, `APPROVAL_EMAIL_FROM` | no | Clerk key and endpoint overrides and the owner notification email. |
| `XAI_API_KEY`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, model settings | no | AI providers. See `.env.example` for the full list. |
| `REDIS_URL` | no | Vercel arrangement only. The single process ignores it. |

Without `CLERK_SECRET_KEY`, `GAME_OWNER_EMAIL`, or an HTTPS `APP_PUBLIC_URL`, the server still starts, prints a
warning, answers `/ready` with 503, answers `/api/auth` with 503, and refuses every WebSocket. There is no
anonymous mode.

## Build and run with Docker

```sh
docker build --build-arg VITE_CLERK_PUBLISHABLE_KEY=pk_live_xxx -t unverifaid:1 .

PROXY_GATEWAY="$(docker network inspect bridge --format '{{(index .IPAM.Config 0).Gateway}}')"
docker run -d --name aah --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  --env-file /etc/aah/production.env \
  -e TRUSTED_PROXIES="$PROXY_GATEWAY" \
  unverifaid:1
```

- Docker image names must be lower case, so the image is tagged `unverifaid`. The container name `aah` and the
  `/etc/aah/` env file path stay as they were, so a host that already runs the game keeps its service files.
- The image builds dependencies for its own operating system with `npm ci`. Do not copy a local `node_modules`.
- The build needs `build/assets/runtime` and `build/assets/SHA256SUMS.txt`. The build restores and hash-verifies the
  models, textures, and voice credits (`voice-credits.txt`) into the client.
- The runtime image holds the server source, production dependencies (including `tsx`, which starts the
  TypeScript server), and `dist/client`. The `.dockerignore` allow-list keeps `.env` files, Git data, tests,
  agent files, authoring and reference assets, recordings, trailers, and caches out of the build context.
- `--env-file` takes plain `NAME=value` lines without quotes. Keep that file outside the repository.
- `-p 127.0.0.1:3000:3000` publishes the port to the proxy on the same host only.
- The container reports `healthy` once `/ready` answers 200.

Without Docker, on a Node 24 host:

```sh
npm ci && npm run build && npm prune --omit=dev
NODE_ENV=production npm start
```

`npm start` runs production mode: it requires `dist/client/index.html` and binds `BIND_HOST` (default `0.0.0.0`).
The server reads only the project-root `.env` as a fallback for process settings; it does not read
`.env.local`. Vite supports its own environment files when building outside Docker. Set the build key
and runtime settings explicitly to keep both consistent. The container uses injected settings only.

## Reverse proxy

The proxy terminates TLS, forwards WebSocket upgrades, keeps the browser's `Host` and `Origin` headers, and keeps
idle connections open longer than the 30-second heartbeat. The `Origin` of a request must equal `APP_PUBLIC_URL`.

nginx:

```nginx
map $http_upgrade $connection_upgrade { default upgrade; '' close; }

server {
    listen 443 ssl;
    server_name game.example.com;
    # ssl_certificate and ssl_certificate_key ...

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
    }
}
```

Caddy forwards upgrades and sets `X-Forwarded-For`:

```caddyfile
game.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

**Trusted proxies.** The server uses a forwarded client address for per-IP create and start limits only when the
connecting peer matches `TRUSTED_PROXIES`, and it takes the nearest address that is not itself a trusted proxy.
With the default `-p 127.0.0.1:3000:3000` mapping, the container sees your proxy as the Docker bridge gateway, not
`127.0.0.1`. Find it with `docker network inspect bridge --format '{{(index .IPAM.Config 0).Gateway}}'` and trust
that exact address, as the run command above does. For a containerized proxy, use its address or a dedicated
proxy-only network. Do not trust every private subnet or every container on a shared network. Leave
`TRUSTED_PROXIES` blank when nothing trusted sits in front: then every player is counted by the address
that connects, and all players behind one shared proxy share one
allowance. Entries such as `*`, host names, and `/0` are refused at startup.

## Health, readiness, and shutdown

- `GET /health` answers 200 while the process runs and 503 once it is stopping. Use it for liveness.
- `GET /ready` answers 200 only when `dist/client/index.html` exists, accounts are configured, and the server is not
  stopping. Otherwise it answers 503 with a reason (`client_build_missing`, `accounts_not_configured`, or `stopping`).
  Use it for the proxy or orchestrator readiness check. Neither endpoint returns private state.
- The container probe uses the configured `BIND_HOST`, including IPv6. Wildcard binds are probed through
  the matching loopback address, and each probe has a four-second deadline.
- On `SIGTERM` or `SIGINT` the server turns unready, refuses new connections, aborts every room and model request, closes
  every WebSocket with code **1012**, stops its timers, and exits 0. After `SHUTDOWN_TIMEOUT_MS` it destroys remaining
  connections and exits 1, and a backstop ends the process shortly after that. Give `docker stop` more time than the
  limit: `docker stop -t 15 aah`.
- Browsers treat 1012 as a planned restart: they reauthorize and rejoin if the room still exists. After a restart it
  does not, so players return to the menu.

## Verify the image

```sh
docker run --rm --entrypoint ls unverifaid:1 -A /app          # dist node_modules package.json src tsconfig*.json
docker run --rm --entrypoint du unverifaid:1 -sh /app/node_modules /app/dist
docker run --rm --entrypoint ls unverifaid:1 /app/dist/client  # index.html voice-credits.txt models textures assets
```

`scripts/verify-image.sh` runs the full local smoke test (contents, health on IPv4 and IPv6, routes, account gate, proxy accounting, shutdown) against an image tagged `aah-release-verify:1`. See `RELEASE.md`.

## Rollback

Tag every image build (`:1`, `:2`, ...). To roll back, stop the container and start the previous tag with the same
environment. Account approvals live in Clerk, so they are unaffected. Active games end on every restart.

## Vercel

The Vercel arrangement is the "optional distributed hosting" row of build/09: a static CDN, a gateway, Redis,
and one persistent worker. `vercel.json` describes it. `npm run dev`, `npm start`, and the Docker image above
do not use any of it.

The hosted game's public address is `https://unverifaid.vercel.app`, and `APP_PUBLIC_URL` must be exactly
that origin. The older address `bori-no-workethic.vercel.app` redirects there, so players who open it land
on the right origin; the gateway accepts no other origin.

| Part | What it is | What it does |
| --- | --- | --- |
| Client | `dist/client`, built by `npm run build` on Vercel and served from its CDN | `/`, `/access-review` (rewritten to `index.html`), and the hashed assets |
| Gateway | One Vercel Function, `api/server.ts` (`src/server/vercel.ts`), `maxDuration` 300 s | `/api/auth/*`, `/health`, `/ready`, and the `/ws` upgrade. Holds browser sockets, never rooms |
| Worker | One Vercel daemon built from `Dockerfile.worker` (`src/server/worker.ts`) | The room Runtime: rooms, games, AI players, narrator, screening, ice breakers, model calls. The only room authority |
| Redis | `REDIS_URL` | Commands, events, socket tickets, the worker lease, and the access-request lock. Browsers never reach it |

### Where each concern runs

Each job the single process does across sockets and accounts has one place in the split. The gateway
keeps everything about a browser socket and an account; the worker keeps everything about rooms.

| Concern | Runs on | How |
| --- | --- | --- |
| Clerk session and approval checks for `/api/auth/*` | Gateway | Same router and access service as the single process |
| Socket tickets | Gateway, stored in Redis | `aah:v2:ticket:<ticket>` written with `SET EX 20 NX`, consumed with `GETDEL` and checked against the origin, so the ticket request and the upgrade may reach different Function instances |
| Upgrade admission (path, ticket, origin, live approval, 8 s deadline) | Gateway | Unchanged; then the socket is relayed |
| Client address for per-IP limits | Gateway | First entry of `x-vercel-forwarded-for`, sent with the `connect` command |
| Protocol heartbeat (30 s ping, terminate on a missed pong) | Gateway | On the real browser socket |
| 30-second reauthorization | Gateway | Each Function instance rechecks the sessions of its own sockets |
| Closing an account's sockets when the owner denies it | Gateway, then worker | The deciding instance closes its own sockets and queues a `revoke` command; the worker closes that account's sockets on every gateway with 4003 |
| Access-request serialization | Gateway, lock in Redis | `aah:v2:lock:access:<userId>`, so two instances cannot send the first owner email twice |
| Rooms, seats, host role, lobby grace, takeover (4001), empty-room sweep | Worker | Unchanged Runtime; each relayed connection looks like a WebSocket to it |
| Room capacity, running games, model calls, per-connection and per-IP create and start limits | Worker | Unchanged; one worker means one set of counters |
| Bounds per browser socket | Gateway | 64 unsent frames (1008), 1 MiB of unread output (1013 "Connection is too slow.") |
| Planned refresh | Gateway, then worker | Every socket is closed with 1012 "Refreshing game connection." 270 s after it opened, before the 300 s limit. The worker keeps that seat bound for up to 10 s, until the browser reclaims it from its new socket, so other players see no disconnect and the game does not treat the player as away |
| Liveness of relayed connections | Both | Gateways pulse their open connection ids every 20 s; the worker closes a connection it has not heard from in 55 s |
| `/health` | Gateway and worker | Gateway: 200 while the Function runs. Worker: port 8081, 200 only while it holds the lease |
| `/ready` | Gateway | 200 when accounts are configured and a worker holds the lease; otherwise 503 with `accounts_not_configured`, `worker_unavailable`, or `relay_unavailable` |
| Shutdown | Worker | On SIGTERM: stop reading commands, close every relayed socket with 1012, abort rooms, finish publishing, release the lease, close Redis |

The relay keys live under `aah:v2:` (the internal prefix keeps the old letters, decision D-20): the
`commands` list (at most 2,000 entries, expires 120 s after the last push), the `worker` lease (30 s,
renewed every 10 s), one `gateway:<id>` channel per Function instance, `ticket:<ticket>`, and
`lock:<name>`. Use a Redis database of its own for each environment.

The prefix is `aah:v2:` because the production Redis database still holds an older, incompatible relay
deployment under `aah:v1:`, with its own worker lease and a different command format. This deployment
never reads or writes those keys, so the two cannot take each other's lease or commands, even while both
run during the switchover. Once the old deployment is gone, its `aah:v1:` keys expire on their own (the
command list 120 s after its last push, the lease 30 s after its last renewal).

### Settings

Set these in the Vercel project for the Production environment. The daemon receives the project's
environment variables too. Nothing is read from `.env` or `game-access.config.json` (neither is uploaded).

| Variable | Needed by | Required |
| --- | --- | --- |
| `REDIS_URL` | Gateway and worker | yes |
| `VITE_CLERK_PUBLISHABLE_KEY` | Client build (read when Vercel runs `npm run build`) | yes |
| `CLERK_SECRET_KEY` | Gateway | yes |
| `GAME_OWNER_EMAIL` | Gateway | yes |
| `APP_PUBLIC_URL` | Gateway | yes: the exact `https://` origin players open, `https://unverifaid.vercel.app` for the hosted game. It is the only origin the gateway accepts, so a preview URL or a second domain is refused with 403 |
| `OPENROUTER_API_KEY` (or `XAI_API_KEY`, `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`) | Worker | for live AI players; without any key the worker plays the scripted AI |
| `RESEND_API_KEY`, `APPROVAL_EMAIL_FROM` | Gateway | no: owner notification email |
| `CLERK_JWT_KEY`, `CLERK_API_URL` | Gateway | no |
| `LLM_MODE`, `AGENT_PROVIDER`, `MODERATOR_PROVIDER`, model and effort settings, `MODERATOR_TIMEOUT_MS`, `ICEBREAKER_*` | Worker | no |
| `SHUTDOWN_TIMEOUT_MS` | Worker | no; keep it at or under 12000 so shutdown fits the daemon's 15 s grace period |

`PORT`, `BIND_HOST`, `TRUSTED_PROXIES`, and the client build check do not apply on Vercel: Vercel owns the
listener and the CDN, the worker listens only on 8081 for its health probe, and the gateway takes the
client address from `x-vercel-forwarded-for`. Without `REDIS_URL` or the account settings the gateway
fails closed: `/ready` and `/api/auth` answer 503 and every upgrade is refused. Without `REDIS_URL` the
worker exits.

### What is uploaded and built

`vercel deploy` uploads this working folder, filtered by `.vercelignore` (an allow-list). The build needs:

- `api/`, `src/` (without the restored media folders), `package.json`, `package-lock.json`, the three
  `tsconfig*.json` files, `vite.config.ts`, and `vercel.json`;
- `scripts/restore-assets.mjs`, `build/assets/runtime/`, and `build/assets/SHA256SUMS.txt` (about 86 MB):
  `npm run build` runs `prebuild`, which copies the models, textures, role cards, mode pictures, sounds,
  tutorial voice, logo, and credits from `build/assets/runtime` into `src/client/public` and
  `src/client/assets` and verifies every hash before Vite builds `dist/client`. The restored folders are
  git-ignored and are not uploaded, so the build machine always gets the verified copies;
- `Dockerfile.worker` and `.dockerignore`, for the worker image.

Everything else stays local: `.env*`, `game-access.config.json`, `.git`, `.vercel`, `.kiro`, `.tmp`,
`node_modules`, `dist`, `tests`, the brief, and the `build/assets` reference and pipeline folders.

### Deploy

Deploy from the project root with the Vercel CLI. `vercel link` connects the folder to the Vercel project once.

```sh
npm i -g vercel        # once
vercel link            # once, to the project that holds the settings above
vercel deploy --prod
```

Then check `https://unverifaid.vercel.app/health` (200) and `https://unverifaid.vercel.app/ready`: it answers 503 with
`worker_unavailable` until the worker holds the lease, which takes a few seconds after the daemon starts,
and up to 30 s when the previous worker crashed without releasing it. The worker logs
`[worker] Holding the worker lease; serving rooms`.

**Run one worker only.** Keep `"instances": { "iad1": 1 }`. The lease makes sure only one worker owns rooms
at a time: a second worker waits for the lease and answers its health probe with 503, and a worker whose
lease is taken or cannot be renewed closes its sockets and exits. A second worker would not share rooms,
so raising the count adds nothing.

### What a redeploy does to running games

Rooms and games live only in the worker's memory, as in the single process: a redeploy that replaces the
worker ends every running game. The old worker receives SIGTERM, closes every relayed socket with 1012,
aborts its rooms, and releases the lease; the new worker takes the lease with a new epoch, and gateways close
any socket of the old epoch with 1012. Browsers reconnect with a new ticket, find that their room no longer
exists, and return to the menu. Account approvals live in Clerk and are unaffected.

Old Function instances keep their open sockets until the 270 s refresh; new connections reach the new
Function. Between deploys, every player's socket is refreshed every 270 s. The browser treats that close (1012
"Refreshing game connection.") as a planned refresh: it reconnects at once with a new ticket and reclaims its
seat, reconnect token, host role, and game view without a notice, a sound, or a "Connection lost" status.
Anything the player sends during the refresh is held and sent once the seat is back. Only
when the new socket has not opened within 5 s does it show the normal reconnecting notice.

Roll back with `vercel rollback` (or promote an earlier deployment); running games end the same way.

### Relay tests

The relay's unit tests run against an in-memory store. The Redis integration test
(`tests/server/relay-redis.integration.test.ts`) runs only with `RUN_REDIS_INTEGRATION=1` and a `REDIS_URL`
that points at a disposable database, never the production one.
