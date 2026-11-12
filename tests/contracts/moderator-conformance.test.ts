import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ScreenInput } from '../../src/server/agents/contract.js';
import {
  alterBudgetModeratorWrapper,
  alterVerdictModeratorWrapper,
  createDelayHandle,
  createScriptedModerator,
  dropSignalModeratorWrapper,
  identityModeratorWrapper,
  mutateInputModeratorWrapper,
  referenceModeratorWrapper,
  runModeratorConformance,
  type DelayedStep,
  type Finding,
  type ModeratorScenario,
  type ModeratorStep,
  type ModeratorWrapper,
} from '../helpers/scripted-moderator.js';

// The unverified strike, typed from build/06 section 4 ("Fixed failure reason").
const UNVERIFIED = 'The Narrator could not verify this message before the deadline. Please try again on your next turn.';

/** Lets pending promise callbacks run. A fixed number of microtask turns, never a timer. */
async function drain(turns = 50): Promise<void> {
  for (let turn = 0; turn < turns; turn++) {
    await Promise.resolve();
  }
}

/** Tracks whether a promise has settled, without changing its outcome. */
function watch<T>(promise: Promise<T>): { readonly settled: boolean; readonly result: Promise<T> } {
  const state = { settled: false };
  const result = promise.finally(() => {
    state.settled = true;
  });
  return {
    get settled() {
      return state.settled;
    },
    result,
  };
}

function makeInput(signal: AbortSignal, icebreaker?: string): ScreenInput {
  const input: ScreenInput = {
    message: 'Pass the salt NONCE-7',
    speaker: 'Birch',
    living: ['Ash', 'Birch', 'Cedar'],
    signal,
  };
  if (icebreaker !== undefined) {
    input.icebreaker = icebreaker;
  }
  return input;
}

