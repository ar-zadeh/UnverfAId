"""Extract 'Fallen Automaton' from the room file, merge into body parts, pose, export glTF variants.

Run:  blender -b --factory-startup --python build.py
The source .blend is only APPENDED from (never opened as the current file, never saved).

Variants (each has its own arm AND leg pose):
  robot_default         - the room pose, untouched
  robot_hands_extended  - arms straight out sideways; left leg straight and close in, RIGHT LEG CUT below the knee
  robot_headless        - head removed; right arm overhead, left arm along the body, BOTH HANDS CUT at the wrist;
                          left knee raised, right leg straight
"""
import bpy, os, json, math
from mathutils import Vector, Matrix, Quaternion

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "..", "..", "reference", "xiii-room-blender", "The XIII Room - high fidelity - 2.blend")
# Output folder; defaults to ./out next to this script. Set AUTOMATON_OUT to write elsewhere.
STAGE = os.environ.get("AUTOMATON_OUT", os.path.join(HERE, "out"))
COLL = "Fallen Automaton"
log = []
def P(*a):
    s = " ".join(str(x) for x in a); print("[build]", s); log.append(s)

# ---------------------------------------------------------------- load (append only)
bpy.ops.wm.read_homefile(use_empty=True)
with bpy.data.libraries.load(SRC, link=False) as (src, dst):
    dst.collections = [COLL]
col = bpy.data.collections[COLL]
scene = bpy.context.scene
scene.collection.children.link(col)
col.hide_viewport = False; col.hide_render = False
vl = bpy.context.view_layer
srcobjs = list(col.all_objects)
for o in srcobjs:
    o.hide_viewport = False; o.hide_render = False; o.hide_set(False)
vl.update()
P("appended", len(srcobjs), "objects")

def tri_count_eval(objs):
    dg = bpy.context.evaluated_depsgraph_get(); n = 0
    for o in objs:
        oe = o.evaluated_get(dg)
        try: me = oe.to_mesh()
        except RuntimeError: continue
        if me: n += sum(len(p.vertices) - 2 for p in me.polygons)
        oe.to_mesh_clear()
    return n

for o in srcobjs:
    if o.type == 'CURVE':
        o.data.bevel_resolution = 4; o.data.resolution_u = 6; o.data.use_fill_caps = True
P("source tris (evaluated, curves already lowered)", tri_count_eval(srcobjs))

# ---------------------------------------------------------------- light decimation of dense primitives
KEEP_FULL = {"Head | iron skull", "Head | unlit glass eye", "Head | unlit glass eye.001"}  # silhouette + focal lenses
for o in srcobjs:
    if o.type != 'MESH' or o.modifiers or o.name in KEEP_FULL: continue
    t = sum(len(p.vertices) - 2 for p in o.data.polygons)
    if t < 300: continue
    size = max(o.dimensions)
    ring = any(k in o.name for k in ("seam", "bearing", "rim", "washer", "ring", "collar", "hatch", "mechanism"))
    ratio = 0.22 if size < 0.07 else (0.7 if ring else 0.5)  # rings go lumpy below ~0.7
    m = o.modifiers.new("web_decimate", 'DECIMATE'); m.ratio = ratio; m.use_collapse_triangulate = True
P("after decimation (evaluated)", tri_count_eval(srcobjs))
for m in bpy.data.materials:
    if m.name.startswith("Automaton"): m.use_backface_culling = True  # closed meshes -> doubleSided false

