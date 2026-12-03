// Trial (02-rules-engine task 9.2). Covers ENG-TRIAL-01 to 03, ENG-TURN-09, and ENG-LING-01, with the
// standing isolation rule: challenges and the ice breaker are off unless a test is about them.
// Offline, fake clock, seeded rng, scripted Brains from tests/helpers. No Math.random and no Date.now.
//
// Times and texts are literals: a 30 s defence (`turnSeconds`), the 6 s minimum linger (LINGER_MS), the
// reading time of a 100-character text (3,000 ms lead + 50 ms a character = 8,000 ms), the 12 s from the accused's
// tally to the vote when nobody can defend (6 s display, then the 6 s linger), and the trial wordings of
// `trialStart` (build/06 section 5).
//
// The trial is reached through the real flow: every living human accuses each accused player, and every AI
// accuses them too (its `accuse` answer is fixed before the Game starts). The accused are picked from the table
// before the Game runs, because seat roles are fixed at construction. Private machinery is reached by bracket
// access (`game['log']`, `game['table']`), as in accusations.test.ts.

import { afterEach, describe, expect, it } from 'vitest';
import type { BrainFactory, SpeakContext } from '../../src/server/agents/contract.js';
import type { Game } from '../../src/server/game.js';
import type { GameConfig, Reveal } from '../../src/shared/protocol.js';
import { createGame, type GameDriver } from '../helpers/game-driver.js';
import type { RecordingHost } from '../helpers/recording-host.js';
import { createScriptedBrain } from '../helpers/scripted-brain.js';
import { codenameOf, createDriverRegistry, humanIdOf, isSeatAlive, killSeats, narrationTexts, nth, phaseEndOf, speakerOf } from '../helpers/engine-fixtures.js';

/** The defence and the discussion texts the scripted AI speaks. Distinct, so the suffix can be checked. */
const DEFENCE_TEXT = 'defence line';
const DISCUSSION_TEXT = 'discussion line';
/** A text of exactly 100 characters: readingMs gives 8,000 ms. */
const HUNDRED_CHARS = 'x'.repeat(100);
/** The defence length: `turnSeconds` 30 (the default config). */
const TURN_MS = 30_000;
/** The reading time of a 100-character text, in ms (ENG-LING-01, build/03 section 19). */
const READING_100_MS = 8_000;
/** The minimum linger, for a text that is struck, silent, or absent (LINGER_MS). */
const LINGER_MIN_MS = 6_000;
/** The display after the tally (LINGER_MS) plus the linger of an empty trial. */
const TALLY_TO_EMPTY_TRIAL_MS = 12_000;

/** The two wordings of `trialStart` for one accused (narration.ts). Literal copies from the brief. */
function oneAccusedLines(name: string): string[] {
  return [
    `${name} stands trial. The accused may speak in their own defence.`,
    `The table has named ${name}. Let the accused answer for it.`,
  ];
}

/** The two wordings of `trialStart` for several accused, given as the already joined names. Literal copies. */
function severalAccusedLines(joined: string): string[] {
  return [
    `${joined} stand trial. The accused may speak in their own defence.`,
    `The table has named ${joined}. Let them answer for it.`,
  ];
}

/** Quiet table: no ice breaker, no challenge windows, one discussion round, the default 25 s input round. */
const QUIET: Partial<GameConfig> = {
  icebreaker: false,
  challenges: false,
  discussionRounds: 1,
};

/** The scripted AI behaviour of one table: what each defence says, and what every AI accuses. */
interface Rig {
  readonly factory: BrainFactory;
  /** Every `speak` call of every AI, in call order, with its seat and the context it received. */
  readonly speaks: { seat: number; ctx: SpeakContext }[];
  /** The codenames every AI accuses. Set before the Game runs, because the accusation round opens at once. */
  readonly plan: { accuse: string[] };
}

/**
 * A BrainFactory that gives each AI seat a scripted Brain. A defence (`ctx.defending`) says `defenceText(seat)`,
 * and a discussion turn says DISCUSSION_TEXT. Every other method is quiet: no hand, no reaction, no grant.
 */
