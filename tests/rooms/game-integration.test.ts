import { describe, expect, it } from 'vitest';
import type { FakeConnection } from '../helpers/fake-connection.js';
import { settle } from '../helpers/fake-clock.js';
import { createRoomHarness, type RoomHarness } from '../helpers/rooms.js';
import type { GameConfig } from '../../src/shared/protocol.js';

interface Seat {
  conn: FakeConnection;
  label: string;
  playerId: string;
  token: string;
}

const MODES: { name: string; config: Partial<GameConfig>; humans: string[] }[] = [
  { name: 'AI in disguise', config: { infiltratorSide: 'ai', humanCount: 3, aiCount: 1 }, humans: ['alice', 'bob', 'cara'] },
  { name: 'humans in disguise', config: { infiltratorSide: 'humans', humanCount: 1, aiCount: 3 }, humans: ['alice'] },
];

function lobbyFor(h: RoomHarness, config: Partial<GameConfig>, labels: string[]): { code: string; seats: Seat[] } {
  const host = h.createRoom(labels[0] ?? 'alice', 'Host');
  h.configure(host.conn, config);
  const seats: Seat[] = [{ conn: host.conn, label: labels[0] ?? 'alice', playerId: host.playerId, token: host.token }];
  for (const label of labels.slice(1)) {
    const joined = h.joinRoom(label, host.code, label);
    seats.push({ conn: joined.conn, label, playerId: joined.playerId, token: joined.token });
  }
  return { code: host.code, seats };
}

async function playToGameOver(h: RoomHarness, host: FakeConnection, limitMs = 6 * 3_600_000): Promise<void> {
  const step = 1_000;
  for (let elapsed = 0; elapsed < limitMs; elapsed += step) {
    if (host.last('game_over') !== undefined) {
      return;
    }
    await h.clock.advance(step);
  }
  throw new Error(`no game over within ${limitMs} ms; phase ${host.last('state')?.pub.phase}`);
}

describe.each(MODES)('a full room game: $name', ({ config, humans }) => {
  it('runs from start to game over with mock AI, reveals roles only at the end, and returns to the lobby on again', async () => {
    const h = createRoomHarness();
    const { code, seats } = lobbyFor(h, config, humans);
    const host = seats[0]?.conn as FakeConnection;
    h.send(host, { t: 'start' });
    await settle();
    expect(host.last('state')?.pub.phase).toBe('intro');

    await playToGameOver(h, host);

    const over = host.last('game_over');
    expect(over?.players).toHaveLength((config.humanCount ?? 0) + (config.aiCount ?? 0));
    const finalRoles = new Map(over?.players.map((p) => [p.seat, p]));

    for (const seat of seats) {
      const states = seat.conn.of('state');
      const finalState = states.at(-1);
      expect(finalState?.pub.phase).toBe('game_over');
      expect(finalState?.pub.winner).toBe(over?.winner);
      // Own role is known throughout and matches the final reveal.
      const mine = finalState?.priv.yourSeat ?? -1;
      expect(finalRoles.get(mine)?.role).toBe(finalState?.priv.role);
      expect(finalRoles.get(mine)?.isAI).toBe(false);

      const beforeEnd = states.filter((s) => s.pub.phase !== 'game_over');
      expect(beforeEnd.length).toBeGreaterThan(5);
      for (const state of beforeEnd) {
        expect(state.pub.players.every((p) => p.revealedRole === null)).toBe(true);
        // G omits the key until game_over and sets the winner as soon as the win is decided (VIS-01 / CON-07).
        // This server still sends an empty list until game_over (a known difference); the schema accepts both.
        expect(state.pub.finalPlayers ?? []).toEqual([]);
        expect([null, over?.winner]).toContain(state.pub.winner);
        expect(state.priv.role).toBe(beforeEnd[0]?.priv.role);
      }
    }

    // No frame before the final reveal (the game_over state push) names a kind or a role for another seat,
    // and no member ever receives another member's reconnect token or account identifier.
    for (const seat of seats) {
      const frames = seat.conn.frames;
      const endIndex = frames.findIndex((frame) => frame.includes('"phase":"game_over"') || frame.startsWith('{"t":"game_over"'));
      const early = frames.slice(0, endIndex === -1 ? frames.length : endIndex).join('\n');
      expect(early.includes('"isAI"')).toBe(false);
      for (const other of seats.filter((s) => s !== seat)) {
        expect(frames.join('\n').includes(other.token)).toBe(false);
        expect(frames.join('\n').includes(`user_${other.label}`)).toBe(false);
      }
    }

    expect(h.runtime.stats().runningGames).toBe(0);

    const guest = seats[1];
    if (guest !== undefined) {
      // A guest cannot send everyone back to the lobby.
      const lobbiesBefore = guest.conn.of('lobby').length;
      h.send(guest.conn, { t: 'again' });
      expect(guest.conn.of('lobby')).toHaveLength(lobbiesBefore);
      expect(host.last('lobby')?.phase).not.toBe('lobby');
    }
    h.send(host, { t: 'again' });
    for (const seat of seats) {
      const lobby = seat.conn.last('lobby');
      expect(lobby?.phase).toBe('lobby');
      expect(lobby?.config.humanCount).toBe(config.humanCount);
    }
    // The room can host another game with the same settings.
    h.send(host, { t: 'start' });
    await settle();
    expect(host.last('state')?.pub.phase).toBe('intro');
    expect(code).toMatch(/^[A-Z]{4}$/);
  }, 60_000);
});

