// Setup and intro (02-rules-engine task 7.1). Covers ENG-SET-06..09, ENG-INTRO-01..04, ENG-LIFE-01,
// ENG-LIFE-02, ENG-SVC-03, ENG-NARR-03, ENG-NARR-04 (the intro notice texts), ENG-MOCK-06, and the
// intro line of ENG-TRANS-01. Offline: a fake clock, a recording host, and seeded mulberry32 only.
// The expected texts are literals taken from build/03 section 4, build/06 section 5, and ENG-INTRO-02;
// no test builds its expected text with the narration functions under test.

import { describe, expect, it } from 'vitest';
import type {
  BrainFactory,
  BrainIdentity,
  TableInfo,
} from '../../src/server/agents/contract.js';
import { neutralPersonaSource } from '../../src/server/agents/mock-brain.js';
import { Game } from '../../src/server/game.js';
import { createQuestionHistory } from '../../src/server/questions.js';
import type { GameServices } from '../../src/server/services.js';
import type { Transcript } from '../../src/server/transcript.js';
import {
  DEFAULT_CONFIG,
  type GameConfig,
  type SnapshotSeat,
  type TableSnapshot,
} from '../../src/shared/protocol.js';
import { mulberry32 } from '../../src/shared/random.js';
import { createFakeClock } from '../helpers/fake-clock.js';
import {
  DEFAULT_START_MS,
  allowAllModerator,
  createGame,
  fallbackBrainFactory,
  type GameDriver,
} from '../helpers/game-driver.js';
import { createRecordingHost } from '../helpers/recording-host.js';
import { holdUntilDayTwo, humanSeatRecordsOf, recordingBrains } from '../helpers/engine-fixtures.js';

// ---------------------------------------------------------------------------
// Literal expectations (build/03 section 4, build/06 section 5, ENG-INTRO-01 to 03)
// ---------------------------------------------------------------------------

/** Mode 'ai', 6 players, 2 AI, Guardian and Examiner dealt. */
const INTRO_AI_WITH_ROLES =
  'Welcome to the table. 6 players sit down, and every one of them swears they are human. 2 of them are lying: AI in disguise. Among the humans there is a Guardian and an Examiner. Find the AI before they equal or outnumber the humans.';

/** Mode 'ai', 6 players, 2 AI, no Guardian and no Examiner dealt. */
const INTRO_AI_NO_ROLES =
  'Welcome to the table. 6 players sit down, and every one of them swears they are human. 2 of them are lying: AI in disguise. Find the AI before they equal or outnumber the humans.';

/** Mode 'humans', 12 players, 3 humans, Guardian and Examiner dealt among the AI. */
const INTRO_HUMANS_WITH_ROLES =
  'Welcome to the table. 12 players sit down, and every one of them swears they are an AI. 3 of them are lying: humans in disguise. Among the AI there is a Guardian and an Examiner. Find the humans before they equal or outnumber the AI.';

/** Mode 'humans', 5 players, 1 human: the single-liar wording and "the human". */
const INTRO_HUMANS_ONE_LIAR =
  'Welcome to the table. 5 players sit down, and every one of them swears they are an AI. One of them is lying: a human in disguise. Among the AI there is a Guardian and an Examiner. Find the human before they equal or outnumber the AI.';

const AI_LABEL = {
  hunter: 'a Human',
  guardian: 'a Human Guardian',
  examiner: 'a Human Examiner',
} as const;

const AI_NOTICE_TWO = (codename: string, label: string): string =>
  `You are ${codename}, ${label}. Every human is on your side. 2 AI at this table are pretending to be human.`;

const HUMANS_OPENING = (codename: string): string =>
  `You are ${codename}, a Human Infiltrator. Pretend to be an AI: every machine at this table is hunting for you.`;

const MASTERMIND_YOU = 'You are the Mastermind: during a blackout only your Erase counts.';
const MASTERMIND_THEM_TWO = 'One of them is the Mastermind: during a blackout they make the call and you suggest.';
const MASTERMIND_THEM_ONE = 'They are the Mastermind: during a blackout they make the call and you suggest.';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** The seats of a driver's Game, in seat order. */
function seatsOf(driver: GameDriver): SnapshotSeat[] {
  return driver.game.snapshot().seats;
}

/** The seat number of the lowest-seated Infiltrator, read from the seats (an oracle, not the Game). */
function lowestInfiltrator(seats: readonly SnapshotSeat[]): number {
  return Math.min(...seats.filter((seat) => seat.role === 'infiltrator').map((seat) => seat.seat));
}

/** The single intro notice a human received. Fails the test when it did not receive exactly one. */
function onlyNotice(driver: GameDriver, memberId: string): { t: 'notice'; text: string; level: string } {
  const notices = driver.host.messagesTo(memberId, 'notice');
  expect(notices).toHaveLength(1);
  const [notice] = notices;
  if (notice === undefined || notice.t !== 'notice') {
    throw new Error(`no notice reached ${memberId}`);
  }
  return notice;
}

/** True when `text` contains `codename` as a whole word (ENG-INTRO-03 name check). */
function namesCodename(text: string, codename: string): boolean {
  return new RegExp(`(?<![\\p{L}\\p{N}_])${codename}(?![\\p{L}\\p{N}_])`, 'u').test(text);
}

/** The Transcript of a Game. It is private, so the test reads it by bracket access. */
function transcriptOf(game: Game): Transcript {
  const log = (game as unknown as { transcript: Transcript | null }).transcript;
  if (log === null) {
    throw new Error('no transcript before setup');
  }
  return log;
}

