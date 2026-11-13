// Game work, tokens, waits, and abort (02-rules-engine task 6.2). Covers ENG-SVC-01, ENG-SVC-02,
// ENG-SVC-04, ENG-SVC-09, ENG-MOD-04, ENG-LIFE-03, ENG-LIFE-04, ENG-LIFE-05, ENG-LIFE-06, ENG-AI-02,
// ENG-AI-05. Offline, fake clock, scripted Brain. The Game's private machinery is reached with bracket
// access (`game['work']`), which TypeScript allows for private members. No Math.random, no timers here.
//
// Every accepted case has a contrasting case. Controls run a deliberately naive helper that skips the
// guard, and the same assertion must fail for it.

import { describe, expect, it } from 'vitest';
import {
  BRAIN_FALLBACKS,
  type Brain,
  type BrainFactory,
} from '../../src/server/agents/contract.js';
import { Game, GameAborted, type WorkScope } from '../../src/server/game.js';
import type { GameServices } from '../../src/server/services.js';
import { DEFAULT_CONFIG, type GameConfig } from '../../src/shared/protocol.js';
import { mulberry32 } from '../../src/shared/random.js';
import { createFakeClock, type FakeClock } from '../helpers/fake-clock.js';
import { createRecordingHost, type RecordingHost } from '../helpers/recording-host.js';
import { createScriptedBrain, distinctiveContext } from '../helpers/scripted-brain.js';

const START_MS = 1_700_000_000_000;
const HUMANS = ['human-ada', 'human-bo', 'human-cy', 'human-di'] as const;

/** The value a reaction call falls back to. Same type as `Brain.react`'s result. */
type ReactResult = Awaited<ReturnType<NonNullable<Brain['react']>>>;

/** Fallback values used by the tests that are not tied to one Brain method. */
const UNVERIFIED = 'unverified';
const FALLBACK_QUESTION = 'built-in question';

interface Harness {
  game: Game;
  clock: FakeClock;
  host: RecordingHost;
}

function config(): GameConfig {
  return {
    ...DEFAULT_CONFIG,
    infiltratorSide: 'ai',
    humanCount: 4,
    aiCount: 2,
    aiModels: [],
  };
}

function makeGame(): Harness {
  const clock = createFakeClock(START_MS);
  const host = createRecordingHost({ members: HUMANS });
  const brainFactory: BrainFactory = () => {
    throw new Error('no brain factory call in this test');
  };
  const services: GameServices = {
    clock,
    rng: mulberry32(7),
    brainFactory,
    moderator: {
      screen: () => {
        throw new Error('no moderator call in this test');
      },
    },
    personas: {
      create: () => {
        throw new Error('no persona call in this test');
      },
    },
    history: { recent: () => [], record: () => {} },
  };
  const game = new Game({
    roomCode: 'WXYZ',
    config: config(),
    humanIds: HUMANS,
    host,
    services,
  });
  return { game, clock, host };
}

/** A promise the test settles by hand. */
interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

/** A box that records the AbortSignal a work call received. Reading it before a call ran is an error. */
interface SignalBox {
  signal?: AbortSignal;
}

function signalBox(): SignalBox {
  return {};
}

function capturedSignal(box: SignalBox): AbortSignal {
  if (box.signal === undefined) {
    throw new Error('the work call did not receive a signal');
  }
  return box.signal;
}

/** Accepts a Brain speak result of the shape `{ text: string | null }`. */
function acceptSpeak(value: unknown): { text: string | null } | undefined {
  if (typeof value !== 'object' || value === null || !('text' in value)) {
    return undefined;
  }
  const text = value.text;
  return text === null || typeof text === 'string' ? { text } : undefined;
}

/** Accepts a Brain choice of the shape `string | null`. */
function acceptChoice(value: unknown): string | null | undefined {
  return value === null || typeof value === 'string' ? value : undefined;
}

