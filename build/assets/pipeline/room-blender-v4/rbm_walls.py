"""rbm_walls.py - wall surface shaders of the XIII Room (owner: walls module).

Registers (rb_materials builders):
    wallpaper_damask   generic paper-only damask (box-projected tile, no peeling) for any object
    plaster_exposed    generic bare grey plaster (scan based, box projected)
    brick_exposed      generic dark old brick (scan based, box projected, 7.5 cm courses)
    walls_D walls_F walls_W walls_R        the four baked wall surfaces (UV in metres: u = x|y, v = z), see mod_walls_gen.py
    walls_flap_D .._R  front of the loose paper flaps (same paper image, planar UV)      walls_flap_back   yellowed paper back
"""
import os, json
import bpy
import rb_materials as RM

HERE = os.path.dirname(os.path.abspath(__file__))
ASSET = os.path.join(HERE, "assets", "walls")
ALB = 4.0                                   # the paper / under textures are stored ALB times brighter than the albedo


# ------------------------------------------------------------------------------------------------ helpers
def _meta():
    p = os.path.join(ASSET, "meta.json")
    if os.path.exists(p):
        try:
            with open(p) as fh:
                return json.load(fh)
        except Exception:
            pass
    return None


def wall_extent(w):
    import rb_spec as S
    m = _meta() or {}
    H = m.get("H", S.H)
    if w in "DF":
        return m.get("X_W", S.X_W), m.get("X_R", S.X_R), H
    return m.get("Y_F", S.Y_F), m.get("Y_D", S.Y_D), H


class B:
    """tiny node-tree builder"""
    def __init__(self, mat):
        self.m = mat
        self.nt = mat.node_tree
        self.nt.nodes.clear()

    def n(self, kind, x=0, y=0, **props):
        node = self.nt.nodes.new(kind)
        node.location = (x, y)
        for k, v in props.items():
            setattr(node, k, v)
        return node

    def link(self, a, b):
        self.nt.links.new(a, b)

    def put(self, sock, v):
        if v is None:
            return
        if isinstance(v, (int, float)):
            sock.default_value = v
        elif isinstance(v, (tuple, list)):
            sock.default_value = tuple(v)
        else:
            self.link(v, sock)

    def img(self, path, cs="sRGB", interp="Linear", ext="EXTEND", x=0, y=0, alpha_mode=None, proj="FLAT", blend=0.2):
        n = self.n("ShaderNodeTexImage", x, y)
        im = bpy.data.images.load(path.replace("\\", "/"), check_existing=True)
        im.colorspace_settings.name = cs
        if alpha_mode:
            im.alpha_mode = alpha_mode
        n.image = im
        n.interpolation = interp
        n.extension = ext
        n.projection = proj
        if proj == "BOX":
            n.projection_blend = blend
        return n

    def vscale(self, vec, k, x=0, y=0):
        vm = self.n("ShaderNodeVectorMath", x, y, operation="SCALE")
        self.link(vec, vm.inputs[0])
        self.put(vm.inputs[3], k)
        return vm.outputs["Vector"]

    def vmul(self, a, bb, x=0, y=0):
        vm = self.n("ShaderNodeVectorMath", x, y, operation="MULTIPLY")
        self.put(vm.inputs[0], a)
        self.put(vm.inputs[1], bb)
        return vm.outputs["Vector"]

    def math(self, op, *ops, x=0, y=0, clamp=False):
        mn = self.n("ShaderNodeMath", x, y, operation=op)
        mn.use_clamp = bool(clamp)
        for i, v in enumerate(ops):
            self.put(mn.inputs[i], v)
        return mn.outputs[0]

    def mixf(self, fac, a, bb, x=0, y=0):
        mx = self.n("ShaderNodeMix", x, y, data_type="FLOAT")
        self.put(mx.inputs[0], fac); self.put(mx.inputs[2], a); self.put(mx.inputs[3], bb)
        return mx.outputs[0]

    def mixc(self, fac, a, bb, x=0, y=0, blend="MIX"):
        mx = self.n("ShaderNodeMix", x, y, data_type="RGBA", blend_type=blend)
        self.put(mx.inputs[0], fac)
        for sock, v in ((mx.inputs[6], a), (mx.inputs[7], bb)):
            if v is None:
                continue
            if isinstance(v, (tuple, list)):
                sock.default_value = tuple(v) + (1.0,) * (4 - len(v))
            else:
                self.link(v, sock)
        return mx.outputs[2]

    def noise(self, vec, scale, detail=2.0, rough=0.55, x=0, y=0, dist=0.0):
        nn = self.n("ShaderNodeTexNoise", x, y)
        nn.noise_dimensions = "3D"
        nn.inputs["Scale"].default_value = scale
        nn.inputs["Detail"].default_value = detail
        nn.inputs["Roughness"].default_value = rough
        nn.inputs["Distortion"].default_value = dist
        self.link(vec, nn.inputs["Vector"])
        return nn.outputs["Factor"]

    def ramp(self, fac, stops, x=0, y=0):
        r = self.n("ShaderNodeValToRGB", x, y)
        el = r.color_ramp.elements
        while len(el) > len(stops):
            el.remove(el[-1])
        while len(el) < len(stops):
            el.new(0.5)
        for e, (pos, col) in zip(el, stops):
            e.position = pos
            e.color = col
        self.link(fac, r.inputs["Fac"])
        return r.outputs["Color"]

    def principled(self, x=900, y=0):
        return self.n("ShaderNodeBsdfPrincipled", x, y)

    def out(self, shader, x=1500, y=0):
        o = self.n("ShaderNodeOutputMaterial", x, y)
        self.link(shader, o.inputs["Surface"])
        return o


