import { describe, expect, it } from 'vitest';
import type { Clock } from '../../src/server/services.js';
import { createFakeClock, settle } from '../helpers/fake-clock.js';

// Each accepted case has a contrasting case in the same test or the next one. Expected times and
// orders are literals written from the brief, not read back from the clock under test.

describe('fake clock: timer order and cancellation', () => {
  it('ENG-SVC-01: timers fire in due-time order and now() equals each due time in its callback', async () => {
    const clock = createFakeClock(0);
    const seen: string[] = [];
    const record = (label: string) => () => seen.push(`${label}@${clock.now()}`);
    clock.after(300, record('a'));
    clock.after(100, record('b'));
    clock.after(200, record('c'));

    await clock.advance(300);

    expect(seen).toEqual(['b@100', 'c@200', 'a@300']);
    expect(clock.now()).toBe(300);
  });

  it('ENG-SVC-01: contrast, advancing only 150 ms fires just the timer due at 100', async () => {
    const clock = createFakeClock(0);
    const seen: string[] = [];
    clock.after(300, () => seen.push('a'));
    clock.after(100, () => seen.push('b'));
    clock.after(200, () => seen.push('c'));

    await clock.advance(150);

    expect(seen).toEqual(['b']);
    expect(clock.now()).toBe(150);
    expect(clock.pendingCount()).toBe(2);
  });

  it('ENG-SVC-01: timers with equal due times fire in creation order', async () => {
    const clock = createFakeClock(1000);
    const seen: string[] = [];
    clock.after(50, () => seen.push('first'));
    clock.after(50, () => seen.push('second'));
    clock.after(50, () => seen.push('third'));

    await clock.advance(50);

    expect(seen).toEqual(['first', 'second', 'third']);
  });

  it('ENG-SVC-01: contrast, equal due times do not fire one millisecond early', async () => {
    const clock = createFakeClock(1000);
    const seen: string[] = [];
    clock.after(50, () => seen.push('first'));
    clock.after(50, () => seen.push('second'));

    await clock.advance(49);
    expect(seen).toEqual([]);

    await clock.advance(1);
    expect(seen).toEqual(['first', 'second']);
  });

  it('ENG-SVC-01: a cancelled timer never fires and pendingCount drops', async () => {
    const clock = createFakeClock(0);
    const seen: string[] = [];
    const cancelled = clock.after(10, () => seen.push('cancelled'));
    clock.after(10, () => seen.push('kept'));
    expect(clock.pendingCount()).toBe(2);

    cancelled.cancel();
    expect(clock.pendingCount()).toBe(1);

    await clock.advance(10);

    expect(seen).toEqual(['kept']);
    expect(clock.pendingCount()).toBe(0);
  });

  it('ENG-SVC-01: contrast, the same timer without cancel fires at its due time', async () => {
    const clock = createFakeClock(0);
    const seen: string[] = [];
    clock.after(10, () => seen.push('control'));

    await clock.advance(10);

    expect(seen).toEqual(['control']);
    expect(clock.pendingCount()).toBe(0);
  });

  it('ENG-SVC-01: cancelling twice or after firing is harmless and does not change pendingCount', async () => {
    const clock = createFakeClock(0);
    const fired = clock.after(5, () => undefined);
    const other = clock.after(20, () => undefined);

    await clock.advance(5);
    expect(clock.pendingCount()).toBe(1);

    fired.cancel();
    fired.cancel();
    expect(clock.pendingCount()).toBe(1);

    other.cancel();
    other.cancel();
    expect(clock.pendingCount()).toBe(0);
    expect(clock.nextDueAt()).toBeNull();
  });

  it('ENG-SVC-01: a timer scheduled inside a callback fires in order when it falls in the advance range', async () => {
    const clock = createFakeClock(0);
    const seen: string[] = [];
    clock.after(100, () => {
      seen.push(`a@${clock.now()}`);
      clock.after(50, () => seen.push(`b@${clock.now()}`));
    });
    clock.after(200, () => seen.push(`c@${clock.now()}`));

    await clock.advance(300);

    expect(seen).toEqual(['a@100', 'b@150', 'c@200']);
  });

  it('ENG-SVC-01: contrast, a callback-scheduled timer past the advance target stays pending', async () => {
    const clock = createFakeClock(0);
    const seen: string[] = [];
    clock.after(100, () => {
      seen.push('a');
      clock.after(50, () => seen.push('b'));
    });
    clock.after(200, () => seen.push('c'));

    await clock.advance(120);

    expect(seen).toEqual(['a']);
    expect(clock.nextDueAt()).toBe(150);
  });

  it('ENG-SVC-01: a promise continuation of a timer callback runs before the next timer', async () => {
    const clock = createFakeClock(0);
    const seen: string[] = [];
    clock.after(10, () => {
      seen.push('a');
      void (async () => {
        await Promise.resolve();
        await Promise.resolve();
        seen.push('a-continuation');
      })();
    });
    clock.after(10, () => seen.push('b'));

    await clock.advance(10);

    expect(seen).toEqual(['a', 'a-continuation', 'b']);
  });

  it('ENG-SVC-01: contrast, a timer with no continuation keeps plain creation order', async () => {
    const clock = createFakeClock(0);
    const seen: string[] = [];
    clock.after(10, () => seen.push('a'));
    clock.after(10, () => seen.push('b'));

    await clock.advance(10);

    expect(seen).toEqual(['a', 'b']);
  });

  it('ENG-SVC-01: after with ms <= 0 is due at now(), and negative ms counts as 0', async () => {
    const clock = createFakeClock(1000);
    const seen: number[] = [];
    clock.after(-5, () => seen.push(clock.now()));
    clock.after(0, () => seen.push(clock.now()));

    expect(clock.nextDueAt()).toBe(1000);

    await clock.advance(0);

    expect(seen).toEqual([1000, 1000]);
  });

  it('ENG-SVC-01: contrast, a timer due one millisecond later is not run by advance(0)', async () => {
    const clock = createFakeClock(1000);
    const seen: string[] = [];
    clock.after(1, () => seen.push('later'));

    expect(clock.nextDueAt()).toBe(1001);

    await clock.advance(0);

    expect(seen).toEqual([]);
    expect(clock.now()).toBe(1000);
  });
});

