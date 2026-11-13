// Conformance of the production capacity wrappers (withBrainCapacity, withModeratorCapacity),
// not the 01-contracts reference wrappers: P-01 of the 02-rules-engine record (Q-01).

import { describe, expect, it } from 'vitest';
import { createBrainFactory } from '../../src/server/agents/brain.js';
import { BRAIN_FALLBACKS, BRAIN_METHODS, SCREENING_REASONS, type Brain } from '../../src/server/agents/contract.js';
import { Slots, withBrainCapacity, withModeratorCapacity } from '../../src/server/capacity.js';
import { loadLlmSettings } from '../../src/server/config.js';
import { createModerator } from '../../src/server/moderator.js';
import { mulberry32 } from '../../src/shared/random.js';
import { runBrainConformance, type BrainWrapper } from '../helpers/brain-conformance.js';
import { createFakeClock, settle } from '../helpers/fake-clock.js';
import { baseContext, chatCompletion, fakeFetch, gameConfig, seatIdentity, tableInfo } from '../helpers/fake-llm.js';
import { runModeratorConformance, type ModeratorWrapper } from '../helpers/scripted-moderator.js';

const productionBrainWrapper: BrainWrapper = (factory) => withBrainCapacity(factory, new Slots(32), createFakeClock(0));
const productionModeratorWrapper: ModeratorWrapper = (moderator) =>
  withModeratorCapacity(moderator, new Slots(32), createFakeClock(0));

describe('production Brain wrapper conformance (runBrainConformance)', () => {
  it('passes with and without the optional methods, including statusVote', async () => {
    expect(await runBrainConformance(productionBrainWrapper)).toEqual([]);
  });

  it('passes when any subset of methods rejects', async () => {
    const findings = await runBrainConformance(productionBrainWrapper, [
      { name: 'mixed rejections', optional: true, rejecting: ['speak', 'statusVote', 'grant', 'blackoutSignal', 'react'] },
      { name: 'rejections without optional methods', optional: false, rejecting: ['accuse', 'vote', 'choose'] },
    ]);
    expect(findings).toEqual([]);
  });
});

describe('production Moderator wrapper conformance (runModeratorConformance)', () => {
  it('passes every scenario: allow, block, delay, reject, hang until abort and invalid verdicts', async () => {
    expect(await runModeratorConformance(productionModeratorWrapper)).toEqual([]);
  });
});

/** The wrapped factory around the real StructuredBrain over a fake provider. */
function wrappedLiveBrain(slots: Slots, clock = createFakeClock(0), script: Parameters<typeof fakeFetch>[0] = () => null) {
  const net = fakeFetch(script);
  const settings = loadLlmSettings({ XAI_API_KEY: 'k' });
  const live = createBrainFactory(settings, mulberry32(3), undefined, { clock, fetch: net.fetch });
  const brain = withBrainCapacity(live, slots, clock)(seatIdentity('Cedar', 'infiltrator', 2), gameConfig(), tableInfo(), null);
  return { brain, net, clock };
}

const ctxFor = (signal: AbortSignal, extra: Record<string, unknown> = {}) => baseContext(signal, extra);

/** One valid call per method, built from a base context, with the provider answer that makes it succeed. */
function calls(brain: Brain, signal: AbortSignal) {
  const base = ctxFor(signal, { allies: ['Flint'] });
  const speak = { ...base, round: 1, totalRounds: 1, maxChars: 240, defending: true };
  return {
    speak: () => brain.speak(speak as never, 5_000),
    accuse: () => brain.accuse({ ...base, candidates: ['Ash', 'Birch'] }, 5_000),
    vote: () => brain.vote({ ...base, candidates: ['Ash', 'Cedar'] }, 5_000),
    statusVote: () => brain.statusVote?.({ ...base, day: 2, reportsRemaining: 2, required: 4 }, 5_000) as Promise<boolean>,
    blackoutSignal: () =>
      brain.blackoutSignal(
        { ...base, blackout: 1, round: 1, totalRounds: 3, candidates: ['Ash', 'Birch'], signals: [], mastermind: 'Flint', deciding: false },
        5_000,
      ),
    choose: () => brain.choose({ ...base, blackout: 1, purpose: 'protect', candidates: ['Ash', 'Cedar'] }, 5_000),
    react: () =>
      brain.react?.({ ...base, phase: 'day_discussion', speaker: 'Ash', message: 'cedar is quiet' }, 5_000) as Promise<unknown>,
    challenge: () => brain.challenge?.({ ...base, speaker: 'Ash', message: 'cedar is quiet', seconds: 6 }, 5_000) as Promise<boolean>,
    grant: () => brain.grant?.({ ...base, message: 'cedar is quiet', hands: ['Cedar', 'Dune'] }, 5_000) as Promise<unknown>,
  } satisfies Record<(typeof BRAIN_METHODS)[number], () => Promise<unknown>>;
}

