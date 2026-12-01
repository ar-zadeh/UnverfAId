# 12. Guided practice tutorial

This document replaces the 16-page "How to play" overlay (build/07 §9) with a **guided practice game**. The player learns by playing a scripted table in the real game screen, guided by one floating card that is read aloud. Build it from this spec. Everything needed is here, and the voice recordings are already in the repo.

## 1. What the player gets

1. **Welcome dialog.** A first visit (signed in, no saved room, tutorial not yet seen) opens a welcome dialog: "Let's show you around." The landing page's How to play button, the lobby's Open the full tutorial link and the in-game `?` button reopen it at any time.
2. **Practice table.** Start guided practice switches to the normal game screen with a scripted, browser-only six-seat table. The player is Cedar (seat 2), a Hunter. The other five are scripted bots with 15-second turns. **Nothing is sent to the server.** If the player was in a live game, it keeps running in the background, and practice returns to it on exit.
3. **Lesson card.** One floating card walks through **23 basic lessons**, starting with a briefing card, in five chapters, then offers two optional blackout lessons: Guardian, and Infiltrator Mastermind. Each card has:
   - a chapter tag, a title and the body text;
   - a gold "Try it" task that turns into a green "Done" check;
   - a Continue button with its own label per card;
   - Exit, a reading-speed button and a voice on/off button.
4. **Pointers.** A **spotlight** (the room dims around a glowing frame) marks what to look at. A **beacon** (a pinging ring and a tapping cursor) marks the exact control to click, until the task is done. On cards about a message, the **speech bubble glows** as the voice mentions it (see §19).
5. **Voice.** Each card's text is read aloud from pre-recorded clips. The background music dips while it speaks, and the on/off choice is remembered.

The game clock is frozen whenever a card is waiting. It runs only for the scripted 15-second bot turns and the blackouts. Nothing can be paused: Continue ends Ash's turn, Birch's defence or a blackout at once (see §14, §16 and §18).

## 2. Files

| New or changed | Purpose |
|---|---|
| `src/client/tutorialGame.ts` (new) | `TutorialGame`: the deterministic practice table (§3). No DOM. |
| `src/client/tutorialLessons.ts` (new) | `LESSONS`, `FOUND_HTML`, `spokenText()`, `voiceLines()` (§4). No DOM; it imports only types. |
| `src/client/tutorialLayout.ts` (new) | `placeTutorialCallout()` and `overlapArea()` (§6). Pure functions. |
| `src/client/tutorialVoice.ts` (new) | `TutorialVoice` clip player (§8.1). |
| `src/client/tutorial.ts` (rewrite) | `Tutorial` UI: welcome, card, spotlight, beacon, frame loop (§5). Replaces the 16-page tutorial. |
| `src/client/tutorial.css` (new) | All `.practice-*` styles (§7), imported by tutorial.ts. |
| `scripts/tutorial-voice.ts` (new) | Clip recorder, `npm run voice:tutorial` (§8.2). Typecheck must cover `scripts/`. |
| `src/client/assets/tutorial-voice/` (**already present, do not modify**) | 26 mp3 clips plus `manifest.json` (§20). |
| `app.ts`, `hud.ts` / `hud-model.ts` / `compose.ts`, `audio.ts`, `shell.ts` | Integration (§9). |

`tutorial.ts` must not import any module that touches `window` or `document` when it loads. Tests build `Tutorial` with stubbed globals. Pass the voice player in as an option.

## 3. The practice table (`TutorialGame`)

### 3.1 Constants and types

- `TUTORIAL_BOT_SECONDS = 15` and `TUTORIAL_YOU = 2`.
- `BASIC_LESSONS`, in this order (22 entries):
  `briefing, environment, speaker, bot_message, thumbs_up, thumbs_down, compose, compose_options, message_result, accuse, accusation_result, defence_intro, bot_defence, defence_read, defence, defence_result, vote, hands, vote_self, verdict, outcomes, lessons`
- `TutorialBranch = 'guardian' | 'infiltrator'`.
- `TutorialStep` = any basic lesson, or `guardian`, `guardian_run`, `guardian_result`, `infiltrator`, `infiltrator_run`, `infiltrator_result`.

### 3.2 State

- `step` (starts at `briefing`), `now` (virtual ms; constructor argument, default `Date.now()`), `running`, `paused`.
- `completed: Set<TutorialBranch>`.
- `pub: PublicState` and `priv: PrivateState`, using the real protocol types. **Do not change the protocol for the tutorial.**
- Private: `foundSelf`, `reacted`, `answeredVote` and `deadline`.

### 3.3 The table, set by `resetTable()` in the constructor and at the start of each branch

**`pub`:**
- `roomCode: 'PRACTICE'`, `phase: 'intro'`, `dayNumber: 1`, `discussionRound: 1`, `blackoutRound: 0`.
- `statusReportsRemaining: 0` and `statusVote: null`. Every other field is empty, null or false:
  - `latestStatusReport`, `phaseEndsAt`, `currentSpeakerSeat`, `turnEndsAt`, `icebreaker`, `challenge`, `lastReveal`, `voteCandidateSeat`, `winner`, `accusationResult` and `voteResult` are null;
  - `upcomingSpeakers`, `challengesUsed`, `hands` and `suspects` are `[]`;
  - `reviewing`, `handsUp` and `accusationsRevealed` are false.
- `serverNow: now`.
- Players, seats 0 to 5. All start `alive: true`, with `revealedRole: null` and `eliminatedBy: null`:

  | Seat | Codename | Colour | Skin |
  |---|---|---|---|
  | 0 | Ash | `#7f9cb5` | `#d2a679` |
  | 1 | Birch | `#d9c58c` | `#8d6245` |
  | 2 | Cedar | `#c96a4a` | `#be8c65` |
  | 3 | Dune | `#d5a04a` | `#edc4a5` |
  | 4 | Ember | `#b56ad0` | `#80543b` |
  | 5 | Fern | `#5fb98a` | `#c89778` |

- `config`: `DEFAULT_CONFIG` with these overrides: `humanCount 4`, `aiCount 2`, `aiModels []`, `turnSeconds 15`, `enableGuardian true`, `enableExaminer false`, `challenges false`, `icebreaker false`, `startWithDay true`, `blackoutRoundSeconds 15`, `blackoutRounds 1`. **Never mutate `DEFAULT_CONFIG` itself.**

**`priv`:**
- `yourSeat 2`, `role 'hunter'`, `partnerCount 0`, `canAct true`.
- Empty: `blackoutPartners`, `examinations`, `yourAccusations` and `blackoutSignals` are `[]`.
- False: `submitted`, `statusVoteRaised`, `isMastermind` and `challengeRaised`.
- Null: `sentText`, `yourVote`, `blackoutTarget`, `blackoutMastermindSeat` and `challengeChoice`.

### 3.4 `canContinue`

- False while `running`.
- `environment`: `foundSelf`. `thumbs_up` and `thumbs_down`: `reacted`.
- `compose`, `compose_options` and `defence`: `priv.sentText` is set.
- `accuse`: seat 1 is in `yourAccusations`. `vote`: `answeredVote`.
- `guardian`: `blackoutTarget === 3`. `infiltrator`: `blackoutTarget !== null`.
- `lessons`: false. Every other step: true.

### 3.5 Methods

- **`secondsRemaining`**: `max(0, ceil((deadline - now) / 1000))`.
- **`snapshot()`**: set `pub.serverNow = now` and return a `structuredClone` of `{ t: 'state', pub, priv }`. The renderer keeps earlier snapshots to detect eliminations, so never hand out live references.
- **`findSelf()`**: on `environment`, set `foundSelf`.
- **`act(message): boolean`**. Only the action being practised changes the table. Anything else returns false and changes nothing.
  - `say` during `compose`, `compose_options` or `defence`: clean the text with the real `cleanMessage(text, config.maxMessageChars)`. If the result is empty, return false. Otherwise set `submitted = true` and `sentText` to the cleaned text.
  - `gesture` while the phase is `day_discussion`, `day_trial`, `day_accuse` or `day_vote`: return true (the reaction still plays). Set `reacted` only when `message.kind === step`.
  - `accuse` during `accuse` with a valid target (an integer seat, alive, not you): add the seat to `yourAccusations` or remove it, following `accused`.
  - `vote` during `vote` with target `null` or `1`: set `yourVote` and `answeredVote`.
  - `blackout` during `guardian` or `infiltrator`: `null` clears the target. A seat must be alive (you may pick yourself only as the Guardian) and must not be a partner. Set `blackoutTarget`.
- **`next(): boolean`**: does nothing unless `canContinue`.
  - `guardian` → `guardian_run`, and `infiltrator` → `infiltrator_run`.
  - `*_result` → add the branch to `completed`, then go to `lessons`.
  - Otherwise go to the next entry in `BASIC_LESSONS`.
- **`choose(branch)`**: only on `lessons`. Call `resetTable()`, then:
  - **Guardian**: `priv.role = 'guardian'`.
  - **Infiltrator**: `config.infiltratorSide = 'humans'`, `humanCount 2`, `aiCount 4`, `role 'infiltrator'`, `isMastermind true`, `partnerCount 1`, `blackoutPartners [4]`, `blackoutMastermindSeat 2`, `blackoutSignals [{ fromSeat: 4, targetSeat: 3, at: now }]`. Ember is your partner and suggests Dune.

  Then enter the branch step.
- **`togglePause()`** and **`pause()`**: only while `running`.
- **`tick(elapsedMs): boolean`**:
  - Ignore the call when not running, when paused, or when `elapsedMs` is non-finite or ≤ 0.
  - Advance `now` up to `deadline`. If the deadline is reached, stop running and return true:
    - `bot_message`: reveal seat 0 saying `birch keeps agreeing with everyone. i want to hear what birch actually thinks.`, then enter `thumbs_up`.
    - `bot_defence`: reveal seat 1 saying `agreeing does not make me guilty. cedar accused me without asking why.`, then enter `defence_read`.
    - `guardian_run`: enter `guardian_result`.
    - `infiltrator_run`: the confirmed target (if any) becomes `alive: false` with `eliminatedBy: 'blackout'`, then enter `infiltrator_result`.

### 3.6 Helpers and step entry

- **`speaking(seat, phase)`**: set `phase`, `currentSpeakerSeat = seat` and `turnEndsAt = now + 15 000`. Set `upcomingSpeakers = []` when the speaker is you, otherwise `[2]`. Set `submitted = false` and `sentText = null`.
- **`reveal(seat, text)`**: set `lastReveal = { seat, text, at: ++now, blocked: false, passed: false, pointAt: null }`, then clear the speaker and `turnEndsAt`.

`enter(step)` first resets: `now += 1`, running, paused and reacted to false, `priv.canAct = true`, `pub.phaseEndsAt = null`. It then applies the step:

| Step | Effect |
|---|---|
| `speaker`, `bot_message` | `speaking(0, 'day_discussion')` |
| `thumbs_up` | `speaking(1, 'day_discussion')` |
| `compose` | `speaking(2, 'day_discussion')` |
| `message_result` | `reveal(2, sentText)` |
| `accuse` | phase `day_accuse`, `lastReveal = null` |
| `accusation_result` | Ballots by voter seat 0 to 5: `[1]`, `[2]`, your accusations, `[1,2]`, `[2]`, `[]`. Each seat's tally is `{ seat, accusers, eligible: 5, onTrial: accusers ≥ 3 }`. Set `suspects`, `accusationResult = { tallies, suspects }` and `accusationsRevealed = true`. The result is that Birch and Cedar stand trial. |
| `defence_intro`, `bot_defence` | `speaking(1, 'day_trial')` |
| `defence` | `speaking(2, 'day_trial')` |
| `defence_result` | `reveal(2, sentText)` |
| `vote` | phase `day_vote`, `lastReveal = null`, `voteCandidateSeat = 1`, `answeredVote = false` |
| `hands` | `handsUp = true`. `hands = [{ seat: 1, voters: [0, 3] }]`, with seat 2 added to the voters if you voted 1. |
| `vote_self` | `voteCandidateSeat = 2`, `handsUp = false` |
| `verdict` | Phase `day_result`, candidate null. Push `{ seat: 2, voters: [1, 4] }` onto `hands`. `voteResult.votes` by voter seat 0 to 5 is `1, 2, yourVote, 1, 2, null`. `eliminatedSeat` is 1 if you voted 1, otherwise null; `tie` is true when null. An eliminated seat gets `alive: false` and `eliminatedBy: 'vote'`. |
| `guardian`, `infiltrator` | phase `blackout`, `blackoutRound = 1` |
| `guardian_result`, `infiltrator_result` | phase `lights_on`; clear `blackoutPartners`, `blackoutMastermindSeat` and `blackoutSignals` |

