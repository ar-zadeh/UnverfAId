"""rbm_soft_cloth.py - coat wool, hat felt, silk passementerie, red cloth cable, rubber, hemp rope (imported by rbm_soft.py).

fabric_coat_wool_black  felt_hat_black  silk_cord_gold  cloth_wire_red  rubber_black  rope_hemp

Cords / cables / rope: a bevelled curve (rb.tube) carries UVs in Cycles (u = along the path 0..1, v = around);
when that is the case the twist / braid follows the cord, otherwise (lathe tassels, converted meshes without UVs) the material
falls back to fibre noise stretched along object Z (hanging fringe) so it never breaks.
"""
import bpy, math, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import rb_materials as RM
import rbm_soft_lib as L
from rbm_soft_lib import srgb


def _cord(g, c):
    """-> dict(u, v, valid, length) for tubes: UV present?  length = estimated cord length in metres (bbox diagonal)."""
    ux, vy, _ = g.sep(c["uv"])
    valid = g.math("GREATER_THAN", g.add(g.absv(ux), g.absv(vy)), 1e-5)
    dims, metric = L.dims_block(g, c)
    length = g.mul(g.vmath("LENGTH", dims, out="Value"), 1.2)
    return dict(u=ux, v=vy, valid=valid, length=length, dims=dims, metric=metric)


def _fibre_noise(g, c, P, cd, along=33.0, across=70.0, detail=2.0):
    """Anisotropic fibre streaks: along the cord when UVs exist, along object Z otherwise.  Returns 0..1."""
    uvec = g.comb(g.mul(cd["v"], across), g.mul(g.mul(cd["u"], cd["length"]), along), 0.0)
    _, _, pz = g.sep(P)
    px, py, _ = g.sep(P)
    zvec = g.comb(g.mul(px, across * 30.0), g.mul(py, across * 30.0), g.mul(pz, along))
    vec = g.mixv(cd["valid"], zvec, uvec)
    return g.noise(vec, 1.0, detail, 0.55)


# =====================================================================================================  COAT
@RM.register("fabric_coat_wool_black")
def _coat(m):
    g = L.G(m)
    c = L.coords(g)
    P = L.offset_P(g, c, 10.0)
    na = g.noise(P, 2.6, 5.0, 0.55, dist=0.2)
    nb = g.noise(P, 9.0, 5.0, 0.60, dist=0.3)
    mott = g.lin(g.madd(na, 0.55, g.mul(nb, 0.45)), 0.40, 0.60)
    faded = g.smooth(mott, 0.52, 0.95)
    dark = g.smooth(mott, 0.40, 0.05)
    tx = L.images(g, P, {"wool": ("wool_weave.png", 1.0 / 0.27, 0.2), "felt": ("felt_fibre.png", 1.0 / 0.274, 0.7)})
    w_h, w_r, w_c = tx["wool"]
    f_h, f_r, f_b = tx["felt"]
    crev = g.smooth(L.crevice(g, 0.07, 5), 0.10, 0.65)
    dust = g.mul(L.dust_field(g, c, P, 1.0, 6.0, 0.35, 0.9, 0.8), 0.50)
    lint = g.smooth(g.voro(P, 300.0, "F1").outputs["Distance"], 0.16, 0.05)
    lint = g.mul(lint, g.smooth(g.noise(P, 20.0, 2.0, 0.5), 0.55, 0.75))

    col = g.mixc(g.mul(dark, 0.6), srgb(25, 25, 29), srgb(10, 10, 12))
    col = g.mixc(g.mul(faded, 0.5), col, srgb(46, 46, 52))
    col = g.mixc(0.45, col, g.mul(w_c, 2.0), "MULTIPLY")
    col = g.mixc(g.mul(crev, 0.55), col, srgb(6, 6, 8))
    col = g.mixc(g.mul(lint, 0.5), col, srgb(120, 118, 112))
    col = g.mixc(dust, col, srgb(78, 78, 82))

    rough = g.add(0.88, g.mul(g.sub(w_r, 0.5), 0.14))
    rough = g.mixf(crev, rough, 0.96)
    rough = g.mixf(dust, rough, 0.97)
    rough = g.clamp01(rough)
    h = L.height_sum(g, [(w_h, 0.0005, 0.5), (f_h, 0.00025, 0.5), (g.noise(P, 16.0, 4.0, 0.6), 0.0022, 0.5)])
    bsdf = g.principled(Base_Color=col, Roughness=rough, Specular_IOR_Level=0.2, Sheen_Weight=0.9, Sheen_Roughness=0.45,
                        Sheen_Tint=srgb(118, 124, 142), Normal=g.bump(h, 1.0, 1.0))
    g.finish(bsdf)


