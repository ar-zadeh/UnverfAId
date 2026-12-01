// @vitest-environment happy-dom
// 04-client-hud: App wiring over valid snapshots (build/07 sections 3, 6; build/10 "Browser and HUD").
import { describe, expect, it, vi } from 'vitest';
import { REPLACED_TEXT } from '../../src/client/app.js';
import type { GameAudio } from '../../src/client/audio.js';
import { projectPublicState } from '../../src/server/projection.js';
import type { ServerMessage, TableSnapshot } from '../../src/shared/protocol.js';
import { ALICE_ID, aiTable, humanAt, lobbyMessage, mountHud, turnFor, HUD_START_MS, type HudHarness } from '../helpers/hud.js';

function audioSpy(): { audio: GameAudio; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    audio: {
      unlock: () => undefined,
      click: () => calls.push('click'),
      gunshot: () => calls.push('gunshot'),
      electrocution: () => calls.push('electrocution'),
      hatch: (voice) => calls.push(`hatch:${voice}`),
      stopFallSounds: () => calls.push('stop'),
      setLandingActive: () => undefined,
      setVisible: () => undefined,
      duck: () => undefined,
      testSound: () => Promise.resolve('unavailable'),
      dispose: () => undefined,
    },
  };
}

function inGame(h: HudHarness, table: TableSnapshot, seat = 1): void {
  h.receive({ t: 'welcome', playerId: humanAt(table, seat), roomCode: 'QMTR', reconnectToken: 'tok' });
  h.receive(lobbyMessage({ phase: 'day_discussion' }));
  h.state(table, humanAt(table, seat), HUD_START_MS);
}