function makeRig(defenceText: (seat: number) => string | null): Rig {
  const speaks: { seat: number; ctx: SpeakContext }[] = [];
  const plan: { accuse: string[] } = { accuse: [] };
  const factory: BrainFactory = (identity) =>
    createScriptedBrain({
      behaviors: {
        accuse: () => [...plan.accuse],
        speak: (ctx: SpeakContext) => {
          speaks.push({ seat: identity.seat, ctx });
          return { text: ctx.defending === true ? defenceText(identity.seat) : DISCUSSION_TEXT };
        },
        statusVote: () => false,
        react: () => null,
        challenge: () => false,
        grant: () => null,
      },
    }).brain;
  return { factory, speaks, plan };
}

/** A built table: the driver, the rig, and the seats by kind, all read before the Game runs. */
interface Table {
  readonly driver: GameDriver;
  readonly rig: Rig;
  /** Codename of every seat. */
  readonly names: ReadonlyMap<number, string>;
  /** AI seats, ascending. */
  readonly ai: readonly number[];
  /** Human seats, ascending. */
  readonly human: readonly number[];
}

const drivers = createDriverRegistry();

afterEach(() => {
  drivers.abortAll();
});

/** Builds a mode 'ai' table of 5 humans and 3 AI with `config` over QUIET. The Game is not started. */
function table(config: Partial<GameConfig>, defenceText: (seat: number) => string | null = () => DEFENCE_TEXT): Table {
  const rig = makeRig(defenceText);
  const driver = createGame({
    mode: 'ai',
    humans: 5,
    ais: 3,
    seed: 29,
    brain: rig.factory,
    config: { ...QUIET, ...config },
  });
  drivers.track(driver);
  const seats = driver.game.snapshot().seats;
  const names = new Map<number, string>();
  for (const seat of seats) {
    names.set(seat.seat, seat.codename);
  }
  const ai = seats
    .filter((seat) => seat.isAI)
    .map((seat) => seat.seat)
    .sort((a, b) => a - b);
  const human = seats
    .filter((seat) => seat.humanId !== null)
    .map((seat) => seat.seat)
    .sort((a, b) => a - b);
  return { driver, rig, names, ai, human };
}

/** The last item. Throws on an empty list. */
function lastOf<T>(list: readonly T[]): T {
  return nth(list, list.length - 1);
}

/** The living human seat that is not in `exclude`, the lowest one. Throws when none is left. */
function humanNotIn(t: Table, exclude: readonly number[]): number {
  const found = t.human.find((seat) => !exclude.includes(seat) && isSeatAlive(t.driver.game, seat));
  if (found === undefined) {
    throw new Error('no living human outside the given seats');
  }
  return found;
}

/**
 * Starts the Game and reaches `day_trial`. Every living human accuses each accused seat (except itself), and the AI
 * accusers name the accused too. `accused` is given in any order. The trial's first defence is open on return.
 */
async function reachTrial(t: Table, accused: readonly number[]): Promise<void> {
  t.rig.plan.accuse = accused.map((seat) => codenameOf(t.driver.game, seat));
  void t.driver.run();
  await t.driver.advanceToPhase('day_accuse');
  for (const accuser of t.human) {
    for (const target of accused) {
      if (accuser !== target) {
        t.driver.sendAs(accuser, { t: 'accuse', targetSeat: target, accused: true });
      }
    }
  }
  await t.driver.advanceToPhase('day_trial');
}

/** The notice texts a member received, in order. */
function noticesOf(t: Table, memberId: string): string[] {
  return t.driver.host.messagesTo(memberId, 'notice').map((message) => message.text);
}

/** The reveals a member received, in order. */
function revealsOf(host: RecordingHost, memberId: string): Reveal[] {
  return host.messagesTo(memberId, 'reveal').map((message) => message.reveal);
}

/** The reveals of the trial: those received after the first `baseline` ones. */
function trialReveals(t: Table, baseline: number): Reveal[] {
  return revealsOf(t.driver.host, 'h0').slice(baseline);
}

/** The defence calls the accused Brains received. */
function defenceCalls(t: Table): { seat: number; ctx: SpeakContext }[] {
  return t.rig.speaks.filter((record) => record.ctx.defending === true);
}

/** The linger length: the public end of the linger minus the time the reveal was made. */
function lingerAfter(t: Table, reveal: Reveal): number {
  return phaseEndOf(t.driver.game) - reveal.at;
}

