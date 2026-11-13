// Game core (02-rules-engine task 6.1): constructor validation, state snapshot, broadcast and
// private pushes, failing hosts, and independent Games. Covers ENG-SVC-05..08, ENG-LIFE-08,
// ENG-LIFE-12, ENG-PRIV-01, ENG-PRIV-02. Offline, fake clock, recording host, no Math.random.

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, type GameConfig, type TableSnapshot } from '../../src/shared/protocol.js';
import { mulberry32 } from '../../src/shared/random.js';
import { Game } from '../../src/server/game.js';
import { projectPrivateState, projectPublicState } from '../../src/server/projection.js';
import type { GameHost, GameServices } from '../../src/server/services.js';
import { createFakeClock, type FakeClock } from '../helpers/fake-clock.js';
import { createRecordingHost, type RecordingHost } from '../helpers/recording-host.js';
import { requireLastState, validConfig } from '../helpers/engine-fixtures.js';
import { leakingHost } from '../helpers/engine-controls.js';

// Spy on the two projections. The wrapper keeps the real behaviour and counts calls.
vi.mock('../../src/server/projection.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/server/projection.js')>();
  return {
    ...actual,
    projectPublicState: vi.fn(actual.projectPublicState),
    projectPrivateState: vi.fn(actual.projectPrivateState),
  };
});

const START_MS = 1_700_000_000_000;
const HUMANS = ['human-ada', 'human-bo', 'human-cy', 'human-di'] as const;
const SPECTATOR = 'spectator-eve';
const ALL_MEMBERS = [...HUMANS, SPECTATOR];

/** Services whose brain, moderator, persona and question parts must not run in task 6.1. */
function services(clock: FakeClock, seed: number): GameServices {
  return {
    clock,
    rng: mulberry32(seed),
    brainFactory: () => {
      throw new Error('no brain is used in task 6.1');
    },
    moderator: {
      screen: () => {
        throw new Error('no moderator is used in task 6.1');
      },
    },
    personas: {
      create: () => {
        throw new Error('no persona is used in task 6.1');
      },
    },
    history: {
      recent: () => [],
      record: () => {},
    },
  };
}

interface Harness {
  game: Game;
  clock: FakeClock;
  host: RecordingHost;
}

/** One Game over a recording host. `throwOn` lists members whose send throws. */
function makeGame(
  options: {
    config?: GameConfig;
    humanIds?: readonly string[];
    members?: readonly string[];
    throwOn?: readonly string[];
    seed?: number;
    roomCode?: string;
  } = {},
): Harness {
  const clock = createFakeClock(START_MS);
  const host = createRecordingHost({
    members: options.members ?? ALL_MEMBERS,
    throwOn: options.throwOn ?? [],
  });
  const game = new Game({
    roomCode: options.roomCode ?? 'WXYZ',
    config: options.config ?? validConfig(),
    humanIds: options.humanIds ?? HUMANS,
    host,
    services: services(clock, options.seed ?? 7),
  });
  return { game, clock, host };
}

/** The seat that holds `humanId` in a snapshot, or null when no seat holds it. */
function findSeatOfHuman(snap: TableSnapshot, humanId: string): number | null {
  return snap.seats.find((seat) => seat.humanId === humanId)?.seat ?? null;
}

/**
 * Privacy check for state messages (ENG-PRIV-01, ENG-LIFE-08). A member with a seat must see
 * `yourSeat` equal to its own seat. A seatless member must see `yourSeat: null`. Returns one text
 * line per violation, so a caller can assert both an empty list and a non-empty one.
 */
function privateViolations(host: RecordingHost, snap: TableSnapshot): string[] {
  const violations: string[] = [];
  for (const memberId of ALL_MEMBERS) {
    for (const message of host.messagesTo(memberId, 'state')) {
      const expected = findSeatOfHuman(snap, memberId);
      if (message.priv.yourSeat !== expected) {
        violations.push(
          `${memberId} was sent yourSeat ${String(message.priv.yourSeat)}, expected ${String(expected)}`,
        );
      }
    }
  }
  return violations;
}