def _uv_vec(b, w):
    """UV (metres) and texture coordinates 0..1 of wall w (from the bake extents)"""
    uvn = b.n("ShaderNodeUVMap", -1300, 0)
    uvn.uv_map = "UVMap"
    u0, u1, H = wall_extent(w)
    mp = b.n("ShaderNodeMapping", -1100, 0)
    mp.inputs["Scale"].default_value = (1.0 / (u1 - u0), 1.0 / H, 1.0)
    mp.inputs["Location"].default_value = (-u0 / (u1 - u0), 0.0, 0.0)
    b.link(uvn.outputs["UV"], mp.inputs["Vector"])
    return uvn.outputs["UV"], mp.outputs["Vector"]


def _scan(name):
    try:
        return RM.polyhaven(name, "2k")
    except Exception as e:                                   # offline: procedural only
        print("[rbm_walls] scan", name, "unavailable:", e)
        return {}


def _have_wall_assets(w):
    return all(os.path.exists(os.path.join(ASSET, f"{k}_{w}.png")) for k in ("paper", "under", "mask"))


# ------------------------------------------------------------------------------------------------ baked per-wall surface
def build_wall(m, w):
    if not _have_wall_assets(w):
        return _fallback(m, (0.011, 0.030, 0.021), 0.85)
    b = B(m)
    uv_m, vec = _uv_vec(b, w)
    P = lambda k: os.path.join(ASSET, f"{k}_{w}.png")
    t_paper = b.img(P("paper"), "sRGB", "Linear", x=-800, y=500)
    t_under = b.img(P("under"), "sRGB", "Linear", x=-800, y=150)
    t_mask = b.img(P("mask"), "Non-Color", "Linear", x=-800, y=-250, alpha_mode="CHANNEL_PACKED")
    for t in (t_paper, t_under, t_mask):
        b.link(vec, t.inputs["Vector"])
    sep = b.n("ShaderNodeSeparateColor", -520, -250)
    b.link(t_mask.outputs["Color"], sep.inputs["Color"])
    a_paper, h_paper, h_under = sep.outputs[0], sep.outputs[1], sep.outputs[2]
    hole = t_mask.outputs["Alpha"]

    n_fine = b.noise(uv_m, 700.0, 2.0, 0.55, -520, 800)
    n_mid = b.noise(uv_m, 38.0, 4.0, 0.6, -520, 950)
    n_big = b.noise(uv_m, 2.4, 2.0, 0.5, -520, 1100)

    # albedo: undo the storage gain, add sub-texel tooth, composite paper over the layers below
    paper_c = b.vscale(t_paper.outputs["Color"], 1.0 / ALB, -420, 500)
    under_c = b.vscale(t_under.outputs["Color"], 1.0 / ALB, -420, 150)
    pf = b.math("MULTIPLY_ADD", n_fine, 0.16, 0.92, x=-300, y=700)
    uf = b.math("MULTIPLY_ADD", n_mid, 0.22, 0.89, x=-300, y=300)
    paper_t = b.vscale(paper_c, pf, -150, 500)
    under_t = b.vscale(under_c, uf, -150, 150)
    col = b.mixc(a_paper, under_t, paper_t, 100, 300)

    r_under = b.math("MULTIPLY_ADD", n_mid, 0.08, 0.90, x=-150, y=-100)
    r_paper = b.math("MULTIPLY_ADD", n_fine, 0.10, 0.70, x=-150, y=-250)
    rough = b.mixf(a_paper, r_under, r_paper, 100, -150)

    # height in metres -> Bump (plaster relief 3 mm, paper stands 1 mm proud, pillowed 1.2 mm, slow 3.5 mm undulation)
    hu = b.math("MULTIPLY", h_under, 0.0030, None, x=-150, y=-400)
    hp = b.math("MULTIPLY_ADD", h_paper, 0.0012, 0.0010, x=-150, y=-550)
    big = b.math("MULTIPLY", n_big, 0.0035, None, x=-150, y=-700)
    hmix = b.mixf(a_paper, hu, hp, 100, -450)
    htot = b.math("ADD", hmix, big, None, x=300, y=-450)
    bump = b.n("ShaderNodeBump", 500, -300)
    bump.inputs["Strength"].default_value = 1.0
    bump.inputs["Distance"].default_value = 1.0
    b.link(htot, bump.inputs["Height"])

    bs = b.principled(800, 0)
    b.link(col, bs.inputs["Base Color"])
    b.link(rough, bs.inputs["Roughness"])
    b.link(bump.outputs["Normal"], bs.inputs["Normal"])
    bs.inputs["Specular IOR Level"].default_value = 0.35
    b.link(hole, bs.inputs["Alpha"])
    b.out(bs.outputs["BSDF"], 1100)
    m.use_transparent_shadow = True


