"""rbm_wood.py - wood + glass shader library for the XIII Room (v4).  Owner: material agent "wood".

Catalog names built here
    wood_walnut_varnished(_h)  wood_ebony_black  wood_oak_aged(_h)  wood_pine_plain(_h)  wood_dark_painted(_h)
    glass_clear  glass_window_dusty  glass_shard_broken  mirror_tarnished

Conventions
  * Every shader works from OBJECT coordinates only (no UVs).  Grain runs along local Z for the plain names and along
    local X for the _h names ("grain space" = (u, v, w) with w along the grain).
  * Real wood fibre / pore detail comes from Poly Haven veneer scans (CC0) packed into data textures in
    assets/mat_wood/pack_*.png (R tone, G roughness, B relief; grain along image U) and sampled tri-planar in grain space.
    Everything else (patina, cracked varnish, edge wear, crevice dirt, dust, scratches) is procedural and in metres.
  * A per-object random number (Object Info) shifts the pattern and the tint, so identical chairs differ.
"""
import bpy, os, math
import rb_materials as RM

HERE = os.path.dirname(os.path.abspath(__file__))
TEXDIR = os.path.join(HERE, "assets", "mat_wood")


# ======================================================================================== node builder helper
class NB:
    """Tiny helper around a node tree.  Methods return OUTPUT sockets; inputs accept sockets or constants."""

    def __init__(self, nt):
        self.nt = nt
        self.nodes = nt.nodes
        self.links = nt.links
        self.frames = {}

    # -- plumbing
    def node(self, idname, label=None, **props):
        n = self.nodes.new(idname)
        for k, v in props.items():
            setattr(n, k, v)
        if label:
            n.label = label
        return n

    def set(self, sock, v):
        if v is None:
            return
        if isinstance(v, bpy.types.NodeSocket):
            self.links.new(v, sock)
            return
        dv = sock.default_value
        try:
            n = len(dv)
        except TypeError:
            sock.default_value = float(v) if not isinstance(v, bool) else v
            return
        v = tuple(float(c) for c in (v if hasattr(v, "__len__") else (v,) * n))
        if len(v) < n:
            v = v + (1.0,) * (n - len(v))
        sock.default_value = v[:n]

    # -- scalar / vector math
    def math(self, op, a, b=None, c=None, clamp=False):
        n = self.node("ShaderNodeMath", operation=op, use_clamp=clamp)
        self.set(n.inputs[0], a)
        if b is not None:
            self.set(n.inputs[1], b)
        if c is not None:
            self.set(n.inputs[2], c)
        return n.outputs[0]

    def vmath(self, op, a, b=None, c=None):
        n = self.node("ShaderNodeVectorMath", operation=op)
        self.set(n.inputs[0], a)
        if b is not None:
            self.set(n.inputs[1], b)
        if c is not None:
            self.set(n.inputs[2], c)
        return n.outputs[1] if op in ("DOT_PRODUCT", "LENGTH", "DISTANCE") else n.outputs[0]

    def sep(self, v):
        n = self.node("ShaderNodeSeparateXYZ")
        self.set(n.inputs[0], v)
        return n.outputs[0], n.outputs[1], n.outputs[2]

    def comb(self, x, y, z):
        n = self.node("ShaderNodeCombineXYZ")
        self.set(n.inputs[0], x)
        self.set(n.inputs[1], y)
        self.set(n.inputs[2], z)
        return n.outputs[0]

    def mapping(self, vec, scale=(1, 1, 1), loc=(0, 0, 0), rot=(0, 0, 0)):
        n = self.node("ShaderNodeMapping", vector_type="POINT")
        self.set(n.inputs[0], vec)
        self.set(n.inputs["Location"], loc)
        self.set(n.inputs["Rotation"], rot)
        self.set(n.inputs["Scale"], scale)
        return n.outputs[0]

    def mix(self, fac, a, b, kind="RGBA", blend="MIX", clamp=True):
        n = self.node("ShaderNodeMix", data_type=kind, blend_type=blend, clamp_factor=clamp)
        ia, ib, io = {"FLOAT": (2, 3, 0), "VECTOR": (4, 5, 1), "RGBA": (6, 7, 2)}[kind]
        self.set(n.inputs[0], fac)
        self.set(n.inputs[ia], a)
        self.set(n.inputs[ib], b)
        return n.outputs[io]

    def scale(self, vec, f):
        """vector / colour * float (socket or constant)"""
        n = self.node("ShaderNodeVectorMath", operation="SCALE")
        self.set(n.inputs[0], vec)
        self.set(n.inputs[3], f)
        return n.outputs[0]

    def maprange(self, v, a0, a1, b0=0.0, b1=1.0, interp="LINEAR", clamp=True):
        n = self.node("ShaderNodeMapRange", data_type="FLOAT", interpolation_type=interp, clamp=clamp)
        self.set(n.inputs[0], v)
        self.set(n.inputs[1], a0)
        self.set(n.inputs[2], a1)
        self.set(n.inputs[3], b0)
        self.set(n.inputs[4], b1)
        return n.outputs[0]

    def smooth(self, v, a0, a1):
        return self.maprange(v, a0, a1, 0.0, 1.0, "SMOOTHSTEP", True)

    def ramp(self, fac, stops, interp="LINEAR"):
        n = self.node("ShaderNodeValToRGB")
        n.color_ramp.interpolation = interp
        els = n.color_ramp.elements
        while len(els) > 2:
            els.remove(els[-1])
        els[0].position, els[0].color = stops[0][0], (*stops[0][1], 1.0)
        els[1].position, els[1].color = stops[-1][0], (*stops[-1][1], 1.0)
        for p, c in stops[1:-1]:
            e = els.new(p)
            e.color = (*c, 1.0)
        self.set(n.inputs[0], fac)
        return n.outputs[0]

    def curve_ramp(self, fac, pts):
        """float -> float through a ColorRamp (r channel); pts = [(pos, value), ...]"""
        n = self.node("ShaderNodeValToRGB")
        els = n.color_ramp.elements
        while len(els) > 2:
            els.remove(els[-1])
        els[0].position, els[0].color = pts[0][0], (pts[0][1],) * 3 + (1.0,)
        els[1].position, els[1].color = pts[-1][0], (pts[-1][1],) * 3 + (1.0,)
        for p, v in pts[1:-1]:
            e = els.new(p)
            e.color = (v, v, v, 1.0)
        self.set(n.inputs[0], fac)
        return n.outputs[0]

    # -- procedural textures
    def noise(self, vec, scale=1.0, detail=2.0, rough=0.5, dist=0.0, lac=2.0, w=0.0, ntype="FBM"):
        n = self.node("ShaderNodeTexNoise", noise_dimensions="4D" if w else "3D", noise_type=ntype, normalize=True)
        self.set(n.inputs["Vector"], vec)
        self.set(n.inputs["Scale"], scale)
        self.set(n.inputs["Detail"], detail)
        self.set(n.inputs["Roughness"], rough)
        self.set(n.inputs["Distortion"], dist)
        self.set(n.inputs["Lacunarity"], lac)
        if w:
            self.set(n.inputs["W"], w)
        return n.outputs["Fac"]

    def noise_vec(self, vec, scale=1.0, detail=2.0, rough=0.5, dist=0.0):
        n = self.node("ShaderNodeTexNoise", noise_dimensions="3D", noise_type="FBM", normalize=True)
        self.set(n.inputs["Vector"], vec)
        self.set(n.inputs["Scale"], scale)
        self.set(n.inputs["Detail"], detail)
        self.set(n.inputs["Roughness"], rough)
        self.set(n.inputs["Distortion"], dist)
        return n.outputs["Color"]

    def voronoi(self, vec, scale=1.0, feature="DISTANCE_TO_EDGE", rand=1.0, out="Distance", metric="EUCLIDEAN", smooth=1.0):
        n = self.node("ShaderNodeTexVoronoi", voronoi_dimensions="3D", feature=feature, distance=metric)
        self.set(n.inputs["Vector"], vec)
        self.set(n.inputs["Scale"], scale)
        self.set(n.inputs["Randomness"], rand)
        if feature == "SMOOTH_F1":
            self.set(n.inputs["Smoothness"], smooth)
        return n.outputs[out]

    # -- shading helpers
    def principled(self, **inputs):
        n = self.node("ShaderNodeBsdfPrincipled")
        for k, v in inputs.items():
            self.set(n.inputs[k.replace("_", " ")], v)
        return n

    def autolayout(self, dx=250, dy=190):
        """Left-to-right layout by dependency depth (keeps the tree readable in the node editor)."""
        depth = {}
        nodes = list(self.nodes)

        def d(n):
            if n.name in depth:
                return depth[n.name]
            depth[n.name] = 0
            best = 0
            for i in n.inputs:
                for l in i.links:
                    best = max(best, d(l.from_node) + 1)
            depth[n.name] = best
            return best

        for n in nodes:
            d(n)
        cols = {}
        for n in nodes:
            cols.setdefault(depth[n.name], []).append(n)
        for c, ns in cols.items():
            for r, n in enumerate(ns):
                n.location = (c * dx, -r * dy)


