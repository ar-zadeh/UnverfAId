// Game handle (02-rules-engine task 6.3): seat mapping by public player id, owned and unowned types,
// the phase gate, eliminated-seat rejection with its one warn notice, finished games, and the
// Audience helpers. Covers ENG-LIFE-07, ENG-LIFE-09, ENG-LIFE-10, ENG-MOD-05, ENG-AI-06, ENG-SVC-06.
// Offline, fake clock, recording host, no Math.random. Owners are replaced by spies through bracket
// access (`game['onSay']`), which TypeScript allows for private members.
//
// Every accepted case has a contrasting case. The privacy control calls a fan-out owner directly, as a
// missing gate would, and the blackout_signal detector must find the signal.

import { describe, expect, it } from 'vitest';
import type { GameConfig, Phase, TableSnapshot } from '../../src/shared/protocol.js';
import { mulberry32 } from '../../src/shared/random.js';
import { Game } from '../../src/server/game.js';
import type { GameServices } from '../../src/server/services.js';
import type { RoutedClientMessage } from '../../src/server/validation.js';
import { createFakeClock, type FakeClock } from '../helpers/fake-clock.js';
import { createRecordingHost, type RecordingHost } from '../helpers/recording-host.js';
import { seatOfHuman, validConfig } from '../helpers/engine-fixtures.js';

const START_MS = 1_700_000_000_000;
const HUMANS = ['human-ada', 'human-bo', 'human-cy', 'human-di'] as const;
const SPECTATOR = 'spectator-eve';
const ALL_MEMBERS = [...HUMANS, SPECTATOR];

/** The literal wording of the ENG-LIFE-10 warn notice, as the `notice` message the Game sends. */
const SPEAKING_TURN_NOTICE = {
  t: 'notice',
  text: 'You can only send during your speaking turn.',
  level: 'warn',
} as const;

type OwnedType = 'say' | 'accuse' | 'vote' | 'status_vote' | 'blackout' | 'gesture' | 'challenge' | 'grant';

const OWNED_TYPES: readonly OwnedType[] = [
  'say',
  'accuse',
  'vote',
  'status_vote',
  'blackout',
  'gesture',
  'challenge',
  'grant',
];

/** The owner stub each owned type routes to. */
const OWNER_OF: Readonly<Record<OwnedType, string>> = {
  say: 'onSay',
  accuse: 'onAccuse',
  vote: 'onVote',
  status_vote: 'onStatusVote',
  blackout: 'onBlackout',
  gesture: 'onGesture',
  challenge: 'onChallenge',
  grant: 'onGrant',
};

/** A phase in which each owned type is valid. */
const PHASE_OF: Readonly<Record<OwnedType, Phase>> = {
  say: 'day_discussion',
  accuse: 'day_accuse',
  vote: 'day_vote',
  status_vote: 'day_status_vote',
  blackout: 'blackout',
  gesture: 'day_discussion',
  challenge: 'day_discussion',
  grant: 'day_discussion',
};

/** One valid message of each owned type. Targets name other seats, so self-checks never apply. */
const SAMPLE: Readonly<Record<OwnedType, RoutedClientMessage>> = {
  say: { t: 'say', text: 'hello table' },
  accuse: { t: 'accuse', targetSeat: 1, accused: true },
  vote: { t: 'vote', targetSeat: 1 },
  status_vote: { t: 'status_vote', raised: true },
  blackout: { t: 'blackout', targetSeat: 1 },
  gesture: { t: 'gesture', kind: 'thumbs_up' },
  challenge: { t: 'challenge', raised: true },
  grant: { t: 'grant', seat: 1 },
};

/** Finishers that end the Game's live work: abort, and game over through its own entry point. */
const FINISHERS: readonly [string, (game: Game) => void][] = [
  ['abort', (game) => game.abort()],
  ['game_over', (game) => game['enterGameOver']()],
];

/** One call the owner spies recorded. */
interface OwnerCall {
  owner: string;
  seat: number;
  t: string;
}

interface Harness {
  game: Game;
  clock: FakeClock;
  host: RecordingHost;
}

