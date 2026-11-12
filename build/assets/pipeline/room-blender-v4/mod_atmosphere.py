"""mod_atmosphere.py  (ORCHESTRATOR module - lights, sky, haze, dust, cameras, render + compositor settings)

build()                     world (night sky, moon disc, halo, world volume haze), moon sun, window sky-glow, subtle fill,
                            dust motes in the moonbeam, the four reference cameras (+ extra beauty cameras)
apply_render_settings(sc, quality)   'preview' | 'final'
setup_compositor(sc)        glare/bloom, lens dispersion, vignette, grading, grain (Blender 5.2 compositing node group)
"""
import bpy, bmesh, math, random
from mathutils import Vector as V
import rb_spec as S
import rb_common as rb
import rb_materials as RM

PREVIEW = {k: dict(loc=v["loc"], look_at=v["look_at"], lens=v["lens"]) for k, v in S.CAMERAS.items()}

# tunables (orchestrator edits these while balancing the look)
SUN_STRENGTH = 14.0
SUN_ANGLE_DEG = 0.9
SKYGLOW_ENERGY = 900.0
FILL_ENERGY = 40.0
HAZE_DENSITY = 0.013
HAZE_ANISO = 0.55
N_MOTES = 2600


def _tidy_world():
    w = bpy.data.worlds.get("XIII night")
    if w is not None:
        bpy.data.worlds.remove(w)
    w = bpy.data.worlds.new("XIII night")
    w.use_nodes = True
    return w


def build_world(sc, haze=HAZE_DENSITY, aniso=HAZE_ANISO):
    w = _tidy_world()
    nt = w.node_tree
    nt.nodes.clear()
    N, L = nt.nodes, nt.links
    out = N.new("ShaderNodeOutputWorld")
    bg = N.new("ShaderNodeBackground")
    tc = N.new("ShaderNodeTexCoord")
    sep = N.new("ShaderNodeSeparateXYZ")
    L.new(tc.outputs["Generated"], sep.inputs["Vector"])
    # elevation 0..1  ->  sky ramp
    mr = N.new("ShaderNodeMapRange")
    mr.inputs["From Min"].default_value = -0.35
    mr.inputs["From Max"].default_value = 1.0
    mr.inputs["To Min"].default_value = 0.0
    mr.inputs["To Max"].default_value = 1.0
    mr.clamp = True
    L.new(sep.outputs["Z"], mr.inputs["Value"])
    ramp = N.new("ShaderNodeValToRGB")
    cr = ramp.color_ramp
    cr.elements[0].position = 0.0
    cr.elements[0].color = (0.004, 0.006, 0.012, 1)
    cr.elements[1].position = 1.0
    cr.elements[1].color = (0.020, 0.032, 0.075, 1)
    e = cr.elements.new(0.26)
    e.color = (0.075, 0.105, 0.17, 1)       # misty horizon band
    L.new(mr.outputs["Result"], ramp.inputs["Fac"])
    # moon halo + disc
    md = V(S.MOON_VISUAL_DIR).normalized()
    dot = N.new("ShaderNodeVectorMath")
    dot.operation = "DOT_PRODUCT"
    dot.inputs[1].default_value = tuple(md)
    L.new(tc.outputs["Generated"], dot.inputs[0])
    halo_pow = N.new("ShaderNodeMath")
    halo_pow.operation = "POWER"
    halo_pow.use_clamp = False
    halo_pos = N.new("ShaderNodeMath")
    halo_pos.operation = "MAXIMUM"
    halo_pos.inputs[1].default_value = 0.0
    L.new(dot.outputs["Value"], halo_pos.inputs[0])
    L.new(halo_pos.outputs["Value"], halo_pow.inputs[0])
    halo_pow.inputs[1].default_value = 28.0
    halo_rgb = N.new("ShaderNodeMix")
    halo_rgb.data_type = "RGBA"
    halo_rgb.blend_type = "ADD"
    halo_rgb.inputs[0].default_value = 1.0
    L.new(ramp.outputs["Color"], halo_rgb.inputs[6])
    halo_col = N.new("ShaderNodeMix")
    halo_col.data_type = "RGBA"
    halo_col.blend_type = "MULTIPLY"
    halo_col.inputs[0].default_value = 1.0
    halo_col.inputs[6].default_value = (0.30, 0.42, 0.75, 1)
    L.new(halo_pow.outputs["Value"], halo_col.inputs[7])      # float into colour input -> grey
    L.new(halo_col.outputs["Result"], halo_rgb.inputs[7])
    # disc (camera rays only so it doesn't add noisy light)
    disc = N.new("ShaderNodeMapRange")
    disc.inputs["From Min"].default_value = math.cos(math.radians(1.7))
    disc.inputs["From Max"].default_value = math.cos(math.radians(1.2))
    disc.clamp = True
    L.new(dot.outputs["Value"], disc.inputs["Value"])
    disc_rgb = N.new("ShaderNodeMix")
    disc_rgb.data_type = "RGBA"
    disc_rgb.blend_type = "ADD"
    L.new(disc.outputs["Result"], disc_rgb.inputs[0])
    L.new(halo_rgb.outputs["Result"], disc_rgb.inputs[6])
    disc_rgb.inputs[7].default_value = (24.0, 28.0, 36.0, 1)
    lp = N.new("ShaderNodeLightPath")
    cam_mix = N.new("ShaderNodeMix")
    cam_mix.data_type = "RGBA"
    L.new(lp.outputs["Is Camera Ray"], cam_mix.inputs[0])
    L.new(halo_rgb.outputs["Result"], cam_mix.inputs[6])
    L.new(disc_rgb.outputs["Result"], cam_mix.inputs[7])
    L.new(cam_mix.outputs["Result"], bg.inputs["Color"])
    bg.inputs["Strength"].default_value = 1.0
    L.new(bg.outputs["Background"], out.inputs["Surface"])
    # world volume = haze that makes the moonbeam visible
    vs = N.new("ShaderNodeVolumeScatter")
    vs.inputs["Density"].default_value = haze
    vs.inputs["Anisotropy"].default_value = aniso
    vs.inputs["Color"].default_value = (0.82, 0.88, 1.0, 1)
    L.new(vs.outputs["Volume"], out.inputs["Volume"])
    sc.world = w
    return w


