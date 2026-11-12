"""mod_doorwall_props.py - things standing on the sideboard: antique terrestrial globe, 3-candle brass candelabra (unlit),
leather books (upright row + flat ones), a small brass-bound casket and an inkwell with a quill."""
import math
from mathutils import Vector as V, Matrix
import bpy
import rb_spec as S
import rb_common as rb
import rb_materials as RM
import mod_doorwall_geo as G
import mod_doorwall_mats as MT
from mod_doorwall_geo import GB, bbox_vf, loft_vf, rect_path, lathe_vf, prism_vf, tube_vf, catmull, TAU, PI


# ------------------------------------------------------------------------------------------ globe
def build_globe(col, rng):
    g = S.GLOBE
    cx, cy, z0 = g["cx"], g["cy"], g["base_z"]
    R = g["d"] / 2
    Rm = R + 0.0155
    zc = 0.2675
    brass_a, brass_p = RM.get("brass_aged"), RM.get("brass_polished")
    M0 = Matrix.Translation((cx, cy, z0))
    gb = GB("doorwall/globe_stand")
    foot = [(0.0, 0.0), (0.078, 0.0), (0.080, 0.004), (0.078, 0.008), (0.070, 0.011), (0.058, 0.016), (0.044, 0.022), (0.030, 0.027),
            (0.022, 0.031), (0.017, 0.040), (0.013, 0.050), (0.019, 0.058), (0.020, 0.064), (0.013, 0.070), (0.011, 0.080),
            (0.0125, 0.090), (0.0, 0.090)]
    gb.add(lathe_vf(foot, 56, M=M0), brass_a, smooth=True)
    gb.add(lathe_vf([(0.0, 0.0), (0.0075, 0.0), (0.0075, 0.018), (0.0, 0.018)], 12, M=M0 @ Matrix.Translation((0, 0, 0.082))), brass_a, smooth=True)
    # meridian ring (flat brass band) in the XZ plane
    Mring = M0 @ Matrix.Translation((0, 0, zc)) @ Matrix.Rotation(PI / 2, 4, "X")
    gb.add(G.torus_vf(Rm, 0.0025, 80, 10, aspect=2.6, M=Mring), brass_p, smooth=True)
    th = math.radians(-23.5)
    axis = V((math.sin(th), 0.0, math.cos(th)))
    ctr = V((cx, cy, z0 + zc))
    for sgn, rot in ((1, th), (-1, th + PI)):
        p0 = ctr + axis * sgn * (R - 0.004)
        L = Rm - R + 0.011
        gb.add(lathe_vf([(0.0, 0.0), (0.0036, 0.0), (0.0036, L), (0.0, L)], 12, M=Matrix.Translation(p0) @ Matrix.Rotation(rot, 4, "Y")), brass_p, smooth=True)
        pc = ctr + axis * sgn * (Rm + 0.003)
        gb.add(G.sphere_vf(0.0062, 12, 8, M=Matrix.Translation(pc)), brass_p, smooth=True)
    ob = gb.finish(col)
    # the sphere itself: own object so its (tilted) object coordinates drive the procedural map
    gs = GB("doorwall/globe_sphere")
    gs.add(G.sphere_vf(R, 96, 48), MT.globe_mat(), smooth=True)
    sp = gs.finish(col, location=tuple(ctr))
    sp.rotation_euler = (0.0, th, 0.0)
    return [ob, sp]