# ======================================================================================== shared building blocks
def _image(path):
    img = bpy.data.images.load(path, check_existing=True)
    img.colorspace_settings.name = "Non-Color"
    return img


def grain_space(nb, axis):
    """Returns (Pg, (nu, nv, nw), rnd): grain-space position (u, v, w=along grain), object-space normal components, object random."""
    tc = nb.node("ShaderNodeTexCoord")
    oi = nb.node("ShaderNodeObjectInfo")
    rnd = oi.outputs["Random"]
    off = nb.comb(nb.math("MULTIPLY", rnd, 23.17), nb.math("MULTIPLY", rnd, 11.41), nb.math("MULTIPLY", rnd, 7.93))
    P = nb.vmath("ADD", tc.outputs["Object"], off)
    x, y, z = nb.sep(P)
    nx, ny, nz = nb.sep(tc.outputs["Normal"])
    if axis == "Z":
        uvw, nuvw = (x, y, z), (nx, ny, nz)
    else:                       # grain along local X: cyclic permutation (proper rotation)
        uvw, nuvw = (y, z, x), (ny, nz, nx)
    return nb.comb(*uvw), nuvw, rnd


def tri_pack(nb, Pg, nuvw, pack, tile_along, tile_across, warp=0.12):
    """Tri-planar sample of a packed wood data texture in grain space.  Returns (tone, rough, relief) float sockets.
    Image U runs along the grain.  tile_* = metres per image repeat."""
    path = os.path.join(TEXDIR, f"pack_{pack}.png")
    if not os.path.exists(path):                       # robustness: procedural stand-in (streaky noise) if the scan pack is absent
        st = nb.mapping(Pg, scale=(260.0, 260.0, 14.0))
        f1 = nb.noise(st, 1.0, 5.0, 0.6, 0.2)
        f2 = nb.noise(nb.mapping(Pg, scale=(30.0, 30.0, 3.0)), 1.0, 3.0, 0.5, 0.3)
        return nb.maprange(f2, 0.3, 0.7), nb.maprange(f1, 0.3, 0.7), nb.maprange(f1, 0.2, 0.8)
    img = _image(path)
    # gentle domain warp breaks the visible repetition (and bends the grain slightly like real wood)
    wv = nb.noise_vec(nb.mapping(Pg, scale=(0.9, 0.9, 0.35)), 1.0, 2.0, 0.5, 0.0)
    wv = nb.vmath("SUBTRACT", wv, (0.5, 0.5, 0.5))
    Pw = nb.vmath("ADD", Pg, nb.vmath("MULTIPLY", wv, (warp, warp, warp * 3.0)))
    u, v, w = nb.sep(Pw)
    inv_a, inv_c = 1.0 / tile_along, 1.0 / tile_across
    ua, ub = nb.math("MULTIPLY", w, inv_a), nb.math("MULTIPLY", v, inv_c)
    uc = nb.math("MULTIPLY", u, inv_c)
    ucA = nb.comb(ua, ub, 0.0)                                   # plane normal along u
    ucB = nb.comb(ua, nb.math("MULTIPLY", u, inv_c), 0.0)        # plane normal along v
    ucC = nb.comb(nb.math("MULTIPLY", u, inv_a), nb.math("MULTIPLY", v, inv_c), 0.0)   # end-grain face
    imgs = []
    for vec in (ucA, ucB, ucC):
        t = nb.node("ShaderNodeTexImage", interpolation="Cubic", extension="REPEAT", projection="FLAT")
        t.image = img
        nb.set(t.inputs["Vector"], vec)
        s = nb.node("ShaderNodeSeparateColor", mode="RGB")
        nb.links.new(t.outputs["Color"], s.inputs[0])
        imgs.append(s)
    nu, nv, nw = nuvw
    a = nb.math("POWER", nb.math("ABSOLUTE", nu), 4.0)
    b = nb.math("POWER", nb.math("ABSOLUTE", nv), 4.0)
    c = nb.math("POWER", nb.math("ABSOLUTE", nw), 4.0)
    sab = nb.math("MAXIMUM", nb.math("ADD", a, b), 1e-5)
    fab = nb.math("DIVIDE", b, sab)                            # 0 -> plane A, 1 -> plane B
    fc = nb.math("DIVIDE", c, nb.math("ADD", sab, c))          # 0 -> side grain, 1 -> end face
    res = []
    for ch in range(3):
        ab = nb.mix(fab, imgs[0].outputs[ch], imgs[1].outputs[ch], "FLOAT")
        res.append(nb.mix(fc, ab, imgs[2].outputs[ch], "FLOAT"))
    return res


