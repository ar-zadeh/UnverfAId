"""rbm_arch.py - architecture material library of the XIII Room (agent 'mat_arch').

Catalog names owned here:
  ceiling_plaster  paint_wainscot  paint_door  paint_window  gilt_trim  stone_floor_tile  grout  floor_wood_dark
  marble_gray  marble_white  soot_black  ash_gray  stone_window_sill

The builders live in the part files (all registered through rb_materials.register):
  rbm_arch_kit.py    node-graph builder + wear / dust / crack macros
  rbm_arch_paint.py  paint_wainscot, paint_door, paint_window
  rbm_arch_gilt.py   gilt_trim
  rbm_arch_stone.py  stone_floor_tile, grout
  rbm_arch_marble.py marble_gray, marble_white, soot_black, ash_gray
  rbm_arch_surf.py   ceiling_plaster, floor_wood_dark, stone_window_sill
Every builder works from Object coordinates (+ a per-object random offset) and Geometry nodes only - no UVs needed.
Scale is metres.  Textures: assets/mat_arch/ (maps derived from Poly Haven CC0 scans) - see notes/mat_arch.md.
"""
import os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import rbm_arch_kit      # noqa: F401
import rbm_arch_paint    # noqa: F401
import rbm_arch_stone    # noqa: F401
import rbm_arch_gilt     # noqa: F401
import rbm_arch_marble   # noqa: F401
import rbm_arch_surf     # noqa: F401
