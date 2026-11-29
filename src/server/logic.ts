// Rules module: the pure rules of the engine, kept as one flat module of exported functions.
// Source: ENG-CFG-01 to ENG-CFG-04, ENG-RULE-09 and ENG-MOD-01 of the 02-rules-engine spec;
// build/03-game-rules.md section 2.2.
// Every function depends only on its arguments, modifies none of them and returns fresh objects and
// arrays. The module reads no clock, no environment variable and no `Math.random`, and keeps no state
// between calls. Randomness enters only through an `rng` argument.

import {
  FEMALE_CODENAMES,
  MALE_CODENAMES,
  SEATS_PER_GENDER,
  type CodenameGender,
  CONFIG_LIMITS,
  MARKER_COLORS,
  SKIN_TONES,
  suggestedAiCount,
  validateTable,
  type GameConfig,
  type AccusationResult,
  type AccusationTally,
  type HandCount,
  type InfiltratorSide,
  type Look,
  type Role,
  type Team,
} from '../shared/protocol.js';

// ---------------------------------------------------------------------------
// Configuration merging (ENG-CFG-01 to ENG-CFG-04)
// ---------------------------------------------------------------------------

/** An inclusive range of integers. Every numeric entry of `CONFIG_LIMITS` has this shape. */
interface IntegerLimits {
  readonly min: number;
  readonly max: number;
}

/**
 * The value stored under `key` in `source`, or `undefined` when `source` is not an object or does not
 * own that key. Inherited properties are ignored, so a polluted prototype cannot inject a setting.
 */
