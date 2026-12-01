// @vitest-environment happy-dom
// 04-client-hud: React at the table (build/15). The setting moves the thumbs, the ice breaker question and the
// challenge controls onto the characters; with it off or on the flat table, the panel keeps them. Practice always
// uses table mode when the view supports it (build/12 section 17.4).
import { describe, expect, it } from 'vitest';
import { ICEBREAKER_DOCK_MS } from '../../src/client/hud.js';
import { PREFERENCES_KEY } from '../../src/client/preferences.js';
import { TUTORIAL_ICEBREAKER } from '../../src/client/tutorialGame.js';
import type { TableSnapshot } from '../../src/shared/protocol.js';
import { stubFrames } from '../helpers/frames.js';
import {
  FIXTURE_CLOCK_MS,
  MemoryStorage,
  aiTable,
  humanAt,
  lobbyMessage,
  mountHud,
  mountTableHud,
  turnFor,
  type HudHarness,
} from '../helpers/hud.js';

const NOW = FIXTURE_CLOCK_MS;
const QUESTION = 'What did you have for breakfast today';

function inGame(h: HudHarness, table: TableSnapshot, seat: number): void {
  h.receive({ t: 'welcome', playerId: humanAt(table, seat), roomCode: 'QMTR', reconnectToken: 'tok' });
  h.receive(lobbyMessage({ phase: 'day_discussion' }));
  h.state(table, humanAt(table, seat), NOW);
}

/** Gives the action panel a width, so the ice breaker card has room (happy-dom lays nothing out). */
function roomForCard(h: HudHarness, width = 280): void {
  Object.defineProperty(h.$('#action'), 'clientWidth', { configurable: true, get: () => width });
}

function settingOff(): MemoryStorage {
  const storage = new MemoryStorage();
  storage.setItem(PREFERENCES_KEY, JSON.stringify({ atTable: false }));
  return storage;
}

const typing = (patch: Partial<TableSnapshot> = {}): TableSnapshot =>
  aiTable('day_discussion', { discussionRound: 1, turn: turnFor(1), upcomingSpeakers: [3, 4], ...patch });

const icebreaker = (speaker: number, question: string | null = QUESTION): TableSnapshot =>
  aiTable('day_discussion', { turn: turnFor(speaker), upcomingSpeakers: [3], icebreaker: { question } });

const panelQuestion = (h: HudHarness) => h.maybe('#action .icebreaker-question');
const stageQuestion = (h: HudHarness) => h.maybe('.icebreaker-stage .icebreaker-question');

