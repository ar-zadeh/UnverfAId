# Completion Record: 00-foundation

Closed on 2026-11-12. Evidence files (Git-ignored) are in `.tmp/evidence/`:
`environment.md`, `review-log.md`, `gate-13.md`, `restore.md`, `checkout.md`,
`final-checks.md`, `final-npm-test.txt`, and the manual-check scripts and raw
results under `tools/` and `manual/`.

## Environment

- Node.js: `v24.14.1` (`node --version`)
- npm: `11.21.2` (`npm --version`)
- Operating system: Microsoft Windows 11 Pro, version 10.0.26300 (build 26300)
- Shell: PowerShell 7; Git 2.46.0.windows.1
- Browser for shell checks: Microsoft Edge 157.0.4341.46, headless, driven over the DevTools protocol on 127.0.0.1

## Final checks

Run in this order after the last change to any source, test, or configuration file.
After these checks only `tasks.md` checkboxes and this record changed.

| # | Check | Command line | Exit code | Status |
| --- | --- | --- | --- | --- |
| 1 | Clean install | `npm ci` (then `npm ls`) | 0 (`npm ls` 0) | passed |
| 2 | Typecheck | `npm run typecheck` | 0 | passed |
| 3 | Tests | `npm test` | 0 | passed |
| 4 | Client build | `npm run build` | 0 | passed |
| 5 | Production health check | `$env:PORT='3100'; npm start`, then `GET http://localhost:3100/health`, then console Ctrl+C | npm exit 1 after Ctrl+C | passed |

Details:

1. `npm ci`: `package.json` and `package-lock.json` hashes equal before and after, and `git status` shows neither changed. `npm ls` reports the 15 direct dependencies with no missing, invalid, extraneous, or unmet peer entries. A clean clone (`git clone`, no `node_modules`) also gave `npm ci` 0, `npm ls` 0, and an empty `git status`.
2. `npm run typecheck`: shared 0, client 0, server 0.
3. `npm test`: 44 test files; 553 tests passed, 0 failed, 0 skipped. Restored assets were present. The same suite also passed (44 files, 553 passed) in a copy of the final tree without `src/client/public/`, `src/client/assets/`, `dist/`, or `.env`.
4. `npm run build`: `dist/client/index.html`, `dist/client/assets/index-Btm0xB2y.js`, `dist/client/assets/index-y-W-Lk1Z.css`, and nothing else, with restored assets present.
5. Production health check (FND-EVID-05): `npm start` ran after the `npm run build` in check 4 exited 0. Port 3100. Startup line `AI Against Humanity server listening on port 3100 (production)`. `GET /health` returned status 200 with body `{"status":"ok"}` (`application/json; charset=utf-8`). Stop: a real console Ctrl+C (`CTRL_C_EVENT`). Exit code after the stop: npm exited with code 1; port 3100 was free 0.9 s after Ctrl+C. The server process run directly (`node --import tsx src/server/index.ts --mode=production`) exits with code 0 on the same Ctrl+C, so npm's 1 comes from npm and `cmd.exe` receiving the console event, not from the server.

Brief integrity after all checks: `git status --porcelain build/` empty; `sha256sum -c SHA256SUMS.txt` in `build/assets/` exit 0, 197 OK.

## Asset restore (FND-EVID-07)

- Command: `npm run assets:restore` (runs `node scripts/restore-assets.mjs`)
- Exit code: 0 on every run; `Verified 49 runtime asset files.` each time (a sequential second run gave the same count)
- Missing or mismatched files: none. An independent `Get-FileHash` and byte comparison matched all 49 files; all nine licence, source, and credit files were present.
- `git status --porcelain` was identical before and after (no restored file listed).
- From a POSIX shell (Git Bash 5.2.26) the same script restored 49 files to a temp folder with exit 0 twice.
- Status: passed.

## Manual checks

All were performed by the orchestrator with tools; none needed a human. Details in `.tmp/evidence/final-checks.md`.

