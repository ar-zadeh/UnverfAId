// @vitest-environment happy-dom
// 04-client-hud integration: complete games played only through the HUD against the real room
// runtime with mock AI, in both modes and at a 16-seat table; reconnect without replay; host
// cancellation; Play again. Each player is a full App in its own document.
import { describe, expect, it } from 'vitest';
import type { GameConfig, ServerMessage } from '../../src/shared/protocol.js';
import { settle } from '../helpers/fake-clock.js';
import { act, roomClient, type RoomClient } from '../helpers/hud-room.js';
import { createRoomHarness, type RoomHarness } from '../helpers/rooms.js';

function newDoc(): Document {
  return document.implementation.createHTMLDocument('AI Against Humanity');
}

async function tick(room: RoomHarness, clients: RoomClient[], ms = 500): Promise<void> {
  await room.clock.advance(ms);
  await settle();
  for (const client of clients) client.hud.app.frame();
}

/**
 * The host creates a table from the mode card (build/18 section 3) and sets the seats; guests then join
 * with the code only. Names come from each client's saved lobby name.
 */
async function seatTable(room: RoomHarness, labels: string[], config: Partial<GameConfig>, record?: (who: string, kind: string) => void): Promise<RoomClient[]> {
  const clients = labels.map((label) => roomClient(room, label, newDoc(), record === undefined ? undefined : (kind) => record(label, kind)));
  const [host, ...guests] = clients as [RoomClient, ...RoomClient[]];
  const mode = config.infiltratorSide ?? 'ai';
  host.hud.click('#menu-new');
  host.hud.click(`.mode-card[data-mode="${mode}"]`);
  await settle();
  expect(host.hud.app.currentScreen()).toBe('lobby');
  const code = host.hud.$('#lobby-code').textContent ?? '';
  expect(code).toMatch(/^[A-Z]{4}$/);
  // The table opens in the picked mode.
  expect(host.net.received.filter((m) => m.t === 'lobby').at(-1)).toMatchObject({ config: { infiltratorSide: mode } });
  // The host edits settings through the form. A new table holds only its mode's smallest number of humans,
  // so the edit is sent before the guests join; Start would flush it otherwise.
  const form = host.hud.$('#config') as HTMLFormElement;
  for (const [name, value] of Object.entries(config)) {
    const field = form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement;
    field.value = String(value);
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const ai = form.elements.namedItem('aiCount') as HTMLInputElement;
  ai.value = String(config.aiCount);
  ai.dispatchEvent(new Event('input', { bubbles: true }));
  host.hud.app.lobby.flushConfig();
  await settle();
  for (const guest of guests) {
    guest.hud.click('#menu-join');
    (guest.hud.$('#code') as HTMLInputElement).value = code.toLowerCase();
    guest.hud.click('#join');
    await settle();
    expect(guest.hud.app.currentScreen()).toBe('lobby');
  }
  expect(host.hud.$('#lobby-players').textContent).toContain(`${host.label} (you)`);
  await settle();
  return clients;
}

async function startGame(room: RoomHarness, clients: RoomClient[]): Promise<void> {
  const host = clients[0] as RoomClient;
  // seatTable sent the settings before the guests joined; Start flushes any later edit first.
  await tick(room, clients, 600);
  const start = host.hud.$('#start') as HTMLButtonElement;
  expect(start.disabled, host.hud.$('#lobby-hint').textContent ?? '').toBe(false);
  host.hud.click(start);
  await settle();
  for (const client of clients) expect(client.hud.app.currentScreen()).toBe('game');
}

interface PlayLog {
  actions: Map<string, number>;
  phases: Set<string>;
  earlyRoleTag: boolean;
  earlyReveal: boolean;
  hunterSawPartners: boolean;
}

async function playToGameOver(room: RoomHarness, clients: RoomClient[], limitMs = 4 * 3_600_000): Promise<PlayLog> {
  const log: PlayLog = { actions: new Map(), phases: new Set(), earlyRoleTag: false, earlyReveal: false, hunterSawPartners: false };
  let n = 0;
  for (let elapsed = 0; elapsed < limitMs; elapsed += 500) {
    if (clients.every((c) => !c.hud.$('#gameover').hidden)) {
      for (const client of clients) log.phases.add(client.hud.app.snapshot().pub?.phase ?? 'none');
      return log;
    }
    for (const client of clients) {
      const { pub, priv } = client.hud.app.snapshot();
      if (pub !== null) log.phases.add(pub.phase);
      if (pub !== null && pub.phase !== 'game_over') {
        const game = client.hud.$('#game');
        if ([...game.querySelectorAll('.tag-role')].some((t) => (t.textContent ?? '') !== '')) log.earlyRoleTag = true;
        if (game.querySelector('.public-reveals') !== null) log.earlyReveal = true;
        if (priv?.role !== 'infiltrator' && game.querySelector('.ring-ally, .blackout-feed') !== null) log.hunterSawPartners = true;
      }
      const did = act(client, n);
      if (did !== null) log.actions.set(did, (log.actions.get(did) ?? 0) + 1);
    }
    n += 1;
    await tick(room, clients);
  }
  throw new Error(`no game over within ${limitMs} ms`);
}

const MODES: { name: string; labels: string[]; config: Partial<GameConfig>; expectRoles: string[] }[] = [
  {
    name: 'AI in disguise',
    labels: ['alice', 'bob', 'cara'],
    config: { infiltratorSide: 'ai', humanCount: 3, aiCount: 1, turnSeconds: 5, accuseSeconds: 5, voteSeconds: 5 },
    expectRoles: ['hunter', 'guardian'],
  },
  {
    name: 'humans in disguise',
    labels: ['alice'],
    config: { infiltratorSide: 'humans', humanCount: 1, aiCount: 3, turnSeconds: 5, accuseSeconds: 5, voteSeconds: 5 },
    expectRoles: ['infiltrator'],
  },
];

describe.each(MODES)('a full game through the HUD: $name', ({ labels, config }) => {
  it('every human plays from lobby to the final reveal through DOM controls, and Play again returns everyone to the lobby', async () => {
    const room = createRoomHarness();
    const clients = await seatTable(room, labels, config);
    await startGame(room, clients);
    // The deal: each seated player sees the identity card for their own seat.
    for (const client of clients) {
      expect(client.hud.$('#identity').hidden).toBe(false);
      expect(client.hud.$('#identity').textContent).toContain('You are');
      client.hud.click('#identity-ok');
    }

    const log = await playToGameOver(room, clients);
    expect(log.earlyRoleTag).toBe(false);
    expect(log.earlyReveal).toBe(false);
    expect(log.hunterSawPartners).toBe(false);
    for (const phase of ['intro', 'day_discussion', 'day_accuse', 'game_over']) expect(log.phases).toContain(phase);
    expect(log.actions.get('send') ?? 0).toBeGreaterThan(0);
    expect((log.actions.get('select') ?? 0) + (log.actions.get('order') ?? 0)).toBeGreaterThan(0);

    const host = clients[0] as RoomClient;
    const over = host.net.received.filter((m): m is Extract<ServerMessage, { t: 'game_over' }> => m.t === 'game_over').at(-1);
    expect(over).toBeDefined();
    const headline = config.infiltratorSide === 'ai'
      ? (over?.winner === 'infiltrator' ? 'The machines win.' : 'The humans win.')
      : (over?.winner === 'infiltrator' ? 'The humans win.' : 'The machines win.');
    for (const client of clients) {
      const overlay = client.hud.$('#gameover');
      expect(overlay.querySelector('h2')?.textContent).toBe(headline);
      expect(overlay.querySelectorAll('.reveal-table tbody tr')).toHaveLength((config.humanCount ?? 0) + (config.aiCount ?? 0));
      // Final role tags and the revealed-roles list appear at game over.
      expect([...client.hud.$('#game').querySelectorAll('.tag-role')].some((t) => (t.textContent ?? '') !== '')).toBe(true);
      expect(client.hud.$('#role-card').querySelector('.public-reveals')).not.toBeNull();
    }
    // Only the host can deal again; guests see the waiting line.
    for (const guest of clients.slice(1)) {
      expect(guest.hud.maybe('#again')).toBeNull();
      expect(guest.hud.$('#gameover').textContent).toContain('Waiting for the host to start another round.');
    }
    host.hud.click('#again');
    await settle();
    for (const client of clients) {
      expect(client.hud.app.currentScreen()).toBe('lobby');
      expect(client.hud.$('#gameover').hidden).toBe(true);
      expect(client.hud.app.snapshot().pub).toBeNull();
    }
  }, 120_000);
});

describe('HUD sessions against the room runtime', () => {
  it('a reconnect mid-game restores the phase and private role without replaying eliminations', async () => {
    const room = createRoomHarness();
    const sounds: string[] = [];
    const clients = await seatTable(room, ['alice', 'bob', 'cara'], { infiltratorSide: 'ai', humanCount: 3, aiCount: 1, turnSeconds: 5 }, (who, kind) =>
      sounds.push(`${who}:${kind}`),
    );
    await startGame(room, clients);
    const bob = clients[1] as RoomClient;
    for (let i = 0; i < 400 && room.runtime.stats().runningGames > 0; i += 1) {
      for (const client of clients) act(client, i);
      await tick(room, clients);
      if (bob.hud.app.snapshot().pub?.players.some((p) => !p.alive) === true) break;
    }
    const before = bob.hud.app.snapshot();
    const soundsBefore = sounds.filter((s) => s.startsWith('bob:')).length;
    bob.net.lose();
    await settle();
    expect(bob.hud.$('#toasts').textContent).toContain('Connection lost. Reconnecting…');
    bob.net.connect();
    await settle();
    const after = bob.hud.app.snapshot();
    expect(after.priv?.role).toBe(before.priv?.role);
    expect(after.pub?.phase).toBeDefined();
    expect(bob.hud.app.currentScreen()).toBe('game');
    // The reconnect snapshot is a restore, not a replay.
    expect(sounds.filter((s) => s.startsWith('bob:')).length).toBe(soundsBefore);
  }, 60_000);

  it('the host ends a running game from Settings with a confirmation; everyone returns to the lobby with the notice', async () => {
    const room = createRoomHarness();
    const clients = await seatTable(room, ['alice', 'bob', 'cara'], { infiltratorSide: 'ai', humanCount: 3, aiCount: 1 });
    await startGame(room, clients);
    await tick(room, clients, 2_000);
    const [host, guest] = clients as [RoomClient, RoomClient];
    expect(guest.hud.$('#end-game-controls').hidden).toBe(true);
    host.hud.click('#game-settings');
    expect(host.hud.$('#end-game-controls').hidden).toBe(false);
    host.hud.click('#end-game');
    expect(host.hud.$('#end-game-confirmation').hidden).toBe(false);
    host.hud.click('#cancel-end-game');
    expect(host.hud.$('#end-game-confirmation').hidden).toBe(true);
    host.hud.click('#end-game');
    host.hud.click('#confirm-end-game');
    expect((host.hud.$('#confirm-end-game') as HTMLButtonElement).disabled).toBe(true);
    await settle();
    for (const client of clients) {
      expect(client.hud.app.currentScreen()).toBe('lobby');
      expect(client.hud.$('#lobby-hint').textContent).toContain('The host ended the game.');
      expect(client.hud.$('#gameover').hidden).toBe(true);
    }
    expect(host.hud.$('#end-game-controls').hidden).toBe(true);
  }, 60_000);

  it('a 16-seat table renders every seat and plays to game over', async () => {
    const room = createRoomHarness();
    const labels = ['alice', 'bob', 'cara', 'dan'];
    const clients = await seatTable(room, labels, { infiltratorSide: 'humans', humanCount: 4, aiCount: 12, turnSeconds: 5, accuseSeconds: 5, voteSeconds: 5 });
    await startGame(room, clients);
    for (const client of clients) {
      expect(client.hud.$('#game').querySelectorAll('.table2d-seats .seat')).toHaveLength(16);
      client.hud.click('#identity-ok');
    }
    const log = await playToGameOver(room, clients, 8 * 3_600_000);
    expect(log.earlyRoleTag).toBe(false);
    expect(log.phases).toContain('blackout');
    expect(log.actions.get('order') ?? 0).toBeGreaterThan(0);
    for (const client of clients) expect(client.hud.$('#gameover').querySelectorAll('.reveal-table tbody tr')).toHaveLength(16);
  }, 180_000);
});
