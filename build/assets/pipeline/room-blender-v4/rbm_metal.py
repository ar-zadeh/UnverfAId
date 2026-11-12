"""rbm_metal.py - metal shader library for the XIII Room (v4).   Owner: material agent "metal".

Catalog names delivered (see rb_materials.CATALOG):
    brass_aged  brass_polished  gold_leaf  steel_plate_worn  steel_dark_blued  iron_cast_black
    copper_aged chrome_dull     silver_tarnished  rust_light  pewter

Design
  * Every material is ONE Principled BSDF whose Base Color / Metallic / Roughness / Normal are built by a stack of
    masked layers (clean metal -> patina -> crevice grime -> edge wear -> scratches -> rust -> dust).  Tarnish, dirt,
    rust and dust are dielectric layers (Metallic 0) on top of a conductor, exactly like the real thing.
  * Masks come from the GEOMETRY, so the shader works on any mesh without UVs:
        cavity  = 1 - Ambient Occlusion (outside, only_local)         -> crevice dirt, tarnish, verdigris
        edge    = 1 - Ambient Occlusion (INSIDE, short distance)      -> bright rubbed convex edges / high spots
        up      = Geometry Normal.z (world)                           -> dust on up-facing surfaces
        random  = Object Info Random                                   -> per-object pattern offset / variation
    plus Object-space noise at 4 scales (metres!), box-projected generated scratch / brushed / pit maps
    (assets/mat_metal/*.png, built by assets/mat_metal/gen_textures.py) and Poly Haven rust sets.
  * Everything is in Object coordinates, scale in metres (noise Scale = features per metre).  Bake object scale into
    the mesh (scale = 1) as the SPEC asks, otherwise the patterns stretch.
  * Module switches:  rbm_metal.USE_AO = False  -> cheap mode without the two ray-cast masks;
                      rbm_metal.AO_SAMPLES / BEVEL_SAMPLES  -> quality of the ray-cast masks.
Poly Haven sets used: rusty_metal_02 (rust colour + distribution), metal_plate_02 (scratched dark plate roughness).
"""
import bpy
import os
import math
import rb_materials as RM

HERE = os.path.dirname(os.path.abspath(__file__))
TEXDIR = os.path.join(HERE, "assets", "mat_metal")

USE_AO = True
SCRATCH_GAIN = 0.40        # global strength of the hairline / gouge scratch maps (they look harsher than real wear in raking light)
DEBUG_MASK = None          # name of a mask to show as emission instead of the shader (development aid)
AO_SAMPLES = 6
BEVEL_SAMPLES = 4


# ------------------------------------------------------------------------------------------------ colour helpers
def _lin(c):
    c = c / 255.0
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def S(r, g, b):
    """sRGB 0..255 -> linear RGBA tuple"""
    return (_lin(r), _lin(g), _lin(b), 1.0)


def L(r, g, b):
    return (r, g, b, 1.0)


def _tex(name):
    p = os.path.join(TEXDIR, name)
    return p.replace("\\", "/") if os.path.exists(p) else None


def _ph(asset, key):
    try:
        return RM.polyhaven(asset, "2k").get(key)
    except Exception:
        return None


# ------------------------------------------------------------------------------------------------ node builder
class B:
    """Thin helper around a node tree.  Every method returns OUTPUT SOCKETS (or the node where several are useful)."""

    def __init__(self, nt):
        self.nt = nt
        self.x = -2200
        self.y = 0

    def node(self, idname, label=None, **props):
        n = self.nt.nodes.new(idname)
        for k, v in props.items():
            setattr(n, k, v)
        if label:
            n.label = label
        n.location = (self.x, self.y)
        self.y -= 215
        if self.y < -2150:
            self.y = 0
            self.x += 260
        return n

    def sect(self):
        self.x += 300
        self.y = 0

    def put(self, sock, v):
        if v is None:
            return
        if isinstance(v, bpy.types.NodeSocket):
            self.nt.links.new(v, sock)
            return
        dv = sock.default_value
        if hasattr(dv, "__len__"):
            n = len(dv)
            if not hasattr(v, "__len__"):
                v = (v,) * n
            v = tuple(v)
            if len(v) < n:
                v = v + (1.0,) * (n - len(v))
            sock.default_value = v[:n]
        else:
            sock.default_value = float(v)

    # ---- scalar math ------------------------------------------------------------------
    def math(self, op, a, b=None, c=None, clamp=False):
        n = self.node("ShaderNodeMath", operation=op, use_clamp=clamp)
        self.put(n.inputs[0], a)
        self.put(n.inputs[1], b)
        self.put(n.inputs[2], c)
        return n.outputs[0]

    def add(self, a, b, clamp=False):
        return self.math("ADD", a, b, clamp=clamp)

    def mul(self, a, b, clamp=False):
        return self.math("MULTIPLY", a, b, clamp=clamp)

    def sub(self, a, b, clamp=False):
        return self.math("SUBTRACT", a, b, clamp=clamp)

    def inv(self, a):
        return self.math("SUBTRACT", 1.0, a)

    def mad(self, a, b, c, clamp=False):
        return self.math("MULTIPLY_ADD", a, b, c, clamp=clamp)

    def clamp01(self, a):
        return self.math("ADD", a, 0.0, clamp=True)

    def maxv(self, a, b):
        return self.math("MAXIMUM", a, b)

    def minv(self, a, b):
        return self.math("MINIMUM", a, b)

    def powr(self, a, e):
        return self.math("POWER", a, e)

    def mapr(self, v, lo, hi, to_lo=0.0, to_hi=1.0, smooth=True, clamp=True):
        n = self.node("ShaderNodeMapRange", interpolation_type="SMOOTHSTEP" if smooth else "LINEAR", clamp=clamp)
        self.put(n.inputs[0], v)
        self.put(n.inputs[1], lo)
        self.put(n.inputs[2], hi)
        self.put(n.inputs[3], to_lo)
        self.put(n.inputs[4], to_hi)
        return n.outputs[0]

    def vmath(self, op, a, b=None, scale=None):
        n = self.node("ShaderNodeVectorMath", operation=op)
        self.put(n.inputs[0], a)
        self.put(n.inputs[1], b)
        if scale is not None:
            self.put(n.inputs[3], scale)
        return n

    # ---- mixing -------------------------------------------------------------------------
    def mixf(self, fac, a, b):
        n = self.node("ShaderNodeMix", data_type="FLOAT")
        self.put(n.inputs[0], fac)
        self.put(n.inputs[2], a)
        self.put(n.inputs[3], b)
        return n.outputs[0]

    def mixc(self, fac, a, b, blend="MIX"):
        n = self.node("ShaderNodeMix", data_type="RGBA", blend_type=blend)
        self.put(n.inputs[0], fac)
        self.put(n.inputs[6], a)
        self.put(n.inputs[7], b)
        return n.outputs[2]

    def ramp(self, fac, stops):
        """stops = [(pos, (r,g,b,a)), ...]  -> colour output"""
        n = self.node("ShaderNodeValToRGB")
        cr = n.color_ramp
        while len(cr.elements) > len(stops):
            cr.elements.remove(cr.elements[-1])
        while len(cr.elements) < len(stops):
            cr.elements.new(0.5)
        for e, (p, c) in zip(cr.elements, stops):
            e.position = p
            e.color = c
        self.put(n.inputs[0], fac)
        return n.outputs[0]

    # ---- textures -------------------------------------------------------------------------
    def noise(self, vec, scale, detail=3.0, rough=0.55, dist=0.0, lac=2.0, ntype="FBM"):
        n = self.node("ShaderNodeTexNoise", noise_dimensions="3D", noise_type=ntype, normalize=True)
        self.put(n.inputs["Vector"], vec)
        self.put(n.inputs["Scale"], scale)
        self.put(n.inputs["Detail"], detail)
        self.put(n.inputs["Roughness"], rough)
        self.put(n.inputs["Lacunarity"], lac)
        self.put(n.inputs["Distortion"], dist)
        return n

    def voronoi(self, vec, scale, feature="F1", rand=1.0, smooth=1.0):
        n = self.node("ShaderNodeTexVoronoi", voronoi_dimensions="3D", feature=feature, distance="EUCLIDEAN", normalize=False)
        self.put(n.inputs["Vector"], vec)
        self.put(n.inputs["Scale"], scale)
        self.put(n.inputs["Randomness"], rand)
        if feature == "SMOOTH_F1":
            self.put(n.inputs["Smoothness"], smooth)
        return n

    def image(self, path, vec, tile, cs="Non-Color", blend=0.25, interp="Linear"):
        """Box-projected image; `tile` = metres covered by one repeat.  Returns the node (outputs Color)."""
        if path is None:
            return None
        sc = self.vmath("SCALE", vec, scale=1.0 / tile)
        n = self.node("ShaderNodeTexImage", projection="BOX", projection_blend=blend, interpolation=interp)
        img = bpy.data.images.load(path, check_existing=True)
        img.colorspace_settings.name = cs
        n.image = img
        self.put(n.inputs["Vector"], sc.outputs[0])
        return n

    def sepz(self, vec):
        n = self.node("ShaderNodeSeparateXYZ")
        self.put(n.inputs[0], vec)
        return n.outputs["Z"]

    def sepc(self, col):
        n = self.node("ShaderNodeSeparateColor")
        self.put(n.inputs[0], col)
        return n


