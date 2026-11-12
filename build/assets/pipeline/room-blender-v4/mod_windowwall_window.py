"""mod_windowwall_window.py - the W-wall sash window: box frame, two sashes with glazing bars, old uneven glass (some cracked /
missing), reveal linings, architrave, stone stool (deep interior sill) and the panelled apron / window-seat below it, brass fittings.

Frame conventions (see mod_windowwall_util): u = world y (along the wall), v = world z, n = metres proud of the wall plane
x = X_W  (n < 0 = inside the reveal).  EX=(0,1,0) EY=(0,0,1) EN=(1,0,0).
"""
import bpy, bmesh, math
from mathutils import Vector as V, Matrix, noise
import rb_spec as S
import rb_common as rb
import mod_windowwall_util as U
from mod_windowwall_util import MB, EX, EY, EN, basis, mitred_frame, panelled, clip_poly, poly_area

# ------------------------------------------------------------------------------------------------ dimensions (from rb_spec)
CY = S.WINDOW["cy"]
WW = S.WINDOW["width"]
S0, S1 = CY - WW / 2, CY + WW / 2
Z0, Z1 = S.WINDOW["z0"], S.WINDOW["z1"]
PROJ = S.WINDOW["sill_proj"]
TW = S.WALL_T

STOOL_T = 0.045
STOOL_TOP = Z0 + STOOL_T                  # top of the stone stool
JW = 0.075                                # visible width of the box-frame jambs
FR_N0, FR_N1 = -0.120, -0.250             # box frame front / back face (n < 0 = inside the reveal)
CILL_TOP = STOOL_TOP + 0.020
HEAD_T = 0.070
FR_IN_Z0, FR_IN_Z1 = CILL_TOP, Z1 - HEAD_T            # clear inner height of the frame
SASH_Y0 = S0 + JW + 0.002
SASH_W = WW - 2 * JW - 0.004
STILE, BAR, CHECK, BOT_RAIL, TOP_RAIL = 0.055, 0.024, 0.045, 0.085, 0.055
COLS = 3
LOW_N = (-0.145, -0.190)                  # lower (inner) sash front / back face
UP_N = (-0.190, -0.235)                   # upper (outer) sash
H_AVAIL = FR_IN_Z1 - FR_IN_Z0 - 0.012     # keep ~12 mm of running clearance
PANE_H = (H_AVAIL + CHECK - BOT_RAIL - TOP_RAIL - 2 * CHECK - 3 * BAR) / 5.0
PANE_W = (SASH_W - 2 * STILE - (COLS - 1) * BAR) / COLS
H_LOW = BOT_RAIL + 2 * PANE_H + BAR + CHECK
H_UP = CHECK + 3 * PANE_H + 2 * BAR + TOP_RAIL
ZL0 = FR_IN_Z0 + 0.011                    # lower sash is a little proud of the cill (never quite closed)
ZU0 = ZL0 + H_LOW - CHECK - 0.004         # check rails overlap; upper sash has dropped 4 mm

# damaged panes: (sash, row from the sash bottom, column from the F side)
MISSING = {("low", 0, 2)}
CRACKED = {("up", 2, 0): 1, ("low", 1, 1): 2}


