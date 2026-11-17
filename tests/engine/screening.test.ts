// Screening and Message_Reveal (02-rules-engine task 8.2). Covers ENG-SCR-01 to 10, ENG-LIFE-07, and ENG-SVC-09
// (the Moderator's result is untrusted: its shape is checked, its deadline is enforced, and every failure maps to
// the documented reason).
//
// Offline and deterministic: a fake clock, a recording host, scripted Moderators, and a scripted Brain. No
// Math.random and no Date.now. Times are literals: a turn is 30,000 ms, the first discussion turn opens 34,000 ms
// after the start (status reports are off by default, so the tables here turn them on), and a screening deadline
// is 30,000 ms after its own start.
//
// Timing rule used throughout: the fake clock drains promise continuations only between timers, so every send is
// followed by `flush()` before the clock moves. Sends that need a verdict before the turn ends are made 1,000 ms
// into the turn, so their deadline (31,000 ms) is later than the turn end (30,000 ms). Each accepted case has a
// contrasting case. The privacy check (the strike notice reaches only the speaker, and only at reveal) and the
// deadline check (anchored at screening start) each have a failing control that the same assertion must reject.
// Private machinery is reached by bracket access, as the other engine tests do.

import { afterEach, describe, expect, it } from 'vitest';
import type { BrainFactory, Moderator, ScreenVerdict } from '../../src/server/agents/contract.js';
import type { Game } from '../../src/server/game.js';
import type { Reveal, ServerMessage } from '../../src/shared/protocol.js';
import { settle } from '../helpers/fake-clock.js';
import { createGame, DEFAULT_START_MS, type CreateGameOptions, type GameDriver } from '../helpers/game-driver.js';
import type { RecordingHost } from '../helpers/recording-host.js';
import { scriptedBrainFactory } from '../helpers/scripted-brain.js';
import { createDelayHandle, createScriptedModerator, type DelayHandle, type ModeratorBehavior, type ModeratorCall, type ScriptedModeratorHandle } from '../helpers/scripted-moderator.js';
import { codenameOf, createDriverRegistry, humanIdOf, humanIdsOf, humanSeatsOf, killSeats, lastPubOf, noticesOf, nth, publicStatesOf, revealsOf, speakerOf } from '../helpers/engine-fixtures.js';

/** A speaking turn of `turnSeconds` 30. */
const TURN_MS = 30_000;
/** The first discussion turn opens this long after the start: intro, status window, and result hold. */
const DISCUSSION_MS = 34_000;
/** The default screening timeout (build/06 section 1: 30 s). */
const SCREEN_MS = 30_000;

/** Notice texts (build/03 section 18, build/06 section 4, ENG-SCR-04, ENG-TURN-03). */
const SENT = 'Sent. The table sees it when your turn ends, and you can still edit it until then.';
const UPDATED = 'Updated. The table sees this version when your turn ends.';
const NOBODY = 'The Narrator struck your message. Nobody is watching.';
const UNVERIFIED =
  'The Narrator struck your message. The Narrator could not verify this message before the deadline. Please try again on your next turn.';
const BUSY =
  'The Narrator struck your message. The Narrator is busy and could not verify this message. Please try again on your next turn.';
const EMPTY_REASON = 'The Narrator struck your message. That breaks the rules of the table.';
const STOP_NOTICE = 'The Narrator struck your message. Stop now Really.';
/** The prefix that every strike notice starts with, for the privacy checks. */
const STRIKE_PREFIX = 'The Narrator struck your message.';

const drivers = createDriverRegistry();

afterEach(() => {
  drivers.abortAll();
});

/** Lets every pending promise continuation run. The fake clock only drains them between timers. */
async function flush(): Promise<void> {
  for (let round = 0; round < 5; round += 1) {
    await settle();
  }
}

/** Marks the given seats dead in the private table, so the turn order skips them. */

interface OpenSetup {
  seed: number;
  moderator?: Moderator;
  brain?: BrainFactory;
  /** Which kind keeps its turns. The other kind is killed, so every turn belongs to the kept kind. */
  keep?: 'humans' | 'ais';
  /** Config overrides for this table only (for example `icebreaker: false` for a plain discussion). */
  config?: CreateGameOptions['config'];
}

/** Builds a 4-human, 2-AI table, kills the seats the test does not use, and reaches the first discussion turn. */
async function open(setup: OpenSetup): Promise<GameDriver> {
  const options: CreateGameOptions = {
    mode: 'ai',
    humans: 4,
    ais: 2,
    seed: setup.seed,
    moderator: setup.moderator,
    brain: setup.brain,
    config: { statusReports: true, ...setup.config },
  };
  const driver = drivers.track(createGame(options));
  if (setup.keep === 'ais') {
    killSeats(driver.game, humanSeatsOf(driver.game));
  } else {
    killSeats(driver.game, driver.aiSeats);
  }
  void driver.run();
  await driver.advanceToPhase('day_discussion');
  await flush();
  return driver;
}

