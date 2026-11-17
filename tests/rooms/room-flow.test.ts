import { describe, expect, it } from 'vitest';
import { createMockBrainFactory } from '../../src/server/agents/mock-brain.js';
import { LOBBY_GRACE_MS, cleanName, HOST_ENDED_NOTICE } from '../../src/server/room.js';
import { EMPTY_ROOM_MS, SWEEP_INTERVAL_MS } from '../../src/server/runtime.js';
import { ROOM_CODE_ALPHABET } from '../../src/shared/protocol.js';
import { mulberry32 } from '../../src/shared/random.js';
import { settle } from '../helpers/fake-clock.js';
import { createRoomHarness } from '../helpers/rooms.js';

/** Table of three humans (AI mode) so a game can start: 3 humans + 1 AI. */
function threePlayerLobby(options: Parameters<typeof createRoomHarness>[0] = {}) {
  const h = createRoomHarness(options);
  const host = h.createRoom('alice', 'Alice');
  h.configure(host.conn, { humanCount: 3, aiCount: 1 });
  const bob = h.joinRoom('bob', host.code, 'Bob');
  const cara = h.joinRoom('cara', host.code, 'Cara');
  return { h, host, bob, cara };
}

describe('rooms: create, join, and names', () => {
  it('creates a room with a four-letter code from the allowed alphabet and a private welcome', () => {
    const h = createRoomHarness();
    const { conn, code } = h.createRoom('alice');
    expect(code).toMatch(/^[A-Z]{4}$/);
    expect([...code].every((letter) => ROOM_CODE_ALPHABET.includes(letter))).toBe(true);
    expect(code).not.toMatch(/[IO]/);
    const lobby = conn.last('lobby');
    expect(lobby?.youAreHost).toBe(true);
    expect(lobby?.players).toEqual([
      { id: expect.any(String), name: 'alice', isHost: true, connected: true },
    ]);
    expect(lobby?.llmMode).toBe('mock');
  });

  it('cleans names to letters, digits, spaces, _ . \' - and cuts to 20 characters; empty becomes Player', () => {
    expect(cleanName(`  Zoë <b>"O'Neil"</b>_x.y-z  `)).toBe("Zoë bO'Neilb_x.y-z");
    expect(cleanName('!!!###')).toBe('Player');
    expect(cleanName('   ')).toBe('Player');
    expect(cleanName('a'.repeat(50))).toBe('a'.repeat(20));
    expect(cleanName("Zoë O'Neil-2.0_x")).toBe("Zoë O'Neil-2.0_x");
    expect(cleanName('<script>alert(1)</script>')).toBe('scriptalert1script');
  });

  it('joins with a trimmed upper-case code, lists players in join order, and gives each its own youAreHost', () => {
    const h = createRoomHarness();
    const host = h.createRoom('alice', 'Alice');
    const bob = h.joinRoom('bob', host.code, 'Bob');
    const hostLobby = host.conn.last('lobby');
    const bobLobby = bob.conn.last('lobby');
    expect(hostLobby?.players.map((p) => p.name)).toEqual(['Alice', 'Bob']);
    expect(hostLobby?.youAreHost).toBe(true);
    expect(bobLobby?.youAreHost).toBe(false);
    expect(bobLobby?.players.map((p) => p.isHost)).toEqual([true, false]);
  });

  it('answers a missing room, a started game, a second seat for one account, and a full room with the documented text', () => {
    const { h, host } = threePlayerLobby();
    const stranger = h.open('zed');
    h.send(stranger, { t: 'join', roomCode: 'ZZZZ', name: 'Zed' });
    expect(stranger.last('error')?.message).toBe('Room ZZZZ not found.');

    const duplicate = h.open('alice');
    h.send(duplicate, { t: 'join', roomCode: host.code, name: 'Alice again' });
    expect(duplicate.last('error')?.message).toBe(
      'Your account already has a seat at this table. Reconnect using your original tab.',
    );

    const late = h.open('dina');
    h.send(late, { t: 'join', roomCode: host.code, name: 'Dina' });
    expect(late.last('error')?.message).toBe(
      'This room is full (3 human players). Ask the host to raise the human-player limit.',
    );

    h.send(host.conn, { t: 'start' });
    const afterStart = h.open('eli');
    h.send(afterStart, { t: 'join', roomCode: host.code, name: 'Eli' });
    expect(afterStart.last('error')?.message).toBe('This game has already started.');
  });

  it('keeps the old membership when a create or join is rejected', () => {
    const h = createRoomHarness();
    const host = h.createRoom('alice');
    h.send(host.conn, { t: 'join', roomCode: 'ZZZZ', name: 'Alice' });
    expect(host.conn.last('error')?.message).toBe('Room ZZZZ not found.');
    // Still seated: a lobby control from this socket still works.
    h.configure(host.conn, { aiCount: 1 });
    expect(host.conn.last('lobby')?.config.aiCount).toBe(1);
  });
});

