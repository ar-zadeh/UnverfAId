"""rbm_misc.py - material library "misc" (paper, wax, bone, ivy, ceramic, crystal, ink, bakelite, liquids).

Owner: material agent "misc".  Registers (rb_materials catalog names):
  paper_card_white  paper_aged  paper_envelope  wax_red  candle_wax  bone_skull  ivy_leaf
  ceramic_white  quartz_crystal  ink_black  bakelite_dark  liquid_red_wine  liquid_whisky
plus a few extras (see EXTRAS in notes/misc.md).

All shaders are object-coordinate based (no UVs needed); metres; scale baked = 1.  Helpers live in rbm_misc_lib.py,
generated image maps (numpy, cached) in assets/mat_misc/ via rbm_misc_tex.py.
"""
import os, sys, math
HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import bpy
import rb_materials as RM
import rbm_misc_lib as L
from rbm_misc_lib import G, lin


# ============================================================================== PAPER FAMILY
PAPER = {
    # --- playing-card stock: coated, whiter, thin, creases + stress whitening, edge-worn
    "card": dict(
        clean=(0.70, 0.69, 0.62), aged=(0.50, 0.44, 0.31), age_rand=0.5, age_lo=0.35, age_hi=0.80,
        form=0.10, stain=0.35, stain_col=(0.22, 0.14, 0.07), tide_col=(0.30, 0.19, 0.09),
        fox_scale=190.0, fox_density=0.10, fox_col=(0.20, 0.09, 0.035), fox_halo=(0.40, 0.27, 0.12),
        edge_r=0.00035, edge_amt=0.85, edge_col=(0.40, 0.34, 0.25), dirt=0.55, dirt_col=(0.13, 0.10, 0.07),
        dust=0.22, dust_col=(0.30, 0.29, 0.27),
        rough=0.42, spec=0.5, coat=0.35, coat_rough=0.22, sss=0.18, sss_scale=0.0007, transl=0.10, transl_col=(0.55, 0.50, 0.38),
        fib_amp=0.00005, crease=0.65, crumple=0.0, laid=0.0, text=0.0,
    ),
    # --- yellowed paper scraps / pages: matte, fibrous, stained, foxed, text, crumpled
    "aged": dict(
        clean=(0.55, 0.49, 0.35), aged=(0.36, 0.28, 0.15), age_rand=0.7, age_lo=0.25, age_hi=0.70,
        form=0.20, stain=0.60, stain_col=(0.18, 0.11, 0.05), tide_col=(0.24, 0.15, 0.07),
        fox_scale=150.0, fox_density=0.22, fox_col=(0.17, 0.075, 0.03), fox_halo=(0.36, 0.22, 0.09),
        edge_r=0.00030, edge_amt=0.65, edge_col=(0.62, 0.57, 0.44), dirt=0.45, dirt_col=(0.11, 0.085, 0.06),
        dust=0.30, dust_col=(0.30, 0.29, 0.27),
        rough=0.86, spec=0.28, coat=0.0, coat_rough=0.3, sss=0.10, sss_scale=0.0006, transl=0.12, transl_col=(0.45, 0.38, 0.22),
        fib_amp=0.00008, crease=0.5, crumple=1.0, laid=0.0, text=0.55,
    ),
    # --- cream laid envelope paper
    "envelope": dict(
        clean=(0.64, 0.60, 0.50), aged=(0.46, 0.39, 0.26), age_rand=0.5, age_lo=0.30, age_hi=0.80,
        form=0.14, stain=0.40, stain_col=(0.20, 0.13, 0.06), tide_col=(0.28, 0.18, 0.08),
        fox_scale=170.0, fox_density=0.12, fox_col=(0.18, 0.08, 0.03), fox_halo=(0.38, 0.25, 0.11),
        edge_r=0.00045, edge_amt=0.90, edge_col=(0.34, 0.25, 0.14), dirt=0.50, dirt_col=(0.12, 0.09, 0.06),
        dust=0.20, dust_col=(0.30, 0.29, 0.27),
        rough=0.70, spec=0.38, coat=0.0, coat_rough=0.3, sss=0.14, sss_scale=0.0008, transl=0.10, transl_col=(0.52, 0.46, 0.32),
        fib_amp=0.00007, crease=0.8, crumple=0.0, laid=1.0, text=0.0,
    ),
}


