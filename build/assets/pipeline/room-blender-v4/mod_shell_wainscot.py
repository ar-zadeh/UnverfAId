"""mod_shell_wainscot.py - skirting, dado rail and raised-moulded wainscot panels on all four walls.

Wall-local coordinates: s along the wall (x for D/F, y for W/R), z up, d = depth into the room from the wall plane.
Everything is swept from real profiles (>= 5 steps), corners are mitred, the panelling is a frame sheet (stiles + rails) with a
moulded ring around every panel opening (convex bead + hollow, thin gilt fillets at both edges) and a recessed field.

Spans leave clear: the door opening incl. architrave (D), the fireplace footprint (F), the window / apron zone (W).
Materials: 0 paint_wainscot, 1 gilt_trim.
"""
import math
import rb_spec as S
import rb_common as rb
import rb_materials as RM
from mod_shell_geo import MB, vnoise, vnoise1, seed_of, lerp, smoothstep

PAINT, GILT = 0, 1
D_FRAME = 0.018            # depth of the stile / rail plane
D_FIELD = 0.012            # depth of the recessed panel field
Z_SK = S.SKIRT_H           # skirting height (top)
Z_DADO = S.DADO_H          # top of the dado rail
DADO_BAND = 0.110          # height of the dado rail
Z_FRAME0 = Z_SK - 0.012    # frame sheet starts (hidden behind the skirting cap)
Z_FRAME1 = Z_DADO - DADO_BAND + 0.010
PANEL_MARGIN = 0.055
Z_P0 = Z_SK + PANEL_MARGIN
Z_P1 = Z_DADO - DADO_BAND - PANEL_MARGIN + 0.002

SDIR = {"D": (1, 0, 0), "F": (1, 0, 0), "W": (0, 1, 0), "R": (0, 1, 0)}
INW = {"D": (0, -1, 0), "F": (0, 1, 0), "W": (1, 0, 0), "R": (-1, 0, 0)}


def wpos(wall, s, z, d):
    if wall == "D":
        return (s, S.Y_D - d, z)
    if wall == "F":
        return (s, S.Y_F + d, z)
    if wall == "W":
        return (S.X_W + d, s, z)
    return (S.X_R - d, s, z)


def wvec(wall, ds, dz, dd):
    sd, iw = SDIR[wall], INW[wall]
    return (sd[0] * ds + iw[0] * dd, sd[1] * ds + iw[1] * dd, sd[2] * ds + iw[2] * dd + dz)


def spans():
    door = S.DOOR
    arch = door["architrave_w"]
    dl, dr = door["cx"] - door["width"] / 2 - arch, door["cx"] + door["width"] / 2 + arch
    fp = S.FIREPLACE
    fl, fr = fp["cx"] - fp["w"] / 2 - 0.05, fp["cx"] + fp["w"] / 2 + 0.05
    win = S.WINDOW
    w0, w1 = win["cy"] - win["width"] / 2, win["cy"] + win["width"] / 2
    return {
        "D": [(S.X_W, dl, "mitre", "square"), (dr, S.X_R, "square", "mitre")],
        "F": [(S.X_W, fl, "mitre", "square"), (fr, S.X_R, "square", "mitre")],
        "W": [(S.Y_F, w0, "mitre", "square"), (w1, S.Y_D, "square", "mitre")],
        "R": [(S.Y_F, S.Y_D, "mitre", "mitre")],
    }


# ---------------------------------------------------------------------------------------------- profiles (d, z, material of the segment from this point)
def _arc(cd, cz, rd, rz, a0, a1, n):
    return [(cd + rd * math.cos(math.radians(a0 + (a1 - a0) * q / n)), cz + rz * math.sin(math.radians(a0 + (a1 - a0) * q / n))) for q in range(n + 1)]


