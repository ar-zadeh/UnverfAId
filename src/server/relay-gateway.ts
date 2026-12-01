// Gateway side of the relay (build/09 "Optional distributed gateway and worker").
// A gateway owns browser sockets only, never rooms. Each admitted socket gets a connection id and is
// forwarded to the worker through the Redis command list: one `connect`, then its frames in order,
// then one `disconnect` after the last queued frame. The worker answers on this gateway's own
// channel with `ready`, `message`, and `close` events.
//
// The socket's message listener is attached before any await, so a create or join sent right after
// the socket opens is queued, not lost. A gateway closes a socket with:
// - 1008 beyond 64 unsent frames;
// - 1013 when Redis or the worker lease is missing, the command list is full, the worker never
//   confirms the socket, or the browser reads output too slowly (over 1 MiB buffered);
// - 1012 270 seconds after it opened, before the 300-second function limit, and when the lease
//   moves to another worker epoch.
// The browser treats 1012 and 1013 as transient: it fetches a new ticket and reclaims its seat.

import { randomUUID } from 'node:crypto';
import type { RawData } from 'ws';
import { CLOSE_CODES, type Principal } from '../shared/access.js';
import type { ReadinessProblem } from './app.js';
import { rawToText, SOCKET_CONNECTING, SOCKET_OPEN, type GameSocket } from './game-socket.js';
import {
  clipReason,
  parseEvent,
  RELAY_CLOSE,
  RELAY_LIMITS,
  type RelayClose,
  type RelayCommandBody,
  type RelayLimits,
} from './relay-protocol.js';
import type { RelayStore } from './relay-store.js';

interface GatewayConnection {
  readonly id: string;
  readonly ws: GameSocket;
  readonly principal: Principal;
  readonly ip: string;
  /** The worker epoch this connection was admitted into; null until the lease was read. */
  epoch: string | null;
  /** Frames accepted from the browser and not yet written to Redis. */
  pending: number;
  /** Every Redis write for this connection, in order. */
  chain: Promise<void>;
  /** False once the browser closed or this gateway decided to close it: new frames are ignored. */
  accepting: boolean;
  /** The connect command reached the list, so the worker may know this connection. */
  connected: boolean;
  /** The worker confirmed the connection. */
  ready: boolean;
  /** A disconnect was queued, or the worker itself closed the connection. */
  released: boolean;
  readonly timers: ReturnType<typeof setTimeout>[];
}

export interface RelayGatewayOptions {
  store: RelayStore;
  /** This gateway instance's id. Default: a random UUID. */
  id?: string;
  now?: () => number;
  limits?: Partial<RelayLimits>;
  log?: (line: string) => void;
}

export class RelayGateway {
  readonly id: string;
  private readonly store: RelayStore;
  private readonly now: () => number;
  private readonly limits: RelayLimits;
  private readonly log: (line: string) => void;
  private readonly connections = new Map<string, GatewayConnection>();
  private subscription: Promise<void> | null = null;
  private pulseTimer: ReturnType<typeof setInterval> | undefined;
  private leaseTimer: ReturnType<typeof setInterval> | undefined;
  private checkingLease = false;
  private stopped = false;

  constructor(options: RelayGatewayOptions) {
    this.store = options.store;
    this.id = options.id ?? randomUUID();
    this.now = options.now ?? (() => Date.now());
    this.limits = { ...RELAY_LIMITS, ...options.limits };
    this.log = options.log ?? (() => undefined);
  }

  /** Number of browser sockets this gateway holds. */
  get size(): number {
    return this.connections.size;
  }

  /** Takes over an admitted browser socket. */
  accept(ws: GameSocket, principal: Principal, ip: string): void {
    const conn: GatewayConnection = {
      id: randomUUID(),
      ws,
      principal: { userId: principal.userId, sessionId: principal.sessionId },
      ip,
      epoch: null,
      pending: 0,
      chain: Promise.resolve(),
      accepting: true,
      connected: false,
      ready: false,
      released: false,
      timers: [],
    };
    // Listeners first, before any await: frames sent right after open are queued in order.
    ws.on('message', (data: RawData, isBinary: boolean) => {
      this.onFrame(conn, rawToText(data), isBinary);
    });
    ws.on('close', (code: number, reason: Buffer) => {
      this.onBrowserClose(conn, code, reason.toString('utf8'));
    });
    ws.on('error', () => {
      // A close event follows.
    });
    if (this.stopped) {
      this.end(conn, RELAY_CLOSE.unavailable);
      return;
    }
    this.connections.set(conn.id, conn);
    this.startTimers();
    const refresh = setTimeout(() => {
      this.end(conn, RELAY_CLOSE.refresh);
    }, this.limits.refreshMs);
    const confirm = setTimeout(() => {
      if (!conn.ready) {
        this.end(conn, RELAY_CLOSE.unavailable);
      }
    }, this.limits.readyTimeoutMs);
    refresh.unref?.();
    confirm.unref?.();
    conn.timers.push(refresh, confirm);
    conn.chain = this.open(conn);
  }

