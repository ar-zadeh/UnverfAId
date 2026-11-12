"""mod_fireplace_dress.py - mantel dressing: two five-light brass candelabras, hourglass, leather books, brass lidded box, marble bust.
Local frame = surround frame (origin cx, Y_F, 0); the shelf top is z = SU.Z_TOP."""
import math
import numpy as np
import bpy, bmesh
import rb_common as rb
import rb_materials as RM
from mod_fireplace_lib import *
import mod_fireplace_surround as SU

LOC = SU.LOC
ZT = SU.Z_TOP
YM = 0.155            # depth (from the wall) of the things standing on the mantel


def flat_mat(name, rgb, rough, metallic=0.0, **kw):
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
    b.inputs["Base Color"].default_value = (*rgb, 1.0)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metallic
    for k, v in kw.items():
        if k in b.inputs:
            b.inputs[k].default_value = v
    nt.links.new(b.outputs["BSDF"], out.inputs["Surface"])
    m.diffuse_color = (*rgb, 1.0)
    return m


# ------------------------------------------------------------------------------------------ candelabra
CAND_FOOT = [(0.0, 0.0), (0.074, 0.0), (0.0735, 0.004), (0.068, 0.010), (0.056, 0.019), (0.040, 0.028), (0.028, 0.034),
             (0.020, 0.037), (0.0155, 0.045), (0.0115, 0.056), (0.0100, 0.070), (0.0120, 0.082), (0.0200, 0.100), (0.0250, 0.118),
             (0.0230, 0.130), (0.0140, 0.143), (0.0090, 0.152), (0.0078, 0.170), (0.0075, 0.200), (0.0090, 0.222), (0.0170, 0.232),
             (0.0175, 0.238), (0.0140, 0.244), (0.0090, 0.250), (0.0075, 0.262), (0.0078, 0.284), (0.0125, 0.292), (0.0140, 0.300),
             (0.0100, 0.307), (0.0078, 0.318), (0.0075, 0.340), (0.0085, 0.352), (0.0, 0.352)]


def build_candelabra(col, name, x, lengths, seed, mat_brass, mat_wax, mat_wick, yaw=0.0, lean=None):
    R = rb.rng(seed)
    mb = MB()          # brass
    mw = MB()          # wax
    mk = MB()          # wicks
    cx, cy, cz = x, YM + R.uniform(-0.01, 0.01), ZT
    lathe_mb(mb, CAND_FOOT, segs=48, c=(cx, cy, cz))
    # arms in the x-z plane (parallel to the wall).  (dx, z of the cup floor) for outer and inner arms
    cups = []
    for sgn in (-1, 1):
        for (dx, zc, bend, hub) in ((0.113, 0.327, 0.060, 0.300), (0.054, 0.340, 0.030, 0.318)):
            p0 = np.array([cx, cy, cz + hub])
            p3 = np.array([cx + sgn * dx, cy, cz + zc - 0.012])
            drop = bend
            p1 = p0 + np.array([sgn * dx * 0.30, 0, -drop * 1.2])
            p2 = p3 + np.array([-sgn * dx * 0.10, 0, -drop * 1.05])
            pts = bez(p0, p1, p2, p3, 26)
            tube_mb(mb, pts, 0.0062, sides=10)
            cups.append((cx + sgn * dx, cy, cz + zc))
        # decorative scroll under the hub
        c0 = np.array([cx, cy, cz + 0.287])
        pts = [c0 + np.array([sgn * (0.012 + 0.022 * math.sin(a)) * (1 - a / 7.5), 0, -0.020 * (1 - math.cos(a)) * (1 - a / 9)]) for a in np.linspace(0, 6.2, 18)]
        tube_mb(mb, pts, 0.0042, sides=6)
    cups.append((cx, cy, cz + 0.352))
    # cups + candles
    order = sorted(cups, key=lambda p: p[0])                 # left .. right = -x .. +x
    for i, (px, py, pz) in enumerate(order):
        # drip pan + socket
        lathe_mb(mb, [(0.0, -0.012), (0.0105, -0.012), (0.0105, -0.004), (0.0165, -0.002), (0.0200, 0.0), (0.0205, 0.0035),
                      (0.0170, 0.0045), (0.0135, 0.0030), (0.0125, 0.012), (0.0135, 0.016), (0.0105, 0.017), (0.0, 0.017)],
                 segs=28, c=(px, py, pz))
        L = lengths[i]
        tilt = R.uniform(-0.03, 0.03) if lean is None else lean[i]
        r = 0.0112
        top = L
        # candle with a slightly slanted, melted top
        prof = [(0.0, 0.010), (r, 0.010), (r, top - 0.004), (r * 0.93, top - 0.0015), (r * 0.80, top + 0.0015), (0.0, top + 0.0030)]
        lathe_mb(mw, prof, segs=22, c=(px, py, pz), scale_xy=(1.0, 1.0))
        # wick
        tube_mb(mk, [(px, py, pz + top + 0.0025), (px + 0.0008, py, pz + top + 0.011)], 0.0009, sides=5)
        # wax drips
        for k in range(R.randint(1, 4)):
            a = R.uniform(0, TAU)
            dz = R.uniform(0.02, min(0.07, L - 0.02))
            blob_mb(mw, (px + math.cos(a) * r, py + math.sin(a) * r, pz + top - dz), (0.0035, 0.0035, dz * 0.5), seed=seed * 10 + k + i, nu=8, nv=6, rough=0.2)
    ob = mb.build("fireplace/%s_brass" % name, col, [mat_brass], smooth=True, sharp_angle=40, loc=LOC)
    ow = mw.build("fireplace/%s_candles" % name, col, [mat_wax], smooth=True, sharp_angle=60, loc=LOC)
    ok = mk.build("fireplace/%s_wicks" % name, col, [mat_wick], smooth=True, loc=LOC)
    return ob, ow, ok


