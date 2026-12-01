# Design Document: 00-foundation

## Overview

This design implements the requirements in
`.kiro/specs/00-foundation/requirements.md` (the authority for this spec). It
creates the AI Against Humanity scaffold at the workspace root
`f:\AIAgainstHumanity`: locked dependencies, three TypeScript configurations,
the command contract, a browser shell, an Express server with `/health`, a
WebSocket refusal boundary, clean shutdown, the environment template, ignore
and format policy, steering files, a seeded `mulberry32` fixture, an asset
restore script, smoke tests, and the completion record.

The product brief stays in `build/`. Every brief reference that uses the
brief's original `docs` prefix maps to `build/` (FND-REPO-03). This design, like
`requirements.md`, never writes that original prefix literally, so both pass the
FND-REPO-03 text search.

Inputs read for this design: `build/00-kiro-implementation.md` (sections 1, 4,
5, 7), `build/01-project-setup.md`, `build/02-architecture.md` (sections 1, 2,
5, 6), `build/08-3d-scene-and-assets.md` section 3.4 (`seeded()`),
`build/10-test-suite.md` (Tooling and fixtures), `build/11-decisions-and-release-gates.md`
(D-01 to D-09, Q-09, Q-17, Q-18), and `build/assets/README.md`.

### Key design decisions

| Topic | Decision | Rationale |
| --- | --- | --- |
| Express major | Express 5 (`^5.3.0`) | Rejected promises in handlers reach the error handler (FND-HTTP-09 without wrappers); current major with maintained `router`/`send`. Path syntax changes do not affect us: we use `app.use('/api', …)` and exact paths, no `*` wildcards. |
| Server runtime | `tsx` in every mode; no compiled server output | `npm start` must print the FND-PROD-04 diagnostic even when nothing is built; a compiled `dist/server` would fail with a module-not-found error instead. The brief's architecture diagram already says "run with tsx". |
| Production mode | `--mode=production` CLI flag, set by the `start` script | Cross-platform (no `VAR=x cmd`), explicit, and independent of an ambient `NODE_ENV`. |
| Shared PORT rule | Pure `parsePort()` in `src/shared/port.ts`, imported by `src/server/config.ts` and `vite.config.ts` | One rule for both processes (FND-DEV-04); pure, no `process`, so it satisfies FND-SEC-04 and compiles under the client configuration. |
| Test-only HTTP injection | `light-my-request` (dev) | FND-HTTP-01/FND-TEST-02 require calling the app without opening a port. |
| Property tests | `fast-check` (dev) | Generated inputs for the PORT rule, RNG, routing, and restore checks. |
| DOM tests | `happy-dom` (dev), per-file environment | FND-SHELL-02/03 need a DOM; Node tests stay in the `node` environment. |
| Restored assets in Git | Ignored by four root-anchored paths; reproduced by `npm run assets:restore` | Required by FND-IGNORE-01/08 (FND-OD-04, resolved for the foundation). Avoids a second 72 MB copy and line-ending drift on copied `.txt`/`.svg` files. |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    B[index.html + main.ts + styles.css]
  end
  subgraph Dev["Development (npm run dev)"]
    V[Vite dev server :5173<br/>root src/client, strictPort]
    TW[tsx watch src/server/index.ts]
  end
  subgraph Node["Server process (one port)"]
    IDX[index.ts<br/>.env, CLI, signals]
    SRV[server.ts<br/>http.Server, upgrade refusal,<br/>lifecycle, shutdown]
    APP[app.ts<br/>Express: /health, /api 404,<br/>static + SPA fallback in production]
    CFG[config.ts / env.ts]
  end
  SH[src/shared<br/>port.ts, random.ts]
  B -- "GET /" --> V
  V -- "/api, /api/*, /ws (ws:true)" --> SRV
  IDX --> CFG --> SH
  IDX --> SRV --> APP
  V -. vite.config.ts imports .-> SH
  TW --> IDX
```

Production (`npm start`) runs the same `index.ts` with `--mode=production`;
`app.ts` then serves `dist/client`. Development leaves the shell to Vite
(FND-PROD-05).

### Request routing

```mermaid
flowchart TD
  R[HTTP request] --> U{Upgrade header?}
  U -- yes --> UP[server.ts upgrade handler]
  UP --> ST{stopping?}
  ST -- yes --> R503[raw 503, destroy]
  ST -- no --> P{path before ? equals /ws}
  P -- yes --> R503
  P -- no --> R404[raw 404, destroy]
  U -- no --> H{path /health}
  H -- GET/HEAD --> HS{stopping?}
  HS -- no --> OK[200 status ok]
  HS -- yes --> SO[503 status stopping]
  H -- other method --> M405[405 Allow GET, HEAD]
  H -- no --> A{path /api or /api/...}
  A -- yes --> J404[404 JSON]
  A -- no --> MD{production?}
  MD -- no --> J404
  MD -- yes --> T{traversal?}
  T -- yes --> E400[400 JSON]
  T -- no --> F{file exists in dist/client}
  F -- yes --> FILE[200 file bytes]
  F -- no --> X{last segment has extension}
  X -- yes --> J404
  X -- no, GET/HEAD --> IDXH[200 index.html]
```

### Server lifecycle

```mermaid
stateDiagram-v2
  [*] --> created: createServer()
  created --> listening: listen() ok
  created --> failed: listen() EADDRINUSE / error
  created --> stopping: close()
  listening --> stopping: close() / SIGINT / SIGTERM
  stopping --> stopped: all connections closed (forced=false)
  stopping --> stopped: 10 s force timer fired (forced=true)
  stopped --> [*]
```

### Shutdown sequence

```mermaid
sequenceDiagram
  participant Caller as index.ts signal / test
  participant S as server.ts
  participant H as http.Server
  participant W as WebSocketServer (noServer)
  Caller->>S: close()
  alt already stopping
    S-->>Caller: same pending promise
  else first call
    S->>S: state = stopping; start 10 s timer (unref)
    S->>H: close() (stop listening) + closeIdleConnections()
    S->>W: client.close(1001, "Server shutting down") for each; wss.close()
    S->>S: destroy pending upgrade-refusal sockets, clear their timers
    Note over H: in-flight requests finish; responses carry Connection: close
    H-->>S: 'close' (all connections ended)
    S->>S: clear force timer; state = stopped
    S-->>Caller: { forced: false }
  end
  opt 10 s elapsed first
    S->>H: closeAllConnections()
    S->>W: terminate() each client
    S-->>Caller: { forced: true }
  end
