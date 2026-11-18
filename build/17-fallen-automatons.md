# 17 — Fallen automatons on the bunker floor

## Kiro implementation scope

Three wrecked automatons lie on the floor of the bunker in every game of up to 13 seats: set dressing that says machines have died in this room before. They are three poses of the same robot:

- one in the pose it was modelled in;
- one with its arms flung out and its right leg cut off below the knee;
- one with its head gone and both hands cut off.

The models are finished and checked in. They are in `build/assets/runtime/public/models/fallen-automaton/`, listed in `build/assets/SHA256SUMS.txt`, and `npm run dev` / `npm run build` already restore them into `src/client/public/models/fallen-automaton/` (`predev`/`prebuild`). What is missing is the code that loads them and lays them out:

1. A loader module that fetches the three files, shares their materials and places them (sections 1–3).
2. A small `Surfaces` addition so their metal reflects the room and dims with the tube (section 4).
3. The room starts the load and disposes of the result (section 5).
4. Tests, the browser check and the docs (sections 6–8).

Client only. There is no protocol change, no server change and no game-rule change. The robots are not tied to eliminations or to any player. Desktop only. Do not deploy. Do not edit or regenerate the model files, and do not change `build/assets/SHA256SUMS.txt` or `build/assets/README.md`: they are already up to date.

Run `npm ci` first. The working tree has no `node_modules`.

If anything in this project contradicts an assumption here (a group name in `BunkerRoom`, how `Surfaces` builds its reflection, the room or seat constants, how picking works), stop and report instead of guessing.

Done means:
- from the default surveillance camera, at 8 and at 13 seats, all three robots are visible on the floor in the places of section 3, as in `build/assets/reference/fallen-automaton/ingame_security_camera.png`;
- at 14, 15 and 16 seats there are no robots at all (section 5, "Table size");
- their metal reflects the room and goes dull with the tube at blackout, like the racks;
- nothing else in the room, the lighting, the camera or picking changes;
- the files load once each, and a failed load leaves a bare floor and one console warning, never an error on screen or a blocked game;
- typecheck, the whole suite and the browser suite pass.

## 1. The model files

| File | Size | Contents |
| --- | --- | --- |
| `robot_default.gltf` + `.bin` | 52,937 + 969,420 B | The pose the robot was modelled in. |
| `robot_hands_extended.gltf` + `.bin` | 57,266 + 991,908 B | Both arms straight out to the sides, palms down. Left leg straight. **Right leg cut below the knee**: `shin_R` (with `foot_R` under it) lies on the floor beside the thigh, and the thigh ends in `knee_stump_R` (dark socket, snapped rod, torn wires). |
| `robot_headless.gltf` + `.bin` | 57,144 + 969,024 B | **No head**: `neck_stump` (socket, rod, wires) under `torso`. **Both hands cut at the wrist**: `hand_L` and `hand_R` lie on the floor nearby, and the forearms end in `wrist_stump_L` / `wrist_stump_R`. Right arm overhead, left arm along the body, left knee raised, right leg straight. |

Format:
- glTF 2.0, separate `.gltf` (JSON) + `.bin`, one buffer each. No `extensionsUsed`, no `extensionsRequired`, no Draco, no images, no textures, no UVs, no tangents. The project's plain `GLTFLoader` reads them. Do not add a Draco, KTX2 or Meshopt decoder.
- Units are metres and +Y is up. The origin is the centre of the body, on the floor: the lowest vertex is at y = 0. The head points to −X and the robot's left side to −Z. Head to toe is about 3.2 m.
- Seven materials, all `MeshStandardMaterial` after loading, with metallic-roughness factors only and single-sided: `Automaton | worn steel`, `| edge steel`, `| blackened iron`, `| tarnished brass`, `| joints and sockets`, `| dead lenses`, `| old copper wires`. The headless file has six, because `dead lenses` is only in the head.
- About 54,500 triangles for a whole robot, plus about 1,100 per stump.

Node tree. Every part's origin is on its joint, so a part can be turned in place:

```
FallenAutomaton
├─ torso
│  ├─ head                                   (absent in headless)
│  ├─ neck_stump                             (headless only)
│  ├─ upper_arm_L ─ lower_arm_L ─ hand_L     (also upper_arm_R ... hand_R)
│  │                 └─ wrist_stump_L        (headless only, under lower_arm_L / _R)
│  ├─ thigh_L ─ shin_L ─ foot_L              (also thigh_R ... foot_R)
│  └─ knee_stump_R                           (hands_extended only, under thigh_R)
├─ debris                                    (loose bolts, washers and a spanner)
├─ shin_R ─ foot_R                           (hands_extended only: the severed leg)
└─ hand_L, hand_R                            (headless only: the severed hands)
```