beforeEach(() => {
  vi.mocked(projectPublicState).mockClear();
  vi.mocked(projectPrivateState).mockClear();
});

describe('ENG-SVC-07 constructor validation', () => {
  it('accepts a valid table with four humans and two AI, and starts in intro', () => {
    const { game } = makeGame();
    expect(game.phase).toBe('intro');
    expect(game.snapshot().seats).toHaveLength(6);
  });

  it('rejects a table with no AI, with the validateTable message', () => {
    expect(() => makeGame({ config: validConfig({ aiCount: 0 }) })).toThrow(RangeError);
    expect(() => makeGame({ config: validConfig({ aiCount: 0 }) })).toThrow(
      'Add at least one AI player.',
    );
  });

  it('contrast: the same humans with one AI added construct fine', () => {
    expect(() => makeGame({ config: validConfig({ aiCount: 1 }) })).not.toThrow();
  });

  it('rejects a human id count that differs from humanCount, naming both counts', () => {
    const attempt = () => makeGame({ humanIds: HUMANS.slice(0, 3) });
    expect(attempt).toThrow(RangeError);
    expect(attempt).toThrow(/3/);
    expect(attempt).toThrow(/4/);
  });

  it('contrast: the matching count of human ids constructs fine', () => {
    expect(() => makeGame({ humanIds: HUMANS })).not.toThrow();
  });

  it('rejects a repeated human id', () => {
    expect(() => makeGame({ humanIds: ['human-ada', 'human-ada', 'human-cy', 'human-di'] })).toThrow(
      'Each human id must appear once.',
    );
  });

  it('contrast: four distinct human ids construct fine', () => {
    expect(() => makeGame({ humanIds: ['human-ada', 'human-bo', 'human-cy', 'human-di'] })).not.toThrow();
  });
});

describe('ENG-SVC-07 no timer after a failed construction', () => {
  /** A clock that counts each after() call, so a test can see whether the constructor set a timer. */
  function countingClock(): { clock: FakeClock; afterCalls: () => number } {
    const clock = createFakeClock(START_MS);
    let calls = 0;
    return {
      clock: {
        ...clock,
        after: (ms: number, fn: () => void) => {
          calls += 1;
          return clock.after(ms, fn);
        },
      },
      afterCalls: () => calls,
    };
  }

  it('starts no timer when the table is invalid', () => {
    const raw = createFakeClock(START_MS);
    const counted = countingClock();
    const host = createRecordingHost({ members: ALL_MEMBERS });
    expect(() =>
      new Game({
        roomCode: 'WXYZ',
        config: validConfig({ aiCount: 0 }),
        humanIds: HUMANS,
        host,
        services: services(counted.clock, 7),
      }),
    ).toThrow(RangeError);
    expect(counted.afterCalls()).toBe(0);
    expect(raw.pendingCount()).toBe(0);
  });

  it('control: the counting clock does record a timer when one is set', () => {
    const counted = countingClock();
    counted.clock.after(1000, () => {});
    expect(counted.afterCalls()).toBe(1);
    expect(counted.clock.pendingCount()).toBe(1);
  });
});