def edge_masks(nb, edge_dist=0.0035, soft_dist=0.014, cav_dist=0.035, samples_e=4, samples_c=6):
    """(convex edge wear mask, wide soft rounding mask, crevice/contact dirt mask) from Ambient Occlusion nodes."""
    ao_in = nb.node("ShaderNodeAmbientOcclusion", inside=True, only_local=True, samples=samples_e)
    nb.set(ao_in.inputs["Distance"], edge_dist)
    ao_soft = nb.node("ShaderNodeAmbientOcclusion", inside=True, only_local=True, samples=3)
    nb.set(ao_soft.inputs["Distance"], soft_dist)
    ao_out = nb.node("ShaderNodeAmbientOcclusion", inside=False, only_local=False, samples=samples_c)
    nb.set(ao_out.inputs["Distance"], cav_dist)
    edge = nb.math("SUBTRACT", 1.0, ao_in.outputs["AO"], clamp=True)
    soft = nb.math("SUBTRACT", 1.0, ao_soft.outputs["AO"], clamp=True)
    cav = nb.math("SUBTRACT", 1.0, ao_out.outputs["AO"], clamp=True)
    return edge, soft, cav


def dust_mask(nb, noise_p, amount, coverage_lo=0.55, coverage_hi=0.9):
    """Dust settles on up-facing surfaces (world normal z), patchy."""
    g = nb.node("ShaderNodeNewGeometry")
    nz = nb.sep(g.outputs["Normal"])[2]
    up = nb.smooth(nz, coverage_lo, coverage_hi)
    patch = nb.maprange(nb.noise(noise_p, 14.0, 4.0, 0.6), 0.30, 0.62, 0.35, 1.0)
    return nb.math("MULTIPLY", nb.math("MULTIPLY", up, patch), amount, clamp=True)


def crack_net(nb, Pg, scale, aniso, width, warp=0.004, seed=0.0):
    """Cracked-varnish network: thin lines (0..1, 1 on the crack) from Voronoi distance-to-edge.
    scale = cells per metre across the grain, aniso = how much longer the cells are along the grain."""
    wv = nb.noise_vec(nb.mapping(Pg, scale=(1, 1, 1), loc=(seed, seed * 0.7, seed * 1.3)), 55.0, 2.0, 0.5, 0.0)
    wv = nb.vmath("SUBTRACT", wv, (0.5, 0.5, 0.5))
    Pw = nb.vmath("ADD", Pg, nb.scale(wv, warp * 2.0))
    Pc = nb.mapping(Pw, scale=(1.0, 1.0, 1.0 / aniso), loc=(seed, seed * 0.3, 0.0))
    d = nb.voronoi(Pc, scale, "DISTANCE_TO_EDGE", 1.0, "Distance")
    return nb.math("SUBTRACT", 1.0, nb.smooth(d, 0.0, width), clamp=True)


# ======================================================================================== wood parameter sets
# colours are LINEAR rgb.  ramp = intact finish colour by grain tone, bare = wood where the finish is worn away.
DEFAULTS = dict(
    pack="walnut", tile=(2.4, 1.6), tone_gain=0.75, tone_bias=0.5, base_gain=1.0,
    ramp=[(0.0, (0.0070, 0.0050, 0.0037)), (0.5, (0.026, 0.0185, 0.0135)), (1.0, (0.060, 0.043, 0.031))],
    bare=[(0.0, (0.045, 0.030, 0.020)), (0.5, (0.095, 0.063, 0.040)), (1.0, (0.170, 0.115, 0.075))],
    var_amp=0.35, blotch=0.75, aniso=3.0, pore_dark=0.35, fib_amp=0.35, rough=(0.30, 0.55), bare_rough=0.32,
    coat=1.0, coat_rough=(0.07, 0.26), coat_tint=(0.90, 0.80, 0.66), layer_t=0.35,
    loss=0.8, loss_thr=(0.72, 0.76), crack=0.85, crack_scale=120.0, crack_aniso=2.2, crack_w=0.022, scratch=0.5,
    wear=1.0, dirt=0.85, dust=0.22, dust_col=(0.065, 0.068, 0.072),
)