def _paper(m, P):
    g = G(m)
    base = g.base()
    R = g.rand()
    up = g.up()

    # ---- fibre / formation / speckle maps (two scales + rotation so the tile never repeats visibly)
    t1 = g.image("paper_grain_1k.png", base, scale=9.0, label="paper grain A")
    t2 = g.image("paper_grain_1k.png", base, scale=23.0, rot=(0.9, 0.5, 1.3), label="paper grain B")
    f1, c1, s1 = g.sep_col(t1.outputs["Color"])
    f2, c2, s2 = g.sep_col(t2.outputs["Color"])
    fibre = g.mul(g.add(f1, f2), 0.5)
    cloud = g.mul(g.add(c1, c2), 0.5)
    speck = g.mul(g.add(s1, s2), 0.5)

    # ---- large scale yellowing (per object bias)
    n_age = g.noise(base, 5.5, detail=3.0, rough=0.55, label="age")
    age = g.smooth(g.add(n_age, g.mul(g.sub(R, 0.5), P["age_rand"])), P["age_lo"], P["age_hi"])
    col = g.mix(age, P["clean"], P["aged"], label="age tint")
    # formation (look-through cloudiness)
    col = g.mix(1.0, col, g.madd(cloud, P["form"], 1.0 - 0.5 * P["form"]), blend="MULTIPLY", label="formation")

    # ---- tea / water stains with tide-lines
    sn = g.noise(base, 9.0, detail=4.0, rough=0.6, dist=0.30, label="stain field")
    thr = g.sub(0.66, g.mul(P["stain"], 0.18))
    thr = g.add(thr, g.mul(g.sub(g.rand(3.7), 0.5), 0.10))
    blot = g.smooth(sn, thr, g.add(thr, 0.07))
    tide = g.mapr(g.absv(g.sub(sn, g.add(thr, 0.035))), 0.0, 0.016, 1.0, 0.0)
    col = g.mix(g.mul(blot, 0.75), col, P["stain_col"], label="stain")
    col = g.mix(g.mul(tide, g.mul(0.7, g.smooth(sn, thr, g.add(thr, 0.25)))), col, P["tide_col"], label="tide-mark")
    stain_amt = blot

    # ---- foxing: sparse rusty spots with halos
    v = g.voro(base, P["fox_scale"], "F1", 1.0, label="foxing cells")
    vd = v.outputs["Distance"]
    vr, vg, vb = g.sep_col(v.outputs["Color"])
    here = g.gt(vr, 1.0 - P["fox_density"])
    rad = g.madd(vg, 0.16, 0.07)
    core = g.mul(here, g.inv(g.smooth(vd, g.mul(rad, 0.5), rad)))
    halo = g.mul(g.mul(here, g.inv(g.smooth(vd, rad, g.mul(rad, 2.6)))), 0.55)
    col = g.mix(g.mul(halo, 0.6), col, P["fox_halo"], label="fox halo")
    col = g.mix(g.mul(core, 0.95), col, P["fox_col"], label="fox core")

    # ---- creases / bend lines (planes through the object, random angle) with stress whitening
    oc = g.objco()
    h_crease = 0.0
    white = 0.0
    if P["crease"] > 0:
        def crease(k, amp):
            ang = g.mul(g.rand(k), 6.2832)
            nx = g.math("COSINE", ang)
            ny = g.math("SINE", ang)
            ox, oy, oz = g.sep(oc)
            dline = g.sub(g.add(g.mul(ox, nx), g.mul(oy, ny)), g.mul(g.sub(g.rand(k + 2.3, 0.4), 0.5), 0.06))
            dd = g.absv(dline)
            wob = g.noise(base, 60.0, detail=1.0, label="crease wobble")
            dd = g.add(dd, g.mul(g.sub(wob, 0.5), 0.0012))
            gate = g.gt(g.rand(k + 1.1, 0.2), 1.0 - P["crease"])
            groove = g.mul(g.math("EXPONENT", g.sub(0.0, g.mul(g.pw(g.div(dd, 0.0007), 2.0), 1.0))), gate)
            wmask = g.mul(g.mapr(dd, 0.0, 0.0022, 1.0, 0.0, "SMOOTHSTEP"), gate)
            return groove, wmask
        gr1, w1 = crease(5.31, 1.0)
        gr2, w2 = crease(9.17, 0.8)
        h_crease = g.sub(0.0, g.mul(g.add(gr1, g.mul(gr2, 0.8)), 0.00035))
        white = g.mul(g.mx(w1, g.mul(w2, 0.8)), g.add(0.55, g.mul(speck, 0.9)))
        col = g.mix(g.mul(white, 0.55), col, (0.74, 0.72, 0.66), label="stress whitening")

    # ---- crumple facets (voronoi planes with ridges)
    h_crumple = 0.0
    if P["crumple"] > 0:
        cs = 62.0
        cv = g.voro(base, cs, "F1", 1.0, label="crumple cells")
        delta = g.vscale(g.vsub(base, cv.outputs["Position"]), cs)
        tilt = g.dot(g.vsub(cv.outputs["Color"], (0.5, 0.5, 0.5)), delta)
        ridge = g.smooth(g.edge_dist(base, cs), 0.0, 0.10)
        h_crumple = g.mul(g.add(g.mul(tilt, 0.5), g.mul(ridge, 0.25)), 0.0016 * P["crumple"])
        crumple_shade = g.mapr(tilt, -0.45, 0.45, 0.88, 1.08)
        col = g.mix(1.0, col, crumple_shade, blend="MULTIPLY", label="crumple shading")

    # ---- fake print (aged scraps)
    ink_amt = 0.0
    if P["text"] > 0:
        tx = g.image("paper_text_2k.png", base, scale=1.0 / 0.30, blend=0.0, label="print text")
        tval = g.sep_col(tx.outputs["Color"])[0]
        region = g.smooth(g.noise(base, 4.0, detail=2.0), 0.38, 0.52)
        gate = g.gt(g.rand(7.7, 0.13), 1.0 - P["text"])
        ink_amt = g.mul(g.mul(tval, region), g.mul(gate, 0.62))
        col = g.mix(ink_amt, col, (0.035, 0.032, 0.03), label="print")

    # ---- edges (fibre fuzz / browning) + crevice dirt + dust
    edge, bevn = g.edge_mask(P["edge_r"], samples=4)
    col = g.mix(g.mul(edge, P["edge_amt"]), col, P["edge_col"], label="edge wear")
    ao = g.ao(0.006, samples=4)
    dirt = g.mul(g.inv(ao), P["dirt"])
    col = g.mix(dirt, col, P["dirt_col"], label="crevice dirt")
    dn = g.noise(base, 38.0, detail=4.0, rough=0.6, label="dust patchiness")
    dust = g.mul(g.mul(g.smooth(up, 0.55, 0.95), g.smooth(dn, 0.32, 0.62)), P["dust"] * 2.4)
    dust = g.sat(g.mul(dust, g.add(0.6, g.mul(g.rand(2.9), 0.8))))
    col = g.mix(dust, col, P["dust_col"], label="dust")

    # ---- roughness / specular / coat
    rough = g.add(P["rough"], g.add(g.mul(g.sub(fibre, 0.5), 0.14), g.mul(g.sub(speck, 0.5), 0.10)))
    rough = g.add(rough, g.add(g.mul(stain_amt, 0.12), g.mul(edge, 0.28)))
    if P["crease"] > 0:
        rough = g.add(rough, g.mul(white, 0.25))
    rough = g.mixf(dust, rough, 1.0)
    rough = g.sat(rough)
    coat = g.mul(P["coat"], g.mul(g.inv(g.mn(edge, 1.0)), g.inv(dust)))
    if P["crease"] > 0:
        coat = g.mul(coat, g.inv(g.mul(white, 0.8)))

    # ---- normal: fibre relief + creases + crumple, softened by the bevel normal
    h = g.mul(g.sub(fibre, 0.5), P["fib_amp"])
    if P["laid"] > 0:
        ct = g.wave(base, 1050.0, dist=2.0, detail=1.0, kind="BANDS", direction="Y", profile="SIN")
        h = g.add(h, g.mul(ct, 0.000018))
        chain = g.wave(base, 40.0, dist=0.5, kind="BANDS", direction="X", profile="SIN")
        h = g.add(h, g.mul(chain, 0.000012))
    if P["crease"] > 0:
        h = g.add(h, h_crease)
    if P["crumple"] > 0:
        h = g.add(h, h_crumple)
    nrm = g.bump(h, dist=1.0, strength=1.0, normal=bevn)

    bsdf = g.principled(**{
        "Base Color": col, "Roughness": rough, "Specular IOR Level": P["spec"],
        "Coat Weight": coat, "Coat Roughness": P["coat_rough"],
        "Sheen Weight": g.mul(dust, 0.6), "Sheen Roughness": 0.5,
        "Subsurface Weight": P["sss"], "Subsurface Radius": (1.0, 0.75, 0.5), "Subsurface Scale": P["sss_scale"],
        "Normal": nrm,
    })
    surf = bsdf.outputs[0]
    if P["transl"] > 0:
        tr = g.new("ShaderNodeBsdfTranslucent", "Paper translucency")
        g.feed(tr, "Color", g.mix(1.0, col, P["transl_col"], blend="MULTIPLY"))
        g.feed(tr, "Normal", nrm)
        surf = g.mixshader(P["transl"], surf, tr.outputs[0])
    g.output(surf)
    m.diffuse_color = (*P["clean"], 1.0)
    m.roughness = P["rough"]


