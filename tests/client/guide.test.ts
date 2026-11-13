// @vitest-environment happy-dom
// 04-client-hud: in-game guide, tutorial, and the "Watch a round" replay (build/07 sections 8 to 10).
import { describe, expect, it } from 'vitest';
import { Coach, COACH_OFF_KEY, resetCoachMarks, type Tour } from '../../src/client/coach.js';
import {
  REPLAY_BEATS,
  REPLAY_MESSAGES,
  REPLAY_PHASES,
  REPLAY_SEATS,
  accusationThreshold,
  durationText,
  majorityOf,
  totalDurationMs,
} from '../../src/client/mechanics.js';
import { SafeStorage } from '../../src/client/platform.js';
import { TourGuide } from '../../src/client/tours.js';
import { EXAMPLE_COUNT, EXAMPLE_MESSAGE, TUTORIAL_PAGES } from '../../src/client/tutorial.js';
import { projectPrivateState, projectPublicState } from '../../src/server/projection.js';
import { DEFAULT_CONFIG, cleanMessage, type TableSnapshot } from '../../src/shared/protocol.js';
import { MemoryStorage, aiTable, humanAt, mountHud, turnFor, FIXTURE_CLOCK_MS } from '../helpers/hud.js';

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

  it('there is a tour for the status vote and none for an eliminated player', () => {
    const vote = aiTable('day_status_vote', {}, { eliminated: [{ seat: 4, by: 'blackout' }] });
    const alive = guide(vote, 3);
    expect(alive.g.phaseTour(alive.pub, alive.priv)?.id).toBe('day-status-vote');
    const out = guide(vote, 4);
    out.g.phaseChanged(out.pub, out.priv);
    expect(out.c.runningId()).toBeNull();
  });
});

describe('tutorial', () => {
  it('opens only on request, at page 1, with 16 pages, and returns focus to the opener', () => {
    const h = mountHud();
    expect(h.$('#tutorial').hidden).toBe(true);
    const help = h.$('#landing-help');
    help.focus();
    help.click();
    expect(h.$('#tutorial').hidden).toBe(false);
    expect(h.$('.tut-counter').textContent).toBe(`1 / ${TUTORIAL_PAGES.length}`);
    expect(TUTORIAL_PAGES).toHaveLength(16);
    h.key('ArrowRight', {}, h.$('.tut-next'));
    expect(h.$('.tut-counter').textContent).toBe('2 / 16');
    h.key('Escape', {}, h.$('.tut-next'));
    expect(h.$('#tutorial').hidden).toBe(true);
    expect(h.doc.activeElement).toBe(help);
    help.click();
    expect(h.$('.tut-counter').textContent).toBe('1 / 16');
  });

  it('takes numbers from the shared defaults and the shared cleaner', () => {
    const setup = TUTORIAL_PAGES[2]?.html ?? '';
    expect(setup).toContain(`${DEFAULT_CONFIG.turnSeconds} seconds per speaking turn`);
    expect(setup).toContain(`messages up to ${DEFAULT_CONFIG.maxMessageChars} characters`);
    expect(EXAMPLE_COUNT).toBe(Array.from(cleanMessage(EXAMPLE_MESSAGE, DEFAULT_CONFIG.maxMessageChars)).length);
    expect(TUTORIAL_PAGES[8]?.html).toContain(`${EXAMPLE_COUNT}/${DEFAULT_CONFIG.maxMessageChars}`);
    expect(TUTORIAL_PAGES.map((p) => p.html).join(' ')).toContain('Status vote');
  });

  it('the guide reset on the last page clears marks, including the off switch', () => {
    const h = mountHud();
    h.storage.setItem('aah.coach.day-accuse', '1');
    h.storage.setItem(COACH_OFF_KEY, '1');
    h.app.tutorial.open();
    h.app.tutorial.go(15);
    expect(h.$('#tut-coach-state').textContent).toBe('turned off.');
    h.click('#tut-coach-reset');
    expect(h.storage.getItem('aah.coach.day-accuse')).toBeNull();
    expect(h.storage.getItem(COACH_OFF_KEY)).toBeNull();
    expect(h.$('#tut-coach-state').textContent).toBe('reset. Every phase will be explained again next game.');
  });
});

