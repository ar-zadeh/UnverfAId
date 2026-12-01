# 14 — Illustrated role cards, an AI opens every day, and the lobby's Main menu button

## Kiro implementation scope

Three changes:

1. The dealt identity card becomes the illustrated role card, with the player's codename printed on it.
2. The role chip shows the role's emblem, its name and the codename.
3. Two smaller fixes:
   - When the humans are the ones in disguise, an AI always opens the day.
   - The lobby's "← Main menu" button looks like a real button.

Section 2 is client-only. Section 3 is server-only. Section 4 is one markup line. There is no protocol change.
- Do not touch the tutorial voice folder and do not re-record anything.
- Desktop only: do not spend time on phone layouts beyond the one wrap rule given here.

Done means:
- the four web cards are served from `/cards/`;
- the identity overlay is the card alone, with the codename on it and three buttons under it;
- dismissing it turns the top-left role card into the emblem chip at once;
- in `infiltratorSide = 'humans'` games no human ever opens a day, a discussion round or the ice breaker;
- the lobby button matches "Copy code" in all three looks;
- typecheck and the whole suite pass, and the tests in section 5 exist.

## 1. Assets (already in this folder)

| Path | What |
| --- | --- |
| `build/assets/reference/role-cards/01-hunters.png`, `02-guardian.png`, `03-infiltrator.png`, `04-mastermind.png` | The source art, 1024×1536. Each card already prints the game name "unverifAId" at the top, the title, the team's goal and the role's power. |
| `build/assets/reference/role-cards/original/` | The same four paintings as first made, which printed the old name "AI AGAINST HUMANITY". `pipeline/role-cards/patch_card_title.py` turns them into the files above. |
| `build/assets/runtime/public/cards/<key>.webp` | Web copies, 640×960, for `key` in `hunter`, `guardian`, `infiltrator`, `mastermind`. |
| `build/assets/runtime/public/cards/<key>-sign.webp` | The emblem cropped from each card, 160×160, for the chip. |
| `build/assets/pipeline/role-cards/patch_card_title.py`, `export_role_cards.py` | Rebuild the source PNGs from `original/` (the name line only) and then the webp files from the PNGs. Only needed if the art changes; the PNG and webp files are already the exact output. |

Copy the eight webp files into `src/client/public/cards/`:

```bash
mkdir -p src/client/public/cards
cp build/assets/runtime/public/cards/*.webp src/client/public/cards/
```

They are served as `${import.meta.env.BASE_URL}cards/<file>`. They are restored assets like the models and textures. They are listed in
`build/assets/SHA256SUMS.txt` under `runtime/public/cards/`, so `npm run assets:restore` copies and verifies them. Their
copies in `src/client/public/cards/` are **not** committed: add `/src/client/public/cards/` to `.gitignore` next to
`public/models/` and `public/textures/`.

The build packaging test (Q-16/Q-17 in `tests/build/client-build.test.ts`) counts the public manifest entries. Raise it from
`16 + 9 + 3` to `16 + 9 + 3 + 8`, and check that all eight `cards/*.webp` files are in the build output.

Record the choice in `11-decisions-and-release-gates.md`: the role cards follow the restored-asset rule, with the
source PNGs in `reference/role-cards/` and the export script in `pipeline/role-cards/`.

**There is no Examiner picture.** The Examiner gets the same card drawn in HTML (section 2.1) with the Hunters' eye
emblem (`hunter-sign.webp`).

## 2. Client

### 2.1 New module `src/client/roleCards.ts`

```ts
import type { Role } from '../shared/protocol';

export type RoleCardKey = 'hunter' | 'guardian' | 'examiner' | 'infiltrator' | 'mastermind';

interface CardFace {
  title: string;
  side: 'hunter' | 'infiltrator';
  sections: [string, string][]; // label, text: exactly as printed on the card
  art: boolean;                  // a picture exists in public/cards
  sign: RoleCardKey;             // which emblem stands for this role
}

const HUNTERS: [string, string] = ['Hunters', 'Find and vote out every Infiltrator to win.'];
const INFILTRATORS: [string, string] = ['Infiltrators', 'Blend in. Equal or outnumber the Hunters to win.'];

const FACES: Record<RoleCardKey, CardFace> = {
  hunter: { title: 'Hunters', side: 'hunter', sections: [HUNTERS, ['Your role', 'Observe. Question. Vote.']], art: true, sign: 'hunter' },
  guardian: { title: 'Guardian', side: 'hunter', sections: [HUNTERS, ['Special role', 'Shield one player each blackout, including yourself. Blocks Erase, not votes.']], art: true, sign: 'guardian' },
  examiner: { title: 'Examiner', side: 'hunter', sections: [HUNTERS, ['Special role', 'Examine one player each blackout and learn whether they are human or AI.']], art: false, sign: 'hunter' },
  infiltrator: { title: 'Infiltrator', side: 'infiltrator', sections: [INFILTRATORS, ['Blackout', 'Suggest a target to your Mastermind.']], art: true, sign: 'infiltrator' },
  mastermind: { title: 'Mastermind', side: 'infiltrator', sections: [INFILTRATORS, ['Special role', 'Choose the blackout target. Only your Erase counts.']], art: true, sign: 'mastermind' },
};
const ROOT = `${import.meta.env.BASE_URL}cards/`;
```