# ---------------------------------------------------------------- classify into parts
J = lambda n: bpy.data.objects[n].location.copy()
CH = {  # chain: (name prefix, joint1, joint2, joint3, upper, lower, end)
    "arm_L": ("Far arm", J("Far arm joint 1"), J("Far arm joint 2"), J("Far arm joint 3"), "upper_arm_L", "lower_arm_L", "hand_L"),
    "arm_R": ("Near arm", J("Near arm joint 1"), J("Near arm joint 2"), J("Near arm joint 3"), "upper_arm_R", "lower_arm_R", "hand_R"),
    "leg_L": ("Far leg", J("Far leg joint 1"), J("Far leg joint 2"), J("Far leg joint 3"), "thigh_L", "shin_L", "foot_L"),
    "leg_R": ("Near leg", J("Near leg joint 1"), J("Near leg joint 2"), J("Near leg joint 3"), "thigh_R", "shin_R", "foot_R"),
}
NECK = J("Neck collar")
FING_L = sum((o.location for o in srcobjs if o.name.startswith("Raised hand | finger")), Vector()) / 4 - CH["arm_L"][3]
FING_R = sum((o.location for o in srcobjs if o.name.startswith("Near hand | articulated finger")), Vector()) / 4 - CH["arm_R"][3]

def seg_dist(p, a, b):
    ab = b - a; t = max(0, min(1, (p - a).dot(ab) / ab.length_squared)); return (a + ab * t - p).length

def part_of(o):
    n = o.name
    if n.startswith("Head |"): return "head"
    if n.startswith(("Chest |", "Neck", "Waist |", "Pelvis |", "Loose chest wire", "Exposed copper cable")): return "torso"
    if n.startswith("Debris |"): return "debris"
    if n.startswith("Raised hand |"): return "hand_L"
    if n.startswith("Near hand |"): return "hand_R"
    if n.startswith("Foot |"):
        return "foot_L" if (o.location - CH["leg_L"][3]).length < (o.location - CH["leg_R"][3]).length else "foot_R"
    for pre, A, B, C, up, lo, end in CH.values():
        if n.startswith(pre):
            if n.endswith(" 1"): return up
            if n.endswith(" 2"): return lo
            if n.endswith(" 3"): return end
            return up if seg_dist(o.location, A, B) <= seg_dist(o.location, B, C) else lo
    raise ValueError("unclassified " + n)

parts = {}
for o in srcobjs:
    parts.setdefault(part_of(o), []).append(o)
P("parts", {k: len(v) for k, v in sorted(parts.items())})

# ---------------------------------------------------------------- bake evaluated meshes and join per part
work = bpy.data.collections.new("Robot web"); scene.collection.children.link(work)
dg = bpy.context.evaluated_depsgraph_get()
PIVOT = {"head": NECK}
for pre, A, B, C, up, lo, end in CH.values():
    PIVOT[up], PIVOT[lo], PIVOT[end] = A, B, C

def bake_join(objs_or_meshes, name):
    bpy.ops.object.select_all(action='DESELECT')
    for no in objs_or_meshes: no.select_set(True)
    vl.objects.active = objs_or_meshes[0]
    bpy.ops.object.join()
    ob = vl.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    ob.name = name; ob.data.name = name
    return ob

built = {}
for pname, objs in parts.items():
    news = []
    for o in objs:
        me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=False, depsgraph=dg)
        if o.type == 'CURVE':
            me.materials.clear()
            for m in o.data.materials: me.materials.append(m)
        no = bpy.data.objects.new(pname + "_tmp", me); work.objects.link(no)
        no.matrix_world = o.matrix_world.copy(); news.append(no)
    built[pname] = bake_join(news, pname)

col.hide_viewport = True; col.hide_render = True
vl.layer_collection.children[COLL].exclude = True
vl.update()

# root origin: centre of the robot body on the floor
allv = [ob.matrix_world @ v.co for ob in built.values() for v in ob.data.vertices]
body = [ob.matrix_world @ v.co for n, ob in built.items() if n != "debris" for v in ob.data.vertices]
cx = (min(p.x for p in body) + max(p.x for p in body)) / 2
cy = (min(p.y for p in body) + max(p.y for p in body)) / 2
R0 = Vector((cx, cy, min(p.z for p in allv)))
P("root origin in room space", tuple(round(x, 4) for x in R0))
PIVOT["torso"] = R0.copy(); PIVOT["debris"] = R0.copy()

def set_origin(ob, p):
    bpy.ops.object.select_all(action='DESELECT'); ob.select_set(True); vl.objects.active = ob
    scene.cursor.location = p
    bpy.ops.object.origin_set(type='ORIGIN_CURSOR')
