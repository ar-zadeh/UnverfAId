"""rbm_arch_surf.py - ceiling_plaster, floor_wood_dark, stone_window_sill.  Part of the rbm_arch library."""
import bpy, math, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import rb_materials as RM
from rbm_arch_kit import *

PH = os.path.join(TEX, "ph", "textures")


def ph(aid, kind, res="2k", ext="jpg"):
    return os.path.join(PH, aid, f"{aid}_{kind}_{res}.{ext}")


def T(name):
    return os.path.join(TEX, name)


# =====================================================================================================================
# ceiling_plaster  -  dark, stained, cracked ceiling plaster with water marks and flaking paint
# =====================================================================================================================
@RM.register("ceiling_plaster")
def _ceiling_plaster(m):
    b = NB(m, "ceiling_plaster")
    v15 = b.mapping(scale=1.0 / 1.5, label="plaster map")
    t_d = b.image(ph("plaster_grey_04", "diff"), "sRGB", vec=v15, label="plaster tone")
    t_r = b.image(ph("plaster_grey_04", "rough"), "Non-Color", vec=v15, label="plaster rough")
    lum = b.bw(t_d.outputs["Color"])
    base = b.ramp(lum, [(0.18, hexlin("#0e1112")), (0.42, hexlin("#1c2123")), (0.70, hexlin("#2f3638"))], label="dark plaster")
    base = b.mix(1.0, base, b.mrange(b.orand(), 0.0, 1.0, 0.92, 1.08), blend="MULTIPLY")

    # ---- water stains with tide marks, soot clouds
    wn = b.noise(scale=0.42, detail=5, rough=0.62, dist=0.35, label="water stain field")
    stain = b.smooth(wn, 0.50, 0.60)
    tide = b.invert(b.smooth(b.math("ABSOLUTE", b.math("SUBTRACT", wn, 0.52)), 0.0, 0.014))
    wn2 = b.noise(scale=1.1, detail=4, rough=0.6, label="stain field 2")
    stain2 = b.smooth(wn2, 0.58, 0.68)
    tide2 = b.invert(b.smooth(b.math("ABSOLUTE", b.math("SUBTRACT", wn2, 0.60)), 0.0, 0.016))
    soot = b.smooth(b.noise(scale=0.8, detail=4, rough=0.6), 0.52, 0.78)
    col = b.mix(b.mul(stain, 0.55), base, hexlin("#0a0b0b"))
    col = b.mix(b.mul(stain2, 0.40), col, hexlin("#0c0d0c"))
    col = b.mix(b.mul(b.add(tide, tide2), 0.30), col, hexlin("#54483a"))
    col = b.mix(b.mul(soot, 0.55), col, hexlin("#060707"))

    # ---- flaking paint exposing paler plaster, cracks
    fz = b.smooth(b.noise(scale=0.9, detail=2), 0.50, 0.68)
    flk_n = b.noise(scale=1.9, detail=6, rough=0.62, dist=0.3, label="flake field")
    flake = b.mul(b.smooth(flk_n, 0.60, 0.608), fz)
    flake_edge = b.mul(b.invert(b.smooth(b.math("ABSOLUTE", b.math("SUBTRACT", flk_n, 0.60)), 0.0, 0.012)), fz)
    col = b.mix(b.mul(flake, 0.85), col, b.ramp(b.noise(scale=14.0, detail=3), [(0.3, hexlin("#3b3d3b")), (0.7, hexlin("#55564f"))], label="bare plaster"))
    col = b.mix(b.mul(flake_edge, 0.35), col, hexlin("#6c6d68"))
    cz = b.smooth(b.noise(scale=1.4, detail=2), 0.40, 0.66)
    c_big = crack_lines(b, 1.0, 0.0016, warp=0.3, wiggle=0.004, seed_off=(4.0, 8.0, 2.0), active=cz, label="plaster cracks")
    c_fine = crack_lines(b, 6.0, 0.0006, warp=0.04, wiggle=0.0015, seed_off=(7.0, 3.0, 5.0), active=b.smooth(b.noise(scale=1.0, detail=3), 0.55, 0.72), label="hair cracks")
    cracks = b.sat(b.add(c_big, b.mul(c_fine, 0.7)))
    col = b.mix(b.mul(cracks, 0.9), col, hexlin("#030404"))
    cav = b.smooth(b.invert(b.ao(dist=0.25, samples=8)), 0.10, 0.9)
    col = b.mix(b.mul(cav, 0.55), col, hexlin("#050606"))

    # ---- roughness / relief
    rough = b.mrange(t_r.outputs["Color"], 0.3, 1.0, 0.58, 0.92, label="plaster rough")
    rough = b.mixf(flake, rough, 0.97)
    rough = b.mixf(b.mul(stain, 0.6), rough, 0.88)
    rough = b.mixf(cracks, rough, 0.9)
    hgt = b.mul(b.math("SUBTRACT", b.noise(scale=70.0, detail=4, rough=0.6), 0.5), 0.5)
    hgt = b.add(hgt, b.mul(b.math("SUBTRACT", b.noise(scale=9.0, detail=3), 0.5), 0.6))
    hgt = b.math("SUBTRACT", hgt, b.mul(flake, 0.7))
    hgt = b.math("SUBTRACT", hgt, b.mul(cracks, 0.6))
    nrm = b.bump(hgt, strength=1.0, dist=0.0015)
    bs = b.principled(col, rough, 0.0, nrm)
    bs.inputs["Specular IOR Level"].default_value = 0.4
    return b.finish(bs)