/** Accepts a plain string. Used for scopes that are not tied to one Brain method. */
function acceptText(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * Accepts a Brain reaction of the shape `{ kind: 'thumbs_up' | 'thumbs_down' }` or `null`. Any
 * other value, including a wrong kind, is undefined so the call falls back to `null`.
 */
function acceptReaction(value: unknown): ReactResult | undefined {
  if (value === null) {
    return null;
  }
  if (typeof value !== 'object' || value === null || !('kind' in value)) {
    return undefined;
  }
  const kind = value.kind;
  if (kind === 'thumbs_up' || kind === 'thumbs_down') {
    return { kind };
  }
  return undefined;
}

/** Work with the guard removed: applies whatever the call returns, late or not. Used as a control. */
function naiveWork<T>(
  fallback: T,
  run: (signal: AbortSignal) => Promise<unknown>,
  accept: (value: unknown) => T | undefined,
): Promise<T> {
  const signal = new AbortController().signal;
  return run(signal).then(
    (value) => accept(value) ?? fallback,
    () => fallback,
  );
}

/** Calls `game.work` for speak with the given scope and deadline. */
function speakWork(
  game: Game,
  brain: ReturnType<typeof createScriptedBrain>['brain'],
  scope: WorkScope,
  deadlineAt: number,
  budgetMs: number,
  runs?: { count: number },
) {
  return game['work']<{ text: string | null }>(
    scope,
    deadlineAt,
    BRAIN_FALLBACKS.speak,
    (signal) => {
      if (runs !== undefined) runs.count += 1;
      return brain.speak(distinctiveContext('speak', signal), budgetMs);
    },
    acceptSpeak,
  );
}

describe('ENG-LIFE-03 scope table: accepted in scope, discarded out of scope', () => {
  it('phase scope: a Guardian choice survives a blackout-round change and is accepted', async () => {
    const { game } = makeGame();
    game['enterPhase']('blackout');
    const d = deferred<string | null>();
    const { brain } = createScriptedBrain({ behaviors: { choose: () => d.promise } });
    const scope = game['phaseScope']();

    const result = game['work']<string | null>(
      scope,
      START_MS + 10_000,
      BRAIN_FALLBACKS.choose,
      (signal) => brain.choose(distinctiveContext('choose', signal), 9_000),
      acceptChoice,
    );
    game['openWindow']();
    game['openWindow']();
    d.resolve('Ash');

    expect(await result).toBe('Ash');
  });

  it('contrast: the same Guardian choice is discarded when the blackout phase ends', async () => {
    const { game } = makeGame();
    game['enterPhase']('blackout');
    const d = deferred<string | null>();
    const { brain } = createScriptedBrain({ behaviors: { choose: () => d.promise } });
    const scope = game['phaseScope']();

    const result = game['work']<string | null>(
      scope,
      START_MS + 10_000,
      BRAIN_FALLBACKS.choose,
      (signal) => brain.choose(distinctiveContext('choose', signal), 9_000),
      acceptChoice,
    );
    game['enterPhase']('lights_on');
    d.resolve('Ash');

    expect(await result).toBeUndefined();
  });

  it('phase scope: a final-vote call survives an ask-window change and is accepted', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_vote');
    const d = deferred<string | null>();
    const { brain } = createScriptedBrain({ behaviors: { vote: () => d.promise } });
    const scope = game['phaseScope']();

    const result = game['work']<string | null>(
      scope,
      START_MS + 5_000,
      BRAIN_FALLBACKS.vote,
      (signal) => brain.vote(distinctiveContext('vote', signal), 4_000),
      acceptChoice,
    );
    game['openWindow']();
    d.resolve('Birch');

    expect(await result).toBe('Birch');
  });

  it('contrast: a final-vote call is discarded when the day_vote phase exits', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_vote');
    const d = deferred<string | null>();
    const { brain } = createScriptedBrain({ behaviors: { vote: () => d.promise } });
    const scope = game['phaseScope']();

    const result = game['work']<string | null>(
      scope,
      START_MS + 5_000,
      BRAIN_FALLBACKS.vote,
      (signal) => brain.vote(distinctiveContext('vote', signal), 4_000),
      acceptChoice,
    );
    game['enterPhase']('day_result');
    d.resolve('Birch');

    expect(await result).toBeUndefined();
  });

  it('window scope: a speak result is accepted inside its own window', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    const d = deferred<{ text: string | null }>();
    const { brain } = createScriptedBrain({ behaviors: { speak: () => d.promise } });
    const scope = game['windowScope']();

    const result = speakWork(game, brain, scope, START_MS + 10_000, 9_000);
    d.resolve({ text: 'in window' });

    expect(await result).toEqual({ text: 'in window' });
  });

  it('contrast: a speak result is discarded at the next decision window, with no fallback', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    const d = deferred<{ text: string | null }>();
    const { brain } = createScriptedBrain({ behaviors: { speak: () => d.promise } });
    const scope = game['windowScope']();

    const result = speakWork(game, brain, scope, START_MS + 10_000, 9_000);
    game['openWindow']();
    d.resolve({ text: 'late' });

    expect(await result).toBeUndefined();
    expect(await result).not.toEqual(BRAIN_FALLBACKS.speak);
  });

  it('segment scope: a reaction survives a 4 s batch boundary, with no token change', async () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    game['openSegment'](START_MS + 20_000);
    const d = deferred<ReactResult>();
    const scope = game['segmentScope']();

    const result = game['work']<ReactResult>(
      scope,
      START_MS + 15_000,
      BRAIN_FALLBACKS.react,
      () => d.promise,
      acceptReaction,
    );
    await clock.advance(4_000);
    d.resolve({ kind: 'thumbs_up' });

    expect(await result).toEqual({ kind: 'thumbs_up' });
  });

  it('contrast: the same reaction is discarded after a superseding reveal', async () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    game['openSegment'](START_MS + 20_000);
    const d = deferred<ReactResult>();
    const scope = game['segmentScope']();

    const result = game['work']<ReactResult>(
      scope,
      START_MS + 15_000,
      BRAIN_FALLBACKS.react,
      () => d.promise,
      acceptReaction,
    );
    await clock.advance(4_000);
    game['advanceReveal']();
    d.resolve({ kind: 'thumbs_down' });

    expect(await result).toBeUndefined();
  });

  it('segment scope: a reaction is discarded when its Segment ends', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    game['openSegment'](START_MS + 20_000);
    const d = deferred<ReactResult>();
    const scope = game['segmentScope']();

    const result = game['work']<ReactResult>(
      scope,
      START_MS + 15_000,
      BRAIN_FALLBACKS.react,
      () => d.promise,
      acceptReaction,
    );
    game['endSegment']();
    d.resolve({ kind: 'thumbs_up' });

    expect(await result).toBeUndefined();
  });

  it('segment scope: a reaction is discarded at the Segment end time, before its timer runs', async () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    const segmentEnd = START_MS + 20_000;
    game['openSegment'](segmentEnd);
    const d = deferred<ReactResult>();
    const scope = game['segmentScope']();

    const result = game['work']<ReactResult>(
      scope,
      START_MS + 30_000,
      BRAIN_FALLBACKS.react,
      () => d.promise,
      acceptReaction,
    );
    clock.setNowWithoutTimers(segmentEnd);
    expect(clock.pendingCount()).toBe(1);
    d.resolve({ kind: 'thumbs_up' });

    expect(await result).toBeUndefined();
  });

  it('contrast: the same reaction one millisecond before the Segment end is accepted', async () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    const segmentEnd = START_MS + 20_000;
    game['openSegment'](segmentEnd);
    const d = deferred<ReactResult>();
    const scope = game['segmentScope']();

    const result = game['work']<ReactResult>(
      scope,
      START_MS + 30_000,
      BRAIN_FALLBACKS.react,
      () => d.promise,
      acceptReaction,
    );
    clock.setNowWithoutTimers(segmentEnd - 1);
    d.resolve({ kind: 'thumbs_up' });

    expect(await result).toEqual({ kind: 'thumbs_up' });
  });

  it('segment scope: a phase change expires the reaction', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    game['openSegment'](START_MS + 20_000);
    const d = deferred<ReactResult>();
    const scope = game['segmentScope']();

    const result = game['work']<ReactResult>(
      scope,
      START_MS + 15_000,
      BRAIN_FALLBACKS.react,
      () => d.promise,
      acceptReaction,
    );
    game['enterPhase']('day_trial');
    d.resolve({ kind: 'thumbs_up' });

    expect(await result).toBeUndefined();
  });

  it('screening scope: a result is accepted while its pending message is current', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    const pending = game['beginPending']();
    const d = deferred<string>();
    const scope = game['screeningScope']();
    expect(scope).toEqual({
      kind: 'screening',
      phaseToken: game['bookkeeping'].phaseToken,
      windowToken: game['bookkeeping'].windowToken,
      pendingId: pending,
    });

    const result = game['work']<string>(scope, START_MS + 30_000, UNVERIFIED, () => d.promise, acceptText);
    d.resolve('verdict');

    expect(await result).toBe('verdict');
  });

  it('contrast: a screening result is discarded once a newer message replaces its pending id', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    game['beginPending']();
    const d = deferred<string>();
    const scope = game['screeningScope']();

    const result = game['work']<string>(scope, START_MS + 30_000, UNVERIFIED, () => d.promise, acceptText);
    game['beginPending']();
    d.resolve('verdict for the old message');

    expect(await result).toBeUndefined();
  });

  it('contrast: a screening result is discarded when its pending message is retired at reveal', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    game['beginPending']();
    const d = deferred<string>();
    const scope = game['screeningScope']();

    const result = game['work']<string>(scope, START_MS + 30_000, UNVERIFIED, () => d.promise, acceptText);
    game['retirePending']();
    d.resolve('verdict after reveal');

    expect(await result).toBeUndefined();
  });

  it('screening scope: survives the close of turn input with no token change, and is accepted', async () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    game['beginPending']();
    const d = deferred<string>();
    const scope = game['screeningScope']();

    const result = game['work']<string>(scope, START_MS + 30_000, UNVERIFIED, () => d.promise, acceptText);
    await clock.advance(10_000);
    d.resolve('verdict after input closed');

    expect(await result).toBe('verdict after input closed');
  });

  it('screening scope: survives entering reviewing with no token change, and is accepted', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    game['beginPending']();
    const tokens = {
      phase: game['bookkeeping'].phaseToken,
      window: game['bookkeeping'].windowToken,
    };
    const d = deferred<string>();
    const scope = game['screeningScope']();

    const result = game['work']<string>(scope, START_MS + 30_000, UNVERIFIED, () => d.promise, acceptText);
    game['table'].reviewing = true;
    expect(game['bookkeeping'].phaseToken).toBe(tokens.phase);
    expect(game['bookkeeping'].windowToken).toBe(tokens.window);
    d.resolve('verdict while reviewing');

    expect(await result).toBe('verdict while reviewing');
  });

  it('contrast: a screening result is discarded at a window change', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    game['beginPending']();
    const d = deferred<string>();
    const scope = game['screeningScope']();

    const result = game['work']<string>(scope, START_MS + 30_000, UNVERIFIED, () => d.promise, acceptText);
    game['openWindow']();
    d.resolve('verdict');

    expect(await result).toBeUndefined();
  });

  it('screening scope: an answer at its original deadline is not accepted, though the timer has not run', async () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    game['beginPending']();
    const deadline = START_MS + 30_000;
    const d = deferred<string>();
    const scope = game['screeningScope']();

    const result = game['work']<string>(scope, deadline, UNVERIFIED, () => d.promise, acceptText);
    clock.setNowWithoutTimers(deadline);
    expect(clock.pendingCount()).toBe(1);
    d.resolve('verdict at the deadline');

    expect(await result).toBe(UNVERIFIED);
  });

  it('contrast: an answer one millisecond before the original screening deadline is accepted', async () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    game['beginPending']();
    const deadline = START_MS + 30_000;
    const d = deferred<string>();
    const scope = game['screeningScope']();

    const result = game['work']<string>(scope, deadline, UNVERIFIED, () => d.promise, acceptText);
    clock.setNowWithoutTimers(deadline - 1);
    d.resolve('verdict just in time');

    expect(await result).toBe('verdict just in time');
  });

  it('screening scope: a live screening timeout yields the fallback when no answer arrives', async () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    game['beginPending']();
    const d = deferred<string>();
    const scope = game['screeningScope']();

    const result = game['work']<string>(scope, START_MS + 30_000, UNVERIFIED, () => d.promise, acceptText);
    await clock.advance(30_000);

    expect(await result).toBe(UNVERIFIED);
    expect(clock.pendingCount()).toBe(0);
  });

  it('screening scope: an answer after abort is discarded', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    game['beginPending']();
    const d = deferred<string>();
    const scope = game['screeningScope']();

    const result = game['work']<string>(scope, START_MS + 30_000, UNVERIFIED, () => d.promise, acceptText);
    game.abort();
    d.resolve('verdict after abort');

    expect(await result).toBeUndefined();
  });

  it('contrast: the same screening answer before abort is accepted', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    game['beginPending']();
    const d = deferred<string>();
    const scope = game['screeningScope']();

    const result = game['work']<string>(scope, START_MS + 30_000, UNVERIFIED, () => d.promise, acceptText);
    d.resolve('verdict before abort');

    expect(await result).toBe('verdict before abort');
  });

  it('game scope: a question request survives intro and status-vote transitions', async () => {
    const { game } = makeGame();
    const d = deferred<string | null>();
    const scope = game['gameScope']();

    const result = game['work']<string | null>(scope, START_MS + 20_000, null, () => d.promise, acceptChoice);
    game['enterPhase']('day_status_vote');
    game['openWindow']();
    d.resolve('What is your favourite tea?');

    expect(await result).toBe('What is your favourite tea?');
  });

  it('game scope: a question request that misses its absolute deadline yields the fallback while the Game is live', async () => {
    const { game, clock } = makeGame();
    const d = deferred<string>();
    const deadline = START_MS + 20_000;

    const result = game['work']<string>(game['gameScope'](), deadline, FALLBACK_QUESTION, () => d.promise, acceptText);
    await clock.advance(20_000);

    expect(await result).toBe(FALLBACK_QUESTION);
    expect(game['bookkeeping'].finished).toBe(false);
    expect(clock.pendingCount()).toBe(0);
  });

  it('contrast: a question answered at deadline − 1 is accepted, not replaced by the fallback', async () => {
    const { game, clock } = makeGame();
    const d = deferred<string>();
    const deadline = START_MS + 20_000;

    const result = game['work']<string>(game['gameScope'](), deadline, FALLBACK_QUESTION, () => d.promise, acceptText);
    clock.setNowWithoutTimers(deadline - 1);
    d.resolve('answered in time');

    expect(await result).toBe('answered in time');
  });

  it('game scope: abort discards a late question answer and aborts the call signal', async () => {
    const { game } = makeGame();
    const d = deferred<string | null>();
    const seen = signalBox();

    const result = game['work']<string | null>(
      game['gameScope'](),
      START_MS + 20_000,
      null,
      (signal) => {
        seen.signal = signal;
        return d.promise;
      },
      acceptChoice,
    );
    expect(capturedSignal(seen).aborted).toBe(false);
    game.abort();
    expect(capturedSignal(seen).aborted).toBe(true);
    d.resolve('What is your favourite tea?');

    expect(await result).toBeUndefined();
  });

  it('contrast: a question request is discarded by abort', async () => {
    const { game } = makeGame();
    const d = deferred<string | null>();
    const scope = game['gameScope']();

    const result = game['work']<string | null>(scope, START_MS + 20_000, null, () => d.promise, acceptChoice);
    game.abort();
    d.resolve('What is your favourite tea?');

    expect(await result).toBeUndefined();
  });

  it('a scope that is already dead starts no call and resolves undefined', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    const stale = game['windowScope']();
    game['openWindow']();
    const runs = { count: 0 };
    const { brain } = createScriptedBrain();

    expect(await speakWork(game, brain, stale, START_MS + 10_000, 9_000, runs)).toBeUndefined();
    expect(runs.count).toBe(0);
  });

  it('contrast: the same scope captured after the window change starts the call', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    game['openWindow']();
    const runs = { count: 0 };
    const { brain } = createScriptedBrain();

    expect(await speakWork(game, brain, game['windowScope'](), START_MS + 10_000, 9_000, runs)).toEqual({
      text: 'hello',
    });
    expect(runs.count).toBe(1);
  });
});