describe('CON-SCR-05: scripted Moderator behaviors', () => {
  it('CON-SCR-05: allow resolves with { allowed: true }', async () => {
    const { moderator } = createScriptedModerator({ kind: 'allow' });
    await expect(moderator.screen(makeInput(new AbortController().signal), 100)).resolves.toEqual({ allowed: true });
  });

  it('CON-SCR-05: block resolves with the scripted reason, which differs from the allow verdict', async () => {
    const { moderator } = createScriptedModerator({ kind: 'block', reason: 'Keep it kind.' });
    const verdict = await moderator.screen(makeInput(new AbortController().signal), 100);
    expect(verdict).toEqual({ allowed: false, reason: 'Keep it kind.' });
    expect(verdict).not.toEqual({ allowed: true });
  });

  it('CON-SCR-05: a controlled delay stays pending until release, then resolves with the scripted verdict', async () => {
    const handle = createDelayHandle();
    const { moderator } = createScriptedModerator({
      kind: 'delay',
      then: { kind: 'block', reason: 'Late block.' },
      handle,
    });
    const watched = watch(moderator.screen(makeInput(new AbortController().signal), 100));
    await drain();
    expect(watched.settled).toBe(false);

    await handle.release();
    await expect(watched.result).resolves.toEqual({ allowed: false, reason: 'Late block.' });
    expect(watched.settled).toBe(true);
  });

  it('CON-SCR-05: a delay with an allow continuation resolves allowed only after release', async () => {
    const handle = createDelayHandle();
    const { moderator } = createScriptedModerator({ kind: 'delay', then: { kind: 'allow' }, handle });
    const watched = watch(moderator.screen(makeInput(new AbortController().signal), 100));
    await drain(200);
    expect(watched.settled).toBe(false);
    await handle.release();
    await expect(watched.result).resolves.toEqual({ allowed: true });
  });

  it('CON-SCR-05: a reject behavior rejects with the scripted error, and an allow behavior on another moderator resolves', async () => {
    const error = new Error('scripted screener failure');
    const rejecting = createScriptedModerator({ kind: 'reject', error });
    await expect(rejecting.moderator.screen(makeInput(new AbortController().signal), 100)).rejects.toBe(error);

    const allowing = createScriptedModerator({ kind: 'allow' });
    await expect(allowing.moderator.screen(makeInput(new AbortController().signal), 100)).resolves.toEqual({
      allowed: true,
    });
  });

  it('CON-SCR-05: hang stays pending until its signal aborts, then rejects with the signal reason', async () => {
    const { moderator } = createScriptedModerator({ kind: 'hang' });
    const controller = new AbortController();
    const reason = new Error('caller left');
    const watched = watch(moderator.screen(makeInput(controller.signal), 100));
    await drain();
    expect(watched.settled).toBe(false);

    controller.abort(reason);
    await expect(watched.result).rejects.toBe(reason);
    expect(watched.settled).toBe(true);
  });

  it('CON-SCR-05: hang on a signal that never aborts stays pending, while an aborted signal settles', async () => {
    const { moderator } = createScriptedModerator({ kind: 'hang' });
    const idle = watch(moderator.screen(makeInput(new AbortController().signal), 100));
    await drain(200);
    expect(idle.settled).toBe(false);

    const aborted = new AbortController();
    aborted.abort();
    await expect(moderator.screen(makeInput(aborted.signal), 100)).rejects.toBe(aborted.signal.reason);
  });

  it('CON-SCR-05: invalid resolves with the deliberately invalid value as scripted', async () => {
    const { moderator } = createScriptedModerator({ kind: 'invalid', value: { allowed: 'yes' } });
    await expect(moderator.screen(makeInput(new AbortController().signal), 100)).resolves.toEqual({
      allowed: 'yes',
    });
  });

  it('CON-SCR-05: a function script returns different verdicts on call 1 and call 2', async () => {
    const { moderator } = createScriptedModerator((call) =>
      call.index === 0 ? { kind: 'allow' } : { kind: 'block', reason: 'second call' },
    );
    const signal = new AbortController().signal;
    await expect(moderator.screen(makeInput(signal), 100)).resolves.toEqual({ allowed: true });
    await expect(moderator.screen(makeInput(signal), 100)).resolves.toEqual({
      allowed: false,
      reason: 'second call',
    });
  });

  it('CON-SCR-05: calls are recorded in order with input, budget, and signal, including rejected calls', async () => {
    const { moderator, calls } = createScriptedModerator((call) =>
      call.index === 0 ? { kind: 'reject', error: new Error('first fails') } : { kind: 'allow' },
    );
    const first = new AbortController();
    const second = new AbortController();
    const firstInput = makeInput(first.signal);
    const secondInput = makeInput(second.signal, 'Name a dish. NONCE-7');

    await expect(moderator.screen(firstInput, 111)).rejects.toThrow('first fails');
    await moderator.screen(secondInput, 222);

    expect(calls).toHaveLength(2);
    expect(calls[0]?.input).toBe(firstInput);
    expect(calls[0]?.budgetMs).toBe(111);
    expect(calls[0]?.signal).toBe(first.signal);
    expect(calls[1]?.input).toBe(secondInput);
    expect(calls[1]?.budgetMs).toBe(222);
    expect(calls[1]?.signal).toBe(second.signal);
    expect(calls[1]?.signal).not.toBe(calls[0]?.signal);
  });

  it('CON-SCR-05: a new call is recorded even when the first call is still pending', async () => {
    const handle = createDelayHandle();
    const { moderator, calls } = createScriptedModerator({ kind: 'delay', then: { kind: 'allow' }, handle });
    const pending = moderator.screen(makeInput(new AbortController().signal), 5);
    void moderator.screen(makeInput(new AbortController().signal), 6);
    expect(calls.map((call) => call.budgetMs)).toEqual([5, 6]);
    await handle.release();
    await pending;
  });
});