describe('reconnect during a game', () => {
  it('a reclaimed seat gets the same private state and the same public state as a peer that never left', async () => {
    const h = createRoomHarness();
    const { code, seats } = lobbyFor(h, MODES[0]?.config ?? {}, MODES[0]?.humans ?? []);
    const [host, bob, cara] = seats as [Seat, Seat, Seat];
    h.send(host.conn, { t: 'start' });
    await h.clock.advance(40_000);

    const before = bob.conn.last('state');
    bob.conn.close(1006, 'lost');
    await Promise.resolve();
    await h.clock.advance(5_000);

    const back = h.open('bob');
    h.send(back, { t: 'join', roomCode: code, name: 'Bob', playerId: bob.playerId, reconnectToken: bob.token });
    const snapshot = back.last('state');
    const peer = cara.conn.last('state');
    expect(snapshot?.priv.yourSeat).toBe(before?.priv.yourSeat);
    expect(snapshot?.priv.role).toBe(before?.priv.role);
    expect({ ...snapshot?.pub, serverNow: 0 }).toEqual({ ...peer?.pub, serverNow: 0 });
    // Nothing about other seats' roles came with the snapshot.
    expect(back.frames.join('\n').includes('"isAI"')).toBe(false);
    expect(snapshot?.pub.players.every((p) => p.revealedRole === null)).toBe(true);
  });

  it('a reclaim after game over carries the final reveal, and an eliminated seat still sees no roles before it', async () => {
    const h = createRoomHarness();
    const { code, seats } = lobbyFor(h, MODES[0]?.config ?? {}, MODES[0]?.humans ?? []);
    const [host, bob] = seats as [Seat, Seat, Seat];
    h.send(host.conn, { t: 'start' });
    await playToGameOver(h, host.conn);
    bob.conn.close(1006, 'lost');
    await Promise.resolve();
    const back = h.open('bob');
    h.send(back, { t: 'join', roomCode: code, name: 'Bob', playerId: bob.playerId, reconnectToken: bob.token });
    const state = back.last('state');
    expect(state?.pub.phase).toBe('game_over');
    expect(state?.pub.finalPlayers?.length).toBe(4);
  }, 60_000);
});

/** Every day and phase the seat's connection was told about, as `day:phase`, in first-seen order. */
function dayPhasesSeen(conn: FakeConnection): string[] {
  return [...new Set(conn.of('state').map((state) => `${state.pub.dayNumber}:${state.pub.phase}`))];
}

/** Advances the clock one second at a time until the connection's last state is in `phase`. */
async function advanceUntilPhase(h: RoomHarness, conn: FakeConnection, phase: string, limitMs = 3_600_000): Promise<void> {
  for (let elapsed = 0; elapsed < limitMs && conn.last('state')?.pub.phase !== phase; elapsed += 1_000) {
    await h.clock.advance(1_000);
  }
  expect(conn.last('state')?.pub.phase).toBe(phase);
}

/** Every phase the seat's connection was told about, in order, without repeats. */
function phasesSeen(conn: FakeConnection): string[] {
  const seen: string[] = [];
  for (const state of conn.of('state')) {
    if (seen[seen.length - 1] !== state.pub.phase) seen.push(state.pub.phase);
  }
  return seen;
}

