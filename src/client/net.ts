// Network client: ticket, socket, membership, and recovery (build/04 section 1, build/09 "Browser
// access and connection lifecycle"). It has no DOM or SDK dependency of its own: the session token
// supplier, `fetch`, the socket constructor, timers, randomness, and storage are all injected, so
// tests drive it with a fake clock and a fake socket.
//
// Rules implemented here:
// - One current attempt. A stale ticket promise or socket event from an older attempt is ignored.
// - A fresh ticket before every connection attempt. The ticket travels only in the subprotocol list.
// - Close 4001 stops retries and clears only the in-memory membership. 4003 stops game retries and
//   asks for reauthorization. A relay gateway's planned refresh (1012 with PLANNED_REFRESH_REASON)
//   reconnects at once with a new ticket under the quiet `refreshing` status; only when that has not
//   reopened the socket within SILENT_REFRESH_GRACE_MS does the status become `retrying`. Other losses
//   retry with capped exponential backoff and jitter, and every retry fetches a new ticket (so approval
//   is checked again).
// - During a planned refresh of a seated socket, player actions are held (at most MAX_HELD_ACTIONS) and
//   sent in order right after the welcome that confirms the reclaimed seat. A fallback to `retrying`, a
//   refused reclaim, a create or join, or no welcome within the grace drops them, as any outage does.
// - Before `welcome` only create, join, and ping go out. One unsent create or join is kept while
//   disconnected. Gameplay actions are dropped and never replayed.
// - Credentials (room, player id, reconnect token, owning account) persist together and are
//   cleared on an account change, an explicit leave, invalid credentials, or a missing room.

import { z } from 'zod';
import {
  AUTH_BASE_PATH,
  AUTH_PATHS,
  AccountAccessSchema,
  CLOSE_CODES,
  GAME_PING_INTERVAL_MS,
  PLANNED_REFRESH_REASON,
  ROOM_LEAVE_REASON,
  TicketResponseSchema,
  ticketSubprotocols,
} from '../shared/access.js';
import type { ClientMessage, ServerMessage } from '../shared/protocol.js';
import { ServerMessageSchema } from '../shared/schemas.js';

export type NetStatus =
  | 'idle'
  | 'connecting'
  | 'open'
  | 'retrying'
  /**
   * A planned connection refresh: reconnecting at once with a new ticket. The interface stays as it is,
   * with no outage notice, until the grace below runs out (then `retrying`).
   */
  | 'refreshing'
  /** The session needs a new sign-in or approval check before the game can connect again. */
  | 'auth-required'
  /** The account is signed in but not approved to play. */
  | 'not-approved'
  /** Another tab took this seat. No automatic retry. */
  | 'replaced'
  /** Retries are used up. */
  | 'offline'
  | 'closed';

export const BACKOFF_BASE_MS = 1_000;
export const BACKOFF_CAP_MS = 30_000;
export const MAX_CONSECUTIVE_FAILURES = 8;
/** A connection that stays open this long resets the failure count. */
export const STABLE_AFTER_MS = 10_000;
/** A planned refresh that has not reopened the socket within this time shows the normal reconnecting state. */
export const SILENT_REFRESH_GRACE_MS = 5_000;
/** Player actions held during a planned refresh; more than this are dropped as if disconnected. */
export const MAX_HELD_ACTIONS = 32;

const OPEN = 1;
const MEMBERSHIP_TYPES: ReadonlySet<string> = new Set(['create', 'join', 'ping']);

export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason?: string }) => void) | null;
  onerror: (() => void) | null;
}

export interface StoredMembership {
  accountId: string;
  roomCode: string;
  playerId: string;
  reconnectToken: string;
  /** The name used to join, so a reclaim can resend it. */
  name: string;
}

export interface MembershipStore {
  load(): StoredMembership | null;
  save(membership: StoredMembership): void;
  clear(): void;
}

const StoredSchema = z.strictObject({
  accountId: z.string().min(1),
  roomCode: z.string().regex(/^[A-Z]{4}$/),
  playerId: z.string().min(1),
  reconnectToken: z.string().min(1).max(128),
  name: z.string().max(100),
});