# ------------------------------------------------------------------------------------------ candelabra
def build_candelabra(col, rng):
    c = S.CANDELABRA_D
    cx, cy, z0 = c["cx"], c["cy"], c["base_z"]
    M0 = Matrix.Translation((cx, cy, z0))
    brass_a, brass_p = RM.get("brass_aged"), RM.get("brass_polished")
    wax_m = RM.get("candle_wax")
    ink = RM.get("ink_black")
    gb = GB("doorwall/candelabra_brass")
    wx = GB("doorwall/candelabra_wax")
    stem = [(0.0, 0.0), (0.060, 0.0), (0.065, 0.004), (0.064, 0.009), (0.052, 0.014), (0.040, 0.020), (0.028, 0.026), (0.018, 0.032),
            (0.012, 0.040), (0.0125, 0.060), (0.020, 0.066), (0.021, 0.074), (0.0125, 0.080), (0.0105, 0.100), (0.0105, 0.120),
            (0.0175, 0.128), (0.0185, 0.136), (0.0115, 0.144), (0.0100, 0.160), (0.0120, 0.166), (0.0150, 0.172), (0.0165, 0.178),
            (0.0120, 0.184), (0.0100, 0.192), (0.0115, 0.210), (0.0165, 0.218), (0.0150, 0.226), (0.0, 0.226)]
    gb.add(lathe_vf(stem, 44, M=M0), brass_a, smooth=True)

    def cup(M, zbase):
        prof = [(0.0, 0.0), (0.020, 0.0), (0.029, 0.004), (0.031, 0.008), (0.026, 0.011), (0.0135, 0.0115), (0.0125, 0.020), (0.0112, 0.024), (0.0, 0.024)]
        gb.add(lathe_vf(prof, 28, M=M @ Matrix.Translation((0, 0, zbase))), brass_a, smooth=True)

    def candle(M, zbase, L, burn_tilt=0.0, seed=0):
        r = 0.0104
        prof = [(0.0, 0.0), (r, 0.0), (r, L - 0.004), (r * 0.93, L - 0.0015), (r * 0.74, L), (r * 0.5, L - 0.0018), (0.0, L - 0.0022)]
        wx.add(lathe_vf(prof, 24, M=M @ Matrix.Translation((0, 0, zbase)) @ Matrix.Rotation(burn_tilt, 4, "X")), wax_m, smooth=True)
        gb.add(lathe_vf([(0.0, 0.0), (0.0007, 0.0), (0.0007, 0.011), (0.0, 0.011)], 6, M=M @ Matrix.Translation((0, 0, zbase + L - 0.002))), ink)
        # a drip or two
        rr = rng
        for _ in range(rr.randint(1, 3)):
            a = rr.uniform(0, TAU)
            hz = rr.uniform(L * 0.45, L - 0.004)
            ln = rr.uniform(0.012, 0.040)
            wx.add(G.sphere_vf(1.0, 8, 6, M=M @ Matrix.Translation((r * 0.98 * math.cos(a), r * 0.98 * math.sin(a), zbase + hz - ln * 0.4)),
                               sc=(0.0032, 0.0032, ln * 0.5)), wax_m, smooth=True)

    cup(M0, 0.226)
    candle(M0, 0.246, 0.154, 0.0, 1)
    for sgn in (-1, 1):
        pts = [(0.0, 0.0, 0.150), (sgn * 0.030, 0.0, 0.136), (sgn * 0.070, 0.0, 0.138), (sgn * 0.100, 0.0, 0.162), (sgn * 0.113, 0.0, 0.196), (sgn * 0.115, 0.0, 0.208)]
        path = catmull(pts, 7)
        n = len(path)
        gb.add(tube_vf(path, [0.0050 - 0.0008 * i / (n - 1) for i in range(n)], 10, up=(0, 1, 0), M=M0), brass_a, smooth=True)
        # little knops and a scroll terminal on the arm
        for t in (0.35, 0.68):
            p = path[int(t * (n - 1))]
            gb.add(G.sphere_vf(0.0078, 12, 8, sc=(1, 1, 0.9), M=M0 @ Matrix.Translation(p)), brass_a, smooth=True)
        cup(M0 @ Matrix.Translation((sgn * 0.115, 0.0, 0.0)), 0.208)
        candle(M0 @ Matrix.Translation((sgn * 0.115, 0.0, 0.0)), 0.228, 0.130 if sgn < 0 else 0.121, 0.0, 2)
    return [gb.finish(col), wx.finish(col)]


# ------------------------------------------------------------------------------------------ books
def arc_poly(w, d, s, thick):
    Rr = (s * s + (w / 2) ** 2) / (2 * s)
    yc = -d / 2 - s + Rr
    n = 14
    outer = [(-w / 2 + w * i / n, yc - math.sqrt(Rr * Rr - (-w / 2 + w * i / n) ** 2)) for i in range(n + 1)]
    Ri = Rr - thick
    inner = [(x, yc - math.sqrt(max(Ri * Ri - x * x, 1e-9))) for (x, y) in outer]
    return outer, inner, Rr, yc


def make_book(gc, gp, gt, M, w, d, h, cover, label_mat, page_mat, gilt, rng, nbands=4):
    """book in local frame: x = thickness, y = depth (spine faces -y), z = height, origin = bottom centre of the spine"""
    tb = 0.0028
    gc.add(bbox_vf(-w / 2, -d / 2, 0.0, -w / 2 + tb, d / 2, h), cover, bevel=(0.0010, 1), M=M)
    gc.add(bbox_vf(w / 2 - tb, -d / 2, 0.0, w / 2, d / 2, h), cover, bevel=(0.0010, 1), M=M)
    gp.add(bbox_vf(-w / 2 + tb + 0.0005, -d / 2 + 0.0035, 0.0030, w / 2 - tb - 0.0005, d / 2 - 0.0035, h - 0.0030), page_mat, M=M)
    s = 0.30 * w
    outer, inner, Rr, yc = arc_poly(w, d, s, 0.0024)
    poly = outer + inner[::-1]
    gc.add(prism_vf(poly, 0.0, h, M=M), cover, smooth=False)
    # raised bands, gilt tooling, label
    hb = [h * (i + 1) / (nbands + 1) for i in range(nbands)]
    for z in hb:
        o2, i2, _, _ = arc_poly(w, d, s + 0.0022, 0.0026)
        gc.add(prism_vf(o2 + i2[::-1], z - 0.0042, z + 0.0042, M=M), cover)
        for dz in (-0.0075, 0.0075):
            o3, i3, _, _ = arc_poly(w, d, s + 0.0006, 0.0010)
            gt.add(prism_vf(o3 + i3[::-1], z + dz - 0.0007, z + dz + 0.0007, M=M), gilt)
    z0, z1 = hb[1] + 0.008, hb[2] - 0.008
    o4, i4, _, _ = arc_poly(w, d, s + 0.0010, 0.0014)
    gt.add(prism_vf(o4 + i4[::-1], z0, z1, M=M), label_mat)
    # head / tail bands
    for z in (0.0, h - 0.004):
        o5, i5, _, _ = arc_poly(w, d, s + 0.0014, 0.0030)
        gc.add(prism_vf(o5 + i5[::-1], z, z + 0.004, M=M), cover)