/** Calls the private blackout number helper (ENG-LIFE-02) by bracket access. */
function blackoutNumberOf(game: Game): number {
  return (game as unknown as { blackoutNumber(): number }).blackoutNumber();
}

/** The phase-slot names of the run loop. */
type Slot =
  | 'statusVote'
  | 'discussion'
  | 'accusations'
  | 'trial'
  | 'finalVote'
  | 'dayResultNoTrial'
  | 'blackout'
  | 'lightsOn'
  | 'over';

type SlotBody = () => Promise<void>;

/** Replaces some phase slots of a Game by bracket access, so a test can see the routing. */
function patchSlots(game: Game, bodies: Partial<Record<Slot, SlotBody>>): void {
  const target = game as unknown as Record<Slot, SlotBody>;
  for (const [name, body] of Object.entries(bodies) as [Slot, SlotBody][]) {
    target[name] = body;
  }
}

/** A body that never settles. The loop parks on it, and `abort()` is what ends the Game. */
function neverSettles(): Promise<void> {
  return new Promise<void>(() => undefined);
}

/** The private ice breaker deadline (ENG-INTRO-04). Read by bracket access. */
function icebreakerDeadlineOf(game: Game): number | null {
  return (game as unknown as { icebreakerDeadlineAt: number | null }).icebreakerDeadlineAt;
}

/** A Game with a question provider that records each prefetch. The driver has no `questions` option. */
function buildWithPrefetch(options: { audience: boolean; icebreaker: boolean; pauseScale?: number }): {
  game: Game;
  clock: ReturnType<typeof createFakeClock>;
  prefetched: string[];
} {
  const clock = createFakeClock(DEFAULT_START_MS);
  const prefetched: string[] = [];
  const humans = ['h0', 'h1', 'h2', 'h3'];
  const host = createRecordingHost({
    members: humans,
    connected: options.audience ? humans : [],
  });
  const services: GameServices = {
    clock,
    rng: mulberry32(9),
    pauseScale: options.pauseScale,
    brainFactory: fallbackBrainFactory(),
    moderator: allowAllModerator(),
    personas: neutralPersonaSource,
    history: createQuestionHistory(),
    questions: {
      request: () => Promise.resolve(null),
      prefetch: (side) => {
        prefetched.push(side);
      },
    },
  };
  const game = new Game({
    roomCode: 'TEST',
    config: { ...DEFAULT_CONFIG, infiltratorSide: 'ai', humanCount: 4, aiCount: 2, icebreaker: options.icebreaker },
    humanIds: humans,
    host,
    services,
  });
  return { game, clock, prefetched };
}

// ---------------------------------------------------------------------------
// ENG-SET-08: one brain per AI seat
// ---------------------------------------------------------------------------