# ------------------------------------------------------------------------------------------------ lattice (sash with glazing bars)
def lattice(mb, mat, us, vs, hole, base, n_front, n_back, bevel=0.0012, segs=2):
    """Planar grid frame extruded n_back..n_front: cells (i,j) between us[i..i+1] x vs[j..j+1] unless hole(i,j)."""
    tmp = bmesh.new()
    ncu, ncv = len(us) - 1, len(vs) - 1
    vf, vb = {}, {}

    def vert(store, i, j, n):
        k = (i, j)
        if k not in store:
            store[k] = tmp.verts.new((us[i], vs[j], n))
        return store[k]

    def solid(i, j):
        return 0 <= i < ncu and 0 <= j < ncv and not hole(i, j)

    for j in range(ncv):
        for i in range(ncu):
            if not solid(i, j):
                continue
            a, b, c, d = (i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)
            tmp.faces.new([vert(vf, *a, n_front), vert(vf, *b, n_front), vert(vf, *c, n_front), vert(vf, *d, n_front)])
            tmp.faces.new([vert(vb, *d, n_back), vert(vb, *c, n_back), vert(vb, *b, n_back), vert(vb, *a, n_back)])
            if not solid(i, j - 1):
                tmp.faces.new([vert(vb, *a, n_back), vert(vb, *b, n_back), vert(vf, *b, n_front), vert(vf, *a, n_front)])
            if not solid(i + 1, j):
                tmp.faces.new([vert(vb, *b, n_back), vert(vb, *c, n_back), vert(vf, *c, n_front), vert(vf, *b, n_front)])
            if not solid(i, j + 1):
                tmp.faces.new([vert(vb, *c, n_back), vert(vb, *d, n_back), vert(vf, *d, n_front), vert(vf, *c, n_front)])
            if not solid(i - 1, j):
                tmp.faces.new([vert(vb, *d, n_back), vert(vb, *a, n_back), vert(vf, *a, n_front), vert(vf, *d, n_front)])
    bmesh.ops.recalc_face_normals(tmp, faces=tmp.faces)
    if bevel > 0:
        bmesh.ops.bevel(tmp, geom=list(tmp.edges), offset=bevel, offset_type="OFFSET", segments=segs, affect="EDGES",
                        clamp_overlap=True)
    mb._finish(tmp, mat, base)


def sash_layout(kind):
    """(us, vs, hole_fn, panes) for the lower / upper sash.  panes = [(row, col, u0, u1, v0, v1)] (row 0 = bottom)."""
    us = [0.0, STILE]
    for c in range(COLS):
        us.append(us[-1] + PANE_W)
        if c < COLS - 1:
            us.append(us[-1] + BAR)
    us.append(us[-1] + STILE)
    if kind == "low":
        vs = [0.0, BOT_RAIL, BOT_RAIL + PANE_H, BOT_RAIL + PANE_H + BAR, BOT_RAIL + 2 * PANE_H + BAR, H_LOW]
        rows = 2
    else:
        vs = [0.0, CHECK]
        for r in range(3):
            vs.append(vs[-1] + PANE_H)
            if r < 2:
                vs.append(vs[-1] + BAR)
        vs.append(vs[-1] + TOP_RAIL)
        rows = 3

    def hole(i, j):
        return (i % 2 == 1) and (j % 2 == 1) and 1 <= j <= 2 * rows - 1

    panes = []
    for r in range(rows):
        for c in range(COLS):
            i, j = 2 * c + 1, 2 * r + 1
            panes.append((r, c, us[i], us[i + 1], vs[j], vs[j + 1]))
    return us, vs, hole, panes


# ------------------------------------------------------------------------------------------------ glass
def _wave(u, v, seed, amp, freq=9.0):
    return amp * noise.noise(V((u * freq + seed * 3.17, v * freq - seed * 1.91, seed * 0.77)))


