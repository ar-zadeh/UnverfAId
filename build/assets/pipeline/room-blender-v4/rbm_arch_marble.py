"""rbm_arch_marble.py - fireplace materials: marble_gray, marble_white, soot_black, ash_gray.  Part of the rbm_arch library."""
import bpy, math, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import rb_materials as RM
from rbm_arch_kit import *

PI = math.pi


def _veins(b, wv, scales, widths, amps, halo_w=0.0):
    """Marble veins as contour lines (|noise-0.5| small) of several domain-warped noises.  Returns (veins, halo)."""
    tot = None
    halo = None
    for i, (sc, w, a) in enumerate(zip(scales, widths, amps)):
        n = b.noise(vec=wv, scale=sc, detail=4 if i == 0 else 3, rough=0.5, dist=0.25 if i == 0 else 0.0, label=f"vein noise {i}")
        d = b.math("ABSOLUTE", b.math("SUBTRACT", n, 0.5))
        v = b.mul(b.invert(b.smooth(d, 0.0, w)), a)
        tot = v if tot is None else b.add(tot, v)
        if i == 0 and halo_w > 0:
            halo = b.invert(b.smooth(d, 0.0, halo_w))
    return b.sat(tot), halo


def _veins_wave(b, wv, specs):
    """Marble strata veins: contour lines (|f-0.5| small) of warped Wave textures with variable width.
    specs = [(scale, distortion, direction, width_min, width_max, amp, halo_width)] -> (veins, halo)"""
    tot = None
    halo = None
    for i, (sc, ds, dr, w0, w1, amp, hw) in enumerate(specs):
        f = b.wave(vec=wv, scale=sc, dist=ds, detail=4.0, dscale=1.3, drough=0.55, direction=dr, profile="SIN", label=f"strata {i}")
        d = b.math("ABSOLUTE", b.math("SUBTRACT", f, 0.5))
        wmod = b.mrange(b.noise(vec=wv, scale=2.4 + i, detail=3, rough=0.6, label="vein width"), 0.30, 0.78, w0, w1)
        v = b.mul(b.invert(b.smooth(b.math("DIVIDE", d, wmod), 0.0, 1.0)), amp)
        tot = v if tot is None else b.add(tot, v)
        if hw > 0:
            h = b.mul(b.invert(b.smooth(d, 0.0, hw)), b.smooth(b.noise(vec=wv, scale=1.3 + i, detail=3), 0.4, 0.75))
            halo = h if halo is None else b.add(halo, h)
    return b.sat(tot), (b.sat(halo) if halo is not None else None)


