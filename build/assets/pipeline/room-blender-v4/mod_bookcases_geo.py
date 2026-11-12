"""mod_bookcases_geo.py - low level mesh toolkit for the bookcases module.

Everything is built as plain python lists (verts / faces / per-face material slot / smooth flag) and turned into ONE bpy mesh
at the end.  All primitives return outward facing closed shells (orientation is fixed automatically through the signed volume),
so no operator, no edit mode and no context is needed.  Works headless.
"""
import bpy, bmesh, math
from mathutils import Vector, Matrix

V = Vector


def _volume(vs, fs):
    vol = 0.0
    for f in fs:
        p0 = vs[f[0]]
        for i in range(1, len(f) - 1):
            a = vs[f[i]]
            b = vs[f[i + 1]]
            vol += (p0[0] * (a[1] * b[2] - a[2] * b[1]) - p0[1] * (a[0] * b[2] - a[2] * b[0]) + p0[2] * (a[0] * b[1] - a[1] * b[0]))
    return vol / 6.0


def miter(a, b):
    """vector m with m.a == m.b == 1 for unit vectors a, b (corner offset of a mitred moulding)"""
    a = V(a)
    b = V(b)
    den = 1.0 + a.dot(b)
    if den < 1e-4:
        return a.copy()
    return (a + b) / den


