# 16 — Saved games and anonymous replays

## Kiro implementation scope

Every game a player takes part in is saved in their browser. They can watch it again later as an onlooker, with nobody's role and nobody's side shown until the final reveal. Players will screen-record these replays as teasers for the game, so a replay must look like the real table and must be able to hide every control.

1. A recorder keeps the public side of each game in IndexedDB (sections 1–4).
2. Saved games can be downloaded and opened again as files (section 5).
3. A fifth main menu option, **Saved games**, lists them (section 6).
4. A replay plays a saved game through the normal game view, with a control bar and a clean view for recording (sections 7–9).
5. Tests, the browser check and the docs follow (sections 10–12).

Client only. There is no protocol change, no server change and no game-rule change. Desktop only. Do not deploy.

Do not confuse this with the "Watch a round" animated example in How to play. That stays as it is.

If anything in this project contradicts an assumption here (a message type, a field, or the `lobby` message's `phase`), stop and report instead of guessing.

Done means:
- after a real game, the game is listed under Saved games with its date, size, mode, days, length and outcome;
- Replay shows the game from its first moment on the normal table, with no role, side or partner shown anywhere until `game_over`;
- pause, seek, speed, the arrow keys, H (the clean view) and Watch again work as described;
- a downloaded file opens again from the dialog, in a fresh browser profile too, and a file that is not a saved game shows the error;
- reloading the page mid-game continues the same recording;
- typecheck, the whole suite and the browser suite pass.

## 1. Why the client records

Hosted games run in a worker container whose files do not survive and cannot be fetched, so the server must not write saves. Each browser records what it already receives over the socket. The public part of that stream is identical for every player, so a recording is anonymous by construction, whoever made it.

Proposed modules: `src/client/gameRecorder.ts` (the recorder, the file format and the file reader), `src/client/savedGames.ts` (IndexedDB), `src/client/replay.ts` (the replay engine, no DOM) and `src/client/replayUi.ts` (the dialog and the bar). `App` wires them together.

## 2. What is recorded

`App` hands every server message to the recorder, in arrival order, before any other handling. That includes messages buffered while the practice tutorial is open. The practice table itself is never recorded: its states do not come from the socket.

Keep only:

| Message | Kept as |
| --- | --- |
| `state` | `{ t: 'state', pub }`: a deep copy of `pub` (the live view writes later ballots into the snapshot it was handed). Never `priv`. |
| `reveal`, `gesture`, `narration`, `accusations`, `votes`, `game_over` | as received |

Drop everything else: `priv`, `notice`, `blackout_signal`, `welcome`, `lobby`, `error`, `pong`.

Timestamps (`at`):
- a `state` is stamped with `pub.serverNow`;
- any other message is stamped with the client's current estimate of the server clock (`ServerClock.now()`);
- stamps never go backwards: use the larger of the stamp and the previous one.

Skip a `state` whose `pub` equals the previous recorded one apart from `serverNow`.

## 3. Where one game starts and ends

- A recording begins at the first non-lobby `state`.
- A new recording begins when any of these happens:
  - the room code changes;
  - the cast changes (the list of `seat:codename` pairs);
  - an `intro` state arrives after a non-intro state.
- A recording closes on a `state` in phase `lobby`, or on a `lobby` message whose `phase` is `lobby`. This covers "Play again" and the host ending the game early.
- On close, a recording that never got past `intro` is deleted, not kept.
- `game_over` (the message or the state) sets `finished: true` and stores the winner.
- Id: `` `${roomCode}-${serverNow of the first recorded state}` ``. Every browser at the same table then writes the same id, instead of making duplicates.

**Reload mid-game.**
- Store the id of the recording in progress under the storage key `aah.recording`, and remove it when the recording closes.
- On page load, look that recording up before handling any message. Queue messages until the lookup is done.
- Continue it only if all of these hold:
  - it is not finished;
  - it was saved less than 3 hours ago;
  - the first state after the reload is not `intro`;
  - that state has the same room code and the same cast as the recording's last snapshot.
- Otherwise forget the key and record as normal.

**Saving.**
- At most every 4 s while a game runs.
- Immediately on `game_over` and on close.
- On `pagehide`.
- Always save a copy of the recording, because it keeps growing while it is written.

## 4. Storage

IndexedDB database `aah-saved-games`, version 1, with two object stores keyed by `id`:
- `games` holds the full recordings;
- `summaries` holds the summary fields of section 5 (everything except `format`, `version` and `events`), so the list opens without loading every recording.

Write both stores in one transaction. After each save, keep the newest 40 games by `startedAt` and delete older ones, but never the one just saved.

When IndexedDB is unavailable there is no recorder, and the menu option says "This browser cannot keep saved games."

## 5. The file format

This format must match exactly: saved games are meant to be shared.

```ts
interface SavedGame {
  format: 'aah-replay';
  version: 1;
  id: string;
  roomCode: string;
  startedAt: number;   // server time of the first event
  endedAt: number;     // server time of the last event
  savedAt: number;     // browser time of the last save
  infiltratorSide: InfiltratorSide;
  playerCount: number; // pub.players.length
  aiCount: number;     // pub.config.aiCount
  days: number;        // the highest dayNumber seen
  winner: Team | null;
  finished: boolean;
  events: Array<{ at: number; msg: RecordedMessage }>;
}
```

Download: the JSON of the stored game, named `ai-against-humanity-YYYY-MM-DD-HHMM-<ROOM>.json` from the local time of `savedAt`.

**Opening a file** validates it and throws a short message:

| Problem | Message |
| --- | --- |
| not JSON, or `format` is not `aah-replay` | This file is not a saved game. |
| `version` is not 1 | This saved game was made by another version of the game. |
| no `events` array or no string `id`, an event without a numeric `at` or a `msg` with a string `t`, or a broken state (below) | This saved game is damaged. |
| no state at all | This saved game has no moves in it. |

A state is broken when its `pub` lacks a string `phase`, a string `roomCode`, a numeric `serverNow`, a `config` object or a `players` array. It is also broken when any player is not at index == `seat`, lacks a string `codename` or a boolean `alive`, or has a `look.color` or `look.skin` that does not match `^#[0-9a-f]{3,8}$` (case-insensitive). Colours end up in style attributes.

Silently drop events whose message type is not in the kept list of section 2, then sort the events by `at`.

## 6. Main menu: Saved games

Add a fifth room option in `shell.ts`, after How to play:

```ts
option('menu-saved', '05', 'Saved games', 'Watch it all again')
```

It opens a dialog (`#saved-dialog`) in the same style as the other menu dialogs, made wider (about 620 px) for the rows:

- close button `×` (`aria-label="Close saved games"`); a backdrop click also closes it;
- eyebrow: "The tape kept rolling";
- title: "Saved games.";
- text: "Every game you play is saved on this device. A replay shows the table as anyone watching saw it: nobody's role and nobody's side until the final reveal.";
- the list, newest first. Each row shows:
  - the local date and time (weekday, month, day, hour, minute), e.g. "Tue, Nov 17, 1:58 PM";
  - `{n} players · AI in disguise · {d} day(s) · m:ss`, or "Humans in disguise" for the other mode. The length is `endedAt − startedAt`;
  - the outcome in a gold tone: "The machines won" or "The humans won" (the winning kind, from the winner and the side), "Finished" without a winner, or "Ended early" in muted italics for an unfinished game;
  - buttons **Replay** (primary), **Download** and **Delete**. Delete asks first: the first click changes its label to "Delete for good?", and the second click deletes and refreshes the list;
- an empty note: "No saved games yet. Play one and it appears here.";
- a file input labelled "Open a downloaded game…", accepting `.json,application/json`. Clear it after each pick;
- an error line (`role="alert"`) for the messages of section 5, "That saved game is gone." (missing when opened) or "That saved game could not be opened."

Escape every value that goes into HTML.

## 7. The replay view

Starting a replay:
- closes the dialog, and the tutorial if it is open;
- resets the game view and shows the game screen with a `replay-mode` class;
- shows every recorded snapshot through the normal `applyState` path, with an **onlooker** private state:

```ts
const ONLOOKER: PrivateState = {
  yourSeat: null, role: null, partnerCount: 0, blackoutPartners: [], examinations: [], submitted: false, sentText: null,
  yourAccusations: [], yourVote: null, statusVoteRaised: false, blackoutTarget: null, isMastermind: false,
  blackoutMastermindSeat: null, blackoutSignals: [], challengeRaised: false, challengeChoice: null, canAct: false,
};
```

Every other recorded message goes through the normal `handle` path. Deep-copy each replayed message before the view gets it, so seeking back shows the snapshot exactly as recorded.

During a replay:
- every game action is a no-op, and nothing is sent to the server;
- live socket messages are ignored by the view. The recorder still records them;
- the clock does not sync from snapshots. Every countdown reads the replay's own clock (section 8), which is the original server time at the current position, so the deadlines inside recorded snapshots work unchanged;
- no first-game coach or tours appear, including the challenge guide;
- auto camera is switched on, and its checkbox is ticked;
- these are hidden: the action panel, the compose box, the red own-turn vignette, the table code button, the help button and the first-person toggle;
- the role chip reads "Replay". Its sheet has the head "Replay" and one block, **Watching**: "Every seat claims to be human. Who is in disguise stays hidden until the final reveal." With humans in disguise it says "an AI" instead of "human". The revealed-roles list shows only once the game is over, as it does for anyone;
- the game-over card offers **Watch again** (primary: restart from the beginning and play) and **Main menu**, instead of Play again or the host message;
- Main menu and Exit replay reload the page. They never clear a saved live seat.

## 8. The replay engine

A plain class with no DOM, fed the saved game and a sink with `reset()` and `dispatch(msg, catchingUp)`.

- **Clock.** `now` starts at the first event's `at`. `position = now − start`, `duration = end − start`.
- **Playing.** On each animation frame, advance by the real time elapsed × the speed. Clamp one frame to 250 ms of real time, so a tab coming back from the background does not jump. Dispatch every event whose `at` has been reached, in order.
- **Quiet stretches.** If the next event is more than 12 s away and no deadline of the latest snapshot is still ahead (`turnEndsAt`, `phaseEndsAt`, `challenge.endsAt`), jump to 1.5 s before the next event. A running countdown is never cut short.
- **End.** After the last event, stop playing and hold the last moment.
- **Seek to t** (clamped to the game):
  1. reset the view;
  2. show the last snapshot at or before t (or the first snapshot);
  3. then dispatch the later events up to t, skipping any more than 7 s older than t, except `game_over`.
- **Restart.** Seek to the start and play.
- Speeds: 0.5, 1, 1.5, 2, 4.

## 9. The replay bar and the clean view

A panel centred at the bottom of the game screen (`#replay-bar`, `role="group"`, `aria-label="Replay controls"`), about 760 px wide, in a row:
- the play/pause button: ▶ when paused, ❚❚ when playing, ↺ at the end (Watch again). Its `aria-label` and title follow ("Play", "Pause", "Watch again", with "(space)" in the title);
- the time, `m:ss / m:ss`, in tabular figures;
- a seek slider from 0 to 1000 that tracks the position. While dragging it shows the target time, and it seeks on release;
- the speed select: 0.5×, 1×, 1.5×, 2×, 4×;
- the muted hint "H: hide controls";
- **Exit replay**.

Keys. Ignore them while focus is in an input, select, textarea or dialog.
- Space plays and pauses (not when a button has focus, so Enter and Space on buttons still work).
- ← and → seek 10 s.
- H toggles the **clean view** (`replay-clean`). It hides the bar, the role card, the toasts, and everything in the top bar except the mark, the phase and the timer. The table, the speech bubbles, the speaker banner and the Narrator banner stay.

Idle. While playing, 2.5 s after the pointer last moved (and not while it is over the bar), the bar fades out and the cursor is hidden over the game screen. Moving the pointer brings both back.

Remove the key and pointer listeners when the replay ends.

## 10. Words

Follow the project's narrative glossary in every new string. The narrative test must keep passing.

## 11. Tests

Add `tests/client/saved-games.test.ts` (or split it across the files that fit this project's layout), with an in-memory store and storage. It covers:

**Recorder**
- `priv`, `notice` and `blackout_signal` are never stored: the stored JSON contains no `isMastermind`, no `blackoutPartners` and no notice text;
- a finished game stores `finished`, the winner, `startedAt` and `endedAt`;
- snapshots that differ only by `serverNow` are stored once;
- changing the live `pub` after it was recorded does not change the stored copy;
- a game that never got past `intro` is dropped on close;
- a second game at the same table (a new `intro`) gets its own id;
- a second recorder over the same store and storage continues the first one's unfinished game after a "reload", with one stored game and the phases in order.

**Files**
- a stored game survives `JSON.stringify` and the reader;
- the file name format;
- `{"hello":1}` and non-JSON give "not a saved game";
- a player colour like `red;background:url(x)` gives "damaged";
- a hand-added `notice` event is dropped.

**Engine**
- at speed 1 then 2, events dispatch in order, and `ended`/`playing` are right at the end;
- a seek gives `reset`, the last snapshot, then only the recent messages, and seeking back works the same way;
- a 2-minute silent gap is skipped, but a gap with a running `turnEndsAt` is not.

**App**
- existing client tests keep passing;
- guard any new `window` listener, so test stubs without `addEventListener` still load the app.

## 12. Browser check and docs

**Browser.**
1. Play a short game against the scripted agents: 1 human, 3 AI, humans in disguise, 5 s turns, accusations and votes, no challenges, no Guardian or Examiner.
2. Return to the menu, open Saved games and confirm the row.
3. Download the game. Check the file contains no `yourSeat`, `blackoutPartners`, `isMastermind`, notice text or lobby names, and that no `revealedRole` appears before the `game_over` snapshot.
4. Replay it. Confirm no role words show on screen before the reveal, seek to 60 % and to the end, try H, and confirm Watch again restarts.
5. In a fresh browser profile, open the downloaded file from the dialog, and confirm `{"a":1}` shows the error.
6. Look at the screenshots: the menu with five options, the dialog, the bar, the clean view and the reveal.

**Docs.**
- `build/07-client-app-and-hud.md`: a "Saved games and replays" section with sections 6–9 of this file.
- `build/04-protocol-and-state.md`: a note that the client keeps the public stream in the file format of section 5, and that nothing on the wire changes.
- `build/11-decisions-and-release-gates.md`: a decision record. Saves are client-side because hosted worker files are ephemeral. Only the public stream is kept, so a replay is anonymous until the reveal. The format is shared and versioned.
- `build/README.md`: an index row for this file.
