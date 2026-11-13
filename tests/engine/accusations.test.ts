// Accusations (02-rules-engine task 9.1). Covers ENG-ACC-01 to ENG-ACC-06, ENG-RULE-02, ENG-AI-01, ENG-AI-03,
// ENG-AI-06, ENG-LIFE-07, ENG-REACT-01, ENG-REACT-03, and ENG-NARR-03, plus the privacy part of ENG-LIFE-08.
// Offline, fake clock, seeded rng, scripted Brains from tests/helpers. No Math.random and no Date.now.
//
// Each accepted case has a contrast. Times and thresholds are literals from the brief: a 25 s input round
// (`accuseSeconds`), a 24 s AI budget, a 6 s display (`LINGER_MS`), a 9 s no-trial result (`RESULT_MS`), and
// the rule `accusers × 2 > living − 1`.
//
// Private machinery is reached by bracket access, as in status-vote.test.ts. `kill` edits a seat record before the
// Game starts. The second round in the call-start test calls the private `accusations` slot directly, because the
// loop parks in the placeholder blackout slot (task 10.x) and cannot reach a second Day on its own.

import { describe, expect, it, afterEach } from 'vitest';
import type { BrainFactory } from '../../src/server/agents/contract.js';
import type { Game } from '../../src/server/game.js';
import {
  EMPTY_PRIVATE_STATE,
  type AccusationResult,
  type GameConfig,
  type ServerMessage,
} from '../../src/shared/protocol.js';
import type { RoutedClientMessage } from '../../src/server/validation.js';
import { settle } from '../helpers/fake-clock.js';
import { createGame, STEP_MS, type GameDriver } from '../helpers/game-driver.js';
import type { RecordingHost } from '../helpers/recording-host.js';
import { createScriptedBrain, type BrainCall, type ScriptedBrainHandle } from '../helpers/scripted-brain.js';
import { codenameOf, createDriverRegistry, humanIdOf, killSeats, narrationTexts, narrowTo, phaseEndOf, requireLastState, seatAt } from '../helpers/engine-fixtures.js';

/** `accuseSeconds` used by every round here (the brief's default). */
const ACCUSE_MS = 25_000;
/** The AI budget of a round: `accuseSeconds` minus 1 s (ENG-AI-03). */
const AI_BUDGET_MS = 24_000;
/** The display after the tally: `LINGER_MS` at pauseScale 1. */
const LINGER_HOLD_MS = 6_000;
/** The no-trial result: `RESULT_MS` at pauseScale 1. */
const RESULT_HOLD_MS = 9_000;

/** The two wordings of `accuseStart` (narration.ts). Literal copies, not read from the code under test. */
const ACCUSE_START_TEXTS: readonly string[] = [
  'The talking is over. Mark everyone you suspect; anyone named by more than half of the other remaining players stands trial.',
  'Accusations. Mark every player you do not trust. More than half of the other remaining players must accuse someone to send them to trial.',
];

/** The two wordings of `noTrial` (narration.ts). Literal copies. */
const NO_TRIAL_TEXTS: readonly string[] = [
  'Nobody was accused by a majority. The table cannot agree, and nobody stands trial today.',
  'No suspect gathers a majority. The day ends without a trial.',
];

/** Quiet table: no ice breaker, no challenges, one discussion round, and the default 25 s input round. */
const QUIET: Partial<GameConfig> = {
  icebreaker: false,
  challenges: false,
  discussionRounds: 1,
  accuseSeconds: 25,
};

const drivers = createDriverRegistry();

afterEach(() => {
  drivers.abortAll();
});

/** The names an AI seat accuses when its `accuse` call is answered. */
type Answer = (seat: number) => string[] | Promise<string[]>;

/**
 * A BrainFactory that gives every AI seat a scripted Brain. Its `accuse` returns `answer(seat)`. Its other methods
 * answer quietly (no speech, no hand, no reaction), so only accusations move. Each Brain is kept by seat.
 */
function rigBrains(answer: Answer): { factory: BrainFactory; handles: Map<number, ScriptedBrainHandle> } {
  const handles = new Map<number, ScriptedBrainHandle>();
  const factory: BrainFactory = (identity) => {
    const handle = createScriptedBrain({
      behaviors: {
        accuse: () => answer(identity.seat),
        speak: () => ({ text: null }),
        statusVote: () => false,
        react: () => null,
        challenge: () => false,
        grant: () => null,
      },
    });
    handles.set(identity.seat, handle);
    return handle.brain;
  };
  return { factory, handles };
}

interface BuildOptions {
  humans: number;
  ais: number;
  /** Leaves this many players alive before the Game starts (AI seats die first, then humans from the highest down). */
  living?: number;
  config?: Partial<GameConfig>;
  /** Overrides the default answer, which reads `plan`. */
  answer?: Answer;
}

interface Built {
  driver: GameDriver;
  /** The names each AI seat accuses. The test fills it before the round opens. */
  plan: Map<number, string[]>;
  handles: Map<number, ScriptedBrainHandle>;
}

