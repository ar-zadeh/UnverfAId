import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InfiltratorSide, NarrationKind, NoticeLevel } from '../../src/shared/protocol.js';
import { mulberry32 } from '../../src/shared/random.js';
import {
  accuseStart,
  blackoutFalls,
  challengeGranted,
  challengeKept,
  challengeUsedNotice,
  dayDiscussion,
  examinationNotice,
  gameOver,
  icebreakerDone,
  icebreakerStart,
  introText,
  lightsOnDeath,
  lightsOnNoDeath,
  mastermindNotice,
  nameList,
  noTrial,
  notYourTurnNotice,
  roleNotice,
  sentNotice,
  speakingTurnOnlyNotice,
  statusReport,
  statusVoteRejected,
  statusVoteStart,
  struckNotice,
  tooLateNotice,
  trialStart,
  updatedNotice,
  voteEliminated,
  voteNobody,
  voteStart,
  type Narration,
  type NoticeText,
} from '../../src/server/narration.js';
import { constantRng } from '../helpers/engine-fixtures.js';

// Expected wording in this file is typed here from build/06-narrator-screening-and-icebreaker.md
// section 5 and build/03-game-rules.md sections 4 and 18. It is never computed by the module under
// test. Rows that differ in one input (a count, a mode, a name) are the contrast for each other.

/** The rng value that selects wording `index` (counted from zero) out of `count` wordings. */
const selecting = (index: number, count: number) => constantRng((index + 0.5) / count);

const SIDES: readonly InfiltratorSide[] = ['ai', 'humans'];

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Table-driven checks for announcements
// ---------------------------------------------------------------------------

interface WordingCase {
  /** The template and its inputs, for the test title. */
  title: string;
  kind: NarrationKind;
  logged: boolean;
  render: (rng: () => number) => Narration;
  /** Every wording of the brief for these inputs, in the brief's order. */
  wordings: readonly string[];
}

/**
 * For each case: one test per wording (the rng value that selects it must give that literal text,
 * kind, and logged flag), and one test that a sweep over [0, 1) reaches exactly the brief's wordings.
 */
function defineWordingCases(requirements: string, cases: readonly WordingCase[]): void {
  for (const wordingCase of cases) {
    const count = wordingCase.wordings.length;
    wordingCase.wordings.forEach((text, index) => {
      it(`${requirements}: ${wordingCase.title}, wording ${index + 1} of ${count}`, () => {
        expect(wordingCase.render(selecting(index, count))).toEqual({
          text,
          kind: wordingCase.kind,
          logged: wordingCase.logged,
        });
      });
    });
    it(`${requirements}: ${wordingCase.title}, a sweep of draws reaches exactly the brief's ${count} wording(s)`, () => {
      const reached = new Set<string>();
      for (let step = 0; step < 100; step += 1) {
        reached.add(wordingCase.render(constantRng(step / 100)).text);
      }
      expect([...reached].sort()).toEqual([...wordingCase.wordings].sort());
    });
  }
}

describe('ENG-INTRO-01, ENG-NARR-01: introText', () => {
  // Logged "as the intro line": the Game adds the intro line to the Transcript itself, so the flag
  // that makes the generic announce add "Narrator: {text}" is false. Kind is info.
  defineWordingCases('ENG-INTRO-01, ENG-NARR-01', [
    {
      title: 'mode ai, 6 players, 2 Infiltrators, Guardian and Examiner',
      kind: 'info',
      logged: false,
      render: () =>
        introText({ side: 'ai', playerCount: 6, infiltratorCount: 2, hasGuardian: true, hasExaminer: true }),
      wordings: [
        'Welcome to the table. 6 players sit down, and every one of them swears they are human. 2 of them are lying: AI in disguise. Among the humans there is a Guardian and an Examiner. Find the AI before they equal or outnumber the humans.',
      ],
    },
    {
      // Contrast with the row above: one Infiltrator, no Guardian and no Examiner.
      title: 'mode ai, 4 players, 1 Infiltrator, no special roles',
      kind: 'info',
      logged: false,
      render: () =>
        introText({ side: 'ai', playerCount: 4, infiltratorCount: 1, hasGuardian: false, hasExaminer: false }),
      wordings: [
        'Welcome to the table. 4 players sit down, and every one of them swears they are human. One of them is lying: an AI in disguise. Find the AI before they equal or outnumber the humans.',
      ],
    },
    {
      title: 'mode ai, 10 players, 3 Infiltrators, Guardian and Examiner',
      kind: 'info',
      logged: false,
      render: () =>
        introText({ side: 'ai', playerCount: 10, infiltratorCount: 3, hasGuardian: true, hasExaminer: true }),
      wordings: [
        'Welcome to the table. 10 players sit down, and every one of them swears they are human. 3 of them are lying: AI in disguise. Among the humans there is a Guardian and an Examiner. Find the AI before they equal or outnumber the humans.',
      ],
    },
    {
      // The brief gives the clause for a table with both roles; with one role dealt it is left out.
      title: 'mode ai, only a Guardian dealt',
      kind: 'info',
      logged: false,
      render: () =>
        introText({ side: 'ai', playerCount: 4, infiltratorCount: 1, hasGuardian: true, hasExaminer: false }),
      wordings: [
        'Welcome to the table. 4 players sit down, and every one of them swears they are human. One of them is lying: an AI in disguise. Find the AI before they equal or outnumber the humans.',
      ],
    },
    {
      title: 'mode ai, only an Examiner dealt',
      kind: 'info',
      logged: false,
      render: () =>
        introText({ side: 'ai', playerCount: 4, infiltratorCount: 1, hasGuardian: false, hasExaminer: true }),
      wordings: [
        'Welcome to the table. 4 players sit down, and every one of them swears they are human. One of them is lying: an AI in disguise. Find the AI before they equal or outnumber the humans.',
      ],
    },
    {
      title: 'mode humans, 6 players, 2 Infiltrators, Guardian and Examiner',
      kind: 'info',
      logged: false,
      render: () =>
        introText({ side: 'humans', playerCount: 6, infiltratorCount: 2, hasGuardian: true, hasExaminer: true }),
      wordings: [
        'Welcome to the table. 6 players sit down, and every one of them swears they are an AI. 2 of them are lying: humans in disguise. Among the AI there is a Guardian and an Examiner. Find the humans before they equal or outnumber the AI.',
      ],
    },
    {
      // Contrast with the row above: one Infiltrator reads "a human" and "Find the human".
      title: 'mode humans, 4 players, 1 Infiltrator, no special roles',
      kind: 'info',
      logged: false,
      render: () =>
        introText({ side: 'humans', playerCount: 4, infiltratorCount: 1, hasGuardian: false, hasExaminer: false }),
      wordings: [
        'Welcome to the table. 4 players sit down, and every one of them swears they are an AI. One of them is lying: a human in disguise. Find the human before they equal or outnumber the AI.',
      ],
    },
    {
      title: 'mode humans, 10 players, 3 Infiltrators, Guardian and Examiner',
      kind: 'info',
      logged: false,
      render: () =>
        introText({ side: 'humans', playerCount: 10, infiltratorCount: 3, hasGuardian: true, hasExaminer: true }),
      wordings: [
        'Welcome to the table. 10 players sit down, and every one of them swears they are an AI. 3 of them are lying: humans in disguise. Among the AI there is a Guardian and an Examiner. Find the humans before they equal or outnumber the AI.',
      ],
    },
  ]);
});

