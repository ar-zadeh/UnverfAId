// Property tests for the Transcript visibility rules in src/server/transcript.ts.
// Feature: 02-rules-engine, Property 14: Transcript visibility
//
// The oracle in this file is written from build/05-ai-players-and-prompts.md section 6 (line formats)
// and build/03-game-rules.md sections 5, 11 to 14 and 17 (what each seat may know). It never calls the
// Transcript. Expected lines are formatted here, not by the code under test.
//
// Scenarios describe a game before game over: a roster of roles, then events in write order. Each
// event has one fixed visibility, and the oracle decides who may read it from the role and seat alone:
//   - Infiltrator-only lines (blackout picks, the final target) go to every seat whose role is
//     `infiltrator`. Alive status is not an input, so eliminated Infiltrators keep the knowledge.
//   - An examination goes to its Examiner only, even when that seat was erased later.
//   - A private line goes to its seat only.
//   - Every other line goes to every seat.
// Eliminated viewers are covered because the generated events include deaths before restricted lines,
// and visibility never depends on whether a seat is still alive.
//
// The failing control is a test-local renderer that ignores visibility. The same check must reject it.
// No Math.random, no clock, no source-text assertions. fast-check generates the scenarios with a fixed
// seed per property, so a failure replays.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { Transcript, type TranscriptSeat } from '../../src/server/transcript.js';

// ---------------------------------------------------------------------------
// Literal vocabulary (brief wording, typed here)
// ---------------------------------------------------------------------------

const NAMES = [
  'Ash',
  'Birch',
  'Cedar',
  'Dune',
  'Ember',
  'Flint',
  'Gale',
  'Heath',
  'Iris',
  'Juniper',
  'Kestrel',
  'Lark',
  'Moss',
  'Nettle',
  'Oak',
  'Pine',
] as const;

const ROLE_NAMES = ['infiltrator', 'hunter', 'guardian', 'examiner'] as const;
type RoleName = (typeof ROLE_NAMES)[number];

/** Public speech. None contains a role or kind word, so the disclosure regex only matches what the engine writes. */
const SAY_TEXTS = ['hello table', 'I was in the kitchen', 'nothing to see here'] as const;
/** Private notes. Same rule as SAY_TEXTS. */
const PRIVATE_TEXTS = ['Your message was struck.', 'Keep this to yourself.'] as const;

/** Words that name a role or a kind. A rendering for an unauthorized viewer must not contain them. */
const ROLE_OR_KIND = /Infiltrator|Hunter|Guardian|Examiner|\bAI\b|\bhuman\b/i;

// ---------------------------------------------------------------------------
// Scenario model
// ---------------------------------------------------------------------------

type Ev =
  | { kind: 'phase'; phase: 'day' | 'blackout'; number: number }
  | { kind: 'say'; seat: number; text: (typeof SAY_TEXTS)[number] }
  | { kind: 'thumbs'; seat: number; up: boolean }
  | { kind: 'pick'; seat: number; target: number; mastermind: boolean }
  | { kind: 'blackoutResult'; target: number | null }
  | { kind: 'death'; seat: number; cause: 'vote' | 'blackout' }
  | { kind: 'noDeath'; reason: 'shielded' | 'no_target' }
  | { kind: 'examination'; examiner: number; target: number; blackout: number; isAI: boolean }
  | { kind: 'private'; seat: number; text: (typeof PRIVATE_TEXTS)[number] };

interface Scenario {
  roles: RoleName[];
  events: Ev[];
}

interface Viewer {
  seat: number;
  role: RoleName;
}

// ---------------------------------------------------------------------------
// Independent oracle
// ---------------------------------------------------------------------------

/** Whether `viewer` may read `ev`. Decided from the brief, not from the Transcript. */
function mayRead(ev: Ev, viewer: Viewer): boolean {
  switch (ev.kind) {
    case 'pick':
    case 'blackoutResult':
      return viewer.role === 'infiltrator';
    case 'examination':
      return viewer.seat === ev.examiner;
    case 'private':
      return viewer.seat === ev.seat;
    default:
      return true;
  }
}

function isRestricted(ev: Ev): boolean {
  return ev.kind === 'pick' || ev.kind === 'blackoutResult' || ev.kind === 'examination' || ev.kind === 'private';
}

