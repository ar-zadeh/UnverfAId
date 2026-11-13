// Blackout core (02-rules-engine task 10.1). Covers ENG-BLK-01 to 06 and 12, ENG-LIFE-02, ENG-LIFE-10, ENG-LIFE-11,
// ENG-TRANS-04, ENG-RULE-05, ENG-SVC-02, ENG-NARR-03, and ENG-PRIV-03 (the blackout visibility rules).
// Offline, fake clock, seeded rng, scripted Brains from tests/helpers. No Math.random and no Date.now.
//
// Literals: the blackoutFalls wordings and the Mastermind notices (narration.ts, copied here), the round length of
// blackoutRoundSeconds (15 s by default), and the round counts (blackoutRounds 2 in mode 'humans', fixed 4 in mode 'ai').
// Each accepted case has a contrasting case. Tables are built with validateTable-legal counts.

import { describe, expect, it } from 'vitest';
import type { Game } from '../../src/server/game.js';
import type { GameConfig, SnapshotSeat } from '../../src/shared/protocol.js';
import { settle } from '../helpers/fake-clock.js';
import { createGame, type GameDriver } from '../helpers/game-driver.js';
import { humanIdOfSeat, hunterSideSeatsOf, killSeats, narrationsOf, noticeTexts, privateOf, QUIET_CONFIG, quietBrainFactory, seatsWithRole } from '../helpers/engine-fixtures.js';

/** The seed of every table in this file. */
const SEED = 7;

/** The default blackoutRoundSeconds, in milliseconds. */
const ROUND_MS = 15_000;

/** The lights-on hold at scale 1 (LIGHTS_ON_MS), in milliseconds. */
const LIGHTS_ON_MS = 9_000;

/** The blackoutFalls wordings for the first blackout in mode 'humans' (narration.ts, copied as literals). */
const BLACKOUT_ONE_HUMANS = [
  'The lights die. Blackout 1: the table goes silent, and the humans stop pretending.',
  'The power cuts out. Blackout 1: the humans signal in the dark.',
  'Every light in the room goes out. Blackout 1 begins.',
];

/** The same wordings for the second blackout, which a day-first game opens with. */
const BLACKOUT_TWO_HUMANS = [
  'The lights die. Blackout 2: the table goes silent, and the humans stop pretending.',
  'The power cuts out. Blackout 2: the humans signal in the dark.',
  'Every light in the room goes out. Blackout 2 begins.',
];

/** The Mastermind notice to the new Mastermind (narration.ts, copied as a literal). */
const YOU_ARE_MASTERMIND = 'You are now the Mastermind: only your Erase counts this blackout.';

/**
 * A blackout-first table in mode 'humans': three humans are the Infiltrators, and five AI are the Hunter side. The
 * Infiltrators' side is the human side, so the Mastermind, the partner signals, and the human picks all apply.
 */
function humansTable(config: Partial<GameConfig> = {}, extraMembers: string[] = []): GameDriver {
  return createGame({
    mode: 'humans',
    humans: 3,
    ais: 5,
    seed: SEED,
    brain: quietBrainFactory(),
    config: { ...QUIET_CONFIG, startWithDay: false, ...config },
    extraMembers,
  });
}

