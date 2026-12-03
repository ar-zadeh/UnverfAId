// Speaking turns, drafts, and discussion rounds (02-rules-engine task 8.1). Covers ENG-TURN-01 to 10,
// ENG-TRANS-05, ENG-AI-01, ENG-AI-02, ENG-AI-06, ENG-AI-08, ENG-LIFE-01, ENG-LIFE-06, ENG-LIFE-07,
// ENG-LIFE-08, ENG-RULE-01, and ENG-SCR-09. Offline: a fake clock, a recording host, scripted Brains,
// and seeded mulberry32. No Math.random and no Date.now. Expected texts and times are literals from the
// requirements (ENG-TURN-03, ENG-TURN-04, ENG-SCR-04) and from the timing brief (turnSeconds 30 s,
// DRAFT_SETTLE_MS 1,200 ms, and the 2,000 ms cap of the AI budget margin).
//
// Timeline used by every discussion test, which turns status reports on (they are off by default). Day 1 never holds
// the status vote (build/03 section 5), so the first turn opens when the 10,000 ms intro ends, 10,000 ms after the
// start. Each later turn opens when the previous one reveals, 30,000 ms later.
//
// Private machinery is reached by bracket access, the same way status-vote.test.ts does it. The
// `killSeats` helper edits a seat record of the private table, and `spyQueue` wraps the private `queue`
// step to read the messages that reach the pending slot and when. Every accepted case has a contrasting
// case, and the privacy and latency checks each have a failing control.

import { afterEach, describe, expect, it } from 'vitest';
import type { Game } from '../../src/server/game.js';
import type { PublicState, Reveal, ServerMessage } from '../../src/shared/protocol.js';
import { settle, type FakeClock } from '../helpers/fake-clock.js';
import type { RecordingHost } from '../helpers/recording-host.js';
import { createGame, DEFAULT_START_MS, type CreateGameOptions, type GameDriver } from '../helpers/game-driver.js';
import { scriptedBrainFactory, type BrainCall, type ScriptedBrainFactory, type ScriptedBrainHandle, type ScriptedOutcome } from '../helpers/scripted-brain.js';
import { createDriverRegistry, humanIdOf, humanIdsOf, humanSeatsOf, holdUntilDayTwo, killAiSeats, killHumanSeats, killSeats, lastPubOf, livingCodenamesOf, noticesOf, nth, publicStatesOf, revealsOf, spyQueue, type QueueCall } from '../helpers/engine-fixtures.js';

/** A driver with the status vote on (off by default). The vote is held from Day 2, so Day 1's times below do not include it. */
function voteGame(options: CreateGameOptions): GameDriver {
  return drivers.track(createGame({ ...options, config: { statusReports: true, ...options.config } }));
}
/** The turn length of `turnSeconds` 30. */
const TURN_MS = 30_000;
/** The first discussion turn opens this long after the start: the intro, with no status vote on Day 1. */
const DISCUSSION_MS = 10_000;
/** DRAFT_SETTLE_MS (build/03 section 19). */
const SETTLE_MS = 1_200;
/** The challenge answer length of `challengeSeconds` 10 in the tests below. */
const CHALLENGE_MS = 10_000;

/** Notice texts (build/03 section 4 and section 18, ENG-TURN-03, ENG-TURN-04, ENG-SCR-04). */
const SENT = 'Sent. The table sees it when your turn ends, and you can still edit it until then.';
const UPDATED = 'Updated. The table sees this version when your turn ends.';
const NOT_YOUR_TURN = 'Not your turn yet. Keep typing; send when the turn comes to you.';
const TOO_LATE = 'Too late: your turn is over.';
const ONLY_DURING = 'You can only send during your speaking turn.';

const drivers = createDriverRegistry();

afterEach(() => {
  drivers.abortAll();
});

/** A notice as a test reads it: its text and level. */
interface Notice {
  readonly text: string;
  readonly level: string;
}

/** The scripted Brain handle at `index` of the factory's creation order (ascending AI seats). */
function handleAt(scripted: ScriptedBrainFactory, index: number): ScriptedBrainHandle {
  return nth(scripted.brains, index);
}

/** The calls of one Brain method, in call order. */
function callsOf(handle: ScriptedBrainHandle, method: BrainCall['method']): BrainCall[] {
  return handle.calls.filter((call) => call.method === method);
}

/** Marks the given seats dead through the private table. The Game reads `alive` from that record. */

/**
 * Builds a driver, applies `prepare` before the Game starts, starts it, and advances to the first
 * discussion turn. The clock is at the first turn's open when this returns.
 */
async function discussion(
  options: CreateGameOptions,
  prepare: (driver: GameDriver) => void = () => {},
): Promise<GameDriver> {
  const driver = voteGame(options);
  prepare(driver);
  void driver.run();
  await driver.advanceToPhase('day_discussion');
  return driver;
}

/** The latest private state one member received. */
function lastPriv(host: RecordingHost, memberId: string): Extract<ServerMessage, { t: 'state' }>['priv'] {
  const states = host.messagesTo(memberId, 'state');
  const last = states[states.length - 1];
  if (last === undefined) {
    throw new Error(`no state reached ${memberId}`);
  }
  return last.priv;
}

/**
 * The turns one member saw open, in order. A turn is identified by its absolute end time, so the state pushes
 * of its open and close are one entry. Reveal pushes have no turn, and they are skipped.
 */
function openedTurns(host: RecordingHost, memberId: string): { seat: number; endsAt: number }[] {
  const turns: { seat: number; endsAt: number }[] = [];
  for (const pub of publicStatesOf(host, memberId)) {
    if (pub.currentSpeakerSeat === null || pub.turnEndsAt === null) {
      continue;
    }
    if (turns.some((turn) => turn.endsAt === pub.turnEndsAt)) {
      continue;
    }
    turns.push({ seat: pub.currentSpeakerSeat, endsAt: pub.turnEndsAt });
  }
  return turns;
}

/** Message counts per member, for the "who received anything new" checks. */
function countsOf(host: RecordingHost, memberIds: readonly string[]): Record<string, number> {
  return Object.fromEntries(memberIds.map((memberId) => [memberId, host.messagesTo(memberId).length]));
}

/** The members that received at least one message since `before` was taken. */
function receivedSince(host: RecordingHost, memberIds: readonly string[], before: Record<string, number>): string[] {
  return memberIds.filter((memberId) => host.messagesTo(memberId).length > (before[memberId] ?? 0));
}

/** A Brain answer that arrives `ms` after the call, on the fake clock of `world`. Null text is silence. */
interface ClockRef {
  clock: FakeClock | null;
}

