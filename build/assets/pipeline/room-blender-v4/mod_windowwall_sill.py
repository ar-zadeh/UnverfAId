"""mod_windowwall_sill.py - things standing on the window sill: dark female marble bust on a round socle, leather books, brass armillary sphere.

Bust: "Helen Ruthven Waterston", carved marble bust by Edmonia Lewis, Smithsonian American Art Museum (SAAM 1983.95.181),
3D scan (CC0) from the Smithsonian 3D programme, see assets/windowwall/si_waterston/LICENSE.txt.  The square scanned plinth is cut off
and replaced by a turned round socle (as in the reference photos); the whole thing gets a dark patinated finish.
"""
import bpy, bmesh, math, os
from mathutils import Vector as V, Matrix
import rb_spec as S
import rb_common as rb
import rb_materials as RM
import mod_windowwall_util as U
from mod_windowwall_util import MB, EX, EY, EN, basis

HERE = os.path.dirname(os.path.abspath(__file__))
BUST_GLB = os.path.join(HERE, "assets", "windowwall", "si_waterston", "saam_1983_95_181-waterson-polish-2026-100k-2048_std_draco.glb")

STOOL_TOP = S.WINDOW["z0"] + 0.045
X0 = S.X_W


# ------------------------------------------------------------------------------------------------ materials
def bust_material():
    m = bpy.data.materials.get("XIII/windowwall_bust")
    if m is not None:
        return m
    m = bpy.data.materials.new("XIII/windowwall_bust")
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    N, L = nt.nodes, nt.links
    out = N.new("ShaderNodeOutputMaterial")
    bs = N.new("ShaderNodeBsdfPrincipled")
    geo = N.new("ShaderNodeNewGeometry")
    tc = N.new("ShaderNodeTexCoord")
    nz = N.new("ShaderNodeTexNoise")
    nz2 = N.new("ShaderNodeTexNoise")
    cr_pt = N.new("ShaderNodeValToRGB")             # pointiness -> wear mask
    cr_col = N.new("ShaderNodeValToRGB")
    cr_rgh = N.new("ShaderNodeMapRange")
    sep = N.new("ShaderNodeSeparateXYZ")
    mixd = N.new("ShaderNodeMix")
    mixd.data_type = "RGBA"
    dust = N.new("ShaderNodeMapRange")
    mulm = N.new("ShaderNodeMath")
    mulm.operation = "MULTIPLY"
    nz.inputs["Scale"].default_value = 9.0
    nz.inputs["Detail"].default_value = 7.0
    nz2.inputs["Scale"].default_value = 70.0
    nz2.inputs["Detail"].default_value = 3.0
    L.new(tc.outputs["Object"], nz.inputs["Vector"])
    L.new(tc.outputs["Object"], nz2.inputs["Vector"])
    # pointiness: ~0.5 flat, <0.5 crevice, >0.5 ridge
    cr_pt.color_ramp.elements[0].position = 0.40
    cr_pt.color_ramp.elements[0].color = (0, 0, 0, 1)
    cr_pt.color_ramp.elements[1].position = 0.56
    cr_pt.color_ramp.elements[1].color = (1, 1, 1, 1)
    L.new(geo.outputs["Pointiness"], cr_pt.inputs["Fac"])
    # base colour: crevice (blackened bronze) -> body (dark warm grey) -> worn ridge (lighter, bright metal)
    cr_col.color_ramp.elements[0].position = 0.0
    cr_col.color_ramp.elements[0].color = (0.003, 0.0028, 0.0026, 1)
    cr_col.color_ramp.elements[1].position = 1.0
    cr_col.color_ramp.elements[1].color = (0.085, 0.078, 0.070, 1)
    e = cr_col.color_ramp.elements.new(0.45)
    e.color = (0.016, 0.0155, 0.016, 1)
    mulm.inputs[1].default_value = 1.0
    L.new(cr_pt.outputs["Color"], mulm.inputs[0])
    L.new(mulm.outputs["Value"], cr_col.inputs["Fac"])
    # a little large-scale mottling so it never looks CG-uniform
    mot = N.new("ShaderNodeMath")
    mot.operation = "MULTIPLY_ADD"
    mot.inputs[1].default_value = 0.35
    mot.inputs[2].default_value = 0.0
    L.new(nz.outputs["Fac"], mot.inputs[0])
    # dust on up-facing surfaces
    L.new(geo.outputs["Normal"], sep.inputs["Vector"])
    dust.inputs["From Min"].default_value = 0.55
    dust.inputs["From Max"].default_value = 0.95
    dust.clamp = True
    L.new(sep.outputs["Z"], dust.inputs["Value"])
    mixd.inputs[6].default_value = (0, 0, 0, 1)
    mixd.inputs[7].default_value = (0.050, 0.050, 0.048, 1)
    mul2 = N.new("ShaderNodeMath")
    mul2.operation = "MULTIPLY"
    L.new(dust.outputs["Result"], mul2.inputs[0])
    L.new(nz2.outputs["Fac"], mul2.inputs[1])
    L.new(mul2.outputs["Value"], mixd.inputs["Factor"])
    L.new(cr_col.outputs["Color"], mixd.inputs[6])
    L.new(mixd.outputs["Result"], bs.inputs["Base Color"])
    # roughness / metallic
    cr_rgh.inputs["From Min"].default_value = 0.0
    cr_rgh.inputs["From Max"].default_value = 1.0
    cr_rgh.inputs["To Min"].default_value = 0.62
    cr_rgh.inputs["To Max"].default_value = 0.30
    L.new(cr_pt.outputs["Color"], cr_rgh.inputs["Value"])
    rg2 = N.new("ShaderNodeMath")
    rg2.operation = "ADD"
    L.new(cr_rgh.outputs["Result"], rg2.inputs[0])
    rg3 = N.new("ShaderNodeMath")
    rg3.operation = "MULTIPLY"
    rg3.inputs[1].default_value = 0.12
    L.new(nz2.outputs["Fac"], rg3.inputs[0])
    L.new(rg3.outputs["Value"], rg2.inputs[1])
    L.new(rg2.outputs["Value"], bs.inputs["Roughness"])
    bs.inputs["Metallic"].default_value = 0.35
    bs.inputs["Specular IOR Level"].default_value = 0.6
    L.new(bs.outputs["BSDF"], out.inputs["Surface"])
    return m


