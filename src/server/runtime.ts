// Runtime: socket message routing and room ownership (build/04 section 2 "Routing", build/09
// "Rooms, seats, and recovery" and "Capacity and admission").
// The runtime owns the rooms of this process. `ping`, `create` and `join` are handled here; every
// other message needs a seat that this exact socket currently holds. A rejected create or join
// keeps the old membership. Takeover binds the new socket first and then closes the old one with 4001.

import { randomBytes, randomUUID } from 'node:crypto';
import { createMockBrainFactory, neutralPersonaSource } from './agents/mock-brain.js';
import { MockModerator } from './agents/mock-moderator.js';
import type { BrainFactory, Moderator } from './agents/contract.js';
import {
  Admission,
  CAPACITY_LIMITS,
  Slots,
  withBrainCapacity,
  withModeratorCapacity,
  type AdmissionRefusal,
  type CapacityLimits,
} from './capacity.js';
import { createSystemClock, systemRandom } from './clock.js';
import { createQuestionHistory } from './questions.js';
import {
  ERROR_BAD_CREDENTIALS,
  LOBBY_GRACE_MS,
  Room,
  SESSION_REPLACED_REASON,
  type Connection,
  type RoomContext,
} from './room.js';
import type { Clock, GameServices, PersonaSource, QuestionHistory, QuestionProvider } from './services.js';
import { parseClientMessage } from './validation.js';
import { CLOSE_CODES } from '../shared/access.js';
import {
  DEFAULT_CONFIG,
  JOIN_ROOM_FIRST,
  ROOM_CODE_ALPHABET,
  type AiModelOption,
  type GameConfig,
  type InfiltratorSide,
  type ServerMessage,
} from '../shared/protocol.js';

export const SWEEP_INTERVAL_MS = 30_000;
export const EMPTY_ROOM_MS = 120_000;

export interface RuntimeServices {
  brainFactory?: BrainFactory;
  moderator?: Moderator;
  personas?: PersonaSource;
  questions?: QuestionProvider;
  pauseScale?: number;
  screeningTimeoutMs?: number;
  /** Binds background model work to the same slots as AI decisions and screening. */
  bindModelCapacity?: (slots: Slots) => void;
  /** Releases provider resources (such as an ice breaker batch in flight) at shutdown. */
  dispose?: () => void;
}

export interface RuntimeOptions {
  clock?: Clock;
  /** Randomness for games (seats, mock decisions). Tests pass a seeded source. */
  gameRandom?: () => number;
  /** Randomness for room codes. */
  codeRandom?: () => number;
  limits?: Partial<CapacityLimits>;
  llmMode?: 'live' | 'mock';
  models?: readonly AiModelOption[];
  services?: RuntimeServices;
  /** The shared served-question history. A new one is created when absent. */
  history?: QuestionHistory;
  graceMs?: number;
  sweepMs?: number;
  emptyRoomMs?: number;
  newId?: () => string;
  newToken?: () => string;
  log?: (line: string) => void;
}

interface ConnectionState {
  readonly conn: Connection;
  room: Room | null;
}

const ROOM_CODE_ATTEMPTS = 1_000;

const REFUSAL_TEXT: Readonly<Record<'create' | 'start', Readonly<Record<AdmissionRefusal, string>>>> = {
  create: {
    connection: 'You are creating rooms too quickly. Wait a minute and try again.',
    ip: 'Too many rooms are being created from your network. Wait a minute and try again.',
    tracking: 'The server is busy. Try again shortly.',
  },
  start: {
    connection: 'You are starting games too quickly. Wait a minute and try again.',
    ip: 'Too many games are being started from your network. Wait a minute and try again.',
    tracking: 'The server is busy. Try again shortly.',
  },
};