function answerAfter(world: ClockRef, ms: number, text: string | null): ScriptedOutcome<'speak'> {
  return () =>
    new Promise<{ text: string | null }>((resolve) => {
      world.clock?.after(ms, () => resolve({ text }));
    });
}

/** A `speak` behavior the test releases by hand, so the answer arrives at a chosen moment. */
function gatedSpeak(): { outcome: ScriptedOutcome<'speak'>; release: (text: string | null) => void } {
  let settleAnswer: (value: { text: string | null }) => void = () => {};
  const outcome: ScriptedOutcome<'speak'> = () =>
    new Promise<{ text: string | null }>((resolve) => {
      settleAnswer = resolve;
    });
  return { outcome, release: (text) => settleAnswer({ text }) };
}

/**
 * The reveals that happened before `endsAt`. A reveal carries the server time it was sent (`at`), so a reveal
 * whose `at` is before the turn's end was published early. Used by the latency-masking check and its control.
 */
function earlyReveals(host: RecordingHost, memberIds: readonly string[], endsAt: number): Reveal[] {
  return memberIds.flatMap((memberId) => revealsOf(host, memberId)).filter((reveal) => reveal.at < endsAt);
}

/** The members whose receipts show something that the speaker alone should see. Used by the privacy check. */
function leakedTo(host: RecordingHost, others: readonly string[], before: Record<string, number>): string[] {
  return receivedSince(host, others, before);
}

describe('ENG-TURN-01 and ENG-TURN-02: a turn lasts its full length for everyone', () => {
  it('ENG-TURN-01 ENG-TURN-02: a human turn opens with its end time and reveals only at turnEndsAt', async () => {
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 21, config: { icebreaker: false } }, killAiSeats);
    const start = driver.clock.now();
    expect(start).toBe(DEFAULT_START_MS + DISCUSSION_MS);

    const seats = humanSeatsOf(driver.game);
    const first = nth(seats, 0);
    expect(driver.game.snapshot().turn).toMatchObject({
      speakerSeat: first,
      endsAt: start + TURN_MS,
      open: true,
      pendingText: null,
    });
    // Every member gets the same public turn fields, and the upcoming list names the seats still to speak.
    for (const memberId of humanIdsOf(driver.game)) {
      const pub = lastPubOf(driver.host, memberId);
      expect(pub.currentSpeakerSeat).toBe(first);
      expect(pub.turnEndsAt).toBe(start + TURN_MS);
      expect(pub.upcomingSpeakers).toEqual(seats.slice(1));
    }

    driver.sendAs(first, { t: 'say', text: 'hello there' });
    // The verdict's promise chain drains before the clock moves (the fake clock only drains between timers).
    await settle();
    await driver.clock.advanceTo(start + TURN_MS - 1);
    expect(humanIdsOf(driver.game).flatMap((memberId) => revealsOf(driver.host, memberId))).toEqual([]);

    await driver.clock.advanceTo(start + TURN_MS);
    // The default Moderator allows every message, so the reveal carries the text (ENG-SCR-07).
    expect(revealsOf(driver.host, humanIdOf(driver.game, first))).toEqual([
      { seat: first, text: 'hello there', blocked: false, passed: false, pointAt: null, at: start + TURN_MS },
    ]);
    driver.host.assertNoSchemaErrors();
  });

  it('ENG-TURN-02 control: a reveal sent before turnEndsAt is caught by the early-reveal check', async () => {
    const driver = voteGame({ mode: 'ai', humans: 4, ais: 2, seed: 21 });
    killAiSeats(driver);
    const game = driver.game;
    // Harness: the first turn's wait resolves at once, which is the early publication this control must catch.
    const original = game['waitUntil'].bind(game);
    let shortened = false;
    game['waitUntil'] = (deadline: number) => {
      if (!shortened && game.snapshot().turn?.endsAt === deadline) {
        shortened = true;
        return Promise.resolve();
      }
      return original(deadline);
    };
    void driver.run();
    await driver.advanceToPhase('day_discussion');
    await settle();

    const start = DEFAULT_START_MS + DISCUSSION_MS;
    const early = earlyReveals(driver.host, humanIdsOf(driver.game), start + TURN_MS);
    expect(early.length).toBeGreaterThan(0);
    expect(early[0]).toMatchObject({ at: start });
  });

  it('ENG-TURN-02 ENG-TURN-07: an AI turn queues its answer at once and reveals only at turnEndsAt', async () => {
    const scripted = scriptedBrainFactory({ behaviors: { speak: { text: 'hello there' }, statusVote: false } });
    let queued: QueueCall[] = [];
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 22, brain: scripted.factory }, (d) => {
      killHumanSeats(d);
      queued = spyQueue(d);
    });
    const start = driver.clock.now();
    const aiSeat = nth(driver.aiSeats, 0);

    expect(queued).toEqual([{ text: 'hello there', source: 'ai', at: start }]);
    await driver.clock.advanceTo(start + TURN_MS - 1);
    expect(humanIdsOf(driver.game).flatMap((memberId) => revealsOf(driver.host, memberId))).toEqual([]);
    await driver.clock.advanceTo(start + TURN_MS);
    expect(revealsOf(driver.host, humanIdOf(driver.game, nth(humanSeatsOf(driver.game), 0)))).toEqual([
      { seat: aiSeat, text: 'hello there', blocked: false, passed: false, pointAt: null, at: start + TURN_MS },
    ]);
  });
});

