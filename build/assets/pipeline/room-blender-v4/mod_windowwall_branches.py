"""mod_windowwall_branches.py - bare winter tree branches outside the W window.

Space-colonization growth (attractors only where the window can actually be seen from inside the room), pipe-model radii,
Catmull-Rom smoothed tubes.  Three depth layers: near (just outside the wall), mid and far.  Everything is dark bark that
reads as a silhouette against the sky glow orchestrated elsewhere.
"""
import bpy, math, random
import numpy as np
from mathutils import Vector as V, kdtree, noise
import rb_spec as S
import rb_common as rb
import mod_windowwall_util as U
from mod_windowwall_util import MB

CY = S.WINDOW["cy"]
WW = S.WINDOW["width"]
Z0, Z1 = S.WINDOW["z0"], S.WINDOW["z1"]

# (name, x_near, x_far, y-range, z-range, n_attractors, step, kill, infl, r_tip, seed)
LAYERS = [
    ("near", -3.35, -4.30, (-3.0, 9.0), (-0.5, 6.5), 8000, 0.042, 0.062, 1.6, 0.0034, 11),
    ("mid", -4.60, -7.20, (-4.0, 14.0), (-1.0, 9.5), 6000, 0.090, 0.130, 2.6, 0.0060, 23),
    ("far", -7.80, -12.0, (-7.0, 24.0), (-1.5, 13.0), 3000, 0.200, 0.300, 5.0, 0.0130, 37),
]


def viewpoints():
    pts = [v["loc"] for v in S.CAMERAS.values()]
    for x in (-1.5, 0.5, 2.3):
        for y in (-2.2, 0.0, 2.2):
            for z in (1.2, 1.9):
                pts.append((x, y, z))
    return np.array(pts, dtype=np.float64)


def visible_mask(Q, P, margin=0.12):
    """Q (N,3) points outside, P (M,3) viewpoints inside.  True where the sight line Q->P crosses the window opening."""
    y0, y1 = CY - WW / 2 + 0.075 - margin, CY + WW / 2 - 0.075 + margin
    z0, z1 = Z0 + 0.065 - margin, Z1 - 0.07 + margin
    ok = np.zeros(len(Q), dtype=bool)
    for p in P:
        dx = Q[:, 0] - p[0]
        with np.errstate(divide="ignore", invalid="ignore"):
            s = (S.X_W - p[0]) / dx
        hy = p[1] + s * (Q[:, 1] - p[1])
        hz = p[2] + s * (Q[:, 2] - p[2])
        ok |= (s > 0) & (s < 1) & (hy > y0) & (hy < y1) & (hz > z0) & (hz < z1)
    return ok


def colonize(layer, P):
    name, xn, xf, yr, zr, n_attr, step, kill, infl, r_tip, seed = layer
    rnd = np.random.default_rng(seed)
    pts = []
    tries = 0
    while sum(len(p) for p in pts) < n_attr and tries < 60:
        tries += 1
        c = np.column_stack([rnd.uniform(xf, xn, 40000), rnd.uniform(*yr, 40000), rnd.uniform(*zr, 40000)])
        pts.append(c[visible_mask(c, P)])
    A = np.vstack(pts)[:n_attr]
    if len(A) == 0:
        return [], [], []
    # roots: a handful of limbs entering from the edges of the occupied region
    lo, hi = A.min(axis=0), A.max(axis=0)
    nodes = []
    parents = []
    nroots = 7
    for k in range(nroots):
        side = k % 4
        if side == 0:
            r = np.array([rnd.uniform(xf, xn), lo[1] - 0.3, rnd.uniform(lo[2], hi[2])])
        elif side == 1:
            r = np.array([rnd.uniform(xf, xn), hi[1] + 0.3, rnd.uniform(lo[2], hi[2])])
        elif side == 2:
            r = np.array([rnd.uniform(xf, xn), rnd.uniform(lo[1], hi[1]), lo[2] - 0.3])
        else:
            r = np.array([rnd.uniform(xf, xn), rnd.uniform(lo[1], hi[1]), hi[2] + 0.3])
        nodes.append(r)
        parents.append(-1)
    nodes = [V(n) for n in nodes]
    Aw = [V(a) for a in A]
    alive = [True] * len(Aw)
    ndir = [V((0, 0, 1))] * len(nodes)
    for it in range(900):
        kd = kdtree.KDTree(len(nodes))
        for i, n in enumerate(nodes):
            kd.insert(n, i)
        kd.balance()
        acc = {}
        for ai, a in enumerate(Aw):
            if not alive[ai]:
                continue
            co, idx, dist = kd.find(a)
            if dist < kill:
                alive[ai] = False
                continue
            if dist < infl:
                d = (a - co) / dist
                if idx in acc:
                    acc[idx][0] += d
                    acc[idx][1] += 1
                else:
                    acc[idx] = [d.copy(), 1]
        if not acc:
            break
        new = []
        for idx, (dsum, cnt) in acc.items():
            d = dsum.normalized()
            d = (d * 0.62 + ndir[idx] * 0.38 + V((0, 0, 0.05))).normalized()
            j = V((rnd.normal(), rnd.normal(), rnd.normal())) * 0.10
            d = (d + j).normalized()
            p = nodes[idx] + d * step
            new.append((p, idx, d))
        for p, idx, d in new:
            nodes.append(p)
            parents.append(idx)
            ndir.append(d)
    return nodes, parents, r_tip


