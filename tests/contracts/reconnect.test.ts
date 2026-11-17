import { describe, expect, it } from 'vitest';
import {
  buildGameOver,
  projectPrivateState,
  projectPublicState,
} from '../../src/server/projection.js';
import { ServerStateMessageSchema } from '../../src/shared/schemas.js';
import {
  PHASES,
  type InfiltratorSide,
  type Phase,
  type PrivateState,
  type PublicState,
  type Role,
  type TableSnapshot,
} from '../../src/shared/protocol.js';
import { FIXTURE_CLOCK_MS, buildTable } from '../helpers/snapshots.js';

// Literal anchors. Every expected value below is typed from the scenario, not read from a projection.
const SERVER_NOW = 1_700_000_050_000;
const SEED = 21;
const SEATLESS_ID = '00000000-0000-4000-8000-0000000000ff';
const MODES: readonly InfiltratorSide[] = ['ai', 'humans'];

/**
 * Seats: 0 Infiltrator, 1 Hunter, 2 Guardian, 3 Examiner, 4 Infiltrator, 5 Hunter.
 * Mode 'ai': humans are seats 1, 2, 3, 5 (Hunters, Guardian, Examiner). Seats 0 and 4 are AI.
 * Mode 'humans': humans are seats 0 and 4 (the two Infiltrators). Hunters, Guardian and Examiner
 * are AI in that mode, so no human holds those roles there.
 */
const LAYOUT: readonly Role[] = ['infiltrator', 'hunter', 'guardian', 'examiner', 'infiltrator', 'hunter'];

/** The human seat each test follows. It is the Guardian in mode 'ai' and the Mastermind in mode 'humans'. */
const ANCHOR_SEAT: Record<InfiltratorSide, number> = { ai: 2, humans: 0 };
const ANCHOR_ROLE: Record<InfiltratorSide, Role> = { ai: 'guardian', humans: 'infiltrator' };

const TABLE: Record<InfiltratorSide, { humans: number; ais: number }> = {
  ai: { humans: 4, ais: 2 },
  humans: { humans: 2, ais: 4 },
};

/** Revealed roles for the fixed layout, in seat order (literal). */
const LAYOUT_ROLES: readonly Role[] = LAYOUT;

/** Human-id lookup for a seat. Throws when the seat is an AI seat, so a test cannot read the wrong id. */
function humanIdOf(snapshot: TableSnapshot, seat: number): string {
  const id = snapshot.seats[seat]?.humanId;
  if (typeof id !== 'string') {
    throw new RangeError(`seat ${seat} is not a human seat`);
  }
  return id;
}

function humanRecipients(snapshot: TableSnapshot): string[] {
  return snapshot.seats.flatMap((seat) => (seat.humanId === null ? [] : [seat.humanId]));
}

/** A copy of the snapshot that the test can change. The input is never changed. */
function edit(snapshot: TableSnapshot, change: (draft: TableSnapshot) => void): TableSnapshot {
  const draft = structuredClone(snapshot);
  change(draft);
  return draft;
}

function seatAt(draft: TableSnapshot, seat: number): TableSnapshot['seats'][number] {
  const found = draft.seats[seat];
  if (found === undefined) {
    throw new RangeError(`no seat ${seat}`);
  }
  return found;
}

const SPEAKING: readonly Phase[] = ['day_discussion', 'day_trial'];

/**
 * Moves the table into one phase and sets the hidden data that phase holds. Each phase's data is
 * fixed here, so the anchors below can name literal values.
 */