export class Runtime {
  private readonly clock: Clock;
  private readonly limits: CapacityLimits;
  private readonly admission: Admission;
  private readonly gameSlots: Slots;
  private readonly modelSlots: Slots;
  private readonly history: QuestionHistory;
  private readonly rooms = new Map<string, Room>();
  private readonly states = new Map<Connection, ConnectionState>();
  private readonly roomContext: RoomContext;
  private readonly codeRandom: () => number;
  private readonly gameRandom: () => number;
  private readonly services: RuntimeServices;
  private readonly sweepMs: number;
  private readonly emptyRoomMs: number;
  private sweepTimer: { cancel(): void } | null = null;
  private stopped = false;

  constructor(options: RuntimeOptions = {}) {
    this.clock = options.clock ?? createSystemClock();
    this.limits = { ...CAPACITY_LIMITS, ...options.limits };
    this.admission = new Admission(this.clock, this.limits);
    this.gameSlots = new Slots(this.limits.maxRunningGames);
    this.modelSlots = new Slots(this.limits.maxModelCalls);
    this.codeRandom = options.codeRandom ?? systemRandom();
    this.gameRandom = options.gameRandom ?? systemRandom();
    this.services = options.services ?? {};
    this.services.bindModelCapacity?.(this.modelSlots);
    this.history = options.history ?? createQuestionHistory();
    this.sweepMs = options.sweepMs ?? SWEEP_INTERVAL_MS;
    this.emptyRoomMs = options.emptyRoomMs ?? EMPTY_ROOM_MS;

    const newId = options.newId ?? randomUUID;
    const newToken = options.newToken ?? (() => randomBytes(24).toString('base64url'));
    this.roomContext = {
      clock: this.clock,
      graceMs: options.graceMs ?? LOBBY_GRACE_MS,
      llmMode: options.llmMode ?? 'mock',
      models: options.models ?? [],
      newId,
      newToken,
      gameServices: () => this.buildServices(),
      reserveStart: (conn) => this.reserveStart(conn),
      prefetch: (side: InfiltratorSide) => {
        this.services.questions?.prefetch?.(side);
      },
      log: options.log ?? (() => undefined),
    };
    this.scheduleSweep();
  }

  // -------------------------------------------------------------------------
  // Transport events
  // -------------------------------------------------------------------------

  /** Registers an admitted socket. After shutdown it is closed at once. */
  connect(conn: Connection): void {
    if (this.stopped) {
      conn.close(CLOSE_CODES.restart, 'Server restarting');
      return;
    }
    this.states.set(conn, { conn, room: null });
  }

  /** Handles one raw text frame from an admitted socket. */
  receive(conn: Connection, raw: string): void {
    const state = this.states.get(conn);
    if (state === undefined || this.stopped) {
      return;
    }
    const parsed = parseClientMessage(raw);
    if (!parsed.ok) {
      this.send(conn, parsed.error);
      return;
    }
    const message = parsed.message;
    switch (message.t) {
      case 'ping':
        this.send(conn, { t: 'pong', now: this.clock.now() });
        return;
      case 'create':
        this.create(state, message.name);
        return;
      case 'join':
        this.join(state, message);
        return;
      default: {
        const room = state.room;
        if (room === null || room.destroyed || room.memberOf(conn) === undefined) {
          this.send(conn, { t: 'error', message: JOIN_ROOM_FIRST });
          return;
        }
        room.handle(conn, message);
      }
    }
  }

  /** A transport close. A stale close (the socket was replaced) finds no seat and does nothing. */
  disconnect(conn: Connection, reason: 'transport' | 'leave' = 'transport'): void {
    const state = this.states.get(conn);
    if (state === undefined) {
      return;
    }
    this.states.delete(conn);
    this.admission.forgetConnection(conn.id);
    if (reason === 'leave') {
      state.room?.leave(conn);
    } else {
      state.room?.detach(conn);
    }
  }

  /** Closes every socket of an account at once (a committed denial or a revoked session). */
  closeUser(userId: string, code: number, reason: string): number {
    const targets = [...this.states.keys()].filter((conn) => conn.principal.userId === userId);
    for (const conn of targets) {
      this.disconnect(conn);
      conn.close(code, reason);
    }
    return targets.length;
  }

