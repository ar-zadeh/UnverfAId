"""mod_doorwall_geo.py - bmesh geometry toolkit for the doorwall module (pure python, world/local coordinates).

Primitive makers return (verts, faces) tuples; GB accumulates them (per material slot) into ONE mesh object.
Local "wall space" for the D wall: x = right (+X world), y = up, z = OUT of the wall into the room (-Y world).
"""
import bpy, bmesh, math
from mathutils import Vector as V, Matrix
import rb_spec as S

TAU = math.tau
PI = math.pi


# ------------------------------------------------------------------------------------------ transforms
def wall_matrix(cx, z0=0.0, y_wall=None):
    """wall space (x right, y up, z out of the wall) -> world, for the D wall (out = -Y)."""
    yw = S.Y_D if y_wall is None else y_wall
    return Matrix(((1, 0, 0, cx), (0, 0, -1, yw), (0, 1, 0, z0), (0, 0, 0, 1)))


def Mx(loc=(0, 0, 0), rx=0.0, ry=0.0, rz=0.0, sc=1.0):
    """translation * Rz * Ry * Rx (radians) * scale."""
    M = Matrix.Translation(loc) @ Matrix.Rotation(rz, 4, "Z") @ Matrix.Rotation(ry, 4, "Y") @ Matrix.Rotation(rx, 4, "X")
    if sc != 1.0:
        M = M @ Matrix.Scale(sc, 4)
    return M


def xf(verts, M):
    if M is None:
        return [tuple(v) for v in verts]
    return [tuple(M @ V(v)) for v in verts]


# axis helpers: matrices that map local +Z (lathe axis) onto another axis
AX_Z = Matrix.Identity(4)
AX_Y = Matrix.Rotation(-PI / 2, 4, "X")      # local z -> +y
AX_X = Matrix.Rotation(PI / 2, 4, "Y")       # local z -> +x


# ------------------------------------------------------------------------------------------ curve helpers
def arc_pts(cx, cy, r, a0, a1, n=8, rx=None):
    rx = r if rx is None else rx
    return [(cx + rx * math.cos(a0 + (a1 - a0) * i / n), cy + r * math.sin(a0 + (a1 - a0) * i / n)) for i in range(n + 1)]


def bez(p0, p1, p2, p3, n=12):
    out = []
    for i in range(n + 1):
        t = i / n
        u = 1 - t
        out.append(tuple(u ** 3 * a + 3 * u * u * t * b + 3 * u * t * t * c + t ** 3 * d for a, b, c, d in zip(p0, p1, p2, p3)))
    return out


def catmull(pts, per=6, closed=False):
    """Catmull-Rom spline through pts (any dimension), `per` samples per segment."""
    P = [V(p) if len(p) == 3 else V((p[0], p[1], 0)) for p in pts]
    dim = len(pts[0])
    n = len(P)
    out = []
    rng_ = range(n) if closed else range(n - 1)
    for i in rng_:
        p0 = P[(i - 1) % n] if (closed or i > 0) else P[0] * 2 - P[1]
        p1 = P[i]
        p2 = P[(i + 1) % n]
        p3 = P[(i + 2) % n] if (closed or i + 2 < n) else P[-1] * 2 - P[-2]
        for s in range(per):
            t = s / per
            t2, t3 = t * t, t * t * t
            q = 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
            out.append(tuple(q)[:dim])
    if not closed:
        out.append(tuple(P[-1])[:dim])
    return out


def spiral_pts(cx, cy, r0, r1, a0, a1, n=24, cw=False):
    """logarithmic-ish spiral from radius r0 (angle a0) to r1 (angle a1)."""
    out = []
    for i in range(n + 1):
        t = i / n
        r = r0 + (r1 - r0) * t
        a = a0 + (a1 - a0) * t
        out.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return out


