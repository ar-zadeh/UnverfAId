"""mod_rwall_cab.py - R-wall low cabinet (frame-and-panel, moulded top) + brass base + glass bell jar + brass armillary/orrery.

Local frame of the cabinet group: origin = centre of the footprint on the floor, +Y = front (door side, faces the room),
+X = width axis, +Z up.  The group empty is rotated +90 deg about Z so that local +Y -> world -X (the R wall is at +X).
"""
import bpy, bmesh, math, random
from mathutils import Vector as V, Matrix
import rb_common as rb
import rb_materials as RM
import rb_spec as S
from mod_rwall_geo import MB, TAU, rotz, rotx, roty, look_matrix, catmull, rrect

PI = math.pi


class WoodSet:
    """Three builders with different grain directions: v (grain along local Z), x (along X), y (along Y)."""
    def __init__(self, name, mat_v, mat_h):
        self.name = name
        self.mat_v, self.mat_h = mat_v, mat_h
        self.v = MB(name + "_v", [mat_v])
        self.x = MB(name + "_x", [mat_h])
        self.y = MB(name + "_y", [mat_h])
        self.y_xf = rotz(-PI / 2)          # parent-space -> y-builder-space (so that parent Y becomes builder X)

    def yb(self, p):
        return self.y_xf @ V(p)

    def build(self, col, parent, bevel=0.002, seg=2, shade=35):
        out = []
        for b, rot in ((self.v, (0, 0, 0)), (self.x, (0, 0, 0)), (self.y, (0, 0, PI / 2))):
            if len(b.bm.verts) == 0:
                b.bm.free()
                continue
            ob = b.build(col, b.name, rot=rot, bevel=bevel, bevel_seg=seg, shade=shade, parent=parent)
            out.append(ob)
        return out


def box_y(ws, center, size, mi=0, taper=None):
    """Add a box whose GRAIN runs along parent-Y: geometry given in parent coords, stored rotated into the y builder."""
    c = ws.yb(center)
    s = (size[1], size[0], size[2])           # swap x/y extents
    ws.y.box(c, s, None, mi, taper)


