"""mod_walls_bake.py - the wall texture bake (see mod_walls_gen.py for the layer / channel layout).

    python -I mod_walls_bake.py [D F W R] [--res 4096] [--out dir]
"""
import os, sys, json, math, time
import numpy as np
import cv2
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import rb_spec as S
import mod_walls_zones as Z
import mod_walls_gen as G
from mod_walls_gen import (fbm, norm01, smoothstep, poly_mask, srgb_encode, ALB_SCALE, WALL_U, WALL_SEED, STRIP_W, OUT_DIR,
                           PLASTER, PLASTER_WARM, DARKLAYER, FADED_COL, PAINT_LOW)


# ----------------------------------------------------------------------------------------------------- peel potentials
def zone_fields(wall, u0, u1, Hh, seed):
    """coarse (1 cm) potential maps: peel, dark, faded (0..1) + the brick polygons (wall metres)"""
    ppm = 100.0
    w_c, h_c = int(round((u1 - u0) * ppm)), int(round(Hh * ppm))
    peel_z, bricks = Z.zones(wall)

    def px(poly):
        return [((u - u0) * ppm, (Hh - z) * ppm) for u, z in poly]
    P = np.zeros((h_c, w_c), np.float32)
    D = np.zeros_like(P)
    F = np.zeros_like(P)
    for kind, strength, poly in peel_z:
        m = poly_mask(P.shape, px(poly), strength, blur=2.2)
        if kind == "peel":
            P = np.maximum(P, m)
        elif kind == "dark":
            D = np.maximum(D, m)
            P = np.maximum(P, m * 0.95)
        elif kind == "faded":
            F = np.maximum(F, m)
    for poly in bricks:                                       # exposed plaster margin around a brick patch
        m = poly_mask(P.shape, px(poly), 1.0)
        m = cv2.dilate(m, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13, 13)))
        m = cv2.GaussianBlur(m, (0, 0), 2.5)
        P = np.maximum(P, m)
        D = np.maximum(D, m * 0.6)
    # procedural background: sparse damp-driven peeling near the ceiling, corners, door/window frames
    zz = (Hh - (np.arange(h_c)[:, None] + 0.5) / ppm).astype(np.float32)
    uu = (u0 + (np.arange(w_c)[None, :] + 0.5) / ppm).astype(np.float32)
    n1 = fbm((h_c, w_c), (u1 - u0) / 0.9, 4, 0.55, seed + 31)
    edge = np.minimum(uu - u0, u1 - uu)
    prox = np.maximum(smoothstep(0.55, 0.0, edge), smoothstep(Hh - 0.6, Hh - 0.1, zz) * 0.8)
    prox = np.maximum(prox, 0.45 * smoothstep(1.3, 0.8, zz))
    bg = smoothstep(0.50, 0.72, n1) * (0.30 + 0.45 * prox) * 0.85
    P = np.maximum(P, bg)
    # dark clusters inside peeled areas: soot / old paper layer
    nd = fbm((h_c, w_c), (u1 - u0) / 0.45, 3, 0.5, seed + 41)
    D = np.maximum(D, smoothstep(0.58, 0.72, nd) * P)
    return P, D, F, bricks, ppm


def sample_map(M, ppm, u0, Hh, cu, cz):
    from scipy import ndimage as ndi
    yy = (Hh - np.asarray(cz)) * ppm - 0.5
    xx = (np.asarray(cu) - u0) * ppm - 0.5
    return ndi.map_coordinates(M, [yy, xx], order=1, mode="nearest")


PEEL_GAIN = {"D": 1.0, "F": 0.95, "W": 1.0, "R": 1.12}


def decide_states(leaves, P, D, F, ppm, u0, Hh, rng, wall):
    """per leaf: 0 intact, 1 faded, 2 peeled pale, 3 peeled dark"""
    n = len(leaves)
    cu, cz = leaves[:, 0], leaves[:, 1]
    p = sample_map(P, ppm, u0, Hh, cu, cz) * PEEL_GAIN[wall]
    dk = sample_map(D, ppm, u0, Hh, cu, cz)
    fd = sample_map(F, ppm, u0, Hh, cu, cz)
    r1 = rng.random(n); r2 = rng.random(n); r3 = rng.random(n)
    peff = p + 0.34 * (r1 - 0.5)
    state = np.zeros(n, np.int8)
    state[(peff > 0.36) & (peff <= 0.52) & (r2 < 0.80)] = 1
    peeled = peff > 0.52
    state[peeled] = 2
    state[peeled & ((dk + 0.30 * (r3 - 0.5)) > 0.52)] = 3
    fm = (fd + 0.25 * (r2 - 0.5)) > 0.45
    state[fm] = np.maximum(state[fm], 1)
    return state, p