/** Builds a driver in mode 'ai' (AI infiltrators, human hunters). The Game is constructed but not started. */
function build(options: BuildOptions): Built {
  const plan = new Map<number, string[]>();
  const answer: Answer = options.answer ?? ((seat) => [...(plan.get(seat) ?? [])]);
  const rig = rigBrains(answer);
  const driver = drivers.track(
    createGame({
      mode: 'ai',
      humans: options.humans,
      ais: options.ais,
      seed: 11,
      brain: rig.factory,
      config: { ...QUIET, ...options.config },
    }),
  );
  if (options.living !== undefined) {
    narrowTo(driver, options.living);
  }
  return { driver, plan, handles: rig.handles };
}

/** Living human seats, ascending. */
function livingHumanSeats(driver: GameDriver): number[] {
  return driver.game
    .snapshot()
    .seats.filter((seat) => seat.humanId !== null && seat.alive)
    .map((seat) => seat.seat)
    .sort((a, b) => a - b);
}

/** Living AI seats, ascending. */
function livingAiSeats(driver: GameDriver): number[] {
  return driver.game
    .snapshot()
    .seats.filter((seat) => seat.isAI && seat.alive)
    .map((seat) => seat.seat)
    .sort((a, b) => a - b);
}

/**
 * Starts the Game and steps to the accusation input round. Returns the absolute end of the round. The round opens
 * within one step, so its start is `end − accuseSeconds × 1000`.
 */
async function openRound(driver: GameDriver): Promise<number> {
  void driver.run();
  await driver.advanceToPhase('day_accuse');
  return phaseEndOf(driver.game);
}

/** Advances the clock to the absolute end of the input round. The tally is published in the same step. */
async function closeRound(driver: GameDriver, endsAt: number): Promise<void> {
  await driver.clock.advanceTo(endsAt);
}

/** The private accusation marks of a member, as its newest state shows them. */
function marksOf(host: RecordingHost, memberId: string): number[] {
  return requireLastState(host, memberId).priv.yourAccusations;
}

/** The accusation tally a member received. Throws when no `accusations` message reached it. */
function accusationsOf(host: RecordingHost, memberId: string): AccusationResult {
  const last = host.messagesTo(memberId, 'accusations').at(-1);
  if (last === undefined) {
    throw new Error(`no accusations message reached ${memberId}`);
  }
  return last.result;
}

/** The tally line of one seat. Throws when the seat has no line. */
function tallyFor(result: AccusationResult, seat: number): AccusationResult['tallies'][number] {
  const line = result.tallies.find((tally) => tally.seat === seat);
  if (line === undefined) {
    throw new Error(`no tally for seat ${seat}`);
  }
  return line;
}

/** The `accuse` calls one AI seat received. */
function accuseCalls(handles: Map<number, ScriptedBrainHandle>, seat: number): BrainCall[] {
  return (handles.get(seat)?.calls ?? []).filter((call) => call.method === 'accuse');
}

/**
 * Every member other than `owner` that received a state showing a non-empty `yourAccusations`. The Game sends marks
 * only to their owner, so any entry here is a leak. Owner states are never inspected.
 */
function membersShowingMarks(host: RecordingHost, owner: string): string[] {
  const leaked: string[] = [];
  for (const memberId of host.members()) {
    if (memberId === owner) {
      continue;
    }
    const shows = host.messagesTo(memberId, 'state').some((message) => message.priv.yourAccusations.length > 0);
    if (shows) {
      leaked.push(memberId);
    }
  }
  return leaked;
}

/** Every living human's member id, ascending by seat. */
function humanMembers(driver: GameDriver): string[] {
  return livingHumanSeats(driver).map((seat) => humanIdOf(driver.game, seat));
}

describe('ENG-ACC-01: the accusation input round', () => {
  it('ENG-ACC-01, ENG-NARR-03: day_accuse opens for 25 s and announces accuseStart to every member', async () => {
    const { driver } = build({ humans: 4, ais: 2 });
    const endsAt = await openRound(driver);
    const opened = driver.clock.now();

    expect(driver.game.phase).toBe('day_accuse');
    // Opened within the last step: the start is endsAt − 25 000, and now lies in [start, start + STEP_MS).
    const start = endsAt - ACCUSE_MS;
    expect(opened - start).toBeGreaterThanOrEqual(0);
    expect(opened - start).toBeLessThan(STEP_MS);

    expect(narrationTexts(driver.host, 'h0').filter((text) => ACCUSE_START_TEXTS.includes(text))).toHaveLength(1);
    expect(narrationTexts(driver.host, 'h1').filter((text) => ACCUSE_START_TEXTS.includes(text))).toHaveLength(1);
    driver.host.assertNoSchemaErrors();
  });

  it('ENG-ACC-01 contrast: with accuseSeconds 10 the round closes 10 000 ms after it opens, not 25 000 ms', async () => {
    const { driver } = build({ humans: 4, ais: 2, config: { accuseSeconds: 10 } });
    const endsAt = await openRound(driver);
    const opened = driver.clock.now();

    expect(endsAt - opened).toBeGreaterThan(9_000);
    expect(endsAt - opened).toBeLessThanOrEqual(10_000);
  });

  it('ENG-ACC-01 contrast: no accuseStart text is announced before the round opens', async () => {
    const { driver } = build({ humans: 4, ais: 2 });
    void driver.run();
    await driver.advanceToPhase('day_discussion');
    expect(narrationTexts(driver.host, 'h0').filter((text) => ACCUSE_START_TEXTS.includes(text))).toHaveLength(0);
  });
});

