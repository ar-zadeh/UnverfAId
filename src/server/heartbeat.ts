// Protocol heartbeat (build/09 "Liveness and close codes"): a ping every 30 seconds, and a client
// that has not answered the previous ping is terminated. The timer is disposed with the server.

import type { WebSocket } from 'ws';
import { HEARTBEAT_INTERVAL_MS } from '../shared/access.js';

export interface Heartbeat {
  /** Starts watching a socket. It counts as alive until the first missed ping. */
  track(socket: WebSocket): void;
  /** Stops the timer. Sockets stay as they are. */
  dispose(): void;
}

export function createHeartbeat(intervalMs: number = HEARTBEAT_INTERVAL_MS): Heartbeat {
  const alive = new WeakMap<WebSocket, boolean>();
  const tracked = new Set<WebSocket>();

  const timer = setInterval(() => {
    for (const socket of [...tracked]) {
      if (alive.get(socket) !== true) {
        tracked.delete(socket);
        socket.terminate();
        continue;
      }
      alive.set(socket, false);
      try {
        socket.ping();
      } catch {
        tracked.delete(socket);
        socket.terminate();
      }
    }
  }, intervalMs);
  timer.unref();

  return {
    track(socket: WebSocket): void {
      alive.set(socket, true);
      tracked.add(socket);
      socket.on('pong', () => {
        alive.set(socket, true);
      });
      socket.once('close', () => {
        tracked.delete(socket);
      });
    },
    dispose(): void {
      clearInterval(timer);
      tracked.clear();
    },
  };
}
