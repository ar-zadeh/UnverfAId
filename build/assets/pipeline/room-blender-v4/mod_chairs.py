"""mod_chairs.py - STUB (smoke test of the harness pipeline).  Real build follows."""
import bpy, math
import rb_common as rb
import rb_materials as RM
import rb_spec as S


def build():
    col = rb.collection("V4 | chairs")
    mat = RM.get("wood_walnut_varnished")
    for i, (x, y, yaw) in enumerate(S.chair_slots()):
        rb.box("chairs/stub_%d" % i, (x, y, 0.25), (0.5, 0.5, 0.5), col, mat, bevel=0.003, rot=(0, 0, yaw))
    return rb.stats(col)


PREVIEW = {"stub": dict(loc=(-0.4, -2.2, 1.6), look_at=(-0.4, 0.5, 0.4), lens=28.0)}