describe('ENG-AI-02 fallback mapping in a live scope', () => {
  it('a rejected call maps to BRAIN_FALLBACKS.speak', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    const { brain } = createScriptedBrain({
      behaviors: { speak: { reject: new Error('provider down') } },
    });

    expect(await speakWork(game, brain, game['windowScope'](), START_MS + 10_000, 9_000)).toEqual(
      BRAIN_FALLBACKS.speak,
    );
  });

  it('contrast: a call that resolves with a valid shape is accepted, not replaced', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    const { brain } = createScriptedBrain({ behaviors: { speak: { text: 'valid' } } });

    expect(await speakWork(game, brain, game['windowScope'](), START_MS + 10_000, 9_000)).toEqual({
      text: 'valid',
    });
  });

  it('a call that misses its deadline maps to the fallback when the scope is still live', async () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    const d = deferred<{ text: string | null }>();
    const { brain } = createScriptedBrain({ behaviors: { speak: () => d.promise } });

    const result = speakWork(game, brain, game['windowScope'](), START_MS + 1_000, 1_000);
    await clock.advance(1_000);

    expect(await result).toEqual(BRAIN_FALLBACKS.speak);
    expect(game['bookkeeping'].pending.size).toBe(0);
  });

  it('contrast: the same call answered one millisecond before the budget is accepted', async () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    const d = deferred<{ text: string | null }>();
    const { brain } = createScriptedBrain({ behaviors: { speak: () => d.promise } });

    const result = speakWork(game, brain, game['windowScope'](), START_MS + 1_000, 1_000);
    await clock.advance(999);
    d.resolve({ text: 'in budget' });

    expect(await result).toEqual({ text: 'in budget' });
  });

  it('a wrong-shape result maps to the fallback when accept rejects it', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    const raw = { speak: async () => ({ text: 42 }) };

    const result = game['work'](
      game['windowScope'](),
      START_MS + 10_000,
      BRAIN_FALLBACKS.speak,
      () => raw.speak(),
      acceptSpeak,
    );

    expect(await result).toEqual(BRAIN_FALLBACKS.speak);
  });

  it('contrast: a well-shaped result is accepted by the same accept function', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    const { brain } = createScriptedBrain({ behaviors: { speak: { text: 'ok' } } });

    expect(await speakWork(game, brain, game['windowScope'](), START_MS + 10_000, 9_000)).toEqual({ text: 'ok' });
  });

  it('a vote with a wrong shape maps to the vote fallback, null', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_vote');
    const raw = { vote: async () => 7 };

    const result = game['work']<string | null>(
      game['phaseScope'](),
      START_MS + 10_000,
      BRAIN_FALLBACKS.vote,
      () => raw.vote(),
      acceptChoice,
    );

    expect(await result).toBeNull();
    expect(BRAIN_FALLBACKS.vote).toBeNull();
  });

  it('a synchronous throw from run maps to the fallback too', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');

    const result = game['work'](
      game['windowScope'](),
      START_MS + 10_000,
      BRAIN_FALLBACKS.speak,
      () => {
        throw new Error('sync failure');
      },
      acceptSpeak,
    );

    expect(await result).toEqual(BRAIN_FALLBACKS.speak);
  });
});

