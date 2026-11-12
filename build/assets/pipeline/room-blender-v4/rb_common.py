"""rb_common.py - geometry / scene helpers shared by every v4 module.

Conventions
  * metres, Z up, see rb_spec.py for the room layout
  * every module builds into ONE collection named  "V4 | <module>"  via collection(...)  (idempotent: rebuilding purges it)
  * object names inside a module start with "<module>/"  e.g.  "chairs/leg_fl"
  * pass materials as bpy Material objects obtained from  rb_materials.get("name")
  * never rely on UVs unless you create them yourself; materials are object-coordinate based
"""
import bpy, bmesh, math, random, os, sys, json
from mathutils import Vector, Matrix, Euler

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "assets")
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import rb_spec as S
import rb_materials as RM

V = Vector


# ------------------------------------------------------------------------------------------ collections
def purge_collection(col):
    """Delete every object in `col` (recursively) and the mesh/curve datablocks that become orphaned."""
    for ch in list(col.children):
        purge_collection(ch)
        bpy.data.collections.remove(ch)
    for ob in list(col.objects):
        data = ob.data
        kind = ob.type
        bpy.data.objects.remove(ob, do_unlink=True)
        if data is not None and getattr(data, "users", 1) == 0:
            coll = {"MESH": bpy.data.meshes, "CURVE": bpy.data.curves, "FONT": bpy.data.curves, "SURFACE": bpy.data.curves,
                    "LIGHT": bpy.data.lights, "CAMERA": bpy.data.cameras}.get(kind)
            if coll is not None:
                try:
                    coll.remove(data)
                except (ReferenceError, RuntimeError):
                    pass


def collection(name, parent=None, clear=True):
    """Get or create collection `name` under `parent` (default: scene collection); clear it when asked."""
    scene = bpy.context.scene
    col = bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
        (parent or scene.collection).children.link(col)
    else:
        if clear:
            purge_collection(col)
        if col.name not in (parent or scene.collection).children:
            try:
                (parent or scene.collection).children.link(col)
            except RuntimeError:
                pass
    return col


def rng(seed):
    return random.Random(seed)


def _link(ob, col):
    col.objects.link(ob)
    return ob


# ------------------------------------------------------------------------------------------ mesh makers
def mesh_obj(name, verts, faces, col, mat=None, smooth=False, edges=None, loc=(0, 0, 0), rot=(0, 0, 0), scale=1.0):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], edges or [], [tuple(f) for f in faces])
    me.update()
    ob = bpy.data.objects.new(name, me)
    _link(ob, col)
    ob.location = loc
    ob.rotation_euler = rot
    ob.scale = (scale, scale, scale) if not hasattr(scale, "__len__") else scale
    if mat is not None:
        me.materials.append(mat)
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    return ob


def assign(ob, *mats):
    ob.data.materials.clear()
    for m in mats:
        ob.data.materials.append(m)
    return ob


def box(name, center, size, col, mat=None, bevel=0.0, rot=(0, 0, 0), bevel_segments=2):
    """Axis-aligned (then rotated) box.  size = full extents (x, y, z)."""
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    _link(ob, col)
    ob.scale = size
    ob.location = center
    ob.rotation_euler = rot
    if mat is not None:
        me.materials.append(mat)
    # bake the scale so bevel widths are in metres
    ob.data.transform(Matrix.Diagonal((*size, 1.0)))
    ob.scale = (1, 1, 1)
    if bevel:
        add_bevel(ob, bevel, bevel_segments)
    return ob


def cylinder(name, p0, p1, r, col, mat=None, segs=24, r1=None, caps=True, smooth=True):
    """Cylinder / cone from world point p0 to p1, radius r at p0 and r1 (default r) at p1."""
    p0, p1 = V(p0), V(p1)
    d = p1 - p0
    L = d.length
    r1 = r if r1 is None else r1
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=caps, cap_tris=False, segments=segs, radius1=r, radius2=r1, depth=L)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    _link(ob, col)
    ob.location = (p0 + p1) / 2
    if L > 1e-9:
        ob.rotation_euler = d.to_track_quat("Z", "Y").to_euler()
    if mat is not None:
        me.materials.append(mat)
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    return ob


