"""mod_doorwall_frames.py - the two framed silhouette portraits on the D wall (gilt rococo frame + dark liner + glass + foxed mount)."""
import os, math
from mathutils import Vector as V, Matrix
import rb_spec as S
import rb_common as rb
import rb_materials as RM
import mod_doorwall_geo as G
from mod_doorwall_geo import GB, bbox_vf, loft_vf, rect_path, lathe_vf, prism_vf, tube_vf, catmull, spiral_pts, TAU, PI

HERE = os.path.dirname(os.path.abspath(__file__))
TEX = os.path.join(HERE, "assets", "doorwall")


def rocaille_corner(gb, mat, M, sx, sy, W, H, zf, rng, scale=1.0):
    """C-scrolls, leaf and bead on one corner of the frame (canonical corner frame: u along the top edge, v down the side)."""
    cx_, cy_ = -sx * W / 2, -sy * H / 2

    def P(u, v, z=zf):
        return (cx_ + sx * u * scale, cy_ + sy * v * scale, z)

    # main volute
    pts = [P(0.022 + r * math.cos(a), 0.022 + r * math.sin(a), zf + 0.003) for (r, a) in
           [(0.020 - 0.016 * i / 22, math.radians(200 + 520 * i / 22)) for i in range(23)]]
    rad = [(0.0042 - 0.0026 * i / 22) * scale for i in range(23)]
    gb.add(tube_vf(pts, rad, 7, M=M), mat, smooth=True)
    # tails along both edges
    for tail in ([(0.018, 0.003), (0.044, 0.010), (0.070, 0.005), (0.094, 0.013)], [(0.003, 0.018), (0.010, 0.044), (0.005, 0.070), (0.013, 0.094)]):
        c = catmull([(u, v, 0) for (u, v) in tail], 5)
        pts = [P(u, v, zf + 0.0035) for (u, v, _) in c]
        n = len(pts)
        gb.add(tube_vf(pts, [(0.0048 - 0.0034 * (i / (n - 1))) * scale for i in range(n)], 7, M=M), mat, smooth=True)
    # leaf lumps
    for (u, v, rz) in ((0.046, 0.020, 12), (0.020, 0.046, 78)):
        gb.add(G.sphere_vf(1.0, 12, 8, M=M @ Matrix.Translation(P(u, v, zf + 0.0025)) @ Matrix.Rotation(math.radians(rz * sx * sy), 4, "Z"),
                           sc=(0.0140 * scale, 0.0058 * scale, 0.0036)), mat, smooth=True)
    gb.add(G.sphere_vf(0.0058 * scale, 12, 8, M=M @ Matrix.Translation(P(0.022, 0.022, zf + 0.0045))), mat, smooth=True)


def rocaille_mid(gb, mat, M, W, H, zf, side, scale=1.0):
    """cartouche at the middle of one side: bead + two small scrolls + a leaf pair (side: 0 top, 1 right, 2 bottom, 3 left)."""
    ang = [0.0, -PI / 2, PI, PI / 2][side]
    L = [W, H, W, H][side]
    base = {0: (0.0, H / 2), 1: (W / 2, 0.0), 2: (0.0, -H / 2), 3: (-W / 2, 0.0)}[side]
    R = Matrix.Rotation(ang, 4, "Z")

    def P(u, v, z):
        p = R @ V((u * scale, -v * scale, 0))      # v points inward
        return (base[0] + p.x, base[1] + p.y, z)

    gb.add(G.sphere_vf(0.0085 * scale, 14, 8, M=M @ Matrix.Translation(P(0, 0.018, zf + 0.0045))), mat, smooth=True)
    for sgn in (-1, 1):
        pts = [P(sgn * (0.026 + r * math.cos(a)), 0.016 + r * math.sin(a), zf + 0.003)
               for (r, a) in [(0.012 - 0.009 * i / 16, math.radians(180 + sgn * 0 + 430 * i / 16 * sgn)) for i in range(17)]]
        gb.add(tube_vf(pts, [(0.0034 - 0.0020 * i / 16) * scale for i in range(17)], 7, M=M), mat, smooth=True)
        gb.add(G.sphere_vf(1.0, 12, 8, M=M @ Matrix.Translation(P(sgn * 0.052, 0.012, zf + 0.0025)) @ Matrix.Rotation(sgn * 0.5, 4, "Z"),
                           sc=(0.012 * scale, 0.0045 * scale, 0.003)), mat, smooth=True)


