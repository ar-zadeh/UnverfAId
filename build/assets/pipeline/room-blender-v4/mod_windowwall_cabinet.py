"""mod_windowwall_cabinet.py - tall dark glass-fronted display cabinet on the W wall (S.TALL_CABINET_W), with shelves and bottles.

Local frame: u = world y relative to the cabinet centre, n = metres out of the wall (world x = X_W + n), z up.
Overall box: width w (u), depth d (n), height h (z) taken from rb_spec.
"""
import bpy, bmesh, math
from mathutils import Vector as V, Matrix
import rb_spec as S
import rb_common as rb
import rb_materials as RM
import mod_windowwall_util as U
from mod_windowwall_util import MB, EX, EY, EN, basis, panelled

C = S.TALL_CABINET_W
CYC, CW, CD, CH = C["cy"], C["w"], C["d"], C["h"]
X0 = S.X_W


def P(u, n, z):
    return V((X0 + n, CYC + u, z))


def Bx(mb, u0, n0, z0, u1, n1, z1, mat, bevel=0.0015, segs=2):
    mb.box_ab(P(u0, n0, z0), P(u1, n1, z1), mat, bevel=bevel, segs=segs)


# ---------------------------------------------------------------------------------------------- glass things
def hollow_glass(mb, glass, profile_out, wall=0.0026, segs=40, xf=None, liquid=None, liquid_h=0.0, liquid_mat=None):
    """Lathe a glass vessel: outer profile bottom->top, inner profile (offset by `wall`) top->bottom, base thickness 2x wall."""
    outer = list(profile_out)
    inner = []
    for (r, z) in reversed(outer[1:]):
        inner.append((max(r - wall, 0.0), z - wall * (1.0 if z > outer[0][1] + 2.5 * wall else 0.0)))
    # inner bottom sits above the outside bottom
    zb = outer[0][1] + wall * 2.2
    inner = [(r, max(z, zb)) for (r, z) in inner]
    prof = [outer[0]] + outer[1:] + inner + [(0.0, zb)]
    prof[0] = (0.0, outer[0][1])
    mb.lathe(prof, segs=segs, mat=glass, xf=xf, smooth=True)
    if liquid_mat is not None and liquid_h > 0:
        ri = [(r - wall * 1.01, z) for (r, z) in outer[1:] if z <= outer[0][1] + liquid_h]
        if len(ri) >= 2:
            lp = [(0.0, zb + 0.0002)] + [(max(r, 0.002), max(z, zb + 0.0002)) for (r, z) in ri] + [(0.0, outer[0][1] + liquid_h)]
            mb.lathe(lp, segs=segs, mat=liquid_mat, xf=xf, smooth=True)


def apothecary(mb, M, u, n, z, h=0.20, r=0.034, liquid=0.6, cork=True):
    xf = Matrix.Translation(P(u, n, z))
    neck_r = r * 0.42
    prof = [(0.0, 0.0), (r * 0.96, 0.0), (r, 0.004), (r, h * 0.62), (r * 0.92, h * 0.70), (neck_r * 1.25, h * 0.80), (neck_r, h * 0.85),
            (neck_r, h * 0.94), (neck_r * 1.18, h * 0.955), (neck_r * 1.18, h * 1.0)]
    hollow_glass(mb, M["glass_clear"], prof, xf=xf, liquid_h=h * 0.62 * liquid, liquid_mat=M["liquid"] if liquid > 0 else None)
    if cork:
        mb.lathe([(0.0, h * 0.92), (neck_r * 0.95, h * 0.92), (neck_r * 1.05, h * 1.012), (0.0, h * 1.012)], segs=20, mat=M["cork"], xf=xf)


def decanter(mb, M, u, n, z, h=0.30, r=0.058, liquid=0.0):
    xf = Matrix.Translation(P(u, n, z))
    nr = r * 0.28
    prof = [(0.0, 0.0), (r * 0.80, 0.0), (r * 0.98, h * 0.03), (r, h * 0.12), (r * 0.94, h * 0.30), (r * 0.62, h * 0.50), (nr * 1.3, h * 0.62),
            (nr, h * 0.68), (nr, h * 0.86), (nr * 1.45, h * 0.93), (nr * 1.5, h * 0.95)]
    hollow_glass(mb, M["glass_clear"], prof, xf=xf, liquid_h=h * 0.45 * liquid, liquid_mat=M["liquid"] if liquid > 0 else None)
    mb.lathe([(0.0, h * 0.90), (nr * 1.0, h * 0.90), (nr * 1.2, h * 0.94), (nr * 1.9, h * 1.0), (nr * 0.9, h * 1.075), (0.0, h * 1.075)], segs=28, mat=M["glass_clear"], xf=xf)


