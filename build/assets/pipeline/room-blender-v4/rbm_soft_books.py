"""rbm_soft_books.py - the book family of the soft-goods library (imported by rbm_soft.py).

Catalog names:  leather_book_brown  leather_book_dark  cloth_book_green  cloth_book_blue  cloth_book_red  leather_burgundy_tooled

One generic builder for all six.  Book geometry convention (nothing else is needed, no UVs):
  * a book is its own object (or at least its own mesh island) built as a box-like solid
  * the box axes are classified from the bounding box:  longest = height of the book (spine direction),
    middle = width of the cover, thinnest = thickness.  The book may stand upright or lie flat, in any rotation about Z/X/Y
    multiples of 90 deg (the box must be axis aligned in object space, which every rb.box based book is).
  * faces whose normal is along the middle axis are the SPINE (raised bands, gilt lines, label panel, hinge wear),
    faces whose normal is along the thin axis are the COVERS (edge / corner wear, tooling on the burgundy book).
  * a joined multi-book mesh still renders (colour / grain / wear), only the per-book pattern switches off (is_book fade).
"""
import bpy, math, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import rb_materials as RM
import rbm_soft_lib as L
from rbm_soft_lib import srgb

_line = L.line

BOOK_SPECS = {
    "leather_book_brown": dict(kind="leather", pal=[(0.0, srgb(58, 26, 19)), (0.5, srgb(74, 40, 26)), (1.0, srgb(100, 60, 38))],
                               rough=(0.40, 0.62), kb=(4, 3), p_label=0.75, p_gild=0.85, bw=0.0090, bump_band=0.0012,
                               labels=[srgb(38, 16, 13), srgb(24, 20, 19), srgb(98, 66, 40)]),
    "leather_book_dark": dict(kind="leather", pal=[(0.0, srgb(34, 26, 23)), (0.45, srgb(46, 33, 27)), (0.75, srgb(37, 43, 52)), (1.0, srgb(32, 44, 40))],
                              rough=(0.42, 0.64), kb=(4, 3), p_label=0.6, p_gild=0.6, bw=0.0085, bump_band=0.0011,
                              labels=[srgb(58, 22, 18), srgb(16, 15, 15), srgb(92, 64, 42)]),
    "cloth_book_green": dict(kind="cloth", pal=[(0.0, srgb(22, 46, 33)), (0.5, srgb(28, 55, 40)), (1.0, srgb(38, 66, 48))],
                             rough=(0.78, 0.92), kb=(2, 2), p_label=0.8, p_gild=0.9, bw=0.0, bump_band=0.0,
                             labels=[srgb(62, 22, 20), srgb(20, 19, 18), srgb(118, 88, 54)]),
    "cloth_book_blue": dict(kind="cloth", pal=[(0.0, srgb(28, 38, 58)), (0.5, srgb(36, 48, 70)), (1.0, srgb(48, 60, 82))],
                            rough=(0.78, 0.92), kb=(2, 2), p_label=0.8, p_gild=0.9, bw=0.0, bump_band=0.0,
                            labels=[srgb(64, 24, 22), srgb(20, 19, 18), srgb(122, 92, 56)]),
    "cloth_book_red": dict(kind="cloth", pal=[(0.0, srgb(58, 22, 22)), (0.5, srgb(72, 28, 27)), (1.0, srgb(92, 40, 36))],
                           rough=(0.78, 0.92), kb=(2, 2), p_label=0.8, p_gild=0.9, bw=0.0, bump_band=0.0,
                           labels=[srgb(24, 22, 20), srgb(40, 38, 34), srgb(124, 96, 60)]),
    "leather_burgundy_tooled": dict(kind="hero", pal=[(0.0, srgb(70, 26, 33)), (0.5, srgb(82, 32, 40)), (1.0, srgb(92, 40, 44))],
                                    rough=(0.40, 0.58), kb=(5, 0), p_label=1.0, p_gild=1.0, bw=0.0110, bump_band=0.0016,
                                    labels=[srgb(30, 12, 14)]),
}