```

## Components and Interfaces

### File inventory

All paths are relative to the workspace root. "Owner" is always this spec.

| File | Responsibility | Requirements |
| --- | --- | --- |
| `package.json` | `type: module`, `engines.node: ^24.0.0`, scripts, 4 runtime deps, dev deps | FND-DEPS-01..03, 07, FND-SCRIPT-* |
| `package-lock.json` | Committed lockfile (`lockfileVersion` 3) from npm 11.x on Node 24 | FND-DEPS-04, 05, 08 |
| `tsconfig.json` | Shared_Config: `src/shared`, `tests`, `scripts`, `vite.config.ts`, `vitest.config.ts`; Bundler resolution; DOM + Node types for tests | FND-TS-03, 05, 08 |
| `tsconfig.client.json` | Client_Config: `src/client`, `src/shared`; DOM; Bundler; no Node types | FND-TS-01, 05, 07, 09 |
| `tsconfig.server.json` | Server_Config: `src/server`, `src/shared`; NodeNext; Node types; no DOM | FND-TS-02, 04, 05, 06 |
| `vite.config.ts` | Root `src/client`, port 5173 strict, `/api` + `/ws` proxy, build to `dist/client` | FND-DEV-*, FND-SCRIPT-02, 05, 13, FND-ENV-04..06 |
| `vitest.config.ts` | Node environment, `tests/**/*.test.ts`, timeouts, restore settings, zero-test reporter | FND-SCRIPT-08..10, FND-TEST-08, 09 |
| `.env.example` | Env_Template (9 variables, comments, empty secrets, `PORT=3000`) | FND-ENV-01..03, 07 |
| `.gitignore` | Git_Ignore patterns including the four restored-asset paths, `build/` re-included | FND-IGNORE-01, 02, 08, FND-OD-04, 11 |
| `.gitattributes` | LF for text outside `build/`, binary markers, `build/**` untouched | FND-IGNORE-04, 06 |
| `.editorconfig` | UTF-8, LF, final newline, 2 spaces, Markdown keeps trailing spaces, `build/**` unset | FND-IGNORE-05 |
| `.kiroignore` | Kiro_Ignore with `build/assets/**` except its README and SHA256SUMS, plus restored `models/` and `textures/` | FND-IGNORE-03, 07, FND-OD-04 |
| `src/shared/port.ts` | `parsePort()`, `DEFAULT_PORT`, `PortConfigError` | FND-CFG-01..03, 05, FND-DEV-04 |
| `src/shared/random.ts` | `mulberry32(seed)` Seeded_RNG factory | FND-RNG-*, FND-OD-07 |
| `src/server/config.ts` | `loadConfig(env)` and `parseCliArgs(argv)`; pure over supplied inputs | FND-CFG-04, 07, FND-OD-09 |
| `src/server/env.ts` | `readEnvFile(path)` and `applyEnvFile(target, parsed)` (`.env` precedence) | FND-CFG-06, 08, 09, FND-OD-08 |
| `src/server/app.ts` | `createApp(options)` Express factory: health, `/api` 404, production static + SPA fallback, traversal guard, JSON 404/500 | FND-HTTP-01..03, 06, 07, 09, FND-PROD-*, FND-SEC-01, 05 |
| `src/server/server.ts` | `createServer(options)`: `http.Server`, upgrade refusal, lifecycle, idempotent close with force timer; `assertClientBuild()` | FND-HTTP-04, 08, FND-WS-*, FND-STOP-01..07, FND-PROD-04 |
| `src/server/upgrade.ts` | Pure `classifyUpgradePath()` and `formatRefusal()` | FND-WS-01, 02, 04 |
| `src/server/index.ts` | Entry: load `.env`, parse CLI, load config, check build, start, startup line, signal handlers | FND-CFG-04, 06, FND-HTTP-05, 08, FND-SCRIPT-01, 06, 11, FND-STOP-03..05, FND-SEC-07 |
| `src/client/index.html` | Shell document: `lang="en"`, viewport, title, `styles.css`, module `main.ts`, `#app` | FND-SHELL-01, 05, FND-ASSET-05 |
| `src/client/shell.ts` | `SHELL_ROOT_ID`, `mountShell(doc)` (testable without side effects) | FND-SHELL-02, 03 |
| `src/client/main.ts` | Calls `mountShell(document)`; nothing else | FND-SHELL-02..05 |
| `src/client/styles.css` | Minimal shell styling; no `url()` to assets | FND-SHELL-05, FND-ASSET-05 |
| `scripts/restore-assets.mjs` | Asset_Restore: preflight hashes, copy, verify, report (Node built-ins only) | FND-ASSET-01..03, 06, 07 |
| `tests/unit/*.test.ts` | Port, config, env, RNG, upgrade classification/format | See Testing Strategy |
| `tests/http/*.test.ts` | App via injection: health, API 404, 405, 500, static, traversal | See Testing Strategy |
| `tests/server/*.test.ts` | Real loopback server: upgrade refusal, lifecycle, port in use | See Testing Strategy |
| `tests/process/*.test.ts` | Spawned entry point: missing build, bad PORT, startup line, secret sentinels | See Testing Strategy |
| `tests/client/shell.test.ts` | happy-dom shell mount tests | FND-SHELL-02, 03 |
| `tests/build/client-build.test.ts` | Spawned `vite build` to a temp out dir with env sentinels | FND-ENV-04..06, FND-SCRIPT-05, FND-SHELL-05 |
| `tests/tooling/*.test.ts` | Typecheck boundary fixtures, ignore rules, env template, steering limits | FND-TS-04, 06, 07, 09, FND-IGNORE-*, FND-ENV-01..03, FND-STEER-* |
| `tests/scripts/restore-assets.test.ts` | Restore against generated temp trees | FND-ASSET-01..03, 06, 07 |
| `tests/helpers/inject.ts` | `inject(app, request)` wrapper over `light-my-request` | FND-TEST-02 |
| `tests/helpers/server.ts` | `startTestServer()` on `127.0.0.1:0` with deadlines and guaranteed close | FND-TEST-08..10 |
| `tests/helpers/deadline.ts` | `withDeadline(phase, ms, promise)` naming `startup`/`teardown` | FND-TEST-09, 10 |
| `tests/helpers/raw-socket.ts` | Raw HTTP/1.1 upgrade client recording bytes and close time | FND-TEST-04 |
| `tests/helpers/process.ts` | `spawnEntry(args, env)` with a clean env and a kill timeout | FND-TEST-11 |
| `tests/helpers/env.ts` | Sentinel generation, clean child environments | FND-ENV-05, FND-SEC-03 |
| `tests/helpers/tmp.ts` | Temp directories under `.tmp/` with removal in `afterEach` | FND-TEST-08 |
| `tests/helpers/require-tests-reporter.ts` | Vitest reporter: exit code 1 when no test ran | FND-SCRIPT-09, 10 |
| `.kiro/steering/product.md`, `tech.md`, `structure.md` | Always-included steering (≤ 40 lines each) | FND-STEER-01..03, 05..08 |
| `.kiro/steering/protocol.md` | `fileMatch` steering for protocol files | FND-STEER-04..07 |
| `.kiro/specs/00-foundation/completion-record.md` | Completion_Record written when the spec closes | FND-EVID-* |

No file is created under `src/client/public/` or `src/client/assets/` except by
the restore script, and every file the script writes falls under one of the four
Git-ignored restored-asset paths (FND-IGNORE-01, 08). Nothing is written under
`build/` (FND-REPO-04, 05, 07).

### Dependencies (FND-DEPS-06, FND-OD-02)

Versions below are the latest stable releases reported by `npm view` on this
machine during design (November 2026). They are proposed ranges. The setup task
installs them, reads the resolved versions from `package-lock.json`, and
updates the "Resolved" column; until then that column repeats the proposal.

| Package | Field | Proposed range | Resolved (from lockfile) | Notes |
| --- | --- | --- | --- | --- |
| `express` | dependencies | `^5.3.0` | 5.3.0 | Express 5; `engines >= 18` |
| `ws` | dependencies | `^8.22.2` | 8.22.2 | `WebSocketServer({ noServer: true })` |
| `zod` | dependencies | `^4.6.7` | 4.6.7 | Required by FND-DEPS-02; first used by `01-contracts` |
| `dotenv` | dependencies | `^18.0.10` | 18.0.10 | `parse()` only; v18 logs injection to stderr from `config()`, which we do not call |
| `typescript` | devDependencies | `^7.0.2` | 7.0.2 | Native compiler; same `tsc` CLI. Removed options (`baseUrl`, `node10`/`classic` resolution) are not used. Defaults changed in 6.0 (`types: []`, `strict: true`), so every config sets `types` and `strict` explicitly. |
| `vite` | devDependencies | `^8.3.8` | 8.3.8 | Rolldown bundler; `engines ^20.19 \|\| >=22.12` |
| `vitest` | devDependencies | `^5.1.0` | 5.1.0 | Peer `vite ^6.4 \|\| ^7 \|\| ^8`; `engines ^22.12 \|\| ^24 \|\| >=26`; `clearMocks` defaults to true |
| `tsx` | devDependencies | `^4.23.15` | 4.23.15 | Satisfies Vite's optional peer `tsx ^4.8.1` |
| `concurrently` | devDependencies | `^10.0.7` | 10.0.7 | `engines >= 22` |
| `@types/node` | devDependencies | `^24.19.2` | 24.19.2 | Narrower than a caret on the latest (26.x): types must match the Node 24 runtime. Satisfies Vite (`>=22.12`) and Vitest (`>=24`) peers. |
| `@types/express` | devDependencies | `^5.0.6` | 5.0.6 | Matches Express 5 |
| `@types/ws` | devDependencies | `^8.18.2` | 8.18.2 | Matches ws 8 |
| `fast-check` | devDependencies | `^4.10.2` | 4.10.2 | Required by FND-DEPS-03; property-based tests |
| `light-my-request` | devDependencies | `^6.8.0` | 6.8.0 | Required by FND-DEPS-03; port-free HTTP injection into the Server_App |
| `happy-dom` | devDependencies | `^21.0.4` | 21.0.4 | Required by FND-DEPS-03; DOM environment for Browser_Shell tests |

No package from the `@clerk/` scope, `resend`, `ioredis`, an LLM SDK, or
`three` is added (FND-DEPS-07, FND-OD-06).

Express 5 notes that shape `app.ts`: string wildcards (`*`) are no longer valid
route paths, so `/api` matching uses `app.use('/api', …)` (which matches `/api`
and `/api/...` but not `/apix`); `express.static` uses `send` 1.x, which
answers `..` traversal with 403 and serves `.js` as `text/javascript` and `.glb`
as `model/gltf-binary` through `mime-types` 3; ETags are on by default and are
disabled for the app so conditional request headers cannot turn a health check
into a 304.

Setup note: this machine now reports Node `v24.14.1` with npm `11.21.2` (the
npm bundled with Node 24.14.1 is 11.11.0). FND-DEPS-04 accepts any npm 11.x,
which writes `lockfileVersion` 3, so no tooling change is needed.

### Scripts (FND-SCRIPT)

| Script | Command | Notes |
| --- | --- | --- |
| `dev:server` | `tsx watch --clear-screen=false --include "src/server/**/*" --include "src/shared/**/*" src/server/index.ts` | `--include` makes any saved server file restart the process, not only imported ones (FND-SCRIPT-01). Mode defaults to `development`. |
| `dev:client` | `vite --strictPort` | Config also sets `server.strictPort: true` (FND-SCRIPT-13, FND-DEV-06). |
| `dev` | `concurrently --kill-others --kill-timeout 3000 --names server,client "npm:dev:server" "npm:dev:client"` | `--kill-others` stops the sibling when either exits; the default `--success all` makes a failure exit non-zero (FND-SCRIPT-03, 04). `--kill-timeout` force-kills after 3 s (FND-SCRIPT-12). On Windows concurrently kills the process tree. |
| `build` | `vite build` | `build.emptyOutDir: true` is required because `outDir` is outside the Vite root (FND-SCRIPT-05). |
| `start` | `node --import tsx src/server/index.ts --mode=production` | In-process tsx loader, no watch, no Vite (FND-SCRIPT-06, 11). |
| `typecheck` | `concurrently --group --success all --names shared,client,server "tsc -p tsconfig.json --noEmit" "tsc -p tsconfig.client.json --noEmit" "tsc -p tsconfig.server.json --noEmit"` | Runs all three even if one fails, prints grouped output, exits non-zero if any fails (FND-TS-08, FND-SCRIPT-07). Each config also sets `noEmit: true`. |
| `test` | `vitest run` | One run, no watch (FND-SCRIPT-08). |
| `assets:restore` | `node scripts/restore-assets.mjs` | Same command works in PowerShell and POSIX shells (FND-ASSET-01). |

Double-quoted arguments work in both `cmd.exe` (npm's default script shell on
Windows) and POSIX `sh`. No script uses `VAR=value cmd`, `cp`, `mkdir -p`, or
`rm -rf`.

### TypeScript configurations (FND-TS)