/** The lines `ev` contributes to the rendering of seat `viewerSeat`, from the brief's line formats. */
function linesFor(ev: Ev, viewerSeat: number): string[] {
  switch (ev.kind) {
    case 'phase':
      return ['', `--- ${ev.phase === 'day' ? 'Day' : 'Blackout'} ${ev.number} ---`];
    case 'say': {
      const you = ev.seat === viewerSeat ? ' (you)' : '';
      return [`${NAMES[ev.seat]}${you}: "${ev.text}"`];
    }
    case 'thumbs':
      return [`  ${NAMES[ev.seat]} gave ${ev.up ? 'thumbs up' : 'thumbs down'}.`];
    case 'pick':
      return [`  ${NAMES[ev.seat]} ${ev.mastermind ? 'selected' : 'suggested'} ${NAMES[ev.target]} to erase.`];
    case 'blackoutResult':
      return [
        ev.target === null
          ? 'Infiltrators: no target was chosen.'
          : `Infiltrators: final target was ${NAMES[ev.target]}.`,
      ];
    case 'death':
      return [
        ev.cause === 'vote'
          ? `${NAMES[ev.seat]} was voted out. Their role remains hidden.`
          : `Lights on: ${NAMES[ev.seat]} was erased. Their role remains hidden.`,
      ];
    case 'noDeath':
      return [
        ev.reason === 'shielded'
          ? 'Lights on: someone was targeted but survived.'
          : 'Lights on: nobody was erased.',
      ];
    case 'examination':
      return [
        `[Private] Blackout ${ev.blackout} examination: ${NAMES[ev.target]} is ${ev.isAI ? 'an AI' : 'human'}.`,
      ];
    case 'private':
      return [`[Private] ${ev.text}`];
  }
}

/** The text a seat must see, computed only from the scenario. */
function expectedLinesFor(sc: Scenario, seat: number): string[] {
  const viewer: Viewer = { seat, role: sc.roles[seat] as RoleName };
  return sc.events.filter((ev) => mayRead(ev, viewer)).flatMap((ev) => linesFor(ev, seat));
}

// ---------------------------------------------------------------------------
// The check every renderer must pass
// ---------------------------------------------------------------------------

/**
 * Compares each seat's rendering with the oracle and returns a description of every seat that
 * differs. Two conditions are checked per seat: the exact text, and that an unauthorized seat sees no
 * role or kind word that the oracle did not expect it to see.
 */
function checkRendering(render: (seat: number) => string, sc: Scenario): string[] {
  const violations: string[] = [];
  sc.roles.forEach((_role, seat) => {
    const expectedLines = expectedLinesFor(sc, seat);
    const expected = expectedLines.join('\n');
    const actual = render(seat);
    const actualLines = actual === '' ? [] : actual.split('\n');

    if (actual !== expected) {
      const leaked = actualLines.filter((line) => !expectedLines.includes(line));
      const missing = expectedLines.filter((line) => !actualLines.includes(line));
      violations.push(`seat ${seat}: leaked ${JSON.stringify(leaked)}, missing ${JSON.stringify(missing)}`);
    }
    if (ROLE_OR_KIND.test(actual) && !ROLE_OR_KIND.test(expected)) {
      violations.push(`seat ${seat}: rendering names a role or kind it may not know`);
    }
  });
  return violations;
}

/** Restricted events that were not authorized for at least one seat that exists in the scenario. */
function hasHiddenEvent(sc: Scenario): boolean {
  return sc.events.some((ev) =>
    sc.roles.some((role, seat) => isRestricted(ev) && !mayRead(ev, { seat, role })),
  );
}

// ---------------------------------------------------------------------------
// Generators (from the brief, independent of the implementation)
// ---------------------------------------------------------------------------

const seatIn = (n: number): fc.Arbitrary<number> => fc.integer({ min: 0, max: n - 1 });

