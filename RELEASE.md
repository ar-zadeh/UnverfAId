# Release verification (08)

Local verification of the integrated game on 2026-11-14. Everything below ran on this machine against local
fakes: dummy keys, a fake Clerk, a fake model provider, a self-signed local TLS front, and no live service,
email, or deploy. "Passed" means the command named here exited 0 on the final code. Section 3 lists what
has **not** been verified.

## 1. What passed, and how to repeat it

| Gate | Command | Result |
| --- | --- | --- |
| Typecheck | `npm run typecheck` | exit 0 (shared, client, server) |
| Default suite | `npm test` | 172 files passed, 4 skipped (the browser suite); 4636 tests passed, 14 skipped (11 browser, 3 Windows-only signal tests); exit 0 |
| Build | `npm run build` | exit 0 |
| Browser suite | `$env:AAH_E2E='1'; npx vitest run tests/e2e --no-file-parallelism` | 11 tests passed (games 2, 16-seat 2, presentation 5, recovery 2). Needs Chrome or Edge and `openssl`. Chrome 157, headless, software GL (SwiftShader) |
| Live-provider path, real server process | in `npm test` (`tests/process/release-live-provider.test.ts`) | 3 tests passed |
| Docker package | `docker build --build-arg VITE_CLERK_PUBLISHABLE_KEY=<public key> -t aah-release-verify:1 .` then `scripts/verify-image.sh` (Linux or WSL) | build exit 0; 0 failed checks (image 336 MB: node_modules 25 MB, dist 81 MB, src 0.7 MB) |
| No outside network | clean copy of the repo (no `.env`) built into a Node 24 image, then `docker run --network none <image> npx vitest run` | only `lo` present, `example.com` and `1.1.1.1` unreachable; 172 files passed, 4639 tests passed, 11 skipped (browser suite), exit 0. This run also executed the Linux-only SIGTERM/SIGINT shutdown tests |

The browser suite is opt-in (`AAH_E2E=1`) so `npm test` stays fast and does not need a browser.

### Browser scenarios (real controls, real production server process, mock AI, fake Clerk)

- **Mode `humans`, 1 human + 3 AI**: complete game from menu to game-over card.
- **Mode `ai`, 3 humans + 1 AI**: complete game with status-report votes, a challenge raised and granted, a
  duplicate tab taking the seat (first tab stopped with the "open in another tab" message), a page reload
  mid-game, a network drop of every socket, the host closing the tab and returning (host rights kept), game
  over, **Play again** back to the lobby with the settings kept, a second game, and the host's **End game**
  (everyone in the lobby, no `game_over` frame, no role shown).
- **16 seats, mode `ai`**: 3 browsers + 12 scripted socket humans + 1 AI, complete game, 16 players in every frame.
- **16 seats, mode `humans`**: 1 browser + 3 scripted humans + 12 AI, played through Day 1 and a blackout
  (the human Mastermind erased someone), then End game. **Not played to a winner** (see section 3).
- **Server restart** (process killed, then started again): both players were told, returned to the menu with a
  reason, and opened a new table without reloading. **Access revoked** by the owner while seated: that page
  locks behind "Access declined" and the other table is unaffected.
- **Secrecy**: every browser's received frames were audited in all games: no `revealedRole` before game over, no
  Infiltrator-only or Examiner-only fields for other roles, no other player's reconnect token. The same audit
  counts the frames it read, and game-over frames (positive control) do contain the roles.
- **Screening failure**: with the provider returning 500 for screening, the human's message is blocked (`text`
  null, `blocked` true), the text appears in no frame, and the table still moves from the ice breaker to
  accusations. The same table with working screening reveals the text (positive control).
- **Cancellation**: with every AI decision hanging at the provider, **End game** closed all in-flight model
  requests within 10 s, returned the lobby, sent no `game_over`, and no further model request followed.
- **Seat takeover**: wrong reconnect token leaves the occupant alone; the right token closes the old socket 4001.
- **Keyboard**: Tab order through the menu, dialogs opened and closed by keyboard with focus returned, the
  identity card keeps focus inside, every HUD control has a name, a table created and a message sent without
  a mouse.
- **Screens**: 360x640, 390x844, 768x1024, 1024x768, 1920x1080. Game HUD, settings button and message box stay
  in view; the layout width equals the device width.
- **Pixel ratio 1 and 2**: same CSS layout; canvas backing store never larger than the screen. Screenshots were
  reviewed by eye: the pixelated 480-line CRT picture is the same at both ratios and HUD text stays sharp at 2.
  No automated scanline count exists.
- **Reduced motion and audio controls**: the OS preference sets the switch and the `reduce-motion` class and can
  be turned off; no `AudioContext` before a gesture; the volume slider, Test sound, and the sound switch work
  (muting or zero volume disables Test sound).
- **Missing media**: with every model, texture and sound answering 404, the game still plays through the first
  day without a page error.
