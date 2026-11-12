"""rb_materials.py - shared material registry for the XIII Room (v4).

GEOMETRY modules never build their own surface shaders; they ask for a material BY NAME:

    import rb_materials as RM
    mat = RM.get("leather_green_tufted")
    obj.data.materials.append(mat)

* If a real, finished builder exists (registered in an ``rbm_*.py`` file by one of the MATERIAL
  agents) it is used.  Otherwise a plain Principled fallback built from CATALOG is returned, so
  geometry can always be previewed.  Unknown names get a neutral grey and are recorded in MISSING.
* Materials are created once per Blender session and named  "XIII/<name>".
* Every builder must work from OBJECT / GENERATED coordinates only (no UV dependency) so any mesh
  can wear it; use box/triplanar projection for image textures (``tex_node(..., projection='BOX')``).
  Exception: surfaces whose owning module documents UV expectations (rug, wall surfaces, playing cards).
* Builder authors: put builders in ``rbm_<group>.py`` and decorate them:

        import rb_materials as RM
        @RM.register("brass_aged")
        def _brass_aged(m):            # m is a fresh, EMPTY node material named "XIII/brass_aged"
            nt = m.node_tree; nt.nodes.clear()
            out = nt.nodes.new("ShaderNodeOutputMaterial"); ...

Poly Haven (CC0) PBR maps:  ``RM.polyhaven("slate_floor_02")`` -> {"diff":path,"rough":path,"nor_gl":path,"disp":path,"ao":path,"arm":path}
(downloads once into assets/textures/<id>/, then reads from disk).
"""
import bpy, os, sys, glob, importlib, traceback, json

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "assets")
PREFIX = "XIII/"

_REG = {}          # name -> builder(m)
MISSING = set()    # names requested but absent from CATALOG
BROKEN = {}        # name -> traceback text of a builder that raised
_LOADED = False

