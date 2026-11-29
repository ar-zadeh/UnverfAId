/**
 * Sequence fixtures for the three typical sequences in build/04-protocol-and-state.md section 8
 * (CON-SEQ-01, CON-SEQ-02, CON-SEQ-03).
 *
 * Each sequence is an ordered list of steps. A client step is a raw JSON frame the test sends to
 * the Validator, with the routed message it must produce. A server step names the recipients and
 * the exact server message they receive. Shared messages (narration, reveal) are one step for all
 * recipients. Messages that differ per recipient (lobby youAreHost, state priv) are one step each.
 *
 * Frame texts, notice and narration wording, and every routed message are literals typed here.
 * Notice wording comes from build/03-game-rules.md section 4 (role notices) and section 18
 * (Sent / Updated). Intro narration comes from build/06-narrator-screening-and-icebreaker.md
 * (introText, AI in disguise, Guardian and Examiner disabled, four players). Server messages
 * other than notice and narration are built with the projection and event builders.
 *
 * This is a FIXTURE. It holds no expectation about the code under test beyond the literals above.
 */
import { FIXTURE_CONFIG } from './fixture-config.js';
import {
  buildReveal,
  buildWelcome,
  projectLobby,
  projectPrivateState,
  projectPublicState,
} from '../../src/server/projection.js';
import type { RoutedClientMessage } from '../../src/server/validation.js';
import {
  type GameConfig,
  type LobbySnapshot,
  type Phase,
  type ServerMessage,
  type TableSnapshot,
} from '../../src/shared/protocol.js';
import {
  FIXTURE_CLOCK_MS,
  buildLobby,
  buildTable,
  withChallenge,
  withLastReveal,
  withPendingText,
} from './snapshots.js';

/** The people in the sequences. A is the host, B reconnects, P2 is seat 2 at the table. */
export type Person = 'A' | 'B' | 'P2';

/** Fixed room code. The frame texts below use it literally. */
export const ROOM_CODE = 'QMTR';

/** Server clock used when the state messages are built. */
export const SERVER_NOW = FIXTURE_CLOCK_MS + 1_000;

/**
 * Fixed identities. Human IDs are literal v4 UUIDs. Account IDs and reconnect tokens are synthetic
 * test values. Seat is the table seat in sequence 2 and 3.
 */
export const PEOPLE: Readonly<
  Record<Person, { name: string; humanId: string; accountId: string; reconnectToken: string; seat: number; codename: string }>
> = {
  A: {
    name: 'Mira',
    humanId: '6f1c2b9e-3d4a-4b8e-9a7f-1c2d3e4f5a61',
    accountId: 'user_test001',
    reconnectToken: 'tok_test001',
    seat: 0,
    codename: 'Ash',
  },
  B: {
    name: 'Bex',
    humanId: '7a2d3c8f-4e5b-4c9f-8b6a-2d3e4f5a6b72',
    accountId: 'user_test002',
    reconnectToken: 'tok_test002',
    seat: 1,
    codename: 'Birch',
  },
  P2: {
    name: 'Oru',
    humanId: '8b3e4d9a-5f6c-4d8a-9c7b-3e4f5a6b7c83',
    accountId: 'user_test003',
    reconnectToken: 'tok_test003',
    seat: 2,
    codename: 'Cedar',
  },
};

const ORDER: readonly Person[] = ['A', 'B', 'P2'];

const MODELS = [{ id: 'openai/gpt-4o-mini', label: 'GPT-4o mini' }];

// ---------------------------------------------------------------------------
// Literal frames, texts and times
// ---------------------------------------------------------------------------

/** Raw client frames, exactly as the browser sends them. */
export const FRAMES = {
  create: '{"t":"create","name":"Mira"}',
  joinB: '{"t":"join","roomCode":"QMTR","name":"Bex"}',
  config: '{"t":"config","config":{"aiCount":3}}',
  start: '{"t":"start"}',
  say1: '{"t":"say","text":"I saw nothing strange tonight"}',
  say2: '{"t":"say","text":"Maybe the lights were the lie"}',
  reconnectB:
    '{"t":"join","roomCode":"QMTR","name":"Bex","playerId":"7a2d3c8f-4e5b-4c9f-8b6a-2d3e4f5a6b72","reconnectToken":"tok_test002"}',
} as const;

const TEXT1 = 'I saw nothing strange tonight';
const TEXT2 = 'Maybe the lights were the lie';