# ------------------------------------------------------------------------------------------------ layer stack
class Stack:
    """Composites Base Color / Metallic / Roughness layer by layer (all through masks)."""

    def __init__(self, b, color, metallic=1.0, rough=0.3):
        self.b, self.c, self.m, self.r = b, color, metallic, rough

    def layer(self, mask, color=None, metallic=None, rough=None, rough_add=None, blend="MIX"):
        b = self.b
        if color is not None:
            self.c = b.mixc(mask, self.c, color, blend)
        if metallic is not None:
            self.m = b.mixf(mask, self.m, metallic)
        if rough is not None:
            self.r = b.mixf(mask, self.r, rough)
        if rough_add is not None:
            self.r = b.add(self.r, b.mul(mask, rough_add))


# ------------------------------------------------------------------------------------------------ context / mask library
class Ctx:
    def __init__(self, m):
        self.m = m
        nt = m.node_tree
        nt.nodes.clear()
        self.nt = nt
        self.b = B(nt)
        b = self.b
        self.tc = b.node("ShaderNodeTexCoord", "Coords")
        self.oi = b.node("ShaderNodeObjectInfo", "ObjectInfo")
        self.geo = b.node("ShaderNodeNewGeometry", "Geometry")
        self.rnd = self.oi.outputs["Random"]
        off = b.vmath("SCALE", (17.31, 9.77, 23.9), scale=self.rnd)
        add = b.vmath("ADD", self.tc.outputs["Object"], off.outputs[0])
        self.P = add.outputs[0]
        self._c = {}
        self.masks = {}
        b.sect()

    def dbg(self, name, sock):
        """register a mask for DEBUG_MASK viewing; returns the socket unchanged"""
        self.masks[name] = sock
        return sock

    def cached(self, key, fn):
        if key not in self._c:
            self._c[key] = fn()
        return self._c[key]

    # ---- fields
    def n(self, key, scale, detail=3.0, rough=0.55, dist=0.0):
        """soft noise field 0..1 (centred ~0.5)"""
        return self.cached(("n", key), lambda: self.b.noise(self.P, scale, detail, rough, dist).outputs["Factor"])

    def nc(self, key, scale, detail=3.0, rough=0.55, dist=0.0):
        """noise Colour output (vector 0..1)"""
        return self.cached(("nc", key), lambda: self.b.noise(self.P, scale, detail, rough, dist).outputs["Color"])

    # ---- geometry masks
    def cavity(self, dist=0.015, lo=0.10, hi=0.55, key="cav", local=False):
        def f():
            b = self.b
            if not USE_AO:
                return b.mapr(self.n("cavfb", 40.0), 0.55, 0.8)
            ao = b.node("ShaderNodeAmbientOcclusion", "AO cavity", samples=AO_SAMPLES, inside=False, only_local=local)
            b.put(ao.inputs["Distance"], dist)
            return self.dbg("cav", b.mapr(b.inv(ao.outputs["AO"]), lo, hi))
        return self.cached((key, dist, lo, hi, local), f)

    def edge(self, dist=0.003, lo=0.12, hi=0.55, key="edge"):
        def f():
            b = self.b
            if not USE_AO:
                return b.mapr(self.n("edgefb", 55.0), 0.62, 0.8)
            ao = b.node("ShaderNodeAmbientOcclusion", "AO edge (inside)", samples=AO_SAMPLES, inside=True, only_local=True)
            b.put(ao.inputs["Distance"], dist)
            return self.dbg("edge", b.mapr(b.inv(ao.outputs["AO"]), lo, hi))
        return self.cached((key, dist, lo, hi), f)

    def up(self, lo=0.35, hi=0.92):
        return self.cached(("up", lo, hi), lambda: self.b.mapr(self.b.sepz(self.geo.outputs["Normal"]), lo, hi))

    def bevel_normal(self, radius):
        n = self.b.node("ShaderNodeBevel", "Bevel", samples=BEVEL_SAMPLES)
        self.b.put(n.inputs["Radius"], radius)
        return n.outputs["Normal"]

    # ---- generated maps (None when the PNG is missing -> caller must cope)
    def img(self, key, fname, tile, offset=(0.0, 0.0, 0.0), cs="Non-Color"):
        def f():
            p = _tex(fname)
            if p is None:
                return None
            vec = self.P
            if any(offset):
                vec = self.b.vmath("ADD", self.P, offset).outputs[0]
            nd = self.b.image(p, vec, tile, cs)
            return nd.outputs["Color"]
        return self.cached(("img", key, fname, tile), f)

    def image_abs(self, key, path, tile, offset=(0.0, 0.0, 0.0), cs="Non-Color"):
        """box-projected image from an absolute path (Poly Haven maps); None if the file is missing"""
        def f():
            if not path or not os.path.exists(path):
                return None
            vec = self.P
            if any(offset):
                vec = self.b.vmath("ADD", self.P, offset).outputs[0]
            return self.b.image(path.replace("\\", "/"), vec, tile, cs).outputs["Color"]
        return self.cached(("imgabs", key, tile), f)

    def scratch_fine(self, tile=0.45):
        return self.img("sf", "scratch_fine_2k.png", tile, (0.31, 0.17, 0.0))

    def scratch_deep(self, tile=1.0):
        return self.img("sd", "scratch_deep_2k.png", tile, (0.11, 0.53, 0.29))

    def scratches(self, tile_f=0.45, tile_d=1.0, kf=1.5, kd=1.2):
        """combined hairline + gouge scratch mask 0..1 (socket; constant 0 when the maps are missing)"""
        def f():
            b = self.b
            sf = self.scratch_fine(tile_f)
            sd = self.scratch_deep(tile_d)
            if sf is None or sd is None:                       # maps missing -> constant 0 (no scratches)
                z = b.node("ShaderNodeValue", "no scratch maps")
                z.outputs[0].default_value = 0.0
                return z.outputs[0]
            return b.clamp01(b.mul(b.add(b.mul(sf, kf), b.mul(sd, kd)), SCRATCH_GAIN))
        return self.cached(("scr", tile_f, tile_d, kf, kd), f)

    def brushed(self, tile=0.5):
        return self.img("br", "brushed_2k.png", tile, (0.07, 0.0, 0.41))

    def pits(self, tile=0.8):
        return self.img("pt", "pitting_2k.png", tile, (0.23, 0.61, 0.0))

    def freckles(self, key, scale, density, r0=0.06, r1=0.16):
        """random tiny round specks.  scale = cells per metre, density = fraction of cells with a speck, r in cell units."""
        def f():
            b = self.b
            v = b.voronoi(self.P, scale, "F1")
            sc = b.sepc(v.outputs["Color"])
            keep = b.math("LESS_THAN", sc.outputs["Red"], density)
            rad = b.mapr(sc.outputs["Green"], 0.0, 1.0, r0, r1, smooth=False)
            dot = b.inv(b.mapr(v.outputs["Distance"], b.mul(rad, 0.55), rad))
            return b.mul(dot, keep)
        return self.cached(("fr", key), f)

    # ---- final shader
    def finish(self, st, height=None, bump=(1.0, 0.0006), aniso=0.0, aniso_rot=0.0, bevel=0.0015, tangent_axis="Z",
               thin_film=None, spec_tint=None, view=((0.6, 0.6, 0.6), 0.4, 1.0)):
        b = self.b
        b.sect()
        if DEBUG_MASK and DEBUG_MASK in self.masks:
            em = b.node("ShaderNodeEmission", "DEBUG " + DEBUG_MASK)
            b.put(em.inputs["Color"], self.masks[DEBUG_MASK])
            out = b.node("ShaderNodeOutputMaterial", "Output")
            self.nt.links.new(em.outputs[0], out.inputs["Surface"])
            return em
        bs = b.node("ShaderNodeBsdfPrincipled", "Principled")
        b.put(bs.inputs["Base Color"], st.c)
        b.put(bs.inputs["Metallic"], st.m)
        r = st.r
        if isinstance(r, bpy.types.NodeSocket):
            r = b.mapr(r, 0.0, 1.0, 0.035, 1.0, smooth=False)
        else:
            r = max(0.035, float(r))
        b.put(bs.inputs["Roughness"], r)
        nrm = None
        if bevel and USE_AO:
            nrm = self.bevel_normal(bevel)
        if height is not None:
            bn = b.node("ShaderNodeBump", "Bump")
            b.put(bn.inputs["Strength"], bump[0])
            b.put(bn.inputs["Distance"], bump[1])
            b.put(bn.inputs["Height"], height)
            b.put(bn.inputs["Normal"], nrm)
            nrm = bn.outputs["Normal"]
        if nrm is not None:
            b.put(bs.inputs["Normal"], nrm)
        if aniso:
            tg = b.node("ShaderNodeTangent", "Tangent", direction_type="RADIAL", axis=tangent_axis)
            b.put(bs.inputs["Anisotropic"], aniso)
            b.put(bs.inputs["Anisotropic Rotation"], aniso_rot)
            b.put(bs.inputs["Tangent"], tg.outputs["Tangent"])
        if thin_film:
            b.put(bs.inputs["Thin Film Thickness"], thin_film[0])
            b.put(bs.inputs["Thin Film IOR"], thin_film[1])
        if spec_tint is not None:
            b.put(bs.inputs["Specular Tint"], spec_tint)
        out = b.node("ShaderNodeOutputMaterial", "Output")
        self.nt.links.new(bs.outputs["BSDF"], out.inputs["Surface"])
        # viewport display
        try:
            self.m.diffuse_color = (*view[0], 1.0)
            self.m.metallic = view[2]
            self.m.roughness = view[1]
        except Exception:
            pass
        return bs


