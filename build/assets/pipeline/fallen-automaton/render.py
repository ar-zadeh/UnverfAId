"""Preview renders: re-import the exported glTFs (what the game will load) next to the untouched original collection."""
import bpy, os, json, math
from mathutils import Vector, Matrix

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "..", "..", "reference", "xiii-room-blender", "The XIII Room - high fidelity - 2.blend")
# Output folder; defaults to ./out next to this script. Set AUTOMATON_OUT to write elsewhere.
STAGE = os.environ.get("AUTOMATON_OUT", os.path.join(HERE, "out"))
OUT = os.path.join(STAGE, "previews")
os.makedirs(OUT, exist_ok=True)
meta = json.load(open(os.path.join(STAGE, "build_meta.json")))
R0 = Vector(meta["room_space_origin"])

bpy.ops.wm.read_homefile(use_empty=True)
scene = bpy.context.scene; vl = bpy.context.view_layer

# ---- placement of the four robots (Blender XY, top view: head to the left)
CELLS = {"original": Vector((-2.05, 2.0, 0)), "default": Vector((2.05, 2.0, 0)),
         "extended": Vector((-2.05, -2.0, 0)), "headless": Vector((2.05, -2.0, 0))}
LABEL = {"original": "ORIGINAL  (source collection, 183 objects)", "default": "robot_default.gltf",
         "extended": "robot_hands_extended.gltf  (right leg cut)", "headless": "robot_headless.gltf  (hands cut)"}

# original: append, unhide, offset under an empty
with bpy.data.libraries.load(SRC, link=False) as (src, dst):
    dst.collections = ["Fallen Automaton"]
oc = bpy.data.collections["Fallen Automaton"]; scene.collection.children.link(oc)
oc.hide_viewport = oc.hide_render = False
holder = bpy.data.objects.new("original_holder", None); scene.collection.objects.link(holder)
holder.location = CELLS["original"] - R0
for o in list(oc.all_objects):  # snapshot: re-parenting while iterating all_objects skips items
    o.hide_viewport = o.hide_render = False; o.parent = holder; o.matrix_parent_inverse = Matrix.Identity(4)

GROUP = {"original": list(oc.all_objects)}
for key, f in (("default", "robot_default.gltf"), ("extended", "robot_hands_extended.gltf"), ("headless", "robot_headless.gltf")):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(STAGE, f))
    new = [o for o in bpy.data.objects if o not in before]
    root = next(o for o in new if o.name.startswith("FallenAutomaton"))
    root.location = CELLS[key]
    GROUP[key] = new
vl.update()

# ---- stage: floor, lights, world
bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 0, 0))
floor = vl.objects.active
fm = bpy.data.materials.new("floor"); fm.use_nodes = True
b = fm.node_tree.nodes["Principled BSDF"]
b.inputs["Base Color"].default_value = (0.11, 0.105, 0.1, 1); b.inputs["Roughness"].default_value = 0.75
floor.data.materials.append(fm)

def area(name, loc, rot, size, energy, color):
    ld = bpy.data.lights.new(name, 'AREA'); ld.size = size; ld.energy = energy; ld.color = color
    lo = bpy.data.objects.new(name, ld); lo.location = loc; lo.rotation_euler = [math.radians(a) for a in rot]
    scene.collection.objects.link(lo); return lo
area("key", (-4, -7, 8), (40, 0, -30), 6, 4500, (1.0, 0.93, 0.85))
area("fill", (6, -3, 5), (50, 0, 60), 8, 1500, (0.85, 0.9, 1.0))
area("rim", (0, 9, 6), (-55, 0, 180), 8, 2500, (0.9, 0.95, 1.0))
area("top", (0, 0, 9), (0, 0, 0), 10, 2500, (1, 1, 1))
w = bpy.data.worlds.new("w"); scene.world = w; w.use_nodes = True
bg = w.node_tree.nodes["Background"]; bg.inputs["Color"].default_value = (0.32, 0.33, 0.35, 1); bg.inputs["Strength"].default_value = 0.6

# labels
lm = bpy.data.materials.new("label"); lm.use_nodes = True
lb = lm.node_tree.nodes["Principled BSDF"]
lb.inputs["Emission Color"].default_value = (1, 0.9, 0.7, 1); lb.inputs["Emission Strength"].default_value = 3.0
lb.inputs["Base Color"].default_value = (1, 0.9, 0.7, 1)
for k, c in CELLS.items():
    cu = bpy.data.curves.new("lbl_" + k, 'FONT'); cu.body = LABEL[k]; cu.size = 0.2; cu.align_x = 'CENTER'
    t = bpy.data.objects.new("lbl_" + k, cu); t.location = c + Vector((0, -1.78, 0.002)); scene.collection.objects.link(t)
    cu.materials.append(lm)