| Check | Requirements | Result | Status |
| --- | --- | --- | --- |
| Watch restart after saving a server file | FND-SCRIPT-01 | Restart within 380 ms | passed |
| `npm run dev` starts both processes | FND-SCRIPT-02, FND-SCRIPT-03, FND-DEV-01 | Server on 3000, Vite on 5173; `/apix` and `/health` stay with Vite | passed |
| Failure propagation | FND-SCRIPT-04 | `PORT=abc`: client exits 1, server stopped 0.3 s later, runner exit 1 | passed |
| Ctrl+C cleanup | FND-SCRIPT-12 | Runner gone 0.7 s after a real Ctrl+C; 3000 and 5173 free | passed |
| Proxy round trip | FND-DEV-02, FND-DEV-03 | Method, path, query, header, and body preserved to an echo upstream; status, headers, body returned; WebSocket messages both ways through `ws://localhost:5173/ws`; with the foundation server, `/api/x` 404 JSON and `/ws` 503 reach the client | passed |
| Busy port 5173 | FND-DEV-06 | Exit 1, `Port 5173 is already in use`, no other port | passed |
| Server stopped | FND-DEV-07 | `/api` 502 in 15 ms, `/ws` closed within 6 ms, shell still served | passed |
| Browser console and network panel | FND-SHELL-06, FND-SHELL-05, FND-ASSET-05 | Title and heading correct, no exceptions or console errors; only shell files, Vite's dev client, and the browser's automatic `/favicon.ico` (404) requested | passed |
| Ctrl+C on the server | FND-STOP-03 | Exit 0, port released | passed |
| Forced shutdown on a signal | FND-STOP-04 | Exit 1 at 10.56 s with a stalled response | passed |
| SIGTERM delivery | FND-STOP-03, FND-STOP-04 | Not deliverable on Windows | pending: on Linux or macOS run `npm run build && PORT=3100 npm start &`, then `kill -TERM <server pid>`; expect exit 0 and the port released (and exit 1 after 10 s while a client stalls a large download) |

Observation (not a requirement failure): if the server fails at startup inside `npm run dev` (for example port 3000 already in use), `tsx watch` stays alive waiting for file changes, so no dev process exits and Vite keeps running. FND-SCRIPT-04 only applies once a process exits.

## Requirement status

`implemented` means a test or a recorded check above supports it.

