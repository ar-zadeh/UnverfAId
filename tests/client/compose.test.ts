// @vitest-environment happy-dom
// 04-client-hud: the message box with a controlled clock (build/07 section 7.8, build/10 "Browser and HUD").
import { describe, expect, it } from 'vitest';
import { DRAFT_THROTTLE_MS, FINAL_DRAFT_MS } from '../../src/client/compose.js';
import { aiTable, humanAt, mountHud, turnFor, HUD_START_MS } from '../helpers/hud.js';

// The fixture clock and the HUD clock start at the same millisecond, so turnFor(seat, ms) ends ms from now.
function myTurn(ms = 10_000, pendingText: string | null = null) {
  return aiTable('day_discussion', { discussionRound: 1, turn: turnFor(1, ms, pendingText), upcomingSpeakers: [2, 3] });
}

function setup(ms = 10_000) {
  const h = mountHud();
  const table = myTurn(ms);
  h.state(table, humanAt(table, 1), HUD_START_MS);
  return { h, table };
}

describe('the message box', () => {
  it('limits the box to the configured length in UTF-16 units like the reference (HUD-11), keeping emoji intact and the caret in range', () => {
    const { h, table } = setup();
    h.state({ ...table, config: { ...table.config, maxMessageChars: 32 } }, humanAt(table, 1), HUD_START_MS);
    h.type('🙂'.repeat(40));
    const box = h.$('#draft') as HTMLTextAreaElement;
    expect(box.value).toBe('🙂'.repeat(16));
    expect(box.selectionStart).toBeLessThanOrEqual(box.value.length);
    h.click('#send');
    expect(h.net.last('say')?.text).toBe('🙂'.repeat(16));
    h.type('short');
    expect(box.value).toBe('short');
  });

  it('cancels pending drafts during an outage and never replays a failed Send after reconnect', async () => {
    const { h, table } = setup();
    h.click('#auto-send');
    h.type('waiting to stream');
    h.net.setStatus('retrying');
    h.type('offline words');
    expect((h.$('#send') as HTMLButtonElement).disabled).toBe(true);
    h.click('#send');
    await h.advance(DRAFT_THROTTLE_MS);
    h.net.setStatus('open');
    h.state(table, humanAt(table, 1), HUD_START_MS + DRAFT_THROTTLE_MS);
    await h.advance(DRAFT_THROTTLE_MS);
    expect(h.net.of('say')).toHaveLength(0);
    expect((h.$('#draft') as HTMLTextAreaElement).value).toBe('offline words');
    h.click('#send');
    expect(h.net.last('say')?.text).toBe('offline words');
  });
  it('strips punctuation as you type and keeps the caret where it was', () => {
    const { h } = setup();
    const box = h.$('#draft') as HTMLTextAreaElement;
    box.value = "don't, stop!";
    box.setSelectionRange(5, 5); // after "don't"
    box.dispatchEvent(new Event('input', { bubbles: true }));
    expect(box.value).toBe('dont stop ');
    expect(box.selectionStart).toBe(4);
  });

  it('lowers capitals as you type, the same as the server (build/19)', () => {
    const { h } = setup();
    const box = h.$('#draft') as HTMLTextAreaElement;
    h.type('Hi Ash');
    expect(box.value).toBe('hi ash');
    expect(box.selectionStart).toBe(6);
    expect(box.selectionEnd).toBe(6);
    h.click('#send');
    expect(h.net.last('say')?.text).toBe('hi ash');
  });

  it('keeps a caret in the middle where it was when it lowers capitals', () => {
    const { h } = setup();
    const box = h.$('#draft') as HTMLTextAreaElement;
    box.value = 'Hi ASH, Birch';
    box.setSelectionRange(6, 6); // after "ASH"
    box.dispatchEvent(new Event('input', { bubbles: true }));
    expect(box.value).toBe('hi ash birch');
    expect(box.selectionStart).toBe(6);
  });

  it('never rewrites the box during an IME composition, and normalizes once it ends', () => {
    const { h } = setup();
    const box = h.$('#draft') as HTMLTextAreaElement;
    box.dispatchEvent(new CompositionEvent('compositionstart'));
    box.value = 'こんにちは!';
    box.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }));
    expect(box.value).toBe('こんにちは!');
    box.dispatchEvent(new CompositionEvent('compositionend'));
    expect(box.value).toBe('こんにちは ');
  });

  it('Send keeps the text; the server copy makes it Sent; an edit makes it Update', () => {
    const { h, table } = setup();
    h.type('i was home');
    const send = h.$('#send') as HTMLButtonElement;
    expect(send.textContent).toBe('Send');
    expect(send.disabled).toBe(false);
    expect(h.$('#compose').classList.contains('my-turn')).toBe(true);
    h.click(send);
    expect(h.net.last('say')).toEqual({ t: 'say', text: 'i was home' });
    expect((h.$('#draft') as HTMLTextAreaElement).value).toBe('i was home');
    // The server echoes the cleaned copy in the next snapshot.
    h.state({ ...table, turn: turnFor(1, 10_000, 'i was home') }, humanAt(table, 1), HUD_START_MS);
    expect(send.textContent).toBe('Sent');
    expect(send.disabled).toBe(true);
    expect(h.$('#compose').classList.contains('sent')).toBe(true);
    expect(h.$('#compose-status').textContent).toBe('Sent, 10s left. You can still edit it and send again.');
    h.type('i was home all night');
    expect(send.textContent).toBe('Update');
    expect(send.disabled).toBe(false);
    h.key('Enter', {}, h.$('#draft'));
    expect(h.net.last('say')).toEqual({ t: 'say', text: 'i was home all night' });
  });

  it('Enter never sends outside your turn and Shift+Enter is left to the browser', () => {
    const h = mountHud();
    const table = aiTable('day_discussion', { discussionRound: 1, turn: turnFor(2), upcomingSpeakers: [1, 3] });
    h.state(table, humanAt(table, 1), HUD_START_MS);
    h.type('drafting early');
    expect((h.$('#send') as HTMLButtonElement).disabled).toBe(true);
    h.key('Enter', {}, h.$('#draft'));
    expect(h.net.of('say')).toHaveLength(0);
    expect(h.$('#compose-status').textContent).toBe('You are next. Keep typing; send when it comes.');
    const shift = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true });
    h.$('#draft').dispatchEvent(shift);
    expect(shift.defaultPrevented).toBe(false);
  });

  it('at the deadline Send does nothing', async () => {
    const { h } = setup(1_000);
    h.type('too late');
    await h.advance(1_000);
    expect((h.$('#send') as HTMLButtonElement).disabled).toBe(true);
    h.click('#send');
    expect(h.net.of('say')).toHaveLength(0);
    expect(h.$('#compose-status').textContent).toBe('Time is up.');
  });

  it(`auto-send streams at most every ${DRAFT_THROTTLE_MS} ms and never streams an empty box`, async () => {
    const { h } = setup(10_000);
    h.click('#auto-send');
    expect(h.app.prefs.get().autoSend).toBe(true);
    h.type('a');
    h.type('ab');
    h.type('abc');
    expect(h.net.of('say')).toHaveLength(0);
    await h.advance(DRAFT_THROTTLE_MS - 1);
    expect(h.net.of('say')).toHaveLength(0);
    await h.advance(1);
    expect(h.net.of('say')).toEqual([{ t: 'say', text: 'abc', auto: true }]);
    h.type('');
    await h.advance(DRAFT_THROTTLE_MS);
    expect(h.net.of('say')).toHaveLength(1);
  });

  it(`a pending auto-send goes out at once in the last ${FINAL_DRAFT_MS} ms of the turn`, async () => {
    const { h } = setup(1_000);
    h.click('#auto-send');
    await h.advance(1_000 - FINAL_DRAFT_MS - 50);
    h.type('last words');
    expect(h.net.of('say')).toHaveLength(0);
    await h.advance(60);
    expect(h.net.of('say')).toEqual([{ t: 'say', text: 'last words', auto: true }]);
  });

  it('a new turn of yours flushes what you drafted while waiting, and text typed for a future turn survives', () => {
    const h = mountHud();
    const waiting = aiTable('day_discussion', { discussionRound: 1, turn: turnFor(2), upcomingSpeakers: [1] });
    h.state(waiting, humanAt(waiting, 1), HUD_START_MS);
    h.click('#auto-send');
    h.type('ready when you are');
    expect(h.net.of('say')).toHaveLength(0);
    h.state(myTurn(10_000), humanAt(waiting, 1), HUD_START_MS);
    expect(h.net.of('say')).toEqual([{ t: 'say', text: 'ready when you are', auto: true }]);
    // The turn ends with exactly what went out: the box empties. Fresh text for later stays.
    h.state(aiTable('day_discussion', { discussionRound: 1, turn: turnFor(3), upcomingSpeakers: [] }), humanAt(waiting, 1), HUD_START_MS);
    expect((h.$('#draft') as HTMLTextAreaElement).value).toBe('');
    h.type('for tomorrow');
    h.state(aiTable('day_accuse'), humanAt(waiting, 1), HUD_START_MS);
    expect((h.$('#draft') as HTMLTextAreaElement).value).toBe('for tomorrow');
  });

  it('the box is hidden for eliminated players and at game over, and counts the length of the box text like the reference (HUD-11)', () => {
    const { h, table } = setup();
    h.type('hi, there!');
    expect(h.$('#draft-count').textContent).toBe(`9/${table.config.maxMessageChars}`);
    const out = aiTable('day_discussion', {}, { eliminated: [{ seat: 1, by: 'vote' }] });
    h.state(out, humanAt(out, 1), HUD_START_MS);
    expect(h.$('#compose').hidden).toBe(true);
  });
});