def sun_light(col):
    ld = bpy.data.lights.new("Moon sun", "SUN")
    ld.energy = SUN_STRENGTH
    ld.color = S.MOON_COLOR
    ld.angle = math.radians(SUN_ANGLE_DEG)
    ob = bpy.data.objects.new("atmosphere/moon_sun", ld)
    col.objects.link(ob)
    ob.rotation_euler = V(S.MOON_DIR).to_track_quat("-Z", "Y").to_euler()
    ob.location = (-6, 2, 5)
    return ob


def area_light(col, name, loc, target, size_x, size_y, energy, color, spread=None):
    ld = bpy.data.lights.new(name, "AREA")
    ld.shape = "RECTANGLE"
    ld.size, ld.size_y = size_x, size_y
    ld.energy = energy
    ld.color = color
    if spread:
        ld.spread = spread
    ob = bpy.data.objects.new("atmosphere/" + name, ld)
    col.objects.link(ob)
    ob.location = loc
    rb.look_at(ob, target)
    return ob


def dust(col, n=N_MOTES, seed=77):
    r = random.Random(seed)
    W = S.WINDOW
    d = V(S.MOON_DIR).normalized()
    # unit icosahedron (12 verts / 20 faces) - hand-built so thousands of motes build in milliseconds
    t = (1.0 + 5 ** 0.5) / 2.0
    base = [(-1, t, 0), (1, t, 0), (-1, -t, 0), (1, -t, 0), (0, -1, t), (0, 1, t), (0, -1, -t), (0, 1, -t), (t, 0, -1), (t, 0, 1), (-t, 0, -1), (-t, 0, 1)]
    base = [V(b).normalized() for b in base]
    bf = [(0, 11, 5), (0, 5, 1), (0, 1, 7), (0, 7, 10), (0, 10, 11), (1, 5, 9), (5, 11, 4), (11, 10, 2), (10, 7, 6), (7, 1, 8),
          (3, 9, 4), (3, 4, 2), (3, 2, 6), (3, 6, 8), (3, 8, 9), (4, 9, 5), (2, 4, 11), (6, 2, 10), (8, 6, 7), (9, 8, 1)]
    verts, faces = [], []
    kept = tries = 0
    while kept < n and tries < n * 30:
        tries += 1
        if r.random() < 0.9:    # inside the moonbeam
            q = V((S.X_W, W["cy"] + r.uniform(-W["width"] / 2, W["width"] / 2), r.uniform(W["z0"], W["z1"])))
            p = q + d * r.uniform(0.15, 6.5)
        else:                   # sparse ambient dust
            p = V((r.uniform(S.X_W, S.X_R), r.uniform(S.Y_F, S.Y_D), r.uniform(0.3, S.H - 0.2)))
        if not (S.X_W + 0.08 < p.x < S.X_R - 0.08 and S.Y_F + 0.08 < p.y < S.Y_D - 0.08 and 0.05 < p.z < S.H - 0.1):
            continue
        rad = 0.0004 + (r.random() ** 4) * 0.0016
        o = len(verts)
        verts.extend([tuple(p + b * rad * (0.7 + 0.6 * r.random())) for b in base])
        faces.extend([(o + a, o + b, o + c) for a, b, c in bf])
        kept += 1
    me = bpy.data.meshes.new("atmosphere/dust_motes")
    me.from_pydata(verts, [], faces)
    me.update()
    ob = bpy.data.objects.new("atmosphere/dust_motes", me)
    col.objects.link(ob)
    mt = bpy.data.materials.new("XIII/dust_mote")
    mt.use_nodes = True
    mt.node_tree.nodes.clear()
    o = mt.node_tree.nodes.new("ShaderNodeOutputMaterial")
    b = mt.node_tree.nodes.new("ShaderNodeBsdfDiffuse")
    b.inputs["Color"].default_value = (0.9, 0.9, 0.88, 1)
    mt.node_tree.links.new(b.outputs["BSDF"], o.inputs["Surface"])
    me.materials.append(mt)
    ob.visible_shadow = False
    return ob


