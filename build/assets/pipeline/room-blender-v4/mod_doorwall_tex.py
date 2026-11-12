"""mod_doorwall_tex.py - generates the module's image textures with PIL + numpy (run with plain python, not inside Blender):

    python -I mod_doorwall_tex.py [name ...]        names: dial mount_woman mount_man  (default: all)

Writes into assets/doorwall/.  Deterministic (seeded).  Called automatically (subprocess) by the module if a file is missing.
"""
import os, sys, math
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "assets", "doorwall")
FONT_SERIF = "C:/Windows/Fonts/times.ttf"
FONT_SERIF_B = "C:/Windows/Fonts/timesbd.ttf"


def _blur_noise(rng, size, sigma, amp=1.0):
    """smooth gaussian noise (float FFT blur, no 8-bit banding), zero mean / unit std times amp."""
    w, h = size
    n = rng.standard_normal((h, w)).astype(np.float32)
    fy = np.fft.fftfreq(h)[:, None]
    fx = np.fft.rfftfreq(w)[None, :]
    g = np.exp(-2.0 * (math.pi ** 2) * (sigma ** 2) * (fx ** 2 + fy ** 2)).astype(np.float32)
    a = np.fft.irfft2(np.fft.rfft2(n) * g, s=(h, w)).astype(np.float32)
    a = (a - a.mean()) / (a.std() + 1e-8)
    return a * amp


def chaikin(pts, it=3, closed=True):
    pts = [tuple(p) for p in pts]
    for _ in range(it):
        out = []
        n = len(pts)
        rng_ = range(n) if closed else range(n - 1)
        for i in rng_:
            p, q = pts[i], pts[(i + 1) % n]
            out.append((0.75 * p[0] + 0.25 * q[0], 0.75 * p[1] + 0.25 * q[1]))
            out.append((0.25 * p[0] + 0.75 * q[0], 0.25 * p[1] + 0.75 * q[1]))
        pts = out
    return pts


