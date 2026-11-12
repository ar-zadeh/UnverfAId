"""mod_walls_zones.py - where the wallpaper has peeled, read off the four reference photos.

Every polygon is given in PHOTO PIXELS (original photo coordinates, see tools/refcrop.py) together with the 4-point quad
that maps that part of the photo onto the wall (landmark based, proportional between the door frame / corners, because the
photos are not metrically consistent with rb_spec).  `zones(wall)` converts everything to wall metres:
    u = x (D, F walls) or y (W, R walls),  v = z.
kinds:  'peel'  paper gone, mostly pale plaster          'dark'  paper gone, old dark layer / soot / brick
        'faded' paper still there but pale and thin       'brick' recessed brick patch (geometry + alpha hole)
strength 0..1 = how sure the photo is about it (1 = clearly visible patch).
Pure python + numpy, imports only rb_spec.
"""
import os, sys
import numpy as np
_HERE = os.path.dirname(os.path.abspath(__file__))
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)
import rb_spec as S

# --------------------------------------------------------------------------------------------- landmarks from the spec
DFR = S.DOOR["cx"] + S.DOOR["width"] / 2 + S.DOOR["architrave_w"]      # door frame, outer right edge  (x)
DFL = S.DOOR["cx"] - S.DOOR["width"] / 2 - S.DOOR["architrave_w"]      # door frame, outer left edge   (x)
DOOR_TOP = S.DOOR["frame_top"]
DADO = S.DADO_H
CORN = S.H - S.CORNICE_DROP                                            # lowest visible wallpaper under the cornice


class _Cam:
    """Blender camera of rb_spec.CAMERAS (36 mm sensor width, shift in sensor-width units): pixel -> world ray."""
    def __init__(self, name):
        c = S.CAMERAS[name]
        self.loc = np.array(c["loc"], float)
        f = np.array(c["look_at"], float) - self.loc
        self.fwd = f / np.linalg.norm(f)
        r = np.cross(self.fwd, [0, 0, 1.0])
        self.right = r / np.linalg.norm(r)
        self.up = np.cross(self.right, self.fwd)
        self.lens = c["lens"]
        self.shift = c.get("shift", (0.0, 0.0))
        self.W, self.H = S.REFS[name]["size"]

    def ray(self, px, py):
        x = (px / self.W - 0.5 + self.shift[0]) * 36.0
        y = -(py - 0.5 * self.H) / self.W * 36.0 + self.shift[1] * 36.0
        d = x * self.right + y * self.up + self.lens * self.fwd
        return d / np.linalg.norm(d)

    def to_wall(self, wall, px, py):
        info = S.WALLS[wall]
        n = np.array(info["normal"], float)
        p0 = np.zeros(3)
        p0[1 if info["axis"] == "x" else 0] = info["plane"]
        r = self.ray(px, py)
        den = float(r @ n)
        t = float((p0 - self.loc) @ n) / den if abs(den) > 1e-9 else 1.0
        P = self.loc + t * r
        return float(P[0] if info["axis"] == "x" else P[1]), float(P[2])


def _pw(x, pairs):
    """piecewise linear interpolation / extrapolation through (x, value) pairs"""
    xs = [p[0] for p in pairs]; vs = [p[1] for p in pairs]
    if x <= xs[0]:
        i = 0
    elif x >= xs[-1]:
        i = len(xs) - 2
    else:
        i = max(j for j in range(len(xs) - 1) if xs[j] <= x)
    t = (x - xs[i]) / (xs[i + 1] - xs[i])
    return vs[i] + t * (vs[i + 1] - vs[i])


# photo -> wall mappings.  'cam': the solved rb_spec camera (accurate on the D wall).  'pw': landmark based (photos whose cameras
# are not solved, or whose wall geometry disagrees with the spec): s = piecewise in photo x through object landmarks,
# z from the photo's dado line and cornice line (both straight lines  y = a + b x).
ENTRIES = {
    "main_D":  dict(wall="D", cam="main"),
    "fw_D":    dict(wall="D", cam="fromwindow"),
    "fw_R":    dict(wall="R", xs=[(1258, S.Y_D), (1495, 2.05), (1560, 0.95), (1640, -0.45), (1672, -0.8)],
                    dado=(333.2, 0.0531), top=(500.3, -0.2705)),
    "fp_R":    dict(wall="R", xs=[(165, S.Y_F), (100, -2.05), (0, -1.2)],
                    dado=(463.0 + 165 * 0.158, -0.158), top=(18.0 + 165 * 0.2735, -0.2735)),
    "fp_F":    dict(wall="F", cam="fireplace", dado=(462.0, 0.0), top=(35.0, 0.0)),
    "fd_W":    dict(wall="W", xs=[(335, -2.5), (985, 1.0)], dado=(418.0, 0.0), top=(-253.0, 0.46)),
}


