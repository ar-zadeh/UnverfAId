"""mod_rwall_stand.py - turned dark-wood coat stand (tripod base, 4 curved hooks, acorn finial), the black fedora and the cane.

Stand local frame: origin = centre of the base on the floor, +Z up.  The stand empty sits at S.COAT_STAND (cx, cy).
"""
import bpy, math, random
from mathutils import Vector as V, Matrix
import rb_common as rb
import rb_materials as RM
import rb_spec as S
from mod_rwall_geo import MB, TAU, catmull, rotz, rotx, roty, look_matrix

PI = math.pi

# direction (world, degrees) the coat front faces and the hooks' yaw
COAT_FRONT_DEG = 228.7
HOOK_Z = 1.58            # height of the hook arms above the floor (before scaling by stand height)
HOOK_LEN = 0.17


def stand_h():
    return S.COAT_STAND.get("h", 1.85)


def build_stand(col):
    CS = S.COAT_STAND
    H = stand_h()
    k = H / 1.85
    wood = RM.get("wood_walnut_varnished")
    iron = RM.get("iron_cast_black")
    brass = RM.get("brass_aged")
    root = rb.empty("rwall/coat_stand", col, (CS["cx"], CS["cy"], 0.0), (0, 0, 0), 1.0, "PLAIN_AXES", 0.12)
    mb = MB("rwall/coat_stand_wood", [wood, brass])
    z = lambda v: v * k
    # ---- turned pole (profile radius, z)
    prof = [(0.0, z(0.060)), (0.038, z(0.060)), (0.044, z(0.066)), (0.040, z(0.078)), (0.030, z(0.092)), (0.022, z(0.105)), (0.0185, z(0.125)), (0.0165, z(0.17)),
            (0.0165, z(0.60)), (0.0215, z(0.612)), (0.0215, z(0.632)), (0.0165, z(0.645)),                          # ring turning
            (0.0165, z(0.98)), (0.0205, z(0.995)), (0.0225, z(1.012)), (0.0205, z(1.03)), (0.0165, z(1.045)),    # bead
            (0.0160, z(1.20)), (0.0155, z(1.46)), (0.0185, z(1.50)), (0.0265, z(1.535)), (0.0330, z(1.575)), (0.0345, z(1.615)),   # hook block
            (0.0310, z(1.655)), (0.0220, z(1.690)), (0.0150, z(1.712)), (0.0150, z(1.725)),                       # neck
            (0.0235, z(1.737)), (0.0245, z(1.752)), (0.0185, z(1.765)), (0.0140, z(1.775)),                       # ring bead
            (0.0200, z(1.790)), (0.0290, z(1.812)), (0.0315, z(1.828)), (0.0270, z(1.843)), (0.0160, z(1.852)), (0.0, z(1.857))]
    mb.lathe(prof, 56, 0, True)
    # ---- three splayed legs with ball feet (base)
    for j in range(3):
        a = TAU * j / 3 + math.radians(15)
        d = V((math.cos(a), math.sin(a), 0))
        pts = [V((0, 0, z(0.12))) + d * 0.02, d * 0.10 + V((0, 0, z(0.118))), d * 0.19 + V((0, 0, z(0.085))), d * 0.265 + V((0, 0, z(0.050))), d * 0.30 + V((0, 0, z(0.036)))]
        path = catmull(pts, 8)
        mb.tube(path, lambda t: 0.0155 - 0.0045 * t, 12, 0, True, False, "round", up_hint=V((0, 0, 1)), ellipse=(0.75, 1.0))
        mb.sphere(V((0.305 * d.x, 0.305 * d.y, 0.0335)), 0.0335, 22, 14, 0, True)
    # ---- four curved hooks with ball ends
    for j in range(4):
        a = math.radians(COAT_FRONT_DEG) + j * PI / 2
        d = V((math.cos(a), math.sin(a), 0))
        z0 = z(HOOK_Z)
        pts = [V((0, 0, z0)) + d * 0.03,
               V((0, 0, z0 - 0.004)) + d * 0.075,
               V((0, 0, z0 + 0.002)) + d * (HOOK_LEN * 0.80),
               V((0, 0, z0 + 0.030)) + d * HOOK_LEN,
               V((0, 0, z0 + 0.070)) + d * (HOOK_LEN - 0.004)]
        path = catmull(pts, 8)
        mb.tube(path, lambda t: 0.0100 - 0.0016 * t, 12, 0, True, False, "round", up_hint=V((0, 0, 1)))
        mb.sphere(path[-1] + V((0, 0, 0.006)), 0.0125, 16, 10, 0, True)
        # collar ring where the hook leaves the block
        mb.lathe([(0.0, -0.004), (0.0135, -0.004), (0.0135, 0.004), (0.0, 0.004)], 14, 0, True,
                 xf=Matrix.Translation(V((0, 0, z0)) + d * 0.034) @ look_matrix((0, 0, 0), d))
    ob = mb.build(col, "rwall/coat_stand_wood", bevel=0.0, shade=45, parent=root)
    return root, [ob]


