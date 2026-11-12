"""mod_table_parts.py - geometry builders for the oval poker table (all coordinates in the TABLE frame:
origin = floor centre under the table, +X = long axis, +Y = short axis, z up).

Layout (see notes/table.md):
  rim        42 hand-fitted wooden segments (each its own object: grain along the segment, own tint), brass bead + studs
  apron      cove moulding + panelled apron (continuous ring sweep) + 12 vertical frame stiles
  blocks     6 corner blocks with an inset panel, 6 turned & fluted legs under them (melon bulb), brass ferrules
  pedestal   reeded central column, torus ring, trumpet base, diamond plinth, 4 scroll feet
  felt       baize slab (polar grid, subtly pillowed, never above S.TABLE['h']) + brass inlay line 6.5 cm inside the rim
  board      plate under the felt, underside beams
"""
import math
import bmesh
import rb_spec as S
import mod_table_prof as PR
from mod_table_geo import MB, EPath, loft, TAU, smoothstep, fbm, vnoise

T = S.TABLE
A, B, H = T["a"], T["b"], T["h"]
PR.set_height(H)

RIM_W = PR.RIM_W
LEG_ANGLES = [45.0 + 60.0 * k for k in range(6)]        # parametric angle of each corner block / leg (between the chairs)
U_BLK0, U_BLK1 = -0.128, -0.028                          # corner block radial extent (offset from the outer ellipse)
U_FIELD_BLK = -0.031                                     # recessed field plane of the block
U_LEG = -0.083                                           # leg axis offset
BLOCK_W = 0.130
INNER_D = -(RIM_W - 0.0005)                              # boundary of felt / board = just inside the rim solid
INLAY_D = -(RIM_W + 0.065)                               # brass inlay line, 6.5 cm inside the rim
BOARD_TOP = H - 0.0030
PLINTH = 0.370                                           # across flats of the diamond plinth
PLINTH_H = 0.182


def rot_for(nx, ny):
    """rotation about Z that turns local +Y onto the horizontal direction (nx, ny)"""
    return math.atan2(-nx, ny)


# ============================================================================================ small primitives
def add_box(mb, center, size, rot_z=0.0, bevel=0.0012, mat=0, seg=1):
    """chamfered box (size = full extents along local x, y, z), rotated about Z, centre in table coordinates"""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co.x *= size[0]
        v.co.y *= size[1]
        v.co.z *= size[2]
    if bevel > 0:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=seg, affect='EDGES')
    bm.verts.index_update()
    c, s = math.cos(rot_z), math.sin(rot_z)
    base = len(mb.v)
    for v in bm.verts:
        x, y, z = v.co
        mb.v.append((center[0] + c * x - s * y, center[1] + s * x + c * y, center[2] + z))
    for f in bm.faces:
        mb.f.append(tuple(base + v.index for v in f.verts))
        mb.m.append(mat)
    bm.free()


def add_dome(mb, c, n, r, h, mat=0, seg=12):
    """flattened dome (stud) standing on a wall: base centre c, outward horizontal normal n=(nx,ny)"""
    nx, ny = n
    tx, ty = -ny, nx
    base = len(mb.v)
    thetas = [0.0, math.radians(30), math.radians(58), math.radians(78)]
    for th in thetas:
        rho = r * math.cos(th)
        a = h * math.sin(th)
        for j in range(seg):
            ang = TAU * j / seg
            mb.v.append((c[0] + nx * a + tx * rho * math.cos(ang), c[1] + ny * a + ty * rho * math.cos(ang),
                         c[2] + rho * math.sin(ang)))
    ap = len(mb.v)
    mb.v.append((c[0] + nx * h, c[1] + ny * h, c[2]))
    for k in range(len(thetas) - 1):
        for j in range(seg):
            j2 = (j + 1) % seg
            mb.f.append((base + k * seg + j, base + k * seg + j2, base + (k + 1) * seg + j2, base + (k + 1) * seg + j))
            mb.m.append(mat)
    last = base + (len(thetas) - 1) * seg
    for j in range(seg):
        mb.f.append((last + j, last + (j + 1) % seg, ap))
        mb.m.append(mat)
    mb.f.append(tuple(base + j for j in range(seg)))
    mb.m.append(mat)