class MB:
    """mesh builder: vertices, faces, per face material slot and smooth flag"""

    def __init__(self):
        self.v = []
        self.f = []
        self.m = []
        self.sm = []
        self.uv = []          # per face: list of corner (u, v) or None

    # ------------------------------------------------------------------ raw
    def add(self, verts, faces, mat=0, smooth=False, xf=None, fix=True, uvs=None):
        base = len(self.v)
        if xf is not None:
            vs = [tuple(xf @ V(p)) for p in verts]
        else:
            vs = [tuple(p) for p in verts]
        fs = [tuple(f) for f in faces]
        flipped = False
        if fix and fs and _volume(vs, fs) < 0:
            fs = [f[::-1] for f in fs]
            flipped = True
        self.v.extend(vs)
        for k, f in enumerate(fs):
            self.f.append(tuple(i + base for i in f))
            self.m.append(mat)
            self.sm.append(smooth)
            if uvs is not None:
                u = uvs[k]
                self.uv.append(list(u[::-1]) if flipped else list(u))
            else:
                self.uv.append(None)
        return base

    def extend(self, other, xf=None):
        """append another builder (optionally transformed)"""
        base = len(self.v)
        for p in other.v:
            self.v.append(tuple(xf @ V(p)) if xf is not None else p)
        flip = xf is not None and xf.determinant() < 0
        for f, m, s, uv in zip(other.f, other.m, other.sm, other.uv):
            ff = tuple(i + base for i in f)
            self.f.append(ff[::-1] if flip else ff)
            self.m.append(m)
            self.sm.append(s)
            self.uv.append((list(uv[::-1]) if flip else list(uv)) if uv is not None else None)

    # ------------------------------------------------------------------ primitives
    def box(self, c, s, mat=0, smooth=False, xf=None):
        cx, cy, cz = c
        sx, sy, sz = s[0] / 2, s[1] / 2, s[2] / 2
        vs = [(cx - sx, cy - sy, cz - sz), (cx + sx, cy - sy, cz - sz), (cx + sx, cy + sy, cz - sz), (cx - sx, cy + sy, cz - sz),
              (cx - sx, cy - sy, cz + sz), (cx + sx, cy - sy, cz + sz), (cx + sx, cy + sy, cz + sz), (cx - sx, cy + sy, cz + sz)]
        fs = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        return self.add(vs, fs, mat, smooth, xf)

    def box_min(self, p0, p1, mat=0, smooth=False, xf=None):
        return self.box(((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, (p0[2] + p1[2]) / 2),
                        (abs(p1[0] - p0[0]), abs(p1[1] - p0[1]), abs(p1[2] - p0[2])), mat, smooth, xf)

    def frustum(self, c, s_bot, s_top, mat=0, xf=None):
        """box whose top rectangle (sx, sy) differs from the bottom one; c = bottom centre, height = s_*[2] of top"""
        cx, cy, cz = c
        bx, by = s_bot[0] / 2, s_bot[1] / 2
        tx, ty = s_top[0] / 2, s_top[1] / 2
        h = s_top[2]
        vs = [(cx - bx, cy - by, cz), (cx + bx, cy - by, cz), (cx + bx, cy + by, cz), (cx - bx, cy + by, cz),
              (cx - tx, cy - ty, cz + h), (cx + tx, cy - ty, cz + h), (cx + tx, cy + ty, cz + h), (cx - tx, cy + ty, cz + h)]
        fs = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        return self.add(vs, fs, mat, False, xf)

    def prism(self, poly, h0, h1, mat=0, smooth=False, origin=(0, 0, 0), ex=(1, 0, 0), ey=(0, 1, 0), ez=(0, 0, 1)):
        """extrude the 2D polygon `poly` (coords along ex, ey from `origin`) along ez from h0 to h1"""
        o, ex, ey, ez = V(origin), V(ex), V(ey), V(ez)
        n = len(poly)
        vs = [tuple(o + ex * a + ey * b + ez * h0) for (a, b) in poly] + [tuple(o + ex * a + ey * b + ez * h1) for (a, b) in poly]
        fs = [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))]
        for i in range(n):
            j = (i + 1) % n
            fs.append((i, j, n + j, n + i))
        return self.add(vs, fs, mat, smooth)

    def prism_xz(self, poly, y0, y1, mat=0, smooth=False):
        """polygon given as (x, z) points, extruded along y from y0 to y1"""
        return self.prism(poly, y0, y1, mat, smooth, ex=(1, 0, 0), ey=(0, 0, 1), ez=(0, 1, 0))

    def sweep(self, frames, profile, closed=False, mat=0, smooth=False, caps=True):
        """frames = [(P, n, d)], profile = [(v, u)] closed polygon: ring point = P + n*u + d*v"""
        rings = [[P + n * u + d * v for (v, u) in profile] for (P, n, d) in frames]
        N = len(profile)
        M = len(rings)
        vs = [tuple(p) for ring in rings for p in ring]
        fs = []
        last = M if closed else M - 1
        for i in range(last):
            i2 = (i + 1) % M
            for j in range(N):
                j2 = (j + 1) % N
                fs.append((i * N + j, i * N + j2, i2 * N + j2, i2 * N + j))
        if not closed and caps:
            fs.append(tuple(range(N)))
            fs.append(tuple(range((M - 1) * N + N - 1, (M - 1) * N - 1, -1)))
        return self.add(vs, fs, mat, smooth)

    def lathe(self, profile, segs=32, mat=0, smooth=True, xf=None):
        """solid of revolution around local Z.  profile = closed polygon [(r, z)] (r = 0 allowed on the axis)."""
        n = len(profile)
        vs = []
        idx = []
        for (r, z) in profile:
            if r < 1e-9:
                idx.append(len(vs))
                vs.append((0.0, 0.0, z))
            else:
                base = len(vs)
                for i in range(segs):
                    a = math.tau * i / segs
                    vs.append((r * math.cos(a), r * math.sin(a), z))
                idx.append(base)
        fs = []
        for k in range(n):
            a = k
            b = (k + 1) % n
            ra, rb_ = profile[a][0], profile[b][0]
            for i in range(segs):
                i2 = (i + 1) % segs
                if ra < 1e-9 and rb_ < 1e-9:
                    continue
                if ra < 1e-9:
                    fs.append((idx[a], idx[b] + i2, idx[b] + i))
                elif rb_ < 1e-9:
                    fs.append((idx[a] + i, idx[a] + i2, idx[b]))
                else:
                    fs.append((idx[a] + i, idx[a] + i2, idx[b] + i2, idx[b] + i))
        return self.add(vs, fs, mat, smooth, xf)

    def torus(self, R, r, segs=48, minor=8, mat=0, smooth=True, xf=None, squash=1.0):
        prof = [(R + r * math.cos(2 * math.pi * k / minor), r * squash * math.sin(2 * math.pi * k / minor)) for k in range(minor)]
        return self.lathe(prof, segs, mat, smooth, xf)

    def band_ring(self, R, width, thick, segs=64, mat=0, xf=None, smooth=False):
        """flat metal band (annulus cross section width x thick) of mean radius R, axis = local Z"""
        hw, ht = width / 2, thick / 2
        prof = [(R - ht, -hw), (R + ht, -hw), (R + ht, hw), (R - ht, hw)]
        return self.lathe(prof, segs, mat, smooth, xf)

    def sphere(self, c, r, segs=24, rings=12, mat=0, smooth=True, scale=(1, 1, 1), xf=None):
        prof = [(r * math.sin(math.pi * k / rings), -r * math.cos(math.pi * k / rings)) for k in range(rings + 1)]
        prof[0] = (0.0, prof[0][1])
        prof[-1] = (0.0, prof[-1][1])
        M = Matrix.Translation(V(c)) @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
        if xf is not None:
            M = xf @ M
        return self.lathe(prof, segs, mat, smooth, M)

    def tube(self, pts, radii, segs=8, mat=0, smooth=True, caps=True, xf=None, closed=False):
        """round tube along polyline pts (parallel transport frames); radii float or list"""
        pts = [V(p) for p in pts]
        M = len(pts)
        if not hasattr(radii, "__len__"):
            radii = [radii] * M
        tans = []
        for i in range(M):
            if closed:
                t = pts[(i + 1) % M] - pts[(i - 1) % M]
            else:
                t = (pts[min(i + 1, M - 1)] - pts[max(i - 1, 0)])
            if t.length < 1e-9:
                t = V((0, 0, 1))
            tans.append(t.normalized())
        t0 = tans[0]
        ref = V((0, 0, 1)) if abs(t0.z) < 0.9 else V((1, 0, 0))
        nrm = (ref - t0 * ref.dot(t0)).normalized()
        vs = []
        for i in range(M):
            t = tans[i]
            nrm = (nrm - t * nrm.dot(t))
            if nrm.length < 1e-9:
                nrm = t.orthogonal()
            nrm.normalize()
            bn = t.cross(nrm)
            for k in range(segs):
                a = math.tau * k / segs
                vs.append(tuple(pts[i] + (nrm * math.cos(a) + bn * math.sin(a)) * radii[i]))
        fs = []
        last = M if closed else M - 1
        for i in range(last):
            i2 = (i + 1) % M
            for k in range(segs):
                k2 = (k + 1) % segs
                fs.append((i * segs + k, i * segs + k2, i2 * segs + k2, i2 * segs + k))
        if caps and not closed:
            fs.append(tuple(range(segs)))
            fs.append(tuple(range((M - 1) * segs + segs - 1, (M - 1) * segs - 1, -1)))
        return self.add(vs, fs, mat, smooth, xf)

    # ------------------------------------------------------------------ output
    def stats(self):
        return len(self.v), len(self.f)

    def to_mesh(self, name):
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.v, [], self.f)
        me.update()
        if me.polygons:
            me.polygons.foreach_set("material_index", self.m)
            me.polygons.foreach_set("use_smooth", self.sm)
            me.update()
        if any(u is not None for u in self.uv):
            layer = me.uv_layers.new(name="UVMap")
            flat = []
            for f, u in zip(self.f, self.uv):
                if u is None:
                    flat.extend([0.0, 0.0] * len(f))
                else:
                    for (a, b) in u:
                        flat.extend([a, b])
            layer.data.foreach_set("uv", flat)
        return me

    def to_object(self, name, col, mats=(), loc=(0, 0, 0), rot=(0, 0, 0), scale=1.0):
        me = self.to_mesh(name)
        ob = bpy.data.objects.new(name, me)
        col.objects.link(ob)
        for m in mats:
            me.materials.append(m)
        ob.location = loc
        ob.rotation_euler = rot
        ob.scale = (scale, scale, scale) if not hasattr(scale, "__len__") else scale
        return ob


