// Every speak call carries `othersLines`: the latest messages other players said, oldest first, at most 8, shown
// messages only (build/19 section 3a). Offline, fake clock, seeded rng. No Math.random and no Date.now.
import { describe, expect, it } from 'vitest';
import type { Brain, BrainFactory, Moderator, SpeakContext } from '../../src/server/agents/contract.js';
import { createMockBrainFactory } from '../../src/server/agents/mock-brain.js';
import { OTHERS_LINES } from '../../src/server/game.js';
import { mulberry32 } from '../../src/shared/random.js';
import { createGame, playScripted } from '../helpers/game-driver.js';

const GAME_TIMEOUT_MS = 300_000;
const GAME_STEPS = 40_000;

interface SpeakCall {
  codename: string;
  ctx: SpeakContext;
}

/** The mock brain, with every speak context recorded before the call goes through. */
function capturingFactory(seed: number, calls: SpeakCall[]): BrainFactory {
  const inner = createMockBrainFactory(mulberry32(seed), { challenges: true });
  return (identity, config, table, model) => {
    const brain = inner(identity, config, table, model);
    return new Proxy(brain, {
      get(target, prop) {
        if (prop === 'speak') {
          return (ctx: SpeakContext, budgetMs: number) => {
            calls.push({ codename: identity.codename, ctx: { ...ctx, othersLines: ctx.othersLines?.map((line) => ({ ...line })) } });
            return target.speak(ctx, budgetMs);
          };
        }
        const value: unknown = Reflect.get(target, prop, target);
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    }) as Brain;
  };
}

describe('othersLines in every speak context (build/19 section 3a)', () => {
  for (const mode of ['ai', 'humans'] as const) {
    it(`mode ${mode}: never the speaker's own message, never a struck message, at most ${OTHERS_LINES} lines`, async () => {
      const seed = mode === 'ai' ? 1_931 : 1_932;
      const calls: SpeakCall[] = [];
      // Every message from one seat is struck, so its codename must never appear in anyone's othersLines.
      let struck = '';
      const moderator: Moderator = {
        screen: async (input) => (input.speaker === struck ? { allowed: false, reason: 'That breaks the rules of the table.' } : { allowed: true }),
      };
      const driver = createGame({
        mode,
        humans: mode === 'ai' ? 4 : 2,
        ais: mode === 'ai' ? 2 : 3,
        seed,
        brain: capturingFactory(seed + 101, calls),
        moderator,
        config: { discussionRounds: 2, icebreaker: true, startWithDay: true },
      });
      struck = driver.game.snapshot().seats.find((seat) => seat.humanId !== null)?.codename ?? '';
      expect(struck).not.toBe('');
      const play = await playScripted(driver, { scriptSeed: seed, maxSteps: GAME_STEPS });
      expect(play.outcome?.kind).toBe('game_over');

      expect(calls.length).toBeGreaterThan(0);
      let longest = 0;
      for (const { codename, ctx } of calls) {
        const lines = ctx.othersLines;
        expect(Array.isArray(lines), codename).toBe(true);
        expect(lines?.length ?? 0).toBeLessThanOrEqual(OTHERS_LINES);
        longest = Math.max(longest, lines?.length ?? 0);
        for (const line of lines ?? []) {
          expect(line.name, 'own line').not.toBe(codename);
          expect(line.name, 'struck line').not.toBe(struck);
          expect(line.text.trim()).not.toBe('');
          expect(line.text).toBe(line.text.toLowerCase());
        }
      }
      expect(longest).toBeGreaterThan(0);
      if (mode === 'humans') {
        // An AI opens the ice breaker when the humans are in disguise, before anyone has said anything.
        const firstIce = calls.find((call) => call.ctx.icebreaker !== undefined);
        expect(firstIce?.ctx.othersLines).toEqual([]);
      }
    }, GAME_TIMEOUT_MS);
  }

  it('the lines are ones the table was shown, oldest first, and the latest ones before the call', async () => {
    const seed = 1_933;
    const calls: SpeakCall[] = [];
    const driver = createGame({
      mode: 'ai',
      humans: 4,
      ais: 2,
      seed,
      brain: capturingFactory(seed + 101, calls),
      config: { discussionRounds: 2, icebreaker: true, startWithDay: true },
    });
    const seats = driver.game.snapshot().seats;
    const play = await playScripted(driver, { scriptSeed: seed, maxSteps: GAME_STEPS });
    expect(play.outcome?.kind).toBe('game_over');
    const [member] = driver.host.members();
    // Every reveal with text, in the order the table saw them.
    const shown = driver.host
      .messagesTo(member ?? '', 'reveal')
      .filter((message) => message.reveal.text !== null)
      .map((message) => ({ name: seats[message.reveal.seat]?.codename ?? '', text: message.reveal.text as string }));
    expect(shown.length).toBeGreaterThan(OTHERS_LINES);
    for (const { codename, ctx } of calls) {
      const lines = ctx.othersLines ?? [];
      let after = -1;
      for (const line of lines) {
        const index = shown.findIndex((entry, at) => at > after && entry.name === line.name && entry.text === line.text);
        expect(index, `${line.name}: ${line.text}`).toBeGreaterThan(after);
        after = index;
      }
      expect(lines.map((line) => line.name)).not.toContain(codename);
    }
  }, GAME_TIMEOUT_MS);
});