/** One human's explicit send, then a flush so its screening has started. */
async function say(driver: GameDriver, seat: number, text: string): Promise<void> {
  driver.sendAs(seat, { t: 'say', text });
  await flush();
}

/** The members that received a strike notice (any text starting with the strike prefix). */
function strikeReceivers(host: RecordingHost, memberIds: readonly string[]): string[] {
  return memberIds.filter((memberId) =>
    host.messagesTo(memberId, 'notice').some((message) => message.text.startsWith(STRIKE_PREFIX)),
  );
}

/** A Moderator whose one call holds until the test releases it, then answers `then`. */
function holdThen(then: ModeratorBehavior): { moderator: Moderator; calls: ModeratorCall[]; hold: DelayHandle } {
  const hold = createDelayHandle();
  const scripted = createScriptedModerator({ kind: 'delay', then, handle: hold });
  return { moderator: scripted.moderator, calls: scripted.calls, hold };
}

/** A Moderator with one behavior per call, by call index. */
function perCall(behaviors: readonly ModeratorBehavior[]): ScriptedModeratorHandle {
  return createScriptedModerator((call) => nth(behaviors, call.index));
}

/** A Moderator whose `screen` never settles. */
function neverSettles(): Moderator {
  return {
    screen: (): Promise<ScreenVerdict> => new Promise<ScreenVerdict>(() => undefined),
  };
}

/** A Moderator whose `screen` throws synchronously. */
function throwing(): Moderator {
  return {
    screen: (): Promise<ScreenVerdict> => {
      throw new Error('screener crashed');
    },
  };
}

/** A Moderator whose `screen` rejects. */
function rejecting(): Moderator {
  return {
    screen: (): Promise<ScreenVerdict> => Promise.reject(new Error('screener down')),
  };
}

/** The reveal of a discussion turn with no challenge. */
function revealOf(seat: number, text: string | null, blocked: boolean, passed: boolean, at: number): Reveal {
  return { seat, text, blocked, passed, pointAt: null, at };
}

describe('ENG-SCR-01 and ENG-SCR-04: allow and block, with the exact strike notice', () => {
  it('ENG-SCR-01 ENG-SCR-04: an allowed message is revealed with its text, and the speaker gets only the sent notice', async () => {
    const scripted = createScriptedModerator({ kind: 'allow' });
    const driver = await open({ seed: 101, moderator: scripted.moderator });
    const start = driver.clock.now();
    expect(start).toBe(DEFAULT_START_MS + DISCUSSION_MS);
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);
    const others = humanIdsOf(driver.game).filter((memberId) => memberId !== speaker);

    await say(driver, seat, 'Hello there');
    expect(scripted.calls).toHaveLength(1);
    await driver.clock.advanceTo(start + TURN_MS);

    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, 'Hello there', false, false, start + TURN_MS)]);
    expect(noticesOf(driver.host, speaker, 1)).toEqual([{ text: SENT, level: 'info' }]);
    for (const memberId of others) {
      expect(noticesOf(driver.host, memberId, 1)).toEqual([]);
    }
    driver.host.assertNoSchemaErrors();
  });

  it('ENG-SCR-04 contrast: a blocked message is revealed without text, and the speaker gets the exact strike notice', async () => {
    const scripted = createScriptedModerator({ kind: 'block', reason: 'Stop, now! Really.' });
    const driver = await open({ seed: 102, moderator: scripted.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    await say(driver, seat, 'Hello there');
    await driver.clock.advanceTo(start + TURN_MS);

    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, null, true, false, start + TURN_MS)]);
    expect(noticesOf(driver.host, speaker, 1)).toEqual([
      { text: SENT, level: 'info' },
      { text: STOP_NOTICE, level: 'warn' },
    ]);
    driver.host.assertNoSchemaErrors();
  });

  it("ENG-SCR-05 contrast: a blocked reason is stripped of its apostrophe and comma, and keeps its full stop", async () => {
    const scripted = createScriptedModerator({ kind: 'block', reason: "You can't ask that, Dune." });
    const driver = await open({ seed: 103, moderator: scripted.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    await say(driver, seat, 'Hello there');
    await driver.clock.advanceTo(start + TURN_MS);

    // stripPunctuation deletes the apostrophe ("can't" becomes "cant"), turns the comma into a space, and keeps the full stop.
    expect(noticesOf(driver.host, speaker, 1)).toEqual([
      { text: SENT, level: 'info' },
      { text: 'The Narrator struck your message. You cant ask that Dune.', level: 'warn' },
    ]);
  });

  it('ENG-SCR-01 ENG-LIFE-07: the screening call gets the cleaned message, the speaker, the living codenames, and the 30,000 ms budget', async () => {
    const scripted = createScriptedModerator({ kind: 'allow' });
    const driver = await open({ seed: 104, moderator: scripted.moderator, config: { icebreaker: false } });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    // Sent 10,000 ms into the turn: the budget is still the full 30,000 ms, because the deadline starts with the screening.
    await driver.clock.advanceTo(start + 10_000);

    await say(driver, seat, 'Hello, there!');
    const call = nth(scripted.calls, 0);
    expect(call.input).toMatchObject({
      message: 'Hello there',
      speaker: codenameOf(driver.game, seat),
      living: driver.game
        .snapshot()
        .seats.filter((record) => record.alive)
        .map((record) => record.codename),
    });
    expect(call.budgetMs).toBe(SCREEN_MS);
    expect('icebreaker' in call.input).toBe(false);
  });
});