def hook_tip(j=0):
    """World position of the tip of hook j (0 = the coat hook), and its outward direction."""
    CS = S.COAT_STAND
    k = stand_h() / 1.85
    a = math.radians(COAT_FRONT_DEG) + j * PI / 2
    d = V((math.cos(a), math.sin(a), 0))
    p = V((CS["cx"], CS["cy"], HOOK_Z * k)) + d * HOOK_LEN * 0.82
    return p, d


# ----------------------------------------------------------------------------------------------------- hat
def build_hat(col, loc, yaw, tilt=(0.0, 0.0), name="rwall/fedora"):
    """Black felt fedora. Local frame: +Z up, +Y = front of the hat.  loc = centre of the crown base (brim plane)."""
    felt = RM.get("felt_hat_black")
    leather = RM.get("leather_black_worn")
    silk = RM.get("silk_cord_gold")
    mb = MB(name, [felt, leather])
    rr = random.Random(77)
    NA = 72
    ch = 0.118                         # crown height
    ax0, ay0 = 0.0925, 0.108            # crown base half axes (x across, y front-back)
    ax1, ay1 = 0.078, 0.094             # crown top half axes
    dent = 0.030                         # centre dent of the top
    pinch = 0.020
    brim_w = 0.064

    def crown_xy(th, t):
        """Crown wall section at height fraction t (0 base .. 1 top rim): (x, y) for angle th (0 = +X)."""
        ax = ax0 + (ax1 - ax0) * t
        ay = ay0 + (ay1 - ay0) * t
        x, y = ax * math.cos(th), ay * math.sin(th)
        # front pinch ("teardrop"): squeeze x for y > 0 towards the top
        if y > 0:
            f = (y / ay) ** 2
            x *= 1.0 - (pinch / ax) * 2.0 * f * t * 1.6
        else:
            x *= 1.0 + 0.04 * t
        return x, y

    rings = []
    # --- crown top (from centre outward), rim of the crown top, wall down to the base
    # top surface: concentric rings from the centre; dent = depression along Y (across x)
    n_top = 7
    for i in range(1, n_top + 1):
        s = i / n_top
        ring = []
        for k in range(NA):
            th = TAU * k / NA
            x, y = crown_xy(th, 1.0)
            xx, yy = x * s, y * s
            # dent: z lowered near the x = 0 centre line, stronger toward the middle
            prof_x = math.exp(-(xx / (0.040)) ** 2)
            z = ch + 0.0045 * (1 - s) ** 2 - dent * prof_x * (0.55 + 0.45 * s) * (1.0 - 0.25 * (yy / ay1) ** 2)
            # soft rounded transition at the rim
            z -= 0.006 * (s ** 6)
            ring.append(V((xx, yy, z)))
        rings.append(ring)
    # rim roll (top edge of crown wall)
    for (tt, dz, sh) in ((1.0, -0.006, 0.985), (1.0, -0.014, 1.0)):
        ring = []
        for k in range(NA):
            th = TAU * k / NA
            x, y = crown_xy(th, tt)
            ring.append(V((x * sh, y * sh, ch + dz)))
        rings.append(ring)
    # wall
    nw = 12
    for j in range(1, nw + 1):
        t = 1.0 - j / nw
        ring = []
        for k in range(NA):
            th = TAU * k / NA
            x, y = crown_xy(th, t)
            ring.append(V((x, y, ch * t + 0.0)))
        rings.append(ring)
    # --- brim: from crown base outward; z curls: front down, back up, sides up a bit
    def brim_z(th, u):
        # u in [0,1] across the brim; th = angle (0 = +X); front is th = +90
        sf = math.sin(th)
        curl = (-0.020 * max(sf, 0) ** 1.3 + 0.026 * max(-sf, 0) ** 1.2 + 0.010 * abs(math.cos(th)) ** 1.5)
        return curl * (u ** 1.6) + 0.002 * (1 - u)
    nb = 8
    for j in range(1, nb + 1):
        u = j / nb
        ring = []
        for k in range(NA):
            th = TAU * k / NA
            x, y = crown_xy(th, 0.0)
            bw = brim_w * (1.06 if math.sin(th) > 0 else 0.96) * (1 + 0.05 * math.cos(2 * th))
            # offset outward along the radial direction of the section
            nx, ny = x / ax0, y / ay0
            ln = math.hypot(nx, ny)
            nx, ny = nx / ln, ny / ln
            ring.append(V((x + nx * bw * u, y + ny * bw * u, brim_z(th, u))))
        rings.append(ring)
    # brim edge roll (rounded bound edge)
    last = rings[-1]
    edge2 = []
    for k in range(NA):
        p = last[k]
        edge2.append(V((p.x * 0.999, p.y * 0.999, p.z - 0.0022)))
    rings.append(edge2)
    # build as a single sheet (outer), then solidify by a second inner shell
    outer = rings
    fs = mb.loft(outer, True, 0, True, flip=True)
    # the crown top centre is a pole: close it
    c0 = mb.vert(V((0, 0, outer[0][0].z)))
    # (the first ring is at s=1/7 -> small hole; close it with a fan)
    first = [mb.vert(p) for p in outer[0]]
    # inner shell: offset along -normal by thickness via python approx (move rings toward the axis / up by 2.5mm)
    th_ = 0.0028
    inner = []
    for ring in outer:
        inner.append([V((p.x * 0.998, p.y * 0.998, p.z - th_)) for p in ring])
    # not a real offset; the hat is thin felt: use a Solidify modifier instead (below), drop `inner`
    # fan for the top hole
    for k in range(NA):
        mb.face([first[k], first[(k + 1) % NA], c0], 0, True)
    ob = mb.build(col, name, loc=(0, 0, 0), bevel=0.0, shade=0, weld=1e-6)
    # solidify (felt thickness) + subdivision for smooth crown
    sd = ob.modifiers.new("Solidify", "SOLIDIFY")
    sd.thickness = 0.0032
    sd.offset = -1.0
    sd.use_even_offset = True
    rb.add_subsurf(ob, 1, 1)
    rb.apply_modifiers(ob)
    for p in ob.data.polygons:
        p.use_smooth = True
    # ---- hat band (ribbon) and bow
    band = MB(name + "_band", [leather, felt])
    zb0, zb1 = 0.008, 0.040
    rb_rings = []
    for z_ in (zb0, zb0 + 0.004, zb1 - 0.004, zb1):
        ring = []
        for k in range(NA):
            th = TAU * k / NA
            t = z_ / ch
            x, y = crown_xy(th, t)
            ln = math.hypot(x / (ax0 + (ax1 - ax0) * t), y / (ay0 + (ay1 - ay0) * t))
            grow = 0.0022 if z_ in (zb0 + 0.004, zb1 - 0.004) else 0.0006
            ring.append(V((x + (x / max(abs(x) + abs(y), 1e-6)) * grow, y + (y / max(abs(x) + abs(y), 1e-6)) * grow, z_)))
        rb_rings.append(ring)
    band.loft(rb_rings, True, 0, True, cap0=False)
    # small bow at the right side
    for sgn in (-1, 1):
        band.tube([V((0.088, -0.02, 0.026)), V((0.093, -0.02 + sgn * 0.016, 0.026 + 0.004)), V((0.091, -0.02 + sgn * 0.030, 0.026 - 0.002))], 0.0042, 8, 0, True, "round", "round")
    band.sphere(V((0.0925, -0.02, 0.026)), 0.0072, 10, 6, 0, True)
    bo = band.build(col, name + "_band", bevel=0.0, shade=60)
    # place both: group under an empty
    grp = rb.empty(name + "_group", col, loc, (tilt[0], tilt[1], yaw), 1.0, "PLAIN_AXES", 0.06)
    ob.parent = grp
    bo.parent = grp
    return grp, [ob, bo]


