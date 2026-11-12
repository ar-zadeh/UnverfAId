"""mod_bookcases_books.py - parametric antique books (shared meshes, many linked-duplicate instances).

Book local frame: x across the thickness (-t/2 .. t/2), y depth with the SPINE at y = 0 and the book extending to -d,
z up from the bottom edge (0 .. h).  Material slots:  0 cover leather/cloth, 1 page block, 2 gilt, 3 label leather.
"""
import math
import bpy, bmesh
from mathutils import Vector, Matrix, Euler
import mod_bookcases_geo as G
from mod_bookcases_geo import MB, V


def _arc(t, sb, n):
    pts = []
    for i in range(n + 1):
        s = 2.0 * i / n - 1.0
        pts.append((s * t / 2, sb * max(1.0 - s * s, 0.0) ** 0.75))
    return pts


def _arc_frames(arcpts, z, i0=0, i1=None, dy=0.0):
    """frames along the spine arc at height z; profile u = outward normal in XY plane, v = z"""
    i1 = len(arcpts) - 1 if i1 is None else i1
    pts = [V((arcpts[i][0], arcpts[i][1] + dy, z)) for i in range(i0, i1 + 1)]
    seg_n, seg_d = [], []
    for i in range(i0, i1):
        dx, dy_ = arcpts[i + 1][0] - arcpts[i][0], arcpts[i + 1][1] - arcpts[i][1]
        n = V((-dy_, dx, 0)).normalized()
        seg_n.append(n)
        seg_d.append(V((0, 0, 1)))
    return G.seg_frames(pts, seg_n, seg_d, False)


BAND = [(-0.0038, -0.0008), (0.0038, -0.0008), (0.0036, 0.0003), (0.0026, 0.0015), (0.0, 0.0022), (-0.0026, 0.0015), (-0.0036, 0.0003)]


def book_mb(t, h, d, nb, rng, label=True, fat_cap=False):
    """one closed book"""
    mb = MB()
    cb = 0.0028
    bo = 0.0030
    sb = min(0.40 * t, 0.0105)
    n = 7
    # boards and page block
    mb.box_min((-t / 2, -d, 0.0), (-t / 2 + cb, 0.0, h), 0)
    mb.box_min((t / 2 - cb, -d, 0.0), (t / 2, 0.0, h), 0)
    mb.box_min((-t / 2 + cb, -d + bo, bo), (t / 2 - cb, -0.0025, h - bo), 1)
    # spine shell
    outer = _arc(t, sb, n)
    inner = [(x, y - 0.0013) for (x, y) in outer]
    mb.prism(outer + inner[::-1], 0.0, h, 0, True)
    # raised bands + gilt lines
    zs = []
    if nb >= 2:
        for k in range(nb):
            zs.append(h * (0.12 + 0.76 * k / (nb - 1)))
    elif nb == 1:
        zs = [h * 0.5]
    arcp = outer
    for z in zs:
        mb.sweep(_arc_frames(arcp, z), BAND, False, 0, True)
        for dz in (-0.0052, 0.0052):
            mb.sweep(_arc_frames(arcp, z + dz, dy=0.0), [(-0.0006, -0.0006), (0.0006, -0.0006), (0.0006, 0.0009), (-0.0006, 0.0009)], False, 2, True)
    # head / tail tooling
    for z in (0.011, 0.015, h - 0.011, h - 0.015):
        mb.sweep(_arc_frames(arcp, z), [(-0.0005, -0.0006), (0.0005, -0.0006), (0.0005, 0.0008), (-0.0005, 0.0008)], False, 2, True)
    # label panels
    if label and len(zs) >= 3:
        k = 1
        gap = zs[k + 1] - zs[k] - 0.0104
        hw = gap / 2 - 0.0035
        zc = (zs[k] + zs[k + 1]) / 2
        if hw > 0.004 and t > 0.022:
            i0, i1 = 1, n - 1
            mb.sweep(_arc_frames(arcp, zc, i0, i1), [(-hw, -0.0006), (hw, -0.0006), (hw, 0.0008), (-hw, 0.0008)], False, 3, True)
            # gilt text lines on the label
            for j, dz in enumerate((-hw * 0.45, 0.0, hw * 0.45)):
                a = 2 + (j % 2)
                mb.sweep(_arc_frames(arcp, zc + dz, a, n - a), [(-0.0006, -0.0006), (0.0006, -0.0006), (0.0006, 0.0013), (-0.0006, 0.0013)], False, 2, True)
        if len(zs) >= 5 and t > 0.03:
            k = 3
            gap = zs[k + 1] - zs[k] - 0.0104 if k + 1 < len(zs) else 0
            if gap > 0.01:
                hw = gap / 2 - 0.0035
                zc = (zs[k] + zs[k + 1]) / 2
                mb.sweep(_arc_frames(arcp, zc, 1, n - 1), [(-hw, -0.0006), (hw, -0.0006), (hw, 0.0008), (-hw, 0.0008)], False, 3, True)
                mb.sweep(_arc_frames(arcp, zc, 3, n - 3), [(-0.0006, -0.0006), (0.0006, -0.0006), (0.0006, 0.0013), (-0.0006, 0.0013)], False, 2, True)
    return mb


