"""mod_fireplace_lib.py - geometry toolkit for the fireplace module (numpy based, no operators).

MB            mesh accumulator (grids / strips / fans -> one Blender object, per-face material slots)
path_normals  mitre normals of a 2D path
sweep         profile swept along a 2D path (mouldings, frames, architraves)
rect_path / rrect_path / ellipse helpers
relief_grid   height-field -> grid mesh (carvings)
stroke_field  height-field painted from thick curved strokes (acanthus / scrolls / leaves)
"""
import bpy, bmesh, math
import numpy as np
import rb_common as rb

TAU = math.tau


# ------------------------------------------------------------------------------------------ mesh accumulator
class MB:
    def __init__(self):
        self.verts = []
        self.faces = []          # list of (m,k) int arrays (k = 3 or 4)
        self.fmat = []
        self.n = 0

    def add_verts(self, P):
        P = np.asarray(P, float).reshape(-1, 3)
        s = self.n
        self.verts.append(P)
        self.n += len(P)
        return s

    def add_faces(self, idx, mat=0):
        idx = np.asarray(idx, np.int64)
        if idx.size == 0:
            return
        self.faces.append(idx)
        self.fmat.append(np.full(len(idx), mat, np.int32))

    def grid(self, P, mat=0, flip=False, close_cols=False, close_rows=False):
        """P: (R, C, 3).  Quads (r,c)-(r,c+1)-(r+1,c+1)-(r+1,c)."""
        P = np.asarray(P, float)
        R, C, _ = P.shape
        s = self.add_verts(P)
        ids = (s + np.arange(R * C)).reshape(R, C)
        quads = []
        a, b, c, d = ids[:-1, :-1], ids[:-1, 1:], ids[1:, 1:], ids[1:, :-1]
        quads.append(np.stack([a.ravel(), b.ravel(), c.ravel(), d.ravel()], 1))
        if close_cols:
            quads.append(np.stack([ids[:-1, -1], ids[:-1, 0], ids[1:, 0], ids[1:, -1]], 1))
        if close_rows:
            quads.append(np.stack([ids[-1, :-1], ids[-1, 1:], ids[0, 1:], ids[0, :-1]], 1))
            if close_cols:
                quads.append(np.array([[ids[-1, -1], ids[-1, 0], ids[0, 0], ids[0, -1]]]))
        q = np.concatenate(quads)
        if flip:
            q = q[:, ::-1]
        self.add_faces(q, mat)
        return ids

    def quad(self, p0, p1, p2, p3, mat=0, flip=False):
        s = self.add_verts([p0, p1, p2, p3])
        f = [[s, s + 1, s + 2, s + 3]]
        if flip:
            f = [f[0][::-1]]
        self.add_faces(f, mat)

    def poly(self, pts, mat=0, flip=False):
        pts = np.asarray(pts, float)
        s = self.add_verts(pts)
        f = list(range(s, s + len(pts)))
        self._ngon(f[::-1] if flip else f, mat)

    def _ngon(self, f, mat):
        # store n-gons as triangle fans to keep arrays rectangular
        f = list(f)
        tri = [[f[0], f[i], f[i + 1]] for i in range(1, len(f) - 1)]
        self.add_faces(tri, mat)

    def fan(self, ring_ids, centre, mat=0, flip=False):
        """Triangle fan closing a ring of vertex ids around a new centre point."""
        c = self.add_verts([centre])
        n = len(ring_ids)
        tri = [[c, ring_ids[i], ring_ids[(i + 1) % n]] for i in range(n)]
        if flip:
            tri = [t[::-1] for t in tri]
        self.add_faces(tri, mat)

    def box(self, x0, x1, y0, y1, z0, z1, mat=0, faces="all"):
        """Axis aligned closed box (outward normals)."""
        P = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
             (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
        s = self.add_verts(P)
        F = {"bottom": [0, 3, 2, 1], "top": [4, 5, 6, 7], "front": [0, 1, 5, 4],   # front = -y side
             "back": [2, 3, 7, 6], "left": [0, 4, 7, 3], "right": [1, 2, 6, 5]}
        keys = F.keys() if faces == "all" else faces
        self.add_faces([[s + i for i in F[k]] for k in keys], mat)

    def build(self, name, col, mats=(), smooth=True, sharp_angle=None, loc=(0, 0, 0), rot=(0, 0, 0), weld=None):
        V = np.concatenate(self.verts) if self.verts else np.zeros((0, 3))
        faces = []
        fm = []
        for arr, m in zip(self.faces, self.fmat):
            faces.extend(arr.tolist())
            fm.append(m)
        fm = np.concatenate(fm) if fm else np.zeros(0, np.int32)
        me = bpy.data.meshes.new(name)
        me.from_pydata(V.tolist(), [], faces)
        me.update()
        if len(me.polygons):
            me.polygons.foreach_set("material_index", fm)
        for m in mats:
            me.materials.append(m)
        ob = bpy.data.objects.new(name, me)
        col.objects.link(ob)
        ob.location = loc
        ob.rotation_euler = rot
        if weld:
            bm = bmesh.new()
            bm.from_mesh(me)
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=weld)
            bm.to_mesh(me)
            bm.free()
        if smooth:
            if sharp_angle is None:
                me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
            else:
                rb.shade_by_angle(ob, sharp_angle)
        me.update()
        return ob


