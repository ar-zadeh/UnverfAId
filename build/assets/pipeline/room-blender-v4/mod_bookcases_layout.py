"""mod_bookcases_layout.py - shelf layout engine: lines books up on a shelf, leans them, stacks them flat, reserves room for objects."""
import math
import bpy
from mathutils import Vector, Matrix, Euler
import mod_bookcases_books as B

V = Vector


class Ctx:
    """everything the layout needs to know about one case"""

    def __init__(self, col, lib, p, origin, rng, tag, covers, cover_w, labels):
        self.col, self.lib, self.p, self.o, self.rng, self.tag = col, lib, p, V(origin), rng, tag
        self.covers = covers
        self.cover_w = cover_w
        self.labels = labels
        self.n = 0
        self.y_spine = p.YS - 0.030         # spines sit a little behind the shelf edge
        self.objs = []

    # ------------------------------------------------------------------ helpers
    def surf(self, zt, x, counter=False):
        return zt if counter else zt - self.p.shelf_sag(x)

    def world(self, sx, y, z):
        """s = position along the shelf as seen from the room (photo-left is negative); the case x axis is mirrored: x = -s"""
        return (self.o.x - sx, self.o.y + y, self.o.z + z)

    def cover(self):
        r = self.rng.random() * sum(self.cover_w)
        acc = 0.0
        for m, w in zip(self.covers, self.cover_w):
            acc += w
            if r <= acc:
                return m
        return self.covers[0]

    def label(self):
        return self.rng.choice(self.labels)

    def arch_limit(self, x0, x1, zt, margin=0.014):
        return min(self.p.arch_z(x0), self.p.arch_z(x1)) - zt - margin

    # ------------------------------------------------------------------ one book
    def book(self, var, x, zt, counter=False, tilt=0.0, y=None, yaw=0.0, cover=None, sc=None, dy=0.0, name=None):
        """standing book.  tilt == 0: x = left edge.  tilt > 0 (top leans to +x): x = bottom-right pivot;  tilt < 0: x = bottom-left pivot.
        returns (x_left, x_right, object)"""
        rng = self.rng
        sx, sy, sz = sc or (rng.uniform(0.96, 1.07), rng.uniform(0.96, 1.0), rng.uniform(0.975, 1.03))
        t, h = var["t"] * sx, var["h"] * sz
        yy = (self.y_spine + rng.uniform(-0.004, 0.012) if y is None else y) + dy
        if abs(tilt) < 1e-6:
            xc = x + t / 2
            z = self.surf(zt, xc, counter)
            ry = rng.uniform(-0.004, 0.004)
            x_left, x_right = x, x + t
        else:
            c, s = math.cos(tilt), abs(math.sin(tilt))
            if tilt > 0:
                xc = x - (t / 2) * c
                x_left, x_right = x - t * c, x
            else:
                xc = x + (t / 2) * c
                x_left, x_right = x, x + t * c
            z = self.surf(zt, xc, counter) + (t / 2) * s
            ry = tilt
        ob = self.lib.instance(self.col, name or f"bookcases/{self.tag}_book{self.n:03d}", var, self.world(xc, yy, z),
                               Euler((0.0, -ry, yaw), "XYZ"), (sx, sy, sz), cover or self.cover(), self.label())
        self.n += 1
        self.objs.append(ob)
        return x_left, x_right, ob

    # ------------------------------------------------------------------ rows
    def row(self, zt, x, count, hr, tr=(0.0, 1.0), arch=False, counter=False, x_max=None, back=False, cover=None, heights=None):
        """pack up to `count` standing books starting at x (left edge).  returns the x after the last book."""
        rng = self.rng
        placed = 0
        guard = 0
        while placed < count and guard < count * 6 + 30:
            guard += 1
            i = placed
            hlo, hhi = (hr[0], hr[1]) if heights is None else (heights[i % len(heights)] - 0.006, heights[i % len(heights)] + 0.006)
            var = self.lib.pick(rng, hlo, hhi, tr[0], tr[1])
            if arch:
                lim = self.arch_limit(x, x + var["t"] * 1.06, zt)
                if var["h"] * 1.03 > lim:
                    cand = [v for v in self.lib.variants if v["h"] * 1.03 <= lim and tr[0] <= v["t"] <= tr[1]]
                    if not cand:
                        x += 0.012
                        if x > self.p.XI - 0.03:
                            break
                        continue
                    var = rng.choice(cand[-6:] if len(cand) > 6 else cand)
            tilt = 0.0
            ry_extra = 0.0
            if rng.random() < 0.07:
                ry_extra = rng.uniform(0.03, 0.075) * rng.choice((-1, 1))
            if ry_extra:
                x += abs(math.sin(ry_extra)) * var["h"] * 0.5 + 0.002
            xl, xr, ob = self.book(var, x, zt, counter, y=(None if not back else self.y_spine - 0.11 + rng.uniform(-0.02, 0.02)), cover=cover)
            if ry_extra:
                ob.rotation_euler = Euler((0.0, -ry_extra, 0.0), "XYZ")
                xr += abs(math.sin(ry_extra)) * var["h"] * 0.5
            x = xr + rng.uniform(0.0005, 0.0025)
            placed += 1
            if x_max is not None and x > x_max:
                break
        return x

    def lean_group(self, zt, x_support, count, angle_deg, hr, tr=(0.03, 0.06), counter=False, contact_h=None, jitter=0.12):
        """`count` books leaning to the right; the right-most touches a vertical support at x_support (contact at height contact_h).
        returns the x of the left-most footprint edge"""
        rng = self.rng
        ang0 = math.radians(angle_deg)
        x_face = x_support
        first = True
        left = x_support
        for i in range(count):
            var = self.lib.pick(rng, hr[0], hr[1], tr[0], tr[1])
            a = ang0 * rng.uniform(1.0 - jitter, 1.0 + jitter)
            sx, sy, sz = rng.uniform(0.98, 1.05), rng.uniform(0.96, 1.0), rng.uniform(0.98, 1.03)
            h = var["h"] * sz
            if first:
                zc = h * math.cos(a) if contact_h is None else min(contact_h, h * math.cos(a))
                xp = x_face - zc * math.tan(a) - 0.0015
            else:
                xp = x_face - 0.0016
            xl, xr, ob = self.book(var, xp, zt, counter, tilt=a, sc=(sx, sy, sz))
            x_face = xl
            left = xl
            first = False
        return left

    def flat_stack(self, zt, xc, n, hr=(0.20, 0.30), counter=False, yaw_jit=0.06, shift=0.012, tr=(0.02, 0.07), y_off=0.0, z0=None):
        """n books lying flat with the spines to the front, centred on xc.  returns top z of the stack (shelf-relative)"""
        rng = self.rng
        z = (self.surf(zt, xc, counter) if z0 is None else z0)
        for i in range(n):
            var = self.lib.pick(rng, hr[0], hr[1], tr[0], tr[1])
            h, t = var["h"], var["t"]
            yaw = rng.uniform(-yaw_jit, yaw_jit)
            xo = xc + rng.uniform(-shift, shift)
            ob = self.lib.instance(self.col, f"bookcases/{self.tag}_flat{self.n:03d}", var,
                                   self.world(xo - h / 2, self.y_spine + y_off + rng.uniform(-0.004, 0.01), z + t / 2),
                                   Euler((0.0, math.pi / 2, yaw), "XYZ"), (1.0, 1.0, 1.0), self.cover(), self.label())
            self.n += 1
            self.objs.append(ob)
            z += t + 0.0004
        return z
