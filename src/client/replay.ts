// The replay engine (build/16 section 8). A plain class with no DOM: it holds the replay's own clock, which is
// the original server time at the current position, and feeds the recorded messages to a sink in order. App
// calls `tick` on every animation frame; the sink shows each message through the normal game view.

import type { PrivateState, PublicState } from '../shared/protocol.js';
import type { RecordedEvent, RecordedMessage, SavedGame } from './gameRecorder.js';

/** The private state every replayed snapshot is shown with: nobody's seat, role or partners. */
export const ONLOOKER: Readonly<PrivateState> = Object.freeze({
  yourSeat: null,
  role: null,
  partnerCount: 0,
  blackoutPartners: [],
  examinations: [],
  submitted: false,
  sentText: null,
  yourAccusations: [],
  yourVote: null,
  statusVoteRaised: false,
  blackoutTarget: null,
  isMastermind: false,
  blackoutMastermindSeat: null,
  blackoutSignals: [],
  challengeRaised: false,
  challengeChoice: null,
  canAct: false,
});

/** A fresh copy of ONLOOKER for the view, which may hold on to it. */
export function onlooker(): PrivateState {
  return structuredClone(ONLOOKER) as PrivateState;
}

export const REPLAY_SPEEDS = Object.freeze([0.5, 1, 1.5, 2, 4] as const);
export type ReplaySpeed = (typeof REPLAY_SPEEDS)[number];

/** One frame never advances more than this much real time, so a tab back from the background does not jump. */
export const MAX_FRAME_MS = 250;
/** A wait longer than this with no countdown running is skipped... */
export const QUIET_GAP_MS = 12_000;
/** ...to this long before the next event. */
export const QUIET_LEAD_MS = 1_500;
/** A seek shows the latest snapshot, then only the messages from this long before the target. */
export const CATCH_UP_MS = 7_000;

export interface ReplaySink {
  /** Clear the game view before a seek. */
  reset(): void;
  /** Show one recorded message. `catchingUp` is true while a seek rebuilds the moment. */
  dispatch(msg: RecordedMessage, catchingUp: boolean): void;
}

export class ReplayEngine {
  readonly start: number;
  readonly end: number;
  private readonly events: readonly RecordedEvent[];
  private clock: number;
  /** The next event to dispatch. */
  private index = 0;
  private lastFrame: number | null = null;
  private latest: PublicState | null = null;
  private isPlaying = false;
  private isEnded = false;
  private rate: ReplaySpeed = 1;

  constructor(
    game: Pick<SavedGame, 'events'>,
    private readonly sink: ReplaySink,
  ) {
    this.events = game.events;
    this.start = this.events[0]?.at ?? 0;
    this.end = this.events.at(-1)?.at ?? this.start;
    this.clock = this.start;
  }

  /** The original server time at the current position. Every countdown in the replay reads this. */
  get now(): number {
    return this.clock;
  }

  get position(): number {
    return this.clock - this.start;
  }

  get duration(): number {
    return this.end - this.start;
  }

  get playing(): boolean {
    return this.isPlaying;
  }

  get ended(): boolean {
    return this.isEnded;
  }

  get speed(): ReplaySpeed {
    return this.rate;
  }

  setSpeed(speed: number): void {
    const found = REPLAY_SPEEDS.find((s) => s === speed);
    if (found !== undefined) this.rate = found;
  }

  play(): void {
    if (this.isEnded) this.seek(0);
    this.isPlaying = !this.isEnded;
    this.lastFrame = null;
  }

  pause(): void {
    this.isPlaying = false;
    this.lastFrame = null;
  }

  toggle(): void {
    if (this.isPlaying) this.pause();
    else this.play();
  }

  /** Watch again: back to the first moment, playing. */
  restart(): void {
    this.seek(0);
    this.play();
  }

  /** Real time from the animation frame. Advances by the elapsed time times the speed while playing. */
  tick(realNow: number): void {
    if (!this.isPlaying) {
      this.lastFrame = null;
      return;
    }
    const last = this.lastFrame;
    this.lastFrame = realNow;
    if (last === null) return;
    const elapsed = Math.min(MAX_FRAME_MS, Math.max(0, realNow - last));
    this.advance(elapsed * this.rate);
  }

  private advance(ms: number): void {
    this.clock = Math.min(this.end, this.clock + ms);
    this.dispatchDue(false);
    if (this.index >= this.events.length) {
      this.clock = this.end;
      this.isPlaying = false;
      this.isEnded = true;
      this.lastFrame = null;
      return;
    }
    this.skipQuiet();
  }

  /** A long silence with no countdown still ahead jumps to just before the next event. */
  private skipQuiet(): void {
    const next = this.events[this.index];
    if (next === undefined || next.at - this.clock <= QUIET_GAP_MS || this.deadlineAhead()) return;
    this.clock = next.at - QUIET_LEAD_MS;
  }

  private deadlineAhead(): boolean {
    const pub = this.latest;
    if (pub === null) return false;
    return [pub.turnEndsAt, pub.phaseEndsAt, pub.challenge?.endsAt ?? null].some((deadline) => deadline !== null && deadline > this.clock);
  }

  private dispatchDue(catchingUp: boolean): void {
    for (let event = this.events[this.index]; event !== undefined && event.at <= this.clock; event = this.events[this.index]) {
      this.index += 1;
      this.send(event.msg, catchingUp);
    }
  }

  private send(msg: RecordedMessage, catchingUp: boolean): void {
    if (msg.t === 'state') this.latest = msg.pub;
    this.sink.dispatch(msg, catchingUp);
  }

  /**
   * Seek to a position (clamped to the game): reset the view, show the last snapshot at or before it (or the
   * first snapshot), then the later messages up to it, skipping any more than CATCH_UP_MS older except game_over.
   */
  seek(position: number): void {
    const target = this.start + Math.min(this.duration, Math.max(0, position));
    this.clock = target;
    this.lastFrame = null;
    this.latest = null;
    this.sink.reset();
    let snapshot = -1;
    for (let i = 0; i < this.events.length; i += 1) {
      const event = this.events[i] as RecordedEvent;
      if (event.msg.t !== 'state') continue;
      if (event.at <= target || snapshot === -1) snapshot = i;
      if (event.at > target) break;
    }
    let i = snapshot;
    if (snapshot >= 0) {
      this.send((this.events[snapshot] as RecordedEvent).msg, true);
      i = snapshot + 1;
    } else {
      i = 0;
    }
    for (; i < this.events.length; i += 1) {
      const event = this.events[i] as RecordedEvent;
      if (event.at > target) break;
      if (event.at >= target - CATCH_UP_MS || event.msg.t === 'game_over') this.send(event.msg, true);
    }
    this.index = i;
    this.isEnded = this.index >= this.events.length;
    if (this.isEnded) this.isPlaying = false;
  }
}