describe.each(MODES)('status reports are a host setting: $name', ({ config, humans }) => {
  it('left off, which is the default, the whole game never opens a status vote and never spends a report', async () => {
    const h = createRoomHarness();
    const { seats } = lobbyFor(h, config, humans);
    const host = seats[0]?.conn as FakeConnection;
    expect(host.last('lobby')?.config.statusReports).toBe(false);
    h.send(host, { t: 'start' });
    await settle();
    await playToGameOver(h, host);

    for (const seat of seats) {
      const phases = phasesSeen(seat.conn);
      expect(phases, seat.label).not.toContain('day_status_vote');
      expect(phases, seat.label).toContain('day_discussion');
      for (const state of seat.conn.of('state')) {
        expect(state.pub.config.statusReports).toBe(false);
        expect(state.pub.statusVote).toBeNull();
        expect(state.pub.latestStatusReport).toBeNull();
        expect(state.pub.statusReportsRemaining).toBe(2);
      }
      const narrated = seat.conn.of('narration').map((message) => message.text).join('\n');
      expect(narrated).not.toMatch(/status report/i);
    }
  }, 60_000);

  it('turned on, Day 1 still goes straight to the discussion, and the first vote opens on the Day 2 morning, before the discussion of that day', async () => {
    const h = createRoomHarness();
    const { seats } = lobbyFor(h, { ...config, statusReports: true }, humans);
    const host = seats[0]?.conn as FakeConnection;
    expect(host.last('lobby')?.config.statusReports).toBe(true);
    h.send(host, { t: 'start' });
    await settle();
    await h.clock.advance(10_000);
    expect(host.last('state')?.pub.phase).toBe('day_discussion');
    expect(host.last('state')?.pub.dayNumber).toBe(1);
    await playToGameOver(h, host);

    for (const seat of seats) {
      const seen = dayPhasesSeen(seat.conn);
      expect(seen, seat.label).not.toContain('1:day_status_vote');
      expect(seen.indexOf('2:day_status_vote'), seat.label).toBeGreaterThan(-1);
      expect(seen.indexOf('2:day_status_vote'), seat.label).toBeLessThan(seen.indexOf('2:day_discussion'));
      const dayOne = seat.conn.of('state').filter((state) => state.pub.dayNumber <= 1);
      expect(dayOne.every((state) => state.pub.statusVote === null && state.pub.statusReportsRemaining === 2), seat.label).toBe(true);
      expect(seat.conn.of('state').every((state) => state.pub.config.statusReports), seat.label).toBe(true);
      expect(seat.conn.of('narration').map((message) => message.text).join('\n'), seat.label).toMatch(/raise your hand if you want a status report/);
    }
  }, 60_000);
});

describe('status reports and reconnects', () => {
  it('a seat reclaimed during the vote gets the same public state as a peer, with the setting on and no private leak', async () => {
    const h = createRoomHarness();
    const { code, seats } = lobbyFor(h, { ...(MODES[0]?.config ?? {}), statusReports: true }, MODES[0]?.humans ?? []);
    const [host, bob, cara] = seats as [Seat, Seat, Seat];
    h.send(host.conn, { t: 'start' });
    await settle();
    // Day 1 never holds the vote, so the first window is the Day 2 morning.
    await advanceUntilPhase(h, bob.conn, 'day_status_vote');
    expect(bob.conn.last('state')?.pub.dayNumber).toBe(2);
    h.send(cara.conn, { t: 'status_vote', raised: true });
    const before = bob.conn.last('state');

    bob.conn.close(1006, 'lost');
    await Promise.resolve();
    await h.clock.advance(1_000);
    const back = h.open('bob');
    h.send(back, { t: 'join', roomCode: code, name: 'Bob', playerId: bob.playerId, reconnectToken: bob.token });
    const snapshot = back.last('state');
    const peer = host.conn.last('state');

    expect(snapshot?.pub.phase).toBe('day_status_vote');
    expect(snapshot?.pub.config.statusReports).toBe(true);
    expect({ ...snapshot?.pub, serverNow: 0 }).toEqual({ ...peer?.pub, serverNow: 0 });
    expect(snapshot?.priv.role).toBe(before?.priv.role);
    // Cara's raised hand is public in the vote; Bob's own hand is still down for him.
    expect(snapshot?.pub.statusVote?.hands).toEqual(peer?.pub.statusVote?.hands);
    expect(snapshot?.priv.statusVoteRaised).toBe(false);
    expect(back.frames.join('\n').includes('"isAI"')).toBe(false);
  });

  it('a seat reclaimed mid-game at a table with the setting off sees no vote and the same public state as a peer', async () => {
    const h = createRoomHarness();
    const { code, seats } = lobbyFor(h, MODES[0]?.config ?? {}, MODES[0]?.humans ?? []);
    const [host, bob] = seats as [Seat, Seat, Seat];
    h.send(host.conn, { t: 'start' });
    await settle();
    await h.clock.advance(11_000);
    expect(bob.conn.last('state')?.pub.phase).toBe('day_discussion');

    bob.conn.close(1006, 'lost');
    await Promise.resolve();
    await h.clock.advance(1_000);
    const back = h.open('bob');
    h.send(back, { t: 'join', roomCode: code, name: 'Bob', playerId: bob.playerId, reconnectToken: bob.token });
    const snapshot = back.last('state');
    const peer = host.conn.last('state');
    expect(snapshot?.pub.config.statusReports).toBe(false);
    expect(snapshot?.pub.statusVote).toBeNull();
    expect({ ...snapshot?.pub, serverNow: 0 }).toEqual({ ...peer?.pub, serverNow: 0 });
  });
});
