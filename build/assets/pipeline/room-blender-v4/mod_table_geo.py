"""mod_table_geo.py - pure geometry helpers for the table module (no scene side effects).

MB        mesh builder (vertices, faces, per-face material slot) -> bpy object
loft()    stitch rows of points into quads (closed/open columns and rows, end caps)
fillet()  round the corners of a 2D polygon profile (quadratic-bezier fillets, per-corner set-back)
EPath     offset curves of an ellipse with arc-length parametrisation
"""
import math, bisect
import bpy, bmesh
from mathutils import Vector

TAU = math.tau


# ------------------------------------------------------------------------------------------ mesh builder
class MB:
    """Accumulates vertices / faces / material ids; build() turns it into a mesh object."""

    def __init__(self):
        self.v = []
        self.f = []
        self.m = []

    # -- raw access
    def vert(self, p):
        self.v.append((float(p[0]), float(p[1]), float(p[2])))
        return len(self.v) - 1

    def face(self, ids, mat=0):
        self.f.append(tuple(ids))
        self.m.append(mat)

    def poly(self, pts, mat=0, flip=False):
        """Add a single polygon from points."""
        ids = [self.vert(p) for p in pts]
        if flip:
            ids.reverse()
        self.face(ids, mat)

    def merge(self, other, offset=(0, 0, 0)):
        base = len(self.v)
        ox, oy, oz = offset
        self.v.extend((x + ox, y + oy, z + oz) for x, y, z in other.v)
        self.f.extend(tuple(i + base for i in f) for f in other.f)
        self.m.extend(other.m)

    def transform(self, fn):
        """Apply fn((x,y,z)) -> (x,y,z) to every vertex."""
        self.v = [tuple(fn(p)) for p in self.v]

    def __len__(self):
        return len(self.f)

    # -- build
    def build(self, name, col, mats, origin=(0, 0, 0), recalc=True, smooth_angle=35.0, parent=None):
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.v, [], self.f)
        for mt in mats:
            me.materials.append(mt)
        me.polygons.foreach_set("material_index", self.m)
        me.update()
        if recalc:
            bm = bmesh.new()
            bm.from_mesh(me)
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            bm.to_mesh(me)
            bm.free()
        ob = bpy.data.objects.new(name, me)
        col.objects.link(ob)
        ob.location = origin
        if parent is not None:
            ob.parent = parent
        if smooth_angle is not None:
            shade_by_angle(ob, smooth_angle)
        return ob


def shade_by_angle(ob, angle_deg=35.0):
    """Smooth-shade, keep edges sharper than angle_deg hard (bmesh, no operators)."""
    me = ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    lim = math.radians(angle_deg)
    for f in bm.faces:
        f.smooth = True
    for e in bm.edges:
        if len(e.link_faces) == 2:
            e.smooth = e.calc_face_angle(0.0) < lim
        else:
            e.smooth = False
    bm.to_mesh(me)
    bm.free()
    me.update()


# ------------------------------------------------------------------------------------------ lofting
def loft(mb, rows, closed_cols=True, closed_rows=False, mat=0, col_mats=None, cap0=False, cap1=False,
         cap_mat=None, flip=False, row_mats=None):
    """Stitch `rows` (list of equal-length lists of (x,y,z)) into quads.
    closed_cols : each row is a closed loop (last point connects to first)
    closed_rows : last row connects to first row
    col_mats    : material per column edge (len = number of column edges) else `mat`
    cap0/cap1   : close the first / last row with an n-gon (needs closed_cols)."""
    nr, nc = len(rows), len(rows[0])
    base = len(mb.v)
    for r in rows:
        for p in r:
            mb.v.append((float(p[0]), float(p[1]), float(p[2])))
    ncc = nc if closed_cols else nc - 1
    nrr = nr if closed_rows else nr - 1
    for i in range(nrr):
        i2 = (i + 1) % nr
        for j in range(ncc):
            j2 = (j + 1) % nc
            a = base + i * nc + j
            b = base + i * nc + j2
            c = base + i2 * nc + j2
            d = base + i2 * nc + j
            mb.f.append((a, d, c, b) if flip else (a, b, c, d))
            if row_mats is not None:
                mb.m.append(row_mats[i])
            else:
                mb.m.append(col_mats[j] if col_mats is not None else mat)
    cm = mat if cap_mat is None else cap_mat
    if cap0:
        ids = [base + j for j in range(nc)]
        mb.f.append(tuple(ids))
        mb.m.append(cm)
    if cap1:
        ids = [base + (nr - 1) * nc + j for j in range(nc)]
        mb.f.append(tuple(reversed(ids)))
        mb.m.append(cm)