After the table above, `bot_message`, `bot_defence`, `guardian_run` and `infiltrator_run` also set `running = true` and `deadline = now + 15 000`. In a blackout this also sets `phaseEndsAt = deadline` and `canAct = false`. Otherwise it sets `turnEndsAt = deadline`.

## 4. Lesson copy (`tutorialLessons.ts`)

**Copy every string exactly**, including the curly apostrophes (’), curly quotes (“ ”) and the middle dots (·).

The recordings in `src/client/assets/tutorial-voice/manifest.json` store the spoken text of every card. A card stays silent if its words drift. **Section 20 replaces this check and the card list below:** today there are 26 clips, `manifest.clips[clipKey(step, look)].text` must equal `spokenText(lessonHtml(step, look))` for every step in every interface look, and `FOUND_HTML` no longer exists. **Use that as your check.**

```ts
export interface Lesson {
  chapter: string;
  title: string;
  html: string;
  /** What the spotlight frames. With a list, the first one on screen wins. */
  target?: string | string[];
  seat?: number;
  task?: string;
  cta?: string;
  /** The control to beckon toward until the task is done. The first one on screen wins. */
  hotspot?: string[];
  /** Words in the card where the voice mentions that control. The beacon waits for them, so it appears as they are said. */
  cue?: string;
  /** Words in the card where the voice starts talking about the message over the `seat` character. Their speech bubble glows from then on. */
  glow?: string;
  /** What to ask instead once the control the task names is gone (the dealt card can be put away with Got it). */
  altTask?: { gone: string; task: string };
}

/** A thumb under the message on display: only the shown bubble's strip has them, and never the typing bubble. */
const BUBBLE_THUMB = (kind: 'thumbs_up' | 'thumbs_down'): string =>
  `.bubble:not([hidden]):not(.typing) .bubble-actions:not([hidden]) button[data-react="${kind}"]:not([hidden])`;

export const LESSONS: Record<TutorialStep, Lesson> = {
  briefing: {
    chapter: '01 / The room', title: 'Before we begin',
    html: '<p><b>Welcome to practice.</b> This is a scripted game, and it pauses at almost every step so you can watch and learn.</p><p>A real game never pauses, so stay sharp and listen carefully. The fate of humanity is in your hands!</p>',
    cta: 'Let’s begin',
  },
  environment: {
    // The dealt card first, as in a real game. Dismissed with Got it instead, the beacon moves to the chip's Find me.
    chapter: '01 / The room', title: 'First, find yourself', target: ['#identity:not([hidden]) .role-art', '#role-card'],
    hotspot: ['#identity-find', '#role-card .find-me', '#role-card .role-chip'], cue: 'Show me at the table',
    html: '<p>Every game deals you a <b>role card</b>. You are <b>Cedar</b>, a Hunter. Everyone plays under a codename handed out at random each game.</p><p>Click <b>Show me at the table</b> to see your character. Look for the <b>YOU</b> tag, golden arrow and glowing ring.</p>',
    task: 'Click Show me at the table.', cta: 'I found my character',
    altTask: { gone: '#identity-find', task: 'Hover your role card in the top left, then click Find me.' },
  },
  icebreaker: {
    // The card in the middle while this lesson is open; it moves to the action panel when the player goes on.
    chapter: '02 / The ice breaker', title: 'Day 1 opens with an ice breaker', target: ['.icebreaker-stage', '#action .icebreaker-question'],
    html: '<p>Before the discussion starts, the Narrator opens with an <b>ice breaker</b>: one question that everyone answers in turn.</p><p>It is about everyday <b>human life</b>, so the AI in disguise have to <b>make their answers up</b>. Listen for answers that sound too neat, too generic or oddly vague. When the humans are in disguise, it asks about life as an AI instead.</p><p>Then the question moves to the top right, where you can read it again.</p>',
    cta: 'Who answers first?',
  },
  speaker: {
    chapter: '02 / The ice breaker', title: 'Who is talking?', target: '#turn-banner',
    html: '<p>The banner names whose turn it is. Right now it is <b>Ash</b>: gold name tag, gold ring, typing dots.</p><p>When the turn ends, the message appears in a speech bubble. Only the latest one is shown, so <b>remember who said what</b>.</p><p>Resume to watch Ash’s <b>15-second</b> turn.</p>',
    cta: 'Resume · watch Ash’s turn',
  },
  bot_message: {
    chapter: '02 / The ice breaker', title: 'The game is running: watch Ash', seat: 0,
    html: '<p>Ash is taking a <b>15-second turn</b>. Watch the gold marker and typing dots. The message stays hidden until the turn ends.</p><p>We’ll stop when the message appears.</p>',
  },
  // The thumbs sit under the message on display ("React at the table"), never on your own; the panel buttons are the
  // fallback for a table that cannot show controls on the characters.
  thumbs_up: {
    chapter: '03 / React and speak', title: 'Try a thumbs up', seat: 0, glow: 'Their message', hotspot: [BUBBLE_THUMB('thumbs_up'), '#action [data-g="thumbs_up"]'], cue: 'A thumbs up',
    html: '<p><b>Ash has finished.</b> Their message is now above their character. Birch is next to type.</p><p>A <b>thumbs up</b> backs the latest message, so here it supports <b>Ash</b>. It is a public reaction, separate from accusations and votes. In a real game, reactions appear together after a short interval.</p>',
    task: 'Click Thumbs up under Ash’s answer.',
  },
  thumbs_down: {
    chapter: '03 / React and speak', title: 'Try a thumbs down', seat: 0, hotspot: [BUBBLE_THUMB('thumbs_down'), '#action [data-g="thumbs_down"]'], cue: 'Try it',
    html: '<p><b>Thumbs down</b> shows doubt or disagreement. Try it and watch the gesture by your character.</p><p>Your latest reaction replaces the previous one. Reactions stay visible until the next message appears. Neither thumb eliminates anyone.</p>',
    task: 'Click Thumbs down under Ash’s answer.', cta: 'Continue to my turn',
  },
  compose: {
    chapter: '03 / React and speak', title: 'Your turn to answer', target: '#compose', hotspot: ['#send:not(:disabled)'], cue: 'click Send',
    html: '<p>It is <b>your turn</b>. Type below, then click <b>Send</b> or press <b>Enter</b>.</p><p>You can draft any time but only send on your turn. Punctuation is removed as you type; dots stay.</p>',
    task: 'Type your answer and send it.', cta: 'Next · message options',
  },
  compose_options: {
    chapter: '03 / React and speak', title: 'Before your message goes out', target: '#compose .auto-send',
    html: '<p><b>Your message is saved, still private.</b> Edit it and press <b>Update</b> to replace it.</p><p>This option sends your latest draft automatically when time runs out. You can try it now. When you resume, your turn ends and the table sees the final version.</p>',
    cta: 'Resume · reveal my message',
  },
  message_result: {
    chapter: '03 / React and speak', title: 'That is what the table sees', seat: 2, glow: 'Your message',
    html: '<p>Your message is now in Cedar’s speech bubble. Sending saved it; ending the turn revealed it.</p><p>Say nothing and the table sees <b>“says nothing”</b>. Practice now moves to the end of discussion, when everyone chooses whom to accuse.</p>',
    cta: 'Continue to accusations',
  },
  accuse: {
    chapter: '04 / The trial', title: 'Choose who should stand trial', target: '#action', hotspot: ['#action button[data-select-seat="1"]'], cue: 'Click every player',
    html: '<p>Now everyone picks who should stand trial. <b>Click every player you suspect</b>, at the table or with the <b>Accuse</b> buttons. Click again to undo.</p><p>Choices stay private until the ballot ends. It takes <b>3 of the other 5</b> players to send someone to trial.</p>',
    task: 'Accuse Birch. Try selecting and clearing other players too.', cta: 'Resume · reveal accusations',
  },
  accusation_result: {
    chapter: '04 / The trial', title: 'Read the trial result', target: '#action .phase-evidence',
    html: '<p><b>Public accusations</b> shows who accused whom; lines at the table show it too.</p><p><b>Birch and you, Cedar, each got 3 of 5</b>, so both stand trial. Nobody is out yet.</p><p>If nobody gets enough accusations, there is no trial and the next blackout begins.</p>',
    cta: 'Continue to final defences',
  },
  defence_intro: {
    chapter: '04 / The trial', title: 'A final chance to defend yourself', target: '#action',
    html: '<p>The accused have <b>white rings</b>. Each gets one final defence before the table decides whom to eliminate.</p><p>Only the defendant whose turn it is can send. Everyone else listens and can react. Birch goes first, then you.</p>',
    cta: 'Resume · hear Birch’s defence',
  },
  bot_defence: {
    chapter: '04 / The trial', title: 'Birch is preparing a defence', seat: 1,
    html: '<p>A defence looks like any other turn, but the stakes are higher: it’s Birch’s last chance to speak before the table votes someone out.</p><p>This bot turn lasts <b>15 seconds</b>, then pauses so you can read it.</p>',
  },
  defence_read: {
    chapter: '04 / The trial', title: 'Read Birch’s defence', seat: 1, glow: 'Birch’s defence',
    html: '<p>Birch’s defence is above their character. Read it before continuing.</p><p>You are on trial too. Next, explain your reasoning and convince the table to keep you.</p>',
    cta: 'Start my defence',
  },
  defence: {
    chapter: '04 / The trial', title: 'Make your final defence', target: '#compose', hotspot: ['#send:not(:disabled)'], cue: 'send it',
    html: '<p>It is <b>Cedar’s final defence</b>. Type your case below and send it. You can still edit before resuming.</p><p>Explain why you suspected Birch or point to something you noticed. Focus on what players said and did.</p>',
    task: 'Send your defence, or use auto-send.', cta: 'Resume · reveal my defence',
  },
  defence_result: {
    chapter: '04 / The trial', title: 'The defences are finished', seat: 2, glow: 'Your final defence',
    html: '<p>Your final defence is visible to the table. The others can weigh both cases.</p><p>Next comes a <b>separate final vote</b>. Only the players on trial can be eliminated by this vote.</p>',
    cta: 'Continue to final voting',
  },
  vote: {
    chapter: '05 / The verdict', title: 'One final vote per player', target: '#action .vote-answer',
    html: '<p>The Narrator calls the accused <b>one at a time</b>. Choose <b>Yes, raise my hand</b> to vote Birch out, or <b>No</b>.</p><p>You get <b>one vote in total</b>, never for yourself. You can change it until the hands are revealed.</p>',
    task: 'Choose Yes or No for Birch.', cta: 'Resume · reveal hands',
  },
  hands: {
    chapter: '05 / The verdict', title: 'The hands go up together', target: '#action',
    html: '<p>Look at the raised hands and the tally in the action panel. It names everyone who voted for Birch.</p><p>If you voted Yes, your hand is included. If you chose No, it stays down. Cedar is next.</p>',
    cta: 'Continue to the next candidate',
  },
  vote_self: {
    chapter: '05 / The verdict', title: 'The table votes on you', target: '#action',
    html: '<p>Cedar is being called. You cannot vote for yourself, so there is no voting button for you.</p><p>The others decide. A vote for Birch cannot also be used against Cedar.</p>',
    cta: 'Resume · show the verdict',
  },
  verdict: {
    chapter: '05 / The verdict', title: 'Find the final result', target: '#action .phase-evidence:last-child',
    html: '<p><b>Public final votes</b> shows the verdict and how everyone voted.</p><p>The candidate with the <b>most votes</b> is eliminated; a tie means nobody leaves. Roles stay hidden until game over.</p><p>Then the next blackout begins, and another day after it.</p>',
    cta: 'What happens next?',
  },
  outcomes: {
    chapter: '05 / The verdict', title: 'How a game ends',
    html: '<ul><li><b>Hunters win</b> when every Infiltrator is eliminated.</li><li><b>Infiltrators win</b> when they equal or outnumber the Hunters.</li></ul><p>If you are eliminated, you can keep watching. Game over reveals everyone’s role.</p><p>That is the day. Next, try a blackout role, or jump into a real game.</p>',
    cta: 'Choose a blackout lesson',
  },
  lessons: {
    chapter: 'Basics complete', title: 'What would you like to practise?',
    html: '<p>Choose a role to try its blackout actions. You can do both lessons in either order.</p>',
  },
  guardian: {
    chapter: 'Optional / Guardian', title: 'Protect a player in the dark', target: '#action', hotspot: ['#action button[data-order]', '#action button[data-aim="3"]'], cue: 'Select a character',
    html: '<p>Now you are the <b>Guardian</b>, on the Hunters’ team. Each blackout you protect one player, yourself included.</p><p>Select a character or name, then press <b>Shield</b>. Orange means lined up; green means protected.</p><p>The Infiltrators are after <b>Dune</b>. Protect Dune to see a save.</p>',
    task: 'Select Dune, then press Shield Dune.', cta: 'Resume · finish the blackout',
  },
  guardian_run: {
    chapter: 'Optional / Guardian', title: 'Your shield is in place', target: '#action .selected',
    html: '<p>The Infiltrators are choosing. Your confirmed shield stays on Dune.</p><p>This practice blackout lasts <b>15 seconds</b>, then pauses when the lights come on.</p>',
  },
  guardian_result: {
    chapter: 'Optional / Guardian', title: 'Dune was protected', target: '#narration',
    html: '<p><b>Nobody was erased.</b> The Infiltrators picked Dune, and your shield stopped them.</p><p>A shield lasts one blackout and does not stop a vote. Choose again each blackout, and read the Narrator’s announcement when the lights return.</p>',
    cta: 'Back to blackout lessons',
  },
  infiltrator: {
    chapter: 'Optional / Infiltrator Mastermind', title: 'Choose a blackout target', target: '#action', hotspot: ['#action button[data-order]', '#action .blackout-targets'], cue: 'Select a Hunter',
    html: '<p>Here the <b>humans are in disguise</b>, and you are the Infiltrators’ <b>Mastermind</b>. Ember, marked pink, is your partner.</p><p>Partners can only <b>Suggest</b> a target; there is no talking in the dark. Only your <b>Erase</b> counts.</p><p>Select a Hunter, then press <b>Erase</b>. Orange means lined up; red means confirmed.</p>',
    task: 'Select a Hunter, then press Erase.', cta: 'Resume · finish the blackout',
  },
  infiltrator_run: {
    chapter: 'Optional / Infiltrator Mastermind', title: 'The Mastermind has chosen', target: '#action .selected',
    html: '<p>Your confirmed target is red. The last confirmed Mastermind selection is the one that counts.</p><p>This blackout lasts <b>15 seconds</b>. In a real game, the Guardian can prevent the erase by shielding that player.</p>',
  },
  infiltrator_result: {
    chapter: 'Optional / Infiltrator Mastermind', title: 'The lights reveal the outcome', target: '#narration',
    html: '<p>The selected Hunter has been erased. Their role stays hidden. Your partner’s pink marker is gone: remember who they are.</p><p>By day, keep your disguise and use discussion and voting to protect your team. Infiltrators win when they equal or outnumber the Hunters.</p>',
    cta: 'Back to blackout lessons',
  },
};

/** The first card again, once the player has found their character. The dealt card has shrunk to the chip by then. */
export const FOUND_HTML = '<p><b>That is you: Cedar.</b> The golden arrow, ring and <b>YOU</b> tag help you find yourself; other players do not see them.</p><p>Your role card now waits in the <b>top left</b>. Hover it any time to read it again or to find yourself.</p>';
```