def make_book(m, name):
    S = BOOK_SPECS[name]
    kind = S["kind"]
    g = L.G(m)
    c = L.coords(g)
    P = L.offset_P(g, c, 10.0)
    f = L.book_frame(g, c)
    Lm, Mm, Tm = f["L"], f["M"], f["T"]
    r = L.book_id(g, c)
    rs = [L.rand_from(g, r, k) for k in range(1, 9)]
    inv = lambda x: g.math("DIVIDE", 1.0, x)
    fl, fm, ft = g.mul(f["lm"], inv(Lm)), g.mul(f["mm"], inv(Mm)), g.mul(f["tm"], inv(Tm))

    is_book = g.smooth(Lm, 0.62, 0.46)                        # joined shelf meshes get no per-book pattern
    spine = g.mul(g.smooth(f["nm"], 0.28, 0.72), is_book)
    cover = g.mul(g.smooth(f["nt"], 0.45, 0.85), is_book)

    # ---- raised bands + compartments along the long axis
    if S["kb"][1]:
        k = g.add(float(S["kb"][0]), g.math("FLOOR", g.mul(rs[1], float(S["kb"][1]) + 0.999)))
    else:
        k = g.value(float(S["kb"][0]))
    kp1 = g.add(k, 1.0)
    jitter = 0.22 if kind != "hero" else 0.0
    xb = g.add(g.mul(fl, kp1), g.mul(g.sub(rs[2], 0.5), jitter))
    xr = g.math("ROUND", xb)
    spacing = g.mul(Lm, inv(kp1))
    dband = g.mul(g.absv(g.sub(xb, xr)), spacing)
    in_rng = g.mul(g.math("GREATER_THAN", xr, 0.5), g.math("LESS_THAN", xr, g.sub(kp1, 0.5)))
    bw = S["bw"]
    if kind == "cloth":
        band = g.value(0.0)                                   # flat spine: stamped double lines instead of raised bands
        gold_lines = g.mul(g.mx(_line(g, dband, 0.0035, 0.0010, 0.0004), _line(g, dband, 0.0075, 0.0010, 0.0004)), in_rng)
    else:
        band = g.mul(g.smooth(dband, bw * 0.5 + 0.0016, bw * 0.5), in_rng)
        gold_lines = g.mul(_line(g, dband, bw * 0.5 + 0.0024, 0.0009, 0.0004), in_rng)
    ci = g.math("FLOOR", xb)
    uc = g.fract(xb)
    ee = g.mn(f["lm"], g.sub(Lm, f["lm"]))                    # distance to head / tail
    head_lines = g.mx(_line(g, ee, 0.0125, 0.0010, 0.0004), _line(g, ee, 0.0185, 0.0010, 0.0004))
    gild = g.math("LESS_THAN", rs[3], S["p_gild"])
    gold_spine = g.mul(g.mul(g.mx(gold_lines, head_lines), gild), spine)

    # ---- label panel in one compartment, with rows of gold text
    lc = g.add(1.0, g.math("FLOOR", g.mul(rs[4], 2.0)))
    in_lab = g.math("COMPARE", ci, lc, 0.01)
    mb = g.mul(g.add(bw * 0.5 if bw else 0.002, 0.0035), inv(spacing))
    zone_u = g.mul(g.smooth(uc, mb, g.add(mb, 0.03)), g.smooth(uc, g.sub(1.0, mb), g.sub(g.sub(1.0, mb), 0.03)))
    ftc = g.absv(g.sub(ft, 0.5))
    zone_t = g.smooth(ftc, 0.42, 0.37)
    has_lab = g.math("LESS_THAN", rs[5], S["p_label"])
    label = g.mul(g.mul(g.mul(in_lab, zone_u), g.mul(zone_t, has_lab)), spine)
    rows = _line(g, g.fract(g.mul(uc, 6.0)), 0.5, 0.18, 0.08)
    row_zone = g.mul(g.smooth(uc, g.add(mb, 0.18), g.add(mb, 0.24)), g.smooth(uc, g.sub(g.sub(1.0, mb), 0.18), g.sub(g.sub(1.0, mb), 0.24)))
    row_len = g.smooth(ftc, g.add(0.20, g.mul(rs[6], 0.10)), g.add(0.12, g.mul(rs[6], 0.10)))
    text = g.mul(g.mul(g.mul(rows, row_zone), g.mul(row_len, g.smooth(g.noise(P, 220.0, 1.0, 0.5), 0.30, 0.5))), label)
    if kind == "leather":
        text = g.mul(text, gild)

    # ---- palette / base colour
    base_col = g.ramp(rs[0], S["pal"])
    labs = S["labels"]
    lab_col = g.ramp(rs[7], [(0.0, labs[0]), (0.5, labs[min(1, len(labs) - 1)]), (1.0, labs[-1])], "CONSTANT")
    rub = g.smooth(g.noise(P, 38.0, 4.0, 0.6, dist=0.2), 0.52, 0.80)
    fade = g.mul(g.smooth(g.noise(P, 7.0, 4.0, 0.55), 0.45, 0.70), g.add(0.3, g.mul(spine, 0.7)))

    # ---- wear: cover edges / corners, spine hinges, head + tail caps
    wear_c = g.smooth(g.mn(f["em"], f["el"]), 0.015, 0.0)
    corner = g.smooth(g.mx(f["em"], f["el"]), 0.034, 0.0)
    wear_s = g.mx(g.smooth(f["et"], 0.013, 0.0), g.smooth(ee, 0.012, 0.0))
    wmask = g.smooth(g.noise(P, 60.0, 4.0, 0.6), 0.28, 0.58)
    wear = g.add(g.mul(g.mul(wear_c, cover), g.add(0.45, g.mul(wmask, 0.55))), g.mul(g.mul(wear_s, spine), g.add(0.5, g.mul(wmask, 0.5))))
    wear = g.add(wear, g.mul(g.mul(corner, cover), g.mul(g.add(0.4, g.mul(wmask, 0.6)), 0.8)))
    wear = g.clamp01(wear)
    wear = g.mixf(is_book, g.mul(g.smooth(L.convex_edge(g, 0.006, 3), 0.3, 0.8), 0.7), wear)     # joined meshes: AO based

    tx = L.images(g, P, {"grain": ("leather_grain.png", 2.5, 0.3), "calf": ("leather_calf.png", 1.0 / 0.3, 0.0), "cloth": ("book_cloth.png", 1.0 / 0.3, 0.0)})
    grain_h, grain_lo, grain_r = tx["grain"]
    calf_h, calf_r, calf_ao = tx["calf"]
    cl_h, cl_r, cl_c = tx["cloth"]

    # ---- gilt tooling on the covers of the hero book
    tool_gold = g.value(0.0)
    tool_deb = g.value(0.0)
    if kind == "hero":
        uvw = g.comb(fm, fl, 0.0)
        tn = g.img("tooling.png", uvw, "Non-Color", "FLAT", ext="EXTEND")
        if tn is not None:
            tr, tg_, tb = g.sepc(tn.outputs[0])
            tool_gold = g.mul(g.mx(tr, g.mul(tg_, 0.75)), cover)
            tool_deb = g.mul(tb, cover)
    rubbed_gold = g.smooth(g.noise(P, 14.0, 4.0, 0.6), 0.55, 0.78)
    gold_mask = g.clamp01(g.add(g.add(gold_spine, g.mul(text, 0.9)), g.mul(tool_gold, g.sub(1.0, g.mul(rubbed_gold, 0.7)))))
    gold_mask = g.mul(gold_mask, g.sub(1.0, g.mul(wear, 0.85)))

    # ---- colour assembly
    if kind == "cloth":
        weave = g.clamp01(g.add(0.5, g.mul(g.sub(cl_c, 0.5), 0.9)))
        col = g.mixc(g.mul(weave, 0.40), base_col, g.mixc(0.55, base_col, (0.0, 0.0, 0.0, 1.0)))
        col = g.mixc(g.mul(fade, 0.35), col, g.mixc(0.45, base_col, srgb(78, 76, 66)))
        col = g.mixc(g.mul(g.mul(rub, 0.35), g.add(0.2, spine)), col, srgb(92, 84, 70))
        col = g.mixc(g.mul(wear, 0.85), col, srgb(70, 62, 52))
    else:
        col = g.mixc(g.mul(g.mul(rub, 0.55), g.add(0.3, spine)), base_col, g.mixc(0.5, base_col, srgb(138, 98, 70)))
        col = g.mixc(g.mul(fade, 0.30), col, g.mixc(0.4, base_col, srgb(110, 84, 64)))
        col = g.mixc(g.mul(g.smooth(calf_h, 0.30, 0.0), 0.35), col, g.mixc(0.5, base_col, (0.0, 0.0, 0.0, 1.0)))
        col = g.mixc(g.mul(wear, 0.90), col, g.mixc(0.5, base_col, srgb(132, 98, 72)))
    col = g.mixc(label, col, lab_col)
    col = g.mixc(gold_mask, col, srgb(176, 130, 52))
    dust = g.mul(L.dust_field(g, c, P, 0.6, 16.0, 0.55, 0.97), 0.35)
    col = g.mixc(dust, col, srgb(80, 78, 74))

    # ---- roughness
    lo, hi = S["rough"]
    rough = g.mixf(g.smooth(g.noise(P, 9.0, 3.0, 0.5), 0.40, 0.62), lo, hi)
    rough = g.add(rough, g.mul(g.sub(cl_r if kind == "cloth" else calf_r, 0.5), 0.14))
    rough = g.mixf(wear, rough, 0.9 if kind == "cloth" else 0.78)
    rough = g.mixf(label, rough, 0.5)
    rough = g.mixf(gold_mask, rough, 0.34)
    rough = g.mixf(dust, rough, 0.88)
    rough = g.clamp01(rough)

    # ---- bump (metres), a single Bump evaluation
    terms = [(cl_h, 0.00035, 0.5), (grain_h, 0.0001, 0.5)] if kind == "cloth" else [(calf_h, 0.0003, 0.5), (grain_h, 0.00022, 0.5)]
    terms += [(g.mul(band, spine), S["bump_band"], 0.0), (label, 0.00025, 0.0), (gold_mask, -0.00012, 0.0),
              (g.mul(g.inv(g.smooth(f["et"], 0.004, 0.0015)), spine), -0.0006, 0.0)]
    if kind == "hero":
        terms += [(tool_deb, -0.00045, 0.0)]
    nrm = g.bump(L.height_sum(g, terms), 1.0, 1.0)

    coat = g.mul(0.0 if kind == "cloth" else 0.18, g.mul(g.inv(wear), g.inv(dust)))
    bsdf = g.principled(Base_Color=col, Roughness=rough, Metallic=g.mul(gold_mask, 0.92), Specular_IOR_Level=0.5,
                        Coat_Weight=coat, Coat_Roughness=0.3, Sheen_Weight=0.12 if kind == "cloth" else 0.03,
                        Sheen_Roughness=0.5, Sheen_Tint=srgb(120, 120, 120), Normal=nrm)
    g.finish(bsdf)


for _n in BOOK_SPECS:
    RM.register(_n)(lambda m, _n=_n: make_book(m, _n))
