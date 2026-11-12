"""mod_bookcases_carcass.py - the architecture of one arched bookcase (pilasters, cornice, arch, shelves, base cabinet).

Local frame of a case:  x centred on the case (-W/2 .. +W/2), y = distance from the wall (0 = wall, D = front of cornice),
z up from the floor.  The case origin sits at (centre x, wall plane y, 0).
"""
import math
from mathutils import Vector, Matrix
import mod_bookcases_geo as G
from mod_bookcases_geo import MB, V


class P:
    """geometry parameters for one case (all metres).  Proportions measured on the fireplace photo, scaled to the rb_spec anchors."""

    def __init__(self, W, D, H, HB):
        self.W, self.D, self.H, self.HB = W, D, H, HB
        self.OH = 0.045                      # ear overhang beyond the pilaster outer face
        self.PW = 0.135                      # pilaster width
        self.XB = W / 2 - self.OH            # body half width
        self.XI = self.XB - self.PW          # interior (opening) half width
        self.YF = D - 0.045                  # pilaster / frame front plane
        self.YD = self.YF - 0.010            # door front plane
        self.YS = self.YF - 0.006            # shelf front edge
        self.YBACK = 0.062                   # front face of the back planks
        # vertical layout (top down from H)
        self.Z_EAR_TOP = H - 0.17
        self.Z_EAR_BOT = self.Z_EAR_TOP - 0.08
        self.Z_BLK_U = (self.Z_EAR_BOT - 0.135, self.Z_EAR_BOT)           # upper capital block
        self.Z_MOULD = (self.Z_BLK_U[0] - 0.026, self.Z_BLK_U[0])        # moulding strip between the blocks
        self.Z_BLK_L = (self.Z_MOULD[0] - 0.14, self.Z_MOULD[0])         # lower capital block
        self.Z_SPRING = self.Z_MOULD[0]                                   # arch springline (= pilaster capital moulding)
        self.Z_IN_CROWN = H - 0.11
        # lower (base cabinet) layout
        self.Z_COUNTER = (HB - 0.03, HB)
        self.Z_PLINTH = 0.125
        self.Z_DOOR = (0.150, HB - 0.065)
        # upper bays: shelf tops measured on the photo (counter 0.80 -> springline 2.34), squeezed to the counter at HB
        k = (self.Z_SPRING - HB) / (2.34 - 0.80)
        self.shelf_tops = [HB + 0.483 * k, HB + (0.483 + 0.417) * k, HB + (0.483 + 0.417 + 0.497) * k]   # C, B, A (bottom up)
        self.SHELF_T = 0.024
        # arcs
        rise_in = self.Z_IN_CROWN - self.Z_SPRING
        self.R_in = (self.XI ** 2 + rise_in ** 2) / (2 * rise_in)
        self.CZ_in = self.Z_IN_CROWN - self.R_in
        self.rise_out = 0.17
        self.x_arc = 0.55                    # where the outer arc leaves the ear
        self.MOULD_H = 0.080
        self.R_out = (self.x_arc ** 2 + self.rise_out ** 2) / (2 * self.rise_out)
        self.CZ_out = H - self.R_out         # centre of the outermost arc (moulding top)
        self.R_base = self.R_out - self.MOULD_H          # base line arc (moulding bottom)
        self.x_base = math.sqrt(max(self.R_base ** 2 - (self.Z_EAR_BOT - self.CZ_out) ** 2, 0.0))

    def arch_z(self, x):
        """underside of the arched head at lateral position x (inner arc); outside the opening returns the springline"""
        ax = abs(x)
        if ax > self.XI + 1e-9:
            return self.Z_SPRING
        return self.CZ_in + math.sqrt(max(self.R_in ** 2 - ax ** 2, 0.0))

    def shelf_sag(self, x):
        """downward bow of a shelf board at x (m)"""
        u = max(-1.0, min(1.0, x / self.XI))
        return 0.004 * (1.0 - u * u)