describe('screens and lobby messages', () => {
  it('cancels badge and Find-me timers in the DOM fallback when the game view resets', () => {
    const h = mountHud();
    const table = aiTable('day_discussion');
    inGame(h, table);
    const view = h.app.sceneView()!;
    const before = h.clock.pendingCount();
    view.showBadge(1, '2 votes', 9_000);
    expect(view.focusSelf(6_000)).toBe(true);
    expect(h.clock.pendingCount()).toBe(before + 2);
    h.app.resetGameView();
    expect(h.clock.pendingCount()).toBe(0);
  });

  it('focuses the game-over actions and traps Tab until the lobby replaces the overlay', () => {
    const h = mountHud();
    const table = aiTable('game_over');
    inGame(h, table);
    expect(document.activeElement?.id).toBe('again');
    const first = h.$('#again');
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    expect(document.activeElement?.id).toBe('gameover-main-menu');
    h.receive(lobbyMessage({ phase: 'lobby' }));
    expect(h.$('#gameover').hidden).toBe(true);
    expect(h.$('#topbar').inert).toBe(false);
    h.app.locked();
  });
  it('clears the practice welcome, toasts, and entry dialogs when an account is locked', () => {
    const h = mountHud();
    const table = aiTable('day_discussion', { turn: turnFor(2), upcomingSpeakers: [1] });
    inGame(h, table);
    h.receive({ t: 'notice', level: 'warn', text: 'Private examiner result' });
    h.app.tutorial.open();
    h.app.menu.openEntry('join');
    h.app.locked();
    expect(h.app.tutorial.isOpen).toBe(false);
    expect(h.$('#tutorial').hidden).toBe(true);
    expect(h.$('#toasts').textContent).toBe('');
    expect((h.$('#entry-dialog') as HTMLDialogElement).open).toBe(false);
    expect(h.app.snapshot().pub).toBeNull();
  });

  it('traps identity-card focus and leaves the keyboard on visible controls when it closes', () => {
    const h = mountHud();
    const table = aiTable('intro');
    inGame(h, table);
    const last = h.$('#identity-menu');
    last.focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    last.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe('identity-find');
    h.click('#identity-ok');
    expect(document.activeElement?.closest('[hidden]')).toBeNull();
    h.app.locked();
  });
  it('only an explicit lobby phase resets a running game; a lobby packet without a phase is refused', () => {
    const h = mountHud();
    const table = aiTable('day_discussion', { turn: turnFor(2), upcomingSpeakers: [1] });
    inGame(h, table);
    expect(h.app.currentScreen()).toBe('game');
    const { phase: _omit, ...withoutPhase } = lobbyMessage();
    h.receive(withoutPhase as ServerMessage);
    expect(h.app.currentScreen()).toBe('game');
    // Membership changes during play refresh the hidden lobby but keep the game.
    h.receive(lobbyMessage({ phase: 'day_discussion', players: lobbyMessage().players.slice(0, 2) }));
    expect(h.app.currentScreen()).toBe('game');
    h.receive(lobbyMessage({ phase: 'lobby' }));
    expect(h.app.currentScreen()).toBe('lobby');
    expect(h.app.snapshot().pub).toBeNull();
  });

  it('repeated snapshots are idempotent and a reconnect snapshot restores without replaying effects', () => {
    const spy = audioSpy();
    const h = mountHud({ deps: { createAudio: () => spy.audio } });
    const night = aiTable('blackout', { dayNumber: 1 });
    inGame(h, night);
    const lights = aiTable('lights_on', { dayNumber: 1 }, { eliminated: [{ seat: 3, by: 'blackout' }] });
    h.state(lights, humanAt(lights, 1), HUD_START_MS);
    expect(spy.calls.filter((c) => c === 'electrocution')).toHaveLength(1);
    const html = h.$('#game').innerHTML;
    h.state(lights, humanAt(lights, 1), HUD_START_MS);
    h.state(lights, humanAt(lights, 1), HUD_START_MS);
    expect(spy.calls.filter((c) => c === 'electrocution')).toHaveLength(1);
    expect(h.$('#game').innerHTML).toBe(html);
    // Connection lost and back: the same state again is a restore.
    const stops = spy.calls.filter(c => c === 'stop').length;
    h.net.setStatus('retrying');
    expect(spy.calls.filter(c => c === 'stop')).toHaveLength(stops + 1);
    h.net.setStatus('open');
    const day = aiTable('day_status_vote', {}, { eliminated: [{ seat: 3, by: 'blackout' }, { seat: 4, by: 'vote' }] });
    h.state(day, humanAt(day, 1), HUD_START_MS);
    expect(spy.calls.filter((c) => c.startsWith('hatch') || c === 'electrocution')).toHaveLength(1);
    expect(h.$('#game').querySelector('[data-seat="4"]')?.classList.contains('dead')).toBe(true);
  });

  it('effects fire only for live alive-to-out transitions with a cause: never for a new deal, a missing cause, or a tie', () => {
    const spy = audioSpy();
    const h = mountHud({ deps: { createAudio: () => spy.audio } });
    const vote = aiTable('day_vote');
    inGame(h, vote);
    const out = (table: TableSnapshot, seat: number): TableSnapshot => ({
      ...table,
      seats: table.seats.map((s) => (s.seat === seat ? { ...s, alive: false, eliminatedBy: 'vote' as const } : s)),
    });
    const result = out({ ...vote, phase: 'day_result' }, 0);
    h.state(result, humanAt(result, 1), HUD_START_MS);
    expect(spy.calls.filter((c) => c.startsWith('hatch:'))).toHaveLength(1);
    // A tie on the next day: nobody leaves, nothing plays.
    h.state({ ...result, dayNumber: 2 }, humanAt(result, 1), HUD_START_MS);
    // A new deal (intro) with a seat out is never an effect.
    h.state(out({ ...vote, phase: 'intro' }, 2), humanAt(result, 1), HUD_START_MS);
    const noCause = aiTable('day_discussion');
    const pub = projectPublicState(noCause, HUD_START_MS);
    h.state(noCause, humanAt(noCause, 1), HUD_START_MS);
    h.receive({
      t: 'state',
      pub: { ...pub, players: pub.players.map((p) => (p.seat === 3 ? { ...p, alive: false, eliminatedBy: null } : p)) },
      priv: h.app.snapshot().priv ?? (undefined as never),
    });
    expect(spy.calls.filter((c) => c.startsWith('hatch') || c === 'electrocution' || c === 'gunshot')).toHaveLength(1);
  });

  it('the latest reveal is restored after a reconnect, escaped, and replaced by the next one (no history)', () => {
    const h = mountHud();
    const table = aiTable('day_discussion', {
      turn: turnFor(2),
      upcomingSpeakers: [1],
      lastReveal: { seat: 3, text: '<b>hi</b> there', blocked: false, passed: false, pointAt: null, at: HUD_START_MS - 10 },
    });
    inGame(h, table);
    const bubbles = () => [...h.$('#scene').querySelectorAll<HTMLElement>('.seat-bubble.bubble:not(.typing)')].filter((b) => !b.hidden);
    expect(bubbles()).toHaveLength(1);
    expect(bubbles()[0]?.innerHTML).toBe('&lt;b&gt;hi&lt;/b&gt; there');
    h.receive({ t: 'reveal', reveal: { seat: 0, text: null, blocked: true, passed: false, pointAt: null, at: HUD_START_MS } });
    expect(bubbles()).toHaveLength(1);
    expect(bubbles()[0]?.textContent).toBe('Struck by the Narrator');
    expect(bubbles()[0]?.classList.contains('blocked')).toBe(true);
  });
});

