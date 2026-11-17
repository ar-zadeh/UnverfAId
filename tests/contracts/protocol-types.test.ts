import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  EMPTY_PRIVATE_STATE,
  type BlackoutSignal,
  type ClientGestureKind,
  type ClientMessage,
  type FinalReveal,
  type Gesture,
  type GestureKind,
  type PrivateState,
  type PublicPlayer,
  type PublicState,
  type Role,
  type ServerMessage,
} from '../../src/shared/protocol.js';

// Expected literals are typed here from build/04-protocol-and-state.md sections 2 to 6
// and from the 01-contracts design. They are not computed by the module under test.
// expectTypeOf assertions are checked by `npm run typecheck` (tsconfig.json includes tests/).
// The runtime checks below cover what vitest can observe without a type pass.

type ClientSay = Extract<ClientMessage, { t: 'say' }>;
type ClientGesture = Extract<ClientMessage, { t: 'gesture' }>;
type ServerGameOver = Extract<ServerMessage, { t: 'game_over' }>;

const CLIENT_TYPES = [
  'create',
  'join',
  'config',
  'start',
  'say',
  'accuse',
  'vote',
  'status_vote',
  'blackout',
  'gesture',
  'challenge',
  'grant',
  'again',
  'end_game',
  'ping',
] as const;

const SERVER_TYPES = [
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
] as const;

const PUBLIC_STATE_KEYS = [
  'roomCode',
  'phase',
  'dayNumber',
  'statusReportsRemaining',
  'statusVote',
  'latestStatusReport',
  'players',
  'phaseEndsAt',
  'currentSpeakerSeat',
  'turnEndsAt',
  'upcomingSpeakers',
  'discussionRound',
  'blackoutRound',
  'icebreaker',
  'challenge',
  'challengesUsed',
  'lastReveal',
  'reviewing',
  'voteCandidateSeat',
  'hands',
  'handsUp',
  'suspects',
  'accusationsRevealed',
  'winner',
  'finalPlayers',
  'accusationResult',
  'voteResult',
  'config',
  'serverNow',
] as const;

const PRIVATE_STATE_KEYS = [
  'yourSeat',
  'role',
  'partnerCount',
  'blackoutPartners',
  'examinations',
  'submitted',
  'sentText',
  'yourAccusations',
  'yourVote',
  'statusVoteRaised',
  'blackoutTarget',
  'isMastermind',
  'blackoutMastermindSeat',
  'blackoutSignals',
  'challengeRaised',
  'challengeChoice',
  'canAct',
] as const;

describe('CON-TYPE-01: ClientMessage and ServerMessage discriminants', () => {
  it('ClientMessage has exactly the 15 documented discriminants', () => {
    expectTypeOf<ClientMessage['t']>().toEqualTypeOf<
      | 'create'
      | 'join'
      | 'config'
      | 'start'
      | 'say'
      | 'accuse'
      | 'vote'
      | 'status_vote'
      | 'blackout'
      | 'gesture'
      | 'challenge'
      | 'grant'
      | 'again'
      | 'end_game'
      | 'ping'
    >();
    expect(CLIENT_TYPES).toHaveLength(15);
  });

  it('ServerMessage has exactly the 13 documented discriminants', () => {
    expectTypeOf<ServerMessage['t']>().toEqualTypeOf<
      | 'welcome'
      | 'lobby'
      | 'state'
      | 'reveal'
      | 'gesture'
      | 'blackout_signal'
      | 'narration'
      | 'notice'
      | 'accusations'
      | 'votes'
      | 'game_over'
      | 'error'
      | 'pong'
    >();
    expect(SERVER_TYPES).toHaveLength(13);
  });

  it('an unknown discriminant is refused at compile time, and a known one is accepted (CON-TYPE-01)', () => {
    const accepted: ClientMessage = { t: 'ping' };
    expect(accepted.t).toBe('ping');
    // @ts-expect-error CON-TYPE-01: 'nope' is not a ClientMessage discriminant.
    const refused: ClientMessage = { t: 'nope' };
    expect(refused).toEqual({ t: 'nope' });
  });

  it('a client say message has optional auto and pointAt fields (CON-TYPE-01)', () => {
    expectTypeOf<ClientSay['text']>().toEqualTypeOf<string>();
    expectTypeOf<ClientSay['auto']>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<ClientSay['pointAt']>().toEqualTypeOf<number | null | undefined>();
    const minimal: ClientSay = { t: 'say', text: 'hi' };
    const full: ClientSay = { t: 'say', text: 'hi', auto: true, pointAt: null };
    expect(minimal.auto).toBeUndefined();
    expect(full.pointAt).toBeNull();
  });

  it('a server lobby message has an optional phase (CON-TYPE-01)', () => {
    type Lobby = Extract<ServerMessage, { t: 'lobby' }>;
    expectTypeOf<Lobby['phase']>().toEqualTypeOf<
      | 'lobby'
      | 'intro'
      | 'blackout'
      | 'lights_on'
      | 'day_status_vote'
      | 'day_discussion'
      | 'day_accuse'
      | 'day_trial'
      | 'day_vote'
      | 'day_result'
      | 'game_over'
      | undefined
    >();
    const withoutPhase: Lobby = {
      t: 'lobby',
      roomCode: 'ABCD',
      players: [],
      config: {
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
      },
      youAreHost: true,
      llmMode: 'mock',
      models: [],
    };
    expect(withoutPhase.phase).toBeUndefined();
  });

  it('game_over carries FinalReveal[] players and a Team winner (CON-TYPE-01)', () => {
    expectTypeOf<ServerGameOver['players']>().toEqualTypeOf<FinalReveal[]>();
    expectTypeOf<ServerGameOver['winner']>().toEqualTypeOf<'infiltrator' | 'hunter'>();
    const over: ServerGameOver = { t: 'game_over', winner: 'hunter', players: [] };
    expect(over.winner).toBe('hunter');
  });
});

