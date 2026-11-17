// Linger after the discussion slot (02-rules-engine task 8.5). Covers ENG-LING-01 and ENG-LING-02, and the
// reaction Segment of the linger (ENG-REACT-01, ENG-REACT-03). Offline: the fake clock and the recording host
// from the game driver, scripted Brains, and scripted moderators. No Math.random and no Date.now.
//
// Timeline at pauseScale 1 (the same as turns.test.ts, with status reports on): discussion opens at 34,000 ms after the start, and each
// 10 s turn runs back to back. The last reveal of the slot is the moment the linger starts. The linger holds
// `readingMs(text)` scaled by pauseMs: 8,000 ms for a 100-character text, and the 6,000 ms minimum for a struck,
// passed, or silent message.
//
// The challenge answer (task 8.7) does not exist yet. Its linger uses the same helper, which the test calls
// with a challenge-shaped reveal through bracket access.

import { afterEach, describe, expect, it } from 'vitest';
import type { Game } from '../../src/server/game.js';
import { scriptedBrainFactory } from '../helpers/scripted-brain.js';
import { createScriptedModerator } from '../helpers/scripted-moderator.js';
import { settle } from '../helpers/fake-clock.js';
import { DEFAULT_START_MS, createGame, type GameDriver } from '../helpers/game-driver.js';
import type { Reveal } from '../../src/shared/protocol.js';
import { humanSeatsOf, killHumanSeats, killSeats } from '../helpers/engine-fixtures.js';

/** A 100-character message: readingMs = 3,000 + 50 × 100 = 8,000 ms (ENG-LING-01). */
const TEXT_100 = 'a'.repeat(100);
/** The minimum linger of ENG-LING-02, for a struck, passed, or silent message. */
const MINIMUM_MS = 6_000;
/** Discussion opens at this offset when pauseScale is 1. */
const DISCUSSION_AT = 34_000;
/** One regular turn of `turnSeconds` 10. */
const TURN_MS = 10_000;

const drivers: GameDriver[] = [];

afterEach(() => {
  for (const driver of drivers.splice(0)) {
    driver.game.abort();
  }
});

/** Builds one driver with icebreaker off and short turns. A test may override any part of the config. */
function build(options: {
  humans?: number;
  ais?: number;
  seed?: number;
  pauseScale?: number;
  discussionRounds?: number;
  aiText?: string | null;
  moderator?: Parameters<typeof createGame>[0]['moderator'];
  startWithDay?: boolean;
  challenges?: boolean;
}): GameDriver {
  const aiText = options.aiText ?? null;
  const driver = createGame({
    mode: 'ai',
    humans: options.humans ?? 4,
    ais: options.ais ?? 2,
    seed: options.seed ?? 1,
    pauseScale: options.pauseScale ?? 1,
    brain: scriptedBrainFactory({ behaviors: { speak: () => ({ text: aiText }), statusVote: () => false } }).factory,
    ...(options.moderator === undefined ? {} : { moderator: options.moderator }),
    config: {
      statusReports: true,
      icebreaker: false,
      turnSeconds: 10,
      discussionRounds: options.discussionRounds ?? 1,
      startWithDay: options.startWithDay ?? true,
      ...(options.challenges === undefined ? {} : { challenges: options.challenges }),
    },
  });
  drivers.push(driver);
  return driver;
}

/** Marks the given seats dead through the private table, as turns.test.ts does. */

/** True while the discussion slot shows a phase end, which only a linger sets in that phase. */
function lingering(driver: GameDriver): boolean {
  return driver.game.phase === 'day_discussion' && driver.game.snapshot().phaseEndsAt !== null;
}

/** The absolute time of the last reveal, which is the start of its linger. */
function revealedAt(driver: GameDriver): number {
  const reveal = driver.game.snapshot().lastReveal;
  if (reveal === null) {
    throw new Error('no reveal is visible');
  }
  return reveal.at;
}