describe('ENG-TRIAL-01: the trialStart announcement', () => {
  it('ENG-TRIAL-01: one accused is named in the singular wording and nobody else is', async () => {
    const t = table({});
    const a = nth(t.ai, 0);
    await reachTrial(t, [a]);

    const lines = narrationTexts(t.driver.host, 'h0');
    const named = codenameOf(t.driver.game, a);
    expect(lines.filter((text) => oneAccusedLines(named).includes(text))).toHaveLength(1);
    expect(lines.filter((text) => text.includes(' stand trial.'))).toHaveLength(0);
  });

  it('ENG-TRIAL-01 contrast: two accused get the plural wording with "A and B", not the singular wording', async () => {
    const t = table({});
    const [a, b] = [nth(t.ai, 0), nth(t.ai, 1)];
    await reachTrial(t, [a, b]);

    const lines = narrationTexts(t.driver.host, 'h0');
    const joined = `${codenameOf(t.driver.game, a)} and ${codenameOf(t.driver.game, b)}`;
    expect(lines.filter((text) => severalAccusedLines(joined).includes(text))).toHaveLength(1);
    expect(lines.filter((text) => oneAccusedLines(codenameOf(t.driver.game, a)).includes(text))).toHaveLength(0);
    expect(lines.filter((text) => oneAccusedLines(codenameOf(t.driver.game, b)).includes(text))).toHaveLength(0);
  });

  it('ENG-TRIAL-01: three accused are joined as "A, B and C" in ascending seat order', async () => {
    const t = table({});
    const [a, b, c] = [nth(t.ai, 0), nth(t.ai, 1), nth(t.ai, 2)];
    await reachTrial(t, [c, a, b]);

    const joined = `${codenameOf(t.driver.game, a)}, ${codenameOf(t.driver.game, b)} and ${codenameOf(t.driver.game, c)}`;
    const lines = narrationTexts(t.driver.host, 'h0');
    expect(lines.filter((text) => severalAccusedLines(joined).includes(text))).toHaveLength(1);
  });
});

describe('ENG-TRIAL-01: one defence turn per accused, in ascending seat order', () => {
  it('ENG-TRIAL-01: three accused defend in seat order, each for one turn of turnSeconds', async () => {
    const t = table({});
    const [a, b, c] = [nth(t.ai, 0), nth(t.ai, 1), nth(t.ai, 2)];
    await reachTrial(t, [c, a, b]);
    const baseline = revealsOf(t.driver.host, 'h0').length;
    const firstEnd = t.driver.game.snapshot().turn?.endsAt ?? -1;

    await t.driver.advanceThroughTurn();
    const secondEnd = t.driver.game.snapshot().turn?.endsAt ?? -1;
    expect(secondEnd - firstEnd).toBe(TURN_MS);

    await t.driver.advanceToPhase('day_vote');
    expect(trialReveals(t, baseline).map((reveal) => reveal.seat)).toEqual([a, b, c]);
  });

  it('ENG-TRIAL-01 contrast: the same three accused, all alive, all defend', async () => {
    // Control for the skipped-seat test.
    const t = table({});
    const [a, b, c] = [nth(t.ai, 0), nth(t.ai, 1), nth(t.ai, 2)];
    await reachTrial(t, [c, a, b]);
    const baseline = revealsOf(t.driver.host, 'h0').length;
    await t.driver.advanceToPhase('day_vote');
    expect(trialReveals(t, baseline)).toHaveLength(3);
  });

  it('ENG-TRIAL-01: the defence is shown with the Transcript suffix " (defending)" and a discussion line has none', async () => {
    const t = table({});
    const [a, b] = [nth(t.ai, 0), nth(t.ai, 1)];
    await reachTrial(t, [a, b]);
    await t.driver.advanceToPhase('day_vote');

    const viewer = humanNotIn(t, [a, b]);
    const view = t.driver.game['log'].renderFor(viewer);
    expect(view).toContain(`${codenameOf(t.driver.game, a)} (defending): "${DEFENCE_TEXT}"`);
    expect(view).toContain(`${codenameOf(t.driver.game, b)} (defending): "${DEFENCE_TEXT}"`);
    // Contrast: the same speaker's discussion line carries no suffix, and a defence never appears without one.
    expect(view).toContain(`${codenameOf(t.driver.game, a)}: "${DISCUSSION_TEXT}"`);
    expect(view).not.toContain(`${codenameOf(t.driver.game, a)}: "${DEFENCE_TEXT}"`);
  });
});

