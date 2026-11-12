"""mod_doorwall_clock.py - narrow long-case Vienna-regulator style wall clock (carved crest + finials, hood cornice, pilasters,
round enamel dial with Roman numerals + hands, glazed pendulum door with brass bob, base shelf, carved drop)."""
import os, math
from mathutils import Vector as V, Matrix
import rb_spec as S
import rb_common as rb
import rb_materials as RM
import mod_doorwall_geo as G
from mod_doorwall_geo import GB, bbox_vf, loft_vf, rect_path, lathe_vf, prism_vf, tube_vf, catmull, TAU, PI

HERE = os.path.dirname(os.path.abspath(__file__))
DIAL_PNG = os.path.join(HERE, "assets", "doorwall", "dial.png")

HW = 0.165            # case half width (body)
D = 0.115             # body depth (front face)
Y_BODY0, Y_BODY1 = 0.200, 1.095
Y_DIAL = 0.905        # dial centre height above the clock bottom
R_DIAL = 0.1095


def swapyz(y0=0.0):
    """local (a, b, h) -> wall space (x = a, y = h + y0, z = b): a horizontal path (x, z) with height along y."""
    return Matrix(((1, 0, 0, 0), (0, 0, 1, y0), (0, 1, 0, 0), (0, 0, 0, 1)))


def cw(a, b):
    """clock-wise (as seen by the viewer) rotation of a 2D point about the origin"""
    return a


def hand_poly(pts, theta_deg):
    th = math.radians(theta_deg)
    s, c = math.sin(th), math.cos(th)
    return [(x * c + y * s, -x * s + y * c) for x, y in pts]


