import { describe, expect, it } from 'vitest';
import {
  Transcript,
  type TranscriptEntry,
  type TranscriptSeat,
} from '../../src/server/transcript.js';

// Literal examples. Every expected line is typed from build/05-ai-players-and-prompts.md section 6
// (the line formats), build/03-game-rules.md sections 5, 11, 12, 13, 14.5 and 17 (what each seat may
// know), and the ENG-TRANS requirements. None of them is produced by the Transcript itself.
//
// The table is the 'ai' mode shape: two AI Infiltrators, a human Examiner, a human Guardian and two
// plain human Hunters. The Transcript never learns which seats are human, only each seat's role.

const ASH = 0;
const BIRCH = 1;
const CEDAR = 2;
const DUNE = 3;
const EMBER = 4;
const FLINT = 5;

const ROSTER: readonly TranscriptSeat[] = [
  { seat: ASH, codename: 'Ash', role: 'hunter' },
  { seat: BIRCH, codename: 'Birch', role: 'infiltrator' },
  { seat: CEDAR, codename: 'Cedar', role: 'examiner' },
  { seat: DUNE, codename: 'Dune', role: 'hunter' },
  { seat: EMBER, codename: 'Ember', role: 'infiltrator' },
  { seat: FLINT, codename: 'Flint', role: 'guardian' },
];

/** A table with three Infiltrators (seats 0, 2 and 4), for the ally lists. */
const TRIO_ROSTER: readonly TranscriptSeat[] = [
  { seat: 0, codename: 'Ash', role: 'infiltrator' },
  { seat: 1, codename: 'Birch', role: 'hunter' },
  { seat: 2, codename: 'Cedar', role: 'infiltrator' },
  { seat: 3, codename: 'Dune', role: 'hunter' },
  { seat: 4, codename: 'Ember', role: 'infiltrator' },
];

function fresh(): Transcript {
  return new Transcript(ROSTER);
}