describe('CON-TYPE-03: PublicState, PublicPlayer, PrivateState field sets', () => {
  it('PublicState has exactly the 29 documented keys (build/04 section 4)', () => {
    expectTypeOf<keyof PublicState>().toEqualTypeOf<(typeof PUBLIC_STATE_KEYS)[number]>();
    expect(PUBLIC_STATE_KEYS).toHaveLength(29);
  });

  it('PrivateState has exactly the 17 documented keys (build/04 section 5)', () => {
    expectTypeOf<keyof PrivateState>().toEqualTypeOf<(typeof PRIVATE_STATE_KEYS)[number]>();
    expect(PRIVATE_STATE_KEYS).toHaveLength(17);
  });

  it('PublicPlayer.revealedRole is Role | null (CON-TYPE-03)', () => {
    expectTypeOf<PublicPlayer['revealedRole']>().toEqualTypeOf<Role | null>();
    const hidden: PublicPlayer = {
      seat: 0,
      codename: 'Ash',
      look: { color: '#e63946', skin: '#f1c27d' },
      alive: true,
      revealedRole: null,
      eliminatedBy: null,
    };
    expect(hidden.revealedRole).toBeNull();
  });

  it('PublicPlayer.eliminatedBy is blackout | vote | null (CON-TYPE-03)', () => {
    expectTypeOf<PublicPlayer['eliminatedBy']>().toEqualTypeOf<'blackout' | 'vote' | null>();
    const byVote: PublicPlayer = {
      seat: 1,
      codename: 'Birch',
      look: { color: '#f4a261', skin: '#e0ac69' },
      alive: false,
      revealedRole: null,
      eliminatedBy: 'vote',
    };
    expect(byVote.eliminatedBy).toBe('vote');
  });

  it('a PublicPlayer without revealedRole is refused (CON-TYPE-03)', () => {
    // @ts-expect-error CON-TYPE-03: revealedRole is required (null until game over).
    const missing: PublicPlayer = { seat: 0, codename: 'Ash', look: { color: '#e63946', skin: '#f1c27d' }, alive: true, eliminatedBy: null };
    expect(missing.seat).toBe(0);
  });

  it('a string role other than a Role is refused for revealedRole (CON-TYPE-03)', () => {
    // @ts-expect-error CON-TYPE-03: 'wizard' is not a Role.
    const wizard: PublicPlayer['revealedRole'] = 'wizard';
    expect(wizard).toBe('wizard');
  });

  it('PrivateState.challengeChoice is number | keep | null (CON-TYPE-03)', () => {
    expectTypeOf<PrivateState['challengeChoice']>().toEqualTypeOf<number | 'keep' | null>();
    const keep: PrivateState['challengeChoice'] = 'keep';
    expect(keep).toBe('keep');
  });

  it('PrivateState nullable fields are typed as documented (CON-TYPE-03)', () => {
    expectTypeOf<PrivateState['yourSeat']>().toEqualTypeOf<number | null>();
    expectTypeOf<PrivateState['role']>().toEqualTypeOf<Role | null>();
    expectTypeOf<PrivateState['sentText']>().toEqualTypeOf<string | null>();
    expectTypeOf<PrivateState['yourVote']>().toEqualTypeOf<number | null>();
    expectTypeOf<PrivateState['blackoutTarget']>().toEqualTypeOf<number | null>();
    expectTypeOf<PrivateState['blackoutMastermindSeat']>().toEqualTypeOf<number | null>();
    expectTypeOf<PrivateState['blackoutSignals']>().toEqualTypeOf<BlackoutSignal[]>();
  });
});