describe('ENG-TURN-03 and ENG-TURN-06: explicit sends, notices, and private acknowledgments', () => {
  it('ENG-TURN-03: the first explicit send gets the sent notice and a private state, and nobody else hears of it', async () => {
    let queued: QueueCall[] = [];
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 23 }, (d) => {
      killAiSeats(d);
      queued = spyQueue(d);
    });
    const start = driver.clock.now();
    const seat = nth(humanSeatsOf(driver.game), 0);
    const speaker = humanIdOf(driver.game, seat);
    const others = humanIdsOf(driver.game).filter((memberId) => memberId !== speaker);
    const othersBefore = countsOf(driver.host, others);
    driver.sendAs(seat, { t: 'say', text: 'hello there' });

    expect(noticesOf(driver.host, speaker, 1)).toEqual([{ text: SENT, level: 'info' }]);
    expect(lastPriv(driver.host, speaker)).toMatchObject({ submitted: true, sentText: 'hello there' });
    expect(queued).toEqual([{ text: 'hello there', source: 'explicit', at: start }]);
    // The acknowledgment and the private state reach the speaker only.
    expect(receivedSince(driver.host, others, othersBefore)).toEqual([]);
    for (const memberId of others) {
      expect(noticesOf(driver.host, memberId, 1)).toEqual([]);
    }
    driver.host.assertNoSchemaErrors();
  });

  it('ENG-TURN-03 contrast: a second explicit send in the same turn gets the updated notice and replaces the text', async () => {
    let queued: QueueCall[] = [];
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 23 }, (d) => {
      killAiSeats(d);
      queued = spyQueue(d);
    });
    const first = nth(humanSeatsOf(driver.game), 0);
    const speaker = humanIdOf(driver.game, first);

    driver.sendAs(first, { t: 'say', text: 'hello there' });
    driver.sendAs(first, { t: 'say', text: 'second thought' });

    expect(noticesOf(driver.host, speaker, 1)).toEqual([
      { text: SENT, level: 'info' },
      { text: UPDATED, level: 'info' },
    ]);
    expect(queued.map((call) => call.text)).toEqual(['hello there', 'second thought']);
    expect(lastPriv(driver.host, speaker)).toMatchObject({ submitted: true, sentText: 'second thought' });
  });

  it('ENG-TURN-03 control: a state pushed to everyone is caught by the private-acknowledgment check', async () => {
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 23 }, killAiSeats);
    const first = nth(humanSeatsOf(driver.game), 0);
    const speaker = humanIdOf(driver.game, first);
    const others = humanIdsOf(driver.game).filter((memberId) => memberId !== speaker);

    // Real code: the explicit send pushes to the speaker only, so no other member is touched.
    const beforeReal = countsOf(driver.host, others);
    driver.sendAs(first, { t: 'say', text: 'hello there' });
    expect(leakedTo(driver.host, others, beforeReal)).toEqual([]);

    // Harness: the same send, but the state goes to everyone. The check must flag every other member.
    const broadcastDriver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 23 }, killAiSeats);
    const game = broadcastDriver.game;
    game['pushStateTo'] = (): void => game.push();
    const broadcastSeat = nth(humanSeatsOf(broadcastDriver.game), 0);
    const broadcastOthers = humanIdsOf(broadcastDriver.game).filter((memberId) => memberId !== humanIdOf(broadcastDriver.game, broadcastSeat));
    const beforeControl = countsOf(broadcastDriver.host, broadcastOthers);
    broadcastDriver.sendAs(broadcastSeat, { t: 'say', text: 'hello there' });
    expect(leakedTo(broadcastDriver.host, broadcastOthers, beforeControl)).toEqual(broadcastOthers);
  });

  it('ENG-TURN-06: text that cleans to nothing never takes back the pending message', async () => {
    let queued: QueueCall[] = [];
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 24 }, (d) => {
      killAiSeats(d);
      queued = spyQueue(d);
    });
    const seats = humanSeatsOf(driver.game);
    const first = nth(seats, 0);
    const second = nth(seats, 1);
    const start = driver.clock.now();

    driver.sendAs(first, { t: 'say', text: 'keep me' });
    await settle();
    await driver.clock.advanceTo(start + 2_000);
    driver.sendAs(first, { t: 'say', text: '   ' });
    await driver.clock.advanceTo(start + 3_000);
    driver.sendAs(first, { t: 'say', text: '!!!' });
    expect(queued.map((call) => call.text)).toEqual(['keep me']);
    expect(noticesOf(driver.host, humanIdOf(driver.game, first), 1)).toEqual([{ text: SENT, level: 'info' }]);

    // At the buzzer the pending message is still the one revealed, so the reveal carries its text.
    await driver.clock.advanceTo(start + TURN_MS);
    expect(revealsOf(driver.host, humanIdOf(driver.game, first))).toEqual([
      { seat: first, text: 'keep me', blocked: false, passed: false, pointAt: null, at: start + TURN_MS },
    ]);

    // Contrast: a turn where only punctuation is sent has nothing pending, so it reveals as passed.
    await driver.clock.advanceTo(start + TURN_MS + 1_000);
    driver.sendAs(second, { t: 'say', text: '!!!' });
    await driver.clock.advanceTo(start + 2 * TURN_MS);
    expect(revealsOf(driver.host, humanIdOf(driver.game, second))).toEqual([
      { seat: first, text: 'keep me', blocked: false, passed: false, pointAt: null, at: start + TURN_MS },
      { seat: second, text: null, blocked: false, passed: true, pointAt: null, at: start + 2 * TURN_MS },
    ]);
    expect(queued.map((call) => call.text)).toEqual(['keep me']);
  });
});

