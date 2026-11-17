/**
 * Sentinel leak detector fixtures (CON-TEST-04(b), CON-TEST-07).
 *
 * A sentinel is a unique string planted in a field that can hold a unique value: unrevealed
 * text, persona and note strings, account IDs, reconnect tokens, and public player IDs. The
 * detector runs a projection or event builder over a planted snapshot and searches the serialized
 * payload for each sentinel. Typed values (roles, kinds, booleans, seats) cannot take a sentinel,
 * so build/04 disclosure for those is covered by the differential pairs in tests/contracts.
 *
 * This file is a FIXTURE. It holds no expectation about what a recipient may see. The permission
 * table lives in the test file, typed there from build/04 and the design.
 *
 * Planted fields that TableSnapshot does not declare (persona, aiNotes, accountId, reconnectToken
 * on seats) are added as extra properties and cast through `unknown`. A projection that builds
 * its output field by field never copies them, while a spread copy does.
 */
import { mulberry32 } from '../../src/shared/random.js';
import type { LobbySnapshot, TableSnapshot } from '../../src/shared/protocol.js';

/** Sentinel values by label. Each value has the form `SENTINEL_<label>_<8 alphanumerics>`. */
export type SentinelSet = Readonly<Record<string, string>>;

/** Characters for the random part of a sentinel. Upper case and digits only. */
const SENTINEL_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const RANDOM_PART_LENGTH = 8;
const LABEL_PATTERN = /^[A-Z][A-Z0-9_]*$/;

/**
 * Makes one unique sentinel per label, deterministically from `seed` (mulberry32). Math.random is
 * never used. Labels must be upper-case words, and each label may appear only once.
 */
export function makeSentinelSet(labels: readonly string[], seed: number): SentinelSet {
  const rng = mulberry32(seed);
  const out: Record<string, string> = {};
  const used = new Set<string>();
  for (const label of labels) {
    if (!LABEL_PATTERN.test(label)) {
      throw new RangeError(`sentinel label must match ${String(LABEL_PATTERN)}: ${label}`);
    }
    if (Object.hasOwn(out, label)) {
      throw new RangeError(`duplicate sentinel label: ${label}`);
    }
    let value: string;
    do {
      let random = '';
      for (let i = 0; i < RANDOM_PART_LENGTH; i += 1) {
        random += SENTINEL_CHARS.charAt(Math.floor(rng() * SENTINEL_CHARS.length));
      }
      value = `SENTINEL_${label}_${random}`;
    } while (used.has(value));
    used.add(value);
    out[label] = value;
  }
  return Object.freeze(out);
}

/**
 * Every label a table or lobby fixture may carry, for `seatCount` seats:
 *   PENDING                      the speaker's unrevealed text
 *   HUMAN_<i>                    the human id of seat or member i
 *   ACCOUNT_<i>                  the account id of seat or member i
 *   TOKEN_<i>                    the reconnect token of seat or member i
 *   NOTE_<i>                     the AI note of seat i
 *   PERSONA_<i>_VIBE|STYLE|TYPING the persona strings of seat i
 */
export function sentinelLabels(seatCount: number): string[] {
  if (!Number.isInteger(seatCount) || seatCount < 1) {
    throw new RangeError('seatCount must be a positive integer');
  }
  const labels = ['PENDING'];
  for (let i = 0; i < seatCount; i += 1) {
    labels.push(
      `HUMAN_${i}`,
      `ACCOUNT_${i}`,
      `TOKEN_${i}`,
      `NOTE_${i}`,
      `PERSONA_${i}_VIBE`,
      `PERSONA_${i}_STYLE`,
      `PERSONA_${i}_TYPING`,
    );
  }
  return labels;
}

/** The value for a label. Throws when the set does not hold it, so a typo cannot pass silently. */
export function sentinel(set: SentinelSet, label: string): string {
  const value = set[label];
  if (value === undefined) {
    throw new RangeError(`no sentinel for label ${label}`);
  }
  return value;
}

