"""Export the four illustrated role cards for the web.

Usage (from the repository root, Pillow installed):
    python build/assets/pipeline/role-cards/export_role_cards.py build/assets/reference/role-cards src/client/public/cards

Writes <key>.webp (640x960, quality 84) and <key>-sign.webp (160x160 crop of the emblem, quality 88)
for key in hunter, guardian, infiltrator, mastermind. The ready files are already in
build/assets/runtime/public/cards/; run this only if the source art changes. The source PNGs are made from
build/assets/reference/role-cards/original/ by patch_card_title.py (the game name line); run that first.
"""
import os
import sys

from PIL import Image

# source file, key, emblem centre (x, y) and half-size, in the 1024x1536 originals
CARDS = [
    ('01-hunters', 'hunter', (512, 423), 200),
    ('02-guardian', 'guardian', (512, 425), 222),
    ('03-infiltrator', 'infiltrator', (512, 415), 235),
    ('04-mastermind', 'mastermind', (507, 398), 236),
]

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
for name, key, (cx, cy), half in CARDS:
    im = Image.open(f'{src}/{name}.png').convert('RGB')
    im.resize((640, 960), Image.LANCZOS).save(f'{out}/{key}.webp', quality=84, method=6)
    sign = im.crop((cx - half, cy - half, cx + half, cy + half)).resize((160, 160), Image.LANCZOS)
    sign.save(f'{out}/{key}-sign.webp', quality=88, method=6)