describe('ENG-TURN-04: the three rejection notices and their precedence', () => {
  it('ENG-TURN-04: a send during the status vote gets only the speaking-turn notice; the same seat is heard in its discussion turn', async () => {
    // The first status vote is the Day 2 morning, so Day 1 and its blackout are short holds. Every human sends
    // during the vote, because the Day 2 speaking order is known only when the discussion opens.
    const driver = voteGame({ mode: 'ai', humans: 4, ais: 2, seed: 25 });
    killAiSeats(driver);
    holdUntilDayTwo(driver);
    void driver.run();
    await driver.advanceToPhase('day_status_vote');
    expect(driver.game.snapshot().dayNumber).toBe(2);

    for (const seat of humanSeatsOf(driver.game)) {
      driver.sendAs(seat, { t: 'say', text: 'too early' });
      expect(noticesOf(driver.host, humanIdOf(driver.game, seat), 1)).toEqual([{ text: ONLY_DURING, level: 'warn' }]);
    }

    await driver.advanceToPhase('day_discussion');
    const first = driver.game.snapshot().turn?.speakerSeat;
    if (first === undefined) {
      throw new Error('the first Day 2 turn did not open');
    }
    const speaker = humanIdOf(driver.game, first);
    driver.sendAs(first, { t: 'say', text: 'now' });
    expect(noticesOf(driver.host, speaker, 1)).toEqual([
      { text: ONLY_DURING, level: 'warn' },
      { text: SENT, level: 'info' },
    ]);
  });

  it('ENG-TURN-04: the current speaker after input close gets "too late", ahead of its later round slot', async () => {
    let queued: QueueCall[] = [];
    const driver = await discussion(
      { mode: 'ai', humans: 4, ais: 2, seed: 26, config: { discussionRounds: 2 } },
      (d) => {
        killAiSeats(d);
        queued = spyQueue(d);
      },
    );
    const start = driver.clock.now();
    const first = nth(humanSeatsOf(driver.game), 0);
    const speaker = humanIdOf(driver.game, first);

    // Contrast: the speaker sends while its turn is open, and the send is accepted.
    await driver.clock.advanceTo(start + TURN_MS - 1);
    driver.sendAs(first, { t: 'say', text: 'in time' });
    expect(noticesOf(driver.host, speaker, 1)).toEqual([{ text: SENT, level: 'info' }]);

    // The clock reaches the buzzer before its timer runs. The turn is closed, and the seat is also upcoming
    // in round 2. The closed turn wins, so the answer is "too late".
    driver.clock.setNowWithoutTimers(start + TURN_MS);
    expect(lastPubOf(driver.host, speaker).upcomingSpeakers).toContain(first);
    driver.sendAs(first, { t: 'say', text: 'too slow' });
    expect(noticesOf(driver.host, speaker, 1)).toEqual([
      { text: SENT, level: 'info' },
      { text: TOO_LATE, level: 'warn' },
    ]);
    expect(queued.map((call) => call.text)).toEqual(['in time']);
    await driver.clock.drainDueTimers();
  });

  it('ENG-TURN-04: a seat that is upcoming gets "not your turn yet"; in its own turn the same send is accepted', async () => {
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 27 }, killAiSeats);
    const start = driver.clock.now();
    const seats = humanSeatsOf(driver.game);
    const seatTwo = nth(seats, 1);
    const speaker = humanIdOf(driver.game, seatTwo);

    driver.sendAs(seatTwo, { t: 'say', text: 'too eager' });
    expect(noticesOf(driver.host, speaker, 1)).toEqual([{ text: NOT_YOUR_TURN, level: 'warn' }]);

    await driver.clock.advanceTo(start + TURN_MS + 1_000);
    driver.sendAs(seatTwo, { t: 'say', text: 'my turn' });
    expect(noticesOf(driver.host, speaker, 1)).toEqual([
      { text: NOT_YOUR_TURN, level: 'warn' },
      { text: SENT, level: 'info' },
    ]);
  });

  it('ENG-TURN-04: a seat whose slot is used is "too late" during another turn; in its own turn the send is accepted', async () => {
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 28, config: { icebreaker: false, challenges: false } }, killAiSeats);
    const start = driver.clock.now();
    const first = nth(humanSeatsOf(driver.game), 0);
    const second = nth(humanSeatsOf(driver.game), 1);
    const speaker = humanIdOf(driver.game, first);

    driver.sendAs(first, { t: 'say', text: 'mine' });
    await settle();
    expect(noticesOf(driver.host, speaker, 1)).toEqual([{ text: SENT, level: 'info' }]);

    // Seat two has the floor. Seat one has no slot left in this one-round discussion. Its own turn already
    // revealed its allowed message, so it gets no strike.
    await driver.clock.advanceTo(start + TURN_MS + 1_000);
    expect(driver.game.snapshot().turn?.speakerSeat).toBe(second);
    driver.sendAs(first, { t: 'say', text: 'late' });
    expect(noticesOf(driver.host, speaker, 1)).toEqual([
      { text: SENT, level: 'info' },
      { text: TOO_LATE, level: 'warn' },
    ]);
  });

  it('ENG-TURN-04 ENG-LIFE-10: an eliminated seat gets only the speaking-turn notice, while a living seat is accepted', async () => {
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 29 }, (d) => {
      killAiSeats(d);
      killSeats(d.game, [nth(humanSeatsOf(d.game), 1)]);
    });
    const [, eliminated] = humanSeatsOf(driver.game);
    const eliminatedSeat = nth(humanSeatsOf(driver.game), 1);
    const eliminatedId = humanIdOf(driver.game, eliminatedSeat);
    const living = nth(humanSeatsOf(driver.game), 0);

    driver.sendAs(eliminatedSeat, { t: 'say', text: 'ghost' });
    expect(noticesOf(driver.host, eliminatedId, 1)).toEqual([{ text: ONLY_DURING, level: 'warn' }]);

    driver.sendAs(living, { t: 'say', text: 'alive' });
    expect(noticesOf(driver.host, humanIdOf(driver.game, living), 1)).toEqual([{ text: SENT, level: 'info' }]);
  });

  it('ENG-TURN-04 precedence: an eliminated upcoming seat gets the speaking-turn notice, not "not your turn"', async () => {
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 30 }, killAiSeats);
    const start = driver.clock.now();
    const seats = humanSeatsOf(driver.game);
    const seatTwo = nth(seats, 1);
    const speaker = humanIdOf(driver.game, seatTwo);

    // Seat two is upcoming. It dies before it sends, so the eliminated rule decides.
    await driver.clock.advanceTo(start + 1_000);
    expect(lastPubOf(driver.host, humanIdOf(driver.game, nth(humanSeatsOf(driver.game), 0))).upcomingSpeakers).toContain(seatTwo);
    killSeats(driver.game, [seatTwo]);
    driver.sendAs(seatTwo, { t: 'say', text: 'too late to matter' });
    expect(noticesOf(driver.host, speaker, 1)).toEqual([{ text: ONLY_DURING, level: 'warn' }]);
  });

  it('ENG-TURN-04 contrast: the same upcoming seat, still alive, gets "not your turn yet"', async () => {
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 30 }, killAiSeats);
    const start = driver.clock.now();
    const seatTwo = nth(humanSeatsOf(driver.game), 1);
    await driver.clock.advanceTo(start + 1_000);
    driver.sendAs(seatTwo, { t: 'say', text: 'still here' });
    expect(noticesOf(driver.host, humanIdOf(driver.game, seatTwo), 1)).toEqual([{ text: NOT_YOUR_TURN, level: 'warn' }]);
  });

  it('ENG-TURN-04 ENG-LIFE-09: invalid drafts are silent, in and out of turn', async () => {
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 31, config: { icebreaker: false } }, killAiSeats);
    const start = driver.clock.now();
    const seats = humanSeatsOf(driver.game);
    const first = nth(seats, 0);
    const second = nth(seats, 1);

    driver.sendAs(second, { t: 'say', text: 'upcoming draft', auto: true });
    await driver.clock.advanceTo(start + TURN_MS + 1_000);
    driver.sendAs(first, { t: 'say', text: 'completed draft', auto: true });
    await driver.clock.advance(SETTLE_MS * 3);
    for (const memberId of humanIdsOf(driver.game)) {
      expect(noticesOf(driver.host, memberId, 1)).toEqual([]);
    }
    // Contrast: an explicit send from the seat whose slot is used is refused with a notice.
    driver.sendAs(first, { t: 'say', text: 'refused' });
    expect(noticesOf(driver.host, humanIdOf(driver.game, first), 1)).toEqual([{ text: TOO_LATE, level: 'warn' }]);
  });
});