# ------------------------------------------------------------------------------------------------ the bust
def import_bust(col, name, center_xy, base_z, scale=1.38, yaw_deg=70.0, cut_z=-0.0875):
    """Import the scan, cut away its square plinth, scale / turn / place it so that the cut sits at base_z."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=BUST_GLB)
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == "MESH"]
    ob = meshes[0]
    for o in new:
        if o is not ob:
            bpy.data.objects.remove(o, do_unlink=True)
    ob.parent = None
    me = ob.data
    me.transform(ob.matrix_world)
    ob.matrix_world = Matrix.Identity(4)
    bm = bmesh.new()
    bm.from_mesh(me)
    geom = list(bm.verts) + list(bm.edges) + list(bm.faces)
    bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, cut_z), plane_no=(0, 0, 1), clear_inner=True)
    # remove loose bits
    for v in [v for v in bm.verts if not v.link_faces]:
        bm.verts.remove(v)
    xf = (Matrix.Translation((center_xy[0], center_xy[1], base_z)) @ Matrix.Rotation(math.radians(yaw_deg), 4, "Z")
          @ Matrix.Diagonal((scale, scale, scale, 1.0)) @ Matrix.Translation((0, 0, -cut_z)))
    bmesh.ops.transform(bm, matrix=xf, verts=bm.verts)
    bm.to_mesh(me)
    bm.free()
    me.materials.clear()
    for m_ in [m_ for m_ in bpy.data.materials if m_.users == 0 and m_.name.startswith("glTFMaterial")]:
        bpy.data.materials.remove(m_)
    for im in [im for im in bpy.data.images if im.users == 0 and im.name.startswith(("saam", "Image", "image"))]:
        bpy.data.images.remove(im)
    for c in list(ob.users_collection):
        c.objects.unlink(ob)
    col.objects.link(ob)
    ob.name = name
    me.name = name
    me.update()
    return ob


def socle(mb, mat, cx, cy, z0, r=0.098, h=0.125):
    """Round turned socle (foot, cove, waist, cap) as lathe profile."""
    k = r / 0.098
    prof = [(0.0, 0.0), (r * 0.99, 0.0), (r, 0.003), (r, 0.012 * k), (r * 0.94, 0.017 * k), (r * 0.80, 0.020 * k), (r * 0.62, 0.030 * k),
            (r * 0.52, 0.042 * k), (r * 0.49, 0.056 * k), (r * 0.49, 0.082 * k), (r * 0.53, 0.090 * k), (r * 0.62, 0.095 * k),
            (r * 0.70, 0.100 * k), (r * 0.70, 0.104 * k), (r * 0.78, 0.109 * k), (r * 0.80, 0.116 * k), (r * 0.80, 0.122 * k),
            (r * 0.76, 0.125 * k), (0.0, 0.125 * k)]
    mb.lathe(prof, segs=64, mat=mat, xf=Matrix.Translation((cx, cy, z0)), smooth=True)
    return 0.125 * k


def build_bust(col, M):
    mat = bust_material()
    cy = S.SILL_ITEMS["bust_y"]
    cx = X0 - 0.012
    mb = MB("windowwall/bust_socle")
    h = socle(mb, mat, cx, cy, STOOL_TOP, r=0.100)
    soc = mb.to_object(col, origin=(cx, cy, STOOL_TOP), smooth_angle=None)
    bust = import_bust(col, "windowwall/bust", (cx, cy), STOOL_TOP + h - 0.003, scale=1.36, yaw_deg=68.0)
    bust.data.materials.append(mat)
    for p in bust.data.polygons:
        p.use_smooth = True
    return [soc, bust]


# ------------------------------------------------------------------------------------------------ books
def _arc_band(r_out, r_in, n=14, flat=0.62):
    """Closed half-annulus polygon in (x, y): the rounded spine seen from above (bulges towards +x)."""
    outer = [(r_out * flat * math.cos(-math.pi / 2 + math.pi * i / n), r_out * math.sin(-math.pi / 2 + math.pi * i / n)) for i in range(n + 1)]
    inner = [(r_in * flat * math.cos(-math.pi / 2 + math.pi * i / n), r_in * math.sin(-math.pi / 2 + math.pi * i / n)) for i in range(n, -1, -1)]
    return outer + inner


def book(mb, B, w, h, t, cover, page, band, label=None, gilt=None, bands=4, wear=0.0, seed=0, label2=None):
    """One bound volume in local coordinates: spine faces +x at x=0, fore-edge at x=-w, height z 0..h, thickness y +-t/2.
    B = 4x4 placement (local -> world).  bands = number of compartments (bands+1 raised bands)."""
    rnd = rb.rng(seed)
    ct = 0.0032                                                      # board thickness
    mb.box((-(w - 0.004) / 2 - 0.004, 0, h / 2), (w - 0.012, t - 2 * ct - 0.002, h - 0.010), page, bevel=0.0006, segs=1, xf=B)
    for sgn in (-1, 1):                                              # boards, squared off a little proud of the text block
        mb.box((-w / 2, sgn * (t / 2 - ct / 2), h / 2), (w, ct, h), cover, bevel=0.0010, xf=B)
    r_out = t / 2
    mb.prism(_arc_band(r_out, r_out - ct), 0.0, h, cover, xf=B)
    pos = [h * (0.10 + 0.80 * k / bands) for k in range(bands + 1)]  # raised bands, bottom -> top
    for z in pos:
        mb.prism(_arc_band(r_out + 0.0016, r_out - 0.0005), z - 0.0032, z + 0.0032, band, xf=B, bevel=0.0007)
        if gilt is not None:
            for dz in (-0.0050, 0.0050):
                mb.prism(_arc_band(r_out + 0.0007, r_out - 0.0005), z + dz - 0.0006, z + dz + 0.0006, gilt, xf=B)
    # title labels in the 2nd and 3rd compartment from the top
    for k, lab in ((bands - 2, label), (bands - 3, label2)):
        if lab is None or k < 0:
            continue
        za, zb = pos[k], pos[k + 1]
        zc, hh = (za + zb) / 2, (zb - za) - 0.020
        if hh > 0.01:
            mb.prism(_arc_band(r_out + 0.0010, r_out - 0.0005), zc - hh / 2, zc + hh / 2, lab, xf=B, bevel=0.0004)
            if gilt is not None:
                mb.prism(_arc_band(r_out + 0.0016, r_out - 0.0005), zc - 0.0012, zc + 0.0012, gilt, xf=B)
    # worn corners: tiny lighter cut-offs are left to the material


def build_books(col, M):
    mats = dict(brown=RM.get("leather_book_brown"), dark=RM.get("leather_book_dark"), green=RM.get("cloth_book_green"),
                red=RM.get("cloth_book_red"), blue=RM.get("cloth_book_blue"), page=RM.get("paper_aged"),
                gilt=RM.get("gold_leaf"))
    mb = MB("windowwall/books")
    z0 = STOOL_TOP
    y_f = S.SILL_ITEMS["books_y"]
    rnd = rb.rng(404)

    def place(x, y, z, yaw, lean=0.0, roll=0.0):
        return Matrix.Translation((x, y, z)) @ Matrix.Rotation(math.radians(yaw), 4, "Z") @ Matrix.Rotation(math.radians(lean), 4, "Y") @ Matrix.Rotation(math.radians(roll), 4, "X")

    # three tall folios standing at the F end of the sill, spines to the room, leaning on each other / the sash
    specs = [(0.235, 0.335, 0.062, "brown", "dark", 0.0, 2.2, 5), (0.222, 0.300, 0.056, "dark", "red", 0.0, 1.0, 5),
             (0.210, 0.275, 0.048, "brown", "green", 0.0, -0.8, 4)]
    y = y_f - 0.05
    for i, (w, h, t, cov, lab, yaw, lean, nb) in enumerate(specs):
        y += t / 2 + (0.004 if i else 0)
        B = place(X0 - 0.138 + w, y, z0, yaw + rnd.uniform(-1.5, 1.5), lean)
        book(mb, B, w, h, t, mats[cov], mats["page"], mats[cov], mats[lab], mats["gilt"], bands=nb, seed=10 + i, label2=mats["dark"] if lab != "dark" else mats["red"])
        y += t / 2
    # flat stack of three books in front of the bust
    stack = [(0.255, 0.052, 0.185, "dark", 6), (0.232, 0.046, 0.165, "brown", -9), (0.205, 0.038, 0.140, "green", 4)]
    zc = z0
    yc = S.SILL_ITEMS["bust_y"] - 0.245
    xc = X0 + 0.045
    for i, (L, t, wd, cov, yaw) in enumerate(stack):
        # lying flat: local +z (height) -> world +y, local +y (thickness) -> world +z
        Bm = (Matrix.Translation((xc, yc, zc + t / 2)) @ Matrix.Rotation(math.radians(yaw), 4, "Z") @
              Matrix.Rotation(math.radians(90), 4, "X") @ Matrix.Translation((wd / 2, 0, -L / 2)))
        book(mb, Bm, wd, L, t, mats[cov], mats["page"], mats[cov], mats["red" if i == 1 else "dark"], mats["gilt"], bands=4, seed=30 + i)
        zc += t + 0.001
    # small leather case behind the bust (hat-box style) and a thin booklet
    mb.box((X0 - 0.062, S.SILL_ITEMS["bust_y"] + 0.165, z0 + 0.045), (0.125, 0.092, 0.090), mats["brown"], bevel=0.003, rot=(0, 0, 0.10))
    mb.box((X0 - 0.062, S.SILL_ITEMS["bust_y"] + 0.165, z0 + 0.092), (0.131, 0.098, 0.006), mats["dark"], bevel=0.002, rot=(0, 0, 0.10))
    return [mb.to_object(col, origin=(X0, S.WINDOW["cy"], STOOL_TOP), smooth_angle=35.0)]


# ------------------------------------------------------------------------------------------------ armillary sphere
def build_armillary(col, M):
    brass = M["brass"]
    brass_p = M["brass_pol"]
    dark = RM.get("pewter")
    mb = MB("windowwall/armillary")
    cy = S.SILL_ITEMS["armillary_y"]
    cx = X0 + 0.035
    z0 = STOOL_TOP
    base = Matrix.Translation((cx, cy, z0))
    prof = [(0.0, 0.0), (0.060, 0.0), (0.063, 0.003), (0.061, 0.007), (0.052, 0.011), (0.036, 0.017), (0.027, 0.023), (0.020, 0.031),
            (0.0165, 0.045), (0.015, 0.060), (0.021, 0.068), (0.023, 0.073), (0.021, 0.078), (0.014, 0.084), (0.0115, 0.095),
            (0.0115, 0.108), (0.016, 0.112), (0.0, 0.112)]
    mb.lathe(prof, segs=40, mat=brass, xf=base, smooth=True)
    Rc = 0.082                                       # ring radius
    zc = 0.215
    phi = math.radians(28.0)
    asm = base @ Matrix.Translation((0, 0, zc)) @ Matrix.Rotation(phi, 4, "Y")           # polar axis = local Z, leaning towards +x/-x
    # horizon ring (fixed, horizontal) + three arms to the stem
    hr = 0.098
    band = lambda R, t, w: [(R - t, -w), (R + t, -w), (R + t, w), (R - t, w), (R - t, -w)]
    mb.lathe(band(hr, 0.0035, 0.0075), segs=72, mat=brass, xf=base @ Matrix.Translation((0, 0, zc - 0.012)), smooth=True)
    for k in range(3):
        a = math.radians(90 + 120 * k)
        p0 = base @ V((0.010 * math.cos(a), 0.010 * math.sin(a), 0.106))
        p1 = base @ V((hr * math.cos(a), hr * math.sin(a), zc - 0.020))
        mb.cylinder(p0, p1, 0.0025, 0.0022, brass, segs=8)
    # armillary rings
    mb.lathe(band(Rc, 0.0028, 0.0070), segs=72, mat=brass_p, xf=asm, smooth=True)                                        # equator
    mb.lathe(band(Rc + 0.0015, 0.0024, 0.0085), segs=72, mat=brass, xf=asm @ Matrix.Rotation(math.radians(23.4), 4, "X"), smooth=True)   # ecliptic
    mb.lathe(band(Rc + 0.0040, 0.0030, 0.0090), segs=72, mat=brass_p, xf=asm @ Matrix.Rotation(math.radians(90), 4, "X"), smooth=True)  # meridian
    mb.lathe(band(Rc + 0.0030, 0.0022, 0.0060), segs=72, mat=brass, xf=asm @ Matrix.Rotation(math.radians(90), 4, "X") @ Matrix.Rotation(math.radians(90), 4, "Y"), smooth=True)  # colure
    for sgn in (-1, 1):                                                                                                       # tropics
        zz = sgn * Rc * math.sin(math.radians(23.4))
        rr = Rc * math.cos(math.radians(23.4))
        mb.lathe(band(rr, 0.0018, 0.0030), segs=64, mat=brass, xf=asm @ Matrix.Translation((0, 0, zz)), smooth=True)
    # polar axis + finials, central earth, ticks on the equator
    p_a = asm @ V((0, 0, -Rc - 0.034))
    p_b = asm @ V((0, 0, Rc + 0.034))
    mb.cylinder(p_a, p_b, 0.0022, 0.0022, brass, segs=10)
    for pz in (-Rc - 0.036, Rc + 0.036):
        mb.sphere(asm @ V((0, 0, pz)), 0.0060, brass_p, segs=14, rings=8)
    mb.sphere(asm @ V((0, 0, 0)), 0.0160, dark, segs=24, rings=12)
    for k in range(48):
        a = math.tau * k / 48
        T = asm @ Matrix.Rotation(a, 4, "Z") @ Matrix.Translation((Rc + 0.0036, 0, 0))
        mb.box((0, 0, 0), (0.0016, 0.0013, 0.0100 if k % 4 == 0 else 0.0068), brass_p, xf=T)
    return [mb.to_object(col, origin=(cx, cy, z0), smooth_angle=45.0)]