def skirting_profile():
    k = Z_SK / 0.200
    p = []

    def add(d, z, m=PAINT):
        p.append((d, z * k, m))

    add(0.000, -0.004)
    add(0.024, -0.004)
    add(0.024, 0.016)
    add(0.026, 0.020)                      # worn toe chamfer
    add(0.026, 0.112)
    add(0.033, 0.112)                      # soffit of the cap
    add(0.033, 0.122)
    for (d, z) in _arc(0.033, 0.134, 0.009, 0.012, -90, 0, 5)[1:]:      # ovolo
        add(d, z)
    add(0.042, 0.150)
    for (d, z) in _arc(0.042, 0.1605, 0.010, 0.0105, 270, 180, 4)[1:]:    # hollow (cavetto) back in
        add(d, z)
    add(0.032, 0.171)
    add(0.032, 0.178, GILT)
    for (d, z) in _arc(0.032, 0.1825, 0.0045, 0.0045, -90, 90, 6)[1:]:    # gilt bead
        add(d, z, GILT)
    add(0.032, 0.187, PAINT)
    add(0.032, 0.193)
    add(0.027, 0.200)
    add(0.000, 0.200)
    return p


def dado_profile():
    z0 = Z_DADO - DADO_BAND
    k = DADO_BAND / 0.110
    p = []

    def add(d, z, m=PAINT):
        p.append((d, z0 + z * k, m))

    add(0.000, 0.000)
    add(0.018, 0.000)
    add(0.018, 0.008)
    for (d, z) in _arc(0.040, 0.008, -0.022, 0.018, 0, 90, 6)[1:]:       # hollow cove under the rail
        add(d, z)
    add(0.040, 0.030)
    add(0.044, 0.030)                       # soffit step
    add(0.044, 0.036, GILT)
    add(0.044, 0.040, PAINT)                # thin gilt fillet
    add(0.038, 0.040)
    for (d, z) in _arc(0.038, 0.052, 0.010, 0.012, -90, 0, 5)[1:]:       # big ovolo
        add(d, z)
    add(0.048, 0.072)
    add(0.048, 0.088)
    add(0.048, 0.094, GILT)
    add(0.048, 0.098, PAINT)
    add(0.044, 0.107)
    add(0.036, 0.110)
    add(0.000, 0.110)
    return p


RING = [   # (x inward from the opening edge, d, material of the segment starting here)
    (0.0000, 0.0180, GILT), (0.0000, 0.0194, GILT), (0.0036, 0.0194, PAINT), (0.0036, 0.0212, PAINT),
    (0.0050, 0.0238, PAINT), (0.0082, 0.0262, PAINT), (0.0125, 0.0277, PAINT), (0.0180, 0.0283, PAINT),
    (0.0228, 0.0283, PAINT), (0.0262, 0.0271, PAINT), (0.0290, 0.0246, PAINT), (0.0310, 0.0212, PAINT),
    (0.0316, 0.0192, GILT), (0.0356, 0.0192, PAINT), (0.0356, 0.0140, PAINT), (0.0362, 0.0120, PAINT),
]
RING_W = RING[-1][0]


# ---------------------------------------------------------------------------------------------- sweeps
def _noise_d(wall, s, z, d, amp, seed):
    return amp * (vnoise(s * 3.1 + seed, z * 3.7, seed + 2) - 0.5) * 2.0