def ribbon_poly(center, widths):
    """closed 2D polygon around a centre line with given full widths (a tapered 'stroke')."""
    P = [V((p[0], p[1], 0)) for p in center]
    n = len(P)
    L, R = [], []
    for i in range(n):
        if i == 0:
            t = P[1] - P[0]
        elif i == n - 1:
            t = P[-1] - P[-2]
        else:
            t = P[i + 1] - P[i - 1]
        t.normalize()
        nrm = V((-t.y, t.x, 0))
        w = widths[i] / 2
        L.append((P[i].x + nrm.x * w, P[i].y + nrm.y * w))
        R.append((P[i].x - nrm.x * w, P[i].y - nrm.y * w))
    return L + R[::-1]


# ------------------------------------------------------------------------------------------ primitives -> (verts, faces)
def box_vf(sx, sy, sz, M=None, offset=(0, 0, 0)):
    hx, hy, hz = sx / 2, sy / 2, sz / 2
    ox, oy, oz = offset
    v = [(-hx + ox, -hy + oy, -hz + oz), (hx + ox, -hy + oy, -hz + oz), (hx + ox, hy + oy, -hz + oz), (-hx + ox, hy + oy, -hz + oz),
         (-hx + ox, -hy + oy, hz + oz), (hx + ox, -hy + oy, hz + oz), (hx + ox, hy + oy, hz + oz), (-hx + ox, hy + oy, hz + oz)]
    f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    return xf(v, M), f


def bbox_vf(x0, y0, z0, x1, y1, z1, M=None):
    return box_vf(x1 - x0, y1 - y0, z1 - z0, M, ((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2))


def lathe_vf(profile, segs=32, M=None, angle=TAU, closed_profile=False):
    """Surface of revolution about local Z.  profile = [(r, z), ...].  r ~ 0 collapses to a pole vertex.
    closed_profile=True wraps the profile (torus-like solids)."""
    full = abs(angle - TAU) < 1e-6
    steps = segs if full else segs + 1
    verts, ring = [], []
    for (r, z) in profile:
        if r < 1e-7:
            idx = len(verts)
            verts.append((0.0, 0.0, z))
            ring.append([idx] * steps)
        else:
            base = len(verts)
            for i in range(steps):
                a = angle * i / segs
                verts.append((r * math.cos(a), r * math.sin(a), z))
            ring.append([base + i for i in range(steps)])
    faces = []
    nprof = len(profile)
    last = nprof if closed_profile else nprof - 1
    for j in range(last):
        j2 = (j + 1) % nprof
        for i in range(segs):
            i2 = (i + 1) % steps if full else i + 1
            q = (ring[j][i], ring[j][i2], ring[j2][i2], ring[j2][i])
            u = []
            for x in q:
                if not u or u[-1] != x:
                    u.append(x)
            if len(u) > 1 and u[0] == u[-1]:
                u.pop()
            if len(u) >= 3:
                faces.append(tuple(u))
    return xf(verts, M), faces


def sphere_vf(r, segs=24, rings=12, M=None, sc=(1, 1, 1)):
    prof = [(r * math.sin(PI * j / rings), -r * math.cos(PI * j / rings)) for j in range(rings + 1)]
    prof[0] = (0.0, prof[0][1])
    prof[-1] = (0.0, prof[-1][1])
    v, f = lathe_vf(prof, segs)
    v = [(x * sc[0], y * sc[1], z * sc[2]) for x, y, z in v]
    return xf(v, M), f


def torus_vf(R, r, segs=32, tsegs=10, M=None, aspect=1.0):
    prof = [(R + r * math.cos(TAU * k / tsegs), r * aspect * math.sin(TAU * k / tsegs)) for k in range(tsegs)]
    return lathe_vf(prof, segs, M, closed_profile=True)


def disc_vf(r, z=0.0, segs=32, M=None):
    verts = [(r * math.cos(TAU * i / segs), r * math.sin(TAU * i / segs), z) for i in range(segs)]
    return xf(verts, M), [tuple(range(segs))]


def prism_vf(poly, z0, z1, M=None):
    """Extrude a 2D polygon (list of (x,y)) from z0 to z1; caps are n-gons."""
    n = len(poly)
    verts = [(x, y, z0) for x, y in poly] + [(x, y, z1) for x, y in poly]
    faces = [tuple(range(n - 1, -1, -1)), tuple(range(n, 2 * n))]
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, j, n + j, n + i))
    return xf(verts, M), faces