# ------------------------------------------------------------------------------------------ hourglass
def build_hourglass(col, x, mat_brass, mat_glass, mat_sand):
    cx, cy, cz = x, YM + 0.01, ZT
    mb = MB()
    H = 0.288
    rp = 0.054
    # base plate and top plate (turned discs)
    lathe_mb(mb, [(0, 0), (rp + 0.004, 0), (rp + 0.005, 0.003), (rp, 0.006), (rp - 0.004, 0.009), (rp - 0.008, 0.013), (0.040, 0.014), (0, 0.014)],
             segs=48, c=(cx, cy, cz))
    lathe_mb(mb, [(0, H - 0.014), (0.040, H - 0.014), (rp - 0.008, H - 0.013), (rp - 0.004, H - 0.009), (rp, H - 0.006), (rp + 0.005, H - 0.003),
                  (rp + 0.004, H), (0, H)], segs=48, c=(cx, cy, cz))
    # posts (turned) and knob finial
    for a in (0.5, 1.5, 2.5, 3.5):
        ang = a * math.pi / 2 + math.pi / 4
        px, py = cx + 0.040 * math.cos(ang), cy + 0.040 * math.sin(ang)
        lathe_mb(mb, [(0, 0.014), (0.0055, 0.014), (0.0055, 0.060), (0.0075, 0.066), (0.0075, 0.072), (0.0055, 0.078), (0.0055, 0.130),
                      (0.0085, 0.139), (0.0085, 0.149), (0.0055, 0.158), (0.0055, 0.210), (0.0075, 0.216), (0.0075, 0.222),
                      (0.0055, 0.228), (0.0055, H - 0.014), (0, H - 0.014)], segs=14, c=(px, py, cz))
    lathe_mb(mb, [(0, H), (0.016, H), (0.018, H + 0.004), (0.014, H + 0.008), (0.006, H + 0.010), (0.0055, H + 0.016), (0.011, H + 0.022),
                  (0.011, H + 0.028), (0.006, H + 0.034), (0, H + 0.035)], segs=24, c=(cx, cy, cz))
    brass = mb.build("fireplace/hourglass_brass", col, [mat_brass], smooth=True, sharp_angle=40, loc=LOC)
    # glass: two hollow bulbs, 1.6 mm wall, profile = outer (bottom -> top) then inner (top -> bottom), closed
    mg = MB()
    zb0, zb1, zc = 0.014, H - 0.014, H / 2

    def bulb(zb, zn, r_neck=0.0045, r_max=0.0335, n=22):
        pts = []
        for k in range(6):
            a_ = k / 5 * math.pi / 2
            pts.append((0.020 + (r_max - 0.020) * math.sin(a_), zb + 0.0045 * (1 - math.cos(a_))))
        for i in range(1, n + 1):
            t = i / n
            pts.append((r_neck + (r_max - r_neck) * (1 - t ** 1.7), zb + 0.0075 + (zn - zb - 0.0075) * t))
        return pts

    low = bulb(zb0, zc)
    up = [(r, 2 * zc - z) for r, z in reversed(low)]
    outer_prof = low + up[1:]
    wall = 0.0016
    inner_prof = [(max(r - wall, 0.0009), z + (wall if z < zc else -wall)) for r, z in reversed(outer_prof)]
    glass_prof = outer_prof + inner_prof + [outer_prof[0]]
    lathe_mb(mg, glass_prof, segs=40, c=(cx, cy, cz))
    glass = mg.build("fireplace/hourglass_glass", col, [mat_glass], smooth=True, loc=LOC)
    # sand
    ms = MB()
    # lower pile (cone with rounded top) and a thin residue in the upper bulb
    pile = [(0.0, zb0 + 0.003), (0.0295, zb0 + 0.007), (0.0300, zb0 + 0.014), (0.0275, zb0 + 0.022), (0.020, zb0 + 0.034), (0.010, zb0 + 0.044),
            (0.004, zb0 + 0.049), (0.0, zb0 + 0.050)]
    lathe_mb(ms, pile, segs=32, c=(cx, cy, cz))
    top_sand = [(0.0, zc + 0.020), (0.0125, zc + 0.026), (0.0185, zc + 0.034), (0.019, zc + 0.058), (0.0, zc + 0.058)]
    lathe_mb(ms, [(0.0, zc + 0.052), (0.0105, zc + 0.054), (0.020, zc + 0.062), (0.0225, zc + 0.070), (0.0, zc + 0.071)], segs=28, c=(cx, cy, cz))
    lathe_mb(ms, [(0.0, zc + 0.002), (0.0035, zc + 0.003), (0.0035, zc - 0.010), (0.0, zc - 0.010)], segs=10, c=(cx, cy, cz))
    sand = ms.build("fireplace/hourglass_sand", col, [mat_sand], smooth=True, loc=LOC)
    return brass, glass, sand


