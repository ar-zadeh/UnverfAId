// One room: its lobby, its seats, its host, and at most one Game at a time (build/03 section 16,
// build/09 "Rooms, seats, and recovery"). The room binds sockets to seats, keeps credentials
// private, and implements the Game's GameHost over those sockets. The Game never learns an
// account id, a token, or a name.
//
// Disconnect grace (design decision, build/09 asks for a bounded period): a lobby seat whose socket
// drops is kept for LOBBY_GRACE_MS so a refresh or a brief outage keeps its identity, order, and
// host role. Explicit leave or expiry releases a lobby seat. During a game the seat is kept for
// reclaim, but the host role passes to a connected member after the same grace or explicit leave.

import { createHash, timingSafeEqual } from 'node:crypto';
import { Game } from './game.js';
import { sanitizeConfig } from './logic.js';
import { buildWelcome, projectLobby } from './projection.js';
import type { Clock, GameHost, GameServices, Timer } from './services.js';
import {
  CONFIG_LIMITS,
  JOIN_ROOM_FIRST,
  fitAiModels,
  suggestedAiCount,
  validateTable,
  type AiModelOption,
  type GameConfig,
  type InfiltratorSide,
  type LobbySnapshot,
  type Phase,
  type ServerMessage,
} from '../shared/protocol.js';
import type { Principal } from '../shared/access.js';
import type { RoutedClientMessage } from './validation.js';

/** How long a lobby seat survives a dropped socket. */
export const LOBBY_GRACE_MS = 30_000;
export const NAME_MAX_CHARS = 20;
export const DEFAULT_NAME = 'Player';
export const HOST_ENDED_NOTICE = 'The host ended the game. Everyone is back in the lobby; no winner was declared.';
export const SESSION_REPLACED_REASON = 'This session was opened in another tab.';
export const GENERIC_FAILURE = 'The action could not be completed. Please try again.';

export const ERROR_BAD_CREDENTIALS = 'Reconnect credentials are invalid. Return to the main menu to join a lobby.';
export const ERROR_OTHER_ACCOUNT = 'This seat belongs to another account.';
export const ERROR_STARTED = 'This game has already started.';
export const ERROR_HAS_SEAT = 'Your account already has a seat at this table. Reconnect using your original tab.';

/** The socket side of a connection, as the room sees it. */
export interface Connection {
  /** Unique per socket. Not an account or seat identifier. */
  readonly id: string;
  readonly principal: Principal;
  readonly ip: string;
  send(data: string): void;
  close(code: number, reason: string): void;
}

/** A start slot reserved at the runtime. `rollback` also undoes the admission record. */
export interface StartReservation {
  /** Frees the running-game slot when the game ends. */
  release(): void;
  /** Frees the slot and the admission record for a start that did not happen. */
  rollback(): void;
}

export interface RoomContext {
  readonly clock: Clock;
  readonly graceMs: number;
  readonly llmMode: 'live' | 'mock';
  readonly models: readonly AiModelOption[];
  newId(): string;
  newToken(): string;
  gameServices(): GameServices;
  reserveStart(conn: Connection): { ok: true; reservation: StartReservation } | { ok: false; message: string };
  prefetch(side: InfiltratorSide): void;
  log(line: string): void;
}

export interface Member {
  readonly id: string;
  readonly name: string;
  readonly accountId: string;
  readonly token: string;
  conn: Connection | null;
  graceTimer: Timer | null;
}

export type JoinResult = { ok: true; member: Member } | { ok: false; message: string };
export type ReclaimResult =
  | { ok: true; member: Member; previous: Connection | null }
  | { ok: false; message: string };

