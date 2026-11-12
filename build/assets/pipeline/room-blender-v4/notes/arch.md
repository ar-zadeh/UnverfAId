# mat_arch running log (material library "arch")

Owner of: ceiling_plaster, paint_wainscot, paint_door, paint_window, gilt_trim, stone_floor_tile, grout,
floor_wood_dark, marble_gray, marble_white, soot_black, ash_gray, stone_window_sill.

## Files (this agent + predecessor that crashed)
- rbm_arch.py          entry; imports the part files below (RM._load_libs imports every rbm_*.py)
- rbm_arch_kit.py      NB node-builder class + macros: dust_mask, edge_mask, cavity_mask, crack_lines (voronoi dist-to-edge, domain warped), tile_rand
- rbm_arch_paint.py    _paint_wood(m,P) shared by paint_wainscot / paint_door / paint_window
- rbm_arch_gilt.py     gilt_trim
- rbm_arch_stone.py    stone_floor_tile, grout
- rbm_arch_marble.py   marble_gray, marble_white, soot_black, ash_gray
- rbm_arch_surf.py     ceiling_plaster, floor_wood_dark, stone_window_sill
- assets/mat_arch/     slate_diff.jpg slate_rough.png slate_height.png (derived from Poly Haven slate), ph/textures/<id>/ downloads, _cand/
- scratch/mat_arch/    lab.py (single-material lab), mod_matarch_ctx.py (context scene), patches.py, make_slate.py ...
- previews/mat_arch/   sheets and context renders

## Status log
- [resume 0] Audit started. All 13 catalog names have builders on disk (predecessor), no notes file existed.