describe('ENG-LING-01 and ENG-LING-02: the linger length after the last discussion reveal', () => {
  it('ENG-LING-01: a 100-character last message lingers for 8,000 ms before the accusations slot starts', async () => {
    const driver = build({ aiText: TEXT_100, challenges: false });
    killHumanSeats(driver);
    driver.run();
    // Two AI turns of 10 s, so the second one reveals its message at 54,000 ms.
    await driver.clock.advanceTo(DEFAULT_START_MS + DISCUSSION_AT + 2 * TURN_MS);
    expect(driver.game.snapshot().lastReveal?.text).toBe(TEXT_100);
    const lingerAt = revealedAt(driver);
    expect(lingerAt).toBe(DEFAULT_START_MS + 54_000);
    expect(driver.game.snapshot().phaseEndsAt).toBe(lingerAt + 8_000);

    await driver.clock.advanceTo(lingerAt + 7_999);
    expect(driver.game.phase).toBe('day_discussion');
    await driver.clock.advanceTo(lingerAt + 8_000);
    expect(driver.game.phase).toBe('day_accuse');
  });

  it('ENG-LING-02: a struck last message lingers for the 6,000 ms minimum', async () => {
    const moderator = createScriptedModerator({ kind: 'block', reason: 'Too loud' }).moderator;
    const driver = build({ aiText: TEXT_100, moderator });
    killHumanSeats(driver);
    driver.run();
    await driver.clock.advanceTo(DEFAULT_START_MS + DISCUSSION_AT + 2 * TURN_MS);
    const reveal = driver.game.snapshot().lastReveal;
    expect(reveal?.blocked).toBe(true);
    expect(reveal?.text).toBeNull();
    const lingerAt = revealedAt(driver);
    expect(driver.game.snapshot().phaseEndsAt).toBe(lingerAt + MINIMUM_MS);

    await driver.clock.advanceTo(lingerAt + MINIMUM_MS - 1);
    expect(driver.game.phase).toBe('day_discussion');
    await driver.clock.advanceTo(lingerAt + MINIMUM_MS);
    expect(driver.game.phase).toBe('day_accuse');
  });

  it('ENG-LING-02: a silent last message lingers for the 6,000 ms minimum', async () => {
    const driver = build({ aiText: null });
    killHumanSeats(driver);
    driver.run();
    await driver.clock.advanceTo(DEFAULT_START_MS + DISCUSSION_AT + 2 * TURN_MS);
    const reveal = driver.game.snapshot().lastReveal;
    expect(reveal?.passed).toBe(true);
    expect(reveal?.text).toBeNull();
    const lingerAt = revealedAt(driver);
    expect(driver.game.snapshot().phaseEndsAt).toBe(lingerAt + MINIMUM_MS);

    await driver.clock.advanceTo(lingerAt + MINIMUM_MS - 1);
    expect(driver.game.phase).toBe('day_discussion');
    await driver.clock.advanceTo(lingerAt + MINIMUM_MS);
    expect(driver.game.phase).toBe('day_accuse');
  });

  it('ENG-LING-01: the linger scales with pauseMs at pauseScale 0.5, so the 6,000 ms minimum becomes 3,000 ms', async () => {
    const driver = build({ aiText: null, pauseScale: 0.5 });
    killHumanSeats(driver);
    driver.run();
    // Intro 5,000 ms, status window 15,000 ms (not scaled), result hold 4,500 ms: discussion opens at 24,500 ms.
    await driver.clock.advanceTo(DEFAULT_START_MS + 24_500);
    expect(driver.game.snapshot().turn?.endsAt).toBe(DEFAULT_START_MS + 34_500);
    await driver.clock.advanceTo(DEFAULT_START_MS + 44_500);
    expect(driver.game.snapshot().phaseEndsAt).toBe(DEFAULT_START_MS + 47_500);

    await driver.clock.advanceTo(DEFAULT_START_MS + 47_499);
    expect(driver.game.phase).toBe('day_discussion');
    await driver.clock.advanceTo(DEFAULT_START_MS + 47_500);
    expect(driver.game.phase).toBe('day_accuse');
  });
});