WOODS = {
    "walnut_varnished": dict(DEFAULTS),
    "ebony_black": dict(
        DEFAULTS, pack="flame", tile=(1.8, 1.2), tone_gain=0.9, base_gain=1.0,
        ramp=[(0.0, (0.0011, 0.0010, 0.0009)), (0.5, (0.0040, 0.0035, 0.0031)), (1.0, (0.011, 0.0095, 0.0083))],
        bare=[(0.0, (0.025, 0.019, 0.014)), (0.5, (0.060, 0.044, 0.031)), (1.0, (0.115, 0.085, 0.060))],
        var_amp=0.25, blotch=0.35, pore_dark=0.2, fib_amp=0.25, rough=(0.34, 0.55), bare_rough=0.30,
        coat=0.85, coat_rough=(0.08, 0.30), coat_tint=(0.92, 0.92, 0.92), loss=0.35, crack=0.6, crack_scale=150.0,
        scratch=0.9, wear=0.9, dirt=0.7, dust=0.38,
    ),
    "oak_aged": dict(
        DEFAULTS, pack="oak", tile=(2.6, 1.9), tone_gain=0.8, base_gain=1.0, aniso=3.5,
        ramp=[(0.0, (0.009, 0.0065, 0.0045)), (0.5, (0.030, 0.0215, 0.0150)), (1.0, (0.075, 0.055, 0.038))],
        bare=[(0.05, (0.050, 0.036, 0.024)), (0.5, (0.115, 0.082, 0.055)), (1.0, (0.210, 0.155, 0.105))],
        var_amp=0.35, blotch=0.6, pore_dark=0.75, fib_amp=0.9, rough=(0.50, 0.80), bare_rough=0.55,
        coat=0.22, coat_rough=(0.30, 0.55), coat_tint=(0.88, 0.78, 0.62), layer_t=0.15,
        loss=0.25, crack=0.55, crack_scale=70.0, crack_aniso=9.0, crack_w=0.03, scratch=0.5,
        wear=0.9, dirt=1.0, dust=0.50, dust_col=(0.075, 0.077, 0.078),
    ),
    "pine_plain": dict(
        DEFAULTS, pack="open", tile=(1.5, 1.1), tone_gain=0.85, base_gain=0.55, aniso=4.0,
        ramp=[(0.0, (0.050, 0.036, 0.022)), (0.5, (0.120, 0.085, 0.052)), (1.0, (0.230, 0.170, 0.110))],
        bare=[(0.0, (0.100, 0.070, 0.043)), (0.5, (0.200, 0.140, 0.090)), (1.0, (0.330, 0.240, 0.160))],
        var_amp=0.4, blotch=0.95, pore_dark=0.55, fib_amp=0.85, rough=(0.55, 0.85), bare_rough=0.5,
        coat=0.0, coat_rough=(0.35, 0.6), coat_tint=(0.9, 0.8, 0.6), layer_t=0.0,
        loss=0.0, crack=0.45, crack_scale=55.0, crack_aniso=10.0, crack_w=0.035, scratch=0.7,
        wear=1.0, dirt=1.3, dust=0.55, dust_col=(0.080, 0.080, 0.078),
    ),
    "dark_painted": dict(
        DEFAULTS, pack="dark", tile=(1.6, 1.2), tone_gain=0.25, base_gain=1.0, aniso=4.0,
        ramp=[(0.0, (0.021, 0.025, 0.0235)), (0.5, (0.030, 0.034, 0.032)), (1.0, (0.041, 0.045, 0.043))],
        bare=[(0.0, (0.040, 0.033, 0.026)), (0.5, (0.090, 0.073, 0.056)), (1.0, (0.170, 0.140, 0.105))],
        var_amp=0.30, blotch=0.5, pore_dark=0.1, fib_amp=0.2, rough=(0.40, 0.60), bare_rough=0.6,
        coat=0.22, coat_rough=(0.12, 0.35), coat_tint=(0.95, 0.95, 0.95), layer_t=0.9,
        loss=0.55, loss_thr=(0.74, 0.77), crack=0.8, crack_scale=95.0, crack_aniso=4.0, crack_w=0.03, scratch=0.8,
        wear=1.3, dirt=0.9, dust=0.40, dust_col=(0.070, 0.074, 0.076),
    ),
}