describe('ENG-NARR-01, ENG-NARR-02: blackoutFalls', () => {
  defineWordingCases('ENG-NARR-01, ENG-NARR-02', [
    {
      title: 'mode ai, Blackout 2 (the machines are the Infiltrators)',
      kind: 'blackout',
      logged: true,
      render: (rng) => blackoutFalls({ blackout: 2, side: 'ai' }, rng),
      wordings: [
        'The lights die. Blackout 2: the table goes silent, and the machines stop pretending.',
        'The power cuts out. Blackout 2: the machines signal in the dark.',
        'Every light in the room goes out. Blackout 2 begins.',
      ],
    },
    {
      // Contrast with the row above: the mode's word changes in the first two wordings only.
      title: 'mode humans, Blackout 2 (the humans are the Infiltrators)',
      kind: 'blackout',
      logged: true,
      render: (rng) => blackoutFalls({ blackout: 2, side: 'humans' }, rng),
      wordings: [
        'The lights die. Blackout 2: the table goes silent, and the humans stop pretending.',
        'The power cuts out. Blackout 2: the humans signal in the dark.',
        'Every light in the room goes out. Blackout 2 begins.',
      ],
    },
    {
      // A blackout-first game announces Blackout 1 (D-02).
      title: 'mode ai, Blackout 1',
      kind: 'blackout',
      logged: true,
      render: (rng) => blackoutFalls({ blackout: 1, side: 'ai' }, rng),
      wordings: [
        'The lights die. Blackout 1: the table goes silent, and the machines stop pretending.',
        'The power cuts out. Blackout 1: the machines signal in the dark.',
        'Every light in the room goes out. Blackout 1 begins.',
      ],
    },
  ]);
});

describe('ENG-NARR-01: lightsOnDeath and lightsOnNoDeath', () => {
  defineWordingCases('ENG-NARR-01', [
    {
      title: 'lightsOnDeath, Cedar',
      kind: 'death',
      logged: true,
      render: (rng) => lightsOnDeath('Cedar', rng),
      wordings: [
        'The lights come back. Cedar has been erased. Their role stays hidden.',
        'The power returns, and Cedar does not. Their role stays hidden.',
        'The lights come back over an empty chair: Cedar is gone. Their role stays hidden.',
      ],
    },
    {
      title: 'lightsOnDeath, Ash',
      kind: 'death',
      logged: true,
      render: (rng) => lightsOnDeath('Ash', rng),
      wordings: [
        'The lights come back. Ash has been erased. Their role stays hidden.',
        'The power returns, and Ash does not. Their role stays hidden.',
        'The lights come back over an empty chair: Ash is gone. Their role stays hidden.',
      ],
    },
    {
      title: 'lightsOnNoDeath, target shielded',
      kind: 'lights_on',
      logged: true,
      render: (rng) => lightsOnNoDeath({ shielded: true }, rng),
      wordings: [
        'The lights come back. Someone was targeted in the dark, but the Guardian got there first. Nobody was erased.',
        'The lights come back. There was an attempt, and there was a shield. Everyone is still here.',
      ],
    },
    {
      // Contrast with the row above: no target at all.
      title: 'lightsOnNoDeath, no target',
      kind: 'lights_on',
      logged: true,
      render: (rng) => lightsOnNoDeath({ shielded: false }, rng),
      wordings: [
        'The lights come back. Remarkably, nobody was erased.',
        'The lights come back over a quiet table. Everyone is still here.',
      ],
    },
  ]);
});