const ANSWERS: Record<string, Record<string, unknown>> = {
  speak_turn: { notes: 'n', message: 'ash is quiet' },
  accusations: { notes: 'n', accuse: ['Ash'] },
  vote: { notes: 'n', vote: 'Ash' },
  status_vote: { notes: 'n', raise: true },
  day_reaction: { notes: 'n', action: 'thumbs_up' },
  challenge_request: { notes: 'n', action: 'challenge' },
  challenge_grant: { notes: 'n', give_floor_to: 'Dune' },
};
const schemaName = (request: { body: Record<string, unknown> }): string =>
  (request.body.response_format as { json_schema: { name: string } }).json_schema.name;
const answerFor = (request: { body: Record<string, unknown> }) => {
  const name = schemaName(request);
  if (name === 'blackout_target') {
    return { notes: 'n', target: 'Ash' };
  }
  return ANSWERS[name] ?? {};
};
const EXPECTED: Record<(typeof BRAIN_METHODS)[number], unknown> = {
  speak: { text: 'ash is quiet' },
  accuse: ['Ash'],
  vote: 'Ash',
  statusVote: true,
  blackoutSignal: { target: 'Ash' },
  choose: 'Ash',
  react: { kind: 'thumbs_up' },
  challenge: true,
  grant: { to: 'Dune' },
};

describe('the live Brain through the production wrapper, all nine methods', () => {
  it.each(BRAIN_METHODS)('%s: forwards, uses a slot, and returns the validated decision', async (method) => {
    const slots = new Slots(32);
    const { brain, net } = wrappedLiveBrain(slots, createFakeClock(0), (request) => answerFor(request));
    const result = await calls(brain, new AbortController().signal)[method]();
    expect(result).toEqual(EXPECTED[method]);
    expect(net.requests).toHaveLength(1);
    expect(slots.inUse()).toBe(0);
  });

  it.each(BRAIN_METHODS)('%s: at capacity it returns its fallback at once and calls no provider', async (method) => {
    const slots = new Slots(1);
    const hold = slots.acquire();
    const { brain, net } = wrappedLiveBrain(slots, createFakeClock(0), (request) => answerFor(request));
    expect(await calls(brain, new AbortController().signal)[method]()).toEqual(BRAIN_FALLBACKS[method]);
    expect(net.requests).toEqual([]);
    expect(slots.inUse()).toBe(1);
    hold?.();
  });

  it.each(BRAIN_METHODS)('%s: cancellation frees the slot at once and a late answer is ignored', async (method) => {
    const slots = new Slots(1);
    let release: (() => void) | undefined;
    const clock = createFakeClock(0);
    const { brain, net } = wrappedLiveBrain(
      slots,
      clock,
      (request) =>
        new Promise((resolve) => {
          release = () => {
            resolve(chatCompletion(answerFor(request)));
          };
        }),
    );
    const controller = new AbortController();
    const call = calls(brain, controller.signal)[method]();
    await settle();
    expect(slots.inUse()).toBe(1);
    controller.abort();
    expect(await call).toEqual(BRAIN_FALLBACKS[method]);
    expect(slots.inUse()).toBe(0);
    // The provider answers after cancellation: nothing is published and no slot is freed twice.
    const other = slots.acquire();
    release?.();
    await settle();
    expect(slots.inUse()).toBe(1);
    other?.();
    expect(net.requests[0]?.signal?.aborted).toBe(true);
    expect(clock.pendingCount()).toBe(0);
  });

  it.each(BRAIN_METHODS)('%s: a provider that never answers falls back at the budget and frees its slot', async (method) => {
    const slots = new Slots(1);
    const clock = createFakeClock(0);
    const { brain } = wrappedLiveBrain(slots, clock);
    const call = calls(brain, new AbortController().signal)[method]();
    await settle();
    await clock.advance(5_000);
    expect(await call).toEqual(BRAIN_FALLBACKS[method]);
    expect(slots.inUse()).toBe(0);
    expect(clock.pendingCount()).toBe(0);
  });

  it('AI form the status-vote majority through the wrapper: four live seats all raise a hand', async () => {
    const slots = new Slots(32);
    const clock = createFakeClock(0);
    const net = fakeFetch((request) => answerFor(request));
    const settings = loadLlmSettings({ XAI_API_KEY: 'k' });
    const factory = withBrainCapacity(
      createBrainFactory(settings, mulberry32(3), undefined, { clock, fetch: net.fetch }),
      slots,
      clock,
    );
    const seats = Array.from({ length: 4 }, (_, seat) => factory(seatIdentity(`AI${seat}`, 'hunter', seat), gameConfig(), tableInfo({ infiltratorSide: 'humans' }), null));
    expect(seats.every((brain) => typeof brain.statusVote === 'function')).toBe(true);
    const base = ctxFor(new AbortController().signal, { day: 2 });
    const hands = await Promise.all(seats.map((brain) => brain.statusVote?.({ ...base, reportsRemaining: 2, required: 3 }, 5_000)));
    expect(hands).toEqual([true, true, true, true]);
    expect(hands.filter((hand) => hand === true).length).toBeGreaterThanOrEqual(3);
    expect(slots.inUse()).toBe(0);
  });
});

