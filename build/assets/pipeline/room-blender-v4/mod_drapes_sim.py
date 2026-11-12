"""mod_drapes_sim.py - OFFLINE cloth bake for the XIII Room drapes (helper of mod_drapes.py).

mod_drapes.build() only READS the baked files  assets/drapes/<name>.npz  (fast, deterministic).
Re-bake (minutes, needs Blender):
    blender --background --factory-startup --python mod_drapes_sim.py -- --what F,D,swag [--h 0.02] [--frames 140]

Each .npz holds the settled cloth in WORLD metres:
    P  (nj+1, ni+1, 3) float32   vertex grid, i = across the width (0 = leading / free edge side), j = down (0 = heading)
    h  grid spacing,  meta json (pins, frames, parameters)
Panels: i runs from the leading (window-side, fringed) edge to the outer edge, j from the heading to the hem.
"""
import bpy, bmesh, math, os, sys, time, json
import numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import rb_spec as S

ASSET_DIR = os.path.join(HERE, "assets", "drapes")
XW = S.X_W
Y0 = S.WINDOW["cy"]

# --------------------------------------------------------------------------- layout (single place to tweak)
Z_TOP = 2.88            # heading line of the panels (cornice underside is z = H - CORNICE_DROP = 2.96)
POLE_D = 0.25           # pole axis distance from the wall plane  (x = XW + POLE_D)
FLOOR_BREAK = 0.05      # extra fabric length that pools on the floor

PANELS = {
    "F": dict(o=-1, u_lead=0.72, U_h=0.95, W=1.95, z_tb=1.42, u_tb=1.35, U_tb=0.30, U_hem=0.80, d_tb=0.15,
              lam=0.36, t_tb=1.72, seed=11),
    "D": dict(o=+1, u_lead=0.72, U_h=0.40, W=1.00, z_tb=1.42, u_tb=0.98, U_tb=0.22, U_hem=0.44, d_tb=0.14,
              lam=0.30, t_tb=1.66, seed=23),
}


def smooth_noise(s, rng, n=4, base=0.9):
    out = np.zeros_like(s)
    for k in range(n):
        f = base * (k + 1) * rng.uniform(0.7, 1.3)
        out += rng.uniform(0.5, 1.0) / (k + 1) * np.sin(2 * math.pi * f * s + rng.uniform(0, 2 * math.pi))
    return out / (np.abs(out).max() + 1e-9)


def base_wave(ns, h, lam, seed, lam_var=0.22, amp_var=0.18):
    """Irregular, unit-amplitude wave g(s) in [-1,1] along the fabric width (arc length s)."""
    import random
    rng = random.Random(seed)
    s = np.arange(ns) * h
    lam_s = lam * (1.0 + lam_var * smooth_noise(s, rng, 3, 0.35))
    th = 2 * math.pi * np.cumsum(h / lam_s)
    amp = 1.0 + amp_var * smooth_noise(s, rng, 3, 0.5)
    g = np.sin(th) * amp
    return g / np.abs(g).max()


def extent_curve(g, h):
    a = np.linspace(0, 3.1, 311)
    e = np.array([np.sum(np.cos(ai * g)) * h for ai in a])
    return a, e


def row_profile(g, h, a_grid, e_grid, U):
    """wave of the fabric row with u-extent U -> (u, dd) arrays (arc length preserved)."""
    # e_grid is (mostly) decreasing: find the amplitude that gives extent U
    idx = np.argmin(np.abs(e_grid - U))
    a = a_grid[idx]
    u = np.concatenate([[0.0], np.cumsum(np.cos(a * g[:-1]) * h)])
    dd = np.concatenate([[0.0], np.cumsum(np.sin(a * g[:-1]) * h)])
    dd -= dd.mean()
    return u, dd


def smoothstep(x):
    x = np.clip(x, 0, 1)
    return x * x * (3 - 2 * x)