/** Values of every label that starts with one of the prefixes, in label order. */
export function sentinelsWithPrefix(set: SentinelSet, prefixes: readonly string[]): string[] {
  return Object.entries(set)
    .filter(([label]) => prefixes.some((prefix) => label.startsWith(prefix)))
    .map(([, value]) => value);
}

/** The JSON text of a payload. `undefined` (no payload) serializes to an empty string. */
export function serialize(payload: unknown): string {
  return JSON.stringify(payload) ?? '';
}

/**
 * The sentinels found in a payload's serialized text, in the order of `sentinels`. The match is a
 * case-sensitive substring search.
 */
export function findSentinels(payload: unknown, sentinels: readonly string[]): string[] {
  const text = serialize(payload);
  return sentinels.filter((value) => text.includes(value));
}

/** Throws when any of `forbidden` appears in the payload. Returns nothing otherwise. */
export function assertNoLeak(payload: unknown, forbidden: readonly string[]): void {
  const found = findSentinels(payload, forbidden);
  if (found.length > 0) {
    throw new Error(`sentinel leak: ${found.join(', ')}`);
  }
}

/**
 * Plants sentinels into a copy of a table snapshot and returns the copy. The input is not changed.
 *
 *  - turn.pendingText = PENDING, with turn.open set by `options.open` (default true) and
 *    turn.speakerSeat set by `options.speakerSeat` when given. A table without a turn cannot
 *    take pending text, so planting one with no turn throws.
 *  - each human seat: humanId = HUMAN_<i>. AI seats keep humanId null.
 *  - each seat, undeclared: accountId = ACCOUNT_<i>, reconnectToken = TOKEN_<i>,
 *    persona = { vibe, style, typing }.
 *  - the snapshot, undeclared: aiNotes = [NOTE_<i> for each seat].
 *
 * `sentinels` must come from makeSentinelSet(sentinelLabels(seats.length), seed).
 */
export interface PlantTableOptions {
  open?: boolean;
  speakerSeat?: number;
}

export function plantTableSentinels(
  snapshot: TableSnapshot,
  sentinels: SentinelSet,
  options: PlantTableOptions = {},
): TableSnapshot {
  const next = structuredClone(snapshot);
  const extras = next as unknown as Record<string, unknown>;
  extras.aiNotes = next.seats.map((seat) => sentinel(sentinels, `NOTE_${seat.seat}`));

  for (const seat of next.seats) {
    const i = seat.seat;
    const bag = seat as unknown as Record<string, unknown>;
    bag.accountId = sentinel(sentinels, `ACCOUNT_${i}`);
    bag.reconnectToken = sentinel(sentinels, `TOKEN_${i}`);
    bag.persona = {
      vibe: sentinel(sentinels, `PERSONA_${i}_VIBE`),
      style: sentinel(sentinels, `PERSONA_${i}_STYLE`),
      typing: sentinel(sentinels, `PERSONA_${i}_TYPING`),
    };
    if (seat.humanId !== null) {
      seat.humanId = sentinel(sentinels, `HUMAN_${i}`);
    }
  }

  if (next.turn === null) {
    if (options.speakerSeat !== undefined || options.open !== undefined) {
      throw new RangeError('this table has no turn to plant');
    }
  } else {
    next.turn.pendingText = sentinel(sentinels, 'PENDING');
    next.turn.sentText = next.turn.pendingText;
    next.turn.open = options.open ?? true;
    if (options.speakerSeat !== undefined) {
      next.turn.speakerSeat = options.speakerSeat;
    }
  }
  return next;
}

/**
 * Plants account IDs, reconnect tokens and member IDs into a copy of a lobby snapshot. Member i
 * gets id HUMAN_<i>, accountId ACCOUNT_<i>, and reconnectToken TOKEN_<i>.
 */
export function plantLobbySentinels(lobby: LobbySnapshot, sentinels: SentinelSet): LobbySnapshot {
  const next = structuredClone(lobby);
  next.members = next.members.map((member, i) => ({
    ...member,
    id: sentinel(sentinels, `HUMAN_${i}`),
    accountId: sentinel(sentinels, `ACCOUNT_${i}`),
    reconnectToken: sentinel(sentinels, `TOKEN_${i}`),
  }));
  return next;
}
