// Day 1 ice breaker (02-rules-engine task 8.4). Covers ENG-ICE-01 to 08, ENG-INTRO-04, ENG-NARR-03 (the
// question inside the logged announcement), ENG-LIFE-07, and ENG-AI-06 (the call-start safeguard).
// Offline: a fake clock, a recording host, scripted Brains and Moderator, and seeded mulberry32. No
// Math.random and no Date.now. Every expected text is a literal from the brief (build/06 section 5) or
// the requirement.
//
// tests/helpers/game-driver.ts takes no QuestionProvider and no shared QuestionHistory, so `build` here
// constructs the Game from the same helper doubles. Private fields are reached by bracket access, as the
// other engine tests do: `killSeats` marks seats dead, and the Day 2 check sets the day number.
//
// Timeline with the default config (status reports off; Day 1 never holds the status vote anyway, build/03
// section 5). The intro holds 10,000 ms, so discussion opens at 10,000 ms. The ice breaker deadline is 40,000 ms
// (ICEBREAKER_WAIT_MS). A turn lasts turnSeconds, 30,000 ms. With 4 humans and 2 AI there are 6 ice
// breaker turns, so the ice breaker ends at 190,000 ms.
//
// Each accepted case has a contrasting case. The deadline checks use a question at 39,999 ms (accepted)
// against one at 40,000 ms (discarded), and the late-after-abort check has a control that resolves the
// same question before abort.

import { afterEach, describe, expect, it } from 'vitest';
import { neutralPersonaSource } from '../../src/server/agents/mock-brain.js';
import type { BrainFactory, SpeakContext } from '../../src/server/agents/contract.js';
import { Game } from '../../src/server/game.js';
import { speakingOrder } from '../../src/server/logic.js';
import { BUILT_IN_QUESTIONS, createQuestionHistory } from '../../src/server/questions.js';
import type { GameServices, QuestionHistory, QuestionProvider } from '../../src/server/services.js';
import { DEFAULT_CONFIG, type GameConfig, type InfiltratorSide } from '../../src/shared/protocol.js';
import { mulberry32 } from '../../src/shared/random.js';
import { createFakeClock, settle, type FakeClock } from '../helpers/fake-clock.js';
import { createRecordingHost, type RecordingHost } from '../helpers/recording-host.js';
import {
  scriptedBrainFactory,
  type BrainCall,
  type ScriptedBrainHandle,
} from '../helpers/scripted-brain.js';
import { createScriptedModerator, type ScriptedModeratorHandle } from '../helpers/scripted-moderator.js';
import { aiSeatsOf, killSeats, narrationTexts, nth } from '../helpers/engine-fixtures.js';
import { createGame, DEFAULT_START_MS } from '../helpers/game-driver.js';

/** Clock time when discussion opens: the end of the intro. */
const DISCUSSION_MS = 10_000;
/** The ice breaker deadline with pauseScale 1: gameStartedAt + ICEBREAKER_WAIT_MS. */
const DEADLINE_MS = 40_000;
/** One speaking turn: turnSeconds 30. */
const TURN_MS = 30_000;
/** Clock step of `until`, and its step limit. */
const STEP_MS = 1_000;
const MAX_STEPS = 400;
/** Table size of every test in mode 'ai': 4 humans and 2 AI. */
const HUMANS = 4;
const AIS = 2;
/** Table size in mode 'humans': 2 humans and 4 AI. */
const HUMANS_IN_HUMANS_MODE = 2;
const AIS_IN_HUMANS_MODE = 4;

/** The two wordings of icebreakerDone (build/06 section 5). */
const ICEBREAKER_DONE_TEXTS = [
  'Everyone has answered. Now talk it over: whose answer did not ring true?',
  'That is every answer. Now the discussion: which of them sounded made up?',
];

/** The two wordings of dayDiscussion for a given day (build/06 section 5). */
function dayDiscussionTexts(day: number): string[] {
  return [
    `Day ${day}. The table gathers to talk. Choose your words carefully.`,
    `Day ${day} begins. Everyone gets a turn to speak.`,
  ];
}

/** The text of the sent notice (build/03 section 18). */
const SENT = 'Sent. The table sees it when your turn ends, and you can still edit it until then.';

/** The Game and the doubles of one test, built by `build`. */
interface Built {
  readonly game: Game;
  readonly clock: FakeClock;
  readonly host: RecordingHost;
  readonly history: QuestionHistory;
  readonly humanIds: readonly string[];
  readonly screens: ScriptedModeratorHandle;
}

interface BuildOptions {
  clock: FakeClock;
  mode: InfiltratorSide;
  seed: number;
  config?: Partial<GameConfig>;
  /** False means no human is connected: no Audience. Default true. */
  audience?: boolean;
  questions?: QuestionProvider;
  history?: QuestionHistory;
  brain?: BrainFactory;
  pauseScale?: number;
}

