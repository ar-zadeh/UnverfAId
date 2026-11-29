// @vitest-environment happy-dom
// build/16 section 11: saved games and anonymous replays. The recorder keeps only the public stream, the file
// reader refuses what it cannot replay, the engine plays and seeks on the recorded server clock, and App plays a
// saved game back as an onlooker. Stores and storage are in memory; time is the shared fake clock.
import { describe, expect, it } from 'vitest';
import {
  DAMAGED,
  NO_MOVES,
  NOT_A_SAVED_GAME,
  OTHER_VERSION,
  RECORDING_KEY,
  readSavedGame,
  savedGameFileName,
  type RecordedMessage,
  type SavedGame,
} from '../../src/client/gameRecorder.js';
import { SAVED_UNAVAILABLE_TEXT } from '../../src/client/menu.js';
import { ONLOOKER, ReplayEngine, type ReplaySink } from '../../src/client/replay.js';
import { DELETE_CONFIRM_TEXT, EMPTY_TEXT, GONE_TEXT, savedMeta, savedOutcome, savedWhen } from '../../src/client/replayUi.js';
import { idsToPrune, KEEP_GAMES } from '../../src/client/savedGames.js';
import { EMPTY_PRIVATE_STATE, type ServerMessage } from '../../src/shared/protocol.js';
import { settle } from '../helpers/fake-clock.js';
import { HUD_START_MS, mountHud, type HudHarness } from '../helpers/hud.js';
import {
  MemoryGameStore,
  recordedNarration,
  recordedState,
  recorderRig,
  savedGameOf,
  stateMessage,
  tableState,
  type RecorderRig,
} from '../helpers/saved-games.js';

const T = HUD_START_MS;
const NOTICE_TEXT = 'You are the Mastermind: only your pick counts.';

function lobbyClose(): ServerMessage {
  return {
    t: 'lobby',
    roomCode: 'QMTR',
    players: [],
    config: tableState('intro', T).pub.config,
    youAreHost: true,
    llmMode: 'mock',
    models: [],
    phase: 'lobby',
  };
}

function phasesOf(game: SavedGame): string[] {
  return game.events.flatMap((event) => (event.msg.t === 'state' ? [event.msg.pub.phase] : []));
}

/** intro, blackout, a day, and the end, as one socket receives them. */
async function playFinishedGame(rig: RecorderRig): Promise<void> {
  const over = tableState('game_over', T + 60_000);
  await rig.feed(
    stateMessage('intro', T),
    { t: 'notice', text: NOTICE_TEXT, level: 'info' },
    stateMessage('blackout', T + 10_000),
    { t: 'blackout_signal', signal: { fromSeat: 1, targetSeat: 3, at: T + 11_000 } },
    { t: 'narration', text: 'The lights come back on.', kind: 'lights_on' },
    stateMessage('day_discussion', T + 20_000),
    { t: 'state', pub: over.pub, priv: over.priv },
    { t: 'game_over', winner: 'hunter', players: over.pub.finalPlayers ?? [] },
  );
}