/** The lines of a log, joined the way `renderFor` joins them. */
function joined(...lines: string[]): string {
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// ENG-TRANS-01: line formats
// ---------------------------------------------------------------------------

describe('ENG-TRANS-01: intro, phase header and narration lines', () => {
  it('ENG-TRANS-01: the intro is the Narrator text on its own line, and a narration entry adds the Narrator prefix', () => {
    const intro = fresh();
    intro.addIntro('Welcome to the table.');
    const narration = fresh();
    narration.addNarration('Welcome to the table.');

    expect(intro.renderFor(ASH)).toBe('Welcome to the table.');
    expect(narration.renderFor(ASH)).toBe('Narrator: Welcome to the table.');
  });

  it('ENG-TRANS-01: a narration line reads Narrator: {text}', () => {
    const t = fresh();
    t.addNarration('The lights die. Blackout 2: the table goes silent, and the machines stop pretending.');

    expect(t.renderFor(FLINT)).toBe(
      'Narrator: The lights die. Blackout 2: the table goes silent, and the machines stop pretending.',
    );
  });

  it('ENG-TRANS-01: a phase header is a blank line then --- Day {n} --- or --- Blackout {n} ---', () => {
    const t = fresh();
    t.addIntro('Welcome.');
    t.addPhase('day', 1);
    t.addPhase('blackout', 2);
    t.addPhase('day', 2);

    expect(t.renderFor(ASH)).toBe(
      joined('Welcome.', '', '--- Day 1 ---', '', '--- Blackout 2 ---', '', '--- Day 2 ---'),
    );
  });

  it('ENG-TRANS-01: an empty log renders as empty text, and one entry makes it non-empty', () => {
    const t = fresh();
    expect(t.renderFor(ASH)).toBe('');

    t.addIntro('Welcome.');
    expect(t.renderFor(ASH)).toBe('Welcome.');
  });
});

describe('ENG-TRANS-01: say lines', () => {
  it('ENG-TRANS-01: a message reads {name}: "{text}", and its speaker reads {name} (you)', () => {
    const t = fresh();
    t.addSay({ seat: CEDAR, outcome: 'said', text: 'I was in the kitchen' });

    expect(t.renderFor(ASH)).toBe('Cedar: "I was in the kitchen"');
    expect(t.renderFor(CEDAR)).toBe('Cedar (you): "I was in the kitchen"');
  });

  it('ENG-TRANS-01: a struck message reads [message struck by the Narrator for breaking the rules], with (you) for its speaker', () => {
    const t = fresh();
    t.addSay({ seat: CEDAR, outcome: 'struck' });

    expect(t.renderFor(ASH)).toBe('Cedar: [message struck by the Narrator for breaking the rules]');
    expect(t.renderFor(CEDAR)).toBe(
      'Cedar (you): [message struck by the Narrator for breaking the rules]',
    );
  });

  it('ENG-TRANS-01: a turn with nothing sent reads (said nothing), with (you) for its speaker', () => {
    const t = fresh();
    t.addSay({ seat: CEDAR, outcome: 'silent' });

    expect(t.renderFor(ASH)).toBe('Cedar: (said nothing)');
    expect(t.renderFor(CEDAR)).toBe('Cedar (you): (said nothing)');
  });

  it('ENG-TRANS-01: only the speaker is marked (you); a viewer who spoke elsewhere in the log is not marked on this line', () => {
    const t = fresh();
    t.addSay({ seat: ASH, outcome: 'said', text: 'first' });
    t.addSay({ seat: CEDAR, outcome: 'said', text: 'second' });

    expect(t.renderFor(ASH)).toBe(joined('Ash (you): "first"', 'Cedar: "second"'));
    expect(t.renderFor(CEDAR)).toBe(joined('Ash: "first"', 'Cedar (you): "second"'));
  });

  it.each([
    {
      label: 'an ice breaker answer',
      occasion: { kind: 'icebreaker' } as const,
      others: 'Cedar (answering the ice breaker): "I sell insurance"',
      own: 'Cedar (you) (answering the ice breaker): "I sell insurance"',
    },
    {
      label: 'a trial defence',
      occasion: { kind: 'defence' } as const,
      others: 'Cedar (defending): "I sell insurance"',
      own: 'Cedar (you) (defending): "I sell insurance"',
    },
    {
      label: 'a challenge answer',
      occasion: { kind: 'challenge', holderSeat: ASH } as const,
      others: 'Cedar (challenge, answering Ash): "I sell insurance"',
      own: 'Cedar (you) (challenge, answering Ash): "I sell insurance"',
    },
    {
      label: 'a plain discussion turn',
      occasion: { kind: 'discussion' } as const,
      others: 'Cedar: "I sell insurance"',
      own: 'Cedar (you): "I sell insurance"',
    },
  ])('ENG-TRANS-01: $label gets its suffix after the name and after (you)', ({ occasion, others, own }) => {
    const t = fresh();
    t.addSay({ seat: CEDAR, outcome: 'said', text: 'I sell insurance', occasion });

    expect(t.renderFor(DUNE)).toBe(others);
    expect(t.renderFor(CEDAR)).toBe(own);
  });

  it('ENG-TRANS-01: the suffix also applies to a struck or silent turn, and the holder named in it is not marked (you)', () => {
    const t = fresh();
    t.addSay({ seat: CEDAR, outcome: 'struck', occasion: { kind: 'defence' } });
    t.addSay({ seat: DUNE, outcome: 'silent', occasion: { kind: 'challenge', holderSeat: ASH } });

    expect(t.renderFor(ASH)).toBe(
      joined(
        'Cedar (defending): [message struck by the Narrator for breaking the rules]',
        'Dune (challenge, answering Ash): (said nothing)',
      ),
    );
  });

  it('ENG-TRANS-01: a struck or silent turn logs no text even when a caller passes some', () => {
    const struck = fresh();
    // @ts-expect-error a struck turn has no text field, so TypeScript refuses this call
    struck.addSay({ seat: CEDAR, outcome: 'struck', text: 'SECRET_STRUCK_TEXT' });
    const said = fresh();
    said.addSay({ seat: CEDAR, outcome: 'said', text: 'SECRET_STRUCK_TEXT' });

    expect(struck.renderFor(ASH)).toBe(
      'Cedar: [message struck by the Narrator for breaking the rules]',
    );
    expect(JSON.stringify(struck.entries())).not.toContain('SECRET_STRUCK_TEXT');
    // Positive control: a message that was said does carry its text.
    expect(said.renderFor(ASH)).toContain('SECRET_STRUCK_TEXT');
  });
});

describe('ENG-TRANS-01: challenge lines', () => {
  it.each([
    {
      label: 'three hands, floor kept',
      handSeats: [ASH, BIRCH, CEDAR],
      grantedTo: null,
      line: '  Ash, Birch and Cedar raised their hands to challenge Dune. Dune kept the floor.',
    },
    {
      label: 'two hands, floor given',
      handSeats: [ASH, BIRCH],
      grantedTo: BIRCH,
      line: '  Ash and Birch raised their hands to challenge Dune. Dune gave the floor to Birch.',
    },
    {
      label: 'one hand, floor kept',
      handSeats: [ASH],
      grantedTo: null,
      line: '  Ash raised a hand to challenge Dune. Dune kept the floor.',
    },
    {
      label: 'one hand, floor given',
      handSeats: [ASH],
      grantedTo: ASH,
      line: '  Ash raised a hand to challenge Dune. Dune gave the floor to Ash.',
    },
  ])('ENG-TRANS-01: $label', ({ handSeats, grantedTo, line }) => {
    const t = fresh();
    t.addChallenge({ holderSeat: DUNE, handSeats, grantedTo });

    expect(t.renderFor(FLINT)).toBe(line);
  });

  it('ENG-TRANS-01: hands are listed in ascending seat order whatever order they were given in', () => {
    const t = fresh();
    t.addChallenge({ holderSeat: DUNE, handSeats: [CEDAR, ASH, BIRCH], grantedTo: null });

    expect(t.renderFor(FLINT)).toBe(
      '  Ash, Birch and Cedar raised their hands to challenge Dune. Dune kept the floor.',
    );
  });
});

describe('ENG-TRANS-01: thumbs and blackout pick lines', () => {
  it('ENG-TRANS-01: thumbs read {name} gave thumbs up. or thumbs down. with two leading spaces', () => {
    const t = fresh();
    t.addThumbs(ASH, 'thumbs_up');
    t.addThumbs(DUNE, 'thumbs_down');

    expect(t.renderFor(FLINT)).toBe(joined('  Ash gave thumbs up.', '  Dune gave thumbs down.'));
  });

  it('ENG-TRANS-01: the Mastermind selected a target and a partner suggested one', () => {
    const t = fresh();
    t.addBlackoutPick({ seat: BIRCH, targetSeat: CEDAR, mastermind: true });
    t.addBlackoutPick({ seat: EMBER, targetSeat: CEDAR, mastermind: false });

    expect(t.renderFor(BIRCH)).toBe(
      joined('  Birch selected Cedar to erase.', '  Ember suggested Cedar to erase.'),
    );
  });
});

describe('ENG-TRANS-01: accusation lines', () => {
  it('ENG-TRANS-01: a majority puts a player on trial: summary, accusers per accused player, and the On trial line', () => {
    const t = fresh();
    t.addAccusations({
      tallies: [
        { seat: ASH, accusers: [BIRCH, CEDAR, DUNE, EMBER], eligible: 5, onTrial: true },
        { seat: BIRCH, accusers: [], eligible: 5, onTrial: false },
        { seat: CEDAR, accusers: [], eligible: 5, onTrial: false },
        { seat: DUNE, accusers: [FLINT], eligible: 5, onTrial: false },
        { seat: EMBER, accusers: [], eligible: 5, onTrial: false },
        { seat: FLINT, accusers: [], eligible: 5, onTrial: false },
      ],
      suspects: [ASH],
    });

    expect(t.renderFor(FLINT)).toBe(
      joined(
        'Accusations: Ash 4/5 ON TRIAL; Dune 1/5',
        '  Ash was accused by Birch, Cedar, Dune, Ember.',
        '  Dune was accused by Flint.',
        'On trial: Ash.',
      ),
    );
  });

  it('ENG-TRANS-01: three players on trial are joined as A, B and C', () => {
    const t = fresh();
    t.addAccusations({
      tallies: [
        { seat: ASH, accusers: [BIRCH, CEDAR, DUNE], eligible: 5, onTrial: true },
        { seat: DUNE, accusers: [ASH, BIRCH, EMBER], eligible: 5, onTrial: true },
        { seat: EMBER, accusers: [ASH, CEDAR, DUNE], eligible: 5, onTrial: true },
      ],
      suspects: [ASH, DUNE, EMBER],
    });

    expect(t.renderFor(FLINT)).toBe(
      joined(
        'Accusations: Ash 3/5 ON TRIAL; Dune 3/5 ON TRIAL; Ember 3/5 ON TRIAL',
        '  Ash was accused by Birch, Cedar, Dune.',
        '  Dune was accused by Ash, Birch, Ember.',
        '  Ember was accused by Ash, Cedar, Dune.',
        'On trial: Ash, Dune and Ember.',
      ),
    );
  });

  it('ENG-TRANS-01: accusations without a majority end with the no trial line and mark nobody ON TRIAL', () => {
    const t = fresh();
    t.addAccusations({
      tallies: [
        { seat: ASH, accusers: [BIRCH], eligible: 5, onTrial: false },
        { seat: DUNE, accusers: [FLINT], eligible: 5, onTrial: false },
      ],
      suspects: [],
    });

    expect(t.renderFor(FLINT)).toBe(
      joined(
        'Accusations: Ash 1/5; Dune 1/5',
        '  Ash was accused by Birch.',
        '  Dune was accused by Flint.',
        'Nobody was accused by a majority; no trial today.',
      ),
    );
  });

  it('ENG-TRANS-01: when nobody was accused at all the brief defines no summary line, so only the no trial line is written', () => {
    const none = fresh();
    none.addAccusations({
      tallies: [
        { seat: ASH, accusers: [], eligible: 5, onTrial: false },
        { seat: BIRCH, accusers: [], eligible: 5, onTrial: false },
      ],
      suspects: [],
    });
    const some = fresh();
    some.addAccusations({
      tallies: [{ seat: ASH, accusers: [BIRCH], eligible: 5, onTrial: false }],
      suspects: [],
    });

    expect(none.renderFor(FLINT)).toBe('Nobody was accused by a majority; no trial today.');
    // Contrast: one accuser anywhere brings the summary and the accused line back.
    expect(some.renderFor(FLINT)).toBe(
      joined(
        'Accusations: Ash 1/5',
        '  Ash was accused by Birch.',
        'Nobody was accused by a majority; no trial today.',
      ),
    );
  });
});

describe('ENG-TRANS-01: trial and vote lines', () => {
  it.each([
    { label: 'one accused', seats: [ASH], line: 'Trial: Ash defends themselves.' },
    { label: 'two accused', seats: [ASH, DUNE], line: 'Trial: Ash and Dune defend themselves.' },
    {
      label: 'three accused',
      seats: [ASH, DUNE, EMBER],
      line: 'Trial: Ash, Dune and Ember defend themselves.',
    },
  ])('ENG-TRANS-01: trial with $label', ({ seats, line }) => {
    const t = fresh();
    t.addTrial(seats);

    expect(t.renderFor(FLINT)).toBe(line);
  });

  it('ENG-TRANS-01: a vote lists every ballot in voter order and names the player voted out', () => {
    const t = fresh();
    t.addVote({
      votes: [
        { voterSeat: FLINT, targetSeat: CEDAR },
        { voterSeat: ASH, targetSeat: CEDAR },
        { voterSeat: BIRCH, targetSeat: null },
        { voterSeat: CEDAR, targetSeat: ASH },
        { voterSeat: DUNE, targetSeat: CEDAR },
        { voterSeat: EMBER, targetSeat: null },
      ],
      eliminatedSeat: CEDAR,
      tie: false,
    });

    expect(t.renderFor(FLINT)).toBe(
      joined(
        'Final vote: Ash->Cedar, Birch->abstain, Cedar->Ash, Dune->Cedar, Ember->abstain, Flint->Cedar.',
        'Cedar was voted out.',
      ),
    );
  });

  it('ENG-TRANS-01: a tied vote says nobody was eliminated because of the tie', () => {
    const t = fresh();
    t.addVote({
      votes: [
        { voterSeat: ASH, targetSeat: CEDAR },
        { voterSeat: BIRCH, targetSeat: DUNE },
        { voterSeat: CEDAR, targetSeat: null },
        { voterSeat: DUNE, targetSeat: null },
        { voterSeat: EMBER, targetSeat: null },
        { voterSeat: FLINT, targetSeat: null },
      ],
      eliminatedSeat: null,
      tie: true,
    });

    expect(t.renderFor(FLINT)).toBe(
      joined(
        'Final vote: Ash->Cedar, Birch->Dune, Cedar->abstain, Dune->abstain, Ember->abstain, Flint->abstain.',
        'The vote was tied; nobody was eliminated.',
      ),
    );
  });

  it('ENG-TRANS-01: a vote record with no ballots at all writes only the outcome line', () => {
    const t = fresh();
    t.addVote({ votes: [], eliminatedSeat: null, tie: false });

    expect(t.renderFor(FLINT)).toBe('Nobody received votes; nobody was eliminated.');
  });

  it('ENG-TRANS-01: a vote with no hands says nobody received votes', () => {
    const t = fresh();
    t.addVote({
      votes: ROSTER.map((seat) => ({ voterSeat: seat.seat, targetSeat: null })),
      eliminatedSeat: null,
      tie: false,
    });

    expect(t.renderFor(FLINT)).toBe(
      joined(
        'Final vote: Ash->abstain, Birch->abstain, Cedar->abstain, Dune->abstain, Ember->abstain, Flint->abstain.',
        'Nobody received votes; nobody was eliminated.',
      ),
    );
  });
});

describe('ENG-TRANS-01: death, no death and blackout result lines', () => {
  it('ENG-TRANS-01: a blackout death and a vote death each end with Their role remains hidden.', () => {
    const t = fresh();
    t.addDeath(CEDAR, 'blackout');
    t.addDeath(DUNE, 'vote');

    expect(t.renderFor(FLINT)).toBe(
      joined(
        'Lights on: Cedar was erased. Their role remains hidden.',
        'Dune was voted out. Their role remains hidden.',
      ),
    );
  });

  it('ENG-TRANS-01: no death reads someone was targeted but survived for a shield, and nobody was erased for no target', () => {
    const shielded = fresh();
    shielded.addNoDeath('shielded');
    const untargeted = fresh();
    untargeted.addNoDeath('no_target');

    expect(shielded.renderFor(FLINT)).toBe('Lights on: someone was targeted but survived.');
    expect(untargeted.renderFor(FLINT)).toBe('Lights on: nobody was erased.');
  });

  it('ENG-TRANS-01: the blackout result names the final target or says none was chosen', () => {
    const chosen = fresh();
    chosen.addBlackoutResult(CEDAR);
    const none = fresh();
    none.addBlackoutResult(null);

    expect(chosen.renderFor(BIRCH)).toBe('Infiltrators: final target was Cedar.');
    expect(none.renderFor(BIRCH)).toBe('Infiltrators: no target was chosen.');
  });
});

describe('ENG-TRANS-01: private and examination lines', () => {
  it('ENG-TRANS-01: a private line reads [Private] {text}', () => {
    const t = fresh();
    t.addPrivate(DUNE, 'Your message was struck.');

    expect(t.renderFor(DUNE)).toBe('[Private] Your message was struck.');
  });

  it('ENG-TRANS-01: an examination reads Blackout {n} examination: {name} is {an AI / human}.', () => {
    const t = fresh();
    t.addExamination({ examinerSeat: CEDAR, blackout: 2, targetSeat: BIRCH, isAI: true });
    t.addExamination({ examinerSeat: CEDAR, blackout: 4, targetSeat: ASH, isAI: false });

    expect(t.renderFor(CEDAR)).toBe(
      joined(
        '[Private] Blackout 2 examination: Birch is an AI.',
        '[Private] Blackout 4 examination: Ash is human.',
      ),
    );
  });
});

describe('ENG-TRANS-01: every event has a typed entry with a fixed visibility', () => {
  function everyEvent(): Transcript {
    const t = fresh();
    t.addIntro('Welcome.');
    t.addPhase('day', 1);
    t.addNarration('Day 1. The table gathers to talk. Choose your words carefully.');
    t.addSay({ seat: ASH, outcome: 'said', text: 'hello' });
    t.addChallenge({ holderSeat: ASH, handSeats: [BIRCH], grantedTo: null });
    t.addThumbs(CEDAR, 'thumbs_up');
    t.addBlackoutPick({ seat: BIRCH, targetSeat: CEDAR, mastermind: true });
    t.addAccusations({ tallies: [], suspects: [] });
    t.addTrial([ASH]);
    t.addVote({ votes: [{ voterSeat: ASH, targetSeat: null }], eliminatedSeat: null, tie: false });
    t.addStatusVote({
      day: 1,
      raisedSeats: [],
      eligible: 6,
      required: 4,
      approved: false,
      reportsRemaining: 2,
    });
    t.addStatusReport({ day: 2, hunters: 4, infiltrators: 2 });
    t.addDeath(DUNE, 'vote');
    t.addNoDeath('shielded');
    t.addBlackoutResult(null);
    t.addPrivate(DUNE, 'Your note.');
    t.addExamination({ examinerSeat: CEDAR, blackout: 2, targetSeat: BIRCH, isAI: true });
    return t;
  }

  it('ENG-TRANS-01, ENG-TRANS-02: the entries keep write order with the kind and visibility each method fixes', () => {
    const entries = everyEvent().entries();

    expect(entries.map((entry) => entry.kind)).toEqual([
      'intro',
      'phase',
      'narration',
      'say',
      'challenge',
      'thumbs',
      'pick',
      'accusations',
      'trial',
      'vote',
      'statusVote',
      'statusReport',
      'death',
      'noDeath',
      'blackoutResult',
      'private',
      'private',
    ]);
    expect(entries.map((entry) => entry.visibility)).toEqual([
      'all',
      'all',
      'all',
      'all',
      'all',
      'all',
      'infiltrators',
      'all',
      'all',
      'all',
      'all',
      'all',
      'all',
      'all',
      'infiltrators',
      'seat:3',
      'seat:2',
    ]);
  });

  it('ENG-TRANS-02: an entry cannot be changed after it is written, and the returned list is a copy', () => {
    const t = everyEvent();
    const before = t.renderFor(BIRCH);
    const entry = t.entries()[0] as TranscriptEntry;

    expect(Object.isFrozen(entry)).toBe(true);
    expect(() => {
      (entry as { visibility: string }).visibility = 'infiltrators';
    }).toThrow(TypeError);
    // Contrast: appending to the returned array changes neither the log nor a later list.
    (t.entries() as TranscriptEntry[]).push({ kind: 'intro', visibility: 'all', text: 'forged' });
    expect(t.entries()).toHaveLength(17);
    expect(t.renderFor(BIRCH)).toBe(before);
  });

  it('ENG-TRANS-02: seat lists passed to an add method are copied, so a later change by the caller does not alter the log', () => {
    const t = fresh();
    const hands = [CEDAR, ASH];
    t.addChallenge({ holderSeat: DUNE, handSeats: hands, grantedTo: null });
    hands.push(BIRCH);

    expect(t.renderFor(FLINT)).toBe(
      '  Ash and Cedar raised their hands to challenge Dune. Dune kept the floor.',
    );
  });
});

// ---------------------------------------------------------------------------
// ENG-TRANS-02 and ENG-TRANS-03: who reads what
// ---------------------------------------------------------------------------

/** One blackout with a pick, a final target, an examination, a private line and a death. */
function blackoutNight(): Transcript {
  const t = fresh();
  t.addIntro('Welcome.');
  t.addPhase('day', 1);
  t.addSay({ seat: ASH, outcome: 'said', text: 'hello table' });
  t.addPhase('blackout', 2);
  t.addBlackoutPick({ seat: BIRCH, targetSeat: CEDAR, mastermind: true });
  t.addBlackoutPick({ seat: EMBER, targetSeat: DUNE, mastermind: false });
  t.addBlackoutResult(CEDAR);
  t.addExamination({ examinerSeat: CEDAR, blackout: 2, targetSeat: BIRCH, isAI: true });
  t.addPrivate(DUNE, 'Your note.');
  t.addDeath(CEDAR, 'blackout');
  return t;
}

const EXPECTED_FOR_GUARDIAN = joined(
  'Welcome.',
  '',
  '--- Day 1 ---',
  'Ash: "hello table"',
  '',
  '--- Blackout 2 ---',
  'Lights on: Cedar was erased. Their role remains hidden.',
);

const EXPECTED_FOR_ASH = joined(
  'Welcome.',
  '',
  '--- Day 1 ---',
  'Ash (you): "hello table"',
  '',
  '--- Blackout 2 ---',
  'Lights on: Cedar was erased. Their role remains hidden.',
);

const EXPECTED_FOR_AN_INFILTRATOR = joined(
  'Welcome.',
  '',
  '--- Day 1 ---',
  'Ash: "hello table"',
  '',
  '--- Blackout 2 ---',
  '  Birch selected Cedar to erase.',
  '  Ember suggested Dune to erase.',
  'Infiltrators: final target was Cedar.',
  'Lights on: Cedar was erased. Their role remains hidden.',
);

const EXPECTED_FOR_THE_EXAMINER = joined(
  'Welcome.',
  '',
  '--- Day 1 ---',
  'Ash: "hello table"',
  '',
  '--- Blackout 2 ---',
  '[Private] Blackout 2 examination: Birch is an AI.',
  'Lights on: Cedar was erased. Their role remains hidden.',
);

const EXPECTED_FOR_DUNE = joined(
  'Welcome.',
  '',
  '--- Day 1 ---',
  'Ash: "hello table"',
  '',
  '--- Blackout 2 ---',
  '[Private] Your note.',
  'Lights on: Cedar was erased. Their role remains hidden.',
);

describe('ENG-TRANS-02: each seat reads the public lines plus only the lines scoped to it', () => {
  it('ENG-TRANS-02: the whole rendering for each kind of seat', () => {
    const t = blackoutNight();

    expect(t.renderFor(FLINT)).toBe(EXPECTED_FOR_GUARDIAN);
    expect(t.renderFor(ASH)).toBe(EXPECTED_FOR_ASH);
    expect(t.renderFor(BIRCH)).toBe(EXPECTED_FOR_AN_INFILTRATOR);
    expect(t.renderFor(EMBER)).toBe(EXPECTED_FOR_AN_INFILTRATOR);
    expect(t.renderFor(CEDAR)).toBe(EXPECTED_FOR_THE_EXAMINER);
    expect(t.renderFor(DUNE)).toBe(EXPECTED_FOR_DUNE);
  });

  it('ENG-TRANS-02: Infiltrator-only lines are present for each Infiltrator and absent for every other seat', () => {
    const t = blackoutNight();

    for (const seat of [BIRCH, EMBER]) {
      const text = t.renderFor(seat);
      expect(text).toContain('  Birch selected Cedar to erase.');
      expect(text).toContain('  Ember suggested Dune to erase.');
      expect(text).toContain('Infiltrators: final target was Cedar.');
    }
    for (const seat of [ASH, CEDAR, DUNE, FLINT]) {
      const text = t.renderFor(seat);
      expect(text).not.toContain('to erase.');
      expect(text).not.toContain('Infiltrators:');
    }
  });

  it('ENG-TRANS-02: an examination is read only by its Examiner, not even by the examined seat', () => {
    const t = blackoutNight();

    expect(t.renderFor(CEDAR)).toContain('Blackout 2 examination: Birch is an AI.');
    for (const seat of [ASH, BIRCH, DUNE, EMBER, FLINT]) {
      expect(t.renderFor(seat)).not.toContain('examination');
    }
  });

  it('ENG-TRANS-02: a [Private] line is read only by its seat', () => {
    const t = blackoutNight();

    expect(t.renderFor(DUNE)).toContain('[Private] Your note.');
    for (const seat of [ASH, BIRCH, CEDAR, EMBER, FLINT]) {
      expect(t.renderFor(seat)).not.toContain('Your note.');
    }
  });

  it('ENG-TRANS-02: public lines are the same for every seat, in the same order', () => {
    const t = blackoutNight();
    const publicOnly = (text: string): string[] =>
      text
        .split('\n')
        .filter(
          (line) =>
            !line.startsWith('  ') &&
            !line.startsWith('Infiltrators:') &&
            !line.startsWith('[Private]'),
        )
        .map((line) => line.replace('Ash (you):', 'Ash:'));

    const reference = publicOnly(t.renderFor(FLINT));
    for (const seat of [ASH, BIRCH, CEDAR, DUNE, EMBER]) {
      expect(publicOnly(t.renderFor(seat))).toEqual(reference);
    }
  });
});

describe('ENG-TRANS-02, ENG-TRANS-03: eliminated seats', () => {
  /** Ember (an Infiltrator) is voted out, then a blackout erases Dune (a Hunter). */
  function twoEliminations(): Transcript {
    const t = fresh();
    t.addPhase('day', 1);
    t.addDeath(EMBER, 'vote');
    t.addPhase('blackout', 2);
    t.addBlackoutPick({ seat: BIRCH, targetSeat: DUNE, mastermind: true });
    t.addBlackoutResult(DUNE);
    t.addDeath(DUNE, 'blackout');
    return t;
  }

  it('ENG-TRANS-02: an eliminated Infiltrator still reads the Infiltrator-only lines written after its elimination', () => {
    expect(twoEliminations().renderFor(EMBER)).toBe(
      joined(
        '',
        '--- Day 1 ---',
        'Ember was voted out. Their role remains hidden.',
        '',
        '--- Blackout 2 ---',
        '  Birch selected Dune to erase.',
        'Infiltrators: final target was Dune.',
        'Lights on: Dune was erased. Their role remains hidden.',
      ),
    );
  });

  it('ENG-TRANS-02, ENG-TRANS-03: an eliminated Hunter reads no Infiltrator-only line and no role or kind', () => {
    const text = twoEliminations().renderFor(DUNE);

    expect(text).toBe(
      joined(
        '',
        '--- Day 1 ---',
        'Ember was voted out. Their role remains hidden.',
        '',
        '--- Blackout 2 ---',
        'Lights on: Dune was erased. Their role remains hidden.',
      ),
    );
    expect(text).not.toMatch(/Infiltrator|Hunter|Guardian|Examiner|Mastermind|\bAI\b|\bhuman\b/i);
  });

  it('ENG-TRANS-02: an Examiner erased in the same blackout still reads its examination result', () => {
    // blackoutNight erases Cedar, the Examiner, after the result was written.
    expect(blackoutNight().renderFor(CEDAR)).toContain(
      '[Private] Blackout 2 examination: Birch is an AI.',
    );
    // Contrast: an eliminated seat that is not the Examiner does not read it.
    expect(twoEliminations().renderFor(DUNE)).not.toContain('examination');
  });
});

describe('ENG-TRANS-03: no role or kind for an unauthorized viewer', () => {
  const ROLE_OR_KIND = /Infiltrator|Hunter|Guardian|Examiner|Mastermind|\bAI\b|\bhuman\b/i;

  it('ENG-TRANS-03: seats not authorized to know a role or kind read neither, and the pattern does match what authorized seats read', () => {
    const t = blackoutNight();

    for (const seat of [ASH, DUNE, FLINT]) {
      expect(t.renderFor(seat)).not.toMatch(ROLE_OR_KIND);
    }
    // Positive control: the same pattern finds the Infiltrators' lines and the Examiner's result.
    expect(t.renderFor(BIRCH)).toMatch(ROLE_OR_KIND);
    expect(t.renderFor(CEDAR)).toMatch(ROLE_OR_KIND);
  });

  it('ENG-TRANS-03: a death line gives the same words to every seat and never a role', () => {
    const t = fresh();
    t.addDeath(BIRCH, 'vote');
    t.addDeath(CEDAR, 'blackout');

    for (const { seat } of ROSTER) {
      expect(t.renderFor(seat)).toBe(
        joined(
          'Birch was voted out. Their role remains hidden.',
          'Lights on: Cedar was erased. Their role remains hidden.',
        ),
      );
    }
  });

  it('ENG-TRANS-03: a change to the caller\'s seat objects after construction neither reveals nor hides an earlier line', () => {
    const roster = ROSTER.map((seat) => ({ ...seat }));
    const t = new Transcript(roster);
    t.addBlackoutResult(CEDAR);
    // Ash was a Hunter and Birch an Infiltrator when the Transcript was built.
    roster[ASH].role = 'infiltrator';
    roster[BIRCH].role = 'hunter';

    expect(t.renderFor(ASH)).toBe('');
    expect(t.renderFor(BIRCH)).toBe('Infiltrators: final target was Cedar.');
    expect(t.alliesFor(ASH)).toEqual([]);
  });

  it('ENG-TRANS-03: serializing the Transcript object exposes nothing, while its typed entries would expose the hidden lines', () => {
    const t = blackoutNight();

    expect(JSON.stringify(t)).toBe('{}');
    // Positive control: the entries do carry the Infiltrator-only scope, so only the object's hiding protects it.
    expect(JSON.stringify(t.entries())).toContain('"visibility":"infiltrators"');
  });

  it('ENG-TRANS-03: a seat the Transcript was not built with is refused rather than given a default view', () => {
    const t = blackoutNight();

    expect(() => t.renderFor(9)).toThrow(RangeError);
    expect(() => t.alliesFor(-1)).toThrow(RangeError);
    // Contrast: every seat it was built with renders.
    for (const { seat } of ROSTER) {
      expect(() => t.renderFor(seat)).not.toThrow();
    }
  });
});

// ---------------------------------------------------------------------------
// ENG-TRANS-04: allies
// ---------------------------------------------------------------------------

describe('ENG-TRANS-04: fellow Infiltrators are listed only from the first blackout', () => {
  it('ENG-TRANS-04: before any blackout header no seat has allies, even after day headers and speech', () => {
    const t = fresh();
    t.addIntro('Welcome.');
    t.addPhase('day', 1);
    t.addSay({ seat: BIRCH, outcome: 'said', text: 'hello' });

    for (const { seat } of ROSTER) {
      expect(t.alliesFor(seat)).toEqual([]);
    }
  });

  it('ENG-TRANS-04: the first blackout header introduces the Infiltrators to each other', () => {
    const t = fresh();
    t.addPhase('day', 1);
    expect(t.alliesFor(BIRCH)).toEqual([]);

    t.addPhase('blackout', 2);

    expect(t.alliesFor(BIRCH)).toEqual(['Ember']);
    expect(t.alliesFor(EMBER)).toEqual(['Birch']);
  });

  it('ENG-TRANS-04: a seat that is not an Infiltrator never has allies, before or after the first blackout', () => {
    const t = fresh();
    t.addPhase('blackout', 1);

    for (const seat of [ASH, CEDAR, DUNE, FLINT]) {
      expect(t.alliesFor(seat)).toEqual([]);
    }
  });

  it('ENG-TRANS-04: allies exclude the seat itself and are in ascending seat order', () => {
    const t = new Transcript(TRIO_ROSTER);
    t.addPhase('blackout', 1);

    expect(t.alliesFor(0)).toEqual(['Cedar', 'Ember']);
    expect(t.alliesFor(2)).toEqual(['Ash', 'Ember']);
    expect(t.alliesFor(4)).toEqual(['Ash', 'Cedar']);
  });

  it('ENG-TRANS-04: a lone Infiltrator has no allies even after the first blackout', () => {
    const lone = new Transcript([
      { seat: 0, codename: 'Ash', role: 'infiltrator' },
      { seat: 1, codename: 'Birch', role: 'hunter' },
      { seat: 2, codename: 'Cedar', role: 'hunter' },
      { seat: 3, codename: 'Dune', role: 'hunter' },
    ]);
    lone.addPhase('blackout', 1);

    expect(lone.alliesFor(0)).toEqual([]);
  });

  it('ENG-TRANS-04: a partner who was eliminated stays listed, because the seat was introduced to it', () => {
    const t = fresh();
    t.addPhase('blackout', 2);
    t.addDeath(EMBER, 'vote');

    expect(t.alliesFor(BIRCH)).toEqual(['Ember']);
  });

  it('ENG-TRANS-04: each call returns a new array, so changing one does not change the next', () => {
    const t = fresh();
    t.addPhase('blackout', 2);

    t.alliesFor(BIRCH).push('Forged');

    expect(t.alliesFor(BIRCH)).toEqual(['Ember']);
  });
});

// ---------------------------------------------------------------------------
// ENG-TRANS-06: status votes
// ---------------------------------------------------------------------------

describe('ENG-TRANS-06: status vote and status report lines', () => {
  it('ENG-TRANS-06: an approved vote records the hand counts and who raised a hand, and the report records the team counts', () => {
    const t = fresh();
    t.addStatusVote({
      day: 2,
      raisedSeats: [DUNE, ASH, CEDAR, BIRCH],
      eligible: 6,
      required: 4,
      approved: true,
      reportsRemaining: 1,
    });
    t.addStatusReport({ day: 2, hunters: 3, infiltrators: 2 });

    expect(t.renderFor(FLINT)).toBe(
      joined(
        'Day 2 status report vote: 4/6 raised hands (4 required). Approved.',
        '1 report remains.',
        '  Raised hands: Ash, Birch, Cedar and Dune.',
        'Day 2 morning status report: 3 Hunters and 2 Infiltrators remain. Individual roles stay hidden.',
      ),
    );
  });

  it('ENG-TRANS-06: a rejected vote records the hand counts and who raised a hand, and no team counts', () => {
    const t = fresh();
    t.addStatusVote({
      day: 2,
      raisedSeats: [ASH, BIRCH],
      eligible: 6,
      required: 4,
      approved: false,
      reportsRemaining: 2,
    });

    const text = t.renderFor(FLINT);
    expect(text).toBe(
      joined(
        'Day 2 status report vote: 2/6 raised hands (4 required). Rejected; no report spent.',
        '2 reports remain.',
        '  Raised hands: Ash and Birch.',
      ),
    );
    expect(text).not.toMatch(/Hunter|Infiltrator|morning status report/);
  });

  it('ENG-TRANS-06: the team counts of an approved report are found by the same pattern that finds none in a rejection', () => {
    const approved = fresh();
    approved.addStatusVote({
      day: 1,
      raisedSeats: [ASH, BIRCH, CEDAR, DUNE],
      eligible: 6,
      required: 4,
      approved: true,
      reportsRemaining: 1,
    });
    approved.addStatusReport({ day: 1, hunters: 4, infiltrators: 2 });
    const rejected = fresh();
    rejected.addStatusVote({
      day: 1,
      raisedSeats: [ASH],
      eligible: 6,
      required: 4,
      approved: false,
      reportsRemaining: 2,
    });

    expect(approved.renderFor(FLINT)).toMatch(/4 Hunters and 2 Infiltrators remain/);
    expect(rejected.renderFor(FLINT)).not.toMatch(/Hunters? and \d+ Infiltrators? remain/);
  });

  it('ENG-TRANS-06: with no hand raised there is no Raised hands line, and with one hand it names one player', () => {
    const none = fresh();
    none.addStatusVote({
      day: 1,
      raisedSeats: [],
      eligible: 6,
      required: 4,
      approved: false,
      reportsRemaining: 2,
    });
    const one = fresh();
    one.addStatusVote({
      day: 1,
      raisedSeats: [ASH],
      eligible: 6,
      required: 4,
      approved: false,
      reportsRemaining: 2,
    });

    expect(none.renderFor(FLINT)).toBe(
      joined(
        'Day 1 status report vote: 0/6 raised hands (4 required). Rejected; no report spent.',
        '2 reports remain.',
      ),
    );
    expect(one.renderFor(FLINT)).toBe(
      joined(
        'Day 1 status report vote: 1/6 raised hands (4 required). Rejected; no report spent.',
        '2 reports remain.',
        '  Raised hands: Ash.',
      ),
    );
  });

  it.each([
    { remaining: 2, line: '2 reports remain.' },
    { remaining: 1, line: '1 report remains.' },
    { remaining: 0, line: '0 reports remain.' },
  ])('ENG-TRANS-06: $remaining reports left reads "$line"', ({ remaining, line }) => {
    const t = fresh();
    t.addStatusVote({
      day: 2,
      raisedSeats: [],
      eligible: 6,
      required: 4,
      approved: false,
      reportsRemaining: remaining,
    });

    expect(t.renderFor(FLINT).split('\n')[1]).toBe(line);
  });

  it('ENG-TRANS-06: the status report uses the singular for exactly one Hunter or one Infiltrator', () => {
    const plural = fresh();
    plural.addStatusReport({ day: 2, hunters: 3, infiltrators: 2 });
    const singular = fresh();
    singular.addStatusReport({ day: 3, hunters: 1, infiltrators: 1 });

    expect(plural.renderFor(FLINT)).toBe(
      'Day 2 morning status report: 3 Hunters and 2 Infiltrators remain. Individual roles stay hidden.',
    );
    expect(singular.renderFor(FLINT)).toBe(
      'Day 3 morning status report: 1 Hunter and 1 Infiltrator remain. Individual roles stay hidden.',
    );
  });
});

// ---------------------------------------------------------------------------
// Refusals: a wrong seat or an empty list fails in the test that caused it
// ---------------------------------------------------------------------------

describe('ENG-TRANS-01: input that cannot be logged is refused', () => {
  it('ENG-TRANS-01: a seat that is not at the table is refused by every add method that names one', () => {
    const t = fresh();

    expect(() => t.addSay({ seat: 9, outcome: 'silent' })).toThrow(RangeError);
    expect(() => t.addSay({ seat: ASH, outcome: 'silent', occasion: { kind: 'challenge', holderSeat: 9 } })).toThrow(RangeError);
    expect(() => t.addThumbs(9, 'thumbs_up')).toThrow(RangeError);
    expect(() => t.addBlackoutPick({ seat: BIRCH, targetSeat: 9, mastermind: true })).toThrow(RangeError);
    expect(() => t.addDeath(9, 'vote')).toThrow(RangeError);
    expect(() => t.addBlackoutResult(9)).toThrow(RangeError);
    expect(() => t.addPrivate(9, 'x')).toThrow(RangeError);
    expect(() => t.addExamination({ examinerSeat: CEDAR, blackout: 2, targetSeat: 9, isAI: true })).toThrow(RangeError);
    // Nothing from a refused call stays in the log.
    expect(t.entries()).toHaveLength(0);
    // Contrast: the same calls with seats at the table are logged.
    t.addThumbs(ASH, 'thumbs_up');
    expect(t.entries()).toHaveLength(1);
  });

  it('ENG-TRANS-01: a challenge with no hand and a trial with nobody accused are refused, and a phase number must be positive', () => {
    const t = fresh();

    expect(() => t.addChallenge({ holderSeat: ASH, handSeats: [], grantedTo: null })).toThrow(RangeError);
    expect(() => t.addTrial([])).toThrow(RangeError);
    expect(() => t.addPhase('day', 0)).toThrow(RangeError);
    // Contrast: a valid call of each is accepted.
    expect(() => t.addChallenge({ holderSeat: ASH, handSeats: [BIRCH], grantedTo: null })).not.toThrow();
    expect(() => t.addTrial([ASH])).not.toThrow();
    expect(() => t.addPhase('day', 1)).not.toThrow();
  });

  it('ENG-TRANS-01: a roster with a repeated seat is refused', () => {
    expect(
      () =>
        new Transcript([
          { seat: 0, codename: 'Ash', role: 'hunter' },
          { seat: 0, codename: 'Birch', role: 'infiltrator' },
        ]),
    ).toThrow(RangeError);
    // Contrast: distinct seats are accepted.
    expect(() => new Transcript(ROSTER)).not.toThrow();
  });
});
