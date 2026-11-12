"""rbm_arch_stone.py - floor tile, grout, marbles, soot, ash, sill, ceiling plaster, wood floor.  Part of the rbm_arch library."""
import bpy, math, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import rb_materials as RM
from rbm_arch_kit import *

PI = math.pi


def T(name):
    return os.path.join(TEX, name)


# =====================================================================================================================
# stone_floor_tile  -  dark grey slate / stone tile, cracked, dusty, chipped, damp sheen in places
# =====================================================================================================================
@RM.register("stone_floor_tile")
def _stone_floor_tile(m):
    b = NB(m, "stone_floor_tile")
    r1, r2, r3 = tile_rand(b)

    # ---- per-tile sampling of the 2.3 m joint-free slate scan (random offset + random mirroring per tile)
    flip_x = b.math("SUBTRACT", b.mul(b.math("GREATER_THAN", r2, 0.5), 2.0), 1.0)
    flip_y = b.math("SUBTRACT", b.mul(b.math("GREATER_THAN", b.fract(b.mul(r3, 3.7)), 0.5), 2.0), 1.0)
    sc_ = 1.0 / 2.3
    slate_vec = b.mapping(scale=b.comb(b.mul(flip_x, sc_), b.mul(flip_y, sc_), sc_), loc=b.comb(r1, r3, r2), label="slate map")
    t_diff = b.image(T("slate_diff.jpg"), "sRGB", vec=slate_vec, label="slate colour")
    t_rgh = b.image(T("slate_rough.png"), "Non-Color", vec=slate_vec, label="slate roughness")
    t_hgt = b.image(T("slate_height.png"), "Non-Color", vec=slate_vec, label="slate height")

    # ---- colour: scan * overall gain * tile tone * slow large-scale tone * cool/warm tint
    tone = b.mrange(r1, 0.0, 1.0, 0.80, 1.22, label="tile tone")
    lf = b.mrange(b.noise(scale=0.9, detail=4, rough=0.6), 0.30, 0.70, 0.80, 1.20, label="slow tone")
    mid = b.mrange(b.noise(scale=3.2, detail=3, rough=0.55), 0.30, 0.70, 0.88, 1.12, label="mid tone")
    gain = b.mul(b.mul(tone, lf), b.mul(mid, 0.98))
    tint = b.mix(r2, hexlin("#e9f1ff"), hexlin("#fff4ea"), label="tile tint")      # cool slate <-> warmer slate
    col = b.mix(1.0, t_diff.outputs["Color"], gain, blend="MULTIPLY")
    col = b.mix(1.0, col, tint, blend="MULTIPLY")

    # ---- cracks: long hairlines in some regions + a short fine network in patches
    zone1 = b.smooth(b.noise(scale=0.7, detail=2), 0.42, 0.64)
    crack_a = crack_lines(b, 2.0, 0.0011, warp=0.2, wiggle=0.003, seed_off=(3.1, 7.7, 1.3), active=zone1, label="major cracks")
    zone2 = b.smooth(b.noise(scale=1.3, detail=3), 0.57, 0.74)
    crack_b = crack_lines(b, 8.0, 0.0007, warp=0.05, wiggle=0.0015, seed_off=(9.4, 2.2, 5.5), active=zone2, label="fine cracks")
    cracks = b.sat(b.add(crack_a, b.mul(crack_b, 0.8)))

    # ---- edge chipping (bevel-detected) with a ragged noise threshold
    edge = edge_mask(b, 0.0025, 6, hi=0.30)
    ragged = b.noise(scale=48.0, detail=3, rough=0.6)
    chip_zone = b.smooth(b.add(ragged, b.mul(b.math("SUBTRACT", b.noise(scale=3.0, detail=2), 0.5), 0.5)), 0.56, 0.64)
    chip = b.mul(chip_zone, edge)                      # chipped, bright fresh stone only on some stretches of the arris
    edge_dirt = b.mul(b.invert(chip_zone), b.smooth(edge, 0.25, 0.8))

    # ---- dust film / damp patches / polish
    dust = dust_mask(b, amount=0.50, scale=2.6)
    dust = b.mul(dust, b.mrange(b.noise(scale=11.0, detail=3), 0.3, 0.7, 0.55, 1.0))
    damp_n = b.noise(scale=1.15, detail=4, rough=0.6, w=b.mul(r1, 9.0))
    damp = b.mul(b.smooth(damp_n, 0.60, 0.70), b.smooth(b.nz(), 0.6, 0.9))
    polish = b.smooth(b.noise(scale=0.65, detail=3), 0.45, 0.70)

    dust_col = b.ramp(b.noise(scale=7, detail=3), [(0.3, hexlin("#34332f")), (0.7, hexlin("#4a4943"))], label="dust colour")
    col = b.mix(b.mul(dust, 0.62), col, dust_col)
    col = b.mix(b.mul(cracks, 0.9), col, hexlin("#050606"))
    col = b.mix(b.mul(edge_dirt, 0.55), col, hexlin("#0c0b0a"))
    col = b.mix(b.mul(chip, 0.85), col, b.mix(0.5, hexlin("#5d6063"), hexlin("#454749")))
    col = b.mix(b.mul(damp, 0.55), col, b.mix(1.0, col, (0.45, 0.45, 0.5, 1.0), blend="MULTIPLY"))

    # ---- roughness
    rough = b.mrange(t_rgh.outputs["Color"], 0.30, 0.75, 0.30, 0.62, label="scan roughness")
    rough = b.add(rough, b.mrange(r1, 0.0, 1.0, -0.06, 0.08))
    rough = b.add(rough, b.mul(polish, -0.12))
    rough = b.mixf(dust, rough, 0.88)
    rough = b.mixf(cracks, rough, 0.85)
    rough = b.mixf(chip, rough, 0.80)
    rough = b.mixf(damp, rough, 0.12)
    rough = b.sat(rough)

    # ---- relief (stored height range +-3 mm; boosted for visibility)
    hgt = b.mul(b.math("SUBTRACT", t_hgt.outputs["Color"], 0.5), 3.0)
    hgt = b.mul(hgt, b.invert(b.mul(dust, 0.7)))
    hgt = b.math("SUBTRACT", hgt, b.mul(cracks, 0.12))
    nrm = b.bump(hgt, strength=1.0, dist=0.006)

    bs = b.principled(col, rough, 0.0, nrm, Coat_Weight=b.mul(damp, 0.55), Coat_Roughness=0.08)
    bs.inputs["Specular IOR Level"].default_value = 0.55
    return b.finish(bs)