describe('recorder', () => {
  it('never stores priv, notices or blackout signals', async () => {
    const rig = await recorderRig();
    // Control: the socket did receive the secrets.
    expect(tableState('blackout', T).priv.isMastermind).toBe(true);
    expect(tableState('blackout', T).priv.blackoutPartners).not.toEqual([]);
    await playFinishedGame(rig);
    const json = JSON.stringify(rig.store.only());
    expect(json).not.toContain('isMastermind');
    expect(json).not.toContain('blackoutPartners');
    expect(json).not.toContain('"priv"');
    expect(json).not.toContain(NOTICE_TEXT);
    expect(json).not.toContain('blackout_signal');
    expect(rig.store.only().events.map((event) => event.msg.t)).toEqual(['state', 'state', 'narration', 'state', 'state', 'game_over']);
  });

  it('a finished game stores finished, the winner, startedAt and endedAt', async () => {
    const rig = await recorderRig();
    await rig.clock.advance(61_000);
    await rig.feed(stateMessage('intro', T), stateMessage('day_discussion', T + 20_000));
    const over = tableState('game_over', T + 60_000);
    await rig.feed({ t: 'state', pub: over.pub, priv: over.priv }, { t: 'game_over', winner: 'hunter', players: over.pub.finalPlayers ?? [] });
    const game = rig.store.only();
    expect(game).toMatchObject({ format: 'aah-replay', version: 1, id: `QMTR-${T}`, finished: true, winner: 'hunter', startedAt: T, playerCount: 6 });
    // The game_over message is stamped with the server estimate (61 s on), never earlier than the snapshot.
    expect(game.endedAt).toBe(T + 61_000);
    expect(game.infiltratorSide).toBe('humans');
  });

  it('stores snapshots that differ only by serverNow once', async () => {
    const rig = await recorderRig();
    await rig.feed(stateMessage('intro', T), stateMessage('intro', T + 1_000), stateMessage('intro', T + 2_000), stateMessage('blackout', T + 3_000));
    rig.recorder.flush();
    expect(phasesOf(rig.store.only())).toEqual(['intro', 'blackout']);
  });

  it('keeps its own copy: changing the live pub afterwards changes nothing stored', async () => {
    const rig = await recorderRig();
    const live = stateMessage('day_vote', T + 5_000);
    const original = structuredClone(live.pub);
    await rig.feed(stateMessage('intro', T), live);
    live.pub.hands.push({ seat: 2, voters: [0, 1] });
    live.pub.players[0]!.codename = 'Changed';
    rig.recorder.flush();
    const stored = rig.store.only().events.at(-1)?.msg;
    expect(stored?.t === 'state' ? stored.pub : null).toEqual(original);
  });

  it('drops a game that never got past intro when it closes, and forgets the recording key', async () => {
    const rig = await recorderRig();
    await rig.feed(stateMessage('intro', T));
    await rig.clock.advance(5_000);
    expect(rig.storage.getItem(RECORDING_KEY)).toBe(`QMTR-${T}`);
    expect(rig.store.games.size).toBe(1);
    await rig.feed(lobbyClose());
    expect(rig.store.games.size).toBe(0);
    expect(rig.storage.getItem(RECORDING_KEY)).toBeNull();
  });

  it('a new intro at the same table starts a second recording with its own id', async () => {
    const rig = await recorderRig();
    await rig.feed(stateMessage('intro', T), stateMessage('day_discussion', T + 20_000), stateMessage('intro', T + 100_000), stateMessage('blackout', T + 110_000));
    rig.recorder.flush();
    expect([...rig.store.games.keys()].sort()).toEqual([`QMTR-${T + 100_000}`, `QMTR-${T}`].sort());
    expect(phasesOf(rig.store.games.get(`QMTR-${T}`) as SavedGame)).toEqual(['intro', 'day_discussion']);
    expect(phasesOf(rig.store.games.get(`QMTR-${T + 100_000}`) as SavedGame)).toEqual(['intro', 'blackout']);
  });

  it('a second recorder over the same store and storage continues the first one after a reload', async () => {
    const first = await recorderRig();
    await first.feed(stateMessage('intro', T), stateMessage('blackout', T + 10_000));
    await first.clock.advance(4_000);
    const second = await first.reload();
    await second.feed(stateMessage('blackout', T + 12_000), stateMessage('day_discussion', T + 20_000), stateMessage('day_accuse', T + 40_000));
    second.recorder.flush();
    const game = second.store.only();
    expect(game.id).toBe(`QMTR-${T}`);
    expect(phasesOf(game)).toEqual(['intro', 'blackout', 'day_discussion', 'day_accuse']);
    expect(game.events.map((event) => event.at)).toEqual([...game.events.map((event) => event.at)].sort((a, b) => a - b));
  });

  it('after a reload into a new intro it records a new game instead', async () => {
    const first = await recorderRig();
    await first.feed(stateMessage('intro', T), stateMessage('blackout', T + 10_000));
    first.recorder.flush();
    const second = await first.reload();
    await second.feed(stateMessage('intro', T + 90_000), stateMessage('blackout', T + 95_000));
    second.recorder.flush();
    expect([...second.store.games.keys()].sort()).toEqual([`QMTR-${T + 90_000}`, `QMTR-${T}`].sort());
  });

  it('saves at most every 4 s while a game runs', async () => {
    const rig = await recorderRig();
    await rig.feed(stateMessage('intro', T));
    // The first save of a recording is not held back.
    await rig.clock.advance(0);
    const afterFirst = rig.store.puts;
    expect(afterFirst).toBe(1);
    for (let i = 1; i <= 6; i += 1) {
      await rig.feed(stateMessage('blackout', T + i * 1_000, { blackoutRound: i }));
      await rig.clock.advance(500);
    }
    // 3 s of play after the first save: no second save yet.
    expect(rig.store.puts).toBe(afterFirst);
    await rig.clock.advance(1_000);
    expect(rig.store.puts).toBe(afterFirst + 1);
  });

  it('keeps the newest 40 games by startedAt, never dropping the one just saved', () => {
    const summaries = Array.from({ length: KEEP_GAMES + 2 }, (_, i) => ({ ...savedGameOf([recordedState('intro', T + i)]), id: `g${i}` }));
    expect(idsToPrune(summaries, 'g41').sort()).toEqual(['g0', 'g1']);
    expect(idsToPrune(summaries, 'g0').sort()).toEqual(['g1']);
  });
});