describe('CON-SCR-05: the reference wrapper forwards and maps failures', () => {
  it('CON-SCR-05: forwards the same message, speaker, living, icebreaker, signal, and budget', async () => {
    const inner = createScriptedModerator({ kind: 'allow' });
    const outer = referenceModeratorWrapper(inner.moderator);
    const controller = new AbortController();
    const input = makeInput(controller.signal, 'Name a dish. NONCE-7');
    await outer.screen(input, 4321);

    expect(inner.calls).toHaveLength(1);
    const { signal, ...forwarded } = inner.calls[0]!.input;
    expect(forwarded).toEqual({
      message: 'Pass the salt NONCE-7',
      speaker: 'Birch',
      living: ['Ash', 'Birch', 'Cedar'],
      icebreaker: 'Name a dish. NONCE-7',
    });
    expect(signal).toBe(controller.signal);
    expect(inner.calls[0]?.budgetMs).toBe(4321);
  });

  it('CON-SCR-05: forwards no icebreaker key when the caller gave none, and includes it when given', async () => {
    const withoutInner = createScriptedModerator({ kind: 'allow' });
    await referenceModeratorWrapper(withoutInner.moderator).screen(makeInput(new AbortController().signal), 1);
    expect(withoutInner.calls[0]?.input).toBeDefined();
    expect(withoutInner.calls[0]?.input).not.toHaveProperty('icebreaker');

    const withInner = createScriptedModerator({ kind: 'allow' });
    await referenceModeratorWrapper(withInner.moderator).screen(
      makeInput(new AbortController().signal, 'Hi'),
      1,
    );
    expect(withInner.calls[0]?.input).toHaveProperty('icebreaker', 'Hi');
  });

  it('CON-SCR-05: a rejection maps to the unverified strike with the brief literal', async () => {
    const { moderator } = createScriptedModerator({ kind: 'reject', error: new Error('boom') });
    const verdict = await referenceModeratorWrapper(moderator).screen(makeInput(new AbortController().signal), 1);
    expect(verdict).toEqual({ allowed: false, reason: UNVERIFIED });
  });

  it('CON-SCR-05: a call aborted by the caller maps to the unverified strike', async () => {
    const { moderator } = createScriptedModerator({ kind: 'hang' });
    const controller = new AbortController();
    const watched = watch(referenceModeratorWrapper(moderator).screen(makeInput(controller.signal), 1));
    await drain();
    expect(watched.settled).toBe(false);

    controller.abort();
    await expect(watched.result).resolves.toEqual({ allowed: false, reason: UNVERIFIED });
  });

  it('CON-SCR-05: invalid verdicts map to the unverified strike, and a valid block passes through', async () => {
    const invalid: unknown[] = [
      { allowed: 'yes' },
      { allowed: false },
      { allowed: false, reason: '' },
      { allowed: false, reason: '   ' },
      { allowed: false, reason: 42 },
      { reason: 'no allowed field' },
      null,
      'allowed',
    ];
    for (const value of invalid) {
      const { moderator } = createScriptedModerator({ kind: 'invalid', value });
      const verdict = await referenceModeratorWrapper(moderator).screen(makeInput(new AbortController().signal), 1);
      expect(verdict, JSON.stringify(value)).toEqual({ allowed: false, reason: UNVERIFIED });
    }

    const valid = createScriptedModerator({ kind: 'block', reason: 'Valid block.' });
    await expect(referenceModeratorWrapper(valid.moderator).screen(makeInput(new AbortController().signal), 1)).resolves.toEqual(
      { allowed: false, reason: 'Valid block.' },
    );
  });

  it('CON-SCR-05: valid verdicts are not altered, and each allow is a fresh object', async () => {
    const { moderator } = createScriptedModerator({ kind: 'allow' });
    const outer = referenceModeratorWrapper(moderator);
    const first = await outer.screen(makeInput(new AbortController().signal), 1);
    const second = await outer.screen(makeInput(new AbortController().signal), 1);
    expect(first).toEqual({ allowed: true });
    expect(first).not.toBe(second);
  });
});

describe('CON-SCR-05: runModeratorConformance', () => {
  it('CON-SCR-05: the reference wrapper yields no findings', async () => {
    await expect(runModeratorConformance(referenceModeratorWrapper)).resolves.toEqual([]);
  });

  it('CON-SCR-05: the identity wrapper yields a fallback finding because the rejection propagates', async () => {
    const findings = await runModeratorConformance(identityModeratorWrapper);
    expect(findings).not.toEqual([]);
    expect(findings).toContainEqual(expect.objectContaining({ method: 'screen', kind: 'fallback' }));
    expect(findings.find((f) => f.kind === 'fallback')?.detail).toContain('rejection propagated');
  });

  it('CON-SCR-05: the signal-dropping wrapper yields a signal finding', async () => {
    const findings = await runModeratorConformance(dropSignalModeratorWrapper);
    expect(findings).toContainEqual(expect.objectContaining({ method: 'screen', kind: 'signal' }));
  });

  it('CON-SCR-05: the budget-altering wrapper yields a budget finding with the forwarded value 4322', async () => {
    const findings = await runModeratorConformance(alterBudgetModeratorWrapper);
    const budget = findings.find((f) => f.kind === 'budget');
    expect(budget?.detail).toContain('forwarded budget 4322, expected 4321');
  });

  it('CON-SCR-05: the input-mutating wrapper yields an input finding', async () => {
    const findings = await runModeratorConformance(mutateInputModeratorWrapper);
    expect(findings).toContainEqual(expect.objectContaining({ method: 'screen', kind: 'input' }));
  });

  it('CON-SCR-05: the verdict-altering wrapper yields a result finding', async () => {
    const findings = await runModeratorConformance(alterVerdictModeratorWrapper);
    expect(findings).toContainEqual(expect.objectContaining({ method: 'screen', kind: 'result' }));
  });

  it('CON-SCR-05: a wrapper that never resolves a hung call yields a fallback finding instead of hanging', async () => {
    const neverSettles: ModeratorWrapper = (moderator) => ({
      screen: (input, budgetMs) => {
        moderator.screen(input, budgetMs).catch(() => undefined);
        return new Promise(() => undefined);
      },
    });
    const findings = await runModeratorConformance(neverSettles, [{ name: 'hang', steps: [{ kind: 'hang' }] }]);
    expect(findings).toContainEqual(expect.objectContaining({ method: 'screen', kind: 'fallback' }));
    expect(findings.find((f) => f.kind === 'fallback')?.detail).toContain('did not settle');
  });
});

