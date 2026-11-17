# 15 — React at the table, the ice breaker card, challenges on the characters, a shorter role sheet

## Kiro implementation scope

Five changes, all client-side except one server line:

1. A new setting, **React at the table** (on by default):
   - the thumbs move under the message bubble (section 2);
   - the ice breaker question opens as a card in the middle of the screen and shrinks into the action panel after 5 s (section 3);
   - the challenge controls move onto the characters (section 4).
2. The role sheet (the role chip's hover card) becomes short: name, kind, Objective, Ability, plus only what applies now (section 5). It never names partners.
3. The action panel is empty during `intro` (section 6).
4. The opening notice for humans in disguise says "Pretend to be an AI" instead of "Pass as an AI" (section 7).
5. Tests, the browser bot and the docs follow (sections 8 and 9).

There is no protocol change and no game-rule change: challenges, gestures and the ice breaker work exactly as before. Only where their controls sit changes.
- Do not touch the tutorial voice folder and do not re-record anything.
- Desktop only.

Done means:
- with the setting on, a real game shows the thumbs under the latest message;
- a new ice breaker question appears only as the card in the middle, with no Narrator banner, no question in the compose box and none in the panel; 5 s later the card shrinks onto the panel's question and lands exactly on it;
- "✋ Challenge" sits on the speaker's typing bubble, then under their message during the call;
- the player who holds the floor gets a "Give the floor" pop-up over each raised hand;
- with the setting off, or in practice, or in the 2D table fallback, everything is in the action panel as before;
- the role sheet matches section 5 in all three looks;
- typecheck, the whole suite and the browser suite pass.

## 1. The setting

`src/client/preferences.ts`:
- Add `atTable: boolean`, default `true`, validated like the other booleans (add it to `BOOLEAN_FIELDS`).
- Doc comment: "Thumbs up and down sit under each message at the table, and the ice breaker question opens in the middle before it moves to the corner. Off: both stay in the action panel, as before."

Settings dialog (`src/client/shell.ts`, right after the CRT screen row):

```html
<label class="setting-row"><span><strong>React at the table</strong><small>Thumbs up and down sit under each message. The ice breaker question opens in the middle, then moves to the top right.</small></span><input id="settings-at-table" type="checkbox"></label>
```

`src/client/menu.ts`: wire `#settings-at-table` like `#settings-crt` (change → save `{ atTable }`, sync → `checked = atTable`).

**Table mode.** Everything below applies only when *table mode* is on:
- table mode = `preferences.atTable && !practice && scene.supportsTableActions`;
- add `readonly supportsTableActions: boolean` to `SceneView`: `true` for the 3D `GameScene`, `false` for the 2D `TableView` fallback, which keeps the panel controls;
- the HUD gets the preference as a handler option (`atTable`, like `autoSend`) and a `setAtTable(on)` method;
- `app.ts` calls `setAtTable` from a preferences change listener, then re-pushes the scene state described in sections 2 and 4.

Practice never uses table mode, because its lessons point at the panel's buttons (`#action [data-g="thumbs_up"]`).

## 2. Thumbs under the message

### 2.1 Character overlays (`src/client/scene/character.ts`)

**The message bubble** gets two children:
- `<div class="bubble-text">` holds the message HTML that `setBubble` used to put directly in the bubble;
- `<div class="bubble-actions" hidden>` holds three buttons:

```html
<button type="button" data-react="thumbs_up" aria-pressed="false"><span aria-hidden="true">👍</span> Thumbs up</button>
<button type="button" data-react="thumbs_down" aria-pressed="false"><span aria-hidden="true">👎</span> Thumbs down</button>
<button type="button" class="bubble-challenge" data-challenge="up" aria-pressed="false" hidden><span aria-hidden="true">✋</span> Challenge</button>
```

- `setBubble(html, kind)` writes into `.bubble-text`, keeps the bubble's `with-actions` class in step with the strip, and resets both thumbs to `aria-pressed="false"`, because a new message starts with neither thumb chosen.
- `setBubbleActions(thumbs: boolean, challenge: { raised: boolean } | null)`:
  - shows or hides the two `data-react` buttons;
  - sets the challenge button (2.3);
  - shows the strip when either is on;
  - toggles `with-actions` on the bubble.

**The typing bubble** ("• • •") gets its own `<div class="bubble-actions" hidden>` after the dots, holding only the challenge button. `setTypingActions(challenge | null)` sets it, shows or hides the strip, and toggles `with-actions` on the typing bubble.

**The grant pop-up** is a new overlay at the bubble's height, anchored like the bubble (bottom centre):
- `<div class="grant-pop" hidden>`;
- `setGrantOffer(offer: { chosen: boolean } | null)`. When it is null, or the character is out, the pop-up is hidden. Otherwise its content is:

```html
<span class="grant-pop-text"><span aria-hidden="true">✋</span> {codename} wants to challenge you</span>
<!-- not chosen -->
<button type="button" data-grant="{seat}" aria-pressed="false">Give the floor</button>
<!-- chosen: class "chosen" on the pop-up -->
<button type="button" data-grant="keep" aria-pressed="true" title="Take it back and keep the floor">✓ Floor given</button>
```

Escape the codename.

### 2.2 Scene (`src/client/scene/scene.ts`, `SceneView`)

- **Events.** Add three optional scene events, next to `onPick`. In `app.ts` each one sends the matching client message:

  | Event | Sends |
  | --- | --- |
  | `onReact(kind)` | `{t:'gesture', kind}` |
  | `onChallenge(raised)` | `{t:'challenge', raised}` |
  | `onGrant(seat \| null)` | `{t:'grant', seat}` |

- **Click handling.** Add one delegated `click` listener on the CSS2D label layer for `button[data-react], button[data-challenge], button[data-grant]`. The label layer has `pointer-events: none`, so only these buttons receive clicks.
  - `data-challenge` → `onChallenge(value === 'up')`.
  - `data-grant` → `onGrant(value === 'keep' ? null : Number(value))`.
  - `data-react` → set `aria-pressed` true on that thumb and false on the other, since the latest choice replaces the earlier one, as on the server. Then call `onReact`.
- **`setBubbleReactions(on)`** stores the flag and re-places.
- **`setTableChallenge({ offer, grant })`**:
  - `offer: { seat, raised } | null`;
  - `grant: { seats, chosen: number | 'keep' | null } | null`.
  
  It stores the state and re-places.
- **Placement**, after any of the two setters and after `showBubble`. For every character:
  - `setBubbleActions(thumbs, challenge)`: thumbs is true only when reactions are on, this character has the message on display, and it is not your own seat;
  - `setTypingActions(challenge)`, where challenge = `offer.seat === seat ? { raised: offer.raised } : null`;
  - `setGrantOffer(grant?.seats.includes(seat) ? { chosen: grant.chosen === seat } : null)`.
- **2D fallback.** `TableView` implements both setters as no-ops and has `supportsTableActions = false`.

### 2.3 Challenge button states (shared helper)

| | Label | `data-challenge` | `aria-pressed` | `title` |
| --- | --- | --- | --- | --- |
| Hidden | n/a | n/a | n/a | n/a |
| Up for grabs | `✋ Challenge` | `up` | `false` | "Raise your hand to answer this message out of turn (C)" |
| Your hand is up | `✋ Hand up ✓` | `down` | `true` | "Lower your hand" |

### 2.4 HUD

**`hud.reactAtTable` (getter)** is true only when all of these hold:
- table mode is on;
- you are seated and alive;
- and either:
  - phase `day_trial` with a current speaker, or
  - phase `day_discussion` with an ice breaker question, a challenge, or a current speaker.

This mirrors exactly when the panel used to show the thumbs. After every `hud.setState`, `app.ts` calls `scene.setBubbleReactions(hud.reactAtTable)`.

**Panel**, in table mode (`hud-model.ts`; pass the mode into `actionHtml` / `discussionHtml` / `trialHtml` as an option):
- `discussionHtml` and `trialHtml` leave out `THUMBS`.
- Someone else typing: "**{name}** is typing. React to what was said with the thumbs under the message."
- The trial listener tail ends "… You can give a thumbs up or thumbs down under their message." (instead of "below").
- The accusation and vote ballots keep their "Public reactions" thumbs in the panel, since there is no message to react to then.
- "Public gestures appear together after a short interval." stays.

**Tour**: the day-discussion tour's thumbs step, in table mode:
- target `'.bubble-actions:not([hidden])'`;
- text "React silently to the latest message with the thumbs under it. Public reactions appear together after a short interval and stay up until the next message appears. Watch who agrees and who disagrees. You can move the thumbs to the action panel in Settings."

Add an optional `atTable()` to the tour context. With table mode off, the step stays as it is.

## 3. The ice breaker card

In table mode a new ice breaker question gets one card in the middle of the screen. The same card later shrinks into the panel and lands exactly on the panel's copy of the question. It must be one element that moves: no second copy, no jump, nothing left behind.

### 3.1 State (HUD)

- `iceQuestion`, the question being tracked;
- `iceDocked`, true once the question is in the panel;
- `iceFlying`, true while the card is on its way;
- `iceTimer`, from the `timers` abstraction;
- `iceStage`, the card element.

**On every `setState`**, before the panel is rendered:
- if `pub.icebreaker?.question` differs from `iceQuestion`:
  - clear the timer, remove the card, and reset docked and flying;
  - if the question is non-null and table mode is on:
    - hide the Narrator banner if it is showing a text that contains the question;
    - show the card (3.2);
    - if the card could not be shown, set docked at once; otherwise start a timer of `ICEBREAKER_DOCK_MS = 5000` to dock (3.3).
- **`setNarration(text, kind)`**: while the card is up and `text` contains the question, do nothing. The card replaces the Narrator's "Day 1. Before anyone accuses anyone, an ice breaker. …" banner. This covers the banner arriving before or after the state.
- **Compose box**: in table mode `#compose-question` stays hidden (`compose.ts`). The placeholder stays "Type your answer to the Narrator's question…".
- **Panel**: in table mode the panel's `.icebreaker-question` is rendered only once docked. Until the card lands it carries the class `arriving`. The panel's hint and the rest of its content are unchanged.

### 3.2 Showing the card

- Measure the panel's content width:
  - `W = #action.clientWidth − padding-left − padding-right`;
  - if `#action` is hidden or `W ≤ 0`, return false (no card).
- Append to `#hud`:

```html
<div class="icebreaker-stage" role="status">
  <div class="icebreaker-stage-back"></div>
  <div class="icebreaker-question" style="width: {W}px"><span>Ice breaker</span>{question, escaped}</div>
  <p class="icebreaker-stage-note">Everyone answers in turn.</p>
</div>
```

  The question element must use exactly the panel's markup and classes, so it wraps line for line like the panel copy.
- Scale it up:
  - `scale = min(1.75, max(1, min(820, innerWidth − 80) / stage.offsetWidth))`;
  - `x = round((innerWidth − stage.offsetWidth × scale) / 2)`;
  - `y = round(max(150, innerHeight × 0.19))`.
- Set `style.transform = translate(x px, y px) scale(scale)`.
- Unless reduced motion is on, animate it in: opacity 0 → 1 and `y + 14` → `y`, over 420 ms with `cubic-bezier(0.2, 0.7, 0.2, 1)`.

### 3.3 Docking

1. Set docked = true and flying = (the card exists, motion is allowed, and `Element.animate` exists). Re-render the panel, which now holds the question with `arriving`.
2. If there is no card, or motion is not allowed, remove the card and stop. The question is simply in the panel.
3. Measure the target:
   - `target` = the panel's `.icebreaker-question`, `to` = its bounding rect;
   - `card` = the stage's `.icebreaker-question`.
   
   If there is no target, or `to.width` is 0, remove the card, land, and stop.
4. Compute the end transform:
   - `endScale = to.width / card.offsetWidth` (≈ 1);
   - `end = translate(to.left − card.offsetLeft × endScale px, to.top − card.offsetTop × endScale px) scale(endScale)`.
5. Run these animations at once, all with `fill: 'forwards'` except the room:

   | What | Duration | Easing | Detail |
   | --- | --- | --- | --- |
   | Card transform | 900 ms | `cubic-bezier(0.65, 0, 0.35, 1)` | from the current transform to `end` |
   | `.icebreaker-stage-note` opacity | 240 ms | | 1 → 0 |
   | `.icebreaker-stage-back` opacity | 380 ms, delayed 520 ms | `ease-in` | 1 → 0, so the backing melts into the panel |
   | The panel's room for the question (`target`) | 630 ms | `cubic-bezier(0.4, 0, 0.2, 1)` | `height` 0 → `to.height` and `margin-bottom` 0 → its computed value, so the panel's text slides down instead of jumping |

6. When the card's move finishes, land:
   - flying = false;
   - remove `arriving` and re-render the panel;
   - remove the card.

**Edge cases:**
- **Turning the setting on or off mid-question**: clear the timer, remove the card, and set docked. The question goes straight to the panel.
- **Entering practice**: clear the timer, remove the card, and reset `iceQuestion`.
- A spectator or eliminated player also gets the card, because it does not depend on the compose box.

### 3.4 CSS (`theme.css`)

```css
#hud > .icebreaker-stage { position: fixed; left: 0; top: 0; z-index: 30; padding: 16px 18px 14px; transform-origin: 0 0; pointer-events: none; }
.icebreaker-stage-back { position: absolute; inset: 0; border: 1px solid var(--panel-border); border-radius: 12px; background: var(--panel); box-shadow: 0 18px 50px #0009; }
.icebreaker-stage .icebreaker-question { position: relative; margin: 0; }
.icebreaker-stage-note { position: relative; margin: 6px 0 0; color: var(--muted); font-size: 0.8rem; }
#action .icebreaker-question.arriving { visibility: hidden; }
```

The card uses the themed `--panel`, `--panel-border` and `--accent`, so the three looks need no extra rules.

## 4. Challenges on the characters

The rules stay as they are. Only the controls move.

### 4.1 HUD

`hud.tableChallenge` is a getter returning `{ offer, grant }`, both null unless table mode is on and the phase is `day_discussion`.

**`offer`**, your challenge button:
- `holder` = `challenge.holderSeat` when a challenge is in its `call` stage; else `currentSpeakerSeat` when no challenge is running; else null. There is none during the `grant` and `speaking` stages, because a challenge can't be challenged.
- `offer = { seat: holder, raised: priv.challengeRaised }` when all of these hold:
  - `holder !== null`;
  - not `pub.reviewing`;
  - `canChallenge(pub, priv, holder)`.
  
  Otherwise it is null.

**`grant`**, the pop-ups:
- `{ seats: challenge.hands, chosen: priv.challengeChoice }`;
- only for the player who holds the floor, in the `grant` stage.

After every `setState`, and after the setting changes, `app.ts` calls `scene.setTableChallenge(hud.tableChallenge)`.

So the challenge button rides on the typing bubble while the speaker types (an early hand), then sits under their message, next to the thumbs, during the 6 s call.

**Key C**: if the panel has a `button[data-challenge]`, click it as now. Otherwise, if `tableChallenge.offer` exists, send `onChallenge(!offer.raised)`.

### 4.2 Panel text in table mode (no challenge buttons; the explanations stay)

- **Early hand** (someone typing, you may challenge): "Want to answer {name} as soon as the message is out? Press **✋ Challenge** on their typing bubble (or **C**). Nobody sees it until the hands go up together." There is no raise button.
- **Call**, when you may challenge: replace "Raise your hand" with "Press **✋ Challenge** under {holder}'s message (or **C**)". The rest of the sentence stays. There is no raise button.
- **Grant**, for the player who holds the floor:
  - "**{names} want(s) to answer you.** Press **Give the floor** over their head (one hand) / over the head of the one you choose (several), or let the clock run out to keep it. Everyone sees your choice when the clock runs out.";
  - then the existing `.selected` status line. When someone is chosen, add " Press the button again to keep it instead.";
  - no grant or keep buttons.
- All other challenge texts are unchanged.

**Tour**: the challenge tour, in table mode:
- for a non-holder, it targets `'.bubble-challenge:not([hidden])'` and says "press **✋ Challenge** under the message" instead of "press **Raise hand** here";
- the holder's text gains "with the button over their head" after "give the floor to one of them".

### 4.3 CSS (`theme.css`; the label layer is inside `#scene`)

```css
.bubble.with-actions { max-width: 400px; pointer-events: auto; }
.bubble-text { display: block; }
.bubble-actions { display: flex; gap: 6px; width: max-content; min-width: 100%; margin-top: 8px; padding-top: 8px; border-top: 1px solid color-mix(in srgb, currentColor 18%, transparent); }
.bubble-actions[hidden] { display: none; }
#scene .bubble-actions button { flex: 1 1 0; display: inline-flex; align-items: center; justify-content: center; gap: 5px; padding: 5px 10px; border: 1px solid color-mix(in srgb, currentColor 26%, transparent); border-radius: 999px; background: color-mix(in srgb, currentColor 6%, transparent); color: inherit; font: inherit; font-size: 12px; font-style: normal; font-weight: 600; letter-spacing: normal; text-transform: none; white-space: nowrap; box-shadow: none; text-shadow: none; }
#scene .bubble-actions button:hover { border-color: color-mix(in srgb, currentColor 45%, transparent); background: color-mix(in srgb, currentColor 14%, transparent); }
#scene .bubble-actions button[aria-pressed='true'] { border-color: var(--accent); background: var(--accent); color: #1a1400; }
#scene .bubble-actions button[hidden] { display: none; }
#scene .bubble.typing .bubble-actions { margin-top: 10px; }
#scene .bubble.typing .bubble-challenge { border-color: transparent; background: rgba(0, 0, 0, 0.72); color: #fff; }
#scene .bubble.typing .bubble-challenge:hover { border-color: transparent; background: rgba(0, 0, 0, 0.86); }
#scene .bubble.typing .bubble-challenge[aria-pressed='true'] { border-color: transparent; background: #fff; color: #14161d; box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.55); }
#scene .grant-pop { position: relative; display: flex; flex-direction: column; align-items: center; gap: 7px; padding: 9px 12px 10px; border: 1px solid var(--accent); border-radius: 12px; background: var(--panel); color: var(--text); font-size: 13px; line-height: 1.3; white-space: nowrap; box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 22%, transparent), 0 10px 30px #0009; pointer-events: auto; animation: bubble-in 0.25s ease-out; }
#scene .grant-pop[hidden] { display: none; }
#scene .grant-pop::after { content: ''; position: absolute; left: 50%; bottom: -8px; margin-left: -8px; border: 8px solid transparent; border-top-color: var(--accent); border-bottom: 0; }
#scene .grant-pop button { padding: 6px 16px; border: 1px solid var(--accent); border-radius: 999px; background: var(--accent); color: #1a1400; font: inherit; font-weight: 700; letter-spacing: normal; text-transform: none; box-shadow: none; }
#scene .grant-pop button:hover { filter: brightness(1.1); }
#scene .grant-pop.chosen { border-color: var(--ok); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 22%, transparent), 0 10px 30px #0009; }
#scene .grant-pop.chosen::after { border-top-color: var(--ok); }
#scene .grant-pop.chosen button { border-color: var(--ok); background: transparent; color: var(--ok); }
```

`themes/crimson.css`, inside the full-prefix `:root[data-ui-theme='crimson']` block:

```css
  & #scene .bubble-actions button { border-radius: 7px; }
  & #scene .bubble-actions button[aria-pressed='true'] { border-color: var(--cr-red-hi); background: var(--cr-red); color: #fff; }
  & #scene .grant-pop { border-radius: 10px; background: rgba(16, 16, 18, 0.95); }
  & #scene .grant-pop button { border-radius: 8px; color: #fff; }
```

`themes/phosphor.css`, inside the full-prefix `:root[data-ui-theme='phosphor']` block:

```css
  & .bubble-actions { border-top-color: var(--ph-faint); }
  & #scene .bubble-actions button { border-color: transparent; border-radius: 3px; background: none; color: var(--ph); font-family: var(--ph-font); font-weight: 400; letter-spacing: 0.06em; text-transform: uppercase; }
  & #scene .bubble-actions button:hover { border-color: var(--ph-faint); background: var(--ph-wash); color: var(--ph-hi); }
  & #scene .bubble-actions button[aria-pressed='true'] { border-color: var(--ph); background: var(--ph); color: var(--ph-ink); box-shadow: 0 0 12px rgba(141, 255, 95, 0.4); }
  & #scene .bubble.typing .bubble-challenge { border-color: transparent; background: var(--ph-ink); color: var(--ph-hi); }
  & #scene .bubble.typing .bubble-challenge:hover { border-color: transparent; background: #000; color: var(--ph-hi); }
  & #scene .bubble.typing .bubble-challenge[aria-pressed='true'] { border-color: var(--ph-ink); background: #eaffdf; color: var(--ph-ink); box-shadow: none; }
  & #scene .grant-pop { border-radius: 4px; background: rgba(2, 12, 5, 0.95); font-family: var(--ph-font); }
  & #scene .grant-pop button { border-radius: 3px; color: var(--ph-ink); font-weight: 400; letter-spacing: 0.06em; text-transform: uppercase; }
  & #scene .grant-pop.chosen button { color: var(--ph); }
```

Match these files' existing line endings.

## 5. The role sheet

`roleCardHtml` in `hud-model.ts` builds the sheet inside `roleChipWrap`. The chip itself is unchanged. The sheet is short on purpose: who you are, what you are after, what you can do, and only the extras that apply to you now. Every section is:

```html
<section class="rs-block"><h4>{Label}</h4>{one or two <p>, or a <ul>}</section>
```

### 5.1 Content, top to bottom (seated player)

1. **Head**: `<div class="rs-head">` containing:
   - the `▾` collapse button (same attributes as now);
   - `<span class="you-chip">YOU</span>`;
   - `<span class="you-name">{codename}</span>`;
   - `<span class="rs-kind {team}">{kind}</span>`. The kind is:
     - "Human · Hunter", "Human · Guardian" or "Human · Examiner";
     - "Human pretending to be AI · Infiltrator" or "Human pretending to be AI · Mastermind";
     - with " · out" appended once you are eliminated.
2. If you are out: `<p class="rs-out">You are out. You can watch but not act.</p>`.
3. **Objective**:
   - Hunter side: "Find the AI pretending to be human and vote it out." when `aiCount` is 1, else "Find the {n} AI pretending to be human and vote them out.";
   - Infiltrator: "Pretend to be an AI so the machines do not vote you out. The humans win once they equal or outnumber the AI."
4. **Ability**: `ROLE_ABILITY[roleCardKey(role, isMastermind)]`. This replaces `ROLE_BLURB`, so delete `ROLE_BLURB` and `teamSentence` if nothing else uses them:

   | Key | Text |
   | --- | --- |
   | hunter | "No blackout power. Remember. Accuse. Vote." |
   | guardian | "Each blackout, protect one player from being erased. You can protect yourself." |
   | examiner | "Each blackout, check one player and learn if they are human or AI." |
   | infiltrator | "In the blackout, suggest a player to erase. The Mastermind makes the final pick." |
   | mastermind | "In the blackout, you pick the player who is erased. Only your pick counts." |

5. **Findings** (Examiner, once there are any): `<ul>` of `<li>{name}: <b>AI|human</b> <span>blackout {n}</span></li>`.
6. **Status report**, only when the table holds reports (`config.statusReports`) **and** one has been approved (`latestStatusReport !== null`). Never in practice.
   - Section label: "Status report".
   - Text: "Day {d} morning: **{h} Hunter(s)**, **{i} Infiltrator(s)** left. {r} of 2 reports remaining."
   - Before the first report nothing is shown. The "Status reports remaining" line and the how-to-ask hint are gone, because the morning vote explains how to ask.
7. **Actions row**: `<div class="rs-actions">` with:
   - `<button type="button" class="small find-me" title="Swing the camera onto your character">Find me</button>`;
   - outside practice, `<button type="button" class="small show-card" title="Open your illustrated role card">Show my card</button>`.
   
   Keep the `find-me` class, because the tutorial's first lesson targets `#role-card .find-me`.
8. Revealed roles at game over, unchanged.

**Removed:**
- the look line (swatch, `describeLook` sentence), with its Find me button now in the actions row;
- the "role · in disguise / the Hunters" line;
- `teamSentence`;
- the blurb;
- **the whole partner and Mastermind block**. The sheet never names partners or the Mastermind, not even during a blackout. Infiltrators learn who their partners are from the blackouts (the pink rings and the named picks in the action panel), as before. The server already sends partners only during a blackout; this removes the client's day-long reminder.

**Spectator**: head "Spectating" (in `.rs-head` / `.you-name`), an Objective block "Watch, remember, and jump in next round.", then the status report block and revealed roles.

### 5.2 CSS (`theme.css`; the older `.role`, `.look-line` rules can stay or go)

```css
#role-card .rs-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; }
#role-card .rs-head .collapse { order: 3; margin-left: auto; float: none; }
#role-card .rs-kind { flex-basis: 100%; order: 4; font-size: 0.7rem; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; }
#role-card .rs-kind.hunter { color: #8be0a4; }
#role-card .rs-kind.infiltrator { color: #ff8a8f; }
#role-card .rs-block { margin-top: 10px; padding-top: 9px; border-top: 1px solid var(--panel-border); }
#role-card .rs-block h4 { margin: 0 0 3px; color: var(--accent); font-size: 0.66rem; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; }
#role-card .rs-block p { margin: 0; color: var(--text); line-height: 1.45; }
#role-card .rs-block p + p { margin-top: 3px; }
#role-card .rs-block ul { margin: 0; padding-left: 16px; color: var(--text); }
#role-card .rs-block li span { color: var(--muted); font-size: 0.85em; }
#role-card .rs-out { margin: 8px 0 0; color: #ff9a9e; }
#role-card .rs-actions { display: flex; gap: 6px; margin-top: 12px; }
#role-card .rs-actions button { flex: 1; margin: 0; }
```

Crimson:

```css
  & #role-card .rs-block p, & #role-card .rs-block ul { color: #e4e4e7; }
  & #role-card .rs-block h4 { color: var(--cr-red-hi); font-family: var(--cr-font); }
  & #role-card .rs-kind.hunter { color: #86efac; }
```

Phosphor:

```css
  & #role-card .rs-block { border-top: 1px solid var(--ph-faint); }
  & #role-card .rs-block h4 { color: var(--ph); font-family: var(--ph-font); font-weight: 400; letter-spacing: 0.12em; }
  & #role-card .rs-kind { font-family: var(--ph-font); font-weight: 400; }
  & #role-card .rs-kind.hunter { color: var(--ph-hi); }
  & #role-card .rs-kind.infiltrator { color: var(--ph-amber); text-shadow: 0 0 6px rgba(255, 180, 61, 0.45); }
```

## 6. Intro: no panel box

`actionHtml` returns an empty body for `intro`. The panel is hidden while the dealt role card has the screen; the "Read your role card. Look at the faces…" hint is gone. This applies with the setting on or off.

## 7. Server: the opening notice

In `src/server/narration.ts`, the humans-in-disguise opening changes "Pass as an AI: every machine at this table is hunting for you." to "Pretend to be an AI: every machine at this table is hunting for you." Nothing else in that notice changes.

## 8. Tests

### Unit tests (new or updated)

- **Preferences**: `atTable` defaults to true and reads a saved false.
- **`reactAtTable`**:
  - true while someone else types in a discussion;
  - false when the discussion is over, during accusations, and for a player who is out;
  - true in a trial with a speaker;
  - false with the setting off and in practice.
- **Panel**:
  - in table mode, discussion and trial have no `data-g` buttons and the new hint texts;
  - with the setting off, they have `data-g` as before;
  - accusation and vote keep "Public reactions".
- **Ice breaker**, with the stage stubbed to "shown":
  - for 4999 ms the panel has no question and `#compose-question` is hidden;
  - at 5000 ms the panel has it;
  - later renders keep it there;
  - with no room for the card, it goes to the panel at once;
  - a Narrator text containing the question is not shown while the card is up, and other texts still are;
  - turning the setting on mid-question puts it in the panel at once;
  - with the setting off, it shows in both the compose box and the panel, as before.
- **`tableChallenge`**:
  - offer on the typing speaker, with `raised` following `challengeRaised`;
  - offer on the holder during the call, but none for the next speaker;
  - grant only for the floor holder, with `chosen`;
  - the panel has no `data-challenge` or `data-grant` in table mode;
  - the panel has `data-challenge="up"` with the setting off.
- **Role sheet**:
  - a humans-in-disguise Infiltrator with partners and a Mastermind during a blackout: the sheet contains neither name nor the word "partner", and does contain the new Objective and kind line;
  - a Guardian gets "Find the {n} AI pretending to be human and vote them out." and the new ability line;
  - the status report is absent until one is approved, then "Day {d} morning: …", and never in practice.
- **Intro**: `actionHtml` gives an empty body.
- **Narration**: the opening notice contains "Pretend to be an AI".
- Update every existing test that asserted the old role-sheet texts, the old status-report line, the intro hint or "Pass as an AI". These include `tests/client/hud-model.test.ts`, `tests/client/guide.test.ts`, `tests/engine/narration.test.ts` and `tests/engine/setup-intro.test.ts`.

### Browser bot and helpers

The setting is on by default, so the bot plays in table mode:
- `tests/helpers/player-bot.ts` reads the ice breaker question from whichever copy is visible: `#compose-question`, `.icebreaker-stage .icebreaker-question` or `#action .icebreaker-question`;
- it clicks thumbs with `#action button[data-g="thumbs_up"], .bubble-actions button[data-react="thumbs_up"]:not([hidden])`;
- it clicks challenges with `#action button[data-challenge="up"], .bubble-challenge[data-challenge="up"]:not([hidden])`;
- it clicks grants with `#action button[data-grant="{seat}"], .grant-pop button[data-grant="{seat}"]`;
- the bot's keep path is `#action button[data-grant="keep"]` in panel mode; in table mode keeping means doing nothing;
- `tests/helpers/hud-room.ts` gets the same treatment where it looks for these buttons.

Run the browser suite one file at a time, as before.

## 9. Docs

- **`build/07-client-app-and-hud.md`**:
  - add a "React at the table" section with sections 1–4 of this file;
  - replace the role sheet description with section 5;
  - update the intro panel line (section 6);
  - add the preference row (`atTable`, default true, `#settings-at-table`).
- **`build/03-game-rules.md`**: update the humans-in-disguise opening notice text.
- **`build/11-decisions-and-release-gates.md`**: add a decision record. "React at the table" is on by default and moves thumbs, the ice breaker question and challenge controls onto the characters. Practice and the 2D fallback keep the panel. The role sheet never names partners.
- **`build/README.md`**: index row for this file.