def _fallback(m, rgb, rough):
    b = B(m)
    bs = b.principled(0, 0)
    bs.inputs["Base Color"].default_value = (*rgb, 1.0)
    bs.inputs["Roughness"].default_value = rough
    b.out(bs.outputs["BSDF"], 300, 0)


# ------------------------------------------------------------------------------------------------ paper flaps
def build_flap(m, w):
    if not _have_wall_assets(w):
        return _fallback(m, (0.011, 0.030, 0.021), 0.8)
    b = B(m)
    uv_m, vec = _uv_vec(b, w)
    t_paper = b.img(os.path.join(ASSET, f"paper_{w}.png"), "sRGB", "Linear", x=-600, y=200)
    b.link(vec, t_paper.inputs["Vector"])
    n_fine = b.noise(uv_m, 700.0, 2.0, 0.55, -600, 500)
    c = b.vscale(t_paper.outputs["Color"], 1.0 / ALB, -350, 200)
    pf = b.math("MULTIPLY_ADD", n_fine, 0.16, 0.92, x=-350, y=450)
    c = b.vscale(c, pf, -150, 200)
    bs = b.principled(300, 100)
    b.link(c, bs.inputs["Base Color"])
    bs.inputs["Roughness"].default_value = 0.72
    bs.inputs["Specular IOR Level"].default_value = 0.4
    tr = b.n("ShaderNodeBsdfTranslucent", 300, -250)
    tc = b.vscale(c, 1.2, 100, -250)
    b.link(tc, tr.inputs["Color"])
    mx = b.n("ShaderNodeMixShader", 600, 0)
    mx.inputs[0].default_value = 0.22
    b.link(bs.outputs["BSDF"], mx.inputs[1]); b.link(tr.outputs["BSDF"], mx.inputs[2])
    b.out(mx.outputs["Shader"], 850)