def glass_slab(mb, mat, base, u0, u1, v0, v1, n_mid, thick, seed, cell=0.022, amp=0.0007, tilt=0.0004):
    """Old hand-made window glass: closed thin slab with gentle waviness (local u,v,n -> world via base)."""
    nu = max(3, int(round((u1 - u0) / cell)))
    nv = max(3, int(round((v1 - v0) / cell)))
    tmp = bmesh.new()
    rnd = rb.rng(seed)
    tu, tv = rnd.uniform(-tilt, tilt), rnd.uniform(-tilt, tilt)
    top, bot = [], []
    for j in range(nv + 1):
        rt, rb_ = [], []
        for i in range(nu + 1):
            u = u0 + (u1 - u0) * i / nu
            v = v0 + (v1 - v0) * j / nv
            dn = _wave(u, v, seed, amp) + tu * (u - u0) / (u1 - u0) + tv * (v - v0) / (v1 - v0)
            rt.append(tmp.verts.new((u, v, n_mid + thick / 2 + dn)))
            rb_.append(tmp.verts.new((u, v, n_mid - thick / 2 + dn)))
        top.append(rt)
        bot.append(rb_)
    for j in range(nv):
        for i in range(nu):
            tmp.faces.new([top[j][i], top[j][i + 1], top[j + 1][i + 1], top[j + 1][i]])
            tmp.faces.new([bot[j][i], bot[j + 1][i], bot[j + 1][i + 1], bot[j][i + 1]])
    for i in range(nu):
        tmp.faces.new([bot[0][i], bot[0][i + 1], top[0][i + 1], top[0][i]])
        tmp.faces.new([bot[nv][i + 1], bot[nv][i], top[nv][i], top[nv][i + 1]])
    for j in range(nv):
        tmp.faces.new([bot[j + 1][0], bot[j][0], top[j][0], top[j + 1][0]])
        tmp.faces.new([bot[j][nu], bot[j + 1][nu], top[j + 1][nu], top[j][nu]])
    for f in tmp.faces:
        f.smooth = True
    mb._finish(tmp, mat, base, smooth=True)


def cracked_slab(mb, mat, base, u0, u1, v0, v1, n_mid, thick, seed, severity=1):
    """Pane smashed from an impact point: radial cracks + two irregular ring cracks -> shards with hairline gaps and tiny tilts."""
    rnd = rb.rng(seed)
    cu = rnd.uniform(u0 + 0.35 * (u1 - u0), u1 - 0.35 * (u1 - u0))
    cv = rnd.uniform(v0 + 0.3 * (v1 - v0), v1 - 0.3 * (v1 - v0))
    nrad = 8 + 2 * severity
    angs = sorted(rnd.uniform(0, math.tau) for _ in range(nrad))
    ring_r = [rnd.uniform(0.045, 0.07), rnd.uniform(0.11, 0.15)] if severity > 1 else [rnd.uniform(0.06, 0.09), rnd.uniform(0.16, 0.2)]
    shards = []
    for k in range(nrad):
        a0 = angs[k]
        a1 = angs[(k + 1) % nrad] + (math.tau if k == nrad - 1 else 0.0)
        radii = [0.0] + [r * rnd.uniform(0.85, 1.15) for r in ring_r] + [2.0]
        for m in range(len(radii) - 1):
            r0, r1 = radii[m], radii[m + 1]
            if r0 < 1e-6:
                pts = [(cu, cv), (cu + r1 * math.cos(a0), cv + r1 * math.sin(a0)), (cu + r1 * math.cos(a1), cv + r1 * math.sin(a1))]
            else:
                pts = [(cu + r0 * math.cos(a0), cv + r0 * math.sin(a0)), (cu + r1 * math.cos(a0), cv + r1 * math.sin(a0)),
                       (cu + r1 * math.cos(a1), cv + r1 * math.sin(a1)), (cu + r0 * math.cos(a1), cv + r0 * math.sin(a1))]
            shards.append(pts)
    for pts in shards:
        poly = clip_poly(pts, u0, u1, v0, v1)
        if len(poly) < 3 or abs(poly_area(poly)) < 4e-5:
            continue
        cx = sum(p[0] for p in poly) / len(poly)
        cy_ = sum(p[1] for p in poly) / len(poly)
        gap = 0.00045
        inner = []
        for (x, y) in poly:
            dx, dy = x - cx, y - cy_
            L = math.hypot(dx, dy) or 1.0
            k = max(0.0, (L - gap)) / L
            inner.append((cx + dx * k, cy_ + dy * k))
        if poly_area(inner) < 0:
            inner = inner[::-1]
        tu, tv = rnd.uniform(-0.012, 0.012), rnd.uniform(-0.012, 0.012)
        sh_n = rnd.uniform(-0.0006, 0.0006)
        tilt = (Matrix.Translation((cx, cy_, n_mid + sh_n)) @ Matrix.Rotation(tu, 4, "X") @ Matrix.Rotation(tv, 4, "Y")
                @ Matrix.Translation((-cx, -cy_, -n_mid)))
        mb.prism(inner, n_mid - thick / 2, n_mid + thick / 2, mat, xf=base @ tilt)


