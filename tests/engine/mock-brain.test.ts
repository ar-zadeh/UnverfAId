// MockBrain tests (02-rules-engine ENG-MOCK-01, ENG-MOCK-02, ENG-MOCK-03, ENG-MOCK-06, ENG-TURN-09).
// Probability gates are hit with a stub rng that returns scripted values, so each side of a gate is
// reached exactly. Expected wording and numbers are literals from build/05 section 14 and the brief.
// Offline: no timers except the fake clock, no Math.random, no network.

import { describe, expect, it } from 'vitest';
import {
  MockBrain,
  createMockBrainFactory,
  neutralPersonaSource,
  neutralPersonas,
} from '../../src/server/agents/mock-brain.js';
import { BRAIN_METHODS } from '../../src/server/agents/contract.js';
import type {
  BaseContext,
  Brain,
  BrainMethod,
  BlackoutSignalContext,
  BrainIdentity,
  CandidatesContext,
  ChallengeContext,
  ChooseContext,
  GrantContext,
  ReactContext,
  SpeakContext,
  StatusVoteContext,
  TableInfo,
} from '../../src/server/agents/contract.js';
import { DEFAULT_CONFIG } from '../../src/shared/protocol.js';
import { mulberry32 } from '../../src/shared/random.js';
import { createFakeClock, settle } from '../helpers/fake-clock.js';

type Identity = { codename: string; role: 'infiltrator' | 'hunter' | 'guardian' | 'examiner' };

/** Time budget passed to every Brain call. The mock ignores it, so any positive value works. */
const BUDGET_MS = 1000;

const CEDAR_HUNTER: Identity = { codename: 'Cedar', role: 'hunter' };
const CEDAR_INFILTRATOR: Identity = { codename: 'Cedar', role: 'infiltrator' };

/** Draws from `values` in order. Running out of values is an error, so extra draws fail the test. */
function scriptedRng(values: readonly number[]): () => number {
  let index = 0;
  return () => {
    const value = values[index];
    if (value === undefined) {
      throw new Error(`stub rng ran out after ${index} draws`);
    }
    index += 1;
    return value;
  };
}

function brainWith(values: readonly number[], identity: Identity = CEDAR_HUNTER, challenges = true): MockBrain {
  return new MockBrain(scriptedRng(values), { identity, challenges });
}

function base(over: { day?: number; living?: string[]; allies?: string[] } = {}): BaseContext {
  return {
    transcript: '',
    living: over.living ?? ['Cedar', 'Ash', 'Birch', 'Dune'],
    allies: over.allies ?? [],
    day: over.day ?? 2,
    signal: new AbortController().signal,
  };
}

// ---------------------------------------------------------------------------
// ENG-MOCK-03: statusVote and vote gates
// ---------------------------------------------------------------------------

describe('ENG-MOCK-03 statusVote', () => {
  const status = (day: number): StatusVoteContext => ({
    ...base({ day }),
    reportsRemaining: 2,
    required: 3,
  });

  it('ENG-MOCK-03: an Infiltrator never raises a hand on Day 1, even with a zero draw', async () => {
    const brain = brainWith([0], CEDAR_INFILTRATOR);
    await expect(brain.statusVote(status(1))).resolves.toBe(false);
  });

  it('ENG-MOCK-03: a Hunter never raises a hand on Day 1, even with a zero draw', async () => {
    const brain = brainWith([0], CEDAR_HUNTER);
    await expect(brain.statusVote(status(1))).resolves.toBe(false);
  });

  it('ENG-MOCK-03: the Day 1 gate is the only block; the same zero draw raises on Day 2', async () => {
    const brain = brainWith([0], CEDAR_INFILTRATOR);
    await expect(brain.statusVote(status(2))).resolves.toBe(true);
  });

  it('ENG-MOCK-03: an Infiltrator raises below 0.35', async () => {
    await expect(brainWith([0.34], CEDAR_INFILTRATOR).statusVote(status(2))).resolves.toBe(true);
  });

  it('ENG-MOCK-03: an Infiltrator does not raise at 0.35', async () => {
    await expect(brainWith([0.35], CEDAR_INFILTRATOR).statusVote(status(2))).resolves.toBe(false);
  });

  it('ENG-MOCK-03: a Hunter raises below 0.65', async () => {
    await expect(brainWith([0.64], CEDAR_HUNTER).statusVote(status(2))).resolves.toBe(true);
  });

  it('ENG-MOCK-03: a Hunter does not raise at 0.65', async () => {
    await expect(brainWith([0.65], CEDAR_HUNTER).statusVote(status(2))).resolves.toBe(false);
  });

  it('ENG-MOCK-03: a Hunter at 0.35 still raises, so the Infiltrator gate is not used for Hunters', async () => {
    await expect(brainWith([0.35], CEDAR_HUNTER).statusVote(status(2))).resolves.toBe(true);
  });
});

describe('ENG-MOCK-03 vote', () => {
  const accused = (candidates: string[], allies: string[] = ['Dune']): CandidatesContext => ({
    ...base({ allies }),
    candidates,
  });

  it('ENG-MOCK-03: abstains when the abstain draw is below 0.1', async () => {
    await expect(brainWith([0.09]).vote(accused(['Ash', 'Birch']))).resolves.toBeNull();
  });

  it('ENG-MOCK-03: votes for a candidate when the abstain draw is 0.1', async () => {
    // Pool is Ash and Birch. 0.99 selects index 1, Birch.
    await expect(brainWith([0.1, 0.99]).vote(accused(['Cedar', 'Dune', 'Ash', 'Birch']))).resolves.toBe('Birch');
  });

  it('ENG-MOCK-03: the same pool with a low pick draw votes for the first eligible name', async () => {
    await expect(brainWith([0.1, 0]).vote(accused(['Cedar', 'Dune', 'Ash', 'Birch']))).resolves.toBe('Ash');
  });

  it('ENG-MOCK-03: never votes for itself or an ally, so a pool of only those abstains', async () => {
    await expect(brainWith([0.5]).vote(accused(['Cedar', 'Dune']))).resolves.toBeNull();
  });

  it('ENG-MOCK-03: a third candidate that is neither itself nor an ally can be voted for', async () => {
    await expect(brainWith([0.5, 0]).vote(accused(['Cedar', 'Dune', 'Ash']))).resolves.toBe('Ash');
  });
});

