"""rbm_misc_tex.py - numpy-only texture synthesis for the "misc" material library (paper, bone, ivy ...).

Pure numpy + zlib (no PIL, no bpy) so that it runs inside Blender *and* in plain python.  Every generator is
deterministic (fixed seed) and cached on disk in  assets/mat_misc/ ; ``ensure(name)`` returns the path and
creates the file on first use.  All maps are TILEABLE unless stated otherwise (FFT synthesis / wrap-around splats).

Textures
  paper_grain_1k.png   RGB  R = fibre relief (0.5 = flat)   G = "formation" cloudiness (paper look-through)   B = micro speckle
                       tile = 0.10 m when mapped at scale 10 /m  (fibres ~ 1-3 mm)
  paper_text_2k.png    L    fake letter-press text lines, white = ink.  NOT tileable.  Covers 0.30 x 0.30 m at 1 /0.30 scale.
  ivy_leaf_1k.png      RGB  UV-space leaf venation: R = primary veins, G = secondary + reticulate net, B = lobed leaf mask-ish shading
"""
import os, struct, zlib, math
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
TEXDIR = os.path.join(HERE, "assets", "mat_misc")


# --------------------------------------------------------------------------------------- PNG writer
def write_png(path, arr):
    """arr: HxW (gray), HxWx3 or HxWx4; uint8, uint16 or float in [0,1]."""
    a = np.asarray(arr)
    if a.dtype.kind == "f":
        a = (np.clip(a, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8)
    if a.dtype == np.uint16:
        depth = 16
        a = a.astype(">u2")
    else:
        depth = 8
        a = a.astype(np.uint8)
    h, w = a.shape[:2]
    ch = 1 if a.ndim == 2 else a.shape[2]
    ctype = {1: 0, 3: 2, 4: 6}[ch]
    rows = a.reshape(h, -1).tobytes()
    stride = len(rows) // h
    raw = b"".join(b"\x00" + rows[y * stride:(y + 1) * stride] for y in range(h))

    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)

    png = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, depth, ctype, 0, 0, 0))
           + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    tmp = path + ".%d.part" % os.getpid()
    with open(tmp, "wb") as fh:
        fh.write(png)
    os.replace(tmp, path)          # atomic: several agents / sessions may build the same file
    return path


# --------------------------------------------------------------------------------------- basic fields
def _norm(a, lo=1.0, hi=99.0):
    p0, p1 = np.percentile(a, [lo, hi])
    return np.clip((a - p0) / max(p1 - p0, 1e-9), 0.0, 1.0).astype(np.float32)


def fft_noise(n, beta, seed, lowcut=0.0, highcut=0.5):
    """Tileable noise with power spectrum ~ 1/f^beta (beta ~ 0 white, 2 clouds, 3 smooth).  Returns float32, ~N(0,1)."""
    rng = np.random.default_rng(seed)
    w = rng.standard_normal((n, n)).astype(np.float32)
    F = np.fft.fft2(w)
    fx = np.fft.fftfreq(n)[:, None]
    fy = np.fft.fftfreq(n)[None, :]
    f = np.sqrt(fx * fx + fy * fy)
    f[0, 0] = 1.0
    filt = f ** (-beta / 2.0)
    filt[0, 0] = 0.0
    filt[f < lowcut] = 0.0
    filt[f > highcut] = 0.0
    out = np.fft.ifft2(F * filt).real.astype(np.float32)
    out -= out.mean()
    out /= max(out.std(), 1e-9)
    return out


def gauss_blur(a, sigma):
    """Tileable gaussian blur through FFT."""
    n = a.shape[0]
    fx = np.fft.fftfreq(n)[:, None]
    fy = np.fft.fftfreq(a.shape[1])[None, :]
    g = np.exp(-2.0 * (math.pi * sigma) ** 2 * (fx * fx + fy * fy))
    return np.fft.ifft2(np.fft.fft2(a) * g).real.astype(np.float32)


def splat_fibres(n, count, lmin, lmax, seed, curl=0.05, aniso=0.0, ang0=0.0):
    """Random fibres as wrap-around bilinear splats; returns float32 accumulation image."""
    rng = np.random.default_rng(seed)
    x = rng.uniform(0, n, count)
    y = rng.uniform(0, n, count)
    ang = rng.uniform(0, math.pi, count) * (1.0 - aniso) + ang0
    L = rng.uniform(lmin, lmax, count)
    k = rng.normal(0.0, curl, count)                   # curvature (rad per px)
    wgt = rng.uniform(0.35, 1.0, count)
    img = np.zeros(n * n, np.float32)
    steps = int(lmax) + 1
    for t in range(steps):
        alive = t < L
        if not alive.any():
            break
        xi = np.floor(x).astype(np.int64)
        yi = np.floor(y).astype(np.int64)
        fx = (x - xi).astype(np.float32)
        fy = (y - yi).astype(np.float32)
        w = (wgt * alive).astype(np.float32)
        for dx, dy, ww in ((0, 0, (1 - fx) * (1 - fy)), (1, 0, fx * (1 - fy)), (0, 1, (1 - fx) * fy), (1, 1, fx * fy)):
            idx = ((yi + dy) % n) * n + ((xi + dx) % n)
            np.add.at(img, idx, w * ww)
        ang = ang + k
        x = x + np.cos(ang)
        y = y + np.sin(ang)
    return img.reshape(n, n)