| ID | Status | Evidence or reason |
| --- | --- | --- |
| FND-REPO-01 | implemented | One repository at the root (`environment.md`, task 1.1) |
| FND-REPO-02 | implemented | `tests/tooling/typecheck-boundaries.test.ts`; no `src/` import of `tests/` |
| FND-REPO-03 | implemented | `tests/tooling/legacy-prefix.test.ts` (spec documents included) |
| FND-REPO-04 | implemented | Outputs in `dist/` and `.tmp/`; `build/` unchanged |
| FND-REPO-05 | implemented | `git status --porcelain build/` empty and 197/197 hashes OK after all checks |
| FND-REPO-06 | implemented | Existing repository reused without history or config changes (task 1.1) |
| FND-REPO-07 | implemented | `legacy-prefix.test.ts` finds the prefix in unmodified `build/` files |
| FND-DEPS-01 | implemented | `tests/tooling/manifest.test.ts` |
| FND-DEPS-02 | implemented | `manifest.test.ts` |
| FND-DEPS-03 | implemented | `manifest.test.ts` |
| FND-DEPS-04 | implemented | Committed lockfile v3 from npm 11.x on Node 24; `manifest.test.ts`; `git check-ignore` |
| FND-DEPS-05 | implemented | Check 1, including a clean clone |
| FND-DEPS-06 | implemented | `design.md` dependency table equals the lockfile (task 1.4) |
| FND-DEPS-07 | implemented | `manifest.test.ts` |
| FND-DEPS-08 | implemented | Check 1 (`npm ls` 0) |
| FND-TS-01 | implemented | `typecheck-boundaries.test.ts` (`--showConfig`, `--listFiles`) |
| FND-TS-02 | implemented | `typecheck-boundaries.test.ts` |
| FND-TS-03 | implemented | `typecheck-boundaries.test.ts` |
| FND-TS-04 | implemented | `typecheck-boundaries.test.ts` fixtures |
| FND-TS-05 | implemented | `typecheck-boundaries.test.ts` |
| FND-TS-06 | implemented | `typecheck-boundaries.test.ts` fixtures |
| FND-TS-07 | implemented | `typecheck-boundaries.test.ts` fixtures |
| FND-TS-08 | implemented | Check 2 |
| FND-TS-09 | implemented | `typecheck-boundaries.test.ts` fixtures |
| FND-SCRIPT-01 | implemented | Manual check: watch restart |
| FND-SCRIPT-02 | implemented | Manual check: dev startup |
| FND-SCRIPT-03 | implemented | Manual check: dev startup |
| FND-SCRIPT-04 | implemented | Manual check: failure propagation (see observation) |
| FND-SCRIPT-05 | implemented | `tests/build/client-build.test.ts`; check 4 |
| FND-SCRIPT-06 | implemented | `tests/process/entry.test.ts`; check 5 |
| FND-SCRIPT-07 | implemented | Check 2 |
| FND-SCRIPT-08 | implemented | Check 3; `tests/process/vitest-filters.test.ts` (same file set with `dist/`) |
| FND-SCRIPT-09 | implemented | `vitest-filters.test.ts` |
| FND-SCRIPT-10 | implemented | `vitest-filters.test.ts` |
| FND-SCRIPT-11 | implemented | `entry.test.ts` (missing build) |
| FND-SCRIPT-12 | implemented | Manual check: Ctrl+C cleanup |
| FND-SCRIPT-13 | implemented | `tests/unit/vite-config.test.ts`; manual busy-port check |
| FND-DEV-01 | implemented | `tests/unit/dev-proxy.property.test.ts`; manual dev check |
| FND-DEV-02 | implemented | `dev-proxy.property.test.ts`; manual proxy round trip |
| FND-DEV-03 | implemented | `dev-proxy.property.test.ts`; manual proxy round trip |
| FND-DEV-04 | implemented | `tests/unit/port-resolution.property.test.ts` |
| FND-DEV-05 | implemented | `tests/process/vite-port.test.ts` |
| FND-DEV-06 | implemented | Manual busy-port check |
| FND-DEV-07 | implemented | Manual server-stopped check |
| FND-CFG-01 | implemented | `tests/unit/port.test.ts` |
| FND-CFG-02 | implemented | `port.test.ts`; `port-round-trip.property.test.ts` |
| FND-CFG-03 | implemented | `port.test.ts`; `port-reject.property.test.ts` |
| FND-CFG-04 | implemented | `entry.test.ts` (`PORT=abc`) |
| FND-CFG-05 | implemented | Properties 1 and 2 |
| FND-CFG-06 | implemented | `tests/process/entry.test.ts` (after FU-02): disposable project fixtures with synthetic `.env` files — fixture `PORT` used, process `PORT` wins, empty process `PORT` wins (default 3000); the developer's real `.env` is never read (EX-02 closed) |
| FND-CFG-07 | implemented | `tests/unit/config.test.ts`; Property 4 |
| FND-CFG-08 | implemented | `entry.test.ts` and checks 3 and 5 ran with no `.env` |
| FND-CFG-09 | implemented | `env.test.ts`; `env-precedence.property.test.ts` |
| FND-HTTP-01 | implemented | `tests/http/app.test.ts`; `tests/server/listen.test.ts` |
| FND-HTTP-02 | implemented | `app.test.ts`; Property 10 |
| FND-HTTP-03 | implemented | Property 10 |
| FND-HTTP-04 | implemented | `listen.test.ts` |
| FND-HTTP-05 | implemented | `entry.test.ts`; check 5 |
| FND-HTTP-06 | implemented | Property 12 |
| FND-HTTP-07 | implemented | Property 11 |
| FND-HTTP-08 | implemented | `listen.test.ts`; `entry.test.ts` |
| FND-HTTP-09 | implemented | `listen.test.ts`; `app.test.ts` |
| FND-PROD-01 | implemented | `tests/http/static.test.ts`; Property 13 |
| FND-PROD-02 | implemented | `static.test.ts` |
| FND-PROD-03 | implemented | `static.test.ts`; Property 13 |
| FND-PROD-04 | implemented | `entry.test.ts`; `listen.test.ts` |
| FND-PROD-05 | implemented | `app.test.ts` |
| FND-PROD-06 | implemented | `static.test.ts`; Property 14; `inject-isolation.test.ts` |
| FND-PROD-07 | implemented | Property 10 |
| FND-PROD-08 | implemented | `static.test.ts`; Property 13 |
| FND-WS-01 | implemented | `tests/server/upgrade.test.ts`; Property 15 |
| FND-WS-02 | implemented | `upgrade.test.ts`; Property 15 |
| FND-WS-03 | implemented | `upgrade.test.ts` |
| FND-WS-04 | implemented | `tests/unit/upgrade.test.ts`; Property 15 |
| FND-WS-05 | implemented | Property 15 |
| FND-WS-06 | implemented | `tests/server/upgrade.test.ts` |
| FND-STOP-01 | implemented | `tests/server/lifecycle.test.ts`; manual Ctrl+C on the server |
| FND-STOP-02 | implemented | `lifecycle.test.ts`; Property 10 |
| FND-STOP-03 | pending | SIGINT: exit 0 on a real Ctrl+C (manual check). SIGTERM cannot be delivered on Windows; see the SIGTERM row under "Manual checks" for the command |
| FND-STOP-04 | pending | Programmatic path: `lifecycle.test.ts`. SIGINT path: exit 1 at 10.56 s (manual check). SIGTERM path not verifiable on Windows; same command as above |
| FND-STOP-05 | implemented | `lifecycle.test.ts` (20 cycles, listener counts) |
| FND-STOP-06 | implemented | Property 16 |
| FND-STOP-07 | implemented | `lifecycle.test.ts` |
| FND-STOP-08 | implemented | Review: no test sends an OS signal |
| FND-SHELL-01 | implemented | `tests/client/shell.test.ts` |
| FND-SHELL-02 | implemented | `shell.test.ts`; Property 17 |
| FND-SHELL-03 | implemented | `shell.test.ts` |
| FND-SHELL-04 | implemented | `typecheck-boundaries.test.ts` (`--listFiles`) |
| FND-SHELL-05 | implemented | `client-build.test.ts`; browser network check |
| FND-SHELL-06 | implemented | Headless Edge check (dev and production) |
| FND-ENV-01 | implemented | `tests/tooling/env-template.test.ts` |
| FND-ENV-02 | implemented | `env-template.test.ts` |
| FND-ENV-03 | implemented | `env-template.test.ts` |
| FND-ENV-04 | implemented | `client-build.test.ts` |
| FND-ENV-05 | implemented | `client-build.test.ts` |
| FND-ENV-06 | implemented | `client-build.test.ts` |
| FND-ENV-07 | implemented | `env-template.test.ts` |
| FND-IGNORE-01 | implemented | `tests/tooling/ignore-rules.test.ts` |
| FND-IGNORE-02 | implemented | `ignore-rules.test.ts` |
| FND-IGNORE-03 | implemented | `ignore-rules.test.ts` |
| FND-IGNORE-04 | implemented | `ignore-rules.test.ts` |
| FND-IGNORE-05 | implemented | `ignore-rules.test.ts` |
| FND-IGNORE-06 | implemented | `core.autocrlf=true` clone, 197/197 OK (`checkout.md`) |
| FND-IGNORE-07 | implemented | `ignore-rules.test.ts` |
| FND-IGNORE-08 | implemented | `ignore-rules.test.ts`; `git status` unchanged after the real restore |
| FND-TEST-01 | implemented | Review of test names |
| FND-TEST-02 | implemented | `lifecycle.test.ts`; `inject-isolation.test.ts` |
| FND-TEST-03 | implemented | `port.test.ts`; `config.test.ts` |
| FND-TEST-04 | implemented | `tests/server/upgrade.test.ts` |
| FND-TEST-05 | pending | Check 3 ran with no `.env` and no Secret_Variable set, and review found only loopback targets, but network access was not removed. To complete: disconnect every non-loopback network adapter (or run in a container with `--network none`), run `npm test`, expect exit 0. |
| FND-TEST-06 | implemented | Review: loopback only, no external services |
| FND-TEST-07 | implemented | Review of contrast cases during each task |
| FND-TEST-08 | implemented | Test teardown; `inject-isolation.test.ts`; `lifecycle.test.ts` |
| FND-TEST-09 | implemented | `vitest.config.ts`; `tests/helpers/server.ts` deadlines |
| FND-TEST-10 | implemented | `tests/unit/deadline.test.ts` |
| FND-TEST-11 | implemented | `entry.test.ts` |
| FND-TEST-12 | implemented | `tests/unit/random.test.ts` |
| FND-RNG-01 | implemented | Property 6 |
| FND-RNG-02 | implemented | Property 7 |
| FND-RNG-03 | implemented | `random.test.ts` literals |
| FND-RNG-04 | implemented | `random.test.ts` |
| FND-RNG-05 | implemented | Property 8 |
| FND-RNG-06 | implemented | `random.test.ts` |
| FND-RNG-07 | implemented | Property 9 |
| FND-SEC-01 | implemented | Review; Properties 10 and 12 |
| FND-SEC-02 | implemented | `typecheck-boundaries.test.ts`; review |
| FND-SEC-03 | implemented | `entry.test.ts` sentinels |
| FND-SEC-04 | implemented | Property 8; typecheck boundaries; review |
| FND-SEC-05 | implemented | Properties 10 and 12 |
| FND-SEC-06 | implemented | `typecheck-boundaries.test.ts`; `client-build.test.ts` |
| FND-SEC-07 | implemented | `entry.test.ts` |
| FND-STEER-01 | implemented | `tests/tooling/steering.test.ts` |
| FND-STEER-02 | implemented | `steering.test.ts` |
| FND-STEER-03 | implemented | `steering.test.ts` |
| FND-STEER-04 | implemented | `steering.test.ts` |
| FND-STEER-05 | implemented | `steering.test.ts` |
| FND-STEER-06 | implemented | `steering.test.ts` |
| FND-STEER-07 | implemented | `steering.test.ts` |
| FND-STEER-08 | implemented | `steering.test.ts` |
| FND-ASSET-01 | implemented | Restore tests; real restore; POSIX-shell run |
| FND-ASSET-02 | implemented | Properties 18 and 19; real restore |
| FND-ASSET-03 | implemented | Real restore: 9 licence, source, and credit files verified |
| FND-ASSET-04 | implemented | 197/197 hashes OK; restored media byte-identical |
| FND-ASSET-05 | implemented | `client-build.test.ts` with restored assets present; browser network check |
| FND-ASSET-06 | implemented | Real restore: same count on repeat runs |
| FND-ASSET-07 | implemented | Property 19; `restore-assets.test.ts` |
| FND-ASSET-08 | implemented | Final tree without restored folders: typecheck, test, build all 0 |
| FND-EVID-01 | implemented | This record |
| FND-EVID-02 | implemented | "Environment" above |
| FND-EVID-03 | implemented | Pending items name their reasons and commands |
| FND-EVID-04 | implemented | Decision tables below |
| FND-EVID-05 | implemented | Check 5 details |
| FND-EVID-06 | implemented | No performed check failed; the earlier gate-13 failure is recorded in `gate-13.md` and was fixed |
| FND-EVID-07 | implemented | "Asset restore" above |

