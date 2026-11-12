"""mod_bookcases_objs.py - the display objects on the shelves.  Every builder returns {slot_name: MB} in a local frame whose
origin is the centre of the object's footprint on the shelf (z = 0) and +y points to the room."""
import math
from mathutils import Vector, Matrix, Euler
import mod_bookcases_geo as G
import mod_bookcases_wing as WG
from mod_bookcases_geo import MB, V


def rx(a):
    return Matrix.Rotation(a, 4, "X")


def ry(a):
    return Matrix.Rotation(a, 4, "Y")


def rz(a):
    return Matrix.Rotation(a, 4, "Z")


def tr(x, y, z):
    return Matrix.Translation(V((x, y, z)))


# ---------------------------------------------------------------------------------------------------------------- armillary sphere
def armillary(rng, scale=1.0):
    br = MB()
    zc = 0.200                      # centre of the sphere
    R = 0.138
    # round foot with a turned column
    foot = [(0, 0), (0.064, 0), (0.064, 0.0035), (0.058, 0.0065), (0.047, 0.009), (0.047, 0.0125), (0.031, 0.0155), (0.020, 0.020),
            (0.012, 0.030), (0.0095, 0.050), (0.0105, 0.058), (0.0075, 0.064), (0.0075, zc - 0.012), (0.004, zc - 0.012), (0, zc - 0.012)]
    br.lathe(foot, 40, 0)
    # horizon ring with four spokes
    br.band_ring(R + 0.007, 0.016, 0.0032, 72, 0, tr(0, 0, zc))
    for a in (0, 90, 180, 270):
        br.tube([V((0, 0, zc)), V((math.cos(math.radians(a)) * (R + 0.003), math.sin(math.radians(a)) * (R + 0.003), zc))], 0.0024, 8, 0)
    # meridian ring (faces the room), colure, equator, ecliptic
    br.band_ring(R, 0.012, 0.0035, 72, 0, tr(0, 0, zc) @ rx(math.pi / 2))
    br.band_ring(R - 0.002, 0.008, 0.003, 72, 0, tr(0, 0, zc) @ rx(math.pi / 2) @ ry(math.pi / 2))
    tilt = math.radians(23.5)
    br.band_ring(R - 0.008, 0.010, 0.003, 72, 0, tr(0, 0, zc) @ rx(tilt))
    br.band_ring(R - 0.013, 0.026, 0.0028, 72, 0, tr(0, 0, zc) @ rx(tilt * 2.0))
    # polar axis through the sphere, tilted like the earth
    ax = V((0, -math.sin(tilt), math.cos(tilt)))
    br.tube([V((0, 0, zc)) - ax * 0.160, V((0, 0, zc)) + ax * 0.160], 0.0030, 10, 0)
    for sgn in (-1, 1):
        c = V((0, 0, zc)) + ax * 0.166 * sgn
        br.sphere(c, 0.0075, 12, 8, 0)
        br.torus(0.030, 0.0018, 40, 6, 0, True, tr(*(V((0, 0, zc)) + ax * 0.118 * sgn)) @ rx(tilt))
    # little earth in the middle
    br.sphere((0, 0, zc), 0.019, 20, 12, 0)
    br.sphere((0, 0, zc), 0.0105, 12, 8, 0, scale=(1, 1, 1), xf=tr(0, 0, 0))
    # engraved degree studs on the horizon ring (tiny)
    for k in range(24):
        a = math.tau * k / 24
        br.sphere((math.cos(a) * (R + 0.0075), math.sin(a) * (R + 0.0075), zc + 0.0022), 0.0017, 6, 4, 0)
    return {"brass": br}


# ---------------------------------------------------------------------------------------------------------------- orrery under a glass dome
def gear(mb, r_out, r_in, teeth, z, thick, mat=0, xf=None):
    pts = []
    for i in range(teeth * 4):
        a = math.tau * i / (teeth * 4)
        r = r_out if (i % 4) in (1, 2) else r_in
        pts.append((r * math.cos(a), r * math.sin(a)))
    mb.prism(pts, z, z + thick, mat)


