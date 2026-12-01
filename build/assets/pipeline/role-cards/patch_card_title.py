"""Replace the old game name at the top of the four role-card paintings with "unverifAId".

Usage (from the repository root, Pillow and NumPy installed):
    python build/assets/pipeline/role-cards/patch_card_title.py build/assets/reference/role-cards/original build/assets/reference/role-cards

Reads the untouched paintings (`original/<name>.png`, 1024x1536) and writes the patched ones next to it
under the same names, which `export_role_cards.py` then turns into the web files. Only the title line
changes; every pixel outside it is copied as is, so the gold frame, the emblem and the `-sign` crops are
untouched.

Each card printed "AI AGAINST HUMANITY" in light, widely spaced capitals: a geometric sans close to
Montserrat on the Hunter, Infiltrator and Mastermind cards, and a classical serif close to EB Garamond on
the Guardian card. For each card:
1. The old letters are found from their brightness over the paper, grown by a few pixels (they carry a
   dark sharpening fringe) and feathered.
2. Under that mask the paper is rebuilt: the smooth light and colour come from the surrounding paper
   (a Gaussian average that leaves the letters out), and the fine grain comes from a clean strip of the
   same card a little above or below, picked automatically.
3. "unverifAId" is drawn on the rebuilt paper in that face at the weight, size, letter-spacing, baseline
   and ink colour fitted to that card's old line, centred where the old line was centred, with the old
   line's edge softness and a little of the paper grain in the ink.

The fonts are `fonts/Montserrat-VariableFont_wght.ttf` and `fonts/EBGaramond-VariableFont_wght.ttf`, both
under the SIL Open Font License (`fonts/*-OFL.txt`), from github.com/google/fonts. With
Pillow 12.3 (FreeType, Raqm) and NumPy 1.26 the output matches the shipped PNGs byte for byte.
"""
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
FONTS = os.path.join(HERE, 'fonts')
SANS = 'Montserrat-VariableFont_wght.ttf'
SERIF = 'EBGaramond-VariableFont_wght.ttf'
TEXT = 'unverifAId'
SS = 4  # glyphs are drawn at 4x and scaled down

# Fitted to each card's old "AI AGAINST HUMANITY" line by rendering it in the font and matching the
# painting (glyph edges by least squares, then weight, size, baseline and softness by pixel error).
# box: the old line's ink box (x0, x1, y0, y1, inclusive, at about a quarter of the ink brightness);
# the new name is centred on its middle. track: extra space after each letter, in pixels.
CARDS = {
    '01-hunters': dict(font=SANS, box=(283, 739, 91, 109), wght=600, size=25.75, track=8.358, baseline=109.5, blur=0.5),
    '02-guardian': dict(font=SERIF, box=(264, 758, 92, 111), wght=500, size=29.75, track=8.497, baseline=111.75, blur=0.5),
    '03-infiltrator': dict(font=SANS, box=(246, 782, 77, 96), wght=425, size=27.25, track=12.128, baseline=96.75, blur=0.5),
    '04-mastermind': dict(font=SANS, box=(292, 731, 93, 110), wght=575, size=24.5, track=8.377, baseline=110.5, blur=0.5),
}

PAD_X, PAD_Y = 28, 14  # work area around the old line
GROW = 3  # pixels the old letters' mask is grown by
SIGMA = 6.0  # smooth paper light (Gaussian sigma, pixels)
GRAIN_IN_INK = 1.0  # how much paper grain shows through the new letters


def gaussian(a, sigma):
    """Separable Gaussian blur of a 2D or 3D float array (edges extended)."""
    r = int(3 * sigma + 0.5)
    k = np.exp(-0.5 * (np.arange(-r, r + 1) / sigma) ** 2)
    k /= k.sum()
    out = np.pad(a, [(r, r), (r, r)] + [(0, 0)] * (a.ndim - 2), mode='edge')
    out = np.apply_along_axis(lambda v: np.convolve(v, k, mode='valid'), 0, out)
    return np.apply_along_axis(lambda v: np.convolve(v, k, mode='valid'), 1, out)


def grow(mask, px):
    img = Image.fromarray(np.uint8(mask) * 255, 'L').filter(ImageFilter.MaxFilter(2 * px + 1))
    return np.asarray(img) > 0


def old_text_alpha(region):
    lum = region.mean(axis=2)
    bg = np.median(lum)
    ink = np.percentile(lum[lum > bg + 45], 85)
    return np.clip((lum - bg) / (ink - bg), 0.0, 1.0)


