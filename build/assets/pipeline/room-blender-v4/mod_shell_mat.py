"""mod_shell_mat.py - module-private helpers for materials of the shell module.

make_variants(base_name, n, seed)   returns n materials: the shared catalog material first, then n-1 private copies
                                    "XIII/shell_<base>_vK" whose Principled base colour / roughness is nudged a little, so that
                                    neighbouring floor slabs do not all look identical whatever shader the material agents wrote.
"""
import bpy
import rb_materials as RM
from mod_shell_geo import seed_of
import random


def _principled_nodes(nt):
    return [n for n in nt.nodes if n.bl_idname == "ShaderNodeBsdfPrincipled"]


def _tint_socket(nt, sock, mult, add):
    """multiply the colour feeding `sock` by mult (rgb tuple) - works whether the socket is linked or not"""
    if not sock.is_linked:
        c = list(sock.default_value)
        sock.default_value = (c[0] * mult[0], c[1] * mult[1], c[2] * mult[2], c[3])
        return
    link = sock.links[0]
    src = link.from_socket
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs[0].default_value = 1.0
    mix.inputs[7].default_value = (mult[0], mult[1], mult[2], 1.0)
    nt.links.remove(link)
    nt.links.new(src, mix.inputs[6])
    nt.links.new(mix.outputs[2], sock)


def _rough_socket(nt, sock, add):
    if not sock.is_linked:
        sock.default_value = min(1.0, max(0.02, sock.default_value + add))
        return
    link = sock.links[0]
    src = link.from_socket
    m = nt.nodes.new("ShaderNodeMath")
    m.operation = "ADD"
    m.use_clamp = True
    m.inputs[1].default_value = add
    nt.links.remove(link)
    nt.links.new(src, m.inputs[0])
    nt.links.new(m.outputs[0], sock)


def make_variants(base_name, n, seed, spread=0.22, rough_spread=0.07, cool=0.05):
    base = RM.get(base_name)
    out = [base]
    if n <= 1:
        return out
    rnd = random.Random(seed)
    nt0 = base.node_tree
    if nt0 is None or not _principled_nodes(nt0):
        return [base] * n
    for k in range(1, n):
        name = f"XIII/shell_{base_name}_v{k}"
        old = bpy.data.materials.get(name)
        if old is not None:
            bpy.data.materials.remove(old)
        m = base.copy()
        m.name = name
        nt = m.node_tree
        v = 1.0 + rnd.uniform(-spread, spread)
        tint = (v * (1.0 - cool * rnd.uniform(-1, 1)), v, v * (1.0 + cool * rnd.uniform(-1, 1)))
        ra = rnd.uniform(-rough_spread, rough_spread)
        for pn in _principled_nodes(nt):
            _tint_socket(nt, pn.inputs["Base Color"], tint, 0.0)
            _rough_socket(nt, pn.inputs["Roughness"], ra)
        m["rb_variant_of"] = base_name
        out.append(m)
    return out
