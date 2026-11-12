"""proxy_layout.py - colour-coded PROXY of the whole room built only from rb_spec (door, window, furniture, fireplace ...).
Used to calibrate cameras and layout anchors against the reference photos BEFORE detailed modules exist,
and later to see where a module's real geometry deviates from the planned anchors.

  blender --background --factory-startup --python proxy_layout.py -- --cam main --out proxy_main.png [--res 1586x992]
          [--set "loc=0.7,-1.8,1.5;look=0.2,3.1,0.45;lens=24;shift=0,0"] [--no-furniture]
Workbench render, flat colours with outlines (fast: ~0.5 s).
"""
import bpy, sys, os, math, argparse
from mathutils import Vector as V
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, HERE)
import rb_spec as S
import rb_common as rb
import rb_shell_base as SB

COL = dict(wallD=(0.75, 0.45, 0.45), wallF=(0.45, 0.45, 0.75), wallW=(0.45, 0.70, 0.75), wallR=(0.55, 0.75, 0.45), floor=(0.55, 0.55, 0.55), ceil=(0.85, 0.85, 0.65),
           door=(0.35, 0.2, 0.1), window=(0.7, 0.9, 1.0), wood=(0.45, 0.28, 0.12), table=(0.1, 0.5, 0.2), chair=(0.15, 0.4, 0.3), robot=(0.8, 0.8, 0.85),
           rug=(0.5, 0.15, 0.25), marble=(0.8, 0.8, 0.85), frame=(0.9, 0.75, 0.2), dark=(0.1, 0.1, 0.1), lamp=(0.2, 0.55, 0.3))


def parse():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--cam", default="main")
    ap.add_argument("--out", required=True)
    ap.add_argument("--res", default="")
    ap.add_argument("--set", default="")
    ap.add_argument("--no-furniture", action="store_true")
    return ap.parse_args(argv)


def colour(ob, c):
    ob.color = (*c, 1.0)
    return ob