# ----------------------------------------------------------------------------------------------------- cracks
def crack_canvas(shape, u0, ppm_x, ppm_y, Hh, rng, n, region_fn, length=(0.25, 1.1)):
    """thin branching random-walk cracks -> float32 canvas (1 on the crack) and the polylines (metres)"""
    H, W = shape
    cv = np.zeros((H, W), np.uint8)
    lines = []

    def walk(u, z, ang, L, depth):
        pts = [(u, z)]
        step = 0.018
        a = ang
        for _ in range(int(L / step)):
            a += rng.normal(0, 0.28)
            u += math.cos(a) * step
            z += math.sin(a) * step
            pts.append((u, z))
            if depth < 2 and rng.random() < 0.035:
                walk(u, z, a + rng.choice([-1, 1]) * rng.uniform(0.5, 1.1), L * rng.uniform(0.25, 0.5), depth + 1)
        lines.append(pts)
    for _ in range(n):
        u, z = region_fn(rng)
        walk(u, z, rng.uniform(0, 6.28), rng.uniform(*length), 0)
    for pts in lines:
        arr = np.array([[(uu - u0) * ppm_x, (Hh - zz) * ppm_y] for uu, zz in pts])
        w = 1 if rng.random() < 0.7 else 2
        cv2.polylines(cv, [np.round(arr).astype(np.int32)], False, 255, w, lineType=cv2.LINE_AA)
    return cv.astype(np.float32) / 255.0, lines