# ------------------------------------------------------------------------------------------ dial
def make_dial(path, S=2048):
    rng = np.random.default_rng(7)
    R = S / 2 - 2
    cx = cy = S / 2
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    rr = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2) / R
    base = np.zeros((S, S, 3), np.float32)
    base[:] = (0.905, 0.885, 0.820)
    # age: yellowing towards the rim, mottled stains, a darker band near the edge
    age = np.clip((rr - 0.55) / 0.45, 0, 1) ** 1.6
    base *= (1 - 0.20 * age[..., None] * np.array([0.35, 0.55, 1.0]))
    st = _blur_noise(rng, (S, S), 90, 1.0) * 0.045 + _blur_noise(rng, (S, S), 22, 1.0) * 0.025 + _blur_noise(rng, (S, S), 4, 1.0) * 0.008
    base *= (1 + st[..., None] * np.array([1.0, 1.0, 1.25]))
    img = Image.fromarray((np.clip(base, 0, 1) * 255).astype(np.uint8))
    d = ImageDraw.Draw(img, "RGBA")
    # crazing - hairline cracks
    for _ in range(170):
        x, y = rng.uniform(0.1, 0.9) * S, rng.uniform(0.1, 0.9) * S
        a = rng.uniform(0, math.tau)
        pts = [(x, y)]
        for k in range(rng.integers(4, 12)):
            a += rng.normal(0, 0.45)
            L = rng.uniform(12, 55)
            x += math.cos(a) * L
            y += math.sin(a) * L
            pts.append((x, y))
        d.line(pts, fill=(60, 52, 40, int(rng.integers(40, 95))), width=2)
    ink = (22, 20, 20, 255)
    # minute track: two circles + 60 ticks
    for rad in (0.935, 0.865):
        d.ellipse([cx - rad * R, cy - rad * R, cx + rad * R, cy + rad * R], outline=ink, width=5)
    for m in range(60):
        a = math.tau * m / 60
        r0 = 0.865 * R
        r1 = 0.935 * R
        wd = 3
        if m % 5 == 0:
            r0 = 0.80 * R
            wd = 8
        d.line([(cx + math.sin(a) * r0, cy - math.cos(a) * r0), (cx + math.sin(a) * r1, cy - math.cos(a) * r1)], fill=ink, width=wd)
    # roman numerals, radial
    nums = ["XII", "I", "II", "III", "IIII", "V", "VI", "VII", "VIII", "IX", "X", "XI"]
    fs = int(0.20 * R)
    font = ImageFont.truetype(FONT_SERIF, fs)
    for i, t in enumerate(nums):
        a = math.tau * i / 12
        tw = d.textbbox((0, 0), t, font=font)
        w, h = tw[2] - tw[0], tw[3] - tw[1]
        tile = Image.new("RGBA", (w + 40, h + 40), (0, 0, 0, 0))
        td = ImageDraw.Draw(tile)
        td.text((20 - tw[0], 20 - tw[1]), t, font=font, fill=ink)
        # numeral drawn with its base towards the centre (upright at 12)
        rot = tile.rotate(-math.degrees(a), resample=Image.BICUBIC, expand=True)
        rad = 0.655 * R
        px = cx + math.sin(a) * rad - rot.width / 2
        py = cy - math.cos(a) * rad - rot.height / 2
        img.paste(rot, (int(px), int(py)), rot)
    # winding holes (8 and 4 o'clock), small brass rings
    d = ImageDraw.Draw(img, "RGBA")
    for sx in (-1, 1):
        hx, hy = cx + sx * 0.38 * R, cy + 0.215 * R
        d.ellipse([hx - 0.060 * R, hy - 0.060 * R, hx + 0.060 * R, hy + 0.060 * R], fill=(120, 92, 48, 255))
        d.ellipse([hx - 0.046 * R, hy - 0.046 * R, hx + 0.046 * R, hy + 0.046 * R], fill=(18, 14, 12, 255))
    # chips and rust freckles at the rim
    for _ in range(40):
        a = rng.uniform(0, math.tau)
        rad = rng.uniform(0.96, 0.995) * R
        s = rng.uniform(3, 11)
        x, y = cx + math.cos(a) * rad, cy + math.sin(a) * rad
        d.ellipse([x - s, y - s, x + s, y + s], fill=(70, 60, 46, int(rng.integers(90, 200))))
    # soft vignette to the rim + outside the circle = dark brass (hidden by the bezel)
    arr = np.asarray(img).astype(np.float32) / 255.0
    arr *= (1 - 0.35 * np.clip((rr - 0.93) / 0.07, 0, 1) ** 1.2)[..., None]
    arr[rr > 1.0] = (0.10, 0.07, 0.04)
    Image.fromarray((np.clip(arr, 0, 1) * 255).astype(np.uint8)).save(path)


# ------------------------------------------------------------------------------------------ silhouette mounts
def _paper(rng, W, H, base=(0.84, 0.80, 0.70)):
    arr = np.zeros((H, W, 3), np.float32)
    arr[:] = base
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    # darkening towards edges / corners (aged mount board) + lighter ellipse around the figure
    ex = (xx / W - 0.5) * 2
    ey = (yy / H - 0.5) * 2
    edge = np.clip(np.maximum(abs(ex), abs(ey)) - 0.55, 0, 1) / 0.45
    corner = np.clip(np.sqrt(ex ** 2 + ey ** 2) - 0.85, 0, 1) / 0.55
    arr *= (1 - 0.16 * edge[..., None] ** 1.5 * np.array([0.5, 0.8, 1.0]) - 0.18 * corner[..., None] * np.array([0.4, 0.7, 1.0]))
    oval = np.exp(-(ex ** 2 / 0.55 + ey ** 2 / 0.60) * 1.4)
    arr *= (1 + 0.07 * oval[..., None])
    st = _blur_noise(rng, (W, H), 70, 1.0) * 0.050 + _blur_noise(rng, (W, H), 18, 1.0) * 0.030 + _blur_noise(rng, (W, H), 3, 1.0) * 0.010
    arr *= (1 + st[..., None] * np.array([1.0, 1.0, 1.35]))
    # foxing spots
    img = Image.fromarray((np.clip(arr, 0, 1) * 255).astype(np.uint8))
    d = ImageDraw.Draw(img, "RGBA")
    for _ in range(190):
        x, y = rng.uniform(0, W), rng.uniform(0, H)
        s = rng.uniform(2, 10) * (W / 1024)
        dark = 0.5 + 0.5 * (abs(ex[int(min(H - 1, y)), int(min(W - 1, x))]) > 0.6)
        d.ellipse([x - s, y - s, x + s, y + s], fill=(110, 78, 40, int(rng.integers(25, 90) * dark)))
    # big brownish water stains near the corners
    for cxn, cyn in ((0.1, 0.1), (0.92, 0.14), (0.08, 0.9), (0.9, 0.93)):
        for _ in range(7):
            s = rng.uniform(0.04, 0.12) * W
            x, y = cxn * W + rng.normal(0, 0.05 * W), cyn * H + rng.normal(0, 0.05 * H)
            d.ellipse([x - s, y - s * 0.8, x + s, y + s * 0.8], fill=(122, 96, 62, int(rng.integers(8, 22))))
    return img


