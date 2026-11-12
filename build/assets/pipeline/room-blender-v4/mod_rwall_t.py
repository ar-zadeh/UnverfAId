import bpy, math
import rb_common as rb
from mathutils import Vector as V
PREVIEW = {"hat_front": dict(loc=(0, -0.9, 0.35), look_at=(0, 0, 0.06), lens=60.0),
           "hat_top": dict(loc=(0.0, -0.35, 0.95), look_at=(0, 0, 0.05), lens=60.0),
           "hat_side": dict(loc=(0.9, 0.0, 0.25), look_at=(0, 0, 0.06), lens=60.0)}
def build():
    col = rb.collection("V4 | rwall_t")
    import mod_rwall_hat as HAT
    HAT.build_hat(col, V((0, 0, 0)), 0.0)
    return rb.stats(col)
