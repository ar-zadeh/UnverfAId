// Final vote (02-rules-engine task 9.3). Covers ENG-VOTE-01 to 09, ENG-RULE-03, ENG-RULE-06, ENG-AI-03, ENG-AI-06,
// ENG-AI-08, ENG-REACT-03, ENG-LIFE-03, ENG-LIFE-07, and ENG-LIFE-09 (eliminated human actions).
// Offline, fake clock, seeded rng, scripted Brains from tests/helpers. No Math.random and no Date.now.
//
// Literals: ask windows of voteAskMs (15 s for one or two accused, 10 s for three, 8 s for four or more at 30 s; 8 s for
// three at 20 s), HANDS_MS 4,500, RESULT_MS 9,000, and the wordings of voteStart, voteEliminated and voteNobody
// (narration.ts, copied here). The isolation flags (no ice breaker, no challenge windows, one discussion round) are on
// unless a test is about the default configuration.
//
// Windows are read from the public state the table published (phaseEndsAt minus the server clock of that push), so a
// test never depends on the timer grid. Private machinery is reached by bracket access, as in trial.test.ts.

import { afterEach, describe, expect, it } from 'vitest';
import type { BrainFactory, CandidatesContext } from '../../src/server/agents/contract.js';
import type { Game } from '../../src/server/game.js';
import type { GameConfig, PublicState, ServerMessage } from '../../src/shared/protocol.js';
import { settle } from '../helpers/fake-clock.js';
import { withBrainDoubles, type BrainDoubles } from '../helpers/engine-doubles.js';
import { createGame, type GameDriver } from '../helpers/game-driver.js';
import type { RecordingHost } from '../helpers/recording-host.js';
import { createScriptedBrain } from '../helpers/scripted-brain.js';
import { codenameOf, createDriverRegistry, humanIdOf, isSeatAlive, killSeats, narrationTexts, nth, phaseEndOf, publicStatesOf } from '../helpers/engine-fixtures.js';

/** The isolation flags of the standing rules: no ice breaker, no challenge windows, one discussion round. */
const QUIET: Partial<GameConfig> = {
  icebreaker: false,
  challenges: false,
  discussionRounds: 1,
};

/** The seed of every table in this file. */
const SEED = 41;

/** The fixed pause and window literals (build/03 section 19, default 30 s vote). */
const ASK_15_S = 15_000;
const ASK_10_S = 10_000;
const ASK_8_S = 8_000;
const HANDS_MS = 4_500;
const RESULT_MS = 9_000;

/** Clock step of the helpers that move time by one second. */
const SECOND = 1_000;

/** The wordings of narration.ts, copied as literals. `them` and `names` are filled in by the caller. */
function startLines(names: string, them: string): string[] {
  return [
    `The defence is over. Vote among the accused: ${names}.`,
    `Time to decide. Cast your vote for ${names}, or spare ${them}.`,
  ];
}
function eliminatedLines(name: string): string[] {
  return [
    `The table has spoken. ${name} is out. Their role stays hidden.`,
    `${name} is voted out and leaves the table. Their role stays hidden.`,
  ];
}
const TIE_LINES = [
  'The vote is tied. Nobody leaves the table today.',
  'A deadlock. The table cannot agree, and nobody is eliminated.',
];
const NOBODY_LINES = ['Nobody voted. The table shrugs and nobody is eliminated.', 'No votes were cast. Everyone stays.'];

/** One recorded `vote` call of a scripted AI: its seat, its budget, and the candidates it was given. */
interface VoteCall {
  readonly seat: number;
  readonly budgetMs: number;
  readonly candidates: readonly string[];
}

/** The scripted behaviour of one table. The vote answers are set before the Game reaches its vote. */
interface Rig {
  readonly factory: BrainFactory;
  /** Every `vote` call of every scripted AI, in call order. */
  readonly voteCalls: VoteCall[];
  readonly plan: {
    /** The codenames every AI accuses. */
    accuse: string[];
    /** The name each AI seat answers to `vote`. A seat without an entry abstains (null). */
    votes: Map<number, string | null>;
  };
}

/**
 * A BrainFactory with scripted AI Brains. Defence and discussion turns are silent (`speak` text null), no AI reacts,
 * raises a status or challenge hand, or grants the floor. Each `vote` call is recorded with its budget, then answers
 * from the plan.
 */
function makeRig(): Rig {
  const voteCalls: VoteCall[] = [];
  const accuse: string[] = [];
  const votes = new Map<number, string | null>();
  const factory: BrainFactory = (identity) =>
    createScriptedBrain({
      behaviors: {
        accuse: () => [...accuse],
        speak: () => ({ text: null }),
        statusVote: () => false,
        react: () => null,
        challenge: () => false,
        grant: () => null,
        vote: (ctx: CandidatesContext, budgetMs: number) => {
          voteCalls.push({ seat: identity.seat, budgetMs, candidates: [...ctx.candidates] });
          return votes.get(identity.seat) ?? null;
        },
      },
    }).brain;
  return { factory, voteCalls, plan: { accuse, votes } };
}

/** A built table: the driver, the rig, the AI doubles when present, and the seats by kind. */
interface Table {
  readonly driver: GameDriver;
  readonly rig: Rig;
  /** The vote doubles, when the table was built with deferred votes. */
  readonly doubles: BrainDoubles | null;
  /** Codename of every seat. */
  readonly names: ReadonlyMap<number, string>;
  /** AI seats, ascending. */
  readonly ai: readonly number[];
  /** Human seats, ascending. */
  readonly human: readonly number[];
}

