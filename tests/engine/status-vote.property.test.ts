// Feature: 02-rules-engine, Property 20: Hidden-count leakage
//
// Morning status vote, property form (02-rules-engine task 7.3). Covers ENG-STAT-06 (an approved report
// publishes exactly the living counts, spends one report, and is never recounted), ENG-STAT-07 (a rejected
// vote publishes no counts to any member), and ENG-TEST-10 (fast-check, at least 100 runs, fixed seeds).
// Offline, fake clock, seeded rng, scripted AI answers. No Math.random and no Date.now.
//
// Inputs are generated: the table (mode and counts), the rng seed, the voteSeconds, which seats raise a hand,
// and which living seat dies after the result. The expected outcome is an oracle written in this file from the
// rules: required = floor(eligible / 2) + 1, approved when the raised hands reach required, and the counts are
// the living seats split by role (Guardian and Examiner count as Hunters). The Game never supplies an expected
// value. Every check reads each message that reached each member, plus the public log and the Transcript.
//
// Failing control: a test-local GameHost forges a rejection, adding the true counts to the published state and
// announcing them in a narration. The same leak check that passes the honest run must flag the forged run.
// Honest and forged runs use the same seed and the same raised hands, so only the forged host differs.

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { BrainFactory } from '../../src/server/agents/contract.js';
import { neutralPersonaSource } from '../../src/server/agents/mock-brain.js';
import { Game } from '../../src/server/game.js';
import { createQuestionHistory } from '../../src/server/questions.js';
import type { GameHost, GameServices } from '../../src/server/services.js';
import {
  DEFAULT_CONFIG,
  MAX_PLAYERS,
  MIN_PLAYERS,
  STATUS_REPORT_LIMIT,
  type InfiltratorSide,
  type Phase,
  type ServerMessage,
  type StatusReport,
} from '../../src/shared/protocol.js';
import { MAX_SEED, MIN_SEED, mulberry32 } from '../../src/shared/random.js';
import { createFakeClock, settle, type FakeClock } from '../helpers/fake-clock.js';
import { createRecordingHost, type PublicMessage, type RecordingHost } from '../helpers/recording-host.js';
import { APPROVED_PREFIX, livingCounts } from '../helpers/engine-oracles.js';
import { forgingHost } from '../helpers/engine-controls.js';
import { holdUntilDayTwo } from '../helpers/engine-fixtures.js';
import { createGame, fallbackBrainFactory, STEP_MS } from '../helpers/game-driver.js';

/** Runs per property. ENG-TEST-10 requires at least 100. */
const PROPERTY_RUNS = 100;
/** Fixed fast-check seed of the honest property, so a failing run replays the same way on every machine. */
const PROPERTY_SEED = 7301;
/** Fixed fast-check seed of the failing control. */
const CONTROL_SEED = 7302;
/** Room code of every Game in this file. */
const ROOM_CODE = 'TEST';
/** The seatless member that also receives every message, so "every member" includes a non-player. */
const SPECTATOR = 'spectator';
/** AI count limit of every table (CONFIG_LIMITS.aiCount.max). */
const AI_COUNT_MAX = 12;
/** Human count limit of mode 'humans' (CONFIG_LIMITS.humanCount.bySide.humans.max). */
const HUMANS_MODE_MAX = 7;
/** Human count limit of mode 'ai' (CONFIG_LIMITS.humanCount.bySide.ai.max is 15, also the seat limit). */
const HUMANS_AI_MODE_MAX = 15;
/** Step limit while the Game is driven to the status window. */
const MAX_STEPS = 300;
/** Clock time after the close: the result hold (9 000 ms) and the first discussion step. */
const PAST_CLOSE_MS = 12_000;
/** Timeout of each property. A run takes a few milliseconds; the margin covers slow machines. */
const PROPERTY_TIMEOUT_MS = 300_000;

/** A count of Hunters or Infiltrators in a count context, such as "4 Hunters" or "1 Infiltrator". */
const COUNT_TEXT = /\b\d+\s+(Hunters?|Infiltrators?)\b/i;
/** The wording of an approved report. A rejected vote must never use it. */
const APPROVED_WORDING = /\bstatus report is approved\b/i;
/** A JSON key that carries a team count: a Transcript entry, a message field, or a published field. */
const COUNT_KEY = /"(hunters|infiltrators)"\s*:/;

