"""mod_fireplace_surround.py - marble chimneypiece: shelf, cornice, face plate, architrave, pilasters, plinths, hearth, firebox.

Local frame of every object built here:  origin (cx, Y_F, 0);  +x = world +x,  y = depth into the room (world y - Y_F), z up.
All surround parts share that origin so the object-space marble veins run continuously from one part to the next.
Sweep convention: profile = [(u, h)] clockwise in (u outward, h) with the solid on the inside; path travelled so that its
left normal points away from the solid / opening centre (up the left side, over the top, down the right side).
"""
import math
import numpy as np
import rb_spec as S
import rb_common as rb
import rb_materials as RM
from mod_fireplace_lib import *

FP = S.FIREPLACE
CX = FP["cx"]
Y0 = S.Y_F
LOC = (CX, Y0, 0)

# ---------------------------------------------------------------- dimensions (metres)
HW_SHELF = FP["w"] / 2.0                  # 0.95  mantel shelf half width
HW_BODY = HW_SHELF - 0.055                # 0.895 body (stiles + pilasters) half width
D_FACE = 0.235                            # depth of the front face of the body
D_SHELF = max(FP.get("proj", 0.28) + 0.02, 0.30)  # nosing of the mantel shelf
D_BACK = 0.075                            # back plate of the firebox (stands proud of any wall panelling)
Z_TOP = FP["mantel_z"]                    # mantel shelf top
Z_SH_BOT = Z_TOP - 0.050
Z_CORN_BOT = Z_TOP - 0.110
Z_CAP_TOP = Z_TOP - 0.115
Z_CAP_BOT = Z_TOP - 0.315
Z_LEDGE_BOT = Z_CAP_BOT - 0.040
Z_CORBEL_BOT = Z_LEDGE_BOT - 0.265
Z_PLINTH = 0.100
Z_HEARTH = 0.055
OPEN_HW = FP["opening_w"] / 2.0           # 0.575
OPEN_TOP = min(FP["opening_h"] - 0.05, Z_CAP_BOT - 0.03)   # crown of the arch (0.95)
OPEN_R = 0.17                             # radius of the two rounded top corners
ARCH_W = 0.065                            # architrave moulding width around the opening
X_ARCH = OPEN_HW + ARCH_W                 # 0.64
X_STILE_I = X_ARCH + 0.050                # 0.69  inner stile / pilaster boundary
X_PIL_O = HW_BODY - 0.050                 # 0.845 pilaster / outer stile boundary
HEARTH_HW = 0.86
HEARTH_D = FP["hearth_proj"]
FRIEZE_Z0 = OPEN_TOP + ARCH_W + 0.010     # bottom of the frieze field
FRIEZE_Z1 = Z_CORN_BOT - 0.010            # top of the frieze field
FRIEZE_HW = X_STILE_I - 0.010             # half width of the frieze field


def opening_path(grow=0.0, n_arc=16):
    return rrect_path(-OPEN_HW - grow, OPEN_HW + grow, Z_HEARTH, OPEN_TOP + grow, OPEN_R + grow, n_arc=n_arc)


def box_rot(mb, cx, cy, cz, sx, sy, sz, yaw=0.0, mat=0, faces=("back", "left", "right", "top", "bottom")):
    """Closed box centred at (cx,cy,cz) with full size (sx,sy,sz), rotated by yaw about z."""
    m0 = mb.n
    mb.box(-sx / 2, sx / 2, -sy / 2, sy / 2, -sz / 2, sz / 2, mat=mat, faces=list(faces))
    V = mb.verts[-1]
    c, s = math.cos(yaw), math.sin(yaw)
    x, y = V[:, 0].copy(), V[:, 1].copy()
    V[:, 0] = c * x - s * y + cx
    V[:, 1] = s * x + c * y + cy
    V[:, 2] += cz


# ------------------------------------------------------------------------------------------ shelf + cornice
SHELF_PROFILE = [(0.000, Z_TOP), (0.016, Z_TOP), (0.027, Z_TOP - 0.002), (0.034, Z_TOP - 0.008), (0.038, Z_TOP - 0.016),
                 (0.038, Z_TOP - 0.026), (0.035, Z_TOP - 0.032), (0.028, Z_TOP - 0.036), (0.025, Z_TOP - 0.041),
                 (0.018, Z_TOP - 0.046), (0.012, Z_SH_BOT), (0.000, Z_SH_BOT)]