interface TableOptions {
  /** Partial config merged over the isolation flags (or over the default config when `quiet` is false). */
  config?: Partial<GameConfig>;
  /** False builds the default configuration with no isolation flags. Default true. */
  quiet?: boolean;
  /** Every AI `vote` call stays pending until the test settles it. */
  deferredVotes?: boolean;
  /** Disconnects every human before the Game starts, so the table has no Audience. */
  noAudience?: boolean;
}

const drivers = createDriverRegistry();

afterEach(() => {
  drivers.abortAll();
});

/** Builds a mode 'ai' table of 5 humans and 3 AI. The Game is not started. */
function table(options: TableOptions = {}): Table {
  const rig = makeRig();
  const doubles = options.deferredVotes === true ? withBrainDoubles(rig.factory, { vote: { kind: 'deferred' } }) : null;
  const quiet = options.quiet !== false;
  const driver = createGame({
    mode: 'ai',
    humans: 5,
    ais: 3,
    seed: SEED,
    brain: doubles?.factory ?? rig.factory,
    config: quiet ? { ...QUIET, ...options.config } : { ...options.config },
  });
  drivers.track(driver);
  if (options.noAudience === true) {
    for (const seat of driver.game.snapshot().seats) {
      if (seat.humanId !== null) {
        driver.host.setConnected(seat.humanId, false);
      }
    }
  }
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
  return { driver, rig, doubles, names, ai, human };
}

/** The seats of the Infiltrators, ascending. */
function infiltratorSeats(t: Table): number[] {
  return t.driver.game
    .snapshot()
    .seats.filter((seat) => seat.role === 'infiltrator')
    .map((seat) => seat.seat)
    .sort((a, b) => a - b);
}

/** The first public state of `phase` that reached h0, or throws when none did. */
function firstPublic(t: Table, phase: PublicState['phase']): PublicState {
  const found = publicStatesOf(t.driver.host, 'h0').find((pub) => pub.phase === phase);
  if (found === undefined) {
    throw new Error(`no public state of phase ${phase} was sent`);
  }
  return found;
}

/**
 * The ask window of `seat` as the table first published it: its absolute deadline and the server clock of that push.
 * The window is open in that push, so the deadline is the window's actual end (ENG-VOTE-02).
 */
function firstWindow(t: Table, seat: number): { endsAt: number; serverNow: number } {
  const found = publicStatesOf(t.driver.host, 'h0').find(
    (pub) => pub.phase === 'day_vote' && pub.voteCandidateSeat === seat && !pub.handsUp,
  );
  if (found === undefined || found.phaseEndsAt === null) {
    throw new Error(`no ask window was published for seat ${seat}`);
  }
  return { endsAt: found.phaseEndsAt, serverNow: found.serverNow };
}

/** The length of the first ask window of `seat`, in ms, from the published deadline and server clock. */
function windowLength(t: Table, seat: number): number {
  const window = firstWindow(t, seat);
  return window.endsAt - window.serverNow;
}

/** The voters of `seat` on display in the latest public state. Throws when its hands were not published. */
function votersOf(t: Table, seat: number): number[] {
  const latest = nth(publicStatesOf(t.driver.host, 'h0'), publicStatesOf(t.driver.host, 'h0').length - 1);
  const entry = latest.hands.find((hand) => hand.seat === seat);
  if (entry === undefined) {
    throw new Error(`the hands of seat ${seat} are not published`);
  }
  return entry.voters;
}

/** The private `yourVote` of a human, from the latest state pushed to it. */
function yourVoteOf(t: Table, seat: number): number | null {
  const states = t.driver.host.messagesTo(humanIdOf(t.driver.game, seat), 'state');
  const latest = nth(states, states.length - 1);
  return latest.priv.yourVote;
}

/** The index of the elimination line of `seat` in the narration, or -1. */
function eliminationIndex(t: Table, seat: number): number {
  const lines = eliminatedLines(codenameOf(t.driver.game, seat));
  return narrationTexts(t.driver.host, 'h0').findIndex((text) => lines.includes(text));
}

/** The number of messages each member has been sent, keyed by member id. */
function inboxSizes(t: Table): Map<string, number> {
  const sizes = new Map<string, number>();
  for (const memberId of t.driver.host.members()) {
    sizes.set(memberId, t.driver.host.messagesTo(memberId).length);
  }
  return sizes;
}

/** Steps the fake clock by one second until `done()` holds. Throws after 300 steps so a hung test fails fast. */
async function advanceUntil(t: Table, done: () => boolean, label: string): Promise<void> {
  await settle();
  for (let step = 0; step < 300 && !done(); step += 1) {
    await t.driver.clock.advance(SECOND);
  }
  if (!done()) {
    throw new Error(`${label}: not reached within 300 s (phase ${t.driver.game.phase})`);
  }
}

/**
 * Walks the vote through the accused in order, so every ask window has been shown when the walk ends. Each window is
 * published when it opens, and the walk stops at the first step where its accused is the candidate.
 */
async function walkWindows(t: Table, seats: readonly number[]): Promise<void> {
  for (const seat of seats) {
    await advanceUntil(t, () => t.driver.game.snapshot().vote.candidateSeat === seat, `window of seat ${seat}`);
  }
}