describe('ENG-SCR-03 and ENG-SCR-07: verdict before and during reviewing, with the same reveal rules', () => {
  it('ENG-SCR-03: a verdict that settles before the turn ends is used at the turn end, and reviewing never shows', async () => {
    const held = holdThen({ kind: 'allow' });
    const driver = await open({ seed: 111, moderator: held.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    await say(driver, seat, 'Hello there');
    await driver.clock.advanceTo(start + 5_000);
    await held.hold.release();
    await flush();
    expect(revealsOf(driver.host, speaker)).toEqual([]);

    await driver.clock.advanceTo(start + TURN_MS);
    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, 'Hello there', false, false, start + TURN_MS)]);
    expect(publicStatesOf(driver.host, speaker).some((pub) => pub.reviewing)).toBe(false);
  });

  it('ENG-SCR-03 ENG-SCR-04: a blocked verdict that settles before the turn ends gives its notice only at the reveal', async () => {
    const held = holdThen({ kind: 'block', reason: 'Stop, now! Really.' });
    const driver = await open({ seed: 112, moderator: held.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    await say(driver, seat, 'Hello there');
    await driver.clock.advanceTo(start + 5_000);
    await held.hold.release();
    await flush();
    expect(noticesOf(driver.host, speaker, 1)).toEqual([{ text: SENT, level: 'info' }]);

    await driver.clock.advanceTo(start + TURN_MS);
    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, null, true, false, start + TURN_MS)]);
    expect(noticesOf(driver.host, speaker, 1)).toEqual([
      { text: SENT, level: 'info' },
      { text: STOP_NOTICE, level: 'warn' },
    ]);
  });

  it('ENG-SCR-03: a verdict still out at the turn end puts the table in reviewing, and the reveal comes at the verdict', async () => {
    const held = holdThen({ kind: 'allow' });
    const driver = await open({ seed: 113, moderator: held.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'Hello there');
    await driver.clock.advanceTo(start + TURN_MS);
    expect(lastPubOf(driver.host, speaker).reviewing).toBe(true);
    expect(revealsOf(driver.host, speaker)).toEqual([]);

    await driver.clock.advanceTo(start + 30_500);
    await held.hold.release();
    await flush();
    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, 'Hello there', false, false, start + 30_500)]);
    expect(lastPubOf(driver.host, speaker).reviewing).toBe(false);
  });

  it('ENG-SCR-03 ENG-SCR-04 ENG-SCR-07: a blocked verdict during reviewing reveals at its arrival, and the notice comes only then', async () => {
    const held = holdThen({ kind: 'block', reason: 'Stop, now! Really.' });
    const driver = await open({ seed: 114, moderator: held.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'Hello there');
    await driver.clock.advanceTo(start + TURN_MS);
    expect(noticesOf(driver.host, speaker, 1)).toEqual([{ text: SENT, level: 'info' }]);

    await driver.clock.advanceTo(start + 30_500);
    await held.hold.release();
    await flush();
    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, null, true, false, start + 30_500)]);
    expect(noticesOf(driver.host, speaker, 1)).toEqual([
      { text: SENT, level: 'info' },
      { text: STOP_NOTICE, level: 'warn' },
    ]);
  });

  it('ENG-SCR-03 ENG-SCR-06: with no verdict, reviewing lasts to the deadline and then reveals the unverified strike', async () => {
    const driver = await open({ seed: 115, moderator: neverSettles() });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'Hello there');
    await driver.clock.advanceTo(start + TURN_MS);
    expect(lastPubOf(driver.host, speaker).reviewing).toBe(true);
    await driver.clock.advanceTo(start + 30_999);
    expect(revealsOf(driver.host, speaker)).toEqual([]);
    expect(lastPubOf(driver.host, speaker).reviewing).toBe(true);

    await driver.clock.advanceTo(start + 31_000);
    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, null, true, false, start + 31_000)]);
    expect(noticesOf(driver.host, speaker, 1)).toEqual([
      { text: SENT, level: 'info' },
      { text: UNVERIFIED, level: 'warn' },
    ]);
    expect(lastPubOf(driver.host, speaker).reviewing).toBe(false);
  });
});

