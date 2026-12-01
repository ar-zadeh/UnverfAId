import { describe, expect, it } from 'vitest';
import {
  BACKOFF_CAP_MS,
  MAX_CONSECUTIVE_FAILURES,
  NetClient,
  SILENT_REFRESH_GRACE_MS,
  STABLE_AFTER_MS,
  backoffDelay,
  createMembershipStore,
  type MembershipStore,
  type NetDeps,
  type NetStatus,
  type SocketLike,
  type StoredMembership,
} from '../../src/client/net.js';
import type { ClientMessage, ServerMessage } from '../../src/shared/protocol.js';
import { PLANNED_REFRESH_REASON, ROOM_LEAVE_REASON, type AccessStatus } from '../../src/shared/access.js';
import { createFakeClock, settle } from '../helpers/fake-clock.js';
import type { Timer } from '../../src/server/services.js';

const TICKET_A = 'A'.repeat(43);
const PLAYER_ID = '11111111-1111-4111-8111-111111111111';

class FakeSocket implements SocketLike {
  readyState = 0;
  sent: string[] = [];
  closedWith: { code?: number; reason?: string } | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number; reason?: string }) => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(
    readonly url: string,
    readonly protocols: string[],
  ) {}

  send(data: string): void {
    this.sent.push(data);
  }
  close(code?: number, reason?: string): void {
    this.closedWith = { code, reason };
    this.readyState = 3;
  }
  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(message: ServerMessage | string): void {
    this.onmessage?.({ data: typeof message === 'string' ? message : JSON.stringify(message) });
  }
  loseWith(code: number, reason = ''): void {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }
  sentTypes(): string[] {
    return this.sent.map((frame) => (JSON.parse(frame) as { t: string }).t);
  }
  sentMessages(): ClientMessage[] {
    return this.sent.map((frame) => JSON.parse(frame) as ClientMessage);
  }
}

function memoryStore(initial: StoredMembership | null = null): MembershipStore & { value: StoredMembership | null } {
  const store = {
    value: initial,
    load: () => store.value,
    save: (membership: StoredMembership) => {
      store.value = membership;
    },
    clear: () => {
      store.value = null;
    },
  };
  return store;
}

interface Setup {
  net: NetClient;
  clock: ReturnType<typeof createFakeClock>;
  sockets: FakeSocket[];
  tickets: { count: number; urls: string[]; tokens: string[] };
  requests: string[];
  statuses: NetStatus[];
  messages: ServerMessage[];
  store: ReturnType<typeof memoryStore>;
  controls: {
    account: string | null;
    token: string | null;
    ticketStatus: number;
    ticketThrows: boolean;
    sessionStatus: number;
    accessStatus: AccessStatus;
    random: number;
    pendingTicket: { release(): void } | null;
    holdTickets: boolean;
  };
}

function setup(options: { origin?: string; stored?: StoredMembership | null } = {}): Setup {
  const clock = createFakeClock(1_000_000);
  const sockets: FakeSocket[] = [];
  const statuses: NetStatus[] = [];
  const messages: ServerMessage[] = [];
  const store = memoryStore(options.stored ?? null);
  const tickets = { count: 0, urls: [] as string[], tokens: [] as string[] };
  const requests: string[] = [];
  const controls: Setup['controls'] = {
    account: 'user_pat',
    token: 'jwt-1',
    ticketStatus: 200,
    ticketThrows: false,
    sessionStatus: 200,
    accessStatus: 'approved',
    random: 0.5,
    pendingTicket: null,
    holdTickets: false,
  };
  const intervals = new Map<number, { cancelled: boolean }>();
  let nextInterval = 0;

  const deps: NetDeps = {
    accountId: () => controls.account,
    getToken: () => Promise.resolve(controls.token),
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push(`${init?.method ?? 'GET'} ${String(input)}`);
      if (String(input) === '/api/auth/session') {
        return new Response(JSON.stringify({
          userId: controls.account, sessionId: 'sess_fixture', email: 'pat@example.test',
          status: controls.accessStatus, isOwner: false, requested: true, notified: true,
        }), { status: controls.sessionStatus });
      }
      tickets.count += 1;
      tickets.urls.push(String(input));
      tickets.tokens.push(String((init?.headers as Record<string, string> | undefined)?.Authorization));
      if (controls.holdTickets) {
        await new Promise<void>((resolve) => {
          controls.pendingTicket = { release: resolve };
        });
      }
      if (controls.ticketThrows) {
        throw new TypeError('network down');
      }
      const ticket = String.fromCharCode(65 + (tickets.count % 26)).repeat(43);
      return new Response(JSON.stringify({ ticket }), { status: controls.ticketStatus });
    }) as typeof fetch,
    createSocket: (url, protocols) => {
      const socket = new FakeSocket(url, protocols);
      sockets.push(socket);
      return socket;
    },
    origin: options.origin ?? 'http://localhost:5173',
    store,
    setTimeout: (fn, ms) => clock.after(ms, fn),
    clearTimeout: (handle) => {
      (handle as Timer).cancel();
    },
    setInterval: (fn, ms) => {
      const id = (nextInterval += 1);
      const state = { cancelled: false };
      intervals.set(id, state);
      const arm = (): void => {
        clock.after(ms, () => {
          if (!state.cancelled) {
            fn();
            arm();
          }
        });
      };
      arm();
      return id;
    },
    clearInterval: (handle) => {
      const state = intervals.get(handle as number);
      if (state !== undefined) {
        state.cancelled = true;
      }
    },
    random: () => controls.random,
  };
  const net = new NetClient(deps, {
    onMessage: (message) => messages.push(message),
    onStatus: (status) => statuses.push(status),
  });
  return { net, clock, sockets, tickets, requests, statuses, messages, store, controls };
}

