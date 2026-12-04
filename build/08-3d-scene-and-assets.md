# 08 — 3D scene and assets

Build a Three.js table inside a concrete bunker with a surveillance aesthetic,
recognizable characters, readable turn indicators, and synchronized elimination
sequences. This is a new-project specification. State visibility, timing,
input, accessibility, and fallback behavior are requirements. Detailed mesh,
shader, helper, and material recipes are a proposed design that Kiro can refine;
they do not require copying any previous implementation.

Use [game rules](03-game-rules.md), [protocol and state](04-protocol-and-state.md),
and [client and HUD](07-client-app-and-hud.md) for integration contracts. The
renderer receives public player data and narrow local presentation instructions,
never the full private game state.

## Kiro implementation scope

Implement `.kiro/specs/06-scene-and-audio/` after `01-contracts` and the
`04-client-hud` adapter are agreed. Follow the
[Kiro implementation workflow](00-kiro-implementation.md). Build a playable
procedural scene before introducing detailed assets.

Give each Kiro task only its relevant sections:

| Task group | Read here | Required result |
| --- | --- | --- |
| Renderer, cameras, picking | §§1–2, 7–8 | Same camera for pixels, labels, picking, and captions; usable fallback scene. |
| Room and props | §3, §9.2 | Deterministic bunker, cut-away walls, Narrator-consistent text, batched materials. |
| Phase presentation | §4 | Public phase/mode/speaker inputs only. |
| Seats and hatches | §5 | Every count 4–16 fits with non-overlapping frames and aligned floor holes. |
| Characters and gestures | §§6.1–6.12, 9 | Unique avatars, fallback parity, independent vote and reaction hands. |
| Eliminations and audio | §§5.4, 6.13–6.16, 11; client §11 | Shared timeline; live-only, idempotent events; correct reduced-motion and cancellation behavior. |
| Integration | §§8, 10, 12–13 | Browser evidence for full-table play, high DPI, failures, and disposal. |

Use one owner for `GameScene` and its HUD adapter. Room art, asset preparation,
and pure animation samplers can run in parallel once interfaces and units are
fixed. Include requirement references and validation in each generated task.
Assets are not work for Kiro. Every GLB, texture, sound and image is supplied in
[assets](assets/README.md), and the Blender conversion scripts are there too;
copy them in. Do not model, generate or download substitutes.

## 1. Overview

### 1.1 How the parts fit

| Object | Built by | Owns |
| --- | --- | --- |
| `GameScene` | `new GameScene(container, { onPick })` in main.ts | `WebGLRenderer`, `CSS2DRenderer`, the `THREE.Scene`, the orbit `camera` with `OrbitControls`, the rendered `view` camera, an `EyeView`, a `CrtPipeline`, a `PhaseLighting`, a `BunkerRoom`, the floor mesh, the accusation-line mesh, one `Character` and one `Trapdoor` per seat, the caption `<div>` |
| `PhaseLighting` | `GameScene` constructor | Ambient, "sun", tube lamp, spotlight and three emergency lights; `scene.background`; `scene.fog` (a `GroundFog`) |
| `BunkerRoom` | `GameScene` constructor, after the lighting | Walls, ceiling, every prop, the table, the seat terminals, the tube fixture, the emergency fixtures, the door light; a `Surfaces` material factory |
| `Character` | `GameScene.setPlayers` when the seating changes | One `THREE.Group` with the fallback figure, the avatar clone once loaded, four CSS2D overlays, a floor ring and the "this is you" marker |
| `Trapdoor` | `GameScene.setPlayers` | Hatch frame, two hinged leaves, an 11 m shaft under the floor |

The scene never sees the private state object. Everything it shows comes from the public players list or from what main.ts passes in: your own seat, and the rings for your own targets and partners.

### 1.2 Units and axes

