// Test-only scripted Moderator, reference wrapper, failing controls, and conformance suite
// (CON-SCR-05). Lives under tests/helpers and must never be imported from src/ (CON-MOD-05).
// Offline and deterministic: no real timers, no sleeps, no Math.random. A controlled delay is
// released by its test through an explicit handle. A settled-or-pending check drains a fixed
// number of microtask turns; it never waits on a clock.
//
// runModeratorConformance(wrapper) drives scripted inner Moderators through the wrapper and
// reports a Finding for every difference in: forwarded input, forwarded budget, signal
// propagation, the returned verdict, and the unverified strike after a rejection, a hang
// aborted by the caller, or an invalid verdict.

import { isDeepStrictEqual } from 'node:util';
import {
  SCREENING_REASONS,
  type Moderator,
  type ScreenInput,
  type ScreenVerdict,
} from '../../src/server/agents/contract.js';

// ---------------------------------------------------------------------------
// Scripted Moderator
// ---------------------------------------------------------------------------

/** Controls when a delayed call resolves. Nothing resolves until the test calls `release()`. */
export interface DelayHandle {
  /** Opens the gate. The delayed call continues on the next microtask turns. */
  release(): Promise<void>;
  readonly gate: Promise<void>;
}

export function createDelayHandle(): DelayHandle {
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  return {
    gate,
    release: () => {
      open();
      return Promise.resolve();
    },
  };
}

/** What one `screen` call does. */
export type ModeratorBehavior =
  | { kind: 'allow' }
  | { kind: 'block'; reason: string }
  | { kind: 'delay'; then: ModeratorBehavior; handle: DelayHandle }
  | { kind: 'reject'; error: Error }
  | { kind: 'hang' }
  | { kind: 'invalid'; value: unknown };

/** The arguments of a call, as the script function sees them. `index` counts from 0. */
export interface ModeratorCallContext {
  index: number;
  input: ScreenInput;
  budgetMs: number;
}

/** A script is one behavior for every call, or a function of the call to a behavior. */
export type ModeratorScript = ModeratorBehavior | ((call: ModeratorCallContext) => ModeratorBehavior);

/** One recorded `screen` call, in call order. `calls` keeps the caller's own input object. */
export interface ModeratorCall {
  input: ScreenInput;
  budgetMs: number;
  signal: AbortSignal;
}

export interface ScriptedModeratorHandle {
  moderator: Moderator;
  calls: ModeratorCall[];
}