describe('ENG-ACC-02: marks are set and cleared privately, idempotently', () => {
  it('ENG-ACC-02: a set mark shows in the sender private state, ascending, and pushes nothing to another member', async () => {
    const { driver } = build({ humans: 4, ais: 2 });
    await openRound(driver);
    const living = livingHumanSeats(driver);
    const sender = seatAt(living, 0);
    const other = humanIdOf(driver.game, seatAt(living, 1));
    const otherPushes = driver.host.messagesTo(other, 'state').length;

    driver.sendAs(sender, { t: 'accuse', targetSeat: 3, accused: true });
    driver.sendAs(sender, { t: 'accuse', targetSeat: 1, accused: true });

    expect(marksOf(driver.host, humanIdOf(driver.game, sender))).toEqual([1, 3]);
    expect(marksOf(driver.host, other)).toEqual([]);
    expect(driver.host.messagesTo(other, 'state')).toHaveLength(otherPushes);
  });

  it('ENG-ACC-02 contrast: before any mark is set, the sender private state lists none', async () => {
    const { driver } = build({ humans: 4, ais: 2 });
    await openRound(driver);
    const sender = seatAt(livingHumanSeats(driver), 0);
    const memberId = humanIdOf(driver.game, sender);
    expect(marksOf(driver.host, memberId)).toEqual([]);
    driver.sendAs(sender, { t: 'accuse', targetSeat: 3, accused: true });
    expect(marksOf(driver.host, memberId)).toEqual([3]);
  });

  it('ENG-ACC-02: clearing a mark removes it, and clearing an unmarked target changes nothing', async () => {
    const { driver } = build({ humans: 4, ais: 2 });
    await openRound(driver);
    const sender = seatAt(livingHumanSeats(driver), 0);
    const memberId = humanIdOf(driver.game, sender);

    driver.sendAs(sender, { t: 'accuse', targetSeat: 2, accused: true });
    driver.sendAs(sender, { t: 'accuse', targetSeat: 3, accused: true });
    driver.sendAs(sender, { t: 'accuse', targetSeat: 2, accused: false });
    expect(marksOf(driver.host, memberId)).toEqual([3]);

    const pushes = driver.host.messagesTo(memberId, 'state').length;
    driver.sendAs(sender, { t: 'accuse', targetSeat: 1, accused: false });
    expect(driver.host.messagesTo(memberId, 'state')).toHaveLength(pushes);
    expect(marksOf(driver.host, memberId)).toEqual([3]);
  });

  it('ENG-ACC-02: repeated sets and clears cause no further change or push (idempotent)', async () => {
    const { driver } = build({ humans: 4, ais: 2 });
    await openRound(driver);
    const sender = seatAt(livingHumanSeats(driver), 0);
    const memberId = humanIdOf(driver.game, sender);

    driver.sendAs(sender, { t: 'accuse', targetSeat: 2, accused: true });
    const afterFirstSet = driver.host.messagesTo(memberId, 'state').length;
    driver.sendAs(sender, { t: 'accuse', targetSeat: 2, accused: true });
    driver.sendAs(sender, { t: 'accuse', targetSeat: 2, accused: true });
    expect(driver.host.messagesTo(memberId, 'state')).toHaveLength(afterFirstSet);
    expect(marksOf(driver.host, memberId)).toEqual([2]);

    driver.sendAs(sender, { t: 'accuse', targetSeat: 2, accused: false });
    const afterClear = driver.host.messagesTo(memberId, 'state').length;
    expect(afterClear).toBe(afterFirstSet + 1);
    driver.sendAs(sender, { t: 'accuse', targetSeat: 2, accused: false });
    expect(driver.host.messagesTo(memberId, 'state')).toHaveLength(afterClear);
    expect(marksOf(driver.host, memberId)).toEqual([]);
  });
});

