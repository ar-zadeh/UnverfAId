"""mod_rug.py - the large floral rug under the poker table (STUB, being replaced by the full build)."""
import bpy
import rb_spec as S
import rb_common as rb
import rb_materials as RM

R = S.RUG


def build():
    col = rb.collection("V4 | rug")
    rb.box("rug/slab", (R["cx"], R["cy"], 0.004 + 0.005), (R["w"], R["d"], 0.010), col, RM.get("rug_wool"))
    return rb.stats(col)