describe('ENG-PRIV-02 snapshot isolation', () => {
  it('a mutated copy does not change a later snapshot', () => {
    const { game } = makeGame();
    const first = game.snapshot();
    const expected = structuredClone(first);

    first.seats[0] = { ...first.seats[0], codename: 'Mutated' } as TableSnapshot['seats'][number];
    first.seats.pop();
    first.config.humanCount = 99;
    first.vote.hands.push({ seat: 0, voters: [1] });
    first.phase = 'game_over';

    expect(game.snapshot()).toEqual(expected);
    expect(game.snapshot().seats[0]?.codename).not.toBe('Mutated');
    expect(game.snapshot().phase).toBe('intro');
  });

  it('contrast: two snapshots share no seat or config object', () => {
    const { game } = makeGame();
    const first = game.snapshot();
    const second = game.snapshot();
    expect(second).toEqual(first);
    expect(second.seats).not.toBe(first.seats);
    expect(second.seats[0]).not.toBe(first.seats[0]);
    expect(second.config).not.toBe(first.config);
  });

  it('control: a shallow copy shares its seats array with the original, which a deep copy never does', () => {
    const { game } = makeGame();
    const original = game.snapshot();
    const shallow = { ...original };
    expect(shallow.seats).toBe(original.seats);
    expect(game.snapshot().seats).not.toBe(original.seats);
  });
});

describe('ENG-LIFE-08 one projection per broadcast', () => {
  it('push builds the public projection once and sends one state to each member', () => {
    const { game, host } = makeGame();
    game.push();

    expect(vi.mocked(projectPublicState)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(projectPrivateState)).toHaveBeenCalledTimes(ALL_MEMBERS.length);
    for (const memberId of ALL_MEMBERS) {
      expect(host.messagesTo(memberId, 'state')).toHaveLength(1);
    }
    host.assertNoSchemaErrors();
  });

  it('every member receives the same pub object for one push', () => {
    const { game, host } = makeGame();
    game.push();
    const first = requireLastState(host, HUMANS[0]);
    for (const memberId of ALL_MEMBERS) {
      expect(requireLastState(host, memberId).pub).toEqual(first.pub);
    }
  });

  it('push starts no timer', () => {
    const { game, clock } = makeGame();
    game.push();
    expect(clock.pendingCount()).toBe(0);
  });

  it('control: the spy records a direct projection call, so a zero count would be seen', () => {
    const snap = makeGame().game.snapshot();
    projectPublicState(snap, START_MS);
    expect(vi.mocked(projectPublicState)).toHaveBeenCalledTimes(1);
  });
});

describe('ENG-LIFE-08 seatless members', () => {
  it('a seatless member receives the empty private state', () => {
    const { game, host } = makeGame();
    game.push();
    expect(requireLastState(host, SPECTATOR).priv).toEqual({
      yourSeat: null,
      role: null,
      partnerCount: 0,
      blackoutPartners: [],
      examinations: [],
      submitted: false,
      sentText: null,
      yourAccusations: [],
      yourVote: null,
      statusVoteRaised: false,
      blackoutTarget: null,
      isMastermind: false,
      blackoutMastermindSeat: null,
      blackoutSignals: [],
      challengeRaised: false,
      challengeChoice: null,
      canAct: false,
    });
  });

  it('contrast: a seated human receives its own seat and a role', () => {
    const { game, host } = makeGame();
    game.push();
    const priv = requireLastState(host, HUMANS[0]).priv;
    expect(priv.yourSeat).toBe(findSeatOfHuman(game.snapshot(), HUMANS[0]));
    expect(priv.role).not.toBeNull();
  });

  it('control: a broadcast that leaks one member priv to another is detected', () => {
    const clock = createFakeClock(START_MS);
    const inner = createRecordingHost({ members: ALL_MEMBERS });
    const game = new Game({
      roomCode: 'WXYZ',
      config: validConfig(),
      humanIds: HUMANS,
      host: leakingHost(inner, HUMANS[0], HUMANS[1]),
      services: services(clock, 7),
    });
    game.push();
    expect(privateViolations(inner, game.snapshot())).not.toEqual([]);
  });

  it('a clean broadcast has no private violations', () => {
    const { game, host } = makeGame();
    game.push();
    expect(privateViolations(host, game.snapshot())).toEqual([]);
  });
});