  /** Distinct principals with an open socket, for the 30-second reauthorization sweep. */
  principals(): { userId: string; sessionId: string }[] {
    const seen = new Map<string, { userId: string; sessionId: string }>();
    for (const conn of this.connections.values()) {
      if (conn.accepting) {
        seen.set(`${conn.principal.userId}\u0000${conn.principal.sessionId}`, { ...conn.principal });
      }
    }
    return [...seen.values()];
  }

  /** Closes this gateway's sockets of one session. */
  closeSession(userId: string, sessionId: string, code: number, reason: string): number {
    return this.closeWhere((conn) => conn.principal.userId === userId && conn.principal.sessionId === sessionId, { code, reason });
  }

  /** Closes this gateway's sockets of one account. */
  closeUser(userId: string, code: number, reason: string): number {
    return this.closeWhere((conn) => conn.principal.userId === userId, { code, reason });
  }

  /**
   * A committed denial: closes this gateway's sockets of the account now, and asks the worker to
   * close that account's sockets on every gateway. The 30-second rechecks remain the fallback.
   */
  async revoke(userId: string): Promise<void> {
    this.closeUser(userId, CLOSE_CODES.authRequired, 'Sign-in or approval required');
    try {
      const epoch = await this.store.readLease();
      if (epoch === null) {
        return;
      }
      await this.store.pushCommand(
        JSON.stringify({ gateway: this.id, connection: '', epoch, at: this.now(), kind: 'revoke', userId }),
      );
    } catch {
      this.log('Could not forward an access revocation; the periodic recheck will close the sockets.');
    }
  }

  /** Null when a worker holds the lease and Redis answers, else the reason. */
  async readiness(): Promise<ReadinessProblem | null> {
    try {
      return (await this.store.readLease()) === null ? 'worker_unavailable' : null;
    } catch {
      return 'relay_unavailable';
    }
  }

  /** Closes every socket and stops the timers. */
  shutdown(): void {
    this.stopped = true;
    clearInterval(this.pulseTimer);
    clearInterval(this.leaseTimer);
    this.pulseTimer = undefined;
    this.leaseTimer = undefined;
    this.closeWhere(() => true, RELAY_CLOSE.refresh);
  }

  // -------------------------------------------------------------------------
  // Connection lifecycle
  // -------------------------------------------------------------------------

  /** Confirms the subscription and the lease, then queues the connect command. */
  private async open(conn: GatewayConnection): Promise<void> {
    let epoch: string | null;
    try {
      await this.subscribe();
      epoch = await this.store.readLease();
    } catch {
      this.end(conn, RELAY_CLOSE.unavailable);
      return;
    }
    if (epoch === null) {
      this.end(conn, RELAY_CLOSE.unavailable);
      return;
    }
    conn.epoch = epoch;
    if (!conn.accepting) {
      // The browser left before the worker heard of it: nothing to tell the worker.
      return;
    }
    if (await this.push(conn, { kind: 'connect', principal: conn.principal, ip: conn.ip })) {
      conn.connected = true;
    }
  }

  private onFrame(conn: GatewayConnection, data: string, binary: boolean): void {
    if (!conn.accepting) {
      return;
    }
    if (conn.pending >= this.limits.maxPendingFrames) {
      this.end(conn, RELAY_CLOSE.tooManyPending);
      return;
    }
    conn.pending += 1;
    const body: RelayCommandBody = binary ? { kind: 'message', data, binary: true } : { kind: 'message', data };
    conn.chain = conn.chain.then(async () => {
      try {
        if (conn.connected) {
          await this.push(conn, body);
        }
      } finally {
        conn.pending -= 1;
      }
    });
  }

  private onBrowserClose(conn: GatewayConnection, code: number, reason: string): void {
    conn.accepting = false;
    for (const timer of conn.timers) {
      clearTimeout(timer);
    }
    this.release(conn, code, reason);
    void conn.chain.finally(() => {
      if (this.connections.get(conn.id) === conn) {
        this.connections.delete(conn.id);
      }
    });
  }

  /**
   * Closes the browser socket from this side and queues the disconnect at once, after the frames
   * already queued, so the worker frees the seat without waiting for the close handshake.
   */
  private end(conn: GatewayConnection, close: RelayClose): void {
    conn.accepting = false;
    this.release(conn, close.code, close.reason);
    if (conn.ws.readyState === SOCKET_OPEN || conn.ws.readyState === SOCKET_CONNECTING) {
      try {
        conn.ws.close(close.code, close.reason);
      } catch {
        // `ws` refuses codes such as 1005 and reasons over 123 bytes; close with a code it accepts.
        conn.ws.close(RELAY_CLOSE.unavailable.code, RELAY_CLOSE.unavailable.reason);
      }
    }
  }

  /** Queues the one disconnect command, unless the worker never heard of the connection or closed it. */
  private release(conn: GatewayConnection, code: number, reason: string): void {
    if (conn.released) {
      return;
    }
    conn.released = true;
    const body: RelayCommandBody = { kind: 'disconnect', code, reason: clipReason(reason) };
    conn.chain = conn.chain.then(async () => {
      if (conn.connected) {
        await this.push(conn, body, false);
      }
    });
  }