@RM.register("paper_card_white")
def _paper_card_white(m):
    _paper(m, PAPER["card"])


@RM.register("paper_aged")
def _paper_aged(m):
    _paper(m, PAPER["aged"])


@RM.register("paper_envelope")
def _paper_envelope(m):
    _paper(m, PAPER["envelope"])


# ============================================================================== RED SEALING WAX
@RM.register("wax_red")
def _wax_red(m):
    g = G(m)
    base = g.base()
    R = g.rand()
    n_tone = g.noise(base, 42.0, detail=3.0, rough=0.55, label="tone")
    tone = g.smooth(g.add(n_tone, g.mul(g.sub(R, 0.5), 0.25)), 0.28, 0.72)
    col = g.mix(tone, (0.070, 0.0030, 0.0042), (0.230, 0.0080, 0.0090), label="crimson tone")
    fl = g.smooth(g.noise(base, 220.0, detail=2.0), 0.60, 0.74)
    col = g.mix(g.mul(fl, 0.7), col, (0.028, 0.0035, 0.0028), label="scorch flecks")
    edge, bevn = g.edge_mask(0.0008, 4)
    col = g.mix(g.mul(edge, 0.5), col, (0.36, 0.050, 0.040), label="worn edge")
    col = g.mix(g.dirt_mask(0.004, 0.85, 6), col, (0.020, 0.0016, 0.0015), label="crevice dirt")
    crack = g.crack_mask(105.0, 0.030, 0.0035, 11.0, 0.40, 0.56)
    pits, pv = g.pit_mask(520.0, 0.10, 0.26)
    col = g.mix(g.mul(crack, 0.85), col, (0.020, 0.002, 0.002), label="cracks")
    col = g.mix(g.mul(pits, 0.7), col, (0.025, 0.003, 0.0035), label="bubbles")
    dust = g.dust_mask(0.35)
    col = g.mix(dust, col, (0.30, 0.285, 0.265), label="dust")
    rn = g.noise(base, 120.0, detail=3.0)
    rough = g.add(0.20, g.add(g.mul(g.sub(rn, 0.5), 0.22), g.add(g.mul(crack, 0.35), g.mul(edge, 0.25))))
    rough = g.mixf(dust, g.sat(rough), 1.0)
    flow = g.noise(base, 170.0, detail=2.0, rough=0.5, dist=0.5)
    peel = g.noise(base, 700.0, detail=1.0)
    h = g.add(g.mul(flow, 0.00006), g.mul(peel, 0.000012))
    h = g.sub(h, g.add(g.mul(pits, 0.00010), g.mul(crack, 0.00007)))
    nrm = g.bump(h, 1.0, 1.0, normal=bevn)
    bsdf = g.principled(**{
        "Base Color": col, "Roughness": rough, "Specular IOR Level": 0.5, "IOR": 1.46,
        "Coat Weight": g.mul(0.65, g.inv(g.mn(dust, 1.0))), "Coat Roughness": 0.07, "Coat IOR": 1.46,
        "Subsurface Weight": 0.55, "Subsurface Radius": (2.4, 0.30, 0.18), "Subsurface Scale": 0.0016,
        "Sheen Weight": g.mul(dust, 0.5), "Normal": nrm})
    g.output(bsdf)
    m.diffuse_color = (0.16, 0.005, 0.006, 1.0)


