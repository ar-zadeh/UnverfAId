// Failing controls for the engine's privacy, timing, and cancellation checks (02-rules-engine task 12.3, ENG-TEST-07).
// Test-only. Each control models one defect that the clean-trace checks must catch:
//   early reveal, early winner or role disclosure, an accepted late action, a stale Brain decision applied in another
//   phase, a leaking message, a restamped gesture, and a timer left pending after abort.
// A control returns a corrupted copy of a recorded trace (or leaves a timer behind), and the matching check runs on it.
// The clean trace must pass every check, so a control's finding comes from its defect alone.

import type { Game } from '../../src/server/game.js';
import type { GameHost } from '../../src/server/services.js';
import type { PrivateState, PublicState, ServerMessage } from '../../src/shared/protocol.js';
import { APPROVED_PREFIX, livingCounts } from './engine-oracles.js';
import type { FakeClock } from './fake-clock.js';
import type { GameDriver } from './game-driver.js';
import type { RecordingHost } from './recording-host.js';

/** One outbound message: the clock time it was sent, the recipient, and the message. */
export interface TraceEntry {
  readonly at: number;
  readonly memberId: string;
  readonly message: ServerMessage;
}

/** A recorded trace, in send order. */
export type Trace = readonly TraceEntry[];

/**
 * Records every outbound message of `driver` from now on, in send order, by wrapping the recording host's `send`. Call it
 * before the game sends anything, so the trace starts at the first message. The entries are copies, so a later change to
 * a message cannot alter the record.
 */
export function recordTrace(driver: GameDriver): TraceEntry[] {
  const entries: TraceEntry[] = [];
  const host = driver.host as unknown as { send: (memberId: string, message: ServerMessage) => void };
  const original = host.send.bind(driver.host);
  host.send = (memberId: string, message: ServerMessage): void => {
    entries.push({ at: driver.clock.now(), memberId, message: structuredClone(message) });
    original(memberId, message);
  };
  return entries;
}

