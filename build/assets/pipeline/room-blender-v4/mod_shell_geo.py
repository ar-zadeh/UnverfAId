"""mod_shell_geo.py - tiny mesh-building toolkit used by the shell module (pure python lists -> one bpy mesh).

  MB            mesh builder: vertices, polygons, per-corner UVs, per-face material slot + smooth flag, one float point attribute
  vnoise / vnoise1   deterministic smooth value noise (2D / 1D) in [0, 1]
  offset_poly   inward offset of a convex CCW polygon with a distance per edge
  clip_poly     Sutherland-Hodgman clip of a convex polygon by a half-plane, edges carry attribute tuples
  seed_of       stable (process independent) integer seed from arbitrary parts
"""
import math
import zlib
import bpy


def seed_of(*parts):
    return zlib.crc32("|".join(str(p) for p in parts).encode()) & 0x7FFFFFFF


# ------------------------------------------------------------------------------------------ noise
def _h(ix, iy, seed):
    n = (ix * 374761393 + iy * 668265263 + seed * 1442695040888963407) & 0xFFFFFFFFFFFFFFFF
    n = ((n ^ (n >> 29)) * 0xBF58476D1CE4E5B9) & 0xFFFFFFFFFFFFFFFF
    n = ((n ^ (n >> 32)) * 0x94D049BB133111EB) & 0xFFFFFFFFFFFFFFFF
    n ^= n >> 31
    return (n & 0xFFFFFF) / 16777216.0


def vnoise(x, y, seed=0):
    """smooth 2D value noise in [0,1]"""
    ix, iy = math.floor(x), math.floor(y)
    fx, fy = x - ix, y - iy
    u = fx * fx * (3.0 - 2.0 * fx)
    v = fy * fy * (3.0 - 2.0 * fy)
    a = _h(ix, iy, seed)
    b = _h(ix + 1, iy, seed)
    c = _h(ix, iy + 1, seed)
    d = _h(ix + 1, iy + 1, seed)
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v


def vnoise1(x, seed=0):
    """smooth 1D value noise in [0,1]"""
    ix = math.floor(x)
    fx = x - ix
    u = fx * fx * (3.0 - 2.0 * fx)
    a = _h(ix, 7919, seed)
    b = _h(ix + 1, 7919, seed)
    return a + (b - a) * u


def fbm(x, y, seed=0, octaves=3, lac=2.1, gain=0.5):
    s, amp, tot = 0.0, 1.0, 0.0
    for o in range(octaves):
        s += amp * vnoise(x, y, seed + o * 31)
        tot += amp
        amp *= gain
        x *= lac
        y *= lac
    return s / tot


def smoothstep(a, b, x):
    if b == a:
        return 1.0 if x >= b else 0.0
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3.0 - 2.0 * t)


def lerp(a, b, t):
    return a + (b - a) * t


# ------------------------------------------------------------------------------------------ mesh builder
class MB:
    """Mesh builder.  face(idx, uv, mat, smooth) - uv is a list of (u, v) per corner (or None -> zeros)."""

    def __init__(self):
        self.V = []
        self.F = []
        self.UV = []
        self.M = []
        self.S = []
        self.A = []
        self.cur = 0.0          # value of the point attribute written for the vertices created next

    def v(self, x, y, z):
        self.V.append((x, y, z))
        self.A.append(self.cur)
        return len(self.V) - 1

    def face(self, idx, uv=None, mat=0, smooth=False):
        self.F.append(tuple(idx))
        self.UV.append(uv if uv is not None else [(0.0, 0.0)] * len(idx))
        self.M.append(mat)
        self.S.append(smooth)

    def quad(self, a, b, c, d, uv=None, mat=0, smooth=False):
        self.face((a, b, c, d), uv, mat, smooth)

    def tri(self, a, b, c, uv=None, mat=0, smooth=False):
        self.face((a, b, c), uv, mat, smooth)

    # -- orientation helper: flip every face so that the face with the largest `key` value points along `want`
    def orient_by(self, key_point, want, first_face=0):
        """flip ALL faces from first_face on when the face whose centre maximises key_point(centre) has a normal against `want`"""
        best, bi = None, None
        for i in range(first_face, len(self.F)):
            f = self.F[i]
            c = [0.0, 0.0, 0.0]
            for k in f:
                p = self.V[k]
                c[0] += p[0]
                c[1] += p[1]
                c[2] += p[2]
            n = len(f)
            c = (c[0] / n, c[1] / n, c[2] / n)
            val = key_point(c)
            if best is None or val > best:
                best, bi = val, i
        if bi is None:
            return False
        nrm = self.normal(bi)
        if nrm[0] * want[0] + nrm[1] * want[1] + nrm[2] * want[2] < 0:
            self.flip(first_face)
            return True
        return False

    def normal(self, i):
        f = self.F[i]
        nx = ny = nz = 0.0
        n = len(f)
        for k in range(n):
            p = self.V[f[k]]
            q = self.V[f[(k + 1) % n]]
            nx += (p[1] - q[1]) * (p[2] + q[2])
            ny += (p[2] - q[2]) * (p[0] + q[0])
            nz += (p[0] - q[0]) * (p[1] + q[1])
        L = math.sqrt(nx * nx + ny * ny + nz * nz) or 1.0
        return (nx / L, ny / L, nz / L)

    def flip(self, first_face=0):
        for i in range(first_face, len(self.F)):
            self.F[i] = tuple(reversed(self.F[i]))
            self.UV[i] = list(reversed(self.UV[i]))

    def stats(self):
        return len(self.V), len(self.F)

    def build(self, name, col, mats, attr_name=None):
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.V, [], self.F)
        uvl = me.uv_layers.new(name="UVMap")
        flat = []
        for f in self.UV:
            for uv in f:
                flat.append(uv[0])
                flat.append(uv[1])
        uvl.data.foreach_set("uv", flat)
        me.polygons.foreach_set("material_index", self.M)
        me.polygons.foreach_set("use_smooth", self.S)
        if attr_name:
            at = me.attributes.new(attr_name, "FLOAT", "POINT")
            at.data.foreach_set("value", self.A)
        for m in mats:
            me.materials.append(m)
        me.update()
        ob = bpy.data.objects.new(name, me)
        col.objects.link(ob)
        return ob