/**
 * Starts the Game and reaches `day_vote` for `accused` (seat numbers). The accusations come from every human (except
 * the accused themselves) and from the AI through their scripted answer. With `accused` given, the trial runs its
 * defences first. The first ask window is open on return.
 */
async function startVote(t: Table, accused: readonly number[]): Promise<void> {
  t.rig.plan.accuse.splice(0, t.rig.plan.accuse.length, ...accused.map((seat) => codenameOf(t.driver.game, seat)));
  void t.driver.run();
  await t.driver.advanceToPhase('day_accuse');
  for (const accuser of t.human) {
    for (const target of accused) {
      if (accuser !== target) {
        t.driver.sendAs(accuser, { t: 'accuse', targetSeat: target, accused: true });
      }
    }
  }
  await t.driver.advanceToPhase('day_vote');
}

/** A `vote { targetSeat }` from a human seat. */
function vote(t: Table, seat: number, targetSeat: number | null): void {
  t.driver.sendAs(seat, { t: 'vote', targetSeat });
}

/** Sets the AI answers of the plan: each AI seat named in `answers` answers that codename (or null). */
function planVotes(t: Table, answers: readonly [number, string | null][]): void {
  for (const [seat, name] of answers) {
    t.rig.plan.votes.set(seat, name);
  }
}

/**
 * The leaks of a run before game over (ENG-VOTE-09): a `game_over` message, a winner in a public state, final
 * players, or a revealed role. Every member's inbox is checked.
 */
function leaksBeforeGameOver(host: RecordingHost): string[] {
  const leaks: string[] = [];
  for (const memberId of host.members()) {
    for (const message of host.messagesTo(memberId)) {
      if (message.t === 'game_over') {
        leaks.push(`${memberId}: game_over`);
      }
      if (message.t === 'state') {
        if (message.pub.winner !== null) {
          leaks.push(`${memberId}: winner`);
        }
        if ((message.pub.finalPlayers ?? []).length > 0) {
          leaks.push(`${memberId}: finalPlayers`);
        }
        if (message.pub.players.some((player) => player.revealedRole !== null)) {
          leaks.push(`${memberId}: revealedRole`);
        }
      }
    }
  }
  return leaks;
}

/**
 * A control host (ENG-VOTE-09): it adds the decided winner to every public state it forwards. The leak check must
 * flag it, so a test that passes on the real host cannot pass on a leaking one.
 */
function leakWinner(driver: GameDriver): void {
  const original = driver.host.send.bind(driver.host);
  driver.host.send = (memberId: string, message: ServerMessage): void => {
    original(
      memberId,
      message.t === 'state' ? { ...message, pub: { ...message.pub, winner: 'hunter' } } : message,
    );
  };
}

/** A held in-flight call of a vote scope: its outcome as the Game recorded it. */
interface HeldPhaseCall {
  readonly seat: number;
  /** Settles the call with `value`. */
  release(value: unknown): void;
  /** Every value the Game accepted from this call. */
  readonly accepted: unknown[];
  /** The number of narration lines h0 had received when the call's signal aborted, or null while it has not. */
  abortedAtNarration: number | null;
}

/**
 * Starts one phase-scoped work call for `seat` through the Game's own `work` (the same scope the AI vote call uses).
 * Its deadline is far away, so only the scope or the seat's elimination can expire it. Its signal records the
 * narration count when it aborts, so a test can tell whether the abort came before or after an announcement.
 */
function holdPhaseCall(t: Table, seat: number): HeldPhaseCall {
  const game = t.driver.game;
  const deadlineAt = t.driver.clock.now() + 600_000;
  const held: { seat: number; release: (value: unknown) => void; accepted: unknown[]; abortedAtNarration: number | null } = {
    seat,
    release: () => undefined,
    accepted: [],
    abortedAtNarration: null,
  };
  const pending = new Promise<unknown>((resolve) => {
    held.release = resolve;
  });
  void game['work'](
    game['phaseScope'](),
    deadlineAt,
    null,
    (signal) => {
      signal.addEventListener(
        'abort',
        () => {
          held.abortedAtNarration = narrationTexts(t.driver.host, 'h0').length;
        },
        { once: true },
      );
      return pending;
    },
    (value) => {
      held.accepted.push(value);
      return null;
    },
    seat,
  );
  return held;
}

// -------------------------------------------------------------------------------------------
// ENG-VOTE-02, ENG-RULE-06: ask windows
// -------------------------------------------------------------------------------------------