describe('ENG-TURN-09: the defence context reaches the Brain', () => {
  it('ENG-TURN-09: each AI accused gets one speak call with defending true and the accused codenames', async () => {
    const t = table({});
    const [a, b, c] = [nth(t.ai, 0), nth(t.ai, 1), nth(t.ai, 2)];
    await reachTrial(t, [c, a, b]);
    await t.driver.advanceToPhase('day_vote');

    const defences = defenceCalls(t);
    expect(defences.map((record) => record.seat)).toEqual([a, b, c]);
    const everyone = [codenameOf(t.driver.game, a), codenameOf(t.driver.game, b), codenameOf(t.driver.game, c)];
    for (const record of defences) {
      expect(record.ctx.suspects).toEqual(everyone);
    }
  });

  it('ENG-TURN-09 contrast: a discussion speak call has no defending flag and no suspects', async () => {
    const t = table({});
    const [a, b] = [nth(t.ai, 0), nth(t.ai, 1)];
    await reachTrial(t, [a, b]);
    await t.driver.advanceToPhase('day_vote');

    const discussion = t.rig.speaks.filter((record) => record.ctx.defending !== true);
    expect(discussion.length).toBeGreaterThan(0);
    for (const record of discussion) {
      expect(record.ctx.defending).toBeUndefined();
      expect(record.ctx.suspects).toBeUndefined();
    }
  });
});

describe('ENG-TRIAL-02: upcoming speakers, reactions, and no challenge', () => {
  it('ENG-TRIAL-02: during each defence upcomingSpeakers lists the accused still to come', async () => {
    const t = table({});
    const [a, b, c] = [nth(t.ai, 0), nth(t.ai, 1), nth(t.ai, 2)];
    await reachTrial(t, [a, b, c]);
    expect(t.driver.game.snapshot().upcomingSpeakers).toEqual([b, c]);

    await t.driver.advanceThroughTurn();
    expect(speakerOf(t.driver.game)).toBe(b);
    expect(t.driver.game.snapshot().upcomingSpeakers).toEqual([c]);

    await t.driver.advanceThroughTurn();
    expect(speakerOf(t.driver.game)).toBe(c);
    expect(t.driver.game.snapshot().upcomingSpeakers).toEqual([]);
  });

  it('ENG-TRIAL-02: a thumbs gesture from a living bystander is published during a defence; a dead bystander is ignored', async () => {
    const t = table({});
    const [a, b] = [nth(t.ai, 0), nth(t.ai, 1)];
    await reachTrial(t, [a, b]);
    const live = humanNotIn(t, [a, b]);
    const dead = t.human.find((seat) => seat !== live && !(seat === a || seat === b));
    if (dead === undefined) throw new Error('no second bystander');
    killSeats(t.driver.game, [dead]);

    t.driver.sendAs(dead, { t: 'gesture', kind: 'thumbs_down' });
    t.driver.sendAs(live, { t: 'gesture', kind: 'thumbs_up' });
    await t.driver.advanceThroughTurn();

    const gestures = t.driver.host.messagesTo('h0', 'gesture').map((message) => message.gesture);
    expect(gestures.filter((gesture) => gesture.fromSeat === live && gesture.kind === 'thumbs_up')).toHaveLength(1);
    expect(gestures.filter((gesture) => gesture.fromSeat === dead)).toHaveLength(0);
  });

  it('ENG-TRIAL-02: a challenge hand that counts in discussion is ignored in a defence, and no challenge window opens', async () => {
    const t = table({ challenges: true, icebreaker: false });
    void t.driver.run();
    await t.driver.advanceToPhase('day_discussion');
    const speaker = speakerOf(t.driver.game);
    const next = t.driver.game.snapshot().upcomingSpeakers[0];
    const early = t.human.find((seat) => seat !== speaker && seat !== next);
    if (early === undefined) throw new Error('no eligible human');
    t.driver.sendAs(early, { t: 'challenge', raised: true });
    // Contrast: in discussion the hand is accepted and kept as an early hand.
    expect(t.driver.game.snapshot().earlyChallengeHands).toContain(early);

    const [a, b] = [nth(t.ai, 0), nth(t.ai, 1)];
    await reachTrial(t, [a, b]);
    expect(t.driver.game.snapshot().challenge).toBeNull();

    const bystander = humanNotIn(t, [a, b]);
    t.driver.sendAs(bystander, { t: 'challenge', raised: true });
    expect(t.driver.game.snapshot().challenge).toBeNull();
    expect(t.driver.game.snapshot().earlyChallengeHands).toEqual([]);

    await t.driver.advanceThroughTurn();
    expect(t.driver.game.snapshot().challenge).toBeNull();
    expect(t.driver.game.snapshot().phase).toBe('day_trial');
  });
});

