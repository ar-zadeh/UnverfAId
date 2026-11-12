"""mod_doorwall.py - D-wall features: door XIII, wall clock, silhouette portraits, sideboard + globe/candelabra/books."""
import os, sys, importlib
import bpy
HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import rb_spec as S
import rb_common as rb
import rb_materials as RM

_cx = S.DOOR["cx"]
_yd = S.Y_D
_cc = S.CLOCK["cx"]
PREVIEW = {
    "clock": dict(loc=(_cc + 0.15, _yd - 2.5, 1.85), look_at=(_cc, _yd, 1.80), lens=30.0),
    "clock_dial": dict(loc=(_cc + 0.10, _yd - 0.95, 2.02), look_at=(_cc, _yd, 2.00), lens=50.0),
    "clock_low": dict(loc=(_cc - 0.2, _yd - 1.3, 1.30), look_at=(_cc, _yd, 1.35), lens=40.0),
    "portrait": dict(loc=(-2.05, _yd - 1.7, 1.78), look_at=(-2.05, _yd, 1.74), lens=40.0),
    "sideboard": dict(loc=(-1.85, _yd - 2.6, 1.55), look_at=(-1.85, _yd, 0.75), lens=32.0),
    "sideboard_top": dict(loc=(-1.9, _yd - 1.35, 1.55), look_at=(-1.9, _yd, 0.95), lens=40.0),
    "globe": dict(loc=(-2.28, _yd - 1.2, 1.25), look_at=(-2.28, _yd - 0.26, 1.10), lens=45.0),
    "door_front": dict(loc=(_cx, _yd - 3.3, 1.20), look_at=(_cx, _yd, 1.18), lens=30.0),
    "door_close": dict(loc=(_cx + 0.35, _yd - 1.4, 1.35), look_at=(_cx - 0.05, _yd, 1.20), lens=35.0),
}


def build():
    col = rb.collection("V4 | doorwall")
    rng = rb.rng(1313)
    import mod_doorwall_door as D
    D.build_door(col, rng)
    import mod_doorwall_clock as C
    C.build_clock(col, rng)
    import mod_doorwall_frames as F
    F.build_portraits(col, rng)
    import mod_doorwall_sideboard as SB
    SB.build_sideboard(col, rng)
    import mod_doorwall_props as P
    P.build_props(col, rng)
    return rb.stats(col)