describe('files', () => {
  it('a stored game survives JSON.stringify and the reader', async () => {
    const rig = await recorderRig();
    await playFinishedGame(rig);
    const stored = rig.store.only();
    expect(readSavedGame(JSON.stringify(stored))).toEqual(stored);
  });

  it('names the file from the local time of savedAt', () => {
    const savedAt = new Date(2025, 10, 17, 13, 58, 30).getTime();
    expect(savedGameFileName({ savedAt, roomCode: 'QMTR' })).toBe('ai-against-humanity-2025-11-17-1358-QMTR.json');
  });

  it('refuses what is not a saved game, another version, a damaged file and an empty one', () => {
    const valid = savedGameOf([recordedState('intro', T), recordedState('blackout', T + 1_000)]);
    expect(() => readSavedGame('{"hello":1}')).toThrow(NOT_A_SAVED_GAME);
    expect(() => readSavedGame('not json at all')).toThrow(NOT_A_SAVED_GAME);
    expect(() => readSavedGame(JSON.stringify({ ...valid, version: 2 }))).toThrow(OTHER_VERSION);
    expect(() => readSavedGame(JSON.stringify({ ...valid, events: valid.events.slice(0, 1).map((e) => ({ ...e, at: 'soon' })) }))).toThrow(DAMAGED);
    expect(() => readSavedGame(JSON.stringify({ ...valid, events: [recordedNarration(T, 'Only words.')] }))).toThrow(NO_MOVES);
  });

  it('a player colour that is not a plain hex colour makes the file damaged', () => {
    const game = savedGameOf([recordedState('intro', T)]);
    const text = JSON.stringify(game).replace(/"color":"#[0-9a-f]+"/i, '"color":"red;background:url(x)"');
    expect(text).toContain('red;background:url(x)');
    expect(() => readSavedGame(text)).toThrow(DAMAGED);
  });

  it('a player out of seat order makes the file damaged', () => {
    const game = savedGameOf([recordedState('intro', T)]);
    const msg = game.events[0]?.msg as Extract<RecordedMessage, { t: 'state' }>;
    msg.pub.players.reverse();
    expect(() => readSavedGame(JSON.stringify(game))).toThrow(DAMAGED);
  });

  it('drops a hand-added notice and sorts the events by time', () => {
    const game = savedGameOf([recordedState('intro', T), recordedState('blackout', T + 2_000)]);
    const raw = JSON.parse(JSON.stringify(game)) as { events: unknown[] };
    raw.events.push({ at: T + 1_000, msg: { t: 'notice', text: NOTICE_TEXT, level: 'info' } }, recordedNarration(T + 500, 'Early words.'));
    const read = readSavedGame(JSON.stringify(raw));
    expect(read.events.map((event) => event.msg.t)).toEqual(['state', 'narration', 'state']);
    expect(JSON.stringify(read)).not.toContain(NOTICE_TEXT);
  });
});