Exports:

- **`roleCardKey(role: Role, isMastermind: boolean): RoleCardKey`.** `infiltrator` maps to `mastermind` when `isMastermind`, otherwise to `infiltrator`. Every other role maps to itself.
- **`roleSignHtml(key)`.** Returns `<img class="role-sign" src="${ROOT}${FACES[key].sign}-sign.webp" alt="" draggable="false" />`.
- **`roleArtHtml(key, codename?)`.** The whole card, built like this:
  ```html
  <div class="role-art {side}" data-card="{key}" role="img" aria-label="{You are CODENAME. }{Title}. {Label}: {text} {Label}: {text}">
    <div class="role-art-face" aria-hidden="true">
      <span class="role-art-kicker brand-name">unverifAId</span>
      <img class="role-art-sign" src="{ROOT}{sign}-sign.webp" alt="" draggable="false" />
      <span class="role-art-title">{Title}</span>
      <span class="role-art-rule"></span>
      <div class="role-art-text"><p><span>{Label}</span>{text}</p> …one p per section…</div>
    </div>
    <!-- only when face.art: --><img class="role-art-picture" src="{ROOT}{key}.webp" alt="" draggable="false" />
    <!-- only when codename given: --><div class="role-art-you" aria-hidden="true"><span>You are</span><b>{CODENAME}</b></div>
  </div>
  ```
  - Escape every inserted string.
  - Do not call it `roleCardHtml`: `hud-model.ts` already has a `roleCardHtml`.
- **`hideBrokenPictures(root: HTMLElement)`.** Adds a capturing `error` listener: when the failing target is an `HTMLImageElement`, it adds the class `broken`. A broken picture then uncovers the HTML face, and a broken sign uncovers the chip's shield icon.
- **`preloadRoleCards()`.** Runs once per page. For every face, it does `new Image().src = …` on the card picture when `art` is true, and on the sign when `sign === key`. It is a no-op when `Image` is undefined (unit tests).

### 2.2 The identity overlay: the card alone

Replace the body of `identityHtml(pub, priv)` in `hud-model.ts`.

- **Remove:** the side panel. That means the kicker "The cards are dealt", the "You are …" heading, the avatar and look text, the role badge, the role blurb, the team line, the partner line and the footnote "Your role card stays in the top left."
- **Keep:** the dialog semantics and the three button ids.

```html
<div class="identity-deal {team}" role="dialog" aria-modal="true" aria-label="Your role card">
  {roleArtHtml(roleCardKey(priv.role, priv.isMastermind), me.codename)}
  <div class="identity-actions">
    <button type="button" id="identity-find" class="primary">Show me at the table</button>
    <button type="button" id="identity-ok">Got it</button>
    <button type="button" id="identity-menu" class="small">Main menu</button>
  </div>
</div>
```

The partner and Mastermind information is not lost: the role sheet behind the chip still shows it (section 2.4).

Delete the now-unused CSS:
- In `base.css`, delete every rule for `.identity-card`, `.identity-kicker`, `.identity-name`, `.identity-look`, `.identity-avatar`, `.identity-head`, `.identity-body`, `.identity-role`, `.identity-role-name`, `.identity-team`, and `.identity-card p` / `.row`.
- Keep `@keyframes bob`: other rules use it.
- Search `theme.css` and `themes/*.css` for the same selectors and remove those too.

### 2.3 Chip timing

