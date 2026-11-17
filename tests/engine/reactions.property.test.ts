// Feature: 02-rules-engine, Property 18: Reaction batching
//
// Reaction batching (02-rules-engine task 8.6). Covers ENG-REACT-02 (4,000 ms windows counted from the Segment
// start, the latest request per seat wins, kept requests published together in ascending seat order), ENG-REACT-03
// (the partial final window flushes at the Segment end, stamped with its nominal window end), and ENG-TEST-10
// (fast-check, at least 100 runs, fixed seeds). Offline: a fake clock, a recording host, and scripted Brains that
// never speak or react. No Math.random and no Date.now.
//
// The oracle is written from the rule text. It does not call the engine and does not read its buckets. For each
// window k (the Segment start plus 4,000 k ms), it keeps the last request each seat sent with an offset inside
// that window. The kept requests publish at the window boundary, or at the Segment end when the window is
// partial, in ascending seat order. Every gesture is stamped with the nominal window end, so the partial window
// of a 10 s turn carries a stamp of 12,000 ms after the start, not 10,000 ms.
//
// Lag: a `lagged` scenario moves the clock with setNowWithoutTimers only when no timer is due at the jump target.
// Time moves without any overdue timer, so the oracle still applies. An overdue boundary (a timer that runs after
// its boundary has passed) publishes at the lag instant. reactions.test.ts covers that case, and this file does
// not model it.

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { BrainFactory } from '../../src/server/agents/contract.js';
import { neutralPersonaSource } from '../../src/server/agents/mock-brain.js';
import { Game } from '../../src/server/game.js';
import { createQuestionHistory } from '../../src/server/questions.js';
import type { GameHost, GameServices } from '../../src/server/services.js';
import {
  DEFAULT_CONFIG,
  type GameConfig,
  type Gesture,
  type ServerMessage,
  type TableSnapshot,
} from '../../src/shared/protocol.js';
import { createFakeClock, type FakeClock } from '../helpers/fake-clock.js';
import { DEFAULT_START_MS, allowAllModerator } from '../helpers/game-driver.js';
import { createRecordingHost, type RecordingHost } from '../helpers/recording-host.js';
import { createScriptedBrain } from '../helpers/scripted-brain.js';
import { humanIdOf, humanSeatsOf } from '../helpers/engine-fixtures.js';

/** Window width of ENG-REACT-02. Never scaled. */
const WINDOW_MS = 4_000;
/** Discussion opens at this offset from the start at pauseScale 1: the end of the intro (no status vote on Day 1). */
const DISCUSSION_AT = 10_000;
/** AI seats per game. They are killed after the turn opens, so only human gestures reach the publications. */
const AI_SEATS = 2;
/** The first member, whose inbox the publications are read from. Every member receives the same gestures. */
const FIRST_MEMBER = 'h0';
/** Runs per property. ENG-TEST-10 asks for at least 100. */
const NUM_RUNS = 100;
/** Fixed fast-check seeds. One per property, so a failing run replays the same way on every machine. */
const SEED_BATCHING = 8601;
const SEED_ORDER = 8602;
const SEED_CONTROL_REORDER = 8603;
const SEED_CONTROL_RESTAMP = 8604;

type Kind = 'thumbs_up' | 'thumbs_down';
type GestureMessage = Extract<ServerMessage, { t: 'gesture' }>;

/**
 * One gesture request in arrival order. `seat` indexes the human seats in ascending order. `offset` is the
 * milliseconds after the Segment opens. `rank` only drives the permutation test.
 */
interface Request {
  readonly seat: number;
  readonly kind: Kind;
  readonly offset: number;
  readonly rank: number;
}

interface Scenario {
  readonly humans: number;
  readonly turnSeconds: number;
  readonly lagged: boolean;
  readonly requests: readonly Request[];
}

/** One gesture as a member received it, with the clock instant at which it arrived. */
interface Publication {
  readonly at: number;
  readonly gesture: Gesture;
}

interface MemberReceipt {
  readonly memberId: string;
  readonly gestures: readonly Gesture[];
}

/** A host under test. The Game sends through `host`. `flush` releases any gestures the wrapper is holding. */
interface HostUnderTest {
  readonly host: GameHost;
  flush(): void;
}

