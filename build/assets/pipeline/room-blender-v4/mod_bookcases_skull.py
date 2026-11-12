"""mod_bookcases_skull.py - a human skull built from a signed-distance field (numpy surface nets) + teeth.

Skull frame: +y = face direction, +z up, x lateral; origin at the cranium centre.  `build(rng)` returns {"skull": MB, "jaw": MB, "teeth": MB}
The result is deterministic.  Natural size (about 0.185 m long); the caller scales it.
"""
import math
import numpy as np
from mathutils import Matrix, Vector
import mod_bookcases_geo as G
from mod_bookcases_geo import MB, V


# ------------------------------------------------------------------------------------------------ sdf helpers
def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0.0, 1.0)
    return b * (1 - h) + a * h - k * h * (1 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


def ell(X, Y, Z, c, r):
    q = np.sqrt(((X - c[0]) / r[0]) ** 2 + ((Y - c[1]) / r[1]) ** 2 + ((Z - c[2]) / r[2]) ** 2)
    return (q - 1.0) * min(r)


def cap(X, Y, Z, a, b, r):
    """capsule from a to b with radius r"""
    a = np.array(a, dtype=np.float64)
    b = np.array(b, dtype=np.float64)
    ab = b - a
    px, py, pz = X - a[0], Y - a[1], Z - a[2]
    t = np.clip((px * ab[0] + py * ab[1] + pz * ab[2]) / float(ab.dot(ab)), 0.0, 1.0)
    dx, dy, dz = px - t * ab[0], py - t * ab[1], pz - t * ab[2]
    return np.sqrt(dx * dx + dy * dy + dz * dz) - r


# ------------------------------------------------------------------------------------------------ surface nets
_CORNERS = [(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0), (0, 0, 1), (1, 0, 1), (1, 1, 1), (0, 1, 1)]
_EDGES = [(0, 1), (1, 2), (3, 2), (0, 3), (4, 5), (5, 6), (7, 6), (4, 7), (0, 4), (1, 5), (2, 6), (3, 7)]


def surface_nets(d, origin, h):
    """d: (nx, ny, nz) signed distances at grid points origin + h*(i,j,k).  returns verts (N,3), quads (M,4) outward facing"""
    nx, ny, nz = d.shape
    inside = d < 0.0
    cx, cy, cz = nx - 1, ny - 1, nz - 1
    cs = [inside[i:i + cx, j:j + cy, k:k + cz] for (i, j, k) in _CORNERS]
    dv = [d[i:i + cx, j:j + cy, k:k + cz] for (i, j, k) in _CORNERS]
    allin = np.logical_and.reduce(cs)
    anyin = np.logical_or.reduce(cs)
    active = anyin & ~allin
    vid = -np.ones((cx, cy, cz), dtype=np.int64)
    ii, jj, kk = np.nonzero(active)
    vid[ii, jj, kk] = np.arange(len(ii))
    acc = np.zeros((len(ii), 3), dtype=np.float64)
    cnt = np.zeros(len(ii), dtype=np.float64)
    for (a, b) in _EDGES:
        sa = cs[a][ii, jj, kk]
        sb = cs[b][ii, jj, kk]
        ch = sa != sb
        if not ch.any():
            continue
        da = dv[a][ii, jj, kk][ch]
        db = dv[b][ii, jj, kk][ch]
        t = da / (da - db)
        pa = np.array(_CORNERS[a], dtype=np.float64)
        pb = np.array(_CORNERS[b], dtype=np.float64)
        pos = pa[None, :] + (pb - pa)[None, :] * t[:, None]
        acc[ch] += pos
        cnt[ch] += 1.0
    verts = (np.stack([ii, jj, kk], axis=1) + acc / np.maximum(cnt, 1.0)[:, None]) * h + np.array(origin)[None, :]
    quads = []
    # edges along x : points (i,j,k)-(i+1,j,k), cells (i, j-1..j, k-1..k)
    for axis in range(3):
        sl_a = [slice(None)] * 3
        sl_b = [slice(None)] * 3
        sl_a[axis] = slice(0, -1)
        sl_b[axis] = slice(1, None)
        for o in range(3):
            if o != axis:
                sl_a[o] = slice(1, -1)
                sl_b[o] = slice(1, -1)
        ia = inside[tuple(sl_a)]
        ib = inside[tuple(sl_b)]
        ch = ia != ib
        idx = np.argwhere(ch)
        if len(idx) == 0:
            continue
        # grid coordinates of the lower point of each edge
        g = idx.copy()
        for o in range(3):
            if o != axis:
                g[:, o] += 1
        a1, a2 = [(axis + 1) % 3, (axis + 2) % 3]
        # cells around the edge (in the plane perpendicular to `axis`): (a1-1,a2-1), (a1,a2-1), (a1,a2), (a1-1,a2)
        cells = []
        for (d1, d2) in ((-1, -1), (0, -1), (0, 0), (-1, 0)):
            c = g.copy()
            c[:, a1] += d1
            c[:, a2] += d2
            cells.append(vid[c[:, 0], c[:, 1], c[:, 2]])
        q = np.stack(cells, axis=1)
        flip = ~ia[ch]          # edge goes from outside to inside -> reverse winding
        q[flip] = q[flip][:, ::-1]
        ok = (q >= 0).all(axis=1)
        quads.append(q[ok])
    quads = np.concatenate(quads, axis=0) if quads else np.zeros((0, 4), dtype=np.int64)
    return verts, quads


def smooth_mesh(verts, quads, iters=2, lam=0.5):
    n = len(verts)
    nb = [[] for _ in range(n)]
    for q in quads:
        for i in range(4):
            a, b = int(q[i]), int(q[(i + 1) % 4])
            nb[a].append(b)
            nb[b].append(a)
    v = verts.copy()
    for _ in range(iters):
        nv = v.copy()
        for i in range(n):
            if nb[i]:
                m = v[nb[i]].mean(axis=0)
                nv[i] = v[i] + lam * (m - v[i])
        v = nv
    return v


# ------------------------------------------------------------------------------------------------ the skull
def _cranium_sdf(X, Y, Z):
    ax = np.abs(X)
    cran = ell(ax, Y, Z, (0, -0.012, 0.012), (0.0725, 0.092, 0.073))
    occ = ell(ax, Y, Z, (0, -0.062, -0.014), (0.056, 0.052, 0.050))
    sk = smin(cran, occ, 0.03)
    maxilla = ell(ax, Y, Z, (0, 0.060, -0.052), (0.037, 0.040, 0.041))
    sk = smin(sk, maxilla, 0.022)
    zyg = ell(ax, Y, Z, (0.050, 0.052, -0.034), (0.0125, 0.024, 0.0155))
    sk = smin(sk, zyg, 0.014)
    brow = ell(ax, Y, Z, (0, 0.078, 0.014), (0.050, 0.014, 0.010))
    sk = smin(sk, brow, 0.022)
    nasal = ell(ax, Y, Z, (0, 0.094, -0.014), (0.010, 0.012, 0.021))
    sk = smin(sk, nasal, 0.008)
    arch = cap(ax, Y, Z, (0.058, 0.046, -0.036), (0.067, -0.032, -0.030), 0.0045)
    sk = smin(sk, arch, 0.008)
    mast = ell(ax, Y, Z, (0.058, -0.052, -0.040), (0.012, 0.016, 0.022))
    sk = smin(sk, mast, 0.010)
    # temple depression and flattened underside
    sk = smax(sk, -ell(ax, Y, Z, (0.092, 0.012, -0.010), (0.024, 0.042, 0.034)), 0.012)
    zplane = -0.044 - 0.048 * np.clip((Y - 0.005) / 0.075, 0.0, 1.0)
    sk = smax(sk, zplane - Z, 0.004)
    # eye sockets, nasal aperture, small infraorbital recess
    sk = smax(sk, -ell(ax, Y, Z, (0.0315, 0.082, -0.0065), (0.0188, 0.036, 0.0178)), 0.006)
    sk = smax(sk, -ell(ax, Y, Z, (0.0, 0.098, -0.037), (0.0098, 0.032, 0.0168)), 0.004)
    sk = smax(sk, -ell(ax, Y, Z, (0.0, 0.0, -0.040), (0.040, 0.050, 0.020)), 0.006)       # hollow base of the cranium (underside)
    return sk


def _jaw_sdf(X, Y, Z):
    ax = np.abs(X)
    body = cap(ax, Y, Z, (0.012, 0.080, -0.096), (0.040, 0.044, -0.094), 0.0105)
    body = smin(body, cap(ax, Y, Z, (0.040, 0.044, -0.094), (0.053, -0.004, -0.083), 0.0110), 0.014)
    ramus = ell(ax, Y, Z, (0.056, -0.008, -0.056), (0.0075, 0.026, 0.036))
    sk = smin(body, ramus, 0.010)
    chin = ell(ax, Y, Z, (0.0, 0.078, -0.098), (0.020, 0.012, 0.012))
    sk = smin(sk, chin, 0.010)
    cond = ell(ax, Y, Z, (0.056, -0.012, -0.025), (0.010, 0.012, 0.010))
    sk = smin(sk, cond, 0.008)
    # alveolar ridge on top of the body (teeth sit here)
    ridge = cap(ax, Y, Z, (0.012, 0.080, -0.088), (0.040, 0.046, -0.087), 0.0075)
    sk = smin(sk, ridge, 0.006)
    return sk


def _mesh(sdf, bounds, h):
    (x0, x1), (y0, y1), (z0, z1) = bounds
    xs = np.arange(x0, x1 + h * 0.5, h)
    ys = np.arange(y0, y1 + h * 0.5, h)
    zs = np.arange(z0, z1 + h * 0.5, h)
    X, Y, Z = np.meshgrid(xs, ys, zs, indexing="ij")
    d = sdf(X, Y, Z)
    verts, quads = surface_nets(d, (x0, y0, z0), h)
    verts = smooth_mesh(verts, quads, 2, 0.5)
    return verts, quads


def _teeth(rng, z_top, mirror_z, y_front=0.092, half_span=0.034, n=8, bottom=False):
    """one row of teeth as small beveled boxes along an arc; returns MB"""
    mb = MB()
    for side in (-1, 1):
        for i in range(n):
            t = (i + 0.5) / n                         # 0 at the midline .. 1 at the back
            x = side * (0.006 + t * half_span)
            y = y_front - (t ** 1.6) * 0.050
            w = 0.0055 if i < 2 else (0.0048 if i < 4 else 0.0072)
            hgt = (0.0105 if i < 2 else 0.0085 if i < 4 else 0.0075) * rng.uniform(0.92, 1.05)
            depth = 0.0055 if i < 4 else 0.0085
            ang = math.atan2(side * (0.006 + t * half_span) - side * (0.006 + max(t - 0.1, 0) * half_span), 0.01)
            xf = Matrix.Translation(V((x, y, z_top))) @ Matrix.Rotation(-side * (t * 1.25), 4, "Z")
            mb.box((0, 0, hgt / 2 * (1 if not mirror_z else -1)), (w, depth, hgt), 0, False, xf)
    return mb


def build(rng):
    h = 0.0021
    verts, quads = _mesh(_cranium_sdf, ((-0.088, 0.088), (-0.112, 0.112), (-0.108, 0.088)), h)
    sk = MB()
    sk.add([tuple(v) for v in verts], [tuple(int(i) for i in q) for q in quads], 0, True, None, False)
    jv, jq = _mesh(_jaw_sdf, ((-0.074, 0.074), (-0.030, 0.100), (-0.120, -0.015)), h)
    jaw = MB()
    jaw.add([tuple(v) for v in jv], [tuple(int(i) for i in q) for q in jq], 0, True, None, False)
    # upper and lower teeth
    up = _teeth(rng, -0.0865, True)
    lo = _teeth(rng, -0.0805, False, y_front=0.082, half_span=0.030, n=8)
    return {"skull": sk, "jaw": jaw, "teeth_up": up, "teeth_lo": lo}
