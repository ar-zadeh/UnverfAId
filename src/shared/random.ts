/** Smallest seed accepted by mulberry32 (signed 32-bit integer minimum). */
export const MIN_SEED = -2_147_483_648;
/** Largest seed accepted by mulberry32 (unsigned 32-bit integer maximum). */
export const MAX_SEED = 4_294_967_295;

function formatSeed(seed: number): string {
  return Object.is(seed, -0) ? '-0' : String(seed);
}

/**
 * Creates a deterministic Seeded_RNG (mulberry32). The returned function takes no
 * arguments and returns one number in [0, 1) per call. Each factory call owns its
 * own state, so instances do not affect each other.
 *
 * Throws RangeError('Invalid seed: ...') for NaN, +/-Infinity, non-integers, and
 * integers outside [MIN_SEED, MAX_SEED].
 */
export function mulberry32(seed: number): () => number {
  if (!Number.isInteger(seed) || seed < MIN_SEED || seed > MAX_SEED) {
    throw new RangeError(`Invalid seed: ${formatSeed(seed)}`);
  }

  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