# ------------------------------------------------------------------------------------------------ shared building blocks
def dust_layer(c, st, strength=0.5, rough=0.92, color=None, edge=None):
    """soft grey-brown dust that settles on up-facing surfaces (and is wiped off the sharp edges)."""
    b = c.b
    color = color or S(104, 100, 94)
    up = c.up(0.30, 0.90)
    nz = b.mapr(c.n("dust", 22.0, 4.0, 0.6), 0.30, 0.72)
    nz2 = b.mapr(c.n("dust2", 140.0, 2.0, 0.5), 0.25, 0.75)
    m = b.mul(b.mul(up, b.mad(nz, 0.7, 0.3)), b.mad(nz2, 0.5, 0.5))
    if edge is not None:
        m = b.mul(m, b.inv(b.mul(edge, 0.85)))
    m = b.mul(m, strength, clamp=True)
    st.layer(m, color=color, metallic=0.0, rough=rough)
    return m


# =================================================================================================================
#                                           THE MATERIALS
# =================================================================================================================
@RM.register("brass_aged")
def _brass_aged(m):
    """Dark antique brass: brown oxide film over most of the surface, black-green tarnish in the recesses and in small
    corrosion spots, bright rubbed highlights on edges and high spots, fine scratches showing golden metal."""
    c = Ctx(m)
    b = c.b
    nXL = c.n("XL", 3.0, 2.0, 0.5)
    nL = c.n("L", 11.0, 5.0, 0.62, 0.35)           # patina patches 3-10 cm, organic edges
    nM = c.n("M", 40.0, 4.0, 0.6, 0.3)
    nF = c.n("F", 190.0, 3.0, 0.6)
    nS = c.n("S", 85.0, 2.0, 0.5)
    cav = c.cavity(0.012, 0.10, 0.60)
    edge = c.edge(0.0030, 0.10, 0.65)
    scr = c.scratches(0.60, 1.0, 1.0, 0.45)

    # clean metal colour: brass alloy varies a little from part to part (and within a part)
    base = b.mixc(b.mapr(nXL, 0.35, 0.65), S(232, 200, 128), S(214, 172, 108))
    st = Stack(b, base, 1.0, b.mad(nS, 0.16, 0.22))

    # wear = clean bright metal (edges, high spots, scratches, random rub marks)
    rub = b.mapr(b.mad(nM, 0.6, nL), 0.64, 0.80)
    wear = b.clamp01(b.add(b.add(b.mul(edge, 1.25), b.mul(scr, 1.0)), b.mul(rub, 0.55)))
    # brown oxide film (dielectric-ish): patchy, thicker in the low spots
    cover = b.mapr(b.mad(nL, 0.65, b.mul(nXL, 0.35)), 0.40, 0.58)
    film = b.clamp01(b.add(cover, b.mul(cav, 0.75)))
    film = b.mul(film, b.inv(b.mul(wear, 0.95)))
    oxide = b.ramp(b.mapr(b.mad(nM, 0.6, b.mul(nF, 0.4)), 0.30, 0.70), [(0.0, S(58, 40, 24)), (0.55, S(86, 60, 34)), (1.0, S(116, 86, 46))])
    st.layer(film, color=oxide, metallic=0.30, rough=b.mad(nF, 0.28, 0.40))
    # corrosion spots: small dark brown-green freckles with sharp edges
    sp = c.freckles("spots", 140.0, 0.22, 0.10, 0.34)
    sp = b.mul(sp, b.mapr(nL, 0.38, 0.55, 0.2, 1.0))
    sp = b.mul(sp, b.inv(b.mul(wear, 0.8)))
    st.layer(b.mul(sp, 0.9), color=S(34, 30, 20), metallic=0.0, rough=0.7)
    # black-green sulphide / verdigris in the deepest crevices
    deep = b.mul(b.mapr(cav, 0.35, 0.95), b.mapr(b.mad(nM, 0.5, nF), 0.35, 0.8, 0.55, 1.0))
    deep = b.mul(deep, b.inv(b.mul(edge, 0.9)))
    gk = b.mixc(b.mapr(nF, 0.35, 0.7), S(26, 34, 26), S(34, 58, 48))
    st.layer(deep, color=gk, metallic=0.0, rough=0.82)
    # rubbed bright metal (re-applied over the film where wear is strong)
    st.layer(b.mapr(wear, 0.30, 0.85), color=S(246, 220, 150), metallic=1.0, rough=0.20)
    dust_layer(c, st, 0.20, edge=edge)

    h = b.mad(nF, 0.10, b.add(b.mul(nM, 0.08), b.mul(film, 0.06)))
    h = b.sub(h, b.mul(scr, 0.25))
    c.finish(st, height=h, bump=(1.0, 0.0008), aniso=0.25, aniso_rot=0.0, view=((0.45, 0.30, 0.10), 0.4, 1.0))


