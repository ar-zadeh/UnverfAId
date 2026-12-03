import { describe, expect, it } from 'vitest';
import {
  ChatBrain,
  ClaudeBrain,
  ICEBREAKER_FIT_MARGIN,
  QUICK_TOKENS,
  createBrainFactory,
  parseModelId,
  pickFitting,
} from '../../src/server/agents/brain.js';
import { BRAIN_FALLBACKS, type Brain } from '../../src/server/agents/contract.js';
import { MockBrain } from '../../src/server/agents/mock-brain.js';
import { AnthropicClient } from '../../src/server/anthropic-client.js';
import { ChatClient } from '../../src/server/chat-client.js';
import { loadLlmSettings } from '../../src/server/config.js';
import type { Role } from '../../src/shared/protocol.js';
import { mulberry32 } from '../../src/shared/random.js';
import { createFakeClock, settle } from '../helpers/fake-clock.js';
import {
  anthropicMessage,
  baseContext,
  chatCompletion,
  fakeFetch,
  gameConfig,
  json,
  seatIdentity,
  tableInfo,
  type FakeReply,
  type RecordedRequest,
} from '../helpers/fake-llm.js';

const LIVING = ['Ash', 'Birch', 'Cedar', 'Dune', 'Ember', 'Flint'];

function schemaOf(request: RecordedRequest): string {
  return (request.body.response_format as { json_schema: { name: string } }).json_schema.name;
}

/** A ChatBrain for Cedar on a scripted fake provider. */
function seatBrain(
  script: (schema: string, request: RecordedRequest, index: number) => FakeReply | Promise<FakeReply>,
  options: { role?: Role; side?: 'ai' | 'humans'; challenges?: boolean; clock?: ReturnType<typeof createFakeClock>; rng?: () => number } = {},
) {
  const net = fakeFetch((request, index) => script(schemaOf(request), request, index));
  const clock = options.clock ?? createFakeClock(0);
  const lines: string[] = [];
  const client = new ChatClient({
    baseUrl: 'https://llm.example.test/v1',
    apiKey: 'k',
    label: 'xAI',
    reasoning: 'xai',
    effort: 'low',
    requireParameters: false,
    clock,
    fetch: net.fetch,
    log: (line) => lines.push(line),
  });
  const config = gameConfig({ challenges: options.challenges ?? true });
  const table = tableInfo({ infiltratorSide: options.side ?? 'ai' });
  const brain = new ChatBrain(seatIdentity('Cedar', options.role ?? 'infiltrator', 2), config, table, options.rng ?? mulberry32(5), client, 'grok-test', 1200, (line) =>
    lines.push(line),
  );
  return { brain, net, clock, lines };
}

const live = new AbortController().signal;
const ctx = (extra: Record<string, unknown> = {}) => baseContext(live, extra);
const speakCtx = (extra: Record<string, unknown> = {}) => ({ ...ctx(), round: 1, totalRounds: 1, maxChars: 240, ...extra }) as never;

