// Worker side of the relay (build/09 "Optional distributed gateway and worker").
// The worker is the only room authority. It reads gateway commands from the Redis list and drives
// the unchanged room Runtime through RelayedSocket, a small EventEmitter that has the members of a
// `ws` WebSocket the socket binding uses (readyState, bufferedAmount, send, close, and the
// 'message', 'close' and 'error' events). The protocol heartbeat (ping, pong, terminate) runs on the
// gateway against the real browser socket, so a relayed socket has none of those; the gateway pulse
// and the 55-second expiry replace it here.
//
// Events go back to each gateway's channel through one publish queue: publishes leave in the order
// they were made, on one Redis connection, so every connection's messages stay in order. A failed
// publish stops the worker, because a browser would otherwise miss state without knowing it.
//
// A disconnect for a planned refresh (1012 "Refreshing game connection.") parks the relayed socket
// instead of closing it: the seat stays bound for up to 10 seconds, so the room never sees the
// player leave, and the browser's reclaim from its new socket replaces it.
//
// WorkerLease holds `aah:v1:worker`: SET NX PX 30000 retried every second, renewed every 10
// seconds by compare-and-PEXPIRE, released by compare-and-DEL. A failed or lost renewal calls
// `onLost`, and the worker stops so two revisions never own rooms together.

import { EventEmitter } from 'node:events';
import { CLOSE_CODES } from '../shared/access.js';
import { attachGameSocket, SOCKET_CLOSED, SOCKET_OPEN, type SocketRuntime } from './game-socket.js';
import { parseCommand, RELAY_CLOSE, RELAY_LIMITS, type RelayEvent, type RelayLimits } from './relay-protocol.js';
import type { RelayStore } from './relay-store.js';

/** Where a relayed socket sends its events. */
export interface Outbox {
  publish(socket: RelayedSocket, event: RelayEvent): void;
  forget(socket: RelayedSocket): void;
}

/**
 * One browser socket held by a gateway, as the worker's Runtime sees it. `close` from the runtime
 * tells the gateway and emits 'close' at once (a synchronous close event, which the rooms handle:
 * build/09 "Rooms, seats, and recovery"). `bufferedAmount` counts event bytes not yet published, so
 * the socket binding's 1 MiB output bound applies here too.
 */
export class RelayedSocket extends EventEmitter {
  readyState: number = SOCKET_OPEN;
  /** Event bytes queued for publishing and not yet sent. */
  pendingBytes = 0;
  /** Last time the gateway mentioned this connection. */
  lastSeen: number;
  /**
   * Set after a planned refresh: the browser socket is gone, but the seat stays bound until this
   * time or until the browser reclaims it. Output is dropped meanwhile; the reclaim sends a fresh
   * snapshot.
   */
  parkedUntil: number | null = null;

  constructor(
    readonly id: string,
    readonly gateway: string,
    private readonly outbox: Outbox,
    now: number,
  ) {
    super();
    this.lastSeen = now;
  }

  get bufferedAmount(): number {
    return this.pendingBytes;
  }

  send(data: string): void {
    if (this.readyState !== SOCKET_OPEN || this.parkedUntil !== null) {
      return;
    }
    this.outbox.publish(this, { connection: this.id, kind: 'message', data });
  }

  /** The runtime closes the socket: the gateway is told to close the browser socket. */
  close(code = 1000, reason = ''): void {
    if (this.readyState !== SOCKET_OPEN) {
      return;
    }
    if (this.parkedUntil === null) {
      this.outbox.publish(this, { connection: this.id, kind: 'close', code, reason });
    }
    this.finish(code, reason);
  }

  /** The browser socket closed for a planned refresh: keep the seat bound until `until`. */
  park(until: number): void {
    if (this.readyState === SOCKET_OPEN) {
      this.parkedUntil = until;
    }
  }

  /** The browser socket closed at the gateway: nothing is sent back. */
  remoteClose(code: number, reason: string): void {
    if (this.readyState !== SOCKET_OPEN) {
      return;
    }
    this.finish(code, reason);
  }

