"""mod_bookcases_ivy.py - trailing English ivy (stems = curve tubes, leaves = cupped five-lobed cards, all merged per vine)."""
import math
from mathutils import Vector, Matrix
import mod_bookcases_geo as G
from mod_bookcases_geo import MB, V

# width profile of an ivy leaf (s along the midrib 0..1  ->  half width / blade length)
_PROF = [(0.00, 0.000), (0.03, 0.075), (0.09, 0.230), (0.15, 0.335), (0.205, 0.360), (0.255, 0.130), (0.34, 0.250), (0.44, 0.440),
         (0.545, 0.520), (0.60, 0.470), (0.655, 0.200), (0.74, 0.215), (0.83, 0.170), (0.92, 0.085), (1.00, 0.0)]
_ROWS = [0.0, 0.02, 0.05, 0.09, 0.13, 0.17, 0.205, 0.235, 0.27, 0.32, 0.38, 0.45, 0.52, 0.575, 0.62, 0.66, 0.72, 0.80, 0.90, 0.97, 1.0]


def _w(s, prof):
    for (s0, w0), (s1, w1) in zip(prof, prof[1:]):
        if s0 <= s <= s1:
            t = (s - s0) / (s1 - s0) if s1 > s0 else 0.0
            return w0 + (w1 - w0) * t
    return 0.0


def leaf_mb(rng, L=0.09, cup=0.35, droop=0.18, mat=0):
    """one leaf in its own frame: base at the origin, blade along +y, upper surface towards +z"""
    prof = [(s, w * rng.uniform(0.88, 1.12)) for (s, w) in _PROF]
    prof[0] = (0.0, 0.0)
    prof[-1] = (1.0, 0.0)
    cols = [-1.0, -0.5, 0.0, 0.5, 1.0]
    vs, uvs = [], []
    idx = []
    for ri, s in enumerate(_ROWS):
        w = max(_w(s, prof), 0.0) * L
        row = []
        for t in cols:
            x = t * w
            y = s * L
            z = -cup * (x * x) / max(L, 1e-6) - droop * L * s * s + 0.012 * L * (1.0 - abs(t)) * math.sin(math.pi * min(s * 1.2, 1.0))
            row.append(len(vs))
            vs.append((x, y, z))
            uvs.append((0.5 + 0.5 * t * (w / (0.52 * L)), s))
        idx.append(row)
    faces, fuv = [], []
    for ri in range(len(_ROWS) - 1):
        for ci in range(len(cols) - 1):
            a, b, c, d = idx[ri][ci], idx[ri][ci + 1], idx[ri + 1][ci + 1], idx[ri + 1][ci]
            if len({a, b, c, d}) < 3:
                continue
            faces.append((a, b, c, d))
            fuv.append([uvs[a], uvs[b], uvs[c], uvs[d]])
    mb = MB()
    mb.add(vs, faces, mat, True, None, False, fuv)       # open sheet: winding fixed by construction (+z side first)
    return mb


def _catmull(pts, per=6):
    out = []
    n = len(pts)
    P = [pts[0] * 2 - pts[1]] + list(pts) + [pts[-1] * 2 - pts[-2]]
    for i in range(1, n):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for k in range(per):
            t = k / per
            t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    out.append(pts[-1])
    return out


def _frame(blade, normal):
    """matrix with columns X, Y(blade), Z(normal)"""
    Y = V(blade).normalized()
    Z = V(normal)
    Z = (Z - Y * Z.dot(Y))
    if Z.length < 1e-6:
        Z = Y.orthogonal()
    Z.normalize()
    X = Y.cross(Z).normalized()
    m = Matrix(((X.x, Y.x, Z.x), (X.y, Y.y, Z.y), (X.z, Y.z, Z.z))).to_4x4()
    return m