- **Docker** (`scripts/verify-image.sh`: 23 script checks plus 27 + 26 in-container smoke checks over IPv4 and IPv6): runs as `node`; no `.env`, tests, `build/`, `.git`, `.kiro`,
  recordings, maps or keys in the image (a planted `.env` is found, so the search is not vacuous); 16 character
  models, textures, licences and credits served; unknown media/API paths are JSON 404, not the shell; health
  and readiness 200; Docker health turns healthy with `BIND_HOST` unset (IPv4) **and** `BIND_HOST=::`; the health
  command exits 0 on both and 1 when accounts are not configured (`/ready` 503 `accounts_not_configured`,
  `/health` still 200); app reachable on `127.0.0.1` and `[::1]`; account gate (401 without a token, origin
  check, single-use tickets); with `TRUSTED_PROXIES=127.0.0.1` a shared `X-Forwarded-For` shares one 12-create
  allowance and distinct addresses keep their own, and without it the header is ignored; `docker stop` took
  0.7 s, exit 0, and a seated socket was closed with **1012**.

### Defects found and fixed in 08

1. **Phone layout (360 px)**: the lobby card and the account strip were wider than the screen, so the layout
   viewport grew to 497 px. Fixed in `theme.css` and `menu.css` (grid columns `minmax(0, 1fr)`, `min-width: 0`
   on lobby fields, account strip wraps, lobby card clear of the strip). The Auto camera switch got a tooltip
   because its text is hidden on narrow screens.
2. **`tests/process/vitest-filters.test.ts`** failed under Linux because a child vitest coloured its report;
   the test now strips colour codes. Found by the no-network Linux run.

### Observations that are not defects

- The identity card is shown for the whole Roles phase, about 3.6 s, and then closes by itself.
- Day 1 has no separate discussion round when the ice breaker is on; the ice breaker is that round.

## 2. Evidence limits of the local run

- Chrome used software rendering, so frame rate and GPU memory at 16 seats are unmeasured.
- The graceful-shutdown tests cannot run on Windows; they ran on Linux (the no-network container and Docker).
- Model-slot saturation (32) and the 64-room cap were not driven against the real process. They are covered by
  the existing `tests/rooms/capacity.test.ts` and unit suites. The per-address create allowance was driven in
  Docker.
- "Stale actions after reconnect" is covered by the existing client network tests, not by a new browser test.
  The browser tests do check that a reconnect returns the same seat and private view.
- Secrecy in the browser audits wire frames per recipient for the roles those games dealt, not every role in
  every phase. The full role/phase matrix remains in `tests/contracts`.
- The base image pull and `npm ci` used public registries (Docker Hub, npm) during image builds. No game or
  provider service was contacted.

## 3. Still pending (not verified)

| Area | Why it is open | How to finish |
| --- | --- | --- |
| **Live Clerk** | The browser used a fake Clerk script and a fake Backend API. Clerk's real sign-up/sign-in UI, JWKS fetch, `azp` claims, verified-email rules and session revocation are untested against a real instance. | Create a Clerk instance. Put `VITE_CLERK_PUBLISHABLE_KEY` in the build, set `CLERK_SECRET_KEY`, `GAME_OWNER_EMAIL`, `APP_PUBLIC_URL` at runtime. Sign up with a second account, confirm it is held at the gate, approve it from `/access-review`, confirm a game socket opens. |
| **Email** | No mail was sent. | Set `RESEND_API_KEY` and `APPROVAL_EMAIL_FROM`. Request access with a test account and confirm the owner receives one email whose link opens `/access-review` and approves nobody until the button is pressed. |
| **Live model providers** | Only a local fake provider was used. Real schema compliance, screening verdicts, latency, spend and cancellation on the real APIs are untested. | Set one of `XAI_API_KEY`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY` in the container environment, start a table with mock off (`LLM_MODE` unset), play to game over in both modes, read the `[llm]` log lines, and check provider usage. Then End game mid-turn and confirm requests stop. |
| **TLS reverse proxy** | A Node TLS front (self-signed, loopback) stood in for nginx/Caddy. | Deploy behind the real proxy using `DEPLOYMENT.md`. Check `curl -I https://<host>/ready`, a WSS upgrade from a browser, an idle socket surviving more than 30 s, `X-Forwarded-For` accounting with `TRUSTED_PROXIES` set to the proxy's address as the container sees it, and `docker stop -t 15`. |
| **Target devices** | Phones were emulated (viewport, DPR, mobile flag), not real. | On a real iPhone/Safari and Android/Chrome: touch every control, check the keyboard does not hide the message box, audio unlocks on first tap, and 16-seat frame rate is acceptable on the weakest device you support. |
| **Hosting platform** | Only local Docker was used. | Run the image on the selected host with a single replica, confirm the platform's health probe uses `/ready`, restart it, and confirm players return to the menu. Keep one replica (D-08). |
| **Mode `humans`, 16 seats, to a winner** | Played to the first blackout only; eight or more further days would be needed to reach parity, which is long in real time. | `$env:AAH_E2E='1'; npx vitest run tests/e2e/large-table.test.ts` after replacing the End game step with `playAll` and a long timeout, or play it by hand. |
| **Audible audio and recordings** | Tests check gating, controls and no errors, not what is heard. Recording licences are listed in `voice-credits.txt` and served, but not legally reviewed here. | Listen to menu music, elimination cues and the plea/scream sequence on a real device, and review the credits file. |

Commands for the Docker checks from PowerShell on this machine:

```powershell
wsl -d Ubuntu -- bash -lc "cd /mnt/f/AIAgainstHumanity && DOCKER=/snap/bin/docker scripts/verify-image.sh"
```