@RM.register("brass_polished")
def _brass_polished(m):
    """Bright, hand-worn brass (door knob, nailheads, plaque): warm yellow, low roughness with fingerprint smudges,
    hairline scratches, a thin dark tarnish film creeping out of the crevices."""
    c = Ctx(m)
    b = c.b
    nXL = c.n("XL", 3.5, 2.0, 0.5)
    nL = c.n("L", 14.0, 4.0, 0.6, 0.3)
    nM = c.n("M", 45.0, 3.0, 0.55, 0.2)
    nF = c.n("F", 220.0, 2.0, 0.5)
    nSm = c.n("smudge", 70.0, 3.0, 0.6, 0.35)
    cav = c.cavity(0.010, 0.10, 0.55)
    edge = c.edge(0.002, 0.10, 0.60)
    scr = c.scratches(0.55, 1.0, 1.0, 0.45)

    base = b.mixc(b.mapr(nXL, 0.35, 0.65), S(250, 220, 146), S(244, 208, 130))
    smudge = b.mapr(nSm, 0.42, 0.68)
    st = Stack(b, base, 1.0, b.mad(smudge, 0.20, 0.13))            # 0.13 clean .. 0.33 smudged
    # light tarnish film: dull brown-gold haze in recesses and on the low-use areas
    film = b.clamp01(b.add(b.mapr(b.mad(nL, 0.7, b.mul(nXL, 0.3)), 0.52, 0.72, 0.0, 0.55), b.mul(cav, 0.95)))
    film = b.mul(film, b.inv(b.mul(b.clamp01(b.add(b.mul(edge, 1.2), b.mul(scr, 0.8))), 0.9)))
    st.layer(film, color=S(112, 80, 40), metallic=0.5, rough=b.mad(nF, 0.25, 0.36))
    sp = c.freckles("spots", 160.0, 0.12, 0.08, 0.26)
    st.layer(b.mul(b.mul(sp, b.mapr(nL, 0.45, 0.62, 0.0, 1.0)), 0.8), color=S(46, 36, 24), metallic=0.0, rough=0.65)
    deep = b.mul(b.mapr(cav, 0.45, 1.0), b.inv(b.mul(edge, 0.9)))
    st.layer(deep, color=S(36, 30, 22), metallic=0.0, rough=0.7)
    st.layer(b.mapr(b.add(b.mul(edge, 1.1), b.mul(scr, 0.4)), 0.35, 0.9), color=S(255, 232, 168), metallic=1.0, rough=0.10)
    dust_layer(c, st, 0.12, edge=edge)
    h = b.sub(b.mul(nF, 0.03), b.mul(scr, 0.2))
    c.finish(st, height=h, bump=(1.0, 0.0005), aniso=0.15, view=((0.72, 0.46, 0.10), 0.2, 1.0))


