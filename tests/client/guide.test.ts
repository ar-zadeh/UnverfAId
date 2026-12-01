// @vitest-environment happy-dom
// 04-client-hud: in-game guide (build/07 section 8) and the guided practice tutorial (build/12).
import { describe, expect, it } from 'vitest';
import { Coach, COACH_OFF_KEY, resetCoachMarks, type Tour } from '../../src/client/coach.js';
import type { Hud } from '../../src/client/hud.js';
import { roleCardHtml } from '../../src/client/hud-model.js';
import { SafeStorage } from '../../src/client/platform.js';
import { TourGuide } from '../../src/client/tours.js';
import {
  JUMPS,
  TUTORIAL_PROGRESS_KEY,
  TUTORIAL_SEEN_KEY,
  Tutorial,
  readTutorialProgress,
  resumePoint,
  tutorialSeen,
  type TutorialOptions,
  type TutorialVoicePlayer,
} from '../../src/client/tutorial.js';
import type { UiTheme } from '../../src/client/preferences.js';
import { lessonHtml, spokenText } from '../../src/client/tutorialLessons.js';
import { projectPrivateState, projectPublicState } from '../../src/server/projection.js';
import type { TableSnapshot } from '../../src/shared/protocol.js';
import { stubFrames, type FrameStub } from '../helpers/frames.js';
import { MemoryStorage, aiTable, humanAt, lobbyMessage, mountHud, turnFor, FIXTURE_CLOCK_MS, HUD_START_MS, type HudHarness } from '../helpers/hud.js';


function coach(storage = new MemoryStorage()) {
  document.body.innerHTML = '<div id="coach"></div><div id="action"></div>';
  return { coach: new Coach(document.getElementById('coach') as HTMLElement, new SafeStorage(storage)), storage };
}

const tour = (id: string, valid?: () => boolean): Tour => ({ id, once: true, valid, steps: [{ target: null, title: id, html: id }] });

describe('coach engine', () => {
  it('marks a once tour seen when it starts, queues one pending tour, and drops an invalid running tour', () => {
    const { coach: c, storage } = coach();
    c.run(tour('a'));
    expect(storage.getItem('aah.coach.a')).toBe('1');
    c.run(tour('b'));
    c.run(tour('c'));
    expect([c.runningId(), c.pendingId()]).toEqual(['a', 'c']);
    (document.querySelector('.coach-next') as HTMLButtonElement).click();
    expect(c.runningId()).toBe('c');
    let valid = true;
    c.stop();
    c.run(tour('d', () => valid));
    valid = false;
    c.run(tour('e'));
    expect(c.runningId()).toBe('e');
    c.run(tour('a'));
    expect(c.pendingId()).toBeNull();
  });

  it('"No more hints" turns every tour off; a reset clears every mark; blocked storage counts as seen', () => {
    const { coach: c, storage } = coach();
    c.run(tour('a'));
    (document.querySelector('.coach-off') as HTMLButtonElement).click();
    expect(storage.getItem(COACH_OFF_KEY)).toBe('1');
    expect(c.runningId()).toBeNull();
    c.run(tour('z'));
    expect(c.runningId()).toBeNull();
    resetCoachMarks(new SafeStorage(storage));
    expect(storage.length).toBe(0);
    c.run(tour('z'));
    expect(c.runningId()).toBe('z');
    const blocked = coach(new MemoryStorage(true));
    blocked.coach.run(tour('x'));
    expect(blocked.coach.runningId()).toBeNull();
  });
});