describe('ENG-BLK-01: the blackout number and its opening announcement', () => {
  it('a blackout-first game opens with Blackout 1, announced to everyone and logged', async () => {
    const driver = humansTable();
    void driver.run();
    await driver.advanceToPhase('blackout');
    const blackouts = narrationsOf(driver.host, 'h0').filter((line) => line.kind === 'blackout');
    expect(blackouts).toHaveLength(1);
    expect(BLACKOUT_ONE_HUMANS).toContain(blackouts[0]?.text);
    expect(driver.game['log'].renderFor(0)).toContain('--- Blackout 1 ---');
  });

  it('contrast: a day-first game opens its first blackout as Blackout 2', async () => {
    const driver = createGame({
      mode: 'humans',
      humans: 3,
      ais: 5,
      seed: SEED,
      brain: quietBrainFactory(),
      config: QUIET_CONFIG,
    });
    void driver.run();
    await driver.advanceToPhase('blackout');
    expect(driver.game.snapshot().dayNumber).toBe(1);
    const blackouts = narrationsOf(driver.host, 'h0').filter((line) => line.kind === 'blackout');
    expect(blackouts).toHaveLength(1);
    expect(BLACKOUT_TWO_HUMANS).toContain(blackouts[0]?.text);
    expect(driver.game['log'].renderFor(0)).toContain('--- Blackout 2 ---');
  });

  it('the day accusation and vote data are cleared when the blackout starts', async () => {
    const driver = createGame({
      mode: 'humans',
      humans: 3,
      ais: 5,
      seed: SEED,
      brain: quietBrainFactory(),
      config: QUIET_CONFIG,
    });
    void driver.run();
    await driver.advanceToPhase('day_result');
    const day = driver.game.snapshot();
    expect(day.accusationsRevealed).toBe(true);
    expect(day.accusationResult).not.toBeNull();

    await driver.advanceToPhase('blackout');
    const night = driver.game.snapshot();
    expect(night.accusationsRevealed).toBe(false);
    expect(night.accusationResult).toBeNull();
    expect(night.suspects).toEqual([]);
    expect(night.vote).toEqual({ candidateSeat: null, hands: [], handsUp: false, ballots: [], result: null });
  });
});

describe('ENG-BLK-02: the Mastermind role at the start of a blackout', () => {
  it('an eliminated Mastermind passes the role to the next living Infiltrator, and each living human Infiltrator is told', async () => {
    const driver = humansTable();
    const [first, second, third] = seatsWithRole(driver.game, 'infiltrator');
    expect(driver.game.snapshot().mastermindSeat).toBe(first?.seat);
    void driver.run();
    await settle();
    killSeats(driver.game, [first?.seat ?? -1]);

    await driver.advanceToPhase('blackout');
    expect(driver.game.snapshot().mastermindSeat).toBe(second?.seat);
    expect(noticeTexts(driver.host, humanIdOfSeat(second as SnapshotSeat))).toContain(YOU_ARE_MASTERMIND);
    expect(noticeTexts(driver.host, humanIdOfSeat(third as SnapshotSeat))).toContain(`${second?.codename} is now the Mastermind.`);
    // The eliminated Infiltrator is out of the game and receives no Mastermind notice.
    expect(noticeTexts(driver.host, humanIdOfSeat(first as SnapshotSeat))).not.toContain(YOU_ARE_MASTERMIND);
  });

  it('a disconnected human Mastermind passes the role, and a connected one keeps it', async () => {
    const driver = humansTable();
    const [first, second, third] = seatsWithRole(driver.game, 'infiltrator');
    void driver.run();
    await settle();
    driver.host.setConnected(humanIdOfSeat(first as SnapshotSeat), false);

    await driver.advanceToPhase('blackout');
    expect(driver.game.snapshot().mastermindSeat).toBe(second?.seat);
    expect(noticeTexts(driver.host, humanIdOfSeat(second as SnapshotSeat))).toContain(YOU_ARE_MASTERMIND);
    expect(noticeTexts(driver.host, humanIdOfSeat(third as SnapshotSeat))).toContain(`${second?.codename} is now the Mastermind.`);

    // Contrast: the same table with the Mastermind still connected keeps the role and sends no handover notice.
    const steady = humansTable();
    const [keeper, other] = seatsWithRole(steady.game, 'infiltrator');
    void steady.run();
    await settle();
    await steady.advanceToPhase('blackout');
    expect(steady.game.snapshot().mastermindSeat).toBe(keeper?.seat);
    expect(noticeTexts(steady.host, humanIdOfSeat(other as SnapshotSeat))).not.toContain(
      `${keeper?.codename} is now the Mastermind.`,
    );
  });
});

