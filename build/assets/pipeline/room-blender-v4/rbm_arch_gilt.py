"""rbm_arch_gilt.py - gilt_trim: worn gold leaf over red bole and white gesso.  Part of the rbm_arch library."""
import bpy, math, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import rb_materials as RM
from rbm_arch_kit import *


@RM.register("gilt_trim")
def _gilt_trim(m):
    b = NB(m, "gilt_trim")
    # ---- leaf patches (irregular, ~9 cm): tone per patch + overlap seams -------------------------------------------
    warp = b.noise(scale=4.0, detail=2, color=True, label="patch warp")
    vv = b.vmath("ADD", b.base(), b.vmath("SCALE", b.vmath("SUBTRACT", warp, (0.5, 0.5, 0.5)), scale=0.03))
    patch = b.voronoi(vec=vv, scale=11.0, feature="F1", label="leaf patch")
    seam = b.voronoi(vec=vv, scale=11.0, feature="DISTANCE_TO_EDGE", label="leaf seam")
    ptone = b.bw(patch.outputs["Color"])
    seam_m = b.invert(b.smooth(seam.outputs["Distance"], 0.0, 0.0045))

    n_a = b.noise(scale=6.0, detail=4, rough=0.6, label="gold tone")
    tone = b.mixf(0.22, n_a, ptone)
    gold = b.ramp(tone, [(0.20, hexlin("#a37526")), (0.50, hexlin("#c79b3f")), (0.85, hexlin("#e8bf5c"))], label="gold leaf")
    gold = b.mix(b.mul(seam_m, 0.22), gold, hexlin("#7a5a1c"))

    # ---- wear masks ----------------------------------------------------------------------------------------------------
    edge = edge_mask(b, 0.0025, 6, hi=0.28)
    ragged = b.noise(scale=75.0, detail=3, rough=0.6)
    w_edge = b.smooth(b.add(b.mul(edge, 1.3), b.mul(b.math("SUBTRACT", ragged, 0.5), 1.4)), 0.50, 0.80)
    blot = b.smooth(b.noise(scale=7.5, detail=5, rough=0.62), 0.64, 0.74)
    scratch = b.smooth(b.noise(vec=b.mapping(scale=(60.0, 6.0, 60.0)), scale=1.0, detail=2), 0.64, 0.70)
    wear = b.sat(b.add(b.add(w_edge, b.mul(blot, 0.85)), b.mul(scratch, 0.5)))
    gesso_m = b.mul(wear, b.smooth(b.noise(scale=38.0, detail=3), 0.58, 0.68))
    gesso_m = b.mul(gesso_m, b.smooth(b.add(b.mul(edge, 0.8), blot), 0.35, 0.8))

    # ---- dirt: crevices + overall tarnish, craquelure, dust ----------------------------------------------------------
    cav = b.smooth(b.invert(b.ao(dist=0.03, samples=8)), 0.10, 0.85)
    tarnish = b.mrange(b.noise(scale=2.4, detail=4, rough=0.6), 0.3, 0.75, 0.10, 0.55)
    dirt = b.sat(b.add(b.mul(cav, 0.95), b.mul(tarnish, 0.65)))
    cr = crack_lines(b, 55.0, 0.00022, warp=0.003, wiggle=0.0004, seed_off=(1.7, 4.2, 9.1),
                     active=b.smooth(b.noise(scale=2.0, detail=3), 0.35, 0.6), label="craquelure")
    dust = dust_mask(b, 0.55, 4.0)

    bole = b.mix(b.noise(scale=30.0, detail=2), hexlin("#5c2216"), hexlin("#7a3220"))
    col = b.mix(wear, gold, bole)
    col = b.mix(gesso_m, col, hexlin("#b8ad94"))
    col = b.mix(b.mul(dirt, 0.92), col, hexlin("#1f150b"))
    col = b.mix(b.mul(cr, 0.7), col, hexlin("#150e07"))
    col = b.mix(b.mul(dust, 0.6), col, hexlin("#5b5850"))

    metal = b.mul(b.invert(wear), b.invert(b.mul(dirt, 0.88)))
    metal = b.mul(metal, 0.82)                       # aged leaf is partly size/bole: keep some diffuse body so it reads in dim light
    metal = b.mul(metal, b.invert(b.mul(dust, 0.95)))
    metal = b.mul(metal, b.invert(b.mul(cr, 0.8)))

    rough = b.mrange(b.noise(scale=10.0, detail=4), 0.25, 0.75, 0.20, 0.42, label="burnish")
    rough = b.mixf(dirt, rough, 0.72)
    rough = b.mixf(wear, rough, 0.58)
    rough = b.mixf(gesso_m, rough, 0.90)
    rough = b.mixf(dust, rough, 0.95)
    hgt = b.mul(b.math("SUBTRACT", b.noise(scale=420.0, detail=1), 0.5), 0.15)
    hgt = b.add(hgt, b.mul(b.invert(b.smooth(seam.outputs["Distance"], 0.0, 0.03)), 0.12))
    hgt = b.math("SUBTRACT", hgt, b.mul(cr, 0.5))
    hgt = b.math("SUBTRACT", hgt, b.mul(wear, 0.4))
    hgt = b.math("SUBTRACT", hgt, b.mul(gesso_m, 0.5))
    nrm = b.bump(hgt, strength=1.0, dist=0.0006)
    bs = b.principled(col, rough, metal, nrm)
    bs.inputs["Specular IOR Level"].default_value = 0.5
    return b.finish(bs)