describe('speech: provider { notes, message } becomes engine { text }', () => {
  it('returns the typed message and sends the documented request', async () => {
    const { brain, net } = seatBrain(() => ({ notes: 'ash is pushy', message: 'Ash is a bot, because he agreed with everyone.' }));
    const result = await brain.speak(speakCtx(), 28_000);
    expect(result).toEqual({ text: 'ash is a bot because he agreed with everyone.' });
    expect(net.requests).toHaveLength(1);
    const request = net.requests[0] as RecordedRequest;
    expect(schemaOf(request)).toBe('speak_turn');
    expect(request.body.max_tokens).toBe(1200);
    const messages = request.body.messages as { role: string; content: string }[];
    expect(messages[0]?.content.startsWith('You are Cedar, a player in "unverifAId"')).toBe(true);
    expect(messages[1]?.content).toContain('## Now\nDay 1, discussion round 1 of 1.');
  });

  it('an empty or whitespace message is silence', async () => {
    for (const message of ['', '   ']) {
      const { brain } = seatBrain(() => ({ notes: 'n', message }));
      expect(await brain.speak(speakCtx(), 28_000)).toEqual({ text: null });
    }
  });

  it('answers with silence for malformed, extra-key, missing-field, wrong-type and failed replies', async () => {
    const bad: FakeReply[] = [
      'not json at all',
      { notes: 'n', message: 'hi', extra: true },
      { message: 'hi' },
      { notes: 'n' },
      { notes: 'n', message: 5 },
      { notes: 7, message: 'hi' },
      json(500, { error: 'down' }),
      json(200, { choices: [{ message: { content: null } }] }),
      new Error('socket hang up'),
    ];
    for (const reply of bad) {
      const { brain } = seatBrain(() => reply);
      expect(await brain.speak(speakCtx(), 28_000), JSON.stringify(reply)).toEqual({ text: null });
    }
  });

  it('accepts a fenced reply and a reply wrapped in a sentence', async () => {
    const fenced = seatBrain(() => '```json\n{"notes":"n","message":"ash is quiet"}\n```');
    expect(await fenced.brain.speak(speakCtx(), 28_000)).toEqual({ text: 'ash is quiet' });
    const wrapped = seatBrain(() => 'Here you go: {"notes":"n","message":"ash is quiet"} done');
    expect(await wrapped.brain.speak(speakCtx(), 28_000)).toEqual({ text: 'ash is quiet' });
  });

  it('rolls silence before any model call on a normal turn, never on a defence, ice breaker or challenge', async () => {
    const habits = { silence: 1 };
    const build = () => {
      const net = fakeFetch((request) =>
        schemaOf(request) === 'icebreaker_answers' ? { notes: 'n', answers: ['ash is quiet'] } : { notes: 'n', message: 'ash is quiet' },
      );
      const client = new ChatClient({
        baseUrl: 'https://llm.example.test/v1',
        apiKey: 'k',
        label: 'xAI',
        reasoning: 'none',
        effort: null,
        requireParameters: false,
        clock: createFakeClock(0),
        fetch: net.fetch,
      });
      const identity = seatIdentity('Cedar', 'infiltrator', 2);
      identity.persona = { ...identity.persona, typing: { ...identity.persona.typing, ...habits } };
      return { net, brain: new ChatBrain(identity, gameConfig(), tableInfo(), mulberry32(1), client, 'm', 1200) };
    };
    const normal = build();
    expect(await normal.brain.speak(speakCtx(), 28_000)).toEqual({ text: null });
    expect(normal.net.requests).toHaveLength(0);
    for (const extra of [
      { defending: true, suspects: ['Cedar'] },
      { icebreaker: 'What small thing reliably ruins your morning?' },
      { challenge: { to: 'Ash', message: 'cedar is quiet' } },
    ]) {
      const turn = build();
      expect(await turn.brain.speak(speakCtx(extra), 28_000)).toEqual({ text: 'ash is quiet' });
      expect(turn.net.requests).toHaveLength(1);
    }
  });

  it('applies the persona typing habits to the model text', async () => {
    const net = fakeFetch(() => ({ notes: 'n', message: 'I think Cedar is a bot because you are quiet' }));
    const client = new ChatClient({
      baseUrl: 'https://llm.example.test/v1',
      apiKey: 'k',
      label: 'xAI',
      reasoning: 'none',
      effort: null,
      requireParameters: false,
      clock: createFakeClock(0),
      fetch: net.fetch,
    });
    const identity = seatIdentity('Cedar', 'infiltrator', 2);
    identity.persona = { ...identity.persona, typing: { ...identity.persona.typing, shorthand: 1 } };
    const brain = new ChatBrain(identity, gameConfig(), tableInfo(), mulberry32(1), client, 'm', 1200);
    expect(await brain.speak(speakCtx({ defending: true }), 28_000)).toEqual({ text: 'i think cedar is a bot bc ur quiet' });
  });
});