**`spokenText(html)`** turns a card into one line of speech. Apply these steps in order:
1. Replace each `</p>` or `</li>` with a space.
2. Remove every remaining tag.
3. Turn `&nbsp;` into a space.
4. Collapse runs of whitespace into one space.
5. Trim.

**`voiceLines()`** returns `{ [step]: spokenText(LESSONS[step].html) }` for every step, plus `environment_found: spokenText(FOUND_HTML)`.

## 5. The tutorial UI (`tutorial.ts`)

### 5.1 Seen flag

- `TUTORIAL_VERSION = 11` and storage key `aah.tutorialSeen`.
- `tutorialSeen()` is true when the stored number is ≥ 11, and false if storage throws.
- Mark the tutorial seen when the welcome dialog is dismissed with Skip, Exit or Escape (that is, `close()` with the default `dismissed = true`), and when the player reaches the `lessons` card.
- Use F's `SafeStorage`, but keep this key and value.

### 5.2 Options

```ts
interface TutorialOptions {
  onStart(): void;                       // take over the game screen
  onState(state: { t: 'state'; pub; priv }): void;  // render a practice snapshot
  onClose(): void;                       // restore what was there before
  onGesture(kind: 'thumbs_up' | 'thumbs_down'): void;
  onNarration(text: string): void;
  liveTable(): boolean;                  // a real game is running behind practice
  rectOf(seat: number): DOMRect | null;  // a character's screen rectangle
  voice?: { enabled: boolean; say(clip: string, text: string): void; stop(): void; toggle(): boolean };
}
```

Public API:
- `isOpen`: true once practice has started, false while only the welcome dialog shows.
- `now`: the model's clock, or `Date.now()` when no model exists.
- `paused`: true when not running, or when running but paused.
- Methods: `open()`, `close(dismissed = true)`, `findSelf()` and `act(message)`.

### 5.3 Markup

Build everything into `#tutorial`, a plain `<div id="tutorial" hidden>` with no overlay classes. Set its class to `practice-guide`. Inline SVG icons are drawn on a 24-unit grid with stroke `currentColor`:
- the mark: a gold diamond in a rounded dark square;
- eye, talk bubble, moon, pause-in-circle, shield-with-tick, target and check;
- cursor arrow;
- speaker: the cone, plus wave paths `.practice-voice-wave` and a cross `.practice-voice-off`;
- pointer: a white cursor with a gold `.practice-burst` of three tick lines.

**Welcome**, `<dialog class="practice-welcome">`, labelled by its title and described by its description:
- `.practice-welcome-art`: a 196 px banner image (the existing `assets/menu-room.png`).
- `.practice-welcome-inner`, containing in order:
  - Kicker: mark + **Before you join a table**.
  - `h2#practice-welcome-title`: **Let’s show you around** followed by `<span class="practice-period">.</span>`.
  - `p#practice-welcome-description`: "This game is about reading the people at the table and finding the players in disguise. Try a guided practice game to learn how it works."
  - `ol.practice-preview`, three items, each with an icon, a `<b>` title and `.practice-preview-text`:
    - eye: **Find your bearings**, "Find your character and see who is speaking."
    - talk: **Try the controls**, "React, write a message, and take part in a trial."
    - moon: **Learn what happens next**, "Defend yourself, vote, then try the blackout roles."
  - `.practice-expectation` (pace icon): "**You set the pace.** The game pauses for each explanation and action. Other players are scripted bots with 15-second turns. The only special role is the Guardian."
  - `.practice-welcome-live` (hidden unless `liveTable()`): "Your live table will keep running while you practise. You can close practice to return."
  - Actions: `button.primary[data-practice-start]` **Start guided practice** and `button[data-practice-decline]` **Skip for now**.
  - `.practice-return`: "You can open this again from How to play."

Then, outside the dialog:
- `.practice-spotlight`, hidden.
- `.practice-hotspot`, hidden, containing `.practice-pointer`.
- `section.practice-card[role=region]`, labelled by `#practice-title`, hidden. It contains `.practice-card-scroll`, which holds in order:
  - `header.practice-head`, left to right:
    - the mark;
    - `.practice-label` **Guided practice**;
    - `.practice-paused` **Paused**, aria-hidden;
    - `button.practice-voice[data-practice-voice]` with `aria-label` and `title` "Read cards aloud" and `aria-pressed`;
    - `button.practice-x[data-practice-close]` with `aria-label` "Exit guided practice", showing ✕ **Exit**.
  - `.practice-meter`: `.practice-progress`, a grid with one `<span>` per chapter. Each span's `title` is the chapter name without its number. Columns are `<steps in chapter>fr`, counted over the basic lessons except `lessons`, which gives `4fr 5fr 7fr 5fr`. It also holds `.practice-counter`.
  - `p.practice-chapter`, then `h2#practice-title` with `tabindex="-1"`.
  - `.practice-body`.
  - `.practice-task[role=status]`: an icon holding the cursor and check, then `.practice-task-label` and `.practice-task-text`.
  - `.practice-choices`, hidden.
  - `p.practice-clock[role=status]`.
  - `.practice-nav`: `button.primary[data-practice-next]` and `button[data-practice-pause]` (hidden).
  - `p.practice-live`, hidden: "Your live table keeps running. Exit practice to return."

### 5.4 Behaviour

**`open()`**
- Ignore the call if already open or already inviting.
- Remember the focused element, set `root.hidden = false` and `data-mode="invitation"`, and hide the card and spotlight.
- Show the live note if `liveTable()`, then `showModal()`. **No practice table exists yet, and no input is redirected.**

**Start guided practice (`begin`)**
- Close the dialog and record `live = liveTable()`.
- Create a `new TutorialGame()` and set `data-mode="practice"`.
- Show the card, call `onStart()`, then publish.
- Start a `requestAnimationFrame` loop. Each frame:
  - call `model.tick(document.hidden ? 0 : elapsed)` and publish if it returns true;
  - update the clock text;
  - run `layout()`.

**`close(dismissed = true)`**
- Do nothing unless open or inviting.
- Cancel the frame loop and call `voice.stop()`. Close the dialog if it is open.
- Drop the model, hide everything and mark the tutorial seen if `dismissed`.
- Call `onClose()` only if practice had started. Skipping the invitation never resets the screen, the draft or a live table.
- Restore focus to the remembered element.

The other controls and events:
- **Skip for now**, Exit and the dialog's `cancel` event (Escape) call `close()`.
- `keydown` Escape calls `close()` while practice is open and no other `<dialog>` is open.
- `visibilitychange`: when the tab is hidden during practice, call `model.pause()` and re-render. Always reset the frame-time baseline.
- **Continue** (`[data-practice-next]`):
  - If the HUD's `#auto-send` checkbox is checked, first call `model.act({ t: 'say', text: <#draft value>, auto: true })`. This captures the latest draft even inside the HUD's draft-send throttle.
  - Then publish if `model.next()` succeeds.
- **Pause** (`[data-practice-pause]`): `togglePause()`, then render.
- **Voice button**: hidden when there is no `voice` option. `aria-pressed` follows `voice.enabled`, and a click sets it to `voice.toggle()`.
- **`findSelf()`**: forward to the model, then render.
- **`act(message)`**: if `model.act()` returns true, publish. For a gesture, also call `onGesture(kind)`.

**Publish**
- Call `onState(model.snapshot())`.
- On `guardian_result`, also call `onNarration('Lights on. Nobody was erased: the Guardian protected Dune.')`.
- On `infiltrator_result`, also call `onNarration('Lights on. <codename of the dead player, or "The target"> was erased. Their role stays hidden.')`.
- Then render.

**Render**
- Set `root.dataset.step`.
- **Chapter**: `"01 / The room"` becomes `<span>01</span>The room` with `data-kind="chapter"`. `"Optional / …"` gets `data-kind="optional"`. Text without " / " gets `data-kind="done"`.
- **Body**: the title, then the body. The body is `FOUND_HTML` when the step is `environment` and the player has found themselves; otherwise it is the lesson's html.
- **Voice**: the clip is `environment_found` in that case, otherwise the step name. When the clip differs from the last one spoken, call `voice.say(clip, spokenText(html))` once.
- **Task box**: hidden without a task. It gets `.complete` when `canContinue`. The label reads "Try it", or "Done" when complete. The text is the task, or "Continue when you are ready." when complete.
- **Continue button**:
  - hidden while running and on `lessons`;
  - disabled until `canContinue`;
  - text is the lesson's `cta`, or "Continue" if it has none.

  The card gets `.can-continue` when `canContinue` and `.is-running` while running.
- **Pause button**: visible only while running. It reads "Pause game", or "Resume game" (with `.primary`) while paused.
- `.practice-live` is visible if a live table was running at start.
- **Lessons card**: on entering `lessons`, mark the tutorial seen and build `.practice-choices`. Each choice is a `button.practice-choice[data-lesson][data-done]` with an icon (shield or target), a `<b>` name, a note and a `→`:
  - The names are **Guardian** and **Infiltrators killing**.
  - The notes read "Choose a player and prevent an erase" and "Signal a target and confirm an erase". A practised lesson's note reads "✓ Practised · try again" instead.
  - Last comes `button.practice-finish[data-finish]` **Finish tutorial**. It gets `.primary` once both lessons are done and calls `close()`.
  - Clicking a choice calls `model.choose(branch)`, then publish.
- **Counter**: "`n` / 22" for basic lessons, "Optional lesson" otherwise.
- **Progress**: each chapter segment's `--fill` is the fraction of its steps reached. A segment is full during the optional lessons. The current chapter's segment gets `.current`.
- **When the step changes**:
  - forget the last placement key;
  - flip `card.dataset.enter` between `a` and `b`, which replays the entrance animation;
  - scroll the card to the top;
  - `scrollIntoView({ block: 'nearest' })` the target element;
  - focus the title with `preventScroll`.