# ============================================================================== CANDLE WAX
@RM.register("candle_wax")
def _candle_wax(m):
    g = G(m)
    base = g.base()
    R = g.rand()
    # tone: ivory -> yellowed, plus vertical drip/mould streaks (noise squashed along local Z)
    yel = g.smooth(g.add(g.noise(base, 8.0, detail=3.0), g.mul(g.sub(R, 0.5), 0.35)), 0.35, 0.75)
    col = g.mix(yel, (0.790, 0.750, 0.610), (0.690, 0.590, 0.390), label="ivory to yellow")
    sv = g.vmul(base, (1.0, 1.0, 0.06))
    streak = g.noise(sv, 85.0, detail=3.0, rough=0.55, label="vertical streaks")
    col = g.mix(1.0, col, g.madd(streak, 0.12, 0.94), blend="MULTIPLY", label="streaks")
    mott = g.noise(base, 260.0, detail=2.0)
    col = g.mix(1.0, col, g.madd(mott, 0.06, 0.97), blend="MULTIPLY")
    edge, bevn = g.edge_mask(0.0015, 4)
    col = g.mix(g.mul(edge, 0.5), col, (0.80, 0.77, 0.66), label="chipped edge (fresh wax)")
    col = g.mix(g.dirt_mask(0.008, 0.55, 5), col, (0.20, 0.15, 0.09), label="crevice grime")
    pits, _ = g.pit_mask(420.0, 0.12, 0.24)
    col = g.mix(g.mul(pits, 0.55), col, (0.32, 0.27, 0.19), label="pits")
    # fingerprints / grey smudges
    sm = g.smooth(g.noise(g.vmul(base, (1.0, 1.0, 0.5)), 24.0, detail=3.0, dist=0.2), 0.58, 0.72)
    col = g.mix(g.mul(sm, 0.35), col, (0.42, 0.38, 0.30), label="handling smudges")
    dust = g.dust_mask(0.55, 30.0)
    col = g.mix(dust, col, (0.30, 0.285, 0.265), label="dust")
    rough = g.add(0.36, g.add(g.mul(g.sub(streak, 0.5), 0.18), g.mul(sm, -0.12)))
    rough = g.mixf(dust, g.sat(rough), 1.0)
    # dipping rings along Z + streak relief + pits
    rings = g.wave(g.objco(), 26.0, dist=1.5, detail=2.0, kind="BANDS", direction="Z", profile="SIN")
    h = g.add(g.mul(g.sub(rings, 0.5), 0.00005), g.mul(g.sub(streak, 0.5), 0.00005))
    h = g.sub(h, g.mul(pits, 0.00008))
    nrm = g.bump(h, 1.0, 1.0, normal=bevn)
    bsdf = g.principled(**{
        "Base Color": col, "Roughness": rough, "Specular IOR Level": 0.45, "IOR": 1.45,
        "Subsurface Weight": 0.90, "Subsurface Radius": (1.0, 0.72, 0.50), "Subsurface Scale": 0.0065, "Subsurface Anisotropy": 0.2,
        "Sheen Weight": g.mul(dust, 0.6), "Sheen Roughness": 0.45, "Normal": nrm})
    g.output(bsdf)
    m.diffuse_color = (0.75, 0.70, 0.56, 1.0)