| Option | `tsconfig.json` (Shared) | `tsconfig.client.json` | `tsconfig.server.json` |
| --- | --- | --- | --- |
| `include` | `src/shared`, `tests`, `scripts`, `vite.config.ts`, `vitest.config.ts` | `src/client`, `src/shared` | `src/server`, `src/shared` |
| `module` / `moduleResolution` | `ESNext` / `Bundler` | `ESNext` / `Bundler` | `NodeNext` / `NodeNext` |
| `lib` | `ES2024`, `DOM`, `DOM.Iterable` | `ES2024`, `DOM`, `DOM.Iterable` | `ES2024` |
| `types` | `node` | `vite/client` | `node` |
| `strict` | `true` | `true` | `true` |
| Other | `noEmit`, `allowJs`, `checkJs`, `verbatimModuleSyntax`, `skipLibCheck` | `noEmit`, `verbatimModuleSyntax`, `skipLibCheck` | `noEmit`, `verbatimModuleSyntax`, `skipLibCheck` |

How each boundary is enforced:

- FND-TS-04 (`.js` extension): Server_Config uses NodeNext and the package is
  `type: module`, so an extensionless relative import in `src/server` or
  `src/shared` raises TS2835 naming the file.
- FND-TS-06 (DOM in server/shared): Server_Config has no DOM lib; `document` and
  `window` fail there. `@types/node` declares neither.
- FND-TS-07 (Node globals in client/shared): Client_Config declares only
  `vite/client` types, so `process` and `Buffer` fail there.
- FND-TS-09: Client_Config uses Bundler resolution, which accepts extensionless
  client imports.
- The Shared_Config uses Bundler resolution (not NodeNext) because tests import
  client modules, whose extensionless imports are legal (FND-TS-09). Server
  imports written with `.js` resolve under Bundler too. `src/shared` is still
  held to NodeNext by the Server_Config.
- No option in the strict family is set to `false` in any file (FND-TS-05).

### Vite configuration

`vite.config.ts` exports `resolveDevPort(processEnv, fileEnv)` (for tests) and
a default `defineConfig(({ command }) => …)`:

- `root: 'src/client'`; `envDir` = project root; `envPrefix: 'VITE_'` (the
  default; never `''`). No `define` of `process.env`. Only `VITE_*` values
  reach `import.meta.env` (FND-ENV-04, 05, 07).
- `server: { port: 5173, strictPort: true, host: 'localhost' }`.
- `server.proxy` keys are regular expressions so prefixes match exactly
  (FND-DEV-01..03):
  - `'^/api(?:[/?]|$)'` → `http://localhost:<Port_Setting>`, `changeOrigin: false`.
  - `'^/ws(?:[/?]|$)'` → same target with `ws: true`.
  - `/apix`, `/wsx`, and `/health` match neither and stay with Vite.
- Port_Setting: only for `command === 'serve'`, `parsePort(merged.PORT)` where
  `merged = applyEnvFile({ ...process.env }, readEnvFile('<root>/.env'))`, the
  same precedence as the server (FND-DEV-04). A rejected value throws the
  `PortConfigError`; Vite prints it and exits non-zero before listening
  (FND-DEV-05). `vite build` does not read `PORT`, so a bad `PORT` cannot break
  builds (FND-ENV-06).
- `build: { outDir: <root>/dist/client, emptyOutDir: true, sourcemap: false }`.
- `publicDir: false` for both `serve` and `build`. Vite's default public
  directory would be `src/client/public`, which `npm run assets:restore` fills
  with the restored models, textures, and `voice-credits.txt`. With the default,
  `vite build` copied those files into `dist/client`, which breaks FND-SHELL-05
  and FND-ASSET-05 once the restore has run. Disabling it keeps the build and the
  dev server shell-only whether or not assets are restored. `06-scene-and-audio`
  must enable public assets (for example `publicDir: 'public'` or an explicit
  asset pipeline) when it starts loading them, and must update the build-output
  test in `tests/build/client-build.test.ts` at the same time. (Added after task
  14.1 by user decision; see "Obligations for later specs".)
- Vite's own `.env` loading for `VITE_*` values reads from `envDir`, which may
  include `.env.[mode]` files. Those are Git-ignored by `.env.*` and only expose
  `VITE_*` keys; the server reads only `.env` (FND-OD-08).
- Upstream unavailability (FND-DEV-07) uses Vite's proxy error handling: an HTTP
  error response for `/api`, a closed socket for `/ws`. Verified manually.

`vite.config.ts` imports `./src/shared/port.js` and `./src/server/env.js`; Vite
bundles the config and resolves `.js` to `.ts`. If the setup task finds that
resolution unsupported, the fallback is `--configLoader runner`; the decision is
recorded in the completion record.

### Vitest configuration

`vitest.config.ts` is independent of `vite.config.ts` (an invalid ambient `PORT`
cannot break tests, FND-CFG-07):

- `include: ['tests/**/*.test.ts']`, `exclude: ['node_modules/**', 'dist/**', 'build/**', '.tmp/**']` (FND-SCRIPT-08).
- `environment: 'node'`; shell tests opt in with `// @vitest-environment happy-dom`.
- `passWithNoTests: false` (the default; written explicitly) so zero files exit 1 (FND-SCRIPT-09).
- `testTimeout: 15_000`, `hookTimeout: 15_000`, `teardownTimeout: 15_000` (FND-TEST-09).
- `unstubEnvs: true`, `unstubGlobals: true`, `restoreMocks: true` (FND-TEST-08).
- `reporters: ['default', './tests/helpers/require-tests-reporter.ts']`. The
  reporter's `onTestRunEnd` counts tests whose result is `passed` or `failed`;
  if the count is zero it prints `No tests ran` and sets `process.exitCode = 1`.
  This covers `-t "<name>"` filters that match nothing (FND-SCRIPT-10). The setup
  task verifies the exit code empirically; if Vitest overrides it, the reporter
  throws from `onTestRunEnd` instead.

### Shared modules

```ts
// src/shared/port.ts
export const DEFAULT_PORT = 3000;
export class PortConfigError extends Error { readonly setting = 'PORT'; }
/** undefined or '' -> 3000; /^[1-9][0-9]{0,4}$/ and <= 65535 -> number; else throws. */
export function parsePort(value: string | undefined): number;
```

Error message: `Invalid PORT value ${JSON.stringify(value)}: expected an integer from 1 to 65535 with no sign, leading zero, decimal point, or surrounding whitespace.`
`JSON.stringify` makes whitespace visible. The value is never a secret.

```ts
// src/shared/random.ts
export const MIN_SEED = -2_147_483_648;
export const MAX_SEED = 4_294_967_295;
/** Throws RangeError('Invalid seed: …') for NaN, ±Infinity, non-integers, or out-of-range seeds. */
export function mulberry32(seed: number): () => number;
```

The generator keeps its state in a closure variable initialised to `seed | 0`
(seeds that differ by 2^32 share a state) and runs the step from
`build/08-3d-scene-and-assets.md` section 3.4. No module-level state, no
`Math.random`, no clock (FND-RNG-05, FND-SEC-04). Reference outputs for seed 1,
computed with that function on Node 24.14.1 and stored as literals in the test:
`0.6270739405881613`, `0.002735721180215478`, `0.5274470399599522`,
`0.9810509674716741`, `0.9683778982143849`. Seed 2 starts with
`0.7342509443406016`.

### Server modules

```ts
// src/server/config.ts
export type Mode = 'development' | 'production';
export interface ServerConfig { port: number }
export interface CliOptions { mode: Mode; clientDir: string } // clientDir absolute
export function loadConfig(env: Readonly<Record<string, string | undefined>>): ServerConfig;
export function parseCliArgs(argv: readonly string[], projectRoot: string): CliOptions;
```

`loadConfig` reads only `env.PORT` from its argument. `parseCliArgs` uses
`node:util` `parseArgs` with `strict: true` for `--mode=<development|production>`
(default `development`) and `--client-dir=<path>` (default
`<projectRoot>/dist/client`); unknown flags raise a configuration error.
`--client-dir` exists so the missing-build test can point at an empty temp
directory; it selects files to serve and has no effect on identity.

```ts
// src/server/env.ts
export function readEnvFile(path: string): Record<string, string> | undefined; // undefined on ENOENT
export function applyEnvFile(target: Record<string, string | undefined>,
                             parsed: Record<string, string> | undefined): typeof target;
```

`applyEnvFile` copies a key only when `Object.hasOwn(target, key)` is false, so
a process value (including `''`) wins (FND-CFG-06, 09). A missing file returns
`undefined` and is not an error (FND-CFG-08); other read errors propagate with
the path and error code only.

```ts
// src/server/app.ts
export interface AppOptions {
  mode: Mode;
  clientDir?: string;              // required when mode === 'production'
  isStopping: () => boolean;
}
export function createApp(options: AppOptions): import('express').Express;
```

Middleware order:

1. `app.disable('x-powered-by')`, `app.set('etag', false)`, `app.set('env', mode)`.
2. While stopping: set `Connection: close` on every response.
3. `/health`: `GET` (Express answers `HEAD` from it) sends status 200 or 503,
   `Content-Type: application/json; charset=utf-8`, `Cache-Control: no-store`,
   body `{"status":"ok"}` or `{"status":"stopping"}` as a fixed string. Any other
   method: 405, `Allow: GET, HEAD`, `{"error":"method_not_allowed"}`. The handler
   reads nothing from the request.