  /** A browser frame forwarded by the gateway. */
  deliver(data: string, binary: boolean): void {
    if (this.readyState !== SOCKET_OPEN) {
      return;
    }
    this.emit('message', Buffer.from(data, 'utf8'), binary);
  }

  private finish(code: number, reason: string): void {
    this.readyState = SOCKET_CLOSED;
    this.outbox.forget(this);
    this.emit('close', code, Buffer.from(reason, 'utf8'));
  }
}

/** The Runtime methods the relay worker calls. */
export interface RelayRuntime extends SocketRuntime {
  closeUser(userId: string, code: number, reason: string): number;
}

export interface RelayWorkerOptions {
  store: RelayStore;
  /** This worker's lease epoch. Commands stamped with another epoch are dropped. */
  epoch: string;
  runtime: RelayRuntime;
  now?: () => number;
  limits?: Partial<RelayLimits>;
  /** A publish failed: the caller stops the worker. */
  onFatal?: (reason: string) => void;
  log?: (line: string) => void;
}

interface QueuedEvent {
  readonly gateway: string;
  readonly payload: string;
  readonly socket: RelayedSocket | null;
  readonly bytes: number;
}

export class RelayWorker implements Outbox {
  private readonly store: RelayStore;
  private readonly epoch: string;
  private readonly runtime: RelayRuntime;
  private readonly now: () => number;
  private readonly limits: RelayLimits;
  private readonly onFatal: (reason: string) => void;
  private readonly log: (line: string) => void;
  private readonly sockets = new Map<string, RelayedSocket>();
  private queue: QueuedEvent[] = [];
  private draining = false;
  private failed = false;
  private readonly idle: (() => void)[] = [];
  private loop: Promise<void> | null = null;
  private sweepTimer: ReturnType<typeof setInterval> | undefined;
  private stopped = false;
  /** Counters for the worker log; never contains private state. */
  readonly dropped = { malformed: 0, epoch: 0, stale: 0 };

  constructor(options: RelayWorkerOptions) {
    this.store = options.store;
    this.epoch = options.epoch;
    this.runtime = options.runtime;
    this.now = options.now ?? (() => Date.now());
    this.limits = { ...RELAY_LIMITS, ...options.limits };
    this.onFatal = options.onFatal ?? (() => undefined);
    this.log = options.log ?? (() => undefined);
  }

  /** Number of relayed connections. */
  get size(): number {
    return this.sockets.size;
  }

  /** Starts reading commands and expiring silent connections. */
  start(): void {
    if (this.stopped || this.loop !== null) {
      return;
    }
    this.loop = this.readCommands();
    this.sweepTimer = setInterval(() => {
      this.sweep();
    }, this.limits.expirySweepMs);
    this.sweepTimer.unref?.();
  }

  /**
   * Stops reading commands. A BLPOP already waiting ends when the caller closes the store. Commands
   * that arrive after this are dropped.
   */
  stop(): void {
    this.stopped = true;
    clearInterval(this.sweepTimer);
    this.sweepTimer = undefined;
  }

  /** Closes every relayed connection with one code and reason. */
  closeAll(code: number, reason: string): void {
    for (const socket of [...this.sockets.values()]) {
      socket.close(code, reason);
    }
  }

