"""mod_shell_ceiling.py - ceiling plaster, stepped cornice (with dentil course), ceiling rose and hook ring.

Cornice profile (from the wall at the bottom up to the ceiling lip, see the photos: bead, flat teal fascia, ledge, dentil band,
bed moulding with ovolo, big hollow cove, top lip) is swept around the four walls with true mitres, 5 cm columns refined to 1 cm /
0.5 mm in the damaged spots (broken chunks, hair cracks), plus slow waviness.   Deepest point = S.CORNICE_DROP, projection = S.CORNICE_OUT.
Materials: 0 ceiling_plaster, 1 paint_wainscot (the lower, painted bands), 2 gilt_trim (thin bead at the bottom edge).
"""
import math
import bpy
import rb_spec as S
import rb_common as rb
import rb_materials as RM
from mod_shell_geo import MB, vnoise, vnoise1, fbm, seed_of, smoothstep, lerp

H = S.H
DROP = S.CORNICE_DROP
OUT = S.CORNICE_OUT
PLASTER, PAINT, GILT = 0, 1, 2


# ---------------------------------------------------------------------------------------------- profile
def _profile():
    """list of (d, t, material of the segment starting at this point); t = distance below the ceiling.
    From the wall at the bottom, round the bead, up the flat fascia, ledge with gilt fillet, dentil band face, bed moulding
    (soffit, face, ovolo, fillet), the hollow cove and the top lip against the ceiling."""
    k_d = OUT / 0.200
    k_t = DROP / 0.240
    pts = []

    def add(d, t, m):
        pts.append((d * k_d, t * k_t, m))

    add(0.000, 0.240, PAINT)
    add(0.012, 0.240, PAINT)
    for ph in (90, 45, 0, -45, -90):                       # half-round bead r = 5 mm
        a = math.radians(ph)
        add(0.012 + 0.005 * math.cos(a), 0.235 + 0.005 * math.sin(a), PAINT)
    add(0.036, 0.230, PAINT)                               # soffit under the fascia
    add(0.036, 0.172, PAINT)                               # broad flat fascia (teal)
    add(0.040, 0.172, GILT)                                # ledge out
    add(0.040, 0.169, PAINT)                               # thin gilt fillet
    add(0.030, 0.169, PAINT)                               # ledge top, back into the dentil band
    add(0.030, 0.126, PLASTER)                             # dentil band face
    add(0.072, 0.126, PLASTER)                             # soffit of the bed moulding
    add(0.072, 0.116, PLASTER)
    for ph in range(1, 5):                                 # ovolo
        a = math.radians(90.0 * ph / 4.0)
        add(0.072 + 0.012 * math.sin(a), 0.116 - 0.012 * (1 - math.cos(a)), PLASTER)
    add(0.084, 0.088, PLASTER)                             # fillet face below the cove
    for ph in range(1, 13):                                # hollow cove (elliptic quarter)
        a = math.radians(90.0 * ph / 12.0)
        add(0.186 - 0.102 * math.cos(a), 0.088 - 0.066 * math.sin(a), PLASTER)
    add(0.200, 0.022, PLASTER)
    add(0.200, 0.000, PLASTER)
    return pts


def _round_convex(pts, r, nseg=3):
    """round the convex vertices (left turns: the solid is on the left) of an open profile polyline by a quadratic arc of size r.
    pts = [(d, t, m)]  (m = material of the segment starting at the point); geometry is handled in (d, z = -t)."""
    out = [pts[0]]
    n = len(pts)
    for k in range(1, n - 1):
        p0, p1, p2 = pts[k - 1], pts[k], pts[k + 1]
        ax, az = p1[0] - p0[0], -(p1[1] - p0[1])
        bx, bz = p2[0] - p1[0], -(p2[1] - p1[1])
        la, lb = math.hypot(ax, az), math.hypot(bx, bz)
        cross = ax * bz - az * bx
        if cross > 1e-9 * la * lb and la > 2.6 * r and lb > 2.6 * r and (ax * bx + az * bz) / (la * lb) < 0.97:
            Pd, Pz = p1[0], -p1[1]
            Ad, Az = Pd - ax / la * r, Pz - az / la * r
            Bd, Bz = Pd + bx / lb * r, Pz + bz / lb * r
            for q in range(nseg + 1):
                u = q / nseg
                d = (1 - u) ** 2 * Ad + 2 * u * (1 - u) * Pd + u * u * Bd
                z = (1 - u) ** 2 * Az + 2 * u * (1 - u) * Pz + u * u * Bz
                out.append((d, -z, p0[2] if q < nseg else p1[2]))
        else:
            out.append(p1)
    out.append(pts[-1])
    return out