## Created or changed files

Paths relative to the Project root, excluding `build/` (the brief, committed unchanged) and Git-ignored paths.

- Policy and configuration: `.editorconfig`, `.env.example`, `.gitattributes`, `.gitignore`, `.kiroignore`, `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.client.json`, `tsconfig.server.json`, `vite.config.ts`, `vitest.config.ts`
- Steering: `.kiro/steering/product.md`, `.kiro/steering/tech.md`, `.kiro/steering/structure.md`, `.kiro/steering/protocol.md`
- Spec: `.kiro/specs/00-foundation/.config.kiro`, `requirements.md`, `design.md`, `tasks.md`, `completion-record.md`
- Scripts: `scripts/restore-assets.mjs`
- Source: `src/shared/port.ts`, `src/shared/random.ts`, `src/server/config.ts`, `src/server/env.ts`, `src/server/app.ts`, `src/server/upgrade.ts`, `src/server/server.ts`, `src/server/index.ts`, `src/client/index.html`, `src/client/main.ts`, `src/client/shell.ts`, `src/client/styles.css`
- Test helpers: `tests/helpers/deadline.ts`, `env.ts`, `inject.ts`, `process.ts`, `raw-socket.ts`, `require-tests-reporter.ts`, `semver-range.ts`, `server.ts`, `tmp.ts`
- Tests (44 files): `tests/build/client-build.test.ts`; `tests/client/shell.test.ts`, `shell-mount.property.test.ts`; `tests/http/app.test.ts`, `static.test.ts`, `inject-isolation.test.ts`, `api-not-found.property.test.ts`, `health-invariance.property.test.ts`, `health-methods.property.test.ts`, `static-routing.property.test.ts`, `traversal.property.test.ts`; `tests/process/entry.test.ts`, `vite-port.test.ts`, `vitest-filters.test.ts`; `tests/scripts/restore-assets.test.ts`, `restore-copy.property.test.ts`, `restore-faults.property.test.ts`; `tests/server/upgrade.test.ts`, `listen.test.ts`, `lifecycle.test.ts`, `upgrade-refusal.property.test.ts`, `close-idempotent.property.test.ts`; `tests/tooling/typecheck-boundaries.test.ts`, `manifest.test.ts`, `ignore-rules.test.ts`, `env-template.test.ts`, `steering.test.ts`, `legacy-prefix.test.ts`; `tests/unit/port.test.ts`, `port-round-trip.property.test.ts`, `port-reject.property.test.ts`, `port-resolution.property.test.ts`, `random.test.ts`, `random-determinism.property.test.ts`, `random-range.property.test.ts`, `random-independence.property.test.ts`, `random-invalid-seed.property.test.ts`, `config.test.ts`, `env.test.ts`, `env-precedence.property.test.ts`, `deadline.test.ts`, `dev-proxy.property.test.ts`, `vite-config.test.ts`, `upgrade.test.ts`