def _draw_poly(img, poly_norm, W, H, fill, ss=2, blur=0.8):
    big = Image.new("L", (W * ss, H * ss), 0)
    d = ImageDraw.Draw(big)
    d.polygon([(x * W * ss, y * H * ss) for x, y in poly_norm], fill=255)
    return big


WOMAN_PX = [(497, 735), (492, 700), (480, 665), (462, 630), (440, 598), (424, 570), (418, 545), (421, 528), (434, 520),
            (448, 512), (458, 503), (466, 494), (472, 486), (467, 480), (475, 474), (469, 466), (479, 458), (470, 449),
            (473, 441), (499, 428), (474, 417), (467, 396), (466, 372), (460, 350), (456, 330), (450, 310), (438, 290),
            (420, 270), (398, 254), (372, 243), (346, 238), (322, 240), (302, 248), (288, 262), (282, 282), (284, 300),
            (276, 306), (262, 306), (250, 316), (246, 334), (252, 352), (264, 364), (280, 372), (296, 378), (312, 392),
            (326, 410), (335, 440), (338, 470), (336, 500), (332, 528), (318, 545), (290, 562), (255, 585), (228, 608),
            (214, 628), (222, 650), (250, 690), (285, 725), (315, 752), (350, 764), (400, 766), (450, 752), (480, 742)]
WOMAN_ELL_PX = [(330, 262, 36, 24), (372, 262, 30, 22), (296, 300, 20, 18), (262, 330, 16, 15), (300, 392, 18, 16)]


def woman_shape(W=1024, H=1472):
    """right-facing profile of a woman with an updo, from the reference photo's crop pixels -> normalised texture coords."""
    sc = H / 725.0
    cxm, cym = 375.0, 487.5
    f = lambda x, y: (0.5 + (x - cxm) * sc / W, 0.5 + (y - cym) * sc / H)
    P = [f(x, y) for x, y in WOMAN_PX]
    ell = []
    for (x, y, rx, ry) in WOMAN_ELL_PX:
        u, v = f(x, y)
        ell.append((u, v, rx * sc / W, ry * sc / H))
    return P, ell


def man_shape(W=768, H=1024):
    """right-facing profile of a man in a bowler hat, stiff collar; normalised polygon (hat crown included)."""
    P = [(0.735, 0.452), (0.700, 0.470), (0.712, 0.482), (0.690, 0.494), (0.696, 0.512), (0.680, 0.546), (0.642, 0.572),
         (0.604, 0.600), (0.632, 0.628), (0.700, 0.662), (0.770, 0.722), (0.800, 0.800), (0.800, 0.880), (0.62, 0.900),
         (0.42, 0.900), (0.24, 0.880), (0.20, 0.780), (0.24, 0.700), (0.31, 0.650), (0.385, 0.620), (0.400, 0.570),
         (0.372, 0.500), (0.378, 0.420), (0.395, 0.372),
         (0.352, 0.335), (0.350, 0.28), (0.362, 0.225), (0.395, 0.180), (0.445, 0.157), (0.500, 0.150), (0.556, 0.157),
         (0.605, 0.180), (0.638, 0.225), (0.650, 0.28), (0.648, 0.335),
         (0.664, 0.385), (0.672, 0.412)]
    ell = [(0.50, 0.342, 0.235, 0.024)]                                  # hat brim
    return P, ell