def turned(mb, prof, pmats, center, n_flute, u_list, zones, rot0=0.0, mat_map=None):
    """Surface of revolution from prof [(r, z)...] (r=0 end points are dropped and capped).
    The angular sampling is n_flute periods of u_list (u in [-1, 1) across a period, groove/flute centre at u = 0, arris at
    |u| = 1).  zones = [dict(g=fn(u)->0..1 depth shape, amp=metres, span=(z0, z1), runout=m)]: each zone carves its shape
    into the radius while z is inside its span (smooth run-outs)."""
    cx, cy = center
    thetas, us = [], []
    for k in range(n_flute):
        for u in u_list:
            thetas.append(rot0 + TAU * (k + 0.5 + u * 0.5) / n_flute)
            us.append(u)
    cosv = [math.cos(t) for t in thetas]
    sinv = [math.sin(t) for t in thetas]
    zg = [[zn["g"](u) for u in us] for zn in zones]
    rows, rm = [], []
    nth = len(thetas)
    for i, (r, z) in enumerate(prof):
        if r < 1e-7:
            continue
        amps = []
        for zn in zones:
            z0, z1 = zn["span"]
            ro = zn.get("runout", 0.02)
            amps.append(zn["amp"] * smoothstep(z0, z0 + ro, z) * (1.0 - smoothstep(z1 - ro, z1, z)))
        if any(a > 1e-6 for a in amps):
            d = [sum(amps[q] * zg[q][j] for q in range(len(zones))) for j in range(nth)]
            rows.append([(cx + (r - d[j]) * cosv[j], cy + (r - d[j]) * sinv[j], z) for j in range(nth)])
        else:
            rows.append([(cx + r * cosv[j], cy + r * sinv[j], z) for j in range(nth)])
        rm.append(mat_map[pmats[i]] if mat_map else 0)
    loft(mb, rows, closed_cols=True, closed_rows=False, row_mats=rm[:-1], cap0=True, cap1=True, cap_mat=0)
    mb.m[-2] = rm[0]
    mb.m[-1] = rm[-1]


