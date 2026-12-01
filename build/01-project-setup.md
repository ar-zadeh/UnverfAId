# 01 — Set up the new project

Create unverifAId in an empty workspace. Use the `00-foundation` spec
in the [Kiro workflow](00-kiro-implementation.md) to create the toolchain,
browser/server builds, deterministic test fixtures, and configuration.

## 1. Create the workspace

Install Kiro, Git, and Node.js 24.x with compatible npm. Open a new directory
named `ai-against-humanity` (the repository and package keep this name; the game is called unverifAId) and initialize its own repository. Place these
specifications at `docs/build/` so links and kickoff prompts resolve. This is
a document location; all application source and configuration start new.

Generate `package.json`, TypeScript/Vite/Vitest configurations, and the folders
in [architecture](02-architecture.md). Install dependencies after the manifest
exists. Commit the resulting lockfile; subsequent installs and CI use `npm ci`.
Include a meaningful starter test and typecheck actual starter modules; an
empty suite is not a completed foundation.

## 2. Select the toolchain

Use these technology families. Resolve compatible versions during setup,
verify provider SDK APIs in their official documentation, and lock the result.

| Area | Baseline |
| --- | --- |
| Runtime/language | Node.js 24.x, TypeScript, ESM |
| Browser | Vite, HTML, CSS, browser TypeScript |
| Rendering | Three.js, glTF loading, procedural fallbacks |
| Server | Express, `ws`, Zod |
| Tests | Vitest, fake clocks, seeded randomness, browser checks |
| Development | `tsx`, `concurrently`, `dotenv` |
| Accounts | Clerk browser/Express SDKs |
| Optional integrations | Resend, LLM adapters/SDKs, Redis through `ioredis` |

Separate browser and server dependencies. Provider keys, account secrets,
Redis credentials, and approval authority must remain server-side. Add
optional integrations when their milestone begins.

## 3. Implement the command contract

Create these scripts before tasks or hooks depend on them.

| Script | Required behavior |
| --- | --- |
| `npm run dev:server` | Watch `src/server/index.ts` with `tsx` |
| `npm run dev:client` | Start Vite with `src/client` as its root |
| `npm run dev` | Run both processes; stop both on failure |
| `npm run build` | Produce browser assets in `dist/client` |
| `npm start` | Start the production server and serve `dist/client` |
| `npm run typecheck` | Check shared/test, browser, and server configurations |
| `npm test` | Run implemented tests once; fail on failed tests |

Separate DOM and Node types. Use NodeNext-compatible server ESM imports.
Proxy `/api` and `/ws` from Vite to server `PORT` (default 3000); the development
browser URL is `http://localhost:5173`. Production serves HTTP and WebSocket
traffic on one port. Implement `/health` and an isolated handler test; health
does not imply accounts or gameplay are already implemented.

## 4. Define environment configuration

Create `.env.example` with empty secret values and explanatory comments.
Local integrations use `.env`. The full contract belongs in
[accounts and hosting](09-accounts-hosting-and-deployment.md).

| Variable | Purpose |
| --- | --- |
| `PORT` | Server port, default 3000 |
| `VITE_CLERK_PUBLISHABLE_KEY` | Public browser sign-in configuration |
| `CLERK_SECRET_KEY` | Secret server authentication key |
| `GAME_OWNER_EMAIL` | Verified owner who approves access |
| `APP_PUBLIC_URL` | Browser-facing origin for access-review links |
| `OPENROUTER_API_KEY` | Optional live AI provider |
| `XAI_API_KEY`, `ANTHROPIC_API_KEY` | Optional additional providers |
| `RESEND_API_KEY` | Optional owner notification email |

Support ignored `game-access.config.json` values for `ownerEmail` and `appUrl`;
environment variables win. Fail closed if account configuration is unavailable.
No provider key selects mock AI; it does not remove authentication or approval.

Automated tests inject principals, providers, and isolated stores without
external credentials. Keep these fixtures inaccessible through production
configuration. Use a dedicated development account instance for browser tests.

## 5. Prepare assets and repository hygiene

Commit source, tests, specs, manifests, and licensed runtime assets or a
reproducible acquisition manifest. Ignore secrets, private access configuration,
dependencies, build output, local credentials, and generated authoring files.
Keep `.env.example` available. Configure `.kiroignore` using the
[Kiro guide](00-kiro-implementation.md); it does not replace secret management
or deployment exclusions.

The finished runtime files (16 character models, bunker textures, sounds, menu
images) are in [assets](assets/README.md), with two copy commands to restore
them and a hash list to check the copy. Use them once the rules work.

Do not author or acquire any art. Copy the supplied files in as the first step
of the scene spec; the [asset manifest](08-3d-scene-and-assets.md) names each
one and `assets/` already carries its licence and provenance records. Keep the
procedural character as the fallback for a model that fails to load.
Optional media must have usable fallbacks without unresolved static imports.
Test successful and failed loading. Exclude authoring exports, recordings,
trailers, caches, and research files from deployment packages, and inspect the
actual package during hosting verification.

## 6. Verify in stages

Run the checks implemented by each milestone; record later checks as pending.

1. **Foundation:** install from the lockfile, typecheck, run starter tests,
   build the browser shell, and verify the isolated health route.
2. **Engine:** finish deterministic mock games; verify visibility, deadlines,
   cancellation, and winners.
3. **Accounts/client:** sign in as owner and play a mock humans-in-disguise
   game with 1 human and 3 AI. Test the other mode with at least 3 humans and
   1 AI. Request access with another account, approve it at `/access-review`,
   and verify unapproved users cannot open game sockets.
4. **Release:** run automated tests, typecheck, build, start production mode,
   and complete browser acceptance scenarios.

Live-model smoke tests are separate configured checks. Unit/integration tests
must not require network availability, model spending, or paid accounts.

## 7. Diagnose setup failures

Check the failing layer before changing unrelated configuration.

| Symptom | Check |
| --- | --- |
| Native binding cannot load | Node/platform compatibility and lockfile optional packages |
| Accounts unavailable | Account variables and publishable key |
| Access not configured | Verified owner email and configuration precedence |
| Mock AI when live was expected | Provider selection, key availability, startup diagnostics |
| Placeholder models/missing sound | Manifest, URLs, loader errors, fallback behavior |
| Development WebSocket fails | Proxy, port, authenticated ticket, upgrade handling |
| Port in use | Existing process ownership and configured ports |

On Windows, use Kiro's configured PowerShell terminal. Keep machine-specific
ports and installation workarounds out of product requirements.
