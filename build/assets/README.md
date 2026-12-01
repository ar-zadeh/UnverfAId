# Rebuild assets

Every binary file the game needs, plus the art it was designed from and the
scripts that produced the characters and the Blender room. With this folder and
the other documents in `docs/build/` a clean machine has no missing file.

Everything the game serves at runtime is under `runtime/`, laid out exactly as
it sits in the repository, so restoring it is two copies. `SHA256SUMS.txt`
lists a hash for every file here (`sha256sum -c SHA256SUMS.txt` from this
folder).

## Restore into a project

From the repository root:

```bash
mkdir -p src/client/public src/client/assets
cp -r docs/build/assets/runtime/public/.        src/client/public/
cp -r docs/build/assets/runtime/client-assets/. src/client/assets/
```

`runtime/public/` is served from the site root through Vite's public folder (the
code builds URLs with `import.meta.env.BASE_URL`). `runtime/client-assets/` is
imported by the code with `new URL('./assets/...', import.meta.url)`, or by CSS
and HTML as `./assets/...`, so Vite hashes and bundles those files.

## runtime/public (served as static files)

| Path | Files | Used by |
| --- | --- | --- |
| `models/realistic/male-characters/` | `Business_Male_01`, `Male_Adult_03`, `_04`, `_05`, `_10`, `_12`, `_13`, `_17` (`.glb`) | `scene/characterAssets.ts` loads them with `?v=2`; the `?v=2` busts caches after the re-export. |
| `models/realistic/female-characters/` | `Business_Female_01`, `_02`, `Female_Adult_03`, `_04`, `_06`, `_08`, `_14`, `Female_Party_02` (`.glb`) | Same list, same loader. |
| `models/realistic/LICENSE.txt` | MIT licence of the Microsoft Rocketbox source avatars | Ship it with the models. |
| `textures/bunker/` | `concrete_wall_006`, `damaged_concrete_floor`, `metal_plate_02`, each as `_diff.jpg`, `_nor_gl.jpg`, `_arm.jpg`, plus `LICENSE.txt` | `scene/roomSurfaces.ts` loads `textures/bunker/<name>_<map>.jpg`. Poly Haven, CC0, 1K. |
| `voice-credits.txt` | Attribution text for the pleading voices (CC BY 4.0) | Reachable from Settings; must ship. |
| `cards/` | `hunter`, `guardian`, `infiltrator`, `mastermind` as `.webp` (640×960) and `<key>-sign.webp` (160×160 emblem) | `roleCards.ts` (build/14): the dealt identity card and the role chip. Made by `pipeline/role-cards/`. |
| `models/fallen-automaton/` | `robot_default`, `robot_hands_extended`, `robot_headless`, each a `.gltf` with its own `.bin` (about 1 MB per pose, 2.95 MB in all) | The three wrecked automatons on the bunker floor (build/17). Separate glTF, no Draco, no textures (flat PBR factors). Made by `pipeline/fallen-automaton/`. |
| `modes/` | `ai-in-disguise.webp`, `humans-in-disguise.webp` (480×720) | The two game-mode cards on the New game screen (build/18). Made by `pipeline/game-modes/`. |

The 16 GLBs are self-contained (textures embedded), about 3–6 MB each and 72 MB
in all. Each is a Rocketbox avatar converted by
`pipeline/character-conversion/build_realistic_characters.py` (see below).
Which avatar sits in which seat, how it is fitted and which mesh is the mouth or
the eyes is in [the scene document](../08-3d-scene-and-assets.md) §6.

## runtime/client-assets (bundled by Vite)

