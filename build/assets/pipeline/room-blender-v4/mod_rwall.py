"""mod_rwall.py - R-wall features and the D/R corner of the XIII Room (v4).

Coat stand + coat + fedora, cane, tower painting, low cabinet with bell jar + orrery, plain wooden chair, stool,
gilded portrait of a woman.  Built into the collection "V4 | rwall"; every object is named "rwall/...".
"""
import bpy, math, sys, os, traceback
from mathutils import Vector as V
import rb_common as rb
import rb_spec as S

HERE = os.path.dirname(os.path.abspath(__file__))

C = S.CABINET_DOME
CS = S.COAT_STAND
PREVIEW = {
    "cabinet":  dict(loc=(C["cx"] - 1.7, C["cy"] - 0.75, 1.25), look_at=(C["cx"], C["cy"], 0.80), lens=38.0),
    "dome":     dict(loc=(C["cx"] - 1.15, C["cy"] - 0.25, 1.45), look_at=(C["cx"], C["cy"], 1.28), lens=70.0),
    "domefront": dict(loc=(C["cx"] - 1.3, C["cy"], 1.35), look_at=(C["cx"], C["cy"], 1.28), lens=70.0),
    "coat":     dict(loc=(CS["cx"] - 2.2, CS["cy"] - 1.5, 1.35), look_at=(CS["cx"], CS["cy"], 1.05), lens=45.0),
    "pic_tower": dict(loc=(S.X_R - 1.1, S.PICTURE_R["cy"] + 0.05, S.PICTURE_R["cz"]), look_at=(S.X_R, S.PICTURE_R["cy"], S.PICTURE_R["cz"]), lens=40.0),
    "pic_woman": dict(loc=(S.X_R - 1.7, S.PORTRAIT_WOMAN["cy"] + 0.1, S.PORTRAIT_WOMAN["cz"]), look_at=(S.X_R, S.PORTRAIT_WOMAN["cy"], S.PORTRAIT_WOMAN["cz"]), lens=45.0),
    "stand":    dict(loc=(CS["cx"] - 1.7, CS["cy"] - 1.0, 1.55), look_at=(CS["cx"], CS["cy"], 1.45), lens=60.0),
    "hat":      dict(loc=(CS["cx"] - 1.0, CS["cy"] - 0.7, 1.95), look_at=(CS["cx"] - 0.15, CS["cy"] + 0.1, 1.62), lens=80.0),
    "cane":     dict(loc=(S.CANE["cx"] - 1.5, S.CANE["cy"] - 1.0, 1.0), look_at=(S.CANE["cx"], S.CANE["cy"], 0.6), lens=45.0),
    "chair":    dict(loc=(S.WOOD_CHAIR["cx"] - 1.1, S.WOOD_CHAIR["cy"] - 1.2, 1.15), look_at=(S.WOOD_CHAIR["cx"], S.WOOD_CHAIR["cy"], 0.5), lens=40.0),
    "stool":    dict(loc=(S.STOOL["cx"] - 1.3, S.STOOL["cy"] - 0.9, 0.95), look_at=(S.STOOL["cx"], S.STOOL["cy"], 0.3), lens=40.0),
}


def build():
    col = rb.collection("V4 | rwall")
    import mod_rwall_cab as CAB
    root, objs, info = CAB.build_cabinet(col)
    CAB.build_orrery(col, root, info)
    import mod_rwall_furn as FUR
    FUR.build_chair(col)
    FUR.build_stool(col)
    import mod_rwall_stand as ST
    ST.build_stand(col)
    tip, d3 = ST.hook_tip(3)
    hat_c = V((S.COAT_STAND["cx"], S.COAT_STAND["cy"], ST.HOOK_Z * ST.stand_h() / 1.85 + 0.036)) + d3 * 0.235
    import mod_rwall_hat as HAT
    HAT.build_hat(col, hat_c, math.atan2(d3.y, d3.x) + math.pi / 2 + 0.2, tilt=(0, 0))
    ST.build_cane(col)
    import mod_rwall_coat as COAT
    kk = ST.stand_h() / 1.85
    p0, d0 = ST.hook_tip(0)
    origin = V((p0.x + d0.x * 0.03, p0.y + d0.y * 0.03, ST.HOOK_Z * kk - 0.075))
    COAT.build_coat(col, origin, math.radians(ST.COAT_FRONT_DEG - 90.0))
    import mod_rwall_frames as FR
    FR.build_pictures(col)
    return rb.stats(col)
