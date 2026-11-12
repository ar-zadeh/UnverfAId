export type DeadlinePhase = 'startup' | 'teardown';

/**
 * Rejects with `${phase} deadline (${ms} ms) exceeded` when `promise` has not
 * settled within `ms`. The timer is cleared as soon as `promise` settles, and
 * a rejection of `promise` propagates unchanged.
 */
export function withDeadline<T>(
  phase: DeadlinePhase,
  ms: number,
  promise: Promise<T>,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${phase} deadline (${ms} ms) exceeded`));
    }, ms);
  });
  return Promise.race([promise, deadline]).finally(() => {
    clearTimeout(timer);
  });
}
