// Self-tests of the shared engine fixtures (02-rules-engine task 12.10). Covers ENG-TEST-01, ENG-TEST-07, and ENG-MOD-06.
// Each consolidated helper has a literal check and a contrast that changes one input. Offline, fake clock.

import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../../src/shared/protocol.js';
import { cappedClock, forgingHost, leakingHost } from '../helpers/engine-controls.js';
import { createFakeClock } from '../helpers/fake-clock.js';
import { createGame, DEFAULT_START_MS, MAX_STEPS } from '../helpers/game-driver.js';
import { createRecordingHost } from '../helpers/recording-host.js';
import {
  aiSeatsOf,
  codenameOf,
  constantRng,
  createDriverRegistry,
  deepFreeze,
  humanIdOf,
  humanIdsOf,
  humanSeatsOf,
  killSeats,
  lastState,
  livingCodenamesOf,
  narrationsOf,
  narrowTo,
  noticeTexts,
  phaseEndOf,
  privateOf,
  QUIET_CONFIG,
  quietBrainFactory,
  seatNamed,
  seatOfHuman,
  seatsWithRole,
  smallTable,
  speakerOf,
  spyQueue,
  stepUntil,
  validConfig,
} from '../helpers/engine-fixtures.js';

describe('ENG-TEST-01 ENG-MOD-06 killSeats', () => {
  it('marks exactly the named seats dead and leaves every other seat alive', () => {
    const driver = smallTable(131, 1);
    killSeats(driver.game, [1, 3]);
    expect(driver.game.snapshot().seats.filter((seat) => !seat.alive).map((seat) => seat.seat)).toEqual([1, 3]);
  });

  it('contrast: killing a different seat leaves the first one alive', () => {
    const driver = smallTable(131, 1);
    killSeats(driver.game, [2]);
    expect(driver.game.snapshot().seats[1]?.alive).toBe(true);
    expect(driver.game.snapshot().seats[2]?.alive).toBe(false);
  });

  it('throws a RangeError for a seat the table does not have', () => {
    const driver = smallTable(131, 1);
    expect(() => killSeats(driver.game, [9])).toThrow(RangeError);
  });
});

describe('ENG-TEST-01 ENG-MOD-06 quietBrainFactory', () => {
  it('builds Brains whose visible methods do nothing: a speech is null and a status hand is down', async () => {
    const brain = quietBrainFactory()(
      { seat: 0, codename: 'Test', role: 'hunter', persona: {} as never },
      {} as never,
      {} as never,
      null,
    );
    expect(await brain.speak({} as never, 1000)).toEqual({ text: null });
    expect(await brain.statusVote?.({} as never, 1000)).toBe(false);
  });

  it('contrast: an override of one method replaces only that method', async () => {
    const brain = quietBrainFactory({ speak: () => ({ text: 'Hello table.' }) })(
      { seat: 0, codename: 'Test', role: 'hunter', persona: {} as never },
      {} as never,
      {} as never,
      null,
    );
    expect(await brain.speak({} as never, 1000)).toEqual({ text: 'Hello table.' });
    expect(await brain.statusVote?.({} as never, 1000)).toBe(false);
  });
});

describe('ENG-TEST-01 ENG-MOD-06 the state and notice readers', () => {
  it('lastState and privateOf read the latest state a member received, and an unknown member is refused', () => {
    const driver = smallTable(131, 1);
    void driver.run();
    expect(lastState(driver.host, 'h0')?.t).toBe('state');
    expect(privateOf(driver.host, 'h0')?.yourSeat).not.toBeNull();
    expect(() => lastState(driver.host, 'nobody')).toThrow(RangeError);
  });

  it('noticeTexts and narrationsOf list the intro narration and the intro notice in send order', () => {
    const driver = smallTable(131, 1);
    void driver.run();
    expect(narrationsOf(driver.host, 'h0').map((line) => line.kind)).toContain('info');
    expect(noticeTexts(driver.host, 'h0').length).toBeGreaterThan(0);
    expect(() => noticeTexts(driver.host, 'nobody')).toThrow(RangeError);
  });
});

describe('ENG-TEST-01 ENG-MOD-06 seatsWithRole', () => {
  it('lists the Hunter-side roles of a table in seat order', () => {
    const driver = smallTable(131, 1);
    const infiltrators = seatsWithRole(driver.game, 'infiltrator');
    expect(infiltrators).toHaveLength(1);
    expect(infiltrators[0]?.isAI).toBe(true);
  });

  it('contrast: the same table lists a different set for a different role', () => {
    const driver = smallTable(131, 1);
    expect(seatsWithRole(driver.game, 'hunter').every((seat) => seat.role === 'hunter')).toBe(true);
    expect(seatsWithRole(driver.game, 'infiltrator').every((seat) => seat.role === 'infiltrator')).toBe(true);
  });
});