/** A sink that logs what the engine shows. */
function logSink(): ReplaySink & { log: string[] } {
  const log: string[] = [];
  return {
    log,
    reset: () => log.push('reset'),
    dispatch: (msg) => log.push(msg.t === 'state' ? `state@${msg.pub.serverNow - T}` : msg.t === 'narration' ? msg.text : msg.t),
  };
}

/** Animation frames 100 ms apart. */
function frames(engine: ReplayEngine, clock: { now: number }, count: number): void {
  for (let i = 0; i < count; i += 1) {
    clock.now += 100;
    engine.tick(clock.now);
  }
}

describe('replay engine', () => {
  it('plays in order at speed 1 then 2, and stops at the end', () => {
    const sink = logSink();
    const game = savedGameOf([
      recordedState('day_discussion', T, { turnEndsAt: T + 9_000 }),
      recordedNarration(T + 1_000, 'a'),
      recordedNarration(T + 3_000, 'b'),
      recordedState('day_accuse', T + 5_000, { phaseEndsAt: T + 9_000 }),
      recordedNarration(T + 8_000, 'c'),
    ]);
    const engine = new ReplayEngine(game, sink);
    const real = { now: 0 };
    engine.restart();
    expect(sink.log).toEqual(['reset', 'state@0']);
    engine.tick(real.now);
    frames(engine, real, 20);
    expect(engine.position).toBe(2_000);
    expect(sink.log).toEqual(['reset', 'state@0', 'a']);
    engine.setSpeed(2);
    frames(engine, real, 15);
    expect(engine.position).toBe(5_000);
    expect(sink.log).toEqual(['reset', 'state@0', 'a', 'b', 'state@5000']);
    expect(engine.playing).toBe(true);
    frames(engine, real, 15);
    expect(sink.log).toEqual(['reset', 'state@0', 'a', 'b', 'state@5000', 'c']);
    expect(engine.ended).toBe(true);
    expect(engine.playing).toBe(false);
    expect(engine.position).toBe(engine.duration);
    // Watch again starts from the first moment.
    engine.play();
    expect(engine.playing).toBe(true);
    expect(engine.position).toBe(0);
  });

  it('clamps one frame to 250 ms of real time', () => {
    const engine = new ReplayEngine(savedGameOf([recordedState('day_discussion', T, { turnEndsAt: T + 60_000 }), recordedNarration(T + 60_000, 'z')]), logSink());
    engine.restart();
    engine.tick(0);
    engine.tick(30_000);
    expect(engine.position).toBe(250);
  });

  it('a seek shows reset, the last snapshot, then only recent messages; seeking back works the same way', () => {
    const sink = logSink();
    const game = savedGameOf([
      recordedState('day_discussion', T),
      recordedNarration(T + 2_000, 'n1'),
      recordedState('day_accuse', T + 10_000),
      recordedNarration(T + 12_000, 'n2'),
      { at: T + 14_000, msg: { t: 'game_over', winner: 'hunter', players: [] } },
      recordedNarration(T + 16_000, 'n3'),
      recordedNarration(T + 19_000, 'n4'),
      recordedNarration(T + 25_000, 'n5'),
    ]);
    const engine = new ReplayEngine(game, sink);
    engine.seek(20_000);
    expect(sink.log).toEqual(['reset', 'state@10000', 'game_over', 'n3', 'n4']);
    expect(engine.ended).toBe(false);
    sink.log.length = 0;
    engine.seek(11_000);
    expect(sink.log).toEqual(['reset', 'state@10000']);
    sink.log.length = 0;
    engine.seek(5_000);
    expect(sink.log).toEqual(['reset', 'state@0', 'n1']);
    sink.log.length = 0;
    engine.seek(99_000);
    // n2 and n3 are more than 7 s old; game_over is kept whatever its age.
    expect(sink.log).toEqual(['reset', 'state@10000', 'game_over', 'n4', 'n5']);
    expect(engine.ended).toBe(true);
    expect(engine.position).toBe(25_000);
  });

  it('skips a 2-minute silent gap, but not one with a running turn countdown', () => {
    const quiet = new ReplayEngine(savedGameOf([recordedState('day_result', T), recordedNarration(T + 120_000, 'later')]), logSink());
    const real = { now: 0 };
    quiet.restart();
    quiet.tick(0);
    frames(quiet, real, 1);
    expect(quiet.position).toBe(120_000 - 1_500);
    frames(quiet, real, 15);
    expect(quiet.ended).toBe(true);

    const counting = new ReplayEngine(savedGameOf([recordedState('day_discussion', T, { turnEndsAt: T + 60_000 }), recordedNarration(T + 120_000, 'later')]), logSink());
    const later = { now: 0 };
    counting.restart();
    counting.tick(0);
    frames(counting, later, 5);
    expect(counting.position).toBe(500);
  });
});

