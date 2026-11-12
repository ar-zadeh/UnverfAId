"""mod_windowwall_util.py - geometry toolkit private to the windowwall module.

MB  = mesh builder: many primitives accumulate in ONE bmesh (per-face material slot) -> one Blender object.
W3  = wall-local -> world for the W wall (s along the wall = +Y, z up, d = depth OUTWARD from the interior face).
Frame convention for wall-mounted work:  ex = +Y (width), ey = +Z (height), en = +X (out of the wall into the room),
ex x ey = en, so a feature "n" metres proud of the wall is at world x = X_W + n  (n < 0 = inside the reveal).
"""
import bpy, bmesh, math, random
from mathutils import Vector as V, Matrix, Quaternion, Euler
import rb_spec as S
import rb_common as rb

EX = V((0, 1, 0))
EY = V((0, 0, 1))
EN = V((1, 0, 0))


def W3(s, z, d=0.0):
    """wall-local (s along wall = world y, z, d outward depth) -> world position on the W wall."""
    return V((S.X_W - d, s, z))


def _rot3(rot):
    if rot is None:
        return None
    if isinstance(rot, Matrix):
        return rot.to_3x3()
    return Euler(rot).to_matrix()


def basis(ex, ey, en):
    """4x4 matrix whose columns are ex, ey, en (local -> world rotation)."""
    m = Matrix.Identity(4)
    for i in range(3):
        m[i][0], m[i][1], m[i][2] = ex[i], ey[i], en[i]
    return m


def rot_to(vec_from, vec_to):
    """4x4 rotation taking direction vec_from onto vec_to."""
    return V(vec_from).rotation_difference(V(vec_to)).to_matrix().to_4x4()