# ----------------------------------------------------------------------------------------------------------------------------
# helpers

def flute_profile(x0, x1, y_front, n=5, fin=0.0062, margin=0.0095, depth=0.0075, pts=6):
    """front edge of a fluted shaft from x1 back to x0 (right to left), list of (x, y)"""
    fw = ((x1 - x0) - 2 * margin - (n - 1) * fin) / n
    out = [(x1, y_front)]
    x = x1 - margin
    out.append((x, y_front))
    for i in range(n):
        for k in range(1, pts):
            t = k / pts
            out.append((x - fw * t, y_front - depth * math.sin(math.pi * t) ** 0.8))
        x -= fw
        out.append((x, y_front))
        if i < n - 1:
            x -= fin
            out.append((x, y_front))
    out.append((x0, y_front))
    clean = []
    for p in out:
        if not clean or abs(p[0] - clean[-1][0]) > 1e-7 or abs(p[1] - clean[-1][1]) > 1e-7:
            clean.append(p)
    return clean


def fluted_shaft(mb, xa, xb, y_back, y_front, z0, z1, mat, flat=0.055, **kw):
    """pilaster shaft with squared-off stopped flutes: plain bands of height `flat` at both ends"""
    fp = flute_profile(xa, xb, y_front, **kw)
    poly = [(xa, y_back), (xb, y_back)] + fp
    mb.prism(poly, z0 + flat, z1 - flat, mat)
    mb.box_min((xa, y_back, z0), (xb, y_front, z0 + flat), mat)
    mb.box_min((xa, y_back, z1 - flat), (xb, y_front, z1), mat)


def rosette(mb, c, r=0.02, mat=0, petals=6, h=0.004):
    """small gilt flower on a block face looking along +y"""
    cx, cy, cz = c
    for i in range(petals):
        a = math.tau * i / petals + 0.3
        mb.sphere((cx + math.cos(a) * r * 0.62, cy + h * 0.5, cz + math.sin(a) * r * 0.62), r * 0.34, 10, 6, mat, True, scale=(1, 0.45, 1))
    mb.sphere((cx, cy + h * 0.9, cz), r * 0.30, 10, 6, mat, True, scale=(1, 0.7, 1))


def _field(mb, x0, x1, z0, z1, y, rise, bev, mat=0):
    """raised field of a panel: bevelled frustum looking at +y"""
    vs = []
    for (xx, zz, yy) in ((x0, z0, y), (x1, z0, y), (x1, z1, y), (x0, z1, y),
                         (x0 + bev, z0 + bev, y + rise), (x1 - bev, z0 + bev, y + rise), (x1 - bev, z1 - bev, y + rise), (x0 + bev, z1 - bev, y + rise)):
        vs.append((xx, yy, zz))
    fs = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    mb.add(vs, fs, mat, False)


def knob(mb, c, r, mat=0):
    """small brass cabinet knob on a back plate, pointing +y from point c"""
    x, y, z = c
    prof = [(0.0, 0.0), (r * 1.15, 0.0), (r * 1.15, 0.0022), (r * 0.55, 0.0030), (r * 0.30, 0.006), (r * 0.30, 0.012), (r * 0.62, 0.0135),
            (r * 0.78, 0.017), (r * 0.78, 0.0205), (r * 0.5, 0.0245), (0.0, 0.0255)]
    mb.lathe(prof, 18, mat, True, Matrix.Translation(V((x, y, z))) @ Matrix.Rotation(-math.pi / 2, 4, "X"))


# ----------------------------------------------------------------------------------------------------------------------------
# main builder

