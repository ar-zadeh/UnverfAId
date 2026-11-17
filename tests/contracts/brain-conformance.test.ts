import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  BRAIN_METHODS,
  OPTIONAL_BRAIN_METHODS,
  type BrainMethod,
} from '../../src/server/agents/contract.js';
import {
  addMissingReactBrainWrapper,
  alterBudgetBrainWrapper,
  alterResultBrainWrapper,
  dropSignalBrainWrapper,
  dropStatusVoteBrainWrapper,
  identityBrainWrapper,
  mutateContextBrainWrapper,
  referenceBrainWrapper,
  runBrainConformance,
  type BrainScenario,
  type BrainWrapper,
  type FindingKind,
} from '../helpers/brain-conformance.js';
import {
  createScriptedBrain,
  distinctiveContext,
  scriptedBrainFactory,
  type BrainResults,
} from '../helpers/scripted-brain.js';

// Literal names are taken from the Brain contract in build/05 section 3 and the design.
const ALL_NINE_SORTED = [
  'accuse',
  'blackoutSignal',
  'challenge',
  'choose',
  'grant',
  'react',
  'speak',
  'statusVote',
  'vote',
];
const OPTIONAL_SORTED = ['challenge', 'grant', 'react', 'statusVote'];

const IDENTITY = {
  seat: 3,
  codename: 'Cedar',
  role: 'guardian' as const,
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
};
const TABLE = {
  playerCount: 6,
  aiCount: 2,
  humanCount: 4,
  infiltratorSide: 'ai' as const,
  hasGuardian: true,
  hasExaminer: false,
};
const CONFIG = {
  infiltratorSide: 'ai' as const,
  humanCount: 4,
  aiCount: 2,
  turnSeconds: 30,
  discussionRounds: 1,
  accuseSeconds: 25,
  voteSeconds: 30,
  blackoutRoundSeconds: 15,
  blackoutRounds: 2,
  maxMessageChars: 240,
  enableGuardian: true,
  enableExaminer: true,
  startWithDay: true,
  statusReports: false,
  icebreaker: true,
  challenges: true,
  challengeSeconds: 30,
  aiModels: [],
};

