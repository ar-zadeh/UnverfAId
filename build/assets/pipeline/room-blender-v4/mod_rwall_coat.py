"""mod_rwall_coat.py - the long black belted trench coat hanging on the coat stand (analytic drape, no simulation).

Coat local frame: origin = the neck/hanger point at the top of the shoulders, +Z up, +Y = front (wearer faces +Y),
+X = wearer's right.  The coat hangs ~1.14 m below the origin.
"""
import bpy, math, random
import numpy as np
from mathutils import Vector as V, Matrix
import rb_common as rb
import rb_materials as RM
import rb_spec as S
from mod_rwall_geo import MB, TAU, catmull, frames_along, look_matrix

PI = math.pi


def sstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


class Coat:
    """Analytic coat body: elliptical sections + drape folds.  All lengths in metres."""

    def __init__(self, seed=3):
        self.rng = random.Random(seed)
        zs = [-0.010, -0.030, -0.055, -0.080, -0.120, -0.200, -0.350, -0.550, -0.800, -1.000, -1.140]
        A = [0.080, 0.122, 0.182, 0.212, 0.230, 0.243, 0.256, 0.250, 0.282, 0.322, 0.345]
        B = [0.068, 0.076, 0.087, 0.095, 0.106, 0.116, 0.117, 0.117, 0.131, 0.148, 0.163]
        CY = [0.0, 0.0, 0.0, 0.004, 0.010, 0.016, 0.026, 0.038, 0.054, 0.070, 0.080]
        self.z_top, self.z_bot = zs[0], zs[-1]
        zz = np.linspace(self.z_bot, self.z_top, 1200)
        order = np.argsort(zs)
        zs_a = np.array(zs)[order]
        def smooth(vals):
            v = np.interp(zz, zs_a, np.array(vals)[order])
            k = 24
            ker = np.exp(-0.5 * (np.arange(-3 * k, 3 * k + 1) / k) ** 2)
            ker /= ker.sum()
            pad = np.pad(v, (3 * k, 3 * k), mode="edge")
            return np.convolve(pad, ker, mode="valid")
        self._zz = zz
        self._A, self._B, self._CY = smooth(A), smooth(B), smooth(CY)
        # drape fold modes: (m, phase, drift per metre, amplitude)
        r = self.rng
        self.modes = []
        for m in (3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15):
            self.modes.append((m, r.uniform(0, TAU), r.uniform(-1.6, 1.6), (0.0125 / (m ** 0.55)) * r.uniform(0.6, 1.4)))
        self.n_exp = 2.35

    # ---- profile lookups
    def prof(self, z):
        return (float(np.interp(z, self._zz, self._A)), float(np.interp(z, self._zz, self._B)), float(np.interp(z, self._zz, self._CY)))

    def env(self, z):
        return 0.10 + 0.90 * float(sstep(-0.18, -0.72, z)) ** 0.85 + 0.35 * float(sstep(-0.80, -1.14, z))

    def folds(self, th, z):
        """radial displacement (metres) for angle array th at height z"""
        d = np.zeros_like(th)
        for (m, ph, kz, amp) in self.modes:
            d += amp * np.cos(m * th + ph + kz * z + 0.7 * np.sin(2.1 * th + 4.0 * z + ph))
        e = self.env(z)
        back = 0.55 + 0.45 * np.clip(np.sin(th), -1, 1) * 0.0 + 0.0          # (kept simple)
        # back side (th near 270 deg) is against the pole: damp it
        damp = 1.0 - 0.60 * np.exp(-((np.angle(np.exp(1j * (th - 1.5 * PI)))) / 0.9) ** 2)
        # front closure (th ~ 90 deg): calmer, with a narrow centre seam groove
        calm = 1.0 - 0.45 * np.exp(-((np.angle(np.exp(1j * (th - 0.5 * PI)))) / 0.55) ** 2)
        d = d * e * damp * calm
        seam = -0.0035 * np.exp(-((np.angle(np.exp(1j * (th - 0.5 * PI)))) / 0.045) ** 2)
        # soften the deepest valleys a bit (cloth rounds creases)
        d = np.where(d < 0, d * 0.85, d)
        return d + seam

    def ring(self, z, na, extra=0.0, th0=0.0):
        """closed ring of V at height z (na points, angle from +X CCW)."""
        a, b, cy = self.prof(z)
        th = th0 + TAU * np.arange(na) / na
        n = self.n_exp if z < -0.1 else 2.0 + 0.35 * (z + 0.01) / -0.09
        c, s = np.cos(th), np.sin(th)
        x = a * np.sign(c) * np.abs(c) ** (2.0 / n)
        y = b * np.sign(s) * np.abs(s) ** (2.0 / n)
        nx, ny = x / a ** 2, y / b ** 2
        ln = np.sqrt(nx ** 2 + ny ** 2) + 1e-12
        nx, ny = nx / ln, ny / ln
        d = self.folds(th, z) + extra
        X = x + nx * d
        Y = y + ny * d + cy
        return [V((float(X[i]), float(Y[i]), z)) for i in range(na)]

    def point(self, th, z, extra=0.0):
        """one surface point at angle th (radians), height z (+ offset along the section normal)."""
        a, b, cy = self.prof(z)
        c, s = math.cos(th), math.sin(th)
        n = self.n_exp if z < -0.1 else 2.0 + 0.35 * (z + 0.01) / -0.09
        x = a * math.copysign(abs(c) ** (2.0 / n), c)
        y = b * math.copysign(abs(s) ** (2.0 / n), s)
        nx, ny = x / a ** 2, y / b ** 2
        ln = math.hypot(nx, ny) + 1e-12
        d = float(self.folds(np.array([th]), z)[0]) + extra
        return V((x + nx / ln * d, y + ny / ln * d + cy, z))

    def normal(self, th, z):
        e = 1e-3
        p0 = self.point(th, z)
        dt = self.point(th + 0.01, z) - self.point(th - 0.01, z)
        dz = self.point(th, z + e) - self.point(th, z - e)
        n = dt.cross(dz)
        if n.dot(V((math.cos(th), math.sin(th), 0))) < 0:
            n = -n
        return n.normalized()