- Units are metres, `+y` is up, the table centre is the origin. The table top is at `y = 1.01`.
- The room spans `x` from −9.5 to 9.5, `z` from −9 to 9 and `y` from 0 to 5.6.
- The default camera sits on `+z` and looks toward `−z`, at the **back wall** (`z = −9`) with the "control-room" door. The wall at `z = +9` is the **front wall** (behind the default camera), `x = −9.5` is the **left wall**, `x = +9.5` the **right wall** (left and right as seen from the default camera).
- Seat 0 is at `+z`, nearest the default camera. Seat numbers increase toward `−x` (the default camera's left), then `−z`, then `+x`.
- Every character faces the table centre with its local `+z` forward. Its own right hand is on its local `−x`.

### 1.3 Architecture constraints

Separate deterministic math from WebGL and DOM adapters: seat layout, light
presets, avatar ordering, eye direction, and animation samplers can be tested
independently. The scene owns resources; the app decides valid targets and
sends actions. Avatar appearance, animation, lighting, and loading order must
not encode kind, team, or hidden role. Late models preserve current state.
Restoring snapshots does not replay effects. Share elimination timing with
audio instead of duplicating constants.

### 1.4 Libraries

Use the Three.js version pinned in foundation setup; this reference design targets the r185 API family. Addons used: `OrbitControls`, `CSS2DRenderer`/`CSS2DObject`, `GLTFLoader`, `SkeletonUtils.clone`, `BufferGeometryUtils.mergeGeometries`, `EffectComposer`, `RenderPass`, `OutputPass`, `ShaderPass`, `CopyShader`. No other 3D library, no physics, no animation files: every motion is computed in code.

## 2. Renderer, cameras, input and the frame loop

### 2.1 DOM layers

`#scene` is `position: absolute; inset: 0` inside `#game` (`z-index: 0` from theme.css). The `GameScene` constructor appends, in order:

1. the WebGL canvas (`display: block`), which receives all pointer input;
2. the `CSS2DRenderer` element: `position: absolute; top: 0; left: 0; pointer-events: none`. It holds every name tag, bubble, typing bubble and badge, so they stay sharp DOM text even under the CRT effect;
3. the caption `<div>` for first person, `hidden` until used, class `caption <kind>` once shown.

The HUD (`#hud`) is a sibling layer above with `pointer-events: none` except on its panels, so clicks on empty screen reach the canvas. `#crt-overlay` (scanlines and corner shading, section 2.7) covers the scene below the HUD when the CRT setting is on.

### 2.2 Renderer settings

| Setting | Value | Proposed owner |
| --- | --- | --- |
| `WebGLRenderer` options | `antialias: true`, `powerPreference: 'high-performance'` | `src/client/scene/scene.ts` |
| Pixel ratio | `Math.min(window.devicePixelRatio, 2)` | `src/client/scene/scene.ts` |
| Shadows | `shadowMap.enabled = true`, `shadowMap.type = PCFShadowMap` for this reference API; verify against the pinned version. | `src/client/scene/scene.ts` |
| Tone mapping | `ACESFilmicToneMapping`, exposure left at 1 | `src/client/scene/scene.ts` |
| Output colour space | three's default (sRGB). Colours given as hex in code are sRGB and converted to linear by three. | — |
| Background | `scene.background` is a `THREE.Color` owned by `PhaseLighting` and changed every frame | `src/client/scene/lighting.ts` |
| Loop | `renderer.setAnimationLoop(() => this.frame())` | `src/client/scene/scene.ts` |

Shadow casters: the "sun" (directional, 2048² map) and the tube lamp (point light, three's default 512² cube map). No other light casts shadows. Walls, ceiling and most room props do not cast shadows (they only receive them), so the overhead lights shine through the ceiling slab.

### 2.3 The two cameras and the orbit controls

- **`camera`**, the orbit rig: `PerspectiveCamera(48, aspect, 0.1, 100)`, created at `SURVEILLANCE_POSITION`. OrbitControls and the automatic camera move it. It keeps its pose while first person is on, so stepping out returns to it.
- **`view`**, the camera that is actually rendered: `PerspectiveCamera(48, aspect, 0.05, 100)`. Every frame it copies the orbit rig, or blends from it into the player's eyes (section 7.5). Picking, `screenRectOf`, the CRT pass and the label renderer all use `view`.

`OrbitControls(camera, canvas)`:

| Property | Value |
| --- | --- |
| `target` | `SURVEILLANCE_TARGET` = (0, 1.2, −1.5) |
| `enablePan` | `false` (rotate with the left button, zoom with the wheel, three's defaults otherwise) |
| `enableDamping` | `true` (three's default damping factor 0.05) |
| `minDistance` / `maxDistance` | 4 / 18 |
| `maxPolarAngle` | 1.45 rad (83.1°), so the camera cannot go under the floor |
| `'start'` event | `userCameraUntil = now + USER_CAMERA_MS` (25 000 ms): manual input holds off the automatic camera for 25 s |
| `enabled` | set every frame to `!inward && eyes.blend === 0`, so the controls are off while first person is on or gliding |

The starting pose, `SURVEILLANCE_POSITION` = (0, 6.4, 12.6) looking at (0, 1.2, −1.5), is 15.03 m from its target. It is outside the room (beyond the front wall at z = 9) and above the ceiling (5.6), so the room's cut-away rule (section 3.2) hides the front wall and the ceiling and the view looks into the room like a doll's house, with the door and every seat in frame.

### 2.4 Resize and field of view

A `ResizeObserver` on the container calls `resize()`, also called once from the constructor:

```
w = container.clientWidth || 1;  h = container.clientHeight || 1;  a = w / h
camera.aspect = view.aspect = a
fit(fov)   = deg(2·atan(tan(fov/2) / min(1, a)))               // keep the horizontal view on portrait screens
widen(fov) = across = 2·atan(tan(fov/2)·a) + 5°                 // WIDER_DEG = 5, across capped at 170°
             deg(2·atan(tan(across/2) / a))
camera.fov = widen(fit(48));   eyeFov = widen(fit(EYE_FOV = 66))
camera.updateProjectionMatrix(); view.updateProjectionMatrix()
renderer.setSize(w, h); crt.setSize(w, h); labelRenderer.setSize(w, h)
```

`view.fov` is `lerp(camera.fov, eyeFov, t)` each frame, where `t` is the first-person progress. Resulting vertical / horizontal FOVs:

| Aspect | Orbit vertical | Orbit horizontal | Eyes vertical | Eyes horizontal |
| --- | --- | --- | --- | --- |
| 16:9 | 51.90° | 81.72° | 70.73° | 103.20° |
| 16:10 | 52.00° | 75.93° | 70.66° | 97.19° |
| 4:3 | 52.27° | 66.39° | 70.67° | 86.78° |
| 21:9 | 51.84° | 97.18° | 71.16° | 118.15° |

### 2.5 The frame

`frame()`, once per animation frame:

```
dt  = min(0.1, elapsedSeconds)           // supported timer or monotonic frame delta
now = performance.now()
for each character: character.update(dt, now)
for each hatch:     hatch.update(now)
if eliminationFocus and now > eliminationFocus.until: eliminationFocus = null
if selfFocusUntil and now > selfFocusUntil:            // Find me is over
    selfFocusUntil = 0; focusSeat = focusAfter; focusAfter = null

focusSeat' = eliminationFocus?.seat ?? focusSeat
focus      = character(focusSeat') if it is alive, or if an elimination focus is running; else null
resting    = character(restingLitSeat) if it exists and is alive
lit        = focus ?? resting
spotPoint  = eliminationFocus ? (lit.x, 0.2, lit.z) : lit.chestWorld()     // chest = local (0, 1.1, 0)
lighting.update(dt, now, lit ? spotPoint : null, reducedMotion)

automatic orbit camera                     // section 7.1
controls.update()
updateView(dt, now, focus)                 // first-person blend, section 7.5
room.update(dt, now, view.position, reducedMotion)
if preferences.crt: crt.render(dt) else renderer.render(scene, view)
labelRenderer.render(scene, view)
renderCaption()                            // section 7.5
```

`preferences.crt` and `preferences.reducedMotion` are read live every frame, so the settings dialog takes effect at once.

### 2.6 Picking, hover and the cursor

Clicking a character is how a player targets someone in the blackout and accuses in `day_accuse`. The scene only reports the click; main.ts decides which seats are clickable (`setSelectable`) and what a click means (`onPick`), see [07 §6.3](07-client-app-and-hud.md).

- **`pick(ev)`**: pointer position to normalised device coordinates from the canvas rectangle, `raycaster.setFromCamera(pointer, view)`, then `raycaster.intersectObjects(meshes, false)` over the `pickables` of every character that is alive and visible. In first person (`eyes.blend > 0`) your own character is skipped unless it is itself selectable (the Guardian may Shield themselves). The first hit's `object.userData.seat` is the result. Pickables are the fallback figure's body, head, upper-arm and leg meshes (not its hand spheres or eyes) and, once loaded, every mesh of the avatar (skinned meshes are ray-tested in their posed shape). Remove hidden fallback meshes from the active pick list, or use a deliberate hit proxy; hidden geometry must not accidentally change target size.
- **Click vs drag**: `pointerdown` stores the press position (and in first person captures the pointer so a drag keeps turning over HUD panels). `pointerup` fires `events.onPick(seat)` only if the pointer moved at most `CLICK_SLOP_PX` = 6 px since the press and the hit seat is in the selectable set.
- **Hover**: `pointermove` (when not a first-person drag) picks and highlights the seat only if it is selectable; `pointerleave` clears it. A highlighted character's tracked materials glow white (`emissive` 0xffffff, `emissiveIntensity` 0.35). Use material highlighting for hover.
- **Cursor** on the canvas: `pointer` over a selectable character; otherwise `default` while some seats are selectable, `grab` when none are.
- `setSelectable(seats)` also clears the hover if the hovered seat stopped being selectable.

### 2.7 The CRT effect

The "CRT screen" setting (`preferences.crt`, default **on**, stored in `aah.preferences`; Settings row `#settings-crt`) gives the picture the look of a surveillance monitor. On a device without a graphics card it is always off (D-12, `gpu.ts`): the App passes `crt: false` to the scene and does not set `html.crt-on`. Two independent parts:

1. **`CrtPipeline`** renders the 3D scene small and grades it:
   - An `EffectComposer` built on `new WebGLRenderTarget(1, 1, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, samples: 4 })`. Linear filtering enlarges the picture smoothly, so edges and colour gradients do not show square pixels. The composer clones the target for its second buffer, so both buffers get the same filtering and samples.
   - Passes in order: `RenderPass(scene, view)`, `OutputPass()` (tone mapping and sRGB come first because the palette and dither work on display colours), `ShaderPass(CrtShader)`, `ShaderPass(CopyShader)` to the screen.
   - `setSize(w, h)` uses `internalSize(w, h)`: `scale = min(1, SCAN_LINES / min(w, h))` with `SCAN_LINES = 720`, size `max(1, round(w·scale)) × max(1, round(h·scale))`. A screen already smaller than 720 lines is never enlarged. The shader's `texel` uniform is set to `(1/width, 1/height)` of that size. Set the composer pixel ratio to 1 for the internal target or compensate explicitly. Verify real target dimensions at DPR 2 and compute `texel` from them; display DPR must not double internal resolution.
   - The render target is multisampled (4 samples), so the edges of the 3D picture are antialiased before grading; with the setting off, `renderer.render(scene, view)` draws straight to the antialiased canvas.
2. **`#crt-overlay`** (styles.css) is a DOM layer over the whole game screen, shown when `<html>` has class `crt-on` (menu.ts toggles it from the same preference). It adds static, soft scanlines and darkened corners over the scene, leaving the HUD crisp:

```css
#crt-overlay { position: absolute; inset: 0; display: none; pointer-events: none;
  background:
    radial-gradient(ellipse at center, transparent 62%, rgba(0, 0, 0, 0.42) 100%),
    repeating-linear-gradient(to bottom, transparent 0, rgba(0, 0, 0, 0.09) 1.5px, transparent 3px); }
html.crt-on #crt-overlay { display: block; }
```

The grading shader (vertex shader passes `uv` through and writes `gl_Position = vec4(position.xy, 0.0, 1.0)`):

```glsl
uniform sampler2D tDiffuse;
uniform vec2 texel;
varying vec2 vUv;

// Top level of the palette: 0 to 63 is 64 values per channel (6 bits), dithered so gradients stay smooth.
const float COLOR_LEVELS = 63.0;
// Colour fringe at the middle of each screen edge, in texels: about 1.5 screen pixels on a 1080-line screen.
const float FRINGE_TEXELS = 1.0;
const float GLOW_THRESHOLD = 0.72;
const float GLOW_STRENGTH = 0.3;
// Glow ring radii in texels: 4.5 and about 11 screen pixels on a 1080-line screen.
const float GLOW_NEAR = 3.0;
const float GLOW_FAR = 7.5;
const int BAYER[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);

vec3 glowAt(float radius) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    float angle = float(i) * 0.7853982;
    vec3 color = texture2D(tDiffuse, vUv + vec2(cos(angle), sin(angle)) * texel * radius).rgb;
    sum += max(color - GLOW_THRESHOLD, 0.0);
  }
  return sum / 8.0;
}

void main() {
  // Colour fringing grows toward the edges, so faces near the middle stay clean.
  vec2 fromCentre = (vUv - 0.5) * 2.0;
  vec2 fringe = fromCentre * dot(fromCentre, fromCentre) * FRINGE_TEXELS * texel;
  vec3 color = vec3(
    texture2D(tDiffuse, vUv + fringe).r,
    texture2D(tDiffuse, vUv).g,
    texture2D(tDiffuse, vUv - fringe).b
  );
  color += (glowAt(GLOW_NEAR) + glowAt(GLOW_FAR)) * GLOW_STRENGTH;
  ivec2 cell = ivec2(gl_FragCoord.xy) % 4;
  float dither = (float(BAYER[cell.x + cell.y * 4]) + 0.5) / 16.0 - 0.5;
  color = floor(clamp(color, 0.0, 1.0) * COLOR_LEVELS + dither + 0.5) / COLOR_LEVELS;
  gl_FragColor = vec4(color, 1.0);
}
```

So: red is sampled at `+fringe` and blue at `−fringe`, where `fringe = c·|c|²·1.0` texels and `c` runs from −1 to 1 across the screen (no fringe in the middle, 1 texel at the middle of each edge, 2 texels on each axis in the corners, so about 1.5 and 3 screen pixels on a 1080-line screen); anything brighter than 0.72 blooms in two eight-tap rings (3 and 7.5 texels, which is 4.5 and about 11 screen pixels on a 1080-line screen); and the result is quantised to 64 levels per channel (0 … 63) with a 4×4 Bayer dither.

### 2.8 Ground fog

`src/client/scene/fog.ts` replaces three's distance fog with a mist that lies on the floor, thins with height, stays mostly clear around the table and drifts in slow clouds. It works by overwriting four entries of `THREE.ShaderChunk` (`fog_pars_vertex`, `fog_vertex`, `fog_pars_fragment`, `fog_fragment`) once, the first time a `GroundFog` is built (`installGroundFog()`, guarded by a module flag). Every material compiled afterwards, room, characters and hatches alike, gets the new fog without being touched. Materials created with `fog: false` (the accusation lines and the room's glow sprites) are unaffected.

three.js only uploads the uniforms of its own fog, so the scene's fog is a plain `THREE.Fog(color, near, far)` whose numbers are reused: **`near` carries the mist's thickness** (optical depth per metre at floor level) and **`far` carries the cloud clock** in seconds (advanced by `dt` unless reduced motion is on, wrapped at 30 000). `GroundFog.update(color, thickness, dt, still)` writes them; the colour and thickness come from the phase preset (section 4).

Constants, baked into the shader text as fixed four-decimal literals when a material first compiles:

| Constant | Value | Meaning |
| --- | --- | --- |
| `falloff` | 1.8 per metre | Density falls by a factor e every 1/1.8 m of height |
| `clearInner` | 3.2 m | Within this distance of the table centre the mist is at its clear amount |
| `clearOuter` | 9.5 m | Beyond this it is at full strength |
| `clearAmount` | 0.22 | Fraction of the mist left in the clear zone |
| `cloudScale` | 0.24 | Noise cells per metre of floor |
| `maxCover` | 0.93 | The fog never covers more than 93% of a surface |

Vertex chunks add `varying float vFogDepth; varying vec3 vFogWorld;` and compute `vFogDepth = -mvPosition.z; vFogWorld = cameraPosition + transpose(mat3(viewMatrix)) * mvPosition.xyz;` (the world position rebuilt from view space, so it works for every material type). The fragment chunk declares `uniform vec3 fogColor; uniform float fogNear; uniform float fogFar;`, the two varyings and the noise functions, then:

```glsl
float groundHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float groundNoise(vec2 p) {            // value noise with smoothstep interpolation
  vec2 i = floor(p); vec2 q = fract(p); q = q * q * (3.0 - 2.0 * q);
  float a = groundHash(i), b = groundHash(i + vec2(1.0, 0.0)), c = groundHash(i + vec2(0.0, 1.0)), d = groundHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, q.x), mix(c, d, q.x), q.y);
}
float groundCloud(vec2 p) { return 0.55 * groundNoise(p) + 0.3 * groundNoise(p * 2.1 + 7.3) + 0.15 * groundNoise(p * 4.3 + 1.7); }

// fog_fragment
vec3 groundRay = vFogWorld - cameraPosition;
float groundDist = length(groundRay);
float groundY0 = max(cameraPosition.y, 0.0);
float groundY1 = max(vFogWorld.y, 0.0);
float groundDy = groundY1 - groundY0;
float groundK = 1.8000;
float groundThrough = abs(groundDy) > 0.002
  ? (exp(-groundK * groundY0) - exp(-groundK * groundY1)) / (groundK * groundDy)
  : exp(-groundK * groundY0);                       // mean density along the ray, closed form
float groundEdge = smoothstep(3.2000, 9.5000, length(vFogWorld.xz));
float groundClear = mix(0.2200, 1.0, groundEdge);
vec2 groundDrift = vec2(fogFar * 0.035, fogFar * 0.02);
float groundPatch = groundCloud(vFogWorld.xz * 0.2400 + groundDrift);
float groundCloudy = mix(0.3, 1.8, smoothstep(0.25, 0.75, groundPatch));
float groundTau = fogNear * groundThrough * groundDist * groundClear * groundCloudy;
float fogFactor = min(1.0 - exp(- groundTau), 0.9300);
gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
```

All of it sits inside `#ifdef USE_FOG`. The clouds drift at 0.035 and 0.02 noise units per second.

### 2.9 Performance choices

- **Batched props.** Every prop is modelled from many small parts, but `Kit` (section 3.4) merges all parts that share a material into one mesh, so a rack of a couple of hundred parts costs a handful of draw calls.
- **Shared assets.** Five rack-face variants serve all 13 racks; one reel is modelled and cloned 6 times; one terminal body is cloned per seat with one shared screen texture (each seat gets its own screen material so its glow can differ). Each avatar GLB is downloaded and parsed once per URL (a cached `Promise`); every seat that uses it gets a `SkeletonUtils.clone` that shares geometry and textures, with its own material copies.
- **Painted textures are drawn once** at start-up. The glow layer of a painted face is drawn at half resolution. Blinking rack lamps repaint only four small discs of one rack variant's glow canvas every 160 ms and re-upload that one texture.
- **Pixel ratio** is capped at 2; texture anisotropy at `min(8, max supported)`.
- **Cut-away walls.** A wall and everything hung on it are hidden when the camera is outside it, and the ceiling when the camera is above it (section 3.2), so the default view draws three walls and no ceiling.
- **CRT** renders the 3D picture at 720 pixels on the short side independent of display DPR (see 2.7).
- `dt` is capped at 0.1 s so a stalled tab does not jump animations; the accusation-line geometry is rebuilt only when the pairs change.

### 2.10 Reduced motion

`preferences.reducedMotion` (default from `prefers-reduced-motion: reduce`, Settings row "Reduce motion") changes the scene as follows:

| Area | Effect |
| --- | --- |
| Lighting | Every transition is instant (`k = 1`); no tube flicker when the lights come back |
| Fog | The cloud clock stops, so the mist stands still |
| Room | Tape reels do not turn; rack lamps do not blink |
| Orbit camera | The automatic camera never moves (no return to the surveillance view, no vote-out shot); Find me jumps the camera once instead of gliding |
| First person | The glide in and out is instant; the head never turns by itself (dragging still works) |
| Vote-out | Hatch opens at once and the character disappears at once (no plea, no fall, no camera shot); the sound plays the hatch and scream without the plea (07) |
| Characters | Decorative breathing, speech, marker motion, and ghost float stop; necessary vote/thumb states use immediate static poses |

## 3. The bunker room

The room is the council chamber of a bunker: bare concrete, electronics racks and tape machines on the side walls, a sealed steel door on the back wall, lockers and fuel drums on the front wall, a fluorescent tube over a round steel table. Author the room as original project code, with the proposed Narrator vocabulary in §3.17.

Everything is built in code from primitives. Only three photographed surfaces are loaded from files; every panel, screen, sign and decal is painted on a canvas at start-up.

### 3.1 Room constants

| Constant | Value | Meaning |
| --- | --- | --- |
| `ROOM_HALF_WIDTH` (exported) | 9.5 | Walls at `x = ±9.5` |
| `ROOM_HALF_DEPTH` (exported) | 9 | Walls at `z = ±9` |
| `ROOM_HEIGHT` | 5.6 | Ceiling height |
| `TABLE_TOP_Y` | 1.01 | Height of the table top |
| `TABLE_GAP` | 0.85 | Table radius = seat radius − 0.85 |
| `TABLE_UNIT_RADIUS` | 2 | The table is modelled at radius 2 and scaled |
| `TERMINAL_INSET` | 0.3 | Terminals sit 0.3 inside the table edge |
| `REEL_RADIANS_PER_SECOND` | 2.2 | Tape reel speed while the Narrator is speaking |
| `TUBE_Y` | 5.2 (`ROOM_HEIGHT − 0.4`) | Height of the fluorescent tube |
| `FIXTURE_FULL` | 1.3 | Tube emissive intensity that counts as fully lit |
| `LAMP_TICK_MS` | 160 | Rack lamp blink interval |
| `RACK` | width 1.15, height 3, depth 0.68, faceWidth 1.07, faceHeight 2.76, faceY 1.55 | Rack cabinet |
| `TRAY_Y` | 3.36 | Height of the cable trays |
| `SCREEN_GLOW` | off 0, idle 0.35, active 1.8 | Terminal screen emissive intensity per state |

Construction order in the `BunkerRoom` constructor: create `Surfaces`; build the materials; paint the terminal screen texture and create the screen plane (0.335 × 0.212); create the three glow sprites' materials (tube halo, tube light shaft, emergency halo); hand the tube and emergency glow materials to the lighting (`setFixture`, `setEmergencyFixture`); paint five rack-face variants with `rackPanel(seeded(900 + i·31))` for i = 0..4 (material: `roughness 0.55, metalness 0.35, glow 1.5, gleam 0.5`); then build walls, ceiling, table, terminal body, tube; then on the walls `[back, left, right, front]`: control-room door (back), back-wall props, side door (left wall at 1.2), racks on the left wall at `[7.3, 6.05, 4.8, −1.8, −3.05, −4.3, −5.55]` with `first = 0`, racks on the right wall at `[−7.3, −6.05, 3.6, 4.85, 6.1, 7.35]` with `first = 7` (section 3.12 explains `first`), tape machines on the right wall at `[−3.6, −1.2, 1.2]`, left-wall extras, right-wall extras, front-wall props, emergency fixtures.

### 3.2 Wall frames and the cut-away rule

Props are placed in a **wall frame**: `x` along the wall, to the right of someone standing in the room facing that wall; `y` up; `z` out from the wall into the room; origin at the middle of the wall's foot. World position = `rotateY(turn) · (x, y, z) + origin`.

| Wall | Origin | `turn` (rotation.y) | Length | Wall `+x` is world | Wall `+z` is world |
| --- | --- | --- | --- | --- | --- |
| back | (0, 0, −9) | 0 | 19 | `+x` | `+z` |
| left | (−9.5, 0, 0) | +π/2 | 18 | `−z` | `+x` |
| right | (9.5, 0, 0) | −π/2 | 18 | `+z` | `−x` |
| front | (0, 0, 9) | π | 19 | `−x` | `−z` |

Each wall is one `THREE.Group` in the scene holding its concrete face and everything built "on" it. `on(wall, kit, build)` runs `kit.within(origin.x, 0, origin.z, turn, build)`; `fromWall(wall, x, y, z)` converts one point; `mark(wall, material, w, h, x, y, z = 0.012)` adds a flat `PlaneGeometry(w, h)` decal at a wall-frame point with `rotation.y = turn`.

**Cut-away**: every frame, `wall.group.visible = (viewPosition − origin) · inward > 0`, where `inward` is the unit vector from the origin toward the room centre. Seen from outside a wall, that wall and everything on it (including decorative lamp meshes and halos but excluding persistent lights) disappear so the table stays in view. The ceiling group is visible only while `viewPosition.y < 5.6`. The floor, table, pedestal, terminals, tube fixture, its sprites and all `PhaseLighting` lights are not in wall groups and always draw.

### 3.3 Materials: `Surfaces`

`src/client/scene/roomSurfaces.ts` makes every room material.

- **Anisotropy** `min(8, renderer.capabilities.getMaxAnisotropy())` on every texture; all textures use `RepeatWrapping`; colour textures are `SRGBColorSpace`, normal and ARM maps `NoColorSpace`.
- **Photographs** `photo(name, repeat = 1)` load `${BASE_URL}textures/bunker/${name}_diff.jpg` (colour), `${name}_nor_gl.jpg` (OpenGL normal map) and `${name}_arm.jpg` (occlusion in red, roughness in green, metalness in blue) with `THREE.TextureLoader`, and set `texture.repeat` to `(repeat, repeat)`.
- **Painted faces** `face(painter, relief = 2.2)` turn a `Painter` (section 3.16) into `map` = its colour canvas, `normalMap` = `normalsFrom(relief canvas, relief)`, `emissiveMap` = its glow canvas.
- **`normalsFrom(relief, strength)`**: draw the height canvas blurred by 0.7 px (`ctx.filter = 'blur(0.7px)'`), then for each pixel `dx = (h[x−1] − h[x+1]) / 255 · strength`, `dy = (h[y+1] − h[y−1]) / 255 · strength` (canvas rows run down, texture v runs up), `n = normalize(dx, dy, 1)`, stored as `n · 0.5 + 0.5` in RGB, alpha 255. Edges clamp.
- **`material(options)`** creates a `MeshStandardMaterial({ color: options.color ?? 0xffffff, roughness: options.roughness ?? 0.6, metalness: options.metalness ?? 0 })`, then:
  - `photo`: `map`, `normalMap`, `aoMap` = ARM, `roughnessMap` = ARM, and `metalnessMap` = ARM only if a non-zero `metalness` was given;
  - `face`: `map`, `normalMap`; unless `glow === 0`, `emissiveMap` = glow canvas, `emissive` = white and `emissiveIntensity = glow ?? 1`;
  - `normalScale` if given;
  - `gleam` (non-zero): `envMap` = the room reflection, `envMapIntensity = gleam`, and the material is remembered so `setLight(level)` can set `envMapIntensity = gleam · level` every frame. Reflections therefore fade out with the tube at blackout.
- **`reflect(material, gleam)`** is that `gleam` step on its own, for a material made elsewhere (the fallen automatons, §3.19); `material()` calls it, so the two paths cannot drift apart. Without an environment (no real renderer) or with `gleam = 0` it does nothing. It does not take ownership: the material is not added to the dispose list, and its owner disposes of it. `SurfacesOptions.environment` can hand in a prebuilt reflection for tests, which have no renderer; the caller keeps that texture.
- **Room reflection**: a 512 × 256 equirectangular canvas, run through `PMREMGenerator.fromEquirectangular` once. A vertical gradient with stops 0 `#f4f4ea`, 0.12 `#d2d2c6`, 0.24 `#4a4c49`, 0.5 `#1a1c1b`, 0.75 `#0c0d0d`, 1 `#131413` (a bright ceiling band over a dark room); 90 lamp dots of 3 × 2 px for i = 0 … 89, centred on x = 128 for odd i and x = 384 for even i (the two side walls), at x offset (r(i + 300) − 0.5)·150 and y = 108 + r(i + 600)·44, green `#3dff8a` when r(i) < 0.75 else amber `#ffb04a`, where `r(i) = |sin(i·127.1)·43758.5453| mod 1`; and one red 12 × 6 block `#ff4630` at (250, 96) for the door lamp.
- `tinted(material, r, g, b)` sets the colour to linear RGB values above 1, to lift a photographed surface that is darker than the room needs.

The room's shared materials:

| Name | Base | Colour | Roughness | Metalness | Gleam |
| --- | --- | --- | --- | --- | --- |
| `concrete` | photo `concrete_wall_006`, repeat 1 | linear (1.75, 1.9, 1.95) | 1 | — | — |
| `floor` | photo `damaged_concrete_floor`, repeat 1/6.3 | linear (2, 2.1, 2.1) | 1 | — | — |
| `plate` | photo `metal_plate_02`, repeat 1 | linear (1.25, 1.3, 1.35) | 1 | 0.55 (plus metalness map) | 0.9 |
| `steel` | plain | `0x5b6064` | 0.42 | 0.85 | 1 |
| `steelDark` | plain | `0x23262a` | 0.5 | 0.6 | 0.7 |
| `chrome` | plain | `0xc3c6c8` | 0.22 | 1 | 1.5 |
| `shellLight` | plain | `0x8f8e80` | 0.58 | 0.25 | 0.4 |
| `shellDark` | plain | `0x3b4044` | 0.55 | 0.4 | 0.5 |
| `shellTape` | plain | `0x5a6058` | 0.55 | 0.3 | 0.45 |
| `pipe` | plain | `0x47503f` | 0.5 | 0.45 | 0.6 |
| `pipeRust` | plain | `0x5c3d26` | 0.75 | 0.35 | 0.25 |
| `galvanised` | plain | `0x858a8c` | 0.46 | 0.8 | 0.8 |
| `redPaint` | plain | `0x8c2f24` | 0.5 | 0.3 | 0.4 |
| `plastic` | plain | `0x8d8a79` | 0.6 | 0.05 | 0.25 |
| `plasticDark` | plain | `0x131415` | 0.5 | 0 | 0.3 |
| `glass` | plain | `0x050807` | 0.06 | 0 | 2 |
| `rubber` | plain | `0x0d0d0e` | 0.7 | 0 | 0.25 |
| `cableRed` | plain | `0x5e1d16` | 0.6 | 0 | 0.25 |
| `cableOchre` | plain | `0x7c6426` | 0.6 | 0 | 0.25 |
| `cableGrey` | plain | `0x5a5e60` | 0.6 | 0 | 0.25 |
| `tape` | plain | `0x2a1b12` | 0.3 | 0 | 0.8 |
| `aluminium` | plain | `0xc9ccce` | 0.3 | 1 | 1.4 |
| `drumBlue` | plain | `0x2d4250` | 0.55 | 0.5 | 0.5 |

Decal materials: `shade` is a `MeshBasicMaterial({ map: shade(), color: 0x000000, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: −1, polygonOffsetUnits: −1 })` (black with the texture's alpha). `decal(canvas, options)` is a `MeshStandardMaterial({ map, transparent: true, depthWrite: false, roughness: 0.92, polygonOffset: true, polygonOffsetFactor: −2, polygonOffsetUnits: −2, ...options })`; `streaks` = `decal(streaks(seeded(77)), { color: 0x000000 })`, `stripes` = `decal(hazardStripes(seeded(5)))`.

Other materials made in place: the tube glass `tubeGlow` (`MeshStandardMaterial` colour `0x4a4436`, emissive driven by the lighting, section 4.5), the emergency lamp glass `emergencyGlow` (colour `0x3a1512`, emissive `0xff2312` set by the lighting), the door lamp, the terminal screens, and one painted-face material per prop, given where each prop is described. The glow sprites use `SpriteMaterial({ map, color, blending: AdditiveBlending, depthWrite: false, transparent: true, opacity: 0, fog: false })`.

### 3.4 Geometry helpers: `Kit`, tiled geometry, seeded random


- **`seeded(seed)`** returns a deterministic generator (mulberry32). Use stable per-prop seed namespaces so the same design version is consistent across clients and adding one prop does not change every other prop.

```ts
export function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
```

- **`tiledBox(w, h, d, tile = 2)`** and **`tiledPlane(w, h, tile = 2)`** scale the UVs of a `BoxGeometry` / `PlaneGeometry` by the real size divided by `CONCRETE_TILE` = 2, so concrete repeats every 2 m on every surface. Box faces come in the order +x, −x, +y, −y, +z, −z with spans (d, h), (d, h), (w, d), (w, d), (w, h), (w, h).
- **`Kit`** collects parts by material and bakes them:
  - `within(x, y, z, turn, build)`: parts added inside `build` are placed relative to that point, turned by `turn` about the vertical. Frames nest.
  - `add(geometry, material, x, y, z, rx, ry, rz)`: converts the geometry to non-indexed, keeps only `position`, `normal` and `uv`, clears groups, applies `frame × compose(position, Euler(rx, ry, rz) in XYZ order, scale 1)`, and files it under its material.
  - `box(w, h, d, mat, x, y, z, rx, ry, rz)`: a `BoxGeometry`.
  - `rod(radius, length, axis, mat, x, y, z, segments = 10, endRadius = radius)`: `CylinderGeometry(endRadius, radius, length, segments)` turned to lie along `axis` (`'z'`: rx = π/2; `'x'`: rz = π/2).
  - `ring(radius, thickness, axis, mat, x, y, z, segments = 24)`: `TorusGeometry(radius, thickness, 6, segments)` whose axis is `axis` (`'y'`: rx = π/2; `'x'`: ry = π/2).
  - `hose(points, radius, mat, sides = 6, steps = points.length · 6)`: `TubeGeometry` along a centripetal, open `CatmullRomCurve3` through the points.
  - `flush(parent, castShadow = false, receiveShadow = true)`: `mergeGeometries` per material, one `Mesh` each, added to `parent`.

Notation used below (all in the wall frame unless stated): **box** w × h × d *material* at (x, y, z); **rod** radius, length, axis; **ring** radius, thickness, axis; **hose** through points, radius. Rotations are (rx, ry, rz) in radians. Unless stated, a prop's kit is flushed into its wall group with `castShadow = false, receiveShadow = true`.

### 3.5 Walls

For each wall, with a `seeded(40 + index)` generator (index 0 back, 1 left, 2 right, 3 front):

- **Face**: `tiledPlane(length, 5.6)` in `concrete` at (origin.x, 2.8, origin.z), `rotation.y = turn`, `receiveShadow`.
- **Haunch** under the ceiling: tiledBox length × 0.45 × 0.4 `concrete` at (0, 5.375, 0.2). **Kerb**: tiledBox length × 0.16 × 0.12 at (0, 0.08, 0.06).
- **Corner columns**, on the back and front walls only (so each corner has exactly one): tiledBox 0.55 × 5.6 × 0.55 at (±(length/2 − 0.275), 2.8, 0.275).
- **Shading decals** (`shade`, a separate kit flushed with no shadows): a plane length × 1.7 at (0, 1.01, 0.006) dark at the floor; a plane length × 1.3 at (0, 4.5, 0.006) rotated (0, 0, π) so it is dark under the haunch; a plane length × 1.9 lying on the floor at (0, 0.004, 1.07) rotated (−π/2, 0, π), dark along the wall's foot.
- **Water streaks** (`streaks`): six planes, x = (r − 0.5)·(length − 2), skipped on the back wall when |x| < 2 (keeps the door clear); drop = 1.6 + r·2.4; size (0.8 + r·1.2) × drop at (x, 5.6 − 0.45 − drop/2, 0.008).

### 3.6 Ceiling and the tube light

**Ceiling**, its own group: a `tiledPlane(19, 18)` `concrete` slab rotated x = π/2 (facing down) at y = 5.6; two beams tiledBox 19 × 0.5 × 0.45 at (0, 5.35, ±4.3); the tube's supply conduit, rod 0.022 × 9 along z `galvanised` at world (0.4, 5.57, −4.5) with 6 segments, and a junction box 0.14 × 0.06 × 0.14 `galvanised` at (0.4, 5.57, 0). No shadows.

**Tube fixture**, world coordinates, kit flushed into the scene with no shadows:

| Part | Size | Material | Position |
| --- | --- | --- | --- |
| Back plate | box 3.1 × 0.07 × 0.3 | `steelDark` | (0, 5.3, 0) |
| Two reflectors | box 3.02 × 0.012 × 0.13, rotated x = −0.7·side | `galvanised` | (0, 5.24, 0.19·side) |
| Two end caps | box 0.05 × 0.12 × 0.32 | `steelDark` | (1.5·side, 5.24, 0) |
| Two hanger rods | rod 0.012 × 0.27 along y, 5 segments | `steelDark` | (1.2·side, 5.47, 0) |
| Two tubes | rod 0.04 × 2.84 along x, 10 segments | `tubeGlow` | (0, 5.2, 0.075·side) |
| Four ferrules | rod 0.046 × 0.05 along x, 10 segments | `chrome` | (±1.44, 5.2, 0.075·side) |

(`side` = −1 and +1.) Two additive sprites hang from it: the **halo** (`halo()` texture) at (0, 5.18, 0), 4.6 × 1.1, and the **light shaft** (`lightShaft()` texture) at (0, 3.1, 0), 6.5 × 4.2. Their colour and opacity follow the tube (section 3.18).

### 3.7 Back wall: the control-room door

Centred on the back wall. The keypad face uses `material({ face: face(keypadPanel()), roughness 0.5, metalness 0.3, glow 2, gleam 0.3 })`.

| Part | Geometry | Material | Wall-frame position |
| --- | --- | --- | --- |
| Frame posts | box 0.3 × 3.22 × 0.34 | `steelDark` | (±1.21, 1.61, 0.17) |
| Post trims | box 0.08 × 3.06 × 0.08 | `steel` | (±1.04, 1.53, 0.34) |
| Post bolts, 8 per side | rod 0.034 × 0.03 along z, 6 seg. | `steel` | (±1.25, 0.3 + i·0.38, 0.35) |
| Lintel | box 2.72 × 0.3 × 0.34 | `steelDark` | (0, 3.07, 0.17) |
| Lintel bolts, 7 | rod 0.034 × 0.03 along z | `steel` | (−1.02 + i·0.34, 3.1, 0.35) |
| Threshold | box 2.72 × 0.05 × 0.5 | `steelDark` | (0, 0.025, 0.25) |
| Door slab | box 2.1 × 2.9 × 0.18 | `plate` | (0, 1.47, 0.14) |
| Cross stiffeners | box 2.02 × 0.12 × 0.06 | `steel` | (0, 0.42 and 2.5, 0.26) |
| Upright stiffeners | box 0.1 × 1.96 × 0.05 | `steel` | (±0.62, 1.46, 0.255) |
| Side rivets, 12 per side | rod 0.03 × 0.03 along z | `steel` | (±0.98, 0.16 + i·0.238, 0.245) |
| Top and bottom rivets, 9 each | rod 0.03 × 0.03 along z | `steel` | (−0.8 + i·0.2, 0.16 and 2.78, 0.245) |
| Hinges at y = 0.55, 1.46, 2.37 | barrel rod 0.07 × 0.36 along y (12 seg.); leaf box 0.3 × 0.22 × 0.03; two caps rod 0.08 × 0.02 along y | `steel`, caps `steelDark` | barrel (−1.07, y, 0.3); leaf (−0.9, y, 0.245); caps (−1.07, y ± 0.19, 0.3) |
| Lock disc | rod 0.46 × 0.04 along z, 32 seg. | `steel` | (0, 1.46, 0.25) |
| Lock bars | rod 0.035 × 1.9 along x; rod 0.035 × 2.5 along y | `steel` | (0, 1.46, 0.29); (0, 1.47, 0.29) |
| Bar keepers | box 0.12 × 0.2 × 0.09 at the sides; box 0.2 × 0.12 × 0.09 top and bottom | `steelDark` | (±0.98, 1.46, 0.3); (0, 0.22 and 2.72, 0.3) |
| Spindle | rod 0.05 × 0.18 along z, 12 seg. | `steel` | (0, 1.46, 0.36) |
| Handwheel | `TorusGeometry(0.33, 0.036, 10, 40)` | `redPaint` | (0, 1.46, 0.44) |
| Five spokes | `CylinderGeometry(0.02, 0.02, 0.33, 6)`, rz = a − π/2 with a = i·2π/5 + 0.3 | `redPaint` | (cos a·0.165, 1.46 + sin a·0.165, 0.44) |
| Hub | rod 0.075 × 0.07 along z, 14 seg. | `redPaint` | (0, 1.46, 0.44) |
| Lamp base | rod 0.13 × 0.05 along z, 14 seg. | `steelDark` | (0, 3.95, 0.025) |
| Lamp guard | two half tori `TorusGeometry(0.115, 0.007, 4, 16, π)` rotated (π/2, 0 or π/2, 0); ring 0.115, 0.007 along z (16 seg.) | `steelDark` | (0, 3.95, 0.05); ring at (0, 3.95, 0.06) |
| Keypad box | box 0.3 × 0.44 × 0.1 | `steelDark` | (1.78, 1.36, 0.05) |
| Keypad face | plane 0.26 × 0.376 | keypad | (1.78, 1.36, 0.102) |
| Keypad conduit | rod 0.022 × 2.74 along y, 6 seg. | `galvanised` | (1.78, 2.95, 0.05) |

Added as separate meshes in the back wall group:

- **Sign plate** "CONTROL ROOM": `BoxGeometry(1.7, 0.37, 0.04)` with `steelDark` on five faces and the sign material on the front (+z, material index 4) at wall point (0, 3.5, 0.03). The sign material is `material({ face: face(signPlate('CONTROL ROOM'), 1.2), roughness 0.7, glow 0.2 })`.
- **Door lamp**: `SphereGeometry(0.09, 14, 10)`, `MeshStandardMaterial({ color: 0x5a1410, emissive: 0xff2a18, emissiveIntensity: 3 })` at (0, 3.95, 0.09); a sprite with the halo texture, colour `0xff3a22`, constant opacity 0.55, 1.5 × 1.5, 0.1 in front of the lamp.
- **Door light**: `PointLight(0xff3a24, 9, 10, 1.5)` at wall point (0, 3.3, 1.1), that is world (0, 3.3, −7.9). It is never changed: "always on, so the door is the one thing you can see in every phase". It does not cast shadows. Parent the light to the persistent scene rig, separate from cut-away wall meshes, so it remains active from every camera angle.
- **Floor stripes**: `PlaneGeometry(2.9, 0.54)` with `stripes`, rotated x = −π/2, at (0, 0.012, 0.82) in front of the door.

### 3.8 Back wall: the rest

`src/client/scene/room.ts`. Breaker face: `material({ face: face(breakerPanel(seeded(61))), roughness 0.6, metalness 0.3, glow 1.6, gleam 0.3 })`. Oscilloscope face: `material({ face: face(instrumentPanel(seeded(62))), roughness 0.55, metalness 0.3, glow 1.7, gleam 0.3 })`. Random: `seeded(63)`.

- **Pilasters** either side of the door: tiledBox 0.6 × 5.15 × 0.32 `concrete` at (±3.5, 2.575, 0.16).
- **Breaker cabinet**: box 1.1 × 1.5 × 0.26 `pipe` at (−5.5, 1.75, 0.13); its face, plane 1.04 × 1.44 at (−5.5, 1.75, 0.262); three conduits rod 0.024 × 1.84 along y `galvanised` at x = −5.8, −5.5, −5.2, y 3.42, z 0.06.
- **Conduit run**: rod 0.024 × 10.9 along x `galvanised` at (−3.65, 4.34, 0.06) (from x = −9.1 to 1.8); eight clips box 0.08 × 0.1 × 0.1 `steelDark` at x = −8.6 + 1.45i (i = 0 … 7, the last at 1.55), y 4.34, z 0.05; junction box 0.26 × 0.26 × 0.12 `galvanised` at (0, 4.34, 0.06) with a drop rod 0.018 × 0.3 along y at (0, 4.14, 0.05).
- **Two oscilloscope trolleys** ("listening posts"), one per back corner: placed with `within(side·7.4, 0, 1.5, −0.55·side)` (1.5 m out from the wall, turned toward the room). Inside: four legs rod 0.016 × 0.86 along y `chrome` at (±0.3, 0.45, ±0.2); two shelves box 0.68 × 0.025 × 0.48 `steelDark` at y = 0.22 and 0.86; the scope body box 0.56 × 0.46 × 0.44 `shellLight` at (0, 1.105, 0) with its face plane 0.52 × 0.43 at (0, 1.105, 0.222); a lower unit box 0.5 × 0.2 × 0.36 `shellDark` at (0, 0.345, 0); a handle box 0.3 × 0.03 × 0.03 `chrome` at (0, 1.36, 0.1); a cable, hose radius 0.02 `rubber` (5 sides) through (0.2, 0.9, −0.2), (0.34, 0.5, −0.34), (0.3, 0.03, −0.6), (−0.2·side, 0.03, −1.05), (0.3·side, 0.03, −1.4).
- **Loose cable in the corners**: for each side, three hoses of seven points `(side·(6.3 + step·0.42 + r·0.2), 0.03, 0.5 + r·1.5 + (i − 1)·0.2)` for step 0..6, radius 0.022 + r·0.014, material picked from `[rubber, rubber, cableGrey]`, 5 sides.
- **Stencilled lettering**: `stencil(['LEVEL B4', 'TABLE CHAMBER'], seeded(8))` as a decal with opacity 0.72, 2.7 wide × 0.759 tall (2.7·288/1024) at (5.9, 3.05); `stencil(['B4'], seeded(9))` with opacity 0.6, 6 wide × 0.9375 tall (6·160/1024) at (−7.4, 2.7).

### 3.9 Left wall

**Side door** at wall x = 1.2 (world z = −1.2), all inside `within(1.2, 0, 0, 0)`. Sign material: `material({ face: face(signPlate('NO RE-ENTRY', 512, 96), 1.2), roughness 0.7, glow 0.12 })`.

| Part | Geometry | Material | Position |
| --- | --- | --- | --- |
| Frame posts | box 0.17 × 2.6 × 0.18 | `steelDark` | (±0.79, 1.3, 0.09) |
| Lintel | box 1.75 × 0.17 × 0.18 | `steelDark` | (0, 2.53, 0.09) |
| Leaf | box 1.42 × 2.44 × 0.07 | `plate` | (0, 1.23, 0.05) |
| Two pressed panels, (y, height) = (0.78, 0.9) and (1.92, 0.72) | uprights box 0.03 × height × 0.02; rails box 1.07 × 0.03 × 0.02 | `steelDark` | uprights (±0.52, y, 0.09); rails (0, y ± height/2, 0.09) |
| Kick plate | box 1.36 × 0.24 × 0.012 | `steel` | (0, 0.16, 0.09) |
| Window frame / glass | box 0.3 × 0.46 × 0.03 / box 0.22 × 0.38 × 0.034 | `steelDark` / `glass` | (0.3, 1.92, 0.085) / (0.3, 1.92, 0.086) |
| Lever plate | box 0.09 × 0.26 × 0.015 | `chrome` | (−0.58, 1.14, 0.092) |
| Lever stem / handle | rod 0.014 × 0.07 along z / rod 0.014 × 0.2 along x (8 seg.) | `chrome` | (−0.58, 1.16, 0.13) / (−0.5, 1.16, 0.16) |
| Hinges at y = 0.4, 1.25, 2.1 | rod 0.028 × 0.18 along y, 8 seg. | `steel` | (0.72, y, 0.1) |
| Sign backing / sign | box 1.1 × 0.2 × 0.03 / plane 1.06 × 0.17 | `steelDark` / sign | (0, 2.84, 0.015) / (0, 2.84, 0.032) |

**Racks** at `[7.3, 6.05, 4.8, −1.8, −3.05, −4.3, −5.55]` (section 3.12).

**Pipes and valve**, random `seeded(301)`:

- Two service pipes under the haunch: rod 0.1 × 17.2 along x `pipe` (14 seg.) at (0, 4.78, 0.24) and rod 0.055 × 17.2 along x `pipeRust` (10 seg.) at (0, 4.45, 0.15). At x = −8.2, −6.15, …, 8.2 (step 2.05, nine places): a flange rod 0.14 × 0.06 along x `pipe` at (x, 4.78, 0.24), and a strap made of box 0.06 × 0.34 × 0.04 at (x + 0.4, 4.74, 0.02) and box 0.05 × 0.03 × 0.36 at (x + 0.4, 4.66, 0.18), both `steelDark`.
- A drop to a stop valve at wall x = −0.45 (world z = 0.45, between the side door and the racks): rod 0.07 × 4.7 along y `pipe` at (−0.45, 2.38, 0.24); elbow `SphereGeometry(0.105, 12, 8)` `pipe` at (−0.45, 4.78, 0.24); foot rod 0.11 × 0.05 along y at (−0.45, 0.03, 0.24); collars rod 0.105 × 0.04 along y at y = 1.2 and 1.5; valve body rod 0.09 × 0.26 along y `steelDark` at (−0.45, 1.35, 0.24); stem rod 0.016 × 0.2 along z `chrome` at (−0.45, 1.35, 0.4); handwheel ring 0.13, 0.016 along z `redPaint` (20 seg.) at (−0.45, 1.35, 0.5) with two spokes `CylinderGeometry(0.012, 0.012, 0.26, 5)` rotated z = 0.4 and 0.4 + π/2; brackets box 0.2 × 0.05 × 0.26 `steelDark` at y = 0.7, 2.6, 3.9, (−0.45, y, 0.13).
- Cable trays from 4.1 to 8.05 and from −6.25 to −1.1 (section 3.14).
- Floor cables between `[7.3, 4.8]`, `[−1.8, −5.55]`, `[6.05, −3.05]`, `[−4.3, −5.55]`.

### 3.10 Right wall

**Racks** at `[−7.3, −6.05, 3.6, 4.85, 6.1, 7.35]` and **tape machines** at `[−3.6, −1.2, 1.2]` (sections 3.12 and 3.13).

**Air duct and cables**, random `seeded(302)`: the duct, box 17.4 × 0.45 × 0.56 `galvanised` at (0, 4.62, 0.3); at x = −8.7, −7.25, …, 8.7 (step 1.45, thirteen places) a flange box 0.04 × 0.5 × 0.61 `galvanised` at (x, 4.62, 0.3) and a hanger box 0.04 × 0.42 × 0.03 `steelDark` at (x + 0.72, 5.04, 0.3); grilles at x = −6.5, −2.2, 2.2, 6.5, each a frame box 0.76 × 0.3 × 0.02 `steelDark` at (x, 4.62, 0.585) and six louvres box 0.7 × 0.012 × 0.03 `galvanised` rotated x = 0.5 at (x, 4.51 + i·0.044, 0.6). A cable tray from −8.05 to 8.05. Floor cables between `[−7.3, −3.6]`, `[−6.05, 3.6]`, `[1.2, 6.1]`, `[4.85, 7.35]`, `[−1.2, 4.85]`.

### 3.11 Front wall

The wall behind the default camera, seen in first person or when the user orbits round to the far side; random `seeded(303)`.

- **Six lockers** at x = 3.6 + i·0.47 (i = 0..5; world x −3.6 to −5.95): body box 0.46 × 1.92 × 0.5 `pipe` at (x, 1.02, 0.27); door plane 0.44 × 1.86 at (x, 1.02, 0.522) with `material({ face: face(lockerPanel(seeded(80 + i), 11 + i)), glow 0, roughness 0.6, metalness 0.3, gleam 0.35 })` (numbers 11 to 16); plinth box 0.4 × 0.06 × 0.4 `steelDark` at (x, 0.03, 0.27).
- **Four fuel drums**: `LatheGeometry` of the profile (r, y) `[0,0] [0.29,0] [0.3,0.02] [0.29,0.04] [0.29,0.28] [0.305,0.3] [0.29,0.32] [0.29,0.58] [0.305,0.6] [0.29,0.62] [0.29,0.86] [0.3,0.88] [0.29,0.9] [0.27,0.9] [0.27,0.87] [0,0.87]` with 20 segments, at (x, z) = (−6.1, 0.5) `drumBlue`, (−6.85, 0.62) `pipeRust`, (−6.45, 1.2) `drumBlue`, (−7.7, 0.5) `redPaint` (world x +6.1 to +7.7); each with a bung rod 0.03 × 0.02 along y `steelDark` (8 seg.) at (x + 0.15, 0.885, z + 0.1).
- **Conduit**: rod 0.024 × 16 along x `galvanised` at (0, 4.4, 0.06) with clips box 0.08 × 0.1 × 0.1 `steelDark` at x = −7.6, −5.7, …, 7.6 (step 1.9), y 4.4, z 0.05.
- Floor cables between `[−5, 2.6]` and `[1.5, −3]` with spread 0.55.
- **Stencil** `stencil(['SESSION IN PROGRESS', 'ACCESS RESTRICTED'], seeded(10))`, decal opacity 0.7, 5.6 × 1.575 at (−1.2, 3.2).

### 3.12 Racks

`buildRacks(wall, positions, first)` with random `seeded(200 + first)`; cable materials `[rubber, rubber, cableRed, cableOchre, cableGrey]`. Rack *i* uses face variant `(i + first) mod 5` and shell `shellLight` when `(i + first)` is odd, else `shellDark`. Each rack is built inside `within(x, 0, 0.37, 0)`:

| Part | Geometry | Material | Position |
| --- | --- | --- | --- |
| Plinth | box 1.11 × 0.1 × 0.6 | `steelDark` | (0, 0.05, 0) |
| Cabinet | box 1.15 × 2.9 × 0.68 | shell | (0, 1.55, 0) |
| Face | plane 1.07 × 2.76 | variant material | (0, 1.55, 0.344) |
| Side trims | box 0.04 × 2.9 × 0.05 | shell | (±0.555, 1.55, 0.355) |
| Top and bottom trims | box 1.15 × 0.07 × 0.05 | shell | (0, 0.135 and 2.965, 0.355) |
| Roof box | box 0.5 × 0.05 × 0.4 | `steelDark` | (0, 3.025, 0) |

For each module of the variant's panel (section 3.16): height_m = module.height × 2.76 and centre y = 1.55 + 1.38 − (module.top + module.height/2) × 2.76.

- If height_m > 0.25, two **lifting handles**: box 0.018 × (height_m·0.5) × 0.018 `chrome` at (±0.492, y, 0.4), each with two stand-offs box 0.018 × 0.018 × 0.05 at (±0.492, y ± height_m·0.25, 0.38).
- **Patch cords**, for `patch` modules only. A jack (fx, fy) given as fractions of the face sits at `((fx − 0.5)·1.07, 1.55 + 1.38 − fy·2.76, 0.344)`. Seven attempts: pick jacks a and b at random; skip if |a.x − b.x| < 0.08; sag = 0.12 + r·0.3 + |a.x − b.x|·0.25; out = 0.07 + r·0.06; low = min(a.y, b.y) − sag; hose radius 0.009 (5 sides, 26 steps) through `a`, `(a.x, a.y − 0.02, a.z + out)`, `((2a.x + b.x)/3, low + 0.15·sag, a.z + out + 0.03)`, `((a.x + 2b.x)/3, low, a.z + out + 0.03)`, `(b.x, b.y − 0.02, b.z + out)`, `b`; a plug rod 0.014 × 0.05 along z `plasticDark` at each end, 0.025 in front of the jack. Then with probability 0.7 one **long lead** down the front and across the floor: jack a, along = (r − 0.5)·1.6, hose radius 0.012 (5 sides, 30 steps) through `a`, `(a.x, a.y − 0.05, a.z + 0.1)`, `(a.x + 0.15·along, 0.45·a.y, a.z + 0.16)`, `(a.x + 0.4·along, 0.05, a.z + 0.3)`, `(a.x + along, 0.02, a.z + 0.75 + r·0.5)`, `(a.x + 1.6·along, 0.02, a.z + 0.5 + r·0.9)`.
- **Feed into the tray**: per side, hose radius 0.024 (5 sides, 12 steps) through (0.15·side, 3, 0), (0.16·side, 3.24, −0.02), (0.3·side, 3.42, −0.07), (0.55·side, 3.4, −0.07).

The rack kit is flushed with `castShadow = true, receiveShadow = true`.

**Blinking lamps**: every 160 ms (not with reduced motion), `blinkLamps()` takes the next variant in turn (`lampTick++ mod 5`), toggles four lamps chosen with a `seeded(4711)` generator, repaints each lamp's glow disc (`painter.setLamp`) and sets `emissiveMap.needsUpdate`. Racks that share a variant blink together.

### 3.13 Tape machines and reels

Three machines on the right wall ("the Narrator's session controller"), each inside `within(x, 0, 0.33, 0)`. Deck face: `material({ face: face(tapeDeckPanel(seeded(71))), glow 0, roughness 0.6, metalness 0.3, gleam 0.4 })`. Control face: `material({ face: face(tapeControlPanel(seeded(72))), roughness 0.55, metalness 0.35, glow 1.3, gleam 0.4 })`.

| Part | Geometry | Material | Position |
| --- | --- | --- | --- |
| Plinth | box 1.94 × 0.1 × 0.52 | `steelDark` | (0, 0.05, 0) |
| Cabinet | box 2 × 2.8 × 0.6 | `shellTape` | (0, 1.5, 0) |
| Deck face | plane 1.8 × 1.4 | deck | (0, 2.06, 0.302) |
| Control face | plane 1.8 × 1 | controls | (0, 0.74, 0.302) |
| Bay frame sides | box 0.07 × 1.54 × 0.09 | `shellTape` | (±0.935, 2.06, 0.335) |
| Bay frame top/bottom | box 1.94 × 0.07 × 0.09 | `shellTape` | (0, 1.325 and 2.795, 0.335) |
| Handles | box 0.02 × 0.5 × 0.05 | `chrome` | (±0.955, 0.74, 0.33) |
| Head block / cover | box 0.4 × 0.22 × 0.09 / box 0.26 × 0.1 × 0.03 | `steelDark` / `chrome` | (0, 1.55, 0.34) / (0, 1.6, 0.4) |
| Guide rollers | rod 0.04 × 0.09 along z, 12 seg. | `chrome` | (±0.685, 1.7, 0.345) |
| Capstans | rod 0.028 × 0.09 along z, 10 seg. | `chrome` | (±0.24, 1.56, 0.345) |
| Tape off each reel | box 0.005 × 0.5 × 0.034 | `tape` | (±0.722, 1.95, 0.355) |
| Tape to the heads | box 0.47 × 0.005 × 0.034, rz = 0.305·side | `tape` | (0.462·side, 1.63, 0.355) |

Flushed with shadows cast and received.

**Reels**: one reel body is modelled once and cloned twice per machine. The flange is a `Shape` circle of radius 0.36 with three holes of radius 0.105 at radius 0.205 (angles 0°, 120°, 240°), extruded 0.007 deep with no bevel (20 curve segments) in `aluminium`, at z = 0 and z = 0.046; the tape pack, rod 0.27 × 0.039 along z `tape` (36 seg.) at z = 0.0265; the hub, rod 0.09 × 0.07 along z `steelDark` (20 seg.) at z = 0.027, a spindle rod 0.032 × 0.1 along z `chrome` (12 seg.) at z = 0.03, and three pins rod 0.014 × 0.085 along z `chrome` (6 seg.) at (cos(i·2.094 + 1)·0.055, sin(i·2.094 + 1)·0.055, 0.03). The kits are flushed in the order flanges, pack, hub, so the tape pack is child 1. For each machine at x and side ±1, a mount group at wall point (x + 0.46·side, 2.26, 0.645) with `rotation.y = turn` holds a clone; the left reel's pack is full size and the right one is scaled (0.72, 0.72, 1); the starting angle is `rotation.z = 3x + side`.

While `now < reelsUntil` (and not reduced motion) each reel turns `rotation.z −= dt · 2.2 · (index odd ? 1 : 0.8)`. `runReels(ms, now)` sets `reelsUntil = now + ms`; main.ts calls it for every Narrator line with `ms = text.length · 60`.

### 3.14 Cable trays and floor cables

**`tray(kit, from, to, random)`**, a ladder tray at `TRAY_Y` = 3.36 above the racks, along the wall from `from` to `to`:

- two rails box (to − from) × 0.06 × 0.02 `galvanised` at (middle, 3.36, 0.14 and 0.46);
- rungs box 0.03 × 0.02 × 0.32 `galvanised` at x = from + 0.15, then every 0.3 while x < to, at (x, 3.34, 0.3);
- brackets every 1.6 from from + 0.4: box 0.04 × 0.04 × 0.5 at (x, 3.3, 0.25) and box 0.04 × 0.3 × 0.04 at (x, 3.17, 0.02), `steelDark`;
- six cables in the order `[rubber, rubber, cableGrey, cableRed, rubber, cableOchre]`: cable i at z = 0.19 + 0.045i through points every 0.9 from from + 0.05, `(x, 3.38 + r·0.03 + (i mod 2)·0.03, z + (r − 0.5)·0.03)`, plus a last point (to − 0.05, 3.39, z); radius 0.02 + (i mod 3)·0.006; 5 sides; steps = 3 × number of points.

**`floorCables(kit, runs, random, spread = 1)`**: for each run [from, to] along the wall, radius = 0.024 + r·0.016; points start (from, 0.2, 0.72), (from, radius, 0.86); steps = max(3, round(|to − from| / 1.1)); reach = (1.1 + r·1.3)·spread; for i = 1 .. steps − 1 with t = i/steps, `(from + (to − from)·t + (r − 0.5)·0.5, radius, 0.9 + sin(t·π)·reach + (r − 0.5)·0.35)`; then (to, radius, 0.86), (to, 0.2, 0.72). Material `rubber` with probability 0.75, else `cableGrey` (drawn after the points); 6 sides; steps = 8 × number of points. The cables bow out at most about 3.5 m from the wall (0.9 + 2.4 + 0.175), clear of the seats.

### 3.15 Emergency lamps

Three red lamps at the positions of the emergency lights in `EMERGENCY_POSITIONS` (section 4.1): on the left wall at wall x = 4, on the right wall at wall x = −4, on the front wall at wall x = 0 (world (−9.2, 3.8, −4), (9.2, 3.8, −4), (0, 3.8, 8.7)). With `along` the wall x and y = 3.8:

| Part | Geometry | Material | Position |
| --- | --- | --- | --- |
| Back plate | box 0.2 × 0.26 × 0.03 | `steelDark` | (along, 3.8, 0.015) |
| Arm | box 0.07 × 0.07 × 0.3 | `steelDark` | (along, 3.9, 0.15) |
| Cap | rod 0.1 × 0.07 along y, 12 seg. | `steelDark` | (along, 3.87, 0.3) |
| Glass | `CapsuleGeometry(0.07, 0.09, 4, 12)` | `emergencyGlow` | (along, 3.75, 0.3) |
| Guard rings | ring 0.09, 0.006 along y, 16 seg. | `steelDark` | (along, 3.78 and 3.70, 0.3) |
| Guard bars, 4 | rod 0.006 × 0.2 along y, 4 seg. | `steelDark` | (along + cos(iπ/2)·0.09, 3.73, 0.3 + sin(iπ/2)·0.09) |

Each has an additive halo sprite (halo texture, colour `0xff2a16`) 2.2 × 2.2 at (along, 3.75, 0.3), in the wall group. The front-wall lamp and halo are cut away from the default view; its light still shines.

### 3.16 Painted faces

`src/client/scene/roomPanels.ts` paints everything that is not photographed. Colours used throughout: `GREEN = '#4dff96'`, `AMBER = '#ffb648'`, `RED = '#ff4d3a'`.

**The `Painter`** keeps three canvases that are drawn at the same time, so relief and glow always line up with the picture:

- `colour`: the picture, filled with the base colour;
- `relief`: a height map, grey levels 0..1, filled with `REST` = 0.5 (the flat face). Higher is raised, lower is recessed. Turned into the normal map;
- `glow`: the emissive map, drawn at `glowScale` = 0.5 of full size (the context is scaled, so the same coordinates work), filled black.

Every drawing call takes `(…, colour, level, glow)`, and draws on each layer whose value is not null: `rect`, `disc`, `line` (round joins and caps), `ring` (stroked circle), `outline` (stroked rectangle), `text(text, x, y, size, colour, glow, align = 'left', level)` in `bold <size>px "Courier New", monospace` with a middle baseline. Helpers: `plate(x, y, w, h, colour, level = 0.62)` = a dark border (`#0a0b0c`, level 0.3), the inner plate inset 2 px, and a `screw` 11 px in from each corner; `screw(x, y, r = 4)` = disc `#8f9498` level 0.8 with a slot line `#2a2d30` (width 1.4, level 0.45); `lamp(x, y, r, colour, lit)` = bezel disc r + 2 `#0c0d0e` level 0.72, lens disc r in the colour (or `#2a2f2c` when off) level 0.85, glowing in the colour when lit; `setLamp(x, y, r, colour | null)` repaints only the glow (black disc r + 1.5, then the colour); `wear(random, grain = 14, smears = 10)` adds per-pixel noise of ± grain/2 to RGB and `smears` radial dark smudges (radius width·(0.08 … 0.30), centre alpha 0.08 … 0.22); `ink` gives the raw colour context. Fonts are system fonts ("Courier New", "Arial Narrow"); where missing, the browser's fallback is used.

| Painter | Canvas | Used for | Contents |
| --- | --- | --- | --- |
| `rackPanel(random)` | 512 × 1280, base `#141516` | Rack faces (5 variants) | Modules stacked from the top in 64 px units (20 units). Each step draws a kind by weight (lamps 5, switches 4, meters 3, scope 3, patch 4, vent 2, blank 2, readout 2) that fits the space left and differs from the previous one, with up to 12 tries, else `blank`. Heights in units: lamps 3, switches 2, meters 3, scope 4, patch 3, vent 2, blank 1, readout 2. Then two mounting rails (x = 0 and 494, 18 px wide, `#3b3f43`, level 0.58) with holes (r 3, `#08090a`) every 32 px from y = 16; `wear(12, 8)`. Returns the painter, the module list (top and height as fractions, jack positions) and every lamp (for blinking). |
| — `lamps` module | | | Plate `#16181a`; title "`<LABEL>` REGISTER"; 4 rows × 16 lamps (r 5) at (54 + 27c, y + 44 + 36r), green if r < 0.72, else amber if a second r < 0.75, else red (about 72 / 21 / 7 %), each lit with odds 0.5; row numbers "00", "04", "08", "12" at x = 34 |
| — `switches` | | | Plate `#8a8774` (40%) or `#2a2e32`; title a label in `#101010`; 12 toggles at x = 64 + 35i: a lamp (r 4) at y + 40 (every fifth red, else amber, lit with odds 0.45), a base disc (r 9) at y + 78, a lever up or down 13 px (width 5.5, `#cfd2d4`, level 0.98), the number "01" … "12" at y + 110 |
| — `meters` | | | Plate `#2f3338`; three meters 124 × 96 at x = 50 + 146i, y + 22, with a cream face `#d9cfa4` (glow `#4f3a14`), a scale arc from 1.22π to 1.78π, a red zone 1.66π to 1.78π, a needle at a random angle, a unit label "dB", "mA", "kV" or "VU"; six knobs (r 14) below |
| — `scope` | | | Plate `#24272a`; a green oscilloscope trace in a 240 × 176 screen; title "SCOPE n" (n 1 … 8); 3 × 2 knobs (r 17); three lamps (two green, one red, odds 0.7) |
| — `patch` | | | Plate `#1d1f21`; title "PATCH FIELD"; 4 rows × 14 jacks (r 8, hole r 4.5) at (60 + 30.5c, y + 46 + 38r), recorded as fractions for the cords |
| — `vent` | | | Plate `#292c2f`; three columns of 120 × 5 slots every 11 px |
| — `readout` | | | Plate `#191a1c`; an amber seven-segment style window: ghost digits "8888.88" in `#2e1a06` under a random "NNNN.NN" in amber (also in the glow); two knobs (r 18); title "CYCLE COUNT", "ELAPSED" or "LOAD kW" |
| — `blank` | | | Plate `#33373b`; a label plate `#a9a48c` with "UNIT nn-X" (nn 10 … 89, X one of A, B, C, D) |
| `tapeDeckPanel(random)` | 720 × 560, base `#757d72` | Tape bay | Plate `#7b8478`; a recessed tape channel (width 26) from each reel down to the heads; the head block with five bright heads; a dark label plate with "MAGNETIC TAPE UNIT" (size 17, `#d8d2b8`); two reel recesses (r 150 at x = 176 and 544, y 200) with hubs (r 26); `wear(14, 9)`. No glow. |
| `tapeControlPanel(random)` | 720 × 400, base `#1c1e20` | Tape machine lower front | Plate `#2b2f33`; two VU meters 180 × 112 at x = 60 and 260 with orange faces `#f0c078` (glow `#a8641c`) and needles; a name plate `#a9a48c` at (480, 40, 190, 112) with "NARRATOR" (size 34) and "SESSION CONTROL" (size 14) in `#1c1b17`; eight 46 px push buttons, lit or not: green on, cream off, cream on, amber off, amber on, cream off, red off, red on; four vent blocks; `wear(12, 7)` |
| `instrumentPanel(random)` | 368 × 304, base `#2a2d30` | Oscilloscope trolleys | Plate `#8d8a78`; a 216 × 180 green trace (2 cycles); three knobs (r 20); "SOUND MONITOR" (size 15); four lamps (r 5; three green, the last red; the third unlit) |
| `breakerPanel(random)` | 440 × 600, base `#4e5646` | Breaker cabinet | Plate `#566050`; outline; label plate with "MAIN BUS  480V" (two spaces, size 18); three round meters (r 37, cream, glow `#3d2c10`); 2 × 6 breakers with toggles (80% up) and a lamp each (80% green, else red, lit); a yellow `#d8a81e` warning sign with a black triangle and exclamation mark, "DANGER" (size 22) and "HIGH VOLTAGE" (size 13); a handle; `wear(16, 12)` |
| `keypadPanel()` | 144 × 208, base `#2a2d30` | Door keypad | Plate `#33373b`; a dark window glowing `#3a0a04` with "LOCKED" in red (size 15, glowing); 4 × 3 keys `#b7b3a2`; a lit red lamp and an unlit green one; a card slot |
| `lockerPanel(random, n)` | 180 × 760, base `#46534b` | Locker doors | Door `#4a5850` with two groups of vent slots, a handle recess and handle, the two-digit number n (size 50, `#c9c7b4`) at (90, 200); `wear(18, 9)` |
| `keyboardPanel()` | 256 × 96, base `#17181a` | Terminal keyboards | 4 rows × 14 keys 13 × 16 at (9 + 17c + 4·(r mod 2), 8 + 21r), a 98 px space bar in row 3 from column 4; key colour `#8c3a2e` when (7c + r) mod 11 = 0, else `#4a4d50`; level 0.95 |
| `terminalScreen()` | 256 × 176 plain canvas | Terminal screens (colour and glow) | Background `#10301d`; header bar `#eaffef` (10, 10, 236, 20) with "PLAYER TERMINAL" in the background colour at (18, 21); lines at x = 12, y = 50 + 22i in `#eaffef`: "LINK ........ SEALED", "CHAT HISTORY NONE", "MEMORY ...... NONE", "", "> AWAITING TURN"; a cursor block (162, 130, 11, 17); scanlines `rgba(0,0,0,0.3)` 1 px every 3 px. Font `bold 15px "Courier New", monospace`. |
| `tablePlate(random)` | 1024 × 1024, base `#7d8387` | Table top | 520 brushed arcs round the centre (radius r·512·1.02, length 0.4 … 3.0 rad, white 0.03 … 0.10 or black 0.04 … 0.13 alpha, width 0.6 … 2.2); 70 straight scratches; recessed seams at radius 150, 352 and 472 px; 24 bolts on radius 412; a centre boss (r 60 and 52) with 12 square holes on radius 36; `wear(10, 16)` |
| `signPlate(text, w = 512, h = 112)` | w × h, base `#c9c1a2` | Door signs | The whole plate glows in its cream colour (glow `#c9c1a2`), with a dark `#1b1b18` outline 8 px in (width 6) and the text centred, size 0.56·h, recessed (level 0.46) and dark in the glow, so the sign reads in the dark; screws at x = 22 and w − 22 |
| `hazardStripes(random)` | 512 × 96 | Floor at the door | Yellow `#b08a24` with black `#17171a` diagonal bands every 96 px; 900 scuffs cut out |
| `stencil(lines, random, colour = '#d9d4bf')` | 1024 × (128·lines + 32), transparent | Wall lettering | Each line in `900 <size>px "Arial Narrow", "Arial", sans-serif`, size 118 shrinking by 6 until it is at most 980 px wide, centred at (512, 80 + 128i); a 5 px band cleared through the middle of each line (stencil bridges); 2600 random specks cut out |
| `streaks(random)` | 256 × 512, transparent | Wall water marks | 16 vertical gradient runs, dark brown fading down, blurred 2 … 6 px |
| `shade()` | 4 × 128 | Corner shading | Black, alpha 0.85 at the bottom, 0.42 at 25%, 0.12 at 60%, 0 at the top |
| `halo()` | 128 × 128 | Glow sprites | Radial white, alpha 1, 0.6 at 25%, 0.18 at 55%, 0 at the edge |
| `lightShaft()` | 256 × 256 | The tube's light shaft | White with alpha max(0, 1 − abs(x − 0.5) / (0.2 + 0.3·down))^1.6 · (1 − down)^1.3, with x and down running 0 … 1 across and down the canvas: narrow and bright at the top, wide and faint below |

Oscilloscope traces (`trace`): a dark green screen `#04130b` (glow `#06281a`), a graticule of 5 vertical and 3 horizontal 1 px lines, and a 61-point wave `sin(2π·cycles·t + phase)·0.55 + sin(2π·cycles·3.7·t + phase)·0.25 + noise·0.35`, shaped by `sin(πt)^0.6`, drawn 2.6 px wide in `#7dffb0` on both colour and glow. Knobs (`knob`): three concentric discs and a pointer line at a random angle.

### 3.17 Text painted into the scene

Use the Narrator as the single referee identity. Confirm these art defaults in
[project decisions](11-decisions-and-release-gates.md) before final export.
Keep text centralized so canvases and UI vocabulary remain consistent.

| Surface | Proposed text |
| --- | --- |
| Back-door sign | CONTROL ROOM |
| Back-wall stencil | LEVEL B4 / TABLE CHAMBER |
| Front-wall stencil | SESSION IN PROGRESS / ACCESS RESTRICTED |
| Side-door sign | NO RE-ENTRY |
| Tape-machine plate | NARRATOR / SESSION CONTROL |
| Tape bay | MAGNETIC TAPE UNIT |
| Seat screen | PLAYER TERMINAL; LINK ........ SEALED; CHAT HISTORY NONE; > AWAITING TURN |
| Door keypad | LOCKED |
| Breaker cabinet | MAIN BUS 480V; DANGER; HIGH VOLTAGE |
| Trolley | SOUND MONITOR |
| Racks | BUS, SYNC, CLOCK, RELAY, CORE, LINE, GATE, PHASE, CARRIER, STORE, SENSE, DRIVE |
| Technical labels | PATCH FIELD, SCOPE, CYCLE COUNT, ELAPSED, LOAD kW, UNIT, dB, mA, kV, VU |
| Lockers | 11–16 |

Props are decorative. Doors create no alternative elimination/re-entry rule.
Screens must never disclose private targets, hidden roles, or a speech log.

### 3.18 Per-frame room update

`BunkerRoom.update(dt, now, viewPosition, reducedMotion)`:

1. Turn the reels while the Narrator line lasts (section 3.13).
2. Every 160 ms, blink four lamps on one rack variant (section 3.12).
3. Follow the tube: `tube = min(1, tubeGlow.emissiveIntensity / 1.3)`; `surfaces.setLight(tube)` (reflections); the tube halo takes the tube's emissive colour with opacity `0.7·tube`; the light shaft takes the same colour with opacity `0.07·tube`; the emergency halos have opacity `min(0.7, emergencyGlow.emissiveIntensity · 0.3)`.
4. The cut-away rule for the four walls and the ceiling (section 3.2).

The door lamp, its halo and its light do not change.

### 3.19 Fallen automatons

Three wrecked automatons lie on the floor at every table of up to 13 seats: set dressing that says machines have died in this room before ([build/17](17-fallen-automatons.md), decision D-16). They are three poses of one robot, tied to no player and no elimination, and static.

**Files** (`build/assets/runtime/public/models/fallen-automaton/`, restored into `src/client/public/models/fallen-automaton/` by `npm run assets:restore`, `predev` and `prebuild`):

| File | Size | Contents |
| --- | --- | --- |
| `robot_default.gltf` + `.bin` | 52,937 + 969,420 B | The pose it was modelled in. |
| `robot_hands_extended.gltf` + `.bin` | 57,266 + 991,908 B | Arms straight out, palms down, left leg straight. The right leg is cut below the knee: `shin_R` (with `foot_R`) lies beside the thigh, which ends in `knee_stump_R`. |
| `robot_headless.gltf` + `.bin` | 57,144 + 969,024 B | No head: `neck_stump` under `torso`. Both hands cut at the wrist: `hand_L` and `hand_R` lie nearby, and the forearms end in `wrist_stump_L` / `wrist_stump_R`. Right arm overhead, left arm along the body, left knee raised. |

- glTF 2.0, separate `.gltf` + `.bin`, one buffer each; no extensions, no Draco, no images, textures, UVs or tangents. The plain `GLTFLoader` reads them.
- Metres, +Y up. The origin is the centre of the body on the floor (lowest vertex at y = 0); the head points to −X and the robot's left to −Z; about 3.2 m head to toe.
- Seven single-sided `MeshStandardMaterial`s with metallic-roughness factors only: `Automaton | worn steel`, `| edge steel`, `| blackened iron`, `| tarnished brass`, `| joints and sockets`, `| dead lenses`, `| old copper wires`. The headless file has six (`dead lenses` is only in the head).
- About 54,500 triangles per robot plus about 1,100 per stump.
- Node tree: `FallenAutomaton` → `torso` (→ `head` or `neck_stump`, `upper_arm_* → lower_arm_* → hand_*` with `wrist_stump_*` in headless, `thigh_* → shin_* → foot_*` with `knee_stump_R` in hands_extended), `debris`, and the severed pieces straight under the root (`shin_R → foot_R` in hands_extended, `hand_L` and `hand_R` in headless). Every part's origin is on its joint.
- `build/assets/pipeline/fallen-automaton/build.py` regenerates the six files byte for byte in Blender 5.2; neither it nor `render.py` runs in the game build.

**Scale and placement** (`src/client/scene/fallenAutomatons.ts`): `AUTOMATON_SCALE = 0.66` on every robot (a little over 2.1 m head to toe). `AUTOMATON_PLACEMENTS`, in room coordinates with `yaw` as `rotation.y`:

| Pose | x | z | yaw | Where | Closest to the table centre | Margin to the nearest wall |
| --- | --- | --- | --- | --- | --- | --- |
| `headless` | −5.8 | −3.8 | 0.45 | Back left, between the table and the left racks | 5.878 m | 2.55 m |
| `hands_extended` | 5.5 | −3.4 | π − 0.3 | Back right, in front of the tape machines | 5.562 m | 3.00 m |
| `default` | −5.6 | 4.4 | −0.4 | Front left, near the lockers | 6.154 m | 2.96 m |

Against the hatch frames of §5.1 (`seatRadius`, `pointInsideAnyFrame`), every vertex is clear at every table of up to 13 seats. Bigger tables push the ring out (at 16 seats the seat radius is 5.710 m and a frame corner reaches 6.799 m): `hands_extended` meets a frame from 14 seats, `headless` from 15 and `default` at 16. They lie clear of the floor cables (§3.14) and the doors.

**Loading** (`FallenAutomatons`):

- URL `${BASE_URL}models/fallen-automaton/robot_<pose>.gltf`. Each pose is fetched once through an injectable `AutomatonFetcher` (the default uses `GLTFLoader.loadAsync`); a pose placed twice would `clone()` its scene and share geometry and materials.
- One material is kept per name across the three files; duplicates are swapped out and disposed of. Each kept material gets `surfaces.reflect(material, 0.9)` once, so its metal reflects the room and dims with the tube like the racks. Every mesh casts and receives shadows.
- The robots go into one group, `fallen-automatons`, each at (x, 0, z) with `rotation.y = yaw`, scale 0.66 and the name `automaton-<pose>`. The group joins the room's `persistent` group only once all three are placed, so it is never cut away with a wall.
- `BunkerRoom` starts the load from its constructor, in the background, only with a real renderer or an injected fetcher (`RoomOptions.fetchAutomaton`, `GameSceneDeps.fetchAutomaton`). Nothing waits for it.
- **Table size**: `BunkerRoom.layout(count)` sets the group's `visible` to `count <= AUTOMATON_MAX_SEATS` (13). All three show or hide together and none moves. A load that finishes after a layout keeps that visibility, so a 16-seat table never flashes a robot; before any layout they are shown. Hidden robots still load.
- **Failure**: if any file fails, the poses that did arrive are disposed of, nothing is added, and one `console.warn` names the fallen automatons. No retry, no error on screen.
- **Dispose**: `BunkerRoom.dispose()` disposes of the robots' geometry and shared materials (never the room reflection) and removes the group. A load that finishes after disposal is disposed of at once and never added.
- Picking stays character-only (`pickAt` tests only `character.pickables()`). Lighting, fog, the CRT pass, the cameras, first person and reduced motion are unchanged.

## 4. Lighting per phase

`src/client/scene/lighting.ts`. "Everything here is computed from public state only, so what the room looks like can never say what happened in secret": the lighting depends only on the phase, the mode and who holds the turn.

### 4.1 The light rig

`PhaseLighting` is created in the `GameScene` constructor before the room (the room hands it the tube and emergency glass materials) and adds these to the scene. three r185 uses physical light units (intensity in candela for point and spot lights).

| Light | Constructor | Position | Shadows | Driven by |
| --- | --- | --- | --- | --- |
| Ambient | `AmbientLight(colour, intensity)` | — | — | `live.ambientColor`; intensity `live.ambient · (0.35 + 0.65·tube)` |
| "Sun" (key light) | `DirectionalLight(colour, intensity)` | (6, 12, 4), aimed at the origin | Yes: map 2048 × 2048, shadow camera left −8, right 8, top 8, bottom −8, far 40, `normalBias` 0.025 | `live.sunColor`; intensity `live.sun · tube` |
| Tube lamp | `PointLight(colour, intensity, 18, 1.6)` (distance 18, decay 1.6) | (0, 4.7, 0) | Yes (three's default 512 × 512 cube map) | `live.lampColor`; intensity `live.lamp · tube` |
| Spotlight | `SpotLight(colour, 0, 20, 0.32, 0.6, 1)` (distance 20, angle 0.32 rad = 18.3°, penumbra 0.6, decay 1) | (0, 7, 0); its target is a separate `Object3D` added to the scene | No | colour `live.spotColor`; intensity and target, section 4.5 |
| Emergency lights × 3 | `PointLight(0xff2312, 0, 18, 1.4)` | `EMERGENCY_POSITIONS`: (−9.2, 3.8, −4), (9.2, 3.8, −4), (0, 3.8, 8.7) (left, right and front walls) | No | intensity `live.emergency` |
| Door light (in room.ts) | `PointLight(0xff3a24, 9, 10, 1.5)` | (0, 3.3, −7.9) | No | constant |

The sun and spotlight sit above the ceiling slab; since the ceiling casts no shadow, they light the room through it.

### 4.2 Levels per phase

`LEVELS`. `mist` is the fog's optical depth per metre at floor level; `haze` is how much light the mist catches (it multiplies the fog colour: 1 is pale smoke, near 0 is a murk you cannot see).

| Phase | background | ambient | sun | lamp (tube) | emergency | spot | mist | haze | Intent |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `lobby` | 0.8 | 0.5 | 0.9 | 1.2 | 0 | 16 | 0.54 | 0.5 | Start-up value only (the game screen is not shown in the lobby) |
| `intro` | 0.8 | 0.5 | 0.9 | 1.2 | 0 | 16 | 0.54 | 0.5 | Neutral |
| `blackout` | 0.3 | 0.14 | 0 | 0 | 16 | 0 | 0.9 | 0.16 | The tube is out; only the emergency lights; red murk |
| `lights_on` | 1 | 0.62 | 1.5 | 1.5 | 0 | 16 | 0.48 | 0.62 | Brightest |
| `day_status_vote` | 1 | 0.62 | 1.5 | 1.5 | 0 | 16 | 0.48 | 0.62 | Same as `lights_on` (the morning show of hands; nobody holds the floor) |
| `day_discussion` | 0.8 | 0.58 | 1.05 | 1.2 | 0 | 26 | 0.64 | 0.5 | Dim enough that the spotlight on the speaker stands out |
| `day_accuse` | 0.6 | 0.32 | 0.5 | 0.8 | 3 | 20 | 0.72 | 0.32 | Darker, a hint of red |
| `day_trial` | 0.3 | 0.13 | 0.1 | 0.25 | 0 | 46 | 0.9 | 0.16 | A hard light on the accused, the room dimmed |
| `day_vote` | 0.3 | 0.13 | 0.1 | 0.25 | 0 | 46 | 0.9 | 0.16 | Same as `day_trial` |
| `day_result` | 0.5 | 0.28 | 0.4 | 0.6 | 0 | 30 | 0.72 | 0.28 | In between |
| `game_over` | 0.8 | 0.5 | 0.9 | 1.2 | 0 | 16 | 0.54 | 0.5 | Neutral |

`day_status_vote` reuses the `lights_on` values.

### 4.3 Tones per mode

`TONES`. Same brightness in both modes, different colour: infiltratorSide `'ai'` (AI Infiltrators among human Hunters) is "warm and desperate"; `'humans'` (human Infiltrators among AI Hunters) is "cold and clinical".

| Mode | background | fog | ambient | sun | lamp | spot |
| --- | --- | --- | --- | --- | --- | --- |
| `'ai'` | `0x2a2118` | `0xb09a7c` | `0xffd9ad` | `0xffdca6` | `0xffb35e` | `0xffe6bb` |
| `'humans'` | `0x17252f` | `0x8aa5bd` | `0xbcd6ff` | `0xd2e5ff` | `0xc6e0ff` | `0xe9f4ff` |

`BLACKOUT_AMBIENT = 0xff4a38` replaces both the ambient colour and the fog base colour in the blackout, whatever the mode.

### 4.4 Resolving a preset

`lightingFor(phase, side)` returns the levels plus:

```
backgroundColor = Color(tone.background) × background
fogColor        = Color(phase === 'blackout' ? 0xff4a38 : tone.fog) × haze
ambientColor    = phase === 'blackout' ? 0xff4a38 : tone.ambient
sunColor = tone.sun;  lampColor = tone.lamp;  spotColor = tone.spot
```

The multiplications act on three's linear colour values (the hex values are sRGB and converted on construction).

### 4.5 Transitions, the tube flicker and the spotlight

`setPhase(phase, side, now, reducedMotion)` does nothing if neither changed. Otherwise it sets the goal preset and starts the **flicker** (`flickerFrom = now`) only for a real change from `blackout` to `lights_on` without reduced motion, so a reconnect during lights on arrives with the tube steady.

`update(dt, now, spotOn, reducedMotion)`, every frame:

```
rate = phase === 'blackout' ? 7 : flickering ? 8 : 1.4          // per second; the tube dies at once
k    = reducedMotion ? 1 : min(1, dt·rate)
live.ambient, live.sun, live.lamp, live.emergency, live.mist += (goal − live)·k
live.backgroundColor, fogColor, ambientColor, sunColor, lampColor, spotColor lerp toward goal by k
if flickering and now − flickerFrom ≥ FLICKER_MS (1600): stop flickering
tube = flickering ? tubeFlicker(now − flickerFrom) : 1
tubeFlicker(ms) = 1 if ms ≥ 1600; 0.8 if 300 ≤ ms < 430 or 950 ≤ ms < 1080; else 0.04
                  // two short flashes before the tube catches: well under three flashes a second

scene.background = live.backgroundColor
groundFog.update(live.fogColor, live.mist, dt, reducedMotion)
ambient: colour live.ambientColor, intensity live.ambient·(0.35 + 0.65·tube)
sun:     colour live.sunColor,     intensity live.sun·tube
lamp:    colour live.lampColor,    intensity live.lamp·tube
emergency lights: intensity live.emergency
emergency lamp glass: emissiveIntensity = live.emergency / 6      (emissive colour 0xff2312)
tube glass:           emissive = live.lampColor, emissiveIntensity = min(1.6, live.lamp·tube·1.3)

spot.color = live.spotColor
if spotOn and goal.spot > 0:
    spotTarget.position.lerp(spotOn, reducedMotion ? 1 : min(1, dt·6))
    spot.intensity += (goal.spot − spot.intensity)·(reducedMotion ? 1 : min(1, dt·4))
else:
    spot.intensity *= reducedMotion ? 0 : max(0, 1 − dt·3)
```

Reduced motion makes spotlight changes immediate. The spot is not dimmed by tube flicker.

### 4.6 What else follows the light

- The tube glass, its halo, its light shaft and every reflective material fade with the tube (section 3.18), so at blackout the metal stops gleaming.
- The emergency lamp glass and halos glow with the emergency level (16 at blackout gives emissive 2.67 and halo opacity 0.7; 3 in `day_accuse` gives 0.5 and 0.15).
- **Seat terminals** (`refreshTerminals`, `src/client/scene/scene.ts`), run from `setPlayers` and `setPhase`: a screen is `off` (emissive 0) in the blackout or when its owner is out, `active` (1.8) for the resting lit seat (the turn holder), `idle` (0.35) otherwise.

### 4.7 Who the spotlight falls on

- `litSeat(phase, speaker, suspects)` is the **resting** seat: the speaker if there is one, else in `day_trial` the first accused (`suspects[0]`), else nobody. main.ts computes it on every state message from `currentSpeakerSeat` and `suspects` and passes it to `setPhase`.
- Each frame the spot aims at `focus` if there is one, else at the resting seat if that character is still in the game (section 2.5). `focus` is whatever `setSpeaker` last set (the seat whose message is on display, the vote candidate being asked about, the seat voted out), your own seat during Find me, or the character being voted out during the vote-out shot.
- The aim point is the chest, local (0, 1.1, 0), except during a vote-out shot, when it is the hatch at (x, 0.2, z).
- The camera does not follow the resting seat: only the light does.

### 4.8 Accusation lines

When accusations are revealed in `day_accuse`, a red line joins each accuser to each player they accused. `accusationLines(phase, revealed, result)` returns `[accuser, accused]` pairs only when `phase === 'day_accuse'`, `revealed` and a result exist (one pair per accuser in each tally); otherwise `[]`. `GameScene.setAccusationLines(pairs)` rebuilds one `LineSegments` (created in the constructor with `LineBasicMaterial({ color: 0xff2a1a, toneMapped: false, fog: false })`, `frustumCulled = false`) only when `JSON.stringify(pairs)` changed. Each segment runs straight across the table at `ACCUSATION_LINE_Y` = 1.3 (above the table top, below most faces) between the two seat positions. WebGL draws lines 1 px wide on every screen.

## 5. Table, seats, terminals, hatches and floor

### 5.1 Seat layout

Create one character, terminal, hatch, and floor opening per public player.
Recreate layout when the game identity or seating changes; update repeated
snapshots in place. Seat 0 is on `+z`; angle is
`(seat / count) × 2π + π/2`; position is
`(cos(angle) × radius, 0, sin(angle) × radius)`, facing the table centre.
Apply the same transform to the hatch and its floor opening.

Size the circle for the full 1.54 m square outer frame, not only the opening.
A conservative initial rule is:

```text
frameDiameter = sqrt(2) × 1.54
radius = max(3.2, (frameDiameter + 0.05) / (2 × sin(π / count)))
tableRadius = radius - 0.85
terminalRadius = tableRadius - 0.3
```

This circumcircle bound leaves 5 cm clearance between neighboring bounding
circles. A tighter oriented-square layout is acceptable if tests establish
positive clearance for all 4–16 counts. Verify walls, props, cables, table,
and camera framing at 16 seats too. Derive all positions from one layout.
Dispose per-game resources on replacement. Apply current alive/disclosure/
self-marker/hatch state after construction; restored eliminated players do
not fall again.

### 5.2 The table


- **Top**: `CircleGeometry(1.975, 72)` rotated −π/2 at y = 1.01, receives shadows, with `material({ face: face(tablePlate(seeded(3)), 1.6), glow 0, roughness 0.38, metalness 0.7, gleam 2 })`: brushed steel with seams, 24 bolts and a centre boss (section 3.16). The circle's UVs map the 1024 px painting across the disc.
- **Rim and apron**: `LatheGeometry` with 72 segments of the profile (radius, height relative to the top) `[0.5, −0.085] [1.8, −0.085] [1.8, −0.2] [1.86, −0.2] [1.86, −0.085] [1.975, −0.085] [2, −0.07] [2, −0.012] [1.975, 0]` in `steel`, at y = 1.01, casting shadows: an underside, a deep apron ring at radius 1.8 to 1.86 hanging 0.2 below the top, and a rolled edge out to radius 2.
- Top and rim are in the `tableTop` group, which `layout()` scales by `(s, 1, s)` with `s = (seatRadius − 0.85) / 2`, so the table edge always ends 0.85 m in front of each character.
- **Pedestal** (not scaled), flushed into the scene with shadows: `LatheGeometry` with 40 segments of `[0.95, 0] [0.95, 0.04] [0.82, 0.07] [0.64, 0.13] [0.6, 0.2] [0.6, 0.78] [0.7, 0.86] [0.7, 0.93]` in `steel`; two rings (ring 0.602, 0.012 along y, `steelDark`, 40 segments) at y = 0.3 and 0.7; ten bolts rod 0.028 × 0.03 along y `chrome` (6 segments) on radius 0.88 at y = 0.055.

### 5.3 Seat terminals

One terminal body is modelled once with its screen facing local +z, then cloned for each seat by `layout()`.

- **Case**: a side profile in (z, y) `[0.19, 0] [0.19, 0.03] [0.05, 0.075] [0.035, 0.11] [−0.01, 0.385] [−0.04, 0.4] [−0.16, 0.4] [−0.19, 0.33] [−0.19, 0]` as a `Shape`, extruded 0.44 with a bevel (size 0.008, thickness 0.008, 2 segments), turned `rotateY(−π/2)` and moved `+0.22` in x so it is 0.44 wide and centred; `plastic`. The front lip is toward the player (+z); the screen face leans back by `tilt = −atan2(0.045, 0.275)` (9.29°).
- **Bezel**: a 0.4 × 0.254 rectangle with a 0.33 × 0.208 hole, extruded 0.012, `plasticDark`, at (0, 0.249, 0.022) rotated x = tilt.
- **Keyboard**: a plane 0.4 × 0.13 at (0, 0.0635, 0.1235) rotated x = −(π/2 − atan2(0.045, 0.14)) (lying 17.8° from flat), with `material({ face: face(keyboardPanel(), 2.6), glow 0, roughness 0.6, gleam 0.2 })`.
- **Vents**: six boxes 0.3 × 0.004 × 0.012 `plasticDark` at (0, 0.402, −0.06 − 0.017i). **Maker's plate**: box 0.07 × 0.016 × 0.004 `chrome` at (0.15, 0.098, 0.048) rotated x = tilt.
- The body is flushed into a group with shadows cast and received.
- **Per seat**: clone the group, place it at `radial · (tableRadius − 0.3)` at y = 1.01 (radial = unit vector toward the seat) and `lookAt(seat.x, 1.01, seat.z)`. Add the screen: the shared `PlaneGeometry(0.335, 0.212)` at (0, 0.249, 0.027) rotated x = tilt, with its own `MeshStandardMaterial({ color: 0x0c120e, roughness: 0.25, map: screenTexture, emissive: 0x63ff9b, emissiveMap: screenTexture, emissiveIntensity: 0.35 })`. The painted screen (section 3.16) serves as both colour and glow, so only the green text shines.
- `setTerminal(seat, 'off' | 'idle' | 'active')` sets the emissive intensity to 0, 0.35 or 1.8. `clearTerminals()` removes every terminal and disposes its screen material; `resetPlayers()` calls it.

### 5.4 Trapdoors

One `Trapdoor` per seat (`src/client/scene/trapdoor.ts`): a square steel hatch in the floor under the character's feet, over a real hole and an 11 m shaft. The group sits at (seat.x, 0, seat.z) with `rotation.y` = the seat's heading.

| Constant | Value |
| --- | --- |
| `HATCH_HALF` | 0.65 (a 1.3 × 1.3 m opening) |
| `PLEAD_DURATION_MS` | 2800 |
| `DROP_DELAY_MS` | = `PLEAD_DURATION_MS` (2800): support is lost at the end of the plea |
| `DROP_DURATION_MS` | 1450 |
| `HATCH_OPEN_DURATION_MS` | 280 |
| `ELIMINATION_DURATION_MS` | `DROP_DELAY_MS + DROP_DURATION_MS + 700` = 4950 |

Materials: steel `MeshStandardMaterial({ color: 0x283431, metalness: 0.72, roughness: 0.56 })`; frame `({ color: 0x687162, metalness: 0.65, roughness: 0.53 })`; dark `({ color: 0x101817, roughness: 0.92, side: DoubleSide })`; warning `MeshBasicMaterial({ color: 0xbb7650, transparent: true, opacity: 0.5 })`.

Parts (hatch-local, all fixed parts receive shadows), for each side ±1:

- frame bars box 0.12 × 0.08 × 1.54 (frame) at (±0.71, −0.02, 0) and box 1.3 × 0.08 × 0.12 at (0, −0.02, ±0.71);
- shaft walls box 0.05 × 11 × 1.3 (dark) at (±0.65, −5.5, 0) and box 1.3 × 11 × 0.05 at (0, −5.5, ±0.65);
- warning strips box 0.4 × 0.007 × 0.028 (warning) at (0, 0.026, ±0.71);
- bolts `CylinderGeometry(0.025, 0.025, 0.018, 6)` (steel) at (±0.71, 0.028, ±0.7);
- the shaft bottom, `PlaneGeometry(1.3, 1.3)` with `MeshBasicMaterial({ color: 0x010202 })`, facing up at y = −10.9.

Two leaves hang on pivots at x = −0.65 (left) and x = +0.65 (right). Each leaf is box 0.642 × 0.055 × 1.288 (steel, casts and receives shadows) at (±0.325 toward the centre, −0.022, 0), with nine ribs box 0.51 × 0.008 × 0.018 (frame) at (±0.325, 0.009, 0.13i) for i = −4 … 4.

Behaviour:

- `setAngle(t)`: angle = t · 0.48π (86.4°); left pivot `rotation.z = −angle`, right pivot `+angle`, so both leaves swing down into the shaft.
- `trigger(now, instant)` (ignored if already open): mark open; if `instant`, set angle 1 and the warning to `0xff6945` at opacity 0.8 at once, else remember the start time.
- `update(now)` while animating: `t = clamp((elapsed − 2800) / 280, 0, 1)`, angle `1 − (1 − t)³` (ease-out cubic), so the leaves stay shut through the plea and drop open in 280 ms exactly when the character loses support. The warning strips turn `0xff6945` and pulse `0.6 + 0.3·sin(elapsed · 0.016)` (period about 393 ms) during the plea, then hold 0.8. After 4950 ms it stops updating; the hatch stays open.
- `reset()`: closed, warning back to `0xbb7650` at 0.5.

### 5.5 The floor

`GameScene` builds the floor mesh, using the room's `floor` material: a `ShapeGeometry` of the rectangle (±9.5, ±9) with one square hole per seat, the hole's corners being (±0.65, ±0.65) turned by the seat's heading and moved to its position. The shape is drawn in the XY plane (shape y = −world z) and the mesh is rotated −π/2 about x; it receives shadows. `ShapeGeometry` UVs are the shape coordinates in metres, so with the photo's repeat of 1/6.3 the floor photograph repeats every 6.3 m. It is rebuilt whenever the seating is rebuilt. Closed hatch leaves cover the holes.

## 6. Characters

`src/client/scene/character.ts`. Every seat has one `Character`: a `THREE.Group` (rotation order `'YXZ'`, so the fall's tilts never disturb the heading) holding a procedural figure that is built at once and a detailed avatar that replaces it when its GLB has loaded. Picking, name tags, bubbles, rings and eliminations work the same with either.

### 6.1 Character asset contract

Use the 16 distinct rigged GLBs supplied in
`assets/runtime/public/models/realistic/`, with a procedural fallback. They are
converted Microsoft Rocketbox avatars; nothing needs acquiring, licensing or
converting (§9). Appearance must be independent of game kind, team, or role.
The names and heights below describe those supplied files. Alternative licensed rigs can use an explicit
adapter preserving the same eyes, speech, gesture, and fall contracts.

Target cast: self-contained skinned GLBs with no embedded animation tracks and textures initially targeting 1024 px:

| File | Folder | Authored height (`characterHeight`) | Looks like (from the provenance file) |
| --- | --- | --- | --- |
| `Business_Male_01.glb` | male | 1.84 | Dark suit, red tie, short brown hair |
| `Male_Adult_03.glb` | male | 1.76 | Older man, grey hair, textured blazer |
| `Male_Adult_04.glb` | male | 1.91 | Curly hair and beard, dark casual jacket |
| `Male_Adult_05.glb` | male | 1.78 | Older bearded man, outdoor vest |
| `Male_Adult_10.glb` | male | 1.82 | Short dark hair, red track jacket |
| `Male_Adult_12.glb` | male | 1.88 | Dark skin, denim jacket and jeans |
| `Male_Adult_13.glb` | male | 1.73 | Bald head, argyle sweater vest |
| `Male_Adult_17.glb` | male | 1.86 | Dark hair and beard, blue sports jacket |
| `Business_Female_01.glb` | female | 1.76 | Dark skin, short hair, dark trouser suit |
| `Business_Female_02.glb` | female | 1.65 | Older woman with glasses, red blazer |
| `Female_Adult_03.glb` | female | 1.72 | Straight dark hair, purple tunic and trousers |
| `Female_Adult_04.glb` | female | 1.79 | Short blonde hair, brown leather jacket and boots |
| `Female_Adult_06.glb` | female | 1.69 | White headscarf, olive tunic and trousers |
| `Female_Adult_08.glb` | female | 1.74 | Long brown hair, grey tee and jeans |
| `Female_Adult_14.glb` | female | 1.67 | Short brown hair, tied cardigan and jeans |
| `Female_Party_02.glb` | female | 1.81 | Curly dark hair, patterned top and dark skirt |

What the code needs from a model (validate every selected output against this contract):

- A node named `Head`, and the skeleton bones `pelvis`, `spine_01`, `spine_02`, `spine_03`, `neck_01`, `Head`, `clavicle_l/r`, `upperarm_l/r`, `lowerarm_l/r`, `hand_l/r`, `thigh_l/r`, `calf_l/r`, `foot_l/r` (Unreal-style names); the finger bones `thumb_01_l` … `thumb_04_leaf_l` and `index|middle|ring|pinky_01 … _04_leaf` on both hands; the mouth bones `jaw`, `lip_upper`, `lip_upper_l`, `lip_upper_r`, `lip_lower`, `lip_lower_l`, `lip_lower_r`, `mouth_corner_l`, `mouth_corner_r` (children of `Head`/`jaw`). Missing bones are skipped silently (a rig without mouth bones cannot animate speech articulators).
- A mesh whose name contains `eyes` (case-insensitive): here `Eyes`. Its bounds give the first-person eye point.
- Scene extras (glTF `scenes[0].extras`, which three puts in `gltf.scene.userData`): `characterHeight` and voice metadata are consumed; optional fields include `sourceHeight`, `actor`, `intactAuthorMesh`, `eyePosition`, `source`, and `speakingRig`; keep only fields the pipeline or runtime uses.
- Represent hair cards with an explicit material category (the `_opacity` suffix is one option), with `alphaMode: BLEND`, double-sided, and `extras.blendCutoff: 0.02` (read). `Business_Female_02` also has a blended `_glasses` material. Three models (`Male_Adult_12`, `Male_Adult_13`, `Male_Adult_17`) have no `_opacity` material. The proposed material pipeline may include `KHR_materials_specular` (`specularFactor` 0.6, or 0 on the head and hair of `Male_Adult_04` and `Female_Party_02`), handle both `MeshPhysicalMaterial` and `MeshStandardMaterial` through the same required visibility, shadow, and highlighting contracts.

### 6.2 Which seat gets which avatar

`src/client/scene/characterAssets.ts`. The URL list is the eight male files in the order of the table above, then the eight female files, as `${import.meta.env.BASE_URL}models/realistic/male-characters/<file>?v=2` and `…/female-characters/<file>?v=2` (replace the example version with a manifest content hash).

```ts
// Repeatable shuffle: every client in a room sees the same avatars.
export function getCharacterModelOrder(seed: string): string[] {
  let state = 2166136261;                                   // FNV-1a over the seed's UTF-16 code units
  for (let index = 0; index < seed.length; index++) {
    state = Math.imul(state ^ seed.charCodeAt(index), 16777619) >>> 0;
  }
  if (state === 0) state = 1;
  const models = [...CHARACTER_MODEL_URLS];
  for (let index = models.length - 1; index > 0; index--) { // Fisher–Yates with xorshift32
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    const other = Math.floor((state >>> 0) / 4294967296 * (index + 1));
    [models[index], models[other]] = [models[other], models[index]];
  }
  return models;
}
```

In `setPlayers`: `seed = players sorted by seat, each as "<seat>:<codename>", joined with "|"`; `order = getCharacterModelOrder(seed)`; then the players sorted by codename (`localeCompare`) take `order[i % 16]` in turn. A table has at most 16 seats, so no avatar repeats. The server-assigned `look` (16 marker colours, one per seat, and one of six skin tones, see 04) does not influence the avatar: the marker colour appears on the name tag and on the fallback figure only. Read the voice variant from explicit manifest metadata, with a documented fallback (used for plea/scream in §6.16).

### 6.3 Loading and fitting an avatar

`loadDetailedModel(url)`:

1. `loadAvatarModel(url)`: one shared `GLTFLoader`; a `Map<url, Promise<Group>>` so each file is fetched and parsed once; a failed load is removed from the map so a later seat can retry.
2. If the character was disposed meanwhile, stop. Otherwise `SkeletonUtils.clone(gltf.scene)`, named `unverifAId character`.
3. Find `Head`. For every mesh: collect eye meshes (`/eyes/i`), cast and receive shadows, `userData.seat = seat`, `userData.sharedAvatarGeometry = true` (so `dispose` leaves the shared geometry alone), replace each material with a per-character copy (one copy per source material). A `MeshStandardMaterial` copy with a numeric `userData.blendCutoff` gets `alphaTest = clamp(blendCutoff, 0, 1)` (so fully clear hair strands do not cast solid rectangular shadows) and is tracked for highlight and ghosting. Every mesh becomes pickable.
4. With the model still unparented: pose it from its T-pose into the relaxed stance (section 6.10, `poseDetailedModel`), measure its precise bounds, scale it uniformly to `clamp(userData.characterHeight, 1.6, 1.98)` (or 1.85 m when the extra is missing), re-measure, and move it so its feet are at y = 0 and it is centred in x and z.
5. Eye point: the centre of the eye meshes' bounding box, with z set to the box's front (`max.z`); also stored relative to the `Head` bone for use during the fall.
6. Remember the base y scale, add the model to the group, cache the rest rotation of every bone in `FALL_BONES`, and prepare the thumbs hand, the talking face and the talking hands (sections 6.10 and 6.12).
7. Re-apply any state that was reached on the fallback while loading: the raised-hand lift and the thumbs lift. Copy the head's base rotation as the fall's head start.
8. Hide the fallback figure, apply the first-person head hiding if active, apply the material state.
9. On any error: `console.warn('Could not load the detailed character model.', error)` and keep the fallback.

### 6.4 The procedural fallback figure

`src/client/scene/character.ts`. Materials: `MeshStandardMaterial({ color, roughness: 0.8, metalness: 0.05 })`. Body colour = `look.color`, legs = body colour × 0.5, skin = `look.skin`. All meshes cast and receive shadows.

| Part | Geometry | Placement |
| --- | --- | --- |
| Legs | `CylinderGeometry(0.1, 0.12, 0.5, 10)` laid along a pivot's +z (0.12 at the foot, 0.1 at the hip) | Pivots at (±0.14, 0.5, 0), pointing down |
| Body | `CapsuleGeometry(0.32, 0.55, 4, 14)` | y = 0.88 (spans 0.285 to 1.475) |
| Head | `SphereGeometry(0.28, 22, 16)` in skin | y = `HEAD_Y` = 1.47 |
| Eyes | two `SphereGeometry(0.045, 10, 8)`, colour `0x1b1b22` (not tracked) | (±0.1, 0.05, 0.24) on the head |
| Arms | `CylinderGeometry(0.07, 0.06, 0.58, 10)` along the pivot's +z from 0 to 0.58, plus a hand `SphereGeometry(0.08, 12, 10)` in skin at z = 0.6 | Right pivot at (−0.4, 1.18, 0), left at (+0.4, 1.18, 0); use mirrored relaxed directions and character-perspective helpers |
| Thumb | `CapsuleGeometry(0.027, 0.09, 4, 8)` in skin, child of the character-left arm pivot, hidden until a thumbs reaction | — |

Name fallback limbs from the character perspective: right at local −x votes; left at local +x gives thumbs. Match avatar and fallback semantics even if helper variable names differ.

### 6.5 Name tag, bubbles, typing dots and badges

Four `CSS2DObject` overlays per character, all hidden when you look out of this character's eyes in first person (section 7.5), and hidden with the group when the character has fallen:

| Overlay | Element and classes | Local position | Anchor (`center`) |
| --- | --- | --- | --- |
| Name tag | `div.tag`, plus `me` (yours), `dead` (out), `typing` (holds the turn) | (0, 2.05, 0) | (0.5, 0.5) |
| Speech bubble | `div.bubble` plus `say`, `pass` or `blocked` | (0, `BUBBLE_Y` = 2.55, 0) | (0.5, 1): bottom centre on the point |
| Typing bubble | `div.bubble.typing` containing `<span class="typing-dots"><i></i><i></i><i></i></span>` | (0, 2.55, 0) | (0.5, 1) |
| Badge | `div.badge` plus `thumbs-up` or `thumbs-down` (or nothing) | (0.55, 1.75, 0), beside the shoulder | (0.5, 0.5) |

- **Name tag content** (`renderLabel`): a `span.swatch` with `background = look.color` and `aria-label="Character colour marker"` (the character's colour marker, 12 × 12 px), a space, for your own seat a `b.you` reading `YOU` and a space, then the codename (`✕ <codename>` when out), then ` · <role label>` once roles are revealed at game over.
- **Bubble** (`setBubble(html, kind)`): sets `innerHTML` (main.ts passes escaped text, or "says nothing", or "Struck by the Narrator", optionally preceded by a `span.bubble-tag` "Challenge to …"; see [07 §6.7](07-client-app-and-hud.md)). `GameScene.showBubble` clears every other bubble first, so only one bubble shows at the whole table. `null` hides it.
- **Typing** (`setTyping(on)`): shows the typing bubble and adds `typing` to the tag, never for a character who is out. `GameScene.setTyping(seat)` turns it on for one seat and off for all others.
- **Badge** (`setBadge(text, kind, now, ms)`): text and class; it expires at `now + ms` (checked in `update`), or never when `ms = 0`. Any new badge cancels a thumbs reaction on that character.
- Styling (pill tags, cream bubbles with a tail, gold typing bubble with bouncing dots, gold badges, green/red thumbs badges, the `bubble-in` entrance) lives in styles.css and theme.css and is described in [07 §7.9](07-client-app-and-hud.md). Key values: `.tag` 13 px white text on `#101c21eb`, `.tag.me` gold `#e6bd78` with a glow, `.tag.dead` 60% opacity and struck through; `.bubble` max 240 px, `#f3eee3`, 14 px; `.bubble.pass` `#d9dbe3` italic; `.bubble.blocked` `#3a1518` with pink text and a red border; `.badge` gold `rgba(255, 209, 102, 0.9)`, `.badge.thumbs-up` `#4ade80`, `.badge.thumbs-down` `#ff5a5f`.

### 6.6 The "this is you" marker

`markSelf(true)` for your own seat adds the `me` class and the `YOU` chip to the tag, and shows two meshes while you are in the game and not looking out of your own eyes:

- **Arrow**: one `MeshStandardMaterial({ color: 0xffd166, emissive: 0xffb300, emissiveIntensity: 1.2, roughness: 0.4 })` for a `ConeGeometry(0.16, 0.36, 4)` (a four-sided point) flipped to point down, at y 0.18 in the marker group, and a shaft `BoxGeometry(0.12, 0.22, 0.12)` at y 0.47. The group sits at y = 2.35, so the tip is just above the name tag. Each frame: `y = 2.35 + 0.1·sin(3t)`, `rotation.y = 1.2t`.
- **Halo** on the floor: `RingGeometry(0.75, 1.0, 48)`, `MeshBasicMaterial({ color: 0xffd166, side: DoubleSide, transparent: true, opacity: 0.55, depthWrite: false })`, flat at y = 0.015. Each frame: opacity `0.4 + 0.15·sin(2.5t)`, scale `1 + 0.06·sin(2.5t)` in x and y.

With reduced motion, hold the marker at its rest position with steady opacity and scale. Otherwise, `t = now/1000 + phase`, where `phase` is a random number in `src/client/scene/character.ts`): `RingGeometry(0.55, 0.7, 40)`, `MeshBasicMaterial({ color, side: DoubleSide, transparent: true, opacity: 0.9 })`, flat at y = 0.02, hidden by default. `setRing(kind)` sets the colour and shows it; `null` hides it; it is refused for a character who is out. Only one ring shows per character, so main.ts's order decides (the gold speaker ring is applied last and wins; see [07 §6.4](07-client-app-and-hud.md)).

| Kind | Colour | main.ts uses it for |
| --- | --- | --- |
| `vote` | `0xff4d4d` red | An Infiltrator's blackout target (Erase or Suggest); your final vote |
| `accuse` | `0xffa62b` orange | Your accusations in `day_accuse`; any target lined up but not confirmed |
| `suspect` | `0xffffff` white | The accused in `day_trial`, `day_vote`, `day_result` |
| `protect` | `0x4dff88` green | The Guardian's Shield target |
| `examine` | `0x4da6ff` blue | The Examiner's target |
| `speaker` | `0xffd166` gold | Whoever holds the turn (or the challenge holder), for everyone |
| `ally` | `0xff5aa5` pink | Your fellow Infiltrators during the blackout |
| `hover` | `0xffffff` | Never used |

### 6.8 Highlight, ghosting and material state

Every `MeshStandardMaterial` the character uses is "tracked" with its base colour, opacity and transparency. `applyMaterialState()` sets, for each:

- ghost = out and neither falling nor fallen (that is, erased in a blackout): `transparent = true`, `opacity = base · 0.35`, `colour = lerp(base, 0x9aa0aa, 0.65)`; otherwise the base values;
- `emissive = 0xffffff`, `emissiveIntensity = highlighted ? 0.35 : 0` (also re-checked every frame in `update`).

### 6.9 Idle motion

With reduced motion, hold the neutral/static poses and necessary status indications. Otherwise, every frame in `update(dt, now)` while not falling, with `t = now/1000 + phase`:

- fallback body breathing: `body.scale.y = 1 + 0.015·sin(2t)`; avatar breathing: `model.scale.y = baseScaleY · (1 + 0.004·sin(2t))`;
- a ghost (erased in a blackout) floats: `group.position.y = 0.25 + 0.08·sin(1.5t)`, otherwise 0;
- the "you" marker bobs and spins (section 6.6);
- badges expire;
- fallback arms ease toward their goal direction with `k = 1 − exp(−8·dt)` (slerp of the pivot quaternion from +z to the direction): the character-right pivot to a mirrored up direction when the hand is raised, to `(0.45, −0.35 + 0.25·sin(6t), 0.8)` while speaking, else `IDLE_RIGHT`; the character-left pivot toward its forward thumb pose during a reaction, `(−0.4, −0.75 + 0.1·cos(5t), 0.5)` while speaking, else `IDLE_LEFT` (all normalised);
- fallback head: while speaking `y = 1.47 + 0.03·sin(9t)`, `rotation.y = 0.18·sin(3t)`; otherwise `y = 1.47` and `rotation.y *= 0.9` each frame.

### 6.10 Talking

With reduced motion, keep the speaker indicator and text but omit decorative speech motion.

**Trigger.** `GameScene.setSpeaker(seat, speakMs = 7000)` stops every other character and calls `setSpeaking(speakMs, now)` on that seat. main.ts passes 7000 ms for a real message and 0 for "says nothing", for "Struck by the Narrator" and when it only wants the spotlight (vote candidate, the seat voted out). `setSpeaking` is refused for a character who is out or falling; a new span that starts after the previous one ended restarts the phrase clock (`speakingStarted = now`). A blend `speakingBlend` follows `damp(blend, speaking ? 1 : 0, speaking ? 14 : 12, dt)` and snaps to 0 below 0.001, so the mouth and gestures fade in and out.

**The generator** (`src/client/scene/talkingAnimation.ts`) is deterministic, frame-rate independent and not synchronised to any audio or text. `sampleTalkingPose(seconds, phase, pose)` with `seconds = (now − speakingStarted)/1000` and the character's random `phase`:

```
hash random(seed, index):                 // returns [0, 1)
  v = (seed ^ imul(index + 1, 0x9e3779b9)) >>> 0
  v = imul(v ^ (v >>> 16), 0x21f0aaad);  v = imul(v ^ (v >>> 15), 0x735a2d97)
  return ((v ^ (v >>> 15)) >>> 0) / 2^32
ease(x) = smoothstep of clamp(x, 0, 1) = x²(3 − 2x)

seed  = round(phase · 100003) | 0
block = floor(time / 8.4);  blockTime = time − 8.4·block           // 8.4 s blocks of two phrases
split = 3.65 + 1.10·random(seed, 157·block + 401)
phrase = 2·block + (blockTime ≥ split ? 1 : 0);  phraseTime, duration = split or 8.4 − split
phraseSeed = (seed ^ imul(phrase + 1, 0x6c8e9cf5)) | 0
sampleMouth(phraseTime, duration, phraseSeed)
sampleGesture(phraseTime, duration, phraseSeed, phrase + floor(2·random(seed, 409)))
```

*Mouth* (`sampleMouth`; r(i) below means `random(phraseSeed, i)`): all channels 0 outside the active span; onset = 0.09 + 0.13·r(1); active length = duration − onset − 0.38 − 0.40·r(2). The span holds `9 + floor(4·r(3))` syllables with weights `0.68 + 0.72·r(13i + 31)` (+0.36 for the last one). Each syllable aims at a vowel `VOWELS[floor(6·r(13i + 17))]`, rows = (mouth, spread, round, press):

| Vowel | mouth | spread | round | press |
| --- | --- | --- | --- | --- |
| 0 | 0.76 | 0.12 | 0.02 | 0 |
| 1 | 0.38 | 0.82 | 0 | 0 |
| 2 | 0.42 | −0.68 | 0.88 | 0 |
| 3 | 0.23 | 0.30 | 0.08 | 0 |
| 4 (closed) | 0.025 | −0.04 | 0 | 0.82 |
| 5 | 0.56 | −0.18 | 0.30 | 0 |

Within a syllable (progress p in 0 … 1): before p = 0.43 it arrives from the boundary with the previous syllable, amount = ease(p/0.43); it holds until `holdEnd = 0.46 + 0.14·r(13i + 59)`, then leaves toward the next boundary, amount = 1 − ease((p − holdEnd)/(1 − holdEnd)). A boundary between two vowels is a consonant c = r(13b + 47): a closure when c < 0.32 (mouth 0, press 0.30 + c), else a slight opening (mouth 0.025 + 0.10c, press 0); its spread is 0.27·(sum of the two vowels' spreads) and its round 0.30·(sum of rounds). The span's first and last boundaries are fully closed. The mouth target is scaled by an emphasis 0.76 + 0.24·r(13i + 71). Each channel = boundary + (target − boundary)·amount.

*Gestures* (`sampleGesture`): onset 0.19 + 0.46·r(101); length min(duration − onset − 0.30, 1.75 + 0.65·r(102)); a phrase has a gesture if phrase < 3 or r(103) > 0.18; strength 0.64 + 0.28·r(104); the envelope over progress p is 0 outside (0, 1), `0.24·ease(p/0.24)` up to 0.24, `0.24 + 0.76·ease((p − 0.24)/0.22)` up to 0.46, `1 − 0.12·ease((p − 0.46)/0.15)` up to 0.61, then `0.88·(1 − ease((p − 0.61)/0.39))`; a "follow" envelope runs 0.085 s later for the wrist and fingers. Even phrases lead with the left hand, odd with the right; the other hand joins at 0.30 only when r(105) > 0.90. With lateral = 0.10 + 0.16·r(106) and reach = 0.67 + 0.25·r(107), and g = that hand's gesture value:

```
upperLeft  = (0.2 + 0.08g, −1, 0.08 + 0.16g)     lowerLeft  = (0.08 + lateral·g, −1 + 0.87g, 0.16 + reach·g)
upperRight = (−0.2 − 0.08g, −1, 0.08 + 0.16g)    lowerRight = (−0.08 − lateral·g, −1 + 0.87g, 0.16 + reach·g)
wrist = −0.16 + 0.36·r(108) (±, mirrored on the right), curl = 0.10 + 0.20·r(109), both × follow
attentive = ease(time/0.45) · (1 − ease((time − duration + 0.60)/0.60))
headPitch = −0.008·attentive + 0.025·gesture;   headYaw = (r(110) − 0.5)·0.074·attentive
```

**Applying it to an avatar** (every frame):

- *Jaw*: `rest × rotation(axis, opening·0.14)` where `opening = mouth·(1 − 0.65·press)·blend` and the axis is the model's +x expressed in the jaw's local frame.
- *Lips*: each lip bone moves from its rest position along the model's up, across and forward directions (expressed in its parent's frame): width = 0.0018·spread − 0.0028·round (outward on `_l`/`_r` bones), lift = −0.00025·opening for the corners, 0.001·opening − 0.0004·press for the upper lips, −0.0005·opening + 0.0005·press for the lower lips; forward = round × (−0.0003 corners, 0.0012 side lips, 0.0019 centre lips). All channels × blend. Units are the parent bone's local units.
- *Head*: base rotation, then `rotateY(headYaw·blend)` and `rotateX(headPitch·blend)`.
- *Arms*: while speaking or fading out, unless that hand is busy (right hand: raised or lifting for the vote; left hand: a thumbs reaction), each arm is aimed by `aimBone` along the gesture's upper and lower directions and then slerped back toward its relaxed rest by `1 − blend·smoothstep(gesture, 0, 0.1)`; at zero it is reset to rest exactly.
- *Wrists and fingers*: the hand bone = `rest × rot(twist axis, ±wrist) × rot(bend axis, 0.055·gesture)`; each finger segment = `rest × rot(its flexion axis, curl·weight)` with weights index 0.65, middle 0.85, ring 1.05, pinky 1.2, times 1, 0.7, 0.4 for segments 1, 2, 3. The axes are derived from the imported hand at load time (along = middle knuckle − wrist, across = index − pinky knuckle, palm = along × across, mirrored on the right) rather than assumed, so every rig makes the same gesture.

`aimBone(bone, child, direction)` rotates a bone from its cached rest so that the bone→child direction points along a direction given in character space, keeping the rest of its bind twist. The relaxed stance (`poseDetailedModel`) aims `upperarm_l` along `REST_UPPER_L = (0.2, −1, 0.08)`, `lowerarm_l` along `REST_LOWER_L = (0.08, −1, 0.16)`, and the right arm along the mirrored `(−0.2, −1, 0.08)` / `(−0.08, −1, 0.16)`. When talking ends normally, the frame on which the blend reaches zero poses the face, hands and arms with zero weight, which puts them back at rest exactly; `resetTalking()` (called when a character goes out or starts to fall) snaps them back at once.

### 6.11 Raised hands

`GameScene.setRaisedHands(seats)` raises the right hand of exactly those characters and lowers everyone else's (the morning status vote, a challenge's grant stage and the final vote; see [07 §6.5](07-client-app-and-hud.md)). `handLift` moves linearly between 0 and 1, taking `HAND_RAISE_SECONDS` = 0.35 s end to end, or snapping directly to its static target with reduced motion, and is never raised for a character who is out. On an avatar, `poseRightArm(smoothstep(handLift))` aims `upperarm_r` along `lerp((−0.2, −1, 0.08), (−0.28, 1, 0.12), lift)` and `lowerarm_r` along `lerp((−0.08, −1, 0.16), (−0.04, 1, 0.18), lift)`; a direction that passes through zero length halfway is replaced by `(−1, 0, 0.1)` (straight out sideways). The fallback character-right arm uses the mirrored local raising direction.

### 6.12 Thumbs up and thumbs down

main.ts calls `showReaction(seat, '👍', 'thumbs-up', at)` or `('👎', 'thumbs-down', at)` for each `gesture` message. The character shows the emoji badge (no expiry) and raises its **left** hand in a fist with the thumb up or down; `clearReactions(before)` takes down reactions made before a server time (main.ts: when the next message appears, and on several phase changes). `reactionLift` moves linearly between 0 and 1, also taking 0.35 s end to end, with smoothstep applied to the pose; reduced motion applies the target pose immediately.

- **Avatar** (`poseDetailedReaction(smoothstep(lift))`): `upperarm_l` aimed along `lerp(REST_UPPER_L, (0.3, −1, 0.18), lift)`, `lowerarm_l` along `lerp(REST_LOWER_L, (0.08, 0.35, 1), lift)` (forearm forward and a little up); the hand rotated, by `lift`, to a target where its thumb axis points along the model's `(0, +1, 0)` for up or `(0, −1, 0)` for down and its palm faces the model's `+z`; each finger segment of index, middle, ring and pinky curled by 1.6, 1.65 and 1.1 rad (segments 1, 2, 3) × lift. The thumb and palm axes are measured from the hand at load time (`prepareReactionHand`), so male and female rigs make the same fist.
- **Fallback**: the character-left arm eases forward into its thumb pose; the thumb capsule shows while `reactionLift > 0.05`, pointing along world-up (or down) expressed in the arm's frame, at the hand (0, 0, 0.6) plus 0.1 along that direction.

Public reactions are thumbs up/down. Do not add nod, head-shake, or pointing communication channels. A reserved `Reveal.pointAt` field, if included in the approved protocol, remains null.

### 6.13 Being out: erased in a blackout, or voted out

On every snapshot `setPlayers` calls `setDead(!alive)` for every character, then for players who are out because of the vote (`eliminatedBy === 'vote'`) opens their hatch and starts their fall:

```
animate = !reducedMotion && this snapshot is a live alive→out transition by vote   // from eliminations.ts
hatch.trigger(now, instant = !animate)
character.fall(now, instant = !animate)
if animate: clearBubbles(); eliminationFocus = { seat, until: now + 4950 }; clear hover
```

Both calls are idempotent, so repeated snapshots never restart anything; a reconnect shows the hatch already open and the character gone.

- **`setDead(true)`**: mark out; hide the "you" marker; apply the material state (a ghost unless falling); add class `dead` to the tag and render "✕ codename"; stop talking; hide the ring, bubble, badge and typing. **Erased in a blackout** is only this: the character stays at its seat as a translucent grey ghost floating 0.17 to 0.33 m above its closed hatch, its tag struck through. The scene plays nothing else; main.ts plays the blackout sound (electric shock in mode `'ai'`, gunshot in mode `'humans'`, see 07).
- **`setDead(false)`** (a seat back in play, only if a new game kept the same codenames): visible, upright, scale 1, hand down, fall pose reset, tag shown.
- **`fall(now, instant)`**, ignored if already falling or fallen: lower the hand, stop talking, hide the tag, the "you" marker, the bubble, the badge, the thumbs and typing, and the ring. If `instant`: mark fallen and hide the group. Otherwise record `fallAt = now`, the current arm and bone rotations as the blend start, and restore solid materials (a voted-out player does not turn into a ghost first).
- **During the fall**, `update` only runs `animateFall(now − fallAt)`; at 2800 + 1450 = 4250 ms the character is marked fallen and the group hidden. A fallen character's `update` does nothing.
- **`isDropping(now)`**: true from 2800 ms (support lost) while still visible. First person uses it to look up (section 7.5).

### 6.14 The plea and the fall

`src/client/scene/fallAnimation.ts`. A vote-out is one continuous action of 4250 ms on the character, 4950 ms for the camera shot:

| Time (ms from the start) | What happens |
| --- | --- |
| 0 – 2800 | The plea: the hands come up in front of the chest, close together with the palms facing, and pump three times while the head shakes; then they lift a little for a last appeal. Feet stay planted; the hatch stays shut; the warning strips pulse |
| 0 – 250 | The pose blends from wherever the character was into the clip (`smoothstep(elapsed, 0, 250)`) |
| 2800 | Support lost: the hatch leaves drop open in 280 ms (ease-out cubic); the character starts to fall |
| 2800 – 3220 | A 420 ms bridge from the plea's final pose straight into the fall clip's pose at 0.42 s; the arms start from their rotation on the last plea frame |
| 2800 – 4250 | Height `−10·d²` with `d = (elapsed − 2800)/1450`: 10 m down the 11 m shaft |
| 4250 | Character hidden |
| 4950 | End of the camera shot (`ELIMINATION_DURATION_MS`) |

The fall variant is fixed per seat: `FALL_VARIANTS[seat % 5]` with `FALL_VARIANTS = ['forward', 'backward', 'left', 'right', 'vertical']`.

**Curves.** Each channel is a list of key values in **degrees** at key times, played as a cubic Hermite curve with shape-preserving slopes: the slope at an inner key is 0 where the neighbouring segments change direction, else `sign · min(|rate before|, |rate after|)`; the end keys have slope 0. Sampling clamps the local parameter, so the curve holds its last value. Values are converted to radians on output.

**Timelines.** The plea uses `PLEAD_TIMES = [0, 0.1, 0.22, 0.34, 0.44, 0.55, 0.66, 0.78, 0.88, 1] × 2.8 s`. The falls use `TIMES = [−0.75, −0.12, 0, 0.08, 0.17, 0.28, 0.42, 0.62, 0.88, 1.16, 1.45]` seconds relative to support loss (the keys before 0 only shape the slopes). From 2800 ms the fall clip is sampled at `(elapsed − 2800)/1000` s, but for the first 420 ms (`PLEAD_TO_FALL_MS`) each channel is instead `h00(j)·takeoff + h01(j)·target + h11(j)·0.42·tangent`, where j = (elapsed − 2800)/420, takeoff = the plea's final value, target = the fall clip at 0.42 s and tangent = its slope there (central difference over ±1 ms). The start tangent is zero. The plea's arm channels are 0, because its arms are aimed (below). So on a rig each arm bone (`PLEAD_ARM_BONES`: `upperarm`, `lowerarm` and `hand` on both sides) is instead `slerp(last plea rotation, fall rotation, smoothstep((elapsed − 2800)/420))`, where the last plea rotation is the bone's actual rotation on the latest plea frame; the fallback figure's arms lerp from the plea's last figure directions to the channel directions by the same weight. The hands stay raised and never restart from rest.

**Keyframes** (degrees). Plea, body and head (the arm channels stay 0 through the plea):

```
chestPitch [0, 2, 5, 8, 7, 9, 9, 10, 11, 12]
chestYaw   [0, 0, -2, 2, -2, 1, 0, 0, 0, 0]
head       [0, -3, -9, -7, -11, -8, -10, -9, -11, -13]
headYaw    [0, 0, -10, 12, -12, 7, -2, 0, 0, 0]
headRoll   [0, 0, -2, 3, -3, 2, -1, 0, 0, 0]
```

Plea arms (`PLEAD_ARM_KEYS`, [build/21](21-pleading-hands.md)). The supplied rigs' local bone axes are not character axes (the upper arm's local x points backward on the left arm and forward on the right), so the plea does not rotate the arms by channels. It keys, at the same `PLEAD_TIMES`, unnormalised directions for the character's left arm in chest space (character space, +x the character's left, +y up, +z forward, turned by spine_03's rotation away from its rest); the right arm mirrors x. Each component is a shape-preserving curve, and the sampled vector is normalised. On a rig, `aimBone` points `upperarm` at `lowerarm`, `lowerarm` at `hand` and `hand` at `middle_01` along them (the hand's aim is applied by `handAim`, slerping from its rest), the same way the talking and thumbs poses aim the arms. The fallback figure's one-piece arm points along `figure`.

| Key | Times (× 2.8 s) | upper | lower | hand | handAim | figure |
| --- | --- | --- | --- | --- | --- | --- |
| rest | 0 | (0.2, −1, 0.08) | (0.08, −1, 0.16) | (0.08, −1, 0.16) | 0 | (0.25, −1, 0.15) |
| rise | 0.1 | (0.29, −1, 0.45) | (0.04, −0.45, 0.9) | (0.02, −0.3, 0.95) | 0.5 | (0.1, −0.5, 0.86) |
| up | 0.22, 0.44, 0.66, 0.88 | (0.28, −1, 0.95) | (−0.52, 0.35, 0.78) | (−0.2, 0.7, 0.71) | 1 | (−0.42, 0.12, 0.9) |
| down (a pump) | 0.34, 0.55, 0.78 | (0.28, −1, 1.03) | (−0.5, 0.16, 0.85) | (−0.2, 0.5, 0.86) | 1 | (−0.4, −0.05, 0.92) |
| last appeal | 1 | (0.28, −1, 0.98) | (−0.5, 0.42, 0.76) | (−0.2, 0.76, 0.65) | 1 | (−0.42, 0.2, 0.88) |

The rest key is the relaxed stance (`REST_UPPER_LEFT`, `REST_LOWER_LEFT`, and the figure's idle arm), so the plea starts from it. Hands up, the elbows sit forward of the chest and outside the shoulders, the forearms rise inward, and the hands point up and forward with the palms facing each other and a little up.

Falls (11 keys each; channels not listed are 0):

```
forward:
  pelvisPitch [0,0,0,-3,-7,-10,-11,-7,-3,0,2]      chestPitch [0,1,2,6,16,26,30,24,16,9,5]     chestYaw [0,0,0,1,3,5,4,2,0,-1,0]
  head        [0,4,5,2,-6,-11,-8,0,7,11,12]
  shoulderL   [0,0,0,-4,13,44,85,114,125,116,104]  shoulderR  [0,0,0,-3,6,30,72,103,121,118,107]
  outL        [0,0,0,3,9,14,11,7,4,3,3]            outR       [0,0,0,2,6,11,10,7,5,4,3]
  twistL      [0,0,0,0,-4,-9,-12,-9,-4,0,0]        twistR     [0,0,0,0,3,7,9,7,3,0,0]
  elbowL      [0,2,3,7,22,55,78,73,53,36,28]       elbowR     [0,2,3,5,14,42,68,75,60,42,30]
  wristL      [0,0,0,-4,-9,-14,-10,3,10,5,0]       wristR     [0,0,0,-3,-7,-12,-9,1,8,4,0]
  hipL        [0,0,1,9,24,38,40,29,17,10,6]        hipR       [0,0,0,5,15,29,37,32,20,12,7]
  kneeL       [0,1,3,17,39,61,67,57,41,28,22]      kneeR      [0,1,2,10,28,48,63,61,47,33,25]
  ankleL      [0,0,0,-4,-10,-16,-12,-4,5,10,12]    ankleR     [0,0,0,-2,-7,-12,-11,-4,4,9,12]
backward:
  pelvisPitch [0,0,-1,3,7,11,13,10,6,2,0]          chestPitch [0,0,0,-3,-9,-15,-13,-5,5,12,14]  chestYaw [0,0,0,-1,-3,-4,-2,1,2,1,0]
  head        [0,2,2,-3,-11,-18,-12,1,11,15,14]
  shoulderL   [0,0,0,5,24,49,82,109,124,120,108]   shoulderR  [0,0,0,2,17,41,77,104,120,121,110]
  outL        [0,0,0,4,12,17,15,10,6,4,3]          outR       [0,0,0,3,9,15,15,11,7,4,3]
  elbowL      [0,0,1,3,10,28,47,64,69,52,35]       elbowR     [0,0,1,2,7,21,42,59,67,54,38]
  wristL      [0,0,0,-4,-12,-19,-14,-3,7,8,3]      wristR     [0,0,0,-2,-9,-16,-13,-4,5,7,3]
  hipL        [0,0,0,4,13,29,43,42,29,17,9]        hipR       [0,0,0,7,22,39,48,38,24,14,8]
  kneeL       [0,0,1,7,19,36,52,61,51,35,26]       kneeR      [0,0,1,11,28,46,59,56,43,31,24]
  ankleL      [0,0,0,3,8,11,6,-3,-4,3,9]           ankleR     [0,0,0,4,10,12,4,-4,-3,4,10]
left:
  pelvisPitch [0,0,0,-1,-3,-5,-5,-3,0,1,1]         pelvisRoll [0,0,0,2,5,8,9,7,4,2,1]          pelvisYaw [0,0,0,0,2,5,7,7,5,3,2]
  chestPitch  [0,0,1,3,7,12,16,17,13,9,7]          chestRoll  [0,0,0,-1,-4,-7,-8,-6,-3,-1,0]   chestYaw  [0,0,0,0,-1,-4,-7,-8,-5,-2,0]
  head        [0,2,3,2,-2,-8,-6,1,7,10,10]
  shoulderL   [0,0,0,3,20,49,87,121,137,129,115]   shoulderR  [0,0,0,-4,1,15,53,87,108,114,105]
  outL        [0,0,0,4,11,14,10,6,4,3,2]           outR       [0,0,0,3,9,14,13,9,5,3,2]
  elbowL      [0,1,2,7,21,41,52,49,43,34,28]       elbowR     [0,1,2,5,14,34,59,78,72,50,34]
  wristL      [0,0,0,-4,-12,-15,-7,6,11,5,0]       wristR     [0,0,0,-2,-6,-10,-9,-2,5,4,0]
  hipL        [0,0,0,2,8,18,24,22,16,10,7]         hipR       [0,0,0,9,29,45,49,36,22,13,8]
  kneeL       [0,0,1,7,19,33,44,49,39,28,22]       kneeR      [0,0,1,16,41,66,73,63,44,29,22]
  ankleL      [0,0,0,-2,-5,-8,-3,3,8,11,12]        ankleR     [0,0,0,-4,-11,-17,-10,0,6,10,12]
right:
  pelvisPitch [0,0,0,-2,-4,-7,-8,-5,-1,1,1]        pelvisRoll [0,0,0,-2,-5,-8,-9,-6,-3,-1,0]   pelvisYaw [0,0,0,-1,-3,-7,-10,-9,-6,-3,-1]
  chestPitch  [0,1,1,4,10,19,23,19,13,9,6]         chestRoll  [0,0,0,1,4,7,8,6,3,1,0]          chestYaw  [0,0,0,0,2,5,8,9,6,3,0]
  head        [0,3,4,2,-4,-9,-6,2,8,11,11]
  shoulderL   [0,0,0,-3,4,21,62,94,111,116,106]    shoulderR  [0,0,0,5,27,57,93,126,138,128,113]
  outL        [0,0,0,2,7,12,13,9,5,3,2]            outR       [0,0,0,3,9,13,11,7,4,3,2]
  elbowL      [0,1,2,6,19,43,68,79,64,43,31]       elbowR     [0,1,2,8,26,49,58,51,42,33,26]
  wristL      [0,0,0,-2,-7,-11,-8,0,5,4,0]         wristR     [0,0,0,-5,-13,-16,-6,7,10,4,0]
  hipL        [0,0,0,10,31,46,45,32,19,11,7]       hipR       [0,0,0,3,9,20,30,27,18,11,7]
  kneeL       [0,0,2,18,44,68,70,58,40,28,22]      kneeR      [0,0,1,8,23,40,51,51,38,27,21]
  ankleL      [0,0,0,-5,-12,-16,-8,1,7,11,12]      ankleR     [0,0,0,-2,-6,-9,-3,3,8,11,12]
vertical:
  pelvisPitch [0,0,0,-1,-4,-7,-8,-6,-3,0,1]        chestPitch [0,0,1,2,5,10,16,19,16,10,7]     chestYaw [0,0,0,0,0,-2,-3,-2,0,1,0]
  head        [0,4,5,4,2,-5,-10,-5,4,10,12]
  shoulderL   [0,0,0,-2,-4,7,45,88,117,123,111]    shoulderR  [0,0,0,-1,-3,3,35,76,110,121,112]
  outL        [0,0,0,1,3,7,12,11,7,4,2]            outR       [0,0,0,1,2,5,10,12,8,4,2]
  elbowL      [0,0,1,3,7,18,42,66,72,52,34]        elbowR     [0,0,1,2,5,13,33,57,69,56,37]
  wristL      [0,0,0,-1,-4,-9,-13,-8,4,7,2]        wristR     [0,0,0,-1,-3,-7,-11,-9,2,6,2]
  hipL        [0,0,0,5,15,29,38,34,22,13,8]        hipR       [0,0,0,4,12,24,34,34,24,14,8]
  kneeL       [0,0,1,10,25,45,61,62,47,32,24]      kneeR      [0,0,1,8,21,38,56,62,50,34,25]
  ankleL      [0,0,0,-3,-8,-13,-11,-3,5,10,12]     ankleR     [0,0,0,-2,-6,-10,-10,-4,4,9,12]
```

**From channels to bones** (`sampleFallPose`; every bone rotation is an Euler (x, y, z) in order `'YXZ'`, multiplied onto the bone's rest rotation; L uses sign +1, R sign −1):

| Bone | x | y | z |
| --- | --- | --- | --- |
| `pelvis` | pelvisPitch | pelvisYaw | pelvisRoll |
| `spine_01` | 0.35·chestPitch | 0.25·chestYaw | 0.35·chestRoll |
| `spine_02` | 0.35·chestPitch | 0.35·chestYaw | 0.35·chestRoll |
| `spine_03` | 0.3·chestPitch | 0.4·chestYaw | 0.3·chestRoll |
| `neck_01` | 0.45·head | 0.35·headYaw − 0.25·chestYaw | 0.45·headRoll − 0.2·chestRoll |
| `Head` | 0.55·head | 0.65·headYaw − 0.15·chestYaw | 0.55·headRoll − 0.1·chestRoll |
| `clavicle_l/r` | 0 | 0 | sign·0.12·out |
| `upperarm_l/r` | shoulder | twist | sign·out |
| `lowerarm_l/r` | elbow | 0 | 0 |
| `hand_l/r` | wrist | 0 | 0 |
| `thigh_l/r` | −hip | 0 | 0 |
| `calf_l/r` | knee | 0 | 0 |
| `foot_l/r` | ankle | 0 | 0 |

Elbows and knees bend only about their hinge (x); opening and twisting happen at the shoulders and hips. During the plea the arm bones skip this table and are aimed instead (above). The pose also gives `height`, `pitch = roll = 0` for the whole group, `headPitch` and `headRoll`, and limb directions for the fallback figure: upper arm `normalize(−0.2·sign, −1, 0.08)` rotated by Euler(−shoulder, 0, −sign·out) (during the plea, the plea's `figure` direction instead), upper leg `(0, −1, 0)` rotated by Euler(−hip, 0, 0).

**Applying it** (`animateFall`, `src/client/scene/character.ts`): `group.position.y = height`; the avatar's breathing scale is cancelled; each `FALL_BONES` bone found on the rig is `slerp(start, rest × poseRotation, blend)`, except the arm bones during the plea, which are aimed and then `slerp(start, aimed, blend)`, and the arm bones in the bridge (above); the fallback arm pivots slerp from their start toward the pose's arm directions, its leg pivots take the leg directions directly, and its head slerps toward Euler(headPitch, 0, headRoll). The supplied keyframe design is documented as original authored animation, with a CC0 dedication for the plea; retain that provenance when using it and separately license substituted animation packs.

### 6.15 The game-over reveal on the table

When the server discloses roles (`PublicPlayer.revealedRole` non-null, game over only), `setPlayers` calls `setRevealedRole(roleLabel(role, infiltratorSide))` and every name tag gains " · " plus the label, for example "Birch · AI Infiltrator", "Hazel · Human", "✕ Moss · Human Guardian" (labels from `roleLabel`: the kind, plus the job for Infiltrator, Guardian and Examiner). Voted-out characters have fallen and their tags stay hidden; erased ghosts show theirs. The lighting returns to the neutral `game_over` level. The game-over overlay itself is HUD (07).

### 6.16 Sound tied to the scene

The scene plays no sound itself. main.ts calls `audio.hatch(scene.voiceForSeat(seat))` for each live vote-out; `voiceForSeat` returns the character's voice (from manifest metadata, `'male'` while unknown). `audio.ts` imports `DROP_DELAY_MS` (2800) from trapdoor.ts so the recorded plea ends just as the hatch releases and the scream follows 0.1 s after it; with reduced motion the hatch and scream play at once without the plea (07).

## 7. Camera behaviour

### 7.1 The automatic orbit camera

The orbit camera rests on the fixed surveillance view and moves for Find me or a vote-out. The speaker gets the spotlight; first person can turn toward them with automatic camera behavior enabled. Keep UI and documentation consistent with this division.

Each frame the automatic camera runs when

```
(autoCamera || findingSelf) && !reducedMotion && (now > userCameraUntil || eliminationFocus)
```

and then picks a goal and eases toward it:

| Situation | Camera goal position | Camera goal target | Ease rate k |
| --- | --- | --- | --- |
| Vote-out shot (`eliminationFocus`), p = the falling character's position | `normalize(p.x, 0, p.z) · 7.6`, y = 5.8: outside and above that seat | `(0.85·p.x, 0.2, 0.85·p.z)`: the hatch | `min(1, 3.8·dt)` |
| Find me running and the focus is your seat, p = your position | `normalize(−p.x, 0, −p.z) · 5.6`, y = 4.2: across the table from you | `(0.6·p.x, 1.2, 0.6·p.z)` | `min(1, 1.6·dt)` |
| Anything else | `SURVEILLANCE_POSITION` (0, 6.4, 12.6) | `SURVEILLANCE_TARGET` (0, 1.2, −1.5) | `min(1, 1.6·dt)` |

`camera.position.lerp(goal, k)` and `controls.target.lerp(target, k)`, then `controls.update()` applies damping. With the **Auto camera** checkbox (`#autocam` in the top bar, checked at start, not saved) off, the camera stays wherever the user leaves it and the vote-out shot does not happen; Find me still works.

### 7.2 Manual input

Starting an orbit or zoom with the mouse, or a first-person drag, sets `userCameraUntil = now + 25 000`. Until then the automatic camera waits (the vote-out shot is the exception and overrides it), so 25 s after the last input the camera glides back to the surveillance view. Find me clears the wait.

### 7.3 Find me and the swing at the deal

`focusSelf(ms = 6000)` returns `false` when you have no seat or your character is hidden (fallen); main.ts then toasts "You are not seated at this table." Otherwise:

```
if no Find me is running: focusAfter = focusSeat         // who had the focus before
selfFocusUntil = now + ms;  focusSeat = yourSeat;  userCameraUntil = 0
if reducedMotion: jump once to the Find-me pose (camera, target, controls.update())
```

While it runs, the spotlight is on you, the camera glides to the Find-me pose (even with Auto camera off), and any `setSpeaker` call only updates `focusAfter`. When it ends, the focus returns to `focusAfter`. In first person the view steps out of your eyes for the duration (so you can see yourself), then glides back in.

Callers: main.ts on entering the `intro` phase with a seat calls `focusSelf(INTRO_FOCUS_MS = 9000)`, the swing onto your own character at the deal so you know who you are; the HUD's **Find me** button on the role card and the identity card's Find me button call `focusSelf(6000)`.

### 7.4 The vote-out shot

For a live, animated vote-out, `setPlayers` sets `eliminationFocus = { seat, until: now + 4950 }`, clears all bubbles and the hover. For those 4950 ms the focus is the falling character even though it is out, the spotlight aims at its hatch (x, 0.2, z), and the orbit camera moves to the vote-out shot at the faster rate 3.8, overriding manual input (but only with Auto camera on and without reduced motion).

### 7.5 First person

Seeing the table through your own character's eyes. The choice is `preferences.firstPerson` (saved in `aah.preferences`, default off); `GameScene.firstPerson` starts from it and `setFirstPerson(on)` saves it. The HUD's **First person** checkbox (`#first-person`) and the **V** key toggle it (V is ignored while typing in the message box, with Ctrl, Meta or Alt, on key repeat, or while the checkbox is disabled or hidden); turning it on shows the toast "First person: drag to look around. Press V to step back out." The HUD disables the checkbox for spectators and for players who are out.

**`EyeView`** (`src/client/scene/firstPerson.ts`) is plain maths:

| Constant | Value | Meaning |
| --- | --- | --- |
| `EYE_FOV` | 66° | Base field of view of the eyes (wider than the orbit camera's 48°) |
| `FALL_PITCH` | 80° | Where the eyes look while falling: up at the room shrinking overhead |
| `MAX_YAW` | 115° | Head turn either way from facing the table; every other seat is within 90° |
| `MIN_PITCH` / `MAX_PITCH` | −25° / 40° | Looking down stops short of your own neck (your head is hidden) |
| `REST_PITCH` | −6° | Starting pitch |
| `DRAG_RADIANS_PER_PIXEL` | 0.0032 | Drag sensitivity |
| `TURN_RATE` | 3 per second | Easing of automatic head turns |
| `GLIDE_SECONDS` | 0.9 | Glide between the orbit camera and the eyes |

```
yaw = 0 (positive turns left), pitch = REST_PITCH, blend = 0 (0 orbit camera … 1 behind the eyes)
drag(dx, dy):  yaw   = clamp(yaw − dx·0.0032, −115°, 115°)      // moving right looks right
               pitch = clamp(pitch − dy·0.0032, −25°, 40°)      // moving up looks up
turn(y, p, dt): k = 1 − exp(−3·dt); yaw = lerp(yaw, y, k); pitch = lerp(pitch, p, k)
turnTo(eye, target, facing, dt):
    yaw   = wrapToPi(atan2(target.x − eye.x, target.z − eye.z) − facing)   // the short way round
    pitch = atan2(target.y − eye.y, horizontal distance)
    turn(clamp(yaw), clamp(pitch), dt)
direction(facing): h = facing + yaw; (sin h·cos pitch, sin pitch, cos h·cos pitch)
glide(inward, dt, instant): blend moves toward inward ? 1 : 0 by (instant ? 1 : dt/0.9), clamped
progress = smoothstep(blend, 0, 1)
```

**Each frame** (`updateView`, `src/client/scene/scene.ts`):

```
self = your character; eliminating = the vote-out shot is on you
inward = firstPerson && self is visible && (self is in the game || eliminating) && no Find me running
eyes.glide(inward, dt, instant = reducedMotion || self is hidden)
controls.enabled = !inward && eyes.blend === 0
t = eyes.progress
view.position/quaternion = camera's
if self and t > 0:
    eye = self.eyeWorld()
    facing = atan2(−self.x, −self.z)                       // toward the table centre
    aimHead(self, eye, facing, dt, now, focus, falling = eliminating && self.isDropping(now))
    eyeLook = orientation at eye looking along eyes.direction(facing)
    view.position   = lerp(camera.position, eye, t)
    view.quaternion = slerp(camera.quaternion, eyeLook, t)
    inside = distance(view.position, eye) < HEAD_CLEARANCE (1.7)
every character: setEyesInside(inside && it is you)
view.fov = lerp(camera.fov, eyeFov, t)                     // updateProjectionMatrix when it changes
```

**Where the head turns by itself** (`aimHead`, the first-person version of the automatic camera): while falling through your own hatch, `turn(0, FALL_PITCH)`. Otherwise nothing if Auto camera is off, motion is reduced, or the manual-input wait is running (unless a vote-out shot is on). Otherwise `turnTo` a target: the focused character other than you at `(x, SPEAKER_GAZE_Y = 2, z)` so their face and bubble are both in frame; during a vote-out shot of someone else, their hatch `(x, 0.2, z)`; with no other focus, `TABLE_GAZE` = (0, 1.35, 0), across the table just above its surface.

**The eye point** is the avatar's eye position (front centre of its `Eyes` mesh) or, on the fallback, local (0, `HEAD_Y` + 0.05, 0.28) = (0, 1.52, 0.28). During your own fall it is computed from the animated `Head` bone (its world position plus the stored eye offset, scaled by the parent's world scale and turned by the head's rotation), so the view rides the falling head without being affected by the head-hiding scale.

**Clearing your own head**: once the view is within 1.7 m of the eyes, `setEyesInside(true)` on your character hides the fallback head, scales the avatar's `Head` bone to 0.001 (`HIDDEN_HEAD_SCALE`), which collapses the head together with the hair, eyes and brows skinned to it, hides all four overlays and the "you" marker. Clearing at 1.7 m rather than at the end of the glide keeps a frame in hand at the glide's speed.

**Drag to look**: in first person a press that moves more than 6 px with the left button held becomes a look drag (the hover is cleared, the pointer is captured so the drag continues over HUD panels), each move calls `eyes.drag(Δx, Δy)` and restarts the 25 s manual wait. A press that does not move is still a click on a character. Your own body is not clickable from behind your eyes unless it is a valid target.

**Captions** (`renderCaption`, `src/client/scene/scene.ts`): only when the view is fully in (`blend === 1`), the message on display belongs to a character still in the game, and it is either your own (you cannot see your own bubble) or its bubble is off screen. "Off screen" means the bubble anchor (local (0, 2.55, 0)) projected with `view` fails `z < 1 && |x| < 0.85 && −1 < y < 0.7` in normalised device coordinates (the bubble hangs above and to both sides of that point). The caption is `<b>You</b>` or `<b><codename></b>` followed by `<span>` + the bubble's HTML, class `caption say|pass|blocked`; it is rebuilt only when the line changes. Styling: 07 §7.9.

**Leaving first person**: unticking it (or V) glides back out in 0.9 s to the orbit rig, which kept its own pose meanwhile. Erased in a blackout: you are out, so the view glides out. Voted out: the view stays in your eyes through the plea (with Auto camera on, the head turns to the middle of the table, since the focus is you), turns up as the hatch releases, rides the fall down the shaft, and when your character is hidden at 4250 ms it **cuts** to the orbit camera (an instant glide) rather than gliding up through the floor; with Auto camera on, the orbit camera has meanwhile moved to the vote-out shot of your own hatch.

## 8. Public API and call sites

### 8.1 `GameScene`

The only class main.ts creates. Created once, the first time the game screen is shown (`show(game)` in main.ts: `new GameScene($('scene'), { onPick })`); dispose it on permanent teardown or page departure; reuse between games only with a full per-game reset.

| Member | What it does | Called by, and when |
| --- | --- | --- |
| `constructor(container, events: SceneEvents)` | Builds, in this order: renderer, label renderer, both cameras, CRT pipeline, orbit controls, caption, lighting, accusation lines, room, floor, pointer listeners, resize observer (plus one immediate resize), animation loop | main.ts `show(game)` |
| `resetPlayers()` | Disposes all characters and hatches, clears terminals, the vote-out shot, the focus and Find me | main.ts `resetGameView()`: back to the lobby, session errors, the seat taken by another tab, sign-in lost |
| `setPlayers(players, yourSeat, eliminations, infiltratorSide)` | Rebuilds the seating if needed (section 5.1), then per player: out or not, game-over role label, "you" mark, hatch reset or vote-out (section 6.13); refreshes terminals | main.ts `applyState`, first, on every `state` message outside the lobby. `eliminations` comes from `newEliminations(previous, next)` (live alive→out transitions only) |
| `voiceForSeat(seat)` → `'male' \| 'female'` | The avatar's voice; `'male'` for an unknown seat | `applyState`, for each live vote-out, to pick the plea and scream |
| `labelOf(seat)` → `HTMLElement \| null` | The seat's name-tag element | Optional convenience; omit if unnecessary |
| `screenRectOf(seat)` → `DOMRect \| null` | Screen box of a whole character: the eight local points (±0.55, 0, 0), (0, 0, ±0.45), (±0.55, 2.25, 0), (0, 2.25, ±0.45) projected with `view` into page coordinates; `null` if the seat is unknown or hidden, or any point is behind the camera | HUD handler `rectOf`, used by the in-game guide (tours, coach) to spotlight a character |
| `setPhase(phase, side, litSeat)` | Lighting goal (section 4.5), current phase, resting lit seat, terminal states | `applyState`, every state message, after `setPlayers` and the sounds; `litSeat` from `lighting.litSeat(phase, currentSpeakerSeat, suspects)` |
| `runReels(ms)` | Turns the tape reels for `ms` | `narration` messages, `ms = 60 × text length` |
| `setAccusationLines(pairs)` | Red accuser→accused lines (section 4.8) | `renderDisclosures`, with `lighting.accusationLines(phase, accusationsRevealed, accusationResult)` |
| `setAutoCamera(on)` | Auto camera on or off | HUD `#autocam` change |
| `firstPerson` (field), `setFirstPerson(on)` | First-person choice; the setter saves it | main.ts passes `scene.firstPerson` as the HUD's initial value; HUD `#first-person` change or V |
| `setSpeaker(seat \| null, speakMs = 7000)` | Spotlight and focus on a seat; talking animation for `speakMs` (0 = none); stops all other talking | `showReveal` (7000 for a message, 0 for "says nothing" or struck); `renderHands` (the vote candidate, 0); `renderDisclosures` (the seat voted out, 0); `applyState` on entering `blackout`, `lights_on`, `day_status_vote`, `day_accuse`, `day_trial`, `day_vote` or `intro` (`null`) |
| `focusSelf(ms = 6000)` → `boolean` | Find me (section 7.3) | entering `intro` (9000); Find me buttons (6000) |
| `showBubble(seat, html, kind)` | Clears all bubbles, shows this one, remembers it for the caption | `showReveal` |
| `clearBubbles()` | Hides every bubble and forgets the caption line | `applyState` on entering the phases listed under `setSpeaker`; `renderDisclosures` on a new result; a vote-out (internally) |
| `setTyping(seat \| null)` | Typing bubble and gold tag for one seat, off for the rest | `applyState`: `null` on entering any phase other than `day_discussion` and `day_trial`; the turn holder during those two |
| `showBadge(seat, text, kind, ms)` | A timed badge | `renderHands` ("N hand(s)", 4500 ms); `renderDisclosures` ("N vote(s)", 9000 ms; "ON TRIAL · a/e" in the `thumbs-down` style or "a/e", 9000 ms) |
| `showReaction(seat, text, kind, at)` | Thumbs badge and hand pose until cleared | `gesture` messages |
| `clearReactions(before = Infinity)` | Removes reactions made before a server time | `showReveal` (`pub.turnEndsAt ?? reveal.at`); `applyState` phase changes as above; `renderDisclosures` |
| `setRaisedHands(seats)` | Raises exactly these right hands | `renderHands` |
| `setVoteLights(target \| null, voters)` | Final vote: red spotlight on `target`, plain light on each voter; `null` puts them out (section 14) | `renderHands` |
| `setRing(seat, kind \| null)`, `clearRings()` | Floor rings | `renderRings` on every state message and whenever the HUD's lined-up target changes; `clearRings` also on entering `day_discussion` |
| `setSelectable(seats \| null)` | Which seats respond to clicks; cursor | every state message, with main.ts `seatsSelectable()` |
| `dispose()` | Stops the loop, disposes everything, empties the container | Required at permanent teardown |

`SceneEvents.onPick(seat)` fires on a click on a selectable character. main.ts's `onPick`: in `blackout`, Infiltrators and the Guardian only line the target up (`hud.aimAt(seat)`; a panel button commits it) and the Examiner sends the target at once; in `day_accuse` it toggles an accusation. The HUD's seat chooser calls the same `onPick` (07 §6.3).

The full logic of the main.ts functions named above (`applyState`, `showReveal`, `renderRings`, `renderHands`, `renderDisclosures`, `seatsSelectable`) is in [07 §6](07-client-app-and-hud.md).

### 8.2 Shared presentation helpers

The application may use pure helpers such as `litSeat` and `accusationLines`
from the scene boundary. Audio and visuals must consume one shared elimination
timeline, including the 2800 ms plea interval. Keep deterministic layout,
resolution, lighting, avatar ordering, and animation sampling separately
verifiable. Choose exports that support those boundaries; tests must verify
results and resource behavior rather than require private helpers or literal
source text.

### 8.3 Data the scene consumes

From `src/shared/protocol.ts`: `Phase` (`lobby`, `intro`, `blackout`, `lights_on`, `day_status_vote`, `day_discussion`, `day_accuse`, `day_trial`, `day_vote`, `day_result`, `game_over`); `InfiltratorSide` (`'ai' | 'humans'`); `PublicPlayer` `{ seat, codename, look: { color, skin }, alive, revealedRole, eliminatedBy: 'blackout' | 'vote' | null }`; `AccusationResult` `{ tallies: { seat, accusers, eligible, onTrial }[], suspects }` (through `accusationLines`); `roleLabel(role, side)`. From `src/client/eliminations.ts`: `Elimination { seat, cause }`. Everything else (rings, hands, badges, bubbles, the lit seat) is decided by main.ts from `PublicState` and `PrivateState` and passed in as seats and strings. `MIN_PLAYERS` = 4 and `MAX_PLAYERS` = 16 bound the seat count.

## 9. Assets

The assets are supplied, not built. Copy them from [assets](assets/README.md)
into `src/client/public/` and `src/client/assets/`. The project must still run
with procedural characters and material fallbacks when a file fails to load.
Produce new assets only to replace one deliberately, through the same manifest
and without changing game behavior.

### 9.1 Runtime manifest

Every file in this manifest is stored in [assets](assets/README.md) under
`assets/runtime/`, laid out as it is served, together with the licence files,
SHA-256 hashes, reference art and the conversion scripts. Copy it in rather than
re-acquiring it unless a character is being changed.

Serve `src/client/public/` through Vite's public base path; construct URLs with
`import.meta.env.BASE_URL`. Keep only runtime files and required license/credit
records in the deployed public directory.

| Runtime group | Supplied files | Where they came from |
| --- | --- | --- |
| `models/realistic/male-characters/` | Eight GLBs listed in §6.1 | Supplied. Microsoft Rocketbox avatars converted to the supported rig. |
| `models/realistic/female-characters/` | Eight GLBs listed in §6.1 | Same pipeline and validation. |
| `models/realistic/LICENSE.txt` | License and notices | Applicable upstream notices and documented modifications. |
| `textures/bunker/concrete_wall_006_{diff,nor_gl,arm}.jpg` | 1024×1024 colour, OpenGL normal, ARM maps | Poly Haven `concrete_wall_006`, documented as CC0. |
| `textures/bunker/damaged_concrete_floor_{diff,nor_gl,arm}.jpg` | Same three-map set | Poly Haven `damaged_concrete_floor`, documented as CC0. |
| `textures/bunker/metal_plate_02_{diff,nor_gl,arm}.jpg` | Same three-map set | Poly Haven `metal_plate_02`, documented as CC0. |
| `textures/bunker/LICENSE.txt` | Source/license records | Retain provenance even where attribution is not required. |
| `voice-credits.txt` | Attribution reachable from Settings | Audio sources and requirements are in client §11.6. |

The Rocketbox source is `github.com/microsoft/Microsoft-Rocketbox`, revision
`0943055db6ec570bcef9f2c8b41c9e5467c808f9`, under the MIT licence and Microsoft
notices. The supplied GLBs already carry that licence text, and
`assets/pipeline/character-conversion/realistic-characters-provenance.json`
records the source revision, download URLs, hashes, actors, conversion settings
and output hashes. Copy those records into the project with the models; fetch
the source again only to change a character.

Plan initially for approximately 75 MB of realistic GLBs, around 3–6 MB each,
then measure cold full-table loading and agree production budgets in the design.
These estimates are not acceptance budgets. Test the manifest-selected models;
keep deployment assets limited to that approved manifest.

### 9.2 Assets made in code

Author room geometry and texture generators within this project. Canvas-painted
panels, screens, signs, stencils, decals, halos, the steel table, and reflections
need no additional images. Use supported system fonts or packaged licensed
fonts. Follow §3's art direction through original implementation code.

Missing photos use intentional concrete/steel fallbacks; a failed GLB keeps the
procedural character; missing optional audio stays silent. Preserve targeting,
labels, phase actions, and accessibility in all cases. Missing credits or
unapproved production media block release, not functional prototyping.

### 9.3 Reproducible character preparation

This section is optional: it matters only to change a character, because the
finished GLBs are supplied. The conversion scripts that produced them
(`assets/pipeline/character-conversion/`, run with Blender in background mode)
are supplied too, with their source list and provenance record; reuse them
rather than writing a new pipeline. The steps they follow:

1. Download approved pinned sources to a configured authoring directory and
   verify hashes/licenses.
2. Normalize metres and stance. Define or author a supported skeleton mapping;
   retain required mouth and finger articulation.
3. Supply an eye transform or isolated `Eyes` mesh. Record height, voice variant,
   rig version, source actor, and conversion metadata explicitly.
4. Export self-contained GLBs with embedded textures, correct skin weights and
   material alpha behavior, and no unrelated animation tracks.
5. Validate grounded feet, posed bounds, eyes, hair/glasses, shadows, both hands,
   speech, and every fall variant on the actual outputs.
6. Generate the runtime manifest/notices and test a clean production build
   serving precisely those files.

Keep downloads, FBX intermediates, caches, and renders outside public deployment
assets. Document executable conversion commands once implemented. Use a versioned
artifact store for large source material when appropriate.

## 10. Design decisions and correctness requirements

Confirm presentation defaults in
[decisions and release gates](11-decisions-and-release-gates.md). Include these
requirements in the scene spec rather than preserving accidental behavior.

### 10.1 Product defaults

Use the fixed surveillance orbit view, speaker spotlight, optional first
person, and on-demand Find me. Use Narrator-consistent signs in §3.17.
Chapter 07 proposes menu-only music and manually opened tutorial behavior.
These defaults are explicit choices for requirements review.

### 10.2 Correctness requirements

- Use APIs supported by the pinned Three.js version and verify clean browser
  diagnostics; do not depend on deprecated clock or shadow APIs.
- Measure CRT's 720-pixel short side in actual render-target pixels, independent
  of DPR. Match shader texel size and keep the HUD outside degradation.
- Keep persistent lights outside cut-away wall groups so hiding wall meshes
  does not extinguish the door light or change the light count.
- Use character-right for voting and character-left for reactions in both
  avatars and fallback. Simultaneous gestures remain independent.
- Verify whole hatch-frame clearance, holes, terminals, characters, props, and
  camera framing for each count 4–16.
- Reduced motion stops decorative breathing, speech gestures, marker movement,
  ghost float, fog drift, blinking, flicker, and camera easing. Necessary
  hand/thumb states appear as immediate static poses.
- Use visible meshes or deliberate hit proxies for picking. Hidden fallback
  geometry must not accidentally enlarge the loaded avatar's target.
- Dispose listeners, observers, controls, labels, geometry, and per-instance
  materials correctly. Shared cached assets remain alive until their owner
  releases them.
- Resolve source, author, license, and runtime validation for each production
  asset; replace assets with unknown provenance before release.

### 10.3 Validation evidence

Record browser checks for both modes, every phase, 4 and 16 seats, orbit and
first person, DPR 1 and 2, slow/failed assets, reduced motion, and repeated
reconnect/reset. Pure tests establish deterministic math; browser checks
establish the visual result. Private fields, shader variable names, or source
strings do not establish product behavior.

## 11. Timing and easing reference

| What | Value | Where |
| --- | --- | --- |
| Frame time cap | 0.1 s | scene.ts |
| Click vs drag | 6 px | scene.ts |
| Manual input holds off the automatic camera | 25 000 ms | scene.ts `USER_CAMERA_MS` |
| Orbit camera ease (surveillance, Find me) / vote-out shot | `min(1, 1.6·dt)` / `min(1, 3.8·dt)` | scene.ts |
| OrbitControls damping | 0.05 (three default) | — |
| Swing to your character at the deal / Find me | 9000 ms / 6000 ms | main.ts `INTRO_FOCUS_MS`, scene.ts default |
| First-person glide / head turn | 0.9 s linear then smoothstep / `1 − exp(−3·dt)` | firstPerson.ts |
| Lighting ease | 1.4 per s; 7 per s in the blackout; 8 per s while the tube flickers; instant with reduced motion | lighting.ts |
| Tube flicker | 1600 ms: 4% light except 80% flashes at 300–430 ms and 950–1080 ms | lighting.ts |
| Spotlight | target `min(1, 6·dt)`; rise `min(1, 4·dt)`; fade `× max(0, 1 − 3·dt)` | lighting.ts |
| Fog clouds | drift 0.035 and 0.02 noise units per s; clock wraps at 30 000 s | fog.ts |
| Tape reels | 2.2 rad/s (×0.8 on every other reel) for 60 ms per character of each Narrator line | room.ts, main.ts |
| Rack lamps | 4 lamps on one variant every 160 ms | room.ts |
| Vote-out | plea 2800 ms; hatch opens over 280 ms at 2800 ms (ease-out cubic); fall 1450 ms (height −10·d²); shot 4950 ms; plea-to-fall bridge 420 ms; pose blend-in 250 ms | trapdoor.ts, fallAnimation.ts, character.ts |
| Hatch warning pulse | `0.6 + 0.3·sin(0.016·ms)` (period about 393 ms) during the plea | trapdoor.ts |
| Raised hand, thumbs | 0.35 s linear, smoothstep applied to the pose | character.ts `HAND_RAISE_SECONDS` |
| Talking | blend damping 14 in / 12 out; phrases in 8.4 s blocks split at 3.65 to 4.75 s; 9 to 12 syllables per phrase | character.ts, talkingAnimation.ts |
| Talking duration for a message | 7000 ms | main.ts |
| Badges | hands 4500 ms; votes and accusation tallies 9000 ms; thumbs until cleared | main.ts |
| Fallback arm easing | `1 − exp(−8·dt)` | character.ts |
| Idle cycles (t in seconds plus a per-character phase) | breathing `sin(2t)`; "you" arrow bob `0.1·sin(3t)` and spin 1.2 rad/s; halo `sin(2.5t)`; ghost `0.08·sin(1.5t)`; speaking head `sin(9t)`, `sin(3t)` | character.ts |

## 12. Acceptance coverage

Map these cases to requirement IDs and the [test plan](10-test-suite.md).
Test files and private implementation details are organizational choices.

| Area | Required evidence |
| --- | --- |
| Lighting | All phases and both tones; equal brightness; public inputs only; stable lights-on reconnect. |
| CRT/resize | Real target dimensions and texel uniforms at DPR 1/2; portrait/widescreen; toggle off restores sharp view. |
| Fog/props | Clear table zone, bounded cover, cut-away stability, persistent door light, still reduced-motion state. |
| Layout | All 4–16 counts; frame clearance, aligned holes, prop clearance, reachable/framed seats. |
| Avatars | Deterministic unique assignment, no role dependence, self-contained rig/eyes/materials, explicit voice metadata. |
| Asset failures | Playable fallback; late models retain gestures/dead state/eye hiding; disposed seats ignore arrivals. |
| Animation | Continuous deterministic poses, closed-mouth pauses, no drift, independent vote and reaction hands. |
| Elimination | Live-only, idempotent snapshots, restored final state, five falls, support-loss/audio synchronization. |
| First person | Clamp/wrap math, glide, manual hold, own-head clearance, captions, own fall, reduced-motion equivalents. |
| Lifecycle | Repeated games do not accumulate meshes, labels, listeners, sound sources, or per-instance GPU resources. |
| Accessibility | Equivalent keyboard target controls, crisp text/HUD, static gesture equivalents, no hidden-role leakage. |
| Production | Actual manifest files served, credits accessible, intentional failures, recorded licenses. |

## 13. Implementation order

Keep tasks independently reviewable and integrate with the approved HUD adapter.

1. Build the renderer, two cameras, CSS2D layer, resize/picking, bounded frame
   delta, plain floor, and explicit disposal.
2. Add deterministic seats, procedural figures, labels, rings, and static
   gestures. Validate all 4–16 seat layouts before adding detailed meshes.
3. Add public-state-only lighting and static fog; include reduced motion now.
4. Build room shell/cut-away, table, terminals, and hatches, then batched props
   and painted faces using §3's reference design.
5. Implement/validate the asset pipeline and manifest, then detailed avatars
   without changing fallback or state contracts.
6. Add talking, independent gestures, and the shared plea/fall/audio timeline;
   verify cancellation and reconnection explicitly.
7. Add Find me, first person, captions, vote-out shots, and motion alternatives.
8. Add optional CRT, profile the production build, check asset records, and
   complete the acceptance evidence in §12.

Use bounded Kiro task context and focused checks per step. Parallel work needs
agreed interfaces and disjoint file ownership. Finish with an integration pass
before marking the complete spec done.

## 14. Final vote lights

The trial room is dark (`day_vote` levels, section 4.2), so in the show of hands it is hard to see who is voting for whom. Two lights fix that:

- **The accused being asked about stands in red.** While the Narrator asks "who votes to eliminate X", the overhead spotlight on X turns red.
- **Each player voting X out stands in a plain white light.** When the hands go up, every voter of X gets a soft beam from above, a lit pool on the floor and a faint glow on the body. Everyone else stays dark.

Both are public: they show only `voteCandidateSeat` and the voters of the latest `hands` entry, which every client already sees.

### 14.1 Red spotlight on the accused

- Export `VOTE_TARGET_SPOT = 0xff2a1c` from the lighting module.
- `PhaseLighting.setSpotTint(color | null)`: remember a tint colour, or clear it.
- In `update` (section 4.5), `spotColor` no longer eases with the other colours. It lerps toward the tint if one is set, otherwise toward `goal.spotColor`, with its own factor `reducedMotion ? 1 : min(1, dt·5)`. That is faster than the phase ease, so the red lands with the question. Intensity, aim and every other light are unchanged.
- `GameScene` keeps `voteTargetSeat` (set by `setVoteLights`, section 14.3). Each frame, after choosing the lit character (section 4.7), call `lighting.setSpotTint(lit && lit.seat === voteTargetSeat ? VOTE_TARGET_SPOT : null)` before `lighting.update`. So the red only ever falls on the accused. If Find me or a vote-out shot moves the spotlight elsewhere, it is the normal colour there.

### 14.2 Plain light on each voter

Each character owns a vote light, built once in its constructor and added to its group, hidden at first. It is drawn, not a real Three.js light, so it costs no shading however many players vote (up to 15).

- Light colour `0xfff0dc`.
- **Beam:** `ConeGeometry(0.85, 4.2, 32, 8, openEnded = true)`, apex up, positioned so its base sits on the floor (`y = 2.1`). Vertex colours = light colour × `((2.1 − y) / 4.2)^1.6`, so it is bright at the floor and black at the apex.
- **Floor pool:** `RingGeometry(0.0001, 1, 48, 8)`, laid flat at `y = 0.012`. Vertex colours = light colour × `(1 − r)^1.3`, where `r` is the distance from the centre.
- Both use `MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false, side: DoubleSide, fog: false, toneMapped: false })`. With additive blending the black vertices vanish, so the beam fades out toward the ceiling. Do not add these materials to the tracked character materials (section 6.8): they have no emissive.
- They must not be pickable; picking uses the character's own pickable meshes (section 2.6).
- `Character.setVoteLit(on, instant = false)` sets the goal. With `instant`, snap the level to the goal (1 if on and not out, else 0).
- Every frame in `update`: `goal = voteLit && !dead ? 1 : 0`; `level = damp(level, goal, 6, dt)`, snapping to the goal within 0.002. The group is visible when `level > 0` and the player is **not** looking out of this character (first person, section 7.5). Your own beam would only fog your view. Beam opacity `0.11·level`, pool opacity `0.45·level`.
- **Body glow** replaces the per-frame emissive rule in section 6.8. If the character is highlighted (hover), it is white at 0.35 as before. Otherwise it is the light colour at `0.22·level`. Set a material's emissive only when its colour or intensity actually changed.

These values were tuned by eye: a stronger beam turned the voter nearest the camera into a white blob.

### 14.3 Scene API and wiring

- `GameScene.setVoteLights(target: number | null, voters: Iterable<number>)`:
  - sets `voteTargetSeat = target`;
  - calls `setVoteLit(lit, preferences.reducedMotion)` on every character, where `lit` = the seat is in `voters` and `target` is not null.
  - `target` null puts every vote light out.
- In `renderHands()` (client 07 §6.5):
  - the status-vote and challenge branches call `scene.setVoteLights(null, [])` before raising their hands;
  - the final-vote branch, after `setRaisedHands`, calls `scene.setVoteLights(candidate, shown && shown.seat === candidate ? shown.voters : [])`. Here `candidate` is `voteCandidateSeat` in `day_vote` (else null) and `shown` is the latest `hands` entry while `handsUp`.
  - The accused therefore turns red as soon as they are called, the voters light up when the hands go up, and everything clears for the next candidate and at the verdict (`day_result`, where the candidate is null).

### 14.4 Tests

- Lighting: in `day_vote`, after `setSpotTint(VOTE_TARGET_SPOT)` and one reduced-motion `update`, the spot colour is `VOTE_TARGET_SPOT`. After `setSpotTint(null)` and another update, it is back to the `day_vote` spot colour.
- Scene: `setVoteLights(1, [0, 3])` lights exactly seats 0 and 3 and sets the target. `setVoteLights(null, [0, 3])` lights nobody.
- Client: in `day_vote`, candidate 1 with hands up for `[0, 3]` calls `setVoteLights(1, [0, 3])`. The next candidate (2) with hands down calls `setVoteLights(2, [])`. `day_result` calls `setVoteLights(null, [])`.
- Any test double for `GameScene` needs `setVoteLights`, and character doubles need `setVoteLit`.
- In a browser, check the final vote: red on the accused, and soft white beams on the voters with their raised hands visible inside.