/** Services whose brain, moderator, persona, and history parts must not run in task 6.3. */
function services(clock: FakeClock): GameServices {
  return {
    clock,
    rng: mulberry32(7),
    brainFactory: () => {
      throw new Error('no brain is used in task 6.3');
    },
    moderator: {
      screen: () => {
        throw new Error('no moderator is used in task 6.3');
      },
    },
    personas: {
      create: () => {
        throw new Error('no persona is used in task 6.3');
      },
    },
    history: {
      recent: () => [],
      record: () => {},
    },
  };
}

/**
 * One Game over a recording host. `members` lists the host members (seated or not), `connected` the
 * ones connected at start (default: all). The default table is mode 'ai' with four humans and two AI.
 */
function makeGame(
  options: {
    config?: GameConfig;
    humanIds?: readonly string[];
    members?: readonly string[];
    connected?: readonly string[];
  } = {},
): Harness {
  const clock = createFakeClock(START_MS);
  const host = createRecordingHost({
    members: options.members ?? ALL_MEMBERS,
    ...(options.connected !== undefined ? { connected: options.connected } : {}),
  });
  const game = new Game({
    roomCode: 'WXYZ',
    config: options.config ?? validConfig(),
    humanIds: options.humanIds ?? HUMANS,
    host,
    services: services(clock),
  });
  return { game, clock, host };
}

/**
 * Replaces every owner stub with a spy that records the call. The spy keeps only the owner name, the
 * seat, and the type of the message.
 */
function spyOwners(game: Game): OwnerCall[] {
  const calls: OwnerCall[] = [];
  const spy =
    (owner: string) =>
    (seat: number, message: { t: string }): void => {
      calls.push({ owner, seat, t: message.t });
    };
  game['onSay'] = spy('onSay');
  game['onAccuse'] = spy('onAccuse');
  game['onVote'] = spy('onVote');
  game['onStatusVote'] = spy('onStatusVote');
  game['onBlackout'] = spy('onBlackout');
  game['onGesture'] = spy('onGesture');
  game['onChallenge'] = spy('onChallenge');
  game['onGrant'] = spy('onGrant');
  return calls;
}

/** Marks a seat eliminated in the Game's own state record, the way a later task will. */
function eliminate(game: Game, seat: number): void {
  game['table'].seats[seat].alive = false;
}

/** Number of blackout_signal messages that any member of the host received. */
function allBlackoutSignals(host: RecordingHost): number {
  return host
    .members()
    .reduce((count, memberId) => count + host.messagesTo(memberId, 'blackout_signal').length, 0);
}

/** Number of messages that any member of the host received, of any type. */
function allMessages(host: RecordingHost): number {
  return host.members().reduce((count, memberId) => count + host.inbox(memberId).length, 0);
}

describe('ENG-LIFE-09 seatless members are ignored', () => {
  it.each(OWNED_TYPES)(
    'ENG-LIFE-09 a seatless member sending %s is ignored with no message and no state change',
    (type) => {
      const { game, host } = makeGame();
      const calls = spyOwners(game);
      game.push();
      const before = game.snapshot();
      const sentBefore = allMessages(host);

      game.handle(SPECTATOR, SAMPLE[type]);
      game.handle('stranger-zed', SAMPLE[type]);

      expect(calls).toEqual([]);
      expect(allMessages(host) - sentBefore).toBe(0);
      expect(game.snapshot()).toEqual(before);
    },
  );

  it('contrast ENG-LIFE-09: a seated human sending say reaches onSay with its seat', () => {
    const { game, host } = makeGame();
    const calls = spyOwners(game);
    game['enterPhase']('day_discussion');
    game.handle(HUMANS[0], SAMPLE.say);
    expect(calls).toEqual([{ owner: 'onSay', seat: seatOfHuman(game, HUMANS[0]), t: 'say' }]);
    expect(allMessages(host)).toBe(0);
  });

  it('ENG-MOD-05 a codename or a seat number does not identify a seat', () => {
    const { game, host } = makeGame();
    const calls = spyOwners(game);
    game['enterPhase']('day_discussion');
    const codename = game.snapshot().seats[seatOfHuman(game, HUMANS[0])].codename;

    game.handle(codename, SAMPLE.say);
    game.handle('0', SAMPLE.say);
    game.handle(String(seatOfHuman(game, HUMANS[0])), SAMPLE.say);

    expect(calls).toEqual([]);
    expect(allMessages(host)).toBe(0);
  });

  it('contrast ENG-MOD-05: the public player id of the same seat reaches its owner', () => {
    const { game } = makeGame();
    const calls = spyOwners(game);
    game['enterPhase']('day_discussion');
    game.handle(HUMANS[0], SAMPLE.say);
    expect(calls).toHaveLength(1);
  });
});