describe('the ice breaker: the model offers four answers and the game picks one (build/19 section 4d)', () => {
  const question = "What's a food you always eat a particular way, and what makes that way better?";
  const ANSWERS = ['toast cut into triangles', 'Grilled cheese, always with ketchup', 'cereal but the milk goes in first', 'oreos. twist them apart first'];
  const TYPED = ['toast cut into triangles', 'grilled cheese always with ketchup', 'cereal but the milk goes in first', 'oreos. twist them apart first'];
  const promptOf = (request: RecordedRequest) => (request.body.messages as { content: string }[])[1]?.content ?? '';
  const budgetOf = (request: RecordedRequest) => Number(/Keep each one to at most (\d+) characters/.exec(promptOf(request))?.[1]);
  const answering = (answers: unknown) => (schema: string) =>
    schema === 'icebreaker_answers' ? { notes: 'went with something boring', answers } : { notes: 'n', message: 'wrong decision' };

  it('asks for icebreaker_answers and returns one of the four answers, typed out', async () => {
    const { brain, net } = seatBrain(answering(ANSWERS));
    const result = await brain.speak(speakCtx({ round: 0, icebreaker: question }), 28_000);
    expect(net.requests).toHaveLength(1);
    const request = net.requests[0] as RecordedRequest;
    expect(schemaOf(request)).toBe('icebreaker_answers');
    expect(promptOf(request)).toContain('- answers: 4 different answers, each exactly what you would type in the chat box');
    expect(TYPED).toContain(result.text);
  });

  it('picks with the seat rng: the same seed picks the same answer, and over many turns every answer but the first is used', async () => {
    const first = await seatBrain(answering(ANSWERS)).brain.speak(speakCtx({ round: 0, icebreaker: question }), 28_000);
    const again = await seatBrain(answering(ANSWERS)).brain.speak(speakCtx({ round: 0, icebreaker: question }), 28_000);
    expect(again).toEqual(first);
    const { brain } = seatBrain(answering(ANSWERS));
    const seen = new Set<string | null>();
    for (let turn = 0; turn < 60; turn += 1) {
      seen.add((await brain.speak(speakCtx({ round: 0, icebreaker: question }), 28_000)).text);
    }
    expect([...seen].sort()).toEqual(TYPED.slice(1).sort());
  });

  it('with four answers never picks the first, the model\'s obvious one, whatever the rng', async () => {
    const once = async (rng: () => number) =>
      (await seatBrain(answering(ANSWERS), { rng }).brain.speak(speakCtx({ round: 0, icebreaker: question }), 28_000)).text;
    expect(await once(() => 0)).toBe(TYPED[1]);
    expect(await once(() => 0.5)).toBe(TYPED[2]);
    expect(await once(() => 0.999999)).toBe(TYPED[3]);
    for (let seed = 1; seed <= 20; seed += 1) {
      const { brain } = seatBrain(answering(ANSWERS), { rng: mulberry32(seed) });
      for (let turn = 0; turn < 10; turn += 1) {
        const { text } = await brain.speak(speakCtx({ round: 0, icebreaker: question }), 28_000);
        expect(TYPED.slice(1), `seed ${seed}`).toContain(text);
        expect(text).not.toBe(TYPED[0]);
      }
    }
  });

  it('with two usable answers either can be picked, the first included', async () => {
    const two = ['toast cut into triangles', 'cereal but the milk goes in first'];
    const once = async (rng: () => number) =>
      (await seatBrain(answering(two), { rng }).brain.speak(speakCtx({ round: 0, icebreaker: question }), 28_000)).text;
    expect(await once(() => 0)).toBe(two[0]);
    expect(await once(() => 0.999999)).toBe(two[1]);
    const { brain } = seatBrain(answering(two));
    const seen = new Set<string | null>();
    for (let turn = 0; turn < 40; turn += 1) {
      seen.add((await brain.speak(speakCtx({ round: 0, icebreaker: question }), 28_000)).text);
    }
    expect([...seen].sort()).toEqual([...two].sort());
  });

  it('with three answers of which the first is blank, the other two are the usable ones and either can be picked', async () => {
    const three = ['   ', 'toast cut into triangles', 'cereal but the milk goes in first'];
    const once = async (rng: () => number) =>
      (await seatBrain(answering(three), { rng }).brain.speak(speakCtx({ round: 0, icebreaker: question }), 28_000)).text;
    expect(await once(() => 0)).toBe(three[1]);
    expect(await once(() => 0.999999)).toBe(three[2]);
    const { brain } = seatBrain(answering(three));
    const seen = new Set<string | null>();
    for (let turn = 0; turn < 40; turn += 1) {
      seen.add((await brain.speak(speakCtx({ round: 0, icebreaker: question }), 28_000)).text);
    }
    expect([...seen].sort()).toEqual([three[1], three[2]].sort());
  });

  describe('prefers the answers that fit the budget (build/19 section 4d)', () => {
    /** A lowercase answer of exactly `length` code points, so typing it out changes nothing. */
    const sized = (word: string, length: number): string => (word + ' ' + 'o'.repeat(length)).slice(0, length);
    const thirty = sized('toast', 30);
    const sixty = sized('cereal', 60);
    const seventy = sized('noodles', 70);
    // maxMessageChars 40 caps every budget at 40: without othersLines the draw is 40 to 200.
    const tight = () => speakCtx({ round: 0, icebreaker: question, maxChars: 40 });

    it('the fit margin is 2', () => {
      expect(ICEBREAKER_FIT_MARGIN).toBe(2);
      expect([thirty, sixty, seventy].map((answer) => Array.from(answer).length)).toEqual([30, 60, 70]);
    });

    it('budget 40 with a pool of 30, 60 and 70 code points: the 30 one is always picked', async () => {
      for (const order of [[thirty, sixty, seventy], [sixty, thirty, seventy], [seventy, sixty, thirty]]) {
        for (const value of [0, 0.5, 0.999999]) {
          expect(pickFitting(order, 40, () => value)).toBe(thirty);
        }
      }
      for (let seed = 1; seed <= 20; seed += 1) {
        // The first of four answers is left out, so the pool is the 30, 60 and 70 ones.
        const { brain, net } = seatBrain(answering(['ramen with an egg', sixty, thirty, seventy]), { rng: mulberry32(seed) });
        expect(await brain.speak(tight(), 28_000), `seed ${seed}`).toEqual({ text: thirty });
        expect(budgetOf(net.requests[0] as RecordedRequest)).toBe(40);
      }
    });

    it('when every answer in the pool is too long, the shortest is picked, the earliest on a tie', async () => {
      expect(pickFitting([seventy, sixty, sized('rice', 60)], 40, () => 0.999999)).toBe(sixty);
      expect(pickFitting([sized('rice', 39), sized('soup', 39)], 40, () => 0.999999)).toBe(sized('rice', 39));
      // Measured as the table sees it: capitals and punctuation do not count.
      expect(pickFitting(['Toast, Please!!!', 'toast pleaseee'], 13, () => 0)).toBe('Toast, Please!!!');
      const { brain } = seatBrain(answering(['ramen with an egg', seventy, sixty, sized('rice', 65)]));
      const { text } = await brain.speak(tight(), 28_000);
      // The shortest (60) is picked, then fitLength cuts it to the budget.
      expect(sixty.startsWith(text ?? '')).toBe(true);
      expect(Array.from(text ?? '').length).toBeLessThanOrEqual(40);
    });

    it('with two fitting answers and one too long, only the fitting two are ever picked', async () => {
      const fitting = [sized('toast', 30), sized('cereal', 38)];
      const seen = new Set<string>();
      for (let index = 0; index < 200; index += 1) {
        seen.add(pickFitting([fitting[0] as string, seventy, fitting[1] as string], 40, mulberry32(index)));
      }
      expect([...seen].sort()).toEqual([...fitting].sort());
      // 39 code points is over the budget minus the margin, so it does not fit.
      expect(pickFitting([sized('soup', 39), thirty], 40, () => 0)).toBe(thirty);
      const { brain } = seatBrain(answering(['ramen with an egg', fitting[0], seventy, fitting[1]]));
      const spoken = new Set<string | null>();
      for (let turn = 0; turn < 40; turn += 1) {
        spoken.add((await brain.speak(tight(), 28_000)).text);
      }
      expect([...spoken].sort()).toEqual([...fitting].sort());
    });
  });

  it('keeps the model notes and adds a note that names the answer it picked', async () => {
    const { brain } = seatBrain(answering(ANSWERS));
    const { text } = await brain.speak(speakCtx({ round: 0, icebreaker: question }), 28_000);
    expect(brain.recentNotes()).toEqual(['went with something boring', `ice breaker: i answered ${text}`]);
  });

  it('skips blank answers, and all-blank answers are silence', async () => {
    const one = seatBrain(answering(['', '   ', 'toast cut into triangles', '\n']));
    expect(await one.brain.speak(speakCtx({ round: 0, icebreaker: question }), 28_000)).toEqual({ text: 'toast cut into triangles' });
    for (const answers of [[], ['', '  ', '\t']]) {
      const { brain } = seatBrain(answering(answers));
      expect(await brain.speak(speakCtx({ round: 0, icebreaker: question }), 28_000)).toEqual({ text: null });
      expect(brain.recentNotes()).toEqual(['went with something boring']);
    }
    const wrong = seatBrain(() => ({ notes: 'n', message: 'toast' }));
    expect(await wrong.brain.speak(speakCtx({ round: 0, icebreaker: question }), 28_000)).toEqual({ text: null });
  });

  it('in AI mode the budget follows earlier answers of 50 code points: 35 to 65, and the answer is fitted to it', async () => {
    const fifty = 'i always put ketchup on the side of my fries ok ok'.slice(0, 50);
    expect(Array.from(fifty)).toHaveLength(50);
    const othersLines = [
      { name: 'Rachel', text: fifty },
      { name: 'Samuel', text: 'p'.repeat(25) + '\u{1F355}'.repeat(25) },
    ];
    const long = 'cold pizza straight from the fridge because the crust goes chewy and reheating it just makes everything soggy and sad and nobody wants that';
    const { brain, net } = seatBrain(answering([long]));
    for (let turn = 0; turn < 40; turn += 1) {
      const { text } = await brain.speak(speakCtx({ round: 0, icebreaker: question, othersLines }), 28_000);
      const budget = budgetOf(net.requests.at(-1) as RecordedRequest);
      expect(budget).toBeGreaterThanOrEqual(35);
      expect(budget).toBeLessThanOrEqual(65);
      expect(Array.from(text ?? '').length).toBeLessThanOrEqual(budget);
      expect(long.startsWith(text ?? '')).toBe(true);
    }
  });

  it('with no earlier answers, and always in humans mode, the budget lies within 40 to 200', async () => {
    const othersLines = [{ name: 'Rachel', text: 'x'.repeat(50) }];
    const ai = seatBrain(answering(ANSWERS));
    const humans = seatBrain(answering(ANSWERS), { side: 'humans' });
    for (let turn = 0; turn < 40; turn += 1) {
      await ai.brain.speak(speakCtx({ round: 0, icebreaker: question }), 28_000);
      await humans.brain.speak(speakCtx({ round: 0, icebreaker: question, othersLines }), 28_000);
      for (const budget of [budgetOf(ai.net.requests.at(-1) as RecordedRequest), budgetOf(humans.net.requests.at(-1) as RecordedRequest)]) {
        expect(budget).toBeGreaterThanOrEqual(40);
        expect(budget).toBeLessThanOrEqual(200);
      }
    }
  });
});