def build_clock(col, rng):
    c = S.CLOCK
    MW = G.wall_matrix(c["cx"], c["bottom"])
    wood = RM.get("wood_walnut_varnished")
    wood_h = RM.get("wood_walnut_varnished_h")
    brass = RM.get("brass_aged")
    brass_p = RM.get("brass_polished")
    gilt = RM.get("gilt_trim")
    glass = RM.get("glass_clear")
    steel = RM.get("steel_dark_blued")
    ebony = RM.get("wood_ebony_black")
    objs = []

    case = GB("doorwall/clock_case")
    caseh = GB("doorwall/clock_case_h")

    def bx(gb, x0, y0, z0, x1, y1, z1, mat, bevel=(0.0015, 1)):
        gb.add(bbox_vf(x0, y0, z0, x1, y1, z1), mat, bevel=bevel, M=MW)

    t = 0.014
    # ---- carcass: back, sides, front boards around the glazed pendulum opening
    bx(case, -HW + t, Y_BODY0, 0.0, HW - t, Y_BODY1, 0.012, wood)
    for sgn in (-1, 1):
        x0, x1 = (-HW, -HW + t) if sgn < 0 else (HW - t, HW)
        bx(case, x0, Y_BODY0, 0.0, x1, Y_BODY1, D, wood)
    bx(case, -HW + t, 0.735, 0.095, HW - t, Y_BODY1, D, wood)                    # dial board
    bx(case, -HW + t, Y_BODY0, 0.095, HW - t, 0.260, D, wood_h)                  # bottom rail
    for sgn in (-1, 1):
        x0, x1 = (-(HW - t), -0.105) if sgn < 0 else (0.105, HW - t)
        bx(case, x0, 0.260, 0.095, x1, 0.735, D, wood)
    # dark interior shelf/floor seen through the glass
    bx(case, -0.105, 0.255, 0.012, 0.105, 0.262, 0.100, wood_h)

    # ---- pilasters with brass capitals/bases and worn gilt fillets
    gl = GB("doorwall/clock_gilt")
    br = GB("doorwall/clock_brass")
    for sgn in (-1, 1):
        x0, x1 = (-HW, -HW + 0.040) if sgn < 0 else (HW - 0.040, HW)
        bx(case, x0, Y_BODY0, 0.100, x1, Y_BODY1, D + 0.010, wood, bevel=(0.0018, 2))
        for (yc, hh) in ((1.060, 0.032), (0.230, 0.032)):
            br.add(bbox_vf(x0 - 0.002, yc - hh / 2, D + 0.0095, x1 + 0.002, yc + hh / 2, D + 0.0135), brass, bevel=(0.0008, 1), M=MW)
        for off in (0.006, 0.0335):
            xx = x0 + off
            y = Y_BODY0 + 0.05
            while y < Y_BODY1 - 0.06:
                L = rng.uniform(0.05, 0.22)
                if rng.random() < 0.62:
                    gl.add(bbox_vf(xx, y, D + 0.0098, xx + 0.0025, min(y + L, Y_BODY1 - 0.06), D + 0.0112), gilt, M=MW)
                y += L + rng.uniform(0.01, 0.07)

    # ---- glazed pendulum door
    prof = [(0.0, 0.0), (0.0, 0.0200), (0.0030, 0.0215), (0.0080, 0.0215), (0.0120, 0.0180), (0.0160, 0.0125), (0.0180, 0.0100), (0.0180, 0.0)]
    prof = [(o, h + 0.095) for (o, h) in prof]
    vf = loft_vf(rect_path(-0.105, 0.260, 0.105, 0.735), prof, closed=True)
    case.add(G.jitter_vf(vf, rng, 0.0002), wood, smooth=True, M=MW)
    gb_glass = GB("doorwall/clock_glass")
    gb_glass.add(bbox_vf(-0.087, 0.278, 0.1030, 0.087, 0.717, 0.1058), glass, M=MW)
    # scalloped brass-gilt fret under the top rail
    top, mid = 0.717, 0.699
    poly = [(-0.087, top), (-0.087, mid)]
    for xc in (-0.058, 0.0, 0.058):
        for i in range(0, 13):
            tt = PI * i / 12
            poly.append((xc - 0.029 * math.cos(tt), mid - 0.0285 * math.sin(tt)))
    poly += [(0.087, mid), (0.087, top)]
    gl.add(prism_vf(poly, 0.0985, 0.1015, M=MW), gilt, bevel=(0.0006, 1))
    for xc in (-0.029, 0.029):
        br.add(G.sphere_vf(0.0034, 10, 6, M=MW @ Matrix.Translation((xc, mid, 0.1000))), brass, smooth=True)
    # inner regulation rods
    for xr in (-0.074, 0.074):
        br.add(lathe_vf([(0.0, 0.0), (0.0026, 0.0), (0.0026, 0.40), (0.0, 0.40)], 8, M=MW @ Matrix.Translation((xr, 0.285, 0.075)) @ G.AX_Y),
               brass, smooth=True)
    # pendulum: rod, collar, lens bob, rating nut
    br.add(lathe_vf([(0.0, 0.0), (0.0021, 0.0), (0.0021, 0.490), (0.0, 0.490)], 8, M=MW @ Matrix.Translation((0.0, 0.272, 0.062)) @ G.AX_Y), brass_p, smooth=True)
    bob = [(0.0, -0.0075), (0.016, -0.0070), (0.030, -0.0052), (0.0400, -0.0024), (0.0445, 0.0), (0.0400, 0.0024), (0.030, 0.0052), (0.016, 0.0070), (0.0, 0.0075)]
    br.add(lathe_vf(bob, 48, M=MW @ Matrix.Translation((0.0, 0.352, 0.062))), brass_p, smooth=True)
    br.add(lathe_vf([(0.0, 0.0), (0.0075, 0.0), (0.0075, 0.012), (0.0050, 0.014), (0.0, 0.014)], 14, M=MW @ Matrix.Translation((0.0, 0.292, 0.062)) @ G.AX_Y), brass_p, smooth=True)
    br.add(lathe_vf([(0.0, 0.0), (0.0042, 0.0), (0.0042, 0.016), (0.0, 0.016)], 10, M=MW @ Matrix.Translation((0.0, 0.392, 0.062)) @ G.AX_Y), brass_p, smooth=True)

    # ---- cornice (hood), base shelf: mitred mouldings with solid cores
    outline = [(-HW, 0.0), (-HW, D), (HW, D), (HW, 0.0)]
    corn = [(0.0, 0.0), (0.006, 0.0), (0.012, 0.006), (0.020, 0.012), (0.026, 0.014), (0.026, 0.019), (0.035, 0.021), (0.035, 0.036),
            (0.029, 0.042), (0.020, 0.044), (0.0, 0.044)]
    caseh.add(G.jitter_vf(loft_vf(outline, corn, closed=False), rng, 0.0003), wood_h, smooth=True, M=MW @ swapyz(Y_BODY1))
    bx(caseh, -HW, Y_BODY1, 0.0, HW, Y_BODY1 + 0.044, D, wood_h)
    shelf = [(0.0, 0.0), (0.012, 0.0), (0.016, 0.004), (0.016, 0.012), (0.012, 0.016), (0.020, 0.019), (0.020, 0.034), (0.0, 0.034)]
    caseh.add(G.jitter_vf(loft_vf(outline, shelf, closed=False), rng, 0.0003), wood_h, smooth=True, M=MW @ swapyz(0.166))
    bx(caseh, -HW, 0.166, 0.0, HW, 0.200, D, wood_h)

    # ---- carved drop (bracket) with rosette and pendant
    half = [(0.118, 0.166), (0.118, 0.150), (0.108, 0.132), (0.092, 0.116), (0.086, 0.102), (0.090, 0.090), (0.080, 0.076),
            (0.062, 0.062), (0.044, 0.046), (0.030, 0.030), (0.014, 0.016), (0.0, 0.016)]
    sm = catmull(half, 4)
    right = sm[:-1]
    outline_drop = right + [(-x, y) for (x, y) in reversed(right[1:])]
    case.add(prism_vf(outline_drop, 0.0, 0.040, M=MW), wood, bevel=(0.0042, 2), bevel_angle=40)
    # carved face: a raised inner panel and rosette
    inner = [(x * 0.74, 0.016 + (y - 0.016) * 0.74 + 0.034) for (x, y) in outline_drop]
    case.add(prism_vf(inner, 0.040, 0.046, M=MW), wood, bevel=(0.0022, 2), bevel_angle=40)
    ros = [(0.0, 0.0), (0.020, 0.0), (0.020, 0.002), (0.016, 0.004), (0.017, 0.007), (0.012, 0.010), (0.013, 0.012), (0.008, 0.014), (0.004, 0.017), (0.0, 0.018)]
    case.add(lathe_vf(ros, 24, M=MW @ Matrix.Translation((0.0, 0.098, 0.046))), wood, smooth=True)
    pend = [(0.0, 0.0), (0.007, 0.0), (0.010, -0.004), (0.011, -0.010), (0.008, -0.016), (0.004, -0.0195), (0.0, -0.021)]
    case.add(lathe_vf(pend, 14, M=MW @ Matrix.Translation((0.0, 0.021, 0.020)) @ G.AX_Y), wood, smooth=True)

    # ---- crest: plinth, urn finial, swan-neck horns with volutes, carved splat, side finials
    bx(case, -0.026, Y_BODY1 + 0.044, 0.016, 0.026, 1.205, 0.064, wood)
    bx(caseh, -0.033, 1.205, 0.010, 0.033, 1.217, 0.070, wood_h, bevel=(0.0018, 2))
    fin = [(0.0, 0.0), (0.022, 0.0), (0.022, 0.005), (0.016, 0.012), (0.010, 0.022), (0.008, 0.040), (0.013, 0.054), (0.020, 0.070),
           (0.023, 0.086), (0.021, 0.104), (0.015, 0.122), (0.009, 0.140), (0.005, 0.158), (0.003, 0.170), (0.0, 0.183)]
    case.add(lathe_vf(fin, 28, M=MW @ Matrix.Translation((0.0, 1.217, 0.040)) @ G.AX_Y), wood, smooth=True)
    br.add(lathe_vf([(0.0, 0.0), (0.0034, 0.0), (0.0034, 0.006), (0.0, 0.006)], 8, M=MW @ Matrix.Translation((0.0, 1.400, 0.040)) @ G.AX_Y), brass, smooth=True)
    horn = [(-0.176, 1.139), (-0.190, 1.168), (-0.184, 1.200), (-0.155, 1.226), (-0.112, 1.238), (-0.074, 1.232), (-0.050, 1.215),
            (-0.050, 1.196), (-0.066, 1.186), (-0.080, 1.196), (-0.074, 1.208)]
    path = catmull(horn, 6)
    n = len(path)
    for sgn in (-1, 1):
        pts = [(sgn * x, y, 0.040) for (x, y) in path]
        rad = [0.0175 - 0.0115 * (i / (n - 1)) ** 0.7 for i in range(n)]
        case.add(tube_vf(pts, rad, 10, aspect=1.15, cap=(True, True), up=(0, 0, 1), M=MW), wood, smooth=True)
    # carved fan / splat between the horns (openwork look: a shell outline)
    splat = []
    for i in range(0, 25):
        a = PI * i / 24
        splat.append((0.118 * math.cos(a), 1.142 + 0.082 * math.sin(a) * (1 + 0.10 * math.cos(6 * a))))
    case.add(prism_vf(splat, 0.026, 0.040, M=MW), wood, bevel=(0.0030, 2), bevel_angle=35)
    # shell ribs
    for k in range(-5, 6):
        a = PI / 2 + k * 0.23
        x1, y1 = 0.108 * math.cos(a), 1.145 + 0.074 * math.sin(a)
        p0 = (0.012 * math.cos(a), 1.145 + 0.010 * math.sin(a), 0.043)
        p1 = (x1, y1, 0.043)
        case.add(tube_vf([p0, p1], [0.0030, 0.0036], 6, up=(0, 0, 1), M=MW), wood, smooth=True)
    for sgn in (-1, 1):
        sf = [(0.0, 0.0), (0.012, 0.0), (0.012, 0.006), (0.007, 0.011), (0.006, 0.018), (0.011, 0.026), (0.0135, 0.034), (0.011, 0.044),
              (0.006, 0.054), (0.003, 0.062), (0.0, 0.070)]
        case.add(lathe_vf(sf, 16, M=MW @ Matrix.Translation((sgn * 0.186, 1.139, 0.050)) @ G.AX_Y), wood, smooth=True)
        bx(case, sgn * 0.186 - 0.016, 1.136, 0.032, sgn * 0.186 + 0.016, 1.146, 0.068, wood)

    # ---- dial assembly: enamel disc (UV), brass bezel, glass, hands, boss, winding rings
    Md = MW @ Matrix.Translation((0.0, Y_DIAL, D))
    segs = 72
    verts = [(0.0, 0.0, 0.0015)] + [(R_DIAL * math.cos(TAU * i / segs), R_DIAL * math.sin(TAU * i / segs), 0.0015) for i in range(segs)]
    faces = [(0, 1 + i, 1 + (i + 1) % segs) for i in range(segs)]
    dial_mat = G.image_mat("dial", DIAL_PNG, rough=0.30, coat=0.35, bump=0.15)
    objs.append(G.uv_obj("doorwall/clock_dial", verts, faces, lambda co: (0.5 + co[0] / (2 * R_DIAL), 0.5 + co[1] / (2 * R_DIAL)), col,
                         dial_mat, M=Md))
    bz = [(0.1085, 0.0), (0.1265, 0.0), (0.1272, 0.006), (0.1262, 0.014), (0.1232, 0.020), (0.1188, 0.0235), (0.1150, 0.0212),
          (0.1120, 0.0178), (0.1105, 0.0122)]
    br.add(lathe_vf(bz, 72, M=Md, closed_profile=True), brass, smooth=True)
    gp = [(0.0, 0.0218), (0.035, 0.0215), (0.070, 0.0205), (0.100, 0.0190), (0.1105, 0.0180), (0.1105, 0.0160), (0.100, 0.0170),
          (0.070, 0.0185), (0.035, 0.0195), (0.0, 0.0198)]
    gb_glass.add(lathe_vf(gp, 72, M=Md), glass, smooth=True)
    # hands (10:10:00)
    hands = GB("doorwall/clock_hands")
    hour = [(0.0016, -0.020), (0.0016, 0.024), (0.0042, 0.030), (0.0078, 0.042), (0.0042, 0.054), (0.0, 0.066), (-0.0042, 0.054),
            (-0.0078, 0.042), (-0.0042, 0.030), (-0.0016, 0.024), (-0.0016, -0.020)]
    minute = [(0.0013, -0.024), (0.0013, 0.074), (0.0036, 0.078), (0.0058, 0.087), (0.0036, 0.095), (0.0, 0.101), (-0.0036, 0.095),
              (-0.0058, 0.087), (-0.0036, 0.078), (-0.0013, 0.074), (-0.0013, -0.024)]
    sec = [(0.0005, -0.030), (0.0005, 0.100), (-0.0005, 0.100), (-0.0005, -0.030)]
    hands.add(prism_vf(hand_poly(hour, 305.0), 0.0050, 0.0058, M=Md), steel, bevel=(0.0002, 1))
    hands.add(prism_vf(hand_poly(minute, 60.0), 0.0072, 0.0080, M=Md), steel, bevel=(0.0002, 1))
    hands.add(prism_vf(hand_poly(sec, 0.0), 0.0094, 0.0098, M=Md), steel)
    hands.add(lathe_vf([(0.0, 0.0), (0.0045, 0.0), (0.0045, 0.0016), (0.0, 0.0016)], 16, M=Md @ Matrix.Translation((0.0, -0.022, 0.0094))), steel)
    hands.add(lathe_vf([(0.0, 0.0050), (0.0090, 0.0050), (0.0090, 0.0080), (0.0070, 0.0110), (0.0035, 0.0125), (0.0, 0.0128)], 20, M=Md), brass_p, smooth=True)
    for sx in (-1, 1):
        br.add(lathe_vf([(0.0050, 0.0016), (0.0066, 0.0016), (0.0068, 0.0030), (0.0054, 0.0032)], 14, M=Md @ Matrix.Translation((sx * 0.38 * R_DIAL, -0.215 * R_DIAL, 0.0)), closed_profile=True), brass, smooth=True)

    for gbx, sm_all in ((case, False), (caseh, False), (br, False), (gl, False), (gb_glass, False), (hands, False)):
        objs.append(gbx.finish(col))
    return objs
