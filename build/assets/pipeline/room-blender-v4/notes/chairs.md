# chairs module - running log

Module: `chairs`   Collection: `V4 | chairs`   Objects: `chairs/...`
Files: `mod_chairs.py` (+ `mod_chairs_*.py`), assets in `assets/chairs/`, previews in `previews/chairs/`, scratch in `scratch/chairs/`.

## Status log (newest last)
- [start] No prior chairs work on disk (crash wave killed it).  Read SPEC, rb_spec, rb_common, harness.  Notes file created.
- [photo study done] crops saved in scratch/chairs/ (c_main_fg, c_main_back, c_main_right, c_fw_a/b, c_fp_a/b, c_fd_a, z_fd_back, z_fd_seat, z_fp_leg).

## What the photos show (counted / measured)
* FRONT of back = deep-button diamond TUFTED dark-green leather, big pillowy puffs, ~13 buttons (staggered 3-2-3-2-3, tall diamonds),
  tiny GOLD pin visible at each button centre.  Panel top edge is gently arched (follows crest underside).
* REAR of back (seen in main fg chair, both fromwindow fg chairs, fireplace fg chair) = FLAT leather panel, only soft puckers, recessed in the
  wood frame, with its own single row of brass nailheads (~1 cm domes, ~2.4 cm pitch) just inside the frame.  ~60 nails per face.
* Wood back frame: stiles ~5 cm wide x 3.4 cm deep, crest rail with shaped top: gentle central arch + small stepped "ears" at both rounded top corners;
  moulded/chamfered outer edge; bottom rail ~5.5 cm tall with a ~7 cm gap above the seat cushion.  Back rakes ~12 deg, rear legs ~5 deg (sabre curve).
* Seat: drop-in upholstered cushion, tufted (3 rows, staggered buttons, shallow diamonds), pillowy rolled edge, single nailhead row (~2 cm pitch) along the
  rail top edge on all four sides (rear too).  Rail ~7.5 cm tall plain with thin fillets.  Front leg: square block ~5.2 cm (top), ring collar,
  bulbous vase swelling, long fluted (reeded) taper, ring, small bun foot with brass cap.  Rear legs: plain tapered square, raked, brass shoe.
* Pulled out / turned chairs: the two on the near side of the table (slots 255 and 315 deg) in fromwindow + fireplace photos.

## Decisions
* Chair local frame: origin = floor under seat centre, FRONT = +Y, +Z up.  Each chair = Empty `chairs/chair_i` + child meshes (wood, leather_front, leather_rear, leather_seat, brass).
* Tufted leather = real heightfield grid (3-4 mm cells) with SDF-to-crease-lattice puffs + button dimples (not a texture).

## TODO
- build chair generator -> mod_chairs.py (+ mod_chairs_geo.py, mod_chairs_parts.py)
- render + compare loop