# ============================================================================================ RIM
def build_rim_segments(rnd, nseg=42):
    """-> (list of dict(mb, centre, ang, name), joints) ; each mb is in TABLE coordinates (convert to local afterwards)."""
    prof, pm = PR.rim_profile()
    us = [p[0] for p in prof]
    zs = [p[1] for p in prof]
    cu, cz = 0.5 * (min(us) + max(us)), 0.5 * (min(zs) + max(zs))
    eu, ez = max(us) - min(us), max(zs) - min(zs)
    path = EPath(A, B, 0.0)
    L = path.L
    off = rnd.uniform(0.0, L / nseg)
    J = [off + (i + rnd.uniform(-0.2, 0.2)) * L / nseg for i in range(nseg)]
    skews = [rnd.uniform(-0.22, 0.22) for _ in range(nseg)]
    edge_idx = [j for j, (u, z) in enumerate(prof)
                if (u > -0.022 and z > PR.RIM_OUT_TOP - 0.021) or (u < -RIM_W + 0.006 and z > PR.RIM_IN_TOP - 0.006)]
    gap, bev, dl = 0.00035, 0.0012, 0.0009
    su, sz = (eu - 2 * dl) / eu, (ez - 2 * dl) / ez
    segs, joints = [], []
    for i in range(nseg):
        mb = MB()
        s0 = J[i] + gap
        s1 = (J[(i + 1) % nseg] + (L if i == nseg - 1 else 0.0)) - gap
        length = s1 - s0
        nmid = max(2, int(round(length / 0.021)))
        sv = [s0, s0 + bev] + [s0 + bev + (length - 2 * bev) * k / nmid for k in range(1, nmid)] + [s1 - bev, s1]
        k0, k1 = skews[i], skews[(i + 1) % nseg]
        dz_a = rnd.gauss(0.0, 0.00035)
        dz_b = dz_a + rnd.gauss(0.0, 0.00045)
        if rnd.random() < 0.10:                                  # a loose / heaved segment
            dz_a += rnd.uniform(0.0006, 0.0016)
            dz_b += rnd.uniform(-0.0004, 0.0012)
        du = rnd.gauss(0.0, 0.00025)
        seed = rnd.randrange(1000)
        rows = []
        for k, s in enumerate(sv):
            f = (s - s0) / length
            end = (k == 0 or k == len(sv) - 1)
            row = []
            for j, (u, z) in enumerate(prof):
                if end:
                    u = cu + (u - cu) * su
                    z = cz + (z - cz) * sz
                zz = z + dz_a + (dz_b - dz_a) * f
                uu = u + du
                if j in edge_idx and not end:
                    zz += 0.0006 * (fbm(s * 55.0, j * 0.37, seed, 2) - 0.5) * 2.0
                    uu += 0.0003 * (fbm(s * 41.0 + 7.0, j * 0.51, seed + 3, 2) - 0.5) * 2.0
                shift = (k0 * (1 - f) + k1 * f) * u
                (x, y), _n = path.at_s(s + shift, uu)
                row.append((x, y, zz))
            rows.append(row)
        loft(mb, rows, closed_cols=True, closed_rows=False, col_mats=list(pm), cap0=True, cap1=True, cap_mat=0)
        smid = 0.5 * (s0 + s1)
        (mx, my), (mnx, mny) = path.at_s(smid, -RIM_W / 2)
        tx, ty = -mny, mnx
        segs.append(dict(mb=mb, centre=(mx, my), ang=math.atan2(ty, tx), name="table/rim_%02d" % i))
        (jx, jy), (jnx, jny) = path.at_s(J[i], 0.0)
        joints.append((J[i], jx, jy, jnx, jny))
    return segs, joints


def localize(mb, centre, ang):
    """TABLE coordinates -> segment frame (origin at centre.xy, z unchanged, local +X along ang)"""
    c, s = math.cos(-ang), math.sin(-ang)
    cx, cy = centre
    mb.transform(lambda p: ((p[0] - cx) * c - (p[1] - cy) * s, (p[0] - cx) * s + (p[1] - cy) * c, p[2]))


def build_studs(rnd, joints, mat=0):
    mb = MB()
    zc = PR.RIM_OUT_TOP - 0.0125
    for k, (s, x, y, nx, ny) in enumerate(joints):
        if rnd.random() < 0.05:                                  # a stud has fallen out
            continue
        r = 0.0026 + rnd.uniform(-0.0002, 0.0002)
        dz = rnd.uniform(-0.0006, 0.0006)
        add_dome(mb, (x - nx * 0.0002, y - ny * 0.0002, zc + dz), (nx, ny), r, 0.0017 + rnd.uniform(-0.0002, 0.0003), mat)
    return mb


# ============================================================================================ APRON + blocks
def build_apron(path, i_wood=0, i_brass=1):
    mb = MB()
    prof, pm = PR.apron_profile()
    n = int(path.L / 0.02)
    rows = []
    for i in range(n):
        s = path.L * i / n
        row = []
        for (u, z) in prof:
            (x, y), _ = path.at_s(s, u)
            row.append((x, y, z))
        rows.append(row)
    cm = [i_wood if m == 0 else i_brass for m in pm]
    loft(mb, rows, closed_cols=True, closed_rows=True, col_mats=cm)
    return mb