describe('CON-TYPE-07: gesture kinds', () => {
  it('Gesture.kind includes point, thumbs_up and thumbs_down (CON-TYPE-07)', () => {
    expectTypeOf<Gesture['kind']>().toEqualTypeOf<GestureKind>();
    expectTypeOf<GestureKind>().toEqualTypeOf<'point' | 'thumbs_up' | 'thumbs_down'>();
    const pointGesture: Gesture = { fromSeat: 2, kind: 'point', targetSeat: 3, at: 1000 };
    expect(pointGesture.kind).toBe('point');
  });

  it('the client gesture input accepts only thumbs_up and thumbs_down (CON-TYPE-07)', () => {
    expectTypeOf<ClientGestureKind>().toEqualTypeOf<'thumbs_up' | 'thumbs_down'>();
    expectTypeOf<ClientGesture['kind']>().toEqualTypeOf<ClientGestureKind>();
    const up: ClientGesture = { t: 'gesture', kind: 'thumbs_up' };
    const down: ClientGesture = { t: 'gesture', kind: 'thumbs_down', targetSeat: null };
    expect(up.kind).toBe('thumbs_up');
    expect(down.kind).toBe('thumbs_down');
  });

  it('a client gesture of kind point is refused at compile time (CON-TYPE-07)', () => {
    // @ts-expect-error CON-TYPE-07: 'point' is not a client gesture kind.
    const pointed: ClientMessage = { t: 'gesture', kind: 'point' };
    expect(pointed).toEqual({ t: 'gesture', kind: 'point' });
  });
});

describe('CON-PRIV-02: EMPTY_PRIVATE_STATE', () => {
  it('equals the documented empty private state (CON-PRIV-02)', () => {
    expect(EMPTY_PRIVATE_STATE).toEqual({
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
    });
  });

  it('is deeply frozen, including every array (CON-PRIV-02)', () => {
    expect(Object.isFrozen(EMPTY_PRIVATE_STATE)).toBe(true);
    expect(Object.isFrozen(EMPTY_PRIVATE_STATE.blackoutPartners)).toBe(true);
    expect(Object.isFrozen(EMPTY_PRIVATE_STATE.examinations)).toBe(true);
    expect(Object.isFrozen(EMPTY_PRIVATE_STATE.yourAccusations)).toBe(true);
    expect(Object.isFrozen(EMPTY_PRIVATE_STATE.blackoutSignals)).toBe(true);
  });

  it('writing to a frozen array fails, while a non-frozen array is writable (CON-PRIV-02)', () => {
    expect(() => {
      (EMPTY_PRIVATE_STATE.examinations as unknown[]).push({ seat: 0 });
    }).toThrow(TypeError);
    const writable: number[] = [];
    writable.push(1);
    expect(writable).toEqual([1]);
  });

  it('a spread copy is mutable and leaves the constant unchanged (CON-PRIV-02)', () => {
    const copy: PrivateState = { ...EMPTY_PRIVATE_STATE, yourSeat: 3, examinations: [] };
    expect(Object.isFrozen(copy)).toBe(false);
    copy.yourSeat = 4;
    copy.examinations.push({ seat: 1, team: 'hunter', blackout: 1 });
    expect(copy.yourSeat).toBe(4);
    expect(copy.examinations).toHaveLength(1);
    expect(EMPTY_PRIVATE_STATE.yourSeat).toBeNull();
    expect(EMPTY_PRIVATE_STATE.examinations).toEqual([]);
  });

  it('the constant is typed read-only: assignment is a compile error (CON-PRIV-02)', () => {
    const attemptChange = (): void => {
      // @ts-expect-error CON-PRIV-02: Readonly<PrivateState> rejects assignment.
      EMPTY_PRIVATE_STATE.yourSeat = 1;
    };
    expect(typeof attemptChange).toBe('function');
    expect(EMPTY_PRIVATE_STATE.yourSeat).toBeNull();
  });
});