const games: Game[] = [];

/** Builds one Game over the given clock, through createGame. Every Game is aborted after its test, which cancels its timers. */
function build(options: BuildOptions): Built {
  // Mode 'ai' needs more humans than AI, and mode 'humans' needs more AI than humans (validateTable).
  const humanCount = options.mode === 'ai' ? HUMANS : HUMANS_IN_HUMANS_MODE;
  const aiCount = options.mode === 'ai' ? AIS : AIS_IN_HUMANS_MODE;
  const humanIds = Array.from({ length: humanCount }, (_, index) => `h${index}`);
  const screens = createScriptedModerator({ kind: 'allow' });
  const driver = createGame({
    mode: options.mode,
    humans: humanCount,
    ais: aiCount,
    seed: options.seed,
    clock: options.clock,
    roomCode: 'ICE',
    connected: options.audience === false ? [] : humanIds,
    moderator: screens.moderator,
    brain: options.brain,
    questions: options.questions,
    history: options.history,
    pauseScale: options.pauseScale,
    config: { ...options.config },
  });
  games.push(driver.game);
  return { game: driver.game, clock: driver.clock, host: driver.host, history: driver.history, humanIds, screens };
}

afterEach(() => {
  for (const game of games.splice(0)) {
    game.abort();
  }
});

/**
 * Advances the fake clock one step at a time until `done()` holds. It returns at the first step where the
 * condition is true, and throws when the step limit is reached first.
 */
async function until(clock: FakeClock, done: () => boolean, label: string): Promise<void> {
  await settle();
  for (let step = 0; step < MAX_STEPS; step += 1) {
    if (done()) {
      return;
    }
    await clock.advance(STEP_MS);
  }
  if (done()) {
    return;
  }
  throw new Error(`${label}: not reached within ${MAX_STEPS} steps (now ${clock.now()})`);
}

/** True once the snapshot holds an ice breaker question (not the `null` of a pending request). */
function questionReady(game: Game): boolean {
  const ice = game.snapshot().icebreaker;
  return ice !== null && ice.question !== null;
}

/** The question in the snapshot. Throws when none is set, so a test fails instead of comparing undefined. */
function questionOf(game: Game): string {
  const ice = game.snapshot().icebreaker;
  if (ice === null || ice.question === null) {
    throw new Error('the snapshot has no ice breaker question');
  }
  return ice.question;
}

/** The speak contexts of one AI Brain, in call order. */
function speakContexts(handle: ScriptedBrainHandle): SpeakContext[] {
  return handle.calls
    .filter((call: BrainCall) => call.method === 'speak')
    .map((call) => call.ctx as SpeakContext);
}

/** The public player id of a human seat. */
function humanIdAt(game: Game, seat: number): string {
  const record = game.snapshot().seats.find((candidate) => candidate.seat === seat);
  if (record === undefined || record.humanId === null) {
    throw new Error(`seat ${seat} has no human`);
  }
  return record.humanId;
}

/** Marks seats dead in the private table. The Game reads `alive` from that record. */

/** One provider call, with the settle function the test uses to answer it. */
interface ProviderRequest {
  readonly side: InfiltratorSide;
  readonly deadlineAt: number;
  readonly signal: AbortSignal;
  resolve(value: string | null): void;
}

/** A scripted QuestionProvider and what it recorded. */
interface ScriptedProvider {
  readonly provider: QuestionProvider;
  readonly requests: ProviderRequest[];
  readonly prefetched: InfiltratorSide[];
}

/**
 * A QuestionProvider that records each request and each prefetch. With `answer`, every request also answers on
 * the fake clock with `value` at the absolute time `when(deadlineAt)`. Without it, the test settles the request by
 * calling its `resolve`.
 */
function scriptedProvider(
  clock: FakeClock,
  answer?: { when: (deadlineAt: number) => number; value: string | null },
): ScriptedProvider {
  const requests: ProviderRequest[] = [];
  const prefetched: InfiltratorSide[] = [];
  const provider: QuestionProvider = {
    request(side, opts) {
      return new Promise<string | null>((resolve) => {
        requests.push({ side, deadlineAt: opts.deadlineAt, signal: opts.signal, resolve });
        if (answer !== undefined) {
          const delay = Math.max(0, answer.when(opts.deadlineAt) - clock.now());
          clock.after(delay, () => resolve(answer.value));
        }
      });
    },
    prefetch(side) {
      prefetched.push(side);
    },
  };
  return { provider, requests, prefetched };
}

/** A QuestionProvider whose every request rejects. */
function rejectingProvider(): QuestionProvider {
  return {
    request() {
      return Promise.reject(new Error('the question service is down'));
    },
  };
}

/** Absolute clock time `ms` after the start of the default run. */
function atMs(ms: number): number {
  return DEFAULT_START_MS + ms;
}