# =====================================================================================================  HAT
@RM.register("felt_hat_black")
def _hat(m):
    g = L.G(m)
    c = L.coords(g)
    P = L.offset_P(g, c, 10.0)
    n1 = g.noise(P, 5.0, 5.0, 0.55, dist=0.2)
    mott = g.lin(n1, 0.38, 0.62)
    tx = L.images(g, P, {"felt": ("felt_fibre.png", 1.0 / 0.274, 0.0)})
    f_h, f_r, f_b = tx["felt"]
    edge = L.convex_edge(g, 0.01, 4)
    wear = g.mul(g.smooth(edge, 0.30, 0.75), g.smooth(g.noise(P, 30.0, 3.0, 0.5), 0.35, 0.65))
    crev = g.smooth(L.crevice(g, 0.03, 4), 0.1, 0.6)
    dust = g.mul(L.dust_field(g, c, P, 1.0, 10.0, 0.40, 0.90, 0.85), 0.62)     # dusty crown and brim top
    marks = g.smooth(g.noise(P, 24.0, 4.0, 0.6, dist=0.4), 0.60, 0.78)           # hand / sweat marks
    col = g.mixc(g.mul(g.smooth(mott, 0.5, 0.95), 0.4), srgb(21, 21, 23), srgb(40, 39, 40))
    col = g.mixc(g.mul(marks, 0.35), col, srgb(52, 49, 46))
    col = g.mixc(g.mul(wear, 0.7), col, srgb(62, 60, 58))
    col = g.mixc(g.mul(crev, 0.6), col, srgb(5, 5, 6))
    col = g.mixc(dust, col, srgb(86, 86, 88))
    rough = g.add(0.90, g.mul(g.sub(f_r, 0.5), 0.1))
    rough = g.mixf(wear, rough, 0.80)
    rough = g.clamp01(rough)
    h = L.height_sum(g, [(f_h, 0.00045, 0.5), (g.noise(P, 380.0, 3.0, 0.6), 0.00018, 0.5), (g.noise(P, 18.0, 3.0, 0.5), 0.0010, 0.5)])
    bsdf = g.principled(Base_Color=col, Roughness=rough, Specular_IOR_Level=0.15, Sheen_Weight=g.mixf(dust, 0.95, 0.4), Sheen_Roughness=0.38,
                        Sheen_Tint=srgb(112, 112, 122), Normal=g.bump(h, 1.0, 1.0))
    g.finish(bsdf)


# =====================================================================================================  SILK
@RM.register("silk_cord_gold")
def _silk(m):
    g = L.G(m)
    c = L.coords(g)
    P = L.offset_P(g, c, 10.0)
    cd = _cord(g, c)
    r = L.book_id(g, c)
    pal = g.ramp(r, [(0.0, srgb(206, 186, 146)), (0.35, srgb(184, 154, 98)), (0.7, srgb(170, 134, 70)), (1.0, srgb(128, 104, 56))])
    fib = _fibre_noise(g, c, P, cd, 30.0, 90.0, 2.0)
    # twist: two plies wound around the cord when UVs exist
    plies = 3.0
    pitch = 0.010
    phase = g.add(g.mul(g.mul(cd["u"], cd["length"]), 1.0 / pitch), g.mul(cd["v"], plies))
    tw = g.mul(g.smooth(g.absv(g.sub(g.fract(phase), 0.5)), 0.5, 0.0), cd["valid"])
    # ribbed bullion wraps for lathe-turned tassel heads (no UVs): rings along object Z
    _, _, pz = g.sep(P)
    ring = g.mul(g.smooth(g.absv(g.sub(g.fract(g.mul(pz, 260.0)), 0.5)), 0.5, 0.05), g.inv(cd["valid"]))
    dirt = g.smooth(g.noise(P, 60.0, 4.0, 0.6), 0.45, 0.75)
    dust = g.mul(L.dust_field(g, c, P, 1.0, 20.0, 0.4, 0.9, 0.7), 0.35)

    col = g.mixc(g.mul(g.sub(fib, 0.4), 0.8), pal, g.mixc(0.5, pal, srgb(236, 214, 170)), "MIX")
    col = g.mixc(g.mul(tw, 0.45), col, g.mixc(0.6, pal, (0.0, 0.0, 0.0, 1.0)))
    col = g.mixc(g.mul(ring, 0.25), col, g.mixc(0.55, pal, (0.0, 0.0, 0.0, 1.0)))
    col = g.mixc(g.mul(dirt, 0.4), col, srgb(70, 56, 36))
    col = g.mixc(dust, col, srgb(104, 100, 92))
    rough = g.add(0.38, g.mul(g.sub(fib, 0.5), 0.2))
    rough = g.mixf(dust, rough, 0.85)
    h = L.height_sum(g, [(tw, 0.0007, 0.0), (ring, 0.0004, 0.0), (fib, 0.00012, 0.5)])
    bsdf = g.principled(Base_Color=col, Roughness=g.clamp01(rough), Specular_IOR_Level=0.55, Sheen_Weight=1.0, Sheen_Roughness=0.28,
                        Sheen_Tint=srgb(255, 232, 175), Normal=g.bump(h, 1.0, 1.0))
    g.finish(bsdf)