def shade_mesh(me, angle_deg=40.0):
    bm = bmesh.new()
    bm.from_mesh(me)
    lim = math.radians(angle_deg)
    for f in bm.faces:
        f.smooth = True
    for e in bm.edges:
        e.smooth = (len(e.link_faces) == 2 and e.calc_face_angle(0.0) < lim)
    bm.to_mesh(me)
    bm.free()
    me.update()


# (height, thickness, depth, bands) catalogue.  Spread of octavo / quarto / folio volumes.
CATALOG = [
    (0.170, 0.020, 0.120, 2), (0.185, 0.026, 0.135, 3), (0.205, 0.030, 0.150, 3), (0.215, 0.040, 0.160, 4),
    (0.235, 0.024, 0.165, 4), (0.245, 0.034, 0.175, 4), (0.255, 0.044, 0.185, 5), (0.265, 0.029, 0.185, 5),
    (0.275, 0.037, 0.195, 5), (0.280, 0.052, 0.200, 5), (0.290, 0.032, 0.200, 5), (0.300, 0.042, 0.215, 5),
    (0.310, 0.056, 0.220, 5), (0.320, 0.034, 0.215, 5), (0.330, 0.062, 0.235, 6), (0.340, 0.048, 0.235, 6),
    (0.350, 0.072, 0.255, 6), (0.225, 0.048, 0.170, 4), (0.260, 0.060, 0.190, 5), (0.295, 0.026, 0.200, 5),
    (0.240, 0.052, 0.180, 4), (0.315, 0.040, 0.220, 5), (0.200, 0.034, 0.150, 3), (0.285, 0.046, 0.205, 5),
]


class Library:
    def __init__(self, rng, mat_pages, mat_gilt, mat_cover, mat_label):
        self.rng = rng
        self.mats = [mat_cover, mat_pages, mat_gilt, mat_label]
        self.variants = []
        for i, (h, t, d, nb) in enumerate(CATALOG):
            mb = book_mb(t, h, d, nb, rng)
            me = mb.to_mesh(f"bookcases/book_{i:02d}")
            shade_mesh(me)
            for m in self.mats:
                me.materials.append(m)
            self.variants.append(dict(mesh=me, h=h, t=t, d=d, nb=nb, idx=i))

    def pick(self, rng, hmin, hmax, tmin=0.0, tmax=1.0):
        ok = [v for v in self.variants if hmin <= v["h"] <= hmax and tmin <= v["t"] <= tmax]
        if not ok:
            ok = sorted(self.variants, key=lambda v: abs(v["h"] - (hmin + hmax) / 2))[:3]
        return rng.choice(ok)

    def instance(self, col, name, var, loc, euler, scale, cover, label=None):
        ob = bpy.data.objects.new(name, var["mesh"])
        col.objects.link(ob)
        ob.location = loc
        ob.rotation_euler = euler
        ob.scale = scale
        if cover is not None:
            ob.material_slots[0].link = "OBJECT"
            ob.material_slots[0].material = cover
        if label is not None:
            ob.material_slots[3].link = "OBJECT"
            ob.material_slots[3].material = label
        return ob