def build_tubes(mb, nodes, parents, r_tip, mat, sub=2, seed=0, wobble=0.12, r_cap=10.0):
    n = len(nodes)
    children = [[] for _ in range(n)]
    for i, p in enumerate(parents):
        if p >= 0:
            children[p].append(i)
    # pipe-model radii
    r = [0.0] * n
    size = [1] * n
    for i in range(n - 1, -1, -1):
        if not children[i]:
            r[i] = r_tip
        else:
            r[i] = sum(r[c] ** 3.0 for c in children[i]) ** (1 / 3.0)
            r[i] = min(max(r[i], r_tip), r_tip * r_cap)
        for c in children[i]:
            size[i] += size[c]
    # decompose the tree into chains: each node continues with its biggest child, the others start new chains at that node
    chains = []
    todo = [(None, i) for i in range(n) if parents[i] < 0]
    while todo:
        pnode, start = todo.pop()
        chain = [pnode, start] if pnode is not None else [start]
        cur = start
        while children[cur]:
            ch = sorted(children[cur], key=lambda c: -size[c])
            for other in ch[1:]:
                todo.append((cur, other))
            cur = ch[0]
            chain.append(cur)
        chains.append((pnode is not None, chain))
    count = 0
    for is_branch, chain in chains:
        if len(chain) < 2:
            continue
        P = [nodes[i] for i in chain]
        R = [r[i] for i in chain]
        if is_branch:                                # a side branch starts at the parent node but with its own (thin) radius
            R[0] = R[1] * 1.15
        pts, rad = [], []
        m = len(P)
        for k in range(m - 1):
            p0 = P[max(k - 1, 0)]
            p1, p2 = P[k], P[k + 1]
            p3 = P[min(k + 2, m - 1)]
            for s in range(sub):
                t = s / sub
                t2, t3 = t * t, t * t * t
                q = 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
                seglen = (p2 - p1).length
                q = q + V((noise.noise(q * 7.0 + V((seed, 1, 2))), noise.noise(q * 7.0 + V((3, seed, 4))), noise.noise(q * 7.0 + V((5, 6, seed))))) * (wobble * seglen)
                pts.append(q)
                rad.append(R[k] + (R[k + 1] - R[k]) * t)
        pts.append(P[-1])
        rad.append(R[-1])
        # thin the very thin ends: stop 1 ring early with a point cap
        sides = 6 if R[0] > 0.02 else (5 if R[0] > 0.006 else 4)
        mb.tube(pts, rad, mat, sides=sides, cap_start=False, cap_end=True, smooth=True)
        count += 1
    return count


def bark_material():
    m = bpy.data.materials.get("XIII/windowwall_bark")
    if m is not None:
        return m
    m = bpy.data.materials.new("XIII/windowwall_bark")
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    N, L = nt.nodes, nt.links
    out = N.new("ShaderNodeOutputMaterial")
    bs = N.new("ShaderNodeBsdfPrincipled")
    tr = N.new("ShaderNodeBsdfTranslucent")
    mix = N.new("ShaderNodeMixShader")
    tc = N.new("ShaderNodeTexCoord")
    nz = N.new("ShaderNodeTexNoise")
    ramp = N.new("ShaderNodeValToRGB")
    nz.inputs["Scale"].default_value = 18.0
    nz.inputs["Detail"].default_value = 6.0
    L.new(tc.outputs["Object"], nz.inputs["Vector"])
    ramp.color_ramp.elements[0].color = (0.010, 0.0095, 0.009, 1)
    ramp.color_ramp.elements[1].color = (0.030, 0.029, 0.030, 1)
    L.new(nz.outputs["Fac"], ramp.inputs["Fac"])
    L.new(ramp.outputs["Color"], bs.inputs["Base Color"])
    bs.inputs["Roughness"].default_value = 0.82
    tr.inputs["Color"].default_value = (0.040, 0.055, 0.085, 1)
    mix.inputs["Fac"].default_value = 0.04
    L.new(bs.outputs["BSDF"], mix.inputs[1])
    L.new(tr.outputs["BSDF"], mix.inputs[2])
    L.new(mix.outputs["Shader"], out.inputs["Surface"])
    return m


def build_branches(col):
    P = viewpoints()
    mat = bark_material()
    objs = []
    stats = {}
    for layer in LAYERS:
        nodes, parents, r_tip = colonize(layer, P)
        if not nodes:
            continue
        mb = MB("windowwall/branches_" + layer[0])
        nch = build_tubes(mb, nodes, parents, r_tip, mat, sub=2 if layer[0] != "far" else 1, seed=layer[-1])
        ob = mb.to_object(col, origin=(0, 0, 0), smooth_angle=None)
        ob.visible_shadow = False
        ob["rb_note"] = "outside branches: visible_shadow=False so they never dim the moon/sky light; delete or hide for a clear sky"
        objs.append(ob)
        stats[layer[0]] = dict(nodes=len(nodes), chains=nch, polys=len(ob.data.polygons))
    return objs, stats