# --------------------------------------------------------------------------------------- paper grain
def paper_grain(path, n=1024, seed=11):
    fib = splat_fibres(n, int(n * n / 45), 10, 34, seed, curl=0.06)
    fib = gauss_blur(fib, 0.8)
    fib2 = splat_fibres(n, int(n * n / 140), 22, 60, seed + 1, curl=0.03)      # a few longer, fainter fibres
    fib2 = gauss_blur(fib2, 1.1)
    r = _norm(fib + 0.7 * fib2, 0.5, 99.5)
    # fibre relief: remove the mean so 0.5 = flat
    r = np.clip(0.5 + (r - r.mean()) * 1.1, 0, 1)
    # formation: multi-scale clouds (look-through mottling) + faint fibre imprint
    g = fft_noise(n, 2.3, seed + 2, lowcut=0.004, highcut=0.20) * 0.65 + fft_noise(n, 1.2, seed + 3, lowcut=0.02, highcut=0.4) * 0.35
    g = _norm(g, 2, 98)
    # micro speckle (filler / grain)
    b = _norm(fft_noise(n, 0.2, seed + 4, lowcut=0.15) + 0.6 * fft_noise(n, 0.0, seed + 5), 1, 99)
    return write_png(path, np.stack([r, g, b], axis=-1))


# --------------------------------------------------------------------------------------- fake printed text
def _stroke(img, x0, y0, x1, y1, w, ink):
    """Antialiased thick segment into img (distance field on a local window)."""
    pad = int(w) + 2
    xa, xb = int(min(x0, x1)) - pad, int(max(x0, x1)) + pad + 1
    ya, yb = int(min(y0, y1)) - pad, int(max(y0, y1)) + pad + 1
    xa, ya = max(xa, 0), max(ya, 0)
    xb, yb = min(xb, img.shape[1]), min(yb, img.shape[0])
    if xb <= xa or yb <= ya:
        return
    yy, xx = np.mgrid[ya:yb, xa:xb].astype(np.float32)
    dx, dy = x1 - x0, y1 - y0
    ll = dx * dx + dy * dy + 1e-9
    t = np.clip(((xx - x0) * dx + (yy - y0) * dy) / ll, 0, 1)
    d = np.hypot(xx - (x0 + t * dx), yy - (y0 + t * dy))
    v = np.clip(0.5 - (d - w * 0.5), 0, 1) * ink
    sub = img[ya:yb, xa:xb]
    np.maximum(sub, v, out=sub)


def _arc(img, cx, cy, rx, ry, a0, a1, w, ink, seg=7):
    pts = [(cx + rx * math.cos(a0 + (a1 - a0) * i / seg), cy + ry * math.sin(a0 + (a1 - a0) * i / seg)) for i in range(seg + 1)]
    for (p, q) in zip(pts[:-1], pts[1:]):
        _stroke(img, p[0], p[1], q[0], q[1], w, ink)