# name: (linear base RGB, roughness, metallic, owner group, what it must look like)
CATALOG = {
 # ---------------------------------------------------------------- architecture (owner: arch)
 "wallpaper_damask":  ((0.011, 0.030, 0.021), 0.85, 0.0, "walls", "dark teal-green damask paper, faint diamond/ogee pattern, heavily peeled (owned by walls module)"),
 "plaster_exposed":   ((0.150, 0.155, 0.145), 0.95, 0.0, "walls", "bare grey plaster revealed where paper has peeled; stained, cracked (owned by walls module)"),
 "brick_exposed":     ((0.100, 0.045, 0.032), 0.95, 0.0, "walls", "small patches of old brick behind broken plaster (owned by walls module)"),
 "ceiling_plaster":   ((0.045, 0.048, 0.045), 0.95, 0.0, "arch", "dark, stained, cracked ceiling plaster with water marks"),
 "paint_wainscot":    ((0.021, 0.042, 0.034), 0.55, 0.0, "arch", "aged dark green-grey gloss paint on panelling: crazed, chipped to wood at edges, dust on ledges"),
 "paint_door":        ((0.013, 0.026, 0.023), 0.50, 0.0, "arch", "very dark teal-grey door paint, chipped, hand-marked around the knob"),
 "paint_window":      ((0.060, 0.065, 0.060), 0.60, 0.0, "arch", "peeling dull grey window-frame paint over bare wood"),
 "gilt_trim":         ((0.580, 0.350, 0.060), 0.38, 1.0, "arch", "worn gold leaf fillets / frames; red bole shows through at edges"),
 "stone_floor_tile":  ((0.045, 0.048, 0.050), 0.70, 0.0, "arch", "dark grey slate/stone tile, cracked, dusty, chipped edges, subtle wet sheen in places"),
 "grout":             ((0.013, 0.013, 0.013), 0.95, 0.0, "arch", "black dirty grout / dirt-filled joints"),
 "floor_wood_dark":   ((0.030, 0.017, 0.010), 0.60, 0.0, "arch", "dark worn floorboards"),
 "marble_gray":       ((0.190, 0.195, 0.210), 0.28, 0.0, "arch", "grey veined marble: fireplace surround, hearth; soot and grime in carvings"),
 "marble_white":      ((0.580, 0.570, 0.510), 0.22, 0.0, "arch", "aged white marble for the busts (slight subsurface, yellowed)"),
 "soot_black":        ((0.010, 0.010, 0.010), 0.95, 0.0, "arch", "soot inside the firebox"),
 "ash_gray":          ((0.080, 0.080, 0.078), 1.00, 0.0, "arch", "grey ash and cinders"),
 "stone_window_sill": ((0.100, 0.105, 0.100), 0.80, 0.0, "arch", "weathered stone / painted wood sill with dust and bird droppings"),
 # ---------------------------------------------------------------- woods (owner: wood)
 "wood_walnut_varnished": ((0.040, 0.017, 0.010), 0.35, 0.0, "wood", "dark walnut with cracked old varnish, hand wear, bright rubbed edges"),
 "wood_ebony_black":      ((0.006, 0.004, 0.003), 0.35, 0.0, "wood", "near-black ebonised wood, picture-frame black"),
 "wood_oak_aged":         ((0.070, 0.037, 0.020), 0.55, 0.0, "wood", "dry old oak: bookcases, cabinets, with open grain"),
 "wood_pine_plain":       ((0.160, 0.090, 0.045), 0.70, 0.0, "wood", "plain pale pine of the simple chair / stool, dark with dirt"),
 "wood_dark_painted":     ((0.030, 0.034, 0.032), 0.55, 0.0, "wood", "dark painted cabinet wood with chips"),
 # '_h' variants = same wood but grain runs along local X (horizontal rails, shelves, table rim, tops); plain names = grain along local Z
 "wood_walnut_varnished_h": ((0.040, 0.017, 0.010), 0.35, 0.0, "wood", "walnut, horizontal grain (local X)"),
 "wood_oak_aged_h":         ((0.070, 0.037, 0.020), 0.55, 0.0, "wood", "oak, horizontal grain (local X)"),
 "wood_pine_plain_h":       ((0.160, 0.090, 0.045), 0.70, 0.0, "wood", "pine, horizontal grain (local X)"),
 "wood_dark_painted_h":     ((0.030, 0.034, 0.032), 0.55, 0.0, "wood", "dark painted wood, horizontal grain"),
 "glass_clear":           ((1.0, 1.0, 1.0), 0.02, 0.0, "wood", "clear glass (wine glass, tumbler, bell jars) with slight dust film"),
 "glass_window_dusty":    ((1.0, 1.0, 1.0), 0.12, 0.0, "wood", "old window glass, uneven, dusty, light enters"),
 "glass_shard_broken":    ((1.0, 1.0, 1.0), 0.05, 0.0, "wood", "thin broken glass; bright edge refraction; used for lamp shards & floor shards"),
 "mirror_tarnished":      ((0.40, 0.40, 0.38), 0.12, 1.0, "wood", "foxed antique mirror"),
 # ---------------------------------------------------------------- metals (owner: metal)
 "brass_aged":        ((0.300, 0.160, 0.030), 0.42, 1.0, "metal", "dark aged brass with green-black tarnish in recesses and bright rubbed highs"),
 "brass_polished":    ((0.720, 0.460, 0.100), 0.22, 1.0, "metal", "worn bright brass: door knob, nailheads, plaque"),
 "gold_leaf":         ((0.790, 0.510, 0.080), 0.30, 1.0, "metal", "thin gold leaf for picture frames and decorative fillets"),
 "steel_plate_worn":  ((0.490, 0.500, 0.530), 0.38, 1.0, "metal", "robot armour plates: brushed silver steel, scratches, dark grime in seams, tiny rust freckles"),
 "steel_dark_blued":  ((0.032, 0.034, 0.042), 0.35, 1.0, "metal", "dark blued steel joints / internals"),
 "iron_cast_black":   ((0.015, 0.015, 0.017), 0.55, 1.0, "metal", "black cast iron: fire grate, andirons, coat-stand"),
 "copper_aged":       ((0.350, 0.115, 0.045), 0.40, 1.0, "metal", "copper wire / fittings with green verdigris"),
 "chrome_dull":       ((0.600, 0.600, 0.620), 0.25, 1.0, "metal", "dulled chrome / nickel"),
 "silver_tarnished":  ((0.400, 0.390, 0.360), 0.30, 1.0, "metal", "tarnished silver: ashtray, candelabra alternative"),
 "rust_light":        ((0.150, 0.038, 0.012), 0.80, 0.3, "metal", "light surface rust"),
 "pewter":            ((0.280, 0.280, 0.290), 0.35, 1.0, "metal", "pewter / lead grey"),
 # ---------------------------------------------------------------- soft goods (owner: soft)
 "leather_green_tufted":  ((0.008, 0.030, 0.020), 0.45, 0.0, "soft", "dark bottle-green chair leather: cracked, worn pale at edges, deep button creases (tufting is geometry)"),
 "leather_black_worn":    ((0.012, 0.011, 0.011), 0.50, 0.0, "soft", "black leather with scuffs"),
 "leather_burgundy_tooled": ((0.060, 0.007, 0.008), 0.50, 0.0, "soft", "oxblood leather of the big book: gold-blind tooled emblem border, worn corners"),
 "leather_book_brown":    ((0.060, 0.020, 0.010), 0.55, 0.0, "soft", "brown calf book spines, rubbed, cracked"),
 "leather_book_dark":     ((0.030, 0.020, 0.015), 0.55, 0.0, "soft", "dark brown/black leather book spines"),
 "cloth_book_green":      ((0.012, 0.035, 0.020), 0.85, 0.0, "soft", "green cloth binding"),
 "cloth_book_blue":       ((0.015, 0.020, 0.040), 0.85, 0.0, "soft", "navy cloth binding"),
 "cloth_book_red":        ((0.060, 0.008, 0.008), 0.85, 0.0, "soft", "faded red cloth binding"),
 "felt_baize_green":      ((0.012, 0.045, 0.026), 0.97, 0.0, "soft", "table baize: dark green felt, fibres catching light, worn, moth-eaten, stained"),
 "velvet_curtain_green":  ((0.009, 0.034, 0.025), 0.80, 0.0, "soft", "heavy deep teal-green velvet with sheen/nap, brocade-like pattern, dusty top, sun-faded folds"),
 "fabric_coat_wool_black":((0.012, 0.012, 0.014), 0.95, 0.0, "soft", "black wool trench coat"),
 "felt_hat_black":        ((0.010, 0.010, 0.011), 0.95, 0.0, "soft", "black felt fedora"),
 "silk_cord_gold":        ((0.450, 0.280, 0.080), 0.40, 0.0, "soft", "gold silk passementerie tassels, cords, fringe"),
 "cloth_wire_red":        ((0.160, 0.006, 0.007), 0.60, 0.0, "soft", "red cloth-insulated cable of the robot"),
 "rubber_black":          ((0.015, 0.015, 0.015), 0.70, 0.0, "soft", "black rubber / gasket"),
 "rope_hemp":             ((0.250, 0.170, 0.090), 0.95, 0.0, "soft", "hemp rope and cord"),
 "rug_wool":              ((0.040, 0.012, 0.016), 0.95, 0.0, "soft", "fallback only; the rug module builds the real woven pattern"),
 # ---------------------------------------------------------------- paper, misc (owner: misc)
 "paper_card_white":      ((0.750, 0.720, 0.610), 0.60, 0.0, "misc", "playing-card stock: slightly yellowed, edge-worn (pips/printing are the cards module's job)"),
 "paper_aged":            ((0.480, 0.420, 0.290), 0.90, 0.0, "misc", "yellowed paper scraps / pages"),
 "paper_envelope":        ((0.560, 0.520, 0.430), 0.85, 0.0, "misc", "cream envelope paper"),
 "wax_red":               ((0.160, 0.005, 0.006), 0.30, 0.0, "misc", "red sealing wax with subsurface glow"),
 "candle_wax":            ((0.750, 0.700, 0.560), 0.45, 0.0, "misc", "ivory candle wax, translucent"),
 "bone_skull":            ((0.560, 0.510, 0.390), 0.55, 0.0, "misc", "aged bone"),
 "ivy_leaf":              ((0.025, 0.060, 0.022), 0.55, 0.0, "misc", "dark glossy ivy leaf, translucent"),
 "ceramic_white":         ((0.650, 0.640, 0.600), 0.20, 0.0, "misc", "crazed white glazed ceramic (ashtray, hourglass base)"),
 "quartz_crystal":        ((0.8, 0.85, 0.9), 0.05, 0.0, "misc", "clear quartz points"),
 "ink_black":             ((0.005, 0.005, 0.005), 0.40, 0.0, "misc", "ink, print black"),
 "bakelite_dark":         ((0.020, 0.015, 0.012), 0.30, 0.0, "misc", "dark brown bakelite"),
 "liquid_red_wine":       ((0.30, 0.01, 0.015), 0.02, 0.0, "misc", "red wine in the glass (volume absorption)"),
 "liquid_whisky":         ((0.60, 0.25, 0.04), 0.02, 0.0, "misc", "whisky in the tumbler (volume absorption)"),
 # ---------------------------------------------------------------- neutral helpers
 "placeholder_wall":      ((0.030, 0.045, 0.040), 0.9, 0.0, "base", "harness placeholder"),
 "placeholder_floor":     ((0.040, 0.042, 0.045), 0.8, 0.0, "base", "harness placeholder"),
 "placeholder_trim":      ((0.030, 0.025, 0.020), 0.6, 0.0, "base", "harness placeholder"),
}
_GLASSLIKE = {"glass_clear", "glass_window_dusty", "glass_shard_broken", "quartz_crystal", "liquid_red_wine", "liquid_whisky"}