// Feature: 01-contracts, Property 20: Conformance suites separate compliant from defective wrappers
describe('CON-SCR-05, CON-MOD-05: Property 20 for Moderators', () => {
  const RUNS = 100;
  const SEED = 20260612;

  const arbReason = fc.string({ minLength: 1, maxLength: 16 }).filter((text) => text.trim() !== '');
  const arbInvalid = fc.constantFrom<unknown>(
    { allowed: 'yes' },
    { allowed: false },
    { allowed: false, reason: '' },
    { allowed: false, reason: 7 },
    { allowed: false, reason: '   ' },
    null,
    'allowed',
  );
  const arbLeaf: fc.Arbitrary<Exclude<ModeratorStep, { kind: 'delay' } | { kind: 'hang' }>> = fc.oneof(
    fc.constant({ kind: 'allow' as const }),
    arbReason.map((reason) => ({ kind: 'block' as const, reason })),
    fc.constant({ kind: 'reject' as const }),
    arbInvalid.map((value) => ({ kind: 'invalid' as const, value })),
  );
  const arbDelayed: fc.Arbitrary<DelayedStep> = arbLeaf;
  const arbStep: fc.Arbitrary<ModeratorStep> = fc.oneof(
    arbLeaf,
    fc.constant({ kind: 'hang' as const }),
    arbDelayed.map((then) => ({ kind: 'delay' as const, then })),
  );
  const arbScenario: fc.Arbitrary<ModeratorScenario> = fc.record({
    name: fc.constant('generated'),
    steps: fc.array(arbStep, { minLength: 1, maxLength: 4 }),
  });

  interface Control {
    name: string;
    wrapper: ModeratorWrapper;
    kind: Finding['kind'];
    /** Whether the scenario exercises the behavior this control defects on. */
    applies: (steps: readonly ModeratorStep[]) => boolean;
  }

  /** The step behind each call, with delays unwrapped. */
  const effective = (steps: readonly ModeratorStep[]): ModeratorStep[] =>
    steps.map((step) => (step.kind === 'delay' ? step.then : step));

  const CONTROLS: readonly Control[] = [
    {
      name: 'identity',
      wrapper: identityModeratorWrapper,
      kind: 'fallback',
      applies: (steps) => effective(steps).some((s) => s.kind === 'reject' || s.kind === 'invalid' || s.kind === 'hang'),
    },
    { name: 'drop signal', wrapper: dropSignalModeratorWrapper, kind: 'signal', applies: () => true },
    { name: 'alter budget', wrapper: alterBudgetModeratorWrapper, kind: 'budget', applies: () => true },
    { name: 'mutate input', wrapper: mutateInputModeratorWrapper, kind: 'input', applies: () => true },
    {
      name: 'alter verdict',
      wrapper: alterVerdictModeratorWrapper,
      kind: 'result',
      applies: (steps) => effective(steps).some((s) => s.kind === 'allow' || s.kind === 'block'),
    },
  ];

  it('CON-SCR-05, CON-MOD-05: the reference wrapper has no findings and each applicable failing control has one, for generated scripts', async () => {
    await fc.assert(
      fc.asyncProperty(arbScenario, async (scenario) => {
        const reference = await runModeratorConformance(referenceModeratorWrapper, [scenario]);
        expect(reference, 'reference wrapper').toEqual([]);

        for (const control of CONTROLS) {
          if (!control.applies(scenario.steps)) {
            continue;
          }
          const findings = await runModeratorConformance(control.wrapper, [scenario]);
          expect(
            findings.some((f) => f.kind === control.kind),
            `${control.name} control, steps ${JSON.stringify(scenario.steps)}`,
          ).toBe(true);
        }
      }),
      { numRuns: RUNS, seed: SEED },
    );
  });
});