/** Builds a host under test over the recording host. `now` reads the fake clock. */
type HostWrap = (inner: RecordingHost, now: () => number) => HostUnderTest;

interface TurnOutcome {
  /** The clock instant at which the first turn of Day 1 opened. */
  readonly opened: number;
  /** The seat numbers of the human seats, ascending. Index i of a Request names `seats[i]`. */
  readonly seats: readonly number[];
  readonly publications: readonly Publication[];
  readonly members: readonly MemberReceipt[];
}

const kindArb = fc.constantFrom<Kind>('thumbs_up', 'thumbs_down');

/** Requests sorted by offset. Ties keep their array order, which is the arrival order. */
function sortArrivals(requests: readonly Request[]): Request[] {
  return [...requests].sort((a, b) => a.offset - b.offset);
}

const scenarioArb: fc.Arbitrary<Scenario> = fc
  .record({
    humans: fc.integer({ min: 3, max: 6 }),
    turnSeconds: fc.constantFrom(8, 10, 12),
    lagged: fc.boolean(),
  })
  .chain(({ humans, turnSeconds, lagged }) =>
    fc
      .array(
        fc.record({
          seat: fc.integer({ min: 0, max: humans - 1 }),
          kind: kindArb,
          offset: fc.integer({ min: 0, max: turnSeconds * 1000 - 1 }),
          rank: fc.integer({ min: 0, max: 999 }),
        }),
        { maxLength: 14 },
      )
      .map((requests) => ({ humans, turnSeconds, lagged, requests: sortArrivals(requests) })),
  );

function turnMsOf(scenario: Scenario): number {
  return scenario.turnSeconds * 1000;
}

/**
 * The oracle's kept requests per window. Keys are window indices from 0, and values are the seats that kept a
 * request, ascending, with the last request of each seat in arrival order. `requests` must be in arrival order.
 */
function keptByWindow(
  requests: readonly { readonly seat: number; readonly kind: Kind; readonly offset: number }[],
  turnMs: number,
): Map<number, { seat: number; kind: Kind }[]> {
  const result = new Map<number, { seat: number; kind: Kind }[]>();
  const windows = Math.ceil(turnMs / WINDOW_MS);
  for (let index = 0; index < windows; index += 1) {
    const start = index * WINDOW_MS;
    const stop = Math.min(start + WINDOW_MS, turnMs);
    const latest = new Map<number, Kind>();
    for (const request of requests) {
      if (request.offset >= start && request.offset < stop) {
        latest.set(request.seat, request.kind);
      }
    }
    const kept = [...latest.entries()]
      .map(([seat, kind]) => ({ seat, kind }))
      .sort((a, b) => a.seat - b.seat);
    if (kept.length > 0) {
      result.set(index, kept);
    }
  }
  return result;
}

/** Seats of the requests' human indices. Throws when an index has no seat, so a bad generator fails loudly. */
function seatNumber(seats: readonly number[], index: number): number {
  const seat = seats[index];
  if (seat === undefined) {
    throw new RangeError(`no human seat at index ${index}`);
  }
  return seat;
}

/**
 * The oracle publications for a turn, at absolute clock instants. A full window publishes at its boundary. A
 * partial last window publishes at the Segment end. Every gesture is stamped with the nominal window end.
 */
function expectedPublications(
  requests: readonly Request[],
  seats: readonly number[],
  opened: number,
  turnMs: number,
): Publication[] {
  const numbered = requests.map((request) => ({
    seat: seatNumber(seats, request.seat),
    kind: request.kind,
    offset: request.offset,
  }));
  const out: Publication[] = [];
  for (const [index, kept] of keptByWindow(numbered, turnMs)) {
    const nominalEnd = (index + 1) * WINDOW_MS;
    const at = opened + Math.min(nominalEnd, turnMs);
    for (const { seat, kind } of kept) {
      out.push({ at, gesture: { fromSeat: seat, kind, targetSeat: null, at: opened + nominalEnd } });
    }
  }
  return out;
}

/** A stable identity for one publication: instant, seat, kind, target, and stamp. */
function publicationKey(publication: Publication): string {
  const { gesture } = publication;
  return `${publication.at}|${gesture.fromSeat}|${gesture.kind}|${String(gesture.targetSeat)}|${gesture.at}`;
}

