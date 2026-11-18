"""Write the two game-mode card pictures (build/18) from the reference portraits.

Run from build/assets:  python pipeline/game-modes/export_mode_cards.py
Reads reference/game-modes/<mode>.png (1024x1536) and writes
runtime/public/modes/<mode>.webp at 480x720, WebP quality 82, method 6.
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
for mode in ("ai-in-disguise", "humans-in-disguise"):
    source = ROOT / "reference" / "game-modes" / f"{mode}.png"
    target = ROOT / "runtime" / "public" / "modes" / f"{mode}.webp"
    image = Image.open(source).convert("RGB").resize((480, 720), Image.LANCZOS)
    image.save(target, "WEBP", quality=82, method=6)
    print(target.relative_to(ROOT), target.stat().st_size)