def build(p: P, rng):
    """returns dict of MB builders by material group: v (vertical-grain oak), h (horizontal-grain oak), paint (painted base cabinet),
    dark (dark backing), gilt, brass"""
    v, h, pt, dk, gl, br = MB(), MB(), MB(), MB(), MB(), MB()
    XB, XI, YF, YD, YS, HB = p.XB, p.XI, p.YF, p.YD, p.YS, p.HB
    zc0, zc1 = p.Z_COUNTER

    def jitter(a):
        return rng.uniform(-a, a)

    # ================================================================== back: dark backing + vertical V-jointed planks, up to the arch
    nn = 40
    outline = [(-XI, HB), (XI, HB)]
    for k in range(nn + 1):
        x = XI - 2 * XI * k / nn
        outline.append((x, p.arch_z(x) + 0.02))
    dk.prism_xz(outline, 0.015, p.YBACK - 0.014, 0)
    nplank = 8
    pw_ = 2 * XI / nplank
    for i in range(nplank):
        xa = -XI + i * pw_ + 0.0016
        xb = -XI + (i + 1) * pw_ - 0.0016
        yb = p.YBACK + jitter(0.0012)
        poly = [(xa, HB), (xb, HB)]
        nk = 6
        for k in range(nk + 1):
            x = xb + (xa - xb) * k / nk
            poly.append((x, p.arch_z(x) + 0.012))
        v.prism_xz(poly, yb - 0.016, yb, 0)

    # ================================================================== pilasters (left / right)
    for s in (-1, 1):
        xa, xb = (-XB, -XI) if s < 0 else (XI, XB)
        xm = (xa + xb) / 2
        # solid carcass end (hidden core), slightly narrower than the visible blocks to avoid coplanar faces
        v.box_min((xa + 0.002, 0.0, 0.2), (xb - 0.002, YF - 0.014, p.Z_BLK_U[1]), 0)
        # --- lower, painted part
        pt.box_min((xa, 0.0, 0.0), (xb, YF + 0.010, 0.145), 0)                                   # base block
        fluted_shaft(pt, xa, xb, 0.0, YF, 0.145, zc0 - 0.115, 0, flat=0.05)                         # fluted shaft
        pt.box_min((xa, 0.0, zc0 - 0.115), (xb, YF + 0.010, zc0), 0)                              # capital block
        pt.box_min((xa + 0.018, YF + 0.010, zc0 - 0.097), (xb - 0.018, YF + 0.0145, zc0 - 0.018), 0)   # raised panel
        rosette(gl, (xm, YF + 0.0145, zc0 - 0.0575), 0.017, 0, 6, 0.0035)
        # --- upper part
        v.box_min((xa, 0.0, HB), (xb, YF + 0.012, HB + 0.085), 0)                                 # base block
        v.box_min((xa, 0.0, HB + 0.085), (xb, YF + 0.017, HB + 0.098), 0)                         # cap step
        fluted_shaft(v, xa, xb, 0.0, YF, HB + 0.098, p.Z_BLK_L[0], 0, flat=0.065)
        zl0, zl1 = p.Z_BLK_L
        v.box_min((xa, 0.0, zl0), (xb, YF + 0.012, zl1), 0)                                       # lower capital block
        v.box_min((xa + 0.017, YF + 0.012, zl0 + 0.020), (xb - 0.017, YF + 0.0165, zl1 - 0.020), 0)
        rosette(gl, (xm, YF + 0.0165, (zl0 + zl1) / 2), 0.021, 0, 6, 0.004)
        zm0, zm1 = p.Z_MOULD
        v.box_min((xa, 0.0, zm0), (xb, YF + 0.019, zm1), 0)                                       # moulding strip
        zu0, zu1 = p.Z_BLK_U
        v.box_min((xa, 0.0, zu0), (xb, YF + 0.012, zu1), 0)                                       # upper capital block
        v.box_min((xa + 0.017, YF + 0.012, zu0 + 0.020), (xb - 0.017, YF + 0.0165, zu1 - 0.020), 0)
        br.sphere((xm, YF + 0.0165, (zu0 + zu1) / 2), 0.0075, 14, 7, 0, True, scale=(1, 0.55, 1))   # brass boss

    # ================================================================== arched head (frieze + arch band), full depth
    poly = [(-XB + 0.003, p.Z_SPRING), (-XI, p.Z_SPRING)]
    for k in range(1, nn):
        x = -XI + 2 * XI * k / nn
        poly.append((x, p.arch_z(x)))
    poly += [(XI, p.Z_SPRING), (XB - 0.003, p.Z_SPRING), (XB - 0.003, p.Z_EAR_BOT), (p.x_base, p.Z_EAR_BOT)]
    for k in range(1, nn):
        x = p.x_base - 2 * p.x_base * k / nn
        poly.append((x, p.CZ_out + math.sqrt(p.R_base ** 2 - x * x)))
    poly += [(-p.x_base, p.Z_EAR_BOT), (-XB + 0.003, p.Z_EAR_BOT)]
    h.prism_xz(poly, 0.0, YF, 0)
    # thin bead running along the inner arch edge on the front face
    inner_pts = [(-XI + 2 * XI * k / nn, p.arch_z(-XI + 2 * XI * k / nn)) for k in range(nn + 1)]
    fr = G.path_frames_xz(inner_pts, YF, normal_up=False)
    bead = [(0.0, 0.0), (0.006, 0.0), (0.0085, 0.004), (0.0085, 0.010), (0.006, 0.014), (0.0, 0.014)]
    h.sweep(fr, bead, False, 0, True)

    # ---- crown cornice: left return, left ear, arc, right ear, right return
    prof = [(-0.020, 0.000), (0.014, 0.000), (0.014, 0.004), (0.030, 0.009), (0.045, 0.016), (0.045, 0.022), (0.030, 0.028),
            (0.030, 0.037), (0.038, 0.043), (0.038, 0.052), (0.028, 0.058), (0.034, 0.063), (0.034, 0.074), (0.016, 0.080), (-0.020, 0.080)]
    zE = p.Z_EAR_BOT
    pts = [V((-XB, 0.0, zE)), V((-XB, YF, zE)), V((-p.x_base, YF, zE))]
    seg_n = [V((0, 0, 1)), V((0, 0, 1))]
    seg_d = [V((-1, 0, 0)), V((0, 1, 0))]
    na = 40
    for k in range(1, na):
        x = -p.x_base + 2 * p.x_base * k / na
        pts.append(V((x, YF, p.CZ_out + math.sqrt(p.R_base ** 2 - x * x))))
    pts.append(V((p.x_base, YF, zE)))
    arcp = pts[2:]
    for i in range(len(arcp) - 1):
        t = (arcp[i + 1] - arcp[i]).normalized()
        seg_n.append(V((-t.z, 0, t.x)))
        seg_d.append(V((0, 1, 0)))
    pts += [V((XB, YF, zE)), V((XB, 0.0, zE))]
    seg_n += [V((0, 0, 1)), V((0, 0, 1))]
    seg_d += [V((0, 1, 0)), V((1, 0, 0))]
    h.sweep(G.seg_frames(pts, seg_n, seg_d, False), prof, False, 0, True)

    # ================================================================== counter top with moulded edge
    h.box_min((-XB, 0.0, zc0), (XB, YF, zc1), 0)
    cprof = [(-0.02, 0.0), (0.012, 0.0), (0.012, 0.004), (0.030, 0.008), (0.037, 0.014), (0.037, 0.022), (0.030, 0.030), (-0.02, 0.030)]
    cp = [V((-XB, 0.0, zc0)), V((-XB, YF, zc0)), V((XB, YF, zc0)), V((XB, 0.0, zc0))]
    h.sweep(G.seg_frames(cp, [V((0, 0, 1))] * 3, [V((-1, 0, 0)), V((0, 1, 0)), V((1, 0, 0))], False), cprof, False, 0, True)

    # ================================================================== base cabinet: plinth, apron, doors
    pt.box_min((-XI, 0.0, 0.0), (XI, YF - 0.020, p.Z_PLINTH), 0)
    ppts = [V((-XI, YF - 0.020, p.Z_PLINTH)), V((XI, YF - 0.020, p.Z_PLINTH))]
    pt.sweep(G.seg_frames(ppts, [V((0, 0, 1))], [V((0, 1, 0))], False),
             [(-0.01, 0.0), (0.012, 0.0), (0.020, 0.004), (0.020, 0.016), (0.010, 0.024), (-0.01, 0.024)], False, 0, True)
    dk.box_min((-XI, 0.03, p.Z_PLINTH), (XI, YD - 0.030, zc0), 0)           # dark carcass behind the doors
    pt.box_min((-XI, 0.03, p.Z_DOOR[1]), (XI, YD - 0.004, zc0), 0)           # apron under the counter
    zd0, zd1 = p.Z_DOOR
    gap = 0.0015
    for side in (-1, 1):
        xa = gap if side > 0 else -XI + 0.003
        xb = XI - 0.003 if side > 0 else -gap
        zt = zd1 + jitter(0.0015)
        zb = zd0 + jitter(0.0015)
        yb = YD - 0.021
        sw, rw_t, rw_b = 0.062, 0.062, 0.078
        pt.box_min((xa, yb, zb), (xa + sw, YD, zt), 0)
        pt.box_min((xb - sw, yb, zb), (xb, YD, zt), 0)
        pt.box_min((xa + sw, yb, zb), (xb - sw, YD, zb + rw_b), 0)
        pt.box_min((xa + sw, yb, zt - rw_t), (xb - sw, YD, zt), 0)
        px0, px1, pz0, pz1 = xa + sw, xb - sw, zb + rw_b, zt - rw_t
        pt.box_min((px0 - 0.004, yb, pz0 - 0.004), (px1 + 0.004, YD - 0.011, pz1 + 0.004), 0)       # recessed panel
        m = 0.020
        fx0, fx1, fz0, fz1 = px0 + m, px1 - m, pz0 + m, pz1 - m
        _field(pt, fx0, fx1, fz0, fz1, YD - 0.011, 0.007, 0.013)                                      # raised field
        loop = G.rect_loop(px0, px1, pz0, pz1)
        pt.sweep(G.loop_frames_xz(loop, YD, out_sign=-1.0),
                 [(-0.011, 0.0), (0.0035, 0.0), (0.0075, 0.0035), (0.0075, 0.011), (0.003, 0.0145), (-0.011, 0.0145)], True, 0, True)
        # gilt fillets: bead crest, around the raised field, near the outer edge of the frame
        fil = lambda hw: [(-0.002, -hw), (0.0014, -hw), (0.0014, hw), (-0.002, hw)]
        gl.sweep(G.loop_frames_xz(G.rect_loop(px0 + 0.0085, px1 - 0.0085, pz0 + 0.0085, pz1 - 0.0085), YD + 0.0075), fil(0.0022), True, 0)
        gl.sweep(G.loop_frames_xz(G.rect_loop(fx0 - 0.003, fx1 + 0.003, fz0 - 0.003, fz1 + 0.003), YD - 0.011), fil(0.0018), True, 0)
        gl.sweep(G.loop_frames_xz(G.rect_loop(xa + 0.0105, xb - 0.0105, zb + 0.0105, zt - 0.0105), YD), fil(0.0015), True, 0)
        kx = (-gap - 0.034) if side < 0 else (gap + 0.034)
        knob(br, (kx, YD, (zd0 + zd1) / 2 + 0.01), 0.0125)

    # ================================================================== shelves (slightly bowed boards)
    n = 24
    for zt in p.shelf_tops:
        top = []
        for k in range(n + 1):
            x = -XI - 0.01 + (2 * XI + 0.02) * k / n
            top.append((x, zt - p.shelf_sag(x)))
        bot = [(x, z - p.SHELF_T) for (x, z) in top]
        h.prism_xz(top + bot[::-1], p.YBACK - 0.004, YS, 0)
    return dict(v=v, h=h, paint=pt, dark=dk, gilt=gl, brass=br)
