// An AI opens every day when the humans are in disguise (build/14 section 3, build/03 section 7.1).
// Offline, fake clock, seeded rng. No Math.random and no Date.now.
import { describe, expect, it } from 'vitest';
import { createMockBrainFactory } from '../../src/server/agents/mock-brain.js';
import { MockModerator } from '../../src/server/agents/mock-moderator.js';
import { speakingOrder } from '../../src/server/logic.js';
import { mulberry32 } from '../../src/shared/random.js';
import { createGame, playScripted } from '../helpers/game-driver.js';

const GAME_TIMEOUT_MS = 300_000;
const GAME_STEPS = 40_000;

describe('speakingOrder with canOpen', () => {
  it('moves the start forward to the next seat that may open, wrapping', () => {
    const allowed = (seat: number): boolean => seat === 5 || seat === 7;
    expect(speakingOrder([0, 2, 5, 7], 1, allowed)).toEqual([5, 7, 0, 2]);
    expect(speakingOrder([0, 2, 5, 7], 4, allowed)).toEqual([7, 0, 2, 5]);
    expect(speakingOrder([0, 2, 5, 7], 5, allowed)).toEqual([5, 7, 0, 2]);
  });

  it('keeps the plain rotation when no seat may open', () => {
    expect(speakingOrder([0, 2], 2, () => false)).toEqual([2, 0]);
  });
});

describe('humans in disguise: an AI speaks first in the ice breaker and every discussion round', () => {
  for (let index = 0; index < 8; index += 1) {
    const seed = 1_400 + index;
    it(`seed ${seed}`, async () => {
      const driver = createGame({
        mode: 'humans',
        humans: 2,
        ais: 3,
        seed,
        brain: createMockBrainFactory(mulberry32(seed + 101), { challenges: true }),
        moderator: new MockModerator(),
        config: { discussionRounds: 2, icebreaker: true, startWithDay: true },
      });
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
        expect(seats[seat]?.isAI, `day|round ${key} opened by seat ${seat}`).toBe(true);
      }
    }, GAME_TIMEOUT_MS);
  }
});
