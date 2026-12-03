// A human opens every day when the AI are in disguise (build/19 section 2, build/03 section 7.1), the mirror of
// build/14 section 3 (tests/engine/ai-opens.test.ts). Offline, fake clock, seeded rng. No Math.random and no Date.now.
import { describe, expect, it } from 'vitest';
import { createMockBrainFactory } from '../../src/server/agents/mock-brain.js';
import { MockModerator } from '../../src/server/agents/mock-moderator.js';
import { speakingOrder } from '../../src/server/logic.js';
import { mulberry32 } from '../../src/shared/random.js';
import { createGame, playScripted, type GameDriver } from '../helpers/game-driver.js';

const GAME_TIMEOUT_MS = 300_000;
const GAME_STEPS = 40_000;

function table(seed: number): GameDriver {
  return createGame({
    mode: 'ai',
    humans: 4,
    ais: 2,
    seed,
    brain: createMockBrainFactory(mulberry32(seed + 101), { challenges: true }),
    moderator: new MockModerator(),
    config: { discussionRounds: 2, icebreaker: true, startWithDay: true },
  });
}

/** True when the plain rotation (no `canOpen`) would let an AI open Day 1: every seat is alive and the lowest one starts. */
function plainOpenerIsAI(seed: number): boolean {
  const seats = table(seed).game.snapshot().seats;
  const plain = speakingOrder(
    seats.map((seat) => seat.seat),
    1,
  );
  return seats[plain[0] ?? -1]?.isAI === true;
}

/**
 * Eight seeds: seven in a row, and the first seed after them whose table seats an AI where the plain rotation starts.
 * So the games below fail for at least one seed if `dayOrder` drops `canOpen` for the AI side.
 */
const SEEDS = ((): number[] => {
  const seeds = Array.from({ length: 7 }, (_, index) => 1_900 + index);
  let extra = 1_907;
  while (!plainOpenerIsAI(extra) && extra < 3_000) extra += 1;
  return [...seeds, extra];
})();

describe('AI in disguise: a human speaks first in the ice breaker and every discussion round', () => {
  for (const seed of SEEDS) {
    it(`seed ${seed}`, async () => {
      const driver = table(seed);
      // The first open turn of each day and round. Defences run in the trial and challenge answers while a
      // challenge is open, so neither is a discussion or ice breaker turn.
      const openers = new Map<string, number>();
      const play = await playScripted(driver, {
        scriptSeed: seed,
        maxSteps: GAME_STEPS,
        until: () => {
          const snap = driver.game.snapshot();
          const turn = snap.turn;
          if (snap.phase === 'day_discussion' && snap.challenge === null && turn !== null && turn.open) {
            const key = `${snap.dayNumber}|${snap.discussionRound}`;
            if (!openers.has(key)) openers.set(key, turn.speakerSeat);
          }
          return false;
        },
      });
      expect(play.outcome?.kind).toBe('game_over');
      expect(openers.has('1|0')).toBe(true);
      expect(openers.has('1|1')).toBe(true);
      const seats = driver.game.snapshot().seats;
      for (const [key, seat] of openers) {
        expect(seats[seat]?.isAI, `day|round ${key} opened by seat ${seat}`).toBe(false);
      }
    }, GAME_TIMEOUT_MS);
  }

  it('contrast: without the rule, an AI would open the Day 1 ice breaker for at least one of these seeds', () => {
    expect(SEEDS).toHaveLength(8);
    expect(SEEDS.some((seed) => plainOpenerIsAI(seed))).toBe(true);
  });
});