  /** The distinct principals with an open socket, for the periodic reauthorization sweep. */
  principals(): { userId: string; sessionId: string }[] {
    const seen = new Map<string, { userId: string; sessionId: string }>();
    for (const conn of this.states.keys()) {
      seen.set(`${conn.principal.userId}\u0000${conn.principal.sessionId}`, {
        userId: conn.principal.userId,
        sessionId: conn.principal.sessionId,
      });
    }
    return [...seen.values()];
  }

  /** Closes every socket of one session (a revoked or replaced session). */
  closeSession(userId: string, sessionId: string, code: number, reason: string): number {
    const targets = [...this.states.keys()].filter(
      (conn) => conn.principal.userId === userId && conn.principal.sessionId === sessionId,
    );
    for (const conn of targets) {
      this.disconnect(conn);
      conn.close(code, reason);
    }
    return targets.length;
  }

  stats(): { rooms: number; runningGames: number; connections: number; modelCalls: number } {
    return {
      rooms: this.rooms.size,
      runningGames: this.gameSlots.inUse(),
      connections: this.states.size,
      modelCalls: this.modelSlots.inUse(),
    };
  }

  /** Aborts every room, sends restart closures, and stops the sweep. Safe to call twice. */
  shutdown(): void {
    if (this.stopped) {
      return;
    }
    this.stopped = true;
    this.sweepTimer?.cancel();
    this.sweepTimer = null;
    this.services.dispose?.();
    for (const room of this.rooms.values()) {
      room.destroy();
    }
    this.rooms.clear();
    const conns = [...this.states.keys()];
    this.states.clear();
    for (const conn of conns) {
      this.admission.forgetConnection(conn.id);
      conn.close(CLOSE_CODES.restart, 'Server restarting');
    }
  }

  // -------------------------------------------------------------------------
  // Membership
  // -------------------------------------------------------------------------

  private create(state: ConnectionState, name: string): void {
    const { conn } = state;
    if (this.rooms.size >= this.limits.maxRooms) {
      this.send(conn, { t: 'error', message: 'The server has no room for another lobby. Try again shortly.' });
      return;
    }
    const admitted = this.admission.try('create', conn.id, conn.ip);
    if (!admitted.ok) {
      this.send(conn, { t: 'error', message: REFUSAL_TEXT.create[admitted.reason] });
      return;
    }
    const code = this.newRoomCode();
    if (code === null) {
      admitted.undo();
      this.send(conn, { t: 'error', message: 'The action could not be completed. Please try again.' });
      return;
    }
    const config = structuredClone(DEFAULT_CONFIG) as GameConfig;
    const room = new Room(code, this.roomContext, config);
    const joined = room.join(conn, name);
    if (!joined.ok) {
      // Not reachable for a new room, but a refusal must leave no room behind.
      admitted.undo();
      room.destroy();
      this.send(conn, { t: 'error', message: joined.message });
      return;
    }
    this.rooms.set(code, room);
    this.moveTo(state, room);
    room.announce(joined.member);
  }

  private join(
    state: ConnectionState,
    message: { roomCode: string; name: string; playerId?: string; reconnectToken?: string },
  ): void {
    const { conn } = state;
    const room = this.rooms.get(message.roomCode);
    if (room === undefined || room.destroyed) {
      this.send(conn, { t: 'error', message: `Room ${message.roomCode} not found.` });
      return;
    }

    if (message.playerId !== undefined || message.reconnectToken !== undefined) {
      if (message.playerId === undefined) {
        this.send(conn, { t: 'error', message: ERROR_BAD_CREDENTIALS });
        return;
      }
      const reclaimed = room.reclaim(conn, message.playerId, message.reconnectToken);
      if (!reclaimed.ok) {
        this.send(conn, { t: 'error', message: reclaimed.message });
        return;
      }
      // The new socket is bound. Only now is the old one told to go. Its close event finds no seat
      // bound to it, so it cannot remove the seat, move the host role, or orphan the room.
      this.moveTo(state, room);
      room.announce(reclaimed.member);
      reclaimed.previous?.close(CLOSE_CODES.sessionReplaced, SESSION_REPLACED_REASON);
      return;
    }

    const joined = room.join(conn, message.name);
    if (!joined.ok) {
      this.send(conn, { t: 'error', message: joined.message });
      return;
    }
    this.moveTo(state, room);
    room.announce(joined.member);
  }

