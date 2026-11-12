"""mod_fireplace_hearth.py - brass andirons, fire basket, charred logs, ash and cinders.  Local frame = surround frame."""
import math
import numpy as np
import rb_common as rb
from mod_fireplace_lib import *
import mod_fireplace_surround as SU

LOC = SU.LOC
ZH = SU.Z_HEARTH

# tall turned post (finial urn), radius/height pairs for a 0.52 m high post
POST = [(0.0, 0.0), (0.058, 0.0), (0.058, 0.006), (0.052, 0.014), (0.038, 0.030), (0.028, 0.042), (0.027, 0.050),
        (0.032, 0.053), (0.032, 0.058), (0.024, 0.061), (0.017, 0.072), (0.016, 0.090), (0.021, 0.098), (0.021, 0.103),
        (0.016, 0.107), (0.020, 0.120), (0.034, 0.150), (0.036, 0.185), (0.033, 0.215), (0.024, 0.235), (0.020, 0.245),
        (0.026, 0.250), (0.026, 0.256), (0.018, 0.260), (0.013, 0.285), (0.016, 0.300), (0.0165, 0.306), (0.011, 0.312),
        (0.0095, 0.330), (0.0125, 0.345), (0.0125, 0.352), (0.008, 0.360), (0.0075, 0.372), (0.012, 0.378), (0.0215, 0.392),
        (0.0215, 0.404), (0.012, 0.418), (0.009, 0.426), (0.0095, 0.440), (0.0145, 0.452), (0.0145, 0.462), (0.0085, 0.474),
        (0.0095, 0.482), (0.008, 0.488), (0.0045, 0.505), (0.001, 0.520), (0.0, 0.520)]
# short rear post (knob finial)
POST_SHORT = [(0.0, 0.0), (0.040, 0.0), (0.040, 0.005), (0.034, 0.012), (0.024, 0.026), (0.016, 0.040), (0.0155, 0.050),
              (0.021, 0.056), (0.021, 0.062), (0.014, 0.068), (0.013, 0.120), (0.019, 0.128), (0.019, 0.134), (0.0125, 0.140),
              (0.012, 0.200), (0.0185, 0.212), (0.0185, 0.224), (0.012, 0.236), (0.0105, 0.255), (0.0145, 0.265),
              (0.0145, 0.275), (0.007, 0.285), (0.0, 0.292), (0.0, 0.292)]

FRONT_X, FRONT_D = 0.325, 0.305
REAR_X, REAR_D = 0.425, 0.150
RAIL_Z = ZH + 0.205
LOW_Z = ZH + 0.112


def scaled(profile, k):
    return [(r * k, z * k) for r, z in profile]


def front_curve(t, bow=0.035):
    """Point on the (bowed) front rail, t in 0..1 from the +x post to the -x post."""
    x = FRONT_X * (1 - 2 * t)
    d = FRONT_D + bow * math.sin(math.pi * t)
    return x, d


def build_andirons(col, mat):
    mb = MB()
    posts = [(FRONT_X, FRONT_D, 0.52, POST, 0.0), (-FRONT_X, FRONT_D, 0.515, POST, 1.3),
             (REAR_X, REAR_D, 0.46, POST, 0.7), (-REAR_X, REAR_D, 0.30, POST_SHORT, 2.1)]
    for x, d, h, prof, yaw in posts:
        k = h / 0.52 if prof is POST else 1.0
        lathe_mb(mb, scaled(prof, k), segs=40, c=(x, d, ZH), yaw=yaw)
    # front bow rails + side arms are in the basket object
    return mb.build("fireplace/andiron_posts", col, [mat], smooth=True, sharp_angle=40, loc=LOC)