describe('fake clock: advancing time and refusing the past', () => {
  it('ENG-TEST-01: advanceTo into the past is refused with RangeError and leaves state unchanged', async () => {
    const clock = createFakeClock(0);
    const seen: number[] = [];
    clock.after(150, () => seen.push(clock.now()));
    await clock.advanceTo(100);

    await expect(clock.advanceTo(99)).rejects.toThrow(RangeError);

    expect(clock.now()).toBe(100);
    expect(clock.pendingCount()).toBe(1);
    expect(clock.nextDueAt()).toBe(150);
    expect(seen).toEqual([]);
  });

  it('ENG-TEST-01: contrast, advanceTo(now()) and advanceTo a later time are both allowed', async () => {
    const clock = createFakeClock(0);
    await clock.advanceTo(100);

    await expect(clock.advanceTo(100)).resolves.toBeUndefined();
    expect(clock.now()).toBe(100);

    await expect(clock.advanceTo(101)).resolves.toBeUndefined();
    expect(clock.now()).toBe(101);
  });

  it('ENG-TEST-01: advance with a negative value is refused and leaves state unchanged', async () => {
    const clock = createFakeClock(500);
    const seen: number[] = [];
    clock.after(10, () => seen.push(clock.now()));

    await expect(clock.advance(-1)).rejects.toThrow(RangeError);

    expect(clock.now()).toBe(500);
    expect(clock.pendingCount()).toBe(1);
    expect(seen).toEqual([]);
  });

  it('ENG-TEST-01: ordinary advance ends with now() at the target and fires each timer at its own due time', async () => {
    const clock = createFakeClock(0);
    const seen: string[] = [];
    clock.after(100, () => seen.push(`a@${clock.now()}`));
    clock.after(200, () => seen.push(`b@${clock.now()}`));
    clock.after(300, () => seen.push(`c@${clock.now()}`));

    await clock.advance(250);

    expect(seen).toEqual(['a@100', 'b@200']);
    expect(clock.now()).toBe(250);
    expect(clock.pendingCount()).toBe(1);
  });
});