describe('ENG-ACC-02: invalid targets and values are ignored', () => {
  it('ENG-ACC-02: self, a dead seat, a nonexistent seat, and a non-boolean value leave no mark and no push', async () => {
    const { driver } = build({ humans: 4, ais: 2 });
    const deadSeat = seatAt(livingAiSeats(driver), 0);
    killSeats(driver.game, [deadSeat]);
    await openRound(driver);
    const living = livingHumanSeats(driver);
    const sender = seatAt(living, 0);
    const memberId = humanIdOf(driver.game, sender);
    const pushes = driver.host.messagesTo(memberId, 'state').length;

    driver.sendAs(sender, { t: 'accuse', targetSeat: sender, accused: true });
    driver.sendAs(sender, { t: 'accuse', targetSeat: deadSeat, accused: true });
    driver.sendAs(sender, { t: 'accuse', targetSeat: 99, accused: true });
    const wrongValue: RoutedClientMessage = JSON.parse(
      `{"t":"accuse","targetSeat":${seatAt(living, 1)},"accused":"yes"}`,
    );
    driver.sendAs(sender, wrongValue);

    expect(marksOf(driver.host, memberId)).toEqual([]);
    expect(driver.host.messagesTo(memberId, 'state')).toHaveLength(pushes);
    expect(driver.game.snapshot().accusationMarks).toEqual([]);
  });

  it('ENG-ACC-02 contrast: a living other seat is accepted in the same round from the same sender', async () => {
    const { driver } = build({ humans: 4, ais: 2 });
    await openRound(driver);
    const living = livingHumanSeats(driver);
    const sender = seatAt(living, 0);
    const target = seatAt(living, 1);
    driver.sendAs(sender, { t: 'accuse', targetSeat: target, accused: true });
    expect(marksOf(driver.host, humanIdOf(driver.game, sender))).toEqual([target]);
  });

  it('ENG-LIFE-09, ENG-ACC-02: a seatless member cannot mark anyone, and receives no state from the mark', async () => {
    const { driver } = build({ humans: 4, ais: 2 });
    await openRound(driver);
    const sender = seatAt(livingHumanSeats(driver), 0);
    driver.host.addMember('spectator', true);
    driver.game.handle('spectator', { t: 'accuse', targetSeat: seatAt(livingHumanSeats(driver), 1), accused: true });
    expect(driver.game.snapshot().accusationMarks).toEqual([]);
    expect(driver.host.messagesTo('spectator', 'state')).toHaveLength(0);
    expect(marksOf(driver.host, humanIdOf(driver.game, sender))).toEqual([]);
  });
});

describe('ENG-ACC-02, ENG-ACC-04: marks stay private until the simultaneous tally', () => {
  it('ENG-ACC-02: during the round no other member sees the marks, and no accusations message or public tally exists', async () => {
    const { driver } = build({ humans: 4, ais: 2 });
    const endsAt = await openRound(driver);
    const living = livingHumanSeats(driver);
    const accuser = seatAt(living, 0);
    const target = seatAt(living, 1);
    const accuserId = humanIdOf(driver.game, accuser);
    driver.sendAs(accuser, { t: 'accuse', targetSeat: target, accused: true });
    await driver.clock.advanceTo(endsAt - 1_000);

    expect(marksOf(driver.host, accuserId)).toEqual([target]);
    expect(membersShowingMarks(driver.host, accuserId)).toEqual([]);
    expect(driver.host.publicLog.some((entry) => entry.message.t === 'accusations')).toBe(false);
    const pub = requireLastState(driver.host, humanIdOf(driver.game, target)).pub;
    expect(pub.accusationsRevealed).toBe(false);
    expect(pub.suspects).toEqual([]);
    expect(pub.accusationResult).toBeNull();
  });

  it('ENG-ACC-04: the revealed tally is identical for every member and lists the mark as an accuser after the round', async () => {
    const { driver } = build({ humans: 4, ais: 2 });
    const endsAt = await openRound(driver);
    const living = livingHumanSeats(driver);
    const accuser = seatAt(living, 0);
    const target = seatAt(living, 1);
    driver.sendAs(accuser, { t: 'accuse', targetSeat: target, accused: true });
    await closeRound(driver, endsAt);

    const members = humanMembers(driver);
    const first = accusationsOf(driver.host, members[0] ?? '');
    for (const memberId of members) {
      expect(driver.host.messagesTo(memberId, 'accusations')).toHaveLength(1);
      expect(accusationsOf(driver.host, memberId)).toEqual(first);
    }
    expect(tallyFor(first, target)).toMatchObject({ accusers: [accuser], eligible: 5, onTrial: false });
    driver.host.assertNoSchemaErrors();
  });

  it('ENG-ACC-02 control: a harness that publishes the marks before the tally is flagged by the privacy check', async () => {
    const { driver } = build({ humans: 4, ais: 2 });
    const endsAt = await openRound(driver);
    const living = livingHumanSeats(driver);
    const accuser = seatAt(living, 0);
    const target = seatAt(living, 1);
    const accuserId = humanIdOf(driver.game, accuser);
    driver.sendAs(accuser, { t: 'accuse', targetSeat: target, accused: true });
    await driver.clock.advanceTo(endsAt - 1_000);
    expect(membersShowingMarks(driver.host, accuserId)).toEqual([]);

    // The leaking harness: it sends the accuser's marks to another member before the tally.
    const other = humanIdOf(driver.game, seatAt(living, 2));
    driver.host.send(other, {
      t: 'state',
      pub: requireLastState(driver.host, other).pub,
      priv: { ...EMPTY_PRIVATE_STATE, yourAccusations: [target] },
    });
    expect(membersShowingMarks(driver.host, accuserId)).toEqual([other]);
  });
});