# =====================================================================================================  RED CLOTH CABLE
@RM.register("cloth_wire_red")
def _wire(m):
    g = L.G(m)
    c = L.coords(g)
    P = L.offset_P(g, c, 10.0)
    cd = _cord(g, c)
    fib = _fibre_noise(g, c, P, cd, 40.0, 120.0, 2.0)
    # diagonal braid of the cloth sheath
    ph1 = g.add(g.mul(g.mul(cd["u"], cd["length"]), 1.0 / 0.0022), g.mul(cd["v"], 4.0))
    ph2 = g.sub(g.mul(g.mul(cd["u"], cd["length"]), 1.0 / 0.0022), g.mul(cd["v"], 4.0))
    b1 = g.smooth(g.absv(g.sub(g.fract(ph1), 0.5)), 0.5, 0.0)
    b2 = g.smooth(g.absv(g.sub(g.fract(ph2), 0.5)), 0.5, 0.0)
    braid = g.mul(g.mx(b1, b2), cd["valid"])
    dirt = g.smooth(g.noise(P, 45.0, 4.0, 0.6, dist=0.2), 0.42, 0.72)
    grime = g.smooth(L.crevice(g, 0.008, 4), 0.1, 0.6)
    dust = g.mul(L.dust_field(g, c, P, 1.0, 25.0, 0.4, 0.92, 0.7), 0.4)
    base = srgb(100, 20, 22)
    col = g.mixc(g.mul(g.sub(fib, 0.35), 0.9), base, srgb(138, 36, 36))
    col = g.mixc(g.mul(braid, 0.45), col, srgb(44, 8, 10))
    col = g.mixc(g.mul(dirt, 0.55), col, srgb(46, 24, 18))
    col = g.mixc(g.mul(grime, 0.5), col, srgb(18, 9, 8))
    col = g.mixc(dust, col, srgb(92, 86, 82))
    rough = g.add(0.62, g.mul(g.sub(fib, 0.5), 0.2))
    rough = g.mixf(dust, rough, 0.9)
    h = L.height_sum(g, [(braid, 0.00045, 0.0), (fib, 0.0002, 0.5)])
    bsdf = g.principled(Base_Color=col, Roughness=g.clamp01(rough), Specular_IOR_Level=0.35, Sheen_Weight=0.55, Sheen_Roughness=0.4,
                        Sheen_Tint=srgb(190, 90, 84), Normal=g.bump(h, 1.0, 1.0))
    g.finish(bsdf)


