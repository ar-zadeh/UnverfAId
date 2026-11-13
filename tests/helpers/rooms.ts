// Test-only room runtime builder: a Runtime on a fake clock with seeded randomness and sequential
// ids and tokens, plus helpers that open fake connections and drive the lobby.
// Nothing under src/ imports this file.

import { Runtime, type RuntimeOptions } from '../../src/server/runtime.js';
import { mulberry32 } from '../../src/shared/random.js';
import type { ClientMessage, GameConfig } from '../../src/shared/protocol.js';
import { createFakeClock, type FakeClock } from './fake-clock.js';
import { fakeConnection, frame, type FakeConnection } from './fake-connection.js';

export const START_MS = 1_700_000_000_000;

export interface RoomHarness {
  readonly clock: FakeClock;
  readonly runtime: Runtime;
  /** Opens a connection for an account label and registers it. `syncClose` disconnects inside `close()`. */
  open(label: string, options?: { ip?: string; syncClose?: boolean }): FakeConnection;
  send(conn: FakeConnection, message: ClientMessage): void;
  /** Creates a room as `label` and returns the connection, room code, and the creator's welcome. */
  createRoom(label: string, name?: string): { conn: FakeConnection; code: string; playerId: string; token: string };
  /** Joins `code` as `label` and returns the connection and its welcome. */
  joinRoom(label: string, code: string, name?: string): { conn: FakeConnection; playerId: string; token: string };
  /** Applies a config change as the host. */
  configure(conn: FakeConnection, config: Partial<GameConfig>): void;
}

export function createRoomHarness(options: RuntimeOptions = {}): RoomHarness {
  const clock = createFakeClock(START_MS);
  let nextId = 0;
  let nextToken = 0;
  const runtime = new Runtime({
    clock,
    gameRandom: mulberry32(7),
    codeRandom: mulberry32(11),
    newId: () => `00000000-0000-4000-8000-${String((nextId += 1)).padStart(12, '0')}`,
    newToken: () => `token-${(nextToken += 1)}-${'x'.repeat(20)}`,
    ...options,
  });

  const harness: RoomHarness = {
    clock,
    runtime,
    open(label, opts = {}) {
      const conn = fakeConnection(label, opts.ip);
      conn.onClose = () => {
        if (opts.syncClose === true) {
          runtime.disconnect(conn);
        } else {
          queueMicrotask(() => {
            runtime.disconnect(conn);
          });
        }
      };
      runtime.connect(conn);
      return conn;
    },
    send(conn, message) {
      runtime.receive(conn, frame(message));
    },
    createRoom(label, name = label) {
      const conn = harness.open(label);
      harness.send(conn, { t: 'create', name });
      const welcome = conn.last('welcome');
      if (welcome === undefined) {
        throw new Error(`create failed for ${label}: ${conn.frames.join(' | ')}`);
      }
      return { conn, code: welcome.roomCode, playerId: welcome.playerId, token: welcome.reconnectToken };
    },
    joinRoom(label, code, name = label) {
      const conn = harness.open(label);
      harness.send(conn, { t: 'join', roomCode: code, name });
      const welcome = conn.last('welcome');
      if (welcome === undefined) {
        throw new Error(`join failed for ${label}: ${conn.frames.join(' | ')}`);
      }
      return { conn, playerId: welcome.playerId, token: welcome.reconnectToken };
    },
    configure(conn, config) {
      harness.send(conn, { t: 'config', config });
    },
  };
  return harness;
}