def shape_mask(shape, W, H, smooth=3, ss=3):
    big = Image.new("L", (W * ss, H * ss), 0)
    d = ImageDraw.Draw(big)
    P, ell = shape
    Pm = chaikin(P, smooth, True)
    d.polygon([(x * W * ss, y * H * ss) for x, y in Pm], fill=255)
    for (ex, ey, rx, ry) in ell:
        d.ellipse([(ex - rx) * W * ss, (ey - ry) * H * ss, (ex + rx) * W * ss, (ey + ry) * H * ss], fill=255)
    return big.resize((W, H), Image.LANCZOS)


def trace_mask(W, H, ref="G:/AIagainstHumanity/Pictures/Environment/exec-d509296c-5efc-4d0b-b262-9acb850c6b61.png",
               box=(378, 172, 474, 324), fig_h=0.74):
    """silhouette traced from the reference photo's portrait (dark figure on the grey mount) -> smooth mask of size (W, H)."""
    from scipy import ndimage
    src = Image.open(ref).convert("L").crop(box)
    big = src.resize((src.width * 8, src.height * 8), Image.BICUBIC)
    a = np.asarray(big).astype(np.float32)
    hist, _ = np.histogram(a, bins=256, range=(0, 256))
    p = hist / hist.sum()
    w = np.cumsum(p)
    m = np.cumsum(p * np.arange(256))
    sb = (m[-1] * w - m) ** 2 / (w * (1 - w) + 1e-9)
    t = int(np.argmax(sb))
    mask = a < t
    mh, mw = mask.shape
    mask[: int(0.06 * mh), :] = False
    mask[-int(0.06 * mh):, :] = False
    mask[:, : int(0.05 * mw)] = False
    mask[:, -int(0.05 * mw):] = False
    lab, n = ndimage.label(mask)
    sizes = ndimage.sum(mask, lab, range(1, n + 1))
    blob = ndimage.binary_fill_holes(lab == 1 + int(np.argmax(sizes)))
    f = ndimage.gaussian_filter(blob.astype(np.float32), 6.0)
    ys, xs = np.where(f > 0.5)
    y0, y1, x0, x1 = ys.min(), ys.max(), xs.min(), xs.max()
    fig = f[y0:y1 + 1, x0:x1 + 1]
    sc = (fig_h * H) / fig.shape[0]
    fw, fh = int(fig.shape[1] * sc), int(fig.shape[0] * sc)
    fim = Image.fromarray((np.clip(fig, 0, 1) * 255).astype(np.uint8)).resize((fw, fh), Image.LANCZOS)
    fim = fim.filter(ImageFilter.GaussianBlur(1.2))
    # sharpen the soft edge: contrast curve around 0.5
    arr = np.asarray(fim).astype(np.float32) / 255.0
    arr = np.clip((arr - 0.5) * 6.0 + 0.5, 0, 1)
    fim = Image.fromarray((arr * 255).astype(np.uint8))
    out = Image.new("L", (W, H), 0)
    cxn = ((x0 + x1) / 2) / mw
    cyn = ((y0 + y1) / 2) / mh
    out.paste(fim, (int(cxn * W - fw / 2), int(cyn * H - fh / 2)))
    return out


def make_mount(path, mask, W, H, seed=3):
    """paper mount board with foxing + the black cut-out silhouette (mask: 'L' image W x H)."""
    rng = np.random.default_rng(seed)
    img = _paper(rng, W, H)
    ink = Image.new("RGB", (W, H), (13, 12, 12))
    img.paste(ink, (0, 0), mask)
    img.save(path)


def main():
    os.makedirs(OUT, exist_ok=True)
    names = sys.argv[1:] or ["dial", "mount_woman", "mount_man"]
    for n in names:
        p = os.path.join(OUT, n + ".png")
        if n == "dial":
            make_dial(p)
        elif n == "mount_woman":
            W, H = 1024, 1472
            try:
                mask = trace_mask(W, H)
            except Exception as ex:
                print("trace failed, hand-drawn fallback:", ex)
                mask = shape_mask(woman_shape(W, H), W, H, smooth=2)
            make_mount(p, mask, W, H, seed=3)
        elif n == "mount_man":
            W, H = 768, 1024
            make_mount(p, shape_mask(man_shape(W, H), W, H, smooth=3), W, H, seed=5)
        print(p)


if __name__ == "__main__":
    main()
