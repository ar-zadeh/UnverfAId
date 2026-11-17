// Game over and abort (02-rules-engine task 10.4). Covers ENG-OVER-01 to 05, ENG-LIFE-01, ENG-LIFE-05, ENG-LIFE-06,
// ENG-PRIV-04, ENG-PRIV-05, and ENG-NARR-01.
// Offline, fake clock, seeded rng, scripted Brains from tests/helpers. No Math.random and no Date.now.
//
// Literals: the four gameOver wordings (narration.ts, copied here): the winning side and the mode choose the pair. The
// game is decided by a real erase (Infiltrators at parity), or by a test-only elimination of a whole side at a blackout
// (the Hunters' win), which the lights-on win check then reads.

import { describe, expect, it } from 'vitest';
import type { BlackoutSignalContext, BrainFactory } from '../../src/server/agents/contract.js';
import type { GameConfig, ServerMessage, SnapshotSeat } from '../../src/shared/protocol.js';
import { QUIET_CONFIG, killSeats, lastState, seatsWithRole } from '../helpers/engine-fixtures.js';
import { createGame, type GameDriver } from '../helpers/game-driver.js';
import { scriptedBrainFactory } from '../helpers/scripted-brain.js';

/** The seed of every table in this file. */
const SEED = 29;

/** The four gameOver wordings, one pair for each (mode, winner) (narration.ts, copied as literals). */
const AI_INFILTRATORS_WIN = [
  'The AI now equal or outnumber the humans. The machines win this one.',
  'It is over. The disguises come off and the table belongs to the AI. The machines win this one.',
];
const AI_HUNTERS_WIN = [
  'The last AI in disguise has been found. Humanity wins this one.',
  'Every AI in disguise is out. Humanity wins this one.',
];
const HUMANS_INFILTRATORS_WIN = [
  'The humans now equal or outnumber the AI. Humanity wins this one.',
  'It is over. The disguises come off and the table belongs to the humans. Humanity wins this one.',
];
const HUMANS_HUNTERS_WIN = [
  'The last human in disguise has been found. The machines win this one.',
  'Every human in disguise is out. The machines win this one.',
];

/** Brain behaviour in which the AI Mastermind names the first living Hunter-side player in every round. */
const NAME_FIRST_HUNTER: BrainFactory = scriptedBrainFactory({
  behaviors: {
    blackoutSignal: (ctx: BlackoutSignalContext) => ({ target: ctx.candidates[0] ?? null }),
    choose: () => null,
    statusVote: () => false,
    speak: () => ({ text: null }),
    accuse: () => [],
  },
}).factory;

/**
 * Mode 'ai', day first: three humans against two AI. One erase of a human gives the Infiltrators parity, which decides the
 * game at the first lights on. The config is quiet, so the day holds no vote.
 */
function aiDecisiveTable(config: Partial<GameConfig> = {}): GameDriver {
  return createGame({
    mode: 'ai',
    humans: 3,
    ais: 2,
    seed: SEED,
    brain: NAME_FIRST_HUNTER,
    config: { ...QUIET_CONFIG, startWithDay: true, ...config },
  });
}

/** Mode 'humans', day first: two human Infiltrators against three AI. */
function humansDecisiveTable(brain: BrainFactory = NAME_FIRST_HUNTER): GameDriver {
  return createGame({
    mode: 'humans',
    humans: 2,
    ais: 3,
    seed: SEED,
    brain,
    config: { ...QUIET_CONFIG, startWithDay: true },
  });
}

/** The first `state` message of `messages` whose public winner is set, or -1 when none. */
function firstWinnerStateIndex(messages: readonly ServerMessage[]): number {
  return messages.findIndex((message) => message.t === 'state' && message.pub.winner !== null);
}

