"""harness.py - build modules into a test room and render previews (headless Blender, OptiX GPU).

  "C:/Program Files/Blender Foundation/Blender 5.2/blender.exe" --background --factory-startup \
      --python G:/AIagainstHumanity/room_build/v4/harness.py -- --modules chairs,table --cam main --out previews/me/test.png

Arguments (after the lone  --):
  --modules a,b,c     module names WITHOUT the mod_ prefix (files mod_a.py ...).  Each must define build().
  --shell base|none   base = rb_shell_base (walls with door+window holes, floor, ceiling).  default base
  --light moon|studio|both|none      moon = night sun through the window (+ --fill ambient);  studio = neutral 3-point
  --fill 0.4          ambient fill strength for 'moon' mode (0 = pure moonlight)
  --cam NAME[,NAME2]  names from rb_spec.CAMERAS, from the modules' PREVIEW dicts, or  "x,y,z>tx,ty,tz@lens"
                      'all' = every camera defined by the modules' PREVIEW dicts
  --res 1280x800  --samples 64  --exposure 0.0  --out path.png  --save path.blend
  --matsheet name1,name2,...    render a material sheet (sphere + bevelled cube per material) instead of the room
  --seed N
Module contract:  mod_<name>.py  defines  build()  (uses rb_common / rb_materials / rb_spec)  and optionally
  PREVIEW = {"close_up": dict(loc=(x,y,z), look_at=(x,y,z), lens=35.0), ...}
The harness prints one line  HARNESS_RESULT {json}  with timings, poly counts and fallback/missing materials.
"""
import bpy, sys, os, math, time, json, argparse, importlib, traceback
from mathutils import Vector as V

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import rb_spec as S
import rb_common as rb
import rb_materials as RM
import rb_shell_base as SB


def parse():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--modules", default="")
    ap.add_argument("--shell", default="base", choices=["base", "none"])
    ap.add_argument("--light", default="moon", choices=["moon", "studio", "both", "none"])
    ap.add_argument("--fill", type=float, default=0.4)
    ap.add_argument("--cam", default="")
    ap.add_argument("--res", default="1280x800")
    ap.add_argument("--samples", type=int, default=64)
    ap.add_argument("--exposure", type=float, default=0.0)
    ap.add_argument("--out", default="")
    ap.add_argument("--save", default="")
    ap.add_argument("--matsheet", default="")
    ap.add_argument("--seed", type=int, default=1)
    return ap.parse_args(argv)


def setup_render(sc, res, samples, exposure):
    sc.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "OPTIX"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = (d.type == "OPTIX")
    c = sc.cycles
    c.device = "GPU"
    c.samples = samples
    c.use_adaptive_sampling = True
    c.adaptive_threshold = 0.02
    c.use_denoising = True
    c.denoiser = "OPENIMAGEDENOISE"
    c.max_bounces = 8
    c.diffuse_bounces = 3
    c.glossy_bounces = 4
    c.transmission_bounces = 6
    c.transparent_max_bounces = 8
    c.volume_bounces = 0
    c.sample_clamp_indirect = 10.0
    w, h = [int(x) for x in res.lower().split("x")]
    sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = w, h, 100
    sc.view_settings.view_transform = "AgX"
    sc.view_settings.look = "None"
    sc.view_settings.exposure = exposure
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGB"
    sc.render.image_settings.color_depth = "8"
    sc.unit_settings.system = "METRIC"
    sc.unit_settings.scale_length = 1.0


def make_world(sc, color, strength):
    w = bpy.data.worlds.new("harness_world")
    w.use_nodes = True
    bg = w.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (*color, 1.0)
    bg.inputs["Strength"].default_value = strength
    sc.world = w


def sun(name, direction, color, strength, angle_deg=0.6):
    ld = bpy.data.lights.new(name, "SUN")
    ld.energy = strength
    ld.color = color
    ld.angle = math.radians(angle_deg)
    ob = bpy.data.objects.new(name, ld)
    bpy.context.scene.collection.objects.link(ob)
    ob.rotation_euler = V(direction).to_track_quat("-Z", "Y").to_euler()
    return ob


