#!/usr/bin/env bash
# Release smoke test for the Docker package (08-release-verification). Run from Linux or WSL after
#   docker build --build-arg VITE_CLERK_PUBLISHABLE_KEY=<public key> -t aah-release-verify:1 .
# It starts throw-away containers named aah-rv-*, with dummy secrets and a fake Clerk Backend API that runs
# inside the container's own network namespace. Nothing leaves the container and only aah-rv-* is removed.
# Usage: DOCKER=docker IMAGE=aah-release-verify:1 scripts/verify-image.sh
set -u
DOCKER="${DOCKER:-docker}"
IMAGE="${IMAGE:-aah-release-verify:1}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PUBLIC="https://game.example.test"
FAILS=0

say() { printf '\n== %s\n' "$*"; }
expect() { # expect <description> <command...>
  local description="$1"; shift
  if "$@" >/dev/null 2>&1; then printf 'PASS  %s\n' "$description"; else printf 'FAIL  %s\n' "$description"; FAILS=$((FAILS + 1)); fi
}
cleanup() { "$DOCKER" rm -f aah-rv-v4 aah-rv-smoke aah-rv-v6 aah-rv-unconfigured >/dev/null 2>&1; }
trap cleanup EXIT
for _ in $(seq 1 60); do "$DOCKER" info >/dev/null 2>&1 && break; sleep 2; done
expect "the Docker daemon answers" "$DOCKER" info
cleanup

