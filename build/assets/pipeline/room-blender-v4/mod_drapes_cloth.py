"""mod_drapes_cloth.py - turn a baked cloth grid (assets/drapes/<name>.npz) into a thick, smooth, UV-mapped drape mesh.

Grid convention (see mod_drapes_sim.py): P[j, i] world position, i across the width (0 = leading / fringed edge), j down (0 = heading).
"""
import os, json, math
import numpy as np
import mod_drapes_np as NP

HERE = os.path.dirname(os.path.abspath(__file__))
ASSET_DIR = os.path.join(HERE, "assets", "drapes")


def load_grid(name):
    """-> (P float64 (A,B,3), meta dict).  Raises FileNotFoundError when the bake is missing."""
    p = os.path.join(ASSET_DIR, name + ".npz")
    d = np.load(p, allow_pickle=True)
    meta = json.loads(str(d["meta"]))
    return d["P"].astype(np.float64), meta


def smoothstep(x):
    x = np.clip(x, 0.0, 1.0)
    return x * x * (3 - 2 * x)


def _noise_field(A, B, spacing_cells, rng, amp):
    """smooth random field on an AxB grid, correlation ~spacing_cells cells, unit-ish amplitude * amp"""
    ca = max(2, int(math.ceil(A / spacing_cells)) + 2)
    cb = max(2, int(math.ceil(B / spacing_cells)) + 2)
    coarse = np.array([[rng.uniform(-1, 1) for _ in range(cb)] for _ in range(ca)])[:, :, None]
    ja = np.linspace(0, ca - 1.001, A)
    ib = np.linspace(0, cb - 1.001, B)
    # bilinear + smoothstep blend (cheap, smooth enough)
    j0 = ja.astype(int)
    i0 = ib.astype(int)
    fj = smoothstep(ja - j0)[:, None]
    fi = smoothstep(ib - i0)[None, :]
    c = coarse[:, :, 0]
    v = (c[j0][:, i0] * (1 - fj) * (1 - fi) + c[j0 + 1][:, i0] * fj * (1 - fi) + c[j0][:, i0 + 1] * (1 - fj) * fi
         + c[j0 + 1][:, i0 + 1] * fj * fi)
    return v * amp