def orrery_dome(rng):
    br, gl = MB(), MB()
    zb = 0.046
    # stepped base with ball feet
    base = [(0, 0.008), (0.172, 0.008), (0.172, 0.0125), (0.19, 0.0125), (0.19, 0.0185), (0.184, 0.023), (0.184, 0.026), (0.171, 0.030),
            (0.169, 0.036), (0.16, 0.041), (0.16, zb), (0, zb)]
    br.lathe(base, 64, 0)
    for k in range(5):
        a = math.tau * (k + 0.5) / 5
        br.sphere((math.cos(a) * 0.150, math.sin(a) * 0.150, 0.0058), 0.0115, 14, 8, 0, scale=(1, 1, 0.8))
    br.torus(0.160, 0.0045, 64, 8, 0, True, tr(0, 0, zb + 0.002))
    # glass bell (shell with thickness)
    ro, ri, z0, zc_ = 0.158, 0.1552, zb + 0.001, zb + 0.165
    hc = 0.170
    outer = [(ro, z0), (ro, zc_)]
    inner = [(ri, z0), (ri, zc_)]
    n = 14
    for k in range(1, n + 1):
        a = math.pi / 2 * k / n
        outer.append((ro * math.cos(a), zc_ + hc * math.sin(a)))
        inner.append((ri * math.cos(a), zc_ + (hc - 0.003) * math.sin(a)))
    poly = outer + inner[::-1]
    gl.lathe(poly, 64, 0)
    # orrery mechanism
    zc = zb + 0.150
    br.lathe([(0, zb), (0.017, zb), (0.017, zb + 0.012), (0.011, zb + 0.020), (0.0085, zb + 0.036), (0.0085, zc - 0.02), (0, zc - 0.02)], 24, 0)
    gear(br, 0.088, 0.078, 22, zb + 0.004, 0.005, 0)
    gear(br, 0.055, 0.048, 16, zb + 0.032, 0.004, 0)
    br.torus(0.093, 0.0026, 64, 6, 0, True, tr(0, 0, zb + 0.0065))
    br.sphere((0, 0, zc), 0.028, 24, 14, 0)                       # sun
    br.band_ring(0.074, 0.007, 0.002, 64, 0, tr(0, 0, zc) @ rx(math.radians(28)))
    br.band_ring(0.058, 0.006, 0.002, 64, 0, tr(0, 0, zc) @ rx(math.radians(-48)) @ rz(0.6))
    br.band_ring(0.092, 0.009, 0.0022, 64, 0, tr(0, 0, zc) @ rx(math.pi / 2) @ rz(0.5))
    # arms with planets
    for (zh, ln, ang, pr) in ((zb + 0.050, 0.075, 0.9, 0.0115), (zb + 0.084, 0.108, 2.7, 0.0165), (zb + 0.118, 0.128, 4.5, 0.0095)):
        tip = V((math.cos(ang) * ln, math.sin(ang) * ln, zh))
        br.tube([V((0, 0, zh)), tip], 0.0030, 8, 0)
        br.sphere(tip + V((0, 0, pr * 0.2)), pr, 18, 10, 0)
        br.tube([tip, tip + V((0, 0, -0.045))], 0.0016, 6, 0)
    # small moon on a curved wire
    arcpts = [V((0.050 * math.cos(a), 0.050 * math.sin(a), zb + 0.100 + 0.03 * math.sin(a * 1.0))) for a in [i * 0.12 for i in range(18)]]
    br.tube(arcpts, 0.0016, 6, 0)
    br.sphere(arcpts[-1], 0.0075, 12, 8, 0)
    # a few crossed pointer rods and tiny studs
    br.tube([V((0, 0, zc)), V((0.075, 0.03, zc + 0.065))], 0.0022, 6, 0)
    br.sphere(V((0.075, 0.03, zc + 0.065)), 0.0055, 10, 6, 0)
    return {"brass": br, "glass": gl}


# ---------------------------------------------------------------------------------------------------------------- wooden boxes
def small_box(size, key=True):
    """returns (wood, brass) MBs; box centred on origin footprint, bottom at z = 0.  size = (w, d, h)"""
    w, d, h = size
    wd, br = MB(), MB()
    lid = max(0.010, h * 0.22)
    wd.box_min((-w / 2, -d / 2, 0), (w / 2, d / 2, h - lid), 0)
    wd.box_min((-w / 2 - 0.002, -d / 2 - 0.002, h - lid), (w / 2 + 0.002, d / 2 + 0.002, h), 1)
    if key:
        # escutcheon, hinge strips and corner plates in brass
        br.box_min((-0.009, d / 2 + 0.002, h - lid - 0.022), (0.009, d / 2 + 0.0038, h - lid - 0.004), 0)
        br.sphere((0, d / 2 + 0.0045, h - lid - 0.013), 0.0032, 8, 5, 0, scale=(1, 0.6, 1))
        for sx in (-w * 0.3, w * 0.3):
            br.box_min((sx - 0.012, d / 2 + 0.002, h - lid - 0.016), (sx + 0.012, d / 2 + 0.0034, h - 0.002), 0)
    return wd, br


