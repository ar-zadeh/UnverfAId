// Engine doubles for the 02-rules-engine tests (ENG-TEST-01, ENG-AI-02, ENG-AI-07, ENG-MOCK-05).
// Test-only: this file lives in tests/helpers/ and nothing under src/ imports it (ENG-MOD-06).
// It uses no Math.random, no Date.now, and no real timers. A delay runs on a fake Clock or on a
// manual release.
//
// The doubles wrap a scripted inner Brain or Moderator from 01-contracts (scripted-brain.ts,
// scripted-moderator.ts). The inner double gives the default answer. A DoubleBehavior changes how
// one call answers. A call with no behavior is a plain call: the inner answer, settled at once.
//
// Behaviors (one per method, or one for the Moderator's screen):
//   { kind: 'deferred' }
//       The call stays pending. The test settles it through the HeldCall: resolve(value),
//       reject(error), or release(), which resolves with the inner answer.
//   { kind: 'malformed', value }
//       The call resolves with `value`, which may have the wrong shape. The Game must map it to
//       the fallback.
//   { kind: 'rejecting', error }
//       The call rejects with `error`.
//   { kind: 'abortIgnoring', answerAfter }
//       The call ignores its AbortSignal and answers with the inner answer. `answerAfter` is either
//       { clock, ms }, a timer on the fake Clock, or 'release', a manual release as for
//       'deferred'. The inner call receives the caller's context, and the answer does not depend on
//       the signal.
//
// Records (live arrays, one entry per call in settle order):
//   held: every deferred or release-style call, with its context, budget, signal, and settle
//         functions. A HeldCall settles once; a later resolve, reject, or release is ignored.
//   answers: every settled call of every double, with the outcome and `signalAborted`, which is
//         the signal's state at the moment the call settled. A deferred call settles when the test
//         resolves it. An abort-ignoring call answers after its delay, so it can record true.
//
// The compliant reference wrappers from 01-contracts are exposed as withReferenceWrapper and
// withReferenceModerator, so the wrapper path (ENG-AI-07) can be run with the same doubles.

import type {
  Brain,
  BrainFactory,
  BrainMethod,
  Moderator,
  ScreenVerdict,
} from '../../src/server/agents/contract.js';
import type { Clock } from '../../src/server/services.js';
import {
  referenceBrainWrapper,
  type BrainWrapper,
} from './brain-conformance.js';
import {
  referenceModeratorWrapper,
} from './scripted-moderator.js';

/** A method name of the Brain, or 'screen' for the Moderator. */
export type DoubleMethod = BrainMethod | 'screen';

/** How one call answers. See the file header. */
export type DoubleBehavior =
  | { kind: 'deferred' }
  | { kind: 'malformed'; value: unknown }
  | { kind: 'rejecting'; error: Error }
  | { kind: 'abortIgnoring'; answerAfter: { clock: Clock; ms: number } | 'release' };

/** A call that is still open and under the test's control. */
export interface HeldCall {
  readonly method: DoubleMethod;
  /** The context (Brain) or the screening input (Moderator), as the caller passed it. */
  readonly context: unknown;
  readonly budgetMs: number;
  /** The caller's signal, as passed in the context or input. */
  readonly signal: AbortSignal;
  /** Settles the call with `value`. Later settle calls are ignored. */
  resolve(value: unknown): void;
  /** Settles the call with `error`. Later settle calls are ignored. */
  reject(error: unknown): void;
  /** Settles the call with the inner answer, computed now. Later settle calls are ignored. */
  release(): void;
}

/** One settled call. `signalAborted` is read when the call settles. */
export interface Answer {
  readonly method: DoubleMethod;
  readonly outcome: 'resolved' | 'rejected';
  readonly signalAborted: boolean;
}

/** Per-method plan for a Brain. A method without an entry is a plain call. */
export type BrainPlan = Partial<Record<BrainMethod, DoubleBehavior>>;

/** A BrainFactory whose Brains carry the doubles, with the shared records. */
export interface BrainDoubles {
  readonly factory: BrainFactory;
  readonly held: readonly HeldCall[];
  readonly answers: readonly Answer[];
}

/** A Moderator carrying the double, with the shared records. */
export interface ModeratorDouble {
  readonly moderator: Moderator;
  readonly held: readonly HeldCall[];
  readonly answers: readonly Answer[];
}

/** The mutable records. The public views are the same arrays, typed as read-only. */
interface Records {
  readonly held: HeldCall[];
  readonly answers: Answer[];
}

/**
 * Runs one call through its behavior. `call` makes the inner call and returns its answer.
 * Every path records its settle in `records.answers`.
 */
function answerCall(
  records: Records,
  method: DoubleMethod,
  behavior: DoubleBehavior | undefined,
  context: { signal: AbortSignal },
  budgetMs: number,
  call: () => Promise<unknown>,
): Promise<unknown> {
  const recorded = (promise: Promise<unknown>): Promise<unknown> =>
    promise.then(
      (value) => {
        records.answers.push({ method, outcome: 'resolved', signalAborted: context.signal.aborted });
        return value;
      },
      (error: unknown) => {
        records.answers.push({ method, outcome: 'rejected', signalAborted: context.signal.aborted });
        throw error;
      },
    );

  if (behavior === undefined) {
    return recorded(call());
  }

  switch (behavior.kind) {
    case 'malformed':
      return recorded(Promise.resolve(behavior.value));
    case 'rejecting':
      return recorded(Promise.reject(behavior.error));
    case 'deferred':
      return recorded(holdCall(records, method, context, budgetMs, call));
    case 'abortIgnoring': {
      if (behavior.answerAfter === 'release') {
        return recorded(holdCall(records, method, context, budgetMs, call));
      }
      const inner = call();
      // Attached now, so an inner rejection before the timer fires is not reported as unhandled.
      inner.catch(() => undefined);
      const { clock, ms } = behavior.answerAfter;
      return recorded(
        new Promise<unknown>((resolve, reject) => {
          clock.after(ms, () => {
            inner.then(resolve, reject);
          });
        }),
      );
    }
  }
}