def loft_vf(path, profile, closed=False, M=None):
    """Sweep a CLOSED profile polygon [(off, h)] along a 2D path [(a, b)] with mitred corners.
    off = offset to the LEFT of the travel direction, h = height (local z)."""
    n = len(path)
    P = [V((p[0], p[1], 0)) for p in path]
    nseg = n if closed else n - 1
    Nrm = []
    for i in range(nseg):
        d = P[(i + 1) % n] - P[i]
        d.normalize()
        Nrm.append(V((-d.y, d.x, 0)))
    mvec = []
    for i in range(n):
        if closed:
            n1, n2 = Nrm[(i - 1) % n], Nrm[i]
        else:
            if i == 0:
                n1 = n2 = Nrm[0]
            elif i == n - 1:
                n1 = n2 = Nrm[-1]
            else:
                n1, n2 = Nrm[i - 1], Nrm[i]
        den = 1.0 + n1.dot(n2)
        mvec.append((n1 + n2) / den if den > 1e-4 else n1.copy())
    K = len(profile)
    verts = []
    for i in range(n):
        for (off, h) in profile:
            verts.append((P[i].x + off * mvec[i].x, P[i].y + off * mvec[i].y, h))
    faces = []
    for i in range(nseg):
        i2 = (i + 1) % n
        for k in range(K):
            k2 = (k + 1) % K
            faces.append((i * K + k, i2 * K + k, i2 * K + k2, i * K + k2))
    if not closed:
        faces.append(tuple(range(K)))
        faces.append(tuple((n - 1) * K + k for k in range(K - 1, -1, -1)))
    return xf(verts, M), faces


def rect_path(x0, y0, x1, y1):
    """CCW rectangle (left of travel = inside)."""
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def rrect_path(x0, y0, x1, y1, r, n=4):
    """CCW rounded rectangle path."""
    pts = []
    for (cx, cy, a0) in ((x1 - r, y0 + r, -PI / 2), (x1 - r, y1 - r, 0.0), (x0 + r, y1 - r, PI / 2), (x0 + r, y0 + r, PI)):
        for i in range(n + 1):
            a = a0 + (PI / 2) * i / n
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def tube_vf(pts, radii, segs=8, aspect=1.0, cap=(True, True), up=None, M=None):
    """Swept tube along a 3D polyline with per-point radius.  `aspect` scales the first frame axis
    (ellipse); the first axis is the component of `up` (default z) perpendicular to the path."""
    n = len(pts)
    P = [V(p) if len(p) == 3 else V((p[0], p[1], 0)) for p in pts]
    T = []
    for i in range(n):
        if i == 0:
            t = P[1] - P[0]
        elif i == n - 1:
            t = P[-1] - P[-2]
        else:
            t = P[i + 1] - P[i - 1]
        t = t.normalized()
        T.append(t)
    ref = V(up) if up is not None else (V((0, 0, 1)) if abs(T[0].z) < 0.9 else V((1, 0, 0)))
    N = []
    nn = ref - ref.dot(T[0]) * T[0]
    nn.normalize()
    N.append(nn)
    for i in range(1, n):
        nn = N[-1] - N[-1].dot(T[i]) * T[i]
        if nn.length < 1e-6:
            nn = N[-1].copy()
        nn.normalize()
        N.append(nn)
    verts = []
    for i in range(n):
        B = T[i].cross(N[i])
        r = max(radii[i], 2e-4)
        for k in range(segs):
            a = TAU * k / segs
            verts.append(P[i] + N[i] * (r * aspect * math.cos(a)) + B * (r * math.sin(a)))
    faces = []
    for i in range(n - 1):
        for k in range(segs):
            k2 = (k + 1) % segs
            faces.append((i * segs + k, i * segs + k2, (i + 1) * segs + k2, (i + 1) * segs + k))
    if cap[0]:
        faces.append(tuple(range(segs - 1, -1, -1)))
    if cap[1]:
        faces.append(tuple((n - 1) * segs + k for k in range(segs)))
    return xf([tuple(v) for v in verts], M), faces