def build_basket(col, mat):
    mb = MB()
    r_top, r_low, r_bar = 0.0085, 0.0075, 0.0045
    # front top / low rails (bowed)
    for z, r in ((RAIL_Z, r_top), (LOW_Z, r_low)):
        pts = [(front_curve(t)[0], front_curve(t)[1], z) for t in np.linspace(0, 1, 30)]
        tube_mb(mb, pts, r, sides=10)
    # vertical bars between the front rails
    nb = 13
    for i in range(1, nb):
        x, d = front_curve(i / nb)
        tube_mb(mb, [(x, d, LOW_Z), (x, d, RAIL_Z)], r_bar, sides=6)
    # side rails curving back to the rear posts
    for sgn, rear in ((1, REAR_X), (-1, REAR_X)):
        rx = rear if sgn > 0 else REAR_X
        for z, r in ((RAIL_Z, r_top), (LOW_Z, r_low)):
            p0 = np.array([sgn * FRONT_X, FRONT_D, z])
            p3 = np.array([sgn * rx, REAR_D, z])
            p1 = p0 + np.array([sgn * 0.075, -0.045, 0.0])
            p2 = p3 + np.array([sgn * 0.045, 0.085, 0.0])
            pts = bez(p0, p1, p2, p3, 22)
            tube_mb(mb, pts, r, sides=10)
        for k in (0.35, 0.7):                                  # side bars
            pts = bez(np.array([sgn * FRONT_X, FRONT_D, LOW_Z]), np.array([sgn * (FRONT_X + 0.075), FRONT_D - 0.045, LOW_Z]),
                      np.array([sgn * (rx + 0.045), REAR_D + 0.085, LOW_Z]), np.array([sgn * rx, REAR_D, LOW_Z]), 22)
            i = int(k * 21)
            tube_mb(mb, [(pts[i][0], pts[i][1], LOW_Z), (pts[i][0], pts[i][1], RAIL_Z)], r_bar, sides=6)
    # back rail
    for z, r in ((RAIL_Z - 0.02, r_low),):
        tube_mb(mb, [(-REAR_X, REAR_D, z), (REAR_X, REAR_D, z)], r, sides=10)
    # floor bars (front -> back) and cross bars
    zf = ZH + 0.062
    for i in range(9):
        x = -0.30 + i * 0.075
        tube_mb(mb, [(x, FRONT_D + 0.02, zf), (x, REAR_D + 0.01, zf)], 0.0045, sides=6)
    for d in (0.18, 0.24):
        tube_mb(mb, [(-0.34, d, zf + 0.006), (0.34, d, zf + 0.006)], 0.0045, sides=6)
    # joint knobs where rails meet the posts
    for x, d in ((FRONT_X, FRONT_D), (-FRONT_X, FRONT_D), (REAR_X, REAR_D), (-REAR_X, REAR_D)):
        for z in (RAIL_Z, LOW_Z):
            lathe_mb(mb, [(0, -0.012), (0.011, -0.008), (0.014, 0.0), (0.011, 0.008), (0, 0.012)], segs=14, c=(x, d, z))
    # curled terminals at the rear ends of the top rails
    for sgn in (1, -1):
        c = np.array([sgn * (REAR_X + 0.005), REAR_D - 0.012, RAIL_Z])
        pts = [c + np.array([sgn * 0.035 * math.cos(a) * (1 - a / 9), -0.02 * math.sin(a) * (1 - a / 9) - 0.0, 0.0]) for a in np.linspace(0, 6.0, 14)]
        tube_mb(mb, pts, 0.0055, sides=6)
    return mb.build("fireplace/fire_basket", col, [mat], smooth=True, sharp_angle=40, loc=LOC)


# ------------------------------------------------------------------------------------------ fuel remains
def charred_log(mb, p0, p1, r, seed, mat=0):
    R = np.random.RandomState(seed)
    p0, p1 = np.array(p0, float), np.array(p1, float)
    n = 34
    sides = 22
    ax = p1 - p0
    L = np.linalg.norm(ax)
    T = ax / L
    N = np.cross(T, [0, 0, 1.0])
    N /= np.linalg.norm(N)
    B = np.cross(T, N)
    th = np.linspace(0, TAU, sides, endpoint=False)
    s = np.linspace(0, 1, n)
    # cracked charcoal: random cells in (theta, s) space
    seeds = R.rand(46, 2)
    seeds[:, 0] *= TAU
    rings = np.zeros((n, sides, 3))
    for i in range(n):
        for j in range(sides):
            dth = np.abs(((th[j] - seeds[:, 0] + math.pi) % TAU) - math.pi) * r * 1.0
            ds = (s[i] - seeds[:, 1]) * L
            d = np.sqrt(dth ** 2 + ds ** 2)
            o = np.argsort(d)[:2]
            edge = d[o[1]] - d[o[0]]
            crack = 1.0 - smoothstep(0.0, 0.012, edge)
            cell_h = (seeds[o[0], 0] * 7.13 % 1.0 - 0.5) * 0.18
            rad = r * (1.0 + cell_h * 0.5 - 0.11 * crack)
            rad *= 1.0 - 0.9 * (max(0.0, 0.07 - s[i]) / 0.07 + max(0.0, s[i] - 0.94) / 0.06) ** 2 * 0.35  # ragged burnt ends
            rad *= 1.0 + 0.06 * math.sin(3 * th[j] + 9 * s[i] + seeds[0, 0])
            c = p0 + ax * s[i] + np.array([0, 0, 0.012 * math.sin(math.pi * s[i])])
            rings[i, j] = c + rad * (math.cos(th[j]) * N + math.sin(th[j]) * B)
    ids = mb.grid(rings, mat=mat, close_cols=True, flip=False)
    for end, f in ((0, False), (n - 1, True)):
        c = mb.add_verts([rings[end].mean(0)])
        tri = [[c, ids[end][(i + 1) % sides], ids[end][i]] if not f else [c, ids[end][i], ids[end][(i + 1) % sides]] for i in range(sides)]
        mb.add_faces(tri, mat)