4. `app.use('/api', …)`: 404 `{"error":"not_found"}` for every method.
5. Production only:
   - Traversal guard: decode the path with `decodeURIComponent` (a decode error
     gives 400). If any segment of the raw or decoded path is `..`, or the
     decoded path contains `\` or NUL, respond 400 `{"error":"bad_request"}`.
     `send` also rejects `..` with 403 as a second layer (FND-PROD-06).
   - `express.static(clientDir, { index: 'index.html', redirect: false, dotfiles: 'ignore', fallthrough: true })`.
   - SPA fallback: `GET`/`HEAD` whose last path segment has no dot followed by
     at least one character → `res.sendFile(<clientDir>/index.html)` with
     `text/html` (FND-PROD-08, FND-OD-10).
6. Final 404: `{"error":"not_found"}` JSON. In development this covers `GET /` (FND-PROD-05).
7. Error handler (4 arguments): log `err.message` to stderr; respond 500
   `{"error":"internal_error"}` if headers are not sent, otherwise destroy the
   response (FND-HTTP-09).

```ts
// src/server/upgrade.ts
export type UpgradeClass = 'ws' | 'other';
export function classifyUpgradePath(requestTarget: string): UpgradeClass; // path before first '?' === '/ws'
export function formatRefusal(status: 404 | 503): Buffer;
```

`formatRefusal(503)` produces exactly
`HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 19\r\n\r\nService Unavailable`;
`formatRefusal(404)` produces
`HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 9\r\n\r\nNot Found`
(FND-WS-04). No other headers are written.

```ts
// src/server/server.ts
export interface CreateServerOptions {
  mode: Mode;
  clientDir?: string;
  shutdownTimeoutMs?: number;      // default 10_000
  wrapRequestListener?: (inner: http.RequestListener) => http.RequestListener; // tests only
}
export interface CloseResult { forced: boolean }
export interface ServerHandle {
  readonly app: import('express').Express;
  readonly state: 'created' | 'listening' | 'stopping' | 'stopped';
  listen(port: number, host?: string): Promise<{ port: number }>;
  close(): Promise<CloseResult>;
}
export function createServer(options: CreateServerOptions): ServerHandle;
export function assertClientBuild(clientDir: string): void; // throws MissingBuildError
export class MissingBuildError extends Error { readonly path: string }
export class ListenError extends Error { readonly port: number; readonly code: string }
```

- `createServer` builds the app, one `http.Server`, and one
  `WebSocketServer({ noServer: true })`. It binds nothing and starts no timers
  (FND-HTTP-01). `listen(0, '127.0.0.1')` supports ephemeral test ports. The
  `host` argument defaults to `127.0.0.1`, and `index.ts` passes none, so the
  foundation server is loopback-only in every mode; `07-hosting` owns the
  production bind address (see "Obligations for later specs"). The
  `PORT` rule applies only in `index.ts`; port 0 never passes `parsePort`.
- `wrapRequestListener` lets tests add a never-responding route for the forced
  shutdown test. It changes no identity, approval, or routing in production;
  `index.ts` never passes it.
- `listen` rejects with `ListenError` on `EADDRINUSE` or other errors and logs
  nothing itself (FND-HTTP-08).
- Upgrade handler (`server.on('upgrade')`): attach `error` and `close` listeners
  first. Status = 503 if stopping, else 503 for class `ws`, else 404. Then
  `socket.end(formatRefusal(status), () => socket.destroy())`, plus a 500 ms
  unref'd timer that calls `socket.destroy()` if the flush callback has not run
  (client not reading). The timer is cleared on `close`. Sockets and timers sit
  in a `Set` so shutdown can destroy and clear them. `ws.handleUpgrade` is never
  called, so no 101 or frame is written (FND-WS-01..06, FND-STOP-07).
- `close()` follows the shutdown sequence diagram. The first call stores its
  promise; later calls return the same promise (FND-STOP-06). On a server that
  never listened, `close()` enters stopping and resolves `{ forced: false }`
  immediately (used by FND-TEST-02). `close()` never calls `process.exit`
  (FND-STOP-05).
- `assertClientBuild` checks `fs.statSync(<clientDir>/index.html).isFile()`.

```ts
// src/server/index.ts (entry; the only module with top-level side effects)
```

1. `applyEnvFile(process.env, readEnvFile('<root>/.env'))`.
2. `parseCliArgs(process.argv.slice(2))`, `loadConfig(process.env)`.
3. In production, `assertClientBuild(clientDir)`.
4. `createServer(...).listen(port)`; then print one line to stdout:
   `AI Against Humanity server listening on port <port> (<mode>)` (FND-HTTP-05).
5. Register `SIGINT` and `SIGTERM` handlers (only here). Each calls
   `handle.close()`; the first settlement exits with `0` when `forced` is false
   and `1` when true (FND-STOP-03, 04). Repeated signals reuse the same promise.
6. Any error in steps 1–4: print one line to stderr (`PortConfigError` message;
   `Missing client build: <abs path>/index.html. Run "npm run build" first.`;
   `Port <n> is already in use.`; otherwise `Server failed to start: <message>`),
   set `process.exitCode = 1`, and return without listening (FND-CFG-04,
   FND-PROD-04, FND-HTTP-08, FND-SEC-07). No message includes an environment
   value other than the rejected `PORT`.

On Windows, `SIGINT` arrives from console Ctrl+C; `SIGTERM` handlers register
without error but are not delivered. Tests use `close()` (FND-STOP-08).

### Client modules

- `index.html`: `<html lang="en">`, `<meta name="viewport" content="width=device-width, initial-scale=1">`,
  `<title>AI Against Humanity</title>`, `<link rel="stylesheet" href="./styles.css">`,
  `<div id="app"></div>`, `<script type="module" src="./main.ts"></script>`. No favicon link (FND-ASSET-05).
- `shell.ts`: `export const SHELL_ROOT_ID = 'app'`;
  `mountShell(doc: Document): HTMLElement` finds the root or throws
  `Error('Shell root element #app not found')` before touching the document,
  then `root.replaceChildren(h1)` with the text `AI Against Humanity`.
- `main.ts`: `import { mountShell } from './shell'; mountShell(document);`.
- `styles.css`: system font stack and colours; no `url()`, no `@import`.

### Asset restore script

`scripts/restore-assets.mjs` uses only `node:fs`, `node:path`, `node:crypto`,
and `node:url`. It exports `restoreAssets({ sourceRoot, destRoot })` and runs a
CLI `main()` when executed directly (`import.meta.url` equals the argv entry).
CLI flags `--source-root` and `--dest-root` default to `build/assets` and
`src/client` under the project root; tests point them at temp trees.

1. Preflight: require `runtime/public/`, `runtime/client-assets/`, and
   `SHA256SUMS.txt`. Parse each line as `<64 hex><space><' ' or '*'><path>`;
   lines starting with `\` use sha256sum escaping (`\\`, `\n`). Keep entries
   under `runtime/public/` and `runtime/client-assets/`. Hash every listed
   source file and enumerate every source file. Collect missing sources,
   mismatched sources, and source files with no entry. If any exist, print each
   path, copy nothing, exit 1 (FND-ASSET-02, 07).
2. Copy each file with `fs.copyFileSync` (overwrites, bytes unchanged) after
   `fs.mkdirSync(dir, { recursive: true })`. `reference/` and `pipeline/` are
   never read (FND-ASSET-01).
3. Verify: hash each destination file mapped from every selected entry; print
   every missing or mismatched destination path; exit 1 if any.
4. Success: print `Verified <n> runtime asset files.` and exit 0. A second run
   prints the same count (FND-ASSET-06). Today `n` is 49, which includes the
   licence, source, and credit files of FND-ASSET-03.

Destinations and ignore coverage: `build/assets/runtime/public/` holds only
`models/`, `textures/`, and `voice-credits.txt`, so every restored file lands
in `src/client/public/models/`, `src/client/public/textures/`,
`src/client/public/voice-credits.txt`, or `src/client/assets/`. All four are
ignored by `.gitignore` (FND-IGNORE-01, 08), so a restore never changes
`git status`. `.kiroignore` hides the restored `models/` and `textures/` folders
(FND-IGNORE-03); restored `src/client/assets/` files and `voice-credits.txt`
stay visible to Kiro, which keeps the licence and source notes readable. If a
later brief update adds another entry under `runtime/public/`, its destination
is not ignored and appears in `git status`. The FND-IGNORE-08 tooling test
maps every `runtime/` entry in `build/assets/SHA256SUMS.txt` to its destination
and runs `git check-ignore --no-index` on each, so such a change fails a test
instead of passing silently.

### Ignore and format files

`.gitignore` (order matters; the last block re-includes the brief):

```gitignore
.env
.env.*
!.env.example
game-access.config.json
node_modules/
dist/
.tmp/
coverage/
.vitest/
recordings/
trailer/
*.blend
*.blend1
*.pem
*.key
*.p12
*.pfx
# Restored by `npm run assets:restore` from build/assets (FND-IGNORE-01, FND-IGNORE-08, FND-OD-04).
# Kept ignored until 06-scene-and-audio decides whether restored assets are committed; revisit before 07-hosting (Q-17).
/src/client/public/models/
/src/client/public/textures/
/src/client/public/voice-credits.txt
/src/client/assets/
# The product brief is always tracked (FND-IGNORE-02, FND-OD-11)
!/build/**
```

Unanchored patterns apply at any depth. The four restored-asset patterns start
with `/`, so they match only at the Project root: `src/client/assets/` is
ignored, while `x/src/client/assets/`, `src/client/assetsx/`, and other files
directly under `src/client/public/` are not. `!/build/**` re-includes every file
and directory under `build/`, including `build/assets/reference/**/*.blend`.
Because the negation also matches directories, a directory under `build/`
named like an ignored directory (for example `dist` or `node_modules`) is
re-included before Git descends into it, so Git's rule that a file inside an
excluded directory cannot be re-included never applies. No pattern ignores a
directory named `build`, and no negation reaches outside `build/`, so the
restored-asset paths stay ignored.

Verified during design in a scratch Git repository (Git for Windows) with this
exact `.gitignore`, an empty-file mirror of all 211 files currently under
`build/`, and the 49 restored destinations:

- `git check-ignore --no-index --stdin` reported none of the 211 brief files
  as ignored, including the `.blend` under `build/assets/reference/`.
- `git status --porcelain --untracked-files=all` and `git add -A --dry-run`
  listed every brief file and none of the 49 restored files. Decoys
  `build/assets/pipeline/dist/decoy.txt`, `build/node_modules/decoy.txt`, and
  `build/.env` stayed visible.
- `src/client/main.ts`, `src/client/public/other.txt`,
  `src/client/assetsx/a.png`, `x/src/client/assets/a.png`, `.env.example`,
  nested `.env.example`, and `package-lock.json` stayed visible; `.env`,
  `.env.local`, `dist/client/index.html`, and a `*.blend` outside `build/` were
  ignored.

The tooling tests repeat these checks against the real Repository
(FND-IGNORE-01, 02, 08).

`.gitattributes`:

```gitattributes
* text=auto eol=lf
*.png binary
# … one line each for .jpg .jpeg .webp .gif .ico .glb .bin .ktx2 .hdr .exr .ogg .mp3 .wav .blend .blend1 .woff .woff2 .zip
/build/** -text
```

`-text` on `build/**` disables line-ending conversion there, including under
`core.autocrlf=true`, so checkouts keep the SHA256SUMS hashes (FND-IGNORE-06).

`.editorconfig`: `root = true`; `[*]` UTF-8, LF, final newline, space indent of
2, trim trailing whitespace; `[*.md]` `trim_trailing_whitespace = false`;
`[build/**]` sets every property to `unset`.

`.kiroignore` (gitignore syntax; FND-IGNORE-03 including its evidence exception):

```gitignore
.env
.env.*
!.env.example
game-access.config.json
node_modules/
dist/
# Keep temporary output hidden; allow only the root evidence directory.
.tmp/
!/.tmp/
/.tmp/*
!/.tmp/evidence/
recordings/
trailer/
# Brief binaries are hidden; the asset manifests remain readable.
build/assets/**
!build/assets/README.md
!build/assets/SHA256SUMS.txt
# Restored large binaries
/src/client/public/models/
/src/client/public/textures/
*.blend
*.blend1
*.pem
*.key
*.p12
*.pfx
```

`build/assets/**` matches the contents of `build/assets/` but not the folder
itself, so the two negations can re-include files directly inside it; the
pattern `build/assets/` would exclude the folder and make the negations
ineffective. Markdown directly under `build/` is not matched. Verified during
design with the same scratch mirror, using this file as `.gitignore`: the only
visible brief files were the 13 Markdown files directly under `build/`,
`build/assets/README.md`, and `build/assets/SHA256SUMS.txt`; nothing under
`src/client/public/models/` or `src/client/public/textures/` was visible;
`.env.local` was hidden and `.env.example` visible. This assumes Kiro applies
gitignore semantics to `.kiroignore`; the tooling test checks the file with
Git's matcher (FND-IGNORE-03, 07).

Evidence exception: `.tmp/` first excludes temporary directories. `!/.tmp/`
reopens only the root parent, `/.tmp/*` excludes its immediate children again,
and `!/.tmp/evidence/` reopens the evidence subtree. Do not replace these with
only `!.tmp/evidence/**`: Git cannot re-include a child of an excluded parent.
The existing `.gitignore` still excludes evidence from version control. Tasks
1.1, review logging, and 15.2 keep their `.tmp/evidence/` paths. Tooling task
12.3 must verify evidence visibility alongside hidden sibling temp output.

### Environment template

`.env.example` lists, in order, `PORT=3000`, then
`VITE_CLERK_PUBLISHABLE_KEY=`, `CLERK_SECRET_KEY=`, `GAME_OWNER_EMAIL=`,
`APP_PUBLIC_URL=`, `OPENROUTER_API_KEY=`, `XAI_API_KEY=`,
`ANTHROPIC_API_KEY=`, `RESEND_API_KEY=`. Each line has one comment line directly
above it stating purpose, `secret` or `not secret`, and `optional` for the four
provider/email keys. A header comment states that a Git-ignored
`game-access.config.json` may later supply `ownerEmail` and `appUrl` and that
environment variables win (FND-ENV-01..03). `VITE_CLERK_PUBLISHABLE_KEY` is the
only `VITE_` name (FND-ENV-07). Secret_Variables are the seven names other than
`PORT` and `VITE_CLERK_PUBLISHABLE_KEY`.

### Steering files

| File | Front matter | Body outline (≤ 40 lines) |
| --- | --- | --- |
| `product.md` | `inclusion: always` | The section 4 template from `build/00-kiro-implementation.md` with `build/` paths: rulebook owns gameplay; protocol owns wire fields and visibility; both modes; 4–16 seats; roles hidden until game over; fixed timing; latest-message-only human UI; role-filtered AI transcripts; facts and winners from server logic. References `build/README.md` and `build/11-decisions-and-release-gates.md`. |
| `tech.md` | `inclusion: always` | Node.js 24.x; TypeScript ESM; Vite; Express with `ws`; Three.js (planned); Zod; Vitest with deterministic fixtures (`mulberry32` in `src/shared/random.ts`); boundaries: client never imports server, shared imports neither and has no Node/DOM globals, server imports end in `.js`; scripts `dev`, `dev:server`, `dev:client`, `build`, `start`, `typecheck`, `test`, `assets:restore`. |
| `structure.md` | `inclusion: always` | One responsibility line each for `src/shared/`, `src/server/`, `src/client/`, `tests/` (and `tests/helpers/` as the only place for fixtures); active spec `.kiro/specs/00-foundation/`; `build/04-protocol-and-state.md` owns wire fields and visibility and `src/shared/` holds contracts derived from it. |
| `protocol.md` | `inclusion: fileMatch`, `fileMatchPattern: ["src/shared/**/*.ts", "src/server/validation.ts", "src/client/net.ts"]` | The section 4 template with `build/04-protocol-and-state.md`; the four rules from FND-STEER-04. |