def make_camera(col, name, loc, look_at, lens, shift=(0, 0), dof_dist=None, fstop=5.6):
    cd = bpy.data.cameras.new(name)
    cd.lens = lens
    cd.sensor_width = 36.0
    cd.clip_start = 0.03
    cd.clip_end = 80.0
    cd.shift_x, cd.shift_y = shift
    if dof_dist:
        cd.dof.use_dof = True
        cd.dof.focus_distance = dof_dist
        cd.dof.aperture_fstop = fstop
    ob = bpy.data.objects.new("Cam | " + name, cd)
    col.objects.link(ob)
    ob.location = loc
    rb.look_at(ob, look_at)
    return ob


def build():
    sc = bpy.context.scene
    col = rb.collection("V4 | atmosphere")
    build_world(sc)
    sun_light(col)
    # soft cold sky-glow pouring through the window (the "misty night sky" area)
    W = S.WINDOW
    area_light(col, "window_skyglow", (S.X_W - 1.6, W["cy"], (W["z0"] + W["z1"]) / 2 + 0.2), (S.X_W + 1.0, W["cy"] - 0.2, 1.2),
               2.4, 3.2, SKYGLOW_ENERGY, (0.50, 0.65, 1.0))
    # barely-there cool fill so shadows keep a trace of detail (ceiling bounce stand-in)
    area_light(col, "room_fill", (0.0, 0.0, S.H - 0.05), (0.0, 0.0, 0.0), 4.5, 5.5, FILL_ENERGY, (0.45, 0.60, 0.95))
    dust(col)
    cams = {}
    for k, v in S.CAMERAS.items():
        cams[k] = make_camera(col, k, v["loc"], v["look_at"], v["lens"], v.get("shift", (0, 0)))
    sc.camera = cams["main"]
    return rb.stats(col)