# ------------------------------------------------------------------------------------------ polygons (CCW, convex)
def poly_area(P):
    s = 0.0
    n = len(P)
    for i in range(n):
        x0, y0 = P[i]
        x1, y1 = P[(i + 1) % n]
        s += x0 * y1 - x1 * y0
    return 0.5 * s


def poly_centroid(P):
    a = poly_area(P)
    n = len(P)
    if abs(a) < 1e-12:
        return (sum(p[0] for p in P) / n, sum(p[1] for p in P) / n)
    cx = cy = 0.0
    for i in range(n):
        x0, y0 = P[i]
        x1, y1 = P[(i + 1) % n]
        f = x0 * y1 - x1 * y0
        cx += (x0 + x1) * f
        cy += (y0 + y1) * f
    return (cx / (6 * a), cy / (6 * a))


def offset_poly(P, d):
    """inward offset of a convex CCW polygon; d = list with the distance for every edge i (P[i] -> P[i+1]).
    Returns None when the result degenerates."""
    n = len(P)
    lines = []
    for i in range(n):
        ax, ay = P[i]
        bx, by = P[(i + 1) % n]
        tx, ty = bx - ax, by - ay
        L = math.hypot(tx, ty)
        if L < 1e-9:
            return None
        tx /= L
        ty /= L
        nx, ny = -ty, tx
        lines.append((nx, ny, nx * ax + ny * ay + d[i], tx, ty))
    out = []
    for j in range(n):
        n1x, n1y, c1, _, _ = lines[j - 1]
        n2x, n2y, c2, _, _ = lines[j]
        det = n1x * n2y - n1y * n2x
        if abs(det) < 1e-9:
            out.append((P[j][0] + n2x * d[j], P[j][1] + n2y * d[j]))
        else:
            out.append(((c1 * n2y - c2 * n1y) / det, (n1x * c2 - n2x * c1) / det))
    # validity: every edge keeps its direction, area stays positive
    for i in range(n):
        ex, ey = out[(i + 1) % n][0] - out[i][0], out[(i + 1) % n][1] - out[i][1]
        if ex * lines[i][3] + ey * lines[i][4] <= 1e-6:
            return None
    if poly_area(out) < 1e-6:
        return None
    return out


def clip_poly(P, T, nx, ny, c, cut_attr):
    """Keep the part of convex polygon P with nx*x+ny*y-c >= 0.  T[i] = attribute tuple of edge P[i]->P[i+1].
    The new edge lying on the cut gets `cut_attr`.  Returns (P2, T2) or (None, None)."""
    n = len(P)
    out, tout = [], []
    for i in range(n):
        a, b = P[i], P[(i + 1) % n]
        da = nx * a[0] + ny * a[1] - c
        db = nx * b[0] + ny * b[1] - c
        if da >= 0:
            if db >= 0:
                out.append(a)
                tout.append(T[i])
            else:
                t = da / (da - db)
                I = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
                out.append(a)
                tout.append(T[i])
                out.append(I)
                tout.append(cut_attr)
        else:
            if db >= 0:
                t = da / (da - db)
                I = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
                out.append(I)
                tout.append(T[i])
    # drop duplicate consecutive points
    P2, T2 = [], []
    m = len(out)
    for i in range(m):
        q = out[(i + 1) % m]
        if math.hypot(out[i][0] - q[0], out[i][1] - q[1]) < 1e-5:
            continue
        P2.append(out[i])
        T2.append(tout[i])
    if len(P2) < 3 or abs(poly_area(P2)) < 1e-6:
        return None, None
    return P2, T2


def inradius(P):
    """smallest distance from the centroid to an edge line of convex polygon P"""
    cx, cy = poly_centroid(P)
    n = len(P)
    best = 1e9
    for i in range(n):
        ax, ay = P[i]
        bx, by = P[(i + 1) % n]
        tx, ty = bx - ax, by - ay
        L = math.hypot(tx, ty)
        if L < 1e-9:
            continue
        d = abs((cx - ax) * ty - (cy - ay) * tx) / L
        best = min(best, d)
    return best