def register(name):
    """Decorator for builders in rbm_*.py:  @register('brass_aged') def _b(m): ..."""
    def deco(fn):
        _REG[name] = fn
        return fn
    return deco


def _load_libs():
    global _LOADED
    if _LOADED:
        return
    _LOADED = True
    if HERE not in sys.path:
        sys.path.insert(0, HERE)
    for p in sorted(glob.glob(os.path.join(HERE, "rbm_*.py"))):
        modname = os.path.splitext(os.path.basename(p))[0]
        try:
            importlib.import_module(modname)
        except Exception:
            BROKEN[modname] = traceback.format_exc()
            print("[RM] failed to import", modname, "\n", BROKEN[modname])


def reload_libs():
    """Re-import rbm_* files (used while developing materials)."""
    global _LOADED
    for p in sorted(glob.glob(os.path.join(HERE, "rbm_*.py"))):
        modname = os.path.splitext(os.path.basename(p))[0]
        if modname in sys.modules:
            del sys.modules[modname]
    _LOADED = False
    _load_libs()


def _fallback(m, name):
    rgb, rough, metal = (0.05, 0.05, 0.05), 0.7, 0.0
    if name in CATALOG:
        rgb, rough, metal = CATALOG[name][0], CATALOG[name][1], CATALOG[name][2]
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if name in _GLASSLIKE:
        bsdf.inputs["Transmission Weight"].default_value = 1.0
        bsdf.inputs["IOR"].default_value = 1.45
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    m.diffuse_color = (*rgb, 1.0)


