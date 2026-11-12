"""mod_rwall_geo.py - small bmesh toolkit used by the rwall module (and only by it).

MB  = mesh builder: accumulate many parts (boxes, lathes, tubes, lofts, spheres...) into ONE bmesh with per-part
      material slot indices, then turn it into an object (optionally beveled + angle-shaded).
All coordinates are in the builder's local frame, metres, Z up.
"""
import bpy, bmesh, math
from mathutils import Vector as V, Matrix, Quaternion, Euler
import rb_common as rb

TAU = math.tau


# ----------------------------------------------------------------------------------------------- curves
def catmull(points, n=8, closed=False, alpha=0.5):
    """Centripetal Catmull-Rom through `points` (list of V/tuples) -> list of V, n samples per segment."""
    P = [V(p) for p in points]
    if len(P) < 3:
        return P
    if closed:
        P = [P[-1]] + P + [P[0], P[1]]
    else:
        P = [P[0] + (P[0] - P[1])] + P + [P[-1] + (P[-1] - P[-2])]
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        t0 = 0.0
        t1 = t0 + max((p1 - p0).length, 1e-9) ** alpha
        t2 = t1 + max((p2 - p1).length, 1e-9) ** alpha
        t3 = t2 + max((p3 - p2).length, 1e-9) ** alpha
        for k in range(n):
            t = t1 + (t2 - t1) * k / n
            a1 = (t1 - t) / (t1 - t0) * p0 + (t - t0) / (t1 - t0) * p1
            a2 = (t2 - t) / (t2 - t1) * p1 + (t - t1) / (t2 - t1) * p2
            a3 = (t3 - t) / (t3 - t2) * p2 + (t - t2) / (t3 - t2) * p3
            b1 = (t2 - t) / (t2 - t0) * a1 + (t - t0) / (t2 - t0) * a2
            b2 = (t3 - t) / (t3 - t1) * a2 + (t - t1) / (t3 - t1) * a3
            out.append((t2 - t) / (t2 - t1) * b1 + (t - t1) / (t2 - t1) * b2)
    if not closed:
        out.append(P[-2].copy())
    return out


def resample(path, n):
    """Resample a polyline to n points equally spaced by arc length."""
    P = [V(p) for p in path]
    L = [0.0]
    for a, b in zip(P[:-1], P[1:]):
        L.append(L[-1] + (b - a).length)
    tot = L[-1]
    out = []
    j = 0
    for i in range(n):
        s = tot * i / (n - 1)
        while j < len(P) - 2 and L[j + 1] < s:
            j += 1
        seg = max(L[j + 1] - L[j], 1e-12)
        out.append(P[j].lerp(P[j + 1], (s - L[j]) / seg))
    return out


def frames_along(path, up_hint=None):
    """Rotation-minimising frames along a polyline: returns [(tangent, normal, binormal)]."""
    P = [V(p) for p in path]
    n = len(P)
    T = []
    for i in range(n):
        a = P[max(i - 1, 0)]
        b = P[min(i + 1, n - 1)]
        t = (b - a)
        T.append(t.normalized() if t.length > 1e-12 else V((0, 0, 1)))
    t0 = T[0]
    ref = up_hint if up_hint is not None else (V((0, 0, 1)) if abs(t0.z) < 0.95 else V((1, 0, 0)))
    nrm = (ref - t0 * ref.dot(t0)).normalized()
    out = []
    for i in range(n):
        if i > 0:
            q = T[i - 1].rotation_difference(T[i])
            nrm = (q @ nrm)
            nrm = (nrm - T[i] * nrm.dot(T[i])).normalized()
        out.append((T[i], nrm.copy(), T[i].cross(nrm).normalized()))
    return out


def rrect(w, h, r, n=4):
    """Rounded rectangle outline (CCW) centred on 0, size w x h, corner radius r -> list of (x, y)."""
    r = min(r, w / 2 - 1e-6, h / 2 - 1e-6)
    pts = []
    cs = [(w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)]
    for cx, cy, a0 in cs:
        for k in range(n + 1):
            a = math.radians(a0 + 90.0 * k / n)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


