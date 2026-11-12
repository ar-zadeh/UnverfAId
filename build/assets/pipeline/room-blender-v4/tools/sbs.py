"""Side-by-side (or blended / difference) comparison of a Blender render and a reference photo.

  python -I sbs.py --render r.png --ref main [--box x0,y0,x1,y1] [--rbox x0,y0,x1,y1]
                   [--mode sbs|blend|diff] [--gamma 0.6] [--gain 1.25] [--height 760] --out cmp.png

--box  region in REFERENCE pixels (omit = whole photo).  The same NORMALISED region is cropped from the render
       unless --rbox (render pixels) is given - so for matching framings no other maths is needed.
sbs   : reference on the left, render on the right, both with the same shadow lift.
blend : 50/50 mix (alignment check).  diff : absolute difference of luminance-normalised images.
Prints the output path (open it with the Read tool).
"""
import argparse, os, sys
from PIL import Image
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from refcrop import load, lift


def parse_box(s):
    return [int(float(v)) for v in s.split(",")] if s else None


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--render", required=True)
    ap.add_argument("--ref", required=True)
    ap.add_argument("--box", default="")
    ap.add_argument("--rbox", default="")
    ap.add_argument("--mode", default="sbs", choices=["sbs", "blend", "diff"])
    ap.add_argument("--gamma", type=float, default=0.6)
    ap.add_argument("--gain", type=float, default=1.25)
    ap.add_argument("--height", type=int, default=760)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    ref = load(a.ref)
    rnd = Image.open(a.render).convert("RGB")
    RW, RH = ref.size
    box = parse_box(a.box) or [0, 0, RW, RH]
    rbox = parse_box(a.rbox)
    if rbox is None:
        sx, sy = rnd.width / RW, rnd.height / RH
        rbox = [int(box[0] * sx), int(box[1] * sy), int(box[2] * sx), int(box[3] * sy)]
    ref_c = lift(ref.crop(tuple(box)), a.gamma, a.gain)
    rnd_c = lift(rnd.crop(tuple(rbox)), a.gamma, a.gain)
    h = a.height
    ref_c = ref_c.resize((int(ref_c.width * h / ref_c.height), h), Image.LANCZOS)
    rnd_c = rnd_c.resize((ref_c.width, h), Image.LANCZOS)
    if a.mode == "sbs":
        out = Image.new("RGB", (ref_c.width * 2 + 8, h), (255, 0, 255))
        out.paste(ref_c, (0, 0))
        out.paste(rnd_c, (ref_c.width + 8, 0))
    elif a.mode == "blend":
        out = Image.blend(ref_c, rnd_c, 0.5)
    else:
        A = np.asarray(ref_c).astype(np.float32)
        B = np.asarray(rnd_c).astype(np.float32)
        out = Image.fromarray(np.clip(np.abs(A - B) * 1.5, 0, 255).astype(np.uint8))
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    out.save(a.out)
    print(a.out)