describe('thumbs under the message', () => {
  it('are on while someone else types in a discussion, and the panel drops its thumbs', () => {
    const h = mountTableHud();
    inGame(h, typing(), 4);
    expect(h.view().lastReactions).toBe(true);
    expect(h.maybe('#action [data-g]')).toBeNull();
    expect(h.$('#action').textContent).toContain('React to what was said with the thumbs under the message.');
  });

  it('are off when the discussion is over, during accusations, and for a player who is out', () => {
    const h = mountTableHud();
    inGame(h, aiTable('day_discussion'), 4);
    expect(h.view().lastReactions).toBe(false);
    h.state(aiTable('day_accuse'), humanAt(aiTable('day_accuse'), 4), NOW);
    expect(h.view().lastReactions).toBe(false);
    // The accusation screen has no thumbs at all.
    expect(h.$('#action').querySelectorAll('[data-g]')).toHaveLength(0);
    const gone = aiTable('day_discussion', { discussionRound: 1, turn: turnFor(1), upcomingSpeakers: [3] }, { eliminated: [{ seat: 4, by: 'blackout' }] });
    h.state(gone, humanAt(gone, 4), NOW);
    expect(h.view().lastReactions).toBe(false);
  });

  it('are on in a trial with a speaker', () => {
    const h = mountTableHud();
    const trial = aiTable('day_trial', { turn: turnFor(3), suspects: [3, 4], upcomingSpeakers: [4] });
    inGame(h, trial, 1);
    expect(h.view().lastReactions).toBe(true);
    expect(h.maybe('#action [data-g]')).toBeNull();
    expect(h.$('#action').textContent).toContain('under their message');
  });

  it('are off with the setting off, and the panel has its thumbs again; turning it back on moves them', () => {
    const h = mountTableHud({ storage: settingOff() });
    inGame(h, typing(), 4);
    expect(h.view().lastReactions).toBe(false);
    expect(h.$('#action').querySelectorAll('[data-g]')).toHaveLength(2);
    h.app.prefs.save({ atTable: true });
    expect(h.view().lastReactions).toBe(true);
    expect(h.maybe('#action [data-g]')).toBeNull();
    h.app.prefs.save({ atTable: false });
    expect(h.view().lastReactions).toBe(false);
    expect(h.$('#action').querySelectorAll('[data-g]')).toHaveLength(2);
  });

  it('stay in the panel on the flat table, whatever the setting says', () => {
    const h = mountHud();
    expect(h.app.prefs.get().atTable).toBe(true);
    inGame(h, typing(), 4);
    expect(h.$('#action').querySelectorAll('[data-g]')).toHaveLength(2);
    expect(h.$('#action').querySelector('[data-challenge="up"]')).not.toBeNull();
  });

  it('are on in practice even with the setting off: practice teaches the default interface (build/12 section 17.4)', () => {
    const frames = stubFrames();
    const h = mountTableHud({ storage: settingOff() });
    startPractice(h);
    next(h);
    h.click('#identity-find');
    next(h);
    next(h);
    expect(step(h)).toBe('speaker');
    // "See Ash's answer" reveals the answer and opens the reactions card at once: no bot turn plays under
    // the speaker card (build/12 section 20).
    next(h);
    frames.step(16);
    frames.step(15_000);
    // The reactions card waits for its task, so time passing does not move it on.
    expect(step(h)).toBe('reactions');
    expect(h.view().lastReactions).toBe(true);
    expect(h.maybe('#action [data-g]')).toBeNull();
    // Practice has no challenges, so nothing to offer on the characters.
    expect(h.view().challengeCalls.every((c) => c.offer === null && c.grant === null)).toBe(true);
    // The saved setting is untouched.
    expect(h.app.prefs.get().atTable).toBe(false);
  });

  it('stay in the panel in practice on the flat table', () => {
    const frames = stubFrames();
    const h = mountHud();
    startPractice(h);
    next(h);
    h.click('#identity-find');
    next(h);
    next(h);
    next(h);
    frames.step(16);
    frames.step(15_000);
    expect(step(h)).toBe('reactions');
    expect(h.$('#action').querySelectorAll('[data-g]')).toHaveLength(2);
  });
});

function startPractice(h: HudHarness): void {
  h.app.tutorial.open();
  h.click('[data-practice-start]');
}
const next = (h: HudHarness): void => h.click('[data-practice-next]');
const step = (h: HudHarness): string => h.$('#tutorial').dataset.step ?? '';

