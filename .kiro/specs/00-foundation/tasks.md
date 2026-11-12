# Implementation Plan: 00-foundation

## Overview

This plan builds the AI Against Humanity foundation at the workspace root
`f:\AIAgainstHumanity` in TypeScript (ESM, Node.js 24.x), following
`.kiro/specs/00-foundation/design.md`. Work starts with the toolchain check,
the Git repository, policy files, the single owner of `package.json` and
`package-lock.json`, and the three TypeScript configurations. Pure shared
modules come next, then server configuration, the browser shell and Vite
configuration, the asset restore script, the Express app, the server lifecycle,
and the entry point. Tooling tests, integration gates, the real asset restore,
and the Completion_Record close the spec.

Every leaf task uses the shape from `build/00-kiro-implementation.md`
section 5: **Depends on**, **Requirements**, **Owns**, **Verify**, **Done**.
A task may edit only the files it owns. `package.json` and `package-lock.json`
are owned by task 1.3 alone. If a later task finds a missing dependency or
script, it stops and asks the user before any edit to those two files.

Rules that apply to every task:

- Never create, modify, rename, or delete anything under `build/`.
- Never write the legacy brief prefix (`docs` followed by `/build/`) into any file outside `build/`. Use `build/` paths only.
- Tests run offline. They call no paid model, account provider, email provider, or other external service, need no credentials, and open sockets only on `127.0.0.1` or `::1`.
- Identity, principal, and provider fixtures live only under `tests/helpers/`. Nothing under `src/` imports from `tests/`. No code path establishes an identity, approval, owner, or administrator role.
- Each test name cites the requirement IDs it covers (FND-TEST-01). Each accepted case has a contrasting invalid case (FND-TEST-07). Tests never assert on application source text.
- Property tests use `fast-check` with at least 100 runs and carry the comment `// Feature: 00-foundation, Property <n>: <title>`.
- Shell commands target Windows PowerShell. Run focused tests with `npx vitest run <file>` during a task. Run the full suite, typecheck, and build at the checkpoints.

## Tasks

- [x] 1. Set up the toolchain, repository, and project scaffold
  - [x] 1.1 Check the toolchain and initialize the Git repository
    - Run `node --version`, `npm --version`, and record the Windows version (`[System.Environment]::OSVersion.VersionString` or `Get-ComputerInfo -Property OsName,OsVersion`).
    - If the Node.js major version is not 24, stop and ask the user how to proceed.
    - Check that the major version reported by `npm --version` is 11 (this machine last reported npm 11.21.2).
    - If the npm major version is not 11, stop and ask the user before changing any global tooling. If the user keeps a non-11 npm, record FND-DEPS-04, FND-EVID-02, and the `npm ci` check as `pending` with the reason and the command that resolves it (FND-EVID-03).
    - Run `git rev-parse --show-toplevel`. If no repository exists, run `git init` at the workspace root. If one exists, reuse it and change no history, branch, or Git configuration.
    - Write the versions, OS, npm decision, and repository result to `.tmp/evidence/environment.md` for task 15.2.
    - **Depends on:** none.
    - _Requirements: FND-REPO-01, FND-REPO-06, FND-DEPS-04, FND-EVID-02, FND-EVID-03_
    - **Owns:** the root `.git/` directory (creation only), `.tmp/evidence/environment.md`.
    - **Verify:** `git rev-parse --show-toplevel` prints the workspace root; `Get-ChildItem -Recurse -Force -Directory -Filter .git` lists only the root `.git`; `git status --porcelain build/` exits 0 without touching `build/`.
    - **Done:** exactly one repository exists at the workspace root, and the evidence file states the Node.js, npm, and OS versions and the user's npm decision.

  - [x] 1.2 Create the ignore and format policy files
    - Write `.gitignore`, `.gitattributes`, `.editorconfig`, and `.kiroignore` with the content outlined in the design section "Ignore and format files", including the four root-anchored restored-asset paths, `!/build/**`, binary markers for every FND-IGNORE-04 extension, and `/build/** -text`.
    - **Depends on:** 1.1.
    - _Requirements: FND-IGNORE-01, FND-IGNORE-02, FND-IGNORE-03, FND-IGNORE-04, FND-IGNORE-05, FND-IGNORE-06, FND-IGNORE-07, FND-IGNORE-08, FND-REPO-04, FND-OD-01, FND-OD-04, FND-OD-11_
    - **Owns:** `.gitignore`, `.gitattributes`, `.editorconfig`, `.kiroignore`.
    - **Verify:** `git check-ignore -v --no-index .env .env.local dist/client/index.html src/client/assets/a.png src/client/public/models/a.glb` reports every path as ignored; `git check-ignore --no-index .env.example package-lock.json src/client/main.ts x/src/client/assets/a.png` reports none; `git ls-files --others --exclude-standard build/` lists every brief file, including the `.blend` under `build/assets/reference/`; `git check-attr text eol -- build/README.md src/server/index.ts` shows `-text` for the brief file and `eol: lf` for the source path. Task 12.3 automates these checks.
    - **Done:** all four files match the design outlines, no file under `build/` is ignored, and `build/` is unchanged.

  - [x] 1.3 Create the package manifest and lockfile
    - Write `package.json` with `"type": "module"`, `"engines": { "node": "^24.0.0" }`, every script in the design's "Scripts" table (`dev`, `dev:server`, `dev:client`, `build`, `start`, `typecheck`, `test`, `assets:restore`), the four runtime dependencies, and the eleven devDependencies with the proposed ranges.
    - Run `npm install` to generate `package-lock.json`. If a proposed version does not exist or a peer range conflicts, choose the latest mutually compatible release and note the reason for task 1.4.
    - Run `npm ls`, then record the SHA-256 of `package.json` and `package-lock.json` (`Get-FileHash`), run `npm ci`, and compare the hashes again.
    - Add no package from the `@clerk/` scope, `resend`, `ioredis`, any LLM SDK, or `three`.
    - **Depends on:** 1.1 (npm decision).
    - _Requirements: FND-DEPS-01, FND-DEPS-02, FND-DEPS-03, FND-DEPS-04, FND-DEPS-05, FND-DEPS-07, FND-DEPS-08, FND-SCRIPT-01, FND-SCRIPT-02, FND-SCRIPT-03, FND-SCRIPT-04, FND-SCRIPT-05, FND-SCRIPT-06, FND-SCRIPT-07, FND-SCRIPT-08, FND-SCRIPT-12, FND-SCRIPT-13, FND-OD-02, FND-OD-09_
    - **Owns:** `package.json`, `package-lock.json`, `node_modules/` (sole owner for the whole spec).
    - **Verify:** `package-lock.json` declares `"lockfileVersion": 3` after `npm install`; `npm ls` exits 0 with no missing, invalid, extraneous, or unmet peer entries; `npm ci` exits 0; both file hashes are unchanged after `npm ci`; `git check-ignore --no-index package-lock.json` reports nothing.
    - **Done:** the lockfile records one resolved version per direct dependency that satisfies its declared range, and every script the later tasks need already exists in `package.json`.

  - [x] 1.4 Confirm resolved dependency versions in the design
    - Read each direct dependency's resolved version from `package-lock.json` (`packages["node_modules/<name>"].version`) and replace the "Resolved (from lockfile)" column of the design's Dependencies table. Remove every "(to confirm)" marker. Update the notes for any range changed in task 1.3, and keep the stated reason for the narrower `@types/node` range.
    - **Depends on:** 1.3.
    - _Requirements: FND-DEPS-06, FND-OD-02_
    - **Owns:** the Dependencies table in `.kiro/specs/00-foundation/design.md` (no other section of that file).
    - **Verify:** for each package, `npm ls <name> --depth=0` prints the same version as the table; the table lists all fifteen direct dependencies; every range narrower than a caret on the resolved version has a reason.
    - **Done:** the design table equals the lockfile, and no "(to confirm)" text remains.

  - [x] 1.5 Create the three TypeScript configurations
    - Write `tsconfig.json` (Shared_Config), `tsconfig.client.json` (Client_Config), and `tsconfig.server.json` (Server_Config) with the include lists, module settings, `lib`, `types`, `strict: true`, and `noEmit` from the design's TypeScript table. Set no strict-family option to `false`.
    - **Depends on:** 1.3.
    - _Requirements: FND-TS-01, FND-TS-02, FND-TS-03, FND-TS-05, FND-TS-08, FND-REPO-02, FND-SEC-06_
    - **Owns:** `tsconfig.json`, `tsconfig.client.json`, `tsconfig.server.json`.
    - **Verify:** `npx tsc -p <config> --showConfig` for each file shows the expected `include`, `moduleResolution`, `lib`, `types`, and `strict` values. The full `npm run typecheck` runs at checkpoint 3, after source files exist.
    - **Done:** the shown configuration of each file matches the design table, and no configuration includes `tests/` except the Shared_Config.

  - [x] 1.6 Configure Vitest and the shared test helpers
    - Write `vitest.config.ts` as in the design's "Vitest configuration" section (include, exclude, `node` environment, `passWithNoTests: false`, 15,000 ms timeouts, `unstubEnvs`, `unstubGlobals`, `restoreMocks`, and the zero-test reporter). Keep it independent of `vite.config.ts`.
    - Write `tests/helpers/require-tests-reporter.ts` (exit code 1 and `No tests ran` when zero tests ran), `tests/helpers/deadline.ts` (`withDeadline(phase, ms, promise)` naming `startup` or `teardown`), `tests/helpers/tmp.ts` (temp directories under `.tmp/`, removed in `afterEach`), `tests/helpers/env.ts` (sentinel generation and clean child environments without `VITEST*`, `NODE_OPTIONS`, or any Env_Template name), and `tests/helpers/process.ts` (generic `spawnCommand` and `spawnEntry` with a clean environment, cwd at the Project root, captured output, and a 10 s kill timeout).
    - Write `tests/unit/deadline.test.ts`: under fake timers a never-settling promise rejects with an error naming the phase, for both `startup` and `teardown`; a promise that settles first resolves with its value.
    - **Depends on:** 1.3.
    - _Requirements: FND-SCRIPT-08, FND-SCRIPT-09, FND-SCRIPT-10, FND-TEST-05, FND-TEST-06, FND-TEST-08, FND-TEST-09, FND-TEST-10_
    - **Owns:** `vitest.config.ts`, `tests/helpers/require-tests-reporter.ts`, `tests/helpers/deadline.ts`, `tests/helpers/tmp.ts`, `tests/helpers/env.ts`, `tests/helpers/process.ts`, `tests/unit/deadline.test.ts`.
    - **Verify:** `npm test` runs `tests/unit/deadline.test.ts` and exits 0; `npx vitest run tests/unit/no-such-file.test.ts` and `npx vitest run -t "no test has this name"` both exit non-zero. If Vitest overrides the reporter's exit code, switch the reporter to throwing from `onTestRunEnd`, as the design allows.
    - **Done:** the deadline tests pass, and both zero-match commands exit non-zero.

  - [x] 1.7 Write the environment template
    - Write `.env.example` with the nine variables in the design's order, `PORT=3000`, every other value empty (nothing after `=`), one comment line directly above each variable stating its purpose, `secret` or `not secret`, and `optional` for `OPENROUTER_API_KEY`, `XAI_API_KEY`, `ANTHROPIC_API_KEY`, and `RESEND_API_KEY`. Add the header comment about `game-access.config.json` (`ownerEmail`, `appUrl`, environment variables win).
    - **Depends on:** 1.1.
    - _Requirements: FND-ENV-01, FND-ENV-02, FND-ENV-03, FND-ENV-07_
    - **Owns:** `.env.example`.
    - **Verify:** `Select-String -Path .env.example -Pattern '^[A-Z_]+='` lists exactly nine lines, and only `PORT` has a value. Task 12.4 automates this check.
    - **Done:** the template lists each variable once, with `VITE_CLERK_PUBLISHABLE_KEY` as the only `VITE_` name and no secret value.

  - [x] 1.8 Write the steering files
    - Write `.kiro/steering/product.md`, `tech.md`, and `structure.md` (each `inclusion: always`) and `protocol.md` (`inclusion: fileMatch` with exactly the three patterns from FND-STEER-04), following the design's steering table. Adapt the templates in `build/00-kiro-implementation.md` section 4 to `build/` paths. Use plain paths, never file-inclusion syntax.
    - `tech.md` lists the scripts `dev`, `dev:server`, `dev:client`, `build`, `start`, `typecheck`, `test`, and `assets:restore`, and names Three.js as planned.
    - **Depends on:** 1.3 (script names).
    - _Requirements: FND-STEER-01, FND-STEER-02, FND-STEER-03, FND-STEER-04, FND-STEER-05, FND-STEER-06, FND-STEER-07, FND-STEER-08, FND-REPO-03_
    - **Owns:** `.kiro/steering/product.md`, `.kiro/steering/tech.md`, `.kiro/steering/structure.md`, `.kiro/steering/protocol.md`.
    - **Verify:** each body has at most 40 lines without front matter; `Select-String` finds no `#[[file:` text; `Test-Path` succeeds for every referenced `build/` path; every script named in `tech.md` exists in `package.json`. Task 12.5 automates these checks.
    - **Done:** four steering files exist within the line limit, and no other steering file uses `inclusion: always`.

