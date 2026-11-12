"""rbm_soft.py - SOFT goods for the XIII Room (v4): leather, book cloth, baize felt, velvet, wool, silk, rubber, rope.

Catalog names owned here:
  leather_green_tufted  leather_black_worn  leather_burgundy_tooled  leather_book_brown  leather_book_dark
  cloth_book_green  cloth_book_blue  cloth_book_red  felt_baize_green  velvet_curtain_green
  fabric_coat_wool_black  felt_hat_black  silk_cord_gold  cloth_wire_red  rubber_black  rope_hemp

Conventions (all materials work without UVs):
  * object-space coordinates (scale baked into the mesh) + a per-object random offset so identical objects differ
  * 'Generated' x object 'dimensions' (Attribute node) = metres from the bounding-box corner, used by every book material
    (spine bands, cover tooling, edge wear) - a book may stand upright or lie flat, the axes are found from the box.
    A BOOK must be its own object (or at least its own mesh island) with its cover/spine faces carrying the material.
  * tubes / cords use UV 'u' along the cord when the curve provides it, otherwise noise only.
Textures: assets/mat_soft/*.png (built by assets/mat_soft/gen_textures.py from CC0 Poly Haven sets + generated maps):
  brown_leather, leather_red_02, leather_red_03, velour_velvet, floral_jacquard, book_pattern, poly_wool_herringbone, caban.
"""
import bpy, math, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import rb_materials as RM
import rbm_soft_lib as L
from rbm_soft_lib import srgb


_images = L.images


# =====================================================================================================  LEATHER (chairs)
@RM.register("leather_green_tufted")
def _leather_green_tufted(m):
    g = L.G(m)
    c = L.coords(g)
    P = L.offset_P(g, c, 10.0)

    # --- large-scale mottling: dark dye pools and pale sage patches (see photo: camouflage-like blotches)
    n1 = g.noise(P, 6.5, 6.0, 0.58, dist=0.25)
    n2 = g.noise(P, 19.0, 5.0, 0.60, dist=0.40)
    blot = g.lin(g.madd(n1, 0.62, g.mul(n2, 0.38)), 0.40, 0.60)
    dark = g.smooth(blot, 0.40, 0.06)
    pale = g.smooth(blot, 0.64, 0.97)
    fine = g.noise(P, 150.0, 4.0, 0.6)

    tx = _images(g, P, {"grain": ("leather_grain.png", 2.5, 0.0), "peb": ("leather_pebble.png", 1.0 / 0.6, 0.6)})
    grain_h, grain_lo, grain_r = tx["grain"]
    peb_h, peb_r, peb_ao = tx["peb"]

    # --- crack network (dry zones only)
    Pw = g.warp(P, 9.0, 0.03)
    vor = g.voro(Pw, 55.0, "DISTANCE_TO_EDGE")
    crack_line = g.smooth(vor.outputs["Distance"], 0.055, 0.0)
    dry = g.smooth(g.noise(P, 3.6, 3.0, 0.55), 0.50, 0.66)
    cracks = g.mul(crack_line, dry)

    # --- wear & dirt
    edge = L.convex_edge(g, 0.012, 4)
    wear = g.mul(g.smooth(edge, 0.30, 0.75), g.smooth(g.noise(P, 26.0, 4.0, 0.6), 0.36, 0.62))
    crev = g.smooth(L.crevice(g, 0.03, 5), 0.12, 0.65)
    dust = g.mul(L.dust_field(g, c, P, 0.7, 12.0, 0.45, 0.95), 0.55)

    # --- colour
    base, dark_c, pale_c = srgb(27, 48, 39), srgb(10, 20, 16), srgb(46, 66, 56)
    col = g.mixc(g.mul(dark, 0.92), base, dark_c)
    col = g.mixc(g.mul(pale, 0.50), col, pale_c)
    col = g.mixc(g.mul(g.smooth(fine, 0.35, 0.70), 0.22), col, srgb(20, 36, 29))     # pore-level tone variation
    col = g.mixc(g.mul(wear, 0.85), col, srgb(92, 108, 92))
    col = g.mixc(g.mul(cracks, 0.65), col, srgb(7, 14, 11))
    col = g.mixc(g.mul(crev, 0.60), col, srgb(8, 15, 12))
    col = g.mixc(dust, col, srgb(74, 80, 84))

    # --- roughness (gloss patches vs dull dry zones)
    zone = g.smooth(g.noise(P, 4.2, 3.0, 0.5), 0.40, 0.62)
    rough = g.mixf(zone, 0.24, 0.50)
    rough = g.add(rough, g.mul(g.sub(grain_r, 0.5), 0.22))
    rough = g.mixf(g.mul(pale, 0.6), rough, 0.58)
    rough = g.mixf(wear, rough, 0.62)
    rough = g.mixf(cracks, rough, 0.72)
    rough = g.mixf(g.mul(crev, 0.5), rough, g.add(rough, 0.14))
    rough = g.mixf(dust, rough, 0.80)
    rough = g.clamp01(rough)

    # --- bump (metres): pebble grain, creases/pebbles, cracks, soft undulation
    h = L.height_sum(g, [(grain_h, 0.00022, 0.5), (peb_h, 0.00055, 0.5), (cracks, -0.0004, 0.0), (g.noise(P, 38.0, 3.0, 0.5), 0.0004, 0.5)])
    nrm = g.bump(h, 1.0, 1.0)

    coat = g.mul(g.mul(0.38, g.inv(wear)), g.mul(g.inv(cracks), g.inv(dust)))
    bsdf = g.principled(Base_Color=col, Roughness=rough, Specular_IOR_Level=0.5, IOR=1.5, Coat_Weight=coat, Coat_Roughness=0.2,
                        Sheen_Weight=0.05, Sheen_Roughness=0.5, Sheen_Tint=srgb(120, 150, 130), Normal=nrm)
    g.finish(bsdf)


