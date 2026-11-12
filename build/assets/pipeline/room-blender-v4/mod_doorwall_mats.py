"""mod_doorwall_mats.py - module-private materials (named XIII/doorwall_*) built from Principled nodes:
globe (procedural antique terrestrial globe: continents + graticule + varnish), book page edges."""
import math
import bpy

PREFIX = "XIII/doorwall_"


def _nodes(name):
    full = PREFIX + name
    m = bpy.data.materials.get(full)
    if m is not None:
        return m, None, None
    m = bpy.data.materials.new(full)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    return m, nt, nt.nodes


def _math(nt, op, a=None, b=None, clamp=False, loc=(0, 0)):
    n = nt.nodes.new("ShaderNodeMath")
    n.operation = op
    n.use_clamp = clamp
    if a is not None and not hasattr(a, "node"):
        n.inputs[0].default_value = a
    if b is not None and not hasattr(b, "node"):
        n.inputs[1].default_value = b
    n.location = loc
    return n


def _link(nt, src, dst_node, idx):
    nt.links.new(src, dst_node.inputs[idx])


def globe_mat():
    m, nt, nd = _nodes("globe")
    if nt is None:
        return m
    out = nd.new("ShaderNodeOutputMaterial")
    bs = nd.new("ShaderNodeBsdfPrincipled")
    tc = nd.new("ShaderNodeTexCoord")
    mp = nd.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (1 / 0.15,) * 3          # object coords of the sphere (R = 0.15 m) -> unit sphere
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
    vn = nd.new("ShaderNodeVectorMath")
    vn.operation = "NORMALIZE"
    nt.links.new(mp.outputs["Vector"], vn.inputs[0])
    sep = nd.new("ShaderNodeSeparateXYZ")
    nt.links.new(vn.outputs["Vector"], sep.inputs["Vector"])
    # latitude / longitude
    lat = _math(nt, "ARCSINE")
    nt.links.new(sep.outputs["Z"], lat.inputs[0])
    lon = _math(nt, "ARCTAN2")
    nt.links.new(sep.outputs["Y"], lon.inputs[0])
    nt.links.new(sep.outputs["X"], lon.inputs[1])

    def grid(src, step_deg):
        d = _math(nt, "DIVIDE", None, math.radians(step_deg))
        nt.links.new(src.outputs[0], d.inputs[0])
        a = _math(nt, "ADD", None, 0.5)
        nt.links.new(d.outputs[0], a.inputs[0])
        f = _math(nt, "FRACT")
        nt.links.new(a.outputs[0], f.inputs[0])
        s = _math(nt, "SUBTRACT", None, 0.5)
        nt.links.new(f.outputs[0], s.inputs[0])
        ab = _math(nt, "ABSOLUTE")
        nt.links.new(s.outputs[0], ab.inputs[0])
        cr = nd.new("ShaderNodeValToRGB")
        cr.color_ramp.elements[0].position = 0.0
        cr.color_ramp.elements[0].color = (1, 1, 1, 1)
        cr.color_ramp.elements[1].position = 0.014
        cr.color_ramp.elements[1].color = (0, 0, 0, 1)
        nt.links.new(ab.outputs[0], cr.inputs["Fac"])
        return cr

    g_lat = grid(lat, 15.0)
    g_lon = grid(lon, 15.0)
    gmax = _math(nt, "MAXIMUM")
    nt.links.new(g_lat.outputs["Color"], gmax.inputs[0])
    nt.links.new(g_lon.outputs["Color"], gmax.inputs[1])
    # continents: low-frequency noise thresholded
    nz = nd.new("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = 1.55
    nz.inputs["Detail"].default_value = 6.0
    nz.inputs["Roughness"].default_value = 0.58
    nz.inputs["Distortion"].default_value = 0.55
    nt.links.new(vn.outputs["Vector"], nz.inputs["Vector"])
    land = nd.new("ShaderNodeValToRGB")
    land.color_ramp.elements[0].position = 0.50
    land.color_ramp.elements[0].color = (0, 0, 0, 1)
    land.color_ramp.elements[1].position = 0.515
    land.color_ramp.elements[1].color = (1, 1, 1, 1)
    nt.links.new(nz.outputs["Fac"], land.inputs["Fac"])
    # mottling / foxing
    nz2 = nd.new("ShaderNodeTexNoise")
    nz2.inputs["Scale"].default_value = 9.0
    nz2.inputs["Detail"].default_value = 5.0
    nt.links.new(vn.outputs["Vector"], nz2.inputs["Vector"])
    # colours
    sea = nd.new("ShaderNodeMix")
    sea.data_type = "RGBA"
    sea.inputs["A"].default_value = (0.230, 0.205, 0.130, 1)       # pale olive-cream, aged paper
    sea.inputs["B"].default_value = (0.120, 0.100, 0.055, 1)
    nt.links.new(nz2.outputs["Fac"], sea.inputs["Factor"])
    lnd = nd.new("ShaderNodeMix")
    lnd.data_type = "RGBA"
    nt.links.new(land.outputs["Color"], lnd.inputs["Factor"])
    nt.links.new(sea.outputs["Result"], lnd.inputs["A"])
    lnd.inputs["B"].default_value = (0.032, 0.029, 0.020, 1)       # dark continents
    gl = nd.new("ShaderNodeMix")
    gl.data_type = "RGBA"
    mul = _math(nt, "MULTIPLY", None, 0.50)
    nt.links.new(gmax.outputs[0], mul.inputs[0])
    nt.links.new(mul.outputs[0], gl.inputs["Factor"])
    nt.links.new(lnd.outputs["Result"], gl.inputs["A"])
    gl.inputs["B"].default_value = (0.012, 0.009, 0.005, 1)         # graticule ink
    nt.links.new(gl.outputs["Result"], bs.inputs["Base Color"])
    bs.inputs["Roughness"].default_value = 0.42
    bs.inputs["Coat Weight"].default_value = 0.55
    bs.inputs["Coat Roughness"].default_value = 0.10
    bn = nd.new("ShaderNodeBump")
    bn.inputs["Strength"].default_value = 0.05
    bn.inputs["Distance"].default_value = 0.001
    nt.links.new(nz2.outputs["Fac"], bn.inputs["Height"])
    nt.links.new(bn.outputs["Normal"], bs.inputs["Normal"])
    nt.links.new(bs.outputs["BSDF"], out.inputs["Surface"])
    m["rb_real"] = True
    return m


def pages_mat():
    """book page edges: aged cream paper with fine parallel leaf lines (wave bump along the object's local z)."""
    m, nt, nd = _nodes("pages")
    if nt is None:
        return m
    out = nd.new("ShaderNodeOutputMaterial")
    bs = nd.new("ShaderNodeBsdfPrincipled")
    tc = nd.new("ShaderNodeTexCoord")
    mp = nd.new("ShaderNodeMapping")
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
    wv = nd.new("ShaderNodeTexWave")
    wv.wave_type = "BANDS"
    wv.bands_direction = "Z"
    wv.wave_profile = "SAW"
    wv.inputs["Scale"].default_value = 520.0
    wv.inputs["Distortion"].default_value = 1.5
    wv.inputs["Detail"].default_value = 2.0
    nt.links.new(mp.outputs["Vector"], wv.inputs["Vector"])
    nz = nd.new("ShaderNodeTexNoise")
    nz.inputs["Scale"].default_value = 60.0
    nt.links.new(tc.outputs["Object"], nz.inputs["Vector"])
    mix = nd.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.inputs["A"].default_value = (0.42, 0.34, 0.20, 1)
    mix.inputs["B"].default_value = (0.58, 0.50, 0.33, 1)
    nt.links.new(wv.outputs["Fac"], mix.inputs["Factor"])
    mix2 = nd.new("ShaderNodeMix")
    mix2.data_type = "RGBA"
    mix2.inputs["Factor"].default_value = 0.35
    nt.links.new(mix.outputs["Result"], mix2.inputs["A"])
    mix2.inputs["B"].default_value = (0.20, 0.15, 0.08, 1)
    nt.links.new(nz.outputs["Fac"], mix2.inputs["Factor"])
    nt.links.new(mix2.outputs["Result"], bs.inputs["Base Color"])
    bs.inputs["Roughness"].default_value = 0.85
    bn = nd.new("ShaderNodeBump")
    bn.inputs["Strength"].default_value = 0.35
    bn.inputs["Distance"].default_value = 0.0004
    nt.links.new(wv.outputs["Fac"], bn.inputs["Height"])
    nt.links.new(bn.outputs["Normal"], bs.inputs["Normal"])
    nt.links.new(bs.outputs["BSDF"], out.inputs["Surface"])
    m["rb_real"] = True
    return m