def flask(mb, M, u, n, z, r=0.055, neck=0.18):
    xf = Matrix.Translation(P(u, n, z))
    prof = []
    prof.append((0.0, 0.0))
    for k in range(1, 15):
        a = math.pi * k / 15 * 0.92
        prof.append((r * math.sin(a), r - r * math.cos(a)))
    nr = r * 0.17
    zt = prof[-1][1]
    prof += [(nr * 1.2, zt + 0.004), (nr, zt + 0.014), (nr, zt + neck), (nr * 1.5, zt + neck + 0.006)]
    hollow_glass(mb, M["glass_clear"], prof, xf=xf, liquid_h=r * 1.3, liquid_mat=M["liquid"])


def candlestick(mb, M, u, n, z, h=0.24, mat=None):
    xf = Matrix.Translation(P(u, n, z))
    mat = mat or M["silver"]
    prof = [(0.0, 0.0), (0.040, 0.0), (0.042, 0.004), (0.036, 0.010), (0.022, 0.018), (0.012, 0.030), (0.010, 0.050), (0.016, 0.062),
            (0.016, 0.070), (0.010, 0.080), (0.009, h * 0.75), (0.013, h * 0.80), (0.017, h * 0.83), (0.020, h * 0.86), (0.011, h * 0.88),
            (0.0, h * 0.88)]
    mb.lathe(prof, segs=32, mat=mat, xf=xf)
    mb.lathe([(0.0, h * 0.88), (0.0085, h * 0.88), (0.0085, h * 1.2), (0.0, h * 1.2)], segs=14, mat=M["candle"], xf=xf)


def vase(mb, M, u, n, z, h=0.17, r=0.05):
    xf = Matrix.Translation(P(u, n, z))
    prof = [(0.0, 0.0), (r * 0.5, 0.0), (r * 0.52, 0.004), (r * 0.40, 0.014), (r * 0.62, h * 0.22), (r, h * 0.42), (r * 0.92, h * 0.62),
            (r * 0.55, h * 0.80), (r * 0.40, h * 0.90), (r * 0.46, h * 0.96), (r * 0.58, h), (r * 0.52, h * 1.01), (r * 0.40, h * 1.0), (0.0, h * 0.96)]
    mb.lathe(prof, segs=36, mat=M["ceramic"], xf=xf)


def mortar(mb, M, u, n, z):
    xf = Matrix.Translation(P(u, n, z))
    prof = [(0.0, 0.0), (0.030, 0.0), (0.036, 0.006), (0.044, 0.034), (0.046, 0.050), (0.040, 0.050), (0.036, 0.034), (0.028, 0.012), (0.0, 0.010)]
    mb.lathe(prof, segs=32, mat=M["pewter"], xf=xf)
    mb.cylinder(P(u + 0.014, n + 0.005, z + 0.015), P(u + 0.050, n + 0.01, z + 0.096), 0.0075, 0.0105, M["pewter"], segs=12)
    mb.sphere(P(u + 0.050, n + 0.01, z + 0.098), 0.0115, M["pewter"], segs=14, rings=8)


