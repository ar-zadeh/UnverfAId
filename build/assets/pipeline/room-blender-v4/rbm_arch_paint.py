"""rbm_arch_paint.py - painted wood (wainscot / door / window frame) and gilt trim.  Part of the rbm_arch library."""
import bpy, math, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import rb_materials as RM
from rbm_arch_kit import *

try:
    import rb_spec as S
except Exception:          # pragma: no cover
    S = None

PI = math.pi


def T(name):
    return os.path.join(TEX, name)


# =====================================================================================================================
# painted wood  (paint_wainscot / paint_door / paint_window share one builder)
# =====================================================================================================================
def _paint_wood(m, P):
    b = NB(m, P["name"])
    g = P.get
    c_dark, c_mid, c_light = hexlin(P["c_dark"]), hexlin(P["c_mid"]), hexlin(P["c_light"])

    # ---- mottled / brush-washed paint colour --------------------------------------------------------------------
    n_big = b.noise(scale=g("mot_big", 2.6), detail=5, rough=0.58, dist=g("mot_dist", 0.7), label="wash large")
    n_mid = b.noise(scale=g("mot_mid", 9.0), detail=4, rough=0.55, label="wash mid")
    mot = b.mixf(0.30, n_big, n_mid)
    paint = b.ramp(mot, [(0.22, c_dark), (0.50, c_mid), (0.80, c_light)], label="paint colour")
    # brush streaks, long along local Z
    sv = b.mapping(scale=(g("streak_xy", 160.0), g("streak_xy", 160.0), g("streak_z", 5.0)), label="streak map")
    sn = b.noise(vec=sv, scale=1.0, detail=2, rough=0.55, label="brush streaks")
    paint = b.mix(1.0, paint, b.mrange(sn, 0.25, 0.75, 1.0 - g("streak_amt", 0.08), 1.0 + g("streak_amt", 0.08)), blend="MULTIPLY")
    paint = b.mix(1.0, paint, b.mrange(b.orand(), 0.0, 1.0, 0.90, 1.10), blend="MULTIPLY")      # per-object tone

    # ---- craquelure / crazing --------------------------------------------------------------------------------------
    cz_zone = b.smooth(b.noise(scale=g("craze_zone", 1.7), detail=3), 0.30, 0.62)
    craze = crack_lines(b, g("craze_scale", 48.0), g("craze_width", 0.00028), warp=0.004, wiggle=0.0006,
                        seed_off=(5.3, 1.1, 8.8), active=b.mul(cz_zone, g("craze_amt", 0.9)), label="crazing")
    hair = crack_lines(b, g("hair_scale", 5.0), 0.0007, warp=0.05, wiggle=0.002, seed_off=(2.0, 6.0, 3.0),
                       active=b.smooth(b.noise(scale=1.1, detail=2), 0.52, 0.70), label="hair cracks")
    cracks = b.sat(b.add(craze, b.mul(hair, 0.8)))

    # ---- wear: edges, random chips, large flakes -------------------------------------------------------------------
    bev_n = b.bevel_normal(g("edge_radius", 0.0022), 6)
    d_n = b.vmath("DOT_PRODUCT", bev_n, b.world_n(), value=True)
    edge = b.mrange(d_n, 1.0, 0.82, 0.0, 1.0, label="edge")
    ragged = b.noise(scale=g("rag_scale", 85.0), detail=3, rough=0.6, label="ragged")
    ragged2 = b.noise(scale=g("rag_scale", 85.0) * 0.17, detail=3, rough=0.6, label="ragged low")
    edge_wear = b.smooth(b.add(b.mul(edge, 1.25), b.mul(b.math("SUBTRACT", b.mixf(0.5, ragged, ragged2), 0.5), 1.5)), 0.52, 0.80, label="edge wear")
    edge_wear = b.mul(edge_wear, b.mrange(b.noise(scale=1.3, detail=2), 0.2, 0.8, 0.35, 1.0))     # worn more in some places
    edge_wear = b.mul(edge_wear, g("edge_amt", 1.0))
    cn = b.noise(scale=g("chip_scale", 11.0), detail=4, rough=0.68, label="chip noise")
    chips = b.smooth(cn, g("chip_thr", 0.70), g("chip_thr", 0.70) + 0.02, label="chips")
    flake_amt = g("flake_amt", 0.0)
    if flake_amt > 0:
        fw = b.noise(scale=7.0, detail=3, color=True)
        fv = b.vmath("ADD", b.base(), b.vmath("SCALE", b.vmath("SUBTRACT", fw, (0.5, 0.5, 0.5)), scale=0.05))
        fvn = b.voronoi(vec=fv, scale=g("flake_scale", 14.0), feature="F1", rnd=1.0, label="flakes")
        act = b.smooth(b.bw(fvn.outputs["Color"]), 1.0 - flake_amt - 0.03, 1.0 - flake_amt + 0.03)
        shape = b.smooth(b.invert(fvn.outputs["Distance"]), 0.15 + 0.2 * (1 - flake_amt), 0.45)
        flakes = b.mul(act, shape)
        flakes = b.mul(flakes, b.smooth(b.noise(scale=1.4, detail=2), 0.35, 0.65))
    else:
        flakes = 0.0
    bare_m = b.sat(b.add(b.add(edge_wear, chips), flakes))

    # ---- under layers: bare weathered wood with ochre flecks ---------------------------------------------------------
    wood_n = b.noise(vec=b.mapping(scale=(70.0, 70.0, 7.0)), scale=1.0, detail=4, rough=0.6, label="wood fibre")
    wood = b.ramp(wood_n, [(0.25, hexlin(P["wood_dark"])), (0.75, hexlin(P["wood_light"]))], label="bare wood")
    fleck_n = b.smooth(b.noise(scale=190.0, detail=2), 0.52, 0.60)
    fleck = b.mul(b.mul(edge_wear, fleck_n), g("fleck_amt", 0.9))
    under = b.mix(fleck, wood, hexlin(g("fleck_col", "#8b6a2e")), label="ochre flecks")

    # ---- dirt: crevices, floor splash, dust on ledges ---------------------------------------------------------------
    cav = b.invert(b.ao(dist=g("ao_dist", 0.045), samples=6))
    cav = b.mul(b.smooth(cav, 0.15, 0.8), g("cav_amt", 0.75))
    gz = b.smooth(b.add(b.wz(), b.mul(b.noise(scale=6.0), 0.12)), g("grime_z1", 0.75), g("grime_z0", 0.15))
    gz = b.mul(gz, g("grime_amt", 0.45))
    dust = dust_mask(b, g("dust_amt", 0.75), 3.2)

    col = b.mix(b.mul(cracks, g("crack_dark", 0.55)), paint, hexlin("#0a0d0c"))
    col = b.mix(b.mul(cav, 0.9), col, hexlin("#0b0907"))
    col = b.mix(gz, col, b.mix(0.5, hexlin("#171410"), hexlin("#0e0d0b")))
    hw = g("hand_wear", None)
    hand = None
    if hw is not None:
        px, py, pz = b.sep(b.wpos())
        dx = b.math("SUBTRACT", px, hw[0])
        dz = b.math("SUBTRACT", pz, hw[2])
        r2 = b.add(b.math("POWER", b.math("DIVIDE", dx, hw[3]), 2.0), b.math("POWER", b.math("DIVIDE", dz, hw[4]), 2.0))
        r2 = b.add(r2, b.mul(b.math("SUBTRACT", b.noise(scale=9.0, detail=3), 0.5), 0.5))
        hand = b.invert(b.smooth(r2, 0.15, 1.0))
        hand = b.mul(hand, b.mrange(b.noise(scale=25.0, detail=3), 0.25, 0.75, 0.35, 1.0))
        col = b.mix(b.mul(hand, 0.30), col, hexlin("#2c2a22"))                  # greasy grime
        col = b.mix(b.mul(b.smooth(hand, 0.75, 1.0), 0.5), col, under)           # paint rubbed through at the centre
    col = b.mix(bare_m, col, under)
    col = b.mix(b.mul(dust, 0.70), col, b.ramp(b.noise(scale=9, detail=3), [(0.3, hexlin("#3a3834")), (0.7, hexlin("#55524b"))], label="dust colour"))

    # ---- roughness -----------------------------------------------------------------------------------------------------
    rough = b.mrange(b.noise(scale=g("rough_scale", 4.0), detail=4, rough=0.6), 0.25, 0.75, g("rough_lo", 0.36), g("rough_hi", 0.62), label="gloss variation")
    rough = b.mixf(cracks, rough, 0.78)
    rough = b.mixf(cav, rough, 0.85)
    rough = b.mixf(bare_m, rough, 0.72)
    if hand is not None:
        rough = b.mixf(b.mul(hand, 0.8), rough, 0.28)
    rough = b.mixf(dust, rough, 0.94)

    # ---- relief (paint thickness): cracks, chips, brush, orange peel -------------------------------------------------
    hgt = b.mul(b.math("SUBTRACT", b.noise(scale=380.0, detail=1), 0.5), 0.12)
    hgt = b.add(hgt, b.mul(b.math("SUBTRACT", sn, 0.5), 0.08))
    hgt = b.math("SUBTRACT", hgt, b.mul(cracks, 0.5))
    hgt = b.math("SUBTRACT", hgt, b.mul(b.add(chips, flakes), 0.9))
    hgt = b.mul(hgt, b.invert(b.mul(dust, 0.8)))
    nrm = b.bump(hgt, strength=1.0, dist=g("bump_dist", 0.0009), normal=bev_n)

    bs = b.principled(col, rough, 0.0, nrm)
    bs.inputs["Specular IOR Level"].default_value = g("spec", 0.5)
    bs.inputs["Coat Weight"].default_value = g("coat", 0.0)
    bs.inputs["Coat Roughness"].default_value = 0.25
    return b.finish(bs)