function enterPhase(snapshot: TableSnapshot, phase: Phase): TableSnapshot {
  return edit(snapshot, (d) => {
    d.phase = phase;
    if (PHASES.indexOf(phase) >= PHASES.indexOf('blackout')) {
      d.dayNumber = 1;
    }
    if (!SPEAKING.includes(phase)) {
      d.turn = null;
      d.upcomingSpeakers = [];
      d.reviewing = false;
    }
    switch (phase) {
      case 'blackout':
        d.blackoutRound = 1;
        d.blackoutPicks = [
          { fromSeat: 0, targetSeat: 3, at: FIXTURE_CLOCK_MS + 1 },
          { fromSeat: 4, targetSeat: 1, at: FIXTURE_CLOCK_MS + 2 },
        ];
        d.powerTargets = [
          { seat: 2, targetSeat: 5 },
          { seat: 3, targetSeat: 0 },
        ];
        d.mastermindSeat = 0;
        break;
      case 'lights_on':
        d.examinations = [{ examinerSeat: 3, seat: 0, team: 'infiltrator', blackout: 1 }];
        break;
      case 'day_status_vote':
        d.statusVote = { raisedSeats: [0, 2], eligible: 6, required: 4, open: true, resolved: false, approved: null };
        break;
      case 'day_discussion':
        d.turn = { speakerSeat: 1, endsAt: FIXTURE_CLOCK_MS + 60_000, open: true, pendingText: 'PENDING-RECONNECT', sentText: 'PENDING-RECONNECT' };
        d.upcomingSpeakers = [0, 2, 3, 4, 5];
        d.lastReveal = { seat: 0, text: 'Seat zero speaks', blocked: false, passed: false, pointAt: null, at: FIXTURE_CLOCK_MS + 5 };
        d.icebreaker = { question: 'Which player would you trust with your keys?' };
        d.challengesUsed = [4, 2];
        d.challenge = {
          stage: 'grant',
          holderSeat: 1,
          raisedSeats: [2, 4],
          challengerSeat: 2,
          endsAt: FIXTURE_CLOCK_MS + 30_000,
          holderChoice: 'keep',
        };
        d.earlyChallengeHands = [3];
        d.discussionRound = 1;
        break;
      case 'day_accuse':
        d.accusationMarks = [
          { accuserSeat: 0, targetSeat: 4 },
          { accuserSeat: 1, targetSeat: 0 },
          { accuserSeat: 2, targetSeat: 5 },
          { accuserSeat: 4, targetSeat: 2 },
        ];
        d.accusationsRevealed = false;
        d.accusationResult = null;
        d.suspects = [];
        d.challenge = null;
        break;
      case 'day_trial':
        d.accusationsRevealed = true;
        d.accusationResult = {
          tallies: [
            { seat: 0, accusers: [1], eligible: 6, onTrial: true },
            { seat: 2, accusers: [4], eligible: 6, onTrial: true },
            { seat: 4, accusers: [0], eligible: 6, onTrial: true },
            { seat: 5, accusers: [2], eligible: 6, onTrial: true },
          ],
          suspects: [0, 2, 4, 5],
        };
        d.suspects = [0, 2, 4, 5];
        d.turn = { speakerSeat: 0, endsAt: FIXTURE_CLOCK_MS + 45_000, open: true, pendingText: 'PENDING-TRIAL', sentText: 'PENDING-TRIAL' };
        d.upcomingSpeakers = [2, 4, 5];
        d.lastReveal = null;
        break;
      case 'day_vote':
        d.accusationsRevealed = true;
        d.suspects = [0, 2, 4, 5];
        d.vote = {
          candidateSeat: 5,
          hands: [{ seat: 5, voters: [0, 1, 2] }],
          handsUp: true,
          ballots: [
            { voterSeat: 0, targetSeat: 5 },
            { voterSeat: 1, targetSeat: 4 },
            { voterSeat: 2, targetSeat: 5 },
            { voterSeat: 3, targetSeat: null },
            { voterSeat: 4, targetSeat: 5 },
            { voterSeat: 5, targetSeat: 5 },
          ],
          result: null,
        };
        break;
      case 'day_result':
        d.accusationsRevealed = true;
        d.suspects = [0, 2, 4, 5];
        d.vote = {
          ...d.vote,
          result: {
            votes: d.vote.ballots.map((b) => ({ voterSeat: b.voterSeat, targetSeat: b.targetSeat })),
            eliminatedSeat: 5,
            tie: false,
          },
        };
        seatAt(d, 5).alive = false;
        seatAt(d, 5).eliminatedBy = 'vote';
        break;
      case 'game_over':
        d.winner = 'hunter';
        break;
      default:
        break;
    }
  });
}

/** The table at `target`, reached from the lobby one phase at a time. Index 0 is the lobby. */
function historyTo(mode: InfiltratorSide, target: Phase): TableSnapshot[] {
  const { humans, ais } = TABLE[mode];
  const lobby = buildTable({ mode, humans, ais, phase: 'lobby', seed: SEED, layout: LAYOUT });
  const states: TableSnapshot[] = [lobby];
  const last = PHASES.indexOf(target);
  for (const phase of PHASES.slice(1, last + 1)) {
    states.push(enterPhase(states[states.length - 1] as TableSnapshot, phase));
  }
  return states;
}