- [x] 2. Implement the shared pure modules
  - [x] 2.1 Implement the PORT parser
    - Write `src/shared/port.ts` with `DEFAULT_PORT`, `PortConfigError` (`setting = 'PORT'`), and `parsePort(value)` as specified in the design, including the exact error message format with `JSON.stringify(value)`.
    - Write `tests/unit/port.test.ts` with the FND-TEST-03 examples: unset and empty give 3000; `1`, `3000`, and `65535` map to the equal integer; `0`, `65536`, `-1`, `+3000`, `3000.5`, ` 3000`, `3000 `, `abc`, and `0x10` each throw a `PortConfigError` whose message names `PORT` and states `1 to 65535`.
    - **Depends on:** 1.5, 1.6.
    - _Requirements: FND-CFG-01, FND-CFG-02, FND-CFG-03, FND-TEST-03, FND-SEC-04_
    - **Owns:** `src/shared/port.ts`, `tests/unit/port.test.ts`.
    - **Verify:** `npx vitest run tests/unit/port.test.ts` passes.
    - **Done:** every FND-TEST-03 example passes, and the module imports nothing and reads no environment.

  - [x] 2.2 Write the property test for the PORT round trip
    - **Property 1: PORT round trip**
    - **Validates: Requirements 6.2, 6.5** (FND-CFG-02, FND-CFG-05)
    - **Depends on:** 2.1.
    - _Requirements: FND-CFG-02, FND-CFG-05_
    - **Owns:** `tests/unit/port-round-trip.property.test.ts`.
    - **Verify:** `npx vitest run tests/unit/port-round-trip.property.test.ts` passes with integers drawn from 1 to 65535, plus the examples 1 and 65535.
    - **Done:** the property passes.

  - [x] 2.3 Write the property test for PORT rejection
    - **Property 2: Non-canonical PORT values are rejected**
    - **Validates: Requirements 6.3, 6.5** (FND-CFG-03, FND-CFG-05)
    - Generate arbitrary non-empty strings filtered against the canonical set, and canonical values mutated with signs, leading zeros, whitespace, decimal points, exponents, hex prefixes, and values above 65535.
    - **Depends on:** 2.1.
    - _Requirements: FND-CFG-03, FND-CFG-05_
    - **Owns:** `tests/unit/port-reject.property.test.ts`.
    - **Verify:** `npx vitest run tests/unit/port-reject.property.test.ts` passes; the error message contains `PORT`, `JSON.stringify(s)`, and `1 to 65535`.
    - **Done:** the property passes.

  - [x] 2.4 Implement the Seeded_RNG
    - Write `src/shared/random.ts` with `MIN_SEED`, `MAX_SEED`, and `mulberry32(seed)`. It returns a zero-argument function, keeps its state in a closure initialised to `seed | 0`, runs the step from `build/08-3d-scene-and-assets.md` section 3.4, and throws `RangeError('Invalid seed: …')` for invalid seeds.
    - Write `tests/unit/random.test.ts`: the first five seed-1 values equal the five literal constants in the design (not computed at test time); seeds 1 and 2 give different first values; the factory returns a function that takes no arguments; same-seed generators agree for 1,000 values; the boundary seeds 0, −1, 2,147,483,647, −2,147,483,648, and 4,294,967,295 give values in [0, 1).
    - **Depends on:** 1.5, 1.6.
    - _Requirements: FND-RNG-03, FND-RNG-04, FND-RNG-06, FND-TEST-12, FND-OD-07, FND-SEC-04_
    - **Owns:** `src/shared/random.ts`, `tests/unit/random.test.ts`.
    - **Verify:** `npx vitest run tests/unit/random.test.ts` passes.
    - **Done:** the literal reference values match, and the module has no module-level mutable state.

  - [x] 2.5 Write the property test for RNG determinism and seed wrap
    - **Property 6: Seeded RNG determinism and seed wrap**
    - **Validates: Requirements 15.1** (FND-RNG-01)
    - Use at least 100 generated seeds plus the five boundary seeds as `examples`, and draw 1,000 values per generator.
    - **Depends on:** 2.4.
    - _Requirements: FND-RNG-01_
    - **Owns:** `tests/unit/random-determinism.property.test.ts`.
    - **Verify:** `npx vitest run tests/unit/random-determinism.property.test.ts` passes.
    - **Done:** the property passes.

  - [x] 2.6 Write the property test for the RNG range
    - **Property 7: Seeded RNG range**
    - **Validates: Requirements 15.2** (FND-RNG-02)
    - Use the same seed set as task 2.5.
    - **Depends on:** 2.4.
    - _Requirements: FND-RNG-02_
    - **Owns:** `tests/unit/random-range.property.test.ts`.
    - **Verify:** `npx vitest run tests/unit/random-range.property.test.ts` passes.
    - **Done:** the property passes.

  - [x] 2.7 Write the property test for RNG independence
    - **Property 8: Seeded RNG independence from other instances and globals**
    - **Validates: Requirements 15.5, 16.4** (FND-RNG-05, FND-SEC-04)
    - Replace `Math.random` and `Date.now` with throwing functions through `vi.stubGlobal` or `vi.spyOn`, and restore them in teardown.
    - **Depends on:** 2.4.
    - _Requirements: FND-RNG-05, FND-SEC-04_
    - **Owns:** `tests/unit/random-independence.property.test.ts`.
    - **Verify:** `npx vitest run tests/unit/random-independence.property.test.ts` passes, and the stubs are restored after the file runs.
    - **Done:** the property passes.

  - [x] 2.8 Write the property test for invalid seeds
    - **Property 9: Invalid seeds are rejected**
    - **Validates: Requirements 15.7** (FND-RNG-07)
    - **Depends on:** 2.4.
    - _Requirements: FND-RNG-07_
    - **Owns:** `tests/unit/random-invalid-seed.property.test.ts`.
    - **Verify:** `npx vitest run tests/unit/random-invalid-seed.property.test.ts` passes, with contrasting valid seeds returning a function.
    - **Done:** the property passes.

