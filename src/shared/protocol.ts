// Protocol_Module: wire types, constants, and fixed lists shared by server and client.
// Source of truth: build/03-game-rules.md section 2.5 and build/04-protocol-and-state.md
// sections 2, 6 and 7. This module imports nothing, reads no environment, and holds no
// mutable state. Every exported array is frozen at runtime and typed read-only.
// Later tasks append further sections below the ones already present.

// ---------------------------------------------------------------------------
// Enumerations (CON-TYPE-02)
// ---------------------------------------------------------------------------

export const PHASES = Object.freeze([
  'lobby',
  'intro',
  'blackout',
  'lights_on',
  'day_status_vote',
  'day_discussion',
  'day_accuse',
  'day_trial',
  'day_vote',
  'day_result',
  'game_over',
] as const);
export type Phase = (typeof PHASES)[number];

export const ROLES = Object.freeze(['infiltrator', 'hunter', 'guardian', 'examiner'] as const);
export type Role = (typeof ROLES)[number];

export const TEAMS = Object.freeze(['infiltrator', 'hunter'] as const);
export type Team = (typeof TEAMS)[number];

export const INFILTRATOR_SIDES = Object.freeze(['ai', 'humans'] as const);
export type InfiltratorSide = (typeof INFILTRATOR_SIDES)[number];

export const NARRATION_KINDS = Object.freeze([
  'info',
  'death',
  'vote',
  'lights_on',
  'blackout',
  'win',
  'phase',
] as const);
export type NarrationKind = (typeof NARRATION_KINDS)[number];

export const NOTICE_LEVELS = Object.freeze(['info', 'warn', 'error'] as const);
export type NoticeLevel = (typeof NOTICE_LEVELS)[number];

/** Gesture kinds carried in the shared Gesture type. `point` marks blackout picks in the AI transcript. */
export const GESTURE_KINDS = Object.freeze(['point', 'thumbs_up', 'thumbs_down'] as const);
export type GestureKind = (typeof GESTURE_KINDS)[number];

/** Gesture kinds a client may send by day. */
export const CLIENT_GESTURE_KINDS = Object.freeze(['thumbs_up', 'thumbs_down'] as const);
export type ClientGestureKind = (typeof CLIENT_GESTURE_KINDS)[number];

// ---------------------------------------------------------------------------
// Protocol constants (CON-TYPE-04)
// ---------------------------------------------------------------------------

export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 16;
/** Highest seat number (seats run 0 to MAX_SEAT). */
export const MAX_SEAT = 15;
export const AI_SUGGESTION_ROUNDS = 3;
export const STATUS_REPORT_LIMIT = 2;
export const CHALLENGE_CALL_SECONDS = 6;
export const CHALLENGE_GRANT_SECONDS = 6;
/** Close code sent when a newer tab takes over a seat. */
export const SESSION_REPLACED_CLOSE_CODE = 4001;

// ---------------------------------------------------------------------------
// Fixed lists (CON-TYPE-05)
// ---------------------------------------------------------------------------

/**
 * Codenames by the look they go with (playtest 2026-11-18): every character is drawn as a man or a woman, so each
 * seat's name comes from the matching list. 32 each, so names vary from game to game and never repeat in one.
 */
export const MALE_CODENAMES = Object.freeze([
  'Adam',
  'Arthur',
  'Caleb',
  'Daniel',
  'David',
  'Diego',
  'Elias',
  'Ethan',
  'Felix',
  'Gabriel',
  'Henry',
  'Hugo',
  'Isaac',
  'Jacob',
  'Jonah',
  'Julian',
  'Leo',
  'Lucas',
  'Marco',
  'Mateo',
  'Nathan',
  'Noah',
  'Oliver',
  'Omar',
  'Oscar',
  'Owen',
  'Peter',
  'Samuel',
  'Simon',
  'Theo',
  'Thomas',
  'Victor',
] as const);

