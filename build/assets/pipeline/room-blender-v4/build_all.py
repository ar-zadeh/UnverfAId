"""build_all.py - build the COMPLETE XIII Room v4 from scratch in a fresh headless Blender and save it.

  blender --background --factory-startup --python G:/AIagainstHumanity/room_build/v4/build_all.py -- \
      --out "G:/AIagainstHumanity/room_build/v4/builds/room_v4.blend" [--skip a,b] [--only a,b] \
      [--render main,fromwindow,fireplace,fromdoor] [--quality preview|final] [--res 1280x800] [--samples 96] \
      [--exposure 0.0] [--outdir G:/.../renders] [--no-pack] [--compositor]

A module that fails to import/build is logged and skipped, never fatal.  Prints BUILD_RESULT {json}.
"""
import bpy, sys, os, time, json, argparse, importlib, traceback

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import rb_spec as S
import rb_common as rb
import rb_materials as RM
import rb_shell_base as SB

ORDER = ["shell", "walls", "doorwall", "rwall", "fireplace", "bookcases", "windowwall", "drapes",
         "table", "tabletop", "chairs", "lamp", "robot", "rug", "debris", "atmosphere"]


def parse():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(HERE, "builds", "room_v4.blend"))
    ap.add_argument("--skip", default="")
    ap.add_argument("--only", default="")
    ap.add_argument("--render", default="")
    ap.add_argument("--quality", default="preview", choices=["preview", "final"])
    ap.add_argument("--res", default="")
    ap.add_argument("--samples", type=int, default=0)
    ap.add_argument("--exposure", type=float, default=0.0)
    ap.add_argument("--outdir", default=os.path.join(HERE, "renders"))
    ap.add_argument("--no-pack", action="store_true")
    ap.add_argument("--compositor", action="store_true")
    ap.add_argument("--tag", default="")
    return ap.parse_args(argv)


def main():
    a = parse()
    t0 = time.time()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.name = "The XIII Room"
    sc.unit_settings.system = "METRIC"
    sc.unit_settings.scale_length = 1.0
    skip = {x for x in a.skip.split(",") if x}
    only = [x for x in a.only.split(",") if x]
    rep = {"modules": {}, "errors": {}}

    SB.build_base_shell()
    for name in ORDER:
        if name in skip or (only and name not in only):
            continue
        path = os.path.join(HERE, f"mod_{name}.py")
        if not os.path.exists(path):
            rep["modules"][name] = "no file"
            continue
        t1 = time.time()
        try:
            mod = importlib.import_module("mod_" + name)
            res = mod.build()
            rep["modules"][name] = {"s": round(time.time() - t1, 1), "result": res if isinstance(res, (dict, list, str, int, float, type(None))) else str(res)}
        except Exception:
            rep["errors"][name] = traceback.format_exc()
            print("[build_all] module", name, "FAILED\n", rep["errors"][name])

    try:
        import mod_atmosphere as AT
        res = tuple(int(v) for v in a.res.lower().split("x")) if a.res else None
        AT.apply_render_settings(sc, a.quality, res=res, samples=a.samples or None, exposure=a.exposure)
        if a.compositor:
            rep["compositor"] = AT.setup_compositor(sc)
    except Exception:
        rep["errors"]["render_settings"] = traceback.format_exc()

    st = RM.status()
    used = sorted({m.name[len(RM.PREFIX):] for m in bpy.data.materials if m.name.startswith(RM.PREFIX)})
    rep["materials_fallback"] = [n for n in used if n not in st["real"]]
    rep["materials_missing"] = st["missing"]
    rep["materials_broken"] = list(st["broken"].keys())
    rep["objects"] = len(bpy.data.objects)
    rep["polys"] = sum(len(o.data.polygons) for o in bpy.data.objects if o.type == "MESH")
    rep["collections"] = {c.name: rb.stats(c) for c in bpy.data.collections if c.name.startswith("V4 |")}

    out = a.out
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    if not a.no_pack:
        try:
            bpy.ops.file.pack_all()
        except Exception as e:
            print("[build_all] pack failed", e)
    bpy.ops.wm.save_as_mainfile(filepath=out, compress=False)
    rep["saved"] = out

    renders = []
    for cam in [c for c in a.render.split(",") if c]:
        ob = bpy.data.objects.get("Cam | " + cam)
        if ob is None:
            rep["errors"]["render:" + cam] = "camera missing"
            continue
        sc.camera = ob
        if cam in S.CAMERAS and not a.res:
            sc.render.resolution_x, sc.render.resolution_y = S.CAMERAS[cam]["res"]
        os.makedirs(a.outdir, exist_ok=True)
        path = os.path.join(a.outdir, f"{cam}{a.tag}.png")
        sc.render.filepath = path
        t1 = time.time()
        bpy.ops.render.render(write_still=True)
        renders.append({"cam": cam, "file": path, "s": round(time.time() - t1, 1)})
    rep["renders"] = renders
    rep["total_s"] = round(time.time() - t0, 1)
    print("BUILD_RESULT " + json.dumps(rep))


main()
