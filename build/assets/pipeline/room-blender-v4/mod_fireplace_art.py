"""mod_fireplace_art.py - gilded frames + canvases: the big castle-by-moonlight painting and the two small ruin prints.

Frame local frame: x right (world +x), y out of the wall (0 = back of the frame), z up; origin = top-centre of the outer rectangle
(so a small forward tilt about the hanging line is a rotation about x at the object origin).
"""
import math, os
import numpy as np
import bpy
import rb_common as rb
import rb_spec as S
import rb_materials as RM
from mod_fireplace_lib import *
import mod_fireplace_designs as D

ASSET_DIR = os.path.join(rb.ASSETS, "fireplace")


def _img(name):
    return os.path.join(ASSET_DIR, name).replace("\\", "/")


# ------------------------------------------------------------------------------------------ frame profiles
CASTLE_PROFILE = [(0.0, 0.046), (0.003, 0.050), (0.008, 0.052), (0.013, 0.050), (0.017, 0.044), (0.024, 0.040), (0.047, 0.0415),
                  (0.070, 0.041), (0.076, 0.046), (0.084, 0.058), (0.092, 0.064), (0.100, 0.062), (0.108, 0.052), (0.114, 0.040),
                  (0.115, 0.034), (0.115, 0.0), (0.0, 0.0), (0.0, 0.046)]
SMALL_PROFILE = [(0.0, 0.020), (0.002, 0.024), (0.006, 0.026), (0.010, 0.023), (0.013, 0.019), (0.020, 0.0185), (0.026, 0.020),
                 (0.030, 0.026), (0.034, 0.028), (0.035, 0.020), (0.035, 0.0), (0.0, 0.0), (0.0, 0.020)]


def frame_body(mb, W, H, border, profile):
    """Sweep the profile around the sight opening.  Local origin: top-centre of the OUTER rectangle."""
    sw, sh = W - 2 * border, H - 2 * border
    path = rect_path(-sw / 2, sw / 2, -H + border, -border, closed=True)
    sweep(path, profile, closed=True, plane="xz", mb=mb)


def _quad_mask(Pxz, H, in_open, out_outer, eps=0.0015):
    """Keep-mask for the quads of an ornament grid: drop the ones lying wholly inside the sight opening, and the ones outside
    the outer rectangle that carry no relief."""
    ins = in_open(Pxz[..., 0], Pxz[..., 1])
    outs = out_outer(Pxz[..., 0], Pxz[..., 1])
    hh = H > eps

    def quads(a):
        return np.stack([a[:-1, :-1], a[:-1, 1:], a[1:, 1:], a[1:, :-1]], -1)
    all_in = quads(ins).all(-1)
    any_out_flat = quads(outs).any(-1) & ~quads(hh).any(-1)
    return ~(all_in | any_out_flat)


def add_relief(mb, H, ext, M, origin, y_base, in_open, out_outer, mat=0):
    """Place a design height field (a, b) into the frame with the 2x2 map M and offset origin = (x0, z0)."""
    a0, a1, b0, b1 = ext
    nb, na = H.shape
    A, B = np.meshgrid(np.linspace(a0, a1, na), np.linspace(b0, b1, nb))
    X = origin[0] + M[0][0] * A + M[0][1] * B
    Z = origin[1] + M[1][0] * A + M[1][1] * B
    Y = y_base + H
    P = np.stack([X, Y, Z], -1)
    keep = _quad_mask(np.stack([X, Z], -1), H, in_open, out_outer)
    det = M[0][0] * M[1][1] - M[1][0] * M[0][1]
    s = mb.add_verts(P)
    ids = (s + np.arange(nb * na)).reshape(nb, na)
    q = np.stack([ids[:-1, :-1], ids[:-1, 1:], ids[1:, 1:], ids[1:, :-1]], -1)[keep]
    if det > 0:
        q = q[:, ::-1]
    mb.add_faces(q, mat)


