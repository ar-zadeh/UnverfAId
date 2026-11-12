"""mod_fireplace_designs.py - carved ornament designs as numpy height fields (pure numpy, no bpy).

Every design function returns (H, extent) where H is (nz, nx) in METRES (relief height above the panel field) and
extent = (u0, u1, v0, v1) is the panel rectangle in metres (u horizontal, v up).  Strokes are written in that frame.
"""
import math
import numpy as np
from mod_fireplace_hf import Stroke, stroke_field, bez, spiral, mirror_pts, smoothstep, arc_pts

DEG = math.pi / 180.0


def grid(extent, res):
    u0, u1, v0, v1 = extent
    nx = int(round((u1 - u0) / res)) + 1
    nz = int(round((v1 - v0) / res)) + 1
    xs = np.linspace(u0, u1, nx)
    zs = np.linspace(v0, v1, nz)
    return np.meshgrid(xs, zs)


def mirrored(strokes, axis=0.0):
    out = []
    for s in strokes:
        out.append(s)
        out.append(Stroke(mirror_pts(s.pts, axis), s.w, s.h, s.prof, s.power))
    return out


def dot(cx, cz, r, h, prof="round"):
    return Stroke([(cx, cz), (cx + 1e-4, cz)], r, h, prof)


def leaf(base, tip, bulge, w, h, curve=0.0, prof="round"):
    """A lens shaped leaf lobe from `base` to `tip`; `curve` bends the midrib sideways (fraction of length)."""
    b = np.asarray(base, float)
    t = np.asarray(tip, float)
    d = t - b
    L = np.linalg.norm(d)
    n = np.array([-d[1], d[0]]) / max(L, 1e-9)
    mid1 = b + d * 0.33 + n * curve * L
    mid2 = b + d * 0.66 + n * curve * L * 0.9
    pts = bez(b, mid1, mid2, t, 14)
    return Stroke(pts, [(0, 0.35 * w), (0.35, w), (0.7, 0.75 * w), (1, 0.06 * w)], [(0, 0.5 * h), (0.4, h), (1, 0.3 * h)], prof, 0.55)


def acanthus_leaf(base, tip, w, h, nlobes=4, side=1.0, droop=0.25):
    """Serrated acanthus blade: a midrib stroke with `nlobes` short rounded lobes on each side."""
    b = np.asarray(base, float)
    t = np.asarray(tip, float)
    d = t - b
    L = np.linalg.norm(d)
    n = np.array([-d[1], d[0]]) / max(L, 1e-9)
    strokes = [leaf(b, t, w, 0.35 * w, h, curve=0.10 * side)]
    for i in range(nlobes):
        f = 0.18 + 0.72 * i / max(nlobes - 1, 1)
        p = b + d * f
        ln = 0.42 * L * (1.0 - 0.55 * f) + 0.15 * L * 0.5
        for s in (-1, 1):
            tip2 = p + d / L * ln * (0.55 - droop) + n * s * ln * (0.55 + 0.25 * (1 - f))
            strokes.append(leaf(p, tip2, 0.55 * w * (1.0 - 0.35 * f), 0.24 * w, 0.82 * h * (1.0 - 0.25 * f), curve=0.18 * s))
    return strokes