def initial_pose(name, h):
    c = PANELS[name]
    ni = int(round(c["W"] / h))
    L = c["t_tb"] + (c["z_tb"] + FLOOR_BREAK) * 1.0 + 0.0
    nj = int(round(L / h))
    g = base_wave(ni + 1, h, c["lam"], int(c["seed"]), c.get("lam_var", 0.22), c.get("amp_var", 0.18))
    a_grid, e_grid = extent_curve(g, h)
    s_axis = np.arange(ni + 1) * h
    drift = c.get("drift", 0.0)
    # the discrete extent for an index-shifted sum is slightly different; fine for a seed
    tt = np.arange(nj + 1) * h
    P = np.zeros((nj + 1, ni + 1, 3))
    z_top = Z_TOP
    jtb = int(round(c["t_tb"] / h))
    for j in range(nj + 1):
        t = tt[j]
        if t <= c["t_tb"]:
            tau = t / c["t_tb"]
            e = smoothstep(tau)
            U = c["U_h"] * (1 - e) + c["U_tb"] * e
            u_lead = c["u_lead"] * (1 - tau) + (c["u_tb"] - c["U_tb"] / 2) * tau
            dc = POLE_D * (1 - e) + c["d_tb"] * e
            z = z_top - tau * (z_top - c["z_tb"])
        else:
            tau2 = (t - c["t_tb"]) / (L - c["t_tb"])
            e = smoothstep(tau2 ** 0.8)
            U = c["U_tb"] * (1 - e) + c["U_hem"] * e
            ctr = c["u_tb"] + (0.0) * tau2
            u_lead = ctr - U / 2
            dc = c["d_tb"] * (1 - e) + (c["d_tb"] + 0.12) * e
            z = c["z_tb"] - tau2 * (c["z_tb"] - 0.025)
        g_row = g if drift == 0.0 else np.interp(s_axis + drift * (t / L), s_axis, g)
        u, dd = row_profile(g_row, h, a_grid, e_grid, U)
        # shrink the fold depth progressively below the tieback (folds relax)
        amp_d = 1.0 if t <= c["t_tb"] else (1.0 - 0.35 * smoothstep((t - c["t_tb"]) / (L - c["t_tb"])))
        P[j, :, 0] = XW + dc + dd * amp_d
        P[j, :, 1] = Y0 + c["o"] * (u_lead + u)
        P[j, :, 2] = z
    return P, ni, nj, jtb, g


# --------------------------------------------------------------------------- Blender side
def _mesh_from_grid(name, P, flip):
    nj1, ni1, _ = P.shape
    verts = P.reshape(-1, 3)
    faces = []
    for j in range(nj1 - 1):
        for i in range(ni1 - 1):
            a = j * ni1 + i
            b = a + 1
            d = (j + 1) * ni1 + i
            cc = d + 1
            faces.append((a, d, cc, b) if flip else (a, b, cc, d))
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], faces)
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def _collider(name, kind, params):
    me = bpy.data.meshes.new(name)
    if kind == "box":
        (x0, x1), (y0, y1), (z0, z1) = params
        v = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
        f = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        me.from_pydata(v, [], f)
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    ob.modifiers.new("Collision", "COLLISION")
    ob.collision.thickness_outer = 0.004
    ob.collision.cloth_friction = 6.0
    ob.collision.use_culling = False
    ob.collision.use_normal = False
    return ob


def _box_xyz(x0, x1, y0, y1, z0, z1):
    return ((x0, x1), (y0, y1), (z0, z1))