/** Where the browser keeps its saved room membership. */
export const MEMBERSHIP_KEY = 'aah.membership';

/** A MembershipStore over the Web Storage interface. A malformed value counts as empty. */
export function createMembershipStore(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>, key = MEMBERSHIP_KEY): MembershipStore {
  return {
    load(): StoredMembership | null {
      try {
        const raw = storage.getItem(key);
        if (raw === null) {
          return null;
        }
        const parsed = StoredSchema.safeParse(JSON.parse(raw));
        return parsed.success ? parsed.data : null;
      } catch {
        return null;
      }
    },
    save(membership: StoredMembership): void {
      try {
        storage.setItem(key, JSON.stringify(membership));
      } catch {
        // Storage can be full or blocked. The seat then cannot be reclaimed after a reload.
      }
    },
    clear(): void {
      try {
        storage.removeItem(key);
      } catch {
        // Nothing to clear.
      }
    },
  };
}

export interface NetDeps {
  /** The current account id, or null when signed out. A change clears the stored membership. */
  accountId(): string | null;
  /** A fresh session token, or null when signed out. */
  getToken(): Promise<string | null>;
  fetch: typeof fetch;
  createSocket(url: string, protocols: string[]): SocketLike;
  /** The page origin, for example `https://game.example`. Selects `wss` on HTTPS pages. */
  origin: string;
  store: MembershipStore;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
  random(): number;
}

export interface NetHandlers {
  onMessage(message: ServerMessage): void;
  onStatus(status: NetStatus): void;
}

/** A sentence from build/03 section 16 that ends a stored seat. Matched by shape, not imported. */
const INVALID_CREDENTIALS = /^Reconnect credentials are invalid\./;
const ROOM_NOT_FOUND = /^Room [A-Z]{4} not found\.$/;

type PendingMembership = Extract<ClientMessage, { t: 'create' | 'join' }>;

export class NetClient {
  private status: NetStatus = 'idle';
  private attempt = 0;
  private socket: SocketLike | null = null;
  private retryTimer: unknown = null;
  private pingTimer: unknown = null;
  private stableTimer: unknown = null;
  /** Ends the quiet window of a planned refresh. */
  private refreshTimer: unknown = null;
  private failures = 0;
  private wanted = false;
  /** The create or join sent and not yet answered by `welcome` or `error`. */
  private membershipPending: PendingMembership | null = null;
  /** The single create or join waiting for a socket. */
  private queued: PendingMembership | null = null;
  /** Membership of this tab, in memory. Cleared on 4001 without touching the stored credentials. */
  private seated = false;
  /**
   * True from a planned refresh of a seated socket until the new welcome confirms the seat: player actions
   * sent meanwhile wait in held instead of being dropped.
   */
  private holding = false;
  private held: ClientMessage[] = [];
  private lastName = 'Player';

  constructor(
    private readonly deps: NetDeps,
    private readonly handlers: NetHandlers,
  ) {}

  getStatus(): NetStatus {
    return this.status;
  }

  /** True while a create or join awaits its answer. Gameplay is suppressed meanwhile. */
  isMembershipPending(): boolean {
    return this.membershipPending !== null || this.queued !== null;
  }

  /** Starts connecting. A stored membership of the current account is reclaimed once the socket opens. */
  connect(): void {
    this.wanted = true;
    this.failures = 0;
    this.begin();
  }

  /** Sends a message under the lifecycle rules. Returns whether it went out or was queued. */
  send(message: ClientMessage): boolean {
    if (message.t === 'create' || message.t === 'join') {
      // A move to another table makes held actions out of context.
      this.dropHeld();
      this.lastName = message.name;
      if (!this.isOpen()) {
        this.queued = message;
        return true;
      }
      this.sendMembership(message);
      return true;
    }
    if (this.holding && !MEMBERSHIP_TYPES.has(message.t)) {
      // A planned refresh: keep the action, in order, for the reclaimed seat.
      if (this.held.length >= MAX_HELD_ACTIONS) {
        return false;
      }
      this.held.push(message);
      return true;
    }
    if (!this.isOpen()) {
      return false;
    }
    if (!MEMBERSHIP_TYPES.has(message.t) && (this.membershipPending !== null || !this.seated)) {
      // Before welcome, or while a create or join is unanswered, gameplay is dropped.
      return false;
    }
    this.socket?.send(JSON.stringify(message));
    return true;
  }

