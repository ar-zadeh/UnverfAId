// Binds one admitted game socket to the room runtime (build/09 "Connection tickets and WebSocket
// admission"). The single-process server passes a real `ws` WebSocket; the relay worker passes a
// RelayedSocket that stands in for a browser socket held by a gateway. Both go through this one
// function, so frame handling, the leave reason, and the output bound are the same in every
// deployment and the Runtime never learns which transport it is talking to.

import type { RawData } from 'ws';
import { CLOSE_CODES, ROOM_LEAVE_REASON, type Principal } from '../shared/access.js';
import { MALFORMED_MESSAGE } from '../shared/protocol.js';
import type { Connection } from './room.js';

/** Output buffered for one socket before it is closed with 1013. */
export const MAX_BUFFERED_BYTES = 1024 * 1024;

/** `readyState` values shared by `ws` and the relayed socket. */
export const SOCKET_CONNECTING = 0;
export const SOCKET_OPEN = 1;
export const SOCKET_CLOSING = 2;
export const SOCKET_CLOSED = 3;

/**
 * The socket members this module and the relay use. A `ws` WebSocket has all of them; the relay
 * worker's RelayedSocket provides exactly these.
 */
export interface GameSocket {
  readonly readyState: number;
  readonly bufferedAmount: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  on(event: 'message', listener: (data: RawData, isBinary: boolean) => void): unknown;
  on(event: 'close', listener: (code: number, reason: Buffer) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
}

/** The Runtime methods a socket binding calls. */
export interface SocketRuntime {
  connect(conn: Connection): void;
  receive(conn: Connection, raw: string): void;
  disconnect(conn: Connection, reason?: 'transport' | 'leave'): void;
}

export interface SocketIdentity {
  readonly id: string;
  readonly principal: Principal;
  /** The client address used for per-IP admission. */
  readonly ip: string;
}

/** Registers the socket with the runtime and routes its frames and its close. */
export function attachGameSocket(ws: GameSocket, runtime: SocketRuntime, identity: SocketIdentity): Connection {
  const conn: Connection = {
    id: identity.id,
    principal: identity.principal,
    ip: identity.ip,
    send(data: string): void {
      if (ws.readyState !== SOCKET_OPEN) {
        return;
      }
      if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
        ws.close(CLOSE_CODES.tryAgainLater, 'Too much pending output');
        return;
      }
      ws.send(data);
    },
    close(code: number, reason: string): void {
      if (ws.readyState === SOCKET_OPEN || ws.readyState === SOCKET_CONNECTING) {
        ws.close(code, reason);
      }
    },
  };
  runtime.connect(conn);
  ws.on('message', (data: RawData, isBinary: boolean) => {
    if (isBinary) {
      conn.send(JSON.stringify({ t: 'error', message: MALFORMED_MESSAGE }));
      return;
    }
    runtime.receive(conn, rawToText(data));
  });
  ws.on('close', (code: number, reason: Buffer) => {
    runtime.disconnect(conn, code === 1000 && reason.toString('utf8') === ROOM_LEAVE_REASON ? 'leave' : 'transport');
  });
  ws.on('error', () => {
    // A close event follows; it releases the seat.
  });
  return conn;
}

export function rawToText(data: RawData): string {
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString('utf8');
  }
  return Buffer.isBuffer(data) ? data.toString('utf8') : Buffer.from(data).toString('utf8');
}
