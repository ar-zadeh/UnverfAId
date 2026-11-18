import { describe, expect, it, onTestFinished } from 'vitest';
import { MAX_FRAME_BYTES, ticketSubprotocols } from '../../src/shared/access.js';
import {
  approvedUser,
  connectRaw,
  fetchTicket,
  openGameSocket,
  request,
  startAccountServer,
  type AccountServer,
  type GameSocket,
} from '../helpers/account-server.js';
import { openRawUpgrade } from '../helpers/raw-socket.js';
import { useTestServers } from '../helpers/server.js';

useTestServers();

async function open(a: AccountServer, token: string): Promise<GameSocket> {
  const socket = await openGameSocket(a, token);
  onTestFinished(() => {
    socket.close();
  });
  return socket;
}

async function refusedStatus(a: AccountServer, options: Parameters<typeof connectRaw>[1]): Promise<number | string> {
  const outcome = await connectRaw(a, options);
  if (outcome.kind === 'open') {
    outcome.socket.close();
    return 'open';
  }
  return outcome.kind === 'refused' ? outcome.status : outcome.message;
}

describe('WebSocket admission', () => {
  it('admits an approved account, negotiates only aah-game, and never echoes the ticket', async () => {
    const a = await startAccountServer();
    const token = approvedUser(a, 'pat');
    const ticket = await fetchTicket(a, token);
    const outcome = await connectRaw(a, { protocols: ticketSubprotocols(ticket) });
    expect(outcome.kind).toBe('open');
    if (outcome.kind !== 'open') {
      return;
    }
    onTestFinished(() => {
      outcome.socket.close();
    });
    expect(outcome.socket.ws.protocol).toBe('aah-game');
    outcome.socket.send({ t: 'ping' });
    await outcome.socket.waitFor(() => outcome.socket.of('pong').length === 1, 'pong');
    expect(outcome.socket.raw.join('')).not.toContain(ticket);
  });

  it('answers 401 for a missing, malformed, unknown, or reused ticket and for a ticket carried in the URL', async () => {
    const a = await startAccountServer();
    const token = approvedUser(a, 'pat');
    expect(await refusedStatus(a, { protocols: [] })).toBe(401);
    expect(await refusedStatus(a, { protocols: ['aah-game'] })).toBe(401);
    expect(await refusedStatus(a, { protocols: ['aah-game', 'ticket.short'] })).toBe(401);
    expect(await refusedStatus(a, { protocols: ticketSubprotocols('A'.repeat(43)) })).toBe(401);

    const ticket = await fetchTicket(a, token);
    expect(await refusedStatus(a, { path: `/ws?ticket=${ticket}`, protocols: [] })).toBe(401);
    // The URL did not spend it, so the header form still works once, and only once.
    expect(await refusedStatus(a, { protocols: ticketSubprotocols(ticket) })).toBe('open');
    expect(await refusedStatus(a, { protocols: ticketSubprotocols(ticket) })).toBe(401);
  });

  it('answers 403 for a wrong or missing Origin and spends the ticket either way', async () => {
    const a = await startAccountServer();
    const token = approvedUser(a, 'pat');
    for (const origin of ['https://evil.example', null, 'null']) {
      const ticket = await fetchTicket(a, token);
      expect(await refusedStatus(a, { protocols: ticketSubprotocols(ticket), origin }), String(origin)).toBe(403);
      expect(await refusedStatus(a, { protocols: ticketSubprotocols(ticket) }), 'retry').toBe(401);
    }
  });

  it('answers 404 for other paths, even with a valid ticket', async () => {
    const a = await startAccountServer();
    const token = approvedUser(a, 'pat');
    const ticket = await fetchTicket(a, token);
    expect(await refusedStatus(a, { path: '/other', protocols: ticketSubprotocols(ticket) })).toBe(404);
    expect(await refusedStatus(a, { path: '/ws/', protocols: ticketSubprotocols(ticket) })).toBe(404);
  });

  it('checks approval again when the ticket is used: 403 after a denial, 401 after a revoked session, 503 in an outage', async () => {
    const a = await startAccountServer();
    const denied = approvedUser(a, 'dee');
    const revoked = approvedUser(a, 'rev');
    const outage = approvedUser(a, 'out');
    const tickets = {
      denied: await fetchTicket(a, denied),
      revoked: await fetchTicket(a, revoked),
      outage: await fetchTicket(a, outage),
    };
    a.identity.setStatus('dee', 'denied');
    a.identity.revokeSession('rev');
    expect(await refusedStatus(a, { protocols: ticketSubprotocols(tickets.denied) })).toBe(403);
    expect(await refusedStatus(a, { protocols: ticketSubprotocols(tickets.revoked) })).toBe(401);
    a.identity.outage = true;
    expect(await refusedStatus(a, { protocols: ticketSubprotocols(tickets.outage) })).toBe(503);
  });

  it('answers 503 when verification does not finish inside the handshake deadline', async () => {
    const a = await startAccountServer({ handshakeDeadlineMs: 80 });
    const token = approvedUser(a, 'pat');
    const ticket = await fetchTicket(a, token);
    a.identity.delayMs = 1_000;
    expect(await refusedStatus(a, { protocols: ticketSubprotocols(ticket) })).toBe(503);
  });

  it('stops quietly when the raw socket closes while the checks run', async () => {
    const a = await startAccountServer();
    const token = approvedUser(a, 'pat');
    const ticket = await fetchTicket(a, token);
    a.identity.delayMs = 150;
    const raw = await openRawUpgrade({
      port: a.port,
      target: '/ws',
      headers: { Origin: a.origin, 'Sec-WebSocket-Protocol': ticketSubprotocols(ticket).join(', ') },
    });
    raw.destroy();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(a.runtime.stats().connections).toBe(0);
    expect((await request(a, 'GET', '/health', { origin: null })).status).toBe(200);
  });
});