describe('rooms: credentials and privacy', () => {
  it('never sends a reconnect token or account id to anyone but the welcome owner', () => {
    const { h, host, bob, cara } = threePlayerLobby();
    const tokens = [host.token, bob.token, cara.token];
    for (const [conn, own] of [
      [host.conn, host.token],
      [bob.conn, bob.token],
      [cara.conn, cara.token],
    ] as const) {
      const text = conn.frames.join('\n');
      for (const token of tokens) {
        expect(text.includes(token), `token ${token} in frames of ${conn.id}`).toBe(token === own);
      }
      for (const label of ['alice', 'bob', 'cara']) {
        expect(text.includes(`user_${label}`)).toBe(false);
        expect(text.includes(`sess_${label}`)).toBe(false);
      }
    }
    for (const conn of [host.conn, bob.conn, cara.conn]) {
      for (const lobby of conn.of('lobby')) {
        for (const player of lobby.players) {
          expect(Object.keys(player).sort()).toEqual(['connected', 'id', 'isHost', 'name']);
        }
      }
    }
  });

  it('reclaims a seat with the same account, id and token, and sends welcome, lobby, and no other seat data', () => {
    const { h, host, bob } = threePlayerLobby();
    bob.conn.close(1006, 'lost');
    const back = h.open('bob');
    h.send(back, { t: 'join', roomCode: host.code, name: 'Bob', playerId: bob.playerId, reconnectToken: bob.token });
    expect(back.last('welcome')).toEqual({
      t: 'welcome',
      playerId: bob.playerId,
      roomCode: host.code,
      reconnectToken: bob.token,
    });
    expect(back.last('lobby')?.players.map((p) => p.name)).toEqual(['Alice', 'Bob', 'Cara']);
  });

  it('refuses a reclaim with a wrong token, a missing token, an unknown seat, or another account, and leaves the occupant bound', () => {
    const { h, host, bob } = threePlayerLobby();
    const attempts: [string, Record<string, string | undefined>][] = [
      ['Reconnect credentials are invalid. Return to the main menu to join a lobby.', { playerId: bob.playerId, reconnectToken: 'wrong' }],
      ['Reconnect credentials are invalid. Return to the main menu to join a lobby.', { playerId: bob.playerId }],
      ['Reconnect credentials are invalid. Return to the main menu to join a lobby.', { playerId: '11111111-1111-4111-8111-111111111111', reconnectToken: bob.token }],
      ['This seat belongs to another account.', { playerId: bob.playerId, reconnectToken: bob.token }],
    ];
    for (const [expected, creds] of attempts) {
      const attacker = h.open(expected.startsWith('This seat') ? 'mallory' : 'bob');
      h.send(attacker, { t: 'join', roomCode: host.code, name: 'X', ...creds } as never);
      expect(attacker.last('error')?.message).toBe(expected);
      expect(attacker.of('welcome')).toHaveLength(0);
    }
    // The real occupant was never closed or unbound: a host-only control still reaches the room.
    expect(bob.conn.closes).toEqual([]);
    h.send(bob.conn, { t: 'start' });
    expect(bob.conn.last('error')?.message).toBe('Only the host can start the game.');
  });

  it('join with a reconnect token but no player id is refused as invalid credentials', () => {
    const { h, host, bob } = threePlayerLobby();
    const attacker = h.open('bob');
    h.send(attacker, { t: 'join', roomCode: host.code, name: 'Bob', reconnectToken: bob.token });
    expect(attacker.last('error')?.message).toBe(
      'Reconnect credentials are invalid. Return to the main menu to join a lobby.',
    );
  });
});