def area(name, loc, target, size, energy, color=(1, 1, 1)):
    ld = bpy.data.lights.new(name, "AREA")
    ld.energy = energy
    ld.size = size
    ld.color = color
    ob = bpy.data.objects.new(name, ld)
    bpy.context.scene.collection.objects.link(ob)
    ob.location = loc
    rb.look_at(ob, target)
    return ob


def setup_lights(sc, mode, fill):
    if mode in ("moon", "both"):
        make_world(sc, (0.012, 0.022, 0.050), 1.0)
        sun("harness_moon", S.MOON_DIR, S.MOON_COLOR, 3.0)
        if fill > 0:
            area("harness_fill", (0, 0, S.H - 0.15), (0, 0, 0), 4.0, 90.0 * fill, (0.55, 0.65, 0.9))
    if mode in ("studio", "both"):
        if mode == "studio":
            make_world(sc, (0.35, 0.36, 0.38), 1.0)
        area("studio_key", (2.2, -2.6, 2.6), (0, 0, 1.0), 2.0, 260.0, (1.0, 0.95, 0.9))
        area("studio_fill", (-2.5, -1.5, 1.8), (0, 0, 1.0), 3.0, 90.0, (0.8, 0.9, 1.0))
        area("studio_rim", (0.5, 2.5, 2.8), (0, 0, 1.0), 1.5, 200.0, (1, 1, 1))
    if mode == "none" and sc.world is None:
        make_world(sc, (0.02, 0.02, 0.02), 1.0)


def make_camera(name, loc, look_at, lens, res_hint=None, roll=0.0, dof_focus=None, fstop=None, shift=(0, 0)):
    cd = bpy.data.cameras.new(name)
    cd.lens = lens
    cd.sensor_width = 36.0
    cd.clip_start = 0.02
    cd.clip_end = 60.0
    cd.shift_x, cd.shift_y = shift
    if dof_focus:
        cd.dof.use_dof = True
        cd.dof.focus_distance = dof_focus
        cd.dof.aperture_fstop = fstop or 4.0
    ob = bpy.data.objects.new(name, cd)
    bpy.context.scene.collection.objects.link(ob)
    ob.location = loc
    rb.look_at(ob, look_at, roll)
    return ob


def matsheet(names, sc):
    col = rb.collection("V4 | matsheet")
    n = len(names)
    cols = min(6, n)
    rows = (n + cols - 1) // cols
    sp = 0.62
    for i, nm in enumerate(names):
        r, c = divmod(i, cols)
        x = (c - (cols - 1) / 2) * sp
        z = 0.3 + (rows - 1 - r) * 0.62
        m = RM.get(nm)
        s = rb.uv_sphere("sheet/sphere_" + nm, (x, 0, z + 0.14), 0.15, col, m, segs=64, rings=32)
        b = rb.box("sheet/cube_" + nm, (x + 0.2, -0.12, z - 0.02), (0.20, 0.20, 0.20), col, m, bevel=0.012, rot=(0.2, 0.3, 0.5))
        # flat slab to judge large-scale texture
        rb.box("sheet/slab_" + nm, (x, 0.16, z + 0.05), (0.50, 0.02, 0.50), col, m)
    back = rb.box("sheet/backdrop", (0, 0.4, 1.0), (cols * sp + 1, 0.05, rows * 0.8 + 2), col, RM.get("placeholder_wall"))
    floor = rb.box("sheet/floor", (0, 0, -0.025), (cols * sp + 3, 3, 0.05), col, RM.get("placeholder_floor"))
    return col, (cols * sp, rows * 0.62)