| File | Role |
| --- | --- |
| `logo.png` | The unverifAId stamp logo on the main menu (634×207, transparent background). Made by `pipeline/logo/`. |
| `logo-icon.png` | Favicon and the HUD mark (128×128, shown 28×28). Made by `pipeline/logo/`. |
| `menu-room.png` | Landing-page background (1586×992), CSS `.room-art`. |
| `theme-preview-room.jpg` | The room with the interface hidden (640×400), behind the three previews in the look picker (build/13 section 4.1). |
| `practice-room.jpg` | The bunker with the round table, behind the practice tutorial's cards (`tutorial.css`, build/12). |
| `menu-room.svg`, `table.svg` | Vector versions of the menu room and the table; kept as sources. |
| `menu-horror-thriller.mp3` | Menu and lobby music loop (`audio.ts`). |
| `freesound_community-male-voice-screaming-loudly-6147.mp3`, `freesound_community-girl_scream-6465.mp3` | Fall screams, voices `male` and `female` (`audio.ts`). |
| `plead-male.mp3`, `plead-female.mp3` | Pleading before a fall (`audio.ts`). Credits in `voice-credits.txt`. |
| `hatch-opening.wav` | Trapdoor opening cue (`audio.ts`). Built from `tanweraman-grave-yard-iron-gate-opening-392362.mp3`; the recipe is in `hatch-opening-SOURCE.txt`. |
| `night-gunshot.mp3`, `night-electrocution.mp3` | Blackout elimination sounds (`audio.ts`). |
| `*-LICENSE.txt`, `*-SOURCE.txt` | Source and licence record for each group of sounds. |
| `fall-scream-male.mp3`, `fall-scream-female.mp3`, `tanweraman-grave-yard-iron-gate-opening-392362.mp3` | Not loaded by the code today. They are the earlier fall screams and the original gate recording that `hatch-opening.wav` was cut from. Keep them to regenerate or swap the cue. |
| `tutorial-voice/` | The practice tutorial's narration: 26 `<card>-<hash>.mp3` clips and `manifest.json` (text, file and word timings per clip), loaded by `tutorialVoice.ts`. One clip per card, except the speaker card, which names the interface look's colours and has one clip per look (`speaker@lamplight`, `speaker@crimson`, `speaker@phosphor`, stored as `speaker.<look>-<hash>.mp3`). `npm run voice:tutorial -- --dry-run` lists what a recording run would record and how many characters it would use. Recorded with ElevenLabs by `scripts/tutorial-voice.ts`, which writes to `src/client/assets/tutorial-voice/`; after a re-recording, copy that folder back here and update the hashes. Without it the tutorial plays silently. |

If a sound is missing the game stays silent for it; if a model is missing the
procedural figure is used (a missing automaton leaves the floor bare); if a texture is missing the room falls back to flat
concrete and steel. Nothing blocks play, but the credits file blocks release.

## reference (art the game was designed from; not loaded at runtime)

| Folder | What it is |
| --- | --- |
| `environment-photos/` | The four views of the gothic card room that set the mood: `ChatGPT Image...png` is the main view; the three `exec-*.png` are from the door side (`exec-38ee…`), the fireplace wall (`exec-90e9…`) and the window wall (`exec-d509…`). They are mutually inconsistent AI images; priority is main, window, fireplace, door. The `Victorian room` text in client §14.1 and `menu-room.png` come from these. |
| `xiii-room-blender/` | `The XIII Room - high fidelity - 2.blend` (the last of the early Blender scenes; Blender 5.x) and its render. A concept scene, not the in-game bunker. The in-game room is generated in code (scene document §3). Earlier iterations (`The XIII Room.blend`, `- detailed`, `- high fidelity`) stay in the working tree only. |
| `characters/` | Contact sheets and in-game captures of the cast: bodies, men's and women's faces, the wardrobe, the cast at the table and in first person. Use them to check an avatar conversion by eye. |
| `hud-and-mockups/` | Five early HUD mock-ups (cyberpunk, retro mainframe, Victorian XIII room, modern WebGL, first-person diegetic) and the "hover actions" layout concept that the shipped table-anchored actions follow. |
| `role-cards/` | The four illustrated role cards, 1024×1536 PNG (`01-hunters`, `02-guardian`, `03-infiltrator`, `04-mastermind`), with "unverifAId" at the top. The source of `runtime/public/cards/`. There is no Examiner card. `original/` holds the same four paintings as first made, with the old name "AI AGAINST HUMANITY"; `pipeline/role-cards/patch_card_title.py` makes the cards above from them. |
| `fallen-automaton/` | How the three wrecked automatons should look (build/17): `ingame_security_camera.png` (the default camera, eight seats, day lighting), `ingame_top.png` (floor plan), one close-up per pose (`ingame_default.png`, `ingame_headless.png`, `ingame_hands_extended.png`), and `poses_vs_original_top.jpg` (Cycles render of the three exports beside the original collection). |
| `game-modes/` | The two game-mode portraits, 1024×1536 PNG: `ai-in-disguise.png` (a machine wearing a human face, two humans arguing at the table behind) and `humans-in-disguise.png` (a human putting on a robot mask, two robots arguing behind). The source of `runtime/public/modes/`. |
| `logo/` | `unverifAId-logo-source.png` (681×318): the red rubber-stamp word "unverifAId" with a cream "AI", in a rough stamp frame, slightly rotated, on a near-black background. The source of `runtime/client-assets/logo.png` and `logo-icon.png`. |

## pipeline (how the binaries were made)