describe('ENG-SVC-02 Deadline_Rule and non-positive budgets', () => {
  it('inTime is true at deadline − 1 and false at the deadline', () => {
    const { game, clock } = makeGame();
    const deadline = START_MS + 500;
    clock.setNowWithoutTimers(deadline - 1);
    expect(game['inTime'](deadline)).toBe(true);
    clock.setNowWithoutTimers(deadline);
    expect(game['inTime'](deadline)).toBe(false);
  });

  it('a result received at deadline − 1 is accepted', async () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    const deadline = START_MS + 500;
    const d = deferred<{ text: string | null }>();
    const { brain } = createScriptedBrain({ behaviors: { speak: () => d.promise } });

    const result = speakWork(game, brain, game['windowScope'](), deadline, 500);
    clock.setNowWithoutTimers(deadline - 1);
    d.resolve({ text: 'at deadline minus one' });

    expect(await result).toEqual({ text: 'at deadline minus one' });
  });

  it('a result received at the deadline is rejected by the rule even before the timer runs', async () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    const deadline = START_MS + 500;
    const d = deferred<{ text: string | null }>();
    const { brain } = createScriptedBrain({ behaviors: { speak: () => d.promise } });

    const result = speakWork(game, brain, game['windowScope'](), deadline, 500);
    clock.setNowWithoutTimers(deadline);
    expect(clock.pendingCount()).toBe(1);
    d.resolve({ text: 'at the deadline' });

    expect(await result).toEqual(BRAIN_FALLBACKS.speak);
  });

  it('control: a naive helper that skips the deadline applies the result at the deadline', async () => {
    const { clock } = makeGame();
    const deadline = START_MS + 500;
    const d = deferred<{ text: string | null }>();
    clock.setNowWithoutTimers(deadline);
    const result = naiveWork(BRAIN_FALLBACKS.speak, () => d.promise, acceptSpeak);
    d.resolve({ text: 'at the deadline' });

    // Control: the naive helper accepts the result at the deadline, which the guarded case above
    // rejects. The two assertions contradict each other, so the guarded assertion catches this helper.
    expect(await result).not.toEqual(BRAIN_FALLBACKS.speak);
  });

  it('a non-positive remaining budget starts no call and yields the fallback in a live scope', async () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    const runs = { count: 0 };
    const { brain } = createScriptedBrain();
    const deadline = START_MS + 500;
    clock.setNowWithoutTimers(deadline);

    expect(await speakWork(game, brain, game['windowScope'](), deadline, 0, runs)).toEqual(
      BRAIN_FALLBACKS.speak,
    );
    clock.setNowWithoutTimers(deadline + 1);
    expect(await speakWork(game, brain, game['windowScope'](), deadline, 0, runs)).toEqual(
      BRAIN_FALLBACKS.speak,
    );
    expect(runs.count).toBe(0);
    expect(clock.pendingCount()).toBe(0);
  });

  it('contrast: a positive remaining budget starts exactly one call', async () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    const runs = { count: 0 };
    const { brain } = createScriptedBrain();

    await speakWork(game, brain, game['windowScope'](), START_MS + 500, 500, runs);
    expect(runs.count).toBe(1);
    expect(clock.pendingCount()).toBe(0);
  });

  it('an actor who is no longer alive expires the call and yields undefined', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    const d = deferred<{ text: string | null }>();
    const { brain } = createScriptedBrain({ behaviors: { speak: () => d.promise } });

    const result = game['work'](
      game['windowScope'](),
      START_MS + 10_000,
      BRAIN_FALLBACKS.speak,
      (signal) => brain.speak(distinctiveContext('speak', signal), 9_000),
      acceptSpeak,
      2,
    );
    game['table'].seats[2].alive = false;
    d.resolve({ text: 'from a dead seat' });

    expect(await result).toBeUndefined();
  });

  it('contrast: the same call from a living actor is accepted', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    const d = deferred<{ text: string | null }>();
    const { brain } = createScriptedBrain({ behaviors: { speak: () => d.promise } });

    const result = game['work'](
      game['windowScope'](),
      START_MS + 10_000,
      BRAIN_FALLBACKS.speak,
      (signal) => brain.speak(distinctiveContext('speak', signal), 9_000),
      acceptSpeak,
      2,
    );
    d.resolve({ text: 'from a living seat' });

    expect(await result).toEqual({ text: 'from a living seat' });
  });
});