async function connectOpen(s: Setup): Promise<FakeSocket> {
  s.net.connect();
  await settle();
  const socket = s.sockets.at(-1);
  if (socket === undefined) {
    throw new Error('no socket was created');
  }
  socket.open();
  return socket;
}

const WELCOME: ServerMessage = { t: 'welcome', playerId: PLAYER_ID, roomCode: 'ABCD', reconnectToken: 'secret-token' };

describe('ticket and socket', () => {
  it('fetches a ticket with the session token, then opens /ws with exactly [aah-game, ticket.<ticket>]', async () => {
    const s = setup();
    const socket = await connectOpen(s);
    expect(s.tickets.urls).toEqual(['/api/auth/socket-ticket']);
    expect(s.requests).toEqual(['GET /api/auth/session', 'POST /api/auth/socket-ticket']);
    expect(s.tickets.tokens).toEqual(['Bearer jwt-1']);
    expect(socket.url).toBe('ws://localhost:5173/ws');
    expect(socket.protocols).toEqual(['aah-game', `ticket.${'B'.repeat(43)}`]);
    expect(socket.url).not.toContain('ticket');
    expect(s.net.getStatus()).toBe('open');
  });

  it('uses wss on an HTTPS page', async () => {
    const s = setup({ origin: 'https://game.example.test' });
    const socket = await connectOpen(s);
    expect(socket.url).toBe('wss://game.example.test/ws');
  });

  it('fetches a fresh ticket before every attempt', async () => {
    const s = setup();
    const first = await connectOpen(s);
    first.loseWith(1006);
    await s.clock.advance(1_000);
    await settle();
    expect(s.tickets.count).toBe(2);
    expect(s.sockets).toHaveLength(2);
    expect(s.sockets[1]?.protocols[1]).not.toBe(first.protocols[1]);
    expect(s.requests).toEqual([
      'GET /api/auth/session', 'POST /api/auth/socket-ticket',
      'GET /api/auth/session', 'POST /api/auth/socket-ticket',
    ]);
  });

  it('pings every 20 seconds while open and stops after close', async () => {
    const s = setup();
    const socket = await connectOpen(s);
    await s.clock.advance(20_000);
    await s.clock.advance(20_000);
    expect(socket.sentTypes()).toEqual(['ping', 'ping']);
    s.net.close();
    await s.clock.advance(60_000);
    expect(socket.sentTypes()).toEqual(['ping', 'ping']);
  });

  it('ignores frames that are not JSON or not a valid server message', async () => {
    const s = setup();
    const socket = await connectOpen(s);
    socket.receive('not json');
    socket.receive(JSON.stringify({ t: 'welcome', playerId: 'p' }));
    socket.receive(JSON.stringify({ t: 'pong', now: 5, extra: 1 }));
    socket.receive({ t: 'pong', now: 5 });
    expect(s.messages).toEqual([{ t: 'pong', now: 5 }]);
  });
});