describe('ENG-SET-08: brainFactory is called once per AI seat, in seat order', () => {
  it('calls the factory once per AI seat after run() starts, and not before', async () => {
    const brains = recordingBrains();
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 3, brain: brains.factory });
    expect(brains.calls).toHaveLength(0);

    const outcome = driver.run();
    expect(brains.calls).toHaveLength(2);
    expect(brains.calls.map((call) => call.identity.seat)).toEqual(driver.aiSeats);

    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('passes identity = {seat, codename, role, persona} and the table literal', async () => {
    const brains = recordingBrains();
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 3, brain: brains.factory });
    const outcome = driver.run();

    const seats = seatsOf(driver);
    const first = brains.calls[0];
    if (first === undefined) {
      throw new Error('no brain was built');
    }
    const aiSeat = seats.find((seat) => seat.seat === first.identity.seat);
    expect(aiSeat?.isAI).toBe(true);
    expect(first.identity.codename).toBe(aiSeat?.codename);
    expect(first.identity.role).toBe('infiltrator');
    expect(Object.keys(first.identity).sort()).toEqual(['codename', 'persona', 'role', 'seat']);
    expect(first.identity.persona).toEqual(neutralPersonaSource.create(2, () => 0)[0]);

    expect(first.table).toEqual({
      playerCount: 6,
      aiCount: 2,
      humanCount: 4,
      infiltratorSide: 'ai',
      hasGuardian: true,
      hasExaminer: true,
    });
    expect(first.config.aiCount).toBe(2);
    expect(first.model).toBeNull();

    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('contrast: with the Guardian and Examiner disabled, the table reports neither role', async () => {
    const brains = recordingBrains();
    const driver = createGame({
      mode: 'ai',
      humans: 4,
      ais: 2,
      seed: 3,
      brain: brains.factory,
      config: { enableGuardian: false, enableExaminer: false },
    });
    const outcome = driver.run();
    expect(brains.calls[0]?.table).toEqual({
      playerCount: 6,
      aiCount: 2,
      humanCount: 4,
      infiltratorSide: 'ai',
      hasGuardian: false,
      hasExaminer: false,
    });
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('mode humans: one call per AI seat, and no AI identity is an Infiltrator', async () => {
    const brains = recordingBrains();
    const driver = createGame({ mode: 'humans', humans: 3, ais: 9, seed: 3, brain: brains.factory });
    const outcome = driver.run();
    expect(brains.calls).toHaveLength(9);
    expect(brains.calls.every((call) => call.table.infiltratorSide === 'humans')).toBe(true);
    expect(brains.calls.every((call) => call.identity.role !== 'infiltrator')).toBe(true);
    expect(brains.calls.map((call) => call.identity.seat)).toEqual(driver.aiSeats);
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });
});

// ---------------------------------------------------------------------------
// ENG-SET-07: aiModels picks
// ---------------------------------------------------------------------------

describe('ENG-SET-07: aiModels picks go to the AI seats', () => {
  it('one distinct pick is not shuffled: the first AI seat gets it and the next gets null', async () => {
    const brains = recordingBrains();
    const driver = createGame({
      mode: 'ai',
      humans: 4,
      ais: 2,
      seed: 3,
      brain: brains.factory,
      config: { aiModels: ['model-a'] },
    });
    const outcome = driver.run();
    expect(brains.calls.map((call) => call.model)).toEqual(['model-a', null]);
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('two copies of one pick are still one distinct pick and keep their order', async () => {
    const brains = recordingBrains();
    const driver = createGame({
      mode: 'ai',
      humans: 4,
      ais: 2,
      seed: 3,
      brain: brains.factory,
      config: { aiModels: ['model-a', 'model-a'] },
    });
    const outcome = driver.run();
    expect(brains.calls.map((call) => call.model)).toEqual(['model-a', 'model-a']);
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('no pick gives null to every AI seat (mock mode)', async () => {
    const brains = recordingBrains();
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 3, brain: brains.factory });
    const outcome = driver.run();
    expect(brains.calls.map((call) => call.model)).toEqual([null, null]);
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('two distinct picks are dealt across the AI seats, in both orders over several seeds', async () => {
    const orders = new Set<string>();
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const brains = recordingBrains();
      const driver = createGame({
        mode: 'ai',
        humans: 4,
        ais: 2,
        seed,
        brain: brains.factory,
        config: { aiModels: ['model-a', 'model-b'] },
      });
      const outcome = driver.run();
      const models = brains.calls.map((call) => call.model);
      expect([...models].sort()).toEqual(['model-a', 'model-b']);
      orders.add(models.join(','));
      driver.game.abort();
      await expect(outcome).resolves.toEqual({ kind: 'aborted' });
    }
    expect([...orders].sort()).toEqual(['model-a,model-b', 'model-b,model-a']);
  });

  it('the same seed gives the same assignment', async () => {
    const assign = async (seed: number): Promise<(string | null)[]> => {
      const brains = recordingBrains();
      const driver = createGame({
        mode: 'ai',
        humans: 4,
        ais: 2,
        seed,
        brain: brains.factory,
        config: { aiModels: ['model-a', 'model-b'] },
      });
      const outcome = driver.run();
      const models = brains.calls.map((call) => call.model);
      driver.game.abort();
      await expect(outcome).resolves.toEqual({ kind: 'aborted' });
      return models;
    };
    expect(await assign(5)).toEqual(await assign(5));
  });
});

// ---------------------------------------------------------------------------
// ENG-SET-06: the Mastermind
// ---------------------------------------------------------------------------

describe('ENG-SET-06: the lowest-seated Infiltrator is the Mastermind from the first table', () => {
  it('snapshot() shows the lowest-seated Infiltrator on a freshly built Game', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const aiMode = createGame({ mode: 'ai', humans: 4, ais: 2, seed });
      expect(aiMode.game.snapshot().mastermindSeat).toBe(lowestInfiltrator(seatsOf(aiMode)));

      const humansMode = createGame({ mode: 'humans', humans: 3, ais: 9, seed });
      expect(humansMode.game.snapshot().mastermindSeat).toBe(lowestInfiltrator(seatsOf(humansMode)));
    }
  });

  it('contrast: the Mastermind seat is an Infiltrator seat, and in mode ai it is an AI seat', () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 2 });
    const mastermind = seatsOf(driver).find((seat) => seat.seat === driver.game.snapshot().mastermindSeat);
    expect(mastermind?.role).toBe('infiltrator');
    expect(mastermind?.isAI).toBe(true);
  });

  it('the first state push shows the Mastermind to its own human and to nobody else', () => {
    const driver = createGame({ mode: 'humans', humans: 3, ais: 9, seed: 3 });
    driver.game.push();
    const mastermindSeat = lowestInfiltrator(seatsOf(driver));
    for (const seat of humanSeatRecordsOf(driver.game)) {
      const humanId = seat.humanId ?? '';
      const last = driver.host.messagesTo(humanId, 'state').at(-1);
      if (last === undefined || last.t !== 'state') {
        throw new Error(`no state reached ${humanId}`);
      }
      expect(last.priv.isMastermind).toBe(seat.seat === mastermindSeat);
      expect(last.priv.partnerCount).toBe(2);
      expect(last.priv.blackoutMastermindSeat).toBeNull();
    }
  });

  it('a Hunter or a seatless member learns nothing about the Mastermind from its private state', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 3, extraMembers: ['spectator'] });
    const outcome = driver.run();
    await driver.clock.advance(10_000);
    for (const memberId of ['h0', 'h1', 'h2', 'h3', 'spectator']) {
      const last = driver.host.messagesTo(memberId, 'state').at(-1);
      if (last === undefined || last.t !== 'state') {
        throw new Error(`no state reached ${memberId}`);
      }
      expect(last.priv.isMastermind).toBe(false);
      expect(last.priv.blackoutMastermindSeat).toBeNull();
      expect(last.priv.partnerCount).toBe(0);
    }
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('the public state never names the Mastermind in any state push', () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 3 });
    driver.game.push();
    for (const memberId of ['h0', 'h1', 'h2', 'h3']) {
      const last = driver.host.messagesTo(memberId, 'state').at(-1);
      if (last === undefined || last.t !== 'state') {
        throw new Error(`no state reached ${memberId}`);
      }
      expect(JSON.stringify(last.pub)).not.toMatch(/mastermind/i);
    }
  });

  it('an Infiltrator sees only its own Mastermind flag during the intro (the projection rule)', () => {
    const driver = createGame({ mode: 'humans', humans: 3, ais: 9, seed: 3 });
    driver.game.push();
    const mastermindSeat = lowestInfiltrator(seatsOf(driver));
    const partnerSeat = humanSeatRecordsOf(driver.game).find((seat) => seat.seat !== mastermindSeat);
    const partnerState = driver.host.messagesTo(partnerSeat?.humanId ?? '', 'state').at(-1);
    if (partnerState === undefined || partnerState.t !== 'state') {
      throw new Error('no state reached the partner');
    }
    expect(partnerState.priv.isMastermind).toBe(false);
    expect(partnerState.priv.blackoutPartners).toEqual([]);
    expect(partnerState.priv.partnerCount).toBe(2);
  });

  it('control: the Mastermind leak check flags a private state that claims the Mastermind', () => {
    const leaks = (priv: { isMastermind: boolean; blackoutMastermindSeat: number | null }): boolean =>
      priv.isMastermind || priv.blackoutMastermindSeat !== null;
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 3 });
    driver.game.push();
    const hunter = driver.host.messagesTo('h0', 'state').at(-1);
    if (hunter === undefined || hunter.t !== 'state') {
      throw new Error('no state reached h0');
    }
    expect(leaks(hunter.priv)).toBe(false);
    expect(leaks({ ...hunter.priv, isMastermind: true })).toBe(true);
    expect(leaks({ ...hunter.priv, blackoutMastermindSeat: 4 })).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// ENG-SET-09: one public presentation for every seat