Not part of this spec and not committed: `.kiro/agents/` and `.kiro/settings/` (local agent and CLI settings). Git-ignored: `node_modules/`, `dist/`, `.tmp/`, and the restored assets under `src/client/public/` and `src/client/assets/`.

## Foundation decisions

| ID | Resolution | Recorded in |
| --- | --- | --- |
| FND-OD-01 | LF via `.gitattributes` (`* text=auto eol=lf`), binary markers, `/build/** -text`; `.editorconfig`; no formatter dependency | `design.md` |
| FND-OD-02 | Express 5; resolved versions in the dependency table equal the lockfile | `design.md` |
| FND-OD-03 | Asset_Restore selected; script, tests, and one real restore (49 files) done | `design.md`; this record |
| FND-OD-04 | Restored assets Git-ignored at four root-anchored paths and reproduced with `npm run assets:restore`; `06-scene-and-audio` decides whether to commit them (revisit before `07-hosting`, Q-17) | `requirements.md`; `design.md` |
| FND-OD-05 | `/ws` answers 503 until `03-rooms-and-access`; other paths 404 | `design.md` |
| FND-OD-06 | Three.js deferred to the first rendering spec; listed as planned in `tech.md` | `design.md`; `.kiro/steering/tech.md` |
| FND-OD-07 | `src/shared/random.ts` exporting `mulberry32` | `design.md` |
| FND-OD-08 | Server reads only `.env`; revisit in `07-hosting` | `design.md` |
| FND-OD-09 | `npm start` runs `node --import tsx src/server/index.ts --mode=production`; production installs need devDependencies until `07-hosting` | `design.md` |
| FND-OD-10 | SPA fallback for extensionless GET/HEAD paths outside `/api` and `/health`; confirmation owner `04-client-hud` | `design.md` |
| FND-OD-11 | `!/build/**` re-includes the brief; `/build/** -text` disables conversion | `design.md` |