/** The state of a state entry, or null for any other entry. */
function stateOf(entry: TraceEntry): { pub: PublicState; priv: PrivateState } | null {
  return entry.message.t === 'state' ? { pub: entry.message.pub, priv: entry.message.priv } : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Clean-trace checks. Each returns a list of findings, and an empty list means the trace is clean.
// ---------------------------------------------------------------------------------------------------------------------

/** No winner is shown in a state before the game-over message (ENG-OVER-02). */
export function checkNoEarlyWinner(trace: Trace): string[] {
  const found: string[] = [];
  let over = false;
  for (const entry of trace) {
    if (entry.message.t === 'game_over') {
      over = true;
    }
    const state = stateOf(entry);
    if (state !== null && !over && state.pub.phase !== 'game_over' && state.pub.winner !== null) {
      found.push(`winner ${state.pub.winner} shown in phase ${state.pub.phase} at ${entry.at}`);
    }
  }
  return found;
}

/** No role is disclosed in a state before game over (ENG-OVER-01, ENG-PRIV-04). */
export function checkNoEarlyRoles(trace: Trace): string[] {
  const found: string[] = [];
  for (const entry of trace) {
    const state = stateOf(entry);
    if (state === null || state.pub.phase === 'game_over') {
      continue;
    }
    for (const player of state.pub.players) {
      if (player.revealedRole !== null) {
        found.push(`role of seat ${player.seat} shown in phase ${state.pub.phase} at ${entry.at}`);
      }
    }
  }
  return found;
}

/**
 * A reveal is not sent before its speaking turn ends (ENG-TURN-02, ENG-TURN-03). The turn end is the `turnEndsAt` of the
 * latest state that names the revealed seat as the current speaker.
 */
export function checkNoEarlyReveal(trace: Trace): string[] {
  const found: string[] = [];
  let turnEnd: { seat: number; endsAt: number } | null = null;
  for (const entry of trace) {
    const state = stateOf(entry);
    if (state !== null && state.pub.currentSpeakerSeat !== null && state.pub.turnEndsAt !== null) {
      turnEnd = { seat: state.pub.currentSpeakerSeat, endsAt: state.pub.turnEndsAt };
    }
    if (entry.message.t === 'reveal' && turnEnd !== null && turnEnd.seat === entry.message.reveal.seat) {
      if (entry.message.reveal.at < turnEnd.endsAt) {
        found.push(`reveal of seat ${entry.message.reveal.seat} at ${entry.message.reveal.at} before its turn ends at ${turnEnd.endsAt}`);
      }
    }
  }
  return found;
}

/** A status hand is accepted only before the status window's deadline (ENG-STAT-02, ENG-LIFE-03). */
export function checkNoLateStatusHand(trace: Trace): string[] {
  const found: string[] = [];
  let windowEnd: number | null = null;
  for (const entry of trace) {
    const state = stateOf(entry);
    if (state === null) {
      continue;
    }
    if (state.pub.phase === 'day_status_vote') {
      windowEnd = state.pub.phaseEndsAt;
      if (state.priv.statusVoteRaised && windowEnd !== null && entry.at >= windowEnd) {
        found.push(`hand at ${entry.at} accepted after the window ended at ${windowEnd}`);
      }
    }
  }
  return found;
}

/** A status vote record is shown only in its own phase, so a Brain decision never crosses a phase change (ENG-LIFE-03). */
export function checkNoStaleStatusVote(trace: Trace): string[] {
  const found: string[] = [];
  for (const entry of trace) {
    const state = stateOf(entry);
    if (state !== null && state.pub.phase !== 'day_status_vote' && state.pub.statusVote !== null) {
      found.push(`status vote record shown in phase ${state.pub.phase} at ${entry.at}`);
    }
  }
  return found;
}

/**
 * A message names no other seat's private fact. The `sentinel` (a string planted in private data) reaches only the members
 * in `authorized` (ENG-PRIV-01, ENG-TEST-07).
 */
export function checkNoLeak(trace: Trace, sentinel: string, authorized: readonly string[]): string[] {
  return trace
    .filter((entry) => !authorized.includes(entry.memberId) && JSON.stringify(entry.message).includes(sentinel))
    .map((entry) => `sentinel reached ${entry.memberId} at ${entry.at}`);
}

/**
 * A gesture batch is one publish: for each member, the gestures of one batch share one stamp and arrive in ascending seat
 * order (ENG-REACT-02, ENG-REACT-03). Checked per member, over runs of consecutive gesture messages.
 */
export function checkGestureBatches(trace: Trace): string[] {
  const found: string[] = [];
  const members = [...new Set(trace.map((entry) => entry.memberId))];
  for (const memberId of members) {
    // One publish sends a member's gestures at one clock time, so the batch is the run of gestures sent at one time.
    const batches = new Map<number, { at: number; seat: number }[]>();
    for (const entry of trace) {
      if (entry.memberId !== memberId || entry.message.t !== 'gesture') {
        continue;
      }
      const batch = batches.get(entry.at) ?? [];
      batch.push({ at: entry.message.gesture.at, seat: entry.message.gesture.fromSeat });
      batches.set(entry.at, batch);
    }
    for (const [sentAt, batch] of batches) {
      for (let index = 1; index < batch.length; index += 1) {
        const previous = batch[index - 1];
        const current = batch[index];
        if (previous !== undefined && current !== undefined) {
          if (previous.at !== current.at) {
            found.push(`${memberId} got stamps ${previous.at} and ${current.at} in the batch sent at ${sentAt}`);
          }
          if (current.seat <= previous.seat) {
            found.push(`${memberId} got seat ${current.seat} after seat ${previous.seat} in the batch sent at ${sentAt}`);
          }
        }
      }
    }
  }
  return found;
}

/** No timer remains pending on the fake clock (ENG-LIFE-04, ENG-LIFE-06). Use after `abort()` or game over. */
export function checkNoPendingTimers(driver: GameDriver): string[] {
  const pending = driver.clock.pendingCount();
  return pending === 0 ? [] : [`${pending} timer(s) still pending`];
}

// ---------------------------------------------------------------------------------------------------------------------
// Controls. Each one returns a corrupted copy of a trace, or leaves a timer behind. The input is never changed.
// ---------------------------------------------------------------------------------------------------------------------

/** Moves the first reveal one second before its turn ends, so the reveal is early. */
export function earlyRevealControl(trace: Trace): Trace {
  const copy = structuredClone([...trace]) as TraceEntry[];
  let turnEnd: { seat: number; endsAt: number } | null = null;
  for (const entry of copy) {
    const state = stateOf(entry);
    if (state !== null && state.pub.currentSpeakerSeat !== null && state.pub.turnEndsAt !== null) {
      turnEnd = { seat: state.pub.currentSpeakerSeat, endsAt: state.pub.turnEndsAt };
    }
    if (entry.message.t === 'reveal' && turnEnd !== null && entry.message.reveal.seat === turnEnd.seat) {
      const early = turnEnd.endsAt - 1_000;
      return copy.map((other) =>
        other === entry && other.message.t === 'reveal'
          ? { ...other, at: early, message: { t: 'reveal', reveal: { ...other.message.reveal, at: early } } }
          : other,
      );
    }
  }
  return copy;
}

/** Shows a winner in the first state before game over. */
export function earlyWinnerControl(trace: Trace): Trace {
  const index = trace.findIndex((entry) => stateOf(entry)?.pub.phase !== 'game_over' && entry.message.t === 'state');
  return trace.map((entry, at) => {
    if (at !== index || entry.message.t !== 'state') {
      return entry;
    }
    return { ...entry, message: { ...entry.message, pub: { ...entry.message.pub, winner: 'infiltrator' } } };
  });
}

/** Discloses the role of seat 0 in the first state before game over. */
export function earlyRoleControl(trace: Trace): Trace {
  const index = trace.findIndex((entry) => entry.message.t === 'state' && entry.message.pub.phase !== 'game_over');
  return trace.map((entry, at) => {
    if (at !== index || entry.message.t !== 'state') {
      return entry;
    }
    const players = entry.message.pub.players.map((player, seat) =>
      seat === 0 ? { ...player, revealedRole: 'guardian' as const } : player,
    );
    return { ...entry, message: { ...entry.message, pub: { ...entry.message.pub, players } } };
  });
}

/** Sends a narration that carries `sentinel` to `memberId`, as a leaking host would. */
export function leakControl(trace: Trace, sentinel: string, memberId: string, at: number): Trace {
  const leaked: TraceEntry = { at, memberId, message: { t: 'narration', text: sentinel, kind: 'info' } };
  return [...trace, leaked];
}

/**
 * Accepts a status hand after the window closed: a state for `memberId` in the status phase, stamped after the window's
 * deadline, shows the member's hand as raised.
 */
export function lateStatusControl(trace: Trace, memberId: string): Trace {
  const statusWindow = trace.map(stateOf).find((state) => state?.pub.phase === 'day_status_vote');
  const deadline = statusWindow?.pub.phaseEndsAt ?? 0;
  const base = trace.find(
    (entry) => entry.memberId === memberId && entry.message.t === 'state' && stateOf(entry)?.pub.phase === 'day_status_vote',
  );
  if (base?.message.t !== 'state') {
    throw new Error(`lateStatusControl: no status state for ${memberId}`);
  }
  const late: TraceEntry = {
    at: deadline + 1,
    memberId,
    message: { ...base.message, priv: { ...base.message.priv, statusVoteRaised: true } },
  };
  return [...trace, late];
}

/** Shows a status vote record in the first state of a phase other than the status phase. */
export function staleStatusControl(trace: Trace): Trace {
  const index = trace.findIndex((entry) => entry.message.t === 'state' && entry.message.pub.phase !== 'day_status_vote');
  return trace.map((entry, at) => {
    if (at !== index || entry.message.t !== 'state') {
      return entry;
    }
    const statusVote = { hands: [0], eligible: 3, required: 2, resolved: true, approved: false };
    return { ...entry, message: { ...entry.message, pub: { ...entry.message.pub, statusVote } } };
  });
}

/**
 * Restamps the second gesture of a member's batch, so the two gestures of one publish carry different stamps. The
 * restamped entry keeps its seat and kind.
 */
/**
 * Restamps the second gesture of one batch (the gestures one member received at one clock time), so the gestures of that
 * publish no longer share one stamp. The restamped entry keeps its seat and kind.
 */
export function restampGestureControl(trace: Trace): Trace {
  for (const memberId of new Set(trace.map((entry) => entry.memberId))) {
    const sentAt = new Map<number, number[]>();
    trace.forEach((entry, index) => {
      if (entry.memberId === memberId && entry.message.t === 'gesture') {
        sentAt.set(entry.at, [...(sentAt.get(entry.at) ?? []), index]);
      }
    });
    for (const indexes of sentAt.values()) {
      const second = indexes[1];
      if (second !== undefined) {
        return trace.map((entry, index) => {
          if (index !== second || entry.message.t !== 'gesture') {
            return entry;
          }
          const gesture = { ...entry.message.gesture, at: entry.message.gesture.at + 1 };
          return { ...entry, message: { ...entry.message, gesture } };
        });
      }
    }
  }
  throw new Error('restampGestureControl: the trace has no batch of two gestures for one member');
}

/** Leaves a timer pending on the clock that nothing will cancel, as a defective abort would. */
export function leakTimerControl(clock: FakeClock): void {
  clock.after(60_000, () => undefined);
}

/**
 * A failing control for the Deadline_Rule (ENG-SVC-02, ENG-TEST-07). The returned clock behaves like `base` except that
 * `now()` never reports a time later than `cap()` while `cap()` is not null. A Game built on it still sees "before the
 * deadline" after the real clock has passed it, so it accepts a late action. The same boundary check that passes on the
 * honest clock must fail on this one. All other members, including timers, act on `base`.
 */
export function cappedClock(base: FakeClock, cap: () => number | null): FakeClock {
  return new Proxy(base, {
    get(target, property) {
      if (property === 'now') {
        return (): number => {
          const limit = cap();
          const real = target.now();
          return limit === null ? real : Math.min(real, limit);
        };
      }
      const value: unknown = Reflect.get(target, property);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

/**
 * A failing control for the status-vote privacy and count checks. For each state push of a rejected vote it adds the
 * true living counts to the published status report, and it announces them in a narration. The honest run and this
 * forged run use the same seed and the same raised hands, so only the host differs. `gameRef` returns the Game once the
 * Game exists, because the host is built first.
 */
export function forgingHost(inner: RecordingHost, gameRef: () => Game | undefined): GameHost {
  return {
    members: () => inner.members(),
    isConnected: (memberId: string) => inner.isConnected(memberId),
    send: (memberId: string, message: ServerMessage): void => {
      const game = gameRef();
      if (game !== undefined && message.t === 'state' && message.pub.statusVote?.approved === false) {
        const snap = game.snapshot();
        const { hunters, infiltrators } = livingCounts(snap.seats);
        inner.send(memberId, {
          ...message,
          pub: { ...message.pub, latestStatusReport: { day: snap.dayNumber, hunters, infiltrators } },
        });
        inner.send(memberId, {
          t: 'narration',
          kind: 'vote',
          text: `${APPROVED_PREFIX} ${hunters} Hunters remain and ${infiltrators} Infiltrators remain.`,
        });
        return;
      }
      inner.send(memberId, message);
    },
  };
}

/**
 * A failing control for the privacy check. Each state message sent to `to` carries the private state most recently sent
 * to `from`, so `to` sees a seat's private state that the projection kept from it.
 */
export function leakingHost(inner: RecordingHost, from: string, to: string): GameHost {
  let captured: PrivateState | null = null;
  return {
    members: () => inner.members(),
    isConnected: (memberId) => inner.isConnected(memberId),
    send(memberId, message) {
      if (message.t === 'state') {
        if (memberId === from) {
          captured = structuredClone(message.priv);
        }
        if (memberId === to && captured !== null) {
          inner.send(memberId, { ...message, priv: captured });
          return;
        }
      }
      inner.send(memberId, message);
    },
  };
}
