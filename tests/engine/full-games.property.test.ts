// Whole-game properties (02-rules-engine task 12.5). Covers ENG-SVC-04, ENG-TEST-02, ENG-TEST-10, and ENG-STAT-01.
// fast-check properties with at least 100 runs and a fixed seed, so each failure replays. Randomness comes only from
// fast-check and the seeded mulberry32. No Math.random and no Date.now.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createMockBrainFactory } from '../../src/server/agents/mock-brain.js';
import { MockModerator } from '../../src/server/agents/mock-moderator.js';
import type { GameConfig, InfiltratorSide } from '../../src/shared/protocol.js';
import { mulberry32 } from '../../src/shared/random.js';
import { createGame, playScripted, type GameDriver } from '../helpers/game-driver.js';
import { recordTrace, type Trace } from '../helpers/engine-controls.js';
import { oracleSeatsOf, winOracle } from '../helpers/engine-oracles.js';

/** The number of runs of each property. */
const RUNS = 100;

/** The fixed fast-check seed, so a failing run replays. */
const SEED = 20240611;

/** The per-property timeout, in milliseconds. */
const PROPERTY_TIMEOUT_MS = 900_000;

/** The step cap of one game in a property run. */
const GAME_STEPS = 40_000;

/** The shape of one generated table. */
interface TableParams {
  readonly mode: InfiltratorSide;
  readonly humans: number;
  readonly ais: number;
  readonly seed: number;
  readonly guardian: boolean;
  readonly examiner: boolean;
}

/** Builds a table from parameters, with the MockBrain and the MockModerator. Day first. */
function buildTable(params: TableParams): GameDriver {
  const config: Partial<GameConfig> = {
    enableGuardian: params.guardian,
    enableExaminer: params.examiner,
    startWithDay: true,
  };
  return createGame({
    mode: params.mode,
    humans: params.humans,
    ais: params.ais,
    seed: params.seed,
    brain: createMockBrainFactory(mulberry32(params.seed + 101), { challenges: true }),
    moderator: new MockModerator(),
    config,
  });
}

// Feature: 02-rules-engine, Property 8: Determinism
describe('ENG-SVC-04 Property 8: the same seed, services, and inputs give identical outbound traces, and another seed differs', () => {
  it('two games with the same seed send the same messages at the same times, and a different seed differs', async () => {
    const seeds = fc.record({
      mode: fc.constantFrom<InfiltratorSide>('ai', 'humans'),
      seed: fc.integer({ min: 1, max: 1_000_000 }),
    });
    await fc.assert(
      fc.asyncProperty(seeds, async ({ mode, seed }) => {
        const params: TableParams = {
          mode,
          humans: mode === 'ai' ? 3 : 1,
          ais: mode === 'ai' ? 1 : 3,
          seed,
          guardian: true,
          examiner: true,
        };
        const horizon = { scriptSeed: seed, maxSteps: GAME_STEPS, until: (game: GameDriver) => game.game.phase === 'day_result' };
        const traceOf = async (table: TableParams): Promise<Trace> => {
          const driver = buildTable(table);
          const trace = recordTrace(driver);
          await playScripted(driver, horizon);
          return trace;
        };
        const first = await traceOf(params);
        const second = await traceOf(params);
        expect(JSON.stringify(second)).toBe(JSON.stringify(first));
        const other = await traceOf({ ...params, seed: seed + 1 });
        expect(JSON.stringify(other)).not.toBe(JSON.stringify(first));
      }),
      { numRuns: RUNS, seed: SEED },
    );
  }, PROPERTY_TIMEOUT_MS);
});

// Feature: 02-rules-engine, Property 16: Complete games
describe('ENG-TEST-02 ENG-STAT-01 Property 16: a complete game reaches game over with the oracle winner, and its counts stay within the rules', () => {
  it('for generated tables and seeds, the game ends with the oracle winner, living counts never rise, and the counts stay within their bounds', async () => {
    const tables = fc.oneof(
      fc.record({
        mode: fc.constant<InfiltratorSide>('ai'),
        humans: fc.integer({ min: 3, max: 5 }),
        ais: fc.integer({ min: 1, max: 2 }),
      }),
      fc.record({
        mode: fc.constant<InfiltratorSide>('humans'),
        humans: fc.integer({ min: 1, max: 2 }),
        ais: fc.integer({ min: 3, max: 4 }),
      }),
    );
    const generated = fc.record({
      table: tables,
      seed: fc.integer({ min: 1, max: 1_000_000 }),
      guardian: fc.boolean(),
      examiner: fc.boolean(),
    });
    await fc.assert(
      fc.asyncProperty(generated, async ({ table, seed, guardian, examiner }) => {
        const params: TableParams = { ...table, seed, guardian, examiner };
        const driver = buildTable(params);
        let previousAlive = driver.game.snapshot().seats.filter((seat) => seat.alive).length;
        const handsByDay = new Map<string, string>();
        let lightsOn = 0;
        let lastPhase = '';
        const observe = (game: GameDriver): boolean => {
          const snap = game.game.snapshot();
          const alive = snap.seats.filter((seat) => seat.alive).length;
          // A living count never rises during a game.
          expect(alive).toBeLessThanOrEqual(previousAlive);
          previousAlive = alive;
          // The report budget stays between zero and its limit of two.
          expect(snap.statusReportsRemaining).toBeGreaterThanOrEqual(0);
          expect(snap.statusReportsRemaining).toBeLessThanOrEqual(2);
          // A hand, once shown for a seat in a day, never changes.
          for (const hand of snap.vote.hands) {
            const key = `${snap.dayNumber}:${hand.seat}`;
            const voters = JSON.stringify(hand.voters);
            const seen = handsByDay.get(key);
            if (seen !== undefined) {
              expect(voters).toBe(seen);
            }
            handsByDay.set(key, voters);
          }
          if (snap.phase === 'lights_on' && lastPhase !== 'lights_on') {
            lightsOn += 1;
          }
          lastPhase = snap.phase;
          return false;
        };
        const play = await playScripted(driver, { scriptSeed: seed, maxSteps: GAME_STEPS, until: observe });
        expect(play.outcome?.kind).toBe('game_over');
        const snap = driver.game.snapshot();
        if (play.outcome?.kind === 'game_over') {
          expect(play.outcome.winner).toBe(winOracle(oracleSeatsOf(driver)));
        }
        // At most one blackout erase per blackout, and at most one vote elimination per day.
        const blackoutDeaths = snap.seats.filter((seat) => seat.eliminatedBy === 'blackout').length;
        const voteDeaths = snap.seats.filter((seat) => seat.eliminatedBy === 'vote').length;
        expect(blackoutDeaths).toBeLessThanOrEqual(lightsOn);
        expect(voteDeaths).toBeLessThanOrEqual(snap.dayNumber);
      }),
      { numRuns: RUNS, seed: SEED },
    );
  }, PROPERTY_TIMEOUT_MS);
});
