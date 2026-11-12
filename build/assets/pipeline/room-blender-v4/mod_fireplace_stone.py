"""mod_fireplace_stone.py - the sooty crazed-stone lining of the firebox (back wall + cheeks) as real relief geometry,
plus helpers for module-private tinted copies of the shared materials.

Photo reading: the inside of the opening is NOT neat brickwork - it is dark, soot-stained masonry broken into big irregular
leaf / diamond shaped plates (the same pattern the wallpaper peels in), lighter on the plate edges, nearly black towards the roof.
Local frame = surround frame (origin cx, Y_F, 0; y = depth into the room; z up).
"""
import math
import numpy as np
import bpy
import rb_common as rb
from mod_fireplace_lib import *
import mod_fireplace_surround as SU


# ------------------------------------------------------------------------------------------ material helper
def tinted_copy(src, name, attr="tone", strength=1.0):
    """Copy a shared material and multiply its Base Color by a vertex colour attribute (module-private variant)."""
    full = "XIII/" + name
    m = bpy.data.materials.get(full)
    if m is not None:
        return m
    m = src.copy()
    m.name = full
    nt = m.node_tree
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        return m
    sock = bsdf.inputs["Base Color"]
    att = nt.nodes.new("ShaderNodeAttribute")
    att.attribute_name = attr
    att.attribute_type = "GEOMETRY"
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs[0].default_value = strength
    if sock.links:
        frm = sock.links[0].from_socket
        nt.links.remove(sock.links[0])
        nt.links.new(frm, mix.inputs[6])
    else:
        mix.inputs[6].default_value = sock.default_value
    nt.links.new(att.outputs["Color"], mix.inputs[7])
    nt.links.new(mix.outputs[2], sock)
    return m


# ------------------------------------------------------------------------------------------ crazed plates
def _lattice(R, x0, x1, z0, z1, sx, sz, jit=0.30):
    """Jittered diamond lattice of cell seeds covering the rectangle (+ margin)."""
    pts = []
    nz = int(math.ceil((z1 - z0) / sz)) + 3
    nx = int(math.ceil((x1 - x0) / sx)) + 3
    for j in range(-1, nz):
        for i in range(-1, nx):
            x = x0 + (i + (0.5 if j % 2 else 0.0)) * sx + R.uniform(-jit, jit) * sx
            z = z0 + j * sz * 0.5 + R.uniform(-jit, jit) * sz * 0.5
            pts.append((x, z))
    return np.array(pts)


def plates(R, U, V, seeds, depth=0.006, groove=0.0075, sink_p=0.07):
    """Per-point plate relief.  U,V grids (same shape).  Returns (height >= -sink, tone 0..1.5, d2-d1)."""
    sh = U.shape
    P = np.stack([U.ravel(), V.ravel()], 1)
    d = np.sqrt(((P[:, None, :] - seeds[None, :, :]) ** 2).sum(-1))          # (N, S)
    o = np.argsort(d, axis=1)[:, :2]
    d1 = np.take_along_axis(d, o[:, :1], 1)[:, 0]
    d2 = np.take_along_axis(d, o[:, 1:2], 1)[:, 0]
    cid = o[:, 0]
    S = len(seeds)
    h0 = R.normal(0.0, depth * 0.5, S)
    gx = R.normal(0.0, 0.035, S)
    gz = R.normal(0.0, 0.035, S)
    tone = np.exp(R.normal(0.0, 0.30, S))
    sunk = R.rand(S) < sink_p
    h0 = np.where(sunk, h0 - 0.011, h0)
    tone = np.where(sunk, tone * 0.45, tone)
    du = P[:, 0] - seeds[cid, 0]
    dv = P[:, 1] - seeds[cid, 1]
    h = h0[cid] + gx[cid] * du + gz[cid] * dv
    edge = np.clip((d2 - d1) / 0.014, 0.0, 1.0)
    edge = edge * edge * (3 - 2 * edge)
    h = h - groove * (1.0 - edge) + depth * 0.45 * edge
    # fine chatter
    ph = R.rand(4) * 6.28
    h = h + 0.0006 * np.sin(P[:, 0] * 211 + ph[0]) * np.sin(P[:, 1] * 187 + ph[1]) + 0.0004 * np.sin(P[:, 0] * 97 + P[:, 1] * 131 + ph[2])
    t = tone[cid] * (0.45 + 0.55 * edge) * (1.0 + 0.35 * (1.0 - edge) ** 3)       # lighter chipped rims, dark grooves
    return h.reshape(sh), t.reshape(sh), (d2 - d1).reshape(sh)


