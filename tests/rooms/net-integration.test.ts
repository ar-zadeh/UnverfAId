import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { describe, expect, it, onTestFinished } from 'vitest';
import { NetClient, type NetStatus, type SocketLike, type StoredMembership } from '../../src/client/net.js';
import type { ServerMessage } from '../../src/shared/protocol.js';
import { approvedUser, openGameSocket, startAccountServer, type AccountServer } from '../helpers/account-server.js';
import { useTestServers } from '../helpers/server.js';

useTestServers();

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 3_000;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error(`timed out waiting for ${label}`);
    await delay(5);
  }
}

function browserClient(account: AccountServer, label: string, token: string) {
  const messages: ServerMessage[] = [];
  let status: NetStatus = 'idle';
  let stored: StoredMembership | null = null;
  const net = new NetClient({
    accountId: () => `user_${label}`,
    getToken: () => Promise.resolve(token),
    origin: account.origin,
    store: { load: () => stored, save: value => { stored = value; }, clear: () => { stored = null; } },
    fetch: (input, init) => fetch(new URL(String(input), account.origin), {
      ...init, headers: { ...init?.headers, Origin: account.origin },
    }),
    createSocket: (url, protocols) => {
      const ws = new WebSocket(url, protocols, { origin: account.origin });
      const adapter: SocketLike = {
        get readyState() { return ws.readyState; },
        send: data => ws.send(data),
        close: (code, reason) => ws.close(code, reason),
        onopen: null, onmessage: null, onclose: null, onerror: null,
      };
      ws.on('open', () => adapter.onopen?.());
      ws.on('message', data => adapter.onmessage?.({ data: data.toString() }));
      ws.on('close', code => adapter.onclose?.({ code }));
      ws.on('error', () => adapter.onerror?.());
      return adapter;
    },
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: handle => clearInterval(handle as ReturnType<typeof setInterval>),
    random: () => 0.5,
  }, { onMessage: message => messages.push(message), onStatus: value => { status = value; } });
  onTestFinished(() => net.close());
  const last = <T extends ServerMessage['t']>(type: T): Extract<ServerMessage, { t: T }> | undefined =>
    messages.filter((message): message is Extract<ServerMessage, { t: T }> => message.t === type).at(-1);
  return { net, last, status: () => status, stored: () => stored };
}

describe('browser networking over the authenticated room server', () => {
  it('ordinary close preserves recovery; deliberate Leave releases the seat and host immediately', async () => {
    const account = await startAccountServer({ runtime: { graceMs: 5_000 } });
    const aliceToken = approvedUser(account, 'alice');
    const alice = browserClient(account, 'alice', aliceToken);
    alice.net.send({ t: 'create', name: 'Alice' });
    alice.net.connect();
    await waitFor(() => alice.last('welcome') !== undefined, 'Alice welcome');
    const original = alice.stored();
    if (original === null) throw new Error('no original membership');
    const bob = await openGameSocket(account, approvedUser(account, 'bob'));
    onTestFinished(() => bob.close());
    bob.send({ t: 'join', roomCode: original.roomCode, name: 'Bob' });
    await bob.waitFor(() => bob.last('lobby')?.players.length === 2, 'two players');

    alice.net.close();
    await bob.waitFor(() => bob.last('lobby')?.players[0]?.connected === false, 'transport disconnect');
    expect(bob.last('lobby')?.youAreHost).toBe(false);
    expect(alice.stored()).toEqual(original);
    alice.net.connect();
    await bob.waitFor(() => bob.last('lobby')?.players[0]?.connected === true, 'host reclaim');
    expect(alice.stored()?.playerId).toBe(original.playerId);

    alice.net.leave();
    await bob.waitFor(() => bob.last('lobby')?.players.length === 1, 'explicit release without waiting for grace');
    expect(bob.last('lobby')?.youAreHost).toBe(true);
    expect(alice.stored()).toBeNull();
    alice.net.send({ t: 'join', roomCode: original.roomCode, name: 'Alice' });
    alice.net.connect();
    await waitFor(() => alice.stored() !== null, 'fresh seat after Leave');
    expect(alice.stored()?.playerId).not.toBe(original.playerId);
    expect(alice.last('lobby')?.youAreHost).toBe(false);
  });

  it('a missing target room preserves the original seat, credentials, and host actions', async () => {
    const account = await startAccountServer();
    const alice = browserClient(account, 'alice', approvedUser(account, 'alice'));
    alice.net.send({ t: 'create', name: 'Alice' });
    alice.net.connect();
    await waitFor(() => alice.last('welcome') !== undefined, 'welcome');
    const original = alice.stored();
    alice.net.send({ t: 'join', roomCode: 'ZZZZ', name: 'Alice' });
    await waitFor(() => alice.last('error')?.message === 'Room ZZZZ not found.', 'membership refusal');
    expect(alice.stored()).toEqual(original);
    expect(alice.net.isMembershipPending()).toBe(false);
    expect(alice.net.send({ t: 'config', config: { aiCount: 2 } })).toBe(true);
    await waitFor(() => alice.last('lobby')?.config.aiCount === 2, 'original host action');
    expect(alice.last('lobby')?.roomCode).toBe(original?.roomCode);
  });
});