def build_proxies(col):
    B = lambda name, c, size, cc: colour(rb.box("px/" + name, c, size, col, None), cc)
    Y_D, X_R, X_W, Y_F = S.Y_D, S.X_R, S.X_W, S.Y_F
    # door + architrave
    d = S.DOOR
    B("door_frame", (d["cx"], Y_D - 0.04, d["frame_top"] / 2), (d["width"] + 2 * d["architrave_w"], 0.08, d["frame_top"]), COL["door"])
    B("door_leaf", (d["cx"], Y_D - 0.09, d["leaf_h"] / 2), (d["leaf_w"], 0.05, d["leaf_h"]), (0.2, 0.3, 0.3))
    B("plaque", (d["cx"], Y_D - 0.12, 1.55), (0.16, 0.02, 0.055), COL["frame"])
    # window (on W wall)
    w = S.WINDOW
    B("window", (X_W + 0.04, w["cy"], (w["z0"] + w["z1"]) / 2), (0.08, w["width"], w["z1"] - w["z0"]), COL["window"])
    B("sill", (X_W + w["sill_proj"] / 2, w["cy"], w["z0"]), (w["sill_proj"], w["width"] + 0.2, 0.05), COL["wood"])
    # D wall furniture + wall items
    sb = S.SIDEBOARD
    B("sideboard", (sb["cx"], sb["cy"], sb["h"] / 2), (sb["w"], sb["d"], sb["h"]), COL["wood"])
    c = S.CLOCK
    B("clock", (c["cx"], Y_D - c["depth"] / 2, (c["bottom"] + c["top"]) / 2), (c["w"], c["depth"], c["top"] - c["bottom"]), COL["wood"])
    for k in ("PORTRAIT_SIL_1", "PORTRAIT_SIL_2"):
        p = getattr(S, k)
        B(k.lower(), (p["cx"], Y_D - 0.02, p["cz"]), (p["w"], 0.03, p["h"]), COL["dark"])
    g = S.GLOBE
    colour(rb.uv_sphere("px/globe", (g["cx"], g["cy"], g["base_z"] + 0.2 + g["d"] / 2), g["d"] / 2, col), (0.7, 0.6, 0.3))
    ca = S.CANDELABRA_D
    colour(rb.cylinder("px/candelabra_d", (ca["cx"], ca["cy"], ca["base_z"]), (ca["cx"], ca["cy"], ca["base_z"] + ca["h"]), 0.06, col), COL["frame"])
    # R wall
    cs = S.COAT_STAND
    colour(rb.cylinder("px/coat_pole", (cs["cx"], cs["cy"], 0), (cs["cx"], cs["cy"], cs["h"]), 0.03, col), COL["wood"])
    B("coat", (cs["cx"] - 0.02, cs["cy"], 1.2), (0.40, 0.25, 1.1), COL["dark"])
    B("fedora", (cs["cx"], cs["cy"], 1.88), (0.30, 0.30, 0.14), COL["dark"])
    cn = S.CANE
    colour(rb.cylinder("px/cane", (cn["cx"], cn["cy"], 0), (cn["cx"] - 0.05, cn["cy"] - 0.05, 0.95), 0.012, col), COL["wood"])
    p = S.PICTURE_R
    B("picture_r", (X_R - 0.02, p["cy"], p["cz"]), (0.03, p["w"], p["h"]), COL["dark"])
    cb = S.CABINET_DOME
    B("cabinet_r", (cb["cx"], cb["cy"], cb["h"] / 2), (cb["d"], cb["w"], cb["h"]), COL["wood"])
    colour(rb.cylinder("px/dome", (cb["cx"], cb["cy"], cb["h"]), (cb["cx"], cb["cy"], cb["h"] + 0.38), 0.13, col), (0.6, 0.8, 0.9))
    wc = S.WOOD_CHAIR
    B("wood_chair", (wc["cx"], wc["cy"], 0.45), (0.42, 0.42, 0.9), COL["wood"])
    st = S.STOOL
    B("stool", (st["cx"], st["cy"], 0.25), (0.35, 0.5, 0.5), COL["wood"])
    pw = S.PORTRAIT_WOMAN
    B("portrait_woman", (X_R - 0.02, pw["cy"], pw["cz"]), (0.03, pw["w"], pw["h"]), COL["frame"])
    # F wall
    f = S.FIREPLACE
    B("fireplace", (f["cx"], Y_F + f["proj"] / 2, 0.75), (f["w"], f["proj"], 1.5), COL["marble"])
    B("hearth", (f["cx"], Y_F + f["hearth_proj"] / 2, 0.04), (f["w"] + 0.3, f["hearth_proj"], 0.08), COL["marble"])
    B("firebox", (f["cx"], Y_F + f["proj"] + 0.01, f["opening_h"] / 2 + 0.05), (f["opening_w"], 0.02, f["opening_h"]), COL["dark"])
    for nm in ("BOOKCASE_L", "BOOKCASE_R"):
        b = getattr(S, nm)
        B(nm.lower(), ((b["x0"] + b["x1"]) / 2, Y_F + b["depth"] / 2, b["h"] / 2), (b["x1"] - b["x0"], b["depth"], b["h"]), (0.25, 0.17, 0.1))
    pc = S.PAINTING_CASTLE
    B("castle", (pc["cx"], Y_F + 0.04, pc["cz"]), (pc["w"], 0.05, pc["h"]), COL["frame"])
    for i, ps in enumerate(S.PAINTING_SMALL):
        B("small_paint_%d" % i, (ps["cx"], Y_F + 0.03, ps["cz"]), (ps["w"], 0.04, ps["h"]), COL["frame"])
    mb = S.MANTEL_BUST
    colour(rb.uv_sphere("px/bust", (mb["cx"], Y_F + 0.2, mb["base_z"] + 0.35), 0.12, col), (1, 1, 1))
    for i, cf in enumerate(S.CANDELABRA_F):
        colour(rb.cylinder("px/candelabra_f%d" % i, (cf["cx"], Y_F + 0.16, cf["base_z"]), (cf["cx"], Y_F + 0.16, cf["base_z"] + cf["h"]), 0.06, col), COL["frame"])
    # W wall tall cabinet
    tc = S.TALL_CABINET_W
    B("tall_cabinet", (X_W + tc["d"] / 2, tc["cy"], tc["h"] / 2), (tc["d"], tc["w"], tc["h"]), (0.2, 0.15, 0.1))
    # table, chairs, lamp, rug, robot
    t = S.TABLE
    colour(rb.cylinder("px/table_top", (t["cx"], t["cy"], t["h"] - 0.07), (t["cx"], t["cy"], t["h"]), 1.0, col, segs=48), COL["table"])
    ob = bpy.data.objects["px/table_top"]
    ob.scale = (t["a"], t["b"], 1.0)
    colour(rb.cylinder("px/table_ped", (t["cx"], t["cy"], 0), (t["cx"], t["cy"], t["h"] - 0.07), 0.18, col), COL["wood"])
    for i, (x, y, yaw) in enumerate(S.chair_slots()):
        seat = B("chair_seat_%d" % i, (x, y, 0.45), (0.5, 0.5, 0.06), COL["chair"])
        seat.rotation_euler = (0, 0, yaw)
        back = B("chair_back_%d" % i, (x, y, 0.8), (0.5, 0.06, 0.65), COL["chair"])
        back.location = (x + math.sin(yaw) * 0.25, y - math.cos(yaw) * 0.25, 0.85)
        back.rotation_euler = (0, 0, yaw)
        for lx, ly in ((-0.22, -0.22), (0.22, -0.22), (-0.22, 0.22), (0.22, 0.22)):
            cx_, cy_ = x + lx * math.cos(yaw) - ly * math.sin(yaw), y + lx * math.sin(yaw) + ly * math.cos(yaw)
            colour(rb.cylinder("px/chair_leg", (cx_, cy_, 0), (cx_, cy_, 0.45), 0.025, col), COL["wood"])
    l = S.LAMP
    colour(rb.cylinder("px/lamp_dome", (l["cx"], l["cy"], l["rim_z"]), (l["cx"], l["cy"], l["apex_z"]), l["dia"] / 2, col, r1=0.06), COL["lamp"])
    colour(rb.cylinder("px/lamp_chain", (l["cx"], l["cy"], l["apex_z"]), (l["cx"], l["cy"], S.H), 0.01, col), COL["dark"])
    r = S.RUG
    B("rug", (r["cx"], r["cy"], 0.01), (r["w"], r["d"], 0.02), COL["rug"])
    rb_ = S.ROBOT
    hx, hy = rb_["head"]
    px, py = rb_["pelvis"]
    colour(rb.uv_sphere("px/robot_head", (hx, hy, 0.15), 0.15, col), COL["robot"])
    colour(rb.cylinder("px/robot_body", (hx + 0.25, hy + 0.05, 0.18), (px, py, 0.18), 0.22, col), COL["robot"])
    colour(rb.cylinder("px/robot_legs", (px, py, 0.14), (px + 0.9, py + 0.1, 0.14), 0.12, col), COL["robot"])
    colour(rb.cylinder("px/robot_arm_up", (hx + 0.55, hy + 0.3, 0.15), (hx + 0.55, hy + 0.3, 0.65), 0.05, col), COL["robot"])


