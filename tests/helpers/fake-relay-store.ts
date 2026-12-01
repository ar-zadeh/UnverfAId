// Test-only in-memory stand-in for the Redis relay store (src/server/relay-store.ts). It keeps the
// semantics the relay depends on: a bounded FIFO command list read by a blocking pop, per-gateway
// channels delivered in publish order, a lease with NX, compare-and-renew and compare-and-release,
// tickets with `SET EX NX` and `GETDEL`, and locks. Time comes from `Date.now()`, so Vitest fake
// timers drive expiry. Failure switches let a test break one operation at a time.
// Nothing under src/ imports this file.

import type { RelayStore } from '../../src/server/relay-store.js';
import { parseCommand, type RelayCommand } from '../../src/server/relay-protocol.js';

interface Expiring {
  value: string;
  expiresAt: number;
}

interface Subscriber {
  onEvent: (payload: string) => void;
  onLost: () => void;
}

interface PopWaiter {
  resolve: (value: string | null) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class FakeRelayStore implements RelayStore {
  /** Commands waiting in the list, oldest first. */
  readonly commands: string[] = [];
  /** Every command ever pushed, in order (including ones already popped). */
  readonly pushed: string[] = [];
  /** Every publish, in order. */
  readonly published: { gatewayId: string; payload: string }[] = [];
  maxQueued = 2_000;
  failPush = false;
  failPublish = false;
  failRead = false;
  failSubscribe = false;
  closed = false;

  private lease: Expiring | null = null;
  private readonly tickets = new Map<string, Expiring>();
  private readonly locks = new Map<string, Expiring>();
  private readonly subscribers = new Map<string, Subscriber[]>();
  private readonly waiters: PopWaiter[] = [];

  // -- commands ---------------------------------------------------------------

  async pushCommand(payload: string): Promise<'queued' | 'full'> {
    if (this.failPush || this.closed) {
      throw new Error('push failed');
    }
    if (this.commands.length >= this.maxQueued) {
      return 'full';
    }
    this.pushed.push(payload);
    const waiter = this.waiters.shift();
    if (waiter !== undefined) {
      clearTimeout(waiter.timer);
      waiter.resolve(payload);
    } else {
      this.commands.push(payload);
    }
    return 'queued';
  }

  popCommand(timeoutSeconds: number): Promise<string | null> {
    if (this.closed) {
      return Promise.reject(new Error('closed'));
    }
    const next = this.commands.shift();
    if (next !== undefined) {
      return Promise.resolve(next);
    }
    return new Promise((resolve, reject) => {
      const waiter: PopWaiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          const index = this.waiters.indexOf(waiter);
          if (index !== -1) {
            this.waiters.splice(index, 1);
          }
          resolve(null);
        }, timeoutSeconds * 1000),
      };
      this.waiters.push(waiter);
    });
  }

  /** Removes and parses every queued command. */
  takeCommands(): RelayCommand[] {
    return this.commands.splice(0).map((raw) => {
      const parsed = parseCommand(raw);
      if (parsed === null) {
        throw new Error(`malformed command: ${raw}`);
      }
      return parsed;
    });
  }

  // -- events -----------------------------------------------------------------

  async publish(gatewayId: string, payload: string): Promise<void> {
    if (this.failPublish || this.closed) {
      throw new Error('publish failed');
    }
    this.published.push({ gatewayId, payload });
    for (const subscriber of this.subscribers.get(gatewayId) ?? []) {
      // Delivered after the publish resolves, in publish order, like a network round trip.
      queueMicrotask(() => {
        subscriber.onEvent(payload);
      });
    }
  }

  async subscribe(gatewayId: string, onEvent: (payload: string) => void, onLost: () => void): Promise<void> {
    if (this.failSubscribe || this.closed) {
      throw new Error('subscribe failed');
    }
    const list = this.subscribers.get(gatewayId) ?? [];
    list.push({ onEvent, onLost });
    this.subscribers.set(gatewayId, list);
  }

  /** Simulates a dropped subscriber connection. */
  dropSubscriptions(): void {
    const all = [...this.subscribers.values()].flat();
    this.subscribers.clear();
    for (const subscriber of all) {
      subscriber.onLost();
    }
  }

  /** Published events for one gateway, parsed. */
  eventsFor(gatewayId: string): unknown[] {
    return this.published.filter((entry) => entry.gatewayId === gatewayId).map((entry) => JSON.parse(entry.payload) as unknown);
  }

  // -- lease ------------------------------------------------------------------

  async readLease(): Promise<string | null> {
    if (this.failRead || this.closed) {
      throw new Error('read failed');
    }
    return this.live(this.lease)?.value ?? null;
  }

  async acquireLease(epoch: string, ttlMs: number): Promise<boolean> {
    if (this.failRead || this.closed) {
      throw new Error('acquire failed');
    }
    if (this.live(this.lease) !== null) {
      return false;
    }
    this.lease = { value: epoch, expiresAt: Date.now() + ttlMs };
    return true;
  }

  async renewLease(epoch: string, ttlMs: number): Promise<boolean> {
    if (this.failRead || this.closed) {
      throw new Error('renew failed');
    }
    const lease = this.live(this.lease);
    if (lease === null || lease.value !== epoch) {
      return false;
    }
    lease.expiresAt = Date.now() + ttlMs;
    return true;
  }

  async releaseLease(epoch: string): Promise<void> {
    if (this.live(this.lease)?.value === epoch) {
      this.lease = null;
    }
  }

  /** Test control: another worker takes or holds the lease. */
  setLease(epoch: string | null, ttlMs = 30_000): void {
    this.lease = epoch === null ? null : { value: epoch, expiresAt: Date.now() + ttlMs };
  }

  // -- tickets and locks -----------------------------------------------------

  async putTicket(ticket: string, record: string, ttlSeconds: number): Promise<boolean> {
    if (this.closed) {
      throw new Error('closed');
    }
    if (this.live(this.tickets.get(ticket)) !== null) {
      return false;
    }
    this.tickets.set(ticket, { value: record, expiresAt: Date.now() + ttlSeconds * 1000 });
    return true;
  }

  async takeTicket(ticket: string): Promise<string | null> {
    if (this.closed) {
      throw new Error('closed');
    }
    const entry = this.live(this.tickets.get(ticket));
    this.tickets.delete(ticket);
    return entry?.value ?? null;
  }

  /** Test control: writes a raw ticket value. */
  plantTicket(ticket: string, value: string, ttlSeconds = 20): void {
    this.tickets.set(ticket, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  get ticketCount(): number {
    return [...this.tickets.values()].filter((entry) => this.live(entry) !== null).length;
  }

  async acquireLock(name: string, token: string, ttlMs: number): Promise<boolean> {
    if (this.live(this.locks.get(name)) !== null) {
      return false;
    }
    this.locks.set(name, { value: token, expiresAt: Date.now() + ttlMs });
    return true;
  }

  async releaseLock(name: string, token: string): Promise<void> {
    if (this.live(this.locks.get(name))?.value === token) {
      this.locks.delete(name);
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    for (const waiter of this.waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error('closed'));
    }
  }

  private live(entry: Expiring | null | undefined): Expiring | null {
    if (entry === null || entry === undefined || entry.expiresAt <= Date.now()) {
      return null;
    }
    return entry;
  }
}

/** Lets pending promise chains run. Independent of fake timers. */
export async function flushPromises(rounds = 200): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await Promise.resolve();
  }
}