describe('ENG-ACC-02: the input round accepts marks up to its deadline', () => {
  it('ENG-ACC-02, ENG-LIFE-09: a mark at endsAt − 1 ms is accepted, and a mark at endsAt is rejected', async () => {
    const { driver } = build({ humans: 4, ais: 2 });
    const endsAt = await openRound(driver);
    const living = livingHumanSeats(driver);
    const accuser = seatAt(living, 0);
    const memberId = humanIdOf(driver.game, accuser);

    await driver.clock.advanceTo(endsAt - 1);
    driver.sendAs(accuser, { t: 'accuse', targetSeat: seatAt(living, 1), accused: true });
    expect(marksOf(driver.host, memberId)).toEqual([seatAt(living, 1)]);

    await driver.clock.advanceTo(endsAt);
    driver.sendAs(accuser, { t: 'accuse', targetSeat: seatAt(living, 2), accused: true });
    expect(marksOf(driver.host, memberId)).toEqual([seatAt(living, 1)]);
  });

  it('ENG-ACC-02 contrast: after the tally a mark is rejected, and the tally does not count it', async () => {
    const { driver } = build({ humans: 4, ais: 2 });
    const endsAt = await openRound(driver);
    const living = livingHumanSeats(driver);
    await closeRound(driver, endsAt);
    const late = seatAt(living, 0);
    driver.sendAs(late, { t: 'accuse', targetSeat: seatAt(living, 1), accused: true });
    const result = accusationsOf(driver.host, humanIdOf(driver.game, late));
    expect(tallyFor(result, seatAt(living, 1)).accusers).toEqual([]);
  });
});

describe('ENG-RULE-02, ENG-ACC-06: the majority is measured against the other living players', () => {
  it('ENG-ACC-06, ENG-RULE-02: with 3 living, 2 accusers (of the 2 others) put the target on trial', async () => {
    const { driver } = build({ humans: 4, ais: 2, living: 3 });
    const endsAt = await openRound(driver);
    const living = livingHumanSeats(driver);
    const target = seatAt(living, 0);
    const a = seatAt(living, 1);
    const b = seatAt(living, 2);
    driver.sendAs(a, { t: 'accuse', targetSeat: target, accused: true });
    driver.sendAs(b, { t: 'accuse', targetSeat: target, accused: true });
    await closeRound(driver, endsAt);

    const result = accusationsOf(driver.host, humanIdOf(driver.game, target));
    expect(tallyFor(result, target)).toEqual({ seat: target, accusers: [a, b], eligible: 2, onTrial: true });
    expect(driver.game.snapshot().suspects).toEqual([target]);
  });

  it('ENG-RULE-02 contrast: with 3 living, one accuser of the 2 others is not a majority', async () => {
    const { driver } = build({ humans: 4, ais: 2, living: 3 });
    const endsAt = await openRound(driver);
    const living = livingHumanSeats(driver);
    const target = seatAt(living, 0);
    driver.sendAs(seatAt(living, 1), { t: 'accuse', targetSeat: target, accused: true });
    await closeRound(driver, endsAt);

    const result = accusationsOf(driver.host, humanIdOf(driver.game, target));
    expect(tallyFor(result, target)).toMatchObject({ eligible: 2, onTrial: false });
    expect(driver.game.snapshot().suspects).toEqual([]);
  });

  it('ENG-ACC-06, ENG-RULE-02: with 4 living, 2 accusers put the target on trial (2 × 2 > 3), though 2 is not a majority of 4', async () => {
    const { driver } = build({ humans: 4, ais: 2, living: 4 });
    const endsAt = await openRound(driver);
    const living = livingHumanSeats(driver);
    const target = seatAt(living, 0);
    driver.sendAs(seatAt(living, 1), { t: 'accuse', targetSeat: target, accused: true });
    driver.sendAs(seatAt(living, 2), { t: 'accuse', targetSeat: target, accused: true });
    await closeRound(driver, endsAt);

    const result = accusationsOf(driver.host, humanIdOf(driver.game, target));
    expect(tallyFor(result, target)).toMatchObject({ eligible: 3, onTrial: true });
    expect(driver.game.snapshot().suspects).toEqual([target]);
  });

  it('ENG-RULE-02 contrast: with 4 living, 1 accuser (1 × 2 = 2, not > 3) does not put the target on trial', async () => {
    const { driver } = build({ humans: 4, ais: 2, living: 4 });
    const endsAt = await openRound(driver);
    const living = livingHumanSeats(driver);
    const target = seatAt(living, 0);
    driver.sendAs(seatAt(living, 1), { t: 'accuse', targetSeat: target, accused: true });
    await closeRound(driver, endsAt);

    const result = accusationsOf(driver.host, humanIdOf(driver.game, target));
    expect(tallyFor(result, target)).toMatchObject({ eligible: 3, onTrial: false });
    expect(driver.game.snapshot().suspects).toEqual([]);
  });

  it('ENG-RULE-02: with 15 living, 8 accusers (8 × 2 > 14) put the target on trial, with 7 AI accusers and 1 human', async () => {
    const { driver, plan } = build({ humans: 8, ais: 7 });
    const living = livingHumanSeats(driver);
    const target = seatAt(living, 0);
    const humanAccuser = seatAt(living, 1);
    const accusers = livingAiSeats(driver);
    for (const seat of accusers) {
      plan.set(seat, [codenameOf(driver.game, target)]);
    }
    const endsAt = await openRound(driver);
    driver.sendAs(humanAccuser, { t: 'accuse', targetSeat: target, accused: true });
    await closeRound(driver, endsAt);

    const result = accusationsOf(driver.host, humanIdOf(driver.game, target));
    expect(tallyFor(result, target)).toEqual({
      seat: target,
      accusers: [...accusers, humanAccuser].sort((x, y) => x - y),
      eligible: 14,
      onTrial: true,
    });
    expect(driver.game.snapshot().suspects).toEqual([target]);
  });

  it('ENG-RULE-02 contrast: with 15 living, 7 accusers (7 × 2 = 14, not > 14) do not put the target on trial', async () => {
    const { driver, plan } = build({ humans: 8, ais: 7 });
    const target = seatAt(livingHumanSeats(driver), 0);
    for (const seat of livingAiSeats(driver)) {
      plan.set(seat, [codenameOf(driver.game, target)]);
    }
    const endsAt = await openRound(driver);
    await closeRound(driver, endsAt);

    const result = accusationsOf(driver.host, humanIdOf(driver.game, target));
    expect(tallyFor(result, target)).toMatchObject({ eligible: 14, onTrial: false });
    expect(driver.game.snapshot().suspects).toEqual([]);
  });
});