# ---- render settings
scene.render.engine = 'CYCLES'
try:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for dt in ("OPTIX", "CUDA"):
        try:
            prefs.compute_device_type = dt; prefs.get_devices()
            if any(d.type == dt for d in prefs.devices):
                for d in prefs.devices: d.use = d.type == dt
                scene.cycles.device = 'GPU'; break
        except Exception: pass
except Exception as e:
    print("GPU setup failed", e)
scene.cycles.samples = 160; scene.cycles.use_denoising = True
scene.view_settings.view_transform = 'AgX'; scene.view_settings.look = 'AgX - Medium High Contrast'
scene.render.image_settings.file_format = 'JPEG'; scene.render.image_settings.quality = 90

cam_data = bpy.data.cameras.new("cam"); cam = bpy.data.objects.new("cam", cam_data); scene.collection.objects.link(cam); scene.camera = cam

def look(loc, target, lens=50, ortho=None):
    cam.location = loc
    d = Vector(target) - Vector(loc); cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    if ortho: cam_data.type = 'ORTHO'; cam_data.ortho_scale = ortho
    else: cam_data.type = 'PERSP'; cam_data.lens = lens

def isolate(keep):
    """Close-ups show one robot and no labels; keep=None shows everything."""
    for k, objs in GROUP.items():
        for o in objs: o.hide_render = keep is not None and k != keep
    for k in CELLS: bpy.data.objects["lbl_" + k].hide_render = keep is not None

def shot(name, res):
    isolate(name.split("_")[-1].split(".")[0] if name[:2] not in ("01", "02") else None)
    scene.render.resolution_x, scene.render.resolution_y = res; scene.render.resolution_percentage = 100
    scene.render.filepath = os.path.join(OUT, name); bpy.ops.render.render(write_still=True); print("[render]", name)

import sys
only = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
def want(n): return not only or n in only

# 1. top-down overview of all four
if want("overview_top"):
    look((0, -0.15, 30), (0, -0.15, 0), ortho=8.6); cam.rotation_euler = (0, 0, 0)
    shot("01_overview_top.jpg", (2000, 1900))
# 2. angled overview (three-quarter, from the near side)
if want("overview_angle"):
    look((-2.5, -10.5, 7.5), (0, -0.4, 0.2), lens=42)
    shot("02_overview_angle.jpg", (2200, 1300))

UPPER = Vector((-0.8, 0.1, 0.3))   # chest/head area in robot space
for k in ("original", "default"):
    c = CELLS[k]
    if want("close_" + k):
        look(c + UPPER + Vector((-1.15, -2.0, 1.45)), c + UPPER, lens=42)
        shot(f"03_close_{k}.jpg", (1600, 1100))
# full body of each variant (arms AND legs), one robot per frame
for k in ("default", "extended", "headless"):
    c = CELLS[k]
    if want("full_" + k):
        look(c + Vector((-0.9, -4.6, 3.6)), c + Vector((0.05, 0.0, 0.1)), lens=30)
        shot(f"06_full_{k}.jpg", (1700, 1150))
F = meta["focus"]
def macro(name, cell, at, offset, lens=45):
    if want(name.split(".")[0][3:]):
        p = CELLS[cell] + Vector(at); look(p + Vector(offset), p + Vector((0, 0, -0.04)), lens=lens)
        shot(name, (1400, 1000))
macro("07_knee_extended.jpg", "extended", F["extended"]["knee_stump_R"], (0.15, -1.25, 0.9), lens=38)
macro("08_wrist_R_headless.jpg", "headless", F["headless"]["wrist_stump_R"], (-0.35, -0.95, 0.75), lens=42)
macro("08_wrist_L_headless.jpg", "headless", F["headless"]["wrist_stump_L"], (0.25, 0.95, 0.75), lens=42)
# 3. neck macro: original head vs headless stump
NECK = Vector((-1.1, 0.145, 0.33))
for k in ("default", "headless"):
    if want("neck_" + k):
        c = CELLS[k]
        look(c + NECK + Vector((-0.75, -0.75, 0.55)), c + NECK + Vector((0.03, 0, -0.02)), lens=50)
        shot(f"04_neck_{k}.jpg", (1400, 1000))
# 4. original vs optimized, identical camera on the raised hand + chest
for k in ("original", "default"):
    if want("detail_" + k):
        c = CELLS[k]
        look(c + Vector((-0.2, -1.45, 1.25)), c + Vector((-0.72, 0.45, 0.35)), lens=50)
        shot(f"05_detail_{k}.jpg", (1400, 1000))
