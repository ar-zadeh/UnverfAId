"""mod_rwall_frames.py - the two gilded pictures of the R wall: the tower painting (PICTURE_R) and the woman's portrait.

Plate frame: x = picture right (as seen by a viewer), y = up, z = out of the wall towards the viewer.
World placement for the R wall: plate x -> world -Y, plate y -> world +Z, plate z -> world -X.
"""
import bpy, bmesh, math, os, random
from mathutils import Vector as V, Matrix
import rb_common as rb
import rb_materials as RM
import rb_spec as S
from mod_rwall_geo import MB, TAU, catmull, frames_along

PI = math.pi
HERE = os.path.dirname(os.path.abspath(__file__))
ASSET = os.path.join(HERE, "assets", "rwall")

# plate -> world rotation for the R wall (viewer faces +X)
R_WALL_ROT = Matrix(((0, 0, -1), (-1, 0, 0), (0, 1, 0)))


def painting_material(name, image_path, rough=0.40, craquelure=0.35):
    """Oil-painting material: image on UVs + varnish coat + faint craquelure bump."""
    full = "XIII/rwall_paint_" + name
    m = bpy.data.materials.get(full)
    if m is not None:
        return m
    m = bpy.data.materials.new(full)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bs = nt.nodes.new("ShaderNodeBsdfPrincipled")
    uv = nt.nodes.new("ShaderNodeUVMap")
    uv.uv_map = "UVMap"
    tex = nt.nodes.new("ShaderNodeTexImage")
    if os.path.exists(image_path):
        tex.image = bpy.data.images.load(image_path, check_existing=True)
        tex.image.colorspace_settings.name = "sRGB"
    tex.interpolation = "Cubic"
    nt.links.new(uv.outputs["UV"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], bs.inputs["Base Color"])
    bs.inputs["Roughness"].default_value = rough
    bs.inputs["Coat Weight"].default_value = 0.22
    bs.inputs["Coat Roughness"].default_value = 0.20
    # craquelure: voronoi edge distance as a tiny bump
    tc = nt.nodes.new("ShaderNodeTexCoord")
    mp = nt.nodes.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (260.0, 260.0, 260.0)
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
    vo = nt.nodes.new("ShaderNodeTexVoronoi")
    vo.feature = "DISTANCE_TO_EDGE"
    vo.inputs["Scale"].default_value = 1.0
    nt.links.new(mp.outputs["Vector"], vo.inputs["Vector"])
    ramp = nt.nodes.new("ShaderNodeMapRange")
    ramp.inputs["From Min"].default_value = 0.0
    ramp.inputs["From Max"].default_value = 0.035
    ramp.inputs["To Min"].default_value = 0.0
    ramp.inputs["To Max"].default_value = 1.0
    nt.links.new(vo.outputs["Distance"], ramp.inputs["Value"])
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = craquelure * 0.35
    bump.inputs["Distance"].default_value = 0.0006
    nt.links.new(ramp.outputs["Result"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bs.inputs["Normal"])
    nt.links.new(bs.outputs["BSDF"], out.inputs["Surface"])
    return m


def _rect_ring(hw, hh, v, n_side=1):
    pts = []
    # counter-clockwise rectangle in plate xy at height v
    corners = [(-hw, -hh), (hw, -hh), (hw, hh), (-hw, hh)]
    for i in range(4):
        a = corners[i]
        b = corners[(i + 1) % 4]
        for k in range(n_side):
            t = k / n_side
            pts.append(V((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, v)))
    return pts


def frame_body(mb, sw, sh, profile, mi=0, n_side=1):
    """Loft nested rectangles. (sw, sh) = sight-opening size; profile = [(u, v)] from the sight edge outward."""
    rings = [_rect_ring(sw / 2 + u, sh / 2 + u, v, n_side) for (u, v) in profile]
    # outward-facing normal: rings go outward in u, CCW => quads (a[i],a[j],b[j],b[i]) face +z when v rises? use recalc afterwards
    return mb.loft(rings, True, mi, False, flip=True)


def scroll_path(c, R, turns, a0, hand, z0, lift, n=40, shrink=0.20):
    pts = []
    for k in range(n + 1):
        t = k / n
        a = a0 + hand * TAU * turns * t
        r = R * (1.0 - (1.0 - shrink) * t ** 1.15)
        z = z0 + lift * math.sin(PI * min(t * 1.2, 1.0)) * (1 - 0.3 * t)
        pts.append(V((c[0] + r * math.cos(a), c[1] + r * math.sin(a), z)))
    return pts


def ornament_cluster(mb, c, out_dir, size, z0, rr, mi=0, kind="corner"):
    """A rococo-style cluster of C-scrolls, S-scrolls, a shell fan and pearls centred at c (plate xy)."""
    ox, oy = out_dir
    base_a = math.atan2(oy, ox)
    n_sc = 3 if kind == "corner" else 2
    for k in range(n_sc):
        ang = base_a + rr.uniform(-0.9, 0.9) + (k - (n_sc - 1) / 2) * 0.9
        R = size * rr.uniform(0.42, 0.62)
        off = V((math.cos(ang), math.sin(ang), 0)) * size * rr.uniform(0.15, 0.40)
        hand = rr.choice((-1, 1))
        path = scroll_path((c[0] + off.x, c[1] + off.y), R, rr.uniform(1.05, 1.5), ang + rr.uniform(0, 3), hand, z0, size * 0.28)
        mb.tube(path, lambda t, s=size: s * (0.105 - 0.075 * t), 7, mi, True, "round", "round", up_hint=V((0, 0, 1)), ellipse=(0.75, 1.15))
    # acanthus-ish leaves: flattened tubes along short S curves
    for k in range(2 + (kind == "corner")):
        ang = base_a + (k - 1) * 1.1 + rr.uniform(-0.3, 0.3)
        d = V((math.cos(ang), math.sin(ang), 0))
        n_ = V((-d.y, d.x, 0))
        p = [V((c[0], c[1], z0 + 0.003)) + d * size * (0.05 + 0.5 * t) + n_ * size * 0.22 * math.sin(t * PI * 1.4 + k) + V((0, 0, size * 0.20 * math.sin(PI * t * 0.8)))
             for t in [i / 8 for i in range(9)]]
        mb.tube(p, lambda t, s=size: s * (0.17 * (1 - t) ** 0.7 + 0.015), 6, mi, True, "round", "round", up_hint=V((0, 0, 1)), ellipse=(0.35, 1.0))
    # shell/boss
    mb.sphere(V((c[0], c[1], z0 + size * 0.10)), size * 0.17, 14, 8, mi, True, scale=(1, 1, 0.55))
    # pearls
    for k in range(5):
        ang = base_a + rr.uniform(-1.4, 1.4)
        mb.sphere(V((c[0] + math.cos(ang) * size * 0.62, c[1] + math.sin(ang) * size * 0.62, z0 + size * 0.03)), size * rr.uniform(0.035, 0.055), 8, 5, mi, True)


def ph_frame_mesh(col, aid, w, h):
    """Import a Poly Haven frame, return (mesh data in plate coords with its back at z=0 and centre at 0, canvas (w,h), depth)."""
    root = rb.gltf(aid, col, "tmp/" + aid, (0, 0, 0), (0, 0, 0), 1.0)
    frame = None
    canvas = None
    for o in list(root.children_recursive):
        if o.type == "MESH":
            if o.name.endswith("_canvas") or o.name.endswith("_canvas.001"):
                canvas = o
            elif frame is None or len(o.data.polygons) > len(frame.data.polygons):
                frame = o
    bpy.context.view_layer.update()
    me = frame.data.copy()
    me.transform(frame.matrix_world)                       # glTF root is identity, bake object transform
    cdims = (canvas.dimensions.x, canvas.dimensions.z) if canvas is not None else (0.4, 0.5)
    # ph -> plate: x'=x, y'=z, z'=-y
    T = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))
    me.transform(T)
    xs = [v.co.x for v in me.vertices]; ys = [v.co.y for v in me.vertices]; zs = [v.co.z for v in me.vertices]
    cx, cy, zmin = 0.5 * (min(xs) + max(xs)), 0.5 * (min(ys) + max(ys)), min(zs)
    fw, fh = max(xs) - min(xs), max(ys) - min(ys)
    sx, sy = w / fw, h / fh
    me.transform(Matrix.Translation(V((-cx, -cy, -zmin))))
    me.transform(Matrix.Diagonal(V((sx, sy, 0.5 * (sx + sy), 1.0))))
    depth = (max(zs) - min(zs)) * 0.5 * (sx + sy)
    # remove the imported hierarchy
    for o in [root] + list(root.children_recursive):
        d = o.data
        bpy.data.objects.remove(o, do_unlink=True)
    me.name = "rwall_" + aid
    return me, (cdims[0] * sx, cdims[1] * sy), depth