for n, ob in built.items():
    set_origin(ob, PIVOT[n])

# recentre everything on R0 (floor = z 0)
for ob in built.values(): ob.location = ob.location - R0
for k in list(PIVOT): PIVOT[k] = PIVOT[k] - R0
for k, (pre, A, B, C, up, lo, end) in list(CH.items()):
    CH[k] = (pre, A - R0, B - R0, C - R0, up, lo, end)
NECK = NECK - R0
vl.update()

# hierarchy: root > torso > head / arms / legs ; root > debris
root = bpy.data.objects.new("FallenAutomaton", None); work.objects.link(root)
PARENT = {"torso": root, "debris": root, "head": "torso"}
for pre, A, B, C, up, lo, end in CH.values():
    PARENT[up], PARENT[lo], PARENT[end] = "torso", up, lo
ORDER = ["torso", "debris", "head"] + [n for c in CH.values() for n in c[4:]]

def parent_keep(ob, par):
    mw = ob.matrix_world.copy()
    ob.parent = par; ob.matrix_parent_inverse = Matrix.Identity(4)
    vl.update(); ob.matrix_world = mw; vl.update()
for n in ORDER:
    par = PARENT[n]; parent_keep(built[n], par if isinstance(par, bpy.types.Object) else built[par])
BASE = {n: built[n].matrix_world.copy() for n in ORDER}

def reset():
    for n in ORDER:
        par = PARENT[n]; par = par if isinstance(par, bpy.types.Object) else built[par]
        if built[n].parent != par: parent_keep(built[n], par)
    for n in ORDER:
        built[n].matrix_world = BASE[n]; vl.update()

# ---------------------------------------------------------------- helpers: wires / stumps
MAT = bpy.data.materials
def curve_wire(name, pts, r, mat):
    cd = bpy.data.curves.new(name, 'CURVE'); cd.dimensions = '3D'
    cd.bevel_depth = r; cd.bevel_resolution = 2; cd.resolution_u = 6; cd.use_fill_caps = True
    sp = cd.splines.new('BEZIER'); sp.bezier_points.add(len(pts) - 1)
    for bp, p in zip(sp.bezier_points, pts):
        bp.co = p; bp.handle_left_type = bp.handle_right_type = 'AUTO'
    cd.materials.append(mat)
    ob = bpy.data.objects.new(name, cd); work.objects.link(ob); return ob

def cylinder(loc, axis, radius, depth, mat, verts=12):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts, radius=radius, depth=depth, location=loc)
    ob = vl.objects.active
    ob.rotation_mode = 'QUATERNION'; ob.rotation_quaternion = Vector((0, 0, 1)).rotation_difference(axis)
    ob.data.materials.append(mat)
    for c in list(ob.users_collection): c.objects.unlink(ob)
    work.objects.link(ob); return ob

def finish_stump(objs, name, parent, pivot):
    vl.update(); d = bpy.context.evaluated_depsgraph_get(); news = []
    for o in objs:
        me = bpy.data.meshes.new_from_object(o.evaluated_get(d), depsgraph=d)
        if o.type == 'CURVE':
            me.materials.clear(); me.materials.append(o.data.materials[0])
        no = bpy.data.objects.new(name + "_tmp", me); work.objects.link(no); no.matrix_world = o.matrix_world.copy(); news.append(no)
        bpy.data.objects.remove(o)
    ob = bake_join(news, name)
    for poly in ob.data.polygons: poly.use_smooth = True
    set_origin(ob, pivot)
    parent_keep(ob, parent)
    return ob

