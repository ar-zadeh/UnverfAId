// Server message and supporting schemas (01-contracts task 3.2). Schema-level tests only.
// Every example is a literal typed by hand from build/04-protocol-and-state.md sections 3 to 6
// and from requirements CON-SRV-01 to CON-SRV-05. Expected values are never computed from the
// schema under test. Nothing here imports test helpers or projection code.

import { describe, expect, it } from 'vitest';
import {
  FinalRevealSchema,
  LobbyPlayerSchema,
  PrivateStateSchema,
  PublicStateSchema,
  RevealSchema,
  ServerMessageSchema,
} from '../../src/shared/schemas.js';

const UUID_A = '3f2b8c1e-9d4a-4e6f-8a1b-2c3d4e5f6a7b';
const UUID_B = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

/** Refused when the union does not accept the value. */
function refused(value: unknown): boolean {
  return !ServerMessageSchema.safeParse(value).success;
}

/** Accepted when the union accepts the value. */
function accepted(value: unknown): boolean {
  return ServerMessageSchema.safeParse(value).success;
}

// A full game-settings literal (17 keys, build/03 section 2.1 defaults).
const CONFIG = {
  infiltratorSide: 'ai',
  humanCount: 4,
  aiCount: 2,
  turnSeconds: 30,
  discussionRounds: 1,
  accuseSeconds: 25,
  voteSeconds: 30,
  blackoutRoundSeconds: 15,
  blackoutRounds: 2,
  maxMessageChars: 240,
  enableGuardian: true,
  enableExaminer: true,
  startWithDay: true,
  statusReports: false,
  icebreaker: true,
  challenges: true,
  challengeSeconds: 30,
  aiModels: [],
};

// Empty PublicState (29 keys). Tests write changes as a spread over this literal.
const PUBLIC_EMPTY: Record<string, unknown> = {
  roomCode: 'ABCD',
  phase: 'lobby',
  dayNumber: 0,
  statusReportsRemaining: 2,
  statusVote: null,
  latestStatusReport: null,
  players: [],
  phaseEndsAt: null,
  currentSpeakerSeat: null,
  turnEndsAt: null,
  upcomingSpeakers: [],
  discussionRound: 0,
  blackoutRound: 0,
  icebreaker: null,
  challenge: null,
  challengesUsed: [],
  lastReveal: null,
  reviewing: false,
  voteCandidateSeat: null,
  hands: [],
  handsUp: false,
  suspects: [],
  accusationsRevealed: false,
  winner: null,
  finalPlayers: [],
  accusationResult: null,
  voteResult: null,
  config: CONFIG,
  serverNow: 1000,
};

// Empty PrivateState (17 keys).
const PRIVATE_EMPTY: Record<string, unknown> = {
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
};

function publicState(patch: Record<string, unknown>): Record<string, unknown> {
  return { ...PUBLIC_EMPTY, ...patch };
}

function privateState(patch: Record<string, unknown>): Record<string, unknown> {
  return { ...PRIVATE_EMPTY, ...patch };
}

// A blackout moment with four seats. Seat 2 was voted out earlier, so it stays visible but dead.
const BLACKOUT_PLAYERS = [
  { seat: 0, codename: 'Ash', look: { color: '#e63946', skin: '#f1c27d' }, alive: true, revealedRole: null, eliminatedBy: null },
  { seat: 1, codename: 'Birch', look: { color: '#2a9d8f', skin: '#e0ac69' }, alive: true, revealedRole: null, eliminatedBy: null },
  { seat: 2, codename: 'Cedar', look: { color: '#457b9d', skin: '#c68642' }, alive: false, revealedRole: null, eliminatedBy: 'vote' },
  { seat: 3, codename: 'Dune', look: { color: '#8338ec', skin: '#8d5524' }, alive: true, revealedRole: null, eliminatedBy: null },
];

const BLACKOUT_STATE = {
  t: 'state',
  pub: publicState({
    phase: 'blackout',
    dayNumber: 1,
    players: BLACKOUT_PLAYERS,
    phaseEndsAt: 5000,
    blackoutRound: 1,
    serverNow: 4000,
    config: CONFIG,
  }),
  priv: privateState({
    yourSeat: 0,
    role: 'infiltrator',
    partnerCount: 1,
    blackoutPartners: [1],
    isMastermind: true,
    blackoutMastermindSeat: 0,
    blackoutTarget: 2,
    blackoutSignals: [{ fromSeat: 1, targetSeat: 3, at: 4500 }],
    canAct: true,
  }),
};