describe('connection and session handling', () => {
  it('a planned refresh reconnects silently: no toast, no sound stop, the message box stays connected, and the view is kept', () => {
    const spy = audioSpy();
    const h = mountHud({ deps: { createAudio: () => spy.audio } });
    const table = aiTable('day_discussion', { discussionRound: 1, turn: turnFor(1, 30_000), upcomingSpeakers: [2, 3] });
    inGame(h, table);
    const status = (): string => h.$('#compose-status').textContent ?? '';
    const before = status();
    const stops = spy.calls.filter((c) => c === 'stop').length;
    const html = h.$('#game').innerHTML;

    h.net.setStatus('refreshing');
    expect(h.$('#toasts').children).toHaveLength(0);
    expect(spy.calls.filter((c) => c === 'stop')).toHaveLength(stops);
    expect(status()).toBe(before);
    expect(status()).not.toContain('Connection lost');
    expect(h.$('#game').innerHTML).toBe(html);
    expect(h.app.currentScreen()).toBe('game');

    // The reclaim brings the same snapshot back: a restore, still without a notice.
    h.net.setStatus('open');
    h.receive({ t: 'welcome', playerId: humanAt(table, 1), roomCode: 'QMTR', reconnectToken: 'tok' });
    h.state(table, humanAt(table, 1), HUD_START_MS);
    expect(h.$('#toasts').children).toHaveLength(0);
    expect(status()).not.toContain('Connection lost');
    expect(h.app.snapshot().pub).not.toBeNull();
  });

  it('a planned refresh that turns into an outage shows the normal reconnecting toast once', () => {
    const h = mountHud();
    inGame(h, aiTable('day_discussion'));
    h.net.setStatus('refreshing');
    expect(h.$('#toasts').children).toHaveLength(0);
    h.net.setStatus('retrying');
    expect([...h.$('#toasts').children].map((t) => t.textContent)).toEqual(['Connection lost. Reconnecting…']);
    expect(h.$('#compose-status').textContent).toContain('Connection lost');
  });

  it('a failed reclaim after a planned refresh still returns to the landing', () => {
    const h = mountHud();
    inGame(h, aiTable('day_discussion'));
    h.net.setStatus('refreshing');
    h.net.setStatus('open');
    h.receive({ t: 'error', message: 'Room QMTR not found.' });
    expect(h.app.currentScreen()).toBe('landing');
  });
  it('a replaced tab returns to the landing with the takeover message and keeps the stored session', () => {
    const h = mountHud();
    inGame(h, aiTable('day_discussion'));
    h.net.setStatus('replaced');
    expect(h.app.currentScreen()).toBe('landing');
    expect(h.$('#landing-error').textContent).toBe(REPLACED_TEXT);
    expect(h.net.leaves).toBe(0);
  });

  it('an access refusal refreshes the gate; a transport loss shows one reconnecting toast', () => {
    const h = mountHud();
    inGame(h, aiTable('day_discussion'));
    h.net.setStatus('retrying');
    h.net.setStatus('connecting');
    h.net.setStatus('retrying');
    expect([...h.$('#toasts').children].map((t) => t.textContent)).toEqual(['Connection lost. Reconnecting…']);
    h.net.setStatus('auth-required');
    expect(h.accessProblems).toBe(1);
  });

  it('a failed reclaim forgets the game and shows the landing error; a refused move while seated keeps the seat', () => {
    const h = mountHud();
    inGame(h, aiTable('day_discussion'));
    h.receive({ t: 'error', message: 'Room ZZZZ not found.' });
    expect(h.app.currentScreen()).toBe('game');
    expect(h.$('#toasts').textContent).toContain('Room ZZZZ not found.');
    h.net.setStatus('retrying');
    h.net.setStatus('open');
    h.receive({ t: 'error', message: 'Reconnect credentials are invalid. Return to the main menu to join a lobby.' });
    expect(h.app.currentScreen()).toBe('landing');
    expect(h.app.snapshot().pub).toBeNull();
    expect(h.$('#landing-error').textContent).toContain('Reconnect credentials are invalid.');
  });

  it('an account change clears the old seat before connecting; the same account reconnects without clearing', () => {
    const h = mountHud();
    h.app.approved('user_alice');
    expect([h.net.accountChanges, h.net.connects]).toEqual([1, 1]);
    h.app.approved('user_alice');
    expect([h.net.accountChanges, h.net.connects]).toEqual([1, 2]);
    h.app.approved('user_bob');
    expect([h.net.accountChanges, h.net.connects]).toEqual([2, 3]);
  });

  it('Main menu releases the seat and reloads; join validates the code and sends the lobby name saved in Settings', () => {
    const h = mountHud();
    h.click('#menu-settings');
    const name = h.$('#settings-name') as HTMLInputElement;
    expect(name.value).toBe('');
    name.value = '  Zed ';
    name.dispatchEvent(new Event('change', { bubbles: true }));
    expect(h.storage.getItem('aah.name')).toBe('Zed');
    expect(name.value).toBe('Zed');
    // An emptied box never overwrites the saved name; it shows it again.
    name.value = '   ';
    name.dispatchEvent(new Event('change', { bubbles: true }));
    expect(name.value).toBe('Zed');
    expect(h.storage.getItem('aah.name')).toBe('Zed');
    // The name is not a preference.
    expect(h.storage.getItem('aah.preferences') ?? '').not.toContain('Zed');
    h.click('#settings-done');
    h.click('#menu-join');
    (h.$('#code') as HTMLInputElement).value = 'ab';
    h.click('#join');
    expect(h.$('#landing-error').textContent).toBe('Table codes are 4 letters.');
    (h.$('#code') as HTMLInputElement).value = ' qmtr ';
    h.key('Enter', {}, h.$('#code'));
    expect(h.net.last('join')).toEqual({ t: 'join', roomCode: 'QMTR', name: 'Zed' });
    expect((h.$('#name-dialog') as HTMLDialogElement).open).toBe(false);
    h.receive({ t: 'welcome', playerId: ALICE_ID, roomCode: 'QMTR', reconnectToken: 'tok' });
    h.receive(lobbyMessage());
    expect(h.$('#lobby-players').textContent).toContain('Alice (you)');
    h.click('#main-menu-lobby');
    expect([h.net.leaves, h.reloads]).toEqual([1, 1]);
  });

  it('the name dialog saves a trimmed name on Enter and on its button, and an empty name cannot be saved', () => {
    const h = mountHud();
    const dialog = h.$('#name-dialog') as HTMLDialogElement;
    const input = h.$('#name-input') as HTMLInputElement;
    const save = h.$('#name-save') as HTMLButtonElement;
    h.app.nameDialog.open();
    expect(dialog.open).toBe(true);
    expect(h.doc.activeElement).toBe(input);
    expect(save.disabled).toBe(true);
    h.key('Enter', {}, input);
    expect(dialog.open).toBe(true);
    input.value = '  Ada  ';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(save.disabled).toBe(false);
    h.key('Enter', {}, input);
    expect(dialog.open).toBe(false);
    expect(h.storage.getItem('aah.name')).toBe('Ada');
    // Reopened, it shows the saved name; the button saves too, cut to 20 characters.
    h.app.nameDialog.open();
    expect(input.value).toBe('Ada');
    input.value = ' Bo the very long name indeed ';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    h.click(save);
    expect(dialog.open).toBe(false);
    expect(h.storage.getItem('aah.name')).toBe('Bo the very long nam');
    // Escape (any close) keeps the saved name.
    h.app.nameDialog.open();
    input.value = 'Cy';
    dialog.close();
    expect(h.storage.getItem('aah.name')).toBe('Bo the very long nam');
  });
});

