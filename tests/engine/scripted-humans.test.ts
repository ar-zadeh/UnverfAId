// Scripted human players (02-rules-engine task 12.2). Covers ENG-TEST-01 and ENG-TEST-02: the human policy is deterministic
// per script seed, a different seed gives a different script, and playToEnd ends a small game.
// Offline, fake clock, seeded rng, scripted Brains from tests/helpers. No Math.random and no Date.now.

import { describe, expect, it } from 'vitest';
import { createGame, playScripted, playToEnd } from '../helpers/game-driver.js';
import { smallTable } from '../helpers/engine-fixtures.js';

describe('ENG-TEST-01: the scripted human policy is deterministic per seed', () => {
  it('the same table and script seed send the same actions, in the same order and at the same times', async () => {
    const first = await playScripted(smallTable(3, 2), { scriptSeed: 5, until: (driver) => driver.game.phase === 'blackout' });
    const second = await playScripted(smallTable(3, 2), { scriptSeed: 5, until: (driver) => driver.game.phase === 'blackout' });
    expect(first.actions.length).toBeGreaterThan(0);
    expect(JSON.stringify(second.actions)).toEqual(JSON.stringify(first.actions));
  });

  it('contrast: another script seed sends a different script for the same table', async () => {
    const first = await playScripted(smallTable(3, 2), { scriptSeed: 5, until: (driver) => driver.game.phase === 'blackout' });
    const other = await playScripted(smallTable(3, 2), { scriptSeed: 6, until: (driver) => driver.game.phase === 'blackout' });
    expect(JSON.stringify(other.actions)).not.toEqual(JSON.stringify(first.actions));
  });

  it('every action is sent by a living human seat', async () => {
    const driver = smallTable(3, 2);
    const play = await playScripted(driver, { scriptSeed: 9, until: (game) => game.game.phase === 'day_result' });
    const humans = new Set(driver.game.snapshot().seats.filter((seat) => seat.humanId !== null).map((seat) => seat.seat));
    expect(play.actions.length).toBeGreaterThan(0);
    expect(play.actions.every((action) => humans.has(action.seat))).toBe(true);
  });
});

describe('ENG-TEST-02: playToEnd ends a small game', () => {
  it('a small game reaches game over with a winner under the scripted humans', async () => {
    const driver = smallTable(3, 2);
    const outcome = await playToEnd(driver, 5, 20_000);
    expect(outcome.kind).toBe('game_over');
    expect(['infiltrator', 'hunter']).toContain(outcome.kind === 'game_over' ? outcome.winner : 'none');
    expect(driver.clock.pendingCount()).toBe(0);
  });

  it('contrast: a play stopped before the end has no outcome and does not throw', async () => {
    const driver = smallTable(3, 2);
    const play = await playScripted(driver, { scriptSeed: 5, until: (game) => game.game.phase === 'day_discussion' });
    expect(play.outcome).toBeNull();
  });
});