@RM.register("gold_leaf")
def _gold_leaf(m):
    """Antique oil gilding (picture frames, fillets): warm burnished gold, dark antiquing glaze in the relief,
    patchy hairline craquelure, and red bole (clay) showing where the leaf has rubbed through at edges."""
    c = Ctx(m)
    b = c.b
    nXL = c.n("XL", 3.0, 2.0, 0.5)
    nL = c.n("L", 10.0, 4.0, 0.6, 0.3)
    nM = c.n("M", 38.0, 4.0, 0.58, 0.3)
    nF = c.n("F", 170.0, 3.0, 0.6)
    cav = c.cavity(0.012, 0.08, 0.55)
    edge = c.edge(0.0030, 0.08, 0.60)
    scr = c.scratches(0.60, 1.0, 0.9, 0.45)
    # craquelure: hairline cracks, only in patches, warped so they wander and branch irregularly
    warp = b.vmath("ADD", c.P, b.vmath("SCALE", b.vmath("SUBTRACT", c.nc("warp", 260.0, 2.0, 0.5), (0.5, 0.5, 0.5)).outputs[0], scale=0.012).outputs[0])
    vor = b.voronoi(warp.outputs[0], 240.0, "DISTANCE_TO_EDGE")
    crack = b.inv(b.mapr(vor.outputs["Distance"], 0.0, 0.028))
    crack = b.mul(crack, b.mapr(b.mad(nL, 0.7, b.mul(nM, 0.3)), 0.46, 0.60))

    base = b.mixc(b.mapr(nXL, 0.3, 0.7), S(248, 206, 116), S(240, 192, 102))
    st = Stack(b, base, 1.0, b.mad(nM, 0.16, 0.24))
    # glaze / dirt in the relief: dark brown, dielectric, satin
    glaze = b.mul(b.mapr(cav, 0.12, 0.75), b.mapr(b.mad(nM, 0.5, nF), 0.25, 0.7, 0.6, 1.0))
    glaze = b.mul(glaze, b.inv(b.mul(edge, 0.8)))
    st.layer(glaze, color=S(58, 36, 18), metallic=0.1, rough=0.55)
    # general toning: thin brown glaze patches
    tone = b.mul(b.mapr(b.mad(nL, 0.6, nXL), 0.52, 0.72), 0.55)
    st.layer(tone, color=S(150, 104, 52), metallic=0.7, rough=0.40)
    # worn through: bole (red-brown clay) then gesso
    wear = b.clamp01(b.add(b.add(b.mul(edge, 1.3), b.mul(scr, 0.8)), b.mul(b.mapr(nM, 0.70, 0.84), 0.6)))
    bole = b.mixc(b.mapr(nF, 0.4, 0.7), S(122, 48, 30), S(150, 66, 38))
    st.layer(b.mapr(wear, 0.45, 0.85), color=bole, metallic=0.0, rough=0.62)
    gesso = b.mul(b.mapr(wear, 0.85, 1.0), b.mapr(nF, 0.5, 0.75))
    st.layer(gesso, color=S(170, 150, 120), metallic=0.0, rough=0.8)
    st.layer(b.mul(crack, 0.55), color=S(84, 44, 22), metallic=0.0, rough=0.7)
    # burnished highs
    st.layer(b.mul(b.mapr(edge, 0.2, 0.5), b.inv(b.mapr(wear, 0.4, 0.8))), color=S(255, 230, 160), metallic=1.0, rough=0.16)
    dust_layer(c, st, 0.22, edge=edge)
    h = b.sub(b.mul(nF, 0.05), b.mul(crack, 0.10))
    c.finish(st, height=h, bump=(1.0, 0.0006), aniso=0.0, view=((0.79, 0.51, 0.08), 0.3, 1.0))


@RM.register("steel_plate_worn")
def _steel_plate_worn(m):
    """Robot armour: hammered silver steel (soft dent reflections), hazy patina patches, dark holes and pits, hairline
    scratches, grime in the seams, bright rolled edges, tiny rust freckles, a little dust.  Fairly glossy
    (roughness ~0.2-0.3) with streaky highlights along the limbs."""
    c = Ctx(m)
    b = c.b
    nXL = c.n("XL", 3.0, 2.0, 0.5)
    nP = c.n("P", 15.0, 4.0, 0.55, 0.5)
    nP2 = c.n("P2", 52.0, 3.0, 0.55, 0.3)
    nF = c.n("F", 210.0, 3.0, 0.6)
    nS = c.n("S", 60.0, 2.0, 0.5, 0.3)
    cav = c.cavity(0.02, 0.10, 0.58)
    edge = c.edge(0.003, 0.10, 0.62)
    scr = c.scratches(0.50, 1.0, 1.4, 0.45)
    br = c.brushed(0.45)
    holes = c.pits(1.2)

    base = b.mixc(b.mapr(nXL, 0.3, 0.7), S(206, 208, 212), S(190, 192, 198))
    rough0 = b.mad(nS, 0.12, 0.17)
    if br is not None:
        rough0 = b.add(rough0, b.mul(b.sub(br, 0.5), 0.10))
    st = Stack(b, base, 1.0, rough0)
    # hazy / dull patina patches (slightly darker, rougher) - soft edged
    patch = b.clamp01(b.add(b.mapr(nP, 0.52, 0.60), b.mul(b.mapr(nP2, 0.58, 0.66), 0.4)))
    st.layer(b.mul(patch, 0.75), color=S(148, 148, 154), metallic=1.0, rough=b.mad(nS, 0.20, 0.34))
    # oily dark smears
    oil = b.mapr(b.add(b.mul(nP, 0.5), b.mul(c.n("oil", 6.0, 3.0, 0.55, 0.5), 0.5)), 0.60, 0.70)
    st.layer(b.mul(oil, 0.6), color=S(56, 56, 60), metallic=0.7, rough=0.22)
    # crevice grime
    grime = b.mul(b.mapr(cav, 0.12, 0.8), b.mapr(b.mad(nP2, 0.6, nF), 0.2, 0.7, 0.55, 1.0))
    st.layer(grime, color=S(24, 20, 18), metallic=0.15, rough=0.70)
    # holes & pits (near black), with a thin bright rim effect from the bump
    if holes is not None:
        hm = b.mapr(holes, 0.30, 0.65)
        hm = b.mul(hm, b.mapr(c.n("holemask", 8.0, 2.0, 0.5), 0.30, 0.5, 0.25, 1.0))
        st.layer(hm, color=S(14, 13, 13), metallic=0.0, rough=0.62)
    # rust freckles, mostly near seams and patches
    fr = c.freckles("rust", 85.0, 0.05)
    fr = b.mul(fr, b.mapr(b.mad(nP, 0.5, cav), 0.3, 0.8, 0.4, 1.0))
    st.layer(b.mul(fr, 0.9), color=b.mixc(b.mapr(nF, 0.3, 0.7), S(128, 56, 24), S(92, 40, 20)), metallic=0.0, rough=0.88)
    # hairline scratches: lighter, rougher lines
    st.layer(b.mul(scr, 0.6), color=S(238, 238, 242), metallic=1.0, rough=0.42)
    # rubbed bright rolled edges
    st.layer(b.mapr(edge, 0.25, 0.80), color=S(246, 247, 250), metallic=1.0, rough=0.16)
    dust_layer(c, st, 0.26, edge=edge)
    # dents: broad low-frequency bump (the soft reflection blotches of hammered plate) + fine micro detail
    h = b.add(b.mul(nP, 3.2), b.mul(nP2, 0.9))
    h = b.add(h, b.mul(nF, 0.20))
    h = b.sub(h, b.mul(scr, 0.35))
    if holes is not None:
        h = b.sub(h, b.mul(holes, 1.4))
    if br is not None:
        h = b.add(h, b.mul(b.sub(br, 0.5), 0.15))
    c.finish(st, height=h, bump=(1.0, 0.0010), aniso=0.30, view=((0.49, 0.50, 0.53), 0.25, 1.0))