describe('rooms: takeover (Q-05)', () => {
  it.each([
    ['asynchronous close event', false],
    ['synchronous close event', true],
  ])('a newer tab takes the seat with 4001 and the %s of the old socket removes nothing', async (_name, syncClose) => {
    const h = createRoomHarness();
    const host = h.createRoom('alice', 'Alice');
    // Re-open the host socket as the replaced one, with the requested close semantics.
    const oldTab = h.open('bob', { syncClose });
    h.send(oldTab, { t: 'join', roomCode: host.code, name: 'Bob' });
    const oldWelcome = oldTab.last('welcome');
    expect(oldWelcome).toBeDefined();

    const newTab = h.open('bob');
    h.send(newTab, {
      t: 'join',
      roomCode: host.code,
      name: 'Bob',
      playerId: oldWelcome?.playerId,
      reconnectToken: oldWelcome?.reconnectToken,
    });
    // Until its close event is processed, the replaced socket holds no seat.
    h.send(oldTab, { t: 'start' });
    if (!syncClose) {
      expect(oldTab.last('error')?.message).toBe('Join a room first.');
    }
    await Promise.resolve();

    expect(oldTab.closes).toEqual([{ code: 4001, reason: 'This session was opened in another tab.' }]);
    const lobby = newTab.last('lobby');
    expect(lobby?.players.map((p) => ({ name: p.name, connected: p.connected }))).toEqual([
      { name: 'Alice', connected: true },
      { name: 'Bob', connected: true },
    ]);
    // The old socket's close event ran, and the new tab still controls the seat.
    h.send(newTab, { t: 'start' });
    expect(newTab.last('error')?.message).toBe('Only the host can start the game.');
  });

  it('a takeover of the host seat keeps the host role and the room', async () => {
    const h = createRoomHarness();
    const host = h.createRoom('alice', 'Alice');
    h.joinRoom('bob', host.code, 'Bob');
    const newTab = h.open('alice', { syncClose: true });
    h.send(newTab, { t: 'join', roomCode: host.code, name: 'Alice', playerId: host.playerId, reconnectToken: host.token });
    await Promise.resolve();
    expect(newTab.last('lobby')?.youAreHost).toBe(true);
    expect(host.conn.closes[0]?.code).toBe(4001);
    expect(h.runtime.stats().rooms).toBe(1);
  });
});

