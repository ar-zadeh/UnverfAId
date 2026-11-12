"""mod_rwall_furn.py - plain wooden slat-back chair and the strapped bench/stool of the R wall.

Chair local frame: origin = base centre on the floor, +Y = front of the chair (the sitter faces +Y), +X = right, +Z up.
Stool local frame: origin = base centre, long axis = local Y, short axis = local X.
"""
import bpy, math, random
from mathutils import Vector as V, Matrix
import rb_common as rb
import rb_materials as RM
import rb_spec as S
from mod_rwall_geo import MB, TAU, rotz, rotx, roty, catmull
from mod_rwall_cab import WoodSet, box_y

PI = math.pi


def _leg(mb, x, y, z0, z1, w, taper=0.78, rake=(0.0, 0.0), mi=0):
    """Square leg from z0 (floor) to z1 with the foot narrower than the top; rake = (dx, dy) horizontal drift floor->top."""
    h = z1 - z0
    n = 8
    rings = []
    for i in range(n + 1):
        t = i / n
        s = w * (taper + (1 - taper) * t)
        cx, cy = x - rake[0] * (1 - t), y - rake[1] * (1 - t)
        z = z0 + h * t
        rings.append([V((cx - s / 2, cy - s / 2, z)), V((cx + s / 2, cy - s / 2, z)), V((cx + s / 2, cy + s / 2, z)), V((cx - s / 2, cy + s / 2, z))])
    mb.loft(rings, True, mi, False, cap0=True, cap1=True)


def build_chair(col):
    C = S.WOOD_CHAIR
    mat_v = RM.get("wood_pine_plain")
    mat_h = RM.get("wood_pine_plain_h")
    rubber = RM.get("rubber_black")
    root = rb.empty("rwall/wood_chair", col, (C["cx"], C["cy"], 0.0), (0, 0, math.radians(C["yaw_deg"])), 1.0, "PLAIN_AXES", 0.1)
    ws = WoodSet("rwall/wood_chair_wood", mat_v, mat_h)
    rr = random.Random(21)
    seat_h = 0.455
    sw, sd = 0.425, 0.405            # seat width (x) and depth (y)
    lw = 0.036                       # leg section
    # ---- legs. front legs: straight and slightly tapered; rear legs continue up as the back posts, raked back
    fx, fy = sw / 2 - 0.028, sd / 2 - 0.030
    for sx in (-1, 1):
        _leg(ws.v, sx * fx, fy, 0.0, seat_h - 0.012, lw, 0.72, (0.0, 0.0))
    back_top = 0.905
    for sx in (-1, 1):
        # rear post: from floor (slightly forward) to the top, raked back ~5 deg above the seat
        x0, y0 = sx * fx, -fy
        ws.v.box((x0, y0 + 0.004, (seat_h - 0.012) / 2), (lw, lw, seat_h - 0.012), None, 0, taper=(0.72, 0.72))
        rake = math.tan(math.radians(6.0))
        top_dy = -rake * (back_top - seat_h)
        h = back_top - (seat_h - 0.012)
        rings = []
        for i in range(7):
            t = i / 6
            cy_ = y0 + 0.004 + top_dy * t
            z = seat_h - 0.012 + h * t
            ww, dd = lw, lw * (1.0 - 0.15 * t)
            rings.append([V((x0 - ww / 2, cy_ - dd / 2, z)), V((x0 + ww / 2, cy_ - dd / 2, z)), V((x0 + ww / 2, cy_ + dd / 2, z)), V((x0 - ww / 2, cy_ + dd / 2, z))])
        ws.v.loft(rings, True, 0, False, cap0=True, cap1=True)
    # ---- seat: planks (grain along X), front edge rounded by bevel later
    seat_t = 0.026
    ws.x.box((0, 0.004, seat_h - seat_t / 2), (sw, sd, seat_t), None, 0)
    # ---- aprons under the seat
    ah = 0.065
    za = seat_h - seat_t - ah / 2
    ws.x.box((0, fy + 0.0, za), (2 * fx - lw + 0.002, 0.022, ah), None, 0)
    ws.x.box((0, -fy + 0.004, za), (2 * fx - lw + 0.002, 0.022, ah), None, 0)
    for sx in (-1, 1):
        box_y(ws, (sx * fx, 0.0, za), (0.022, 2 * fy - lw + 0.002, ah))
    # ---- stretchers
    for sx in (-1, 1):
        box_y(ws, (sx * fx, 0.0, 0.185), (0.020, 2 * fy - lw, 0.030))
    ws.x.box((0, fy, 0.150), (2 * fx - lw, 0.020, 0.028), None, 0)
    ws.x.box((0, -fy + 0.004, 0.215), (2 * fx - lw, 0.020, 0.028), None, 0)
    # ---- back slats between the posts (raked), slightly dished
    rake = math.tan(math.radians(6.0))
    for (zc, hh) in ((0.822, 0.115), (0.690, 0.085), (0.585, 0.075)):
        ycen = -fy + 0.004 - rake * (zc - seat_h) + 0.0
        ws.x.box((0, ycen, zc), (2 * fx - lw + 0.01, 0.019, hh), (math.radians(-6.0), 0, 0), 0)
    # ---- rubber caps on the feet
    cap = MB("rwall/wood_chair_feet", [rubber])
    for sx in (-1, 1):
        for yy, tp in ((fy, 0.72), (-fy + 0.004, 0.72)):
            cap.lathe([(0.0, 0.0), (0.0145, 0.0), (0.0165, 0.004), (0.0165, 0.014), (0.0145, 0.019), (0.0, 0.019)], 14, 0, True,
                      xf=Matrix.Translation(V((sx * fx, yy, 0.0))))
    objs = ws.build(col, root, bevel=0.0018, seg=2)
    objs.append(cap.build(col, "rwall/wood_chair_feet", bevel=0.0, shade=45, parent=root))
    return root, objs