- Finally, run `layout()`.

**Clock line** (`.practice-clock`):
- `data-state` is `paused` (not running), `held` (running but paused) or `running`.
- Text: "Game paused · continue when you’re ready" while `paused`, otherwise "Game running · pauses again in `N`s".
- `--left` is the fraction of the 15 s left, `(end − now) / 15000`, where `end = phaseEndsAt ?? turnEndsAt`. It is `1` when not running.

### 5.5 Targets and layout (every frame)

- **Target**:
  - On `environment` once you are found: `rectOf(2)`.
  - For a lesson with `seat`: `withBubble(rectOf(seat))`. That is the character's rectangle joined with each visible `.bubble` whose horizontal centre lies inside it and whose bottom lies between `rect.top − 160` and `rect.top + rect.height / 2`.
  - Otherwise: `document.querySelector(lesson.target)`, or nothing.
- **Panels** are `#action, #role-card, #compose`.
- **Visible rect**: the target's box clipped to the viewport and to the panel containing it. It counts as null if smaller than 2 px either way.
- **Viewport**: `window.visualViewport` when available (offsetLeft, offsetTop, width, height), otherwise the window size.
- **Room**: the viewport minus the top bar. If `#topbar` has a height and its bottom lies within the top third of the viewport, the room starts below it.
- **Anchor**: if the target is an element inside a panel (and is not the panel itself), the anchor is the whole panel and the arrow points at the target. The card then never covers the rest of the panel. Otherwise the anchor is the visible rect.
- **Card size**: width is `min(372, viewport width − 24)`. Height is the scroll area's natural `scrollHeight + 2`, measured with `overflow-y: hidden` for that read. A scrollbar narrows the text and changes the height, which would make the card swap spots every other frame.
- **Obstacles**: every visible element matching these selectors, with these weights:

  | Selector | Weight |
  |---|---|
  | `#topbar` | 3 |
  | `#turn-banner` | 6 |
  | `#narration` | 4 |
  | `#role-card`, `#action`, `#compose` | 1 each |
  | `.bubble:not(.typing)` | 4 |
  | `.bubble.typing` | 2 |
- **Placement**: call `placeTutorialCallout(anchor, {width, height}, room, obstacles, visibleRect, lastKey)` and store the returned key.
  - Apply `left`, `top`, `max-height`; the scroll area gets `max-height − 2`.
  - Set `data-arrow`, `--ax` and `--ay`.
- **Spotlight**: shown only when a visible rect exists. It covers the rect plus 6 px on each side. Set `--sx` and `--sy` to the rect's centre and `--sr` to `hypot(w, h) / 2 + 40`. With no target, add `.practice-dim` to the root instead.
- **Beacon**:
  - Shown only when the lesson has a `task` and `hotspot`, the task is not done, and the table is not running.
  - It sits on the first hotspot selector with a visible rect, padded 3 px each side.
  - Add `.quiet` (no cursor, one ring) while focus is inside `#compose`.
  - **Never put a beacon on a text box.** Typing lessons beacon only `#send:not(:disabled)`.

## 6. Placement algorithm (`tutorialLayout.ts`)

```ts
interface TutorialRect { left: number; top: number; width: number; height: number }
type TutorialArrow = 'top' | 'bottom' | 'left' | 'right' | 'none';
interface TutorialPlacement extends TutorialRect { arrow: TutorialArrow; arrowX: number; arrowY: number; key: string }
interface TutorialObstacle extends TutorialRect { weight?: number }
placeTutorialCallout(target: TutorialRect | null, card: {width, height}, viewport: TutorialRect,
                     obstacles: TutorialObstacle[] = [], pointAt: TutorialRect | null = target,
                     previous: string | null = null): TutorialPlacement
```

**Setup**
- Constants: margin 12, gap 18.
- `bounds` is the viewport inset by the margin. The card is `min(card, bounds)` in each dimension.
- `focus = pointAt ?? target`.
- `fit(left, top, h)` clamps a rectangle inside `bounds`.
- The arrow position is the focus centre relative to the card, clamped to `[22, size − 22]` along each axis.
- With no target, centre the card in `bounds` with arrow `none` and key `centre`.

**Candidates**

Let `whole = (focus === target)`. `slide(centre, size, span)` lists the card positions along one axis:
- Always include the centred position, where the focus centre lands on the card's midpoint (`size / 2`).
- Then add one position for each offset on a **fixed 16 px grid** that starts at 22.
  - The offset runs from `low` up to `high`.
  - When `whole` is true, `low = min(22, 44 − span/2)` and `high = max(size − 22, size − 44 + span/2)`. The arrow can then aim at any part of a wide target such as the message box.
  - Otherwise, `low = 22` and `high = size − 22`.
  - Each position is `centre − offset`.
- Each candidate's key is `` `${arrow}@${round(offset)}` ``.
- Its shift is its distance from the centred position: `|Δleft| + |Δtop|`.

Generate candidates in this order. The order is the tie-break.
1. **Right of the target** (arrow `left`), if the card fits there, sliding vertically.
2. **Left of the target** (arrow `right`), if it fits, sliding vertically.
3. **Below** (arrow `top`), if the space below is ≥ `min(150, height)`. The height becomes `min(height, space)`, and the card slides horizontally.
4. **Above** (arrow `bottom`), on the same condition.
5. If there are still no candidates and the larger of the space above and below is > 60, add one squeezed card in the larger space, keyed `squeezed`.
6. If there are still none, try the four corners of `bounds` with arrow `none`, keyed `corner@<left>,<top>`.

**Score** (lowest wins; the first of equal scores wins):

```
overlap(card, target) × 100
+ Σ overlap(card, obstacle) × (obstacle.weight ?? 1)
+ (height − card.height) × width × 0.25
+ shift × 2
− (key === previous ? width × 32 : 0)
```

The last term makes the card **sticky**. It keeps its spot unless a new spot is clearly better, so small movements of characters, bubbles or the camera never flip it back and forth.

## 7. Look (`tutorial.css`)

**Root and palette**
- Root `.practice-guide`: `position: fixed`, `inset: 0`, `z-index: 70`, `pointer-events: none`.
- Tokens: `--gold #e6bd78`, `--gold-hi #f7dca6`, `--gold-deep #b48a47`, `--ink #12212a`, `--ease cubic-bezier(.2,.8,.2,1)`.
- `[hidden]` always wins. Outside `data-mode="practice"`, the spotlight, beacon and card never show.
- `.practice-dim` gives the root a `#02070a66` background.
- Register `--sx`, `--sy` and `--sr` with `@property` as `<length>`, so they animate.

**Welcome**
- Size: `min(640px, 100vw − 32px)`; border radius 14; background `#0f1715`; border `#c9b07c59`; a deep shadow with a faint gold glow.
- Entrance: rises in (560 ms). Backdrop: a radial dark gradient with a 6 px blur.
- Art banner: 196 px, `menu-room.png` covering at `50% 86%`. A dark gradient fades it into the dialog. A soft warm radial "flashlight" (140 px, screen blend) drifts across it over 12 s, alternating.
- Inner panel: padding `0 36px 28px`, overlapping the art by −60 px.
- Kicker: monospace, 0.66rem, letter-spacing .24em, uppercase, `#d3bf92`.
- Title: Georgia 2.45rem/1.08, `#f6eedb`. The period is rust `#d0844f`.
- Preview list: three columns. Each item is a gold-tinted rounded card (radius 12) with a 36 px round gold icon. A `01`–`03` counter sits in the top-right corner in monospace. The items rise in, staggered by 90 ms.
- Expectation box: faint white wash, 0.84rem.
- Primary button: fills the row, has a gold shadow and a `→` that nudges 4 px on hover, and a light glint sweeps across it every 4.2 s. **Skip for now** is a transparent outline button.
- Under 680 px wide: one-column list, stacked buttons, a 1.9rem title.

**Spotlight**
- Radius 12. Ring: `0 0 0 2px var(--gold-hi)`, plus a 200vmax `#02070a80` shadow that dims everything else.
- `::before`: a full-screen radial vignette, transparent inside `--sr` and darkening to `#01050752` at `--sr + 38vmax`.
- `::after`: a gold glow that breathes (2.6 s).
- Position, size and `--sx/--sy/--sr` all transition over 0.38 s.

**Beacon**
- Radius 10. Two 2 px `#ffd27a` rings ping outward to −15 px and fade, 1.9 s apart by half a cycle.
- `.practice-pointer`: a 32 px cursor that taps the centre (moves in, presses to 0.86 scale, eases back) with a gold burst at the press.
- `.quiet` hides the cursor and the second ring.
- Position and size transition over 0.25 s.

**Card**
- Size and frame: 372 px wide, radius 16, background `var(--ink)` with a faint gold radial in the top-left, border `#e6bd786e`, a big dark shadow.
- `::after`: a 2 px gold highlight line along the top edge.
- Movement: **left/top transition over 0.3 s**, so the card glides rather than jumps.
- Entrance: slides 12 px in from the side it points from, 440 ms. The animation is duplicated as `a` and `b` so that it replays.
- Arrow: a 14 px rotated square in the card colours, placed by `data-arrow` and `--ax/--ay`, hidden for `none`.
- Scroll area: padding `15px 18px 16px`, `overflow-y: auto`, `overscroll-behavior: contain`.
- Header label: gold, 0.66rem, 700 weight, .18em spacing, uppercase.
- Paused tag: a pill with a pause glyph, hidden while running.
- Voice button: a 28×25 pill with a gold border and wash. With `aria-pressed=false` it turns a grey outline, and the waves swap for the cross.
- Exit: a grey outline pill.
- Progress: 4 px segments with gaps of 4; the fill is a gold gradient scaled by `--fill`, and the current segment glows. The counter is monospace grey.
- Chapter line: uppercase, small. The number tag is a gold monospace chip. Optional chapters get a grey chip; `done` gets a green "✓" chip.
- Title: Georgia 1.5rem, `#fff6e2`, balanced wrapping, no focus outline.
- Body: 0.87rem/1.55, `#b4c2c0`.
  - The first child is brighter (`#edf2ef`, 0.93rem).
  - `<b>` words are gold-hi.
  - List items use a small gold diamond bullet.
- Task box:
  - gold border, gold gradient wash and a gentle pulsing glow (2.6 s);
  - a 32 px round gold icon showing the cursor;
  - small uppercase gold label, bold cream text.

  When `.complete`: green border and wash, a green icon showing the check, and a springy 0.6 s pop.
- Clock line: hidden when `paused`.
  - When running: gold text with a red live dot that pulses.
  - When running or held: a 4 px bar under the text drains with `--left`; it is greyed while held.
  - Hidden on the `lessons` step.
- Continue button: min height 46, radius 11, with a `→` that nudges on hover.
  - While disabled: a faint dashed gold outline with no fill. It is a goal to reach, not a dead slab.
  - Once usable: a gold shadow and the same glint as the welcome button.
- Pause button: a grey wash with a pause glyph; while primary it shows a play triangle.
- Choice cards: green (`#4ade80`) for Guardian and red (`#ff7a7a`) for Infiltrators, each with a tinted wash, a line border and a 42 px icon tile. They lift 1 px on hover. A practised note shows in the tone colour. **Finish tutorial** is a gold outline until it becomes primary.
- Under 600 px: tighter padding, a 1.25rem title and smaller body text.

**The game underneath, while `.practice-mode` is on the game screen**
- Hide `#copy-game-code`, `#game-settings`, `#main-menu-game` and `#help`.
- Prefix `#phase` with "Practice · ".
- The turn vignette shows at 0.3 opacity without animating.

## 8. Voice

### 8.1 Player (`tutorialVoice.ts`)

- **Loading the clips**: load `./assets/tutorial-voice/manifest.json` with `import.meta.glob(…, { eager: true, import: 'default' })`. Load the mp3 URLs with `import.meta.glob('./assets/tutorial-voice/*.mp3', { eager: true, query: '?url', import: 'default' })`.
- **Manifest shape**: `{ voice, model, clips: { [clip]: { text, file } } }`.
- **Constructor**: `new TutorialVoice(onSpeaking?: (speaking: boolean) => void)`.
  - The mute setting is stored under `aah.tutorialVoice` as `on` or `off`. Read it through F's safe storage, and treat a failure as on.
  - Create the `Audio` element **lazily**, on the first clip played. Set `preload = 'auto'`. Its `playing` event calls `onSpeaking(true)`; `pause`, `ended` and `error` call `onSpeaking(false)`.