/** Resolves only when the signal aborts, then rejects with the signal's reason. */
function hangUntilAbort(signal: AbortSignal): Promise<never> {
  return new Promise<never>((_resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

async function runBehavior(behavior: ModeratorBehavior, input: ScreenInput): Promise<ScreenVerdict> {
  switch (behavior.kind) {
    case 'allow':
      return { allowed: true };
    case 'block':
      return { allowed: false, reason: behavior.reason };
    case 'delay':
      await behavior.handle.gate;
      return runBehavior(behavior.then, input);
    case 'reject':
      throw behavior.error;
    case 'hang':
      return hangUntilAbort(input.signal);
    case 'invalid':
      return behavior.value as ScreenVerdict;
  }
}

/** Creates one scripted Moderator. Each call is recorded before its behavior runs. */
export function createScriptedModerator(script: ModeratorScript): ScriptedModeratorHandle {
  const calls: ModeratorCall[] = [];
  const moderator: Moderator = {
    async screen(input, budgetMs) {
      const index = calls.length;
      calls.push({ input, budgetMs, signal: input.signal });
      const behavior = typeof script === 'function' ? script({ index, input, budgetMs }) : script;
      return runBehavior(behavior, input);
    },
  };
  return { moderator, calls };
}

// ---------------------------------------------------------------------------
// Compliant reference wrapper and failing controls
// ---------------------------------------------------------------------------

export type ModeratorWrapper = (moderator: Moderator) => Moderator;

/** One conformance finding. `method` is always `screen`. `detail` names the scenario and values. */
export interface Finding {
  method: 'screen';
  kind: 'input' | 'budget' | 'signal' | 'result' | 'fallback';
  detail: string;
}

/** The unverified strike, used for rejections, invalid verdicts, and calls aborted by the caller. */
function unverifiedVerdict(): ScreenVerdict {
  return { allowed: false, reason: SCREENING_REASONS.unverified };
}

/**
 * Returns a ScreenVerdict when the raw value is a valid verdict: `allowed` is true, or `allowed`
 * is false with a non-empty string reason. Anything else returns null.
 */
function toVerdict(raw: unknown): ScreenVerdict | null {
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }
  const { allowed, reason } = raw as { allowed?: unknown; reason?: unknown };
  if (allowed === true) {
    return { allowed: true };
  }
  if (allowed === false && typeof reason === 'string' && reason.trim() !== '') {
    return { allowed: false, reason };
  }
  return null;
}

/** Copies the fields that the contract forwards. `icebreaker` is forwarded only when present. */
function forwardInput(input: ScreenInput): ScreenInput {
  const forwarded: ScreenInput = {
    message: input.message,
    speaker: input.speaker,
    living: input.living,
    signal: input.signal,
  };
  if (input.icebreaker !== undefined) {
    forwarded.icebreaker = input.icebreaker;
  }
  return forwarded;
}

/** Each defect alters one step of the reference behavior. */
interface ModeratorDefect {
  input?: (input: ScreenInput) => ScreenInput;
  budget?: (budgetMs: number) => number;
  verdict?: (verdict: ScreenVerdict) => ScreenVerdict;
}

function moderatorWith(inner: Moderator, defect: ModeratorDefect): Moderator {
  return {
    async screen(input, budgetMs) {
      const forwarded = defect.input ? defect.input(forwardInput(input)) : forwardInput(input);
      const budget = defect.budget ? defect.budget(budgetMs) : budgetMs;
      let verdict: ScreenVerdict;
      try {
        verdict = toVerdict(await inner.screen(forwarded, budget)) ?? unverifiedVerdict();
      } catch {
        verdict = unverifiedVerdict();
      }
      return defect.verdict ? defect.verdict(verdict) : verdict;
    },
  };
}

/**
 * The compliant control. Forwards the input, the signal, and the budget unchanged. Returns a
 * fresh valid verdict, and maps a rejection or an invalid verdict to the unverified strike.
 */
export const referenceModeratorWrapper: ModeratorWrapper = (moderator) => moderatorWith(moderator, {});

/** Failing control: returns the inner Moderator, so a rejection propagates. */
export const identityModeratorWrapper: ModeratorWrapper = (moderator) => moderator;

/** Failing control: forwards a fresh signal that never aborts. */
export const dropSignalModeratorWrapper: ModeratorWrapper = (moderator) =>
  moderatorWith(moderator, {
    input: (input) => ({ ...input, signal: new AbortController().signal }),
  });

/** Failing control: forwards budgetMs + 1. */
export const alterBudgetModeratorWrapper: ModeratorWrapper = (moderator) =>
  moderatorWith(moderator, { budget: (budgetMs) => budgetMs + 1 });

/** Failing control: forwards an edited message and drops `living`. */
export const mutateInputModeratorWrapper: ModeratorWrapper = (moderator) =>
  moderatorWith(moderator, {
    input: (input) => {
      const { living: _living, ...rest } = input;
      return { ...rest, message: `${input.message} (edited)` } as ScreenInput;
    },
  });

/** Failing control: flips an allow into a block, and changes the reason of a block. */
export const alterVerdictModeratorWrapper: ModeratorWrapper = (moderator) =>
  moderatorWith(moderator, {
    verdict: (verdict) =>
      verdict.allowed
        ? { allowed: false, reason: 'Altered verdict.' }
        : { allowed: false, reason: `${verdict.reason} (altered)` },
  });

// ---------------------------------------------------------------------------
// Conformance suite
// ---------------------------------------------------------------------------

/**
 * One step of a scenario. Each step is one `screen` call. A `delay` step resolves only after
 * the suite releases it, and `then` names what it resolves to. A `hang` step is aborted by the
 * suite after the call starts.
 */
export type ModeratorStep =
  | { kind: 'allow' }
  | { kind: 'block'; reason: string }
  | { kind: 'reject' }
  | { kind: 'invalid'; value: unknown }
  | { kind: 'hang' }
  | { kind: 'delay'; then: DelayedStep };

export type DelayedStep = Exclude<ModeratorStep, { kind: 'delay' } | { kind: 'hang' }>;

export interface ModeratorScenario {
  name: string;
  steps: readonly ModeratorStep[];
}

export const DEFAULT_MODERATOR_SCENARIOS: readonly ModeratorScenario[] = [
  { name: 'allow', steps: [{ kind: 'allow' }] },
  { name: 'block with reason', steps: [{ kind: 'block', reason: 'Blocked by the scripted Narrator.' }] },
  { name: 'delayed allow', steps: [{ kind: 'delay', then: { kind: 'allow' } }] },
  { name: 'delayed block', steps: [{ kind: 'delay', then: { kind: 'block', reason: 'Late block.' } }] },
  { name: 'reject', steps: [{ kind: 'reject' }] },
  { name: 'hang until abort', steps: [{ kind: 'hang' }] },
  { name: 'invalid allowed string', steps: [{ kind: 'invalid', value: { allowed: 'yes' } }] },
  { name: 'invalid blocked without reason', steps: [{ kind: 'invalid', value: { allowed: false } }] },
  { name: 'invalid blocked empty reason', steps: [{ kind: 'invalid', value: { allowed: false, reason: '' } }] },
  { name: 'invalid non-object', steps: [{ kind: 'invalid', value: null }] },
];

/** Two inputs: one with an icebreaker and one without, so forwarding of the optional field is checked. */
const INPUT_VARIANTS: readonly { name: string; input: Omit<ScreenInput, 'signal'> }[] = [
  {
    name: 'with icebreaker',
    input: {
      message: 'Pass the salt NONCE-M',
      speaker: 'Birch',
      living: ['Ash', 'Birch', 'Cedar'],
      icebreaker: 'Name a dish you hate. NONCE-M',
    },
  },
  {
    name: 'without icebreaker',
    input: { message: 'Salt, please. NONCE-M', speaker: 'Cedar', living: ['Cedar', 'Dune'] },
  },
];

const CONFORMANCE_BUDGET_MS = 4321;
const SETTLE_TICKS = 200;
const REJECTION_MESSAGE = 'scripted screener failure';

type Outcome = { kind: 'value'; value: unknown } | { kind: 'error'; error: unknown } | { kind: 'pending' };

interface Tracked {
  current(): Outcome | undefined;
}

/** Starts a call and records its eventual outcome without awaiting it. */
function start(call: () => Promise<unknown>): Tracked {
  let outcome: Outcome | undefined;
  let promise: Promise<unknown>;
  try {
    promise = Promise.resolve(call());
  } catch (error) {
    promise = Promise.reject(error);
  }
  promise.then(
    (value) => {
      outcome = { kind: 'value', value };
    },
    (error: unknown) => {
      outcome = { kind: 'error', error };
    },
  );
  return { current: () => outcome };
}

/** Drains up to SETTLE_TICKS microtask turns and reports the outcome, or pending if none arrived. */
async function settle(tracked: Tracked): Promise<Outcome> {
  for (let tick = 0; tick < SETTLE_TICKS && tracked.current() === undefined; tick++) {
    await Promise.resolve();
  }
  return tracked.current() ?? { kind: 'pending' };
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function withoutSignal(input: ScreenInput): Omit<ScreenInput, 'signal'> {
  const { signal: _signal, ...rest } = input;
  return rest;
}

function materialize(step: ModeratorStep, handle: DelayHandle): ModeratorBehavior {
  switch (step.kind) {
    case 'allow':
      return { kind: 'allow' };
    case 'block':
      return { kind: 'block', reason: step.reason };
    case 'reject':
      return { kind: 'reject', error: new Error(REJECTION_MESSAGE) };
    case 'hang':
      return { kind: 'hang' };
    case 'invalid':
      return { kind: 'invalid', value: step.value };
    case 'delay':
      return { kind: 'delay', then: materialize(step.then, handle), handle };
  }
}

type Expectation = { kind: 'verdict'; verdict: ScreenVerdict } | { kind: 'unverified' };

function expectationFor(step: ModeratorStep): Expectation {
  switch (step.kind) {
    case 'allow':
      return { kind: 'verdict', verdict: { allowed: true } };
    case 'block':
      return { kind: 'verdict', verdict: { allowed: false, reason: step.reason } };
    case 'delay':
      return expectationFor(step.then);
    default:
      return { kind: 'unverified' };
  }
}

async function runScenario(
  wrapper: ModeratorWrapper,
  scenario: ModeratorScenario,
  variant: (typeof INPUT_VARIANTS)[number],
): Promise<Finding[]> {
  const findings: Finding[] = [];
  const label = `${scenario.name}, ${variant.name}`;
  const handles = scenario.steps.map(() => createDelayHandle());
  const behaviors = scenario.steps.map((step, index) => materialize(step, handles[index] as DelayHandle));
  const inner = createScriptedModerator((call) => behaviors[call.index] as ModeratorBehavior);
  const outer = wrapper(inner.moderator);

  for (const [index, step] of scenario.steps.entries()) {
    const stepLabel = `${label}, step ${index + 1}`;
    const controller = new AbortController();
    const input: ScreenInput = { ...variant.input, living: [...variant.input.living], signal: controller.signal };
    const expectation = expectationFor(step);
    const unverifiedExpected = expectation.kind === 'unverified';
    const before = inner.calls.length;
    const tracked = start(() => outer.screen(input, CONFORMANCE_BUDGET_MS));

    if (step.kind === 'delay') {
      const early = await settle(tracked);
      if (early.kind !== 'pending') {
        findings.push({ method: 'screen', kind: 'result', detail: `${stepLabel}: settled before its delay was released` });
      }
      await (handles[index] as DelayHandle).release();
    }
    if (step.kind === 'hang') {
      controller.abort();
    }
    const outcome = await settle(tracked);
    controller.abort();

    const call = inner.calls[before];
    if (call === undefined) {
      findings.push({ method: 'screen', kind: 'input', detail: `${stepLabel}: inner Moderator received no call` });
    } else {
      if (!isDeepStrictEqual(withoutSignal(call.input), withoutSignal(input))) {
        findings.push({
          method: 'screen',
          kind: 'input',
          detail: `${stepLabel}: forwarded input differs from the caller's input`,
        });
      }
      if (call.budgetMs !== CONFORMANCE_BUDGET_MS) {
        findings.push({
          method: 'screen',
          kind: 'budget',
          detail: `${stepLabel}: forwarded budget ${call.budgetMs}, expected ${CONFORMANCE_BUDGET_MS}`,
        });
      }
      if (call.signal?.aborted !== true) {
        findings.push({
          method: 'screen',
          kind: 'signal',
          detail: `${stepLabel}: inner signal did not observe the caller's abort`,
        });
      }
    }

    if (outcome.kind === 'pending') {
      findings.push({
        method: 'screen',
        kind: unverifiedExpected ? 'fallback' : 'result',
        detail: `${stepLabel}: call did not settle`,
      });
    } else if (outcome.kind === 'error') {
      findings.push(
        unverifiedExpected
          ? {
              method: 'screen',
              kind: 'fallback',
              detail: `${stepLabel}: rejection propagated instead of the unverified strike (${errorText(outcome.error)})`,
            }
          : { method: 'screen', kind: 'result', detail: `${stepLabel}: call rejected (${errorText(outcome.error)})` },
      );
    } else {
      const expected: ScreenVerdict = expectation.kind === 'verdict' ? expectation.verdict : unverifiedVerdict();
      if (!isDeepStrictEqual(outcome.value, expected)) {
        findings.push({
          method: 'screen',
          kind: unverifiedExpected ? 'fallback' : 'result',
          detail: `${stepLabel}: returned ${JSON.stringify(outcome.value)}, expected ${JSON.stringify(expected)}`,
        });
      }
    }
  }
  return findings;
}

/**
 * Checks a ModeratorWrapper against the CON-SCR-05 behaviors. Each scenario runs with two
 * inputs (with and without an icebreaker). Returns [] when the wrapper conforms.
 */
export async function runModeratorConformance(
  wrapper: ModeratorWrapper,
  scenarios: readonly ModeratorScenario[] = DEFAULT_MODERATOR_SCENARIOS,
): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const scenario of scenarios) {
    for (const variant of INPUT_VARIANTS) {
      findings.push(...(await runScenario(wrapper, scenario, variant)));
    }
  }
  return findings;
}
