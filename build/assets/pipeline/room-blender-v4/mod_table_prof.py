"""mod_table_prof.py - 2D profiles of the table (pure python, no bpy; `python -I mod_table_prof.py plot out.png` draws them).

All profiles are lists of (u_or_r, z) in metres.  Rim/apron profiles use u = outward offset from the outer ellipse
(negative = towards the table centre).  Turned profiles (leg, pedestal) use r = radius from the turning axis.
Edge material markers: 0 = wood, 1 = brass (polished), 2 = brass (aged).
"""
import math

# --------------------------------------------------------------------------------------------- vertical layout
H = 0.78                       # felt top (rb_spec.TABLE["h"]); every level below is relative to it
RIM_W = 0.088                  # rim width (inner edge at u = -RIM_W)
RIM_BOT = H - 0.0175           # underside of the rim
RIM_OUT_TOP = H + 0.0185       # outer top edge (sharp-corner position, before the small bullnose fillet)
RIM_CREST = H + 0.0235         # highest point of the rim top (convex top)
RIM_IN_TOP = H + 0.0215
BAND_BOT = RIM_BOT - 0.030     # bottom of the cove moulding under the rim
APRON_BOT = BAND_BOT - 0.095
BLOCK_BOT = APRON_BOT - 0.025  # underside of the corner blocks = top of the turned legs


def set_height(h):
    """Re-derive every level from the felt height."""
    global H, RIM_BOT, RIM_OUT_TOP, RIM_CREST, RIM_IN_TOP, BAND_BOT, APRON_BOT, BLOCK_BOT
    H = h
    RIM_BOT = H - 0.0175
    RIM_OUT_TOP = H + 0.0185
    RIM_CREST = H + 0.0235
    RIM_IN_TOP = H + 0.0215
    BAND_BOT = RIM_BOT - 0.030
    APRON_BOT = BAND_BOT - 0.095
    BLOCK_BOT = APRON_BOT - 0.025


# --------------------------------------------------------------------------------------------- helpers
def _sub(a, b):
    return (a[0] - b[0], a[1] - b[1])


def _len(a):
    return math.hypot(a[0], a[1])


