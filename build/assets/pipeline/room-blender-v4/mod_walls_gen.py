"""mod_walls_gen.py - bakes the wall textures of the XIII Room (run with the system python:  python -I mod_walls_gen.py [D F W R] [--res 4096])

Per wall W (D, F, W, R)  ->  assets/walls/
    paper_W.png   sRGB RGB   albedo of the top damask paper (x ALB_SCALE brighter than the real albedo, the shader divides it again)
    under_W.png   sRGB RGB   everything below the paper: pale plaster, dark old layer, soot, cracks, brick-ish scabs (x ALB_SCALE)
    mask_W.png    RGBA       R paper alpha | G paper height | B under height | A wall alpha (0 = recessed brick hole)
    geo_W.json                geometry spec for mod_walls.py: flaps, bulges, brick patches, crack trenches
    meta.json                 the rb_spec values the bake used (H, door, ...) so the module can tell when it is stale
UV convention of the shell walls: u = x (D,F) or y (W,R) in metres, v = z in metres.  Image row 0 = z top.
The pattern is a field of overlapping rounded 'leaf' scales (read off the photos), peeled leaf by leaf, guided by the
peel zones in mod_walls_zones.py.  Everything is seeded -> deterministic.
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

try:
    import numba as nb
    HAVE_NUMBA = True
except Exception:                                          # pragma: no cover
    HAVE_NUMBA = False

OUT_DIR = os.path.join(HERE, "assets", "walls")
ALB_SCALE = 4.0                                            # stored albedo = real albedo * ALB_SCALE (shader multiplies by 1/ALB_SCALE)
WALL_U = {"D": (S.X_W, S.X_R), "F": (S.X_W, S.X_R), "W": (S.Y_F, S.Y_D), "R": (S.Y_F, S.Y_D)}
WALL_SEED = {"D": 1101, "F": 2202, "W": 3303, "R": 4404}
STRIP_W = 0.53                                             # wallpaper roll width -> vertical seams

# ----------------------------------------------------------------------------------------------------- palette (linear albedo)
LEAF_TINTS = np.array([[0.0100, 0.0320, 0.0265],           # teal
                       [0.0120, 0.0330, 0.0225],           # green
                       [0.0125, 0.0270, 0.0250],           # slate
                       [0.0110, 0.0270, 0.0190]], np.float32)  # olive
LEAF_TINT_P = np.array([0.46, 0.14, 0.36, 0.04])
FADED_COL = np.array([0.050, 0.068, 0.058], np.float32)    # thin / sun-bleached paper
PLASTER = np.array([0.150, 0.158, 0.150], np.float32)      # pale plaster
PLASTER_WARM = np.array([0.135, 0.120, 0.098], np.float32) # stained plaster
DARKLAYER = np.array([0.036, 0.031, 0.028], np.float32)    # old sooty layer
MORTAR = np.array([0.105, 0.100, 0.090], np.float32)
BRICK = np.array([0.060, 0.040, 0.034], np.float32)
PAINT_LOW = np.array([0.020, 0.040, 0.032], np.float32)    # dark painted plaster behind the wainscot
GOLD = np.array([0.30, 0.20, 0.06], np.float32)


# ----------------------------------------------------------------------------------------------------- tiny helpers
def srgb_encode(lin):
    lin = np.clip(lin, 0.0, 1.0)
    return np.where(lin <= 0.0031308, lin * 12.92, 1.055 * np.power(lin, 1 / 2.4) - 0.055)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def fbm(shape, cells, octaves=5, pers=0.5, seed=0, aspect=1.0, periodic=False):
    """smooth value noise ~[0,1].  cells = base cells across the width; each octave doubles it."""
    rng = np.random.default_rng(seed)
    out = np.zeros(shape, np.float32)
    amp, tot = 1.0, 0.0
    for o in range(octaves):
        cw = max(2, int(round(cells * 2 ** o)))
        ch = max(2, int(round(cw * shape[0] / shape[1] * aspect)))
        if periodic:
            g = rng.random((ch, cw)).astype(np.float32)
            g = np.pad(g, ((2, 2), (2, 2)), mode="wrap")
            up = cv2.resize(g, (int(shape[1] * (cw + 4) / cw), int(shape[0] * (ch + 4) / ch)), interpolation=cv2.INTER_CUBIC)
            oy, ox = int(shape[0] * 2 / ch), int(shape[1] * 2 / cw)
            up = up[oy:oy + shape[0], ox:ox + shape[1]]
        else:
            g = rng.random((ch + 1, cw + 1)).astype(np.float32)
            up = cv2.resize(g, (shape[1], shape[0]), interpolation=cv2.INTER_CUBIC)
        out += amp * up
        tot += amp
        amp *= pers
    out /= tot
    return out


def norm01(a, lo=2.0, hi=98.0):
    l, h = np.percentile(a[::4, ::4], [lo, hi])
    return np.clip((a - l) / (h - l + 1e-9), 0.0, 1.0)


def poly_mask(shape, pts_px, value=1.0, blur=0.0):
    m = np.zeros(shape, np.uint8)
    cv2.fillPoly(m, [np.round(np.array(pts_px)).astype(np.int32)], 255, lineType=cv2.LINE_AA)
    m = m.astype(np.float32) / 255.0 * value
    if blur > 0:
        m = cv2.GaussianBlur(m, (0, 0), blur)
    return m


# ----------------------------------------------------------------------------------------------------- the leaf kernel
def _raster_py(leaves, W, H, u0, ppm_x, ppm_y, ztop, warp_u, warp_z, id_img, d_img, lx_img, ly_img):   # pure numpy fallback
    n = leaves.shape[0]
    for k in range(n):
        cu, cz, a, b, cs, sn, p, l1, ph1, l2, ph2, asym = leaves[k, :12]
        R = max(a, b) * 1.35 + 0.04
        j0 = max(0, int((cu - R - u0) * ppm_x)); j1 = min(W, int((cu + R - u0) * ppm_x) + 1)
        i0 = max(0, int((ztop - (cz + R)) * ppm_y)); i1 = min(H, int((ztop - (cz - R)) * ppm_y) + 1)
        if j1 <= j0 or i1 <= i0:
            continue
        jj = np.arange(j0, j1)[None, :]
        ii = np.arange(i0, i1)[:, None]
        u = u0 + (jj + 0.5) / ppm_x + warp_u[i0:i1, j0:j1]
        z = ztop - (ii + 0.5) / ppm_y + warp_z[i0:i1, j0:j1]
        du, dz = u - cu, z - cz
        x = du * cs + dz * sn
        y = -du * sn + dz * cs
        nx = x / a
        ny = np.where(y > 0, y / (b * (1 + asym)), y / (b * (1 - asym)))
        phi = np.arctan2(ny, nx)
        r = (np.abs(nx) ** p + np.abs(ny) ** p) ** (1.0 / p)
        r = r / (1.0 + l1 * np.sin(3 * phi + ph1) + l2 * np.sin(5 * phi + ph2))
        m = r < 1.0
        sub = id_img[i0:i1, j0:j1]; sub[m] = k
        d_img[i0:i1, j0:j1][m] = r[m]; lx_img[i0:i1, j0:j1][m] = nx[m]; ly_img[i0:i1, j0:j1][m] = ny[m]


if HAVE_NUMBA:
    @nb.njit(cache=True)
    def _raster_nb(leaves, W, H, u0, ppm_x, ppm_y, ztop, warp_u, warp_z, id_img, d_img, lx_img, ly_img):
        n = leaves.shape[0]
        for k in range(n):
            cu = leaves[k, 0]; cz = leaves[k, 1]; a = leaves[k, 2]; b = leaves[k, 3]
            cs = leaves[k, 4]; sn = leaves[k, 5]; p = leaves[k, 6]
            l1 = leaves[k, 7]; ph1 = leaves[k, 8]; l2 = leaves[k, 9]; ph2 = leaves[k, 10]; asym = leaves[k, 11]
            R = max(a, b) * 1.35 + 0.04
            j0 = max(0, int((cu - R - u0) * ppm_x)); j1 = min(W, int((cu + R - u0) * ppm_x) + 1)
            i0 = max(0, int((ztop - (cz + R)) * ppm_y)); i1 = min(H, int((ztop - (cz - R)) * ppm_y) + 1)
            for i in range(i0, i1):
                z = ztop - (i + 0.5) / ppm_y
                for j in range(j0, j1):
                    u = u0 + (j + 0.5) / ppm_x
                    du = u + warp_u[i, j] - cu
                    dz = z + warp_z[i, j] - cz
                    x = du * cs + dz * sn
                    y = -du * sn + dz * cs
                    nx = x / a
                    if y > 0:
                        ny = y / (b * (1.0 + asym))
                    else:
                        ny = y / (b * (1.0 - asym))
                    phi = math.atan2(ny, nx)
                    r = (abs(nx) ** p + abs(ny) ** p) ** (1.0 / p)
                    r = r / (1.0 + l1 * math.sin(3.0 * phi + ph1) + l2 * math.sin(5.0 * phi + ph2))
                    if r < 1.0:
                        id_img[i, j] = k
                        d_img[i, j] = r
                        lx_img[i, j] = nx
                        ly_img[i, j] = ny
    raster = _raster_nb
else:
    raster = _raster_py


# ----------------------------------------------------------------------------------------------------- lattice
LEAF = dict(pitch=0.098, row=0.072, a=0.056, b=0.078)      # metres: centre spacing, row spacing, half width, half height


def make_leaves(u0, u1, ztop, rng, periodic_tile=None):
    """-> leaves (N,13) array: cu cz a b cos sin p l1 ph1 l2 ph2 asym order ; plus per-leaf (row, col, strip)"""
    pitch, row, A, B = LEAF["pitch"], LEAF["row"], LEAF["a"], LEAF["b"]
    rows = int(math.ceil((ztop + 0.3) / row)) + 2
    if periodic_tile:                                      # tile of periodic_tile x periodic_tile metres
        ncol = int(round(periodic_tile / pitch)); rows = int(round(periodic_tile / row)); rows += rows % 2
        pitch = periodic_tile / ncol; row = periodic_tile / rows
    else:
        ncol = int(math.ceil((u1 - u0) / pitch)) + 3
    nstrip = int(math.ceil((u1 - u0) / STRIP_W)) + 2
    strip_dz = rng.uniform(-0.035, 0.035, nstrip)
    out, meta = [], []
    for r in range(rows):
        for c in range(ncol):
            cu = u0 + (c + 0.5 * (r % 2) - (0 if periodic_tile else 1)) * pitch
            cz = ztop + 0.15 - r * row
            strip = int(max(0, (cu - u0) // STRIP_W)) if not periodic_tile else 0
            jit = 0.17 if not periodic_tile else 0.15
            cu += rng.uniform(-jit, jit) * pitch
            cz += rng.uniform(-jit, jit) * row + (strip_dz[strip] if not periodic_tile else 0.0)
            a = A * rng.uniform(0.90, 1.10)
            b = B * rng.uniform(0.90, 1.12)
            th = rng.normal(0, 0.16)
            p = rng.uniform(1.22, 1.60)
            out.append([cu, cz, a, b, math.cos(th), math.sin(th), p, rng.uniform(0.02, 0.07), rng.uniform(0, 6.28),
                        rng.uniform(0.01, 0.045), rng.uniform(0, 6.28), rng.uniform(0.04, 0.16), rng.random()])
            meta.append((r, c, strip))
    return np.array(out, np.float64), np.array(meta, np.int32)


def rasterize(leaves, W, H, u0, ppm_x, ppm_y, ztop, warp_u, warp_z):
    order = np.argsort(leaves[:, 12], kind="stable")       # draw order (random) -> overlaps
    lv = np.ascontiguousarray(leaves[order, :12])
    id_img = np.full((H, W), -1, np.int32)
    d_img = np.full((H, W), 2.0, np.float32)
    lx = np.zeros((H, W), np.float32)
    ly = np.zeros((H, W), np.float32)
    raster(lv, W, H, u0, ppm_x, ppm_y, ztop, warp_u, warp_z, id_img, d_img, lx, ly)
    id_img = np.where(id_img >= 0, order[np.maximum(id_img, 0)], -1).astype(np.int32)   # map back to original leaf index
    # holes (rare): nearest valid
    if (id_img < 0).any():
        m = (id_img >= 0).astype(np.uint8)
        _, lab = cv2.distanceTransformWithLabels(1 - m, cv2.DIST_L2, 3, labelType=cv2.DIST_LABEL_PIXEL)
        ys, xs = np.nonzero(m)
        tab = np.zeros(lab.max() + 1, np.int32)
        tab[lab[ys, xs]] = id_img[ys, xs]
        id_img = np.where(id_img >= 0, id_img, tab[lab])
        d_img = np.where(m > 0, d_img, 0.98)
    return id_img, d_img, lx, ly


# ----------------------------------------------------------------------------------------------------- paper albedo
def leaf_tones(leaves, meta, rng, nstrip):
    n = len(leaves)
    tint = rng.choice(4, size=n, p=LEAF_TINT_P)
    base = LEAF_TINTS[tint].copy()
    bright = np.exp(rng.normal(0.0, 0.15, n)).clip(0.62, 1.55).astype(np.float32)
    hue = rng.normal(0, 0.035, (n, 3)).astype(np.float32)
    col = base * bright[:, None] * (1.0 + hue)
    strip_t = (1.0 + rng.normal(0, 0.05, nstrip + 2)).astype(np.float32)
    col *= strip_t[meta[:, 2]][:, None]
    return col.astype(np.float32), bright


def paper_albedo(id_img, d_img, lx, ly, leaf_col, leaves, shape, width_m, ppm_x, seed):
    """top paper albedo (linear), shape (H,W,3)"""
    H, W = shape
    col = leaf_col[id_img]                                   # (H,W,3)
    # --- inside-leaf shading: darker towards the edge, lighter on the upper-left, brushed noise
    d = d_img
    rim = smoothstep(0.62, 1.0, d)
    shade = 1.0 - 0.20 * rim
    shade += 0.06 * (-lx * 0.45 + ly * 0.55) * smoothstep(0.2, 1.0, d)       # leaf-local pillow gradient
    # edge light: gradient of d points outwards; light from the upper-left
    gy, gx = np.gradient(cv2.GaussianBlur(d, (0, 0), 1.0))
    gl = np.sqrt(gx * gx + gy * gy) + 1e-6
    ndl = (-gx * 0.55 - gy * 0.83) / gl                      # image y is down; light comes from up-left
    shade += 0.10 * ndl * smoothstep(0.80, 1.0, d)
    # contact shadow: lower-order (underneath) leaf next to a higher-order one
    ordv = leaves[:, 12].astype(np.float32)[id_img]
    blur_o = cv2.GaussianBlur(ordv, (0, 0), 0.012 * ppm_x)
    shade *= 1.0 - 0.22 * np.clip((blur_o - ordv) * 5.0, 0, 1)
    # painterly mottling inside each leaf + fine paper tooth
    n_leaf = fbm(shape, width_m / 0.035, 3, 0.55, seed + 1)
    n_fine = fbm(shape, width_m / 0.006, 2, 0.5, seed + 2)
    shade *= (0.84 + 0.32 * n_leaf) * (0.95 + 0.10 * n_fine)
    col = col * shade[..., None]
    return col, d


def add_flecks(col, leaves, id_img, ppm_x, ppm_y, u0, ztop, rng, prob=0.22):
    """tiny gilt flecks at leaf tips (old gold printing)"""
    H, W = id_img.shape
    for k in range(len(leaves)):
        if rng.random() > prob:
            continue
        cu, cz, a, b, cs, sn = leaves[k, :6]
        side = 1.0 if rng.random() < 0.6 else -1.0
        tx, ty = 0.0, side * b * 0.93
        wu = cu + tx * cs - ty * sn
        wz = cz + tx * sn + ty * cs
        j = int((wu - u0) * ppm_x); i = int((ztop - wz) * ppm_y)
        r = int(rng.uniform(1.6, 3.0) * ppm_x / 700)
        r = max(r, 1)
        if j < r + 1 or i < r + 1 or j >= W - r - 1 or i >= H - r - 1:
            continue
        if id_img[i, j] != k:
            continue
        yy, xx = np.ogrid[-r - 1:r + 2, -r - 1:r + 2]
        m = np.clip(1.0 - np.sqrt(xx * xx + yy * yy) / (r + 0.5), 0, 1)
        sl = (slice(i - r - 1, i + r + 2), slice(j - r - 1, j + r + 2))
        g = GOLD * rng.uniform(0.6, 1.4)
        col[sl] = col[sl] * (1 - m[..., None] * 0.85) + g * (m[..., None] * 0.85)
    return col