/** Letters, digits, spaces, `_`, `.`, apostrophes, and hyphens; at most 20 characters; `Player` when empty. */
export function cleanName(raw: string): string {
  const kept = Array.from(raw.normalize('NFC'))
    .filter((char) => /^[\p{L}\p{N} _.'-]$/u.test(char))
    .join('')
    .trim();
  const cut = Array.from(kept).slice(0, NAME_MAX_CHARS).join('').trim();
  return cut === '' ? DEFAULT_NAME : cut;
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

/** Compares two secrets in constant time, whatever their lengths. */
export function secretsMatch(expected: string, given: string): boolean {
  return timingSafeEqual(digest(expected), digest(given));
}

function humanPlayers(count: number): string {
  return `${count} human player${count === 1 ? '' : 's'}`;
}

export class Room {
  readonly code: string;
  private config: GameConfig;
  private members: Member[] = [];
  private hostId: string | null = null;
  private game: Game | null = null;
  private gameToken = 0;
  private reservation: StartReservation | null = null;
  private emptySince: number | null = null;
  private destroyedFlag = false;

  constructor(
    code: string,
    private readonly ctx: RoomContext,
    config: GameConfig,
  ) {
    this.code = code;
    this.config = config;
    if (config.icebreaker) {
      ctx.prefetch(config.infiltratorSide);
    }
  }

  get destroyed(): boolean {
    return this.destroyedFlag;
  }

  /** Clock time since which no human has been connected, or null. */
  get emptyAt(): number | null {
    return this.emptySince;
  }

  /** The member this socket currently holds, or undefined. */
  memberOf(conn: Connection): Member | undefined {
    return this.members.find((member) => member.conn === conn);
  }

  /** Whether any account in the room is connected (for tests and reporting). */
  connectedCount(): number {
    return this.members.filter((member) => member.conn !== null).length;
  }

  seatCount(): number {
    return this.members.length;
  }

  phase(): Phase {
    return this.game === null ? 'lobby' : this.game.phase;
  }

  // -------------------------------------------------------------------------
  // Membership
  // -------------------------------------------------------------------------

  /** Seats a new player. The first player in becomes the host. Returns a refusal message otherwise. */
  join(conn: Connection, rawName: string): JoinResult {
    if (this.game !== null) {
      return { ok: false, message: ERROR_STARTED };
    }
    if (this.members.some((member) => member.accountId === conn.principal.userId)) {
      return { ok: false, message: ERROR_HAS_SEAT };
    }
    if (this.members.length >= this.config.humanCount) {
      return {
        ok: false,
        message: `This room is full (${humanPlayers(this.config.humanCount)}). Ask the host to raise the human-player limit.`,
      };
    }
    const member: Member = {
      id: this.ctx.newId(),
      name: cleanName(rawName),
      accountId: conn.principal.userId,
      token: this.ctx.newToken(),
      conn,
      graceTimer: null,
    };
    this.members.push(member);
    this.hostId ??= member.id;
    this.touchEmpty();
    return { ok: true, member };
  }

  /**
   * Rebinds a seat to this socket. The new socket is bound before the old one is returned for
   * closing, so a late close event of the old socket finds nothing to remove. A wrong or missing
   * credential changes nothing and never touches the occupant.
   */
  reclaim(conn: Connection, playerId: string, token: string | undefined): ReclaimResult {
    const member = this.members.find((entry) => entry.id === playerId);
    if (member === undefined || token === undefined) {
      return { ok: false, message: ERROR_BAD_CREDENTIALS };
    }
    if (member.accountId !== conn.principal.userId) {
      return { ok: false, message: ERROR_OTHER_ACCOUNT };
    }
    if (!secretsMatch(member.token, token)) {
      return { ok: false, message: ERROR_BAD_CREDENTIALS };
    }
    const previous = member.conn !== null && member.conn !== conn ? member.conn : null;
    member.conn = conn;
    this.hostId ??= member.id;
    if (member.graceTimer !== null) {
      member.graceTimer.cancel();
      member.graceTimer = null;
    }
    this.touchEmpty();
    return { ok: true, member, previous };
  }

  /** Sends the private welcome, then the shared lobby, then (during a game) the member's state. */
  announce(member: Member): void {
    this.sendTo(member, buildWelcome(this.lobbySnapshot(), member.id));
    this.broadcastLobby();
    this.game?.pushStateTo(member.id);
  }

  /** A transport close. The seat stays: a lobby seat for the grace period, a game seat for good. */
  detach(conn: Connection): void {
    const member = this.memberOf(conn);
    if (member === undefined) {
      return;
    }
    member.conn = null;
    member.graceTimer?.cancel();
    member.graceTimer = this.ctx.clock.after(this.ctx.graceMs, () => {
      this.expire(member.id);
    });
    this.touchEmpty();
    this.broadcastLobby();
  }

  /** An explicit leave: the lobby seat is released at once; a game seat is kept for reclaim. */
  leave(conn: Connection): void {
    const member = this.memberOf(conn);
    if (member === undefined) {
      return;
    }
    member.conn = null;
    if (this.game === null) {
      this.removeMember(member);
    } else if (this.hostId === member.id) {
      this.electHost();
    }
    this.touchEmpty();
    this.broadcastLobby();
  }

  private expire(memberId: string): void {
    const member = this.members.find((entry) => entry.id === memberId);
    if (member === undefined || member.conn !== null || this.destroyedFlag) {
      return;
    }
    member.graceTimer = null;
    if (this.game === null) {
      this.removeMember(member);
    } else if (this.hostId === member.id) {
      this.electHost();
    } else {
      return;
    }
    this.touchEmpty();
    this.broadcastLobby();
  }

  private removeMember(member: Member): void {
    member.graceTimer?.cancel();
    member.graceTimer = null;
    this.members = this.members.filter((entry) => entry !== member);
    if (this.hostId === member.id) {
      this.electHost();
    }
  }

  /** The first connected member in join order; null when nobody is connected. */
  private electHost(): void {
    const next = this.members.find((member) => member.conn !== null);
    this.hostId = next?.id ?? null;
  }

  private touchEmpty(): void {
    if (this.members.some((member) => member.conn !== null)) {
      this.emptySince = null;
    } else {
      this.emptySince ??= this.ctx.clock.now();
    }
  }

  // -------------------------------------------------------------------------
  // Messages
  // -------------------------------------------------------------------------

  /** Routes a message from a bound socket: lobby controls here, everything else to the Game. */
  handle(conn: Connection, message: RoutedClientMessage): void {
    const member = this.memberOf(conn);
    if (member === undefined) {
      this.sendRaw(conn, { t: 'error', message: JOIN_ROOM_FIRST });
      return;
    }
    switch (message.t) {
      case 'config':
        this.onConfig(member, message.config);
        return;
      case 'start':
        this.onStart(member);
        return;
      case 'again':
        this.onAgain(member);
        return;
      case 'end_game':
        this.onEndGame(member);
        return;
      default:
        this.game?.handle(member.id, message);
    }
  }

  private isHost(member: Member): boolean {
    return this.hostId === member.id;
  }

  private onConfig(member: Member, partial: Partial<GameConfig>): void {
    if (!this.isHost(member) || this.game !== null) {
      return;
    }
    const seated = this.members.length;
    let next = sanitizeConfig(partial, this.config);
    if (seated > CONFIG_LIMITS.humanCount.bySide[next.infiltratorSide].max) {
      return;
    }
    if (next.humanCount < seated) {
      const aiRequested = typeof partial.aiCount === 'number' && Number.isFinite(partial.aiCount);
      next = {
        ...next,
        humanCount: seated,
        aiCount: aiRequested ? next.aiCount : suggestedAiCount(seated, next.infiltratorSide),
      };
    }
    next = { ...next, aiModels: this.fitModels(next.aiModels, next.aiCount) };
    this.config = next;
    if (next.icebreaker) {
      this.ctx.prefetch(next.infiltratorSide);
    }
    this.broadcastLobby();
  }

  /** One entry per AI: an unknown id keeps that AI's previous pick, else the default model. */
  private fitModels(requested: readonly string[], aiCount: number): string[] {
    const offered = new Set(this.ctx.models.map((model) => model.id));
    if (offered.size === 0) {
      return [];
    }
    const fallback = this.ctx.models[0]?.id ?? null;
    const picks = requested.slice(0, aiCount).map((id, index) => {
      if (offered.has(id)) {
        return id;
      }
      const previous = this.config.aiModels[index];
      return previous !== undefined && offered.has(previous) ? previous : (fallback ?? id);
    });
    return fitAiModels(picks, aiCount, fallback);
  }

  private onStart(member: Member): void {
    if (!this.isHost(member)) {
      this.sendTo(member, { t: 'error', message: 'Only the host can start the game.' });
      return;
    }
    if (this.game !== null) {
      this.sendTo(member, { t: 'error', message: ERROR_STARTED });
      return;
    }
    const connected = this.members.filter((entry) => entry.conn !== null);
    const missing = this.config.humanCount - connected.length;
    if (missing > 0) {
      this.sendTo(member, {
        t: 'error',
        message: `Waiting for ${missing} more human player${missing === 1 ? '' : 's'}.`,
      });
      return;
    }
    if (missing < 0) {
      this.sendTo(member, { t: 'error', message: `This room is set for ${humanPlayers(this.config.humanCount)}.` });
      return;
    }
    const problem = validateTable(
      this.config.humanCount,
      this.config.aiCount,
      this.config.infiltratorSide,
      this.config.startWithDay,
    );
    if (problem !== null) {
      this.sendTo(member, { t: 'error', message: problem });
      return;
    }
    const hostConn = member.conn;
    if (hostConn === null) {
      return;
    }
    const reserved = this.ctx.reserveStart(hostConn);
    if (!reserved.ok) {
      this.sendTo(member, { t: 'error', message: reserved.message });
      return;
    }

    const token = ++this.gameToken;
    let game: Game;
    try {
      game = new Game({
        roomCode: this.code,
        config: structuredClone(this.config),
        humanIds: connected.map((entry) => entry.id),
        host: this.gameHost(token),
        services: this.ctx.gameServices(),
      });
    } catch {
      this.gameToken += 1;
      reserved.reservation.rollback();
      this.sendTo(member, { t: 'error', message: GENERIC_FAILURE });
      return;
    }

    // Lobby members who are not connected would be empty chairs.
    for (const entry of this.members.filter((candidate) => candidate.conn === null)) {
      this.removeMember(entry);
    }
    this.game = game;
    this.reservation = reserved.reservation;
    this.broadcastLobby();
    game.run().then(
      () => {
        this.onGameSettled(token);
      },
      (error: unknown) => {
        this.onGameFailed(token, error);
      },
    );
  }

  private onGameSettled(token: number): void {
    if (token !== this.gameToken) {
      return;
    }
    // A finished game frees its slot at once. The room stays on the final screen until the host returns.
    this.releaseSlot();
  }

  private onGameFailed(token: number, error: unknown): void {
    if (token !== this.gameToken) {
      return;
    }
    this.ctx.log(`Game failed in room ${this.code}: ${error instanceof Error ? error.name : 'unknown error'}`);
    this.broadcast({ t: 'error', message: GENERIC_FAILURE });
    this.returnToLobby();
  }

  private onAgain(member: Member): void {
    if (!this.isHost(member) || this.game === null || this.game.phase !== 'game_over') {
      return;
    }
    this.returnToLobby();
  }

  private onEndGame(member: Member): void {
    if (this.game === null || this.game.phase === 'game_over') {
      return;
    }
    if (!this.isHost(member)) {
      this.sendTo(member, { t: 'error', message: 'Only the host can end the game.' });
      return;
    }
    this.game.abort();
    // build/07 section 6.11: the lobby first, then the notice, so it lands in every lobby hint.
    this.returnToLobby();
    this.broadcast({ t: 'notice', text: HOST_ENDED_NOTICE, level: 'info' });
  }

  /** Ends any game, drops disconnected seats (the table size stays), and shows the lobby. */
  private returnToLobby(): void {
    this.game?.abort();
    this.game = null;
    this.gameToken += 1;
    this.releaseSlot();
    for (const member of this.members.filter((entry) => entry.conn === null)) {
      this.removeMember(member);
    }
    if (this.hostId === null || !this.members.some((member) => member.id === this.hostId)) {
      this.electHost();
    }
    this.touchEmpty();
    this.broadcastLobby();
  }

  private releaseSlot(): void {
    this.reservation?.release();
    this.reservation = null;
  }

  /** Stops the room: aborts the game, cancels timers, and detaches every socket (the runtime closes them). */
  destroy(): void {
    if (this.destroyedFlag) {
      return;
    }
    this.destroyedFlag = true;
    this.game?.abort();
    this.game = null;
    this.gameToken += 1;
    this.releaseSlot();
    for (const member of this.members) {
      member.graceTimer?.cancel();
      member.graceTimer = null;
      member.conn = null;
    }
    this.members = [];
    this.hostId = null;
  }

  // -------------------------------------------------------------------------
  // Delivery
  // -------------------------------------------------------------------------

  private gameHost(token: number): GameHost {
    const current = (): boolean => token === this.gameToken && !this.destroyedFlag;
    return {
      members: () => (current() ? this.members.map((member) => member.id) : []),
      isConnected: (memberId) => current() && this.members.some((member) => member.id === memberId && member.conn !== null),
      send: (memberId, message) => {
        if (!current()) {
          return;
        }
        const member = this.members.find((entry) => entry.id === memberId);
        if (member !== undefined) {
          this.sendTo(member, message);
        }
      },
    };
  }

  private lobbySnapshot(): LobbySnapshot {
    return {
      roomCode: this.code,
      config: this.config,
      llmMode: this.ctx.llmMode,
      models: this.ctx.models.map((model) => ({ id: model.id, label: model.label })),
      phase: this.phase(),
      members: this.members.map((member) => ({
        id: member.id,
        name: member.name,
        isHost: member.id === this.hostId,
        connected: member.conn !== null,
        accountId: member.accountId,
        reconnectToken: member.token,
      })),
    };
  }

  private broadcastLobby(): void {
    const snapshot = this.lobbySnapshot();
    for (const member of this.members) {
      this.sendTo(member, projectLobby(snapshot, member.id));
    }
  }

  private broadcast(message: ServerMessage): void {
    for (const member of this.members) {
      this.sendTo(member, message);
    }
  }

  private sendTo(member: Member, message: ServerMessage): void {
    if (member.conn !== null) {
      this.sendRaw(member.conn, message);
    }
  }

  private sendRaw(conn: Connection, message: ServerMessage): void {
    try {
      conn.send(JSON.stringify(message));
    } catch {
      // One failing socket must not stop delivery to the others. Its close event cleans up.
    }
  }
}