def run_sweep(mb, wall, a, b, ea, eb, prof, rnd, seed, amp=0.0006):
    """sweep profile [(d, z, m)] along [a, b] of a wall.  Faces are oriented by the analytic normal of every profile segment."""
    ncol = max(2, int(math.ceil((b - a) / 0.10)) + 1)
    n = len(prof)
    col_idx = []
    for ci in range(ncol):
        u = ci / (ncol - 1)
        row = []
        for (d, z, m) in prof:
            s0 = a + (d if ea == "mitre" else 0.0)
            s1 = b - (d if eb == "mitre" else 0.0)
            s = lerp(s0, s1, u)
            dd = d
            zz = z
            if 0 < ci < ncol - 1 and d > 0.001:
                dd += _noise_d(wall, s, z, d, amp, seed)
                zz += _noise_d(wall, s + 7.7, z, d, amp * 0.7, seed + 9)
            x, y, zq = wpos(wall, s, zz, dd)
            row.append(mb.v(x, y, zq))
        col_idx.append(row)
    sd = SDIR[wall]
    for ci in range(ncol - 1):
        s_a = a + (b - a) * ci / (ncol - 1)
        s_b = a + (b - a) * (ci + 1) / (ncol - 1)
        for i in range(n - 1):
            dd = prof[i + 1][0] - prof[i][0]
            dz = prof[i + 1][1] - prof[i][1]
            L = math.hypot(dd, dz)
            if L < 1e-7:
                continue
            exp = wvec(wall, 0.0, -dd / L, dz / L)             # right of the direction: (nd, nz) = (dz, -dd)
            q = (col_idx[ci][i], col_idx[ci + 1][i], col_idx[ci + 1][i + 1], col_idx[ci][i + 1])
            uv = [(s_a, i * 0.01), (s_b, i * 0.01), (s_b, (i + 1) * 0.01), (s_a, (i + 1) * 0.01)]
            _oriented(mb, q, uv, prof[i][2], exp)
    # square end caps (profile polygon closed along the wall)
    for end, cidx, sign in (("a", 0, -1), ("b", ncol - 1, +1)):
        e = ea if end == "a" else eb
        if e != "square":
            continue
        face = [col_idx[cidx][i] for i in range(n)]
        exp = (sd[0] * sign, sd[1] * sign, sd[2] * sign)
        uv = [(prof[i][0], prof[i][1]) for i in range(n)]
        _oriented(mb, face, uv, PAINT, exp)


def _oriented(mb, idx, uv, mat, expected, smooth=True):
    """append a face; reverse it when its normal disagrees with the analytic expectation"""
    nx = ny = nz = 0.0
    k = len(idx)
    for q in range(k):
        p = mb.V[idx[q]]
        r = mb.V[idx[(q + 1) % k]]
        nx += (p[1] - r[1]) * (p[2] + r[2])
        ny += (p[2] - r[2]) * (p[0] + r[0])
        nz += (p[0] - r[0]) * (p[1] + r[1])
    if nx * expected[0] + ny * expected[1] + nz * expected[2] < 0:
        idx = list(reversed(idx))
        uv = list(reversed(uv)) if uv is not None else None
    mb.face(idx, uv, mat, smooth)


def flat_sheet(mb, wall, s0, s1, z0, z1, d, seed, amp=0.0004, mat=PAINT, step=0.22):
    """quad grid on the plane at depth d (normal into the room)"""
    ns = max(1, int(math.ceil((s1 - s0) / step)))
    nz = max(1, int(math.ceil((z1 - z0) / step)))
    g = {}
    for j in range(nz + 1):
        for i in range(ns + 1):
            s = lerp(s0, s1, i / ns)
            z = lerp(z0, z1, j / nz)
            dd = d + (_noise_d(wall, s, z, d, amp, seed) if 0 < i < ns and 0 < j < nz else 0.0)
            x, y, zq = wpos(wall, s, z, dd)
            g[(i, j)] = mb.v(x, y, zq)
    iw = INW[wall]
    for j in range(nz):
        for i in range(ns):
            q = (g[(i, j)], g[(i + 1, j)], g[(i + 1, j + 1)], g[(i, j + 1)])
            uv = [(lerp(s0, s1, i / ns), lerp(z0, z1, j / nz)), (lerp(s0, s1, (i + 1) / ns), lerp(z0, z1, j / nz)),
                  (lerp(s0, s1, (i + 1) / ns), lerp(z0, z1, (j + 1) / nz)), (lerp(s0, s1, i / ns), lerp(z0, z1, (j + 1) / nz))]
            _oriented(mb, q, uv, mat, iw)