def box_stack(rng):
    """three boxes: wide flat one at the bottom, a slightly smaller one, and the small box with the lock on top"""
    wd, wd2, br = MB(), MB(), MB()
    spec = [((0.318, 0.205, 0.056), 0.0, 0.0), ((0.296, 0.195, 0.050), 0.036, 0.04), ((0.205, 0.140, 0.082), 0.058 + 0.0, -0.05)]
    z = 0.0
    for i, (size, _, yaw) in enumerate(spec):
        w_, b_ = small_box(size, key=(i == 2 or i == 0))
        xf = tr(rng.uniform(-0.01, 0.01) + (0.01 if i == 2 else 0.0), rng.uniform(-0.004, 0.004), z) @ rz(yaw)
        wd.extend(w_, xf) if i % 2 == 0 else wd2.extend(w_, xf)
        br.extend(b_, xf)
        z += size[2]
    return {"wood": wd, "wood2": wd2, "brass": br}


# ---------------------------------------------------------------------------------------------------------------- quartz cluster on a box
def quartz_cluster(rng):
    qz, rock, box_w, box_b = MB(), MB(), MB(), MB()
    w_, b_ = small_box((0.262, 0.170, 0.046), key=True)
    box_w.extend(w_)
    box_b.extend(b_)
    zt = 0.046
    # rocky matrix: a few flattened lumps
    for k in range(6):
        a = rng.uniform(0, math.tau)
        r = rng.uniform(0.0, 0.03)
        rock.sphere((math.cos(a) * r, math.sin(a) * r * 0.7, zt + 0.006), rng.uniform(0.014, 0.024), 10, 6, 0, True, scale=(1.2, 0.9, 0.55))
    # crystals: hexagonal prisms with pyramid tips, fanned outwards
    n = 14
    for k in range(n):
        a = math.tau * k / n + rng.uniform(-0.2, 0.2)
        spread = rng.uniform(0.15, 0.62) if k else 0.05
        L = rng.uniform(0.055, 0.100) * (1.25 if k < 2 else 1.0)
        r = rng.uniform(0.0095, 0.0165)
        base = V((math.cos(a) * rng.uniform(0.0, 0.040), math.sin(a) * rng.uniform(0.0, 0.026), zt + 0.004))
        d = V((math.sin(spread) * math.cos(a), math.sin(spread) * math.sin(a) * 0.8, math.cos(spread))).normalized()
        q = d.to_track_quat("Z", "Y").to_matrix().to_4x4()
        prof = [(0, 0), (r, 0), (r, L * 0.72), (r * 0.62, L * 0.86), (0.0, L)]
        qz.lathe(prof, 6, 0, False, tr(*base) @ q @ rz(rng.uniform(0, 1.0)))
    return {"quartz": qz, "rock": rock, "box_wood": box_w, "box_brass": box_b}


# ---------------------------------------------------------------------------------------------------------------- bell jar with butterflies
def bell_jar(rng):
    gl, br = MB(), MB()
    rb = 0.128
    base = [(0, 0), (rb, 0), (rb, 0.004), (rb - 0.004, 0.007), (rb - 0.004, 0.011), (rb - 0.012, 0.0125), (0, 0.0125)]
    br.lathe(base, 48, 0)
    ro, ri = 0.113, 0.1105
    z0, zc_, hc = 0.0125, 0.262, 0.128
    outer = [(ro, z0), (ro, zc_)]
    inner = [(ri, z0), (ri, zc_)]
    n = 14
    for k in range(1, n + 1):
        a = math.pi / 2 * k / n
        outer.append((ro * math.cos(a), zc_ + hc * math.sin(a)))
        inner.append((ri * math.cos(a), zc_ + (hc - 0.0025) * math.sin(a)))
    gl.lathe(outer + inner[::-1], 56, 0)
    br.torus(ro + 0.001, 0.0028, 56, 6, 0, True, tr(0, 0, z0 + 0.001))
    # small knob on top
    br.sphere((0, 0, zc_ + hc + 0.004), 0.007, 12, 8, 0)
    # thin stem behind the butterflies
    br.tube([V((0, -0.055, 0.0125)), V((0, -0.055, 0.34))], 0.0016, 6, 0)
    return {"glass": gl, "brass": br}


# ---------------------------------------------------------------------------------------------------------------- pot (ivy planter)
def ivy_pot():
    pot = MB()
    prof = [(0, 0), (0.048, 0), (0.052, 0.012), (0.066, 0.115), (0.074, 0.122), (0.074, 0.134), (0.066, 0.136), (0.062, 0.126), (0.0, 0.126)]
    pot.lathe(prof, 36, 0)
    soil = MB()
    soil.lathe([(0, 0.118), (0.060, 0.118), (0.060, 0.126), (0.0, 0.130)], 24, 0)
    return {"pot": pot, "soil": soil}