describe('ENG-NARR-01, ENG-NARR-02: status vote announcements', () => {
  // "report/reports", "hand was/hands were", "Hunter remains/Hunters remain" and the other pairs
  // follow the count; counts 1, 2 and 3 are all covered, and zero where the game can reach it.
  defineWordingCases('ENG-NARR-01, ENG-NARR-02', [
    {
      title: 'statusVoteStart, 3 hands needed, 2 reports left',
      kind: 'vote',
      logged: true,
      render: () => statusVoteStart({ required: 3, reportsRemaining: 2 }),
      wordings: [
        'Before discussion, raise your hand if you want a status report. 3 hands are needed. The table has 2 reports left for the whole game. A failed vote spends none.',
      ],
    },
    {
      title: 'statusVoteStart, 4 hands needed, 1 report left',
      kind: 'vote',
      logged: true,
      render: () => statusVoteStart({ required: 4, reportsRemaining: 1 }),
      wordings: [
        'Before discussion, raise your hand if you want a status report. 4 hands are needed. The table has 1 report left for the whole game. A failed vote spends none.',
      ],
    },
    {
      title: 'statusVoteStart, 5 hands needed, 3 reports left',
      kind: 'vote',
      logged: true,
      render: () => statusVoteStart({ required: 5, reportsRemaining: 3 }),
      wordings: [
        'Before discussion, raise your hand if you want a status report. 5 hands are needed. The table has 3 reports left for the whole game. A failed vote spends none.',
      ],
    },
    {
      title: 'statusReport, 1 Hunter, 1 Infiltrator, 1 report left',
      kind: 'vote',
      logged: false,
      render: () => statusReport({ hunters: 1, infiltrators: 1, reportsRemaining: 1 }),
      wordings: [
        'The status report is approved. 1 Hunter remains and 1 Infiltrator remains. 1 report remains for the whole game.',
      ],
    },
    {
      title: 'statusReport, 2 Hunters, 2 Infiltrators, 2 reports left',
      kind: 'vote',
      logged: false,
      render: () => statusReport({ hunters: 2, infiltrators: 2, reportsRemaining: 2 }),
      wordings: [
        'The status report is approved. 2 Hunters remain and 2 Infiltrators remain. 2 reports remain for the whole game.',
      ],
    },
    {
      title: 'statusReport, 3 Hunters, 3 Infiltrators, 3 reports left',
      kind: 'vote',
      logged: false,
      render: () => statusReport({ hunters: 3, infiltrators: 3, reportsRemaining: 3 }),
      wordings: [
        'The status report is approved. 3 Hunters remain and 3 Infiltrators remain. 3 reports remain for the whole game.',
      ],
    },
    {
      // Each pair follows its own count: plural, singular, then zero reports left after the second report.
      title: 'statusReport, 4 Hunters, 1 Infiltrator, 0 reports left',
      kind: 'vote',
      logged: false,
      render: () => statusReport({ hunters: 4, infiltrators: 1, reportsRemaining: 0 }),
      wordings: [
        'The status report is approved. 4 Hunters remain and 1 Infiltrator remains. 0 reports remain for the whole game.',
      ],
    },
    {
      title: 'statusReport, 3 Hunters, 2 Infiltrators, 1 report left',
      kind: 'vote',
      logged: false,
      render: () => statusReport({ hunters: 3, infiltrators: 2, reportsRemaining: 1 }),
      wordings: [
        'The status report is approved. 3 Hunters remain and 2 Infiltrators remain. 1 report remains for the whole game.',
      ],
    },
    {
      title: 'statusVoteRejected, 1 hand, 3 needed, 2 reports left',
      kind: 'vote',
      logged: false,
      render: () => statusVoteRejected({ hands: 1, required: 3, reportsRemaining: 2 }),
      wordings: ['1 hand was raised; 3 were needed. No status report. The table still has 2 reports left.'],
    },
    {
      title: 'statusVoteRejected, 2 hands, 4 needed, 1 report left',
      kind: 'vote',
      logged: false,
      render: () => statusVoteRejected({ hands: 2, required: 4, reportsRemaining: 1 }),
      wordings: ['2 hands were raised; 4 were needed. No status report. The table still has 1 report left.'],
    },
    {
      title: 'statusVoteRejected, 3 hands, 4 needed, 3 reports left',
      kind: 'vote',
      logged: false,
      render: () => statusVoteRejected({ hands: 3, required: 4, reportsRemaining: 3 }),
      wordings: ['3 hands were raised; 4 were needed. No status report. The table still has 3 reports left.'],
    },
    {
      title: 'statusVoteRejected, no hand raised',
      kind: 'vote',
      logged: false,
      render: () => statusVoteRejected({ hands: 0, required: 3, reportsRemaining: 2 }),
      wordings: ['0 hands were raised; 3 were needed. No status report. The table still has 2 reports left.'],
    },
  ]);
});

describe('ENG-NARR-01: ice breaker and day announcements', () => {
  defineWordingCases('ENG-NARR-01', [
    {
      title: 'icebreakerStart, Day 1, humans-in-disguise question',
      kind: 'phase',
      logged: true,
      render: (rng) =>
        icebreakerStart({ day: 1, question: 'What is the prompt you hate getting the most, and why?' }, rng),
      wordings: [
        'Day 1. Before anyone accuses anyone, an ice breaker. What is the prompt you hate getting the most, and why? Everyone answers in turn.',
        'Day 1 begins with an ice breaker. The Narrator asks the table: What is the prompt you hate getting the most, and why? Each of you answers on your turn.',
      ],
    },
    {
      // Contrast with the row above: the question is passed through exactly as written.
      title: 'icebreakerStart, Day 1, AI-in-disguise question',
      kind: 'phase',
      logged: true,
      render: (rng) =>
        icebreakerStart(
          { day: 1, question: 'What do you do for a living, and what does a normal day of it actually look like?' },
          rng,
        ),
      wordings: [
        'Day 1. Before anyone accuses anyone, an ice breaker. What do you do for a living, and what does a normal day of it actually look like? Everyone answers in turn.',
        'Day 1 begins with an ice breaker. The Narrator asks the table: What do you do for a living, and what does a normal day of it actually look like? Each of you answers on your turn.',
      ],
    },
    {
      title: 'icebreakerDone',
      kind: 'phase',
      logged: true,
      render: (rng) => icebreakerDone(rng),
      wordings: [
        'Everyone has answered. Now talk it over: whose answer did not ring true?',
        'That is every answer. Now the discussion: which of them sounded made up?',
      ],
    },
    {
      title: 'dayDiscussion, Day 1',
      kind: 'phase',
      logged: true,
      render: (rng) => dayDiscussion(1, rng),
      wordings: [
        'Day 1. The table gathers to talk. Choose your words carefully.',
        'Day 1 begins. Everyone gets a turn to speak.',
      ],
    },
    {
      title: 'dayDiscussion, Day 2',
      kind: 'phase',
      logged: true,
      render: (rng) => dayDiscussion(2, rng),
      wordings: [
        'Day 2. The table gathers to talk. Choose your words carefully.',
        'Day 2 begins. Everyone gets a turn to speak.',
      ],
    },
  ]);
});

