# 21 — The plea's hands rise in front of the chest

## Kiro implementation scope

The owner reported a bug in the vote-out, in their words: "The hands are supposed to come up in front of the chest in a begging gesture. Instead the hands go INTO the character's body: the arms swing inward and the hands sink into the torso."

The cause. `AvatarRig.applyFall` turns every bone by `rest × Euler(x, y, z, 'YXZ')` from `fallBoneEulers`, so the plea's `shoulder`, `out`, `twist`, `elbow` and `wrist` angles turn about each bone's local axes. The supplied Rocketbox rigs (one skeleton for the 8 male avatars, one for the 8 female ones) bind `upperarm_l` with +90° and `upperarm_r` with −90° about y, so the upper arm's local x points backward on the left arm and forward on the right. A positive `shoulder` therefore swings the arm sideways toward the body's midline instead of forward, and the 95° `elbow` folds the forearm across the chest. On the bind skeleton, the old plea put the left elbow at x ≈ 0.02 m (inside the chest, which is about 0.19 m wide each side), the left wrist at x ≈ −0.2 m on the character's right side, and the forearms 12 to 15 cm deep inside the torso and through each other. The relaxed stance, the talking gestures and the thumbs reaction never had this problem, because they aim the arm bones along character-space directions with `aimBone`.

The changes:

1. **The plea's arms are keyed as directions** (section 1): `PLEAD_ARM_KEYS` in `fallAnimation.ts`, aimed with `aimBone` on the rig.
2. **The hand-off into the fall starts from the arms' actual rotation** (section 2).
3. **The fallback figure** follows its own plea directions (section 3).

The timing does not change: `PLEAD_DURATION_MS` = `DROP_DELAY_MS` = 2800, the 280 ms hatch, the sounds, the 420 ms bridge, the 250 ms blend-in, and Reduce motion (no plea) all stay as they are. The chest lean and the head shake (`PLEAD_CLIP` chest and head channels) are unchanged. The fall clips are unchanged. The decision is D-29 in [the ledger](11-decisions-and-release-gates.md); build/08 §6.14 holds the full keys.

**Do not run anything.** No tests, no type check, no build, no dev server, no browser suite, no game of any size (`.kiro/steering/no-checks.md`). Edit the tests that the change makes wrong and add the tests of section 4, but do not run them.

The user will check by hand that, on male and female avatars of every build:
- the hands come up in front of the chest, close together with the palms facing, and pump three times;
- no hand or forearm passes through the torso, the head or the other arm;
- the arms carry on into each of the five falls without a snap at the moment the hatch opens;
- the fallback figure (no avatar loaded) shows the same gesture.

## 1. The plea's arms as directions

`PLEAD_CLIP` keeps only `chestPitch`, `chestYaw`, `head`, `headYaw` and `headRoll`. The arm channels are 0 through the plea.

`PLEAD_ARM_KEYS` has one key per `PLEAD_TIMES` entry. Each key gives unnormalised directions for the character's **left** arm, and the right arm mirrors x:
- `upper`: shoulder to elbow;
- `lower`: elbow to wrist;
- `hand`: wrist to the middle knuckle (`middle_01`);
- `handAim`: 0 keeps the wrist as it is at rest, 1 points the hand along `hand`;
- `figure`: the fallback figure's one-piece arm.