describe('rooms: lobby recovery and host rules', () => {
  it('preserves the game host through a brief outage and cancels host transfer on reclaim', async () => {
    const { h, host, bob } = threePlayerLobby({ graceMs: 100 });
    h.send(host.conn, { t: 'start' });
    host.conn.close(1006, 'refresh');
    await settle();
    await h.clock.advance(99);
    expect(bob.conn.last('lobby')?.youAreHost).toBe(false);
    const back = h.open('alice');
    h.send(back, { t: 'join', roomCode: host.code, name: 'Alice', playerId: host.playerId, reconnectToken: host.token });
    await h.clock.advance(100);
    expect(back.last('lobby')?.youAreHost).toBe(true);
    expect(back.last('state')?.priv.yourSeat).not.toBeNull();
    h.send(back, { t: 'end_game' });
    expect(bob.conn.last('lobby')?.phase).toBe('lobby');
    h.runtime.shutdown();
  });

  it('transfers game host after grace while retaining the old host seat for authenticated reclaim', async () => {
    const { h, host, bob } = threePlayerLobby({ graceMs: 100 });
    h.send(host.conn, { t: 'start' });
    host.conn.close(1006, 'gone');
    await settle();
    await h.clock.advance(100);
    expect(bob.conn.last('lobby')?.youAreHost).toBe(true);
    expect(bob.conn.last('lobby')?.players).toHaveLength(3);
    const back = h.open('alice');
    h.send(back, { t: 'join', roomCode: host.code, name: 'Alice', playerId: host.playerId, reconnectToken: host.token });
    expect(back.last('welcome')?.playerId).toBe(host.playerId);
    expect(back.last('lobby')?.youAreHost).toBe(false);
    h.send(bob.conn, { t: 'end_game' });
    expect(bob.conn.last('lobby')?.phase).toBe('lobby');
    h.runtime.shutdown();
  });

  it('an explicit move to another room transfers game host immediately without exposing roles', async () => {
    const { h, host, bob } = threePlayerLobby();
    h.send(host.conn, { t: 'start' });
    const elsewhere = h.createRoom('dina', 'Dina');
    h.send(host.conn, { t: 'join', roomCode: elsewhere.code, name: 'Alice' });
    expect(bob.conn.last('lobby')?.youAreHost).toBe(true);
    expect(bob.conn.last('lobby')?.players.find(p => p.id === host.playerId)?.connected).toBe(false);
    h.send(bob.conn, { t: 'end_game' });
    expect(bob.conn.last('lobby')?.phase).toBe('lobby');
    expect(bob.conn.of('game_over')).toHaveLength(0);
    expect(bob.conn.last('notice')?.text).toBe(HOST_ENDED_NOTICE);
    // build/07 section 6.11: the lobby comes first, then the notice, so the notice lands in the lobby hint.
    const kinds = bob.conn.messages().map(m => (m.t === 'lobby' ? `lobby:${m.phase ?? ''}` : m.t === 'notice' ? `notice:${m.text}` : m.t));
    expect(kinds.lastIndexOf('lobby:lobby')).toBeLessThan(kinds.lastIndexOf(`notice:${HOST_ENDED_NOTICE}`));
    h.runtime.shutdown();
  });

  it('lets a returning player host when everyone disconnected and the game host grace expired', async () => {
    const { h, host, bob, cara } = threePlayerLobby({ graceMs: 100 });
    h.send(host.conn, { t: 'start' });
    for (const member of [host, bob, cara]) member.conn.close(1006, 'lost');
    await settle();
    await h.clock.advance(100);
    const back = h.open('bob');
    h.send(back, { t: 'join', roomCode: host.code, name: 'Bob', playerId: bob.playerId, reconnectToken: bob.token });
    expect(back.last('lobby')?.youAreHost).toBe(true);
    h.send(back, { t: 'end_game' });
    expect(back.last('lobby')?.phase).toBe('lobby');
    h.runtime.shutdown();
  });

  it('keeps a dropped lobby seat, its order, and the host role through the grace period', async () => {
    const h = createRoomHarness();
    const host = h.createRoom('alice', 'Alice');
    const bob = h.joinRoom('bob', host.code, 'Bob');
    host.conn.close(1006, 'refresh');
    await Promise.resolve();
    await h.clock.advance(LOBBY_GRACE_MS - 1);

    const lobby = bob.conn.last('lobby');
    expect(lobby?.players.map((p) => ({ name: p.name, host: p.isHost, connected: p.connected }))).toEqual([
      { name: 'Alice', host: true, connected: false },
      { name: 'Bob', host: false, connected: true },
    ]);

    const back = h.open('alice');
    h.send(back, { t: 'join', roomCode: host.code, name: 'Alice', playerId: host.playerId, reconnectToken: host.token });
    await h.clock.advance(LOBBY_GRACE_MS * 2);
    expect(back.last('lobby')?.players.map((p) => p.name)).toEqual(['Alice', 'Bob']);
    expect(back.last('lobby')?.youAreHost).toBe(true);
  });

  it('releases the seat after the grace period and hands the host to the first connected player in join order', async () => {
    const h = createRoomHarness();
    const host = h.createRoom('alice', 'Alice');
    h.joinRoom('bob', host.code, 'Bob');
    const cara = h.joinRoom('cara', host.code, 'Cara');
    host.conn.close(1006, 'gone');
    await Promise.resolve();
    await h.clock.advance(LOBBY_GRACE_MS);

    const lobby = cara.conn.last('lobby');
    expect(lobby?.players.map((p) => ({ name: p.name, host: p.isHost }))).toEqual([
      { name: 'Bob', host: true },
      { name: 'Cara', host: false },
    ]);
    expect(lobby?.youAreHost).toBe(false);
    // The expired seat cannot be reclaimed.
    const late = h.open('alice');
    h.send(late, { t: 'join', roomCode: host.code, name: 'Alice', playerId: host.playerId, reconnectToken: host.token });
    expect(late.last('error')?.message).toBe(
      'Reconnect credentials are invalid. Return to the main menu to join a lobby.',
    );
  });

  it('a joining player never takes the host role while the host reconnects', async () => {
    const h = createRoomHarness();
    const host = h.createRoom('alice', 'Alice');
    host.conn.close(1006, 'refresh');
    await Promise.resolve();
    const bob = h.joinRoom('bob', host.code, 'Bob');
    expect(bob.conn.last('lobby')?.players.map((p) => p.isHost)).toEqual([true, false]);
    expect(bob.conn.last('lobby')?.youAreHost).toBe(false);
  });

  it('an explicit leave (joining another room) releases the lobby seat at once and transfers the host', () => {
    const h = createRoomHarness();
    const host = h.createRoom('alice', 'Alice');
    const bob = h.joinRoom('bob', host.code, 'Bob');
    const other = h.createRoom('zed', 'Zed');
    h.send(host.conn, { t: 'join', roomCode: other.code, name: 'Alice' });
    expect(host.conn.last('welcome')?.roomCode).toBe(other.code);
    const lobby = bob.conn.last('lobby');
    expect(lobby?.players.map((p) => p.name)).toEqual(['Bob']);
    expect(lobby?.youAreHost).toBe(true);
  });

  it('only the host changes the config, the table size follows the seated players, and models stay empty in mock mode', () => {
    const h = createRoomHarness();
    const host = h.createRoom('alice', 'Alice');
    const bob = h.joinRoom('bob', host.code, 'Bob');
    h.configure(bob.conn, { aiCount: 3 });
    expect(host.conn.last('lobby')?.config.aiCount).toBe(2);

    h.configure(host.conn, { infiltratorSide: 'humans', humanCount: 1, aiModels: ['some-model'] });
    // Two humans are seated, so humanCount rises from 1 to 2 and the AI count is re-suggested (2 x 3).
    const config = host.conn.last('lobby')?.config;
    expect(config?.infiltratorSide).toBe('humans');
    expect(config?.humanCount).toBe(2);
    expect(config?.aiCount).toBe(6);
    expect(config?.aiModels).toEqual([]);
  });

  it('ignores a config change that would leave more connected humans than the side allows', () => {
    const h = createRoomHarness();
    const host = h.createRoom('alice', 'Alice');
    h.configure(host.conn, { humanCount: 8, aiCount: 1 });
    for (const label of ['b', 'c', 'd', 'e', 'f', 'g', 'h']) {
      h.joinRoom(label, host.code);
    }
    const before = host.conn.last('lobby')?.config;
    expect(before?.humanCount).toBe(8);
    h.configure(host.conn, { infiltratorSide: 'humans' });
    expect(host.conn.last('lobby')?.config).toEqual(before);
  });

  it('status reports start off in the lobby, only the host turns them on, and other edits keep the choice', () => {
    const h = createRoomHarness();
    const host = h.createRoom('alice', 'Alice');
    const bob = h.joinRoom('bob', host.code, 'Bob');
    expect(host.conn.last('lobby')?.config.statusReports).toBe(false);
    expect(bob.conn.last('lobby')?.config.statusReports).toBe(false);

    h.configure(bob.conn, { statusReports: true });
    expect(host.conn.last('lobby')?.config.statusReports).toBe(false);

    h.configure(host.conn, { statusReports: true });
    expect(host.conn.last('lobby')?.config.statusReports).toBe(true);
    expect(bob.conn.last('lobby')?.config.statusReports).toBe(true);

    h.configure(host.conn, { turnSeconds: 40 });
    expect(host.conn.last('lobby')?.config.statusReports).toBe(true);
    expect(host.conn.last('lobby')?.config.turnSeconds).toBe(40);

    // A value that is not a boolean is refused by the wire schema and changes nothing.
    h.send(host.conn, JSON.parse('{"t":"config","config":{"statusReports":"no"}}') as never);
    expect(host.conn.last('error')?.message).toBe('Invalid message.');
    expect(host.conn.last('lobby')?.config.statusReports).toBe(true);

    h.configure(host.conn, { statusReports: false });
    expect(host.conn.last('lobby')?.config.statusReports).toBe(false);
  });
});

