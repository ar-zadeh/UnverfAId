/**
 * Sentinel leak detector (CON-TEST-04(b), CON-TEST-07, CON-PUB-07, CON-EVT-01, CON-EVT-02).
 *
 * Sentinels are planted in pending text, persona and note strings, account IDs, reconnect tokens
 * and human IDs. Every projection and event builder runs for every phase in both modes, and the
 * serialized output is searched for each sentinel. The permission table below is typed from
 * build/04 and the design. Expected results are literals or follow from that table, never from the
 * projection output.
 */
import { describe, expect, it } from 'vitest';
import {
  blackoutSignalRecipients,
  buildDayGesture,
  buildGameOver,
  buildReveal,
  buildWelcome,
  projectLobby,
  projectPrivateState,
  projectPublicState,
} from '../../src/server/projection.js';
import {
  INFILTRATOR_SIDES,
  PHASES,
  type InfiltratorSide,
  type LobbySnapshot,
  type Phase,
  type PublicState,
  type TableSnapshot,
} from '../../src/shared/protocol.js';
import { buildLobby, buildTable, type Elimination } from '../helpers/snapshots.js';
import {
  findSentinels,
  makeSentinelSet,
  plantLobbySentinels,
  plantTableSentinels,
  sentinel,
  sentinelLabels,
  sentinelsWithPrefix,
  serialize,
  type SentinelSet,
} from '../helpers/leak.js';

/** Fixture clock in milliseconds. A literal, so the expectations do not depend on the fixtures. */
const SERVER_NOW = 1_700_000_000_000;
const SEED_BASE = 6_700;

/** Seats per mode. Mode 'ai': 4 humans (Hunters) and 2 AI Infiltrators. Mode 'humans': 3 human Infiltrators and 5 AI Hunters. */
const TABLE_SHAPE: Readonly<Record<InfiltratorSide, { humans: number; ais: number }>> = {
  ai: { humans: 4, ais: 2 },
  humans: { humans: 3, ais: 5 },
};

/** Seat 5 is eliminated in phases from lights_on onward. Seat 5 exists in both shapes. */
const ELIMINATED_SEAT = 5;

/**
 * Permission table (CON-TEST-04(b)). A sentinel may appear only where its row allows it.
 *   PENDING  the speaker's sentText while the turn is open. Public only as the text of a clean reveal.
 *   PERSONA  and NOTE: nowhere in any payload.
 *   ACCOUNT  nowhere in any payload.
 *   TOKEN    the owning member's welcome only.
 *   HUMAN    lobby players[].id, welcome.playerId, and blackoutSignalRecipients. Never in PublicState or PrivateState.
 */
const PERMISSION_TABLE = {
  PENDING: 'speaker private sentText while the turn is open; clean reveal text',
  PERSONA_NOTE: 'nowhere',
  ACCOUNT: 'nowhere',
  TOKEN: 'owning member welcome only',
  HUMAN: 'lobby players[].id, welcome.playerId, blackoutSignalRecipients',
} as const;

/** Only the sentinel kinds that must never appear in a table payload, public or private. */
const TABLE_FORBIDDEN_PREFIXES = ['PERSONA_', 'NOTE_', 'ACCOUNT_', 'TOKEN_'] as const;

interface MatrixCase {
  mode: InfiltratorSide;
  phase: Phase;
}

/** Every mode and phase: 2 modes × 11 phases. */
const MATRIX: readonly MatrixCase[] = INFILTRATOR_SIDES.flatMap((mode) =>
  PHASES.map((phase) => ({ mode, phase })),
);

function plantedTable(
  mode: InfiltratorSide,
  phase: Phase,
  options: { open?: boolean; speakerSeat?: number } = {},
): { sentinels: SentinelSet; table: TableSnapshot } {
  const shape = TABLE_SHAPE[mode];
  const total = shape.humans + shape.ais;
  const seed = SEED_BASE + INFILTRATOR_SIDES.indexOf(mode) * 100 + PHASES.indexOf(phase);
  const sentinels = makeSentinelSet(sentinelLabels(total), seed);
  const eliminated: Elimination[] =
    PHASES.indexOf(phase) >= PHASES.indexOf('lights_on') ? [{ seat: ELIMINATED_SEAT, by: 'vote' }] : [];
  const raw = buildTable({ mode, humans: shape.humans, ais: shape.ais, phase, seed, eliminated });
  return { sentinels, table: plantTableSentinels(raw, sentinels, options) };
}