# ------------------------------------------------------------------------------------------ 2D paths
def rect_path(x0, x1, z0, z1, closed=True):
    p = [(x0, z0), (x0, z1), (x1, z1), (x1, z0)]
    if closed:
        p.append(p[0])
    return np.array(p, float)


def rrect_path(x0, x1, z0, z1, r_top, r_bot=0.0, n_arc=14, open_bottom=True, step=None):
    """Rounded rectangle.  Open (bottom missing) path from bottom-left, up the left side, over the top, down the right
    side (clockwise as seen with +x right, +z up) - or a closed loop if open_bottom is False.  `step` = max straight edge length."""
    pts = [(x0, z0)]
    pts.append((x0, z1 - r_top))
    for p in arc_pts(x0 + r_top, z1 - r_top, r_top, math.pi, math.pi / 2, n_arc)[1:]:
        pts.append(tuple(p))
    for p in arc_pts(x1 - r_top, z1 - r_top, r_top, math.pi / 2, 0.0, n_arc)[1:]:
        pts.append(tuple(p))
    pts.append((x1, z0))
    if not open_bottom:
        pts.append((x0, z0))
    P = np.array(pts, float)
    if step:
        P = resample(P, step)
    return P


def resample(P, step):
    """Insert points so no segment is longer than step."""
    out = [P[0]]
    for a, b in zip(P[:-1], P[1:]):
        L = np.linalg.norm(b - a)
        k = max(1, int(math.ceil(L / step)))
        for i in range(1, k + 1):
            out.append(a + (b - a) * i / k)
    return np.array(out)


def path_normals(path, closed=False):
    """Mitre-scaled LEFT normals of a polyline (n,2).  Offsetting vertex i by u*M[i] offsets both adjacent edges by u."""
    P = np.asarray(path, float)
    n = len(P)
    if closed and np.allclose(P[0], P[-1]):
        P = P[:-1]
        n -= 1
    E = np.roll(P, -1, 0) - P
    if not closed:
        E[-1] = E[-2]
    Ln = np.linalg.norm(E, axis=1, keepdims=True)
    T = E / np.maximum(Ln, 1e-12)
    Ne = np.stack([-T[:, 1], T[:, 0]], 1)
    Np_ = np.roll(Ne, 1, 0)
    if not closed:
        Np_[0] = Ne[0]
    S = Np_ + Ne
    dot = (Np_ * Ne).sum(1, keepdims=True)
    M = S / np.maximum(1.0 + dot, 0.25)
    return M, P