/** A promise held open until the test settles it. `release` settles it with the inner answer. */
function holdCall(
  records: Records,
  method: DoubleMethod,
  context: { signal: AbortSignal },
  budgetMs: number,
  call: () => Promise<unknown>,
): Promise<unknown> {
  return new Promise<unknown>((resolve, reject) => {
    // The first settle (resolve, reject, or release) claims the call synchronously. A later
    // settle is ignored, even when the claimed release has not produced its answer yet.
    let claimed = false;
    const claim = (): boolean => {
      if (claimed) return false;
      claimed = true;
      return true;
    };
    const held: HeldCall = {
      method,
      context,
      budgetMs,
      signal: context.signal,
      resolve(value: unknown): void {
        if (claim()) resolve(value);
      },
      reject(error: unknown): void {
        if (claim()) reject(error);
      },
      release(): void {
        if (!claim()) return;
        call().then(resolve, reject);
      },
    };
    records.held.push(held);
  });
}

/**
 * Wraps a Brain factory with per-method doubles. Every Brain the factory makes shares the same
 * records. The wrapped Brain has exactly the methods of the inner Brain, so an absent optional
 * method stays absent (the presence rule of 01-contracts).
 */
export function withBrainDoubles(inner: BrainFactory, plan: BrainPlan = {}): BrainDoubles {
  const records: Records = { held: [], answers: [] };

  const wrap = (base: Brain): Brain => {
    const wrapped: Brain = {
      speak: (ctx, budgetMs) =>
        answerCall(records, 'speak', plan.speak, ctx, budgetMs, () => base.speak(ctx, budgetMs)) as ReturnType<Brain['speak']>,
      accuse: (ctx, budgetMs) =>
        answerCall(records, 'accuse', plan.accuse, ctx, budgetMs, () => base.accuse(ctx, budgetMs)) as ReturnType<Brain['accuse']>,
      vote: (ctx, budgetMs) =>
        answerCall(records, 'vote', plan.vote, ctx, budgetMs, () => base.vote(ctx, budgetMs)) as ReturnType<Brain['vote']>,
      blackoutSignal: (ctx, budgetMs) =>
        answerCall(records, 'blackoutSignal', plan.blackoutSignal, ctx, budgetMs, () =>
          base.blackoutSignal(ctx, budgetMs),
        ) as ReturnType<Brain['blackoutSignal']>,
      choose: (ctx, budgetMs) =>
        answerCall(records, 'choose', plan.choose, ctx, budgetMs, () => base.choose(ctx, budgetMs)) as ReturnType<Brain['choose']>,
    };
    if (base.statusVote !== undefined) {
      const statusVote = base.statusVote.bind(base);
      wrapped.statusVote = (ctx, budgetMs) =>
        answerCall(records, 'statusVote', plan.statusVote, ctx, budgetMs, () => statusVote(ctx, budgetMs)) as Promise<boolean>;
    }
    if (base.react !== undefined) {
      const react = base.react.bind(base);
      wrapped.react = (ctx, budgetMs) =>
        answerCall(records, 'react', plan.react, ctx, budgetMs, () => react(ctx, budgetMs)) as ReturnType<NonNullable<Brain['react']>>;
    }
    if (base.challenge !== undefined) {
      const challenge = base.challenge.bind(base);
      wrapped.challenge = (ctx, budgetMs) =>
        answerCall(records, 'challenge', plan.challenge, ctx, budgetMs, () => challenge(ctx, budgetMs)) as Promise<boolean>;
    }
    if (base.grant !== undefined) {
      const grant = base.grant.bind(base);
      wrapped.grant = (ctx, budgetMs) =>
        answerCall(records, 'grant', plan.grant, ctx, budgetMs, () => grant(ctx, budgetMs)) as ReturnType<NonNullable<Brain['grant']>>;
    }
    return wrapped;
  };

  return {
    factory: (identity, config, table, model) => wrap(inner(identity, config, table, model)),
    held: records.held,
    answers: records.answers,
  };
}

/**
 * Wraps a Moderator so that every `screen` call answers with `behavior`. Without a behavior each
 * call is plain: it answers with the inner verdict.
 */
export function withModeratorDouble(inner: Moderator, behavior?: DoubleBehavior): ModeratorDouble {
  const records: Records = { held: [], answers: [] };
  const moderator: Moderator = {
    screen: (input, budgetMs) =>
      answerCall(records, 'screen', behavior, input, budgetMs, () => inner.screen(input, budgetMs)) as Promise<ScreenVerdict>,
  };
  return { moderator, held: records.held, answers: records.answers };
}

/** The 01-contracts reference wrapper for a Brain factory. The wrapper path of ENG-AI-07. */
export function withReferenceWrapper(factory: BrainFactory): BrainFactory {
  const wrapBrain: BrainWrapper = referenceBrainWrapper;
  return wrapBrain(factory);
}

/** The 01-contracts reference wrapper for a Moderator (ENG-AI-07, ENG-SCR-06). */
export function withReferenceModerator(moderator: Moderator): Moderator {
  return referenceModeratorWrapper(moderator);
}
