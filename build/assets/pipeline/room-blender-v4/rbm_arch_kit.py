"""rbm_arch_kit.py - small node-graph builder + reusable surface-wear macros used by rbm_arch.py (architecture materials).

Everything is built from Object coordinates (+ a per-object random offset) so any mesh can wear it without UVs.
Units are metres.  All node creation goes through NB so the trees stay tidy (auto layout) and short to write.
"""
import bpy, math, os
import rb_materials as RM

HERE = os.path.dirname(os.path.abspath(__file__))
TEX = os.path.join(HERE, "assets", "mat_arch")
SOCK = bpy.types.NodeSocket


# ---------------------------------------------------------------------------------------------- colour helpers
def _s2l(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def hexlin(h, a=1.0):
    """'#rrggbb' sRGB -> linear RGBA tuple."""
    h = h.lstrip("#")
    r, g, b = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
    return (_s2l(r), _s2l(g), _s2l(b), a)


def lin(r, g, b, a=1.0):
    return (r, g, b, a)


def scale_col(c, f):
    return (c[0] * f, c[1] * f, c[2] * f, c[3] if len(c) > 3 else 1.0)


# ---------------------------------------------------------------------------------------------- builder
class NB:
    """Node builder.  Every helper returns an OUTPUT SOCKET (or a node for multi-output cases)."""

    def __init__(self, m, name=""):
        self.m = m
        self.nt = m.node_tree
        self.nt.nodes.clear()
        self.out = self.nt.nodes.new("ShaderNodeOutputMaterial")
        self.out.label = name or m.name
        self._c = {}
        self.frames = {}
        self._geo = None
        self._oi = None
        self._tc = None

    # ---------------------------------------------------------------- core
    def node(self, idname, label=None, **props):
        n = self.nt.nodes.new(idname)
        for k, v in props.items():
            setattr(n, k, v)
        if label:
            n.label = label
        return n

    def put(self, sock, v):
        if v is None:
            return
        if isinstance(v, SOCK):
            self.nt.links.new(v, sock)
        else:
            if sock.type == "RGBA" and not hasattr(v, "__len__"):
                v = (v, v, v, 1.0)
            elif sock.type == "RGBA" and len(v) == 3:
                v = (*v, 1.0)
            elif sock.type == "VECTOR" and not hasattr(v, "__len__"):
                v = (v, v, v)
            sock.default_value = v

    # ---------------------------------------------------------------- shared inputs
    @property
    def geo(self):
        if self._geo is None:
            self._geo = self.node("ShaderNodeNewGeometry", "geometry")
        return self._geo

    @property
    def oi(self):
        if self._oi is None:
            self._oi = self.node("ShaderNodeObjectInfo", "object info")
        return self._oi

    @property
    def tc(self):
        if self._tc is None:
            self._tc = self.node("ShaderNodeTexCoord", "tex coords")
        return self._tc

    def orand(self):
        return self.oi.outputs["Random"]

    def base(self):
        """Object coordinates + per-object random offset (so identical objects differ)."""
        if "base" not in self._c:
            off = self.node("ShaderNodeVectorMath", "obj offset", operation="SCALE")
            off.inputs[0].default_value = (37.13, 51.71, 23.37)
            self.put(off.inputs["Scale"], self.orand())
            add = self.node("ShaderNodeVectorMath", "base coord", operation="ADD")
            self.put(add.inputs[0], self.tc.outputs["Object"])
            self.put(add.inputs[1], off.outputs["Vector"])
            self._c["base"] = add.outputs["Vector"]
        return self._c["base"]

    def world_n(self):
        return self.geo.outputs["Normal"]

    def nz(self):
        """world-space normal Z (up-ness)."""
        if "nz" not in self._c:
            s = self.node("ShaderNodeSeparateXYZ", "normal z")
            self.put(s.inputs[0], self.geo.outputs["Normal"])
            self._c["nz"] = s.outputs["Z"]
        return self._c["nz"]

    def wz(self):
        """world-space position Z."""
        if "wz" not in self._c:
            s = self.node("ShaderNodeSeparateXYZ", "world z")
            self.put(s.inputs[0], self.geo.outputs["Position"])
            self._c["wz"] = s.outputs["Z"]
        return self._c["wz"]

    def wpos(self):
        return self.geo.outputs["Position"]

    # ---------------------------------------------------------------- math
    def math(self, op, a, b=None, c=None, clamp=False, label=None):
        n = self.node("ShaderNodeMath", label, operation=op, use_clamp=clamp)
        self.put(n.inputs[0], a)
        if b is not None:
            self.put(n.inputs[1], b)
        if c is not None:
            self.put(n.inputs[2], c)
        return n.outputs[0]

    def vmath(self, op, a, b=None, c=None, scale=None, label=None, value=False):
        n = self.node("ShaderNodeVectorMath", label, operation=op)
        self.put(n.inputs[0], a)
        if b is not None:
            self.put(n.inputs[1], b)
        if c is not None:
            self.put(n.inputs[2], c)
        if scale is not None:
            self.put(n.inputs["Scale"], scale)
        return n.outputs["Value"] if value else n.outputs["Vector"]

    def mrange(self, x, a0, a1, b0=0.0, b1=1.0, clamp=True, interp="LINEAR", label=None):
        n = self.node("ShaderNodeMapRange", label, data_type="FLOAT", clamp=clamp, interpolation_type=interp)
        self.put(n.inputs[0], x)
        self.put(n.inputs[1], a0)
        self.put(n.inputs[2], a1)
        self.put(n.inputs[3], b0)
        self.put(n.inputs[4], b1)
        return n.outputs[0]

    def smooth(self, x, a0, a1, label=None):
        return self.mrange(x, a0, a1, 0.0, 1.0, True, "SMOOTHSTEP", label)

    def mixf(self, fac, a, b, label=None):
        n = self.node("ShaderNodeMix", label, data_type="FLOAT")
        self.put(n.inputs[0], fac)
        self.put(n.inputs[2], a)
        self.put(n.inputs[3], b)
        return n.outputs[0]

    def mix(self, fac, a, b, blend="MIX", clamp=True, label=None):
        n = self.node("ShaderNodeMix", label, data_type="RGBA", blend_type=blend, clamp_factor=clamp, clamp_result=False)
        self.put(n.inputs[0], fac)
        self.put(n.inputs[6], a)
        self.put(n.inputs[7], b)
        return n.outputs[2]

    def mixv(self, fac, a, b, label=None):
        n = self.node("ShaderNodeMix", label, data_type="VECTOR")
        self.put(n.inputs[0], fac)
        self.put(n.inputs[4], a)
        self.put(n.inputs[5], b)
        return n.outputs[1]

    def sep(self, v):
        n = self.node("ShaderNodeSeparateXYZ")
        self.put(n.inputs[0], v)
        return n.outputs["X"], n.outputs["Y"], n.outputs["Z"]

    def comb(self, x, y, z):
        n = self.node("ShaderNodeCombineXYZ")
        self.put(n.inputs[0], x)
        self.put(n.inputs[1], y)
        self.put(n.inputs[2], z)
        return n.outputs[0]

    def ramp(self, fac, stops, interp="LINEAR", label=None):
        """stops = [(pos, colour), ...] ; colour may be a float (grey) or RGB(A).  returns Color output."""
        n = self.node("ShaderNodeValToRGB", label)
        cr = n.color_ramp
        cr.interpolation = interp
        while len(cr.elements) < len(stops):
            cr.elements.new(0.5)
        for e, (p, col) in zip(cr.elements, stops):
            e.position = p
            if not hasattr(col, "__len__"):
                col = (col, col, col, 1.0)
            elif len(col) == 3:
                col = (*col, 1.0)
            e.color = col
        self.put(n.inputs[0], fac)
        return n.outputs["Color"]

    def ramp_f(self, fac, stops, interp="LINEAR", label=None):
        """float -> float ramp (returns the red channel of a grey ramp)."""
        col = self.ramp(fac, [(p, v) for p, v in stops], interp, label)
        s = self.node("ShaderNodeSeparateColor")
        self.put(s.inputs[0], col)
        return s.outputs["Red"]

    def invert(self, x):
        return self.math("SUBTRACT", 1.0, x)

    def mul(self, a, b, label=None):
        return self.math("MULTIPLY", a, b, label=label)

    def add(self, a, b):
        return self.math("ADD", a, b)

    def sat(self, x):
        return self.math("MINIMUM", self.math("MAXIMUM", x, 0.0), 1.0)

    def fract(self, x):
        return self.math("FRACT", x)

    # ---------------------------------------------------------------- textures
    def mapping(self, vec=None, scale=1.0, loc=(0, 0, 0), rot=(0, 0, 0), label=None):
        n = self.node("ShaderNodeMapping", label, vector_type="POINT")
        self.put(n.inputs["Vector"], vec if vec is not None else self.base())
        self.put(n.inputs["Scale"], scale)
        self.put(n.inputs["Location"], loc)
        self.put(n.inputs["Rotation"], rot)
        return n.outputs["Vector"]

    def noise(self, vec=None, scale=5.0, detail=3.0, rough=0.5, lac=2.0, dist=0.0, kind="FBM", norm=True, w=None, color=False, label=None):
        n = self.node("ShaderNodeTexNoise", label, noise_dimensions="4D" if w is not None else "3D", noise_type=kind, normalize=norm)
        self.put(n.inputs["Vector"], vec if vec is not None else self.base())
        if w is not None:
            self.put(n.inputs["W"], w)
        self.put(n.inputs["Scale"], scale)
        self.put(n.inputs["Detail"], detail)
        self.put(n.inputs["Roughness"], rough)
        self.put(n.inputs["Lacunarity"], lac)
        self.put(n.inputs["Distortion"], dist)
        return n.outputs["Color" if color else "Factor"]

    def voronoi(self, vec=None, scale=5.0, feature="F1", rnd=1.0, smooth=0.5, w=None, label=None, dist="EUCLIDEAN"):
        n = self.node("ShaderNodeTexVoronoi", label, voronoi_dimensions="4D" if w is not None else "3D", feature=feature, distance=dist)
        if feature != "DISTANCE_TO_EDGE" and feature != "N_SPHERE_RADIUS":
            n.normalize = False
        self.put(n.inputs["Vector"], vec if vec is not None else self.base())
        if w is not None:
            self.put(n.inputs["W"], w)
        self.put(n.inputs["Scale"], scale)
        self.put(n.inputs["Randomness"], rnd)
        if feature == "SMOOTH_F1":
            self.put(n.inputs["Smoothness"], smooth)
        return n

    def image(self, path, colorspace="sRGB", vec=None, projection="BOX", blend=0.25, interp="Cubic", ext="REPEAT", label=None):
        n = RM.tex_node(self.nt, path, colorspace, projection, blend, None, interp)
        n.extension = ext
        if label:
            n.label = label
        self.put(n.inputs["Vector"], vec if vec is not None else self.mapping())
        return n

    def bump(self, height, strength=1.0, dist=0.001, normal=None, invert=False, label=None):
        n = self.node("ShaderNodeBump", label, invert=invert)
        self.put(n.inputs["Height"], height)
        self.put(n.inputs["Strength"], strength)
        self.put(n.inputs["Distance"], dist)
        if normal is not None:
            self.put(n.inputs["Normal"], normal)
        return n.outputs["Normal"]

    def bevel_normal(self, radius=0.003, samples=6):
        n = self.node("ShaderNodeBevel", "bevel", samples=samples)
        n.inputs["Radius"].default_value = radius
        return n.outputs["Normal"]

    def ao(self, dist=0.1, samples=8, inside=False, only_local=False, normal=None, label=None):
        n = self.node("ShaderNodeAmbientOcclusion", label, samples=samples, inside=inside, only_local=only_local)
        n.inputs["Distance"].default_value = dist
        if normal is not None:
            self.put(n.inputs["Normal"], normal)
        return n.outputs["AO"]


    def bw(self, col):
        n = self.node("ShaderNodeRGBToBW")
        self.put(n.inputs[0], col)
        return n.outputs[0]

    def gabor(self, vec=None, scale=20.0, freq=2.0, aniso=1.0, orient=0.0, label=None):
        n = self.node("ShaderNodeTexGabor", label, gabor_type="3D")
        self.put(n.inputs["Vector"], vec if vec is not None else self.base())
        self.put(n.inputs["Scale"], scale)
        self.put(n.inputs["Frequency"], freq)
        self.put(n.inputs["Anisotropy"], aniso)
        if n.inputs["Orientation"].enabled:
            self.put(n.inputs["Orientation"], orient)
        else:
            self.put(n.inputs[5], orient if hasattr(orient, "__len__") else (1.0, 0.0, 0.0))
        return n

    def wave(self, vec=None, scale=1.0, dist=8.0, detail=3.0, dscale=1.0, drough=0.55, kind="BANDS", direction="DIAGONAL", profile="SIN", label=None):
        n = self.node("ShaderNodeTexWave", label, wave_type=kind, bands_direction=direction, wave_profile=profile)
        self.put(n.inputs["Vector"], vec if vec is not None else self.base())
        self.put(n.inputs["Scale"], scale)
        self.put(n.inputs["Distortion"], dist)
        self.put(n.inputs["Detail"], detail)
        self.put(n.inputs["Detail Scale"], dscale)
        self.put(n.inputs["Detail Roughness"], drough)
        return n.outputs["Factor"]

    def hsv(self, col, hue=0.5, sat=1.0, val=1.0, fac=1.0):
        n = self.node("ShaderNodeHueSaturation")
        self.put(n.inputs["Color"], col)
        self.put(n.inputs["Hue"], hue)
        self.put(n.inputs["Saturation"], sat)
        self.put(n.inputs["Value"], val)
        self.put(n.inputs["Fac" if "Fac" in n.inputs else "Factor"], fac)
        return n.outputs["Color"]

    # ---------------------------------------------------------------- shader
    def principled(self, base_color=None, rough=0.5, metallic=0.0, normal=None, ior=None, **kw):
        n = self.node("ShaderNodeBsdfPrincipled", "principled")
        self.put(n.inputs["Base Color"], base_color)
        self.put(n.inputs["Roughness"], rough)
        self.put(n.inputs["Metallic"], metallic)
        if normal is not None:
            self.put(n.inputs["Normal"], normal)
        if ior is not None:
            self.put(n.inputs["IOR"], ior)
        for k, v in kw.items():
            self.put(n.inputs[k.replace("_", " ")], v)
        return n

    def finish(self, bsdf, displacement=None):
        out = self.out
        out.target = "ALL"
        self.nt.links.new(bsdf.outputs["BSDF"] if hasattr(bsdf, "outputs") else bsdf, out.inputs["Surface"])
        if displacement is not None:
            self.nt.links.new(displacement, out.inputs["Displacement"])
        self.layout()
        return self.m

    # ---------------------------------------------------------------- layout
    def layout(self):
        nodes = list(self.nt.nodes)
        depth = {n: 0 for n in nodes}
        # iterative longest-path depth
        for _ in range(len(nodes)):
            changed = False
            for l in self.nt.links:
                d = depth[l.from_node] + 1
                if d > depth[l.to_node]:
                    depth[l.to_node] = d
                    changed = True
            if not changed:
                break
        cols = {}
        for n in nodes:
            cols.setdefault(depth[n], []).append(n)
        maxd = max(cols) if cols else 0
        for d, lst in cols.items():
            y = 0.0
            for n in lst:
                n.location = ((d - maxd) * 250.0, -y)
                y += max(120.0, (n.height if n.height > 0 else 120.0) * 0.55 + 70.0)


# ---------------------------------------------------------------------------------------------- reusable macros
def dust_mask(b, amount=0.6, scale=3.0, nz_lo=0.25, nz_hi=0.9, label="dust"):
    """Patchy dust coverage on up-facing surfaces, 0..1."""
    up = b.smooth(b.nz(), nz_lo, nz_hi)
    n1 = b.noise(scale=scale, detail=5, rough=0.55, label="dust noise")
    n2 = b.noise(scale=scale * 6.3, detail=3, rough=0.5, label="dust fine")
    pat = b.mixf(0.3, n1, n2)
    cov = b.smooth(pat, 1.0 - amount - 0.18, 1.0 - amount + 0.18)
    return b.mul(up, cov, label=label)


def edge_mask(b, radius=0.003, samples=6, lo=0.0, hi=0.22, label="edge"):
    """1 on convex/concave edges, 0 on flat faces (from the Bevel node normal deviation)."""
    bn = b.bevel_normal(radius, samples)
    d = b.vmath("DOT_PRODUCT", bn, b.world_n(), value=True)
    return b.mrange(d, 1.0 - lo, 1.0 - hi, 0.0, 1.0, True, "LINEAR", label)


def cavity_mask(b, dist=0.05, samples=8, label="cavity"):
    ao = b.ao(dist=dist, samples=samples)
    return b.invert(ao)


def crack_lines(b, scale, width, warp=0.15, wiggle=0.002, seed_off=(0, 0, 0), rnd=1.0, active=None, taper=True, label="cracks"):
    """Thin crack network: Voronoi distance-to-edge on a domain-warped coordinate.
    scale = cells per metre, width = crack width in METRES, warp = large-scale wander (m), wiggle = fine jaggedness (m).
    returns a mask 1 on the crack, 0 elsewhere.  `active` (0..1 socket) gates which regions carry cracks."""
    base = b.mapping(scale=1.0, loc=seed_off)
    c1 = b.noise(vec=base, scale=max(scale * 0.8, 0.3), detail=3, rough=0.55, color=True, label="crack warp")
    off1 = b.vmath("SUBTRACT", c1, (0.5, 0.5, 0.5))
    v1 = b.vmath("ADD", base, b.vmath("SCALE", off1, scale=2.0 * warp))
    c2 = b.noise(vec=base, scale=max(60.0, scale * 5.0), detail=2, rough=0.5, color=True, label="crack wiggle")
    off2 = b.vmath("SUBTRACT", c2, (0.5, 0.5, 0.5))
    v2 = b.vmath("ADD", v1, b.vmath("SCALE", off2, scale=2.0 * wiggle))
    vn = b.voronoi(vec=v2, scale=scale, feature="DISTANCE_TO_EDGE", rnd=rnd, label=label)
    d = vn.outputs["Distance"]
    w = width * scale
    if taper:
        tw = b.mrange(b.noise(vec=base, scale=scale * 1.7, detail=2), 0.3, 0.7, 0.25, 1.4)
        wv = b.mul(tw, w)
    else:
        wv = w
    # smoothstep(d, 0, wv) inverted:  1 - smooth( d / wv )
    ratio = b.math("DIVIDE", d, b.math("MAXIMUM", wv, 1e-5))
    m = b.invert(b.smooth(ratio, 0.0, 1.0))
    if active is not None:
        m = b.mul(m, active)
    return m


def tile_rand(b):
    """Per-tile random numbers (r1, r2, r3) from Random-Per-Island (separate tiles) combined with Object random."""
    isl = b.geo.outputs["Random Per Island"]
    seed = b.math("ADD", isl, b.math("MULTIPLY", b.orand(), 0.61803))
    r1 = b.fract(seed)
    r2 = b.fract(b.math("ADD", b.math("MULTIPLY", r1, 7.9313), 0.317))
    r3 = b.fract(b.math("ADD", b.math("MULTIPLY", r2, 5.7211), 0.731))
    return r1, r2, r3