- **`enabled`**: true when not muted.
- **`say(clip, text)`**:
  - Remember the clip as the wanted one and pause any current clip.
  - Play only when both of these hold: the voice is not muted with its own button, and the manifest has the clip with `text === text`. The game's sound setting and the volume slider never stop it (§20.1).
  - Otherwise stay silent. **A missing or stale clip is silence, never an error.**
  - Set the source only if it changed, rewind to 0, set the volume to `voiceVolume(preference volume)` (never below `VOICE_MIN_VOLUME`, §20.1), and call `play()`, ignoring a rejected promise.
- **`stop()`**: forget the wanted clip and pause.
- **`toggle()`**: flip the mute and store it. Muting pauses; unmuting replays the wanted clip. Return `enabled`.
- **Preference changes**: update the volume of the clip that is playing. Never pause for a preference change (§20.1).

### 8.2 Recorder (`scripts/tutorial-voice.ts`, `npm run voice:tutorial`)

> **Run it only after a copy change.** The clips in the repo match the cards (§20). Run `npm run voice:tutorial -- --dry-run` first: it lists every clip a real run would record, and the characters it would use, without calling ElevenLabs. The account has a small monthly character allowance, so never use `--force` to re-record unchanged clips.

- **Setup**: import `dotenv/config`. The key is `process.env.eleven_labs_api_key ?? process.env.ELEVENLABS_API_KEY`. Without a key, exit with "Set eleven_labs_api_key in .env first." **Never print the key.**
- **Voice settings**:
  - Voice "George" `JBFqnCBsd6RMkjVDRZzb`, model `eleven_multilingual_v2`, format `mp3_44100_64`.
  - Settings: `{ stability: 0.55, similarity_boost: 0.75, style: 0.15, use_speaker_boost: true, speed: 1 }`.
- **For each entry of `voiceLines()`**:
  - Name the file `${clip}-${sha1(`${voice}|${model}|${text}`).slice(0, 8)}.mp3`.
  - Skip the clip when the old manifest has the same voice and model, the same text and file, and the file exists. `--force` re-records everything.
  - Otherwise `POST https://api.elevenlabs.io/v1/text-to-speech/<voice>?output_format=<format>` with headers `xi-api-key`, `content-type: application/json` and `accept: audio/mpeg`, and body `{ text, model_id, voice_settings }`.
  - On an error response, write the manifest recorded so far, print the status and the first 300 characters, and exit 1. This lets a quota or network failure resume without paying twice.
- **Finish**: write `manifest.json` (2-space JSON plus a newline) and print how many clips were recorded and how many characters they used.

## 9. Integration

### 9.1 App (`app.ts`)

**Creating the tutorial**

Pass these options:
- `onGesture`: `scene.showReaction(2, 👍 or 👎, 'thumbs-up' or 'thumbs-down', tutorial.now)`.
- `onNarration`: `hud.setNarration(text, 'lights_on')`.
- `liveTable`: a live `pub` exists and its phase is neither `lobby` nor `game_over`.
- `rectOf`: `scene.screenRectOf(seat)`; both the 3D scene and the 2D table have it.
- `voice`: `new TutorialVoice(speaking => audio.duck(speaking))`.

**`onStart`**
- Remember where the player came from (game, lobby or landing).
- Save the live `{ t: 'state', pub, priv }` if one exists, and clear the saved lobby and narration.
- Reset the game view, add `practice-mode` to the game screen, show it and expand the role card.
- Call `hud.setPracticeMode(true)`.

**`onClose`**
- Reset the game view, remove `practice-mode` and call `hud.setPracticeMode(false)`.
- If a lobby message was saved, render it.
- If a saved live state exists and is past the lobby, re-apply it along with the saved narration. Otherwise show where the player came from (the landing page if that was the game screen).
- Clear the saved messages.

**While practice is open**
- Every game action (say, draft auto-send, vote, blackout, gesture, accuse, status vote, challenge, grant, again) goes to `tutorial.act(message)` instead of the socket.
- The HUD clock reads `tutorial.now` instead of the server clock, and incoming states do not re-sync the server clock.
- Find me calls `scene.focusSelf()` as usual and then `tutorial.findSelf()`.
- The auto-send toggle does not save the player's preference.
- Host-only end-game controls are off.
- Seats are not selectable when `priv.canAct` is false.
- The HUD's `practicePaused()` handler returns `tutorial.isOpen && tutorial.paused`.

**Live socket messages during practice** are buffered instead of rendered:
- `welcome` and `pong` pass through.
- `error` closes practice with `close(false)` and then passes through.
- `state`: save it, or clear the saved state and set the origin to the lobby when the phase is `lobby`.
- `lobby`: save it. In the lobby phase, also clear the saved state and set the origin to the lobby.
- `narration`: save it.
- `reveal`, `accusations`, `votes` and `game_over` are folded into the saved state: `lastReveal`, `accusationResult`, `voteResult`, or phase/winner/finalPlayers respectively.

**Entry points and closing**
- `#landing-help`, `#lobby-help` (prevent the default) and the HUD's `?` call `tutorial.open()`.
- On account approval, if there is no saved room and `!tutorialSeen()`, call `tutorial.open()`.
- These close practice with `close(false)`: being replaced by another tab, a locked account, and returning to the main menu.
- While practice is open, do not show the reconnecting toast.

### 9.2 HUD

`setPracticeMode(on)` does nothing if the mode is unchanged. Otherwise it:
- stops the live coach;
- hides and empties the identity card and marks it dismissed;
- resets the last phase and the action key;
- clears the draft;
- on entry, saves `#auto-send`'s checked state and unchecks it; on exit, restores it.

In practice mode:
- The blackout label counts **1** blackout round.
- On each phase change, hide the narration banner.
- The timer and turn clock read **"Paused"** (not urgent) while `practicePaused()`.
- The status-report block is empty.
- The narration banner has no auto-hide timer. Outside practice, it hides after 8 s, or 20 s for a win.
- When `!priv.canAct`, every action-panel button is disabled.
- In the trial, between speakers, when someone is still to speak: "**Read the defence.** Practice is paused. Continue the tutorial when you are ready for your own defence."
- Compose status while the composer is open and paused: "Saved. You can update it before resuming the tutorial." if sent, otherwise "Practice is paused. Take your time to type and send."
- The live coach's phase guidance and the challenge prompts do not run.

### 9.3 Audio

Add `duck(on)`. The menu or soundtrack music volume becomes `preferences.volume × (ducked ? 0.12 : 0.35)` and is re-applied immediately.

### 9.4 What goes away

- Remove the 16-page tutorial (its pages, dots, phase strip and `.tut-*` usage) and the "Watch a round" entry point.
- Remove the replay module (`mechanics.ts`) only if nothing else uses it, and say which you did.
- Update build/07 §9 and §9.4 to describe this tutorial.
- Revise D-04 in build/11: a first visit now offers practice through the welcome dialog.
- Update build/10 with the new tests.

## 10. Tests

Replace the tests that encode the 16 pages (in `tests/client/guide.test.ts`, `tests/client/app.test.ts` and `tests/helpers/player-bot.ts`) and add the following.

**Practice table**
- Starts on `briefing` (which can always continue, straight to `environment`) with the minimal config (Guardian on; Examiner, challenges and icebreaker off; 15 s turns), no status reports, you as seat 2 Hunter. `DEFAULT_CONFIG` is unchanged.
- `environment` needs Find me, and reading time is unlimited.
- A bot turn runs exactly 15 s and then pauses on the revealed message.
- Pausing, and hiding the tab, keep the remaining bot time.
- Thumbs up, then thumbs down, are required in order; reactions never become votes.
- Your turn stays paused; updates are allowed and only the final text is revealed.
- The latest auto-send draft is accepted, using the real message limit.
- Accusations stay private until resumed and support undo; the threshold is a majority of the other players.
- The bot defence pauses, and then your own defence is required.
- A pending hand can be lowered before it is revealed.
- Every basic stage is taught before the optional roles are offered.
- The Guardian can confirm, cancel and change the shield before a successful save.
- The Infiltrator erases only a confirmed Hunter, and partners are hidden when the lights return.
- Unrelated live-room actions are never accepted.
- Earlier snapshots stay unchanged.

**Interface**
- The invitation shows without creating a table or redirecting input, and opening it twice is harmless.
- The table starts only after Start guided practice, and starting twice is harmless.
- Skip leaves the screen alone, marks the tutorial seen once and restores focus.
- `close(false)` marks nothing.
- `tutorialSeen()` handles a first visit, version 10 vs 11, and storage that throws.

**HUD**
- Practice mode stops the coach and restores auto-send.
- The status-report block appears only outside practice.
- The clock reads "Paused" and then "15s".
- Practice narration has no timer, while live narration hides after 8000 ms.

**Placement**
- The card moves from beside the role card to above the message box.
- It picks a clear side rather than covering other controls.
- It shortens itself above the mobile controls and respects an offset viewport.
- It points into a panel from outside it.
- It slides beside a speaking character rather than hide the turn banner.
- **It holds its spot through a near-tie while a character sways.**
- On a short screen it steps along the message box rather than hide the turn banner.
- It is centred only when there is no target.

**Voice**
- `voiceLines()` covers every step plus `environment_found` and contains no `<`, `>` or `&`.
- `spokenText` turns list items into sentences.
- The manifest names every clip and every file exists.
- No card's words differ from its recording; the failure message says to run `npm run voice:tutorial`.

## 13. Round 2: voice timing, resume, launch, speed, motion

This section adds to §1–§12. **Where it differs from an earlier section, this section wins.** The lesson text in §4 is already updated to match it, and the clips are already re-recorded with word timings. **Do not run the recorder.**

### 13.1 Lesson text and cues

- Ten cards got shorter text (§4 has the exact strings): `speaker`, `compose`, `accuse`, `accusation_result`, `vote`, `verdict`, `outcomes`, `guardian`, `guardian_result`, `infiltrator`.
- `Lesson` gains an optional `cue`: words in the card where the voice names the control the beacon points at. The cues, per step:

  | Step | Cue |
  |---|---|
  | `environment` | `Find me` |
  | `thumbs_up` | `A thumbs up` |
  | `thumbs_down` | `Try it` |
  | `compose` | `click Send` |
  | `accuse` | `Click every player` |
  | `defence` | `send it` |
  | `guardian` | `Select a character` |
  | `infiltrator` | `Select a Hunter` |

- The three Infiltrator chapters are now `'Optional / Infiltrator Mastermind'`, and the blackout-lessons menu names the choice **Infiltrator Mastermind**. The old "Infiltrators killing" wording is gone everywhere.
- Add to `tutorialLessons.ts` (a pure function, so tests can import it):

  ```ts
  /** Lower case, letters and digits only, so a cue matches whatever punctuation the card puts around it. */
  const word = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  /** Where `phrase` starts in `text`, counted in space-separated words, or -1. */
  export function cueWord(text: string, phrase: string): number
  ```

  It finds the first index `i` where every word of the phrase equals `text.split(' ')[i + j]`, comparing both through `word()`.

### 13.2 The voice follows the screen

- **Manifest:** each clip in `manifest.json` now has `words: number[]`, the start time in seconds of each space-separated word of its `text`. There is exactly one entry per word.
- **`TutorialVoice` additions:**
  - **Reading state:** `say()` records `reading = { clip, asked: performance.now(), playing: false }`, and the `playing` event sets `playing = true`. Two races need guarding:
    - The `pause` event is ignored while `audio.paused` is false. Swapping clips pauses the old one and plays the new one at once, so the old clip's late `pause` event must not end the new reading.
    - The `play()` rejection handler clears `reading` only if `reading` is still the object that call created. Swapping clips rejects the previous clip's play request.

    `ended`, `error` and a real `pause` clear `reading`.
  - **`position(clip): number | null`:** returns `audio.currentTime` while that clip is playing, and `0` while it is still starting, for up to 2000 ms after it was asked for. Otherwise it returns `null`: finished, muted, missing, refused or too slow. **Null means "do not wait for the voice".**
  - **`cueAt(clip, phrase): number | null`:** returns `words[cueWord(text, phrase)]`, or `null` when the clip, its timings or the phrase are missing.
- **Beacon:** shows only once the cue is reached. If the lesson has no `cue`, or `position(currentClip)` is null, it shows as before (§5.5). Otherwise it waits until `position >= cueAt(currentClip, cue)`, or until `cueAt` returns null.
- **Continue button:** each frame, the card gets the class `speaking` while `position(currentClip)` is not null. While `.speaking`, the Continue glint does not run (`.practice-card.speaking [data-practice-next]::before { animation: none; }`), so it starts shining when the voice finishes.

### 13.3 Reading speed