describe('ENG-REACT-01 and ENG-REACT-03: the linger is a reaction Segment of its own', () => {
  it('ENG-REACT-01: a gesture during the linger is kept and published at its window boundary; one in the next accusation Segment is kept too', async () => {
    const driver = build({ aiText: null });
    const keep = humanSeatsOf(driver.game)[0];
    if (keep === undefined) throw new Error('a human is needed');
    killSeats(driver.game, humanSeatsOf(driver.game).filter((seat) => seat !== keep));
    driver.run();

    // Find the linger's start: the first instant the discussion slot shows a phase end.
    for (let step = 0; step < 200 && !lingering(driver); step += 1) {
      await driver.clock.advanceTo(driver.clock.now() + 1_000);
    }
    const lingerAt = driver.clock.now();
    expect(driver.game.phase).toBe('day_discussion');
    expect(driver.game.snapshot().phaseEndsAt).toBe(lingerAt + MINIMUM_MS);

    await driver.clock.advanceTo(lingerAt + 1_000);
    driver.sendAs(keep, { t: 'gesture', kind: 'thumbs_up' });
    await driver.clock.advanceTo(lingerAt + 4_000);
    const published = driver.host.messagesTo('h0', 'gesture').map((message) => message.gesture);
    expect(published).toEqual([{ fromSeat: keep, kind: 'thumbs_up', targetSeat: null, at: lingerAt + 4_000 }]);

    // Contrast: the accusation input round (task 9.1) opens its own Segment at its start, so a gesture there is kept
    // and published at that Segment's first window boundary.
    await driver.clock.advanceTo(lingerAt + MINIMUM_MS);
    expect(driver.game.phase).toBe('day_accuse');
    driver.sendAs(keep, { t: 'gesture', kind: 'thumbs_down' });
    await driver.clock.advanceTo(lingerAt + MINIMUM_MS + 4_000);
    expect(driver.host.messagesTo('h0', 'gesture').map((message) => message.gesture)).toEqual([
      { fromSeat: keep, kind: 'thumbs_up', targetSeat: null, at: lingerAt + 4_000 },
      { fromSeat: keep, kind: 'thumbs_down', targetSeat: null, at: lingerAt + MINIMUM_MS + 4_000 },
    ]);
  });
});

describe('ENG-LING-01: the linger measures the reveal it is given (the challenge-answer case)', () => {
  it('a challenge-shaped reveal of 100 characters lingers 8,000 ms, and a silent reveal lingers 6,000 ms', async () => {
    const driver = build({ aiText: TEXT_100, challenges: false });
    killHumanSeats(driver);
    driver.run();
    await driver.clock.advanceTo(DEFAULT_START_MS + 62_000);
    expect(driver.game.phase).toBe('day_accuse');

    const now = driver.clock.now();
    const [holder] = driver.aiSeats;
    if (holder === undefined) throw new Error('an AI seat is needed');
    const answer: Reveal = {
      seat: holder,
      text: TEXT_100,
      blocked: false,
      passed: false,
      pointAt: null,
      at: now,
      challengeTo: holder,
    };
    // The helper is private; the challenge answer (task 8.7) calls it with the reveal it shows.
    const first = driver.game['linger'](answer);
    expect(driver.game.snapshot().phaseEndsAt).toBe(now + 8_000);
    await driver.clock.advanceTo(now + 8_000);
    await first;
    await settle();

    const silent: Reveal = { ...answer, text: null, passed: true, at: now + 8_000 };
    const second = driver.game['linger'](silent);
    expect(driver.game.snapshot().phaseEndsAt).toBe(now + 8_000 + MINIMUM_MS);
    await driver.clock.advanceTo(now + 8_000 + MINIMUM_MS);
    await second;
  });
});
