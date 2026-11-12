"""mod_table.py - the OVAL poker table of the XIII Room (structure only; the tabletop module dresses it).

Frame: every object's origin is the floor centre under the table (S.TABLE cx, cy, 0); the objects are parented to the
empty "table/root" which sits there (identity parent inverse), +X = long axis.
CONTRACT FOR OTHER MODULES (also in notes/table.md):
    felt surface:  z <= S.TABLE['h']  (the highest pillows touch it, dips are up to ~3 mm lower)  -> put things at z = h
    rim top:       h + 0.0235 at the crest;  rim inner edge ellipse = outer (a, b) offset inwards by 0.088 m
    legs end at z = 0 (floor).
"""
import math
import bpy
import rb_spec as S
import rb_common as rb
import rb_materials as RM
import mod_table_prof as PR
import mod_table_parts as P

T = S.TABLE
_cx, _cy, _h = T["cx"], T["cy"], T["h"]


def _cam(dx, dy, z, tx, ty, tz, lens):
    return dict(loc=(_cx + dx, _cy + dy, z), look_at=(_cx + tx, _cy + ty, tz), lens=lens)


PREVIEW = {
    "t_over":  _cam(2.9, -3.0, 2.15, 0.0, 0.0, 0.55, 30.0),
    "t_front": _cam(0.2, -2.7, 0.95, 0.0, 0.0, 0.50, 32.0),
    "t_low":   _cam(1.9, -1.3, 0.32, 0.0, 0.0, 0.42, 22.0),
    "t_rim":   _cam(0.15, -1.35, 1.12, -0.25, -0.80, 0.77, 55.0),
    "t_leg":   _cam(0.55, -1.15, 0.55, 0.0, -0.40, 0.42, 40.0),
    "t_ped":   _cam(1.1, -0.9, 0.52, 0.0, 0.0, 0.28, 34.0),
    "t_felt":  _cam(0.0, 0.0, 2.9, 0.0, 0.0, 0.78, 36.0),
}


# ad-hoc cameras for the evidence loop:  TABLE_PREVIEW_JSON='{"name": {"loc": [x,y,z], "look_at": [x,y,z], "lens": 20}}'
try:
    import os, json
    _x = os.environ.get("TABLE_PREVIEW_JSON")
    if _x:
        for _k, _v in json.loads(_x).items():
            PREVIEW[_k] = dict(loc=tuple(_v["loc"]), look_at=tuple(_v["look_at"]), lens=float(_v.get("lens", 35.0)))
except Exception:
    pass


def build():
    col = rb.collection("V4 | table")
    rnd = rb.rng(1313)
    root = rb.empty("table/root", col, loc=(_cx, _cy, 0.0), size=0.12)

    m_wood = RM.get("wood_walnut_varnished")
    m_wood_h = RM.get("wood_walnut_varnished_h")
    m_felt = RM.get("felt_baize_green")
    m_bp = RM.get("brass_polished")
    m_ba = RM.get("brass_aged")

    objs = {}
    nv = 5
    path = P.EPath(P.A, P.B, 0.0)
    frames = P.block_frames(path)

    # ---- rim: 42 segments, each its own object (own tint via the wood shader, grain along the segment), + studs
    segs, joints = P.build_rim_segments(rnd, 42)
    for sg in segs:
        P.localize(sg["mb"], sg["centre"], sg["ang"])
        ob = sg["mb"].build(sg["name"], col, [m_wood_h, m_bp, m_ba], origin=(sg["centre"][0], sg["centre"][1], 0.0),
                            parent=root, smooth_angle=38.0)
        ob.rotation_euler = (0.0, 0.0, sg["ang"])
        ob["rb_role"] = "table_rim"
    mb_st = P.build_studs(rnd, joints, 0)
    objs["studs"] = mb_st.build("table/studs", col, [m_bp], parent=root, smooth_angle=60.0)

    # ---- apron ring with cove moulding + stiles, corner blocks
    mb_ap = P.build_apron(path, 0, 1)
    mb_ap.merge(P.build_stiles(path, frames, 0))
    objs["apron"] = mb_ap.build("table/apron", col, [m_wood_h, m_ba], parent=root, smooth_angle=38.0)
    objs["blocks"] = P.build_blocks(path, frames, 0).build("table/blocks", col, [m_wood], parent=root, smooth_angle=38.0)

    # ---- legs
    objs["legs"] = P.build_legs(rnd, frames, 0, 1).build("table/legs", col, [m_wood, m_ba], parent=root, smooth_angle=48.0)

    # ---- pedestal, plinth, feet
    objs["pedestal"] = P.build_pedestal(0, 1).build("table/pedestal", col, [m_wood, m_ba], parent=root, smooth_angle=48.0)
    objs["base"] = P.build_plinth_and_feet(rnd, 0, 1).build("table/base", col, [m_wood, m_ba], parent=root, smooth_angle=40.0)

    # ---- underside: board + beams
    mb_u = P.build_board(0)
    mb_u.merge(P.build_beams(frames, 0))
    objs["underside"] = mb_u.build("table/underside", col, [m_wood_h], parent=root, smooth_angle=40.0)

    # ---- felt + brass inlay line
    P.init_felt_detail(rnd)
    objs["felt"] = P.build_felt(0).build("table/felt", col, [m_felt], parent=root, smooth_angle=80.0)
    sol = objs["felt"].modifiers.new("Solidify", "SOLIDIFY")
    sol.thickness = 0.0028
    sol.offset = -1.0
    objs["inlay"] = P.build_inlay(rnd, 0).build("table/inlay", col, [m_bp], parent=root, smooth_angle=60.0)

    for k, ob in objs.items():
        ob["rb_role"] = "table_" + k
    return rb.stats(col)