class Vine:
    """collects stems (MB mat 0) and leaves (MB mat 0) of one plant"""

    def __init__(self, rng, front=V((0, 1, 0))):
        self.rng = rng
        self.stems = MB()
        self.leaves = MB()
        self.front = front
        self.pool = [leaf_mb(rng, 1.0, rng.uniform(0.25, 0.5), rng.uniform(0.08, 0.28)) for _ in range(7)]
        self.nleaf = 0

    def leaf(self, base, blade, normal, size):
        rng = self.rng
        m = self.pool[rng.randrange(len(self.pool))]
        xf = Matrix.Translation(V(base)) @ _frame(blade, normal) @ Matrix.Diagonal((size * rng.uniform(0.92, 1.08), size, size, 1.0)) @ Matrix.Rotation(rng.uniform(-0.18, 0.18), 4, "Z")
        self.leaves.extend(m, xf)
        self.nleaf += 1

    def stem(self, pts, r0, r1, segs=6):
        n = len(pts)
        radii = [r0 + (r1 - r0) * i / max(n - 1, 1) for i in range(n)]
        self.stems.tube(pts, radii, segs, 0, True, True)

    def grow(self, anchors, leaf_size=(0.10, 0.055), step=0.030, leaf_gap=0.050, sway=0.012, branch_p=0.16, depth=0,
             y_min=None, stem_r=(0.0030, 0.0013), lean=0.6):
        """a vine through the anchor points (list of V); leaves on alternating sides; side branches recursively"""
        rng = self.rng
        pts = _catmull([V(a) for a in anchors], 8)
        # resample + jitter
        path = []
        acc = 0.0
        last = pts[0]
        path.append(last)
        for p in pts[1:]:
            d = (p - last).length
            acc += d
            if acc >= step:
                q = p + V((rng.gauss(0, sway), rng.gauss(0, sway * 0.5), rng.gauss(0, sway * 0.7)))
                if y_min is not None:
                    q.y = max(q.y, y_min)
                path.append(q)
                acc = 0.0
            last = p
        if len(path) < 3:
            return
        self.stem(path, stem_r[0], stem_r[1])
        total = sum((path[i + 1] - path[i]).length for i in range(len(path) - 1))
        run = 0.0
        side = 1.0
        nexti = 0.012
        for i in range(len(path) - 1):
            a, b = path[i], path[i + 1]
            seg = b - a
            L = seg.length
            if L < 1e-6:
                continue
            tdir = seg / L
            while nexti <= run + L:
                u = (nexti - run) / L
                p = a + seg * u
                frac = (run + L * u) / total
                size = leaf_size[0] + (leaf_size[1] - leaf_size[0]) * frac
                size *= rng.uniform(0.82, 1.15)
                # petiole sticks out sideways + towards the room, leaf blade hangs down
                side_vec = tdir.cross(self.front)
                if side_vec.length < 1e-3:
                    side_vec = V((1, 0, 0))
                side_vec.normalize()
                pdir = (side_vec * side + self.front * 0.7 + V((rng.uniform(-0.2, 0.2), 0, rng.uniform(-0.3, 0.2)))).normalized()
                plen = rng.uniform(0.016, 0.034) * (size / 0.09)
                base = p + pdir * plen
                self.stems.tube([p, p + pdir * plen * 0.5, base], [0.0016, 0.0013, 0.0011], 5, 0, True, True)
                # blade direction: mostly down, rotated sideways by a random angle; normal faces the room
                ang = rng.uniform(-1.0, 1.0) * 1.15
                blade = V((math.sin(ang) * 0.9, 0.0, -math.cos(ang))) * 1.0 + V((0, rng.uniform(-0.1, 0.2), 0))
                if rng.random() < 0.25:
                    blade = V((side * rng.uniform(0.6, 1.0), 0.0, rng.uniform(-0.5, 0.4)))
                normal = (self.front * 1.0 + V((rng.uniform(-0.35, 0.35), 0, rng.uniform(0.0, 0.45)))).normalized()
                self.leaf(base, blade, normal, size)
                side = -side
                nexti += leaf_gap * rng.uniform(0.75, 1.25)
                # side branch
                if depth < 2 and rng.random() < branch_p and frac < 0.9:
                    bl = rng.uniform(0.10, 0.28) * (1.0 - 0.35 * depth)
                    bdir = (V((side * rng.uniform(0.3, 0.8), rng.uniform(0.0, 0.3), -rng.uniform(0.2, 0.9)))).normalized()
                    n = max(3, int(bl / 0.05))
                    anc = [p]
                    cur = V(p)
                    for k in range(n):
                        bdir = (bdir + V((rng.gauss(0, 0.2), rng.gauss(0, 0.1), -0.16))).normalized()
                        cur = cur + bdir * (bl / n)
                        if y_min is not None:
                            cur.y = max(cur.y, y_min)
                        anc.append(V(cur))
                    self.grow(anc, (leaf_size[0] * 0.75, leaf_size[1] * 0.8), step=0.028, leaf_gap=leaf_gap * 0.9, sway=sway * 0.7,
                              branch_p=branch_p * 0.5, depth=depth + 1, y_min=y_min, stem_r=(stem_r[0] * 0.55, stem_r[1] * 0.6))
            run += L
        # tip leaf
        tip = path[-1]
        self.leaf(tip, V((0, 0, -1)) + V((rng.uniform(-0.3, 0.3), 0, 0)), self.front, leaf_size[1] * 0.9)