describe('ENG-TRIAL-03: an accused no longer alive is skipped', () => {
  it('ENG-TRIAL-03: a dead accused, killed before its turn, gets no turn and no defence call', async () => {
    const t = table({});
    const [a, b, c] = [nth(t.ai, 0), nth(t.ai, 1), nth(t.ai, 2)];
    await reachTrial(t, [a, b, c]);
    const baseline = revealsOf(t.driver.host, 'h0').length;
    killSeats(t.driver.game, [b]);

    await t.driver.advanceToPhase('day_vote');
    expect(trialReveals(t, baseline).map((reveal) => reveal.seat)).toEqual([a, c]);
    expect(defenceCalls(t).map((record) => record.seat)).toEqual([a, c]);
  });

  it('ENG-TRIAL-03 contrast: with every accused alive, the middle accused defends', async () => {
    const t = table({});
    const [a, b, c] = [nth(t.ai, 0), nth(t.ai, 1), nth(t.ai, 2)];
    await reachTrial(t, [a, b, c]);
    const baseline = revealsOf(t.driver.host, 'h0').length;
    await t.driver.advanceToPhase('day_vote');
    expect(trialReveals(t, baseline).map((reveal) => reveal.seat)).toEqual([a, b, c]);
  });

  it('ENG-TRIAL-03, ENG-LING-01: the last accused dead, the linger holds the latest visible defence (not the 6 s minimum)', async () => {
    const t = table({}, () => HUNDRED_CHARS);
    const [a, b, c] = [nth(t.ai, 0), nth(t.ai, 1), nth(t.ai, 2)];
    await reachTrial(t, [a, b, c]);
    await t.driver.advanceThroughTurn(); // a's turn ends; b's turn opens
    killSeats(t.driver.game, [c]);
    await t.driver.advanceThroughTurn(); // b's turn ends; c is skipped; the linger opens

    const last = lastOf(revealsOf(t.driver.host, 'h0'));
    expect(last.seat).toBe(b);
    expect(lingerAfter(t, last)).toBe(READING_100_MS);
  });

  it('ENG-TRIAL-03: every accused dead when the trial opens gives no defence and a 12 s hold from the tally', async () => {
    const t = table({});
    const [a, b] = [nth(t.ai, 0), nth(t.ai, 1)];
    t.rig.plan.accuse = [codenameOf(t.driver.game, a), codenameOf(t.driver.game, b)];
    void t.driver.run();
    await t.driver.advanceToPhase('day_accuse');
    for (const accuser of t.human) {
      for (const target of [a, b]) {
        t.driver.sendAs(accuser, { t: 'accuse', targetSeat: target, accused: true });
      }
    }
    const accuseEnd = phaseEndOf(t.driver.game);
    await t.driver.clock.advanceTo(accuseEnd);
    expect(t.driver.game.snapshot().suspects).toEqual([a, b]);
    killSeats(t.driver.game, [a, b]);

    await t.driver.advanceToPhase('day_trial');
    const baseline = revealsOf(t.driver.host, 'h0').length;
    expect(t.driver.game.snapshot().turn).toBeNull();
    const lingerEnd = phaseEndOf(t.driver.game);
    expect(lingerEnd - accuseEnd).toBe(TALLY_TO_EMPTY_TRIAL_MS);

    await t.driver.clock.advanceTo(lingerEnd - 1);
    expect(t.driver.game.phase).toBe('day_trial');
    await t.driver.clock.advanceTo(lingerEnd);
    expect(t.driver.game.phase).toBe('day_vote');
    expect(trialReveals(t, baseline)).toHaveLength(0);
  });
});