def ring_sweep(mb, wall, s0, s1, z0, z1, ring, seed, step=0.16, field_jit=0.0):
    """moulded ring around the opening [s0,s1]x[z0,z1] (outer edge of the ring = the opening boundary), then the recessed field."""
    n = len(ring)
    W_ = s1 - s0
    H_ = z1 - z0
    n_b = max(1, int(math.ceil(W_ / step)))
    n_r = max(1, int(math.ceil(H_ / step)))
    # loop positions parametrised by index; sides: 0 bottom (+z into opening), 1 right (-s), 2 top (-z), 3 left (+s)
    side_n = [n_b, n_r, n_b, n_r]
    ev = [(0, 1), (-1, 0), (0, -1), (1, 0)]       # (ds, dz) into the opening
    rows = []
    for (x, d, m) in ring:
        c = [(s0 + x, z0 + x), (s1 - x, z0 + x), (s1 - x, z1 - x), (s0 + x, z1 - x)]
        pts = []
        for k in range(4):
            a, b = c[k], c[(k + 1) % 4]
            for q in range(side_n[k]):
                t = q / side_n[k]
                pts.append((lerp(a[0], b[0], t), lerp(a[1], b[1], t), k))
        rows.append((d, pts))
    nl = len(rows[0][1])
    vid = []
    for (d, pts) in rows:
        row = []
        for (s, z, k) in pts:
            dd = d + (_noise_d(wall, s, z, d, 0.00025, seed) if d > 0.0185 else 0.0)
            x, y, zq = wpos(wall, s, z, dd)
            row.append(mb.v(x, y, zq))
        vid.append(row)
    for i in range(n - 1):
        dx = ring[i + 1][0] - ring[i][0]
        dd = ring[i + 1][1] - ring[i][1]
        if abs(dx) + abs(dd) < 1e-8:
            continue
        for q in range(nl):
            q2 = (q + 1) % nl
            k = rows[0][1][q][2]
            e = ev[k]
            # outward normal = -dd * e + dx * inward
            exp = wvec(wall, -dd * e[0], -dd * e[1], dx)
            quad = (vid[i][q], vid[i][q2], vid[i + 1][q2], vid[i + 1][q])
            uv = [(q * 0.1, ring[i][0]), (q2 * 0.1, ring[i][0]), (q2 * 0.1, ring[i + 1][0]), (q * 0.1, ring[i + 1][0])]
            _oriented(mb, quad, uv, ring[i][2], exp)
    # field
    fs0, fs1, fz0, fz1 = s0 + RING_W, s1 - RING_W, z0 + RING_W, z1 - RING_W
    if fs1 - fs0 > 0.02 and fz1 - fz0 > 0.02:
        flat_sheet(mb, wall, fs0, fs1, fz0, fz1, ring[-1][1] + field_jit, seed + 5, 0.00035, PAINT, 0.2)


# ---------------------------------------------------------------------------------------------- layout
def panel_widths(a, b, ea, eb, rnd, wall):
    """list of (s0, s1) openings for span [a, b]"""
    stile_end = 0.095
    stile = 0.105
    L = b - a
    fixed = {
        ("D", 1): [0.40, 1.12, 0.60],           # right of the door, as in the main photo (narrow, long, medium)
        ("D", 0): [0.42, 0.52, 0.42],
        ("W", 1): [0.38],
        ("F", 0): [0.55, 0.52, 0.50],
        ("F", 1): [0.55, 0.62],
    }
    idx = 0 if a < 0 and wall in ("D", "F") else 1
    if wall in ("W",):
        idx = 0 if a < 0 else 1
    key = (wall, idx)
    if key in fixed:
        ws = list(fixed[key])
    else:
        avail = L - 2 * stile_end
        n = max(1, int(round((avail + stile) / (0.92 + stile))))
        wts = [rnd.choice([0.8, 1.0, 1.0, 1.25]) for _ in range(n)]
        tot = sum(wts)
        w_avail = avail - (n - 1) * stile
        ws = [w_avail * w / tot for w in wts]
    # fill: distribute remaining length as equal stiles
    nW = len(ws)
    free = L - sum(ws)
    st = free / (nW + 1)
    out = []
    s = a + st
    for w in ws:
        out.append((s, s + w))
        s += w + st
    return out