- **In `Hud.hideIdentity`:** when the card was visible and this is not practice, collapse the role card straight away and treat it as the player's choice. In effect, call `chooseRoleCard(true)` instead of `armRoleChip()`.
- **When no card was dealt** (a reload mid-game), the 15-second countdown from build/13 still applies unchanged.
- **Practice is unchanged:** its role card never shrinks.
- **In `Hud.setState`** (or the place that first receives state), call `preloadRoleCards()`.
- **After the `byId(doc, 'role-card')` and `byId(doc, 'identity')` lookups in the constructor,** call `hideBrokenPictures` on both elements.

### 2.4 The chip and the role sheet (`roleChipWrap` / `roleCardHtml` in `hud-model.ts`)

Spectators keep today's plain chip (the shield icon and "Spectating").

For a seated player, the chip button becomes:

```html
<button class="role-chip with-sign {team}{ out}" type="button" title="Show your role card">
  {roleSignHtml(roleCardKey(role, isMastermind))}{ROLE_CHIP_ICON}
  <span class="role-chip-text"><span class="role-chip-name">{chip label}</span><span class="role-chip-you">You · {codename}</span></span>
</button>
```

- The chip label is today's: `Mastermind` or `roleTitle(role)`, plus ` · out` when eliminated.
- `team` is `teamOf(role)`.
- ` out` is added when the player is eliminated.

At the end of the role sheet, before the status reports, add this button. Leave it out in practice:

```html
<button type="button" class="small show-card" title="Open your illustrated role card">Show my card</button>
```

In the `role-card` click handler, `button.show-card` reopens the dealt card: set `identityDismissed = false`, then `showIdentity()`. Closing it again goes through `hideIdentity` as usual. The intro tour is marked once and does not repeat.

Update the intro tour step in `tours.ts` ("Your role card") to:

> Your role sits here: its sign, its name and your codename. Hover it to read who you are, what you look like and your team, or click it to keep that open. <b>Find me</b> swings the camera back to your character whenever you lose it, and <b>Show my card</b> brings your role card back.

### 2.5 CSS

Add the following to `base.css`. Put the chip rules right after the existing `#hud #role-card.collapsed .role-chip svg` rule. Put the card rules after where the identity rules were.

`surface-in` already exists in `theme.css`. The Cinzel, Inter and Montserrat fonts are already loaded by `index.html`.

