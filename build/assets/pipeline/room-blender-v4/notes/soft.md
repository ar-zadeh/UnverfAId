# notes/soft.md - material library "soft" (running log)

Owner: rbm_soft.py (+ helper files rbm_soft_lib.py, rbm_soft_books.py, rbm_soft_cloth.py).
Catalog names: leather_green_tufted, leather_black_worn, leather_burgundy_tooled, leather_book_brown, leather_book_dark,
cloth_book_green, cloth_book_blue, cloth_book_red, felt_baize_green, velvet_curtain_green, fabric_coat_wool_black,
felt_hat_black, silk_cord_gold, cloth_wire_red, rubber_black, rope_hemp.

## Session 2 (resume after infra crash) - log

### 0. State found on disk (written by the crashed agent, ~35 min of work)
- rbm_soft.py (leather x2, baize, velvet; imports the two helpers below), rbm_soft_lib.py (node DSL `G`, sub-graphs: coords, dims/book frame,
  dust, crevice, convex_edge, images), rbm_soft_books.py (6 book/leather-book materials, one generic builder), rbm_soft_cloth.py (coat, hat,
  silk, red cable, rubber, rope).
- assets/mat_soft/: gen_textures.py + generated PNGs (leather_grain, leather_pebble, leather_calf, velvet_pile, damask, book_cloth, wool_weave,
  felt_fibre, scratches, tooling).
- previews/mat_soft/: sheet0, s1_moon, books1/2, books_hero, s2_rake.
- No notes file existed -> this is the first one.

### 1. Audit TODO (this session)
- [ ] every file imports, RM.status() lists the 16 names as real
- [ ] look at previews vs the photos, decide what to keep / rebuild