class MB:
    """Accumulates primitives into one bmesh.  Material = bpy Material (slots created on demand)."""

    def __init__(self, name):
        self.name = name
        self.bm = bmesh.new()
        self.mats = []

    # ------------------------------------------------------------------ plumbing
    def slot(self, mat):
        if mat is None:
            mat = self.mats[0] if self.mats else None
            if mat is None:
                return 0
        if mat not in self.mats:
            self.mats.append(mat)
        return self.mats.index(mat)

    def _merge(self, tmp, mi, smooth=None):
        bm = self.bm
        vm = {}
        for v in tmp.verts:
            vm[v] = bm.verts.new(v.co)
        for f in tmp.faces:
            try:
                nf = bm.faces.new([vm[v] for v in f.verts])
            except ValueError:
                continue
            nf.material_index = mi
            nf.smooth = f.smooth if smooth is None else smooth
        tmp.free()

    def _finish(self, tmp, mat, xf=None, closed=True, smooth=None):
        if xf is not None:
            bmesh.ops.transform(tmp, matrix=xf, verts=tmp.verts)
        if closed:
            bmesh.ops.recalc_face_normals(tmp, faces=tmp.faces)
        self._merge(tmp, self.slot(mat), smooth)

    # ------------------------------------------------------------------ primitives
    def box(self, c, size, mat=None, rot=None, bevel=0.0, segs=2, xf=None):
        """Box centred at c with full extents size (x, y, z), optionally rotated about its centre, bevelled."""
        tmp = bmesh.new()
        bmesh.ops.create_cube(tmp, size=1.0)
        bmesh.ops.scale(tmp, vec=V(size), verts=tmp.verts)
        if bevel > 0:
            w = min(bevel, 0.45 * min(size))
            if w > 2e-5:
                bmesh.ops.bevel(tmp, geom=list(tmp.edges), offset=w, offset_type="OFFSET", segments=segs,
                                affect="EDGES", clamp_overlap=True)
        m = Matrix.Translation(V(c))
        r = _rot3(rot)
        if r is not None:
            m = m @ r.to_4x4()
        if xf is not None:
            m = xf @ m
        self._finish(tmp, mat, m)

    def box_ab(self, a, b, mat=None, bevel=0.0, segs=2):
        """Axis-aligned box from min corner a to max corner b."""
        a, b = V(a), V(b)
        lo = V((min(a.x, b.x), min(a.y, b.y), min(a.z, b.z)))
        hi = V((max(a.x, b.x), max(a.y, b.y), max(a.z, b.z)))
        self.box((lo + hi) / 2, hi - lo, mat, bevel=bevel, segs=segs)

    def prism(self, poly, z0, z1, mat=None, xf=None, bevel=0.0, segs=1):
        """Extrude a 2D polygon (CCW, (x,y) list) from z0 to z1 in local space, then transform by xf."""
        tmp = bmesh.new()
        n = len(poly)
        vb = [tmp.verts.new((x, y, z0)) for x, y in poly]
        vt = [tmp.verts.new((x, y, z1)) for x, y in poly]
        tmp.faces.new(vb[::-1])
        tmp.faces.new(vt)
        for i in range(n):
            j = (i + 1) % n
            tmp.faces.new([vb[i], vb[j], vt[j], vt[i]])
        if bevel > 0:
            bmesh.ops.bevel(tmp, geom=list(tmp.edges), offset=bevel, offset_type="OFFSET", segments=segs,
                            affect="EDGES", clamp_overlap=True)
        self._finish(tmp, mat, xf)

    def sweep_straight(self, profile, p0, p1, u, v, mat=None, n0=None, n1=None, smooth=False):
        """Extrude a CLOSED 2D profile [(a, b)...] along p0->p1.  Profile point (a,b) sits at p + a*u + b*v.
        n0/n1 = optional mitre-plane normals at the two ends (default: perpendicular cut)."""
        p0, p1, u, v = V(p0), V(p1), V(u), V(v)
        w = (p1 - p0).normalized()
        tmp = bmesh.new()
        rings = []
        for p, nrm in ((p0, n0), (p1, n1)):
            ring = []
            for a, b in profile:
                q = p + u * a + v * b
                if nrm is not None:
                    den = w.dot(nrm)
                    if abs(den) > 1e-6:
                        q = q - w * ((q - p).dot(nrm) / den)
                ring.append(tmp.verts.new(q))
            rings.append(ring)
        n = len(profile)
        r0, r1 = rings
        for i in range(n):
            j = (i + 1) % n
            tmp.faces.new([r0[i], r0[j], r1[j], r1[i]])
        tmp.faces.new(r0[::-1])
        tmp.faces.new(r1)
        self._finish(tmp, mat, None, smooth=smooth)

    def lathe(self, profile, segs=32, mat=None, xf=None, smooth=True, closed=True, start_angle=0.0, sweep=math.tau):
        """Surface of revolution about local Z.  profile [(r, z)...]: outer wall bottom->top, then (for hollow shapes) inner wall
        top->bottom; material on the LEFT of travel, normal on the RIGHT.  r = 0 collapses to a pole."""
        tmp = bmesh.new()
        full = abs(sweep - math.tau) < 1e-6
        nseg = segs if full else segs + 1
        rings = []
        for r, z in profile:
            if r < 1e-7:
                rings.append(tmp.verts.new((0.0, 0.0, z)))
            else:
                rings.append([tmp.verts.new((r * math.cos(start_angle + sweep * i / segs),
                                             r * math.sin(start_angle + sweep * i / segs), z)) for i in range(nseg)])
        for k in range(len(profile) - 1):
            A, B = rings[k], rings[k + 1]
            for i in range(segs if full else segs):
                i2 = (i + 1) % nseg
                if isinstance(A, list) and isinstance(B, list):
                    tmp.faces.new([A[i], A[i2], B[i2], B[i]])
                elif isinstance(A, list):          # B is a pole above
                    tmp.faces.new([A[i], A[i2], B])
                elif isinstance(B, list):          # A is a pole below
                    tmp.faces.new([A, B[i2], B[i]])
        for f in tmp.faces:
            f.smooth = smooth
        bmesh.ops.remove_doubles(tmp, verts=tmp.verts, dist=1e-6)
        self._finish(tmp, mat, xf, closed=closed, smooth=smooth)

    def cylinder(self, p0, p1, r0, r1=None, mat=None, segs=16, caps=True, smooth=True, bevel=0.0):
        p0, p1 = V(p0), V(p1)
        d = p1 - p0
        L = d.length
        if L < 1e-9:
            return
        tmp = bmesh.new()
        bmesh.ops.create_cone(tmp, cap_ends=caps, cap_tris=False, segments=segs, radius1=r0,
                              radius2=(r0 if r1 is None else r1), depth=L)
        if bevel > 0 and caps:
            bmesh.ops.bevel(tmp, geom=[e for e in tmp.edges if len(e.link_faces) == 2 and not e.smooth] or list(tmp.edges),
                            offset=bevel, offset_type="OFFSET", segments=2, affect="EDGES", clamp_overlap=True)
        m = Matrix.Translation((p0 + p1) / 2) @ d.to_track_quat("Z", "Y").to_matrix().to_4x4()
        for f in tmp.faces:
            f.smooth = smooth
        self._finish(tmp, mat, m, closed=caps, smooth=smooth)

    def sphere(self, c, r, mat=None, segs=24, rings=12, scale=(1, 1, 1), rot=None, smooth=True):
        tmp = bmesh.new()
        bmesh.ops.create_uvsphere(tmp, u_segments=segs, v_segments=rings, radius=r)
        m = Matrix.Translation(V(c))
        rr = _rot3(rot)
        if rr is not None:
            m = m @ rr.to_4x4()
        m = m @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
        for f in tmp.faces:
            f.smooth = smooth
        self._finish(tmp, mat, m, smooth=smooth)

    def torus(self, c, R, r, axis=(0, 0, 1), mat=None, major=48, minor=10, smooth=True, arc=None, arc_start=0.0, roll=0.0):
        """Torus (or arc of one) centred at c, ring plane normal = axis."""
        tmp = bmesh.new()
        full = arc is None or abs(arc - math.tau) < 1e-6
        mj = major if full else major + 1
        span = math.tau if full else arc
        rings = []
        for i in range(mj):
            a = arc_start + span * i / major
            ring = []
            for k in range(minor):
                b = math.tau * k / minor + roll
                rad = R + r * math.cos(b)
                ring.append(tmp.verts.new((rad * math.cos(a), rad * math.sin(a), r * math.sin(b))))
            rings.append(ring)
        for i in range(major if not full else major):
            i2 = (i + 1) % mj if full else i + 1
            if not full and i2 >= mj:
                break
            for k in range(minor):
                k2 = (k + 1) % minor
                tmp.faces.new([rings[i][k], rings[i2][k], rings[i2][k2], rings[i][k2]])
        for f in tmp.faces:
            f.smooth = smooth
        m = Matrix.Translation(V(c)) @ V((0, 0, 1)).rotation_difference(V(axis).normalized()).to_matrix().to_4x4()
        self._finish(tmp, mat, m, closed=full, smooth=smooth)
        if not full:
            pass

    def tube(self, pts, radii, mat=None, sides=6, cap_start=True, cap_end=True, smooth=True, roll0=0.0):
        """Round tube along a polyline with per-point radius (parallel-transport frames).  Writes straight into the bmesh."""
        n = len(pts)
        if n < 2:
            return
        bm = self.bm
        mi = self.slot(mat)
        P = [V(p) for p in pts]
        tang = []
        for i in range(n):
            if i == 0:
                t = P[1] - P[0]
            elif i == n - 1:
                t = P[-1] - P[-2]
            else:
                t = P[i + 1] - P[i - 1]
            if t.length < 1e-9:
                t = tang[-1] if tang else V((0, 0, 1))
            tang.append(t.normalized())
        t0 = tang[0]
        ref = V((0, 0, 1)) if abs(t0.z) < 0.9 else V((1, 0, 0))
        nrm = t0.cross(ref).normalized()
        if roll0:
            nrm = Quaternion(t0, roll0) @ nrm
        rings = []
        prev_t = t0
        for i in range(n):
            if i > 0:
                q = prev_t.rotation_difference(tang[i])
                nrm = (q @ nrm)
                nrm = (nrm - tang[i] * nrm.dot(tang[i])).normalized()
                prev_t = tang[i]
            b = tang[i].cross(nrm)
            r = radii[i] if hasattr(radii, "__len__") else radii
            ring = []
            for k in range(sides):
                a = math.tau * k / sides
                ring.append(bm.verts.new(P[i] + (nrm * math.cos(a) + b * math.sin(a)) * r))
            rings.append(ring)
        faces = []
        for i in range(n - 1):
            for k in range(sides):
                k2 = (k + 1) % sides
                try:
                    f = bm.faces.new([rings[i][k], rings[i][k2], rings[i + 1][k2], rings[i + 1][k]])
                    f.material_index = mi
                    f.smooth = smooth
                except ValueError:
                    pass
        if cap_start:
            try:
                f = bm.faces.new(rings[0][::-1])
                f.material_index = mi
            except ValueError:
                pass
        if cap_end:
            try:
                f = bm.faces.new(rings[-1])
                f.material_index = mi
            except ValueError:
                pass

    def poly_face(self, pts, mat=None, smooth=False):
        """Single n-gon (no thickness)."""
        bm = self.bm
        try:
            f = bm.faces.new([bm.verts.new(p) for p in pts])
        except ValueError:
            return None
        f.material_index = self.slot(mat)
        f.smooth = smooth
        return f

    # ------------------------------------------------------------------ result
    def to_object(self, col, origin=(0, 0, 0), smooth_angle=35.0, name=None):
        bm = self.bm
        origin = V(origin)
        if origin.length > 0:
            bmesh.ops.translate(bm, vec=-origin, verts=bm.verts)
        if smooth_angle is not None:
            lim = math.radians(smooth_angle)
            for f in bm.faces:
                f.smooth = True
            for e in bm.edges:
                if len(e.link_faces) == 2:
                    e.smooth = e.calc_face_angle(0.0) < lim
                else:
                    e.smooth = False
        nm = name or self.name
        me = bpy.data.meshes.new(nm)
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(nm, me)
        col.objects.link(ob)
        ob.location = origin
        for m in self.mats:
            me.materials.append(m)
        return ob

    def empty(self):
        return len(self.bm.faces) == 0