function describePublication(publication: Publication | undefined, opened: number): string {
  if (publication === undefined) {
    return 'nothing';
  }
  return `seat ${publication.gesture.fromSeat} ${publication.gesture.kind} at +${publication.at - opened} ms, stamped +${publication.gesture.at - opened} ms`;
}

/**
 * The comparison used by the property and by both controls. It returns one line per problem, so an empty array
 * means the publications match the oracle. It checks: every publication instant is a window boundary or the
 * Segment end; the seats of each batch ascend; and every publication matches the oracle in order, instant, seat,
 * kind, and stamp.
 */
function findViolations(
  actual: readonly Publication[],
  expected: readonly Publication[],
  opened: number,
  turnMs: number,
): string[] {
  const problems: string[] = [];
  const allowed = new Set<number>([opened + turnMs]);
  for (let offset = WINDOW_MS; offset <= turnMs; offset += WINDOW_MS) {
    allowed.add(opened + offset);
  }
  for (const publication of actual) {
    if (!allowed.has(publication.at)) {
      problems.push(
        `published at +${publication.at - opened} ms, which is not a window boundary or the Segment end`,
      );
    }
  }
  for (let index = 1; index < actual.length; index += 1) {
    const previous = actual[index - 1];
    const current = actual[index];
    if (previous !== undefined && current !== undefined && previous.at === current.at) {
      if (current.gesture.fromSeat <= previous.gesture.fromSeat) {
        problems.push(
          `batch at +${current.at - opened} ms lists seat ${current.gesture.fromSeat} after seat ${previous.gesture.fromSeat}`,
        );
      }
    }
  }
  const length = Math.max(actual.length, expected.length);
  for (let index = 0; index < length; index += 1) {
    const got = actual[index];
    const want = expected[index];
    if (got === undefined || want === undefined || publicationKey(got) !== publicationKey(want)) {
      problems.push(
        `publication ${index}: expected ${describePublication(want, opened)}, got ${describePublication(got, opened)}`,
      );
    }
  }
  return problems;
}

/**
 * Permutes the arrival order of requests inside each window. Requests of different seats may swap. Requests of
 * the same seat keep their relative order, because the latest request of a seat wins by design. The offsets stay
 * with their arrival slots, so the list is still in offset order.
 */
function permuteWithinWindows(arrivals: readonly Request[]): Request[] {
  const result: Request[] = [...arrivals];
  let start = 0;
  while (start < arrivals.length) {
    const first = arrivals[start];
    if (first === undefined) break;
    const window = Math.floor(first.offset / WINDOW_MS);
    let stop = start;
    while (stop < arrivals.length && Math.floor((arrivals[stop]?.offset ?? -1) / WINDOW_MS) === window) {
      stop += 1;
    }
    const slice = arrivals.slice(start, stop);
    const ordered: Request[] = [...slice].sort((a, b) => a.rank - b.rank);
    const originalBySeat = new Map<number, Request[]>();
    for (const request of slice) {
      originalBySeat.set(request.seat, [...(originalBySeat.get(request.seat) ?? []), request]);
    }
    const slotsBySeat = new Map<number, number[]>();
    ordered.forEach((request, slot) => {
      slotsBySeat.set(request.seat, [...(slotsBySeat.get(request.seat) ?? []), slot]);
    });
    const payloads: Request[] = [...ordered];
    for (const [seat, slots] of slotsBySeat) {
      const originals = originalBySeat.get(seat) ?? [];
      slots.forEach((slot, position) => {
        const original = originals[position];
        if (original !== undefined) {
          payloads[slot] = original;
        }
      });
    }
    payloads.forEach((payload, offsetIndex) => {
      const slotOffset = slice[offsetIndex]?.offset ?? payload.offset;
      result[start + offsetIndex] = { ...payload, offset: slotOffset };
    });
    start = stop;
  }
  return result;
}

/** Marks every AI seat dead through the private table. Dead AI seats never speak or react. */
function killAiSeats(game: Game): void {
  const table: TableSnapshot = game['table'];
  for (const record of game.snapshot().seats) {
    if (!record.isAI) continue;
    const row = table.seats[record.seat];
    if (row === undefined) {
      throw new RangeError(`the table has no seat ${record.seat}`);
    }
    row.alive = false;
  }
}

