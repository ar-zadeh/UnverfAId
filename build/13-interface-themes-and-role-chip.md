# 13 — Interface themes and the role chip

## Kiro implementation scope

Build two new interface looks next to the current one, a first-visit picker that lets the player choose,
an "Interface style" setting, and the shrinking role card. Everything here is client-only: no protocol,
server, scene or audio change. Do not touch the tutorial voice folder and do not re-record anything.

Done means: the three looks work in game and in practice, the main menu looks the same under every look,
the picker opens on a first visit before the practice invitation, the role card shrinks to a chip 15 seconds
after the identity card is dismissed, typecheck and tests pass, and the tests in section 8 exist.

## 1. Overview

| Look | Id | Reference art | Idea |
| --- | --- | --- | --- |
| Lamplight | `lamplight` | the current look | Warm brass on dark glass. Unchanged by this spec. |
| Crimson | `crimson` | `assets/reference/hud-and-mockups/06-crimson-silence.png` | Clean and simple. Near-black glass panels, white Inter/Montserrat type, one red edge on what matters (phase chip, role, speech bubbles, turn banner, main buttons). No bar across the top: the controls float on the room. |
| Phosphor | `phosphor` | `assets/reference/hud-and-mockups/07-phosphor-hover-actions.png` | An old green terminal like the machines around the room. One green on near black, Share Tech Mono with a faint glow, VT323 for big numbers, square outlined boxes, a bright green fill for main actions, and a monitor frame with bracketed corners around the game screen. |

Rules that hold for every look:

- **The 3D room never changes.** Themes restyle DOM only: panels, buttons, inputs, name tags, speech bubbles, badges, captions, banners, toasts, the identity and game-over cards, the coach and the guided practice cards.
- **The main menu never changes.** The landing page (`#landing`), its dialogs (`.room-dialog`: the New game / Join dialog and Settings, including when Settings is opened from inside a game), the account buttons (`.account-controls`) and the access screens (`.access-gate`, `.access-review`) keep the original look under every theme. The practice invitation (`.practice-welcome`) belongs to practice and *is* themed.
- The lobby is themed.
- State colours always survive: the red raised hand in the final vote, Erase/Suggest/Immune order buttons, the team colour on the identity card, toast severity edges, the challenge amber.

## 2. Preference

Add `uiTheme` to the per-device preferences (`aah.preferences`, build/07 section 12):

```ts
export type UiTheme = 'lamplight' | 'crimson' | 'phosphor';
export const UI_THEME_IDS: readonly UiTheme[] = ['lamplight', 'crimson', 'phosphor'];
// in Preferences:
/** Null until the player picks one on the first visit; Lamplight is shown meanwhile. */
uiTheme: UiTheme | null;
```

Default `null`. On read, keep the stored value only if it is one of `UI_THEME_IDS`; anything else becomes `null`.

## 3. Applying the theme (`uiTheme.ts`)

New module `src/client/uiTheme.ts`:

- `UI_THEMES` (order matters, it is the picker order):
  - `lamplight`, name **Lamplight**, blurb "Warm brass on dark glass. The original look."
  - `crimson`, name **Crimson**, blurb "Clean and simple. Quiet glass panels with one red edge for what matters."
  - `phosphor`, name **Phosphor**, blurb "A green terminal screen, like the old machines around the room."
- `currentUiTheme()` = the look being previewed in the open picker, else the saved `uiTheme`, else `'lamplight'`.
- `applyUiTheme()` sets `document.documentElement.dataset.uiTheme = currentUiTheme()` and the `<meta name="theme-color">` content: lamplight `#101b20`, crimson `#0b0b0c`, phosphor `#020a04`.
- Call `applyUiTheme()` once at module load (before any screen shows) and on every preference change.

## 4. Choosing a look

### 4.1 The picker dialog

A `<dialog class="theme-picker">` appended inside `#app` (it must be inside the app root so it is shown after sign-in). Markup:

```html
<dialog class="theme-picker" aria-labelledby="theme-picker-title" aria-describedby="theme-picker-lede">
  <p class="eyebrow">Before you take a seat</p>
  <h2 id="theme-picker-title">Which look do you like best?</h2>
  <p id="theme-picker-lede" class="theme-picker-lede">Pick the style of the panels, buttons and speech bubbles. The room itself stays the same. Click one to see it in the previews; you can switch any time in Settings.</p>
  <fieldset class="theme-options">
    <legend class="visually-hidden">Interface style</legend>
    <!-- one per UI_THEMES entry, in order -->
    <label class="theme-option" data-theme-option="{id}">
      <input type="radio" name="ui-theme" value="{id}" />
      {PREVIEW}
      <span class="theme-option-text"><b>{name}</b><small>{blurb}</small></span>
    </label>
  </fieldset>
  <div class="theme-picker-actions"><button class="primary" data-theme-confirm>Use {name of the selected look}</button></div>
</dialog>
```

`{PREVIEW}` is the same miniature table for every option; the CSS draws it in that option's look, so the three can be compared side by side. `{roomShot}` is `new URL('./assets/theme-preview-room.jpg', import.meta.url).href` (the file is in `assets/runtime/client-assets/`, a 640×400 shot of the room with the interface hidden):

```html
<span class="tp-shot" aria-hidden="true">
  <img class="tp-room" src="{roomShot}" alt="" />
  <span class="tp-top"><span class="tp-chip"><svg viewBox="0 0 16 16"><path d="M8 1.5 13.5 3.6v4c0 3.3-2.3 5.7-5.5 6.9C4.8 13.3 2.5 10.9 2.5 7.6v-4Z" /></svg>Hunter</span><span class="tp-day">Day 2</span></span>
  <span class="tp-bubble"><b>Birch</b>i remember how cold it was that morning</span>
  <span class="tp-reacts"><span>Thumbs up</span><span>Thumbs down</span></span>
  <span class="tp-clock"><small>Discussion</small>00:18</span>
  <span class="tp-draft"><span>Draft a reply…</span><i>Send</i></span>
</span>
```

Behaviour:

- `open(onDone?)`: select `currentUiTheme()`, `showModal()`, focus the selected radio.
- Selecting a radio (the dialog's `change` event): becomes the previewed look, `applyUiTheme()` runs at once (the game screens and the picker itself re-skin; the main menu behind it does not, by section 1), the radios are re-checked and the button reads "Use Crimson" etc.
- The button closes the dialog. Escape also closes it. **On close, for any reason**, stop previewing, save `uiTheme` = the selected look, then call `onDone` once.
- `isOpen` getter returns `dialog.open`.

### 4.2 When it opens

In the sign-in approval handler (`approved` in `app.ts`), replace the single "first visit with no room → open the practice invitation" line with:

1. If the player has a room to return to, or the picker is already open: do nothing (never interrupt a live seat).
2. Else if `uiTheme` is `null`: open the picker, and when it is done, open the practice invitation if the tutorial has not been seen yet (and there is still no room).
3. Else if the tutorial has not been seen: open the practice invitation, as today.

Players who had already played before this change have `uiTheme` `null`, so they see the picker once, the next time they reach the start page.

### 4.3 Settings

In the Settings dialog, directly after the CRT screen row, add:

```html
<div class="setting-row setting-theme"><span><strong>Interface style</strong><small>The look of the panels, buttons and speech bubbles. <button id="settings-theme-compare" class="link small" type="button">Compare them side by side</button></small></span><select id="settings-theme" aria-label="Interface style"><option value="lamplight">Lamplight</option><option value="crimson">Crimson</option><option value="phosphor">Phosphor</option></select></div>
```

- `change` on `#settings-theme` saves `uiTheme` (the look applies at once).
- When the menu syncs its controls from preferences, set `#settings-theme` to `currentUiTheme()`.
- `#settings-theme-compare` opens the picker (on top of Settings).

## 5. Styles

### 5.1 Fonts

Extend the Google Fonts link in the page head to:

```
https://fonts.googleapis.com/css2?family=Cinzel:wght@400;500;600;700&family=Inter:wght@400;500;600;700;800&family=Montserrat:wght@600;700;800&family=Pirata+One&family=Share+Tech+Mono&family=VT323&display=swap
```

### 5.2 Files and order

Create `src/client/themes/picker.css`, `src/client/themes/crimson.css` and `src/client/themes/phosphor.css` with exactly the contents of appendices A, B and C. Load them after every existing stylesheet (append three `@import` lines at the end of the stylesheet entry, after `extras-onboarding.css`; the practice stylesheet may load later, which is fine because the theme rules for practice use higher specificity).

The files use native CSS nesting. Check the production build: the bundled CSS must contain flattened selectors such as `:root[data-ui-theme=phosphor] .bubble.typing{…}` and `:where(:root[data-ui-theme=crimson]) button{…}`.

### 5.3 How the rules are layered (keep this when adding rules later)

- **Tokens** (`--bg`, `--panel`, `--panel-border`, `--text`, `--muted`, `--accent`, `--danger`, `--ok`, `--info`, `--radius`, plus private `--cr-*` / `--ph-*`) and the root font are set on `:root[data-ui-theme='…']`.
- **Plain controls** (button, input, select, textarea, checkbox, scrollbars) sit under `:where(:root[data-ui-theme='…'])`, so they weigh no more than a bare element selector and every specific state rule in the existing stylesheets still wins.
- **Component rules** use the full `:root[data-ui-theme='…']` prefix so they beat the base styles.
- **The main menu is exempt**: a rule on `:root[data-ui-theme='…'] :is(#landing, .room-dialog, .account-controls, .access-gate, .access-review)` restores the original tokens, font and `text-shadow: none`, and every generic rule carries `:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *))`. No theme rule targets a landing or dialog class.
- Never set the `border-color` shorthand on `.card`, `.panel` or `.toast` (it would wipe the identity card's team colour and the toast severity edge), and restyle `.vote-answer button.chosen` only with `:not([data-hand='up'])`, so the raised hand stays red.

### 5.4 The practice card title

This build styles the practice card title by its id (`#practice-title`), which outranks the class rules for `.practice-card h2` in appendices B and C, so the title would keep the Lamplight cream serif under both new looks. Add one rule to the end of the main `:root[data-ui-theme='…'] { … }` block in each file:

```css
/* crimson.css */
  & #practice-title { color: #fff; font-family: var(--cr-display); font-size: 1.3rem; font-weight: 700; letter-spacing: -0.02em; }
/* phosphor.css */
  & #practice-title { color: var(--ph-hi); font-family: var(--ph-font); font-size: 1.3rem; font-weight: 400; letter-spacing: 0.04em; text-transform: uppercase; }
```

Expected result: in Crimson the title is white Montserrat, in Phosphor it is pale green Share Tech Mono in capitals, like the other headings of each look.

## 6. The role chip

> **Changed by [build/14](14-role-cards-and-speaking-order.md) section 2.3:** dismissing the dealt card now shrinks the role card to the chip at once; the 15-second countdown below applies only when no card was dealt (a reload mid-game).

The role card (build/07 section 7.5) opens big, then shrinks to a small chip with the role name, as in the reference art. This applies under all three looks.

### 6.1 Markup

`roleCardHtml` now returns a chip followed by the existing card, wrapped twice:

```html
<button class="role-chip" type="button" title="Show your role card"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5 13.5 3.6v4c0 3.3-2.3 5.7-5.5 6.9C4.8 13.3 2.5 10.9 2.5 7.6v-4Z" /></svg><span>{label}</span></button>
<div class="role-details"><div class="role-sheet">{everything the card showed before}</div></div>
```

- `{label}`: "Mastermind" for the Mastermind, else `roleTitle(role)` ("Hunter", "Infiltrator", "Guardian", "Examiner"), plus " · out" when you are eliminated. Spectators: "Spectating".
- The `▾` button keeps class `collapse`; change its title to "Shrink to your role name" and its aria-label to "Shrink the role card".

### 6.2 Behaviour

Class `collapsed` on `#role-card` means "shown as the chip".

- `ROLE_CARD_OPEN_MS = 15_000` (exported).
- **Arming**: once per game, when the role card renders **and the identity card is not showing**, start a 15-second timer. Also arm when the identity card is dismissed. Arming is a no-op if already armed this game, or in practice mode.
- **Timer fires**: if the coach (`#coach`) is visible, try again in 3 seconds (a tip may be pointing at the card); otherwise add `collapsed`.
- **Player choice wins**: clicking the chip (anywhere inside `.role-chip`) removes `collapsed`; clicking `▾` adds it. Either one cancels any pending timer and counts as armed, so the countdown never overrides the player afterwards. Keep `aria-expanded` on `▾` in step.
- **Reset**: when a new game's `intro` phase begins, and when practice mode is switched on or off: cancel the timer, clear the armed flag, remove `collapsed`. Practice therefore always shows the whole card (its first lesson points at Find me).
- Hover or keyboard focus inside the chip shows the whole card below it (CSS, section 6.3); the `collapsed` class does not change on hover.

### 6.3 Styles

Replace the old rule that hid everything but the `h3` of a collapsed card with this block (in the stylesheet that holds the role card rules). It uses the tokens, so each look draws the chip in its own colours:

```css
/* The role card opens big, then shrinks to a chip with the role name (build/13 section 6).
   Hovering the chip shows the whole card below it; clicking the chip keeps it open. */
#role-card .role-chip { display: none; }
#hud #role-card.collapsed { width: auto; padding: 0; background: transparent; border-color: transparent; box-shadow: none; backdrop-filter: none; }
#hud #role-card.collapsed .role-chip {
  display: inline-flex; align-items: center; gap: 8px; padding: 8px 16px 8px 13px;
  border: 1px solid var(--panel-border); border-left: 3px solid var(--accent); border-radius: 10px;
  background: var(--panel); color: var(--text); font-size: 0.95rem; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase;
  box-shadow: 0 8px 24px #0006; backdrop-filter: blur(12px);
}
#hud #role-card.collapsed .role-chip svg { width: 17px; height: 17px; fill: none; stroke: var(--accent); stroke-width: 1.5; }
#role-card.collapsed .role-details { display: none; position: absolute; top: 100%; left: 0; width: 280px; padding-top: 8px; }
#role-card.collapsed:hover .role-details,
#role-card.collapsed:focus-within .role-details { display: block; animation: surface-in 0.18s ease-out; }
#role-card.collapsed .role-sheet {
  padding: 14px 16px; border: 1px solid var(--panel-border); border-left: 3px solid var(--accent); border-radius: var(--radius);
  background: var(--panel); box-shadow: 0 16px 40px #0008; backdrop-filter: blur(14px);
}
#role-card.collapsed .collapse { display: none; }
```

`#hud #role-card.collapsed` uses two ids on purpose: it must beat the Crimson rule that puts a red left edge on the open card. `.role-details` has an 8 px transparent top padding so the pointer can travel from the chip to the card without the hover dropping.

### 6.4 Copy

The first step of the intro tour (target `#role-card`, title "Your role card") now reads:

"Who you are, what you look like, your role and your team. After a few seconds it shrinks to a small chip with your role; hover it to read the card again, or click it to keep it open. <b>Find me</b> swings the camera back to your character whenever you lose it."

## 7. Verify by eye

With each of the three looks: the picker on a fresh profile (cleared storage), the start page and Settings (must look identical in all three), a practice discussion with a speech bubble, name tags and the action panel, the tutorial card, and the role chip with its hover card. Compare Crimson and Phosphor with the two reference images.

## 8. Tests

- Preferences: `uiTheme` defaults to `null`, keeps a valid id, drops an unknown value.
- First entry: with `uiTheme` `null` and the tutorial unseen, approval opens the picker and not the practice invitation; when the picker finishes, the invitation opens once. With a saved look, the invitation opens directly. With a room to return to, neither opens.
- Role chip (fake timers): stays open for 15 s then gains `collapsed`; arming twice does not restart the countdown; it waits while the identity card is showing and retries every 3 s while the coach is visible; a player click stops the countdown for good; practice never shrinks it and switching practice mode removes `collapsed`; a new game's intro reopens it and the countdown runs again.
- Any existing test that fakes a HUD for `setPracticeMode` must give it a role card element.

---


## Appendix A. `src/client/themes/picker.css`

```css
/* The first-visit choice of interface. The dialog follows the page's current look; each option
   draws the same little table in its own look, so the three can be compared side by side. */
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

.theme-picker {
  width: min(1060px, calc(100vw - 32px));
  max-height: calc(100dvh - 32px);
  overflow-y: auto;
  padding: 34px 36px 30px;
  color: var(--text);
  background: linear-gradient(160deg, #1c2a2e, #0f181b);
  border: 1px solid #c9b07c59;
  border-radius: 16px;
  box-shadow: 0 32px 120px #000d;
}
.theme-picker[open] { animation: surface-in 0.35s ease-out both; }
.theme-picker::backdrop { background: #02060599; backdrop-filter: blur(4px); }
.theme-picker h2 { margin: 0 0 10px; font: 400 2rem/1.15 Georgia, 'Times New Roman', serif; letter-spacing: -0.5px; }
.theme-picker .eyebrow { margin-bottom: 10px; }
.theme-picker-lede { max-width: 680px; margin: 0 0 24px; color: var(--muted); line-height: 1.6; }
.theme-options { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 18px; margin: 0; padding: 0; border: 0; min-width: 0; }
.theme-option {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 10px 10px 14px;
  border: 1px solid #ffffff1a;
  border-radius: 14px;
  background: #ffffff06;
  cursor: pointer;
  transition: border-color 160ms ease, background 160ms ease, transform 160ms ease;
}
.theme-option:hover { border-color: #ffffff40; transform: translateY(-2px); }
.theme-option input { position: absolute; opacity: 0; pointer-events: none; }
.theme-option:has(input:checked) { border-color: var(--pick, var(--accent)); background: #ffffff0d; box-shadow: 0 0 0 1px var(--pick, var(--accent)), 0 0 34px color-mix(in srgb, var(--pick, var(--accent)) 25%, transparent); }
.theme-option:has(input:focus-visible) { outline: 2px dashed #ffffffa0; outline-offset: 5px; }
.theme-option-text { display: block; padding: 0 4px; }
.theme-option-text b { display: flex; align-items: center; gap: 8px; font-size: 1.05rem; }
.theme-option-text b::after { content: 'Selected'; display: none; margin-left: auto; padding: 1px 8px; border-radius: 999px; background: var(--pick, var(--accent)); color: #111; font-size: 0.66rem; letter-spacing: 0.08em; text-transform: uppercase; }
.theme-option:has(input:checked) .theme-option-text b::after { display: inline-block; }
.theme-option-text small { display: block; margin-top: 4px; color: var(--muted); font-size: 0.82rem; line-height: 1.45; }
.theme-picker-actions { display: flex; justify-content: flex-end; margin-top: 24px; }
.theme-picker-actions .primary { min-width: 200px; min-height: 46px; font-size: 1rem; }
.theme-option[data-theme-option='lamplight'] { --pick: #e6bd78; }
.theme-option[data-theme-option='crimson'] { --pick: #ff3b42; }
.theme-option[data-theme-option='phosphor'] { --pick: #8dff5f; }

/* ---- The miniature table ---- */
.tp-shot { position: relative; display: block; aspect-ratio: 16 / 10; overflow: hidden; border-radius: 9px; background: #050605; font-size: 9px; line-height: 1.3; container-type: inline-size; }
.theme-option:not([data-theme-option='phosphor']) .tp-shot { text-shadow: none; }
.tp-room { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; filter: brightness(0.82); }
.tp-shot > span { position: absolute; display: flex; align-items: center; }
.tp-top { top: 6%; left: 5%; gap: 7px; }
.tp-chip { display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; }
.tp-chip svg { width: 10px; height: 10px; fill: none; stroke: currentColor; stroke-width: 1.6; }
.tp-shot > .tp-bubble { top: 17%; left: 50%; transform: translateX(-50%); flex-direction: column; align-items: flex-start; width: max-content; max-width: 70%; padding: 5px 9px; }
.tp-bubble b { display: block; font-size: 0.9em; }
.tp-reacts { top: 40%; left: 50%; transform: translateX(-50%); gap: 6px; }
.tp-reacts span { padding: 3px 8px; white-space: nowrap; }
.tp-clock { top: 55%; left: 50%; transform: translateX(-50%); flex-direction: column; font-size: 2.1em; line-height: 1; }
.tp-clock small { font-size: 0.32em; letter-spacing: 0.2em; text-transform: uppercase; margin-bottom: 3px; }
.tp-draft { bottom: 6%; left: 50%; transform: translateX(-50%); width: 60%; justify-content: space-between; gap: 8px; padding: 4px 4px 4px 9px; }
.tp-draft i { font-style: normal; padding: 3px 9px; }

/* Lamplight: warm brass on dark teal glass, cream speech bubbles. */
[data-theme-option='lamplight'] .tp-shot { font-family: 'Segoe UI', system-ui, sans-serif; color: #eeeae1; }
[data-theme-option='lamplight'] .tp-chip { border-radius: 999px; background: #162328ee; border: 1px solid #e6bd7840; color: #e6bd78; }
[data-theme-option='lamplight'] .tp-day { color: #e6bd78; font-weight: 600; text-shadow: 0 1px 4px #000; }
[data-theme-option='lamplight'] .tp-bubble { border-radius: 10px; background: #f3eee3; color: #14161d; box-shadow: 0 4px 12px #0008; }
[data-theme-option='lamplight'] .tp-bubble b { color: #9a6614; text-transform: uppercase; letter-spacing: 0.06em; font-size: 0.8em; }
[data-theme-option='lamplight'] .tp-reacts span { border-radius: 6px; background: #273b40; border: 1px solid #bdcfc426; }
[data-theme-option='lamplight'] .tp-clock { color: #e6bd78; font-family: ui-monospace, 'Cascadia Mono', Consolas, monospace; text-shadow: 0 2px 8px #000; }
[data-theme-option='lamplight'] .tp-clock small { font-family: 'Segoe UI', system-ui, sans-serif; color: #eeeae1; }
[data-theme-option='lamplight'] .tp-draft { border-radius: 9px; background: #162328f2; border: 1px solid #bdcfc426; color: #a3b1b0; }
[data-theme-option='lamplight'] .tp-draft i { border-radius: 5px; background: linear-gradient(135deg, #efd19b, #e6bd78); color: #1a1400; font-weight: 600; }

/* Crimson: dark glass, white type, a red edge on what matters. */
[data-theme-option='crimson'] .tp-shot { font-family: 'Inter', 'Segoe UI', system-ui, sans-serif; color: #f4f4f5; }
[data-theme-option='crimson'] .tp-chip { border-radius: 6px; background: #141416d9; border: 1px solid #ffffff1f; border-left: 2px solid #e3262c; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; }
[data-theme-option='crimson'] .tp-day { padding-left: 7px; border-left: 1px solid #ffffff38; color: #d4d4d8; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; text-shadow: 0 1px 4px #000; }
[data-theme-option='crimson'] .tp-bubble { border-radius: 7px; background: #141416e6; border: 1px solid #ffffff1a; border-left: 2px solid #e3262c; }
[data-theme-option='crimson'] .tp-bubble b { display: flex; align-items: center; gap: 4px; letter-spacing: 0.06em; text-transform: uppercase; }
[data-theme-option='crimson'] .tp-bubble b::before { content: ''; width: 5px; height: 5px; border-radius: 50%; background: #ff3b42; }
[data-theme-option='crimson'] .tp-reacts span { border-radius: 6px; background: #141416d9; border: 1px solid #ffffff2a; }
[data-theme-option='crimson'] .tp-clock { font-family: 'Montserrat', 'Inter', sans-serif; font-weight: 700; text-shadow: 0 2px 10px #000; }
[data-theme-option='crimson'] .tp-clock small { font-family: 'Inter', sans-serif; font-weight: 500; color: #d4d4d8; }
[data-theme-option='crimson'] .tp-draft { border-radius: 8px; background: #141416e0; border: 1px solid #ffffff2a; color: #a1a1aa; }
[data-theme-option='crimson'] .tp-draft i { border-radius: 5px; background: #e3262c; color: #fff; font-weight: 600; }

/* Phosphor: one green, a terminal font and a faint glow, like the machines on the walls. */
[data-theme-option='phosphor'] .tp-shot { font-family: 'Share Tech Mono', ui-monospace, monospace; color: #b9ff95; text-shadow: 0 0 5px #8dff5f66; }
[data-theme-option='phosphor'] .tp-shot::after { content: ''; position: absolute; inset: 0; background: repeating-linear-gradient(to bottom, #00000026 0 1px, transparent 1px 3px); pointer-events: none; }
[data-theme-option='phosphor'] .tp-room { filter: brightness(0.7) sepia(0.35) hue-rotate(55deg) saturate(1.2); }
[data-theme-option='phosphor'] .tp-chip { border-radius: 3px; background: #031008e6; border: 1px solid #8dff5f; text-transform: uppercase; letter-spacing: 0.08em; }
[data-theme-option='phosphor'] .tp-day { padding-left: 7px; border-left: 1px solid #8dff5f80; text-transform: uppercase; letter-spacing: 0.08em; }
[data-theme-option='phosphor'] .tp-bubble { border-radius: 3px; background: #031008eb; border: 1px solid #8dff5f; }
[data-theme-option='phosphor'] .tp-bubble b { text-transform: uppercase; letter-spacing: 0.08em; }
[data-theme-option='phosphor'] .tp-bubble b::before { content: '▶ '; font-size: 0.8em; }
[data-theme-option='phosphor'] .tp-reacts span { border-radius: 3px; background: #031008e6; border: 1px solid #8dff5fb3; text-transform: uppercase; letter-spacing: 0.06em; }
[data-theme-option='phosphor'] .tp-reacts span:first-child { background: #8dff5f; color: #04140a; text-shadow: none; }
[data-theme-option='phosphor'] .tp-clock { font-family: 'VT323', 'Share Tech Mono', monospace; font-size: 2.7em; color: #c6ffa8; text-shadow: 0 0 8px #8dff5f; }
[data-theme-option='phosphor'] .tp-clock small { font-family: 'Share Tech Mono', monospace; font-size: 0.26em; letter-spacing: 0.14em; }
[data-theme-option='phosphor'] .tp-draft { border-radius: 3px; background: #031008e6; border: 1px solid #8dff5fb3; text-transform: uppercase; letter-spacing: 0.06em; }
[data-theme-option='phosphor'] .tp-draft i { border-radius: 2px; background: #8dff5f; color: #04140a; text-shadow: none; }
```

## Appendix B. `src/client/themes/crimson.css`

```css
/* Crimson: clean, simple and quiet. Dark glass panels, white type, and one red edge on what matters:
   your role, who is speaking, your turn and the main button. The 3D room is untouched. */

/* ---- Tokens and plain controls (kept at element weight so every specific state still wins) ---- */
:root[data-ui-theme='crimson'] {
  --bg: #0b0b0c;
  --panel: rgba(17, 17, 19, 0.84);
  --panel-border: rgba(255, 255, 255, 0.1);
  --text: #f4f4f5;
  --muted: #a1a1aa;
  --accent: #ff4a50;
  --danger: #ff5a5f;
  --ok: #3ddc97;
  --info: #a1a1aa;
  --radius: 12px;
  --cr-red: #e3262c;
  --cr-red-hi: #ff4a50;
  --cr-glass: rgba(16, 16, 18, 0.82);
  --cr-line: rgba(255, 255, 255, 0.1);
  --cr-line-hi: rgba(255, 255, 255, 0.22);
  --cr-font: 'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif;
  --cr-display: 'Montserrat', 'Inter', 'Segoe UI', sans-serif;
  font-family: var(--cr-font);
}
/* The main menu keeps its original look in every theme: the start page, its dialogs, the account buttons and the access screens. */
:root[data-ui-theme='crimson'] :is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) {
  --bg: #101b20;
  --panel: rgba(22, 35, 40, 0.95);
  --panel-border: rgba(189, 207, 196, 0.15);
  --text: #eeeae1;
  --muted: #a3b1b0;
  --accent: #e6bd78;
  --danger: #ff5a5f;
  --ok: #4ade80;
  --info: #60a5fa;
  --radius: 16px;
  font-family: 'Segoe UI', system-ui, -apple-system, Roboto, sans-serif;
  text-shadow: none;
}
:where(:root[data-ui-theme='crimson']) {
  & :where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *))::selection { background: #e3262c66; color: #fff; }
  & *:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { scrollbar-color: #3f3f46 #0b0b0c; }
  & button:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: rgba(255, 255, 255, 0.06); border: 1px solid var(--cr-line); border-radius: 10px; color: var(--text); font-weight: 500; }
  & button:hover:not(:disabled):where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: rgba(255, 255, 255, 0.12); border-color: var(--cr-line-hi); }
  & button.primary:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: var(--cr-red); border-color: transparent; color: #fff; font-weight: 600; }
  & button.primary:hover:not(:disabled):where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: var(--cr-red-hi); box-shadow: 0 6px 24px rgba(227, 38, 44, 0.35); }
  & button.link:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)), & button.link:hover:not(:disabled):where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: none; border: 0; color: var(--text); text-decoration-color: rgba(255, 255, 255, 0.4); }
  & button.round:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { color: var(--text); border-color: var(--cr-line); }
  & :is(input, select, textarea):where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: rgba(0, 0, 0, 0.38); border: 1px solid var(--cr-line); border-radius: 10px; color: var(--text); }
  & :is(input, select, textarea):focus:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { outline: 2px solid rgba(255, 74, 80, 0.55); outline-offset: 1px; }
  & :is(button, summary, input, select, textarea):focus-visible:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { outline: 2px solid var(--cr-red-hi); outline-offset: 3px; }
  & input:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *))::placeholder, & textarea:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *))::placeholder { color: #71717a; }
  & input[type='checkbox']:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)), & input[type='range']:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { accent-color: var(--cr-red); }
  & select option:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: #18181b; }
}

:root[data-ui-theme='crimson'] {
  /* Every display face becomes one clean family. */
  & :is(h1, h2, h3, .banner, .icebreaker-question, .practice-welcome h2, .practice-card h2, .practice-launch p, .theme-picker h2):where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { font-family: var(--cr-display); }
  & :is(.code, #timer, #turn-clock, .practice-kicker, .practice-preview li, .practice-rate, .practice-counter, .practice-chapter span, .icebreaker-question span):where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { font-family: var(--cr-font); }
  & .practice-preview li:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *))::after, & .practice-chapter[data-kind='done']:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *))::before { font-family: var(--cr-font); }
  & .eyebrow:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { color: var(--cr-red-hi); }
  & .section-label:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { color: var(--muted); }
  & .code:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { color: var(--text); font-weight: 700; }
  & .pill:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: rgba(255, 255, 255, 0.07); }
  & .card:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: #121214f2; border-radius: 16px; box-shadow: 0 24px 80px #000a; }
  & .panel:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: var(--cr-glass); border-radius: 12px; box-shadow: 0 10px 30px #0006; backdrop-filter: blur(14px); }
  & .overlay:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: rgba(0, 0, 0, 0.62); }

  /* Lobby */
  & #lobby { background: radial-gradient(ellipse at 50% -20%, #e3262c1f, transparent 60%), #0b0b0c; }
  & .table-invite { border-color: var(--cr-line); border-left: 3px solid var(--cr-red); background: rgba(255, 255, 255, 0.03); }
  & .players li { background: rgba(255, 255, 255, 0.05); border-color: var(--cr-line); }
  & .players li::before { background: var(--ok); }
  & .config { background: rgba(0, 0, 0, 0.3); border-color: var(--cr-line); }
  & :is(.advanced-config, .ai-model-mix) summary { color: #d4d4d8; }

  /* ---- In game: nothing frames the room; the controls float on it ---- */
  & #topbar { background: transparent; border-color: transparent; box-shadow: none; text-shadow: 0 1px 6px #000; }
  & #phase { padding: 6px 14px; border: 1px solid var(--cr-line); border-left: 3px solid var(--cr-red); border-radius: 8px; background: var(--cr-glass); color: #fff; font-size: 0.78rem; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; backdrop-filter: blur(10px); }
  & #timer { color: #fff; font: 700 1.35rem var(--cr-display); }
  & #timer.urgent { color: var(--cr-red-hi); }
  & #topbar .toggle { color: #d4d4d8; }
  & #topbar button { background: var(--cr-glass); backdrop-filter: blur(10px); }
  & #topbar button:hover:not(:disabled) { background: rgba(40, 40, 44, 0.9); }
  & .table-code-button > span { color: #a1a1aa; }

  & #turn-banner { padding: 9px 20px; border: 1px solid var(--cr-line); border-left: 3px solid var(--cr-red); border-radius: 12px; background: var(--cr-glass); box-shadow: 0 10px 30px #0008; font-size: 1.15rem; font-weight: 700; backdrop-filter: blur(14px); }
  & #turn-banner .typing-dots, & #turn-clock { color: var(--cr-red-hi); }
  & #turn-clock { font-family: var(--cr-display); }
  & #turn-banner[data-state='mine'] { border-color: var(--cr-red-hi); background: var(--cr-red); color: #fff; }
  & #turn-banner[data-state='mine'] #turn-clock { color: #fff; }
  & #turn-banner[data-state='challenge'] { border-left-color: #f59e0b; }
  & #turn-wait { border-left-color: var(--cr-line-hi); color: #a1a1aa; }

  & #role-card { border-left: 3px solid var(--cr-red); }
  & #role-card .you-name { color: #fff; font-family: var(--cr-display); font-weight: 700; }
  & #role-card .you-chip { background: var(--cr-red); color: #fff; font-weight: 700; }
  & #role-card .role { font-size: 0.78rem; letter-spacing: 0.08em; text-transform: uppercase; }
  & #role-card .role.hunter { color: #86efac; }
  & #role-card .role.infiltrator { color: #ff8a8e; }
  & #role-card p { color: #c4c4cc; }
  & #action .hint { color: #c4c4cc; }
  & #action .hint b { color: #fff; }
  & .vote-answer button.chosen:not([data-hand='up']), & #action .challenge-grant button.chosen:not([data-grant='keep']) { background: rgba(255, 255, 255, 0.14); border-color: #d4d4d8; }
  & .order-button.suggest { background: rgba(255, 74, 80, 0.1); border-color: var(--cr-red-hi); color: #ffd4d6; }
  & .order-button.suggest:hover:not(:disabled) { background: rgba(255, 74, 80, 0.2); }

  & #compose { padding: 12px 14px; border-radius: 14px; }
  & #compose textarea { background: rgba(0, 0, 0, 0.3); border-color: transparent; border-radius: 10px; }
  & #compose.my-turn, & #compose.edited { border-color: var(--cr-red); box-shadow: 0 0 0 1px var(--cr-red), 0 0 34px rgba(227, 38, 44, 0.35), 0 10px 40px #0006; }
  & #compose.sent { border-color: var(--ok); box-shadow: 0 0 0 1px var(--ok), 0 0 24px rgba(61, 220, 151, 0.25); }
  & .icebreaker-question span { color: var(--cr-red-hi); }

  & .banner { background: rgba(14, 14, 16, 0.92); border: 1px solid var(--cr-line); border-top: 2px solid var(--cr-red); border-radius: 12px; font: 600 1.15rem/1.45 var(--cr-display); box-shadow: 0 16px 50px #000a; }
  & .banner.win { border-top-color: var(--ok); }
  & .toast { background: var(--cr-glass); border-radius: 10px; backdrop-filter: blur(12px); }
  & .toast.warn { border-left-color: #f59e0b; }
  & .caption { background: rgba(14, 14, 16, 0.88); border-left: 3px solid var(--cr-red); border-radius: 10px; color: #f4f4f5; }
  & .caption b { color: #fff; }
  & .coach-card, & .coach-card::before { background: #151517; border-color: var(--cr-line-hi); }

  /* ---- Labels in the room ---- */
  & .tag { padding: 3px 10px; background: rgba(14, 14, 16, 0.84); border: 1px solid var(--cr-line); border-radius: 7px; color: #f4f4f5; font-size: 12px; font-weight: 600; letter-spacing: 0.02em; box-shadow: 0 3px 12px #0006; }
  & .tag.me { border-color: var(--cr-red-hi); color: #fff; box-shadow: 0 0 0 1px var(--cr-red), 0 0 16px rgba(227, 38, 44, 0.45); }
  & .tag .you { background: var(--cr-red); color: #fff; font-weight: 700; }
  & .tag.typing { background: var(--cr-red); border-color: var(--cr-red-hi); color: #fff; box-shadow: 0 0 0 3px rgba(227, 38, 44, 0.3), 0 0 22px rgba(227, 38, 44, 0.6); }
  & .tag.typing .you { background: #fff; color: var(--cr-red); }
  & .tag.typing .swatch { box-shadow: 0 0 0 1.5px #fff; }
  & .bubble { padding: 9px 13px; background: rgba(16, 16, 18, 0.93); border: 1px solid var(--cr-line-hi); border-left: 3px solid var(--cr-red); border-radius: 10px; color: #f4f4f5; font-size: 14px; line-height: 1.45; box-shadow: 0 10px 30px #000a; }
  & .bubble::after { border-top-color: rgba(16, 16, 18, 0.93); }
  & .bubble.pass { background: rgba(16, 16, 18, 0.9); border-left-color: #71717a; color: #a1a1aa; }
  & .bubble.pass::after { border-top-color: rgba(16, 16, 18, 0.9); }
  & .bubble.blocked { background: #2a0f11; border-color: var(--cr-red-hi); color: #ffc9cb; }
  & .bubble.blocked::after { border-top-color: #2a0f11; }
  & .bubble.typing { background: var(--cr-red); border-color: var(--cr-red-hi); color: #fff; }
  & .bubble.typing::after { border-top-color: var(--cr-red); }
  & .bubble-tag { color: var(--cr-red-hi); }
  & .badge { background: rgba(16, 16, 18, 0.92); border: 1px solid var(--cr-line-hi); color: #fff; }
  & .badge.thumbs-up { background: #15803d; border-color: #4ade80; }
  & .badge.thumbs-down { background: #b91c1c; border-color: #ff8a8e; }

  /* ---- Guided practice ---- */
  & .practice-guide { --gold: #ff4a50; --gold-hi: #ffffff; --gold-deep: #c81e24; --ink: #121214; }
  & .practice-welcome { color: #e4e4e7; background: #111113; border-color: var(--cr-line-hi); border-radius: 16px; box-shadow: 0 32px 120px #000e, 0 0 0 1px #000a; }
  & .practice-welcome-art::before { background: linear-gradient(180deg, #11111366 0%, #11111300 28%, #11111300 52%, #111113e8 92%, #111113 100%), linear-gradient(90deg, #111113b3 0%, #11111340 46%, #11111300 70%); }
  & .practice-kicker { color: #a1a1aa; }
  & .practice-welcome h2 { color: #fff; font-weight: 800; letter-spacing: -0.02em; }
  & .practice-period { color: var(--cr-red-hi); }
  & #practice-welcome-description { color: #c4c4cc; }
  & .practice-preview li { border-color: var(--cr-line); background: rgba(255, 255, 255, 0.03); }
  & .practice-preview li::after { color: #ff4a5099; }
  & .practice-preview-icon { background: rgba(255, 74, 80, 0.1); box-shadow: inset 0 0 0 1px rgba(255, 74, 80, 0.35); }
  & .practice-preview b, & .practice-expectation b { color: #fff; }
  & .practice-preview-text { color: #a1a1aa; }
  & .practice-welcome-inner > .practice-expectation { background: rgba(255, 255, 255, 0.04); }
  & .practice-guide .practice-welcome-actions .primary { box-shadow: 0 12px 34px rgba(227, 38, 44, 0.3); }
  & .practice-guide .practice-jump-list button { border-color: var(--cr-line-hi); background: rgba(255, 255, 255, 0.04); color: #e4e4e7; }
  & .practice-guide .practice-jump-list button:hover { background: rgba(255, 74, 80, 0.12); border-color: var(--cr-red-hi); }
  & .practice-guide .practice-welcome-actions [data-practice-restart] { border-color: rgba(255, 74, 80, 0.5); color: #ffd4d6; }
  & .practice-guide .practice-welcome-actions [data-practice-restart]:hover { background: rgba(255, 74, 80, 0.1); color: #fff; }
  & .practice-welcome-inner > .practice-welcome-live, & .practice-live { color: #ffd4d6; }
  & .practice-live { background: rgba(255, 74, 80, 0.1); }
  & .practice-spotlight::after { box-shadow: 0 0 24px 4px rgba(255, 255, 255, 0.22), inset 0 0 18px rgba(255, 255, 255, 0.08); }
  & .practice-hotspot::before, & .practice-hotspot::after { border-color: var(--cr-red-hi); box-shadow: 0 0 14px rgba(255, 74, 80, 0.6); }
  & .practice-card { color: #e4e4e7; background: rgba(18, 18, 20, 0.97); border-color: var(--cr-line-hi); border-radius: 14px; box-shadow: 0 24px 64px #000d, 0 0 0 1px #00000080; }
  & .practice-card::after { background: linear-gradient(90deg, transparent, var(--cr-red-hi), transparent); }
  & .practice-card::before { background: rgba(18, 18, 20, 0.97); border-color: var(--cr-line-hi); }
  & .practice-guide .practice-voice { border-color: var(--cr-line-hi); background: rgba(255, 255, 255, 0.06); color: #fff; }
  & .practice-guide .practice-voice:hover { background: rgba(255, 255, 255, 0.12); }
  & .practice-guide :is(.practice-rate, .practice-x) { border-color: var(--cr-line-hi); color: #d4d4d8; }
  & .practice-progress > span.current { box-shadow: 0 0 10px rgba(255, 74, 80, 0.45); }
  & .practice-progress > span::after { background: linear-gradient(90deg, var(--cr-red), var(--cr-red-hi)); }
  & .practice-chapter { color: #a1a1aa; }
  & .practice-chapter span { background: rgba(255, 74, 80, 0.16); color: #ffd4d6; }
  & .practice-card h2 { color: #fff; font-weight: 700; font-size: 1.3rem; letter-spacing: -0.02em; }
  & .practice-body { color: #a1a1aa; }
  & .practice-body > :first-child { color: #f4f4f5; }
  & .practice-body b { color: #ff8a8e; }
  & .practice-task { border-color: rgba(255, 74, 80, 0.55); background: linear-gradient(120deg, rgba(255, 74, 80, 0.16), rgba(255, 74, 80, 0.03) 75%); animation-name: crimson-call; }
  & .practice-task-icon { background: var(--cr-red); color: #fff; box-shadow: 0 0 16px rgba(227, 38, 44, 0.5); }
  & .practice-task-text { color: #fff; }
  & .practice-clock[data-state='running'] { color: #fff; }
  & .practice-guide .practice-nav [data-practice-next]:disabled { border-color: var(--cr-line-hi); color: #71717a; }
  & .practice-card.can-continue [data-practice-next]:not(:disabled) { box-shadow: 0 10px 28px rgba(227, 38, 44, 0.3); }
  & .practice-guide .practice-finish:not(.primary) { border-color: rgba(255, 74, 80, 0.5); color: #ffd4d6; }
  & .practice-launch { border-color: var(--cr-line-hi); background: rgba(255, 255, 255, 0.03); }
  & .practice-launch p { color: #fff; font-weight: 600; }

  /* ---- The look picker in this look ---- */
  & .theme-picker { background: #111113; border-color: var(--cr-line-hi); }
  & .theme-picker h2 { font-weight: 800; letter-spacing: -0.02em; }
}
@keyframes crimson-call { 0%, 100% { box-shadow: 0 0 0 0 #e3262c00; } 50% { box-shadow: 0 0 0 4px #e3262c1f, 0 0 24px #e3262c40; } }
```

## Appendix C. `src/client/themes/phosphor.css`

```css
/* Phosphor: an old green terminal, like the machines along the walls of the room. One green on near
   black, a monospaced face with a faint glow, square boxes and bracketed corners. The 3D room is untouched. */

/* ---- Tokens and plain controls (kept at element weight so every specific state still wins) ---- */
:root[data-ui-theme='phosphor'] {
  --bg: #020a04;
  --panel: rgba(3, 16, 7, 0.9);
  --panel-border: rgba(141, 255, 95, 0.55);
  --text: #b9f99a;
  --muted: #6fbf52;
  --accent: #8dff5f;
  --danger: #ffb43d;
  --ok: #8dff5f;
  --info: #6fbf52;
  --radius: 6px;
  --ph: #8dff5f;
  --ph-hi: #d2ffb8;
  --ph-dim: #6fbf52;
  --ph-faint: rgba(141, 255, 95, 0.32);
  --ph-wash: rgba(141, 255, 95, 0.08);
  --ph-panel: rgba(3, 16, 7, 0.9);
  --ph-ink: #04140a;
  --ph-amber: #ffb43d;
  --ph-glow: 0 0 6px rgba(141, 255, 95, 0.45);
  --ph-font: 'Share Tech Mono', ui-monospace, 'Cascadia Mono', Consolas, monospace;
  --ph-display: 'VT323', 'Share Tech Mono', ui-monospace, monospace;
  font-family: var(--ph-font);
  text-shadow: var(--ph-glow);
}
/* The main menu keeps its original look in every theme: the start page, its dialogs, the account buttons and the access screens. */
:root[data-ui-theme='phosphor'] :is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) {
  --bg: #101b20;
  --panel: rgba(22, 35, 40, 0.95);
  --panel-border: rgba(189, 207, 196, 0.15);
  --text: #eeeae1;
  --muted: #a3b1b0;
  --accent: #e6bd78;
  --danger: #ff5a5f;
  --ok: #4ade80;
  --info: #60a5fa;
  --radius: 16px;
  font-family: 'Segoe UI', system-ui, -apple-system, Roboto, sans-serif;
  text-shadow: none;
}
:where(:root[data-ui-theme='phosphor']) {
  & :where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *))::selection { background: #8dff5f; color: var(--ph-ink); text-shadow: none; }
  & *:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { scrollbar-color: #3d7a2c #020a04; }
  & button:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: rgba(141, 255, 95, 0.04); border: 1px solid rgba(141, 255, 95, 0.7); border-radius: 4px; color: var(--text); letter-spacing: 0.06em; text-transform: uppercase; }
  & button:hover:not(:disabled):where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: rgba(141, 255, 95, 0.16); border-color: var(--ph); color: var(--ph-hi); }
  & button.primary:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: var(--ph); border-color: var(--ph); color: var(--ph-ink); font-weight: 400; text-shadow: none; box-shadow: 0 0 14px rgba(141, 255, 95, 0.4); }
  & button.primary:hover:not(:disabled):where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: var(--ph-hi); color: var(--ph-ink); box-shadow: 0 0 22px rgba(141, 255, 95, 0.6); }
  & button.link:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)), & button.link:hover:not(:disabled):where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: none; border: 0; color: var(--ph); text-transform: none; letter-spacing: 0; }
  & button.round:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { color: var(--ph); border-color: rgba(141, 255, 95, 0.7); }
  & :is(input, select, textarea):where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: rgba(0, 0, 0, 0.5); border: 1px solid var(--ph-faint); border-radius: 3px; color: var(--ph-hi); caret-color: var(--ph); }
  & :is(input, select, textarea):focus:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { outline: 1px solid var(--ph); outline-offset: 1px; box-shadow: 0 0 12px rgba(141, 255, 95, 0.25); }
  & :is(button, summary, input, select, textarea):focus-visible:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { outline: 2px solid var(--ph-hi); outline-offset: 3px; }
  & input:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *))::placeholder, & textarea:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *))::placeholder { color: #4f8f3c; }
  & input[type='checkbox']:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)), & input[type='range']:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { accent-color: var(--ph); }
  & select option:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: #031007; color: var(--ph-hi); }
}

:root[data-ui-theme='phosphor'] {
  /* One terminal face everywhere; the big numbers and the title in a pixel face. */
  & :is(h1, h2, h3, .banner, .icebreaker-question, .icebreaker-question span, .practice-welcome h2, .practice-card h2, .practice-launch p, .practice-kicker, .practice-rate, .practice-counter, .practice-chapter span, .theme-picker h2):where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { font-family: var(--ph-font); }
  & .practice-preview li:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *))::after, & .practice-chapter[data-kind='done']:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *))::before { font-family: var(--ph-font); }
  & :is(#timer, #turn-clock, .code):where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { font-family: var(--ph-display); letter-spacing: 0.06em; }
  & :is(h1, h2, h3):where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { font-weight: 400; letter-spacing: 0.04em; text-transform: uppercase; }
  & .eyebrow:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)), & .section-label:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { color: var(--ph); font-weight: 400; letter-spacing: 0.16em; }
  & .muted:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { color: var(--ph-dim); }
  & .error:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { color: var(--ph-amber); }
  & .code:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { color: var(--ph-hi); font-size: 1.25em; }
  & .pill:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: var(--ph-wash); border: 1px solid var(--ph-faint); border-radius: 3px; text-transform: uppercase; letter-spacing: 0.08em; }
  & .card:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: rgba(2, 12, 5, 0.96); border-radius: 6px; box-shadow: 0 0 0 1px #000, 0 24px 80px #000c, inset 0 0 40px rgba(141, 255, 95, 0.05); }
  & .panel:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: var(--ph-panel); border-radius: 6px; box-shadow: inset 0 0 22px rgba(141, 255, 95, 0.06), 0 0 18px rgba(0, 0, 0, 0.6); }
  & .overlay:where(:not(:is(#landing, .room-dialog, .account-controls, .access-gate, .access-review) *)) { background: rgba(0, 6, 2, 0.7); }

  /* Lobby */
  & #lobby { background: radial-gradient(ellipse at 50% -20%, #8dff5f14, transparent 60%), #020a04; }
  & .table-invite { border: 1px solid var(--ph); background: var(--ph-wash); border-radius: 4px; }
  & .players li { background: var(--ph-wash); border-color: var(--ph-faint); border-radius: 3px; }
  & .players li::before { background: var(--ph); box-shadow: 0 0 6px var(--ph); }
  & .config { background: rgba(0, 0, 0, 0.35); border: 1px dashed var(--ph-faint); border-radius: 4px; }
  & :is(.advanced-config, .ai-model-mix) summary { color: var(--text); }
  & .rules, & .rules summary { color: var(--text); }

  /* ---- In game: a monitor frame around the room ---- */
  & #hud::before { content: ''; position: absolute; inset: 6px; border: 1px solid rgba(141, 255, 95, 0.2); border-radius: 12px; box-shadow: inset 0 0 70px rgba(141, 255, 95, 0.05); pointer-events: none; }
  & #hud::after {
    content: '';
    position: absolute;
    inset: 3px;
    pointer-events: none;
    opacity: 0.8;
    background:
      linear-gradient(var(--ph), var(--ph)) left top / 22px 2px no-repeat,
      linear-gradient(var(--ph), var(--ph)) left top / 2px 22px no-repeat,
      linear-gradient(var(--ph), var(--ph)) right top / 22px 2px no-repeat,
      linear-gradient(var(--ph), var(--ph)) right top / 2px 22px no-repeat,
      linear-gradient(var(--ph), var(--ph)) left bottom / 22px 2px no-repeat,
      linear-gradient(var(--ph), var(--ph)) left bottom / 2px 22px no-repeat,
      linear-gradient(var(--ph), var(--ph)) right bottom / 22px 2px no-repeat,
      linear-gradient(var(--ph), var(--ph)) right bottom / 2px 22px no-repeat;
  }
  & #topbar { background: rgba(2, 12, 5, 0.86); border: 1px solid var(--ph); border-radius: 6px; box-shadow: inset 0 0 22px rgba(141, 255, 95, 0.07), 0 0 0 3px #020a04cc; }
  & .hud-mark { filter: grayscale(1) sepia(1) hue-rotate(60deg) saturate(4) brightness(1.1); }
  & #phase { padding: 4px 12px; border: 1px solid var(--ph); border-radius: 3px; background: var(--ph-wash); color: var(--ph-hi); letter-spacing: 0.1em; text-transform: uppercase; }
  & #timer { color: var(--ph-hi); font-size: 1.9rem; line-height: 1; }
  & #timer.urgent { color: var(--ph-amber); text-shadow: 0 0 8px rgba(255, 180, 61, 0.6); }
  & .toggle { color: var(--ph-dim); text-transform: uppercase; letter-spacing: 0.06em; }
  & .table-code-button > span { color: var(--ph-dim); }

  & #turn-banner { padding: 8px 20px; border: 1px solid var(--ph); border-radius: 4px; background: rgba(2, 12, 5, 0.92); box-shadow: 0 0 0 3px #020a04cc, 0 0 24px rgba(141, 255, 95, 0.18); font-weight: 400; letter-spacing: 0.06em; text-transform: uppercase; }
  & #turn-banner .typing-dots, & #turn-clock { color: var(--ph-hi); }
  & #turn-clock { font-size: 1.5em; line-height: 1; }
  & #turn-banner[data-state='mine'] { background: var(--ph); border-color: var(--ph-hi); color: var(--ph-ink); text-shadow: none; box-shadow: 0 0 30px rgba(141, 255, 95, 0.55); }
  & #turn-banner[data-state='mine'] #turn-clock { color: var(--ph-ink); }
  & #turn-banner[data-state='mine'] #turn-wait { color: #0d3a17; border-left-color: #0d3a1766; }
  & #turn-banner[data-state='challenge'] { border-color: var(--ph-amber); }
  & #turn-wait { border-left-color: var(--ph-faint); color: var(--ph-dim); }

  & #role-card h3 { text-transform: none; letter-spacing: 0.02em; }
  & #role-card .you-name { color: var(--ph-hi); }
  & #role-card .you-chip { border-radius: 2px; background: var(--ph); color: var(--ph-ink); text-shadow: none; }
  & #role-card .role { border-top: 1px dashed var(--ph-faint); letter-spacing: 0.08em; text-transform: uppercase; }
  & #role-card .role.hunter { color: var(--ph-hi); }
  & #role-card .role.infiltrator { color: var(--ph-amber); text-shadow: 0 0 6px rgba(255, 180, 61, 0.45); }
  & #role-card p, & #action .hint { color: var(--text); }
  & #action .hint b { color: var(--ph-hi); }
  & #action .selected { border-top: 1px dashed var(--ph-faint); }
  & .swatch.big { border-color: var(--ph); }
  & .vote-answer button { color: var(--ph-dim); }
  & .vote-answer button.chosen:not([data-hand='up']), & #action .challenge-grant button.chosen:not([data-grant='keep']) { background: rgba(141, 255, 95, 0.2); border-color: var(--ph); color: var(--ph-hi); }
  & .order-button.suggest { background: var(--ph-wash); border-color: var(--ph); color: var(--ph-hi); }
  & .order-button.suggest:hover:not(:disabled) { background: rgba(141, 255, 95, 0.18); }
  & :is(.order-button.erase, .order-button.immune, .vote-answer button[data-hand='up'].chosen, #action .challenge-raise button.chosen) { text-shadow: none; }

  & #compose { padding: 12px 14px; }
  & #compose textarea { background: rgba(0, 0, 0, 0.55); }
  & #compose.my-turn, & #compose.edited { border-color: var(--ph-hi); box-shadow: 0 0 0 1px var(--ph), 0 0 30px rgba(141, 255, 95, 0.4); }
  & #compose.sent { border-color: var(--ph); box-shadow: 0 0 0 1px var(--ph), 0 0 16px rgba(141, 255, 95, 0.25); }
  & #compose .auto-send { text-transform: none; letter-spacing: 0; }
  & .icebreaker-question span { color: var(--ph); }

  & .banner { background: rgba(2, 12, 5, 0.94); border: 1px solid var(--ph); border-radius: 4px; color: var(--ph-hi); font-size: 1.2rem; letter-spacing: 0.04em; box-shadow: 0 0 0 4px #020a04cc, 0 0 40px rgba(141, 255, 95, 0.2); }
  & .banner::before { content: '> '; color: var(--ph); }
  & .banner.death { border-color: var(--ph-amber); color: #ffd58f; }
  & .toast { background: var(--ph-panel); border-radius: 4px; }
  & .toast.warn, & .toast.error { border-left-color: var(--ph-amber); }
  & .caption { background: rgba(2, 12, 5, 0.9); border: 1px solid var(--ph-faint); border-radius: 4px; color: var(--ph-hi); }
  & .caption b { color: var(--ph); }
  & .coach-card, & .coach-card::before { background: #031007; border-color: var(--ph); }
  & .reveal-table .ai { color: var(--ph-amber); }
  & .reveal-table .human { color: var(--ph-hi); }
  & .reveal-table td, & .reveal-table th { border-bottom: 1px dashed var(--ph-faint); }

  /* ---- Labels in the room ---- */
  & .tag { padding: 2px 9px; background: rgba(2, 12, 5, 0.86); border: 1px solid rgba(141, 255, 95, 0.75); border-radius: 3px; color: var(--ph-hi); font-size: 12px; letter-spacing: 0.08em; text-transform: uppercase; }
  & .tag.me { border-color: var(--ph-hi); box-shadow: 0 0 0 1px var(--ph), 0 0 16px rgba(141, 255, 95, 0.5); }
  & .tag .you { border-radius: 2px; background: var(--ph); color: var(--ph-ink); text-shadow: none; }
  & .tag.typing { background: var(--ph); border-color: var(--ph-hi); color: var(--ph-ink); text-shadow: none; box-shadow: 0 0 0 3px rgba(141, 255, 95, 0.25), 0 0 22px rgba(141, 255, 95, 0.6); }
  & .tag.typing .you { background: var(--ph-ink); color: var(--ph); }
  & .tag.typing .swatch { box-shadow: 0 0 0 1.5px var(--ph-ink); }
  & .bubble { padding: 8px 12px; background: rgba(2, 12, 5, 0.94); border: 1px solid var(--ph); border-radius: 4px; color: var(--ph-hi); font-size: 14px; line-height: 1.4; box-shadow: 0 0 0 3px #020a04b3, 0 0 22px rgba(141, 255, 95, 0.2); }
  & .bubble::after { border-top-color: var(--ph); }
  & .bubble.pass { background: rgba(2, 12, 5, 0.9); border-color: var(--ph-faint); color: var(--ph-dim); }
  & .bubble.pass::after { border-top-color: var(--ph-faint); }
  & .bubble.blocked { background: #1a1204; border-color: var(--ph-amber); color: #ffd58f; text-shadow: 0 0 6px rgba(255, 180, 61, 0.4); }
  & .bubble.blocked::after { border-top-color: var(--ph-amber); }
  & .bubble.typing { background: var(--ph); border-color: var(--ph-hi); color: var(--ph-ink); text-shadow: none; }
  & .bubble.typing::after { border-top-color: var(--ph); }
  & .bubble-tag { color: var(--ph); }
  & .bubble.blocked .bubble-tag { color: var(--ph-amber); }
  & .badge { border-radius: 3px; background: var(--ph); color: var(--ph-ink); text-shadow: none; letter-spacing: 0.04em; }
  & .badge.thumbs-up { background: var(--ph); color: var(--ph-ink); }
  & .badge.thumbs-down { background: var(--ph-amber); color: #1a1204; }

  /* ---- Guided practice ---- */
  & .practice-guide { --gold: #8dff5f; --gold-hi: #d2ffb8; --gold-deep: #3d9a2a; --ink: #031007; }
  & .practice-welcome { color: var(--text); background: #031007; border: 1px solid var(--ph); border-radius: 6px; box-shadow: 0 0 0 4px #020a04, 0 0 0 5px var(--ph-faint), 0 32px 120px #000e, inset 0 0 60px rgba(141, 255, 95, 0.06); }
  & .practice-welcome-art { filter: brightness(0.8) sepia(0.4) hue-rotate(55deg) saturate(1.25); }
  & .practice-welcome-art::before { background: linear-gradient(180deg, #03100766 0%, #03100700 28%, #03100700 52%, #031007e8 92%, #031007 100%), linear-gradient(90deg, #031007b3 0%, #03100740 46%, #03100700 70%); }
  & .practice-kicker { color: var(--ph-dim); }
  & .practice-welcome h2 { color: var(--ph-hi); font-size: 2.1rem; }
  & .practice-period { color: var(--ph); }
  & #practice-welcome-description, & .practice-preview-text { color: var(--text); }
  & .practice-preview li { border: 1px solid var(--ph-faint); border-radius: 4px; background: var(--ph-wash); }
  & .practice-preview li::after { color: var(--ph-dim); }
  & .practice-preview-icon { border-radius: 4px; background: var(--ph-wash); box-shadow: inset 0 0 0 1px var(--ph-faint); }
  & .practice-preview b, & .practice-expectation b { color: var(--ph-hi); }
  & .practice-welcome-inner > .practice-expectation { background: var(--ph-wash); border-radius: 4px; }
  & .practice-welcome-actions button, & .practice-nav button, & .practice-guide .practice-finish, & .practice-guide .practice-launch button { border-radius: 4px; }
  & .practice-guide .practice-welcome-actions .primary { box-shadow: 0 0 22px rgba(141, 255, 95, 0.4); }
  & .practice-guide .practice-jump-list button { border-color: var(--ph-faint); border-radius: 3px; background: var(--ph-wash); color: var(--text); }
  & .practice-guide .practice-jump-list button:hover { background: rgba(141, 255, 95, 0.16); border-color: var(--ph); color: var(--ph-hi); }
  & .practice-guide .practice-welcome-actions [data-practice-restart] { border-color: var(--ph-faint); color: var(--ph); }
  & .practice-welcome-inner > .practice-welcome-live, & .practice-live { color: var(--ph-hi); }
  & .practice-live { background: var(--ph-wash); border-radius: 3px; }
  & .practice-spotlight { border-radius: 4px; }
  & .practice-spotlight::after { box-shadow: 0 0 24px 4px rgba(141, 255, 95, 0.4), inset 0 0 18px rgba(141, 255, 95, 0.15); }
  & .practice-hotspot { border-radius: 4px; }
  & .practice-hotspot::before, & .practice-hotspot::after { border-color: var(--ph-hi); box-shadow: 0 0 14px rgba(141, 255, 95, 0.7); }
  & .practice-card { color: var(--text); background: rgba(3, 16, 7, 0.97); border: 1px solid var(--ph); border-radius: 6px; box-shadow: 0 0 0 3px #020a04, 0 24px 64px #000d, inset 0 0 40px rgba(141, 255, 95, 0.06); }
  & .practice-card::after { background: linear-gradient(90deg, transparent, var(--ph-hi), transparent); }
  & .practice-card::before { background: rgba(3, 16, 7, 0.97); border-color: var(--ph); }
  & .practice-guide .practice-voice { border-color: var(--ph-faint); border-radius: 3px; background: var(--ph-wash); color: var(--ph-hi); }
  & .practice-guide .practice-voice:hover { background: rgba(141, 255, 95, 0.18); }
  & .practice-guide :is(.practice-rate, .practice-x) { border-color: var(--ph-faint); border-radius: 3px; color: var(--text); }
  & .practice-progress > span { border-radius: 0; background: rgba(141, 255, 95, 0.12); }
  & .practice-progress > span.current { box-shadow: 0 0 10px rgba(141, 255, 95, 0.5); }
  & .practice-counter, & .practice-chapter { color: var(--ph-dim); }
  & .practice-chapter span { border-radius: 2px; background: var(--ph); color: var(--ph-ink); text-shadow: none; }
  & .practice-card h2 { color: var(--ph-hi); font-size: 1.3rem; }
  & .practice-body { color: var(--text); }
  & .practice-body > :first-child { color: var(--ph-hi); }
  & .practice-body b { color: #fff; text-shadow: 0 0 8px rgba(141, 255, 95, 0.8); }
  & .practice-body li::before { transform: none; }
  & .practice-task { border: 1px solid var(--ph); border-radius: 4px; background: linear-gradient(120deg, rgba(141, 255, 95, 0.16), rgba(141, 255, 95, 0.03) 75%); animation-name: phosphor-call; }
  & .practice-task-icon { border-radius: 4px; background: var(--ph); color: var(--ph-ink); box-shadow: 0 0 16px rgba(141, 255, 95, 0.5); }
  & .practice-task-label { color: var(--ph); }
  & .practice-task-text { color: var(--ph-hi); }
  & .practice-clock[data-state='running'] { color: var(--ph-hi); }
  & .practice-guide .practice-nav [data-practice-next]:disabled { border-color: var(--ph-faint); color: #4f8f3c; }
  & .practice-card.can-continue [data-practice-next]:not(:disabled) { box-shadow: 0 0 24px rgba(141, 255, 95, 0.45); }
  & .practice-guide .practice-finish:not(.primary) { border-color: var(--ph-faint); color: var(--ph); }
  & .practice-launch { border: 1px dashed var(--ph-faint); border-radius: 4px; background: var(--ph-wash); }
  & .practice-launch p { color: var(--ph-hi); }
  & .practice-choice b { color: var(--ph-hi); }

  /* ---- The look picker in this look ---- */
  & .theme-picker { background: #031007; border: 1px solid var(--ph); border-radius: 6px; box-shadow: 0 0 0 4px #020a04, 0 0 0 5px var(--ph-faint), 0 32px 120px #000e; }
  & .theme-picker h2 { color: var(--ph-hi); font-size: 1.8rem; }
  & .theme-option { border-radius: 6px; border-color: var(--ph-faint); }
  & .theme-option-text b { text-transform: uppercase; letter-spacing: 0.08em; }
  & .theme-option-text b::after { text-shadow: none; }
}
@keyframes phosphor-call { 0%, 100% { box-shadow: 0 0 0 0 #8dff5f00; } 50% { box-shadow: 0 0 0 4px #8dff5f1f, 0 0 24px #8dff5f40; } }
@keyframes phosphor-blink { 50% { opacity: 0; } }
```