def jitter_vf(vf, rng, amp=0.0005):
    v, f = vf
    return [(x + rng.uniform(-amp, amp), y + rng.uniform(-amp, amp), z + rng.uniform(-amp, amp)) for x, y, z in v], f


# ------------------------------------------------------------------------------------------ builder
class GB:
    """Accumulates primitives into one bmesh -> one mesh object (several material slots)."""

    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        self.mats = []

    def slot(self, mat):
        if mat is None:
            return 0
        if mat not in self.mats:
            self.mats.append(mat)
        return self.mats.index(mat)

    def add(self, vf, mat=None, smooth=False, bevel=None, M=None, closed=True, bevel_angle=30.0):
        verts, faces = vf
        if M is not None:
            verts = xf(verts, M)
        bm = self.bm
        vs = [bm.verts.new(v) for v in verts]
        mi = self.slot(mat)
        new = []
        for f in faces:
            try:
                face = bm.faces.new([vs[i] for i in f])
            except ValueError:
                continue
            face.material_index = mi
            face.smooth = smooth
            new.append(face)
        if not new:
            return new
        if closed:
            bmesh.ops.recalc_face_normals(bm, faces=new)
        if bevel:
            w, segs = bevel
            lim = math.radians(bevel_angle)
            edges = set()
            for f in new:
                for e in f.edges:
                    if len(e.link_faces) == 2:
                        ang = e.calc_face_angle(0.0)
                        if ang > lim:
                            edges.add(e)
            if edges:
                try:
                    res = bmesh.ops.bevel(bm, geom=list(edges), offset=w, offset_type="OFFSET", segments=segs,
                                          profile=0.5, affect="EDGES", clamp_overlap=True, loop_slide=True)
                    for f in res.get("faces", []):
                        f.smooth = True
                        f.material_index = mi
                except Exception as ex:      # bevel can fail on degenerate input; keep the unbevelled part
                    print("[doorwall] bevel failed:", ex)
        return new

    def finish(self, col, smooth_all=False, bevel_mod=None, location=(0, 0, 0)):
        bm = self.bm
        if smooth_all:
            for f in bm.faces:
                f.smooth = True
        me = bpy.data.meshes.new(self.name)
        bm.to_mesh(me)
        bm.free()
        for m in self.mats:
            me.materials.append(m)
        me.update()
        ob = bpy.data.objects.new(self.name, me)
        col.objects.link(ob)
        ob.location = location
        if bevel_mod:
            m = ob.modifiers.new("Bevel", "BEVEL")
            m.width, m.segments = bevel_mod
            m.limit_method = "ANGLE"
            m.angle_limit = math.radians(35)
            m.harden_normals = True
        return ob


# ------------------------------------------------------------------------------------------ text
def text_vf(text, font_path, size, thick=0.001, M=None, align="CENTER", resolution=4, fallback=True):
    """Extruded text mesh in the local XY plane (z from 0 to thick).  Returns (verts, faces)."""
    cu = bpy.data.curves.new("_t", "FONT")
    cu.body = text
    try:
        cu.font = bpy.data.fonts.load(font_path, check_existing=True)
    except Exception:
        pass
    cu.size = size
    cu.extrude = thick / 2
    cu.resolution_u = resolution
    cu.align_x = align
    cu.align_y = "CENTER"
    ob = bpy.data.objects.new("_t", cu)
    bpy.context.scene.collection.objects.link(ob)
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    verts = [(v.co.x, v.co.y, v.co.z + thick / 2) for v in me.vertices]
    faces = [tuple(p.vertices) for p in me.polygons]
    bpy.data.objects.remove(ob, do_unlink=True)
    bpy.data.curves.remove(cu)
    bpy.data.meshes.remove(me)
    return xf(verts, M), faces