describe('ENG-ICE-01: the ice breaker is round 0 and every living seat answers once', () => {
  it('ENG-ICE-01 ENG-ICE-05: round 0 runs one turn per seat in speaking order, then round 1 starts with no second opening line; contrast: with the ice breaker off, no ice breaker line is announced', async () => {
    const clock = createFakeClock(DEFAULT_START_MS);
    const b = build({ clock, mode: 'ai', seed: 11 });
    void b.game.run();
    await until(clock, () => b.game.phase === 'day_discussion', 'discussion');
    expect(clock.now()).toBe(atMs(DISCUSSION_MS));
    expect(b.game.snapshot().discussionRound).toBe(0);
    expect(questionReady(b.game)).toBe(true);

    const first = nth(b.humanIds, 0);
    await until(clock, () => b.game.snapshot().discussionRound === 1, 'round 1');
    const reveals = b.host.messagesTo(first, 'reveal');
    // A human opens the ice breaker when the AI are in disguise (build/19).
    const ai = new Set(aiSeatsOf(b.game));
    expect(reveals.map((message) => message.reveal.seat)).toEqual(speakingOrder([0, 1, 2, 3, 4, 5], 1, (seat) => !ai.has(seat)));
    expect(reveals.every((message) => message.reveal.passed)).toBe(true);
    expect(reveals.map((message) => message.reveal.at)).toEqual(
      Array.from({ length: 6 }, (_, index) => atMs(DISCUSSION_MS + (index + 1) * TURN_MS)),
    );
    expect(b.game.snapshot().icebreaker).toBeNull();

    const texts = narrationTexts(b.host, first);
    expect(texts.filter((text) => text.includes('ice breaker'))).toHaveLength(1);
    expect(texts.filter((text) => ICEBREAKER_DONE_TEXTS.includes(text))).toHaveLength(1);
    expect(texts.filter((text) => dayDiscussionTexts(1).includes(text))).toHaveLength(0);

    const offClock = createFakeClock(DEFAULT_START_MS);
    const off = build({ clock: offClock, mode: 'ai', seed: 11, config: { icebreaker: false } });
    void off.game.run();
    await until(offClock, () => off.game.phase === 'day_discussion', 'icebreaker off discussion');
    const offTexts = narrationTexts(off.host, nth(off.humanIds, 0));
    expect(offTexts.some((text) => text.includes('ice breaker'))).toBe(false);
    expect(offTexts.filter((text) => dayDiscussionTexts(1).includes(text))).toHaveLength(1);
  });

  it('ENG-ICE-01 ENG-ICE-05: every ice breaker answer is screened with the question; round 1 screens carry no ice breaker', async () => {
    const clock = createFakeClock(DEFAULT_START_MS);
    const scripted = scriptedBrainFactory({ behaviors: { speak: { text: 'an answer' }, statusVote: false } });
    const b = build({ clock, mode: 'ai', seed: 12, brain: scripted.factory });
    void b.game.run();
    await until(clock, () => questionReady(b.game), 'question');
    const question = questionOf(b.game);
    expect(BUILT_IN_QUESTIONS.ai).toContain(question);
    expect(narrationTexts(b.host, nth(b.humanIds, 0)).some((text) => text.includes(question))).toBe(true);

    await until(clock, () => b.game.snapshot().discussionRound === 1, 'round 1');
    const answers = b.screens.calls.filter((call) => call.input.message === 'an answer');
    // The two AI ice breaker answers come first, and each carries the question.
    expect(answers.slice(0, 2).map((call) => call.input.icebreaker)).toEqual([question, question]);
    // Contrast: a screen after the ice breaker has no icebreaker field.
    await until(clock, () => speakContexts(nth(scripted.brains, 0)).some((ctx) => ctx.round === 1), 'round 1 call');
    const later = b.screens.calls.filter((call) => call.input.message === 'an answer').slice(2);
    expect(later.length).toBeGreaterThan(0);
    expect(later.every((call) => call.input.icebreaker === undefined)).toBe(true);
  });

  it('ENG-ICE-05: each ice breaker speak call carries the question with round 0, and round 1 carries no ice breaker key', async () => {
    const clock = createFakeClock(DEFAULT_START_MS);
    const scripted = scriptedBrainFactory({ behaviors: { speak: { text: 'an answer' }, statusVote: false } });
    const b = build({ clock, mode: 'ai', seed: 13, brain: scripted.factory });
    void b.game.run();
    await until(clock, () => questionReady(b.game), 'question');
    const question = questionOf(b.game);
    await until(clock, () => speakContexts(nth(scripted.brains, 0)).some((ctx) => ctx.round === 1), 'round 1 call');

    const aiOne = speakContexts(nth(scripted.brains, 0));
    const round0 = aiOne.filter((ctx) => ctx.round === 0);
    expect(round0.map((ctx) => ctx.icebreaker)).toEqual([question]);
    expect(round0[0]?.totalRounds).toBe(1);
    // Contrast: the round 1 context has no icebreaker key, and its round is 1.
    const round1 = aiOne.filter((ctx) => ctx.round === 1);
    expect(round1.length).toBeGreaterThan(0);
    expect(round1.every((ctx) => !('icebreaker' in ctx))).toBe(true);
  });

  it('ENG-ICE-06 ENG-NARR-03: an ice breaker answer carries the suffix " (answering the ice breaker)" and the question is logged, both in the Transcript later speakers read', async () => {
    const clock = createFakeClock(DEFAULT_START_MS);
    const scripted = scriptedBrainFactory({ behaviors: { speak: { text: 'an answer' }, statusVote: false } });
    const b = build({ clock, mode: 'ai', seed: 14, brain: scripted.factory });
    void b.game.run();
    await until(clock, () => questionReady(b.game), 'question');
    const question = questionOf(b.game);
    await until(clock, () => speakContexts(nth(scripted.brains, 0)).some((ctx) => ctx.round === 1), 'round 1 call');

    const later = speakContexts(nth(scripted.brains, 0)).find((ctx) => ctx.round === 1);
    if (later === undefined) {
      throw new Error('no round 1 speak context');
    }
    expect(later.transcript).toContain('Narrator: Day 1');
    expect(later.transcript).toContain(question);
    expect(later.transcript).toContain(' (answering the ice breaker): "an answer"');
  });

  it("ENG-ICE-06: a challenge during the ice breaker opens no challenge; the speaker's own send in that turn is accepted", async () => {
    const clock = createFakeClock(DEFAULT_START_MS);
    const b = build({ clock, mode: 'ai', seed: 15 });
    killSeats(b.game, aiSeatsOf(b.game));
    void b.game.run();
    await until(clock, () => b.game.phase === 'day_discussion', 'discussion');
    await until(clock, () => b.game.snapshot().turn !== null, 'ice breaker turn');

    const speakerSeat = b.game.snapshot().turn?.speakerSeat;
    if (speakerSeat === undefined) {
      throw new Error('no ice breaker turn is open');
    }
    const speakerId = humanIdAt(b.game, speakerSeat);
    const other = b.humanIds.find((memberId) => memberId !== speakerId);
    if (other === undefined) {
      throw new Error('no other human');
    }
    const noticesBefore = b.host.messagesTo(other, 'notice').length;
    b.game.handle(other, { t: 'challenge', raised: true });
    expect(b.game.snapshot().challenge).toBeNull();
    expect(b.game.snapshot().challengesUsed).toEqual([]);
    expect(b.host.messagesTo(other, 'notice')).toHaveLength(noticesBefore);

    // Contrast: the speaker's own explicit send in this turn is accepted with the sent notice.
    b.game.handle(speakerId, { t: 'say', text: 'My answer' });
    const notices = b.host.messagesTo(speakerId, 'notice');
    expect(notices[notices.length - 1]?.text).toBe(SENT);
    expect(b.screens.calls.some((call) => call.input.message === 'my answer')).toBe(true);
  });
});