/** The state message for one recipient from one snapshot. */
function stateFor(snapshot: TableSnapshot, humanId: string): { t: 'state'; pub: PublicState; priv: PrivateState } {
  return {
    t: 'state',
    pub: projectPublicState(snapshot, SERVER_NOW),
    priv: projectPrivateState(snapshot, humanId),
  };
}

function rebuiltFrom(snapshot: TableSnapshot): TableSnapshot {
  return JSON.parse(JSON.stringify(snapshot)) as TableSnapshot;
}

interface PhaseAnchor {
  pub?: Partial<PublicState>;
  priv?: Partial<PrivateState>;
}

/**
 * Literal anchors per phase for the anchor seat (mode 'ai': Guardian seat 2; mode 'humans':
 * Mastermind seat 0). Each row is typed from the scenario data written in enterPhase.
 */
const ANCHORS: Record<Phase, Record<InfiltratorSide, PhaseAnchor>> = {
  lobby: {
    ai: { pub: { phase: 'lobby', winner: null }, priv: { yourSeat: 2, role: 'guardian', canAct: false } },
    humans: { pub: { phase: 'lobby', winner: null }, priv: { yourSeat: 0, role: 'infiltrator', canAct: false } },
  },
  intro: {
    ai: { pub: { phase: 'intro' }, priv: { yourSeat: 2, canAct: false } },
    humans: { pub: { phase: 'intro' }, priv: { yourSeat: 0, canAct: false } },
  },
  blackout: {
    ai: {
      pub: { phase: 'blackout', blackoutRound: 1 },
      priv: { blackoutTarget: 5, canAct: true, blackoutPartners: [], isMastermind: false },
    },
    humans: {
      pub: { phase: 'blackout', blackoutRound: 1 },
      priv: {
        blackoutTarget: 3,
        canAct: true,
        isMastermind: true,
        blackoutPartners: [4],
        blackoutMastermindSeat: 0,
        blackoutSignals: [{ fromSeat: 4, targetSeat: 1, at: FIXTURE_CLOCK_MS + 2 }],
      },
    },
  },
  lights_on: {
    ai: { pub: { phase: 'lights_on', blackoutRound: 0 }, priv: { blackoutTarget: null, canAct: false } },
    humans: { pub: { phase: 'lights_on', blackoutRound: 0 }, priv: { blackoutTarget: null, canAct: false } },
  },
  day_status_vote: {
    ai: {
      pub: {
        phase: 'day_status_vote',
        statusVote: { hands: [0, 2], eligible: 6, required: 4, resolved: false, approved: null },
      },
      priv: { statusVoteRaised: true, canAct: true },
    },
    humans: {
      pub: {
        phase: 'day_status_vote',
        statusVote: { hands: [0, 2], eligible: 6, required: 4, resolved: false, approved: null },
      },
      priv: { statusVoteRaised: true, canAct: true },
    },
  },
  day_discussion: {
    ai: {
      pub: {
        phase: 'day_discussion',
        currentSpeakerSeat: 1,
        turnEndsAt: FIXTURE_CLOCK_MS + 60_000,
        challengesUsed: [2, 4],
        icebreaker: { question: 'Which player would you trust with your keys?' },
      },
      priv: { sentText: null, submitted: false, challengeRaised: true, canAct: true },
    },
    humans: {
      pub: {
        phase: 'day_discussion',
        currentSpeakerSeat: 1,
        turnEndsAt: FIXTURE_CLOCK_MS + 60_000,
        challengesUsed: [2, 4],
        icebreaker: { question: 'Which player would you trust with your keys?' },
      },
      priv: { sentText: null, submitted: false, challengeRaised: false, canAct: true },
    },
  },
  day_accuse: {
    ai: {
      pub: { phase: 'day_accuse', accusationsRevealed: false, accusationResult: null, suspects: [] },
      priv: { yourAccusations: [5], canAct: true },
    },
    humans: {
      pub: { phase: 'day_accuse', accusationsRevealed: false, accusationResult: null, suspects: [] },
      priv: { yourAccusations: [4], canAct: true },
    },
  },
  day_trial: {
    ai: {
      pub: { phase: 'day_trial', currentSpeakerSeat: 0, suspects: [0, 2, 4, 5], turnEndsAt: FIXTURE_CLOCK_MS + 45_000 },
      priv: { sentText: null, submitted: false, canAct: true },
    },
    humans: {
      pub: { phase: 'day_trial', currentSpeakerSeat: 0, suspects: [0, 2, 4, 5], turnEndsAt: FIXTURE_CLOCK_MS + 45_000 },
      // Seat 0 holds the open trial turn, so its own pending text and submitted flag are visible to it.
      priv: { sentText: 'PENDING-TRIAL', submitted: true, canAct: true },
    },
  },
  day_vote: {
    ai: {
      pub: { phase: 'day_vote', voteCandidateSeat: 5, handsUp: true, hands: [{ seat: 5, voters: [0, 1, 2] }] },
      priv: { yourVote: 5, canAct: true },
    },
    humans: {
      pub: { phase: 'day_vote', voteCandidateSeat: 5, handsUp: true, hands: [{ seat: 5, voters: [0, 1, 2] }] },
      priv: { yourVote: 5, canAct: true },
    },
  },
  day_result: {
    ai: {
      pub: {
        phase: 'day_result',
        voteResult: {
          votes: [
            { voterSeat: 0, targetSeat: 5 },
            { voterSeat: 1, targetSeat: 4 },
            { voterSeat: 2, targetSeat: 5 },
            { voterSeat: 3, targetSeat: null },
            { voterSeat: 4, targetSeat: 5 },
            { voterSeat: 5, targetSeat: 5 },
          ],
          eliminatedSeat: 5,
          tie: false,
        },
      },
      priv: { yourVote: 5, canAct: false },
    },
    humans: {
      pub: {
        phase: 'day_result',
        voteResult: {
          votes: [
            { voterSeat: 0, targetSeat: 5 },
            { voterSeat: 1, targetSeat: 4 },
            { voterSeat: 2, targetSeat: 5 },
            { voterSeat: 3, targetSeat: null },
            { voterSeat: 4, targetSeat: 5 },
            { voterSeat: 5, targetSeat: 5 },
          ],
          eliminatedSeat: 5,
          tie: false,
        },
      },
      priv: { yourVote: 5, canAct: false },
    },
  },
  game_over: {
    ai: {
      pub: { phase: 'game_over', winner: 'hunter' },
      priv: { canAct: false },
    },
    humans: {
      pub: { phase: 'game_over', winner: 'hunter' },
      priv: { canAct: false },
    },
  },
};