# ------------------------------------------------------------------------------------------ pilaster corbel
def corbel_strokes(W=0.131, H=0.265):
    """Acanthus console bracket: two volutes at the top corners, fluted palmette, bead pendant."""
    S = []
    top = H - 0.016
    S.append(Stroke([(-0.058, top), (0.058, top)], 0.0055, 0.0085, "flat"))
    left = []
    # volute spiral (outer end at the top, curling outward-down and inwards)
    left.append(Stroke(spiral(-0.032, H - 0.062, 0.034, 0.007, 90 * DEG, 90 * DEG + 420 * DEG, 56),
                       [(0, 0.0105), (1, 0.0038)], [(0, 0.019), (1, 0.011)], "round", 0.6))
    left.append(dot(-0.032, H - 0.062, 0.0075, 0.018))
    # fluted palmette blades sweeping from the volute down to the pendant
    left.append(Stroke(bez((-0.050, H - 0.080), (-0.066, H - 0.140), (-0.040, H - 0.185), (-0.010, H - 0.205)),
                       [(0, 0.011), (0.5, 0.012), (1, 0.003)], [(0, 0.016), (1, 0.009)], "round", 0.6))
    left.append(Stroke(bez((-0.034, H - 0.090), (-0.048, H - 0.140), (-0.030, H - 0.172), (-0.008, H - 0.192)),
                       [(0, 0.009), (0.5, 0.009), (1, 0.0025)], [(0, 0.022), (1, 0.012)], "round", 0.6))
    left.append(Stroke(bez((-0.020, H - 0.100), (-0.026, H - 0.130), (-0.018, H - 0.155), (-0.004, H - 0.172)),
                       [(0, 0.006), (1, 0.002)], [(0, 0.024), (1, 0.014)], "round", 0.6))
    # serrations: small lobes along the outer blade
    for i, (px, pz, ex, ez) in enumerate([(-0.060, H - 0.115, -0.047, H - 0.100), (-0.058, H - 0.145, -0.044, H - 0.135),
                                          (-0.046, H - 0.172, -0.033, H - 0.165), (-0.030, H - 0.190, -0.018, H - 0.184)]):
        left.append(leaf((px, pz), (ex, ez), 0.007, 0.004, 0.012))
    S += mirrored(left)
    # central lens with a rib
    S.append(Stroke([(0, H - 0.045), (0, H - 0.150)], [(0, 0.001), (0.35, 0.011), (1, 0.001)], [(0, 0.020), (1, 0.014)], "round", 0.6))
    # bead / husk pendant
    zs = [0.058, 0.040, 0.026, 0.014, 0.0055]
    rs = [0.0125, 0.0100, 0.0078, 0.0058, 0.0040]
    for z, r in zip(zs, rs):
        S.append(dot(0.0, z, r, r * 1.5))
    for z, r, dx in [(0.062, 0.0045, 0.016), (0.046, 0.0040, 0.012), (0.033, 0.0034, 0.0095)]:
        S.append(dot(-dx, z, r, r * 1.6))
        S.append(dot(dx, z, r, r * 1.6))
    # acanthus tongue into the pendant
    S.append(leaf((0, 0.074), (0, 0.110), 0.0105, 0.016, 0.012))
    return S


def corbel_field(res=0.0012, seed=1):
    W, H = 0.131, 0.265
    ext = (-W / 2, W / 2, 0.0, H)
    X, Z = grid(ext, res)
    return stroke_field(X, Z, corbel_strokes(W, H)), ext


# ------------------------------------------------------------------------------------------ pilaster capital tablet
def capital_strokes(W=0.103, H=0.172):
    S = []
    # scallop fan at the top
    cz = H - 0.082
    rim_r = 0.050
    ribs = []
    for k in range(7):
        a = (28 + k * (124.0 / 6.0)) * DEG
        p0 = (0.011 * math.cos(a), cz + 0.011 * math.sin(a))
        p1 = (rim_r * math.cos(a), cz + rim_r * math.sin(a))
        S.append(Stroke([p0, p1], [(0, 0.0022), (0.5, 0.0044), (1, 0.0050)], [(0, 0.010), (1, 0.014)], "round", 0.7))
    S.append(Stroke(arc_pts(0, cz, rim_r + 0.004, 22 * DEG, 158 * DEG, 40), 0.0030, 0.013, "round", 0.7))
    S.append(Stroke(arc_pts(0, cz, rim_r - 0.006, 40 * DEG, 140 * DEG, 30), 0.0020, 0.010, "round", 0.7))
    S.append(dot(0, cz - 0.004, 0.007, 0.015))
    # lower foliage scrolls
    lower = []
    lower.append(Stroke(spiral(-0.024, 0.052, 0.027, 0.0055, 20 * DEG, 20 * DEG + 330 * DEG, 40),
                        [(0, 0.0072), (1, 0.0030)], [(0, 0.014), (1, 0.010)], "round", 0.6))
    lower.append(dot(-0.024, 0.052, 0.0058, 0.013))
    lower.append(Stroke(bez((-0.005, 0.015), (-0.030, 0.012), (-0.046, 0.030), (-0.044, 0.060)),
                        [(0, 0.0060), (1, 0.0020)], [(0, 0.014), (1, 0.008)], "round", 0.6))
    lower.append(leaf((-0.012, 0.030), (-0.040, 0.042), 0.008, 0.005, 0.013, curve=0.2))
    lower.append(leaf((-0.008, 0.020), (-0.028, 0.010), 0.006, 0.004, 0.011, curve=-0.2))
    S += mirrored(lower)
    S.append(Stroke([(0, 0.010), (0, 0.040)], [(0, 0.003), (0.5, 0.009), (1, 0.001)], [(0, 0.014), (1, 0.014)], "round", 0.6))
    return S


