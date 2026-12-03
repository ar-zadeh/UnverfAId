// Whole-game privacy (02-rules-engine task 12.6). Covers ENG-PRIV-01 to 05, ENG-TRANS-03, ENG-LIFE-08, ENG-TEST-06,
// ENG-TEST-07, and ENG-TEST-10 (Property 13).
// After every clock step, each member's latest state matches the 01-contracts observation of the snapshot. A planted
// sentinel reaches only its permitted recipient. The failing controls of tests/helpers/engine-controls.ts are each
// rejected by the same check. Offline, fake clock, seeded rng, MockBrain, scripted humans. No Math.random and no Date.now.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createMockBrainFactory } from '../../src/server/agents/mock-brain.js';
import { MockModerator } from '../../src/server/agents/mock-moderator.js';
import type { GameConfig, InfiltratorSide, SnapshotSeat } from '../../src/shared/protocol.js';
import { mulberry32 } from '../../src/shared/random.js';
import { stepDiscrepancies } from '../helpers/engine-oracles.js';
import {
  checkNoEarlyReveal,
  checkNoEarlyRoles,
  checkNoEarlyWinner,
  checkNoLeak,
  earlyRevealControl,
  earlyWinnerControl,
  leakControl,
  recordTrace,
  type Trace,
} from '../helpers/engine-controls.js';
import { QUIET_CONFIG, lastState, quietBrainFactory } from '../helpers/engine-fixtures.js';
import { createGame, playScripted, type GameDriver } from '../helpers/game-driver.js';

/** The number of runs of Property 13. */
const RUNS = 100;

/** The fixed fast-check seed, so a failing run replays. */
const SEED = 20240613;

/** The per-property timeout, in milliseconds. */
const TIMEOUT_MS = 900_000;

/** The sentinel of this file. It is a string no rule or word of the table uses. Lowercase, because every message is (build/19). */
const SENTINEL = 'privatesentinel13';

/** Builds a table in mode `mode` with the MockBrain and MockModerator, day first. */
function tableFor(mode: InfiltratorSide, seed: number, config: Partial<GameConfig> = {}): GameDriver {
  return createGame({
    mode,
    humans: mode === 'ai' ? 4 : 2,
    ais: mode === 'ai' ? 2 : 4,
    seed,
    brain: createMockBrainFactory(mulberry32(seed + 101), { challenges: true }),
    moderator: new MockModerator(),
    config: { ...QUIET_CONFIG, startWithDay: true, ...config },
  });
}

/** Runs a game with the scripted humans to the end of its first blackout, checking every step. */
async function playChecked(mode: InfiltratorSide, seed: number): Promise<{ trace: Trace; problems: string[]; driver: GameDriver }> {
  const driver = tableFor(mode, seed);
  const trace = recordTrace(driver);
  const problems: string[] = [];
  await playScripted(driver, {
    scriptSeed: seed,
    maxSteps: 40_000,
    until: (game) => {
      problems.push(...stepDiscrepancies(game.game.snapshot(), game.host));
      return game.game.phase === 'lights_on';
    },
  });
  return { trace, problems, driver };
}

// Feature: 02-rules-engine, Property 13: Whole-game privacy
describe('ENG-PRIV-01 ENG-PRIV-02 ENG-PRIV-05 ENG-TEST-06 Property 13: whole-game privacy holds at every step of a generated game', () => {
  it('each state matches the observation oracle after every step, and no winner or role is disclosed early', async () => {
    const generated = fc.record({ mode: fc.constantFrom<InfiltratorSide>('ai', 'humans'), seed: fc.integer({ min: 1, max: 1_000_000 }) });
    await fc.assert(
      fc.asyncProperty(generated, async ({ mode, seed }) => {
        const { trace, problems } = await playChecked(mode, seed);
        expect(problems).toEqual([]);
        expect(checkNoEarlyWinner(trace)).toEqual([]);
        expect(checkNoEarlyRoles(trace)).toEqual([]);
      }),
      { numRuns: RUNS, seed: SEED },
    );
  }, TIMEOUT_MS);
});