APP_ENV=(-e CLERK_SECRET_KEY=sk_test_fixture_secret -e CLERK_API_URL=http://127.0.0.1:4555 -e GAME_OWNER_EMAIL=boss@example.test -e "APP_PUBLIC_URL=$PUBLIC" -e LLM_MODE=mock -e SHUTDOWN_TIMEOUT_MS=5000)

has_log() { "$DOCKER" logs "$1" 2>&1 | grep -q -- "$2"; }

wait_healthy() { # wait_healthy <container> <seconds>
  local deadline=$((SECONDS + $2)) status
  while [ "$SECONDS" -lt "$deadline" ]; do
    status="$("$DOCKER" inspect -f '{{.State.Health.Status}}' "$1" 2>/dev/null)"
    [ "$status" = "healthy" ] && return 0
    sleep 2
  done
  return 1
}

install_smoke() { # install_smoke <container>
  "$DOCKER" exec -u root "$1" mkdir -p /app/rv-smoke
  "$DOCKER" cp "$ROOT/tests/helpers/fake-clerk.ts" "$1:/app/rv-smoke/fake-clerk.ts"
  "$DOCKER" cp "$ROOT/tests/helpers/docker-smoke.ts" "$1:/app/rv-smoke/docker-smoke.ts"
}

say "1. Image contents and size"
inventory="$("$DOCKER" run --rm --entrypoint ls "$IMAGE" -A /app)"
printf '%s\n' "$inventory"
expect "inventory is real: package.json, dist, node_modules and src are present" test "$(printf '%s\n' "$inventory" | grep -cE '^(package.json|dist|node_modules|src)$')" = "4"
"$DOCKER" run --rm --entrypoint du "$IMAGE" -sh /app/node_modules /app/dist /app/src /app
"$DOCKER" image inspect -f 'image size: {{.Size}} bytes, user: {{.Config.User}}, stop signal: {{.Config.StopSignal}}' "$IMAGE"
FIND='find /app -not -path "/app/node_modules/*" \( -name ".env*" -o -name tests -o -name build -o -name .git -o -name .kiro -o -name "*.blend" -o -name "*.map" -o -name recordings -o -name trailer -o -name "*.pem" -o -name "*.key" \) -print'
extras="$("$DOCKER" run --rm --entrypoint sh "$IMAGE" -c "$FIND")"
expect "no env files, tests, build brief, authoring files, recordings, maps or keys outside node_modules" test -z "$extras"
[ -n "$extras" ] && printf '%s\n' "$extras"
# Positive control: the same search must find a file that is planted under a matching name.
planted="$("$DOCKER" run --rm --user root --entrypoint sh "$IMAGE" -c "touch /app/.env.planted && $FIND")"
expect "the leftover search finds a planted .env file (positive control)" test "$planted" = "/app/.env.planted"
expect "client build has index.html, credits, models and textures" "$DOCKER" run --rm --entrypoint sh "$IMAGE" -c 'test -f /app/dist/client/index.html && test -f /app/dist/client/voice-credits.txt && ls /app/dist/client/models/realistic/*/*.glb >/dev/null && ls /app/dist/client/textures/bunker >/dev/null'
"$DOCKER" run --rm --entrypoint sh "$IMAGE" -c 'ls /app/dist/client/models/realistic/*/*.glb | wc -l; du -sh /app/dist/client'
expect "runs as the node user" test "$("$DOCKER" run --rm --entrypoint id "$IMAGE" -un)" = "node"
say "2. IPv4 container: health, readiness, routes, accounts, proxy accounting, bounded shutdown"
"$DOCKER" run -d --name aah-rv-v4 -p 127.0.0.1:3100:3000 "${APP_ENV[@]}" -e TRUSTED_PROXIES=127.0.0.1 "$IMAGE" >/dev/null
expect "docker health becomes healthy (HEALTHCHECK uses the repaired health command)" wait_healthy aah-rv-v4 120
expect "published port answers /health from the host" curl -fsS http://127.0.0.1:3100/health
expect "published port answers /ready from the host" curl -fsS http://127.0.0.1:3100/ready
# The smoke driver runs in a sidecar that shares the app container's network namespace, so it outlives the
# app and can record how the server ends its open socket. The repository's helpers are mounted read-only.
"$DOCKER" run -d --name aah-rv-smoke --network container:aah-rv-v4 -v "$ROOT/tests/helpers:/app/rv-smoke:ro" -w /app \
  -e SMOKE_HOLD=1 -e SMOKE_TRUSTED=1 -e "SMOKE_ORIGIN=$PUBLIC" --entrypoint node "$IMAGE" --import tsx rv-smoke/docker-smoke.ts >/dev/null
for _ in $(seq 1 90); do "$DOCKER" logs aah-rv-smoke 2>&1 | grep -q '"summary"' && break; sleep 1; done
for _ in $(seq 1 30); do has_log aah-rv-smoke '"holding":true' && break; sleep 1; done
"$DOCKER" logs aah-rv-smoke 2>&1
smoke_failed="$("$DOCKER" logs aah-rv-smoke 2>&1 | grep -c '"ok":false')"
expect "smoke checks all pass (v4)" test "$smoke_failed" = "0"
expect "smoke reached its summary line (v4)" has_log aah-rv-smoke '"summary"'
expect "a seated socket is open on the app while it is stopped" has_log aah-rv-smoke '"holding":true'
start="$(date +%s.%N)"
"$DOCKER" stop -t 15 aah-rv-v4 >/dev/null
elapsed="$(echo "$(date +%s.%N) - $start" | bc)"
printf 'docker stop took %s s, exit code %s\n' "$elapsed" "$("$DOCKER" inspect -f '{{.State.ExitCode}}' aah-rv-v4)"
expect "container exits 0 on SIGTERM" test "$("$DOCKER" inspect -f '{{.State.ExitCode}}' aah-rv-v4)" = "0"
expect "stop finished well inside the 15 s grace" test "$(echo "$elapsed < 8" | bc)" = "1"
for _ in $(seq 1 20); do [ "$("$DOCKER" inspect -f '{{.State.Running}}' aah-rv-smoke)" = "false" ] && break; sleep 1; done
expect "the seated socket was closed with code 1012" has_log aah-rv-smoke '"heldSocketClosedWith":1012'
"$DOCKER" logs aah-rv-smoke 2>&1 | tail -n 2
"$DOCKER" logs aah-rv-v4 2>&1 | tail -n 6

say "3. IPv6 container: wildcard bind on ::, the health command and routes over ::1"
"$DOCKER" run -d --name aah-rv-v6 "${APP_ENV[@]}" -e BIND_HOST=:: "$IMAGE" >/dev/null
expect "docker health becomes healthy with BIND_HOST=::" wait_healthy aah-rv-v6 120
expect "health command exits 0 inside the :: container" "$DOCKER" exec aah-rv-v6 node scripts/healthcheck.mjs
expect "the app answers /ready on [::1]" "$DOCKER" exec aah-rv-v6 node -e 'fetch("http://[::1]:3000/ready").then((r) => process.exit(r.status === 200 ? 0 : 1), () => process.exit(1))'
install_smoke aah-rv-v6
"$DOCKER" exec -w /app -e "SMOKE_BASE=http://[::1]:3000" -e "SMOKE_ORIGIN=$PUBLIC" aah-rv-v6 node --import tsx rv-smoke/docker-smoke.ts > /tmp/aah-rv-v6.log 2>&1
smoke_status=$?
cat /tmp/aah-rv-v6.log
expect "smoke checks all pass over [::1] (no trusted proxy)" test "$smoke_status" = "0"
"$DOCKER" stop -t 15 aah-rv-v6 >/dev/null
expect "IPv6 container exits 0 on SIGTERM" test "$("$DOCKER" inspect -f '{{.State.ExitCode}}' aah-rv-v6)" = "0"

say "4. IPv4-only bind address 0.0.0.0 is probed through 127.0.0.1 (default), and an unconfigured container is not ready"
"$DOCKER" run -d --name aah-rv-unconfigured -e LLM_MODE=mock "$IMAGE" >/dev/null
sleep 8
expect "health command exits 1 when accounts are not configured" test "$("$DOCKER" exec aah-rv-unconfigured node scripts/healthcheck.mjs >/dev/null 2>&1; echo $?)" = "1"
expect "/ready answers 503 accounts_not_configured" test "$("$DOCKER" exec aah-rv-unconfigured node -e 'fetch("http://127.0.0.1:3000/ready").then(async (r) => { console.log(r.status, (await r.json()).reason); })')" = "503 accounts_not_configured"
expect "/health still answers 200 (liveness)" "$DOCKER" exec aah-rv-unconfigured node -e 'fetch("http://127.0.0.1:3000/health").then((r) => process.exit(r.status === 200 ? 0 : 1))'

say "Result: $FAILS check(s) failed"
exit "$FAILS"