Later-spec obligations added during implementation (`design.md`, "Obligations for later specs"):

- `06-scene-and-audio`: `vite.config.ts` sets `publicDir: false`; enable public assets (or an asset pipeline) when runtime assets are loaded, and update `tests/build/client-build.test.ts` and `tests/unit/vite-config.test.ts`.
- `07-hosting`: the server binds `127.0.0.1` only (default host in `createServer().listen`, no host passed by `index.ts`); choose the production bind address before any deployment.
- All later specs: use `inject` / `injectRawTarget` from `tests/helpers/inject.ts`, which isolates Express's shared prototypes; never pass an Express app to light-my-request directly.

## Product decisions

| ID | Owning spec(s) |
| --- | --- |
| D-01 | `02-rules-engine` |
| D-02 | `02-rules-engine` |
| D-03 | `02-rules-engine`, `04-client-hud` |
| D-04 | `04-client-hud` |
| D-05 | `06-scene-and-audio` |
| D-06 | `04-client-hud`, `06-scene-and-audio` |
| D-07 | `06-scene-and-audio` |
| D-08 | `07-hosting` |
| D-09 | `01-contracts` |

## Fallbacks taken

- Vite config loader: not needed; Vite's default loader resolved the `.js` imports of `.ts` modules (task 6.3).
- Zero-test reporter: `process.exitCode = 1` from `onTestRunEnd` was enough; the throwing fallback was not needed (task 1.6).