describe('ENG-PRIV-03 and ENG-PRIV-04: scheduled private facts reach only their recipients', () => {
  it('a blackout signal goes only to Infiltrators, and an examination notice goes only to the Examiner', async () => {
    const { trace, driver } = await playChecked('humans', 41);
    const roleOf = new Map(driver.game.snapshot().seats.filter((seat) => seat.humanId !== null).map((seat) => [seat.humanId ?? '', seat.role]));
    for (const entry of trace) {
      if (entry.message.t === 'blackout_signal') {
        expect(roleOf.get(entry.memberId)).toBe('infiltrator');
      }
    }
    expect(trace.filter((entry) => entry.message.t === 'blackout_signal').length).toBeGreaterThan(0);
  });

  it('contrast: the examination wording reaches only the Examiner member', async () => {
    const driver = tableFor('ai', 43);
    const trace = recordTrace(driver);
    await playScripted(driver, {
      scriptSeed: 43,
      maxSteps: 40_000,
      until: (game) => game.game.phase === 'lights_on',
    });
    const examiner = driver.game.snapshot().seats.find((seat) => seat.role === 'examiner');
    for (const entry of trace) {
      if (entry.message.t === 'notice' && entry.message.text.startsWith('Examination result:')) {
        expect(entry.memberId).toBe(examiner?.humanId);
      }
    }
  });
});

describe('ENG-PRIV-01 and ENG-LIFE-08: a planted sentinel stays with its speaker until the reveal', () => {
  it('a draft that carries the sentinel reaches only its speaker before the reveal, and the reveal then makes it public', async () => {
    const driver = tableFor('humans', 47);
    const trace = recordTrace(driver);
    void driver.run();
    await driver.advanceToPhase('day_discussion');
    const humans = new Set(driver.game.snapshot().seats.filter((seat) => seat.humanId !== null).map((seat) => seat.seat));
    for (let step = 0; step < 4000 && !humans.has(driver.game.snapshot().turn?.speakerSeat ?? -1); step += 1) {
      await driver.clock.advance(1_000);
    }
    const speaker = driver.game.snapshot().turn?.speakerSeat ?? -1;
    const memberId = driver.game.snapshot().seats[speaker]?.humanId ?? '';
    driver.game.handle(memberId, { t: 'say', text: `${SENTINEL} is my line`, auto: true });
    await driver.clock.advance(3_000);
    for (let step = 0; step < 4000 && !trace.some((entry) => entry.message.t === 'reveal' && entry.message.reveal.seat === speaker); step += 1) {
      await driver.clock.advance(1_000);
    }
    const revealAt = trace.findIndex((entry) => entry.message.t === 'reveal' && entry.message.reveal.seat === speaker);
    expect(revealAt).toBeGreaterThanOrEqual(0);
    expect(checkNoLeak(trace.slice(0, revealAt), SENTINEL, [memberId])).toEqual([]);
    // Contrast: once revealed, the sentinel reaches the other members, so the same check reports it.
    expect(checkNoLeak(trace, SENTINEL, [memberId]).length).toBeGreaterThan(0);
  });
});