def build_fuel(col, mat_soot, mat_ash, mat_ash_light, seed=11):
    R = rb.rng(seed)
    RS = np.random.RandomState(seed)
    # charred logs + coals (soot)
    mb = MB()
    charred_log(mb, (0.30, 0.205, ZH + 0.075), (-0.28, 0.195, ZH + 0.085), 0.040, 1)
    charred_log(mb, (0.22, 0.165, ZH + 0.125), (-0.12, 0.215, ZH + 0.135), 0.032, 2)
    charred_log(mb, (-0.05, 0.250, ZH + 0.070), (-0.30, 0.215, ZH + 0.082), 0.026, 3)
    for i in range(34):
        x = R.uniform(-0.31, 0.31)
        d = R.uniform(0.12, 0.28)
        r = R.uniform(0.012, 0.030)
        blob_mb(mb, (x, d, ZH + 0.035 + 0.05 * (1 - abs(x) / 0.35) + R.uniform(0, 0.03)), (r, r * R.uniform(0.7, 1.2), r * R.uniform(0.6, 1.0)),
                seed=100 + i, nu=10, nv=7, rough=0.45, yaw=R.uniform(0, 3))
    soot = mb.build("fireplace/fuel_charred", col, [mat_soot], smooth=True, loc=LOC)

    # ash heap + dusting (displaced irregular mound), pale burnt-paper flakes
    mb2 = MB()
    nx, ny = 70, 40
    xs = np.linspace(-0.40, 0.40, nx)
    ds = np.linspace(0.07, 0.46, ny)
    X, D = np.meshgrid(xs, ds)
    ph = RS.rand(8) * TAU
    mound = np.exp(-(X / 0.30) ** 4 - ((D - 0.19) / 0.12) ** 2) * 0.075
    mound += 0.012 * np.sin(23 * X + ph[0]) * np.sin(31 * D + ph[1]) * np.exp(-(X / 0.34) ** 4 - ((D - 0.2) / 0.16) ** 2)
    dust = np.clip(0.0045 * (1 - smoothstep(0.15, 0.40, np.hypot(X / 0.42, (D - 0.25) / 0.22))), 0, 1) + 0.0
    Hh = ZH + 0.0015 + mound + dust
    P = np.stack([X, D, Hh], -1)
    # fade the border to the hearth surface
    edge = np.minimum.reduce([np.abs(xs - xs[0])[None, :] + 0 * D, np.abs(xs - xs[-1])[None, :] + 0 * D,
                              np.abs(ds - ds[0])[:, None] + 0 * X, np.abs(ds - ds[-1])[:, None] + 0 * X])
    P[..., 2] = ZH + 0.0015 + (P[..., 2] - ZH - 0.0015) * smoothstep(0.0, 0.05, edge)
    mb2.grid(P, flip=True)
    ash = mb2.build("fireplace/ash_heap", col, [mat_ash], smooth=True, loc=LOC)

    mb3 = MB()
    for i in range(46):                      # burnt paper / ash flakes on the hearth and in the basket
        x = R.uniform(-0.45, 0.45)
        d = R.uniform(0.10, 0.50)
        if d < SU.D_FACE - 0.02 and abs(x) > SU.OPEN_HW - 0.06:
            continue
        w = R.uniform(0.018, 0.055)
        h = w * R.uniform(0.5, 1.0)
        yaw = R.uniform(0, math.pi)
        tilt = R.uniform(0, 0.25)
        z = ZH + 0.003 + (0.05 * math.exp(-((x / 0.3) ** 2 + ((d - 0.2) / 0.1) ** 2)) if RS.rand() < 0.6 else 0.0)
        c, s = math.cos(yaw), math.sin(yaw)
        pts = []
        npts = R.randint(5, 7)
        ang = np.sort(RS.uniform(0, TAU, npts))
        for a in ang:
            rr = R.uniform(0.6, 1.0)
            lx, ly = w * rr * math.cos(a), h * rr * math.sin(a)
            pts.append((x + c * lx - s * ly, d + s * lx + c * ly, z + tilt * lx * 0.4 + 0.0008))
        pts = np.array(pts)
        # slight curl: lift the edge
        mb3.poly([tuple(p) for p in pts])
        mb3.poly([tuple(p - np.array([0, 0, 0.0007])) for p in pts], flip=True)
    flakes = mb3.build("fireplace/ash_flakes", col, [mat_ash_light], smooth=False, loc=LOC)
    return soot, ash, flakes
