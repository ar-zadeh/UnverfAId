// Relay storage (build/09 "Optional distributed gateway and worker"). Every Redis operation the
// gateway and the worker use sits behind the RelayStore interface, so the relay logic is tested
// against an in-memory fake and only this file talks to ioredis. The bounded push, the lease renewal
// and release, and the lock release are Lua scripts, so each is one atomic step.
//
// Redis errors can contain the connection URL and its credentials. Nothing here logs an error
// object or the URL: each client has a no-op 'error' listener and reports a fixed sentence at most
// once per 30 seconds.

import { randomUUID } from 'node:crypto';
import { Redis, type RedisOptions } from 'ioredis';
import type { SharedLock } from './access.js';
import { RELAY_LIMITS, relayKeys, type RelayKeys } from './relay-protocol.js';
import type { TicketBackend } from './socket-tickets.js';

export interface RelayStore extends TicketBackend {
  /** Appends one command unless the list already holds the maximum; refreshes the list expiry. */
  pushCommand(payload: string): Promise<'queued' | 'full'>;
  /** Waits up to `timeoutSeconds` for the next command (BLPOP on its own connection). */
  popCommand(timeoutSeconds: number): Promise<string | null>;
  /** Publishes one event on a gateway's channel. */
  publish(gatewayId: string, payload: string): Promise<void>;
  /**
   * Subscribes to a gateway's channel and resolves once Redis confirmed the subscription.
   * `onLost` runs when the subscriber connection drops, because events may have been missed.
   */
  subscribe(gatewayId: string, onEvent: (payload: string) => void, onLost: () => void): Promise<void>;
  /** The epoch of the worker that holds the lease, or null. */
  readLease(): Promise<string | null>;
  /** `SET lease epoch NX PX ttl`. */
  acquireLease(epoch: string, ttlMs: number): Promise<boolean>;
  /** Extends the lease only while it still holds `epoch`. */
  renewLease(epoch: string, ttlMs: number): Promise<boolean>;
  /** Deletes the lease only while it still holds `epoch`. */
  releaseLease(epoch: string): Promise<void>;
  acquireLock(name: string, token: string, ttlMs: number): Promise<boolean>;
  releaseLock(name: string, token: string): Promise<void>;
  /** Closes every connection. A pending popCommand rejects. */
  close(): Promise<void>;
}

/** Refuses the push when the list is full, else appends and refreshes the expiry. */
export const PUSH_COMMAND_SCRIPT = `
if redis.call('LLEN', KEYS[1]) >= tonumber(ARGV[2]) then
  return 0
end
redis.call('RPUSH', KEYS[1], ARGV[1])
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[3]))
return 1
`;

