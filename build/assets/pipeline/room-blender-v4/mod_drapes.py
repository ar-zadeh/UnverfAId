"""mod_drapes.py - the velvet window drapery of the XIII Room (W wall, around S.WINDOW).  See notes/drapes.md.

  cloth     two heavy velvet drapes (baked cloth simulation grids in assets/drapes/*.npz, refined + thickened here)
  (more parts are added by the helper modules below as they land)
"""
import math, os, sys, time
import numpy as np
import bpy
import rb_spec as S
import rb_common as rb
import rb_materials as RM

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import mod_drapes_np as NP
import mod_drapes_cloth as CL

NAME = "drapes"

PREVIEW = {
    "dr_front": dict(loc=(0.4, 1.9, 1.65), look_at=(-2.8, 1.9, 1.55), lens=24.0),
    "dr_F": dict(loc=(-0.3, -0.2, 1.6), look_at=(-2.7, 1.1, 1.5), lens=30.0),
    "dr_D": dict(loc=(-0.3, 4.2, 1.6), look_at=(-2.7, 2.7, 1.5), lens=30.0),
}

PANEL_FILES = {"F": "F_s5F1", "D": "D_s5D0"}


def build():
    col = rb.collection("V4 | " + NAME)
    t0 = time.time()
    velvet = RM.get("velvet_curtain_green")
    out = {}
    for key, fn in PANEL_FILES.items():
        P, meta = CL.load_grid(fn)
        Pf = NP.catmull_resample(P, 2, 2)
        mesh = NP.NpMesh()
        info = CL.shell_from_grid(Pf, mesh, mats_front=0, mats_back=0, h_cell=meta["h"], k=2, seed=11 if key == "F" else 23)
        ob = mesh.to_object("drapes/drape_" + key, col, [velvet])
        out[key] = mesh.counts()
    out.update(rb.stats(col))
    out["t"] = round(time.time() - t0, 1)
    return out
