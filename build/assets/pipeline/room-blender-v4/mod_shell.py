"""mod_shell.py - architectural dressing of the XIII room: stone floor, ceiling + stepped cornice + rose, skirting, dado rail, wainscot.

Collection "V4 | shell", objects "shell/<part>".  It hides the placeholder shell/Floor and shell/Ceiling of rb_shell_base
(render + viewport) because the real floor / ceiling replace them; wall objects are not touched.

Sub-builders (each also usable alone):
    mod_shell_floor     slabs + grout bed
    mod_shell_ceiling   ceiling plaster, ceiling rose, hook ring, stepped cornice with dentils
    mod_shell_wainscot  skirting, dado rail, framed + moulded panels with gilt fillets
"""
import importlib
import traceback
import bpy
import rb_spec as S
import rb_common as rb

NAME = "shell"

# preview cameras for the harness   (--cam floor_moon,floor_studio,cornice_corner,wainscot_D,main)
PREVIEW = {
    "floor_moon":     dict(loc=(0.55, -0.55, 0.42), look_at=(-1.15, 0.95, 0.0), lens=30.0),
    "floor_studio":   dict(loc=(1.45, 0.05, 0.30), look_at=(1.05, 0.95, 0.0), lens=32.0),
    "floor_hearth":   dict(loc=(0.9, 0.2, 0.55), look_at=(0.4, -2.6, 0.0), lens=28.0),
    "cornice_corner": dict(loc=(0.9, 0.3, 1.45), look_at=(2.8, 3.1, 3.0), lens=32.0),
    "cornice_W":      dict(loc=(1.5, -1.0, 1.3), look_at=(-2.8, 0.2, 3.0), lens=30.0),
    "wainscot_D":     dict(loc=(1.45, 0.45, 1.30), look_at=(1.55, 3.1, 0.55), lens=30.0),
    "wainscot_R":     dict(loc=(0.6, -1.8, 1.25), look_at=(2.8, 0.2, 0.55), lens=28.0),
}


def _hide_placeholders():
    for nm in ("shell/Floor", "shell/Ceiling"):
        ob = bpy.data.objects.get(nm)
        if ob is not None:
            ob.hide_render = True
            ob.hide_viewport = True


def build():
    col = rb.collection("V4 | shell")
    _hide_placeholders()
    result, errors = {}, {}
    parts = [("floor", "mod_shell_floor"), ("ceiling", "mod_shell_ceiling"), ("wainscot", "mod_shell_wainscot")]
    for key, modname in parts:
        try:
            mod = importlib.import_module(modname)
            r = mod.build(col)
            result[key] = r.get("info", {}) if isinstance(r, dict) else {}
        except ModuleNotFoundError as e:
            if e.name != modname:
                errors[key] = traceback.format_exc()
                print("[shell]", key, "FAILED\n", errors[key])
            else:
                errors[key] = "module missing"
        except Exception:
            errors[key] = traceback.format_exc()
            print("[shell]", key, "FAILED\n", errors[key])
    out = rb.stats(col)
    out["parts"] = result
    if errors:
        out["errors"] = errors
    return out