# =====================================================================================================================
# grout  -  black dirty grout / dirt-filled joints
# =====================================================================================================================
@RM.register("grout")
def _grout(m):
    b = NB(m, "grout")
    grit = b.noise(scale=60.0, detail=6, rough=0.65, label="grit")
    sand = b.voronoi(scale=420.0, feature="F1", label="sand grains")
    clump = b.noise(scale=5.0, detail=4, rough=0.6, label="clumps")
    col = b.ramp(grit, [(0.30, hexlin("#0d0c0b")), (0.62, hexlin("#1d1b18")), (0.85, hexlin("#2b2823"))])
    col = b.mix(b.mrange(clump, 0.35, 0.75, 0.0, 0.7), col, hexlin("#060606"))
    d = dust_mask(b, amount=0.45, scale=4.0)
    col = b.mix(b.mul(d, 0.55), col, hexlin("#4a4741"))
    rough = b.mrange(sand.outputs["Distance"], 0.0, 0.8, 0.97, 0.80)
    rough = b.mixf(d, rough, 1.0)
    hgt = b.add(b.mul(b.invert(sand.outputs["Distance"]), 0.5), b.mul(grit, 0.8))
    nrm = b.bump(hgt, strength=1.0, dist=0.0015)
    bs = b.principled(col, rough, 0.0, nrm)
    bs.inputs["Specular IOR Level"].default_value = 0.35
    return b.finish(bs)