```css
/* With a role: the emblem from the illustrated card, the role name and your codename. */
#hud #role-card.collapsed .role-chip.with-sign { gap: 11px; padding: 5px 18px 5px 5px; border-left-color: #9cb594; text-transform: none; letter-spacing: 0; }
#hud #role-card.collapsed .role-chip.with-sign.infiltrator { border-left-color: #c27a7f; }
#role-card .role-sign { flex: none; width: 46px; height: 46px; border-radius: 8px; box-shadow: 0 0 0 1px #b38f5a99, 0 4px 12px #0008; }
#role-card .role-sign.broken { display: none; }
#hud #role-card.collapsed .role-chip.with-sign svg { display: none; }
#hud #role-card.collapsed .role-chip.with-sign .role-sign.broken + svg { display: block; }
#role-card .role-chip.out .role-sign { filter: grayscale(1) brightness(0.7); }
.role-chip-text { display: flex; flex-direction: column; align-items: flex-start; gap: 1px; line-height: 1.15; }
.role-chip-name { font-family: Cinzel, Georgia, serif; font-size: 1.02rem; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; }
.role-chip-you { color: var(--muted); font-size: 0.74rem; font-weight: 600; letter-spacing: 0.02em; }
#role-card .show-card { margin-top: 8px; }

/* The dealt role card: the illustrated card with your codename on it, and the buttons under it. */
.identity-deal { display: flex; flex-direction: column; align-items: center; gap: 18px; }
.identity-deal .role-art { flex: none; height: min(calc(100vh - 140px), 680px); animation: card-deal 0.75s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
/* The buttons wear the card's colours, not the UI theme's. */
.identity-actions { display: flex; gap: 10px; align-items: center; animation: surface-in 0.45s 0.5s ease-out both; }
#identity .identity-actions button { border: 1px solid #b38f5a80; border-radius: 8px; background: #12110fe6; color: #ece4d4; font-family: Inter, 'Segoe UI', system-ui, sans-serif; letter-spacing: normal; text-transform: none; text-shadow: none; box-shadow: 0 8px 24px #0008; }
#identity .identity-actions button.primary { border-color: #b38f5a; background: linear-gradient(#c9a66b, #a7834f); color: #17130c; font-weight: 700; }
#identity .identity-actions button:hover { border-color: #d9b77a; }
/* The looks set an inherited glow and their own focus ring; neither reaches the card or its buttons. */
#identity .identity-actions button:focus-visible { outline: 2px solid #d9b77a; outline-offset: 3px; }
@keyframes card-deal {
  from { opacity: 0; transform: perspective(1400px) translateY(40px) rotateY(-80deg) scale(0.9); }
  55% { opacity: 1; }
  to { transform: none; }
}
@keyframes card-sheen { to { transform: translateX(120%); } }

/* The card. The picture covers an HTML copy of it, which shows when there is no picture (the Examiner)
   or it fails to load. Sizes follow the card's height (cqh), like print on a card. */
.role-art { --card-ink: #ece4d4; --card-gold: #b38f5a; --card-side: #9cb594; --card-glow: rgba(92, 128, 88, 0.35); position: relative; aspect-ratio: 2 / 3; container-type: size; overflow: hidden; border-radius: 14px; background: radial-gradient(ellipse 60% 30% at 50% 27%, var(--card-glow), transparent 70%), #12110f; box-shadow: 0 30px 80px #000c, 0 0 0 1px #b38f5a40; text-shadow: none; user-select: none; }
.role-art.infiltrator { --card-side: #c27a7f; --card-glow: rgba(120, 36, 44, 0.4); }
.role-art::after { content: ''; position: absolute; inset: 0; background: linear-gradient(110deg, transparent 35%, rgba(255, 236, 196, 0.16) 50%, transparent 65%); transform: translateX(-120%); animation: card-sheen 1.3s 0.65s ease-out forwards; pointer-events: none; }
.role-art-picture { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
.role-art-picture.broken, .role-art-sign.broken { display: none; }
.role-art-face { position: absolute; inset: 2.2cqh; display: flex; flex-direction: column; align-items: center; border: 1px solid var(--card-gold); color: var(--card-ink); font-family: Inter, 'Segoe UI', system-ui, sans-serif; }
.role-art-kicker { margin-top: 4.2cqh; font-size: 1.45cqh; letter-spacing: 0.35em; text-transform: uppercase; opacity: 0.85; }
.role-art-sign { width: 42cqw; height: 42cqw; margin-top: 6cqh; border-radius: 50%; object-fit: cover; -webkit-mask-image: radial-gradient(circle, #000 55%, transparent 71%); mask-image: radial-gradient(circle, #000 55%, transparent 71%); }
.role-art-title { margin-top: 6cqh; font-family: Cinzel, Georgia, serif; font-size: 5.4cqh; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; }
.role-art-rule { width: 25cqw; height: 1px; margin: 3cqh 0 4cqh; background: var(--card-gold); }
.role-art-text { align-self: stretch; padding: 0 9cqw; }
.role-art-text p { margin: 0 0 3.2cqh; font-size: 2.3cqh; line-height: 1.35; }
.role-art-text span { display: block; margin-bottom: 0.6cqh; color: var(--card-side); font-size: 1.6cqh; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; }

/* Your codename, printed in the blank lower part of the card in the card's own type and colours. */
.role-art-you { position: absolute; left: 8cqw; right: 8cqw; bottom: 5cqh; display: flex; flex-direction: column; align-items: center; gap: 0.5cqh; text-align: center; animation: surface-in 0.5s 0.7s ease-out both; }
.role-art-you span { color: var(--card-side); font-family: Montserrat, Inter, 'Segoe UI', system-ui, sans-serif; font-size: 1.55cqh; font-weight: 700; letter-spacing: 0.32em; text-transform: uppercase; }
.role-art-you b { max-width: 100%; overflow: hidden; color: var(--card-ink); font-family: Cinzel, Georgia, serif; font-size: 4.4cqh; font-weight: 600; letter-spacing: 0.08em; line-height: 1.1; text-overflow: ellipsis; white-space: nowrap; text-shadow: 0 2px 10px #000; }
```

Rules:

- **The card and its buttons look the same under every interface look.** No theme file may restyle `.role-art*`, `.identity-actions` or `.role-art-you`. The card has its own palette:
  - ivory `#ece4d4`;
  - gold `#b38f5a`;
  - green `#9cb594` for the Hunters' side;
  - wine `#c27a7f` for the Infiltrators'.
- **Not red, not the theme accent, no avatar colours.** The name on the card is ivory Cinzel. "YOU ARE" uses the side colour.
- **Two rules keep inherited theme styling off the card.** The Phosphor look sets a green `text-shadow` on the root, which every element inherits, so `.role-art` sets `text-shadow: none` (`.role-art-you b` keeps its own shadow). Every look draws its own `:focus-visible` ring on buttons, and "Got it" gets focus when the card opens, so the three card buttons get a gold outline (`#d9b77a`, 2px, offset 3px) instead.
- **Reduced motion:** the existing global reduced-motion rules already switch off `card-deal`, `card-sheen` and `surface-in`. With them off, the card shows at once and the sheen stays hidden off to the left.