def _soft(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def build_firebox_stone(col, mat_stone, seed=7):
    """Back wall and both cheeks of the firebox as displaced plate fields.  Returns the object."""
    R = np.random.RandomState(seed)
    mb = MB()
    tones = []
    res = 0.0055
    # ------------------------------------------------ back wall (rounded rectangle)
    hw, ztop, rr = SU.BACK_HW - 0.004, SU.BACK_TOP - 0.004, SU.BACK_R
    zb = SU.Z_HEARTH + 0.004
    xs = np.arange(-hw - res, hw + res * 1.01, res)
    zs = np.arange(zb, ztop + res * 1.01, res)
    X, Z = np.meshgrid(xs, zs)
    # inside test with rounded top corners
    cx_c = hw - rr
    cz_c = ztop - rr
    dcorner = np.hypot(np.maximum(np.abs(X) - cx_c, 0.0), np.maximum(Z - cz_c, 0.0))
    inside = (np.abs(X) <= hw) & (Z >= zb) & (Z <= ztop) & (dcorner <= rr)
    # distance to the boundary (for fading the relief out into the plain lining)
    dist_edge = np.minimum.reduce([hw - np.abs(X), ztop - Z, Z - zb, rr - dcorner + np.where(dcorner > 0, 0, 9)])
    dist_edge = np.where((np.abs(X) > cx_c) & (Z > cz_c), rr - dcorner, np.minimum(hw - np.abs(X), np.minimum(ztop - Z, Z - zb)))
    fade = _soft(0.0, 0.040, dist_edge)
    seeds = _lattice(R, -hw, hw, zb, ztop, 0.165, 0.250)
    H, T, DD = plates(R, X, Z, seeds)
    zn = np.clip((Z - zb) / (ztop - zb), 0, 1)
    soot = 0.34 + 0.66 * (1.0 - zn) ** 0.65 + 0.18 * np.exp(-((X / 0.30) ** 2 + ((Z - 0.45) / 0.22) ** 2))
    Y = SU.D_BACK + 0.003 + np.maximum(H, -0.010) * fade + 0.0015
    Pg = np.stack([X, Y, Z], -1)
    keep = inside[:-1, :-1] & inside[1:, :-1] & inside[:-1, 1:] & inside[1:, 1:]
    nz_, nx_ = X.shape
    ids = np.arange(nz_ * nx_).reshape(nz_, nx_)
    q = np.stack([ids[:-1, :-1], ids[:-1, 1:], ids[1:, 1:], ids[1:, :-1]], -1)[keep]
    used = np.unique(q)
    remap = np.full(nz_ * nx_, -1, np.int64)
    remap[used] = np.arange(len(used))
    s0 = mb.add_verts(Pg.reshape(-1, 3)[used])
    mb.add_faces((remap[q] + s0)[:, ::-1], 0)
    tones.append(np.clip(T * soot, 0.03, 2.0).ravel()[used])

    # ------------------------------------------------ cheeks
    y_back, y_front = SU.D_BACK, SU.D_FACE - 0.020
    ztop_c = SU.OPEN_TOP - SU.OPEN_R + 0.005
    for sgn in (-1, 1):
        dx, dy = sgn * (SU.OPEN_HW - SU.BACK_HW), y_front - y_back
        L = math.hypot(dx, dy)
        n = np.array([-sgn * dy, sgn * dx]) / L * (1.0)
        if sgn > 0:
            n = np.array([-dy, dx]) / L
        else:
            n = np.array([dy, -dx]) / L
        ts = np.arange(0.0, 1.0 + 1e-6, res / L)
        zz = np.arange(zb, ztop_c + res * 1.01, res)
        TT, ZZ = np.meshgrid(ts, zz)
        sU = TT * L
        sd = R.randint(0, 10 ** 6)
        RR = np.random.RandomState(sd)
        sds = _lattice(RR, 0.0, L, zb, ztop_c, 0.150, 0.230)
        Hc, Tc, _ = plates(RR, sU, ZZ, sds, depth=0.005, groove=0.0065)
        fadec = _soft(0.0, 0.05, ztop_c - ZZ) * _soft(0.0, 0.02, sU) * _soft(0.0, 0.03, L - sU)
        off = 0.002 + np.maximum(Hc, -0.009) * fadec
        xb = sgn * SU.BACK_HW + dx * TT
        yb = y_back + dy * TT
        Pc = np.stack([xb + n[0] * off, yb + n[1] * off, ZZ], -1)
        nzc, nxc = TT.shape
        s = mb.add_verts(Pc)
        idc = (s + np.arange(nzc * nxc)).reshape(nzc, nxc)
        qc = np.stack([idc[:-1, :-1], idc[:-1, 1:], idc[1:, 1:], idc[1:, :-1]], -1)
        # orientation: normals must point towards the opening centre
        e1 = Pc[0, 1] - Pc[0, 0]
        e2 = Pc[1, 0] - Pc[0, 0]
        nrm = np.cross(e1, e2)
        want = np.array([n[0], n[1], 0.0])
        if np.dot(nrm, want) < 0:
            qc = qc[..., ::-1]
        mb.add_faces(qc.reshape(-1, 4), 0)
        zn_c = np.clip((ZZ - zb) / (ztop_c - zb), 0, 1)
        soot_c = 0.30 + 0.70 * (1.0 - zn_c) ** 0.6
        # cheeks are lit a bit more at the front (soot thins out towards the opening)
        soot_c *= 0.8 + 0.5 * TT
        tones.append(np.clip(Tc * soot_c, 0.03, 2.0).ravel())

    tone = np.concatenate(tones)
    ob = mb.build("fireplace/firebox_stone", col, [mat_stone], smooth=True, sharp_angle=55, loc=SU.LOC)
    me = ob.data
    ca = me.color_attributes.new("tone", "FLOAT_COLOR", "POINT")
    arr = np.zeros((len(me.vertices), 4), np.float32)
    arr[:, 0] = tone[:len(me.vertices)]
    arr[:, 1] = tone[:len(me.vertices)] * 0.98
    arr[:, 2] = tone[:len(me.vertices)] * 0.95
    arr[:, 3] = 1.0
    ca.data.foreach_set("color", arr.ravel())
    return ob