// ---------------------------------------------------------------------------

describe('ENG-SET-09: every member gets the same public state', () => {
  it('after the intro push, every member sees the same pub, and it reports the intro phase', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 4, extraMembers: ['spectator'] });
    const outcome = driver.run();
    const pubs = ['h0', 'h1', 'h2', 'h3', 'spectator'].map((memberId) => {
      const last = driver.host.messagesTo(memberId, 'state').at(-1);
      if (last === undefined || last.t !== 'state') {
        throw new Error(`no state reached ${memberId}`);
      }
      return last.pub;
    });
    for (const pub of pubs) {
      expect(pub).toEqual(pubs[0]);
    }
    expect(pubs[0]?.phase).toBe('intro');
    expect(pubs[0]?.phaseEndsAt).toBe(DEFAULT_START_MS + 10_000);
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });
});

// ---------------------------------------------------------------------------
// ENG-INTRO-01: the intro narration
// ---------------------------------------------------------------------------

describe('ENG-INTRO-01: the Narrator welcome goes to everyone, with the literal text', () => {
  it('mode ai with the Guardian and Examiner dealt: every member, seatless included, gets it once', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1, extraMembers: ['spectator'] });
    const outcome = driver.run();
    for (const memberId of ['h0', 'h1', 'h2', 'h3', 'spectator']) {
      expect(driver.host.messagesTo(memberId, 'narration')).toEqual([
        { t: 'narration', text: INTRO_AI_WITH_ROLES, kind: 'info' },
      ]);
    }
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('contrast: with the Guardian and Examiner disabled, the clause is left out', async () => {
    const driver = createGame({
      mode: 'ai',
      humans: 4,
      ais: 2,
      seed: 1,
      config: { enableGuardian: false, enableExaminer: false },
    });
    const outcome = driver.run();
    expect(driver.host.messagesTo('h0', 'narration')).toEqual([
      { t: 'narration', text: INTRO_AI_NO_ROLES, kind: 'info' },
    ]);
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('mode humans with three humans: the plural wording and "the humans"', async () => {
    const driver = createGame({ mode: 'humans', humans: 3, ais: 9, seed: 1 });
    const outcome = driver.run();
    expect(driver.host.messagesTo('h0', 'narration')).toEqual([
      { t: 'narration', text: INTRO_HUMANS_WITH_ROLES, kind: 'info' },
    ]);
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('contrast: mode humans with one human uses the single-liar wording and "the human"', async () => {
    const driver = createGame({ mode: 'humans', humans: 1, ais: 4, seed: 1 });
    const outcome = driver.run();
    expect(driver.host.messagesTo('h0', 'narration')).toEqual([
      { t: 'narration', text: INTRO_HUMANS_ONE_LIAR, kind: 'info' },
    ]);
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });
});

// ---------------------------------------------------------------------------
// ENG-INTRO-02 and ENG-INTRO-03: the private role notices
// ---------------------------------------------------------------------------

describe('ENG-INTRO-02: mode ai role notices, one per human, worded by role', () => {
  it('each human gets its own role label, and a Guardian or Examiner gets its own wording', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    const outcome = driver.run();
    const roles = humanSeatRecordsOf(driver.game).map((seat) => seat.role);
    expect([...roles].sort()).toEqual(['examiner', 'guardian', 'hunter', 'hunter']);
    for (const seat of humanSeatRecordsOf(driver.game)) {
      const role = seat.role as keyof typeof AI_LABEL;
      expect(onlyNotice(driver, seat.humanId ?? '')).toEqual({
        t: 'notice',
        text: AI_NOTICE_TWO(seat.codename, AI_LABEL[role]),
        level: 'info',
      });
    }
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('contrast: with one AI the count is singular', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 1, seed: 1 });
    const outcome = driver.run();
    for (const seat of humanSeatRecordsOf(driver.game)) {
      const role = seat.role as keyof typeof AI_LABEL;
      expect(onlyNotice(driver, seat.humanId ?? '').text).toBe(
        `You are ${seat.codename}, ${AI_LABEL[role]}. Every human is on your side. One AI at this table is pretending to be human.`,
      );
    }
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });
});

describe('ENG-INTRO-02 and ENG-INTRO-03: mode humans role notices', () => {
  it('three human Infiltrators: the Mastermind is told so, the others learn one partner is the Mastermind', async () => {
    const driver = createGame({ mode: 'humans', humans: 3, ais: 9, seed: 3 });
    const outcome = driver.run();
    const mastermindSeat = lowestInfiltrator(seatsOf(driver));
    for (const seat of humanSeatRecordsOf(driver.game)) {
      const isMastermind = seat.seat === mastermindSeat;
      const mastermindPart = isMastermind ? MASTERMIND_YOU : MASTERMIND_THEM_TWO;
      expect(onlyNotice(driver, seat.humanId ?? '')).toEqual({
        t: 'notice',
        text: `${HUMANS_OPENING(seat.codename)} You have 2 partners at this table. You will see who during a blackout. ${mastermindPart}`,
        level: 'info',
      });
    }
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('two human Infiltrators: one partner, and "They are" for the non-Mastermind', async () => {
    const driver = createGame({ mode: 'humans', humans: 2, ais: 4, seed: 3 });
    const outcome = driver.run();
    const mastermindSeat = lowestInfiltrator(seatsOf(driver));
    for (const seat of humanSeatRecordsOf(driver.game)) {
      const mastermindPart = seat.seat === mastermindSeat ? MASTERMIND_YOU : MASTERMIND_THEM_ONE;
      expect(onlyNotice(driver, seat.humanId ?? '').text).toBe(
        `${HUMANS_OPENING(seat.codename)} You have 1 partner at this table. You will see who during a blackout. ${mastermindPart}`,
      );
    }
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('a lone human Infiltrator gets only the alone sentence', async () => {
    const driver = createGame({ mode: 'humans', humans: 1, ais: 4, seed: 3 });
    const outcome = driver.run();
    const [only] = humanSeatRecordsOf(driver.game);
    expect(onlyNotice(driver, only?.humanId ?? '')).toEqual({
      t: 'notice',
      text: `${HUMANS_OPENING(only?.codename ?? '')} You are the only human here, so the choice in every blackout is yours.`,
      level: 'info',
    });
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('contrast: a human with a partner is not given the alone sentence', async () => {
    const driver = createGame({ mode: 'humans', humans: 2, ais: 4, seed: 3 });
    const outcome = driver.run();
    for (const seat of humanSeatRecordsOf(driver.game)) {
      expect(onlyNotice(driver, seat.humanId ?? '').text).not.toContain('the only human here');
    }
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });
});

// ---------------------------------------------------------------------------
// ENG-INTRO-03: nothing in an intro message names another seat
// ---------------------------------------------------------------------------

describe('ENG-INTRO-03: no intro message names another seat role, kind, or codename', () => {
  it('mode ai: no human notice names another seat, and no notice names Infiltrators or the Mastermind', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    const outcome = driver.run();
    const everyone = seatsOf(driver);
    for (const seat of humanSeatRecordsOf(driver.game)) {
      const text = onlyNotice(driver, seat.humanId ?? '').text;
      for (const other of everyone) {
        if (other.seat !== seat.seat) {
          expect(namesCodename(text, other.codename)).toBe(false);
        }
      }
      expect(text).not.toMatch(/Mastermind|Infiltrator|partner/);
    }
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('mode humans: no human notice names another seat, and the narration names no codename', async () => {
    const driver = createGame({ mode: 'humans', humans: 3, ais: 9, seed: 3 });
    const outcome = driver.run();
    const everyone = seatsOf(driver);
    for (const seat of humanSeatRecordsOf(driver.game)) {
      const text = onlyNotice(driver, seat.humanId ?? '').text;
      for (const other of everyone) {
        if (other.seat !== seat.seat) {
          expect(namesCodename(text, other.codename)).toBe(false);
        }
      }
    }
    for (const memberId of ['h0', 'h1', 'h2']) {
      for (const message of driver.host.messagesTo(memberId, 'narration')) {
        for (const seat of everyone) {
          expect(namesCodename(message.text, seat.codename)).toBe(false);
        }
      }
    }
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('control: the name check flags a notice that names a partner', () => {
    const leaky = `${HUMANS_OPENING('Ash')} You have 1 partner at this table. Birch is the Mastermind.`;
    expect(namesCodename(leaky, 'Birch')).toBe(true);
    expect(namesCodename(leaky, 'Ash')).toBe(true);
    expect(namesCodename(`${HUMANS_OPENING('Ash')} You are the only human here, so the choice in every blackout is yours.`, 'Birch')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// ENG-NARR-03 and ENG-TRANS-01: one announce, and the log
// ---------------------------------------------------------------------------

describe('ENG-NARR-03: the announce function logs only logged templates', () => {
  it('the intro is logged once, as the intro line, and never as a Narrator line', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    const outcome = driver.run();
    const log = transcriptOf(driver.game);
    for (const seat of seatsOf(driver)) {
      expect(log.renderFor(seat.seat)).toBe(INTRO_AI_WITH_ROLES);
    }
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('a logged announcement adds a Narrator line; an unlogged one adds nothing', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1, extraMembers: ['spectator'] });
    const outcome = driver.run();
    const game = driver.game as unknown as { announce(line: { text: string; kind: 'blackout'; logged: boolean }): void };
    const log = transcriptOf(driver.game);

    game.announce({ text: 'The lights die. Blackout 2 begins.', kind: 'blackout', logged: false });
    expect(log.renderFor(0)).toBe(INTRO_AI_WITH_ROLES);

    game.announce({ text: 'The lights die. Blackout 2 begins.', kind: 'blackout', logged: true });
    expect(log.renderFor(0)).toBe(`${INTRO_AI_WITH_ROLES}\nNarrator: The lights die. Blackout 2 begins.`);

    expect(driver.host.messagesTo('spectator', 'narration').at(-1)).toEqual({
      t: 'narration',
      text: 'The lights die. Blackout 2 begins.',
      kind: 'blackout',
    });
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('the intro notices are private, and no notice reaches the public log', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    const outcome = driver.run();
    expect(driver.host.publicLog.some((entry) => (entry.message as { t: string }).t === 'notice')).toBe(false);
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });
});

// ---------------------------------------------------------------------------
// ENG-LIFE-01, ENG-LIFE-02, ENG-SVC-03: phase order, timing, and numbering
// ---------------------------------------------------------------------------

describe('ENG-LIFE-01 and ENG-SVC-03: the intro holds for the scaled INTRO_MS', () => {
  it('scale 1 with status reports on: intro holds until 10,000 ms, then Day 1 opens the discussion, because Day 1 never holds the vote', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1, config: { statusReports: true } });
    const outcome = driver.run();
    expect(driver.game.phase).toBe('intro');
    expect(driver.game.snapshot().phaseEndsAt).toBe(DEFAULT_START_MS + 10_000);

    await driver.clock.advance(9_999);
    expect(driver.game.phase).toBe('intro');

    await driver.clock.advance(1);
    expect(driver.game.phase).toBe('day_discussion');
    expect(driver.game.snapshot().dayNumber).toBe(1);
    expect(driver.game.snapshot().statusVote).toBeNull();
    expect(driver.game.snapshot().statusReportsRemaining).toBe(2);

    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('scale 1 with status reports on: the Day 2 vote window is 15,000 ms, min(15,000, voteSeconds * 1000) at the default voteSeconds of 30', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1, config: { statusReports: true } });
    // Day 1 and its blackout are 1,000 ms holds, so the Day 2 vote opens at 10,000 + 5 × 1,000 = 15,000 ms.
    holdUntilDayTwo(driver);
    const outcome = driver.run();
    await driver.clock.advance(15_000);
    expect(driver.game.phase).toBe('day_status_vote');
    expect(driver.game.snapshot().dayNumber).toBe(2);
    const VOTE_OPENS_AT = 15_000;
    const DEFAULT_VOTE_SECONDS = 30;
    const WINDOW_MS = Math.min(15_000, DEFAULT_VOTE_SECONDS * 1000);
    expect(driver.game.snapshot().phaseEndsAt).toBe(DEFAULT_START_MS + VOTE_OPENS_AT + WINDOW_MS);

    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('scale 1 with the default settings: status reports are off, so the intro hands straight to the Day 1 discussion', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    const outcome = driver.run();
    expect(driver.game.snapshot().config.statusReports).toBe(false);
    await driver.clock.advance(9_999);
    expect(driver.game.phase).toBe('intro');

    await driver.clock.advance(1);
    expect(driver.game.phase).toBe('day_discussion');
    expect(driver.game.snapshot().dayNumber).toBe(1);
    // No vote was ever opened: no record, and the whole allowance is untouched.
    expect(driver.game.snapshot().statusVote).toBeNull();
    expect(driver.game.snapshot().statusReportsRemaining).toBe(2);

    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('ENG-LIFE-01 and ENG-SVC-03: voteSeconds 10 gives a 10,000 ms status vote window, so the Day 2 deadline is start + 25,000 ms', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1, config: { voteSeconds: 10, statusReports: true } });
    holdUntilDayTwo(driver);
    const outcome = driver.run();
    await driver.clock.advance(15_000);
    expect(driver.game.phase).toBe('day_status_vote');
    // statusVoteStartedAt (start + 15,000, after the held Day 1) + min(15,000, 10 * 1000) = start + 25,000.
    expect(driver.game.snapshot().phaseEndsAt).toBe(DEFAULT_START_MS + 15_000 + 10_000);

    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('pauseScale 0.01: the intro holds 100 ms', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1, pauseScale: 0.01 });
    const outcome = driver.run();
    expect(driver.game.snapshot().phaseEndsAt).toBe(DEFAULT_START_MS + 100);

    await driver.clock.advance(99);
    expect(driver.game.phase).toBe('intro');

    await driver.clock.advance(1);
    expect(driver.game.phase).toBe('day_discussion');

    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('the status vote window waits on its window-end timer and sends nothing more while it waits', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1, config: { statusReports: true } });
    holdUntilDayTwo(driver);
    const outcome = driver.run();
    await driver.clock.advance(15_000);
    expect(driver.game.phase).toBe('day_status_vote');
    const sent = driver.host.publicLog.length;
    // The Day 2 status vote opened at 15,000 ms (Day 1 and its blackout are held) and its window ends 15,000 ms
    // later. The pending timers are the window-end wait and any per-AI call deadline timers. A call deadline sits
    // before the window end, so the earliest pending due time must be the window end. The exact timer count is not
    // asserted: it depends on whether the fallback AI calls settle within the clock's microtask turns.
    const windowEnd = DEFAULT_START_MS + 15_000 + 15_000;
    expect(driver.clock.nextDueAt()).toBe(windowEnd);

    // Wait up to one millisecond before the window end. At the window end the vote closes and its
    // result hold starts, which is the vote's own behavior and is not part of this wait.
    await driver.clock.advance(14_999);
    expect(driver.game.phase).toBe('day_status_vote');
    expect(driver.clock.nextDueAt()).toBe(windowEnd);
    expect(driver.host.publicLog.length).toBe(sent);

    driver.game.abort();
    expect(driver.clock.pendingCount()).toBe(0);
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('a placeholder slot parks: no timer is left, and no state is sent while it waits (discussion placeholder)', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    const outcome = driver.run();
    // Day 1 never holds the status vote (and status reports are off by default), so the intro (10,000 ms) hands
    // straight to the discussion. Discussion is no longer a parked placeholder (task 8.1): its first real turn opens
    // at 10,000 ms and runs its full turnSeconds (30 s).
    await driver.clock.advance(10_000);
    expect(driver.game.phase).toBe('day_discussion');
    const turnOpenedAt = driver.clock.now();
    expect(driver.game.snapshot().turn?.endsAt).toBe(turnOpenedAt + 30_000);
    // The only timer left is the turn's own clock, due at its absolute end.
    expect(driver.clock.pendingCount()).toBe(1);
    expect(driver.clock.nextDueAt()).toBe(turnOpenedAt + 30_000);

    const sent = driver.host.publicLog.length;
    await driver.clock.advance(29_000);
    expect(driver.game.phase).toBe('day_discussion');
    // While the turn runs, no state or reveal is sent to anyone.
    expect(driver.host.publicLog.length).toBe(sent);

    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
    expect(driver.clock.pendingCount()).toBe(0);
    // Task 8.1 replaced the discussion placeholder and updated the expectations above under the
    // placeholder-slot rule. The cleanup check after abort stays in place.
  });

  it('contrast: abort during the intro ends the wait, leaves no timer, and sends nothing more', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    const outcome = driver.run();
    await driver.clock.advance(5_000);
    const sent = driver.host.publicLog.length;

    driver.game.abort();
    expect(driver.clock.pendingCount()).toBe(0);
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });

    await driver.clock.advance(20_000);
    expect(driver.host.publicLog.length).toBe(sent);
  });
});

describe('ENG-LIFE-02: day-first and blackout-first numbering', () => {
  it('blackout-first: the blackout slot runs at 10,000 ms with dayNumber 0 and blackout number 1', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1, config: { startWithDay: false } });
    const outcome = driver.run();
    await driver.clock.advance(10_000);
    expect(driver.game.phase).toBe('blackout');
    expect(driver.game.snapshot().dayNumber).toBe(0);
    expect(blackoutNumberOf(driver.game)).toBe(1);

    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('day-first with status reports on: Day 1 opens with the discussion, the first blackout is Blackout 2, and the first status vote is Day 2', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1, config: { statusReports: true } });
    const game = driver.game;
    const calls: string[] = [];
    let blackouts = 0;
    const day = (name: Slot): SlotBody => async () => {
      calls.push(`${name}:${game.snapshot().dayNumber}`);
    };
    patchSlots(game, {
      statusVote: day('statusVote'),
      discussion: day('discussion'),
      accusations: day('accusations'),
      dayResultNoTrial: day('dayResultNoTrial'),
      lightsOn: day('lightsOn'),
      blackout: async () => {
        blackouts += 1;
        calls.push(`blackout:${blackoutNumberOf(game)}`);
        if (blackouts === 2) {
          game.abort();
          await neverSettles();
        }
      },
    });
    const outcome = driver.run();
    await driver.clock.advance(10_000);
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
    expect(calls).toEqual([
      'discussion:1',
      'accusations:1',
      'dayResultNoTrial:1',
      'blackout:2',
      'lightsOn:1',
      'statusVote:2',
      'discussion:2',
      'accusations:2',
      'dayResultNoTrial:2',
      'blackout:3',
    ]);
  });

  it('blackout-first: blackout 1 at dayNumber 0, then lights on, then day 1 with no status vote, then blackout 2, and the vote on Day 2', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1, config: { startWithDay: false, statusReports: true } });
    const game = driver.game;
    const calls: string[] = [];
    let blackouts = 0;
    const day = (name: Slot): SlotBody => async () => {
      calls.push(`${name}:${game.snapshot().dayNumber}`);
    };
    patchSlots(game, {
      blackout: async () => {
        blackouts += 1;
        const number = blackoutNumberOf(game);
        calls.push(`blackout:${blackouts}:${game.snapshot().dayNumber}:${number}`);
        if (blackouts === 3) {
          game.abort();
          await neverSettles();
        }
      },
      lightsOn: day('lightsOn'),
      statusVote: day('statusVote'),
      discussion: day('discussion'),
      accusations: day('accusations'),
      dayResultNoTrial: day('dayResultNoTrial'),
    });
    const outcome = driver.run();
    await driver.clock.advance(10_000);
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
    expect(calls).toEqual([
      'blackout:1:0:1',
      'lightsOn:0',
      'discussion:1',
      'accusations:1',
      'dayResultNoTrial:1',
      'blackout:2:1:2',
      'lightsOn:1',
      'statusVote:2',
      'discussion:2',
      'accusations:2',
      'dayResultNoTrial:2',
      'blackout:3:2:3',
    ]);
  });

  it('contrast: with the setting on but no report left, the status vote is skipped', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1, config: { statusReports: true } });
    const game = driver.game;
    (game as unknown as { table: TableSnapshot }).table.statusReportsRemaining = 0;
    const calls: string[] = [];
    const day = (name: Slot): SlotBody => async () => {
      calls.push(name);
    };
    patchSlots(game, {
      statusVote: async () => {
        calls.push('statusVote');
        await neverSettles();
      },
      discussion: day('discussion'),
      accusations: day('accusations'),
      dayResultNoTrial: day('dayResultNoTrial'),
      lightsOn: day('lightsOn'),
      blackout: async () => {
        calls.push('blackout');
        // Day 1 never holds the vote, so the check that matters is the Day 2 morning: abort at the second blackout.
        if (calls.filter((call) => call === 'blackout').length === 2) {
          game.abort();
          await neverSettles();
        }
      },
    });
    const outcome = driver.run();
    await driver.clock.advance(10_000);
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
    expect(calls).toEqual([
      'discussion',
      'accusations',
      'dayResultNoTrial',
      'blackout',
      'lightsOn',
      'discussion',
      'accusations',
      'dayResultNoTrial',
      'blackout',
    ]);
  });

  it('contrast: with the default settings the status vote slot is never entered, though a report remains', async () => {
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 1 });
    const game = driver.game;
    expect(game.snapshot().statusReportsRemaining).toBe(2);
    const calls: string[] = [];
    const day = (name: Slot): SlotBody => async () => {
      calls.push(`${name}:${game.snapshot().dayNumber}`);
    };
    patchSlots(game, {
      statusVote: async () => {
        calls.push('statusVote');
        await neverSettles();
      },
      discussion: day('discussion'),
      accusations: day('accusations'),
      dayResultNoTrial: day('dayResultNoTrial'),
      lightsOn: day('lightsOn'),
      blackout: async () => {
        calls.push('blackout');
        // Run through the Day 2 morning, the first one that could hold a vote with the setting on.
        if (calls.filter((call) => call === 'blackout').length === 2) {
          game.abort();
          await neverSettles();
        }
      },
    });
    const outcome = driver.run();
    await driver.clock.advance(10_000);
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
    expect(calls).toEqual([
      'discussion:1',
      'accusations:1',
      'dayResultNoTrial:1',
      'blackout',
      'lightsOn:1',
      'discussion:2',
      'accusations:2',
      'dayResultNoTrial:2',
      'blackout',
    ]);
  });
});