/** The host with no change. The Game's own traffic reaches the recording host. */
const unwrapped: HostWrap = (inner) => ({ host: inner, flush: () => undefined });

/**
 * A test-local host wrapper that breaks ENG-REACT-02 or ENG-REACT-03 on purpose. It holds each member's gesture
 * batch until the batch ends, then delivers it reversed (`reorder`), or delivers each gesture with its stamp
 * replaced by the delivery instant (`restamp`). Any other message releases the held batch first, so the order of
 * traffic stays the same.
 */
function mutatingHost(mutation: 'reorder' | 'restamp'): HostWrap {
  return (inner, now) => {
    const held = new Map<string, GestureMessage[]>();

    const release = (memberId: string): void => {
      const batch = held.get(memberId);
      held.delete(memberId);
      if (batch === undefined) return;
      const ordered =
        mutation === 'reorder'
          ? [...batch].sort((a, b) => b.gesture.fromSeat - a.gesture.fromSeat)
          : batch;
      for (const message of ordered) {
        const delivered: ServerMessage =
          mutation === 'restamp'
            ? { t: 'gesture', gesture: { ...message.gesture, at: now() } }
            : message;
        inner.send(memberId, delivered);
      }
    };

    const host: GameHost = {
      members: () => inner.members(),
      isConnected: (memberId) => inner.isConnected(memberId),
      send: (memberId, message) => {
        if (message.t === 'gesture') {
          const first = held.get(memberId)?.[0];
          if (first !== undefined && first.gesture.at !== message.gesture.at) {
            release(memberId);
          }
          held.set(memberId, [...(held.get(memberId) ?? []), message]);
          return;
        }
        release(memberId);
        inner.send(memberId, message);
      },
    };

    return {
      host,
      flush: () => {
        for (const memberId of [...held.keys()]) {
          release(memberId);
        }
      },
    };
  };
}

/**
 * Runs one Day 1 discussion turn with the given arrivals and returns what the members received. The fake clock
 * moves to each arrival and each timer due instant, and to the Segment end. Each game is aborted, and the test
 * then checks that no timer is left pending.
 */
async function runTurn(scenario: Scenario, arrivals: readonly Request[], wrap: HostWrap): Promise<TurnOutcome> {
  const turnMs = turnMsOf(scenario);
  const humanIds = Array.from({ length: scenario.humans }, (_, index) => `h${index}`);
  const clock: FakeClock = createFakeClock(DEFAULT_START_MS);
  const inner = createRecordingHost({ members: humanIds });
  const under = wrap(inner, () => clock.now());

  const brainFactory: BrainFactory = () =>
    createScriptedBrain({
      behaviors: {
        speak: () => ({ text: null }),
        statusVote: () => false,
        react: () => Promise.resolve(null),
      },
    }).brain;

  const services: GameServices = {
    clock,
    rng: () => 0.9,
    pauseScale: 1,
    brainFactory,
    moderator: allowAllModerator(),
    personas: neutralPersonaSource,
    history: createQuestionHistory(),
  };
  const config: GameConfig = {
    ...DEFAULT_CONFIG,
    icebreaker: false,
    turnSeconds: scenario.turnSeconds,
    discussionRounds: 2,
    infiltratorSide: 'ai',
    humanCount: scenario.humans,
    aiCount: AI_SEATS,
  };
  const game = new Game({ roomCode: 'TEST', config, humanIds, host: under.host, services });

  let outcome: TurnOutcome;
  try {
    void game.run();
    await clock.advanceTo(DEFAULT_START_MS + DISCUSSION_AT);
    killAiSeats(game);

    const turn = game.snapshot().turn;
    if (turn === null) {
      throw new Error(`no turn is open at ${clock.now()}`);
    }
    const opened = clock.now();
    if (turn.endsAt !== opened + turnMs) {
      throw new Error(`turn ends at ${turn.endsAt}, expected ${opened + turnMs}`);
    }
    const seats = humanSeatsOf(game);
    const end = opened + turnMs;

    const publications: Publication[] = [];
    let reported = 0;
    const collect = (): void => {
      const all = inner.messagesTo(FIRST_MEMBER, 'gesture');
      for (const message of all.slice(reported)) {
        publications.push({ at: clock.now(), gesture: message.gesture });
      }
      reported = all.length;
    };

    let next = 0;
    for (;;) {
      const arrival = arrivals[next];
      const candidates: number[] = [end];
      if (arrival !== undefined) candidates.push(opened + arrival.offset);
      const due = clock.nextDueAt();
      if (due !== null) candidates.push(due);
      const target = Math.max(clock.now(), Math.min(...candidates));

      if (
        scenario.lagged &&
        arrival !== undefined &&
        target === opened + arrival.offset &&
        (due === null || due > target)
      ) {
        clock.setNowWithoutTimers(target);
        await clock.drainDueTimers();
      } else {
        await clock.advanceTo(target);
      }
      under.flush();
      collect();

      for (;;) {
        const request = arrivals[next];
        if (request === undefined || opened + request.offset !== clock.now()) break;
        game.handle(humanIdOf(game, seatNumber(seats, request.seat)), {
          t: 'gesture',
          kind: request.kind,
        });
        next += 1;
      }
      if (clock.now() >= end) break;
    }

    under.flush();
    collect();
    const members = inner.members().map((memberId) => ({
      memberId,
      gestures: inner.messagesTo(memberId, 'gesture').map((message) => message.gesture),
    }));
    outcome = { opened, seats, publications, members };
  } finally {
    game.abort();
  }
  expect(clock.pendingCount()).toBe(0);
  return outcome;
}