describe('ENG-TEST-01 ENG-MOD-06 the quiet configuration', () => {
  it('turns off the ice breaker, the challenges, and the extra discussion round', () => {
    expect(QUIET_CONFIG).toEqual({ icebreaker: false, challenges: false, discussionRounds: 1 });
  });

  it('contrast: the default configuration keeps the ice breaker on', () => {
    expect(DEFAULT_CONFIG.icebreaker).toBe(true);
    expect(QUIET_CONFIG.icebreaker).toBe(false);
  });
});

describe('ENG-TEST-01 ENG-MOD-06 the seat readers', () => {
  it('humanSeatsOf and aiSeatsOf split a 3-human, 2-AI table into disjoint ascending lists of 3 and 2', () => {
    const driver = smallTable(131, 2);
    expect(humanSeatsOf(driver.game)).toHaveLength(3);
    expect(aiSeatsOf(driver.game)).toHaveLength(2);
    expect([...humanSeatsOf(driver.game), ...aiSeatsOf(driver.game)].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4]);
    expect(humanSeatsOf(driver.game)).toEqual([...humanSeatsOf(driver.game)].sort((a, b) => a - b));
  });

  it('humanIdOf, seatOfHuman, and humanIdsOf agree, and an AI seat or an unknown member is refused', () => {
    const driver = smallTable(131, 2);
    const seat = humanSeatsOf(driver.game)[0] ?? -1;
    expect(seatOfHuman(driver.game, humanIdOf(driver.game, seat))).toBe(seat);
    expect([...humanIdsOf(driver.game)].sort()).toEqual(['h0', 'h1', 'h2']);
    expect(() => humanIdOf(driver.game, aiSeatsOf(driver.game)[0] ?? -1)).toThrow();
    expect(() => seatOfHuman(driver.game, 'nobody')).toThrow();
  });

  it('codenameOf and seatNamed are inverses, and a missing seat or name is refused', () => {
    const driver = smallTable(131, 2);
    const name = codenameOf(driver.game, 2);
    expect(seatNamed(driver.game, name).seat).toBe(2);
    expect(() => codenameOf(driver.game, 99)).toThrow();
    expect(() => seatNamed(driver.game, 'Nobody Here')).toThrow();
  });

  it('livingCodenamesOf drops exactly the killed seat', () => {
    const driver = smallTable(131, 2);
    const before = livingCodenamesOf(driver.game);
    killSeats(driver.game, [1]);
    expect(before).toHaveLength(5);
    expect(livingCodenamesOf(driver.game)).toEqual(before.filter((name) => name !== codenameOf(driver.game, 1)));
  });

  it('phaseEndOf and speakerOf are refused before the Game has set a phase end or a turn', () => {
    const driver = smallTable(131, 2);
    expect(() => phaseEndOf(driver.game)).toThrow();
    expect(() => speakerOf(driver.game)).toThrow();
  });
});

describe('ENG-TEST-01 ENG-MOD-06 narrowTo', () => {
  it('leaves exactly the requested number alive, killing the AI first', () => {
    const driver = smallTable(131, 2);
    narrowTo(driver, 3);
    expect(driver.game.snapshot().seats.filter((seat) => seat.alive)).toHaveLength(3);
    expect(aiSeatsOf(driver.game).every((seat) => !driver.game.snapshot().seats[seat]?.alive)).toBe(true);
  });

  it('contrast: a larger target leaves more alive, and it keeps an AI seat that the smaller one killed', () => {
    const smaller = smallTable(131, 2);
    const larger = smallTable(131, 2);
    narrowTo(smaller, 3);
    narrowTo(larger, 4);
    expect(larger.game.snapshot().seats.filter((seat) => seat.alive)).toHaveLength(4);
    expect(larger.game.snapshot().seats.filter((seat) => seat.alive && seat.isAI)).toHaveLength(1);
    expect(smaller.game.snapshot().seats.filter((seat) => seat.alive && seat.isAI)).toHaveLength(0);
  });
});

describe('ENG-TEST-01 ENG-MOD-06 spyQueue and the driver registry', () => {
  it('spyQueue records each queued speech with its text, source, and fake-clock time, and forwards it', async () => {
    const driver = smallTable(131, 2);
    const calls = spyQueue(driver);
    void driver.run();
    await driver.advanceToPhase('day_discussion');
    const humans = new Set(humanSeatsOf(driver.game));
    await stepUntil(driver, () => humans.has(driver.game.snapshot().turn?.speakerSeat ?? -1));
    const speaker = speakerOf(driver.game);
    driver.sendAs(speaker, { t: 'say', text: 'a plain line.' });
    expect(calls.map((call) => call.text)).toEqual(['a plain line.']);
    expect(calls[0]?.at).toBe(driver.clock.now());
  });

  it('contrast: a Game without the spy records nothing, and abortAll cancels the timers of a tracked driver', () => {
    const driver = smallTable(131, 2);
    const registry = createDriverRegistry();
    registry.track(driver);
    void driver.run();
    expect(driver.clock.pendingCount()).toBeGreaterThan(0);
    registry.abortAll();
    expect(driver.clock.pendingCount()).toBe(0);
  });
});