def broken_edges(mb, mat, base, u0, u1, v0, v1, n_mid, thick, seed):
    """Missing pane: jagged glass teeth still stuck in the putty around the empty rebate."""
    rnd = rb.rng(seed)
    sides = [("b", u0, v0, u1, v0, 0, 1), ("t", u0, v1, u1, v1, 0, -1), ("l", u0, v0, u0, v1, 1, 0), ("r", u1, v0, u1, v1, -1, 0)]
    for nm, ax, ay, bx, by, ix, iy in sides:
        L = math.hypot(bx - ax, by - ay)
        t = rnd.uniform(0.0, 0.05)
        while t < L - 0.02:
            wd = min(rnd.uniform(0.02, 0.065), L - t)
            ht = rnd.uniform(0.012, 0.085) if rnd.random() < 0.8 else rnd.uniform(0.09, 0.14)
            dxu, dyu = (bx - ax) / L, (by - ay) / L
            p0 = (ax + dxu * t, ay + dyu * t)
            p1 = (ax + dxu * (t + wd), ay + dyu * (t + wd))
            k = rnd.uniform(0.2, 0.8)
            pa = (p0[0] + (p1[0] - p0[0]) * k + ix * ht, p0[1] + (p1[1] - p0[1]) * k + iy * ht)
            ov = 0.004
            poly = [(p0[0] - ix * ov, p0[1] - iy * ov), (p1[0] - ix * ov, p1[1] - iy * ov), pa]
            if poly_area(poly) < 0:
                poly = poly[::-1]
            ang = rnd.uniform(-0.03, 0.03)
            tilt = Matrix.Rotation(ang, 4, "X") if nm in ("l", "r") else Matrix.Rotation(ang, 4, "Y")
            mb.prism(poly, n_mid - thick / 2, n_mid + thick / 2, mat, xf=base @ tilt)
            t += wd + rnd.uniform(0.01, 0.07)