def pick_donor(card, y0, y1, x0, x1, avoid):
    """Vertical offset of the cleanest strip of paper (no lines, no glow edges) of the same size."""
    h = y1 - y0
    lum = card[..., :3].mean(axis=2)
    best = None
    for dy in range(-h - 40, h + 90):
        a, b = y0 + dy, y1 + dy
        if a < 42 or b > card.shape[0] or (a < avoid[1] and b > avoid[0]):
            continue
        strip = lum[a:b, x0:x1]
        detail = strip - gaussian(strip, SIGMA)
        score = float(np.abs(detail).max())
        if best is None or score < best[0]:
            best = (score, dy)
    return best[1]


def render_name(f, track, width, height, x_shift, baseline):
    """Coverage of TEXT (0..1, SS times larger), pens laid out with kerning plus `track`."""
    img = Image.new('L', (width * SS, height * SS), 0)
    d = ImageDraw.Draw(img)
    x = x_shift
    for i, c in enumerate(TEXT):
        d.text((x, baseline * SS), c, font=f, fill=255, anchor='ls')
        if i + 1 < len(TEXT):
            pair = TEXT[i:i + 2]
            x += f.getlength(c) + (f.getlength(pair) - f.getlength(c) - f.getlength(pair[1])) + track * SS
    return img


def patch(card, p):
    x0, x1, y0, y1 = p['box']
    X0, X1, Y0, Y1 = x0 - PAD_X, x1 + 1 + PAD_X, y0 - PAD_Y, y1 + 1 + PAD_Y
    region = card[Y0:Y1, X0:X1]
    H, W = region.shape[:2]

    # 1. The old letters, grown and feathered.
    letters = old_text_alpha(region) > 0.12
    inside = np.zeros_like(letters)
    inside[y0 - Y0 - 2:y1 - Y0 + 3, x0 - X0 - 2:x1 - X0 + 3] = True
    letters &= inside
    hole = grow(letters, GROW)
    weight = np.clip(gaussian(grow(hole, 1).astype(np.float64), 1.0) * 1.6, 0.0, 1.0)
    weight[hole] = 1.0

    # 2. Smooth light from the paper around the letters, grain from a clean strip of the same card.
    keep = (~grow(hole, 2)).astype(np.float64)
    light = gaussian(region * keep[..., None], SIGMA) / np.maximum(gaussian(keep, SIGMA), 1e-6)[..., None]
    dy = pick_donor(card, Y0, Y1, X0, X1, (Y0, Y1))
    donor = card[Y0 + dy:Y1 + dy, X0:X1]
    grain = donor - gaussian(donor, SIGMA)
    paper = light + grain
    clean = region * (1.0 - weight[..., None]) + paper * weight[..., None]

    # 3. The new name: fitted face, centred on the old line, the old ink colour with a little grain.
    old = old_text_alpha(region)
    ink = np.median(region[old > 0.95], axis=0)
    f = ImageFont.truetype(os.path.join(FONTS, p['font']), round(p['size'] * SS))
    f.set_variation_by_axes([p['wght']])
    probe = np.asarray(render_name(f, p['track'], W, H, 0, p['baseline'] - Y0))
    cols = np.nonzero((probe > 64).any(axis=0))[0]
    centre = ((x0 + x1 + 1) / 2 - X0) * SS
    shift = round(centre - (cols[0] + cols[-1] + 1) / 2)
    cover = render_name(f, p['track'], W, H, shift, p['baseline'] - Y0).resize((W, H), Image.LANCZOS)
    cover = cover.filter(ImageFilter.GaussianBlur(p['blur']))
    alpha = (np.asarray(cover, dtype=np.float64) / 255.0)[..., None]
    lum_grain = grain.mean(axis=2, keepdims=True) * GRAIN_IN_INK
    out = clean * (1.0 - alpha) + (ink + lum_grain) * alpha

    patched = card.copy()
    patched[Y0:Y1, X0:X1] = out
    return patched, dy


def main(src, out):
    os.makedirs(out, exist_ok=True)
    for name, p in CARDS.items():
        im = Image.open(os.path.join(src, f'{name}.png'))
        card = np.asarray(im.convert('RGB')).astype(np.float64)
        patched, dy = patch(card, p)
        result = Image.fromarray(np.uint8(np.clip(np.round(patched), 0, 255)), 'RGB')
        result.save(os.path.join(out, f'{name}.png'), optimize=True)
        print(f'{name}: grain from {dy:+d} px')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