describe('ENG-LIFE-12 pushStateTo', () => {
  it('equals the broadcast state a connected member with the same seat received', () => {
    const { game, host } = makeGame();
    game.push();
    const broadcast = requireLastState(host, HUMANS[0]);
    game.pushStateTo(HUMANS[0]);
    expect(requireLastState(host, HUMANS[0])).toEqual(broadcast);
  });

  it('contrast: another seat receives different yourSeat but the same pub', () => {
    const { game, host } = makeGame();
    game.pushStateTo(HUMANS[0]);
    game.pushStateTo(HUMANS[1]);
    const a = requireLastState(host, HUMANS[0]);
    const b = requireLastState(host, HUMANS[1]);
    expect(a.priv.yourSeat).not.toBe(b.priv.yourSeat);
    expect(a.pub).toEqual(b.pub);
  });

  it('control: a later clock reading makes the message differ from the earlier broadcast', () => {
    const { game, host, clock } = makeGame();
    game.push();
    const broadcast = requireLastState(host, HUMANS[0]);
    clock.setNowWithoutTimers(START_MS + 1000);
    game.pushStateTo(HUMANS[0]);
    expect(requireLastState(host, HUMANS[0])).not.toEqual(broadcast);
    expect(requireLastState(host, HUMANS[0]).pub.serverNow).toBe(START_MS + 1000);
  });

  it('pushStateTo to a seatless member sends the empty private state', () => {
    const { game, host } = makeGame();
    game.pushStateTo(SPECTATOR);
    expect(requireLastState(host, SPECTATOR).priv.yourSeat).toBeNull();
    expect(requireLastState(host, SPECTATOR).priv.role).toBeNull();
  });
});

describe('ENG-LIFE-08 private-only change', () => {
  it('pushStateTo reaches only its member and adds no state to any other inbox', () => {
    const { game, host } = makeGame();
    const before = new Map(ALL_MEMBERS.map((id) => [id, host.messagesTo(id, 'state').length]));
    const logBefore = host.publicLog.length;

    game.pushStateTo(HUMANS[2]);

    for (const memberId of ALL_MEMBERS) {
      const expected = memberId === HUMANS[2] ? 1 : 0;
      expect(host.messagesTo(memberId, 'state').length - (before.get(memberId) ?? 0)).toBe(expected);
    }
    const newPublic = host.publicLog.slice(logBefore);
    expect(newPublic).toHaveLength(1);
    expect(newPublic.every((entry) => entry.memberId === HUMANS[2])).toBe(true);
  });

  it('contrast: a broadcast push reaches every member', () => {
    const { game, host } = makeGame();
    game.push();
    expect(host.publicLog.filter((entry) => entry.message.t === 'state')).toHaveLength(ALL_MEMBERS.length);
  });
});

describe('ENG-SVC-05 a throwing GameHost.send', () => {
  it('does not stop push from reaching the other members, and push does not throw', () => {
    const { game, host } = makeGame({ throwOn: [HUMANS[1]] });
    expect(() => game.push()).not.toThrow();
    expect(host.messagesTo(HUMANS[1], 'state')).toHaveLength(0);
    for (const memberId of [HUMANS[0], HUMANS[2], HUMANS[3], SPECTATOR]) {
      expect(host.messagesTo(memberId, 'state')).toHaveLength(1);
    }
    host.assertNoSchemaErrors();
  });

  it('keeps the Game working: snapshot, later pushes and pushStateTo still run', () => {
    const { game, host } = makeGame({ throwOn: [HUMANS[1]] });
    game.push();
    expect(() => game.pushStateTo(HUMANS[1])).not.toThrow();
    expect(game.phase).toBe('intro');
    expect(game.snapshot().seats).toHaveLength(6);
    game.push();
    expect(host.messagesTo(HUMANS[0], 'state')).toHaveLength(2);
  });

  it('contrast: without a throwing member, the same member receives the push', () => {
    const { game, host } = makeGame();
    game.push();
    expect(host.messagesTo(HUMANS[1], 'state')).toHaveLength(1);
  });
});