// ---------------------------------------------------------------------------
// CON-SNAP-03: reconnect equals continuous, for every phase and both modes
// ---------------------------------------------------------------------------

describe('CON-SNAP-03, CON-SEQ-03: a reconnecting recipient gets the same state as a continuous one', () => {
  for (const mode of MODES) {
    for (const phase of PHASES) {
      it(`CON-SNAP-03, CON-SEQ-03: mode ${mode}, phase ${phase}: reconnect state equals the continuous state for every human and a seatless member`, () => {
        const states = historyTo(mode, phase);
        const current = states[states.length - 1] as TableSnapshot;
        expect(current.phase).toBe(phase);
        // The reconnecting recipient is built from the current snapshot alone (CON-SEQ-03).
        const rebuilt = rebuiltFrom(current);

        for (const humanId of [...humanRecipients(current), SEATLESS_ID]) {
          // The continuous recipient receives a state after every evolution, all valid.
          const received = states.map((s) => stateFor(s, humanId));
          for (const message of received) {
            expect(ServerStateMessageSchema.safeParse(message).success).toBe(true);
          }
          const continuous = received[received.length - 1] as ReturnType<typeof stateFor>;
          const reconnect = stateFor(rebuilt, humanId);

          expect(ServerStateMessageSchema.safeParse(reconnect).success).toBe(true);
          expect(reconnect).toStrictEqual(continuous);
          expect(reconnect.pub.phase).toBe(phase);

          const seat = current.seats.findIndex((s) => s.humanId === humanId);
          if (seat === ANCHOR_SEAT[mode]) {
            const anchor = ANCHORS[phase][mode];
            expect(reconnect.priv.yourSeat).toBe(ANCHOR_SEAT[mode]);
            expect(reconnect.priv.role).toBe(ANCHOR_ROLE[mode]);
            expect(reconnect.pub).toMatchObject(anchor.pub ?? {});
            expect(reconnect.priv).toMatchObject(anchor.priv ?? {});
          }
        }
      });
    }
  }
});

// ---------------------------------------------------------------------------
// Contrast: a stale rebuild differs only when the change is visible to the recipient
// ---------------------------------------------------------------------------

