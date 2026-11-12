"""mod_bookcases.py - the two arched bookcases on the F (fireplace) wall.

  S.BOOKCASE_L  x 1.35..2.80  (R side of the room, the case with the armillary sphere and the glass-domed orrery)
  S.BOOKCASE_R  x -2.80..-1.45 (W side, the case with the skull, quartz, butterfly bell jar and framed photo)

Collection "V4 | bookcases", objects "bookcases/...".  See notes/bookcases.md.
"""
import bpy, math, os, sys, time
from mathutils import Vector, Matrix

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import rb_spec as S
import rb_common as rb
import rb_materials as RM
import mod_bookcases_geo as G
import mod_bookcases_carcass as C
import mod_bookcases_books as B
import mod_bookcases_layout as L
import mod_bookcases_contents as CT
import mod_bookcases_objs as OB
import mod_bookcases_ivy as IV
import mod_bookcases_skull as SK

V = Vector

# close-up cameras for the harness (world coordinates)
_LX = (S.BOOKCASE_L["x0"] + S.BOOKCASE_L["x1"]) / 2
_RX = (S.BOOKCASE_R["x0"] + S.BOOKCASE_R["x1"]) / 2
def _cam(cx, z, dist=2.0, lens=45.0, dx=0.0, dz_look=0.0):
    return dict(loc=(cx + dx, S.Y_F + dist, z), look_at=(cx, S.Y_F, z + dz_look), lens=lens)


PREVIEW = {
    "L_front": dict(loc=(_LX, -0.65, 1.42), look_at=(_LX, S.Y_F, 1.38), lens=28.0),
    "R_front": dict(loc=(_RX, -0.65, 1.42), look_at=(_RX, S.Y_F, 1.38), lens=28.0),
    "L_c1": _cam(_LX, 2.40), "L_c2": _cam(_LX, 1.98), "L_c3": _cam(_LX, 1.58), "L_c4": _cam(_LX, 1.18),
    "R_c1": _cam(_RX, 2.40), "R_c2": _cam(_RX, 1.98), "R_c3": _cam(_RX, 1.58), "R_c4": _cam(_RX, 1.18),
    "L_top": _cam(_LX, 2.55, 2.4, 40.0), "L_base": _cam(_LX, 0.55, 2.4, 40.0),
    "dbg": dict(loc=(2.30, -2.15, 1.95), look_at=(2.56, -2.76, 1.92), lens=70.0),
    "L_side": dict(loc=(_LX + 2.6, S.Y_F + 2.2, 1.7), look_at=(_LX + 0.4, S.Y_F, 1.5), lens=30.0),
}

MAT_OF = {"v": "wood_oak_aged", "h": "wood_oak_aged_h", "paint": "wood_dark_painted", "dark": "wood_dark_painted",
          "gilt": "gilt_trim", "brass": "brass_aged"}
BEVEL = {"v": 0.0015, "h": 0.0015, "paint": 0.0012, "dark": 0.0, "gilt": 0.0, "brass": 0.0}

COVERS = ["leather_book_brown", "leather_book_dark", "cloth_book_blue", "cloth_book_green", "cloth_book_red"]
COVER_W = [0.30, 0.24, 0.24, 0.08, 0.14]
LABELS = ["leather_burgundy_tooled", "leather_black_worn", "leather_green_tufted", "leather_book_dark"]


def _purge_meshes():
    for me in list(bpy.data.meshes):
        if me.name.startswith("bookcases/") and me.users == 0:
            bpy.data.meshes.remove(me)


def _case_objects(col, tag, origin, groups):
    objs = {}
    for key, mb in groups.items():
        if not mb.f:
            continue
        ob = mb.to_object(f"bookcases/{tag}_{key}", col, [RM.get(MAT_OF[key])], loc=origin)
        G.finish(ob, BEVEL[key] or None, 2, 35.0)
        objs[key] = ob
    return objs


def _emit(col, name, mb, mats, loc, rot=(0, 0, 0), scale=None, bevel=None, shade=38.0):
    """bake an optional scale into the builder, create the object, finish it"""
    if not mb.f:
        return None
    if scale is not None:
        sm = Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0)) if hasattr(scale, "__len__") else Matrix.Scale(scale, 4)
        nb = G.MB()
        nb.extend(mb, sm)
        mb = nb
    ob = mb.to_object(name, col, [RM.get(m) if isinstance(m, str) else m for m in mats], loc=loc, rot=rot)
    G.finish(ob, bevel, 2, shade)
    return ob