describe('ENG-SCR-06 and ENG-SCR-08: the deadline is exact, and a late verdict has no effect', () => {
  it('ENG-SCR-06 ENG-SCR-08: a verdict one millisecond before the screening deadline is used', async () => {
    const held = holdThen({ kind: 'allow' });
    const driver = await open({ seed: 121, moderator: held.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    // The send is at +1,000 ms, so the deadline is +31,000 ms.
    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'Hello there');
    await driver.clock.advanceTo(start + 30_999);
    await held.hold.release();
    await flush();

    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, 'Hello there', false, false, start + 30_999)]);
  });

  it('ENG-SCR-06 ENG-SCR-08 contrast: a verdict at the deadline is too late, so the reveal is unverified, and a later verdict changes nothing', async () => {
    const held = holdThen({ kind: 'allow' });
    const driver = await open({ seed: 122, moderator: held.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'Hello there');
    await driver.clock.advanceTo(start + 31_000);
    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, null, true, false, start + 31_000)]);
    expect(noticesOf(driver.host, speaker, 1)).toEqual([
      { text: SENT, level: 'info' },
      { text: UNVERIFIED, level: 'warn' },
    ]);

    await held.hold.release();
    await flush();
    expect(revealsOf(driver.host, speaker)).toHaveLength(1);
    expect(noticesOf(driver.host, speaker, 1)).toHaveLength(2);
  });
});

describe('ENG-SCR-02: replacement aborts the older screening and starts its own deadline', () => {
  it('ENG-SCR-02: an older verdict that arrives after a newer message replaces it is ignored', async () => {
    const oldHold = createDelayHandle();
    const newHold = createDelayHandle();
    const scripted = perCall([
      { kind: 'delay', then: { kind: 'block', reason: 'Old verdict.' }, handle: oldHold },
      { kind: 'delay', then: { kind: 'allow' }, handle: newHold },
    ]);
    const driver = await open({ seed: 131, moderator: scripted.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'First');
    await driver.clock.advanceTo(start + 2_000);
    await say(driver, seat, 'Second');
    expect(nth(scripted.calls, 0).signal.aborted).toBe(true);
    expect(nth(scripted.calls, 1).signal.aborted).toBe(false);

    await driver.clock.advanceTo(start + 10_000);
    await oldHold.release();
    await flush();
    await driver.clock.advanceTo(start + 12_000);
    await newHold.release();
    await flush();
    await driver.clock.advanceTo(start + TURN_MS);

    // The older verdict was a block. The revealed text is the newer message, and no notice carries the old reason.
    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, 'Second', false, false, start + TURN_MS)]);
    expect(noticesOf(driver.host, speaker, 1)).toEqual([
      { text: SENT, level: 'info' },
      { text: UPDATED, level: 'info' },
    ]);
  });

  it('ENG-SCR-02 contrast: the newer message has its own 30,000 ms deadline, so the older deadline has no effect', async () => {
    const firstHold = createDelayHandle();
    const scripted = perCall([
      { kind: 'delay', then: { kind: 'allow' }, handle: firstHold },
      { kind: 'hang' },
    ]);
    const driver = await open({ seed: 132, moderator: scripted.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'First');
    await driver.clock.advanceTo(start + 2_000);
    await say(driver, seat, 'Second');

    // The first deadline (+31,000 ms) passes with no effect, because the first screening was replaced at +2,000 ms.
    await driver.clock.advanceTo(start + 31_000);
    expect(revealsOf(driver.host, speaker)).toEqual([]);
    expect(lastPubOf(driver.host, speaker).reviewing).toBe(true);

    // The second deadline (+32,000 ms) reveals the unverified strike for the newer message.
    await driver.clock.advanceTo(start + 32_000);
    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, null, true, false, start + 32_000)]);
    expect(noticesOf(driver.host, speaker, 1)).toEqual([
      { text: SENT, level: 'info' },
      { text: UPDATED, level: 'info' },
      { text: UNVERIFIED, level: 'warn' },
    ]);
  });
});