describe('ENG-AI-05 stale results and abort-ignoring callers', () => {
  it('an abort-ignoring brain that answers after its window closed cannot mutate later state', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    const applied: string[] = [];
    const d = deferred<{ text: string | null }>();
    const { brain } = createScriptedBrain({ behaviors: { speak: () => d.promise } });

    const result = game['work'](
      game['windowScope'](),
      START_MS + 10_000,
      BRAIN_FALLBACKS.speak,
      () => brain.speak(distinctiveContext('speak', new AbortController().signal), 9_000),
      (value) => {
        applied.push(JSON.stringify(value));
        return acceptSpeak(value);
      },
    );
    game['openWindow']();
    d.resolve({ text: 'stale speech' });
    await result;

    expect(applied).toEqual([]);
    expect(await result).toBeUndefined();
  });

  it('control: the naive helper applies the same stale speech, so the assertion above discriminates', async () => {
    const applied: string[] = [];
    const d = deferred<{ text: string | null }>();
    const { brain } = createScriptedBrain({ behaviors: { speak: () => d.promise } });

    const result = naiveWork(
      BRAIN_FALLBACKS.speak,
      () => brain.speak(distinctiveContext('speak', new AbortController().signal), 9_000),
      (value) => {
        applied.push(JSON.stringify(value));
        return acceptSpeak(value);
      },
    );
    d.resolve({ text: 'stale speech' });
    await result;

    expect(applied).toEqual(['{"text":"stale speech"}']);
  });

  it('after abort, a late brain answer is ignored and no timer or wait survives', async () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    const applied: string[] = [];
    const d = deferred<{ text: string | null }>();
    const { brain } = createScriptedBrain({ behaviors: { speak: () => d.promise } });

    const result = game['work'](
      game['windowScope'](),
      START_MS + 10_000,
      BRAIN_FALLBACKS.speak,
      (signal) => brain.speak(distinctiveContext('speak', signal), 9_000),
      (value) => {
        applied.push(JSON.stringify(value));
        return acceptSpeak(value);
      },
    );
    game.abort();
    d.resolve({ text: 'after abort' });

    expect(await result).toBeUndefined();
    expect(applied).toEqual([]);
    expect(clock.pendingCount()).toBe(0);
  });
});