describe('ENG-VOTE-02, ENG-RULE-06: ask windows and the published deadline', () => {
  it('ENG-VOTE-02, ENG-RULE-06: one accused gets a 15 s ask window at the default 30 s', async () => {
    const t = table();
    const accused = nth(t.ai, 0);
    await startVote(t, [accused]);
    expect(windowLength(t, accused)).toBe(ASK_15_S);
    t.driver.host.assertNoSchemaErrors();
  });

  it('ENG-VOTE-02, ENG-RULE-06: two accused get 15 s windows and three get 10 s windows (boundary contrast)', async () => {
    const two = table();
    const twoSeats = [nth(two.ai, 0), nth(two.ai, 1)];
    await startVote(two, twoSeats);
    const first = firstWindow(two, twoSeats[0] ?? -1);
    // The one vote segment spans both windows and the hands between them (ENG-REACT-03).
    const segmentFirst = two.driver.game['bookkeeping'].segment?.id;
    await advanceUntil(two, () => two.driver.game.snapshot().vote.candidateSeat === twoSeats[1], 'second window');
    const segmentSecond = two.driver.game['bookkeeping'].segment?.id;
    expect(segmentFirst).toBeDefined();
    expect(segmentSecond).toBe(segmentFirst);
    expect(windowLength(two, twoSeats[0] ?? -1)).toBe(ASK_15_S);
    expect(windowLength(two, twoSeats[1] ?? -1)).toBe(ASK_15_S);
    // The second window starts after the first window and its hands display (15 s + 4.5 s).
    expect(firstWindow(two, twoSeats[1] ?? -1).endsAt - first.endsAt).toBe(ASK_15_S + HANDS_MS);
    await two.driver.advanceToPhase('day_result');
    const twoStart = firstWindow(two, twoSeats[0] ?? -1).serverNow;
    const twoResult = firstPublic(two, 'day_result');
    expect(twoResult.serverNow - twoStart).toBe(2 * (ASK_15_S + HANDS_MS));
    two.driver.host.assertNoSchemaErrors();

    const three = table();
    const threeSeats = [nth(three.ai, 0), nth(three.ai, 1), nth(three.human, 0)].sort((a, b) => a - b);
    await startVote(three, threeSeats);
    await walkWindows(three, threeSeats);
    for (const seat of threeSeats) {
      expect(windowLength(three, seat)).toBe(ASK_10_S);
    }
    await three.driver.advanceToPhase('day_result');
    const threeStart = firstWindow(three, nth(threeSeats, 0)).serverNow;
    // Three windows of 10 s and three hand displays of 4.5 s: 43.5 s, longer than the 30 s vote setting.
    expect(firstPublic(three, 'day_result').serverNow - threeStart).toBe(3 * (ASK_10_S + HANDS_MS));
    expect(firstPublic(three, 'day_result').serverNow - threeStart).toBeGreaterThan(30_000);
    three.driver.host.assertNoSchemaErrors();
  });

  it('ENG-VOTE-02, ENG-RULE-06: four accused get 8 s windows, and three accused at 20 s also get 8 s (voteSeconds contrast)', async () => {
    const four = table();
    const fourSeats = [...four.ai, nth(four.human, 0)].sort((a, b) => a - b);
    await startVote(four, fourSeats);
    await walkWindows(four, fourSeats);
    for (const seat of fourSeats) {
      expect(windowLength(four, seat)).toBe(ASK_8_S);
    }
    await four.driver.advanceToPhase('day_result');
    const fourStart = firstWindow(four, nth(fourSeats, 0)).serverNow;
    expect(firstPublic(four, 'day_result').serverNow - fourStart).toBe(4 * (ASK_8_S + HANDS_MS));
    four.driver.host.assertNoSchemaErrors();

    const short = table({ config: { voteSeconds: 20 } });
    const shortSeats = [nth(short.ai, 0), nth(short.ai, 1), nth(short.human, 0)].sort((a, b) => a - b);
    await startVote(short, shortSeats);
    await walkWindows(short, shortSeats);
    for (const seat of shortSeats) {
      expect(windowLength(short, seat)).toBe(ASK_8_S);
    }
    short.driver.host.assertNoSchemaErrors();
  });
});

// -------------------------------------------------------------------------------------------
// ENG-VOTE-03, ENG-VOTE-04: deadlines and one hand per day
// -------------------------------------------------------------------------------------------

describe('ENG-VOTE-03, ENG-VOTE-04: deadline acceptance and final hands', () => {
  it('ENG-VOTE-03: a vote 1 ms before the deadline counts, and one at the deadline is ignored', async () => {
    const t = table();
    const accused = nth(t.ai, 0);
    await startVote(t, [accused]);
    const endsAt = phaseEndOf(t.driver.game);
    await t.driver.clock.advance(endsAt - 1 - t.driver.clock.now());
    vote(t, nth(t.human, 0), accused);
    await t.driver.clock.advance(1);
    vote(t, nth(t.human, 1), accused);
    await settle();
    expect(votersOf(t, accused)).toEqual([nth(t.human, 0)]);
    expect(yourVoteOf(t, nth(t.human, 0))).toBe(accused);
    expect(yourVoteOf(t, nth(t.human, 1))).toBeNull();
    t.driver.host.assertNoSchemaErrors();
  });

  it('ENG-VOTE-03: the accused cannot vote for itself, while another player with the same vote counts', async () => {
    const t = table();
    const accused = nth(t.human, 0);
    await startVote(t, [accused]);
    vote(t, accused, accused);
    vote(t, nth(t.human, 1), accused);
    await advanceUntil(t, () => t.driver.game.phase === 'day_result', 'day_result');
    expect(votersOf(t, accused)).toEqual([nth(t.human, 1)]);
    t.driver.host.assertNoSchemaErrors();
  });

  it('ENG-VOTE-04, ENG-VOTE-03: a hand for an earlier accused is final and blocks a later one, while a lowered hand is free', async () => {
    const t = table();
    const first = nth(t.ai, 0);
    const second = nth(t.ai, 1);
    const [h0, h1, h2, h3] = t.human;
    if (h0 === undefined || h1 === undefined || h2 === undefined || h3 === undefined) {
      throw new Error('the table needs four humans');
    }
    await startVote(t, [first, second]);

    vote(t, h0, first); // counts for the first accused
    vote(t, h2, second); // another seat while the first accused is asked: ignored
    vote(t, h3, first);
    vote(t, h3, null); // raised, then lowered: free again
    expect(yourVoteOf(t, h3)).toBeNull();

    await advanceUntil(t, () => t.driver.game.snapshot().vote.candidateSeat === second, 'second window');
    vote(t, h0, null); // the earlier hand is final: ignored
    vote(t, h0, second); // one vote per day: ignored
    vote(t, h2, second); // fresh player: counts for the second accused
    vote(t, h3, second); // lowered earlier, so free: counts for the second accused
    await advanceUntil(t, () => t.driver.game.phase === 'day_result', 'day_result');

    expect(votersOf(t, first)).toEqual([h0]);
    expect(votersOf(t, second)).toEqual([h2, h3].sort((a, b) => a - b));
    expect(yourVoteOf(t, h0)).toBe(first);
    t.driver.host.assertNoSchemaErrors();
  });
});