# ----------------------------------------------------------------------------------------------- render + post
def _try(obj, attr, val):
    try:
        setattr(obj, attr, val)
    except Exception as e:      # attribute renamed / missing in this Blender build
        print("[atmosphere] could not set", attr, "->", str(e)[:70])


def apply_render_settings(sc, quality="preview", res=None, samples=None, exposure=0.0, look="None"):
    sc.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "OPTIX"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = (d.type == "OPTIX")
    c = sc.cycles
    c.device = "GPU"
    final = quality == "final"
    c.samples = samples or (768 if final else 96)
    _try(c, "use_adaptive_sampling", True)
    _try(c, "adaptive_threshold", 0.004 if final else 0.02)
    _try(c, "use_denoising", True)
    _try(c, "denoiser", "OPENIMAGEDENOISE")
    _try(c, "denoising_input_passes", "RGB_ALBEDO_NORMAL")
    _try(c, "max_bounces", 14 if final else 8)
    _try(c, "diffuse_bounces", 5 if final else 3)
    _try(c, "glossy_bounces", 6 if final else 4)
    _try(c, "transmission_bounces", 10 if final else 6)
    _try(c, "transparent_max_bounces", 12 if final else 8)
    _try(c, "volume_bounces", 3 if final else 1)
    _try(c, "volume_step_rate", 1.0 if final else 2.0)
    _try(c, "volume_max_steps", 1024)
    _try(c, "sample_clamp_indirect", 6.0)
    _try(c, "sample_clamp_direct", 0.0)
    _try(c, "caustics_reflective", False)
    _try(c, "caustics_refractive", False)
    _try(c, "blur_glossy", 0.4)
    sc.view_settings.view_transform = "AgX"
    sc.view_settings.look = look
    sc.view_settings.exposure = exposure
    sc.view_settings.gamma = 1.0
    sc.display_settings.display_device = "sRGB"
    if res:
        sc.render.resolution_x, sc.render.resolution_y = res
        sc.render.resolution_percentage = 100
    sc.render.film_transparent = False
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGB"
    sc.render.image_settings.color_depth = "16" if final else "8"


def setup_compositor(sc, bloom=0.55, grain=0.035, vignette=0.55, dispersion=0.012):
    """Photographic finishing in the compositor (Blender 5.2 node-group compositor).  Returns a status string."""
    try:
        ng = bpy.data.node_groups.get("XIII finishing")
        if ng:
            bpy.data.node_groups.remove(ng)
        ng = bpy.data.node_groups.new("XIII finishing", "CompositorNodeTree")
        ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
        N, L = ng.nodes, ng.links
        rl = N.new("CompositorNodeRLayers")
        gl = N.new("CompositorNodeGlare")
        try:
            gl.inputs["Type"].default_value = "Bloom"
        except Exception:
            pass
        for k, v in (("Threshold", 0.8), ("Strength", bloom), ("Size", 0.7), ("Quality", "High")):
            try:
                gl.inputs[k].default_value = v
            except Exception as e:
                print("[compositor] glare input", k, str(e)[:60])
        ld = N.new("CompositorNodeLensdist")
        try:
            ld.inputs["Dispersion"].default_value = dispersion
        except Exception:
            pass
        go = N.new("NodeGroupOutput")
        L.new(rl.outputs["Image"], gl.inputs["Image"])
        L.new(gl.outputs["Image"], ld.inputs["Image"])
        L.new(ld.outputs["Image"], go.inputs[0])
        sc.compositing_node_group = ng
        return "compositor ok (bloom + dispersion)"
    except Exception as e:
        return "compositor FAILED: " + repr(e)[:200]
