// Test-only Brain conformance suite and wrappers (CON-BRAIN-06b, 06c, 07). Lives under
// tests/helpers and must never be imported from src/ (CON-MOD-05).
//
// runBrainConformance(wrapper) builds scripted inner Brains (with and without the optional
// methods), wraps them with wrapper(innerFactory), and reports a Finding for every difference
// in: factory arguments, method presence, forwarded context and budget, abort propagation to
// the inner signal, the returned result, and the fallback after a rejection.

import { isDeepStrictEqual } from 'node:util';
import { FIXTURE_CONFIG } from './fixture-config.js';
import {
  BRAIN_FALLBACKS,
  BRAIN_METHODS,
  type Brain,
  type BrainFactory,
  type BrainIdentity,
  type BrainMethod,
  type TableInfo,
} from '../../src/server/agents/contract.js';
import { type GameConfig } from '../../src/shared/protocol.js';
import {
  distinctiveContext,
  scriptedBrainFactory,
  scriptedResult,
  type BrainCall,
  type BrainResults,
  type ScriptedBehaviors,
} from './scripted-brain.js';

export type BrainWrapper = (factory: BrainFactory) => BrainFactory;

export type FindingKind = 'presence' | 'context' | 'budget' | 'signal' | 'result' | 'fallback' | 'factory-args';

/** One difference between the wrapped Brain and the contract. `detail` names the scenario and values. */
export interface Finding {
  method: BrainMethod | 'factory';
  kind: FindingKind;
  detail: string;
}

/**
 * One inner-Brain shape. `optional` includes the four optional methods. `results` overrides the
 * scripted result per method. `rejecting` names methods that reject in one extra combined run.
 */
export interface BrainScenario {
  name: string;
  optional: boolean;
  results?: Partial<BrainResults>;
  rejecting?: readonly BrainMethod[];
}

export const DEFAULT_BRAIN_SCENARIOS: readonly BrainScenario[] = [
  { name: 'with optional methods', optional: true },
  { name: 'without optional methods', optional: false },
];

const FORWARDED_BUDGET_MS = 1234;
const CONFORMANCE_MODEL = 'conformance-model';

type AnyCtx = { signal: AbortSignal; [key: string]: unknown };
type AnyMethod = (ctx: AnyCtx, budgetMs: number) => Promise<unknown>;
type LooseBrain = Partial<Record<BrainMethod, AnyMethod>>;

function asLoose(brain: Brain): LooseBrain {
  return brain as unknown as LooseBrain;
}

