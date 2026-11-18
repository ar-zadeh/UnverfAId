import { describe, expect, it } from 'vitest';
import { parseClientMessage } from '../../src/server/validation.js';
import { ServerMessageSchema } from '../../src/shared/schemas.js';
import type { ServerMessage } from '../../src/shared/protocol.js';
import { findSentinels } from '../helpers/leak.js';
import {
  ALL_SEQUENCES,
  FRAMES,
  PEOPLE,
  SERVER_NOW,
  createAndFillLobby,
  reconnectAfterDrop,
  rebuildFromJson,
  stages,
  startAndSpeakingTurn,
  type Person,
  type Sequence,
  type SequenceStep,
} from '../helpers/sequences.js';
import { projectPrivateState, projectPublicState } from '../../src/server/projection.js';

type ServerStep = Extract<SequenceStep, { kind: 'server' }>;
type ClientStep = Extract<SequenceStep, { kind: 'client' }>;

function clientSteps(sequence: Sequence): ClientStep[] {
  return sequence.steps.filter((s): s is ClientStep => s.kind === 'client');
}

function serverSteps(sequence: Sequence): ServerStep[] {
  return sequence.steps.filter((s): s is ServerStep => s.kind === 'server');
}

/** Server messages in order, optionally only those that reach `to`. */
function messagesTo(sequence: Sequence, to?: Person): ServerMessage[] {
  return serverSteps(sequence)
    .filter((s) => to === undefined || s.to.includes(to))
    .map((s) => s.message);
}

/** A short label per step, for checking the order of a sequence. */
function label(step: SequenceStep): string {
  return step.kind === 'client'
    ? `client:${step.from}:${step.expectRouted.t}`
    : `server:${step.to.join(',')}:${step.message.t}`;
}

const ALL_ACCOUNT_IDS = Object.values(PEOPLE).map((p) => p.accountId);
const ALL_TOKENS = Object.values(PEOPLE).map((p) => p.reconnectToken);

/** Frames that the Validator must refuse, built from accepted frames by one change. */
function withExtraKey(raw: string): string {
  return JSON.stringify({ ...(JSON.parse(raw) as Record<string, unknown>), extra: 1 });
}

describe('CON-SEQ-01: the sequence steps are in the order of build/04 section 8', () => {
  it('CON-SEQ-01: create and fill a lobby runs create, welcome, lobby, join, welcome, lobbies, config, lobbies, start', () => {
    expect(createAndFillLobby.steps.map(label)).toStrictEqual([
      'client:A:create',
      'server:A:welcome',
      'server:A:lobby',
      'client:B:join',
      'server:B:welcome',
      'server:A:lobby',
      'server:B:lobby',
      'client:A:config',
      'server:A:lobby',
      'server:B:lobby',
      'client:A:start',
    ]);
  });

  it('CON-SEQ-01: start and a speaking turn runs intro, narration, notices, speaking turn, sends, reviewing, reveal, challenge call', () => {
    expect(startAndSpeakingTurn.steps.map(label)).toStrictEqual([
      'server:A:state',
      'server:B:state',
      'server:P2:state',
      'server:A,B,P2:narration',
      'server:A:notice',
      'server:B:notice',
      'server:P2:notice',
      'server:A:state',
      'server:B:state',
      'server:P2:state',
      'client:P2:say',
      'server:P2:notice',
      'server:P2:state',
      'client:P2:say',
      'server:P2:notice',
      'server:P2:state',
      'server:A:state',
      'server:B:state',
      'server:P2:state',
      'server:A,B,P2:reveal',
      'server:A:state',
      'server:B:state',
      'server:P2:state',
    ]);
  });

  it('CON-SEQ-01: reconnect after a drop runs join, welcome, lobby, state, all to B', () => {
    expect(reconnectAfterDrop.steps.map(label)).toStrictEqual([
      'client:B:join',
      'server:B:welcome',
      'server:B:lobby',
      'server:B:state',
    ]);
  });

  it('CON-SEQ-01: the start sequence sends intro and challenge states that match the stage each one names', () => {
    const states = messagesTo(startAndSpeakingTurn, 'P2').filter((m) => m.t === 'state');
    const phases = states.map((m) => (m.t === 'state' ? m.pub.phase : null));
    expect(phases).toStrictEqual(['intro', 'day_discussion', 'day_discussion', 'day_discussion', 'day_discussion', 'day_discussion']);
  });

  it('CON-SEQ-01: contrast, a sequence with the step order changed no longer matches the list above', () => {
    const swapped = [...createAndFillLobby.steps];
    const first = swapped[0] as SequenceStep;
    swapped[0] = swapped[1] as SequenceStep;
    swapped[1] = first;
    expect(swapped.map(label)[0]).toBe('server:A:welcome');
    expect(createAndFillLobby.steps.map(label)[0]).toBe('client:A:create');
  });
});

