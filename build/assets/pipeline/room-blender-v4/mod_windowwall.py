"""mod_windowwall.py - the W-wall window and everything around it (see notes/windowwall.md).

  window    box frame, two sashes with glazing bars, uneven dusty glass (some cracked / missing), reveal linings, architrave,
            stone stool (deep sill, projects S.WINDOW['sill_proj']) and the panelled apron below it, brass fittings
  outside   bare winter branches (dark twiggy silhouettes in the view through the glass)
  sill      female marble bust (Smithsonian CC0 scan, dark patina), leather books, brass armillary sphere
  cabinet   tall glass-fronted display cabinet on the W wall (S.TALL_CABINET_W)
"""
import bpy, math, sys, os
from mathutils import Vector as V
import rb_spec as S
import rb_common as rb
import rb_materials as RM

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

NAME = "windowwall"

PREVIEW = {
    "ww_front": dict(loc=(-0.15, 1.90, 1.85), look_at=(-2.8, 1.90, 1.60), lens=24.0),
    "ww_obl": dict(loc=(-0.9, 0.0, 1.7), look_at=(-2.8, 1.9, 1.9), lens=28.0),
    "ww_oblique": dict(loc=(0.2, -0.6, 1.55), look_at=(-2.8, 1.9, 1.45), lens=22.0),
    "ww_sill": dict(loc=(-1.2, 1.1, 1.45), look_at=(-2.78, 1.95, 1.15), lens=45.0),
    "ww_cabinet": dict(loc=(0.4, -0.35, 1.10), look_at=(-2.6, -0.35, 1.05), lens=22.0),
    "ww_cab_up": dict(loc=(-1.2, -0.35, 1.55), look_at=(-2.6, -0.35, 1.45), lens=40.0),
    "ww_outside": dict(loc=(-9.0, 1.9, 2.2), look_at=(-3.0, 1.9, 2.0), lens=28.0),
}


def materials():
    return dict(
        paint_window=RM.get("paint_window"),
        paint_wainscot=RM.get("paint_wainscot"),
        gilt=RM.get("gilt_trim"),
        stone=RM.get("stone_window_sill"),
        glass=RM.get("glass_window_dusty"),
        glass_clear=RM.get("glass_clear"),
        brass=RM.get("brass_aged"),
        brass_pol=RM.get("brass_polished"),
        brass_dark=RM.get("iron_cast_black"),
        wood_v=RM.get("wood_walnut_varnished"),
        wood_h=RM.get("wood_walnut_varnished_h"),
        wood_in=RM.get("wood_dark_painted"),
        liquid=RM.get("liquid_whisky"),
        cork=RM.get("wood_pine_plain"),
        silver=RM.get("silver_tarnished"),
        candle=RM.get("candle_wax"),
        ceramic=RM.get("ceramic_white"),
        pewter=RM.get("pewter"),
    )


def build():
    col = rb.collection("V4 | " + NAME)
    M = materials()
    import time
    t0 = time.time()
    import mod_windowwall_window as WIN
    objs = WIN.build_window(col, M)
    t1 = time.time()
    import mod_windowwall_branches as BR
    bobjs, bstats = BR.build_branches(col)
    t2 = time.time()
    import mod_windowwall_sill as SILL
    SILL.build_bust(col, M)
    SILL.build_books(col, M)
    SILL.build_armillary(col, M)
    t3 = time.time()
    import mod_windowwall_cabinet as CAB
    CAB.build_cabinet(col, M)
    t4 = time.time()
    res = rb.stats(col)
    res["t_cabinet"] = round(t4 - t3, 2)
    res["t_sill"] = round(t3 - t2, 2)
    res["branches"] = bstats
    res["t_window"] = round(t1 - t0, 2)
    res["t_branches"] = round(t2 - t1, 2)
    return res