describe('private notes (05 section 5)', () => {
  const promptOf = (request: RecordedRequest) => (request.body.messages as { content: string }[])[1]?.content ?? '';

  it('keeps the last notes and shows only the latest 12; drops to 12 after 24', async () => {
    let counter = 0;
    const { brain, net } = seatBrain(() => ({ notes: `  note ${(counter += 1)}  `, message: 'ash is quiet' }));
    for (let turn = 0; turn < 25; turn += 1) {
      await brain.speak(speakCtx({ defending: true }), 28_000);
    }
    expect(promptOf(net.requests[1] as RecordedRequest)).toContain('["note 1"]');
    const last = promptOf(net.requests[24] as RecordedRequest);
    const shown = JSON.parse(/## Your private notes from earlier decisions\n(.*)\n/.exec(last)?.[1] ?? '[]') as string[];
    expect(shown).toHaveLength(12);
    expect(shown.at(-1)).toBe('note 24');
    expect(brain.recentNotes().at(-1)).toBe('note 25');
    // 25 notes were recorded: at 25 the list is cut to the latest 12.
    expect(brain.recentNotes()).toHaveLength(12);
  });

  it('does not keep notes from an invalid, empty or late reply', async () => {
    const controller = new AbortController();
    let step = 0;
    const { brain, net } = seatBrain(() => {
      step += 1;
      if (step === 1) return { notes: 'kept', message: 'ash is quiet' };
      if (step === 2) return { notes: 'from an invalid reply', message: 7 } as never;
      if (step === 3) return { notes: '   ', message: 'x' };
      controller.abort();
      return { notes: 'late', message: 'x' };
    });
    await brain.speak(speakCtx({ defending: true }), 28_000);
    await brain.speak(speakCtx({ defending: true }), 28_000);
    await brain.speak(speakCtx({ defending: true }), 28_000);
    await brain.speak(speakCtx({ defending: true, signal: controller.signal }), 28_000);
    expect(brain.recentNotes()).toEqual(['kept']);
    expect(net.requests).toHaveLength(4);
  });

  it('truncates a very long note', async () => {
    const { brain } = seatBrain(() => ({ notes: 'z'.repeat(5000), message: 'ash is quiet' }));
    await brain.speak(speakCtx({ defending: true }), 28_000);
    expect(brain.recentNotes()[0]).toHaveLength(600);
  });
});

describe('name matching and self targets (05 section 1, item 7)', () => {
  it('accuse keeps exact living candidates, case-insensitively, without duplicates, self or strangers', async () => {
    const { brain, net } = seatBrain(() => ({ notes: 'n', accuse: [' ash ', 'ASH', 'Cedar', 'Zed', 'Bir', 'Dune', ''] }));
    const marked = await brain.accuse({ ...ctx(), candidates: ['Ash', 'Birch', 'Cedar', 'Dune'] }, 20_000);
    expect(marked).toEqual(['Ash', 'Dune']);
    expect(schemaOf(net.requests[0] as RecordedRequest)).toBe('accusations');
    const prompt = (net.requests[0]?.body.messages as { content: string }[])[1]?.content ?? '';
    expect(prompt).toContain('chosen from Ash, Birch, Dune.');
  });

  it('vote returns an accused other than itself, else abstains', async () => {
    const candidates = ['Ash', 'Cedar'];
    expect(await seatBrain(() => ({ notes: 'n', vote: 'ash' })).brain.vote({ ...ctx(), candidates }, 9_000)).toBe('Ash');
    expect(await seatBrain(() => ({ notes: 'n', vote: 'Cedar' })).brain.vote({ ...ctx(), candidates }, 9_000)).toBeNull();
    expect(await seatBrain(() => ({ notes: 'n', vote: 'Birch' })).brain.vote({ ...ctx(), candidates }, 9_000)).toBeNull();
    expect(await seatBrain(() => ({ notes: 'n', vote: '' })).brain.vote({ ...ctx(), candidates }, 9_000)).toBeNull();
    const onlySelf = seatBrain(() => ({ notes: 'n', vote: 'Cedar' }));
    expect(await onlySelf.brain.vote({ ...ctx(), candidates: ['Cedar'] }, 9_000)).toBeNull();
    expect(onlySelf.net.requests).toHaveLength(0);
  });

  it('blackoutSignal ignores self and strangers, and an empty pick keeps the earlier one', async () => {
    const blackout = {
      ...ctx({ allies: ['Flint'] }),
      blackout: 1,
      round: 1,
      totalRounds: 3,
      candidates: ['Ash', 'Birch'],
      signals: [],
      mastermind: 'Flint',
      deciding: false,
    };
    expect(await seatBrain(() => ({ notes: 'n', target: 'birch' })).brain.blackoutSignal(blackout, 9_000)).toEqual({ target: 'Birch' });
    for (const target of ['', 'Cedar', 'Flint', 'Nobody']) {
      expect(await seatBrain(() => ({ notes: 'n', target })).brain.blackoutSignal(blackout, 9_000)).toEqual({ target: null });
    }
    const none = seatBrain(() => ({ notes: 'n', target: 'Ash' }));
    expect(await none.brain.blackoutSignal({ ...blackout, candidates: [] }, 9_000)).toEqual({ target: null });
    expect(none.net.requests).toHaveLength(0);
  });

  it('choose may name itself (a Guardian shields itself) but not a stranger', async () => {
    const choose = { ...ctx(), blackout: 1, purpose: 'protect' as const, candidates: ['Ash', 'Cedar'] };
    const guardian = { role: 'guardian' as Role, side: 'humans' as const };
    expect(await seatBrain(() => ({ notes: 'n', target: 'cedar' }), guardian).brain.choose(choose, 9_000)).toBe('Cedar');
    expect(await seatBrain(() => ({ notes: 'n', target: 'Zed' }), guardian).brain.choose(choose, 9_000)).toBeNull();
    expect(await seatBrain(() => ({ notes: 'n', target: '' }), guardian).brain.choose(choose, 9_000)).toBeNull();
  });
});

describe('the optional decisions', () => {
  it('statusVote raises only on a valid true', async () => {
    const status = { ...ctx({ day: 2 }), reportsRemaining: 2, required: 4 };
    const yes = seatBrain(() => ({ notes: 'n', raise: true }));
    expect(await yes.brain.statusVote(status, 5_000)).toBe(true);
    expect(yes.net.requests[0]?.body.max_tokens).toBe(QUICK_TOKENS);
    expect(await seatBrain(() => ({ notes: 'n', raise: false })).brain.statusVote(status, 5_000)).toBe(false);
    expect(await seatBrain(() => ({ notes: 'n', raise: 'true' })).brain.statusVote(status, 5_000)).toBe(false);
    expect(await seatBrain(() => json(503, {})).brain.statusVote(status, 5_000)).toBe(false);
  });

  it('react maps none to no gesture and quick-caps the output', async () => {
    const react = { ...ctx(), phase: 'day_discussion' as const, speaker: 'Ash', message: 'cedar is quiet' };
    const up = seatBrain(() => ({ notes: 'n', action: 'thumbs_up' }));
    expect(await up.brain.react(react, 5_000)).toEqual({ kind: 'thumbs_up' });
    expect(up.net.requests[0]?.body.max_tokens).toBe(QUICK_TOKENS);
    expect(await seatBrain(() => ({ notes: 'n', action: 'thumbs_down' })).brain.react(react, 5_000)).toEqual({ kind: 'thumbs_down' });
    expect(await seatBrain(() => ({ notes: 'n', action: 'none' })).brain.react(react, 5_000)).toBeNull();
    expect(await seatBrain(() => ({ notes: 'n', action: 'wave' })).brain.react(react, 5_000)).toBeNull();
  });

  it('challenge asks only when the message names it and challenges are on', async () => {
    const named = { ...ctx(), speaker: 'Ash', message: 'cedar has been way too quiet', seconds: 6 };
    const yes = seatBrain(() => ({ notes: 'n', action: 'challenge' }));
    expect(await yes.brain.challenge(named, 5_000)).toBe(true);
    expect(yes.net.requests[0]?.body.max_tokens).toBe(QUICK_TOKENS);
    expect(await seatBrain(() => ({ notes: 'n', action: 'pass' })).brain.challenge(named, 5_000)).toBe(false);

    const unnamed = seatBrain(() => ({ notes: 'n', action: 'challenge' }));
    expect(await unnamed.brain.challenge({ ...named, message: 'dune is quiet' }, 5_000)).toBe(false);
    const off = seatBrain(() => ({ notes: 'n', action: 'challenge' }), { challenges: false });
    expect(await off.brain.challenge(named, 5_000)).toBe(false);
    expect(unnamed.net.requests).toHaveLength(0);
    expect(off.net.requests).toHaveLength(0);
  });

  it('grant gives the floor to a raised hand, keeps it on an empty answer, and defaults on a bad one', async () => {
    const hands = { ...ctx({ living: LIVING }), message: 'cedar and dune are quiet', hands: ['Cedar', 'Dune'] };
    expect(await seatBrain(() => ({ notes: 'n', give_floor_to: 'dune' })).brain.grant(hands, 5_000)).toEqual({ to: 'Dune' });
    expect(await seatBrain(() => ({ notes: 'n', give_floor_to: '' })).brain.grant(hands, 5_000)).toEqual({ to: null });
    expect(await seatBrain(() => ({ notes: 'n', give_floor_to: 'Ash' })).brain.grant(hands, 5_000)).toBeNull();
    expect(await seatBrain(() => ({ notes: 'n', give_floor_to: 7 })).brain.grant(hands, 5_000)).toBeNull();
    const none = seatBrain(() => ({ notes: 'n', give_floor_to: 'Dune' }));
    expect(await none.brain.grant({ ...hands, hands: [] }, 5_000)).toBeNull();
    expect(none.net.requests).toHaveLength(0);
  });
});

describe('deadlines and cancellation', () => {
  it('makes no request without time left or after the game ended', async () => {
    const { brain, net } = seatBrain(() => ({ notes: 'n', message: 'x' }));
    expect(await brain.speak(speakCtx({ defending: true }), 0)).toEqual({ text: null });
    const aborted = new AbortController();
    aborted.abort();
    expect(await brain.speak(speakCtx({ defending: true, signal: aborted.signal }), 5_000)).toEqual({ text: null });
    expect(net.requests).toEqual([]);
  });

  it('gives up at its budget even when the provider never answers, and on cancellation', async () => {
    const clock = createFakeClock(0);
    const { brain, net, lines } = seatBrain(() => null, { clock });
    const pending = brain.speak(speakCtx({ defending: true }), 28_000);
    await settle();
    await clock.advance(28_000);
    expect(await pending).toEqual({ text: null });
    expect(lines).toContain('xAI: timed out after 28000ms');
    expect(net.requests[0]?.signal?.aborted).toBe(true);

    const controller = new AbortController();
    const voted = brain.vote({ ...ctx({ signal: controller.signal }), candidates: ['Ash'] }, 9_000);
    await settle();
    controller.abort();
    expect(await voted).toBeNull();
    expect(clock.pendingCount()).toBe(0);
  });

  it('every method resolves to its fallback when the provider fails', async () => {
    const { brain } = seatBrain(() => new Error('down'));
    const c = ctx({ allies: [] });
    const results = {
      speak: await brain.speak(speakCtx({ defending: true }), 5_000),
      accuse: await brain.accuse({ ...c, candidates: ['Ash'] }, 5_000),
      vote: await brain.vote({ ...c, candidates: ['Ash'] }, 5_000),
      statusVote: await brain.statusVote({ ...c, reportsRemaining: 2, required: 4 }, 5_000),
      blackoutSignal: await brain.blackoutSignal({ ...c, blackout: 1, round: 1, totalRounds: 3, candidates: ['Ash'], signals: [], mastermind: null, deciding: false }, 5_000),
      choose: await brain.choose({ ...c, blackout: 1, purpose: 'examine', candidates: ['Ash'] }, 5_000),
      react: await brain.react({ ...c, phase: 'day_discussion', speaker: 'Ash', message: 'cedar' }, 5_000),
      challenge: await brain.challenge({ ...c, speaker: 'Ash', message: 'cedar', seconds: 6 }, 5_000),
      grant: await brain.grant({ ...c, message: 'm', hands: ['Ash'] }, 5_000),
    };
    expect(results).toEqual(BRAIN_FALLBACKS);
  });
});

describe('hidden information stays with the seat', () => {
  it('prompts contain only the seat own log, notes and allies', async () => {
    const { brain, net } = seatBrain(() => ({ notes: 'private plan', message: 'ash is quiet' }));
    await brain.speak(speakCtx({ defending: true, transcript: 'Ash: "hi"', allies: [] }), 5_000);
    await brain.speak(speakCtx({ defending: true, transcript: 'Ash: "hi again"', allies: ['Flint'] }), 5_000);
    const userPrompt = (index: number) => (net.requests[index]?.body.messages as { content: string }[])[1]?.content ?? '';
    const first = userPrompt(0);
    const second = userPrompt(1);
    expect(first).not.toContain('Your fellow Infiltrators');
    expect(second).toContain('Your fellow Infiltrators');
    expect(second).toContain('private plan');
    expect(first).not.toContain('private plan');
  });
});

describe('createBrainFactory (05 section 2.3)', () => {
  const identity = seatIdentity('Cedar', 'infiltrator', 2);
  const keys = { XAI_API_KEY: 'k1', OPENROUTER_API_KEY: 'k2', ANTHROPIC_API_KEY: 'k3' };

  it('picks the transport and token limit per lobby model', async () => {
    const settings = loadLlmSettings(keys);
    const net = fakeFetch((request) => {
      if (request.url.includes('anthropic')) return anthropicMessage({ notes: 'n', message: 'ash is quiet' });
      return chatCompletion({ notes: 'n', message: 'ash is quiet' });
    });
    const factory = createBrainFactory(settings, mulberry32(1), undefined, { clock: createFakeClock(0), fetch: net.fetch });
    const ask = (brain: Brain) => brain.speak(speakCtx({ defending: true }), 5_000);

    const grok = factory(identity, gameConfig(), tableInfo(), 'grok:grok-4.6');
    expect(grok).toBeInstanceOf(ChatBrain);
    await ask(grok);
    expect(net.requests[0]?.url).toBe('https://api.x.ai/v1/chat/completions');
    expect(net.requests[0]?.body).toMatchObject({ model: 'grok-4.6', max_tokens: 1200, reasoning_effort: 'low' });
    expect(net.requests[0]?.body).not.toHaveProperty('provider');

    const router = factory(identity, gameConfig(), tableInfo(), 'openrouter:openai/gpt-6-luna');
    await ask(router);
    expect(net.requests[1]?.url).toBe('https://openrouter.ai/api/v1/chat/completions');
    expect(net.requests[1]?.body).toMatchObject({
      model: 'openai/gpt-6-luna',
      max_tokens: 4000,
      reasoning: { effort: 'low' },
      provider: { require_parameters: true },
    });

    const claude = factory(identity, gameConfig(), tableInfo(), 'claude:claude-opus-5');
    expect(claude).toBeInstanceOf(ClaudeBrain);
    await ask(claude);
    expect(net.requests[2]?.url).toBe('https://api.anthropic.com/v1/messages');
    expect(net.requests[2]?.body).toMatchObject({ model: 'claude-opus-5', max_tokens: 6000, output_config: { effort: 'medium' } });
  });

  it('keeps the provider default reasoning for a custom OpenRouter model, and falls back to the default option for an unknown id', async () => {
    const settings = loadLlmSettings({ ...keys, OPENROUTER_MODEL: 'acme/custom-1' });
    const net = fakeFetch(() => chatCompletion({ notes: 'n', message: 'ash is quiet' }));
    const factory = createBrainFactory(settings, mulberry32(1), undefined, { clock: createFakeClock(0), fetch: net.fetch });
    await factory(identity, gameConfig(), tableInfo(), 'openrouter:acme/custom-1').speak(speakCtx({ defending: true }), 5_000);
    expect(net.requests[0]?.body).not.toHaveProperty('reasoning');
    expect(net.requests[0]?.body).toMatchObject({ provider: { require_parameters: true } });
    await factory(identity, gameConfig(), tableInfo(), 'not-a-listed-model').speak(speakCtx({ defending: true }), 5_000);
    await factory(identity, gameConfig(), tableInfo(), null).speak(speakCtx({ defending: true }), 5_000);
    expect(net.requests[1]?.url).toBe('https://api.x.ai/v1/chat/completions');
    expect(net.requests[2]?.url).toBe('https://api.x.ai/v1/chat/completions');
  });

  it('returns the scripted MockBrain when there are no options', () => {
    const factory = createBrainFactory(loadLlmSettings({}), mulberry32(1), undefined, { clock: createFakeClock(0) });
    const brain = factory(identity, gameConfig(), tableInfo(), null);
    expect(brain).toBeInstanceOf(MockBrain);
    for (const method of ['speak', 'accuse', 'vote', 'statusVote', 'blackoutSignal', 'choose', 'react', 'challenge', 'grant']) {
      expect(typeof (brain as unknown as Record<string, unknown>)[method]).toBe('function');
    }
  });

  it('parses lobby ids', () => {
    expect(parseModelId('openrouter:~z-ai/glm-flash-latest')).toEqual({ provider: 'openrouter', model: '~z-ai/glm-flash-latest' });
    expect(parseModelId('grok:')).toBeNull();
    expect(parseModelId('mystery:x')).toBeNull();
    expect(parseModelId('nocolon')).toBeNull();
  });

  it('gives each seat its own random stream', async () => {
    const settings = loadLlmSettings({ XAI_API_KEY: 'k' });
    const net = fakeFetch(() => ({ notes: 'n', message: 'x' }));
    const factory = createBrainFactory(settings, mulberry32(9), undefined, { clock: createFakeClock(0), fetch: net.fetch });
    const jobs: string[] = [];
    for (let seat = 0; seat < 6; seat += 1) {
      const brain = factory(seatIdentity('Cedar', 'infiltrator', seat), gameConfig(), tableInfo(), null);
      await brain.speak(speakCtx({ defending: true }), 5_000);
      jobs.push(((net.requests.at(-1)?.body.messages as { content: string }[])[1]?.content ?? '').split('This turn: ')[1]?.split(',')[0] ?? '');
    }
    expect(new Set(jobs).size).toBeGreaterThan(1);
  });
});

describe('ClaudeBrain', () => {
  it('validates the same strict schemas and treats a refusal as no answer', async () => {
    const replies = [anthropicMessage({ notes: 'n', vote: 'Ash' }), anthropicMessage('no', 'refusal'), anthropicMessage({ notes: 'n', vote: 'Ash', x: 1 })];
    const net = fakeFetch((_request, index) => replies[index] as Response);
    const client = new AnthropicClient({ credential: { kind: 'api-key', value: 'k' }, clock: createFakeClock(0), fetch: net.fetch });
    const brain = new ClaudeBrain(seatIdentity('Cedar', 'infiltrator'), gameConfig(), tableInfo(), mulberry32(1), client, 'claude-test', 'high');
    const vote = () => brain.vote({ ...ctx(), candidates: ['Ash', 'Cedar'] }, 9_000);
    expect(await vote()).toBe('Ash');
    expect(await vote()).toBeNull();
    expect(await vote()).toBeNull();
    expect(net.requests[0]?.body).toMatchObject({ output_config: { effort: 'high' } });
  });
});