describe('ENG-SCR-05 and ENG-SCR-06 and ENG-SVC-09: every failure fails closed to its documented reason', () => {
  it('ENG-SVC-09 ENG-SCR-05: a screen that throws fails closed to the unverified strike at the turn end', async () => {
    const driver = await open({ seed: 141, moderator: throwing() });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'Hello there');
    await driver.clock.advanceTo(start + TURN_MS);
    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, null, true, false, start + TURN_MS)]);
    expect(noticesOf(driver.host, speaker, 1)).toEqual([
      { text: SENT, level: 'info' },
      { text: UNVERIFIED, level: 'warn' },
    ]);
  });

  it('ENG-SVC-09 ENG-SCR-05: a screen that rejects fails closed to the unverified strike at the turn end', async () => {
    const driver = await open({ seed: 142, moderator: rejecting() });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'Hello there');
    await driver.clock.advanceTo(start + TURN_MS);
    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, null, true, false, start + TURN_MS)]);
    expect(noticesOf(driver.host, speaker, 1)[1]).toEqual({ text: UNVERIFIED, level: 'warn' });
  });

  it('ENG-SVC-09 ENG-SCR-06: a screen that never settles fails closed at the screening deadline, not earlier', async () => {
    const driver = await open({ seed: 143, moderator: neverSettles() });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'Hello there');
    await driver.clock.advanceTo(start + 31_000);
    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, null, true, false, start + 31_000)]);
    expect(noticesOf(driver.host, speaker, 1)[1]).toEqual({ text: UNVERIFIED, level: 'warn' });
  });

  it('ENG-SCR-05 ENG-SVC-09: a wrong-shaped verdict fails closed to the unverified strike', async () => {
    const scripted = createScriptedModerator({ kind: 'invalid', value: { allowed: 'yes' } });
    const driver = await open({ seed: 144, moderator: scripted.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'Hello there');
    await driver.clock.advanceTo(start + TURN_MS);
    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, null, true, false, start + TURN_MS)]);
    expect(noticesOf(driver.host, speaker, 1)[1]).toEqual({ text: UNVERIFIED, level: 'warn' });
  });

  it('ENG-SCR-05 ENG-SVC-09: an allowed verdict with an extra key fails closed, and the exact allowed verdict is used', async () => {
    const extra = createScriptedModerator({ kind: 'invalid', value: { allowed: true, reason: 'Fine.' } });
    const exact = createScriptedModerator({ kind: 'invalid', value: { allowed: true } });
    const bad = await open({ seed: 145, moderator: extra.moderator });
    const good = await open({ seed: 146, moderator: exact.moderator });
    const badStart = bad.clock.now();
    const goodStart = good.clock.now();
    const badSeat = speakerOf(bad.game);
    const goodSeat = speakerOf(good.game);

    await bad.clock.advanceTo(badStart + 1_000);
    await say(bad, badSeat, 'Hello there');
    await bad.clock.advanceTo(badStart + TURN_MS);
    expect(revealsOf(bad.host, humanIdOf(bad.game, badSeat))).toEqual([revealOf(badSeat, null, true, false, badStart + TURN_MS)]);

    await good.clock.advanceTo(goodStart + 1_000);
    await say(good, goodSeat, 'Hello there');
    await good.clock.advanceTo(goodStart + TURN_MS);
    expect(revealsOf(good.host, humanIdOf(good.game, goodSeat))).toEqual([
      revealOf(goodSeat, 'Hello there', false, false, goodStart + TURN_MS),
    ]);
  });

  it('ENG-SCR-05 ENG-SVC-09: a blocked verdict with a non-string reason, a null verdict, or no reason fails closed', async () => {
    const shapes: { value: unknown; seed: number }[] = [
      { value: { allowed: false, reason: 5 }, seed: 147 },
      { value: null, seed: 148 },
      { value: { allowed: false }, seed: 149 },
    ];
    for (const shape of shapes) {
      const scripted = createScriptedModerator({ kind: 'invalid', value: shape.value });
      const driver = await open({ seed: shape.seed, moderator: scripted.moderator });
      const start = driver.clock.now();
      const seat = speakerOf(driver.game);
      const speaker = humanIdOf(driver.game, seat);

      await driver.clock.advanceTo(start + 1_000);
      await say(driver, seat, 'Hello there');
      await driver.clock.advanceTo(start + TURN_MS);
      expect(noticesOf(driver.host, speaker, 1)[1]).toEqual({ text: UNVERIFIED, level: 'warn' });
    }
  });

  it('ENG-SCR-05: a blocked verdict with a blank reason becomes the empty-reason strike, and a reason with words is kept', async () => {
    const blank = createScriptedModerator({ kind: 'invalid', value: { allowed: false, reason: '   ' } });
    const worded = createScriptedModerator({ kind: 'invalid', value: { allowed: false, reason: 'Keep it kind.' } });
    const blankDriver = await open({ seed: 150, moderator: blank.moderator });
    const wordedDriver = await open({ seed: 151, moderator: worded.moderator });
    const blankStart = blankDriver.clock.now();
    const wordedStart = wordedDriver.clock.now();
    const blankSeat = speakerOf(blankDriver.game);
    const wordedSeat = speakerOf(wordedDriver.game);

    await blankDriver.clock.advanceTo(blankStart + 1_000);
    await say(blankDriver, blankSeat, 'Hello there');
    await blankDriver.clock.advanceTo(blankStart + TURN_MS);
    expect(noticesOf(blankDriver.host, humanIdOf(blankDriver.game, blankSeat), 1)[1]).toEqual({ text: EMPTY_REASON, level: 'warn' });

    await wordedDriver.clock.advanceTo(wordedStart + 1_000);
    await say(wordedDriver, wordedSeat, 'Hello there');
    await wordedDriver.clock.advanceTo(wordedStart + TURN_MS);
    expect(noticesOf(wordedDriver.host, humanIdOf(wordedDriver.game, wordedSeat), 1)[1]).toEqual({
      text: 'The Narrator struck your message. Keep it kind.',
      level: 'warn',
    });
  });

  it('ENG-SCR-05 contrast: a valid busy reason from a capacity wrapper is kept as the strike reason', async () => {
    const busy = createScriptedModerator({
      kind: 'block',
      reason: 'The Narrator is busy and could not verify this message. Please try again on your next turn.',
    });
    const driver = await open({ seed: 152, moderator: busy.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'Hello there');
    await driver.clock.advanceTo(start + TURN_MS);
    expect(noticesOf(driver.host, speaker, 1)[1]).toEqual({ text: BUSY, level: 'warn' });
  });

  it('ENG-SCR-09: a message that cleans to nothing is not screened and reveals as passed', async () => {
    const scripted = createScriptedModerator({ kind: 'allow' });
    const driver = await open({ seed: 153, moderator: scripted.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    await say(driver, seat, '!!!');
    expect(scripted.calls).toHaveLength(0);
    await driver.clock.advanceTo(start + TURN_MS);
    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, null, false, true, start + TURN_MS)]);
    expect(noticesOf(driver.host, speaker, 1)).toEqual([]);
  });

  it('ENG-SCR-09 contrast: a message with words is screened', async () => {
    const scripted = createScriptedModerator({ kind: 'allow' });
    const driver = await open({ seed: 154, moderator: scripted.moderator });
    const seat = speakerOf(driver.game);

    await say(driver, seat, 'Hello there');
    expect(scripted.calls).toHaveLength(1);
  });
});