| Folder | Contents |
| --- | --- |
| `character-conversion/` | `build_realistic_characters.py` (Blender background script that turns Rocketbox FBX avatars into the 16 GLBs: scale, rig mapping, eyes, hair, export), `build_character_wardrobe.py` (outfit variants), `inspect_character.py` (dump a rig), `realistic-characters-SOURCES.txt` and `character-wardrobe-SOURCES.txt` (where each avatar came from), `realistic-characters-provenance.json` (source revision, hashes and conversion record). |
| `room-blender-v4/` | The modular headless Blender pipeline for the XIII room: `SPEC.md`, `build_all.py`, `harness.py`, the `mod_*.py` modules, `rb_*.py`/`rbm_*.py` helpers, `calib/` camera solutions and `tools/` (including `fetch_polyhaven.py`). 120 small files, about 1.5 MB. |
| `role-cards/` | `patch_card_title.py`: Pillow and NumPy script that rewrites the name line of `reference/role-cards/original/*.png` into `reference/role-cards/*.png`: it rebuilds the paper under the old letters (smooth light from the surrounding paper, grain from a clean strip of the same card) and sets "unverifAId" in the fitted face, weight, size, letter-spacing, baseline and ink colour of the old line. The faces are in `fonts/`: Montserrat for the Hunter, Infiltrator and Mastermind cards, EB Garamond for the Guardian card, both SIL Open Font License (`fonts/*-OFL.txt`). `export_role_cards.py`: Pillow script that writes the eight web files in `runtime/public/cards/` from `reference/role-cards/` (emblem crop centres are in the script). Run them in that order; the `-sign` crops do not change, because the name line is outside them. With Pillow 12.3 and NumPy 1.26 the output matches the shipped files byte for byte. |
| `fallen-automaton/` | `build.py`: Blender 5.2 background script (`blender -b --factory-startup --python build.py`) that appends the hidden `Fallen Automaton` collection (183 objects) from `reference/xiii-room-blender/`, never saving that file. It lightly decimates dense primitives, merges the objects into jointed body parts, poses and cuts the three variants and exports the six files in `runtime/public/models/fallen-automaton/` byte for byte. `render.py` renders Cycles previews of the exports next to the original. Output goes to `./out` (or `AUTOMATON_OUT`). |
| `game-modes/` | `export_mode_cards.py`: Pillow script that writes the two files in `runtime/public/modes/` from `reference/game-modes/` (480×720 WebP, quality 82, method 6); its output matches the shipped files byte for byte. |
| `logo/` | `export_logo.py`: Pillow and NumPy script that writes `logo.png` (the stamp with the near-black background cut out to transparency, keeping the rough edges and the specks inside the letters) and `logo-icon.png` (128×128: the cream "AI" on a near-black tile in a rough red frame) into `runtime/client-assets/` from `reference/logo/`. With Pillow 12.3 and NumPy 1.26 its output matches the shipped files byte for byte. |

Not copied, on purpose:

- Rocketbox source avatars. Download them from
  `github.com/microsoft/Microsoft-Rocketbox` at revision
  `0943055db6ec570bcef9f2c8b41c9e5467c808f9`; the provenance JSON lists each
  file and hash. The 16 GLBs here are already the finished result, so this is
  only needed to change a character.
- `room_build/v4/assets` (about 1.2 GB of Poly Haven models and textures).
  `pipeline/room-blender-v4/tools/fetch_polyhaven.py` downloads them again.
- Unused earlier character sets (`female-characters/`, `male-characters/` and
  `universal-base-character/` under `src/client/public/models/`) and the
  Universal Base Characters pack. The game no longer loads them.
- Trailer, recordings and scratch folders.

## Licences to carry

| Group | Licence | Obligation |
| --- | --- | --- |
| Character GLBs | MIT (Microsoft Rocketbox) | Keep `models/realistic/LICENSE.txt`. |
| Bunker textures | CC0 (Poly Haven) | None; keep the record. |
| Fallen automaton glTFs | Made from the project's own concept scene (`reference/xiii-room-blender/`) | None. |
| Card fonts (`pipeline/role-cards/fonts/`) | SIL Open Font License 1.1 (Montserrat, EB Garamond) | Keep the `*-OFL.txt` files with the fonts. Only the build script uses them; the game does not ship them. |
| Pleading voices | CC BY 4.0 | Credit in `voice-credits.txt`. |
| Other sounds | See each `*-LICENSE.txt` / `*-SOURCE.txt` | Follow the file. |
| `hatch-opening.wav` | Cut from a recording the user supplied | Confirm terms before a public release. |
| `menu-room.png`, `environment-photos/`, mock-ups | AI-generated images | Check the generator's terms before commercial use. |
| unverifAId logo (`reference/logo/`, `logo.png`, `logo-icon.png`) | Art supplied by the project owner | Record where it came from and its terms before a public release. |
