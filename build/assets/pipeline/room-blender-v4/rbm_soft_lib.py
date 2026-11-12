"""rbm_soft_lib.py - node-graph helpers for the SOFT-goods material library (rbm_soft.py).

Small DSL over the Blender 5.2 shader node API plus reusable sub-graphs:
  G              graph builder (nodes, math, mix, ramp, noise, voronoi, image textures, bump, layout)
  coords(g)      object / generated coordinates, per-object + per-island random, world normal
  dims_block     physical size of the object (Attribute 'dimensions') -> metres-from-bbox-corner coordinates
  book_frame     orientation-agnostic book axes (long / mid / thin) from the bounding box
  dust, crevice  generic ageing helpers
Nothing here depends on UVs (cords may use them when present).
"""
import bpy, os, math

HERE = os.path.dirname(os.path.abspath(__file__))
TEX = os.path.join(HERE, "assets", "mat_soft")


def srgb(r, g=None, b=None):
    """8-bit sRGB (0..255) -> linear RGB tuple.  Accepts srgb(r,g,b) or srgb((r,g,b))."""
    if g is None:
        r, g, b = r
    def f(v):
        v = v / 255.0
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    return (f(r), f(g), f(b))


def tex_path(name):
    p = os.path.join(TEX, name)
    return p if os.path.exists(p) else None


# ------------------------------------------------------------------------------------------------- low level
def _sock(v):
    if isinstance(v, bpy.types.NodeSocket):
        return v
    if isinstance(v, bpy.types.Node):
        return v.outputs[0]
    return None


def _set(sock, v):
    t = sock.type
    if t == "VALUE":
        sock.default_value = float(v)
    elif t == "INT":
        sock.default_value = int(v)
    elif t == "BOOLEAN":
        sock.default_value = bool(v)
    elif t == "VECTOR":
        if hasattr(v, "__len__"):
            v = tuple(v)
            sock.default_value = (v + (0.0, 0.0, 0.0))[:3] if len(v) < 3 else v[:3]
        else:
            sock.default_value = (float(v),) * 3
    elif t == "RGBA":
        if hasattr(v, "__len__"):
            v = tuple(v)
            sock.default_value = (v + (1.0,))[:4] if len(v) == 3 else v[:4]
        else:
            sock.default_value = (float(v),) * 3 + (1.0,)
    else:
        sock.default_value = v