function withoutSignal(ctx: object): Record<string, unknown> {
  const { signal: _signal, ...rest } = ctx as Record<string, unknown>;
  return rest;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function scriptedValue(scenario: BrainScenario, method: BrainMethod): unknown {
  const override = scenario.results?.[method];
  return override !== undefined ? override : scriptedResult(method);
}

function behaviorsFor(scenario: BrainScenario, rejecting: ReadonlySet<BrainMethod>): ScriptedBehaviors {
  const behaviors: Record<string, unknown> = {};
  for (const method of BRAIN_METHODS) {
    behaviors[method] = rejecting.has(method)
      ? { reject: new Error(`scripted rejection: ${method}`) }
      : scriptedValue(scenario, method);
  }
  return behaviors as ScriptedBehaviors;
}

function conformanceArgs(): {
  identity: BrainIdentity;
  config: GameConfig;
  table: TableInfo;
  model: string;
} {
  return {
    identity: {
      seat: 3,
      codename: 'Cedar',
      role: 'guardian',
      persona: {
        vibe: 'dry',
        style: 'short',
        typing: {
          lowercase: 1,
          capitalizes: 2,
          shorthand: 3,
          typos: 4,
          dropsWords: 5,
          dropsLastDot: 6,
          stopsEarly: 7,
          silence: 8,
          cutOff: 9,
        },
      },
    },
    config: {
      ...FIXTURE_CONFIG,
      humanCount: 4,
      aiCount: 2,
      turnSeconds: 31,
      aiModels: [CONFORMANCE_MODEL, `${CONFORMANCE_MODEL}-b`],
    },
    table: {
      playerCount: 6,
      aiCount: 2,
      humanCount: 4,
      infiltratorSide: 'ai',
      hasGuardian: true,
      hasExaminer: false,
    },
    model: CONFORMANCE_MODEL,
  };
}

/** One conformance run: one inner Brain, one wrapped factory, and one call per method present on both sides. */
async function runOne(
  wrapper: BrainWrapper,
  scenario: BrainScenario,
  rejecting: ReadonlySet<BrainMethod>,
  checkPresence: boolean,
): Promise<Finding[]> {
  const findings: Finding[] = [];
  const label = `${scenario.name}; rejecting [${[...rejecting].join(', ')}]`;
  const inner = scriptedBrainFactory({
    optional: scenario.optional,
    behaviors: behaviorsFor(scenario, rejecting),
  });
  const args = conformanceArgs();
  const outer = asLoose(wrapper(inner.factory)(args.identity, args.config, args.table, args.model));

  if (inner.received.length !== 1) {
    findings.push({
      method: 'factory',
      kind: 'factory-args',
      detail: `${label}: inner factory was called ${inner.received.length} times, expected once`,
    });
    return findings;
  }
  const expectedArgs = { identity: args.identity, config: args.config, table: args.table, model: args.model };
  if (!isDeepStrictEqual(inner.received[0], expectedArgs)) {
    findings.push({
      method: 'factory',
      kind: 'factory-args',
      detail: `${label}: inner factory received different identity, config, table, or model`,
    });
  }

  const innerBrain = asLoose(inner.brains[0].brain);
  if (checkPresence) {
    for (const method of BRAIN_METHODS) {
      const innerHas = method in innerBrain;
      const outerHas = method in outer;
      if (innerHas !== outerHas) {
        findings.push({
          method,
          kind: 'presence',
          detail: `${scenario.name}: inner Brain ${innerHas ? 'has' : 'lacks'} ${method}, wrapped Brain ${outerHas ? 'has' : 'lacks'} it`,
        });
      }
    }
  }

  const controllers = new Map<BrainMethod, AbortController>();
  const recorded = new Map<BrainMethod, BrainCall>();
  for (const method of BRAIN_METHODS) {
    const forward = outer[method];
    if (forward === undefined || !(method in innerBrain)) {
      continue;
    }
    const controller = new AbortController();
    controllers.set(method, controller);
    const ctx = distinctiveContext(method, controller.signal) as unknown as AnyCtx;
    const callsBefore = inner.brains[0].calls.length;

    let value: unknown;
    let threw = false;
    let thrown: unknown;
    try {
      value = await forward.call(outer, ctx, FORWARDED_BUDGET_MS);
    } catch (error) {
      threw = true;
      thrown = error;
    }

    const call = inner.brains[0].calls.slice(callsBefore).find((entry) => entry.method === method);
    if (call === undefined) {
      findings.push({ method, kind: 'context', detail: `${label}: inner Brain received no call for ${method}` });
    } else {
      recorded.set(method, call);
      if (!isDeepStrictEqual(withoutSignal(call.ctx), withoutSignal(ctx))) {
        findings.push({
          method,
          kind: 'context',
          detail: `${label}: forwarded context differs from the caller's context`,
        });
      }
      if (call.budgetMs !== FORWARDED_BUDGET_MS) {
        findings.push({
          method,
          kind: 'budget',
          detail: `${label}: forwarded budget ${call.budgetMs}, expected ${FORWARDED_BUDGET_MS}`,
        });
      }
    }

    const expectRejection = rejecting.has(method);
    if (threw) {
      findings.push(
        expectRejection
          ? {
              method,
              kind: 'fallback',
              detail: `${label}: rejection propagated instead of BRAIN_FALLBACKS.${method} (${errorText(thrown)})`,
            }
          : { method, kind: 'result', detail: `${label}: method threw ${errorText(thrown)}` },
      );
    } else {
      const expected: unknown = expectRejection ? BRAIN_FALLBACKS[method] : scriptedValue(scenario, method);
      if (!isDeepStrictEqual(value, expected)) {
        findings.push({
          method,
          kind: expectRejection ? 'fallback' : 'result',
          detail: `${label}: returned ${JSON.stringify(value)}, expected ${JSON.stringify(expected)}`,
        });
      }
    }
  }

  // Abort after every call has returned, so each inner signal must already be linked to its caller.
  for (const controller of controllers.values()) {
    controller.abort();
  }
  for (const method of controllers.keys()) {
    const call = recorded.get(method);
    if (call !== undefined && call.signal?.aborted !== true) {
      findings.push({
        method,
        kind: 'signal',
        detail: `${label}: inner signal did not observe the caller's abort`,
      });
    }
  }
  return findings;
}

/**
 * Checks a BrainWrapper against the CON-BRAIN-06 behaviors for every method. Each scenario runs
 * one call set with no rejections, one run per method that rejects alone, and one run with the
 * scenario's `rejecting` set. Returns [] when the wrapper conforms.
 */
export async function runBrainConformance(
  wrapper: BrainWrapper,
  scenarios: readonly BrainScenario[] = DEFAULT_BRAIN_SCENARIOS,
): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const scenario of scenarios) {
    const runs: ReadonlySet<BrainMethod>[] = [new Set<BrainMethod>(), ...BRAIN_METHODS.map((m) => new Set([m]))];
    if ((scenario.rejecting ?? []).length > 0) {
      runs.push(new Set<BrainMethod>(scenario.rejecting));
    }
    for (const [index, rejecting] of runs.entries()) {
      findings.push(...(await runOne(wrapper, scenario, rejecting, index === 0)));
    }
  }
  return findings;
}