def build_wall(mb_sk, mb_dado, mb_pan, wall, rnd, seed):
    info = dict(panels=0)
    for si, (a, b, ea, eb) in enumerate(spans()[wall]):
        sd = seed_of("wains", wall, si, seed)
        run_sweep(mb_sk, wall, a, b, ea, eb, SK_PROFILE, rnd, sd)
        run_sweep(mb_dado, wall, a, b, ea, eb, DADO_PROFILE, rnd, sd + 1)
        # frame sheet (stiles + rails) around the panel openings
        a_eff = a + (D_FRAME if ea == "mitre" else 0.0)
        b_eff = b - (D_FRAME if eb == "mitre" else 0.0)
        opens = panel_widths(a, b, ea, eb, rnd, wall)
        # bottom / top rails
        flat_sheet(mb_pan, wall, a_eff, b_eff, Z_FRAME0, Z_P0, D_FRAME, sd + 2)
        flat_sheet(mb_pan, wall, a_eff, b_eff, Z_P1, Z_FRAME1, D_FRAME, sd + 3)
        # stiles
        edges = [a_eff] + [x for o in opens for x in o] + [b_eff]
        for k in range(0, len(edges), 2):
            s0, s1 = edges[k], edges[k + 1]
            if s1 - s0 > 1e-4:
                flat_sheet(mb_pan, wall, s0, s1, Z_P0, Z_P1, D_FRAME, sd + 4 + k)
        for pi, (s0, s1) in enumerate(opens):
            ring_sweep(mb_pan, wall, s0, s1, Z_P0, Z_P1, RING, sd + 40 + pi, 0.16, rnd.gauss(0.0, 0.0006))
            info["panels"] += 1
        # returns of the frame sheet at square ends
        for end, s_e, sign in (("a", a, -1), ("b", b, +1)):
            e = ea if end == "a" else eb
            if e != "square":
                continue
            lo = [(wpos(wall, s_e, Z_FRAME0, 0.0)), (wpos(wall, s_e, Z_FRAME0, D_FRAME)), (wpos(wall, s_e, Z_FRAME1, D_FRAME)), (wpos(wall, s_e, Z_FRAME1, 0.0))]
            idx = [mb_pan.v(*p) for p in lo]
            sdv = SDIR[wall]
            _oriented(mb_pan, idx, None, PAINT, (sdv[0] * sign, sdv[1] * sign, sdv[2] * sign))
    return info


SK_PROFILE = skirting_profile()
DADO_PROFILE = dado_profile()


def build(col, seed=5):
    rnd = rb.rng(seed_of("shell", "wainscot", seed))
    mats = [RM.get("paint_wainscot"), RM.get("gilt_trim")]
    mb_sk, mb_dado, mb_pan = MB(), MB(), MB()
    info = {}
    for wall in ("D", "F", "W", "R"):
        info[wall] = build_wall(mb_sk, mb_dado, mb_pan, wall, rnd, seed)
    obs = []
    for mb, name in ((mb_sk, "shell/skirting"), (mb_dado, "shell/dado_rail"), (mb_pan, "shell/wainscot_panels")):
        ob = mb.build(name, col, mats)
        rb.shade_by_angle(ob, 32)
        obs.append(ob)
    info["faces"] = [len(mb_sk.F), len(mb_dado.F), len(mb_pan.F)]
    return dict(info=info)