  /** Deliberately release the server seat, forget its credentials, and stop automatic recovery. */
  leave(): void {
    this.deps.store.clear();
    this.stop(ROOM_LEAVE_REASON);
  }

  /** Stops everything: timers, pending attempts, and the socket. */
  close(): void {
    this.stop('Client closed');
  }

  private stop(reason: string): void {
    this.wanted = false;
    this.attempt += 1;
    this.stopTimers();
    this.detachSocket(true, reason);
    this.queued = null;
    this.membershipPending = null;
    this.seated = false;
    this.setStatus('closed');
  }

  /** The signed-in account changed. The old account's seat must not be reclaimed. */
  accountChanged(): void {
    const stored = this.deps.store.load();
    if (stored !== null && stored.accountId !== this.deps.accountId()) {
      this.deps.store.clear();
    }
    this.queued = null;
    this.membershipPending = null;
    this.seated = false;
    this.attempt += 1;
    this.stopTimers();
    this.detachSocket(true);
    if (this.wanted) {
      this.failures = 0;
      this.begin();
    }
  }

  // -------------------------------------------------------------------------

  private isOpen(): boolean {
    return this.socket !== null && this.socket.readyState === OPEN && this.status === 'open';
  }

  private setStatus(status: NetStatus): void {
    // Held actions survive only the quiet refresh and the reopened socket waiting for its welcome. Any
    // other state (retrying, closed, replaced, ...) drops them, as a disconnected client always has.
    if (status !== 'refreshing' && status !== 'open') {
      this.dropHeld();
    }
    if (this.status !== status) {
      this.status = status;
      this.handlers.onStatus(status);
    }
  }

  private stopTimers(): void {
    for (const handle of [this.retryTimer, this.stableTimer, this.refreshTimer]) {
      if (handle !== null) {
        this.deps.clearTimeout(handle);
      }
    }
    if (this.pingTimer !== null) {
      this.deps.clearInterval(this.pingTimer);
    }
    this.retryTimer = null;
    this.stableTimer = null;
    this.refreshTimer = null;
    this.pingTimer = null;
  }

  private detachSocket(close: boolean, reason = 'Client closed'): void {
    const socket = this.socket;
    this.socket = null;
    if (socket === null) {
      return;
    }
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.onerror = null;
    if (close) {
      try {
        socket.close(1000, reason);
      } catch {
        // Already closed.
      }
    }
  }

  /** One connection attempt: ticket first, then the socket. A newer attempt invalidates this one. */
  private begin(quiet = false): void {
    this.stopTimers();
    this.detachSocket(true);
    this.seated = false;
    this.membershipPending = null;
    const attempt = ++this.attempt;
    this.setStatus(quiet ? 'refreshing' : this.failures === 0 ? 'connecting' : 'retrying');
    void this.openWithTicket(attempt);
  }