function ownValue(source: unknown, key: keyof GameConfig): unknown {
  if (typeof source !== 'object' || source === null || !Object.hasOwn(source, key)) {
    return undefined;
  }
  return (source as Record<string, unknown>)[key];
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Rounds to the nearest integer, then clamps into the limits. */
function clampInteger(value: number, limits: IntegerLimits): number {
  return Math.min(limits.max, Math.max(limits.min, Math.round(value)));
}

/** The requested number when it is finite, else the base number; rounded and clamped either way. */
function mergeInteger(requested: unknown, base: number, limits: IntegerLimits): number {
  return clampInteger(isFiniteNumber(requested) ? requested : base, limits);
}

function mergeBoolean(requested: unknown, base: boolean): boolean {
  return typeof requested === 'boolean' ? requested : base;
}

function mergeSide(requested: unknown, base: InfiltratorSide): InfiltratorSide {
  return requested === 'ai' || requested === 'humans' ? requested : base;
}

/**
 * The string entries of the requested list when it is an array, else of the base list: the first
 * `CONFIG_LIMITS.aiModels.maxEntries` strings, each cut to `maxChars` UTF-16 code units (the unit
 * that `GameConfigSchema` measures). The result is always a new array.
 */
function mergeModels(requested: unknown, base: readonly string[]): string[] {
  const source: readonly unknown[] = Array.isArray(requested) ? requested : base;
  const { maxEntries, maxChars } = CONFIG_LIMITS.aiModels;
  const models: string[] = [];
  for (const entry of source) {
    if (typeof entry !== 'string') {
      continue;
    }
    models.push(entry.slice(0, maxChars));
    if (models.length === maxEntries) {
      break;
    }
  }
  return models;
}

/**
 * Merges the host's partial settings into the current settings (build/03 section 2.2).
 * Returns a new `GameConfig` that shares no object or array with its arguments, and modifies neither
 * argument.
 *
 * - `infiltratorSide` is taken only when it is exactly 'ai' or 'humans'.
 * - A number is taken only when it is a finite number. It is rounded and clamped to `CONFIG_LIMITS`.
 *   A missing or non-finite value (NaN, Infinity, a string, null) keeps the base value, which goes
 *   through the same rounding and clamping, so the result is always inside the limits.
 * - A boolean is taken only when it is a real boolean.
 * - When `infiltratorSide` changes and the partial carries no usable `humanCount`, the fallback for
 *   the human count is the new side's minimum (3 with 'ai', 1 with 'humans') instead of the base
 *   value (rules 2.2.3, build/18 section 6.2). A usable `humanCount` is kept.
 * - `humanCount` is then clamped to the range of the resulting side: 3 to 15 with 'ai', 1 to 7 with
 *   'humans'.
 * - When the partial carries no usable `aiCount` and the side or `humanCount` differs from the base
 *   after the steps above, `aiCount` becomes `suggestedAiCount(humanCount, side)`. Otherwise the
 *   requested or base `aiCount` is kept. A non-finite `aiCount` counts as not set, like any other
 *   unusable number.
 * - `aiModels` keeps only string entries, at most 12, each cut to 80 characters. A value that is not
 *   an array keeps the base list.
 * - Only own properties of `partial` are read. Unknown keys are ignored.
 *
 * The table is not checked for playability: the lobby may show an invalid table and Start refuses it.
 * The room rules (host only, connected humans, model fitting) belong to the room layer.
 */
export function sanitizeConfig(partial: unknown, base: Readonly<GameConfig>): GameConfig {
  const infiltratorSide = mergeSide(ownValue(partial, 'infiltratorSide'), base.infiltratorSide);

  // A mode change starts at the new mode's minimum unless the request names a count (rules 2.2.3).
  const sideChanged = infiltratorSide !== base.infiltratorSide;
  const humanFallback = sideChanged ? CONFIG_LIMITS.humanCount.bySide[infiltratorSide].min : base.humanCount;
  // The general clamp comes first; the range of the resulting side follows (ENG-CFG-02).
  const humanCount = clampInteger(
    mergeInteger(ownValue(partial, 'humanCount'), humanFallback, CONFIG_LIMITS.humanCount),
    CONFIG_LIMITS.humanCount.bySide[infiltratorSide],
  );

  // Each property of `partial` is read once, so the check and the use see the same value.
  const requestedAiCount = ownValue(partial, 'aiCount');
  const tableChanged = sideChanged || humanCount !== base.humanCount;
  const aiCount =
    !isFiniteNumber(requestedAiCount) && tableChanged
      ? suggestedAiCount(humanCount, infiltratorSide)
      : mergeInteger(requestedAiCount, base.aiCount, CONFIG_LIMITS.aiCount);

  return {
    infiltratorSide,
    humanCount,
    aiCount,
    turnSeconds: mergeInteger(
      ownValue(partial, 'turnSeconds'),
      base.turnSeconds,
      CONFIG_LIMITS.turnSeconds,
    ),
    discussionRounds: mergeInteger(
      ownValue(partial, 'discussionRounds'),
      base.discussionRounds,
      CONFIG_LIMITS.discussionRounds,
    ),
    accuseSeconds: mergeInteger(
      ownValue(partial, 'accuseSeconds'),
      base.accuseSeconds,
      CONFIG_LIMITS.accuseSeconds,
    ),
    voteSeconds: mergeInteger(
      ownValue(partial, 'voteSeconds'),
      base.voteSeconds,
      CONFIG_LIMITS.voteSeconds,
    ),
    blackoutRoundSeconds: mergeInteger(
      ownValue(partial, 'blackoutRoundSeconds'),
      base.blackoutRoundSeconds,
      CONFIG_LIMITS.blackoutRoundSeconds,
    ),
    blackoutRounds: mergeInteger(
      ownValue(partial, 'blackoutRounds'),
      base.blackoutRounds,
      CONFIG_LIMITS.blackoutRounds,
    ),
    maxMessageChars: mergeInteger(
      ownValue(partial, 'maxMessageChars'),
      base.maxMessageChars,
      CONFIG_LIMITS.maxMessageChars,
    ),
    enableGuardian: mergeBoolean(ownValue(partial, 'enableGuardian'), base.enableGuardian),
    enableExaminer: mergeBoolean(ownValue(partial, 'enableExaminer'), base.enableExaminer),
    startWithDay: mergeBoolean(ownValue(partial, 'startWithDay'), base.startWithDay),
    statusReports: mergeBoolean(ownValue(partial, 'statusReports'), base.statusReports),
    icebreaker: mergeBoolean(ownValue(partial, 'icebreaker'), base.icebreaker),
    challenges: mergeBoolean(ownValue(partial, 'challenges'), base.challenges),
    challengeSeconds: mergeInteger(
      ownValue(partial, 'challengeSeconds'),
      base.challengeSeconds,
      CONFIG_LIMITS.challengeSeconds,
    ),
    aiModels: mergeModels(ownValue(partial, 'aiModels'), base.aiModels),
  };
}

// ---------------------------------------------------------------------------
// Seat assignment (ENG-SET-01 to ENG-SET-05, ENG-MOD-01)
// ---------------------------------------------------------------------------

/** One seated player. `seat` is the position in the returned array; `humanId` is null for an AI. */
export interface SeatAssignment {
  seat: number;
  codename: string;
  look: Look;
  role: Role;
  isAI: boolean;
  humanId: string | null;
}

/** A random draw in [0, 1). `mulberry32` from `src/shared/random.ts` is the usual source. */
type Rng = () => number;

/** The element at `index`. Throws a RangeError when the index is outside the list. */
function at<T>(list: readonly T[], index: number): T {
  if (!Number.isInteger(index) || index < 0 || index >= list.length) {
    throw new RangeError(`index ${index} is outside a list of ${list.length}`);
  }
  return list[index] as T;
}

/**
 * Fisher–Yates shuffle of a copy of `items`. Each swap uses one `rng` draw, from the last index
 * down to 1. The input array is not changed.
 */
function shuffled<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const held = at(out, i);
    out[i] = at(out, j);
    out[j] = held;
  }
  return out;
}