/** Compare-and-PEXPIRE. */
export const RENEW_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], tonumber(ARGV[2]))
end
return 0
`;

/** Compare-and-DEL. */
export const RELEASE_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

export interface RedisRelayStoreOptions {
  /** REDIS_URL. Never logged. */
  url: string;
  /** Key prefix. Default `aah:v1:`. Tests use a disposable prefix. */
  prefix?: string;
  log?: (line: string) => void;
  limits?: Pick<typeof RELAY_LIMITS, 'maxQueuedCommands' | 'commandsExpirySeconds'>;
}

const ERROR_LOG_INTERVAL_MS = 30_000;
/** Deadline for a non-blocking command, so a stalled connection becomes an error, not a hang. */
const COMMAND_TIMEOUT_MS = 5_000;

const BASE_OPTIONS: RedisOptions = {
  connectTimeout: 5_000,
  maxRetriesPerRequest: 2,
  enableReadyCheck: true,
};

/** Builds the store. Connections open at once for commands and on first use for BLPOP and pub/sub. */
export function createRedisRelayStore(options: RedisRelayStoreOptions): RelayStore {
  const keys: RelayKeys = relayKeys(options.prefix);
  const log = options.log ?? ((line: string) => process.stderr.write(`[relay] ${line}\n`));
  const limits = options.limits ?? RELAY_LIMITS;

  const quiet = (client: Redis, role: string): Redis => {
    let lastLogged = 0;
    client.on('error', () => {
      const now = Date.now();
      if (now - lastLogged >= ERROR_LOG_INTERVAL_MS) {
        lastLogged = now;
        log(`Redis ${role} connection error; retrying.`);
      }
    });
    return client;
  };

  const open = (role: string, extra: RedisOptions): Redis => {
    try {
      return quiet(new Redis(options.url, { ...BASE_OPTIONS, ...extra }), role);
    } catch {
      // The constructor message could repeat the URL.
      throw new Error('REDIS_URL is not a usable Redis URL.');
    }
  };

  const main = open('command', { commandTimeout: COMMAND_TIMEOUT_MS });
  // BLPOP waits up to 30 s, so its connection has no command timeout.
  let blocking: Redis | undefined;
  let subscriber: Redis | undefined;
  const handlers = new Map<string, { onEvent: (payload: string) => void; onLost: () => void }>();

  const subscriberClient = (): Redis => {
    if (subscriber !== undefined) {
      return subscriber;
    }
    const client = open('subscriber', { commandTimeout: COMMAND_TIMEOUT_MS });
    client.on('message', (channel: string, message: string) => {
      handlers.get(channel)?.onEvent(message);
    });
    // A dropped subscriber may have missed events. ioredis resubscribes on reconnect; the owners
    // close their sockets so browsers rejoin with fresh state.
    client.on('close', () => {
      for (const handler of handlers.values()) {
        handler.onLost();
      }
    });
    subscriber = client;
    return client;
  };

  return {
    async pushCommand(payload) {
      const result = await main.eval(
        PUSH_COMMAND_SCRIPT,
        1,
        keys.commands,
        payload,
        String(limits.maxQueuedCommands),
        String(limits.commandsExpirySeconds),
      );
      return Number(result) === 1 ? 'queued' : 'full';
    },

    async popCommand(timeoutSeconds) {
      blocking ??= open('worker queue', { maxRetriesPerRequest: 1 });
      const result = await blocking.blpop(keys.commands, timeoutSeconds);
      return result === null ? null : result[1];
    },

    async publish(gatewayId, payload) {
      await main.publish(keys.gateway(gatewayId), payload);
    },

    async subscribe(gatewayId, onEvent, onLost) {
      const channel = keys.gateway(gatewayId);
      handlers.set(channel, { onEvent, onLost });
      await subscriberClient().subscribe(channel);
    },

    async readLease() {
      return main.get(keys.worker);
    },

    async acquireLease(epoch, ttlMs) {
      return (await main.set(keys.worker, epoch, 'PX', ttlMs, 'NX')) === 'OK';
    },

    async renewLease(epoch, ttlMs) {
      return Number(await main.eval(RENEW_SCRIPT, 1, keys.worker, epoch, String(ttlMs))) === 1;
    },

    async releaseLease(epoch) {
      await main.eval(RELEASE_SCRIPT, 1, keys.worker, epoch);
    },

    async putTicket(ticket, record, ttlSeconds) {
      return (await main.set(keys.ticket(ticket), record, 'EX', ttlSeconds, 'NX')) === 'OK';
    },

    async takeTicket(ticket) {
      return main.getdel(keys.ticket(ticket));
    },

    async acquireLock(name, token, ttlMs) {
      return (await main.set(keys.lock(name), token, 'PX', ttlMs, 'NX')) === 'OK';
    },

    async releaseLock(name, token) {
      await main.eval(RELEASE_SCRIPT, 1, keys.lock(name), token);
    },

    async close() {
      handlers.clear();
      // disconnect() ends a pending BLPOP at once; quit() lets queued publishes finish first.
      blocking?.disconnect();
      await Promise.allSettled([main.quit(), subscriber?.quit() ?? Promise.resolve('OK')]);
    },
  };
}

export interface SharedLockOptions {
  /** How long the lock lives if its holder dies. */
  ttlMs?: number;
  /** How long to wait for the lock before giving up. */
  waitMs?: number;
  retryMs?: number;
}

/**
 * Per-key mutual exclusion across gateway instances (build/09 "Approval persistence": a process-local
 * lock cannot stop two gateways from sending the first email twice). Rejects when the lock cannot
 * be taken in time; the access service reports that as a temporary outage.
 */
export function createSharedLock(store: Pick<RelayStore, 'acquireLock' | 'releaseLock'>, options: SharedLockOptions = {}): SharedLock {
  const ttlMs = options.ttlMs ?? 15_000;
  const waitMs = options.waitMs ?? 8_000;
  const retryMs = options.retryMs ?? 100;
  return async <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const token = randomUUID();
    const deadline = Date.now() + waitMs;
    for (;;) {
      let taken = false;
      try {
        taken = await store.acquireLock(key, token, ttlMs);
      } catch {
        throw new Error('The shared lock is unavailable.');
      }
      if (taken) {
        break;
      }
      if (Date.now() >= deadline) {
        throw new Error('The shared lock is busy.');
      }
      await new Promise<void>((resolve) => {
        setTimeout(resolve, retryMs);
      });
    }
    try {
      return await task();
    } finally {
      await store.releaseLock(key, token).catch(() => undefined);
    }
  };
}