def _dedupe(pts):
    out = [pts[0]]
    for p in pts[1:]:
        if math.hypot(p[0] - out[-1][0], p[1] - out[-1][1]) > 1e-6:
            out.append(p)
    return out


# ---------------------------------------------------------------------------------------------- ring geometry
def _loop_corners(d):
    return [(S.X_W + d, S.Y_F + d), (S.X_R - d, S.Y_F + d), (S.X_R - d, S.Y_D - d), (S.X_W + d, S.Y_D - d)]


SIDE_LEN = [S.X_R - S.X_W, S.Y_D - S.Y_F, S.X_R - S.X_W, S.Y_D - S.Y_F]
PERIM = sum(SIDE_LEN)


def _damage_plan(rnd):
    """pits (eroded / chipped plaster) and hairline cracks as (S0, length, depth, kind) along the perimeter coordinate"""
    bites, cracks = [], []
    for _ in range(9):
        s0 = rnd.uniform(0.3, PERIM - 0.3)
        bites.append((s0, rnd.uniform(0.10, 0.40), rnd.uniform(0.004, 0.012), rnd.choice(["low", "high", "high", "all"])))
    for _ in range(10):
        cracks.append((rnd.uniform(0.0, PERIM), rnd.uniform(0.0008, 0.0016)))
    return bites, cracks


def _columns(rnd, bites, cracks):
    """sorted perimeter coordinates of the columns; corners are always columns"""
    s_all = set()
    off = 0.0
    corners = []
    for k in range(4):
        corners.append(off)
        off += SIDE_LEN[k]
    for c in corners:
        s_all.add(round(c, 6))
    n = int(PERIM / 0.05) + 1
    for q in range(n):
        s = q * 0.05 + 0.011 * math.sin(q * 1.7)
        if 0 < s < PERIM:
            s_all.add(round(s, 6))
    for (s0, ln, st, kind) in bites:
        q = s0 - 0.04
        while q < s0 + ln + 0.04:
            if 0 < q < PERIM:
                s_all.add(round(q, 6))
            q += 0.012
    for (sc, w) in cracks:
        for dq in (-2.4, -1.2, -0.5, 0.0, 0.5, 1.2, 2.4):
            s = sc + dq * w
            if 0 < s < PERIM:
                s_all.add(round(s, 6))
    cols = sorted(s_all)
    # drop columns closer than 0.25 mm
    out = [cols[0]]
    for s in cols[1:]:
        if s - out[-1] > 0.00025:
            out.append(s)
    return out


def _loop_point(s, d):
    """position (x, y) on the loop at perimeter coordinate s and depth d (mitred corners)"""
    off = 0.0
    C = _loop_corners(d)
    for k in range(4):
        L = SIDE_LEN[k]
        if s <= off + L + 1e-9 or k == 3:
            u = (s - off) / L
            a, b = C[k], C[(k + 1) % 4]
            return (a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u), k
        off += L
    return C[0], 0