# ----------------------------------------------------------------------------------------------- builder
class MB:
    def __init__(self, name, mats=()):
        self.name = name
        self.bm = bmesh.new()
        self.mats = list(mats)
        self.uv = None

    # ---- low level
    def vert(self, p):
        return self.bm.verts.new(tuple(p))

    def face(self, vs, mi=0, smooth=False):
        try:
            f = self.bm.faces.new(vs)
        except ValueError:
            return None            # duplicate face
        f.material_index = mi
        f.smooth = smooth
        return f

    def quad(self, a, b, c, d, mi=0, smooth=False):
        return self.face([self.vert(a), self.vert(b), self.vert(c), self.vert(d)], mi, smooth)

    def poly(self, pts, mi=0, smooth=False):
        return self.face([self.vert(p) for p in pts], mi, smooth)

    # ---- primitives
    def box(self, center, size, rot=None, mi=0, taper=None):
        """Box.  rot = Matrix(3x3|4x4) or Euler tuple.  taper=(sx, sy): scale of the top face in x,y relative to the bottom."""
        cx, cy, cz = center
        sx, sy, sz = size
        X = [-0.5, 0.5]
        corners = []
        for k in (0, 1):
            for j in X:
                for i in X:
                    s = 1.0
                    tx = taper[0] if (taper and k == 1) else 1.0
                    ty = taper[1] if (taper and k == 1) else 1.0
                    corners.append(V((i * sx * tx, j * sy * ty, (k - 0.5) * sz)))
        # order: k=0: (-,-),(+,-),(-,+),(+,+) ; k=1 same
        M = _mat3(rot)
        vs = [self.vert(M @ c + V(center)) for c in
              [corners[0], corners[1], corners[3], corners[2], corners[4], corners[5], corners[7], corners[6]]]
        idx = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        fs = []
        for a, b, c, d in idx:
            fs.append(self.face([vs[a], vs[b], vs[c], vs[d]], mi))
        return fs

    def loft(self, rings, closed=True, mi=0, smooth=True, cap0=False, cap1=False, flip=False):
        """Connect rings (lists of V, all the same length) into a quad strip surface."""
        vr = [[self.vert(p) for p in r] for r in rings]
        n = len(vr[0])
        fs = []
        for a, b in zip(vr[:-1], vr[1:]):
            rng_ = range(n) if closed else range(n - 1)
            for i in rng_:
                j = (i + 1) % n
                q = [a[i], a[j], b[j], b[i]]
                if flip:
                    q = q[::-1]
                fs.append(self.face(q, mi, smooth))
        if cap0:
            fs.append(self.face(vr[0][::-1] if not flip else vr[0], mi, False))
        if cap1:
            fs.append(self.face(vr[-1] if not flip else vr[-1][::-1], mi, False))
        return fs

    def lathe(self, prof, segs=32, mi=0, smooth=True, xf=None, start=0.0, sweep=TAU):
        """Revolve [(r, z), ...] (bottom -> top) around local Z; xf = Matrix 4x4 applied to every vertex."""
        xf = xf or Matrix.Identity(4)
        full = abs(sweep - TAU) < 1e-6
        rings = []
        for (r, z) in prof:
            ring = []
            for i in range(segs if full else segs + 1):
                a = start + sweep * i / segs
                ring.append(xf @ V((r * math.cos(a), r * math.sin(a), z)))
            rings.append(ring)
        return self._loft_rings_merge(rings, full, mi, smooth)

    def _loft_rings_merge(self, rings, closed, mi, smooth, flip=False):
        """loft rings, collapsing rings whose points all coincide (r == 0) into a pole."""
        vr = []
        for ring in rings:
            c = sum(ring, V()) / len(ring)
            if all((p - c).length < 1e-9 for p in ring):
                vr.append([self.vert(c)] * len(ring))
            else:
                vr.append([self.vert(p) for p in ring])
        n = len(vr[0])
        fs = []
        for a, b in zip(vr[:-1], vr[1:]):
            rng_ = range(n) if closed else range(n - 1)
            for i in rng_:
                j = (i + 1) % n
                q = [a[i], a[j], b[j], b[i]]
                uniq = []
                for v_ in q:
                    if v_ not in uniq:
                        uniq.append(v_)
                if len(uniq) < 3:
                    continue
                if flip:
                    uniq = uniq[::-1]
                fs.append(self.face(uniq, mi, smooth))
        return fs

    def disc(self, center, r, segs=24, normal=(0, 0, 1), mi=0, smooth=False, flip=False):
        n = V(normal).normalized()
        t = n.cross(V((0, 0, 1)) if abs(n.z) < 0.9 else V((1, 0, 0))).normalized()
        b = n.cross(t)
        pts = [V(center) + (t * math.cos(TAU * i / segs) + b * math.sin(TAU * i / segs)) * r for i in range(segs)]
        vs = [self.vert(p) for p in pts]
        return self.face(vs[::-1] if flip else vs, mi, smooth)

    def tube(self, path, radius, segs=10, mi=0, smooth=True, cap0=True, cap1=True, up_hint=None, ellipse=None, twist=0.0):
        """Round (or elliptical) tube along a polyline.  radius: float or f(t in [0,1]) -> float.
        ellipse = (kx, ky) scales the section along (normal, binormal).  cap0/cap1: False | True (flat) | 'round'."""
        P = [V(p) for p in path]
        fr = frames_along(P, up_hint)
        n = len(P)
        kx, ky = ellipse if ellipse else (1.0, 1.0)
        rings, rads = [], []
        for i, (T, N, B) in enumerate(fr):
            t = i / max(n - 1, 1)
            r = radius(t) if callable(radius) else radius
            rads.append(r)
            rings.append([P[i] + (N * math.cos(TAU * k / segs + twist * t) * kx + B * math.sin(TAU * k / segs + twist * t) * ky) * r
                          for k in range(segs)])
        fs = list(self.loft(rings, True, mi, smooth))
        for cap, idx in ((cap0, 0), (cap1, n - 1)):
            if not cap:
                continue
            start = (idx == 0)
            T = fr[idx][0] * (-1 if start else 1)
            ring, c, r = rings[idx], P[idx], rads[idx]
            if cap == "round":
                steps = 3
                seq = [ring]
                for s in range(1, steps + 1):
                    ang = (math.pi / 2) * s / (steps + 1)
                    seq.append([c + (ring[k] - c) * math.cos(ang) + T * (math.sin(ang) * r) for k in range(segs)])
                fs += self.loft(seq, True, mi, smooth, flip=start)
                tip = self.vert(c + T * r)
                last = [self.vert(p) for p in seq[-1]]
                for k in range(segs):
                    j = (k + 1) % segs
                    fs.append(self.face([tip, last[j], last[k]] if start else [last[k], last[j], tip], mi, smooth))
            else:
                vs = [self.vert(p) for p in ring]
                fs.append(self.face(vs[::-1] if start else vs, mi, False))
        return fs

    def sphere(self, c, r, segs=16, rings=10, mi=0, smooth=True, scale=(1, 1, 1), rot=None):
        M = _mat3(rot)
        prof = []
        for j in range(rings + 1):
            a = -math.pi / 2 + math.pi * j / rings
            prof.append((max(math.cos(a), 0.0) * r, math.sin(a) * r))
        xf = Matrix.Translation(V(c)) @ M.to_4x4() @ Matrix.Diagonal(V((scale[0], scale[1], scale[2], 1.0)))
        prof[0] = (0.0, prof[0][1])
        prof[-1] = (0.0, prof[-1][1])
        return self.lathe(prof, segs, mi, smooth, xf)

    def torus(self, c, R, r, segs=48, sides=10, mi=0, smooth=True, rot=None, scale=(1, 1, 1), sweep=TAU, start=0.0):
        """Torus (ring) centred c, axis = local Z of rot; major radius R, minor r."""
        M = _mat3(rot)
        xf = Matrix.Translation(V(c)) @ M.to_4x4() @ Matrix.Diagonal(V((scale[0], scale[1], scale[2], 1.0)))
        full = abs(sweep - TAU) < 1e-6
        rings = []
        for i in range(segs if full else segs + 1):
            a = start + sweep * i / segs
            d = V((math.cos(a), math.sin(a), 0))
            ring = []
            for k in range(sides):
                b = TAU * k / sides
                ring.append(xf @ (d * (R + r * math.cos(b)) + V((0, 0, r * math.sin(b)))))
            rings.append(ring)
        # loft along the sweep: rings are cross-sections
        fs = self.loft(rings + ([rings[0]] if full else []), True, mi, smooth)
        return fs

    def extrude_poly(self, pts2d, z0, z1, mi=0, xf=None, smooth=False, cap=True):
        """Prism from a 2D polygon (CCW) between z0 and z1 (local), xf = Matrix4 for placement."""
        xf = xf or Matrix.Identity(4)
        lo = [self.vert(xf @ V((x, y, z0))) for x, y in pts2d]
        hi = [self.vert(xf @ V((x, y, z1))) for x, y in pts2d]
        n = len(pts2d)
        fs = []
        for i in range(n):
            j = (i + 1) % n
            fs.append(self.face([lo[i], lo[j], hi[j], hi[i]], mi, smooth))
        if cap:
            fs.append(self.face(lo[::-1], mi, False))
            fs.append(self.face(hi, mi, False))
        return fs

    # ---- output
    def build(self, col, name=None, loc=(0, 0, 0), rot=(0, 0, 0), bevel=0.0, bevel_seg=2, bevel_angle=35, shade=35,
              parent=None, recalc=False, weld=1e-6):
        bm = self.bm
        if weld:
            bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=weld)
        if recalc:
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        me = bpy.data.meshes.new(name or self.name)
        bm.to_mesh(me)
        bm.free()
        for m in self.mats:
            me.materials.append(m)
        ob = bpy.data.objects.new(name or self.name, me)
        col.objects.link(ob)
        ob.location = loc
        ob.rotation_euler = rot
        if parent is not None:
            ob.parent = parent
        if bevel:
            rb.add_bevel(ob, bevel, bevel_seg, bevel_angle)
            rb.apply_modifiers(ob)
        if shade:
            rb.shade_by_angle(ob, shade)
        return ob