# =====================================================================================================================
# floor_wood_dark  -  dark worn floorboards (boards run along local X)
# =====================================================================================================================
@RM.register("floor_wood_dark")
def _floor_wood_dark(m):
    b = NB(m, "floor_wood_dark")
    v = b.mapping(scale=1.0 / 2.0, label="board map")
    t_d = b.image(ph("dark_wooden_planks", "diff"), "sRGB", vec=v, label="boards colour")
    t_r = b.image(ph("dark_wooden_planks", "rough"), "Non-Color", vec=v, label="boards rough")
    t_h = b.image(ph("dark_wooden_planks", "disp"), "Non-Color", vec=v, label="boards height")
    col = b.mix(1.0, t_d.outputs["Color"], (0.50, 0.46, 0.44, 1.0), blend="MULTIPLY")
    wear = b.smooth(b.noise(scale=0.8, detail=4, rough=0.6), 0.50, 0.75)           # foot-worn paler lanes
    col = b.mix(b.mul(wear, 0.35), col, b.mix(0.5, hexlin("#3e3126"), hexlin("#4d3d2e")))
    dirt = b.smooth(b.noise(scale=5.0, detail=5, rough=0.62), 0.55, 0.8)
    col = b.mix(b.mul(dirt, 0.55), col, hexlin("#0b0907"))
    cav = b.smooth(b.invert(b.ao(dist=0.03, samples=6)), 0.1, 0.9)
    col = b.mix(b.mul(cav, 0.7), col, hexlin("#050403"))
    dust = dust_mask(b, 0.5, 3.0)
    col = b.mix(b.mul(dust, 0.6), col, hexlin("#46433c"))
    rough = b.mrange(t_r.outputs["Color"], 0.3, 0.9, 0.50, 0.82, label="board rough")
    rough = b.add(rough, b.mul(wear, -0.15))
    rough = b.mixf(dust, rough, 0.9)
    hgt = b.add(b.mul(b.math("SUBTRACT", t_h.outputs["Color"], 0.5), 2.5), b.mul(b.math("SUBTRACT", b.noise(scale=120.0, detail=3), 0.5), 0.15))
    nrm = b.bump(hgt, strength=1.0, dist=0.004)
    bs = b.principled(col, rough, 0.0, nrm)
    bs.inputs["Specular IOR Level"].default_value = 0.5
    return b.finish(bs)