describe('phase tours', () => {
  function guide(table: TableSnapshot, seat: number) {
    const { coach: c, storage } = coach();
    const pub = projectPublicState(table, FIXTURE_CLOCK_MS);
    const priv = projectPrivateState(table, humanAt(table, seat));
    const g = new TourGuide(document, c, () => ({ pub, priv }), () => null);
    return { g, c, pub, priv, storage };
  }

  it('the trial guides have separate IDs, so one dismissal does not suppress the other (Q-12)', () => {
    const trial = aiTable('day_trial', { suspects: [3], turn: turnFor(3), upcomingSpeakers: [] });
    const accused = guide(trial, 3);
    expect(accused.g.phaseTour(accused.pub, accused.priv)?.id).toBe('day-trial-accused');
    const observer = guide(trial, 4);
    expect(observer.g.phaseTour(observer.pub, observer.priv)?.id).toBe('day-trial-observer');
    observer.storage.setItem('aah.coach.day-trial-accused', '1');
    observer.g.phaseChanged(observer.pub, observer.priv);
    expect(observer.c.runningId()).toBe('day-trial-observer');
  });

  it('the lights-on tour mentions the morning status report only at a table that has them', () => {
    const textOf = (t: ReturnType<typeof aiTable>): string => {
      const g = guide(t, 3);
      return (g.g.phaseTour(g.pub, g.priv)?.steps ?? []).map((step) => step.html).join(' ');
    };
    const off = aiTable('lights_on', { dayNumber: 1 });
    expect(off.config.statusReports).toBe(false);
    expect(textOf(off)).toContain('Eliminated roles stay hidden until game over.');
    expect(textOf(off)).not.toMatch(/status report|team counts/i);
    const on = aiTable('lights_on', { dayNumber: 1, config: { ...off.config, statusReports: true } });
    expect(textOf(on)).toContain('From Day 2, a morning majority can request the remaining team counts');
  });

  it('in table mode the thumbs step points under the message and the challenge tour at the button on it (build/15)', () => {
    const table = aiTable('day_discussion', { discussionRound: 1, turn: turnFor(1), upcomingSpeakers: [3, 4] });
    const { coach: c } = coach();
    const pub = projectPublicState(table, FIXTURE_CLOCK_MS);
    const priv = projectPrivateState(table, humanAt(table, 4));
    let atTable = true;
    const g = new TourGuide(document, c, () => ({ pub, priv }), () => null, () => atTable);
    const thumbs = (g.phaseTour(pub, priv)?.steps ?? []).find((step) => step.title === 'Thumbs up and thumbs down');
    expect(thumbs?.target).toBe('.bubble-actions:not([hidden])');
    expect(thumbs?.html).toContain('React silently to the latest message with the thumbs under it.');
    expect(thumbs?.html).toContain('You can move the thumbs to the action panel in Settings.');
    atTable = false;
    expect((g.phaseTour(pub, priv)?.steps ?? []).find((step) => step.title === 'Thumbs up and thumbs down')?.target).toBe('#action .btns');

    const call = aiTable('day_discussion', {
      discussionRound: 1,
      upcomingSpeakers: [3, 4],
      challenge: { stage: 'call', holderSeat: 1, raisedSeats: [], challengerSeat: null, endsAt: FIXTURE_CLOCK_MS + 6_000, holderChoice: null },
    });
    const callPub = projectPublicState(call, FIXTURE_CLOCK_MS);
    const steps: { target: unknown; html: string }[] = [];
    const recording = { run: (t: Tour) => steps.push(...t.steps), stop() {}, cancelPending() {} } as unknown as Coach;
    atTable = true;
    const tg = new TourGuide(document, recording, () => null, () => null, () => atTable);
    tg.challengeCall(callPub, projectPrivateState(call, humanAt(call, 4)));
    expect(steps[0]?.target).toBe('.bubble-challenge:not([hidden])');
    expect(steps[0]?.html).toContain('press <b>✋ Challenge</b> under the message');
    tg.challengeCall(callPub, projectPrivateState(call, humanAt(call, 1)));
    expect(steps[1]?.target).toBe('#action');
    expect(steps[1]?.html).toContain('give the floor</b> to one of them with the button over their head');
  });

  it('there is a tour for the status vote and none for an eliminated player', () => {
    const vote = aiTable('day_status_vote', {}, { eliminated: [{ seat: 4, by: 'blackout' }] });
    const alive = guide(vote, 3);
    expect(alive.g.phaseTour(alive.pub, alive.priv)?.id).toBe('day-status-vote');
    const out = guide(vote, 4);
    out.g.phaseChanged(out.pub, out.priv);
    expect(out.c.runningId()).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Guided practice tutorial (build/12)
// ---------------------------------------------------------------------------

interface Calls {
  start: number;
  states: number;
  close: number;
  gestures: string[];
  narration: string[];
}

/** A Tutorial on a bare document, with every option recorded. */
function bareTutorial(storage = new MemoryStorage(), live = false) {
  document.body.innerHTML = '<button id="opener">How to play</button><div id="tutorial" hidden></div>';
  const calls: Calls = { start: 0, states: 0, close: 0, gestures: [], narration: [] };
  const options: TutorialOptions = {
    onStart: () => {
      calls.start += 1;
    },
    onState: () => {
      calls.states += 1;
    },
    onClose: () => {
      calls.close += 1;
    },
    onGesture: (kind) => calls.gestures.push(kind),
    onNarration: (text) => calls.narration.push(text),
    liveTable: () => live,
    rectOf: () => null,
  };
  const tutorial = new Tutorial(document.getElementById('tutorial') as HTMLElement, new SafeStorage(storage), options);
  return { tutorial, calls, storage, $: (selector: string) => document.querySelector(selector) as HTMLElement };
}

/** Counts writes of the seen flag. */
function countingStorage(): { storage: MemoryStorage; writes: () => number } {
  const storage = new MemoryStorage();
  let writes = 0;
  const set = storage.setItem.bind(storage);
  storage.setItem = (key: string, value: string) => {
    if (key === TUTORIAL_SEEN_KEY) writes += 1;
    set(key, value);
  };
  return { storage, writes: () => writes };
}

function inGame(h: HudHarness, table: TableSnapshot, seat = 1): void {
  h.receive({ t: 'welcome', playerId: humanAt(table, seat), roomCode: 'QMTR', reconnectToken: 'tok' });
  h.receive(lobbyMessage({ phase: 'day_discussion' }));
  h.state(table, humanAt(table, seat), HUD_START_MS);
}

/** Opens the welcome dialog through the landing button and starts the practice table. */
function startPractice(h: HudHarness): void {
  h.app.tutorial.open();
  h.click('[data-practice-start]');
}

const next = (h: HudHarness): void => h.click('[data-practice-next]');
const stepOf = (h: HudHarness): string => h.$('#tutorial').dataset.step ?? '';
/** The App's HUD, for the one call the app makes on the tutorial's behalf. */
const hudOf = (h: HudHarness): Hud => (h.app as unknown as { hud: Hud }).hud;

/** Lets a 15-second practice blackout run to its end. */
function runTurn(frames: FrameStub): void {
  frames.step(16);
  frames.step(15_000);
}

/** Continues past the opening briefing card, which needs no action. */
function passBriefing(h: HudHarness): void {
  expect(stepOf(h)).toBe('briefing');
  next(h);
  expect(stepOf(h)).toBe('environment');
}

/** Plays the basic lessons through the real controls, up to the lessons card. No turn runs under any basic card. */
function playBasics(h: HudHarness): void {
  passBriefing(h);
  // The first lesson deals the role card, as a real game does.
  expect(h.$('#identity').hidden).toBe(false);
  h.click('#identity-find');
  expect(h.$('#identity').hidden).toBe(true);
  next(h);
  expect(stepOf(h)).toBe('icebreaker');
  next(h);
  expect(stepOf(h)).toBe('speaker');
  // No turn plays under the speaker card: Continue shows Ash's answer on the next card.
  next(h);
  expect(stepOf(h)).toBe('reactions');
  expect(h.$('.practice-counter').textContent).toBe('5 / 18');
  h.click('#action [data-g="thumbs_up"]');
  next(h);
  expect(stepOf(h)).toBe('compose');
  h.type('i think birch agrees too fast');
  h.click('#send');
  next(h);
  next(h);
  expect(stepOf(h)).toBe('accuse');
  h.click('#action button[data-select-seat="1"]');
  next(h);
  next(h);
  expect(stepOf(h)).toBe('defence_intro');
  expect(h.$('.practice-counter').textContent).toBe('10 / 18');
  // Birch's defence is on the next card, which has the next number.
  next(h);
  expect(stepOf(h)).toBe('defence_read');
  expect(h.$('.practice-counter').textContent).toBe('11 / 18');
  next(h);
  h.type('i only asked what birch thinks');
  h.click('#send');
  next(h);
  expect(stepOf(h)).toBe('vote');
  h.click('#action [data-hand="up"]');
  for (let i = 0; i < 5; i += 1) next(h);
  expect(stepOf(h)).toBe('lessons');
}

describe('tutorial seen flag', () => {
  it('handles a first visit, version 11 against 12, and storage that throws', () => {
    const storage = new MemoryStorage();
    expect(tutorialSeen(new SafeStorage(storage))).toBe(false);
    storage.setItem(TUTORIAL_SEEN_KEY, '11');
    expect(tutorialSeen(new SafeStorage(storage))).toBe(false);
    storage.setItem(TUTORIAL_SEEN_KEY, '12');
    expect(tutorialSeen(new SafeStorage(storage))).toBe(true);
    storage.setItem(TUTORIAL_SEEN_KEY, 'yes');
    expect(tutorialSeen(new SafeStorage(storage))).toBe(false);
    expect(tutorialSeen(new SafeStorage(new MemoryStorage(true)))).toBe(false);
  });

  it('a first visit after approval opens the welcome dialog; a seen tutorial or a saved room does not', () => {
    // With a lobby name saved and a look already picked; the name question and the look picker that come
    // first otherwise are tested in game-modes.test.ts and ui-theme.test.ts.
    const picked = new MemoryStorage();
    picked.setItem('aah.name', 'Ada');
    picked.setItem('aah.preferences', JSON.stringify({ uiTheme: 'lamplight' }));
    const first = mountHud({ storage: picked });
    first.app.approved('user_a');
    expect((first.$('.practice-welcome') as HTMLDialogElement).open).toBe(true);
    const seen = new MemoryStorage();
    seen.setItem('aah.name', 'Ada');
    seen.setItem(TUTORIAL_SEEN_KEY, '12');
    const again = mountHud({ storage: seen });
    again.app.approved('user_a');
    expect((again.$('.practice-welcome') as HTMLDialogElement).open).toBe(false);
    const room = new MemoryStorage();
    room.setItem('aah.membership', '{}');
    const back = mountHud({ storage: room });
    back.app.approved('user_a');
    expect((back.$('.practice-welcome') as HTMLDialogElement).open).toBe(false);
  });
});

describe('practice tutorial interface', () => {
  it('shows the invitation without creating a table or redirecting input, and opening it twice is harmless', () => {
    stubFrames();
    const t = bareTutorial(new MemoryStorage(), true);
    t.tutorial.open();
    t.tutorial.open();
    expect((t.$('.practice-welcome') as HTMLDialogElement).open).toBe(true);
    expect(t.$('#tutorial').dataset.mode).toBe('invitation');
    expect(t.$('.practice-welcome-live').hidden).toBe(false);
    expect(t.$('.practice-card').hidden).toBe(true);
    expect(t.tutorial.isOpen).toBe(false);
    t.tutorial.act({ t: 'gesture', kind: 'thumbs_up' });
    t.tutorial.findSelf();
    expect(t.calls).toEqual({ start: 0, states: 0, close: 0, gestures: [], narration: [] });
    expect(document.querySelectorAll('.practice-welcome')).toHaveLength(1);

    // Through the App: a live table keeps receiving this player's actions while the dialog shows.
    const h = mountHud();
    inGame(h, aiTable('day_discussion', { turn: turnFor(2), upcomingSpeakers: [1] }));
    h.click('#help');
    expect((h.$('.practice-welcome') as HTMLDialogElement).open).toBe(true);
    expect(h.$('#room').textContent).toBe('QMTR');
    h.click('#action [data-g="thumbs_up"]');
    expect(h.net.last('gesture')).toEqual({ t: 'gesture', kind: 'thumbs_up' });
  });

  it('starts the table only after Start guided practice, and starting twice is harmless', () => {
    const frames = stubFrames();
    const t = bareTutorial();
    t.tutorial.open();
    expect(t.calls.start).toBe(0);
    t.$('[data-practice-start]').click();
    t.$('[data-practice-start]').click();
    t.tutorial.open();
    expect(t.calls.start).toBe(1);
    expect(t.calls.states).toBe(1);
    expect(t.tutorial.isOpen).toBe(true);
    expect((t.$('.practice-welcome') as HTMLDialogElement).open).toBe(false);
    expect(t.$('#tutorial').dataset.mode).toBe('practice');
    expect(t.$('#tutorial').dataset.step).toBe('briefing');
    expect(t.$('.practice-card').hidden).toBe(false);
    expect(t.$('#practice-title').textContent).toBe('Before we begin');
    expect(t.$('.practice-counter').textContent).toBe('1 / 18');
    expect(t.$('.practice-progress').getAttribute('style')).toContain('grid-template-columns:2fr 2fr 3fr 5fr 5fr');
    expect(t.$('.practice-task').hidden).toBe(true);
    expect((t.$('[data-practice-next]') as HTMLButtonElement).disabled).toBe(false);
    expect(t.$('[data-practice-next]').textContent).toBe('Let’s begin');
    t.$('[data-practice-next]').click();
    expect(t.$('#tutorial').dataset.step).toBe('environment');
    expect(t.$('#practice-title').textContent).toBe('First, find yourself');
    expect(t.$('.practice-counter').textContent).toBe('2 / 18');
    expect(t.$('.practice-task-label').textContent).toBe('Try it');
    // Without a dealt card on screen the task asks for Find me on the chip instead.
    expect(t.$('.practice-task-text').textContent).toBe('Hover your role card in the top left, then click Find me.');
    expect((t.$('[data-practice-next]') as HTMLButtonElement).disabled).toBe(true);
    expect(t.$('[data-practice-next]').textContent).toBe('I found my character');
    expect(t.$('[data-practice-voice]').hidden).toBe(true);
    expect(frames.pending()).toBe(1);
    t.tutorial.findSelf();
    expect(t.$('.practice-task-label').textContent).toBe('Done');
    // The card stays as it was: there is no second "found yourself" card.
    expect(t.$('.practice-body').textContent).toContain('Only you can see them.');
    expect(t.$('.practice-body').textContent).not.toContain('That is you');
    expect((t.$('[data-practice-next]') as HTMLButtonElement).disabled).toBe(false);
    t.$('[data-practice-close]').click();
    expect(t.calls.close).toBe(1);
    expect(frames.pending()).toBe(0);
    expect(t.tutorial.isOpen).toBe(false);
  });

  it('Skip leaves the screen alone, marks the tutorial seen once and restores focus', () => {
    const { storage, writes } = countingStorage();
    const h = mountHud({ storage });
    const help = h.$('#landing-help');
    help.focus();
    help.click();
    expect(h.app.tutorial.isOpen).toBe(false);
    h.click('[data-practice-decline]');
    expect(h.app.currentScreen()).toBe('landing');
    expect(h.$('#tutorial').hidden).toBe(true);
    expect(h.doc.activeElement).toBe(help);
    expect(storage.getItem(TUTORIAL_SEEN_KEY)).toBe('12');
    help.click();
    h.key('Escape', {}, h.$('[data-practice-start]'));
    h.$('.practice-welcome').dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(h.$('#tutorial').hidden).toBe(true);
    expect(writes()).toBe(1);
  });

  it('close(false) marks nothing', () => {
    stubFrames();
    const t = bareTutorial();
    t.tutorial.open();
    t.tutorial.close(false);
    t.tutorial.open();
    t.$('[data-practice-start]').click();
    t.tutorial.close(false);
    expect(t.storage.getItem(TUTORIAL_SEEN_KEY)).toBeNull();
    expect(t.calls.close).toBe(1);
  });

  it('plays the whole practice game on the real game screen without sending anything', () => {
    const frames = stubFrames();
    const h = mountHud();
    h.click('#landing-help');
    h.click('[data-practice-start]');
    expect(h.app.currentScreen()).toBe('game');
    expect(h.$('#game').classList.contains('practice-mode')).toBe(true);
    expect(h.$('#room').textContent).toBe('PRACTICE');
    expect(h.$('#identity').hidden).toBe(true);
    expect(h.$('#role-card').textContent).toContain('Cedar');
    playBasics(h);
    expect(h.storage.getItem(TUTORIAL_SEEN_KEY)).toBe('12');
    expect(h.$('[data-practice-next]').hidden).toBe(true);
    expect([...h.doc.querySelectorAll('[data-lesson]')].map((b) => b.textContent)).toEqual([
      expect.stringContaining('Guardian'),
      expect.stringContaining('Infiltrator Mastermind'),
    ]);

    h.click('[data-lesson="guardian"]');
    expect(h.$('.practice-counter').textContent).toBe('Optional lesson');
    h.click('#action button[data-aim="3"]');
    h.click('#action button[data-order]');
    next(h);
    expect(stepOf(h)).toBe('guardian_run');
    expect([...h.$('#action').querySelectorAll('button')].every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    runTurn(frames);
    expect(stepOf(h)).toBe('guardian_result');
    expect(h.$('#narration').textContent).toBe('Lights on. Nobody was erased: the Guardian protected Dune.');
    next(h);

    h.click('[data-lesson="infiltrator"]');
    h.click('#action button[data-aim="5"]');
    h.click('#action button[data-order]');
    next(h);
    runTurn(frames);
    expect(h.$('#narration').textContent).toBe('Lights on. Fern was erased. Their role stays hidden.');
    next(h);
    expect(h.$('[data-lesson="guardian"] .practice-choice-note').textContent).toBe('✓ Practised · try again');
    // Started from the main menu, so the ending opens a real game.
    expect(h.$('.practice-launch-title').textContent).toBe('Ready for a real game?');
    expect(h.$('[data-launch="create"]').classList.contains('primary')).toBe(true);
    expect(h.$('[data-finish]').classList.contains('quiet')).toBe(true);
    h.click('[data-launch="create"]');
    expect(h.app.tutorial.isOpen).toBe(false);
    expect(h.app.currentScreen()).toBe('landing');
    expect(h.$('#game').classList.contains('practice-mode')).toBe(false);
    // "Create a table" goes through the mode cards like New game (build/18 section 3.3).
    expect((h.$('#mode-dialog') as HTMLDialogElement).open).toBe(true);
    expect((h.$('#entry-dialog') as HTMLDialogElement).open).toBe(false);
    expect(h.doc.activeElement?.getAttribute('data-mode')).toBe('ai');
    expect(h.net.sent).toEqual([]);
  });

  it('the welcome dialog closes from its X in the corner, and practice still starts when reopened (playtest 2026-11-18)', () => {
    stubFrames();
    const h = mountHud();
    h.app.tutorial.open();
    const dialog = h.$('.practice-welcome') as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    expect(h.$('.practice-welcome-x').getAttribute('aria-label')).toBe('Close');
    h.click('.practice-welcome-x');
    expect(dialog.open).toBe(false);
    expect(h.app.tutorial.isOpen).toBe(false);
    h.app.tutorial.open();
    expect(dialog.open).toBe(true);
    h.click('[data-practice-start]');
    expect(stepOf(h)).toBe('briefing');
  });

  it('step 8 needs Send even with auto-send ticked, and Back returns to it ready to send again (playtest 2026-11-18)', () => {
    stubFrames();
    const h = mountHud();
    startPractice(h);
    expect(h.$('[data-practice-back]').hidden).toBe(true);
    passBriefing(h);
    expect(h.$('[data-practice-back]').hidden).toBe(false);
    h.click('#identity-find');
    next(h);
    next(h);
    next(h);
    expect(stepOf(h)).toBe('reactions');
    h.click('#action [data-g="thumbs_up"]');
    next(h);
    expect(stepOf(h)).toBe('compose');
    expect(h.$('.practice-counter').textContent).toBe('6 / 18');
    // Auto-send does not count here: Continue waits for Send, and Send stays live.
    h.click('#auto-send');
    h.type('my alarm clock');
    h.clock.advance(1_000);
    expect((h.$('[data-practice-next]') as HTMLButtonElement).disabled).toBe(true);
    expect((h.$('#send') as HTMLButtonElement).disabled).toBe(false);
    next(h);
    expect(stepOf(h)).toBe('compose');
    h.click('#send');
    expect(h.$('#send').textContent).toBe('Sent');
    next(h);
    expect(stepOf(h)).toBe('message_result');
    // Back: the answer card as it opened, so the answer has to be typed and sent again.
    h.click('[data-practice-back]');
    expect(stepOf(h)).toBe('compose');
    expect((h.$('[data-practice-next]') as HTMLButtonElement).disabled).toBe(true);
    h.type('my alarm clock');
    expect((h.$('#send') as HTMLButtonElement).disabled).toBe(false);
    h.click('#send');
    next(h);
    expect(stepOf(h)).toBe('message_result');
    expect(h.net.sent).toEqual([]);
  });

  it('Back after the verdict stands the voted-out player up again', () => {
    stubFrames();
    const h = mountHud();
    startPractice(h);
    playBasics(h);
    // From the lessons card back to the verdict, then before it.
    h.click('[data-practice-back]');
    h.click('[data-practice-back]');
    expect(stepOf(h)).toBe('verdict');
    expect(h.app.snapshot().pub?.players.find((p) => p.seat === 1)?.alive).toBe(false);
    h.click('[data-practice-back]');
    expect(stepOf(h)).toBe('vote_self');
    expect(h.app.snapshot().pub?.players.find((p) => p.seat === 1)?.alive).toBe(true);
    next(h);
    expect(stepOf(h)).toBe('verdict');
  });

  it('Hide puts the guide away so the table can be used, and Show guide brings it back', () => {
    const frames = stubFrames();
    const h = mountHud();
    startPractice(h);
    passBriefing(h);
    h.click('[data-practice-min]');
    expect(h.$('.practice-card').hidden).toBe(true);
    expect(h.$('.practice-spotlight').hidden).toBe(true);
    expect(h.$('.practice-restore').hidden).toBe(false);
    expect(h.$('.practice-restore').textContent).toContain('2 / 18');
    // The table still takes the step's action with the guide hidden.
    h.click('#identity-find');
    h.click('[data-practice-restore]');
    expect(h.$('.practice-card').hidden).toBe(false);
    expect(h.$('.practice-restore').hidden).toBe(true);
    expect((h.$('[data-practice-next]') as HTMLButtonElement).disabled).toBe(false);
    // A new card always shows: hidden during a running blackout, the guide comes back when the lights come on.
    next(h);
    next(h);
    expect(stepOf(h)).toBe('speaker');
    expect(h.$('.practice-clock').textContent).toContain('Game paused');
    h.app.tutorial.close(false);
    // Progress is saved, so the welcome dialog offers the chapter chips.
    h.app.tutorial.open();
    h.click('[data-jump="lessons"]');
    expect(stepOf(h)).toBe('lessons');
    h.click('[data-lesson="guardian"]');
    h.click('#action button[data-aim="3"]');
    h.click('#action button[data-order]');
    next(h);
    expect(stepOf(h)).toBe('guardian_run');
    expect(h.$('.practice-clock').textContent).toContain('Game running');
    h.click('[data-practice-min]');
    expect(h.$('.practice-card').hidden).toBe(true);
    runTurn(frames);
    expect(stepOf(h)).toBe('guardian_result');
    expect(h.$('.practice-card').hidden).toBe(false);
    expect(h.$('.practice-restore').hidden).toBe(true);
  });

  it('the speaker card names the colours of the look on screen and reads that look’s clip (playtest 2026-12-01)', () => {
    const frames = stubFrames();
    const storage = new MemoryStorage();
    storage.setItem(TUTORIAL_PROGRESS_KEY, JSON.stringify({ step: 'speaker', completed: [] }));
    document.body.innerHTML = '<div id="tutorial" hidden></div>';
    let theme: UiTheme = 'crimson';
    const said: string[] = [];
    const voice: TutorialVoicePlayer = {
      enabled: true,
      rate: 1,
      say: (clip, text) => said.push(`${clip}|${text}`),
      stop: () => undefined,
      toggle: () => true,
      cycleRate: () => 1,
      position: () => null,
      cueAt: () => null,
    };
    const tutorial = new Tutorial(document.getElementById('tutorial') as HTMLElement, new SafeStorage(storage), {
      onStart: () => undefined,
      onState: () => undefined,
      onClose: () => undefined,
      onGesture: () => undefined,
      onNarration: () => undefined,
      liveTable: () => false,
      rectOf: () => null,
      voice,
      theme: () => theme,
    });
    const $ = (selector: string): HTMLElement => document.querySelector(selector) as HTMLElement;
    tutorial.open();
    $('[data-practice-start]').click();
    expect(tutorial.step).toBe('icebreaker');
    expect(said.at(-1)?.startsWith('icebreaker|')).toBe(true);
    $('[data-practice-next]').click();
    expect(tutorial.step).toBe('speaker');
    expect($('.practice-body').textContent).toContain('Ash: red name tag, gold ring, typing dots.');
    expect(said.at(-1)).toBe(`speaker@crimson|${spokenText(lessonHtml('speaker', 'crimson'))}`);
    // Another look while the card is open: the next frame rewrites the card and reads that look's clip.
    theme = 'phosphor';
    frames.step(16);
    expect($('.practice-body').textContent).toContain('Ash: green name tag, gold ring, typing dots.');
    expect(said.at(-1)).toBe(`speaker@phosphor|${spokenText(lessonHtml('speaker', 'phosphor'))}`);
    const count = said.length;
    frames.step(16);
    expect(said).toHaveLength(count);
    theme = 'lamplight';
    frames.step(16);
    expect($('.practice-body').textContent).toContain('Ash: gold name tag, gold ring, typing dots.');
    expect(said.at(-1)?.startsWith('speaker@lamplight|')).toBe(true);
    // Cards without colour words keep one clip for every look.
    theme = 'crimson';
    $('[data-practice-next]').click();
    expect(tutorial.step).toBe('reactions');
    expect(said.at(-1)?.startsWith('reactions|')).toBe(true);
    tutorial.close(false);
  });

  it('keeps a live table running behind practice and returns to its latest state', () => {
    stubFrames();
    const h = mountHud();
    const table = aiTable('day_discussion', { turn: turnFor(2), upcomingSpeakers: [1] });
    inGame(h, table);
    startPractice(h);
    expect(h.$('.practice-live').hidden).toBe(false);
    expect(h.$('#room').textContent).toBe('PRACTICE');
    const later = aiTable('day_accuse');
    h.state(later, humanAt(later, 1), HUD_START_MS);
    h.receive({ t: 'narration', text: 'The discussion is over.', kind: 'phase' });
    expect(h.$('#room').textContent).toBe('PRACTICE');
    passBriefing(h);
    h.click('#role-card .find-me');
    next(h);
    next(h);
    expect(h.net.sent).toEqual([]);
    h.click('[data-practice-close]');
    expect(h.app.currentScreen()).toBe('game');
    expect(h.$('#room').textContent).toBe('QMTR');
    expect(h.app.snapshot().pub?.phase).toBe('day_accuse');
    expect(h.$('#narration').textContent).toBe('The discussion is over.');
    expect(h.$('#narration').hidden).toBe(false);
  });
});

describe('practice progress, resume and chapter jumps', () => {
  const save = (storage: MemoryStorage, value: unknown): void => storage.setItem(TUTORIAL_PROGRESS_KEY, JSON.stringify(value));

  it('reads saved progress defensively', () => {
    const storage = new MemoryStorage();
    const safe = new SafeStorage(storage);
    expect(readTutorialProgress(safe)).toBeNull();
    storage.setItem(TUTORIAL_PROGRESS_KEY, '{not json');
    expect(readTutorialProgress(safe)).toBeNull();
    save(storage, { step: 'guardian', completed: [] });
    expect(readTutorialProgress(safe)).toBeNull();
    save(storage, { step: 'vote', completed: ['infiltrator', 'bogus', 3, 'guardian'] });
    expect(readTutorialProgress(safe)).toEqual({ step: 'vote', completed: ['guardian', 'infiltrator'] });
    save(storage, { step: 'vote' });
    expect(readTutorialProgress(safe)).toEqual({ step: 'vote', completed: [] });
    expect(readTutorialProgress(new SafeStorage(new MemoryStorage(true)))).toBeNull();
  });

  it('progress saved on a card earlier versions had resumes at the card that teaches it now', () => {
    const storage = new MemoryStorage();
    const safe = new SafeStorage(storage);
    const retired: [string, string][] = [
      ['bot_message', 'speaker'],
      ['thumbs_up', 'reactions'],
      ['thumbs_down', 'reactions'],
      ['compose_options', 'compose'],
      ['bot_defence', 'defence_intro'],
      ['defence_result', 'defence'],
    ];
    for (const [old, now] of retired) {
      save(storage, { step: old, completed: ['guardian'] });
      expect(readTutorialProgress(safe), old).toEqual({ step: now, completed: ['guardian'] });
    }
    save(storage, { step: 'bot_message', completed: [] });
    expect(resumePoint(readTutorialProgress(safe))).toEqual({ step: 'icebreaker', chapter: 'The ice breaker' });
    save(storage, { step: 'bot_defence', completed: [] });
    expect(resumePoint(readTutorialProgress(safe))).toEqual({ step: 'accuse', chapter: 'The trial' });
    // A clip name was never a step, and inherited keys are not steps either.
    for (const step of ['environment_found', 'toString', '__proto__']) {
      save(storage, { step, completed: [] });
      expect(readTutorialProgress(safe), step).toBeNull();
    }
  });

  it('resumes at the start of the saved chapter, never before the ice breaker or at the lessons card', () => {
    expect(resumePoint(null)).toBeNull();
    expect(resumePoint({ step: 'environment', completed: [] })).toBeNull();
    expect(resumePoint({ step: 'icebreaker', completed: [] })).toEqual({ step: 'icebreaker', chapter: 'The ice breaker' });
    expect(resumePoint({ step: 'speaker', completed: [] })).toEqual({ step: 'icebreaker', chapter: 'The ice breaker' });
    expect(resumePoint({ step: 'message_result', completed: [] })).toEqual({ step: 'reactions', chapter: 'React and speak' });
    expect(resumePoint({ step: 'defence', completed: [] })).toEqual({ step: 'accuse', chapter: 'The trial' });
    expect(resumePoint({ step: 'outcomes', completed: [] })).toEqual({ step: 'vote', chapter: 'The verdict' });
    expect(resumePoint({ step: 'lessons', completed: [] })).toBeNull();
    expect(JUMPS.map((j) => j.step)).toEqual(['briefing', 'icebreaker', 'reactions', 'accuse', 'vote', 'lessons']);
  });

  it('a first visit offers only Start guided practice and Skip for now', () => {
    stubFrames();
    const t = bareTutorial();
    t.tutorial.open();
    expect(t.$('[data-practice-start]').textContent).toBe('Start guided practice');
    expect(t.$('[data-practice-restart]').hidden).toBe(true);
    expect(t.$('.practice-jump').hidden).toBe(true);
    expect(t.$('.practice-expectation').textContent).toBe('About 9 minutes. Leave whenever you like; next time you can pick up where you left off.');
  });

  it('Continue resumes the saved chapter; Start from the beginning starts at card 1 and keeps progress', () => {
    stubFrames();
    const storage = new MemoryStorage();
    save(storage, { step: 'defence', completed: ['guardian'] });
    const t = bareTutorial(storage);
    t.tutorial.open();
    expect(t.$('[data-practice-start]').textContent).toBe('Continue: The trial');
    expect(t.$('[data-practice-restart]').hidden).toBe(false);
    const actions = [...t.$('.practice-welcome-actions').querySelectorAll('button')].map((b) => b.textContent);
    expect(actions).toEqual(['Continue: The trial', 'Start from the beginning', 'Skip for now']);
    expect(t.$('.practice-jump').hidden).toBe(false);
    expect([...t.$('.practice-jump').querySelectorAll('button[data-jump]')].map((b) => b.textContent)).toEqual([
      'The room',
      'The ice breaker',
      'React and speak',
      'The trial',
      'The verdict',
      'Blackout roles',
    ]);
    t.$('[data-practice-start]').click();
    expect(t.$('#tutorial').dataset.step).toBe('accuse');
    expect(t.$('.practice-counter').textContent).toBe('8 / 18');
    t.tutorial.close(false);

    t.tutorial.open();
    t.$('[data-practice-restart]').click();
    expect(t.$('#tutorial').dataset.step).toBe('briefing');
    t.$('[data-practice-next]').click();
    expect(t.$('#tutorial').dataset.step).toBe('environment');
    expect(readTutorialProgress(new SafeStorage(storage))).toEqual({ step: 'defence', completed: ['guardian'] });
  });

  it('a chapter chip starts at its step with the finished lessons restored, and progress is saved as you go', () => {
    stubFrames();
    const storage = new MemoryStorage();
    save(storage, { step: 'environment', completed: ['infiltrator'] });
    const t = bareTutorial(storage);
    t.tutorial.open();
    expect(t.$('[data-practice-start]').textContent).toBe('Start guided practice');
    expect(t.$('[data-practice-restart]').hidden).toBe(true);
    t.$('[data-jump="lessons"]').click();
    expect(t.$('#tutorial').dataset.step).toBe('lessons');
    expect(t.$('[data-lesson="infiltrator"] .practice-choice-note').textContent).toBe('✓ Practised · try again');
    expect(t.$('[data-lesson="guardian"] .practice-choice-note').textContent).toBe('Choose a player and prevent an erase');
    expect(readTutorialProgress(new SafeStorage(storage))).toEqual({ step: 'lessons', completed: ['infiltrator'] });
    t.tutorial.close(false);

    t.tutorial.open();
    t.$('[data-jump="vote"]').click();
    expect(t.$('#tutorial').dataset.step).toBe('vote');
    // The furthest step stays the lessons card.
    expect(readTutorialProgress(new SafeStorage(storage))?.step).toBe('lessons');
  });
});

describe('HUD in practice mode', () => {
  it('stops the live coach and restores auto-send', () => {
    stubFrames();
    const h = mountHud();
    const table = aiTable('day_discussion', { turn: turnFor(2), upcomingSpeakers: [1] });
    inGame(h, table);
    expect(h.$('#coach').hidden).toBe(false);
    h.click('#auto-send');
    expect(h.app.prefs.get().autoSend).toBe(true);
    startPractice(h);
    expect(h.$('#coach').hidden).toBe(true);
    const box = h.$('#auto-send') as HTMLInputElement;
    expect(box.checked).toBe(false);
    box.click();
    expect(box.checked).toBe(true);
    expect(h.app.prefs.get().autoSend).toBe(true);
    box.click();
    expect(h.app.prefs.get().autoSend).toBe(true);
    h.click('[data-practice-close]');
    expect((h.$('#auto-send') as HTMLInputElement).checked).toBe(true);
  });

  it('shows the status-report block only outside practice', () => {
    const table = aiTable('day_discussion', { dayNumber: 2 });
    const pub = projectPublicState(
      { ...table, config: { ...table.config, statusReports: true }, latestStatusReport: { day: 2, hunters: 3, infiltrators: 1 } },
      FIXTURE_CLOCK_MS,
    );
    const priv = projectPrivateState(table, humanAt(table, 1));
    expect(roleCardHtml(pub, priv)).toContain('<h4>Status report</h4>');
    expect(roleCardHtml(pub, priv, true)).not.toContain('Status report');
  });

  it('reads "Paused" on the clock while Ash is on the speaker card, and Continue goes straight to Ash’s answer', () => {
    const frames = stubFrames();
    const h = mountHud();
    startPractice(h);
    passBriefing(h);
    h.click('#role-card .find-me');
    next(h);
    next(h);
    expect(stepOf(h)).toBe('speaker');
    expect(h.$('.practice-counter').textContent).toBe('4 / 18');
    expect(h.$('#practice-title').textContent).toBe('Who is talking?');
    expect(h.$('[data-practice-next]').textContent).toBe('See Ash’s answer');
    expect(h.$('#timer').textContent).toBe('Paused');
    expect(h.$('#turn-clock').textContent).toBe('Paused');
    expect(h.$('#timer').classList.contains('urgent')).toBe(false);
    // Nothing runs under the card: time passing changes nothing.
    frames.step(16);
    frames.step(20_000);
    h.app.frame();
    expect(stepOf(h)).toBe('speaker');
    expect(h.$('#timer').textContent).toBe('Paused');
    expect(h.$('.practice-clock').textContent).toBe('Game paused · continue when you’re ready');
    expect(h.maybe('[data-practice-pause]')).toBeNull();
    expect(h.maybe('.practice-paused')).toBeNull();
    next(h);
    expect(stepOf(h)).toBe('reactions');
    expect(h.$('.practice-counter').textContent).toBe('5 / 18');
    expect(h.app.snapshot().pub?.lastReveal?.seat).toBe(0);
    expect(h.$('#timer').textContent).toBe('Paused');
    // Back shows the speaker card again, before Ash's answer.
    h.click('[data-practice-back]');
    expect(stepOf(h)).toBe('speaker');
    expect(h.app.snapshot().pub?.lastReveal).toBeNull();
  });

  it('practice narration has no timer, while live narration hides after 8000 ms', async () => {
    const live = mountHud();
    inGame(live, aiTable('lights_on', { dayNumber: 1 }));
    live.receive({ t: 'narration', text: 'Lights on.', kind: 'lights_on' });
    await live.advance(7_999);
    expect(live.$('#narration').hidden).toBe(false);
    await live.advance(1);
    expect(live.$('#narration').hidden).toBe(true);

    const frames = stubFrames();
    const h = mountHud();
    startPractice(h);
    playBasics(h);
    h.click('[data-lesson="guardian"]');
    h.click('#action button[data-aim="3"]');
    h.click('#action button[data-order]');
    next(h);
    runTurn(frames);
    expect(h.$('#narration').hidden).toBe(false);
    await h.advance(60_000);
    expect(h.$('#narration').hidden).toBe(false);
  });

  it('entering practice collapses the role card, and leaving removes collapsed', () => {
    stubFrames();
    const h = mountHud();
    inGame(h, aiTable('day_discussion', { turn: turnFor(2), upcomingSpeakers: [1] }));
    expect(h.$('#role-card').classList.contains('collapsed')).toBe(false);
    startPractice(h);
    expect(h.$('#role-card').classList.contains('collapsed')).toBe(true);
    h.click('[data-practice-close]');
    expect(h.$('#role-card').classList.contains('collapsed')).toBe(false);
  });

  it('dealPracticeCard shows Show me at the table, Got it and Cedar, with no Main menu, and does nothing outside practice', () => {
    stubFrames();
    const h = mountHud();
    inGame(h, aiTable('day_discussion', { turn: turnFor(2), upcomingSpeakers: [1] }));
    hudOf(h).dealPracticeCard();
    expect(h.$('#identity').hidden).toBe(true);
    startPractice(h);
    // The briefing comes first; the deal waits for the next card.
    expect(h.$('#identity').hidden).toBe(true);
    hudOf(h).dealPracticeCard();
    expect(h.$('#identity').hidden).toBe(false);
    expect(h.$('#identity-find').textContent).toBe('Show me at the table');
    expect(h.maybe('#identity-ok')).not.toBeNull();
    expect(h.maybe('#identity-menu')).toBeNull();
    expect(h.$('#identity').textContent).toContain('Cedar');
  });

  it('hiding the dealt card in practice collapses the role card, starts no coach tour, and the task moves to the chip', () => {
    const frames = stubFrames();
    const h = mountHud();
    startPractice(h);
    passBriefing(h);
    expect(h.$('#identity').hidden).toBe(false);
    expect(h.$('.practice-task-text').textContent).toBe('Click Show me at the table.');
    h.click('#identity-ok');
    expect(h.$('#identity').hidden).toBe(true);
    expect(h.$('#role-card').classList.contains('collapsed')).toBe(true);
    expect(h.$('#coach').hidden).toBe(true);
    // Got it changes no state; the next frame updates the task.
    frames.step(16);
    expect(h.$('.practice-task-text').textContent).toBe('Hover your role card in the top left, then click Find me.');

    // Show my card deals it again, and Got it collapses the opened card once more.
    h.click('#role-card .role-chip');
    expect(h.$('#role-card').classList.contains('collapsed')).toBe(false);
    h.click('#role-card button.show-card');
    expect(h.$('#identity').hidden).toBe(false);
    h.click('#identity-ok');
    expect(h.$('#role-card').classList.contains('collapsed')).toBe(true);
    expect(h.$('#coach').hidden).toBe(true);

    // A deal still showing goes away when the day starts.
    h.click('#role-card button.show-card');
    h.click('#role-card .find-me');
    expect(h.$('#identity').hidden).toBe(false);
    next(h);
    expect(stepOf(h)).toBe('icebreaker');
    expect(h.$('#identity').hidden).toBe(true);
  });
});