const LOBBY_PLAYERS = [
  { id: UUID_A, name: 'Ada', isHost: true, connected: true },
  { id: UUID_B, name: 'Bo', isHost: false, connected: false },
];

const LOBBY_MESSAGE = {
  t: 'lobby',
  roomCode: 'ABCD',
  players: LOBBY_PLAYERS,
  config: CONFIG,
  youAreHost: true,
  llmMode: 'mock',
  models: [{ id: 'openai/gpt-x', label: 'GPT X' }],
  phase: 'lobby',
};

const GAME_OVER_PLAYERS = [
  { seat: 0, codename: 'Ash', role: 'hunter', isAI: false, alive: true },
  { seat: 1, codename: 'Birch', role: 'infiltrator', isAI: true, alive: false },
];

/** One accepted literal per server message, in build/04 section 3 order. */
const EXAMPLES: [string, Record<string, unknown>][] = [
  ['welcome', { t: 'welcome', playerId: UUID_A, roomCode: 'ABCD', reconnectToken: 'tok-abc-123' }],
  ['lobby', LOBBY_MESSAGE],
  ['state', BLACKOUT_STATE],
  [
    'reveal',
    {
      t: 'reveal',
      reveal: { seat: 2, text: 'I think it is Dune.', blocked: false, passed: false, pointAt: null, at: 4100 },
    },
  ],
  ['gesture', { t: 'gesture', gesture: { fromSeat: 1, kind: 'thumbs_up', targetSeat: null, at: 4200 } }],
  ['blackout_signal', { t: 'blackout_signal', signal: { fromSeat: 1, targetSeat: 2, at: 4300 } }],
  ['narration', { t: 'narration', text: 'The lights go out.', kind: 'blackout' }],
  ['notice', { t: 'notice', text: 'Sent.', level: 'info' }],
  [
    'accusations',
    {
      t: 'accusations',
      result: { tallies: [{ seat: 2, accusers: [0, 1], eligible: 4, onTrial: true }], suspects: [2] },
    },
  ],
  [
    'votes',
    {
      t: 'votes',
      result: {
        votes: [
          { voterSeat: 0, targetSeat: 2 },
          { voterSeat: 1, targetSeat: null },
        ],
        eliminatedSeat: 2,
        tie: false,
      },
    },
  ],
  ['game_over', { t: 'game_over', winner: 'hunter', players: GAME_OVER_PLAYERS }],
  ['error', { t: 'error', message: 'Join a room first.' }],
  ['pong', { t: 'pong', now: 1700000000000 }],
];

describe('CON-SRV-01 accepted examples, one per server message', () => {
  it.each(EXAMPLES)('CON-SRV-01 accepts the literal %s message and keeps its fields', (_name, value) => {
    const result = ServerMessageSchema.safeParse(value);
    expect(result.success).toBe(true);
    expect(result.data).toStrictEqual(value);
  });

  it('CON-SRV-01 covers all 13 Server_Message types', () => {
    expect(EXAMPLES.map(([name]) => name)).toStrictEqual([
      'welcome',
      'lobby',
      'state',
      'reveal',
      'gesture',
      'blackout_signal',
      'narration',
      'notice',
      'accusations',
      'votes',
      'game_over',
      'error',
      'pong',
    ]);
  });

  it('CON-SRV-01 accepts the lobby example with the optional phase omitted', () => {
    const { phase: _omitted, ...withoutPhase } = LOBBY_MESSAGE;
    expect(accepted(withoutPhase)).toBe(true);
  });
});

describe('CON-SRV-01 strict keys and unknown message types', () => {
  it.each(EXAMPLES)('CON-SRV-01 refuses an unlisted top-level key in the %s message', (_name, value) => {
    expect(refused({ ...value, extra: 1 })).toBe(true);
  });

  it('CON-SRV-01 refuses an unknown t value', () => {
    expect(refused({ t: 'shout', text: 'hello' })).toBe(true);
  });

  it('CON-SRV-01 refuses a server message with no t field', () => {
    expect(refused({ message: 'Join a room first.' })).toBe(true);
  });

  it('CON-SRV-01 refuses pong.now sent as a string and accepts a number', () => {
    expect(refused({ t: 'pong', now: '1700000000000' })).toBe(true);
    expect(accepted({ t: 'pong', now: 1700000000000 })).toBe(true);
  });

  it('CON-SRV-01 refuses a welcome playerId that is not a UUID and accepts a v4 UUID', () => {
    expect(refused({ t: 'welcome', playerId: 'ada', roomCode: 'ABCD', reconnectToken: 't' })).toBe(true);
    expect(accepted({ t: 'welcome', playerId: UUID_A, roomCode: 'ABCD', reconnectToken: 't' })).toBe(true);
  });
});

