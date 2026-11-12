# drapes module - running log

(Resume after infrastructure crash. Started audit.)

## Audit of the previous agent's work (found on disk)
- NO `mod_drapes.py` exists yet. Only helper `mod_drapes_sim.py` (offline Blender cloth bake -> assets/drapes/*.npz).
- assets/drapes: baked cloth grids F_*.npz / D_*.npz (+ *_init.npy), best/last batch = tag s5 (F_s5F0..3, D_s5D0..3).
- previews/drapes: contact sheets sheet_v1..v5.png (sweeps of cloth params); v5 looks plausible (pinched gathered curtain, long folds).
- scratch/drapes: sweep.py (parallel sim variants + contact sheet), view_npz.py (viewer), v1..v5.json variants.

## Photo notes (see crops in previews/_crops)
- Both drapes: deep teal-green velvet jacquard (leaf-shaped darker patches, sheen on fold ridges), heavy.
- Leading (window-side) edge of EACH drape carries gold bullion/tassel fringe along the whole diagonal edge, from the
  top at the window reveal edge down to the tieback; the edge sweeps diagonally outward (concave S-curve).
- Tieback at z ~ 1.45 m: F side = twisted gold rope cord + big gold tassel (fromwindow), D side = small tassel on a cord.
- Swag valance across the top: dark velvet swag (sagging in the middle ~0.3-0.4 m), edged with gold gimp + tassel fringe,
  outer ends hang down to meet the drape leading edges.
- Folds above tieback run diagonally toward the tieback; below the tieback long vertical folds to the floor.

## Plan
1. mod_drapes.py: build() loads baked npz (F, D), builds drape meshes (thickness, hem, lining), fringe+cord+tassels, swag valance, pole+rings+finials.
2. materials: velvet_curtain_green, silk_cord_gold, brass_aged.
3. verify against photos with sbs.py.
