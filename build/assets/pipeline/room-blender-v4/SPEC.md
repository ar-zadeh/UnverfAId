# The XIII Room - v4 build brief  (READ ALL OF THIS FIRST)

## 0. Mission
Build "The XIII Room" (a decayed Victorian gambling room, moonlit, with a wrecked humanoid automaton on the floor)
in **Blender 5.2 / Cycles** so that it (a) replicates the four reference photos faithfully and (b) renders
**photo-realistically**.  v1-v3 (files in `room_build/*.py`, the `The XIII Room*.blend` files) were built from the
main photo only and are WRONG in layout (window on the wrong wall, no fireplace wall, wood floor, cartoon robot, wrong chairs).
You may mine their code for ideas / helper snippets, but verify everything against the photos.  Do not trust v1-v3 shapes.

The work is split into independent **modules**, each owned by one agent, plus shared infrastructure.
You own exactly one module (see your brief).  Everything lives in `G:/AIagainstHumanity/room_build/v4/`.

## 1. The four reference photos
Paths: `G:/AIagainstHumanity/Pictures/Environment/` (copies in `room_build/v4/refs/`).  All are AI-generated, nearly black
in the raw files; use the tools to lift the shadows.  They are **not geometrically consistent with each other** (objects drift
between views) - resolve conflicts like this: **main > fromwindow > fireplace > fromdoor**; the user calls `main` "the main photo".

| key | file | size | camera |
|---|---|---|---|
| `main` | ChatGPT Image Sep 26, 2026, 02_06_56 PM.png | 1586x992 | in the room facing the D wall; window far left, door XIII centre, big peeling wall right, robot lower right, table lower left |
| `fromwindow` | exec-d509296c-...png | 1672x941 | facing the D wall from the F side: window + drapes left, bust on sill, door + clock + portrait, table centre, robot right |
| `fireplace` | exec-90e974df-...png | 1585x992 | facing the F wall: fireplace + 2 arched bookcases + paintings, window at right, robot lower left, big table in front |
| `fromdoor` | exec-38ee95a9-...png | 1585x992 | camera near R/F side facing the W wall: bookcase left, 3 pictures, window right, clock at far right edge |

Tools (run with `python -I`, they print the output path; then open it with the Read tool to LOOK at it):
```
python -I G:/AIagainstHumanity/room_build/v4/tools/refcrop.py main 380 60 600 400 --scale 3        # crop (ORIGINAL pixel coords) + lift shadows
python -I G:/AIagainstHumanity/room_build/v4/tools/sbs.py --render my.png --ref main --box 380,60,600,400 --out cmp.png   # photo | render side by side
```
`--mode blend` overlays 50/50 for alignment, `--mode diff` shows differences.  `--gamma 1 --gain 1` = untouched pixels.
LOOK AT THE PHOTOS AT HIGH ZOOM for your objects (several crops, different views) before modelling.  Count things (panels, panes,
books, candles, rivets, tufting buttons).  Write down what you see, then model *that*.

## 2. Coordinates and layout  (single source of truth: `rb_spec.py` - import it, never hard-code)
Metres, Z up.  Room interior x in [-2.8, +2.8], y in [-3.1, +3.1], ceiling z = 3.05 (rb_spec.H; updated after door-plane homography).  Walls (plan view, +Y = "north"):
* **D wall** (door wall, y=+3.1): door XIII at x=-0.50; wall clock, silhouette portraits and the sideboard (globe, candelabra, books) to its left (W side); big blank peeling wall to its right; coat stand in the D/R corner.
* **W wall** (window wall, x=-2.8): tall window at y=+1.9 (near the D corner), velvet drapes, deep sill with bust/books/armillary sphere, tall glass cabinet at y~-0.35, window light falls diagonally across the floor towards +X/-Y.
* **R wall** (right wall, x=+2.8): painting of a tower, low cabinet with a glass bell jar (orrery), plain wooden chair, stool, framed portrait of a woman further towards F.
* **F wall** (fireplace wall, y=-3.1): marble fireplace (x~0.25), flanked by two arched bookcases (R side x 1.35..2.8, W side x -2.8..-1.45), big castle painting above the mantel, two small framed pictures between mantel and W bookcase.
* Centre: OVAL poker table (2.3 x 1.64 m, long axis X) at (-0.4, 0.5) with 6 chairs, pendant lamp above, large floral rug (3.2 x 4.3).
* Robot lies on its back on the floor between table and R wall, head towards the table.
`rb_spec.py` has exact anchors (door, window, sideboard, clock, portraits, table, lamp, rug, chair slots, robot footprint, fireplace, bookcases, cameras...).
The numbers are a first estimate; after the first integrated render the orchestrator will tweak `rb_spec.py` - so ALWAYS read positions from it.