describe('CON-SRV-01 state payloads: nested strictness and enumerations', () => {
  it('CON-SRV-01 refuses a role key on a PublicPlayer (players[0].role)', () => {
    const players = [{ ...BLACKOUT_PLAYERS[0], role: 'infiltrator' }, ...BLACKOUT_PLAYERS.slice(1)];
    expect(refused({ ...BLACKOUT_STATE, pub: publicState({ ...BLACKOUT_STATE.pub, players }) })).toBe(true);
    expect(accepted(BLACKOUT_STATE)).toBe(true);
  });

  it('CON-SRV-01 refuses an unlisted key inside PublicState and PrivateState', () => {
    expect(refused({ ...BLACKOUT_STATE, pub: { ...BLACKOUT_STATE.pub, secret: 'x' } })).toBe(true);
    expect(refused({ ...BLACKOUT_STATE, priv: { ...BLACKOUT_STATE.priv, accountId: 'acc' } })).toBe(true);
    expect(accepted(BLACKOUT_STATE)).toBe(true);
  });

  it('CON-SRV-01 refuses phase "night" and accepts phase "blackout"', () => {
    expect(refused({ ...BLACKOUT_STATE, pub: { ...BLACKOUT_STATE.pub, phase: 'night' } })).toBe(true);
    expect(accepted(BLACKOUT_STATE)).toBe(true);
  });

  it('CON-SRV-01 refuses PublicPlayer.revealedRole "wizard" and accepts null and "hunter"', () => {
    const withRole = (revealedRole: unknown) => {
      const players = [{ ...BLACKOUT_PLAYERS[0], revealedRole }, ...BLACKOUT_PLAYERS.slice(1)];
      return { ...BLACKOUT_STATE, pub: publicState({ ...BLACKOUT_STATE.pub, players }) };
    };
    expect(refused(withRole('wizard'))).toBe(true);
    expect(accepted(withRole(null))).toBe(true);
    expect(accepted(withRole('hunter'))).toBe(true);
  });

  it('CON-SRV-01 refuses PrivateState.challengeChoice "drop" and accepts "keep" and a seat', () => {
    const withChoice = (challengeChoice: unknown) => ({
      ...BLACKOUT_STATE,
      priv: privateState({ ...BLACKOUT_STATE.priv, challengeChoice }),
    });
    expect(refused(withChoice('drop'))).toBe(true);
    expect(accepted(withChoice('keep'))).toBe(true);
    expect(accepted(withChoice(3))).toBe(true);
  });

  it('CON-SRV-01 refuses a seat outside 0 to 15 in a state payload', () => {
    const withTarget = (blackoutTarget: unknown) => ({
      ...BLACKOUT_STATE,
      priv: privateState({ ...BLACKOUT_STATE.priv, blackoutTarget }),
    });
    expect(refused(withTarget(16))).toBe(true);
    expect(accepted(withTarget(15))).toBe(true);
  });
});