describe('ENG-ICE-02: the generated question, the deadline, and the fallback', () => {
  it('ENG-INTRO-04 ENG-ICE-02: the provider receives gameStartedAt + round(40,000 × pauseScale); contrast: pauseScale 1.5 gives 60,000 ms', async () => {
    const clock = createFakeClock(DEFAULT_START_MS);
    const p = scriptedProvider(clock);
    const b = build({ clock, mode: 'ai', seed: 21, questions: p.provider });
    void b.game.run();
    await until(clock, () => b.game.phase === 'day_discussion', 'discussion');
    expect(p.requests).toHaveLength(1);
    expect(p.requests[0]?.deadlineAt).toBe(atMs(DEADLINE_MS));
    expect(p.requests[0]?.side).toBe('ai');

    // With pauseScale 1.5 the intro is 15,000 ms and the deadline 60,000 ms.
    const scaledClock = createFakeClock(DEFAULT_START_MS);
    const scaled = scriptedProvider(scaledClock);
    const s = build({ clock: scaledClock, mode: 'ai', seed: 21, questions: scaled.provider, pauseScale: 1.5 });
    void s.game.run();
    await until(scaledClock, () => s.game.phase === 'day_discussion', 'scaled discussion');
    expect(scaled.requests).toHaveLength(1);
    expect(scaled.requests[0]?.deadlineAt).toBe(atMs(60_000));
  });

  it('ENG-ICE-02: while it waits the question is null; a question that arrives before the deadline starts the ice breaker at once', async () => {
    const clock = createFakeClock(DEFAULT_START_MS);
    const p = scriptedProvider(clock, { when: () => atMs(35_000), value: 'Generated one?' });
    const b = build({ clock, mode: 'ai', seed: 22, questions: p.provider });
    void b.game.run();
    await until(clock, () => b.game.phase === 'day_discussion', 'discussion');
    expect(b.game.snapshot().icebreaker).toEqual({ question: null });

    await until(clock, () => questionReady(b.game), 'question');
    expect(clock.now()).toBe(atMs(35_000));
    expect(b.game.snapshot().icebreaker).toEqual({ question: 'Generated one?' });
    expect(b.game.snapshot().turn).not.toBeNull();
    expect(narrationTexts(b.host, nth(b.humanIds, 0)).some((text) => text.includes('Generated one?'))).toBe(true);
    expect(b.history.recent('ai')).toEqual(['Generated one?']);
  });

  it('ENG-ICE-08 ENG-ICE-02: a question that arrives at 39,999 ms, one millisecond before the deadline, is used (the control for the deadline cases)', async () => {
    const clock = createFakeClock(DEFAULT_START_MS);
    const p = scriptedProvider(clock, { when: (deadlineAt) => deadlineAt - 1, value: 'Just in time?' });
    const b = build({ clock, mode: 'ai', seed: 23, questions: p.provider });
    void b.game.run();
    await clock.advanceTo(atMs(DEADLINE_MS - 1));
    await settle();
    expect(clock.now()).toBe(atMs(DEADLINE_MS - 1));
    expect(b.game.snapshot().icebreaker).toEqual({ question: 'Just in time?' });
    expect(b.history.recent('ai')).toEqual(['Just in time?']);
  });

  it('ENG-ICE-08 ENG-ICE-02: a question that arrives exactly at the deadline, 40,000 ms, loses to the fallback and is not recorded', async () => {
    const clock = createFakeClock(DEFAULT_START_MS);
    const p = scriptedProvider(clock, { when: (deadlineAt) => deadlineAt, value: 'Too late one?' });
    const b = build({ clock, mode: 'ai', seed: 24, questions: p.provider });
    void b.game.run();
    await clock.advanceTo(atMs(DEADLINE_MS));
    await settle();
    const question = questionOf(b.game);
    expect(question).not.toBe('Too late one?');
    expect(BUILT_IN_QUESTIONS.ai).toContain(question);
    expect(b.history.recent('ai')).toEqual([question]);
    expect(narrationTexts(b.host, nth(b.humanIds, 0)).some((text) => text.includes('Too late one?'))).toBe(false);
  });

  it('ENG-ICE-08 ENG-ICE-02: a question that arrives one millisecond after the deadline is discarded and the fallback is used', async () => {
    const clock = createFakeClock(DEFAULT_START_MS);
    const p = scriptedProvider(clock, { when: (deadlineAt) => deadlineAt + 1, value: 'Way too late?' });
    const b = build({ clock, mode: 'ai', seed: 25, questions: p.provider });
    void b.game.run();
    await clock.advanceTo(atMs(DEADLINE_MS + 1));
    await settle();
    const question = questionOf(b.game);
    expect(question).not.toBe('Way too late?');
    expect(BUILT_IN_QUESTIONS.ai).toContain(question);
    expect(b.history.recent('ai')).toEqual([question]);
    expect(narrationTexts(b.host, nth(b.humanIds, 0)).some((text) => text.includes('Way too late?'))).toBe(false);
  });

  it.each([
    ['null', null],
    ['a blank string', '   '],
  ])('ENG-ICE-02: a provider answer of %s is not a question, so the fallback is used at once', async (_label, value) => {
    const clock = createFakeClock(DEFAULT_START_MS);
    const p = scriptedProvider(clock, { when: () => atMs(DISCUSSION_MS), value });
    const b = build({ clock, mode: 'humans', seed: 26, questions: p.provider });
    void b.game.run();
    await until(clock, () => questionReady(b.game), 'fallback');
    expect(clock.now()).toBe(atMs(DISCUSSION_MS));
    const question = questionOf(b.game);
    expect(BUILT_IN_QUESTIONS.humans).toContain(question);
    expect(b.history.recent('humans')).toEqual([question]);
  });

  it('ENG-ICE-02: a rejecting provider gives the fallback at once, with no wait; contrast: a non-blank answer is kept exactly as written', async () => {
    const clock = createFakeClock(DEFAULT_START_MS);
    const b = build({ clock, mode: 'ai', seed: 27, questions: rejectingProvider() });
    void b.game.run();
    await until(clock, () => questionReady(b.game), 'fallback');
    expect(clock.now()).toBe(atMs(DISCUSSION_MS));
    expect(BUILT_IN_QUESTIONS.ai).toContain(questionOf(b.game));

    const keptClock = createFakeClock(DEFAULT_START_MS);
    const kept = scriptedProvider(keptClock, { when: () => atMs(DISCUSSION_MS), value: '  Keep my spacing?  ' });
    const c = build({ clock: keptClock, mode: 'ai', seed: 27, questions: kept.provider });
    void c.game.run();
    await until(keptClock, () => questionReady(c.game), 'kept');
    expect(c.game.snapshot().icebreaker).toEqual({ question: '  Keep my spacing?  ' });
  });
});