def build_frame(col, name, W, H, border, profile, mat, loc, tilt, kind, seed):
    """kind: 'castle' (big rococo frame with crest) or 'small' (slim frame with corner bosses + hanger ring)."""
    mb = MB()
    frame_body(mb, W, H, border, profile)
    sw, sh = W - 2 * border, H - 2 * border
    xl, xr, zt, zb = -W / 2, W / 2, 0.0, -H
    in_open = lambda x, z: (np.abs(x) < sw / 2 - 0.001) & (z > -H + border + 0.001) & (z < -border - 0.001)
    out_outer = lambda x, z: (np.abs(x) > W / 2) | (z > 0.0) | (z < -H)
    if kind == "castle":
        yb = 0.034
        Hc, ec = D.frame_corner_field(0.0013)
        for sa, sb, ox, oz in ((1, 1, xl, zt), (-1, 1, xr, zt), (1, -1, xl, zb), (-1, -1, xr, zb)):
            add_relief(mb, Hc, ec, ((sa, 0), (0, sb)), (ox, oz), yb, in_open, out_outer)
        Hm, em = D.frame_mid_field(0.0013)
        zm = -H / 2 + 0.0
        add_relief(mb, Hm, em, ((1, 0), (0, 1)), (xl, zm), yb, in_open, out_outer)
        add_relief(mb, Hm, em, ((-1, 0), (0, 1)), (xr, zm), yb, in_open, out_outer)
        add_relief(mb, Hm, em, ((0, 1), (1, 0)), (0.0, zb), yb, in_open, out_outer)         # bottom: a -> up, b -> x
        Hr, er = D.frame_crest_field(0.0013)
        add_relief(mb, Hr, er, ((1, 0), (0, 1)), (0.0, zt), yb + 0.004, in_open, out_outer)
        # crest backing plate so the crest does not float: a thin shield behind the stroke relief
    else:
        yb = 0.018
        Hc, ec = D.small_corner_field()
        for sa, sb, ox, oz in ((1, 1, xl, zt), (-1, 1, xr, zt), (1, -1, xl, zb), (-1, -1, xr, zb)):
            add_relief(mb, Hc, ec, ((sa, 0), (0, sb)), (ox, oz), yb, in_open, out_outer)
        Hm, em = D.small_mid_field()
        add_relief(mb, Hm, em, ((1, 0), (0, 1)), (xl, -H / 2), yb, in_open, out_outer)
        add_relief(mb, Hm, em, ((-1, 0), (0, 1)), (xr, -H / 2), yb, in_open, out_outer)
        add_relief(mb, Hm, em, ((0, 1), (1, 0)), (0.0, zb), yb, in_open, out_outer)
        Hr, er = D.small_crest_field()
        add_relief(mb, Hr, er, ((1, 0), (0, 1)), (0.0, zt), yb, in_open, out_outer)
        # hanger ring above the top edge
        ring = [(0.016 * math.cos(a), 0.027, 0.016 * math.sin(a) + 0.030) for a in np.linspace(0, TAU, 28)]
        tube_mb(mb, ring + [ring[0]], 0.0033, sides=8, caps=False)
    ob = mb.build(name, col, [mat], smooth=True, loc=loc, rot=(math.radians(tilt), 0, 0))
    return ob


# ------------------------------------------------------------------------------------------ canvases
def make_canvas_material(name, color_png, bump_png, gloss=0.34, bump=0.35, coat=0.35):
    full = "XIII/fireplace_" + name
    m = bpy.data.materials.get(full)
    if m is not None:
        return m
    m = bpy.data.materials.new(full)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    b = nt.nodes.new("ShaderNodeBsdfPrincipled")
    uv = nt.nodes.new("ShaderNodeUVMap")
    uv.uv_map = "UVMap"
    ti = nt.nodes.new("ShaderNodeTexImage")
    ti.image = bpy.data.images.load(_img(color_png), check_existing=True)
    ti.image.colorspace_settings.name = "sRGB"
    ti.interpolation = "Cubic"
    nt.links.new(uv.outputs["UV"], ti.inputs["Vector"])
    nt.links.new(ti.outputs["Color"], b.inputs["Base Color"])
    tb = nt.nodes.new("ShaderNodeTexImage")
    tb.image = bpy.data.images.load(_img(bump_png), check_existing=True)
    tb.image.colorspace_settings.name = "Non-Color"
    nt.links.new(uv.outputs["UV"], tb.inputs["Vector"])
    bn = nt.nodes.new("ShaderNodeBump")
    bn.inputs["Strength"].default_value = bump
    bn.inputs["Distance"].default_value = 0.0015
    nt.links.new(tb.outputs["Color"], bn.inputs["Height"])
    nt.links.new(bn.outputs["Normal"], b.inputs["Normal"])
    b.inputs["Roughness"].default_value = gloss
    for k, v in (("Coat Weight", coat), ("Coat Roughness", 0.10), ("Specular IOR Level", 0.45)):
        if k in b.inputs:
            b.inputs[k].default_value = v
    nt.links.new(b.outputs["BSDF"], out.inputs["Surface"])
    m.diffuse_color = (0.1, 0.1, 0.1, 1.0)
    return m


