# Deployment

unverifAId runs as **one long-running Node 24 process** that serves the built client, the
account endpoints (`/api/auth`), the health endpoints, and the game WebSocket (`/ws`). Put an HTTPS
reverse proxy in front of it.

**Run one replica.** Rooms, running games, and socket tickets are kept in memory by that process. A restart ends every active game, and a second instance would not share rooms or tickets. Redis, gateways, a
separate worker, and multi-instance hosting are not supported by this milestone.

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
| `APP_PUBLIC_URL` | yes | Public `https://` URL with no credentials or path, for example `https://game.example.com`. It is the only browser origin the server accepts. |
| `PORT` | no | Listening port. Default 3000. |
| `BIND_HOST` | no | Address to bind in production: an IP such as `0.0.0.0` (default) or `::`. Development always binds `127.0.0.1` and ignores this. |
| `TRUSTED_PROXIES` | no | Comma-separated IPs or CIDR subnets of your reverse proxy. Only these peers may supply `X-Forwarded-For`. Blank trusts none. |
| `SHUTDOWN_TIMEOUT_MS` | no | Graceful shutdown limit, 1000 to 120000. Default 10000. |
| `LLM_MODE` | no | `mock` selects scripted AI players. It never disables sign-in. |
| `CLERK_JWT_KEY`, `CLERK_API_URL`, `RESEND_API_KEY`, `APPROVAL_EMAIL_FROM` | no | Clerk key and endpoint overrides and the owner notification email. |
| `XAI_API_KEY`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, model settings | no | AI providers. See `.env.example` for the full list. |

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