describe('ENG-TURN-05 and ENG-TURN-06: drafts, settling, and the buzzer', () => {
  it('ENG-TURN-05: a draft settles after DRAFT_SETTLE_MS, queues silently, and updates only the speaker', async () => {
    let queued: QueueCall[] = [];
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 32 }, (d) => {
      killAiSeats(d);
      queued = spyQueue(d);
    });
    const start = driver.clock.now();
    const first = nth(humanSeatsOf(driver.game), 0);
    const speaker = humanIdOf(driver.game, first);
    const others = humanIdsOf(driver.game).filter((memberId) => memberId !== speaker);

    await driver.clock.advanceTo(start + 2_000);
    const before = countsOf(driver.host, others);
    driver.sendAs(first, { t: 'say', text: 'draft one', auto: true });
    expect(noticesOf(driver.host, speaker, 1)).toEqual([]);

    await driver.clock.advanceTo(start + 2_000 + SETTLE_MS - 1);
    expect(queued).toEqual([]);
    expect(lastPriv(driver.host, speaker).submitted).toBe(false);

    await driver.clock.advanceTo(start + 2_000 + SETTLE_MS);
    expect(queued).toEqual([{ text: 'draft one', source: 'draft', at: start + 3_200 }]);
    // A settled draft sends nothing, not even a state to the speaker: "Sent" shows only after an explicit send (G queueDraft).
    expect(lastPriv(driver.host, speaker)).toMatchObject({ submitted: false, sentText: null });
    expect(noticesOf(driver.host, speaker, 1)).toEqual([]);
    expect(receivedSince(driver.host, others, before)).toEqual([]);
  });

  it('ENG-TURN-05 contrast: a draft that changes restarts its settle timer, so the first text is never queued', async () => {
    let queued: QueueCall[] = [];
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 32 }, (d) => {
      killAiSeats(d);
      queued = spyQueue(d);
    });
    const start = driver.clock.now();
    const first = nth(humanSeatsOf(driver.game), 0);

    driver.sendAs(first, { t: 'say', text: 'a', auto: true });
    await driver.clock.advanceTo(start + 1_000);
    driver.sendAs(first, { t: 'say', text: 'ab', auto: true });
    // The first draft would have settled at 1,200 ms; the change at 1,000 ms restarts the timer to 2,200 ms.
    await driver.clock.advanceTo(start + 1_000 + SETTLE_MS - 1);
    expect(queued).toEqual([]);
    await driver.clock.advanceTo(start + 1_000 + SETTLE_MS);
    expect(queued).toEqual([{ text: 'ab', source: 'draft', at: start + 1_000 + SETTLE_MS }]);
  });

  it('ENG-TURN-08 ENG-TURN-05: at the buzzer an unsettled draft replaces what was queued, silently', async () => {
    let queued: QueueCall[] = [];
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 33 }, (d) => {
      killAiSeats(d);
      queued = spyQueue(d);
    });
    const start = driver.clock.now();
    const first = nth(humanSeatsOf(driver.game), 0);
    const speaker = humanIdOf(driver.game, first);

    driver.sendAs(first, { t: 'say', text: 'queued' });
    await driver.clock.advanceTo(start + TURN_MS - 500);
    driver.sendAs(first, { t: 'say', text: 'last words', auto: true });
    expect(queued.map((call) => call.text)).toEqual(['queued']);

    await driver.clock.advanceTo(start + TURN_MS);
    expect(queued).toEqual([
      { text: 'queued', source: 'explicit', at: start + 0 },
      { text: 'last words', source: 'draft', at: start + TURN_MS },
    ]);
    // The reveal is allowed, so the speaker gets no strike notice. The last words are the revealed text.
    expect(noticesOf(driver.host, speaker, 1)).toEqual([{ text: SENT, level: 'info' }]);
    expect(revealsOf(driver.host, speaker)).toEqual([
      { seat: first, text: 'last words', blocked: false, passed: false, pointAt: null, at: start + TURN_MS },
    ]);
  });

  it('ENG-TURN-06: an explicit send replaces a waiting draft and cancels its settle timer', async () => {
    let queued: QueueCall[] = [];
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 34 }, (d) => {
      killAiSeats(d);
      queued = spyQueue(d);
    });
    const start = driver.clock.now();
    const first = nth(humanSeatsOf(driver.game), 0);

    driver.sendAs(first, { t: 'say', text: 'typing', auto: true });
    // Turn timer and settle timer.
    expect(driver.clock.pendingCount()).toBe(2);
    // The explicit send arrives before the draft settles at 1,200 ms, so it clears the draft.
    await driver.clock.advanceTo(start + 500);
    driver.sendAs(first, { t: 'say', text: 'final' });
    // The explicit send cancelled the settle timer. Two timers remain: the turn's, and the screening deadline
    // that the explicit text started.
    expect(driver.clock.pendingCount()).toBe(2);
    await driver.clock.advanceTo(start + 500 + SETTLE_MS);
    expect(queued.map((call) => call.text)).toEqual(['final']);

    await driver.clock.advanceTo(start + TURN_MS);
    expect(queued.map((call) => call.text)).toEqual(['final']);
  });

  it('ENG-TURN-06: a draft typed after an explicit send replaces it once it settles', async () => {
    let queued: QueueCall[] = [];
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 34 }, (d) => {
      killAiSeats(d);
      queued = spyQueue(d);
    });
    const start = driver.clock.now();
    const first = nth(humanSeatsOf(driver.game), 0);

    driver.sendAs(first, { t: 'say', text: 'first' });
    await driver.clock.advanceTo(start + 5_000);
    driver.sendAs(first, { t: 'say', text: 'second', auto: true });
    await driver.clock.advanceTo(start + 5_000 + SETTLE_MS);
    expect(queued).toEqual([
      { text: 'first', source: 'explicit', at: start },
      { text: 'second', source: 'draft', at: start + 5_000 + SETTLE_MS },
    ]);
  });

  it('ENG-LIFE-06: abort cancels a waiting draft settle timer and sends nothing more', async () => {
    let queued: QueueCall[] = [];
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 35 }, (d) => {
      killAiSeats(d);
      queued = spyQueue(d);
    });
    const start = driver.clock.now();
    const first = nth(humanSeatsOf(driver.game), 0);

    driver.sendAs(first, { t: 'say', text: 'pending', auto: true });
    await driver.clock.advanceTo(start + 500);
    const sent = driver.host.publicLog.length;
    driver.game.abort();
    expect(driver.clock.pendingCount()).toBe(0);
    await driver.clock.advance(TURN_MS);
    expect(queued).toEqual([]);
    expect(driver.host.publicLog.length).toBe(sent);
  });
});

