"""rb_shell_base.py - the minimal watertight room shell (walls with the door + window openings, floor, ceiling).

It is the SHARED BASE every module is previewed against, and the real "shell" module builds on the same
object names and UV convention so that nothing downstream changes:

  shell/Wall_D  shell/Wall_F  shell/Wall_W  shell/Wall_R    interior wall faces (door hole in D, window hole in W)
  shell/Reveal_Door  shell/Reveal_Window                      the 0.32 m deep tunnels through the walls
  shell/Floor  shell/Ceiling   shell/Outer   shell/DoorBack

UV convention (layer "UVMap"): real METRES.
  wall faces      u = coordinate along the wall (x for D/F, y for W/R, i.e. the world value), v = z
  floor / ceiling u = x, v = y
  reveals         jambs (u = depth into wall 0..T, v = z); head/sill (u = world s, v = depth)
"""
import bpy, bmesh, math
from mathutils import Vector as V
import rb_spec as S
import rb_common as rb
import rb_materials as RM

T = S.WALL_T


def P(wall, s, z, d=0.0):
    """wall-local (s along wall, z up, d outward depth) -> world xyz"""
    if wall == "D":
        return (s, S.Y_D + d, z)
    if wall == "F":
        return (s, S.Y_F - d, z)
    if wall == "W":
        return (S.X_W - d, s, z)
    if wall == "R":
        return (S.X_R + d, s, z)
    raise ValueError(wall)


def inward(wall):
    return V(S.WALLS[wall]["normal"])


class QuadSet:
    def __init__(self):
        self.q = []

    def add(self, pts, uvs, normal):
        a, b, c, d = [V(p) for p in pts]
        n = (b - a).cross(d - a)
        if n.dot(V(normal)) < 0:
            pts = [pts[0], pts[3], pts[2], pts[1]]
            uvs = [uvs[0], uvs[3], uvs[2], uvs[1]]
        self.q.append((pts, uvs))

    def build(self, name, col, mat):
        bm = bmesh.new()
        uvl = bm.loops.layers.uv.new("UVMap")
        for pts, uvs in self.q:
            vs = [bm.verts.new(p) for p in pts]
            f = bm.faces.new(vs)
            for lp, uv in zip(f.loops, uvs):
                lp[uvl].uv = uv
        me = bpy.data.meshes.new(name)
        bm.to_mesh(me)
        bm.free()
        ob = bpy.data.objects.new(name, me)
        col.objects.link(ob)
        if mat is not None:
            me.materials.append(mat)
        return ob


def _pieces(s0, s1, h, op):
    """Rectangles (sa, sb, za, zb) of a wall minus one opening op=(o0, o1, z0, z1)."""
    o0, o1, z0, z1 = op
    out = []
    if o0 > s0:
        out.append((s0, o0, 0.0, h))
    if o1 < s1:
        out.append((o1, s1, 0.0, h))
    if z0 > 0:
        out.append((o0, o1, 0.0, z0))
    if z1 < h:
        out.append((o0, o1, z1, h))
    return out


def opening_of(wall):
    if wall == S.DOOR["wall"]:
        d = S.DOOR
        return (d["cx"] - d["width"] / 2, d["cx"] + d["width"] / 2, 0.0, d["height"])
    if wall == S.WINDOW["wall"]:
        w = S.WINDOW
        return (w["cy"] - w["width"] / 2, w["cy"] + w["width"] / 2, w["z0"], w["z1"])
    return None