describe('ENG-OVER-01 ENG-OVER-02: the disclosure is one ordered sequence', () => {
  it('the state with the winner comes first, then the gameOver narration, then the game_over message', async () => {
    const driver = aiDecisiveTable();
    void driver.run();
    await driver.advanceToPhase('game_over');
    const inbox = driver.host.inbox('h0');
    const stateAt = firstWinnerStateIndex(inbox);
    const narrationAt = inbox.findIndex((message) => message.t === 'narration' && message.kind === 'win');
    const closingAt = inbox.findIndex((message) => message.t === 'game_over');
    expect(stateAt).toBeGreaterThan(-1);
    expect(narrationAt).toBeGreaterThan(stateAt);
    expect(closingAt).toBeGreaterThan(narrationAt);
    expect(inbox.filter((message) => message.t === 'game_over')).toHaveLength(1);
  });

  it('contrast: every earlier state has no winner, no revealed role, and no final players', async () => {
    const driver = aiDecisiveTable();
    void driver.run();
    await driver.advanceToPhase('game_over');
    const inbox = driver.host.inbox('h0');
    const stateAt = firstWinnerStateIndex(inbox);
    const earlier = inbox.slice(0, stateAt).filter((message) => message.t === 'state');
    expect(earlier.length).toBeGreaterThan(0);
    for (const message of earlier) {
      if (message.t !== 'state') continue;
      expect(message.pub.winner).toBeNull();
      expect(message.pub.finalPlayers).toEqual([]);
      expect(message.pub.players.every((player) => player.revealedRole === null)).toBe(true);
    }
    // The first state with a winner also carries every role and the final players, together.
    const decided = inbox[stateAt];
    expect(decided?.t === 'state' && (decided.pub.finalPlayers ?? []).length).toBe(driver.game.snapshot().seats.length);
    expect(decided?.t === 'state' && decided.pub.players.every((player) => player.revealedRole !== null)).toBe(true);
  });

  it('the game_over message names the winning team and lists every seat', async () => {
    const driver = aiDecisiveTable();
    void driver.run();
    await driver.advanceToPhase('game_over');
    const win = driver.host.messagesTo('h0', 'narration').find((message) => message.kind === 'win');
    expect(win).toBeDefined();
    expect([...AI_INFILTRATORS_WIN]).toContain(win?.text ?? '');
    const closing = driver.host.messagesTo('h0', 'game_over')[0];
    expect(closing?.winner).toBe('infiltrator');
    expect(closing?.players).toHaveLength(driver.game.snapshot().seats.length);
  });
});

describe('ENG-OVER-03: the gameOver wording by winning team and mode', () => {
  it('mode ai, the Infiltrators win: the machines wording', async () => {
    const driver = aiDecisiveTable();
    void driver.run();
    await driver.advanceToPhase('game_over');
    const text = driver.host.messagesTo('h0', 'narration').find((message) => message.kind === 'win')?.text ?? '';
    expect(AI_INFILTRATORS_WIN).toContain(text);
    expect(text).toContain('The machines win this one.');
  });

  it('mode ai, the Hunters win after the Infiltrators are gone: the humanity wording', async () => {
    const driver = aiDecisiveTable();
    void driver.run();
    await driver.advanceToPhase('blackout');
    // Test-only: remove every AI Infiltrator before the lights come on, so the win check finds no Infiltrator.
    killSeats(driver.game, seatsWithRole(driver.game, 'infiltrator').map((seat) => seat.seat));
    await driver.advanceToPhase('game_over');
    const text = driver.host.messagesTo('h0', 'narration').find((message) => message.kind === 'win')?.text ?? '';
    expect(AI_HUNTERS_WIN).toContain(text);
    expect(driver.host.messagesTo('h0', 'game_over')[0]?.winner).toBe('hunter');
  });

  it('mode humans, the Infiltrators win: the humanity wording', async () => {
    const driver = humansDecisiveTable();
    void driver.run();
    await driver.advanceToPhase('blackout');
    const mastermind = seatsWithRole(driver.game, 'infiltrator')[0] as SnapshotSeat;
    const target = driver.game.snapshot().seats.find((seat) => seat.role !== 'infiltrator' && seat.isAI);
    driver.sendAs(mastermind.seat, { t: 'blackout', targetSeat: target?.seat ?? null });
    await driver.advanceToPhase('game_over');
    const text = driver.host.messagesTo(mastermind.humanId ?? 'h0', 'narration').find((message) => message.kind === 'win')?.text ?? '';
    expect(HUMANS_INFILTRATORS_WIN).toContain(text);
    expect(text).toContain('Humanity wins this one.');
  });

  it('mode humans, the Hunters win after the human Infiltrators are gone: the machines wording', async () => {
    const driver = humansDecisiveTable();
    void driver.run();
    await driver.advanceToPhase('blackout');
    killSeats(driver.game, seatsWithRole(driver.game, 'infiltrator').map((seat) => seat.seat));
    await driver.advanceToPhase('game_over');
    const text = driver.host.messagesTo('h0', 'narration').find((message) => message.kind === 'win')?.text ?? '';
    expect(HUMANS_HUNTERS_WIN).toContain(text);
  });
});