# ---------------------------------------------------------------------------------------------- carcass
def build_cabinet(col, M):
    wv, wh = M["wood_v"], M["wood_h"]
    hw = CW / 2
    side_t = 0.022
    z_pl, z_lo, z_w0, z_w1, z_hi, z_top = 0.115, 0.822, 0.822, 0.870, 1.930, 1.955
    mbv = MB("windowwall/cabinet_wood_v")
    mbh = MB("windowwall/cabinet_wood_h")
    mbb = MB("windowwall/cabinet_brass")
    mbg = MB("windowwall/cabinet_glass")
    mbt = MB("windowwall/cabinet_things")
    # ---- plinth
    Bx(mbh, -hw + 0.012, 0.0, 0.0, hw - 0.012, CD - 0.012, z_pl - 0.018, wh, 0.003)
    Bx(mbh, -hw + 0.004, 0.0, z_pl - 0.018, hw - 0.004, CD - 0.004, z_pl, wh, 0.003)
    # ---- carcass sides: lower and upper panelled blocks, mitred into the front by simple overlap
    for side in (-1, 1):
        for (za, zb, nx, ny) in ((z_pl, z_lo, 1, 1), (z_w1, z_hi, 1, 1)):
            if side < 0:
                org, e_x, e_n = P(-hw + side_t, 0.0, za), V((1, 0, 0)), V((0, -1, 0))
            else:
                org, e_x, e_n = P(hw - side_t, CD, za), V((-1, 0, 0)), V((0, 1, 0))
            panelled(mbv, wv, org, e_x, EY, e_n, CD, zb - za, side_t, nx=nx, ny=ny, stile=0.05, rail=0.055, recess=0.010,
                     bead=0.006, bead_h=0.006, bevel=0.0013)
    # ---- waist moulding (ledge) around front and sides
    for (z0, z1, pr) in ((z_w0, z_w0 + 0.016, 0.010), (z_w0 + 0.016, z_w0 + 0.034, 0.022), (z_w0 + 0.034, z_w1, 0.008)):
        Bx(mbh, -hw - pr, 0.0, z0, hw + pr, CD + pr, z1, wh, 0.002)
    # ---- lower doors (solid, panelled)
    dw = (CW - 0.12) / 2
    for k, (u0, u1) in enumerate(((-hw + 0.06, -0.003), (0.003, hw - 0.06))):
        panelled(mbv, wv, P(u0, CD - 0.040, z_pl + 0.012), EX, EY, EN, u1 - u0, z_lo - z_pl - 0.02, 0.026, nx=1, ny=1,
                 stile=0.058, rail=0.070, recess=0.012, bead=0.007, bead_h=0.007, bevel=0.0013)
    for sgn in (-1, 1):                                                     # lower face frame (stiles + rails)
        ua = sgn * (hw - 0.030)
        Bx(mbv, ua - 0.030, CD - 0.052, z_pl, ua + 0.030, CD + 0.002, z_lo, wv, 0.0015)
    Bx(mbh, -hw + 0.002, CD - 0.052, z_lo - 0.040, hw - 0.002, CD + 0.002, z_lo, wh, 0.0015)
    Bx(mbh, -hw + 0.002, CD - 0.052, z_pl, hw - 0.002, CD + 0.002, z_pl + 0.014, wh, 0.0015)
    Bx(mbv, -hw + 0.03, 0.0, z_pl, hw - 0.03, 0.012, z_lo, M["wood_in"], 0.0, 1)             # back of the lower cupboard
    for sgn in (-1, 1):                                                     # lower door knobs
        mbb.sphere(P(sgn * 0.035, CD - 0.005, 0.50), 0.0125, M["brass"], segs=16, rings=10)
        mbb.cylinder(P(sgn * 0.035, CD - 0.014, 0.50), P(sgn * 0.035, CD - 0.004, 0.50), 0.0045, 0.0045, M["brass"], segs=10)
    # ---- front pilasters (full height of the upper section), base + capital blocks
    for sgn in (-1, 1):
        ua = sgn * (hw - 0.0375)
        Bx(mbv, ua - 0.0375, CD - 0.052, z_w1, ua + 0.0375, CD + 0.004, z_hi, wv, 0.0018)
        for fx in (-0.022, 0.0, 0.022):                                        # three flutes
            Bx(mbv, ua + fx - 0.004, CD + 0.003, z_w1 + 0.06, ua + fx + 0.004, CD + 0.0055, z_hi - 0.06, wv, 0.001, 1)
        Bx(mbh, ua - 0.043, CD - 0.055, z_w1, ua + 0.043, CD + 0.008, z_w1 + 0.040, wh, 0.002)
        Bx(mbh, ua - 0.043, CD - 0.055, z_hi - 0.045, ua + 0.043, CD + 0.008, z_hi, wh, 0.002)
    # ---- upper section: bottom board, top board, back panel (interior dark), shelves
    Bx(mbh, -hw + side_t, 0.0, z_w1, hw - side_t, CD - 0.055, z_w1 + 0.022, wh, 0.0012)
    Bx(mbh, -hw + side_t, 0.0, z_hi, hw - side_t, CD - 0.055, z_hi + 0.025, wh, 0.0012)
    Bx(mbv, -hw + side_t, -0.002, z_w1, hw - side_t, 0.014, z_hi, M["wood_in"], 0.0, 1)
    shelf_z = [1.215, 1.500, 1.745]
    for zs in shelf_z:
        Bx(mbh, -hw + side_t, 0.014, zs - 0.020, hw - side_t, CD - 0.062, zs, wh, 0.0012)
        Bx(mbh, -hw + side_t, CD - 0.062, zs - 0.022, hw - side_t, CD - 0.054, zs + 0.008, wh, 0.001)      # front lip
    z_base_in = z_w1 + 0.022
    # ---- glazed doors
    gap = 0.002
    for k, (u0, u1) in enumerate(((-hw + 0.075 + gap, -gap), (gap, hw - 0.075 - gap))):
        glazed_door(mbv, mbh, mbg, mbb, M, u0, u1, z_w1 + 0.026, z_hi - 0.002, CD - 0.052, side=-1 if k == 0 else 1)
    # centre meeting stile strip + lock plate
    Bx(mbv, -0.012, CD - 0.036, z_w1 + 0.03, 0.012, CD - 0.026, z_hi - 0.004, wv, 0.001)
    mbb.box(P(0.0, CD - 0.022, 1.30), (0.020, 0.0035, 0.052), M["brass"], bevel=0.0010)
    mbb.sphere(P(0.0, CD - 0.022, 1.325), 0.0042, M["brass_dark"], segs=10, rings=6)
    # ---- cornice: stepped crown, frieze, dentils, cyma
    Bx(mbh, -hw - 0.014, -0.0, z_top, hw + 0.014, CD + 0.030, z_top + 0.020, wh, 0.002)
    for (z0, z1, pr) in ((z_top + 0.020, z_top + 0.038, 0.018), (z_top + 0.038, z_top + 0.052, 0.010)):
        Bx(mbh, -hw - pr, 0.0, z0, hw + pr, CD + pr + 0.004, z1, wh, 0.0018)
    nd = 26
    for i in range(nd):
        uu = -hw + 0.03 + (CW - 0.06) * (i + 0.5) / nd
        Bx(mbh, uu - 0.0075, CD + 0.030, z_top + 0.004, uu + 0.0075, CD + 0.043, z_top + 0.018, wh, 0.0008, 1)
    z_c = z_top + 0.052
    # ---- swan-neck pediment: two S-curved arms (flat, extruded in n) + central turned finial
    xfp = Matrix.Translation((X0 + CD - 0.052, CYC, z_c)) @ basis(V((0, 1, 0)), V((0, 0, 1)), V((1, 0, 0)))
    N = 24
    u_out, u_in, rise = hw * 0.93, 0.075, 0.060
    for side in (-1, 1):
        bot, top = [], []
        for i in range(N + 1):
            t = i / N
            uu = side * (u_out - (u_out - u_in) * t)
            sm = t * t * (3 - 2 * t)
            zz = rise * (0.65 * sm + 0.35 * t ** 3)
            th = 0.013 + 0.012 * t
            bot.append((uu, zz))
            top.append((uu, zz + th))
        poly = bot + top[::-1]
        area = sum(poly[i][0] * poly[(i + 1) % len(poly)][1] - poly[(i + 1) % len(poly)][0] * poly[i][1] for i in range(len(poly)))
        if area < 0:
            poly = poly[::-1]
        mbh.prism(poly, 0.0, 0.032, wh, xf=xfp, bevel=0.0012)
        zr = rise + 0.0185
        mbh.cylinder(P(side * u_in, CD - 0.052 + 0.001, z_c + zr), P(side * u_in, CD - 0.052 + 0.036, z_c + zr), 0.0175, 0.0175, wh, segs=20)
    # base block under the finial
    Bx(mbh, -0.06, CD - 0.052, z_c, 0.06, CD - 0.020, z_c + 0.030, wh, 0.0015)
    fx = Matrix.Translation(P(0.0, CD - 0.036, z_c + 0.030))
    mbh.lathe([(0.0, 0.0), (0.026, 0.0), (0.022, 0.006), (0.012, 0.014), (0.016, 0.024), (0.011, 0.034), (0.004, 0.044), (0.0, 0.050)], segs=24, mat=wh, xf=fx)
    # ---- objects inside
    contents(mbt, M, shelf_z, z_base_in, hw)
    objs = []
    for mb_ in (mbv, mbh):
        objs.append(mb_.to_object(col, origin=(X0, CYC, 0)))
    objs.append(mbb.to_object(col, origin=(X0, CYC, 0)))
    og = mbg.to_object(col, origin=(X0, CYC, 0), smooth_angle=40.0)
    objs.append(og)
    objs.append(mbt.to_object(col, origin=(X0, CYC, 0), smooth_angle=None))
    return objs