def block_frames(path):
    """[(t, s, (x,y), (nx,ny))] for each corner block (position on the outer ellipse)"""
    out = []
    for deg in LEG_ANGLES:
        t = math.radians(deg)
        s = path.s_of_t(t)
        (x, y), (nx, ny) = path.at_s(s, 0.0)
        out.append((t, s, (x, y), (nx, ny)))
    return out


def build_blocks(path, frames, mat=0):
    mb = MB()
    z0, z1 = PR.BLOCK_BOT, PR.BAND_BOT
    top_h, bot_h, side_w = 0.020, 0.034, 0.030
    for t, s, (x, y), (nx, ny) in frames:
        rz = rot_for(nx, ny)
        tx, ty = -ny, nx

        def at(u):
            return (x + nx * u, y + ny * u)
        # body (recessed field plane)
        ub0, ub1 = U_BLK0, U_FIELD_BLK
        cxy = at(0.5 * (ub0 + ub1))
        add_box(mb, (cxy[0], cxy[1], 0.5 * (z0 + z1)), (BLOCK_W, ub1 - ub0, z1 - z0), rz, 0.0014, mat)
        # frame strips (3 mm proud of the field)
        us0, us1 = U_FIELD_BLK - 0.0015, U_BLK1
        cu = 0.5 * (us0 + us1)
        du = us1 - us0
        c = at(cu)
        add_box(mb, (c[0], c[1], z1 - top_h / 2), (BLOCK_W, du, top_h), rz, 0.0011, mat)        # top
        add_box(mb, (c[0], c[1], z0 + bot_h / 2), (BLOCK_W, du, bot_h), rz, 0.0011, mat)        # bottom
        hh = (z1 - top_h) - (z0 + bot_h)
        zc = (z1 - top_h + z0 + bot_h) / 2
        for sgn in (-1, 1):
            off = sgn * (BLOCK_W / 2 - side_w / 2)
            add_box(mb, (c[0] + tx * off, c[1] + ty * off, zc), (side_w, du, hh), rz, 0.0011, mat)
        # slim bead around the recessed field
        inner_w = BLOCK_W - 2 * side_w
        cb = at(U_FIELD_BLK + 0.0006)
        add_box(mb, (cb[0], cb[1], z0 + bot_h + 0.0015), (inner_w, 0.0030, 0.0030), rz, 0.0006, mat)
        add_box(mb, (cb[0], cb[1], z1 - top_h - 0.0015), (inner_w, 0.0030, 0.0030), rz, 0.0006, mat)
        for sgn in (-1, 1):
            off = sgn * (inner_w / 2 - 0.0015)
            add_box(mb, (cb[0] + tx * off, cb[1] + ty * off, zc), (0.0030, 0.0030, hh - 0.006), rz, 0.0006, mat)
    return mb


def build_stiles(path, frames, mat=0):
    """vertical frame stiles of the apron panels, 16 mm from each block edge"""
    mb = MB()
    zlo = PR.APRON_BOT + 0.020
    zhi = PR.BAND_BOT - 0.014
    for t, s, (x, y), (nx, ny) in frames:
        for sgn in (-1, 1):
            ss = s + sgn * (BLOCK_W / 2 + 0.016)
            (px, py), (qx, qy) = path.at_s(ss, -0.0403)
            add_box(mb, (px, py, 0.5 * (zlo + zhi)), (0.0085, 0.0075, zhi - zlo), rot_for(qx, qy), 0.0014, mat)
    return mb