def _rings_to_shell(mb, rings, thick, mi_out, mi_in, rim_first=True, rim_last=True, flip=True, smooth=True):
    from mod_rwall_geo import ring_grid_normals
    nrm = ring_grid_normals(rings, True)
    inner = [[p - nrm[i][k] * thick for k, p in enumerate(ring)] for i, ring in enumerate(rings)]
    mb._loft_rings_merge(rings, True, mi_out, smooth, flip=True)
    mb._loft_rings_merge(inner, True, mi_in, smooth, flip=False)
    if rim_first:
        mb._loft_rings_merge([inner[0], rings[0]], True, mi_in, smooth, flip=True)
    if rim_last:
        mb._loft_rings_merge([rings[-1], inner[-1]], True, mi_in, smooth, flip=True)


def lining_material():
    full = "XIII/rwall_coat_lining"
    m = bpy.data.materials.get(full)
    if m is not None:
        return m
    m = bpy.data.materials.new(full)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bs = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bs.inputs["Base Color"].default_value = (0.018, 0.020, 0.026, 1)
    bs.inputs["Roughness"].default_value = 0.42
    bs.inputs["Sheen Weight"].default_value = 0.5
    nt.links.new(bs.outputs["BSDF"], out.inputs["Surface"])
    return m


def build_coat(col, origin, yaw, name="rwall/trench_coat"):
    """Build the coat at world `origin` (neck point), rotated by yaw about Z.  Returns (empty, [objects])."""
    wool = RM.get("fabric_coat_wool_black")
    lining = lining_material()
    leather = RM.get("leather_black_worn")
    brass = RM.get("brass_aged")
    iron = RM.get("iron_cast_black")
    C = Coat(3)
    root = rb.empty(name, col, origin, (0, 0, yaw), 1.0, "PLAIN_AXES", 0.1)
    objs = []
    # ---------------------------------------------------------------- body
    body = MB(name + "_body", [wool, lining])
    na = 144
    nz = 96
    rings = []
    for i in range(nz + 1):
        u = i / nz
        z = C.z_top + (C.z_bot - C.z_top) * (u ** 1.18)
        rings.append(C.ring(z, na))
    _rings_to_shell(body, rings, 0.0042, 0, 1)
    objs.append(body.build(col, name + "_body", bevel=0.0, shade=0, weld=1e-7, parent=root))
    # ---------------------------------------------------------------- sleeves
    for side in (1, -1):
        sl = MB(name + ("_sleeve_r" if side > 0 else "_sleeve_l"), [wool, lining])
        pts = [V((side * 0.190, 0.004, -0.050)), V((side * 0.226, 0.006, -0.105)), V((side * 0.285, 0.010, -0.215)), V((side * 0.315, 0.022, -0.370)),
               V((side * 0.322, 0.040, -0.540)), V((side * 0.318, 0.066, -0.690)), V((side * 0.312, 0.085, -0.800))]
        path = catmull(pts, 14)
        fr = frames_along(path, V((0, 1, 0)))
        n = len(path)
        r_ = random.Random(40 + side)
        modes = [(m, r_.uniform(0, TAU), r_.uniform(-3, 3), 0.0065 / m ** 0.5 * r_.uniform(0.6, 1.3)) for m in (2, 3, 4, 5, 6, 7, 9)]
        na_s = 56
        s_rings = []
        for i, (T, N, B) in enumerate(fr):
            t = i / (n - 1)
            rad = 0.074 - 0.030 * t ** 0.8
            ring = []
            for k in range(na_s):
                th = -TAU * k / na_s
                d = 0.0
                for (m, ph, kz, amp) in modes:
                    d += amp * math.cos(m * th + ph + kz * t)
                d *= 0.35 + 0.9 * t
                # elbow / cuff transverse wrinkles
                d += 0.0022 * math.sin(t * 70.0 + 3 * math.cos(th * 2 + 1)) * math.exp(-((t - 0.62) / 0.16) ** 2)
                d += 0.0030 * math.sin(t * 90.0 + th * 3) * math.exp(-((t - 0.97) / 0.07) ** 2)
                rr_ = rad + d
                ring.append(path[i] + (N * math.cos(th) * 0.94 + B * math.sin(th) * 1.06) * rr_)
            s_rings.append(ring)
        # tube rings: N,B frame from frames_along -> orientation: check outward by loft convention (flip handled in _rings_to_shell)
        _rings_to_shell(sl, s_rings, 0.0040, 0, 1)
        objs.append(sl.build(col, name + ("_sleeve_r" if side > 0 else "_sleeve_l"), bevel=0.0, shade=0, weld=1e-7, parent=root))
    return root, objs, C