def build_stool(col):
    St = S.STOOL
    mat_v = RM.get("wood_oak_aged")
    mat_h = RM.get("wood_oak_aged_h")
    leather = RM.get("leather_black_worn")
    iron = RM.get("iron_cast_black")
    brass = RM.get("brass_polished")
    root = rb.empty("rwall/stool", col, (St["cx"], St["cy"], 0.0), (0, 0, math.radians(St["yaw_deg"])), 1.0, "PLAIN_AXES", 0.1)
    ws = WoodSet("rwall/stool_wood", mat_v, mat_h)
    L, Wd, Ht = 0.64, 0.34, 0.455             # long (local y), short (local x), seat top height
    cush_t = 0.075
    lw = 0.048
    lx, ly = Wd / 2 - 0.030, L / 2 - 0.034
    z_frame_top = Ht - cush_t
    for sx in (-1, 1):
        for sy in (-1, 1):
            _leg(ws.v, sx * lx, sy * ly, 0.0, z_frame_top - 0.006, lw, 0.80)
    # top apron
    ah = 0.075
    za = z_frame_top - ah / 2
    for sy in (-1, 1):
        ws.x.box((0, sy * ly, za), (2 * lx - lw + 0.006, 0.028, ah), None, 0)
    for sx in (-1, 1):
        box_y(ws, (sx * lx, 0.0, za), (0.028, 2 * ly - lw + 0.006, ah))
    # lower stretchers
    for sx in (-1, 1):
        box_y(ws, (sx * lx, 0.0, 0.135), (0.024, 2 * ly - lw, 0.04))
    for sy in (-1, 1):
        ws.x.box((0, sy * ly, 0.135), (2 * lx - lw, 0.024, 0.04), None, 0)
    # board under the cushion
    ws.x.box((0, 0, z_frame_top + 0.003), (Wd - 0.02, L - 0.02, 0.012), None, 0)
    objs = ws.build(col, root, bevel=0.0022, seg=2)

    # ---- padded leather top with three straps and buckles
    top = MB("rwall/stool_cushion", [leather])
    zb = z_frame_top + 0.009
    pr = []
    # cushion = rounded box built by lofting rounded rectangles of decreasing size (pillow top)
    rr_ = 0.028
    def ring_at(z, grow, bulge):
        w = Wd + grow
        l = L + grow
        pts = []
        for (x, y) in _rr(w, l, rr_ + max(0.0, -grow) * 0.2, 5):
            pts.append(V((x, y, z)))
        return pts
    prof = [(0.0, 0.0), (0.004, 0.006), (0.005, 0.018), (-0.001, 0.030), (-0.012, 0.050), (-0.020, 0.062), (-0.028, 0.068)]
    rings = []
    for (g, hz) in prof:
        rings.append(ring_at(zb + hz * 1.0, g, 0.0))
    top.loft(rings, True, 0, True, cap0=True, cap1=False)
    # flat top cap with slight dome
    topz = zb + prof[-1][1]
    cap_pts = [V((x, y, topz)) for (x, y) in _rr(Wd - 0.056, L - 0.056, 0.02, 5)]
    c0 = top.vert(V((0, 0, topz + 0.007)))
    vs = [top.vert(p) for p in cap_pts]
    for i in range(len(vs)):
        top.face([vs[i], vs[(i + 1) % len(vs)], c0], 0, True)
    cush_ob = top.build(col, "rwall/stool_cushion", bevel=0.0, shade=60, parent=root)
    objs.append(cush_ob)

    # straps: bands wrapping over the cushion across its width
    straps = MB("rwall/stool_straps", [leather, iron, brass])
    bw_ = 0.052
    for yy in (-0.205, 0.0, 0.205):
        path = []
        hx_ = Wd / 2 + 0.006
        path.append(V((-hx_ + 0.010, yy, zb + 0.001)))
        path += [V((-hx_ + 0.003, yy, zb + 0.012)), V((-hx_ - 0.003, yy, zb + 0.028)), V((-hx_ - 0.010, yy, zb + 0.045)), V((-hx_ - 0.012, yy, zb + 0.056)),
                 V((-hx_ + 0.007, yy, zb + 0.070)), V((-0.10, yy, zb + 0.079)), V((0.0, yy, zb + 0.081)), V((0.10, yy, zb + 0.079)),
                 V((hx_ - 0.007, yy, zb + 0.070)), V((hx_ + 0.012, yy, zb + 0.056)), V((hx_ + 0.010, yy, zb + 0.045)), V((hx_ + 0.003, yy, zb + 0.028)),
                 V((hx_ - 0.003, yy, zb + 0.012)), V((hx_ - 0.010, yy, zb + 0.001))]
        sm = catmull(path, 5)
        # strap = ribbon: offset the path +-bw/2 along y, thickness along the local normal (extrude)
        rib = []
        for p in sm:
            rib.append(p)
        _ribbon(straps, sm, bw_, 0.0045, 0)
        # rivets
        for sx in (-1, 1):
            for dy in (-0.017, 0.017):
                straps.sphere(V((sx * (hx_ + 0.0125), yy + dy, zb + 0.050)), 0.0042, 8, 5, 2, True, scale=(0.6, 1, 1))
        # buckle plate on the right side
        straps.box(V((hx_ + 0.0145, yy, zb + 0.040)), (0.004, 0.034, 0.030), None, 1)
        straps.box(V((hx_ + 0.0175, yy, zb + 0.040)), (0.003, 0.028, 0.006), None, 2)
    str_ob = straps.build(col, "rwall/stool_straps", bevel=0.0006, bevel_seg=1, shade=50, parent=root)
    objs.append(str_ob)

    # ---- iron corner brackets with rivets under the apron
    iron_mb = MB("rwall/stool_iron", [iron, brass])
    for sx in (-1, 1):
        for sy in (-1, 1):
            iron_mb.box(V((sx * (lx + lw / 2 + 0.0015), sy * ly, za - 0.012)), (0.003, 0.05, 0.07), None, 0)
            iron_mb.sphere(V((sx * (lx + lw / 2 + 0.004), sy * ly, za + 0.012)), 0.0045, 8, 5, 1, True, scale=(0.5, 1, 1))
            iron_mb.sphere(V((sx * (lx + lw / 2 + 0.004), sy * ly, za - 0.030)), 0.0045, 8, 5, 1, True, scale=(0.5, 1, 1))
    # center iron plate on the long apron (as in the photo)
    for sx in (-1, 1):
        iron_mb.box(V((sx * (lx + 0.0175), 0.0, za)), (0.003, 0.06, 0.05), None, 0)
        iron_mb.sphere(V((sx * (lx + 0.020), 0.0, za)), 0.0045, 8, 5, 1, True, scale=(0.5, 1, 1))
    objs.append(iron_mb.build(col, "rwall/stool_iron", bevel=0.0005, bevel_seg=1, shade=45, parent=root))
    return root, objs