# ============================================================================================ LEGS
def build_legs(rnd, frames, mat_wood, mat_brass):
    mb = MB()
    prof, pm, fl, lobes = PR.leg_profile()
    prof, pm = PR.resample(prof, 0.0042, pm)
    zones = [
        dict(g=lambda u: max(0.0, 1.0 - (u / 0.8) ** 2) if abs(u) < 0.8 else 0.0, amp=0.0024, span=fl, runout=0.022),
        dict(g=lambda u: max(0.0, 1.0 - ((1.0 - abs(u)) / 0.12) ** 2), amp=0.0020, span=lobes, runout=0.012),   # melon creases
    ]
    for t, s, (x, y), (nx, ny) in frames:
        cxy = (x + nx * U_LEG, y + ny * U_LEG)
        turned(mb, prof, pm, cxy, 10, [-1.0, -0.9, -0.8, -0.55, -0.28, 0.0, 0.28, 0.55, 0.8, 0.9], zones,
               rot0=rnd.uniform(0, TAU), mat_map={0: mat_wood, 1: mat_wood, 2: mat_brass})
    return mb


# ============================================================================================ PEDESTAL
def build_pedestal(mat_wood=0, mat_brass=1):
    mb = MB()
    prof, pm, fl = PR.pedestal_profile()
    prof, pm = PR.resample(prof, 0.0055, pm)
    zones = [dict(g=lambda u: max(0.0, 1.0 - (u / 0.4) ** 2) if abs(u) < 0.4 else 0.0, amp=0.0030, span=fl, runout=0.018)]
    turned(mb, prof, pm, (0.0, 0.0), 28, [-1.0, -0.7, -0.38, -0.18, 0.0, 0.18, 0.38, 0.7], zones,
           rot0=0.1, mat_map={0: mat_wood, 1: mat_wood, 2: mat_brass})
    return mb


def build_plinth_and_feet(rnd, mat=0, mat_brass=1):
    mb = MB()
    # diamond plinth (faces look along the diagonals, where the feet leave it) + slim base moulding
    add_box(mb, (0, 0, PLINTH_H / 2), (PLINTH, PLINTH, PLINTH_H), math.radians(45.0), 0.012, mat, seg=2)
    add_box(mb, (0, 0, 0.0115), (PLINTH + 0.028, PLINTH + 0.028, 0.023), math.radians(45.0), 0.006, mat, seg=1)
    for k in range(4):
        phi = math.radians(45.0 + 90.0 * k)
        build_foot(mb, phi, mat, mat_brass, rnd)
    return mb


def build_foot(mb, phi, mat, mat_brass, rnd):
    dx, dy = math.cos(phi), math.sin(phi)
    px, py = -dy, dx
    x0, x1 = 0.10, 0.540
    n = 36
    z_hub, z_tip = PLINTH_H - 0.004, 0.050
    ch = 0.0105
    sb0, sb1 = 0.0060, 0.0042                                   # brass line offsets from the chamfer edge
    rows = []
    for i in range(n + 1):
        f = i / n
        x = x0 + (x1 - x0) * f
        ff = max(0.0, (x - PLINTH / 2) / (x1 - PLINTH / 2))
        zt = z_tip + (z_hub - z_tip) * (1.0 - ff) ** 1.7
        zbt = 0.0006 + 0.0045 * smoothstep(0.80, 1.0, f)
        w = 0.092 - 0.030 * smoothstep(0.1, 1.0, f) ** 0.8
        sect = [(-w, zbt), (w, zbt), (w, zt - ch), (w - ch, zt), (w - ch - sb1, zt), (w - ch - sb0, zt),
                (-w + ch + sb0, zt), (-w + ch + sb1, zt), (-w + ch, zt), (-w, zt - ch)]
        rows.append([(dx * x + px * u, dy * x + py * u, z) for u, z in sect])
    cm = [mat, mat, mat, mat, mat_brass, mat, mat_brass, mat, mat, mat]
    loft(mb, rows, closed_cols=True, closed_rows=False, col_mats=cm, cap0=True, cap1=True, cap_mat=mat)
    # scroll (volute) at the toe: horizontal roll across the end + two bosses with a brass rosette
    xr = x1 - 0.006
    zr = 0.027
    rr = 0.026
    wl = 0.062 + 0.004
    seg = 24
    rr_rows = []
    for u in (-wl, wl):
        rr_rows.append([(dx * (xr + rr * math.cos(TAU * j / seg)) + px * u, dy * (xr + rr * math.cos(TAU * j / seg)) + py * u,
                         zr + rr * math.sin(TAU * j / seg)) for j in range(seg)])
    loft(mb, rr_rows, closed_cols=True, closed_rows=False, mat=mat, cap0=True, cap1=True, cap_mat=mat)
    for sgn in (-1, 1):
        for (u0, u1, rb, mm) in ((sgn * wl, sgn * (wl + 0.004), rr * 0.82, mat), (sgn * (wl + 0.004), sgn * (wl + 0.0058), rr * 0.45, mat_brass)):
            rows2 = []
            for u in (u0, u1):
                rows2.append([(dx * (xr + rb * math.cos(TAU * j / seg)) + px * u, dy * (xr + rb * math.cos(TAU * j / seg)) + py * u,
                               zr + rb * math.sin(TAU * j / seg)) for j in range(seg)])
            loft(mb, rows2, closed_cols=True, closed_rows=False, mat=mm, cap0=True, cap1=True, cap_mat=mm)