# ============================================================================== BONE
@RM.register("bone_skull")
def _bone_skull(m):
    g = G(m)
    base = g.base()
    R = g.rand()
    n_big = g.noise(base, 16.0, detail=5.0, rough=0.6, dist=0.4, label="staining")
    stain = g.smooth(g.add(n_big, g.mul(g.sub(R, 0.5), 0.2)), 0.32, 0.75)
    col = g.ramp(stain, [(0.0, (0.600, 0.555, 0.440)), (0.55, (0.500, 0.420, 0.270)), (1.0, (0.250, 0.165, 0.085))], label="bone tone")
    mot = g.noise(base, 110.0, detail=4.0, rough=0.6)
    col = g.mix(1.0, col, g.madd(mot, 0.24, 0.88), blend="MULTIPLY", label="mottling")
    cav = g.pw(g.dirt_mask(0.035, 1.0, 8), 1.3)
    col = g.mix(g.mul(cav, 0.85), col, (0.115, 0.072, 0.040), label="cavity dirt")
    crack = g.crack_mask(70.0, 0.022, 0.006, 8.0, 0.40, 0.55)
    pits, _ = g.pit_mask(800.0, 0.35, 0.28)
    col = g.mix(g.mul(crack, 0.9), col, (0.105, 0.062, 0.030), label="cracks")
    col = g.mix(g.mul(pits, 0.6), col, (0.200, 0.130, 0.070), label="pores")
    pt = g.smooth(g.pointiness(), 0.50, 0.63)
    col = g.mix(g.mul(pt, 0.35), col, (0.680, 0.635, 0.510), label="worn prominences")
    dust = g.dust_mask(0.30)
    col = g.mix(dust, col, (0.30, 0.285, 0.26), label="dust")
    rn = g.noise(base, 60.0, detail=4.0)
    rough = g.add(0.52, g.add(g.mul(g.sub(rn, 0.5), 0.35), g.add(g.mul(crack, 0.2), g.mul(pt, -0.18))))
    rough = g.mixf(dust, g.sat(rough), 1.0)
    h = g.add(g.mul(n_big, 0.0004), g.mul(g.noise(base, 340.0, detail=4.0), 0.00008))
    h = g.sub(h, g.add(g.mul(crack, 0.00022), g.mul(pits, 0.00015)))
    nrm = g.bump(h, 1.0, 1.0)
    bsdf = g.principled(**{
        "Base Color": col, "Roughness": rough, "Specular IOR Level": 0.42, "IOR": 1.5,
        "Subsurface Weight": 0.32, "Subsurface Radius": (1.0, 0.80, 0.55), "Subsurface Scale": 0.0040,
        "Sheen Weight": g.add(0.12, g.mul(dust, 0.4)), "Sheen Roughness": 0.5, "Normal": nrm})
    g.output(bsdf)
    m.diffuse_color = (0.56, 0.51, 0.39, 1.0)


# ============================================================================== IVY
@RM.register("ivy_leaf")
def _ivy_leaf(m):
    g = G(m)
    base = g.base()
    R = g.rand()
    back = g.backfacing()
    tn = g.noise(base, 9.0, detail=2.0)
    ln = g.noise(base, 28.0, detail=3.0)
    young = g.smooth(g.add(tn, g.mul(g.sub(R, 0.5), 0.35)), 0.35, 0.70)
    top = g.mix(young, (0.020, 0.066, 0.020), (0.066, 0.145, 0.030), label="leaf tone")
    top = g.mix(1.0, top, g.madd(ln, 0.30, 0.85), blend="MULTIPLY")
    old = g.smooth(g.noise(base, 14.0, detail=3.0, dist=0.3), 0.58, 0.72)
    top = g.mix(g.mul(old, 0.55), top, (0.115, 0.115, 0.030), label="yellowing")
    dead = g.smooth(g.noise(base, 11.0, detail=3.0), 0.68, 0.78)
    top = g.mix(g.mul(dead, 0.75), top, (0.090, 0.050, 0.014), label="dead patches")
    # veins: voronoi cell borders (coarse + reticulate)
    warp = g.noise_c(base, 30.0, detail=2.0)
    wv = g.vadd(base, g.vscale(g.vsub(warp, (0.5, 0.5, 0.5)), 0.012))
    ve1 = g.inv(g.smooth(g.edge_dist(wv, 32.0), 0.0, 0.050))
    ve2 = g.inv(g.smooth(g.edge_dist(wv, 120.0), 0.0, 0.070))
    vein = g.mx(ve1, g.mul(ve2, 0.55))
    top = g.mix(g.mul(vein, 0.65), top, (0.130, 0.215, 0.085), label="veins")
    underside = g.mix(g.mul(vein, 0.6), (0.085, 0.150, 0.070), (0.150, 0.225, 0.110))
    col = g.mix(back, top, underside, label="top / underside")
    dust = g.dust_mask(0.30, 34.0)
    col = g.mix(g.mul(dust, g.inv(back)), col, (0.30, 0.29, 0.27), label="dust")
    rough = g.add(g.add(0.30, g.mul(back, 0.28)), g.mul(g.sub(ln, 0.5), 0.12))
    rough = g.mixf(g.mul(dust, g.inv(back)), g.sat(rough), 1.0)
    blister = g.noise(base, 380.0, detail=1.0)
    h = g.add(g.mul(blister, 0.00004), g.sub(0.0, g.mul(vein, 0.00018)))
    nrm = g.bump(h, 1.0, 1.0)
    bsdf = g.principled(**{
        "Base Color": col, "Roughness": rough, "Specular IOR Level": 0.55, "IOR": 1.45,
        "Coat Weight": g.mul(0.35, g.inv(g.mn(g.add(dust, back), 1.0))), "Coat Roughness": 0.10,
        "Subsurface Weight": 0.08, "Subsurface Radius": (0.8, 1.0, 0.4), "Subsurface Scale": 0.0006,
        "Sheen Weight": g.mul(dust, 0.5), "Normal": nrm})
    tr = g.new("ShaderNodeBsdfTranslucent", "Leaf translucency")
    g.feed(tr, "Color", g.mix(1.0, col, (0.60, 1.0, 0.35), blend="MULTIPLY"))
    g.feed(tr, "Normal", nrm)
    surf = g.mixshader(g.mul(0.30, g.inv(g.mul(dust, 0.8))), bsdf.outputs[0], tr.outputs[0])
    g.output(surf)
    m.diffuse_color = (0.025, 0.060, 0.022, 1.0)


