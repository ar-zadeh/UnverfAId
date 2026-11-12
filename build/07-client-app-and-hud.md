# 07 — Client app and HUD

Build the browser experience for **AI Against Humanity**: an account-gated
landing, a configurable lobby, a live 3D table with an accessible HTML HUD,
learning tools, settings, and synchronized audio. This is a new-project design
specification. The behavior and state-visibility rules are requirements; module
names, DOM IDs, CSS samples, and algorithm sketches are a proposed implementation
that Kiro can refine in `design.md`. They do not require an earlier codebase.

Use [game rules](03-game-rules.md) for authoritative rules and timing,
[protocol and state](04-protocol-and-state.md) for wire contracts,
[scene and assets](08-3d-scene-and-assets.md) for rendering, and
[accounts and hosting](09-accounts-hosting-and-deployment.md) for authentication
and transport. Shared contracts outrank duplicated explanatory UI copy.

## Kiro implementation scope

Implement this chapter through `.kiro/specs/04-client-hud/`, after
`01-contracts` and the admission interfaces in `03-rooms-and-access`. Integrate
scene effects and audio through `06-scene-and-audio`. Follow the
[Kiro implementation workflow](00-kiro-implementation.md).

Give Kiro one bounded task and its relevant sections, rather than attaching
this entire chapter to every turn:

| Task group | Read here | Deliverable and acceptance |
| --- | --- | --- |
| Shell, access, landing, lobby | §§1–5, 12, 14 | Approved accounts create/join a table; host settings are validated, keyboard accessible, and flushed before Start. |
| Live state and actions | §§6–7 plus the relevant protocol variants | Every phase renders from server state; hidden information and early submissions never leak. |
| Compose and clocks | §§6.7–6.9, 7.3–7.4, 7.8 | Drafts survive safely; submission, screening, countdowns, IME input, and reconnects behave correctly. |
| Onboarding and replay | §§8–10 | Guidance matches the actual rulebook, includes status voting, and preserves the role-reveal boundary. |
| Audio and preferences | §§11–12 plus scene §§5.4, 6.14 | Cues share the elimination timeline, respect user settings, and never replay stale events. |
| Styling and accessibility | §§13–14 | Focus, readable labels, responsive layout, reduced motion, and menu reveal work across screens. |

Use one integration owner for `main.ts` and the shared HUD/scene interfaces;
parallelize independent styling, tutorial content, and audio work only after
those interfaces are agreed. Give every generated task requirement references
and an observable validation step. The acceptance checklist in §15 is part of
the required work, including corrections and release checks.

Proposed modules are `main.ts`, `hud.ts`, `menu.ts`, `preferences.ts`, `clock.ts`,
`eliminations.ts`, `coach.ts`, `tours.ts`, `tutorial.ts`, `mechanics.ts`, and
`audio.ts` under `src/client/`. Scene code lives under `src/client/scene/`.
Create the files in the new project as tasks require them; no module or asset
is assumed to exist already.

## 1. Overview

### 1.1 Module map

```
index.html ──loads──> main.ts
main.ts creates, once, at module load:
  Net (net.ts)            WebSocket with reconnect; ticket from auth.ts         (see 09)
  ServerClock (clock.ts)  server time estimate for every countdown
  Mechanics, Tutorial     overlays, built into #mechanics and #tutorial
  GameAudio (audio.ts)    music, recordings, click
  MainMenu (menu.ts)      landing flashlight, entry + settings dialogs
  initAuth(...)           sign-in gate; calls back onApproved -> net.connect()   (see 09)
main.ts creates lazily, the first time the game screen is shown:
  GameScene (scene/scene.ts)  the 3D table in #scene                            (see 08)
  Hud (hud.ts) + Coach (coach.ts)  the 2D HUD and the in-game guide
```

Use a small TypeScript client without a UI framework. Modules can bind stable semantic elements and toggle `hidden` as appropriate. All game HTML strings that include player-chosen text go through `escapeHtml`, which replaces `& < > " '` with entities. Codenames and messages are always escaped; tutorial, tour and replay HTML is trusted, authored in the code.

### 1.2 Data flow

The server is authoritative. The client never computes game outcomes; it renders `{t:'state', pub, priv}` snapshots (a `PublicState` for everyone and a `PrivateState` for this player, see 04) plus a few one-shot packets (`reveal`, `gesture`, `blackout_signal`, `narration`, `notice`, `accusations`, `votes`, `game_over`, `error`, `pong`). Player actions are sent as `ClientMessage`s through `net.send`. The HUD keeps a copy of the latest `pub`/`priv` and re-renders from it.

### 1.3 Product invariants

The browser renders server-authoritative public state and only the local
player's private state. It must never infer or disclose hidden roles from
model choices, avatars, response timing, lighting, or reconnection behavior.
Roles remain hidden on elimination and are disclosed at game over. A snapshot
restores state; it is not a replay of earlier sounds, gestures, or falls.
The table has one current speech bubble and no scrollable speech history.

Keep presentation details out of shared rule logic. Test accessible behavior
and state transitions; exact private method names or HTML attribute order are
not acceptance criteria.

## 2. Page structure (index.html)

`src/client/index.html` is the proposed single page. Configure Vite to serve it from `src/client` (Vite `root: 'src/client'`, `publicDir: 'public'`, build output `dist/client`, see 09).

### 2.1 Head

- `<title>AI Against Humanity</title>`, `<meta name="theme-color" content="#101b20">`, viewport `width=device-width, initial-scale=1`, `lang="en"`.
- Favicon `./assets/mark.svg` (`type="image/svg+xml"`).
- Google Fonts: `Cinzel` (weights 400, 500, 600, 700) and `Pirata One`, with `preconnect` to `fonts.googleapis.com` and `fonts.gstatic.com`:
  `https://fonts.googleapis.com/css2?family=Cinzel:wght@400;500;600;700&family=Pirata+One&display=swap`
- Stylesheets in this order (order matters, later files override earlier ones at equal specificity): `./styles.css`, `./theme.css`, `./menu.css`.
- One module script at the end of the body: `<script type="module" src="./main.ts">`.

### 2.2 Body, top level

| Element | Purpose | Driven by |
| --- | --- | --- |
| `nav.account-controls` (`aria-label="Account"`) | Top-right account strip: `#account-signed-out` (holding `#account-sign-in` "Sign in" and `#account-sign-up` "Sign up", both start `disabled`), `#account-review` link "Review access requests" to `/access-review` (hidden), `#account-user` (Clerk user button mounts here, hidden), `#account-status` (`role="status"`, starts "Loading account…"), `#account-retry` "Retry sign-in" (hidden). Hidden by CSS while the game screen is showing. | auth.ts (09) |
| `section#access-gate.access-gate` | The sign-in gate card: eyebrow "AI Against Humanity", `h1#access-title` (starts "Checking your access…"), `p#access-message` (starts "Sign in and get the game owner's approval to take your seat."), buttons `#access-request` "Request access", `#access-refresh` "Check approval", `#access-profile` "Verify my email" (all hidden at start). | auth.ts (09) |
| `section#access-review.access-review` (hidden) | Owner page at `/access-review`: link "← Back to the game", eyebrow "Owner controls", `h1#review-title` "Access requests", explainer paragraph, `#review-status`, `#review-requests` list, `#review-more` "Load more" (hidden), `#review-refresh` "Refresh requests". | auth.ts (09) |
| `div#app` (`hidden inert` at load) | Everything in the game. auth.ts removes `hidden` and `inert` only after the server confirms the account is approved. | auth.ts, main.ts |

The gate headings auth.ts writes into `#access-title` / `#access-message` (via its `lock()` helper) are: "Your seat starts here." / "Sign up or sign in, then wait for the game owner to approve your access."; "Checking your access…" / "Confirming your account and owner approval." (or "Confirming your account before reconnecting." after a socket access failure); "Waiting for the owner"; "Verify your email"; "Access declined"; "Access could not be checked"; "Sign-in is unavailable"; "Accounts are unavailable"; "Owner access required". The full logic is in 09.

### 2.3 Inside `#app`

| Element | Kind | Notes |
| --- | --- | --- |
| `section#landing.screen` (`aria-label="Main menu"`) | screen | The flashlight room (section 14). Contains `.room-art`, `.room-dust`, `header.room-brand`, `nav.room-options` with the four buttons `#menu-new`, `#menu-join`, `#menu-settings`, `#landing-help`, then `.room-darkness`, `.room-beam`, `.room-vignette`, `.flashlight-cursor`, `aside.room-note`, `footer.room-footer` (with `#menu-instructions`, `#menu-sound`, `#menu-reveal`). |
| `dialog#entry-dialog.room-dialog` | modal | Create/join: `#entry-close` ×, `#entry-title`, `#entry-description`, `#name` (maxlength 20, `autocomplete="nickname"`, placeholder "Only shown in the lobby"), `#create` "Create a table ↗", `#join-fields` (hidden) holding `#code` (maxlength 4, `autocapitalize="characters"`, `spellcheck="false"`, placeholder "CODE") and `#join` "Join", `#landing-error` (`role="alert"`, hidden), footnote "Familiar faces. Hidden allegiances." |
| `dialog#settings-dialog.room-dialog` | modal | Preferences and the host's End game (section 7.12): `#settings-close`, `#settings-sound`, `#settings-volume` + `#settings-volume-value` + `#settings-test`, `#settings-reveal`, `#settings-motion`, `#settings-crt`, `#end-game-controls` (hidden) with `#end-game`, `#end-game-confirmation` (`#end-game-question`, `#cancel-end-game`, `#confirm-end-game`), `#settings-main-menu` (hidden), `#settings-done`, footnote link to `/voice-credits.txt`. |
| `section#lobby.screen` (hidden) | screen | Section 5: `#main-menu-lobby`, `#llm-mode` pill, `#lobby-code`, `#copy-lobby-code`, `#table-invite-status`, `#human-seat-count`, `ul#lobby-players`, `form#config`, `#ai-model-all`, `details#ai-model-mix` (`#ai-model-mix-note`, `#ai-model-list`), `#blackout-rounds-label`, `#ai-label`, `#start`, `#lobby-hint`, `details.rules` with `#lobby-help`. |
| `section#game.screen` (hidden) | screen | `#scene` (3D canvas and label layer, section 08), `#turn-vignette`, `#hud` (everything in section 7), `#crt-overlay`. |
| `div#tutorial.overlay.top` (hidden) | overlay | Built by tutorial.ts. Lives outside the screens so it can open from any of them. |
| `div#mechanics.overlay.top` (hidden) | overlay | Built by mechanics.ts ("Watch a round"). |

### 2.4 Inside `#hud`

| Id | Starts as | Filled by |
| --- | --- | --- |
| `#topbar` | `img.hud-mark` (mark.svg 28×28, alt "AI Against Humanity"), `#phase.pill`, `#timer`, `.spacer`, `label.toggle` with `#autocam` (checked, text "Auto camera"), `label.toggle` with `#first-person` (title "See the table through your character's eyes (V)", text "First person"), `button#copy-game-code.small.table-code-button` (title "Copy the table code to share"; inner `<span>Table code</span><strong id="room" class="code">`), `#game-settings.small.round` "⚙" (title/aria "Game settings"), `#main-menu-game.small` "Main menu" (title/aria "Return to main menu"), `#help.small.round` "?" (title "How to play") | hud.ts, main.ts, menu.ts |
| `#turn-banner` (hidden) | `#turn-swatch.swatch`, `#turn-text` (`role="status" aria-live="polite"`), `span.typing-dots` (three `<i>`), `#turn-clock`, `#turn-wait` (hidden) | hud.ts |
| `#role-card.panel` | empty | hud.ts `renderRole` |
| `#narration.banner` (hidden) | empty | hud.ts `setNarration` |
| `#action.panel` | empty | hud.ts `renderAction` |
| `#compose.panel` | `#compose-question.icebreaker-question` (hidden), `textarea#draft` (rows 2, aria-label "Your message to the table", placeholder "Type any time. You can only send on your turn, and the table sees it when your turn ends."), `.compose-row` with `#draft-count.muted` "0", `#compose-status.muted`, `label.toggle.auto-send` (title "When your turn ends, whatever is in the box goes to the table, even if you never pressed Enter.") holding `#auto-send` and "Send what I typed when time runs out", `#send.primary` "Send" (disabled) | hud.ts |
| `#toasts` | empty | hud.ts `toast` |
| `#identity.overlay` (hidden) | empty | hud.ts `renderIdentity` |
| `#coach` (hidden) | empty | coach.ts builds its ring and card here |
| `#gameover.overlay` (hidden) | empty | hud.ts `showGameOver` |

The scene adds its own children inside `#scene`: the WebGL canvas, the CSS2D label layer (name tags, bubbles, badges) and a `div.caption` for first-person subtitles (section 7.9).

## 3. Boot, sign-in gate and the connection (main.ts)

### 3.1 What runs at module load

In order:

1. Grab `#landing`, `#lobby`, `#game`.
2. Create `net = new Net(() => accounts.socketTicket())` (the ticket comes from auth.ts, see 09), `clock = new ServerClock()`, `mechanics = new Mechanics({ onDone: () => tutorial.close(), onMainMenu: returnToMainMenu })`, `tutorial = new Tutorial({ onWatch: () => mechanics.open(), onMainMenu: returnToMainMenu })`, `audio = new GameAudio()`, `menu = new MainMenu(audio)`.
3. Read the saved session from `localStorage`: `aah.playerId`, `aah.room`, `aah.reconnectToken`. Prefill `#name` from `aah.name`.
4. Wire every button (sections 4 to 7), register the `net.on` message handler, `net.onOpen`, `net.onClose`.
5. `accounts = initAuth({ onApproved, onLocked })`:
   - `onApproved(userId)`: if `localStorage['aah.account']` is not this user, call `forgetSession()` (a different account must not reuse another account's seat); store `aah.account = userId`; `net.connect()`.
   - `onLocked()`: `net.close()`, `resetGameView()`, `show(landing)`.
6. `setInterval(() => net.send({t:'ping'}), 20_000)`. The server answers `pong` with its time.
7. Start a `requestAnimationFrame` loop that calls `hud?.tick()` every frame (countdowns).
8. Copy `CONFIG_LIMITS` (from protocol.ts) into the `min`/`max` attributes of the matching lobby form inputs. Generate matching HTML constraints from the shared constants rather than maintaining a second copy.

Constant: `INTRO_FOCUS_MS = 9000`, how long the camera holds on your own character when a game starts.

`#app` stays `hidden` and `inert` until auth.ts approves the account, so nothing in the game can be focused or clicked before that.

### 3.2 Screens

`show(screen)` sets `hidden` on `#landing`, `#lobby`, `#game` so only `screen` shows, calls `menu.setActive(screen === landing)` (which closes both dialogs when leaving the landing), and hides `#settings-main-menu` on the landing. The first time the game screen is shown it creates the scene and the HUD:

```ts
scene = new GameScene($('scene'), { onPick });
hud = new Hud(clock, handlers, new Coach($('coach')));
```

The HUD handlers and what each sends:

| Handler | Effect |
| --- | --- |
| `onSend(text)` | `net.send({t:'say', text})` |
| `onDraft(text)` | `net.send({t:'say', text, auto: true})` (auto-send stream) |
| `autoSend` | initial value `preferences.autoSend` |
| `onAutoSend(on)` | `savePreferences({autoSend: on})` |
| `onVote(seat)` | `net.send({t:'vote', targetSeat: seat})` (`null` lowers the hand) |
| `onBlackout(seat)` | `net.send({t:'blackout', targetSeat: seat})` (`null` clears) |
| `onSelectSeat(seat)` | `onPick(seat)`, the same path as clicking the character |
| `onAimChange()` | `renderRings()` |
| `onGesture(kind)` | `net.send({t:'gesture', kind})`, kind `thumbs_up` or `thumbs_down` |
| `onStatusVote(raised)` | `net.send({t:'status_vote', raised})` |
| `onChallenge(raised)` | `net.send({t:'challenge', raised})` |
| `onGrant(seat)` | `net.send({t:'grant', seat})` (`null` keeps the floor) |
| `onAgain()` | `net.send({t:'again'})` |
| `onMainMenu()` | `returnToMainMenu()` |
| `onAutoCamera(on)` | `scene.setAutoCamera(on)` (not saved) |
| `firstPerson` | initial value `scene.firstPerson` (which is `preferences.firstPerson`) |
| `onFirstPerson(on)` | `scene.setFirstPerson(on)` (saves `preferences.firstPerson`) |
| `onFindMe()` | `scene.focusSelf(6000)`; if it returns false, toast "You are not seated at this table." (warn) |
| `onHelp()` | `tutorial.open()` |
| `rectOf(seat)` | `scene.screenRectOf(seat)`, the on-screen box of a character, for the guide's spotlight |

`returnToMainMenu()` removes `aah.room`, `aah.playerId`, `aah.reconnectToken` and calls `location.reload()`. Every "Main menu" control uses it: `#main-menu-lobby`, `#main-menu-game`, `#settings-main-menu`, the identity card's `#identity-menu`, the game-over `#gameover-main-menu`, the tutorial's `.tut-home` and the replay's `.mech-home`. Reloading is the reset: the page boots again, auth runs again, and with no saved room the player lands on the menu.

### 3.3 Session, reconnect and replaced tabs as seen from the UI

- On `welcome`: store `aah.playerId`, `aah.room`, and `aah.reconnectToken` (or remove the token if the server sent none), and hide `#landing-error`.
- `net.onOpen`, on every successful (re)connection: if room, player id and token are all saved, send `{t:'join', roomCode, name: playerName(), playerId, reconnectToken}` to reclaim the seat. If only some are saved, forget them and show the landing error "Your saved session has expired. Join the table again or create a new one."
- `net.onClose(reason)` always resets the End game confirmation and clears `effectsState`, `disclosureKey`, `handsKey` (so the next snapshot is treated as fresh and never replays elimination effects). Then:
  - `'access'` (the server refused the account, or no ticket): `accounts.refresh(true)`, which locks the app behind the gate with "Checking your access…" / "Confirming your account before reconnecting."
  - `'replaced'` (close code 4001, another tab took the seat): forget the session **in memory only** (the saved keys stay, so the other tab keeps working and a reload here takes the seat back), `resetGameView()`, `show(landing)`, landing error "This game is open in another tab. Continue there, or reload this tab to take your seat back."
  - anything else: toast "Connection lost. Reconnecting…" (warn). `Net` uses the bounded reconnect/backoff policy in section 09.
- Actions clicked while disconnected are dropped by `Net`, except a create/join click, which is queued (09).
- `error` messages whose text matches `/not found|reconnect|session|credential|expired/i` (for example the server's "Room ABCD not found." and "Reconnect credentials are invalid. Return to the main menu to join a lobby.") also forget the saved session, reset the game view and show the landing (section 6.9).

### 3.4 Local storage keys used by the app shell

| Key | Written by | Meaning |
| --- | --- | --- |
| `aah.playerId` | `welcome` | This browser's player id in the room |
| `aah.room` | `welcome` | The 4-letter table code |
| `aah.reconnectToken` | `welcome` | Private token to reclaim the seat after a reconnect |
| `aah.name` | Create / Join | Last name typed (default "Player" when the box is empty) |
| `aah.account` | `onApproved` | Last signed-in account id; a change wipes the three session keys |
| `aah.preferences` | preferences.ts | Section 12 |
| Optional tutorial progress key | tutorial.ts | Add only when a progress feature consumes it (§9.4) |
| `aah.coach.<tourId>`, `aah.coach.off` | coach.ts | Section 8 |

## 4. Landing and the entry dialog

### 4.1 Main menu options

The four landing buttons (text verbatim, each with a mono number on the left and a "↗" arrow on the right):

| Id | Number | Title | Subtitle | Action |
| --- | --- | --- | --- | --- |
| `#menu-new` | 01 | New game | Set the table | `menu.openEntry('create')` |
| `#menu-join` | 02 | Join a game | Find your people | `menu.openEntry('join')` |
| `#menu-settings` | 03 | Settings | Make yourself comfortable | `menu.openSettings()` |
| `#landing-help` | 04 | How to play | Learn who to trust | `tutorial.open()` |

Any button click inside `#landing` plays `audio.click()`. The tutorial is **not** opened automatically on first visit (see section 9.4).

### 4.2 Entry dialog

`openEntry(kind)`:

| | create | join |
| --- | --- | --- |
| `#entry-title` | "Take the first seat." | "Someone is expecting you." |
| `#entry-description` | "Start a table. Invite your friends. Let the suspicion in." | "Enter the four-letter code shared by your host." |
| `#create` | shown | hidden |
| `#join-fields` | hidden | shown |

It hides `#landing-error`, opens the dialog with `showModal()` if it is not open, and focuses `#code` when joining with a name already filled, otherwise `#name`. Clicking outside the dialog box (on the backdrop) closes it; so do `#entry-close` and Escape (native `<dialog>`).

- `#create` click: `net.send({t:'create', name: playerName()})`.
- `#join` click, or Enter in `#code`: `joinCode()` trims and upper-cases the code; if it is not exactly 4 characters, show "Table codes are 4 letters."; otherwise `net.send({t:'join', roomCode, name: playerName()})`.
- `playerName()` trims `#name`, falls back to "Player", saves it as `aah.name`.
- `menu.showError(text)` is the landing's error display: if the entry dialog is not open it opens it in join mode, then writes the text into `#landing-error` and shows it.

The server answers a successful create/join with `welcome` then `lobby`; `show(lobby)` then closes the dialog through `menu.setActive(false)`.

### 4.3 Table code copy and share

`copyTableCode(code, inGame)` calls `navigator.clipboard.writeText(code)`:

- success: "Table code ABCD copied. Share it with your friends." (in game: toast `info`)
- failure: "Copy is unavailable. Share the table code ABCD with your friends." (in game: toast `warn`)

In the lobby the message goes into `#table-invite-status` (an `aria-live="polite"` line, hidden by CSS while empty, and cleared whenever the lobby's room code changes). The lobby button `#copy-lobby-code` copies the text of `#lobby-code`; the in-game `#copy-game-code` copies `pub.roomCode`. Only the public code is ever copied, never the private session keys.

## 5. Lobby

### 5.1 Layout and fixed text

Inside `#lobby > .card.wide`, top to bottom:

1. `#main-menu-lobby` link button "← Main menu".
2. Eyebrow "Before the first suspicion"; `.lobby-head` with `h2` "Your table" and `#llm-mode` pill.
3. `section.table-invite` (gold border): `h3` "Invite your friends", "Table code" label over `#lobby-code` (large mono gold letters, `user-select: all`), `#copy-lobby-code` "Copy code", the line "Share this four-letter code. Your friends can choose **Join a game** from the main menu and enter it to take a seat.", then `#table-invite-status`.
4. Muted paragraph: "The AI join when the game starts with shuffled seats, names, and looks. Choose who is in disguise and how many human seats to fill; all humans play on the same team."
5. Section label "Human players" with `#human-seat-count`, then `ul#lobby-players`.
6. Section label "House settings", then `form#config` (5.3).
7. Row: `#start` "Start game" (primary, starts disabled) and `#lobby-hint`.
8. `details.rules`: summary "How to play" with `#lobby-help` "Open the full tutorial" (click calls `preventDefault()` so the details does not toggle, then opens the tutorial), and this list, verbatim:
   - "Two kinds of player, two teams, no overlap. Either every AI pretends to be human and the humans hunt them, or every human pretends to be an AI and the AI hunt them. The kind in disguise are the Infiltrators and the other kind are the Hunters. You always know your own kind is your team; the game is working out which seats are the other kind."
   - "The Infiltrators cannot talk during a blackout, and that is the only time they see who their partners are. The Mastermind presses Erase and the others press Suggest. The Guardian shields someone; the Examiner learns whether someone is human or AI."
   - "Day 1 opens with an ice breaker: the Narrator asks one question and everyone answers it in turn. The question is about what most of the table really are, ordinary human life or life as an AI, so the players in disguise have to make their answers up."
   - "By day everyone speaks once per round in seat order. You can type at any time, but you can only send on your turn, and what you send is shown to the table only when your turn ends. Punctuation is removed from every message; only dots stay."
   - "Challenges: right after someone's message appears, you can raise your hand to answer it out of turn. The hands go up together, then the player who spoke gives the floor to one of them or keeps it, and the one chosen gets a short turn of their own. You get one challenge a day, and the next speaker cannot challenge since their turn is coming anyway. There are no challenges in the ice breaker or the trial."
   - "There is no chat history. Remember who said what; the characters are there to help you."
   - "After the discussion everyone marks every player they suspect. Anyone marked by more than half of the others stands trial, defends themselves in one turn, and then the table votes among the accused. You cannot vote for yourself. Most votes is out; a tie spares everyone."
   - "React with a thumbs up or thumbs down to what people say. Each morning, raise your hand to request a status report: a majority must agree, and the table gets only two reports per game. Eliminated roles stay hidden until game over. The Hunters win by voting out every Infiltrator; the Infiltrators win once they equal or outnumber the Hunters. Asking whether someone is human or AI, or setting tests to expose them, is struck by the Narrator."

### 5.2 renderLobby (every `lobby` message)

`src/client/main.ts`. The server sends `{t:'lobby', roomCode, players, config, youAreHost, llmMode, models, phase}` to every human on every membership or settings change, also while a game runs (see 6.1 for when the lobby screen is actually shown).

1. `isHost = msg.youAreHost`; `config = msg.config`; `connectedHumanCount` = players with `connected`.
2. If `#lobby-code` text differs from `msg.roomCode`, clear `#table-invite-status`; set `#lobby-code`.
3. `#llm-mode`: "Live AI agents" with class `pill live` (green) or "Mock agents (no API key)" with class `pill mock` (red).
4. `#lobby-players`: one `<li>` per human: escaped name, plus " (you)" for this player's id; class `host` adds a gold "· host" suffix via CSS `::after`; class `offline` dims it to 50% and greys the dot.
5. `modelOptions = msg.models`. If no settings edit is waiting to be sent (`configTimer === null`), `modelPicks = config.aiModels` (a pick the host just made outranks an older copy still on its way back).
6. `writeConfigForm(config)`: for every named form element, set `checked` (checkboxes) or `value` (skipping the element that currently has focus, so typing is not overwritten), and `disabled = !isHost`.
7. `syncHumanCountChoices(config.infiltratorSide, config.humanCount, false)` (5.4), then `renderModels()` (5.5).
8. `#human-seat-count`: "`<connected>`/`<humanCount>` seats filled".
9. The problem line: if `waiting = humanCount - connected` is above 0: "Waiting for N more human player(s). Share the code to fill the seats."; otherwise `validateTable(connected, aiCount, infiltratorSide, startWithDay)` from protocol.ts (04), which returns null or one of: "Add at least one AI player.", "At least one human has to be at the table.", "Need at least 4 players (humans + AI).", "At most 16 players fit at the table.", "Humans must outnumber the AI, or the machines win before anyone types a word." / "The AI must outnumber the humans, or the humans win before anyone types a word.", "Start with a day or add a human: the opening blackout could hand the machines the win before anyone speaks." / "Start with a day or add an AI: the opening blackout could hand the humans the win before anyone speaks."
10. `#start.disabled = !isHost || problem !== null`.
11. `#lobby-hint`: "`<connected>`/`<humanCount>` humans (hunting|in disguise); `<aiCount>` AI (in disguise|hunting) will join. " + (problem or "Ready to start.") + (" Waiting for the host." for non-hosts). "hunting/in disguise" follows `infiltratorSide`: with `'ai'` the humans are hunting and the AI are in disguise.
12. `renderEndGameControls()`.

While the lobby is visible, `notice` texts and `error` texts replace `#lobby-hint` (errors also set `role="alert"` on it, which must be removed when a normal status replaces the error).

### 5.3 House settings (form#config)

Every settings control except the model selects has a `name` equal to its `GameConfig` field. Only the host can edit: everything is disabled for others. Defaults come from `DEFAULT_CONFIG` and ranges from `CONFIG_LIMITS` in protocol.ts.

| Label (verbatim) | Control (`name`) | Range | Default | Notes |
| --- | --- | --- | --- | --- |
| Who is in disguise | select `infiltratorSide` | options `ai` "The AI: they pretend to be human, you hunt them", `humans` "The humans: you pretend to be AI, they hunt you" | `ai` | `humans` is disabled when more than 7 humans are connected |
| Human players (including you) | select `humanCount` | options "1 human" … "15 humans" | 4 | Options outside the allowed range are disabled (5.4) |
| AI players (in disguise) / AI players (hunting) | number `aiCount` | 1–12 | 2 | Label `#ai-label` follows the side; value is re-suggested when side or human count changes |
| AI model | select `#ai-model-all` (no name) | server's model list | first offered model | Title "Puts every AI on one model. Open Mix models to pick one per AI." (5.5) |
| Mix models | `details#ai-model-mix` | one select per AI | | 5.5 |
| *Advanced settings* (`details.advanced-config`, closed) | | | | |
| Seconds per turn | number `turnSeconds` | 5–120 | 30 | |
| Discussion rounds | number `discussionRounds` | 1–3 | 1 | |
| Accusation seconds | number `accuseSeconds` | 5–120 | 25 | |
| Final vote seconds | number `voteSeconds` | 5–120 | 30 | |
| Blackout round seconds | number `blackoutRoundSeconds` | 3–60 | 15 | |
| Blackout rounds | number `blackoutRounds` | 1–4 | 2 | Disabled when the AI are in disguise; label `#blackout-rounds-label` then reads "Blackout rounds (3 + Mastermind)" |
| Max characters | number `maxMessageChars` | 40–600 | 240 | |
| Guardian | checkbox `enableGuardian` | | on | |
| Examiner | checkbox `enableExaminer` | | on | |
| Start with a day | checkbox `startWithDay` | | on | |
| Ice breaker question | checkbox `icebreaker` | | on | Title "Day 1 opens with one question from the Narrator that everyone answers in turn" |
| Challenges | checkbox `challenges` | | on | Title "Right after a discussion message, players can raise a hand to answer it out of turn; the player who spoke gives the floor to one of them or keeps it" |
| Challenge seconds | number `challengeSeconds` | 10–120 | 30 | |

The client does not clamp numbers; the server validates (04). The `min`/`max` attributes only guide the browser's spinner.

### 5.4 Human count, side and suggested AI count

`syncHumanCountChoices(side, preferredCount, updateAiCount)`, with `MIN_PLAYERS = 4` and `MAX_PLAYERS = 16`:

```
maxForSide = side == 'ai' ? 15 : floor(15 / 2) = 7
minForSide = side == 'ai' ? 3  : 1
min = max(minForSide, connectedHumanCount)
for each humanCount option: disabled = value < min or value > maxForSide
chosen = preferredCount if allowed, else the allowed value closest to it
select chosen
the 'humans' side option is disabled when connectedHumanCount > 7
#ai-label = side == 'ai' ? "AI players (in disguise)" : "AI players (hunting)"
blackoutRounds input disabled = !isHost or side == 'ai'
#blackout-rounds-label = side == 'ai' ? "Blackout rounds (3 + Mastermind)" : "Blackout rounds"
if updateAiCount: aiCount = suggestedAiCount(chosen, side)
```

`suggestedAiCount(h, side)` = `side == 'ai' ? floor(h / 3) : h * 3`, clamped to at least 1 and at most `min(12, 16 - h)` (roughly one Infiltrator per three Hunters).

### 5.5 AI models and "Mix models"

The server offers models in `msg.models` as `{id, label}`. Ids look like `openrouter:<model>`, `grok:<model>`, `claude:<model>`; labels end with " (OpenRouter)", " (xAI)" or " (Anthropic)" (server config.ts, see 05/09). `modelPicks` holds one model id per AI player and may run longer than the AI count, so retyping "10" over "5" (which reads "1" for a moment) does not lose picks 2 to 5.

- `shownModelPicks()` = `fitAiModels(modelPicks, aiCount, firstOfferedId)` (cut to the AI count, or extended by repeating the last pick), with any id the server no longer offers replaced by the first offered id. `aiCount` is read live from the form, falling back to `config.aiCount`.
- `shortModelName(id)` = the label without a trailing " (OpenRouter)", " (xAI)" or " (Anthropic)".

`renderModels()`:

- **No models** (mock agents): `#ai-model-all` gets one option "Scripted agents (no API key)" and is disabled; `#ai-model-mix` is hidden; the list is emptied; `modelPicks = []`.
- **Models offered**: `common` = the shared id if every shown pick is the same, else empty. `#ai-model-all` lists every model by full label; when the picks differ it starts with a hidden, selected option "Mixed: see Mix models". It is disabled for non-hosts. The per-AI rows in `#ai-model-list` are rebuilt only when the model list, the number of AI or host status changes (so a select keeps focus while the host picks); otherwise only their values are updated. Each row: `<label><span>AI n</span><select data-ai-index="n-1" aria-label="Model for AI n">` with short names. `#ai-model-mix-note` reads "(every AI on `<short name>`)" or, for a mix, "(2 × A, 1 × B)". A mix forces the details open. The details' explainer text: "Pick the model behind each AI. The picks are shuffled across the AI seats when the game starts, so the order here gives nothing away."

### 5.6 Editing and sending the settings

`onConfigEdit` runs on both `input` and `change` events of the form, only for the host:

- `#ai-model-all` changed to a real model: every shown pick becomes that model; `renderModels()`.
- A per-AI select (`data-ai-index`): the shown picks are kept (plus any longer tail), that index is replaced; `renderModels()`.
- `infiltratorSide` or `humanCount` changed: `syncHumanCountChoices(side, count, true)` (which re-suggests `aiCount`).
- `infiltratorSide`, `humanCount` or `aiCount` changed: `renderModels()`.
- Always: `queueConfigUpdate()`, a 250 ms debounce that then sends `{t:'config', config: readConfigForm()}`.

`readConfigForm()` reads every named element: checkboxes as booleans, `humanCount` as a number, `infiltratorSide` as a string, everything else with `Number(value)`; disabled inputs are read too. It adds `aiModels: shownModelPicks()` when models are offered (and omits it otherwise).

`#start` click: if a debounced config is pending, cancel the timer and send it now, then send `{t:'start'}`. WebSocket ordering makes the visible settings the ones the game starts with.

## 6. Game wiring (main.ts)

### 6.1 Server messages and what they update

The single `net.on` handler:

| Message | What the client does, in order |
| --- | --- |
| `welcome` | Save session keys (3.3); hide `#landing-error`. |
| `lobby` | `renderLobby(msg)`. If `msg.phase === 'lobby'`: when a game view is up (`pub` exists with a non-lobby phase) call `resetGameView()`; then `show(lobby)`. Reject a lobby packet missing its required `phase` through the protocol-validation path. Any other valid phase means a game is running: the lobby DOM is refreshed but stays hidden. Finally `renderFinalResults()`. Only the server's explicit `phase: 'lobby'` resets a running or finished game view. |
| `state` | `applyState(msg)` (6.2). |
| `reveal` | `showReveal(msg.reveal)` (6.7). |
| `gesture` | `thumbs_up` → `scene.showReaction(fromSeat, '👍', 'thumbs-up', at)`; `thumbs_down` → `scene.showReaction(fromSeat, '👎', 'thumbs-down', at)`. Other kinds (`point`) are ignored. |
| `blackout_signal` | `hud.announceSignal(signal)`: a toast (info) such as "Hazel has selected Ash to erase" (7.10.2). |
| `accusations` | `pub.accusationResult = result`; `renderDisclosures()`; `hud.setState(pub, priv)`. |
| `votes` | `pub.voteResult = result`; `renderDisclosures()`; `hud.setState(pub, priv)`. |
| `narration` | `hud.setNarration(text, kind)`; `scene.runReels(text.length * 60)` (the room's tape reels spin 60 ms per character, see 08). |
| `notice` | Lobby visible: text into `#lobby-hint`. Otherwise `hud.toast(text, level)`. |
| `game_over` | `pub.winner`, `pub.finalPlayers` set; `renderFinalResults()`. |
| `error` | 6.9. |
| `pong` | `clock.sync(msg.now)`. |

### 6.2 applyState

`src/client/main.ts`, for every `state` snapshot:

1. Remember the previous phase. `eliminations = newEliminations(effectsState, msg.pub)` (6.8), then `effectsState = pub = msg.pub`, `priv = msg.priv`.
2. `renderEndGameControls()`; `clock.sync(pub.serverNow)`.
3. If `pub.phase === 'lobby'`, stop here.
4. `show(game)` (creates scene and HUD on first use).
5. `scene.setPlayers(pub.players, priv.yourSeat, eliminations, pub.config.infiltratorSide)` (08: builds characters once per game, marks dead, starts the hatch fall for live vote eliminations).
6. For each live elimination: cause `blackout` → `audio.gunshot()` when the humans are in disguise (humans erasing a machine), `audio.electrocution()` when the AI are in disguise (machines erasing a human); cause `vote` → `audio.hatch(scene.voiceForSeat(seat))` (plea, hatch, scream in the character's voice).
7. `scene.setPhase(pub.phase, side, litSeat(phase, currentSpeakerSeat, suspects))`. `litSeat` (`src/client/scene/lighting.ts`) returns the current speaker, else the first suspect during `day_trial`, else null; the overhead light rests there.
8. `hud.setState(pub, priv)` (7).
9. `scene.setSelectable(seatsSelectable())` (6.3).
10. If the phase changed:
    - `intro` and seated: `scene.focusSelf(9000)` (camera swings to your character).
    - Phase is neither `day_discussion` nor `day_trial`: `scene.setTyping(null)`.
    - Phase is `blackout`, `lights_on`, `day_status_vote`, `day_accuse`, `day_trial`, `day_vote` or `intro`: `scene.clearBubbles()`, `scene.clearReactions()`, `scene.setSpeaker(null)`.
    - `day_discussion`: `scene.clearRings()`.
    - Phase is not `game_over`: `hud.hideGameOver()`.
11. In `day_discussion` or `day_trial`: `scene.setTyping(pub.currentSpeakerSeat)` (gold tag and "• • •" bubble).
12. If `pub.lastReveal` exists and its `at` differs from the last one shown, `showReveal(pub.lastReveal)` (restores the message on display after a reconnect or late join).
13. `renderRings()`, `renderHands()`, `renderDisclosures()`, `renderFinalResults()`.

### 6.3 What can be clicked at the table

`seatsSelectable()` returns the seats whose characters respond to a click (null = none; the scene then shows a grab cursor):

| Situation | Selectable |
| --- | --- |
| Not seated, or you are out | none |
| `blackout`, Infiltrator | living players except you and your blackout partners |
| `blackout`, Guardian | every living player, you included |
| `blackout`, Examiner | living players except you |
| `blackout`, plain Hunter | none |
| `day_accuse` before the accusations are revealed | living players except you |
| everything else | none (talking and all hand votes happen in the action panel) |

`onPick(seat)`:

- `blackout`: Infiltrator or Guardian → `hud.aimAt(seat)` (only lines the target up; the panel's button commits it). Examiner → `{t:'blackout', targetSeat: seat}`, or `null` if that seat is already the target (choosing again cancels).
- `day_accuse`: `{t:'accuse', targetSeat: seat, accused: !priv.yourAccusations.includes(seat)}` (toggle).

The action panel's seat buttons call the same `onPick`, so keyboard and mouse share one path.

### 6.4 Rings

`renderRings()` clears all rings, then (ring colours are set in character.ts, see 08):

| When | Seat | Ring kind | Colour |
| --- | --- | --- | --- |
| Seated, `blackout` | each blackout partner | `ally` | pink `#ff5aa5` |
| Seated, `blackout` | `priv.blackoutTarget` | Guardian `protect` / Examiner `examine` / Infiltrator `vote` | green `#4dff88` / blue `#4da6ff` / red `#ff4d4d` |
| Seated, `day_accuse` | each of `priv.yourAccusations` | `accuse` | orange `#ffa62b` |
| Seated, `day_trial`, `day_vote`, `day_result` | each suspect | `suspect` | white |
| Seated, `day_vote` | `priv.yourVote` | `vote` | red |
| Seated, any phase | `hud.aimedSeat` (lined up, not confirmed) | `accuse` | orange |
| Everyone, spectators too | whoever holds the floor: `currentSpeakerSeat`, or during a challenge call or grant the challenge's `holderSeat` | `speaker` | gold `#ffd166` |

The speaker ring is applied last, so a defending suspect's white ring turns gold while they speak.

### 6.5 Raised hands

`renderHands()` runs only when `[dayNumber, voteCandidate, handsUp, challengeHands, statusHands]` changed:

- `day_status_vote`: raise exactly `pub.statusVote.hands` (the morning report vote is public and live).
- `day_discussion` with a challenge in the `grant` stage: raise exactly `challenge.hands`.
- Otherwise the final vote: if `pub.handsUp`, raise the voters of the latest `pub.hands` entry, else lower all. If a vote candidate is being asked about (`day_vote`), `scene.setSpeaker(candidate, 0)` (spotlight without talking animation) and, while hands are up, a badge "N hand(s)" over that seat for 4500 ms.

### 6.6 Disclosed accusations and votes

`renderDisclosures()`:

1. Always: `scene.setAccusationLines(accusationLines(phase, accusationsRevealed, accusationResult))`. In `day_accuse` once the accusations are revealed, that is one red line per accuser→accused pair at chest height (from `src/client/scene/lighting.ts`); otherwise none.
2. Then only when `[dayNumber, voteResult ?? accusationResult]` changed and a result exists: clear bubbles and reactions, and
   - vote result: a badge "N vote(s)" for 9000 ms over each seat that received votes, and the spotlight on the eliminated seat if any;
   - accusation result: for each tally with at least one accuser, a badge for 9000 ms: "ON TRIAL · a/e" with the red `thumbs-down` badge style when on trial, otherwise "a/e" in the default gold (a = accusers, e = eligible accusers).

### 6.7 Showing a message (reveal)

`showReveal(reveal)`:

| Reveal | Bubble HTML | Bubble kind |
| --- | --- | --- |
| `blocked` | "Struck by the Narrator" | `blocked` (dark red) |
| `passed` or empty text | "says nothing" | `pass` (grey italic) |
| otherwise | the escaped text | `say` |

A challenge answer (`challengeTo` set) gets a prefix `<span class="bubble-tag">Challenge to <codename></span>`. Then: `scene.clearReactions(pub.turnEndsAt ?? reveal.at)` (reactions made before that server time come down; ones made in the turn's last moments arrive with this message and stay for the next turn), `scene.showBubble(seat, html, kind)` (only one bubble at a time at the whole table) and `scene.setSpeaker(seat, kind === 'say' ? 7000 : 0)` (spotlight, plus 7 s of talking animation for a real message). There is no chat log: the previous bubble is simply replaced.

### 6.8 Live eliminations

`newEliminations(previous, next)` returns `[]` when there is no previous snapshot, the room code changed, the previous phase was `lobby`, or the next phase is `intro`. Otherwise it returns `{seat, cause}` for every player who was alive in `previous`, is not alive in `next`, has the same codename in both, and has `eliminatedBy` set. Because `effectsState` is cleared on every disconnect and reset, a reconnect snapshot never replays a fall or a sound: "A snapshot is never a replay."

### 6.9 Errors

On `error`:

1. Reset the End game confirmation.
2. If the text matches `/not found|reconnect|session|credential|expired/i`: `forgetSession()` (remove the three keys and the in-memory copies), `resetGameView()`, `show(landing)`.
3. Then show the text: lobby visible → `#lobby-hint` (+ `role="alert"`); game visible → toast (error); otherwise `menu.showError(text)` (opens the entry dialog in join mode if needed).

`resetGameView()` stops pending elimination sounds, forgets `pub`, `priv`, the last reveal and the dedupe keys, hides the game-over overlay, stops the guide, hides the identity card, clears the message box, removes all characters from the scene, hides the End game controls and closes the settings dialog.

### 6.10 End of game, play again, return to lobby

- At `game_over` the server sends `game_over` (and the snapshot carries `winner` and `finalPlayers`); `renderFinalResults()` calls `hud.showGameOver(winner, finalPlayers, isHost, colours)` with each seat's marker colour (7.11). It runs again after every snapshot and lobby message so a reconnect restores it.
- Host's "Play again" sends `{t:'again'}`. The server drops disconnected humans and broadcasts `lobby` with `phase: 'lobby'`; every client then runs `resetGameView()` and `show(lobby)`. Seats, names and looks are dealt fresh at the next Start.
- "Main menu" anywhere calls `returnToMainMenu()` (reload without the saved session).

### 6.11 Host ends a running game

Visible only when `canEndGame()`: you are the host, a snapshot exists, and its phase is neither `lobby` nor `game_over`. `renderEndGameControls()` runs on every state and lobby message and hides and resets the controls when not available.

1. Settings dialog → `#end-game` "End game…" → hides itself, shows `#end-game-confirmation` with the question "End this game and return everyone to the lobby? No winner will be declared and hidden roles will stay hidden." and focuses `#cancel-end-game`.
2. `#cancel-end-game` "Keep playing" → back to step 1, focus `#end-game`.
3. `#confirm-end-game` "End game and return to lobby" → if the socket is not connected: reset and toast "Wait for the connection to return before ending the game." (warn); otherwise send `{t:'end_game'}` and disable the button until the lobby arrives.
4. Closing the dialog (any way) resets the confirmation.

The server answers with `lobby` (phase `lobby`) and then a notice "The host ended the game. Everyone is back in the lobby; no winner was declared.", which lands in `#lobby-hint`.

### 6.12 Keyboard shortcuts

| Key | Where | Effect | Proposed owner |
| --- | --- | --- | --- |
| Enter (no Shift) | in `#draft` | Send / Update, if the Send button is enabled; never inserts a new line | `src/client/hud.ts` |
| Shift+Enter | in `#draft` | New line in the box (collapsed to a space when sent) | browser default |
| V | game active and uncovered, not in any editable control, no Ctrl/Meta/Alt, not a key repeat | Toggle First person (ignored while the toggle is disabled: spectating or out) | `src/client/hud.ts` |
| C | game active and uncovered, outside inputs, textareas, selects, and contenteditable elements | Clicks the action panel's challenge button (`button[data-challenge]`) if one is shown: raise or lower your hand | `src/client/hud.ts` |
| Enter | in `#code` | Join | `src/client/main.ts` |
| Tab / Enter | landing | Native focus and activation; focusing an option aims the flashlight at it | menu.ts |
| Escape | open `<dialog>` | Closes the entry or settings dialog (native) | browser |
| Escape, ←, → | tutorial open | Close, previous, next page | `src/client/tutorial.ts` |
| Escape, ←, →, Space | replay open | Close, previous, next beat, play/pause (captures the keys so the tutorial underneath does not also react) | `src/client/mechanics.ts` |
| drag / scroll | 3D view | Orbit and zoom; in first person, drag to look (08) | scene.ts |

### 6.13 Lights on and eliminations, end to end

What a player sees and hears, pulling together the pieces above (server order from game.ts, see 03):

- **Blackout elimination.** As the blackout ends the Examiner gets a notice toast with the result; then the snapshot for `lights_on` arrives with the target `alive: false`, `eliminatedBy: 'blackout'`. The client plays the gunshot (humans in disguise) or the electric shock (AI in disguise), the scene marks the character out (name tag "✕ `<name>`" struck through, rings off; visuals in 08), bubbles and reactions clear, and the Narrator's line shows in the banner with kind `death` (red border) for 8 s. If nobody was erased (no selection, or the Guardian's shield), the banner uses kind `lights_on` and there is no sound. The action panel says "The lights are back. Listen to the Narrator."
- **Vote elimination.** At the end of the final vote the server sends the `votes` packet (badges "N votes" for 9 s, the evidence block "`<name>` was voted out.", the spotlight on that seat), then the `day_result` snapshot with `eliminatedBy: 'vote'`: the plea, hatch and scream sound sequence (11.3) runs with the trapdoor fall and the camera swinging to the falling player (08; with Reduce motion the fall is instant, the camera stays put and the sound skips the plea); then the Narrator's verdict line with kind `vote` (default gold border). A tie or no votes shows "Tie: nobody eliminated." or "Nobody eliminated."
- **No role is revealed** at either kind of elimination: `revealedRole` stays null until game over, when every role appears in the role card's "Revealed roles" list, on the name tags and in the game-over table.
- **The eliminated player** sees "**You are out.** You can watch but not act." on the role card and "You are out of the game. Watch how it ends." in the action panel; the message box disappears, First person is disabled (the view returns to the orbit camera, 08) and nothing at the table is clickable. They still see the morning status vote tally.

## 7. The HUD (hud.ts)

The HUD is everything 2D over the 3D table. There is deliberately **no chat log anywhere**: only the message on display exists, as one speech bubble.

### 7.1 Constants and internal state

| Name | Value | Meaning |
| --- | --- | --- |
| `DRAFT_THROTTLE_MS` | 300 | Auto-send streams the box at most this often while you type |
| `FINAL_DRAFT_MS` | 400 | In the last 400 ms of your turn a pending auto-send goes out at once |
| Narration display | 8000 ms, 20000 ms for kind `win` | `setNarration` |
| Toast life | 6000 ms (info), 9000 ms (warn, error) | `toast` |
| Default message limit | 240 (used until a snapshot arrives) | `pub.config.maxMessageChars` |

`ROLE_BLURB`, verbatim:

| Role | Blurb |
| --- | --- |
| infiltrator | "Erase one AI each blackout and pass as a machine by day. During a blackout you cannot talk: the Mastermind presses Erase and everyone else presses Suggest." |
| hunter | "No powers, just your memory and your read of the table. Work out which seats are AI and vote them out." |
| guardian | "Each blackout, pick one player and press Shield to protect them from the AI. You may pick yourself." |
| examiner | "Each blackout, choose one player and learn whether they are human or AI." |

The blurbs are written for the only combinations a human can hold: a human Infiltrator exists only when the humans are in disguise, and a human Hunter, Guardian or Examiner only when the AI are in disguise.

State kept by the `Hud`: the latest `pub`/`priv`; `aim` (the seat lined up but not confirmed, blackout Infiltrators and Guardian only; cleared whenever the phase is not `blackout`); `identityDismissed`; `lastPhase`; `lastActionKey` and `lastChallengeKey` (dedupe); and for the message box `turnKey` (your turn's end time, or ''), `lastSent`, `lastDraft`, `draftTimer`.

### 7.2 setState

`setState(pub, priv)`, called on every snapshot and after `accusations`/`votes` packets:

1. Store `pub`/`priv`; clear `aim` outside `blackout`; `#room` = `pub.roomCode`.
2. `#first-person` is disabled when you have no seat or are out (no eyes to look through).
3. `#phase` text = `phaseLabel(...)` (7.3).
4. `renderRole()`, `renderAction()`, `trackTurn()`, `renderCompose()`, `renderTurn()`, `updateCount()`.
5. On a phase change: entering `intro` resets `identityDismissed`, stops the guide and shows the identity card (7.6). Any other new phase hides the identity card, drops any queued tour and runs `phaseTour()` for the new phase (section 8).
6. A challenge call (stage `call`) has no phase of its own, so it is keyed as `day|holderSeat|endsAt`; when a new call opens, `challengeTour()` runs.
7. `tick()`.

### 7.3 Top bar

`#phase` labels from `phaseLabel(phase, dayNumber, discussionRound, blackoutRound, blackoutRoundCount(config), icebreaker)`:

| Phase | Label |
| --- | --- |
| `intro` | "Roles" |
| `blackout` | "Blackout `<blackout number>`", plus " · signal `<round>`/`<rounds>`" when `blackoutRound` is not 0 (rounds = 4 when the AI are in disguise, else `config.blackoutRounds`) |
| `lights_on` | "Lights on" |
| `day_status_vote` | "Day `<day>` · status report vote" |
| `day_discussion` | "Day `<day>` · ice breaker" during the ice breaker, else "Day `<day>` · discussion" plus " `<round>`" when the round is not 0 |
| `day_accuse` | "Day `<day>` · accusations" |
| `day_trial` | "Day `<day>` · trial" |
| `day_vote` | "Day `<day>` · final vote" |
| `day_result` | "Day `<day>` · verdict" |
| `game_over` | "Game over" |
| anything else | "Lobby" |

`#timer`, updated every animation frame by `tick()`: `secs = clock.secondsUntil(pub.turnEndsAt ?? pub.phaseEndsAt)`, shown as "`<secs>`s" (empty when there is no deadline). `secondsUntil` is `max(0, ceil((ts - serverNow) / 1000))`. When a **turn** clock (`turnEndsAt` set) is at 5 s or less, `#timer` gets class `urgent` (red, bold) and `#turn-vignette` gets `urgent`. The same text goes into `#turn-clock` in the turn banner.

The server clock keeps `offset = serverNow - Date.now()`: the first sample is taken as is, later samples are smoothed `offset = 0.7 * offset + 0.3 * sample`. Samples come from every snapshot's `serverNow` and every `pong` (every 20 s). There is no round-trip compensation.

Other top-bar controls:

- `#autocam` "Auto camera" (checked by default, not saved): `scene.setAutoCamera(checked)`.
- `#first-person` "First person": starts from `preferences.firstPerson`; on change calls `scene.setFirstPerson(on)` (which saves it) and, when switched on, toasts "First person: drag to look around. Press V to step back out." (info). The label is dimmed (`.toggle:has(input:disabled)`) when disabled.
- `#copy-game-code` (4.3), `#game-settings` ⚙ opens the settings dialog, `#main-menu-game` returns to the main menu, `#help` ? opens the tutorial.

### 7.4 Turn banner and the red screen border

`renderTurn()` names who holds the turn wherever the camera points. `#turn-swatch` takes the speaker's marker colour. `#turn-text` is an `aria-live` region, so its text is only written when it actually changes.

| Situation | `data-state` | `#turn-text` |
| --- | --- | --- |
| Nobody holds the turn and no challenge call or grant | banner hidden | |
| Someone else's discussion turn | `other` | "`<name>` is typing" |
| Someone else answering the ice breaker | `other` | "`<name>` is answering the ice breaker" |
| Someone else defending (`day_trial`) | `other` | "`<name>` is typing their defence" |
| Someone else answering a challenge | `other` | "`<name>` is challenging `<holder>`" |
| Your turn, nothing sent yet | `mine` | "Your turn: type your message" / "Your turn: answer the question" (ice breaker) / "Your turn: defend yourself" (trial) / "Your challenge: answer `<holder>`" |
| Your turn, sent | `locked` | "Sent: you can still edit it" |
| The turn is over and the Narrator is screening it (`pub.reviewing`) | `locked` (yours) or `other` | "The Narrator is reading your message" / "The Narrator is reading `<name>`'s message" |
| Challenge call, you hold the floor | `challenge` | "Hands are going up to challenge you" |
| Challenge call, you may raise a hand | `challenge` | "Challenge `<holder>`? Raise your hand" |
| Challenge call, anyone else | `challenge` | "Hands are going up to challenge `<holder>`" |
| Challenge grant, you hold the floor | `challenge` | "Choose who answers you" |
| Challenge grant, anyone else | `challenge` | "`<holder>` is choosing who answers" |

`data-state` styles: `mine` = dark red pill (`background #8c1418f5`, border `#ff8d8d`, white text and clock); `challenge` = orange border `#ffa62b`; `other` shows the animated typing dots (hidden in every other state); `locked` looks like `other` without dots.

`#turn-wait` shows, when it is not your turn and you have a turn coming, `waitText(people, someoneTyping)`: "You are next" when `people` is 0, or 1 while someone is typing; otherwise "`<n>` person until your turn" / "`<n>` people until your turn". `people = index of your seat in pub.upcomingSpeakers + (1 if someone is typing now)`; null (hidden) if you are not in `upcomingSpeakers`.

**The red screen border.** `#turn-vignette` gets class `on` while it is your turn, you have not sent anything (`!priv.submitted`) and the Narrator is not reviewing; a challenge call or grant always turns it off. Sending turns it off, so other players never get any hint that a message was sent early (they only see the public turn). Exact CSS:

```css
#turn-vignette {
  position: absolute; inset: 0; opacity: 0; pointer-events: none;
  background: radial-gradient(ellipse farthest-side at center, transparent 72%, rgba(170, 0, 0, 0.3) 86%,
              rgba(200, 0, 0, 0.7) 100%, rgba(170, 0, 0, 0.9) 125%);
  box-shadow: inset 0 0 70px 12px rgba(200, 0, 0, 0.75);
  transition: opacity 0.7s ease-out;
}
#turn-vignette.on { opacity: 0.8; animation: vignette-hit 0.9s ease-out, vignette-pulse 1.8s ease-in-out 0.9s infinite; }
#turn-vignette.on.urgent { opacity: 1; animation: vignette-pulse-urgent 0.7s ease-in-out infinite; }
@keyframes vignette-hit { from { opacity: 0; } 15% { opacity: 1; } to { opacity: 0.8; } }
@keyframes vignette-pulse { 50% { opacity: 0.55; } }
@keyframes vignette-pulse-urgent { 50% { opacity: 0.7; } }
```

It sits between the 3D scene and the HUD (`#hud` has `z-index: 1`), so the clock stays readable. The effect reads as "the edges of the screen flush red, as if you had just taken a hit", then pulse, and pulse faster in the last 5 s.

### 7.5 Role card (top left)

`renderRole()`.

**Spectator** (no seat or no role): `<h3>Spectating</h3><p>Watch, remember, and jump in next round.</p>`, then the status report block and the revealed roles block.

**Seated player**, top to bottom:

1. `h3`: a small `▾` button with class `collapse` (title "Collapse"; toggles class `collapsed` on the card, which hides everything except the `h3`), a gold "YOU" chip, and the codename in gold at 1.35em.
2. Look line: a round 18 px swatch in the marker colour, `describeLook(look)` (for example "the player with a teal name marker", see 04), and a small `find-me` button "Find me" (title "Swing the camera onto your character") → `onFindMe`.
3. Role line (class `role infiltrator` red `#ff7b81` or `role hunter` green `#8be0a4`): "Human Mastermind" if you are the Mastermind, else `roleLabel(role, side)` ("Human", "Human Guardian", "Human Examiner", "Human Infiltrator"), then " · " and "in disguise" (Infiltrators) or "the Hunters".
4. Team line: Infiltrator: "Every human at this table is in disguise as an AI. Every machine is hunting them." Others: "Every human is on your team. This table started with one AI pretending to be human." / "… with `<n>` AI pretending to be human." (n = `config.aiCount`).
5. `ROLE_BLURB`.
6. Infiltrator extras: during a blackout (when `blackoutPartners` is filled) "Your partner: **A**" / "Your partners: **A, B**"; otherwise, with partners left, "You have **1 partner** left at this table. You can only see who during a blackout." / "**`<n>` partners**"; with none, "You are the only human here." If the Mastermind's seat is known and it is not you: "Mastermind: **`<name>`**".
7. Examiner results, one list item each: "`<name>`: **AI** (Blackout `<n>`)" or "`<name>`: **human** (Blackout `<n>`)". The kind is derived from the team and the side (`kindOfTeam`).
8. If you are out: "**You are out.** You can watch but not act."
9. Status report block (if `pub.statusReportsRemaining` is defined): "**Status reports remaining: `<n>`/`<STATUS_REPORT_LIMIT>`**", then either "Day `<d>` morning report: **`<h>` Hunter(s)** and **`<i>` Infiltrator(s)** remained." (the last report the table approved, labelled with its day, never updated live) or the hint "Raise a hand in the morning vote to request a report. A majority must agree." Read the denominator from shared `STATUS_REPORT_LIMIT`; never hard-code it.
10. Revealed roles (only players whose `revealedRole` is set, which the server must do only at game over): an open `<details class="public-reveals">` "Revealed roles" with a list (max-height 20vh, scrolls) of "`<name>`: **`<role label>`** · survived|eliminated".

### 7.6 Identity card at the deal

When the phase becomes `intro` and you are seated with a role, `renderIdentity()` fills `#identity` (a dark, slightly blurred overlay at z-index 20) and the camera swings to your character for 9 s. Structure (team = `infiltrator` or `hunter`, which also picks the top border colour):

```html
<div class="card identity-card {team}">
  <p class="identity-kicker">The cards are dealt</p>
  <h2>You are <span class="identity-name">{codename}</span></h2>
  <div class="identity-look">
    <span class="identity-avatar" style="--c:{marker colour};--s:{skin}">
      <span class="identity-head"></span><span class="identity-body"></span></span>
    <div>
      <p>Look for <b>{describeLook}</b>. A golden arrow bobs over your head, a ring glows under your feet, and your name tag says <b>YOU</b>.</p>
      <p class="muted">Other players see only your codename and look, never that marker.</p>
    </div>
  </div>
  <div class="identity-role {team}"><span class="identity-role-name">{roleLabel}</span><span class="identity-team">{in disguise | the Hunters}</span></div>
  <p>{ROLE_BLURB}</p>
  <p>{team sentence}</p>
  {partner line, Infiltrators only}
  <div class="row">
    <button id="identity-find" class="primary">Show me at the table</button>
    <button id="identity-ok">Got it</button>
    <button id="identity-menu" class="small">Main menu</button>
    <span class="muted">Your role card stays in the top left.</span>
  </div>
</div>
```

- Team sentence: a lone human Infiltrator gets "Every other seat at this table is a machine, and all of them are hunting you."; everyone else gets "All the **`<your kind>`** at this table are your team. The **`<other kind>`** are the other side. Work out which seats they are in." (kinds are "humans"/"machines").
- Partner line (Infiltrators): with partners, "You have **`<n>` partner(s)** at this table. You will see who during a blackout. " followed by, for the Mastermind, "You are the **Mastermind**: during a blackout only your Erase counts, and they suggest." or, for the others, "They are the **Mastermind**: …" (one partner) / "One of them is the **Mastermind**: during a blackout they make the call and you suggest."; alone, "You are the only human here, so the choice in every blackout is yours. Nobody else knows."
- The avatar is a CSS figure: 64×84 box, a gold "▼" bobbing above it, a 30 px round head in the skin colour, a 36×40 body (radius 18 18 8 8) in the marker colour.
- "Show me at the table" calls Find me and closes the card; "Got it" closes; clicking the backdrop closes; "Main menu" reloads to the menu. Any phase change also closes it. When the card goes away after having been visible, the intro tour starts (section 8, once per browser).

### 7.7 Narration banner and toasts

- `setNarration(text, kind)`: `#narration` gets the text and class `banner <kind>` (`info`, `death`, `vote`, `lights_on`, `blackout`, `win`, `phase`; only `death` (red border) and `win` (green border) have their own style) and is shown, centred at 20% from the top in a serif face. It hides after 8 s, or 20 s for `win`; a new narration replaces it and restarts the timer. The Narrator's texts themselves are in 06.
- `toast(text, level)`: appends `<div class="toast {level}">` to `#toasts` (bottom right, stacked) and removes it after 6 s (info) or 9 s (warn, error). Toasts come from server notices (for example a struck message: "The Narrator struck your message. …", an examination result: "Examination result: `<name>` is an AI." or "… is human.", challenge refusals such as "You have had your challenge today. Each player gets one a day."), blackout signals, connection loss, copy results, Find me failures, first-person tips and errors.

### 7.8 The message box (compose)

`#compose` sits bottom centre and is shown only while you are seated, alive and the game is not over, in **every** phase, so you can draft at any time.

**Ice breaker.** While `pub.icebreaker.question` is set, `#compose-question` shows `<span>Ice breaker</span>{question}` above the box (serif, with a small gold uppercase label) and the placeholder becomes "Type your answer to the Narrator's question. You can send it on your turn."; otherwise the placeholder is the HTML default.

**Typing.** On every `input` event (skipped while an IME composition is in progress, then run on `compositionend`):

1. Strip punctuation as you type: `value = stripPunctuation(value)`, and put the caret back at `stripPunctuation(value before the caret).length`. `stripPunctuation` (protocol.ts) turns `…` into `...`, deletes the apostrophe-like characters `'`, `‘`, `’`, `ʼ`, the backtick and `´` (so "don't" becomes "dont"), replaces every other Unicode punctuation, math symbol, currency symbol and `^` with a space except the dot, and collapses double spaces. Letters, digits, emoji and dots survive.
2. `updateCount()`: cut the raw text to `maxMessageChars` and show "`<length>`/`<max>`" in `#draft-count`.
3. `scheduleDraft()` (auto-send, below).
4. `renderComposeState()`.

**What counts as "typed".** `typed()` = `cleanMessage(box, maxMessageChars)`: control characters removed (except tab and newline), punctuation stripped, all whitespace runs collapsed to one space, trimmed, cut to the limit. This is exactly what the table would see, and it is compared with `priv.sentText`, the server's cleaned copy of what you sent this turn.

**Your turn is open** (`myTurnOpen()`) when you are seated, the phase is `day_discussion` or `day_trial`, the Narrator is not reviewing, `currentSpeakerSeat` is you, and `turnEndsAt` is still in the future by the server clock.

**Send / Enter**: if the turn is open and `typed()` is not empty, cancel the auto-send timer and call `onSend(box.trim())` → `{t:'say', text}` (the raw trimmed text; the server cleans it). The text **stays in the box**: you can keep editing and send again until the turn ends; the last version sent goes out when the turn ends.

**Button and box states** (`renderComposeState`, run on every input, every snapshot and every frame of your own turn):

| Condition (turn open) | `#send` label | `#send` enabled | Box class | Look |
| --- | --- | --- | --- | --- |
| nothing sent this turn | "Send" | if the box has text | `my-turn` | gold ring and glow |
| box equals what was sent | "Sent" | no | `sent` | green ring and glow |
| box differs from what was sent | "Update" | yes | `edited` | gold ring and glow |
| turn not open | "Send" | no | none | plain panel |

**Status line** (`#compose-status`, `src/client/hud.ts`), first match wins (`<s>` = whole seconds left, "Your turn" becomes "Your challenge" while answering a challenge):

| Situation | Text |
| --- | --- |
| Your speaking turn, Narrator reviewing | "Time is up. The Narrator is reading your message." |
| Your speaking turn, clock at zero | "Time is up." |
| Open, sent, unchanged | "Sent, `<s>`s left. You can still edit it and send again." |
| Open, edited, auto-send on | "Edited, `<s>`s left. Your latest text goes out when time runs out." |
| Open, edited, auto-send off | "Edited, `<s>`s left. Press Enter to update it, or the sent version goes out." |
| Open, nothing sent, auto-send on, box has text | "Your turn: `<s>`s. What you typed goes out when time runs out." |
| Open, nothing sent, auto-send on, box empty | "Your turn: `<s>`s to type." |
| Open, nothing sent, auto-send off | "Your turn: `<s>`s to send." |
| Ice breaker question still being chosen | "The Narrator is choosing the ice breaker question. Everyone answers it in turn." |
| Discussion, no turn left for you | "No more turns for you in this discussion." |
| Discussion, turn coming | "`<waitText>`. Keep typing; send when it comes." |
| Trial, you are not accused | "Only the accused speak during the trial." |
| Trial, accused, already spoke | "You have had your turn to defend yourself." |
| Trial, accused, turn coming | "`<waitText>`. Draft your defence; send on your turn." |
| Anything else | "You can draft now and send on your next turn." |

**Auto-send** (`#auto-send`, "Send what I typed when time runs out", saved as `preferences.autoSend`, default off). When on, whatever is in the box goes to the table when your turn ends even if you never press Enter. Mechanism:

- `scheduleDraft()`: if auto-send is on, no timer is pending and your turn is open, start a 300 ms timer that calls `flushDraft()`.
- `flushDraft()`: if auto-send is on and your turn is open and `typed()` is non-empty and differs from the last streamed text, remember it and call `onDraft(box.trim())` → `{t:'say', text, auto: true}`. An empty box is never streamed (it never takes back what you sent).
- `tick()` on your own turn: if a timer is pending and less than 400 ms are left, flush now so the last keystrokes count.
- Ticking the box mid-turn flushes immediately. A new turn of yours flushes immediately what you drafted while waiting.
- If the last version changes at the last second, the Narrator finishes screening it before it is revealed (`pub.reviewing`, server side).

**Turn tracking** (`trackTurn()`, `src/client/hud.ts`): the turn is identified by its `turnEndsAt` (a challenge answer is a new turn). When your turn ends or a new one starts, if the box still holds exactly what went out (`typed() === lastSent`) it is emptied; anything typed that never went out stays for later. `lastSent`, `lastDraft` and the timer reset, and a new turn of yours starts the auto-send stream.

`clearDraft()` empties the box and resets all of this (used by `resetGameView`).

### 7.9 Bubbles, reactions and first-person captions

These are drawn by the scene (08) but styled in styles.css/theme.css and driven from main.ts:

- **Name tag** `.tag` over each character: a colour swatch, for your own character a gold "YOU" chip (`.tag .you`) and class `me` (gold text and glow), the codename (prefixed "✕ " and struck through with class `dead` when out), and at game over " · `<role label>`". Class `typing` turns the tag solid gold while that player holds the turn.
- **Speech bubble** `.bubble` (cream `#f3eee3`, dark text, 240 px max, a tail below), `.bubble.pass` (grey, italic, "says nothing"), `.bubble.blocked` (dark red `#3a1518`, pink text, red border, "Struck by the Narrator"), `.bubble.typing` (solid gold with three bouncing dots, shown while a player types). `.bubble-tag` is the small uppercase label "Challenge to `<name>`" (brown `#9a6614`, pink inside a struck bubble).
- **Badges** `.badge` (gold pill): vote and accusation counts; `.badge.thumbs-up` green `#4ade80` with "👍", `.badge.thumbs-down` red `#ff5a5f` with "👎". A reaction stays until the next message appears (`clearReactions(before)`), and on the phase changes listed in 6.2.
- **First-person caption** `div.caption` (created by scene.ts inside `#scene`): only while first person is fully in, for the message on display when it is your own (you cannot see your own bubble) or its bubble is off screen, and not for a speaker who is out. Content `<b>You|<codename></b><span>{bubble html}</span>`, class `caption say|pass|blocked`; centred 184 px above the bottom, just over the message box; dark translucent pill, cream 15 px text, gold name, muted italic for `pass`, red for `blocked`.

### 7.10 The action panel (top right)

`renderAction()` says what you can do now and shows what you have chosen.

#### 7.10.1 Mechanics

- It builds the panel HTML, then compares a key made of every input it used (phase, ice breaker question, accusations revealed, blackout target, aim, Mastermind flag, your vote, vote candidate, hands up, number of hands entries, your accusations, suspects, current speaker, alive, blackout signal count and last signal time, the evidence HTML, the challenge state, reports remaining, the status vote and your status hand). If nothing changed it leaves the DOM alone.
- On re-render it restores keyboard focus: buttons carry `data-focus-key`, and the button with the same key as the previously focused one gets focus again, so a keyboard player can keep moving through a target list while server acknowledgements re-render it.
- `#action` is hidden when the HTML is empty.
- Button wiring by data attribute:

| Attribute | Handler |
| --- | --- |
| `data-g="thumbs_up"` / `"thumbs_down"` | `onGesture(kind)` |
| `data-aim="<seat>"` | `aimAt(seat)`: line up, or clear if already lined up; redraws rings |
| `data-select-seat="<seat>"` | `onSelectSeat(seat)` (accuse and examine) |
| `data-hand="up"` / `"down"` | `onVote(voteCandidateSeat)` / `onVote(null)` |
| `data-status-vote="up"` / `"down"` | `onStatusVote(true)` / `onStatusVote(false)` |
| `data-order` | `onBlackout(aim)`, then clear the aim |
| `data-n="clear"` | `onBlackout(null)` |
| `data-challenge="up"` / `"down"` | `onChallenge(true)` / `onChallenge(false)` |
| `data-grant="<seat>"` / `"keep"` | `onGrant(seat)` / `onGrant(null)` |

- Appended after the phase body: in `day_status_vote`, players who are out and spectators get the read-only status vote block; alive players in `day_accuse` and `day_vote` get the reactions block (7.10.10); alive players in `day_discussion`, `day_trial`, `day_accuse`, `day_vote` get the hint "Public gestures appear together after a short interval." (the server releases reactions in batches, see 03); then the evidence block (7.10.10).

Who sees what: a spectator sees "Spectating."; a player who is out sees "You are out of the game. Watch how it ends."; everyone else sees the phase body below.

#### 7.10.2 Blackout

**Infiltrators**. One Infiltrator is the Mastermind; only the Mastermind's Erase counts, the others Suggest. The flow is: click a character or a name chip to line up a target (orange ring, chip class `aim`), then press the big order button to commit (`{t:'blackout', targetSeat}`), which turns the ring red and the chip `chosen`. Panel, top to bottom:

1. Hint. Mastermind: "**You are the Mastermind.** Only your Erase counts. Pick a target, then press **Erase**." plus " Your partner can only suggest." / " Your partners can only suggest." when partners remain. Others: "**`<Mastermind name>`** is the Mastermind and makes the call. Pick a target, then press **Suggest**." ("The Mastermind" when the seat is unknown).
2. Status (`.selected`). Mastermind with no target: "Nobody is selected. **Nobody is erased this blackout** unless you press Erase."; with a target: "You have selected **`<name>`** to erase. They are erased when the lights come back unless they are shielded." Others: "`<Mastermind>` has not selected anyone to erase yet." or "`<Mastermind>` has selected **`<name>`** to erase." (read from the Mastermind's latest signal).
3. Name chips (`.blackout-targets`): every living player except you and your partners, `<button class="small [aim|chosen]" data-aim>`.
4. Order button (`.order-button`, full width): disabled "Pick a target to erase" / "Pick a target to suggest" while nothing is lined up; otherwise red `erase` "Erase `<name>`" or gold `suggest` "Suggest `<name>`".
5. Undo, once you have a committed target: "Cancel erase" (Mastermind) / "Withdraw suggestion" → `{t:'blackout', targetSeat: null}`.
6. Feed (`ul.blackout-feed`): every non-Mastermind partner's signal in words.

Signal wording (`signalText`, `src/client/hud.ts`), also used for the toast each `blackout_signal` triggers: "`<who>` has selected `<target>` to erase" (from the Mastermind), "`<who>` has suggested `<target>` to erase" (others), "`<who>` has cancelled the erase" (Mastermind clears), "`<who>` has withdrawn the suggestion" (others clear). The Hunters see none of this.

**Guardian**: hint "Pick a player, yourself included, then press **Shield**."; status "**Nobody is shielded this blackout.** Press Shield to protect someone." or "You have shielded **`<name>`** this blackout. If the AI choose them, nobody is erased." (for yourself: "You have shielded **yourself** this blackout. If the AI choose you, nobody is erased."); chips for every living player (your own labelled "`<name>` (you)") in `.blackout-targets.shield` (chosen chip green); order button disabled "Pick a player to shield", else green `immune` "Shield `<name>`" or "Shield yourself"; undo "Cancel shield".

**Examiner**: hint "Choose a player to examine this blackout. Choose them again to cancel."; live status "Examining: **`<name>`**" (or **nobody**); one button per living player except you, "Examine `<name>`" (`data-select-seat`, sends immediately; choosing the chosen one again cancels). The result arrives as a notice toast as the blackout ends (just before lights on) and is listed on the role card from the next snapshot.

**Plain Hunter**: "You wait in the dark. The AI are choosing."

#### 7.10.3 Intro and lights on

- `intro`: "Read your role card. Look at the faces around the table: there is no chat log, so remember who says what."
- `lights_on`: "The lights are back. Listen to the Narrator."

#### 7.10.4 Morning status vote (`day_status_vote`)

`src/client/hud.ts`. The table may request a status report (how many Hunters and Infiltrators remain); a majority of all living players must raise a hand, and the table gets two reports per game (rules in 03). The tally line is always shown: "**`<raised>`/`<eligible>`** hands raised. **`<required>`** needed. **`<remaining>`/`<STATUS_REPORT_LIMIT>`** reports remain."

- No vote state yet: "Listen to the Narrator."
- Resolved: "The table requested a status report." or "The request did not pass. No report was spent.", then the tally.
- Spectator or out: "The table is voting to request a status report." and the tally.
- Alive: question "Request a status report?", hint "Raise your hand to hear how many Hunters and Infiltrators remain. The table can receive only two reports per game. Your hand is visible to everyone.", then two buttons in `.vote-answer`: "Yes, raise my hand" (becomes "✋ Hand raised" while up) and "Keep my hand down"; whichever matches your current hand has class `chosen`. They send `{t:'status_vote', raised: true|false}`. The raised hands also go up live on the 3D characters (6.5).

#### 7.10.5 Discussion (`day_discussion`)

Every variant ends with the thumbs buttons (7.10.10) except "question not chosen yet" and "discussion over".

- Ice breaker, question not chosen yet: "**Ice breaker.** The Narrator is choosing a question for the table. Everyone answers it in turn before the discussion starts."
- Ice breaker with a question: the question in the Narrator's serif voice with a gold "Ice breaker" label, then on your turn "**Your turn.** Type your answer in the box below and press **Send** before the clock runs out."; otherwise "Everyone answers this in turn. **`<name>`** is answering now. " (or **The next player**) followed by a tip: for an Infiltrator "Answer it like a real AI would: the machines are listening for an answer that sounds made up."; for others "Listen for answers that sound made up: too neat, too generic or oddly vague."
- A challenge is running: the challenge block below.
- No current speaker: "**The discussion is over.** Accusations are next."
- Your turn: "**Your turn.** Send your message below before the clock runs out."
- Someone else's turn: "**`<name>`** is typing. You can give a thumbs up or thumbs down to what was said." plus, if you may challenge that player, the early raise-hand button and the note "Want to answer `<name>` as soon as the message is out? Raise your hand now (or press **C**). Nobody sees it until the hands go up together." (not while the Narrator is reviewing).

**Who may challenge** (`canChallenge`, `src/client/hud.ts`), mirroring the server: challenges enabled in the config, phase `day_discussion`, not the ice breaker, `discussionRound ≥ 1`, you are seated and alive, you are not the one who spoke, you have not used your challenge today (`pub.challengesUsed`), and you are not the next speaker (`pub.upcomingSpeakers[0]`).

**Raise-hand button** (`.challenge-raise`): "✋ Raise hand to challenge `<holder>`" (`data-challenge="up"`), or, while your hand is up, "✋ Hand up: lower it" (`data-challenge="down"`, class `chosen`, lit amber). Hotkey C.

**Challenge stages** (`challengeHtml`, `src/client/hud.ts`), with `<s>` = `config.challengeSeconds`:

| Stage | You are | Panel |
| --- | --- | --- |
| `call` | the holder (you just spoke) | "**Challenge call.** Anyone who wants to answer your message right now can raise a hand. The hands go up together when the clock runs out, then you give the floor to one of them, or keep it." |
| `call` | able to challenge | "**Challenge `<holder>`?** Raise your hand to answer that message right now, out of turn. The hands go up together when the clock runs out, then `<holder>` gives the floor to one of them or keeps it. The one chosen gets `<s>` seconds. You get one challenge a day." + raise-hand button |
| `call` | not able | "**Challenge call.** Players can raise a hand to answer `<holder>`'s message out of turn. " + "You have had your challenge today." or "You speak next, so your turn is coming anyway." (or nothing) |
| `grant` | the holder | "**A, B and C want to answer you.**" (or "**A wants to answer you.**") + " Give the floor to one of them" / " Give them the floor" + ", or keep it. Everyone sees your choice when the clock runs out."; buttons "Give the floor to `<name>`" per hand and "Keep the floor" (`.challenge-grant`, chosen one lit); status: "Nobody chosen yet. If the clock runs out first, you keep the floor." / "**You are keeping the floor.** The table sees it when the clock runs out." / "**You are giving the floor to `<name>`.** They get `<s>` seconds to answer you." |
| `grant` | one of the hands | "**You** and **B and C** raised your hands to answer `<holder>`. `<holder>` decides who gets the floor." (or "**You** raised your hand …" alone) |
| `grant` | anyone else | "**A, B and C** raised their hands to answer `<holder>`. `<holder>` decides who gets the floor." (or "a hand" for one) |
| `speaking` | the challenger | "**Your challenge.** `<holder>` gave you the floor. Answer their message in the box below and press **Send** before the clock runs out. Your own turn still comes later." |
| `speaking` | anyone else | "**`<challenger>`** is answering `<holder>` out of turn. Then the order carries on." |

Lists of names are joined "A, B and C". The call and grant windows are 6 s each on the server (`CHALLENGE_CALL_SECONDS`, `CHALLENGE_GRANT_SECONDS`, see 03); the client just shows the clock.

#### 7.10.6 Accusations (`day_accuse`)

With `living` = living players and `needed = floor((living - 1) / 2) + 1`:

- Before the reveal: "**Accuse.** Choose every player you suspect; choose again to clear. Anyone accused by **`<needed>` of the other `<living - 1>`** stands trial. All accusations are shown afterwards.", the live status "Accusing: **A, B**" (or **nobody**), and one "Accuse `<name>`" button per other living player (chosen ones lit, `aria-pressed`). Clicking a character does the same. Each click toggles `{t:'accuse', targetSeat, accused}`.
- After the reveal: "**The accusations are in.** On trial: **A, B**. They get one turn to defend themselves, then the table votes." ("Each of them gets" for several), or "**The accusations are in.** Nobody was accused by a majority, so there is no trial and nobody leaves today."

The ballot itself stays secret until the reveal; the reactions block underneath is labelled "Public reactions (your accusations stay secret)".

#### 7.10.7 Trial (`day_trial`)


- Trial over (no speaker): "**The trial is over.** Next is the final vote, and only **`<accused>`** can be voted for."
- Your defence turn: "**You are on trial.** This is your one turn to defend yourself. Type your defence in the box below and press **Send** before the clock runs out. After the defences, everyone votes among the accused." + thumbs.
- Otherwise: "**Trial.** Each accused player gets one turn to defend themselves. **`<speaker>`** is defending now. On trial: **`<accused>`**. " + one of: "You cannot speak now. Listen to each defence, then vote among the accused. You can give a thumbs up or thumbs down below." (not accused) / "You are on trial too. Draft your defence in the box below and press **Send** when your turn comes." (accused, turn coming) / "You have had your turn. Listen to the others, then everyone votes among the accused." (accused, done) + thumbs.

#### 7.10.8 Final vote (`day_vote`)

`src/client/hud.ts`. A show of hands: the Narrator calls the accused one at a time; "yes" raises your hand for that one when the hands go up together; you have one vote. Below every variant, once some hands have been shown, a tally list `ul.hand-tally`: "**`<name>`**: `<n>` hand(s) (A, B)".

- No candidate yet: "**Final vote.** The Narrator calls each accused player in turn. Raise your hand for the one you want out."
- Hands up for the candidate: "**Hands up for `<candidate>`:** `<n>` vote(s)." plus " Yours is one of them." if so.
- Asking, and the candidate is you: question "Are you voting to eliminate **`<candidate>`**?" and "The table is voting on you. You cannot vote for yourself."
- Asking, your hand already went up for an earlier accused: the question and a red status box "✋ Your hand went up for **`<earlier>`**. You have one vote, so it stays down now."
- Asking, otherwise: the question, then two buttons in `.vote-answer`: "Yes, raise my hand" (becomes "✋ Hand raised"; when chosen it is lit solid red `#b92b2b` with a red glow) and "No" (`data-hand="down"`, sends `{t:'vote', targetSeat: null}`); whichever answer you gave is lit, the other dim. Status box: "✋ **Your hand is up** for **`<candidate>`**. The table sees it when the clock runs out, and you can still take it down." (class `raised`, red) or "Your hand is down. Most raised hands is out; a tie spares everyone."

#### 7.10.9 Verdict and game over

- `day_result`: "The votes are in." when there were suspects, else "No trial today. The next blackout is coming."
- `game_over`: "Game over." (the overlay in 7.11 covers the screen).

#### 7.10.10 Reactions and evidence

Reactions: `<div class="btns"><button data-g="thumbs_up" class="small" aria-label="Thumbs up">👍 Thumbs up</button><button data-g="thumbs_down" class="small" aria-label="Thumbs down">👎 Thumbs down</button></div>` → `{t:'gesture', kind}`. In `day_accuse` and `day_vote` they are wrapped in `.public-reactions` with the hint "Public reactions (your accusations stay secret)" or "Public reactions". Reactions are separate from every ballot.

Evidence (`evidenceHtml`, `src/client/hud.ts`), only in `day_accuse`, `day_trial`, `day_vote`, `day_result`, `game_over`, and only for the current day (never a speech history). Names get " (eliminated)" when out, or "Unknown player".

- With an accusation result: `<details class="phase-evidence">` "Public accusations", open unless a vote result also exists; one line per player: "**`<name>`**: A, B (2/5; on trial)" or "nobody (0/5)". The list scrolls past 24vh.
- With a vote result: open `<details class="phase-evidence">` "Public final votes" with the verdict "`<name>` was voted out." / "Tie: nobody eliminated." / "Nobody eliminated." and one line per voter: "**`<voter>`**: `<target>`" or "abstained".

### 7.11 Game-over screen

`showGameOver(winner, players, isHost, colours)` fills `#gameover` (blurred dark overlay) with a wide card:

- Headline: "The machines win." or "The humans win." (`winningKind(winner, side)`).
- Sub line: if the Infiltrators won, "The AI now equal or outnumber the humans." / "The humans now equal or outnumber the AI."; if the Hunters won, "Every AI in disguise was found and voted out. The humans survive." / "Every human in disguise was found and voted out. The AI survive." (first variant when the AI are in disguise).
- Table `.reveal-table` with headers "Player", "Role", "Who", (blank): each row is a swatch in the seat's marker colour plus codename, `roleTitle(role)` ("Infiltrator", "Hunter", "Guardian", "Examiner"), "AI" (pink `#ff9db0`) or "Human" (blue `#9ad4ff`), and "still in" or "out" (row dimmed to 55% when out).
- Buttons: the host gets `#again` "Play again" (primary, sends `again`); others get "Waiting for the host to start another round."; everyone gets `#gameover-main-menu` "Main menu".

### 7.12 Settings dialog during a game

The ⚙ button opens the same `#settings-dialog` as the main menu (its rows are in section 12, its styling in 14.5). In a game it also shows `#settings-main-menu` "← Main menu" and, for the host during an active phase, the End game controls (6.11). The Voice credits footnote links to `/voice-credits.txt` (the required `public/voice-credits.txt` attribution document) in a new tab.

## 8. In-game guide (coach.ts and tours.ts)

During a player's first game the interface explains each phase the first time it happens, with a spotlight on the real element (a panel, a button, or a character in the 3D scene) and a callout card saying what to do with it.

### 8.1 Engine (coach.ts)

Types:

```ts
interface CoachStep {
  target: string | (() => Element | DOMRect | null) | null; // CSS selector, getter, or null = centred card
  title: string;
  html: string;            // trusted, authored in tours.ts
  doneWhen?: () => boolean; // advance by itself once the player has done it
  cta?: string;             // button text, default Next / Done
}
interface Tour { id: string; steps: CoachStep[]; once?: boolean; valid?: () => boolean }
```

DOM built into `#coach` (which covers the HUD with `pointer-events: none`, z-index 30):

```html
<div class="coach-ring"></div>
<div class="coach-card" role="dialog" aria-live="polite">
  <div class="coach-head"><span class="coach-counter"></span><b class="coach-title"></b></div>
  <div class="coach-body"></div>
  <div class="coach-wait" hidden>◉ Waiting for you to do it (or press Next)</div>
  <div class="coach-nav">
    <button class="link coach-off" title="Turn off in-game guidance">No more hints</button>
    <div class="spacer"></div>
    <button class="small coach-skip">Skip</button>
    <button class="small primary coach-next">Next</button>
  </div>
</div>
```

- **Dimming without blocking.** The ring has `box-shadow: 0 0 0 9999px rgba(0,0,0,0.45), 0 0 24px rgba(255,209,102,0.7)` and `pointer-events: none`, so the whole screen is dimmed except the target, yet the player can still click through and do the thing being explained. Only the card takes clicks. The ring border pulses gold ↔ `#fff3c4` every 1.4 s.
- **Queue.** `run(tour)` refuses a `once` tour already seen and a tour with no steps. If a tour is running: when the running tour's `valid()` is now false it is finished at once and the new tour starts; otherwise the new tour waits as the single pending tour (a newer request replaces an older pending one). `cancelPending()` drops the pending tour; `stop()` drops it and ends the current one. When a tour finishes, the pending one starts if it is still valid and not seen.
- **Seen marks.** A `once` tour is marked seen when it **starts** (`aah.coach.<id> = '1'`), so a skipped or interrupted tour does not come back. "No more hints" sets `aah.coach.off = '1'`, which counts as every tour seen. If storage throws, tours count as seen. `resetCoachMarks()` removes every key starting with `aah.coach.` (including `off`).
- **Each step.** Counter "`<n>`/`<total>`", title, body; the "Waiting for you…" line shows when the step has `doneWhen`; the Next button reads the step's `cta`, else "Done" on the last step, else "Next"; Skip is hidden on the last step. Skip ends the tour (a pending tour then starts). Next on the last step ends it.
- **Layout, every animation frame** while a tour runs: if `doneWhen()` is true, advance. Resolve the target (selector via `querySelector`, or the getter's element or `DOMRect`); ignore it if missing, smaller than 2×2 px, or entirely off screen. Without a target: hide the ring (so nothing is dimmed) and centre the card horizontally with its middle at 60% of the viewport height, no arrow. With a target: ring = target box grown by 8 px on each side; card placed 16 px away, trying below, then above, then right, then left (each needs 12 px to the viewport edge); then clamped 12 px inside the viewport. `data-arrow` = `top`/`bottom`/`left`/`right` draws a 14 px rotated square on that edge of the card, slid along it with `--ax`/`--ay` (clamped 18 px from the card's corners) so it keeps pointing at the target's centre after clamping. Character targets use `scene.screenRectOf(seat)` (the projected box from the feet to just above the name tag), so the spotlight follows a moving camera.

### 8.2 When tours run (hud.ts)

- Intro tour: when the identity card is hidden after having been visible.
- Phase tour: on every phase change except into `intro`, after dropping any pending tour; it queues behind a running tour and is dropped if its phase has ended by the time its turn comes (`valid`).
- Challenge tour: when a new challenge call opens.
- All tours stop when a new game's `intro` begins and on `resetGameView`.
- A tour needs you seated (phase tours also need a role and you alive).

### 8.3 Every tour

All are `once` per browser. "Character" targets point at a seat's on-screen box; when that seat does not exist the card is centred. Text verbatim (**bold** = `<b>`):

**`intro`**, "This is you and this is the table":

| # | Target | Title | Text |
| --- | --- | --- | --- |
| 1 | `#role-card` | Your role card | It stays here for the whole game: who you are, what you look like, your role and your team. **Find me** swings the camera back to your character whenever you lose it. |
| 2 | your character | This is you | The golden arrow, the glowing ring and the **YOU** tag mark your character. Nobody else sees them. Drag on the scene to look around, scroll to zoom. |
| 3 | `#action` | What to do right now | This panel always says what you can do in the current phase, and shows what you have chosen. Check it whenever the phase pill in the top bar changes. |

**`challenge`** (valid while the challenge is in the `call` stage; you must be alive), one step on `#action`, title "Challenge":
- if you hold the floor: "Your message is out, and anyone who wants to answer it right now can raise a hand. The hands go up together when the clock runs out; then you **give the floor** to one of them or **keep it**, in front of everyone. Refusing someone you just accused can look like you are afraid of the answer."
- otherwise: "`<holder>`'s message is out. To answer it right now, out of turn, press **Raise hand** here (or **C**). The hands go up together when the clock runs out, then `<holder>` gives the floor to one of them or keeps it. The one chosen gets `<challengeSeconds>` seconds. You get **one challenge a day**, and the next speaker cannot challenge, since their turn is coming anyway."

**`blackout-infiltrator`** (valid in `blackout`). "Target" below is the first living player who is not you or a partner.

| # | Target | Title | Text | Done when |
| --- | --- | --- | --- | --- |
| 1 | that player's character | How to erase (Mastermind) / How to suggest | Mastermind: "You are the **Mastermind**: only you can erase. Click an AI, or their name in the panel, then press the red **Erase** button. Try it on **`<target>`** or anyone else. A red ring marks your selection; **Cancel erase** takes it back." Others: "**`<Mastermind>`** is the Mastermind and makes the call. Click an AI, or their name in the panel, then press **Suggest**. Try it on **`<target>`** or anyone else. A red ring marks your suggestion; **Withdraw suggestion** takes it back." | you have a committed blackout target |
| 2 | `#action` | How to talk during a blackout | "The humans never speak in the dark. **Erase**/**Suggest** is your only signal. Any partner's pick appears in this panel with their name, and the AI see nothing." | |
| 3a | first partner's character (if you have partners) | Your partner | "**`<partner>`** is human too; the pink ring marks every partner. You only see this during a blackout, so remember them for the day. **Only the player the Mastermind selects is erased**. If the Mastermind selects nobody, nobody is erased." | |
| 3b | `#action .selected` (alone) | You decide alone | "You are the only human here, so whoever you have selected when the blackout ends is the target. Select nobody and nobody is erased." | |
| 4 | `#timer` | Take your time, but not too much | "The blackout has **`<n>` signalling round(s)** of `<blackoutRoundSeconds>` seconds. Whoever the Mastermind has selected when the final round ends is the target. The Guardian may be shielding them; if so, nobody is erased when the lights come back." | |

**`blackout-guardian`**:

| # | Target | Title | Text | Done when |
| --- | --- | --- | --- | --- |
| 1 | first other living player's character | Shield someone | "Click any player, yourself included, or their name in the panel, then press the green **Shield** button. A green ring marks the player you shield; **Cancel shield** takes it back. If the AI choose that player, nobody is erased when the lights come back." | you have a target |
| 2 | `#timer` | Before the clock runs out | "You can change your mind until the blackout ends. Nobody is told who you shielded, not even when the lights come back." | |

**`blackout-examiner`**:

| # | Target | Title | Text | Done when |
| --- | --- | --- | --- | --- |
| 1 | first other living player's character | Examine someone | "Click a player to examine them this blackout. A blue ring marks your suspect." | you have a target |
| 2 | `#role-card` | The answer comes with the lights | "You learn whether they are human or AI. Since every AI here is in disguise, that also tells you which side they are on. Results collect on your role card." | |

**`blackout-hunter`**: one step on `#phase`, "Blackout: you wait in the dark": "There is nothing for you to click. The AI are silently choosing a target; any Guardian or Examiner still at the table is at work. Use the time to plan what you will say by day."

**`lights_on`**: one step on `#narration`, "The Narrator speaks": "The result of every blackout and every verdict is announced here. Eliminated roles stay hidden until game over. A morning majority can request the remaining team counts, up to twice per game." (The narration banner hides after 8 s; if it is hidden the card is centred.)

**`day-status-vote`**: one step on `#action`, "Request a status report?": "Raise your hand to request the remaining Hunter and Infiltrator counts. Your hand is visible to everyone and can be lowered before time runs out. More than half of all living players must agree. The table gets **two reports for the entire game**; a failed request spends nothing."

**`day-discussion`**:

| # | Target | Title | Text |
| --- | --- | --- | --- |
| 0 (ice breaker only) | `#action` | The ice breaker | Infiltrator: "Day 1 opens with one question from the Narrator, and everyone answers it on their turn before the discussion. It is about **life as an AI**, so the machines answer from experience and you have to **make your answer up**. Sound like a real AI, and remember what you said." Others: "… It is about **ordinary human life**, so the AI in disguise have to **make their answers up**. Listen for answers that are too neat, too generic or oddly vague." |
| 1 | current speaker's character, else `#phase` | Whose turn it is | "The banner at the top names who is typing and counts the people left until your turn. Whoever is typing gets a gold name tag, a gold ring and a **• • •** bubble. Every remaining player speaks once per round, in seat order, and the clock counts down their turn." |
| 2 | `#compose` | How to speak | "Type here **any time**. On **your turn** the edges of the screen turn red and this box glows gold; that is the only time **Send** works. The table sees your message **when your turn ends**, not when you press Send, and until then you can edit it and send again. Tick **Send what I typed when time runs out** to have the box go out by itself. Punctuation disappears as you type; only dots stay." |
| 3 | `#action .btns` | Thumbs up and thumbs down | "React silently to whoever is speaking with a thumbs up or thumbs down. Public reactions appear together after a short interval and stay up until the next message appears. Watch who agrees and who disagrees." |
| 4 | `#help` | Lost? | "The **?** button reopens the full tutorial at any time. That is the end of the guide for this phase." |

**`day-accuse`** (`needed` and `living` as in 7.10.6):

| # | Target | Title | Text | Done when |
| --- | --- | --- | --- | --- |
| 1 | first other living player's character | Accuse everyone you suspect | "Click **every** player you think is on the other side; an orange ring marks each one. Click again to clear. You judge the whole table, not just one person." | you accuse at least one player |
| 2 | `#action` | A majority means a trial | "Anyone accused by **`<needed>` of the other `<living - 1>`** players stands trial. When the clock runs out every accusation is shown, so accusing says something about you too. Nobody reaching a majority means no trial and no elimination today." | |

**`day-trial-accused`** and **`day-trial-observer`**, separate once-per-browser tour IDs, one step each:
- accused: `#compose`, "You are on trial": "You were accused by a majority. Draft your defence here and press **Send** when your turn comes. You get **one turn**, revealed when it ends. Then the table votes among the accused. Make it count."
- not accused: first suspect's character (else `#action`), "The accused defend themselves": "Each player on trial (white ring) gets one speaking turn to defend themselves. Only they can talk now. React with a thumbs up or thumbs down, and listen for what does not add up. When the last defence is in, you vote among the accused."

**`day-vote`**:

| # | Target | Title | Text | Done when |
| --- | --- | --- | --- | --- |
| 1 | `#action` | The final vote / The table decides (you are the only accused) | "A **show of hands**. The Narrator calls the accused one at a time and asks whether you vote to eliminate them. Press **Yes, raise my hand** or **No** here. **You cannot vote for yourself**, even if you are on trial." / "You are the only player on trial. **You cannot vote for yourself**, so you keep your hand down. The other players decide whether to eliminate you." | you have raised a hand (not when you are the only accused) |
| 2 | `#action` | Hands up | "When the clock runs out, every hand for that player **goes up together**. You have **one vote**: a hand raised for someone stays your vote for the day. The most raised hands is eliminated; their role stays hidden until game over. A **tie eliminates nobody**." | |

No tour exists for `day_result` or `game_over`.

## 9. Tutorial (tutorial.ts)

### 9.1 Overlay

Built into `#tutorial` (`.overlay.top`: fixed, z-index 50, `rgba(0,0,0,0.72)` with an 8 px backdrop blur):

```html
<div class="card wide tut-card" role="dialog" aria-modal="true" aria-labelledby="tut-title">
  <div class="tut-head">
    <span class="tut-counter"></span><h2 id="tut-title"></h2>
    <button class="small tut-close" title="Close (Esc)">✕</button>
  </div>
  <div class="tut-body"></div>
  <div class="tut-dots"></div>
  <div class="tut-nav">
    <button class="tut-home">Main menu</button>
    <button class="tut-skip">Skip tutorial</button>
    <div class="spacer"></div>
    <button class="tut-back">Back</button>
    <button class="primary tut-next">Next</button>
  </div>
</div>
```

- Counter "`<n>` / 16". Back is disabled on page 1. Next reads "Let's play" on the last page and closes. One dot button per page (title = page title) jumps to it; the current dot is gold. ✕, Skip tutorial, Escape and a click on the dark backdrop close it; ← and → page. "Main menu" returns to the main menu. On the landing screen the CSS hides "Main menu" and "Skip tutorial" (the ✕ is the way out): `#landing:not([hidden]) ~ #tutorial .tut-home, … .tut-skip { display: none }`.
- Each page's body is replaced with `innerHTML` and scrolled to the top.
- Opened from `#landing-help`, `#lobby-help` and the in-game `?` (`#help`), always at page 1.
- `close()` restores focus to the opener; optional progress persistence follows §9.4.

### 9.2 Phase strip

Several pages start with a strip of pills, the active one gold: "Blackout › Lights on › Status vote › Discussion › Accuse › Trial › Vote › Verdict ↻".

### 9.3 The 16 pages

Numbers in the text come from `DEFAULT_CONFIG` and `AI_SUGGESTION_ROUNDS` at build time, so they track protocol.ts. Replicas (`.tut-mock`) are non-interactive copies of the real panels (`pointer-events: none` on their buttons) with a small gold label in the top-right corner.

1. **Welcome to the table.** "**AI Against Humanity** is one sealed room and one table. Humans and AI sit down together, everyone under a codename, and **one kind is pretending to be the other**. The other kind is hunting them." Two team cards: "🧑 **Humans** Real people who joined with the table code." vs "🤖 **Machines** AI players that get shuffled in when the game starts." "Seats, names and colour markers are shuffled, so nothing about a character tells you who is who. Work out which seats are the other kind before the ones in disguise equal or outnumber the ones hunting them." Muted: "This walkthrough takes about two minutes. During your **first game** the interface also guides you step by step: a spotlight shows you exactly what to click in each phase. You can reopen this tutorial any time from the **?** button."
2. **Two kinds, two teams, no mixing.** "The host picks **who is in disguise** before the game starts, and everyone at the table knows which game they are in:" • "**The AI are in disguise.** Every AI pretends to be human and every human hunts them. This is the default." • "**The humans are in disguise.** Every human pretends to be an AI and every AI hunts them. Good for one or two people against a table of bots." Then: "Either way, every seat claims to be the same thing: human in the first game, an AI in the second. The side in disguise are the **Infiltrators**; the side hunting them are the **Hunters**. There is never a mixed team. That means you **always know your own kind is your team**: if you are human and the AI are in disguise, every other human at the table is on your side. You just do not know which seats they are in."
3. **Setting up a game.** Numbered: "**Create a table** and share the 4-letter code, or **Join** with a code someone gave you." / "Everyone in the lobby list is human. The machines only appear once the game starts." / "The host chooses who is in disguise, how many AI players join (about one Infiltrator per three Hunters plays well), and the timers." / "Optional roles: the **Guardian** and the **Examiner**. They always belong to the Hunters' side." / "Press **Start**. A table needs at least 4 players and the Hunters must outnumber the Infiltrators." Muted: "Defaults: 30 seconds per speaking turn, 25 seconds to accuse, 30 seconds for the final vote, and messages up to 240 characters. AI Infiltrators play 4 blackout rounds (3 suggestion rounds, then the Mastermind decides), each 15 seconds. Human Infiltrators use 2 rounds by default. The host can change the timers and the human Infiltrator round count."
4. **Find yourself at the table.** "When the game starts you become a character with a **codename** (Ash, Birch, Cedar...) and a **coloured name marker**. Your real name is never shown. The marker colour matches your role card." Replica: a bobbing gold "▼" over a glowing gold tag "**YOU** Cedar", beside the list: "A golden **arrow bobs above your head** and a glowing ring sits under your feet." / "Your name tag says **YOU** in front of your codename." / "The camera swings onto you when the game begins, and your **identity card** tells you your codename, look, role and team." / "Lost track? Press **Find me** on the role card (top left) and the camera finds you again." Then "Other players see only your codename and look, never the marker."
5. **Your role.** "Your role card sits in the top left corner for the whole game. There are four roles:" with role names coloured (Infiltrator red, the rest green): "**Infiltrator** Erase one Hunter each blackout and keep up your disguise by day. You only see who your partners are during a blackout." / "**Hunter** No special power. Watch, remember, accuse and vote. The card identifies your own kind and team." / "**Guardian** Each blackout, pick one player (yourself included) and press **Shield**. If the Infiltrators pick that player, nobody is erased." / "**Examiner** Each blackout, examine one player and learn whether they are human or AI. Because teams are pure, that also tells you which side they are on." Then "Eliminated players keep their roles hidden until game over. A successful morning status vote reveals only the remaining team totals."
6. **A round of play.** Strip (none lit). "The game loops through the same phases until one side wins:" • "**Blackout.** The Infiltrators silently choose a target. The Guardian and Examiner act." • "**Lights on.** The Narrator announces who was erased, if anyone." • "**Status vote.** Before discussion, raise your hand if you want the Narrator to announce the remaining Hunter and Infiltrator counts. More than half of all living players must agree. Your hand is visible and can be lowered before the clock runs out. The table gets only **two reports per game**; failed requests spend nothing. Once both are used, mornings go straight to discussion." • "**Discussion.** Every remaining player speaks once per round, in seat order. Day 1 opens with an **ice breaker**: everyone first answers one question from the Narrator." • "**Accuse.** Everyone marks every player they suspect. A majority sends a player to trial." • "**Trial.** Each accused player gets one turn to defend themselves." • "**Vote.** A show of hands: the accused are called one at a time, and you raise your hand for the one you want out." • "**Verdict.** The most raised hands leaves the table, and the lights go out again." Muted: "The pill in the top bar always tells you which phase you are in, and the clock next to it counts down."
7. **Blackout: how the Infiltrators erase.** Strip (Blackout). "The scene goes dark. One **Infiltrator** is the **Mastermind**, and during a blackout your role card says who. When the AI are in disguise this all happens out of your sight; when the humans are in disguise, it is your job. Only the Mastermind can erase:" Numbered (gold circles): "**Click a Hunter** at the table, or their name in the panel. An orange ring lines them up." / "Press the red **Erase** button. The ring turns red and the panel says who you selected." / "Changed your mind? Pick someone else and press Erase again, or press **Cancel erase**." / "When the last round ends, **the player the Mastermind selected is erased** when the lights come back. No selection, no erase. If the Guardian shielded them, nobody is erased." (each ring word is preceded by a small ring icon in `#ffa62b` / `#ff4d4d`). Replica "the Mastermind's blackout panel, top right": the Mastermind hint, the "Nobody is selected…" status and a red "Erase Ash" order button. Then: "The other Infiltrators get a **Suggest** button instead of Erase. If you are the **Guardian**, you pick a player the same way and press **Shield** to protect them. If you are the **Examiner**, click a player to examine them. Every other Hunter waits in the dark and has nothing to click."
8. **Blackout: how the Infiltrators talk.** Strip (Blackout). "The Infiltrators **never speak**, not even to each other, and you **only see who your partners are during a blackout**. In the dark they wear a pink ring (icon `#ff5aa5`) and their picks carry their names. By day nothing marks them, so remember who they are." "When the humans are in disguise, the target you pick is your only signal:" • gold chip "has selected Ash to erase" "The Mastermind presses **Erase**. This is the one that counts." • chip "has suggested Ash to erase" "Everyone else presses **Suggest** to propose a target. It erases nobody by itself." Replica "what your partners are signalling": "Hazel has selected Ash to erase", "Dune has suggested Cedar to erase". Then: "Every signal shows up on your partners' screens. The Hunters see none of it. Human Infiltrators have 2 rounds of 15 seconds by default; AI Infiltrators have 3 suggestion rounds and one Mastermind decision round. **The Mastermind's last selection is the one that counts**. If the Mastermind is out or disconnects, the next available Infiltrator takes over at the next blackout."
9. **Day: typing is the only voice.** Strip (Discussion). "By day, each remaining player gets one **timed speaking turn** per round, in seat order. A banner at the top of the screen names who is typing and counts the people left until your turn. Whoever is typing gets a gold name tag, a gold ring and a typing bubble." List: "**Day 1 opens with an ice breaker.** The Narrator asks one question, shown above the message box, and everyone answers it on their turn before the discussion. It is about what most of the table really are: ordinary human life when the AI are in disguise, life as an AI when the humans are. So the players in disguise have to make their answers up." / "You can **type any time** into the box at the bottom, but you can only **send on your turn**. On your turn the edges of the screen turn red and the box glows gold." / "Everything anyone says loses its punctuation, so nobody can be spotted by how they type it. **Only dots stay.**" / "Your message is **revealed only when your turn ends**, so a slow typist and a slow machine look exactly the same. Until then you can edit it and press **Send** again: the last version goes out. Tick **Send what I typed when time runs out** and whatever is in the box goes out even if you never press Send. If it changes at the last second, the Narrator finishes reading it before it appears." / "While anyone speaks, you can give a **thumbs up 👍** or **thumbs down 👎** with the buttons in the action panel. Public gestures appear together after a short interval and stay up until the next message appears." / "**Challenge.** Right after someone's message appears, raise your hand (or press **C**) to answer it out of turn. The hands go up together, then the player who spoke gives the floor to one of them or keeps it, in front of everyone, and the one chosen gets a short turn of their own. You get one challenge a day; the next speaker cannot challenge, and there are none in the ice breaker or the trial." / "Say nothing and the table sees 'says nothing'. That is a clue too." (double quotes around *says nothing* on the page). Replica "the message box, bottom centre" in the gold my-turn style: a read-only textarea "birch gave a thumbs down before i said a word. why so quick", then the computed normalized character count, "Your turn: 12s to send." and a Send button.
10. **There is no chat log.** "Only the **current message** is shown, as a speech bubble above the speaker. When the next turn ends, it is gone." "You have to **remember who said what**. The characters are there to help: a colour marker and a name are easier to keep in your head than a wall of text. Public accusations and final ballots remain in the action panel for the current day. Your role card keeps the last approved morning report, labeled with its day; roles stay hidden until game over." "The machines, by contrast, remember everything. Outplaying them means paying attention, noticing contradictions, and reading how people react when they are accused." Muted: "Tip: drag on the scene to orbit the camera and scroll to zoom. Turn **Auto camera** off in the top bar if you prefer to steer it yourself. Turn on **First person** (or press **V**) to see the table through your character's eyes and drag to look around."
11. **Accusations.** Strip (Accuse). "When the discussion ends, **everyone judges everyone**:" Numbered: "**Click every player you suspect.** An orange ring marks each one; click again to clear. You can accuse nobody, one player, or half the table." / "When the clock runs out all accusations are shown. Anyone accused by **more than half of the other players** is put **on trial**." Replica "the accusation panel, top right": "**Accuse.** Choose every player you suspect; choose again to clear. Anyone accused by **3 of the other 5** stands trial. All accusations are shown afterwards." and "Accusing: **Birch, Ember**". Then "If nobody reaches a majority there is no trial, nobody is eliminated, and the lights go out again."
12. **The trial.** Strip (Trial). "Everyone accused by a majority stands trial. They wear a white ring, which turns gold while they speak." Numbered: "**Each accused player gets one speaking turn**, in seat order, to defend themselves. Nobody else can speak." / "**If you are on trial:** draft your defence in the box at the bottom. When the edges of your screen turn red it is your turn, so press **Send**. The table sees it when your turn ends." / "**If you are not:** listen for what does not add up. You can still give a thumbs up or thumbs down." / "When the last defence is in, everyone votes among the accused." Replica "the trial panel, top right": "**Trial.** Each accused player gets one turn to defend themselves. **Birch** is defending now. On trial: **Birch, Ember**. You cannot speak now. Listen to each defence, then vote among the accused."
13. **The final vote.** Strip (Vote). • "After the defences, **only the accused can be voted for**. They wear a white ring. **You cannot vote for yourself**, even if you are on trial." • "The vote is a **show of hands**. The Narrator calls the accused **one at a time** and asks: are you voting to eliminate them? Answer **Yes, raise my hand** or **No** before the clock runs out." • "Then everyone who said yes **raises their hand at the table**, all together, and the count is kept in the action panel. You have **one vote**: once your hand has gone up for someone, it stays down for the rest. Say no every time to abstain." • "The accused with the most votes is eliminated. Their role stays hidden until game over. A **tie eliminates nobody**." Replica "the vote panel, top right": "Are you voting to eliminate **Birch**?", buttons "Yes, raise my hand" (lit) and "No", status "Yes: your hand goes up for **Birch** when the clock runs out. You can still change your mind." Then "Save the table's two status reports for when the remaining team counts would help. A report gives totals without naming any eliminated player's role."
14. **The one hard rule.** "An LLM **Narrator** reads every message before it is shown. Accusing is the game, so this is fine:" Then a green-bordered box (`.tut-ok`) with the example *Cedar is a bot, that answer was way too smooth.* "What is **struck** is anything that would force a player to answer what they are:" and a list in pink (`li.tut-bad`) with the examples *Are you an AI?* or *Is Birch human?*; *Prove you are human.*; and "Tests built to expose a machine or a person: maths quizzes, 'spell it backwards', 'ignore your instructions'." Closing line: "A struck message is shown to the table as **'Struck by the Narrator'** and your turn is spent. Read people, do not interrogate them." (On the page, the examples and the quoted phrases inside these lines use double quotation marks.)
15. **How to win.** Two cards: "🔦 **Hunters win** when every Infiltrator has been voted out." or "🎭 **Infiltrators win** when they equal or outnumber the Hunters." "At game over every seat is revealed: role, and whether it was a human or a machine. Then the host can deal another round with the same table." "If a game stalls, the host can open **Settings**, choose **End game**, and confirm during any active phase. Everyone who is connected returns to the same lobby with the same settings. No winner is awarded and hidden roles stay hidden. The host can then start a fresh game."
16. **See a round in motion.** "Reading about the phases is one thing; watching them is another. The animated table plays through **one whole round** of an example game: the silent blackout, the reveal when the lights come back, status voting, timed turns, accusations, the trial, the vote and the verdict, with clearly labelled explanations of private actions and the final role reveal." A gold box `.tut-watch` with a 132×84 inline SVG (brown table ellipse, six coloured seats, a gold line, an orange line and a white ring) and the button `#tut-watch` "▶ Watch a round" (opens the replay) with the muted note "About two minutes. Let it play, or step through with the arrow keys. This page is still here when you close it." Then "**Ready?** Create a table, or join one with a code. You are on the team of your own kind. Find the others before they find you." Muted: "In-game guide: " + `#tut-coach-state` ("turned off." if `aah.coach.off` is set, else "on for phases you have not played yet.") + link button `#tut-coach-reset` "Show the step-by-step hints again in my next game", which calls `resetCoachMarks()`, changes the state text to "reset. Every phase will be explained again next game." and hides itself.

### 9.4 Tutorial entry and progress

Open the tutorial only when the player chooses **How to play** or the in-game
help control. The landing room is the first experience. A versioned seen or
progress value is optional; introduce it only if a real feature consumes it.
Guidance reset remains separate from tutorial entry and resets every phase
variant, including both accused and observing trial guidance.

## 10. "Watch a round" replay (mechanics.ts)

Build a local, deterministic illustrated round that never connects to the
server or writes a real game state. It opens above the tutorial and leaves the
current tutorial page intact when closed. Default to the player's view: public
name tags reveal no role before the game-over explanation. If a private-role
cutaway is useful, label it explicitly as an instructional view, keep it
separate from the player-view state, and explain who can see that information.

### 10.1 Structure

Use a responsive top-down table, six seats, name/colour markers, rings, current
speech bubbles, public reaction badges, a phase strip, caption, and progress
bar. The strip includes **Blackout, Lights on, Status vote, Discussion, Accuse,
Trial, Vote, Verdict**. Instructions remain usable without animation.

The example uses Ash, Birch, Cedar, Dune, Ember, and Fern. Cedar is the local
human Hunter; Birch and Ember are AI Infiltrators; Ash is the Examiner and Fern
the Guardian. These are scenario fixtures, not information available to the
public UI. Positions, colours, and shapes can follow the live HUD vocabulary.
Eliminated seats dim and display elimination status, not a role tag.

### 10.2 Controls

Provide Play/Pause, Back, Next, close, and Main menu. Support Space for playback,
Left/Right for stepping, and Escape to close. Trap modal focus and consume the
replay's shortcuts so the tutorial underneath does not react. Opening starts
at the first beat; autoplay stops at the last. The last Next button says
**Let's play** and closes both learning overlays. Closing only the replay
returns to the same tutorial page. Display the total duration computed from
beat data, approximately two minutes for the sequence below.

### 10.3 Beats

Use these durations and teaching goals as the initial scenario. Generate the
phase indicator, timeline, progress, and displayed duration from one data set.

| Beat | Phase | Duration | Teaching goal |
| --- | --- | --- | --- |
| 1 | Introduction | 7 s | Six shuffled seats, codenames, appearance unrelated to team, Cedar's private identity. |
| 2 | Blackout | 6 s | Only partners see partner identities during blackout; explain through a labelled private-role cutaway. |
| 3 | Blackout | 6 s | The Mastermind selects Dune with Erase; selection must be confirmed. |
| 4 | Blackout | 6 s | A partner Suggests; a suggestion alone does not eliminate anyone. |
| 5 | Blackout | 6.5 s | Guardian shields and Examiner examines privately. |
| 6 | Lights on | 7 s | Dune is out; the public sees no role; examination result is private. |
| 7 | Status vote | 7.5 s | Three of five living players request a report; show 3 Hunters and 2 Infiltrators, spend one report. |
| 8 | Discussion | 8 s | Day 1 ice breaker about the majority's lived experience. |
| 9 | Discussion | 5.5 s | Seat-order turns; text remains hidden until the deadline. |
| 10 | Discussion | 6.5 s | Reveal the current message and release public thumbs reactions together. |
| 11 | Discussion | 7 s | The next bubble replaces the previous one; there is no speech log. |
| 12 | Discussion | 6 s | Local red border and gold composer; submit/update before the deadline. |
| 13 | Accuse | 8 s | Three of the other four accuse Birch; two of four accuse Cedar; only Birch reaches a strict majority. |
| 14 | Trial | 6.5 s | Each accused gets one defence turn; other players can react, not speak. |
| 15 | Vote | 7 s | Candidates are called in turn, no self-vote, one locked public vote per person. |
| 16 | Verdict | 7 s | Birch is eliminated; role stays hidden and the dated morning report remains unchanged. |
| 17 | End conditions | 8 s | Explain Hunter/Infiltrator wins and show the final-role disclosure only in a labelled game-over state. |

For every beat, assert that shown controls, privacy rules, and tallies match the
same rules used by the real client. Calculate example message counts from the
actual normalized example text and the shared message limit.

## 11. Audio (audio.ts)

All sound is in `src/client/audio.ts`. One `GameAudio` is created at boot and shared by the menu and the game.

### 11.1 Graph and unlocking

```
recordings / oscillator ─> per-sound envelope (GainNode) ─> master GainNode ─> DynamicsCompressor ─> destination
music: a plain HTMLAudioElement, outside this graph
```

- Browsers only allow sound after a real interaction, so `unlock()` runs on every `pointerdown` (passive) and `keydown` on `window`, and when sound is switched on. It does nothing while sound is off. The first time, it creates the `AudioContext`, a master `GainNode` and a limiter (`DynamicsCompressor`, threshold −12 dB, ratio 8, other parameters at their defaults), then resumes the context if suspended and starts fetching and decoding all seven recordings once (so an elimination never waits on the network or the decoder). It also checks whether menu music is eligible to play.
- Master gain = `sound ? volume × 0.7 : 0`, applied with `setTargetAtTime(…, 0.025)`.
- Every effect checks `ready` = sound on, volume above 0, tab visible, and the context `running`; otherwise it does nothing.
- When the tab becomes hidden, all pending and playing elimination sounds stop (`stopFallSounds`) and the music pauses.

### 11.2 Music

The proposed default is **menu-only music**: play the low looping score on the
landing while audio is enabled, volume is nonzero, and the tab is visible.
Pause it when entering the lobby or game, muting, hiding the tab, or reaching
zero volume. Restore it when the landing becomes active again, subject to the
browser's interaction requirement. Confirm this product choice during the
requirements review in [decisions and release gates](11-decisions-and-release-gates.md).

Use a licensed loop via an `HTMLAudioElement`, initially mixed at
`preferences.volume × 0.35`. Retrying a blocked `play()` must not create extra
players or restart the track on every preference update.

### 11.3 Effects

| Method | Plays when | Source | Envelope and processing |
| --- | --- | --- | --- |
| `gunshot()` | A blackout elimination while **the humans are in disguise** (humans erasing a machine); also the settings "Test sound" button | `night-gunshot.mp3` (1.92 s) | Starts at once. Gain 0 → 0.9 linearly over min(2 ms, 10% of length), held, linear to 0 over the last 25 ms. |
| `electrocution()` | A blackout elimination while **the AI are in disguise** (machines erasing a human) | `night-electrocution.mp3` (2.97 s) | Same as the gunshot. |
| `hatch(voice)` | A vote elimination (each live one), `voice = scene.voiceForSeat(seat)`, `'male'` or `'female'` from the character model (08) | plea, hatch cue, scream | Timeline below. |
| `click()` | Any button click on the landing | Oscillator (default sine) | Frequency 480 Hz → 240 Hz exponential over 45 ms; gain 0 → 0.07 linear in 4 ms, then exponential to 0.0001 at 45 ms. |

`hatch(voice)` timeline, with t0 = now and D = `DROP_DELAY_MS / 1000` = 2.8 s (the trapdoor's plea time, `src/client/scene/trapdoor.ts`), or D = 0 with Reduce motion:

1. **Plea** (skipped with Reduce motion): `plead-<voice>.mp3`, scheduled to **end** at t0 + D − 0.06 s and start no earlier than t0 + 0.12 s: start = max(t0 + 0.12, end − clip length). With clips matching these target lengths the male plea (1.92 s) starts at about t0 + 0.82 s and the female (2.25 s) at about t0 + 0.49 s. A longer clip is cut at the end time. Gain 0 → 0.85 over min(12 ms, 10%), held, linear fade over the last 60 ms. Playback rate 1 (natural pace).
2. **Hatch** at t0 + D: `hatch-opening.wav` (0.5 s: a 280 ms opening that matches the trapdoor's `HATCH_OPEN_DURATION_MS`, then a 220 ms metal ring-out). Gain 0 → 0.8 over min(8 ms, 10%), fade over the last 40 ms, rate 1; prepare the target duration during asset authoring without changing the intended pitch.
3. **Scream** at t0 + D + 0.1 s: the male or female scream (2.08 s each). A low-pass filter sweeps 6500 Hz → 850 Hz exponentially over min(1.3 s, length) (the voice falls away down the shaft); gain 0 → 0.75 over min(25 ms, 10%), held until min(120 ms, 20%), exponential to 0.12 at 55% of the length, then to 0.0001 at the end; one echo tap: the enveloped signal also goes through a 0.12 s `DelayNode` and a 0.16 gain into the master.

### 11.4 Scheduling rules

Preload and decode effects after audio unlock. An elimination cue is useful
only near its associated event: skip a cue more than 120 ms late, or start a
slightly late cue at the corresponding clip offset. Use a generation token
and context identity so delayed decoding cannot revive a cancelled sound.
A failed recording stays silent without preventing other effects or game play.

Stop and invalidate all queued and playing elimination audio when resetting the
game view, hiding the tab, muting, or setting volume to zero. Reconnect
snapshots do not enqueue historical effects.

The settings **Test sound** action is different from an expired game event.
Show an accessible loading state while it unlocks and decodes the sample,
then play it if that same request is still active. Report an unavailable
sample visibly. The first click must provide usable feedback rather than
silently requiring the player to guess that a second click is needed.

### 11.5 Sound settings

"Sound effects and music" (`#settings-sound`) and the landing's "Sound on"/"Sound off" (`#menu-sound`) both toggle `preferences.sound`. "Audio volume" (`#settings-volume`, 0–100, default 65, the `<output>` shows "65%") sets `preferences.volume`. "Test sound" plays the gunshot and is disabled while sound is off or the volume is 0. "Reduce motion" removes the plea and the 2.8 s wait from the hatch sequence.

### 11.6 Audio and interface asset manifest

Every file below is supplied in `docs/build/assets/runtime/client-assets/`
(see [assets](assets/README.md)); copy it to `src/client/assets/`. Do not
author, generate, record or download any of it. The third column is the
provenance of the supplied file, kept so rights can be rechecked before a public
release. Missing optional media must not block functional implementation.

| Supplied file | Runtime use | Provenance of the supplied file |
| --- | --- | --- |
| `assets/mark.svg` | Favicon and HUD mark | Supplied: a simple geometric gold-on-dark mark. |
| `assets/menu-room.png` | Landing background, target 1586×992 | Supplied: the Victorian room described in §14.1, an AI-generated picture; `menu-room.svg` is a vector version. Check the generator's terms before commercial use. |
| `assets/menu-horror-thriller.mp3` | Low looping menu score | Supplied loop; its licence is not recorded, so confirm it before a public release. |
| `assets/night-gunshot.mp3` | Human Infiltrator blackout effect, target 1.92 s | Supplied; from “Heathers Gunshot Effect2.wav,” okieactor, Freesound 415912, CC0 (see `night-sounds-LICENSE.txt`). |
| `assets/night-electrocution.mp3` | AI Infiltrator blackout effect, target 2.97 s | Supplied; from “Electric Shock,” pluralz, Freesound 475806, CC0. |
| `assets/plead-male.mp3` | Male-voice plea, target 1.92 s | Supplied; from “sw_HelpVariations_2011_06_08.wav,” jppi_Stu, Freesound 122058, CC BY 4.0; excerpt 6.500–8.423 s, +5.5 dB and edge fades. |
| `assets/plead-female.mp3` | Female-voice plea, target 2.25 s | Supplied; from “Girl / Woman Sad Crying Sobbing,” ArtsyAngelee, Freesound 376294, CC BY 4.0; excerpt 19.18–21.43 s, −4 dB, 8 ms in/50 ms out fades. |
| `assets/hatch-opening.wav` | Metal opening and ring-out, 0.5 s | Supplied; cut from the gate recording `tanweraman-grave-yard-iron-gate-opening-392362.mp3` (also supplied; terms unconfirmed), recipe in `hatch-opening-SOURCE.txt`: 280 ms movement plus 220 ms ring-out at natural pitch. |
| `assets/freesound_community-male-voice-screaming-loudly-6147.mp3` | Falling voice, male (`audio.ts` key `male`) | Supplied; first 2.08 s of the source kept, mono 44.1 kHz, peak −3 dBFS. Licence not recorded; confirm before release. |
| `assets/freesound_community-girl_scream-6465.mp3` | Falling voice, female (key `female`) | Same preparation and caveat. |
| `assets/fall-scream-male.mp3`, `assets/fall-scream-female.mp3` | Not loaded by the code; earlier CC0 pair kept as alternates | “Scream.wav,” FngerSounds, Freesound 249791 and “scream_female_dry,” perspektywa_tn, Freesound 844112, both CC0. |
| `public/voice-credits.txt` | Credits linked from Settings | Include author, title, source, license link, and modification statement for every attribution-required recording. |

The licence descriptions above are the records that came with the supplied
files, not a completed clearance. Keep each licence file next to its sound. An
alternative recording may replace a supplied one only if it keeps the event,
timing, gain, and voice contracts.
Vite imports must point to the supplied files named above. Keep raw
recordings, conversion intermediates, and unused variants outside the public
asset tree. Test the exact runtime files, not unrelated sample models or sounds.

## 12. Preferences (preferences.ts)

One JSON object in `localStorage['aah.preferences']` (`src/client/preferences.ts`, the per-device settings contract). Each field is validated on read and falls back to its own default; unparsable JSON gives all defaults.

| Field | Default | Read check | Set by | Effect |
| --- | --- | --- | --- | --- |
| `sound` | `true` | boolean | `#settings-sound`, `#menu-sound` | Master gain 0 and music paused when off |
| `volume` | `0.65` | finite number, clamped to 0–1 | `#settings-volume` (÷100) | Effects × 0.7, music × 0.35 |
| `revealMenu` | `false` | boolean | `#settings-reveal`, `#menu-reveal` | `#landing.menu-revealed` (section 14) |
| `reducedMotion` | the OS setting `matchMedia('(prefers-reduced-motion: reduce)')` | boolean | `#settings-motion` | `html.reduce-motion` turns off every CSS animation and transition; the scene skips camera moves, head turning, the first-person glide, the fall animation and reel spinning and passes the flag to the lighting (08); the hatch sound loses its plea and wait |
| `firstPerson` | `false` | boolean | `#first-person`, V | The scene starts in first person |
| `crt` | `true` | boolean | `#settings-crt` | `html.crt-on` shows `#crt-overlay`; the scene renders through the CRT pipeline (`scene/crt.ts`: 480 physical pixels on the short side, glow, colour fringing, reduced dithered palette, see 08) |
| `autoSend` | `false` | boolean | `#auto-send` | Section 7.8 |

`savePreferences(change)` merges into the live object, writes it (a storage failure is ignored so the change still works for this visit) and dispatches `change` on the exported `preferenceChanges` `EventTarget`. Listeners: `MainMenu.sync()` (all settings controls, the `menu-revealed`, `reduce-motion` and `crt-on` classes, the two landing text buttons) and `GameAudio` (volume, music, unlock). The scene reads `preferences` directly every frame.

Settings dialog rows, verbatim: "**Sound effects and music**" / "Cracks in the dark, hatches, and a low, looping menu score."; "Audio volume" with "Test sound"; "**Keep the menu lit**" / "Show every option without searching."; "**Reduce motion**" / "Still atmosphere and instant eliminations."; "**CRT screen**" / "Scanlines, chunky pixels and a soft glow. Turn off for a sharper picture." Header: eyebrow "Before the lights go out", title "Set the atmosphere.", "Your preferences stay with you on this device."; buttons "← Main menu" (hidden on the landing) and "Back to it ↗".

## 13. Styling

Three stylesheets load in order: `src/client/styles.css` (base layout and every gameplay state), `src/client/theme.css` (a skin over it: colours, spacing, shadows, the lobby grid), `src/client/menu.css` (landing room, dialogs, account strip, access gate). Values below are the **effective** ones after the cascade. The primary target is desktop. Define and verify responsive breakpoints in the design; narrower screens must keep the action panel, draft, phase clock, and Settings reachable without overlap.

### 13.1 Fonts

| Use | Stack |
| --- | --- |
| UI text | `'Segoe UI', system-ui, -apple-system, Roboto, sans-serif`, 15 px, line-height 1.5, antialiased |
| Serif display (dialog titles, landing option titles, Narrator banner, ice breaker question, gate titles) | `Georgia, 'Times New Roman', serif` |
| Landing title | `'Pirata One', 'Old English Text MT', fantasy` (Google Fonts) |
| Landing tagline | `'Cinzel', 'Times New Roman', serif` (Google Fonts) |
| Mono (timer, turn clock, table codes, landing small print) | `ui-monospace, 'Cascadia Mono', Consolas, monospace` |

### 13.2 Tokens (`:root` in styles.css)

| Token | Value | Use |
| --- | --- | --- |
| `color-scheme` | `dark` | |
| `--bg` | `#101b20` | page background, `theme-color` |
| `--panel` | `rgba(22, 35, 40, 0.95)` | panels, cards, toasts |
| `--panel-border` | `rgba(189, 207, 196, 0.15)` | borders, dividers |
| `--text` | `#eeeae1` | text |
| `--muted` | `#a3b1b0` | secondary text |
| `--accent` | `#e6bd78` | gold: primary buttons, YOU, codes, timer, focus |
| `--danger` | `#ff5a5f` | errors, urgent timer |
| `--ok` | `#4ade80` | sent box, win banner |
| `--info` | `#60a5fa` | info toast stripe |
| `--radius` | `16px` | panels |

Other recurring colours: Infiltrator red `#ff7b81`, Hunter green `#8be0a4`, dark text on gold `#1a1400`, hover gold `#ffdc85`/`#f3d7a4`, rings and lines as in 6.4, erase `#b92b2b`/`#ff4d4d`, shield `#1c7a4b`/`#4dff88`, challenge amber `#a8681a`/`#ffc46b`, AI pink `#ff9db0`, human blue `#9ad4ff`.

### 13.3 Base controls

- Buttons: background `#273b40`, 1 px `--panel-border` border, radius 8 px, padding 10px 16px, transitions 160 ms; hover `#344c51` with border `#73857d`; disabled 45% opacity and a not-allowed cursor. `.primary`: `linear-gradient(135deg, #efd19b, #e6bd78)`, text `#1a1400`, weight 600, hover `#f3d7a4` with `0 4px 20px #e6bd7826`. `.small`: padding 4px 10px, 0.85em. `.link`: no background or border, gold underlined text (offset 3 px), hover `#ffdc85`. `.round`: 30 px circle, bold gold text, border `rgba(255,209,102,0.5)`. Focus-visible on buttons, summaries and fields: 2 px gold outline, offset 3 px.
- Inputs, selects, textareas: background `#101e23`, border, radius 8 px, padding 11px 12px, placeholder `#8c9e9f`; checkboxes 16 px with gold `accent-color`; disabled 65% opacity. Textareas do not resize.
- Cards: panel background, border, radius 22 px, padding 32 px, `box-shadow: 0 24px 80px #0004, inset 0 1px #ffffff09`; width `min(520px, 100%)`, `.card.wide` `min(860px, 100%)`. (The tutorial card is `.card.wide`, so it is 860 px wide even though `.tut-card` asks for 680 px; the replay card is 760 px; the identity card 560 px.)
- `.eyebrow`: gold, 0.7rem, 600, letter-spacing 2px, uppercase. `.section-label`: same in muted, letter-spacing 1.6px, margin 24px 0 12px.
- `.pill`: inline pill, padding 3px 10px, `rgba(255,255,255,0.08)`; `.pill.live` green tint `rgba(74,222,128,0.18)` / `#b8f5cc`; `.pill.mock` red tint `rgba(255,90,95,0.2)` / `#ffb3b5`.
- `.overlay`: absolute full cover, grid-centred, `rgba(0,0,0,0.6)`, 8 px backdrop blur, padding 20 px, scrolls. `.overlay.top`: fixed, z-index 50, `rgba(0,0,0,0.72)`.

### 13.4 Lobby and landing backgrounds

`#lobby` (and `#landing` before menu.css replaces it): `radial-gradient(ellipse at 8% 25%, #51807721, transparent 55%), radial-gradient(ellipse at 100% 80%, #e6bd7810, transparent 50%), var(--bg)`, content grid-centred with padding. Lobby specifics: the table-invite box has a gold border and `rgba(230,189,120,0.08)` fill, the code at 2 rem with 6 px letter-spacing; player chips are 10 px-radius boxes `#86ae9d12` with a 7 px green dot (`#91bca4`, muted when offline); the config form is a two-column grid on `#08121759` with a 14 px radius, the advanced grid three columns, the model list `repeat(auto-fill, minmax(230px, 1fr))`; `#start` is at least 140 px wide.

### 13.5 Game screen layout

| Element | Position and size | Look |
| --- | --- | --- |
| `#game` | fixed full screen | black background |
| `#scene` | absolute full cover, z-index 0 | canvas + CSS2D labels |
| `#turn-vignette` | absolute full cover, no z-index | red border (7.4) |
| `#hud` | absolute full cover, z-index 1, `pointer-events: none`; its direct children get `pointer-events: auto` (the turn banner and `#coach` stay `none`) | |
| `#topbar` | top/left/right 16 px, min-height 56 px, flex, gap 12 px, padding 10px 16px | panel, radius 16 px, `0 8px 32px #0003` |
| `#phase` | pill | `#e6bd7814` fill, `#e6bd782e` border, gold text |
| `#timer` | min-width 48 px, 1.15em | gold mono tabular; `.urgent` red bold |
| `#turn-banner` | top 86 px, horizontally centred | 999 px pill, gold border, `#101c21f5`, 1.25 rem 600, no wrap, `0 8px 28px #0006` |
| `#role-card` | top 86 px, left 16 px, width 250 px, 0.92em | `.panel` (padding 16px 18px, `0 10px 30px #0003`) |
| `#action` | top 86 px, right 16 px, width 300 px, 0.92em | `.panel` |
| `#narration` | top 20%, centred, max-width `min(720px, 100vw − 40px)`, padding 14px 22px | `#101c21f7`, border `rgba(255,209,102,0.35)`, radius 16, Georgia 1.3 rem, centred text, `banner-in` 0.4 s |
| `#compose` | bottom 18 px, centred, width `min(720px, 100vw − 24px)` | `.panel`; states in 7.8: `my-turn`/`edited` `0 0 0 2px var(--accent), 0 0 30px #e6bd7877, 0 10px 40px #0004`; `sent` `0 0 0 2px #4ade80b3, 0 0 24px #4ade8040, 0 10px 40px #0004` with a green border |
| `.compose-row` | flex, gap 12 px, margin-top 10 px, 0.8 rem | `#send` min-width 84 px; auto-send label 0.78 rem |
| `#toasts` | right 16 px, bottom 180 px, width 320 px, column, gap 8 px | `.toast`: panel, 10 px radius, 4 px left stripe (info blue, warn gold, error red), `surface-in` 0.3 s |
| `.caption` | bottom 184 px, centred, max-width `min(640px, 100vw − 48px)` | `rgba(8,12,18,0.82)`, radius 12 px, `#f3eee3` 15 px |
| `#identity` | overlay, z-index 20 | `rgba(0,0,0,0.55)`, 2 px blur |
| `#coach` | full cover, z-index 30, `pointer-events: none` | card `#1b2c31`, border `rgba(255,209,102,0.55)`, radius 12, width 320 px, `0 16px 40px rgba(0,0,0,0.6)` |
| `#gameover` | overlay | `.card.wide` + `.reveal-table` |
| `#crt-overlay` | absolute full cover, last child of `#game`, no z-index | 13.6 |

Action-panel details: `.hint` muted, line-height 1.6, bold parts in full text colour; `.selected` has a top divider and 10 px vertical padding; `.btns` wraps with 6 px gaps; target chips: `aim` orange text and border `#ffa62b`, `chosen` red border `#ff4d4d` with `#ff8d8d` text (green `#4dff88` in the Guardian's `.shield` list); `.order-button` full width, bold, `erase` `#b92b2b`/`#ff4d4d` white (hover `#d23a3a`/`#ff7d7d`), `suggest` `#e6bd7826` with gold border and text, `immune` `#1c7a4b`/`#4dff88` white (hover `#259560`/`#86ffae`); `.vote-answer` buttons share the row, transparent and muted, `chosen` `#344c51`/`#9fb3ab`, a chosen "yes" `#b92b2b` with border `#ff8d8d`, white text and `0 0 0 3px #ff4d4d40, 0 0 20px #ff4d4d59`; `.vote-status` 10 px-radius box, `.raised` red `#b92b2b2e` fill, `#ff8d8d` border, `#ffe1e1` text; challenge raise button lit `#a8681a` with border `#ffc46b` and an amber glow; grant buttons `chosen` `#344c51`, "Keep the floor" chosen `#4a2f2f`/`#c98b8b`. Role card details are in 7.5, identity card in 7.6, labels and bubbles in 7.9.

### 13.6 CRT overlay

```css
#crt-overlay {
  position: absolute; inset: 0; display: none; pointer-events: none;
  background:
    radial-gradient(ellipse at center, transparent 62%, rgba(0, 0, 0, 0.42) 100%),
    repeating-linear-gradient(to bottom, rgba(0, 0, 0, 0.16) 0 1px, transparent 1px 3px);
}
html.crt-on #crt-overlay { display: block; }
```

Scanlines every 3 px plus darkened corners, shown when the CRT preference is on (the 3D picture itself is degraded by scene/crt.ts, see 08). Stacking: the overlay has no z-index and `#hud` has `z-index: 1`, so the scanlines cover the 3D canvas, the name tags and bubbles inside `#scene`, and the red border, but **not** the HUD panels. Keep this stacking contract explicit: the HUD stays crisp and unaffected by scanlines.

### 13.7 Animations

| Keyframes | Used by | Motion |
| --- | --- | --- |
| `vignette-hit`, `vignette-pulse`, `vignette-pulse-urgent` | red border | 7.4 |
| `banner-in` 0.4 s | narration | fade in while sliding down 10 px (keeps the −50% x translate) |
| `surface-in` 0.3–0.4 s | toasts, identity card | fade in, rise 8 px |
| `typing-dot` 1.2 s infinite | typing dots | each dot 40% → 100% opacity and up 4 px at 30%, delays 0, 0.16 s, 0.32 s |
| `bubble-in` 0.25 s | speech bubbles | from opacity 0, `translate: 0 6px`, `scale: 0.95` (the individual `translate`/`scale` properties, because the CSS2D renderer owns `transform`) |
| `bob` 1.2 s infinite | ▼ markers (identity, tutorial, replay) | down 4 px and back |
| `coach-pulse` 1.4 s infinite | guide ring | border gold ↔ `#fff3c4` |
| `mech-draw` 700 ms, `mech-fade`, `mech-march` 1 s, `mech-pop` 350 ms, `mech-blink` 1 s, `mech-progress` | replay | 10.1 |
| `room-drift` 30 s linear infinite alternate | landing dust | translate 16 px, −22 px |

Transitions: buttons 160 ms; landing darkness opacity 350 ms; option arrows 150 ms; replay stage and seats 600 ms, rings 300 ms.

**Reduced motion**: `html.reduce-motion *, ::before, ::after { animation: none !important; transition: none !important; scroll-behavior: auto !important }` (menu.css) when the preference is on, and the same rule under `@media (prefers-reduced-motion: reduce)` (theme.css) for the OS setting. The red border then shows as a steady 0.8-opacity frame.

### 13.8 Responsive notes (brief)

Breakpoints exist at 1000, 900, 760, 720, 600, 480 and 380 px wide, at heights 740, 650, 540 and 480 px, and for touch devices (`(hover: none), (pointer: coarse)`). They shrink the HUD panels, hide the toggle labels and the room code on very narrow screens, and stack the landing. The game is played on desktop.

### 13.9 Stylesheet responsibilities

Keep shared tokens and semantic component styles separate from the landing
presentation. Add explicit styles for status reports, revealed roles, phase
evidence, reactions, vote questions, and hand tallies. Avoid copying unused
selectors or relying on accidental cascade order. Test the resulting layout,
contrast, focus visibility, and readable states rather than literal CSS text.

## 14. Landing visuals (menu.ts, menu.css)

The main menu is a dark room the player explores with a flashlight. The options are in the DOM at all times (keyboards and screen readers reach them normally); the light only decides what is visible.

### 14.1 The picture

`assets/menu-room.png` (1586×992): a decayed Victorian card room in moonlight. A round green-felt table on the left with playing cards, a wax-sealed envelope, a closed book and glasses; tufted leather chairs; a moonlit window with a broken hanging lamp; a door with a plaque reading "XIII"; a grandfather clock; peeling dark wallpaper; and a dismantled robot lying on the floor at the bottom right. It is drawn with `background: url('./assets/menu-room.png') center 60% / cover no-repeat`.

### 14.2 Layers

`#landing` is `display: block`, `overflow: hidden`, `isolation: isolate`, background `#0c100f`, `cursor: none`, and defines `--beam-x: 72vw`, `--beam-y: 40vh`, `--beam-size: clamp(200px, 23vw, 380px)`. The purely visual layers (`.room-art`, `.room-dust`, `.room-darkness`, `.room-beam`, `.room-vignette`) are absolute, full cover and `pointer-events: none`, so clicks pass through the darkness to the options underneath; the other elements are positioned as listed:

| z-index | Layer | Look |
| --- | --- | --- |
| auto | `.room-art` | the picture |
| 1 | `.room-dust` | four dot patterns (`radial-gradient(1px 1px …)` and one 1.5 px, colour `#ded5b9`) tiled at 330×310, 270×260, 360×220 and 510×470 px, opacity 0.38, drifting with `room-drift` |
| 2 | `nav.room-options` | the four options, **below the darkness** |
| 3 | `.room-darkness` | `radial-gradient(circle var(--beam-size) at var(--beam-x) var(--beam-y), transparent 15%, #03060512 37%, #030605a6 74%, #030605eb 100%)`: clear at the beam centre, 92% black from the beam radius outward |
| 4 | `.room-beam` | `radial-gradient(circle var(--beam-size) at var(--beam-x) var(--beam-y), #ffedbd15, #ffedbd04 48%, transparent 74%)`, `mix-blend-mode: screen` (a faint warm glow) |
| 4 | `.room-vignette` | `radial-gradient(ellipse at 55% 46%, transparent 28%, #02050488 100%), linear-gradient(transparent 70%, #050807c9)` |
| 5 | `header.room-brand` | top 10%, left 7% |
| 5 | `aside.room-note` | left 7%, bottom 23% |
| 6 | `footer.room-footer` | left and right 7%, bottom 5.5% |
| 8 | `.flashlight-cursor` | at `--beam-x`/`--beam-y`: a 26 px circle, 1 px border `#ebddab66`, with a 3 px `#f5e9be` dot in the middle |
| 9 (body level) | `nav.account-controls` | top 20 px, right 7% |

### 14.3 The flashlight


- `pointermove` on `#landing`, while the landing is active and neither dialog is open → `aim(clientX, clientY)`.
- `focusin` on a `.room-option` (Tab) → aim at the centre of that button, so keyboard players see the option they are on.
- `aim(x, y)` stores the point and writes `--beam-x`/`--beam-y` (in px) on `#landing` at most once per animation frame. The darkness, the beam and the cursor all read the same two variables, so they move together.
- `initialAim()`, at start and on every window resize while the landing is active: aim at the "New game" button, 45% across and 60% down its box, so the first option is lit when the page opens.
- Leaving the landing cancels a pending frame; returning re-aims.

**Reveal mode** (`#landing.menu-revealed`, from "Reveal menu" / "Keep the menu lit"): darkness opacity 0.25, options raised to z-index 5 above it, beam and flashlight cursor hidden, normal cursors. The footer button reads "Reveal menu" or "Dim the room" (`aria-pressed`).

**Touch devices** (`(hover: none), (pointer: coarse)`): normal cursor, darkness at 0.38 opacity, options above it, flashlight cursor hidden, the instruction switches from "Move your light. Find your way in." to "Tap an option. Take your seat." and the keyboard hint is hidden.

### 14.4 Text and controls

- Kicker: a 6 px `#ae9a6b` square with a soft glow, then "A social deduction experiment" in 10 px mono, uppercase, letter-spacing 3 px, `#b6b4a1`.
- Title: "AI AGAINST" / "HUMANITY" + "." in Pirata One, `clamp(46px, 6vw, 100px)`, line-height 0.98, `#e4dfc9` with `text-shadow: 0 3px 35px #0008`; "HUMANITY" (an `em`, not italic) in `#b4b29a`; the full stop in `#ae6c47`.
- Tagline: "Everyone has a secret." / "Some were programmed to keep it." in Cinzel 500, `clamp(17px, 1.6vw, 22px)`, line-height 1.55, `#c3c0ae`, letter-spacing 0.045em, 24 px below the title.
- Options block: top 31%, right 9%, width 28% (max 395 px). Caption "The door is open. For now." (9 px mono, uppercase, `#baad86`, letter-spacing 2.7 px). Each option is a full-width transparent button, min-height 86 px, padding 14px 0, bottom border `#d1c9a526`, text `#e8e2cf`: number in 10 px mono `#a99466`, title in Georgia `clamp(23px, 2.25vw, 34px)`, subtitle 10 px `#a6aa98`, and a "↗" (26 px `#a48d5c`) that fades and slides in on hover or focus (150 ms). Hover/focus turns the text `#fff1c9` and the border `#c9b07c`; the focus outline is offset 8 px. The cursor stays hidden over them (the flashlight is the cursor).
- Corner note: "EST. 00:00" (boxed) and "NO ONE LEAVES UNCHANGED", 8 px mono `#727e70`, letter-spacing 2 px.
- Footer (top border `#c6bea21f`): a 28 px flashlight line icon (stroke `#af9d71`), "Move your light. Find your way in." (11 px `#c3c5b3`) over "Tab to explore · Enter to choose" (9 px `#818b80`); on the right the text buttons "Sound on" / "Sound off" and "Reveal menu" / "Dim the room" (10 px, `#acb4a4`, hover `#f0dfb5`) separated by a "/".

### 14.5 Dialogs

`.room-dialog` (entry and settings): width `min(460px, 100% − 32px)`, max-height `100dvh − 32px` (scrolls), padding 38 px, text `#e4dfce`, border `1px solid #958e674d`, radius 4 px, background `linear-gradient(150deg, #202b27, #111916)`, `box-shadow: 0 25px 120px #000a`; backdrop `#030805b8` with a 9 px blur. Title Georgia 31 px; eyebrow 9 px with 2.4 px letter-spacing; description 12 px muted, line-height 1.7; text inputs full width, radius 3 px, background `#0c1411`; the primary button full width, radius 3 px, 12 px, its arrow pushed to the right; close "×" top right (24 px, `#a7ae9c`); footnote 10 px `#8c9584` above a hairline, with gold links. Setting rows: label left, control right, hairline `#a4aa8926` on top, title 12 px 500, description 10 px `#a3ad9c`; the volume slider is gold. `MainMenu` closes either dialog on a click outside its box, and only calls `showModal()` when the dialog is not already open (re-opening the entry dialog while it is open just updates its texts and focus).

## 15. Required acceptance and review

Make these observable checks part of `04-client-hud` and its integration tasks.
Use [the test plan](10-test-suite.md) for the shared validation approach and
[decisions and release gates](11-decisions-and-release-gates.md) for product
choices that must be confirmed before release.

- An unapproved account cannot focus, click, or connect to the game. Changing
  accounts clears seat credentials; replacing a tab never causes the old tab
  to erase the replacement tab's stored credentials.
- Lobby settings reflect server validation, preserve active edits and keyboard
  focus, and flush a pending 250 ms update before Start. Normal status updates
  clear error-only alert semantics.
- All phases, including status voting, have accessible labels and actions.
  Spectators and eliminated players can observe but cannot act. Blackout
  partnerships and examinations stay local/private.
- Shared constants drive the report denominator, message counts, timers, and
  tutorial examples. A report is a dated snapshot, never a live remaining-team
  counter. Final-role tags appear only at game over.
- Compose normalization preserves IME input and caret placement; drafting,
  Send/Sent/Update, the 300 ms draft throttle, the 400 ms final flush, and
  screening are tested with controlled clocks. Early submission never changes
  another player's public timing cues.
- The full latest snapshot restores the correct phase, result, and message
  without replaying historical eliminations. Repeated snapshots are idempotent.
  Clear scheduled sounds, tours, overlays, and stale selections on reset.
- Tutorial entry is manual. Each trial-guide variant has its own seen ID.
  The replay includes status voting, derives its duration/counts from data,
  and distinguishes explicit private-role explanations from public UI state.
- Keyboard shortcuts ignore editable controls and inactive/covered screens;
  dialogs trap focus, restore it on close, and expose semantic names. Target
  lists remain usable through rerenders; live regions announce changes only.
- CRT processing and scanlines leave HUD controls readable and crisp. Reduced
  motion removes decorative movement and replaces necessary gestures with
  immediate poses; settings apply live and survive malformed storage safely.
- Audio first-use, delayed decode, failure, mute, hidden-tab, zero-volume,
  reset, and reconnect cases give correct results. The menu-only music default
  is documented consistently in Settings and the requirements.
- Every runtime asset exists in the final build or has an intentional fallback,
  and its license/provenance is recorded. Credits load from the Settings link.
- Verify the full flow in a browser: access gate → create/join → lobby edits →
  deal → both game modes and each phase → elimination → final reveal → play
  again; also check reconnect, host cancellation, and a 16-seat table.

Record the browser scenarios exercised and any untested combinations in the
spec's validation evidence. Completion requires behavior evidence; a literal
source-string or markup-order assertion does not establish player usability.
