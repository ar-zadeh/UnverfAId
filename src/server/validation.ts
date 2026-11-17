// Validator: turns one raw incoming text frame into a routed client message or a refusal.
// Source: build/04-protocol-and-state.md section 2 and the 01-contracts design (CON-VAL-*, CON-RES-*).
// Pipeline: JSON.parse (failure: Malformed message), strict Zod schema (failure: Invalid message.),
// then a fresh routed object per message kind with reserved fields removed.
// This module keeps no state between calls and returns no object shared with its input.

import { ClientMessageSchema } from '../shared/schemas.js';
import {
  INVALID_MESSAGE,
  MALFORMED_MESSAGE,
  type ClientMessage,
  type GameConfig,
} from '../shared/protocol.js';

/** Server message returned for a refused frame. A new literal is built on every call. */
export type ErrorMessage = { t: 'error'; message: typeof INVALID_MESSAGE | typeof MALFORMED_MESSAGE };

/** Client message with the reserved keys removed (CON-RES-01, CON-RES-02). */
type WithoutReserved<M> = M extends { t: 'say' }
  ? Omit<M, 'pointAt'>
  : M extends { t: 'gesture' }
    ? Omit<M, 'targetSeat'>
    : M;

/** The ClientMessage union minus `say.pointAt` and `gesture.targetSeat`, so routing cannot read them. */
export type RoutedClientMessage = WithoutReserved<ClientMessage>;

export type ParseResult =
  | { ok: true; message: RoutedClientMessage }
  | { ok: false; error: ErrorMessage };

/** Every GameConfig key, used to copy `config` one known key at a time. */
const CONFIG_KEYS: readonly (keyof GameConfig)[] = Object.freeze([
  'infiltratorSide',
  'humanCount',
  'aiCount',
  'turnSeconds',
  'discussionRounds',
  'accuseSeconds',
  'voteSeconds',
  'blackoutRoundSeconds',
  'blackoutRounds',
  'maxMessageChars',
  'enableGuardian',
  'enableExaminer',
  'startWithDay',
  'statusReports',
  'icebreaker',
  'challenges',
  'challengeSeconds',
  'aiModels',
]);

function invalidResult(): ParseResult {
  return { ok: false, error: { t: 'error', message: INVALID_MESSAGE } };
}

function malformedResult(): ParseResult {
  return { ok: false, error: { t: 'error', message: MALFORMED_MESSAGE } };
}

/** Copies only the keys that are present, and copies `aiModels` into a new array. */
function copyConfig(input: Partial<GameConfig>): Partial<GameConfig> {
  const out: Record<string, unknown> = {};
  for (const key of CONFIG_KEYS) {
    const value = input[key];
    if (value === undefined) {
      continue;
    }
    out[key] = key === 'aiModels' ? [...(value as string[])] : value;
  }
  return out as Partial<GameConfig>;
}

/**
 * Builds the routed message from a schema-validated message. Each branch returns a fresh object
 * literal, copies only the fields the message kind allows, and never spreads the input.
 */
function route(message: ClientMessage): RoutedClientMessage {
  switch (message.t) {
    case 'create': {
      const out: { t: 'create'; name: string; playerId?: string } = {
        t: 'create',
        name: message.name,
      };
      if (message.playerId !== undefined) {
        out.playerId = message.playerId;
      }
      return out;
    }
    case 'join': {
      const out: {
        t: 'join';
        roomCode: string;
        name: string;
        playerId?: string;
        reconnectToken?: string;
      } = { t: 'join', roomCode: message.roomCode, name: message.name };
      if (message.playerId !== undefined) {
        out.playerId = message.playerId;
      }
      if (message.reconnectToken !== undefined) {
        out.reconnectToken = message.reconnectToken;
      }
      return out;
    }
    case 'config':
      return { t: 'config', config: copyConfig(message.config) };
    case 'start':
      return { t: 'start' };
    case 'say': {
      // `pointAt` is reserved: validated by the schema, then dropped here (CON-RES-01).
      const out: { t: 'say'; text: string; auto?: boolean } = { t: 'say', text: message.text };
      if (message.auto !== undefined) {
        out.auto = message.auto;
      }
      return out;
    }
    case 'accuse':
      return { t: 'accuse', targetSeat: message.targetSeat, accused: message.accused };
    case 'vote':
      return { t: 'vote', targetSeat: message.targetSeat };
    case 'status_vote':
      return { t: 'status_vote', raised: message.raised };
    case 'blackout':
      return { t: 'blackout', targetSeat: message.targetSeat };
    case 'gesture':
      // `targetSeat` is reserved: validated by the schema, then dropped here (CON-RES-02).
      return { t: 'gesture', kind: message.kind };
    case 'challenge':
      return { t: 'challenge', raised: message.raised };
    case 'grant':
      return { t: 'grant', seat: message.seat };
    case 'again':
      return { t: 'again' };
    case 'end_game':
      return { t: 'end_game' };
    case 'ping':
      return { t: 'ping' };
    default: {
      const unhandled: never = message;
      throw new Error(`Unhandled client message: ${JSON.stringify(unhandled)}`);
    }
  }
}

/**
 * Validates one raw text frame. Never throws: any unexpected exception maps to `Invalid message.`
 * (CON-VAL-10). Non-string input at runtime is treated as malformed.
 */
export function parseClientMessage(raw: string): ParseResult {
  try {
    if (typeof raw !== 'string') {
      return malformedResult();
    }
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      return malformedResult();
    }
    const parsed = ClientMessageSchema.safeParse(value);
    if (!parsed.success) {
      return invalidResult();
    }
    return { ok: true, message: route(parsed.data) };
  } catch {
    return invalidResult();
  }
}