describe('ENG-LIFE-03 call signals and timers', () => {
  it('a successful call aborts its own signal and cancels its timer', async () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    const seen = signalBox();
    const { brain } = createScriptedBrain();

    const result = game['work'](
      game['windowScope'](),
      START_MS + 10_000,
      BRAIN_FALLBACKS.speak,
      (signal) => {
        seen.signal = signal;
        return brain.speak(distinctiveContext('speak', signal), 9_000);
      },
      acceptSpeak,
    );

    expect(await result).toEqual({ text: 'hello' });
    expect(capturedSignal(seen).aborted).toBe(true);
    expect(clock.pendingCount()).toBe(0);
  });

  it('contrast: a call still in flight has a live signal and a timer', () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    const seen = signalBox();
    const d = deferred<{ text: string | null }>();

    void game['work'](
      game['windowScope'](),
      START_MS + 10_000,
      BRAIN_FALLBACKS.speak,
      (signal) => {
        seen.signal = signal;
        return d.promise;
      },
      acceptSpeak,
    );

    expect(capturedSignal(seen).aborted).toBe(false);
    expect(clock.pendingCount()).toBe(1);
  });

  it('a rejected call aborts its signal', async () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    const seen = signalBox();

    const result = game['work'](
      game['windowScope'](),
      START_MS + 10_000,
      BRAIN_FALLBACKS.speak,
      (signal) => {
        seen.signal = signal;
        return Promise.reject(new Error('boom'));
      },
      acceptSpeak,
    );

    expect(await result).toEqual(BRAIN_FALLBACKS.speak);
    expect(capturedSignal(seen).aborted).toBe(true);
  });

  it('a call whose scope expires aborts its signal, and a timeout does too', async () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    const seen = signalBox();
    const d = deferred<{ text: string | null }>();

    const result = game['work'](
      game['windowScope'](),
      START_MS + 1_000,
      BRAIN_FALLBACKS.speak,
      (signal) => {
        seen.signal = signal;
        return d.promise;
      },
      acceptSpeak,
    );
    game['openWindow']();
    expect(capturedSignal(seen).aborted).toBe(true);
    expect(await result).toBeUndefined();

    const timedOut = signalBox();
    const late = game['work'](
      game['windowScope'](),
      START_MS + 2_000,
      BRAIN_FALLBACKS.speak,
      (signal) => {
        timedOut.signal = signal;
        return d.promise;
      },
      acceptSpeak,
    );
    await clock.advance(2_000);
    expect(capturedSignal(timedOut).aborted).toBe(true);
    expect(await late).toEqual(BRAIN_FALLBACKS.speak);
  });
});