def capital_field(res=0.0010, seed=2):
    W, H = 0.103, 0.172
    ext = (-W / 2, W / 2, 0.0, H)
    X, Z = grid(ext, res)
    return stroke_field(X, Z, capital_strokes(W, H)), ext


# ------------------------------------------------------------------------------------------ frieze: scrolls + foliage sprays
def spray(base, tip, nleaves, seed, size=0.03, h=0.012, side0=1):
    """A curved stem with alternating leaves and a terminal curl (acanthus-like spray)."""
    R = np.random.RandomState(seed)
    b = np.asarray(base, float)
    t = np.asarray(tip, float)
    d = t - b
    L = np.linalg.norm(d)
    n = np.array([-d[1], d[0]]) / L
    mid = b + d * 0.5 + n * 0.12 * L * side0
    stem = bez(b, b + d * 0.3 + n * 0.10 * L * side0, mid + d * 0.2, t, 26)
    S = [Stroke(stem, [(0, 0.0050), (1, 0.0028)], [(0, 0.011), (1, 0.008)], "round", 0.6)]
    for i in range(nleaves):
        f = 0.12 + 0.80 * i / max(nleaves - 1, 1)
        k = int(f * (len(stem) - 1))
        p = stem[k]
        tang = stem[min(k + 1, len(stem) - 1)] - stem[max(k - 1, 0)]
        tang /= np.linalg.norm(tang)
        nn = np.array([-tang[1], tang[0]])
        for s_ in (1, -1):
            ln = size * (1.0 - 0.45 * f) * R.uniform(0.85, 1.15)
            tipp = p + tang * ln * 0.55 + nn * s_ * ln * 0.95
            S.append(leaf(p, tipp, 0.30 * ln, 0.20 * ln, h * (1 - 0.3 * f), curve=0.22 * s_))
    # terminal curl
    c = t + (d / L) * 0.012 + n * 0.012 * side0
    S.append(Stroke(spiral(c[0], c[1], 0.0165, 0.004, math.atan2(-d[1], -d[0]) , math.atan2(-d[1], -d[0]) + side0 * 1.9 * math.pi, 30),
                    [(0, 0.0050), (1, 0.0028)], [(0, 0.010), (1, 0.008)], "round", 0.6))
    return S


def frieze_strokes(HW=0.68, H=0.155, seed=5):
    """Strokes for the whole frieze field (centre u=0; shell is a separate mesh).  v=0 is the field bottom."""
    S = []
    # C-scrolls flanking the shell
    for sgn in (-1, 1):
        pts = spiral(-0.158, 0.082, 0.050, 0.009, -45 * DEG, (-45 - 330) * DEG, 50)
        if sgn > 0:
            pts = mirror_pts(pts)
        S.append(Stroke(pts, [(0, 0.0105), (1, 0.0040)], [(0, 0.016), (1, 0.011)], "round", 0.6))
        S.append(dot(sgn * 0.158, 0.082, 0.0085, 0.018))
    # lower scroll feet under the shell hinge
    for sgn in (-1, 1):
        S.append(Stroke(bez((sgn * 0.040, 0.004), (sgn * 0.085, -0.010), (sgn * 0.135, 0.012), (sgn * 0.150, 0.040)),
                        [(0, 0.0075), (1, 0.0040)], [(0, 0.015), (1, 0.010)], "round", 0.6))
    # side sprays
    S += spray((-0.215, 0.070), (-0.470, 0.100), 6, seed, size=0.036, h=0.012, side0=1)
    S += spray((0.215, 0.070), (0.455, 0.092), 6, seed + 1, size=0.034, h=0.012, side0=-1)
    S += spray((-0.480, 0.060), (-0.640, 0.040), 3, seed + 2, size=0.026, h=0.010, side0=-1)
    S += spray((0.470, 0.058), (0.630, 0.040), 3, seed + 3, size=0.026, h=0.010, side0=1)
    return S


def frieze_field(res=0.0015, seed=5):
    HW, H = 0.68, 0.155
    ext = (-HW, HW, 0.0, H)
    X, Z = grid(ext, res)
    return stroke_field(X, Z, frieze_strokes(HW, H, seed)), ext