# =====================================================================================================================
# stone_window_sill  -  weathered dark slate / stone sill: dust, water marks, bird droppings, hairline cracks
# =====================================================================================================================
@RM.register("stone_window_sill")
def _stone_window_sill(m):
    b = NB(m, "stone_window_sill")
    sc_ = 1.0 / 2.3
    v = b.mapping(scale=sc_, label="slate map")
    t_d = b.image(T("slate_diff.jpg"), "sRGB", vec=v, label="slate colour")
    t_r = b.image(T("slate_rough.png"), "Non-Color", vec=v, label="slate rough")
    t_h = b.image(T("slate_height.png"), "Non-Color", vec=v, label="slate height")
    tone = b.mrange(b.noise(scale=1.6, detail=4, rough=0.6), 0.3, 0.7, 0.80, 1.25)
    col = b.mix(1.0, t_d.outputs["Color"], b.mul(tone, 1.15), blend="MULTIPLY")
    col = b.mix(1.0, col, (0.92, 0.98, 1.08, 1.0), blend="MULTIPLY")            # cool slate

    # water / condensation marks + dust + bird droppings
    wm = b.noise(scale=3.5, detail=5, rough=0.6, dist=0.3)
    ring = b.invert(b.smooth(b.math("ABSOLUTE", b.math("SUBTRACT", wm, 0.60)), 0.0, 0.02))
    ring = b.mul(ring, b.smooth(b.noise(scale=1.0, detail=2), 0.45, 0.6))
    col = b.mix(b.mul(ring, 0.30), col, hexlin("#62605a"))
    dust = dust_mask(b, 0.62, 3.0)
    dust_c = b.ramp(b.noise(scale=8.0, detail=3), [(0.3, hexlin("#3d3c38")), (0.7, hexlin("#5b5952"))], label="dust colour")
    # droppings: sparse Voronoi cells carrying a blob
    dw = b.noise(scale=6.0, detail=3, color=True)
    dv = b.vmath("ADD", b.base(), b.vmath("SCALE", b.vmath("SUBTRACT", dw, (0.5, 0.5, 0.5)), scale=0.03))
    dr = b.voronoi(vec=dv, scale=7.0, feature="F1", label="droppings")
    active = b.smooth(b.bw(dr.outputs["Color"]), 0.90, 0.91)
    blob = b.mul(active, b.invert(b.smooth(dr.outputs["Distance"], 0.04, 0.16)))
    blob = b.mul(blob, b.smooth(b.nz(), 0.5, 0.9))
    core = b.mul(blob, b.smooth(b.noise(scale=60.0, detail=2), 0.45, 0.65))
    col = b.mix(b.mul(dust, 0.6), col, dust_c)
    col = b.mix(b.mul(blob, 0.85), col, hexlin("#a39f93"))
    col = b.mix(b.mul(core, 0.7), col, hexlin("#2a2824"))

    # hairline cracks, worn edges
    cz = b.smooth(b.noise(scale=0.9, detail=2), 0.42, 0.64)
    cracks = crack_lines(b, 2.5, 0.0009, warp=0.15, wiggle=0.002, seed_off=(6.0, 1.0, 4.0), active=cz, label="sill cracks")
    col = b.mix(b.mul(cracks, 0.9), col, hexlin("#050606"))
    edge = edge_mask(b, 0.003, 6, hi=0.28)
    ragged = b.noise(scale=50.0, detail=3)
    chip = b.mul(b.smooth(b.add(edge, b.mul(b.math("SUBTRACT", ragged, 0.5), 1.0)), 0.55, 0.9), edge)
    col = b.mix(b.mul(chip, 0.8), col, hexlin("#4a4d4f"))

    rough = b.mrange(t_r.outputs["Color"], 0.3, 0.75, 0.22, 0.50, label="slate polish")
    rough = b.add(rough, b.mrange(b.noise(scale=3.0, detail=3), 0.3, 0.7, -0.08, 0.10))
    rough = b.mixf(dust, rough, 0.88)
    rough = b.mixf(blob, rough, 0.50)
    rough = b.mixf(cracks, rough, 0.85)
    rough = b.mixf(chip, rough, 0.80)
    hgt = b.mul(b.math("SUBTRACT", t_h.outputs["Color"], 0.5), 3.0)
    hgt = b.mul(hgt, b.invert(b.mul(dust, 0.7)))
    hgt = b.math("SUBTRACT", hgt, b.mul(cracks, 0.12))
    hgt = b.add(hgt, b.mul(blob, 0.05))
    nrm = b.bump(hgt, strength=1.0, dist=0.006)
    bs = b.principled(col, rough, 0.0, nrm)
    bs.inputs["Specular IOR Level"].default_value = 0.55
    bs.inputs["Coat Weight"].default_value = 0.10
    bs.inputs["Coat Roughness"].default_value = 0.12
    return b.finish(bs)