@RM.register("leather_black_worn")
def _leather_black_worn(m):
    g = L.G(m)
    c = L.coords(g)
    P = L.offset_P(g, c, 10.0)

    n1 = g.noise(P, 5.0, 5.0, 0.55, dist=0.2)
    n2 = g.noise(P, 17.0, 5.0, 0.6, dist=0.35)
    blot = g.lin(g.madd(n1, 0.6, g.mul(n2, 0.4)), 0.40, 0.60)
    grey = g.smooth(blot, 0.55, 0.95)          # sun/dust faded, greyer patches
    deep = g.smooth(blot, 0.40, 0.05)

    tx = _images(g, P, {"grain": ("leather_grain.png", 2.5, 0.0), "peb": ("leather_pebble.png", 1.0 / 0.6, 1.1),
                        "scr": ("scratches.png", 1.0 / 0.6, 0.3)})
    grain_h, grain_lo, grain_r = tx["grain"]
    peb_h, peb_r, peb_ao = tx["peb"]
    scr_long, scr_short, scr_pit = tx["scr"]

    edge = L.convex_edge(g, 0.012, 4)
    wear = g.mul(g.smooth(edge, 0.25, 0.7), g.smooth(g.noise(P, 24.0, 4.0, 0.6), 0.32, 0.6))
    crev = g.smooth(L.crevice(g, 0.03, 5), 0.12, 0.65)
    dust = g.mul(L.dust_field(g, c, P, 0.8, 11.0, 0.40, 0.95), 0.6)
    patchy = g.smooth(g.noise(P, 7.0, 3.0, 0.5), 0.42, 0.70)
    scuff = g.clamp01(g.add(g.mul(scr_long, 0.45), g.mul(scr_short, 0.55)))
    scuff = g.mul(scuff, g.add(0.25, g.mul(patchy, 0.75)))
    scuff = g.mul(scuff, g.add(1.0, g.mul(wear, 1.5)))

    base = srgb(27, 25, 24)
    col = g.mixc(g.mul(deep, 0.6), base, srgb(14, 13, 13))
    col = g.mixc(g.mul(grey, 0.5), col, srgb(52, 50, 50))
    col = g.mixc(g.clamp01(g.mul(scuff, 0.50)), col, srgb(84, 72, 64))
    col = g.mixc(g.mul(wear, 0.8), col, srgb(84, 66, 55))
    col = g.mixc(g.mul(crev, 0.5), col, srgb(8, 8, 8))
    col = g.mixc(dust, col, srgb(72, 74, 76))

    zone = g.smooth(g.noise(P, 5.0, 3.0, 0.5), 0.40, 0.62)
    rough = g.mixf(zone, 0.30, 0.52)
    rough = g.add(rough, g.mul(g.sub(grain_r, 0.5), 0.2))
    rough = g.mixf(g.clamp01(g.mul(scuff, 0.8)), rough, 0.66)
    rough = g.mixf(wear, rough, 0.60)
    rough = g.mixf(dust, rough, 0.82)
    rough = g.clamp01(rough)

    h = L.height_sum(g, [(grain_h, 0.00022, 0.5), (peb_h, 0.0005, 0.5), (scr_long, -0.00025, 0.0), (scr_short, -0.00012, 0.0)])
    nrm = g.bump(h, 1.0, 1.0)
    coat = g.mul(0.22, g.mul(g.inv(wear), g.inv(dust)))
    bsdf = g.principled(Base_Color=col, Roughness=rough, Specular_IOR_Level=0.5, Coat_Weight=coat, Coat_Roughness=0.25,
                        Sheen_Weight=0.04, Sheen_Tint=srgb(110, 110, 120), Normal=nrm)
    g.finish(bsdf)