function requireTurn(table: TableSnapshot): NonNullable<TableSnapshot['turn']> {
  if (table.turn === null) {
    throw new RangeError('this table has no turn');
  }
  return table.turn;
}

/** The seats that have a human id, in seat order. */
function humanSeatNumbers(table: TableSnapshot): number[] {
  return table.seats.filter((seat) => seat.humanId !== null).map((seat) => seat.seat);
}

/**
 * Checks that the fixture really carries the sentinels before any projection runs, so a clean
 * result cannot come from an empty plant (CON-TEST-07).
 */
function expectPlanted(table: TableSnapshot, sentinels: SentinelSet): void {
  const values = Object.values(sentinels);
  const hidden = sentinelsWithPrefix(sentinels, [...TABLE_FORBIDDEN_PREFIXES]);
  expect(findSentinels(table, hidden)).toEqual(hidden);
  const humans = humanSeatNumbers(table).map((seat) => sentinel(sentinels, `HUMAN_${seat}`));
  expect(findSentinels(table, values.filter((v) => humans.includes(v)))).toEqual(humans);
}

/**
 * A day_discussion table in mode 'humans' whose speaker is a human seat, and whose second human
 * seat is the recipient for the cross-recipient checks.
 */
function humanSpeakerTable(open: boolean): {
  sentinels: SentinelSet;
  table: TableSnapshot;
  speaker: number;
  recipient: number;
} {
  const base = plantedTable('humans', 'day_discussion');
  const humans = humanSeatNumbers(base.table);
  const speaker = humans[0]!;
  const recipient = humans[1]!;
  const table = plantTableSentinels(base.table, base.sentinels, { open, speakerSeat: speaker });
  return { sentinels: base.sentinels, table, speaker, recipient };
}

const LOBBY_NAMES = ['Mira', 'Bex', 'Oru', 'Tam'] as const;

function plantedLobby(): { sentinels: SentinelSet; lobby: LobbySnapshot } {
  const sentinels = makeSentinelSet(sentinelLabels(LOBBY_NAMES.length), 6_750);
  const base = buildLobby({
    members: LOBBY_NAMES.map((name) => ({ name })),
    host: 1,
    seed: 6_751,
  });
  return { sentinels, lobby: plantLobbySentinels(base, sentinels) };
}

// ---------------------------------------------------------------------------
// Matrix: every phase × both modes (CON-PUB-07, CON-TEST-04(b))
// ---------------------------------------------------------------------------

