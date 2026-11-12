// Test-only scripted Brain and factory (CON-BRAIN-06a). Lives under tests/helpers and must
// never be imported from src/ (CON-MOD-05). Offline, deterministic, no timers.

import {
  BRAIN_METHODS,
  OPTIONAL_BRAIN_METHODS,
  type Brain,
  type BrainFactory,
  type BrainIdentity,
  type BrainMethod,
  type BlackoutSignalContext,
  type CandidatesContext,
  type ChallengeContext,
  type ChooseContext,
  type GrantContext,
  type ReactContext,
  type SpeakContext,
  type StatusVoteContext,
  type TableInfo,
} from '../../src/server/agents/contract.js';
import type { GameConfig } from '../../src/shared/protocol.js';

/** The context type each Brain method receives. */
export interface BrainContexts {
  speak: SpeakContext;
  accuse: CandidatesContext;
  vote: CandidatesContext;
  statusVote: StatusVoteContext;
  blackoutSignal: BlackoutSignalContext;
  choose: ChooseContext;
  react: ReactContext;
  challenge: ChallengeContext;
  grant: GrantContext;
}

/** The result type each Brain method resolves to. */
export interface BrainResults {
  speak: { text: string | null };
  accuse: string[];
  vote: string | null;
  statusVote: boolean;
  blackoutSignal: { target: string | null };
  choose: string | null;
  react: { kind: 'thumbs_up' | 'thumbs_down' } | null;
  challenge: boolean;
  grant: { to: string | null } | null;
}

/** A scripted rejection: the method rejects with this error. */
export interface ScriptedRejection {
  reject: Error;
}

/**
 * What one method does when called: a fixed result, a rejection, or a function of the
 * context and budget that returns either (possibly asynchronously).
 */
export type ScriptedOutcome<M extends BrainMethod> =
  | BrainResults[M]
  | ScriptedRejection
  | ((
      ctx: BrainContexts[M],
      budgetMs: number,
    ) => BrainResults[M] | ScriptedRejection | Promise<BrainResults[M] | ScriptedRejection>);

export type ScriptedBehaviors = { [M in BrainMethod]?: ScriptedOutcome<M> };

export interface ScriptedBrainOptions {
  /** Include the four optional methods (statusVote, react, challenge, grant). Default true. */
  optional?: boolean;
  /** Per-method behavior. A method without an entry returns its default result. */
  behaviors?: ScriptedBehaviors;
}

/** One recorded call, in call order. */
export interface BrainCall {
  method: BrainMethod;
  ctx: BrainContexts[BrainMethod];
  budgetMs: number;
  signal: AbortSignal;
}

export interface ScriptedBrainHandle {
  brain: Brain;
  calls: BrainCall[];
}

/** Scripted results used when no behavior is given. Every call gets fresh values. */
const DEFAULT_RESULT_FACTORIES: { [M in BrainMethod]: () => BrainResults[M] } = {
  speak: () => ({ text: 'hello' }),
  accuse: () => ['Ash'],
  vote: () => 'Ash',
  statusVote: () => true,
  blackoutSignal: () => ({ target: 'Ash' }),
  choose: () => 'Ash',
  react: () => ({ kind: 'thumbs_up' }),
  challenge: () => true,
  grant: () => ({ to: 'Ash' }),
};

/** A fresh copy of the default scripted result for a method. */
export function scriptedResult<M extends BrainMethod>(method: M): BrainResults[M] {
  return DEFAULT_RESULT_FACTORIES[method]() as BrainResults[M];
}

function isRejection(value: unknown): value is ScriptedRejection {
  return typeof value === 'object' && value !== null && 'reject' in value && value.reject instanceof Error;
}

function methodsFor(optional: boolean): readonly BrainMethod[] {
  if (optional) {
    return BRAIN_METHODS;
  }
  return BRAIN_METHODS.filter((method) => !(OPTIONAL_BRAIN_METHODS as readonly string[]).includes(method));
}