# =====================================================================================================================
# marble_gray  -  dark grey veined marble: fireplace surround, hearth; soot and grime in the carvings
# =====================================================================================================================
@RM.register("marble_gray")
def _marble_gray(m):
    b = NB(m, "marble_gray")
    warp = b.noise(scale=1.1, detail=3, color=True, label="vein warp")
    wv = b.vmath("ADD", b.base(), b.vmath("SCALE", b.vmath("SUBTRACT", warp, (0.5, 0.5, 0.5)), scale=0.55))
    cloud = b.noise(vec=wv, scale=1.5, detail=6, rough=0.62, label="clouds")
    cloud2 = b.noise(scale=7.0, detail=4, label="clouds fine")
    tone = b.mixf(0.25, cloud, cloud2)
    base = b.ramp(tone, [(0.20, hexlin("#20252b")), (0.50, hexlin("#323a43")), (0.80, hexlin("#4d565f"))], label="grey body")
    veins, halo = _veins_wave(b, wv, [(0.85, 2.4, "DIAGONAL", 0.0008, 0.0068, 1.0, 0.10),
                                      (1.9, 3.0, "Y", 0.0005, 0.0045, 0.80, 0.06),
                                      (3.6, 3.6, "X", 0.0004, 0.0030, 0.65, 0.0),
                                      (8.0, 4.0, "Z", 0.0003, 0.0018, 0.45, 0.0)])
    veins = b.mul(veins, b.mrange(b.noise(scale=0.7, detail=2), 0.25, 0.75, 0.45, 1.0))
    col = b.mix(b.mul(halo, 0.20), base, hexlin("#566069"))
    col = b.mix(b.mul(veins, 0.80), col, hexlin("#a4abb1"))

    cav = b.smooth(b.invert(b.ao(dist=0.04, samples=8)), 0.12, 0.85)
    soot = b.mul(cav, b.mrange(b.noise(scale=18.0, detail=3), 0.2, 0.8, 0.55, 1.0))
    edge = edge_mask(b, 0.003, 6, hi=0.28)
    ragged = b.noise(scale=45.0, detail=3)
    chip = b.mul(b.smooth(b.add(edge, b.mul(b.math("SUBTRACT", ragged, 0.5), 1.0)), 0.55, 0.9), edge)
    dust = dust_mask(b, 0.62, 3.0)
    smear = b.mul(b.smooth(b.noise(vec=b.mapping(scale=(2.0, 2.0, 9.0)), scale=1.0, detail=3), 0.45, 0.7), b.smooth(b.invert(b.nz()), 0.1, 0.6))

    col = b.mix(b.mul(smear, 0.30), col, hexlin("#14110f"))                # vertical soot / water runs
    col = b.mix(b.mul(soot, 0.88), col, hexlin("#0a0908"))
    col = b.mix(b.mul(chip, 0.8), col, hexlin("#8d9298"))
    col = b.mix(b.mul(dust, 0.62), col, b.mix(b.noise(scale=8.0, detail=2), hexlin("#46443f"), hexlin("#5f5c55")))

    polish = b.mrange(b.noise(scale=2.2, detail=4, rough=0.6), 0.3, 0.7, 0.10, 0.30, label="polish wear")
    rough = b.mixf(b.mul(veins, 0.4), polish, 0.4)
    rough = b.mixf(soot, rough, 0.78)
    rough = b.mixf(chip, rough, 0.62)
    rough = b.mixf(dust, rough, 0.92)
    pits = b.smooth(b.noise(scale=230.0, detail=1), 0.74, 0.78)
    hgt = b.mul(b.math("SUBTRACT", b.noise(scale=95.0, detail=3), 0.5), 0.12)
    hgt = b.math("SUBTRACT", hgt, b.mul(pits, 0.25))
    hgt = b.math("SUBTRACT", hgt, b.mul(chip, 0.7))
    nrm = b.bump(hgt, strength=1.0, dist=0.0008)
    bs = b.principled(col, rough, 0.0, nrm)
    bs.inputs["Specular IOR Level"].default_value = 0.55
    bs.inputs["Coat Weight"].default_value = 0.18
    bs.inputs["Coat Roughness"].default_value = 0.12
    return b.finish(bs)


# =====================================================================================================================
# marble_white  -  aged white marble for the busts (slight subsurface, yellowed)
# =====================================================================================================================
@RM.register("marble_white")
def _marble_white(m):
    b = NB(m, "marble_white")
    warp = b.noise(scale=2.2, detail=3, color=True, label="vein warp")
    wv = b.vmath("ADD", b.base(), b.vmath("SCALE", b.vmath("SUBTRACT", warp, (0.5, 0.5, 0.5)), scale=0.12))
    cloud = b.noise(vec=wv, scale=5.0, detail=5, rough=0.6, label="clouds")
    body = b.ramp(cloud, [(0.25, hexlin("#c8bfab")), (0.55, hexlin("#d6cdb9")), (0.85, hexlin("#e0d9c8"))], label="ivory body")
    veins, halo = _veins(b, wv, (4.5, 11.0), (0.014, 0.020), (0.8, 0.45), halo_w=0.09)
    col = b.mix(b.mul(halo, 0.18), body, hexlin("#a39a86"))
    col = b.mix(b.mul(veins, 0.5), col, hexlin("#8d897f"))
    # yellow-brown iron staining + grime in recesses + dust on top
    stain = b.smooth(b.noise(scale=3.0, detail=5, rough=0.6), 0.52, 0.72)
    col = b.mix(b.mul(stain, 0.55), col, hexlin("#a08550"))
    cav = b.smooth(b.invert(b.ao(dist=0.02, samples=8)), 0.10, 0.80)
    col = b.mix(b.mul(cav, 0.75), col, hexlin("#3a3328"))
    dust = dust_mask(b, 0.45, 5.0)
    col = b.mix(b.mul(dust, 0.55), col, hexlin("#8b867a"))
    # soft overall darkening of the albedo to a plausible aged tone
    col = b.mix(1.0, col, (0.78, 0.76, 0.72, 1.0), blend="MULTIPLY")

    rough = b.mrange(b.noise(scale=7.0, detail=4, rough=0.6), 0.25, 0.75, 0.30, 0.52, label="honed variation")
    rough = b.mixf(cav, rough, 0.75)
    rough = b.mixf(dust, rough, 0.9)
    hgt = b.mul(b.math("SUBTRACT", b.noise(scale=140.0, detail=3), 0.5), 0.10)
    nrm = b.bump(hgt, strength=1.0, dist=0.0006)
    bs = b.principled(col, rough, 0.0, nrm)
    bs.inputs["Subsurface Weight"].default_value = 0.30
    bs.inputs["Subsurface Radius"].default_value = (1.0, 0.72, 0.45)
    bs.inputs["Subsurface Scale"].default_value = 0.012
    bs.inputs["Specular IOR Level"].default_value = 0.5
    return b.finish(bs)