# ============================================================================================ UNDERSIDE
def build_board(mat=0):
    mb = MB()
    pth = EPath(A, B, INNER_D)
    n = 360
    top = []
    bot = []
    for i in range(n):
        (x, y), _ = pth.at_s(pth.L * i / n)
        top.append((x, y, BOARD_TOP))
        bot.append((x, y, PR.RIM_BOT))
    loft(mb, [bot, top], closed_cols=True, closed_rows=False, mat=mat, cap0=True, cap1=True, cap_mat=mat)
    return mb


def build_beams(frames, mat=0):
    mb = MB()
    zt = PR.RIM_BOT
    for t, s, (x, y), (nx, ny) in frames:
        cx = x + nx * (0.5 * (U_BLK0 + U_FIELD_BLK))
        cy = y + ny * (0.5 * (U_BLK0 + U_FIELD_BLK))
        d = math.hypot(cx, cy)
        r0 = 0.15
        L = d - r0 - 0.02
        mx, my = cx / d * (r0 + L / 2), cy / d * (r0 + L / 2)
        add_box(mb, (mx, my, zt - 0.031), (L, 0.074, 0.062), math.atan2(cy, cx), 0.0020, mat)
    return mb


# ============================================================================================ FELT
def felt_z(x, y):
    """height of the felt surface relative to H  (<= 0 everywhere: nothing lying at z=H is buried)"""
    ai, bi = A + INNER_D, B + INNER_D
    rho = math.hypot(x / ai, y / bi)
    z = -0.0010
    z -= 0.0016 * smoothstep(0.50, 1.0, rho)                                  # padding sags toward the rim
    z += 0.00080 * (fbm(x * 2.1 + 11.3, y * 2.1 - 3.1, 5, 3) - 0.5) * 2.0     # soft pillows (~45 cm)
    z += 0.00040 * (fbm(x * 7.0 - 5.0, y * 7.0 + 2.0, 9, 2) - 0.5) * 2.0      # lumps (~15 cm)
    for (dx, dy, rr, dd) in _DIMPLES:                                         # pressed dimples where heavy things stood
        q = ((x - dx) ** 2 + (y - dy) ** 2) / (rr * rr)
        if q < 9.0:
            z -= dd * math.exp(-q)
    for (cx0, cy0, ux, uy, ln, w, hh) in _CREASES:                            # tight creases (stretched felt)
        rx, ry = x - cx0, y - cy0
        a = rx * ux + ry * uy
        b = -rx * uy + ry * ux
        if -0.02 < a < ln:
            m = smoothstep(0.0, 0.05, a) * (1.0 - smoothstep(ln - 0.08, ln, a))
            z += hh * m * math.exp(-(b * b) / (w * w))
    return min(z, 0.0)


_DIMPLES = []
_CREASES = []


