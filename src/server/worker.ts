// The relay worker process (build/09 "Optional distributed gateway and worker"): the one room
// authority behind the Vercel gateways. It runs the existing room Runtime (rooms, games, AI players,
// narrator, screening, ice breakers, model calls) and talks to the gateways only through Redis.
// Browsers never reach it; its only listening port is the health server on 8081.
//
// Start: take the worker lease (retrying every second while another epoch holds it), then build the
// Runtime and read commands. /health answers 200 only while this process holds the lease.
// Stop (SIGTERM, SIGINT, a lost lease, or a failed publish): stop reading commands, close every
// relayed socket with 1012 so browsers reconnect, abort every room, wait a bounded time for the
// last publishes, release the lease if it is still ours, close Redis, and exit.
//
// Settings come from the environment only (the hosting platform injects them). REDIS_URL is
// required. PORT, BIND_HOST, TRUSTED_PROXIES, the client build, and the account settings do not
// apply here: the gateway verifies accounts and forwards trusted principals.

import { randomUUID } from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HostingConfigError, LlmConfigError, loadLlmSettings, readShutdownTimeout } from './config.js';
import { applyEnvFile, readEnvFile } from './env.js';
import { buildLlmRuntimeOptions } from './llm.js';
import { RELAY_CLOSE } from './relay-protocol.js';
import { createRedisRelayStore, type RelayStore } from './relay-store.js';
import { RelayWorker, WorkerLease } from './relay-worker.js';
import { Runtime } from './runtime.js';

/** The worker's health port. vercel.json probes `GET :8081/health`. */
export const WORKER_HEALTH_PORT = 8081;

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EXIT_BACKSTOP_MS = 3_000;

type StopReason = 'signal' | 'lease_lost' | 'publish_failed';

function oneLine(text: string): string {
  return text.replace(/\s*\r?\n\s*/g, ' ');
}

function log(line: string): void {
  process.stderr.write(`[worker] ${oneLine(line)}\n`);
}

function blank(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed === '' ? undefined : trimmed;
}

function withTimeout(work: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref();
    void work.then(
      () => {
        clearTimeout(timer);
        resolve();
      },
      () => {
        clearTimeout(timer);
        resolve();
      },
    );
  });
}

async function main(): Promise<void> {
  // A local `.env` is a fallback for a local run; the container receives injected settings only.
  applyEnvFile(process.env, readEnvFile(path.join(PROJECT_ROOT, '.env')));

  const redisUrl = blank(process.env.REDIS_URL);
  if (redisUrl === undefined) {
    log('REDIS_URL is required for the game worker.');
    process.exitCode = 1;
    return;
  }
  let llm: ReturnType<typeof loadLlmSettings>;
  let shutdownTimeoutMs: number;
  try {
    llm = loadLlmSettings(process.env);
    shutdownTimeoutMs = readShutdownTimeout(process.env);
  } catch (error) {
    log(error instanceof LlmConfigError || error instanceof HostingConfigError ? error.message : 'Worker failed to start.');
    process.exitCode = 1;
    return;
  }

  let store: RelayStore;
  try {
    store = createRedisRelayStore({ url: redisUrl, log: (line) => log(line) });
  } catch (error) {
    log(error instanceof Error ? error.message : 'REDIS_URL is not usable.');
    process.exitCode = 1;
    return;
  }

  const epoch = randomUUID();
  let runtime: Runtime | undefined;
  let relay: RelayWorker | undefined;
  let serving = false;
  let stopping: Promise<void> | undefined;

  const health = http.createServer((req, res) => {
    const target = (req.url ?? '').split('?')[0];
    if (target !== '/health' || (req.method !== 'GET' && req.method !== 'HEAD')) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : '{"error":"not_found"}');
      return;
    }
    const ok = serving && lease.isHeld;
    const body = ok ? '{"status":"ok"}' : '{"status":"unavailable"}';
    res.writeHead(ok ? 200 : 503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : body);
  });

  const stop = (reason: StopReason): Promise<void> => {
    stopping ??= (async () => {
      serving = false;
      const backstop = setTimeout(() => {
        log('Shutdown did not finish in time; exiting.');
        process.exit(1);
      }, shutdownTimeoutMs + EXIT_BACKSTOP_MS);
      backstop.unref();
      log(
        reason === 'signal'
          ? 'Stopping: closing every game connection and room.'
          : reason === 'lease_lost'
            ? 'The worker lease was lost or taken by another worker; stopping so only one worker owns rooms.'
            : 'Stopping after a failed publish.',
      );
      relay?.stop();
      // Browsers reconnect on 1012. Rooms end with this process; they return to the menu.
      relay?.closeAll(RELAY_CLOSE.restarted.code, RELAY_CLOSE.restarted.reason);
      runtime?.shutdown();
      if (relay !== undefined) {
        await withTimeout(relay.settled(), shutdownTimeoutMs);
      }
      await withTimeout(lease.release(), 2_000);
      await withTimeout(store.close(), 2_000);
      health.close();
      process.exit(reason === 'signal' ? 0 : 1);
    })();
    return stopping;
  };

  const lease = new WorkerLease({
    store,
    epoch,
    onLost: () => {
      void stop('lease_lost');
    },
  });

  const onSignal = (signal: NodeJS.Signals): void => {
    log(`Received ${signal}.`);
    void stop('signal');
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  try {
    await new Promise<void>((resolve, reject) => {
      health.once('error', reject);
      health.listen(WORKER_HEALTH_PORT, '0.0.0.0', () => {
        health.off('error', reject);
        resolve();
      });
    });
  } catch {
    log(`Could not listen on port ${WORKER_HEALTH_PORT} for health checks.`);
    await withTimeout(store.close(), 2_000);
    process.exitCode = 1;
    return;
  }

  log(`Waiting for the worker lease (epoch ${epoch.slice(0, 8)}).`);
  if (!(await lease.acquire())) {
    return;
  }
  if (stopping !== undefined) {
    return;
  }
  runtime = new Runtime(buildLlmRuntimeOptions(llm, { log: (line) => process.stderr.write(`[llm] ${oneLine(line)}\n`) }));
  relay = new RelayWorker({
    store,
    epoch,
    runtime,
    log: (line) => log(line),
    onFatal: () => {
      void stop('publish_failed');
    },
  });
  relay.start();
  serving = true;
  log(`Holding the worker lease; serving rooms (AI ${llm.llmMode}).`);
}

void main();
