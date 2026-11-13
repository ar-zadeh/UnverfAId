// Server clock estimate for every countdown (build/07 section 7.3). The first sample is taken as
// is; later samples are smoothed `offset = 0.7 * offset + 0.3 * sample`. Samples come from each
// snapshot's `serverNow` and each `pong`. There is no round-trip compensation.

export class ServerClock {
  private offset: number | null = null;

  constructor(private readonly localNow: () => number) {}

  sync(serverNow: number): void {
    if (!Number.isFinite(serverNow)) return;
    const sample = serverNow - this.localNow();
    this.offset = this.offset === null ? sample : 0.7 * this.offset + 0.3 * sample;
  }

  /** Estimated server time in milliseconds. */
  now(): number {
    return this.localNow() + (this.offset ?? 0);
  }

  /** Whole seconds until a server timestamp, never below 0: `max(0, ceil((ts - now) / 1000))`. */
  secondsUntil(ts: number): number {
    return Math.max(0, Math.ceil((ts - this.now()) / 1000));
  }

  /** Milliseconds until a server timestamp (negative when past). */
  msUntil(ts: number): number {
    return ts - this.now();
  }

  /** Forget the offset (a new connection starts fresh). */
  reset(): void {
    this.offset = null;
  }
}