export const FEMALE_CODENAMES = Object.freeze([
  'Alice',
  'Amelia',
  'Anna',
  'Beatrice',
  'Carmen',
  'Chloe',
  'Clara',
  'Elena',
  'Eliza',
  'Emma',
  'Eva',
  'Fiona',
  'Hannah',
  'Helen',
  'Julia',
  'Laura',
  'Leah',
  'Lena',
  'Lucy',
  'Maria',
  'Maya',
  'Mia',
  'Naomi',
  'Nina',
  'Nora',
  'Olivia',
  'Rachel',
  'Rosa',
  'Sara',
  'Sofia',
  'Stella',
  'Zoe',
] as const);

/** Every codename a seat can get: the male list, then the female list. */
export const CODENAMES = Object.freeze([...MALE_CODENAMES, ...FEMALE_CODENAMES] as const);

export type CodenameGender = 'male' | 'female';

/**
 * Seats of each gender at most: the cast has eight men and eight women (build/08 section 6.1), and a table has at
 * most MAX_PLAYERS seats, so a full table is eight and eight.
 */
export const SEATS_PER_GENDER = 8;

const MALE_SET: ReadonlySet<string> = new Set(MALE_CODENAMES);
const FEMALE_SET: ReadonlySet<string> = new Set(FEMALE_CODENAMES);

/** The gender a codename belongs to, or null for a name outside both lists (the practice table, older saved games). */
export function codenameGender(codename: string): CodenameGender | null {
  if (MALE_SET.has(codename)) return 'male';
  if (FEMALE_SET.has(codename)) return 'female';
  return null;
}

/** Name-marker colours. Index i pairs with MARKER_NAMES[i]. */
export const MARKER_COLORS = Object.freeze([
  '#e63946',
  '#f4a261',
  '#e9c46a',
  '#2a9d8f',
  '#457b9d',
  '#8338ec',
  '#ff006e',
  '#3a86ff',
  '#06d6a0',
  '#ffbe0b',
  '#fb5607',
  '#8ac926',
  '#1982c4',
  '#6a4c93',
  '#ff595e',
  '#b5838d',
] as const);

/** The word for each entry of MARKER_COLORS, in the same order. */
export const MARKER_NAMES = Object.freeze([
  'red',
  'orange',
  'sand',
  'teal',
  'steel blue',
  'violet',
  'magenta',
  'blue',
  'mint',
  'yellow',
  'tangerine',
  'lime',
  'cobalt',
  'plum',
  'coral',
  'dusty pink',
] as const);

export const SKIN_TONES = Object.freeze([
  '#f1c27d',
  '#e0ac69',
  '#c68642',
  '#8d5524',
  '#ffdbac',
  '#a86b3c',
] as const);

// ---------------------------------------------------------------------------
// Room codes and refusal strings (CON-TYPE-06)
// ---------------------------------------------------------------------------

/** A valid room code: four upper-case ASCII letters. */
export const ROOM_CODE_PATTERN = /^[A-Z]{4}$/;

/** Letters used when generating room codes. I and O are left out to avoid confusion with 1 and 0. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

/** Refusal for a frame that parses as JSON but fails the schema. */
export const INVALID_MESSAGE = 'Invalid message.';
/** Refusal for a frame that is not valid JSON. */
export const MALFORMED_MESSAGE = 'Malformed message';
/** Refusal for a game action sent before the socket joined a room. */
export const JOIN_ROOM_FIRST = 'Join a room first.';

// ---------------------------------------------------------------------------
// Settings defaults and limits (CON-CFG-01, CON-CFG-02, CON-CFG-03)
// Source: build/03-game-rules.md section 2.1. The host changes these in the lobby only.
// ---------------------------------------------------------------------------

/** Table settings. Every field of section 2.1 appears here, in brief order. */
export interface GameConfig {
  infiltratorSide: InfiltratorSide;
  humanCount: number;
  aiCount: number;
  turnSeconds: number;
  discussionRounds: number;
  accuseSeconds: number;
  voteSeconds: number;
  blackoutRoundSeconds: number;
  blackoutRounds: number;
  maxMessageChars: number;
  enableGuardian: boolean;
  enableExaminer: boolean;
  startWithDay: boolean;
  /**
   * Offer the morning status report vote (build/03 section 5). Off by default: a table that leaves it off goes
   * straight from the lights to the discussion on every day, Day 1 included, and never spends a report. Turned on,
   * the vote is offered from the Day 2 morning; Day 1 never holds one.
   */
  statusReports: boolean;
  icebreaker: boolean;
  challenges: boolean;
  challengeSeconds: number;
  /** One lobby model id per AI. Empty in mock mode. */
  aiModels: string[];
}