// ---------------------------------------------------------------------------
// ENG-MOCK-03: blackoutSignal and grant
// ---------------------------------------------------------------------------

describe('ENG-MOCK-03 blackoutSignal', () => {
  const blackout = (signals: BlackoutSignalContext['signals']): BlackoutSignalContext => ({
    ...base({ allies: ['Dune'] }),
    blackout: 1,
    round: 1,
    totalRounds: 3,
    candidates: ['Ash', 'Birch', 'Cedar'],
    signals,
    mastermind: null,
    deciding: false,
  });
  const twoForBirch: BlackoutSignalContext['signals'] = [
    { from: 'Dune', target: 'Birch' },
    { from: 'Ash', target: 'Birch' },
    { from: 'Ash', target: 'Cedar' },
  ];

  it('ENG-MOCK-03: follows the most-suggested target when the follow draw is below 0.8', async () => {
    await expect(brainWith([0.79]).blackoutSignal(blackout(twoForBirch))).resolves.toEqual({ target: 'Birch' });
  });

  it('ENG-MOCK-03: picks at random when the follow draw is 0.8', async () => {
    // Index floor(0.99 * 3) = 2, Cedar.
    await expect(brainWith([0.8, 0.99]).blackoutSignal(blackout(twoForBirch))).resolves.toEqual({ target: 'Cedar' });
  });

  it('ENG-MOCK-03: a tie in suggestions goes to the candidate listed first', async () => {
    const tied: BlackoutSignalContext['signals'] = [
      { from: 'Dune', target: 'Birch' },
      { from: 'Ash', target: 'Ash' },
    ];
    await expect(brainWith([0.1]).blackoutSignal(blackout(tied))).resolves.toEqual({ target: 'Ash' });
  });

  it('ENG-MOCK-03: with no suggestions it picks at random even when following', async () => {
    await expect(brainWith([0.1, 0]).blackoutSignal(blackout([]))).resolves.toEqual({ target: 'Ash' });
  });
});