# ------------------------------------------------------------------------------------------ small brass lidded box
def build_brass_box(col, x, mat_brass, mat_black):
    cx, cy, cz = x, YM + 0.02, ZT
    mb = MB()
    lathe_mb(mb, [(0.0, 0.0), (0.040, 0.0), (0.041, 0.003), (0.038, 0.009), (0.040, 0.012), (0.041, 0.016), (0.038, 0.019),
                  (0.031, 0.024), (0.022, 0.029), (0.0, 0.031)], segs=36, c=(cx, cy, cz))
    ob = mb.build("fireplace/mantel_box_brass", col, [mat_brass], smooth=True, sharp_angle=40, loc=LOC)
    mk = MB()
    lathe_mb(mk, [(0.0, 0.029), (0.012, 0.029), (0.0115, 0.036), (0.008, 0.042), (0.0, 0.044)], segs=24, c=(cx, cy, cz))
    ok = mk.build("fireplace/mantel_box_cap", col, [mat_black], smooth=True, loc=LOC)
    return ob, ok


# ------------------------------------------------------------------------------------------ books
def build_books(col, x0, mats, mat_pages, mat_gilt, seed=5):
    """A row of leather books standing on the shelf, spines facing the room, the last one leaning."""
    R = rb.rng(seed)
    specs = [  # thickness, height, depth, cover mat idx, lean (rad), band colour
        (0.052, 0.262, 0.178, 0, 0.0),
        (0.044, 0.248, 0.170, 1, 0.0),
        (0.034, 0.236, 0.165, 2, 0.0),
        (0.027, 0.228, 0.160, 3, 0.20),
    ]
    mbs = {i: MB() for i in range(len(mats))}
    mpages = MB()
    mgilt = MB()
    x = x0
    for k, (t, h, d, mi, lean) in enumerate(specs):
        mb = mbs[mi]
        y_spine = YM + 0.055 + R.uniform(-0.008, 0.008)
        ycen = y_spine - d / 2
        x_c = x + t / 2
        tilt = lean
        # local box builder with a rotation about the y axis (lean) around the bottom front corner
        def put(sx, sy, sz, cx_, cy_, cz_, mbx=mb, faces=("back", "left", "right", "top", "bottom", "front")):
            m0 = mbx.n
            mbx.box(-sx / 2, sx / 2, -sy / 2, sy / 2, -sz / 2, sz / 2, faces=list(faces))
            Vv = mbx.verts[-1]
            Vv[:, 0] += cx_
            Vv[:, 1] += cy_
            Vv[:, 2] += cz_
            return Vv
        arrs = []
        boardt = 0.0035
        # boards (front/back covers), spine, page block
        arrs.append(put(boardt, d, h, x_c - t / 2 + boardt / 2, ycen, ZT + h / 2))
        arrs.append(put(boardt, d, h, x_c + t / 2 - boardt / 2, ycen, ZT + h / 2))
        sp = put(t, 0.007, h, x_c, y_spine - 0.0035, ZT + h / 2)
        arrs.append(sp)
        pg = put(t - 2 * boardt - 0.001, d - 0.012, h - 0.010, x_c, ycen - 0.003, ZT + h / 2, mbx=mpages)
        # raised bands + gilt lines on the spine
        nb = 5
        for b in range(nb):
            zb = ZT + 0.020 + (h - 0.040) * b / (nb - 1)
            arrs.append(put(t + 0.0016, 0.0058, 0.0075, x_c, y_spine + 0.0005, zb))
            put(t * 0.82, 0.0010, 0.0016, x_c, y_spine + 0.0035, zb + 0.0075, mbx=mgilt)
            put(t * 0.82, 0.0010, 0.0016, x_c, y_spine + 0.0035, zb - 0.0075, mbx=mgilt)
        # gilt title label
        zl = ZT + h * 0.56
        put(t * 0.80, 0.0012, 0.030, x_c, y_spine + 0.0035, zl, mbx=mgilt)
        # lean: rotate everything of this book about the bottom-front-right corner
        if abs(tilt) > 1e-6:
            piv = np.array([x_c + t / 2, y_spine, ZT])
            ca, sa = math.cos(tilt), math.sin(tilt)
            for Vv in arrs + [pg]:
                rel = Vv - piv
                Vv[:, 0] = piv[0] + ca * rel[:, 0] + sa * rel[:, 2]
                Vv[:, 2] = piv[2] - sa * rel[:, 0] + ca * rel[:, 2]
        x += t + 0.0035
    objs = []
    for i, mb in mbs.items():
        o = mb.build("fireplace/books_cover_%d" % i, col, [mats[i]], smooth=False, loc=LOC)
        rb.add_bevel(o, 0.0014, 1)
        objs.append(o)
    objs.append(mpages.build("fireplace/books_pages", col, [mat_pages], smooth=False, loc=LOC))
    og = mgilt.build("fireplace/books_gilt", col, [mat_gilt], smooth=False, loc=LOC)
    objs.append(og)
    return objs


