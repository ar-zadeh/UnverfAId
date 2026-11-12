# notes/wood.md - material agent "wood" (running log)

Owner of: rbm_wood.py -> wood_walnut_varnished(_h), wood_ebony_black, wood_oak_aged(_h), wood_pine_plain(_h), wood_dark_painted(_h),
glass_clear, glass_window_dusty, glass_shard_broken, mirror_tarnished.

## Session 2 (resume after infrastructure crash) - audit at start
Found on disk from the killed session (all dated 20:xx):
* rbm_wood.py (36 KB, ~695 lines): complete first version of all 13 builders.  Single generic `build_wood(m, S, axis)` driven by
  parameter dicts (WOODS), tri-planar sampling of packed scan textures (R tone, G roughness, B relief), procedural patina, cracked-varnish
  Voronoi net, AO-node edge wear + crevice dirt, dust on +Z normals, Principled coat layer.  Glass: `_shadow_trick` (Is Shadow Ray -> Transparent),
  thin-wall Principled for window/shard, mirror with foxing.
* assets/mat_wood/pack_{walnut,walnut2,oak,open,dark,flame}.png (~10 MB each, 4k RGB data packs made by scratch/mat_wood/pack_textures.py from
  Poly Haven walnut_veneer, black_walnut_veneer_02, oak_veneer_01, kitchen_wood, black_oak_veneer, flamed_black_veneer).
* previews/mat_wood/sheet1-3.png (matsheets), scratch/mat_wood/{ctx.py,run.py,bench.py,clean_check.py,...} context scenes.
* notes/wood.md did NOT exist (this file starts now).

## Status log
(see below, newest last)