- [x] 3. Checkpoint: typecheck and test the scaffold
  - **Depends on:** 1.1 to 1.8, 2.1 to 2.8.
  - **Requirements:** FND-TS-08, FND-SCRIPT-07, FND-SCRIPT-08.
  - **Owns:** nothing (no file edits).
  - **Verify:** run `npm run typecheck` and `npm test`; confirm `git status --porcelain build/` shows only untracked brief files and no modified ones.
  - **Done:** both commands exit 0. Ensure all tests pass, ask the user if questions arise.

- [x] 4. Create the initial checkpoint commit
  - [x] 4.1 Commit the foundation files and the brief
    - Stage specific paths by name: `.gitignore`, `.gitattributes`, `.editorconfig`, `.kiroignore`, `.env.example`, `package.json`, `package-lock.json`, the three `tsconfig*.json` files, `vitest.config.ts`, `src/`, `tests/`, `.kiro/steering/`, `.kiro/specs/00-foundation/`, and `build/`. Do not use `git add -A`.
    - Before committing, run `git diff --cached --name-only` and confirm no `.env`, `node_modules/`, `dist/`, `.tmp/`, restored asset, or credential file is staged.
    - Commit with the message `chore: foundation scaffold checkpoint`. Do not push, amend, or skip hooks. Do not change Git configuration; if Git reports that no author identity is set, stop and ask the user.
    - **Depends on:** checkpoint 3.
    - _Requirements: FND-REPO-01, FND-IGNORE-02, FND-IGNORE-06, FND-IGNORE-08, FND-DEPS-04_
    - **Owns:** the Git index and the new commit.
    - **Verify:** `git log --oneline -1` shows the commit; `git ls-files build/ | Measure-Object` equals the number of files on disk under `build/`; `git status --porcelain` shows nothing for the committed paths; `sha256sum -c SHA256SUMS.txt` in `build/assets/` (Git for Windows ships `sha256sum`) reports every file OK.
    - **Done:** one local commit holds the foundation files and the unchanged brief, and nothing was pushed.

- [x] 5. Implement server configuration and environment loading
  - [x] 5.1 Implement the Config_Loader and CLI parser
    - Write `src/server/config.ts` with `Mode`, `ServerConfig`, `CliOptions`, `loadConfig(env)` (reads only `env.PORT` through `parsePort`), and `parseCliArgs(argv, projectRoot)` (`node:util` `parseArgs`, `strict: true`, `--mode` default `development`, `--client-dir` default `<projectRoot>/dist/client`, unknown flags raise a configuration error). Use `.js` extensions on relative imports.
    - Write `tests/unit/config.test.ts`: a supplied env without `PORT` gives 3000 while `vi.stubEnv('PORT', '4321')` is active; a supplied `PORT` of `8080` gives 8080; `abc` throws; `--mode=production` and the default parse correctly; `--mode=staging` and `--unknown` throw.
    - **Depends on:** 2.1, checkpoint 3.
    - _Requirements: FND-CFG-04, FND-CFG-07, FND-SEC-01, FND-SEC-07, FND-OD-09_
    - **Owns:** `src/server/config.ts`, `tests/unit/config.test.ts`.
    - **Verify:** `npx vitest run tests/unit/config.test.ts` passes.
    - **Done:** the configuration comes only from supplied inputs, and mode comes only from `--mode`.

  - [x] 5.2 Implement `.env` reading and precedence
    - Write `src/server/env.ts` with `readEnvFile(path)` (uses `dotenv.parse`; returns `undefined` on `ENOENT`; other errors carry only the path and error code) and `applyEnvFile(target, parsed)` (copies a key only when `Object.hasOwn(target, key)` is false).
    - Write `tests/unit/env.test.ts` using temp files under `.tmp/`: a missing file returns `undefined` without error; a process value of `''` is kept over the file value; a file-only key is added; a file `PORT` of `abc` is rejected by `parsePort` exactly as a process value is. Never create or modify the Project-root `.env`.
    - **Depends on:** 2.1, checkpoint 3.
    - _Requirements: FND-CFG-06, FND-CFG-08, FND-CFG-09, FND-SEC-07, FND-OD-08_
    - **Owns:** `src/server/env.ts`, `tests/unit/env.test.ts`.
    - **Verify:** `npx vitest run tests/unit/env.test.ts` passes.
    - **Done:** process values win over file values, and a missing `.env` is not an error.

  - [x] 5.3 Write the property test for environment precedence
    - **Property 3: Environment file precedence**
    - **Validates: Requirements 6.6, 6.9** (FND-CFG-06, FND-CFG-09)
    - **Depends on:** 5.2.
    - _Requirements: FND-CFG-06, FND-CFG-09_
    - **Owns:** `tests/unit/env-precedence.property.test.ts`.
    - **Verify:** `npx vitest run tests/unit/env-precedence.property.test.ts` passes, with keys and values that include empty strings.
    - **Done:** the property passes.