describe('WebSocket frames', () => {
  it('answers non-JSON with Malformed message, a schema failure with Invalid message., and a binary frame as malformed', async () => {
    const a = await startAccountServer();
    const socket = await open(a, approvedUser(a, 'pat'));
    socket.send('not json');
    socket.send(JSON.stringify({ t: 'create', name: 'x', surprise: true }));
    socket.ws.send(Buffer.from('{"t":"ping"}'));
    await socket.waitFor(() => socket.of('error').length === 3, 'three errors');
    expect(socket.of('error').map((e) => e.message)).toEqual(['Malformed message', 'Invalid message.', 'Malformed message']);
    expect(socket.of('welcome')).toHaveLength(0);
  });

  it('accepts a frame of exactly 16,384 bytes and closes the socket with 1009 for one byte more', async () => {
    const a = await startAccountServer();
    const exact = '{"t":"ping"}'.padEnd(MAX_FRAME_BYTES, ' ');
    expect(Buffer.byteLength(exact)).toBe(MAX_FRAME_BYTES);
    const socket = await open(a, approvedUser(a, 'pat'));
    socket.send(exact);
    await socket.waitFor(() => socket.of('pong').length === 1, 'pong for the exact frame');

    const other = await open(a, approvedUser(a, 'quinn'));
    other.send(`${exact} `);
    expect((await other.waitForClose()).code).toBe(1009);
  });

  it('a pong answers the browser ping with the server clock', async () => {
    const a = await startAccountServer();
    const socket = await open(a, approvedUser(a, 'pat'));
    const before = Date.now();
    socket.send({ t: 'ping' });
    await socket.waitFor(() => socket.of('pong').length === 1, 'pong');
    expect(socket.last('pong')?.now).toBeGreaterThanOrEqual(before);
  });
});

describe('rooms over real sockets', () => {
  it('creates, joins, and broadcasts the lobby with private welcomes', async () => {
    const a = await startAccountServer();
    const alice = await open(a, approvedUser(a, 'alice'));
    const bob = await open(a, approvedUser(a, 'bob'));
    alice.send({ t: 'create', name: 'Alice' });
    await alice.waitFor(() => alice.of('welcome').length === 1, 'alice welcome');
    const welcome = alice.last('welcome');
    bob.send({ t: 'join', roomCode: welcome?.roomCode ?? '', name: 'Bob' });
    await bob.waitFor(() => bob.of('welcome').length === 1, 'bob welcome');
    await alice.waitFor(() => alice.last('lobby')?.players.length === 2, 'two players');

    const bobWelcome = bob.last('welcome');
    expect(alice.raw.join('\n')).not.toContain(bobWelcome?.reconnectToken ?? 'missing');
    expect(bob.raw.join('\n')).not.toContain(welcome?.reconnectToken ?? 'missing');
    expect(alice.last('lobby')?.youAreHost).toBe(true);
    expect(bob.last('lobby')?.youAreHost).toBe(false);
  });

  it('a newer tab takes the seat: the old socket closes with 4001 and the seat, order, and host role stay', async () => {
    const a = await startAccountServer();
    const aliceToken = approvedUser(a, 'alice');
    const alice = await open(a, aliceToken);
    const bob = await open(a, approvedUser(a, 'bob'));
    alice.send({ t: 'create', name: 'Alice' });
    await alice.waitFor(() => alice.of('welcome').length === 1, 'welcome');
    const welcome = alice.last('welcome');
    bob.send({ t: 'join', roomCode: welcome?.roomCode ?? '', name: 'Bob' });
    await bob.waitFor(() => bob.of('welcome').length === 1, 'bob welcome');

    const newTab = await open(a, aliceToken);
    newTab.send({
      t: 'join',
      roomCode: welcome?.roomCode ?? '',
      name: 'Alice',
      playerId: welcome?.playerId,
      reconnectToken: welcome?.reconnectToken,
    });
    await newTab.waitFor(() => newTab.of('welcome').length === 1, 'new tab welcome');
    expect(await alice.waitForClose()).toEqual({ code: 4001, reason: 'This session was opened in another tab.' });

    // The old tab's close event has run by now. The seat and the host role are still there.
    await new Promise((resolve) => setTimeout(resolve, 50));
    newTab.send({ t: 'config', config: { aiCount: 2 } });
    await bob.waitFor(() => bob.last('lobby')?.config.aiCount === 2, 'host config applied by the new tab');
    const lobby = bob.last('lobby');
    expect(lobby?.players.map((p) => ({ name: p.name, isHost: p.isHost, connected: p.connected }))).toEqual([
      { name: 'Alice', isHost: true, connected: true },
      { name: 'Bob', isHost: false, connected: true },
    ]);
  });
});