/** A table: the infiltrator side, and the human and AI counts of the table. */
interface Table {
  mode: InfiltratorSide;
  humans: number;
  ais: number;
}

/** One generated scenario. `flags[seat]` is true when that seat raises a hand before the window closes. */
interface Scenario extends Table {
  seed: number;
  voteSeconds: number;
  flags: readonly boolean[];
  killPick: number;
}

/** The snapshot of the Game as the server holds it. */
type Snapshot = ReturnType<Game['snapshot']>;
type SnapshotSeat = Snapshot['seats'][number];

/** Anything a member receives or the public log keeps: a delivered server message or a public entry. */
type Seen = ServerMessage | PublicMessage;

/** The expected outcome of one vote, from the rules and the scenario, never from the Game. */
interface Oracle {
  eligible: number;
  required: number;
  raised: readonly number[];
  approved: boolean;
  hunters: number;
  infiltrators: number;
}

/** What one played vote leaves behind for the checks. */
interface Trace {
  oracle: Oracle;
  /** Snapshot at the close of the window. */
  closed: Snapshot;
  /** Snapshot after the result hold and the discussion step that follows it. */
  final: Snapshot;
  /** The statusReportsRemaining value before the vote opened. */
  reportsAtStart: number;
  /** The seat that dies after the close. */
  victim: number;
  /** Per member, the inbox length just before the victim died, in the order of host.members(). */
  marks: readonly number[];
  host: RecordingHost;
  /** The Transcript entries after the run. */
  entries: readonly unknown[];
  clock: FakeClock;
}

// ---------------------------------------------------------------------------------------------
// Generators
// ---------------------------------------------------------------------------------------------

/**
 * A valid table for mode 'ai' (humans outnumber the AI, humans 3..15, AI 1..12) or mode 'humans' (AI outnumber
 * the humans, humans 1..7, AI 1..12), for 4 to 16 players in total.
 */
const tableArb: fc.Arbitrary<Table> = fc.constantFrom<InfiltratorSide>('ai', 'humans').chain((mode) =>
  fc.integer({ min: MIN_PLAYERS, max: MAX_PLAYERS }).chain((total) => {
    const low =
      mode === 'ai'
        ? Math.max(Math.floor(total / 2) + 1, total - AI_COUNT_MAX)
        : Math.max(1, total - AI_COUNT_MAX);
    const high =
      mode === 'ai' ? Math.min(HUMANS_AI_MODE_MAX, total - 1) : Math.min(HUMANS_MODE_MAX, Math.floor((total - 1) / 2));
    return fc.integer({ min: low, max: high }).map((count) => ({ mode, humans: count, ais: total - count }));
  }),
);

/** A full scenario. The raised flags cover every seat, and only the seats below the table size count. */
const scenarioArb: fc.Arbitrary<Scenario> = fc
  .tuple(
    tableArb,
    fc.integer({ min: MIN_SEED, max: MAX_SEED }),
    fc.integer({ min: 10, max: 60 }),
    fc.array(fc.boolean(), { minLength: MAX_PLAYERS, maxLength: MAX_PLAYERS }),
    fc.integer({ min: 0, max: 1_000_000 }),
  )
  .map(([table, seed, voteSeconds, flags, killPick]) => ({ ...table, seed, voteSeconds, flags, killPick }));

// ---------------------------------------------------------------------------------------------
// The oracle and the rules it uses
// ---------------------------------------------------------------------------------------------

/** Whether seat `seat` raises a hand in the scenario. Only seats of the table count. */
function raisesHand(scenario: Scenario, seat: number): boolean {
  return seat < scenario.humans + scenario.ais && scenario.flags[seat] === true;
}

/**
 * Builds one Game for the scenario, through createGame. The honest host records what the Game sends. The forged host
 * wraps it and forges a rejection. Each AI seat answers its status vote with its raised flag, through a scripted Brain
 * built on the 01-contracts fallbacks (the other methods keep their BRAIN_FALLBACKS answers).
 */