Paths are plain text, never `#[[file:…]]` inclusions (FND-STEER-05). No other
steering file uses `inclusion: always` except `no-checks.md`, the owner's always-on rule that agents run no checks (FND-STEER-08).

## Data Models

| Type | Shape | Used by |
| --- | --- | --- |
| `Mode` | `'development' \| 'production'` | config, app, server, startup line |
| `ServerConfig` | `{ port: number }` (1–65535) | index.ts |
| `CliOptions` | `{ mode: Mode; clientDir: string }` | index.ts |
| `EnvMap` | `Record<string, string \| undefined>` | `loadConfig`, `applyEnvFile`, `resolveDevPort` |
| `ServerState` | `'created' \| 'listening' \| 'stopping' \| 'stopped'` | server.ts lifecycle |
| `CloseResult` | `{ forced: boolean }` | `close()`, signal exit code |
| `UpgradeClass` | `'ws' \| 'other'` | upgrade handler |
| `HealthBody` | `{"status":"ok"}` or `{"status":"stopping"}` (exact strings) | health route |
| `ErrorBody` | `{"error":"not_found" \| "method_not_allowed" \| "bad_request" \| "internal_error"}` | app.ts |
| `HashEntry` | `{ hash: string /*64 lowercase hex*/; path: string /*relative to build/assets*/ }` | restore script |
| `RestoreReport` | `{ ok: boolean; verified: number; missing: string[]; mismatched: string[]; unlisted: string[] }` | restore script, tests |
| `CheckRecord` | `{ command: string; exitCode: number \| null; status: 'passed' \| 'failed' \| 'pending'; reason?: string }` | completion record |

Error classes: `PortConfigError` (shared), `MissingBuildError` and `ListenError`
(server), `RangeError('Invalid seed: …')` (RNG).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Reference format: each property cites numeric references (`<requirement
number>.<criterion number>`, for example 6.2 is Requirement 6 criterion 2)
followed by the stable IDs; criterion numbers equal the ID suffixes.

The reflection step removed overlaps from the prework: the PORT round trip
(FND-CFG-02) and rejection (FND-CFG-03) together state FND-CFG-05; FND-CFG-09
is the precedence property composed with the parser; FND-PROD-07, FND-STOP-02,
and the health half of FND-SEC-05 are the health invariance property run in
both modes and both lifecycle states; the pure upgrade-path classification
is folded into the real-socket refusal property, whose oracle is an
independent predicate rather than `classifyUpgradePath` itself (FND-TEST-07);
FND-ASSET-06 idempotence is part of the copy-fidelity property.

### Property 1: PORT round trip

*For any* integer n from 1 to 65535, `parsePort(String(n))` returns n.

**Validates: Requirements 6.2, 6.5**

Stable IDs: FND-CFG-02, FND-CFG-05.

### Property 2: Non-canonical PORT values are rejected

*For any* non-empty string s that is not the canonical decimal form of an
integer from 1 to 65535 (generated from arbitrary strings and from canonical
values mutated with signs, leading zeros, whitespace, decimal points,
exponents, hex prefixes, and values above 65535), `parsePort(s)` throws a
`PortConfigError` whose message contains `PORT`, `JSON.stringify(s)`, and
`1 to 65535`.

**Validates: Requirements 6.3, 6.5**

Stable IDs: FND-CFG-03, FND-CFG-05.

### Property 3: Environment file precedence

*For any* process environment map P and parsed `.env` map F (keys and values
include empty strings), `applyEnvFile(P, F)` yields, for every key in P, P's
value, and for every key only in F, F's value; no other key is added.

**Validates: Requirements 6.6, 6.9**

Stable IDs: FND-CFG-06, FND-CFG-09.

### Property 4: Port resolution uses only supplied values and matches Vite

*For any* ambient `process.env.PORT` value A and supplied environment S (with
or without `PORT`), `loadConfig(S)` either returns `parsePort(S.PORT)` or throws
the same error, independent of A; and `resolveDevPort(S, F)` and
`loadConfig(applyEnvFile({ ...S }, F)).port` either return the same number or
both throw.

**Validates: Requirements 6.7, 5.4**

Stable IDs: FND-CFG-07, FND-DEV-04.

### Property 5: Dev proxy prefix rules

*For any* request target t (generated paths with optional query strings),
the Vite `/api` rule matches t if and only if the path before `?` equals `/api`
or starts with `/api/`, the `/ws` rule matches t if and only if that path
equals `/ws` or starts with `/ws/`, and no rule matches paths such as `/apix`,
`/wsx`, or `/health`.