# ---------------------------------------------------------------------------------------------- path helpers
def seg_frames(pts, seg_n, seg_d, closed=False):
    """frames for sweep(): pts = vertices, seg_n / seg_d = unit vectors for every segment (profile 'u' / 'v' directions)"""
    pts = [V(p) for p in pts]
    M = len(pts)
    frames = []
    for i in range(M):
        if closed:
            a, b = (i - 1) % M, i
        elif i == 0:
            a = b = 0
        elif i == M - 1:
            a = b = M - 2
        else:
            a, b = i - 1, i
        frames.append((pts[i], miter(seg_n[a], seg_n[b]), miter(seg_d[a], seg_d[b])))
    return frames


def arc_points(cx, cz, R, x_from, x_to, n):
    """points on the upper circular arc  z = cz + sqrt(R^2 - (x-cx)^2)  for x in [x_from, x_to]  (n+1 points)"""
    out = []
    for i in range(n + 1):
        x = x_from + (x_to - x_from) * i / n
        out.append((x, cz + math.sqrt(max(R * R - (x - cx) ** 2, 0.0))))
    return out


def rect_loop(x0, x1, z0, z1):
    """closed loop corners (x, z) CCW in the XZ plane (x right, z up)"""
    return [(x0, z0), (x1, z0), (x1, z1), (x0, z1)]