class G:
    """Graph builder bound to one material."""

    def __init__(self, m):
        self.m = m
        self.nt = m.node_tree
        self.nt.nodes.clear()

    # ---- nodes / links
    def n(self, idname, ins=None, label=None, **props):
        nd = self.nt.nodes.new(idname)
        for k, v in props.items():
            setattr(nd, k, v)
        if label:
            nd.label = label
        if ins:
            for k, v in ins.items():
                self.put(nd, k, v)
        return nd

    def put(self, nd, key, v):
        if v is None:
            return
        sock = nd.inputs[key]
        s = _sock(v)
        if s is not None:
            self.nt.links.new(s, sock)
        else:
            _set(sock, v)

    def link(self, a, b):
        self.nt.links.new(_sock(a), b)

    # ---- scalar / vector math
    def math(self, op, a, b=None, c=None, clamp=False):
        nd = self.n("ShaderNodeMath", operation=op, use_clamp=clamp)
        self.put(nd, 0, a)
        if b is not None:
            self.put(nd, 1, b)
        if c is not None:
            self.put(nd, 2, c)
        return nd.outputs[0]

    def vmath(self, op, a, b=None, c=None, scale=None, out="Vector"):
        nd = self.n("ShaderNodeVectorMath", operation=op)
        self.put(nd, 0, a)
        if b is not None:
            self.put(nd, 1, b)
        if c is not None:
            self.put(nd, 2, c)
        if scale is not None:
            self.put(nd, 3, scale)
        return nd.outputs[0] if out == "Vector" else nd.outputs[1]

    def add(self, a, b):
        return self.math("ADD", a, b)

    def sub(self, a, b):
        return self.math("SUBTRACT", a, b)

    def mul(self, a, b):
        return self.math("MULTIPLY", a, b)

    def madd(self, a, b, c):
        return self.math("MULTIPLY_ADD", a, b, c)

    def mn(self, a, b):
        return self.math("MINIMUM", a, b)

    def mx(self, a, b):
        return self.math("MAXIMUM", a, b)

    def inv(self, a):
        return self.math("SUBTRACT", 1.0, a)

    def clamp01(self, a):
        return self.math("ADD", a, 0.0, clamp=True)

    def fract(self, a):
        return self.math("FRACT", a)

    def absv(self, a):
        return self.math("ABSOLUTE", a)

    def powv(self, a, b):
        return self.math("POWER", a, b)

    def mix(self, fac, a, b, kind="RGBA", blend="MIX", clamp=True):
        nd = self.n("ShaderNodeMix", data_type=kind, blend_type=blend, clamp_factor=clamp)
        self.put(nd, 0, fac)
        ia, ib, o = {"FLOAT": (2, 3, 0), "VECTOR": (4, 5, 1), "RGBA": (6, 7, 2)}[kind]
        self.put(nd, ia, a)
        self.put(nd, ib, b)
        return nd.outputs[o]

    def mixf(self, fac, a, b):
        return self.mix(fac, a, b, "FLOAT")

    def mixc(self, fac, a, b, blend="MIX"):
        return self.mix(fac, a, b, "RGBA", blend)

    def mixv(self, fac, a, b):
        return self.mix(fac, a, b, "VECTOR")

    def mapr(self, v, fmin, fmax, tmin=0.0, tmax=1.0, clamp=True, interp="LINEAR"):
        nd = self.n("ShaderNodeMapRange", clamp=clamp, interpolation_type=interp)
        self.put(nd, 0, v)
        self.put(nd, 1, fmin)
        self.put(nd, 2, fmax)
        self.put(nd, 3, tmin)
        self.put(nd, 4, tmax)
        return nd.outputs[0]

    def smooth(self, v, e0, e1, lo=0.0, hi=1.0):
        """smoothstep from e0 -> e1 mapped onto lo..hi (e0 may be > e1 to invert)."""
        return self.mapr(v, e0, e1, lo, hi, True, "SMOOTHSTEP")

    def lin(self, v, e0, e1, lo=0.0, hi=1.0):
        return self.mapr(v, e0, e1, lo, hi, True, "LINEAR")

    def ramp(self, fac, stops, interp="LINEAR"):
        """Colour ramp.  stops = [(pos, colour_or_float), ...]; returns Color socket."""
        nd = self.n("ShaderNodeValToRGB")
        cr = nd.color_ramp
        cr.interpolation = interp
        while len(cr.elements) < len(stops):
            cr.elements.new(0.5)
        for el, (p, c) in zip(cr.elements, stops):
            el.position = p
            if not hasattr(c, "__len__"):
                c = (c, c, c)
            c = tuple(c)
            el.color = (c + (1.0,)) if len(c) == 3 else c
        self.put(nd, 0, fac)
        return nd.outputs["Color"]

    def sep(self, vec):
        nd = self.n("ShaderNodeSeparateXYZ")
        self.put(nd, 0, vec)
        return nd.outputs[0], nd.outputs[1], nd.outputs[2]

    def comb(self, x, y, z):
        nd = self.n("ShaderNodeCombineXYZ")
        self.put(nd, 0, x)
        self.put(nd, 1, y)
        self.put(nd, 2, z)
        return nd.outputs[0]

    def sepc(self, col):
        nd = self.n("ShaderNodeSeparateColor", mode="RGB")
        self.put(nd, 0, col)
        return nd.outputs[0], nd.outputs[1], nd.outputs[2]

    def value(self, v, label=None):
        nd = self.n("ShaderNodeValue", label=label)
        nd.outputs[0].default_value = v
        return nd.outputs[0]

    def rgb(self, c, label=None):
        nd = self.n("ShaderNodeRGB", label=label)
        nd.outputs[0].default_value = (tuple(c) + (1.0,))[:4] if len(c) == 3 else tuple(c)
        return nd.outputs[0]

    # ---- procedural textures
    def noise(self, vec, scale, detail=2.0, rough=0.5, lac=2.0, dist=0.0, w=None, dim="3D", typ="FBM", normalize=True):
        nd = self.n("ShaderNodeTexNoise", noise_dimensions=dim, noise_type=typ, normalize=normalize)
        self.put(nd, "Vector", vec)
        self.put(nd, "Scale", scale)
        self.put(nd, "Detail", detail)
        self.put(nd, "Roughness", rough)
        self.put(nd, "Lacunarity", lac)
        self.put(nd, "Distortion", dist)
        if w is not None:
            self.put(nd, "W", w)
        return nd.outputs["Factor"]

    def warp(self, vec, scale, amount, detail=2.0, rough=0.5):
        """Domain warp: vec + (noise_colour - 0.5) * amount  (amount in the same units as vec)."""
        nd = self.n("ShaderNodeTexNoise", noise_dimensions="3D", noise_type="FBM", normalize=True)
        self.put(nd, "Vector", vec)
        self.put(nd, "Scale", scale)
        self.put(nd, "Detail", detail)
        self.put(nd, "Roughness", rough)
        d = self.vmath("SUBTRACT", nd.outputs["Color"], (0.5, 0.5, 0.5))
        return self.vmath("ADD", vec, self.vmath("SCALE", d, scale=amount))

    def voro(self, vec, scale, feature="F1", rand=1.0, dim="3D", w=None, smoothness=None, detail=None, rough=None):
        nd = self.n("ShaderNodeTexVoronoi", voronoi_dimensions=dim, feature=feature)
        self.put(nd, "Vector", vec)
        self.put(nd, "Scale", scale)
        self.put(nd, "Randomness", rand)
        if w is not None:
            self.put(nd, "W", w)
        if smoothness is not None:
            self.put(nd, "Smoothness", smoothness)
        if detail is not None:
            self.put(nd, "Detail", detail)
        if rough is not None:
            self.put(nd, "Roughness", rough)
        return nd

    def white(self, w, dim="1D"):
        nd = self.n("ShaderNodeTexWhiteNoise", noise_dimensions=dim)
        self.put(nd, "W", w)
        return nd

    def wave(self, vec, scale, wtype="BANDS", direction="X", profile="SIN", dist=0.0, detail=0.0, phase=0.0):
        kw = dict(wave_type=wtype, wave_profile=profile)
        if wtype == "BANDS":
            kw["bands_direction"] = direction
        else:
            kw["rings_direction"] = direction
        nd = self.n("ShaderNodeTexWave", **kw)
        self.put(nd, "Vector", vec)
        self.put(nd, "Scale", scale)
        self.put(nd, "Distortion", dist)
        self.put(nd, "Detail", detail)
        self.put(nd, "Phase Offset", phase)
        return nd.outputs["Factor"]

    def scale_vec(self, vec, s):
        return self.vmath("SCALE", vec, scale=s)

    def mapping(self, vec, scale=1.0, loc=(0, 0, 0), rot=(0, 0, 0), vtype="POINT"):
        nd = self.n("ShaderNodeMapping", vector_type=vtype)
        self.put(nd, "Vector", vec)
        self.put(nd, "Location", loc)
        self.put(nd, "Rotation", rot)
        self.put(nd, "Scale", scale)
        return nd.outputs[0]

    def img(self, name, vec, cs="Non-Color", proj="BOX", blend=0.25, interp="Smart", ext="REPEAT"):
        """Image texture from assets/mat_soft (name) or an absolute path; returns the node or None when missing."""
        path = name if os.path.isabs(name) else tex_path(name)
        if not path or not os.path.exists(path):
            return None
        nd = self.n("ShaderNodeTexImage", projection=proj, interpolation=interp, extension=ext)
        img = bpy.data.images.load(path, check_existing=True)
        try:
            img.colorspace_settings.name = cs
        except Exception:
            pass
        nd.image = img
        nd.projection_blend = blend
        self.put(nd, "Vector", vec)
        return nd

    def bump(self, height, strength=1.0, dist=1.0, normal=None, invert=False):
        nd = self.n("ShaderNodeBump", invert=invert)
        self.put(nd, "Strength", strength)
        self.put(nd, "Distance", dist)
        self.put(nd, "Height", height)
        if normal is not None:
            self.put(nd, "Normal", normal)
        return nd.outputs["Normal"]

    def ao(self, dist=0.05, samples=6, inside=False, only_local=True, normal=None):
        nd = self.n("ShaderNodeAmbientOcclusion", samples=samples, inside=inside, only_local=only_local)
        self.put(nd, "Distance", dist)
        if normal is not None:
            self.put(nd, "Normal", normal)
        return nd.outputs["AO"]

    def principled(self, **kw):
        nd = self.n("ShaderNodeBsdfPrincipled", distribution="MULTI_GGX")
        for k, v in kw.items():
            self.put(nd, k.replace("_", " "), v)
        return nd

    def finish(self, shader):
        out = self.n("ShaderNodeOutputMaterial", label="Material Output")
        self.link(shader.outputs[0] if isinstance(shader, bpy.types.Node) else shader, out.inputs["Surface"])
        self.layout()
        return out

    # ---- tidy layout: layered by dependency depth
    def layout(self, dx=240, dy=190):
        nodes = list(self.nt.nodes)
        depth = {}

        def d(nd, stack=()):
            if nd in depth:
                return depth[nd]
            if nd in stack:
                return 0
            best = 0
            for s in nd.inputs:
                for l in s.links:
                    best = max(best, d(l.from_node, stack + (nd,)) + 1)
            depth[nd] = best
            return best

        for nd in nodes:
            d(nd)
        cols = {}
        for nd in nodes:
            cols.setdefault(depth[nd], []).append(nd)
        for k, lst in cols.items():
            lst.sort(key=lambda n: n.name)
            for i, nd in enumerate(lst):
                nd.location = (k * dx, -i * dy)