/** Scenarios with a batch of two or more kept seats in some window. The reorder control needs one. */
const pairBatchArb = scenarioArb.filter((scenario) =>
  [...keptByWindow(scenario.requests, turnMsOf(scenario)).values()].some((kept) => kept.length >= 2),
);

/**
 * Scenarios whose partial last window keeps a request. A restamp to the delivery instant changes that gesture's
 * stamp, because the partial window's nominal end is past the Segment end.
 */
const partialBatchArb = scenarioArb.filter((scenario) => {
  const turnMs = turnMsOf(scenario);
  const last = Math.ceil(turnMs / WINDOW_MS) - 1;
  const partial = (last + 1) * WINDOW_MS > turnMs;
  return partial && (keptByWindow(scenario.requests, turnMs).get(last)?.length ?? 0) > 0;
});

describe('ENG-REACT-02, ENG-REACT-03: reaction batching (Property 18)', () => {
  it('ENG-REACT-02, ENG-REACT-03: every generated turn publishes the oracle batches at their instants, identical for every member', async () => {
    let batchesOfTwo = 0;
    let partialPublications = 0;
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (scenario) => {
        const turnMs = turnMsOf(scenario);
        const outcome = await runTurn(scenario, scenario.requests, unwrapped);
        const expected = expectedPublications(scenario.requests, outcome.seats, outcome.opened, turnMs);

        expect(findViolations(outcome.publications, expected, outcome.opened, turnMs)).toEqual([]);
        const published = outcome.publications.map((publication) => publication.gesture);
        for (const receipt of outcome.members) {
          expect(receipt.gestures, `${receipt.memberId} received a different batch`).toEqual(published);
        }

        if ([...keptByWindow(scenario.requests, turnMs).values()].some((kept) => kept.length >= 2)) {
          batchesOfTwo += 1;
        }
        if (expected.some((publication) => publication.gesture.at !== publication.at)) {
          partialPublications += 1;
        }
      }),
      { numRuns: NUM_RUNS, seed: SEED_BATCHING },
    );
    // Non-vacuity: the generated runs must include multi-seat batches and partial-window stamps.
    expect(batchesOfTwo).toBeGreaterThan(0);
    expect(partialPublications).toBeGreaterThan(0);
  });

  it('ENG-REACT-02: permuting the arrival order of different seats within one window leaves every gesture identical', async () => {
    let changed = 0;
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (scenario) => {
        const turnMs = turnMsOf(scenario);
        const permuted = permuteWithinWindows(scenario.requests);
        if (permuted.some((request, index) => {
          const original = scenario.requests[index];
          return original !== undefined && (request.seat !== original.seat || request.kind !== original.kind);
        })) {
          changed += 1;
        }

        const first = await runTurn(scenario, scenario.requests, unwrapped);
        const second = await runTurn(scenario, permuted, unwrapped);
        expect(second.publications).toEqual(first.publications);
        const expected = expectedPublications(permuted, second.seats, second.opened, turnMs);
        expect(findViolations(second.publications, expected, second.opened, turnMs)).toEqual([]);
      }),
      { numRuns: NUM_RUNS, seed: SEED_ORDER },
    );
    // Non-vacuity: some runs must actually reorder arrivals, or the property compares a list to itself.
    expect(changed).toBeGreaterThan(0);
  });
});