describe('ENG-BLK-03: rounds on absolute ends', () => {
  it('humans mode runs blackoutRounds rounds of blackoutRoundSeconds, and each round ends at an absolute time', async () => {
    const driver = humansTable();
    void driver.run();
    await driver.advanceToPhase('blackout');
    const start = driver.clock.now();
    expect(driver.game.snapshot().phaseEndsAt).toBe(start + 2 * ROUND_MS);
    expect(driver.game.snapshot().blackoutRound).toBe(1);

    await driver.clock.advanceTo(start + ROUND_MS);
    expect(driver.game.snapshot().blackoutRound).toBe(2);

    await driver.advanceToPhase('lights_on');
    expect(driver.clock.now()).toBe(start + 2 * ROUND_MS);
  });

  it('contrast: AI Infiltrators run four rounds, so the same blackout lasts 60 seconds', async () => {
    const driver = createGame({
      mode: 'ai',
      humans: 4,
      ais: 2,
      seed: SEED,
      brain: quietBrainFactory(),
      config: { ...QUIET_CONFIG, startWithDay: false, blackoutRounds: 2 },
    });
    void driver.run();
    await driver.advanceToPhase('blackout');
    const start = driver.clock.now();
    expect(driver.game.snapshot().phaseEndsAt).toBe(start + 4 * ROUND_MS);
    await driver.clock.advanceTo(start + 3 * ROUND_MS);
    expect(driver.game.snapshot().blackoutRound).toBe(4);
  });

  it('clock lag: a round whose end has already passed is skipped, and the blackout does not extend', async () => {
    const driver = humansTable();
    void driver.run();
    await driver.advanceToPhase('blackout');
    const start = driver.clock.now();
    const ends = start + 2 * ROUND_MS;

    // Jump past both round ends without running a timer, then run the overdue timers.
    driver.clock.setNowWithoutTimers(ends + 1);
    await driver.clock.drainDueTimers();
    await settle();
    expect(driver.game.phase).toBe('lights_on');
    expect(driver.game.snapshot().phaseEndsAt).toBe(ends + 1 + LIGHTS_ON_MS);
  });

  it('clock lag: a round that starts late keeps the blackout end it was given', async () => {
    const driver = humansTable();
    void driver.run();
    await driver.advanceToPhase('blackout');
    const start = driver.clock.now();
    const ends = start + 2 * ROUND_MS;

    // Only round 1 has ended. Round 2 still lies ahead, so it runs to the same absolute end.
    driver.clock.setNowWithoutTimers(start + ROUND_MS + 1);
    await driver.clock.drainDueTimers();
    await settle();
    expect(driver.game.snapshot().blackoutRound).toBe(2);
    expect(driver.game.snapshot().phaseEndsAt).toBe(ends);
    expect(driver.game.phase).toBe('blackout');
  });
});