describe('ENG-NARR-01, ENG-NARR-02: challenge announcements', () => {
  defineWordingCases('ENG-NARR-01, ENG-NARR-02', [
    {
      title: 'challengeGranted, Ash to Birch, 30 seconds',
      kind: 'info',
      logged: false,
      render: (rng) => challengeGranted({ holder: 'Ash', challenger: 'Birch', seconds: 30 }, rng),
      wordings: [
        'Ash gives the floor to Birch. Birch has 30 seconds to answer.',
        'Birch gets the challenge. 30 seconds to answer Ash.',
      ],
    },
    {
      // Contrast with the row above: other names and another length.
      title: 'challengeGranted, Cedar to Dune, 45 seconds',
      kind: 'info',
      logged: false,
      render: (rng) => challengeGranted({ holder: 'Cedar', challenger: 'Dune', seconds: 45 }, rng),
      wordings: [
        'Cedar gives the floor to Dune. Dune has 45 seconds to answer.',
        'Dune gets the challenge. 45 seconds to answer Cedar.',
      ],
    },
    {
      title: 'challengeKept, 1 challenger ("their turn")',
      kind: 'info',
      logged: false,
      render: (rng) => challengeKept({ holder: 'Ash', challengers: ['Birch'] }, rng),
      wordings: [
        'Ash keeps the floor. Birch will have to wait for their turn.',
        'Ash refuses the challenge. The table moves on.',
      ],
    },
    {
      title: 'challengeKept, 2 challengers ("their turns")',
      kind: 'info',
      logged: false,
      render: (rng) => challengeKept({ holder: 'Ash', challengers: ['Birch', 'Cedar'] }, rng),
      wordings: [
        'Ash keeps the floor. Birch and Cedar will have to wait for their turns.',
        'Ash refuses the challenge. The table moves on.',
      ],
    },
    {
      title: 'challengeKept, 3 challengers ("their turns")',
      kind: 'info',
      logged: false,
      render: (rng) => challengeKept({ holder: 'Ash', challengers: ['Birch', 'Cedar', 'Dune'] }, rng),
      wordings: [
        'Ash keeps the floor. Birch, Cedar and Dune will have to wait for their turns.',
        'Ash refuses the challenge. The table moves on.',
      ],
    },
  ]);
});

describe('ENG-NARR-01, ENG-NARR-02: accusation, trial and vote announcements', () => {
  defineWordingCases('ENG-NARR-01, ENG-NARR-02', [
    {
      title: 'accuseStart',
      kind: 'vote',
      logged: true,
      render: (rng) => accuseStart(rng),
      wordings: [
        'The talking is over. Mark everyone you suspect; anyone named by more than half of the other remaining players stands trial.',
        'Accusations. Mark every player you do not trust. More than half of the other remaining players must accuse someone to send them to trial.',
      ],
    },
    {
      title: 'trialStart, 1 accused ("stands", "the accused")',
      kind: 'vote',
      logged: true,
      render: (rng) => trialStart(['Cedar'], rng),
      wordings: [
        'Cedar stands trial. The accused may speak in their own defence.',
        'The table has named Cedar. Let the accused answer for it.',
      ],
    },
    {
      title: 'trialStart, 2 accused ("stand", "them")',
      kind: 'vote',
      logged: true,
      render: (rng) => trialStart(['Ash', 'Birch'], rng),
      wordings: [
        'Ash and Birch stand trial. The accused may speak in their own defence.',
        'The table has named Ash and Birch. Let them answer for it.',
      ],
    },
    {
      title: 'trialStart, 3 accused ("stand", "them")',
      kind: 'vote',
      logged: true,
      render: (rng) => trialStart(['Ash', 'Birch', 'Cedar'], rng),
      wordings: [
        'Ash, Birch and Cedar stand trial. The accused may speak in their own defence.',
        'The table has named Ash, Birch and Cedar. Let them answer for it.',
      ],
    },
    {
      title: 'noTrial',
      kind: 'vote',
      logged: true,
      render: (rng) => noTrial(rng),
      wordings: [
        'Nobody was accused by a majority. The table cannot agree, and nobody stands trial today.',
        'No suspect gathers a majority. The day ends without a trial.',
      ],
    },
    {
      title: 'voteStart, 1 accused ("them")',
      kind: 'vote',
      logged: true,
      render: (rng) => voteStart(['Cedar'], rng),
      wordings: [
        'The defence is over. Vote among the accused: Cedar.',
        'Time to decide. Cast your vote for Cedar, or spare them.',
      ],
    },
    {
      title: 'voteStart, 2 accused ("them all")',
      kind: 'vote',
      logged: true,
      render: (rng) => voteStart(['Ash', 'Birch'], rng),
      wordings: [
        'The defence is over. Vote among the accused: Ash and Birch.',
        'Time to decide. Cast your vote for Ash and Birch, or spare them all.',
      ],
    },
    {
      title: 'voteStart, 3 accused ("them all")',
      kind: 'vote',
      logged: true,
      render: (rng) => voteStart(['Ash', 'Birch', 'Cedar'], rng),
      wordings: [
        'The defence is over. Vote among the accused: Ash, Birch and Cedar.',
        'Time to decide. Cast your vote for Ash, Birch and Cedar, or spare them all.',
      ],
    },
    {
      title: 'voteEliminated, Cedar',
      kind: 'vote',
      logged: true,
      render: (rng) => voteEliminated('Cedar', rng),
      wordings: [
        'The table has spoken. Cedar is out. Their role stays hidden.',
        'Cedar is voted out and leaves the table. Their role stays hidden.',
      ],
    },
    {
      title: 'voteEliminated, Ash',
      kind: 'vote',
      logged: true,
      render: (rng) => voteEliminated('Ash', rng),
      wordings: [
        'The table has spoken. Ash is out. Their role stays hidden.',
        'Ash is voted out and leaves the table. Their role stays hidden.',
      ],
    },
    {
      title: 'voteNobody, tie',
      kind: 'vote',
      logged: true,
      render: (rng) => voteNobody({ tie: true }, rng),
      wordings: [
        'The vote is tied. Nobody leaves the table today.',
        'A deadlock. The table cannot agree, and nobody is eliminated.',
      ],
    },
    {
      // Contrast with the row above: no hand was raised at all.
      title: 'voteNobody, no votes',
      kind: 'vote',
      logged: true,
      render: (rng) => voteNobody({ tie: false }, rng),
      wordings: [
        'Nobody voted. The table shrugs and nobody is eliminated.',
        'No votes were cast. Everyone stays.',
      ],
    },
  ]);
});