# =====================================================================================================  BAIZE
@RM.register("felt_baize_green")
def _felt_baize_green(m):
    g = L.G(m)
    c = L.coords(g)
    P = L.offset_P(g, c, 10.0)
    gx, gy, gz = g.sep(c["gen"])
    ex, ey = g.mul(g.sub(gx, 0.5), 2.0), g.mul(g.sub(gy, 0.5), 2.0)
    rr = g.math("SQRT", g.add(g.mul(ex, ex), g.mul(ey, ey)))           # 0 centre .. 1 rim of the baize ellipse

    n1 = g.noise(P, 5.5, 6.0, 0.6, dist=0.2)
    n2 = g.noise(P, 21.0, 5.0, 0.6, dist=0.3)
    blot = g.lin(g.madd(n1, 0.6, g.mul(n2, 0.4)), 0.40, 0.60)
    stain = g.smooth(blot, 0.38, 0.05)
    fade = g.smooth(blot, 0.60, 0.95)

    # arm-rest wear ring, centre play wear and a dirty rim
    ring = g.mul(g.smooth(rr, 0.62, 0.80), g.smooth(rr, 1.0, 0.90))
    ring = g.mul(ring, g.smooth(g.noise(P, 8.0, 4.0, 0.55), 0.30, 0.65))
    centre = g.mul(g.smooth(rr, 0.55, 0.0), g.smooth(g.noise(P, 6.0, 4.0, 0.5, dist=0.2), 0.42, 0.70))
    rim = g.smooth(rr, 0.90, 1.02)

    tx = _images(g, P, {"fib": ("felt_fibre.png", 1.0 / 0.274, 0.0), "scr": ("scratches.png", 1.0 / 0.6, 0.9)})
    fib_h, fib_r, fib_lo = tx["fib"]
    scr_long, scr_short, scr_pit = tx["scr"]
    fibre_col = g.noise(P, 700.0, 2.0, 0.5)

    # moth holes, bald patches
    vor = g.voro(P, 14.0, "F1", 1.0)
    hole_core = g.smooth(vor.outputs["Distance"], 0.20, 0.07)
    hole_mask = g.smooth(g.noise(P, 3.0, 3.0, 0.5), 0.60, 0.74)
    holes = g.mul(hole_core, hole_mask)
    dust = g.mul(L.dust_field(g, c, P, 1.0, 9.0, 0.5, 0.95, 0.7), 0.30)
    spill = g.smooth(g.noise(g.vmath("ADD", P, (7.3, 2.1, 5.9)), 8.5, 4.0, 0.55), 0.64, 0.80)

    base = srgb(26, 60, 46)
    col = g.mixc(g.mul(stain, 0.85), base, srgb(11, 31, 25))
    col = g.mixc(g.mul(fade, 0.45), col, srgb(46, 88, 68))
    col = g.mixc(g.mul(ring, 0.55), col, srgb(52, 98, 76))
    col = g.mixc(g.mul(centre, 0.35), col, srgb(48, 92, 72))
    col = g.mixc(g.mul(rim, 0.55), col, srgb(10, 24, 18))
    col = g.mixc(g.mul(spill, 0.38), col, srgb(54, 28, 24))
    col = g.mixc(g.clamp01(g.mul(g.add(g.mul(scr_long, 0.5), g.mul(scr_short, 0.5)), 0.20)), col, srgb(64, 98, 82))
    col = g.mixc(holes, col, srgb(15, 9, 6))
    col = g.mixc(dust, col, srgb(90, 100, 102))
    col = g.mixc(0.30, col, g.mixc(fibre_col, srgb(22, 56, 42), srgb(34, 80, 58)))

    rough = g.mixf(ring, 0.93, 0.80)
    rough = g.add(rough, g.mul(g.sub(fib_r, 0.5), 0.08))
    rough = g.mixf(holes, rough, 0.98)
    rough = g.clamp01(rough)

    h = L.height_sum(g, [(fib_h, 0.00035, 0.5), (g.noise(P, 450.0, 2.0, 0.5), 0.00015, 0.5), (holes, -0.0012, 0.0),
                         (g.noise(P, 30.0, 3.0, 0.5), 0.0004, 0.5), (scr_long, -0.00006, 0.0)])
    nrm = g.bump(h, 1.0, 1.0)

    sheen_w = g.mixf(ring, 0.80, 0.45)
    bsdf = g.principled(Base_Color=col, Roughness=rough, Specular_IOR_Level=0.18, Sheen_Weight=g.mixf(holes, sheen_w, 0.0),
                        Sheen_Roughness=0.42, Sheen_Tint=srgb(120, 175, 150), Normal=nrm)
    g.finish(bsdf)