def loop_frames_xz(corners, y, out_sign=+1.0, d=(0, 1, 0)):
    """frames for a closed rectangular loop in the XZ plane at depth y.  u (=n) points OUTWARDS (out_sign=+1) or inwards."""
    pts = [V((x, y, z)) for (x, z) in corners]
    M = len(pts)
    seg_n, seg_d = [], []
    cx = sum(p.x for p in pts) / M
    cz = sum(p.z for p in pts) / M
    for i in range(M):
        a, b = pts[i], pts[(i + 1) % M]
        t = (b - a).normalized()
        n = V((t.z, 0, -t.x))            # candidate normal
        mid = (a + b) / 2
        if (mid - V((cx, y, cz))).dot(n) < 0:
            n = -n
        seg_n.append(n * out_sign)
        seg_d.append(V(d))
    return seg_frames(pts, seg_n, seg_d, closed=True)


def path_frames_xz(pts_xz, y, normal_up=True, d=(0, 1, 0)):
    """open path in the XZ plane (list of (x, z), left to right); u = normal pointing up/outwards, v = d"""
    pts = [V((x, y, z)) for (x, z) in pts_xz]
    seg_n, seg_d = [], []
    for i in range(len(pts) - 1):
        t = (pts[i + 1] - pts[i]).normalized()
        n = V((-t.z, 0, t.x))
        if not normal_up:
            n = -n
        seg_n.append(n)
        seg_d.append(V(d))
    return seg_frames(pts, seg_n, seg_d, closed=False)


# ---------------------------------------------------------------------------------------------- finishing
def finish(ob, bevel=None, bevel_seg=2, shade=35.0, bevel_angle=35.0):
    """optional bevel (applied), then smooth-by-angle shading"""
    import rb_common as rb
    if bevel:
        rb.add_bevel(ob, bevel, bevel_seg, angle_deg=bevel_angle)
        rb.apply_modifiers(ob)
    if shade:
        rb.shade_by_angle(ob, shade)
    return ob