describe('ENG-OVER-04: after game over the state stays and handle is ignored', () => {
  it('pushStateTo after game over equals the final state, and a later handle changes nothing', async () => {
    const driver = aiDecisiveTable();
    void driver.run();
    await driver.advanceToPhase('game_over');
    const final = lastState(driver.host, 'h0');
    driver.game.pushStateTo('h0');
    const reconnected = driver.host.messagesTo('h0', 'state').at(-1);
    expect(reconnected).toEqual(final);
    expect(reconnected?.t === 'state' && reconnected.pub.winner).toBe(driver.game.snapshot().winner);

    const human = driver.game.snapshot().seats.find((seat) => seat.humanId === 'h0');
    const before = driver.host.inbox('h0').length;
    driver.sendAs(human?.seat ?? -1, { t: 'say', text: 'still here' });
    driver.game.handle('h0', { t: 'gesture', kind: 'thumbs_up' });
    expect(driver.host.inbox('h0').length).toBe(before);
  });

  it('run resolves game_over with the winner, and no timer is left', async () => {
    const driver = aiDecisiveTable();
    const outcome = driver.run();
    await driver.advanceToPhase('game_over');
    expect(await outcome).toEqual({ kind: 'game_over', winner: 'infiltrator' });
    expect(driver.clock.pendingCount()).toBe(0);
  });
});

describe('ENG-OVER-05 and ENG-LIFE-05: an abort discloses nothing before game over', () => {
  it('an abort in the blackout sends no winner, no game_over, and resolves aborted', async () => {
    const driver = aiDecisiveTable();
    const outcome = driver.run();
    await driver.advanceToPhase('blackout');
    driver.game.abort();
    expect(await outcome).toEqual({ kind: 'aborted' });
    expect(driver.host.messagesTo('h0', 'game_over')).toHaveLength(0);
    expect(driver.host.messagesTo('h0', 'state').every((message) => message.t === 'state' && message.pub.winner === null)).toBe(true);
    expect(driver.clock.pendingCount()).toBe(0);
  });

  it('an abort in lights on, after the winner is decided, still discloses nothing', async () => {
    const driver = aiDecisiveTable();
    const outcome = driver.run();
    await driver.advanceToPhase('lights_on');
    expect(driver.game.snapshot().winner).not.toBeNull();
    driver.game.abort();
    expect(await outcome).toEqual({ kind: 'aborted' });
    expect(driver.host.messagesTo('h0', 'game_over')).toHaveLength(0);
    expect(driver.host.messagesTo('h0', 'state').every((message) => message.t === 'state' && message.pub.winner === null)).toBe(true);
    expect(driver.host.messagesTo('h0', 'narration').some((message) => message.kind === 'win')).toBe(false);
  });

  it('contrast: the same game aborted after game over keeps the winner and the disclosure', async () => {
    const driver = aiDecisiveTable();
    const outcome = driver.run();
    await driver.advanceToPhase('game_over');
    const sent = driver.host.inbox('h0').length;
    driver.game.abort();
    expect(await outcome).toEqual({ kind: 'game_over', winner: 'infiltrator' });
    expect(driver.host.inbox('h0').length).toBe(sent);
    expect(driver.game.snapshot().winner).toBe('infiltrator');
    driver.game.pushStateTo('h0');
    expect(lastState(driver.host, 'h0')?.pub.winner).toBe('infiltrator');
  });
});