def build_canvas(col, name, w, h, y, mat, loc, tilt, z_top=0.0):
    """A slightly oversized quad (hidden by the frame lip) with UVs 0..1, in frame-local coordinates."""
    me = bpy.data.meshes.new(name)
    verts = [(-w / 2, y, z_top - h), (w / 2, y, z_top - h), (w / 2, y, z_top), (-w / 2, y, z_top)]
    me.from_pydata(verts, [], [(0, 3, 2, 1)])          # winding chosen so the normal faces +y (into the room)
    me.update()
    uvl = me.uv_layers.new(name="UVMap")
    uvs = {0: (0, 0), 1: (1, 0), 2: (1, 1), 3: (0, 1)}
    for li, lp in enumerate(me.loops):
        uvl.data[li].uv = uvs[lp.vertex_index]
    me.materials.append(mat)
    for p in me.polygons:
        p.use_smooth = True
    ob = bpy.data.objects.new(name, me)
    col.objects.link(ob)
    ob.location = loc
    ob.rotation_euler = (math.radians(tilt), 0, 0)
    return ob


# ------------------------------------------------------------------------------------------ the three pictures
def build_pictures(col, gilt, seed=9):
    out = []
    # --- castle painting
    P = S.PAINTING_CASTLE
    W, H = P["w"], P["h"]
    B = 0.115
    top = P["cz"] + H / 2
    loc = (P["cx"], S.Y_F + 0.018, top)
    tilt = 2.2
    out.append(build_frame(col, "fireplace/painting_castle_frame", W, H, B, CASTLE_PROFILE, gilt, loc, tilt, "castle", seed))
    mat = make_canvas_material("castle_painting", "painting_castle_color.png", "painting_castle_bump.png")
    out.append(build_canvas(col, "fireplace/painting_castle_canvas", W - 2 * B + 0.02, H - 2 * B + 0.02, 0.029, mat, loc, tilt, z_top=-B + 0.01))
    # --- two small prints
    SM = S.PAINTING_SMALL
    specs = [("print_a", "print_ruins_a_color.png", "print_ruins_a_bump.png", 0.8), ("print_b", "print_ruins_b_color.png", "print_ruins_b_bump.png", -0.6)]
    for (nm, cpng, bpng, rot), d in zip(specs, SM):
        Bs = 0.035
        top = d["cz"] + d["h"] / 2
        loc = (d["cx"], S.Y_F + 0.012, top)
        ob = build_frame(col, "fireplace/%s_frame" % nm, d["w"], d["h"], Bs, SMALL_PROFILE, gilt, loc, 1.4, "small", seed + 3)
        ob.rotation_euler[1] = math.radians(rot * 0.6)
        out.append(ob)
        m = make_canvas_material(nm, cpng, bpng, gloss=0.55, bump=0.10, coat=0.0)
        cv = build_canvas(col, "fireplace/%s_canvas" % nm, d["w"] - 2 * Bs + 0.012, d["h"] - 2 * Bs + 0.012, 0.014, m, loc, 1.4, z_top=-Bs + 0.006)
        cv.rotation_euler[1] = math.radians(rot * 0.6)
        out.append(cv)
    return out