describe('the live Narrator through the production wrapper', () => {
  const input = (signal: AbortSignal) => ({ message: 'ash is quiet', speaker: 'Birch', living: ['Ash', 'Birch'], signal });
  const live = (script: Parameters<typeof fakeFetch>[0], slots: Slots, clock = createFakeClock(0)) => {
    const net = fakeFetch(script);
    const moderator = createModerator(loadLlmSettings({ XAI_API_KEY: 'k' }), { clock, fetch: net.fetch });
    return { moderator: withModeratorCapacity(moderator, slots, clock), net, clock };
  };

  it('allows, blocks with the reason, and strikes a malformed verdict as unverified', async () => {
    const replies = [{ allowed: true, reason: '' }, { allowed: false, reason: 'Do not quiz people.' }, { allowed: 'yes' }, { allowed: false, reason: '' }];
    const slots = new Slots(32);
    const { moderator } = live((_request, index) => replies[index] ?? {}, slots);
    const signal = new AbortController().signal;
    expect(await moderator.screen(input(signal), 5_000)).toEqual({ allowed: true });
    expect(await moderator.screen(input(signal), 5_000)).toEqual({ allowed: false, reason: 'Do not quiz people.' });
    expect(await moderator.screen(input(signal), 5_000)).toEqual({ allowed: false, reason: SCREENING_REASONS.unverified });
    expect(await moderator.screen(input(signal), 5_000)).toEqual({ allowed: false, reason: SCREENING_REASONS.emptyReason });
    expect(slots.inUse()).toBe(0);
  });

  it('reports busy at capacity, and unverified on timeout, cancellation and provider failure', async () => {
    const full = new Slots(1);
    full.acquire();
    const busy = live(() => ({ allowed: true, reason: '' }), full);
    expect(await busy.moderator.screen(input(new AbortController().signal), 5_000)).toEqual({ allowed: false, reason: SCREENING_REASONS.busy });
    expect(busy.net.requests).toEqual([]);

    const slots = new Slots(1);
    const slow = live(() => null, slots);
    const timed = slow.moderator.screen(input(new AbortController().signal), 3_000);
    await settle();
    await slow.clock.advance(3_000);
    expect(await timed).toEqual({ allowed: false, reason: SCREENING_REASONS.unverified });
    expect(slots.inUse()).toBe(0);

    const controller = new AbortController();
    const cancelled = slow.moderator.screen(input(controller.signal), 30_000);
    await settle();
    controller.abort();
    expect(await cancelled).toEqual({ allowed: false, reason: SCREENING_REASONS.unverified });
    expect(slots.inUse()).toBe(0);

    const failing = live(() => new Error('down'), new Slots(1));
    expect(await failing.moderator.screen(input(new AbortController().signal), 5_000)).toEqual({
      allowed: false,
      reason: SCREENING_REASONS.unverified,
    });
  });
});
