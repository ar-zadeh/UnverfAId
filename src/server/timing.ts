// Timing module: the fixed durations of build/03-game-rules.md section 19 and the pure timing formulas.
// Source: ENG-RULE-06, ENG-RULE-08 and ENG-SVC-03 of the 02-rules-engine spec; build/03 sections 10, 12 and 19.
// Every function depends only on its arguments. This module imports nothing, reads no clock, no
// random source and no environment variable, and keeps no state between calls, so the lobby, tests
// and later specs can import it without importing the engine.
//
// Scaling (ENG-SVC-03): the Game passes each fixed pause through `pauseMs`. It never scales the
// player-facing clocks (turns, accusations, status and final votes, blackout rounds), the screening
// timeout, the draft-settle delay, or the reaction window width. The comment on each constant says
// which group it belongs to.

const MS_PER_SECOND = 1_000;

/** Intro phase length. A fixed pause: scaled with `pauseMs`. */
export const INTRO_MS = 10_000;

/** Pause after the lights-on announcement. A fixed pause: scaled with `pauseMs`. */
export const LIGHTS_ON_MS = 9_000;

/** Day result, no-trial result and status-vote result display. A fixed pause: scaled with `pauseMs`. */
export const RESULT_MS = 9_000;

/** Accusation display, and the minimum reading time of `readingMs`. A fixed pause: scaled with `pauseMs`. */
export const LINGER_MS = 6_000;

/** `readingMs`: fixed lead added to the per-character reading time. */
export const READ_LEAD_MS = 3_000;

/** `readingMs`: reading time added per character. */
export const READ_MS_PER_CHAR = 50;

/** `readingMs`: longest reading time. */
export const READ_MAX_MS = 20_000;

/** Width of one reaction window. Never scaled. */
export const DAY_GESTURE_WINDOW_MS = 4_000;

/** Longest wait for one AI reaction call. */
export const AI_REACTION_TIMEOUT_MS = 10_000;

/** Chance that an AI considers reacting to a message: it does when `rng() < AI_REACTION_CHANCE`. */
export const AI_REACTION_CHANCE = 0.5;

/** `voteAskMs`: shortest final-vote ask window. The final vote is a player-facing clock: never scaled. */
export const VOTE_ASK_MIN_MS = 8_000;

/** `voteAskMs`: longest final-vote ask window. The final vote is a player-facing clock: never scaled. */
export const VOTE_ASK_MAX_MS = 15_000;

/** How long the raised hands stay on display after an ask window. A fixed pause: scaled with `pauseMs`. */
export const HANDS_MS = 4_500;

/** Cap on the status-vote window (`statusVoteMs`). The status vote is a player-facing clock: never scaled. */
export const STATUS_VOTE_MAX_MS = 15_000;

/** How long after the game starts the Game waits for a generated ice breaker question. Scaled with `pauseMs`. */
export const ICEBREAKER_WAIT_MS = 40_000;

/** Delay before an auto-send draft is screened early. Never scaled. */
export const DRAFT_SETTLE_MS = 1_200;

/** Screening timeout for one Narrator verdict (`MODERATOR_TIMEOUT_MS` in the brief). Never scaled. */
export const MODERATOR_TIMEOUT_MS = 30_000;

/**
 * Reading time of the latest visible message:
 * `min(READ_MAX_MS, max(LINGER_MS, READ_LEAD_MS + READ_MS_PER_CHAR * characters))`.
 * `null` and empty text count as zero characters, so they give the 6,000 ms minimum. A character is a
 * Unicode code point, the unit `cleanMessage` uses for `maxMessageChars`. The caller scales the result
 * with `pauseMs`.
 */
export function readingMs(text: string | null): number {
  const characters = text === null ? 0 : Array.from(text).length;
  return Math.min(READ_MAX_MS, Math.max(LINGER_MS, READ_LEAD_MS + READ_MS_PER_CHAR * characters));
}

/**
 * Ask window per accused in the final vote, with `voteMs = voteSeconds * 1000`:
 * `round(max(min(VOTE_ASK_MIN_MS, voteMs), min(VOTE_ASK_MAX_MS, voteMs / accusedCount)))`.
 * `accusedCount` is at least 1. A vote shorter than `VOTE_ASK_MIN_MS` is never stretched.
 */
export function voteAskMs(accusedCount: number, voteSeconds: number): number {
  const voteMs = voteSeconds * MS_PER_SECOND;
  return Math.round(
    Math.max(Math.min(VOTE_ASK_MIN_MS, voteMs), Math.min(VOTE_ASK_MAX_MS, voteMs / accusedCount)),
  );
}

/** Status-vote window: `min(STATUS_VOTE_MAX_MS, voteSeconds * 1000)`. */
export function statusVoteMs(voteSeconds: number): number {
  return Math.min(STATUS_VOTE_MAX_MS, voteSeconds * MS_PER_SECOND);
}

/** Hands needed to approve a status report: a strict majority of all living players, `floor(eligible / 2) + 1`. */
export function statusRequired(eligible: number): number {
  return Math.floor(eligible / 2) + 1;
}

/** Scales one fixed pause: `round(ms * scale)`. The Game passes its `pauseScale` (default 1). */
export function pauseMs(ms: number, scale: number): number {
  return Math.round(ms * scale);
}
