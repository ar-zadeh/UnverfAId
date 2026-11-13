// Recording host tests (02-rules-engine, ENG-SVC-05, ENG-TEST-01).
// Each accepted case has a contrasting case in the same test or next to it.

import { describe, expect, it } from 'vitest';
import { projectPrivateState, projectPublicState } from '../../src/server/projection.js';
import type { ServerMessage } from '../../src/shared/protocol.js';
import { createRecordingHost } from '../helpers/recording-host.js';
import { buildTable } from '../helpers/snapshots.js';

const WELCOME_A: ServerMessage = {
  t: 'welcome',
  playerId: '6f1c2b9e-3d4a-4b8e-9a7f-1c2d3e4f5a61',
  roomCode: 'QMTR',
  reconnectToken: 'tok_test001',
};

const NARRATION: ServerMessage = { t: 'narration', text: 'Lights out.', kind: 'death' };

describe('ENG-SVC-05 member order and connection', () => {
  it('ENG-SVC-05: members() lists every member, seated or not, in join order', () => {
    const host = createRecordingHost({ members: ['A', 'B', 'C'] });
    host.addMember('D');
    expect(host.members()).toEqual(['A', 'B', 'C', 'D']);
  });

  it('ENG-SVC-05: a member added twice is refused; a new id is accepted', () => {
    const host = createRecordingHost({ members: ['A', 'B'] });
    expect(() => host.addMember('B')).toThrow(RangeError);
    expect(() => host.addMember('B')).toThrow('duplicate member B');
    host.addMember('C');
    expect(host.members()).toEqual(['A', 'B', 'C']);
  });

  it('ENG-SVC-05: the constructor refuses duplicate members and connected ids that are not members', () => {
    expect(() => createRecordingHost({ members: ['A', 'A'] })).toThrow('duplicate member A');
    expect(() => createRecordingHost({ members: ['A'], connected: ['Z'] })).toThrow(
      'connected id Z is not a member',
    );
    expect(() => createRecordingHost({ members: ['A'], connected: ['A'] })).not.toThrow();
  });

  it('ENG-SVC-05: isConnected follows the connected option; unlisted members start disconnected', () => {
    const host = createRecordingHost({ members: ['A', 'B', 'C'], connected: ['A', 'C'] });
    expect(host.isConnected('A')).toBe(true);
    expect(host.isConnected('B')).toBe(false);
    expect(host.isConnected('C')).toBe(true);
  });

  it('ENG-SVC-05: with no connected option every member is connected; an unknown id is refused', () => {
    const host = createRecordingHost({ members: ['A', 'B'] });
    expect(host.isConnected('A')).toBe(true);
    expect(host.isConnected('B')).toBe(true);
    expect(() => host.isConnected('Z')).toThrow(RangeError);
  });

  it('ENG-SVC-05: inbox keeps each member\'s messages in send order and never mixes members', () => {
    const host = createRecordingHost({ members: ['A', 'B', 'C'] });
    host.send('A', { t: 'notice', text: 'one', level: 'info' });
    host.send('B', { t: 'notice', text: 'two', level: 'info' });
    host.send('A', { t: 'notice', text: 'three', level: 'info' });
    expect(host.inbox('A').map((m) => (m.t === 'notice' ? m.text : m.t))).toEqual(['one', 'three']);
    expect(host.inbox('B').map((m) => (m.t === 'notice' ? m.text : m.t))).toEqual(['two']);
    expect(host.inbox('C')).toEqual([]);
  });

  it('ENG-SVC-05: sending to an unknown member throws and records nothing', () => {
    const host = createRecordingHost({ members: ['A'] });
    expect(() => host.send('Z', NARRATION)).toThrow('unknown member Z');
    expect(host.publicLog).toEqual([]);
    expect(host.inbox('A')).toEqual([]);
  });

  it('ENG-SVC-05: a disconnected member receives nothing and the message is kept in dropped', () => {
    const host = createRecordingHost({ members: ['A', 'B'] });
    host.setConnected('B', false);
    host.send('B', NARRATION);
    expect(host.inbox('B')).toEqual([]);
    expect(host.publicLog).toEqual([]);
    expect(host.dropped).toEqual([{ memberId: 'B', message: NARRATION }]);
    host.send('A', NARRATION);
    expect(host.inbox('A')).toEqual([NARRATION]);
    expect(host.dropped).toHaveLength(1);
  });

  it('ENG-SVC-05: a member reconnected by setConnected receives later messages again', () => {
    const host = createRecordingHost({ members: ['A'], connected: [] });
    host.send('A', NARRATION);
    expect(host.inbox('A')).toEqual([]);
    host.setConnected('A', true);
    expect(host.isConnected('A')).toBe(true);
    host.send('A', NARRATION);
    expect(host.inbox('A')).toEqual([NARRATION]);
    expect(host.dropped).toHaveLength(1);
  });

  it('ENG-SVC-05: a throwing send models a dead socket, stores nothing, and other members still receive', () => {
    const host = createRecordingHost({ members: ['A', 'B'], throwOn: ['B'] });
    expect(() => host.send('B', NARRATION)).toThrow('socket closed for B');
    expect(host.inbox('B')).toEqual([]);
    expect(host.publicLog).toEqual([]);
    expect(() => host.send('A', NARRATION)).not.toThrow();
    expect(host.inbox('A')).toEqual([NARRATION]);
  });
});