def make_neck_stump():
    objs = []
    c = NECK + Vector((-0.075, 0, 0))  # head-side face of the neck axle
    specs = [(0.035, 0.03, -0.17, 0.11, 0.05, 0, 0.011), (-0.04, 0.025, -0.2, -0.13, 0.03, 0, 0.011),
             (0.0, 0.05, -0.12, 0.02, 0.17, 1, 0.014), (0.05, -0.02, -0.15, 0.17, 0.02, 1, 0.012),
             (-0.03, -0.04, -0.22, -0.05, 0.02, 0, 0.009), (0.015, -0.005, -0.09, 0.05, 0.12, 0, 0.008)]
    mats = (MAT["Automaton | old copper wires"], MAT["Automaton | joints and sockets"])
    for i, (dy, dz, ex, ey, ez, mi, r) in enumerate(specs):
        p0 = c + Vector((0.04, dy, dz)); p2 = Vector((c.x + ex, c.y + ey, ez))
        objs.append(curve_wire(f"neck_wire_{i}", [p0, (p0 + p2) / 2 + Vector((0, 0, 0.06)), p2], r, mats[mi]))
    rod = cylinder(c + Vector((-0.02, 0, 0)), Vector((-1, 0, 0.17)).normalized(), 0.028, 0.11, MAT["Automaton | worn steel"])
    objs.append(rod)
    return finish_stump(objs, "neck_stump", built["torso"], NECK)

def make_limb_stump(name, part, toward):
    """Torn end on a limb, built in the CURRENT (posed) world space: dark socket, snapped rod, wires to the floor."""
    ob = built[part]; p0 = ob.matrix_world.translation.copy()
    a = (toward - p0).normalized()
    vs = [ob.matrix_world @ v.co for v in ob.data.vertices]
    proj = [(v - p0).dot(a) for v in vs]; m = max(proj)
    rad = max(((v - p0) - a * pr).length for v, pr in zip(vs, proj) if pr > m - 0.035)
    rad = min(rad, 0.11)
    c = p0 + a * (m - 0.004)
    u = a.cross(Vector((0, 0, 1))); u = u.normalized() if u.length > 1e-3 else Vector((1, 0, 0)); v = a.cross(u)
    objs = [cylinder(c + a * 0.006, a, rad * 0.72, 0.022, MAT["Automaton | joints and sockets"], 16)]
    rod_axis = (a + u * 0.18).normalized()
    objs.append(cylinder(c + rod_axis * 0.035, rod_axis, 0.016, 0.07, MAT["Automaton | worn steel"]))
    mats = (MAT["Automaton | old copper wires"], MAT["Automaton | joints and sockets"])
    specs = [(0.45, 0.2, 0.17, 0.10, 0, 0.0085), (-0.4, 0.25, 0.13, -0.09, 0, 0.0085), (0.1, -0.45, 0.2, 0.03, 1, 0.01),
             (-0.2, -0.2, 0.1, -0.03, 0, 0.007), (0.25, 0.5, 0.08, 0.06, 1, 0.009)]
    for i, (su, sv, L, eu, mi, r) in enumerate(specs):
        s = c + a * 0.012 + u * (su * rad * 0.55) + v * (sv * rad * 0.55)
        e = c + a * L + u * eu; e.z = r + 0.004            # wire tips rest on the floor
        mid = s.lerp(e, 0.4); mid.z = max(mid.z, s.z) + 0.02
        objs.append(curve_wire(f"{name}_wire_{i}", [s, mid, e], r, mats[mi]))
    return finish_stump(objs, name, ob, c)

neck_stump = make_neck_stump()
neck_stump.hide_set(True)

# ---------------------------------------------------------------- posing
def rot_to(a, b): return a.normalized().rotation_difference(b.normalized())
def Rz(deg): return Quaternion((0, 0, 1), math.radians(deg))
def heading(deg): return Vector((math.cos(math.radians(deg)), math.sin(math.radians(deg)), 0))
def tgt(P0, length, deg, z):
    """Point at 3D distance `length` from P0, in horizontal direction `deg`, at height z."""
    hl = math.sqrt(max(1e-6, length ** 2 - (P0.z - z) ** 2)); return P0 + heading(deg) * hl + Vector((0, 0, z - P0.z))
def setw(n, M): built[n].matrix_world = M; vl.update()
def drop_to_floor(n, gap=0.006):
    ob = built[n]; hz = min((ob.matrix_world @ v.co).z for v in ob.data.vertices)
    setw(n, Matrix.Translation((0, 0, gap - hz)) @ ob.matrix_world)