describe('ENG-LIFE-09 types the Game does not own are ignored', () => {
  const UNOWNED: readonly RoutedClientMessage[] = [
    { t: 'ping' },
    { t: 'start' },
    { t: 'again' },
    { t: 'end_game' },
    { t: 'config', config: {} },
    { t: 'create', name: 'Ada' },
    { t: 'join', roomCode: 'WXYZ', name: 'Ada' },
  ];

  it('ENG-LIFE-09 every unowned type from a seated human is ignored with no owner call and no message', () => {
    const { game, host } = makeGame();
    const calls = spyOwners(game);
    game['enterPhase']('day_discussion');
    game.push();
    const before = game.snapshot();
    const sentBefore = allMessages(host);

    for (const message of UNOWNED) {
      game.handle(HUMANS[0], message);
    }

    expect(calls).toEqual([]);
    expect(allMessages(host) - sentBefore).toBe(0);
    expect(game.snapshot()).toEqual(before);
  });

  it('contrast ENG-LIFE-09: an owned type from the same seat in the same phase reaches its owner', () => {
    const { game } = makeGame();
    const calls = spyOwners(game);
    game['enterPhase']('day_discussion');
    game.handle(HUMANS[0], SAMPLE.say);
    expect(calls).toHaveLength(1);
  });
});

describe('ENG-LIFE-09 invalid phase is ignored', () => {
  const COARSE_TYPES = OWNED_TYPES.filter((type) => type !== 'say');

  it.each(COARSE_TYPES)(
    'ENG-LIFE-09 %s in the intro phase is ignored; in its own phase it reaches its owner',
    (type) => {
      const { game, host } = makeGame();
      const calls = spyOwners(game);
      const seat = seatOfHuman(game, HUMANS[0]);

      game.handle(HUMANS[0], SAMPLE[type]);
      expect(game.phase).toBe('intro');
      expect(calls).toEqual([]);
      expect(allMessages(host)).toBe(0);

      game['enterPhase'](PHASE_OF[type]);
      game.handle(HUMANS[0], SAMPLE[type]);
      expect(calls).toEqual([{ owner: OWNER_OF[type], seat, t: type }]);
    },
  );

  it('ENG-LIFE-09 a vote in the discussion phase is ignored; the same vote in day_vote is routed', () => {
    const { game } = makeGame();
    const calls = spyOwners(game);
    game['enterPhase']('day_discussion');
    game.handle(HUMANS[0], SAMPLE.vote);
    expect(calls).toEqual([]);

    game['enterPhase']('day_vote');
    game.handle(HUMANS[0], SAMPLE.vote);
    expect(calls.map((call) => call.owner)).toEqual(['onVote']);
  });

  it('ENG-LIFE-09 a living seat accuse in day_vote is ignored by the coarse gate and never reaches onAccuse', () => {
    const { game, host } = makeGame();
    const calls = spyOwners(game);
    game['enterPhase']('day_vote');

    game.handle(HUMANS[0], SAMPLE.accuse);

    expect(calls).toEqual([]);
    expect(host.inbox(HUMANS[0])).toEqual([]);
  });

  it.each(['intro', 'day_vote', 'day_trial', 'day_discussion'] as const)(
    'ENG-TURN-04 a living seat say in %s reaches onSay and the owner decides the outcome',
    (phase) => {
      const { game, host } = makeGame();
      const calls = spyOwners(game);
      const seat = seatOfHuman(game, HUMANS[0]);
      game['enterPhase'](phase);

      game.handle(HUMANS[0], SAMPLE.say);

      expect(calls).toEqual([{ owner: 'onSay', seat, t: 'say' }]);
      expect(host.inbox(HUMANS[0])).toEqual([]);
    },
  );

  it('ENG-TURN-04 a living seat auto say in day_vote also reaches onSay with no notice', () => {
    const { game, host } = makeGame();
    const calls = spyOwners(game);
    game['enterPhase']('day_vote');

    game.handle(HUMANS[0], { t: 'say', text: 'a draft', auto: true });

    expect(calls.map((call) => call.owner)).toEqual(['onSay']);
    expect(host.inbox(HUMANS[0])).toEqual([]);
  });
});