describe('ticket failures and status', () => {
  it.each(['pending', 'denied', 'unverified'] as const)('does not request a ticket for a fresh %s account status', async (status) => {
    const s = setup();
    s.controls.accessStatus = status;
    s.net.connect();
    await settle();
    expect(s.net.getStatus()).toBe('not-approved');
    expect(s.tickets.count).toBe(0);
    expect(s.sockets).toHaveLength(0);
  });

  it('backs off through a session-service outage, then rechecks approval before getting a ticket', async () => {
    const s = setup();
    s.controls.sessionStatus = 503;
    s.net.connect();
    await settle();
    expect(s.net.getStatus()).toBe('retrying');
    expect(s.tickets.count).toBe(0);
    await s.clock.advance(749);
    expect(s.requests).toHaveLength(1);
    s.controls.sessionStatus = 200;
    await s.clock.advance(1);
    await settle();
    expect(s.requests).toEqual(['GET /api/auth/session', 'GET /api/auth/session', 'POST /api/auth/socket-ticket']);
    expect(s.sockets).toHaveLength(1);
  });

  it('requires sign-in again when the fresh session request returns 401', async () => {
    const s = setup();
    s.controls.sessionStatus = 401;
    s.net.connect();
    await settle();
    expect(s.net.getStatus()).toBe('auth-required');
    expect(s.tickets.count).toBe(0);
    await s.clock.advance(60_000);
    expect(s.requests).toHaveLength(1);
  });

  it('a 401 means sign-in again and a 403 means not approved; neither retries', async () => {
    const s = setup();
    s.controls.ticketStatus = 401;
    s.net.connect();
    await settle();
    expect(s.net.getStatus()).toBe('auth-required');
    await s.clock.advance(120_000);
    expect(s.tickets.count).toBe(1);

    const t = setup();
    t.controls.ticketStatus = 403;
    t.net.connect();
    await settle();
    expect(t.net.getStatus()).toBe('not-approved');
    await t.clock.advance(120_000);
    expect(t.tickets.count).toBe(1);
    expect(t.sockets).toHaveLength(0);
  });

  it('a missing session token is auth-required without calling the server', async () => {
    const s = setup();
    s.controls.token = null;
    s.net.connect();
    await settle();
    expect(s.net.getStatus()).toBe('auth-required');
    expect(s.tickets.count).toBe(0);
  });

  it('a 503 or a network failure retries with backoff, and a recovered ticket then connects', async () => {
    const s = setup();
    s.controls.ticketStatus = 503;
    s.net.connect();
    await settle();
    expect(s.net.getStatus()).toBe('retrying');
    expect(s.tickets.count).toBe(1);

    await s.clock.advance(749); // first delay with random 0.5 is 750 ms
    expect(s.tickets.count).toBe(1);
    await s.clock.advance(1);
    await settle();
    expect(s.tickets.count).toBe(2);

    s.controls.ticketStatus = 200;
    await s.clock.advance(1_500);
    await settle();
    expect(s.sockets).toHaveLength(1);
    s.sockets[0]?.open();
    expect(s.net.getStatus()).toBe('open');
  });

  it('a failed ticket request still backs off when the session is approved (no tight loop)', async () => {
    const s = setup();
    s.controls.ticketThrows = true;
    s.net.connect();
    await settle();
    await s.clock.advance(10);
    await settle();
    expect(s.tickets.count).toBe(1);
    await s.clock.advance(60_000);
    await settle();
    expect(s.tickets.count).toBeLessThan(MAX_CONSECUTIVE_FAILURES + 2);
  });
});