// -------------------------------------------------------------------------------------------
// ENG-VOTE-05, ENG-AI-03, ENG-AI-02: the AI answers
// -------------------------------------------------------------------------------------------

describe('ENG-VOTE-05, ENG-AI-03: the AI choice is asked once and held until its accused is called', () => {
  it('ENG-VOTE-05, ENG-LIFE-03: an AI answer for the second accused is held through the first window and lands in the second', async () => {
    const t = table();
    const [a, b] = [nth(t.human, 0), nth(t.human, 1)].sort((x, y) => x - y);
    if (a === undefined || b === undefined) {
      throw new Error('two humans are needed');
    }
    const x = nth(t.ai, 0);
    const y = nth(t.ai, 1);
    // X answers the second accused and Y answers the first; the third AI abstains.
    planVotes(t, [
      [x, codenameOf(t.driver.game, b)],
      [y, codenameOf(t.driver.game, a)],
    ]);
    await startVote(t, [a, b]);
    await advanceUntil(t, () => t.driver.game.snapshot().vote.candidateSeat === b, 'second window');
    await advanceUntil(t, () => t.driver.game.phase === 'day_result', 'day_result');

    expect(votersOf(t, a)).toEqual([y]);
    expect(votersOf(t, b)).toEqual([x]);
    // Each AI was asked once, before the first name, with the first window minus 1 s as its budget.
    const calls = t.rig.voteCalls.filter((call) => call.seat === x);
    expect(calls).toHaveLength(1);
    expect(nth(calls, 0).budgetMs).toBe(ASK_15_S - SECOND);
    expect(nth(calls, 0).candidates).toEqual([codenameOf(t.driver.game, a), codenameOf(t.driver.game, b)]);
    expect(t.rig.voteCalls.filter((call) => call.seat === y)).toHaveLength(1);
    t.driver.host.assertNoSchemaErrors();
  });

  it('ENG-VOTE-05, ENG-AI-03: an AI that names itself, an unknown name, or nothing abstains, while a matching name counts', async () => {
    const t = table();
    const [x, y, z] = [nth(t.ai, 0), nth(t.ai, 1), nth(t.ai, 2)];
    planVotes(t, [
      [x, codenameOf(t.driver.game, x)], // names itself
      [y, 'Nobody Here'], // matches no accused
      [z, codenameOf(t.driver.game, x).toUpperCase()], // a matching name in another letter case
    ]);
    await startVote(t, [x, y]);
    await advanceUntil(t, () => t.driver.game.phase === 'day_result', 'day_result');
    expect(votersOf(t, x)).toEqual([z]);
    expect(votersOf(t, y)).toEqual([]);
    t.driver.host.assertNoSchemaErrors();
  });

  it('ENG-VOTE-05, ENG-AI-02: an AI answer that arrives after its deadline is not applied, and one before it is', async () => {
    const t = table({ deferredVotes: true });
    const doubles = t.doubles;
    if (doubles === null) {
      throw new Error('the deferred vote doubles were not built');
    }
    const accused = nth(t.ai, 0);
    await startVote(t, [accused]);
    const endsAt = phaseEndOf(t.driver.game);
    const deadline = endsAt - SECOND;
    const [, early, late] = doubles.held;
    if (early === undefined || late === undefined) {
      throw new Error('three AI vote calls were expected');
    }
    expect(doubles.held.every((call) => call.budgetMs === ASK_15_S - SECOND)).toBe(true);
    await t.driver.clock.advanceTo(deadline - 500);
    early.resolve(codenameOf(t.driver.game, accused));
    // The answer reaches the Game before the fake clock fires the deadline timer (microtasks run first).
    await settle();
    await t.driver.clock.advanceTo(deadline + 500);
    late.resolve(codenameOf(t.driver.game, accused));
    await settle();
    await advanceUntil(t, () => t.driver.game.phase === 'day_result', 'day_result');
    // The early answer is held as the seat's answer; the late one, after the deadline, never reaches the window.
    expect(votersOf(t, accused)).toEqual([nth(t.ai, 1)]);
    t.driver.host.assertNoSchemaErrors();
  });
});

// -------------------------------------------------------------------------------------------
// ENG-VOTE-06, 07, 08, 09, ENG-RULE-03: hands, tally, announcement, winner
// -------------------------------------------------------------------------------------------

