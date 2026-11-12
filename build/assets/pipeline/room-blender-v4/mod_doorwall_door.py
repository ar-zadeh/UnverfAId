"""mod_doorwall_door.py - DOOR XIII: leaf with six fielded panels, architrave + plinth blocks + head cap, linings,
threshold, hinges, brass knob + rose, keyhole escutcheon, brass plaque with extruded "XIII"."""
import math
from mathutils import Vector as V, Matrix
import rb_spec as S
import rb_common as rb
import rb_materials as RM
import mod_doorwall_geo as G
from mod_doorwall_geo import GB, bbox_vf, loft_vf, rect_path, lathe_vf, prism_vf, TAU, PI

FONT_PLAQUE = "C:/Windows/Fonts/timesbd.ttf"

# ---- layout (wall space, relative to the door centre: x right, y up, z out of the wall plane) ----
LEAF_W = 0.930
LX0, LX1 = -LEAF_W / 2, LEAF_W / 2
LY0, LY1 = 0.016, 2.105
LZ_F, LZ_B = -0.060, -0.105               # leaf front / back face
STILE_L, STILE_R = 0.145, 0.140
COLS = [(LX0 + STILE_L, -0.060), (0.060, LX1 - STILE_R)]            # panel pockets (x ranges)
ROWS = [(1.72, 1.96), (0.92, 1.45), (0.20, 0.67)]                 # top, middle, bottom (y ranges)
RAILS = [(1.96, LY1), (1.45, 1.72), (0.67, 0.92), (LY0, 0.20)]     # top, mid, lock, bottom
MUNTIN = (COLS[0][1], COLS[1][0])
OPEN_HW = S.DOOR["width"] / 2                                        # 0.5
OPEN_H = S.DOOR["height"]                                            # 2.14
KNOB_XY = (LX0 + 0.105, 0.88)
HINGE_X = LX1
HINGES_Y = [0.30, 1.07, 1.82]


def ovolo_profile(a=0.016, b=0.011, depth=0.022, n=6):
    pts = [(a * math.sin(0.5 * PI * i / n), -b * (1 - math.cos(0.5 * PI * i / n))) for i in range(n + 1)]
    pts += [(a, -depth), (0.0, -depth)]
    return pts


def sag_matrix(deg=0.28):
    """door sags on its hinges: latch side lower.  rotation about the top hinge (z axis in wall space)."""
    th = math.radians(deg)
    p = V((HINGE_X, 1.82, 0))
    return Matrix.Translation(p) @ Matrix.Rotation(th, 4, "Z") @ Matrix.Translation(-p)


