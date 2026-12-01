"""Export the unverifAId logo and the square icon from the source art.

Usage (from the repository root, Pillow and NumPy installed):
    python build/assets/pipeline/logo/export_logo.py build/assets/reference/logo/unverifAId-logo-source.png build/assets/runtime/client-assets

The source is the red rubber-stamp word "unverifAId" (681x318) on a near-black background. Writes:
- logo.png: the stamp with the background cut out to transparency, cropped to the stamp. The rough
  edges and the specks inside the letters become transparent or partly transparent, so the texture
  shows whatever sits behind the logo. Same pixel scale as the source.
- logo-icon.png: 128x128 square icon (favicon and the in-game top bar mark): the cream "AI" from the
  stamp on a near-black tile inside a rough red stamp frame.
The ready files are already in build/assets/runtime/client-assets/; run this only if the source changes,
then update their lines in build/assets/SHA256SUMS.txt.
"""
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

# Background cut: below LOW (max channel) is background, above HIGH is fully opaque ink. The source
# background is 16 with noise up to about 21.
BACKGROUND = 16.0
LOW, HIGH = 26.0, 96.0
PAD = 6
# The cream "AI" in source pixels (x0, y0, x1, y1), a little wider than the letters.
AI_BOX = (448, 96, 570, 216)
ICON = 128
SUPER = 4  # draw the icon at 4x and downscale, for smooth rough edges
STAMP_RED = (176, 44, 28)
TILE = (16, 16, 16)


def cut_out(rgb):
    """Colour-to-alpha against the near-black background, returning straight (unpremultiplied) RGBA."""
    c = rgb.astype(np.float64)
    t = np.clip((c.max(axis=2) - LOW) / (HIGH - LOW), 0.0, 1.0)
    alpha = t * t * (3.0 - 2.0 * t)
    safe = np.maximum(alpha, 1e-6)[..., None]
    fg = (c - (1.0 - alpha[..., None]) * BACKGROUND) / safe
    fg = np.clip(fg, 0.0, 255.0)
    fg[alpha == 0] = 0.0
    out = np.dstack([fg, alpha * 255.0])
    return np.round(out).astype(np.uint8)


def crop_to_ink(rgba):
    ys, xs = np.nonzero(rgba[..., 3] > 0)
    h, w = rgba.shape[:2]
    x0, x1 = max(xs.min() - PAD, 0), min(xs.max() + PAD + 1, w)
    y0, y1 = max(ys.min() - PAD, 0), min(ys.max() + PAD + 1, h)
    return rgba[y0:y1, x0:x1]


def cream_letters(rgba):
    """The cream "AI" alone: inside AI_BOX, keep only pixels whose ink is cream rather than red."""
    x0, y0, x1, y1 = AI_BOX
    part = rgba[y0:y1, x0:x1].copy()
    r, g = part[..., 0].astype(np.float64), part[..., 1].astype(np.float64)
    creamness = np.clip((g / np.maximum(r, 1.0) - 0.45) / 0.25, 0.0, 1.0)
    part[..., 3] = np.round(part[..., 3] * creamness).astype(np.uint8)
    return Image.fromarray(crop_to_ink(part), 'RGBA')


def rough_mask(size, seed):
    """Stamp-like speckle: two scales of blurred seeded noise; about a quarter of the ink drops out (1 = kept)."""
    rng = np.random.default_rng(seed)
    n = np.zeros((size, size))
    for cells, weight in ((size // 24, 0.6), (size // 8, 0.4)):
        grid = Image.fromarray(np.uint8(rng.integers(0, 256, (cells, cells))), 'L')
        layer = grid.resize((size, size), Image.BICUBIC).filter(ImageFilter.GaussianBlur(SUPER / 2))
        n += weight * np.asarray(layer, dtype=np.float64) / 255.0
    cut = np.percentile(n, 25)
    return np.clip((n - cut) / 0.03, 0.0, 1.0)


def icon(letters):
    s = ICON * SUPER
    base = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    ImageDraw.Draw(base).rounded_rectangle((0, 0, s - 1, s - 1), radius=s // 7, fill=TILE + (255,))

    ring = Image.new('L', (s, s), 0)
    inset, width = s // 13, s // 13
    ImageDraw.Draw(ring).rounded_rectangle(
        (inset, inset, s - 1 - inset, s - 1 - inset), radius=s // 16, outline=255, width=width
    )
    ring_alpha = np.asarray(ring, dtype=np.float64) / 255.0 * rough_mask(s, seed=7)
    red = Image.new('RGBA', (s, s), STAMP_RED + (0,))
    red.putalpha(Image.fromarray(np.uint8(np.round(ring_alpha * 255.0)), 'L'))
    base.alpha_composite(red)

    room = s - 2 * (inset + width) - s // 9
    scale = room / max(letters.width, letters.height)
    glyph = letters.resize((round(letters.width * scale), round(letters.height * scale)), Image.LANCZOS)
    base.alpha_composite(glyph, ((s - glyph.width) // 2, (s - glyph.height) // 2))
    return base.resize((ICON, ICON), Image.LANCZOS)


def main(src, out):
    os.makedirs(out, exist_ok=True)
    rgb = np.asarray(Image.open(src).convert('RGB'))
    rgba = cut_out(rgb)
    Image.fromarray(crop_to_ink(rgba), 'RGBA').save(os.path.join(out, 'logo.png'), optimize=True)
    icon(cream_letters(rgba)).save(os.path.join(out, 'logo-icon.png'), optimize=True)


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
