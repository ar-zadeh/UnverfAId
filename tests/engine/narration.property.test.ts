
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { InfiltratorSide, NarrationKind, Team } from '../../src/shared/protocol.js';
import { MAX_SEED, MIN_SEED, mulberry32 } from '../../src/shared/random.js';
import {
  accuseStart,
  blackoutFalls,
  challengeGranted,
  challengeKept,
  dayDiscussion,
  gameOver,
  icebreakerDone,
  icebreakerStart,
  introText,
  lightsOnDeath,
  lightsOnNoDeath,
  nameList,
  noTrial,
  statusReport,
  statusVoteRejected,
  statusVoteStart,
  trialStart,
  voteEliminated,
  voteNobody,
  voteStart,
  type Narration,
} from '../../src/server/narration.js';
import { constantRng } from '../helpers/engine-fixtures.js';

// Covers ENG-NARR-01 (every template variant, chosen with rng), ENG-NARR-02 (name lists and
// plurals), ENG-NARR-05 (AI-against-humanity vocabulary, no unrelated game names), ENG-TEST-08
// (contrasting cases and the variant sweep) and ENG-TEST-10 (fast-check, at least 100 runs).
//
// The expected wording is an oracle written in this file from build/06-narrator-screening-and-icebreaker.md
// section 5. It is never computed by the module under test. Where the brief leaves a choice open
// (for example, the Guardian and Examiner clause needs both roles), the generated inputs stay inside the
// cases the brief spells out.
//
// Variant sweep: every template lists sweep cases, one per input branch the brief distinguishes. Each case
// carries a literal wording count taken from the brief. The sweep renders SWEEP_STEPS evenly spaced rng draws
// and checks that the reached texts equal the brief's wordings for that input. A failing control shows that a
// render ignoring rng, or one ignoring an input branch, is rejected by the same helper.

const PROPERTY_RUNS = 200;
/** Fixed fast-check seed, so a failing run replays the same way on every machine. */
const PROPERTY_SEED = 1502;
/** Number of evenly spaced draws in [0, 1) used by the variant sweeps. */
const SWEEP_STEPS = 200;

/** Party-game names that must never appear in player-facing text (ENG-NARR-05). */
const UNRELATED_GAME_NAMES = ['Cards Against Humanity', 'Mafia', 'Werewolf', 'Among Us'];

// ---------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------

/** A codename that cannot contain a list separator, a space, or an unrelated game name. */
const nameArb = fc
  .stringMatching(/^[A-Z][a-z]{2,9}$/)
  .filter((name) => !UNRELATED_GAME_NAMES.some((bad) => name.toLowerCase().includes(bad.toLowerCase())));

/** Distinct, frozen codenames. Freezing makes any mutation by the module throw in strict mode. */
function distinctNames(minLength: number, maxLength: number): fc.Arbitrary<readonly string[]> {
  return fc.uniqueArray(nameArb, { minLength, maxLength }).map((names) => Object.freeze(names));
}

const sideArb = fc.constantFrom<InfiltratorSide>('ai', 'humans');
const countArb = (min: number, max: number): fc.Arbitrary<number> => fc.integer({ min, max });

// ---------------------------------------------------------------------------
// Oracle helpers. These only format words; they do not call the module under test.
// ---------------------------------------------------------------------------