describe('ENG-VOTE-06, ENG-VOTE-07, ENG-VOTE-08: hands and the tally', () => {
  it('ENG-VOTE-06, ENG-VOTE-07: hands show their voters in ascending order for HANDS_MS, then day_result holds for RESULT_MS', async () => {
    const t = table();
    const accused = nth(t.ai, 0);
    await startVote(t, [accused]);
    vote(t, nth(t.human, 3), accused);
    vote(t, nth(t.human, 1), accused);
    vote(t, nth(t.human, 0), accused);
    await advanceUntil(t, () => t.driver.game.snapshot().vote.handsUp, 'hands display');
    const shown = publicStatesOf(t.driver.host, 'h0').find((pub) => pub.handsUp && pub.voteCandidateSeat === accused);
    if (shown === undefined || shown.phaseEndsAt === null) {
      throw new Error('the hands display was not published');
    }
    expect(shown.phaseEndsAt - shown.serverNow).toBe(HANDS_MS);
    expect(shown.hands.find((hand) => hand.seat === accused)?.voters).toEqual(
      [nth(t.human, 0), nth(t.human, 1), nth(t.human, 3)].sort((a, b) => a - b),
    );
    await advanceUntil(t, () => t.driver.game.phase === 'day_result', 'day_result');
    const result = firstPublic(t, 'day_result');
    expect(result.phaseEndsAt !== null && result.phaseEndsAt - result.serverNow).toBe(RESULT_MS);
    t.driver.host.assertNoSchemaErrors();
  });

  it('ENG-VOTE-08, ENG-VOTE-07, ENG-RULE-03: the plurality accused is voted out, announced, and recorded with abstentions', async () => {
    const t = table();
    const [x, y] = [nth(t.ai, 0), nth(t.ai, 1)];
    await startVote(t, [x, y]);
    vote(t, nth(t.human, 0), x);
    vote(t, nth(t.human, 1), x);
    vote(t, nth(t.human, 2), x);
    await walkWindows(t, [x, y]);
    vote(t, nth(t.human, 3), y);
    await advanceUntil(t, () => t.driver.game.phase === 'day_result', 'day_result');

    expect(isSeatAlive(t.driver.game, x)).toBe(false);
    expect(isSeatAlive(t.driver.game, y)).toBe(true);
    const latest = nth(publicStatesOf(t.driver.host, 'h0'), publicStatesOf(t.driver.host, 'h0').length - 1);
    expect(latest.players.find((player) => player.seat === x)?.eliminatedBy).toBe('vote');
    expect(latest.players.find((player) => player.seat === y)?.eliminatedBy).toBeNull();
    expect(narrationTexts(t.driver.host, 'h0').some((text) => eliminatedLines(codenameOf(t.driver.game, x)).includes(text))).toBe(true);
    expect(narrationTexts(t.driver.host, 'h0').some((text) => TIE_LINES.includes(text) || NOBODY_LINES.includes(text))).toBe(false);

    const votesMessage = t.driver.host.messagesTo('h0', 'votes');
    expect(votesMessage).toHaveLength(1);
    const result = nth(votesMessage, 0).result;
    expect(result.eliminatedSeat).toBe(x);
    expect(result.tie).toBe(false);
    // Every living voter appears once: the four human voters, and the abstaining humans and the AI.
    expect(result.votes).toHaveLength(8);
    expect(result.votes.find((record) => record.voterSeat === nth(t.human, 4))?.targetSeat).toBeNull();
    expect(result.votes.find((record) => record.voterSeat === nth(t.human, 3))?.targetSeat).toBe(y);
    expect(firstPublic(t, 'day_result').voteResult).toEqual(result);
    expect(t.driver.host.messagesTo('h1', 'votes')).toEqual(votesMessage);
    t.driver.host.assertNoSchemaErrors();
  });

  it('ENG-VOTE-08, ENG-RULE-03: a tie for the top spot eliminates nobody and announces the tie', async () => {
    const t = table();
    const [x, y] = [nth(t.ai, 0), nth(t.ai, 1)];
    await startVote(t, [x, y]);
    vote(t, nth(t.human, 0), x);
    await walkWindows(t, [x, y]);
    vote(t, nth(t.human, 1), y);
    await advanceUntil(t, () => t.driver.game.phase === 'day_result', 'day_result');

    expect(isSeatAlive(t.driver.game, x)).toBe(true);
    expect(isSeatAlive(t.driver.game, y)).toBe(true);
    expect(narrationTexts(t.driver.host, 'h0').some((text) => TIE_LINES.includes(text))).toBe(true);
    expect(narrationTexts(t.driver.host, 'h0').some((text) => NOBODY_LINES.includes(text))).toBe(false);
    const result = firstPublic(t, 'day_result').voteResult;
    expect(result).toMatchObject({ eliminatedSeat: null, tie: true });
    expect(t.driver.game.snapshot().seats.every((record) => record.eliminatedBy === null)).toBe(true);
    t.driver.host.assertNoSchemaErrors();
  });

  it('ENG-VOTE-08, ENG-RULE-03: no hands eliminates nobody and announces the empty vote, not the tie', async () => {
    const t = table();
    const [x, y] = [nth(t.ai, 0), nth(t.ai, 1)];
    await startVote(t, [x, y]);
    await advanceUntil(t, () => t.driver.game.phase === 'day_result', 'day_result');

    expect(isSeatAlive(t.driver.game, x)).toBe(true);
    expect(isSeatAlive(t.driver.game, y)).toBe(true);
    expect(narrationTexts(t.driver.host, 'h0').some((text) => NOBODY_LINES.includes(text))).toBe(true);
    expect(narrationTexts(t.driver.host, 'h0').some((text) => TIE_LINES.includes(text))).toBe(false);
    expect(firstPublic(t, 'day_result').voteResult).toMatchObject({ eliminatedSeat: null, tie: false });
    t.driver.host.assertNoSchemaErrors();
  });

  it('ENG-VOTE-01, ENG-VOTE-02: the vote opens with its announcement in the accused order', async () => {
    const t = table();
    const [x, y] = [nth(t.ai, 0), nth(t.ai, 1)];
    await startVote(t, [x, y]);
    const starts = startLines(`${codenameOf(t.driver.game, x)} and ${codenameOf(t.driver.game, y)}`, 'them all');
    expect(narrationTexts(t.driver.host, 'h0').some((text) => starts.includes(text))).toBe(true);
    const single = table();
    await startVote(single, [nth(single.ai, 0)]);
    const oneStart = startLines(codenameOf(single.driver.game, nth(single.ai, 0)), 'them');
    expect(narrationTexts(single.driver.host, 'h0').some((text) => oneStart.includes(text))).toBe(true);
    expect(narrationTexts(single.driver.host, 'h0').some((text) => starts.includes(text))).toBe(false);
  });
});

