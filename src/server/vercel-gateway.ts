// Vercel gateway (build/09 "Optional distributed gateway and worker"). `src/server/vercel.ts` builds
// one gateway from this module and `api/server.ts` re-exports its HTTP server. One Function serves
// /api/auth/*, /health, /ready, and the /ws upgrade; Vercel's CDN serves the built client. The
// Function verifies the Clerk session and approval exactly as the single-process server does, issues
// and consumes socket tickets in Redis, and forwards each admitted socket to the game worker through
// Redis. It holds network sockets only, never rooms.
//
// Settings come from the Vercel project environment. PORT, BIND_HOST, TRUSTED_PROXIES and the client
// build check do not apply: Vercel owns the listener and the CDN, and the client address is the
// first entry of `x-vercel-forwarded-for`, which Vercel sets at its ingress. No `.env` or
// `game-access.config.json` is read.

import type http from 'node:http';
import { buildAccounts } from './accounts.js';
import { normalizeAddress } from './proxy.js';
import { RelayGateway } from './relay-gateway.js';
import { createRedisRelayStore, createSharedLock, type RelayStore } from './relay-store.js';
import { createServer, type ServerHandle } from './server.js';
import { RedisTicketStore } from './socket-tickets.js';

type Env = Readonly<Record<string, string | undefined>>;

function log(line: string): void {
  process.stderr.write(`[gateway] ${line}\n`);
}

/** The client address Vercel saw: the first entry of `x-vercel-forwarded-for`, else the peer. */
export function vercelClientAddress(req: http.IncomingMessage): string {
  const header = req.headers['x-vercel-forwarded-for'];
  const value = Array.isArray(header) ? header[0] : header;
  return normalizeAddress(value?.split(',')[0]) ?? normalizeAddress(req.socket.remoteAddress) ?? 'unknown';
}

export interface VercelGatewayOptions {
  env?: Env;
  /** Tests only: replaces the Redis store. */
  store?: RelayStore | null;
}

/**
 * Builds the gateway. Without a usable REDIS_URL, or without the account settings, it fails closed:
 * /ready and /api/auth answer 503 and every upgrade is refused.
 */
export function createVercelGateway(options: VercelGatewayOptions = {}): ServerHandle {
  const env = options.env ?? process.env;
  let store: RelayStore | null = options.store ?? null;
  if (options.store === undefined) {
    const url = env.REDIS_URL?.trim() ?? '';
    if (url === '') {
      log('REDIS_URL is not set: game connections and account endpoints are unavailable.');
    } else {
      try {
        store = createRedisRelayStore({ url, log });
      } catch {
        log('REDIS_URL is not usable: game connections and account endpoints are unavailable.');
      }
    }
  }

  let gateway: RelayGateway | undefined;
  const accounts =
    store === null
      ? undefined
      : buildAccounts({
          env,
          mode: 'production',
          tickets: new RedisTicketStore({ backend: store, now: () => Date.now() }),
          sharedLock: createSharedLock(store),
          onRevoked: (userId) => {
            if (gateway === undefined) {
              return;
            }
            void gateway.revoke(userId);
          },
        });
  if (store !== null && accounts === undefined) {
    log('Accounts are not configured or are invalid. Check CLERK_SECRET_KEY, GAME_OWNER_EMAIL, and APP_PUBLIC_URL.');
  }
  if (store !== null) {
    gateway = new RelayGateway({ store, log });
  }
  const relay = gateway;

  return createServer({
    mode: 'production',
    externalClient: true,
    ...(accounts === undefined ? {} : { accounts }),
    ...(relay === undefined ? {} : { gateway: relay, readiness: () => relay.readiness() }),
    clientAddress: vercelClientAddress,
  });
}