describe('ENG-TURN-09 and ENG-TURN-10: silence, passed turns, and the strike notice', () => {
  it('ENG-TURN-10 ENG-SCR-04: a silent turn reveals passed with no notice; a turn that sends reveals its text with no strike notice', async () => {
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 36 }, killAiSeats);
    const start = driver.clock.now();
    const firstSeat = nth(humanSeatsOf(driver.game), 0);
    const secondSeat = nth(humanSeatsOf(driver.game), 1);
    const firstId = humanIdOf(driver.game, firstSeat);
    const secondId = humanIdOf(driver.game, secondSeat);

    // The first speaker sends nothing.
    await driver.clock.advanceTo(start + TURN_MS);
    expect(revealsOf(driver.host, firstId)).toEqual([
      { seat: firstSeat, text: null, blocked: false, passed: true, pointAt: null, at: start + TURN_MS },
    ]);
    expect(noticesOf(driver.host, firstId, 1)).toEqual([]);

    // The second speaker sends. Its message is allowed, so it reveals the text and the speaker gets no notice
    // other than the sent acknowledgment.
    await driver.clock.advanceTo(start + TURN_MS + 1_000);
    driver.sendAs(secondSeat, { t: 'say', text: 'hi' });
    await driver.clock.advanceTo(start + 2 * TURN_MS - 1);
    expect(noticesOf(driver.host, secondId, 1)).toEqual([{ text: SENT, level: 'info' }]);

    await driver.clock.advanceTo(start + 2 * TURN_MS);
    expect(noticesOf(driver.host, secondId, 1)).toEqual([{ text: SENT, level: 'info' }]);
    expect(noticesOf(driver.host, firstId, 1)).toEqual([]);
    expect(revealsOf(driver.host, secondId)[1]).toEqual({
      seat: secondSeat,
      text: 'hi',
      blocked: false,
      passed: false,
      pointAt: null,
      at: start + 2 * TURN_MS,
    });
  });
});