// ---------------------------------------------------------------------------
// Compliant reference wrapper and failing controls
// ---------------------------------------------------------------------------

interface BrainDefect {
  /** Do not expose this method. */
  drop?: BrainMethod;
  /** Expose this method even when the inner Brain lacks it. */
  addMissing?: BrainMethod;
  /** Change the context before forwarding. */
  context?: (ctx: AnyCtx) => AnyCtx;
  /** Change the budget before forwarding. */
  budget?: (budgetMs: number) => number;
  /** Change the result returned from a successful call. */
  result?: (value: unknown) => unknown;
}

/**
 * Forwards every method the inner Brain has, with the context, budget, and signal. A rejection
 * from the inner method resolves to BRAIN_FALLBACKS[method]. Each defect alters one step.
 */
function brainWrapperWith(defect: BrainDefect): BrainWrapper {
  return (factory) => (identity, config, table, model) => {
    const inner = asLoose(factory(identity, config, table, model));
    const outer: LooseBrain = {};
    for (const method of BRAIN_METHODS) {
      const forward = inner[method];
      if (method === defect.drop || forward === undefined) {
        continue;
      }
      outer[method] = async (ctx, budgetMs) => {
        try {
          const value = await forward.call(
            inner,
            defect.context ? defect.context(ctx) : ctx,
            defect.budget ? defect.budget(budgetMs) : budgetMs,
          );
          return defect.result ? defect.result(value) : value;
        } catch {
          return structuredClone(BRAIN_FALLBACKS[method]);
        }
      };
    }
    if (defect.addMissing !== undefined && !(defect.addMissing in inner)) {
      const missing = defect.addMissing;
      outer[missing] = async () => structuredClone(BRAIN_FALLBACKS[missing]);
    }
    return outer as unknown as Brain;
  };
}

/** The passing control: forwards everything, keeps optional presence, and converts rejections to fallbacks. */
export const referenceBrainWrapper: BrainWrapper = brainWrapperWith({});

/** Failing control: returns the inner factory unchanged, so a rejection propagates. */
export const identityBrainWrapper: BrainWrapper = (factory) => factory;

/** Failing control: hides statusVote even when the inner Brain has it. */
export const dropStatusVoteBrainWrapper: BrainWrapper = brainWrapperWith({ drop: 'statusVote' });

/** Failing control: adds react when the inner Brain lacks it. */
export const addMissingReactBrainWrapper: BrainWrapper = brainWrapperWith({ addMissing: 'react' });

/** Failing control: forwards a fresh, never-aborting signal instead of the caller's signal. */
export const dropSignalBrainWrapper: BrainWrapper = brainWrapperWith({
  context: (ctx) => ({ ...ctx, signal: new AbortController().signal }),
});

/** Failing control: forwards budgetMs + 1. */
export const alterBudgetBrainWrapper: BrainWrapper = brainWrapperWith({ budget: (budgetMs) => budgetMs + 1 });

/** Failing control: forwards a context whose transcript has been edited. */
export const mutateContextBrainWrapper: BrainWrapper = brainWrapperWith({
  context: (ctx) => ({ ...ctx, transcript: `${String(ctx.transcript)} (edited)` }),
});

/** Failing control: returns a result that differs from the inner result. */
export const alterResultBrainWrapper: BrainWrapper = brainWrapperWith({
  result: () => 'different-result',
});