describe('backoff', () => {
  it('doubles from one second, is capped at 30 seconds, and jitters into the upper half', () => {
    expect([1, 2, 3, 4, 5, 6].map((n) => backoffDelay(n, 1))).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000]);
    expect(backoffDelay(20, 1)).toBe(BACKOFF_CAP_MS);
    expect(backoffDelay(1, 0)).toBe(500);
    expect(backoffDelay(20, 0)).toBe(15_000);
    for (let n = 1; n < 12; n += 1) {
      for (const r of [0, 0.25, 0.5, 0.99]) {
        const delay = backoffDelay(n, r);
        const step = Math.min(BACKOFF_CAP_MS, 1_000 * 2 ** (n - 1));
        expect(delay).toBeGreaterThanOrEqual(step / 2);
        expect(delay).toBeLessThanOrEqual(step);
      }
    }
  });

  it('gives up with offline after the retry cap, and a stable connection resets the count', async () => {
    const s = setup();
    s.controls.random = 1;
    s.controls.ticketStatus = 503;
    s.net.connect();
    await settle();
    for (let i = 0; i < MAX_CONSECUTIVE_FAILURES + 2; i += 1) {
      await s.clock.advance(BACKOFF_CAP_MS);
      await settle();
    }
    expect(s.net.getStatus()).toBe('offline');
    expect(s.tickets.count).toBe(MAX_CONSECUTIVE_FAILURES + 1);

    const t = setup();
    t.controls.random = 1;
    const first = await connectOpen(t);
    first.loseWith(1006);
    await t.clock.advance(1_000);
    await settle();
    const second = t.sockets[1];
    second?.open();
    await t.clock.advance(STABLE_AFTER_MS);
    second?.loseWith(1006);
    // The count was reset, so the next delay is the first step again.
    await t.clock.advance(1_000);
    await settle();
    expect(t.sockets).toHaveLength(3);
  });

  it('a connection that drops before it is stable keeps backing off', async () => {
    const s = setup();
    s.controls.random = 1;
    const first = await connectOpen(s);
    first.loseWith(1006);
    await s.clock.advance(1_000);
    await settle();
    s.sockets[1]?.open();
    await s.clock.advance(STABLE_AFTER_MS - 1);
    s.sockets[1]?.loseWith(1006);
    await s.clock.advance(1_999);
    await settle();
    expect(s.sockets).toHaveLength(2);
    await s.clock.advance(1);
    await settle();
    expect(s.sockets).toHaveLength(3);
  });
});

describe('close codes', () => {
  it('4001 stops retries, reports replaced, and leaves the shared credentials for the new tab', async () => {
    const s = setup();
    const socket = await connectOpen(s);
    socket.receive(WELCOME);
    expect(s.store.value).toMatchObject({ roomCode: 'ABCD', playerId: PLAYER_ID });
    socket.loseWith(4001);
    expect(s.net.getStatus()).toBe('replaced');
    await s.clock.advance(300_000);
    expect(s.tickets.count).toBe(1);
    expect(s.store.value).toMatchObject({ roomCode: 'ABCD', playerId: PLAYER_ID });
    expect(s.net.send({ t: 'status_vote', raised: true })).toBe(false);
  });

  it('4003 stops game retries and asks for reauthorization', async () => {
    const s = setup();
    const socket = await connectOpen(s);
    socket.loseWith(4003);
    expect(s.net.getStatus()).toBe('auth-required');
    await s.clock.advance(300_000);
    expect(s.tickets.count).toBe(1);
  });

  it.each([1006, 1012, 1013, 1008, 1009])('%i backs off and reconnects with a new ticket', async (code) => {
    const s = setup();
    const socket = await connectOpen(s);
    socket.loseWith(code);
    expect(s.net.getStatus()).toBe('retrying');
    await s.clock.advance(1_000);
    await settle();
    expect(s.tickets.count).toBe(2);
    expect(s.sockets).toHaveLength(2);
  });

  it('a 1012 restart (any reason but the planned refresh) still backs off and reports retrying', async () => {
    const s = setup();
    const socket = await connectOpen(s);
    socket.loseWith(1012, 'The game server restarted. Reconnecting.');
    expect(s.net.getStatus()).toBe('retrying');
    await settle();
    expect(s.tickets.count).toBe(1);
  });
});