- [x] 6. Implement the browser shell and Vite configuration
  - [x] 6.1 Implement the Browser_Shell
    - Write `src/client/index.html`, `src/client/shell.ts` (`SHELL_ROOT_ID = 'app'`, `mountShell(doc)`), `src/client/main.ts` (calls `mountShell(document)` only), and `src/client/styles.css` (no `url()`, no `@import`) as specified in the design. Add no favicon, asset reference, network call, scene, or audio.
    - Write `tests/client/shell.test.ts` (`// @vitest-environment happy-dom`): `index.html` parses with `lang="en"`, one viewport meta with the exact content, the exact title, one `styles.css` link, one module script for `main.ts`, and one `#app` element; `mountShell` on a document without `#app` throws an error containing `app` and adds no elements; mounting into an empty root gives one `h1` with the exact text.
    - **Depends on:** checkpoint 3.
    - _Requirements: FND-SHELL-01, FND-SHELL-02, FND-SHELL-03, FND-SHELL-04, FND-SHELL-05, FND-ASSET-05_
    - **Owns:** `src/client/index.html`, `src/client/shell.ts`, `src/client/main.ts`, `src/client/styles.css`, `tests/client/shell.test.ts`.
    - **Verify:** `npx vitest run tests/client/shell.test.ts` passes; `npx tsc -p tsconfig.client.json --noEmit` exits 0.
    - **Done:** the shell tests pass, and the shell files import nothing outside `src/client/` and `src/shared/`.

  - [x] 6.2 Write the property test for shell mounting
    - **Property 17: Shell mount replaces root content**
    - **Validates: Requirements 11.2** (FND-SHELL-02)
    - **Depends on:** 6.1.
    - _Requirements: FND-SHELL-02_
    - **Owns:** `tests/client/shell-mount.property.test.ts`.
    - **Verify:** `npx vitest run tests/client/shell-mount.property.test.ts` passes, with generated element and text children inside `#app` and sibling nodes outside it left unchanged.
    - **Done:** the property passes.

  - [x] 6.3 Implement the Vite configuration
    - Write `vite.config.ts` as specified in the design's "Vite configuration" section: root `src/client`, `envDir` at the Project root, `envPrefix: 'VITE_'`, no `define` of `process.env`, `server` on port 5173 with `strictPort: true` and host `localhost`, regular-expression proxy keys for `/api` and `/ws` (`ws: true`), `build.outDir` `<root>/dist/client` with `emptyOutDir: true` and `sourcemap: false`, `publicDir: false` (added after task 14.1 so restored assets never enter the build; `06-scene-and-audio` re-enables public assets), and `PORT` read only for `command === 'serve'`. Export `resolveDevPort(processEnv, fileEnv)` and the proxy patterns for tests.
    - Write `tests/unit/vite-config.test.ts`: the resolved serve configuration has port 5173, `strictPort` true, root `src/client`, and outDir `dist/client`; a build-command configuration resolves even when the supplied `PORT` is `abc`.
    - Write `tests/process/vite-port.test.ts`: spawning `npx vite --strictPort` with `PORT=abc` exits non-zero, writes an error naming `PORT` and `1 to 65535` to stderr, and never opens port 5173; a contrasting `resolveDevPort` call with `PORT=3000` returns 3000. If port 5173 is already in use on the machine, the test skips with a stated reason rather than reporting a false result.
    - If Vite cannot resolve the `.js` imports of `.ts` modules from the config file, switch the config loader to `--configLoader runner` only through a request to the owner of `package.json` (task 1.3), and note the decision for task 15.2.
    - **Depends on:** 2.1, 5.2.
    - _Requirements: FND-DEV-01, FND-DEV-02, FND-DEV-03, FND-DEV-04, FND-DEV-05, FND-DEV-06, FND-SCRIPT-02, FND-SCRIPT-05, FND-SCRIPT-13, FND-ENV-04, FND-ENV-06_
    - **Owns:** `vite.config.ts`, `tests/unit/vite-config.test.ts`, `tests/process/vite-port.test.ts`.
    - **Verify:** both test files pass; `npx tsc -p tsconfig.json --noEmit` exits 0.
    - **Done:** an invalid `PORT` stops the Vite dev server before it listens, and `vite build` ignores `PORT`.

  - [x] 6.4 Write the property test for shared port resolution
    - **Property 4: Port resolution uses only supplied values and matches Vite**
    - **Validates: Requirements 6.7, 5.4** (FND-CFG-07, FND-DEV-04)
    - **Depends on:** 5.1, 5.2, 6.3.
    - _Requirements: FND-CFG-07, FND-DEV-04_
    - **Owns:** `tests/unit/port-resolution.property.test.ts`.
    - **Verify:** `npx vitest run tests/unit/port-resolution.property.test.ts` passes, with the ambient `PORT` stubbed to generated values through `vi.stubEnv`.
    - **Done:** the property passes.

  - [x] 6.5 Write the property test for dev proxy prefixes
    - **Property 5: Dev proxy prefix rules**
    - **Validates: Requirements 5.1, 5.2, 5.3** (FND-DEV-01, FND-DEV-02, FND-DEV-03)
    - Compare the exported proxy patterns with an independent predicate written in the test, and include `/apix`, `/wsx`, `/health`, `/api?x=1`, and `/ws/` as examples.
    - **Depends on:** 6.3.
    - _Requirements: FND-DEV-01, FND-DEV-02, FND-DEV-03_
    - **Owns:** `tests/unit/dev-proxy.property.test.ts`.
    - **Verify:** `npx vitest run tests/unit/dev-proxy.property.test.ts` passes.
    - **Done:** the property passes.

  - [x] 6.6 Write the client build tests
    - Write `tests/build/client-build.test.ts` (120 s timeout). It spawns `npx vite build --outDir <tmp>` with every Secret_Variable and one unlisted non-`VITE_` variable set to distinct sentinels of at least 16 characters, then searches every output file (case-sensitive) and asserts that no sentinel appears. A contrasting run sets `VITE_CLERK_PUBLISHABLE_KEY` to a sentinel and imports nothing that reads it, so the build stays free of it.
    - A second run with no Env_Template variable set exits 0 and writes `index.html`. A stale file placed in the out dir before a build is gone afterwards.
    - The output file list contains only `index.html`, the CSS, and the JavaScript of the `main.ts` module graph, with no file from `src/client/public/` or `src/client/assets/` and no module that originates from `tests/`.
    - **Depends on:** 6.1, 6.3.
    - _Requirements: FND-ENV-04, FND-ENV-05, FND-ENV-06, FND-SCRIPT-05, FND-SHELL-05, FND-ASSET-05, FND-SEC-06_
    - **Owns:** `tests/build/client-build.test.ts`.
    - **Verify:** `npx vitest run tests/build/client-build.test.ts` passes, and nothing is written to `build/` or to the Project's `dist/client`.
    - **Done:** no sentinel reaches the build output, and the build succeeds with an empty environment.

- [x] 7. Implement the asset restore script
  - [x] 7.1 Implement `scripts/restore-assets.mjs`
    - Implement `restoreAssets({ sourceRoot, destRoot })` and the CLI (`--source-root`, `--dest-root`, defaults `build/assets` and `src/client`) using only `node:fs`, `node:path`, `node:crypto`, and `node:url`, following the four steps in the design: preflight, copy, verify, report. Parse `SHA256SUMS.txt`, including the `*` binary marker and backslash-escaped lines. Read nothing from `reference/` or `pipeline/`.
    - Write `tests/scripts/restore-assets.test.ts` with small generated trees under `.tmp/`: one spawned CLI run succeeds and prints `Verified <n> runtime asset files.`; a missing `SHA256SUMS.txt` exits non-zero, names the file, and copies nothing; a licence file (`*-LICENSE.txt`) and a credit file are copied and hash-checked; a destination file altered after copy is reported by path.
    - **Depends on:** checkpoint 3.
    - _Requirements: FND-ASSET-01, FND-ASSET-02, FND-ASSET-03, FND-ASSET-06, FND-ASSET-07, FND-REPO-05, FND-OD-03_
    - **Owns:** `scripts/restore-assets.mjs`, `tests/scripts/restore-assets.test.ts`.
    - **Verify:** `npx vitest run tests/scripts/restore-assets.test.ts` passes; `npx tsc -p tsconfig.json --noEmit` exits 0 (`checkJs` covers the script).
    - **Done:** the script runs unchanged from PowerShell and from a POSIX shell (`node scripts/restore-assets.mjs`) and never writes under the source root.

  - [x] 7.2 Write the property test for restore copy fidelity
    - **Property 18: Restore copies exactly and is idempotent**
    - **Validates: Requirements 18.1, 18.2, 18.6** (FND-ASSET-01, FND-ASSET-02, FND-ASSET-06)
    - **Depends on:** 7.1.
    - _Requirements: FND-ASSET-01, FND-ASSET-02, FND-ASSET-06_
    - **Owns:** `tests/scripts/restore-copy.property.test.ts`.
    - **Verify:** `npx vitest run tests/scripts/restore-copy.property.test.ts` passes, with decoy files under `reference/` and `pipeline/` never copied.
    - **Done:** the property passes.

  - [x] 7.3 Write the property test for restore fault reporting
    - **Property 19: Restore reports every source problem and copies nothing**
    - **Validates: Requirements 18.2, 18.7** (FND-ASSET-02, FND-ASSET-07)
    - **Depends on:** 7.1.
    - _Requirements: FND-ASSET-02, FND-ASSET-07_
    - **Owns:** `tests/scripts/restore-faults.property.test.ts`.
    - **Verify:** `npx vitest run tests/scripts/restore-faults.property.test.ts` passes; the destination tree is byte-identical before and after each failing run.
    - **Done:** the property passes.