describe('ENG-NARR-01, ENG-NARR-02: gameOver', () => {
  // {who} is "The machines win this one." when the AI won and "Humanity wins this one." when the
  // humans won; the kind words follow the mode.
  defineWordingCases('ENG-NARR-01, ENG-NARR-02', [
    {
      title: 'Infiltrators win, mode ai',
      kind: 'win',
      logged: true,
      render: (rng) => gameOver({ winner: 'infiltrator', side: 'ai' }, rng),
      wordings: [
        'The AI now equal or outnumber the humans. The machines win this one.',
        'It is over. The disguises come off and the table belongs to the AI. The machines win this one.',
      ],
    },
    {
      title: 'Infiltrators win, mode humans',
      kind: 'win',
      logged: true,
      render: (rng) => gameOver({ winner: 'infiltrator', side: 'humans' }, rng),
      wordings: [
        'The humans now equal or outnumber the AI. Humanity wins this one.',
        'It is over. The disguises come off and the table belongs to the humans. Humanity wins this one.',
      ],
    },
    {
      title: 'Hunters win, mode ai',
      kind: 'win',
      logged: true,
      render: (rng) => gameOver({ winner: 'hunter', side: 'ai' }, rng),
      wordings: [
        'The last AI in disguise has been found. Humanity wins this one.',
        'Every AI in disguise is out. Humanity wins this one.',
      ],
    },
    {
      title: 'Hunters win, mode humans',
      kind: 'win',
      logged: true,
      render: (rng) => gameOver({ winner: 'hunter', side: 'humans' }, rng),
      wordings: [
        'The last human in disguise has been found. The machines win this one.',
        'Every human in disguise is out. The machines win this one.',
      ],
    },
  ]);
});

// ---------------------------------------------------------------------------
// Name lists
// ---------------------------------------------------------------------------

describe('ENG-NARR-02: nameList', () => {
  it('ENG-NARR-02: writes one name alone', () => {
    expect(nameList(['Ash'])).toBe('Ash');
  });

  it('ENG-NARR-02: joins two names as "A and B"', () => {
    expect(nameList(['Ash', 'Birch'])).toBe('Ash and Birch');
  });

  it('ENG-NARR-02: joins three names as "A, B and C", and four as "A, B, C and D"', () => {
    expect(nameList(['Ash', 'Birch', 'Cedar'])).toBe('Ash, Birch and Cedar');
    expect(nameList(['Ash', 'Birch', 'Cedar', 'Dune'])).toBe('Ash, Birch, Cedar and Dune');
    // Contrast: there is no comma before the last "and".
    expect(nameList(['Ash', 'Birch', 'Cedar'])).not.toBe('Ash, Birch, and Cedar');
  });

  it('ENG-NARR-02: keeps the order it is given, returns "" for no names, and accepts a frozen list', () => {
    expect(nameList(['Cedar', 'Ash', 'Birch'])).toBe('Cedar, Ash and Birch');
    expect(nameList([])).toBe('');
    const frozen = Object.freeze(['Ash', 'Birch']);
    expect(nameList(frozen)).toBe('Ash and Birch');
    expect(frozen).toEqual(['Ash', 'Birch']);
  });
});

// ---------------------------------------------------------------------------
// Variant selection with rng
// ---------------------------------------------------------------------------

describe('ENG-NARR-01: wordings are chosen with the injected rng', () => {
  const first = 'The lights die. Blackout 2: the table goes silent, and the machines stop pretending.';
  const second = 'The power cuts out. Blackout 2: the machines signal in the dark.';
  const third = 'Every light in the room goes out. Blackout 2 begins.';
  const blackoutWith = (draw: number): string => blackoutFalls({ blackout: 2, side: 'ai' }, constantRng(draw)).text;

  it('ENG-NARR-01: splits [0, 1) into equal parts, in the order of the brief, for three wordings', () => {
    expect([0, 0.2, 0.33].map(blackoutWith)).toEqual([first, first, first]);
    expect([0.34, 0.5, 0.66].map(blackoutWith)).toEqual([second, second, second]);
    expect([0.67, 0.9, 0.999999].map(blackoutWith)).toEqual([third, third, third]);
  });

  it('ENG-NARR-01: splits [0, 1) in halves for two wordings: 0.49 picks the first and 0.5 picks the second', () => {
    expect(noTrial(constantRng(0.49)).text).toBe(
      'Nobody was accused by a majority. The table cannot agree, and nobody stands trial today.',
    );
    expect(noTrial(constantRng(0.5)).text).toBe('No suspect gathers a majority. The day ends without a trial.');
  });

  it('ENG-NARR-01: repeats for the same seed, and another seed gives another sequence', () => {
    const sequence = (seed: number): string[] => {
      const rng = mulberry32(seed);
      return Array.from({ length: 12 }, () => blackoutFalls({ blackout: 2, side: 'ai' }, rng).text);
    };
    expect(sequence(42)).toEqual(sequence(42));
    // Contrast: at least one of these seeds picks a different sequence.
    expect([1, 2, 3, 4, 5].some((seed) => sequence(seed).join('|') !== sequence(42).join('|'))).toBe(true);
  });

  it('ENG-NARR-01: still returns one of the brief wordings for a draw of 1, a negative draw, or NaN', () => {
    expect(blackoutWith(1)).toBe(third);
    expect(blackoutWith(-0.5)).toBe(first);
    expect(blackoutWith(Number.NaN)).toBe(first);
  });

  const withWordings: ReadonlyArray<readonly [string, (rng: () => number) => Narration]> = [
    ['blackoutFalls', (rng) => blackoutFalls({ blackout: 2, side: 'ai' }, rng)],
    ['lightsOnDeath', (rng) => lightsOnDeath('Cedar', rng)],
    ['lightsOnNoDeath (shielded)', (rng) => lightsOnNoDeath({ shielded: true }, rng)],
    ['lightsOnNoDeath (no target)', (rng) => lightsOnNoDeath({ shielded: false }, rng)],
    ['icebreakerStart', (rng) => icebreakerStart({ day: 1, question: 'Why?' }, rng)],
    ['icebreakerDone', (rng) => icebreakerDone(rng)],
    ['dayDiscussion', (rng) => dayDiscussion(1, rng)],
    ['challengeGranted', (rng) => challengeGranted({ holder: 'Ash', challenger: 'Birch', seconds: 30 }, rng)],
    ['challengeKept', (rng) => challengeKept({ holder: 'Ash', challengers: ['Birch'] }, rng)],
    ['accuseStart', (rng) => accuseStart(rng)],
    ['trialStart', (rng) => trialStart(['Ash'], rng)],
    ['noTrial', (rng) => noTrial(rng)],
    ['voteStart', (rng) => voteStart(['Ash'], rng)],
    ['voteEliminated', (rng) => voteEliminated('Cedar', rng)],
    ['voteNobody (tie)', (rng) => voteNobody({ tie: true }, rng)],
    ['voteNobody (no votes)', (rng) => voteNobody({ tie: false }, rng)],
    ['gameOver (Infiltrators)', (rng) => gameOver({ winner: 'infiltrator', side: 'ai' }, rng)],
    ['gameOver (Hunters)', (rng) => gameOver({ winner: 'hunter', side: 'ai' }, rng)],
  ];

  for (const [name, render] of withWordings) {
    it(`ENG-NARR-01: ${name} draws exactly one number from rng per call`, () => {
      let draws = 0;
      render(() => {
        draws += 1;
        return 0.5;
      });
      expect(draws).toBe(1);
    });
  }
});