def _convert(entry, pts):
    e = ENTRIES[entry]
    out = []
    if "cam" in e and "dado" not in e:                         # pure camera projection
        cam = _Cam(e["cam"])
        for px, py in pts:
            out.append(cam.to_wall(e["wall"], px, py))
        return out
    if "cam" in e:                                             # camera for s, stretched z (fireplace F wall)
        cam = _Cam(e["cam"])
        for px, py in pts:
            s, _ = cam.to_wall(e["wall"], px, py)
            yd = e["dado"][0] + e["dado"][1] * px
            yt = e["top"][0] + e["top"][1] * px
            out.append((s, DADO + (yd - py) / (yd - yt) * (CORN - DADO)))
        return out
    for px, py in pts:                                         # landmark piecewise
        s = _pw(px, e["xs"])
        yd = e["dado"][0] + e["dado"][1] * px
        yt = e["top"][0] + e["top"][1] * px
        out.append((s, DADO + (yd - py) / (yd - yt) * (CORN - DADO)))
    return out


# (entry, kind, strength, polygon in photo px)
POLYS = [
    # ---------------------------------------------------------------- D wall, main photo (priority)
    ("main_D", "peel", 1.0, [(826, -10), (868, -10), (872, 40), (878, 75), (884, 110), (875, 140), (870, 170), (885, 195), (895, 215),
                              (888, 240), (895, 262), (905, 290), (905, 310), (918, 330), (930, 345), (935, 360), (945, 375),
                              (955, 390), (965, 405), (965, 422), (826, 422)]),
    ("main_D", "dark", 1.0, [(826, 252), (862, 262), (884, 282), (892, 312), (908, 332), (932, 350), (952, 385), (967, 410),
                              (967, 422), (826, 422)]),
    ("main_D", "peel", 1.0, [(1282, 422), (1300, 398), (1318, 380), (1332, 356), (1352, 338), (1372, 326), (1385, 335), (1395, 360),
                              (1412, 395), (1420, 422)]),
    ("main_D", "dark", 0.8, [(1300, 422), (1318, 392), (1350, 365), (1385, 350), (1405, 395), (1415, 422)]),
    ("main_D", "peel", 1.0, [(1436, -10), (1500, -10), (1500, 215), (1475, 205), (1455, 170), (1445, 130), (1437, 75), (1432, 20)]),
    ("main_D", "peel", 1.0, [(588, 50), (612, 48), (628, 70), (630, 405), (596, 412), (590, 330), (594, 262), (588, 200), (592, 130)]),
    ("main_D", "dark", 1.0, [(595, 330), (630, 325), (630, 410), (596, 412)]),
    ("main_D", "peel", 0.8, [(572, 72), (606, 72), (606, 112), (572, 112)]),
    ("main_D", "peel", 1.0, [(765, -5), (830, -5), (830, 100), (770, 98), (758, 60)]),
    # ---------------------------------------------------------------- D wall, fromwindow photo
    ("fw_D", "peel", 1.0, [(325, 5), (372, 10), (368, 60), (330, 62)]),
    ("fw_D", "dark", 0.8, [(325, 5), (350, 8), (346, 40), (326, 44)]),
    ("fw_D", "peel", 0.9, [(395, 78), (445, 75), (448, 138), (412, 140), (396, 115)]),
    ("fw_D", "peel", 1.0, [(602, 58), (660, 60), (660, 150), (652, 330), (655, 420), (598, 420), (600, 370), (608, 330), (612, 250),
                            (606, 150), (602, 100)]),
    ("fw_D", "dark", 0.8, [(598, 365), (655, 360), (655, 420), (598, 420)]),
    ("fw_D", "dark", 0.6, [(455, 335), (485, 340), (480, 378), (455, 372)]),
    ("fw_D", "peel", 0.5, [(325, 100), (345, 100), (348, 380), (325, 385)]),
    ("fw_D", "peel", 0.8, [(1215, 185), (1250, 165), (1255, 340), (1235, 335), (1212, 300)]),
    ("fw_D", "peel", 0.55, [(1160, 200), (1195, 200), (1210, 330), (1172, 320)]),
    ("fw_D", "peel", 0.7, [(1048, 360), (1130, 345), (1135, 402), (1052, 402)]),
    # ---------------------------------------------------------------- R wall
    ("fw_R", "peel", 1.0, [(1275, 170), (1295, 165), (1320, 200), (1325, 260), (1305, 300), (1300, 335), (1285, 330), (1272, 290), (1280, 230)]),
    ("fw_R", "dark", 0.8, [(1280, 330), (1312, 325), (1318, 390), (1282, 392)]),
    ("fw_R", "peel", 0.9, [(1258, 340), (1340, 350), (1345, 400), (1258, 400)]),
    ("fw_R", "peel", 1.0, [(1465, 62), (1500, 60), (1510, 130), (1490, 150), (1470, 110)]),
    ("fw_R", "peel", 1.0, [(1500, 170), (1540, 150), (1575, 200), (1585, 260), (1555, 285), (1520, 250), (1500, 210)]),
    ("fw_R", "peel", 1.0, [(1590, 150), (1640, 140), (1672, 170), (1672, 330), (1640, 350), (1610, 300), (1590, 230)]),
    ("fw_R", "dark", 0.8, [(1620, 300), (1672, 300), (1672, 410), (1600, 410), (1596, 350)]),
    ("fw_R", "peel", 0.9, [(1600, 330), (1672, 330), (1672, 410), (1590, 410), (1585, 360)]),
    ("fw_R", "peel", 0.8, [(1440, 360), (1560, 370), (1560, 402), (1440, 402)]),
    ("fp_R", "peel", 1.0, [(0, 0), (30, 0), (40, 60), (28, 150), (35, 230), (15, 300), (0, 300)]),
    ("fp_R", "peel", 1.0, [(25, 5), (78, 0), (90, 70), (75, 130), (60, 200), (40, 200), (30, 100)]),
    ("fp_R", "dark", 0.8, [(40, 10), (72, 8), (76, 60), (50, 90)]),
    ("fp_R", "peel", 1.0, [(10, 330), (45, 300), (80, 360), (60, 420), (20, 440)]),
    ("fp_R", "peel", 0.9, [(0, 420), (105, 400), (110, 470), (0, 489)]),
    ("fp_R", "dark", 0.7, [(60, 420), (105, 405), (108, 465), (60, 470)]),
    # ---------------------------------------------------------------- F wall
    ("fp_F", "peel", 0.45, [(165, 20), (520, 20), (520, 105), (165, 105)]),
    ("fp_F", "peel", 0.7, [(300, 25), (340, 22), (345, 60), (310, 62)]),
    ("fp_F", "peel", 1.0, [(385, 28), (450, 35), (455, 85), (415, 90), (385, 60)]),
    ("fp_F", "peel", 0.7, [(528, 40), (560, 38), (566, 66), (535, 66)]),
    ("fp_F", "peel", 1.0, [(758, 22), (808, 20), (812, 70), (765, 72)]),
    ("fp_F", "peel", 0.8, [(785, 95), (810, 95), (812, 150), (788, 150)]),
    ("fp_F", "peel", 0.8, [(430, 125), (455, 125), (452, 178), (432, 178)]),
    ("fp_F", "peel", 0.8, [(425, 315), (462, 318), (460, 385), (430, 385)]),
    ("fp_F", "peel", 0.6, [(1010, 20), (1050, 20), (1048, 52), (1012, 52)]),
    ("fp_F", "peel", 0.6, [(1130, 20), (1182, 20), (1182, 70), (1135, 66)]),
    # ---------------------------------------------------------------- W wall (fromdoor)
    ("fd_W", "peel", 1.0, [(425, -30), (500, -30), (495, 60), (470, 105), (440, 90), (430, 40)]),
    ("fd_W", "peel", 0.8, [(440, 110), (485, 110), (480, 330), (455, 335), (440, 230)]),
    ("fd_W", "peel", 0.9, [(330, 100), (352, 100), (355, 420), (330, 420)]),
    ("fd_W", "peel", 0.9, [(690, 60), (760, 60), (775, 150), (742, 160), (700, 120)]),
    ("fd_W", "peel", 0.8, [(740, 160), (790, 170), (800, 300), (760, 310)]),
    ("fd_W", "peel", 0.8, [(640, 340), (675, 340), (678, 420), (640, 420)]),
    ("fd_W", "peel", 0.7, [(880, 100), (935, 95), (945, 330), (895, 335)]),
    ("fd_W", "peel", 0.7, [(330, 360), (460, 350), (470, 420), (330, 420)]),
    ("fd_W", "dark", 0.6, [(335, 380), (420, 372), (428, 420), (335, 420)]),
]