describe('table code copy', () => {
  it('copies only the public code, with a manual fallback when the clipboard fails, and clears on a new room', async () => {
    const h = mountHud();
    h.receive(lobbyMessage());
    h.click('#copy-lobby-code');
    await Promise.resolve();
    expect(h.copied).toEqual(['QMTR']);
    expect(h.$('#table-invite-status').textContent).toBe('Table code QMTR copied. Share it with your friends.');
    h.receive(lobbyMessage({ roomCode: 'ABCD' }));
    expect(h.$('#table-invite-status').textContent).toBe('');
    const failing = mountHud({ clipboardFails: true });
    failing.receive(lobbyMessage());
    failing.click('#copy-lobby-code');
    await new Promise((r) => setTimeout(r, 0));
    expect(failing.$('#table-invite-status').textContent).toBe('Copy is unavailable. Share the table code QMTR with your friends.');
  });
});

describe('host End game', () => {
  it('needs confirmation, sends once, retries after an outage, and closes when host is lost', () => {
    const h = mountHud();
    inGame(h, aiTable('day_discussion'));
    h.receive(lobbyMessage({ phase: 'day_discussion', youAreHost: true }));
    h.click('#game-settings');
    expect(h.$('#end-game-controls').hidden).toBe(false);
    h.click('#end-game');
    expect(h.doc.activeElement?.id).toBe('cancel-end-game');
    h.net.status = 'retrying';
    h.click('#confirm-end-game');
    expect(h.net.of('end_game')).toHaveLength(0);
    expect(h.$('#toasts').textContent).toContain('Wait for the connection to return before ending the game.');
    expect(h.$('#end-game-confirmation').hidden).toBe(true);
    h.net.status = 'open';
    h.click('#end-game');
    h.click('#confirm-end-game');
    h.click('#confirm-end-game');
    expect(h.net.of('end_game')).toHaveLength(1);
    h.receive(lobbyMessage({ phase: 'day_discussion', youAreHost: false }));
    expect(h.$('#end-game-controls').hidden).toBe(true);
  });
});