def main():
    a = parse()
    t0 = time.time()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.name = "harness"
    setup_render(sc, a.res, a.samples, a.exposure)
    result = {"modules": {}, "errors": {}}

    if a.matsheet:
        names = [n for n in a.matsheet.split(",") if n]
        setup_lights(sc, "studio", 0)
        make_world(sc, (0.25, 0.26, 0.28), 1.0)
        col, (w, h) = matsheet(names, sc)
        cam = make_camera("sheet_cam", (0, -3.2 - w * 0.25, 0.3 + h / 2), (0, 0, 0.3 + h / 2), 40.0)
        sc.camera = cam
        out = a.out or os.path.join(HERE, "previews", "matsheet.png")
        os.makedirs(os.path.dirname(out), exist_ok=True)
        sc.render.filepath = out
        t1 = time.time()
        bpy.ops.render.render(write_still=True)
        st = RM.status()
        result.update(out=out, render_s=round(time.time() - t1, 1), real=[n for n in names if n in st["real"]],
                      fallback=[n for n in names if n not in st["real"]], broken=st["broken"])
        print("HARNESS_RESULT " + json.dumps(result))
        return

    if a.shell == "base":
        SB.build_base_shell()
    setup_lights(sc, a.light, a.fill)

    previews = {}
    for m in [x for x in a.modules.split(",") if x]:
        t1 = time.time()
        try:
            mod = importlib.import_module("mod_" + m)
            res = mod.build()
            result["modules"][m] = {"build_s": round(time.time() - t1, 1), "result": res if isinstance(res, (dict, list, str, int, float, type(None))) else str(res)}
            previews.update(getattr(mod, "PREVIEW", {}) or {})
        except Exception:
            result["errors"][m] = traceback.format_exc()
            print("[harness] module", m, "FAILED\n", result["errors"][m])

    # camera list
    cams = []
    wanted = [c for c in a.cam.split(",") if c] if a.cam else []
    if wanted == ["all"]:
        wanted = list(previews.keys())
    if not wanted:
        wanted = list(previews.keys())[:1] or ["main"]
    for nm in wanted:
        if nm in previews:
            p = previews[nm]
            cams.append((nm, make_camera("cam_" + nm, p["loc"], p["look_at"], p.get("lens", 35.0), roll=p.get("roll", 0.0),
                                         dof_focus=p.get("dof"), fstop=p.get("fstop"), shift=p.get("shift", (0, 0)))))
        elif nm in S.CAMERAS:
            p = S.CAMERAS[nm]
            cams.append((nm, make_camera("cam_" + nm, p["loc"], p["look_at"], p["lens"], shift=p.get("shift", (0, 0)))))
        elif ">" in nm:                                    # "x,y,z>tx,ty,tz@lens"
            loc, rest = nm.split(">")
            tgt, lens = rest.split("@")
            cams.append(("custom", make_camera("cam_custom", tuple(float(v) for v in loc.split(",")), tuple(float(v) for v in tgt.split(",")), float(lens))))
        else:
            result["errors"]["cam:" + nm] = "unknown camera"
    out = a.out or os.path.join(HERE, "previews", "harness.png")
    os.makedirs(os.path.dirname(os.path.abspath(out)) or ".", exist_ok=True)
    stem, ext = os.path.splitext(out)
    outs = []
    for nm, cam in cams:
        sc.camera = cam
        path = out if len(cams) == 1 else f"{stem}_{nm}{ext or '.png'}"
        sc.render.filepath = path
        t1 = time.time()
        bpy.ops.render.render(write_still=True)
        outs.append({"cam": nm, "file": path, "render_s": round(time.time() - t1, 1)})
    result["renders"] = outs
    st = RM.status()
    used = sorted({m.name[len(RM.PREFIX):] for m in bpy.data.materials if m.name.startswith(RM.PREFIX)})
    result["materials_used"] = used
    result["materials_fallback"] = [n for n in used if n not in st["real"]]
    result["materials_missing"] = st["missing"]
    result["materials_broken"] = list(st["broken"].keys())
    result["objects"] = len(bpy.data.objects)
    result["polys"] = sum(len(o.data.polygons) for o in bpy.data.objects if o.type == "MESH")
    result["total_s"] = round(time.time() - t0, 1)
    if a.save:
        os.makedirs(os.path.dirname(os.path.abspath(a.save)), exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=a.save)
    print("HARNESS_RESULT " + json.dumps(result))


main()