describe('challenges on the characters', () => {
  it('offer the button on the typing speaker, with raised following the early hand; C raises it', () => {
    const h = mountTableHud();
    inGame(h, typing(), 4);
    expect(h.view().lastChallenge).toEqual({ offer: { seat: 1, raised: false }, grant: null });
    expect(h.maybe('#action [data-challenge]')).toBeNull();
    expect(h.$('#action').textContent).toContain('Press ✋ Challenge on their typing bubble (or C).');
    h.key('c');
    expect(h.net.last('challenge')).toEqual({ t: 'challenge', raised: true });
    h.state(typing({ earlyChallengeHands: [4] }), humanAt(typing(), 4), NOW);
    expect(h.view().lastChallenge?.offer).toEqual({ seat: 1, raised: true });
    h.key('c');
    expect(h.net.last('challenge')).toEqual({ t: 'challenge', raised: false });
  });

  it('sit with the holder during the call, but not for the next speaker', () => {
    const call = typing({
      turn: null,
      challenge: { stage: 'call', holderSeat: 1, raisedSeats: [], challengerSeat: null, endsAt: NOW + 6_000, holderChoice: null },
    });
    const h = mountTableHud();
    inGame(h, call, 4);
    expect(h.view().lastChallenge).toEqual({ offer: { seat: 1, raised: false }, grant: null });
    expect(h.maybe('#action [data-challenge]')).toBeNull();
    const next = mountTableHud();
    inGame(next, call, 3);
    expect(next.view().lastChallenge).toEqual({ offer: null, grant: null });
  });

  it('give the floor holder the pop-ups, with the choice marked, and the panel no grant buttons', () => {
    const grant = typing({
      turn: null,
      challenge: { stage: 'grant', holderSeat: 1, raisedSeats: [3, 4], challengerSeat: null, endsAt: NOW + 6_000, holderChoice: 3 },
    });
    const h = mountTableHud();
    inGame(h, grant, 1);
    expect(h.view().lastChallenge).toEqual({ offer: null, grant: { seats: [3, 4], chosen: 3 } });
    expect(h.maybe('#action [data-grant]')).toBeNull();
    expect(h.$('#action').textContent).toContain('Press Give the floor over the head of the one you choose');
    const other = mountTableHud();
    inGame(other, grant, 4);
    expect(other.view().lastChallenge).toEqual({ offer: null, grant: null });
  });

  it('stay in the panel with the setting off', () => {
    const h = mountTableHud({ storage: settingOff() });
    inGame(h, typing(), 4);
    expect(h.view().lastChallenge).toEqual({ offer: null, grant: null });
    expect(h.$('#action').querySelector('[data-challenge="up"]')).not.toBeNull();
    h.key('c');
    expect(h.net.last('challenge')).toEqual({ t: 'challenge', raised: true });
  });
});