describe('ENG-LIFE-04 abort', () => {
  it('abort resolves the internal outcome as aborted, and before abort it is pending', async () => {
    const { game } = makeGame();
    const pendingMarker = 'still running';
    const before = await Promise.race([game['bookkeeping'].outcome.promise, Promise.resolve(pendingMarker)]);
    expect(before).toBe(pendingMarker);

    game.abort();

    expect(await game['bookkeeping'].outcome.promise).toEqual({ kind: 'aborted' });
  });

  it('abort aborts the controllers of the phase, the window, and every in-flight call', () => {
    const { game } = makeGame();
    game['enterPhase']('day_discussion');
    const phaseSignal = game['bookkeeping'].phaseController.signal;
    const windowSignal = game['bookkeeping'].windowController.signal;
    const d = deferred<{ text: string | null }>();
    const seen = signalBox();
    void game['work'](
      game['phaseScope'](),
      START_MS + 10_000,
      BRAIN_FALLBACKS.speak,
      (signal) => {
        seen.signal = signal;
        return d.promise;
      },
      acceptSpeak,
    );
    expect(phaseSignal.aborted).toBe(false);
    expect(windowSignal.aborted).toBe(false);
    expect(capturedSignal(seen).aborted).toBe(false);

    game.abort();

    expect(phaseSignal.aborted).toBe(true);
    expect(windowSignal.aborted).toBe(true);
    expect(capturedSignal(seen).aborted).toBe(true);
  });

  it('abort cancels every timer and leaves pendingCount at zero', () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    const d = deferred<{ text: string | null }>();
    void game['work'](
      game['windowScope'](),
      START_MS + 5_000,
      BRAIN_FALLBACKS.speak,
      () => d.promise,
      acceptSpeak,
    );
    void game['waitUntil'](START_MS + 9_000).catch(() => {});
    expect(clock.pendingCount()).toBe(2);

    game.abort();

    expect(clock.pendingCount()).toBe(0);
  });

  it('abort rejects the current wait with GameAborted', async () => {
    const { game } = makeGame();
    const wait = game['waitUntil'](START_MS + 5_000).then(
      () => 'resolved',
      (error: unknown) => error,
    );

    game.abort();

    expect(await wait).toBeInstanceOf(GameAborted);
  });

  it('contrast: an unaborted wait resolves at its deadline', async () => {
    const { game, clock } = makeGame();
    const wait = game['waitUntil'](START_MS + 5_000).then(
      () => 'resolved',
      (error: unknown) => error,
    );

    await clock.advance(5_000);

    expect(await wait).toBe('resolved');
  });

  it('a wait started after abort rejects at once and starts no timer', async () => {
    const { game, clock } = makeGame();
    game.abort();

    const wait = game['waitUntil'](START_MS + 5_000).then(
      () => 'resolved',
      (error: unknown) => error,
    );

    expect(await wait).toBeInstanceOf(GameAborted);
    expect(clock.pendingCount()).toBe(0);
  });

  it('after abort, push and pushStateTo send nothing', () => {
    const { game, host } = makeGame();
    game.push();
    expect(host.messagesTo(HUMANS[0], 'state')).toHaveLength(1);

    game.abort();
    game.push();
    game.pushStateTo(HUMANS[1]);

    expect(host.messagesTo(HUMANS[0], 'state')).toHaveLength(1);
    expect(host.messagesTo(HUMANS[1], 'state')).toHaveLength(1);
  });

  it('a second abort has no effect on the outcome or the timers', async () => {
    const { game, clock } = makeGame();
    game.abort();
    const first = await game['bookkeeping'].outcome.promise;

    expect(() => game.abort()).not.toThrow();
    game['waitUntil'](START_MS + 1_000).catch(() => {});

    expect(await game['bookkeeping'].outcome.promise).toBe(first);
    expect(clock.pendingCount()).toBe(0);
  });

  it('contrast: a game that was not aborted still starts its wait timer', () => {
    const { game, clock } = makeGame();
    game['waitUntil'](START_MS + 1_000).catch(() => {});
    expect(clock.pendingCount()).toBe(1);
  });

  it('abort after game_over changes nothing: pushStateTo and push still send, and a later abort is a no-op', () => {
    const { game, host, clock } = makeGame();
    game['enterGameOver']();

    game.pushStateTo(HUMANS[0]);
    game.push();
    expect(host.messagesTo(HUMANS[0], 'state')).toHaveLength(2);
    expect(host.messagesTo(HUMANS[1], 'state')).toHaveLength(1);

    game.abort();
    game.pushStateTo(HUMANS[1]);
    game.push();

    expect(host.messagesTo(HUMANS[0], 'state')).toHaveLength(3);
    expect(host.messagesTo(HUMANS[1], 'state')).toHaveLength(3);
    expect(game.phase).toBe('game_over');
    expect(clock.pendingCount()).toBe(0);
  });

  it('contrast: abort before game_over stops pushStateTo as well as push', () => {
    const { game, host } = makeGame();
    game.abort();

    game.pushStateTo(HUMANS[0]);

    expect(host.messagesTo(HUMANS[0], 'state')).toHaveLength(0);
  });
});