  private async openWithTicket(attempt: number): Promise<void> {
    let ticket: string;
    try {
      const token = await this.deps.getToken();
      if (attempt !== this.attempt) {
        return;
      }
      if (token === null) {
        this.setStatus('auth-required');
        return;
      }
      const session = await this.deps.fetch(`${AUTH_BASE_PATH}${AUTH_PATHS.session}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (attempt !== this.attempt) {
        return;
      }
      if (session.status === 401) {
        this.setStatus('auth-required');
        return;
      }
      if (session.status === 403) {
        this.setStatus('not-approved');
        return;
      }
      if (!session.ok) {
        this.scheduleRetry(attempt);
        return;
      }
      const access = AccountAccessSchema.safeParse(await session.json());
      if (attempt !== this.attempt) {
        return;
      }
      if (!access.success) {
        this.scheduleRetry(attempt);
        return;
      }
      if (access.data.userId !== this.deps.accountId()) {
        this.setStatus('auth-required');
        return;
      }
      if (access.data.status !== 'approved') {
        this.setStatus('not-approved');
        return;
      }
      const response = await this.deps.fetch(`${AUTH_BASE_PATH}${AUTH_PATHS.socketTicket}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (attempt !== this.attempt) {
        return;
      }
      if (response.status === 401) {
        this.setStatus('auth-required');
        return;
      }
      if (response.status === 403) {
        this.setStatus('not-approved');
        return;
      }
      if (!response.ok) {
        this.scheduleRetry(attempt);
        return;
      }
      const body = TicketResponseSchema.safeParse(await response.json());
      if (attempt !== this.attempt) {
        return;
      }
      if (!body.success) {
        this.scheduleRetry(attempt);
        return;
      }
      ticket = body.data.ticket;
    } catch {
      // A network failure or a token supplier error is transient. A failed ticket request still
      // follows the backoff, even if the session is approved.
      if (attempt === this.attempt) {
        this.scheduleRetry(attempt);
      }
      return;
    }

    const url = `${this.deps.origin.replace(/^http/, 'ws')}/ws`;
    const socket = this.deps.createSocket(url, ticketSubprotocols(ticket));
    this.socket = socket;
    socket.onopen = () => {
      if (attempt === this.attempt) {
        this.onOpen(attempt);
      }
    };
    socket.onmessage = (event) => {
      if (attempt === this.attempt) {
        this.onFrame(event.data);
      }
    };
    socket.onclose = (event) => {
      if (attempt === this.attempt) {
        this.onClose(attempt, event.code, event.reason ?? '');
      }
    };
    socket.onerror = () => {
      // A close event follows.
    };
  }

  private onOpen(attempt: number): void {
    // A refresh with held actions keeps its grace running until the welcome; otherwise it is over.
    if (this.refreshTimer !== null && !this.holding) {
      this.deps.clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    this.setStatus('open');
    this.stableTimer = this.deps.setTimeout(() => {
      if (attempt === this.attempt) {
        this.failures = 0;
      }
    }, STABLE_AFTER_MS);
    this.pingTimer = this.deps.setInterval(() => {
      if (attempt === this.attempt && this.isOpen()) {
        this.socket?.send(JSON.stringify({ t: 'ping' } satisfies ClientMessage));
      }
    }, GAME_PING_INTERVAL_MS);

    // Reclaim a stored seat of this account, else send the one waiting create or join.
    const stored = this.deps.store.load();
    if (stored !== null && stored.accountId !== this.deps.accountId()) {
      this.deps.store.clear();
    }
    const current = this.deps.store.load();
    if (this.queued !== null) {
      const next = this.queued;
      this.queued = null;
      this.sendMembership(next);
    } else if (current !== null) {
      this.sendMembership({
        t: 'join',
        roomCode: current.roomCode,
        name: current.name,
        playerId: current.playerId,
        reconnectToken: current.reconnectToken,
      });
    }
    if (this.membershipPending === null) {
      // No seat to reclaim, so no welcome will come for the held actions.
      this.dropHeld();
    }
  }

  private sendMembership(message: PendingMembership): void {
    this.membershipPending = message;
    this.socket?.send(JSON.stringify(message));
  }

  private onFrame(data: unknown): void {
    if (typeof data !== 'string') {
      return;
    }
    let value: unknown;
    try {
      value = JSON.parse(data);
    } catch {
      return;
    }
    const parsed = ServerMessageSchema.safeParse(value);
    if (!parsed.success) {
      return;
    }
    const message = parsed.data as ServerMessage;
    if (message.t === 'welcome') {
      const accountId = this.deps.accountId();
      if (accountId !== null) {
        this.deps.store.save({
          accountId,
          roomCode: message.roomCode,
          playerId: message.playerId,
          reconnectToken: message.reconnectToken,
          name: this.lastName,
        });
      }
      this.membershipPending = null;
      this.seated = true;
    } else if (message.t === 'error' && this.membershipPending !== null) {
      // The reclaim failed: the held actions have no seat to go to.
      this.dropHeld();
      const pending = this.membershipPending;
      this.membershipPending = null;
      const stored = this.deps.store.load();
      const sameRoom = pending.t === 'join' && stored !== null &&
        pending.roomCode.trim().toUpperCase() === stored.roomCode;
      const failedReclaim = sameRoom && pending.playerId === stored?.playerId;
      // A refusal never unbinds a current seat. Only discard stored recovery credentials
      // when their own room/reclaim failed, not when an attempted move elsewhere failed.
      if (!this.seated && sameRoom &&
        (ROOM_NOT_FOUND.test(message.message) || (failedReclaim && INVALID_CREDENTIALS.test(message.message)))) {
        this.deps.store.clear();
      }
      // Otherwise a rejected create or join keeps any old seat, so `seated` stays as it was.
    }
    this.handlers.onMessage(message);
    if (message.t === 'welcome') {
      this.flushHeld();
    }
  }

  /** The seat is confirmed again after a planned refresh: send the held actions, oldest first. */
  private flushHeld(): void {
    if (this.refreshTimer !== null) {
      this.deps.clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
    const held = this.held;
    this.holding = false;
    this.held = [];
    for (const message of held) {
      this.send(message);
    }
  }

  private dropHeld(): void {
    this.holding = false;
    this.held = [];
  }

  private onClose(attempt: number, code: number, reason = ''): void {
    const wasSeated = this.seated;
    this.detachSocket(false);
    this.stopTimers();
    this.membershipPending = null;
    this.seated = false;

    if (code === CLOSE_CODES.sessionReplaced) {
      // Only this tab's in-memory seat ends. The shared credentials belong to the new tab.
      this.wanted = false;
      this.setStatus('replaced');
      return;
    }
    if (code === CLOSE_CODES.authRequired) {
      this.setStatus('auth-required');
      return;
    }
    if (!this.wanted) {
      this.setStatus('closed');
      return;
    }
    if (code === CLOSE_CODES.restart && reason === PLANNED_REFRESH_REASON) {
      this.refreshNow(wasSeated || this.holding);
      return;
    }
    // 1006, 1012, 1013, 1008, 1009, and anything else: back off, then reauthorize with a new ticket.
    this.scheduleRetry(attempt);
  }

  /**
   * A planned refresh (build/09): the gateway closed a healthy connection before the platform's
   * connection limit, and the seat is kept for the reclaim. Reconnect now, without backoff and without
   * counting a failure, and stay `refreshing` so the interface shows no outage. A ticket or network
   * failure falls back to the normal backoff (`retrying`), and so does a socket that has not opened when
   * the grace runs out.
   */
  private refreshNow(seated: boolean): void {
    this.begin(true);
    // Only a seated socket has somewhere to send held actions; the welcome of the reclaim releases them.
    this.holding = seated;
    const attempt = this.attempt;
    this.refreshTimer = this.deps.setTimeout(() => {
      this.refreshTimer = null;
      if (attempt !== this.attempt) {
        return;
      }
      if (this.status === 'refreshing') {
        this.setStatus('retrying');
      } else {
        // The socket reopened but the seat was not confirmed in time: the held actions are stale.
        this.dropHeld();
      }
    }, SILENT_REFRESH_GRACE_MS);
  }

  private scheduleRetry(attempt: number): void {
    if (attempt !== this.attempt || !this.wanted) {
      return;
    }
    this.failures += 1;
    if (this.failures > MAX_CONSECUTIVE_FAILURES) {
      this.setStatus('offline');
      return;
    }
    this.setStatus('retrying');
    this.retryTimer = this.deps.setTimeout(() => {
      this.retryTimer = null;
      if (attempt === this.attempt) {
        this.begin();
      }
    }, backoffDelay(this.failures, this.deps.random()));
  }
}

/**
 * Capped exponential delay with jitter: the exponential step doubles from 1 s up to 30 s, and the
 * wait is that step scaled into its upper half by `random` in [0, 1).
 */
export function backoffDelay(failures: number, random: number): number {
  const step = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, failures - 1));
  return Math.round(step * (0.5 + 0.5 * random));
}