function buildGame(scenario: Scenario, forged: boolean): { game: Game; clock: FakeClock; host: RecordingHost } {
  const fallback = fallbackBrainFactory();
  const brainFactory: BrainFactory = (identity, config, table, model) => ({
    ...fallback(identity, config, table, model),
    statusVote: async () => raisesHand(scenario, identity.seat),
  });
  let driver: ReturnType<typeof createGame> | undefined;
  const built = createGame({
    mode: scenario.mode,
    humans: scenario.humans,
    ais: scenario.ais,
    seed: scenario.seed,
    brain: brainFactory,
    config: { statusReports: true, voteSeconds: scenario.voteSeconds },
    extraMembers: [SPECTATOR],
    roomCode: ROOM_CODE,
    wrapHost: forged ? (host) => forgingHost(host, () => driver?.game) : undefined,
  });
  driver = built;
  // The first status vote is the Day 2 morning (build/03 section 5). Day 1 and its blackout are short holds, so nobody
  // dies before the vote.
  holdUntilDayTwo(built);
  return { game: built.game, clock: built.clock, host: built.host };
}

/** The expected vote outcome. Eligible is the living count, and every seat is alive at the Day 2 vote (Day 1 is held). */
function oracleFor(scenario: Scenario, seats: readonly SnapshotSeat[]): Oracle {
  const living = seats.filter((seat) => seat.alive);
  const eligible = living.length;
  const required = Math.floor(eligible / 2) + 1;
  const raised = living
    .map((seat) => seat.seat)
    .filter((seat) => raisesHand(scenario, seat))
    .sort((a, b) => a - b);
  const counts = livingCounts(seats);
  return { eligible, required, raised, approved: raised.length >= required, ...counts };
}

/**
 * Turns a scenario into a rejected one. The first `floor(total / 2)` raised seats keep their hands, so the
 * `required` count of `floor(total / 2) + 1` is one hand short.
 */
function forceRejection(scenario: Scenario): Scenario {
  const total = scenario.humans + scenario.ais;
  const keep = Math.floor(total / 2);
  let kept = 0;
  const flags = scenario.flags.map((flag, seat) => {
    if (seat >= total || !flag) {
      return false;
    }
    kept += 1;
    return kept <= keep;
  });
  return { ...scenario, flags };
}

/** The approved narration text for a report and the reports left after it (narration.ts statusReport). */
function approvedText(report: StatusReport, reportsRemaining: number): string {
  const hunterPart = report.hunters === 1 ? 'Hunter remains' : 'Hunters remain';
  const infiltratorPart = report.infiltrators === 1 ? 'Infiltrator remains' : 'Infiltrators remain';
  const reportPart = reportsRemaining === 1 ? 'report remains' : 'reports remain';
  return `${APPROVED_PREFIX} ${report.hunters} ${hunterPart} and ${report.infiltrators} ${infiltratorPart}. ${reportsRemaining} ${reportPart} for the whole game.`;
}

// ---------------------------------------------------------------------------------------------
// The leak check
// ---------------------------------------------------------------------------------------------

/** The text of a message that carries a `text` field (narration, notice), or null. */
function textOf(message: Seen): string | null {
  return 'text' in message && typeof message.text === 'string' ? message.text : null;
}

/**
 * Every message delivered to any member (each inbox, in member order) plus the public log. The public log holds
 * a state push as its public part only, so it lists the same pushes without the private half.
 */
function deliveries(host: RecordingHost): Seen[] {
  const inboxes: Seen[] = host.members().flatMap((memberId) => [...host.inbox(memberId)]);
  const logged: Seen[] = host.publicLog.map((entry) => entry.message);
  return [...inboxes, ...logged];
}

/**
 * The leak check for team counts. It returns one text per finding, so an empty list means no leak. A finding is
 * any of these: a count key (`hunters` or `infiltrators`) in a message or a Transcript entry; a published
 * non-null `latestStatusReport`; a text (narration or notice) with a count of Hunters or Infiltrators; a text with
 * the approved wording.
 */
function leakViolations(seen: readonly Seen[], entries: readonly unknown[]): string[] {
  const found: string[] = [];
  seen.forEach((message, index) => {
    if (COUNT_KEY.test(JSON.stringify(message))) {
      found.push(`delivery ${index} carries a count key`);
    }
    if (message.t === 'state' && message.pub.latestStatusReport !== null) {
      found.push(`delivery ${index} publishes latestStatusReport`);
    }
    const text = textOf(message);
    if (text !== null && COUNT_TEXT.test(text)) {
      found.push(`delivery ${index} states a team count: ${text}`);
    }
    if (text !== null && APPROVED_WORDING.test(text)) {
      found.push(`delivery ${index} uses the approved wording: ${text}`);
    }
  });
  entries.forEach((entry, index) => {
    if (COUNT_KEY.test(JSON.stringify(entry))) {
      found.push(`transcript entry ${index} carries a count key`);
    }
  });
  return found;
}