describe('rooms: start, end, and return to the lobby', () => {
  it('refuses a start from a non-host, with the host count wrong, or with an invalid table', () => {
    const h = createRoomHarness();
    const host = h.createRoom('alice', 'Alice');
    const bob = h.joinRoom('bob', host.code, 'Bob');
    h.send(bob.conn, { t: 'start' });
    expect(bob.conn.last('error')?.message).toBe('Only the host can start the game.');

    h.send(host.conn, { t: 'start' });
    expect(host.conn.last('error')?.message).toBe('Waiting for 2 more human players.');

    h.configure(host.conn, { humanCount: 3, aiCount: 1 });
    h.joinRoom('cara', host.code);
    h.configure(host.conn, { aiCount: 3 });
    h.send(host.conn, { t: 'start' });
    expect(host.conn.last('error')?.message).toBe(
      'Humans must outnumber the AI, or the machines win before anyone types a word.',
    );
  });

  it('starts a valid table, tells everyone the phase in the lobby message, and pushes state to every member', async () => {
    const { h, host, bob, cara } = threePlayerLobby();
    h.send(host.conn, { t: 'start' });
    await settle();
    for (const member of [host, bob, cara]) {
      expect(member.conn.last('lobby')?.phase).toBe('intro');
      const state = member.conn.last('state');
      expect(state?.pub.phase).toBe('intro');
      expect(state?.priv.yourSeat).not.toBeNull();
    }
    expect(h.runtime.stats().runningGames).toBe(1);
  });

  it('drops a lobby seat that expired before the start, so the table fills with a new player', async () => {
    const h = createRoomHarness();
    const host = h.createRoom('alice', 'Alice');
    h.configure(host.conn, { humanCount: 3, aiCount: 1 });
    const bob = h.joinRoom('bob', host.code, 'Bob');
    h.joinRoom('cara', host.code, 'Cara');
    bob.conn.close(1006, 'drop');
    await Promise.resolve();

    // Bob holds a seat in grace, so the table is not complete.
    h.send(host.conn, { t: 'start' });
    expect(host.conn.last('error')?.message).toBe('Waiting for 1 more human player.');

    await h.clock.advance(LOBBY_GRACE_MS);
    const dina = h.joinRoom('dina', host.code, 'Dina');
    h.send(host.conn, { t: 'start' });
    await settle();
    expect(dina.conn.last('state')?.pub.phase).toBe('intro');
    expect(host.conn.last('lobby')?.players.map((p) => p.name)).toEqual(['Alice', 'Cara', 'Dina']);
  });
  it('end_game aborts the game, tells everyone, returns to the lobby, and drops disconnected seats without shrinking the table', async () => {
    const { h, host, bob, cara } = threePlayerLobby();
    h.send(host.conn, { t: 'start' });
    cara.conn.close(1006, 'lost');
    await Promise.resolve();
    h.send(bob.conn, { t: 'end_game' });
    expect(bob.conn.last('error')?.message).toBe('Only the host can end the game.');

    h.send(host.conn, { t: 'end_game' });
    for (const member of [host, bob]) {
      const notice = member.conn.of('notice').at(-1);
      expect(notice).toEqual({ t: 'notice', text: HOST_ENDED_NOTICE, level: 'info' });
      expect(member.conn.last('lobby')?.phase).toBe('lobby');
    }
    const lobby = host.conn.last('lobby');
    expect(lobby?.players.map((p) => p.name)).toEqual(['Alice', 'Bob']);
    expect(lobby?.config.humanCount).toBe(3);
    expect(h.runtime.stats().runningGames).toBe(0);
  });

  it('an aborted game publishes nothing into the next game of the same room', async () => {
    const { h, host, bob, cara } = threePlayerLobby();
    const members = [host, bob, cara];
    h.send(host.conn, { t: 'start' });
    await settle();
    h.send(host.conn, { t: 'end_game' });
    h.send(host.conn, { t: 'start' });
    await settle();
    const seatsAtSecondStart = members.map((m) => m.conn.last('state')?.priv.yourSeat);
    const marks = members.map((m) => m.conn.of('state').length);

    await h.clock.advance(45_000);

    // Every state after the second start belongs to the second game: one seat per member throughout.
    members.forEach((m, index) => {
      const later = m.conn.of('state').slice(marks[index]);
      expect(later.length).toBeGreaterThan(0);
      expect(new Set(later.map((s) => s.priv.yourSeat))).toEqual(new Set([seatsAtSecondStart[index]]));
    });
    expect(h.runtime.stats().runningGames).toBe(1);
  });
  it('only the host sends again after game over, and ignores it before', () => {
    const { h, host, bob } = threePlayerLobby();
    h.send(host.conn, { t: 'start' });
    h.send(host.conn, { t: 'again' });
    expect(host.conn.last('lobby')?.phase).toBe('intro');
    h.send(bob.conn, { t: 'again' });
    expect(bob.conn.last('lobby')?.phase).toBe('intro');
  });

  it('a mid-game reclaim gets welcome, lobby, and its own state snapshot', async () => {
    const { h, host, bob } = threePlayerLobby();
    h.send(host.conn, { t: 'start' });
    const before = bob.conn.last('state');
    bob.conn.close(1006, 'lost');
    await Promise.resolve();
    await h.clock.advance(LOBBY_GRACE_MS * 3);
    const back = h.open('bob');
    h.send(back, { t: 'join', roomCode: host.code, name: 'Bob', playerId: bob.playerId, reconnectToken: bob.token });
    const state = back.last('state');
    expect(state?.priv.yourSeat).toBe(before?.priv.yourSeat);
    expect(state?.priv.role).toBe(before?.priv.role);
    expect(back.frames.map((f) => (JSON.parse(f) as { t: string }).t).slice(0, 3)).toEqual(['welcome', 'lobby', 'state']);
  });

  it('routes game messages only from the seat\'s current socket', () => {
    const { h, host, bob } = threePlayerLobby();
    h.send(host.conn, { t: 'start' });
    const stranger = h.open('mallory');
    h.send(stranger, { t: 'status_vote', raised: true });
    expect(stranger.last('error')?.message).toBe('Join a room first.');
    h.send(bob.conn, { t: 'ping' });
    expect(bob.conn.last('pong')?.now).toBe(h.clock.now());
  });
});