/** build/06 introText, AI in disguise, four players, Guardian and Examiner disabled. */
const INTRO_TEXT =
  'Welcome to the table. 4 players sit down, and every one of them swears they are human. One of them is lying: an AI in disguise. Find the AI before they equal or outnumber the humans.';

/** build/03 section 4, AI in disguise, Hunter (a Human), one AI at the table. */
const NOTICE_ROLE: Record<Person, string> = {
  A: 'You are Ash, a Human. Every human is on your side. One AI at this table is pretending to be human.',
  B: 'You are Birch, a Human. Every human is on your side. One AI at this table is pretending to be human.',
  P2: 'You are Cedar, a Human. Every human is on your side. One AI at this table is pretending to be human.',
};

/** build/03 section 18, first send in a turn. */
const NOTICE_SENT =
  'Sent. The table sees it when your turn ends, and you can still edit it until then.';

/** build/03 section 18, later send. */
const NOTICE_UPDATED = 'Updated. The table sees this version when your turn ends.';

const TURN_END_MS = FIXTURE_CLOCK_MS + 30_000;
const REVEAL_AT_MS = FIXTURE_CLOCK_MS + 30_000;
const CHALLENGE_END_MS = FIXTURE_CLOCK_MS + 36_000;

// ---------------------------------------------------------------------------
// Snapshot builders
// ---------------------------------------------------------------------------

function edit(snapshot: TableSnapshot, change: (draft: TableSnapshot) => void): TableSnapshot {
  const draft = structuredClone(snapshot);
  change(draft);
  return draft;
}

/** A lobby with the first `count` people, in join order. Host is A. IDs and tokens are the literals above. */
function lobbyOf(
  count: 1 | 2 | 3,
  config: GameConfig = { ...FIXTURE_CONFIG, aiModels: [] },
  phase: Phase = 'lobby',
): LobbySnapshot {
  const people = ORDER.slice(0, count);
  const built = buildLobby({
    members: people.map((p) => ({ name: PEOPLE[p].name })),
    host: 0,
    seed: 3,
    config,
    models: MODELS,
    phase,
  });
  return {
    ...built,
    roomCode: ROOM_CODE,
    members: built.members.map((member, i) => {
      const person = PEOPLE[people[i] as Person];
      return {
        ...member,
        id: person.humanId,
        accountId: person.accountId,
        reconnectToken: person.reconnectToken,
      };
    }),
  };
}

/** A 3-human, 1-AI table in mode 'ai'. Seats 0, 1 and 2 are A, B and P2. Seat 3 is the AI Infiltrator. */
function tableAt(phase: Phase): TableSnapshot {
  const built = buildTable({
    mode: 'ai',
    humans: 3,
    ais: 1,
    phase,
    seed: 5,
    layout: ['hunter', 'hunter', 'hunter', 'infiltrator'],
    enableGuardian: false,
    enableExaminer: false,
    icebreaker: false,
    challenges: true,
  });
  return edit(built, (d) => {
    d.roomCode = ROOM_CODE;
    for (const p of ORDER) {
      const seat = d.seats[PEOPLE[p].seat];
      if (seat === undefined) {
        throw new RangeError(`no seat for ${p}`);
      }
      seat.humanId = PEOPLE[p].humanId;
      seat.codename = PEOPLE[p].codename;
    }
  });
}

/** The public state and the private state for one recipient, from one snapshot. */
function stateMessage(snapshot: TableSnapshot, humanId: string): ServerMessage {
  return {
    t: 'state',
    pub: projectPublicState(snapshot, SERVER_NOW),
    priv: projectPrivateState(snapshot, humanId),
  };
}

function stateStep(to: Person, snapshot: TableSnapshot): SequenceStep {
  return { kind: 'server', to: [to], message: stateMessage(snapshot, PEOPLE[to].humanId) };
}

/** Copy of a snapshot after a JSON round trip. Reconnect builds its state from this copy only. */
export function rebuildFromJson(snapshot: TableSnapshot): TableSnapshot {
  return JSON.parse(JSON.stringify(snapshot)) as TableSnapshot;
}

// ---------------------------------------------------------------------------
// Snapshots used by the sequences (stages)
// ---------------------------------------------------------------------------

/** Lobby with one member (A), then with A and B, then with aiCount 3 in the config. */
const lobbyOne = lobbyOf(1);
const lobbyTwo = lobbyOf(2);
const lobbyConfigured = lobbyOf(2, { ...FIXTURE_CONFIG, aiModels: [], aiCount: 3 });