def _rr(w, l, r, n):
    r = max(min(r, w / 2 - 1e-5, l / 2 - 1e-5), 1e-4)
    pts = []
    for cx, cy, a0 in ((w / 2 - r, l / 2 - r, 0), (-w / 2 + r, l / 2 - r, 90), (-w / 2 + r, -l / 2 + r, 180), (w / 2 - r, -l / 2 + r, 270)):
        for k in range(n + 1):
            a = math.radians(a0 + 90.0 * k / n)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def _ribbon(mb, path, width, thick, mi):
    """A band of `width` along local Y and `thick` along the path normal (in the XZ plane), following `path`."""
    n = len(path)
    top, bot = [], []
    for i in range(n):
        a = path[max(i - 1, 0)]
        b = path[min(i + 1, n - 1)]
        t = (b - a).normalized()
        nrm = V((-t.z, 0.0, t.x))            # in-plane normal
        top.append(path[i] + nrm * thick)
        bot.append(path[i])
    ys = (-width / 2, width / 2)
    rings = []
    for i in range(n):
        rings.append([top[i] + V((0, ys[0], 0)), top[i] + V((0, ys[1], 0)), bot[i] + V((0, ys[1], 0)), bot[i] + V((0, ys[0], 0))])
    mb.loft(rings, True, mi, False, cap0=True, cap1=True)