describe('ENG-LING-01: the linger after the last defence', () => {
  it('ENG-LING-01: a 100-character last defence holds for 8,000 ms, then the vote begins', async () => {
    const t = table({}, () => HUNDRED_CHARS);
    const [a, c] = [nth(t.ai, 0), nth(t.ai, 1)];
    await reachTrial(t, [a, c]);
    await t.driver.advanceThroughTurn(); // a's defence ends; c's opens
    expect(speakerOf(t.driver.game)).toBe(c);
    await t.driver.advanceThroughTurn(); // c's defence ends; the linger opens

    const last = lastOf(trialReveals(t, 0));
    expect(last.seat).toBe(c);
    expect(last.text).toBe(HUNDRED_CHARS);
    const lingerEnd = phaseEndOf(t.driver.game);
    expect(lingerAfter(t, last)).toBe(READING_100_MS);

    await t.driver.clock.advanceTo(lingerEnd - 1);
    expect(t.driver.game.phase).toBe('day_trial');
    await t.driver.clock.advanceTo(lingerEnd);
    expect(t.driver.game.phase).toBe('day_vote');
  });

  it('ENG-LING-01 contrast: a silent last defence holds for the 6,000 ms minimum, not the reading time', async () => {
    const t = table({}, () => null);
    const [a, c] = [nth(t.ai, 0), nth(t.ai, 1)];
    await reachTrial(t, [a, c]);
    await t.driver.advanceThroughTurn();
    await t.driver.advanceThroughTurn();

    const last = lastOf(trialReveals(t, 0));
    expect(last.seat).toBe(c);
    expect(last.text).toBeNull();
    expect(lingerAfter(t, last)).toBe(LINGER_MIN_MS);
  });
});

describe('ENG-TURN-04 with ENG-TRIAL-02: who may send during a trial', () => {
  it('ENG-TURN-04: a bystander gets "You can only send during your speaking turn."; an accused whose turn has not come gets "Not your turn yet."; the accused in turn sends', async () => {
    const t = table({});
    const aiFirst = nth(t.ai, 0);
    const humanLater = t.human.find((seat) => seat > aiFirst);
    if (humanLater === undefined) throw new Error('no human seat after the first AI seat');
    await reachTrial(t, [aiFirst, humanLater]);
    expect(speakerOf(t.driver.game)).toBe(aiFirst);
    expect(t.driver.game.snapshot().upcomingSpeakers).toEqual([humanLater]);

    const bystander = humanNotIn(t, [aiFirst, humanLater]);
    const later = humanIdOf(t.driver.game, humanLater);
    const other = humanIdOf(t.driver.game, bystander);

    t.driver.sendAs(humanLater, { t: 'say', text: 'too early' });
    expect(lastOf(noticesOf(t, later))).toBe('Not your turn yet. Keep typing; send when the turn comes to you.');

    t.driver.sendAs(bystander, { t: 'say', text: 'not my turn' });
    expect(lastOf(noticesOf(t, other))).toBe('You can only send during your speaking turn.');

    await t.driver.advanceThroughTurn();
    expect(speakerOf(t.driver.game)).toBe(humanLater);

    t.driver.sendAs(humanLater, { t: 'say', text: 'my own defence' });
    expect(lastOf(noticesOf(t, later))).toBe(
      'Sent. The table sees it when your turn ends, and you can still edit it until then.',
    );

    await t.driver.advanceThroughTurn();
    const reveals = trialReveals(t, 0).map((reveal) => reveal.text);
    expect(reveals).toContain('my own defence');
    expect(reveals).not.toContain('too early');
    expect(reveals).not.toContain('not my turn');
    expect(t.driver.game['log'].renderFor(bystander)).toContain(`${codenameOf(t.driver.game, humanLater)} (defending): "my own defence"`);
  });
});

describe('ENG-TRIAL-01 with the default config: icebreaker and challenges on', () => {
  it('ENG-TRIAL-02: with the default config the defence runs and no challenge window opens during it', async () => {
    const t = table({ icebreaker: true, challenges: true });
    const a = nth(t.ai, 0);
    await reachTrial(t, [a]);

    expect(t.driver.game.snapshot().challenge).toBeNull();
    expect(narrationTexts(t.driver.host, 'h0').filter((text) => oneAccusedLines(codenameOf(t.driver.game, a)).includes(text))).toHaveLength(1);
    await t.driver.advanceToPhase('day_vote');
    expect(defenceCalls(t).map((record) => record.seat)).toEqual([a]);
    expect(t.driver.game.snapshot().challenge).toBeNull();
  });
});