# ------------------------------------------------------------------------------------------ the scallop shell (polar mesh)
def shell_mesh(Rx=0.138, Rz=0.200, phimax=72.0, ribs=11, depth=0.040, nr=46, nphi=151, seed=3):
    """Scallop shell grid P (nr, nphi, 3) in local frame (x, y=depth above the panel face, z=0 at the hinge).
    Rows run hinge -> rim, columns run -phimax..+phimax around the vertical."""
    R = np.random.RandomState(seed)
    phi = np.linspace(-phimax, phimax, nphi) * DEG
    u = phi / (phimax * DEG)                                    # -1..1
    rib_ph = (u * 0.5 + 0.5) * ribs * math.pi                   # one half-wave per rib
    rib = np.abs(np.sin(rib_ph))                                # 0 at the grooves, 1 on the ribs (rounded ridges)
    rib = rib ** 0.55
    # scalloped rim: r_edge rises on each rib, dips between
    edge = 1.0 - 0.055 * (1.0 - rib ** 2) - 0.02 * R.rand(nphi)
    P = np.zeros((nr, nphi, 3))
    for i in range(nr):
        s = i / (nr - 1)
        r = s * edge
        dome = np.sin(0.5 * math.pi * np.clip(r, 0, 1)) ** 0.9
        fall = 1.0 - 0.45 * np.abs(u) ** 2.2                   # shell curves down towards its flanks
        rim_drop = np.where(s > 0.93, np.clip(1.0 - (s - 0.93) / 0.07, 0.15, 1.0) ** 0.6, 1.0)
        y = depth * dome * fall * rim_drop + 0.0125 * r * (rib - 0.5) * 2.0 * rim_drop * (r > 0.12)
        P[i, :, 0] = Rx * r * np.sin(phi)
        P[i, :, 1] = np.maximum(y, 0.0) + 0.0015
        P[i, :, 2] = Rz * r * np.cos(phi)
    return P


# ------------------------------------------------------------------------------------------ gilded frame ornaments
def refl_diag(pts):
    """Reflect points across the line b = -a (the frame-corner diagonal in (a, b) coordinates)."""
    p = np.array(pts, float)
    return np.stack([-p[:, 1], -p[:, 0]], 1)


def _shell_fan(c, ang_c, spread, r_in, r_out, n, w, h0, h1):
    S = []
    for k in range(n):
        a = math.radians(ang_c - spread + 2 * spread * k / max(n - 1, 1))
        p0 = (c[0] + r_in * math.cos(a), c[1] + r_in * math.sin(a))
        p1 = (c[0] + r_out * math.cos(a), c[1] + r_out * math.sin(a))
        S.append(Stroke([p0, p1], [(0, 0.40 * w), (0.6, 0.85 * w), (1, w)], [(0, h0), (1, h1)], "round", 0.7))
    S.append(Stroke(arc_pts(c[0], c[1], r_out + 0.2 * w, math.radians(ang_c - spread - 8), math.radians(ang_c + spread + 8), 40),
                    0.55 * w, h1 * 0.95, "round", 0.7))
    S.append(dot(c[0], c[1], 0.0125, h1 * 1.1))
    return S


def frame_corner_strokes(scale=1.0):
    """Top-left corner ornament in (a, b): a to the right from the outer left edge, b UP from the outer top edge."""
    S = []
    c = (0.098, -0.098)
    S += _shell_fan(c, 135.0, 74.0, 0.016, 0.090, 9, 0.0072, 0.012, 0.022)
    sc = []
    sc.append(Stroke(spiral(0.215, -0.078, 0.052, 0.009, 200 * DEG, (200 - 330) * DEG, 50), [(0, 0.0110), (1, 0.0042)],
                     [(0, 0.020), (1, 0.014)], "round", 0.6))
    sc.append(dot(0.215, -0.078, 0.0095, 0.022))
    sc.append(Stroke(bez((0.130, -0.050), (0.180, -0.012), (0.250, -0.012), (0.292, -0.034)), [(0, 0.0075), (1, 0.0030)],
                     [(0, 0.016), (1, 0.010)], "round", 0.6))
    sc += acanthus_leaf((0.150, -0.040), (0.280, -0.056), 0.020, 0.015, nlobes=3, side=-1.0)
    for st in sc:
        S.append(st)
        S.append(Stroke(refl_diag(st.pts), st.w, st.h, st.prof, st.power))
    # pearls along the inner side
    for k in range(6):
        t = 0.020 + 0.025 * k
        S.append(dot(0.118 + t, -0.118 - 0.004 * k, 0.0048, 0.011))
        S.append(dot(0.118 - 0.004 * k, -0.118 - t, 0.0048, 0.011))
    return S