describe('ENG-ICE-02 ENG-LIFE-07 ENG-AI-06: no provider, no Audience, and the call-start safeguard', () => {
  it('ENG-ICE-02: with no QuestionProvider the fallback is used at discussion start with no wait; contrast: a provider with an Audience waits with null', async () => {
    const clock = createFakeClock(DEFAULT_START_MS);
    const b = build({ clock, mode: 'ai', seed: 31 });
    void b.game.run();
    await until(clock, () => b.game.phase === 'day_discussion', 'discussion');
    expect(clock.now()).toBe(atMs(DISCUSSION_MS));
    const question = questionOf(b.game);
    expect(BUILT_IN_QUESTIONS.ai).toContain(question);
    expect(b.history.recent('ai')).toEqual([question]);

    const waitClock = createFakeClock(DEFAULT_START_MS);
    const waiting = scriptedProvider(waitClock);
    const w = build({ clock: waitClock, mode: 'ai', seed: 31, questions: waiting.provider });
    void w.game.run();
    await until(waitClock, () => w.game.phase === 'day_discussion', 'waiting discussion');
    expect(w.game.snapshot().icebreaker).toEqual({ question: null });
  });

  it('ENG-ICE-02 ENG-LIFE-07: with no Audience the fallback is used at once, the provider is never called, and no AI call starts until an Audience returns', async () => {
    const clock = createFakeClock(DEFAULT_START_MS);
    const p = scriptedProvider(clock, { when: () => atMs(DEADLINE_MS), value: 'Never asked?' });
    const scripted = scriptedBrainFactory({ behaviors: { speak: { text: 'an answer' }, statusVote: false } });
    const b = build({ clock, mode: 'ai', seed: 32, audience: false, questions: p.provider, brain: scripted.factory });
    void b.game.run();
    await until(clock, () => b.game.phase === 'day_discussion', 'discussion');
    expect(clock.now()).toBe(atMs(DISCUSSION_MS));
    expect(questionReady(b.game)).toBe(true);
    expect(p.requests).toHaveLength(0);
    expect(p.prefetched).toHaveLength(0);

    // The whole ice breaker and round 1 pass with no AI call, because no member is connected.
    await until(clock, () => b.game.snapshot().discussionRound === 1, 'round 1');
    for (const handle of scripted.brains) {
      expect(speakContexts(handle)).toHaveLength(0);
    }

    // Contrast: once a member connects, the next AI decision makes its call.
    for (const memberId of b.humanIds) {
      b.host.setConnected(memberId, true);
    }
    await until(clock, () => scripted.brains.some((handle) => speakContexts(handle).length > 0), 'AI call');
    expect(p.requests).toHaveLength(0);
  });

  it("ENG-AI-06 ENG-LIFE-07: the next Game's ice breaker asks the provider once an Audience is back; the Game with no Audience asked nothing", async () => {
    const clockA = createFakeClock(DEFAULT_START_MS);
    const providerA = scriptedProvider(clockA, { when: () => atMs(35_000), value: 'Without audience?' });
    const a = build({ clock: clockA, mode: 'ai', seed: 33, audience: false, questions: providerA.provider });
    void a.game.run();
    await until(clockA, () => a.game.phase === 'day_discussion', 'game A discussion');
    expect(providerA.requests).toHaveLength(0);
    expect(questionReady(a.game)).toBe(true);

    const clockB = createFakeClock(DEFAULT_START_MS);
    const providerB = scriptedProvider(clockB, { when: () => atMs(35_000), value: 'Audience is back?' });
    const b = build({ clock: clockB, mode: 'ai', seed: 33, questions: providerB.provider });
    void b.game.run();
    await until(clockB, () => questionReady(b.game), 'game B question');
    expect(providerB.requests).toHaveLength(1);
    expect(b.game.snapshot().icebreaker).toEqual({ question: 'Audience is back?' });
  });

  it('ENG-INTRO-04 ENG-ICE-02: a deadline already past when discussion opens uses the fallback at once and starts no call', async () => {
    // With pauseScale 0.5 the deadline is 20,000 ms. A day-first Day 1 opens at the end of the 5,000 ms intro, before
    // it, so this table opens with a blackout: its two unscaled 15,000 ms rounds put the Day 1 discussion after it.
    const clock = createFakeClock(DEFAULT_START_MS);
    const p = scriptedProvider(clock, { when: () => atMs(21_000), value: 'Too slow?' });
    const b = build({ clock, mode: 'ai', seed: 34, questions: p.provider, pauseScale: 0.5, config: { startWithDay: false } });
    void b.game.run();
    await until(clock, () => b.game.phase === 'day_discussion', 'discussion');
    expect(p.requests).toHaveLength(0);
    expect(questionReady(b.game)).toBe(true);
    expect(b.game.snapshot().turn).not.toBeNull();
  });
});