def sweep(path, profile, closed=False, out_sign=1, plane="xz", mb=None, mat=0, auto_flip=True):
    """Sweep `profile` = [(u, h), ...] along `path` (n,2).
    u = offset along the mitre normal (out_sign * left normal), h = third coordinate (depth y for plane 'xz', height z for 'xy').
    Returns the MB (a new one unless given).  Quad rows = profile points, columns = path points."""
    mb = mb or MB()
    M, P = path_normals(path, closed)
    M = M * out_sign
    K = len(profile)
    n = len(P)
    G = np.zeros((K, n, 3))
    for k, (u, h) in enumerate(profile):
        a = P[:, 0] + u * M[:, 0]
        b = P[:, 1] + u * M[:, 1]
        if plane == "xz":
            G[k, :, 0], G[k, :, 1], G[k, :, 2] = a, h, b
        else:
            G[k, :, 0], G[k, :, 1], G[k, :, 2] = a, b, h
    flip = False
    if auto_flip and n >= 2 and K >= 2:
        # expected normal of the longest profile segment at path vertex 0 (mitre-free)
        best = None
        for k in range(K - 1):
            du, dh = profile[k + 1][0] - profile[k][0], profile[k + 1][1] - profile[k][1]
            L = math.hypot(du, dh)
            if best is None or L > best[0]:
                best = (L, k, du, dh)
        _, k, du, dh = best
        n2 = np.array([-dh, du])
        Mu = M[0] / max(np.linalg.norm(M[0]), 1e-9)
        if plane == "xz":
            exp = np.array([n2[0] * Mu[0], n2[1], n2[0] * Mu[1]])
        else:
            exp = np.array([n2[0] * Mu[0], n2[0] * Mu[1], n2[1]])
        i1 = 1 if n > 1 else 0
        e1 = G[k, i1] - G[k, 0]
        e2 = G[k + 1, 0] - G[k, 0]
        geo = np.cross(e1, e2)
        if np.dot(geo, exp) < 0:
            flip = True
    mb.grid(G, mat=mat, flip=flip, close_cols=closed)
    return mb


# ------------------------------------------------------------------------------------------ height fields
from mod_fireplace_hf import *   # Stroke, stroke_field, bez, spiral, mirror_pts, smoothstep, arc_pts, lit_preview


def relief_grid(H, x0, x1, z0, z1, d0, amp, mb=None, mat=0):
    """Height field H (nz, nx) (row 0 = z0, values 0..1 or metres*amp) -> grid facing +y at depth d0 + amp*H."""
    mb = mb or MB()
    nz, nx = H.shape
    xs = np.linspace(x0, x1, nx)
    zs = np.linspace(z0, z1, nz)
    X, Z = np.meshgrid(xs, zs)
    Y = d0 + amp * H
    P = np.stack([X, Y, Z], -1)
    mb.grid(P, mat=mat, flip=True)
    return mb


# ------------------------------------------------------------------------------------------ solids of revolution / tubes / blobs
def lathe_mb(mb, prof, segs=32, c=(0.0, 0.0, 0.0), mat=0, yaw=0.0, scale_xy=(1.0, 1.0), flip=False):
    """Revolve profile [(r, z), ...] (bottom -> top, r = 0 allowed at the ends) around a vertical axis at c."""
    rows = []
    t = np.linspace(0, TAU, segs, endpoint=False) + yaw
    ct, st = np.cos(t), np.sin(t)
    for r, z in prof:
        if r < 1e-7:
            rows.append(("pt", np.array([c[0], c[1], c[2] + z])))
        else:
            rows.append(("ring", np.stack([c[0] + scale_xy[0] * r * ct, c[1] + scale_xy[1] * r * st, np.full(segs, c[2] + z)], 1)))
    ids = []
    for kind, P in rows:
        if kind == "pt":
            ids.append(np.array([mb.add_verts([P])]))
        else:
            s = mb.add_verts(P)
            ids.append(s + np.arange(segs))
    faces = []
    for a, b in zip(ids[:-1], ids[1:]):
        if len(a) == 1 and len(b) == 1:
            continue
        if len(a) == 1:
            for i in range(segs):
                faces.append([a[0], b[(i + 1) % segs], b[i]])
        elif len(b) == 1:
            for i in range(segs):
                faces.append([a[i], a[(i + 1) % segs], b[0]])
        else:
            for i in range(segs):
                j = (i + 1) % segs
                faces.append([a[i], a[j], b[j], b[i]])
    if flip:
        faces = [f[::-1] for f in faces]
    # lathe winding: profile bottom->top with +r outward gives outward normals when faces are (a_i, a_j, b_j, b_i) viewed from outside
    mb.add_faces_mixed(faces, mat)
    return mb