describe('ENG-BLK-04: human picks and their deadline', () => {
  it('a pick is accepted in round 1, in round 2, and at the blackout end minus one ms, and rejected at the end', async () => {
    const driver = humansTable();
    void driver.run();
    await driver.advanceToPhase('blackout');
    const start = driver.clock.now();
    const ends = driver.game.snapshot().phaseEndsAt ?? -1;
    const [picker] = seatsWithRole(driver.game, 'infiltrator');
    const [h1, h2, h3, h4] = hunterSideSeatsOf(driver.game).map((seat) => seat.seat);
    const memberId = humanIdOfSeat(picker as SnapshotSeat);
    const target = (): number | null | undefined => privateOf(driver.host, memberId)?.blackoutTarget;

    driver.sendAs(picker?.seat ?? -1, { t: 'blackout', targetSeat: h1 ?? null });
    expect(target()).toBe(h1);

    await driver.clock.advanceTo(start + ROUND_MS + 1);
    expect(driver.game.snapshot().blackoutRound).toBe(2);
    driver.sendAs(picker?.seat ?? -1, { t: 'blackout', targetSeat: h2 ?? null });
    expect(target()).toBe(h2);

    await driver.clock.advanceTo(ends - 1);
    expect(driver.game.phase).toBe('blackout');
    driver.sendAs(picker?.seat ?? -1, { t: 'blackout', targetSeat: h3 ?? null });
    expect(target()).toBe(h3);

    // At the end, before the timer has run: the Deadline_Rule refuses the pick.
    driver.clock.setNowWithoutTimers(ends);
    driver.sendAs(picker?.seat ?? -1, { t: 'blackout', targetSeat: h4 ?? null });
    expect(target()).toBe(h3);
    await driver.clock.drainDueTimers();
    expect(driver.game.phase).toBe('lights_on');
  });

  it('the target rules: a self, partner, dead, or unknown target is ignored, a living Hunter is accepted, and null clears', async () => {
    const driver = humansTable();
    const [picker, partner] = seatsWithRole(driver.game, 'infiltrator');
    const [dead, live] = hunterSideSeatsOf(driver.game).map((seat) => seat.seat);
    killSeats(driver.game, [dead ?? -1]);
    void driver.run();
    await driver.advanceToPhase('blackout');
    const memberId = humanIdOfSeat(picker as SnapshotSeat);
    const sender = picker?.seat ?? -1;
    const target = (): number | null | undefined => privateOf(driver.host, memberId)?.blackoutTarget;

    driver.sendAs(sender, { t: 'blackout', targetSeat: sender });
    expect(target()).toBeNull();
    driver.sendAs(sender, { t: 'blackout', targetSeat: partner?.seat ?? -1 });
    expect(target()).toBeNull();
    driver.sendAs(sender, { t: 'blackout', targetSeat: dead ?? -1 });
    expect(target()).toBeNull();
    driver.sendAs(sender, { t: 'blackout', targetSeat: 99 });
    expect(target()).toBeNull();

    driver.sendAs(sender, { t: 'blackout', targetSeat: live ?? -1 });
    expect(target()).toBe(live);
    driver.sendAs(sender, { t: 'blackout', targetSeat: null });
    expect(target()).toBeNull();
  });

  it('an eliminated Infiltrator changes no pick and sends no signal, while a living one still can', async () => {
    const driver = humansTable();
    const [picker, partner] = seatsWithRole(driver.game, 'infiltrator');
    const [hunter] = hunterSideSeatsOf(driver.game);
    killSeats(driver.game, [picker?.seat ?? -1]);
    void driver.run();
    await driver.advanceToPhase('blackout');
    const partnerInbox = driver.host.messagesTo(humanIdOfSeat(partner as SnapshotSeat)).length;

    driver.sendAs(picker?.seat ?? -1, { t: 'blackout', targetSeat: hunter?.seat ?? -1 });
    expect(driver.host.messagesTo(humanIdOfSeat(partner as SnapshotSeat)).length).toBe(partnerInbox);
    expect(driver.game.snapshot().blackoutPicks).toEqual([]);

    // Contrast: the living partner's pick is accepted and signalled to the other living partner.
    driver.sendAs(partner?.seat ?? -1, { t: 'blackout', targetSeat: hunter?.seat ?? -1 });
    expect(driver.game.snapshot().blackoutPicks.map((pick) => pick.fromSeat)).toEqual([partner?.seat]);
  });
});