No Secret_Variable value appears in this record.

## Checkpoint acceptance (2026-11-12)

The user accepted the foundation checkpoint at commit `bd1adf1` with the four
verification exceptions below tracked explicitly. Each stays `pending` in the
requirement table above until its verification is performed and recorded here.

| Exception | IDs | Required verification | Done when |
| --- | --- | --- | --- |
| EX-01 SIGTERM shutdown | FND-STOP-03, FND-STOP-04 | On a Linux or macOS machine (or a Linux container): `npm ci && npm run build`, start `PORT=3100 npm start`, send `kill -TERM <server pid>`; expect exit 0 and port 3100 released within 10 s. Repeat with a client stalling a large static download; expect exit 1 after the 10 s force timer. | Both exit codes, the OS and Node versions, and the commands are recorded |
| EX-02 `.env` loading end to end | FND-CFG-06 | **Closed 2026-11-12 by FU-02.** Automated tests in `tests/process/entry.test.ts` start the entry from disposable project copies with synthetic `.env` files (dummy values): fixture `PORT` is used, a process `PORT` wins, an empty process `PORT` wins and means 3000, and a fixture `PORT=abc` is rejected like a process value. The developer's real `.env` was never read; its size and modification time were unchanged before and after. | Recorded under "Foundation gates rerun" |
| EX-03 Offline test run | FND-TEST-05 | Run `npm test` with external networking blocked and loopback allowed (for example a container with only a loopback interface, or an outbound firewall rule for `node.exe` that allows `127.0.0.0/8` and `::1`), with no Secret_Variable in the environment. | Exit 0, the test counts, and the blocking method are recorded |

Requirements on every future run of these checks and of the automated suite:

- Automated tests never depend on the developer's real credentials and make no live provider calls. Tests that need configuration build it from test-supplied values or synthetic files in disposable directories.
- The developer's real `.env` stays private: it is ignored by Git (`.gitignore:1:.env`) and by `.kiroignore` (`.kiroignore:1:.env`), it is neither tracked nor staged, and no check reads, prints, copies, or modifies it. This status was verified on 2026-11-12 from paths and ignore rules only.

### Follow-ups