# =====================================================================================================  VELVET
@RM.register("velvet_curtain_green")
def _velvet_curtain_green(m):
    g = L.G(m)
    c = L.coords(g)
    P = L.offset_P(g, c, 10.0)

    # crushed-velvet patches: pile brushed in different directions -> irregular, soft-edged leaf-like blotches
    Pw = g.warp(P, 2.2, 0.20, 3.0, 0.5)
    pa = g.noise(Pw, 10.0, 3.0, 0.55, dist=1.1)
    pb = g.noise(g.vmath("ADD", Pw, (3.3, 1.7, 6.1)), 5.0, 4.0, 0.6, dist=0.6)
    patch = g.lin(g.madd(pa, 0.6, g.mul(pb, 0.4)), 0.36, 0.64)
    lite = g.smooth(patch, 0.55, 0.85)
    deep = g.smooth(patch, 0.42, 0.12)
    big = g.smooth(g.noise(P, 1.6, 4.0, 0.55), 0.38, 0.66)          # long vertical-scale fade (sun / dust)

    tx = _images(g, P, {"pile": ("velvet_pile.png", 1.0 / 0.28, 0.0)})
    pile_h, pile_r, pile_ao = tx["pile"]
    dm = g.img("damask.png", g.mapping(P, (1.0 / (0.253 * 2.4), 1.0 / (0.253 * 2.4), 1.0 / (0.384 * 2.4))))
    if dm is not None:
        motif, dm_r, dm_h = g.sepc(dm.outputs[0])
    else:
        motif, dm_r, dm_h = g.noise(P, 5.0, 2.0, 0.5), g.noise(P, 5.0, 2.0, 0.5), g.noise(P, 8.0, 2.0, 0.5)

    valley = g.smooth(L.crevice(g, 0.14, 5), 0.10, 0.70)          # folds: dark in the troughs
    dust = g.mul(L.dust_field(g, c, P, 0.8, 7.0, 0.55, 0.95, 0.8), 0.45)

    base = srgb(21, 49, 43)
    col = g.mixc(g.mul(deep, 0.80), base, srgb(10, 28, 25))
    col = g.mixc(g.mul(lite, 0.75), col, srgb(29, 64, 58))
    mot = g.clamp01(g.mul(g.sub(motif, 0.38), 1.6))
    col = g.mixc(g.mul(mot, 0.30), col, srgb(31, 70, 64))
    col = g.mixc(g.mul(g.smooth(pile_h, 0.35, 0.8), 0.18), col, srgb(34, 76, 70))
    col = g.mixc(g.mul(big, 0.28), col, srgb(52, 78, 78))             # faded, greyer
    col = g.mixc(g.mul(valley, 0.55), col, srgb(5, 15, 14))
    col = g.mixc(dust, col, srgb(78, 88, 92))

    rough = g.mixf(lite, 0.72, 0.58)
    rough = g.mixf(mot, rough, g.sub(rough, 0.10))
    rough = g.add(rough, g.mul(g.sub(pile_r, 0.5), 0.12))
    rough = g.mixf(dust, rough, 0.9)
    rough = g.clamp01(rough)

    h = L.height_sum(g, [(pile_h, 0.00045, 0.5), (dm_h, 0.00035, 0.5), (g.noise(P, 90.0, 3.0, 0.6), 0.0003, 0.5)])
    nrm = g.bump(h, 1.0, 1.0)

    sheen = g.mixf(deep, g.mixf(lite, 0.85, 1.0), 0.35)
    bsdf = g.principled(Base_Color=col, Roughness=rough, Specular_IOR_Level=0.12, Sheen_Weight=sheen, Sheen_Roughness=0.32,
                        Sheen_Tint=srgb(120, 190, 180), Normal=nrm)
    g.finish(bsdf)


import rbm_soft_books  # noqa: E402,F401  (registers the six book materials)
import rbm_soft_cloth  # noqa: E402,F401  (registers coat, hat, silk, cable, rubber, rope)
