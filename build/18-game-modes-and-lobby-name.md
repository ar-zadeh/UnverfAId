# 18 — Game mode cards, the lobby name and the smallest tables

## Kiro implementation scope

Four changes to how a player gets to a table. All of them are already live in the reference game; this document gives the behaviour, the exact text, markup and CSS, and where each piece goes in this project.

1. **The two modes get names**: `'ai'` is **AI in Disguise**, `'humans'` is **Humans in Disguise** (section 1).
2. **New game opens a "Who wears the mask?" screen** with a tall picture card per mode, floating over the blurred main menu. Clicking a card creates the table in that mode at once; there is no second dialog (sections 2–4).
3. **The name is a lobby name, asked once.** It only ever shows in the lobby's player list (every seat gets a codename in the game), so it is asked on the first visit, can be changed in Settings, and New game / Join no longer ask for it (section 5).
4. **Every table starts at its mode's smallest size**: 3 humans + 1 AI for AI in Disguise, 1 human + 3 AI for Humans in Disguise, and a mode change resets the human count to the new mode's minimum (section 6).

Client and shared/server config only. No protocol change: `create` and `join` still carry `name`; the mode still reaches the server as an ordinary `config` message from the host. Desktop only. Do not deploy. Do not commit.

**Do not run anything.** No tests, no type check, no build, no dev server, no browser suite, no game of any size. The user checks every change by hand (`.kiro/steering/no-checks.md`). Where a change makes an existing test wrong, edit the test to match (section 8 lists the ones known); write the new tests asked for; do not run them. End with a list of files changed and tests edited, and "Not run, by request".

If anything here contradicts this project (a handler name, how `MainMenu` opens dialogs, how `LobbyView` sends config, where first-visit dialogs are chained), stop and report instead of guessing.

This document replaces, for these screens, the rows of [the client document](07-client-app-and-hud.md) about `#entry-dialog` (`#name`, `#create`, `#entry-title`/`#entry-description` for create), `#menu-new` → `openEntry('create')`, prefilling `#name` from `aah.name`, `playerName()`, and the "Who is in disguise" lobby select. The rules change is already written into [game rules](03-game-rules.md) 2.1 and 2.2, and the decisions are D-17, D-18 and D-19 in [the ledger](11-decisions-and-release-gates.md).

The user will check by hand that:
- New game shows "Who wears the mask?" with the two cards over the blurred menu, no panel behind them; hovering lifts one card and dims the other; clicking one goes straight to the lobby in that mode;
- the lobby then shows 3 humans + 1 AI (AI in Disguise) or 1 human + 3 AI (Humans in Disguise, "Ready to start"), and switching the mode in the lobby resets to those counts;
- a first visit (empty storage) asks "What should we call you?" first, then the look picker, then the practice offer; a later visit does not ask; Settings shows and changes the name; the lobby lists it with "(you)";
- Join asks only for the table code.

## 1. The mode names

| `infiltratorSide` | Name | Who pretends | Fewest humans |
| --- | --- | --- | --- |
| `'ai'` | AI in Disguise | The AI pretend to be human; the humans hunt them | 3 (`CONFIG_LIMITS.humanCount.bySide.ai.min`) |
| `'humans'` | Humans in Disguise | The humans pretend to be AI; the AI hunt them | 1 (`CONFIG_LIMITS.humanCount.bySide.humans.min`) |

Use these names wherever text names a mode to the player. The lobby select (section 6.3) uses them too.

## 2. The pictures

Two portrait pictures, 480×720 WebP, about 30 KB each:

- `build/assets/runtime/public/modes/ai-in-disguise.webp`: a machine wearing a human face, two humans arguing at the table behind it.
- `build/assets/runtime/public/modes/humans-in-disguise.webp`: a human putting on a robot mask, two robots arguing behind.

They are already in place and listed in `build/assets/SHA256SUMS.txt`, with their source PNGs in `build/assets/reference/game-modes/` and the export script in `build/assets/pipeline/game-modes/`. `scripts/restore-assets.mjs` copies every listed `runtime/public/` file, so `npm run dev` / `npm run build` restore them into `src/client/public/modes/` with no script change. Do not edit, regenerate or re-hash them.

