"""mod_doorwall_sideboard.py - dark painted Victorian sideboard: 3 drawers over 3 panelled doors, moulded top, bracket feet,
framed side panels, brass knobs and keyhole plates, worn gilt fillets."""
import math
from mathutils import Vector as V, Matrix
import rb_spec as S
import rb_common as rb
import rb_materials as RM
import mod_doorwall_geo as G
from mod_doorwall_geo import GB, bbox_vf, loft_vf, rect_path, lathe_vf, prism_vf, tube_vf, TAU, PI

# plan: wall space (x right, y up, z out of the wall); the cabinet back is on the wall plane
CW = 0.6425                  # carcass half width
CD = 0.450                   # carcass front plane (z)
BAYS = [(-0.5875, -0.1725), (-0.1225, 0.1525), (0.2025, 0.5875)]      # bay x ranges (stiles in between)
Y_DOOR = (0.205, 0.690)
Y_DRAW = (0.722, 0.800)
Y_TOP0, Y_TOP1 = 0.834, 0.900


def ovolo(a=0.013, b=0.009, depth=0.020, n=5):
    pts = [(a * math.sin(0.5 * PI * i / n), -b * (1 - math.cos(0.5 * PI * i / n))) for i in range(n + 1)]
    pts += [(a, -depth), (0.0, -depth)]
    return pts


def framed_panel(gb, gf, mat, gmat, M, w, h, rng, stile=0.050, rt=0.055, rb_=0.072, t=0.026, gap_rng=None):
    """door/side panel built in local (x right, y up, z out; front face at z=0)."""
    x0, x1, y0, y1 = -w / 2, w / 2, -h / 2, h / 2
    be = (0.0012, 1)
    gb.add(bbox_vf(x0, y0, -t, x0 + stile, y1, 0), mat, bevel=be, M=M)
    gb.add(bbox_vf(x1 - stile, y0, -t, x1, y1, 0), mat, bevel=be, M=M)
    gb.add(bbox_vf(x0 + stile, y1 - rt, -t, x1 - stile, y1, 0), mat, bevel=be, M=M)
    gb.add(bbox_vf(x0 + stile, y0, -t, x1 - stile, y0 + rb_, 0), mat, bevel=be, M=M)
    px0, px1, py0, py1 = x0 + stile, x1 - stile, y0 + rb_, y1 - rt
    gb.add(bbox_vf(px0 - 0.006, py0 - 0.006, -t + 0.003, px1 + 0.006, py1 + 0.006, -0.0105), mat, M=M)
    ins = 0.030
    gb.add(bbox_vf(px0 + ins, py0 + ins, -0.0105, px1 - ins, py1 - ins, -0.0045), mat, bevel=(0.0050, 1), bevel_angle=40, M=M)
    vf = loft_vf(rect_path(px0, py0, px1, py1), ovolo(), closed=True)
    gb.add(G.jitter_vf(vf, rng, 0.0002), mat, smooth=True, M=M)
    # gilt fillet: one thin line inside the moulding, broken up by wear
    fp = [(0.0135, -0.0100), (0.0152, -0.0100), (0.0152, -0.0086), (0.0135, -0.0086)]
    G.broken_ring(gf, (px0, py0, px1, py1), fp, gmat, M, rng, keep=0.6, seg=(0.04, 0.20), gap=(0.01, 0.06))


def brass_knob(gb, mat, M, r=0.0145, plate=0.0225):
    prof = [(0.0, 0.0), (plate, 0.0), (plate, 0.0016), (plate - 0.003, 0.0026), (0.0075, 0.0034), (0.0062, 0.0075), (0.0075, 0.0105)]
    for i in range(0, 11):
        a = -0.45 * PI + (0.5 * PI + 0.45 * PI) * i / 10.0
        prof.append((r * math.cos(a), 0.0105 + r * 0.9 + r * 0.9 * math.sin(a)))
    prof[-1] = (0.0, prof[-1][1])
    gb.add(lathe_vf(prof, 24, M=M), mat, smooth=True)