def build_flap_back(m):
    b = B(m)
    tc = b.n("ShaderNodeTexCoord", -900, 0)
    n1 = b.noise(tc.outputs["Object"], 14.0, 3.0, 0.6, -700, 100)
    n2 = b.noise(tc.outputs["Object"], 260.0, 2.0, 0.5, -700, -100)
    col = b.ramp(n1, [(0.35, (0.150, 0.118, 0.062, 1.0)), (0.7, (0.230, 0.185, 0.100, 1.0))], -450, 100)
    col = b.vscale(col, b.math("MULTIPLY_ADD", n2, 0.25, 0.88, x=-450, y=-100), -250, 100)
    bs = b.principled(0, 100)
    b.link(col, bs.inputs["Base Color"])
    bs.inputs["Roughness"].default_value = 0.88
    tr = b.n("ShaderNodeBsdfTranslucent", 0, -250)
    b.link(col, tr.inputs["Color"])
    mx = b.n("ShaderNodeMixShader", 300, 0)
    mx.inputs[0].default_value = 0.3
    b.link(bs.outputs["BSDF"], mx.inputs[1]); b.link(tr.outputs["BSDF"], mx.inputs[2])
    b.out(mx.outputs["Shader"], 550)


# ------------------------------------------------------------------------------------------------ generic materials
def _box_vec(b, scale, rot=(0, 0, 0)):
    tc = b.n("ShaderNodeTexCoord", -1300, 0)
    mp = b.n("ShaderNodeMapping", -1100, 0)
    mp.inputs["Scale"].default_value = (scale, scale, scale)
    mp.inputs["Rotation"].default_value = rot
    b.link(tc.outputs["Object"], mp.inputs["Vector"])
    return tc.outputs["Object"], mp.outputs["Vector"]


def build_plaster(m):
    b = B(m)
    obj, vec = _box_vec(b, 1.0 / 1.2)
    sc = _scan("plaster_grey_04")
    n_mid = b.noise(obj, 3.0, 4.0, 0.55, -800, 700)
    n_f = b.noise(obj, 220.0, 2.0, 0.5, -800, 900)
    if "diff" in sc:
        td = b.img(sc["diff"], "sRGB", "Linear", ext="REPEAT", x=-800, y=300, proj="BOX")
        b.link(vec, td.inputs["Vector"])
        lum = b.n("ShaderNodeRGBToBW", -550, 300)
        b.link(td.outputs["Color"], lum.inputs["Color"])
        mod = b.math("MULTIPLY_ADD", lum.outputs["Val"], 1.2, 0.35, x=-350, y=300)     # scan luminance as detail
    else:
        mod = 1.0
    base = b.mixc(b.math("MULTIPLY_ADD", n_mid, 0.9, -0.1, x=-350, y=600, clamp=True), (0.150, 0.158, 0.150), (0.115, 0.100, 0.082), x=-150, y=500)
    base = b.vscale(base, b.math("MULTIPLY_ADD", n_f, 0.2, 0.9, x=-150, y=800), 50, 500)
    if not isinstance(mod, float):
        base = b.vscale(base, mod, 250, 450)
    bs = b.principled(600, 0)
    b.link(base, bs.inputs["Base Color"])
    bs.inputs["Roughness"].default_value = 0.94
    bs.inputs["Specular IOR Level"].default_value = 0.3
    if "nor_gl" in sc:
        tn = b.img(sc["nor_gl"], "Non-Color", "Linear", ext="REPEAT", x=-800, y=-100, proj="BOX")
        b.link(vec, tn.inputs["Vector"])
        nm = b.n("ShaderNodeNormalMap", -450, -100)
        nm.inputs["Strength"].default_value = 0.8
        b.link(tn.outputs["Color"], nm.inputs["Color"])
        b.link(nm.outputs["Normal"], bs.inputs["Normal"])
    b.out(bs.outputs["BSDF"], 900)