- [x] 8. Implement the Express application
  - [x] 8.1 Implement the app factory, health route, API 404, and error handler
    - Write `src/server/app.ts` with `createApp(options)` and the middleware order in the design (items 1 to 4, 6, and 7): disabled `x-powered-by` and ETag, `Connection: close` while stopping, the `/health` route with fixed bodies and `Cache-Control: no-store`, 405 with `Allow: GET, HEAD`, `app.use('/api', …)` JSON 404, final JSON 404, and the 500 handler that sends no stack, path, or request data. The health handler reads nothing from the request.
    - Write `tests/helpers/inject.ts` (wrapper over `light-my-request`) and `tests/http/app.test.ts`: `GET /health` gives 200, JSON, `no-store`, and the exact `{"status":"ok"}`; `HEAD /health` has no body; with `isStopping` returning true, health gives 503 and `{"status":"stopping"}`; `POST /health` gives 405; `GET /api` and `DELETE /api/x` give JSON 404; `GET /apix` in development gives 404; `GET /` in development gives 404 even when a temp client dir with `index.html` is supplied; two factory calls return different apps and add no entries to `process.getActiveResourcesInfo()`.
    - **Depends on:** 5.1.
    - _Requirements: FND-HTTP-01, FND-HTTP-02, FND-HTTP-03, FND-HTTP-06, FND-HTTP-07, FND-HTTP-09, FND-PROD-05, FND-SEC-01, FND-SEC-05, FND-TEST-02_
    - **Owns:** `src/server/app.ts`, `tests/helpers/inject.ts`, `tests/http/app.test.ts`.
    - **Verify:** `npx vitest run tests/http/app.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** every development-mode route answers as specified without opening a port.

  - [x] 8.2 Add production static serving, SPA fallback, and the traversal guard
    - Extend `src/server/app.ts` with middleware item 5 from the design: the traversal guard (400 `{"error":"bad_request"}` for `..` segments in the raw or decoded path, backslash, NUL, or a decode error), `express.static` with `redirect: false` and `dotfiles: 'ignore'`, and the SPA fallback for `GET`/`HEAD` paths whose last segment has no extension.
    - Write `tests/http/static.test.ts` with a temp client dir: `GET /` returns the exact `index.html` bytes as `text/html`; `GET /health` in production gives the same response as in development; `/assets/missing.js` gives 404 with a body other than `index.html`; `/access-review` gives `index.html`; `/../package.json` and `/%2e%2e%2fpackage.json` give 4xx.
    - **Depends on:** 8.1.
    - _Requirements: FND-PROD-01, FND-PROD-02, FND-PROD-03, FND-PROD-06, FND-PROD-07, FND-PROD-08, FND-OD-10_
    - **Owns:** `src/server/app.ts`, `tests/http/static.test.ts`.
    - **Verify:** `npx vitest run tests/http/static.test.ts tests/http/app.test.ts` passes.
    - **Done:** production serving and the fallback behave as specified, and no request returns a file outside the client dir.

  - [x] 8.3 Write the property test for health invariance
    - **Property 10: Health response invariance**
    - **Validates: Requirements 7.2, 7.3, 8.7, 10.2, 16.5** (FND-HTTP-02, FND-HTTP-03, FND-PROD-07, FND-STOP-02, FND-SEC-05)
    - Run in both modes and both lifecycle states, with generated query strings and headers that include identity-claiming names.
    - **Depends on:** 8.2.
    - _Requirements: FND-HTTP-02, FND-HTTP-03, FND-PROD-07, FND-STOP-02, FND-SEC-05_
    - **Owns:** `tests/http/health-invariance.property.test.ts`.
    - **Verify:** `npx vitest run tests/http/health-invariance.property.test.ts` passes.
    - **Done:** the property passes.

  - [x] 8.4 Write the property test for health method rejection
    - **Property 11: Health rejects other methods**
    - **Validates: Requirements 7.7** (FND-HTTP-07)
    - **Depends on:** 8.2.
    - _Requirements: FND-HTTP-07_
    - **Owns:** `tests/http/health-methods.property.test.ts`.
    - **Verify:** `npx vitest run tests/http/health-methods.property.test.ts` passes.
    - **Done:** the property passes.

  - [x] 8.5 Write the property test for API 404 responses
    - **Property 12: API paths are always JSON 404**
    - **Validates: Requirements 7.6, 16.5** (FND-HTTP-06, FND-SEC-05)
    - **Depends on:** 8.2.
    - _Requirements: FND-HTTP-06, FND-SEC-05_
    - **Owns:** `tests/http/api-not-found.property.test.ts`.
    - **Verify:** `npx vitest run tests/http/api-not-found.property.test.ts` passes in both modes, with a fixture client dir that contains `index.html`.
    - **Done:** the property passes.

  - [x] 8.6 Write the property test for production static routing
    - **Property 13: Production static routing matches the model**
    - **Validates: Requirements 8.1, 8.3, 8.8** (FND-PROD-01, FND-PROD-03, FND-PROD-08)
    - **Depends on:** 8.2.
    - _Requirements: FND-PROD-01, FND-PROD-03, FND-PROD-08_
    - **Owns:** `tests/http/static-routing.property.test.ts`.
    - **Verify:** `npx vitest run tests/http/static-routing.property.test.ts` passes, including `.glb` served as `model/gltf-binary`.
    - **Done:** the property passes.

  - [x] 8.7 Write the property test for path traversal
    - **Property 14: Traversal never escapes the client directory**
    - **Validates: Requirements 8.6** (FND-PROD-06)
    - **Depends on:** 8.2.
    - _Requirements: FND-PROD-06_
    - **Owns:** `tests/http/traversal.property.test.ts`.
    - **Verify:** `npx vitest run tests/http/traversal.property.test.ts` passes, with a sentinel file placed next to the temp client dir.
    - **Done:** the property passes.

- [x] 9. Implement the server lifecycle and WebSocket refusal
  - [x] 9.1 Implement upgrade classification and refusal formatting
    - Write `src/server/upgrade.ts` with `classifyUpgradePath(requestTarget)` and `formatRefusal(status)` as specified in the design.
    - Write `tests/unit/upgrade.test.ts`: the 503 and 404 buffers equal the exact byte strings from the design, with CRLF line endings and a `Content-Length` equal to the body length; `/ws` and `/ws?x=1` classify as `ws`; `/ws/`, `/WS`, `/ws/x`, `/`, and `/wsx` classify as `other`.
    - **Depends on:** checkpoint 3.
    - _Requirements: FND-WS-01, FND-WS-02, FND-WS-04, FND-OD-05_
    - **Owns:** `src/server/upgrade.ts`, `tests/unit/upgrade.test.ts`.
    - **Verify:** `npx vitest run tests/unit/upgrade.test.ts` passes.
    - **Done:** the refusal bytes match the design exactly.

  - [x] 9.2 Implement the server core, listen errors, and upgrade refusal
    - Write `src/server/server.ts` with `createServer(options)`, `listen(port, host)`, `ListenError`, `assertClientBuild`, `MissingBuildError`, the `wrapRequestListener` test hook, one `http.Server`, and one `WebSocketServer({ noServer: true })`. Add the upgrade handler: error and close listeners first, then `socket.end(formatRefusal(status), () => socket.destroy())` with a 500 ms unref'd destroy timer tracked in a set. Never call `handleUpgrade`. Leave `close()` as a minimal stub that task 9.3 replaces.
    - Write `tests/helpers/server.ts` (`startTestServer()` on `127.0.0.1:0` with the task 1.6 deadlines and guaranteed close) and `tests/helpers/raw-socket.ts` (raw HTTP/1.1 upgrade client recording bytes and close time).
    - Write `tests/server/upgrade.test.ts`: per FND-TEST-04, `/ws` gets exactly `HTTP/1.1 503 Service Unavailable`, `/other` gets exactly `HTTP/1.1 404 Not Found`, neither is `101`, and each connection closes within 2,000 ms; a client that never closes is still disconnected; an upgrade reset immediately raises no `uncaughtException`, and a later `GET /health` gives 200.
    - Write `tests/server/listen.test.ts`: `createServer` alone opens no handle; HTTP and upgrade traffic share the single listening port; a second server on an occupied port rejects with `ListenError` naming the port; a throwing handler installed through the test hook gives 500 JSON with no stack, and a later `GET /health` gives 200; `assertClientBuild` throws `MissingBuildError` for an empty temp dir and passes for one with `index.html`.
    - **Depends on:** 8.2, 9.1.
    - _Requirements: FND-HTTP-01, FND-HTTP-04, FND-HTTP-08, FND-HTTP-09, FND-WS-01, FND-WS-02, FND-WS-03, FND-WS-04, FND-WS-05, FND-WS-06, FND-PROD-04, FND-TEST-04, FND-TEST-08, FND-TEST-09, FND-TEST-10_
    - **Owns:** `src/server/server.ts`, `tests/helpers/server.ts`, `tests/helpers/raw-socket.ts`, `tests/server/upgrade.test.ts`, `tests/server/listen.test.ts`.
    - **Verify:** `npx vitest run tests/server/upgrade.test.ts tests/server/listen.test.ts` passes; `npx tsc -p tsconfig.server.json --noEmit` exits 0.
    - **Done:** every upgrade is refused with the exact bytes and closed, and no `101` response is possible.

  - [x] 9.3 Implement clean shutdown
    - Replace the `close()` stub in `src/server/server.ts` with the shutdown sequence from the design: one stored promise, the `stopping` state, `server.close()` plus `closeIdleConnections()`, close frame 1001 to every WebSocket client and `wss.close()`, destruction of pending refusal sockets and their timers, the unref'd force timer (default 10,000 ms) that calls `closeAllConnections()` and resolves `{ forced: true }`, and an immediate `{ forced: false }` result for a server that never listened. Never call `process.exit` and never register signal handlers here.
    - Write `tests/server/lifecycle.test.ts`: per FND-TEST-02, after `close()` an injected `GET /health` gives 503, JSON, `no-store`, and `{"status":"stopping"}`; a keep-alive connection opened before shutdown gets the 503 health response with `Connection: close`; an upgrade during stopping gets the 503 refusal; new connections are refused; a never-responding request under `vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })` is unsettled at 9,999 ms and gives `{ forced: true }` at 10,000 ms; 20 start and close cycles on port 0 leave the `SIGINT` and `SIGTERM` listener counts and the active `TCPServerWrap`, `TCPSocketWrap`, and `Timeout` entries unchanged; a normal close gives `{ forced: false }`. No test delivers an operating-system signal.
    - **Depends on:** 9.2.
    - _Requirements: FND-STOP-01, FND-STOP-02, FND-STOP-03, FND-STOP-04, FND-STOP-05, FND-STOP-07, FND-STOP-08, FND-TEST-02, FND-TEST-08_
    - **Owns:** `src/server/server.ts`, `tests/server/lifecycle.test.ts`.
    - **Verify:** `npx vitest run tests/server` passes.
    - **Done:** close finishes without open handles, and a forced close is reported as forced.

  - [x] 9.4 Write the property test for upgrade refusals
    - **Property 15: Upgrade refusals follow the path rule**
    - **Validates: Requirements 9.1, 9.2, 9.4, 9.5** (FND-WS-01, FND-WS-02, FND-WS-04, FND-WS-05)
    - Use one server per file and a fresh connection per run. The oracle is an independent predicate in the test, not `classifyUpgradePath`.
    - **Depends on:** 9.2.
    - _Requirements: FND-WS-01, FND-WS-02, FND-WS-04, FND-WS-05_
    - **Owns:** `tests/server/upgrade-refusal.property.test.ts`.
    - **Verify:** `npx vitest run tests/server/upgrade-refusal.property.test.ts` passes.
    - **Done:** the property passes.

  - [x] 9.5 Write the property test for idempotent close
    - **Property 16: Close is idempotent**
    - **Validates: Requirements 10.6** (FND-STOP-06)
    - **Depends on:** 9.3.
    - _Requirements: FND-STOP-06_
    - **Owns:** `tests/server/close-idempotent.property.test.ts`.
    - **Verify:** `npx vitest run tests/server/close-idempotent.property.test.ts` passes, with fixed examples on a listening server.
    - **Done:** the property passes.

- [x] 10. Implement the server entry point
  - [x] 10.1 Implement `src/server/index.ts` and its process tests
    - Implement the six entry steps from the design: apply `.env` from the Project root, parse the CLI and load the config, check the client build in production, listen and print exactly one startup line `AI Against Humanity server listening on port <port> (<mode>)`, register `SIGINT` and `SIGTERM` handlers that exit 0 for a normal close and 1 for a forced one, and print one stderr line with `process.exitCode = 1` for each startup error. No message includes an environment value other than a rejected `PORT`.
    - Write `tests/process/entry.test.ts` using `spawnEntry` from task 1.6:
      - per FND-TEST-11, `--mode=production --client-dir=<empty temp dir>` exits non-zero within 10 s, stderr contains the missing `index.html` path and `npm run build`, and stdout has no startup line;
      - `PORT=abc` exits non-zero, stderr names `PORT` and `1 to 65535`, and no port opens;
      - production with a fixture client dir and a free port prints one startup line containing the port and `production`, and `GET /health` returns `{"status":"ok"}`;
      - an occupied port exits non-zero with one diagnostic naming the port and no startup line;
      - with every Secret_Variable set to a distinct 24-character sentinel, no sentinel appears in stdout, stderr, or the status lines, headers, or bodies for `/health`, `/api/x`, `/nope.js`, and a `/ws` upgrade.
    - Teardown kills each child process. The tests never create or modify the Project-root `.env`.
    - **Depends on:** 5.1, 5.2, 9.3.
    - _Requirements: FND-CFG-04, FND-CFG-06, FND-CFG-08, FND-HTTP-05, FND-HTTP-08, FND-PROD-04, FND-SCRIPT-06, FND-SCRIPT-11, FND-STOP-03, FND-STOP-04, FND-STOP-05, FND-SEC-03, FND-SEC-07, FND-TEST-11_
    - **Owns:** `src/server/index.ts`, `tests/process/entry.test.ts`.
    - **Verify:** `npx vitest run tests/process/entry.test.ts` passes; `npm run typecheck` exits 0.
    - **Done:** the entry point starts, refuses, and fails exactly as specified, and it is the only module that registers signal handlers.

- [x] 11. Checkpoint: typecheck and test the server and client
  - **Depends on:** 5.1 to 5.3, 6.1 to 6.6, 7.1 to 7.3, 8.1 to 8.7, 9.1 to 9.5, 10.1.
  - **Requirements:** FND-TS-08, FND-SCRIPT-07, FND-SCRIPT-08, FND-TEST-05.
  - **Owns:** nothing (no file edits).
  - **Verify:** run `npm run typecheck` and `npm test` with no Project-root `.env` and no Secret_Variable set in the shell.
  - **Done:** both commands exit 0, and `git status --porcelain build/` is empty. Ensure all tests pass, ask the user if questions arise.

- [x] 12. Write the tooling and artifact tests
  - [x] 12.1 Test the TypeScript boundaries
    - Write `tests/tooling/typecheck-boundaries.test.ts`. It writes fixtures to `.tmp/tsb-<id>/` with a temp `tsconfig.json` that `extends` the real configuration, then runs `tsc --noEmit`. Each failing fixture has a passing twin:
      - an extensionless relative import in a server or shared fixture fails with an error naming the file, while the `.js` import passes;
      - `document` or `window` in a server or shared fixture fails;
      - `process` or `Buffer` in a client or shared fixture fails;
      - an extensionless client-to-client import passes.
    - Also assert from `tsc --showConfig` that `strict` is true in all three configurations, and from `tsc --listFiles` that the Client_Config and Server_Config include no file under `tests/` and the Client_Config includes nothing under `src/server/`.
    - **Depends on:** checkpoint 11.
    - _Requirements: FND-TS-01, FND-TS-02, FND-TS-03, FND-TS-04, FND-TS-05, FND-TS-06, FND-TS-07, FND-TS-09, FND-REPO-02, FND-SEC-02, FND-SEC-06, FND-SHELL-04_
    - **Owns:** `tests/tooling/typecheck-boundaries.test.ts`.
    - **Verify:** `npx vitest run tests/tooling/typecheck-boundaries.test.ts` passes, and the `.tmp/tsb-*` directories are removed afterwards.
    - **Done:** every boundary fixture fails or passes as required.

  - [x] 12.2 Test the package manifest and lockfile
    - Write `tests/helpers/semver-range.ts` (a minimal evaluator for the caret and comparator ranges used in `package.json`) and `tests/tooling/manifest.test.ts`:
      - `type` is `module`;
      - `engines.node` is satisfied by 24.0.0 and the latest 24.x, and not by 23.11.0 or 25.0.0;
      - `dependencies` holds exactly the four runtime packages;
      - the eleven devDependencies are present and absent from `dependencies`;
      - no forbidden package appears in any dependency field;
      - every direct dependency's lockfile version satisfies its range;
      - `git check-ignore` reports nothing for `package-lock.json`.
    - **Depends on:** checkpoint 11.
    - _Requirements: FND-DEPS-01, FND-DEPS-02, FND-DEPS-03, FND-DEPS-04, FND-DEPS-07_
    - **Owns:** `tests/helpers/semver-range.ts`, `tests/tooling/manifest.test.ts`.
    - **Verify:** `npx vitest run tests/tooling/manifest.test.ts` passes, and the evaluator has its own contrasting cases.
    - **Done:** the manifest assertions pass.

  - [x] 12.3 Test the ignore and format policy
    - Write `tests/tooling/ignore-rules.test.ts`:
      - `git check-ignore --no-index --stdin` reports every FND-IGNORE-01 example as ignored, including nested `.env.local` and a `*.blend` outside `build/`;
      - it reports none of `.env.example`, `package-lock.json`, `src/client/main.ts`, `src/client/public/other.txt`, `x/src/client/assets/a.png`, or any file returned by `git ls-files build/`;
      - every `runtime/` entry in `build/assets/SHA256SUMS.txt`, mapped to its restored destination, is ignored;
      - `.kiroignore`, checked through `git -c core.excludesFile=.kiroignore` against an empty temp repository, hides the FND-IGNORE-03 paths and keeps the Markdown files directly under `build/`, `build/assets/README.md`, and `build/assets/SHA256SUMS.txt` visible; verify `.tmp/evidence/environment.md`, `.tmp/evidence/review-log.md`, and nested evidence are visible while `.tmp/cache/output.txt` stays hidden and secret files in evidence remain hidden;
      - `git check-attr` reports `eol: lf` for sample text paths outside `build/`, `binary` for each FND-IGNORE-04 extension, and `-text` for files under `build/`;
      - `.editorconfig` parses to the FND-IGNORE-05 settings, with `trim_trailing_whitespace = false` for `.md` and every property `unset` for `build/**`.
    - **Depends on:** checkpoint 11.
    - _Requirements: FND-IGNORE-01, FND-IGNORE-02, FND-IGNORE-03, FND-IGNORE-04, FND-IGNORE-05, FND-IGNORE-07, FND-IGNORE-08, FND-OD-04, FND-OD-11_
    - **Owns:** `tests/tooling/ignore-rules.test.ts`.
    - **Verify:** `npx vitest run tests/tooling/ignore-rules.test.ts` passes without modifying the real Repository's index or configuration.
    - **Done:** all ignore, attribute, and editorconfig assertions pass.

  - [x] 12.4 Test the environment template
    - Write `tests/tooling/env-template.test.ts`. It parses `.env.example` and asserts:
      - each of the nine names appears once as an uncommented `NAME=value` line with a comment line directly above;
      - each comment states `secret` or `not secret`, and the four provider and email keys say `optional`;
      - `PORT=3000`, and every other value is empty;
      - the header comment covers `game-access.config.json`, `ownerEmail`, `appUrl`, and environment precedence;
      - exactly one name starts with `VITE_`.
    - A contrasting in-memory template with a filled secret fails the same checker.
    - **Depends on:** checkpoint 11.
    - _Requirements: FND-ENV-01, FND-ENV-02, FND-ENV-03, FND-ENV-07_
    - **Owns:** `tests/tooling/env-template.test.ts`.
    - **Verify:** `npx vitest run tests/tooling/env-template.test.ts` passes.
    - **Done:** the template assertions pass.

  - [x] 12.5 Test the steering files
    - Write `tests/tooling/steering.test.ts`:
      - the front matter declares `inclusion: always` for `product.md`, `tech.md`, and `structure.md`, and `fileMatch` with exactly the three patterns for `protocol.md`;
      - no other steering file declares `inclusion: always`;
      - each body has at most 40 lines;
      - no `#[[file:` text appears;
      - every `build/` path mentioned exists;
      - every script named in `tech.md` exists in `package.json`;
      - the required invariants, technologies, folders, and active spec are mentioned;
      - no run of more than 3 consecutive lines matches a `build/` document other than the section 4 templates.
    - **Depends on:** checkpoint 11.
    - _Requirements: FND-STEER-01, FND-STEER-02, FND-STEER-03, FND-STEER-04, FND-STEER-05, FND-STEER-06, FND-STEER-07, FND-STEER-08_
    - **Owns:** `tests/tooling/steering.test.ts`.
    - **Verify:** `npx vitest run tests/tooling/steering.test.ts` passes.
    - **Done:** the steering assertions pass.

  - [x] 12.6 Test the path mapping and the test command contract
    - Write `tests/tooling/legacy-prefix.test.ts`. It builds the legacy prefix string at runtime, scans every tracked or untracked-but-not-ignored file outside `build/` (spec documents included), and asserts zero occurrences. A contrasting in-memory string that contains the prefix is detected.
    - Write `tests/process/vitest-filters.test.ts` using `spawnCommand`:
      - `npx vitest run tests/no-such.test.ts` exits non-zero;
      - `npx vitest run -t "<unmatched name>"` exits non-zero;
      - `npx vitest run --dir <empty temp dir>` exits non-zero;
      - a matching `-t` filter on a small fixture exits 0;
      - `npx vitest list --filesOnly` gives the same file set with and without a temporary `dist/probe/probe.test.ts`, which is removed in teardown.
    - **Depends on:** checkpoint 11.
    - _Requirements: FND-REPO-03, FND-REPO-07, FND-SCRIPT-08, FND-SCRIPT-09, FND-SCRIPT-10_
    - **Owns:** `tests/tooling/legacy-prefix.test.ts`, `tests/process/vitest-filters.test.ts`.
    - **Verify:** `npx vitest run tests/tooling/legacy-prefix.test.ts tests/process/vitest-filters.test.ts` passes, and no `dist/probe` remains.
    - **Done:** no file outside `build/` contains the legacy prefix, and the test command contract holds.

- [x] 13. Checkpoint: full integration gate
  - **Depends on:** 12.1 to 12.6.
  - **Requirements:** FND-TS-08, FND-SCRIPT-05, FND-SCRIPT-06, FND-SCRIPT-07, FND-SCRIPT-08, FND-TEST-05, FND-ASSET-08, FND-REPO-05, FND-EVID-05.
  - **Owns:** `.tmp/evidence/gate-13.md` only.
  - **Verify:**
    - Confirm that `src/client/public/` and `src/client/assets/` are absent (the real restore runs later, in task 14.1).
    - Run, in order, `npm run typecheck`, `npm test`, and `npm run build`.
    - Run the production health check. Start `npm start` with `PORT` set to a free port, using the background process tool (for example the command `$env:PORT='3100'; npm start`). Request `http://localhost:3100/health` with `Invoke-WebRequest -UseBasicParsing`. Stop the process with Ctrl+C where an interactive console is available; otherwise stop it with the background process tool and note that this stop was not a signal.
    - Record the port, status, body, stop method, and exit code.
    - Confirm `git status --porcelain build/` is empty.
  - **Done:** all three commands exit 0, `/health` returns 200 with `{"status":"ok"}`, and `build/` is unchanged. Ensure all tests pass, ask the user if questions arise.

- [x] 14. Run the real asset restore and the checkout check
  - [x] 14.1 Run the real asset restore
    - Run `npm run assets:restore` from the Project root. Record the command, exit code, and verified count (the design expects 49), plus every missing or mismatched path. Run it a second time and confirm the same count. Confirm that `git status --porcelain` lists no restored file and that `git status --porcelain build/` is empty.
    - **Depends on:** checkpoint 13.
    - _Requirements: FND-ASSET-01, FND-ASSET-02, FND-ASSET-03, FND-ASSET-04, FND-ASSET-06, FND-IGNORE-08, FND-EVID-07, FND-OD-03_
    - **Owns:** `src/client/public/models/`, `src/client/public/textures/`, `src/client/public/voice-credits.txt`, `src/client/assets/` (all Git-ignored), `.tmp/evidence/restore.md`.
    - **Verify:** both runs exit 0 with the same count; every restored media file is byte-identical to its `build/assets/runtime/` source.
    - **Done:** the restore evidence file records the command, exit codes, and count, or the failure with every faulty path.

  - [x] 14.2 Verify the brief survives a CRLF checkout
    - Clone the local repository into `.tmp/clone-autocrlf` with `git clone -c core.autocrlf=true <workspace root> .tmp/clone-autocrlf`, run `sha256sum -c SHA256SUMS.txt` in its `build/assets/`, and record the result. Remove the clone afterwards.
    - **Depends on:** checkpoint 13.
    - _Requirements: FND-IGNORE-06, FND-ASSET-04_
    - **Owns:** `.tmp/clone-autocrlf/` (temporary), `.tmp/evidence/checkout.md`.
    - **Verify:** every listed file reports OK in the clone.
    - **Done:** the evidence file records the clone command and the hash result.

- [x] 15. Close the spec with the Completion_Record
  - [x] 15.1 Run the final checks and collect evidence
    - After every other task is complete and no tracked file outside `.kiro/specs/00-foundation/completion-record.md` will change again, run the five checks in this order with Node.js 24 and capture the command, exit code, and output summary:
      1. `npm ci` (it removes `node_modules`; afterwards confirm with `git status` that `package.json` and `package-lock.json` are unchanged), followed by `npm ls`;
      2. `npm run typecheck`;
      3. `npm test` (record the number of test files and of passed, failed, and skipped tests);
      4. `npm run build`;
      5. the production `npm start` health check, as in checkpoint 13.
    - Confirm `git status --porcelain build/` is empty and `sha256sum -c SHA256SUMS.txt` passes in `build/assets/`.
    - Check the review items without editing code: no test delivers OS signals (FND-STOP-08), no test opens a non-loopback socket or calls an external service (FND-TEST-06), each smoke test name cites its IDs (FND-TEST-01), and no identity shortcut or identity route exists (FND-SEC-01).
    - Ask the user whether they want to perform the manual checks listed in the design's "Manual checks" section: dev watch restart, `npm run dev` startup, failure propagation, Ctrl+C cleanup, proxy round trip, busy port 5173, server-down proxy behaviour, and the browser console and network panel. Record each result the user reports. Record each check not performed as `pending` with the command to run.
    - **Depends on:** 14.1, 14.2.
    - _Requirements: FND-DEPS-05, FND-DEPS-08, FND-REPO-05, FND-EVID-01, FND-EVID-03, FND-EVID-05, FND-EVID-06, FND-SCRIPT-01, FND-SCRIPT-03, FND-SCRIPT-04, FND-SCRIPT-12, FND-DEV-02, FND-DEV-03, FND-DEV-06, FND-DEV-07, FND-SHELL-06, FND-STOP-03, FND-TEST-01, FND-TEST-06, FND-TEST-07_
    - **Owns:** `.tmp/evidence/final-checks.md`.
    - **Verify:** the evidence file has one entry per check with the exact command line, exit code, and observed result.
    - **Done:** every check is recorded as passed, failed, or pending with a reason, and no failure is hidden.

  - [x] 15.2 Write the Completion_Record
    - Write `.kiro/specs/00-foundation/completion-record.md` from the evidence files in `.tmp/evidence/`. It contains:
      - every requirement ID from FND-REPO-01 through FND-EVID-07, each with exactly one status (`implemented`, `pending`, or `not selected`), and `implemented` only where a test or recorded check supports it;
      - the created or changed files (from `git ls-files` and `git status --porcelain`, excluding `build/` and ignored paths);
      - the five checks in order, each with command, exit code, and status, and with test counts for `npm test`;
      - the Node.js and npm versions exactly as reported, and the OS name and version;
      - the production health check details (FND-EVID-05);
      - the restore command, exit code, and verified count (FND-EVID-07);
      - the manual check results;
      - FND-OD-01 through FND-OD-11 with their resolutions and recording documents;
      - D-01 through D-09 with their owning specs;
      - any `--configLoader` or reporter fallback taken.
    - Mark checks as `pending` with the reason and the resolving command when any of these applies: the npm in use is not 11.x (FND-DEPS-04, `npm ci`); a check ran before the last file change; a check ran on another Node.js major; a manual check was not performed. Do not derive one check's status from another.
    - Leave out every Secret_Variable value. Do not commit or push unless the user asks.
    - **Depends on:** 15.1.
    - _Requirements: FND-EVID-01, FND-EVID-02, FND-EVID-03, FND-EVID-04, FND-EVID-05, FND-EVID-06, FND-EVID-07, FND-DEPS-04_
    - **Owns:** `.kiro/specs/00-foundation/completion-record.md`.
    - **Verify:** every requirement ID appears exactly once with one status; all five checks and all decision IDs are present; `tests/tooling/legacy-prefix.test.ts` still passes with the new file.
    - **Done:** the Completion_Record exists, and every pending or failed item names its reason and the command that completes it.

## Notes

- No task is marked optional. Every task is in the milestone scope, including the restore script, its tests, and the real restore run that the design selects under FND-OD-03.
- Parent tasks group their sub-tasks. A parent is done when all of its sub-tasks are done. Checkpoints (3, 11, 13) change no source files and must pass before dependent work starts.
- Task 1.3 is the only writer of `package.json` and `package-lock.json`. Task 1.4 is the only writer of `design.md`, and it changes only the dependency table. `requirements.md` and `.config.kiro` are never edited.
- Evidence collected along the way goes to `.tmp/evidence/` (Git-ignored), and task 15.2 consolidates it into the Completion_Record.
- Global tooling changes (npm or Node.js versions) and Git author identity need the user's approval. No task pushes to a remote.
- Property tests validate the universal properties in the design. The example tests inside each implementation task cover specific values, edge cases, and error paths.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "1.7"] },
    { "id": 2, "tasks": ["1.4", "1.5", "1.6", "1.8"] },
    { "id": 3, "tasks": ["2.1", "2.4"] },
    { "id": 4, "tasks": ["2.2", "2.3", "2.5", "2.6", "2.7", "2.8"] },
    { "id": 5, "tasks": ["4.1"] },
    { "id": 6, "tasks": ["5.1", "5.2", "6.1", "7.1", "9.1"] },
    { "id": 7, "tasks": ["5.3", "6.2", "6.3", "7.2", "7.3", "8.1"] },
    { "id": 8, "tasks": ["6.4", "6.5", "6.6", "8.2"] },
    { "id": 9, "tasks": ["8.3", "8.4", "8.5", "8.6", "8.7", "9.2"] },
    { "id": 10, "tasks": ["9.3", "9.4"] },
    { "id": 11, "tasks": ["9.5", "10.1"] },
    { "id": 12, "tasks": ["12.1", "12.2", "12.3", "12.4", "12.5", "12.6"] },
    { "id": 13, "tasks": ["14.1", "14.2"] },
    { "id": 14, "tasks": ["15.1"] },
    { "id": 15, "tasks": ["15.2"] }
  ]
}
```