describe('list words', () => {
  it('shows the date, the table, the length and the outcome', () => {
    const base = savedGameOf([recordedState('intro', T)], { startedAt: new Date(2025, 10, 17, 13, 58).getTime() });
    const summary = { ...base, endedAt: base.startedAt + 192_000, days: 1, playerCount: 4, infiltratorSide: 'humans' as const };
    // Newer ICU data puts a narrow no-break space before PM.
    expect(savedWhen(summary.startedAt).replace(/\s/g, ' ')).toBe('Mon, Nov 17, 1:58 PM');
    expect(savedMeta(summary)).toBe('4 players · Humans in disguise · 1 day · 3:12');
    expect(savedMeta({ ...summary, infiltratorSide: 'ai', days: 2 })).toBe('4 players · AI in disguise · 2 days · 3:12');
    expect(savedOutcome({ ...summary, finished: true, winner: 'hunter' }).text).toBe('The machines won');
    expect(savedOutcome({ ...summary, finished: true, winner: 'infiltrator' }).text).toBe('The humans won');
    expect(savedOutcome({ ...summary, finished: true, winner: null }).text).toBe('Finished');
    expect(savedOutcome({ ...summary, finished: false })).toEqual({ text: 'Ended early', early: true });
  });
});

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

async function finishedGameIn(store: MemoryGameStore): Promise<SavedGame> {
  const rig = await recorderRig({ store });
  await playFinishedGame(rig);
  return store.only();
}

function roleCardText(h: HudHarness): string {
  return h.$('#role-card').textContent ?? '';
}

