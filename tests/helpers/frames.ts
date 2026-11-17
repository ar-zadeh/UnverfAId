// Test-only animation frames: replaces requestAnimationFrame with a queue the test runs by hand,
// so a frame loop advances only when the test says so. vitest restores the globals after each test
// (unstubGlobals in vitest.config.ts).
import { vi } from 'vitest';

export interface FrameStub {
  /** Callbacks waiting for the next frame. */
  pending(): number;
  /** Runs one frame `ms` after the previous one. */
  step(ms: number): void;
}

export function stubFrames(start = 1_000): FrameStub {
  let queue = new Map<number, FrameRequestCallback>();
  let id = 0;
  let time = start;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    id += 1;
    queue.set(id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (handle: number) => {
    queue.delete(handle);
  });
  return {
    pending: () => queue.size,
    step: (ms: number) => {
      time += ms;
      const run = queue;
      queue = new Map();
      for (const callback of run.values()) callback(time);
    },
  };
}