# ------------------------------------------------------------------------------------------------- shared sub-graphs
def coords(g):
    """Common inputs: P (object coords), gen (0..1 bbox), nobj (object-space normal), uv, rnd (per object), isl (per island),
    wN (world shading normal), wI (incoming)."""
    tc = g.n("ShaderNodeTexCoord", label="Coords")
    oi = g.n("ShaderNodeObjectInfo")
    geo = g.n("ShaderNodeNewGeometry")
    return dict(P=tc.outputs["Object"], gen=tc.outputs["Generated"], nobj=tc.outputs["Normal"], uv=tc.outputs["UV"],
                rnd=oi.outputs["Random"], isl=geo.outputs["Random Per Island"], wN=geo.outputs["Normal"], wI=geo.outputs["Incoming"],
                wPos=geo.outputs["Position"], pointy=geo.outputs["Pointiness"], trueN=geo.outputs["True Normal"])


def book_id(g, c):
    """One pseudo-random number 0..1 per book (object random combined with per-island random)."""
    return g.fract(g.add(c["rnd"], g.mul(c["isl"], 1.6180339)))


def rand_from(g, r, k):
    """Derive an independent-looking 0..1 value from r (hash by fract/sin)."""
    return g.fract(g.mul(g.math("SINE", g.mul(r, 12.9898 * k + 4.1414)), 43758.5453))


