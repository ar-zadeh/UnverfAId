// Recording host for engine tests (02-rules-engine, ENG-SVC-05, ENG-TEST-01, ENG-MOD-06).
// Test-only: this file lives in tests/helpers/ and nothing under src/ imports it.
// It uses no Date.now, setTimeout, setInterval, or Math.random.
//
// A GameHost double. It records what a Game sends so tests can check per-member and public
// traffic. Every message passed to send() is checked against ServerMessageSchema (strict) first.
//
// API (names chosen for this fixture; the GameHost interface is src/server/services.ts):
//   createRecordingHost({ members, connected?, throwOn? }) -> RecordingHost
//     members:   member ids in join order, seated or not. No duplicates.
//     connected: ids that are connected at start. Default: every member. Must be members.
//     throwOn:   ids whose send() throws an Error, modelling a dead socket. The message is not
//                stored in the inbox and not logged in publicLog.
//   host.members()                 ids in join order (GameHost).
//   host.isConnected(id)           connection state (GameHost).
//   host.send(id, message)         GameHost.send. Records the message (see Delivery below).
//   host.inbox(id)                 every message delivered to id, in send order.
//   host.messagesTo(id)            same as inbox(id).
//   host.messagesTo(id, t)         only messages whose `t` equals t, in send order. Typed by t.
//   host.publicLog                 public traffic, see Public log below.
//   host.schemaErrors              one entry per message that failed ServerMessageSchema.
//   host.dropped                   messages sent to a disconnected member, not delivered.
//   host.setConnected(id, boolean) connection toggle. Unknown id throws RangeError.
//   host.addMember(id, connected?) appends a member in join order. Duplicate id throws RangeError.
//   host.assertNoSchemaErrors()    throws Error listing every schemaErrors entry, else returns.
//
// Delivery. send(id, m) runs in this order:
//   1. Unknown id: throws RangeError. Nothing is recorded.
//   2. m is checked against ServerMessageSchema. A failure is appended to schemaErrors with the
//      member id, the message, and the Zod issues as text. The message is still delivered.
//   3. id is in throwOn: throws Error('socket closed'). Nothing is stored.
//   4. id is disconnected: m goes to dropped. The inbox and publicLog are unchanged.
//   5. Otherwise m goes to the inbox of id. If it is a public message it also goes to publicLog.
//
// Public log. A broadcast reaches each member as its own send() call, so the log keeps one entry
// per delivery: { memberId, message }. A public message is one of the types in PUBLIC_TYPES
// (lobby, narration, reveal, gesture, accusations, votes, game_over). A state push is public only
// through its `pub` part, so the log keeps { t: 'state', pub } and drops `priv`.

import { ServerMessageSchema } from '../../src/shared/schemas.js';
import type { PublicState, ServerMessage } from '../../src/shared/protocol.js';
import type { GameHost } from '../../src/server/services.js';

/** Message types every member receives identically (build/04 section 3). */
export const PUBLIC_TYPES = [
  'lobby',
  'narration',
  'reveal',
  'gesture',
  'accusations',
  'votes',
  'game_over',
] as const;

type PublicType = (typeof PUBLIC_TYPES)[number];

/** A public message as stored in publicLog. A state push keeps only its public half. */
export type PublicMessage =
  | Extract<ServerMessage, { t: PublicType }>
  | { t: 'state'; pub: PublicState };

/** One public delivery: which member got it, and the message. */
export interface PublicEntry {
  readonly memberId: string;
  readonly message: PublicMessage;
}

/** A message that failed ServerMessageSchema. `message` is the value as sent, not typed. */
export interface SchemaError {
  readonly memberId: string;
  readonly message: unknown;
  /** Zod issues as text, "path: message", joined with "; " (message alone when the path is empty). */
  readonly issue: string;
}

/** A message sent to a disconnected member and not delivered. */
export interface DroppedMessage {
  readonly memberId: string;
  readonly message: ServerMessage;
}

/** The recording host: a GameHost plus the inspection and toggle methods. */
export interface RecordingHost extends GameHost {
  readonly publicLog: readonly PublicEntry[];
  readonly schemaErrors: readonly SchemaError[];
  readonly dropped: readonly DroppedMessage[];
  inbox(memberId: string): readonly ServerMessage[];
  messagesTo(memberId: string): readonly ServerMessage[];
  messagesTo<T extends ServerMessage['t']>(
    memberId: string,
    t: T,
  ): readonly Extract<ServerMessage, { t: T }>[];
  setConnected(memberId: string, connected: boolean): void;
  addMember(memberId: string, connected?: boolean): void;
  assertNoSchemaErrors(): void;
}