/**
 * The Hunter-side roles for `hunters` Hunters, before shuffling (ENG-SET-02). One Guardian comes
 * first when `enableGuardian` is on and there are at least 3 Hunters. One Examiner follows when
 * `enableExaminer` is on and there are at least 4 Hunters. Every other Hunter is a plain `hunter`.
 */
function hunterRoles(hunters: number, config: GameConfig): Role[] {
  const roles: Role[] = [];
  if (config.enableGuardian && hunters >= 3) roles.push('guardian');
  if (config.enableExaminer && hunters >= 4) roles.push('examiner');
  while (roles.length < hunters) roles.push('hunter');
  return roles;
}

/**
 * Seats the table (ENG-SET-01 to ENG-SET-05). Humans are `humanIds.length`; AI are `config.aiCount`.
 *
 * The table is checked with `validateTable` first. An invalid table throws a RangeError carrying the
 * message of `validateTable`. A repeated human id also throws a RangeError, because each id must
 * appear exactly once.
 *
 * Draw order (each shuffle is Fisher–Yates with `rng`; the numbers are the draw groups):
 * 1. The Hunter-side role list for the Hunter count is built, then shuffled. Hunters are the humans
 *    in mode 'ai' and the AI in mode 'humans'.
 * 2. The human ids are shuffled into a new array.
 * 3. One entry per player is built: humans in the shuffled order, then the AI in index order. A
 *    Hunter-side entry takes the next role of the shuffled role list. An Infiltrator-side entry gets
 *    `infiltrator`. The entry list is shuffled. The position in the shuffled list is the seat.
 * 4. Codenames. A list of SEATS_PER_GENDER 'male' and as many 'female' entries is shuffled; seat i takes gender i.
 *    Copies of MALE_CODENAMES and FEMALE_CODENAMES are shuffled, in that order, and each seat takes the next unused
 *    name of its gender, in seat order. The client draws the avatar from the name's gender, so they always match.
 * 5. A copy of MARKER_COLORS is shuffled. Seat i takes index i.
 * 6. For seats 0 to N−1 in order, one draw picks the skin tone from SKIN_TONES.
 *
 * No argument is modified. `humanIds` is copied before shuffling and the shared lists are copied too.
 */
/** Step 4 of `assignSeats`: one codename per seat, at most SEATS_PER_GENDER of each gender, none repeated. */
function dealCodenames(count: number, rng: Rng): string[] {
  const genders = shuffled(
    [...Array<CodenameGender>(SEATS_PER_GENDER).fill('male'), ...Array<CodenameGender>(SEATS_PER_GENDER).fill('female')],
    rng,
  );
  const pools: Record<CodenameGender, string[]> = {
    male: shuffled([...MALE_CODENAMES], rng),
    female: shuffled([...FEMALE_CODENAMES], rng),
  };
  const next: Record<CodenameGender, number> = { male: 0, female: 0 };
  return Array.from({ length: count }, (_, seat) => {
    const gender = at(genders, seat);
    const name = at(pools[gender], next[gender]);
    next[gender] += 1;
    return name;
  });
}