describe('ENG-TEST-01 filtering and the public log', () => {
  it('ENG-TEST-01: messagesTo(id, t) returns only that type, in send order; no type gives everything', () => {
    const host = createRecordingHost({ members: ['A'] });
    host.send('A', { t: 'notice', text: 'first', level: 'info' });
    host.send('A', NARRATION);
    host.send('A', { t: 'notice', text: 'second', level: 'warn' });
    expect(host.messagesTo('A', 'notice')).toEqual([
      { t: 'notice', text: 'first', level: 'info' },
      { t: 'notice', text: 'second', level: 'warn' },
    ]);
    expect(host.messagesTo('A', 'narration')).toEqual([NARRATION]);
    expect(host.messagesTo('A')).toHaveLength(3);
  });

  it('ENG-TEST-01: messagesTo for a type nobody sent returns an empty list, not a failure', () => {
    const host = createRecordingHost({ members: ['A'] });
    host.send('A', NARRATION);
    expect(host.messagesTo('A', 'reveal')).toEqual([]);
  });

  it('ENG-TEST-01: a broadcast narration is logged once per member with identical content', () => {
    const host = createRecordingHost({ members: ['A', 'B', 'C'] });
    for (const id of ['A', 'B', 'C']) host.send(id, NARRATION);
    expect(host.publicLog.map((e) => e.memberId)).toEqual(['A', 'B', 'C']);
    expect(host.publicLog.every((e) => JSON.stringify(e.message) === JSON.stringify(NARRATION))).toBe(
      true,
    );
  });

  it('ENG-TEST-01: private notices and errors stay out of publicLog; a public narration is logged', () => {
    const host = createRecordingHost({ members: ['A', 'B'] });
    host.send('A', { t: 'notice', text: 'You are Ash, a Human.', level: 'info' });
    host.send('B', { t: 'error', message: 'Refused' });
    expect(host.publicLog).toEqual([]);
    host.send('A', NARRATION);
    expect(host.publicLog).toEqual([{ memberId: 'A', message: NARRATION }]);
  });

  it('ENG-TEST-01: a state push is logged with its public half only, while the member inbox keeps priv', () => {
    const snapshot = buildTable({
      mode: 'ai',
      humans: 3,
      ais: 1,
      phase: 'day_discussion',
      seed: 5,
      layout: ['hunter', 'hunter', 'hunter', 'infiltrator'],
      enableGuardian: false,
      enableExaminer: false,
      icebreaker: false,
      challenges: false,
    });
    const humanA = snapshot.seats[0]?.humanId;
    if (!humanA) throw new Error('fixture seat 0 must be human');
    const pub = projectPublicState(snapshot, 1_000);
    const priv = projectPrivateState(snapshot, humanA);

    const host = createRecordingHost({ members: ['A', 'B'] });
    host.send('A', { t: 'state', pub, priv });
    host.send('B', { t: 'state', pub, priv: projectPrivateState(snapshot, 'nobody') });

    expect(host.publicLog).toHaveLength(2);
    expect(host.publicLog.every((e) => !('priv' in e.message))).toBe(true);
    expect(host.publicLog[0]?.message).toEqual({ t: 'state', pub });
    expect(host.messagesTo('A', 'state')[0]?.priv).toEqual(priv);
    // Contrast: the same state held in A's inbox keeps priv, which the public log does not.
    expect(host.messagesTo('A', 'state')[0]).toHaveProperty('priv');
  });
});