@RM.register("steel_dark_blued")
def _steel_dark_blued(m):
    """Dark gunmetal / blued steel of the robot's joints, pipes, fingers and internals: oily, glossy, near black
    in the recesses, silver where the edges are rubbed, fine bright scratches."""
    c = Ctx(m)
    b = c.b
    nL = c.n("L", 4.0, 3.0, 0.5)
    nM = c.n("M", 30.0, 3.0, 0.55, 0.3)
    nF = c.n("F", 190.0, 3.0, 0.6)
    nSm = c.n("smear", 14.0, 3.0, 0.55, 0.6)
    cav = c.cavity(0.015, 0.1, 0.6)
    edge = c.edge(0.003, 0.1, 0.6)
    scr = c.scratches(0.40, 0.9, 1.4, 0.45)
    br = c.brushed(0.4)
    rough0 = b.mad(nM, 0.20, 0.20)
    if br is not None:
        rough0 = b.add(rough0, b.mul(b.sub(br, 0.5), 0.10))
    st = Stack(b, b.mixc(b.mapr(nL, 0.3, 0.7), S(104, 110, 128), S(86, 92, 108)), 1.0, rough0)
    # patchy darker oxide / grease
    ox = b.mapr(b.mad(nSm, 0.6, nM), 0.40, 0.72)
    st.layer(b.mul(ox, 0.8), color=S(42, 43, 50), metallic=0.85, rough=b.mad(nF, 0.25, 0.30))
    # greasy glossy smears (low roughness, darker)
    st.layer(b.mul(b.mapr(nSm, 0.62, 0.74), 0.6), color=S(30, 30, 33), metallic=0.5, rough=0.14)
    st.layer(b.mul(b.mapr(cav, 0.10, 0.80), 0.92), color=S(15, 14, 14), metallic=0.25, rough=0.62)
    st.layer(b.mapr(edge, 0.20, 0.80), color=S(196, 200, 210), metallic=1.0, rough=0.22)
    st.layer(b.mul(scr, 0.65), color=S(176, 182, 196), metallic=1.0, rough=0.42)
    dust_layer(c, st, 0.24, edge=edge)
    h = b.sub(b.mul(nF, 0.22), b.mul(scr, 0.30))
    c.finish(st, height=h, bump=(1.0, 0.0006), aniso=0.2, view=((0.04, 0.04, 0.05), 0.30, 1.0))


@RM.register("iron_cast_black")
def _iron_cast_black(m):
    """Stove-blacked cast iron (coat stand, grate, hinges): satin black coating with a sand-cast grain, rubbed to a
    soft graphite sheen on edges and handled spots, rust blooms in crevices, dust on top."""
    c = Ctx(m)
    b = c.b
    nL = c.n("L", 5.0, 3.0, 0.55)
    nM = c.n("M", 24.0, 4.0, 0.6, 0.3)
    nF = c.n("F", 260.0, 3.0, 0.65)
    nG = c.n("grain", 900.0, 1.0, 0.5)
    cav = c.cavity(0.015, 0.1, 0.6)
    edge = c.edge(0.003, 0.1, 0.65)
    scr = c.scratches(0.45, 1.0, 1.0, 0.45)
    # bare cast iron (shows at wear): dark steel grey
    st = Stack(b, S(138, 138, 142), 1.0, b.mad(nM, 0.22, 0.34))
    # the black coating, applied thinly: covers everything except where it has been worn off
    rub = b.mapr(b.mad(nM, 0.7, nF), 0.62, 0.86)
    wear = b.clamp01(b.add(b.add(b.mul(edge, 1.3), b.mul(scr, 0.9)), b.mul(rub, 0.9)))
    coat = b.inv(b.mapr(wear, 0.30, 0.80))
    coat_col = b.mixc(b.mapr(nF, 0.35, 0.65), S(24, 24, 26), S(33, 33, 36))
    st.layer(coat, color=coat_col, metallic=0.05, rough=b.mad(nF, 0.20, 0.42))
    # graphite sheen where the coating is half worn (soft grey metal)
    sheen = b.mul(b.mapr(wear, 0.25, 0.65), b.inv(b.mapr(wear, 0.75, 1.0)))
    st.layer(b.mul(sheen, 0.75), color=S(78, 78, 84), metallic=1.0, rough=0.34)
    # rust blooms: orange-brown, in crevices and random freckles
    fr = c.freckles("rust", 70.0, 0.10)
    bloom = b.clamp01(b.add(b.mul(fr, 0.8), b.mul(b.mapr(b.mad(cav, 0.7, b.mul(nM, 0.5)), 0.55, 0.95), 0.55)))
    st.layer(b.mul(bloom, 0.75), color=b.mixc(b.mapr(nF, 0.3, 0.7), S(120, 56, 26), S(86, 44, 24)), metallic=0.0, rough=0.9)
    st.layer(b.mul(b.mapr(cav, 0.2, 0.9), 0.7), color=S(12, 10, 10), metallic=0.0, rough=0.8)
    dust_layer(c, st, 0.34, edge=edge)
    h = b.add(b.mul(nG, 0.45), b.mul(b.mapr(nM, 0.3, 0.7), 0.22))
    h = b.sub(h, b.mul(scr, 0.25))
    c.finish(st, height=h, bump=(1.0, 0.0009), aniso=0.0, view=((0.015, 0.015, 0.017), 0.55, 1.0))