def _place_objects(col, ctx, tag, slots, rng):
    p = ctx.p
    yc = 0.222
    w = lambda s, z, y=yc: ctx.world(s, y, z)
    if "armillary" in slots:
        sl = slots["armillary"]
        d = OB.armillary(rng)
        _emit(col, f"bookcases/{tag}_armillary", d["brass"], ["brass_aged"], w(sl["x"], sl["z"] - p.shelf_sag(sl["x"])), (0, 0, rng.uniform(-0.4, 0.4)), 0.92)
    if "dome" in slots:
        sl = slots["dome"]
        d = OB.orrery_dome(rng)
        loc = w(sl["x"], sl["z"])
        _emit(col, f"bookcases/{tag}_orrery", d["brass"], ["brass_aged"], loc, (0, 0, 0.3), (0.78, 0.78, 0.95))
        _emit(col, f"bookcases/{tag}_dome_glass", d["glass"], ["glass_clear"], loc, (0, 0, 0.3), (0.78, 0.78, 0.95), shade=60.0)
    if "boxes" in slots:
        sl = slots["boxes"]
        d = OB.box_stack(rng)
        loc = w(sl["x"], sl["z"], yc - 0.01)
        _emit(col, f"bookcases/{tag}_boxes_a", d["wood"], ["wood_oak_aged_h", "wood_walnut_varnished_h"], loc, (0, 0, 0.0), None, 0.0012)
        _emit(col, f"bookcases/{tag}_boxes_b", d["wood2"], ["wood_walnut_varnished_h", "wood_oak_aged_h"], loc, (0, 0, 0.0), None, 0.0012)
        _emit(col, f"bookcases/{tag}_boxes_brass", d["brass"], ["brass_aged"], loc)
    if "crystal" in slots:
        sl = slots["crystal"]
        d = OB.quartz_cluster(rng)
        loc = w(sl["x"], sl["z"])
        _emit(col, f"bookcases/{tag}_quartz", d["quartz"], ["quartz_crystal"], loc, (0, 0, 0.5), None, 0.0004, 30.0)
        _emit(col, f"bookcases/{tag}_quartz_rock", d["rock"], ["stone_window_sill"], loc, (0, 0, 0.5))
        _emit(col, f"bookcases/{tag}_quartz_box", d["box_wood"], ["wood_oak_aged_h", "wood_walnut_varnished_h"], loc, (0, 0, 0.5), None, 0.001)
        _emit(col, f"bookcases/{tag}_quartz_box_brass", d["box_brass"], ["brass_aged"], loc, (0, 0, 0.5))
    if "bell_jar" in slots:
        sl = slots["bell_jar"]
        d = OB.bell_jar(rng)
        loc = w(sl["x"], sl["z"] - p.shelf_sag(sl["x"]))
        _emit(col, f"bookcases/{tag}_bell_glass", d["glass"], ["glass_clear"], loc, shade=60.0)
        _emit(col, f"bookcases/{tag}_bell_brass", d["brass"], ["brass_aged"], loc)
    if "butterflies" in slots:
        sl = slots["butterflies"]
        base = w(sl["x"], sl["z"] - p.shelf_sag(sl["x"]))
        wings, bodies = G.MB(), G.MB()
        for (zb_, scl, yaw, tilt, dx) in ((0.292, 1.0, 0.06, 0.10, 0.0), (0.168, 0.86, -0.05, 0.12, 0.004)):
            bf = OB.butterfly(rng)
            xf = Matrix.Translation(V((dx, -0.032, zb_))) @ OB.rz(yaw) @ OB.rx(tilt) @ Matrix.Scale(scl, 4)
            wings.extend(bf["wings"], xf)
            bodies.extend(bf["body"], xf)
        _emit(col, f"bookcases/{tag}_butterflies", wings, [_image_mat("butterfly_wing", "butterfly_wing.png", 0.38, (0.35, 0.55, 0.95), 0.15)], base, shade=0.0)
        _emit(col, f"bookcases/{tag}_butterfly_bodies", bodies, [_private_mat("butterfly_body", (0.03, 0.02, 0.015), 0.6)], base)
    if "photo" in slots:
        sl = slots["photo"]
        d = OB.photo_frame(rng)
        loc = w(sl["x"], sl["z"] - p.shelf_sag(sl["x"]), 0.215)
        rot = (0.205, 0.0, 0.34)           # lean back (rotation about x moves the top towards the wall) and turn a little
        _emit(col, f"bookcases/{tag}_photo_frame", d["frame"], ["wood_walnut_varnished"], loc, rot, None, 0.0006)
        _emit(col, f"bookcases/{tag}_photo_gilt", d["gilt"], ["gilt_trim"], loc, rot)
        _emit(col, f"bookcases/{tag}_photo_picture", d["picture"], [_image_mat("photo_portrait", "photo_portrait.png", 0.35, (0.35, 0.3, 0.22), 0.3)], loc, rot, shade=0.0)
        _emit(col, f"bookcases/{tag}_photo_back", d["back"], ["wood_dark_painted"], loc, rot)
    if "skull" in slots:
        sl = slots["skull"]
        d = SK.build(rng)
        allm = G.MB()
        piv = V((0.0, -0.012, -0.027))
        jxf = Matrix.Translation((0, 0, -0.006)) @ Matrix.Translation(piv) @ Matrix.Rotation(math.radians(-9.0), 4, "X") @ Matrix.Translation(-piv)
        allm.extend(d["skull"])
        allm.extend(d["jaw"], jxf)
        allm.extend(d["teeth_lo"], jxf)
        allm.extend(d["teeth_up"])
        zmin = min(v[2] for v in allm.v)
        sc = 1.12
        sm = Matrix.Scale(sc, 4) @ Matrix.Translation((0, 0, -zmin))
        nb = G.MB()
        nb.extend(allm, sm)
        loc = w(sl["x"], sl["z"] - p.shelf_sag(sl["x"]), yc - 0.02)
        _emit(col, f"bookcases/{tag}_skull", nb, ["bone_skull"], loc, (0, 0, math.radians(32)), None, None, 55.0)
    if "ivy_pot" in slots:
        sl = slots["ivy_pot"]
        d = OB.ivy_pot()
        loc = w(sl["x"], sl["z"] - p.shelf_sag(sl["x"]))
        _emit(col, f"bookcases/{tag}_pot", d["pot"], ["bakelite_dark"], loc)
        _emit(col, f"bookcases/{tag}_soil", d["soil"], ["soot_black"], loc)


