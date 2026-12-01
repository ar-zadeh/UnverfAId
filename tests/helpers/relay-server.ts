// Test-only relay deployment on loopback: a real HTTP and WebSocket gateway (createServer with a
// RelayGateway and Redis-style tickets), a RelayWorker with a real room Runtime, and the in-memory
// relay store between them, over a fake identity provider. It plays the Vercel topology in one
// process. Nothing under src/ imports this file.

import { onTestFinished } from 'vitest';
import { AccessService } from '../../src/server/access.js';
import { OriginPolicy } from '../../src/server/origin.js';
import { RelayGateway } from '../../src/server/relay-gateway.js';
import type { RelayLimits } from '../../src/server/relay-protocol.js';
import { createSharedLock } from '../../src/server/relay-store.js';
import { RelayWorker } from '../../src/server/relay-worker.js';
import { Runtime, type RuntimeOptions } from '../../src/server/runtime.js';
import { RedisTicketStore } from '../../src/server/socket-tickets.js';
import { OWNER_EMAIL } from './account-server.js';
import { FakeIdentity, FakeNotifier } from './fake-identity.js';
import { FakeRelayStore } from './fake-relay-store.js';
import { startTestServer, type TestServer } from './server.js';

export const RELAY_EPOCH = 'epoch-loopback';

export interface RelayServer {
  readonly server: TestServer;
  readonly port: number;
  readonly origin: string;
  readonly identity: FakeIdentity;
  readonly store: FakeRelayStore;
  readonly gateway: RelayGateway;
  readonly worker: RelayWorker;
  readonly runtime: Runtime;
  readonly ownerToken: string;
}

export interface RelayServerOptions {
  gatewayLimits?: Partial<RelayLimits>;
  runtime?: RuntimeOptions;
  reauthMs?: number;
}

/** Starts the gateway and the worker. Call `useTestServers()` in the test file. */
export async function startRelayServer(options: RelayServerOptions = {}): Promise<RelayServer> {
  const store = new FakeRelayStore();
  store.setLease(RELAY_EPOCH, 60 * 60_000);
  const identity = new FakeIdentity();
  const tickets = new RedisTicketStore({ backend: store, now: () => Date.now() });
  const gateway = new RelayGateway({ store, id: 'gw-loopback', limits: options.gatewayLimits });
  const service = new AccessService({
    provider: identity,
    notifier: new FakeNotifier(),
    ownerEmail: OWNER_EMAIL,
    tickets,
    now: () => Date.now(),
    sharedLock: createSharedLock(store, { retryMs: 5 }),
    onRevoked: (userId) => {
      void gateway.revoke(userId);
    },
  });
  const runtime = new Runtime(options.runtime);
  const worker = new RelayWorker({ store, epoch: RELAY_EPOCH, runtime });
  worker.start();
  onTestFinished(async () => {
    worker.stop();
    runtime.shutdown();
    await store.close();
  });
  const ownerToken = identity.addUser('boss', { email: OWNER_EMAIL });
  const server = await startTestServer({
    accounts: {
      service,
      tickets,
      origins: new OriginPolicy({ publicUrl: null, allowHostOrigin: true }),
    },
    gateway,
    // Wired exactly as src/server/vercel-gateway.ts does: /ready follows the worker lease.
    readiness: () => gateway.readiness(),
    ...(options.reauthMs === undefined ? {} : { reauthMs: options.reauthMs }),
  });
  return {
    server,
    port: server.port,
    origin: `http://127.0.0.1:${server.port}`,
    identity,
    store,
    gateway,
    worker,
    runtime,
    ownerToken,
  };
}