def build_cabinet(col):
    D = S.CABINET_DOME
    Wd, Dp, H = D["w"], D["d"], D["h"]
    mat_wood_v = RM.get("wood_oak_aged")
    mat_wood_h = RM.get("wood_oak_aged_h")
    mat_brass = RM.get("brass_aged")
    mat_brass_b = RM.get("brass_polished")
    mat_glass = RM.get("glass_clear")

    root = rb.empty("rwall/cabinet_dome", col, (D["cx"], D["cy"], 0.0), (0, 0, PI / 2), 1.0, "PLAIN_AXES", 0.12)
    ws = WoodSet("rwall/cabinet_wood", mat_wood_v, mat_wood_h)

    # ------------------------------------------------------------------ dimensions (parent/local frame)
    bw = Wd - 0.04                  # carcass width (x)
    y_back = -Dp / 2 + 0.012        # carcass back plane
    y_front = Dp / 2 - 0.035        # carcass front plane (door face)
    foot_h = 0.080
    plinth_h = 0.090
    top_t = 0.036
    toprail_h = 0.078
    z_door0 = foot_h + plinth_h
    z_door1 = H - top_t - toprail_h
    stile_w = 0.115
    hx = bw / 2

    # ---- feet: four short bracket feet
    for sx in (-1, 1):
        for yy, sy in ((y_back + 0.045, 1), (y_front - 0.045, 1)):
            ws.v.box((sx * (hx - 0.04), yy, foot_h / 2), (0.075, 0.075, foot_h), None, 0, taper=(0.84, 0.84))
    # ---- plinth rail (front, back, sides) with a stepped moulding on top
    zc = foot_h + plinth_h / 2
    ws.x.box((0, y_front - 0.012, zc), (bw - 0.02, 0.026, plinth_h), None, 0)
    ws.x.box((0, y_back + 0.012, zc), (bw - 0.02, 0.026, plinth_h), None, 0)
    box_y(ws, (-hx + 0.014, 0.5 * (y_front + y_back), zc), (0.026, y_front - y_back, plinth_h))
    box_y(ws, (hx - 0.014, 0.5 * (y_front + y_back), zc), (0.026, y_front - y_back, plinth_h))
    ws.x.box((0, y_front + 0.004, foot_h + plinth_h - 0.009), (bw + 0.02, 0.038, 0.018), None, 0)     # plinth cap moulding
    ws.x.box((0, y_back + 0.0, foot_h + plinth_h - 0.009), (bw + 0.02, 0.026, 0.018), None, 0)
    box_y(ws, (-hx - 0.006, 0.5 * (y_front + y_back), foot_h + plinth_h - 0.009), (0.038, y_front - y_back, 0.018))
    box_y(ws, (hx + 0.006, 0.5 * (y_front + y_back), foot_h + plinth_h - 0.009), (0.038, y_front - y_back, 0.018))
    # lower step moulding (skirt)
    ws.x.box((0, y_front + 0.012, foot_h + 0.012), (bw - 0.02, 0.018, 0.024), None, 0)

    # ---- carcass sides: stile + rail + panel (frame & panel) on both sides
    side_depth = y_front - y_back
    ycen = 0.5 * (y_front + y_back)
    for sx in (-1, 1):
        xo = sx * (hx - 0.012)
        # stiles (front/back), vertical grain
        for yy in (y_back + 0.040, y_front - 0.040):
            ws.v.box((xo, yy, 0.5 * (z_door0 + z_door1 + 0.02)), (0.026, 0.080, z_door1 - z_door0 + 0.02), None, 0)
        # top / bottom rails run along Y
        for zz, hh in ((z_door1 + 0.010, 0.06), (z_door0 + 0.045, 0.09)):
            box_y(ws, (xo, ycen, zz), (0.026, side_depth - 0.16, hh))
        # recessed panel with a bevelled field
        zc2 = 0.5 * (z_door0 + 0.09 + z_door1 - 0.02)
        ph = (z_door1 - 0.02) - (z_door0 + 0.09)
        ws.v.box((xo - sx * 0.004, ycen, zc2), (0.012, side_depth - 0.16, ph), None, 0)
        ws.v.box((xo + sx * 0.0035, ycen, zc2), (0.010, side_depth - 0.20, ph - 0.05), None, 0, taper=(1.0, 1.0))
    # back
    ws.v.box((0, y_back + 0.006, 0.5 * (foot_h + H - top_t)), (bw - 0.04, 0.012, H - top_t - foot_h - 0.01), None, 0)

    # ---- front: two wide stiles, top rail, bottom rail, door (frame + raised panel)
    for sx in (-1, 1):
        ws.v.box((sx * (hx - stile_w / 2), y_front, 0.5 * (z_door0 + z_door1)), (stile_w, 0.034, z_door1 - z_door0), None, 0)
    # top rail (drawer-front look) and bottom rail
    ws.x.box((0, y_front + 0.001, z_door1 + toprail_h / 2), (bw, 0.036, toprail_h), None, 0)
    ws.x.box((0, y_front + 0.001, z_door0 - 0.0), (bw, 0.036, 0.04), None, 0)
    # door
    door_w = bw - 2 * stile_w + 0.012
    door_h = z_door1 - z_door0 - 0.020
    dz = 0.5 * (z_door0 + z_door1)
    dy = y_front + 0.012
    fw = 0.062                                  # door frame member width
    ws.v.box((-door_w / 2 + fw / 2, dy, dz), (fw, 0.030, door_h), None, 0)        # hinge-side stile
    ws.v.box((door_w / 2 - fw / 2, dy, dz), (fw, 0.030, door_h), None, 0)         # lock-side stile
    ws.x.box((0, dy, dz + door_h / 2 - fw / 2), (door_w - 2 * fw + 0.004, 0.030, fw), None, 0)
    ws.x.box((0, dy, dz - door_h / 2 + fw / 2 + 0.01), (door_w - 2 * fw + 0.004, 0.030, fw + 0.02), None, 0)
    # recessed flat panel + raised field
    pw = door_w - 2 * fw + 0.01
    ph2 = door_h - 2 * fw - 0.006
    ws.v.box((0, dy - 0.006, dz + 0.004), (pw, 0.012, ph2), None, 0)
    ws.v.box((0, dy + 0.004, dz + 0.004), (pw - 0.07, 0.014, ph2 - 0.07), None, 0, taper=(0.93, 0.95))
    # ---- top slab (moulded edge, two steps)
    ws.x.box((0, 0.0, H - top_t / 2), (Wd, Dp - 0.004, top_t), None, 0)
    ws.x.box((0, 0.0, H - top_t - 0.011), (Wd - 0.03, Dp - 0.03, 0.022), None, 0)          # cove moulding under the slab
    objs = ws.build(col, root, bevel=0.0022, seg=2)

    # ------------------------------------------------------------------ brass hardware on the cabinet
    hw = MB("rwall/cabinet_brass", [mat_brass, mat_brass_b])
    kz = dz + 0.01
    kx = door_w / 2 - fw / 2
    # door knob (turned) on the lock side
    hw.lathe([(0, 0.0), (0.008, 0.0), (0.008, 0.004), (0.004, 0.006), (0.004, 0.012), (0.011, 0.018), (0.016, 0.026), (0.014, 0.034),
              (0.0085, 0.038), (0, 0.039)], 24, 1, True, xf=Matrix.Translation(V((kx, dy + 0.015, kz))) @ rotx(-PI / 2))
    # escutcheon + keyhole above the door
    hw.box((0, y_front + 0.0195, z_door1 + toprail_h / 2), (0.034, 0.003, 0.05), None, 0)
    hw.lathe([(0.0, 0.0), (0.011, 0.0), (0.011, 0.0015), (0.0, 0.0015)], 20, 1, True,
             xf=Matrix.Translation(V((0, y_front + 0.0215, z_door1 + toprail_h / 2 + 0.008))) @ rotx(-PI / 2))
    # hinge leaves (strap hinges) on the hinge side
    for hz in (dz - door_h / 2 + 0.07, dz + door_h / 2 - 0.07):
        hw.box((-door_w / 2 + 0.06, dy + 0.0165, hz), (0.11, 0.0025, 0.026), None, 0)
        hw.lathe([(0.0, -0.012), (0.007, -0.012), (0.007, 0.012), (0.0, 0.012)], 12, 0, True,
                 xf=Matrix.Translation(V((-door_w / 2 + 0.004, dy + 0.0185, hz))))
    # rivet heads along the stiles and the door frame
    rr = random.Random(11)
    for sx in (-1, 1):
        for k in range(6):
            zz = z_door0 + 0.06 + k * (z_door1 - z_door0 - 0.12) / 5
            for xx in (sx * (hx - stile_w / 2 + 0.0),):
                hw.sphere((xx, y_front + 0.0185, zz + rr.uniform(-0.002, 0.002)), 0.0045, 8, 5, 0, True, scale=(1, 0.5, 1))
    hw_ob = hw.build(col, "rwall/cabinet_brass", bevel=0.0006, bevel_seg=1, shade=40, parent=root)
    objs.append(hw_ob)
    return root, objs, dict(H=H, mat_brass=mat_brass, mat_glass=mat_glass, hx=hx, dy=dy)