def pose_chain(key, J2, J3):
    """Rotate upper about joint1 to reach J2, lower about J2 to reach J3. End part moves to J3 unrotated."""
    pre, A, B, C, up, lo, end = CH[key]
    q1 = rot_to(B - A, J2 - A)
    q2 = rot_to(q1 @ (C - B), J3 - J2) @ q1
    setw(up, Matrix.Translation(A) @ q1.to_matrix().to_4x4())
    setw(lo, Matrix.Translation(J2) @ q2.to_matrix().to_4x4())
    setw(end, Matrix.Translation(J3))
    return J2, J3

def place_hand(n, F, at, deg, extra_yaw=0):
    """Hand flat on the floor, fingers pointing along `deg` (plus a yaw twist), origin at `at`."""
    q = Rz(extra_yaw) @ rot_to(F, heading(deg))
    setw(n, Matrix.Translation(at) @ q.to_matrix().to_4x4()); drop_to_floor(n)

def place_foot(key, J2, J3):
    pre, A, B, C, up, lo, end = CH[key]
    d0, d1 = (C - B), (J3 - J2)
    yaw = math.degrees(math.atan2(d1.y, d1.x) - math.atan2(d0.y, d0.x))
    setw(end, Matrix.Translation(J3) @ Rz(yaw).to_matrix().to_4x4())

def knee_up(key, deg, reach):
    """Bent leg: foot planted `reach` m from the hip along `deg`, knee raised."""
    pre, A, B, C, up, lo, end = CH[key]
    L1, L2 = (B - A).length, (C - B).length
    J3 = A + heading(deg) * reach; J3.z = C.z
    d = (J3 - A).length; uu = (J3 - A) / d
    aa = (L1 ** 2 - L2 ** 2 + d ** 2) / (2 * d); hh = math.sqrt(max(0, L1 ** 2 - aa ** 2))
    vv = (Vector((0, 0, 1)) - uu * uu.z).normalized()
    J2 = A + uu * aa + vv * hh
    pose_chain(key, J2, J3); place_foot(key, J2, J3)
    return J2, J3

def straight_leg(key, deg1, deg2):
    pre, A, B, C, up, lo, end = CH[key]
    J2 = tgt(A, (B - A).length, deg1, B.z); J3 = tgt(J2, (C - B).length, deg2, C.z)
    pose_chain(key, J2, J3); place_foot(key, J2, J3)
    return J2, J3

def lay_arm(key, deg1, deg2, ez=0.13, wz=0.095):
    pre, A, B, C, up, lo, end = CH[key]
    J2 = tgt(A, (B - A).length, deg1, ez); J3 = tgt(J2, (C - B).length, deg2, wz)
    pose_chain(key, J2, J3)
    return J2, J3

def detach(n):  parent_keep(built[n], root)
def move_group(n, pivot, to, yaw):
    """Rigidly move a detached piece: rotate about `pivot` by yaw, put pivot at `to`, then rest it on the floor."""
    M = Matrix.Translation(to) @ Rz(yaw).to_matrix().to_4x4() @ Matrix.Translation(-pivot) @ built[n].matrix_world
    setw(n, M)

def group_minz(names):
    return min((built[n].matrix_world @ v.co).z for n in names for v in built[n].data.vertices)

# ---------------------------------------------------------------- export
os.makedirs(STAGE, exist_ok=True)
gl_props = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
def export(fname, objs):
    bpy.ops.object.select_all(action='DESELECT')
    root.select_set(True)
    for o in objs: o.hide_set(False); o.select_set(True)
    kw = dict(filepath=os.path.join(STAGE, fname), export_format='GLTF_SEPARATE', export_texture_dir="textures",
              export_image_format='AUTO', use_selection=True, export_apply=True, export_yup=True,
              export_texcoords=False, export_normals=True, export_tangents=False, export_materials='EXPORT',
              export_cameras=False, export_lights=False, export_extras=False, export_animations=False,
              export_draco_mesh_compression_enable=False, export_vertex_color='NONE', export_attributes=False,
              export_copyright="AI Against Humanity - Fallen Automaton")
    for k in [k for k in kw if k not in gl_props and k != "filepath"]: kw.pop(k)
    bpy.ops.export_scene.gltf(**kw)
    P("exported", fname, "nodes:", sorted(o.name for o in objs))