describe('ENG-TURN-07, ENG-AI-01, ENG-AI-02, ENG-TRANS-05: the AI speaker', () => {
  it('ENG-AI-01 ENG-TURN-07: the speak context has the base and turn fields, a 28,000 ms budget, and a rendered transcript', async () => {
    const scripted = scriptedBrainFactory({ behaviors: { speak: { text: null }, statusVote: false } });
    const driver = await discussion(
      { mode: 'ai', humans: 4, ais: 2, seed: 37, brain: scripted.factory, config: { icebreaker: false } },
      killHumanSeats,
    );
    const start = driver.clock.now();
    const aiSeat = nth(driver.aiSeats, 0);

    const calls = callsOf(handleAt(scripted, 0), 'speak');
    expect(calls).toHaveLength(1);
    const call = nth(calls, 0);
    expect(Object.keys(call.ctx).sort()).toEqual([
      'allies',
      'day',
      'living',
      'maxChars',
      'othersLines',
      'round',
      'signal',
      'totalRounds',
      'transcript',
    ]);
    expect(call.ctx).toMatchObject({ round: 1, totalRounds: 1, maxChars: 240, day: 1, allies: [] });
    expect(call.ctx.living).toEqual(livingCodenamesOf(driver.game));
    // The signal aborts when the call completes (ENG-AI-02), so it is read after the answer.
    expect(call.ctx.signal).toBeInstanceOf(AbortSignal);
    expect(typeof call.ctx.transcript).toBe('string');
    expect(call.ctx.signal.aborted).toBe(true);
    // The turn is 30,000 ms: min(2,000 ms, 3,000 ms) comes off it.
    expect(call.budgetMs).toBe(28_000);
    expect(driver.game.snapshot().turn?.speakerSeat).toBe(aiSeat);
    expect(start).toBe(DEFAULT_START_MS + DISCUSSION_MS);
  });

  it('ENG-AI-02 contrast: a 10-second turn gets a 9,000 ms budget, and a defence context has no discussion-only keys', async () => {
    const scripted = scriptedBrainFactory({ behaviors: { speak: { text: null }, statusVote: false } });
    const driver = await discussion(
      { mode: 'ai', humans: 4, ais: 2, seed: 37, brain: scripted.factory, config: { turnSeconds: 10, icebreaker: false } },
      killHumanSeats,
    );
    const call = nth(callsOf(handleAt(scripted, 0), 'speak'), 0);
    // 10 % of 10,000 ms is 1,000 ms, which is less than the 2,000 ms cap.
    expect(call.budgetMs).toBe(9_000);
    expect('defending' in call.ctx).toBe(false);
    expect('suspects' in call.ctx).toBe(false);
    expect('challenge' in call.ctx).toBe(false);
    expect('icebreaker' in call.ctx).toBe(false);
    expect(driver.game.snapshot().turn?.endsAt).toBe(driver.clock.now() + 10_000);
  });

  it('ENG-TURN-07: the answer is cleaned and queued like a human message; blank text is silence', async () => {
    const answers: { text: string | null }[] = [{ text: 'Hello  there!' }, { text: '   ' }];
    let next = 0;
    const scripted = scriptedBrainFactory({
      behaviors: {
        speak: () => {
          const answer = answers[next];
          next += 1;
          return answer ?? { text: null };
        },
        statusVote: false,
      },
    });
    let queued: QueueCall[] = [];
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 38, brain: scripted.factory }, (d) => {
      killHumanSeats(d);
      queued = spyQueue(d);
    });
    const start = driver.clock.now();
    const [firstAi, secondAi] = driver.aiSeats;

    // Cleaning removes the punctuation the table does not keep, and the queue holds the cleaned text.
    expect(queued).toEqual([{ text: 'hello there', source: 'ai', at: start }]);
    await driver.clock.advanceTo(start + TURN_MS);
    await driver.clock.advanceTo(start + 2 * TURN_MS);
    expect(queued).toHaveLength(1);
    expect(revealsOf(driver.host, humanIdOf(driver.game, nth(humanSeatsOf(driver.game), 0)))).toEqual([
      { seat: firstAi, text: 'hello there', blocked: false, passed: false, pointAt: null, at: start + TURN_MS },
      { seat: secondAi, text: null, blocked: false, passed: true, pointAt: null, at: start + 2 * TURN_MS },
    ]);
  });

  it('ENG-AI-02 ENG-AI-05: an answer that arrives after its 28,000 ms budget is silence, and the call is aborted', async () => {
    const world: ClockRef = { clock: null };
    const scripted = scriptedBrainFactory({ behaviors: { speak: answerAfter(world, 29_000, 'too slow'), statusVote: false } });
    let queued: QueueCall[] = [];
    const driver = voteGame({ mode: 'ai', humans: 4, ais: 2, seed: 39, brain: scripted.factory });
    world.clock = driver.clock;
    killHumanSeats(driver);
    queued = spyQueue(driver);
    void driver.run();
    await driver.advanceToPhase('day_discussion');
    const start = driver.clock.now();

    await driver.clock.advanceTo(start + 28_000);
    expect(nth(callsOf(handleAt(scripted, 0), 'speak'), 0).signal.aborted).toBe(true);
    await driver.clock.advanceTo(start + TURN_MS);
    expect(queued).toEqual([]);
    expect(revealsOf(driver.host, humanIdOf(driver.game, nth(humanSeatsOf(driver.game), 0)))[0]).toMatchObject({ passed: true, blocked: false });
  });

  it('ENG-AI-02 contrast: an answer at 27,000 ms, inside the budget, is queued and its signal is still live', async () => {
    const world: ClockRef = { clock: null };
    const scripted = scriptedBrainFactory({ behaviors: { speak: answerAfter(world, 27_000, 'On time'), statusVote: false } });
    let queued: QueueCall[] = [];
    const driver = voteGame({ mode: 'ai', humans: 4, ais: 2, seed: 39, brain: scripted.factory });
    world.clock = driver.clock;
    killHumanSeats(driver);
    queued = spyQueue(driver);
    void driver.run();
    await driver.advanceToPhase('day_discussion');
    const start = driver.clock.now();

    await driver.clock.advanceTo(start + 26_999);
    expect(nth(callsOf(handleAt(scripted, 0), 'speak'), 0).signal.aborted).toBe(false);
    await driver.clock.advanceTo(start + 27_000);
    expect(queued).toEqual([{ text: 'on time', source: 'ai', at: start + 27_000 }]);
    // The answer completed the call, so its signal is now aborted (ENG-AI-02).
    expect(nth(callsOf(handleAt(scripted, 0), 'speak'), 0).signal.aborted).toBe(true);
  });

  it('ENG-LIFE-08 ENG-TURN-07: AI queueing broadcasts nothing; only the turn open and the reveal are pushed', async () => {
    const gate = gatedSpeak();
    const scripted = scriptedBrainFactory({ behaviors: { speak: gate.outcome, statusVote: false } });
    let queued: QueueCall[] = [];
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 40, brain: scripted.factory }, (d) => {
      killHumanSeats(d);
      queued = spyQueue(d);
    });
    const start = driver.clock.now();
    const members = humanIdsOf(driver.game);
    const before = countsOf(driver.host, members);

    await driver.clock.advanceTo(start + 1_000);
    gate.release('hello there');
    await settle();
    expect(queued).toEqual([{ text: 'hello there', source: 'ai', at: start + 1_000 }]);
    expect(receivedSince(driver.host, members, before)).toEqual([]);
  });

  it('ENG-AI-08: an eliminated AI speaker gets no effect from its late answer', async () => {
    const gate = gatedSpeak();
    const scripted = scriptedBrainFactory({ behaviors: { speak: gate.outcome, statusVote: false } });
    let queued: QueueCall[] = [];
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 41, brain: scripted.factory }, (d) => {
      killHumanSeats(d);
      queued = spyQueue(d);
    });
    const start = driver.clock.now();
    const speaker = nth(driver.aiSeats, 0);

    await driver.clock.advanceTo(start + 1_000);
    killSeats(driver.game, [speaker]);
    gate.release('too late to matter');
    await settle();
    expect(queued).toEqual([]);
  });

  it('ENG-AI-08 contrast: the same late answer from a living AI speaker is queued', async () => {
    const gate = gatedSpeak();
    const scripted = scriptedBrainFactory({ behaviors: { speak: gate.outcome, statusVote: false } });
    let queued: QueueCall[] = [];
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 41, brain: scripted.factory }, (d) => {
      killHumanSeats(d);
      queued = spyQueue(d);
    });
    const start = driver.clock.now();

    await driver.clock.advanceTo(start + 1_000);
    gate.release('in time');
    await settle();
    expect(queued).toEqual([{ text: 'in time', source: 'ai', at: start + 1_000 }]);
  });

  it('ENG-AI-06 ENG-LIFE-07: with no Audience an AI turn starts no call, runs its full clock, and reveals passed; calls resume at the next turn', async () => {
    const scripted = scriptedBrainFactory({ behaviors: { speak: { text: 'Hello' }, statusVote: false } });
    const driver = voteGame({ mode: 'ai', humans: 4, ais: 2, seed: 42, brain: scripted.factory });
    killHumanSeats(driver);
    const members = humanIdsOf(driver.game);
    for (const memberId of members) {
      driver.host.setConnected(memberId, false);
    }
    void driver.run();
    await driver.advanceToPhase('day_discussion');
    const start = driver.clock.now();
    const firstAi = nth(driver.aiSeats, 0);
    const firstMember = nth(members, 0);

    await driver.clock.advanceTo(start + 20_000);
    expect(callsOf(handleAt(scripted, 0), 'speak')).toHaveLength(0);
    driver.host.setConnected(firstMember, true);

    await driver.clock.advanceTo(start + TURN_MS);
    expect(callsOf(handleAt(scripted, 0), 'speak')).toHaveLength(0);
    expect(revealsOf(driver.host, firstMember)).toEqual([
      { seat: firstAi, text: null, blocked: false, passed: true, pointAt: null, at: start + TURN_MS },
    ]);

    // The Audience is back, so the next turn's AI makes its call.
    await driver.clock.advanceTo(start + 2 * TURN_MS);
    expect(callsOf(handleAt(scripted, 1), 'speak')).toHaveLength(1);
  });

  it('ENG-TRANS-05: the speak context carries a rendered transcript that shows the previous turn', async () => {
    const scripted = scriptedBrainFactory({ behaviors: { speak: { text: null }, statusVote: false } });
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 43, brain: scripted.factory, config: { icebreaker: false } }, killHumanSeats);
    const start = driver.clock.now();
    const firstAi = nth(driver.aiSeats, 0);
    const codenameOf = (seat: number): string => {
      const found = driver.game.snapshot().seats.find((record) => record.seat === seat);
      if (found === undefined) {
        throw new Error(`no seat ${seat}`);
      }
      return found.codename;
    };

    // The first AI is silent. Its line reaches the second AI's transcript at the second turn's open.
    await driver.clock.advanceTo(start + TURN_MS);
    const second = nth(callsOf(handleAt(scripted, 1), 'speak'), 0);
    expect(typeof second.ctx.transcript).toBe('string');
    expect(second.ctx.transcript).toContain(`${codenameOf(firstAi)}: (said nothing)`);

    // Contrast: the first AI's own first call saw no earlier line.
    const first = nth(callsOf(handleAt(scripted, 0), 'speak'), 0);
    expect(first.ctx.transcript).not.toContain(`${codenameOf(firstAi)}: (said nothing)`);
  });

  it('ENG-TURN-09 defence and icebreaker turns pass their own context fields to speak', async () => {
    const scripted = scriptedBrainFactory({ behaviors: { speak: { text: null }, statusVote: false } });
    const driver = voteGame({ mode: 'ai', humans: 4, ais: 2, seed: 44, brain: scripted.factory });
    const game = driver.game;
    // Harness: the discussion slot stops at the trial phase, so the test can call one turn of each kind.
    game['discussion'] = async (): Promise<void> => {
      game['enterPhase']('day_trial');
      await game['parkUntilEnd']();
    };
    void driver.run();
    await driver.advanceToPhase('day_trial');
    const start = driver.clock.now();

    game['runTurn'](nth(driver.aiSeats, 0), 'defence', TURN_MS, { suspects: ['Cedar'] }).catch(() => undefined);
    await driver.clock.advance(1);
    const defence = nth(callsOf(handleAt(scripted, 0), 'speak'), 0);
    expect(defence.ctx).toMatchObject({ defending: true, suspects: ['Cedar'] });
    expect('icebreaker' in defence.ctx).toBe(false);
    expect('challenge' in defence.ctx).toBe(false);

    await driver.clock.advanceTo(start + TURN_MS);
    game['runTurn'](nth(driver.aiSeats, 1), 'icebreaker', TURN_MS, { icebreaker: 'Name a dish you hate' }).catch(
      () => undefined,
    );
    await driver.clock.advance(1);
    const icebreaker = nth(callsOf(handleAt(scripted, 1), 'speak'), 0);
    expect(icebreaker.ctx).toMatchObject({ icebreaker: 'Name a dish you hate' });
    expect('defending' in icebreaker.ctx).toBe(false);
    expect('suspects' in icebreaker.ctx).toBe(false);
  });

  it('ENG-TURN-09 challenge answers: the challenge context reaches speak, the turn lasts challengeSeconds, and the reveal names the holder', async () => {
    const scripted = scriptedBrainFactory({ behaviors: { speak: { text: null }, statusVote: false } });
    const driver = voteGame({ mode: 'ai', humans: 4, ais: 2, seed: 45, brain: scripted.factory });
    const game = driver.game;
    game['discussion'] = async (): Promise<void> => {
      game['enterPhase']('day_trial');
      await game['parkUntilEnd']();
    };
    void driver.run();
    await driver.advanceToPhase('day_trial');
    const start = driver.clock.now();
    const holder = nth(humanSeatsOf(driver.game), 0);

    game['runTurn'](nth(driver.aiSeats, 0), 'challenge', CHALLENGE_MS, {
      challenge: { holderSeat: holder, to: 'Ash', message: 'Explain yourself' },
    }).catch(() => undefined);
    await driver.clock.advance(1);
    const call = nth(callsOf(handleAt(scripted, 0), 'speak'), 0);
    expect(call.ctx).toMatchObject({ challenge: { to: 'Ash', message: 'Explain yourself' } });
    // The holder's seat is for the Transcript and the reveal only; the Brain gets the message and its codename.
    expect(JSON.stringify(call.ctx)).not.toContain('holderSeat');
    expect(game.snapshot().turn).toMatchObject({ endsAt: start + CHALLENGE_MS });

    await driver.clock.advanceTo(start + CHALLENGE_MS);
    const reveal = nth(revealsOf(driver.host, humanIdOf(driver.game, holder)), 0);
    expect(reveal).toMatchObject({ challengeTo: holder, at: start + CHALLENGE_MS });
  });

  it('ENG-TURN-09 contrast: a discussion reveal carries no challengeTo field', async () => {
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 45 }, killAiSeats);
    const start = driver.clock.now();
    await driver.clock.advanceTo(start + TURN_MS);
    const reveal = nth(revealsOf(driver.host, nth(humanIdsOf(driver.game), 0)), 0);
    expect('challengeTo' in reveal).toBe(false);
  });
});