  /** Makes `room` the socket's room and releases the seat it held elsewhere. */
  private moveTo(state: ConnectionState, room: Room): void {
    const old = state.room;
    state.room = room;
    if (old !== null && old !== room && !old.destroyed) {
      old.leave(state.conn);
    }
  }

  private newRoomCode(): string | null {
    for (let attempt = 0; attempt < ROOM_CODE_ATTEMPTS; attempt += 1) {
      let code = '';
      for (let letter = 0; letter < 4; letter += 1) {
        code += ROOM_CODE_ALPHABET[Math.floor(this.codeRandom() * ROOM_CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) {
        return code;
      }
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // Start admission (Q-08)
  // -------------------------------------------------------------------------

  /**
   * A start is admitted in this order: running-game capacity, then the abuse throttles. A refusal
   * records nothing. `rollback` frees the slot and the throttle record when a later step fails.
   */
  private reserveStart(
    conn: Connection,
  ): { ok: true; reservation: { release(): void; rollback(): void } } | { ok: false; message: string } {
    if (this.gameSlots.inUse() >= this.limits.maxRunningGames) {
      return { ok: false, message: 'The server is running as many games as it can. Try again in a few minutes.' };
    }
    const admitted = this.admission.try('start', conn.id, conn.ip);
    if (!admitted.ok) {
      return { ok: false, message: REFUSAL_TEXT.start[admitted.reason] };
    }
    const release = this.gameSlots.acquire();
    if (release === null) {
      admitted.undo();
      return { ok: false, message: 'The server is running as many games as it can. Try again in a few minutes.' };
    }
    return {
      ok: true,
      reservation: {
        release,
        rollback: () => {
          release();
          admitted.undo();
        },
      },
    };
  }

  private buildServices(): GameServices {
    const clock = this.clock;
    const rng = this.gameRandom;
    const baseBrain: BrainFactory =
      this.services.brainFactory ??
      ((identity, config, table, model) =>
        createMockBrainFactory(rng, { challenges: config.challenges })(identity, config, table, model));
    const baseModerator = this.services.moderator ?? new MockModerator();
    return {
      clock,
      rng,
      brainFactory: withBrainCapacity(baseBrain, this.modelSlots, clock),
      moderator: withModeratorCapacity(baseModerator, this.modelSlots, clock),
      personas: this.services.personas ?? neutralPersonaSource,
      history: this.history,
      ...(this.services.questions === undefined ? {} : { questions: this.services.questions }),
      ...(this.services.pauseScale === undefined ? {} : { pauseScale: this.services.pauseScale }),
      ...(this.services.screeningTimeoutMs === undefined ? {} : { screeningTimeoutMs: this.services.screeningTimeoutMs }),
    };
  }

  // -------------------------------------------------------------------------
  // Empty-room sweep
  // -------------------------------------------------------------------------

  private scheduleSweep(): void {
    this.sweepTimer = this.clock.after(this.sweepMs, () => {
      this.sweep();
      if (!this.stopped) {
        this.scheduleSweep();
      }
    });
  }

  /** Destroys rooms that have had no connected human for the empty-room period. */
  sweep(): void {
    const now = this.clock.now();
    for (const [code, room] of this.rooms) {
      const since = room.emptyAt;
      if (since !== null && now - since >= this.emptyRoomMs) {
        room.destroy();
        this.rooms.delete(code);
        for (const state of this.states.values()) {
          if (state.room === room) {
            state.room = null;
          }
        }
      }
    }
  }

  private send(conn: Connection, message: ServerMessage): void {
    try {
      conn.send(JSON.stringify(message));
    } catch {
      // The socket's close event cleans up.
    }
  }
}
