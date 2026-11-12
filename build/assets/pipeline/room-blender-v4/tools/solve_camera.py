"""solve_camera.py - fit a Blender camera (position, yaw, pitch, roll, focal length) to annotated 2D<->3D evidence.

  python -I solve_camera.py annotations.json [--view main] [--fix-lens 24] [--roll 0|free] [--start "x,y,z,yaw_deg,pitch_deg"] [--out result.json]

annotations.json = {"image": [W, H],
  "points": [["name", [X,Y,Z], [u,v], weight], ...],               # known 3D point seen at pixel (u,v)
  "vlines": [["name", [X,Y,z0], [X,Y,z1], u_observed], ...],         # vertical 3D line seen as a vertical image line at u
  "hlines": [["name", [X0,Y0,Z0], [X1,Y1,Z1], [[u,v],[u,v],...]]]    # straight 3D line; the listed pixels lie on its image
}
Camera model = Blender camera, 36 mm sensor width, principal point at the image centre (add shift later if needed).
Output: Blender location / look_at / lens, reprojection residuals per item (so wrong annotations stand out).
"""
import json, sys, math, argparse
import numpy as np
from scipy.optimize import least_squares


def cam_axes(yaw, pitch, roll):
    # Blender: rot_z=yaw turns +Y towards -X ; pitch = look-down angle
    fwd = np.array([-math.sin(yaw) * math.cos(pitch), math.cos(yaw) * math.cos(pitch), -math.sin(pitch)])
    up_w = np.array([0.0, 0.0, 1.0])
    right = np.cross(fwd, up_w)
    right /= np.linalg.norm(right)
    up = np.cross(right, fwd)
    if roll:
        c, s = math.cos(roll), math.sin(roll)
        right, up = c * right + s * up, -s * right + c * up
    return fwd, right, up


def project(P, C, axes, f, cx, cy):
    fwd, right, up = axes
    v = np.asarray(P, float) - C
    z = v @ fwd
    if z < 1e-3:
        z = 1e-3
    return np.array([cx + f * (v @ right) / z, cy - f * (v @ up) / z])


def solve(ann, fix_lens=None, free_roll=False, start=None, free_shift=False, zrange=(0.8, 2.2)):
    W, H = ann["image"]
    cx, cy = W / 2.0, H / 2.0
    P_, VL, HL = ann.get("points", []), ann.get("vlines", []), ann.get("hlines", [])

    def unpack(x):
        C = x[0:3]
        yaw, pitch = math.radians(x[3]), math.radians(x[4])
        roll = math.radians(x[5]) if free_roll else 0.0
        lens = fix_lens if fix_lens else x[6]
        f = lens / 36.0 * W
        return C, cam_axes(yaw, pitch, roll), f, lens, (cx + (x[7] if free_shift else 0.0), cy + (x[8] if free_shift else 0.0))

    def resid(x):
        C, ax, f, _, (pcx, pcy) = unpack(x)
        r = []
        for nm, X, uv, *w in P_:
            wt = w[0] if w else 1.0
            p = project(X, C, ax, f, pcx, pcy)
            r += [(p[0] - uv[0]) * wt, (p[1] - uv[1]) * wt]
        for nm, A, B, u in VL:
            for t in np.linspace(0.1, 0.9, 5):
                X = np.array(A) * (1 - t) + np.array(B) * t
                r.append(project(X, C, ax, f, pcx, pcy)[0] - u)
        for nm, A, B, pix in HL:
            A, B = np.array(A, float), np.array(B, float)
            pa, pb = project(A, C, ax, f, pcx, pcy), project(B, C, ax, f, pcx, pcy)
            d = pb - pa
            n = np.linalg.norm(d)
            if n < 1e-6:
                continue
            d /= n
            nrm = np.array([-d[1], d[0]])
            for q in pix:
                r.append(float((np.array(q) - pa) @ nrm))
        return np.array(r)

    best = None
    starts = []
    if start:
        starts.append(start)
    else:
        for x0 in (0.5, 1.5, -0.5):
            for y0 in (-2.0, -2.8):
                for yaw0 in (0, -10, 10):
                    starts.append([x0, y0, 1.5, yaw0, 3, 0, 24, 0, 0])
    for s0 in starts:
        x0 = np.array(list(s0) + [0.0] * (9 - len(s0)), float)[:9]
        lo = [-3.0, -3.0, zrange[0], -60, -8, -10, 12, -0.2 * W, -0.45 * H]
        hi = [3.0, 3.0, zrange[1], 60, 35, 10, 45, 0.2 * W, 0.45 * H]
        try:
            res = least_squares(resid, x0, bounds=(lo, hi), loss="soft_l1", f_scale=6.0)
        except Exception as e:
            continue
        if best is None or res.cost < best.cost:
            best = res
    C, ax, f, lens, (pcx, pcy) = unpack(best.x)
    fwd = ax[0]
    out = {"loc": [round(float(v), 3) for v in C], "look_at": [round(float(v), 3) for v in (C + fwd * 6.0)], "lens": round(float(lens), 2),
           "yaw_deg": round(float(best.x[3]), 2), "pitch_down_deg": round(float(best.x[4]), 2), "roll_deg": round(float(best.x[5]) if free_roll else 0.0, 2),
           "shift_x": round(float(-(pcx - cx) / W), 4), "shift_y": round(float((pcy - cy) / W), 4),   # Blender convention (verified: +shift_y moves content DOWN)
          
           "cost": round(float(best.cost), 1), "rms_px": round(float(np.sqrt(np.mean(best.fun ** 2))), 2)}
    # per-item residual report
    rep = []
    for nm, X, uv, *w in P_:
        p = project(X, C, ax, f, pcx, pcy)
        rep.append((nm, round(float(p[0] - uv[0]), 1), round(float(p[1] - uv[1]), 1)))
    for nm, A, B, u in VL:
        e = [project(np.array(A) * (1 - t) + np.array(B) * t, C, ax, f, pcx, pcy)[0] - u for t in np.linspace(0.1, 0.9, 5)]
        rep.append((nm + " (vline du)", round(float(np.mean(e)), 1), 0))
    out["residuals_px"] = rep
    return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("ann")
    ap.add_argument("--fix-lens", type=float, default=0)
    ap.add_argument("--roll", default="0")
    ap.add_argument("--shift", action="store_true")
    ap.add_argument("--zmin", type=float, default=0.8)
    ap.add_argument("--zmax", type=float, default=2.2)
    ap.add_argument("--start", default="")
    ap.add_argument("--out", default="")
    a = ap.parse_args()
    ann = json.load(open(a.ann))
    st = [float(v) for v in a.start.split(",")] if a.start else None
    res = solve(ann, a.fix_lens or None, a.roll == "free", st, a.shift, (a.zmin, a.zmax))
    print(json.dumps(res, indent=1))
    if a.out:
        json.dump(res, open(a.out, "w"), indent=1)