# ====================================================================================== higher-level pieces
def mitred_frame(mb, mat, profile, org, ex, ey, en, w, h, sides=("bottom", "right", "top", "left")):
    """Four mitred mouldings around the INNER rectangle (w x h) whose lower-left corner is `org`, lying in the plane spanned
    by unit vectors ex (width) and ey (height); en = ex x ey = direction in which `b` (profile height) grows.
    profile: closed [(a, b)...], a = distance outward from the rectangle edge, b = height above the plane (en direction).
    Missing sides => the neighbouring pieces end in a plain perpendicular cut."""
    ex, ey, en = V(ex), V(ey), V(en)
    org = V(org)
    c = {"bl": org, "br": org + ex * w, "tr": org + ex * w + ey * h, "tl": org + ey * h}
    # clockwise as seen from +en: bottom (ex), right (ey), top (-ex), left (-ey);  outward o = t rotated -90 deg about en
    pieces = [("bottom", c["bl"], c["br"], -ey), ("right", c["br"], c["tr"], ex),
              ("top", c["tr"], c["tl"], ey), ("left", c["tl"], c["bl"], -ex)]
    order = [p[0] for p in pieces]
    k2 = math.sqrt(0.5)
    for idx, (name, p0, p1, o) in enumerate(pieces):
        if name not in sides:
            continue
        t = (p1 - p0).normalized()
        prev_name = order[(idx - 1) % 4]
        next_name = order[(idx + 1) % 4]
        n0 = (t + o) * k2 if prev_name in sides else None
        n1 = (t - o) * k2 if next_name in sides else None
        mb.sweep_straight(profile, p0, p1, o, en, mat, n0, n1)


