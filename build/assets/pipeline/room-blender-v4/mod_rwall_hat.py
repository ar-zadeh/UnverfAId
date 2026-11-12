"""mod_rwall_hat.py - black felt fedora with a pinched, creased crown, a snap brim and a grosgrain band."""
import bpy, math
from mathutils import Vector as V
import rb_common as rb
import rb_materials as RM
from mod_rwall_geo import MB, TAU, thick_shell


def build_hat(col, loc, yaw, tilt=(0.0, 0.0), name="rwall/fedora"):
    """Local frame: +Z up, +Y = front of the hat, origin = centre of the crown base (brim plane)."""
    felt = RM.get("felt_hat_black")
    leather = RM.get("leather_black_worn")
    mb = MB(name, [felt])
    NA = 80
    ch = 0.118                          # crown height
    ax0, ay0 = 0.0925, 0.108            # crown base half axes (x across, y front-back)
    ax1, ay1 = 0.079, 0.094             # crown top half axes
    brim_w = 0.064

    def sstep(a_, b_, x):
        t = min(max((x - a_) / (b_ - a_), 0.0), 1.0)
        return t * t * (3 - 2 * t)

    def crown_xy(th, t):
        ax = ax0 + (ax1 - ax0) * t
        ay = ay0 + (ay1 - ay0) * t
        x, y = ax * math.cos(th), ay * math.sin(th)
        if y > 0:
            f = (y / ay) ** 2
            x *= 1.0 - 0.17 * f * sstep(0.25, 1.0, t)
        else:
            x *= 1.0 + 0.03 * sstep(0.25, 1.0, t)
        return x, y

    def top_z(xx, yy):
        dome = 0.012 * max(0.0, 1.0 - (xx / ax1) ** 2 - (yy / ay1) ** 2)
        crease = 0.030 * math.exp(-(xx / 0.028) ** 2) * (1.0 + 0.25 * (yy / ay1) - 0.12 * (yy / ay1) ** 2)
        return ch + dome - crease

    rings = []
    n_top = 9
    zc = top_z(0.0, 0.0)
    rings.append([V((0, 0, zc)) for _ in range(NA)])
    for i in range(1, n_top + 1):
        s_ = i / n_top
        ring = []
        for k in range(NA):
            th = TAU * k / NA
            x, y = crown_xy(th, 1.0)
            xx, yy = x * s_ * 0.985, y * s_ * 0.985
            ring.append(V((xx, yy, top_z(xx, yy) - 0.0045 * s_ ** 7)))
        rings.append(ring)
    # rounded rim of the crown top, then the wall down to the base
    rim_drop = [(0.992, 0.0035), (1.0, 0.0085), (1.0, 0.0165)]
    for (r_, dz) in rim_drop:
        ring = []
        for k in range(NA):
            th = TAU * k / NA
            x, y = crown_xy(th, 1.0)
            ring.append(V((x * r_, y * r_, top_z(x * 0.985, y * 0.985) - 0.0045 - dz)))
        rings.append(ring)
    nw = 14
    for j in range(1, nw + 1):
        t = 1.0 - j / nw
        ring = []
        for k in range(NA):
            th = TAU * k / NA
            x, y = crown_xy(th, t)
            zr = top_z(x * 0.985, y * 0.985) - 0.0045 - 0.0165
            ring.append(V((x, y, zr * t)))
        rings.append(ring)

    def brim_z(th, u):
        sf = math.sin(th)
        curl = (-0.018 * max(sf, 0) ** 1.3 + 0.024 * max(-sf, 0) ** 1.2 + 0.009 * abs(math.cos(th)) ** 1.5)
        return curl * (u ** 1.7) + 0.0015 * (1 - u)

    nb = 9
    for j in range(1, nb + 1):
        u = j / nb
        ring = []
        for k in range(NA):
            th = TAU * k / NA
            x, y = crown_xy(th, 0.0)
            bw = brim_w * (1.06 if math.sin(th) > 0 else 0.96) * (1 + 0.05 * math.cos(2 * th))
            nx, ny = x / ax0, y / ay0
            ln = math.hypot(nx, ny)
            nx, ny = nx / ln, ny / ln
            ring.append(V((x + nx * bw * u, y + ny * bw * u, brim_z(th, u))))
        rings.append(ring)
    last = rings[-1]
    rings.append([V((p.x * 0.9985, p.y * 0.9985, p.z - 0.0022)) for p in last])
    thick_shell(mb, rings, 0.0030, 0, True)
    ob = mb.build(col, name, loc=(0, 0, 0), bevel=0.0, shade=0, weld=1e-6)
    rb.add_subsurf(ob, 1, 1)
    rb.apply_modifiers(ob)
    for p in ob.data.polygons:
        p.use_smooth = True
    # ---- hat band (grosgrain ribbon) and bow
    band = MB(name + "_band", [leather])
    zb0, zb1 = 0.008, 0.040
    brings = []
    for z_ in (zb0, zb0 + 0.003, zb1 - 0.003, zb1):
        ring = []
        for k in range(NA):
            th = TAU * k / NA
            t = z_ / ch
            x, y = crown_xy(th, t)
            ln = math.hypot(x, y)
            grow = 0.0024 if z_ in (zb0 + 0.003, zb1 - 0.003) else 0.0009
            ring.append(V((x + x / ln * grow, y + y / ln * grow, z_)))
        brings.append(ring)
    band.loft(brings, True, 0, True, flip=True)
    for sgn in (-1, 1):
        band.tube([V((0.088, -0.02, 0.024)), V((0.093, -0.02 + sgn * 0.016, 0.024 + 0.006)), V((0.090, -0.02 + sgn * 0.030, 0.024 - 0.004))],
                  0.0042, 8, 0, True, "round", "round")
    band.sphere(V((0.0925, -0.02, 0.024)), 0.0072, 10, 6, 0, True)
    bo = band.build(col, name + "_band", bevel=0.0, shade=60)
    grp = rb.empty(name + "_group", col, loc, (tilt[0], tilt[1], yaw), 1.0, "PLAIN_AXES", 0.06)
    ob.parent = grp
    bo.parent = grp
    return grp, [ob, bo]