# ======================================================================================== generic wood shader
def build_wood(m, S, axis):
    nt = m.node_tree
    nt.nodes.clear()
    nb = NB(nt)
    out = nb.node("ShaderNodeOutputMaterial")

    Pg, nuvw, rnd = grain_space(nb, axis)

    # ---- real fibre / pore data from the scan pack
    tone, rgh, rel = tri_pack(nb, Pg, nuvw, S["pack"], S["tile"][0], S["tile"][1])
    tone_g = nb.math("ADD", nb.math("MULTIPLY", nb.math("SUBTRACT", tone, 0.5), S["tone_gain"]), S["tone_bias"], clamp=True)

    # ---- patina field (large scale blotches, stretched along the grain)
    Pa = nb.mapping(Pg, scale=(1.0, 1.0, 1.0 / S["aniso"]), loc=(3.1, 1.7, 0.0))
    n_big = nb.noise(Pa, 2.2, 4.0, 0.55, 0.45)
    n_mid = nb.noise(Pa, 8.5, 3.0, 0.55, 0.25)
    n_fine = nb.noise(Pa, 36.0, 3.0, 0.6, 0.1)
    pat = nb.math("ADD", nb.math("ADD", nb.math("MULTIPLY", n_big, 0.5), nb.math("MULTIPLY", n_mid, 0.32)), nb.math("MULTIPLY", n_fine, 0.18))
    blot = nb.maprange(pat, 0.30, 0.70, 0.0, 1.0)                       # 0 thick dark varnish .. 1 thin / worn
    dark_patch = nb.smooth(blot, 0.50, 0.15)
    light_patch = nb.smooth(blot, 0.55, 0.85)

    # ---- masks
    edge_ao, edge_soft, cav = edge_masks(nb)
    edge = nb.smooth(nb.math("ADD", edge_ao, nb.math("MULTIPLY", nb.math("SUBTRACT", n_fine, 0.5), 0.9)), 0.14, 0.42)
    edge = nb.math("MULTIPLY", edge, S["wear"], clamp=True)
    loss = nb.smooth(nb.math("ADD", blot, nb.math("MULTIPLY", nb.math("SUBTRACT", n_fine, 0.5), 0.3)), S["loss_thr"][0], S["loss_thr"][1])
    loss = nb.math("MULTIPLY", loss, S["loss"], clamp=True)
    bare = nb.math("MAXIMUM", edge, loss)
    dust = dust_mask(nb, Pg, S["dust"])

    crack_cov = nb.smooth(nb.noise(Pa, 3.0, 2.0, 0.5, 0.2), 0.44, 0.56)
    crack_cov = nb.math("MULTIPLY", crack_cov, nb.smooth(nb.noise(Pg, 40.0, 2.0, 0.5, 0.3), 0.36, 0.5))
    crack = nb.math("MULTIPLY", crack_net(nb, Pg, S["crack_scale"], S["crack_aniso"], S["crack_w"], seed=2.0),
                    nb.math("MULTIPLY", crack_cov, S["crack"]), clamp=True)
    crack = nb.math("MULTIPLY", crack, nb.math("SUBTRACT", 1.0, bare))
    fine_crack = crack_net(nb, Pg, S["crack_scale"] * 4.5, 2.0, S["crack_w"] * 1.2, seed=7.0)
    scr = crack_net(nb, Pg, 260.0, 30.0, 0.03, warp=0.002, seed=11.0)
    scr = nb.math("MULTIPLY", scr, nb.math("MULTIPLY", nb.smooth(nb.noise(Pa, 7.0, 2.0, 0.5, 0.1), 0.5, 0.62), S["scratch"]), clamp=True)

    # ---- colour
    aged = nb.scale(nb.ramp(tone_g, S["ramp"]), S["base_gain"])
    bare_c = nb.ramp(tone_g, S["bare"])
    val = nb.math("ADD", 1.0, nb.math("ADD", nb.math("MULTIPLY", nb.math("SUBTRACT", n_big, 0.5), S["var_amp"] * 2.0),
                                          nb.math("MULTIPLY", nb.math("SUBTRACT", rnd, 0.5), 0.35)))
    aged = nb.scale(aged, val)
    aged = nb.scale(aged, nb.math("SUBTRACT", 1.0, nb.math("MULTIPLY", dark_patch, 0.55 * S["blotch"])))
    aged = nb.scale(aged, nb.math("ADD", 1.0, nb.math("MULTIPLY", light_patch, 0.9 * S["blotch"])))
    patch2 = nb.smooth(nb.noise(Pa, 13.0, 3.0, 0.6, 0.7), 0.47, 0.52)                 # crisp-edged scuffed patches
    aged = nb.scale(aged, nb.math("ADD", 1.0, nb.math("MULTIPLY", patch2, 0.55 * S["blotch"])))
    aged = nb.scale(aged, nb.math("ADD", 1.0, nb.math("MULTIPLY", nb.smooth(edge_soft, 0.05, 0.5), 0.9 * S["wear"])))   # hand-rubbed rounding
    pore = nb.smooth(nb.math("SUBTRACT", 0.5, rel), 0.05, 0.30)
    aged = nb.scale(aged, nb.math("SUBTRACT", 1.0, nb.math("MULTIPLY", pore, S["pore_dark"])))
    col = nb.mix(bare, aged, nb.scale(bare_c, val))
    col = nb.mix(nb.math("MULTIPLY", crack, 0.9, clamp=True), col, (0.004, 0.0028, 0.002, 1.0))
    col = nb.mix(nb.math("MULTIPLY", cav, S["dirt"], clamp=True), col, nb.scale(col, 0.30))
    col = nb.mix(nb.math("MULTIPLY", dust, 0.8, clamp=True), col, S["dust_col"])

    # ---- roughness / coat
    r_base = nb.maprange(rgh, 0.0, 1.0, S["rough"][0], S["rough"][1])
    r = nb.mix(bare, r_base, S["bare_rough"], "FLOAT")
    r = nb.mix(dust, r, 0.88, "FLOAT")
    coat_w = nb.math("MULTIPLY", S["coat"], nb.math("SUBTRACT", 1.0, bare))
    coat_w = nb.math("MULTIPLY", coat_w, nb.math("SUBTRACT", 1.0, nb.math("MULTIPLY", crack, 0.7)))
    coat_w = nb.math("MULTIPLY", coat_w, nb.math("SUBTRACT", 1.0, nb.math("MULTIPLY", dust, 0.8)), clamp=True)
    coat_r = nb.maprange(blot, 0.0, 1.0, S["coat_rough"][0], S["coat_rough"][1])
    coat_r = nb.math("ADD", coat_r, nb.math("MULTIPLY", fine_crack, 0.12), clamp=True)

    # ---- relief
    h = nb.math("MULTIPLY", nb.math("SUBTRACT", rel, 0.5), S["fib_amp"])
    h = nb.math("SUBTRACT", h, nb.math("MULTIPLY", crack, 0.28))
    h = nb.math("SUBTRACT", h, nb.math("MULTIPLY", fine_crack, 0.10))
    h = nb.math("SUBTRACT", h, nb.math("MULTIPLY", scr, 0.5))
    h = nb.math("ADD", h, nb.math("MULTIPLY", nb.math("SUBTRACT", 1.0, bare), S["layer_t"]))     # finish stands proud of bare wood
    bump = nb.node("ShaderNodeBump")
    nb.set(bump.inputs["Distance"], 0.0012)
    nb.set(bump.inputs["Height"], h)
    hc = nb.math("SUBTRACT", nb.math("MULTIPLY", nb.math("SUBTRACT", n_mid, 0.5), 0.3), nb.math("MULTIPLY", crack, 0.18))
    bump_c = nb.node("ShaderNodeBump")
    nb.set(bump_c.inputs["Distance"], 0.0012)
    nb.set(bump_c.inputs["Height"], hc)

    bsdf = nb.principled()
    nb.set(bsdf.inputs["Base Color"], col)
    nb.set(bsdf.inputs["Roughness"], r)
    nb.set(bsdf.inputs["IOR"], 1.45)
    nb.set(bsdf.inputs["Normal"], bump.outputs["Normal"])
    nb.set(bsdf.inputs["Coat Weight"], coat_w)
    nb.set(bsdf.inputs["Coat Roughness"], coat_r)
    nb.set(bsdf.inputs["Coat Tint"], (*S["coat_tint"], 1.0))
    nb.set(bsdf.inputs["Coat Normal"], bump_c.outputs["Normal"])
    nb.set(bsdf.inputs["Sheen Weight"], nb.math("MULTIPLY", dust, 0.5))
    nb.set(bsdf.inputs["Sheen Roughness"], 0.6)
    nb.set(bsdf.inputs["Sheen Tint"], (0.7, 0.72, 0.8, 1.0))
    nb.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    nb.autolayout()
    m.diffuse_color = (*S["ramp"][1][1], 1.0)
    return m