describe('ENG-BLK-05: the human Mastermind gives the erase order, and partner picks are suggestions', () => {
  /** The seats still alive when lights on begins. */
  async function aliveAtLightsOn(driver: GameDriver): Promise<number[]> {
    await driver.advanceToPhase('lights_on');
    return driver.game.snapshot().seats.filter((seat) => seat.alive).map((seat) => seat.seat);
  }

  it('partner picks alone erase nobody when the Mastermind picks nothing', async () => {
    const driver = humansTable();
    void driver.run();
    await driver.advanceToPhase('blackout');
    const mastermind = driver.game.snapshot().mastermindSeat;
    const partners = seatsWithRole(driver.game, 'infiltrator').filter((seat) => seat.seat !== mastermind);
    const [target] = hunterSideSeatsOf(driver.game).map((seat) => seat.seat);
    expect(partners).toHaveLength(2);
    for (const partner of partners) {
      driver.sendAs(partner.seat, { t: 'blackout', targetSeat: target ?? -1 });
    }
    expect(driver.game.snapshot().blackoutPicks).toHaveLength(2);

    expect(await aliveAtLightsOn(driver)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('contrast: the Mastermind\'s latest pick is erased, and neither its earlier pick nor a partner\'s pick is', async () => {
    const driver = humansTable();
    void driver.run();
    await driver.advanceToPhase('blackout');
    const mastermind = driver.game.snapshot().mastermindSeat ?? -1;
    const [partner] = seatsWithRole(driver.game, 'infiltrator').filter((seat) => seat.seat !== mastermind);
    const [suggested, earlier, latest] = hunterSideSeatsOf(driver.game).map((seat) => seat.seat);
    driver.sendAs(partner?.seat ?? -1, { t: 'blackout', targetSeat: suggested ?? -1 });
    driver.sendAs(mastermind, { t: 'blackout', targetSeat: earlier ?? -1 });
    driver.sendAs(mastermind, { t: 'blackout', targetSeat: latest ?? -1 });

    const alive = await aliveAtLightsOn(driver);
    expect(alive).not.toContain(latest);
    expect(alive).toContain(suggested);
    expect(alive).toContain(earlier);
    expect(alive).toHaveLength(7);
  });
});

describe('ENG-BLK-06 and ENG-PRIV-03: signals reach authorized partners only', () => {
  it('a human pick is signalled to the living human partners, with no room-wide push and no signal to the sender', async () => {
    const driver = humansTable({}, ['spectator']);
    const [picker, partner, third] = seatsWithRole(driver.game, 'infiltrator');
    killSeats(driver.game, [third?.seat ?? -1]);
    void driver.run();
    await driver.advanceToPhase('blackout');
    const [target] = hunterSideSeatsOf(driver.game).map((seat) => seat.seat);
    const spectatorStates = driver.host.messagesTo('spectator', 'state').length;

    const at = driver.clock.now();
    driver.sendAs(picker?.seat ?? -1, { t: 'blackout', targetSeat: target ?? null });

    const signal = { fromSeat: picker?.seat, targetSeat: target, at };
    expect(driver.host.messagesTo(humanIdOfSeat(partner as SnapshotSeat), 'blackout_signal')).toEqual([
      { t: 'blackout_signal', signal },
    ]);
    expect(driver.host.messagesTo(humanIdOfSeat(third as SnapshotSeat), 'blackout_signal')).toHaveLength(0);
    expect(driver.host.messagesTo(humanIdOfSeat(picker as SnapshotSeat), 'blackout_signal')).toHaveLength(0);
    expect(driver.host.messagesTo('spectator', 'blackout_signal')).toHaveLength(0);
    // The seatless member receives no push for a private pick.
    expect(driver.host.messagesTo('spectator', 'state')).toHaveLength(spectatorStates);
    expect(privateOf(driver.host, humanIdOfSeat(partner as SnapshotSeat))?.blackoutSignals).toEqual([signal]);
  });

  it('partner data is visible in the blackout only, and never to a seatless member', async () => {
    const driver = humansTable({}, ['spectator']);
    const [picker, partner, third] = seatsWithRole(driver.game, 'infiltrator');
    void driver.run();
    await driver.advanceToPhase('blackout');
    const partnerView = privateOf(driver.host, humanIdOfSeat(partner as SnapshotSeat));
    // The living partners of `partner` are the other two Infiltrators, in seat order.
    expect(partnerView?.blackoutPartners).toEqual([picker?.seat, third?.seat]);
    expect(partnerView?.blackoutMastermindSeat).toBe(driver.game.snapshot().mastermindSeat);
    expect(privateOf(driver.host, 'spectator')?.blackoutPartners).toEqual([]);
    expect(privateOf(driver.host, 'spectator')?.blackoutMastermindSeat).toBeNull();

    // Contrast: once the blackout is over, the partner data is gone for the same Infiltrator.
    await driver.advanceToPhase('lights_on');
    expect(privateOf(driver.host, humanIdOfSeat(partner as SnapshotSeat))?.blackoutPartners).toEqual([]);
  });
});

describe('ENG-BLK-12: no gesture or other signal in a blackout', () => {
  it('a gesture in the blackout is ignored, while the same gesture in day discussion is kept', async () => {
    const driver = humansTable();
    void driver.run();
    await driver.advanceToPhase('blackout');
    driver.game.handle('h0', { t: 'gesture', kind: 'thumbs_up' });
    await driver.advanceToPhase('lights_on');
    expect(driver.host.messagesTo('h1', 'gesture')).toHaveLength(0);

    // Contrast: a day-first table keeps the same gesture from a living player during discussion.
    const day = createGame({
      mode: 'humans',
      humans: 3,
      ais: 5,
      seed: SEED,
      brain: quietBrainFactory(),
      config: QUIET_CONFIG,
    });
    void day.run();
    await day.advanceToPhase('day_discussion');
    day.game.handle('h0', { t: 'gesture', kind: 'thumbs_up' });
    await day.clock.advance(4_000);
    expect(day.host.messagesTo('h1', 'gesture').length).toBeGreaterThan(0);
  });
});

describe('ENG-TRANS-04: allies are listed from the first blackout on', () => {
  it('fellow Infiltrators become allies at the first blackout, and a Hunter never lists allies', async () => {
    const driver = humansTable();
    const [first, second, third] = seatsWithRole(driver.game, 'infiltrator');
    const hunter = hunterSideSeatsOf(driver.game)[0];
    void driver.run();
    await settle();
    expect(driver.game['log'].alliesFor(first?.seat ?? -1)).toEqual([]);

    await driver.advanceToPhase('blackout');
    expect(driver.game['log'].alliesFor(first?.seat ?? -1)).toEqual([second?.codename, third?.codename]);
    expect(driver.game['log'].alliesFor(hunter?.seat ?? -1)).toEqual([]);
  });
});

describe('ENG-PRIV-01 and ENG-BLK-06: an eliminated Infiltrator still sees the living partners picks, but gets no signal', () => {
  it('after a living partner picks, the eliminated Infiltrator state shows the pick, and no blackout_signal reaches it', async () => {
    const driver = humansTable();
    const [picker, dead, third] = seatsWithRole(driver.game, 'infiltrator');
    killSeats(driver.game, [dead?.seat ?? -1]);
    void driver.run();
    await driver.advanceToPhase('blackout');
    const [target] = hunterSideSeatsOf(driver.game).map((seat) => seat.seat);
    const at = driver.clock.now();

    driver.sendAs(picker?.seat ?? -1, { t: 'blackout', targetSeat: target ?? null });

    const signal = { fromSeat: picker?.seat, targetSeat: target, at };
    // The eliminated Infiltrator is not a signal recipient, but its private view follows the living partners' picks.
    expect(driver.host.messagesTo(humanIdOfSeat(dead as SnapshotSeat), 'blackout_signal')).toHaveLength(0);
    expect(privateOf(driver.host, humanIdOfSeat(dead as SnapshotSeat))?.blackoutSignals).toEqual([signal]);
    // Contrast: the living partner receives both the signal message and the same private entry.
    expect(driver.host.messagesTo(humanIdOfSeat(third as SnapshotSeat), 'blackout_signal')).toEqual([
      { t: 'blackout_signal', signal },
    ]);
    expect(privateOf(driver.host, humanIdOfSeat(third as SnapshotSeat))?.blackoutSignals).toEqual([signal]);
  });
});