# =====================================================================================================================
# soot_black  -  soot inside the firebox
# =====================================================================================================================
@RM.register("soot_black")
def _soot_black(m):
    b = NB(m, "soot_black")
    n = b.noise(scale=7.0, detail=5, rough=0.62, dist=0.4, label="soot density")
    n2 = b.noise(scale=45.0, detail=3, label="soot grain")
    col = b.ramp(b.mixf(0.3, n, n2), [(0.25, hexlin("#040404")), (0.55, hexlin("#0d0b0a")), (0.85, hexlin("#26221e"))], label="soot colour")
    # lighter grey-brown stone showing through thin soot
    thin = b.smooth(b.noise(scale=2.6, detail=4), 0.58, 0.74)
    col = b.mix(b.mul(thin, 0.6), col, hexlin("#2d2b29"))
    # flaking soot film: voronoi polygon edges
    fl = b.voronoi(scale=70.0, feature="DISTANCE_TO_EDGE", label="soot flakes")
    edge_l = b.invert(b.smooth(fl.outputs["Distance"], 0.0, 0.05))
    col = b.mix(b.mul(edge_l, 0.35), col, hexlin("#3a3835"))
    # ash dust on up-facing parts
    dust = dust_mask(b, 0.55, 4.0)
    col = b.mix(b.mul(dust, 0.7), col, hexlin("#3a3936"))
    tar = b.smooth(b.noise(scale=2.0, detail=4), 0.62, 0.70)
    rough = b.mrange(n2, 0.2, 0.8, 0.88, 1.0)
    rough = b.mixf(tar, rough, 0.38)
    rough = b.mixf(dust, rough, 1.0)
    hgt = b.add(b.mul(b.math("SUBTRACT", n2, 0.5), 0.5), b.mul(b.smooth(fl.outputs["Distance"], 0.0, 0.12), 0.35))
    nrm = b.bump(hgt, strength=1.0, dist=0.0012)
    bs = b.principled(col, rough, 0.0, nrm)
    bs.inputs["Specular IOR Level"].default_value = 0.4
    return b.finish(bs)


# =====================================================================================================================
# ash_gray  -  grey ash and cinders
# =====================================================================================================================
@RM.register("ash_gray")
def _ash_gray(m):
    b = NB(m, "ash_gray")
    n = b.noise(scale=22.0, detail=5, rough=0.6, label="ash tone")
    base = b.ramp(n, [(0.25, hexlin("#222120")), (0.55, hexlin("#3b3a38")), (0.85, hexlin("#5e5c58"))], label="ash colour")
    charcoal = b.smooth(b.noise(scale=11.0, detail=4, rough=0.62), 0.57, 0.65)
    col = b.mix(b.mul(charcoal, 0.9), base, hexlin("#080706"))
    flecks = b.smooth(b.noise(scale=160.0, detail=1), 0.70, 0.75)
    col = b.mix(b.mul(flecks, 0.7), col, hexlin("#79766f"))
    grains = b.voronoi(scale=650.0, feature="F1", label="ash grains")
    clump = b.noise(scale=40.0, detail=5, rough=0.6, label="clumps")
    hgt = b.add(b.mul(b.invert(grains.outputs["Distance"]), 0.45), b.mul(clump, 0.9))
    nrm = b.bump(hgt, strength=1.0, dist=0.0012)
    bs = b.principled(col, 1.0, 0.0, nrm)
    bs.inputs["Sheen Weight"].default_value = 0.35
    bs.inputs["Sheen Roughness"].default_value = 0.5
    bs.inputs["Specular IOR Level"].default_value = 0.2
    return b.finish(bs)