/**
 * Freezes a value and every object or array nested inside it, then returns the same value.
 * Pure and local: it keeps no state of its own.
 */
function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) {
      deepFreeze(nested);
    }
    Object.freeze(value);
  }
  return value;
}

/**
 * Default settings. Frozen at runtime. Copy with spread before changing a value. The table is the
 * smallest AI in Disguise table: 3 humans and 1 AI (build/18 section 6.1).
 */
export const DEFAULT_CONFIG: Readonly<GameConfig> = deepFreeze<GameConfig>({
  infiltratorSide: 'ai',
  humanCount: 3,
  aiCount: 1,
  turnSeconds: 30,
  discussionRounds: 1,
  accuseSeconds: 25,
  voteSeconds: 30,
  blackoutRoundSeconds: 15,
  blackoutRounds: 2,
  maxMessageChars: 240,
  enableGuardian: true,
  enableExaminer: false,
  startWithDay: true,
  statusReports: false,
  icebreaker: true,
  challenges: false,
  challengeSeconds: 30,
  aiModels: [],
});

/**
 * Limits for each numeric setting. `humanCount` also has a per-side range, because
 * the allowed count depends on `infiltratorSide`. Frozen at runtime.
 */
export const CONFIG_LIMITS = deepFreeze({
  humanCount: {
    min: 1,
    max: 15,
    bySide: { ai: { min: 3, max: 15 }, humans: { min: 1, max: 7 } },
  },
  aiCount: { min: 1, max: 12 },
  turnSeconds: { min: 5, max: 120 },
  discussionRounds: { min: 1, max: 3 },
  accuseSeconds: { min: 5, max: 120 },
  voteSeconds: { min: 5, max: 120 },
  blackoutRoundSeconds: { min: 3, max: 60 },
  blackoutRounds: { min: 1, max: 4 },
  maxMessageChars: { min: 40, max: 600 },
  challengeSeconds: { min: 10, max: 120 },
  aiModels: { maxEntries: 12, maxChars: 80 },
} as const);

// ---------------------------------------------------------------------------
// Look (build/04-protocol-and-state.md section 6)
// Shared by PublicPlayer and by describeLook. Later tasks reuse this interface; do not redeclare it.
// ---------------------------------------------------------------------------

/** A seat's visible appearance: a name-marker colour and a skin tone. */
export interface Look {
  color: string;
  skin: string;
}

// ---------------------------------------------------------------------------
// Rule and wording helpers (CON-HELP-01 to CON-HELP-08)
// Source: build/03-game-rules.md sections 2.2, 2.3 and 2.5.
// Every helper is pure: its result depends only on its arguments, it does not change
// them, and it reads no clock, no Math.random and no global state.
// ---------------------------------------------------------------------------

/**
 * Checks whether a table may start (CON-HELP-01). Returns the message of the first failing
 * check, in table order, or null when every check passes. Hunters are the humans in mode
 * 'ai' and the AI in mode 'humans'. The blackout-first check applies only when the game
 * does not start with a day.
 */
export function validateTable(
  humanCount: number,
  aiCount: number,
  side: InfiltratorSide,
  startWithDay: boolean,
): string | null {
  const total = humanCount + aiCount;
  const hunters = side === 'ai' ? humanCount : aiCount;
  const infiltrators = side === 'ai' ? aiCount : humanCount;
  if (aiCount < 1) return 'Add at least one AI player.';
  if (humanCount < 1) return 'At least one human has to be at the table.';
  if (total < MIN_PLAYERS) return `Need at least ${MIN_PLAYERS} players (humans + AI).`;
  if (total > MAX_PLAYERS) return `At most ${MAX_PLAYERS} players fit at the table.`;
  if (hunters <= infiltrators) {
    return side === 'ai'
      ? 'Humans must outnumber the AI, or the machines win before anyone types a word.'
      : 'The AI must outnumber the humans, or the humans win before anyone types a word.';
  }
  if (!startWithDay && hunters === infiltrators + 1) {
    return side === 'ai'
      ? 'Start with a day or add a human: the opening blackout could hand the machines the win before anyone speaks.'
      : 'Start with a day or add an AI: the opening blackout could hand the humans the win before anyone speaks.';
  }
  return null;
}