## 3. Server: an AI opens every day when the humans are in disguise

In `src/server/logic.ts`, give `speakingOrder` an optional third parameter:

```ts
export function speakingOrder(livingSeats: readonly number[], dayNumber: number, canOpen?: (seat: number) => boolean): number[]
```

Change only how the start is picked:

1. Compute today's `offset` as now, on the sorted list.
2. If `canOpen` is given, step forward from `offset` (wrapping) to the first seat with `canOpen(seat) === true`, and start there.
3. If no seat qualifies, keep the plain offset.

The rest of the rotation is unchanged.

In `src/server/game.ts`:
- Add a private `dayOrder(day: number)`. It returns `speakingOrder(this.livingNumbers(), day, side === 'humans' ? (seat) => this.table.seats[seat]?.isAI === true : undefined)`, where `side` is the game's `infiltratorSide`. Use whatever field this Game keeps it in.
- Use `dayOrder` at all three call sites: the discussion rounds (~line 1770), the ice breaker (~1802) and the later rounds in the upcoming-speakers list (~2252).
- Use it for anything else that derives a day's order. The challenge rule's "next speaker" and `upcomingSpeakers` must stay consistent with who really speaks.

While that game runs, there is always a living AI: the humans win the moment they equal the AI.

The other mode keeps the plain rotation.

Add this paragraph to the end of build/03 §7.1:

> **An AI always opens when the humans are in disguise.** With `infiltratorSide = 'humans'`, the start of the day's order moves forward to the next AI seat when the rotated start is a human. The same order drives the ice breaker, every discussion round, the challenge rule's next speaker and `upcomingSpeakers`.

## 4. The lobby's Main menu button

In `src/client/shell.ts`, change `<button type="button" id="main-menu-lobby" class="small link">← Main menu</button>` so it has no class. It then gets the plain button look, the same as "Copy code" (which has no class either), under every interface look.

In `theme.css`, change `#main-menu-lobby { margin-bottom: 8px; }` to `14px`.

## 5. Tests

- **`roleCards`:**
  - `roleCardKey` maps hunter, guardian, examiner and infiltrator to themselves, and infiltrator with `isMastermind` to `mastermind`.
  - `roleArtHtml('mastermind')` contains `cards/mastermind.webp`.
  - `roleSignHtml('guardian')` contains `cards/guardian-sign.webp`.
  - `roleArtHtml('examiner')` has no `role-art-picture`, contains `cards/hunter-sign.webp` and contains `Examiner`.
  - `roleArtHtml('hunter', 'Nova')` contains `role-art-you` and `Nova`, and escapes a codename such as `<b>`.
- **`identityHtml`:**
  - It contains `role-art`, the codename and the three button ids.
  - It no longer contains `identity-avatar` or "The cards are dealt".
- **The chip:**
  - A seated player's role card HTML contains `role-chip with-sign`, the sign image and `You · {codename}`.
  - It contains `show-card` outside practice and not in practice.
  - A spectator's chip has no sign.
- **Chip timing:** hiding a visible identity card (outside practice) leaves `#role-card` with class `collapsed` immediately. The build/13 countdown tests still pass.
- **`speakingOrder`:**
  - With seats `[0, 2, 5, 7]` and only 5 and 7 allowed, day 1 gives `[5, 7, 0, 2]`, day 4 gives `[7, 0, 2, 5]` and day 5 gives `[5, 7, 0, 2]`.
  - With nobody allowed, `[0, 2]` on day 2 gives `[2, 0]`.
- **A full game:** play 8 seeded games with mock brains, two humans, `aiCount: 3`, `infiltratorSide: 'humans'`, `discussionRounds: 2` and the ice breaker on. Group the turns that are neither defences nor challenges by day and round, and check that the seat that spoke first in each group is an AI. Make sure this test fails if `dayOrder` passes no `canOpen`; it should fail for at least one seed.
- **Lobby:** `#main-menu-lobby` has neither the `small` nor the `link` class.

Run `npm run typecheck` and the whole regular suite from PowerShell. The browser suite (`AAH_E2E=1`) is optional here. If you run it, `PlayerBot` dismisses the identity card with `#identity-ok`, which still exists.