describe('planned refresh (1012 "Refreshing game connection.")', () => {
  const STORED: StoredMembership = {
    accountId: 'user_pat',
    roomCode: 'ABCD',
    playerId: PLAYER_ID,
    reconnectToken: 'secret-token',
    name: 'Pat',
  };

  it('reconnects at once with a new ticket, stays quiet as refreshing, and reclaims the seat', async () => {
    const s = setup({ stored: STORED });
    const first = await connectOpen(s);
    first.receive(WELCOME);
    s.statuses.length = 0;

    first.loseWith(1012, PLANNED_REFRESH_REASON);
    expect(s.net.getStatus()).toBe('refreshing');
    // No backoff: the ticket is fetched without moving the clock.
    await settle();
    expect(s.tickets.count).toBe(2);
    const second = s.sockets[1];
    if (second === undefined) throw new Error('no second socket');
    expect(second.protocols[1]).not.toBe(first.protocols[1]);
    second.open();
    expect(s.net.getStatus()).toBe('open');
    expect(second.sentMessages()[0]).toEqual(expect.objectContaining({
      t: 'join',
      roomCode: 'ABCD',
      playerId: PLAYER_ID,
      reconnectToken: 'secret-token',
    }));
    // The whole refresh was refreshing, then open: never retrying.
    expect(s.statuses).toEqual(['refreshing', 'open']);
    // The grace timer is gone: nothing turns the open socket into an outage later.
    await s.clock.advance(SILENT_REFRESH_GRACE_MS * 2);
    expect(s.net.getStatus()).toBe('open');
  });

  it('falls back to retrying when the new socket has not opened within the grace', async () => {
    const s = setup({ stored: STORED });
    const first = await connectOpen(s);
    first.receive(WELCOME);
    s.controls.holdTickets = true;
    first.loseWith(1012, PLANNED_REFRESH_REASON);
    await settle();
    expect(s.net.getStatus()).toBe('refreshing');
    await s.clock.advance(SILENT_REFRESH_GRACE_MS - 1);
    expect(s.net.getStatus()).toBe('refreshing');
    await s.clock.advance(1);
    expect(s.net.getStatus()).toBe('retrying');
    // The same attempt still completes and reopens the game.
    s.controls.pendingTicket?.release();
    await settle();
    s.sockets.at(-1)?.open();
    expect(s.net.getStatus()).toBe('open');
  });

  it('a ticket failure during a refresh uses the normal backoff', async () => {
    const s = setup({ stored: STORED });
    const first = await connectOpen(s);
    s.controls.ticketStatus = 503;
    first.loseWith(1012, PLANNED_REFRESH_REASON);
    await settle();
    expect(s.net.getStatus()).toBe('retrying');
    expect(s.sockets).toHaveLength(1);
  });

  it('an explicit close during a refresh cancels it', async () => {
    const s = setup({ stored: STORED });
    const first = await connectOpen(s);
    s.controls.holdTickets = true;
    first.loseWith(1012, PLANNED_REFRESH_REASON);
    s.net.close();
    await s.clock.advance(SILENT_REFRESH_GRACE_MS * 2);
    expect(s.net.getStatus()).toBe('closed');
  });

  it('holds what the player sends during the refresh and sends it, in order, once the welcome confirms the seat', async () => {
    const s = setup({ stored: STORED });
    const first = await connectOpen(s);
    first.receive(WELCOME);
    first.loseWith(1012, PLANNED_REFRESH_REASON);
    // While the ticket is fetched, and while the new socket waits for its welcome, actions are held, not dropped.
    expect(s.net.send({ t: 'say', text: 'i was home' })).toBe(true);
    expect(s.net.send({ t: 'gesture', kind: 'thumbs_up' })).toBe(true);
    await settle();
    const second = s.sockets[1];
    if (second === undefined) throw new Error('no second socket');
    second.open();
    expect(s.net.send({ t: 'vote', targetSeat: 2 })).toBe(true);
    // Only the reclaim has gone out so far; pings are never held.
    expect(second.sentTypes()).toEqual(['join']);
    expect(first.sentTypes()).not.toContain('say');
    second.receive(WELCOME);
    expect(second.sentMessages()).toEqual([
      expect.objectContaining({ t: 'join', playerId: PLAYER_ID }),
      { t: 'say', text: 'i was home' },
      { t: 'gesture', kind: 'thumbs_up' },
      { t: 'vote', targetSeat: 2 },
    ]);
    // Nothing is held twice: later actions go straight out.
    expect(s.net.send({ t: 'say', text: 'again' })).toBe(true);
    expect(second.sentTypes()).toEqual(['join', 'say', 'gesture', 'vote', 'say']);
  });

  it('drops the held actions when the refresh falls back to retrying, so nothing is sent late or twice', async () => {
    const s = setup({ stored: STORED });
    const first = await connectOpen(s);
    first.receive(WELCOME);
    s.controls.holdTickets = true;
    first.loseWith(1012, PLANNED_REFRESH_REASON);
    expect(s.net.send({ t: 'say', text: 'too late' })).toBe(true);
    await s.clock.advance(SILENT_REFRESH_GRACE_MS);
    expect(s.net.getStatus()).toBe('retrying');
    // Retrying behaves as any outage: new actions are dropped at once.
    expect(s.net.send({ t: 'say', text: 'offline' })).toBe(false);
    s.controls.pendingTicket?.release();
    await settle();
    const second = s.sockets.at(-1);
    second?.open();
    second?.receive(WELCOME);
    expect(second?.sentTypes()).toEqual(['join']);
  });

  it('drops the held actions when the reclaim is refused', async () => {
    const s = setup({ stored: STORED });
    const first = await connectOpen(s);
    first.receive(WELCOME);
    first.loseWith(1012, PLANNED_REFRESH_REASON);
    s.net.send({ t: 'say', text: 'lost' });
    await settle();
    const second = s.sockets[1];
    second?.open();
    second?.receive({ t: 'error', message: 'Room ABCD not found.' });
    second?.receive(WELCOME);
    expect(second?.sentTypes()).toEqual(['join']);
  });

  it('drops the held actions when the reopened socket gets no welcome within the grace', async () => {
    const s = setup({ stored: STORED });
    const first = await connectOpen(s);
    first.receive(WELCOME);
    first.loseWith(1012, PLANNED_REFRESH_REASON);
    s.net.send({ t: 'say', text: 'stale' });
    await settle();
    const second = s.sockets[1];
    second?.open();
    await s.clock.advance(SILENT_REFRESH_GRACE_MS);
    second?.receive(WELCOME);
    expect(second?.sentTypes()).toEqual(['join']);
    expect(s.net.getStatus()).toBe('open');
  });

  it('holds nothing for a socket that had no seat when it was refreshed', async () => {
    const s = setup();
    const first = await connectOpen(s);
    first.loseWith(1012, PLANNED_REFRESH_REASON);
    expect(s.net.send({ t: 'say', text: 'nobody hears this' })).toBe(false);
  });

  it('drops the held actions when the player creates or joins another table during the refresh', async () => {
    const s = setup({ stored: STORED });
    const first = await connectOpen(s);
    first.receive(WELCOME);
    first.loseWith(1012, PLANNED_REFRESH_REASON);
    s.net.send({ t: 'say', text: 'for the old table' });
    s.net.send({ t: 'create', name: 'Pat' });
    await settle();
    const second = s.sockets[1];
    second?.open();
    second?.receive({ t: 'welcome', playerId: PLAYER_ID, roomCode: 'WXYZ', reconnectToken: 'other-token' });
    expect(second?.sentTypes()).toEqual(['create']);
  });
});

