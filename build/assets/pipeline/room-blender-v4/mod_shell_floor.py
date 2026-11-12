"""mod_shell_floor.py - the stone floor of the XIII room: real slabs on a dark grout bed.

Layout (from the four photos): dark grey slate / stone flags laid in long strips that run along Y (the long axis of the room),
cross joints staggered (running bond), hairline-tight dirty joints, many slabs cracked into 2-4 shards, chipped corners,
a few settled or lifted slabs.  Every slab is a convex polygon with a chamfered arris, a gently undulating top, 1-3 mm height
variation to its neighbours and its own tilt, so the moon / window light breaks differently on every stone.

UV (layer "UVMap") is in metres: u = x, v = y on every top / chamfer face, u = distance along the slab edge, v = z on side walls.
Point attribute "slab_rand" (0..1) is constant per shard - shaders may read it for slab-to-slab variation.
"""
import math
import rb_spec as S
import rb_common as rb
import rb_materials as RM
from mod_shell_geo import (MB, vnoise, fbm, seed_of, offset_poly, clip_poly, poly_area, poly_centroid, inradius, lerp)
from mod_shell_mat import make_variants

Z_BED = -0.014               # top of the grout bed (joints are ~14 mm deep)
SP = 0.05                   # target spacing of the vertices on a slab top
N_VARIANTS = 6

STRIP = dict(mean=0.125, sigma=0.02, lo=0.09, hi=0.17)      # width of a strip (x)
SLAB = dict(mean=0.22, sigma=0.05, lo=0.13, hi=0.38)        # length of a slab along y
P_CRACK = 0.40
P_CHIP = 0.26
P_LIFT = 0.030
P_SETTLE = 0.05


def _clamp(v, lo, hi):
    return lo if v < lo else hi if v > hi else v


# ---------------------------------------------------------------------------------------------- layout
def layout(rnd):
    """list of (xa, xb, ya, yb) cells covering the room exactly"""
    strips = []
    x = S.X_W
    while x < S.X_R - 1e-6:
        w = _clamp(rnd.gauss(STRIP["mean"], STRIP["sigma"]), STRIP["lo"], STRIP["hi"])
        if S.X_R - (x + w) < 0.08:
            w = S.X_R - x
        strips.append((x, x + w))
        x += w
    cells = []
    for (xa, xb) in strips:
        y = S.Y_F
        first = rnd.uniform(0.07, 0.30)
        while y < S.Y_D - 1e-6:
            ln = first if y == S.Y_F else _clamp(rnd.gauss(SLAB["mean"], SLAB["sigma"]), SLAB["lo"], SLAB["hi"])
            if S.Y_D - (y + ln) < 0.10:
                ln = S.Y_D - y
            cells.append((xa, xb, y, y + ln))
            y += ln
    return cells


# edge attribute = (tag, inset, chamfer) ; tag 0 joint, 1 crack, 2 broken edge, 3 room wall
def _cell_poly(c, rnd):
    xa, xb, ya, yb = c
    eps = 1e-6
    P = [[xa, ya], [xb, ya], [xb, yb], [xa, yb]]
    # corner jitter (keep wall-bound coordinates exact)
    for p in P:
        if abs(p[0] - S.X_W) > eps and abs(p[0] - S.X_R) > eps:
            p[0] += rnd.uniform(-0.0016, 0.0016)
        if abs(p[1] - S.Y_F) > eps and abs(p[1] - S.Y_D) > eps:
            p[1] += rnd.uniform(-0.0016, 0.0016)
    P = [tuple(p) for p in P]
    T = []
    walls = [abs(ya - S.Y_F) < eps, abs(xb - S.X_R) < eps, abs(yb - S.Y_D) < eps, abs(xa - S.X_W) < eps]
    for i in range(4):
        if walls[i]:
            T.append((3, 0.0, 0.0))
        else:
            T.append((0, rnd.uniform(0.0012, 0.0024), rnd.uniform(0.0010, 0.0024)))
    return P, T