describe('CON-BRAIN-06a: scripted Brain records calls and scripts outcomes', () => {
  it('CON-BRAIN-06a: records each call in order with its context, budget, and signal', async () => {
    const { brain, calls } = createScriptedBrain();
    const first = new AbortController();
    const second = new AbortController();
    const speakCtx = distinctiveContext('speak', first.signal);
    const voteCtx = distinctiveContext('vote', second.signal);

    await brain.speak(speakCtx, 100);
    await brain.vote(voteCtx, 200);

    expect(calls.map((call) => call.method)).toEqual(['speak', 'vote']);
    expect(calls[0]?.ctx).toBe(speakCtx);
    expect(calls[0]?.budgetMs).toBe(100);
    expect(calls[0]?.signal).toBe(first.signal);
    expect(calls[1]?.ctx).toBe(voteCtx);
    expect(calls[1]?.budgetMs).toBe(200);
    expect(calls[1]?.signal).toBe(second.signal);
  });

  it('CON-BRAIN-06a: a call with a different signal is recorded with that signal, not the earlier one', async () => {
    const { brain, calls } = createScriptedBrain();
    const first = new AbortController();
    await brain.speak(distinctiveContext('speak', first.signal), 10);
    await brain.speak(distinctiveContext('speak'), 10);
    expect(calls[1]?.signal).not.toBe(first.signal);
    expect(calls[1]?.signal.aborted).toBe(false);
  });

  it('CON-BRAIN-06a: a scripted rejection rejects with the scripted error and is still recorded', async () => {
    const error = new Error('scripted failure');
    const { brain, calls } = createScriptedBrain({ behaviors: { speak: { reject: error } } });
    await expect(brain.speak(distinctiveContext('speak'), 50)).rejects.toBe(error);
    expect(calls.map((call) => call.method)).toEqual(['speak']);
  });

  it('CON-BRAIN-06a: a method without a rejection script resolves with its scripted result', async () => {
    const { brain } = createScriptedBrain({ behaviors: { speak: { reject: new Error('x') } } });
    await expect(brain.vote(distinctiveContext('vote'), 50)).resolves.toBe('Ash');
  });

  it('CON-BRAIN-06a: default results match the scripted literals for all nine methods', async () => {
    const { brain } = createScriptedBrain();
    expect(await brain.speak(distinctiveContext('speak'), 1)).toEqual({ text: 'hello' });
    expect(await brain.accuse(distinctiveContext('accuse'), 1)).toEqual(['Ash']);
    expect(await brain.vote(distinctiveContext('vote'), 1)).toBe('Ash');
    expect(await brain.statusVote?.(distinctiveContext('statusVote'), 1)).toBe(true);
    expect(await brain.blackoutSignal(distinctiveContext('blackoutSignal'), 1)).toEqual({ target: 'Ash' });
    expect(await brain.choose(distinctiveContext('choose'), 1)).toBe('Ash');
    expect(await brain.react?.(distinctiveContext('react'), 1)).toEqual({ kind: 'thumbs_up' });
    expect(await brain.challenge?.(distinctiveContext('challenge'), 1)).toBe(true);
    expect(await brain.grant?.(distinctiveContext('grant'), 1)).toEqual({ to: 'Ash' });
  });

  it('CON-BRAIN-06a: a function behavior receives the context and budget and returns its result', async () => {
    const { brain } = createScriptedBrain({
      behaviors: { speak: (ctx, budgetMs) => ({ text: `${ctx.day}:${budgetMs}` }) },
    });
    await expect(brain.speak(distinctiveContext('speak'), 75)).resolves.toEqual({ text: '7:75' });
    await expect(brain.speak(distinctiveContext('speak'), 80)).resolves.toEqual({ text: '7:80' });
  });

  it('CON-BRAIN-06a: the full variant exposes all nine methods and the optional=false variant lacks the four optional ones', () => {
    const full = createScriptedBrain().brain;
    const lean = createScriptedBrain({ optional: false }).brain;
    expect(BRAIN_METHODS).toHaveLength(9);
    expect(Object.keys(full).sort()).toEqual(ALL_NINE_SORTED);
    expect(Object.keys(lean).sort()).toEqual(['accuse', 'blackoutSignal', 'choose', 'speak', 'vote']);
    for (const method of OPTIONAL_BRAIN_METHODS) {
      expect(method in full).toBe(true);
      expect(method in lean).toBe(false);
    }
    expect('statusVote' in lean).toBe(false);
  });

  it('CON-BRAIN-06a: the factory records identity, config, table, and model, and keeps each brain\'s calls separate', async () => {
    const handle = scriptedBrainFactory({ optional: false });
    const brain = handle.factory(IDENTITY, CONFIG, TABLE, 'model-x');
    expect(handle.received).toEqual([{ identity: IDENTITY, config: CONFIG, table: TABLE, model: 'model-x' }]);
    expect('react' in brain).toBe(false);

    const second = handle.factory(IDENTITY, CONFIG, TABLE, null);
    expect(handle.received[1]?.model).toBeNull();
    expect(handle.brains).toHaveLength(2);
    await brain.speak(distinctiveContext('speak'), 5);
    expect(handle.brains[0]?.calls).toHaveLength(1);
    expect(handle.brains[1]?.calls).toEqual([]);
    expect(second).not.toBe(brain);
  });

  it('CON-BRAIN-06a: distinctive contexts carry the caller signal, day 7, and the NONCE-7 marker for every method', () => {
    for (const method of BRAIN_METHODS) {
      const signal = new AbortController().signal;
      const ctx = distinctiveContext(method, signal);
      expect(ctx.signal).toBe(signal);
      expect(ctx.day).toBe(7);
      expect(ctx.transcript).toContain('NONCE-7');
      expect(distinctiveContext(method).signal).not.toBe(signal);
    }
  });
});