- `VOICE_RATES = [1, 1.25, 1.5]`, stored under `aah.tutorialVoiceRate`. Default 1; any unknown stored value means 1.
- `rate` returns the current speed. `cycleRate()` steps to the next value, stores it, sets `audio.playbackRate`, and returns the new rate. `say()` also applies the rate to every clip.
- Card header: add `<button class="practice-rate" data-practice-rate aria-label="Reading speed" title="Reading speed">` just before the voice button. Its text is `` `${rate}×` ``. It is hidden when there is no voice option.
- Style it as a 25 px tall pill, at least 40 px wide, with a grey outline and grey monospace 0.7rem text. On hover it gets a light wash and white text.

### 13.4 Fewer "paused" words

- **Remove the header's "Paused" tag** (`.practice-paused`) and its CSS. The top bar already shows the paused clock.
- **Running clock text:** "Game running · `N`s left". It no longer says "pauses again".

### 13.5 Resume and jump to a chapter

- **Progress:** store `aah.tutorialProgress` = `{ step, completed }`.
  - `step` is the furthest basic lesson ever reached.
  - `completed` lists the blackout lessons finished, `'guardian'` and/or `'infiltrator'`.

  Read it defensively: return null on bad JSON or an unknown step, and keep only valid branch names. On every step change, save the furthest step (compared by position in `BASIC_LESSONS`) and the union of the saved and current completed lessons.
- **Chapter starts (`JUMPS`):** the first step of each basic chapter, plus the blackout lessons:

  | Chip | Step |
  |---|---|
  | The room | `briefing` |
  | React and speak | `thumbs_up` |
  | The trial | `accuse` |
  | The verdict | `vote` |
  | Blackout roles | `lessons` |
- **Resume point:** the first step of the saved step's chapter. There is no resume point when there is no progress, when the saved step comes before `speaker`, or when it is `lessons`.
- **Welcome dialog:**
  - The primary button reads **Continue: `<chapter name>`** when there is a resume point, otherwise **Start guided practice**.
  - Under the action buttons, add `.practice-jump`, shown only when any progress is saved. It holds a small uppercase label "Or jump to a chapter" and a wrapping row of pill buttons, one per chip, each `button[data-jump="<step>"]`.
  - Style the pills 34 px tall, with a faint gold outline and wash, brightening on hover.
- **Starting:**
  - `begin(start = 'briefing')` creates the table, restores the saved completed lessons into `model.completed`, and calls `model.skipTo(start)` when `start` is not `briefing`.
  - The primary button starts at the resume point (or `briefing`); a chip starts at its step.
- **`TutorialGame.skipTo(target)`:** plays forward with stand-in answers until the step is `target`, for at most 80 iterations. On each iteration:
  - `environment`: `findSelf()`.
  - `thumbs_up` and `thumbs_down`: a gesture of that kind.
  - `compose`: say `birch keeps changing the subject`.
  - `defence`: say `i accused birch because the answers kept shifting`.
  - `accuse`: accuse seat 1.
  - `vote`: vote for seat 1.
  - Then, if running, `tick(deadline − now)`; otherwise call `next()`, and stop if it fails.

  The table ends up exactly as if the player had played there: Ash's message revealed, Birch and Cedar on trial, and so on.

### 13.6 The ending opens a real game

- **New option:** `launch?: { available(): boolean; open(kind: 'create' | 'join'): void }`.
  - In the app, `available()` is true when practice was started from the main menu (landing), not from a lobby or a live game.
  - `open(kind)` opens the main menu's create or join entry dialog, the one the landing page uses, with its name or code field focused.
- **The `lessons` card when `launch.available()`:** after the two choices, add `.practice-launch`:
  - a Georgia heading "Ready for a real game?";
  - a two-column row of `button[data-launch="create"]` **Create a table** and `button[data-launch="join"]` **Join with a code**. Create becomes `.primary` once both blackout lessons are done.
  - a quiet link-style `button.practice-finish.quiet[data-finish]` **Finish tutorial**.

  A launch button calls `close()` and then `launch.open(kind)`. Without `launch`, keep the old Finish button.

### 13.7 Welcome text

Replace the expectation line with: "**About 8 minutes.** Leave whenever you like; next time you can pick up where you left off." Keep the pace icon.

### 13.8 Reduced motion

Respect both `prefers-reduced-motion: reduce` and the game's own Reduce motion setting (the `reduce-motion` class on the root element). Under either one, every element inside `.practice-guide`, including `::before` and `::after`, gets `animation: none !important; transition: none !important;`. The beacon ring and spotlight stay visible, just still.

### 13.9 Recorder changes (for future copy edits)

- **Endpoint:** call `POST /v1/text-to-speech/<voice>/with-timestamps?output_format=mp3_44100_64`. The headers are `xi-api-key` and `content-type: application/json`, and the body is the same as before. The JSON response has `audio_base64` and `alignment`, with `characters` and `character_start_times_seconds`; there is also an optional `normalized_alignment`.
- **Word starts:** if `characters.join('')` equals the text, then each non-space character at the start of a word gives that word's start time, rounded to 0.01 s. The count must equal `text.split(' ').length`.
  - Try `alignment` first, then `normalized_alignment`.
  - If neither lines up, save the manifest recorded so far and exit 1.
- **File names:** `${clip}-${sha1(`${voice}|${model}|timed|${text}`).slice(0, 8)}.mp3`.
- **Skipping:** a clip is kept only if it also has `words`.
- **Clean-up:** after writing the manifest, delete every `.mp3` in the folder that the manifest no longer names.

### 13.10 Tests to add

- `skipTo('accuse')` lands in `day_accuse` with no accusations of yours.
- `skipTo('vote')` has suspects `[1, 2]`, your vote null, and nothing running.
- `skipTo('lessons')` then `choose('guardian')` works.
- Every clip's `words` has one entry per word and never goes backwards.
- Every lesson's `cue` is found in its spoken text by `cueWord`.
- `cueWord` ignores case and punctuation: it finds "find ME" at word 1 of "Click Find me to see your character.", and returns -1 for a missing phrase.
- Update any test that expected the header's "Paused" tag, the old clock text or the old chapter name.

## 14. Round 3: no pause button, Birch speaks before you

Where this section differs from an earlier one, this section wins. §4 already has the new text for `bot_message` and `thumbs_up`, and their clips are already re-recorded.

- **No pause button.** Remove `[data-practice-pause]`, its click handler and its CSS. Also remove the `visibilitychange` call to `model.pause()`. Keep resetting the frame-time baseline on `visibilitychange`; the clock already does not advance while the tab is hidden, because `tick` gets 0 then. `TutorialGame.togglePause()` and `pause()` may stay for tests, but nothing in the UI calls them.
- **Birch's defence can be skipped with Continue (card 13, `bot_defence`).**
  - `canContinue` returns `this.step === 'bot_defence'` while running, instead of false. Ash's first turn and the two blackouts still play out their 15 seconds.
  - `next()`, after its `canContinue` check: if running, return `this.tick(this.deadline - this.now)`. This finishes the turn at once, reveals Birch's defence and enters `defence_read`.
  - The Continue button is hidden while running only when `canContinue` is false: `next.hidden = (model.running && !canContinue) || step === 'lessons'`. On card 13 it shows "Continue" while Birch types.
- **Birch talks before your turn (card 7, `compose`).** On entering `compose`, first `reveal(1, 'fair point ash. i am with whatever the table decides.')`, then `speaking(2, 'day_discussion')`. Birch's bubble shows during your turn, and the reactions from cards 5 and 6 clear, since a new message has appeared. Update the test that expected Ash (seat 0) as `lastReveal` during `compose` and `compose_options`: it is now Birch (seat 1).
- **Card 5 (`thumbs_up`) says whose message the reaction backs.** The new text is in §4, and its cue is now `A thumbs up`.
- **Card 4 (`bot_message`)** no longer says "You can also pause below."

## 15. Start from the beginning

When the welcome dialog offers **Continue: `<chapter>`**, it also offers a way to start over.

- **Markup:** add `button[data-practice-restart]` **Start from the beginning** to the welcome actions, between the primary button and **Skip for now**. The order is Continue, Start from the beginning, Skip for now.
- **Visibility:** in `open()`, show the button only when there is a resume point (§13.5), and hide it otherwise. A first visit still shows only Start guided practice and Skip for now.
- **Click:** call `begin('briefing')`. Saved progress and finished blackout lessons are kept; the player just starts at card 1.
- **Style:** a transparent button with a gold outline (`#e6bd7866`) and gold text, padding-inline 18 px. On hover, add a faint gold wash and turn the border fully gold. It stands out more than Skip for now and less than Continue.

## 16. Ash's turn can be skipped too