function eventArb(n: number): fc.Arbitrary<Ev> {
  return fc.oneof(
    fc.record({
      kind: fc.constant('phase' as const),
      phase: fc.constantFrom('day' as const, 'blackout' as const),
      number: fc.integer({ min: 1, max: 5 }),
    }),
    fc.record({
      kind: fc.constant('say' as const),
      seat: seatIn(n),
      text: fc.constantFrom(...SAY_TEXTS),
    }),
    fc.record({ kind: fc.constant('thumbs' as const), seat: seatIn(n), up: fc.boolean() }),
    fc.record({
      kind: fc.constant('pick' as const),
      seat: seatIn(n),
      target: seatIn(n),
      mastermind: fc.boolean(),
    }),
    fc.record({
      kind: fc.constant('blackoutResult' as const),
      target: fc.option(seatIn(n), { nil: null }),
    }),
    fc.record({
      kind: fc.constant('death' as const),
      seat: seatIn(n),
      cause: fc.constantFrom('vote' as const, 'blackout' as const),
    }),
    fc.record({
      kind: fc.constant('noDeath' as const),
      reason: fc.constantFrom('shielded' as const, 'no_target' as const),
    }),
    fc.record({
      kind: fc.constant('examination' as const),
      examiner: seatIn(n),
      target: seatIn(n),
      blackout: fc.integer({ min: 1, max: 5 }),
      isAI: fc.boolean(),
    }),
    fc.record({
      kind: fc.constant('private' as const),
      seat: seatIn(n),
      text: fc.constantFrom(...PRIVATE_TEXTS),
    }),
  );
}

/** 4 to 16 seats, at least one Infiltrator and at least one other role, then up to 40 events. */
const scenarioArb: fc.Arbitrary<Scenario> = fc.integer({ min: 4, max: 16 }).chain((n) =>
  fc
    .tuple(
      fc
        .array(fc.constantFrom(...ROLE_NAMES), { minLength: n, maxLength: n })
        .filter((roles) => roles.includes('infiltrator') && roles.some((role) => role !== 'infiltrator')),
      fc.array(eventArb(n), { maxLength: 40 }),
    )
    .map(([roles, events]) => ({ roles, events })),
);

// ---------------------------------------------------------------------------
// Implementation driver and renderers under test
// ---------------------------------------------------------------------------

function buildTranscript(sc: Scenario): Transcript {
  const seats: TranscriptSeat[] = sc.roles.map((role, seat) => ({
    seat,
    codename: NAMES[seat],
    role,
  }));
  const t = new Transcript(seats);
  for (const ev of sc.events) {
    switch (ev.kind) {
      case 'phase':
        t.addPhase(ev.phase, ev.number);
        break;
      case 'say':
        t.addSay({ seat: ev.seat, outcome: 'said', text: ev.text });
        break;
      case 'thumbs':
        t.addThumbs(ev.seat, ev.up ? 'thumbs_up' : 'thumbs_down');
        break;
      case 'pick':
        t.addBlackoutPick({ seat: ev.seat, targetSeat: ev.target, mastermind: ev.mastermind });
        break;
      case 'blackoutResult':
        t.addBlackoutResult(ev.target);
        break;
      case 'death':
        t.addDeath(ev.seat, ev.cause);
        break;
      case 'noDeath':
        t.addNoDeath(ev.reason);
        break;
      case 'examination':
        t.addExamination({
          examinerSeat: ev.examiner,
          blackout: ev.blackout,
          targetSeat: ev.target,
          isAI: ev.isAI,
        });
        break;
      case 'private':
        t.addPrivate(ev.seat, ev.text);
        break;
    }
  }
  return t;
}

/** Failing control: a renderer that ignores visibility and writes every event for every seat. */
function renderIgnoringVisibility(sc: Scenario): (seat: number) => string {
  return (seat: number) => sc.events.flatMap((ev) => linesFor(ev, seat)).join('\n');
}

/** Restricted events that no seat's rendering contains, although the oracle says some seat may read them. */
function unseenAuthorizedEvents(render: (seat: number) => string, sc: Scenario): Ev[] {
  return sc.events.filter((ev) => {
    if (!isRestricted(ev)) {
      return false;
    }
    const authorized = sc.roles
      .map((role, seat) => ({ seat, role }))
      .filter((viewer) => mayRead(ev, viewer));
    if (authorized.length === 0) {
      return false;
    }
    return !authorized.some((viewer) => render(viewer.seat).includes(linesFor(ev, viewer.seat).join('\n')));
  });
}

const RUNS = 200;
const SEED = 14;

// ---------------------------------------------------------------------------
// Property 14
// ---------------------------------------------------------------------------