def _mat3(rot):
    if rot is None:
        return Matrix.Identity(3)
    if isinstance(rot, Matrix):
        return rot.to_3x3()
    return Euler(rot, "XYZ").to_matrix()


def rotz(a):
    return Matrix.Rotation(a, 4, "Z")


def rotx(a):
    return Matrix.Rotation(a, 4, "X")


def roty(a):
    return Matrix.Rotation(a, 4, "Y")


def look_matrix(origin, z_axis, x_hint=(1, 0, 0)):
    """4x4 matrix with local +Z along z_axis (any vector), at origin."""
    z = V(z_axis).normalized()
    x = (V(x_hint) - z * V(x_hint).dot(z))
    if x.length < 1e-6:
        x = z.cross(V((0, 1, 0)))
    x.normalize()
    y = z.cross(x)
    m = Matrix((x, y, z)).transposed().to_4x4()
    m.translation = V(origin)
    return m


def make_empty(name, col, loc, rot=(0, 0, 0)):
    return rb.empty(name, col, loc, rot, 1.0, "PLAIN_AXES", 0.08)


def ring_grid_normals(rings, flip=True):
    """Per-vertex normals of a grid of rings (list of lists of V, closed in the second index).
    For flip=True (loft(..., flip=True) orientation) the outward normal is d_i x d_k."""
    n_r = len(rings)
    n_k = len(rings[0])
    out = []
    for i in range(n_r):
        row = []
        for k in range(n_k):
            di = rings[min(i + 1, n_r - 1)][k] - rings[max(i - 1, 0)][k]
            dk = rings[i][(k + 1) % n_k] - rings[i][(k - 1) % n_k]
            n = di.cross(dk) if flip else dk.cross(di)
            if n.length < 1e-12:
                n = V((0, 0, 1))
            row.append(n.normalized())
        out.append(row)
    return out


def thick_shell(mb, rings, thick, mi=0, smooth=True):
    """Ring grid (outer surface; outward normal convention of loft(flip=True)) -> thin double-walled shell.
    The last ring is joined to its offset copy by a rim; a first ring whose points coincide is merged into a pole."""
    nrm = ring_grid_normals(rings, True)
    inner = []
    for i, ring in enumerate(rings):
        inner.append([p - nrm[i][k] * thick for k, p in enumerate(ring)])
    fs = mb._loft_rings_merge(rings, True, mi, smooth, flip=True)
    fs += mb._loft_rings_merge(inner, True, mi, smooth, flip=False)
    fs += mb._loft_rings_merge([rings[-1], inner[-1]], True, mi, smooth, flip=True)
    return fs