describe('ENG-TEST-06 ENG-PRIV-01 ENG-AI-02: sentinels in personas and Brain notes reach no message', () => {
  const PERSONA_SENTINEL = 'PERSONASENTINEL13';
  const NOTES_SENTINEL = 'NOTESSENTINEL13';

  /** A table whose personas carry the persona sentinel and whose Brains hand back speech with the notes sentinel attached. */
  function sentinelTable(seed: number): { driver: GameDriver; seenPersonas: string[] } {
    const seenPersonas: string[] = [];
    const inner = quietBrainFactory({
      // A speech result that carries an extra `notes` key: the Game accepts only { text } and must never forward the rest.
      speak: () => ({ text: 'A plain line.', notes: NOTES_SENTINEL }) as never,
    });
    const driver = createGame({
      mode: 'ai',
      humans: 4,
      ais: 2,
      seed,
      personas: {
        create: (count) =>
          Array.from({ length: count }, () => ({
            vibe: PERSONA_SENTINEL,
            style: PERSONA_SENTINEL,
            typing: { lowercase: false, ellipses: false, emoji: false, typos: false } as never,
          })),
      },
      brain: (identity, config, table, model) => {
        seenPersonas.push(identity.persona.vibe);
        return inner(identity, config, table, model);
      },
      config: { ...QUIET_CONFIG, startWithDay: true },
    });
    return { driver, seenPersonas };
  }

  it('a persona handed to a Brain and notes returned by a Brain appear in no message to any member', async () => {
    const { driver, seenPersonas } = sentinelTable(61);
    const trace = recordTrace(driver);
    await playScripted(driver, { scriptSeed: 61, maxSteps: 40_000, until: (game) => game.game.phase === 'lights_on' });
    // The persona did reach the Brains, so the absence below is not because it was never used.
    expect(seenPersonas.length).toBeGreaterThan(0);
    expect(seenPersonas.every((vibe) => vibe === PERSONA_SENTINEL)).toBe(true);
    expect(checkNoLeak(trace, PERSONA_SENTINEL, [])).toEqual([]);
    expect(checkNoLeak(trace, NOTES_SENTINEL, [])).toEqual([]);
    expect(trace.some((entry) => entry.message.t === 'reveal')).toBe(true);
  });

  it('contrast: the same check does find a sentinel that is spoken in public', async () => {
    const { driver } = sentinelTable(61);
    const trace = recordTrace(driver);
    await playScripted(driver, { scriptSeed: 61, maxSteps: 40_000, until: (game) => game.game.phase === 'lights_on' });
    const leaked = leakControl(trace, PERSONA_SENTINEL, 'h1', driver.clock.now());
    expect(checkNoLeak(leaked, PERSONA_SENTINEL, []).length).toBeGreaterThan(0);
  });
});

describe('ENG-PRIV-05 and ENG-TEST-07: the final disclosure and the failing controls', () => {
  it('after game over the disclosure is the same on every later state push, and a snapshot copy is isolated', async () => {
    const driver = createGame({
      mode: 'ai',
      humans: 3,
      ais: 1,
      seed: 53,
      brain: quietBrainFactory(),
      config: { ...QUIET_CONFIG, startWithDay: false },
    });
    void driver.run();
    await driver.advanceToPhase('blackout');
    // Test-only: the whole Infiltrator side is removed before the lights come on, so the Hunters win.
    for (const seat of driver.game.snapshot().seats.filter((entry) => entry.role === 'infiltrator')) {
      driver.game['table'].seats[seat.seat] = { ...seat, alive: false, eliminatedBy: 'vote' };
    }
    await driver.advanceToPhase('game_over');
    const final = lastState(driver.host, 'h0');
    driver.game.pushStateTo('h0');
    expect(lastState(driver.host, 'h0')).toEqual(final);

    const copy = driver.game.snapshot();
    copy.phase = 'intro';
    expect(driver.game.snapshot().phase).toBe('game_over');
  });

  it('the early reveal, the early winner, the leaking narration, and the leaked sentinel are each rejected by their check', async () => {
    const driver = tableFor('ai', 59);
    const trace = recordTrace(driver);
    await playScripted(driver, { scriptSeed: 59, maxSteps: 40_000, until: (game) => game.game.phase === 'lights_on' });
    expect(checkNoEarlyReveal(trace)).toEqual([]);
    expect(checkNoEarlyReveal(earlyRevealControl(trace)).length).toBeGreaterThan(0);
    expect(checkNoEarlyWinner(earlyWinnerControl(trace)).length).toBeGreaterThan(0);
    const narrated = leakControl(trace, 'Narrator leak', 'h1', driver.clock.now());
    expect(checkNoLeak(narrated, 'Narrator leak', ['h0']).length).toBeGreaterThan(0);
    const sentinelled = leakControl(trace, SENTINEL, 'h1', driver.clock.now());
    expect(checkNoLeak(sentinelled, SENTINEL, ['h0']).length).toBeGreaterThan(0);
    expect(checkNoLeak(trace, SENTINEL, ['h0'])).toEqual([]);
  });
});