def _private_mat(name, rgb, rough, metallic=0.0):
    """tiny module-private Principled material 'XIII/bookcases_<name>' (only for things the shared catalogue cannot supply)"""
    full = RM.PREFIX + "bookcases_" + name
    m = bpy.data.materials.get(full)
    if m is not None:
        return m
    m = bpy.data.materials.new(full)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (*rgb, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metallic
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return m


def _image_mat(name, fname, rough=0.5, fallback=(0.4, 0.5, 0.8), coat=0.0):
    """module-private image-textured Principled material (UV mapped); falls back to a flat colour when the png is missing"""
    full = RM.PREFIX + "bookcases_" + name
    m = bpy.data.materials.get(full)
    if m is not None:
        return m
    m = bpy.data.materials.new(full)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = rough
    if coat:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = 0.2
    path = os.path.join(HERE, "assets", "bookcases", fname)
    if os.path.exists(path):
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(path, check_existing=True)
        tex.interpolation = "Smart"
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    else:
        bsdf.inputs["Base Color"].default_value = (*fallback, 1.0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return m


def _place_ivy(col, ctx, tag, rng):
    p = ctx.p
    zC, zB, zA = p.shelf_tops
    vine = IV.Vine(rng)
    X = lambda s, z, y: V((-s, y, z))
    if tag == "L":
        main = [(0.08, 2.88, 0.20), (0.10, 2.79, 0.36), (0.11, 2.71, 0.445), (0.13, 2.56, 0.445), (0.115, 2.41, 0.435), (0.16, 2.26, 0.42),
                (0.20, 2.10, 0.415), (0.15, 1.95, 0.41), (0.12, 1.80, 0.405), (0.145, 1.66, 0.405), (0.12, 1.53, 0.405)]
        vine.grow([X(*a) for a in main], (0.105, 0.058), step=0.030, leaf_gap=0.046, sway=0.010, branch_p=0.2, y_min=0.395)
        left = [(0.00, 2.90, 0.22), (-0.10, 2.82, 0.40), (-0.20, 2.70, 0.445), (-0.27, 2.56, 0.44), (-0.30, 2.44, 0.43)]
        vine.grow([X(*a) for a in left], (0.095, 0.06), step=0.03, leaf_gap=0.05, sway=0.01, branch_p=0.12, y_min=0.40)
        right = [(0.20, 2.88, 0.22), (0.30, 2.78, 0.40), (0.36, 2.64, 0.445), (0.40, 2.50, 0.44), (0.38, 2.38, 0.43)]
        vine.grow([X(*a) for a in right], (0.095, 0.06), step=0.03, leaf_gap=0.05, sway=0.01, branch_p=0.12, y_min=0.40)
    else:
        z0 = zA + 0.13
        for anc, size, br in (
                ([(0.31, z0, 0.22), (0.24, z0 + 0.12, 0.27), (0.12, z0 + 0.22, 0.30), (0.00, z0 + 0.30, 0.31), (-0.12, z0 + 0.34, 0.31)], (0.10, 0.06), 0.15),
                ([(0.33, z0, 0.22), (0.40, z0 + 0.10, 0.27), (0.48, z0 + 0.20, 0.30), (0.50, z0 + 0.34, 0.31)], (0.10, 0.06), 0.12),
                ([(0.30, z0, 0.22), (0.30, z0 + 0.15, 0.25), (0.22, z0 + 0.28, 0.30), (0.18, z0 + 0.36, 0.32)], (0.095, 0.06), 0.1),
                ([(0.34, z0 - 0.02, 0.28), (0.37, zA - 0.02, 0.385), (0.36, zA - 0.16, 0.405), (0.33, zA - 0.30, 0.41), (0.40, zA - 0.45, 0.40),
                  (0.43, zB - 0.02, 0.405), (0.37, zB - 0.20, 0.40), (0.34, zB - 0.38, 0.40), (0.40, zC + 0.20, 0.405), (0.37, zC + 0.05, 0.40),
                  (0.34, HB_ := p.HB + 0.10, 0.40)], (0.10, 0.055), 0.18)):
            vine.grow([X(*a) for a in anc], size, step=0.03, leaf_gap=0.045, sway=0.010, branch_p=br, y_min=None)
    origin = ctx.o
    stems = _emit(col, f"bookcases/{tag}_ivy_stems", vine.stems, [_private_mat("ivy_stem", (0.030, 0.034, 0.012), 0.65)], origin, shade=50.0)
    leaves = _emit(col, f"bookcases/{tag}_ivy_leaves", vine.leaves, ["ivy_leaf"], origin, shade=0.0)
    if leaves is not None:
        for pl in leaves.data.polygons:
            pl.use_smooth = True
    return vine.nleaf


def build():
    t0 = time.time()
    col = rb.collection("V4 | bookcases")
    _purge_meshes()
    mats = dict(pages=RM.get("paper_aged"), gilt=RM.get("gold_leaf"), cover=RM.get("leather_book_brown"), label=RM.get("leather_burgundy_tooled"))
    covers = [RM.get(n) for n in COVERS]
    labels = [RM.get(n) for n in LABELS]
    lib = B.Library(rb.rng(5), mats["pages"], mats["gilt"], mats["cover"], mats["label"])
    out = {}
    for tag, spec, seed, fill in (("L", S.BOOKCASE_L, 11, CT.fill_left), ("R", S.BOOKCASE_R, 23, CT.fill_right)):
        W = spec["x1"] - spec["x0"]
        cx = (spec["x0"] + spec["x1"]) / 2
        p = C.P(W, spec["depth"], spec["h"], spec["base_h"])
        origin = (cx, S.Y_F + 0.002, 0.0)
        rng = rb.rng(seed)
        groups = C.build(p, rng)
        _case_objects(col, tag, origin, groups)
        ctx = L.Ctx(col, lib, p, origin, rb.rng(seed + 100), tag, covers, COVER_W, labels)
        slots = fill(ctx)
        _place_objects(col, ctx, tag, slots, rb.rng(seed + 200))
        res_leaves = _place_ivy(col, ctx, tag, rb.rng(seed + 300))
        out[tag] = ctx.n
    res = rb.stats(col)
    res["books"] = out
    res["build_s"] = round(time.time() - t0, 1)
    return res