def build_frame_picture(col, name, wall_pos, w, h, style, image_name, seed, tilt_deg=2.0):
    """Create one picture: returns (root, objects).  wall_pos = world point at the picture centre on the wall plane."""
    rr = random.Random(seed)
    gilt = RM.get("gilt_trim")
    gold = RM.get("gold_leaf")
    dark = RM.get("wood_ebony_black")
    brass = RM.get("brass_aged")
    paper = RM.get("paper_aged")
    root = rb.empty("rwall/" + name, col, wall_pos, R_WALL_ROT.to_euler("XYZ"), 1.0, "PLAIN_AXES", 0.1)
    # tilt the picture a little (top touches the wall, bottom out): pivot at the top edge
    pivot = rb.empty("rwall/" + name + "_pivot", col, (0, h / 2, 0.0), (-math.radians(tilt_deg), 0, 0), 1.0, "PLAIN_AXES", 0.05)
    pivot.parent = root
    pl = (0.0, -h / 2, 0.0)
    objs = []
    if style == "tower":
        fw = 0.055
        prof = [(0.000, 0.018), (0.004, 0.024), (0.009, 0.026), (0.013, 0.021), (0.017, 0.020), (0.020, 0.024)]
        for i in range(1, 11):
            a = PI * i / 10
            prof.append((0.020 + 0.034 * (i / 10), 0.024 + 0.0185 * math.sin(a)))
        prof += [(0.056, 0.016), (0.056, 0.0)]
        sw, sh = w - 2 * fw, h - 2 * fw
        mb = MB("rwall/" + name + "_frame", [gilt, dark])
        frame_body(mb, sw, sh, prof, 0)
        # bamboo-like nodes: small rings across the outer rounded band every ~0.11 m
        for side in range(4):
            horiz = side in (0, 2)
            L = (sw if horiz else sh) + 0.04
            n_nodes = max(2, int(L / 0.115))
            for k in range(n_nodes):
                t = (k + 0.5) / n_nodes - 0.5
                u = 0.037
                if side == 0:   # bottom
                    pos = V((t * L, -(sh / 2 + u), 0.0))
                    size = (0.006, 0.040, 0.050)
                elif side == 2:  # top
                    pos = V((t * L, sh / 2 + u, 0.0))
                    size = (0.006, 0.040, 0.050)
                elif side == 1:  # right
                    pos = V((sw / 2 + u, t * L, 0.0))
                    size = (0.040, 0.006, 0.050)
                else:
                    pos = V((-(sw / 2 + u), t * L, 0.0))
                    size = (0.040, 0.006, 0.050)
                if abs(pos.x) > w / 2 - 0.02 or abs(pos.y) > h / 2 - 0.02:
                    continue
                mb.box(pos + V((0, 0, 0.022)), (size[0], size[1], 0.007), None, 0)
        cvs_w, cvs_h = sw + 0.012, sh + 0.012
        zc = 0.012
        fb = mb.build(col, "rwall/" + name + "_frame", loc=pl, bevel=0.0007, bevel_seg=1, shade=35, parent=pivot)
    elif style == "ph":
        me, (cw_, ch_), depth = ph_frame_mesh(col, "fancy_picture_frame_02", w, h)
        for m_ in (gilt,):
            me.materials.clear()
            me.materials.append(m_)
        fb = bpy.data.objects.new("rwall/" + name + "_frame", me)
        col.objects.link(fb)
        fb.location = pl
        fb.parent = pivot
        rb.shade_by_angle(fb, 60)
        cvs_w, cvs_h = cw_ + 0.008, ch_ + 0.008
        zc = 0.026 * (depth / 0.089)
    else:
        fw = 0.100
        prof = [(0.000, 0.026), (0.003, 0.033), (0.007, 0.036), (0.011, 0.030), (0.016, 0.027), (0.021, 0.034), (0.026, 0.041), (0.030, 0.043)]
        # wide frieze with a gentle wave
        for i in range(1, 9):
            u = 0.030 + 0.034 * i / 8
            prof.append((u, 0.043 - 0.003 * math.sin(PI * i / 8)))
        prof += [(0.067, 0.047), (0.074, 0.055), (0.080, 0.060), (0.086, 0.057), (0.092, 0.050), (0.097, 0.040), (0.100, 0.026), (0.100, 0.0)]
        sw, sh = w - 2 * fw, h - 2 * fw
        mb = MB("rwall/" + name + "_frame", [gilt, gold, dark])
        frame_body(mb, sw, sh, prof, 0)
        # inner liner / slip
        # ornaments: corners + side centres
        orn = MB("rwall/" + name + "_ornament", [gilt, gold])
        zc_ = 0.043
        corner_c = [(w / 2 - fw * 0.5, h / 2 - fw * 0.5, (1, 1)), (-w / 2 + fw * 0.5, h / 2 - fw * 0.5, (-1, 1)),
                    (w / 2 - fw * 0.5, -h / 2 + fw * 0.5, (1, -1)), (-w / 2 + fw * 0.5, -h / 2 + fw * 0.5, (-1, -1))]
        for cx, cy, d in corner_c:
            ornament_cluster(orn, (cx, cy), d, 0.092, zc_, rr, rr.choice((0, 1)), "corner")
        mids = [(0.0, h / 2 - fw * 0.5, (0, 1)), (0.0, -h / 2 + fw * 0.5, (0, -1)), (-w / 2 + fw * 0.5, 0.05, (-1, 0)), (w / 2 - fw * 0.5, -0.04, (1, 0)),
                (-w / 2 + fw * 0.5, -0.26, (-1, 0)), (w / 2 - fw * 0.5, 0.28, (1, 0))]
        for cx, cy, d in mids:
            ornament_cluster(orn, (cx, cy), d, 0.066, zc_ + 0.002, rr, rr.choice((0, 1)), "mid")
        # bead-and-reel inner moulding row
        bead_r = 0.0045
        for side in range(4):
            horiz = side in (0, 2)
            L = (sw if horiz else sh)
            nb = int(L / 0.014)
            for k in range(nb):
                t = (k + 0.5) / nb - 0.5
                u = 0.0215
                if side == 0:
                    pos = V((t * L, -(sh / 2 + u), 0.031))
                elif side == 2:
                    pos = V((t * L, (sh / 2 + u), 0.031))
                elif side == 1:
                    pos = V(((sw / 2 + u), t * L, 0.031))
                else:
                    pos = V((-(sw / 2 + u), t * L, 0.031))
                orn.sphere(pos, bead_r, 8, 5, 1, True)
        fb = mb.build(col, "rwall/" + name + "_frame", loc=pl, bevel=0.0008, bevel_seg=1, shade=35, parent=pivot)
        ob2 = orn.build(col, "rwall/" + name + "_ornament", loc=pl, bevel=0.0, shade=60, parent=pivot)
        objs.append(ob2)
        cvs_w, cvs_h = sw + 0.012, sh + 0.012
        zc = 0.014
    if style != "ph":
        objs.append(fb)
    else:
        objs.append(fb)
    # ---- canvas (UV mapped plane with a little thickness) + back board
    mat_p = painting_material(image_name, os.path.join(ASSET, "painting_%s.jpg" % image_name))
    cv = MB("rwall/" + name + "_canvas", [mat_p, dark])
    bm = cv.bm
    uvl = bm.loops.layers.uv.new("UVMap")
    hw_, hh_ = cvs_w / 2, cvs_h / 2
    vs = [bm.verts.new((-hw_, -hh_, zc)), bm.verts.new((hw_, -hh_, zc)), bm.verts.new((hw_, hh_, zc)), bm.verts.new((-hw_, hh_, zc))]
    f = bm.faces.new(vs)
    f.material_index = 0
    # UV: inset the image a little so the frame overlap hides nothing important
    uvs = [(0, 0), (1, 0), (1, 1), (0, 1)]
    for lp, uv in zip(f.loops, uvs):
        lp[uvl].uv = uv
    f.smooth = False
    # back board
    bw_, bh_ = (cvs_w + 0.05, cvs_h + 0.05) if style == "ph" else (w - 0.004, h - 0.004)
    cv.poly([(-bw_ / 2, -bh_ / 2, 0.001), (-bw_ / 2, bh_ / 2, 0.001), (bw_ / 2, bh_ / 2, 0.001), (bw_ / 2, -bh_ / 2, 0.001)], 1)
    cvo = cv.build(col, "rwall/" + name + "_canvas", loc=pl, bevel=0.0, shade=0, parent=pivot)
    objs.append(cvo)
    # ---- hanging hardware: wall hook + cord from two eyelets
    hw = MB("rwall/" + name + "_hook", [brass, RM.get("rope_hemp")])
    hw.lathe([(0.0, -0.002), (0.006, -0.002), (0.006, 0.0), (0.0016, 0.001), (0.0016, 0.012), (0.0, 0.012)], 10, 0, True, xf=Matrix.Translation(V((0, h / 2 + 0.075, 0.0))))
    hw.sphere(V((0, h / 2 + 0.075, 0.010)), 0.0045, 8, 5, 0, True)
    # cord: from the hook down to the frame's top eyelets (behind the frame)
    for sx in (-1, 1):
        p = [V((0, h / 2 + 0.075, 0.009)), V((sx * w * 0.12, h / 2 + 0.01, 0.006)), V((sx * w * 0.3, h / 2 - 0.05, 0.002))]
        hw.tube(catmull(p, 6), 0.0009, 5, 1, True, True)
    hwo = hw.build(col, "rwall/" + name + "_hook", bevel=0.0, shade=40, parent=root)
    objs.append(hwo)
    return root, objs


def build_pictures(col):
    out = []
    P = S.PICTURE_R
    wp = V((S.X_R - 0.001, P["cy"], P["cz"]))
    r1 = build_frame_picture(col, "picture_tower", wp, P["w"], P["h"], "tower", "tower", 101, 2.0)
    W = S.PORTRAIT_WOMAN
    wp2 = V((S.X_R - 0.001, W["cy"], W["cz"]))
    r2 = build_frame_picture(col, "portrait_woman", wp2, W["w"], W["h"], "ph", "woman", 202, 2.5)
    return r1, r2