@RM.register("copper_aged")
def _copper_aged(m):
    """Copper wire / fittings: warm pink metal under dark cuprite oxide, blue-green verdigris crust growing out of the
    recesses and in random patches, bright rubbed edges."""
    c = Ctx(m)
    b = c.b
    nL = c.n("L", 6.0, 3.0, 0.55)
    nM = c.n("M", 28.0, 4.0, 0.6, 0.35)
    nF = c.n("F", 160.0, 3.0, 0.6)
    nV = c.n("verd", 16.0, 4.0, 0.6, 0.6)
    cav = c.cavity(0.012, 0.1, 0.6)
    edge = c.edge(0.0025, 0.1, 0.65)
    scr = c.scratches(0.35, 0.9, 1.0, 0.45)
    st = Stack(b, b.mixc(b.mapr(nL, 0.3, 0.7), S(236, 168, 140), S(214, 140, 112)), 1.0, b.mad(nM, 0.18, 0.22))
    wear = b.clamp01(b.add(b.mul(edge, 1.2), b.mul(scr, 0.8)))
    # dark brown cuprite film over most of it
    ox = b.mul(b.clamp01(b.add(b.mapr(b.mad(nL, 0.6, b.mul(nM, 0.4)), 0.34, 0.58), b.mul(cav, 0.6))), b.inv(b.mul(wear, 0.9)))
    st.layer(ox, color=b.mixc(b.mapr(nF, 0.3, 0.7), S(74, 40, 28), S(104, 56, 36)), metallic=0.35, rough=b.mad(nF, 0.25, 0.46))
    # verdigris crust: pale turquoise, powdery, dielectric
    crust = b.clamp01(b.add(b.mapr(nV, 0.52, 0.66), b.mul(b.mapr(cav, 0.25, 0.9), 0.85)))
    crust = b.mul(crust, b.inv(b.mul(wear, 0.8)))
    crust = b.mul(crust, b.mapr(b.mad(nF, 0.7, nM), 0.25, 0.55, 0.55, 1.0))
    vcol = b.ramp(b.mapr(b.mad(nM, 0.6, nF), 0.25, 0.75), [(0.0, S(52, 112, 96)), (0.5, S(78, 150, 128)), (1.0, S(120, 184, 160))])
    st.layer(crust, color=vcol, metallic=0.0, rough=0.82)
    st.layer(b.mapr(wear, 0.3, 0.9), color=S(250, 190, 164), metallic=1.0, rough=0.22)
    dust_layer(c, st, 0.2, edge=edge)
    h = b.add(b.mul(nF, 0.25), b.mul(crust, 0.45))
    h = b.sub(h, b.mul(scr, 0.2))
    c.finish(st, height=h, bump=(1.0, 0.0008), aniso=0.1, view=((0.35, 0.115, 0.045), 0.40, 1.0))


@RM.register("chrome_dull")
def _chrome_dull(m):
    """Dulled chrome / nickel (bearing rings, tool steel, fittings): hazy mirror, swirl scratches, foxing pits with
    brown rust halos, smudges, brass showing at chipped edges."""
    c = Ctx(m)
    b = c.b
    nL = c.n("L", 5.0, 3.0, 0.5)
    nM = c.n("M", 30.0, 3.0, 0.55, 0.3)
    nF = c.n("F", 200.0, 2.0, 0.5)
    nSm = c.n("smudge", 40.0, 3.0, 0.6, 0.5)
    cav = c.cavity(0.012, 0.1, 0.6)
    edge = c.edge(0.0025, 0.1, 0.65)
    scr = c.scratches(0.40, 0.9, 1.6, 0.45)
    br = c.brushed(0.4)
    smudge = b.mapr(nSm, 0.40, 0.68)
    haze = b.mapr(nL, 0.35, 0.70)
    rough0 = b.add(b.mad(smudge, 0.20, 0.10), b.mul(haze, 0.08))
    if br is not None:
        rough0 = b.add(rough0, b.mul(b.sub(br, 0.5), 0.05))
    base = b.mixc(b.mapr(nL, 0.3, 0.7), S(206, 208, 210), S(194, 197, 202))
    st = Stack(b, base, 1.0, rough0)
    # foxing: brown pitted spots with halo
    fox = c.freckles("fox", 60.0, 0.12, 0.10, 0.28)
    halo = b.mul(b.mapr(b.mad(nM, 0.6, fox), 0.45, 0.95), b.mapr(nL, 0.4, 0.62, 0.3, 1.0))
    st.layer(b.mul(halo, 0.5), color=S(120, 98, 82), metallic=0.8, rough=0.45)
    st.layer(b.mul(fox, 0.85), color=S(54, 34, 22), metallic=0.0, rough=0.8)
    st.layer(b.mul(b.mapr(cav, 0.15, 0.85), 0.8), color=S(28, 26, 24), metallic=0.3, rough=0.6)
    # swirl scratches: rougher & slightly darker
    st.layer(b.mul(scr, 0.7), color=S(176, 178, 182), metallic=1.0, rough=0.5)
    # chipped plating shows brass at the very edges
    chip = b.mul(b.mapr(edge, 0.55, 0.95), b.mapr(nM, 0.45, 0.65))
    st.layer(chip, color=S(212, 168, 110), metallic=1.0, rough=0.3)
    dust_layer(c, st, 0.22, edge=edge)
    h = b.sub(b.mul(nF, 0.12), b.mul(scr, 0.30))
    c.finish(st, height=h, bump=(1.0, 0.0004), aniso=0.12, view=((0.6, 0.6, 0.62), 0.25, 1.0))


@RM.register("silver_tarnished")
def _silver_tarnished(m):
    """Tarnished silver (ashtray, candelabra alternative): bright metal with sulphide tarnish going gold -> purple
    -> blue -> black, heaviest in the recesses; polished edges; fine polishing scratches."""
    c = Ctx(m)
    b = c.b
    nL = c.n("L", 5.0, 3.0, 0.55)
    nM = c.n("M", 24.0, 4.0, 0.6, 0.4)
    nF = c.n("F", 180.0, 3.0, 0.6)
    cav = c.cavity(0.012, 0.1, 0.6)
    edge = c.edge(0.0025, 0.1, 0.65)
    scr = c.scratches(0.40, 0.9, 1.2, 0.45)
    st = Stack(b, S(238, 234, 226), 1.0, b.mad(nM, 0.16, 0.20))
    wear = b.clamp01(b.add(b.mul(edge, 1.25), b.mul(scr, 0.6)))
    # tarnish thickness 0..1
    t = b.clamp01(b.add(b.mad(b.mapr(nL, 0.30, 0.70), 0.55, b.mul(b.mapr(nM, 0.35, 0.70), 0.25)), b.mul(cav, 0.85)))
    t = b.mul(t, b.inv(b.mul(wear, 0.92)))
    tcol = b.ramp(t, [(0.0, S(238, 234, 226)), (0.18, S(196, 170, 112)), (0.36, S(128, 84, 98)), (0.55, S(66, 70, 108)),
                      (0.78, S(38, 40, 52)), (1.0, S(20, 18, 18))])
    st.layer(b.mapr(t, 0.05, 0.30), color=tcol, metallic=b.mapr(t, 0.3, 1.0, 1.0, 0.25), rough=b.mad(nF, 0.30, b.mad(t, 0.2, 0.22)))
    st.layer(b.mapr(wear, 0.35, 0.9), color=S(248, 246, 240), metallic=1.0, rough=0.14)
    dust_layer(c, st, 0.2, edge=edge)
    h = b.sub(b.mul(nF, 0.15), b.mul(scr, 0.25))
    c.finish(st, height=h, bump=(1.0, 0.0004), aniso=0.1, view=((0.4, 0.39, 0.36), 0.3, 1.0))