def glazed_door(mbv, mbh, mbg, mbb, M, u0, u1, z0, z1, n_front, side):
    """One glazed door: stiles + rails + one mid bar, glass behind, brass hinges on the outer edge."""
    t = 0.024
    n0, n1 = n_front - 0.004, n_front + t - 0.004
    st, rl = 0.046, 0.056
    Bx(mbv, u0, n0, z0, u0 + st, n1, z1, M["wood_v"], 0.0015)
    Bx(mbv, u1 - st, n0, z0, u1, n1, z1, M["wood_v"], 0.0015)
    Bx(mbh, u0 + st - 0.002, n0, z0, u1 - st + 0.002, n1, z0 + rl, M["wood_h"], 0.0015)
    Bx(mbh, u0 + st - 0.002, n0, z1 - rl, u1 - st + 0.002, n1, z1, M["wood_h"], 0.0015)
    zm = z0 + (z1 - z0) * 0.54
    Bx(mbh, u0 + st - 0.002, n0 + 0.004, zm - 0.009, u1 - st + 0.002, n1 - 0.002, zm + 0.009, M["wood_h"], 0.0010)
    # glazing beads (inner moulding) around the openings
    for (za, zb) in ((z0 + rl, zm - 0.009), (zm + 0.009, z1 - rl)):
        Bx(mbh, u0 + st, n1 - 0.010, za, u1 - st, n1 - 0.002, za + 0.007, M["wood_h"], 0.0006, 1)
        Bx(mbh, u0 + st, n1 - 0.010, zb - 0.007, u1 - st, n1 - 0.002, zb, M["wood_h"], 0.0006, 1)
        Bx(mbv, u0 + st, n1 - 0.010, za, u0 + st + 0.007, n1 - 0.002, zb, M["wood_v"], 0.0006, 1)
        Bx(mbv, u1 - st - 0.007, n1 - 0.010, za, u1 - st, n1 - 0.002, zb, M["wood_v"], 0.0006, 1)
        gz0, gz1 = za - 0.006, zb + 0.006
        mbg.box(P((u0 + u1) / 2, n0 + 0.0125, (gz0 + gz1) / 2), (u1 - u0 - 2 * st + 0.012, 0.0030, gz1 - gz0), M["glass_clear"])
    # hinges on the outer edge
    uh = u0 if side < 0 else u1
    for zh in (z0 + 0.12, (z0 + z1) / 2, z1 - 0.12):
        mbb.cylinder(P(uh - side * 0.0, n0 + 0.001, zh - 0.025), P(uh - side * 0.0, n0 + 0.001, zh + 0.025), 0.0050, 0.0050, M["brass"], segs=10)
        mbb.box(P(uh + (0.012 if side < 0 else -0.012), n0 - 0.0005, zh), (0.026, 0.0022, 0.050), M["brass"], bevel=0.0006)