describe('ongoing authorization and liveness', () => {
  it('closes a live socket with 4003 as soon as the owner denies the account', async () => {
    const a = await startAccountServer();
    const pat = await open(a, approvedUser(a, 'pat'));
    const other = await open(a, approvedUser(a, 'quinn'));
    const response = await request(a, 'POST', '/api/auth/requests/user_pat', {
      token: a.ownerToken,
      body: '{"decision":"denied"}',
    });
    expect(response.status).toBe(200);
    expect((await pat.waitForClose()).code).toBe(4003);
    expect(other.closed).toBeNull();
  });

  it('a provider outage closes unverifiable sockets with recoverable 1013 and allows a fresh connection after recovery', async () => {
    const a = await startAccountServer({ reauthMs: 40 });
    const first = await open(a, approvedUser(a, 'first'));
    const token = approvedUser(a, 'steady');
    const steady = await open(a, token);
    a.identity.outage = true;
    expect((await first.waitForClose()).code).toBe(1013);
    expect((await steady.waitForClose()).code).toBe(1013);
    expect(a.runtime.stats().connections).toBe(0);
    a.identity.outage = false;
    const recovered = await open(a, token);
    recovered.send({ t: 'ping' });
    await recovered.waitFor(() => recovered.of('pong').length === 1, 'recovered pong');
  });

  it('the periodic live check closes a revoked session with 4003 while healthy sessions stay connected', async () => {
    const a = await startAccountServer({ reauthMs: 40 });
    const revoked = await open(a, approvedUser(a, 'rev'));
    const steady = await open(a, approvedUser(a, 'steady'));
    a.identity.revokeSession('rev');
    expect((await revoked.waitForClose()).code).toBe(4003);
    expect(steady.closed).toBeNull();
  });

  it('terminates a client that misses the protocol heartbeat, and keeps one that answers', async () => {
    const a = await startAccountServer({ heartbeatMs: 40 });
    const silentToken = approvedUser(a, 'silent');
    const silentTicket = await fetchTicket(a, silentToken);
    const silent = await connectRaw(a, { protocols: ticketSubprotocols(silentTicket), autoPong: false });
    const live = await open(a, approvedUser(a, 'live'));
    if (silent.kind !== 'open') {
      throw new Error('silent socket did not open');
    }
    onTestFinished(() => {
      silent.socket.close();
    });
    expect((await silent.socket.waitForClose()).code).toBe(1006);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(live.closed).toBeNull();
  });

  it('closing the server sends 1012 to every client and aborts the rooms', async () => {
    const a = await startAccountServer();
    const alice = await open(a, approvedUser(a, 'alice'));
    alice.send({ t: 'create', name: 'Alice' });
    await alice.waitFor(() => alice.of('welcome').length === 1, 'welcome');
    await a.server.close();
    expect((await alice.waitForClose()).code).toBe(1012);
    expect(a.runtime.stats().rooms).toBe(0);
  });

  it('waits for a client to finish its 1012 close handshake, and force-closes one that never answers', async () => {
    const a = await startAccountServer({ server: { shutdownTimeoutMs: 400 } });
    const quiet = await open(a, approvedUser(a, 'quiet'));
    quiet.send({ t: 'create', name: 'Quiet' });
    await quiet.waitFor(() => quiet.of('welcome').length === 1, 'welcome');
    // A client that stops reading never receives the close frame, so it never replies.
    (quiet.ws as unknown as { _socket: { pause(): void } })._socket.pause();
    const started = Date.now();
    const result = await a.server.close();
    expect(result.forced).toBe(true);
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(a.runtime.stats().rooms).toBe(0);
  });
});