| ID | Kind | Finding | Proposed resolution | Owner |
| --- | --- | --- | --- | --- |
| FU-01 | Development usability | When the server fails at startup inside `npm run dev` (for example port 3000 already in use), `tsx watch` keeps running and waits for file changes, so no dev process exits and Vite keeps serving. FND-SCRIPT-04 is not violated (no process exits), but the developer sees a running client with a dead server. | Decide whether `dev:server` should exit on a startup failure (for example a wrapper that exits when the first start fails) or print a clearer banner; add a manual check for the chosen behavior. | Next spec that touches the dev scripts (`03-rooms-and-access` or `07-hosting`) |
| FU-02 | Test independence | With the developer's `.env` now present, the six tests in `tests/process/entry.test.ts` skipped by design, and the Vite process tests spawned Vite at the Project root, where it reads the root `.env`. | **Resolved 2026-11-12** (tasks 6.3, 6.6, 10.1 reopened with the user's approval): `tests/helpers/project-fixture.ts` creates disposable copies under `.tmp/fixture-*` with `package.json`, the tsconfig files, `vite.config.ts`, `src/`, and an optional synthetic `.env`; every entry and Vite spawn now runs there. All `.env`-presence skips are removed; new cases cover FND-CFG-06/08/09 and file-sourced build sentinels. | Done |
| FU-03 | Test independence | The main Vitest process loads `VITE_*` keys from the Project-root `.env` into `import.meta.env` and `process.env` (observed in a disposable probe with synthetic values: `VITE_PROBE` loaded, `PLAIN_PROBE` not). `cleanChildEnv` strips only Env_Template names, so a non-template `VITE_*` key from the real `.env` would reach spawned children. No test asserts on these values. | **Resolved 2026-11-12** (task 1.6 reopened with the user's approval): `vitest.config.ts` sets `envDir: false` at the top level, so the runner loads none of `.env`, `.env.local`, `.env.test`, `.env.test.local`; `cleanChildEnv` strips every inherited `VITE_*` name (case-insensitive on Windows) and still passes values supplied through its `extra` argument. Regressions: `tests/unit/env.test.ts` (unlisted synthetic `VITE_*`, lower-case name, explicit values) and `tests/process/vitest-env.test.ts` (probe in disposable fixtures with dummy `.env*` files sees no synthetic key; failing control with a config lacking `envDir` sees all four `VITE_*` keys; child sees an explicit but not an inherited `VITE_*`). | Done |

### Foundation gates rerun (after FU-02, 2026-11-12)

Run by the orchestrator after the last foundation test change. The developer's
real `.env` was present at the Project root throughout; only its size and
modification time were checked (unchanged), never its contents.

| # | Check | Where | Command | Exit | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Clean install | disposable copy of all tracked and untracked-not-ignored files (`.tmp/fresh-gates`, no `.env`, no `node_modules`) | `npm ci`, then `npm ls` | 0, 0 | passed (manifest and lockfile hashes unchanged) |
| 2 | Typecheck | Project root, and the disposable copy | `npm run typecheck` | 0, 0 | passed |
| 3 | Tests | Project root (real `.env` present), and the disposable copy | `npm test` | 0, 0 | passed: 44 files, 561 passed, 0 failed, 0 skipped in both |
| 4 | Client build | Project root, and the disposable copy | `npm run build` | 0, 0 | passed: identical output hashes in both (`index.html`, `assets/index-Btm0xB2y.js`, `assets/index-y-W-Lk1Z.css`), so the real `.env` did not affect the build |
| 5 | Production health check | disposable copy, after its `npm run build` exited 0 | `$env:PORT='3100'; npm start`, `GET http://localhost:3100/health`, real console Ctrl+C | npm 1 after Ctrl+C | passed: 200 `{"status":"ok"}`, port free 0.9 s after Ctrl+C; the server process run directly exits 0 on Ctrl+C |

The health check ran in the disposable copy so that the production server never
loaded the developer's real `.env`. Brief integrity afterwards:
`git status --porcelain build/` empty; `sha256sum -c SHA256SUMS.txt` exit 0.
The disposable copy was removed.

### Foundation gates rerun (after FU-03, 2026-11-12)

Run by the orchestrator after the FU-03 change. The developer's real .env was
present at the Project root throughout. Only its size (324 bytes) and
modification time were checked, and both were identical before and after the
runs. Its contents were never read.

| # | Check | Where | Command | Exit | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Clean install | disposable git-initialised copy of all tracked and untracked-not-ignored files (.tmp/fresh-gates, no .env, no 
ode_modules) | `npm ci`, then `npm ls` | 0, 0 | passed |
| 2 | Typecheck | Project root, and the disposable copy | `npm run typecheck` | 0, 0 | passed |
| 3 | Tests | Project root (real .env present), and the disposable copy | `npm test` | 0, 0 | passed: 45 files, 570 passed, 0 failed, 0 skipped in both |
| 4 | Client build | Project root, and the disposable copy | `npm run build` | 0, 0 | passed: identical output hashes in the copy (`index.html` 5B0295F957D8, `index-Btm0xB2y.js` 9920E4586A5F, `index-y-W-Lk1Z.css` B64B1760E3A9, first 12 hex digits) |
| 5 | Production health check | disposable copy, after its `npm run build` exited 0 | `PORT=3100 npm start`, `GET http://127.0.0.1:3100/health`, process tree stopped | n/a | passed: 200 `{"status":"ok"}`, port released |

A first copy without `build/` and without a Git repository failed nine
tooling tests that need a repository and the brief. That was an invalid
setup, not a code defect. The second copy is a `git init` repository
containing all 307 files, including `build/`, and passed.

Brief integrity: `git status --porcelain build/` empty; `sha256sum -c SHA256SUMS.txt`
(Git for Windows) exit 0, 197 OK. The disposable copy was removed.

Still pending, unchanged: EX-01 (SIGTERM on Linux or macOS) and EX-03 (offline run).
