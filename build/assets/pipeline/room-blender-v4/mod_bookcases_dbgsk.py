import bpy, math, sys, time
sys.path.insert(0, "G:/AIagainstHumanity/room_build/v4")
import rb_common as rb, rb_materials as RM
import mod_bookcases_geo as G
import mod_bookcases_skull as SK
from mathutils import Matrix
PREVIEW = {"front": dict(loc=(0.0, 0.7, 0.02), look_at=(0, 0, 0.0), lens=60.0),
           "three": dict(loc=(0.45, 0.55, 0.12), look_at=(0, 0, -0.02), lens=60.0),
           "side": dict(loc=(0.8, 0.0, 0.0), look_at=(0, 0, 0.0), lens=60.0)}
def build():
    t0 = time.time()
    col = rb.collection("V4 | sk")
    d = SK.build(rb.rng(3))
    print("skull verts", len(d["skull"].v), "faces", len(d["skull"].f), "t", time.time() - t0)
    mat = RM.get("bone_skull")
    ob = d["skull"].to_object("sk/skull", col, [mat]); G.finish(ob, None, 2, 60)
    jaw = d["jaw"]
    nb = G.MB(); piv = (0, -0.012, -0.027)
    xf = Matrix.Translation((0, 0, -0.006)) @ Matrix.Translation(piv) @ Matrix.Rotation(math.radians(-9), 4, "X") @ Matrix.Translation((-piv[0], -piv[1], -piv[2]))
    nb.extend(jaw, xf); nb.extend(d["teeth_lo"], xf)
    ob2 = nb.to_object("sk/jaw", col, [mat]); G.finish(ob2, None, 2, 60)
    ob3 = d["teeth_up"].to_object("sk/teeth", col, [mat]); G.finish(ob3, 0.0005, 2, 45)
    floor = rb.box("sk/floor", (0, 0, -0.13), (1.0, 1.0, 0.02), col, RM.get("placeholder_floor"))
    return {"t": time.time() - t0}