describe('ENG-LIFE-09 routing of every owned type', () => {
  it.each(OWNED_TYPES)('ENG-LIFE-09 %s from a living seat routes to its owner once, with the seat', (type) => {
    const { game, host } = makeGame();
    const calls = spyOwners(game);
    game['enterPhase'](PHASE_OF[type]);
    const seat = seatOfHuman(game, HUMANS[1]);

    game.handle(HUMANS[1], SAMPLE[type]);

    expect(calls).toEqual([{ owner: OWNER_OF[type], seat, t: type }]);
    expect(allMessages(host)).toBe(0);
  });
});

describe('ENG-LIFE-10 eliminated explicit say', () => {
  it('ENG-LIFE-10 an eliminated seat gets exactly one private warn notice in an active game', () => {
    const { game, host } = makeGame();
    const calls = spyOwners(game);
    eliminate(game, seatOfHuman(game, HUMANS[0]));
    game['enterPhase']('day_discussion');

    game.handle(HUMANS[0], SAMPLE.say);

    expect(host.messagesTo(HUMANS[0])).toEqual([SPEAKING_TURN_NOTICE]);
    expect(calls).toEqual([]);
    expect(host.publicLog).toEqual([]);
    for (const memberId of ALL_MEMBERS.filter((id) => id !== HUMANS[0])) {
      expect(host.inbox(memberId)).toEqual([]);
    }
  });

  it('contrast ENG-LIFE-10: the same say from a living seat reaches onSay and sends no notice', () => {
    const { game, host } = makeGame();
    const calls = spyOwners(game);
    game['enterPhase']('day_discussion');

    game.handle(HUMANS[0], SAMPLE.say);

    expect(calls.map((call) => call.owner)).toEqual(['onSay']);
    expect(host.inbox(HUMANS[0])).toEqual([]);
  });

  it('ENG-LIFE-10 each explicit say from an eliminated seat gets one notice, and no other effect', () => {
    const { game, host } = makeGame();
    const calls = spyOwners(game);
    eliminate(game, seatOfHuman(game, HUMANS[0]));
    game['enterPhase']('day_discussion');

    game.handle(HUMANS[0], SAMPLE.say);
    game.handle(HUMANS[0], SAMPLE.say);

    expect(host.messagesTo(HUMANS[0])).toEqual([SPEAKING_TURN_NOTICE, SPEAKING_TURN_NOTICE]);
    expect(calls).toEqual([]);
  });

  it('ENG-LIFE-10 the notice also appears in another active phase, such as day_vote', () => {
    const { game, host } = makeGame();
    eliminate(game, seatOfHuman(game, HUMANS[0]));
    game['enterPhase']('day_vote');

    game.handle(HUMANS[0], SAMPLE.say);

    expect(host.messagesTo(HUMANS[0])).toEqual([SPEAKING_TURN_NOTICE]);
  });

  it('ENG-LIFE-10 an eliminated auto draft is silent: no notice and no owner call', () => {
    const { game, host } = makeGame();
    const calls = spyOwners(game);
    eliminate(game, seatOfHuman(game, HUMANS[0]));
    game['enterPhase']('day_discussion');

    game.handle(HUMANS[0], { t: 'say', text: 'a draft', auto: true });

    expect(host.inbox(HUMANS[0])).toEqual([]);
    expect(calls).toEqual([]);
  });

  it('contrast ENG-LIFE-10: a living auto draft reaches onSay and sends no notice', () => {
    const { game, host } = makeGame();
    const calls = spyOwners(game);
    game['enterPhase']('day_discussion');

    game.handle(HUMANS[0], { t: 'say', text: 'a draft', auto: true });

    expect(calls.map((call) => call.owner)).toEqual(['onSay']);
    expect(host.inbox(HUMANS[0])).toEqual([]);
  });
});