describe('ENG-INTRO-04: the intro prefetch', () => {
  it('ENG-INTRO-04: the intro prefetch is called exactly once per Game, for its mode; a humans Game prefetches the humans side', async () => {
    const clock = createFakeClock(DEFAULT_START_MS);
    const p = scriptedProvider(clock);
    const b = build({ clock, mode: 'ai', seed: 41, questions: p.provider });
    void b.game.run();
    await until(clock, () => b.game.phase === 'day_discussion', 'discussion');
    expect(p.prefetched).toEqual(['ai']);

    const humansClock = createFakeClock(DEFAULT_START_MS);
    const h = scriptedProvider(humansClock);
    const humans = build({ clock: humansClock, mode: 'humans', seed: 41, questions: h.provider });
    void humans.game.run();
    await until(humansClock, () => humans.game.phase === 'day_discussion', 'humans discussion');
    expect(h.prefetched).toEqual(['humans']);
  });

  it('ENG-INTRO-04 ENG-LIFE-07: no prefetch with no Audience or with the ice breaker off; the Audience with the ice breaker on prefetches once (contrast)', async () => {
    const noAudienceClock = createFakeClock(DEFAULT_START_MS);
    const noAudience = scriptedProvider(noAudienceClock);
    const a = build({ clock: noAudienceClock, mode: 'ai', seed: 42, audience: false, questions: noAudience.provider });
    void a.game.run();
    await until(noAudienceClock, () => a.game.phase === 'day_discussion', 'no audience');
    expect(noAudience.prefetched).toHaveLength(0);

    const offClock = createFakeClock(DEFAULT_START_MS);
    const off = scriptedProvider(offClock);
    const o = build({ clock: offClock, mode: 'ai', seed: 42, config: { icebreaker: false }, questions: off.provider });
    void o.game.run();
    await until(offClock, () => o.game.phase === 'day_discussion', 'icebreaker off');
    expect(off.prefetched).toHaveLength(0);
    expect(off.requests).toHaveLength(0);
  });
});