def shell_from_grid(P, mesh, mats_front=0, mats_back=1, thick=0.004, hem_thick=0.009, hem_len=0.06, edge_thick_extra=0.002,
                    uv_scale=1.0, h_cell=0.03, k=2, wrinkle_amp=0.0015, seed=1, thick_fn=None):
    """Append a solid cloth shell (front surface, back surface, 4 edge strips) built from grid P (already refined) to NpMesh `mesh`.
    Returns dict(front_normals=(A,B,3), sgn=+-1, P=refined positions)."""
    A, B, _ = P.shape
    import random
    rng = random.Random(seed)
    P = P.copy()
    n0, sgn = NP.grid_normals(P)
    n0 = n0 * sgn          # natural orientation (di x dj)
    if wrinkle_amp > 0:
        w = _noise_field(A, B, 0.045 / (h_cell / k), rng, 1.0) + 0.5 * _noise_field(A, B, 0.018 / (h_cell / k), rng, 1.0)
        # wrinkles are stronger on lower parts (where the fabric hangs freely) and fade next to the heading
        fade = smoothstep(np.arange(A) / max(1, A - 1) * 6.0)[:, None]
        P = P + n0 * (w * wrinkle_amp * fade)[:, :, None]
        n0, sgn = NP.grid_normals(P)
        n0 = n0 * sgn
    # thickness field
    j = np.arange(A)
    # arc length down the middle for hem distance
    seg = np.linalg.norm(np.diff(P[:, B // 2, :], axis=0), axis=1)
    s_dn = np.concatenate([[0.0], np.cumsum(seg)])
    to_hem = s_dn[-1] - s_dn
    t = thick + (hem_thick - thick) * smoothstep(1.0 - to_hem / hem_len)
    T = np.broadcast_to(t[:, None], (A, B)).copy()
    if thick_fn is not None:
        T = thick_fn(T)
    # side edges get a little thicker (turned hems)
    ei = np.arange(B)
    side = np.minimum(ei, B - 1 - ei) * (0.03 / (h_cell / k))
    T = T + edge_thick_extra * (1.0 - smoothstep(side))[None, :]
    Va = P + n0 * (T[:, :, None] / 2)
    Vb = P - n0 * (T[:, :, None] / 2)
    nA = A * B
    V = np.vstack([Va.reshape(-1, 3), Vb.reshape(-1, 3)])
    # UV: rest-length coordinates
    di = np.linalg.norm(np.diff(P, axis=1), axis=2)
    dj = np.linalg.norm(np.diff(P, axis=0), axis=2)
    U = np.concatenate([np.zeros((A, 1)), np.cumsum(di, axis=1)], axis=1) * uv_scale
    Vv = np.concatenate([np.zeros((1, B)), np.cumsum(dj, axis=0)], axis=0) * uv_scale

    def quad_uv(Uq, Vq):
        a = (Uq[:-1, :-1], Vq[:-1, :-1])
        b = (Uq[:-1, 1:], Vq[:-1, 1:])
        c = (Uq[1:, 1:], Vq[1:, 1:])
        d = (Uq[1:, :-1], Vq[1:, :-1])
        return np.stack([np.stack([x[0].ravel(), x[1].ravel()], axis=1) for x in (a, b, c, d)], axis=1)

    uvq = quad_uv(U, -Vv)
    Fa = NP.grid_quads(A, B, 0)
    Fb = NP.grid_quads(A, B, nA)[:, ::-1]
    parts = []
    mesh_off = mesh.n
    mesh.add(V, Fa, mat=mats_front, uv=uvq, smooth=True)
    # replace: add() already offset Fa; add the back faces separately (indices relative to this V block)
    mesh.F.append(Fb + mesh_off)
    mesh.M.append(np.full(len(Fb), mats_back, dtype=np.int32))
    mesh.S.append(np.full(len(Fb), True))
    uvb = uvq.copy()
    uvb[:, :, 0] *= -1.0
    mesh.UV.append(uvb)

    def strip(fa, fb, ba, bb, mat=mats_front, uvs=None):
        mesh.F.append(np.stack([fa, fb, bb, ba], axis=1) + mesh_off)
        mesh.M.append(np.full(len(fa), mat, dtype=np.int32))
        mesh.S.append(np.full(len(fa), True))
        mesh.UV.append(np.zeros((len(fa), 4, 2)) if uvs is None else uvs)

    idx = np.arange(A * B).reshape(A, B)
    idb = idx + nA
    # left edge (i=0): (f[j,0], f[j+1,0], b[j+1,0], b[j,0])
    strip(idx[:-1, 0], idx[1:, 0], idb[:-1, 0], idb[1:, 0])
    # right edge (i=B-1): reversed
    mesh.F.append(np.stack([idb[:-1, B - 1], idb[1:, B - 1], idx[1:, B - 1], idx[:-1, B - 1]], axis=1) + mesh_off)
    mesh.M.append(np.full(A - 1, mats_front, dtype=np.int32))
    mesh.S.append(np.full(A - 1, True))
    mesh.UV.append(np.zeros((A - 1, 4, 2)))
    # top edge (j=0): (f[0,i], b[0,i], b[0,i+1], f[0,i+1])
    mesh.F.append(np.stack([idx[0, :-1], idb[0, :-1], idb[0, 1:], idx[0, 1:]], axis=1) + mesh_off)
    mesh.M.append(np.full(B - 1, mats_front, dtype=np.int32))
    mesh.S.append(np.full(B - 1, True))
    mesh.UV.append(np.zeros((B - 1, 4, 2)))
    # bottom edge (j=A-1): reversed
    mesh.F.append(np.stack([idx[A - 1, :-1], idx[A - 1, 1:], idb[A - 1, 1:], idb[A - 1, :-1]], axis=1) + mesh_off)
    mesh.M.append(np.full(B - 1, mats_front, dtype=np.int32))
    mesh.S.append(np.full(B - 1, True))
    mesh.UV.append(np.zeros((B - 1, 4, 2)))
    mesh.n += 0   # NpMesh.add() already advanced n by len(V)
    return dict(P=P, n=n0, sgn=sgn, T=T, front_is_A=(sgn > 0))