def _glyph(img, kind, x, base, xh, gw, w, ink):
    """Tiny pseudo-letters: x = left, base = baseline y (down positive), xh = x-height px, gw = glyph width px."""
    top = base - xh
    asc = base - xh * 1.55
    desc = base + xh * 0.55
    cx, cy = x + gw * 0.5, base - xh * 0.5
    rx, ry = gw * 0.45, xh * 0.5
    if kind == 0:      # o
        _arc(img, cx, cy, rx, ry, 0, 2 * math.pi, w, ink, 10)
    elif kind == 1:    # l / I
        _stroke(img, x + gw * 0.5, asc, x + gw * 0.5, base, w, ink)
    elif kind == 2:    # i
        _stroke(img, x + gw * 0.5, top, x + gw * 0.5, base, w, ink)
        _stroke(img, x + gw * 0.5, top - xh * 0.33, x + gw * 0.5, top - xh * 0.33, w * 1.1, ink)
    elif kind == 3:    # n
        _stroke(img, x + gw * 0.12, top, x + gw * 0.12, base, w, ink)
        _arc(img, x + gw * 0.5, top + ry * 0.9, gw * 0.38, ry * 0.9, math.pi, 2 * math.pi, w, ink, 6)
        _stroke(img, x + gw * 0.88, top + ry * 0.9, x + gw * 0.88, base, w, ink)
    elif kind == 4:    # e / c
        _arc(img, cx, cy, rx, ry, 0.35, 2 * math.pi - 0.35, w, ink, 9)
        _stroke(img, x + gw * 0.1, cy, x + gw * 0.92, cy, w * 0.9, ink)
    elif kind == 5:    # t
        _stroke(img, x + gw * 0.45, base - xh * 1.25, x + gw * 0.45, base, w, ink)
        _stroke(img, x + gw * 0.1, top, x + gw * 0.85, top, w * 0.9, ink)
    elif kind == 6:    # a / d
        _arc(img, cx - gw * 0.05, cy, rx * 0.85, ry, 0, 2 * math.pi, w, ink, 9)
        _stroke(img, x + gw * 0.85, top, x + gw * 0.85, base, w, ink)
    elif kind == 7:    # p / g
        _stroke(img, x + gw * 0.12, top, x + gw * 0.12, desc, w, ink)
        _arc(img, cx + gw * 0.05, cy, rx * 0.85, ry, 0, 2 * math.pi, w, ink, 9)
    elif kind == 8:    # u / v
        _stroke(img, x + gw * 0.12, top, x + gw * 0.12, base - ry * 0.7, w, ink)
        _arc(img, x + gw * 0.5, base - ry * 0.7, gw * 0.38, ry * 0.7, 0, math.pi, w, ink, 6)
        _stroke(img, x + gw * 0.88, top, x + gw * 0.88, base, w, ink)
    elif kind == 9:    # r / f
        _stroke(img, x + gw * 0.2, top, x + gw * 0.2, base, w, ink)
        _arc(img, x + gw * 0.55, top + ry * 0.5, gw * 0.35, ry * 0.5, math.pi, 1.7 * math.pi, w, ink, 5)
    elif kind == 10:   # h / b
        _stroke(img, x + gw * 0.12, asc, x + gw * 0.12, base, w, ink)
        _arc(img, x + gw * 0.52, top + ry * 0.9, gw * 0.38, ry * 0.9, math.pi, 2 * math.pi, w, ink, 6)
        _stroke(img, x + gw * 0.9, top + ry * 0.9, x + gw * 0.9, base, w, ink)
    elif kind == 11:   # s
        _arc(img, cx, top + ry * 0.5, rx * 0.8, ry * 0.5, -0.3, 1.5 * math.pi, w, ink, 6)
        _arc(img, cx, base - ry * 0.5, rx * 0.8, ry * 0.5, math.pi * 0.5, 2.3 * math.pi, w, ink, 6)
    else:              # m / w : two arches
        _stroke(img, x + gw * 0.05, top, x + gw * 0.05, base, w, ink)
        _arc(img, x + gw * 0.3, top + ry * 0.8, gw * 0.25, ry * 0.8, math.pi, 2 * math.pi, w, ink, 5)
        _arc(img, x + gw * 0.75, top + ry * 0.8, gw * 0.25, ry * 0.8, math.pi, 2 * math.pi, w, ink, 5)
        _stroke(img, x + gw * 1.0, top + ry * 0.8, x + gw * 1.0, base, w, ink)


def paper_text(path, n=2048, seed=21, size_m=0.30):
    rng = np.random.default_rng(seed)
    ppm = n / size_m                                   # pixels per metre
    img = np.zeros((n, n), np.float32)
    line_h = 0.0046 * ppm
    xh = 0.0017 * ppm
    gw0 = 0.0015 * ppm
    sw = 0.00020 * ppm                                 # stroke width
    margin = 0.02 * ppm
    y = margin
    freq = np.array([6, 7, 3, 7, 8, 4, 5, 3, 4, 4, 3, 5, 2], float)
    freq /= freq.sum()
    while y < n - margin:
        indent = margin + (0.012 * ppm if rng.random() < 0.15 else 0.0)
        big = rng.random() < 0.04
        k = 1.7 if big else 1.0
        x = indent
        x_end = n - margin - rng.uniform(0, 0.03) * ppm
        ink_line = rng.uniform(0.55, 1.0)
        if rng.random() < 0.10:                         # blank line / paragraph gap
            y += line_h * 1.3
            continue
        while x < x_end:
            wl = int(rng.integers(2, 9))                # word length
            for _ in range(wl):
                kind = int(rng.choice(13, p=freq))
                gw = gw0 * k * rng.uniform(0.8, 1.2)
                ink = ink_line * rng.uniform(0.6, 1.0)
                _glyph(img, kind, x, y + xh * k, xh * k, gw, sw * k * rng.uniform(0.85, 1.2), ink)
                x += gw * 1.18
                if x >= x_end:
                    break
            x += gw0 * rng.uniform(0.9, 1.7) * k
        y += line_h * k * (1.0 + (0.5 if big else 0.0))
    # letter-press unevenness
    img *= np.clip(0.8 + 0.25 * fft_noise(n, 2.0, seed + 1, lowcut=0.003), 0.3, 1.0)
    return write_png(path, img)