export function assignSeats(
  humanIds: readonly string[],
  config: GameConfig,
  rng: Rng,
): SeatAssignment[] {
  const humans = humanIds.length;
  const failure = validateTable(humans, config.aiCount, config.infiltratorSide, config.startWithDay);
  if (failure !== null) {
    throw new RangeError(failure);
  }
  if (new Set(humanIds).size !== humans) {
    throw new RangeError('Each human id must appear once.');
  }

  const hunterSideIsAI = config.infiltratorSide === 'humans';
  const hunterCount = hunterSideIsAI ? config.aiCount : humans;

  // (1) Hunter roles and their shuffle.
  const roles = shuffled(hunterRoles(hunterCount, config), rng);

  // (2) Human order.
  const humanOrder = shuffled(humanIds, rng);

  // (3) Entry list and its shuffle. The position after shuffling is the seat.
  const humanEntries = humanOrder.map((humanId, i) => ({
    humanId: humanId as string | null,
    isAI: false,
    role: hunterSideIsAI ? ('infiltrator' as Role) : at(roles, i),
  }));
  const aiEntries = Array.from({ length: config.aiCount }, (_, i) => ({
    humanId: null as string | null,
    isAI: true,
    role: hunterSideIsAI ? at(roles, i) : ('infiltrator' as Role),
  }));
  const entries = shuffled([...humanEntries, ...aiEntries], rng);

  // (4) Codenames by gender, (5) colours.
  const codenames = dealCodenames(entries.length, rng);
  const colors = shuffled([...MARKER_COLORS], rng);

  // (6) One skin draw per seat, in seat order.
  const seats: SeatAssignment[] = [];
  entries.forEach((entry, seat) => {
    const skin = at(SKIN_TONES, Math.floor(rng() * SKIN_TONES.length));
    seats.push({
      seat,
      codename: at(codenames, seat),
      look: { color: at(colors, seat), skin },
      role: entry.role,
      isAI: entry.isAI,
      humanId: entry.humanId,
    });
  });
  return seats;
}

// ---------------------------------------------------------------------------
// Counting rules (ENG-RULE-01 to ENG-RULE-05, ENG-RULE-07, ENG-RULE-09, ENG-MOD-01)
// ---------------------------------------------------------------------------

/**
 * The living seats in ascending order, rotated left by `(dayNumber - 1) mod livingCount`
 * (ENG-RULE-01). The input is copied before sorting, so it is not changed. Dead seats are not this
 * function's job: the Game skips them when their turn comes. A `dayNumber` below 1 uses a
 * non-negative modulo, so day 0 rotates like the last day of a cycle.
 *
 * With `canOpen`, the start moves forward (wrapping) from that offset to the first seat for which
 * `canOpen` is true; when no seat qualifies the plain offset stays (build/14 section 3). The Game
 * passes it when the humans are in disguise, so an AI always opens the day.
 */
export function speakingOrder(
  livingSeats: readonly number[],
  dayNumber: number,
  canOpen?: (seat: number) => boolean,
): number[] {
  const sorted = [...livingSeats].sort((a, b) => a - b);
  const count = sorted.length;
  if (count === 0) {
    return [];
  }
  let offset = (((dayNumber - 1) % count) + count) % count;
  if (canOpen !== undefined) {
    for (let step = 0; step < count; step += 1) {
      const index = (offset + step) % count;
      if (canOpen(sorted[index] as number)) {
        offset = index;
        break;
      }
    }
  }
  return [...sorted.slice(offset), ...sorted.slice(0, offset)];
}

/**
 * Tallies the accusation marks (ENG-RULE-02, build/03 section 11). For each living seat, `accusers`
 * holds the distinct living players other than the target who marked it, ascending. `eligible` is
 * the number of living players minus one, and the seat is `onTrial` exactly when
 * `accusers.length × 2 > eligible`. Marks by dead players, self-marks, duplicates and marks on dead
 * targets do not count. Tallies follow ascending seat order, and `suspects` lists the seats on trial
 * in that order. The inputs are not changed.
 */
export function tallyAccusations(
  marks: readonly { accuserSeat: number; targetSeat: number }[],
  livingSeats: readonly number[],
): AccusationResult {
  const living = [...new Set(livingSeats)].sort((a, b) => a - b);
  const alive = new Set(living);
  const eligible = living.length - 1;
  const tallies: AccusationTally[] = living.map((target) => {
    const accusers = [
      ...new Set(
        marks
          .filter(
            (mark) =>
              mark.targetSeat === target && mark.accuserSeat !== target && alive.has(mark.accuserSeat),
          )
          .map((mark) => mark.accuserSeat),
      ),
    ].sort((a, b) => a - b);
    return { seat: target, accusers, eligible, onTrial: accusers.length * 2 > eligible };
  });
  return {
    tallies,
    suspects: tallies.filter((tally) => tally.onTrial).map((tally) => tally.seat),
  };
}