def build_door(col, rng):
    cx = S.DOOR["cx"]
    MW = G.wall_matrix(cx)
    paint = RM.get("paint_door")
    brass = RM.get("brass_polished")
    brass_a = RM.get("brass_aged")
    gilt = RM.get("gilt_trim")
    black = RM.get("ink_black")
    wood = RM.get("wood_oak_aged")
    SAG = sag_matrix()
    ML = MW @ SAG                         # leaf + things fixed to it

    objs = []

    # ------------------------------------------------------------------ leaf (stiles, rails, muntins, panels)
    leaf = GB("doorwall/door_leaf")
    th = LZ_F - LZ_B
    bevel_out = (0.0020, 2)
    bevel_joint = (0.0007, 1)

    def member(x0, x1, y0, y1, out=False):
        leaf.add(bbox_vf(x0, y0, LZ_B, x1, y1, LZ_F), paint, bevel=bevel_out if out else bevel_joint, M=ML)

    member(LX0, LX0 + STILE_L, LY0, LY1, out=True)               # latch stile (left)
    member(LX1 - STILE_R, LX1, LY0, LY1, out=True)               # hinge stile (right)
    for (y0, y1) in RAILS:
        member(COLS[0][0], COLS[1][1], y0, y1)
    for (y0, y1) in ROWS:
        member(MUNTIN[0], MUNTIN[1], y0, y1)

    fillets = GB("doorwall/door_gilt")
    for (x0, x1) in COLS:
        for (y0, y1) in ROWS:
            # board (hidden edges sit inside the frame)
            leaf.add(bbox_vf(x0 - 0.010, y0 - 0.010, LZ_F - 0.028, x1 + 0.010, y1 + 0.010, LZ_F - 0.016), paint, M=ML)
            # fielded centre with a chamfered margin
            ins = 0.036
            leaf.add(bbox_vf(x0 + ins, y0 + ins, LZ_F - 0.016, x1 - ins, y1 - ins, LZ_F - 0.007), paint, bevel=(0.0070, 1), M=ML,
                     bevel_angle=40)
            # stuck ovolo moulding all round the pocket (mitred)
            prof = ovolo_profile()
            prof = [(o, h + LZ_F) for (o, h) in prof]
            vf = loft_vf(rect_path(x0, y0, x1, y1), prof, closed=True)
            vf = G.jitter_vf(vf, rng, 0.00025)
            leaf.add(vf, paint, smooth=True, M=ML)
            # thin worn gilt fillet at the foot of the moulding
            fp = [(0.0160, LZ_F - 0.0132), (0.0178, LZ_F - 0.0132), (0.0178, LZ_F - 0.0118), (0.0160, LZ_F - 0.0118)]
            G.broken_ring(fillets, (x0, y0, x1, y1), fp, gilt, ML, rng, keep=0.62, seg=(0.04, 0.20), gap=(0.01, 0.07))
    objs.append(leaf.finish(col))
    objs.append(fillets.finish(col))

    # ------------------------------------------------------------------ architrave, plinths, head cap, linings
    arch = GB("doorwall/door_architrave")
    casing = [(0.0, 0.0), (0.0, 0.0265), (0.0045, 0.0290), (0.0120, 0.0290), (0.0155, 0.0235), (0.0200, 0.0225),
              (0.0840, 0.0225), (0.0890, 0.0255), (0.0985, 0.0255), (0.1040, 0.0220), (0.1130, 0.0120),
              (0.1200, 0.0050), (0.1300, 0.0)]
    PL_H = 0.21
    path = [(-OPEN_HW, PL_H), (-OPEN_HW, OPEN_H), (OPEN_HW, OPEN_H), (OPEN_HW, PL_H)]
    vf = loft_vf(path, casing, closed=False)
    vf = G.jitter_vf(vf, rng, 0.00035)
    arch.add(vf, paint, smooth=True, M=MW)
    for sgn in (-1, 1):
        x_in = sgn * OPEN_HW
        x_out = sgn * (OPEN_HW + 0.150)
        arch.add(bbox_vf(min(x_in, x_out), 0.0, 0.0, max(x_in, x_out), PL_H, 0.036), paint, bevel=(0.0030, 2), M=MW)
        # moulded top of the plinth block
        arch.add(bbox_vf(min(x_in, x_out) - 0.0, PL_H, 0.0, max(x_in, x_out), PL_H + 0.006, 0.0305), paint, bevel=(0.0018, 1), M=MW)
    cap_y = OPEN_H + 0.130
    cap = [(0.0, 0.0), (0.0, 0.021), (0.006, 0.025), (0.016, 0.025), (0.020, 0.021), (0.044, 0.021), (0.048, 0.026),
           (0.058, 0.028), (0.072, 0.026), (0.082, 0.021), (0.090, 0.015), (0.090, 0.0)]
    vf = loft_vf([(-OPEN_HW - 0.140, cap_y), (OPEN_HW + 0.140, cap_y)], cap, closed=False)
    arch.add(G.jitter_vf(vf, rng, 0.0003), paint, smooth=True, M=MW)
    objs.append(arch.finish(col))

    lin = GB("doorwall/door_lining")
    lw = 0.030
    for sgn in (-1, 1):
        x0, x1 = (-OPEN_HW, -OPEN_HW + lw) if sgn < 0 else (OPEN_HW - lw, OPEN_HW)
        lin.add(bbox_vf(x0, 0.0, -0.200, x1, OPEN_H - lw, 0.0), paint, bevel=(0.0012, 1), M=MW)
    lin.add(bbox_vf(-OPEN_HW, OPEN_H - lw, -0.200, OPEN_HW, OPEN_H, 0.0), paint, bevel=(0.0012, 1), M=MW)
    lin.add(bbox_vf(-OPEN_HW + lw, 0.0, -0.200, OPEN_HW - lw, 0.010, -0.0), wood, bevel=(0.0015, 1), M=MW)   # worn threshold
    objs.append(lin.finish(col))

    # ------------------------------------------------------------------ hinges (brass butts, hinge side = right)
    hg = GB("doorwall/door_hinges")
    knuckle = 0.0205
    for yc in HINGES_Y:
        # barrel: five knuckles
        prof = []
        y0 = yc - 2.5 * knuckle
        for i in range(5):
            a0, a1 = y0 + i * knuckle, y0 + (i + 1) * knuckle
            prof += [(0.0052, a0 + 0.0004), (0.0066, a0 + 0.0010), (0.0066, a1 - 0.0010), (0.0052, a1 - 0.0004)]
        prof = [(0.0, prof[0][1])] + prof + [(0.0, prof[-1][1])]
        # lathe about local z -> axis y
        Mb = MW @ SAG @ Matrix.Translation((HINGE_X + 0.0035, 0.0, LZ_F + 0.0010)) @ G.AX_Y
        # lathe profile is (r, z_local); after AX_Y local z -> +y, so give heights relative to yc
        prof_b = [(r, y) for (r, y) in prof]
        vf = lathe_vf(prof_b, 14, M=Mb)
        hg.add(vf, brass_a, smooth=True)
        # finial balls
        for yy in (y0 - 0.003, y0 + 5 * knuckle + 0.003):
            hg.add(G.sphere_vf(0.0050, 10, 6, M=MW @ SAG @ Matrix.Translation((HINGE_X + 0.0035, yy, LZ_F + 0.0010))), brass_a, smooth=True)
        # leaf flap
        fl = bbox_vf(HINGE_X - 0.038, yc - 0.050, LZ_F - 0.0030, HINGE_X + 0.0005, yc + 0.050, LZ_F + 0.0016)
        hg.add(fl, brass_a, bevel=(0.0006, 1), M=MW @ SAG)
        # frame flap (on the lining, mostly hidden in the gap) + screws
        for (sx, sy) in ((-0.026, -0.036), (-0.026, 0.0), (-0.026, 0.036)):
            Ms = MW @ SAG @ Matrix.Translation((HINGE_X + sx, yc + sy, LZ_F + 0.0016))
            hg.add(lathe_vf([(0.0, 0.0016), (0.0024, 0.0014), (0.0034, 0.0006), (0.0034, 0.0), (0.0, 0.0)], 10, M=Ms), brass_a, smooth=True)
    objs.append(hg.finish(col))

    # ------------------------------------------------------------------ knob, rose, escutcheon
    kn = GB("doorwall/door_knob")
    kx, ky = KNOB_XY
    Mk = MW @ SAG @ Matrix.Translation((kx, ky, LZ_F))
    rose = [(0.0, 0.0), (0.0425, 0.0), (0.0425, 0.0012), (0.0400, 0.0022), (0.0372, 0.0027), (0.0346, 0.0031),
            (0.0346, 0.0040), (0.0310, 0.0050), (0.0200, 0.0062), (0.0140, 0.0072), (0.0105, 0.0085), (0.0098, 0.0200), (0.0, 0.0200)]
    kn.add(lathe_vf(rose, 40, M=Mk), brass, smooth=True)
    # ball knob (slightly oblate) with a collar
    zc, Rx, Rz = 0.0450, 0.0300, 0.0275
    a_start = math.radians(-70.0)
    ball = [(0.0, zc + Rz * math.sin(a_start))]
    for i in range(0, 17):
        ang = a_start + (0.5 * PI - a_start) * i / 16.0
        ball.append((Rx * math.cos(ang), zc + Rz * math.sin(ang)))
    ball[-1] = (0.0, ball[-1][1])
    kn.add(lathe_vf(ball, 40, M=Mk), brass, smooth=True)
    # keyhole escutcheon below the knob
    ey = ky - 0.105
    Me = MW @ SAG @ Matrix.Translation((kx, ey, LZ_F))
    pl = G.rrect_path(-0.0165, -0.034, 0.0165, 0.034, 0.0155, 6)
    kn.add(prism_vf(pl, 0.0, 0.0030, M=Me), brass, bevel=(0.0009, 1))
    kh = [(0.0048 * math.cos(math.radians(a)), 0.0065 + 0.0048 * math.sin(math.radians(a))) for a in range(-65, 246, 22)]
    kh += [(-0.0027, -0.0150), (0.0027, -0.0150)]
    kn.add(prism_vf(kh, 0.0028, 0.0034, M=Me), black)
    objs.append(kn.finish(col))

    # ------------------------------------------------------------------ plaque XIII
    pq = GB("doorwall/door_plaque")
    pw, ph = 0.250, 0.120
    py = S.DOOR["plaque_xyz"][2]
    Mp = MW @ SAG @ Matrix.Translation((0.0, py, LZ_F))
    plate = G.rrect_path(-pw / 2, -ph / 2, pw / 2, ph / 2, 0.005, 4)
    pq.add(prism_vf(plate, 0.0, 0.0040, M=Mp), brass, bevel=(0.0013, 2))
    # engraved border (fine black line) and the numerals
    border = [(0.0, 0.0), (0.0009, 0.0), (0.0009, 0.00045), (0.0, 0.00045)]
    pq.add(loft_vf(rect_path(-pw / 2 + 0.011, -ph / 2 + 0.011, pw / 2 - 0.011, ph / 2 - 0.011), [(o, h + 0.0040) for (o, h) in border], closed=True), black, M=Mp)
    pq.add(G.text_vf("XIII", FONT_PLAQUE, 0.098, 0.0007, M=Mp @ Matrix.Translation((0.0, 0.0, 0.0040))), black, closed=False)
    for sx in (-1, 1):
        for sy in (-1, 1):
            Ms = Mp @ Matrix.Translation((sx * (pw / 2 - 0.0085), sy * (ph / 2 - 0.0085), 0.0040))
            pq.add(lathe_vf([(0.0, 0.0017), (0.0022, 0.0014), (0.0033, 0.0006), (0.0033, 0.0), (0.0, 0.0)], 12, M=Ms), brass_a, smooth=True)
    objs.append(pq.finish(col))
    return objs