# --------------------------------------------------------------------------------------- ivy leaf venation (UV space)
def ivy_leaf(path, n=1024, seed=31):
    """UV-space venation of a palmate ivy leaf: base at (0.5, 0.04), tip at (0.5, 0.97); u across, v along (up).
    R = primary veins, G = secondary veins + reticulate net, B = soft lobe-shading (centre lighter)."""
    rng = np.random.default_rng(seed)
    P = np.zeros((n, n), np.float32)
    S = np.zeros((n, n), np.float32)

    def vein(img, pts, w0, w1, ink=1.0):
        for (a, b) in zip(pts[:-1], pts[1:]):
            for t in np.linspace(0, 1, 3, endpoint=False):
                pass
        m = len(pts) - 1
        for i, (a, b) in enumerate(zip(pts[:-1], pts[1:])):
            w = w0 + (w1 - w0) * i / max(m - 1, 1)
            _stroke(img, a[0] * n, (1 - a[1]) * n, b[0] * n, (1 - b[1]) * n, w, ink)

    def curve(p0, p1, bend, k=14):
        pts = []
        for i in range(k + 1):
            t = i / k
            x = p0[0] + (p1[0] - p0[0]) * t + bend[0] * math.sin(math.pi * t)
            y = p0[1] + (p1[1] - p0[1]) * t + bend[1] * math.sin(math.pi * t)
            pts.append((x, y))
        return pts

    base = (0.5, 0.05)
    tip = (0.5, 0.97)
    vein(P, curve(base, tip, (0.0, 0.0)), n * 0.012, n * 0.003)                        # midrib
    for sgn in (-1, 1):
        # two lateral primaries to the side lobes
        vein(P, curve(base, (0.5 + sgn * 0.40, 0.55), (sgn * 0.02, -0.04)), n * 0.010, n * 0.003)
        vein(P, curve((0.5, 0.20), (0.5 + sgn * 0.30, 0.78), (sgn * 0.02, -0.03)), n * 0.008, n * 0.0026)
        # secondaries off midrib and laterals
        for t in np.linspace(0.18, 0.85, 8):
            y0 = 0.05 + t * 0.92
            vein(S, curve((0.5, y0), (0.5 + sgn * rng.uniform(0.14, 0.26), min(y0 + rng.uniform(0.10, 0.18), 0.95)), (0, 0.01)),
                 n * 0.0045, n * 0.0016, 0.8)
        for t in np.linspace(0.2, 0.8, 5):
            sx = 0.5 + sgn * (0.40 * t)
            sy = 0.05 + (0.55 - 0.05) * t
            vein(S, curve((sx, sy), (sx + sgn * 0.10, sy + rng.uniform(0.07, 0.13)), (0, 0.01)), n * 0.0035, n * 0.0014, 0.7)
    # reticulate net from a periodic voronoi-ish ridge field (cheap: thresholded smooth noise gradient)
    f1 = fft_noise(n, 1.0, seed + 1, lowcut=0.03, highcut=0.16)
    f2 = fft_noise(n, 1.0, seed + 2, lowcut=0.03, highcut=0.16)
    net = np.clip(1.0 - np.minimum(np.abs(f1), np.abs(f2)) * 3.2, 0, 1) ** 3
    S = np.maximum(S, net * 0.55)
    P = gauss_blur(P, 0.9)
    S = gauss_blur(S, 0.8)
    yy, xx = np.mgrid[0:n, 0:n].astype(np.float32) / n
    shade = np.clip(1.0 - np.abs(xx - 0.5) * 1.6, 0, 1) * 0.6 + 0.4 * (1 - np.abs(yy - 0.5))
    return write_png(path, np.stack([np.clip(P, 0, 1), np.clip(S, 0, 1), np.clip(shade, 0, 1)], axis=-1))


# --------------------------------------------------------------------------------------- registry
_GEN = {
    "paper_grain_1k.png": paper_grain,
    "paper_text_2k.png": paper_text,
    "ivy_leaf_1k.png": ivy_leaf,
}


def ensure(name, regenerate=False):
    path = os.path.join(TEXDIR, name)
    if regenerate or not os.path.exists(path) or os.path.getsize(path) < 1000:
        _GEN[name](path)
    return path.replace("\\", "/")


if __name__ == "__main__":
    import sys, time
    names = sys.argv[1:] or list(_GEN)
    for nm in names:
        t = time.time()
        p = ensure(nm, regenerate=True)
        print(nm, "->", p, round(time.time() - t, 1), "s")