// ---------------------------------------------------------------------------
// ENG-INTRO-04: ice breaker deadline and prefetch
// ---------------------------------------------------------------------------

describe('ENG-INTRO-04: the ice breaker deadline and the intro prefetch', () => {
  it('icebreaker on with an Audience: deadline = start + 40,000 ms, and prefetch is called once for the mode', () => {
    const { game, prefetched } = buildWithPrefetch({ audience: true, icebreaker: true });
    const outcome = game.run();
    expect(icebreakerDeadlineOf(game)).toBe(DEFAULT_START_MS + 40_000);
    expect(prefetched).toEqual(['ai']);
    game.abort();
    return expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('pauseScale 0.5: the ice breaker deadline is start + 20,000 ms', () => {
    const { game } = buildWithPrefetch({ audience: true, icebreaker: true, pauseScale: 0.5 });
    const outcome = game.run();
    expect(icebreakerDeadlineOf(game)).toBe(DEFAULT_START_MS + 20_000);
    game.abort();
    return expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('no Audience: the deadline is still set, but no prefetch starts and the clocks keep running', async () => {
    const { game, clock, prefetched } = buildWithPrefetch({ audience: false, icebreaker: true });
    const outcome = game.run();
    expect(icebreakerDeadlineOf(game)).toBe(DEFAULT_START_MS + 40_000);
    expect(prefetched).toEqual([]);
    await clock.advance(10_000);
    expect(game.phase).toBe('day_discussion');
    game.abort();
    return expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });

  it('icebreaker off: no deadline and no prefetch, even with an Audience', () => {
    const { game, prefetched } = buildWithPrefetch({ audience: true, icebreaker: false });
    const outcome = game.run();
    expect(icebreakerDeadlineOf(game)).toBeNull();
    expect(prefetched).toEqual([]);
    game.abort();
    return expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });
});

// ---------------------------------------------------------------------------
// ENG-MOCK-06: the default PersonaSource
// ---------------------------------------------------------------------------

describe('ENG-MOCK-06: the default personas are neutral and carry no kind', () => {
  it('each AI seat receives the neutral persona for its index, and the persona has no kind field', async () => {
    const brains = recordingBrains();
    const driver = createGame({ mode: 'ai', humans: 4, ais: 2, seed: 2, brain: brains.factory });
    const outcome = driver.run();
    const neutral = neutralPersonaSource.create(2, () => 0);
    expect(brains.calls[0]?.identity.persona).toEqual(neutral[0]);
    expect(brains.calls[1]?.identity.persona).toEqual(neutral[1]);
    expect(JSON.stringify(brains.calls.map((call) => call.identity.persona))).not.toMatch(/infiltrator|hunter|kind|role/i);
    driver.game.abort();
    await expect(outcome).resolves.toEqual({ kind: 'aborted' });
  });
});