Card 4 (`bot_message`, Ash's 15-second turn) now gets the same **Continue** button as Birch's defence (§14).

- **`canContinue` while running:** returns `this.step === 'bot_message' || this.step === 'bot_defence'`. The two blackout runs still play out their 15 seconds.
- **Nothing else changes.** `next()` already finishes a running turn at once (§14): clicking Continue reveals Ash's message and enters `thumbs_up`. Waiting the full 15 seconds still works the same way.
- **Tests:** the test that expected `next()` to be false during Ash's turn now expects the opposite. With the turn running, `canContinue` is true, `next()` returns true, the step becomes `thumbs_up`, and `lastReveal` is seat 0.

## 17. Round 4: the new interface and the ice breaker

This section adds to §1–§16 and to builds 13, 14 and 15. **Where it differs from any of them, this section wins.** The lesson text in §4 is already updated. The three changed clips (`environment`, `environment_found` and the new `icebreaker`) are already recorded and in the voice folder, with a new `manifest.json` (30 clips), and `src/client/assets/practice-room.jpg` is already in the repo. **Do not run the recorder.**

Practice now teaches the interface a real game has by default: the dealt role card and the chip, the thumbs under the messages ("React at the table"), and the ice breaker that opens Day 1.

### 17.1 The practice table (`TutorialGame`)

- `BASIC_LESSONS` gains `'icebreaker'` right after `'environment'`, for 23 basic lessons:
  `briefing, environment, icebreaker, speaker, bot_message, thumbs_up, thumbs_down, compose, compose_options, message_result, accuse, accusation_result, defence_intro, bot_defence, defence_read, defence, defence_result, vote, hands, vote_self, verdict, outcomes, lessons`.
- New constants (copy them exactly):

  ```ts
  /** Day 1 of practice opens like a real one: the AI are in disguise, so the question is about human life. */
  export const TUTORIAL_ICEBREAKER = 'What small thing reliably ruins your morning?';
  /** Ash answers like a person; Birch's answer is the vague one the table goes on to accuse. */
  const ASH_ANSWER = 'pouring my cereal and then finding the empty milk carton someone put back in the fridge. every time';
  const BIRCH_ANSWER = 'oh the usual things really. bad weather and traffic. mornings are hard for everyone.';
  const BIRCH_DEFENCE = 'my mornings really are that boring. cedar accused me without asking a single question.';
  ```

- `resetTable()`: the practice config has `icebreaker: true` (it was `false`).
- `speaking(seat, phase)`: `upcomingSpeakers` becomes every seat after `seat`, in seat order: all six seats by day, and only `pub.suspects` in the trial (`order.filter((s) => s > seat)`). It used to be `[2]` for a bot and `[]` for you. The banner now counts correctly: "2 people until your turn" during Ash's turn, "You are next" during Birch's.
- Step entry:
  - `icebreaker`: set `pub.icebreaker = { question: TUTORIAL_ICEBREAKER }` and `pub.discussionRound = 0`, then `speaking(0, 'day_discussion')`. Nothing runs yet; Ash's turn waits.
  - When Ash's turn ends (`bot_message`), reveal `ASH_ANSWER` instead of the old discussion line.
  - `compose`: `reveal(1, BIRCH_ANSWER)`, then `speaking(2, 'day_discussion')`.
  - `message_result`: `reveal(2, sentText)`, then `speaking(3, 'day_discussion')`. The round goes on with Dune answering.
  - `accuse`: also set `pub.icebreaker = null`, `pub.discussionRound = 1`, `pub.currentSpeakerSeat = null`, `pub.turnEndsAt = null` and `pub.upcomingSpeakers = []`. The rest of the answers and the discussion after them are skipped.
  - When Birch's defence ends (`bot_defence`), reveal `BIRCH_DEFENCE`.
- `skipTo()` stand-in answers: `compose` says `my alarm. i snooze it five times and then panic`, and `defence` says `birch gave the vaguest answer at the table. that is all i said`.
- The question stays in `pub.icebreaker` from `icebreaker` through `message_result`, so the phase pill reads "Day 1 · ice breaker" and the banner "Ash is answering the ice breaker".

### 17.2 Lessons (`tutorialLessons.ts`, all of it in §4)

- Five chapters: `01 / The room` (briefing, environment), `02 / The ice breaker` (icebreaker, speaker, bot_message), `03 / React and speak` (thumbs_up to message_result), `04 / The trial` and `05 / The verdict`.
- `Lesson.target` may be a list. **The first one on screen wins**: an element whose box is more than 1 px wide and tall. A single string works as before.
- New optional `Lesson.altTask: { gone: string; task: string }`. When `document.querySelector(gone)` finds nothing, the task line shows `task` instead of the lesson's own task. Only `environment` uses it: once the dealt card is put away with Got it, the task asks "Hover your role card in the top left, then click Find me."
- `environment` frames the dealt card and beckons **Show me at the table**. Without the dealt card it falls back to the chip, and to Find me on the chip's hover sheet.
- `icebreaker` (new) frames the ice breaker card in the middle of the screen (`.icebreaker-stage`), or else the question in the action panel.
- `thumbs_up` and `thumbs_down` frame Ash and the bubble (`seat: 0`) and beckon the thumb **under Ash's answer**. The panel buttons stay as a second hotspot.
- `compose` is titled "Your turn to answer", and its task asks for an answer. The spoken text of `thumbs_up`, `thumbs_down`, `compose` and `message_result` did not change.

### 17.3 Tutorial UI (`tutorial.ts`)

- Raise `TUTORIAL_VERSION` by one, so everyone sees the welcome again once.
- **Welcome dialog:**
  - The art is `./assets/practice-room.jpg` at `50% 50% / cover` (the bunker with the round table), instead of the main menu's room picture. Update the comment above the rule.
  - Preview item 1: **Find your bearings** · "Get your role card and find your character in the room."
  - Preview item 2: **Break the ice** · "Answer the Narrator’s question, react to others, and take part in a trial."
  - The expectation line reads "**About 9 minutes.** Leave whenever you like; next time you can pick up where you left off."
- **Jumps (replaces the §13.5 table):**

  | Chip | Step |
  |---|---|
  | The room | `briefing` |
  | The ice breaker | `icebreaker` |
  | React and speak | `thumbs_up` |
  | The trial | `accuse` |
  | The verdict | `vote` |
  | Blackout roles | `lessons` |

  **Resume point:** none when the saved step comes before `icebreaker` (it was `speaker`).
- **Options:** add `deal?(): void`. When the step changes to `environment` and the player has not found themselves yet, call it once. Add a getter `step`: the lesson on screen, or null outside practice.
- **Task line:** compute it in one method, called by `render()` and at the start of every frame's layout, because Got it puts the card away without a state change. The text is "Continue when you are ready." once `canContinue`; otherwise `altTask.task` when its `gone` selector finds nothing; otherwise the lesson's task. Only write it when it changed.
- **Visible rect:** the panel clip in §5.5 does not apply inside a collapsed `#role-card`, because the chip's hover sheet hangs below the chip, outside its box. Without this the beacon never reaches Find me on the sheet.

### 17.4 HUD

- **Table mode in practice.** Practice always uses table mode, whatever the setting: thumbs under the message on display, the ice breaker card in the middle, and the question never in the compose box. Table mode is now `(preferences.atTable || practice) && scene.supportsTableActions`. This replaces build/15's "Practice never uses table mode". In the 2D fallback practice keeps the panel, and the thumbs lessons' second hotspot finds the panel buttons.
- **The ice breaker card waits for its lesson.** Add a HUD handler `practiceHoldsIcebreaker?(): boolean`. The app passes `() => tutorial.step === 'icebreaker'`.
  - When a new question arrives in practice and the handler says false (the player started at a later chapter), the question goes straight into the panel, with no card.
  - Practice has no 5-second timer. In every `tick`, when the card is up, not yet docked, and the handler says false, dock it with the normal animation. The card stays in the middle while the ice breaker lesson is open, and flies to the panel when the player continues.
  - **Order in `setState`** (this also fixes a live game that goes straight from the intro to the question): first note a new question and reset the card state, then render the action panel, and only *then* put the card on stage. The card is laid out at the panel's width, and the panel is hidden during the intro, so staging before the panel rendered found no width and skipped the card. If staging fails, dock and render the panel again.
- **The role card in practice** (replaces build/13's "Practice therefore always shows the whole card" and build/14's "Practice is unchanged"):
  - Entering practice resets the chip and then **collapses** the role card, so practice looks like a real game after the deal. Leaving practice resets it as before. The app no longer removes `collapsed` itself when practice starts.
  - New `dealPracticeCard()`: only in practice, it clears the dismissed flag and renders the dealt card. In practice the deal has **Show me at the table** and **Got it**, and **no Main menu button**.
  - `hideIdentity()`: hiding a visible card collapses the role card to the chip in practice too. The first-game intro tips start only outside practice.
  - **Show my card** is in the role sheet in practice too, and reopens the dealt card.
  - In practice, when the phase changes away from `intro` while the deal is showing, hide it.
- **App:** pass `deal: () => hud.dealPracticeCard()` to the tutorial, and `practiceHoldsIcebreaker` to the HUD.

### 17.5 Tests to update or add

- The practice config has `icebreaker: true`.
- After finding yourself, `next()` lands on `icebreaker`, with Ash speaking.
- The ice breaker round:
  - On `icebreaker`: the question is set, `discussionRound` is 0, Ash is speaking, and upcoming is `[1, 2, 3, 4, 5]`.
  - On `thumbs_up`: Birch is speaking with upcoming `[2, 3, 4, 5]`, and the question is still set.
  - On `message_result`: your answer is revealed, and Dune is speaking with upcoming `[4, 5]`.
  - On `accuse`: the question, the speaker and the upcoming list are all cleared.
- In the trial, Birch's defence has upcoming `[2]`.
- HUD:
  - Entering practice collapses the role card, and leaving removes `collapsed`.
  - `dealPracticeCard()` shows the card with Show me at the table, Cedar's name and no `identity-menu`, and does nothing outside practice.
  - Hiding the dealt card in practice collapses the role card and starts no coach tour.
- At the table:
  - Practice is in table mode even with the setting off: `reactAtTable` is true and the panel has no `data-g`.
  - While the handler says true, the card goes up and no timer moves it (advance 60 s). It docks on the next `tick` once the handler says false.
  - When the handler says false from the start, the question goes straight to the panel.
- Update the tests that expected practice to keep the thumbs in the panel, or the role card to stay open in practice.
- The voice test passes as it is, once §4 is copied exactly.

### 17.6 Check by eye

Walk the whole practice in all three looks at 1440 × 900 and check:

- the dealt card, with the lesson beside it;
- Got it, then hovering the chip: the beacon moves to Find me;
- the ice breaker card in the middle with its lesson, then flying to the top right;
- the thumbs under Ash's answer;
- your answer, with Dune typing;
- resuming at React and speak: the question is already in the panel, and there is no card.

## 18. The blackouts can be skipped too

The two practice blackouts (`guardian_run` and `infiltrator_run`) now get the same **Continue** button as Ash's turn and Birch's defence (§14, §16). The player has already confirmed the shield or the erase before the run starts, so the 15 seconds are only a wait.

- **`canContinue` while running:** returns true for every running step: `bot_message`, `bot_defence`, `guardian_run` and `infiltrator_run`. The comment becomes "Every wait can be cut short with Continue: a bot's speaking turn, and a blackout once your choice is confirmed."
- **Nothing else changes.** `next()` already finishes a running step at once (§14).
  - On `infiltrator_run`, the confirmed target is erased and the step becomes `infiltrator_result`.
  - On `guardian_run`, the step becomes `guardian_result` and nobody is erased.

  The lights-on announcement is published as before, and waiting the full 15 seconds still works the same way. The button reads "Continue", because neither run has its own label. No lesson text or recording changes.
- **Tests:**
  - Mastermind: confirm an erase on seat 0 and resume into `infiltrator_run`. `canContinue` is true, `next()` returns true, the step is `infiltrator_result`, and seat 0 is out by blackout.
  - Guardian: shield Dune and resume into `guardian_run`. `next()` returns true, the step is `guardian_result`, and everyone is still alive.
  - Any test that expected a blackout to play out its 15 seconds with no way to skip it now expects the opposite.

## 19. The message glows as the voice mentions it

On "Try a thumbs up" (6/23) the voice says "Their message is now above their character", but the spotlight frames Ash and the bubble together, so the player still has to search. Now the speech bubble holding the message **lights up as the voice reaches those words**. The same happens on the three other cards that ask the player to look at a message. This section overrides §5.3, §5.5 and §7 where they differ.

### 19.1 Lessons (`tutorialLessons.ts`, all of it in §4)

- **New optional field** on `Lesson`: `glow?: string`. It names the words in the card where the voice starts talking about the message over the lesson's `seat` character. That character's speech bubble glows from then on.
- **Set on four lessons:**

  | Lesson | Card | `seat` | `glow` |
  |---|---|---|---|
  | `thumbs_up` | 6/23 | 0 (Ash) | `'Their message'` |
  | `message_result` | 10/23 | 2 (Cedar) | `'Your message'` |
  | `defence_read` | 15/23 | 1 (Birch) | `'Birch’s defence'` |
  | `defence_result` | 17/23 | 2 (Cedar) | `'Your final defence'` |

- **No card text changes,** so nothing is recorded again and the voice folder stays as it is.

### 19.2 Tutorial UI (`tutorial.ts`)

- **Markup:** add `<div class="practice-glow" aria-hidden="true" hidden></div>` between `.practice-spotlight` and `.practice-hotspot`. The order matters: the beacon must draw over the glow.
- **One voice check for both pointers.** Generalise the beacon's cue check (§13.2) into `voiceReached(phrase)`. It returns true when:
  - `phrase` is missing;
  - `position(currentClip)` is null;
  - `cueAt(currentClip, phrase)` is null;
  - or `position >= cueAt`.

  The beacon calls it with `lesson.cue`, so its behaviour is unchanged.
- **Latch:** keep `glowing: TutorialStep | null` and reset it to null in `close()`.
  - Once a card's glow has lit, it stays lit until the card changes.
  - Without the latch it would flicker. When a clip starts more than 2 s late, `position` returns null during the wait and the glow lights. The number then comes back below the cue, which would switch the glow off and on again.
- **Placing the glow,** every frame, after the spotlight and before the beacon:
  1. If `glowing !== step`, set `glowing = lesson.glow && voiceReached(lesson.glow) ? step : null`.
  2. When `glowing` is set and the lesson has a `seat`, take the character rect `rectOf(seat)`. Find the bubbles over it with the same test `withBubble` uses (§5.5):
     - not hidden, and at least 2 px wide;
     - horizontal centre inside the character's left and right;
     - bottom between `rect.top − 160` and `rect.top + rect.height / 2`.

     Use the first one that is not `.typing`. Share one helper (`bubblesOver(rect)`) between this and `withBubble`.
  3. Clip the bubble's box like any target (visible rect, §5.5). If there is nothing to show, hide the glow. Otherwise set `left`, `top`, `width` and `height` to the visible rect, rounded, with **no padding and no transition**. The glow must hug the bubble and must not trail behind it when the camera moves.
- **More room in the spotlight.** `withBubble` now leaves **12 px** (`BUBBLE_ROOM`) on the left, top and right of each bubble it joins. It adds nothing below the bubble. The halo then has room instead of pressing against the spotlight's gold frame. This changes the frame on every `seat` lesson, and that is intended.

### 19.3 Look (`tutorial.css` and the two theme files)

```css
/* ---- Glow: the message the card talks about lights up as the voice mentions it. It swells a few
   times to catch the eye, then stays softly lit while the card is open. ---- */
.practice-glow {
  /* The light's colour as an RGB triplet, and its brightest edge. A theme sets both, and the bubble's corners. */
  --glow: 255 210 122;
  --glow-hi: #ffe9b8;
  position: fixed;
  border-radius: 14px;
  pointer-events: none;
  /* The same four shadows as the swell, the wide bloom only transparent, so the two blend smoothly. */
  box-shadow: 0 0 0 2px rgb(var(--glow) / 0.85), 0 0 22px 6px rgb(var(--glow) / 0.4), 0 0 64px 22px rgb(var(--glow) / 0), inset 0 0 14px rgb(var(--glow) / 0.35);
  animation: practice-glow-in 0.45s var(--ease), practice-glow 1.5s ease-in-out 0.45s 3;
}
@keyframes practice-glow-in { from { opacity: 0; transform: scale(1.05); } }
@keyframes practice-glow { 50% { box-shadow: 0 0 0 3px var(--glow-hi), 0 0 28px 8px rgb(var(--glow) / 0.8), 0 0 64px 22px rgb(var(--glow) / 0.35), inset 0 0 22px rgb(var(--glow) / 0.5); } }
```

- **Shadow lists must match.** Both lists need four shadows in the same order, with the inset one last. If they differ, the swell jumps instead of blending.
- **Outside practice mode,** add `.practice-glow` to the rule that hides the spotlight, beacon and card.
- **Reduced motion:** the rule in §13.8 already stops the animations, so the glow is then simply steady.
- **Themes.** Each one colours the glow like its own spotlight and matches its bubble corners. Add each rule beside that theme's `.practice-spotlight::after` rule:
  - Crimson: `& .practice-glow { --glow: 255 255 255; --glow-hi: #ffffff; border-radius: 10px; }`
  - Phosphor: `& .practice-glow { --glow: 141 255 95; --glow-hi: var(--ph-hi); border-radius: 4px; }`

### 19.4 Tests

Extend the voice test that checks the beacon cues. Name it "only cues a beacon or a glow on words the card actually says". It should check that:
- every `cue` **and** every `glow` is found by `cueWord(spokenText(lesson.html), phrase)`;
- every lesson with a `glow` has a numeric `seat`;
- the lessons with a `glow` are exactly `thumbs_up`, `message_result`, `defence_read` and `defence_result`, in that order.

### 19.5 Check by eye

- **Voice on, 6/23:** the bubble lights as the voice says "Their message", about 1.2 s into the clip. The beacon on the thumb still waits for "A thumbs up".
- **Voice off:** the bubble lights as soon as the card opens.
- **Animation:** the glow swells three times, then stays softly lit until the card changes. It never covers or blocks the thumbs.
- **Other cards:** 10/23, 15/23 and 17/23 glow the same way. On 10/23 only Cedar's message glows, not the typing dots next to it. No other card glows.
- **Looks:** gold in Lamplight, white in Crimson, green in Phosphor.
- **Headless runs:** with no game server, the client's reconnect loop can reset its state and clear the bubble on display once the accusations are out. If 15/23 shows no bubble there, stub `WebSocket` in the test page before suspecting the glow.

## 20. Round 6: one card per number, a voice of its own, colours that follow the look

This round fixes four problems found in the playtest of December 1, 2026. It also records the shortened card list ("shortening the tutorial"), which the earlier sections still describe as 23 cards. Where this section differs from any earlier one, this section wins.

- The main menu's **Sound off** silenced the tutorial's voice.
- Nine cards had no voice, because their words had changed since they were recorded.
- Card 4 named the Lamplight colours in every interface look.
- Cards 4 and 10 each showed twice: once as the card, and again with a running bot turn under the same number.

### 20.1 The voice follows only its own controls

The read-aloud voice (`tutorialVoice.ts`) has its own controls on the card, and nothing else turns it off.

- **On and off:** only the card's voice button, stored under `aah.tutorialVoice`. The speed pill sets the reading speed (`aah.tutorialVoiceRate`).
- **The game's sound setting** (the main menu's **Sound on/off** and the Settings checkbox, `preferences.sound`) mutes the music and the effects only. `TutorialVoice` no longer reads it: `VoicePrefs.get()` returns only `volume`.
- **The volume slider** still sets how loud the voice reads, through `voiceVolume(volume)`: the slider's value, but never below `VOICE_MIN_VOLUME` (0.2). A slider at 0 makes the voice quiet, never silent, so a muted game can't mean a silent tutorial.
- **A preference change** updates the volume of the clip that is playing. It never pauses the voice.
- The music still ducks while the voice reads (§9.3).