describe('fake clock: lag mode', () => {
  it('ENG-TEST-01: setNowWithoutTimers fires nothing and leaves pendingCount unchanged', () => {
    const clock = createFakeClock(0);
    const seen: string[] = [];
    clock.after(100, () => seen.push('a'));
    clock.after(200, () => seen.push('b'));
    clock.after(300, () => seen.push('c'));

    clock.setNowWithoutTimers(250);

    expect(seen).toEqual([]);
    expect(clock.now()).toBe(250);
    expect(clock.pendingCount()).toBe(3);
    expect(clock.nextDueAt()).toBe(100);
  });

  it('ENG-TEST-01: lag mode drainDueTimers runs overdue callbacks while now() stays at the jumped time', async () => {
    const clock = createFakeClock(0);
    const seen: string[] = [];
    clock.after(100, () => seen.push(`a@${clock.now()}`));
    clock.after(200, () => seen.push(`b@${clock.now()}`));
    clock.after(300, () => seen.push(`c@${clock.now()}`));
    clock.setNowWithoutTimers(250);

    await clock.drainDueTimers();

    expect(seen).toEqual(['a@250', 'b@250']);
    expect(clock.now()).toBe(250);
    expect(clock.pendingCount()).toBe(1);
    expect(clock.nextDueAt()).toBe(300);
  });

  it('ENG-TEST-01: contrast, lag mode drain does not run a timer due after the jumped time', async () => {
    const clock = createFakeClock(0);
    const seen: string[] = [];
    clock.after(300, () => seen.push('future'));
    clock.setNowWithoutTimers(250);

    await clock.drainDueTimers();

    expect(seen).toEqual([]);
    expect(clock.pendingCount()).toBe(1);
  });

  it('ENG-TEST-01: lag mode drain runs a timer that a drained callback schedules as already due', async () => {
    const clock = createFakeClock(0);
    const seen: string[] = [];
    clock.after(100, () => {
      seen.push(`a@${clock.now()}`);
      clock.after(0, () => seen.push(`d@${clock.now()}`));
    });
    clock.setNowWithoutTimers(250);

    await clock.drainDueTimers();

    expect(seen).toEqual(['a@250', 'd@250']);
    expect(clock.now()).toBe(250);
  });

  it('ENG-TEST-01: setNowWithoutTimers refuses a backward time and leaves now() unchanged', () => {
    const clock = createFakeClock(500);
    const seen: string[] = [];
    clock.after(10, () => seen.push('a'));

    expect(() => clock.setNowWithoutTimers(499)).toThrow(RangeError);

    expect(clock.now()).toBe(500);
    expect(clock.pendingCount()).toBe(1);
    expect(seen).toEqual([]);
  });

  it('ENG-TEST-01: contrast, setNowWithoutTimers to the same time is allowed', () => {
    const clock = createFakeClock(500);

    expect(() => clock.setNowWithoutTimers(500)).not.toThrow();
    expect(clock.now()).toBe(500);
  });

  it('ENG-TEST-01: the same timers under ordinary advance fire at their own times, unlike lag mode', async () => {
    const clock = createFakeClock(0);
    const seen: string[] = [];
    clock.after(100, () => seen.push(`a@${clock.now()}`));
    clock.after(200, () => seen.push(`b@${clock.now()}`));
    clock.after(300, () => seen.push(`c@${clock.now()}`));

    await clock.advance(250);

    expect(seen).toEqual(['a@100', 'b@200']);
    expect(clock.now()).toBe(250);
  });
});

describe('fake clock: nextDueAt and the Clock interface', () => {
  it('ENG-SVC-01: nextDueAt is null with no pending timers and the earliest pending due time otherwise', async () => {
    const clock = createFakeClock(0);
    expect(clock.nextDueAt()).toBeNull();

    const late = clock.after(500, () => undefined);
    clock.after(200, () => undefined);
    expect(clock.nextDueAt()).toBe(200);

    late.cancel();
    expect(clock.nextDueAt()).toBe(200);

    await clock.advanceTo(200);
    expect(clock.nextDueAt()).toBeNull();
  });

  it('ENG-SVC-01: contrast, cancelling the earliest timer moves nextDueAt to the next one', () => {
    const clock = createFakeClock(0);
    const earliest = clock.after(100, () => undefined);
    clock.after(400, () => undefined);

    expect(clock.nextDueAt()).toBe(100);

    earliest.cancel();

    expect(clock.nextDueAt()).toBe(400);
  });

  it('ENG-SVC-01: the fake clock is usable where a Clock is expected', async () => {
    const fake = createFakeClock(2000);
    const clock: Clock = fake;
    const seen: number[] = [];

    function scheduleOnce(c: Clock, ms: number): void {
      c.after(ms, () => seen.push(c.now()));
    }

    scheduleOnce(clock, 30);
    expect(clock.now()).toBe(2000);

    await fake.advance(30);

    expect(seen).toEqual([2030]);
  });

  it('ENG-SVC-01: contrast, a fresh fake clock starts at the value it was given, not at the other clock', () => {
    const first = createFakeClock(2000);
    const second = createFakeClock(7000);
    first.setNowWithoutTimers(2500);

    expect(first.now()).toBe(2500);
    expect(second.now()).toBe(7000);
  });

  it('ENG-TEST-01: settle resolves after microtasks without moving the clock', async () => {
    const clock = createFakeClock(40);
    let flagged = false;
    void Promise.resolve().then(() => {
      flagged = true;
    });

    await settle();

    expect(flagged).toBe(true);
    expect(clock.now()).toBe(40);
  });
});
