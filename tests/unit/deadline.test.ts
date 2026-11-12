import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withDeadline } from '../helpers/deadline.js';

interface Tracked<T> {
  promise: Promise<T>;
  settled(): boolean;
}

// Wraps a promise so tests can check whether it has settled without awaiting it.
function track<T>(source: Promise<T>): Tracked<T> {
  let done = false;
  const promise = source.then(
    (value) => {
      done = true;
      return value;
    },
    (error: unknown) => {
      done = true;
      throw error;
    },
  );
  return { promise, settled: () => done };
}

describe('withDeadline', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('FND-TEST-10: rejects with the startup phase error when the promise never settles', async () => {
    const outcome = track(withDeadline('startup', 5_000, new Promise<never>(() => {})).catch((e: unknown) => e));
    await vi.advanceTimersByTimeAsync(4_999);
    expect(outcome.settled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const error = await outcome.promise;
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('startup deadline (5000 ms) exceeded');
  });

  it('FND-TEST-10: rejects with the teardown phase error when the promise never settles', async () => {
    const outcome = track(withDeadline('teardown', 5_000, new Promise<never>(() => {})).catch((e: unknown) => e));
    await vi.advanceTimersByTimeAsync(4_999);
    expect(outcome.settled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const error = await outcome.promise;
    expect((error as Error).message).toBe('teardown deadline (5000 ms) exceeded');
  });

  it('FND-TEST-09: resolves with the value when the promise settles before the deadline', async () => {
    const source = new Promise<string>((resolve) => {
      setTimeout(() => resolve('ready'), 1_000);
    });
    const outcome = track(withDeadline('startup', 5_000, source));
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(outcome.promise).resolves.toBe('ready');
  });

  it('FND-TEST-10: a promise that rejects first propagates its own error, not a deadline error', async () => {
    const source = new Promise<never>((_resolve, reject) => {
      setTimeout(() => reject(new Error('boom')), 100);
    });
    const outcome = track(withDeadline('teardown', 5_000, source).catch((e: unknown) => e));
    await vi.advanceTimersByTimeAsync(100);
    const error = await outcome.promise;
    expect((error as Error).message).toBe('boom');
    expect(outcome.settled()).toBe(true);
  });

  it('FND-TEST-09: clears its timer once the promise settles', async () => {
    const source = new Promise<number>((resolve) => {
      setTimeout(() => resolve(7), 10);
    });
    const outcome = track(withDeadline('startup', 5_000, source));
    expect(vi.getTimerCount()).toBe(2);
    await vi.advanceTimersByTimeAsync(10);
    await expect(outcome.promise).resolves.toBe(7);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('FND-TEST-09: a never-settling promise keeps its deadline timer pending', () => {
    void withDeadline('startup', 5_000, new Promise<never>(() => {})).catch(() => undefined);
    expect(vi.getTimerCount()).toBe(1);
  });
});