describe('CON-SNAP-03: contrast, a stale rebuild differs from the current state only through data the recipient may see', () => {
  it('CON-SNAP-03: day_accuse, a rebuild from before the recipient own accusation mark differs in yourAccusations', () => {
    for (const mode of MODES) {
      const current = historyTo(mode, 'day_accuse').at(-1) as TableSnapshot;
      const seat = ANCHOR_SEAT[mode];
      const stale = edit(current, (d) => {
        d.accusationMarks = d.accusationMarks.filter((m) => m.accuserSeat !== seat);
      });
      const humanId = humanIdOf(current, seat);
      const currentState = stateFor(rebuiltFrom(current), humanId);
      const staleState = stateFor(rebuiltFrom(stale), humanId);

      expect(staleState).not.toStrictEqual(currentState);
      expect(staleState.priv.yourAccusations).toStrictEqual([]);
      expect(currentState.priv.yourAccusations).toStrictEqual(mode === 'ai' ? [5] : [4]);
    }
  });

  it('CON-SNAP-03, CON-PRIV-08: day_accuse, a change to another seat accusation mark is hidden, so the states are equal', () => {
    for (const mode of MODES) {
      const current = historyTo(mode, 'day_accuse').at(-1) as TableSnapshot;
      const seat = ANCHOR_SEAT[mode];
      const altered = edit(current, (d) => {
        d.accusationMarks = d.accusationMarks.map((m) =>
          m.accuserSeat === 1 ? { accuserSeat: 1, targetSeat: 3 } : m,
        );
      });
      const humanId = humanIdOf(current, seat);
      const currentState = stateFor(rebuiltFrom(current), humanId);
      const alteredState = stateFor(rebuiltFrom(altered), humanId);

      expect(alteredState).toStrictEqual(currentState);
      expect(alteredState.pub.accusationResult).toBeNull();
    }
  });

  it('CON-SNAP-03, CON-PRIV-03: blackout, a rebuild from before a partner pick differs in blackoutSignals for the Mastermind', () => {
    const current = historyTo('humans', 'blackout').at(-1) as TableSnapshot;
    const stale = edit(current, (d) => {
      d.blackoutPicks = d.blackoutPicks.map((p) => (p.fromSeat === 4 ? { ...p, targetSeat: null } : p));
    });
    const humanId = humanIdOf(current, 0);
    const currentState = stateFor(rebuiltFrom(current), humanId);
    const staleState = stateFor(rebuiltFrom(stale), humanId);

    expect(staleState).not.toStrictEqual(currentState);
    expect(staleState.priv.blackoutSignals).toStrictEqual([{ fromSeat: 4, targetSeat: null, at: FIXTURE_CLOCK_MS + 2 }]);
    expect(currentState.priv.blackoutSignals).toStrictEqual([{ fromSeat: 4, targetSeat: 1, at: FIXTURE_CLOCK_MS + 2 }]);
  });

  it('CON-SNAP-03, CON-PRIV-03, CON-PRIV-09: blackout, a change to another seat power target is hidden from the Guardian, so the states are equal', () => {
    const current = historyTo('ai', 'blackout').at(-1) as TableSnapshot;
    const altered = edit(current, (d) => {
      d.powerTargets = d.powerTargets.map((e) => (e.seat === 3 ? { seat: 3, targetSeat: 4 } : e));
    });
    const humanId = humanIdOf(current, 2);
    const currentState = stateFor(rebuiltFrom(current), humanId);
    const alteredState = stateFor(rebuiltFrom(altered), humanId);

    expect(alteredState).toStrictEqual(currentState);
    expect(currentState.priv.blackoutTarget).toBe(5);
  });
});

// ---------------------------------------------------------------------------
// Game over and abort
// ---------------------------------------------------------------------------