  /**
   * Writes one command. A full list or a Redis failure closes the socket with 1013 (unless this is
   * the final disconnect, which the worker's 55-second expiry covers).
   */
  private async push(conn: GatewayConnection, body: RelayCommandBody, closeOnFailure = true): Promise<boolean> {
    const epoch = conn.epoch;
    if (epoch === null) {
      return false;
    }
    const payload = JSON.stringify({ gateway: this.id, connection: conn.id, epoch, at: this.now(), ...body });
    let outcome: 'queued' | 'full';
    try {
      outcome = await this.store.pushCommand(payload);
    } catch {
      if (closeOnFailure) {
        this.end(conn, RELAY_CLOSE.unavailable);
      }
      return false;
    }
    if (outcome === 'full') {
      if (closeOnFailure) {
        this.end(conn, RELAY_CLOSE.busy);
      }
      return false;
    }
    return true;
  }

  private closeWhere(match: (conn: GatewayConnection) => boolean, close: RelayClose): number {
    const targets = [...this.connections.values()].filter((conn) => conn.accepting && match(conn));
    for (const conn of targets) {
      this.end(conn, close);
    }
    return targets.length;
  }

  // -------------------------------------------------------------------------
  // Worker events
  // -------------------------------------------------------------------------

  private subscribe(): Promise<void> {
    this.subscription ??= this.store
      .subscribe(
        this.id,
        (payload) => {
          this.onEvent(payload);
        },
        () => {
          this.onSubscriptionLost();
        },
      )
      .catch((error: unknown) => {
        this.subscription = null;
        throw error;
      });
    return this.subscription;
  }

  /** Events may have been missed: every socket rejoins with fresh state. */
  private onSubscriptionLost(): void {
    this.subscription = null;
    this.closeWhere(() => true, RELAY_CLOSE.unavailable);
  }

  private onEvent(payload: string): void {
    const event = parseEvent(payload);
    if (event === null) {
      return;
    }
    const conn = this.connections.get(event.connection);
    if (conn === undefined) {
      return;
    }
    switch (event.kind) {
      case 'ready':
        conn.ready = true;
        return;
      case 'message':
        if (conn.ws.readyState !== SOCKET_OPEN) {
          return;
        }
        if (conn.ws.bufferedAmount > this.limits.maxBufferedBytes) {
          this.end(conn, RELAY_CLOSE.slow);
          return;
        }
        conn.ws.send(event.data);
        return;
      case 'close':
        // The worker already dropped the connection, so no disconnect goes back.
        conn.released = true;
        this.end(conn, { code: event.code, reason: event.reason });
        return;
    }
  }

  // -------------------------------------------------------------------------
  // Pulse and lease watch
  // -------------------------------------------------------------------------

  private startTimers(): void {
    if (this.pulseTimer === undefined) {
      this.pulseTimer = setInterval(() => {
        void this.pulse();
      }, this.limits.pulseMs);
      this.pulseTimer.unref?.();
    }
    if (this.leaseTimer === undefined) {
      this.leaseTimer = setInterval(() => {
        void this.checkLease();
      }, this.limits.leaseCheckMs);
      this.leaseTimer.unref?.();
    }
  }

  /** Tells the worker which connections are still open, one pulse per epoch. */
  private async pulse(): Promise<void> {
    const byEpoch = new Map<string, string[]>();
    for (const conn of this.connections.values()) {
      if (conn.connected && !conn.released && conn.epoch !== null) {
        const ids = byEpoch.get(conn.epoch) ?? [];
        ids.push(conn.id);
        byEpoch.set(conn.epoch, ids);
      }
    }
    for (const [epoch, ids] of byEpoch) {
      try {
        await this.store.pushCommand(
          JSON.stringify({ gateway: this.id, connection: '', epoch, at: this.now(), kind: 'pulse', connections: ids }),
        );
      } catch {
        // The lease watch closes the sockets if Redis stays unreachable.
      }
    }
  }

  /**
   * Closes sockets of an old epoch with 1012 when another worker took the lease, and every socket
   * with 1013 when no worker holds it or Redis does not answer. A socket admitted into the current
   * epoch is left alone.
   */
  private async checkLease(): Promise<void> {
    if (this.checkingLease || this.connections.size === 0) {
      return;
    }
    this.checkingLease = true;
    try {
      let epoch: string | null;
      try {
        epoch = await this.store.readLease();
      } catch {
        this.closeWhere(() => true, RELAY_CLOSE.unavailable);
        return;
      }
      if (epoch === null) {
        this.closeWhere(() => true, RELAY_CLOSE.unavailable);
        return;
      }
      this.closeWhere((conn) => conn.epoch !== null && conn.epoch !== epoch, RELAY_CLOSE.restarted);
    } finally {
      this.checkingLease = false;
    }
  }
}