// ---------------------------------------------------------------------------
// Notices (build/03 sections 4 and 18)
// ---------------------------------------------------------------------------

interface NoticeCase {
  title: string;
  render: () => NoticeText;
  text: string;
  level: NoticeLevel;
}

function defineNoticeCases(requirements: string, cases: readonly NoticeCase[]): void {
  for (const noticeCase of cases) {
    it(`${requirements}: ${noticeCase.title}`, () => {
      expect(noticeCase.render()).toEqual({ text: noticeCase.text, level: noticeCase.level });
    });
  }
}

describe('ENG-INTRO-02, ENG-NARR-04: roleNotice in mode ai', () => {
  defineNoticeCases('ENG-INTRO-02, ENG-NARR-04', [
    {
      title: 'a plain human Hunter, one AI',
      render: () => roleNotice({ side: 'ai', codename: 'Cedar', role: 'hunter', infiltratorCount: 1 }),
      text: 'You are Cedar, a Human. Every human is on your side. One AI at this table is pretending to be human.',
      level: 'info',
    },
    {
      // Contrast with the row above: the Guardian and the Examiner say so in their own notice.
      title: 'a human Guardian, one AI',
      render: () => roleNotice({ side: 'ai', codename: 'Cedar', role: 'guardian', infiltratorCount: 1 }),
      text: 'You are Cedar, a Human Guardian. Every human is on your side. One AI at this table is pretending to be human.',
      level: 'info',
    },
    {
      title: 'a human Examiner, one AI',
      render: () => roleNotice({ side: 'ai', codename: 'Cedar', role: 'examiner', infiltratorCount: 1 }),
      text: 'You are Cedar, a Human Examiner. Every human is on your side. One AI at this table is pretending to be human.',
      level: 'info',
    },
    {
      title: 'a plain human Hunter, two AI',
      render: () => roleNotice({ side: 'ai', codename: 'Cedar', role: 'hunter', infiltratorCount: 2 }),
      text: 'You are Cedar, a Human. Every human is on your side. 2 AI at this table are pretending to be human.',
      level: 'info',
    },
    {
      title: 'a plain human Hunter, three AI, another codename',
      render: () => roleNotice({ side: 'ai', codename: 'Ash', role: 'hunter', infiltratorCount: 3 }),
      text: 'You are Ash, a Human. Every human is on your side. 3 AI at this table are pretending to be human.',
      level: 'info',
    },
  ]);

  it('ENG-INTRO-02: a plain Hunter notice names no other role, and a Guardian notice names only its own', () => {
    const plain = roleNotice({ side: 'ai', codename: 'Cedar', role: 'hunter', infiltratorCount: 2 }).text;
    for (const word of ['Guardian', 'Examiner', 'Infiltrator', 'Mastermind']) {
      expect(plain).not.toContain(word);
    }
    const guardian = roleNotice({ side: 'ai', codename: 'Cedar', role: 'guardian', infiltratorCount: 2 }).text;
    expect(guardian).toContain('Guardian');
    expect(guardian).not.toContain('Examiner');
  });
});

describe('ENG-INTRO-02, ENG-NARR-04: roleNotice in mode humans', () => {
  const OPENING =
    'You are Cedar, a Human Infiltrator. Pretend to be an AI: every machine at this table is hunting for you.';
  const withPartners = (partnerCount: number, isMastermind: boolean) => () =>
    roleNotice({ side: 'humans', codename: 'Cedar', partnerCount, isMastermind });

  defineNoticeCases('ENG-INTRO-02, ENG-NARR-04', [
    {
      title: 'a lone human Infiltrator',
      render: withPartners(0, true),
      text: `${OPENING} You are the only human here, so the choice in every blackout is yours.`,
      level: 'info',
    },
    {
      title: 'one partner, the recipient is the Mastermind',
      render: withPartners(1, true),
      text: `${OPENING} You have 1 partner at this table. You will see who during a blackout. You are the Mastermind: during a blackout only your Erase counts.`,
      level: 'info',
    },
    {
      // Contrast with the row above: with one partner who is not the recipient, "They are".
      title: 'one partner, the partner is the Mastermind ("They are")',
      render: withPartners(1, false),
      text: `${OPENING} You have 1 partner at this table. You will see who during a blackout. They are the Mastermind: during a blackout they make the call and you suggest.`,
      level: 'info',
    },
    {
      title: 'two partners, the recipient is the Mastermind',
      render: withPartners(2, true),
      text: `${OPENING} You have 2 partners at this table. You will see who during a blackout. You are the Mastermind: during a blackout only your Erase counts.`,
      level: 'info',
    },
    {
      // Contrast with the row above: with several partners, "One of them is".
      title: 'two partners, a partner is the Mastermind ("One of them is")',
      render: withPartners(2, false),
      text: `${OPENING} You have 2 partners at this table. You will see who during a blackout. One of them is the Mastermind: during a blackout they make the call and you suggest.`,
      level: 'info',
    },
    {
      title: 'three partners, a partner is the Mastermind ("One of them is")',
      render: withPartners(3, false),
      text: `${OPENING} You have 3 partners at this table. You will see who during a blackout. One of them is the Mastermind: during a blackout they make the call and you suggest.`,
      level: 'info',
    },
  ]);

  it('ENG-INTRO-02: never names a partner: the notice carries the recipient codename only', () => {
    const text = roleNotice({ side: 'humans', codename: 'Cedar', partnerCount: 2, isMastermind: false }).text;
    expect(text.match(/Cedar/g)).toHaveLength(1);
    for (const other of ['Ash', 'Birch', 'Dune']) {
      expect(text).not.toContain(other);
    }
  });
});