describe('ENG-VOTE-09, ENG-RULE-04: the winner is decided internally and kept out of every message', () => {
  it('ENG-VOTE-09: a vote that removes the last Infiltrator records the Hunters as winner, and no message before game over shows it', async () => {
    const t = table();
    const infiltrators = infiltratorSeats(t);
    const last = nth(infiltrators, 0);
    killSeats(t.driver.game, infiltrators.slice(1));
    await startVote(t, [last]);
    for (const voter of t.human) {
      vote(t, voter, last);
    }
    await t.driver.advanceToPhase('day_result');

    expect(isSeatAlive(t.driver.game, last)).toBe(false);
    expect(t.driver.game.snapshot().winner).toBe('hunter');
    expect(t.driver.game.snapshot().phase).toBe('day_result');
    expect(firstPublic(t, 'day_result').winner).toBeNull();
    expect(leaksBeforeGameOver(t.driver.host)).toEqual([]);
    t.driver.host.assertNoSchemaErrors();
  });

  it('ENG-VOTE-09: a vote that leaves an Infiltrator alive records no winner', async () => {
    const t = table();
    const infiltrators = infiltratorSeats(t);
    expect(infiltrators.length).toBeGreaterThanOrEqual(2);
    const out = nth(infiltrators, 0);
    await startVote(t, [out]);
    for (const voter of t.human) {
      vote(t, voter, out);
    }
    await t.driver.advanceToPhase('day_result');

    expect(isSeatAlive(t.driver.game, out)).toBe(false);
    expect(t.driver.game.snapshot().winner).toBeNull();
    expect(leaksBeforeGameOver(t.driver.host)).toEqual([]);
    t.driver.host.assertNoSchemaErrors();
  });

  it('ENG-VOTE-09 control: a host that forges the winner into state fails the leak check', async () => {
    const t = table();
    leakWinner(t.driver);
    const infiltrators = infiltratorSeats(t);
    const last = nth(infiltrators, 0);
    killSeats(t.driver.game, infiltrators.slice(1));
    await startVote(t, [last]);
    for (const voter of t.human) {
      vote(t, voter, last);
    }
    await t.driver.advanceToPhase('day_result');

    expect(t.driver.game.snapshot().winner).toBe('hunter');
    // The real host passes this check (the test above), so this failure comes from the forged winner alone.
    expect(leaksBeforeGameOver(t.driver.host).some((leak) => leak.endsWith(': winner'))).toBe(true);
  });
});

// -------------------------------------------------------------------------------------------
// ENG-AI-08, ENG-LIFE-03, ENG-LIFE-09: seat elimination through the vote
// -------------------------------------------------------------------------------------------

describe('ENG-AI-08, ENG-LIFE-03: an eliminated AI loses its in-flight results', () => {
  it('ENG-AI-08: a result that resolves after the vote elimination is discarded, while a living AI result in scope is accepted', async () => {
    const t = table();
    const out = nth(t.ai, 0);
    const living = nth(t.ai, 1);
    await startVote(t, [out]);
    const dead = holdPhaseCall(t, out);
    const alive = holdPhaseCall(t, living);
    for (const voter of t.human.slice(0, 4)) {
      vote(t, voter, out);
    }
    alive.release('kept');
    await settle();
    expect(alive.accepted).toEqual(['kept']);

    await t.driver.advanceToPhase('day_result');
    const elimination = eliminationIndex(t, out);
    expect(elimination).toBeGreaterThanOrEqual(0);
    // The eliminated seat's call expired in the elimination step, before the elimination line went out (ENG-AI-08).
    expect(dead.abortedAtNarration).toBe(elimination);

    const before = inboxSizes(t);
    dead.release('late gesture');
    await settle();
    expect(dead.accepted).toEqual([]);
    expect(inboxSizes(t)).toEqual(before);
    expect(isSeatAlive(t.driver.game, out)).toBe(false);
    t.driver.host.assertNoSchemaErrors();
  });
});