# ----------------------------------------------------------------------------------------------------- cane
def build_cane(col):
    C = S.CANE
    wood = None
    mat = bpy.data.materials.get("XIII/rwall_cane_wood")
    if mat is None:
        mat = bpy.data.materials.new("XIII/rwall_cane_wood")
        mat.use_nodes = True
        nt = mat.node_tree
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        bs = nt.nodes.new("ShaderNodeBsdfPrincipled")
        tc = nt.nodes.new("ShaderNodeTexCoord")
        mp = nt.nodes.new("ShaderNodeMapping")
        mp.inputs["Scale"].default_value = (30.0, 30.0, 11.0)
        nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
        wave = nt.nodes.new("ShaderNodeTexWave")
        wave.wave_type = "BANDS"
        wave.bands_direction = "Z"
        wave.inputs["Scale"].default_value = 1.0
        wave.inputs["Distortion"].default_value = 4.0
        wave.inputs["Detail"].default_value = 3.0
        nt.links.new(mp.outputs["Vector"], wave.inputs["Vector"])
        ramp = nt.nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].position = 0.25
        ramp.color_ramp.elements[0].color = (0.020, 0.0085, 0.0030, 1)
        ramp.color_ramp.elements[1].position = 0.75
        ramp.color_ramp.elements[1].color = (0.115, 0.058, 0.014, 1)
        nt.links.new(wave.outputs["Fac"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], bs.inputs["Base Color"])
        bs.inputs["Roughness"].default_value = 0.38
        bs.inputs["Coat Weight"].default_value = 0.35
        bs.inputs["Coat Roughness"].default_value = 0.25
        nt.links.new(bs.outputs["BSDF"], out.inputs["Surface"])
    brass = RM.get("brass_aged")
    mb = MB("rwall/cane", [mat, brass])
    rr = random.Random(5)
    L = 0.93
    lean = V((0.115, 0.045, 0.0))                  # horizontal drift foot -> top (towards the R wall)
    n = 60
    pts = []
    for i in range(n + 1):
        t = i / n
        wob = V((math.sin(t * 9.0 + 0.7) * 0.0035 + math.sin(t * 23.0) * 0.0012, math.sin(t * 7.0 + 2.0) * 0.003, 0.0))
        pts.append(V((C["cx"], C["cy"], 0.012)) + lean * t + V((0, 0, (L - 0.012) * t)) + wob)
    # nodes: radius bumps
    nodes = [0.07, 0.17, 0.27, 0.36, 0.47, 0.58, 0.69, 0.80, 0.9]

    def rad(t):
        r = 0.0092 - 0.0016 * t
        for nt_ in nodes:
            r += 0.0016 * math.exp(-((t - nt_) / 0.012) ** 2)
        return r
    mb.tube(pts, rad, 12, 0, True, True, "round" if False else True)
    # crook: semicircle from the top of the shaft, bending toward +X (the wall)
    top = pts[-1]
    t_dir = (pts[-1] - pts[-3]).normalized()
    Rc = 0.043
    crook = []
    side = V((1, 0, 0))
    side = (side - t_dir * side.dot(t_dir)).normalized()
    for i in range(0, 25):
        a = PI * i / 24
        crook.append(top + t_dir * (Rc * math.sin(a)) + side * (Rc * (1 - math.cos(a))))
    mb.tube(crook, lambda t: 0.0085 - 0.0010 * t, 12, 0, True, False, "round")
    # brass ferrule at the foot, collar below the crook, and a thin ring at mid height
    foot = pts[0]
    d0 = (pts[3] - pts[0]).normalized()
    mb.tube([foot + V((0, 0, -0.012)), foot + d0 * 0.034], 0.0108, 14, 1, True, True)
    mb.sphere(foot + V((0, 0, -0.012)), 0.0108, 12, 6, 1, True, scale=(1, 1, 0.5))
    ct = pts[int(0.945 * n)]
    mb.tube([ct - t_dir * 0.014, ct + t_dir * 0.014], 0.0118, 14, 1, True, True)
    ob = mb.build(col, "rwall/cane", bevel=0.0, shade=50)
    return ob