describe('Watch a round', () => {
  it('derives duration and the phase strip from the beat data and includes the status vote', () => {
    expect(totalDurationMs()).toBe(REPLAY_BEATS.reduce((s, b) => s + b.ms, 0));
    expect(totalDurationMs()).toBeGreaterThan(100_000);
    expect(totalDurationMs()).toBeLessThan(140_000);
    expect(durationText()).toBe(`${Math.floor(totalDurationMs() / 60_000)} min ${String(Math.round(totalDurationMs() / 1000) % 60).padStart(2, '0')} s`);
    for (const phase of REPLAY_PHASES) expect(REPLAY_BEATS.some((b) => b.phase === phase)).toBe(true);
    expect(REPLAY_BEATS).toHaveLength(17);
  });

  it('tallies follow the real thresholds: a 3-of-5 status vote passes, 3 of 4 accusers is a trial, 2 of 4 is not', () => {
    expect(majorityOf(5)).toBe(3);
    expect(accusationThreshold(5)).toBe(3);
    const accuse = REPLAY_BEATS.find((b) => b.phase === 'Accuse');
    expect(accuse?.caption).toContain('3 of the other 4 accuse Birch; 2 of 4 accuse Cedar. 3 are needed, so only Birch stands trial.');
    const status = REPLAY_BEATS.find((b) => b.phase === 'Status vote');
    expect(status?.caption).toContain('3 Hunters and 2 Infiltrators');
    const composer = REPLAY_BEATS[11];
    expect(composer?.panel).toContain(`${Array.from(cleanMessage(REPLAY_MESSAGES.draft, DEFAULT_CONFIG.maxMessageChars)).length}/`);
  });

  it('the player view never shows a role; private facts appear only in labelled cutaways and the game-over beat', () => {
    const roleWords = ['Examiner', 'Guardian', 'Mastermind', 'Infiltrator', 'Hunter'];
    for (const beat of REPLAY_BEATS) {
      if (beat.view !== 'player') expect(beat.viewLabel ?? '').not.toBe('');
      if (beat.view === 'player') {
        // The replica panels are public UI state: team totals may appear, no seat's role does.
        for (const word of roleWords) expect(beat.panel).not.toMatch(new RegExp(`\\b${word}\\b`));
        for (const seat of REPLAY_SEATS) expect(beat.caption).not.toMatch(new RegExp(`${seat} is (the|an?) `));
      }
    }
    expect(REPLAY_BEATS.at(-1)?.view).toBe('gameover');
    const h = mountHud();
    h.app.mechanics.open();
    for (let i = 0; i < REPLAY_BEATS.length - 1; i += 1) {
      const tags = [...h.$('#mechanics').querySelectorAll('.tag')].map((t) => t.textContent ?? '');
      for (const tag of tags) for (const word of ['Examiner', 'Guardian', 'Infiltrator', 'Hunter']) expect(tag).not.toContain(word);
      h.key('ArrowRight', {}, h.$('.mech-next'));
    }
    const final = [...h.$('#mechanics').querySelectorAll('.tag')].map((t) => t.textContent ?? '');
    expect(final.some((t) => t.includes('Examiner'))).toBe(true);
    expect(final).toHaveLength(REPLAY_SEATS.length);
  });

  it('captures its keys, autoplays to the end, and closing returns to the same tutorial page', async () => {
    const h = mountHud();
    h.app.tutorial.open();
    h.app.tutorial.go(15);
    h.click('#tut-watch');
    expect(h.app.mechanics.isOpen()).toBe(true);
    h.key('ArrowRight', {}, h.$('.mech-next'));
    expect(h.app.mechanics.beatIndex()).toBe(1);
    expect(h.app.tutorial.currentPage()).toBe(15);
    h.key(' ', {}, h.$('.mech-next'));
    expect(h.app.mechanics.isPlaying()).toBe(false);
    h.key(' ', {}, h.$('.mech-next'));
    await h.advance(totalDurationMs());
    expect(h.app.mechanics.beatIndex()).toBe(REPLAY_BEATS.length - 1);
    expect(h.app.mechanics.isPlaying()).toBe(false);
    h.key('Escape', {}, h.$('.mech-next'));
    expect(h.app.mechanics.isOpen()).toBe(false);
    expect(h.app.tutorial.isOpen()).toBe(true);
    expect(h.app.tutorial.currentPage()).toBe(15);
  });
});
