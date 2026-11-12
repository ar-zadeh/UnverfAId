"""mod_drapes_np.py - numpy mesh toolkit for the drapes module (no bpy needed except in NpMesh.to_object).

  catmull_resample(P, kj, ki)     smooth k-fold refinement of a (A,B,3) grid (passes through the input points)
  grid_normals(P)                 per-vertex normals of a grid, oriented consistently
  frames(path)                    parallel-transport frames along a polyline
  tube_sweep(path, radius, sides) closed tube around a polyline (radius scalar or per-point) -> V, F
  lathe(profile, segs)            surface of revolution around local Z
  NpMesh                          accumulator: add(V, F, mat=0, uv=None, smooth=True) ... to_object(name, col, mats)
"""
import math
import numpy as np


# ------------------------------------------------------------------------------------------------ grid helpers
def _cr(p0, p1, p2, p3, t):
    t2, t3 = t * t, t * t * t
    return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3)


def _resample_axis(P, k, axis):
    if k == 1:
        return P
    P = np.moveaxis(P, axis, 0)
    n = P.shape[0]
    ext = np.concatenate([2 * P[:1] - P[1:2], P, 2 * P[-1:] - P[-2:-1]], axis=0)
    out = np.empty(((n - 1) * k + 1,) + P.shape[1:], dtype=np.float64)
    for s in range(n - 1):
        p0, p1, p2, p3 = ext[s], ext[s + 1], ext[s + 2], ext[s + 3]
        for q in range(k):
            out[s * k + q] = _cr(p0, p1, p2, p3, q / k)
    out[-1] = P[-1]
    return np.moveaxis(out, 0, axis)


def catmull_resample(P, kj=2, ki=2):
    P = np.asarray(P, dtype=np.float64)
    return _resample_axis(_resample_axis(P, kj, 0), ki, 1)


def grid_normals(P, face_dir=(1.0, 0.0, 0.0)):
    """Normals of a (A,B,3) grid (cross of d/di and d/dj), all flipped to face `face_dir` on average."""
    dj = np.gradient(P, axis=0)
    di = np.gradient(P, axis=1)
    n = np.cross(di, dj)
    ln = np.linalg.norm(n, axis=2, keepdims=True)
    n = n / np.maximum(ln, 1e-12)
    sgn = 1.0 if float(np.mean(n @ np.asarray(face_dir))) >= 0 else -1.0
    return n * sgn, sgn


def grid_quads(A, B, offset=0, flip=False):
    """quad index array (n,4) for an A x B vertex grid (row-major, j*B+i)."""
    j, i = np.meshgrid(np.arange(A - 1), np.arange(B - 1), indexing="ij")
    a = (j * B + i).ravel()
    q = np.stack([a, a + 1, a + B + 1, a + B], axis=1)
    if flip:
        q = q[:, ::-1]
    return q + offset


# ------------------------------------------------------------------------------------------------ frames / sweeps
def frames(path, up_hint=(0.0, 0.0, 1.0)):
    """Parallel-transport frames (T, N, B) for a polyline (n,3)."""
    path = np.asarray(path, dtype=np.float64)
    n = len(path)
    T = np.gradient(path, axis=0)
    T /= np.maximum(np.linalg.norm(T, axis=1, keepdims=True), 1e-12)
    N = np.zeros_like(T)
    B = np.zeros_like(T)
    h = np.asarray(up_hint, dtype=np.float64)
    if abs(float(np.dot(T[0], h))) > 0.95:
        h = np.array([1.0, 0.0, 0.0])
    N0 = h - np.dot(h, T[0]) * T[0]
    N0 /= np.linalg.norm(N0)
    N[0] = N0
    B[0] = np.cross(T[0], N0)
    for i in range(1, n):
        v = np.cross(T[i - 1], T[i])
        s = np.linalg.norm(v)
        if s < 1e-9:
            N[i] = N[i - 1]
        else:
            ang = math.asin(min(1.0, s))
            ax = v / s
            c, sn = math.cos(ang), math.sin(ang)
            Np = N[i - 1]
            N[i] = Np * c + np.cross(ax, Np) * sn + ax * np.dot(ax, Np) * (1 - c)
        N[i] -= np.dot(N[i], T[i]) * T[i]
        N[i] /= np.linalg.norm(N[i])
        B[i] = np.cross(T[i], N[i])
    return T, N, B


def tube_sweep(path, radius, sides=8, closed=False, caps=True, up_hint=(0, 0, 1), squash=None, twist=0.0, ring_fn=None):
    """Tube around polyline `path`.  radius: scalar or (n,).  squash=(sn, sb): scale of the section along N / B (ribbon-like profiles).
    Returns V (n*sides, 3), F quads (m,4) (+ cap triangles as degenerate quads)."""
    path = np.asarray(path, dtype=np.float64)
    n = len(path)
    r = np.broadcast_to(np.asarray(radius, dtype=np.float64), (n,)).copy()
    T, N, B = frames(path, up_hint)
    ang = np.linspace(0, 2 * math.pi, sides, endpoint=False)
    sn, sb = squash if squash else (1.0, 1.0)
    V = np.empty((n, sides, 3))
    for k in range(sides):
        a = ang[k] + twist
        V[:, k, :] = path + (N * (math.cos(a) * sn) + B * (math.sin(a) * sb)) * r[:, None]
    V = V.reshape(-1, 3)
    j, k = np.meshgrid(np.arange(n - 1), np.arange(sides), indexing="ij")
    a = (j * sides + k).ravel()
    b = (j * sides + (k + 1) % sides).ravel()
    F = np.stack([a, b, b + sides, a + sides], axis=1)
    if caps:
        c0 = len(V)
        c1 = c0 + 1
        V = np.vstack([V, path[0][None], path[-1][None]])
        kk = np.arange(sides)
        f0 = np.stack([np.full(sides, c0), (kk + 1) % sides, kk, np.full(sides, c0)], axis=1)
        f1 = np.stack([np.full(sides, c1), (n - 1) * sides + kk, (n - 1) * sides + (kk + 1) % sides, np.full(sides, c1)], axis=1)
        F = np.vstack([F, f0, f1])
    return V, F