describe('ENG-LIFE-07: eligibility is decided when the candidate is queued', () => {
  it('ENG-LIFE-07: with no Audience at queue time the message is kept, not screened, and reveals with noAudience even after a reconnect', async () => {
    const scripted = createScriptedModerator({ kind: 'allow' });
    const driver = await open({ seed: 161, moderator: scripted.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);
    for (const memberId of humanIdsOf(driver.game)) {
      driver.host.setConnected(memberId, false);
    }

    await say(driver, seat, 'Hello there');
    expect(scripted.calls).toHaveLength(0);

    // The speaker reconnects before the reveal. The reason stays noAudience, and no call is made.
    await driver.clock.advanceTo(start + 5_000);
    driver.host.setConnected(speaker, true);
    await driver.clock.advanceTo(start + TURN_MS);
    expect(scripted.calls).toHaveLength(0);
    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, null, true, false, start + TURN_MS)]);
    // The sent acknowledgment went out while the speaker was disconnected, so only the reveal's notice arrived.
    expect(noticesOf(driver.host, speaker, 1)).toEqual([{ text: NOBODY, level: 'warn' }]);
  });

  it('ENG-LIFE-07 contrast: with an Audience at queue time the same message starts screening at once and reveals its text', async () => {
    const scripted = createScriptedModerator({ kind: 'allow' });
    const driver = await open({ seed: 162, moderator: scripted.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    await say(driver, seat, 'Hello there');
    expect(scripted.calls).toHaveLength(1);
    await driver.clock.advanceTo(start + TURN_MS);
    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, 'Hello there', false, false, start + TURN_MS)]);
  });

  it('ENG-LIFE-07: a screening started with an Audience keeps its scope and verdict when the Audience leaves', async () => {
    const held = holdThen({ kind: 'allow' });
    const driver = await open({ seed: 163, moderator: held.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);
    const everyone = humanIdsOf(driver.game);

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'Hello there');
    expect(held.calls).toHaveLength(1);
    await driver.clock.advanceTo(start + 5_000);
    for (const memberId of everyone) {
      driver.host.setConnected(memberId, false);
    }
    await driver.clock.advanceTo(start + 6_000);
    expect(nth(held.calls, 0).signal.aborted).toBe(false);

    // The verdict arrives with no Audience. The Audience leaving neither aborted the call nor reset its deadline.
    await driver.clock.advanceTo(start + 10_000);
    await held.hold.release();
    await flush();
    await driver.clock.advanceTo(start + 20_000);
    for (const memberId of everyone) {
      driver.host.setConnected(memberId, true);
    }
    await driver.clock.advanceTo(start + TURN_MS);
    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, 'Hello there', false, false, start + TURN_MS)]);
  });

  it('ENG-LIFE-07 ENG-SCR-06: when the Audience leaves before any verdict, the screening still reveals at its own deadline', async () => {
    const driver = await open({ seed: 164, moderator: neverSettles() });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);
    const everyone = humanIdsOf(driver.game);

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'Hello there');
    await driver.clock.advanceTo(start + 5_000);
    for (const memberId of everyone) {
      driver.host.setConnected(memberId, false);
    }
    await driver.clock.advanceTo(start + 20_000);
    for (const memberId of everyone) {
      driver.host.setConnected(memberId, true);
    }
    await driver.clock.advanceTo(start + 31_000);
    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, null, true, false, start + 31_000)]);
    expect(noticesOf(driver.host, speaker, 1)[1]).toEqual({ text: UNVERIFIED, level: 'warn' });
  });

  it('ENG-LIFE-07 ENG-SCR-01: an AI reply with an Audience goes through the same screening path as a human message', async () => {
    const scripted = createScriptedModerator({ kind: 'allow' });
    const brain = scriptedBrainFactory({ behaviors: { speak: { text: 'Hello there' }, statusVote: false } });
    const driver = await open({ seed: 165, moderator: scripted.moderator, brain: brain.factory, keep: 'ais' });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const humanMember = humanIdOf(driver.game, humanSeatsOf(driver.game)[0] ?? 0);

    expect(scripted.calls).toHaveLength(1);
    expect(nth(scripted.calls, 0).input).toMatchObject({ message: 'Hello there', speaker: codenameOf(driver.game, seat) });
    expect(nth(scripted.calls, 0).budgetMs).toBe(SCREEN_MS);
    await driver.clock.advanceTo(start + TURN_MS);
    expect(revealsOf(driver.host, humanMember)).toEqual([revealOf(seat, 'Hello there', false, false, start + TURN_MS)]);
  });
});