The severed pieces hang straight under the root so that they never follow the body. Hiding one of them makes the limb simply missing.

`build/assets/pipeline/fallen-automaton/build.py` regenerates all six files byte for byte from `reference/xiii-room-blender/` in Blender 5.2, and `render.py` renders previews. Neither runs in the game build.

## 2. Scale

`AUTOMATON_SCALE = 0.66` on every robot: a little over 2.1 m head to toe, slightly taller than a person at the table.

## 3. Placement

Room coordinates, as in the scene document §3.1 (x across, z toward the surveillance camera, floor at y = 0). `yaw` turns the robot about +Y in radians (three.js `rotation.y`). At 0 the head points to −X.

| Pose | x | z | yaw | Where it is |
| --- | --- | --- | --- | --- |
| `headless` | −5.8 | −3.8 | 0.45 | Back left, between the table and the left racks |
| `hands_extended` | 5.5 | −3.4 | π − 0.3 | Back right, in front of the tape machines |
| `default` | −5.6 | 4.4 | −0.4 | Front left, near the lockers, the closest to the camera |

These places were measured against every vertex of the placed files:

| Pose | Closest point to the table centre | Margin to the nearest wall |
| --- | --- | --- |
| headless | 5.878 m | 2.55 m |
| hands_extended | 5.562 m | 3.00 m |
| default | 6.154 m | 2.96 m |

Against the hatch frames of `layout.ts` (`seatRadius`, `pointInsideAnyFrame`), every vertex of all three robots is clear at every table of up to 13 seats. Bigger tables push the seat ring out: at 16 seats the seat radius is 5.710 m and a frame corner reaches 6.799 m. There `hands_extended` meets a frame from 14 seats, `headless` from 15 and `default` at 16. The robots are therefore shown only at tables of up to 13 seats, and not at all at 14–16 (section 5). They also lie clear of the floor cables (scene document §3.14) and of the doors, and from the surveillance camera none is hidden behind the seat ring.

## 4. Reflections

The robot's metals (metalness 0.55–0.9) render almost black under the room's lights alone. They need the same room reflection that `Surfaces` gives its own gleaming materials, fading with the tube through `setLight` (scene document §3.3 and §3.18).

Add one public method to `Surfaces`, for example `reflect(material, gleam)`. It does for an outside material exactly what `material()` does for a `gleam` option: set `envMap` to the room environment and `envMapIntensity` to `gleam`, and add it to the list that `setLight` scales. When there is no environment (no real renderer, as in unit tests) it does nothing. Have `material()` use it, so the two paths cannot drift apart.

Use `gleam = 0.9` for all seven robot materials. `Surfaces` must not take ownership of these materials (they are not in its dispose list); the automaton code disposes of them (section 5).

## 5. Loading, placing and disposing

Proposed module: `src/client/scene/fallenAutomatons.ts`. It exports `AUTOMATON_SCALE`, `AUTOMATON_PLACEMENTS` (the table of section 3), `AUTOMATON_MAX_SEATS = 13` and the loader.

- **URL**: `<baseUrl>models/fallen-automaton/robot_<pose>.gltf`, with the same `baseUrl` prefix the room already uses for `textures/bunker/`.
- **Fetching**: through an injectable fetcher, the way `AvatarLoader` takes an `AvatarFetcher`, so tests can feed fake scenes. The default fetcher uses `GLTFLoader.loadAsync`. Fetch each pose once. If a pose is placed twice, `clone()` its scene; clones share geometry and materials.
- **Materials**: keep one material per name across all three files, and replace and dispose of the duplicates. Call `reflect(material, 0.9)` once per kept material. Every mesh gets `castShadow = true` and `receiveShadow = true`.
- **Placing**: one group named `fallen-automatons`. Each robot is at (x, 0, z) with `rotation.y = yaw` and `scale = AUTOMATON_SCALE`, named `automaton-<pose>`. Add the group to the room's `persistent` group: the robots lie on the floor, so they must never be cut away with a wall.
- **When**: the room starts the load from its constructor, in the background, only when it has a real renderer, or when a fetcher was injected (tests). Nothing waits for it. The room, the table and the game are complete without the robots.
- **Table size**: the robots appear only at tables of up to `AUTOMATON_MAX_SEATS` (13) seats.
  - Whenever the room lays out a table for a seat count (`layout`), set the group's `visible` to `count <= 13`. All three show or hide together; none is moved.
  - A load that finishes after a layout takes the current seat count's visibility before it is first drawn, so a 16-seat table never flashes a robot.
  - Before any table is laid out, they are shown.
  - Hidden robots still load. The fetch does not depend on the seat count.