describe('ENG-LIFE-09: an eliminated human has no further effect', () => {
  it('ENG-LIFE-09: after the vote, the eliminated human’s messages change nothing, and an explicit say gets one notice; a living vote counts', async () => {
    const t = table();
    const out = nth(t.human, 0);
    const [, ...rest] = t.human;
    const ai = nth(t.ai, 0);
    await startVote(t, [out]);
    for (const voter of rest) {
      vote(t, voter, out);
    }
    await t.driver.advanceToPhase('day_result');
    expect(isSeatAlive(t.driver.game, out)).toBe(false);
    expect(votersOf(t, out)).toEqual([...rest].sort((a, b) => a - b));

    const outId = humanIdOf(t.driver.game, out);
    const before = inboxSizes(t);
    const noticesBefore = t.driver.host.messagesTo(outId, 'notice').length;
    t.driver.sendAs(out, { t: 'say', text: 'still here', auto: true });
    t.driver.sendAs(out, { t: 'accuse', targetSeat: ai, accused: true });
    t.driver.sendAs(out, { t: 'status_vote', raised: true });
    t.driver.sendAs(out, { t: 'gesture', kind: 'thumbs_up' });
    t.driver.sendAs(out, { t: 'vote', targetSeat: ai });
    await settle();
    expect(inboxSizes(t)).toEqual(before);

    t.driver.sendAs(out, { t: 'say', text: 'still here' });
    await settle();
    expect(t.driver.host.messagesTo(outId, 'notice').length - noticesBefore).toBe(1);
    for (const memberId of t.driver.host.members()) {
      if (memberId !== outId) {
        expect(t.driver.host.messagesTo(memberId).length).toBe(before.get(memberId));
      }
    }
    t.driver.host.assertNoSchemaErrors();
  });
});

// -------------------------------------------------------------------------------------------
// ENG-AI-06, ENG-LIFE-07: no Audience, no call; calls resume at the next decision point
// -------------------------------------------------------------------------------------------

describe('ENG-AI-06, ENG-LIFE-07: the call-start safeguard in the vote', () => {
  it('ENG-LIFE-07, ENG-AI-06: with no Audience no vote call starts; the windows keep their clocks and the AIs abstain', async () => {
    const t = table({ noAudience: true });
    const [x, y] = [nth(t.ai, 0), nth(t.ai, 1)];
    planVotes(t, [[nth(t.ai, 2), codenameOf(t.driver.game, x)]]);
    await startVote(t, [x, y]);
    await advanceUntil(t, () => t.driver.game.snapshot().vote.candidateSeat === x, 'first window');
    const firstDeadline = phaseEndOf(t.driver.game);
    await advanceUntil(t, () => t.driver.game.snapshot().vote.candidateSeat === y, 'second window');
    const secondDeadline = phaseEndOf(t.driver.game);
    // The second window starts after the first one's hands (15 s + 4.5 s), so its deadline is 19.5 s later.
    expect(secondDeadline - firstDeadline).toBe(ASK_15_S + HANDS_MS);
    await advanceUntil(t, () => t.driver.game.phase === 'day_result', 'day_result');

    expect(t.rig.voteCalls).toEqual([]);
    const snapshot = t.driver.game.snapshot();
    expect(snapshot.vote.hands.map((hand) => hand.voters)).toEqual([[], []]);
    expect(snapshot.vote.result).toMatchObject({ eliminatedSeat: null, tie: false });
    expect(snapshot.seats.every((record) => record.alive)).toBe(true);
  });

  it('ENG-AI-06: calls resume at the next decision point once an Audience returns', async () => {
    const t = table({ noAudience: true });
    const [x, y] = [nth(t.ai, 0), nth(t.ai, 1)];
    const voter = nth(t.ai, 2);
    planVotes(t, [[voter, codenameOf(t.driver.game, y)]]);
    await startVote(t, [x, y]);

    // The first window runs with no Audience: no call, and it still closes on its clock.
    await advanceUntil(t, () => t.driver.game.snapshot().vote.handsUp, 'first hands');
    expect(t.rig.voteCalls).toEqual([]);
    t.driver.host.setConnected('h0', true);

    await advanceUntil(t, () => t.driver.game.snapshot().vote.candidateSeat === y, 'second window');
    // Every living AI is asked once at this window, with the window's own deadline minus 1 s (14 s from its start).
    expect(t.rig.voteCalls.map((call) => call.seat).sort((a, b) => a - b)).toEqual(t.ai);
    for (const call of t.rig.voteCalls) {
      expect(call.budgetMs).toBe(ASK_15_S - SECOND);
    }
    await advanceUntil(t, () => t.driver.game.phase === 'day_result', 'day_result');
    expect(votersOf(t, y)).toEqual([voter]);
    expect(votersOf(t, x)).toEqual([]);
  });
});

// -------------------------------------------------------------------------------------------
// ENG-VOTE-02 with the default configuration
// -------------------------------------------------------------------------------------------

describe('ENG-VOTE-02: the default configuration', () => {
  it('ENG-VOTE-02: with the default flags (ice breaker and challenges on) one accused still gets a 15 s window', async () => {
    const t = table({ quiet: false });
    const accused = nth(t.ai, 0);
    await startVote(t, [accused]);
    expect(windowLength(t, accused)).toBe(ASK_15_S);
    t.driver.host.assertNoSchemaErrors();
  });
});