describe('CON-SRV-03 reveal refinements', () => {
  const REVEAL = { seat: 2, text: 'I think it is Dune.', blocked: false, passed: false, pointAt: null, at: 4100 };
  const wrap = (reveal: Record<string, unknown>) => ({ t: 'reveal', reveal });

  it('CON-SRV-03 accepts pointAt null and refuses pointAt 3', () => {
    expect(accepted(wrap(REVEAL))).toBe(true);
    expect(refused(wrap({ ...REVEAL, pointAt: 3 }))).toBe(true);
  });

  it('CON-SRV-03 refuses text "hi" on a blocked reveal and accepts text null', () => {
    expect(refused(wrap({ ...REVEAL, blocked: true, text: 'hi' }))).toBe(true);
    expect(accepted(wrap({ ...REVEAL, blocked: true, text: null }))).toBe(true);
  });

  it('CON-SRV-03 refuses text "hi" on a passed reveal and accepts text null', () => {
    expect(refused(wrap({ ...REVEAL, passed: true, text: 'hi' }))).toBe(true);
    expect(accepted(wrap({ ...REVEAL, passed: true, text: null }))).toBe(true);
  });

  it('CON-SRV-03 accepts text on a reveal that is neither blocked nor passed', () => {
    expect(accepted(wrap({ ...REVEAL, blocked: false, passed: false, text: 'hi' }))).toBe(true);
  });

  it('CON-SRV-03 accepts challengeTo as an optional seat and refuses seat 16', () => {
    expect(accepted(wrap({ ...REVEAL, challengeTo: 3 }))).toBe(true);
    expect(refused(wrap({ ...REVEAL, challengeTo: 16 }))).toBe(true);
    expect(accepted(wrap(REVEAL))).toBe(true);
  });

  it('CON-SRV-03 refuses an unlisted key on the reveal object', () => {
    expect(refused(wrap({ ...REVEAL, speakerName: 'Ada' }))).toBe(true);
  });

  it('CON-SRV-03 applies the same refinements to lastReveal inside PublicState', () => {
    const withLast = (lastReveal: Record<string, unknown>) => ({
      ...BLACKOUT_STATE,
      pub: publicState({ ...BLACKOUT_STATE.pub, lastReveal }),
    });
    expect(refused(withLast({ ...REVEAL, pointAt: 3 }))).toBe(true);
    expect(accepted(withLast({ ...REVEAL, blocked: true, text: null }))).toBe(true);
    expect(refused(withLast({ ...REVEAL, blocked: true, text: 'hi' }))).toBe(true);
    expect(RevealSchema.safeParse(REVEAL).success).toBe(true);
  });
});

describe('CON-SRV-04 lobby players carry only id, name, isHost, connected', () => {
  it('CON-SRV-04 refuses a lobby player that carries accountId', () => {
    const players = [{ ...LOBBY_PLAYERS[0], accountId: 'acc-1' }, LOBBY_PLAYERS[1]];
    expect(refused({ ...LOBBY_MESSAGE, players })).toBe(true);
    expect(accepted(LOBBY_MESSAGE)).toBe(true);
  });

  it('CON-SRV-04 refuses a lobby player that carries reconnectToken', () => {
    const players = [LOBBY_PLAYERS[0], { ...LOBBY_PLAYERS[1], reconnectToken: 'tok-secret' }];
    expect(refused({ ...LOBBY_MESSAGE, players })).toBe(true);
    expect(accepted(LOBBY_MESSAGE)).toBe(true);
  });

  it('CON-SRV-04 accepts a LobbyPlayer with exactly its four keys and refuses a missing key', () => {
    expect(LobbyPlayerSchema.safeParse(LOBBY_PLAYERS[0]).success).toBe(true);
    const { connected: _dropped, ...missingConnected } = LOBBY_PLAYERS[0] as typeof LOBBY_PLAYERS[0];
    expect(LobbyPlayerSchema.safeParse(missingConnected).success).toBe(false);
  });

  it('CON-SRV-04 refuses a lobby player id that is not a UUID', () => {
    const players = [{ ...LOBBY_PLAYERS[0], id: 'ada-1' }, LOBBY_PLAYERS[1]];
    expect(refused({ ...LOBBY_MESSAGE, players })).toBe(true);
  });

  it('CON-SRV-04 refuses a lobby phase outside the Phase list', () => {
    expect(refused({ ...LOBBY_MESSAGE, phase: 'night' })).toBe(true);
  });
});