export interface RecordingHostOptions {
  members: readonly string[];
  connected?: readonly string[];
  throwOn?: readonly string[];
}

const PUBLIC_TYPE_SET: ReadonlySet<string> = new Set<string>(PUBLIC_TYPES);

/** Creates a recording host. Throws RangeError for duplicate members or unknown ids in the options. */
export function createRecordingHost(options: RecordingHostOptions): RecordingHost {
  const order: string[] = [];
  const connected = new Set<string>();
  const inboxes = new Map<string, ServerMessage[]>();
  const throwing = new Set<string>(options.throwOn ?? []);
  const publicLog: PublicEntry[] = [];
  const schemaErrors: SchemaError[] = [];
  const dropped: DroppedMessage[] = [];

  const register = (memberId: string, isConnected: boolean): void => {
    if (inboxes.has(memberId)) {
      throw new RangeError(`duplicate member ${memberId}`);
    }
    order.push(memberId);
    inboxes.set(memberId, []);
    if (isConnected) connected.add(memberId);
  };

  for (const memberId of options.members) {
    register(memberId, true);
  }
  if (options.connected !== undefined) {
    for (const memberId of options.members) {
      connected.delete(memberId);
    }
    for (const memberId of options.connected) {
      if (!inboxes.has(memberId)) {
        throw new RangeError(`connected id ${memberId} is not a member`);
      }
      connected.add(memberId);
    }
  }
  for (const memberId of throwing) {
    if (!inboxes.has(memberId)) {
      throw new RangeError(`throwOn id ${memberId} is not a member`);
    }
  }

  const requireMember = (memberId: string): ServerMessage[] => {
    const inbox = inboxes.get(memberId);
    if (inbox === undefined) {
      throw new RangeError(`unknown member ${memberId}`);
    }
    return inbox;
  };

  const publicPart = (message: ServerMessage): PublicMessage | null => {
    if (message.t === 'state') return { t: 'state', pub: message.pub };
    if (PUBLIC_TYPE_SET.has(message.t)) return message as PublicMessage;
    return null;
  };

  const send = (memberId: string, message: ServerMessage): void => {
    const inbox = requireMember(memberId);
    const parsed = ServerMessageSchema.safeParse(message);
    if (!parsed.success) {
      const issue = parsed.error.issues
        .map((i) => (i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message))
        .join('; ');
      schemaErrors.push({ memberId, message, issue });
    }
    if (throwing.has(memberId)) {
      throw new Error(`socket closed for ${memberId}`);
    }
    if (!connected.has(memberId)) {
      dropped.push({ memberId, message });
      return;
    }
    inbox.push(message);
    const pub = publicPart(message);
    if (pub !== null) {
      publicLog.push({ memberId, message: pub });
    }
  };

  function messagesTo(memberId: string): readonly ServerMessage[];
  function messagesTo<T extends ServerMessage['t']>(
    memberId: string,
    t: T,
  ): readonly Extract<ServerMessage, { t: T }>[];
  function messagesTo(memberId: string, t?: ServerMessage['t']): readonly ServerMessage[] {
    const inbox = requireMember(memberId);
    return t === undefined ? [...inbox] : inbox.filter((m) => m.t === t);
  }

  return {
    members: () => [...order],
    isConnected: (memberId: string): boolean => {
      requireMember(memberId);
      return connected.has(memberId);
    },
    send,
    inbox: (memberId: string): readonly ServerMessage[] => [...requireMember(memberId)],
    messagesTo,
    get publicLog(): readonly PublicEntry[] {
      return [...publicLog];
    },
    get schemaErrors(): readonly SchemaError[] {
      return [...schemaErrors];
    },
    get dropped(): readonly DroppedMessage[] {
      return [...dropped];
    },
    setConnected(memberId: string, isConnected: boolean): void {
      requireMember(memberId);
      if (isConnected) {
        connected.add(memberId);
      } else {
        connected.delete(memberId);
      }
    },
    addMember(memberId: string, isConnected = true): void {
      register(memberId, isConnected);
    },
    assertNoSchemaErrors(): void {
      if (schemaErrors.length > 0) {
        const lines = schemaErrors.map((e) => `${e.memberId}: ${e.issue}`);
        throw new Error(`schema-invalid messages sent:\n${lines.join('\n')}`);
      }
    },
  };
}