# ============================================================================== CERAMIC
def _ceramic(m, body, body_aged, grime, glaze_rough):
    g = G(m)
    base = g.base()
    R = g.rand()
    tone = g.smooth(g.add(g.noise(base, 7.0, detail=4.0, dist=0.3), g.mul(g.sub(R, 0.5), 0.3)), 0.32, 0.78)
    col = g.mix(tone, body, body_aged, label="body tone")
    crack = g.crack_mask(150.0, 0.017, 0.003, 7.0, 0.30, 0.48)
    pits, _ = g.pit_mask(1300.0, 0.10, 0.25)
    edge, bevn = g.edge_mask(0.0012, 4)
    col = g.mix(g.mul(crack, 0.75), col, grime, label="crazing (dirt-filled)")
    col = g.mix(g.mul(pits, 0.6), col, grime, label="pinholes")
    col = g.mix(g.mul(edge, 0.85), col, (0.50, 0.44, 0.33), label="chipped glaze: biscuit")
    col = g.mix(g.dirt_mask(0.012, 0.65, 5), col, (0.13, 0.105, 0.075), label="crevice grime")
    dust = g.dust_mask(0.28)
    col = g.mix(dust, col, (0.30, 0.285, 0.26), label="dust")
    glaze = g.mul(g.mul(g.inv(g.mul(edge, 0.9)), g.inv(g.mul(crack, 0.9))), g.inv(dust))
    gn = g.noise(base, 45.0, detail=3.0)
    rough = g.add(0.38, g.mul(g.sub(gn, 0.5), 0.2))
    rough = g.mixf(g.mx(edge, dust), g.sat(rough), 0.92)
    coat_r = g.add(glaze_rough, g.mul(g.sub(gn, 0.5), 0.06))
    h = g.sub(g.mul(g.noise(base, 600.0, detail=1.0), 0.000012), g.add(g.mul(crack, 0.00008), g.mul(pits, 0.00010)))
    nrm = g.bump(h, 1.0, 1.0, normal=bevn)
    bsdf = g.principled(**{
        "Base Color": col, "Roughness": rough, "Specular IOR Level": 0.5, "IOR": 1.5,
        "Coat Weight": g.sat(glaze), "Coat Roughness": g.sat(coat_r), "Coat IOR": 1.5,
        "Subsurface Weight": 0.10, "Subsurface Radius": (1.0, 0.8, 0.6), "Subsurface Scale": 0.0030,
        "Sheen Weight": g.mul(dust, 0.5), "Normal": nrm})
    g.output(bsdf)
    m.diffuse_color = (*body, 1.0)


@RM.register("ceramic_white")
def _ceramic_white(m):
    _ceramic(m, (0.640, 0.630, 0.585), (0.540, 0.495, 0.385), (0.105, 0.088, 0.062), 0.050)


@RM.register("ceramic_black_glazed")          # EXTRA (not in catalog): black glazed ashtray / pottery, same crazing + wear logic
def _ceramic_black(m):
    _ceramic(m, (0.014, 0.015, 0.016), (0.022, 0.021, 0.019), (0.20, 0.18, 0.15), 0.035)


# ============================================================================== QUARTZ
QUARTZ = dict(veil=14.0, veil_amp=420.0, frac=3200.0, frac_mask=(0.48, 0.64), aniso=0.45, scatter=(0.92, 0.95, 1.0),
              frost=0.30, rough0=0.012, absorb=5.0, milk=0.0)