/**
 * The suggested number of AI for a human count (CON-HELP-02): floor(humans / 3) in mode 'ai',
 * humans x 3 in mode 'humans', clamped to 1 through min(12, 16 - humans).
 */
export function suggestedAiCount(humanCount: number, side: InfiltratorSide): number {
  const raw = side === 'ai' ? Math.floor(humanCount / 3) : humanCount * 3;
  const upper = Math.min(CONFIG_LIMITS.aiCount.max, MAX_PLAYERS - humanCount);
  return Math.min(upper, Math.max(1, raw));
}

/**
 * Chooses `count` AI model ids from the host's picks (CON-HELP-03). Returns a new array and
 * leaves `picks` unchanged. When `picks` is empty and `fallback` is null or '', returns []
 * for every count. Otherwise returns max(0, count) entries: the picks in order, then repeats
 * of the last pick, or repeats of `fallback` when `picks` is empty.
 */
export function fitAiModels(
  picks: readonly string[],
  count: number,
  fallback: string | null,
): string[] {
  if (picks.length === 0 && (fallback === null || fallback === '')) return [];
  const last = picks.length > 0 ? picks[picks.length - 1] : undefined;
  const filler = last ?? fallback ?? '';
  const length = Math.max(0, count);
  const out: string[] = [];
  for (let i = 0; i < length; i += 1) {
    out.push(picks[i] ?? filler);
  }
  return out;
}

/**
 * Number of blackout rounds (CON-HELP-04). Mode 'ai' always runs AI_SUGGESTION_ROUNDS + 1
 * rounds; mode 'humans' runs the configured blackoutRounds.
 */
export function blackoutRoundCount(
  config: Pick<GameConfig, 'infiltratorSide' | 'blackoutRounds'>,
): number {
  return config.infiltratorSide === 'ai' ? AI_SUGGESTION_ROUNDS + 1 : config.blackoutRounds;
}

/** The team a role belongs to (CON-HELP-05). Only the infiltrator is on the infiltrator team. */
export function teamOf(role: Role): Team {
  return role === 'infiltrator' ? 'infiltrator' : 'hunter';
}

/**
 * The kind of player on a team (CON-HELP-05). The infiltrator team has the mode's infiltrator
 * kind (`side`); the hunter team has the other kind.
 */
export function kindOfTeam(team: Team, side: InfiltratorSide): InfiltratorSide {
  if (team === 'infiltrator') return side;
  return side === 'ai' ? 'humans' : 'ai';
}

/** The side that won (CON-HELP-05): 'machines' when the winning team is the AI, else 'humans'. */
export function winningKind(winner: Team, side: InfiltratorSide): 'machines' | 'humans' {
  return kindOfTeam(winner, side) === 'ai' ? 'machines' : 'humans';
}

/** Name of the infiltrator side for player-facing text (CON-HELP-06). */
export function sideLabel(side: InfiltratorSide): 'the AI' | 'the humans' {
  return side === 'ai' ? 'the AI' : 'the humans';
}

const ROLE_TITLES: Readonly<Record<Role, string>> = Object.freeze({
  infiltrator: 'Infiltrator',
  hunter: 'Hunter',
  guardian: 'Guardian',
  examiner: 'Examiner',
});

/** Display title of a role (CON-HELP-06). */
export function roleTitle(role: Role): string {
  return ROLE_TITLES[role];
}

/**
 * Display label of a role in a mode (CON-HELP-06). A plain hunter shows only its kind word
 * ('Human' or 'AI'). Other roles show the kind word, a space, and the role title.
 */
export function roleLabel(role: Role, side: InfiltratorSide): string {
  const kindWord = kindOfTeam(teamOf(role), side) === 'ai' ? 'AI' : 'Human';
  return role === 'hunter' ? kindWord : `${kindWord} ${roleTitle(role)}`;
}

