// A whole room game through the production wiring: Room, Game, capacity wrappers, the real
// StructuredBrain, Narrator and ice breaker pool, with a fake provider instead of the network.

import { describe, expect, it } from 'vitest';
import { loadLlmSettings } from '../../src/server/config.js';
import { buildLlmRuntimeOptions } from '../../src/server/llm.js';
import type { Clock } from '../../src/server/services.js';
import type { GameConfig } from '../../src/shared/protocol.js';
import { mulberry32 } from '../../src/shared/random.js';
import { settle } from '../helpers/fake-clock.js';
import { chatCompletion, fakeFetch, json, type FakeReply, type RecordedRequest } from '../helpers/fake-llm.js';
import { createRoomHarness, type RoomHarness } from '../helpers/rooms.js';

const GENERATED = [
  'What small thing quietly makes your week better, and why that?',
  'Which room in your home do you actually spend the most time in?',
  'What is the last thing you bought that you did not really need?',
  'Who taught you to cook your go-to dinner, and what do you remember?',
];

const MODES: { name: string; config: Partial<GameConfig>; humans: string[] }[] = [
  { name: 'AI in disguise', config: { infiltratorSide: 'ai', humanCount: 3, aiCount: 1, statusReports: true }, humans: ['alice', 'bob', 'cara'] },
  { name: 'humans in disguise', config: { infiltratorSide: 'humans', humanCount: 1, aiCount: 3, statusReports: true }, humans: ['alice'] },
];

function userPrompt(request: RecordedRequest): string {
  return (request.body.messages as { content: string }[])[1]?.content ?? '';
}

describe('ice breaker prefetch hooks', () => {
  it('start on room creation and on a lobby config change that switches the mode', async () => {
    const net = fakeFetch(() => chatCompletion({ questions: GENERATED }));
    let harness!: RoomHarness;
    const clock: Clock = { now: () => harness.clock.now(), after: (ms, fn) => harness.clock.after(ms, fn) };
    const settings = loadLlmSettings({ XAI_API_KEY: 'k', OPENROUTER_API_KEY: 'k2' });
    const { clock: _clock, gameRandom: _random, ...options } = buildLlmRuntimeOptions(settings, { clock, rng: mulberry32(2), fetch: net.fetch });
    harness = createRoomHarness(options);
    const host = harness.createRoom('alice', 'Host');
    await settle();
    const systems = () => net.requests.map((request) => (request.body.messages as { content: string }[])[0]?.content ?? '');
    expect(net.requests).toHaveLength(1);
    expect(systems()[0]).toContain('This game: the AI are in disguise.');
    harness.configure(host.conn, { infiltratorSide: 'humans' });
    await settle();
    expect(net.requests).toHaveLength(2);
    expect(systems()[1]).toContain('This game: the humans are in disguise.');
    harness.runtime.shutdown();
  });
});