def fillet(pts, setbacks, seg=3, mats=None, closed=True, clamp=0.49):
    """Round the corners of a polygon / polyline.  setbacks[i] = distance cut off both edges at corner i (0 = sharp);
    seg may be an int or a per-corner list.  Returns (points, edge_mats): edge_mats[k] = material of the edge leaving
    point k.  A fillet arc inherits the material of the edge entering its corner."""
    n = len(pts)
    mats = mats or [0] * n
    out, om = [], []
    for i in range(n):
        p = pts[i]
        sb = setbacks[i]
        sg = seg[i] if isinstance(seg, (list, tuple)) else seg
        if (not closed and (i == 0 or i == n - 1)) or sb <= 1e-9:
            out.append((p[0], p[1]))
            om.append(mats[i])
            continue
        pp = pts[(i - 1) % n]
        pn = pts[(i + 1) % n]
        d1 = _sub(pp, p)
        d2 = _sub(pn, p)
        l1, l2 = _len(d1), _len(d2)
        s1 = min(sb, l1 * clamp)
        s2 = min(sb, l2 * clamp)
        a = (p[0] + d1[0] / l1 * s1, p[1] + d1[1] / l1 * s1)
        b = (p[0] + d2[0] / l2 * s2, p[1] + d2[1] / l2 * s2)
        for k in range(sg + 1):
            t = k / sg
            q = ((1 - t) ** 2 * a[0] + 2 * (1 - t) * t * p[0] + t * t * b[0],
                 (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * p[1] + t * t * b[1])
            out.append(q)
            om.append(mats[(i - 1) % n] if k < sg else mats[i])
    return out, om


def catmull(points, n=6):
    """Centripetal-ish Catmull-Rom through `points`, n samples per span (end points kept)."""
    P = [points[0]] + list(points) + [points[-1]]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for k in range(n):
            t = k / n
            t2, t3 = t * t, t * t * t
            out.append(tuple(0.5 * ((2 * p1[j]) + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 +
                                    (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3) for j in range(2)))
    out.append(tuple(points[-1]))
    return out


def resample(poly, maxlen, mats=None):
    """Subdivide polyline edges longer than maxlen.  Returns (pts, edge_mats)."""
    out, om = [], []
    for i in range(len(poly) - 1):
        a, b = poly[i], poly[i + 1]
        L = _len(_sub(b, a))
        k = max(1, int(math.ceil(L / maxlen)))
        m = mats[i] if mats else 0
        for j in range(k):
            t = j / k
            out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
            om.append(m)
    out.append(tuple(poly[-1]))
    return out, om


# --------------------------------------------------------------------------------------------- RIM profile (closed polygon)
def rim_profile():
    """Closed polygon (u, z) of one rim section, counter-clockwise.  Returns (pts, edge_mats)."""
    slope = (RIM_CREST - RIM_IN_TOP) / (RIM_W - 0.052)         # per metre, rising outwards from the inner edge to the crest
    def z_top(u):
        return RIM_IN_TOP + slope * (u + RIM_W)
    pts = [
        (-RIM_W, RIM_BOT),                       # 0 inner bottom
        (0.0, RIM_BOT),                          # 1 outer bottom
        (0.0, RIM_BOT + 0.0040),                 # 2 brass bead, lower end
        (0.0014, RIM_BOT + 0.0052),              # 3
        (0.0014, RIM_BOT + 0.0090),              # 4
        (0.0, RIM_BOT + 0.0102),                 # 5 bead, upper end
        (0.0, RIM_OUT_TOP),                      # 6 outer top corner  -> bullnose fillet
        (-0.052, RIM_CREST),                     # 7 crest
        (-0.0803, z_top(-0.0803)),               # 8 brass inlay strip, outer side
        (-0.0827, z_top(-0.0827)),               # 9 brass inlay strip, inner side
        (-RIM_W, RIM_IN_TOP),                    # 10 inner top corner
    ]
    sb = [0.0014, 0.0012, 0, 0, 0, 0, 0.0080, 0.0, 0, 0, 0.0030]
    sg = [1, 1, 1, 1, 1, 1, 3, 1, 1, 1, 2]
    #      edge i -> i+1   (0 wood, 1 brass polished, 2 brass aged)
    em = [0, 0, 2, 2, 2, 0, 0, 0, 1, 0, 0]
    return fillet(pts, sb, sg, em, closed=True)


# --------------------------------------------------------------------------------------------- APRON + cove band profile
def apron_profile():
    """Closed polygon (u, z): cove moulding under the rim + panelled apron face + bottom brass bead + inner face."""
    pts, sbs, sgs, ems = [], [], [], []

    def P(u, z, sb=0.0, sg=1, m=0):
        pts.append((u, z)); sbs.append(sb); sgs.append(sg); ems.append(m)

    U_F = -0.040          # apron field plane
    U_I = -0.060          # inner face
    P(-0.006, RIM_BOT)                                      # tucked under the rim
    P(U_F, RIM_BOT, 0.0295, 7)                             # cove corner -> concave quarter round down to BAND_BOT
    # upper frame bead (a raised half-round fillet 7 mm tall, 3.5 mm proud)
    zc = BAND_BOT - 0.014
    P(U_F, zc + 0.0045, 0.0)
    P(-0.0368, zc + 0.0036, 0.0016, 2)
    P(-0.0368, zc - 0.0036, 0.0016, 2)
    P(U_F, zc - 0.0045, 0.0)
    # lower frame bead
    zc2 = APRON_BOT + 0.020
    P(U_F, zc2 + 0.0045, 0.0)
    P(-0.0368, zc2 + 0.0036, 0.0016, 2)
    P(-0.0368, zc2 - 0.0036, 0.0016, 2)
    P(U_F, zc2 - 0.0045, 0.0)
    # bottom brass-lined bead
    P(U_F, APRON_BOT + 0.0085, 0.0)
    P(-0.0352, APRON_BOT + 0.0072, 0.0030, 3, 2)           # half-round brass bead
    P(-0.0352, APRON_BOT + 0.0010, 0.0030, 3, 2)
    P(U_F, APRON_BOT, 0.0006, 1)
    P(U_I, APRON_BOT, 0.0006, 1)
    P(U_I, RIM_BOT, 0.0)
    # edge materials: brass beads on the bottom edges
    ems2 = list(ems)
    # points: idx of bottom bead edges -> mark brass aged (2): edge leaving the three bead points
    return fillet(pts, sbs, sgs, ems2, closed=True, clamp=0.98)


# --------------------------------------------------------------------------------------------- LEG (turned, fluted)
def leg_profile(top=None):
    """Turned leg (r, z) from the underside of the corner block down to the floor.
    Returns (pts, edge_mats(0 wood, 2 brass), shaft_flute_span, bulb_lobe_span)."""
    top = BLOCK_BOT if top is None else top
    t = top
    P = []

    def c(r, z, sb=0.0, sg=2, m=0):
        P.append(((r, z), sb, sg, m))

    c(0.0000, t, 0.0, 1)                                 # axis (cap)
    c(0.0455, t, 0.0008, 1)                              # top disc under the block
    c(0.0455, t - 0.0045, 0.0008, 1)
    c(0.0345, t - 0.0045, 0.0010, 1)
    # --- top ring, waist and the melon bulb: one spline
    bulb = catmull([(0.0345, t - 0.0045), (0.0450, t - 0.0070), (0.0530, t - 0.0125), (0.0535, t - 0.0195),
                    (0.0450, t - 0.0250), (0.0405, t - 0.0300),
                    (0.0480, t - 0.0360), (0.0580, t - 0.0480), (0.0627, t - 0.0640), (0.0600, t - 0.0800),
                    (0.0500, t - 0.0925), (0.0410, t - 0.1015), (0.0385, t - 0.1070)], 5)
    for p in bulb[1:]:
        P.append((p, 0.0, 1, 0))
    z_g = t - 0.1070
    c(0.0355, z_g - 0.0030, 0.0008, 1)                   # groove
    c(0.0355, z_g - 0.0060, 0.0008, 1)
    c(0.0505, z_g - 0.0060, 0.0016, 1)                   # collar ring (flat top, rounded edge, tapered bottom)
    c(0.0570, z_g - 0.0120, 0.0090, 3)
    c(0.0570, z_g - 0.0240, 0.0070, 3)
    c(0.0460, z_g - 0.0300, 0.0140, 3)
    z_sh0 = z_g - 0.0310
    z_sh1 = 0.112
    c(0.0462, z_sh0, 0.0, 1)                             # shaft top
    c(0.0345, z_sh1, 0.0, 1)                             # shaft bottom (long gentle taper)
    # bottom ring, ball, toe
    c(0.0415, z_sh1 - 0.0008, 0.0010, 1)
    c(0.0415, z_sh1 - 0.0160, 0.0050, 2)
    c(0.0300, z_sh1 - 0.0180, 0.0020, 1)
    ball = catmull([(0.0300, 0.0905), (0.0360, 0.0870), (0.0385, 0.0730), (0.0360, 0.0570), (0.0290, 0.0485)], 4)
    for p in ball[0:]:
        P.append((p, 0.0, 1, 0))
    c(0.0265, 0.0470, 0.0, 1)
    c(0.0265, 0.0402, 0.0008, 1, 0)
    # brass ferrule
    c(0.0292, 0.0402, 0.0006, 1, 2)
    c(0.0292, 0.0050, 0.0035, 3, 2)
    c(0.0250, 0.0000, 0.0, 1, 2)
    c(0.0000, 0.0000, 0.0, 1)
    pts = [p[0] for p in P]
    out, om = fillet(pts, [p[1] for p in P], [p[2] for p in P], [p[3] for p in P], closed=False, clamp=0.49)
    return out, om, (z_sh1 + 0.016, z_sh0 - 0.012), (t - 0.0360, t - 0.1015)


# --------------------------------------------------------------------------------------------- PEDESTAL column
def pedestal_profile():
    """Turned central column (r, z), top (under the table board) down to the base disc that sits on the plinth.
    Returns (pts, mats, (z_flute_lo, z_flute_hi))."""
    z_top = RIM_BOT          # under the board
    P = []

    def c(r, z, sb=0.0, sg=2, m=0):
        P.append(((r, z), sb, sg, m))

    c(0.0, z_top, 0, 1)
    c(0.1620, z_top, 0.0010, 1)
    c(0.1620, z_top - 0.0200, 0.0012, 1)
    c(0.1480, z_top - 0.0200, 0.0015, 1)
    c(0.1560, z_top - 0.0245, 0.0040, 3)               # cap ring bead
    c(0.1560, z_top - 0.0385, 0.0040, 3)
    c(0.1430, z_top - 0.0430, 0.0060, 3)
    z0 = z_top - 0.0470                                 # start of the reeded column
    c(0.1420, z0, 0.0, 1)
    z1 = 0.300                                          # end of the reeded column
    c(0.1445, z1, 0.0, 1)                               # slight swelling downwards
    c(0.1445, z1 - 0.0050, 0.0020, 2)
    c(0.1530, z1 - 0.0075, 0.0020, 2)
    c(0.1615, z1 - 0.0170, 0.0120, 5)                   # lower torus ring (thick bead)
    c(0.1615, z1 - 0.0520, 0.0120, 5)
    c(0.1470, z1 - 0.0600, 0.0090, 3)
    c(0.1480, 0.1980, 0.0300, 6)                        # trumpet flare (concave) into the base plate
    zb = 0.182
    c(0.1730, zb + 0.0030, 0.0020, 2)
    c(0.1730, zb, 0.0030, 2)
    c(0.0, zb, 0, 1)
    pts = [p[0] for p in P]
    out, om = fillet(pts, [p[1] for p in P], [p[2] for p in P], [p[3] for p in P], closed=False, clamp=0.95)
    return out, om, (z1 - 0.004, z0 + 0.006)


# --------------------------------------------------------------------------------------------- plot
def _plot(path):
    from PIL import Image, ImageDraw
    W, Hh = 2400, 1300
    im = Image.new("RGB", (W, Hh), (18, 18, 20))
    d = ImageDraw.Draw(im)
    cols = {0: (215, 215, 205), 1: (245, 205, 70), 2: (205, 150, 40), 3: (215, 215, 205), 5: (215, 215, 205), 6: (215, 215, 205), 7: (215, 215, 205)}

    def draw(poly, mats, ox, z0, sc, closed=False, mirror=True, col=None, oy=Hh - 40):
        for i in range(len(poly) - (0 if closed else 1)):
            a, b = poly[i], poly[(i + 1) % len(poly)]
            c = col or cols.get(mats[i], (215, 215, 205))
            d.line([ox + a[0] * sc, oy - (a[1] - z0) * sc, ox + b[0] * sc, oy - (b[1] - z0) * sc], fill=c, width=2)
            if mirror:
                d.line([ox - a[0] * sc, oy - (a[1] - z0) * sc, ox - b[0] * sc, oy - (b[1] - z0) * sc], fill=c, width=2)

    # leg: z 0..0.58  (scale 2000 px/m -> 1160 px)
    leg, lm, fl, lobes = leg_profile()
    draw(leg, lm, 160, 0.0, 2000)
    for z in fl:
        d.line([60, Hh - 40 - z * 2000, 260, Hh - 40 - z * 2000], fill=(0, 160, 255), width=1)
    d.line([0, Hh - 40, 330, Hh - 40], fill=(90, 90, 90), width=1)
    # pedestal: z 0.2..0.742 (scale 2000)
    pd, pm, pf = pedestal_profile()
    draw(pd, pm, 640, 0.20, 2000)
    for z in pf:
        d.line([330, Hh - 40 - (z - 0.20) * 2000, 950, Hh - 40 - (z - 0.20) * 2000], fill=(0, 160, 255), width=1)
    # rim + apron: z 0.57..0.82, u -0.09..0.01   (scale 7000)
    rp, rm = rim_profile()
    ox = 1500 + 0.088 * 7000 - 0.0 * 7000
    z0 = 0.68
    draw(rp, rm, ox, z0, 7000, closed=True, mirror=False)
    ap, am = apron_profile()
    draw(ap, am, ox, z0, 7000, closed=True, mirror=False, col=(150, 190, 235))
    d.line([ox - 0.09 * 7000, Hh - 40 - (H - z0) * 7000, ox + 0.01 * 7000, Hh - 40 - (H - z0) * 7000], fill=(0, 140, 60), width=1)
    im.save(path)


if __name__ == "__main__":
    import sys
    if len(sys.argv) >= 3 and sys.argv[1] == "plot":
        _plot(sys.argv[2])
        print(sys.argv[2])