describe('ENG-LIFE-10 other eliminated actions produce nothing', () => {
  const OTHER: readonly OwnedType[] = ['accuse', 'vote', 'status_vote', 'gesture', 'blackout', 'challenge', 'grant'];

  it.each(OTHER)('ENG-LIFE-10 an eliminated seat sending %s has no owner call and no message', (type) => {
    const { game, host } = makeGame();
    const calls = spyOwners(game);
    eliminate(game, seatOfHuman(game, HUMANS[0]));
    game['enterPhase'](PHASE_OF[type]);

    game.handle(HUMANS[0], SAMPLE[type]);

    expect(calls).toEqual([]);
    expect(host.inbox(HUMANS[0])).toEqual([]);
  });

  it.each(OTHER)('contrast ENG-LIFE-10: the same %s from a living seat reaches its owner', (type) => {
    const { game } = makeGame();
    const calls = spyOwners(game);
    game['enterPhase'](PHASE_OF[type]);

    game.handle(HUMANS[0], SAMPLE[type]);

    expect(calls.map((call) => call.owner)).toEqual([OWNER_OF[type]]);
  });
});

describe('ENG-LIFE-10 blackout pick from an eliminated Infiltrator', () => {
  /**
   * Humans mode: the humans are the Infiltrators and the AI are the Hunters. Two humans and four AI
   * keep the table valid. The member list holds only the two human ids and one spectator, so the
   * detector walks `host.members()`.
   */
  const HUMAN_MODE_IDS = ['human-ada', 'human-bo'] as const;

  function humansModeGame(): { harness: Harness; infiltratorSeat: number; targetSeat: number } {
    const harness = makeGame({
      config: validConfig({ infiltratorSide: 'humans', humanCount: 2, aiCount: 4 }),
      humanIds: HUMAN_MODE_IDS,
      members: [...HUMAN_MODE_IDS, SPECTATOR],
    });
    const snap: TableSnapshot = harness.game.snapshot();
    const infiltrator = snap.seats.find((seat) => seat.humanId !== null && seat.role === 'infiltrator');
    if (infiltrator === undefined) {
      throw new Error('the humans-mode table has no human Infiltrator');
    }
    const targetSeat = (infiltrator.seat + 1) % snap.seats.length;
    return { harness, infiltratorSeat: infiltrator.seat, targetSeat };
  }

  it('ENG-LIFE-10 an eliminated Infiltrator pick reaches no owner and fans out no blackout_signal', () => {
    const { harness, infiltratorSeat, targetSeat } = humansModeGame();
    const { game, host } = harness;
    const calls = spyOwners(game);
    const humanId = game.snapshot().seats[infiltratorSeat].humanId;
    if (humanId === null) {
      throw new Error('the Infiltrator seat has no human');
    }
    eliminate(game, infiltratorSeat);
    game['enterPhase']('blackout');

    game.handle(humanId, { t: 'blackout', targetSeat });

    expect(calls).toEqual([]);
    expect(allBlackoutSignals(host)).toBe(0);
    expect(allMessages(host)).toBe(0);
  });

  it('contrast ENG-LIFE-10: a living Infiltrator pick reaches onBlackout', () => {
    const { harness, infiltratorSeat, targetSeat } = humansModeGame();
    const { game, host } = harness;
    const calls = spyOwners(game);
    const humanId = game.snapshot().seats[infiltratorSeat].humanId;
    if (humanId === null) {
      throw new Error('the Infiltrator seat has no human');
    }
    game['enterPhase']('blackout');

    game.handle(humanId, { t: 'blackout', targetSeat });

    expect(calls.map((call) => call.owner)).toEqual(['onBlackout']);
    expect(allBlackoutSignals(host)).toBe(0);
  });

  it('control ENG-LIFE-10: a fan-out owner without the gate is detected as blackout_signal to members', () => {
    const { harness, infiltratorSeat, targetSeat } = humansModeGame();
    const { game, host } = harness;
    // The naive owner a missing gate would reach: it sends blackout_signal to every member.
    game['onBlackout'] = (seat: number): void => {
      for (const memberId of host.members()) {
        game['deliver'](memberId, {
          t: 'blackout_signal',
          signal: { fromSeat: seat, targetSeat, at: START_MS },
        });
      }
    };
    eliminate(game, infiltratorSeat);
    game['enterPhase']('blackout');

    // Called directly, the way dispatch without the eliminated gate would call it.
    game['onBlackout'](infiltratorSeat, { t: 'blackout', targetSeat });

    expect(allBlackoutSignals(host)).toBe(host.members().length);
    host.assertNoSchemaErrors();
  });
});