def make_frame(col, rng, name, cx, cz, W, H, prof, liner_w, mount_png, gilt_mat, wood_mat, tilt_deg, lean_deg, ornate=True, lip=True,
               mount_rough=0.8, lip_mat=None):
    MW = G.wall_matrix(cx, cz)
    pivot = V((0, -H / 2, 0))
    Mt = Matrix.Translation(pivot) @ Matrix.Rotation(math.radians(lean_deg), 4, "X") @ Matrix.Rotation(math.radians(tilt_deg), 4, "Z") @ Matrix.Translation(-pivot)
    M = MW @ Mt
    zb = 0.004                                    # frame back plane (a hair off the wall)
    gb = GB(name + "_frame")
    prof2 = [(o, h + zb) for (o, h) in prof]
    vf = loft_vf(rect_path(-W / 2, -H / 2, W / 2, H / 2), prof2, closed=True)
    gb.add(G.jitter_vf(vf, rng, 0.0003), gilt_mat, smooth=True, M=M)
    fw = prof[-1][0] if prof[-1][0] > prof[-2][0] else max(o for o, h in prof)
    fw = max(o for o, h in prof)
    gh = max(h for o, h in prof) + zb
    if ornate:
        orn = GB(name + "_ornament")
        for sx in (-1, 1):
            for sy in (-1, 1):
                rocaille_corner(orn, gilt_mat, M, sx, sy, W, H, gh - 0.002, rng)
        for side in range(4):
            rocaille_mid(orn, gilt_mat, M, W, H, gh - 0.002, side)
        orn.finish(col)
    # dark liner (slip) inside the moulding
    lw = liner_w
    lprof = [(0.0, zb), (0.0, zb + 0.0125), (lw * 0.35, zb + 0.0135), (lw, zb + 0.0105), (lw, zb)]
    lprof = [(o + fw, h) for (o, h) in lprof]
    gb.add(loft_vf(rect_path(-W / 2, -H / 2, W / 2, H / 2), lprof, closed=True), wood_mat, smooth=True, M=M)
    if lip:
        gl = GB(name + "_lip")
        lp = [(fw + lw, zb + 0.0070), (fw + lw + 0.0045, zb + 0.0070), (fw + lw + 0.0045, zb + 0.0112), (fw + lw, zb + 0.0112)]
        gl.add(loft_vf(rect_path(-W / 2, -H / 2, W / 2, H / 2), lp, closed=True), lip_mat or gilt_mat, M=M)
        gl.finish(col)
    iw, ih = W - 2 * (fw + lw), H - 2 * (fw + lw)
    # backboard + mount (UV) + glass
    gb.add(bbox_vf(-W / 2 + 0.004, -H / 2 + 0.004, zb - 0.0035, W / 2 - 0.004, H / 2 - 0.004, zb + 0.0005), wood_mat, M=M)
    ob = gb.finish(col)
    mm = G.image_mat(os.path.splitext(os.path.basename(mount_png))[0], mount_png, rough=mount_rough, spec=0.35)
    x0, x1, y0, y1, z0, z1 = -iw / 2 - 0.004, iw / 2 + 0.004, -ih / 2 - 0.004, ih / 2 + 0.004, zb + 0.0005, zb + 0.0021
    # the mount board is slightly larger than the window; the texture maps onto its full area
    verts = [(x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    G.uv_obj(name + "_mount", verts, [(0, 1, 2, 3)], [[(0, 0), (1, 0), (1, 1), (0, 1)]], col, mm, M=M)
    gg = GB(name + "_glass")
    gg.add(bbox_vf(-iw / 2 - 0.002, -ih / 2 - 0.002, zb + 0.0060, iw / 2 + 0.002, ih / 2 + 0.002, zb + 0.0090), RM.get("glass_clear"), M=M)
    if not os.environ.get('DW_NOGLASS'):
        gg.finish(col)
    return ob


def build_portraits(col, rng):
    gilt = RM.get("gilt_trim")
    ebony = RM.get("wood_ebony_black")
    walnut = RM.get("wood_walnut_varnished")
    p1, p2 = S.PORTRAIT_SIL_1, S.PORTRAIT_SIL_2
    # --- portrait 1: gilded rococo frame, woman's silhouette
    prof1 = [(0.0, 0.0), (0.0, 0.0195), (0.0035, 0.0225), (0.0075, 0.0235), (0.0115, 0.0215), (0.0150, 0.0225), (0.0205, 0.0200),
             (0.0255, 0.0155), (0.0300, 0.0120), (0.0345, 0.0100), (0.0345, 0.0)]
    make_frame(col, rng, "doorwall/portrait1", p1["cx"], p1["cz"], p1["w"], p1["h"], prof1, 0.012,
               os.path.join(TEX, "mount_woman.png"), gilt, ebony, tilt_deg=0.55, lean_deg=1.4, ornate=True, lip_mat=gilt)
    # --- portrait 2: smaller plain dark-wood frame with a gilt lip, man in a bowler hat
    prof2 = [(0.0, 0.0), (0.0, 0.0170), (0.0040, 0.0200), (0.0120, 0.0205), (0.0200, 0.0185), (0.0270, 0.0150), (0.0320, 0.0125), (0.0320, 0.0)]
    make_frame(col, rng, "doorwall/portrait2", p2["cx"], p2["cz"], p2["w"], p2["h"], prof2, 0.010,
               os.path.join(TEX, "mount_man.png"), walnut, ebony, tilt_deg=-0.9, lean_deg=1.8, ornate=False, lip=True, lip_mat=gilt)
