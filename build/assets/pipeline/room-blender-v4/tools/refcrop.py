"""Crop / enlarge / brighten a region of one of the four reference photos.

  python -I refcrop.py <view> [x0 y0 x1 y1] [--scale 3] [--gamma 0.6] [--gain 1.25] [--out file.png]

view : main | fromwindow | fireplace | fromdoor
box  : in ORIGINAL reference pixels (main 1586x992, fromwindow 1672x941, fireplace 1585x992, fromdoor 1585x992).
       omit for the whole image.
The photos are very dark; the default gamma 0.6 / gain 1.25 lifts the shadows so structure is visible.
Use --gamma 1 --gain 1 for the untouched pixels.  Prints the output path (open it with the Read tool).
"""
import sys, os, argparse
from PIL import Image
import numpy as np

REFDIR = r"G:/AIagainstHumanity/Pictures/Environment"
FILES = {
    "main": "ChatGPT Image Sep 26, 2026, 02_06_56 PM.png",
    "fromwindow": "exec-d509296c-5efc-4d0b-b262-9acb850c6b61.png",
    "fireplace": "exec-90e974df-41fc-482c-bf34-5b9b2108f71b.png",
    "fromdoor": "exec-38ee95a9-2b8d-49da-b80d-9598b7df2a15.png",
}
OUTDIR = r"G:/AIagainstHumanity/room_build/v4/previews/_crops"


def lift(im, gamma, gain):
    a = np.asarray(im.convert("RGB")).astype(np.float32) / 255.0
    a = np.clip((a ** gamma) * gain, 0, 1)
    return Image.fromarray((a * 255).astype(np.uint8))


def load(view):
    return Image.open(os.path.join(REFDIR, FILES[view])).convert("RGB")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("view", choices=list(FILES))
    ap.add_argument("box", nargs="*", type=int)
    ap.add_argument("--scale", type=float, default=2.0)
    ap.add_argument("--gamma", type=float, default=0.6)
    ap.add_argument("--gain", type=float, default=1.25)
    ap.add_argument("--out", default="")
    a = ap.parse_args()
    im = load(a.view)
    W, H = im.size
    box = a.box if len(a.box) == 4 else [0, 0, W, H]
    x0, y0, x1, y1 = [int(v) for v in box]
    im = im.crop((max(0, x0), max(0, y0), min(W, x1), min(H, y1)))
    im = lift(im, a.gamma, a.gain)
    if a.scale != 1:
        im = im.resize((max(1, int(im.width * a.scale)), max(1, int(im.height * a.scale))), Image.LANCZOS)
    out = a.out or os.path.join(OUTDIR, f"ref_{a.view}_{x0}_{y0}_{x1}_{y1}.png")
    os.makedirs(os.path.dirname(out), exist_ok=True)
    im.save(out)
    print(out)