describe('App: recording and replays', () => {
  it('loads when the document has no window to listen on', () => {
    const doc = document.implementation.createHTMLDocument('stub');
    expect(doc.defaultView).toBeNull();
    expect(() => mountHud({ doc, deps: { savedGames: new MemoryGameStore() } })).not.toThrow();
  });

  it('records what the live socket sends, including priv-free snapshots only', async () => {
    const store = new MemoryGameStore();
    const h = mountHud({ deps: { savedGames: store } });
    await h.app.recorder?.ready;
    h.receive(stateMessage('intro', T));
    h.receive({ t: 'notice', text: NOTICE_TEXT, level: 'info' });
    h.receive(stateMessage('blackout', T + 10_000));
    h.app.recorder?.flush();
    await settle();
    expect(phasesOf(store.only())).toEqual(['intro', 'blackout']);
    expect(JSON.stringify(store.only())).not.toContain(NOTICE_TEXT);
  });

  it('without a store the option says this browser cannot keep saved games', async () => {
    const h = mountHud();
    expect(h.$('#menu-saved').textContent).toContain(SAVED_UNAVAILABLE_TEXT);
    h.click('#menu-saved');
    await settle();
    expect(h.$('#saved-empty').textContent).toBe(SAVED_UNAVAILABLE_TEXT);
  });

  it('lists saved games, deletes after a second click, and says when a game is gone', async () => {
    const store = new MemoryGameStore();
    const game = await finishedGameIn(store);
    const h = mountHud({ deps: { savedGames: store } });
    h.click('#menu-saved');
    await settle();
    expect(h.$('#saved-dialog').hasAttribute('open')).toBe(true);
    const row = h.$('.saved-row');
    expect(row.textContent).toContain('6 players · Humans in disguise');
    expect(row.querySelector('.saved-outcome')?.textContent).toBe('The machines won');
    store.games.delete(game.id);
    h.click('.saved-row button[data-saved="replay"]');
    await settle();
    expect(h.$('#saved-error').textContent).toBe(GONE_TEXT);
    await store.put(game);
    h.click('#saved-close');
    h.click('#menu-saved');
    await settle();
    h.click('.saved-row button[data-saved="delete"]');
    expect(h.$('.saved-row button[data-saved="delete"]').textContent).toBe(DELETE_CONFIRM_TEXT);
    expect(store.games.size).toBe(1);
    h.click('.saved-row button[data-saved="delete"]');
    await settle();
    expect(store.games.size).toBe(0);
    expect(h.$('#saved-empty').textContent).toBe(EMPTY_TEXT);
  });

  it('downloads the stored game under its file name', async () => {
    const store = new MemoryGameStore();
    const game = await finishedGameIn(store);
    const downloads: { name: string; text: string }[] = [];
    const h = mountHud({ deps: { savedGames: store, download: (name, text) => downloads.push({ name, text }) } });
    h.click('#menu-saved');
    await settle();
    h.click('.saved-row button[data-saved="download"]');
    await settle();
    expect(downloads).toHaveLength(1);
    expect(downloads[0]?.name).toBe(savedGameFileName(game));
    expect(readSavedGame(downloads[0]?.text ?? '')).toEqual(game);
  });

  it('a picked file that is not a saved game shows the error and clears the picker', async () => {
    const h = mountHud({ deps: { savedGames: new MemoryGameStore() } });
    h.click('#menu-saved');
    const input = h.$('#saved-file') as HTMLInputElement;
    Object.defineProperty(input, 'files', { configurable: true, value: [new File(['{"a":1}'], 'a.json', { type: 'application/json' })] });
    input.dispatchEvent(new Event('change'));
    await settle();
    expect(h.$('#saved-error').textContent).toBe(NOT_A_SAVED_GAME);
    expect(h.$('#saved-error').hidden).toBe(false);
    expect(h.app.currentScreen()).toBe('landing');
  });

  it('replays as an onlooker: no role until the reveal, no actions sent, keys, Watch again and Main menu', async () => {
    const store = new MemoryGameStore();
    const game = await finishedGameIn(store);
    const h = mountHud({ deps: { savedGames: store } });
    h.click('#menu-saved');
    await settle();
    h.click('.saved-row button[data-saved="replay"]');
    await settle();
    expect(h.app.currentScreen()).toBe('game');
    expect(h.$('#game').classList.contains('replay-mode')).toBe(true);
    expect(h.$('#saved-dialog').hasAttribute('open')).toBe(false);
    expect(h.$('#replay-bar').hidden).toBe(false);
    expect((h.$('#autocam') as HTMLInputElement).checked).toBe(true);
    expect(h.app.snapshot().priv).toEqual(ONLOOKER);
    expect(h.app.snapshot().priv).toEqual(EMPTY_PRIVATE_STATE);
    expect(h.$('#role-card').classList.contains('collapsed')).toBe(true);
    expect(roleCardText(h)).toContain('Replay');
    expect(roleCardText(h)).toContain('Every seat claims to be an AI. Who is in disguise stays hidden until the final reveal.');
    const engine = h.app.replayEngine();
    if (engine === null) throw new Error('no replay');
    expect(engine.playing).toBe(true);

    // Before the reveal: no role anywhere on the role card, and nothing goes to the server.
    engine.seek(20_000 + 1);
    expect(h.app.snapshot().pub?.phase).toBe('day_discussion');
    expect(roleCardText(h)).not.toMatch(/Revealed roles|Mastermind|Infiltrator|Hunter|Guardian|Examiner/);
    h.click('#role-card .role-chip');
    expect(h.$('#role-card').querySelector('.public-reveals')).toBeNull();
    h.receive(stateMessage('day_vote', T + 30_000));
    expect(h.app.snapshot().pub?.phase).toBe('day_discussion');

    // Keys: space pauses, H hides the controls, the right arrow seeks 10 s.
    h.key(' ');
    expect(engine.playing).toBe(false);
    h.key('h');
    expect(h.$('#game').classList.contains('replay-clean')).toBe(true);
    h.key('h');
    expect(h.$('#game').classList.contains('replay-clean')).toBe(false);
    const before = engine.position;
    h.key('ArrowRight');
    expect(engine.position).toBe(before + 10_000);

    // The end: the reveal, with Watch again instead of Play again.
    engine.seek(engine.duration);
    await h.advance(16);
    expect(h.$('#gameover').hidden).toBe(false);
    expect(h.maybe('#again')).toBeNull();
    expect(h.$('#watch-again').textContent).toBe('Watch again');
    expect(h.$('#role-card').querySelector('.public-reveals')).not.toBeNull();
    expect(h.$('#replay-play').getAttribute('aria-label')).toBe('Watch again');
    h.click('#watch-again');
    expect(engine.position).toBe(0);
    expect(engine.playing).toBe(true);
    expect(h.$('#gameover').hidden).toBe(true);
    expect(h.net.sent).toEqual([]);

    // Main menu reloads without leaving the live seat.
    h.click('#replay-exit');
    expect(h.reloads).toBe(1);
    expect(h.net.leaves).toBe(0);
    expect(h.$('#replay-bar').hidden).toBe(true);
    expect(game.finished).toBe(true);
  });

  it('playing to the end always shows an end card: the winner for a finished game (playtest 2026-11-18)', async () => {
    const store = new MemoryGameStore();
    await finishedGameIn(store);
    const h = mountHud({ deps: { savedGames: store } });
    h.click('#menu-saved');
    await settle();
    h.click('.saved-row button[data-saved="replay"]');
    await settle();
    const engine = h.app.replayEngine();
    if (engine === null) throw new Error('no replay');
    engine.setSpeed(4);
    for (let i = 0; i < 400 && !engine.ended; i += 1) await h.advance(100);
    expect(engine.ended).toBe(true);
    await h.advance(16);
    expect(h.$('#gameover').hidden).toBe(false);
    expect(h.$('#gameover-title').textContent).toMatch(/^The (humans|machines) win\.$/);
    expect(h.$('#watch-again').textContent).toBe('Watch again');
  });

  it('a game that stopped before either side won ends its replay on an end card too, and Watch again clears it', async () => {
    const store = new MemoryGameStore();
    const unfinished = savedGameOf([recordedState('intro', T), recordedState('day_discussion', T + 5_000), recordedNarration(T + 9_000, 'The host ended the game.')]);
    await store.put(unfinished);
    const h = mountHud({ deps: { savedGames: store } });
    h.click('#menu-saved');
    await settle();
    h.click('.saved-row button[data-saved="replay"]');
    await settle();
    const engine = h.app.replayEngine();
    if (engine === null) throw new Error('no replay');
    for (let i = 0; i < 400 && !engine.ended; i += 1) await h.advance(100);
    await h.advance(16);
    expect(h.$('#gameover').hidden).toBe(false);
    expect(h.$('#gameover-title').textContent).toBe('End of the replay.');
    expect(h.$('#gameover').textContent).toContain('This game stopped before either side won');
    h.click('#watch-again');
    await h.advance(16);
    expect(engine.ended).toBe(false);
    expect(h.$('#gameover').hidden).toBe(true);
    // Reaching the end again shows the card again.
    engine.seek(engine.duration);
    await h.advance(16);
    expect(h.$('#gameover').hidden).toBe(false);
  });

  it('the bar fades while playing after the pointer rests, and comes back when it moves', async () => {
    const store = new MemoryGameStore();
    await finishedGameIn(store);
    const h = mountHud({ deps: { savedGames: store } });
    h.click('#menu-saved');
    await settle();
    h.click('.saved-row button[data-saved="replay"]');
    await settle();
    await h.advance(2_600);
    expect(h.$('#game').classList.contains('replay-idle')).toBe(true);
    h.doc.dispatchEvent(new Event('pointermove'));
    expect(h.$('#game').classList.contains('replay-idle')).toBe(false);
  });
});