def frame_mid_strokes():
    """Mid-edge cartouche on the LEFT edge: outer edge at a=0, centred on b=0, a grows inwards."""
    S = []
    c = (0.070, 0.0)
    S += _shell_fan(c, 180.0, 70.0, 0.012, 0.068, 7, 0.0062, 0.010, 0.019)
    for sgn in (-1, 1):
        S.append(Stroke(spiral(0.082, sgn * 0.092, 0.036, 0.007, (110 if sgn > 0 else 250) * DEG, (110 - 300 * sgn) * DEG if sgn > 0 else (250 + 300) * DEG, 40),
                        [(0, 0.0090), (1, 0.0036)], [(0, 0.017), (1, 0.012)], "round", 0.6))
        S.append(dot(0.082, sgn * 0.092, 0.0075, 0.019))
        S += acanthus_leaf((0.035, sgn * 0.062), (0.038, sgn * 0.150), 0.016, 0.012, nlobes=3, side=sgn)
    return S


def frame_crest_strokes():
    """Top-centre crest: a at the frame centre line, b up from the top edge."""
    S = []
    S.append(Stroke([(0.0, 0.010), (0.0, 0.175)], [(0, 0.001), (0.3, 0.038), (0.75, 0.020), (1, 0.001)], [(0, 0.016), (1, 0.026)], "round", 0.6))
    S += _shell_fan((0.0, 0.015), 90.0, 62.0, 0.012, 0.085, 11, 0.0075, 0.010, 0.020)
    side = []
    side.append(Stroke(spiral(0.120, 0.082, 0.055, 0.010, 240 * DEG, (240 - 320) * DEG, 50), [(0, 0.0115), (1, 0.0045)], [(0, 0.020), (1, 0.014)], "round", 0.6))
    side.append(dot(0.120, 0.082, 0.010, 0.022))
    side.append(Stroke(bez((0.060, 0.020), (0.110, -0.004), (0.180, 0.012), (0.230, 0.002)), [(0, 0.0085), (1, 0.0035)], [(0, 0.016), (1, 0.010)], "round", 0.6))
    side += acanthus_leaf((0.070, 0.012), (0.205, 0.020), 0.020, 0.014, nlobes=3, side=1.0)
    side += acanthus_leaf((0.075, 0.060), (0.150, 0.140), 0.017, 0.013, nlobes=2, side=-1.0)
    for st in side:
        S.append(st)
        S.append(Stroke(mirror_pts(st.pts), st.w, st.h, st.prof, st.power))
    S.append(dot(0.0, 0.178, 0.0105, 0.026))
    return S


def _field(strokes, extent, res):
    X, Z = grid(extent, res)
    return stroke_field(X, Z, strokes), extent


def frame_corner_field(res=0.0013):
    return _field(frame_corner_strokes(), (-0.035, 0.300, -0.300, 0.035), res)


def frame_mid_field(res=0.0013):
    return _field(frame_mid_strokes(), (-0.030, 0.150, -0.185, 0.185), res)


def frame_crest_field(res=0.0013):
    return _field(frame_crest_strokes(), (-0.300, 0.300, -0.030, 0.205), res)


def scale_strokes(strokes, k):
    out = []
    for st in strokes:
        w = st.w.copy()
        h = st.h.copy()
        w[:, 1] *= k
        h[:, 1] *= k
        out.append(Stroke(st.pts * k, w, h, st.prof, st.power))
    return out


def small_corner_field(res=0.0006, k=0.24):
    return _field(scale_strokes(frame_corner_strokes(), k), (-0.035 * k, 0.300 * k, -0.300 * k, 0.035 * k), res)


def small_mid_field(res=0.0006, k=0.26):
    return _field(scale_strokes(frame_mid_strokes(), k), (-0.030 * k, 0.150 * k, -0.185 * k, 0.185 * k), res)


def small_crest_field(res=0.0006, k=0.26):
    return _field(scale_strokes(frame_crest_strokes(), k), (-0.300 * k, 0.300 * k, -0.030 * k, 0.205 * k), res)


if __name__ == "__main__":
    import sys
    from PIL import Image
    from mod_fireplace_hf import lit_preview
    out = sys.argv[1] if len(sys.argv) > 1 else "."
    H, e = corbel_field(0.0008)
    Image.fromarray(lit_preview(H, scale=6.0)).resize((H.shape[1] * 3, H.shape[0] * 3)).save(out + "/corbel_prev.png")
    H, e = capital_field(0.0008)
    Image.fromarray(lit_preview(H, scale=6.0)).resize((H.shape[1] * 3, H.shape[0] * 3)).save(out + "/capital_prev.png")
    print("saved")