# recessed brick patches (photo px, wall = D unless stated) - exact polygons are chipped/jittered by the generator
BRICKS = [
    ("main_D", [(828, 262), (868, 262), (886, 282), (890, 316), (870, 328), (836, 328), (828, 300)]),
    ("main_D", [(836, 338), (880, 336), (910, 348), (932, 372), (940, 398), (918, 408), (870, 404), (842, 392)]),
    ("main_D", [(596, 332), (628, 328), (630, 372), (600, 378)]),
]


# --------------------------------------------------------------------------------------------- helpers
def zones(wall):
    """-> (peel_list, brick_list)   peel_list = [(kind, strength, [(u,z),...])], brick_list = [[(u,z),...]]"""
    peel = [(k, s, _convert(en, poly)) for en, k, s, poly in POLYS if ENTRIES[en]["wall"] == wall]
    bricks = [_convert(en, poly) for en, poly in BRICKS if ENTRIES[en]["wall"] == wall]
    return peel, bricks


if __name__ == "__main__":
    for w in "DFWR":
        p, b = zones(w)
        print(w, len(p), "zones", len(b), "bricks")
        for k, s, poly in p[:3]:
            print("  ", k, s, [(round(a, 2), round(c, 2)) for a, c in poly[:4]])
        for poly in b:
            xs = [a for a, _ in poly]; zs = [c for _, c in poly]
            print("   brick", round(min(xs), 2), round(max(xs), 2), round(min(zs), 2), round(max(zs), 2))