def build_brick(m):
    b = B(m)
    obj, vec = _box_vec(b, 1.0 / 0.9)
    sc = _scan("dark_brick_wall")
    n_mid = b.noise(obj, 4.0, 4.0, 0.55, -800, 700)
    if "diff" in sc:
        td = b.img(sc["diff"], "sRGB", "Linear", ext="REPEAT", x=-800, y=300, proj="BOX")
        b.link(vec, td.inputs["Vector"])
        col = b.vscale(td.outputs["Color"], 0.55, -500, 300)                     # soot / dust darkening
        col = b.vscale(col, b.math("MULTIPLY_ADD", n_mid, 0.5, 0.75, x=-500, y=600), -250, 300)
    else:
        col = b.mixc(0.5, (0.060, 0.040, 0.034), (0.105, 0.100, 0.090), -300, 300)
    bs = b.principled(600, 0)
    b.link(col, bs.inputs["Base Color"])
    bs.inputs["Roughness"].default_value = 0.93
    bs.inputs["Specular IOR Level"].default_value = 0.3
    if "nor_gl" in sc:
        tn = b.img(sc["nor_gl"], "Non-Color", "Linear", ext="REPEAT", x=-800, y=-100, proj="BOX")
        b.link(vec, tn.inputs["Vector"])
        nm = b.n("ShaderNodeNormalMap", -450, -100)
        nm.inputs["Strength"].default_value = 1.2
        b.link(tn.outputs["Color"], nm.inputs["Color"])
        b.link(nm.outputs["Normal"], bs.inputs["Normal"])
    if "rough" in sc:
        tr_ = b.img(sc["rough"], "Non-Color", "Linear", ext="REPEAT", x=-800, y=-450, proj="BOX")
        b.link(vec, tr_.inputs["Vector"])
        b.link(tr_.outputs["Color"], bs.inputs["Roughness"])
    b.out(bs.outputs["BSDF"], 900)


def build_paper_generic(m):
    p = os.path.join(ASSET, "paper_tile.png")
    if not os.path.exists(p):
        return _fallback(m, (0.011, 0.030, 0.021), 0.85)
    b = B(m)
    obj, vec = _box_vec(b, 1.0)                                                  # tile = 1 m
    t = b.img(p, "sRGB", "Linear", ext="REPEAT", x=-700, y=200, proj="BOX", blend=0.15)
    b.link(vec, t.inputs["Vector"])
    n_f = b.noise(obj, 700.0, 2.0, 0.55, -700, 600)
    n_m = b.noise(obj, 2.2, 3.0, 0.55, -700, 800)
    c = b.vscale(t.outputs["Color"], 1.0 / ALB, -450, 200)
    c = b.vscale(c, b.math("MULTIPLY_ADD", n_f, 0.16, 0.92, x=-450, y=600), -250, 200)
    c = b.vscale(c, b.math("MULTIPLY_ADD", n_m, 0.7, 0.65, x=-450, y=800), -50, 200)
    bs = b.principled(300, 0)
    b.link(c, bs.inputs["Base Color"])
    bs.inputs["Roughness"].default_value = 0.76
    bs.inputs["Specular IOR Level"].default_value = 0.35
    b.out(bs.outputs["BSDF"], 600)


# ------------------------------------------------------------------------------------------------ registration
def _reg_wall(w):
    @RM.register(f"walls_{w}")
    def _bw(m, w=w):
        build_wall(m, w)

    @RM.register(f"walls_flap_{w}")
    def _bf(m, w=w):
        build_flap(m, w)


for _w in "DFWR":
    _reg_wall(_w)


@RM.register("walls_flap_back")
def _flap_back(m):
    build_flap_back(m)


@RM.register("plaster_exposed")
def _plaster(m):
    build_plaster(m)


@RM.register("brick_exposed")
def _brick(m):
    build_brick(m)


@RM.register("wallpaper_damask")
def _paper(m):
    build_paper_generic(m)