def uv_sphere(name, center, r, col, mat=None, segs=32, rings=16, scale=(1, 1, 1), smooth=True):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=r)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    _link(ob, col)
    ob.location = center
    ob.scale = scale
    if mat is not None:
        me.materials.append(mat)
    if smooth:
        for p in me.polygons:
            p.use_smooth = True
    return ob


def lathe(name, profile, col, mat=None, segs=48, loc=(0, 0, 0), rot=(0, 0, 0), smooth=True, cap_axis=True, angle=math.tau):
    """Surface of revolution.  profile = [(radius, z), ...] ordered bottom -> top (radius may be 0 at the ends).
    Revolves around the local Z axis.  Great for legs, vases, glasses, candlesticks, bell jars, lamp domes, bottles."""
    n = len(profile)
    full = abs(angle - math.tau) < 1e-6
    steps = segs if full else segs + 1
    verts, faces = [], []
    for j, (r, z) in enumerate(profile):
        for i in range(steps):
            a = angle * i / segs
            verts.append((r * math.cos(a), r * math.sin(a), z))
    for j in range(n - 1):
        for i in range(segs if full else segs):
            i2 = (i + 1) % steps
            a = j * steps + i
            b = j * steps + i2
            c = (j + 1) * steps + i2
            d = (j + 1) * steps + i
            faces.append((a, b, c, d))
    ob = mesh_obj(name, verts, faces, col, mat, smooth, loc=loc, rot=rot)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()
    return ob


def tube(name, pts, r, col, mat=None, cyclic=False, resolution=8, bevel_res=3, taper=None):
    """Round tube along a smooth path (Bezier curve object with bevel).  pts = [(x,y,z), ...]."""
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "3D"
    cu.resolution_u = resolution
    cu.bevel_depth = r
    cu.bevel_resolution = bevel_res
    cu.use_fill_caps = True
    sp = cu.splines.new("BEZIER")
    sp.bezier_points.add(len(pts) - 1)
    for p, v in zip(sp.bezier_points, pts):
        p.co = v
        p.handle_left_type = p.handle_right_type = "AUTO"
    sp.use_cyclic_u = cyclic
    ob = bpy.data.objects.new(name, cu)
    _link(ob, col)
    if mat is not None:
        cu.materials.append(mat)
    return ob


def curve_to_mesh(ob):
    """Convert a curve object (e.g. from tube()) to a real mesh so it can be joined / modified."""
    dg = bpy.context.evaluated_depsgraph_get()
    ev = ob.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev)
    new = bpy.data.objects.new(ob.name, me)
    for c in ob.users_collection:
        c.objects.link(new)
    new.matrix_world = ob.matrix_world
    mats = [s.material for s in ob.material_slots]
    for m in mats:
        me.materials.append(m)
    bpy.data.objects.remove(ob, do_unlink=True)
    return new


# ------------------------------------------------------------------------------------------ modifiers & shading
def add_bevel(ob, width=0.002, segments=2, angle_deg=35, name="Bevel"):
    m = ob.modifiers.new(name, "BEVEL")
    m.width = width
    m.segments = segments
    m.limit_method = "ANGLE"
    m.angle_limit = math.radians(angle_deg)
    m.harden_normals = False
    return m


def add_subsurf(ob, levels=1, render=2, name="Subsurf"):
    m = ob.modifiers.new(name, "SUBSURF")
    m.levels = levels
    m.render_levels = render
    return m


def shade_by_angle(ob, angle_deg=35):
    """Smooth-shade faces but keep creases sharper than angle (no operators, works in background)."""
    me = ob.data
    bm = bmesh.new()
    bm.from_mesh(me)
    lim = math.radians(angle_deg)
    for f in bm.faces:
        f.smooth = True
    for e in bm.edges:
        if len(e.link_faces) == 2:
            e.smooth = e.calc_face_angle(0.0) < lim
        else:
            e.smooth = False
    bm.to_mesh(me)
    bm.free()
    me.update()


def apply_modifiers(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    ev = ob.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev)
    old = ob.data
    ob.modifiers.clear()
    ob.data = me
    for m in old.materials:
        me.materials.append(m)
    if old.users == 0:
        bpy.data.meshes.remove(old)
    return ob