describe('keyboard and pointer paths', () => {
  it('V toggles first person outside editable controls and when uncovered; C raises the challenge hand', () => {
    const h = mountHud();
    const table = aiTable('day_discussion', { discussionRound: 1, turn: turnFor(2), upcomingSpeakers: [3, 4] });
    inGame(h, table, 1);
    const first = h.$('#first-person') as HTMLInputElement;
    h.key('v', {}, h.$('#draft'));
    expect(first.checked).toBe(false);
    h.key('v', { repeat: true });
    expect(first.checked).toBe(false);
    h.key('v');
    expect(first.checked).toBe(true);
    expect(h.app.prefs.get().firstPerson).toBe(true);
    h.app.tutorial.open();
    h.key('v');
    expect(first.checked).toBe(true);
    h.app.tutorial.close();
    h.key('c');
    expect(h.net.last('challenge')).toEqual({ t: 'challenge', raised: true });
  });

  it('a character click and the panel button send the same accusation; non-targets do nothing', () => {
    const h = mountHud();
    const table = aiTable('day_accuse');
    inGame(h, table, 3);
    (h.$('#scene').querySelector('[data-pick="0"]') as HTMLElement).click();
    expect(h.net.last('accuse')).toEqual({ t: 'accuse', targetSeat: 0, accused: true });
    h.click(h.buttons('Accuse', '#action')[0] as HTMLButtonElement);
    expect(h.net.of('accuse')).toEqual([
      { t: 'accuse', targetSeat: 0, accused: true },
      { t: 'accuse', targetSeat: 0, accused: true },
    ]);
    (h.$('#scene').querySelector('[data-pick="3"]') as HTMLElement).click();
    expect(h.net.of('accuse')).toHaveLength(2);
  });

  it('keeps keyboard focus on the same logical choice when the panel rerenders', () => {
    const h = mountHud();
    const night = aiTable('blackout', { dayNumber: 1 });
    inGame(h, night, 1);
    const chip = h.$('#action').querySelector<HTMLButtonElement>('[data-aim="3"]') as HTMLButtonElement;
    chip.focus();
    chip.click();
    expect(h.doc.activeElement?.getAttribute('data-focus-key')).toBe('aim-3');
    expect(h.$('#action').querySelector('[data-aim="3"]')?.getAttribute('aria-pressed')).toBe('true');
    h.click(h.$('#action').querySelector('[data-order]') as HTMLElement);
    expect(h.net.last('blackout')).toEqual({ t: 'blackout', targetSeat: 3 });
  });
});