@RM.register("wood_walnut_varnished")
def _walnut(m):
    build_wood(m, WOODS["walnut_varnished"], "Z")


@RM.register("wood_walnut_varnished_h")
def _walnut_h(m):
    build_wood(m, WOODS["walnut_varnished"], "X")


def _reg_wood(name, key, axis):
    @RM.register(name)
    def _b(m, _key=key, _axis=axis):
        build_wood(m, WOODS[_key], _axis)
    return _b


_reg_wood("wood_ebony_black", "ebony_black", "Z")
_reg_wood("wood_oak_aged", "oak_aged", "Z")
_reg_wood("wood_oak_aged_h", "oak_aged", "X")
_reg_wood("wood_pine_plain", "pine_plain", "Z")
_reg_wood("wood_pine_plain_h", "pine_plain", "X")
_reg_wood("wood_dark_painted", "dark_painted", "Z")
_reg_wood("wood_dark_painted_h", "dark_painted", "X")


# ======================================================================================== glass
def _shadow_trick(nb, real, tint=(0.90, 0.95, 0.93), fac_extra=None):
    """Camera / bounce rays see `real`; shadow rays see a tinted Transparent BSDF so moonlight passes through glass."""
    lp = nb.node("ShaderNodeLightPath")
    tr = nb.node("ShaderNodeBsdfTransparent")
    nb.set(tr.inputs["Color"], tint if not hasattr(tint, "node") else tint)
    mixn = nb.node("ShaderNodeMixShader")
    nb.links.new(lp.outputs["Is Shadow Ray"], mixn.inputs[0])
    nb.links.new(real, mixn.inputs[1])
    nb.links.new(tr.outputs["BSDF"], mixn.inputs[2])
    return mixn.outputs[0]


def _glass_dust(nb, dust_amt, rough_base, smudge_amt=0.05):
    """Common glass surface microstructure: (roughness, dust factor) from noise in object space."""
    tc = nb.node("ShaderNodeTexCoord")
    oi = nb.node("ShaderNodeObjectInfo")
    rnd = oi.outputs["Random"]
    off = nb.comb(nb.math("MULTIPLY", rnd, 17.3), nb.math("MULTIPLY", rnd, 9.1), nb.math("MULTIPLY", rnd, 5.7))
    P = nb.vmath("ADD", tc.outputs["Object"], off)
    smudge = nb.smooth(nb.noise(P, 22.0, 3.0, 0.55, 0.6), 0.45, 0.70)
    streak = nb.smooth(nb.noise(nb.mapping(P, scale=(1.0, 1.0, 0.25)), 60.0, 2.0, 0.5, 0.3), 0.55, 0.75)
    rough = nb.math("ADD", rough_base, nb.math("ADD", nb.math("MULTIPLY", smudge, smudge_amt), nb.math("MULTIPLY", streak, smudge_amt * 0.6)))
    g = nb.node("ShaderNodeNewGeometry")
    nz = nb.sep(g.outputs["Normal"])[2]
    up = nb.smooth(nz, 0.35, 0.95)
    specks = nb.smooth(nb.noise(P, 260.0, 1.0, 0.5, 0.0), 0.60, 0.68)
    patch = nb.smooth(nb.noise(P, 9.0, 3.0, 0.55, 0.4), 0.40, 0.65)
    dust = nb.math("MULTIPLY", nb.math("ADD", nb.math("MULTIPLY", up, patch), nb.math("MULTIPLY", specks, 0.35)), dust_amt, clamp=True)
    return rough, dust, P, rnd


@RM.register("glass_clear")
def _glass_clear(m):
    nt = m.node_tree
    nt.nodes.clear()
    nb = NB(nt)
    out = nb.node("ShaderNodeOutputMaterial")
    rough, dust, P, rnd = _glass_dust(nb, 0.55, 0.012, 0.055)
    gl = nb.node("ShaderNodeBsdfGlass", distribution="MULTI_GGX")
    nb.set(gl.inputs["Color"], (0.955, 0.985, 0.968, 1.0))
    nb.set(gl.inputs["Roughness"], rough)
    nb.set(gl.inputs["IOR"], 1.50)
    tl = nb.node("ShaderNodeBsdfTranslucent")
    nb.set(tl.inputs["Color"], (0.16, 0.165, 0.17, 1.0))
    real = nb.node("ShaderNodeMixShader")
    nb.links.new(nb.math("MULTIPLY", dust, 0.6, clamp=True), real.inputs[0])
    nb.links.new(gl.outputs["BSDF"], real.inputs[1])
    nb.links.new(tl.outputs["BSDF"], real.inputs[2])
    res = _shadow_trick(nb, real.outputs[0], (0.92, 0.965, 0.945))
    nb.links.new(res, out.inputs["Surface"])
    nb.autolayout()
    m.diffuse_color = (0.8, 0.9, 0.85, 0.3)