  /** Resolves when every queued event has been published (or publishing failed). */
  settled(): Promise<void> {
    if (!this.draining && this.queue.length === 0) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.idle.push(resolve);
    });
  }

  /** Handles one raw command from the list. Public for tests. */
  handle(raw: string): void {
    if (this.stopped) {
      return;
    }
    const command = parseCommand(raw);
    if (command === null) {
      this.dropped.malformed += 1;
      return;
    }
    if (command.epoch !== this.epoch) {
      this.dropped.epoch += 1;
      return;
    }
    const now = this.now();
    if (now - command.at > this.limits.maxCommandAgeMs || command.at - now > this.limits.maxCommandLeadMs) {
      this.dropped.stale += 1;
      return;
    }
    switch (command.kind) {
      case 'connect': {
        if (this.sockets.has(command.connection)) {
          return;
        }
        const socket = new RelayedSocket(command.connection, command.gateway, this, now);
        this.sockets.set(socket.id, socket);
        attachGameSocket(socket, this.runtime, {
          id: command.connection,
          principal: { userId: command.principal.userId, sessionId: command.principal.sessionId },
          ip: command.ip,
        });
        // A stopped runtime closes the socket at once; then there is nothing to confirm.
        if (socket.readyState === SOCKET_OPEN) {
          this.publish(socket, { connection: socket.id, kind: 'ready' });
        }
        return;
      }
      case 'message': {
        const socket = this.owned(command.connection, command.gateway);
        if (socket !== undefined) {
          socket.lastSeen = now;
          socket.deliver(command.data, command.binary === true);
        }
        return;
      }
      case 'disconnect': {
        const socket = this.owned(command.connection, command.gateway);
        if (socket === undefined) {
          return;
        }
        if (command.code === RELAY_CLOSE.refresh.code && command.reason === RELAY_CLOSE.refresh.reason) {
          // A planned refresh: the browser is reconnecting now. Its reclaim replaces this socket.
          socket.park(now + this.limits.refreshHoldMs);
          return;
        }
        socket.remoteClose(command.code, command.reason);
        return;
      }
      case 'pulse': {
        for (const id of command.connections) {
          const socket = this.owned(id, command.gateway);
          if (socket !== undefined) {
            socket.lastSeen = now;
          }
        }
        return;
      }
      case 'revoke': {
        this.runtime.closeUser(command.userId, CLOSE_CODES.authRequired, 'Sign-in or approval required');
        return;
      }
    }
  }

  /**
   * Releases refreshed seats whose browser did not come back in time, and closes connections not
   * heard from within the expiry. Public for tests.
   */
  sweep(): void {
    const now = this.now();
    for (const socket of [...this.sockets.values()]) {
      if (socket.parkedUntil !== null) {
        if (now >= socket.parkedUntil) {
          socket.remoteClose(RELAY_CLOSE.refresh.code, RELAY_CLOSE.refresh.reason);
        }
        continue;
      }
      if (now - socket.lastSeen > this.limits.connectionExpiryMs) {
        socket.close(RELAY_CLOSE.timedOut.code, RELAY_CLOSE.timedOut.reason);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Outbox
  // -------------------------------------------------------------------------

  publish(socket: RelayedSocket, event: RelayEvent): void {
    if (this.failed) {
      return;
    }
    const payload = JSON.stringify(event);
    const bytes = Buffer.byteLength(payload, 'utf8');
    socket.pendingBytes += bytes;
    this.queue.push({ gateway: socket.gateway, payload, socket, bytes });
    this.pump();
  }

  forget(socket: RelayedSocket): void {
    if (this.sockets.get(socket.id) === socket) {
      this.sockets.delete(socket.id);
    }
  }

  // -------------------------------------------------------------------------

  private owned(connection: string, gateway: string): RelayedSocket | undefined {
    const socket = this.sockets.get(connection);
    return socket !== undefined && socket.gateway === gateway ? socket : undefined;
  }

  private async readCommands(): Promise<void> {
    while (!this.stopped) {
      let raw: string | null;
      try {
        raw = await this.store.popCommand(this.limits.popTimeoutSeconds);
      } catch {
        if (this.stopped) {
          return;
        }
        this.log('Could not read relay commands; retrying.');
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 1_000).unref?.();
        });
        continue;
      }
      if (raw !== null) {
        this.handle(raw);
      }
    }
  }

  private pump(): void {
    if (this.draining || this.failed) {
      return;
    }
    this.draining = true;
    void this.drain().finally(() => {
      this.draining = false;
      if (this.queue.length > 0 && !this.failed) {
        this.pump();
        return;
      }
      for (const resolve of this.idle.splice(0)) {
        resolve();
      }
    });
  }

  /** Publishes queued events batch by batch. Within a batch the calls are issued in queue order. */
  private async drain(): Promise<void> {
    while (this.queue.length > 0 && !this.failed) {
      const batch = this.queue;
      this.queue = [];
      try {
        await Promise.all(batch.map((entry) => this.store.publish(entry.gateway, entry.payload)));
      } catch {
        this.failed = true;
        this.queue = [];
        this.log('Could not publish relay events; stopping the worker.');
        this.onFatal('publish');
      } finally {
        for (const entry of batch) {
          if (entry.socket !== null) {
            entry.socket.pendingBytes -= entry.bytes;
          }
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Lease
// ---------------------------------------------------------------------------

export interface WorkerLeaseOptions {
  store: Pick<RelayStore, 'acquireLease' | 'renewLease' | 'releaseLease'>;
  epoch: string;
  /** A renewal failed or found another epoch. Called once. */
  onLost: () => void;
  limits?: Partial<Pick<RelayLimits, 'leaseTtlMs' | 'leaseRenewMs' | 'leaseRetryMs'>>;
}

export class WorkerLease {
  private readonly store: WorkerLeaseOptions['store'];
  private readonly epoch: string;
  private readonly onLost: () => void;
  private readonly ttlMs: number;
  private readonly renewMs: number;
  private readonly retryMs: number;
  private held = false;
  private stopped = false;
  private renewing = false;
  private renewTimer: ReturnType<typeof setInterval> | undefined;
  private wake: (() => void) | null = null;

  constructor(options: WorkerLeaseOptions) {
    this.store = options.store;
    this.epoch = options.epoch;
    this.onLost = options.onLost;
    this.ttlMs = options.limits?.leaseTtlMs ?? RELAY_LIMITS.leaseTtlMs;
    this.renewMs = options.limits?.leaseRenewMs ?? RELAY_LIMITS.leaseRenewMs;
    this.retryMs = options.limits?.leaseRetryMs ?? RELAY_LIMITS.leaseRetryMs;
  }

  /** True while this worker holds the lease. */
  get isHeld(): boolean {
    return this.held;
  }

  /** Retries every second until the lease is taken (true) or `release` is called first (false). */
  async acquire(): Promise<boolean> {
    while (!this.stopped) {
      let taken = false;
      try {
        taken = await this.store.acquireLease(this.epoch, this.ttlMs);
      } catch {
        // Redis is unreachable; try again.
      }
      if (this.stopped) {
        if (taken) {
          await this.store.releaseLease(this.epoch).catch(() => undefined);
        }
        return false;
      }
      if (taken) {
        this.held = true;
        this.renewTimer = setInterval(() => {
          void this.renew();
        }, this.renewMs);
        return true;
      }
      await new Promise<void>((resolve) => {
        this.wake = resolve;
        setTimeout(resolve, this.retryMs);
      });
      this.wake = null;
    }
    return false;
  }

  /** Stops renewing and deletes the lease if it still holds this epoch. Safe to call twice. */
  async release(): Promise<void> {
    this.stopped = true;
    this.wake?.();
    clearInterval(this.renewTimer);
    this.renewTimer = undefined;
    if (!this.held) {
      return;
    }
    this.held = false;
    await this.store.releaseLease(this.epoch).catch(() => undefined);
  }

  private async renew(): Promise<void> {
    if (this.renewing || !this.held) {
      return;
    }
    this.renewing = true;
    let kept = false;
    try {
      kept = await this.store.renewLease(this.epoch, this.ttlMs);
    } catch {
      kept = false;
    } finally {
      this.renewing = false;
    }
    if (!kept && this.held && !this.stopped) {
      this.held = false;
      clearInterval(this.renewTimer);
      this.renewTimer = undefined;
      this.onLost();
    }
  }
}