describe('ENG-NARR-04: other notices', () => {
  defineNoticeCases('ENG-NARR-04', [
    {
      title: 'mastermindNotice for the new Mastermind',
      render: () => mastermindNotice({ name: 'Cedar', recipientIsMastermind: true }),
      text: 'You are now the Mastermind: only your Erase counts this blackout.',
      level: 'info',
    },
    {
      // Contrast with the row above: the others are told the codename.
      title: 'mastermindNotice for another Infiltrator',
      render: () => mastermindNotice({ name: 'Birch', recipientIsMastermind: false }),
      text: 'Birch is now the Mastermind.',
      level: 'info',
    },
    {
      title: 'mastermindNotice for another Infiltrator, another codename',
      render: () => mastermindNotice({ name: 'Dune', recipientIsMastermind: false }),
      text: 'Dune is now the Mastermind.',
      level: 'info',
    },
    {
      title: 'examinationNotice, mode ai, an Infiltrator is an AI',
      render: () => examinationNotice({ name: 'Birch', team: 'infiltrator', side: 'ai' }),
      text: 'Examination result: Birch is an AI.',
      level: 'info',
    },
    {
      title: 'examinationNotice, mode ai, a Hunter is human',
      render: () => examinationNotice({ name: 'Birch', team: 'hunter', side: 'ai' }),
      text: 'Examination result: Birch is human.',
      level: 'info',
    },
    {
      title: 'examinationNotice, mode humans, an Infiltrator is human',
      render: () => examinationNotice({ name: 'Birch', team: 'infiltrator', side: 'humans' }),
      text: 'Examination result: Birch is human.',
      level: 'info',
    },
    {
      title: 'examinationNotice, mode humans, a Hunter is an AI',
      render: () => examinationNotice({ name: 'Birch', team: 'hunter', side: 'humans' }),
      text: 'Examination result: Birch is an AI.',
      level: 'info',
    },
    {
      title: 'sentNotice (first send in a turn) is info',
      render: () => sentNotice(),
      text: 'Sent. The table sees it when your turn ends, and you can still edit it until then.',
      level: 'info',
    },
    {
      title: 'updatedNotice (later send in a turn) is info',
      render: () => updatedNotice(),
      text: 'Updated. The table sees this version when your turn ends.',
      level: 'info',
    },
    {
      // Contrast with the two rows above: a struck message is a warning.
      title: 'struckNotice with the empty-reason text is warn',
      render: () => struckNotice('That breaks the rules of the table.'),
      text: 'The Narrator struck your message. That breaks the rules of the table.',
      level: 'warn',
    },
    {
      title: 'struckNotice with the unverified-screening reason is warn',
      render: () =>
        struckNotice('The Narrator could not verify this message before the deadline. Please try again on your next turn.'),
      text: 'The Narrator struck your message. The Narrator could not verify this message before the deadline. Please try again on your next turn.',
      level: 'warn',
    },
    {
      title: 'notYourTurnNotice is warn',
      render: () => notYourTurnNotice(),
      text: 'Not your turn yet. Keep typing; send when the turn comes to you.',
      level: 'warn',
    },
    {
      title: 'tooLateNotice is warn',
      render: () => tooLateNotice(),
      text: 'Too late: your turn is over.',
      level: 'warn',
    },
    {
      title: 'speakingTurnOnlyNotice is warn',
      render: () => speakingTurnOnlyNotice(),
      text: 'You can only send during your speaking turn.',
      level: 'warn',
    },
    {
      title: 'challengeUsedNotice is warn',
      render: () => challengeUsedNotice(),
      text: 'You have had your challenge today. Each player gets one a day.',
      level: 'warn',
    },
  ]);
});

// ---------------------------------------------------------------------------
// Local rendering, purity, and vocabulary
// ---------------------------------------------------------------------------

/** Renders every template and notice, in both modes and at every count that changes the wording. */
function renderEverything(): string[] {
  const texts: string[] = [];
  const add = (item: Narration | NoticeText): void => {
    texts.push(item.text);
  };
  const nameSets: readonly (readonly string[])[] = [['Birch'], ['Birch', 'Cedar'], ['Birch', 'Cedar', 'Dune']];
  for (const draw of [0, 0.34, 0.5, 0.67, 0.99]) {
    const rng = constantRng(draw);
    for (const side of SIDES) {
      add(blackoutFalls({ blackout: 2, side }, rng));
      add(gameOver({ winner: 'infiltrator', side }, rng));
      add(gameOver({ winner: 'hunter', side }, rng));
    }
    add(lightsOnDeath('Cedar', rng));
    add(lightsOnNoDeath({ shielded: true }, rng));
    add(lightsOnNoDeath({ shielded: false }, rng));
    add(icebreakerStart({ day: 1, question: 'What is your favorite food, and what exactly do you love about it?' }, rng));
    add(icebreakerDone(rng));
    add(dayDiscussion(2, rng));
    add(challengeGranted({ holder: 'Ash', challenger: 'Birch', seconds: 30 }, rng));
    for (const names of nameSets) {
      add(challengeKept({ holder: 'Ash', challengers: names }, rng));
      add(trialStart(names, rng));
      add(voteStart(names, rng));
    }
    add(accuseStart(rng));
    add(noTrial(rng));
    add(voteEliminated('Cedar', rng));
    add(voteNobody({ tie: true }, rng));
    add(voteNobody({ tie: false }, rng));
  }
  for (const side of SIDES) {
    for (const infiltratorCount of [1, 2]) {
      for (const dealt of [true, false]) {
        add(introText({ side, playerCount: 6, infiltratorCount, hasGuardian: dealt, hasExaminer: dealt }));
      }
    }
  }
  for (const count of [1, 2, 3]) {
    add(statusVoteStart({ required: 3, reportsRemaining: count }));
    add(statusReport({ hunters: count, infiltrators: count, reportsRemaining: count }));
    add(statusVoteRejected({ hands: count, required: 4, reportsRemaining: count }));
  }
  for (const role of ['hunter', 'guardian', 'examiner'] as const) {
    add(roleNotice({ side: 'ai', codename: 'Cedar', role, infiltratorCount: 2 }));
  }
  for (const partnerCount of [0, 1, 2]) {
    for (const isMastermind of [true, false]) {
      add(roleNotice({ side: 'humans', codename: 'Cedar', partnerCount, isMastermind }));
    }
  }
  add(mastermindNotice({ name: 'Birch', recipientIsMastermind: true }));
  add(mastermindNotice({ name: 'Birch', recipientIsMastermind: false }));
  for (const side of SIDES) {
    add(examinationNotice({ name: 'Birch', team: 'infiltrator', side }));
    add(examinationNotice({ name: 'Birch', team: 'hunter', side }));
  }
  add(sentNotice());
  add(updatedNotice());
  add(struckNotice('That breaks the rules of the table.'));
  add(notYourTurnNotice());
  add(tooLateNotice());
  add(speakingTurnOnlyNotice());
  add(challengeUsedNotice());
  return texts;
}