@RM.register("glass_window_dusty")
def _glass_window(m):
    """Old window pane: thin sheet (no refraction offset), dust film, grime at the edges / bottom, shadow rays pass."""
    nt = m.node_tree
    nt.nodes.clear()
    nb = NB(nt)
    out = nb.node("ShaderNodeOutputMaterial")
    rough, dust, P, rnd = _glass_dust(nb, 0.9, 0.012, 0.02)
    tc = nb.node("ShaderNodeTexCoord")
    gx, gy, gz = nb.sep(tc.outputs["Generated"])
    # grime collects towards the pane edges and the bottom, vertical run marks
    edge_d = nb.math("MINIMUM", nb.math("MINIMUM", gx, nb.math("SUBTRACT", 1.0, gx)), nb.math("MINIMUM", gy, nb.math("SUBTRACT", 1.0, gy)))
    grime_edge = nb.smooth(edge_d, 0.18, 0.0)
    grime_bot = nb.smooth(gz, 0.5, 0.0)
    runs = nb.smooth(nb.noise(nb.mapping(P, scale=(1.0, 1.0, 0.12)), 38.0, 2.0, 0.5, 0.2), 0.52, 0.72)
    cloud = nb.smooth(nb.noise(P, 5.0, 4.0, 0.6, 0.5), 0.35, 0.75)
    film = nb.math("ADD", nb.math("MULTIPLY", cloud, 0.55), nb.math("ADD", nb.math("MULTIPLY", grime_edge, 0.55), nb.math("ADD", nb.math("MULTIPLY", grime_bot, 0.35), nb.math("MULTIPLY", runs, 0.15))))
    film = nb.math("MULTIPLY", nb.math("ADD", film, dust), 0.20, clamp=True)         # 0 clean .. ~0.25 heavily dusty
    # surface: Principled thin-walled transmission (no bending) with roughness haze
    bs = nb.principled()
    nb.set(bs.inputs["Base Color"], (0.93, 0.975, 0.955, 1.0))
    nb.set(bs.inputs["Transmission Weight"], 1.0)
    nb.set(bs.inputs["Roughness"], nb.math("ADD", rough, nb.math("MULTIPLY", film, 0.12), clamp=True))
    nb.set(bs.inputs["IOR"], 1.52)
    nb.set(bs.inputs["Thin Wall"], True)
    bump = nb.node("ShaderNodeBump")
    nb.set(bump.inputs["Distance"], 0.0004)
    nb.set(bump.inputs["Height"], nb.noise(nb.mapping(P, scale=(1.0, 1.0, 1.0)), 7.0, 3.0, 0.5, 0.4))
    nb.set(bump.inputs["Strength"], 0.35)
    nb.set(bs.inputs["Normal"], bump.outputs["Normal"])
    tl = nb.node("ShaderNodeBsdfTranslucent")
    nb.set(tl.inputs["Color"], (0.20, 0.205, 0.21, 1.0))
    real = nb.node("ShaderNodeMixShader")
    nb.links.new(nb.math("MULTIPLY", film, 1.3, clamp=True), real.inputs[0])
    nb.links.new(bs.outputs["BSDF"], real.inputs[1])
    nb.links.new(tl.outputs["BSDF"], real.inputs[2])
    # shadow rays: tinted transparent, dimmed a little by the dust film
    lp = nb.node("ShaderNodeLightPath")
    tr = nb.node("ShaderNodeBsdfTransparent")
    nb.set(tr.inputs["Color"], nb.mix(nb.math("MULTIPLY", film, 1.8, clamp=True), (0.90, 0.94, 0.93, 1.0), (0.60, 0.62, 0.63, 1.0)))
    mx = nb.node("ShaderNodeMixShader")
    nb.links.new(lp.outputs["Is Shadow Ray"], mx.inputs[0])
    nb.links.new(real.outputs[0], mx.inputs[1])
    nb.links.new(tr.outputs["BSDF"], mx.inputs[2])
    nb.links.new(mx.outputs[0], out.inputs["Surface"])
    nb.autolayout()
    m.diffuse_color = (0.7, 0.8, 0.85, 0.3)


@RM.register("glass_shard_broken")
def _glass_shard(m):
    """Thin broken glass: straight-through transmission, frosted/milky patches, bright greenish rim on fracture edges."""
    nt = m.node_tree
    nt.nodes.clear()
    nb = NB(nt)
    out = nb.node("ShaderNodeOutputMaterial")
    rough, dust, P, rnd = _glass_dust(nb, 0.8, 0.03, 0.10)
    frost = nb.smooth(nb.noise(P, 38.0, 3.0, 0.55, 0.5), 0.42, 0.68)
    milk = nb.math("MULTIPLY", nb.math("ADD", 0.08, nb.math("MULTIPLY", rnd, 0.30)), nb.math("ADD", 0.4, nb.math("MULTIPLY", frost, 0.9)), clamp=True)
    # fracture edge mask from the Bevel node (normal deviates within ~0.8 mm of every edge)
    bev = nb.node("ShaderNodeBevel", samples=6)
    nb.set(bev.inputs["Radius"], 0.0009)
    g = nb.node("ShaderNodeNewGeometry")
    dot = nb.vmath("DOT_PRODUCT", bev.outputs["Normal"], g.outputs["Normal"])
    edge = nb.smooth(nb.math("SUBTRACT", 1.0, dot), 0.015, 0.20)
    thin = nb.principled()
    nb.set(thin.inputs["Base Color"], (0.93, 0.975, 0.955, 1.0))
    nb.set(thin.inputs["Transmission Weight"], 1.0)
    nb.set(thin.inputs["Roughness"], nb.math("ADD", rough, nb.math("MULTIPLY", frost, 0.22), clamp=True))
    nb.set(thin.inputs["IOR"], 1.52)
    nb.set(thin.inputs["Thin Wall"], True)
    rim = nb.principled()
    nb.set(rim.inputs["Base Color"], (0.70, 0.93, 0.80, 1.0))
    nb.set(rim.inputs["Transmission Weight"], 1.0)
    nb.set(rim.inputs["Roughness"], 0.35)
    nb.set(rim.inputs["IOR"], 1.52)
    tlw = nb.node("ShaderNodeBsdfTranslucent")
    nb.set(tlw.inputs["Color"], (0.60, 0.66, 0.64, 1.0))
    rim_mix = nb.node("ShaderNodeMixShader")
    nb.set(rim_mix.inputs[0], 0.45)
    nb.links.new(rim.outputs["BSDF"], rim_mix.inputs[1])
    nb.links.new(tlw.outputs["BSDF"], rim_mix.inputs[2])
    body = nb.node("ShaderNodeMixShader")           # clear sheet <-> milky scattering
    tl2 = nb.node("ShaderNodeBsdfTranslucent")
    nb.set(tl2.inputs["Color"], (0.50, 0.55, 0.56, 1.0))
    nb.links.new(milk, body.inputs[0])
    nb.links.new(thin.outputs["BSDF"], body.inputs[1])
    nb.links.new(tl2.outputs["BSDF"], body.inputs[2])
    real = nb.node("ShaderNodeMixShader")
    nb.links.new(edge, real.inputs[0])
    nb.links.new(body.outputs[0], real.inputs[1])
    nb.links.new(rim_mix.outputs[0], real.inputs[2])
    res = _shadow_trick(nb, real.outputs[0], (0.82, 0.90, 0.87))
    nb.links.new(res, out.inputs["Surface"])
    nb.autolayout()
    m.diffuse_color = (0.8, 0.95, 0.9, 0.3)