def offset_P(g, c, spread=10.0):
    """Object coords shifted by a per-object random vector, so identical objects do not share the same wear pattern."""
    r = c["rnd"]
    off = g.comb(g.mul(r, 7.13 * spread / 10.0), g.mul(r, 3.71 * spread / 10.0), g.mul(r, 11.97 * spread / 10.0))
    return g.vmath("ADD", c["P"], off)


def dims_block(g, c):
    """-> (dims, metric) : dims = bounding-box size in metres (clamped >= 1 mm), metric = metres from the bbox min corner."""
    at = g.n("ShaderNodeAttribute", attribute_type="OBJECT", attribute_name="dimensions", label="Object size")
    dims = g.vmath("MAXIMUM", at.outputs["Vector"], (0.001, 0.001, 0.001))
    metric = g.vmath("MULTIPLY", c["gen"], dims)
    return dims, metric


def book_frame(g, c):
    """Orientation-agnostic book axes from the bounding box.
    long = height of the book (spine direction), mid = width of the cover, thin = thickness.
    Returns dict: L,M,T (extents in metres) ; lm, mm, tm (coordinates from bbox min); nl, nm, nt (|object normal| along the axes)."""
    dims, metric = dims_block(g, c)
    dx, dy, dz = g.sep(dims)
    mxv = g.mx(dx, g.mx(dy, dz))
    mnv = g.mn(dx, g.mn(dy, dz))
    mdv = g.sub(g.sub(g.add(dx, g.add(dy, dz)), mxv), mnv)
    eps = 1e-5
    wl = [g.math("GREATER_THAN", d, g.sub(mxv, eps)) for d in (dx, dy, dz)]
    wt = [g.math("LESS_THAN", d, g.add(mnv, eps)) for d in (dx, dy, dz)]
    wm = [g.math("MAXIMUM", g.sub(g.sub(1.0, a), b), 0.0) for a, b in zip(wl, wt)]
    vl, vm, vt = g.comb(*wl), g.comb(*wm), g.comb(*wt)
    an = g.vmath("ABSOLUTE", c["nobj"])
    f = dict(L=mxv, M=mdv, T=mnv)
    f["lm"] = g.vmath("DOT_PRODUCT", metric, vl, out="Value")
    f["mm"] = g.vmath("DOT_PRODUCT", metric, vm, out="Value")
    f["tm"] = g.vmath("DOT_PRODUCT", metric, vt, out="Value")
    f["nl"] = g.vmath("DOT_PRODUCT", an, vl, out="Value")
    f["nm"] = g.vmath("DOT_PRODUCT", an, vm, out="Value")
    f["nt"] = g.vmath("DOT_PRODUCT", an, vt, out="Value")
    # distance (metres) to the nearest bbox face along each axis
    f["el"] = g.mn(f["lm"], g.sub(mxv, f["lm"]))
    f["em"] = g.mn(f["mm"], g.sub(mdv, f["mm"]))
    f["et"] = g.mn(f["tm"], g.sub(mnv, f["tm"]))
    f["dims"], f["metric"] = dims, metric
    return f