CORNICE_PROFILE = [(0.000, Z_SH_BOT), (0.066, Z_SH_BOT), (0.066, Z_SH_BOT - 0.010), (0.060, Z_SH_BOT - 0.016),
                   (0.060, Z_SH_BOT - 0.022), (0.044, Z_SH_BOT - 0.027), (0.044, Z_SH_BOT - 0.037),
                   (0.034, Z_SH_BOT - 0.041), (0.034, Z_SH_BOT - 0.047), (0.016, Z_SH_BOT - 0.052),
                   (0.016, Z_CORN_BOT - 0.001), (0.0, Z_CORN_BOT)]


def build_shelf(col, mat):
    mb = MB()
    inset = 0.038
    x0, x1, y1 = -HW_SHELF + inset, HW_SHELF - inset, D_SHELF - inset
    path = np.array([(x0, 0.0), (x0, y1), (x1, y1), (x1, 0.0)])
    sweep(path, SHELF_PROFILE, plane="xy", mb=mb)
    mb.quad((x0, 0, Z_TOP), (x1, 0, Z_TOP), (x1, y1, Z_TOP), (x0, y1, Z_TOP))
    mb.quad((x0, 0, Z_SH_BOT), (x0, y1, Z_SH_BOT), (x1, y1, Z_SH_BOT), (x1, 0, Z_SH_BOT))
    return mb.build("fireplace/mantel_shelf", col, [mat], smooth=True, sharp_angle=38, loc=LOC)


def build_cornice(col, mat):
    mb = MB()
    path = np.array([(-HW_BODY, 0.0), (-HW_BODY, D_FACE), (HW_BODY, D_FACE), (HW_BODY, 0.0)])
    sweep(path, CORNICE_PROFILE, plane="xy", mb=mb)
    return mb.build("fireplace/cornice", col, [mat], smooth=True, sharp_angle=38, loc=LOC)


# ------------------------------------------------------------------------------------------ face plate + architrave
ARCH_PROFILE = [(0.000, D_FACE - 0.020), (0.004, D_FACE + 0.002), (0.010, D_FACE + 0.026), (0.017, D_FACE + 0.030),
                (0.023, D_FACE + 0.026), (0.026, D_FACE + 0.010), (0.031, D_FACE + 0.007), (0.034, D_FACE + 0.014),
                (0.040, D_FACE + 0.018), (0.052, D_FACE + 0.016), (0.058, D_FACE + 0.010), (0.065, D_FACE + 0.001)]


def build_face(col, mat):
    """Flat front plate (jambs + header), side returns, and the moulded architrave around the opening."""
    mb = MB()
    for sgn in (-1, 1):                       # jambs
        xa, xb = sorted((sgn * X_ARCH, sgn * HW_BODY))
        mb.quad((xa, D_FACE, Z_PLINTH), (xb, D_FACE, Z_PLINTH), (xb, D_FACE, Z_CORN_BOT), (xa, D_FACE, Z_CORN_BOT), flip=True)
    outer = opening_path(ARCH_W, n_arc=18)
    top = outer[1:-1]                        # monotonic in x: top run + both corner arcs
    rows = np.zeros((2, len(top), 3))
    rows[0, :, 0], rows[0, :, 1], rows[0, :, 2] = top[:, 0], D_FACE, top[:, 1]
    rows[1, :, 0], rows[1, :, 1], rows[1, :, 2] = top[:, 0], D_FACE, Z_CORN_BOT
    mb.grid(rows, flip=True)
    sweep(opening_path(0.0, n_arc=18), ARCH_PROFILE, plane="xz", mb=mb)
    for sgn in (-1, 1):                       # returns (sides of the body)
        x = sgn * HW_BODY
        mb.quad((x, 0, Z_PLINTH), (x, D_FACE, Z_PLINTH), (x, D_FACE, Z_CORN_BOT), (x, 0, Z_CORN_BOT), flip=(sgn < 0))
    return mb.build("fireplace/face_plate", col, [mat], smooth=True, sharp_angle=38, loc=LOC)


# ------------------------------------------------------------------------------------------ pilasters
PANEL_PROFILE = [(0.000, D_FACE + 0.002), (0.004, D_FACE + 0.011), (0.009, D_FACE + 0.014), (0.016, D_FACE + 0.014),
                 (0.021, D_FACE + 0.010), (0.025, D_FACE + 0.000)]