describe('the ice breaker card', () => {
  it('opens in the middle for 5 seconds, with no banner and no question in the compose box or the panel, then docks', async () => {
    const h = mountTableHud();
    roomForCard(h);
    inGame(h, icebreaker(2, null), 4);
    h.receive({ t: 'narration', text: `Day 1. Before anyone accuses anyone, an ice breaker. ${QUESTION} Everyone answers in turn.`, kind: 'phase' });
    expect(h.$('#narration').hidden).toBe(false);
    h.state(icebreaker(2), humanAt(icebreaker(2), 4), NOW);
    // The card replaces the banner that read the question out.
    expect(h.$('#narration').hidden).toBe(true);
    expect(stageQuestion(h)?.textContent).toBe(`Ice breaker${QUESTION}`);
    expect(stageQuestion(h)?.getAttribute('style')).toContain('width: 280px');
    expect(h.$('.icebreaker-stage').getAttribute('role')).toBe('status');
    expect(h.$('.icebreaker-stage-note').textContent).toBe('Everyone answers in turn.');
    expect(panelQuestion(h)).toBeNull();
    expect(h.$('#compose-question').hidden).toBe(true);
    expect((h.$('#draft') as HTMLTextAreaElement).placeholder).toContain("Type your answer to the Narrator's question");
    // A banner reading the question again stays away while the card is up; any other text still shows.
    h.receive({ t: 'narration', text: `Again: ${QUESTION}`, kind: 'info' });
    expect(h.$('#narration').hidden).toBe(true);
    h.receive({ t: 'narration', text: 'Something else entirely.', kind: 'info' });
    expect(h.$('#narration').hidden).toBe(false);
    expect(h.$('#narration').textContent).toBe('Something else entirely.');

    await h.advance(ICEBREAKER_DOCK_MS - 1);
    expect(panelQuestion(h)).toBeNull();
    expect(stageQuestion(h)).not.toBeNull();
    await h.advance(1);
    expect(panelQuestion(h)?.textContent).toBe(`Ice breaker${QUESTION}`);
    expect(panelQuestion(h)?.classList.contains('arriving')).toBe(false);
    expect(h.maybe('.icebreaker-stage')).toBeNull();
    expect(h.$('#compose-question').hidden).toBe(true);
    // Later renders keep it in the panel, with no second card.
    h.state(icebreaker(3), humanAt(icebreaker(3), 4), NOW);
    expect(panelQuestion(h)).not.toBeNull();
    expect(h.maybe('.icebreaker-stage')).toBeNull();
    expect(h.doc.querySelectorAll('.icebreaker-question:not([hidden])')).toHaveLength(1);
  });

  it('goes to the panel at once when there is no room for the card', () => {
    const h = mountTableHud();
    inGame(h, icebreaker(2), 4);
    expect(h.maybe('.icebreaker-stage')).toBeNull();
    expect(panelQuestion(h)).not.toBeNull();
    expect(h.$('#compose-question').hidden).toBe(true);
  });

  it('goes straight to the panel when the setting is turned on mid-question, and back to both when turned off', () => {
    const h = mountTableHud({ storage: settingOff() });
    roomForCard(h);
    inGame(h, icebreaker(2), 4);
    expect(h.maybe('.icebreaker-stage')).toBeNull();
    expect(h.$('#compose-question').hidden).toBe(false);
    expect(panelQuestion(h)).not.toBeNull();
    h.app.prefs.save({ atTable: true });
    expect(h.maybe('.icebreaker-stage')).toBeNull();
    expect(panelQuestion(h)).not.toBeNull();
    expect(h.$('#compose-question').hidden).toBe(true);
    // A new question with the setting on gets the card; turning it off mid-card puts it in both places.
    h.state(icebreaker(2, 'Name a song you know by heart'), humanAt(icebreaker(2), 4), NOW);
    expect(stageQuestion(h)).not.toBeNull();
    h.app.prefs.save({ atTable: false });
    expect(h.maybe('.icebreaker-stage')).toBeNull();
    expect(h.$('#compose-question').hidden).toBe(false);
    expect(panelQuestion(h)?.textContent).toContain('Name a song you know by heart');
  });

  it('with the setting off, shows in both the compose box and the panel, as before', () => {
    const h = mountTableHud({ storage: settingOff() });
    roomForCard(h);
    inGame(h, icebreaker(2), 4);
    expect(h.$('#compose-question').hidden).toBe(false);
    expect(h.$('#compose-question').textContent).toBe(`Ice breaker${QUESTION}`);
    expect(panelQuestion(h)).not.toBeNull();
    expect(h.maybe('.icebreaker-stage')).toBeNull();
  });

  it('in practice waits in the middle while its lesson is open, with no timer, and docks once the player goes on', async () => {
    stubFrames();
    const h = mountTableHud({ storage: settingOff() });
    roomForCard(h);
    startPractice(h);
    next(h);
    h.click('#identity-find');
    next(h);
    expect(step(h)).toBe('icebreaker');
    expect(stageQuestion(h)?.textContent).toBe(`Ice breaker${TUTORIAL_ICEBREAKER}`);
    expect(panelQuestion(h)).toBeNull();
    expect(h.$('#compose-question').hidden).toBe(true);
    await h.advance(60_000);
    expect(stageQuestion(h)).not.toBeNull();
    expect(panelQuestion(h)).toBeNull();
    next(h);
    expect(step(h)).toBe('speaker');
    h.app.frame();
    expect(h.maybe('.icebreaker-stage')).toBeNull();
    expect(panelQuestion(h)?.textContent).toBe(`Ice breaker${TUTORIAL_ICEBREAKER}`);
  });

  it('in practice goes straight to the panel when the player starts past its lesson', () => {
    stubFrames();
    const h = mountTableHud();
    roomForCard(h);
    h.app.tutorial.open();
    h.click('[data-jump="reactions"]');
    expect(step(h)).toBe('reactions');
    expect(h.maybe('.icebreaker-stage')).toBeNull();
    expect(panelQuestion(h)?.textContent).toBe(`Ice breaker${TUTORIAL_ICEBREAKER}`);
  });

  it('is shown to a spectator too, and goes away on a reset', () => {
    const h = mountTableHud();
    roomForCard(h);
    const table = icebreaker(2);
    h.receive(lobbyMessage({ phase: 'day_discussion' }));
    h.state(table, '00000000-0000-4000-8000-00000000ffff', NOW);
    expect(stageQuestion(h)).not.toBeNull();
    h.app.resetGameView();
    expect(h.maybe('.icebreaker-stage')).toBeNull();
  });
});