# ---------------------------------------------------------------------------------------------------------------- butterfly (blue morpho)
def butterfly(rng, tilt=0.0):
    """wings (UV mapped sheet) + body, in the plane XZ, head up (+z), the upper wing surface looks along +y"""
    fore = WG.smooth_closed(WG.FORE, 8)
    hind = WG.smooth_closed(WG.HIND, 8)
    wings, body = MB(), MB()
    E2 = 2 * WG.EXT
    for outline in (fore, hind):
        for sgn in (1, -1):
            pts = [(sgn * x, z) for (x, z) in outline]
            cx = sum(p[0] for p in pts) / len(pts)
            cz = sum(p[1] for p in pts) / len(pts)
            def P(x, z):
                return (x, -0.16 * abs(x) - 0.0004 * math.sin(40 * z), z)
            vs = [P(cx, cz)] + [P(x, z) for (x, z) in pts]
            uvv = [((x + WG.EXT) / E2, (z + WG.EXT) / E2) for (x, z) in [(cx, cz)] + pts]
            faces, fuv = [], []
            n = len(pts)
            for i in range(n):
                b = 1 + (i + 1) % n
                # orient so that the normal points to +y
                e1 = V(vs[1 + i]) - V(vs[0])
                e2 = V(vs[b]) - V(vs[0])
                if e1.cross(e2).y < 0:
                    faces.append((0, b, 1 + i))
                    fuv.append([uvv[0], uvv[b], uvv[1 + i]])
                else:
                    faces.append((0, 1 + i, b))
                    fuv.append([uvv[0], uvv[1 + i], uvv[b]])
            wings.add(vs, faces, 0, True, None, False, fuv)
    # body: thorax, abdomen, head, antennae
    body.lathe([(0, -0.062), (0.0016, -0.058), (0.0034, -0.040), (0.0040, -0.018), (0.0042, -0.004), (0.0050, 0.004), (0.0052, 0.012),
                (0.0030, 0.016), (0, 0.017)], 12, 0)
    body.sphere((0, 0.0004, 0.021), 0.0036, 10, 8, 0)
    for sgn in (-1, 1):
        pts = [V((sgn * 0.002, 0.001, 0.023)), V((sgn * 0.010, 0.004, 0.040)), V((sgn * 0.022, 0.008, 0.062))]
        body.tube(pts, [0.0005, 0.0004, 0.0005], 5, 0)
        body.sphere(pts[-1], 0.0010, 6, 4, 0)
    return {"wings": wings, "body": body}


# ---------------------------------------------------------------------------------------------------------------- small framed photograph
def photo_frame(rng):
    w, h = 0.152, 0.208
    fw = 0.017
    wd, gl, pic, back = MB(), MB(), MB(), MB()
    prof = [(0.0, 0.0), (0.011, 0.0), (0.0150, -0.0015), (0.0150, -0.0058), (0.0118, -0.0072), (0.0118, -0.0105), (0.0142, -0.0118), (0.0142, -fw), (0.0, -fw)]
    loop = G.rect_loop(-w / 2, w / 2, 0.0, h)
    wd.sweep(G.loop_frames_xz(loop, 0.0, 1.0), prof, True, 0, False)
    # gilt slip around the opening
    gl_loop = G.rect_loop(-w / 2 + fw - 0.0015, w / 2 - fw + 0.0015, fw - 0.0015, h - fw + 0.0015)
    gl.sweep(G.loop_frames_xz(gl_loop, 0.0142, 1.0), [(-0.0006, -0.0014), (0.0012, -0.0014), (0.0012, 0.0014), (-0.0006, 0.0014)], True, 0)
    # the picture itself (UV 0..1) slightly recessed
    pw, ph = w - 2 * fw + 0.004, h - 2 * fw + 0.004
    x0, x1, z0, z1 = -pw / 2, pw / 2, (h - ph) / 2, (h + ph) / 2
    pic.add([(x0, 0.0035, z0), (x1, 0.0035, z0), (x1, 0.0035, z1), (x0, 0.0035, z1)], [(0, 1, 2, 3)], 0, False, None, False,
            [[(1, 0), (0, 0), (0, 1), (1, 1)]])
    back.box_min((-w / 2 + 0.002, -0.006, 0.002), (w / 2 - 0.002, 0.0, h - 0.002), 0)
    # rear strut (leans on the shelf)
    back.box_min((-0.006, -0.050, 0.0), (0.006, -0.006, 0.060), 0)
    return {"frame": wd, "gilt": gl, "picture": pic, "back": back}