def panel_cells(w, h, nx, ny, stile, rail, mid_s=None, mid_r=None):
    """Field rectangles (u0, v0, u1, v1) of a stile-and-rail frame with nx x ny panels."""
    mid_s = stile if mid_s is None else mid_s
    mid_r = rail if mid_r is None else mid_r
    cw = (w - 2 * stile - (nx - 1) * mid_s) / nx
    ch = (h - 2 * rail - (ny - 1) * mid_r) / ny
    out = []
    for j in range(ny):
        for i in range(nx):
            u0 = stile + i * (cw + mid_s)
            v0 = rail + j * (ch + mid_r)
            out.append((u0, v0, u0 + cw, v0 + ch))
    return out


def panelled(mb, mat_frame, org, ex, ey, en, w, h, thick, nx=1, ny=1, stile=0.07, rail=0.07, mid_s=None, mid_r=None,
             recess=0.012, bead=0.007, mat_panel=None, mat_bead=None, bevel=0.0012, cells=None, bead_h=None):
    """Stile-and-rail panelling on the plane at `org` (lower-left corner at the BACK, n = 0), growing to n = thick.
    Back plate + raised frame + recessed fields + bead mouldings around each field.  Returns list of field rectangles."""
    ex, ey, en = V(ex), V(ey), V(en)
    org = V(org)
    mat_panel = mat_panel or mat_frame
    mat_bead = mat_bead or mat_frame
    xf = basis(ex, ey, en) @ Matrix.Translation(V((0, 0, 0)))
    base = Matrix.Translation(org) @ basis(ex, ey, en)

    def B(u0, v0, n0, u1, v1, n1, mat, bev=bevel):
        mb.box(V(((u0 + u1) / 2, (v0 + v1) / 2, (n0 + n1) / 2)), (u1 - u0, v1 - v0, n1 - n0), mat, bevel=bev, xf=base)

    cells = cells or panel_cells(w, h, nx, ny, stile, rail, mid_s, mid_r)
    fh = thick - recess
    B(0, 0, 0, w, h, fh, mat_panel, bevel)                      # back plate carrying the recessed fields
    # frame members as strips between the fields
    us = sorted({0.0, w} | {c[0] for c in cells} | {c[2] for c in cells})
    vs = sorted({0.0, h} | {c[1] for c in cells} | {c[3] for c in cells})
    inside = lambda uc, vc: any(c[0] < uc < c[2] and c[1] < vc < c[3] for c in cells)
    # greedy: horizontal runs of frame cells per grid row, merged along u
    for j in range(len(vs) - 1):
        run = None
        for i in range(len(us) - 1):
            uc, vc = (us[i] + us[i + 1]) / 2, (vs[j] + vs[j + 1]) / 2
            frame = not inside(uc, vc)
            if frame and run is None:
                run = us[i]
            if (not frame or i == len(us) - 2) and run is not None:
                u_end = us[i + 1] if frame else us[i]
                B(run, vs[j], fh, u_end, vs[j + 1], thick, mat_frame)
                run = None
    bh = bead_h if bead_h is not None else recess * 0.8
    for (u0, v0, u1, v1) in cells:
        B(u0 - bead, v0 - bead, fh, u1 + bead, v0, fh + bh, mat_bead, min(bevel, bead * 0.4))
        B(u0 - bead, v1, fh, u1 + bead, v1 + bead, fh + bh, mat_bead, min(bevel, bead * 0.4))
        B(u0 - bead, v0, fh, u0, v1, fh + bh, mat_bead, min(bevel, bead * 0.4))
        B(u1, v0, fh, u1 + bead, v1, fh + bh, mat_bead, min(bevel, bead * 0.4))
    return cells