@RM.register("paint_wainscot")
def _paint_wainscot(m):
    return _paint_wood(m, dict(
        name="paint_wainscot", c_dark="#1b2622", c_mid="#2a3630", c_light="#3b4943",
        wood_dark="#2a1d14", wood_light="#4a3826", fleck_col="#8a6a2c",
        rough_lo=0.34, rough_hi=0.60, craze_amt=0.9, edge_amt=1.0, chip_thr=0.72, dust_amt=0.75,
        mot_big=2.4, mot_mid=8.0, spec=0.5, coat=0.12))


@RM.register("paint_door")
def _paint_door(m):
    hw = None
    if S is not None:
        d = S.DOOR
        hw = (d["cx"] - d["leaf_w"] / 2 + 0.085, S.Y_D, 0.98, 0.15, 0.26)       # world x, y, z of the knob zone + half extents x / z
    return _paint_wood(m, dict(
        name="paint_door", c_dark="#18242a", c_mid="#222f33", c_light="#2f3f42",
        wood_dark="#2b1f15", wood_light="#52402b", fleck_col="#93722f", fleck_amt=1.0,
        rough_lo=0.30, rough_hi=0.56, craze_amt=0.8, edge_amt=1.15, chip_thr=0.73, dust_amt=0.7,
        mot_big=3.0, mot_mid=10.0, streak_amt=0.10, hand_wear=hw, spec=0.5, coat=0.10, grime_amt=0.55))


@RM.register("paint_window")
def _paint_window(m):
    return _paint_wood(m, dict(
        name="paint_window", c_dark="#22282a", c_mid="#323a3c", c_light="#454e50",
        wood_dark="#3d3329", wood_light="#6b5e4e", fleck_col="#d8d2c0", fleck_amt=0.35,
        rough_lo=0.50, rough_hi=0.80, craze_amt=1.0, craze_scale=34.0, craze_width=0.0004, edge_amt=1.2, chip_thr=0.66, chip_scale=16.0,
        flake_amt=0.28, flake_scale=17.0, dust_amt=0.8, mot_big=2.0, mot_mid=7.0, spec=0.4, coat=0.0, grime_amt=0.3))