### 20.2 The cards

The basic lessons are 18 cards, and the counter shows `<n> / 18`. Each number belongs to exactly one card. The table lists the card, its step and its recorded clip.

| # | Step | Title | Clip |
|---|---|---|---|
| 1 | `briefing` | Before we begin | `briefing` |
| 2 | `environment` | First, find yourself | `environment` |
| 3 | `icebreaker` | Day 1 opens with an ice breaker | `icebreaker` |
| 4 | `speaker` | Who is talking? | `speaker@lamplight`, `speaker@crimson`, `speaker@phosphor` |
| 5 | `reactions` | React to Ash’s answer | `reactions` |
| 6 | `compose` | Your turn to answer | `compose` |
| 7 | `message_result` | That is what the table sees | `message_result` |
| 8 | `accuse` | Choose who should stand trial | `accuse` |
| 9 | `accusation_result` | Read the trial result | `accusation_result` |
| 10 | `defence_intro` | A final chance to defend yourself | `defence_intro` |
| 11 | `defence_read` | Read Birch’s defence | `defence_read` |
| 12 | `defence` | Make your final defence | `defence` |
| 13 | `vote` | One final vote per player | `vote` |
| 14 | `hands` | The hands go up together | `hands` |
| 15 | `vote_self` | The table votes on you | `vote_self` |
| 16 | `verdict` | Find the final result | `verdict` |
| 17 | `outcomes` | How a game ends | `outcomes` |
| 18 | `lessons` | What would you like to practise? | `lessons` |

The six optional cards keep their clips: `guardian`, `guardian_run`, `guardian_result`, `infiltrator`, `infiltrator_run` and `infiltrator_result`. That makes 26 clips.

- **Chapters:** `01 / The room` (1–2), `02 / The ice breaker` (3–4), `03 / React and speak` (5–7), `04 / The trial` (8–12) and `05 / The verdict` (13–17). The progress bar's columns are `2fr 2fr 3fr 5fr 5fr`.
- **Jump chips:** `briefing`, `icebreaker`, `reactions`, `accuse`, `vote` and `lessons`.
- **Gone:** the cards `bot_message`, `thumbs_up`, `thumbs_down`, `compose_options`, `bot_defence` and `defence_result`, `FOUND_HTML`, and their clips, including `environment_found`.

### 20.3 No turn plays under a card

Cards 4 and 10 used to start a 15-second bot turn when continued. The turn ran under the same card, with the same number, a **Continue** button and a running clock, so the player saw the number twice. Now no turn runs under a basic card.

- **Card 4 (`speaker`):** Ash is the current speaker, and the game is paused. **See Ash’s answer** reveals Ash's ice breaker answer and opens card 5 (`reactions`) at once.
- **Card 10 (`defence_intro`):** Birch is on trial and about to speak. **Read Birch’s defence** reveals Birch's defence and opens card 11 (`defence_read`) at once.
- **`TutorialGame`:** `BOT_TURNS` and `startBotTurn()` are gone. `BOT_REVEALS` names the answer that `next()` reveals before it enters the following basic lesson: `speaker` reveals seat 0 saying `ASH_ANSWER`, and `defence_intro` reveals seat 1 saying `BIRCH_DEFENCE`.
- **Running steps:** only the two practice blackouts (`guardian_run` and `infiltrator_run`) run, for 15 seconds, and **Continue** still ends them at once (§18).
- **Back:** `canGoBack` is `history.length > 1`. Back from card 5 shows card 4 as it opened, before Ash's answer, and Back from card 11 shows card 10 before Birch's defence.
- **Card 4's last line** is now "Continue to see Ash’s answer." instead of "Resume to watch Ash’s 15-second turn."

### 20.4 Cards that name the look's colours

A card that names a colour must match the interface look on screen: Lamplight, Crimson or Phosphor (build/13). A card whose colours change with the look has a text per look.

- **`Lesson.byTheme`:** an optional `Record<UiTheme, string>` with the card's HTML in each look. `html` is then the Lamplight text.
- **`lessonHtml(step, look)`** returns the card's text in that look, and **`clipKey(step, look)`** returns its clip: the step, or `<step>@<look>` for a card with `byTheme`. `voiceLines()` returns one line per clip key.
- **`TutorialOptions.theme()`** returns the look on screen. The app passes `() => currentUiTheme(doc)`; without it the tutorial uses Lamplight. The card and its clip follow a change of look on the next frame.

Only card 4 needs a text per look. The table lists every colour word on the cards and what it describes.

| Card | Words | What is on screen | Per look? |
|---|---|---|---|
| 4 `speaker` | "gold name tag" | The speaker's name tag, `.tag.typing`: `--accent` gold in Lamplight, `--cr-red` red in Crimson, `--ph` green in Phosphor | Yes: "gold", "red" and "green" |
| 4 `speaker` | "gold ring" | The 3D floor ring, `RING_COLORS.speaker` `#ffd166`, and the 2D table's `.ring-speaker` `#ffd166` | No |
| 2 `environment` | "golden arrow and glowing ring" | The 3D find-me marker, `#ffd166` | No (see the note below) |
| 10 `defence_intro` | "white rings" | The accused's ring, `RING_COLORS.suspect` `#ffffff` | No |
| `guardian` | "Orange means lined up; green means protected." | The aimed ring `#ffa62b` and `.blackout-targets button.aim` `#ffa62b`; the shield ring `#4dff88` and `.blackout-targets.shield button.chosen` `#4dff88` | No |
| `infiltrator` | "Ember, marked pink"; "Orange means lined up; red means confirmed." | The partner ring `RING_COLORS.ally` `#ff5aa5`; the aimed ring and button `#ffa62b`; the target ring `#ff4d4d` and `.blackout-targets button.chosen` `#ff4d4d` | No |
| `infiltrator_run` | "Your confirmed target is red." | The target ring and button, `#ff4d4d` | No |
| `infiltrator_result` | "Your partner’s pink marker is gone" | The partner ring, `#ff5aa5` | No |

The rings belong to the 3D room, which no look changes. The theme stylesheets set button colours inside `:where()`, which has no specificity, so the target buttons keep their colours in every look.

<!-- prettier-ignore -->
> [!NOTE]
> On the 2D table, which shows only when the browser has no WebGL, the find-me arrow (`.seat-arrow`) takes the look's `--accent` colour, so it's red in Crimson and green in Phosphor. Card 2 still says "golden arrow" there.

### 20.5 Saved progress from older versions

Progress saved on a card that an earlier version had now resumes from the card that teaches the same thing. `readTutorialProgress` maps the old step through `RETIRED_STEPS`:

| Saved step | Read as |
|---|---|
| `bot_message` | `speaker` |
| `thumbs_up`, `thumbs_down` | `reactions` |
| `compose_options` | `compose` |
| `bot_defence` | `defence_intro` |
| `defence_result` | `defence` |

Resume still starts at the first card of that chapter (§13.5). Any other unknown step still reads as no progress.

### 20.6 Recording

The recorder (`scripts/tutorial-voice.ts`) reads `voiceLines()`, so it records a clip per look for card 4.

- **File names:** the clip key, with `@` written as `.`, then the hash: `speaker.crimson-<hash>.mp3`.
- **`--dry-run`:** lists every clip a real run would record (new, words changed, or a missing file or timings), the clips it would drop, and the total characters. It calls nothing and needs no key.
- **This round recorded 12 clips, 2,673 characters:** `environment`, `icebreaker`, `speaker@lamplight`, `speaker@crimson`, `speaker@phosphor`, `reactions`, `compose`, `message_result`, `accuse`, `defence_intro`, `defence_read` and `vote`. The other 14 clips were unchanged.
- **After recording,** copy `src/client/assets/tutorial-voice/` to `build/assets/runtime/client-assets/tutorial-voice/`, delete the replaced mp3s there, and update their lines in `build/assets/SHA256SUMS.txt`.

### 20.7 Tests

These tests cover the changes.

- `tests/client/tutorial-voice.test.ts`:
  - `voiceLines()` has the 26 clip keys, and every card in every look has a recorded clip with its exact words.
  - The speaker card names "gold", "red" and "green" name tags, and the CSS still gives `.tag.typing` those colours.
  - Only the speaker card has `byTheme`, and the theme stylesheets don't restyle the rings or the target buttons.
  - The voice plays with the game's sound off, stops only for its own button, and follows the volume slider, but never below `VOICE_MIN_VOLUME`.
- `tests/client/tutorial-game.test.ts`: cards 4 and 10 reveal their answer on **Continue** and nothing runs under them, Back from card 5 shows card 4 before Ash's answer, and the pause test uses a blackout.
- `tests/client/guide.test.ts`: `playBasics` has no bot turns, the counters read 4, 5, 10 and 11, the speaker card follows the look and reads `speaker@<look>`, and retired saved steps resume.

### 20.8 Check by eye

Check these on the running game.

- **Main menu Sound off, then How to play:** the cards are read aloud. The voice button and the speed pill still work.
- **Volume slider at 0:** the voice reads quietly.
- **Card 4 in each look:** the words name the name tag's colour on screen, and the voice says the same words. Switching the look in Settings while card 4 is open changes the text and the clip.
- **Cards 4 and 10:** each shows once. **See Ash’s answer** opens card 5 with Ash's answer, and **Read Birch’s defence** opens card 11 with Birch's defence.
- **Every card** is read aloud, including cards 2, 3, 5 to 8, 10, 11 and 13.