def build_cornice(col, rnd, seed):
    prof = _round_convex(_profile(), 0.0016)
    prof = _dedupe(prof)
    prof_d = [p[0] for p in prof]
    prof_t = [p[1] for p in prof]
    prof_m = [p[2] for p in prof]
    np_ = len(prof)
    # profile arclength (for v) and vertex normals in (d, t) for the waviness
    arc = [0.0]
    for i in range(1, np_):
        arc.append(arc[-1] + math.hypot(prof_d[i] - prof_d[i - 1], prof_t[i] - prof_t[i - 1]))
    nrm = []
    for i in range(np_):
        i0, i1 = max(0, i - 1), min(np_ - 1, i + 1)
        tx, tz = prof_d[i1] - prof_d[i0], -(prof_t[i1] - prof_t[i0])      # direction in (d, z)
        L = math.hypot(tx, tz) or 1.0
        # solid on the left -> outward normal = right of the direction
        nrm.append((tz / L, -tx / L))                                    # (nd, nz)
    bites, cracks = _damage_plan(rnd)
    cols = _columns(rnd, bites, cracks)
    mb = MB()
    ncol = len(cols)
    R = PERIM / (2 * math.pi * 0.55)         # noise circle radius -> ~0.55 m waviness wavelength
    R2 = PERIM / (2 * math.pi * 0.07)

    def pnoise(s, v, R_, sd):
        ph = 2 * math.pi * s / PERIM
        return vnoise(R_ * math.cos(ph) + v * 3.1 + sd, R_ * math.sin(ph) + v * 1.7, sd + 11)

    # broad = 1 on long smooth segments, 0 on tiny features (so damage never tilts the 3 mm fillets);
    # edge weight keeps the first / last points glued to the wall and the ceiling
    seg_len = [math.hypot(prof_d[i + 1] - prof_d[i], prof_t[i + 1] - prof_t[i]) for i in range(np_ - 1)]
    broad = []
    for i in range(np_):
        l0 = seg_len[i - 1] if i > 0 else seg_len[0]
        l1 = seg_len[i] if i < np_ - 1 else seg_len[-1]
        broad.append(max(0.0, min(1.0, min(l0, l1) / 0.012)))
    edge_w = [smoothstep(0.0, 0.035, arc[i]) * smoothstep(0.0, 0.035, arc[-1] - arc[i]) for i in range(np_)]
    kt = DROP / 0.24

    def weight(kind, t):
        t = t / kt
        if kind == "low":
            return 0.25 + 0.75 * smoothstep(0.105, 0.15, t)
        if kind == "high":
            return 1.0 - 0.8 * smoothstep(0.095, 0.130, t)
        return 0.7

    cols_idx = []
    for ci, s in enumerate(cols):
        row = []
        pit = []
        for (s0, ln, dep, kind) in bites:
            if s0 - 0.04 <= s <= s0 + ln + 0.04:
                u = (s - s0) / ln
                bump = smoothstep(-0.10, 0.12, u) * (1.0 - smoothstep(0.88, 1.10, u))
                rag = max(0.0, min(1.0, 0.3 + 1.1 * vnoise1(s * 40.0, seed + 3)))
                pit.append((bump * rag, dep, kind))
        cr = 0.0
        for (sc, w) in cracks:
            q = (s - sc) / w
            if abs(q) < 3.0:
                cr = max(cr, math.exp(-q * q))
        gd = 0.0016 * (pnoise(s, 0.0, R, seed) - 0.5) * 2.0          # whole profile drifts a little (misaligned run)
        gz = 0.0012 * (pnoise(s, 9.0, R, seed + 21) - 0.5) * 2.0
        for i in range(np_):
            d0, t0 = prof_d[i], prof_t[i]
            ew = edge_w[i]
            fine_d = 0.0004 * (vnoise(s * 26.0 + 3.0, arc[i] * 40.0, seed + 41) - 0.5) * 2.0
            fine_z = 0.0004 * (vnoise(s * 26.0 + 9.0, arc[i] * 40.0 + 5.0, seed + 43) - 0.5) * 2.0
            amp = 0.0
            for (bm, dep, kind) in pit:
                amp -= dep * bm * weight(kind, t0) * broad[i] * (0.7 + 0.6 * vnoise(s * 18.0, arc[i] * 22.0, seed + 5))
            if cr > 0.01:
                amp -= 0.0009 * cr * broad[i]
            dd = d0 + ew * (gd + fine_d) + nrm[i][0] * amp * ew
            zz = -t0 + ew * (gz + fine_z) + nrm[i][1] * amp * ew
            (x, y), side = _loop_point(s, dd)
            row.append(mb.v(x, y, H + zz))
        cols_idx.append(row)
    # faces
    for ci in range(ncol):
        c2 = (ci + 1) % ncol
        s_a, s_b = cols[ci], (cols[c2] if c2 else PERIM)
        for i in range(np_ - 1):
            a, b = cols_idx[ci][i], cols_idx[c2][i]
            c, d = cols_idx[c2][i + 1], cols_idx[ci][i + 1]
            uv = [(s_a, arc[i]), (s_b, arc[i]), (s_b, arc[i + 1]), (s_a, arc[i + 1])]
            mb.quad(a, b, c, d, uv, prof_m[i], True)
    # orientation: compare the quads of one column on the middle of the F side with the analytic outward normals of the profile
    mid = min(range(ncol), key=lambda q: abs(cols[q] - 0.5 * SIDE_LEN[0]))
    bad = 0
    for i in range(np_ - 1):
        dd = prof_d[i + 1] - prof_d[i]
        dz = -(prof_t[i + 1] - prof_t[i])
        L = math.hypot(dd, dz)
        nd, nz = dz / L, -dd / L                    # right of the travel direction (solid on the left)
        n = mb.normal(mid * (np_ - 1) + i)          # F wall: inward = +y
        if n[1] * nd + n[2] * nz < 0:
            bad += 1
    if bad > (np_ - 1) / 2:
        mb.flip()
    # soften shading: smooth along the profile only where the angle is gentle -> use flat on the soffits (cheap trick: flag by material)
    ob = mb.build("shell/cornice", col, [RM.get("ceiling_plaster"), RM.get("paint_wainscot"), RM.get("gilt_trim")])
    return ob, dict(columns=ncol, profile_pts=np_, faces=len(mb.F), bites=len(bites), cracks=len(cracks))


