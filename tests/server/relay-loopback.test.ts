// The relay topology end to end on loopback (build/09 "Optional distributed gateway and worker"):
// real browser sockets reach the gateway, which holds no rooms, and the worker's Runtime answers
// through the relay store. Covers the first frame after open, a two-player lobby, the planned
// 1012 refresh with a seat reclaim, a missing worker, and revocation by the owner.
import { describe, expect, it, onTestFinished } from 'vitest';
import { approvedUser, connectRaw, fetchTicket, openGameSocket, request, type GameSocket } from '../helpers/account-server.js';
import { startRelayServer, type RelayServer } from '../helpers/relay-server.js';
import { useTestServers } from '../helpers/server.js';
import { ticketSubprotocols } from '../../src/shared/access.js';

useTestServers();

async function open(relay: RelayServer, token: string): Promise<GameSocket> {
  const socket = await openGameSocket(relay, token);
  onTestFinished(() => {
    socket.close();
  });
  return socket;
}

describe('relay on loopback', () => {
  it('creates a room through the gateway and the worker, with the create sent at once after open', async () => {
    const relay = await startRelayServer();
    const ann = await open(relay, approvedUser(relay, 'ann'));
    ann.send({ t: 'create', name: 'Ann' });
    await ann.waitFor(() => ann.of('welcome').length === 1, 'welcome');
    const bob = await open(relay, approvedUser(relay, 'bob'));
    bob.send({ t: 'join', roomCode: ann.last('welcome')?.roomCode ?? '', name: 'Bob' });
    await ann.waitFor(() => ann.last('lobby')?.players.length === 2, 'two players in the lobby');
    expect(relay.runtime.stats()).toMatchObject({ rooms: 1, connections: 2 });
    expect(relay.gateway.size).toBe(2);
    // The gateway process itself holds no room runtime.
    expect(relay.server.handle.runtime).toBeUndefined();
  });

  it('refreshes a socket with 1012 and the browser reclaims the same seat with a new ticket', async () => {
    const relay = await startRelayServer({ gatewayLimits: { refreshMs: 1_500 } });
    const annToken = approvedUser(relay, 'ann');
    const ann = await open(relay, annToken);
    ann.send({ t: 'create', name: 'Ann' });
    await ann.waitFor(() => ann.of('welcome').length === 1, 'welcome');
    const welcome = ann.last('welcome');
    const bob = await open(relay, approvedUser(relay, 'bob'));
    bob.send({ t: 'join', roomCode: welcome?.roomCode ?? '', name: 'Bob' });
    await bob.waitFor(() => bob.of('welcome').length === 1, 'bob welcome');

    expect(await ann.waitForClose(5_000)).toEqual({ code: 1012, reason: 'Refreshing game connection.' });
    const again = await open(relay, annToken);
    again.send({
      t: 'join',
      roomCode: welcome?.roomCode ?? '',
      name: 'Ann',
      playerId: welcome?.playerId ?? '',
      reconnectToken: welcome?.reconnectToken ?? '',
    });
    await again.waitFor(() => again.of('welcome').length === 1, 'reclaim welcome');
    expect(again.last('welcome')).toEqual(welcome);
    // The seat, its order, and the host role survived the refresh (lobby grace), so the table is unchanged.
    await again.waitFor(() => again.last('lobby')?.players.length === 2, 'lobby after the reclaim');
    expect(again.last('lobby')?.players.map((player) => ({ name: player.name, isHost: player.isHost }))).toEqual([
      { name: 'Ann', isHost: true },
      { name: 'Bob', isHost: false },
    ]);
    expect(again.last('lobby')?.players[0]?.connected).toBe(true);
  });

  it('closes an admitted socket with 1013 when no worker holds the lease', async () => {
    const relay = await startRelayServer();
    relay.store.setLease(null);
    const token = approvedUser(relay, 'ann');
    const ticket = await fetchTicket(relay, token);
    const outcome = await connectRaw(relay, { protocols: ticketSubprotocols(ticket) });
    if (outcome.kind !== 'open') throw new Error(`expected an open socket, got ${JSON.stringify(outcome)}`);
    expect(await outcome.socket.waitForClose()).toEqual({ code: 1013, reason: 'The game server is temporarily unavailable. Reconnecting.' });
    const ready = await request(relay, 'GET', '/ready', { origin: null });
    expect(ready.status).toBe(503);
    expect(ready.json).toEqual({ status: 'unavailable', reason: 'worker_unavailable' });
  });

  it('a ticket works once: a replayed ticket is refused with 401', async () => {
    const relay = await startRelayServer();
    const ticket = await fetchTicket(relay, approvedUser(relay, 'ann'));
    const first = await connectRaw(relay, { protocols: ticketSubprotocols(ticket) });
    expect(first.kind).toBe('open');
    if (first.kind === 'open') onTestFinished(() => first.socket.close());
    const replay = await connectRaw(relay, { protocols: ticketSubprotocols(ticket) });
    expect(replay).toEqual({ kind: 'refused', status: 401 });
  });

  it('closes the account sockets with 4003 when the owner denies it, and leaves other players alone', async () => {
    const relay = await startRelayServer();
    const pat = await open(relay, approvedUser(relay, 'pat'));
    const quinn = await open(relay, approvedUser(relay, 'quinn'));
    const response = await request(relay, 'POST', '/api/auth/requests/user_pat', {
      token: relay.ownerToken,
      body: '{"decision":"denied"}',
    });
    expect(response.status).toBe(200);
    expect((await pat.waitForClose()).code).toBe(4003);
    expect(quinn.closed).toBeNull();
  });

  it('answers /ready with 200 while a worker holds the lease', async () => {
    const relay = await startRelayServer();
    const ready = await request(relay, 'GET', '/ready', { origin: null });
    expect(ready.status).toBe(200);
  });
});
