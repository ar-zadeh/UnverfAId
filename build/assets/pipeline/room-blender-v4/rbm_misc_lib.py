"""rbm_misc_lib.py - tiny shader-graph DSL + shared "realism layers" for the misc material library.

NOT a material file (registers nothing).  rbm_misc.py builds the 13 catalog materials with it.

    g = G(m)                                   # m = empty material from rb_materials.get()
    R  = g.rand()                              # per-object random 0..1 (Object Info)
    n  = g.noise(g.base(), 40, detail=4)       # every op returns an OUTPUT SOCKET, constants may be passed anywhere
    col = g.mix(n, (0.5, 0.4, 0.3), (0.6, 0.5, 0.4))
    bsdf = g.principled(**{"Base Color": col, "Roughness": 0.4})
    g.output(bsdf)

Everything is object-coordinate based (works without UVs).  `base()` = object coordinates (metres, scale baked = 1)
plus a per-object random offset, so identical meshes never show identical patterns.
"""
import bpy, os, sys, math

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import rbm_misc_tex as TEX


def _rgba(v):
    if isinstance(v, (int, float)):
        return (float(v), float(v), float(v), 1.0)
    v = tuple(float(x) for x in v)
    return v if len(v) == 4 else (v[0], v[1], v[2], 1.0)


def _vec3(v):
    if isinstance(v, (int, float)):
        return (float(v),) * 3
    return tuple(float(x) for x in v)[:3]


def _is_socket(v):
    return isinstance(v, bpy.types.NodeSocket)


def _in(node, key):
    """Input socket by index, socket, identifier (e.g. 'A_Color') or name."""
    if isinstance(key, bpy.types.NodeSocket):
        return key
    if isinstance(key, int):
        return node.inputs[key]
    for s in node.inputs:
        if s.identifier == key:
            return s
    return node.inputs[key]