# ------------------------------------------------------------------------------------------ ellipse offset path
class EPath:
    """Closed offset curve of the ellipse (a cos t, b sin t); offset d measured along the outward normal.
    Arc-length parametrised for even tessellation."""

    def __init__(self, a, b, d, n=4096):
        self.a, self.b, self.d = a, b, d
        self.n = n
        self.ts = [TAU * i / n for i in range(n + 1)]
        pts = [self.pt(t) for t in self.ts]
        s = [0.0]
        for i in range(1, n + 1):
            s.append(s[-1] + math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
        self.s = s
        self.L = s[-1]

    def nrm_t(self, t):
        c, sn = math.cos(t), math.sin(t)
        nx, ny = self.b * c, self.a * sn
        l = math.hypot(nx, ny)
        return nx / l, ny / l

    def pt(self, t):
        c, sn = math.cos(t), math.sin(t)
        nx, ny = self.nrm_t(t)
        return self.a * c + self.d * nx, self.b * sn + self.d * ny

    def s_of_t(self, t):
        t = t % TAU
        k = t / TAU * self.n
        i = int(k)
        f = k - i
        if i >= self.n:
            return self.s[-1]
        return self.s[i] * (1 - f) + self.s[i + 1] * f

    def t_of_s(self, s):
        s = s % self.L
        i = bisect.bisect_right(self.s, s) - 1
        i = max(0, min(self.n - 1, i))
        seg = self.s[i + 1] - self.s[i]
        f = (s - self.s[i]) / seg if seg > 0 else 0.0
        return self.ts[i] * (1 - f) + self.ts[i + 1] * f

    def at_s(self, s, off=0.0):
        """point and unit outward normal at arc length s, optionally shifted by extra outward offset `off`"""
        t = self.t_of_s(s)
        x, y = self.pt(t)
        nx, ny = self.nrm_t(t)
        return (x + off * nx, y + off * ny), (nx, ny)

    def tangent_at_s(self, s):
        t = self.t_of_s(s)
        nx, ny = self.nrm_t(t)
        return (-ny, nx)

    def samples(self, s0, s1, step):
        """arc-length samples from s0 to s1 inclusive (about `step` apart)"""
        n = max(1, int(math.ceil((s1 - s0) / step)))
        return [s0 + (s1 - s0) * i / n for i in range(n + 1)]


def slices_along(path, svals, profile, zero=(0.0, 0.0), skew=None):
    """Profile slices along path at arc lengths svals.  profile = [(u, z)], u = extra outward offset from the path
    (so the path itself is u = 0).  skew = (k0, k1) shifts the arc coordinate by k*(u) at the first/last slice (slanted
    joints) fading linearly across the slices."""
    rows = []
    n = len(svals)
    for i, s in enumerate(svals):
        row = []
        f = i / (n - 1) if n > 1 else 0.0
        for (u, z) in profile:
            ss = s
            if skew is not None:
                ss = s + (skew[0] * (1 - f) + skew[1] * f) * u
            (x, y), (nx, ny) = path.at_s(ss, u)
            row.append((x, y, z))
        rows.append(row)
    return rows


# ------------------------------------------------------------------------------------------ noise (deterministic)
def _h(ix, iy, seed):
    n = (ix * 374761393 + iy * 668265263 + seed * 2147483647) & 0xFFFFFFFF
    n = (n ^ (n >> 13)) * 1274126177 & 0xFFFFFFFF
    n ^= n >> 16
    return (n & 0xFFFFF) / float(0xFFFFF)


def vnoise(x, y, seed=0):
    """smooth value noise in [0,1]"""
    ix, iy = math.floor(x), math.floor(y)
    fx, fy = x - ix, y - iy
    ux = fx * fx * (3 - 2 * fx)
    uy = fy * fy * (3 - 2 * fy)
    a = _h(ix, iy, seed)
    b = _h(ix + 1, iy, seed)
    c = _h(ix, iy + 1, seed)
    d = _h(ix + 1, iy + 1, seed)
    return (a * (1 - ux) + b * ux) * (1 - uy) + (c * (1 - ux) + d * ux) * uy


def fbm(x, y, seed=0, octaves=4):
    v, amp, fr, tot = 0.0, 0.5, 1.0, 0.0
    for o in range(octaves):
        v += amp * vnoise(x * fr, y * fr, seed + o * 17)
        tot += amp
        amp *= 0.5
        fr *= 2.0
    return v / tot


def smoothstep(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)