describe('ENG-ACC-03, ENG-AI-01, ENG-AI-03: AI accusations', () => {
  it('ENG-AI-01: each living AI is asked once, with every other living codename as candidates and a 24 000 ms budget', async () => {
    const { driver, handles } = build({ humans: 4, ais: 2 });
    const endsAt = await openRound(driver);
    await closeRound(driver, endsAt);

    const living = driver.game.snapshot().seats.filter((seat) => seat.alive);
    for (const ai of livingAiSeats(driver)) {
      const calls = accuseCalls(handles, ai);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.budgetMs).toBe(AI_BUDGET_MS);
      const candidates = (calls[0]?.ctx as { candidates: string[] }).candidates;
      const expected = living
        .filter((seat) => seat.seat !== ai)
        .map((seat) => seat.codename)
        .sort();
      expect([...candidates].sort()).toEqual(expected);
    }
  });

  it('ENG-AI-01 contrast: an AI never lists its own codename among its candidates', async () => {
    const { driver, handles } = build({ humans: 4, ais: 2 });
    await openRound(driver);
    const ai = seatAt(livingAiSeats(driver), 0);
    const candidates = (accuseCalls(handles, ai)[0]?.ctx as { candidates: string[] }).candidates;
    expect(candidates).not.toContain(codenameOf(driver.game, ai));
    expect(candidates).toHaveLength(5);
  });

  it('ENG-AI-03: an AI answer names its targets; unknown, dead, own, blank, and repeated names are ignored', async () => {
    const { driver, plan } = build({ humans: 4, ais: 2 });
    const ai1 = seatAt(livingAiSeats(driver), 0);
    const ai2 = seatAt(livingAiSeats(driver), 1);
    const humans = livingHumanSeats(driver);
    const dead = seatAt(humans, 3);
    const target = seatAt(humans, 1);
    killSeats(driver.game, [dead]);
    plan.set(ai1, [
      codenameOf(driver.game, ai1),
      codenameOf(driver.game, dead),
      'Nobody At All',
      `  ${codenameOf(driver.game, target).toUpperCase()}  `,
      '   ',
      codenameOf(driver.game, target),
    ]);
    plan.set(ai2, [codenameOf(driver.game, seatAt(humans, 0))]);
    const endsAt = await openRound(driver);
    await closeRound(driver, endsAt);

    const result = accusationsOf(driver.host, humanIdOf(driver.game, seatAt(humans, 0)));
    expect(tallyFor(result, target).accusers).toEqual([ai1]);
    expect(tallyFor(result, seatAt(humans, 0)).accusers).toEqual([ai2]);
    expect(tallyFor(result, ai1).accusers).toEqual([]);
    expect(result.tallies.map((tally) => tally.seat)).not.toContain(dead);
  });

  it('ENG-AI-03 contrast: an AI answer with no matching name accuses nobody', async () => {
    const { driver, plan } = build({ humans: 4, ais: 2 });
    const ai = seatAt(livingAiSeats(driver), 0);
    plan.set(ai, ['Nobody At All', 'Zed']);
    const endsAt = await openRound(driver);
    await closeRound(driver, endsAt);

    const humans = livingHumanSeats(driver);
    const result = accusationsOf(driver.host, humanIdOf(driver.game, seatAt(humans, 0)));
    expect(result.tallies.flatMap((tally) => tally.accusers)).toEqual([]);
    expect(driver.game.snapshot().suspects).toEqual([]);
  });

  it('ENG-AI-03: an AI answer that arrives after the call deadline changes nothing, and the round tallies without it', async () => {
    let heldSeat = -1;
    let release: (names: string[]) => void = () => {};
    const held = new Promise<string[]>((resolve) => {
      release = resolve;
    });
    const { driver } = build({ humans: 4, ais: 2, answer: (seat) => (seat === heldSeat ? held : []) });
    heldSeat = seatAt(livingAiSeats(driver), 0);
    const target = seatAt(livingHumanSeats(driver), 0);
    const endsAt = await openRound(driver);
    await closeRound(driver, endsAt);

    release([codenameOf(driver.game, target)]);
    await settle();
    expect(driver.game.snapshot().accusationMarks.some((mark) => mark.accuserSeat === heldSeat)).toBe(false);
    expect(driver.game.snapshot().accusationsRevealed).toBe(true);
    const result = accusationsOf(driver.host, humanIdOf(driver.game, target));
    expect(tallyFor(result, target).accusers).toEqual([]);
  });

  it('ENG-AI-03 contrast: the same held answer released before the deadline is applied and counted', async () => {
    let heldSeat = -1;
    let release: (names: string[]) => void = () => {};
    const held = new Promise<string[]>((resolve) => {
      release = resolve;
    });
    const { driver } = build({ humans: 4, ais: 2, answer: (seat) => (seat === heldSeat ? held : []) });
    heldSeat = seatAt(livingAiSeats(driver), 0);
    const target = seatAt(livingHumanSeats(driver), 0);
    const endsAt = await openRound(driver);
    await driver.clock.advanceTo(endsAt - 2_000);
    release([codenameOf(driver.game, target)]);
    await settle();
    expect(driver.game.snapshot().accusationMarks).toEqual([{ accuserSeat: heldSeat, targetSeat: target }]);

    await closeRound(driver, endsAt);
    const result = accusationsOf(driver.host, humanIdOf(driver.game, target));
    expect(tallyFor(result, target).accusers).toEqual([heldSeat]);
  });
});