/** The indefinite article for a role label in a mode: 'an' before 'AI', otherwise 'a' (CON-HELP-06). */
export function roleWithArticle(role: Role, side: InfiltratorSide): 'a' | 'an' {
  return roleLabel(role, side).startsWith('AI') ? 'an' : 'a';
}

/**
 * Describes a seat's marker colour in words (CON-HELP-07). Uses the MARKER_NAMES word when the
 * colour is one of MARKER_COLORS (case-insensitive), and colorName otherwise.
 */
export function describeLook(look: Look): string {
  const lowered = typeof look.color === 'string' ? look.color.trim().toLowerCase() : '';
  const index = (MARKER_COLORS as readonly string[]).indexOf(lowered);
  const word = index >= 0 ? (MARKER_NAMES[index] as string) : colorName(look.color);
  // 'an' before a vowel: the orange marker reads "an orange name marker" (G protocol.ts describeLook).
  return `the player with ${/^[aeiou]/.test(word) ? 'an' : 'a'} ${word} name marker`;
}

/**
 * Parses a #rgb or #rrggbb colour (case-insensitive) into channels from 0 to 1, or null when
 * the input is not such a string.
 */
function hexChannels(hex: unknown): [number, number, number] | null {
  if (typeof hex !== 'string') return null;
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(hex);
  if (short) {
    const [, r = '0', g = '0', b = '0'] = short;
    return [
      parseInt(r + r, 16) / 255,
      parseInt(g + g, 16) / 255,
      parseInt(b + b, 16) / 255,
    ];
  }
  const full = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (full) {
    const [, r = '00', g = '00', b = '00'] = full;
    return [parseInt(r, 16) / 255, parseInt(g, 16) / 255, parseInt(b, 16) / 255];
  }
  return null;
}

/** Hue words, one per 30 degree bucket starting at 0 degrees. Bucket i covers [30i, 30(i+1)). */
const HUE_WORDS = Object.freeze([
  'red',
  'orange',
  'yellow',
  'lime',
  'green',
  'teal',
  'cyan',
  'blue',
  'indigo',
  'violet',
  'magenta',
  'pink',
] as const);

/**
 * A plain colour word for a hex colour (CON-HELP-07).
 *
 * Checks run in this order:
 * 1. Input that is not #rgb or #rrggbb (or not a string at all) returns 'gray'.
 * 2. Lightness below 0.12 returns 'black'.
 * 3. Lightness above 0.9 returns 'white'.
 * 4. Saturation below 0.15 returns 'gray'.
 * 5. Otherwise the hue (0 to 360 degrees) picks one of the 12 HUE_WORDS buckets.
 */
export function colorName(hex: string): string {
  const rgb = hexChannels(hex);
  if (rgb === null) return 'gray';
  const [r, g, b] = rgb;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  if (lightness < 0.12) return 'black';
  if (lightness > 0.9) return 'white';
  const delta = max - min;
  const saturation = delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));
  if (saturation < 0.15) return 'gray';
  let hue: number;
  if (max === r) hue = ((g - b) / delta) % 6;
  else if (max === g) hue = (b - r) / delta + 2;
  else hue = (r - g) / delta + 4;
  let degrees = hue * 60;
  if (degrees < 0) degrees += 360;
  return HUE_WORDS[Math.floor(degrees / 30) % 12] as string;
}

// ---------------------------------------------------------------------------
// Text cleaning (CON-TEXT-01 to CON-TEXT-06)
// Source: build/03-game-rules.md section 7.3 and build/04-protocol-and-state.md section 7.
// stripPunctuation and normaliseTyping run on partial input while a player types, so they never
// trim and never delete lone surrogates. cleanMessage is the final, server-side pass. Every message
// is shown in lowercase with only dots kept, so nobody can be spotted by how they type (build/19).
// ---------------------------------------------------------------------------

/**
 * Punctuation normalisation (CON-TEXT-01, CON-TEXT-02). In order:
 * 1. U+2026 (ellipsis) becomes three full stops.
 * 2. Apostrophes and their look-alikes (U+0027, U+2018, U+2019, U+02BC, U+0060, U+00B4) are deleted,
 *    so "don't" becomes "dont".
 * 3. Each other character in categories P, Sm and Sc, and the caret, becomes a space.
 *    The full stop is kept.
 * 4. Each run of U+0020 spaces collapses to one space.
 * Letters, digits, accents, emoji, full stops, tabs and line breaks pass through. Leading and
 * trailing spaces are kept. Lone surrogates pass through unchanged.
 */