def run_panel(name, h=0.02, frames=140, seed=None, verbose=True, bend=1.0, mass=0.30, tens=40.0, quality=10, self_col=True,
              cfg=None, shear=0.6, damp=8.0, air=1.5, bmodel="LINEAR", sdist=0.008):
    if cfg:
        PANELS[name] = dict(PANELS[name], **cfg)
    c = PANELS[name]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.fps = 24
    sc.frame_start, sc.frame_end = 1, frames
    P0, ni, nj, jtb, g = initial_pose(name, h)
    flip = c["o"] > 0
    ob = _mesh_from_grid("panel_" + name, P0, flip)
    ni1 = ni + 1
    # pin groups: whole heading row + sparse columns of the tieback row
    vg = ob.vertex_groups.new(name="pin")
    top = [i for i in range(ni1)]
    pin_idx = list(top)
    step_tb = max(1, int(round(0.10 / h)))
    tb_cols = list(range(0, ni1, step_tb))
    if tb_cols[-1] != ni1 - 1:
        tb_cols.append(ni1 - 1)
    pin_idx += [jtb * ni1 + i for i in tb_cols]
    vg.add(pin_idx, 1.0, "REPLACE")
    # cloth
    cl = ob.modifiers.new("Cloth", "CLOTH")
    st = cl.settings
    st.quality = quality
    st.mass = mass * (h / 0.02) ** 2
    st.tension_stiffness = st.compression_stiffness = tens
    st.shear_stiffness = tens * shear
    st.bending_stiffness = bend
    st.bending_model = bmodel
    st.tension_damping = st.compression_damping = damp
    st.shear_damping = damp
    st.bending_damping = 1.0
    st.air_damping = air
    st.vertex_group_mass = "pin"
    st.pin_stiffness = 1.0
    co = cl.collision_settings
    co.use_collision = True
    co.distance_min = 0.006
    co.collision_quality = 3
    co.use_self_collision = self_col
    co.self_distance_min = sdist
    co.self_friction = 5.0
    cl.point_cache.frame_start, cl.point_cache.frame_end = 1, frames
    # colliders (world)
    _collider("floor", "box", _box_xyz(-4, 4, -4, 4, -0.5, 0.0))
    _collider("wall_W", "box", _box_xyz(-3.5, XW + 0.045, -4, 4, -1, 4))
    _collider("wall_D", "box", _box_xyz(-4, 4, S.Y_D - 0.03, 4, -1, 4))
    wd = S.WINDOW
    sill = _box_xyz(XW, XW + 0.26, wd["cy"] - wd["width"] / 2 - 0.08, wd["cy"] + wd["width"] / 2 + 0.08, 0, wd["z0"] + 0.03)
    _collider("sill", "box", sill)
    if name == "F":
        tc = S.TALL_CABINET_W
        _collider("cabinet", "box", _box_xyz(XW, XW + tc["d"], tc["cy"] - tc["w"] / 2, tc["cy"] + tc["w"] / 2, 0, tc["h"]))
    else:
        sb = S.SIDEBOARD
        _collider("sideboard", "box", _box_xyz(sb["cx"] - sb["w"] / 2, sb["cx"] + sb["w"] / 2, sb["cy"] - sb["d"] / 2, S.Y_D, 0, sb["h"]))
    bpy.context.view_layer.update()
    t0 = time.time()
    prev = None
    motion = 0.0
    for f in range(1, frames + 1):
        sc.frame_set(f)
        if f == frames - 5:
            ev0 = ob.evaluated_get(bpy.context.evaluated_depsgraph_get())
            m0 = ev0.to_mesh()
            prev = np.array([tuple(v.co) for v in m0.vertices], dtype=np.float32)
            ev0.to_mesh_clear()
        if verbose and f % 20 == 0:
            print(f"[sim {name}] frame {f}/{frames}  {time.time() - t0:.1f}s", flush=True)
    dg = bpy.context.evaluated_depsgraph_get()
    ev = ob.evaluated_get(dg)
    me = ev.to_mesh()
    V = np.array([tuple(v.co) for v in me.vertices], dtype=np.float32).reshape(nj + 1, ni + 1, 3)
    ev.to_mesh_clear()
    if prev is not None:
        motion = float(np.abs(V.reshape(-1, 3) - prev).max())
        print(f"[sim {name}] residual motion over last 5 frames: {motion*1000:.2f} mm", flush=True)
    meta = dict(name=name, h=h, ni=ni, nj=nj, jtb=jtb, frames=frames, secs=round(time.time() - t0, 1),
                params=dict(bend=bend, mass=mass, tens=tens, quality=quality), tb_cols=tb_cols, motion_mm=round(motion * 1000, 3))
    return V, P0.astype(np.float32), meta


def save(name, V, meta):
    os.makedirs(ASSET_DIR, exist_ok=True)
    path = os.path.join(ASSET_DIR, f"{name}.npz")
    np.savez_compressed(path, P=V, meta=json.dumps(meta))
    return path


def _args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--what", default="F")
    ap.add_argument("--h", type=float, default=0.03)
    ap.add_argument("--frames", type=int, default=100)
    ap.add_argument("--bend", type=float, default=1.0)
    ap.add_argument("--mass", type=float, default=0.30)
    ap.add_argument("--tens", type=float, default=40.0)
    ap.add_argument("--quality", type=int, default=10)
    ap.add_argument("--noself", action="store_true")
    ap.add_argument("--tag", default="")
    ap.add_argument("--cfg", default="")
    ap.add_argument("--shear", type=float, default=0.6)
    ap.add_argument("--damp", type=float, default=8.0)
    ap.add_argument("--air", type=float, default=1.5)
    ap.add_argument("--bmodel", default="LINEAR")
    ap.add_argument("--sdist", type=float, default=0.008)
    return ap.parse_args(argv)


if __name__ == "__main__":
    a = _args()
    for w in [x for x in a.what.split(",") if x]:
        if w in PANELS:
            cfg = {}
            for kv in [x for x in a.cfg.split(",") if x]:
                k, v = kv.split("=")
                cfg[k] = float(v)
            V, P0, meta = run_panel(w, a.h, a.frames, bend=a.bend, mass=a.mass, tens=a.tens, quality=a.quality, self_col=not a.noself,
                                    cfg=cfg, shear=a.shear, damp=a.damp, air=a.air, bmodel=a.bmodel, sdist=a.sdist)
            p = save(w + a.tag, V, meta)
            np.save(os.path.join(ASSET_DIR, f"{w}{a.tag}_init.npy"), P0)
            print("SAVED", p, meta["secs"], "s")