# ---------------------------------------------------------------------------------------------------- orrery under glass
def band_ring(mb, R, w, t, segs=96, mi=0, xf=None, sweep=TAU, start=0.0):
    """Flat ring band (width w along the ring axis, thickness t radial) revolved about local Z."""
    xf = xf or Matrix.Identity(4)
    rings = []
    full = abs(sweep - TAU) < 1e-6
    for i in range(segs if full else segs + 1):
        a = start + sweep * i / segs
        d = V((math.cos(a), math.sin(a), 0))
        sec = [xf @ (d * (R - t / 2) + V((0, 0, -w / 2))), xf @ (d * (R + t / 2) + V((0, 0, -w / 2))),
               xf @ (d * (R + t / 2) + V((0, 0, w / 2))), xf @ (d * (R - t / 2) + V((0, 0, w / 2)))]
        rings.append(sec)
    if full:
        rings.append(rings[0])
    return mb.loft(rings, True, mi, False)


def gear(mb, c, r_root, r_tip, teeth, thick, hole=0.004, mi=0, xf=None):
    xf = xf or Matrix.Identity(4)
    pts = []
    for i in range(teeth):
        a0 = TAU * i / teeth
        da = TAU / teeth
        for (f, rr_) in ((0.0, r_root), (0.18, r_root), (0.30, r_tip), (0.55, r_tip), (0.68, r_root)):
            a = a0 + da * f
            pts.append((rr_ * math.cos(a), rr_ * math.sin(a)))
    n = len(pts)
    lo = [mb.vert(xf @ (V(c) + V((x, y, -thick / 2)))) for x, y in pts]
    hi = [mb.vert(xf @ (V(c) + V((x, y, thick / 2)))) for x, y in pts]
    for i in range(n):
        j = (i + 1) % n
        mb.face([lo[i], lo[j], hi[j], hi[i]], mi, False)
    # annular caps with a spindle hole (hub), 6 spokes cut as simple ring: top cap = fan to inner ring
    inner_lo = [mb.vert(xf @ (V(c) + V((hole * math.cos(TAU * k / 16), hole * math.sin(TAU * k / 16), -thick / 2)))) for k in range(16)]
    inner_hi = [mb.vert(xf @ (V(c) + V((hole * math.cos(TAU * k / 16), hole * math.sin(TAU * k / 16), thick / 2)))) for k in range(16)]
    # connect outer ring points to inner ring by quads per tooth group (n / 16 not integer): use triangle strip via nearest mapping
    m = 16
    for i in range(n):
        j = (i + 1) % n
        ka = int(i * m / n) % m
        kb = int(j * m / n) % m
        if ka == kb:
            mb.face([lo[j], lo[i], inner_lo[ka]], mi, False)
            mb.face([hi[i], hi[j], inner_hi[ka]], mi, False)
        else:
            mb.face([lo[j], lo[i], inner_lo[ka], inner_lo[kb]], mi, False)
            mb.face([hi[i], hi[j], inner_hi[kb], inner_hi[ka]], mi, False)
    for k in range(m):
        k2 = (k + 1) % m
        mb.face([inner_lo[k], inner_lo[k2], inner_hi[k2], inner_hi[k]], mi, True)