def _quartz_build(m, P):
    g = G(m)
    base = g.base()
    R = g.rand()
    fn = g.noise(base, 55.0, detail=4.0, rough=0.6)
    frost = g.smooth(fn, 0.52, 0.66)
    edge, bevn = g.edge_mask(0.0008, 4)
    rough = g.add(P["rough0"], g.add(g.mul(frost, P["frost"]), g.mul(edge, 0.10)))
    gl = g.new("ShaderNodeBsdfGlass", "Quartz IOR 1.544", distribution="MULTI_GGX")
    g.feed(gl, "Color", (0.975, 0.99, 1.0))
    g.feed(gl, "Roughness", rough)
    g.feed(gl, "IOR", 1.544)
    g.feed(gl, "Normal", bevn)
    fr = g.new("ShaderNodeBsdfDiffuse", "Frosted white")
    g.feed(fr, "Color", (0.62, 0.65, 0.68))
    surf = g.mixshader(g.mul(frost, 0.25), gl.outputs[0], fr.outputs[0])
    lp = g.lightpath()
    tr = g.new("ShaderNodeBsdfTransparent")
    surf = g.mixshader(lp.outputs["Is Shadow Ray"], surf, tr.outputs[0])      # light reaches the crystal interior
    # interior: milky veils + feather fractures (thin sheets) + faint absorption
    veil = g.noise(base, 150.0, detail=3.0, rough=0.6, dist=0.4)
    dens = g.add(P["veil"], g.mul(g.smooth(veil, 0.50, 0.78), P["veil_amp"]))
    fr_n = g.noise(base, 85.0, detail=1.0, dist=0.8)
    ridge = g.inv(g.smooth(g.absv(g.sub(fr_n, 0.5)), 0.0, 0.020))
    fmask = g.smooth(g.noise(base, 22.0, detail=2.0), P["frac_mask"][0], P["frac_mask"][1])
    dens = g.add(dens, g.mul(g.mul(ridge, fmask), P["frac"]))
    dens = g.mul(dens, g.add(0.7, g.mul(R, 0.6)))
    vs = g.new("ShaderNodeVolumeScatter", "milky scatter")
    g.feed(vs, "Color", P["scatter"])
    g.feed(vs, "Density", dens)
    g.feed(vs, "Anisotropy", P["aniso"])
    va = g.new("ShaderNodeVolumeAbsorption", "faint absorption")
    g.feed(va, "Color", (0.93, 0.96, 0.99))
    g.feed(va, "Density", P["absorb"])
    vol = g.addshader(vs.outputs[0], va.outputs[0])
    if P["milk"] > 0:                      # a touch of self-glow standing in for the ambient light a real crystal collects
        em = g.new("ShaderNodeEmission", "internal glow")
        g.feed(em, "Color", (0.80, 0.88, 1.0))
        g.feed(em, "Strength", g.mul(dens, P["milk"]))
        vol = g.addshader(vol, em.outputs[0])
    g.output(surf, volume=vol)
    m.diffuse_color = (0.8, 0.85, 0.9, 1.0)


@RM.register("quartz_crystal")
def _quartz(m):
    _quartz_build(m, QUARTZ)


# ============================================================================== INK
@RM.register("ink_black")
def _ink_black(m):
    g = G(m)
    base = g.base()
    R = g.rand()
    t1 = g.image("paper_grain_1k.png", base, scale=14.0, label="paper fibre")
    fib, cl, sp = g.sep_col(t1.outputs["Color"])
    fade = g.smooth(g.noise(base, 6.0, detail=3.0), 0.45, 0.80)
    col = g.mix(g.mul(fade, 0.8), (0.0105, 0.0105, 0.0125), (0.040, 0.034, 0.030), label="ink density")
    # ink does not quite cover the highest paper fibres
    tooth = g.smooth(fib, 0.78, 0.98)
    col = g.mix(g.mul(tooth, 0.25), col, (0.12, 0.10, 0.085), label="fibre tooth")
    edge, bevn = g.edge_mask(0.0003, 3)
    col = g.mix(g.mul(edge, 0.45), col, (0.055, 0.045, 0.036), label="edge thinning")
    dust = g.dust_mask(0.30)
    col = g.mix(dust, col, (0.28, 0.27, 0.25), label="dust")
    rn = g.noise(base, 70.0, detail=3.0)
    rough = g.add(0.34, g.add(g.mul(g.sub(rn, 0.5), 0.25), g.mul(tooth, 0.25)))
    rough = g.mixf(dust, g.sat(rough), 1.0)
    h = g.mul(g.sub(fib, 0.5), 0.000035)
    nrm = g.bump(h, 1.0, 1.0, normal=bevn)
    bsdf = g.principled(**{"Base Color": col, "Roughness": rough, "Specular IOR Level": 0.5, "IOR": 1.5,
                           "Sheen Weight": g.mul(dust, 0.5), "Normal": nrm})
    g.output(bsdf)
    m.diffuse_color = (0.01, 0.01, 0.012, 1.0)