describe('CON-BRAIN-06b, CON-BRAIN-07: the reference wrapper passes the conformance suite', () => {
  it('CON-BRAIN-07: the reference wrapper yields no findings with and without optional methods', async () => {
    await expect(runBrainConformance(referenceBrainWrapper)).resolves.toEqual([]);
  });

  it('CON-BRAIN-07: the reference wrapper yields no findings when a subset of methods rejects', async () => {
    const scenario: BrainScenario = {
      name: 'mixed rejections',
      optional: true,
      results: { vote: null, accuse: [], grant: null },
      rejecting: ['speak', 'statusVote', 'grant', 'blackoutSignal'],
    };
    await expect(runBrainConformance(referenceBrainWrapper, [scenario])).resolves.toEqual([]);
  });
});

describe('CON-BRAIN-07: each failing control yields a specific finding', () => {
  it('CON-BRAIN-07: the identity wrapper yields a fallback finding for speak because the rejection propagates', async () => {
    const findings = await runBrainConformance(identityBrainWrapper);
    expect(findings).toContainEqual(expect.objectContaining({ method: 'speak', kind: 'fallback' }));
    expect(findings.find((f) => f.method === 'speak' && f.kind === 'fallback')?.detail).toContain(
      'rejection propagated',
    );
  });

  it('CON-BRAIN-07: a statusVote-dropping wrapper yields a presence finding for statusVote, only where the inner Brain has it', async () => {
    const withOptional = await runBrainConformance(dropStatusVoteBrainWrapper, [
      { name: 'with optional methods', optional: true },
    ]);
    expect(withOptional).toContainEqual(expect.objectContaining({ method: 'statusVote', kind: 'presence' }));

    const withoutOptional = await runBrainConformance(dropStatusVoteBrainWrapper, [
      { name: 'without optional methods', optional: false },
    ]);
    expect(withoutOptional.filter((f) => f.kind === 'presence')).toEqual([]);
  });

  it('CON-BRAIN-07: an optional-method-adding wrapper yields a presence finding for react only when the inner Brain lacks it', async () => {
    const withoutOptional = await runBrainConformance(addMissingReactBrainWrapper, [
      { name: 'without optional methods', optional: false },
    ]);
    expect(withoutOptional).toContainEqual(expect.objectContaining({ method: 'react', kind: 'presence' }));
    expect(withoutOptional.find((f) => f.kind === 'presence')?.detail).toContain('without optional methods');

    const withOptional = await runBrainConformance(addMissingReactBrainWrapper, [
      { name: 'with optional methods', optional: true },
    ]);
    expect(withOptional.filter((f) => f.kind === 'presence')).toEqual([]);
  });

  it('CON-BRAIN-07: a signal-dropping wrapper yields signal findings for the methods it forwards', async () => {
    const findings = await runBrainConformance(dropSignalBrainWrapper);
    expect(findings).toContainEqual(expect.objectContaining({ method: 'speak', kind: 'signal' }));
    expect(findings).toContainEqual(expect.objectContaining({ method: 'statusVote', kind: 'signal' }));
  });

  it('CON-BRAIN-07: a budget-altering wrapper yields a budget finding with the forwarded value 1235', async () => {
    const findings = await runBrainConformance(alterBudgetBrainWrapper, [
      { name: 'with optional methods', optional: true },
    ]);
    const budget = findings.find((f) => f.kind === 'budget');
    expect(budget).toEqual(expect.objectContaining({ method: 'speak' }));
    expect(budget?.detail).toContain('forwarded budget 1235, expected 1234');
  });

  it('CON-BRAIN-07: a context-mutating wrapper yields a context finding', async () => {
    const findings = await runBrainConformance(mutateContextBrainWrapper, [
      { name: 'with optional methods', optional: true },
    ]);
    expect(findings).toContainEqual(expect.objectContaining({ method: 'speak', kind: 'context' }));
  });

  it('CON-BRAIN-07: a result-altering wrapper yields a result finding', async () => {
    const findings = await runBrainConformance(alterResultBrainWrapper, [
      { name: 'with optional methods', optional: true },
    ]);
    expect(findings).toContainEqual(expect.objectContaining({ method: 'vote', kind: 'result' }));
  });
});