/**
 * Creates one scripted Brain. Each call is recorded before the behavior runs, so a rejected
 * call is still in `calls`. The returned Brain always returns a promise.
 */
export function createScriptedBrain(options: ScriptedBrainOptions = {}): ScriptedBrainHandle {
  const calls: BrainCall[] = [];
  const behaviors: Record<string, unknown> = { ...(options.behaviors ?? {}) };
  const brain: Record<string, unknown> = {};

  for (const method of methodsFor(options.optional ?? true)) {
    brain[method] = async (ctx: BrainContexts[BrainMethod], budgetMs: number) => {
      calls.push({ method, ctx, budgetMs, signal: ctx?.signal });
      const behavior = behaviors[method];
      const outcome =
        behavior === undefined
          ? scriptedResult(method)
          : typeof behavior === 'function'
            ? await (behavior as (c: unknown, b: number) => unknown)(ctx, budgetMs)
            : behavior;
      if (isRejection(outcome)) {
        throw outcome.reject;
      }
      return outcome;
    };
  }

  return { brain: brain as unknown as Brain, calls };
}

/** The arguments a BrainFactory received, recorded in call order. */
export interface FactoryCall {
  identity: BrainIdentity;
  config: GameConfig;
  table: TableInfo;
  model: string | null;
}

export interface ScriptedBrainFactory {
  factory: BrainFactory;
  /** Arguments of each factory call, in order. */
  received: FactoryCall[];
  /** The scripted Brains the factory created, in order. */
  brains: ScriptedBrainHandle[];
}

/** A BrainFactory that creates scripted Brains with the given options and records its arguments. */
export function scriptedBrainFactory(options: ScriptedBrainOptions = {}): ScriptedBrainFactory {
  const received: FactoryCall[] = [];
  const brains: ScriptedBrainHandle[] = [];
  const factory: BrainFactory = (identity, config, table, model) => {
    received.push({ identity, config, table, model });
    const handle = createScriptedBrain(options);
    brains.push(handle);
    return handle.brain;
  };
  return { factory, received, brains };
}

/**
 * A valid context for one method with distinctive marker values: a transcript carrying the
 * nonce NONCE-7, day 7, and the given signal. The shape follows 05 section 3.
 */
export function distinctiveContext<M extends BrainMethod>(
  method: M,
  signal: AbortSignal = new AbortController().signal,
): BrainContexts[M] {
  const base = {
    transcript: 'Ash: opening line NONCE-7\nBirch: second line NONCE-7',
    living: ['Ash', 'Birch', 'Cedar', 'Dune'],
    allies: ['Dune'],
    day: 7,
    signal,
  };
  const candidates = ['Ash', 'Birch', 'Cedar'];
  const contexts: { [M in BrainMethod]: BrainContexts[M] } = {
    speak: {
      ...base,
      round: 2,
      totalRounds: 3,
      maxChars: 240,
      defending: true,
      suspects: ['Birch'],
      icebreaker: 'Name a dish you hate. NONCE-7',
      challenge: { to: 'Ash', message: 'Explain yourself NONCE-7' },
    },
    accuse: { ...base, candidates },
    vote: { ...base, candidates: ['Birch'] },
    statusVote: { ...base, reportsRemaining: 2, required: 3 },
    blackoutSignal: {
      ...base,
      blackout: 1,
      round: 2,
      totalRounds: 4,
      candidates,
      signals: [{ from: 'Dune', target: 'Ash' }],
      mastermind: 'Dune',
      deciding: true,
    },
    choose: { ...base, blackout: 1, purpose: 'protect', candidates },
    react: { ...base, phase: 'day_discussion', speaker: 'Ash', message: 'I was here NONCE-7' },
    challenge: { ...base, speaker: 'Ash', message: 'Clarify NONCE-7', seconds: 6 },
    grant: { ...base, message: 'Floor please NONCE-7', hands: ['Birch'] },
  };
  return contexts[method];
}
