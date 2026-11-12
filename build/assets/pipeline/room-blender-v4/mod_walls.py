"""mod_walls.py - surfaces of the four interior walls of the XIII Room: damask wallpaper, its peeling, plaster, brick.

Collection "V4 | walls".  Assigns XIII/walls_D|F|W|R to shell/Wall_D|F|W|R (UV in metres), plaster to the reveals, and adds the
real geometry of the damage: curled paper flaps, plaster blisters, recessed brick patches, crack lips.
The textures are baked by mod_walls_bake.py into assets/walls/ (bake runs automatically when they are missing or stale).
Build order: after shell (this module only re-materials objects that the shell module created).
"""
import os, sys, json, subprocess, math
import bpy
import rb_common as rb
import rb_spec as S
import rb_materials as RM

HERE = os.path.dirname(os.path.abspath(__file__))
ASSET = os.path.join(HERE, "assets", "walls")
WALLS = "DFWR"

PREVIEW = {
    "wallD":  dict(loc=(0.4, -1.2, 1.7), look_at=(0.4, 3.1, 1.7), lens=28.0),
    "wallF":  dict(loc=(0.0, 1.2, 1.7), look_at=(0.0, -3.1, 1.7), lens=28.0),
    "wallW":  dict(loc=(1.6, 0.0, 1.7), look_at=(-2.8, 0.0, 1.7), lens=28.0),
    "wallR":  dict(loc=(-1.6, 0.0, 1.7), look_at=(2.8, 0.0, 1.7), lens=28.0),
    "doorstrip": dict(loc=(0.55, 1.5, 1.35), look_at=(0.35, 3.1, 1.35), lens=45.0),
}


# --------------------------------------------------------------------------------------------- assets
def _signature():
    return dict(H=S.H, DADO_H=S.DADO_H, CORNICE_DROP=S.CORNICE_DROP, X_W=S.X_W, X_R=S.X_R, Y_F=S.Y_F, Y_D=S.Y_D,
                DOOR=[S.DOOR["cx"], S.DOOR["width"], S.DOOR["architrave_w"], S.DOOR["frame_top"]])


def assets_ok():
    need = [os.path.join(ASSET, f"{k}_{w}.png") for w in WALLS for k in ("paper", "under", "mask")]
    need += [os.path.join(ASSET, f"geo_{w}.json") for w in WALLS]
    if not all(os.path.exists(p) for p in need):
        return False
    try:
        with open(os.path.join(ASSET, "meta.json")) as fh:
            meta = json.load(fh)
    except Exception:
        return False
    sig = _signature()
    return all(meta.get(k) == sig[k] for k in sig)


def ensure_assets():
    if assets_ok():
        return True
    print("[walls] texture bake missing or stale -> baking (system python, ~1-2 min)")
    script = os.path.join(HERE, "mod_walls_bake.py")
    for exe in ("python", "py", sys.executable):
        try:
            r = subprocess.run([exe, "-I", script], capture_output=True, text=True, timeout=1800)
            if r.returncode == 0 and assets_ok():
                return True
            print("[walls] bake via", exe, "failed:", (r.stderr or r.stdout)[-400:])
        except Exception as e:
            print("[walls] bake via", exe, "unavailable:", e)
    return assets_ok()


def load_geo(w):
    p = os.path.join(ASSET, f"geo_{w}.json")
    if os.path.exists(p):
        with open(p) as fh:
            return json.load(fh)
    return None


# --------------------------------------------------------------------------------------------- materials on the shell
def assign_materials():
    """(re)assign the wall materials to the shell objects; idempotent, safe to call after the shell was rebuilt"""
    done = {}
    for w in WALLS:
        ob = bpy.data.objects.get("shell/Wall_" + w)
        if ob is None or ob.type != "MESH":
            continue
        mat = RM.get("walls_" + w)
        slots = ob.data.materials
        replaced = False
        for i, sm in enumerate(slots):
            if sm is None or sm.name.startswith(("XIII/placeholder_wall", "XIII/wallpaper_damask", "XIII/walls_")):
                slots[i] = mat
                replaced = True
        if not len(slots):
            slots.append(mat)
            replaced = True
        if not replaced:                              # shell uses its own material on this wall: leave it, but report
            print("[walls] shell/Wall_%s keeps %s" % (w, [s.name if s else None for s in slots]))
        done[w] = True
    plaster = RM.get("plaster_exposed")
    for nm in ("shell/Reveal_Door",):
        ob = bpy.data.objects.get(nm)
        if ob is not None and ob.type == "MESH":
            ob.data.materials.clear()
            ob.data.materials.append(plaster)
    return done


# --------------------------------------------------------------------------------------------- entry point
def build():
    col = rb.collection("V4 | walls")
    ensure_assets()
    mats = assign_materials()
    return dict(rb.stats(col), assigned=sorted(mats))