def _add_faces_mixed(self, faces, mat=0):
    """Add faces of mixed arity (3 or 4)."""
    tri = [f for f in faces if len(f) == 3]
    quad = [f for f in faces if len(f) == 4]
    if tri:
        self.add_faces(tri, mat)
    if quad:
        self.add_faces(quad, mat)


MB.add_faces_mixed = _add_faces_mixed


def tube_mb(mb, pts, r, sides=10, mat=0, caps=True, ref=(0.0, 0.0, 1.0)):
    """Round tube along a 3D polyline.  r = float or per-point array."""
    P = np.asarray(pts, float)
    n = len(P)
    r = np.full(n, float(r)) if np.isscalar(r) else np.asarray(r, float)
    T = np.zeros_like(P)
    T[1:-1] = P[2:] - P[:-2]
    T[0] = P[1] - P[0]
    T[-1] = P[-1] - P[-2]
    T /= np.maximum(np.linalg.norm(T, axis=1, keepdims=True), 1e-12)
    refv = np.array(ref, float)
    if abs(np.dot(refv, T[0])) > 0.95:
        refv = np.array([1.0, 0.0, 0.0])
    N = np.cross(T[0], refv)
    N /= np.linalg.norm(N)
    rings = np.zeros((n, sides, 3))
    ang = np.linspace(0, TAU, sides, endpoint=False)
    for i in range(n):
        N = N - T[i] * np.dot(N, T[i])
        N /= max(np.linalg.norm(N), 1e-12)
        B = np.cross(T[i], N)
        rings[i] = P[i] + r[i] * (np.cos(ang)[:, None] * N + np.sin(ang)[:, None] * B)
    ids = mb.grid(rings, mat=mat, close_cols=True, flip=False)
    if caps:
        for end, flipc in ((0, False), (n - 1, True)):
            c = mb.add_verts([P[end]])
            ring_ids = ids[end]
            tri = [[c, ring_ids[(i + 1) % sides], ring_ids[i]] if not flipc else [c, ring_ids[i], ring_ids[(i + 1) % sides]]
                   for i in range(sides)]
            mb.add_faces(tri, mat)
    return mb


def blob_mb(mb, c, radii, seed=0, nu=14, nv=9, rough=0.25, mat=0, yaw=0.0, squash=1.0):
    """Irregular lump (displaced ellipsoid) - cinders, ash heaps, coal."""
    R = np.random.RandomState(seed)
    u = np.linspace(0, TAU, nu, endpoint=False)
    v = np.linspace(0.0, math.pi, nv)
    ph = R.rand(6) * TAU
    rows = []
    for j, vv in enumerate(v):
        if j == 0 or j == nv - 1:
            rows.append(None)
            continue
        ring = []
        for uu in u:
            d = 1.0 + rough * (0.55 * math.sin(2.3 * uu + ph[0] + 1.7 * vv) + 0.35 * math.sin(4.1 * uu + 3.0 * vv + ph[1])
                               + 0.25 * math.sin(5.0 * vv + ph[2])) + rough * 0.25 * (R.rand() - 0.5)
            x = radii[0] * d * math.sin(vv) * math.cos(uu)
            y = radii[1] * d * math.sin(vv) * math.sin(uu)
            z = radii[2] * d * math.cos(vv) * (1.0 if math.cos(vv) > 0 else squash)
            ring.append((x, y, z))
        rows.append(np.array(ring))
    cy, sy = math.cos(yaw), math.sin(yaw)
    def tr(Q):
        Q = np.array(Q, float)
        x, y = Q[..., 0].copy(), Q[..., 1].copy()
        Q[..., 0] = cy * x - sy * y + c[0]
        Q[..., 1] = sy * x + cy * y + c[1]
        Q[..., 2] += c[2]
        return Q
    body = np.stack([r for r in rows if r is not None])
    ids = mb.grid(tr(body), mat=mat, close_cols=True, flip=True)
    top = mb.add_verts([tr([[0, 0, radii[2] * 1.0]])[0]])
    bot = mb.add_verts([tr([[0, 0, -radii[2] * squash]])[0]])
    ns = ids.shape[1]
    mb.add_faces([[top, ids[0][i], ids[0][(i + 1) % ns]] for i in range(ns)], mat)
    mb.add_faces([[bot, ids[-1][(i + 1) % ns], ids[-1][i]] for i in range(ns)], mat)
    return mb