describe('ENG-REACT-02, ENG-REACT-03: the failing controls', () => {
  it('ENG-REACT-02: a fixed scenario with a two-seat batch and a partial window passes unwrapped and is rejected by each mutation', async () => {
    const scenario: Scenario = {
      humans: 4,
      turnSeconds: 10,
      lagged: false,
      requests: sortArrivals([
        { seat: 0, kind: 'thumbs_up', offset: 500, rank: 0 },
        { seat: 2, kind: 'thumbs_down', offset: 1_000, rank: 0 },
        { seat: 1, kind: 'thumbs_up', offset: 9_000, rank: 0 },
      ]),
    };
    const turnMs = turnMsOf(scenario);
    const clean = await runTurn(scenario, scenario.requests, unwrapped);
    const expected = expectedPublications(scenario.requests, clean.seats, clean.opened, turnMs);
    expect(expected).toHaveLength(3);
    expect(findViolations(clean.publications, expected, clean.opened, turnMs)).toEqual([]);

    const reordered = await runTurn(scenario, scenario.requests, mutatingHost('reorder'));
    expect(findViolations(reordered.publications, expected, reordered.opened, turnMs).length).toBeGreaterThan(0);

    const restamped = await runTurn(scenario, scenario.requests, mutatingHost('restamp'));
    expect(findViolations(restamped.publications, expected, restamped.opened, turnMs).length).toBeGreaterThan(0);
  });

  it('ENG-REACT-02: a host wrapper that reverses seat order inside a batch is flagged on every generated batch; the unwrapped host passes', async () => {
    let flagged = 0;
    await fc.assert(
      fc.asyncProperty(pairBatchArb, async (scenario) => {
        const turnMs = turnMsOf(scenario);
        const clean = await runTurn(scenario, scenario.requests, unwrapped);
        const expected = expectedPublications(scenario.requests, clean.seats, clean.opened, turnMs);
        expect(findViolations(clean.publications, expected, clean.opened, turnMs)).toEqual([]);

        const reordered = await runTurn(scenario, scenario.requests, mutatingHost('reorder'));
        const problems = findViolations(reordered.publications, expected, reordered.opened, turnMs);
        expect(problems.length).toBeGreaterThan(0);
        flagged += 1;
      }),
      { numRuns: NUM_RUNS, seed: SEED_CONTROL_REORDER },
    );
    expect(flagged).toBeGreaterThanOrEqual(NUM_RUNS);
  });

  it('ENG-REACT-03: a host wrapper that restamps a partial-window gesture with its delivery instant is flagged on every generated case; the unwrapped host passes', async () => {
    let flagged = 0;
    await fc.assert(
      fc.asyncProperty(partialBatchArb, async (scenario) => {
        const turnMs = turnMsOf(scenario);
        const clean = await runTurn(scenario, scenario.requests, unwrapped);
        const expected = expectedPublications(scenario.requests, clean.seats, clean.opened, turnMs);
        expect(findViolations(clean.publications, expected, clean.opened, turnMs)).toEqual([]);

        const restamped = await runTurn(scenario, scenario.requests, mutatingHost('restamp'));
        const problems = findViolations(restamped.publications, expected, restamped.opened, turnMs);
        expect(problems.length).toBeGreaterThan(0);
        flagged += 1;
      }),
      { numRuns: NUM_RUNS, seed: SEED_CONTROL_RESTAMP },
    );
    expect(flagged).toBeGreaterThanOrEqual(NUM_RUNS);
  });
});