describe('CON-SEQ-01: create and fill a lobby, the lobby content per recipient', () => {
  it('CON-SEQ-01: the lobby for A has youAreHost true and the lobby for B has youAreHost false', () => {
    const lobbies = serverSteps(createAndFillLobby).filter((s) => s.message.t === 'lobby');
    const a = lobbies.filter((s) => s.to.includes('A'));
    const b = lobbies.filter((s) => s.to.includes('B'));
    expect(a.every((s) => s.message.t === 'lobby' && s.message.youAreHost === true)).toBe(true);
    expect(b.every((s) => s.message.t === 'lobby' && s.message.youAreHost === false)).toBe(true);
    expect(a.length).toBe(3);
    expect(b.length).toBe(2);
  });

  it('CON-SEQ-01: players are listed in join order, A then B, with their names', () => {
    const lobbyTwoForA = serverSteps(createAndFillLobby)
      .map((s) => s.message)
      .filter((m): m is Extract<ServerMessage, { t: 'lobby' }> => m.t === 'lobby')[1];
    expect(lobbyTwoForA?.players.map((p) => p.name)).toStrictEqual(['Mira', 'Bex']);
    expect(lobbyTwoForA?.players.map((p) => p.id)).toStrictEqual([PEOPLE.A.humanId, PEOPLE.B.humanId]);
    expect(lobbyTwoForA?.players.map((p) => p.isHost)).toStrictEqual([true, false]);
  });

  it('CON-SEQ-01: after config aiCount 3 the lobby for both A and B has config.aiCount 3', () => {
    const configured = serverSteps(createAndFillLobby).slice(-2).map((s) => s.message);
    expect(configured.map((m) => (m.t === 'lobby' ? m.config.aiCount : null))).toStrictEqual([3, 3]);
  });

  it('CON-SEQ-01: contrast, the lobby before the config change still has the default aiCount', () => {
    const before = serverSteps(createAndFillLobby)
      .map((s) => s.message)
      .filter((m): m is Extract<ServerMessage, { t: 'lobby' }> => m.t === 'lobby')[1];
    expect(before?.config.aiCount).toBe(1);
    expect(before?.config.aiCount).not.toBe(3);
  });

  it('CON-SEQ-01, CON-SEQ-02: no lobby message carries an account ID or a reconnect token', () => {
    for (const message of messagesTo(createAndFillLobby).filter((m) => m.t === 'lobby')) {
      expect(findSentinels(message, [...ALL_ACCOUNT_IDS, ...ALL_TOKENS])).toStrictEqual([]);
    }
  });

  it('CON-SEQ-01: contrast, the welcome for A does carry A own reconnect token, so the leak check finds it', () => {
    const welcome = messagesTo(createAndFillLobby, 'A').find((m) => m.t === 'welcome');
    expect(welcome).toBeDefined();
    expect(findSentinels(welcome, [...ALL_ACCOUNT_IDS, ...ALL_TOKENS])).toStrictEqual(['tok_test001']);
  });
});