def smoothstep(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def clip_poly(poly, xmin, xmax, ymin, ymax):
    """Sutherland-Hodgman clip of a convex 2D polygon against an axis-aligned rectangle."""
    def clip(pts, inside, inter):
        out = []
        for i in range(len(pts)):
            a, b = pts[i], pts[(i + 1) % len(pts)]
            ia, ib = inside(a), inside(b)
            if ia and ib:
                out.append(b)
            elif ia and not ib:
                out.append(inter(a, b))
            elif not ia and ib:
                out.append(inter(a, b))
                out.append(b)
        return out
    pts = list(poly)
    for kind, val in (("x>", xmin), ("x<", xmax), ("y>", ymin), ("y<", ymax)):
        if not pts:
            break
        if kind[0] == "x":
            sgn = 1 if kind[1] == ">" else -1
            inside = lambda p, v=val, s=sgn: s * (p[0] - v) >= 0
            inter = lambda a, b, v=val: (v, a[1] + (b[1] - a[1]) * (v - a[0]) / (b[0] - a[0]))
        else:
            sgn = 1 if kind[1] == ">" else -1
            inside = lambda p, v=val, s=sgn: s * (p[1] - v) >= 0
            inter = lambda a, b, v=val: (a[0] + (b[0] - a[0]) * (v - a[1]) / (b[1] - a[1]), v)
        pts = clip(pts, inside, inter)
    return pts


def poly_area(poly):
    a = 0.0
    for i in range(len(poly)):
        x0, y0 = poly[i]
        x1, y1 = poly[(i + 1) % len(poly)]
        a += x0 * y1 - x1 * y0
    return a / 2