def build_sideboard(col, rng):
    sb = S.SIDEBOARD
    MW = G.wall_matrix(sb["cx"], 0.0, y_wall=S.Y_D)
    wood = RM.get("wood_dark_painted")
    wood_h = RM.get("wood_dark_painted_h")
    brass = RM.get("brass_polished")
    brass_a = RM.get("brass_aged")
    gilt = RM.get("gilt_trim")
    black = RM.get("ink_black")
    objs = []
    body = GB("doorwall/sideboard_body")
    bodyh = GB("doorwall/sideboard_body_h")
    fil = GB("doorwall/sideboard_gilt")
    hw = GB("doorwall/sideboard_hardware")
    be = (0.0012, 1)

    def bx(gb, x0, y0, z0, x1, y1, z1, mat=wood, bevel=be):
        gb.add(bbox_vf(x0, y0, z0, x1, y1, z1), mat, bevel=bevel, M=MW)

    # ---- carcass skeleton
    bx(body, -CW, 0.19, 0.0, CW, Y_TOP1, 0.012)                                # back
    bx(bodyh, -CW, 0.19, 0.0, CW, 0.205, CD, wood_h)                           # bottom
    for sgn in (-1, 1):
        x0, x1 = (-CW, -CW + 0.024) if sgn < 0 else (CW - 0.024, CW)
        bx(body, x0, 0.19, 0.0, x1, Y_TOP1, CD)                                # end panels (frames added below)
    for (xa, xb) in ((-0.1725, -0.1225), (0.1525, 0.2025)):                    # inner stiles, full depth
        bx(body, xa, 0.205, 0.0, xb, Y_TOP0, CD + 0.012)
    for sgn in (-1, 1):
        x0, x1 = (-CW, -0.5875) if sgn < 0 else (0.5875, CW)
        bx(body, x0, 0.205, 0.0, x1, Y_TOP0, CD + 0.012)                       # end stiles
    bx(bodyh, -CW, 0.690, 0.0, CW, 0.722, CD + 0.012, wood_h)                  # rail between doors and drawers
    bx(bodyh, -CW, 0.800, 0.0, CW, Y_TOP0, CD + 0.012, wood_h)                 # top rail
    bx(bodyh, -CW, 0.190, 0.0, CW, 0.205, CD + 0.012, wood_h)                  # bottom rail
    # dark cavity behind drawers/doors (interior)
    # ---- doors and drawers
    for i, (xa, xb) in enumerate(BAYS):
        xm = 0.5 * (xa + xb)
        wd = xb - xa
        dh = Y_DOOR[1] - Y_DOOR[0]
        M = MW @ Matrix.Translation((xm, 0.5 * (Y_DOOR[0] + Y_DOOR[1]), CD + 0.0125))
        framed_panel(body, fil, wood, gilt, M, wd - 0.004, dh - 0.004, rng, t=0.024)
        # drawer front with a thumb-moulded edge
        yd0, yd1 = Y_DRAW
        Md = MW @ Matrix.Translation((xm, 0.5 * (yd0 + yd1), CD + 0.0125))
        body.add(bbox_vf(-(wd - 0.004) / 2, -(yd1 - yd0) / 2, -0.022, (wd - 0.004) / 2, (yd1 - yd0) / 2, 0), wood, bevel=(0.0014, 1), M=Md)
        bead = [(0.0, 0.0), (0.0, 0.0045), (0.0035, 0.0070), (0.0075, 0.0070), (0.011, 0.0045), (0.011, 0.0)]
        vf = loft_vf(rect_path(-(wd - 0.004) / 2 + 0.014, -(yd1 - yd0) / 2 + 0.012, (wd - 0.004) / 2 - 0.014, (yd1 - yd0) / 2 - 0.012), bead, closed=True)
        body.add(vf, wood, smooth=True, M=Md)
        brass_knob(hw, brass, Md @ Matrix.Translation((0, 0, 0.0070)) @ Matrix.Rotation(0.0, 4, "Z"))
        # door knob on the lock stile (bay0: right edge, bay1: right edge, bay2: left edge), keyhole escutcheon next to it
        kx = (xb - 0.036) if i < 2 else (xa + 0.036)
        ky = 0.5 * (Y_DOOR[0] + Y_DOOR[1]) + 0.025
        brass_knob(hw, brass, M @ Matrix.Translation((kx - xm, ky - 0.5 * (Y_DOOR[0] + Y_DOOR[1]), 0.0)), r=0.0125, plate=0.0185)
        hw.add(prism_vf(G.rrect_path(-0.0075, -0.0160, 0.0075, 0.0160, 0.0070, 4), 0.0, 0.0016,
                        M=M @ Matrix.Translation((kx - xm, ky - 0.5 * (Y_DOOR[0] + Y_DOOR[1]) - 0.052, 0.0))), brass_a, bevel=(0.0004, 1))

    # ---- end panels: framed panels on the two visible ends
    R_R = Matrix(((0, 0, 1, 0), (0, 1, 0, 0), (-1, 0, 0, 0), (0, 0, 0, 1)))
    R_L = Matrix(((0, 0, -1, 0), (0, 1, 0, 0), (1, 0, 0, 0), (0, 0, 0, 1)))
    ph = Y_TOP0 - 0.205
    pw = CD - 0.06
    for sgn, RR in ((1, R_R), (-1, R_L)):
        M = MW @ Matrix.Translation((sgn * (CW + 0.0), 0.5 * (0.205 + Y_TOP0), 0.5 * CD)) @ RR
        framed_panel(body, fil, wood, gilt, M, pw, ph - 0.01, rng, stile=0.060, rt=0.062, rb_=0.085, t=0.026)

    # ---- base: moulded plinth, bracket feet, apron
    base = [(0.0, 0.0), (0.020, 0.0), (0.020, 0.010), (0.014, 0.016), (0.014, 0.060), (0.022, 0.066), (0.022, 0.082), (0.012, 0.092), (0.0, 0.095)]
    outline = [(-CW - 0.0, 0.0), (-CW, CD + 0.012), (CW, CD + 0.012), (CW, 0.0)]
    bodyh.add(G.jitter_vf(loft_vf(outline, base, closed=False), rng, 0.0003), wood_h, smooth=True, M=MW @ Matrix(((1, 0, 0, 0), (0, 0, 1, 0.095), (0, 1, 0, 0), (0, 0, 0, 1))))
    bx(bodyh, -CW, 0.095, 0.0, CW, 0.190, CD + 0.012, wood_h)
    for sx in (-1, 1):
        for zc, dz in ((CD + 0.012 - 0.040, 0.040), (0.040, 0.040)):
            xa, xb = (CW - 0.075, CW + 0.018) if sx > 0 else (-CW - 0.018, -CW + 0.075)
            bx(body, xa, 0.0, zc - dz, xb, 0.100, zc + dz, bevel=(0.0030, 2))
    bx(bodyh, -CW + 0.08, 0.020, CD - 0.010, CW - 0.08, 0.098, CD + 0.004, wood_h)   # front apron

    # ---- top slab with moulded edge
    top = [(0.0, 0.0), (0.010, 0.0), (0.016, 0.004), (0.016, 0.014), (0.010, 0.019), (0.015, 0.023), (0.015, 0.040), (0.008, 0.047), (0.015, 0.052), (0.015, 0.062), (0.0, 0.066)]
    tw, td = sb["w"] / 2 - 0.016, sb["d"] - 0.016
    outline_t = [(-tw, 0.0), (-tw, td), (tw, td), (tw, 0.0)]
    bodyh.add(G.jitter_vf(loft_vf(outline_t, top, closed=False), rng, 0.0003), wood_h, smooth=True,
              M=MW @ Matrix(((1, 0, 0, 0), (0, 0, 1, Y_TOP0), (0, 1, 0, 0), (0, 0, 0, 1))))
    bx(bodyh, -tw, Y_TOP0, 0.0, tw, Y_TOP1, td, wood_h, bevel=(0.0012, 1))

    for gbx in (body, bodyh, fil, hw):
        objs.append(gbx.finish(col))
    return objs