**Validates: Requirements 5.1, 5.2, 5.3**

Stable IDs: FND-DEV-01, FND-DEV-02, FND-DEV-03.

### Property 6: Seeded RNG determinism and seed wrap

*For any* seed s in [−2,147,483,648, 4,294,967,295], two generators created
with s produce strictly equal first 1,000 values, and when s ± 2^32 is also in
range, the generator for s ± 2^32 produces the same 1,000 values.

**Validates: Requirements 15.1**

Stable IDs: FND-RNG-01.

### Property 7: Seeded RNG range

*For any* valid seed, each of the first 1,000 values is a finite number v with
0 ≤ v < 1.

**Validates: Requirements 15.2**

Stable IDs: FND-RNG-02.

### Property 8: Seeded RNG independence from other instances and globals

*For any* seeds a and b and any interleaving of draws between generator A(a)
and generator B(b), each generator's sequence equals the sequence it produces
when drawn alone, including while `Math.random` and `Date.now` are replaced
with functions that throw.

**Validates: Requirements 15.5, 16.4**

Stable IDs: FND-RNG-05, FND-SEC-04.

### Property 9: Invalid seeds are rejected

*For any* number x that is NaN, ±Infinity, non-integer, below −2,147,483,648,
or above 4,294,967,295, `mulberry32(x)` throws a `RangeError` whose message
contains `Invalid seed` and returns no generator.

**Validates: Requirements 15.7**

Stable IDs: FND-RNG-07.

### Property 10: Health response invariance

*For any* query string and any set of request headers (including
`If-None-Match`, `If-Modified-Since`, `Accept`, cookies, `Authorization`, and
identity-claiming names such as `X-User-Id`, `X-Role`, `X-Owner`,
`X-Approved`), in either mode and either lifecycle state, `GET /health` and
`HEAD /health` return the same status, headers (ignoring `Date`), and body as
the same request without them: 200 with `{"status":"ok"}` while accepting and
503 with `{"status":"stopping"}` while stopping, `application/json`,
`Cache-Control: no-store`, and no body for `HEAD`.

**Validates: Requirements 7.2, 7.3, 8.7, 10.2, 16.5**

Stable IDs: FND-HTTP-02, FND-HTTP-03, FND-PROD-07, FND-STOP-02, FND-SEC-05.

### Property 11: Health rejects other methods

*For any* HTTP method token other than `GET` and `HEAD`, a request to `/health`
returns 405 with `Allow` listing `GET` and `HEAD`, a JSON content type, and a
JSON object body.

**Validates: Requirements 7.7**

Stable IDs: FND-HTTP-07.

### Property 12: API paths are always JSON 404

*For any* HTTP method, any path equal to `/api` or starting with `/api/`, any
query string, and any identity-claiming header, in development and production
(with a fixture client directory that contains `index.html`), the response is
404 with a JSON content type, a JSON object body, and a body that differs from
`index.html`.

**Validates: Requirements 7.6, 16.5**

Stable IDs: FND-HTTP-06, FND-SEC-05.

### Property 13: Production static routing matches the model

*For any* generated set of files (relative paths with extensions such as
`.html`, `.js`, `.css`, `.glb`, `.txt`, random bytes) written to a temp client
directory with an `index.html`, and *for any* request path drawn from those
files, missing paths with extensions, and missing extensionless paths, the
production app returns: 200 with the exact file bytes and the extension's
content type for existing files; 404 with a body other than `index.html` for
missing paths whose last segment has an extension; 200 `text/html` with the
exact `index.html` bytes for missing extensionless paths other than `/health`
and `/api…`.

**Validates: Requirements 8.1, 8.3, 8.8**

Stable IDs: FND-PROD-01, FND-PROD-03, FND-PROD-08.

### Property 14: Traversal never escapes the client directory

*For any* request path built from segments mixing literal `..`, `%2e%2e`,
`%2e.`, `.%2e`, `%2f`, `%5c`, and normal names, the production app responds
with a 4xx status or with a file inside the client directory, and the body
never contains the sentinel content of a file placed next to (outside) the
client directory.

**Validates: Requirements 8.6**

Stable IDs: FND-PROD-06.

### Property 15: Upgrade refusals follow the path rule

*For any* upgrade request to a running server on a loopback ephemeral port
(generated request targets, methods, query strings, and present, missing, or
malformed `Sec-WebSocket-*` headers), the bytes received are exactly the
404 refusal when the target's path before `?` is not `/ws`, and exactly the 503
refusal when it is `/ws`; no response begins with `HTTP/1.1 101`.

**Validates: Requirements 9.1, 9.2, 9.4, 9.5**

Stable IDs: FND-WS-01, FND-WS-02, FND-WS-04, FND-WS-05.

### Property 16: Close is idempotent

*For any* number k ≥ 2 of `close()` calls issued at generated delays during
one shutdown, every returned promise settles with the same `CloseResult` as
the first, and the shutdown sequence (HTTP server close and WebSocket server
close) runs exactly once.

**Validates: Requirements 10.6**

Stable IDs: FND-STOP-06.

### Property 17: Shell mount replaces root content

*For any* set of pre-existing child nodes (elements and text) inside the
`#app` root, `mountShell(document)` leaves the root with exactly one child, an
`h1` whose trimmed text is `AI Against Humanity`, and changes nothing outside
the root.

**Validates: Requirements 11.2**

Stable IDs: FND-SHELL-02.

### Property 18: Restore copies exactly and is idempotent

*For any* generated source tree under `runtime/public/` and
`runtime/client-assets/` (plus decoy files under `reference/` and `pipeline/`)
with a matching `SHA256SUMS.txt`, and an arbitrary pre-existing destination
tree, `restoreAssets` reports success; every destination file equals its
source byte for byte at the mapped path; no decoy file is copied; and a second
run reports success with the same verified count, equal to the number of
selected entries.

**Validates: Requirements 18.1, 18.2, 18.6**

Stable IDs: FND-ASSET-01, FND-ASSET-02, FND-ASSET-06.

### Property 19: Restore reports every source problem and copies nothing

*For any* valid generated tree and any non-empty set of faults (listed source
removed, source bytes changed, unlisted source file added, sums file or a
runtime folder removed), `restoreAssets` fails, reports the path of every
fault, and leaves the destination tree byte-identical to its prior state.

**Validates: Requirements 18.2, 18.7**

Stable IDs: FND-ASSET-02, FND-ASSET-07.

## Error Handling

| Condition | Where detected | Behaviour | Requirement |
| --- | --- | --- | --- |
| Invalid `PORT` (server) | `parsePort` via `loadConfig` in `index.ts` | One stderr line with the `PortConfigError` message; exit code 1; no socket opened | FND-CFG-03, 04, FND-SEC-07 |
| Invalid `PORT` (Vite serve) | `vite.config.ts` | Config throws; Vite prints the error and exits non-zero before binding 5173 | FND-DEV-05 |
| Unknown CLI flag or bad `--mode` | `parseCliArgs` | stderr `Server failed to start: <message>`; exit 1 | FND-SEC-07 |
| `.env` missing | `readEnvFile` | Ignored | FND-CFG-08 |
| `.env` unreadable (not ENOENT) | `readEnvFile` | stderr line naming the path and error code; exit 1 | FND-SEC-07 |
| Production build missing | `assertClientBuild` | stderr `Missing client build: <abs>/index.html. Run "npm run build" first.`; exit 1; no listen | FND-PROD-04, FND-SCRIPT-11 |
| Port in use | `listen` → `ListenError` | stderr `Port <n> is already in use.`; no startup line; exit 1 | FND-HTTP-08 |
| Handler throws or rejects | Express error handler | 500 `{"error":"internal_error"}`; message (not request data) to stderr; server keeps serving | FND-HTTP-09 |
| Malformed percent-encoding / traversal | Traversal guard | 400 `{"error":"bad_request"}` | FND-PROD-06 |
| Upgrade socket error or early close | Upgrade handler listeners | `socket.destroy()`; no throw | FND-WS-06 |
| Upgrade client never reads | 500 ms unref'd timer | `socket.destroy()` | FND-WS-03 |
| Shutdown exceeds 10 s | Force timer | `closeAllConnections()`, terminate WebSocket clients; `{ forced: true }`; signal path exits 1 | FND-STOP-04 |
| Repeated signal / close | Stored close promise | Same promise; no second sequence | FND-STOP-06 |
| Restore preflight fault | `restoreAssets` | Every faulty source path printed; nothing copied; exit 1 | FND-ASSET-07 |
| Restore verification fault | `restoreAssets` | Every faulty destination path printed; exit 1 | FND-ASSET-02 |
| No tests executed | `require-tests-reporter` | `No tests ran`; exit code 1 | FND-SCRIPT-09, 10 |
| Test startup/teardown overrun | `withDeadline` | Error `startup deadline (5000 ms) exceeded` or `teardown …`; teardown still runs | FND-TEST-10 |

No error output includes environment values except the rejected `PORT`, stack
traces in HTTP responses, or request header values.

## Testing Strategy

### Layers