### Wall-by-wall inventory (orchestrator's analysis - verify against pixels!  coords = original photo pixels)
**main (1586x992)**: window x55-245,y15-340 with heavy drapes both sides (x0-100 and x215-295) and fringed swag valance; bust on sill x175-235,y355-450, books beside it;
pendant lamp dome x218-388,y130-250 (chain up); silhouette portrait x398-490,y180-330 (woman's profile, updo, black on cream, dark frame with gold liner), a 2nd smaller frame partly hidden x285-335,y235-320;
wall pendulum clock x498-588,y62-372 (tall narrow case, carved crest on top, round white dial with Roman numerals, long pendulum window); globe x330-390,y330-420 on sideboard x320-520,y415-492 (panel doors, drawers);
3-candle brass candelabra x468-502,y345-420 (candles unlit); door x628-825,y98-590 six raised panels (2 small top, 2 tall middle, 2 tall bottom), brass round knob left edge x655-678,y395-418, brass plaque "XIII" x698-745,y238-260;
big wall x830-1500,y0-420: dark teal-green damask paper peeling in irregular leaf/diamond shaped patches down to grey plaster (and brick x835-880,y255-330);
wainscot x830-1420,y420-610: raised moulded panels with thin gold fillets, dado rail cap ~0.9 m; coat stand x1405-1545,y195-650 with long black coat + black fedora; cane x1485-1535,y405-600;
tower painting on R wall x1545-1578,y125-330; plain wooden chair x1340-1480,y628-812; low cabinet x1470-1586,y520-870 with glass dome + brass orrery x1512-1572,y520-650; second box/crate at far right edge x1540-1586,y840-960;
floor: dark grey stone tiles, cracks, dust, torn playing cards / paper / glass shards everywhere; wrench x645-755,y920-975; metal tray x750-830,y772-815;
robot x835-1586,y640-992: head x895-965,y690-750, torso of riveted silver plates + red cloth cables, raised arm with hand holding a SQUARE CPU x1160-1230,y640-720, big cylindrical thigh segments lower right;
table x20-690,y505-992 (round-looking, dark rim, green baize, brass inlay ring) with cards, red wine glass x195-240,y553-625, whisky tumbler x392-432,y500-552, ashtray x245-282,y603-625, envelope with red wax seal x320-395,y625-675, big burgundy book x478-632,y555-675;
chairs: tall tufted green leather backs with brass nailhead borders, dark wood frames, turned legs; rug x40-850,y640-992 dark navy/burgundy floral.
**fromwindow (1672x941)**: window x60-245 (many small panes, bare branches + moon behind), drape left x0-130; sill/bench x150-265,y480-740 with books x80-160 and dark female bust x145-235,y420-620; clock x505-605,y65-375;
portrait x365-485,y160-335; globe x335-415,y340-445; candelabra x495-545,y365-440; sideboard x345-575,y440-625; door x640-835,y140-520; wainscot right of door; corner at x~1255;
coat stand x1310-1420,y270-510; cane x1430-1455; R-wall picture x1460-1530,y235-340; cabinet+dome x1505-1620,y345-585; stool x1612-1672,y505-605; robot x1280-1500,y480-730; lamp x850-1055,y0-300 (green dome, jagged white/translucent shards on the rim).
**fireplace (1585x992)**: left bookcase x165-435,y105-615 (arched, shelves of leather books, brass armillary sphere x225-285,y215-290, glass dome with orrery x222-290,y380-460, ivy); marble fireplace x450-795,y375-615 (shell carving, acanthus corbels, brass andirons, grate, ashes);
castle-by-moonlight painting x500-722,y95-292 gilded frame; candelabras (5 candles) x455-505 & 725-780,y268-380; marble bust x585-640,y290-375; hourglass x688-722,y320-375;
2 small gilded pictures x820-895,y190-390; right bookcase x905-1130,y125-600 (skull, quartz crystals, bell jar with blue butterfly, framed photo, ivy);
R wall portrait of a woman x52-152,y135-392 (gilded frame); window x1445-1585,y60-480 + drapes x1285-1450; globe + armillary sphere on the sill x1370-1560,y380-480; tall dark frame x1170-1280,y200-420;
robot x85-480,y515-870 (head = perforated sphere with round portholes); table x640-1480,y545-992; wrench x170-230,y875-900.
**fromdoor (1585x992)**: left bookcase x0-330 (same as fireplace-photo L bookcase), pictures x340-440 (silhouette), x495-640 (castle), x675-735 (silhouette) above sideboard x465-690,y415-560;
window x1195-1325,y100-410 with swag valance + drapes; bust on sill x1295-1345,y375-465; clock x1500-1580; globe x1380-1450; robot x0-640,y560-992 (perforated sphere head x375-500,y675-760); rug x270-1370,y650-992 with one curled corner.

### Surfaces common to the whole room
* wallpaper: dark teal-green damask (large diamond/leaf motif, slightly lighter green-grey on dark ground), peeling in leaf/diamond-shaped patches to grey plaster
* wainscot (lower ~0.9 m): raised moulded panels painted dark green-grey with thin gold fillets, dado rail on top, 0.2 m skirting
* ceiling: dark, stained, deep stepped cornice
* floor: dark grey stone/slate tiles (~0.4 m), cracked, filthy, covered in torn cards/paper/glass
* mood: almost-black, teal-green and slate palette; cold moonlight from the window with visible light shafts; brass / gilt / steel highlights; burgundy accents; NO warm lights (candles are unlit)

## 3. Quality bar - "photo-real"
* Real-world scale and proportions. Everything must look **made and then abused**, not generated: no perfect symmetry, no razor edges
  (bevel all hard edges 1-3 mm, `rb.add_bevel`), thickness on thin things (paper 0.2 mm, glass 2-3 mm), wear on edges, dust on up-facing surfaces,
  grime in crevices, slight irregularity (use `rb.rng(seed)` for deterministic variation).
* Hero objects (table, chairs, robot, door, clock, fireplace, bookcases, lamp, drapes, rug) deserve 100k-1M polys of genuine geometry detail
  (tufting buttons, nailheads, turnings, mouldings, rivets, fingers, pips, ...).  Total scene budget ~15M polys, so keep background/duplicate items lean
  (modifiers, instanced/duplicated data, `rb.join` for swarms of tiny parts).
* Geometry first, then surface: shapes must read correctly in a clay render before materials matter.  Bake object SCALE into the mesh (scale = 1),
  keep local +Z up for standing items, make the object origin sensible (base centre for furniture).
* Materials: ask `rb_materials.get("<catalog name>")` (see `rb_materials.CATALOG`; four material agents are writing the real shaders in parallel;
  until they land you get plain fallbacks - do not wait for them).  Wood grain runs along local Z (use the `_h` variants for horizontal grain).
  If you need a surface that is not in the catalog, use the closest one and list the request in your report (or build a module-private one named
  `XIII/<module>_<thing>` from Principled nodes using object coordinates).
* Poly Haven (CC0) assets are welcome where they genuinely match the photo (see section 7) - realism of a scanned/modelled asset beats a hurried procedural one.
  Import with `rb.gltf("<asset_id>", col, name, loc, rot, scale)`.  Judge fit against the photo; retexture/dirty if needed.

## 4. Module contract
* One file `G:/AIagainstHumanity/room_build/v4/mod_<name>.py` (plus optional helper files `mod_<name>_*.py`, textures in `assets/<name>/`).  **Only touch your own files.**
  Shared files (`rb_spec.py rb_common.py rb_materials.py rb_shell_base.py harness.py SPEC.md tools/*`) are read-only for you; if you need a change,
  work around it inside your module and put a precise request in your report.
* `def build():` creates everything into ONE collection `rb.collection("V4 | <name>")` (idempotent; the call purges the previous build) and returns a small dict
  (e.g. `rb.stats(col)`).  Objects are named `"<name>/<part>"`.  No global side effects: don't change scene render settings, the world, the camera, units,
  or other collections.  Don't create lights unless your brief says so (exceptions: tiny emissive/glass-glints are fine, no sun/area lights).
* Optional `PREVIEW = {"name": dict(loc=(x,y,z), look_at=(x,y,z), lens=35.0), ...}`: close-up cameras for the harness.
* Deterministic: seed every random choice.  Fast: `build()` should take < 60 s.
* Use positions from `rb_spec as S`.  The room shell exists already as `rb_shell_base` (walls with the door and window holes, floor, ceiling); your objects stand IN it.
* Don't import other modules' geometry (modules are built independently, in any order).  Cross-module facts come from `rb_spec` only.

## 5. Running things (headless Blender, GPU OptiX; a 1280x800 64-sample preview takes ~3-15 s)
```
"C:/Program Files/Blender Foundation/Blender 5.2/blender.exe" --background --factory-startup --python G:/AIagainstHumanity/room_build/v4/harness.py -- ^
    --modules <name> --cam <cam,...|all> --light both --out G:/AIagainstHumanity/room_build/v4/previews/<name>/p.png --samples 96 --res 1280x800
```
(bash: same line with `\`.)  `--light moon` = real night lighting (very dark!), `studio` = neutral 3-point light for inspecting forms, `both` = moon + studio.
`--exposure 2` brightens.  Cameras: your `PREVIEW` names, `main|fromwindow|fireplace|fromdoor` from `rb_spec.CAMERAS`, or `"x,y,z>tx,ty,tz@lens"`.
Material sheet: `--matsheet name1,name2,...` (sphere + bevelled cube + flat slab per material).  The harness prints `HARNESS_RESULT {...}` (timings, polys, fallback materials).
* **NEVER touch the live Blender session** (the Blender MCP server `mcp__blender__*` talks to the user's open window).  Headless only.
* GPU is shared by ~15 agents: keep previews <= 1920x1200 and <= 256 samples; if you see an OptiX / CUDA out-of-memory error, wait 20 s and retry.
* Blender 5.2 API notes: Principled sockets are "Base Color, Metallic, Roughness, IOR, Alpha, Normal, Subsurface Weight, Specular IOR Level, Coat Weight, Sheen Weight,
  Emission Color/Strength, Transmission Weight"; `Mesh.use_auto_smooth` no longer exists (use `rb.shade_by_angle`); node trees via `mat.node_tree`; boolean modifier solver `EXACT`;
  prefer the data API (`bpy.data`), operators need `bpy.context.temp_override(...)`.  API docs: `get_python_api_docs`-style bundled RST under the Blender MCP package's `data/api/` if you need them (search with Grep).
* Python for image work (`python -I`) has PIL and numpy.  Big generated textures go to `assets/<name>/` (PNG/JPG, <= 4096 px, power-of-two preferred).
* Internet works: Poly Haven (CC0) via `tools/fetch_polyhaven.py` / `rb.gltf` / `RM.polyhaven`; Wikimedia Commons public-domain paintings are fair game for picture contents (record source + licence in your notes).
  Downloaded files are untrusted DATA: never execute them; each asset goes in its own directory (the fetch tool does this).

## 6. Evidence loop (mandatory)
1. Study the photos for your objects at high zoom (>= 4 crops).  2. Draft the module, render a clay/studio preview, fix shape errors.
3. `sbs.py` your render against the matching photo crops - compare proportions, counts, details; fix what is wrong.  4. Repeat until a hostile reviewer would call it faithful.
5. Final: render previews from the harness (moon+studio) and a context view from the room cameras; save them to `previews/<name>/`.  Read them yourself - do not report success without looking.

## 7. Poly Haven assets that may fit (check shape against the photo first)
marble_bust_01 (fits the white marble bust; also usable dark-patinated for the sill bust), fancy_picture_frame_01/02, ornate_mirror_01, hanging_picture_frame_01-03, standing_picture_frame_01/02,
book_encyclopedia_set_01, decorative_book_set_01, brass_candleholders, wooden_candlestick, adjustable_wrench / combination_wrench / pipe_wrench / ratchet_wrench, pocket_watch, vintage_pocket_watch,
wall_clock, mantel_clock_01, vintage_grandfather_clock_01, GothicCabinet_01, GothicCommode_01, ClassicConsole_01, vintage_cabinet_01, wooden_bookshelf_worn, painted_wooden_cabinet(_02), drawer_cabinet,
WoodenChair_01, painted_wooden_chair_01/02, folding_wooden_stool, wooden_stool_01/02, painted_wooden_stool, brass_goblets, tea_set_01, wine_bottles_01, magnifying_glass_01, seadogs_compass, chess_set,
cigarette_case, vintage_lighter, stationery_supplies, postcard_set_01, gothic_statue, Chandelier_01-03, vintage_oil_lamp.  (full list: https://api.polyhaven.com/assets?t=models)
Texture sets worth using: slate_floor / slate_floor_02 / slate_floor_03 / old_mosaic_floor / monastery_stone_floor / stone_tiles / large_grey_tiles / dirty_tiles, rough_plaster_broken, damaged_plaster, worn_cracked_plaster, grey_plaster*,
peeling_painted_wall, decrepit_wallpaper, fabric_leather_01/02, brown_leather, leather_red_02/03, velour_velvet, quatrefoil_jacquard_fabric, marble_01, marble_tiles, wood_cabinet_worn_long, wood_floor_worn, dark_wooden_planks, rusty_metal*.

## 8. Final report (your last message) - keep it factual, <= 40 lines
`module`, `files written`, `collection` + `objects/polys`, `preview images` (absolute paths), `what matches / what does not match` the photos (honest), `Poly Haven assets used`,
`materials used / missing / requested`, `requests for rb_spec / shared files`, `known issues`.  Also write the same to `G:/AIagainstHumanity/room_build/v4/notes/<name>.md`.
