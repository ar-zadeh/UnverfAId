"""Build a reference-vs-render comparison board.

  python -I make_board.py --renders-dir G:/.../renders --tag "" --out board.png [--lift 1] [--views main,fromwindow,fireplace,fromdoor]

For every view it finds <renders-dir>/<view><tag>.png and stacks   [reference photo | Blender render]   rows.
--lift 1 applies the same shadow lift (gamma 0.6, gain 1.25) to both so dark detail is comparable;
--lift 0 shows the untouched pixels.
"""
import argparse, os, sys
from PIL import Image, ImageDraw, ImageFont
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from refcrop import load, lift

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--renders-dir", required=True)
    ap.add_argument("--tag", default="")
    ap.add_argument("--views", default="main,fromwindow,fireplace,fromdoor")
    ap.add_argument("--lift", type=int, default=1)
    ap.add_argument("--row-height", type=int, default=620)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    rows = []
    for v in [x for x in a.views.split(",") if x]:
        p = os.path.join(a.renders_dir, f"{v}{a.tag}.png")
        if not os.path.exists(p):
            print("missing", p)
            continue
        ref = load(v)
        rnd = Image.open(p).convert("RGB")
        if a.lift:
            ref, rnd = lift(ref, 0.6, 1.25), lift(rnd, 0.6, 1.25)
        h = a.row_height
        ref = ref.resize((int(ref.width * h / ref.height), h), Image.LANCZOS)
        rnd = rnd.resize((int(rnd.width * h / rnd.height), h), Image.LANCZOS)
        row = Image.new("RGB", (ref.width + rnd.width + 12, h + 30), (18, 18, 18))
        row.paste(ref, (0, 30))
        row.paste(rnd, (ref.width + 12, 30))
        d = ImageDraw.Draw(row)
        d.text((8, 8), f"{v}: reference photo", fill=(230, 230, 230))
        d.text((ref.width + 20, 8), f"{v}: Blender render", fill=(230, 230, 230))
        rows.append(row)
    if not rows:
        raise SystemExit("nothing to draw")
    W = max(r.width for r in rows)
    board = Image.new("RGB", (W, sum(r.height for r in rows)), (18, 18, 18))
    y = 0
    for r in rows:
        board.paste(r, (0, y))
        y += r.height
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    board.save(a.out)
    print(a.out)