describe('CON-SEQ-01: start and a speaking turn, the content per recipient', () => {
  it('CON-SEQ-01: the intro notice for each human carries that human codename and the AI-in-disguise wording', () => {
    const notices = serverSteps(startAndSpeakingTurn).filter(
      (s) => s.message.t === 'notice' && s.message.text.startsWith('You are '),
    );
    expect(notices.map((s) => (s.message.t === 'notice' ? s.message.level : null))).toStrictEqual(['info', 'info', 'info']);
    expect(notices[0]?.message).toStrictEqual({
      t: 'notice',
      text: 'You are Ash, a Human. Every human is on your side. One AI at this table is pretending to be human.',
      level: 'info',
    });
  });

  it('CON-SEQ-01: the intro narration is info kind and names four players', () => {
    const narration = serverSteps(startAndSpeakingTurn).find((s) => s.message.t === 'narration');
    expect(narration?.to).toStrictEqual(['A', 'B', 'P2']);
    expect(narration?.message).toStrictEqual({
      t: 'narration',
      text: 'Welcome to the table. 4 players sit down, and every one of them swears they are human. One of them is lying: an AI in disguise. Find the AI before they equal or outnumber the humans.',
      kind: 'info',
    });
  });

  it('CON-SEQ-01: the speaking state names seat 2 as speaker with turnEndsAt 30 s after the fixture clock', () => {
    const speakingStates = messagesTo(startAndSpeakingTurn, 'A').filter((m) => m.t === 'state');
    const speakingPub = speakingStates[1];
    expect(speakingPub?.t === 'state' && speakingPub.pub.phase).toBe('day_discussion');
    expect(speakingPub?.t === 'state' && speakingPub.pub.currentSpeakerSeat).toBe(2);
    expect(speakingPub?.t === 'state' && speakingPub.pub.turnEndsAt).toBe(1_700_000_030_000);
  });

  it('CON-SEQ-01: after the first say, P2 sees submitted true and the sent text; A does not', () => {
    const sentP2 = messagesTo(startAndSpeakingTurn, 'P2').filter((m) => m.t === 'state');
    const afterFirstSay = sentP2[2];
    expect(afterFirstSay?.t === 'state' && afterFirstSay.priv.submitted).toBe(true);
    expect(afterFirstSay?.t === 'state' && afterFirstSay.priv.sentText).toBe('I saw nothing strange tonight');
    const beforeSay = messagesTo(startAndSpeakingTurn, 'A').filter((m) => m.t === 'state')[1];
    expect(beforeSay?.t === 'state' && beforeSay.priv.submitted).toBe(false);
    expect(beforeSay?.t === 'state' && beforeSay.priv.sentText).toBeNull();
  });

  it('CON-SEQ-01: the send notices use the build/03 section 18 wording, the first send and the later send', () => {
    const notices = serverSteps(startAndSpeakingTurn).filter((s) => s.message.t === 'notice' && s.to[0] === 'P2');
    expect(notices.map((s) => (s.message.t === 'notice' ? s.message.text : null))).toStrictEqual([
      'You are Cedar, a Human. Every human is on your side. One AI at this table is pretending to be human.',
      'Sent. The table sees it when your turn ends, and you can still edit it until then.',
      'Updated. The table sees this version when your turn ends.',
    ]);
  });

  it('CON-SEQ-01: the reveal names seat 2, the latest text, pointAt null, not blocked and not passed', () => {
    const reveal = messagesTo(startAndSpeakingTurn).find((m) => m.t === 'reveal');
    expect(reveal).toStrictEqual({
      t: 'reveal',
      reveal: {
        seat: 2,
        text: 'Maybe the lights were the lie',
        blocked: false,
        passed: false,
        pointAt: null,
        at: 1_700_000_030_000,
      },
    });
  });

  it('CON-SEQ-01: the last state for every human shows the challenge call stage against seat 2', () => {
    for (const person of ['A', 'B', 'P2'] as const) {
      const last = messagesTo(startAndSpeakingTurn, person).filter((m) => m.t === 'state').at(-1);
      expect(last?.t === 'state' && last.pub.challenge?.stage).toBe('call');
      expect(last?.t === 'state' && last.pub.challenge?.holderSeat).toBe(2);
      expect(last?.t === 'state' && last.pub.challenge?.hands).toStrictEqual([]);
    }
  });

  it('CON-SEQ-01: the reviewing states say reviewing true and keep the speaker\'s own sent text (G sentText)', () => {
    const reviewing = messagesTo(startAndSpeakingTurn, 'P2').filter((m) => m.t === 'state').at(-2);
    expect(reviewing?.t === 'state' && reviewing.pub.reviewing).toBe(true);
    expect(reviewing?.t === 'state' && reviewing.priv.sentText).toBe('Maybe the lights were the lie');
  });
});