def contents(mb, M, shelf_z, z_base, hw):
    rnd = rb.rng(515)
    nn = 0.205                                   # depth position of objects (from the wall)
    # bottom level: demijohn, ceramic jar with lid
    flask(mb, M, -0.20, nn, z_base, r=0.098, neck=0.12)
    vase(mb, M, 0.12, nn - 0.01, z_base, h=0.26, r=0.085)
    mortar(mb, M, 0.30, nn + 0.02, z_base)
    # shelf 1
    z = shelf_z[0]
    for u, h, r, lq in ((-0.30, 0.20, 0.033, 0.7), (-0.20, 0.25, 0.030, 0.5), (-0.10, 0.17, 0.036, 0.0), (0.12, 0.22, 0.032, 0.8)):
        apothecary(mb, M, u + rnd.uniform(-0.01, 0.01), nn + rnd.uniform(-0.02, 0.02), z, h=h, r=r, liquid=lq)
    candlestick(mb, M, 0.30, nn, z, h=0.22)
    # shelf 2
    z = shelf_z[1]
    decanter(mb, M, -0.26, nn, z, h=0.28, r=0.056, liquid=0.7)
    decanter(mb, M, -0.06, nn + 0.01, z, h=0.31, r=0.060, liquid=0.0)
    flask(mb, M, 0.14, nn, z, r=0.045, neck=0.15)
    vase(mb, M, 0.31, nn, z, h=0.16, r=0.045)
    # shelf 3
    z = shelf_z[2]
    for u, h, r in ((-0.30, 0.12, 0.024), (-0.24, 0.16, 0.022), (-0.12, 0.13, 0.026), (0.02, 0.15, 0.024), (0.18, 0.11, 0.028), (0.26, 0.15, 0.022)):
        apothecary(mb, M, u + rnd.uniform(-0.006, 0.006), nn + rnd.uniform(-0.03, 0.03), z, h=h, r=r, liquid=rnd.choice([0.0, 0.6, 0.8]))