# ------------------------------------------------------------------------------------------------ hardware
def brass_fittings(mb, mat_b, mat_dark):
    """Sash fastener (cam + keep), two sash lifts and the pulley faceplates."""
    def frame(org):
        return Matrix.Translation(V(org)) @ basis(EX, EY, EN)

    z_low_top = ZL0 + H_LOW
    nf, nu = LOW_N[0], UP_N[0]
    # fastener base plate on the lower sash's check rail, cam lever, knob
    B = frame((S.X_W, CY, z_low_top - CHECK / 2))
    mb.box((0, 0, nf + 0.0035), (0.070, 0.026, 0.007), mat_b, bevel=0.0018, xf=B)
    mb.cylinder(B @ V((0, 0, nf + 0.006)), B @ V((0, 0, nf + 0.013)), 0.0085, 0.0075, mat_b, segs=20)
    arc = []
    r_o, r_i, steps = 0.034, 0.024, 14
    for k in range(steps + 1):
        a = math.radians(-20 + 125 * k / steps)
        arc.append((r_o * math.cos(a), r_o * math.sin(a)))
    for k in range(steps, -1, -1):
        a = math.radians(-20 + 125 * k / steps)
        rr = r_i + (r_o - r_i) * 0.35 * (k / steps)
        arc.append((rr * math.cos(a), rr * math.sin(a)))
    mb.prism(arc, nf + 0.012, nf + 0.017, mat_b, xf=B @ Matrix.Translation((-0.012, 0.0, 0.0)), bevel=0.0007)
    mb.cylinder(B @ V((0.012, 0, nf + 0.017)), B @ V((0.012, 0, nf + 0.034)), 0.0034, 0.0026, mat_b, segs=12)
    mb.sphere(B @ V((0.012, 0, nf + 0.037)), 0.0075, mat_b, segs=14, rings=8)
    # keep (hook plate) on the face of the upper sash's check rail, just above the lower sash
    B2 = frame((S.X_W, CY, z_low_top + 0.012))
    mb.box((0, 0, nu + 0.0025), (0.042, 0.022, 0.005), mat_b, bevel=0.0012, xf=B2)
    mb.box((0, 0, nu + 0.009), (0.016, 0.010, 0.010), mat_b, bevel=0.001, xf=B2)
    for sx in (-0.017, 0.017):
        mb.cylinder(B2 @ V((sx, 0, nu + 0.005)), B2 @ V((sx, 0, nu + 0.0062)), 0.0032, 0.0030, mat_dark, segs=8)
    # two sash lifts (bar handles) on the lower sash's bottom rail
    for dy in (-0.31, 0.31):
        B3 = frame((S.X_W, CY + dy, ZL0 + BOT_RAIL / 2))
        mb.box((0, 0, nf + 0.002), (0.074, 0.016, 0.004), mat_b, bevel=0.0010, xf=B3)
        pts = [(-0.030, 0.0, nf + 0.004), (-0.030, 0.0, nf + 0.020), (-0.020, 0.0, nf + 0.027), (0.020, 0.0, nf + 0.027),
               (0.030, 0.0, nf + 0.020), (0.030, 0.0, nf + 0.004)]
        mb.tube([B3 @ V(p) for p in pts], 0.0030, mat_b, sides=8)
    # pulley faceplates on each jamb near the head
    for sy in (S0 + JW / 2, S1 - JW / 2):
        B4 = frame((S.X_W, sy, Z1 - HEAD_T - 0.15))
        mb.box((0, 0, FR_N0 + 0.0015), (0.040, 0.095, 0.0035), mat_b, bevel=0.0012, xf=B4)
        mb.cylinder(B4 @ V((0, 0.0, FR_N0 + 0.0035)), B4 @ V((0, 0.0, FR_N0 + 0.0042)), 0.012, 0.012, mat_dark, segs=20)