@RM.register("rust_light")
def _rust_light(m):
    """Light surface rust on dull steel: orange-brown freckles and blooms (distribution + colour from Poly Haven
    rusty_metal_02, broken up with noise), dark pitted steel between, powdery and rough."""
    c = Ctx(m)
    b = c.b
    nL = c.n("L", 6.0, 3.0, 0.55)
    nM = c.n("M", 30.0, 4.0, 0.6, 0.35)
    nF = c.n("F", 190.0, 3.0, 0.6)
    cav = c.cavity(0.012, 0.1, 0.6)
    edge = c.edge(0.003, 0.1, 0.65)
    scr = c.scratches(0.45, 1.0, 1.0, 0.45)
    diff = c.image_abs("rm02d", _ph("rusty_metal_02", "diff"), 0.70, (0.37, 0.21, 0.0), "sRGB")
    disp = c.image_abs("rm02h", _ph("rusty_metal_02", "disp"), 0.70, (0.37, 0.21, 0.0), "Non-Color")
    pit = c.pits(0.7)
    # rust coverage from the photo-scanned map (orange = rust, pale = bare) + procedural breakup + crevices/edges
    cover = b.mapr(b.mad(nL, 0.55, b.mul(nM, 0.45)), 0.40, 0.62)
    if diff is not None:
        sp = b.sepc(diff)
        redness = b.mapr(b.sub(sp.outputs["Red"], sp.outputs["Blue"]), 0.04, 0.28)
        cover = b.clamp01(b.add(b.mul(redness, 0.75), b.mul(cover, 0.5)))
    cover = b.clamp01(b.add(cover, b.add(b.mul(b.mapr(cav, 0.2, 0.9), 0.5), b.mul(b.mapr(edge, 0.3, 0.9), 0.3))))
    # bare steel: dark, dull, slightly blue grey
    st = Stack(b, b.mixc(b.mapr(nL, 0.3, 0.7), S(120, 120, 124), S(96, 96, 100)), 1.0, b.mad(nM, 0.22, 0.40))
    st.layer(b.mul(b.mapr(nM, 0.55, 0.75), 0.5), color=S(46, 46, 48), metallic=0.8, rough=0.55)
    # rust: three-tone ramp driven by the map brightness / noise
    tone = b.mapr(b.mad(nF, 0.5, b.mul(nM, 0.5)), 0.30, 0.72)
    rcol = b.ramp(tone, [(0.0, S(78, 34, 18)), (0.5, S(138, 66, 30)), (1.0, S(176, 92, 40))])
    if diff is not None:
        rcol = b.mixc(0.45, rcol, diff)
    st.layer(b.mapr(cover, 0.25, 0.65), color=rcol, metallic=0.0, rough=b.mad(nF, 0.20, 0.72))
    # pits and darker rust-black in the crevices
    if pit is not None:
        st.layer(b.mul(b.mapr(pit, 0.3, 0.8), 0.7), color=S(30, 18, 12), metallic=0.0, rough=0.85)
    st.layer(b.mul(b.mapr(cav, 0.3, 1.0), 0.6), color=S(22, 14, 10), metallic=0.0, rough=0.85)
    st.layer(b.mul(scr, 0.5), color=S(150, 150, 154), metallic=1.0, rough=0.5)
    dust_layer(c, st, 0.2, edge=edge)
    h = b.add(b.mul(nF, 0.35), b.mul(cover, 0.30))
    if disp is not None:
        h = b.add(h, b.mul(disp, 0.5))
    if pit is not None:
        h = b.sub(h, b.mul(pit, 0.6))
    c.finish(st, height=h, bump=(1.0, 0.0010), view=((0.15, 0.038, 0.012), 0.8, 0.3))


@RM.register("pewter")
def _pewter(m):
    """Pewter / lead grey (trays, tankards): soft satin grey metal, bluish oxide bloom, dents and hammer softness,
    dark specks, polished edges."""
    c = Ctx(m)
    b = c.b
    nL = c.n("L", 4.0, 3.0, 0.5)
    nM = c.n("M", 22.0, 4.0, 0.6, 0.4)
    nD = c.n("dent", 9.0, 2.0, 0.5, 0.2)
    nF = c.n("F", 170.0, 3.0, 0.6)
    cav = c.cavity(0.014, 0.1, 0.6)
    edge = c.edge(0.003, 0.1, 0.65)
    scr = c.scratches(0.40, 0.9, 1.5, 0.45)
    st = Stack(b, b.mixc(b.mapr(nL, 0.3, 0.7), S(168, 168, 174), S(150, 152, 160)), 1.0, b.mad(nM, 0.20, 0.30))
    ox = b.mapr(b.mad(nM, 0.6, nL), 0.42, 0.68)
    st.layer(b.mul(ox, 0.8), color=S(96, 98, 106), metallic=0.8, rough=b.mad(nF, 0.22, 0.42))
    fr = c.freckles("spec", 110.0, 0.10, 0.05, 0.15)
    st.layer(b.mul(fr, 0.8), color=S(28, 28, 30), metallic=0.0, rough=0.7)
    st.layer(b.mul(b.mapr(cav, 0.12, 0.85), 0.85), color=S(24, 24, 28), metallic=0.3, rough=0.62)
    st.layer(b.mapr(edge, 0.2, 0.8), color=S(214, 214, 220), metallic=1.0, rough=0.2)
    st.layer(b.mul(scr, 0.6), color=S(200, 202, 208), metallic=1.0, rough=0.42)
    dust_layer(c, st, 0.24, edge=edge)
    h = b.add(b.mul(nD, 0.9), b.mul(nF, 0.15))
    h = b.sub(h, b.mul(scr, 0.25))
    c.finish(st, height=h, bump=(1.0, 0.0010), aniso=0.0, view=((0.28, 0.28, 0.29), 0.35, 1.0))