describe('ENG-LIFE-07, ENG-AI-06: no Audience starts no accusation call, and the round still runs its clock', () => {
  it('ENG-AI-06: with no Audience the round asks no AI, still runs its clock, and reveals at its end', async () => {
    const { driver, plan, handles } = build({ humans: 4, ais: 2 });
    const ai = seatAt(livingAiSeats(driver), 0);
    plan.set(ai, [codenameOf(driver.game, seatAt(livingHumanSeats(driver), 0))]);
    for (const id of humanMembers(driver)) {
      driver.host.setConnected(id, false);
    }
    const endsAt = await openRound(driver);
    expect(accuseCalls(handles, ai)).toHaveLength(0);

    await driver.clock.advanceTo(endsAt - 1);
    expect(driver.game.phase).toBe('day_accuse');
    expect(driver.game.snapshot().accusationsRevealed).toBe(false);
    await driver.clock.advanceTo(endsAt);
    expect(driver.game.snapshot().accusationsRevealed).toBe(true);
    expect(driver.game.snapshot().accusationMarks).toEqual([]);
  });

  it('ENG-AI-06 contrast: with an Audience the same round asks the AI once and counts its answer', async () => {
    const { driver, plan, handles } = build({ humans: 4, ais: 2 });
    const ai = seatAt(livingAiSeats(driver), 0);
    const target = seatAt(livingHumanSeats(driver), 0);
    plan.set(ai, [codenameOf(driver.game, target)]);
    const endsAt = await openRound(driver);
    expect(accuseCalls(handles, ai)).toHaveLength(1);
    await closeRound(driver, endsAt);
    expect(tallyFor(accusationsOf(driver.host, humanIdOf(driver.game, target)), target).accusers).toEqual([ai]);
  });

  it('ENG-AI-06: once an Audience returns, the next accusation round asks each AI again', async () => {
    const { driver, plan, handles } = build({ humans: 4, ais: 2 });
    const ai = seatAt(livingAiSeats(driver), 0);
    const target = seatAt(livingHumanSeats(driver), 0);
    plan.set(ai, [codenameOf(driver.game, target)]);
    const members = humanMembers(driver);
    for (const id of members) {
      driver.host.setConnected(id, false);
    }
    void driver.run();
    await driver.advanceToPhase('blackout');
    expect(accuseCalls(handles, ai)).toHaveLength(0);

    for (const id of members) {
      driver.host.setConnected(id, true);
    }
    // The loop parks in the placeholder blackout slot (task 10.x), so the next round is started through the private slot.
    // The call's rejection on abort is handled here, and the microtasks run before the clock moves.
    const round = driver.game['accusations']();
    round.catch(() => undefined);
    await settle();
    const endsAt = phaseEndOf(driver.game);
    expect(accuseCalls(handles, ai)).toHaveLength(1);
    await closeRound(driver, endsAt);
    expect(tallyFor(accusationsOf(driver.host, members[0] ?? ''), target).accusers).toEqual([ai]);
  });
});