/** Lobby of the reconnecting room, in phase day_discussion, with the table config. */
const reconnectLobbyBase = lobbyOf(3, { ...FIXTURE_CONFIG, aiModels: [] }, 'day_discussion');

const intro = tableAt('intro');

/** A speaking turn for seat 2 (P2). The turn is open with no text yet. */
const speaking = edit(tableAt('day_discussion'), (d) => {
  d.turn = { speakerSeat: 2, endsAt: TURN_END_MS, open: true, pendingText: null };
  d.upcomingSpeakers = [0, 1, 3];
  d.reviewing = false;
  d.lastReveal = null;
  d.challenge = null;
  d.challengesUsed = [];
  d.earlyChallengeHands = [];
  d.icebreaker = null;
  d.statusVote = null;
});

const sent = withPendingText(speaking, TEXT1);
const updated = withPendingText(sent, TEXT2);

/** Input has closed and the verdict is pending (turn.open false, reviewing true). */
const reviewing = edit(updated, (d) => {
  if (d.turn !== null) {
    d.turn.open = false;
  }
  d.reviewing = true;
});

/** The verdict is in: the reveal is the latest message and the turn is over. */
const revealed = withLastReveal(
  edit(reviewing, (d) => {
    d.turn = null;
    d.reviewing = false;
    d.upcomingSpeakers = [];
  }),
  { seat: 2, text: TEXT2, blocked: false, passed: false, pointAt: null, at: REVEAL_AT_MS },
);

/** The challenge call window opens against seat 2 for six seconds. */
const challengeCall = withChallenge(revealed, {
  stage: 'call',
  holderSeat: 2,
  raisedSeats: [],
  challengerSeat: null,
  endsAt: CHALLENGE_END_MS,
  holderChoice: null,
});

/** The reconnecting room: the same reconnect lobby, with the table at the challenge call. */
const reconnectLobby: LobbySnapshot = {
  ...reconnectLobbyBase,
  config: challengeCall.config,
};

/** Every snapshot the sequences use, by stage name. */
export const stages = {
  lobbyOne,
  lobbyTwo,
  lobbyConfigured,
  reconnectLobby,
  intro,
  speaking,
  sent,
  updated,
  reviewing,
  revealed,
  challengeCall,
} as const;

// ---------------------------------------------------------------------------
// Sequence types
// ---------------------------------------------------------------------------

export interface ClientStep {
  kind: 'client';
  from: Person;
  raw: string;
  expectRouted: RoutedClientMessage;
}

export interface ServerStep {
  kind: 'server';
  to: readonly Person[];
  message: ServerMessage;
}

export type SequenceStep = ClientStep | ServerStep;

export interface Sequence {
  name: string;
  requirement: 'CON-SEQ-01' | 'CON-SEQ-03';
  steps: readonly SequenceStep[];
}

// ---------------------------------------------------------------------------
// CON-SEQ-01: create and fill a lobby
// ---------------------------------------------------------------------------

/**
 * build/04 section 8, "Create and fill a lobby". A creates the room, B joins, A sets aiCount to 3,
 * and A starts. The start frame is the last step; no server message follows it here.
 */
export const createAndFillLobby: Sequence = {
  name: 'createAndFillLobby',
  requirement: 'CON-SEQ-01',
  steps: [
    {
      kind: 'client',
      from: 'A',
      raw: FRAMES.create,
      expectRouted: { t: 'create', name: 'Mira' },
    },
    { kind: 'server', to: ['A'], message: buildWelcome(lobbyOne, PEOPLE.A.humanId) },
    { kind: 'server', to: ['A'], message: projectLobby(lobbyOne, PEOPLE.A.humanId) },
    {
      kind: 'client',
      from: 'B',
      raw: FRAMES.joinB,
      expectRouted: { t: 'join', roomCode: ROOM_CODE, name: 'Bex' },
    },
    { kind: 'server', to: ['B'], message: buildWelcome(lobbyTwo, PEOPLE.B.humanId) },
    { kind: 'server', to: ['A'], message: projectLobby(lobbyTwo, PEOPLE.A.humanId) },
    { kind: 'server', to: ['B'], message: projectLobby(lobbyTwo, PEOPLE.B.humanId) },
    {
      kind: 'client',
      from: 'A',
      raw: FRAMES.config,
      expectRouted: { t: 'config', config: { aiCount: 3 } },
    },
    { kind: 'server', to: ['A'], message: projectLobby(lobbyConfigured, PEOPLE.A.humanId) },
    { kind: 'server', to: ['B'], message: projectLobby(lobbyConfigured, PEOPLE.B.humanId) },
    { kind: 'client', from: 'A', raw: FRAMES.start, expectRouted: { t: 'start' } },
  ],
};