describe('ENG-LIFE-09 ENG-LIFE-10 after abort or game over every call is silent', () => {
  it.each(FINISHERS)(
    'ENG-LIFE-09 after %s no owned message is routed and an eliminated say gets no notice',
    (_name, finish) => {
      const { game, host } = makeGame();
      const calls = spyOwners(game);
      const eliminatedId = HUMANS[0];
      eliminate(game, seatOfHuman(game, eliminatedId));
      game['enterPhase']('day_discussion');

      game.handle(eliminatedId, SAMPLE.say);
      expect(host.inbox(eliminatedId)).toEqual([SPEAKING_TURN_NOTICE]);

      finish(game);
      const sentBefore = allMessages(host);
      game.handle(eliminatedId, SAMPLE.say);
      game.handle(HUMANS[1], SAMPLE.say);
      game.handle(HUMANS[1], SAMPLE.vote);
      game.handle(HUMANS[1], SAMPLE.blackout);

      expect(allMessages(host) - sentBefore).toBe(0);
      expect(calls).toEqual([]);
    },
  );

  it.each(FINISHERS)('contrast ENG-LIFE-09: before %s the same living call reaches its owner', (_name) => {
    const { game } = makeGame();
    const calls = spyOwners(game);
    game['enterPhase']('day_discussion');

    game.handle(HUMANS[1], SAMPLE.say);

    expect(calls.map((call) => call.owner)).toEqual(['onSay']);
  });

  it('ENG-LIFE-09 after abort a seatless member and an unowned type are silent too', () => {
    const { game, host } = makeGame();
    game.abort();
    game.handle(SPECTATOR, SAMPLE.say);
    game.handle(HUMANS[0], { t: 'ping' });
    expect(allMessages(host)).toBe(0);
  });
});

describe('ENG-LIFE-07 Audience: hasAudience and canStartCall', () => {
  it('ENG-LIFE-07 a room with a connected seated human has an Audience', () => {
    const { game } = makeGame();
    expect(game['hasAudience']()).toBe(true);
  });

  it('ENG-LIFE-07 a connected seatless member alone is an Audience', () => {
    const { game } = makeGame({ connected: [SPECTATOR] });
    expect(game['hasAudience']()).toBe(true);
  });

  it('ENG-LIFE-07 no connected member means no Audience', () => {
    const { game } = makeGame({ connected: [] });
    expect(game['hasAudience']()).toBe(false);
  });

  it('ENG-LIFE-07 toggling connections turns the Audience off and on again', () => {
    const { game, host } = makeGame();
    for (const memberId of ALL_MEMBERS) {
      host.setConnected(memberId, false);
    }
    expect(game['hasAudience']()).toBe(false);

    host.setConnected(SPECTATOR, true);
    expect(game['hasAudience']()).toBe(true);

    host.setConnected(SPECTATOR, false);
    host.setConnected(HUMANS[2], true);
    expect(game['hasAudience']()).toBe(true);
  });

  it('ENG-LIFE-07 a member added while connected makes the room an Audience again', () => {
    const { game, host } = makeGame({ connected: [] });
    expect(game['hasAudience']()).toBe(false);
    host.addMember('late-fay', true);
    expect(game['hasAudience']()).toBe(true);
  });

  it('ENG-LIFE-07 the seats and the state record stay intact while there is no Audience', () => {
    const { game } = makeGame({ connected: [] });
    const before = game.snapshot();
    expect(game['canStartCall']()).toBe(false);
    expect(game.snapshot()).toEqual(before);
    expect(game.snapshot().seats).toHaveLength(6);
  });
});

describe('ENG-AI-06 canStartCall guards new Brain calls', () => {
  it('ENG-AI-06 canStartCall is true with an Audience and false with none', () => {
    const withAudience = makeGame();
    const withoutAudience = makeGame({ connected: [] });
    expect(withAudience.game['canStartCall']()).toBe(true);
    expect(withoutAudience.game['canStartCall']()).toBe(false);
  });

  it('ENG-AI-06 canStartCall resumes when an Audience returns', () => {
    const { game, host } = makeGame({ connected: [] });
    expect(game['canStartCall']()).toBe(false);
    host.setConnected(HUMANS[0], true);
    expect(game['canStartCall']()).toBe(true);
  });

  it.each(FINISHERS)('ENG-AI-06 canStartCall is false after %s even with an Audience', (_name, finish) => {
    const { game } = makeGame();
    expect(game['canStartCall']()).toBe(true);
    finish(game);
    expect(game['canStartCall']()).toBe(false);
  });
});