def lathe(profile, segs=24, caps=True):
    """profile [(radius, z), ...] bottom -> top.  Returns V, F (quads; triangles as degenerate quads)."""
    prof = np.asarray(profile, dtype=np.float64)
    m = len(prof)
    ang = np.linspace(0, 2 * math.pi, segs, endpoint=False)
    V = np.empty((m, segs, 3))
    V[:, :, 0] = prof[:, 0:1] * np.cos(ang)[None, :]
    V[:, :, 1] = prof[:, 0:1] * np.sin(ang)[None, :]
    V[:, :, 2] = prof[:, 1:2]
    V = V.reshape(-1, 3)
    j, k = np.meshgrid(np.arange(m - 1), np.arange(segs), indexing="ij")
    a = (j * segs + k).ravel()
    b = (j * segs + (k + 1) % segs).ravel()
    F = np.stack([b, a, a + segs, b + segs], axis=1)
    if caps:
        extra_v = []
        extra_f = []
        if prof[0, 0] > 1e-6:
            c = len(V) + len(extra_v)
            extra_v.append((0.0, 0.0, prof[0, 1]))
            kk = np.arange(segs)
            extra_f.append(np.stack([np.full(segs, c), kk, (kk + 1) % segs, np.full(segs, c)], axis=1))
        if prof[-1, 0] > 1e-6:
            c = len(V) + len(extra_v)
            extra_v.append((0.0, 0.0, prof[-1, 1]))
            kk = np.arange(segs)
            base = (m - 1) * segs
            extra_f.append(np.stack([np.full(segs, c), base + (kk + 1) % segs, base + kk, np.full(segs, c)], axis=1))
        if extra_v:
            V = np.vstack([V, np.asarray(extra_v)])
            F = np.vstack([F] + extra_f)
    return V, F


def rot_to(zdir, ydir_hint=(0, 0, 1)):
    """3x3 matrix whose columns are an orthonormal frame with Z = zdir."""
    z = np.asarray(zdir, dtype=np.float64)
    z = z / np.linalg.norm(z)
    h = np.asarray(ydir_hint, dtype=np.float64)
    if abs(float(np.dot(h, z))) > 0.95:
        h = np.array([1.0, 0.0, 0.0])
    x = np.cross(h, z)
    x /= np.linalg.norm(x)
    y = np.cross(z, x)
    return np.stack([x, y, z], axis=1)


# ------------------------------------------------------------------------------------------------ accumulator
class NpMesh:
    def __init__(self):
        self.V = []
        self.F = []
        self.M = []
        self.UV = []
        self.S = []
        self.n = 0

    def add(self, V, F, mat=0, uv=None, smooth=True):
        V = np.asarray(V, dtype=np.float64)
        F = np.asarray(F, dtype=np.int64)
        self.V.append(V)
        self.F.append(F + self.n)
        self.M.append(np.full(len(F), mat, dtype=np.int32))
        self.S.append(np.full(len(F), bool(smooth)))
        if uv is None:
            self.UV.append(np.zeros((len(F), 4, 2)))
        else:
            self.UV.append(np.asarray(uv, dtype=np.float64))
        self.n += len(V)

    def counts(self):
        return self.n, int(sum(len(f) for f in self.F))

    def to_object(self, name, col, mats=(), origin=None):
        import bpy
        if not self.V:
            return None
        V = np.vstack(self.V)
        F = np.vstack(self.F)
        M = np.concatenate(self.M)
        S = np.concatenate(self.S)
        UV = np.vstack(self.UV)
        me = bpy.data.meshes.new(name)
        tri = F[:, 2] == F[:, 3]
        polys = [tuple(int(x) for x in f[:3]) if t else tuple(int(x) for x in f) for f, t in zip(F, tri)]
        me.from_pydata(V.tolist(), [], polys)
        me.update()
        for m in mats:
            me.materials.append(m)
        if len(mats) > 1 or True:
            me.polygons.foreach_set("material_index", np.minimum(M, max(len(mats) - 1, 0)).astype(np.int32))
        me.polygons.foreach_set("use_smooth", S.tolist())
        # uvs (loop order = polygon order, each polygon its own loops)
        uvl = me.uv_layers.new(name="UVMap")
        flat = []
        for f, t, uv in zip(F, tri, UV):
            flat.extend(uv[:3].ravel().tolist() if t else uv.ravel().tolist())
        uvl.data.foreach_set("uv", flat)
        me.update()
        ob = bpy.data.objects.new(name, me)
        col.objects.link(ob)
        return ob
