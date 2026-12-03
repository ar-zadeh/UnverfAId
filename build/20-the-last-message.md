# 20 — The AI weigh the message just shown less, unless it attacks them

## Kiro implementation scope

The owner checked the build/19 work and asked for one more change, in their words: "Another important addition is should be that humans can't read and react to the previous message during the rounds. Ask it to consider the last message less unless it is attacking him or her directly".

Why. A message appears only when its turn ends, and the next speaker's 30 seconds start at that same moment. A human has usually typed most of their message before the one right before theirs appears, so humans rarely answer it.

The save of the live game (4 humans, 2 AI, AI in Disguise) shows it:
- On Day 1 the AI Mateo spoke right after Alice and built his line on hers: "samuel might just have terrible taste. id look at rachel instead". That line named Rachel.
- Rachel spoke next, and she did not answer it at all: "alice and mateo are on my list. their answers are too polished".
- The humans did answer when they were attacked directly. Samuel came back at Alice: "He is just attacking me for no reason".

An AI that builds every message on the one just shown stands out. So the AI give the message that appeared as their turn began little weight, unless it attacks them directly. This applies in both modes. When the humans are in disguise, it keeps the AI's register one the humans can actually copy.

The changes:

1. **The game tells the AI which message was just shown** (section 1): a new `justShown` field in the speak context.
2. **The prompts** (section 2): one new table line in the system prompt, one line in discussion and defence turns, and one discussion move reworded.

There is no protocol change: `SpeakContext` is server-internal, and `justShown` holds only what the table was shown. The decision is D-28 in [the ledger](11-decisions-and-release-gates.md).

**Do not run anything.** No tests, no type check, no build, no dev server, no browser suite, no game of any size (`.kiro/steering/no-checks.md`). Edit the tests that the change makes wrong and add the tests of section 3, but do not run them. Text marked EXACT goes in word for word; names are filled in from the game.

The user will check by hand that:
- an AI that speaks right after another player usually does not answer that message, and builds on earlier ones;
- an AI that the message just shown attacks by name does answer it;
- challenge answers still answer the challenged message, and ice breaker answers are unchanged.

## 1. The game tells the AI which message was just shown

`contract.ts`: `SpeakContext` gets `justShown?: { name: string; text: string; namesYou: boolean }`.

`game.ts` `speakContext` fills it (`justShownFor`) only when all of these hold:
- the table's latest reveal (`lastReveal`) showed a message: text not null and not struck;
- it came from another seat;
- it was revealed at most `JUST_SHOWN_MS` = 2_000 ms before this turn opened. `TurnRun` records `openedAt` for this.

The time window keeps it simple:
- inside a round, turns follow each other at once;
- the first turn of a day, and the first defence after the accusations, come long after the last reveal, so they get no `justShown`. (`lastReveal` is also cleared on every phase change.)

With challenges on, the 6 s challenge call after a discussion message also puts the next turn outside the window, so that turn gets no `justShown` either. Challenges are off by default.

Fill the fields like this:
- `name` is the codename of the seat that sent the message;
- `text` is the shown text;
- `namesYou` is `mentions(text, <the speaker's codename>)` from `logic.ts`. It matches case-insensitively, and messages are lowercase now.

It is set on every speak call where it applies. The prompts below decide where it is used: in discussion and defence turns only, never in a challenge answer (which answers a message on purpose) or an ice breaker answer.

## 2. Prompts (`prompts.ts`)

### 2a. `tableLines`

Right after the line "- Players cannot scroll back: ...", add this line for both sides. EXACT:

"- Each message appears only when its turn ends, and the next speaker's clock starts at that moment. So people have typed most of their message before they see the one right before theirs, and they rarely answer it: they build on what was said and done before it. The exception is a message that attacks them directly. Anyone answers that."

### 2b. `speakPrompt`, discussion and defence turns, when `justShown` is set

One line right after the first "Day N, ..." line of the Now section (`justShownLine`).

When it does not name you. EXACT:

`${name}'s message, the last one in the log, appeared just as your turn began. A person in your seat would have typed most of their message before it appeared, so they could not really answer it. Do the same: leave it out and build on what was said and done before it, unless it clearly goes after you.`

When it names you. EXACT:

`${name}'s message, the last one in the log, appeared just as your turn began, and it names you. If it attacks you directly, answer it the way anyone who just got called out would. If it does not, leave it out and build on what was said and done before it.`

The lines do not quote the message again: repeating it would only draw more attention to it. There is no such line without `justShown`, in a challenge answer or in an ice breaker answer.

### 2c. `discussionMoves`

"react to the last message the way you honestly would (surprised, annoyed, amused or confused), then say what you make of it" now contradicts this rule. It becomes, EXACT:

"react to something said earlier today the way you honestly would (surprised, annoyed, amused or confused), then say what you make of it"

Nothing else in the prompts changes. The thumbs reaction prompt stays: a thumb at the message just shown is quick, and people do give one.

## 3. Tests (edit and add, do not run)

Game level, with capturing scripted brains (`tests/engine/just-shown.test.ts`, challenges off):
- A discussion turn that opens right after a shown message gets `justShown` with that seat's codename and text.
- After a silent or struck turn there is no `justShown`.
- The first turn of Day 2 gets none (and the first turn of Day 1; a later Day 2 turn does, as a contrast).
- The first defence after the accusations gets none, and the second defence gets the first one.
- `namesYou` is true when the text names the speaker's codename (lowercase) and false otherwise.

Prompts (`tests/ai/prompts.test.ts`):
- A discussion prompt and a defence prompt each carry the not-named line, or the named line, exactly as given, right after the "Day N" line, on both sides.
- No such line appears without `justShown`, in a challenge prompt or in an ice breaker prompt.
- Both sides' system prompts contain the new table line, right after the scroll-back line.
- No discussion move contains "last message".

## 4. Docs

- This document.
- build/05: the table lines of the system prompt, the speak prompt sections for discussion and defence, the discussion moves, and the `SpeakContext` fields, word for word with the code.
- build/11: decision D-28.