describe('CON-TEST-04(b) and CON-PUB-07: sentinels stay out of every table payload', () => {
  it.each(MATRIX)(
    'CON-PUB-07 CON-TEST-04(b): no sentinel in the public state, $mode $phase',
    ({ mode, phase }) => {
      const { sentinels, table } = plantedTable(mode, phase);
      expectPlanted(table, sentinels);
      const all = Object.values(sentinels);
      // Pending text, persona, notes, account IDs, tokens and human IDs are all absent from the public state.
      expect(findSentinels(projectPublicState(table, SERVER_NOW), all)).toEqual([]);
    },
  );

  it.each(MATRIX)(
    'CON-TEST-04(b) CON-PRIV-08: each private state holds only its own pending text, $mode $phase',
    ({ mode, phase }) => {
      const { sentinels, table } = plantedTable(mode, phase);
      const all = Object.values(sentinels);
      for (const seat of table.seats) {
        if (seat.humanId === null) {
          continue;
        }
        const found = findSentinels(projectPrivateState(table, seat.humanId), all);
        const turn = table.turn;
        const speakingOpen = turn !== null && turn.open && turn.speakerSeat === seat.seat;
        // PENDING is permitted only in the open speaker's sentText. No other sentinel is permitted anywhere.
        expect(found).toEqual(speakingOpen ? [sentinel(sentinels, 'PENDING')] : []);
      }
    },
  );

  it.each(MATRIX)(
    'CON-EVT-03 CON-TEST-04(b): a blocked reveal, a day gesture and game_over leak no sentinel, $mode $phase',
    ({ mode, phase }) => {
      const { sentinels, table } = plantedTable(mode, phase);
      const all = Object.values(sentinels);
      const blocked = buildReveal({
        seat: 0,
        text: sentinel(sentinels, 'PENDING'),
        blocked: true,
        passed: false,
        at: SERVER_NOW,
      });
      expect(findSentinels(blocked, all)).toEqual([]);

      const gesture = buildDayGesture({ fromSeat: 0, kind: 'thumbs_up', at: SERVER_NOW });
      expect(findSentinels(gesture, all)).toEqual([]);

      if (phase === 'game_over') {
        expect(findSentinels(buildGameOver(table), all)).toEqual([]);
      } else {
        expect(() => buildGameOver(table)).toThrow(RangeError);
      }
    },
  );

  it.each(MATRIX)(
    'CON-EVT-05 CON-TEST-04(b): blackout signal recipients are human ids only, $mode $phase',
    ({ mode, phase }) => {
      const { sentinels, table } = plantedTable(mode, phase);
      const all = Object.values(sentinels);
      for (const sender of table.seats) {
        const out = blackoutSignalRecipients(table, sender.seat);
        if (phase !== 'blackout') {
          expect(out).toEqual([]);
          continue;
        }
        // Expected: the human ids of the other living Infiltrators, in seat order. A sender that is
        // not an Infiltrator gets nothing.
        const expected =
          sender.role !== 'infiltrator'
            ? []
            : table.seats
                .filter((other) => other.alive && other.role === 'infiltrator' && other.humanId !== null && other.seat !== sender.seat)
                .map((other) => other.humanId);
        expect(out).toEqual(expected);
        expect(findSentinels(out, all).filter((v) => !out.includes(v))).toEqual([]);
        expect(findSentinels(out, sentinelsWithPrefix(sentinels, [...TABLE_FORBIDDEN_PREFIXES]))).toEqual([]);
      }
    },
  );
});

// ---------------------------------------------------------------------------
// Lobby and welcome (CON-EVT-01, CON-EVT-02)
// ---------------------------------------------------------------------------