def build_books(col, rng):
    b = S.SIDEBOARD_BOOKS
    cx, cy, z0 = b["cx"], b["cy"], b["base_z"]
    pages = MT.pages_mat()
    gilt = RM.get("gilt_trim")
    covers = [RM.get("leather_book_brown"), RM.get("leather_book_dark"), RM.get("cloth_book_blue"), RM.get("leather_book_brown"),
              RM.get("leather_book_dark"), RM.get("cloth_book_red"), RM.get("cloth_book_green")]
    labels = [RM.get("leather_book_dark"), RM.get("cloth_book_red"), RM.get("leather_book_brown"), RM.get("cloth_book_green"),
              RM.get("cloth_book_red"), RM.get("leather_book_dark"), RM.get("leather_book_brown")]
    gc = {}
    gp = GB("doorwall/books_pages")
    gt = GB("doorwall/books_trim")
    gcs = GB("doorwall/books_covers")
    # upright row (spines toward the room), slight lean on the last one
    specs = [(0.046, 0.165, 0.275, 0), (0.038, 0.150, 0.232, 1), (0.052, 0.172, 0.255, 2), (0.040, 0.158, 0.215, 3), (0.034, 0.150, 0.243, 4)]
    x = cx - 0.115
    for i, (w, d, h, ci) in enumerate(specs):
        x += w / 2
        lean = math.radians(7.0) if i == len(specs) - 1 else 0.0
        M = Matrix.Translation((x, cy, z0)) @ Matrix.Rotation(lean, 4, "Y")
        # a lean pivots about the base corner: shift so it rests on its neighbour
        make_book(gcs, gp, gt, M, w, d, h, covers[ci], labels[ci], pages, gilt, rng, nbands=4)
        x += w / 2 + 0.0004
    # two small flat books in front of the left end, one stack of three on the right
    flat = [(0.034, 0.108, 0.150, (cx - 0.150, cy - 0.060, 0.0), 6.0), (0.026, 0.100, 0.138, (cx - 0.142, cy - 0.052, 0.034), -4.0)]
    for i, (w, d, h, pos, yaw) in enumerate(flat):
        M = Matrix.Translation((pos[0], pos[1], z0 + pos[2] + w / 2)) @ Matrix.Rotation(math.radians(yaw), 4, "Z") @ Matrix.Rotation(-PI / 2, 4, "Y") @ Matrix.Translation((0, 0, -h / 2))
        make_book(gcs, gp, gt, M, w, d, h, covers[5 + i], labels[3 + i], pages, gilt, rng, nbands=3)
    return [gcs.finish(col), gp.finish(col), gt.finish(col)]


# ------------------------------------------------------------------------------------------ casket + inkwell
def build_casket(col, rng):
    x, y, z0 = -1.665, S.Y_D - 0.255, 0.90
    wood = RM.get("wood_walnut_varnished")
    wood_h = RM.get("wood_walnut_varnished_h")
    brass = RM.get("brass_aged")
    gw = GB("doorwall/casket_wood")
    gbz = GB("doorwall/casket_brass")
    M = Matrix.Translation((x, y, z0)) @ Matrix.Rotation(math.radians(-5), 4, "Z")
    gw.add(bbox_vf(-0.100, -0.060, 0.0, 0.100, 0.060, 0.058), wood_h, bevel=(0.0016, 2), M=M)
    gw.add(bbox_vf(-0.103, -0.063, 0.058, 0.103, 0.063, 0.086), wood_h, bevel=(0.0070, 3), M=M)
    # brass straps: two bands across the lid + corner pieces + front hasp
    for xs in (-0.060, 0.060):
        gbz.add(bbox_vf(xs - 0.007, -0.0645, 0.060, xs + 0.007, 0.0645, 0.0875), brass, bevel=(0.0006, 1), M=M)
        gbz.add(bbox_vf(xs - 0.007, -0.0615, 0.0, xs + 0.007, -0.0600 - 0.0006, 0.060), brass, bevel=(0.0006, 1), M=M)
    gbz.add(bbox_vf(-0.018, -0.0645, 0.040, 0.018, -0.0615, 0.074), brass, bevel=(0.0008, 1), M=M)
    gbz.add(lathe_vf([(0.0, 0.0), (0.0035, 0.0), (0.0035, 0.0012), (0.0, 0.0012)], 10, M=M @ Matrix.Translation((0, -0.0652, 0.052)) @ G.AX_Y.inverted()), RM.get("ink_black"))
    return [gw.finish(col), gbz.finish(col)]


def build_props(col, rng):
    objs = []
    objs += build_globe(col, rng)
    objs += build_candelabra(col, rng)
    objs += build_books(col, rng)
    objs += build_casket(col, rng)
    return objs