describe.each(MODES)('a live-wired room game: $name', ({ config, humans }) => {
  it('plays to game over with every AI decision and every screening coming from the provider', async () => {
    const seen = new Map<string, number>();
    let screenedMessages = 0;
    const script = (request: RecordedRequest): FakeReply => {
      if (request.url.startsWith('https://openrouter.ai')) {
        return { questions: GENERATED };
      }
      const name = (request.body.response_format as { json_schema: { name: string } }).json_schema.name;
      seen.set(name, (seen.get(name) ?? 0) + 1);
      const prompt = userPrompt(request);
      switch (name) {
        case 'screen_verdict':
          screenedMessages += 1;
          return { allowed: true, reason: '' };
        case 'speak_turn':
          return { notes: 'watching', message: 'Someone here keeps dodging, and I do not like it.' };
        case 'icebreaker_answers':
          return { notes: 'kept it simple', answers: ['toast with butter', 'cereal before bed', 'noodles with too much chili', 'fries dipped in a milkshake'] };
        case 'accusations':
          // Nobody is accused on Day 1, so even the humans-in-disguise table reaches the Day 2 morning, the first one
          // that can hold a status vote, and the vote goes through the live wrapper in both modes.
          if (prompt.includes('Day 1: accusations.')) {
            return { notes: 'n', accuse: [] };
          }
          return { notes: 'n', accuse: /chosen from ([^.]+)\.\s/.exec(prompt)?.[1]?.split(', ') ?? [] };
        case 'vote':
          return { notes: 'n', vote: /you raise your hand for \(([^)]+)\)/.exec(prompt)?.[1]?.split(/, | or /)[0] ?? '' };
        case 'blackout_target': {
          const names = /(?:Possible targets \(the humans\)|Options): ([^.\n]+)\./.exec(prompt)?.[1]?.split(', ') ?? [];
          return { notes: 'n', target: names[0] ?? '' };
        }
        case 'status_vote':
          return { notes: 'n', raise: true };
        case 'day_reaction':
          return { notes: 'n', action: 'thumbs_up' };
        case 'challenge_request':
          return { notes: 'n', action: 'pass' };
        case 'challenge_grant':
          return { notes: 'n', give_floor_to: '' };
        default:
          return json(400, {});
      }
    };
    const net = fakeFetch((request) => chatCompletion(script(request) as Record<string, unknown>));

    let harness!: RoomHarness;
    const clock: Clock = { now: () => harness.clock.now(), after: (ms, fn) => harness.clock.after(ms, fn) };
    const settings = loadLlmSettings({ XAI_API_KEY: 'sentinel-xai', OPENROUTER_API_KEY: 'sentinel-or' });
    const { clock: _clock, gameRandom: _random, ...options } = buildLlmRuntimeOptions(settings, {
      clock,
      rng: mulberry32(21),
      fetch: net.fetch,
    });
    harness = createRoomHarness(options);

    const host = harness.createRoom(humans[0] as string, 'Host');
    expect(host.conn.last('lobby')?.llmMode).toBe('live');
    expect(host.conn.last('lobby')?.models[0]).toEqual({ id: 'grok:grok-4.6', label: 'grok-4.6 (xAI)' });
    harness.configure(host.conn, config);
    expect(host.conn.last('lobby')?.config.aiModels).toEqual(Array.from({ length: config.aiCount ?? 0 }, () => 'grok:grok-4.6'));
    for (const label of humans.slice(1)) {
      harness.joinRoom(label, host.code, label);
    }
    harness.send(host.conn, { t: 'start' });
    await settle();

    for (let elapsed = 0; elapsed < 3 * 3_600_000 && host.conn.last('game_over') === undefined; elapsed += 2_000) {
      await harness.clock.advance(2_000);
      for (let turn = 0; turn < 3; turn += 1) {
        await settle();
      }
    }

    const over = host.conn.last('game_over');
    expect(over).toBeDefined();
    expect(over?.players).toHaveLength((config.humanCount ?? 0) + (config.aiCount ?? 0));
    expect(seen.get('speak_turn') ?? 0).toBeGreaterThan(0);
    expect(seen.get('screen_verdict') ?? 0).toBeGreaterThan(0);
    expect(screenedMessages).toBeGreaterThan(0);
    expect(seen.get('accusations') ?? 0).toBeGreaterThan(0);
    expect(seen.get('status_vote') ?? 0).toBeGreaterThan(0);
    if (config.infiltratorSide === 'ai') {
      expect(seen.get('blackout_target') ?? 0).toBeGreaterThan(0);
    }

    // The ice breaker question came from the generated pool, and no secret reached any frame.
    const everything = host.conn.frames.join('\n');
    expect(GENERATED.some((question) => everything.includes(question))).toBe(true);
    expect(everything).not.toContain('sentinel-');
    // Role privacy: no frame before the final reveal names another seat's role (checked by 04/03 suites on the same path).
    expect(harness.runtime.stats().modelCalls).toBe(0);
    expect(net.requests.every((request) => request.headers.authorization?.startsWith('Bearer sentinel-'))).toBe(true);
    expect(net.requests.filter((request) => request.url.startsWith('https://openrouter.ai')).length).toBeGreaterThan(0);
    harness.runtime.shutdown();
  });
});