# ------------------------------------------------------------------------------------------ UV helpers
def uv_obj(name, verts, faces, uvs, col, mat, smooth=False, M=None):
    """mesh object with an explicit UV layer.  uvs: one list of (u, v) per face (per corner), or a callable
    (local_vertex_xyz) -> (u, v) evaluated on the UNtransformed (local) coordinates."""
    local = [tuple(v) for v in verts]
    verts = xf(verts, M)
    bm = bmesh.new()
    uvl = bm.loops.layers.uv.new("UVMap")
    vs = [bm.verts.new(v) for v in verts]
    for fi, f in enumerate(faces):
        try:
            face = bm.faces.new([vs[i] for i in f])
        except ValueError:
            continue
        face.smooth = smooth
        for k, lp in enumerate(face.loops):
            vi = f[k]
            lp[uvl].uv = uvs(local[vi]) if callable(uvs) else uvs[fi][k]
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if mat is not None:
        me.materials.append(mat)
    ob = bpy.data.objects.new(name, me)
    col.objects.link(ob)
    return ob


def image_mat(name, path, rough=0.55, coat=0.0, bump=0.0, sheen=0.0, spec=0.5, emission=None):
    """module-private Principled material driven by an image texture (UV mapped)."""
    full = "XIII/doorwall_" + name
    m = bpy.data.materials.get(full)
    if m is not None:
        return m
    m = bpy.data.materials.new(full)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bs = nt.nodes.new("ShaderNodeBsdfPrincipled")
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(path, check_existing=True)
    tex.image.colorspace_settings.name = "sRGB"
    tex.interpolation = "Cubic"
    nt.links.new(tex.outputs["Color"], bs.inputs["Base Color"])
    bs.inputs["Roughness"].default_value = rough
    bs.inputs["Specular IOR Level"].default_value = spec
    if coat:
        bs.inputs["Coat Weight"].default_value = coat
        bs.inputs["Coat Roughness"].default_value = 0.08
    if sheen:
        bs.inputs["Sheen Weight"].default_value = sheen
    if bump:
        bn = nt.nodes.new("ShaderNodeBump")
        bn.inputs["Strength"].default_value = bump
        bn.inputs["Distance"].default_value = 0.002
        nt.links.new(tex.outputs["Color"], bn.inputs["Height"])
        nt.links.new(bn.outputs["Normal"], bs.inputs["Normal"])
    nt.links.new(bs.outputs["BSDF"], out.inputs["Surface"])
    m["rb_real"] = True
    return m


# ------------------------------------------------------------------------------------------ worn / broken trim
def broken_ring(gb, rect, profile, mat, M, rng, keep=0.65, seg=(0.05, 0.22), gap=(0.012, 0.07), jitter=0.0):
    """A closed rectangular trim line (e.g. a gilt fillet) that is only partly present: each side is cut into pieces with
    random gaps (gold leaf worn away).  rect = (x0, y0, x1, y1); profile = closed polygon [(off, h)] (off inward)."""
    x0, y0, x1, y1 = rect
    corners = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    for i in range(4):
        a = V(corners[i])
        b = V(corners[(i + 1) % 4])
        L = (b - a).length
        d = (b - a) / L
        t = rng.uniform(0.0, 0.03)
        while t < L - 0.01:
            ln = rng.uniform(*seg)
            e = min(t + ln, L)
            if rng.random() < keep:
                p0, p1 = a + d * t, a + d * e
                gb.add(loft_vf([(p0.x, p0.y), (p1.x, p1.y)], profile, closed=False), mat, M=M)
            t = e + rng.uniform(*gap)
