"""mod_fireplace.py - F-wall fireplace group (in development)."""
import bpy
import rb_common as rb
import rb_spec as S
import rb_materials as RM
import mod_fireplace_surround as SU
import mod_fireplace_carve as CV
import mod_fireplace_hearth as HE
import mod_fireplace_dress as DR
import mod_fireplace_art as AR
import mod_fireplace_stone as ST

PREVIEW = {"fp_photo": dict(loc=(0.55, 2.35, 1.55), look_at=(-0.64, -3.10, 0.65), lens=22.5),
           "fp_front": dict(loc=(0.25, 1.4, 1.15), look_at=(0.25, -3.10, 1.05), lens=30.0),
           "fp_close": dict(loc=(0.25, 0.6, 1.0), look_at=(0.25, -3.10, 0.95), lens=40.0),
           "fp_hearth": dict(loc=(0.55, -1.2, 0.55), look_at=(0.25, -3.10, 0.35), lens=40.0),
           "fp_mantel": dict(loc=(0.25, -0.6, 1.55), look_at=(0.25, -3.10, 1.45), lens=40.0)}


def build():
    col = rb.collection("V4 | fireplace")
    marble = RM.get("marble_gray")
    soot = RM.get("soot_black")
    ash = RM.get("ash_gray")
    brass = RM.get("brass_aged")
    SU.build_shelf(col, marble)
    SU.build_cornice(col, marble)
    SU.build_face(col, marble)
    SU.build_pilasters(col, marble)
    SU.build_hearth(col, marble)
    SU.build_firebox(col, soot, ash)
    ST.build_firebox_stone(col, ST.tinted_copy(soot, "fireplace_firebox_stone"))
    CV.build_capitals(col, marble)
    CV.build_corbels(col, marble)
    CV.build_frieze(col, marble)
    CV.build_shell(col, marble)
    # hearth set
    ash_light = DR.flat_mat("ash_light", (0.30, 0.30, 0.29), 1.0)
    HE.build_andirons(col, brass)
    HE.build_basket(col, brass)
    HE.build_fuel(col, soot, ash, ash_light)
    # mantel dressing (local x: +x = towards the R-wall side)
    wax, wick = RM.get("candle_wax"), RM.get("ink_black")
    DR.build_candelabra(col, "candelabra_a", 0.65, [0.117, 0.148, 0.065, 0.167, 0.096], 3, brass, wax, wick)
    DR.build_candelabra(col, "candelabra_b", -0.65, [0.090, 0.150, 0.120, 0.175, 0.060], 4, brass, wax, wick)
    sand = DR.flat_mat("sand", (0.62, 0.58, 0.48), 0.9)
    DR.build_hourglass(col, -0.42, brass, RM.get("glass_clear"), sand)
    DR.build_brass_box(col, -0.18, brass, RM.get("iron_cast_black"))
    DR.build_books(col, 0.33, [RM.get("leather_book_dark"), RM.get("cloth_book_green"), RM.get("leather_book_brown"), RM.get("cloth_book_red")],
                  RM.get("paper_aged"), RM.get("gold_leaf"))
    DR.build_bust(col, 0.0, RM.get("marble_white"), DR.flat_mat("plinth_stone", (0.30, 0.27, 0.22), 0.65))
    AR.build_pictures(col, RM.get("gilt_trim"))
    return rb.stats(col)