/**
 * Plurality vote among the accused (ENG-RULE-03, build/03 section 13). Each candidate's count is the
 * number of distinct voters in the hands recorded for that seat; hands for seats that are not
 * candidates are ignored. The candidate with the most votes is eliminated. A tie for the top count
 * eliminates nobody and sets `tie`. When no candidate has a vote, nobody is eliminated and `tie` is
 * false. The inputs are not changed.
 */
export function tallyVotes(
  candidates: readonly number[],
  hands: readonly HandCount[],
): { eliminatedSeat: number | null; tie: boolean } {
  const counts = new Map<number, number>();
  for (const candidate of new Set(candidates)) {
    const voters = new Set<number>();
    for (const hand of hands) {
      if (hand.seat === candidate) {
        for (const voter of hand.voters) {
          voters.add(voter);
        }
      }
    }
    counts.set(candidate, voters.size);
  }

  let top = 0;
  for (const count of counts.values()) {
    top = Math.max(top, count);
  }
  if (top === 0) {
    return { eliminatedSeat: null, tie: false };
  }
  const leaders = [...counts].filter(([, count]) => count === top).map(([seat]) => seat);
  if (leaders.length > 1) {
    return { eliminatedSeat: null, tie: true };
  }
  return { eliminatedSeat: leaders[0] ?? null, tie: false };
}

/**
 * The winning team, or null while the game goes on (ENG-RULE-04, build/03 section 2). Only living
 * seats count. The Hunters win when no living Infiltrator is left; this is checked first. The
 * Infiltrators win when the living Infiltrators are at least the living Hunters. The Guardian and
 * the Examiner count as Hunters.
 */
export function checkWinner(seats: readonly { role: Role; alive: boolean }[]): Team | null {
  let infiltrators = 0;
  let hunters = 0;
  for (const seat of seats) {
    if (!seat.alive) {
      continue;
    }
    if (seat.role === 'infiltrator') {
      infiltrators += 1;
    } else {
      hunters += 1;
    }
  }
  if (infiltrators === 0) {
    return 'hunter';
  }
  if (infiltrators >= hunters) {
    return 'infiltrator';
  }
  return null;
}

/**
 * The erase target chosen by the living Infiltrators' picks (ENG-RULE-05, build/03 section 14).
 *
 * Only the latest pick of each picking seat counts: a later entry for the same seat replaces an
 * earlier one. A `null` target clears that seat's pick. A pick whose target is not in
 * `legalTargets` is ignored. The most-suggested target wins. When several targets share the top
 * count, they are sorted ascending and `rng` picks one: index `floor(rng() × tieCount)`, with `rng`
 * called only in that case. Returns null when no legal pick remains. The inputs are not changed.
 */
export function resolveInfiltratorTarget(
  picks: readonly { seat: number; targetSeat: number | null }[],
  legalTargets: readonly number[],
  rng: Rng,
): number | null {
  const legal = new Set(legalTargets);
  const latest = new Map<number, number | null>();
  for (const pick of picks) {
    latest.set(pick.seat, pick.targetSeat);
  }

  const counts = new Map<number, number>();
  for (const target of latest.values()) {
    if (target === null || !legal.has(target)) {
      continue;
    }
    counts.set(target, (counts.get(target) ?? 0) + 1);
  }

  let top = 0;
  for (const count of counts.values()) {
    top = Math.max(top, count);
  }
  if (top === 0) {
    return null;
  }
  const tied = [...counts]
    .filter(([, count]) => count === top)
    .map(([target]) => target)
    .sort((a, b) => a - b);
  if (tied.length === 1) {
    return tied[0] ?? null;
  }
  const index = Math.min(tied.length - 1, Math.floor(rng() * tied.length));
  return tied[index] ?? null;
}

/** Escapes every regular-expression syntax character so the text matches literally. */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * True when `codename` appears in `text` as a whole word, in any letter case (ENG-RULE-07). A word
 * boundary is any character that is neither a Unicode letter, a Unicode number nor an underscore.
 * So "Cedar" matches "I think Cedar did it" and "CEDAR", and does not match "cedars". An empty
 * codename never matches. The pattern is built per call from the escaped codename.
 */
export function mentions(text: string, codename: string): boolean {
  if (codename.length === 0) {
    return false;
  }
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}_])${escapeRegExp(codename)}(?![\\p{L}\\p{N}_])`,
    'iu',
  );
  return pattern.test(text);
}