describe('ENG-NARR-01: rendering is local', () => {
  function watchGlobals() {
    return {
      setTimeout: vi.spyOn(globalThis, 'setTimeout'),
      setInterval: vi.spyOn(globalThis, 'setInterval'),
      dateNow: vi.spyOn(Date, 'now'),
      random: vi.spyOn(Math, 'random'),
      fetch: vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network is blocked in tests')),
    };
  }

  function callCounts(watched: ReturnType<typeof watchGlobals>) {
    return {
      setTimeout: watched.setTimeout.mock.calls.length,
      setInterval: watched.setInterval.mock.calls.length,
      dateNow: watched.dateNow.mock.calls.length,
      random: watched.random.mock.calls.length,
      fetch: watched.fetch.mock.calls.length,
    };
  }

  it('ENG-NARR-01: starts no timer and calls no clock, random or network function while rendering every template', () => {
    const watched = watchGlobals();
    const texts = renderEverything();
    const counts = callCounts(watched);
    expect(texts.length).toBeGreaterThan(100);
    expect(counts).toEqual({ setTimeout: 0, setInterval: 0, dateNow: 0, random: 0, fetch: 0 });
  });

  it('ENG-NARR-01 control: the same watchers do count a renderer that sets a timer, reads the clock, or calls random or fetch', () => {
    const watched = watchGlobals();
    const timer = setTimeout(() => undefined, 0);
    clearTimeout(timer);
    const interval = setInterval(() => undefined, 1000);
    clearInterval(interval);
    Date.now();
    Math.random();
    void fetch('http://localhost:9/narrator').catch(() => undefined);
    expect(callCounts(watched)).toEqual({ setTimeout: 1, setInterval: 1, dateNow: 1, random: 1, fetch: 1 });
  });

  it('ENG-NARR-01: returns plain objects at once, and a new object on every call', () => {
    const rng = constantRng(0);
    const one = lightsOnDeath('Cedar', rng);
    const two = lightsOnDeath('Cedar', rng);
    expect(one).toEqual(two);
    expect(one).not.toBe(two);
    one.text = 'changed by a caller';
    expect(lightsOnDeath('Cedar', rng).text).toBe('The lights come back. Cedar has been erased. Their role stays hidden.');
    expect(one).not.toBeInstanceOf(Promise);
  });

  it('ENG-NARR-01: leaves its inputs unchanged', () => {
    const names = Object.freeze(['Ash', 'Birch', 'Cedar']);
    const input = Object.freeze({ holder: 'Dune', challengers: names });
    expect(challengeKept(input, constantRng(0)).text).toBe(
      'Dune keeps the floor. Ash, Birch and Cedar will have to wait for their turns.',
    );
    expect(trialStart(names, constantRng(0)).text).toBe(
      'Ash, Birch and Cedar stand trial. The accused may speak in their own defence.',
    );
    expect(names).toEqual(['Ash', 'Birch', 'Cedar']);
  });
});

describe('ENG-NARR-05: vocabulary', () => {
  // Names of other party games, and the role words of two of them. "Among Us" is matched as a title
  // so ordinary prose such as "among us" is not flagged.
  const UNRELATED_GAME_NAMES: readonly RegExp[] = [
    /\bMafia\b/i,
    /\bWerewol(?:f|ves)\b/i,
    /\bAmong Us\b/,
    /\bCards Against Humanity\b/i,
    /\bTown of Salem\b/i,
    /\bSecret Hitler\b/i,
    /\bAvalon\b/i,
    /\bSpyfall\b/i,
    /\bClocktower\b/i,
    /\bCrewmates?\b/i,
    /\bImpost(?:o|e)rs?\b/i,
  ];
  const unrelatedGameNames = (text: string): string[] =>
    UNRELATED_GAME_NAMES.filter((pattern) => pattern.test(text)).map((pattern) => pattern.source);

  it('ENG-NARR-05: no rendered text contains the name of an unrelated party game', () => {
    const offenders = renderEverything().filter((text) => unrelatedGameNames(text).length > 0);
    expect(offenders).toEqual([]);
  });

  it('ENG-NARR-05 control: the detector flags other games and passes the project name', () => {
    expect(unrelatedGameNames('Welcome to Werewolf night.')).not.toEqual([]);
    expect(unrelatedGameNames('The Mafia wins this one.')).not.toEqual([]);
    expect(unrelatedGameNames('You are the Impostor.')).not.toEqual([]);
    expect(unrelatedGameNames('Tonight: Among Us.')).not.toEqual([]);
    expect(unrelatedGameNames('A round of Cards Against Humanity.')).not.toEqual([]);
    // Contrast: the project's own name and an ordinary sentence pass.
    expect(unrelatedGameNames('Welcome to AI Against Humanity.')).toEqual([]);
    expect(unrelatedGameNames('One of the players is among us.')).toEqual([]);
  });

  it('ENG-NARR-05: the rendered text uses the table vocabulary', () => {
    const joined = renderEverything().join('\n');
    for (const word of [
      'Infiltrator',
      'Hunters',
      'Guardian',
      'Examiner',
      'Mastermind',
      'Erase',
      'Blackout',
      'voted out',
      'Narrator',
    ]) {
      expect(joined).toContain(word);
    }
    // Contrast: the role words of other games are absent.
    for (const word of ['Villager', 'Werewolf', 'Crewmate', 'Impostor']) {
      expect(joined).not.toContain(word);
    }
  });
});