describe('CON-PUB-02, CON-PUB-03, CON-SNAP-03: reconnect in game_over discloses what the continuous recipient sees', () => {
  for (const mode of MODES) {
    it(`CON-PUB-03: mode ${mode}: a reconnect in game_over gives the winner, roles, and final players of the snapshot`, () => {
      const states = historyTo(mode, 'game_over');
      const current = states[states.length - 1] as TableSnapshot;
      const rebuilt = rebuiltFrom(current);
      const seat = ANCHOR_SEAT[mode];
      const humanId = humanIdOf(current, seat);

      const continuous = stateFor(current, humanId);
      const reconnect = stateFor(rebuilt, humanId);
      expect(reconnect).toStrictEqual(continuous);

      expect(reconnect.pub.winner).toBe('hunter');
      expect(reconnect.pub.players.map((p) => p.revealedRole)).toStrictEqual(LAYOUT_ROLES);
      const isAI = mode === 'ai' ? [true, false, false, false, true, false] : [false, true, true, true, false, true];
      expect(reconnect.pub.finalPlayers).toStrictEqual(
        current.seats.map((s) => ({
          seat: s.seat,
          codename: s.codename,
          role: s.role,
          isAI: s.isAI,
          alive: s.alive,
        })),
      );
      expect((reconnect.pub.finalPlayers ?? []).map((f) => f.isAI)).toStrictEqual(isAI);
      expect((reconnect.pub.finalPlayers ?? []).map((f) => f.alive)).toStrictEqual([true, true, true, true, true, false]);
      expect(buildGameOver(rebuilt)).toStrictEqual({
        t: 'game_over',
        winner: 'hunter',
        players: reconnect.pub.finalPlayers,
      });
    });
  }

  it('CON-PUB-02, CON-EVT-06: contrast, the same reconnect one phase earlier (day_result) discloses no winner and no roles', () => {
    for (const mode of MODES) {
      const earlier = historyTo(mode, 'day_result').at(-1) as TableSnapshot;
      const state = stateFor(rebuiltFrom(earlier), humanIdOf(earlier, ANCHOR_SEAT[mode]));
      expect(state.pub.winner).toBeNull();
      expect(state.pub.finalPlayers).toStrictEqual([]);
      expect(state.pub.players.map((p) => p.revealedRole)).toStrictEqual([null, null, null, null, null, null]);
      expect(() => buildGameOver(rebuiltFrom(earlier))).toThrow(RangeError);
    }
  });
});

describe('CON-PUB-11: an aborted room back in lobby discloses nothing, and a reconnect matches the continuous state', () => {
  for (const mode of MODES) {
    for (const keptWinner of [false, true]) {
      it(`CON-PUB-11: mode ${mode}, end_game, winner recorded ${keptWinner ? 'kept' : 'cleared'}: the lobby reconnect equals the continuous lobby state`, () => {
        const overStates = historyTo(mode, 'game_over');
        const over = overStates[overStates.length - 1] as TableSnapshot;
        // end_game: the phase returns to lobby and no winner is declared.
        const aborted = edit(over, (d) => {
          d.phase = 'lobby';
          d.winner = keptWinner ? 'hunter' : null;
        });
        const humanId = humanIdOf(over, ANCHOR_SEAT[mode]);

        // The continuous recipient receives the game_over state, then the lobby state.
        const continuousOver = stateFor(over, humanId);
        const continuousLobby = stateFor(aborted, humanId);
        const reconnect = stateFor(rebuiltFrom(aborted), humanId);

        expect(reconnect).toStrictEqual(continuousLobby);
        expect(ServerStateMessageSchema.safeParse(reconnect).success).toBe(true);
        expect(reconnect.pub.phase).toBe('lobby');
        expect(reconnect.pub.winner).toBeNull();
        expect(reconnect.pub.finalPlayers).toStrictEqual([]);
        expect(reconnect.pub.players.map((p) => p.revealedRole)).toStrictEqual([null, null, null, null, null, null]);
        expect(() => buildGameOver(rebuiltFrom(aborted))).toThrow(RangeError);

        // Contrast: the game_over state the continuous recipient saw before the abort disclosed the winner.
        expect(continuousOver.pub.winner).toBe('hunter');
        expect(continuousLobby).not.toStrictEqual(continuousOver);
      });
    }
  }
});

// ---------------------------------------------------------------------------
// Schema contrast
// ---------------------------------------------------------------------------

describe('CON-SEQ-02, CON-SNAP-03: contrast, a state message with an extra key fails the strict schema', () => {
  it('CON-SEQ-02: the accepted reconnect message passes and the same message with an extra key fails', () => {
    const current = historyTo('ai', 'day_vote').at(-1) as TableSnapshot;
    const message = stateFor(rebuiltFrom(current), humanIdOf(current, 2));
    expect(ServerStateMessageSchema.safeParse(message).success).toBe(true);
    expect(ServerStateMessageSchema.safeParse({ ...message, extra: true }).success).toBe(false);
    expect(ServerStateMessageSchema.safeParse({ ...message, priv: { ...message.priv, extra: 1 } }).success).toBe(false);
  });
});