# =====================================================================================================  RUBBER
@RM.register("rubber_black")
def _rubber(m):
    g = L.G(m)
    c = L.coords(g)
    P = L.offset_P(g, c, 10.0)
    n1 = g.noise(P, 6.0, 5.0, 0.55, dist=0.3)
    n2 = g.noise(P, 24.0, 5.0, 0.6, dist=0.3)
    mott = g.lin(g.madd(n1, 0.6, g.mul(n2, 0.4)), 0.40, 0.60)
    bloom = g.smooth(mott, 0.50, 0.92)                              # grey 'bloom' film of old rubber
    tx = L.images(g, P, {"scr": ("scratches.png", 1.0 / 0.6, 0.4)})
    scr_long, scr_short, scr_pit = tx["scr"]
    wear = g.mul(g.smooth(L.convex_edge(g, 0.006, 4), 0.30, 0.75), g.smooth(g.noise(P, 40.0, 3.0, 0.5), 0.3, 0.6))
    grime = g.smooth(L.crevice(g, 0.02, 4), 0.12, 0.65)
    dust = g.mul(L.dust_field(g, c, P, 1.0, 14.0, 0.35, 0.92, 0.8), 0.55)
    Pw = g.warp(P, 12.0, 0.01)
    crk = g.smooth(g.voro(Pw, 160.0, "DISTANCE_TO_EDGE").outputs["Distance"], 0.045, 0.0)
    crk = g.mul(crk, g.smooth(g.noise(P, 5.0, 3.0, 0.5), 0.55, 0.72))

    col = g.mixc(g.mul(bloom, 0.55), srgb(30, 30, 31), srgb(58, 56, 54))
    col = g.mixc(g.mul(g.clamp01(g.add(g.mul(scr_short, 0.5), g.mul(scr_long, 0.35))), 0.35), col, srgb(96, 94, 92))
    col = g.mixc(g.mul(wear, 0.5), col, srgb(70, 68, 66))
    col = g.mixc(g.mul(crk, 0.5), col, srgb(10, 10, 10))
    col = g.mixc(g.mul(grime, 0.5), col, srgb(10, 10, 10))
    col = g.mixc(dust, col, srgb(84, 84, 84))
    rough = g.mixf(bloom, 0.55, 0.74)
    rough = g.mixf(wear, rough, 0.38)
    rough = g.mixf(dust, rough, 0.88)
    rough = g.add(rough, g.mul(g.sub(scr_pit, 0.0), 0.1))
    h = L.height_sum(g, [(g.noise(P, 800.0, 2.0, 0.5), 0.00020, 0.5), (g.noise(P, 60.0, 3.0, 0.5), 0.00045, 0.5), (crk, -0.0006, 0.0),
                         (scr_short, -0.00012, 0.0)])
    bsdf = g.principled(Base_Color=col, Roughness=g.clamp01(rough), Specular_IOR_Level=0.5, Sheen_Weight=0.12, Sheen_Roughness=0.6,
                        Sheen_Tint=srgb(100, 100, 100), Normal=g.bump(h, 1.0, 1.0))
    g.finish(bsdf)


# =====================================================================================================  HEMP ROPE
@RM.register("rope_hemp")
def _rope(m):
    g = L.G(m)
    c = L.coords(g)
    P = L.offset_P(g, c, 10.0)
    cd = _cord(g, c)
    fib = _fibre_noise(g, c, P, cd, 22.0, 140.0, 3.0)
    plies = 3.0
    pitch = 0.055
    phase = g.add(g.mul(g.mul(cd["u"], cd["length"]), 1.0 / pitch), g.mul(cd["v"], plies))
    strand = g.mul(g.smooth(g.absv(g.sub(g.fract(phase), 0.5)), 0.5, 0.0), cd["valid"])
    gap = g.mul(g.inv(g.smooth(g.absv(g.sub(g.fract(phase), 0.5)), 0.5, 0.40)), cd["valid"])
    dirt = g.smooth(g.noise(P, 8.0, 5.0, 0.6, dist=0.3), 0.40, 0.70)
    dust = g.mul(L.dust_field(g, c, P, 1.0, 18.0, 0.35, 0.92, 0.8), 0.5)
    base = g.mixc(g.smooth(fib, 0.3, 0.7), srgb(122, 94, 58), srgb(166, 134, 90))
    col = g.mixc(g.mul(dirt, 0.6), base, srgb(54, 42, 30))
    col = g.mixc(g.mul(gap, 0.6), col, srgb(22, 16, 10))
    col = g.mixc(dust, col, srgb(96, 90, 80))
    rough = g.add(0.92, g.mul(g.sub(fib, 0.5), 0.1))
    h = L.height_sum(g, [(strand, 0.0016, 0.0), (fib, 0.0004, 0.5), (g.noise(P, 500.0, 2.0, 0.5), 0.0002, 0.5)])
    bsdf = g.principled(Base_Color=col, Roughness=g.clamp01(rough), Specular_IOR_Level=0.2, Sheen_Weight=0.45, Sheen_Roughness=0.7,
                        Sheen_Tint=srgb(190, 170, 130), Normal=g.bump(h, 1.0, 1.0))
    g.finish(bsdf)