def build_orrery(col, root, info):
    """Brass base + glass bell jar + armillary sphere.  Origin of the assembly = centre of the cabinet top (z = H)."""
    H = info["H"]
    mat_brass, mat_glass = info["mat_brass"], info["mat_glass"]
    mat_polished = RM.get("brass_polished")
    base = MB("rwall/orrery_base", [mat_brass, mat_polished])
    ox = oy = 0.0
    g = 0.108                                  # z of the flange top (glass seat)
    prof = [(0.0, 0.0), (0.205, 0.0), (0.207, 0.005), (0.200, 0.009), (0.170, 0.013), (0.140, 0.020), (0.128, 0.032), (0.124, 0.046),
            (0.130, 0.058), (0.145, 0.066), (0.152, 0.076), (0.150, 0.084), (0.162, 0.088), (0.200, 0.090), (0.210, 0.094),
            (0.212, 0.100), (0.207, 0.106), (0.196, g), (0.186, g), (0.182, g - 0.006), (0.176, g - 0.006), (0.174, g), (0.0, g)]
    base.lathe(prof, 96, 0, True, xf=Matrix.Translation(V((ox, oy, H))))
    # four foot tabs with bolts under the flange
    for k in range(4):
        a = PI / 4 + k * PI / 2
        d = V((math.cos(a), math.sin(a), 0))
        base.box(V((ox, oy, H)) + d * 0.215 + V((0, 0, 0.004)), (0.06, 0.03, 0.008), rotz(a).to_3x3(), 0)
        base.sphere(V((ox, oy, H)) + d * 0.222 + V((0, 0, 0.011)), 0.0065, 10, 6, 1, True, scale=(1, 1, 0.7))
    # bolt heads round the flange
    for k in range(8):
        a = TAU * (k + 0.5) / 8
        d = V((math.cos(a), math.sin(a), 0))
        base.sphere(V((ox, oy, H)) + d * 0.204 + V((0, 0, 0.099)), 0.0048, 8, 5, 1, True, scale=(1, 1, 0.8))
    # pedestal boss inside the glass
    base.lathe([(0.0, g), (0.060, g), (0.056, g + 0.008), (0.040, g + 0.014), (0.036, g + 0.024), (0.042, g + 0.030), (0.040, g + 0.036),
                (0.028, g + 0.042), (0.012, g + 0.050), (0.008, g + 0.062), (0.0, g + 0.062)], 40, 0, True, xf=Matrix.Translation(V((ox, oy, H))))
    # gears on the base plate (mechanism)
    gear(base, V((ox + 0.105, oy - 0.045, H + g + 0.008)), 0.030, 0.036, 22, 0.006, 0.005, 0)
    gear(base, V((ox + 0.145, oy + 0.015, H + g + 0.011)), 0.019, 0.024, 14, 0.005, 0.0035, 0)
    gear(base, V((ox - 0.11, oy + 0.06, H + g + 0.008)), 0.024, 0.029, 17, 0.005, 0.004, 0)
    for gx, gy, gz in ((0.105, -0.045, 0.0), (0.145, 0.015, 0.003), (-0.11, 0.06, 0.0)):
        base.disc((ox + gx, oy + gy, H + g + 0.0035 + gz), 0.0045, 12, (0, 0, 1), 1)
        base.tube([(ox + gx, oy + gy, H + g), (ox + gx, oy + gy, H + g + 0.016 + gz)], 0.0022, 8, 1, True, False, False)
    base_ob = base.build(col, "rwall/orrery_base", bevel=0.0008, bevel_seg=1, shade=40, parent=root)

    # ------------------------------------------------------------------ the armillary sphere (brass)
    arm = MB("rwall/orrery_rings", [mat_brass, mat_polished])
    C = V((ox, oy, H + g + 0.205))           # sphere centre
    tilt = math.radians(23.5)
    axis = V((math.sin(tilt), 0.0, math.cos(tilt)))      # polar axis
    Rr = 0.112
    # frame whose Z is the polar axis
    Mp = look_matrix(C, axis, (0, 1, 0))
    band_ring(arm, Rr, 0.011, 0.0022, 128, 0, Mp)                                             # equatorial band
    band_ring(arm, Rr * 0.985, 0.007, 0.0016, 128, 0, Mp @ rotx(math.radians(90)) )            # meridian
    band_ring(arm, Rr * 0.88, 0.010, 0.002, 128, 0, Mp @ rotx(math.radians(23.5)))              # ecliptic (zodiac band)
    for lat in (23.5, -23.5):
        off = Rr * math.sin(math.radians(lat))
        rad = Rr * math.cos(math.radians(lat))
        band_ring(arm, rad, 0.004, 0.0015, 96, 0, Mp @ Matrix.Translation(V((0, 0, off))))
    band_ring(arm, 0.128, 0.012, 0.0028, 128, 0, Matrix.Translation(C))                          # horizon ring
    # polar axis rod with ball ends and the little earth
    arm.tube([C - axis * 0.150, C + axis * 0.150], 0.0028, 10, 0, True, "round", "round")
    arm.sphere(C + axis * 0.153, 0.0075, 12, 8, 0)
    arm.sphere(C - axis * 0.153, 0.0075, 12, 8, 0)
    arm.sphere(C, 0.0175, 20, 12, 1)
    # equatorial pointer arm + small sun/planet bead
    ang = math.radians(35)
    arm.tube([C, C + (Mp.to_3x3() @ V((math.cos(ang), math.sin(ang), 0))) * 0.095], 0.0013, 6, 0, True, "round")
    arm.sphere(C + (Mp.to_3x3() @ V((math.cos(ang), math.sin(ang), 0))) * 0.095, 0.0055, 10, 6, 0)
    # three curved legs from the pedestal to the horizon ring + a central stem
    for k in range(3):
        a = TAU * k / 3 + 0.35
        d = V((math.cos(a), math.sin(a), 0))
        p0 = V((ox, oy, H + g + 0.010)) + d * 0.150
        p1 = V((ox, oy, H + g + 0.07)) + d * 0.150
        p2 = V((ox, oy, H + g + 0.14)) + d * 0.138
        p3 = V((ox, oy, C.z)) + d * 0.128
        path = catmull([p0, p1, p2, p3], 8)
        arm.tube(path, 0.0030, 8, 0, True, False)
        arm.sphere(p0, 0.0055, 8, 5, 0)
    arm.tube([V((ox, oy, H + g + 0.05)), C - axis * 0.01], 0.0032, 8, 0, True, False)
    arm_ob = arm.build(col, "rwall/orrery_rings", bevel=0.0, shade=40, parent=root)

    # ------------------------------------------------------------------ glass bell jar (hollow, double walled)
    gl = MB("rwall/bell_jar", [mat_glass])
    ro, ri = 0.180, 0.1765
    hw_, hd = 0.300, 0.160
    thick = ro - ri
    prof = []
    # inner wall: apex -> down
    nd = 14
    inner = [(ri * math.sin(PI / 2 * k / nd), hw_ + (hd - thick) * math.cos(PI / 2 * k / nd)) for k in range(0, nd + 1)]
    outer = [(ro * math.sin(PI / 2 * k / nd), hw_ + hd * math.cos(PI / 2 * k / nd)) for k in range(0, nd + 1)]
    prof = inner + [(ri, 0.0035), (ri + 0.0006, 0.0008)] + [(ro - 0.0006, 0.0008), (ro, 0.0035), (ro, hw_)]
    prof = prof[::1]
    # build: inner from apex downward, rim, outer upward to apex
    inner_path = [(ri * math.sin(PI / 2 * k / nd), hw_ + (hd - thick) * math.cos(PI / 2 * k / nd)) for k in range(0, nd + 1)]
    outer_path = [(ro * math.sin(PI / 2 * k / nd), hw_ + hd * math.cos(PI / 2 * k / nd)) for k in range(0, nd + 1)]
    seg_profile = inner_path + [(ri, hw_ * 0.5), (ri, 0.004), (ri + 0.001, 0.0012), ((ri + ro) / 2, 0.0), (ro - 0.001, 0.0012), (ro, 0.004), (ro, hw_ * 0.5)] + outer_path[::-1]
    gl.lathe(seg_profile, 128, 0, True, xf=Matrix.Translation(V((ox, oy, H + g))))
    # small glass knob at the apex
    gl.sphere(V((ox, oy, H + g + hw_ + hd + 0.002)), 0.0075, 14, 8, 0)
    glass_ob = gl.build(col, "rwall/bell_jar", bevel=0.0, shade=60, parent=root)
    return [base_ob, arm_ob, glass_ob]