Add `/src/client/public/modes/` to `.gitignore`, next to `/src/client/public/cards/` (same rule as the role cards, D-13). Build their URLs the way `roleCards.ts` does, with `import.meta.env.BASE_URL` (`${BASE_URL}modes/ai-in-disguise.webp`), not a hard-coded `/`.

## 3. The "Who wears the mask?" screen

### 3.1 Markup

A new dialog in `src/client/shell.ts`, placed in `APP_HTML` right before `#entry-dialog`, and added to `SHELL_ROOT_PARTS` if that list must name every root part. Reference markup (convert to the file's string style; `IMG(...)` stands for the `BASE_URL` path of section 2):

```html
<dialog id="mode-dialog" class="room-dialog mode-dialog" aria-labelledby="mode-title" aria-describedby="mode-description">
  <button type="button" id="mode-close" class="dialog-close" aria-label="Back to main menu">×</button>
  <header class="mode-head">
    <p class="eyebrow">New game</p>
    <h2 id="mode-title">Who wears the mask?</h2>
    <p id="mode-description" class="muted">Every seat claims to be the same thing. Choose who is lying.</p>
  </header>
  <div class="mode-cards">
    <button class="mode-card" type="button" data-mode="ai">
      <img src="IMG(ai-in-disguise.webp)" alt="" width="480" height="720">
      <span class="mode-card-text">
        <span class="mode-card-kicker">The machines hide</span>
        <strong>AI in Disguise</strong>
        <span class="mode-card-line">The AI pretend to be human. You and the other humans hunt them down. <b>Needs at least 3 human players.</b></span>
        <span class="mode-card-cta">Hunt the AI <span aria-hidden="true">↗</span></span>
      </span>
    </button>
    <button class="mode-card" type="button" data-mode="humans">
      <img src="IMG(humans-in-disguise.webp)" alt="" width="480" height="720">
      <span class="mode-card-text">
        <span class="mode-card-kicker">You hide</span>
        <strong>Humans in Disguise</strong>
        <span class="mode-card-line">You pretend to be an AI. The real AI hunt for the humans among them.</span>
        <span class="mode-card-cta">Wear the mask <span aria-hidden="true">↗</span></span>
      </span>
    </button>
  </div>
</dialog>
```

The "3" in "Needs at least 3 human players" is `CONFIG_LIMITS.humanCount.bySide.ai.min`; build the text from it rather than typing the digit twice.

### 3.2 CSS

Add these rules to `src/client/menu.css` right before `.settings-actions { margin-top: 22px; }` (this project's `menu.css` is the reference file byte for byte, so that line exists). They are the reference rules verbatim. The dialog has no panel at all: it is transparent and the cards float over the blurred, half-dimmed main menu.

```css
/* New game: the two game modes as tall picture cards over the blurred menu. Clicking a card is the choice. */
.room-dialog.mode-dialog { width: min(860px, calc(100% - 32px)); padding: 34px 40px 40px; border: 0; background: transparent; box-shadow: none; overflow: visible; }
.room-dialog.mode-dialog::backdrop { background: #03050480; backdrop-filter: blur(14px); }
.mode-head h2, .mode-head .muted { text-shadow: 0 2px 18px #000; }
.mode-head { text-align: center; margin-bottom: 26px; }
.mode-head h2 { margin-bottom: 8px; font-size: 34px; }
.mode-head .muted { margin: 0; font-size: 12px; color: #a39d90; }
.mode-cards { display: flex; justify-content: center; gap: 22px; }
.mode-dialog .mode-card { --card-h: min(500px, calc(100dvh - 250px)); position: relative; flex: none; height: var(--card-h); aspect-ratio: 2 / 3; min-height: 0; margin: 0; padding: 0; overflow: hidden; border: 1px solid #ffffff1f; border-radius: 6px; background: #000; color: #ece6d6; font: inherit; text-align: left; cursor: pointer; box-shadow: 0 18px 50px #000a; transition: transform 0.4s cubic-bezier(0.2, 0.7, 0.2, 1), border-color 0.3s, box-shadow 0.4s, filter 0.3s; }
.mode-card img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; filter: saturate(0.85) brightness(0.82); transition: transform 0.8s cubic-bezier(0.2, 0.7, 0.2, 1), filter 0.4s; }
.mode-card::before { content: ''; position: absolute; inset: 0; z-index: 1; background: linear-gradient(to top, #060606 0%, #060606f0 24%, #06060699 42%, #06060600 62%); }
.mode-card-text { position: absolute; left: 0; right: 0; bottom: 0; z-index: 2; display: flex; flex-direction: column; gap: 8px; padding: 22px; }
.mode-card-kicker { font-size: 9px; letter-spacing: 2.6px; text-transform: uppercase; color: var(--accent); }
.mode-card strong { font: 400 29px/1.08 Georgia, serif; letter-spacing: -0.5px; color: #f1ebdc; }
.mode-card-line { font-size: 12px; line-height: 1.55; color: #bdb6a6; }
.mode-card-line b { font-weight: 700; color: #f1ebdc; }
.mode-card-cta { display: flex; align-items: center; justify-content: space-between; margin-top: 8px; padding-top: 13px; border-top: 1px solid #ffffff1f; font-size: 10px; letter-spacing: 2px; text-transform: uppercase; color: #d9d2c1; transition: color 0.3s, border-color 0.3s; }
.mode-dialog .mode-card:is(:hover, :focus-visible) { transform: translateY(-6px); border-color: #e6bd7880; box-shadow: 0 30px 70px #000d, 0 0 40px #b0242a33; outline: none; }
.mode-dialog .mode-card:focus-visible { box-shadow: 0 30px 70px #000d, 0 0 0 2px var(--accent); }
.mode-card:is(:hover, :focus-visible) img { transform: scale(1.045); filter: saturate(1) brightness(1); }
.mode-card:is(:hover, :focus-visible) .mode-card-cta { color: var(--accent); border-color: #e6bd7866; }
.mode-cards:has(.mode-card:is(:hover, :focus-visible)) .mode-card:not(:is(:hover, :focus-visible)) { filter: brightness(0.5) saturate(0.6); }
```

And at the end of `menu.css`, for the Settings row of section 5.3:

```css
.setting-name input { flex: none; width: 180px !important; }
```

The main menu keeps the original look in all three interface themes (D-11), so these rules go in `menu.css`, not in a theme file, and the themes must not restyle `#mode-dialog` or `#name-dialog` (the theme selectors already exclude `.room-dialog`).

### 3.3 Behaviour (`src/client/menu.ts`)

- `#menu-new` opens the mode screen (`openModes()`), not the entry dialog. `openEntry('create')` also opens the mode screen, so the guided practice's closing "create a table" (`launch.open('create')` in `app.ts`) goes through the cards too.
- The mode screen is a `MainMenu` dialog like the others: it uses `openDialog` / `closeDialog`, `remember()` for focus return, the backdrop-click close (`outside()`), Escape, and `#mode-close`; `isAnyDialogOpen()` and `setActive(false)` include it; the flashlight does not follow the pointer while it is open, the same as for the entry dialog.
- On open, focus the card of the last mode picked (`aah.mode`, section 4), or the AI in Disguise card.
- Clicking a card: play `audio.click()` (the card is not inside `#landing`, so the landing's click sound does not cover it), save the mode as `aah.mode`, close the screen, and call the create handler with the mode. `MenuHandlers.onCreate` becomes `onCreate(mode: InfiltratorSide)`.
- The `#create` button and the create-only texts of the entry dialog go (section 5.4).

## 4. Creating the table in the picked mode (`src/client/app.ts`, `src/client/lobby.ts`)

The server creates every room with `DEFAULT_CONFIG` (AI in Disguise), and `create` carries no mode. The picked mode is set the way the host would set it by hand:

1. `onCreate(mode)`: if no lobby name is saved, open the name dialog first (section 5.2) and continue when it closes. Then remember `pendingMode = mode` in the App and send `{ t: 'create', name }`.
2. On every `lobby` message, after `this.lobby.render(...)`: take `pendingMode` and clear it. If there was one, the player is the host, and `msg.config.infiltratorSide !== pendingMode`, call a new `LobbyView.chooseMode(mode)`.
3. `chooseMode(mode)` does exactly what picking that mode in the lobby select does, without the debounce: set the `infiltratorSide` select, call `syncHumanCountChoices(mode, CONFIG_LIMITS.humanCount.bySide[mode].min, true)`, `renderModels()`, and send `{ t: 'config', config: <the form> }` at once (cancel a pending debounced send first).

`aah.mode` only remembers which card to focus next time; a table always starts from the card actually clicked.

## 5. The lobby name

### 5.1 Storage

Keep the key `aah.name` (`NAME_KEY` in `app.ts`), through `deps.storage` as today, so players who already typed a name are never asked again. Trim it and cut it to 20 characters. An empty value never overwrites a saved name. When storage is blocked, keep the name in memory for the page. The name sent with `create` / `join` is the saved name, or "Player" when there is none.

### 5.2 The first-visit question

A new dialog in `shell.ts` (`APP_HTML`, after the entry dialog):

```html
<dialog id="name-dialog" class="room-dialog" aria-labelledby="name-title" aria-describedby="name-description">
  <p class="eyebrow">Welcome in</p>
  <h2 id="name-title">What should we call you?</h2>
  <p id="name-description" class="muted">Your friends see this name in the lobby while the table fills up. Once the game starts, everyone gets a codename instead.</p>
  <label class="field"><span>Lobby name</span><input id="name-input" maxlength="20" autocomplete="nickname" placeholder="Your name"></label>
  <button type="button" id="name-save" class="primary">That's me <span aria-hidden="true">↗</span></button>
  <p class="dialog-footnote">You can change it any time in Settings.</p>
</dialog>
```

It has no close button. Behaviour (a small class of its own, for example `LobbyNameDialog` in a new `src/client/lobbyName.ts`):

- `open(onDone?)`: fill `#name-input` with the saved name, disable `#name-save` while the trimmed input is empty, `showModal()`, focus the input.
- Typing re-evaluates the button. Enter in the input, or `#name-save`, saves the name (5.1) and closes the dialog.
- Escape closes it without saving. Whenever it closes, answered or not, run `onDone` once.
- `isOpen` reports whether it is open. The App's `isCovered()` and anything else that checks "a dialog is up" include it.

**First-visit order** (`App.approved()`): today a first visit with no saved room opens the look picker, then the practice offer. Put the name question in front: with no saved room and no saved name, open the name dialog; when it closes, continue with exactly today's chain (look picker if `uiTheme` is `null`, then the practice offer if the tutorial was not seen). With a saved name, the chain is unchanged. Return early when the name dialog is already open, as for the look picker. Never interrupt a player with a saved room.

**Create and join without a name:** a player who dismissed the question has no saved name. Before sending `create` (section 4) or `join`, open the name dialog and send when it closes; if they dismiss it again, send "Player". A reconnect (`join` with `playerId` and `reconnectToken`) never asks; it sends the saved name or "Player".

### 5.3 Settings

First row of `SETTINGS_HTML`, before "Sound effects and music":

```html
<label class="setting-row setting-name"><span><strong>Lobby name</strong><small>What your friends see in the lobby. Applies to the next table you create or join.</small></span><input id="settings-name" maxlength="20" autocomplete="nickname" placeholder="Player"></label>
```

Opening Settings fills `#settings-name` with the saved name. On `change`, save it (5.1) and write back what is saved (an emptied box shows the previous name again). The name is not a preference in `aah.preferences`; it stays in `aah.name`. Changing it does not rename the player in a lobby they are already in.

### 5.4 The entry dialog is join-only

`ENTRY_HTML` keeps the close button, eyebrow, `#join-fields` (no longer `hidden`), `#landing-error` and the footnote. Remove the `#name` field and the `#create` button. The title and description are the join texts in the markup itself: "Someone is expecting you." / "Enter the four-letter code shared by your host." `openEntry('join')` hides the error, opens the dialog and focuses `#code`. `showError()` still opens it in join mode. Remove the `#name` prefill in the App constructor and `playerName()`'s reading of `#name`.

## 6. Every table starts at its mode's smallest size

### 6.1 Defaults (`src/shared/protocol.ts`)

`DEFAULT_CONFIG.humanCount` 4 → **3**, `DEFAULT_CONFIG.aiCount` 2 → **1**. `shell.ts` already marks the default option of the human-count select from `DEFAULT_CONFIG`.

### 6.2 Server (`sanitizeConfig` in `src/server/logic.ts`)

Rules 2.1 and 2.2 of [game rules](03-game-rules.md). When `infiltratorSide` changes and the partial has no `humanCount`, the fallback for the human count is the new side's minimum, `CONFIG_LIMITS.humanCount.bySide[side].min`, instead of `base.humanCount`. A partial that carries `humanCount` keeps it (clamped as today). The automatic AI count (rule 2.2.4) is unchanged and follows from the new count. The room's rule that raises `humanCount` to the connected humans is unchanged.

### 6.3 Lobby (`src/client/lobby.ts`, `shell.ts`)

- In the form's change handler, when the `infiltratorSide` select changed, call `syncHumanCountChoices(side, CONFIG_LIMITS.humanCount.bySide[side].min, true)`; when `humanCount` changed, keep passing the selected value. `syncHumanCountChoices` already keeps the count at or above the connected humans.
- The select's label "Who is in disguise" becomes **"Game mode"**; its options read "AI in Disguise: they pretend to be human, you hunt them" and "Humans in Disguise: you pretend to be AI, they hunt you". The lobby note "Choose who is in disguise and how many human seats to fill;" becomes "Choose the game mode and how many human seats to fill;" (keep the rest of the sentence).

Result: AI in Disguise starts at 3 humans + 1 AI, Humans in Disguise at 1 human + 3 AI (`suggestedAiCount(1, 'humans')`), and switching back and forth lands on those each time.

## 7. Narrative words

Every new string follows the glossary (no Mafia words; AI / human / machine where the mode is known). The narrative scan test reads `src/`; the new strings pass it as written here.

## 8. Tests to edit and add (do not run them)

Known tests that the change makes wrong; search for more with `#name`, `#create`, `'aah.name'`, `onCreate`, `openEntry('create')`, `Who is in disguise`, `humanCount: 4` next to `DEFAULT_CONFIG`, and assertions on the default counts:

- `tests/client/app.test.ts` (around line 228): `#name` → `aah.name`. Rewrite as: Settings `#settings-name` change saves a trimmed name; the name dialog saves on Enter and on `#name-save`.
- `tests/client/guide.test.ts` (around 441): the practice's "create a table" now opens `#mode-dialog`, not the entry dialog with `#create` and focus on `#name`.
- `tests/client/hud-game.integration.test.ts` (around 25–34): the host clicks `#menu-new` then `.mode-card[data-mode="…"]`; names come from a saved `aah.name` (or by answering `#name-dialog`) instead of typing into `#name`. Guests join with the code only.
- `tests/helpers/player-bot.ts` (around 158–214): `dismissFirstVisit()` answers `#name-dialog` first (type the bot's name into `#name-input`, press Enter), then the look picker and the practice offer as today. `create` clicks `#menu-new` and the card for the wanted mode instead of `#name` + `#create`; `join` no longer types a name.
- Shell and menu tests that list the entry dialog's elements, the root parts, the lobby select's label/options, or `MenuHandlers.onCreate()` without an argument.
- Contract or engine tests that assert `DEFAULT_CONFIG.humanCount === 4` / `aiCount === 2`. Fixtures that set their own counts stay as they are.
- Any test that counts the restored runtime files or lists `src/client/public/` folders: there are two more files, in `modes/`.

New tests:
- `sanitizeConfig`: defaults are 3/1; `{ infiltratorSide: 'humans' }` on a 5-human AI base gives 1 human and 3 AI; switching back gives 3 humans; an explicit `humanCount` with a side change is kept; a change without a side change keeps the base count.
- First visit: with no saved name, `approved()` opens the name dialog and not the look picker; answering it opens the look picker; then the practice offer; a second `approved()` with a saved name opens none of them.
- Menu: `#menu-new` opens `#mode-dialog`; clicking a card calls `onCreate` with its mode, saves `aah.mode` and closes the screen; reopening focuses that card.
- App: after a card's create, the first host `lobby` with the other mode sends one `config` with the picked `infiltratorSide` and that mode's minimum `humanCount`; a guest's lobby or a second lobby sends nothing.
- Join without a saved name opens the name dialog and sends `join` after it closes.