describe('ENG-ICE-04 ENG-ICE-03: the question history', () => {
  /** Plays one Game with no provider to its ice breaker question, then aborts it. */
  async function servedQuestion(history: QuestionHistory, mode: InfiltratorSide, seed: number): Promise<string> {
    const clock = createFakeClock(DEFAULT_START_MS);
    const b = build({ clock, mode, seed, history });
    void b.game.run();
    await until(clock, () => questionReady(b.game), 'served question');
    const question = questionOf(b.game);
    b.game.abort();
    return question;
  }

  it('ENG-ICE-04: four successive Games sharing one history never repeat a built-in question while an unseen one remains', async () => {
    const history = createQuestionHistory();
    const served: string[] = [];
    for (let seed = 51; seed < 55; seed += 1) {
      served.push(await servedQuestion(history, 'ai', seed));
    }
    expect(new Set(served).size).toBe(4);
    for (const question of served) {
      expect(BUILT_IN_QUESTIONS.ai).toContain(question);
    }
    expect(history.recent('ai')).toEqual(served);
  });

  it('ENG-ICE-04: with 15 of 16 served, the next Game serves the one unseen question; contrast: a humans Game with the same history never serves an ai question', async () => {
    const history = createQuestionHistory();
    const unseen = nth(BUILT_IN_QUESTIONS.ai, 15);
    for (const question of BUILT_IN_QUESTIONS.ai.slice(0, 15)) {
      history.record('ai', question);
    }
    expect(await servedQuestion(history, 'ai', 61)).toBe(unseen);

    const humans = await servedQuestion(history, 'humans', 62);
    expect(BUILT_IN_QUESTIONS.humans).toContain(humans);
    expect(BUILT_IN_QUESTIONS.ai).not.toContain(humans);
  });

  it('ENG-ICE-04: with all 16 served, the next Game reuses a built-in question and records it without failing', async () => {
    const history = createQuestionHistory();
    for (const question of BUILT_IN_QUESTIONS.ai) {
      history.record('ai', question);
    }
    const reused = await servedQuestion(history, 'ai', 71);
    expect(BUILT_IN_QUESTIONS.ai).toContain(reused);
    expect(history.recent('ai')).toHaveLength(BUILT_IN_QUESTIONS.ai.length + 1);
    expect(history.recent('ai').at(-1)).toBe(reused);
  });

  it('ENG-ICE-03: modes never mix in one shared history', async () => {
    const history = createQuestionHistory();
    const humansQuestion = await servedQuestion(history, 'humans', 81);
    const aiQuestion = await servedQuestion(history, 'ai', 82);
    expect(history.recent('humans')).toEqual([humansQuestion]);
    expect(history.recent('ai')).toEqual([aiQuestion]);
    expect(BUILT_IN_QUESTIONS.humans).toContain(humansQuestion);
    expect(BUILT_IN_QUESTIONS.ai).toContain(aiQuestion);
  });
});