describe('CON-SRV-05 game_over and PublicState.finalPlayers use exact FinalReveal entries', () => {
  it('CON-SRV-05 refuses a game_over player with an extra key', () => {
    const players = [{ ...GAME_OVER_PLAYERS[0], extra: 'x' }, GAME_OVER_PLAYERS[1]];
    expect(refused({ t: 'game_over', winner: 'hunter', players })).toBe(true);
    expect(accepted({ t: 'game_over', winner: 'hunter', players: GAME_OVER_PLAYERS })).toBe(true);
  });

  it('CON-SRV-05 refuses a game_over player that is missing isAI', () => {
    const { isAI: _dropped, ...missingIsAI } = GAME_OVER_PLAYERS[0] as typeof GAME_OVER_PLAYERS[0];
    expect(refused({ t: 'game_over', winner: 'hunter', players: [missingIsAI, GAME_OVER_PLAYERS[1]] })).toBe(true);
  });

  it('CON-SRV-05 refuses a finalPlayers entry with an extra key inside PublicState', () => {
    const finalPlayers = [{ ...GAME_OVER_PLAYERS[0], extra: 1 }];
    expect(PublicStateSchema.safeParse(publicState({ finalPlayers })).success).toBe(false);
    expect(PublicStateSchema.safeParse(publicState({ finalPlayers: [GAME_OVER_PLAYERS[0]] })).success).toBe(true);
  });

  it('CON-SRV-05 refuses a FinalReveal with an invalid role and accepts the five-key shape', () => {
    expect(FinalRevealSchema.safeParse({ ...GAME_OVER_PLAYERS[0], role: 'wizard' }).success).toBe(false);
    expect(FinalRevealSchema.safeParse(GAME_OVER_PLAYERS[0]).success).toBe(true);
  });

  it('CON-SRV-05 refuses game_over with winner "human" (not a Team value)', () => {
    expect(refused({ t: 'game_over', winner: 'human', players: GAME_OVER_PLAYERS })).toBe(true);
  });
});

describe('CON-SRV-02 error and notice text', () => {
  it('CON-SRV-02 refuses an empty error.message and accepts a non-empty one', () => {
    expect(refused({ t: 'error', message: '' })).toBe(true);
    expect(accepted({ t: 'error', message: 'Join a room first.' })).toBe(true);
  });

  it('CON-SRV-02 refuses an empty notice.text and accepts a non-empty one', () => {
    expect(refused({ t: 'notice', text: '', level: 'info' })).toBe(true);
    expect(accepted({ t: 'notice', text: 'Sent.', level: 'info' })).toBe(true);
  });

  it('CON-SRV-02 refuses notice level "fatal" and accepts info, warn and error', () => {
    expect(refused({ t: 'notice', text: 'Boom.', level: 'fatal' })).toBe(true);
    expect(accepted({ t: 'notice', text: 'Careful.', level: 'warn' })).toBe(true);
    expect(accepted({ t: 'notice', text: 'Failed.', level: 'error' })).toBe(true);
  });

  it('CON-SRV-02 refuses narration.kind "shout" and accepts "death"', () => {
    expect(refused({ t: 'narration', text: 'Loud.', kind: 'shout' })).toBe(true);
    expect(accepted({ t: 'narration', text: 'Quiet.', kind: 'death' })).toBe(true);
  });
});

describe('CON-SRV-01 fixed-size counts and supporting shapes', () => {
  it('CON-SRV-01 refuses a negative dayNumber and accepts 0', () => {
    expect(refused({ ...BLACKOUT_STATE, pub: publicState({ ...BLACKOUT_STATE.pub, dayNumber: -1 }) })).toBe(true);
    expect(accepted({ ...BLACKOUT_STATE, pub: publicState({ ...BLACKOUT_STATE.pub, dayNumber: 0 }) })).toBe(true);
  });

  it('CON-SRV-01 refuses a fractional partnerCount and accepts 1', () => {
    expect(PrivateStateSchema.safeParse(privateState({ partnerCount: 1.5 })).success).toBe(false);
    expect(PrivateStateSchema.safeParse(privateState({ partnerCount: 1 })).success).toBe(true);
  });

  it('CON-SRV-01 refuses a PublicState roomCode that does not match ABCD-style codes', () => {
    expect(PublicStateSchema.safeParse(publicState({ roomCode: 'abcd' })).success).toBe(false);
    expect(PublicStateSchema.safeParse(publicState({ roomCode: 'ABCD' })).success).toBe(true);
  });

  it('CON-SRV-01 refuses a PublicState with a missing key (29 keys required)', () => {
    const { serverNow: _dropped, ...withoutServerNow } = PUBLIC_EMPTY;
    expect(PublicStateSchema.safeParse(withoutServerNow).success).toBe(false);
    expect(PublicStateSchema.safeParse(PUBLIC_EMPTY).success).toBe(true);
  });

  it('CON-SRV-01 refuses a PrivateState with an extra key (17 keys exactly)', () => {
    expect(PrivateStateSchema.safeParse({ ...PRIVATE_EMPTY, extra: true }).success).toBe(false);
    expect(PrivateStateSchema.safeParse(PRIVATE_EMPTY).success).toBe(true);
  });
});