| Layer | Location | How it runs | Covers |
| --- | --- | --- | --- |
| Unit and property | `tests/unit/` | Pure functions, in process | Port parser, env precedence, config, RNG, refusal format, deadline helper |
| HTTP (no port) | `tests/http/` | `createApp`/`createServer` + `tests/helpers/inject.ts` | Health, `/api`, 405, 500, static routing, traversal, stopping state (FND-TEST-02) |
| Loopback server | `tests/server/` | `startTestServer()` on `127.0.0.1:0` | Upgrade refusal (FND-TEST-04), single port, port in use, shutdown, forced shutdown, 20 cycles |
| Process | `tests/process/` | `spawnEntry()` runs `node --import tsx src/server/index.ts …` with a clean env, cwd at the root, a 10 s kill timeout | Missing build (FND-TEST-11), bad `PORT`, startup line, secret sentinels, Vite bad `PORT`, Vitest zero-match exits |
| DOM | `tests/client/` | `// @vitest-environment happy-dom` | Shell mount, missing root, `index.html` structure |
| Build | `tests/build/` | Spawns `vite build --outDir <tmp>` twice (sentinels; empty env), 120 s timeout | FND-ENV-04..06, FND-SCRIPT-05, FND-SHELL-05, FND-ASSET-05 |
| Tooling and artifacts | `tests/tooling/` | `tsc --showConfig`/`--listFiles`, temp boundary fixtures under `.tmp/`, `git check-ignore --no-index`, `git check-attr`, parsing of `.env.example`, `.editorconfig`, steering front matter | FND-TS-*, FND-DEPS-01..03, 07, FND-IGNORE-*, FND-ENV-01..03, 07, FND-STEER-*, FND-REPO-02, 03, FND-SEC-02, 06 |
| Restore | `tests/scripts/` | In-process `restoreAssets` on generated temp trees; one spawned CLI run on a small tree | FND-ASSET-01, 02, 06, 07 |

Artifact tests parse configuration and documentation files whose content is
itself the requirement (for example the Env_Template line format). They make
no assertion on application source text (FND-TEST-07). The tooling test for
FND-REPO-03 builds the legacy prefix string at runtime so the test file does
not contain it.

TypeScript boundary fixtures are written as strings to `.tmp/tsb-<id>/` (inside
the project so `node_modules/@types` resolves) with a temp `tsconfig.json`
that `extends` the real configuration and lists the fixture. Each fixture has a
passing twin (for example `./x.js` vs `./x`) so a configuration that rejects
everything fails the test (FND-TEST-07).

Spawned processes get an environment built from `process.env` minus
`VITEST*`, `NODE_OPTIONS`, and every Env_Template name, plus explicit values
for the test. Free ports for spawned servers come from binding
`127.0.0.1:0`, reading the port, and closing the probe; the test retries once
on `EADDRINUSE`.

### Property-based testing

- Library: `fast-check` with `fc.assert(fc.property(…), { numRuns: 100 })` as
  the minimum; RNG properties draw 1,000 values per run and include the
  boundary seeds 0, −1, 2,147,483,647, −2,147,483,648, and 4,294,967,295 as
  `examples`.
- One property test per correctness property, tagged with a comment
  `// Feature: 00-foundation, Property <n>: <property title>` and a test name
  that cites the requirement IDs (FND-TEST-01).
- Property 15 uses one server per test file and a fresh connection per run;
  Property 16 uses `createServer` without listening for most runs plus fixed
  examples on a listening server.
- Explicit regression examples sit next to each property: the FND-TEST-03
  list (`0`, `65536`, `-1`, `+3000`, `3000.5`, ` 3000`, `3000 `, `abc`,
  `0x10`), RNG literals (FND-TEST-12), and `/apix`, `/wsx`, `/ws/`, `/WS`.

### Example and edge tests (not property-based)

- FND-WS-03: a raw client that never closes; the server-side close must arrive
  within 2,000 ms (FND-TEST-04 margin).
- FND-WS-06: send an upgrade, reset the socket immediately, then `GET /health`
  returns 200 and no `uncaughtException` fired.
- FND-STOP-01/07: a keep-alive connection opened before `close()` gets 503
  health with `Connection: close`, and an upgrade on it gets the 503 refusal;
  new connections are refused.
- FND-STOP-04: a never-responding route via `wrapRequestListener`; with
  `vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })` the result is
  not settled at 9,999 ms and is `{ forced: true }` after 10,000 ms.
- FND-STOP-05: 20 start/close cycles on port 0; `process.listenerCount('SIGINT')`
  and `('SIGTERM')` unchanged; `process.getActiveResourcesInfo()` has no extra
  `TCPServerWrap`, `TCPSocketWrap`, or `Timeout` entries afterwards.
- FND-HTTP-01: two factory calls return different apps and add no active
  resources.
- FND-HTTP-05 and FND-SEC-03: spawn production mode with a fixture client dir,
  every Secret_Variable set to a distinct 24-character sentinel; read exactly
  one stdout line containing the port and `production`; request `/health`,
  `/api/x`, `/nope.js`, and a `/ws` upgrade; no sentinel in stdout, stderr,
  status lines, headers, or bodies. The test does not rely on signal delivery
  (FND-STOP-08); teardown kills the child process.
- FND-TEST-10: `withDeadline` with a never-settling promise under fake timers
  rejects with an error naming the phase.

### Manual checks (recorded in the completion record)

FND-SCRIPT-01 (watch restart ≤ 5 s), FND-SCRIPT-02/03/04/12 (`npm run dev`,
failure propagation with `PORT=abc` set in the shell, Ctrl+C leaves 3000 and
5173 free), FND-DEV-02/03/06/07 (proxy round trip, `/ws` upgrade reaches the
server's 503, 5173 busy, server stopped), FND-SHELL-06 (browser title, heading,
empty console, network panel shows only shell files), and the production
`npm start` health check (FND-EVID-05).

### Completion record

`.kiro/specs/00-foundation/completion-record.md` is written by the last task.
It contains the FND-EVID-01 requirement status list, the changed-file list
(`git ls-files` outside `build/` plus modified paths), the five checks in order
(`npm ci`, `npm run typecheck`, `npm test` with file and test counts,
`npm run build`, production `npm start` health check with port, status, body,
and exit code), the Node/npm/OS versions, manual check results, the restore
command and verified count when run, and the decision list (FND-OD-01..11,
D-01..D-09). A check that was not run, was run before the last file change, or
was run on a Node major other than 24 is recorded as `pending` with the reason
and command (FND-EVID-03); a non-zero exit is `failed` with an error summary
free of secret values (FND-EVID-06). If the npm in use is not 11.x, FND-DEPS-04
and the `npm ci` check stay `pending` until resolved.

## Foundation decisions

| ID | Resolution | Recorded in |
| --- | --- | --- |
| FND-OD-01 | Adopt the proposal: `.gitattributes` with `* text=auto eol=lf`, binary markers for the FND-IGNORE-04 extensions, `/build/** -text`; `.editorconfig` as specified; no formatter or linter dependency. | This design |
| FND-OD-02 | Express 5. Versions in the dependency table; resolved versions confirmed from the lockfile in the setup task. | This design; completion record |
| FND-OD-03 | Asset_Restore is selected: the script and its tests are built in this spec and the real restore is run once and recorded. Loading and fallbacks stay with `06-scene-and-audio`. | This design; completion record |
| FND-OD-04 | Resolved for the foundation in `requirements.md`: restored files are Git-ignored (`/src/client/public/models/`, `/src/client/public/textures/`, `/src/client/public/voice-credits.txt`, `/src/client/assets/`; FND-IGNORE-01, 08) and reproduced with `npm run assets:restore`; `.kiroignore` excludes the restored `models/` and `textures/` folders (FND-IGNORE-03). `06-scene-and-audio` decides whether restored assets are committed; revisit before `07-hosting` packaging (Q-17). | `requirements.md`; this design |
| FND-OD-05 | `/ws` answers 503 until `03-rooms-and-access` installs authenticated admission; other paths 404. | This design |
| FND-OD-06 | Three.js deferred to the first rendering spec; `tech.md` lists it as planned. | This design; `tech.md` |
| FND-OD-07 | `src/shared/random.ts` exporting `mulberry32`. | This design |
| FND-OD-08 | Server reads only `.env`. Vite's own `VITE_*` loading may read `.env.[mode]` files, which are Git-ignored and expose only `VITE_*` keys. Revisit in `07-hosting`. | This design |
| FND-OD-09 | `start` runs `node --import tsx src/server/index.ts --mode=production`. Mode comes only from `--mode`; `NODE_ENV` is not read. Consequence: production installs need devDependencies (`tsx`) until `07-hosting` chooses a packaging approach. | This design |
| FND-OD-10 | Adopt the SPA fallback for extensionless GET/HEAD paths outside `/api` and `/health`. Confirmation owner: `04-client-hud`. | This design |
| FND-OD-11 | Adopt: ignore patterns are re-included for `build/` by `!/build/**`; LF normalisation is disabled for `build/` by `/build/** -text`. | This design |

### Obligations for later specs

Recorded during implementation review, after the decisions above.

| Topic | Foundation state | Owning spec and required action |
| --- | --- | --- |
| Vite public assets | `vite.config.ts` sets `publicDir: false`, so restored files under `src/client/public/` are neither served by the dev server nor copied into `dist/client`. | `06-scene-and-audio`: enable public assets (or an explicit asset pipeline) when runtime assets are loaded, and update `tests/build/client-build.test.ts` and `tests/unit/vite-config.test.ts` to the new expected output. |
| Listening address | `createServer().listen(port)` defaults the host to `127.0.0.1`, and `src/server/index.ts` passes no host, so `npm run dev:server` and `npm start` accept connections on IPv4 loopback only. Vite's proxy target `http://localhost:<port>` reaches it through Node's dual-stack connection fallback. | `07-hosting`: choose the production bind address (for example `0.0.0.0` behind a proxy, or a configurable host setting) before any deployment; until then a deployed `npm start` is not reachable from other hosts. |
| Test injection helper | `tests/helpers/inject.ts` dispatches through a per-app view and never lets light-my-request rewrite Express's shared `req`/`res` prototypes; `tests/http/inject-isolation.test.ts` guards this. | Every later spec: use `inject` / `injectRawTarget` from `tests/helpers/inject.ts` instead of calling light-my-request with an Express app directly. |

### Product decisions owned by later specs

These do not block this spec and are not implemented here (source:
`build/11-decisions-and-release-gates.md`).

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

## Requirement issues

Findings raised during design review. Items 1, 2, 3, and 5 were resolved by
the update to `requirements.md`, and this design now follows the updated text.
Item 4 is still open.