describe('rooms: validation at the socket boundary', () => {
  it('answers a non-JSON frame with Malformed message and a schema failure with Invalid message., changing nothing', () => {
    const { h, host } = threePlayerLobby();
    const before = host.conn.frames.length;
    h.runtime.receive(host.conn, 'not json');
    h.runtime.receive(host.conn, JSON.stringify({ t: 'create', name: 'x', extra: 1 }));
    h.runtime.receive(host.conn, JSON.stringify({ t: 'say', text: 'x'.repeat(4001) }));
    const errors = host.conn.frames.slice(before).map((f) => JSON.parse(f) as { t: string; message: string });
    expect(errors).toEqual([
      { t: 'error', message: 'Malformed message' },
      { t: 'error', message: 'Invalid message.' },
      { t: 'error', message: 'Invalid message.' },
    ]);
    expect(host.conn.last('lobby')?.players).toHaveLength(3);
  });

  it('reserved fields stay inert: say.pointAt and gesture.targetSeat are accepted and discarded', () => {
    const { h, host } = threePlayerLobby();
    h.send(host.conn, { t: 'start' });
    const before = host.conn.frames.length;
    h.runtime.receive(host.conn, JSON.stringify({ t: 'gesture', kind: 'thumbs_up', targetSeat: 1 }));
    h.runtime.receive(host.conn, JSON.stringify({ t: 'say', text: 'hello', pointAt: 2 }));
    const types = host.conn.frames.slice(before).map((f) => (JSON.parse(f) as { t: string; message?: string }).message);
    expect(types).not.toContain('Invalid message.');
  });
});