describe('close codes, continued', () => {

  it('an explicit close cancels pending timers and attempts', async () => {
    const s = setup();
    const socket = await connectOpen(s);
    socket.loseWith(1006);
    s.net.close();
    await s.clock.advance(300_000);
    expect(s.tickets.count).toBe(1);
    expect(s.net.getStatus()).toBe('closed');
  });
});

describe('stale attempts', () => {
  it('a ticket answered after close() creates no socket', async () => {
    const s = setup();
    s.controls.holdTickets = true;
    s.net.connect();
    await settle();
    s.net.close();
    s.controls.pendingTicket?.release();
    await settle();
    expect(s.sockets).toHaveLength(0);
    expect(s.net.getStatus()).toBe('closed');
  });

  it('a ticket answered after a newer attempt began is ignored', async () => {
    const s = setup();
    s.controls.holdTickets = true;
    s.net.connect();
    await settle();
    const stale = s.controls.pendingTicket;
    s.net.connect();
    await settle();
    stale?.release();
    await settle();
    s.controls.holdTickets = false;
    s.controls.pendingTicket?.release();
    await settle();
    expect(s.sockets.length).toBeLessThanOrEqual(1);
  });

  it('events from a replaced socket do not affect the current attempt', async () => {
    const s = setup();
    const first = await connectOpen(s);
    first.loseWith(1006);
    await s.clock.advance(1_000);
    await settle();
    const second = s.sockets[1];
    second?.open();
    first.receive(WELCOME);
    first.loseWith(4001);
    expect(s.net.getStatus()).toBe('open');
    expect(s.messages).toEqual([]);
  });
});