describe('CON-SEQ-03: the reconnecting recipient', () => {
  it('CON-SEQ-03: the join frame carries the playerId and reconnectToken of the first welcome of B in the fixtures', () => {
    const firstWelcomeB = messagesTo(createAndFillLobby, 'B').find((m) => m.t === 'welcome');
    expect(firstWelcomeB).toStrictEqual({
      t: 'welcome',
      playerId: '7a2d3c8f-4e5b-4c9f-8b6a-2d3e4f5a6b72',
      roomCode: 'QMTR',
      reconnectToken: 'tok_test002',
    });
    const client = clientSteps(reconnectAfterDrop)[0];
    expect(client?.expectRouted).toStrictEqual({
      t: 'join',
      roomCode: 'QMTR',
      name: 'Bex',
      playerId: firstWelcomeB?.t === 'welcome' ? firstWelcomeB.playerId : 'unset',
      reconnectToken: firstWelcomeB?.t === 'welcome' ? firstWelcomeB.reconnectToken : 'unset',
    });
    expect(JSON.parse(FRAMES.reconnectB)).toStrictEqual({
      t: 'join',
      roomCode: 'QMTR',
      name: 'Bex',
      playerId: firstWelcomeB?.t === 'welcome' ? firstWelcomeB.playerId : 'unset',
      reconnectToken: firstWelcomeB?.t === 'welcome' ? firstWelcomeB.reconnectToken : 'unset',
    });
  });

  it('CON-SEQ-03: the reconnect state equals the state B received through the incremental history at the same moment', () => {
    const continuous = messagesTo(startAndSpeakingTurn, 'B').filter((m) => m.t === 'state').at(-1);
    const reconnect = messagesTo(reconnectAfterDrop, 'B').find((m) => m.t === 'state');
    expect(reconnect).toStrictEqual(continuous);
  });

  it('CON-SEQ-03, CON-SNAP-03: the reconnect state is built from a JSON copy of the snapshot alone', () => {
    const fromCopy = {
      t: 'state' as const,
      pub: projectPublicState(rebuildFromJson(stages.challengeCall), SERVER_NOW),
      priv: projectPrivateState(rebuildFromJson(stages.challengeCall), PEOPLE.B.humanId),
    };
    const reconnect = messagesTo(reconnectAfterDrop, 'B').find((m) => m.t === 'state');
    expect(reconnect).toStrictEqual(fromCopy);
    expect(ServerMessageSchema.safeParse(reconnect).success).toBe(true);
  });

  it('CON-SEQ-03: contrast, the state for P2 at the same moment differs from B state (the recipient seat differs)', () => {
    const reconnect = messagesTo(reconnectAfterDrop, 'B').find((m) => m.t === 'state');
    const forP2 = messagesTo(startAndSpeakingTurn, 'P2').filter((m) => m.t === 'state').at(-1);
    expect(forP2).not.toStrictEqual(reconnect);
    expect(reconnect?.t === 'state' && reconnect.priv.yourSeat).toBe(1);
    expect(forP2?.t === 'state' && forP2.priv.yourSeat).toBe(2);
  });

  it('CON-SEQ-03: the reconnect lobby lists the three members with B not host and the phase of the game', () => {
    const lobby = messagesTo(reconnectAfterDrop, 'B').find((m) => m.t === 'lobby');
    expect(lobby?.t === 'lobby' && lobby.youAreHost).toBe(false);
    expect(lobby?.t === 'lobby' && lobby.phase).toBe('day_discussion');
    expect(lobby?.t === 'lobby' && lobby.players.map((p) => p.name)).toStrictEqual(['Mira', 'Bex', 'Oru']);
    expect(findSentinels(lobby, [...ALL_ACCOUNT_IDS, ...ALL_TOKENS])).toStrictEqual([]);
  });
});

