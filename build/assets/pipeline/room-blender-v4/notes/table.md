# table module - running log

(created by the RESUME agent; the first agent was killed by an infra crash before writing any notes)

## State on resume (audit, 2026-11-04 ~20:50)
Files found on disk (written by the first agent, ~35 min of work):
- mod_table.py        entry (build(), PREVIEW cams, TABLE_PREVIEW_JSON env hook for ad-hoc cameras)
- mod_table_geo.py    MB mesh builder, loft(), EPath (offset ellipse arc-length path), fbm noise
- mod_table_prof.py   2D profiles: rim (closed polygon), apron+cove, turned leg, pedestal column
- mod_table_parts.py  builders: 42 rim segments + studs, apron, 6 corner blocks, 6 turned legs, pedestal + plinth + 4 scroll feet, board + beams, felt (polar grid), brass inlay
- previews/table/*.png  c_t_*, d_t_*, ctx_*, fp_try1/2 (newest fp_try2.png)
- scratch/table/run.sh + ref crops of the photos

## Contract for other modules (tabletop etc.)
- felt top z <= S.TABLE['h'] = 0.78 (highest pillow touches h, dips up to ~3 mm lower)
- rim inner edge = outer ellipse (a,b) offset inwards by 0.088 m, rim crest at h + 0.0235
- origin of every table object = floor centre under the table (S.TABLE cx, cy, 0)

## TODO / log
(see below, updated after each milestone)