The directions are in chest space: character space (+x the character's left, +y up, +z forward) turned by the chest's rotation away from its rest (`spine_03` in the root's frame, measured in `prepare()`). So the hands stay in front of the chest while it bows up to 12°.

| Key | Times (× 2.8 s) | upper | lower | hand | handAim | figure |
| --- | --- | --- | --- | --- | --- | --- |
| rest | 0 | (0.2, −1, 0.08) | (0.08, −1, 0.16) | (0.08, −1, 0.16) | 0 | (0.25, −1, 0.15) |
| rise | 0.1 | (0.29, −1, 0.45) | (0.04, −0.45, 0.9) | (0.02, −0.3, 0.95) | 0.5 | (0.1, −0.5, 0.86) |
| up | 0.22, 0.44, 0.66, 0.88 | (0.28, −1, 0.95) | (−0.52, 0.35, 0.78) | (−0.2, 0.7, 0.71) | 1 | (−0.42, 0.12, 0.9) |
| down | 0.34, 0.55, 0.78 | (0.28, −1, 1.03) | (−0.5, 0.16, 0.85) | (−0.2, 0.5, 0.86) | 1 | (−0.4, −0.05, 0.92) |
| last appeal | 1 | (0.28, −1, 0.98) | (−0.5, 0.42, 0.76) | (−0.2, 0.76, 0.65) | 1 | (−0.42, 0.2, 0.88) |

What the keys do:
- The rest key is the relaxed stance (`REST_UPPER_LEFT`, `REST_LOWER_LEFT`, and the figure's `IDLE_LEFT`), so the plea starts exactly where the character stood.
- On the rise the elbows swing forward and out, and the forearms come forward before they turn in, so the hands pass in front of the belly, not through it.
- Hands up: the upper arms point forward and a little out, so the elbows sit ahead of the chest and outside the shoulders. The forearms rise inward and forward. The hands point up and forward and a little inward, with the palms facing each other and a little up.
- Each down key dips the forearms about 11° and pushes the hands a little forward: three pumps, at 952, 1540 and 2184 ms.
- The last appeal lifts the hands a little and holds into support loss.

Each component is a shape-preserving curve (the same `Curve` as the channels), and `samplePleadArms` normalises the sampled vector. Past 2800 ms it holds the last appeal.

On a rig, `AvatarRig.applyFall` skips the arm bones (`PLEAD_ARM_BONES`: `upperarm`, `lowerarm`, `hand` on both sides) in its channel loop during the plea and aims them instead:
1. `aimBone(root, upperarm, lowerarm, upper)`, then `aimBone(root, lowerarm, hand, lower)`, each from its rest, with the directions turned by the chest;
2. `aimBone(root, hand, middle_01, hand)`, then `slerp(hand rest, aimed, handAim)`; a rig without `middle_01` keeps the hand at rest;
3. each of the three bones is `slerp(start, aimed, blend)`, like every other fall bone.

These are the same calls the relaxed stance, the talking gestures and the thumbs reaction use, so the gesture does not depend on how a rig's bones are oriented.

Measured on the supplied meshes (skinned, at 0.1 s steps; a scratch calculation made to choose the keys, not a test run):
- the hands stay at least 4.2 cm apart (female) and 9.7 cm apart (male);
- the forearms stay at least 0.9 cm clear of the torso on Female_Adult_06, the fullest figure, and at least 1.7 cm on every other avatar;
- nothing passes through the head.

Contact is left only in the first 0.1 s: on the fuller figures the relaxed stance already rests the forearms and hands against the hips, and the rise lifts them clear.

Wrist joints, hands up: about (±0.13, 1.24 to 1.29, 0.40) m on the male skeleton and (±0.10, 1.22 to 1.26, 0.31) m on the female one, before the avatar's height scaling. The fullest chest or belly reaches 0.20 m (male) and 0.14 m (female) forward.

## 2. The hand-off into the fall

From support loss, `sampleFallPose` returns `armHandoff` = `smoothstep((elapsed − 2800) / 420)`, 0 through the plea, and `arms`, held at the last appeal. Every plea frame the rig stores the arm bones' final rotations (`pleaEnd`, set to the fall start by `captureFallStart`). From 2800 ms each arm bone first takes its channel rotation as before, then becomes `slerp(pleaEnd, that rotation, armHandoff)` until the handoff reaches 1.

The channel bridge itself is unchanged: the arm channels take off from 0 (the plea's arm channels) into the fall clip at 0.42 s. Support loss therefore moves no arm bone, and the arms then turn smoothly into the fall clip.

## 3. The fallback figure

`fallLimbDirections(pose, arms, handoff)` uses `arms.figureL` and `arms.figureR` through the plea (handoff 0). In the bridge it lerps them toward the channel directions by `armHandoff`. Without `arms` it is the old channel mapping.

The figure's arms pivot at (±0.4, 1.18, 0), 8 cm outside its 0.32 m body capsule. With hands up, the hand spheres sit about 0.53 m forward at chest height (y 1.15 to 1.30), 0.29 to 0.32 m apart. The outer half of each arm clears the capsule. Near the pivot, a straight one-piece arm that reaches inward grazes the capsule by up to 2 cm; the old plea did as well.

## 4. Tests (edit and add, do not run)

`tests/scene/animation.test.ts`:
- The continuity test no longer expects a raised elbow channel at support loss. It checks that the plea's forearms point up at 2800 ms and that `armHandoff` is 0 there, 0.5 at 3010 ms and 1 at 3220 ms.
- The plea has no arm channels. It starts from the resting arm directions and the figure's idle arm, mirrors right from left, and holds the last appeal after support loss.
- Hands up at 616 ms, and three pumps of the forearm between 616 and 2800 ms.
- The fallback figure, from 620 ms to support loss: the hands are in front of the body capsule, above the waist, clear of the head, on their own sides and 0.16 to 0.4 m apart, and the outer half of each arm clears the capsule.
- The fallback figure's hand-off starts from the plea's last figure direction, ends on the channel direction, and never turns more than 0.4 rad in a 16 ms frame.

`tests/scene/avatar-plea.test.ts`, for every supplied avatar (bone transforms from the GLB, through `tests/helpers/avatar-rig.ts`, which `avatar-reactions.test.ts` now shares):
- At 1400 ms, the middle of the plea, and on every 16 ms frame from 624 ms to support loss:
  - the wrist, the knuckles, the thumb tip and the middle fingertip of both hands are ahead of spine_03 by more than the meshes' deepest chest or belly (0.23 m male, 0.16 m female) plus 4 cm;
  - they are above the waist (spine_01) and below the neck;
  - the two hands are at least 4 cm apart and not crossed;
  - the elbows are outside the shoulders, and the palms face each other.
- Through the plea and the bridge, in the forward, left and vertical falls: support loss moves no arm bone (under 0.02 rad), no frame snaps, and after the bridge the arms match a rig that never pleaded.

## 5. Not changed, but noted

The five fall clips turn the arms by the same local-axis channels. Their large `shoulder` angles (100° to 138°) therefore swing the arms sideways across the body on the supplied rigs as well. They were left as they are; fixing them is a separate change.

## 6. Docs

- This document.
- build/08 §6.14: the plea row, the bridge, the plea keyframes with the arm keys, the channel table note and "Applying it".
- build/10: the plea test line.
- build/11: decision D-29.
- `pleading-animation-LICENSE.txt` (runtime/client-assets and its SHA256SUMS line): the provenance names PLEAD_ARM_KEYS.
