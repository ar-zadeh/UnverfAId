// Test-only bridge between HUD clients and the real room runtime (04-client-hud integration).
// Each client is a full App in its own document. Its GameNet speaks to the Runtime through a
// Connection that validates every inbound frame with ServerMessageSchema, as net.ts does, and
// delivers it in a microtask so the runtime is never re-entered from inside a render.
// Players act only through the DOM: buttons in the action panel, the message box, dialogs.
// Nothing under src/ imports this file.

import type { GameNet } from '../../src/client/app.js';
import type { NetHandlers, NetStatus } from '../../src/client/net.js';
import type { Connection } from '../../src/server/room.js';
import type { ClientMessage, ServerMessage } from '../../src/shared/protocol.js';
import { ServerMessageSchema } from '../../src/shared/schemas.js';
import { mountHud, MemoryStorage, type HudHarness } from './hud.js';
import { principalFor } from './identity.js';
import type { RoomHarness } from './rooms.js';

let connections = 0;

/** A GameNet over the room runtime with one stored membership, reclaimed on every reconnect. */
export class RoomNet implements GameNet {
  readonly received: ServerMessage[] = [];
  private conn: Connection | null = null;
  private status: NetStatus = 'idle';
  private membership: { roomCode: string; playerId: string; reconnectToken: string } | null = null;
  private seated = false;
  private queued: ClientMessage | null = null;
  rejected = 0;

  constructor(
    private readonly room: RoomHarness,
    private readonly label: string,
    private readonly handlers: NetHandlers,
  ) {}

  connect(): void {
    if (this.conn !== null) return;
    connections += 1;
    const conn: Connection = {
      id: `hud_${this.label}_${connections}`,
      principal: principalFor(this.label),
      ip: '10.0.0.9',
      send: (data: string) => {
        if (this.conn !== conn) return;
        const parsed = ServerMessageSchema.safeParse(JSON.parse(data));
        if (!parsed.success) {
          this.rejected += 1;
          return;
        }
        const message = parsed.data as ServerMessage;
        queueMicrotask(() => {
          if (this.conn !== conn) return;
          this.received.push(message);
          if (message.t === 'welcome') {
            this.membership = { roomCode: message.roomCode, playerId: message.playerId, reconnectToken: message.reconnectToken };
            this.seated = true;
          }
          this.handlers.onMessage(message);
        });
      },
      close: (code: number) => {
        if (this.conn !== conn) return;
        this.drop(code === 4001 ? 'replaced' : 'retrying');
      },
    } as Connection;
    this.conn = conn;
    this.room.runtime.connect(conn);
    this.setStatus('open');
    const pending = this.queued;
    this.queued = null;
    if (pending !== null) this.raw(pending);
    else if (this.membership !== null) {
      this.raw({ t: 'join', roomCode: this.membership.roomCode, name: this.label, ...this.membershipIds() });
    }
  }

  private membershipIds(): { playerId: string; reconnectToken: string } {
    const m = this.membership as { playerId: string; reconnectToken: string };
    return { playerId: m.playerId, reconnectToken: m.reconnectToken };
  }

  private raw(message: ClientMessage): void {
    if (this.conn !== null) this.room.runtime.receive(this.conn, JSON.stringify(message));
  }

  private drop(status: NetStatus): void {
    this.conn = null;
    this.seated = false;
    this.setStatus(status);
  }

  /** A transport loss: the runtime keeps the seat for reclaim. */
  lose(): void {
    const conn = this.conn;
    if (conn === null) return;
    this.drop('retrying');
    this.room.runtime.disconnect(conn, 'transport');
  }

  close(): void {
    const conn = this.conn;
    if (conn === null) return;
    this.conn = null;
    this.seated = false;
    this.room.runtime.disconnect(conn, 'transport');
    this.setStatus('closed');
  }

  leave(): void {
    const conn = this.conn;
    this.membership = null;
    this.conn = null;
    this.seated = false;
    if (conn !== null) this.room.runtime.disconnect(conn, 'leave');
    this.setStatus('closed');
  }

  accountChanged(): void {
    this.membership = null;
  }

  getStatus(): NetStatus {
    return this.status;
  }