describe('ENG-SCR-10: every screening signal is aborted on completion, replacement, timeout, and abort', () => {
  it('ENG-SCR-10: a screening signal stays live until its verdict arrives, then aborts on completion', async () => {
    const held = holdThen({ kind: 'allow' });
    const driver = await open({ seed: 171, moderator: held.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'Hello there');
    expect(nth(held.calls, 0).signal.aborted).toBe(false);
    await held.hold.release();
    await flush();
    expect(nth(held.calls, 0).signal.aborted).toBe(true);
  });

  it('ENG-SCR-10 ENG-SCR-02: a replaced screening signal aborts at replacement, and the newer one stays live', async () => {
    const scripted = perCall([
      { kind: 'hang' },
      { kind: 'hang' },
    ]);
    const driver = await open({ seed: 172, moderator: scripted.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'First');
    expect(nth(scripted.calls, 0).signal.aborted).toBe(false);
    await driver.clock.advanceTo(start + 2_000);
    await say(driver, seat, 'Second');
    expect(nth(scripted.calls, 0).signal.aborted).toBe(true);
    expect(nth(scripted.calls, 1).signal.aborted).toBe(false);
  });

  it('ENG-SCR-10 ENG-SVC-09: a screening that reaches its deadline aborts its signal at that moment', async () => {
    const scripted = createScriptedModerator({ kind: 'hang' });
    const driver = await open({ seed: 173, moderator: scripted.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'Hello there');
    await driver.clock.advanceTo(start + 30_999);
    expect(nth(scripted.calls, 0).signal.aborted).toBe(false);
    await driver.clock.advanceTo(start + 31_000);
    expect(nth(scripted.calls, 0).signal.aborted).toBe(true);
  });

  it('ENG-SCR-10 ENG-LIFE-04: aborting the Game aborts the live screening signal, and no reveal follows', async () => {
    const scripted = createScriptedModerator({ kind: 'hang' });
    const driver = await open({ seed: 174, moderator: scripted.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'Hello there');
    driver.game.abort();
    expect(nth(scripted.calls, 0).signal.aborted).toBe(true);
    await driver.clock.advanceTo(start + 31_000);
    expect(revealsOf(driver.host, speaker)).toEqual([]);
  });

  it('ENG-SCR-10 ENG-LIFE-04 contrast: a verdict arriving after an abort has no effect and sends nothing', async () => {
    const held = holdThen({ kind: 'block', reason: 'Stop, now! Really.' });
    const driver = await open({ seed: 175, moderator: held.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'Hello there');
    driver.game.abort();
    await held.hold.release();
    await flush();
    await driver.clock.advanceTo(start + TURN_MS);
    expect(revealsOf(driver.host, speaker)).toEqual([]);
    expect(noticesOf(driver.host, speaker, 1)).toEqual([{ text: SENT, level: 'info' }]);
  });

  it('ENG-SCR-10 control: a wrapper that forwards a fresh signal fails the replacement abort check', async () => {
    const inner = perCall([{ kind: 'hang' }, { kind: 'hang' }]);
    // The wrapper hands the inner Moderator a signal that never aborts, so the inner call cannot see its replacement.
    const naive: Moderator = {
      screen: (input, budgetMs) =>
        inner.moderator.screen({ ...input, signal: new AbortController().signal }, budgetMs),
    };
    const driver = await open({ seed: 176, moderator: naive });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'First');
    await driver.clock.advanceTo(start + 2_000);
    await say(driver, seat, 'Second');
    // The real check expects `true` here. For this wrapper the signal stays live, so that check would fail.
    expect(nth(inner.calls, 0).signal.aborted).toBe(false);
  });
});

describe('ENG-SCR-04 and ENG-SCR-07: the strike notice is private and comes only at reveal', () => {
  it('ENG-SCR-04 ENG-SCR-07: the strike notice reaches only the speaker, and only at the reveal', async () => {
    const held = holdThen({ kind: 'block', reason: 'Stop, now! Really.' });
    const driver = await open({ seed: 181, moderator: held.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);
    const everyone = humanIdsOf(driver.game);

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'Hello there');
    await driver.clock.advanceTo(start + 5_000);
    await held.hold.release();
    await flush();
    expect(strikeReceivers(driver.host, everyone)).toEqual([]);

    await driver.clock.advanceTo(start + TURN_MS);
    expect(strikeReceivers(driver.host, everyone)).toEqual([speaker]);
    for (const memberId of everyone.filter((other) => other !== speaker)) {
      expect(noticesOf(driver.host, memberId, 1)).toEqual([]);
    }
  });

  it('ENG-SCR-04 control: a strike notice broadcast to every member is detected as a leak', async () => {
    const held = holdThen({ kind: 'block', reason: 'Stop, now! Really.' });
    const driver = await open({ seed: 182, moderator: held.moderator });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);
    const everyone = humanIdsOf(driver.game);
    const game = driver.game;
    const original = game['deliver'].bind(game);
    // Control: a naive deliver that also sends every strike notice to the other members.
    game['deliver'] = (memberId: string, message: ServerMessage): void => {
      original(memberId, message);
      if (message.t === 'notice' && message.text.startsWith(STRIKE_PREFIX)) {
        for (const other of driver.host.members()) {
          if (other !== memberId) {
            original(other, message);
          }
        }
      }
    };

    await driver.clock.advanceTo(start + 1_000);
    await say(driver, seat, 'Hello there');
    await driver.clock.advanceTo(start + 5_000);
    await held.hold.release();
    await flush();
    await driver.clock.advanceTo(start + TURN_MS);
    // The privacy assertion (only the speaker) must fail for this control, which leaks to the others.
    expect(strikeReceivers(driver.host, everyone)).toEqual(everyone);
    expect(strikeReceivers(driver.host, everyone)).not.toEqual([speaker]);
  });
});

describe('ENG-SCR-01 and ENG-SCR-06: the deadline is anchored at the screening start, not at the turn end', () => {
  it('ENG-SCR-01 ENG-SCR-06: a send made 10,000 ms into the turn reveals at its own start plus 30,000 ms', async () => {
    const driver = await open({ seed: 191, moderator: neverSettles() });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);

    await driver.clock.advanceTo(start + 10_000);
    await say(driver, seat, 'Hello there');
    await driver.clock.advanceTo(start + 39_999);
    expect(revealsOf(driver.host, speaker)).toEqual([]);
    expect(lastPubOf(driver.host, speaker).reviewing).toBe(true);

    await driver.clock.advanceTo(start + 40_000);
    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, null, true, false, start + 40_000)]);
    expect(noticesOf(driver.host, speaker, 1)[1]).toEqual({ text: UNVERIFIED, level: 'warn' });
  });

  it('ENG-SCR-01 control: a naive adapter that anchors the deadline at turn end reveals at +60,000, which the anchored check rejects', async () => {
    const driver = await open({ seed: 192, moderator: neverSettles() });
    const start = driver.clock.now();
    const seat = speakerOf(driver.game);
    const speaker = humanIdOf(driver.game, seat);
    // Control: the naive adapter starts its deadline at the turn end (+30,000 ms) instead of at the send.
    driver.game['screeningDeadlineAt'] = (): number => start + TURN_MS + SCREEN_MS;

    await driver.clock.advanceTo(start + 10_000);
    await say(driver, seat, 'Hello there');
    await driver.clock.advanceTo(start + 40_000);
    // The anchored check expects a reveal at +40,000 ms. The naive adapter has none yet, so that check fails for it.
    expect(revealsOf(driver.host, speaker)).toEqual([]);
    await driver.clock.advanceTo(start + 60_000);
    expect(revealsOf(driver.host, speaker)).toEqual([revealOf(seat, null, true, false, start + 60_000)]);
  });
});
