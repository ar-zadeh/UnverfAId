// Test-only scripted human on a raw game socket. It fills the seats of a large table beside the
// browser players: it joins with a ticket like any client, speaks on its turn, and accuses and votes
// the same way a person would from what the table shows it. It never reads server internals.

import http from 'node:http';
import { WebSocket } from 'ws';
import { ticketSubprotocols } from '../../src/shared/access.js';
import type { ClientMessage, PrivateState, PublicState, ServerMessage } from '../../src/shared/protocol.js';
import { GameSocket } from './account-server.js';
import type { E2eIdentity, E2eStack } from './e2e-stack.js';
import type { TableKnowledge } from './player-bot.js';

function postTicket(stack: E2eStack, identity: E2eIdentity): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: stack.serverPort,
        method: 'POST',
        path: '/api/auth/socket-ticket',
        headers: { Authorization: `Bearer ${identity.token}`, Origin: stack.publicUrl, 'Content-Length': '0', 'X-Forwarded-For': '127.0.0.1' },
        agent: false,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { ticket?: string };
          if (res.statusCode === 200 && body.ticket !== undefined) resolve(body.ticket);
          else reject(new Error(`ticket refused: ${String(res.statusCode)}`));
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

const SAYINGS = ['I will wait and watch who dodges', 'Something feels slightly off to me', 'Can we hear from the quiet ones', 'I think the answers were all too tidy'];

export class SocketHuman {
  readonly socket: GameSocket;
  pub: PublicState | null = null;
  priv: PrivateState | null = null;
  private said = '';
  private accused = new Set<string>();
  private voted = '';
  private statused = '';
  private blackoutPick = '';
  private n = 0;

  private constructor(
    socket: GameSocket,
    readonly name: string,
    private readonly table: TableKnowledge,
    readonly identity: E2eIdentity,
  ) {
    this.socket = socket;
  }

  static async connect(stack: E2eStack, identity: E2eIdentity, table: TableKnowledge): Promise<SocketHuman> {
    const ticket = await postTicket(stack, identity);
    const ws = new WebSocket(`ws://127.0.0.1:${stack.serverPort}/ws`, ticketSubprotocols(ticket), {
      headers: { Origin: stack.publicUrl, 'X-Forwarded-For': '127.0.0.1' },
    });
    const socket = new GameSocket(ws);
    await new Promise<void>((resolve, reject) => {
      ws.once('open', () => {
        resolve();
      });
      ws.once('error', reject);
      ws.once('unexpected-response', (_req, res) => {
        reject(new Error(`socket refused: ${String(res.statusCode)}`));
      });
    });
    const human = new SocketHuman(socket, identity.label, table, identity);
    ws.on('message', (data) => {
      const message = JSON.parse(String(data)) as ServerMessage;
      if (message.t === 'state') {
        human.pub = message.pub;
        human.priv = message.priv;
        human.react();
      }
    });
    return human;
  }

  send(message: ClientMessage): void {
    this.socket.send(message);
  }

  async join(code: string): Promise<void> {
    this.send({ t: 'join', roomCode: code, name: this.name });
    await this.socket.waitFor(() => this.socket.of('welcome').length > 0, `${this.name} welcome`, 10_000);
  }

  private isAiSeat(seat: number): boolean {
    const player = this.pub?.players.find((p) => p.seat === seat);
    return player !== undefined && !this.table.humanCodenames.has(player.codename);
  }

  /** Reacts to a state snapshot like a quick, cooperative player. */
  private react(): void {
    const pub = this.pub;
    const priv = this.priv;
    if (pub === null || priv === null || priv.yourSeat === null) return;
    const me = pub.players.find((p) => p.seat === priv.yourSeat);
    if (me !== undefined) this.table.humanCodenames.add(me.codename);
    if (this.table.humanCodenames.size < this.table.expectedHumans) return;
    const living = pub.players.filter((p) => p.alive);
    if (!living.some((p) => p.seat === priv.yourSeat)) return;
    const turn = `${pub.phase}|${String(pub.turnEndsAt)}|${String(pub.currentSpeakerSeat)}`;
    if (pub.currentSpeakerSeat === priv.yourSeat && pub.turnEndsAt !== null && this.said !== turn && !priv.submitted) {
      this.said = turn;
      this.send({ t: 'say', text: SAYINGS[this.n++ % SAYINGS.length] ?? 'Hello' });
    }
    if (pub.phase === 'day_status_vote' && pub.statusVote !== null && !pub.statusVote.resolved && this.statused !== String(pub.dayNumber)) {
      this.statused = String(pub.dayNumber);
      this.send({ t: 'status_vote', raised: false });
    }
    if (pub.phase === 'day_accuse' && !pub.accusationsRevealed) {
      for (const player of living) {
        const key = `${pub.dayNumber}|${player.seat}`;
        if (player.seat !== priv.yourSeat && this.isAiSeat(player.seat) && !this.accused.has(key)) {
          this.accused.add(key);
          this.send({ t: 'accuse', targetSeat: player.seat, accused: true });
        }
      }
    }
    if (pub.phase === 'day_vote' && pub.voteCandidateSeat !== null && !pub.handsUp) {
      const key = `${pub.dayNumber}|${pub.voteCandidateSeat}`;
      if (this.voted !== key && pub.voteCandidateSeat !== priv.yourSeat) {
        this.voted = key;
        if (this.isAiSeat(pub.voteCandidateSeat)) this.send({ t: 'vote', targetSeat: pub.voteCandidateSeat });
      }
    }
    if (pub.phase === 'blackout' && priv.role === 'infiltrator') {
      const key = `${pub.dayNumber}|${pub.blackoutRound}`;
      const target = living.find((player) => this.isAiSeat(player.seat));
      if (target !== undefined && this.blackoutPick !== key) {
        this.blackoutPick = key;
        this.send({ t: 'blackout', targetSeat: target.seat });
      }
    }
  }

  close(): void {
    this.socket.close();
  }
}