  send(message: ClientMessage): boolean {
    if (message.t === 'create' || message.t === 'join') {
      if (this.conn === null) {
        this.queued = message;
        return true;
      }
      this.raw(message);
      return true;
    }
    if (this.conn === null || (!this.seated && message.t !== 'ping')) return false;
    this.raw(message);
    return true;
  }

  private setStatus(status: NetStatus): void {
    if (status !== this.status) {
      this.status = status;
      this.handlers.onStatus(status);
    }
  }
}

export interface RoomClient {
  label: string;
  hud: HudHarness;
  net: RoomNet;
}

/** Mounts a full App for an account label in its own document and connects it. */
export function roomClient(room: RoomHarness, label: string, doc: Document, record?: (kind: string) => void): RoomClient {
  let net: RoomNet | null = null;
  // A saved lobby name, so neither the first visit nor create and join ask for one (build/18 section 5).
  const storage = new MemoryStorage();
  storage.setItem('aah.name', label);
  const hud = mountHud({
    doc,
    storage,
    deps: {
      timers: {
        now: () => room.clock.now(),
        setTimeout: (fn, ms) => room.clock.after(ms, fn),
        clearTimeout: (handle) => (handle as { cancel(): void } | null)?.cancel(),
      },
      createNet: (handlers) => {
        net = new RoomNet(room, label, handlers);
        return net;
      },
      ...(record === undefined
        ? {}
        : {
            createAudio: () => ({
              unlock: () => undefined,
              click: () => undefined,
              gunshot: () => record('gunshot'),
              electrocution: () => record('electrocution'),
              hatch: (voice) => record(`hatch:${voice}`),
              stopFallSounds: () => undefined,
              setLandingActive: () => undefined,
              setVisible: () => undefined,
              duck: () => undefined,
              testSound: () => Promise.resolve('unavailable' as const),
              dispose: () => undefined,
            }),
          }),
    },
  });
  hud.app.approved(`user_${label}`);
  return { label, hud, net: net as unknown as RoomNet };
}

const SAYINGS = ['i was in the kitchen all night', 'ember is too quiet', 'birch answered fast', 'i trust nobody here'];

/**
 * One player's move this tick, through the visible DOM only. Returns a short description of
 * the control used, or null when there was nothing to do.
 */
export function act(client: RoomClient, tick: number): string | null {
  const h = client.hud;
  const send = h.maybe('#send') as HTMLButtonElement | null;
  const compose = h.maybe('#compose');
  if (compose !== null && !compose.hidden) {
    const box = h.$('#draft') as HTMLTextAreaElement;
    if (box.value === '') h.type(`${SAYINGS[tick % SAYINGS.length]} from ${client.label}`);
    if (send !== null && !send.disabled && send.textContent === 'Send') {
      h.click(send);
      return 'send';
    }
  }
  const action = h.maybe('#action');
  if (action === null || action.hidden) return null;
  const first = (selector: string): HTMLButtonElement | null =>
    [...action.querySelectorAll<HTMLButtonElement>(selector)].find((b) => !b.disabled) ?? null;
  // Keep is a panel button. These clients use the flat table, so React at the table (build/15) never moves it;
  // in table mode keeping the floor would mean doing nothing.
  const grant = first('button[data-grant="keep"]');
  if (grant !== null && grant.getAttribute('aria-pressed') !== 'true') {
    h.click(grant);
    return 'grant';
  }
  const status = first('button[data-status-vote="up"]');
  if (status !== null && status.getAttribute('aria-pressed') !== 'true') {
    h.click(status);
    return 'status';
  }
  const hand = first('button[data-hand="up"]');
  if (hand !== null && hand.getAttribute('aria-pressed') !== 'true') {
    h.click(hand);
    return 'hand';
  }
  const accuse = first('button[data-select-seat]');
  if (accuse !== null && action.querySelector('button[data-select-seat][aria-pressed="true"]') === null) {
    h.click(accuse);
    return 'select';
  }
  const aim = first('button[data-aim]');
  if (aim !== null && action.querySelector('button[data-n="clear"]') === null) {
    h.click(aim);
    const order = first('button[data-order]');
    if (order !== null) {
      h.click(order);
      return 'order';
    }
  }
  return null;
}