describe('ENG-ACC-04, ENG-REACT-01, ENG-REACT-03: the result stays on display for LINGER_MS in its own Segment', () => {
  it('ENG-ACC-04, ENG-REACT-03: the tally is held for 6 000 ms, and a gesture there is kept at its window boundary', async () => {
    const { driver } = build({ humans: 4, ais: 2 });
    const endsAt = await openRound(driver);
    const sender = seatAt(livingHumanSeats(driver), 0);
    await closeRound(driver, endsAt);
    expect(driver.game.phase).toBe('day_accuse');
    expect(driver.game.snapshot().phaseEndsAt).toBe(endsAt + LINGER_HOLD_MS);

    await driver.clock.advanceTo(endsAt + 1_000);
    driver.sendAs(sender, { t: 'gesture', kind: 'thumbs_up' });
    await driver.clock.advanceTo(endsAt + 4_000);
    expect(driver.host.messagesTo(humanIdOf(driver.game, sender), 'gesture').map((message) => message.gesture)).toEqual([
      { fromSeat: sender, kind: 'thumbs_up', targetSeat: null, at: endsAt + 4_000 },
    ]);
  });

  it('ENG-REACT-01 contrast: after the 6 000 ms hold the Game is in day_result, and a gesture there is ignored', async () => {
    const { driver } = build({ humans: 4, ais: 2 });
    const endsAt = await openRound(driver);
    const sender = seatAt(livingHumanSeats(driver), 0);
    await driver.clock.advanceTo(endsAt + LINGER_HOLD_MS);
    expect(driver.game.phase).toBe('day_result');
    driver.sendAs(sender, { t: 'gesture', kind: 'thumbs_down' });
    await driver.clock.advanceTo(endsAt + LINGER_HOLD_MS + 4_000);
    expect(driver.host.messagesTo(humanIdOf(driver.game, sender), 'gesture')).toHaveLength(0);
  });
});

describe('ENG-ACC-05: the no-trial path announces noTrial and holds day_result', () => {
  it('ENG-ACC-05: with nobody on trial, noTrial is announced, day_result holds 9 000 ms, and the loop reaches the blackout', async () => {
    const { driver } = build({ humans: 4, ais: 2 });
    const endsAt = await openRound(driver);
    await closeRound(driver, endsAt);
    const members = humanMembers(driver);
    expect(driver.game.snapshot().suspects).toEqual([]);
    expect(narrationTexts(driver.host, members[0] ?? '').filter((text) => NO_TRIAL_TEXTS.includes(text))).toHaveLength(0);

    await driver.clock.advanceTo(endsAt + LINGER_HOLD_MS);
    expect(driver.game.phase).toBe('day_result');
    expect(narrationTexts(driver.host, members[0] ?? '').filter((text) => NO_TRIAL_TEXTS.includes(text))).toHaveLength(1);
    expect(driver.game.snapshot().phaseEndsAt).toBe(endsAt + LINGER_HOLD_MS + RESULT_HOLD_MS);

    await driver.advanceToPhase('blackout');
    expect(driver.clock.now()).toBeGreaterThanOrEqual(endsAt + LINGER_HOLD_MS + RESULT_HOLD_MS);
    expect(driver.game.snapshot().winner).toBeNull();
    driver.host.assertNoSchemaErrors();
  });

  it('ENG-ACC-05 contrast: with one suspect the round goes to the trial slot and noTrial is not announced', async () => {
    const { driver } = build({ humans: 4, ais: 2, living: 4 });
    const endsAt = await openRound(driver);
    const living = livingHumanSeats(driver);
    const target = seatAt(living, 0);
    driver.sendAs(seatAt(living, 1), { t: 'accuse', targetSeat: target, accused: true });
    driver.sendAs(seatAt(living, 2), { t: 'accuse', targetSeat: target, accused: true });
    await closeRound(driver, endsAt);

    expect(narrationTexts(driver.host, humanIdOf(driver.game, target)).filter((text) => NO_TRIAL_TEXTS.includes(text))).toHaveLength(0);
    await driver.advanceToPhase('day_trial');
    expect(driver.game.snapshot().suspects).toEqual([target]);
  });

  it('ENG-NARR-03, ENG-ACC-05: the noTrial announcement reaches every member, and the tally is sent to every member', async () => {
    const { driver } = build({ humans: 4, ais: 2 });
    const endsAt = await openRound(driver);
    await closeRound(driver, endsAt);
    await driver.clock.advanceTo(endsAt + LINGER_HOLD_MS);
    for (const id of humanMembers(driver)) {
      expect(narrationTexts(driver.host, id).filter((text) => NO_TRIAL_TEXTS.includes(text))).toHaveLength(1);
    }
    expect(driver.host.publicLog.filter((entry) => entry.message.t === 'accusations')).toHaveLength(4);
  });
});
