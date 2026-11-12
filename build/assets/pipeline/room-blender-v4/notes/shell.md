# shell module - running log  (agent #2, resumed after a crash killed agent #1)

## Status at resume (audit of agent #1's work, files dated 20:24-20:44)
Files on disk (all import-able, structure good):
- mod_shell.py          entry: build() hides shell/Floor + shell/Ceiling, runs the three sub-builders, PREVIEW cams
- mod_shell_geo.py      MB mesh builder, value noise, polygon offset/clip helpers
- mod_shell_mat.py      make_variants(): per-slab tinted copies of stone_floor_tile
- mod_shell_floor.py    slate slabs (strip/running-bond layout), cracks, chips, lifted/settled slabs, grout bed
- mod_shell_ceiling.py  ceiling plane (sagging), stepped cornice sweep with mitres + damage, dentils, rose, hook ring
- mod_shell_wainscot.py skirting, dado rail, framed + moulded panels + gilt fillets on all four walls
- previews/shell/t_*.png  agent #1's previews (made with fallback materials, so floor looked white)

## Plan
1. Audit: build through harness with the REAL materials now landed (rbm_arch*), look at previews next to photos.
2. Fix whatever is poor; then iterate the evidence loop.

## Log
(see below, newest last)