// ---------------------------------------------------------------------------
// CON-SEQ-01: start and a speaking turn
// ---------------------------------------------------------------------------

/**
 * build/04 section 8, "Start and a speaking turn", with the status vote and ice breaker left out
 * (the section abbreviates them). Intro, role notices, a speaking turn for P2, two sends, the clock
 * running out, the reveal, and the challenge call window.
 */
export const startAndSpeakingTurn: Sequence = {
  name: 'startAndSpeakingTurn',
  requirement: 'CON-SEQ-01',
  steps: [
    stateStep('A', intro),
    stateStep('B', intro),
    stateStep('P2', intro),
    {
      kind: 'server',
      to: ['A', 'B', 'P2'],
      message: { t: 'narration', text: INTRO_TEXT, kind: 'info' },
    },
    { kind: 'server', to: ['A'], message: { t: 'notice', text: NOTICE_ROLE.A, level: 'info' } },
    { kind: 'server', to: ['B'], message: { t: 'notice', text: NOTICE_ROLE.B, level: 'info' } },
    { kind: 'server', to: ['P2'], message: { t: 'notice', text: NOTICE_ROLE.P2, level: 'info' } },
    stateStep('A', speaking),
    stateStep('B', speaking),
    stateStep('P2', speaking),
    {
      kind: 'client',
      from: 'P2',
      raw: FRAMES.say1,
      expectRouted: { t: 'say', text: TEXT1 },
    },
    { kind: 'server', to: ['P2'], message: { t: 'notice', text: NOTICE_SENT, level: 'info' } },
    stateStep('P2', sent),
    {
      kind: 'client',
      from: 'P2',
      raw: FRAMES.say2,
      expectRouted: { t: 'say', text: TEXT2 },
    },
    { kind: 'server', to: ['P2'], message: { t: 'notice', text: NOTICE_UPDATED, level: 'info' } },
    // The state update after the second send is added here. build/04 section 3 says state is sent
    // whenever a visible field changes, and the abbreviated section 8 leaves it out.
    stateStep('P2', updated),
    stateStep('A', reviewing),
    stateStep('B', reviewing),
    stateStep('P2', reviewing),
    {
      kind: 'server',
      to: ['A', 'B', 'P2'],
      message: buildReveal({ seat: 2, text: TEXT2, blocked: false, passed: false, at: REVEAL_AT_MS }),
    },
    stateStep('A', challengeCall),
    stateStep('B', challengeCall),
    stateStep('P2', challengeCall),
  ],
};

// ---------------------------------------------------------------------------
// CON-SEQ-03: reconnect after a dropped connection
// ---------------------------------------------------------------------------

/**
 * build/04 section 8, "Reconnect after a dropped connection". B sends join with its playerId and
 * reconnectToken from its first welcome, and receives welcome, lobby and state. The state is
 * built from a JSON copy of the current snapshot only.
 */
export const reconnectAfterDrop: Sequence = {
  name: 'reconnectAfterDrop',
  requirement: 'CON-SEQ-03',
  steps: [
    {
      kind: 'client',
      from: 'B',
      raw: FRAMES.reconnectB,
      expectRouted: {
        t: 'join',
        roomCode: ROOM_CODE,
        name: 'Bex',
        playerId: PEOPLE.B.humanId,
        reconnectToken: PEOPLE.B.reconnectToken,
      },
    },
    { kind: 'server', to: ['B'], message: buildWelcome(reconnectLobby, PEOPLE.B.humanId) },
    { kind: 'server', to: ['B'], message: projectLobby(reconnectLobby, PEOPLE.B.humanId) },
    {
      kind: 'server',
      to: ['B'],
      message: stateMessage(rebuildFromJson(challengeCall), PEOPLE.B.humanId),
    },
  ],
};

/** Every sequence in this file, in order. */
export const ALL_SEQUENCES: readonly Sequence[] = [
  createAndFillLobby,
  startAndSpeakingTurn,
  reconnectAfterDrop,
];