describe('membership and gameplay while connecting', () => {
  it('keeps only the latest unsent create or join while disconnected and sends it once on open', async () => {
    const s = setup();
    s.net.connect();
    s.net.send({ t: 'create', name: 'First' });
    s.net.send({ t: 'join', roomCode: 'ABCD', name: 'Second' });
    await settle();
    const socket = s.sockets[0] as FakeSocket;
    socket.open();
    expect(socket.sentMessages()).toEqual([{ t: 'join', roomCode: 'ABCD', name: 'Second' }]);
  });

  it('drops gameplay while disconnected, before welcome, and while a create or join is unanswered; ping always goes', async () => {
    const s = setup();
    expect(s.net.send({ t: 'status_vote', raised: true })).toBe(false);
    const socket = await connectOpen(s);
    expect(s.net.send({ t: 'status_vote', raised: true })).toBe(false);
    expect(s.net.send({ t: 'ping' })).toBe(true);

    s.net.send({ t: 'create', name: 'Pat' });
    expect(s.net.isMembershipPending()).toBe(true);
    expect(s.net.send({ t: 'say', text: 'hi' })).toBe(false);

    socket.receive(WELCOME);
    expect(s.net.isMembershipPending()).toBe(false);
    expect(s.net.send({ t: 'say', text: 'hi' })).toBe(true);
    expect(socket.sentTypes()).toEqual(['ping', 'create', 'say']);
  });

  it('never replays a gameplay action that was dropped during an outage', async () => {
    const s = setup();
    const first = await connectOpen(s);
    first.receive(WELCOME);
    first.loseWith(1006);
    expect(s.net.send({ t: 'vote', targetSeat: 2 })).toBe(false);
    expect(s.net.send({ t: 'say', text: 'late' })).toBe(false);
    await s.clock.advance(1_000);
    await settle();
    const second = s.sockets[1] as FakeSocket;
    second.open();
    // Only the seat reclaim goes out; the stale vote and message do not.
    expect(second.sentTypes()).toEqual(['join']);
  });

  it('a rejected create or join that preserves the old seat resumes that seat without a new welcome', async () => {
    const s = setup();
    const socket = await connectOpen(s);
    socket.receive(WELCOME);
    s.net.send({ t: 'join', roomCode: 'WXYZ', name: 'Pat' });
    expect(s.net.send({ t: 'status_vote', raised: true })).toBe(false);
    socket.receive({ t: 'error', message: 'This room is full (3 human players). Ask the host to raise the human-player limit.' });
    expect(s.net.isMembershipPending()).toBe(false);
    expect(s.net.send({ t: 'status_vote', raised: true })).toBe(true);
    expect(s.store.value?.roomCode).toBe('ABCD');
  });
});