describe('ENG-ICE-08: a late question after abort announces nothing', () => {
  it('ENG-ICE-08: a question that arrives after abort is discarded, is not recorded, and announces nothing; the request signal is aborted', async () => {
    const clock = createFakeClock(DEFAULT_START_MS);
    const p = scriptedProvider(clock);
    const b = build({ clock, mode: 'ai', seed: 91, questions: p.provider });
    const outcome = b.game.run();
    await until(clock, () => p.requests.length === 1, 'request');
    const request = nth(p.requests, 0);
    await until(clock, () => clock.now() >= atMs(35_000), 'before abort');

    b.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
    expect(request.signal.aborted).toBe(true);
    const before = b.host.publicLog.length;
    request.resolve('Arrived after abort?');
    await settle();
    await clock.advance(120_000);
    expect(b.host.publicLog.length).toBe(before);
    expect(narrationTexts(b.host, nth(b.humanIds, 0)).some((text) => text.includes('Arrived after abort?'))).toBe(false);
    expect(b.history.recent('ai')).toEqual([]);
  });

  it('ENG-ICE-08 control: the same question resolved before abort is announced and recorded', async () => {
    const clock = createFakeClock(DEFAULT_START_MS);
    const p = scriptedProvider(clock);
    const b = build({ clock, mode: 'ai', seed: 91, questions: p.provider });
    void b.game.run();
    await until(clock, () => p.requests.length === 1, 'request');
    nth(p.requests, 0).resolve('Arrived before abort?');
    await until(clock, () => questionReady(b.game), 'question');
    expect(b.game.snapshot().icebreaker).toEqual({ question: 'Arrived before abort?' });
    expect(narrationTexts(b.host, nth(b.humanIds, 0)).some((text) => text.includes('Arrived before abort?'))).toBe(true);
    expect(b.history.recent('ai')).toEqual(['Arrived before abort?']);
    b.game.abort();
  });
});

describe('ENG-ICE-07: the ice breaker is Day 1 only and needs icebreaker on', () => {
  it('ENG-ICE-07: with icebreaker off, Day 1 announces dayDiscussion, makes no request, and starts discussion round 1 at once; contrast: on, the same provider is asked', async () => {
    const clock = createFakeClock(DEFAULT_START_MS);
    const p = scriptedProvider(clock, { when: () => atMs(35_000), value: 'Not asked?' });
    const b = build({ clock, mode: 'ai', seed: 101, config: { icebreaker: false }, questions: p.provider });
    void b.game.run();
    await until(clock, () => b.game.phase === 'day_discussion', 'discussion');
    expect(clock.now()).toBe(atMs(DISCUSSION_MS));
    expect(b.game.snapshot().discussionRound).toBe(1);
    expect(b.game.snapshot().icebreaker).toBeNull();
    expect(p.requests).toHaveLength(0);
    const texts = narrationTexts(b.host, nth(b.humanIds, 0));
    expect(texts.filter((text) => dayDiscussionTexts(1).includes(text))).toHaveLength(1);
    expect(texts.some((text) => text.includes('ice breaker'))).toBe(false);

    const onClock = createFakeClock(DEFAULT_START_MS);
    const asked = scriptedProvider(onClock, { when: () => atMs(35_000), value: 'Asked?' });
    const on = build({ clock: onClock, mode: 'ai', seed: 101, questions: asked.provider });
    void on.game.run();
    await until(onClock, () => questionReady(on.game), 'asked');
    expect(asked.requests).toHaveLength(1);
  });

  it('ENG-ICE-07: on Day 2 the Game announces dayDiscussion and runs no ice breaker, even with a provider and an Audience', async () => {
    const clock = createFakeClock(DEFAULT_START_MS);
    const p = scriptedProvider(clock, { when: () => atMs(35_000), value: 'Day two?' });
    const b = build({ clock, mode: 'ai', seed: 111, questions: p.provider });
    // The accusations slot still parks, so Day 2 is reached by starting the day count one before Day 1.
    b.game['table'].dayNumber = 1;
    void b.game.run();
    await until(clock, () => b.game.phase === 'day_discussion', 'day 2 discussion');
    expect(clock.now()).toBe(atMs(DISCUSSION_MS));
    expect(b.game.snapshot().dayNumber).toBe(2);
    expect(b.game.snapshot().icebreaker).toBeNull();
    expect(b.game.snapshot().discussionRound).toBe(1);
    expect(p.requests).toHaveLength(0);
    const texts = narrationTexts(b.host, nth(b.humanIds, 0));
    expect(texts.filter((text) => dayDiscussionTexts(2).includes(text))).toHaveLength(1);
    expect(texts.some((text) => text.includes('ice breaker'))).toBe(false);
  });
});