# ----------------------------------------------------------------------------------------------------- main bake
def bake(wall, W=4096, Hpx=2048, out_dir=OUT_DIR, verbose=True):
    t0 = time.time()
    log = (lambda *a: print(f"[{wall} {time.time() - t0:5.1f}s]", *a, flush=True)) if verbose else (lambda *a: None)
    seed = WALL_SEED[wall]
    rng = np.random.default_rng(seed)
    u0, u1 = WALL_U[wall]
    Hh = S.H
    width = u1 - u0
    shape = (Hpx, W)
    ppm_x, ppm_y = W / width, Hpx / Hh
    k = ppm_x / 731.0                                         # pixel-size factor relative to the 4096 px / 5.6 m bake
    log("leaves")
    leaves, meta = G.make_leaves(u0, u1, Hh, rng)
    nstrip = int(meta[:, 2].max()) + 1
    wa = fbm(shape, width / 0.075, 3, 0.5, seed + 7)
    wb = fbm(shape, width / 0.075, 3, 0.5, seed + 8)
    warp_u = ((wa - 0.5) * 0.020).astype(np.float32)
    warp_z = ((wb - 0.5) * 0.020).astype(np.float32)
    del wa, wb
    id_img, d_img, lx, ly = G.rasterize(leaves, W, Hpx, u0, ppm_x, ppm_y, Hh, warp_u, warp_z)
    del warp_u, warp_z
    log("raster done", len(leaves), "leaves")
    leaf_col, bright = G.leaf_tones(leaves, meta, rng, nstrip)
    paper, _ = G.paper_albedo(id_img, d_img, lx, ly, leaf_col, leaves, shape, width, ppm_x, seed)
    paper = G.add_flecks(paper, leaves, id_img, ppm_x, ppm_y, u0, Hh, rng)
    del lx, ly
    log("paper albedo")

    # ---------------------------------------------------------------- roll seams + large-scale ageing
    zz = (Hh - (np.arange(Hpx)[:, None] + 0.5) / ppm_y).astype(np.float32)
    seam = np.zeros((1, W), np.float32)
    for kk in range(1, int(width / STRIP_W) + 2):
        x = u0 + kk * STRIP_W + 0.12 * math.sin(kk * 1.7)
        j = int((x - u0) * ppm_x)
        if 1 <= j < W - 1:
            seam[0, j - 1:j + 1] = 1.0
    mottle = 0.70 + 0.62 * norm01(fbm(shape, width / 0.55, 5, 0.55, seed + 11))      # damp / fading +-30 %
    streak = fbm(shape, width / 0.06, 4, 0.6, seed + 12, aspect=0.07)                # water / mildew runs from the cornice
    streak = smoothstep(0.52, 0.80, streak) * np.exp(-(Hh - zz) / 0.75)
    ceil_dark = 1.0 - 0.38 * smoothstep(Hh - 0.75, Hh - 0.05, zz)
    ageing = mottle * (1.0 - 0.45 * streak) * ceil_dark * (1.0 - 0.22 * seam)
    paper *= ageing[..., None]
    fox = fbm(shape, width / 0.004, 2, 0.5, seed + 13)
    foxm = smoothstep(0.80, 0.90, fox) * smoothstep(0.50, 0.7, fbm(shape, width / 0.8, 3, 0.5, seed + 14))
    paper *= (1.0 - 0.45 * foxm)[..., None]
    del fox, foxm, streak, mottle
    log("ageing")

    # ---------------------------------------------------------------- peel decisions
    P, Dm, F, bricks, cppm = zone_fields(wall, u0, u1, Hh, seed)
    state, pot = decide_states(leaves, P, Dm, F, cppm, u0, Hh, rng, wall)
    cand = np.nonzero(state == 1)[0]
    rng.shuffle(cand)
    max_flaps = {"D": 70, "F": 40, "W": 80, "R": 90}[wall]
    flap_ids = []
    for kk in cand:
        if len(flap_ids) >= max_flaps:
            break
        cu, cz = leaves[kk, 0], leaves[kk, 1]
        if cz < S.DADO_H + 0.12 or cz > S.H - S.CORNICE_DROP - 0.12:
            continue
        if any((leaves[j, 0] - cu) ** 2 + (leaves[j, 1] - cz) ** 2 < 0.13 ** 2 for j in flap_ids):
            continue
        flap_ids.append(int(kk))
    flap_set = np.zeros(len(leaves), bool)
    flap_set[flap_ids] = True
    log("states: intact %d faded %d pale %d dark %d flaps %d" % tuple([int((state == s).sum()) for s in range(4)] + [len(flap_ids)]))

    paper_present = ((state <= 1) & ~flap_set)[id_img]
    pm = paper_present.astype(np.float32)
    del paper_present
    below = np.broadcast_to(zz < S.DADO_H + 0.015, shape)                    # painted plaster behind the wainscot
    pm[below] = 0.0
    pm_s = cv2.GaussianBlur(pm, (0, 0), 0.0026 * ppm_x)
    rag = fbm(shape, width / 0.014, 3, 0.62, seed + 21)
    rag2 = fbm(shape, width / 0.0035, 2, 0.5, seed + 22)
    alpha = smoothstep(0.43, 0.57, pm_s + 0.30 * (rag - 0.5) + 0.20 * (rag2 - 0.5))
    alpha[below] = 0.0
    del pm, pm_s, rag, rag2
    faded_px = ((state == 1) & ~flap_set)[id_img]
    fw = (0.50 + 0.30 * norm01(fbm(shape, width / 0.08, 2, 0.5, seed + 23))) * faded_px
    fcol = FADED_COL * (0.80 + 0.45 * norm01(fbm(shape, width / 0.1, 2, 0.5, seed + 24)))[..., None]
    paper = paper * (1 - fw[..., None]) + fcol * ageing[..., None] * fw[..., None]
    del fw, fcol, faded_px, ageing
    log("peel mask")

    # ---------------------------------------------------------------- cracks
    def crack_start(r):
        for _ in range(20):
            u = r.uniform(u0 + 0.1, u1 - 0.1)
            z = r.uniform(S.DADO_H + 0.1, S.H - 0.35)
            if sample_map(P, cppm, u0, Hh, [u], [z])[0] > 0.35:
                return u, z
        return r.uniform(u0 + 0.1, u1 - 0.1), r.uniform(S.DADO_H + 0.1, S.H - 0.35)
    cr, crack_lines = crack_canvas(shape, u0, ppm_x, ppm_y, Hh, rng, 26, crack_start)
    cr_soft = cv2.GaussianBlur(cr, (0, 0), 0.8)
    paper *= (1.0 - 0.30 * cr_soft)[..., None]
    log("cracks")

    # ---------------------------------------------------------------- layers under the paper
    low = norm01(fbm(shape, width / 1.6, 4, 0.55, seed + 31))
    mid = norm01(fbm(shape, width / 0.22, 4, 0.55, seed + 32))
    grain = fbm(shape, width / 0.004, 2, 0.5, seed + 33)
    plaster = PLASTER * (0.70 + 0.55 * low)[..., None] * (0.88 + 0.26 * mid)[..., None] * (0.93 + 0.14 * grain)[..., None]
    warm = smoothstep(0.50, 0.78, fbm(shape, width / 0.7, 4, 0.55, seed + 34))
    plaster = plaster * (1 - 0.55 * warm[..., None]) + PLASTER_WARM * (0.7 + 0.5 * mid)[..., None] * (0.55 * warm[..., None])
    run = smoothstep(0.55, 0.85, fbm(shape, width / 0.09, 3, 0.6, seed + 35, aspect=0.07)) * np.exp(-(Hh - zz) / 1.2)
    plaster *= (1 - 0.40 * run)[..., None]
    plaster *= (1.0 - 0.55 * cr_soft)[..., None]
    del warm, run, low, grain
    leaf_r = (0.65 + 0.85 * rng.random(len(leaves))).astype(np.float32)
    dark = DARKLAYER * leaf_r[id_img][..., None]
    dark *= (1.0 - 0.40 * smoothstep(0.70, 1.0, d_img))[..., None]
    dark *= (0.75 + 0.5 * mid)[..., None]
    dark_px = (state == 3)[id_img].astype(np.float32)
    dark_px = cv2.GaussianBlur(dark_px, (0, 0), 0.8)
    under = plaster * (1 - dark_px[..., None]) + dark * dark_px[..., None]
    del dark, plaster

    pa8 = (alpha > 0.5).astype(np.uint8)
    dist_out = cv2.distanceTransform(1 - pa8, cv2.DIST_L2, 3).astype(np.float32)
    dist_in = cv2.distanceTransform(pa8, cv2.DIST_L2, 3).astype(np.float32)
    gap = np.exp(-dist_out / (3.5 * k))
    under *= (1.0 - 0.62 * gap)[..., None]
    tide = np.exp(-((dist_out - 9 * k) / (3.5 * k)) ** 2)
    under = under * (1 - 0.30 * tide[..., None]) + PLASTER_WARM * (0.45 * 0.30 * tide[..., None])
    paint = PAINT_LOW * (0.7 + 0.6 * mid)[..., None]
    under = np.where(below[..., None], paint, under)
    del paint, gap, tide
    log("under layers")

    # ---------------------------------------------------------------- paper edge (pale cut edge)
    edge_in = np.exp(-dist_in / (1.6 * k))
    paper = paper * (1 + 0.55 * edge_in[..., None] * np.array([0.9, 0.85, 0.7], np.float32))
    del edge_in

    # ---------------------------------------------------------------- heights
    ordv = leaves[:, 12].astype(np.float32)[id_img]
    h_paper = 0.50 + 0.22 * (1 - smoothstep(0.25, 1.0, d_img)) + 0.06 * ordv + 0.20 * np.exp(-dist_in / (3.2 * k))
    h_paper += 0.05 * (fbm(shape, width / 0.005, 2, 0.5, seed + 41) - 0.5)
    h_paper -= 0.35 * cr_soft
    h_under = 0.42 + 0.30 * (fbm(shape, width / 0.03, 4, 0.55, seed + 42) - 0.5) + 0.10 * (fbm(shape, width / 0.004, 2, 0.5, seed + 43) - 0.5)
    dm = cv2.GaussianBlur((state == 3)[id_img].astype(np.float32), (0, 0), 1.0)
    h_under += 0.16 * dm * (0.6 + 0.4 * (1 - smoothstep(0.3, 1.0, d_img)))
    h_under -= 0.55 * cr_soft
    h_under -= 0.18 * np.exp(-dist_out / (2.5 * k))
    h_under = np.where(below, 0.45, h_under)
    del ordv, dm, dist_in, dist_out
    log("heights")

    # ---------------------------------------------------------------- recessed brick holes
    A = np.ones(shape, np.float32)
    brick_polys = []
    for poly in bricks:
        pts = np.array(poly, float)
        dense = []
        for i in range(len(pts)):
            a_, b_ = pts[i], pts[(i + 1) % len(pts)]
            nseg = max(2, int(np.hypot(*(b_ - a_)) / 0.035))
            for t in np.linspace(0, 1, nseg, endpoint=False):
                dense.append(a_ + (b_ - a_) * t + rng.normal(0, 0.009, 2))
        dense = np.array(dense)
        brick_polys.append([[float(x), float(y)] for x, y in dense])
        pxs = [((x - u0) * ppm_x, (Hh - z) * ppm_y) for x, z in dense]
        A = np.minimum(A, 1.0 - poly_mask(shape, pxs, 1.0))
    log("brick holes", len(brick_polys))

    # ---------------------------------------------------------------- geometry spec
    bulges = []
    cand_u = np.where((pot > 0.22) & (pot < 0.5) & (state == 0) & (leaves[:, 1] > S.DADO_H + 0.35)
                      & (leaves[:, 1] < S.H - S.CORNICE_DROP - 0.3))[0]
    rng.shuffle(cand_u)
    for kk in cand_u:
        if len(bulges) >= {"D": 5, "F": 3, "W": 6, "R": 7}[wall]:
            break
        cu, cz = float(leaves[kk, 0]), float(leaves[kk, 1])
        if any((b["u"] - cu) ** 2 + (b["z"] - cz) ** 2 < 0.8 ** 2 for b in bulges):
            continue
        bulges.append(dict(u=cu, z=cz, r=float(rng.uniform(0.14, 0.30)), h=float(rng.uniform(0.004, 0.009)), seed=int(rng.integers(1 << 30))))
    flaps = []
    for kk in flap_ids:
        lv = leaves[kk]
        flaps.append(dict(cu=float(lv[0]), cz=float(lv[1]), a=float(lv[2]), b=float(lv[3]), cs=float(lv[4]), sn=float(lv[5]), p=float(lv[6]),
                          l1=float(lv[7]), ph1=float(lv[8]), l2=float(lv[9]), ph2=float(lv[10]), asym=float(lv[11]),
                          curl=float(rng.uniform(0.35, 1.5)), lift=float(rng.uniform(0.006, 0.05)), twist=float(rng.normal(0, 0.15)),
                          seed=int(rng.integers(1 << 30)), side=int(rng.integers(0, 3))))
    trench = [pts for pts in crack_lines if len(pts) > 12][:10]

    # ---------------------------------------------------------------- encode + save
    os.makedirs(out_dir, exist_ok=True)
    dither = (np.random.default_rng(seed + 99).random((Hpx, W, 1)).astype(np.float32) - 0.5) / 255.0
    pimg = np.clip(srgb_encode(paper * ALB_SCALE) + dither, 0, 1)
    del paper
    Image.fromarray((pimg * 255 + 0.5).astype(np.uint8)).save(os.path.join(out_dir, f"paper_{wall}.png"), compress_level=3)
    del pimg
    uimg = np.clip(srgb_encode(under * ALB_SCALE) + dither, 0, 1)
    del under
    Image.fromarray((uimg * 255 + 0.5).astype(np.uint8)).save(os.path.join(out_dir, f"under_{wall}.png"), compress_level=3)
    del uimg
    mask = np.stack([alpha, np.clip(h_paper, 0, 1), np.clip(h_under, 0, 1), A], axis=-1)
    Image.fromarray((mask * 255 + 0.5).astype(np.uint8), "RGBA").save(os.path.join(out_dir, f"mask_{wall}.png"), compress_level=3)
    geo = dict(wall=wall, u0=u0, u1=u1, H=Hh, flaps=flaps, bulges=bulges, bricks=brick_polys,
               trenches=[[list(p) for p in t] for t in trench],
               counts=dict(intact=int((state == 0).sum()), faded=int((state == 1).sum()), pale=int((state == 2).sum()), dark=int((state == 3).sum())))
    with open(os.path.join(out_dir, f"geo_{wall}.json"), "w") as fh:
        json.dump(geo, fh)
    log("saved")
    return geo


def spec_signature():
    return dict(H=S.H, DADO_H=S.DADO_H, CORNICE_DROP=S.CORNICE_DROP, X_W=S.X_W, X_R=S.X_R, Y_F=S.Y_F, Y_D=S.Y_D,
                DOOR=[S.DOOR["cx"], S.DOOR["width"], S.DOOR["architrave_w"], S.DOOR["frame_top"]], ALB_SCALE=ALB_SCALE, version=1)


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("walls", nargs="*")
    ap.add_argument("--res", type=int, default=4096)
    ap.add_argument("--out", default=OUT_DIR)
    a = ap.parse_args()
    walls = a.walls or ["D", "F", "W", "R"]
    for w in walls:
        bake(w, W=a.res, Hpx=a.res // 2, out_dir=a.out)
    with open(os.path.join(a.out, "meta.json"), "w") as fh:
        json.dump(spec_signature(), fh)