describe('credentials', () => {
  const STORED: StoredMembership = {
    accountId: 'user_pat',
    roomCode: 'ABCD',
    playerId: PLAYER_ID,
    reconnectToken: 'secret-token',
    name: 'Pat',
  };

  it('saves room, player id, token, and the owning account together on welcome', async () => {
    const s = setup();
    const socket = await connectOpen(s);
    s.net.send({ t: 'create', name: 'Pat' });
    socket.receive(WELCOME);
    expect(s.store.value).toEqual(STORED);
  });

  it.each([
    'Room WXYZ not found.',
    'Reconnect credentials are invalid. Return to the main menu to join a lobby.',
  ])('retains an active seat and resumes actions after a failed move: %s', async (message) => {
    const s = setup();
    const socket = await connectOpen(s);
    s.net.send({ t: 'create', name: 'Pat' });
    socket.receive(WELCOME);
    s.net.send({ t: 'join', roomCode: 'WXYZ', name: 'Pat', playerId: PLAYER_ID, reconnectToken: 'wrong' });
    expect(s.net.send({ t: 'status_vote', raised: true })).toBe(false);
    socket.receive({ t: 'error', message });
    expect(s.store.value).toEqual(STORED);
    expect(s.net.isMembershipPending()).toBe(false);
    expect(s.net.send({ t: 'status_vote', raised: true })).toBe(true);
  });

  it('keeps stored recovery credentials when an unseated attempt to join a different room fails', async () => {
    const s = setup({ stored: STORED });
    s.net.send({ t: 'join', roomCode: 'WXYZ', name: 'Pat' });
    const socket = await connectOpen(s);
    socket.receive({ t: 'error', message: 'Room WXYZ not found.' });
    expect(s.store.value).toEqual(STORED);
    expect(s.net.send({ t: 'status_vote', raised: true })).toBe(false);
  });

  it('explicit leave closes with the release marker and cancels recovery, unlike an ordinary close', async () => {
    const s = setup({ stored: STORED });
    const socket = await connectOpen(s);
    s.net.leave();
    expect(socket.closedWith).toEqual({ code: 1000, reason: ROOM_LEAVE_REASON });
    expect(s.store.value).toBeNull();
    expect(s.net.getStatus()).toBe('closed');
    await s.clock.advance(60_000);
    expect(s.sockets).toHaveLength(1);
    const recovering = setup({ stored: STORED });
    const other = await connectOpen(recovering);
    recovering.net.close();
    expect(other.closedWith).toEqual({ code: 1000, reason: 'Client closed' });
    expect(recovering.store.value).toEqual(STORED);
  });

  it('reclaims a stored seat of the current account when the socket opens', async () => {
    const s = setup({ stored: STORED });
    const socket = await connectOpen(s);
    expect(socket.sentMessages()).toEqual([
      { t: 'join', roomCode: 'ABCD', name: 'Pat', playerId: PLAYER_ID, reconnectToken: 'secret-token' },
    ]);
  });

  it('clears and never sends credentials that belong to another account', async () => {
    const s = setup({ stored: { ...STORED, accountId: 'user_other' } });
    const socket = await connectOpen(s);
    expect(socket.sent).toEqual([]);
    expect(s.store.value).toBeNull();
  });

  it.each([
    'Reconnect credentials are invalid. Return to the main menu to join a lobby.',
    'Room ABCD not found.',
  ])('clears the credentials on "%s"', async (message) => {
    const s = setup({ stored: STORED });
    const socket = await connectOpen(s);
    socket.receive({ t: 'error', message });
    expect(s.store.value).toBeNull();
  });

  it('keeps the credentials on an unrelated error, an explicit leave clears them, and an account change clears them', async () => {
    const s = setup({ stored: STORED });
    const socket = await connectOpen(s);
    socket.receive({ t: 'error', message: 'Only the host can start the game.' });
    expect(s.store.value).toEqual(STORED);

    s.controls.account = 'user_other';
    s.net.accountChanged();
    expect(s.store.value).toBeNull();

    const t = setup({ stored: STORED });
    await connectOpen(t);
    t.net.leave();
    expect(t.store.value).toBeNull();
  });

  it('an account change closes the old socket and connects again with a fresh ticket', async () => {
    const s = setup({ stored: STORED });
    const socket = await connectOpen(s);
    s.controls.account = 'user_other';
    s.controls.token = 'jwt-other';
    s.net.accountChanged();
    expect(socket.closedWith).not.toBeNull();
    await settle();
    expect(s.tickets.tokens).toEqual(['Bearer jwt-1', 'Bearer jwt-other']);
    expect(s.sockets).toHaveLength(2);
  });
});

describe('membership store over Web Storage', () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };

  it('round-trips a valid membership and treats anything malformed as empty', () => {
    const store = createMembershipStore(storage);
    const value: StoredMembership = { accountId: 'user_pat', roomCode: 'ABCD', playerId: 'p', reconnectToken: 't', name: 'Pat' };
    store.save(value);
    expect(store.load()).toEqual(value);
    for (const bad of ['not json', '{}', JSON.stringify({ ...value, roomCode: 'abcd' }), JSON.stringify({ ...value, extra: 1 })]) {
      data.set('aah.membership', bad);
      expect(store.load()).toBeNull();
    }
    store.save(value);
    store.clear();
    expect(store.load()).toBeNull();
  });

  it('survives a storage that throws', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('full');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    const store = createMembershipStore(broken);
    expect(store.load()).toBeNull();
    expect(() => store.save({ accountId: 'a', roomCode: 'ABCD', playerId: 'p', reconnectToken: 't', name: 'n' })).not.toThrow();
    expect(() => store.clear()).not.toThrow();
    expect(TICKET_A).toHaveLength(43);
  });
});