// Feature: 01-contracts, Property 20: Conformance suites separate compliant from defective wrappers
describe('CON-BRAIN-06, CON-BRAIN-07: Property 20 for Brains', () => {
  const RUNS = 100;
  const SEED = 20260612;
  const NAMES = ['Ash', 'Birch', 'Cedar', 'Dune'];
  const nameOrNull = fc.option(fc.constantFrom(...NAMES), { nil: null });

  const arbResults: fc.Arbitrary<Partial<BrainResults>> = fc.record({
    speak: fc.record({ text: fc.option(fc.string({ maxLength: 12 }), { nil: null }) }),
    accuse: fc.array(fc.constantFrom(...NAMES), { maxLength: 3 }),
    vote: nameOrNull,
    statusVote: fc.boolean(),
    blackoutSignal: fc.record({ target: nameOrNull }),
    choose: nameOrNull,
    react: fc.option(
      fc.record({ kind: fc.constantFrom('thumbs_up' as const, 'thumbs_down' as const) }),
      { nil: null },
    ),
    challenge: fc.boolean(),
    grant: fc.option(fc.record({ to: nameOrNull }), { nil: null }),
  });

  const arbScenario: fc.Arbitrary<BrainScenario> = fc.record({
    name: fc.constant('generated'),
    optional: fc.boolean(),
    results: arbResults,
    rejecting: fc.subarray([...BRAIN_METHODS]),
  });

  interface Control {
    name: string;
    wrapper: BrainWrapper;
    kind: FindingKind;
    method?: BrainMethod;
    applies: (scenario: BrainScenario) => boolean;
  }

  const CONTROLS: readonly Control[] = [
    { name: 'identity', wrapper: identityBrainWrapper, kind: 'fallback', applies: () => true },
    {
      name: 'drop statusVote',
      wrapper: dropStatusVoteBrainWrapper,
      kind: 'presence',
      method: 'statusVote',
      applies: (s) => s.optional,
    },
    {
      name: 'add react',
      wrapper: addMissingReactBrainWrapper,
      kind: 'presence',
      method: 'react',
      applies: (s) => !s.optional,
    },
    { name: 'drop signal', wrapper: dropSignalBrainWrapper, kind: 'signal', applies: () => true },
    { name: 'alter budget', wrapper: alterBudgetBrainWrapper, kind: 'budget', applies: () => true },
    { name: 'mutate context', wrapper: mutateContextBrainWrapper, kind: 'context', applies: () => true },
    { name: 'alter result', wrapper: alterResultBrainWrapper, kind: 'result', applies: () => true },
  ];

  it('CON-BRAIN-06, CON-BRAIN-07: the reference wrapper has no findings and each applicable failing control has one, for generated scenarios', async () => {
    await fc.assert(
      fc.asyncProperty(arbScenario, async (scenario) => {
        const reference = await runBrainConformance(referenceBrainWrapper, [scenario]);
        expect(reference, 'reference wrapper').toEqual([]);

        for (const control of CONTROLS) {
          if (!control.applies(scenario)) {
            continue;
          }
          const findings = await runBrainConformance(control.wrapper, [scenario]);
          const matched = findings.some(
            (f) => f.kind === control.kind && (control.method === undefined || f.method === control.method),
          );
          expect(matched, `${control.name} control, optional=${scenario.optional}`).toBe(true);
        }
      }),
      { numRuns: RUNS, seed: SEED },
    );
  });

  it('CON-BRAIN-07: the optional-method names used by the property match the contract', () => {
    expect(OPTIONAL_SORTED).toEqual([...OPTIONAL_BRAIN_METHODS].sort());
  });
});