describe('CON-EVT-01 and CON-EVT-02: account IDs and reconnect tokens stay in their permitted places', () => {
  const { sentinels, lobby } = plantedLobby();
  const all = Object.values(sentinels);
  const humanValues = LOBBY_NAMES.map((_, i) => sentinel(sentinels, `HUMAN_${i}`));

  it('CON-EVT-01 CON-TEST-04(b): the lobby payload holds human ids only, sent to every member', () => {
    // Precondition: each member's account ID and token are present in the fixture.
    const credentials = sentinelsWithPrefix(sentinels, ['ACCOUNT_', 'TOKEN_']);
    expect(findSentinels(lobby, credentials)).toEqual(credentials);
    for (const member of lobby.members) {
      const out = projectLobby(lobby, member.id);
      expect([...findSentinels(out, all)].sort()).toEqual([...humanValues].sort());
    }
  });

  it('CON-EVT-02 CON-TEST-04(b): each welcome holds its own human id and token, and nothing else', () => {
    for (const [i, member] of lobby.members.entries()) {
      const welcome = buildWelcome(lobby, member.id);
      const expected = [sentinel(sentinels, `HUMAN_${i}`), sentinel(sentinels, `TOKEN_${i}`)];
      expect([...findSentinels(welcome, all)].sort()).toEqual([...expected].sort());
    }
  });

  it('CON-EVT-02 CON-TEST-04(b): a welcome for one member carries no other member token or account ID', () => {
    const forbidden = sentinelsWithPrefix(sentinels, ['ACCOUNT_', 'TOKEN_']);
    const welcome = buildWelcome(lobby, lobby.members[0]!.id);
    expect(findSentinels(welcome, forbidden)).toEqual([sentinel(sentinels, 'TOKEN_0')]);
  });

  it('CON-EVT-01 CON-TEST-04(b): the lobby payload contains no account ID or reconnect token', () => {
    for (const member of lobby.members) {
      const out = projectLobby(lobby, member.id);
      expect(findSentinels(out, sentinelsWithPrefix(sentinels, ['ACCOUNT_', 'TOKEN_']))).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------
// Failing controls (CON-TEST-07): each deliberate leak must be detected.
// ---------------------------------------------------------------------------

describe('CON-TEST-07: the detector catches each deliberate leak', () => {
  /** (a) Copies the speaker's pending text into the public lastReveal. */
  function publicLeakingPendingText(table: TableSnapshot): PublicState {
    const out = projectPublicState(table, SERVER_NOW);
    const turn = requireTurn(table);
    out.lastReveal = {
      seat: turn.speakerSeat,
      text: turn.sentText ?? null,
      blocked: false,
      passed: false,
      pointAt: null,
      at: SERVER_NOW,
    };
    return out;
  }

  /** (b) Copies the first member's account ID into that member's lobby entry. */
  function lobbyLeakingAccount(lobby: LobbySnapshot, recipientId: string): unknown {
    const out = projectLobby(lobby, recipientId);
    const first = lobby.members[0]!;
    return {
      ...out,
      players: out.players.map((player, i) => (i === 0 ? { ...player, accountId: first.accountId } : player)),
    };
  }

  /** (c) Returns the welcome for one member with another member's reconnect token. */
  function welcomeLeakingOtherToken(lobby: LobbySnapshot, recipientIndex: number, otherIndex: number): unknown {
    return {
      ...buildWelcome(lobby, lobby.members[recipientIndex]!.id),
      reconnectToken: lobby.members[otherIndex]!.reconnectToken,
    };
  }

  /** (d) Returns the recipient's private state with another seat's pending text in sentText. */
  function privateLeakingOtherSpeech(table: TableSnapshot, recipientHumanId: string): unknown {
    return { ...projectPrivateState(table, recipientHumanId), sentText: requireTurn(table).sentText ?? null };
  }

  /** (e) A naive spread copy of the snapshot. It keeps undeclared persona, note and account data. */
  function naiveSpreadCopy(table: TableSnapshot): unknown {
    return { ...table, seats: table.seats.map((seat) => ({ ...seat })) };
  }

  it('CON-TEST-07 CON-PUB-07: (a) a public wrapper that copies pending text is detected; the real projection is clean', () => {
    const { sentinels, table } = plantedTable('humans', 'day_discussion', { open: true });
    expectPlanted(table, sentinels);
    const pending = sentinel(sentinels, 'PENDING');
    expect(findSentinels(publicLeakingPendingText(table), [pending])).toEqual([pending]);
    expect(findSentinels(projectPublicState(table, SERVER_NOW), [pending])).toEqual([]);
  });

  it('CON-TEST-07 CON-EVT-02: (c) a welcome wrapper with another member token is detected; the real welcome is clean', () => {
    const { sentinels, lobby } = plantedLobby();
    const otherToken = sentinel(sentinels, 'TOKEN_2');
    expect(findSentinels(welcomeLeakingOtherToken(lobby, 1, 2), [otherToken])).toEqual([otherToken]);
    expect(findSentinels(buildWelcome(lobby, lobby.members[1]!.id), [otherToken])).toEqual([]);
  });

  it('CON-TEST-07 CON-EVT-01: (b) a lobby wrapper that copies an account ID is detected and refused by the schema; the real lobby is clean', () => {
    const { sentinels, lobby } = plantedLobby();
    const account = sentinel(sentinels, 'ACCOUNT_0');
    const leaked = lobbyLeakingAccount(lobby, lobby.members[2]!.id);
    expect(findSentinels(leaked, [account])).toEqual([account]);
    expect(findSentinels(projectLobby(lobby, lobby.members[2]!.id), [account])).toEqual([]);
  });

  it('CON-TEST-07 CON-PUB-07: (d) a private wrapper that exposes another seat pending text is detected; the real state is clean', () => {
    const { sentinels, table, speaker, recipient } = humanSpeakerTable(true);
    expectPlanted(table, sentinels);
    const pending = sentinel(sentinels, 'PENDING');
    const recipientId = table.seats[recipient]!.humanId!;
    expect(findSentinels(privateLeakingOtherSpeech(table, recipientId), [pending])).toEqual([pending]);
    expect(findSentinels(projectPrivateState(table, recipientId), [pending])).toEqual([]);
    // The speaker's own real state carries the pending text, so the control is not vacuous.
    expect(findSentinels(projectPrivateState(table, table.seats[speaker]!.humanId!), [pending])).toEqual([pending]);
  });

  it('CON-TEST-07 CON-PUB-07: (e) a naive spread copy carries persona, note and account data; the real projection does not', () => {
    const { sentinels, table } = plantedTable('ai', 'day_discussion', { open: true });
    expectPlanted(table, sentinels);
    const leaked = findSentinels(naiveSpreadCopy(table), Object.values(sentinels));
    expect(leaked).toEqual(
      expect.arrayContaining([
        sentinel(sentinels, 'NOTE_0'),
        sentinel(sentinels, 'PERSONA_0_VIBE'),
        sentinel(sentinels, 'PERSONA_0_STYLE'),
        sentinel(sentinels, 'PERSONA_0_TYPING'),
        sentinel(sentinels, 'ACCOUNT_0'),
      ]),
    );
    expect(findSentinels(projectPublicState(table, SERVER_NOW), Object.values(sentinels))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Contrasts and detector self-checks (CON-TEST-04(b), CON-TEST-07)
// ---------------------------------------------------------------------------

describe('CON-TEST-04(b): pending text is permitted only while the speaker turn is open', () => {
  it('CON-PUB-07: the speaker sees its own sent text while the turn is open and while it is closed and reviewing (G sentText)', () => {
    const open = humanSpeakerTable(true);
    const speakerId = open.table.seats[open.speaker]!.humanId!;
    const pending = sentinel(open.sentinels, 'PENDING');
    expect(findSentinels(projectPrivateState(open.table, speakerId), [pending])).toEqual([pending]);

    const closed = humanSpeakerTable(false);
    expect(findSentinels(projectPrivateState(closed.table, speakerId), [pending])).toEqual([pending]);
  });

  it('CON-TEST-04(b): a table with no turn cannot take pending text (the plant throws)', () => {
    expect(() => plantedTable('ai', 'lobby', { open: true })).toThrow(RangeError);
  });
});

describe('CON-TEST-04(b): sentinel generation and search', () => {
  const LABELS = ['PENDING', 'NOTE_0', 'ACCOUNT_0'] as const;

  it('CON-TEST-04(b): values have the SENTINEL_<label>_<8 alphanumerics> form and repeat for one seed', () => {
    const a = makeSentinelSet(LABELS, 42);
    const b = makeSentinelSet(LABELS, 42);
    expect(a.PENDING).toMatch(/^SENTINEL_PENDING_[A-Z0-9]{8}$/);
    expect(a.NOTE_0).toMatch(/^SENTINEL_NOTE_0_[A-Z0-9]{8}$/);
    expect(b).toEqual(a);
  });

  it('CON-TEST-04(b): a different seed gives different values, and every value is unique', () => {
    const a = makeSentinelSet(LABELS, 42);
    const c = makeSentinelSet(LABELS, 43);
    expect(c.PENDING).not.toBe(a.PENDING);
    expect(new Set(Object.values(a)).size).toBe(LABELS.length);
  });

  it('CON-TEST-04(b): a duplicate or non-word label is refused', () => {
    expect(() => makeSentinelSet(['PENDING', 'PENDING'], 1)).toThrow(RangeError);
    expect(() => makeSentinelSet(['pending'], 1)).toThrow(RangeError);
  });

  it('CON-TEST-04(b): search is case-sensitive and finds a substring inside a larger payload', () => {
    const value = sentinel(makeSentinelSet(LABELS, 42), 'PENDING');
    const nested = { deep: [{ text: `prefix ${value} suffix` }] };
    expect(findSentinels(nested, [value])).toEqual([value]);
    expect(findSentinels({ text: value.toLowerCase() }, [value])).toEqual([]);
    expect(findSentinels(undefined, [value])).toEqual([]);
  });

  it('CON-TEST-07: planting returns a copy and leaves the input snapshot unchanged', () => {
    const shape = TABLE_SHAPE.humans;
    const raw = buildTable({ mode: 'humans', humans: shape.humans, ais: shape.ais, phase: 'day_discussion', seed: 6_799 });
    const sentinels = makeSentinelSet(sentinelLabels(shape.humans + shape.ais), 6_798);
    const before = serialize(raw);
    const planted = plantTableSentinels(raw, sentinels, { open: true });
    expect(serialize(raw)).toBe(before);
    expect(serialize(raw)).not.toContain(sentinel(sentinels, 'PENDING'));
    expect(serialize(planted)).toContain(sentinel(sentinels, 'PENDING'));
  });
});