def _crack_attr(rnd):
    return (1, rnd.uniform(0.0004, 0.0012), rnd.uniform(0.0004, 0.0013))


def _broken_attr(rnd):
    return (2, rnd.uniform(0.0002, 0.0006), rnd.uniform(0.0006, 0.0018))


def _piece_ok(P):
    return P is not None and poly_area(P) > 0.0011 and inradius(P) > 0.008


def _split(P, T, rnd, mode="crack"):
    """split / chip convex polygon P.  Returns list of (P, T) pieces (the chipped-off corner of a chip is discarded)."""
    n = len(P)
    cx, cy = poly_centroid(P)
    if mode == "chip":
        i = rnd.randrange(n)
        v = P[i]
        pv = P[i - 1]
        nv = P[(i + 1) % n]
        da = rnd.uniform(0.014, 0.05)
        db = rnd.uniform(0.014, 0.05)
        l1 = math.hypot(pv[0] - v[0], pv[1] - v[1])
        l2 = math.hypot(nv[0] - v[0], nv[1] - v[1])
        if l1 < da * 2.2 or l2 < db * 2.2:
            return [(P, T)]
        A = (v[0] + (pv[0] - v[0]) / l1 * da, v[1] + (pv[1] - v[1]) / l1 * da)
        B = (v[0] + (nv[0] - v[0]) / l2 * db, v[1] + (nv[1] - v[1]) / l2 * db)
        tx, ty = B[0] - A[0], B[1] - A[1]
        L = math.hypot(tx, ty)
        nx, ny = -ty / L, tx / L              # normal; choose the side that keeps the centroid
        if nx * (cx - A[0]) + ny * (cy - A[1]) < 0:
            nx, ny = -nx, -ny
        c = nx * A[0] + ny * A[1]
        P2, T2 = clip_poly(P, T, nx, ny, c, _broken_attr(rnd))
        if not _piece_ok(P2):
            return [(P, T)]
        return [(P2, T2)]
    # crack: random line through a point near the centre
    ang = rnd.uniform(0, math.pi)
    nx, ny = math.cos(ang), math.sin(ang)
    ox = rnd.uniform(-0.35, 0.35) * (max(p[0] for p in P) - min(p[0] for p in P))
    oy = rnd.uniform(-0.35, 0.35) * (max(p[1] for p in P) - min(p[1] for p in P))
    c = nx * (cx + ox) + ny * (cy + oy)
    attr = _crack_attr(rnd)
    attr2 = _crack_attr(rnd)
    P1, T1 = clip_poly(P, T, nx, ny, c, attr)
    P2, T2 = clip_poly(P, T, -nx, -ny, -c, attr2)
    if _piece_ok(P1) and _piece_ok(P2):
        return [(P1, T1), (P2, T2)]
    return [(P, T)]


def make_pieces(cell, rnd):
    P, T = _cell_poly(cell, rnd)
    pieces = [(P, T)]
    if rnd.random() < P_CHIP:
        for _ in range(rnd.choice([1, 1, 1, 2])):
            k = max(range(len(pieces)), key=lambda q: poly_area(pieces[q][0]))
            Pk, Tk = pieces.pop(k)
            pieces[k:k] = _split(Pk, Tk, rnd, "chip")
    if rnd.random() < P_CRACK:
        ncr = rnd.choice([1, 1, 1, 2, 2, 3])
        for _ in range(ncr):
            k = max(range(len(pieces)), key=lambda q: poly_area(pieces[q][0]))
            Pk, Tk = pieces.pop(k)
            pieces[k:k] = _split(Pk, Tk, rnd, "crack")
    return pieces