class G:
    """Shader graph builder.  Ops return output sockets; pass sockets or constants for any input."""

    def __init__(self, mat):
        self.m = mat
        self.nt = mat.node_tree
        self.nodes = self.nt.nodes
        self.links = self.nt.links
        self.nodes.clear()
        self._cache = {}
        self._off = None

    # ------------------------------------------------------------------ low level
    def new(self, idname, label=None, **props):
        n = self.nodes.new(idname)
        for k, v in props.items():
            setattr(n, k, v)
        if label:
            n.label = label
        return n

    def feed(self, node, key, v):
        """Connect (socket) or set (constant) one input of `node`; key = index, name or identifier."""
        if v is None:
            return
        s = _in(node, key)
        if _is_socket(v):
            self.links.new(v, s)
        elif isinstance(v, bpy.types.Node):
            self.links.new(v.outputs[0], s)
        elif s.type == "RGBA":
            s.default_value = _rgba(v)
        elif s.type == "VECTOR":
            s.default_value = _vec3(v)
        elif s.type == "BOOLEAN":
            s.default_value = bool(v)
        else:
            s.default_value = float(v)

    def once(self, key, factory):
        if key not in self._cache:
            self._cache[key] = factory()
        return self._cache[key]

    # ------------------------------------------------------------------ scalar / vector math
    def math(self, op, a, b=None, c=None, clamp=False, label=None):
        n = self.new("ShaderNodeMath", label, operation=op)
        n.use_clamp = clamp
        self.feed(n, 0, a)
        if b is not None:
            self.feed(n, 1, b)
        if c is not None:
            self.feed(n, 2, c)
        return n.outputs[0]

    def add(self, a, b, clamp=False):
        return self.math("ADD", a, b, clamp=clamp)

    def sub(self, a, b, clamp=False):
        return self.math("SUBTRACT", a, b, clamp=clamp)

    def mul(self, a, b, clamp=False):
        return self.math("MULTIPLY", a, b, clamp=clamp)

    def madd(self, a, b, c, clamp=False):
        return self.math("MULTIPLY_ADD", a, b, c, clamp=clamp)

    def div(self, a, b):
        return self.math("DIVIDE", a, b)

    def pw(self, a, e):
        return self.math("POWER", a, e)

    def sat(self, a):
        return self.math("ADD", a, 0.0, clamp=True)

    def inv(self, a):
        return self.math("SUBTRACT", 1.0, a)

    def absv(self, a):
        return self.math("ABSOLUTE", a)

    def fract(self, a):
        return self.math("FRACT", a)

    def mn(self, a, b):
        return self.math("MINIMUM", a, b)

    def mx(self, a, b):
        return self.math("MAXIMUM", a, b)

    def gt(self, a, b):
        return self.math("GREATER_THAN", a, b)

    def lt(self, a, b):
        return self.math("LESS_THAN", a, b)

    def mapr(self, v, a0, a1, b0=0.0, b1=1.0, interp="LINEAR", clamp=True, label=None):
        """Map Range (float).  interp: LINEAR | SMOOTHSTEP | SMOOTHERSTEP | STEPPED."""
        n = self.new("ShaderNodeMapRange", label, data_type="FLOAT", interpolation_type=interp, clamp=clamp)
        self.feed(n, "Value", v)
        self.feed(n, "From Min", a0)
        self.feed(n, "From Max", a1)
        self.feed(n, "To Min", b0)
        self.feed(n, "To Max", b1)
        return n.outputs["Result"]

    def smooth(self, v, e0, e1):
        return self.mapr(v, e0, e1, 0.0, 1.0, "SMOOTHSTEP", True)

    def vmath(self, op, a, b=None, c=None, scale=None, label=None):
        n = self.new("ShaderNodeVectorMath", label, operation=op)
        self.feed(n, 0, a)
        if b is not None:
            self.feed(n, 1, b)
        if c is not None:
            self.feed(n, 2, c)
        if scale is not None:
            self.feed(n, "Scale", scale)
        return n

    def vadd(self, a, b):
        return self.vmath("ADD", a, b).outputs[0]

    def vsub(self, a, b):
        return self.vmath("SUBTRACT", a, b).outputs[0]

    def vscale(self, a, s):
        return self.vmath("SCALE", a, scale=s).outputs[0]

    def vmul(self, a, b):
        return self.vmath("MULTIPLY", a, b).outputs[0]

    def dot(self, a, b):
        return self.vmath("DOT_PRODUCT", a, b).outputs["Value"]

    def vlen(self, a):
        return self.vmath("LENGTH", a).outputs["Value"]

    def vnorm(self, a):
        return self.vmath("NORMALIZE", a).outputs[0]

    def sep(self, v):
        n = self.new("ShaderNodeSeparateXYZ")
        self.feed(n, 0, v)
        return n.outputs[0], n.outputs[1], n.outputs[2]

    def comb(self, x, y, z):
        n = self.new("ShaderNodeCombineXYZ")
        self.feed(n, 0, x)
        self.feed(n, 1, y)
        self.feed(n, 2, z)
        return n.outputs[0]

    # ------------------------------------------------------------------ colour
    def mix(self, fac, a, b, blend="MIX", clamp=True, label=None):
        """Colour mix (A_Color/B_Color).  Returns the colour socket."""
        n = self.new("ShaderNodeMix", label, data_type="RGBA", blend_type=blend)
        n.clamp_factor = clamp
        self.feed(n, "Factor_Float", fac)
        self.feed(n, "A_Color", a)
        self.feed(n, "B_Color", b)
        return n.outputs[2]

    def mixf(self, fac, a, b):
        n = self.new("ShaderNodeMix", data_type="FLOAT")
        n.clamp_factor = True
        self.feed(n, "Factor_Float", fac)
        self.feed(n, "A_Float", a)
        self.feed(n, "B_Float", b)
        return n.outputs[0]

    def mixv(self, fac, a, b):
        n = self.new("ShaderNodeMix", data_type="VECTOR")
        n.clamp_factor = True
        self.feed(n, "Factor_Float", fac)
        self.feed(n, "A_Vector", a)
        self.feed(n, "B_Vector", b)
        return n.outputs[1]

    def ramp(self, fac, stops, interp="LINEAR", label=None):
        """Colour ramp; stops = [(pos, (r,g,b[,a])), ...].  Returns the colour socket."""
        n = self.new("ShaderNodeValToRGB", label)
        cr = n.color_ramp
        cr.interpolation = interp
        while len(cr.elements) > len(stops):
            cr.elements.remove(cr.elements[-1])
        while len(cr.elements) < len(stops):
            cr.elements.new(0.5)
        for e, (p, c) in zip(cr.elements, stops):
            e.position = p
            e.color = _rgba(c)
        self.feed(n, 0, fac)
        return n.outputs[0]

    def ramp_f(self, fac, stops, interp="LINEAR"):
        """Scalar curve through (pos, value) stops using a grey colour ramp; returns the R channel as value."""
        col = self.ramp(fac, [(p, (v, v, v)) for p, v in stops], interp)
        return self.sep_col(col)[0]

    def sep_col(self, col):
        n = self.new("ShaderNodeSeparateColor")
        self.feed(n, 0, col)
        return n.outputs[0], n.outputs[1], n.outputs[2]

    def hsv(self, col, h=0.5, s=1.0, v=1.0, fac=1.0):
        n = self.new("ShaderNodeHueSaturation")
        self.feed(n, "Hue", h)
        self.feed(n, "Saturation", s)
        self.feed(n, "Value", v)
        self.feed(n, "Fac", fac)
        self.feed(n, "Color", col)
        return n.outputs[0]

    # ------------------------------------------------------------------ inputs
    def geo(self):
        return self.once("geo", lambda: self.new("ShaderNodeNewGeometry", "Geometry"))

    def objinfo(self):
        return self.once("obj", lambda: self.new("ShaderNodeObjectInfo", "Object Info"))

    def lightpath(self):
        return self.once("lp", lambda: self.new("ShaderNodeLightPath", "Light Path"))

    def rand(self, k=None, off=0.0):
        """Per-object random 0..1; with k a decorrelated variant fract(R*k+off)."""
        R = self.objinfo().outputs["Random"]
        if k is None:
            return R
        return self.once(("rand", k, off), lambda: self._fract(self.madd(R, k, off)))

    def _fract(self, a):
        return self.math("FRACT", a)

    def lerp_rand(self, lo, hi, k=None, off=0.0):
        return self.madd(self.rand(k, off), hi - lo, lo)

    def normal(self):
        """World-space shading normal."""
        return self.geo().outputs["Normal"]

    def up(self):
        """Normal.z (world): 1 = facing the ceiling."""
        return self.once("up", lambda: self.sep(self.normal())[2])

    def objco(self):
        """Raw object coordinates (no random offset): for features tied to the object's own frame (creases, gradients along Z)."""
        return self.once("objco", lambda: self.new("ShaderNodeTexCoord", "Object Coordinates").outputs["Object"])

    def base(self, spread=3.0):
        """Object coordinates (metres) + per-object random offset (vector socket).  Use as the vector of every texture."""
        def f():
            tc = self.new("ShaderNodeTexCoord", "Texture Coordinate")
            R = self.objinfo().outputs["Random"]
            ox = self.math("MULTIPLY", self._fract(self.madd(R, 17.13, 0.31)), spread * 2.0)
            oy = self.math("MULTIPLY", self._fract(self.madd(R, 31.77, 0.62)), spread * 2.0)
            oz = self.math("MULTIPLY", self._fract(self.madd(R, 53.31, 0.17)), spread * 2.0)
            off = self.comb(ox, oy, oz)
            return self.vadd(tc.outputs["Object"], off)
        return self.once("base", f)

    def base_scaled(self, scale, rot=None):
        """base() through a Mapping node (scale = repeats/metre, scalar or xyz), optional random rotation about all axes."""
        n = self.new("ShaderNodeMapping")
        self.feed(n, "Vector", self.base())
        self.feed(n, "Scale", scale if hasattr(scale, "__len__") or _is_socket(scale) else (scale,) * 3)
        if rot is not None:
            self.feed(n, "Rotation", rot)
        return n.outputs[0]

    # ------------------------------------------------------------------ textures
    def noise(self, vec, scale, detail=2.0, rough=0.5, lac=2.0, dist=0.0, kind="FBM", dims="3D", w=None, normalize=True, label=None):
        n = self.new("ShaderNodeTexNoise", label, noise_dimensions=dims, noise_type=kind, normalize=normalize)
        self.feed(n, "Vector", vec)
        if w is not None and dims in ("4D",):
            self.feed(n, "W", w)
        self.feed(n, "Scale", scale)
        self.feed(n, "Detail", detail)
        self.feed(n, "Roughness", rough)
        self.feed(n, "Lacunarity", lac)
        self.feed(n, "Distortion", dist)
        return n.outputs["Factor"]

    def noise_c(self, vec, scale, detail=2.0, rough=0.5, dist=0.0):
        """Noise returning its colour output (3 independent channels)."""
        n = self.new("ShaderNodeTexNoise", noise_dimensions="3D", noise_type="FBM", normalize=True)
        self.feed(n, "Vector", vec)
        self.feed(n, "Scale", scale)
        self.feed(n, "Detail", detail)
        self.feed(n, "Roughness", rough)
        self.feed(n, "Distortion", dist)
        return n.outputs["Color"]

    def voro(self, vec, scale, feature="F1", rand=1.0, smooth=None, dims="3D", dist="EUCLIDEAN", normalize=False, label=None):
        """Voronoi node (returned whole: pick .outputs['Distance'|'Color'|'Position'|'Radius'])."""
        n = self.new("ShaderNodeTexVoronoi", label, voronoi_dimensions=dims, feature=feature, distance=dist)
        try:
            n.normalize = normalize
        except Exception:
            pass
        self.feed(n, "Vector", vec)
        self.feed(n, "Scale", scale)
        self.feed(n, "Randomness", rand)
        if smooth is not None:
            self.feed(n, "Smoothness", smooth)
        return n

    def edge_dist(self, vec, scale, rand=1.0):
        """Voronoi distance-to-edge (0 on cell borders, grows inside cells; in cell units ~0..0.5)."""
        n = self.voro(vec, scale, "DISTANCE_TO_EDGE", rand)
        return n.outputs["Distance"]

    def wave(self, vec, scale, dist=0.0, detail=0.0, kind="BANDS", direction="X", profile="SIN", phase=0.0):
        n = self.new("ShaderNodeTexWave", wave_type=kind, bands_direction=direction, wave_profile=profile)
        self.feed(n, "Vector", vec)
        self.feed(n, "Scale", scale)
        self.feed(n, "Distortion", dist)
        self.feed(n, "Detail", detail)
        self.feed(n, "Phase Offset", phase)
        return n.outputs["Factor"]

    def image(self, name, vec, scale=10.0, cs="Non-Color", proj="BOX", blend=0.25, rot=None, label=None):
        """Image texture of a generated map (rbm_misc_tex.ensure) at `scale` repeats / metre, box projected."""
        path = TEX.ensure(name)
        img = bpy.data.images.load(path, check_existing=True)
        img.colorspace_settings.name = cs
        n = self.new("ShaderNodeTexImage", label or name, projection=proj, interpolation="Smart")
        n.image = img
        n.projection_blend = blend
        n.extension = "REPEAT"
        mp = self.new("ShaderNodeMapping")
        self.feed(mp, "Vector", vec)
        self.feed(mp, "Scale", (scale,) * 3 if not hasattr(scale, "__len__") and not _is_socket(scale) else scale)
        if rot is not None:
            self.feed(mp, "Rotation", rot)
        self.links.new(mp.outputs[0], n.inputs["Vector"])
        return n

    # ------------------------------------------------------------------ geometry based masks
    def bevel(self, radius=0.002, samples=4, normal=None):
        n = self.new("ShaderNodeBevel", "Bevel")
        n.samples = samples
        self.feed(n, "Radius", radius)
        if normal is not None:
            self.feed(n, "Normal", normal)
        return n.outputs["Normal"]

    def edge_mask(self, radius=0.002, samples=4, lo=0.004, hi=0.30):
        """1 near convex/concave edges (bevel-normal deviation), 0 on flat areas.  Also returns the bevelled normal."""
        bn = self.bevel(radius, samples)
        d = self.dot(self.normal(), bn)
        e = self.mapr(self.inv(d), lo, hi, 0.0, 1.0, "SMOOTHSTEP")
        return e, bn

    def ao(self, distance=0.03, samples=6, inside=False, local=True, normal=None):
        n = self.new("ShaderNodeAmbientOcclusion", "AO")
        n.samples = samples
        n.inside = inside
        n.only_local = local
        self.feed(n, "Distance", distance)
        if normal is not None:
            self.feed(n, "Normal", normal)
        return n.outputs["AO"]

    def pointiness(self):
        return self.geo().outputs["Pointiness"]

    def backfacing(self):
        return self.geo().outputs["Backfacing"]

    def bump(self, height, dist=0.001, strength=1.0, normal=None, invert=False):
        n = self.new("ShaderNodeBump", invert=invert)
        self.feed(n, "Strength", strength)
        self.feed(n, "Distance", dist)
        self.feed(n, "Height", height)
        if normal is not None:
            self.feed(n, "Normal", normal)
        return n.outputs["Normal"]

    # ------------------------------------------------------------------ reusable realism layers
    def dust_mask(self, amount, scale=38.0, lo=0.55, hi=0.95):
        """Dust deposit on up-facing surfaces (world normal.z), patchy, varying per object.  0..1"""
        dn = self.noise(self.base(), scale, detail=4.0, rough=0.6, label="dust patchiness")
        d = self.mul(self.mul(self.smooth(self.up(), lo, hi), self.smooth(dn, 0.30, 0.62)), amount * 2.4)
        d = self.mul(d, self.add(0.6, self.mul(self.rand(2.9), 0.8)))
        return self.sat(d)

    def crack_mask(self, scale, width=0.03, warp=0.004, mask_scale=9.0, mask_lo=0.42, mask_hi=0.58, vec=None):
        """Hairline crack network: domain-warped voronoi cell borders, limited to patches.  0..1"""
        vec = vec if vec is not None else self.base()
        wn = self.noise_c(vec, scale * 0.9, detail=2.0)
        wv = self.vadd(vec, self.vscale(self.vsub(wn, (0.5, 0.5, 0.5)), warp))
        ed = self.edge_dist(wv, scale)
        line = self.inv(self.smooth(ed, 0.0, width))
        patch = self.smooth(self.noise(vec, mask_scale, detail=2.0), mask_lo, mask_hi)
        return self.mul(line, patch)

    def pit_mask(self, scale, density=0.12, radius=0.24, vec=None):
        """Sparse small round pits / spots (3D voronoi cells, a random fraction active).  Returns (mask, voronoi_node)."""
        v = self.voro(vec if vec is not None else self.base(), scale, "F1", 1.0)
        r, gc, b = self.sep_col(v.outputs["Color"])
        here = self.gt(r, 1.0 - density)
        rad = self.madd(gc, radius * 0.8, radius * 0.5)
        m = self.mul(here, self.inv(self.smooth(v.outputs["Distance"], self.mul(rad, 0.35), rad)))
        return m, v

    def dirt_mask(self, distance=0.01, amount=0.6, samples=5, power=1.0):
        """Crevice dirt from local ambient occlusion: 1 deep in cavities."""
        ao = self.ao(distance, samples=samples)
        d = self.inv(ao)
        if power != 1.0:
            d = self.pw(d, power)
        return self.mul(d, amount)

    # ------------------------------------------------------------------ shaders
    def principled(self, sss_method="RANDOM_WALK", **inputs):
        n = self.new("ShaderNodeBsdfPrincipled", "Principled BSDF")
        n.distribution = "MULTI_GGX"
        n.subsurface_method = sss_method
        for k, v in inputs.items():
            self.feed(n, k.replace("_", " "), v)
        return n

    def mixshader(self, fac, a, b):
        n = self.new("ShaderNodeMixShader")
        self.feed(n, 0, fac)
        self.links.new(a, n.inputs[1])
        self.links.new(b, n.inputs[2])
        return n.outputs[0]

    def addshader(self, a, b):
        n = self.new("ShaderNodeAddShader")
        self.links.new(a, n.inputs[0])
        self.links.new(b, n.inputs[1])
        return n.outputs[0]

    def output(self, surface=None, volume=None, displacement=None):
        o = self.new("ShaderNodeOutputMaterial", "Material Output")
        o.target = "ALL"
        if surface is not None:
            self.links.new(surface.outputs[0] if isinstance(surface, bpy.types.Node) else surface, o.inputs["Surface"])
        if volume is not None:
            self.links.new(volume, o.inputs["Volume"])
        if displacement is not None:
            self.links.new(displacement, o.inputs["Displacement"])
        self.layout()
        return o

    # ------------------------------------------------------------------ layout (tidy node trees)
    def layout(self, dx=260.0, dy=170.0):
        nodes = list(self.nodes)
        depth = {n: 0 for n in nodes}
        for _ in range(len(nodes) + 2):                      # longest-path relaxation
            changed = False
            for lk in self.links:
                a, b = lk.from_node, lk.to_node
                if depth[b] < depth[a] + 1:
                    depth[b] = depth[a] + 1
                    changed = True
            if not changed:
                break
        cols = {}
        for n in nodes:
            cols.setdefault(depth[n], []).append(n)
        for d, ns in cols.items():
            for i, n in enumerate(ns):
                n.location = (d * dx, -i * dy + (len(ns) - 1) * dy * 0.5)


# ============================================================================== shared physical helpers
def sigma_to_absorption(sigma):
    """Per-channel absorption coefficient sigma (1/m) -> (colour, density) for Volume Absorption.
    Cycles: coefficient = (1 - colour) * density."""
    d = max(max(sigma), 1e-6)
    return tuple(1.0 - s / d for s in sigma), d


def lin(srgb_hex):
    """'#rrggbb' sRGB -> linear tuple."""
    s = srgb_hex.lstrip("#")
    rgb = [int(s[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    return tuple(((c + 0.055) / 1.055) ** 2.4 if c > 0.04045 else c / 12.92 for c in rgb)