def init_felt_detail(rnd):
    _DIMPLES.clear()
    _CREASES.clear()
    ai, bi = A + INNER_D, B + INNER_D
    for _ in range(9):
        a = rnd.uniform(0, TAU)
        k = rnd.uniform(0.15, 0.80)
        _DIMPLES.append((ai * k * math.cos(a), bi * k * math.sin(a), rnd.uniform(0.035, 0.09), rnd.uniform(0.0004, 0.0011)))
    for _ in range(8):                                                          # creases radiate from the rim inwards
        a = rnd.uniform(0, TAU)
        sx, sy = ai * 0.98 * math.cos(a), bi * 0.98 * math.sin(a)
        d = math.hypot(sx, sy)
        ux, uy = -sx / d, -sy / d
        ang = rnd.uniform(-0.35, 0.35)
        ca, sa = math.cos(ang), math.sin(ang)
        _CREASES.append((sx, sy, ux * ca - uy * sa, ux * sa + uy * ca, rnd.uniform(0.12, 0.38), rnd.uniform(0.004, 0.009),
                         rnd.uniform(0.00025, 0.0006) * rnd.choice((-1, 1))))


def build_felt(mat=0, nt=432, nr=76):
    """polar grid on scaled copies of the inner boundary (bbox = the ellipse, as the felt shader expects)"""
    mb = MB()
    pth = EPath(A, B, INNER_D)
    bound = [pth.pt(TAU * i / nt) for i in range(nt)]
    mb.v.append((0.0, 0.0, H + felt_z(0.0, 0.0)))
    ring_start = []
    for j in range(1, nr + 1):
        sc = j / nr
        ring_start.append(len(mb.v))
        for (bx, by) in bound:
            x, y = bx * sc, by * sc
            mb.v.append((x, y, H + felt_z(x, y)))
    r1 = ring_start[0]
    for i in range(nt):
        mb.f.append((0, r1 + i, r1 + (i + 1) % nt))
        mb.m.append(mat)
    for j in range(nr - 1):
        a0, a1 = ring_start[j], ring_start[j + 1]
        for i in range(nt):
            i2 = (i + 1) % nt
            mb.f.append((a0 + i, a1 + i, a1 + i2, a0 + i2))
            mb.m.append(mat)
    return mb


# ============================================================================================ INLAY
def build_inlay(rnd, mat=0, width=0.0017):
    """thin brass line resting in the felt, 6.5 cm inside the rim, with a few worn-away gaps"""
    mb = MB()
    pth = EPath(A, B, INLAY_D)
    L = pth.L
    gaps = [(rnd.uniform(0, L), rnd.uniform(0.02, 0.13)) for _ in range(6)]
    cuts = sorted([(c - w / 2, c + w / 2) for c, w in gaps])
    runs = []
    pos = cuts[0][1]
    for i in range(1, len(cuts)):
        a, b = pos, cuts[i][0]
        if b - a > 0.02:
            runs.append((a, b))
        pos = max(pos, cuts[i][1])
    a, b = pos, cuts[0][0] + L
    if b - a > 0.02:
        runs.append((a, b))
    for (a, b) in runs:
        n = max(2, int((b - a) / 0.012))
        rows = []
        for k in range(n + 1):
            s = a + (b - a) * k / n
            (x, y), (nx, ny) = pth.at_s(s, 0.0)
            zf = H + felt_z(x, y)
            w = width * (0.85 + 0.3 * vnoise(s * 30.0, 3.3, 11))
            top = zf + 0.0005
            bot = zf - 0.0005
            sect = [(-w / 2, bot), (w / 2, bot), (w / 2, top - 0.0002), (w / 2 - 0.0002, top), (-w / 2 + 0.0002, top), (-w / 2, top - 0.0002)]
            rows.append([(x + nx * u, y + ny * u, z) for u, z in sect])
        loft(mb, rows, closed_cols=True, closed_rows=False, mat=mat, cap0=True, cap1=True, cap_mat=mat)
    return mb