describe('ENG-RULE-01 and ENG-LIFE-01: discussion rounds and skipped seats', () => {
  it('ENG-RULE-01 ENG-TURN-01: each round is one pass over the living seats in order; the loop then reaches the accusations slot', async () => {
    const driver = await discussion(
      { mode: 'ai', humans: 4, ais: 2, seed: 46, config: { discussionRounds: 2, icebreaker: false } },
      killAiSeats,
    );
    const start = driver.clock.now();
    const seats = humanSeatsOf(driver.game);
    const first = nth(humanIdsOf(driver.game), 0);
    // The last turn ends at 8 x 30,000 ms. Its reveal is silent (no human sends), so the discussion slot then lingers
    // for the 6,000 ms minimum (ENG-LING-02). The accusations slot starts at 246,000 ms, not at 240,000 ms.
    await driver.clock.advance(8 * TURN_MS + 5_999);
    expect(openedTurns(driver.host, first).map((turn) => turn.seat)).toEqual([
      ...seats,
      ...seats,
    ]);
    expect(driver.game.phase).toBe('day_discussion');
    await driver.clock.advance(1);
    expect(driver.game.phase).toBe('day_accuse');
    expect(driver.game.snapshot().upcomingSpeakers).toEqual([]);
    expect(start).toBe(DEFAULT_START_MS + DISCUSSION_MS);
  });

  it('ENG-RULE-01: a seat that dies before its turn is skipped when reached', async () => {
    const driver = await discussion({ mode: 'ai', humans: 4, ais: 2, seed: 47, config: { icebreaker: false } }, killAiSeats);
    const start = driver.clock.now();
    const seats = humanSeatsOf(driver.game);
    const dead = nth(seats, 1);
    const survivor = nth(humanIdsOf(driver.game), 0);

    // Seat two is upcoming when seat one speaks. It dies before its turn, so its turn is skipped.
    await driver.clock.advanceTo(start + 1_000);
    killSeats(driver.game, [dead]);
    await driver.clock.advance(4 * TURN_MS);
    expect(openedTurns(driver.host, survivor).map((turn) => turn.seat)).toEqual(seats.filter((seat) => seat !== dead));
    expect(driver.game.phase).toBe('day_accuse');
  });
});
