// The shared elimination timeline (build/08 sections 5.4, 6.14, 6.16, 11). The trapdoor, the
// character fall, the vote-out camera shot, and the audio cue schedule all read these numbers, so
// the plea sound ends exactly when the hatch releases. This module imports nothing, so audio can use
// it without loading the 3D scene.

/** The plea: hands up, head shakes, hatch shut. */
export const PLEAD_DURATION_MS = 2_800;
/** Support is lost at the end of the plea. */
export const DROP_DELAY_MS = PLEAD_DURATION_MS;
/** The character's fall down the shaft. */
export const DROP_DURATION_MS = 1_450;
/** The hatch leaves swing open. */
export const HATCH_OPEN_DURATION_MS = 280;
/** The whole vote-out camera shot. */
export const ELIMINATION_DURATION_MS = DROP_DELAY_MS + DROP_DURATION_MS + 700;
/** The character is hidden when its fall ends. */
export const CHARACTER_GONE_MS = DROP_DELAY_MS + DROP_DURATION_MS;
/** The plea sound ends this long before the hatch releases. */
export const PLEA_SOUND_LEAD_MS = 60;
/** The scream starts this long after the hatch cue. */
export const SCREAM_DELAY_MS = 100;