/** Every non-null latestStatusReport that any delivery published. */
function publishedReports(seen: readonly Seen[]): StatusReport[] {
  const found: StatusReport[] = [];
  for (const message of seen) {
    if (message.t === 'state' && message.pub.latestStatusReport !== null) {
      found.push(message.pub.latestStatusReport);
    }
  }
  return found;
}

// ---------------------------------------------------------------------------------------------
// Playing one vote
// ---------------------------------------------------------------------------------------------

/** Advances the clock by STEP_MS until the Game reaches `phase`. Throws when it does not, within MAX_STEPS. */
async function stepUntilPhase(game: Game, clock: FakeClock, phase: Phase): Promise<void> {
  await settle();
  for (let step = 0; step < MAX_STEPS; step += 1) {
    if (game.phase === phase) {
      return;
    }
    await clock.advance(STEP_MS);
  }
  throw new Error(`phase ${phase} not reached in ${MAX_STEPS} steps (phase is ${game.phase})`);
}

/** Marks one seat dead in the private table. The Game reads `alive` from that record. */
function killSeat(game: Game, seat: number): void {
  const record = game['table'].seats[seat];
  if (record === undefined) {
    throw new RangeError(`the table has no seat ${seat}`);
  }
  record.alive = false;
}

/**
 * Plays one Day 2 status vote. Humans send `status_vote` messages, AI seats answer through their Brains, the
 * window closes at the Game's own deadline, and then a random living seat dies and the state is pushed. The Game
 * then runs past the result hold. The Game is aborted in every case, and its run promise is awaited.
 */
async function playVote(scenario: Scenario, forged: boolean): Promise<Trace> {
  const { game, clock, host } = buildGame(scenario, forged);
  const finished = game.run();
  try {
    await stepUntilPhase(game, clock, 'day_status_vote');
    const open = game.snapshot();
    const reportsAtStart = open.statusReportsRemaining;
    await settle();

    for (const seat of open.seats) {
      if (seat.humanId !== null && raisesHand(scenario, seat.seat)) {
        game.handle(seat.humanId, { t: 'status_vote', raised: true });
      }
    }
    await settle();

    const endsAt = open.phaseEndsAt;
    if (endsAt === null) {
      throw new Error('the status window has no end time');
    }
    await clock.advanceTo(endsAt);
    await settle();
    const closed = game.snapshot();
    const oracle = oracleFor(scenario, closed.seats);

    const living = closed.seats.filter((seat) => seat.alive);
    const victim = living[scenario.killPick % living.length]?.seat;
    if (victim === undefined) {
      throw new Error('no living seat to kill');
    }
    const marks = host.members().map((memberId) => host.inbox(memberId).length);
    killSeat(game, victim);
    game.push();
    await settle();

    await clock.advance(PAST_CLOSE_MS);
    await settle();

    return {
      oracle,
      closed,
      final: game.snapshot(),
      reportsAtStart,
      victim,
      marks,
      host,
      entries: [...game['log'].entries()],
      clock,
    };
  } finally {
    game.abort();
    await finished;
    await settle();
  }
}

// ---------------------------------------------------------------------------------------------
// The checks over one played vote
// ---------------------------------------------------------------------------------------------

/**
 * Checks one honest vote against the oracle. An approved vote publishes exactly the oracle counts, spends one
 * report, and announces the same counts. A rejected vote publishes no counts and spends nothing. Either way, no
 * later death changes the published report.
 */