def join(objs, name=None, col=None):
    """Join mesh objects into the first one (keeps all material slots).  Returns the joined object."""
    objs = [o for o in objs if o is not None and o.type == "MESH"]
    if not objs:
        return None
    active = objs[0]
    with bpy.context.temp_override(active_object=active, object=active, selected_objects=objs, selected_editable_objects=objs):
        bpy.ops.object.join()
    if name:
        active.name = name
        active.data.name = name
    if col is not None and col not in active.users_collection:
        for c in list(active.users_collection):
            c.objects.unlink(active)
        col.objects.link(active)
    return active


def parent_to(children, parent, keep_world=True):
    for c in children:
        mw = c.matrix_world.copy()
        c.parent = parent
        if keep_world:
            c.matrix_parent_inverse = parent.matrix_world.inverted()


def empty(name, col, loc=(0, 0, 0), rot=(0, 0, 0), scale=1.0, display="PLAIN_AXES", size=0.1):
    ob = bpy.data.objects.new(name, None)
    ob.empty_display_type = display
    ob.empty_display_size = size
    ob.location = loc
    ob.rotation_euler = rot
    ob.scale = (scale, scale, scale) if not hasattr(scale, "__len__") else scale
    _link(ob, col)
    return ob


def look_at(ob, target, roll=0.0):
    """Orient a camera/light so its -Z axis points at target."""
    d = V(target) - ob.location
    q = d.to_track_quat("-Z", "Y")
    ob.rotation_euler = q.to_euler()
    if roll:
        ob.rotation_euler.rotate_axis("Z", math.radians(roll))


# ------------------------------------------------------------------------------------------ assets
def ensure_polyhaven_model(asset_id, res="1k"):
    folder = os.path.join(ASSETS, "models", asset_id)
    gl = os.path.join(folder, f"{asset_id}_{res}.gltf")
    if not os.path.exists(gl):
        sys.path.insert(0, os.path.join(HERE, "tools"))
        import fetch_polyhaven
        fetch_polyhaven.fetch_model(asset_id, res, ASSETS)
    return gl


def gltf(asset_id, col, name=None, loc=(0, 0, 0), rot=(0, 0, 0), scale=1.0, res="1k", mat_override=None):
    """Import a Poly Haven CC0 glTF model (downloads on first use) into `col`, grouped under an Empty.
    Returns the parent Empty; `empty.children_recursive` are the mesh parts.  Units are metres."""
    path = ensure_polyhaven_model(asset_id, res)
    before = set(bpy.data.objects)
    lc = _find_layer_collection(bpy.context.view_layer.layer_collection, col)
    prev = bpy.context.view_layer.active_layer_collection
    if lc:
        bpy.context.view_layer.active_layer_collection = lc
    bpy.ops.import_scene.gltf(filepath=path)
    bpy.context.view_layer.active_layer_collection = prev
    new = [o for o in bpy.data.objects if o not in before]
    root = empty(name or asset_id, col, loc, rot, scale)
    for o in new:
        if o.parent is None or o.parent not in new:
            o.parent = root
        for c in list(o.users_collection):
            if c is not col:
                c.objects.unlink(o)
        if o.name not in col.objects:
            col.objects.link(o)
        if mat_override is not None and o.type == "MESH":
            o.data.materials.clear()
            o.data.materials.append(mat_override)
    return root


def _find_layer_collection(lc, col):
    if lc.collection == col:
        return lc
    for ch in lc.children:
        r = _find_layer_collection(ch, col)
        if r:
            return r
    return None


def stats(col):
    n_obj = n_poly = 0
    for ob in col.all_objects:
        n_obj += 1
        if ob.type == "MESH":
            n_poly += len(ob.data.polygons)
    return {"objects": n_obj, "polys": n_poly}


def bbox_world(objs):
    mn = [1e9] * 3
    mx = [-1e9] * 3
    for o in objs:
        if o.type not in ("MESH", "CURVE"):
            continue
        for c in o.bound_box:
            w = o.matrix_world @ V(c)
            for i in range(3):
                mn[i] = min(mn[i], w[i])
                mx[i] = max(mx[i], w[i])
    return tuple(mn), tuple(mx)