def build_base_shell(clear=True):
    col = rb.collection("V4 | shell_base", clear=clear)
    mat_wall = RM.get("placeholder_wall")
    mat_floor = RM.get("placeholder_floor")
    mat_trim = RM.get("placeholder_trim")
    mat_ceil = RM.get("ceiling_plaster")
    objs = {}

    # ---- interior wall faces + reveals + outer faces
    outer = QuadSet()
    reveals = {"D": QuadSet(), "W": QuadSet()}
    for w, info in S.WALLS.items():
        s0, s1 = info["s0"], info["s1"]
        op = opening_of(w)
        n_in = inward(w)
        inner = QuadSet()
        rects = _pieces(s0, s1, S.H, op) if op else [(s0, s1, 0.0, S.H)]
        for sa, sb, za, zb in rects:
            pts = [P(w, sa, za), P(w, sb, za), P(w, sb, zb), P(w, sa, zb)]
            inner.add(pts, [(sa, za), (sb, za), (sb, zb), (sa, zb)], n_in)
        objs["Wall_" + w] = inner.build("shell/Wall_" + w, col, mat_wall)
        # outer skin, extended past the corners so the outside is sealed
        orects = _pieces(s0 - T, s1 + T, S.H, op) if op else [(s0 - T, s1 + T, 0.0, S.H)]
        for sa, sb, za, zb in orects:
            pts = [P(w, sa, za, T), P(w, sb, za, T), P(w, sb, zb, T), P(w, sa, zb, T)]
            outer.add(pts, [(sa, za), (sb, za), (sb, zb), (sa, zb)], -n_in)
        # reveals
        if op:
            o0, o1, z0, z1 = op
            r = reveals[w]
            # jambs (normal points into the opening)
            for s_, nsign in ((o0, +1), (o1, -1)):
                pts = [P(w, s_, z0, 0), P(w, s_, z0, T), P(w, s_, z1, T), P(w, s_, z1, 0)]
                nrm = V(P(w, s_ + nsign, z0, 0)) - V(P(w, s_, z0, 0))
                r.add(pts, [(0, z0), (T, z0), (T, z1), (0, z1)], nrm)
            # head (faces down) and sill / threshold (faces up)
            pts = [P(w, o0, z1, 0), P(w, o1, z1, 0), P(w, o1, z1, T), P(w, o0, z1, T)]
            r.add(pts, [(o0, 0), (o1, 0), (o1, T), (o0, T)], (0, 0, -1))
            pts = [P(w, o0, z0, 0), P(w, o1, z0, 0), P(w, o1, z0, T), P(w, o0, z0, T)]
            r.add(pts, [(o0, 0), (o1, 0), (o1, T), (o0, T)], (0, 0, +1))
    objs["Reveal_Door"] = reveals["D"].build("shell/Reveal_Door", col, mat_wall)
    objs["Reveal_Window"] = reveals["W"].build("shell/Reveal_Window", col, mat_trim)

    # ---- plug closing the door tunnel at its outer end (the door module hangs the real leaf in the opening)
    dop = opening_of("D")
    plug = QuadSet()
    plug.add([P("D", dop[0], 0, T), P("D", dop[1], 0, T), P("D", dop[1], dop[3], T), P("D", dop[0], dop[3], T)],
             [(0, 0), (1, 0), (1, 2), (0, 2)], (0, -1, 0))
    objs["DoorBack"] = plug.build("shell/DoorBack", col, mat_trim)

    # ---- floor and ceiling (interior faces), their outer skins go to `outer`
    fl = QuadSet()
    fl.add([(S.X_W, S.Y_F, 0), (S.X_R, S.Y_F, 0), (S.X_R, S.Y_D, 0), (S.X_W, S.Y_D, 0)],
           [(S.X_W, S.Y_F), (S.X_R, S.Y_F), (S.X_R, S.Y_D), (S.X_W, S.Y_D)], (0, 0, 1))
    objs["Floor"] = fl.build("shell/Floor", col, mat_floor)
    ce = QuadSet()
    ce.add([(S.X_W, S.Y_F, S.H), (S.X_R, S.Y_F, S.H), (S.X_R, S.Y_D, S.H), (S.X_W, S.Y_D, S.H)],
           [(S.X_W, S.Y_F), (S.X_R, S.Y_F), (S.X_R, S.Y_D), (S.X_W, S.Y_D)], (0, 0, -1))
    objs["Ceiling"] = ce.build("shell/Ceiling", col, mat_ceil)
    xa, xb, ya, yb = S.X_W - T, S.X_R + T, S.Y_F - T, S.Y_D + T
    outer.add([(xa, ya, -0.3), (xb, ya, -0.3), (xb, yb, -0.3), (xa, yb, -0.3)], [(0, 0), (1, 0), (1, 1), (0, 1)], (0, 0, -1))
    outer.add([(xa, ya, S.H + 0.3), (xb, ya, S.H + 0.3), (xb, yb, S.H + 0.3), (xa, yb, S.H + 0.3)], [(0, 0), (1, 0), (1, 1), (0, 1)], (0, 0, 1))
    # the wall outers stop at z=0 .. H; close the slabs' rims
    for w in "DFWR":
        s0, s1 = S.WALLS[w]["s0"] - T, S.WALLS[w]["s1"] + T
        for za, zb in ((-0.3, 0.0), (S.H, S.H + 0.3)):
            outer.add([P(w, s0, za, T), P(w, s1, za, T), P(w, s1, zb, T), P(w, s0, zb, T)],
                      [(0, 0), (1, 0), (1, 1), (0, 1)], -inward(w))
    objs["Outer"] = outer.build("shell/Outer", col, mat_trim)

    for k, o in objs.items():
        o["rb_role"] = "shell_base"
    return col, objs


if __name__ == "__main__":
    c, o = build_base_shell()
    print({k: len(v.data.polygons) for k, v in o.items()})