@RM.register("mirror_tarnished")
def _mirror(m):
    """Foxed antique mirror: silvering lost in brown clouds, spots and along the edges; faint glass front reflection."""
    nt = m.node_tree
    nt.nodes.clear()
    nb = NB(nt)
    out = nb.node("ShaderNodeOutputMaterial")
    tc = nb.node("ShaderNodeTexCoord")
    oi = nb.node("ShaderNodeObjectInfo")
    rnd = oi.outputs["Random"]
    off = nb.comb(nb.math("MULTIPLY", rnd, 13.7), nb.math("MULTIPLY", rnd, 8.3), nb.math("MULTIPLY", rnd, 4.9))
    P = nb.vmath("ADD", tc.outputs["Object"], off)
    gx, gy, gz = nb.sep(tc.outputs["Generated"])
    ed = nb.math("MINIMUM", nb.math("MINIMUM", gx, nb.math("SUBTRACT", 1.0, gx)), nb.math("MINIMUM", gz, nb.math("SUBTRACT", 1.0, gz)))
    wob = nb.noise(P, 12.0, 4.0, 0.6, 0.3)
    edge_decay = nb.smooth(nb.math("ADD", ed, nb.math("MULTIPLY", nb.math("SUBTRACT", wob, 0.5), 0.25)), 0.13, 0.015)
    # foxing spots: voronoi cells, only some of them active, fuzzy
    cell = nb.voronoi(P, 38.0, "F1", 1.0, "Distance")
    active = nb.smooth(nb.noise(P, 5.0, 2.0, 0.5, 0.0), 0.50, 0.62)
    spots = nb.math("MULTIPLY", nb.smooth(cell, 0.30, 0.05), active)
    cell2 = nb.voronoi(P, 150.0, "F1", 1.0, "Distance")
    spots2 = nb.math("MULTIPLY", nb.smooth(cell2, 0.28, 0.04), nb.smooth(nb.noise(P, 14.0, 3.0, 0.5, 0.4), 0.52, 0.66))
    cloud = nb.smooth(nb.noise(P, 4.0, 5.0, 0.62, 0.5), 0.48, 0.80)
    decay = nb.math("MAXIMUM", nb.math("MAXIMUM", spots, nb.math("MULTIPLY", spots2, 0.85)), nb.math("MAXIMUM", edge_decay, nb.math("MULTIPLY", cloud, 0.55)), clamp=True)
    silver = nb.mix(nb.math("MULTIPLY", cloud, 0.5), (0.58, 0.60, 0.585, 1.0), (0.38, 0.385, 0.37, 1.0))
    tarnish = nb.mix(nb.smooth(nb.noise(P, 22.0, 3.0, 0.5, 0.3), 0.4, 0.7), (0.050, 0.034, 0.022, 1.0), (0.010, 0.0075, 0.0055, 1.0))
    col = nb.mix(decay, silver, tarnish)
    metallic = nb.math("SUBTRACT", 1.0, nb.math("MULTIPLY", decay, 0.92), clamp=True)
    scr = crack_net(nb, P, 400.0, 18.0, 0.02, warp=0.0015, seed=3.0)
    dust_r = nb.noise(P, 18.0, 3.0, 0.5, 0.4)
    rough = nb.math("ADD", nb.math("ADD", 0.035, nb.math("MULTIPLY", decay, 0.30)), nb.math("MULTIPLY", dust_r, 0.05), clamp=True)
    bump = nb.node("ShaderNodeBump")
    nb.set(bump.inputs["Distance"], 0.0003)
    nb.set(bump.inputs["Height"], nb.math("SUBTRACT", nb.math("MULTIPLY", nb.noise(P, 6.0, 2.0, 0.5, 0.0), 0.3), nb.math("MULTIPLY", scr, 0.5)))
    bump.inputs["Strength"].default_value = 0.4
    bs = nb.principled()
    nb.set(bs.inputs["Base Color"], col)
    nb.set(bs.inputs["Metallic"], metallic)
    nb.set(bs.inputs["Roughness"], rough)
    nb.set(bs.inputs["IOR"], 1.5)
    nb.set(bs.inputs["Normal"], bump.outputs["Normal"])
    nb.set(bs.inputs["Coat Weight"], nb.math("SUBTRACT", 0.55, nb.math("MULTIPLY", decay, 0.25)))
    nb.set(bs.inputs["Coat Roughness"], nb.math("ADD", 0.02, nb.math("MULTIPLY", dust_r, 0.06)))
    nb.set(bs.inputs["Coat Tint"], (0.93, 1.0, 0.96, 1.0))
    nb.links.new(bs.outputs["BSDF"], out.inputs["Surface"])
    nb.autolayout()
    m.diffuse_color = (0.4, 0.4, 0.38, 1.0)
