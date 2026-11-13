// Test-only socket stand-in for the room runtime. It records every frame the runtime sends and
// every close, so tests assert on what each socket received without a network.
// Nothing under src/ imports this file.

import type { Connection } from '../../src/server/room.js';
import type { ClientMessage, ServerMessage } from '../../src/shared/protocol.js';
import { principalFor } from './identity.js';

export interface FakeConnection extends Connection {
  readonly frames: string[];
  readonly closes: { code: number; reason: string }[];
  /** Parsed frames, in order. */
  messages(): ServerMessage[];
  /** Parsed frames of one type. */
  of<T extends ServerMessage['t']>(type: T): Extract<ServerMessage, { t: T }>[];
  last<T extends ServerMessage['t']>(type: T): Extract<ServerMessage, { t: T }> | undefined;
  clear(): void;
  /** Called when the connection is closed by the runtime; tests use it to emulate a synchronous close event. */
  onClose: (() => void) | null;
}

let counter = 0;

export function fakeConnection(label: string, ip = '10.0.0.1'): FakeConnection {
  counter += 1;
  const frames: string[] = [];
  const closes: { code: number; reason: string }[] = [];
  const conn: FakeConnection = {
    id: `conn_${label}_${counter}`,
    principal: principalFor(label),
    ip,
    frames,
    closes,
    onClose: null,
    send(data: string): void {
      frames.push(data);
    },
    close(code: number, reason: string): void {
      closes.push({ code, reason });
      conn.onClose?.();
    },
    messages: () => frames.map((frame) => JSON.parse(frame) as ServerMessage),
    of: <T extends ServerMessage['t']>(type: T) =>
      frames.map((frame) => JSON.parse(frame) as ServerMessage).filter((m): m is Extract<ServerMessage, { t: T }> => m.t === type),
    last: <T extends ServerMessage['t']>(type: T) => {
      const all = frames
        .map((frame) => JSON.parse(frame) as ServerMessage)
        .filter((m): m is Extract<ServerMessage, { t: T }> => m.t === type);
      return all[all.length - 1];
    },
    clear: () => {
      frames.length = 0;
    },
  };
  return conn;
}

export function frame(message: ClientMessage): string {
  return JSON.stringify(message);
}