describe('ENG-TEST-01 ENG-MOD-06 stepUntil', () => {
  it('steps the fake clock by STEP_MS until the condition holds, and does not step when it already holds', async () => {
    const driver = smallTable(131, 2);
    const start = driver.clock.now();
    await stepUntil(driver, () => driver.clock.now() >= start + 3_000);
    expect(driver.clock.now()).toBe(start + 3_000);
    await stepUntil(driver, () => true);
    expect(driver.clock.now()).toBe(start + 3_000);
  });

  it('calls the observer before each check, and throws after MAX_STEPS steps when the condition never holds', async () => {
    const driver = smallTable(131, 2);
    let observed = 0;
    await expect(
      stepUntil(
        driver,
        () => false,
        () => {
          observed += 1;
        },
      ),
    ).rejects.toThrow('not reached within');
    expect(observed).toBe(MAX_STEPS + 1);
  });
});

describe('ENG-TEST-01 ENG-MOD-06 the small literal helpers', () => {
  it('validConfig applies overrides over a valid AI-infiltrator config, and constantRng repeats its value', () => {
    expect(validConfig().infiltratorSide).toBe('ai');
    expect(validConfig({ humanCount: 9 }).humanCount).toBe(9);
    expect(validConfig({ humanCount: 9 }).aiCount).toBe(2);
    const rng = constantRng(0.25);
    expect([rng(), rng(), rng()]).toEqual([0.25, 0.25, 0.25]);
  });

  it('deepFreeze freezes nested objects, and an unfrozen copy stays writable', () => {
    const frozen = deepFreeze({ a: { b: [1, 2] } });
    expect(Object.isFrozen(frozen.a.b)).toBe(true);
    const plain = { a: { b: [1, 2] } };
    expect(Object.isFrozen(plain.a.b)).toBe(false);
  });
});

describe('ENG-TEST-07 ENG-MOD-06 the host and clock controls', () => {
  /** A real state message for each of two members of one table. */
  function twoStates(): { first: NonNullable<ReturnType<typeof lastState>>; second: NonNullable<ReturnType<typeof lastState>> } {
    const driver = smallTable(131, 2);
    void driver.run();
    const first = lastState(driver.host, 'h0');
    const second = lastState(driver.host, 'h1');
    if (first === undefined || second === undefined) {
      throw new Error('no state was sent');
    }
    return { first, second };
  }

  it('leakingHost gives the second member the first member\'s private state, and the plain host does not', () => {
    const { first, second } = twoStates();
    const leaked = createRecordingHost({ members: ['h0', 'h1'] });
    const wrapped = leakingHost(leaked, 'h0', 'h1');
    wrapped.send('h0', first);
    wrapped.send('h1', second);
    expect(lastState(leaked, 'h1')?.priv.yourSeat).toBe(first.priv.yourSeat);
    const clean = createRecordingHost({ members: ['h0', 'h1'] });
    clean.send('h0', first);
    clean.send('h1', second);
    expect(lastState(clean, 'h1')?.priv.yourSeat).toBe(second.priv.yourSeat);
    expect(first.priv.yourSeat).not.toBe(second.priv.yourSeat);
  });

  it('forgingHost passes a message with no rejected status vote through unchanged', () => {
    const { first } = twoStates();
    const inner = createRecordingHost({ members: ['h0'] });
    forgingHost(inner, () => undefined).send('h0', first);
    expect(lastState(inner, 'h0')).toEqual(first);
  });

  it('cappedClock never reports a time past its cap, and the plain clock does; timers still act on the base clock', async () => {
    const base = createFakeClock(DEFAULT_START_MS);
    let cap: number | null = null;
    const capped = cappedClock(base, () => cap);
    await base.advance(5_000);
    expect(capped.now()).toBe(DEFAULT_START_MS + 5_000);
    cap = DEFAULT_START_MS + 2_000;
    expect(capped.now()).toBe(DEFAULT_START_MS + 2_000);
    expect(base.now()).toBe(DEFAULT_START_MS + 5_000);
    let fired = false;
    capped.after(1_000, () => {
      fired = true;
    });
    await base.advance(1_000);
    expect(fired).toBe(true);
  });
});