# ------------------------------------------------------------------------------------------ bust (Poly Haven marble_bust_01, modified)
def build_bust(col, x, mat_marble, mat_plinth, yaw_deg=-108.0, scale=0.78, cut_z=0.047):
    """Imports marble_bust_01, removes its round foot, turns it to profile and stands it on a stepped square plinth."""
    path = rb.ensure_polyhaven_model("marble_bust_01")
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    src = [o for o in new if o.type == "MESH"][0]
    me_src = src.data
    bm = bmesh.new()
    bm.from_mesh(me_src)
    mw = src.matrix_world.copy()
    bmesh.ops.transform(bm, matrix=mw, verts=bm.verts)
    # cut the round foot: delete faces having a vertex below cut_z
    kill = [f for f in bm.faces if any(v.co.z < cut_z for v in f.verts)]
    bmesh.ops.delete(bm, geom=kill, context="FACES")
    loose = [v for v in bm.verts if not v.link_faces]
    bmesh.ops.delete(bm, geom=loose, context="VERTS")
    # transform: rotate to profile, scale, put the cut plane on the plinth top
    plinth_h = 0.082
    a = math.radians(yaw_deg)
    M = (Matrix_T((x, YM, ZT + plinth_h - 0.004)) @ Matrix_R(a) @ Matrix_S(scale) @ Matrix_T((0, 0, -cut_z)))
    bmesh.ops.transform(bm, matrix=M, verts=bm.verts)
    me = bpy.data.meshes.new("fireplace/bust")
    bm.to_mesh(me)
    bm.free()
    for p in me.polygons:
        p.use_smooth = True
    me.materials.append(mat_marble)
    ob = bpy.data.objects.new("fireplace/mantel_bust", me)
    col.objects.link(ob)
    ob.location = LOC
    # remove the imported objects/materials/images
    for o in new:
        d = o.data
        bpy.data.objects.remove(o, do_unlink=True)
        if d is not None and getattr(d, "users", 1) == 0:
            if d.name in bpy.data.meshes:
                bpy.data.meshes.remove(d)
    for m in list(bpy.data.materials):
        if m.name.startswith("marble_bust"):
            bpy.data.materials.remove(m)
    for im in list(bpy.data.images):
        if im.name.startswith("marble_bust") and im.users == 0:
            bpy.data.images.remove(im)
    # plinth: stepped limestone
    mp = MB()
    px, py = x, YM
    steps = [(0.215, 0.165, 0.0, 0.020, 0.004), (0.188, 0.140, 0.020, 0.036, 0.003), (0.170, 0.122, 0.036, 0.066, 0.002),
             (0.196, 0.148, 0.066, 0.082, 0.004)]
    for sx, sy, z0, z1, bev in steps:
        mp.box(px - sx / 2, px + sx / 2, py - sy / 2, py + sy / 2, ZT + z0, ZT + z1, faces=["back", "left", "right", "top", "front", "bottom"])
    pl = mp.build("fireplace/mantel_bust_plinth", col, [mat_plinth], smooth=False, loc=LOC)
    rb.add_bevel(pl, 0.0025, 2)
    return ob, pl


# tiny matrix helpers (mathutils)
from mathutils import Matrix


def Matrix_T(v):
    return Matrix.Translation(v)


def Matrix_R(a):
    return Matrix.Rotation(a, 4, "Z")


def Matrix_S(s):
    return Matrix.Scale(s, 4)