describe('ENG-SVC-05 strict schema check', () => {
  it('ENG-SVC-05: a valid message is delivered with no schema error', () => {
    const host = createRecordingHost({ members: ['A'] });
    host.send('A', WELCOME_A);
    expect(host.schemaErrors).toEqual([]);
    expect(() => host.assertNoSchemaErrors()).not.toThrow();
    expect(host.inbox('A')).toEqual([WELCOME_A]);
  });

  it('ENG-SVC-05: a narration with a kind outside the list is reported with its path and still stored', () => {
    const host = createRecordingHost({ members: ['A', 'B'] });
    const bad = { t: 'narration', text: 'Lights out.', kind: 'rumour' } as unknown as ServerMessage;
    host.send('A', bad);
    expect(host.schemaErrors).toHaveLength(1);
    expect(host.schemaErrors[0]?.memberId).toBe('A');
    expect(host.schemaErrors[0]?.message).toBe(bad);
    expect(host.schemaErrors[0]?.issue).toMatch(/^kind: /);
    expect(host.inbox('A')).toEqual([bad]);
    // Contrast: a valid message to B in the same host adds no error.
    host.send('B', NARRATION);
    expect(host.schemaErrors).toHaveLength(1);
  });

  it('ENG-SVC-05: an empty notice text fails the schema and is reported', () => {
    const host = createRecordingHost({ members: ['A'] });
    host.send('A', { t: 'notice', text: '', level: 'info' });
    expect(host.schemaErrors).toHaveLength(1);
    expect(host.schemaErrors[0]?.issue).toMatch(/^text: /);
    // Contrast: the same notice with text is accepted.
    host.send('A', { t: 'notice', text: 'Sent.', level: 'info' });
    expect(host.schemaErrors).toHaveLength(1);
  });

  it('ENG-SVC-05: an unknown key fails the strict object and is reported; without it the same message passes', () => {
    const host = createRecordingHost({ members: ['A'] });
    host.send('A', { t: 'error', message: 'Room is full', code: 4 } as unknown as ServerMessage);
    expect(host.schemaErrors).toHaveLength(1);
    expect(host.schemaErrors[0]?.issue).toContain('Unrecognized key');
    expect(host.schemaErrors[0]?.issue).toContain('code');
    host.send('A', { t: 'error', message: 'Room is full' });
    expect(host.schemaErrors).toHaveLength(1);
  });

  it('ENG-SVC-05: assertNoSchemaErrors throws and names the member when a message was reported', () => {
    const host = createRecordingHost({ members: ['A'] });
    host.send('A', { t: 'error', message: '' });
    expect(() => host.assertNoSchemaErrors()).toThrow(Error);
    expect(() => host.assertNoSchemaErrors()).toThrow(/^schema-invalid messages sent:\nA: message: /);
    // Contrast: a host with only valid traffic does not throw.
    const clean = createRecordingHost({ members: ['A'] });
    clean.send('A', { t: 'error', message: 'Room is full' });
    expect(() => clean.assertNoSchemaErrors()).not.toThrow();
  });

  it('ENG-SVC-05: a schema-invalid message sent to a disconnected member is still reported', () => {
    const host = createRecordingHost({ members: ['A'], connected: [] });
    host.send('A', { t: 'error', message: '' });
    expect(host.schemaErrors).toHaveLength(1);
    expect(host.dropped).toHaveLength(1);
  });
});