# ------------------------------------------------------------------------------------------------ main builder
def build_window(col, M):
    """M = dict of materials: paint_window, paint_wainscot, gilt, stone, glass, brass, brass_dark."""
    out = {}
    O = (S.X_W, CY, 0)                                         # origin for the window objects (wall plane, window centre, floor)
    w3 = lambda y, z, n: V((S.X_W + n, y, z))
    pw = M["paint_window"]

    # ======================================================================= box frame
    mb = MB("windowwall/frame")
    for (ya, yb) in ((S0, S0 + JW), (S1 - JW, S1)):                                         # jambs
        mb.box_ab(w3(ya, STOOL_TOP, FR_N1), w3(yb, Z1 - 0.004, FR_N0), pw, bevel=0.0015)
    mb.box_ab(w3(S0, Z1 - HEAD_T, FR_N1), w3(S1, Z1, FR_N0), pw, bevel=0.0015)               # head
    mb.box_ab(w3(S0 + JW, STOOL_TOP, FR_N1), w3(S1 - JW, CILL_TOP, FR_N0 + 0.020), pw, bevel=0.0015)   # cill
    for ya, sgn in ((S0 + JW, 1), (S1 - JW, -1)):                                           # staff bead + parting bead
        a, b = sorted((ya, ya + sgn * 0.012))
        mb.box_ab(w3(a, CILL_TOP, FR_N0 - 0.004), w3(b, Z1 - HEAD_T, FR_N0), pw, bevel=0.0012)
        a, b = sorted((ya, ya + sgn * 0.010))
        mb.box_ab(w3(a, CILL_TOP, (LOW_N[1] + UP_N[0]) / 2 - 0.004), w3(b, Z1 - HEAD_T, (LOW_N[1] + UP_N[0]) / 2 + 0.004), pw, bevel=0.0008)
    out["frame"] = mb.to_object(col, origin=O)

    # ======================================================================= sashes + glass
    mbs = MB("windowwall/sashes")
    glass = MB("windowwall/glass")
    mat_g = M["glass"]
    for kind, zb, (nf, nb) in (("low", ZL0, LOW_N), ("up", ZU0, UP_N)):
        us, vs, hole, panes = sash_layout(kind)
        base = Matrix.Translation(V((S.X_W, SASH_Y0, zb))) @ basis(EX, EY, EN)
        lattice(mbs, pw, us, vs, hole, base, nf, nb, bevel=0.0013, segs=2)
        for (r, c, u0, u1, v0, v1) in panes:
            seed = (1 if kind == "low" else 2) * 100 + r * 10 + c
            nmid = (nf + nb) / 2 - 0.004                                  # glass sits towards the outside of the rebate
            inf = 0.005
            key = (kind, r, c)
            if key in MISSING:
                broken_edges(glass, mat_g, base, u0, u1, v0, v1, nmid, 0.0026, seed)
            elif key in CRACKED:
                cracked_slab(glass, mat_g, base, u0 - inf, u1 + inf, v0 - inf, v1 + inf, nmid, 0.0026, seed, CRACKED[key])
            else:
                glass_slab(glass, mat_g, base, u0 - inf, u1 + inf, v0 - inf, v1 + inf, nmid, 0.0026, seed)
    out["sashes"] = mbs.to_object(col, origin=O)
    og = glass.to_object(col, origin=O, smooth_angle=None)
    og.visible_shadow = False                         # shadow rays ignore the panes so the moon reaches the room
    og["rb_note"] = "visible_shadow=False: sun/moon light passes the panes (otherwise Cycles blocks it at the glass)"
    out["glass"] = og

    # ======================================================================= hardware
    mbh = MB("windowwall/hardware")
    brass_fittings(mbh, M["brass"], M["brass_dark"])
    out["hardware"] = mbh.to_object(col, origin=O)

    # ======================================================================= reveal linings (panelled) + soffit
    mbl = MB("windowwall/lining")
    pl = M["paint_wainscot"]
    lin_t = 0.020
    lin_depth = -FR_N0
    z_a, z_b = STOOL_TOP, Z1 - lin_t
    hh = z_b - z_a
    cells = [(0.020, 0.045, lin_depth - 0.020, 0.88), (0.020, 0.99, lin_depth - 0.020, hh - 0.045)]
    for org, e_x, e_n in ((V((S.X_W, S0, z_a)), V((-1, 0, 0)), V((0, 1, 0))),                  # left jamb  (u = deeper into the wall)
                          (V((S.X_W - lin_depth, S1, z_a)), V((1, 0, 0)), V((0, -1, 0)))):     # right jamb
        panelled(mbl, pl, org, e_x, EY, e_n, lin_depth, hh, lin_t, cells=cells, recess=0.007, bead=0.006, bead_h=0.005, bevel=0.0010)
    wsoff = WW - 2 * lin_t
    panelled(mbl, pl, V((S.X_W, S0 + lin_t, Z1)), V((0, 1, 0)), V((-1, 0, 0)), V((0, 0, -1)), wsoff, lin_depth, lin_t,
             cells=[(0.045, 0.020, wsoff - 0.045, lin_depth - 0.020)], recess=0.007, bead=0.006, bead_h=0.005, bevel=0.0010)
    out["lining"] = mbl.to_object(col, origin=O)

    # ======================================================================= architrave (3 mitred sides) on the wall face
    mba = MB("windowwall/architrave")
    prof = [(0.0, 0.0), (0.0, 0.018), (0.004, 0.0245), (0.010, 0.0268), (0.0165, 0.0245), (0.019, 0.0185), (0.022, 0.0182),
            (0.041, 0.0182), (0.047, 0.0172), (0.054, 0.0208), (0.061, 0.0228), (0.068, 0.0212), (0.074, 0.0150), (0.079, 0.0070),
            (0.082, 0.0020), (0.082, 0.0)]
    mitred_frame(mba, pl, prof, V((S.X_W, S0 + lin_t, STOOL_TOP)), EX, EY, EN, WW - 2 * lin_t, Z1 - lin_t - STOOL_TOP,
                 sides=("right", "top", "left"))
    out["architrave"] = mba.to_object(col, origin=O)

    # ======================================================================= stool (deep interior sill, projects PROJ into the room)
    mbst = MB("windowwall/sill_stool")
    prof = [(-0.300, Z0), (PROJ - 0.016, Z0), (PROJ - 0.008, Z0 + 0.003), (PROJ - 0.002, Z0 + 0.010)]
    cx_, cz_ = PROJ - 0.014, Z0 + STOOL_T - 0.014                           # bullnose arc centre
    for k in range(0, 7):
        a = math.radians(90 * k / 6)
        prof.append((cx_ + 0.014 * math.cos(a), cz_ + 0.014 * math.sin(a)))
    prof.append((-0.300, Z0 + STOOL_T))
    mbst.sweep_straight(prof, V((S.X_W, S0 - 0.100, 0)), V((S.X_W, S1 + 0.100, 0)), EN, EY, M["stone"])
    out["stool"] = mbst.to_object(col, origin=O)

    # ======================================================================= panelled apron / window-seat front below the stool
    mbap = MB("windowwall/apron")
    pa, gilt = M["paint_wainscot"], M["gilt"]
    y_a, y_b = S0 - 0.085, S1 + 0.085
    Wa = y_b - y_a
    a_thick = 0.032
    n_front = PROJ - 0.025
    n_back = n_front - a_thick
    z_p = 0.165
    mbap.box_ab((S.X_W, y_a - 0.012, 0.0), (S.X_W + n_front + 0.012, y_b + 0.012, z_p - 0.012), pa, bevel=0.002)          # plinth
    mbap.box_ab((S.X_W, y_a - 0.006, z_p - 0.012), (S.X_W + n_front + 0.006, y_b + 0.006, z_p), pa, bevel=0.0025)         # plinth cap
    cells_f = panelled(mbap, pa, V((S.X_W + n_back, y_a, z_p)), EX, EY, EN, Wa, Z0 - z_p, a_thick,
                       nx=3, ny=1, stile=0.075, rail=0.070, mid_s=0.070, recess=0.011, bead=0.007, bead_h=0.0075, bevel=0.0013)
    for (u0, v0, u1, v1) in cells_f:                                             # gilt fillet inside each field
        inset, fw, fh_ = 0.020, 0.0035, 0.0030
        n_surf = n_back + a_thick - 0.011
        for (a0, b0, a1, b1) in ((u0 + inset, v0 + inset, u1 - inset, v0 + inset + fw), (u0 + inset, v1 - inset - fw, u1 - inset, v1 - inset),
                                 (u0 + inset, v0 + inset, u0 + inset + fw, v1 - inset), (u1 - inset - fw, v0 + inset, u1 - inset, v1 - inset)):
            mbap.box_ab(w3(y_a + a0, z_p + b0, n_surf), w3(y_a + a1, z_p + b1, n_surf + fh_), gilt, bevel=0.0004, segs=1)
    for end in (0, 1):                                                            # end returns, visible from the room corners
        if end == 0:
            org, e_x, e_n = V((S.X_W, y_a + a_thick, z_p)), V((1, 0, 0)), V((0, -1, 0))
        else:
            org, e_x, e_n = V((S.X_W + n_front, y_b - a_thick, z_p)), V((-1, 0, 0)), V((0, 1, 0))
        panelled(mbap, pa, org, e_x, EY, e_n, n_front, Z0 - z_p, a_thick, nx=1, ny=1, stile=0.040, rail=0.070,
                 recess=0.011, bead=0.006, bead_h=0.007, bevel=0.0013)
    out["apron"] = mbap.to_object(col, origin=O)
    return out