# ---------------------------------------------------------------------------------------------- dentils
def build_dentils(col, rnd):
    k_d = OUT / 0.200
    k_t = DROP / 0.240
    d_back = 0.030 * k_d
    d_front = 0.0475 * k_d
    t_top = 0.1255 * k_t
    t_bot = 0.1695 * k_t
    w, pitch = 0.030, 0.0565
    mb = MB()
    n_blocks = 0
    for k in range(4):
        # run along side k at depth d_back..d_front, between the mitred corners
        L = SIDE_LEN[k] - 2 * d_back
        n = int((L - w) / pitch) + 1
        pitch_k = (L - w) / (n - 1)
        for q in range(n):
            if rnd.random() < 0.035:
                continue                                        # a lost dentil
            s_c = d_back + w / 2 + q * pitch_k                  # centre along the wall measured from corner k
            jit = rnd.uniform(-0.0004, 0.0004)
            hh = (t_bot - t_top) * (1.0 - (0.18 * rnd.random() if rnd.random() < 0.08 else 0.0))
            ww = w * rnd.uniform(0.97, 1.02)
            # box corners in wall-local (s, d): s along the wall direction, d inward
            s0, s1 = s_c - ww / 2 + jit, s_c + ww / 2 + jit
            zt, zb = H - t_top, H - t_top - hh
            _box_on_wall(mb, k, s0, s1, d_back - 0.002, d_front * rnd.uniform(0.98, 1.0), zb, zt)
            n_blocks += 1
    ob = mb.build("shell/cornice_dentils", col, [RM.get("paint_wainscot")])
    return ob, dict(dentils=n_blocks, faces=len(mb.F))


def _wall_xy(k, s, d):
    """k = side of the loop (0 F, 1 R, 2 D, 3 W), s along the wall from the loop start of that side, d inward"""
    if k == 0:
        return (S.X_W + s, S.Y_F + d)
    if k == 1:
        return (S.X_R - d, S.Y_F + s)
    if k == 2:
        return (S.X_R - s, S.Y_D - d)
    return (S.X_W + d, S.Y_D - s)


def _box_on_wall(mb, k, s0, s1, d0, d1, z0, z1):
    """box with 5 faces (no back); faces point away from the box"""
    P = {}
    for nm, (s, d, z) in {"a": (s0, d0, z0), "b": (s1, d0, z0), "c": (s1, d1, z0), "d": (s0, d1, z0),
                          "e": (s0, d0, z1), "f": (s1, d0, z1), "g": (s1, d1, z1), "h": (s0, d1, z1)}.items():
        x, y = _wall_xy(k, s, d)
        P[nm] = mb.v(x, y, z)
    faces = [("a", "d", "c", "b"),   # bottom
             ("e", "f", "g", "h"),   # top
             ("d", "h", "g", "c"),   # front
             ("a", "e", "h", "d"),   # side s0
             ("b", "c", "g", "f")]   # side s1
    first = len(mb.F)
    for f in faces:
        mb.quad(*[P[q] for q in f], None, 0, False)
    # orient: the front face (index 2) must point into the room (inward from wall)
    nrm = mb.normal(first + 2)
    inward = {0: (0, 1), 1: (-1, 0), 2: (0, -1), 3: (1, 0)}[k]
    if nrm[0] * inward[0] + nrm[1] * inward[1] < 0:
        for q in range(first, len(mb.F)):
            mb.F[q] = tuple(reversed(mb.F[q]))