def main():
    a = parse()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    col, objs = SB.build_base_shell()
    for nm, key in (("Wall_D", "wallD"), ("Wall_F", "wallF"), ("Wall_W", "wallW"), ("Wall_R", "wallR"), ("Floor", "floor"), ("Ceiling", "ceil"),
                    ("Reveal_Door", "door"), ("Reveal_Window", "window"), ("DoorBack", "dark"), ("Outer", "dark")):
        colour(objs[nm], COL[key])
    if not a.no_furniture:
        build_proxies(rb.collection("V4 | proxies"))
    cam = dict(S.CAMERAS.get(a.cam, S.CAMERAS["main"]))
    if a.set:
        for part in a.set.split(";"):
            k, v = part.split("=")
            cam[{"look": "look_at"}.get(k, k)] = tuple(float(x) for x in v.split(",")) if k != "lens" else float(v)
    cd = bpy.data.cameras.new("cam")
    cd.lens = cam["lens"] if not isinstance(cam["lens"], tuple) else cam["lens"][0]
    cd.sensor_width = 36
    cd.clip_start = 0.02
    if "shift" in cam:
        cd.shift_x, cd.shift_y = cam["shift"][0], cam["shift"][1]
    co = bpy.data.objects.new("cam", cd)
    sc.collection.objects.link(co)
    co.location = cam["loc"]
    rb.look_at(co, cam["look_at"])
    sc.camera = co
    sc.render.engine = "BLENDER_WORKBENCH"
    sh = sc.display.shading
    sh.light = "STUDIO"
    sh.color_type = "OBJECT"
    sh.show_object_outline = True
    sh.object_outline_color = (0, 0, 0)
    sh.show_cavity = False
    res = a.res or "%dx%d" % S.REFS.get(a.cam, S.REFS["main"])["size"]
    sc.render.resolution_x, sc.render.resolution_y = [int(x) for x in res.split("x")]
    sc.render.resolution_percentage = 100
    sc.render.filepath = a.out
    sc.view_settings.view_transform = "Standard"
    bpy.ops.render.render(write_still=True)


main()