function checkVote(trace: Trace): void {
  const { oracle, closed, final, host, entries, reportsAtStart } = trace;
  const report: StatusReport | null = oracle.approved
    ? { day: 2, hunters: oracle.hunters, infiltrators: oracle.infiltrators }
    : null;
  const remaining = oracle.approved ? reportsAtStart - 1 : reportsAtStart;

  expect(reportsAtStart).toBe(STATUS_REPORT_LIMIT);
  expect(closed.statusVote).toMatchObject({
    raisedSeats: oracle.raised,
    eligible: oracle.eligible,
    required: oracle.required,
    resolved: true,
    approved: oracle.approved,
  });
  expect(closed.statusReportsRemaining).toBe(remaining);
  expect(closed.latestStatusReport).toEqual(report);

  const seen = deliveries(host);
  const reports = publishedReports(seen);
  if (report === null) {
    expect(reports).toEqual([]);
    expect(leakViolations(seen, entries)).toEqual([]);
    for (const memberId of host.members()) {
      const texts = host.messagesTo(memberId, 'narration').map((message) => message.text);
      expect(texts.some((text) => text.includes('No status report.'))).toBe(true);
    }
  } else {
    expect(reports.length).toBeGreaterThan(0);
    expect(new Set(reports.map((r) => `${r.day}:${r.hunters}:${r.infiltrators}`))).toEqual(
      new Set([`${report.day}:${report.hunters}:${report.infiltrators}`]),
    );
    for (const memberId of host.members()) {
      const approvals = host
        .messagesTo(memberId, 'narration')
        .map((message) => message.text)
        .filter((text) => text.startsWith(APPROVED_PREFIX));
      expect(approvals).toEqual([approvedText(report, remaining)]);
    }
  }

  // Later deaths: every state push after the kill carries the same report, and each member receives one.
  host.members().forEach((memberId, index) => {
    const mark = trace.marks[index];
    if (mark === undefined) {
      throw new Error(`no inbox mark for ${memberId}`);
    }
    const later = host.inbox(memberId).slice(mark);
    const pushes = later.filter((message) => message.t === 'state');
    expect(pushes.length).toBeGreaterThan(0);
    for (const push of pushes) {
      if (push.t === 'state') {
        expect(push.pub.latestStatusReport).toEqual(report);
      }
    }
  });
  expect(final.latestStatusReport).toEqual(report);
  expect(final.statusReportsRemaining).toBe(remaining);
  expect(final.seats.find((seat) => seat.seat === trace.victim)?.alive).toBe(false);
}

/** The leak findings of one run, over every delivery and the Transcript. An empty list means no leak. */
function leakFree(trace: Trace): string[] {
  return leakViolations(deliveries(trace.host), trace.entries);
}

// ---------------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------------

describe('Property 20: hidden-count leakage (ENG-STAT-06, ENG-STAT-07, ENG-TEST-10)', () => {
  it('ENG-STAT-06, ENG-STAT-07: every generated Day 2 vote publishes the oracle outcome, and a rejection leaks no count', async () => {
    let approvals = 0;
    let rejections = 0;
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (scenario) => {
        const trace = await playVote(scenario, false);
        if (trace.oracle.approved) {
          approvals += 1;
        } else {
          rejections += 1;
        }
        checkVote(trace);
        expect(trace.clock.pendingCount()).toBe(0);
      }),
      { numRuns: PROPERTY_RUNS, seed: PROPERTY_SEED },
    );
    // The generated runs must reach both outcomes, or the property checks only one side.
    expect(approvals).toBeGreaterThan(0);
    expect(rejections).toBeGreaterThan(0);
  }, PROPERTY_TIMEOUT_MS);

  it('ENG-STAT-07 control: a host that forges counts into a rejection fails the leak check, and the honest host passes', async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb.map(forceRejection), async (scenario) => {
        const honest = await playVote(scenario, false);
        expect(honest.oracle.approved).toBe(false);
        expect(leakFree(honest)).toEqual([]);

        const forged = await playVote(scenario, true);
        expect(forged.oracle.approved).toBe(false);
        expect(leakFree(forged).length).toBeGreaterThan(0);
        expect(forged.clock.pendingCount()).toBe(0);
      }),
      { numRuns: PROPERTY_RUNS, seed: CONTROL_SEED },
    );
  }, PROPERTY_TIMEOUT_MS);

  it('ENG-STAT-07 detector is not vacuous: the approved wording and the forged report are flagged, the rejected wording passes', () => {
    const approved: ServerMessage = {
      t: 'narration',
      kind: 'vote',
      text: approvedText({ day: 2, hunters: 4, infiltrators: 2 }, 1),
    };
    const rejected: ServerMessage = {
      t: 'narration',
      kind: 'vote',
      text: '3 hands were raised; 4 were needed. No status report. The table still has 2 reports left.',
    };
    expect(leakViolations([approved], [])).not.toEqual([]);
    expect(leakViolations([rejected], [])).toEqual([]);
    expect(leakViolations([], [{ kind: 'statusReport', day: 2, hunters: 4, infiltrators: 2 }])).not.toEqual([]);
  });
});