# ---------------------------------------------------------------------------------------------- ceiling plane
def build_ceiling(col, rnd, seed):
    nx = int((S.X_R - S.X_W) / 0.10)
    ny = int((S.Y_D - S.Y_F) / 0.10)
    mb = MB()
    idx = {}
    for j in range(ny + 1):
        for i in range(nx + 1):
            x = S.X_W + (S.X_R - S.X_W) * i / nx
            y = S.Y_F + (S.Y_D - S.Y_F) * j / ny
            dw = min(x - S.X_W, S.X_R - x, y - S.Y_F, S.Y_D - y)
            fade = smoothstep(0.25, 0.9, dw)
            u = (x - 0.5 * (S.X_W + S.X_R)) / (0.5 * (S.X_R - S.X_W))
            v = (y - 0.5 * (S.Y_F + S.Y_D)) / (0.5 * (S.Y_D - S.Y_F))
            sag = -0.014 * max(0.0, 1 - u * u) * max(0.0, 1 - v * v)
            z = H + fade * (sag + 0.0035 * (fbm(x * 1.3, y * 1.3, seed, 3) - 0.5) * 2.0 + 0.0008 * (vnoise(x * 9, y * 9, seed + 4) - 0.5) * 2.0)
            idx[(i, j)] = mb.v(x, y, z)
    for j in range(ny):
        for i in range(nx):
            a, b, c, d = idx[(i, j)], idx[(i + 1, j)], idx[(i + 1, j + 1)], idx[(i, j + 1)]
            mb.quad(a, d, c, b, [mb.V[q][:2] for q in (a, d, c, b)], 0, True)      # faces point down
    ob = mb.build("shell/ceiling", col, [RM.get("ceiling_plaster")])
    return ob, dict(faces=len(mb.F))


# ---------------------------------------------------------------------------------------------- ceiling rose + hook
def build_rose(col, rnd, seed):
    cx, cy = S.LAMP["cx"], S.LAMP["cy"]
    # rings: (r, depth below the ceiling, petals n, petal amplitude in radius, petal amplitude in depth)
    rings = [
        (0.300, 0.000, 0, 0.0, 0.0),
        (0.300, 0.010, 0, 0.0, 0.0),
        (0.297, 0.016, 0, 0.0, 0.0),
        (0.290, 0.019, 0, 0.0, 0.0),
        (0.283, 0.017, 0, 0.0, 0.0),
        (0.277, 0.012, 0, 0.0, 0.0),
        (0.255, 0.010, 0, 0.0, 0.0),
        (0.246, 0.014, 20, 0.004, 0.006),
        (0.230, 0.026, 20, 0.0, 0.010),
        (0.205, 0.032, 20, 0.0, 0.012),
        (0.185, 0.027, 20, -0.012, 0.012),
        (0.178, 0.018, 0, 0.0, 0.0),
        (0.168, 0.016, 0, 0.0, 0.0),
        (0.150, 0.018, 12, 0.0, 0.005),
        (0.135, 0.024, 12, 0.0, 0.010),
        (0.112, 0.033, 12, 0.0, 0.013),
        (0.092, 0.036, 12, -0.010, 0.011),
        (0.084, 0.030, 0, 0.0, 0.0),
        (0.074, 0.040, 0, 0.0, 0.0),
        (0.060, 0.048, 0, 0.0, 0.0),
        (0.040, 0.053, 0, 0.0, 0.0),
        (0.022, 0.056, 0, 0.0, 0.0),
        (0.010, 0.057, 0, 0.0, 0.0),
    ]
    NA = 192
    mb = MB()
    bite_a = rnd.uniform(0, 2 * math.pi)
    bite_w = math.radians(rnd.uniform(18, 28))
    grid = []
    for i, (r, h, n, ar, ah) in enumerate(rings):
        row = []
        for j in range(NA):
            th = 2 * math.pi * j / NA
            pet = 0.0
            if n:
                pet = abs(math.cos(n * th * 0.5)) ** 1.3
            rr = r * (1.0 + 0.0) + ar * pet
            hh = h + ah * pet
            # a chunk of the outer rim has fallen off
            dth = (th - bite_a + math.pi) % (2 * math.pi) - math.pi
            bwt = max(0.0, 1.0 - abs(dth) / bite_w)
            if r > 0.24:
                bwt *= (0.5 + 0.7 * vnoise1(th * 9.0, seed + 21))
                hh = hh * (1.0 - min(0.92, bwt * 1.4)) if bwt > 0.12 else hh
            hh = max(0.0004 if i else 0.0, hh) if i else 0.0
            # irregular wobble
            rr *= 1.0 + 0.004 * (vnoise1(th * 4.0, seed + 5) - 0.5)
            row.append(mb.v(cx + rr * math.cos(th), cy + rr * math.sin(th), H - hh))
        grid.append(row)
    for i in range(len(rings) - 1):
        for j in range(NA):
            j2 = (j + 1) % NA
            a, b, c, d = grid[i][j], grid[i][j2], grid[i + 1][j2], grid[i + 1][j]
            uv = [(mb.V[q][0], mb.V[q][1]) for q in (a, b, c, d)]
            mb.quad(a, d, c, b, uv, 0, True)
    ob = mb.build("shell/ceiling_rose", col, [RM.get("ceiling_plaster")])
    # orient: outermost visible face should point down
    return ob, dict(faces=len(mb.F))