def get(name):
    """Return the shared material 'XIII/<name>' (creating it on first use)."""
    full = PREFIX + name
    m = bpy.data.materials.get(full)
    if m is not None:
        return m
    _load_libs()
    m = bpy.data.materials.new(full)
    m.use_nodes = True
    m.node_tree.nodes.clear()          # builders receive a truly empty node tree
    fn = _REG.get(name)
    if fn is not None:
        try:
            fn(m)
            m["rb_real"] = True
            return m
        except Exception:
            BROKEN[name] = traceback.format_exc()
            print("[RM] builder for", name, "failed -> fallback\n", BROKEN[name])
            m.node_tree.nodes.clear()
    if name not in CATALOG:
        MISSING.add(name)
    _fallback(m, name)
    m["rb_real"] = False
    return m


def status():
    """{'real':[...], 'fallback':[...], 'missing':[...], 'broken':{...}} for every name in CATALOG."""
    _load_libs()
    return {"real": sorted(n for n in CATALOG if n in _REG), "fallback": sorted(n for n in CATALOG if n not in _REG),
            "extra_registered": sorted(n for n in _REG if n not in CATALOG), "missing": sorted(MISSING), "broken": dict(BROKEN)}


# ----------------------------------------------------------------------------------- texture helpers
def polyhaven(asset_id, res="2k", kind="texture"):
    """Ensure a Poly Haven texture set is on disk and return {map_name: absolute_path}."""
    folder = os.path.join(ASSETS, "textures", asset_id)
    mp = os.path.join(folder, "maps.json")
    if not os.path.exists(mp):
        sys.path.insert(0, os.path.join(HERE, "tools"))
        import fetch_polyhaven
        fetch_polyhaven.fetch_texture(asset_id, res, ASSETS)
    with open(mp) as fh:
        got = json.load(fh)
    return {k: v.replace("\\", "/") for k, v in got.items()}


def tex_node(nt, path, colorspace="sRGB", projection="BOX", blend=0.2, mapping=None, interpolation="Smart"):
    """Add an Image Texture node (box-projected, so it works without UVs).  Returns the node."""
    n = nt.nodes.new("ShaderNodeTexImage")
    img = bpy.data.images.load(path, check_existing=True)
    img.colorspace_settings.name = colorspace if colorspace in ("sRGB", "Non-Color", "Linear Rec.709") else "sRGB"
    n.image = img
    n.projection = projection
    n.projection_blend = blend
    n.interpolation = interpolation
    return n


def mapped_coord(nt, scale=1.0, rot=(0, 0, 0), loc=(0, 0, 0), source="Object"):
    """Texture Coordinate + Mapping nodes; returns the Mapping node (output 'Vector').  scale = repeats per metre."""
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (scale, scale, scale) if not hasattr(scale, "__len__") else tuple(scale)
    mp.inputs["Rotation"].default_value = rot
    mp.inputs["Location"].default_value = loc
    nt.links.new(tc.outputs[source], mp.inputs["Vector"])
    return mp