CAP_PROFILE = [(0.000, D_FACE + 0.006), (0.004, D_FACE + 0.016), (0.010, D_FACE + 0.024), (0.016, D_FACE + 0.026),
               (0.022, D_FACE + 0.022), (0.027, D_FACE + 0.002)]
LEDGE_PROFILE = [(-0.020, D_FACE + 0.004), (-0.020, D_FACE + 0.026), (-0.016, D_FACE + 0.034), (-0.008, D_FACE + 0.037),
                 (0.000, D_FACE + 0.040), (0.010, D_FACE + 0.040), (0.016, D_FACE + 0.035), (0.020, D_FACE + 0.024),
                 (0.020, D_FACE + 0.004)]


def frame_rect(mb, x0, x1, z0, z1, profile=PANEL_PROFILE):
    """Raised moulding frame around the rectangle (profile runs outward from the rectangle edge)."""
    p = rect_path(x0, x1, z0, z1, closed=True)
    sweep(p, profile, closed=True, plane="xz", mb=mb)


def pilaster_field(sgn):
    xa, xb = X_STILE_I + 0.012, X_PIL_O - 0.012
    return (xa, xb) if sgn > 0 else (-xb, -xa)


def build_pilasters(col, mat):
    mb = MB()
    for sgn in (-1, 1):
        lo, hi = pilaster_field(sgn)
        frame_rect(mb, lo + 0.014, hi - 0.014, Z_PLINTH + 0.050, Z_CORBEL_BOT - 0.030)       # shaft panel
        zm = 0.5 * (Z_LEDGE_BOT + Z_CAP_BOT)
        sweep(np.array([(lo - 0.012, zm), (hi + 0.012, zm)]), LEDGE_PROFILE, plane="xz", mb=mb)  # ledge
        frame_rect(mb, lo + 0.004, hi - 0.004, Z_CAP_BOT + 0.010, Z_CAP_TOP - 0.006, profile=CAP_PROFILE)  # capital tablet
        px0, px1 = lo - 0.020, hi + 0.020                                                    # plinth
        mb.box(px0 - 0.010, px1 + 0.010, 0.0, D_FACE + 0.040, 0.0, 0.040, faces=["back", "left", "right", "top"])
        mb.box(px0, px1, 0.0, D_FACE + 0.022, 0.040, Z_PLINTH, faces=["back", "left", "right", "top"])
        mb.box(px0 + 0.006, px1 - 0.006, D_FACE - 0.004, D_FACE + 0.022, Z_PLINTH, Z_PLINTH + 0.010, faces=["back", "left", "right", "top"])
    return mb.build("fireplace/pilasters", col, [mat], smooth=True, sharp_angle=38, loc=LOC)


# ------------------------------------------------------------------------------------------ hearth
def build_hearth(col, mat):
    mb = MB()
    r = 0.05
    inset = 0.022
    hw, hd = HEARTH_HW - inset, HEARTH_D - inset
    pts = [(-hw, 0.0), (-hw, hd - r)]
    pts += [tuple(p) for p in arc_pts(-hw + r, hd - r, r, math.pi, math.pi / 2, 8)[1:]]
    pts += [tuple(p) for p in arc_pts(hw - r, hd - r, r, math.pi / 2, 0.0, 8)[1:]]
    pts.append((hw, 0.0))
    path = np.array(pts)
    prof = [(0.0, Z_HEARTH), (0.010, Z_HEARTH), (0.017, Z_HEARTH - 0.003), (0.022, Z_HEARTH - 0.011),
            (0.022, 0.014), (0.018, 0.005), (0.012, 0.0), (0.0, 0.0)]
    sweep(path, prof, plane="xy", mb=mb)
    poly = np.array(pts)
    top = np.array([(x, y, Z_HEARTH) for x, y in poly])
    bot = np.array([(x, y, 0.0) for x, y in poly])
    mb.poly(top, flip=True)
    mb.poly(bot)
    return mb.build("fireplace/hearth", col, [mat], smooth=True, sharp_angle=38, loc=LOC)


# ------------------------------------------------------------------------------------------ firebox
BACK_HW = OPEN_HW - 0.055
BACK_TOP = OPEN_TOP - 0.035
BACK_R = 0.12


def back_path(n_arc=14):
    return rrect_path(-BACK_HW, BACK_HW, Z_HEARTH, BACK_TOP, BACK_R, n_arc=n_arc)