1. **FND-OD-04 vs FND-IGNORE-01: resolved.** FND-IGNORE-01 now lists the
   root-anchored paths `src/client/public/models/`,
   `src/client/public/textures/`, `src/client/public/voice-credits.txt`, and
   `src/client/assets/` until `06-scene-and-audio` decides whether restored
   assets are committed; FND-IGNORE-08 covers them; FND-IGNORE-03 adds
   `src/client/public/models/` and `src/client/public/textures/`; FND-OD-04 is
   marked resolved for the foundation. Design changes: `.gitignore` and
   `.kiroignore` outlines, asset restore section, FND-OD-04 row, traceability.
2. **FND-REPO-03 vs `requirements.md`: resolved.** The FND-REPO-03 search now
   includes `requirements.md`, which describes the legacy prefix without
   writing it. This design contains no literal occurrence either.
3. **FND-IGNORE-03 vs FND-IGNORE-07: resolved.** FND-IGNORE-03 now excludes the
   contents of `build/assets/` except `build/assets/README.md` and
   `build/assets/SHA256SUMS.txt`, which matches the `build/assets/**` pattern
   with two negations.
4. **FND-DEPS-04 and the local npm: resolved.** The user updated npm to
   11.21.2, and FND-DEPS-04 was relaxed to accept any npm 11.x on Node.js 24.x
   with `lockfileVersion` 3.
5. **FND-DEPS-03 extras: resolved.** FND-DEPS-03 now requires `fast-check`,
   `light-my-request`, and `happy-dom` as devDependencies.

If a later change to `requirements.md` affects these items, update this design,
then use Sync Files for `tasks.md`.

## Traceability

| Requirement IDs | Component / file | Verification |
| --- | --- | --- |
| FND-REPO-01, 06 | Setup task, Git | Smoke: `git rev-parse --show-toplevel`; no nested `.git` (completion record) |
| FND-REPO-02 | Folder layout, tsconfig includes | Tooling: `tsc --listFiles` for client/server configs contains no `tests/` path |
| FND-REPO-03 | All files outside `build/`, including `requirements.md` and this design | Tooling: text search of `git ls-files` outside `build/`, spec documents included, for the runtime-built legacy prefix |
| FND-REPO-04, 05, 07 | `vite.config.ts` outDir, `.tmp/`, scripts | Integration: `git status --porcelain build/` empty and SHA256SUMS check after all checks (completion record) |
| FND-DEPS-01, 02, 03, 07 | `package.json` | Tooling: manifest fields, including the eleven FND-DEPS-03 devDependencies (`fast-check`, `light-my-request`, `happy-dom` among them) absent from `dependencies`; engines examples 24.0.0/24.x pass, 23.x/25.0.0 fail |
| FND-DEPS-04, 05, 08 | `package-lock.json` | Smoke: `git check-ignore`, `npm ci`, `npm ls` (completion record) |
| FND-DEPS-06 | This design, dependency table | Review against lockfile in setup task |
| FND-TS-01, 02, 03, 05 | Three tsconfig files | Tooling: `tsc --showConfig` |
| FND-TS-04, 06, 07, 09 | Three tsconfig files | Tooling: temp boundary fixtures with passing twins |
| FND-TS-08, FND-SCRIPT-07 | `typecheck` script | Tooling + completion record `npm run typecheck` |
| FND-SCRIPT-01, 02, 03, 04, 12 | `dev`, `dev:server`, `dev:client` scripts | Manual (completion record) |
| FND-SCRIPT-05 | `build` script, `emptyOutDir` | Build test: stale file removed |
| FND-SCRIPT-06 | `start` script, `index.ts`, `app.ts` | Process test + production health check |
| FND-SCRIPT-08, 09, 10 | `test` script, `vitest.config.ts`, reporter | Process test: zero-file filter and `-t` zero match exit non-zero; manual run with `dist/` present |
| FND-SCRIPT-11 | `start`, `assertClientBuild` | Process test (FND-TEST-11) |
| FND-SCRIPT-13, FND-DEV-06 | `vite.config.ts`, `dev:client` | Tooling: config `strictPort`; manual busy-port check |
| FND-DEV-01, 02, 03 | `vite.config.ts` proxy | Property 5; manual proxy round trip |
| FND-DEV-04 | `src/shared/port.ts`, `resolveDevPort` | Property 4 |
| FND-DEV-05 | `vite.config.ts` | Process test: `vite` with `PORT=abc` |
| FND-DEV-07 | Vite proxy | Manual |
| FND-CFG-01, 02, 03, 05 | `src/shared/port.ts` | Properties 1, 2; FND-TEST-03 examples |
| FND-CFG-04 | `index.ts` | Process test with `PORT=abc` |
| FND-CFG-06, 08, 09 | `src/server/env.ts`, `index.ts` | Property 3; missing-file example |
| FND-CFG-07 | `src/server/config.ts` | Property 4 |
| FND-HTTP-01 | `createApp`, `createServer` | Example: active resources unchanged |
| FND-HTTP-02, 03 | `app.ts` health | Property 10; FND-TEST-02 example |
| FND-HTTP-04 | `server.ts` | Loopback test: one `TCPServerWrap`, HTTP and upgrade on same port |
| FND-HTTP-05 | `index.ts` | Process test |
| FND-HTTP-06 | `app.ts` `/api` | Property 12 |
| FND-HTTP-07 | `app.ts` health | Property 11 |
| FND-HTTP-08 | `server.ts` `ListenError`, `index.ts` | Loopback example + process test |
| FND-HTTP-09 | `app.ts` error handler | Example via `wrapRequestListener` |
| FND-PROD-01, 03, 08 | `app.ts` static + fallback | Property 13 |
| FND-PROD-02, 05 | `app.ts` | Examples |
| FND-PROD-04 | `assertClientBuild`, `index.ts` | Process test (FND-TEST-11) |
| FND-PROD-06 | Traversal guard, `send` | Property 14 |
| FND-PROD-07 | `app.ts` health | Property 10 (production mode) |
| FND-WS-01, 02, 04, 05 | `upgrade.ts`, `server.ts` | Property 15; byte-exact examples |
| FND-WS-03 | `server.ts` destroy timer | Loopback example (FND-TEST-04) |
| FND-WS-06 | `server.ts` socket listeners | Loopback edge example |
| FND-STOP-01, 07 | `server.ts` close | Loopback examples |
| FND-STOP-02 | `app.ts` stopping | Property 10; FND-TEST-02 |
| FND-STOP-03 | `index.ts` signals | Manual Ctrl+C on `npm start`; programmatic close result |
| FND-STOP-04 | Force timer | Fake-timer example |
| FND-STOP-05 | `server.ts`, `index.ts` | 20-cycle example |
| FND-STOP-06 | Close promise | Property 16 |
| FND-STOP-08 | Test suite | Review: no signal delivery in tests |
| FND-SHELL-01 | `index.html` | DOM example |
| FND-SHELL-02 | `shell.ts` | Property 17 |
| FND-SHELL-03 | `shell.ts` | DOM example |
| FND-SHELL-04 | `main.ts`, `shell.ts` | Tooling: client `--listFiles`; build output |
| FND-SHELL-05 | Shell files | Build test file list; manual network panel |
| FND-SHELL-06 | Browser | Manual |
| FND-ENV-01, 02, 03, 07 | `.env.example` | Tooling: parse template |
| FND-ENV-04, 05, 06 | `vite.config.ts` env settings | Build test |
| FND-IGNORE-01, 02, 08 | `.gitignore` (including the four root-anchored restored-asset paths) | Tooling: `git check-ignore --no-index` on the FND-IGNORE-01 examples, every restored destination mapped from `SHA256SUMS.txt`, contrasting non-ignored paths (`src/client/main.ts`, `x/src/client/assets/a.png`), and every file under `build/` |
| FND-IGNORE-03, 07 | `.kiroignore` (contents of `build/assets/` except README and SHA256SUMS; restored `models/` and `textures/`) | Tooling: git matcher with `core.excludesFile=.kiroignore` |
| FND-IGNORE-04 | `.gitattributes` | Tooling: `git check-attr` |
| FND-IGNORE-05 | `.editorconfig` | Tooling: parse sections |
| FND-IGNORE-06 | `.gitattributes` | Integration: clone with `core.autocrlf=true`, hash check (completion record) |
| FND-TEST-01..12 | `tests/**`, `tests/helpers/**`, `vitest.config.ts` | Implemented as described; review checklist for FND-TEST-01, 06, 07 |
| FND-RNG-01 | `random.ts` | Property 6 |
| FND-RNG-02 | `random.ts` | Property 7 |
| FND-RNG-03, 04, 06 | `random.ts` | Literal examples |
| FND-RNG-05 | `random.ts` | Property 8 |
| FND-RNG-07 | `random.ts` | Property 9 |
| FND-SEC-01 | `app.ts`, `server.ts` | Review; Properties 10, 12 |
| FND-SEC-02, 06 | `tests/helpers/`, tsconfigs, build | Tooling `--listFiles`; build output |
| FND-SEC-03, 07 | `index.ts`, `app.ts` | Process test with sentinels |
| FND-SEC-04 | `src/shared/*` | Typecheck boundaries; Property 8; review |
| FND-SEC-05 | `app.ts` | Properties 10, 12 |
| FND-STEER-01..08 | `.kiro/steering/*.md` | Tooling: front matter, line counts, `build/` paths exist, no `#[[file:` syntax; review for copied runs |
| FND-ASSET-01, 02, 06 | `scripts/restore-assets.mjs` | Property 18; real run recorded |
| FND-ASSET-02, 07 | `scripts/restore-assets.mjs` | Property 19 |
| FND-ASSET-03 | `scripts/restore-assets.mjs` | Real run: count 49 includes licence/source/credit files |
| FND-ASSET-04 | `build/assets/`, `src/client/**` media | SHA256SUMS check at close |
| FND-ASSET-05 | Shell files | Build test; manual network panel |
| FND-ASSET-08 | Scripts | Clean-checkout run without restored folders (completion record) |
| FND-EVID-01..07 | `completion-record.md` | Final task review checklist |