describe('final vote lights (08 section 14)', () => {
  it('lights the accused and their voters, clears for the next candidate and at the verdict', () => {
    const h = mountHud();
    const asking = aiTable('day_vote', { suspects: [1, 2], vote: { candidateSeat: 1, hands: [], handsUp: false, ballots: [], result: null } });
    inGame(h, asking, 3);
    const scene = h.app.sceneView()!;
    const lights = vi.spyOn(scene, 'setVoteLights');
    const up = aiTable('day_vote', { suspects: [1, 2], vote: { candidateSeat: 1, hands: [{ seat: 1, voters: [0, 3] }], handsUp: true, ballots: [], result: null } });
    h.state(up, humanAt(up, 3), HUD_START_MS);
    expect(lights).toHaveBeenLastCalledWith(1, [0, 3]);
    const nextCandidate = aiTable('day_vote', { suspects: [1, 2], vote: { candidateSeat: 2, hands: [{ seat: 1, voters: [0, 3] }], handsUp: false, ballots: [], result: null } });
    h.state(nextCandidate, humanAt(nextCandidate, 3), HUD_START_MS);
    expect(lights).toHaveBeenLastCalledWith(2, []);
    const verdict = aiTable('day_result', { suspects: [1, 2], vote: { candidateSeat: null, hands: [{ seat: 1, voters: [0, 3] }], handsUp: false, ballots: [], result: null } });
    h.state(verdict, humanAt(verdict, 3), HUD_START_MS);
    expect(lights).toHaveBeenLastCalledWith(null, []);
    // The flat table marks the same seats.
    h.state(up, humanAt(up, 3), HUD_START_MS);
    expect([...h.$('#scene').querySelectorAll('.vote-lit')].map((li) => li.getAttribute('data-seat'))).toEqual(['0', '3']);
    expect(h.$('#scene').querySelector('.vote-target')?.getAttribute('data-seat')).toBe('1');
  });

  it('the status vote and challenge hands put the vote lights out', () => {
    const h = mountHud();
    inGame(h, aiTable('day_status_vote', { statusVote: { raisedSeats: [0], eligible: 5, required: 3, open: true, resolved: false, approved: null } }), 3);
    const lights = vi.spyOn(h.app.sceneView()!, 'setVoteLights');
    const table = aiTable('day_status_vote', { statusVote: { raisedSeats: [0, 4], eligible: 5, required: 3, open: true, resolved: false, approved: null } });
    h.state(table, humanAt(table, 3), HUD_START_MS);
    expect(lights).toHaveBeenLastCalledWith(null, []);
  });
});

describe('game over and play again', () => {
  it('restores the final reveal from a snapshot and resets on the lobby', () => {
    const h = mountHud();
    const over = aiTable('game_over', { winner: 'hunter' });
    inGame(h, over);
    h.receive(lobbyMessage({ phase: 'game_over', youAreHost: true }));
    expect(h.$('#gameover').hidden).toBe(false);
    expect(h.$('#gameover h2').textContent).toBe('The humans win.');
    expect(h.$('#gameover').querySelectorAll('tbody tr')).toHaveLength(5);
    h.click('#again');
    expect(h.net.last('again')).toEqual({ t: 'again' });
    h.receive(lobbyMessage({ phase: 'lobby' }));
    expect(h.$('#gameover').hidden).toBe(true);
    expect(h.app.currentScreen()).toBe('lobby');
  });
});