# ============================================================================== BAKELITE
@RM.register("bakelite_dark")
def _bakelite(m):
    g = G(m)
    base = g.base()
    R = g.rand()
    # moulded marbling swirls: wave rings distorted by noise
    sw = g.wave(base, 11.0, dist=7.0, detail=3.0, kind="RINGS", direction="Z", profile="SIN")
    swirl = g.smooth(sw, 0.30, 0.70)
    tone = g.add(g.mul(swirl, 0.6), g.mul(g.noise(base, 30.0, detail=3.0), 0.5))
    col = g.mix(g.smooth(tone, 0.35, 0.85), (0.020, 0.0085, 0.0050), (0.062, 0.026, 0.013), label="brown marbling")
    flk = g.smooth(g.noise(base, 900.0, detail=2.0), 0.64, 0.80)                       # wood-flour filler flecks
    col = g.mix(g.mul(flk, 0.55), col, (0.090, 0.045, 0.022), label="filler flecks")
    edge, bevn = g.edge_mask(0.0010, 4)
    col = g.mix(g.mul(edge, 0.60), col, (0.130, 0.060, 0.030), label="worn edge")
    col = g.mix(g.dirt_mask(0.010, 0.65, 5), col, (0.010, 0.006, 0.004), label="grime")
    pits, _ = g.pit_mask(750.0, 0.09, 0.24)
    col = g.mix(g.mul(pits, 0.6), col, (0.008, 0.004, 0.003), label="pits")
    crack = g.crack_mask(60.0, 0.014, 0.004, 8.0, 0.52, 0.62)
    col = g.mix(g.mul(crack, 0.7), col, (0.008, 0.005, 0.004), label="hairline cracks")
    dust = g.dust_mask(0.30)
    col = g.mix(dust, col, (0.28, 0.27, 0.25), label="dust")
    # micro scratches: very stretched noise, rougher where scratched
    scr = g.smooth(g.noise(g.vmul(base, (1.0, 14.0, 1.0)), 420.0, detail=2.0), 0.62, 0.78)
    scr2 = g.smooth(g.noise(g.vmul(base, (14.0, 1.0, 1.0)), 380.0, detail=2.0), 0.64, 0.80)
    scratch = g.mx(scr, scr2)
    rn = g.noise(base, 55.0, detail=3.0)
    rough = g.add(0.20, g.add(g.mul(g.sub(rn, 0.5), 0.16), g.add(g.mul(scratch, 0.22), g.mul(edge, 0.25))))
    rough = g.mixf(dust, g.sat(rough), 1.0)
    h = g.sub(g.mul(g.noise(base, 500.0, detail=1.0), 0.000008), g.add(g.mul(pits, 0.00010), g.mul(crack, 0.00012)))
    nrm = g.bump(h, 1.0, 1.0, normal=bevn)
    bsdf = g.principled(**{
        "Base Color": col, "Roughness": rough, "Specular IOR Level": 0.55, "IOR": 1.55,
        "Coat Weight": g.mul(0.40, g.inv(g.mx(dust, g.mul(scratch, 0.6)))), "Coat Roughness": 0.08, "Coat IOR": 1.5,
        "Subsurface Weight": 0.16, "Subsurface Radius": (1.0, 0.25, 0.10), "Subsurface Scale": 0.0020,
        "Sheen Weight": g.mul(dust, 0.5), "Normal": nrm})
    g.output(bsdf)
    m.diffuse_color = (0.020, 0.015, 0.012, 1.0)


# ============================================================================== LIQUIDS
def _liquid(m, sigma, ior, scatter, tint, dens_var=0.12):
    """Closed liquid mesh: refractive interface (Glass) + volume absorption (per-channel coefficient sigma, 1/m)."""
    g = G(m)
    R = g.rand()
    col, dens = L.sigma_to_absorption(sigma)
    gl = g.new("ShaderNodeBsdfGlass", "Liquid IOR %.3f" % ior, distribution="MULTI_GGX")
    g.feed(gl, "Color", tint)
    g.feed(gl, "Roughness", 0.0)
    g.feed(gl, "IOR", ior)
    tr = g.new("ShaderNodeBsdfTransparent")
    surf = g.mixshader(g.lightpath().outputs["Is Shadow Ray"], gl.outputs[0], tr.outputs[0])      # coloured shadows through the liquid
    va = g.new("ShaderNodeVolumeAbsorption", "Absorption (1-colour)*density")
    g.feed(va, "Color", col)
    g.feed(va, "Density", g.mul(dens, g.add(1.0 - dens_var, g.mul(R, 2.0 * dens_var))))
    vol = va.outputs[0]
    if scatter > 0:
        vs = g.new("ShaderNodeVolumeScatter", "haze")
        g.feed(vs, "Color", tint)
        g.feed(vs, "Density", scatter)
        g.feed(vs, "Anisotropy", 0.2)
        vol = g.addshader(vol, vs.outputs[0])
    g.output(surf, volume=vol)


@RM.register("liquid_red_wine")
def _wine(m):
    # sigma (1/m): red survives, green/blue die within ~1 cm -> burgundy at 5 cm depth, ruby-pink at the thin rim
    _liquid(m, (42.0, 130.0, 95.0), 1.345, 1.5, (1.0, 0.92, 0.94))
    m.diffuse_color = (0.30, 0.01, 0.015, 1.0)


@RM.register("liquid_whisky")
def _whisky(m):
    _liquid(m, (7.5, 40.0, 150.0), 1.355, 0.0, (1.0, 0.99, 0.96))
    m.diffuse_color = (0.60, 0.25, 0.04, 1.0)