def images(g, P, specs):
    """specs: {key: (png, repeats_per_metre, rotation_z)} -> {key: (R,G,B sockets)} using box projection on P.
    Falls back to noise when a map is missing, so a material never breaks."""
    out = {}
    for k, (png, rep, rot) in specs.items():
        vec = g.mapping(P, rep, rot=(0, 0, rot))
        nd = g.img(png, vec)
        if nd is not None:
            out[k] = g.sepc(nd.outputs[0])
        else:
            out[k] = (g.noise(P, rep * 90, 3.0, 0.6), g.noise(P, rep * 12, 4.0, 0.6), g.noise(P, rep * 40, 3.0, 0.6))
    return out


def line(g, x, p, w_out, w_in):
    """1 on a thin line at x == p (solid within w_in, fades to 0 at w_out)."""
    return g.smooth(g.absv(g.sub(x, p)), w_out, w_in)


def up_mask(g, c, lo=0.30, hi=0.95):
    """1 where the (world) shading normal faces up."""
    _, _, nz = g.sep(c["wN"])
    return g.smooth(nz, lo, hi)


def dust_field(g, c, P, amount=1.0, scale=14.0, lo=0.30, hi=0.92, cover=0.6):
    """Dust accumulation 0..1: up-facing surfaces, broken up by noise (patchy) - multiply by your own strength."""
    up = up_mask(g, c, lo, hi)
    n = g.noise(P, scale, 4.0, 0.55)
    patch = g.smooth(n, 0.62 - cover * 0.35, 0.78 - cover * 0.25)
    return g.mul(g.mul(up, g.add(0.35, g.mul(patch, 0.65))), amount)


def crevice(g, dist=0.025, samples=5, normal=None):
    """1 in crevices / folds (ambient occlusion complement)."""
    return g.inv(g.ao(dist, samples, False, True, normal))


def convex_edge(g, dist=0.008, samples=5):
    """1 on convex edges and corners of closed solids (inside-AO complement)."""
    return g.inv(g.ao(dist, samples, True, True))


def height_sum(g, terms):
    """terms = [(socket_0_to_1, amplitude_metres, midlevel)] -> height field in metres (single bump evaluation)."""
    acc = None
    for h, amp, mid in terms:
        t = g.mul(g.sub(h, mid), amp)
        acc = t if acc is None else g.add(acc, t)
    return acc