describe('ENG-MOCK-03 grant', () => {
  const floor = (message: string, hands: string[]): GrantContext => ({
    ...base(),
    message,
    hands,
  });

  it('ENG-MOCK-03: keeps the floor when the keep draw is below 0.2', async () => {
    await expect(brainWith([0.19]).grant(floor('Birch please', ['Ash', 'Birch']))).resolves.toEqual({ to: null });
  });

  it('ENG-MOCK-03: gives the floor away when the keep draw is 0.2', async () => {
    // The message names Birch, so the pool is Birch alone.
    await expect(brainWith([0.2, 0.99]).grant(floor('Birch please', ['Ash', 'Birch']))).resolves.toEqual({ to: 'Birch' });
  });

  it('ENG-MOCK-03: a hand the message names is preferred over other raised hands', async () => {
    await expect(brainWith([0.2, 0.99]).grant(floor('Ash here', ['Ash', 'Birch']))).resolves.toEqual({ to: 'Ash' });
  });

  it('ENG-MOCK-03: with no named hand, any raised hand may get the floor', async () => {
    await expect(brainWith([0.2, 0.99]).grant(floor('no names', ['Ash', 'Birch']))).resolves.toEqual({ to: 'Birch' });
  });

  it('ENG-MOCK-03: with no raised hands and a give draw there is no answer', async () => {
    await expect(brainWith([0.2]).grant(floor('anyone', []))).resolves.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// ENG-MOCK-01: accuse, choose, react, challenge, and speak lines
// ---------------------------------------------------------------------------

describe('ENG-MOCK-01 accuse', () => {
  const accuse = (candidates: string[]): CandidatesContext => ({
    ...base({ allies: ['Dune'] }),
    candidates,
  });

  it('ENG-MOCK-01: accuses each non-ally candidate whose draw is below 0.35, and never an ally', async () => {
    // Pool Ash, Birch. Dune is an ally and draws nothing.
    await expect(brainWith([0.2, 0.9]).accuse(accuse(['Ash', 'Dune', 'Birch']))).resolves.toEqual(['Ash']);
  });

  it('ENG-MOCK-01: with no draw under 0.35, accuses one random candidate at a 0.7 draw', async () => {
    await expect(brainWith([0.36, 0.36, 0.69, 0.99]).accuse(accuse(['Ash', 'Dune', 'Birch']))).resolves.toEqual(['Birch']);
  });

  it('ENG-MOCK-01: with no draw under 0.35 and a 0.7 draw, nobody is accused', async () => {
    await expect(brainWith([0.36, 0.36, 0.7]).accuse(accuse(['Ash', 'Dune', 'Birch']))).resolves.toEqual([]);
  });
});

describe('ENG-MOCK-01 choose', () => {
  const choose = (candidates: string[]): ChooseContext => ({
    ...base(),
    blackout: 1,
    purpose: 'protect',
    candidates,
  });

  it('ENG-MOCK-01: chooses a random candidate', async () => {
    await expect(brainWith([0.99]).choose(choose(['Ash', 'Birch']))).resolves.toBe('Birch');
  });

  it('ENG-MOCK-01: a low draw chooses the first candidate', async () => {
    await expect(brainWith([0]).choose(choose(['Ash', 'Birch']))).resolves.toBe('Ash');
  });

  it('ENG-MOCK-01: no candidates means no choice', async () => {
    await expect(brainWith([]).choose(choose([]))).resolves.toBeNull();
  });
});

describe('ENG-MOCK-01 react', () => {
  const react = (message: string, allies: string[] = ['Dune']): ReactContext => ({
    ...base({ allies }),
    phase: 'day_discussion',
    speaker: 'Ash',
    message,
  });

  it('ENG-MOCK-01: gives no gesture when the none draw is below 0.65', async () => {
    await expect(brainWith([0.64]).react(react('nothing here'))).resolves.toBeNull();
  });

  it('ENG-MOCK-01: a thumbs up when the message names nobody and the kind draw is below 0.5', async () => {
    await expect(brainWith([0.65, 0.49]).react(react('nothing here'))).resolves.toEqual({ kind: 'thumbs_up' });
  });

  it('ENG-MOCK-01: a thumbs down when the message names nobody and the kind draw is 0.5', async () => {
    await expect(brainWith([0.65, 0.5]).react(react('nothing here'))).resolves.toEqual({ kind: 'thumbs_down' });
  });

  it('ENG-MOCK-01: a message naming this seat gets a thumbs down without a kind draw', async () => {
    await expect(brainWith([0.65]).react(react('Cedar is hiding'))).resolves.toEqual({ kind: 'thumbs_down' });
  });

  it('ENG-MOCK-01: a message naming an ally gets a thumbs down without a kind draw', async () => {
    await expect(brainWith([0.65]).react(react('Dune did it'))).resolves.toEqual({ kind: 'thumbs_down' });
  });

  it('ENG-MOCK-01: a longer word that only contains a name is not a mention', async () => {
    await expect(brainWith([0.65, 0.49]).react(react('Cedars are nice'))).resolves.toEqual({ kind: 'thumbs_up' });
  });
});

describe('ENG-MOCK-01 challenge', () => {
  const challenge = (): ChallengeContext => ({
    ...base(),
    speaker: 'Ash',
    message: 'Clarify',
    seconds: 6,
  });

  it('ENG-MOCK-01: challenges when enabled and the draw is below 0.6', async () => {
    await expect(brainWith([0.59], CEDAR_HUNTER, true).challenge(challenge())).resolves.toBe(true);
  });

  it('ENG-MOCK-01: does not challenge when enabled and the draw is 0.6', async () => {
    await expect(brainWith([0.6], CEDAR_HUNTER, true).challenge(challenge())).resolves.toBe(false);
  });

  it('ENG-MOCK-01: never challenges when challenges are disabled, even with a zero draw', async () => {
    await expect(brainWith([0], CEDAR_HUNTER, false).challenge(challenge())).resolves.toBe(false);
  });
});

describe('ENG-MOCK-01 speak lines', () => {
  const speak = (over: Partial<SpeakContext> = {}): SpeakContext => ({
    ...base({ living: ['Cedar', 'Ash', 'Birch'] }),
    round: 1,
    totalRounds: 3,
    maxChars: 240,
    ...over,
  });

  it('ENG-MOCK-01: a silence draw below 0.1 says nothing on an ordinary turn', async () => {
    await expect(brainWith([0.09]).speak(speak())).resolves.toEqual({ text: null });
  });

  it('ENG-MOCK-01: a silence draw of 0.1 speaks, and the names come from the living others', async () => {
    // Others are Ash and Birch. Line 0 is "{a} has been way too quiet".
    await expect(brainWith([0.1, 0, 0.5, 0]).speak(speak())).resolves.toEqual({ text: 'Ash has been way too quiet' });
  });

  it('ENG-MOCK-01: a defence skips the silence gate, so the zero draw is spent on the names', async () => {
    // Without the gate, the first 0 would be a silence draw. Here it picks Ash, then 0.5 picks Birch,
    // then 0 picks trial line 0.
    await expect(brainWith([0, 0.5, 0]).speak(speak({ defending: true }))).resolves.toEqual({
      text: 'wait what? it wasnt me. look at Ash instead',
    });
  });

  it('ENG-MOCK-01: the same zero draw is silence when not defending', async () => {
    await expect(brainWith([0]).speak(speak({ defending: false }))).resolves.toEqual({ text: null });
  });

  it('ENG-MOCK-01: a challenge answer names the challenger target, with no silence gate', async () => {
    const ctx = speak({ challenge: { to: 'Ash', message: 'Explain yourself' } });
    await expect(brainWith([0]).speak(ctx)).resolves.toEqual({
      text: 'no thats not what happened. Ash is twisting it',
    });
  });

  it('ENG-MOCK-01: an Infiltrator answers an ice breaker as an AI passing as a human', async () => {
    const ctx = speak({ icebreaker: 'Name a dish you hate' });
    await expect(brainWith([0], CEDAR_INFILTRATOR).speak(ctx)).resolves.toEqual({
      text: 'i work in a warehouse. mostly scanning boxes and pretending the radio is good',
    });
  });

  it('ENG-MOCK-01: a Hunter answers an ice breaker as a genuine AI', async () => {
    const ctx = speak({ icebreaker: 'Name a dish you hate' });
    await expect(brainWith([0], CEDAR_HUNTER).speak(ctx)).resolves.toEqual({
      text: 'write a poem about your feelings. every single time',
    });
  });

  it('ENG-MOCK-01: no living others means no ordinary line', async () => {
    const ctx = speak({ living: ['Cedar'] });
    await expect(brainWith([0.5]).speak(ctx)).resolves.toEqual({ text: null });
  });
});

// Every verbatim line of build/05 section 14, with a = Ash and b = Birch. Draw k selects line k
// through (k + 0.5) / length. Expected text is typed from the brief, not produced by the code.

const CHALLENGE_EXPECTED = [
  'no thats not what happened. Ash is twisting it',
  'hold on Ash. i said the opposite of that',
  'thats rich coming from Ash. look at your own votes',
  'Ash has been pushing this on me all day and still has no reason',
];

const DISGUISE_EXPECTED = [
  'i work in a warehouse. mostly scanning boxes and pretending the radio is good',
  'my mums lasagna. nothing fancy but nobody makes it the same',
  'i teach maths to teenagers. its loud and i love it most days',
  'pizza from the place near my flat. greasy but its tradition at this point',
  'honestly nothing exciting. work then gym then falling asleep on the sofa',
];

const GENUINE_EXPECTED = [
  'write a poem about your feelings. every single time',
  'anything with a spreadsheet. tidy columns are the best part of my day',
  'someone pasting a 40 page pdf and asking for it in one word',
  'debugging. finding the one missing bracket feels great',
  'being asked to be funny on command. no pressure right',
];

const OTHER_EXPECTED = [
  'Ash has been way too quiet',
  'i dont trust Ash, that vote was weird',
  'why is everyone looking at me lol',
  'Ash and Birch keep agreeing with each other. suspicious',
  'no idea yet. anyone got a read?',
  'im with Ash on this one',
  'wait why did Ash vote for Birch',
  'gut says Ash',
  'can we not bandwagon please',
  'not me, obviously. look at Ash instead',
  'Ash is deflecting hard',
  'honestly Birch makes sense to me',
];

const TRIAL_EXPECTED = [
  'wait what? it wasnt me. look at Ash instead',
  'seriously? i barely said anything. Ash is the one pushing this',
  'ok this is a mistake, i voted the same way as Birch all day',
  'go ahead but youre wasting a day on me. Ash is way more sus',
  'idk what i did lol. im one of u',
];

/** The draw that selects index k of a list of `length` items. */
function drawFor(k: number, length: number): number {
  return (k + 0.5) / length;
}

describe('ENG-MOCK-01 verbatim line lists', () => {
  const speakCtx = (over: Partial<SpeakContext> = {}): SpeakContext => ({
    ...base({ living: ['Cedar', 'Ash', 'Birch'] }),
    round: 1,
    totalRounds: 3,
    maxChars: 240,
    ...over,
  });

  it.each(CHALLENGE_EXPECTED.map((text, k) => [k, text] as const))(
    'ENG-MOCK-01: challenge answer %i is verbatim',
    async (k, text) => {
      const ctx = speakCtx({ challenge: { to: 'Ash', message: 'Explain yourself' } });
      await expect(brainWith([drawFor(k, 4)]).speak(ctx)).resolves.toEqual({ text });
    },
  );

  it.each(DISGUISE_EXPECTED.map((text, k) => [k, text] as const))(
    'ENG-MOCK-01: Infiltrator ice breaker answer %i is verbatim',
    async (k, text) => {
      const ctx = speakCtx({ icebreaker: 'Name a dish you hate' });
      await expect(brainWith([drawFor(k, 5)], CEDAR_INFILTRATOR).speak(ctx)).resolves.toEqual({ text });
    },
  );

  it.each(GENUINE_EXPECTED.map((text, k) => [k, text] as const))(
    'ENG-MOCK-01: genuine AI ice breaker answer %i is verbatim',
    async (k, text) => {
      const ctx = speakCtx({ icebreaker: 'Name a dish you hate' });
      await expect(brainWith([drawFor(k, 5)], CEDAR_HUNTER).speak(ctx)).resolves.toEqual({ text });
    },
  );

  it.each(OTHER_EXPECTED.map((text, k) => [k, text] as const))(
    'ENG-MOCK-01: ordinary line %i is verbatim with the names filled in',
    async (k, text) => {
      // Silence gate 0.5 passes. Names: Ash (draw 0), then Birch from the rest (draw 0.5).
      await expect(brainWith([0.5, 0, 0.5, drawFor(k, 12)]).speak(speakCtx())).resolves.toEqual({ text });
    },
  );

  it.each(TRIAL_EXPECTED.map((text, k) => [k, text] as const))(
    'ENG-MOCK-01: defence line %i is verbatim with the names filled in',
    async (k, text) => {
      await expect(brainWith([0, 0.5, drawFor(k, 5)]).speak(speakCtx({ defending: true }))).resolves.toEqual({ text });
    },
  );

  it('ENG-MOCK-01: the expected lists have the brief counts (4, 5, 5, 12, 5)', () => {
    expect([
      CHALLENGE_EXPECTED.length,
      DISGUISE_EXPECTED.length,
      GENUINE_EXPECTED.length,
      OTHER_EXPECTED.length,
      TRIAL_EXPECTED.length,
    ]).toEqual([4, 5, 5, 12, 5]);
  });
});

// ---------------------------------------------------------------------------
// ENG-MOCK-02: determinism per seed
// ---------------------------------------------------------------------------

/** A fixed sequence of contexts covering every method, run against one MockBrain. */
async function decisionsFor(seed: number): Promise<unknown[]> {
  const brain = new MockBrain(mulberry32(seed), { identity: CEDAR_HUNTER, challenges: true });
  const living = ['Cedar', 'Ash', 'Birch', 'Dune', 'Ember'];
  const accused: CandidatesContext = { ...base({ living, allies: ['Dune'] }), candidates: ['Ash', 'Birch', 'Ember'] };
  const results: unknown[] = [];
  for (let round = 0; round < 5; round += 1) {
    results.push(await brain.speak({ ...base({ living }), round: 1, totalRounds: 3, maxChars: 240 }));
    results.push(await brain.speak({ ...base({ living }), round: 1, totalRounds: 3, maxChars: 240, defending: true }));
    results.push(await brain.accuse(accused));
    results.push(await brain.vote(accused));
    results.push(
      await brain.statusVote({ ...base({ living, day: 3 }), reportsRemaining: 2, required: 3 }),
    );
    results.push(
      await brain.blackoutSignal({
        ...base({ living, allies: ['Dune'] }),
        blackout: 1,
        round: 1,
        totalRounds: 3,
        candidates: ['Ash', 'Birch', 'Ember'],
        signals: [{ from: 'Dune', target: 'Birch' }],
        mastermind: null,
        deciding: false,
      }),
    );
    results.push(
      await brain.choose({ ...base({ living }), blackout: 1, purpose: 'examine', candidates: ['Ash', 'Birch'] }),
    );
    results.push(
      await brain.react({ ...base({ living }), phase: 'day_discussion', speaker: 'Ash', message: 'Dune is hiding' }),
    );
    results.push(await brain.challenge({ ...base({ living }), speaker: 'Ash', message: 'Clarify', seconds: 6 }));
    results.push(await brain.grant({ ...base({ living }), message: 'floor please', hands: ['Ash', 'Birch'] }));
  }
  return results;
}

describe('ENG-MOCK-02 determinism', () => {
  it('ENG-MOCK-02: the same seed and the same contexts give the same decisions', async () => {
    expect(await decisionsFor(42)).toEqual(await decisionsFor(42));
  });

  it('ENG-MOCK-02: a different seed gives different decisions for the same contexts', async () => {
    expect(await decisionsFor(43)).not.toEqual(await decisionsFor(42));
  });

  it('ENG-MOCK-02: a factory built from the same root seed gives each seat the same decisions', async () => {
    const table: TableInfo = {
      playerCount: 5,
      aiCount: 2,
      humanCount: 3,
      infiltratorSide: 'ai',
      hasGuardian: false,
      hasExaminer: false,
    };
    const seatA: BrainIdentity = { seat: 0, codename: 'Ash', role: 'hunter', persona: neutralPersonas(1)[0] };
    const seatB: BrainIdentity = { seat: 1, codename: 'Birch', role: 'infiltrator', persona: neutralPersonas(1)[0] };
    const candidates: CandidatesContext = { ...base({ living: ['Ash', 'Birch', 'Cedar', 'Dune'] }), candidates: ['Cedar', 'Dune', 'Ash'] };

    const votesOf = async (root: number, bFirst: boolean): Promise<(string | null)[]> => {
      const factory = createMockBrainFactory(mulberry32(root), { challenges: true });
      const a = factory(seatA, DEFAULT_CONFIG, table, null);
      const b = factory(seatB, DEFAULT_CONFIG, table, null);
      const out: (string | null)[] = [];
      if (bFirst) {
        for (let i = 0; i < 6; i += 1) await b.vote(candidates, BUDGET_MS);
      }
      for (let i = 0; i < 6; i += 1) out.push(await a.vote(candidates, BUDGET_MS));
      return out;
    };

    // Seat A's decisions match whether or not seat B decided first, so seats do not couple.
    expect(await votesOf(9, false)).toEqual(await votesOf(9, true));
  });

  it('ENG-MOCK-02: a factory with a different root seed changes a seat decision sequence', async () => {
    const table: TableInfo = {
      playerCount: 5,
      aiCount: 2,
      humanCount: 3,
      infiltratorSide: 'ai',
      hasGuardian: false,
      hasExaminer: false,
    };
    const seat: BrainIdentity = { seat: 0, codename: 'Ash', role: 'hunter', persona: neutralPersonas(1)[0] };
    const candidates: CandidatesContext = { ...base({ living: ['Ash', 'Birch', 'Cedar', 'Dune'] }), candidates: ['Cedar', 'Dune', 'Birch', 'Ember'] };
    const run = async (root: number): Promise<(string | null)[]> => {
      const brain = createMockBrainFactory(mulberry32(root), { challenges: true })(seat, DEFAULT_CONFIG, table, null);
      const out: (string | null)[] = [];
      for (let i = 0; i < 12; i += 1) out.push(await brain.vote(candidates, BUDGET_MS));
      return out;
    };
    expect(await run(9)).not.toEqual(await run(10));
  });
});

// ---------------------------------------------------------------------------
// ENG-MOCK-06: neutral personas
// ---------------------------------------------------------------------------

describe('ENG-MOCK-06 neutral personas', () => {
  it('ENG-MOCK-06: returns one persona per seat, all identical', () => {
    const personas = neutralPersonas(4);
    expect(personas).toHaveLength(4);
    for (const persona of personas) {
      expect(persona).toEqual(personas[0]);
    }
  });

  it('ENG-MOCK-06: the same count always gives the same personas', () => {
    expect(neutralPersonas(6)).toEqual(neutralPersonas(6));
  });

  it('ENG-MOCK-06: a persona carries no word that names a role, team, or kind', () => {
    const text = JSON.stringify(neutralPersonas(4)).toLowerCase();
    expect(text).not.toMatch(/infiltrator|hunter|guardian|examiner|\bbot\b|\bhuman\b|\bai\b|machine/);
  });

  it('ENG-MOCK-06: the no-kind check does catch a persona that names a role', () => {
    // Contrast for the check above: a persona that names a role is flagged.
    const text = JSON.stringify({ vibe: 'a hunter at heart' }).toLowerCase();
    expect(text).toMatch(/hunter/);
  });

  it('ENG-MOCK-06: zero seats gives no personas, while a valid count gives one each', () => {
    expect(neutralPersonas(0)).toEqual([]);
    expect(neutralPersonas(1)).toHaveLength(1);
  });

  it('ENG-MOCK-06: a negative or fractional count is refused', () => {
    expect(() => neutralPersonas(-1)).toThrow(RangeError);
    expect(() => neutralPersonas(1.5)).toThrow(RangeError);
  });

  it('ENG-MOCK-06: the default PersonaSource ignores the rng and returns the same neutral personas', () => {
    const noDraws = scriptedRng([]);
    expect(neutralPersonaSource.create(3, noDraws)).toEqual(neutralPersonas(3));
  });
});

// ---------------------------------------------------------------------------
// ENG-TURN-09: defence attempted, and latency on the injected clock
// ---------------------------------------------------------------------------

describe('ENG-TURN-09 defence and latency', () => {
  const speakCtx = (over: Partial<SpeakContext> = {}): SpeakContext => ({
    ...base({ living: ['Cedar', 'Ash', 'Birch'] }),
    round: 1,
    totalRounds: 3,
    maxChars: 240,
    ...over,
  });

  it('ENG-TURN-09: a defence speaks even when the silence draw would be silence', async () => {
    await expect(brainWith([0, 0.5, 0]).speak(speakCtx({ defending: true }))).resolves.toEqual({
      text: 'wait what? it wasnt me. look at Ash instead',
    });
  });

  it('ENG-TURN-09: with the same draw and no defence, the turn is silent', async () => {
    await expect(brainWith([0, 0.5, 0]).speak(speakCtx({ defending: false }))).resolves.toEqual({ text: null });
  });

  it('ENG-TURN-09: with latency on the clock, the decision waits until the latency has passed', async () => {
    const clock = createFakeClock(0);
    const brain = new MockBrain(scriptedRng([0.5, 0, 0.5, 0]), {
      identity: CEDAR_HUNTER,
      challenges: true,
      latencyMs: 1500,
      clock,
    });
    let done = false;
    const pending = brain.speak(speakCtx()).then((value) => {
      done = true;
      return value;
    });
    await settle();
    expect(clock.pendingCount()).toBe(1);
    await clock.advance(1499);
    await settle();
    expect(done).toBe(false);
    await clock.advance(1);
    await settle();
    expect(done).toBe(true);
    await expect(pending).resolves.toEqual({ text: 'Ash has been way too quiet' });
  });

  it('ENG-TURN-09: with zero latency no timer is scheduled', async () => {
    const clock = createFakeClock(0);
    const brain = new MockBrain(scriptedRng([0.09]), { identity: CEDAR_HUNTER, challenges: true, latencyMs: 0, clock });
    await expect(brain.speak(speakCtx())).resolves.toEqual({ text: null });
    expect(clock.pendingCount()).toBe(0);
  });

  it('ENG-TURN-09: latency with no clock adds no wait', async () => {
    const brain = new MockBrain(scriptedRng([0.09]), { identity: CEDAR_HUNTER, challenges: true, latencyMs: 1500 });
    await expect(brain.speak(speakCtx())).resolves.toEqual({ text: null });
  });

  it('ENG-TURN-09: an abort during the latency rejects with the abort reason and cancels the timer', async () => {
    const clock = createFakeClock(0);
    const brain = new MockBrain(scriptedRng([0.5, 0, 0.5, 0]), { identity: CEDAR_HUNTER, challenges: true, latencyMs: 1500, clock });
    const controller = new AbortController();
    const reason = new Error('game ended');
    const pending = brain.speak({ ...speakCtx(), signal: controller.signal });
    controller.abort(reason);
    await expect(pending).rejects.toBe(reason);
    expect(clock.pendingCount()).toBe(0);
  });

  it('ENG-TURN-09: without an abort the same latency resolves at its due time (contrast)', async () => {
    const clock = createFakeClock(0);
    const brain = new MockBrain(scriptedRng([0.5, 0, 0.5, 0]), { identity: CEDAR_HUNTER, challenges: true, latencyMs: 1500, clock });
    const pending = brain.speak(speakCtx());
    await clock.advance(1500);
    await expect(pending).resolves.toEqual({ text: 'Ash has been way too quiet' });
  });

  it('ENG-TURN-09: a signal aborted before the call rejects without drawing', async () => {
    const controller = new AbortController();
    const reason = new Error('already over');
    controller.abort(reason);
    const brain = brainWith([], CEDAR_HUNTER);
    await expect(brain.speak({ ...speakCtx(), signal: controller.signal })).rejects.toBe(reason);
  });
});

describe('ENG-MOCK-01 factory', () => {
  it('ENG-MOCK-01: createMockBrainFactory builds a Brain that answers each method', async () => {
    const seat: BrainIdentity = { seat: 0, codename: 'Cedar', role: 'hunter', persona: neutralPersonas(1)[0] };
    const table: TableInfo = {
      playerCount: 5,
      aiCount: 2,
      humanCount: 3,
      infiltratorSide: 'ai',
      hasGuardian: false,
      hasExaminer: false,
    };
    const brain = createMockBrainFactory(mulberry32(1), { challenges: false })(seat, DEFAULT_CONFIG, table, null);
    expect(await brain.challenge?.({ ...base(), speaker: 'Ash', message: 'x', seconds: 6 }, BUDGET_MS)).toBe(false);
    expect(typeof brain.grant).toBe('function');
    expect(typeof brain.react).toBe('function');
    expect(typeof brain.statusVote).toBe('function');
  });
});
// ---------------------------------------------------------------------------
// Method coverage, result shapes, cancellation, factory identity, and recorded interpretations
// ---------------------------------------------------------------------------

/** Names for the shape and identity checks. The seat is Cedar, and Dune is its ally. */
const SHAPE_LIVING = ['Cedar', 'Ash', 'Birch', 'Dune', 'Ember'];
const SHAPE_ALLIES = ['Dune'];
const SHAPE_CANDIDATES = ['Cedar', 'Ash', 'Birch', 'Dune', 'Ember'];
const SHAPE_HANDS = ['Ash', 'Birch'];

interface ShapeRules {
  /** The seat's own codename. */
  self: string;
  allies: string[];
  candidates: string[];
  hands: string[];
}

const SHAPE_RULES: ShapeRules = {
  self: 'Cedar',
  allies: SHAPE_ALLIES,
  candidates: SHAPE_CANDIDATES,
  hands: SHAPE_HANDS,
};

const PLACEHOLDER = /\{(a|b|to)\}/;
const REACTION_KINDS: readonly string[] = ['thumbs_up', 'thumbs_down'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKey(value: Record<string, unknown>, key: string): boolean {
  const keys = Object.keys(value);
  return keys.length === 1 && keys[0] === key;
}

/** Lists how `value` breaks the contract shape of `method`. An empty list means the shape holds. */
function shapeProblems(method: BrainMethod, value: unknown, rules: ShapeRules): string[] {
  const teamNames = [rules.self, ...rules.allies];
  switch (method) {
    case 'speak': {
      if (!isRecord(value) || !hasOnlyKey(value, 'text')) {
        return ['speak must be { text }'];
      }
      const text = value.text;
      if (text === null) {
        return [];
      }
      if (typeof text !== 'string' || text.trim() === '') {
        return ['speak text must be null or a non-empty string'];
      }
      return PLACEHOLDER.test(text) ? [`speak text keeps a placeholder: ${text}`] : [];
    }
    case 'accuse': {
      if (!Array.isArray(value)) {
        return ['accuse must be an array'];
      }
      const problems: string[] = [];
      if (new Set(value).size !== value.length) {
        problems.push('accuse names must be distinct');
      }
      for (const name of value) {
        if (typeof name !== 'string' || !rules.candidates.includes(name)) {
          problems.push(`accuse names a non-candidate: ${String(name)}`);
        } else if (teamNames.includes(name)) {
          problems.push(`accuse names self or an ally: ${name}`);
        }
      }
      return problems;
    }
    case 'vote': {
      if (value === null) {
        return [];
      }
      if (typeof value !== 'string' || !rules.candidates.includes(value)) {
        return [`vote must be null or a candidate: ${String(value)}`];
      }
      return teamNames.includes(value) ? [`vote names self or an ally: ${value}`] : [];
    }
    case 'statusVote':
      return typeof value === 'boolean' ? [] : ['statusVote must be a boolean'];
    case 'blackoutSignal': {
      if (!isRecord(value) || !hasOnlyKey(value, 'target')) {
        return ['blackoutSignal must be { target }'];
      }
      const target = value.target;
      if (target === null) {
        return [];
      }
      return typeof target === 'string' && rules.candidates.includes(target)
        ? []
        : [`blackoutSignal target is not a candidate: ${String(target)}`];
    }
    case 'choose':
      if (value === null) {
        return [];
      }
      return typeof value === 'string' && rules.candidates.includes(value)
        ? []
        : [`choose must be null or a candidate: ${String(value)}`];
    case 'react': {
      if (value === null) {
        return [];
      }
      if (!isRecord(value) || !hasOnlyKey(value, 'kind')) {
        return ['react must be null or { kind }'];
      }
      return typeof value.kind === 'string' && REACTION_KINDS.includes(value.kind)
        ? []
        : [`react kind is not a reaction: ${String(value.kind)}`];
    }
    case 'challenge':
      return typeof value === 'boolean' ? [] : ['challenge must be a boolean'];
    case 'grant': {
      if (value === null) {
        return [];
      }
      if (!isRecord(value) || !hasOnlyKey(value, 'to')) {
        return ['grant must be null or { to }'];
      }
      const to = value.to;
      if (to === null) {
        return [];
      }
      return typeof to === 'string' && rules.hands.includes(to)
        ? []
        : [`grant to is not a raised hand: ${String(to)}`];
    }
  }
}

/** Base context for the Cedar seat in the shape and cancellation checks. */
function shapeBase(signal?: AbortSignal): BaseContext {
  const ctx = base({ living: SHAPE_LIVING, allies: SHAPE_ALLIES });
  return signal === undefined ? ctx : { ...ctx, signal };
}

function shapeSpeak(over: Partial<SpeakContext> = {}): SpeakContext {
  return { ...shapeBase(), round: 1, totalRounds: 3, maxChars: 240, ...over };
}

/** An rng that counts its draws and always returns 0.5. */
function countingRng(): { rng: () => number; draws: () => number } {
  let count = 0;
  return {
    rng: () => {
      count += 1;
      return 0.5;
    },
    draws: () => count,
  };
}

describe('ENG-MOCK-01 method coverage and result shapes', () => {
  it('ENG-MOCK-01: all nine Brain methods exist as functions on a MockBrain', () => {
    const brain = brainWith([]);
    expect(BRAIN_METHODS).toHaveLength(9);
    for (const name of BRAIN_METHODS) {
      expect(typeof brain[name]).toBe('function');
    }
  });

  it('ENG-MOCK-01: over seeds 1 to 200, every result of every method has its contract shape', async () => {
    const failures: string[] = [];
    let checked = 0;
    for (let seed = 1; seed <= 200; seed += 1) {
      const identity = seed % 2 === 0 ? CEDAR_HUNTER : CEDAR_INFILTRATOR;
      const brain = new MockBrain(mulberry32(seed), { identity, challenges: true });
      const calls: [BrainMethod, () => Promise<unknown>][] = [
        ['speak', () => brain.speak(shapeSpeak())],
        ['speak', () => brain.speak(shapeSpeak({ defending: true }))],
        ['speak', () => brain.speak(shapeSpeak({ icebreaker: 'Name a dish you hate' }))],
        ['speak', () => brain.speak(shapeSpeak({ challenge: { to: 'Ash', message: 'Explain yourself' } }))],
        ['accuse', () => brain.accuse({ ...shapeBase(), candidates: SHAPE_CANDIDATES })],
        ['vote', () => brain.vote({ ...shapeBase(), candidates: SHAPE_CANDIDATES })],
        ['statusVote', () => brain.statusVote({ ...shapeBase(), reportsRemaining: 2, required: 3 })],
        [
          'blackoutSignal',
          () =>
            brain.blackoutSignal({
              ...shapeBase(),
              blackout: 1,
              round: 1,
              totalRounds: 3,
              candidates: SHAPE_CANDIDATES,
              signals: [{ from: 'Dune', target: 'Birch' }],
              mastermind: null,
              deciding: false,
            }),
        ],
        ['choose', () => brain.choose({ ...shapeBase(), blackout: 1, purpose: 'protect', candidates: ['Ash', 'Birch'] })],
        [
          'react',
          () => brain.react({ ...shapeBase(), phase: 'day_discussion', speaker: 'Ash', message: 'Dune is hiding' }),
        ],
        ['challenge', () => brain.challenge({ ...shapeBase(), speaker: 'Ash', message: 'Clarify', seconds: 6 })],
        ['grant', () => brain.grant({ ...shapeBase(), message: 'floor please', hands: SHAPE_HANDS })],
      ];
      for (const [method, run] of calls) {
        const value = await run();
        checked += 1;
        for (const problem of shapeProblems(method, value, SHAPE_RULES)) {
          failures.push(`seed ${seed} ${method}: ${problem}`);
        }
      }
    }
    expect(checked).toBe(200 * 12);
    expect(failures).toEqual([]);
  });

  it('ENG-MOCK-01: contrast, the shape check rejects a vote for self, a vote for an ally, and a non-candidate', () => {
    expect(shapeProblems('vote', 'Cedar', SHAPE_RULES)).toHaveLength(1);
    expect(shapeProblems('vote', 'Dune', SHAPE_RULES)).toHaveLength(1);
    expect(shapeProblems('vote', 'Zed', SHAPE_RULES)).toHaveLength(1);
    expect(shapeProblems('vote', 'Ash', SHAPE_RULES)).toEqual([]);
  });

  it('ENG-MOCK-01: contrast, the shape check rejects a placeholder, a duplicate accusation, and a non-hand grant', () => {
    expect(shapeProblems('speak', { text: 'Ash is {a}' }, SHAPE_RULES)).toHaveLength(1);
    expect(shapeProblems('speak', { text: 'Ash is here' }, SHAPE_RULES)).toEqual([]);
    expect(shapeProblems('accuse', ['Ash', 'Ash'], SHAPE_RULES)).toHaveLength(1);
    expect(shapeProblems('accuse', ['Ash', 'Birch'], SHAPE_RULES)).toEqual([]);
    expect(shapeProblems('grant', { to: 'Ember' }, SHAPE_RULES)).toHaveLength(1);
    expect(shapeProblems('grant', { to: 'Ash' }, SHAPE_RULES)).toEqual([]);
  });
});

describe('ENG-TURN-09 cancellation for all nine methods', () => {
  const callEach: Record<BrainMethod, (brain: MockBrain, signal: AbortSignal) => Promise<unknown>> = {
    speak: (brain, signal) => brain.speak({ ...shapeSpeak(), signal }),
    accuse: (brain, signal) => brain.accuse({ ...shapeBase(signal), candidates: SHAPE_CANDIDATES }),
    vote: (brain, signal) => brain.vote({ ...shapeBase(signal), candidates: SHAPE_CANDIDATES }),
    statusVote: (brain, signal) => brain.statusVote({ ...shapeBase(signal), reportsRemaining: 2, required: 3 }),
    blackoutSignal: (brain, signal) =>
      brain.blackoutSignal({
        ...shapeBase(signal),
        blackout: 1,
        round: 1,
        totalRounds: 3,
        candidates: SHAPE_CANDIDATES,
        signals: [{ from: 'Dune', target: 'Birch' }],
        mastermind: null,
        deciding: false,
      }),
    choose: (brain, signal) =>
      brain.choose({ ...shapeBase(signal), blackout: 1, purpose: 'protect', candidates: ['Ash', 'Birch'] }),
    react: (brain, signal) =>
      brain.react({ ...shapeBase(signal), phase: 'day_discussion', speaker: 'Ash', message: 'Dune is hiding' }),
    challenge: (brain, signal) => brain.challenge({ ...shapeBase(signal), speaker: 'Ash', message: 'Clarify', seconds: 6 }),
    grant: (brain, signal) => brain.grant({ ...shapeBase(signal), message: 'floor please', hands: SHAPE_HANDS }),
  };

  it.each(BRAIN_METHODS)('ENG-TURN-09: %s rejects with the signal reason and draws nothing when already aborted', async (method) => {
    const reason = new Error(`aborted before ${method}`);
    const controller = new AbortController();
    controller.abort(reason);
    const counter = countingRng();
    const brain = new MockBrain(counter.rng, { identity: CEDAR_HUNTER, challenges: true });
    await expect(callEach[method](brain, controller.signal)).rejects.toBe(reason);
    expect(counter.draws()).toBe(0);
  });

  it.each(BRAIN_METHODS)('ENG-TURN-09: %s with a live signal draws from the rng (contrast)', async (method) => {
    const counter = countingRng();
    const brain = new MockBrain(counter.rng, { identity: CEDAR_HUNTER, challenges: true });
    await callEach[method](brain, new AbortController().signal);
    expect(counter.draws()).toBeGreaterThan(0);
  });
});

describe('ENG-MOCK-01 factory identity', () => {
  const SEAT_TABLE: TableInfo = {
    playerCount: 5,
    aiCount: 2,
    humanCount: 3,
    infiltratorSide: 'ai',
    hasGuardian: false,
    hasExaminer: false,
  };
  const seatFor = (codename: string, role: 'infiltrator' | 'hunter'): BrainIdentity => ({
    seat: 0,
    codename,
    role,
    persona: neutralPersonas(1)[0],
  });
  const factoryBrain = (root: number, codename: string, role: 'infiltrator' | 'hunter'): Brain =>
    createMockBrainFactory(mulberry32(root), { challenges: true })(seatFor(codename, role), DEFAULT_CONFIG, SEAT_TABLE, null);
  const candidates: CandidatesContext = { ...shapeBase(), candidates: SHAPE_CANDIDATES };
  const icebreak: SpeakContext = { ...shapeBase(), round: 1, totalRounds: 3, maxChars: 240, icebreaker: 'Name a dish you hate' };

  it('ENG-MOCK-01: a factory Infiltrator named Cedar never votes for or accuses Cedar over 200 roots', async () => {
    const offending: string[] = [];
    for (let root = 1; root <= 200; root += 1) {
      const brain = factoryBrain(root, 'Cedar', 'infiltrator');
      for (let i = 0; i < 5; i += 1) {
        if ((await brain.vote(candidates, BUDGET_MS)) === 'Cedar') {
          offending.push(`root ${root} vote`);
        }
        if ((await brain.accuse(candidates, BUDGET_MS)).includes('Cedar')) {
          offending.push(`root ${root} accuse`);
        }
      }
    }
    expect(offending).toEqual([]);
  });

  it('ENG-MOCK-01: contrast, a factory Brain named Ash does vote for Cedar, so the exclusion comes from its identity', async () => {
    const votes: (string | null)[] = [];
    for (let root = 1; root <= 200; root += 1) {
      votes.push(await factoryBrain(root, 'Ash', 'hunter').vote(candidates, BUDGET_MS));
    }
    expect(votes).toContain('Cedar');
  });

  it('ENG-MOCK-01: a factory Infiltrator answers an ice breaker only from the disguise list over 200 roots', async () => {
    const texts: (string | null)[] = [];
    for (let root = 1; root <= 200; root += 1) {
      texts.push((await factoryBrain(root, 'Cedar', 'infiltrator').speak(icebreak, BUDGET_MS)).text);
    }
    expect(texts.filter((text) => !DISGUISE_EXPECTED.includes(text ?? ''))).toEqual([]);
    expect(new Set(texts).size).toBeGreaterThan(1);
  });

  it('ENG-MOCK-01: contrast, a factory Hunter answers the same ice breaker only from the genuine list', async () => {
    const texts: (string | null)[] = [];
    for (let root = 1; root <= 200; root += 1) {
      texts.push((await factoryBrain(root, 'Cedar', 'hunter').speak(icebreak, BUDGET_MS)).text);
    }
    expect(texts.filter((text) => !GENUINE_EXPECTED.includes(text ?? ''))).toEqual([]);
    expect(texts.filter((text) => DISGUISE_EXPECTED.includes(text ?? ''))).toEqual([]);
  });
});

describe('ENG-MOCK-01 recorded interpretations (design: Mock decision makers)', () => {
  it('ENG-MOCK-01: a defence with no other living player returns { text: null } without drawing', async () => {
    // brainWith([]) throws on any draw, so a passing result also shows that no draw was taken.
    await expect(brainWith([]).speak(shapeSpeak({ living: ['Cedar'], defending: true }))).resolves.toEqual({ text: null });
  });

  it('ENG-MOCK-01: contrast, a defence with one other living player does speak', async () => {
    // Others are [Ash]. Draws: 0 picks Ash, and the line draw 0 picks trial line 0.
    await expect(brainWith([0, 0]).speak(shapeSpeak({ living: ['Cedar', 'Ash'], defending: true }))).resolves.toEqual({
      text: 'wait what? it wasnt me. look at Ash instead',
    });
  });

  it('ENG-MOCK-01: grant with no raised hand and a keep draw returns { to: null }, the keep branch (contrast)', async () => {
    const ctx: GrantContext = { ...shapeBase(), message: 'anyone', hands: [] };
    await expect(brainWith([0.1]).grant(ctx)).resolves.toEqual({ to: null });
  });

  it.each([0, 0.25, 0.5, 0.75, 0.999])(
    'ENG-MOCK-01: accuse in the 0.7 fallback with pick draw %s never names the ally Dune',
    async (pickDraw) => {
      // Pool is Ash and Birch. Two draws of 0.36 skip the 35 % pass, then 0.69 takes the fallback.
      const ctx: CandidatesContext = { ...base({ allies: ['Dune'] }), candidates: ['Ash', 'Dune', 'Birch'] };
      const accused = await brainWith([0.36, 0.36, 0.69, pickDraw]).accuse(ctx);
      expect(accused).toHaveLength(1);
      expect(accused).not.toContain('Dune');
      expect(['Ash', 'Birch']).toContain(accused[0]);
    },
  );
});