# ---------------------------------------------------------------------------------------------- emit one stone
def emit_piece(mb, P, T, z0, plane, rnd, mat, rand, seedn):
    """P polygon (CCW), T edge attributes, z0 height of the centroid, plane=(ax, ay) tilt, mat slot."""
    n = len(P)
    ins = [t[1] for t in T]
    cham = [t[2] for t in T]
    top = offset_poly(P, [a + b for a, b in zip(ins, cham)])
    low = offset_poly(P, ins)
    if top is None or low is None:
        # try without chamfer
        top = offset_poly(P, [a + 0.0004 for a in ins])
        low = offset_poly(P, ins)
        cham = [0.0004] * n
        if top is None or low is None:
            return False
    cx, cy = poly_centroid(top)
    ax, ay = plane

    def zt(x, y):
        z = z0 + ax * (x - cx) + ay * (y - cy)
        z += 0.00075 * (vnoise(x * 7.0, y * 7.0, seedn) - 0.5) * 2.0 + 0.00035 * (vnoise(x * 19.0, y * 19.0, seedn + 5) - 0.5) * 2.0
        return z

    # boundary points (shared by top ring, chamfer ring, side walls)
    ring_t, ring_l, edge_idx, drops = [], [], [], []
    for i in range(n):
        a, b = top[i], top[(i + 1) % n]
        la, lb = low[i], low[(i + 1) % n]
        elen = math.hypot(b[0] - a[0], b[1] - a[1])
        m = max(1, int(round(elen / SP)))
        for j in range(m):
            t = j / m
            ring_t.append((lerp(a[0], b[0], t), lerp(a[1], b[1], t)))
            ring_l.append((lerp(la[0], lb[0], t), lerp(la[1], lb[1], t)))
            edge_idx.append(i)
            c_here = cham[i]
            if j == 0:
                c_here = 0.5 * (cham[i] + cham[i - 1])
            drops.append(c_here * 0.85)
    NR = len(ring_t)
    mb.cur = rand
    # top rings
    R = inradius(top)
    K = max(1, int(round(R / SP)))
    rings = []
    for k in range(K):
        s = 1.0 - k / K
        idxs = []
        for (x, y) in ring_t:
            px, py = cx + (x - cx) * s, cy + (y - cy) * s
            idxs.append(mb.v(px, py, zt(px, py)))
        rings.append(idxs)
    cen = mb.v(cx, cy, zt(cx, cy))
    for k in range(K):
        r0 = rings[k]
        for j in range(NR):
            j2 = (j + 1) % NR
            if k + 1 < K:
                r1 = rings[k + 1]
                a, b, c, d = r0[j], r0[j2], r1[j2], r1[j]
                mb.quad(a, b, c, d, [mb.V[q][:2] for q in (a, b, c, d)], mat, True)
            else:
                a, b = r0[j], r0[j2]
                mb.tri(a, b, cen, [mb.V[q][:2] for q in (a, b, cen)], mat, True)
    r0 = rings[0]
    # perimeter length for side-wall UVs
    cum = [0.0]
    for j in range(NR):
        a, b = ring_l[j], ring_l[(j + 1) % NR]
        cum.append(cum[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    lo_idx, bot_idx = {}, {}

    def lo(j):
        if j not in lo_idx:
            x, y = ring_l[j]
            lo_idx[j] = mb.v(x, y, max(Z_BED + 0.004, zt(x, y) - drops[j]))
        return lo_idx[j]

    def bot(j):
        if j not in bot_idx:
            x, y = ring_l[j]
            bot_idx[j] = mb.v(x, y, Z_BED)
        return bot_idx[j]

    # chamfer ring + side walls (skip room-wall edges)
    for j in range(NR):
        j2 = (j + 1) % NR
        if T[edge_idx[j]][0] == 3:
            continue
        a, b = r0[j], r0[j2]
        d, c = lo(j), lo(j2)
        mb.quad(a, d, c, b, [mb.V[q][:2] for q in (a, d, c, b)], mat, False)          # chamfer (outward-up)
        e, f = bot(j), bot(j2)
        mb.quad(d, e, f, c, [(cum[j], mb.V[d][2]), (cum[j], Z_BED), (cum[j + 1], Z_BED), (cum[j + 1], mb.V[c][2])], mat, False)
    return True


def build_slabs(col, rnd):
    mb = MB()
    cells = layout(rnd)
    mats = make_variants("stone_floor_tile", N_VARIANTS, seed_of("shell", "slab_mats"))
    n_pieces = n_lift = n_crack = n_chip = 0
    for ci, cell in enumerate(cells):
        z_slab = _clamp(rnd.gauss(0.0, 0.0011), -0.0028, 0.0028)
        base_var = rnd.randrange(N_VARIANTS)
        lifted = rnd.random() < P_LIFT
        settled = (not lifted) and rnd.random() < P_SETTLE
        pieces = make_pieces(cell, rnd)
        if len(pieces) > 1:
            n_crack += 1
        for pi, (P, T) in enumerate(pieces):
            z0 = z_slab + (rnd.gauss(0.0, 0.0006) if len(pieces) > 1 else 0.0)
            ax = rnd.gauss(0.0, 0.0030)
            ay = rnd.gauss(0.0, 0.0030)
            if settled:
                z0 -= rnd.uniform(0.003, 0.007)
            if lifted and pi == 0:
                th = rnd.uniform(0, math.tau)
                ux, uy = math.cos(th), math.sin(th)
                proj = [p[0] * ux + p[1] * uy for p in P]
                ext = max(proj) - min(proj)
                h = rnd.uniform(0.008, 0.024)
                k = h / max(ext, 0.05)
                cxp, cyp = poly_centroid(P)
                mid = 0.5 * (max(proj) + min(proj))
                ax, ay = k * ux, k * uy
                z0 += h * 0.5 + rnd.uniform(-0.0, 0.001)
                n_lift += 1
            var = (base_var + rnd.choice([0, 0, 0, 0, 1, -1])) % N_VARIANTS
            ok = emit_piece(mb, P, T, z0, (ax, ay), rnd, var, rnd.random(), seed_of("slab", ci, pi))
            if ok:
                n_pieces += 1
    ob = mb.build("shell/floor_slabs", col, mats, "slab_rand")
    ob["rb_note"] = "stone floor slabs; point attribute slab_rand = per-shard random; UV in metres"
    info = dict(cells=len(cells), pieces=n_pieces, cracked=n_crack, lifted=n_lift, verts=len(mb.V), faces=len(mb.F))
    return ob, info


def build_bed(col):
    mb = MB()
    x0, x1, y0, y1 = S.X_W, S.X_R, S.Y_F, S.Y_D
    a = mb.v(x0, y0, Z_BED)
    b = mb.v(x1, y0, Z_BED)
    c = mb.v(x1, y1, Z_BED)
    d = mb.v(x0, y1, Z_BED)
    mb.quad(a, b, c, d, [(x0, y0), (x1, y0), (x1, y1), (x0, y1)], 0, False)
    # lip: seals the 14 mm slit between the bed and the wall bottoms (faces point into the room)
    zt = 0.004
    lips = [((x0, y0), (x1, y0)), ((x1, y0), (x1, y1)), ((x1, y1), (x0, y1)), ((x0, y1), (x0, y0))]
    for (p, q) in lips:
        u = mb.v(p[0], p[1], Z_BED)
        v = mb.v(q[0], q[1], Z_BED)
        w = mb.v(q[0], q[1], zt)
        t = mb.v(p[0], p[1], zt)
        L = math.hypot(q[0] - p[0], q[1] - p[1])
        mb.quad(u, v, w, t, [(0, Z_BED), (L, Z_BED), (L, zt), (0, zt)], 0, False)
    ob = mb.build("shell/floor_bed", col, [RM.get("grout")])
    return ob


def build(col, seed=1):
    rnd = rb.rng(seed_of("shell", "floor", seed))
    bed = build_bed(col)
    slabs, info = build_slabs(col, rnd)
    return dict(bed=bed, slabs=slabs, info=info)