- **Failure**: one `console.warn` naming the fallen automatons. The floor stays bare. No error toast, no exception into the frame loop, no retry loop.
- **Dispose**: `BunkerRoom.dispose()` disposes of the robots' geometries and the shared materials and removes the group. A load that finishes after the room was disposed is disposed of at once and never added, as `AvatarLoader` does with a late avatar.
- **Unchanged**: picking stays character-only (`pickAt` only tests `character.pickables()`), so a robot never blocks a click. Lighting, fog, the CRT pass, the cameras, first person and reduced motion are untouched. The robots are static.

## 6. Tests

Add `tests/scene/fallen-automatons.test.ts`, or split it across files that fit this project's layout.

**The real files**. Read them from `build/assets/runtime/public/models/fallen-automaton/` the way `tests/scene/avatar-reactions.test.ts` reads the avatar GLBs.
- Each file parses, references only its own `.bin`, and has no `extensionsRequired` and no images.
- The node names per pose match section 1. In particular: no `head` in headless; `neck_stump`, `wrist_stump_L` and `wrist_stump_R` there; `hand_L` and `hand_R` are direct children of `FallenAutomaton` in headless; `shin_R` is a direct child of the root and `knee_stump_R` exists in hands_extended.
- Placed with section 2 and 3, every vertex is inside the room with at least 2 m to spare.
- For every supported seat count up to `AUTOMATON_MAX_SEATS`, no placed vertex lies inside any hatch frame. Measure with `seatRadius` and `pointInsideAnyFrame` from `layout.ts`, not a fixed radius, so a future change to the seat layout fails this test.

**Loader, with a fake fetcher**:
- three robots are placed at the coordinates, yaw and scale of section 3;
- materials are shared by name: seven unique materials across all robots, with no duplicates left undisposed;
- every material has the environment and `envMapIntensity` 0.9 when `Surfaces` has one, and `setLight(0.25)` makes it 0.225;
- with no environment, `reflect` leaves the material untouched;
- a rejected fetch leaves the room working, adds nothing and warns once;
- disposing of the room before the fetch resolves disposes of the late scene and adds nothing;
- the robots are inside the `persistent` group, and `pickAt` never returns a seat for a ray that hits only a robot;
- after a layout of 14, 15 or 16 seats the group is hidden, and after a later 8-seat layout it is shown again;
- a load that resolves after a 16-seat layout arrives hidden.

Existing tests keep passing. Rooms built without a renderer must not start a fetch.

## 7. Browser check

1. `npm ci`, then `npm run dev` (assets restore on their own).
2. Open a table with 8 seats and compare the surveillance view with `build/assets/reference/fallen-automaton/ingame_security_camera.png`:
   - default pose front left;
   - headless back left, beyond the left-hand seats;
   - arms-out robot with the cut leg back right.
3. Orbit to each robot and compare with `ingame_default.png`, `ingame_headless.png` and `ingame_hands_extended.png`. The cuts, the severed pieces and the metal reflections should read as they do there.
4. Repeat at 13 seats: no robot touches a hatch or a character. At 14 and at 16 seats there are no robots. Back at 8 seats they return.
5. Trigger a blackout: the robots' metal goes dull with the racks and comes back with the tube.
6. In the network panel the six files load once each. Rename the folder and reload: the floor is bare, the console has one warning and the game plays normally. Then rename it back.

## 8. Docs

- `build/08-3d-scene-and-assets.md`: a new subsection in §3 ("Fallen automatons"), with sections 1–5 of this file, and a line in §3.3 about `reflect`.
- `build/11-decisions-and-release-gates.md`: a decision record. The robots are set dressing in every game of up to 13 seats, not tied to eliminations. At 14–16 seats the larger seat ring leaves no clear floor, so they are left out. They have no textures (flat PBR factors keep them small: 2.95 MB for all three poses). They are loaded in the background and are optional to play.
- `build/10-test-suite.md`: the tests of section 6.
- `build/README.md`: an index row for this file.