describe('CON-SEQ-02: every client frame passes the Validator and routes to the literal message', () => {
  for (const sequence of ALL_SEQUENCES) {
    it(`CON-SEQ-02: ${sequence.name}: every client frame returns ok and the routed message equals the literal`, () => {
      const frames = clientSteps(sequence);
      expect(frames.length).toBeGreaterThan(0);
      for (const step of frames) {
        const parsed = parseClientMessage(step.raw);
        expect(parsed.ok).toBe(true);
        if (parsed.ok) {
          expect(parsed.message).toStrictEqual(step.expectRouted);
        }
      }
    });
  }

  it('CON-SEQ-02: contrast, a frame with an extra key is refused with Invalid message.', () => {
    for (const step of ALL_SEQUENCES.flatMap(clientSteps)) {
      const parsed = parseClientMessage(withExtraKey(step.raw));
      expect(parsed).toStrictEqual({ ok: false, error: { t: 'error', message: 'Invalid message.' } });
    }
  });

  it('CON-SEQ-02: contrast, a config frame with aiCount as a string is refused, while aiCount 3 is accepted', () => {
    expect(parseClientMessage(FRAMES.config).ok).toBe(true);
    const wrong = parseClientMessage('{"t":"config","config":{"aiCount":"3"}}');
    expect(wrong).toStrictEqual({ ok: false, error: { t: 'error', message: 'Invalid message.' } });
  });

  it('CON-SEQ-02: contrast, a say frame with a numeric text is refused, while the string text is accepted', () => {
    expect(parseClientMessage(FRAMES.say1).ok).toBe(true);
    expect(parseClientMessage('{"t":"say","text":5}')).toStrictEqual({
      ok: false,
      error: { t: 'error', message: 'Invalid message.' },
    });
  });

  it('CON-SEQ-02: contrast, the reconnect join with a playerId that is not a UUID is refused', () => {
    const bad = FRAMES.reconnectB.replace('7a2d3c8f-4e5b-4c9f-8b6a-2d3e4f5a6b72', 'not-a-uuid');
    expect(parseClientMessage(bad)).toStrictEqual({ ok: false, error: { t: 'error', message: 'Invalid message.' } });
  });
});

describe('CON-SEQ-02: every server message passes its strict schema', () => {
  for (const sequence of ALL_SEQUENCES) {
    it(`CON-SEQ-02: ${sequence.name}: every server message passes ServerMessageSchema`, () => {
      const messages = messagesTo(sequence);
      expect(messages.length).toBeGreaterThan(0);
      for (const message of messages) {
        expect(ServerMessageSchema.safeParse(message).success).toBe(true);
      }
    });
  }

  it('CON-SEQ-02: contrast, a lobby player with an accountId fails the schema', () => {
    const lobby = messagesTo(createAndFillLobby).find((m) => m.t === 'lobby');
    expect(lobby?.t).toBe('lobby');
    if (lobby?.t !== 'lobby') {
      return;
    }
    const leaked: unknown = {
      ...lobby,
      players: lobby.players.map((p, i) => (i === 0 ? { ...p, accountId: PEOPLE.A.accountId } : p)),
    };
    expect(ServerMessageSchema.safeParse(lobby).success).toBe(true);
    expect(ServerMessageSchema.safeParse(leaked).success).toBe(false);
  });

  it('CON-SEQ-02: contrast, a reveal with pointAt 3 fails the schema, while the fixture reveal passes', () => {
    const reveal = messagesTo(startAndSpeakingTurn).find((m) => m.t === 'reveal');
    expect(reveal?.t).toBe('reveal');
    if (reveal?.t !== 'reveal') {
      return;
    }
    const mutated: unknown = { t: 'reveal', reveal: { ...reveal.reveal, pointAt: 3 } };
    expect(ServerMessageSchema.safeParse(reveal).success).toBe(true);
    expect(ServerMessageSchema.safeParse(mutated).success).toBe(false);
  });

  it('CON-SEQ-02: contrast, a state message with an extra key fails the schema', () => {
    const state = messagesTo(reconnectAfterDrop).find((m) => m.t === 'state');
    expect(state?.t).toBe('state');
    if (state?.t !== 'state') {
      return;
    }
    const mutated: unknown = { ...state, extra: true };
    expect(ServerMessageSchema.safeParse(state).success).toBe(true);
    expect(ServerMessageSchema.safeParse(mutated).success).toBe(false);
  });
});