FOCUS = {}
def V(v): return [round(x, 4) for x in v]

# --- default: the room pose
reset()
export("robot_default.gltf", [built[n] for n in ORDER])
FOCUS["default"] = {}

# --- hands extended: arms out sideways, left leg straight and close in, right leg cut below the knee
reset()
E, W = lay_arm("arm_L", 99.6, 99.6); place_hand("hand_L", FING_L, W, 99.6)
E, W = lay_arm("arm_R", -99.6, -99.6); place_hand("hand_R", FING_R, W, -99.6)
straight_leg("leg_L", 6, 3)
K, A = straight_leg("leg_R", -48, -48)
detach("shin_R")                                  # foot_R stays a child of shin_R
cut_knee = K.copy()
move_group("shin_R", K, K + heading(-60) * 0.34 + heading(30) * 0.10, 72)
dz = group_minz(["shin_R", "foot_R"]); setw("shin_R", Matrix.Translation((0, 0, 0.006 - dz)) @ built["shin_R"].matrix_world)
knee_stump = make_limb_stump("knee_stump_R", "thigh_R", cut_knee)
FOCUS["extended"] = {"knee_stump_R": V(knee_stump.matrix_world.translation), "severed_shin_R": V(built["shin_R"].matrix_world.translation)}
export("robot_hands_extended.gltf", [built[n] for n in ORDER] + [knee_stump])
bpy.data.objects.remove(knee_stump)

# --- headless: right arm overhead, left arm along the body, both hands cut; left knee up, right leg straight
reset()
ER, WR = lay_arm("arm_R", 200, 218)
EL, WL = lay_arm("arm_L", 28, 8)
knee_up("leg_L", 22, 0.78)
straight_leg("leg_R", -14, -9)
for n in ("hand_L", "hand_R"): detach(n)
place_hand("hand_R", FING_R, WR + heading(218) * 0.30 + heading(128) * 0.12, 218, extra_yaw=-55)
place_hand("hand_L", FING_L, WL + heading(8) * 0.36 + heading(98) * 0.22, 8, extra_yaw=40)
wrist_L = make_limb_stump("wrist_stump_L", "lower_arm_L", WL)
wrist_R = make_limb_stump("wrist_stump_R", "lower_arm_R", WR)
FOCUS["headless"] = {"wrist_stump_L": V(wrist_L.matrix_world.translation), "wrist_stump_R": V(wrist_R.matrix_world.translation),
                     "severed_hand_L": V(built["hand_L"].matrix_world.translation), "severed_hand_R": V(built["hand_R"].matrix_world.translation),
                     "neck": V(NECK)}
neck_stump.hide_set(False)
export("robot_headless.gltf", [built[n] for n in ORDER if n != "head"] + [neck_stump, wrist_L, wrist_R])
stump_stats = {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in (neck_stump, wrist_L, wrist_R)}
bpy.data.objects.remove(wrist_L); bpy.data.objects.remove(wrist_R)
neck_stump.hide_set(True)

# ---------------------------------------------------------------- stats + meta
reset()
stats = {n: dict(tris=sum(len(p.vertices) - 2 for p in built[n].data.polygons), materials=[m.name for m in built[n].data.materials]) for n in ORDER}
P("tris, full robot", sum(v["tris"] for v in stats.values()), "| stumps", stump_stats)
meta = dict(source=SRC, collection=COLL, room_space_origin=list(R0), up_axis="glTF +Y", head_direction="glTF -X",
            left_side="glTF -Z (Blender +Y)", units="metres", parts=stats, stumps=stump_stats,
            pivots={k: V(v) for k, v in PIVOT.items()}, focus=FOCUS, log=log)
json.dump(meta, open(os.path.join(STAGE, "build_meta.json"), "w"), indent=1)
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(STAGE, "robot_optimized_work.blend"), compress=True)
P("done")