def build_firebox(col, mat_soot, mat_brick, seed=7, bricks_on=False):
    """Soot-black lining (sides + roof loft, back plate, floor) and brickwork on the back and side walls."""
    R = rb.rng(seed)
    mb = MB()
    fo = opening_path(0.0, n_arc=14)
    bo = back_path(n_arc=14)
    assert len(fo) == len(bo)
    G = np.zeros((2, len(fo), 3))
    G[0, :, 0], G[0, :, 1], G[0, :, 2] = fo[:, 0], D_FACE - 0.020, fo[:, 1]
    G[1, :, 0], G[1, :, 1], G[1, :, 2] = bo[:, 0], D_BACK, bo[:, 1]
    mb.grid(G, flip=False)
    # back plate (convex polygon incl. bottom edge)
    poly = [(x, D_BACK, z) for x, z in bo]
    mb.poly(poly)
    # floor slab inside the opening
    mb.quad((-OPEN_HW, D_FACE - 0.020, Z_HEARTH + 0.002), (OPEN_HW, D_FACE - 0.020, Z_HEARTH + 0.002),
            (BACK_HW, D_BACK, Z_HEARTH + 0.002), (-BACK_HW, D_BACK, Z_HEARTH + 0.002), flip=True)
    lining = mb.build("fireplace/firebox_lining", col, [mat_soot], smooth=True, sharp_angle=40, loc=LOC)
    if not bricks_on:
        return lining, None

    # ---- bricks
    mb2 = MB()
    bh, bl, mortar = 0.068, 0.225, 0.013
    z = Z_HEARTH + 0.004
    row = 0
    xs_lo = -BACK_HW
    while z + bh < BACK_TOP + 0.02:
        zt = z + bh
        # half width available at the TOP of this course (rounded corners)
        hw = BACK_HW
        if zt > BACK_TOP - BACK_R:
            dz = zt - (BACK_TOP - BACK_R)
            hw = BACK_HW - BACK_R + math.sqrt(max(BACK_R * BACK_R - dz * dz, 0.0)) if dz < BACK_R else 0.0
        hw -= 0.004
        if hw > 0.03:
            x = -hw + (0.5 * (bl + mortar) if row % 2 else 0.0)
            if row % 2:
                # half brick at the left end
                segs = [(-hw, -hw + 0.5 * (bl + mortar) - mortar)]
            else:
                segs = []
            while x < hw - 0.01:
                x1 = min(x + bl, hw)
                if x1 - x > 0.04:
                    segs.append((x, x1))
                x += bl + mortar
            for xa, xb in segs:
                if R.random() < 0.05:
                    continue                                      # missing brick
                dep = D_BACK + 0.004 + R.uniform(0.0, 0.007)
                xw = (xb - xa) * R.uniform(0.96, 1.0)
                zh = bh * R.uniform(0.94, 1.0)
                box_rot(mb2, 0.5 * (xa + xb), dep + 0.015, z + 0.5 * zh, xw, 0.030, zh, yaw=R.uniform(-0.015, 0.015), faces=("back", "left", "right", "top", "bottom"))
        z += bh + mortar
        row += 1
    # side walls: long bricks laid along the canted cheeks
    yaw = math.atan2(OPEN_HW - BACK_HW, (D_FACE - 0.020) - D_BACK)
    z = Z_HEARTH + 0.004
    row = 0
    while z + bh < OPEN_TOP - OPEN_R + 0.02:
        for sgn in (-1, 1):
            if R.random() < 0.06:
                continue
            x0 = sgn * (BACK_HW + 0.5 * (OPEN_HW - BACK_HW))
            y0 = 0.5 * (D_BACK + D_FACE - 0.020)
            L = (D_FACE - 0.020 - D_BACK) / math.cos(yaw) * R.uniform(0.9, 0.99)
            box_rot(mb2, x0 - sgn * 0.012, y0, z + 0.5 * bh, 0.026, L, bh * R.uniform(0.94, 1.0), yaw=-sgn * yaw, faces=("back", "left", "right", "top", "bottom"))
        z += bh + mortar
        row += 1
    bricks = mb2.build("fireplace/firebox_bricks", col, [mat_brick], smooth=False, loc=LOC)
    rb.add_bevel(bricks, 0.002, 1)
    return lining, bricks