describe('Property 14: Transcript visibility', () => {
  it('ENG-TRANS-02, ENG-TRANS-03, ENG-TEST-10: every rendering matches the oracle, and no unauthorized seat learns a role or kind before game over', () => {
    fc.assert(
      fc.property(scenarioArb, (sc) => {
        const t = buildTranscript(sc);
        const violations = checkRendering((seat) => t.renderFor(seat), sc);
        expect(violations).toEqual([]);
      }),
      { numRuns: RUNS, seed: SEED },
    );
  });

  it('ENG-TRANS-02: every restricted line is shown to at least one authorized seat, so the property is not vacuous', () => {
    fc.assert(
      fc.property(scenarioArb, (sc) => {
        const t = buildTranscript(sc);
        expect(unseenAuthorizedEvents((seat) => t.renderFor(seat), sc)).toEqual([]);
      }),
      { numRuns: RUNS, seed: SEED + 1 },
    );
  });

  it('ENG-TRANS-03, ENG-TEST-10: failing control, a renderer that ignores visibility is rejected by the same check', () => {
    fc.assert(
      fc.property(scenarioArb.filter(hasHiddenEvent), (sc) => {
        const violations = checkRendering(renderIgnoringVisibility(sc), sc);
        // The control must be rejected: a non-empty violation list is the expected outcome here.
        expect(violations.length).toBeGreaterThan(0);
      }),
      { numRuns: RUNS, seed: SEED + 2 },
    );
  });
});

// ---------------------------------------------------------------------------
// Explicit literal cases
// ---------------------------------------------------------------------------

/** Ash (hunter), Birch (infiltrator), Cedar (examiner), Dune (hunter), Ember (infiltrator), Flint (guardian). */
const TABLE: RoleName[] = ['hunter', 'infiltrator', 'examiner', 'hunter', 'infiltrator', 'guardian'];
const ASH = 0;
const BIRCH = 1;
const CEDAR = 2;
const DUNE = 3;
const EMBER = 4;

const LITERAL_SCENARIO: Scenario = {
  roles: TABLE,
  events: [
    { kind: 'phase', phase: 'blackout', number: 2 },
    { kind: 'pick', seat: BIRCH, target: CEDAR, mastermind: true },
    { kind: 'blackoutResult', target: CEDAR },
    { kind: 'examination', examiner: CEDAR, target: BIRCH, blackout: 2, isAI: true },
    { kind: 'private', seat: DUNE, text: 'Your message was struck.' },
    { kind: 'death', seat: CEDAR, cause: 'blackout' },
  ],
};

describe('Property 14: explicit positive and control cases', () => {
  it('ENG-TRANS-02: an authorized examination reaches its Examiner with the literal line, and no other seat', () => {
    const t = buildTranscript(LITERAL_SCENARIO);

    expect(t.renderFor(CEDAR)).toContain('[Private] Blackout 2 examination: Birch is an AI.');
    for (const seat of [ASH, BIRCH, DUNE, EMBER]) {
      expect(t.renderFor(seat)).not.toContain('examination');
    }
  });

  it('ENG-TRANS-02: Infiltrator-only knowledge reaches each Infiltrator, eliminated or not, and no other seat', () => {
    const t = buildTranscript(LITERAL_SCENARIO);

    for (const seat of [BIRCH, EMBER]) {
      expect(t.renderFor(seat)).toContain('  Birch selected Cedar to erase.');
      expect(t.renderFor(seat)).toContain('Infiltrators: final target was Cedar.');
    }
    for (const seat of [ASH, CEDAR, DUNE]) {
      expect(t.renderFor(seat)).not.toContain('to erase.');
      expect(t.renderFor(seat)).not.toContain('Infiltrators:');
    }
  });

  it('ENG-TRANS-03: a Hunter who was never authorized sees neither the Infiltrator lines nor a role word', () => {
    const text = buildTranscript(LITERAL_SCENARIO).renderFor(ASH);

    expect(text).toBe(
      ['', '--- Blackout 2 ---', 'Lights on: Cedar was erased. Their role remains hidden.'].join('\n'),
    );
    expect(text).not.toMatch(ROLE_OR_KIND);
  });

  it('ENG-TRANS-03: the naive renderer fails the same check on the literal scenario, naming the leaked Infiltrator line', () => {
    const violations = checkRendering(renderIgnoringVisibility(LITERAL_SCENARIO), LITERAL_SCENARIO);

    expect(violations.length).toBeGreaterThan(0);
    expect(violations.join('\n')).toContain('seat 0: leaked');
    expect(violations.join('\n')).toContain('  Birch selected Cedar to erase.');
  });
});