def build_hook(col):
    cx, cy = S.LAMP["cx"], S.LAMP["cy"]
    mb = MB()
    # plate (disc) + shank + torus ring
    iron = RM.get("iron_cast_black")

    def ring_surface(cx_, cy_, cz_, R, r, seg_major, seg_minor, axis="y"):
        grid = []
        for i in range(seg_major):
            a = 2 * math.pi * i / seg_major
            row = []
            for j in range(seg_minor):
                b = 2 * math.pi * j / seg_minor
                rr = R + r * math.cos(b)
                if axis == "y":
                    row.append(mb.v(cx_ + rr * math.cos(a), cy_ + r * math.sin(b), cz_ + rr * math.sin(a)))
                else:
                    row.append(mb.v(cx_ + rr * math.cos(a), cy_ + rr * math.sin(a), cz_ + r * math.sin(b)))
            grid.append(row)
        for i in range(seg_major):
            for j in range(seg_minor):
                i2, j2 = (i + 1) % seg_major, (j + 1) % seg_minor
                mb.quad(grid[i][j], grid[i][j2], grid[i2][j2], grid[i2][j], None, 0, True)

    first = len(mb.F)
    ring_surface(cx, cy, H - 0.056, 0.0215, 0.0038, 40, 10, "y")
    # ring orientation: outward normals; check the face with the largest |outer| radius
    ring_faces = len(mb.F)
    # shank: cylinder along z from H to H - 0.036
    n = 14
    rs = 0.0042
    zs = [H + 0.0, H - 0.020, H - 0.036]
    rows = []
    for z in zs:
        rows.append([mb.v(cx + rs * math.cos(2 * math.pi * q / n), cy + rs * math.sin(2 * math.pi * q / n), z) for q in range(n)])
    for r_ in range(len(zs) - 1):
        for q in range(n):
            q2 = (q + 1) % n
            mb.quad(rows[r_][q], rows[r_ + 1][q], rows[r_ + 1][q2], rows[r_][q2], None, 0, True)
    # plate
    pr = [0.034, 0.034, 0.030]
    pz = [H, H - 0.0045, H - 0.0055]
    rows = []
    for rad, z in zip(pr, pz):
        rows.append([mb.v(cx + rad * math.cos(2 * math.pi * q / 32), cy + rad * math.sin(2 * math.pi * q / 32), z) for q in range(32)])
    for r_ in range(2):
        for q in range(32):
            q2 = (q + 1) % 32
            mb.quad(rows[r_][q], rows[r_ + 1][q], rows[r_ + 1][q2], rows[r_][q2], None, 0, True)
    c0 = mb.v(cx, cy, H - 0.0055)
    for q in range(32):
        q2 = (q + 1) % 32
        mb.tri(rows[2][q2], rows[2][q], c0, None, 0, True)
    ob = mb.build("shell/ceiling_hook", col, [iron])
    return ob, dict(faces=len(mb.F))


def build(col, seed=3):
    rnd = rb.rng(seed_of("shell", "ceiling", seed))
    info = {}
    ob, i1 = build_ceiling(col, rnd, seed)
    info["ceiling"] = i1
    ob, i2 = build_cornice(col, rnd, seed)
    info["cornice"] = i2
    ob, i3 = build_dentils(col, rnd)
    info["dentils"] = i3
    ob, i4 = build_rose(col, rnd, seed)
    info["rose"] = i4
    ob, i5 = build_hook(col)
    info["hook"] = i5
    return dict(info=info)
