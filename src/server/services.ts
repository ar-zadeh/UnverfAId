// Services: the seam types between a Game and everything around it (02-rules-engine, ENG-SVC).
// Source: .kiro/specs/02-rules-engine/design.md, "Components and Interfaces: Services".
// Types only: no runtime value and no module-level state. The room layer (03) implements Clock
// and GameHost over real timers and sockets; the AI spec (05) implements BrainFactory, Moderator,
// PersonaSource, and QuestionProvider. Tests supply a fake Clock and a recording host.
// Imports: src/shared/protocol.ts and agents/contract.ts (01-contracts) only.

import type { GameConfig, InfiltratorSide, ServerMessage, Team } from '../shared/protocol.js';
import type { BrainFactory, Moderator, Persona } from './agents/contract.js';

/** A scheduled one-shot callback that can be cancelled before it fires. */
export interface Timer {
  cancel(): void;
}

/**
 * The only source of time for a Game: `now()` in milliseconds and cancellable one-shot timers
 * (ENG-SVC-01). The Game never calls `Date.now`, `setTimeout`, or `setInterval` itself.
 */
export interface Clock {
  now(): number;
  after(ms: number, fn: () => void): Timer;
}

/**
 * What the room layer gives a Game: the room members and delivery of one message to one
 * member (ENG-SVC-05).
 */
export interface GameHost {
  /** Member ids in join order, seated or not. */
  members(): readonly string[];
  isConnected(memberId: string): boolean;
  send(memberId: string, message: ServerMessage): void;
}

/** Supplies one persona per AI seat at game start (ENG-SET-08). */
export interface PersonaSource {
  create(count: number, rng: () => number): Persona[];
}

/**
 * Supplies a generated ice breaker question for a mode (ENG-ICE-02). `deadlineAt` is an absolute
 * Clock time; `null` means no question is available. The Game uses the built-in fallback when
 * none arrived by the ice breaker deadline.
 */
export interface QuestionProvider {
  request(
    side: InfiltratorSide,
    opts: { signal: AbortSignal; deadlineAt: number },
  ): Promise<string | null>;
  /**
   * Starts preparing a question for the mode. The engine calls it at the intro (ENG-INTRO-04);
   * the room layer (03) and the AI spec (05) call it on room creation and config change.
   */
  prefetch?(side: InfiltratorSide): void;
}

/** The latest served ice breaker questions, kept per mode (ENG-ICE-04). */
export interface QuestionHistory {
  recent(side: InfiltratorSide): readonly string[];
  record(side: InfiltratorSide, question: string): void;
}

/** Everything a Game takes from outside besides the table itself. */
export interface GameServices {
  clock: Clock;
  rng: () => number;
  /** Multiplier for fixed pauses only (ENG-SVC-03). Default 1. */
  pauseScale?: number;
  brainFactory: BrainFactory;
  moderator: Moderator;
  personas: PersonaSource;
  history: QuestionHistory;
  questions?: QuestionProvider;
  /** Screening timeout in milliseconds. Default 30_000. */
  screeningTimeoutMs?: number;
}

/**
 * The Game constructor input (ENG-SVC-06, ENG-SVC-07). `humanIds` are the public player ids in
 * join order; the Game learns no account, token, or name.
 */
export interface GameOptions {
  roomCode: string;
  config: GameConfig;
  humanIds: readonly string[];
  host: GameHost;
  services: GameServices;
}

/** What `Game.run()` resolves to (ENG-SVC-06). An aborted game declares no winner. */
export type GameOutcome = { kind: 'game_over'; winner: Team } | { kind: 'aborted' };