describe('rooms: empty rooms and shutdown', () => {
  it('destroys a room two minutes after the last human disconnects, checked every 30 seconds', async () => {
    const h = createRoomHarness();
    const a = h.createRoom('alice', 'Alice');
    a.conn.close(1006, 'gone');
    await Promise.resolve();
    expect(h.runtime.stats().rooms).toBe(1);

    await h.clock.advance(EMPTY_ROOM_MS - SWEEP_INTERVAL_MS);
    expect(h.runtime.stats().rooms).toBe(1);
    await h.clock.advance(SWEEP_INTERVAL_MS);
    expect(h.runtime.stats().rooms).toBe(0);
  });

  it('a reconnect before removal clears the empty marker; the room goes two minutes after the next emptying', async () => {
    const { h, host, bob, cara } = threePlayerLobby();
    h.send(host.conn, { t: 'start' });
    for (const member of [host, bob, cara]) {
      member.conn.close(1006, 'gone');
    }
    await Promise.resolve();
    await h.clock.advance(EMPTY_ROOM_MS - SWEEP_INTERVAL_MS);
    expect(h.runtime.stats()).toMatchObject({ rooms: 1, runningGames: 1 });

    const back = h.open('alice');
    h.send(back, { t: 'join', roomCode: host.code, name: 'Alice', playerId: host.playerId, reconnectToken: host.token });
    await h.clock.advance(EMPTY_ROOM_MS * 2);
    expect(h.runtime.stats()).toMatchObject({ rooms: 1, runningGames: 1 });

    back.close(1006, 'gone again');
    await Promise.resolve();
    await h.clock.advance(EMPTY_ROOM_MS);
    expect(h.runtime.stats()).toMatchObject({ rooms: 0, runningGames: 0 });
  });
  it('stops scheduling AI work when no human is connected (control: the same game with humans connected makes calls)', async () => {
    async function countCalls(disconnect: boolean): Promise<number> {
      let calls = 0;
      const h = createRoomHarness({
        emptyRoomMs: 3_600_000,
        services: {
          brainFactory: (identity, config, table, model) => {
            const inner = createMockBrainFactory(mulberry32(3), { challenges: config.challenges })(identity, config, table, model);
            return new Proxy(inner, {
              get(target, prop, receiver) {
                const value = Reflect.get(target, prop, receiver) as unknown;
                if (typeof value !== 'function') {
                  return value;
                }
                return (...args: unknown[]) => {
                  calls += 1;
                  return (value as (...a: unknown[]) => unknown).apply(target, args);
                };
              },
            });
          },
        },
      });
      const host = h.createRoom('alice', 'Alice');
      h.configure(host.conn, { humanCount: 3, aiCount: 1 });
      const bob = h.joinRoom('bob', host.code);
      const cara = h.joinRoom('cara', host.code);
      h.send(host.conn, { t: 'start' });
      if (disconnect) {
        for (const member of [host.conn, bob.conn, cara.conn]) {
          member.close(1006, 'gone');
        }
        await Promise.resolve();
      }
      await h.clock.advance(400_000);
      return calls;
    }

    expect(await countCalls(false)).toBeGreaterThan(0);
    expect(await countCalls(true)).toBe(0);
  });
  it('shutdown aborts every game, closes every socket with 1012, and refuses new sockets', () => {
    const { h, host, bob, cara } = threePlayerLobby();
    h.send(host.conn, { t: 'start' });
    h.runtime.shutdown();
    for (const member of [host, bob, cara]) {
      expect(member.conn.closes).toEqual([{ code: 1012, reason: 'Server restarting' }]);
    }
    expect(h.runtime.stats().rooms).toBe(0);
    expect(h.runtime.stats().runningGames).toBe(0);
    const late = h.open('late');
    expect(late.closes[0]?.code).toBe(1012);
    h.runtime.shutdown();
  });

  it('closeUser closes every socket of an account at once; the lobby seat stays for the grace period', () => {
    const h = createRoomHarness();
    const host = h.createRoom('alice', 'Alice');
    const bob = h.joinRoom('bob', host.code, 'Bob');
    expect(h.runtime.closeUser('user_bob', 4003, 'Sign-in or approval required')).toBe(1);
    expect(bob.conn.closes).toEqual([{ code: 4003, reason: 'Sign-in or approval required' }]);
    expect(host.conn.last('lobby')?.players.map((p) => ({ name: p.name, connected: p.connected }))).toEqual([
      { name: 'Alice', connected: true },
      { name: 'Bob', connected: false },
    ]);
  });
});