describe('ENG-SVC-08 independent Games', () => {
  it('two Games share no state: a snapshot change, pushes and timers stay separate', () => {
    const first = makeGame({ seed: 11 });
    const second = makeGame({
      humanIds: ['human-eli', 'human-fay', 'human-gus', 'human-hal'],
      members: ['human-eli', 'human-fay', 'human-gus', 'human-hal'],
      seed: 22,
    });

    const copy = first.game.snapshot();
    copy.seats[0] = { ...copy.seats[0], codename: 'Changed' } as TableSnapshot['seats'][number];
    expect(second.game.snapshot().seats[0]?.codename).not.toBe('Changed');

    first.game.push();
    expect(second.host.publicLog).toHaveLength(0);
    expect(first.clock.pendingCount()).toBe(0);
    expect(second.clock.pendingCount()).toBe(0);
    expect(first.host.publicLog.length).toBe(ALL_MEMBERS.length);
  });

  it('contrast: the same seed and the same ids give the same seating', () => {
    const one = makeGame({ seed: 5 });
    const two = makeGame({ seed: 5 });
    expect(two.game.snapshot().seats).toEqual(one.game.snapshot().seats);
  });
});

describe('ENG-SVC-06 stubs in task 6.1', () => {
  it('handle ignores every message and sends nothing', () => {
    const { game, host } = makeGame();
    game.handle(HUMANS[0], { t: 'ping' });
    game.handle(HUMANS[0], { t: 'start' });
    expect(host.inbox(HUMANS[0])).toHaveLength(0);
    expect(game.phase).toBe('intro');
  });

  it('contrast: a host push after handle still sends, so the stub did not break sends', () => {
    const { game, host } = makeGame();
    game.handle(HUMANS[0], { t: 'ping' });
    game.push();
    expect(host.messagesTo(HUMANS[0], 'state')).toHaveLength(1);
  });

  it('after abort, push and pushStateTo send nothing (ENG-LIFE-04)', () => {
    const { game, host, clock } = makeGame();
    expect(() => game.abort()).not.toThrow();
    game.push();
    game.pushStateTo(HUMANS[0]);
    expect(host.messagesTo(HUMANS[0], 'state')).toHaveLength(0);
    expect(host.messagesTo(HUMANS[1], 'state')).toHaveLength(0);
    expect(clock.pendingCount()).toBe(0);
  });

  it('contrast: without abort, push and pushStateTo still send (ENG-LIFE-04)', () => {
    const { game, host } = makeGame();
    game.push();
    game.pushStateTo(HUMANS[0]);
    expect(host.messagesTo(HUMANS[0], 'state')).toHaveLength(2);
    expect(host.messagesTo(HUMANS[1], 'state')).toHaveLength(1);
  });

  it('run() stays pending through the intro, returns the same promise on every call, and resolves aborted on abort', async () => {
    const clock = createFakeClock(START_MS);
    const game = new Game({
      roomCode: 'WXYZ',
      config: validConfig(),
      humanIds: HUMANS,
      host: createRecordingHost({ members: ALL_MEMBERS }),
      services: {
        ...services(clock, 7),
        personas: {
          create: (count) =>
            Array.from({ length: count }, () => ({
              vibe: 'neutral',
              style: 'plain',
              typing: {
                lowercase: 0,
                capitalizes: 0,
                shorthand: 0,
                typos: 0,
                dropsWords: 0,
                dropsLastDot: 0,
                stopsEarly: 0,
                silence: 0,
                cutOff: 0,
              },
            })),
        },
        // The intro never calls a Brain, so the factory only has to return a value.
        brainFactory: () => ({}) as never,
      },
    });
    const outcome = game.run();
    let settled = false;
    void outcome.then(() => {
      settled = true;
    });

    await clock.advance(9_999);
    expect(settled).toBe(false);
    expect(game.phase).toBe('intro');

    await clock.advance(1);
    expect(game.phase).toBe('day_status_vote');
    expect(settled).toBe(false);
    expect(game.run()).toBe(outcome);

    game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });
});