describe('ENG-LIFE-06 no pending timer or live signal after game over', () => {
  it('enterGameOver cancels every timer and aborts every signal', () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    const d = deferred<{ text: string | null }>();
    const seen = signalBox();
    void game['work'](
      game['windowScope'](),
      START_MS + 5_000,
      BRAIN_FALLBACKS.speak,
      (signal) => {
        seen.signal = signal;
        return d.promise;
      },
      acceptSpeak,
    );
    const gameSignal = game['bookkeeping'].controller.signal;
    const wait = game['waitUntil'](START_MS + 9_000).then(
      () => 'resolved',
      (error: unknown) => error,
    );
    expect(clock.pendingCount()).toBe(2);

    game['enterGameOver']();

    expect(clock.pendingCount()).toBe(0);
    expect(capturedSignal(seen).aborted).toBe(true);
    expect(gameSignal.aborted).toBe(true);
    return wait.then((value) => {
      expect(value).toBeInstanceOf(GameAborted);
    });
  });

  it('contrast: before game over, the same signal and timer are still live', () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    const gameSignal = game['bookkeeping'].controller.signal;
    void game['waitUntil'](START_MS + 9_000).catch(() => {});

    expect(gameSignal.aborted).toBe(false);
    expect(clock.pendingCount()).toBe(1);
  });

  it('game scope: game over expires a question request, and a late answer is discarded', async () => {
    const { game, clock } = makeGame();
    const d = deferred<string>();
    const result = game['work']<string>(game['gameScope'](), START_MS + 20_000, FALLBACK_QUESTION, () => d.promise, acceptText);

    game['enterGameOver']();
    d.resolve('too late after game over');

    expect(await result).toBeUndefined();
    expect(clock.pendingCount()).toBe(0);
  });
});

describe('ENG-MOD-04 no ambient time or randomness in the work path', () => {
  /** Replaces the four forbidden APIs with recorders that still call the original. Returns the log and a restore. */
  function traceAmbient(): { calls: string[]; restore: () => void } {
    const calls: string[] = [];
    const original = {
      dateNow: Date.now,
      random: Math.random,
      setTimeout: globalThis.setTimeout,
      setInterval: globalThis.setInterval,
    };
    Date.now = () => {
      calls.push('Date.now');
      return original.dateNow();
    };
    Math.random = () => {
      calls.push('Math.random');
      return original.random();
    };
    globalThis.setTimeout = ((...args: Parameters<typeof setTimeout>) => {
      calls.push('setTimeout');
      return original.setTimeout(...args);
    }) as typeof setTimeout;
    globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => {
      calls.push('setInterval');
      return original.setInterval(...args);
    }) as typeof setInterval;
    return {
      calls,
      restore: () => {
        Date.now = original.dateNow;
        Math.random = original.random;
        globalThis.setTimeout = original.setTimeout;
        globalThis.setInterval = original.setInterval;
      },
    };
  }

  it('waits, guarded calls, and abort use no Date.now, setTimeout, setInterval, or Math.random', async () => {
    const { game, clock } = makeGame();
    game['enterPhase']('day_discussion');
    const trace = traceAmbient();
    try {
      const { brain } = createScriptedBrain();
      const call = speakWork(game, brain, game['windowScope'](), START_MS + 5_000, 5_000);
      const wait = game['waitUntil'](START_MS + 250);
      await clock.advance(250);
      await wait;
      await call;
      game['waitUntil'](START_MS + 9_000).catch(() => {});
      game.abort();
    } finally {
      trace.restore();
    }

    expect(trace.calls).toEqual([]);
  });

  it('control: calls to the same four APIs are recorded by the trace', () => {
    const trace = traceAmbient();
    try {
      void Date.now();
      void Math.random();
      clearTimeout(setTimeout(() => {}, 0));
      clearInterval(setInterval(() => {}, 1_000_000));
    } finally {
      trace.restore();
    }

    expect(trace.calls).toEqual(['Date.now', 'Math.random', 'setTimeout', 'setInterval']);
  });
});