export function stripPunctuation(text: string): string {
  return text
    .replace(/\u2026/g, '...')
    .replace(/['\u2018\u2019\u02BC\u0060\u00B4]/g, '')
    .replace(/[\p{P}\p{Sm}\p{Sc}^]/gu, (ch) => (ch === '.' ? ch : ' '))
    .replace(/ {2,}/g, ' ');
}

/**
 * What the table sees of typed text (CON-TEXT-01, CON-TEXT-02): stripPunctuation, then lowercase.
 * The compose box applies it as the player types and cleanMessage applies it on the server, so the
 * two never disagree.
 */
export function normaliseTyping(text: string): string {
  return stripPunctuation(text).toLowerCase();
}

/**
 * The final cleaning pass for a message (CON-TEXT-03 to CON-TEXT-06). In order:
 * (a) delete lone surrogates, then control characters U+0000 to U+0008, U+000B to U+001F and U+007F;
 * (b) apply normaliseTyping (stripPunctuation, then lowercase);
 * (c) replace each run of whitespace with one space;
 * (d) trim;
 * (e) keep the first `max` Unicode code points (a cut never splits a surrogate pair);
 * (f) trim again, so a cut on a space leaves no trailing space.
 * Throws a RangeError when `max` is not a non-negative integer (CON-TEXT-05).
 */
export function cleanMessage(text: string, max: number): string {
  if (!Number.isInteger(max) || max < 0) {
    throw new RangeError(`max must be a non-negative integer, got ${String(max)}`);
  }
  const withoutLoneSurrogates = text.replace(
    /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
    '',
  );
  const withoutControls = withoutLoneSurrogates.replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '');
  const collapsed = normaliseTyping(withoutControls).replace(/\s+/gu, ' ').trim();
  return Array.from(collapsed).slice(0, max).join('').trim();
}

// ---------------------------------------------------------------------------
// Wire and snapshot types (CON-TYPE-01, CON-TYPE-03, CON-TYPE-07, CON-SNAP-01, CON-PRIV-02)
// Source: build/04-protocol-and-state.md sections 2, 3, 4, 5 and 6, and the snapshot
// types of the 01-contracts design. Every union is discriminated on the string field `t`.
// ---------------------------------------------------------------------------

/** Supporting types of PublicState and PrivateState (build/04 section 6). */

export interface Reveal {
  seat: number;
  text: string | null;
  /** Struck by the Narrator. */
  blocked: boolean;
  /** Nothing was sent. */
  passed: boolean;
  /** Reserved field; always null in this version. */
  pointAt: number | null;
  /** Server milliseconds. */
  at: number;
  /** This message answers that seat's message. */
  challengeTo?: number;
}

export interface ChallengeState {
  stage: 'call' | 'grant' | 'speaking';
  holderSeat: number;
  hands: number[];
  challengerSeat: number | null;
  endsAt: number;
}

export interface StatusVoteState {
  hands: number[];
  eligible: number;
  required: number;
  resolved: boolean;
  approved: boolean | null;
}

export interface StatusReport {
  day: number;
  hunters: number;
  infiltrators: number;
}

export interface IcebreakerState {
  /** Null while the Narrator is choosing the question. */
  question: string | null;
}

export interface HandCount {
  seat: number;
  voters: number[];
}

export interface VoteRecord {
  voterSeat: number;
  targetSeat: number | null;
}

export interface VoteResult {
  votes: VoteRecord[];
  eliminatedSeat: number | null;
  tie: boolean;
}

export interface AccusationTally {
  seat: number;
  accusers: number[];
  eligible: number;
  onTrial: boolean;
}

export interface AccusationResult {
  tallies: AccusationTally[];
  suspects: number[];
}

export interface FinalReveal {
  seat: number;
  codename: string;
  role: Role;
  isAI: boolean;
  alive: boolean;
}

export interface LobbyPlayer {
  id: string;
  name: string;
  isHost: boolean;
  connected: boolean;
}

/** Provider-qualified configured model id. */
export interface AiModelOption {
  id: string;
  label: string;
}

export interface Gesture {
  fromSeat: number;
  /** Includes `point`, which only appears in the private AI transcript. */
  kind: GestureKind;
  targetSeat: number | null;
  at: number;
}

export interface BlackoutSignal {
  fromSeat: number;
  targetSeat: number | null;
  at: number;
}

export interface Examination {
  seat: number;
  team: Team;
  blackout: number;
}

/** One seat as shown to everyone. `revealedRole` is null until game over. */
export interface PublicPlayer {
  seat: number;
  codename: string;
  look: Look;
  alive: boolean;
  revealedRole: Role | null;
  eliminatedBy: 'blackout' | 'vote' | null;
}

/** Table state every recipient receives (build/04 section 4). */
export interface PublicState {
  roomCode: string;
  phase: Phase;
  dayNumber: number;
  statusReportsRemaining: number;
  statusVote: StatusVoteState | null;
  latestStatusReport: StatusReport | null;
  players: PublicPlayer[];
  phaseEndsAt: number | null;
  currentSpeakerSeat: number | null;
  turnEndsAt: number | null;
  upcomingSpeakers: number[];
  discussionRound: number;
  blackoutRound: number;
  icebreaker: IcebreakerState | null;
  challenge: ChallengeState | null;
  challengesUsed: number[];
  lastReveal: Reveal | null;
  reviewing: boolean;
  voteCandidateSeat: number | null;
  hands: HandCount[];
  handsUp: boolean;
  suspects: number[];
  accusationsRevealed: boolean;
  /** Set as soon as the win is decided (the lights-on and result states already carry it), as in G. */
  winner: Team | null;
  /** Every role, only in `game_over`. The key is absent in every other phase (G game.ts publicState). */
  finalPlayers?: FinalReveal[];
  accusationResult: AccusationResult | null;
  voteResult: VoteResult | null;
  config: GameConfig;
  /** Server clock when the state was built. */
  serverNow: number;
}

/** The authenticated recipient's allowed data (build/04 section 5). */
export interface PrivateState {
  yourSeat: number | null;
  role: Role | null;
  partnerCount: number;
  blackoutPartners: number[];
  examinations: Examination[];
  submitted: boolean;
  sentText: string | null;
  yourAccusations: number[];
  yourVote: number | null;
  statusVoteRaised: boolean;
  blackoutTarget: number | null;
  isMastermind: boolean;
  blackoutMastermindSeat: number | null;
  blackoutSignals: BlackoutSignal[];
  challengeRaised: boolean;
  challengeChoice: number | 'keep' | null;
  canAct: boolean;
}

/**
 * The private state of a recipient with no seat (CON-PRIV-02). Frozen, so a caller that
 * needs a changed copy spreads it into a new object.
 */
export const EMPTY_PRIVATE_STATE: Readonly<PrivateState> = deepFreeze<PrivateState>({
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

/**
 * Client to server frames (build/04 section 2). Every frame is validated with strict
 * schemas, so unknown keys are refused. `say.pointAt` and `gesture.targetSeat` are reserved:
 * they are validated and then discarded before routing.
 */
export type ClientMessage =
  | { t: 'create'; name: string; playerId?: string }
  | { t: 'join'; roomCode: string; name: string; playerId?: string; reconnectToken?: string }
  | { t: 'config'; config: Partial<GameConfig> }
  | { t: 'start' }
  | { t: 'say'; text: string; auto?: boolean; pointAt?: number | null }
  | { t: 'accuse'; targetSeat: number; accused: boolean }
  | { t: 'vote'; targetSeat: number | null }
  | { t: 'status_vote'; raised: boolean }
  | { t: 'blackout'; targetSeat: number | null }
  | { t: 'gesture'; kind: ClientGestureKind; targetSeat?: number | null }
  | { t: 'challenge'; raised: boolean }
  | { t: 'grant'; seat: number | null }
  | { t: 'again' }
  | { t: 'end_game' }
  | { t: 'ping' };

/** Server to client frames (build/04 section 3). */
export type ServerMessage =
  | { t: 'welcome'; playerId: string; roomCode: string; reconnectToken: string }
  | {
      t: 'lobby';
      roomCode: string;
      players: LobbyPlayer[];
      config: GameConfig;
      youAreHost: boolean;
      llmMode: 'live' | 'mock';
      models: AiModelOption[];
      phase?: Phase;
    }
  | { t: 'state'; pub: PublicState; priv: PrivateState }
  | { t: 'reveal'; reveal: Reveal }
  | { t: 'gesture'; gesture: Gesture }
  | { t: 'blackout_signal'; signal: BlackoutSignal }
  | { t: 'narration'; text: string; kind: NarrationKind }
  | { t: 'notice'; text: string; level: NoticeLevel }
  | { t: 'accusations'; result: AccusationResult }
  | { t: 'votes'; result: VoteResult }
  | { t: 'game_over'; winner: Team; players: FinalReveal[] }
  | { t: 'error'; message: string }
  | { t: 'pong'; now: number };

/** One seat inside TableSnapshot. Holds hidden facts (role, isAI); server-side input only. */
export interface SnapshotSeat {
  seat: number;
  codename: string;
  look: Look;
  alive: boolean;
  eliminatedBy: 'blackout' | 'vote' | null;
  role: Role;
  isAI: boolean;
  /** Public player id; null for AI seats. */
  humanId: string | null;
}

/**
 * Server-side input only (CON-SNAP-01). Holds hidden facts and credentials, so it is never
 * sent to any client. Projections build the wire types from it.
 */
export interface TableSnapshot {
  roomCode: string;
  phase: Phase;
  dayNumber: number;
  statusReportsRemaining: number;
  config: GameConfig;
  seats: SnapshotSeat[];
  phaseEndsAt: number | null;
  turn: {
    speakerSeat: number;
    endsAt: number;
    open: boolean;
    /** The text queued for screening: explicit sends, settled drafts and the AI's answer. Never shown to the speaker. */
    pendingText: string | null;
    /**
     * The text of the speaker's last explicit send, or null (G `sentText`). It is the only text the speaker's private
     * `submitted` and `sentText` show, so a draft that settled or the buzzer rule never makes the box read "Sent".
     */
    sentText?: string | null;
  } | null;
  upcomingSpeakers: number[];
  discussionRound: number;
  blackoutRound: number;
  statusVote: {
    raisedSeats: number[];
    eligible: number;
    required: number;
    open: boolean;
    resolved: boolean;
    approved: boolean | null;
  } | null;
  latestStatusReport: StatusReport | null;
  icebreaker: IcebreakerState | null;
  challenge: {
    stage: 'call' | 'grant' | 'speaking';
    holderSeat: number;
    raisedSeats: number[];
    challengerSeat: number | null;
    endsAt: number;
    holderChoice: number | 'keep' | null;
  } | null;
  /** Hands raised while the message is typed (private). */
  earlyChallengeHands: number[];
  challengesUsed: number[];
  lastReveal: Reveal | null;
  reviewing: boolean;
  accusationMarks: { accuserSeat: number; targetSeat: number }[];
  accusationsRevealed: boolean;
  accusationResult: AccusationResult | null;
  suspects: number[];
  vote: {
    candidateSeat: number | null;
    hands: HandCount[];
    handsUp: boolean;
    ballots: VoteRecord[];
    result: VoteResult | null;
  };
  mastermindSeat: number | null;
  /** Infiltrators' latest picks this blackout. */
  blackoutPicks: BlackoutSignal[];
  /** Guardian shield and Examiner pick. */
  powerTargets: { seat: number; targetSeat: number | null }[];
  examinations: { examinerSeat: number; seat: number; team: Team; blackout: number }[];
  winner: Team | null;
}

/**
 * Server-side input only (CON-SNAP-01). Holds hidden facts and credentials, so it is never
 * sent to any client. Projections build the wire types from it.
 */
export interface LobbySnapshot {
  roomCode: string;
  config: GameConfig;
  llmMode: 'live' | 'mock';
  models: AiModelOption[];
  phase: Phase;
  /** Join order. */
  members: {
    id: string;
    name: string;
    isHost: boolean;
    connected: boolean;
    accountId: string;
    reconnectToken: string;
  }[];
}