/** "A", "A and B", "A, B and C" from the brief's list rule. */
function oracleList(names: readonly string[]): string {
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The singular form for a count of one, and the plural form for every other count. */
function pick(count: number, singular: string, plural: string): string {
  return count === 1 ? singular : plural;
}

// ---------------------------------------------------------------------------
// Templates: an input generator, the module call, the brief's wordings for an input, and sweep cases
// ---------------------------------------------------------------------------

/** One input that the variant sweep renders. `wordingCount` is the brief's number of wordings for it. */
interface SweepInput<I> {
  /** Names the branch this input covers, for test titles. */
  label: string;
  input: I;
  /** Literal count from the brief for this input. It is not read from the code under test. */
  wordingCount: number;
}

interface Template<I> {
  /** The brief's template name, used in test titles. */
  id: string;
  /** The brief's Kind column. */
  kind: NarrationKind;
  /** The brief's Logged column: true when the Game adds the line to the AI log. */
  logged: boolean;
  input: fc.Arbitrary<I>;
  /** Inputs that together reach every branch the brief distinguishes. */
  sweep: readonly SweepInput<I>[];
  render: (input: I, rng: () => number) => Narration;
  /** Every wording of the brief for this input, in the brief's order. */
  wordings: (input: I) => readonly string[];
}

/** One generated announcement case: how to render it and what the brief says it must read. */
interface Check {
  id: string;
  kind: NarrationKind;
  logged: boolean;
  render: (rng: () => number) => Narration;
  wordings: readonly string[];
  /** A JSON snapshot of the arguments, to detect any change made while rendering. */
  describeInput: () => string;
}

/** One sweep case: a render bound to one input, with the brief's wordings for that input. */
interface SweepCase {
  label: string;
  wordingCount: number;
  render: (rng: () => number) => Narration;
  expected: readonly string[];
}

function checkOf<I>(template: Template<I>, input: I): Check {
  return {
    id: template.id,
    kind: template.kind,
    logged: template.logged,
    render: (rng) => template.render(input, rng),
    wordings: template.wordings(input),
    describeInput: () => JSON.stringify(input),
  };
}

interface Entry {
  id: string;
  arb: fc.Arbitrary<Check>;
  sweep: readonly SweepCase[];
}

function entryOf<I>(template: Template<I>): Entry {
  return {
    id: template.id,
    arb: template.input.map((input) => checkOf(template, input)),
    sweep: template.sweep.map((step) => ({
      label: step.label,
      wordingCount: step.wordingCount,
      render: (rng) => template.render(step.input, rng),
      expected: template.wordings(step.input),
    })),
  };
}

/** The distinct texts a render reaches over SWEEP_STEPS evenly spaced draws in [0, 1), sorted. */
function reachedTexts(render: (rng: () => number) => Narration): string[] {
  const reached = new Set<string>();
  for (let step = 0; step < SWEEP_STEPS; step += 1) {
    reached.add(render(constantRng(step / SWEEP_STEPS)).text);
  }
  return [...reached].sort();
}

/** True when the sweep reaches exactly the expected wordings, no more and no fewer. */
function sweepMatches(render: (rng: () => number) => Narration, expected: readonly string[]): boolean {
  const want = [...expected].sort();
  const got = reachedTexts(render);
  return got.length === want.length && got.every((text, index) => text === want[index]);
}

// Brief section 5, one template per entry, in the brief's table order.

const introTemplate: Template<{
  side: InfiltratorSide;
  playerCount: number;
  infiltratorCount: number;
  specialRoles: boolean;
}> = {
  id: 'introText',
  kind: 'info',
  logged: false,
  input: fc.record({
    side: sideArb,
    playerCount: countArb(4, 16),
    infiltratorCount: countArb(1, 3),
    // Both the Guardian and the Examiner are dealt, or neither: the brief gives one clause for both.
    specialRoles: fc.boolean(),
  }),
  sweep: [
    { label: 'ai, one infiltrator, no special roles', input: { side: 'ai', playerCount: 6, infiltratorCount: 1, specialRoles: false }, wordingCount: 1 },
    { label: 'ai, one infiltrator, special roles', input: { side: 'ai', playerCount: 6, infiltratorCount: 1, specialRoles: true }, wordingCount: 1 },
    { label: 'ai, two infiltrators, no special roles', input: { side: 'ai', playerCount: 6, infiltratorCount: 2, specialRoles: false }, wordingCount: 1 },
    { label: 'ai, three infiltrators, special roles', input: { side: 'ai', playerCount: 9, infiltratorCount: 3, specialRoles: true }, wordingCount: 1 },
    { label: 'humans, one infiltrator, no special roles', input: { side: 'humans', playerCount: 4, infiltratorCount: 1, specialRoles: false }, wordingCount: 1 },
    { label: 'humans, one infiltrator, special roles', input: { side: 'humans', playerCount: 4, infiltratorCount: 1, specialRoles: true }, wordingCount: 1 },
    { label: 'humans, two infiltrators, no special roles', input: { side: 'humans', playerCount: 6, infiltratorCount: 2, specialRoles: false }, wordingCount: 1 },
    { label: 'humans, two infiltrators, special roles', input: { side: 'humans', playerCount: 6, infiltratorCount: 2, specialRoles: true }, wordingCount: 1 },
  ],
  render: (input, _rng) =>
    introText({
      side: input.side,
      playerCount: input.playerCount,
      infiltratorCount: input.infiltratorCount,
      hasGuardian: input.specialRoles,
      hasExaminer: input.specialRoles,
    }),
  wordings: (input) => {
    const { side, playerCount, infiltratorCount: k, specialRoles } = input;
    const single = k === 1;
    const lying =
      side === 'ai'
        ? single
          ? 'One of them is lying: an AI in disguise.'
          : `${k} of them are lying: AI in disguise.`
        : single
          ? 'One of them is lying: a human in disguise.'
          : `${k} of them are lying: humans in disguise.`;
    const clause = specialRoles
      ? side === 'ai'
        ? ' Among the humans there is a Guardian and an Examiner.'
        : ' Among the AI there is a Guardian and an Examiner.'
      : '';
    const claim = side === 'ai' ? 'human' : 'an AI';
    const target = side === 'ai' ? 'the AI' : single ? 'the human' : 'the humans';
    const opposite = side === 'ai' ? 'the humans' : 'the AI';
    return [
      `Welcome to the table. ${playerCount} players sit down, and every one of them swears they are ${claim}. ${lying}${clause} Find ${target} before they equal or outnumber ${opposite}.`,
    ];
  },
};

const blackoutTemplate: Template<{ blackout: number; side: InfiltratorSide }> = {
  id: 'blackoutFalls',
  kind: 'blackout',
  logged: true,
  input: fc.record({ blackout: countArb(1, 16), side: sideArb }),
  sweep: [
    { label: 'mode ai, the machines', input: { blackout: 2, side: 'ai' }, wordingCount: 3 },
    { label: 'mode humans, the humans', input: { blackout: 2, side: 'humans' }, wordingCount: 3 },
  ],
  render: (input, rng) => blackoutFalls({ blackout: input.blackout, side: input.side }, rng),
  wordings: ({ blackout: n, side }) => {
    const word = side === 'ai' ? 'machines' : 'humans';
    return [
      `The lights die. Blackout ${n}: the table goes silent, and the ${word} stop pretending.`,
      `The power cuts out. Blackout ${n}: the ${word} signal in the dark.`,
      `Every light in the room goes out. Blackout ${n} begins.`,
    ];
  },
};

const lightsOnDeathTemplate: Template<{ name: string }> = {
  id: 'lightsOnDeath',
  kind: 'death',
  logged: true,
  input: nameArb.map((name) => ({ name })),
  sweep: [{ label: 'one erased name', input: { name: 'Cedar' }, wordingCount: 3 }],
  render: (input, rng) => lightsOnDeath(input.name, rng),
  wordings: ({ name }) => [
    `The lights come back. ${name} has been erased. Their role stays hidden.`,
    `The power returns, and ${name} does not. Their role stays hidden.`,
    `The lights come back over an empty chair: ${name} is gone. Their role stays hidden.`,
  ],
};

const lightsOnNoDeathTemplate: Template<{ shielded: boolean }> = {
  id: 'lightsOnNoDeath',
  kind: 'lights_on',
  logged: true,
  input: fc.record({ shielded: fc.boolean() }),
  sweep: [
    { label: 'shielded', input: { shielded: true }, wordingCount: 2 },
    { label: 'not shielded', input: { shielded: false }, wordingCount: 2 },
  ],
  render: (input, rng) => lightsOnNoDeath({ shielded: input.shielded }, rng),
  wordings: ({ shielded }) =>
    shielded
      ? [
          'The lights come back. Someone was targeted in the dark, but the Guardian got there first. Nobody was erased.',
          'The lights come back. There was an attempt, and there was a shield. Everyone is still here.',
        ]
      : ['The lights come back. Remarkably, nobody was erased.', 'The lights come back over a quiet table. Everyone is still here.'],
};

const statusVoteStartTemplate: Template<{ required: number; reportsRemaining: number }> = {
  id: 'statusVoteStart',
  kind: 'vote',
  logged: true,
  input: fc.record({ required: countArb(2, 16), reportsRemaining: countArb(1, 16) }),
  sweep: [
    { label: 'one report left', input: { required: 3, reportsRemaining: 1 }, wordingCount: 1 },
    { label: 'two reports left', input: { required: 3, reportsRemaining: 2 }, wordingCount: 1 },
  ],
  render: (input) => statusVoteStart(input),
  wordings: ({ required, reportsRemaining: r }) => [
    `Before discussion, raise your hand if you want a status report. ${required} hands are needed. The table has ${r} ${pick(r, 'report', 'reports')} left for the whole game. A failed vote spends none.`,
  ],
};

const statusReportTemplate: Template<{ hunters: number; infiltrators: number; reportsRemaining: number }> = {
  id: 'statusReport',
  kind: 'vote',
  logged: false,
  input: fc.record({ hunters: countArb(1, 16), infiltrators: countArb(1, 16), reportsRemaining: countArb(1, 16) }),
  sweep: [
    { label: 'one hunter, one infiltrator, one report', input: { hunters: 1, infiltrators: 1, reportsRemaining: 1 }, wordingCount: 1 },
    { label: 'two hunters, two infiltrators, two reports', input: { hunters: 2, infiltrators: 2, reportsRemaining: 2 }, wordingCount: 1 },
    { label: 'one hunter, two infiltrators, two reports', input: { hunters: 1, infiltrators: 2, reportsRemaining: 2 }, wordingCount: 1 },
    { label: 'two hunters, one infiltrator, one report', input: { hunters: 2, infiltrators: 1, reportsRemaining: 1 }, wordingCount: 1 },
  ],
  render: (input) => statusReport(input),
  wordings: ({ hunters: h, infiltrators: i, reportsRemaining: r }) => [
    `The status report is approved. ${h} ${pick(h, 'Hunter remains', 'Hunters remain')} and ${i} ${pick(i, 'Infiltrator remains', 'Infiltrators remain')}. ${r} ${pick(r, 'report remains', 'reports remain')} for the whole game.`,
  ],
};

const statusVoteRejectedTemplate: Template<{ hands: number; required: number; reportsRemaining: number }> = {
  id: 'statusVoteRejected',
  kind: 'vote',
  logged: false,
  input: fc.record({ hands: countArb(0, 16), required: countArb(2, 16), reportsRemaining: countArb(1, 16) }),
  sweep: [
    { label: 'one hand, one report left', input: { hands: 1, required: 3, reportsRemaining: 1 }, wordingCount: 1 },
    { label: 'two hands, two reports left', input: { hands: 2, required: 3, reportsRemaining: 2 }, wordingCount: 1 },
    { label: 'one hand, two reports left', input: { hands: 1, required: 3, reportsRemaining: 2 }, wordingCount: 1 },
    { label: 'two hands, one report left', input: { hands: 2, required: 3, reportsRemaining: 1 }, wordingCount: 1 },
  ],
  render: (input) => statusVoteRejected(input),
  wordings: ({ hands: n, required, reportsRemaining: r }) => [
    `${n} ${pick(n, 'hand was', 'hands were')} raised; ${required} were needed. No status report. The table still has ${r} ${pick(r, 'report', 'reports')} left.`,
  ],
};

const icebreakerStartTemplate: Template<{ day: number; question: string }> = {
  id: 'icebreakerStart',
  kind: 'phase',
  logged: true,
  input: fc.record({
    day: countArb(1, 16),
    question: fc.stringMatching(/^[A-Z][a-z]{2,8}( [a-z]{2,8}){2,8}\?$/),
  }),
  sweep: [
    { label: 'day 1', input: { day: 1, question: 'What is the prompt you hate getting the most?' }, wordingCount: 2 },
    { label: 'day 16', input: { day: 16, question: 'What is the prompt you hate getting the most?' }, wordingCount: 2 },
  ],
  render: (input, rng) => icebreakerStart(input, rng),
  wordings: ({ day: d, question: q }) => [
    `Day ${d}. Before anyone accuses anyone, an ice breaker. ${q} Everyone answers in turn.`,
    `Day ${d} begins with an ice breaker. The Narrator asks the table: ${q} Each of you answers on your turn.`,
  ],
};

const icebreakerDoneTemplate: Template<null> = {
  id: 'icebreakerDone',
  kind: 'phase',
  logged: true,
  input: fc.constant(null),
  sweep: [{ label: 'no input', input: null, wordingCount: 2 }],
  render: (_input, rng) => icebreakerDone(rng),
  wordings: () => [
    'Everyone has answered. Now talk it over: whose answer did not ring true?',
    'That is every answer. Now the discussion: which of them sounded made up?',
  ],
};

const dayDiscussionTemplate: Template<{ day: number }> = {
  id: 'dayDiscussion',
  kind: 'phase',
  logged: true,
  input: fc.record({ day: countArb(1, 16) }),
  sweep: [
    { label: 'day 1', input: { day: 1 }, wordingCount: 2 },
    { label: 'day 16', input: { day: 16 }, wordingCount: 2 },
  ],
  render: (input, rng) => dayDiscussion(input.day, rng),
  wordings: ({ day: d }) => [
    `Day ${d}. The table gathers to talk. Choose your words carefully.`,
    `Day ${d} begins. Everyone gets a turn to speak.`,
  ],
};

const challengeGrantedTemplate: Template<{ holder: string; challenger: string; seconds: number }> = {
  id: 'challengeGranted',
  kind: 'info',
  logged: false,
  input: fc.tuple(distinctNames(2, 2), countArb(1, 120)).map(([[holder, challenger], seconds]) => ({
    holder,
    challenger,
    seconds,
  })),
  sweep: [{ label: 'one holder and one challenger', input: { holder: 'Ash', challenger: 'Birch', seconds: 30 }, wordingCount: 2 }],
  render: (input, rng) => challengeGranted(input, rng),
  wordings: ({ holder, challenger: c, seconds: s }) => [
    `${holder} gives the floor to ${c}. ${c} has ${s} seconds to answer.`,
    `${c} gets the challenge. ${s} seconds to answer ${holder}.`,
  ],
};

const challengeKeptTemplate: Template<{ holder: string; challengers: readonly string[] }> = {
  id: 'challengeKept',
  kind: 'info',
  logged: false,
  input: distinctNames(2, 6).map((names) => ({ holder: names[0], challengers: Object.freeze(names.slice(1)) })),
  sweep: [
    { label: 'one challenger', input: { holder: 'Ash', challengers: ['Birch'] }, wordingCount: 2 },
    { label: 'two challengers', input: { holder: 'Ash', challengers: ['Birch', 'Cedar'] }, wordingCount: 2 },
    { label: 'three challengers', input: { holder: 'Ash', challengers: ['Birch', 'Cedar', 'Dune'] }, wordingCount: 2 },
  ],
  render: (input, rng) => challengeKept(input, rng),
  wordings: ({ holder, challengers }) => [
    `${holder} keeps the floor. ${oracleList(challengers)} will have to wait for ${pick(challengers.length, 'their turn', 'their turns')}.`,
    `${holder} refuses the challenge. The table moves on.`,
  ],
};

const accuseStartTemplate: Template<null> = {
  id: 'accuseStart',
  kind: 'vote',
  logged: true,
  input: fc.constant(null),
  sweep: [{ label: 'no input', input: null, wordingCount: 2 }],
  render: (_input, rng) => accuseStart(rng),
  wordings: () => [
    'The talking is over. Mark everyone you suspect; anyone named by more than half of the other remaining players stands trial.',
    'Accusations. Mark every player you do not trust. More than half of the other remaining players must accuse someone to send them to trial.',
  ],
};

const trialStartTemplate: Template<{ accused: readonly string[] }> = {
  id: 'trialStart',
  kind: 'vote',
  logged: true,
  input: distinctNames(1, 5).map((accused) => ({ accused })),
  sweep: [
    { label: 'one accused', input: { accused: ['Ash'] }, wordingCount: 2 },
    { label: 'two accused', input: { accused: ['Ash', 'Birch'] }, wordingCount: 2 },
    { label: 'three accused', input: { accused: ['Ash', 'Birch', 'Cedar'] }, wordingCount: 2 },
  ],
  render: (input, rng) => trialStart(input.accused, rng),
  wordings: ({ accused }) => [
    `${oracleList(accused)} ${pick(accused.length, 'stands', 'stand')} trial. The accused may speak in their own defence.`,
    `The table has named ${oracleList(accused)}. Let ${pick(accused.length, 'the accused', 'them')} answer for it.`,
  ],
};

const noTrialTemplate: Template<null> = {
  id: 'noTrial',
  kind: 'vote',
  logged: true,
  input: fc.constant(null),
  sweep: [{ label: 'no input', input: null, wordingCount: 2 }],
  render: (_input, rng) => noTrial(rng),
  wordings: () => [
    'Nobody was accused by a majority. The table cannot agree, and nobody stands trial today.',
    'No suspect gathers a majority. The day ends without a trial.',
  ],
};

const voteStartTemplate: Template<{ accused: readonly string[] }> = {
  id: 'voteStart',
  kind: 'vote',
  logged: true,
  input: distinctNames(1, 5).map((accused) => ({ accused })),
  sweep: [
    { label: 'one accused', input: { accused: ['Ash'] }, wordingCount: 2 },
    { label: 'two accused', input: { accused: ['Ash', 'Birch'] }, wordingCount: 2 },
    { label: 'three accused', input: { accused: ['Ash', 'Birch', 'Cedar'] }, wordingCount: 2 },
  ],
  render: (input, rng) => voteStart(input.accused, rng),
  wordings: ({ accused }) => [
    `The defence is over. Vote among the accused: ${oracleList(accused)}.`,
    `Time to decide. Cast your vote for ${oracleList(accused)}, or spare ${pick(accused.length, 'them', 'them all')}.`,
  ],
};

const voteEliminatedTemplate: Template<{ name: string }> = {
  id: 'voteEliminated',
  kind: 'vote',
  logged: true,
  input: nameArb.map((name) => ({ name })),
  sweep: [{ label: 'one eliminated name', input: { name: 'Cedar' }, wordingCount: 2 }],
  render: (input, rng) => voteEliminated(input.name, rng),
  wordings: ({ name }) => [
    `The table has spoken. ${name} is out. Their role stays hidden.`,
    `${name} is voted out and leaves the table. Their role stays hidden.`,
  ],
};

const voteNobodyTemplate: Template<{ tie: boolean }> = {
  id: 'voteNobody',
  kind: 'vote',
  logged: true,
  input: fc.record({ tie: fc.boolean() }),
  sweep: [
    { label: 'tied vote', input: { tie: true }, wordingCount: 2 },
    { label: 'nobody voted', input: { tie: false }, wordingCount: 2 },
  ],
  render: (input, rng) => voteNobody({ tie: input.tie }, rng),
  wordings: ({ tie }) =>
    tie
      ? ['The vote is tied. Nobody leaves the table today.', 'A deadlock. The table cannot agree, and nobody is eliminated.']
      : ['Nobody voted. The table shrugs and nobody is eliminated.', 'No votes were cast. Everyone stays.'],
};

const gameOverTemplate: Template<{ winner: Team; side: InfiltratorSide }> = {
  id: 'gameOver',
  kind: 'win',
  logged: true,
  input: fc.record({ winner: fc.constantFrom<Team>('infiltrator', 'hunter'), side: sideArb }),
  sweep: [
    { label: 'infiltrators win, mode ai', input: { winner: 'infiltrator', side: 'ai' }, wordingCount: 2 },
    { label: 'infiltrators win, mode humans', input: { winner: 'infiltrator', side: 'humans' }, wordingCount: 2 },
    { label: 'hunters win, mode ai', input: { winner: 'hunter', side: 'ai' }, wordingCount: 2 },
    { label: 'hunters win, mode humans', input: { winner: 'hunter', side: 'humans' }, wordingCount: 2 },
  ],
  render: (input, rng) => gameOver(input, rng),
  wordings: ({ winner, side }) => {
    // Infiltrators are the AI in mode 'ai' and the humans in mode 'humans'. The Hunters are the other side.
    // The AI wins when the Infiltrators win in mode 'ai' or the Hunters win in mode 'humans'.
    const machinesWin = winner === 'infiltrator' ? side === 'ai' : side === 'humans';
    const who = machinesWin ? 'The machines win this one.' : 'Humanity wins this one.';
    if (winner === 'infiltrator') {
      const infiltratorWord = side === 'ai' ? 'AI' : 'humans';
      const hunterWord = side === 'ai' ? 'humans' : 'AI';
      return [
        `The ${infiltratorWord} now equal or outnumber the ${hunterWord}. ${who}`,
        `It is over. The disguises come off and the table belongs to the ${infiltratorWord}. ${who}`,
      ];
    }
    const noun = side === 'ai' ? 'AI' : 'human';
    return [`The last ${noun} in disguise has been found. ${who}`, `Every ${noun} in disguise is out. ${who}`];
  },
};

const TEMPLATES: readonly Entry[] = [
  entryOf(introTemplate),
  entryOf(blackoutTemplate),
  entryOf(lightsOnDeathTemplate),
  entryOf(lightsOnNoDeathTemplate),
  entryOf(statusVoteStartTemplate),
  entryOf(statusReportTemplate),
  entryOf(statusVoteRejectedTemplate),
  entryOf(icebreakerStartTemplate),
  entryOf(icebreakerDoneTemplate),
  entryOf(dayDiscussionTemplate),
  entryOf(challengeGrantedTemplate),
  entryOf(challengeKeptTemplate),
  entryOf(accuseStartTemplate),
  entryOf(trialStartTemplate),
  entryOf(noTrialTemplate),
  entryOf(voteStartTemplate),
  entryOf(voteEliminatedTemplate),
  entryOf(voteNobodyTemplate),
  entryOf(gameOverTemplate),
];

const anyCheckArb: fc.Arbitrary<Check> = fc.oneof(...TEMPLATES.map((entry) => entry.arb));

function mentionsUnrelatedGame(text: string): boolean {
  const lower = text.toLowerCase();
  return UNRELATED_GAME_NAMES.some((name) => lower.includes(name.toLowerCase()));
}

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

describe('ENG-NARR-01, ENG-NARR-02, ENG-NARR-05, ENG-TEST-10: narration facts', () => {
  // Feature: 02-rules-engine, Property 15: Narration facts
  it('ENG-NARR-01, ENG-NARR-02, ENG-NARR-05, ENG-TEST-10: every variant of every template renders the brief wording with correct names, counts, plurals, kind and logged flag', () => {
    fc.assert(
      fc.property(anyCheckArb, fc.integer({ min: MIN_SEED, max: MAX_SEED }), (check, seed) => {
        const before = check.describeInput();
        const first = check.render(mulberry32(seed));
        // The same seed gives the same wording, and the arguments are unchanged.
        expect(check.render(mulberry32(seed))).toEqual(first);
        expect(check.describeInput()).toBe(before);

        expect(check.wordings).toContain(first.text);
        expect(first.kind).toBe(check.kind);
        expect(first.logged).toBe(check.logged);
        expect(mentionsUnrelatedGame(first.text)).toBe(false);
      }),
      { numRuns: PROPERTY_RUNS, seed: PROPERTY_SEED },
    );
  });

  // Supporting check for Property 15 (name lists): the same narration facts, for nameList.
  it('ENG-NARR-02, ENG-TEST-10: nameList joins one to five names as "A, B and C" and keeps their order', () => {
    fc.assert(
      fc.property(distinctNames(1, 5), (names) => {
        expect(nameList(names)).toBe(oracleList(names));
      }),
      { numRuns: PROPERTY_RUNS, seed: PROPERTY_SEED },
    );
  });
});

// ---------------------------------------------------------------------------
// Variant coverage: every wording of every template is reached, one test per template and branch
// ---------------------------------------------------------------------------

describe('ENG-NARR-01, ENG-TEST-08: every variant of every template is reached', () => {
  for (const entry of TEMPLATES) {
    for (const sweepCase of entry.sweep) {
      it(`ENG-NARR-01, ENG-TEST-08: ${entry.id} (${sweepCase.label}) sweep of ${SWEEP_STEPS} draws reaches exactly its ${sweepCase.wordingCount} brief wording(s)`, () => {
        // The literal count from the brief must match the oracle for this input.
        expect(sweepCase.expected).toHaveLength(sweepCase.wordingCount);
        expect(reachedTexts(sweepCase.render)).toHaveLength(sweepCase.wordingCount);
        expect(reachedTexts(sweepCase.render)).toEqual([...sweepCase.expected].sort());
        expect(sweepMatches(sweepCase.render, sweepCase.expected)).toBe(true);
      });
    }
  }
});

// ---------------------------------------------------------------------------
// Failing controls (ENG-TEST-07): the sweep must reject a render that misses a variant
// ---------------------------------------------------------------------------

describe('ENG-NARR-01, ENG-TEST-07, ENG-TEST-08: failing controls for the variant sweep', () => {
  it('ENG-NARR-01, ENG-TEST-07: a render that ignores rng is rejected for lightsOnNoDeath, which has two wordings', () => {
    const input = { shielded: false };
    const expected = lightsOnNoDeathTemplate.wordings(input);
    expect(expected).toHaveLength(2);
    const ignoresRng = (_rng: () => number): Narration => lightsOnNoDeathTemplate.render(input, constantRng(0));
    expect(reachedTexts(ignoresRng)).toHaveLength(1);
    expect(sweepMatches(ignoresRng, expected)).toBe(false);
    // Contrast: the real render for the same input reaches both wordings.
    expect(sweepMatches((rng) => lightsOnNoDeathTemplate.render(input, rng), expected)).toBe(true);
  });

  it('ENG-NARR-01, ENG-TEST-07: a render that drops the not-shielded branch is rejected by the sweep for that branch', () => {
    const expected = lightsOnNoDeathTemplate.wordings({ shielded: false });
    // A defect that always reports the shielded wording, whatever the input says.
    const dropsBranch = (rng: () => number): Narration => lightsOnNoDeathTemplate.render({ shielded: true }, rng);
    expect(sweepMatches(dropsBranch, expected)).toBe(false);
    expect(sweepMatches((rng) => lightsOnNoDeathTemplate.render({ shielded: true }, rng), lightsOnNoDeathTemplate.wordings({ shielded: true }))).toBe(true);
  });

  it('ENG-NARR-01, ENG-TEST-07: a render that ignores rng is rejected for voteNobody with tie false, which has two wordings', () => {
    const input = { tie: false };
    const expected = voteNobodyTemplate.wordings(input);
    expect(expected).toHaveLength(2);
    const ignoresRng = (_rng: () => number): Narration => voteNobodyTemplate.render(input, constantRng(0.99));
    expect(sweepMatches(ignoresRng, expected)).toBe(false);
    expect(sweepMatches((rng) => voteNobodyTemplate.render(input, rng), expected)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Contrasting cases (ENG-TEST-08): one changed input must change the text
// ---------------------------------------------------------------------------

describe('ENG-NARR-02, ENG-NARR-05, ENG-TEST-08: contrasting cases', () => {
  it('ENG-NARR-02, ENG-TEST-08: a count of one and a count of two pick different plural forms in statusReport', () => {
    expect(statusReport({ hunters: 1, infiltrators: 1, reportsRemaining: 1 }).text).toBe(
      'The status report is approved. 1 Hunter remains and 1 Infiltrator remains. 1 report remains for the whole game.',
    );
    expect(statusReport({ hunters: 2, infiltrators: 2, reportsRemaining: 2 }).text).toBe(
      'The status report is approved. 2 Hunters remain and 2 Infiltrators remain. 2 reports remain for the whole game.',
    );
  });

  it('ENG-NARR-02, ENG-TEST-08: one hand and two hands pick "hand was" and "hands were" in statusVoteRejected', () => {
    expect(statusVoteRejected({ hands: 1, required: 3, reportsRemaining: 2 }).text).toBe(
      '1 hand was raised; 3 were needed. No status report. The table still has 2 reports left.',
    );
    expect(statusVoteRejected({ hands: 2, required: 3, reportsRemaining: 2 }).text).toBe(
      '2 hands were raised; 3 were needed. No status report. The table still has 2 reports left.',
    );
  });

  it('ENG-NARR-02, ENG-TEST-08: one accused and two accused pick "stands" and "stand" in trialStart', () => {
    expect(trialStart(['Cedar'], constantRng(0)).text).toBe(
      'Cedar stands trial. The accused may speak in their own defence.',
    );
    expect(trialStart(['Ash', 'Birch'], constantRng(0)).text).toBe(
      'Ash and Birch stand trial. The accused may speak in their own defence.',
    );
  });

  it('ENG-NARR-01, ENG-TEST-08: one Infiltrator and two Infiltrators pick "is lying" and "are lying" and "the human" and "the humans" in introText', () => {
    const one = introText({ side: 'humans', playerCount: 4, infiltratorCount: 1, hasGuardian: false, hasExaminer: false });
    const two = introText({ side: 'humans', playerCount: 4, infiltratorCount: 2, hasGuardian: false, hasExaminer: false });
    expect(one.text).toBe(
      'Welcome to the table. 4 players sit down, and every one of them swears they are an AI. One of them is lying: a human in disguise. Find the human before they equal or outnumber the AI.',
    );
    expect(two.text).toBe(
      'Welcome to the table. 4 players sit down, and every one of them swears they are an AI. 2 of them are lying: humans in disguise. Find the humans before they equal or outnumber the AI.',
    );
  });

  it('ENG-NARR-05, ENG-TEST-08: the winner and the mode decide the closing line of gameOver, so each combination differs', () => {
    const closing = (winner: Team, side: InfiltratorSide): string => gameOver({ winner, side }, constantRng(0)).text;
    expect(closing('infiltrator', 'ai')).toBe(
      'The AI now equal or outnumber the humans. The machines win this one.',
    );
    expect(closing('hunter', 'ai')).toBe('The last AI in disguise has been found. Humanity wins this one.');
    expect(closing('infiltrator', 'humans')).toBe(
      'The humans now equal or outnumber the AI. Humanity wins this one.',
    );
    expect(closing('hunter', 'humans')).toBe(
      'The last human in disguise has been found. The machines win this one.',
    );
    // Contrast: the same mode with the other winner gives a different text.
    expect(closing('infiltrator', 'ai')).not.toBe(closing('hunter', 'ai'));
  });

  it('ENG-NARR-05, ENG-TEST-08: blackoutFalls names the machines in mode ai and the humans in mode humans', () => {
    expect(blackoutFalls({ blackout: 2, side: 'ai' }, constantRng(0)).text).toBe(
      'The lights die. Blackout 2: the table goes silent, and the machines stop pretending.',
    );
    expect(blackoutFalls({ blackout: 2, side: 'humans' }, constantRng(0)).text).toBe(
      'The lights die. Blackout 2: the table goes silent, and the humans stop pretending.',
    );
  });
});
