"""rb_spec.py - single source of truth for the XIII Room layout (v4).

UNITS: metres.  Blender world axes, Z up.  Edited ONLY by the orchestrator.
Modules import it:   import rb_spec as S

WALL NAMES (look at the plan from above, +Y is "north"):
    D wall = DOOR wall        y = +Y_D (north)   door XIII, wall clock, silhouette portraits, sideboard
    F wall = FIREPLACE wall   y = -Y_F (south)   fireplace + two arched bookcases
    W wall = WINDOW wall      x = X_W  (west)    tall moonlit window, velvet drapes
    R wall = RIGHT wall       x = X_R  (east)    coat stand, picture, cabinet with glass dome
"Right" / "left" in the reference photos: when you stand in the room facing the D wall, the W wall
is on your LEFT and the R wall on your RIGHT.  Facing the F wall it is the other way round.

The numbers below are a first layout estimated from four AI-generated reference views that are not
perfectly consistent with each other.  They WILL be refined after the first integrated render.
Never hard-code room coordinates in a module - always read them from here.
"""
import math

# ----------------------------------------------------------------------------- room shell
X_W, X_R = -2.80, 2.80          # interior faces of W and R walls  (room width 5.6 m)
Y_F, Y_D = -3.10, 3.10          # interior faces of F and D walls  (room depth 6.2 m)
H = 3.05                        # floor (z = 0) to ceiling plane (door-plane homography of main + fromwindow: ceiling ~3.0 m)
WALL_T = 0.32                   # structural wall thickness (outer faces at X_W - WALL_T ...)
SKIRT_H = 0.20                  # skirting board height
DADO_H = 0.80                   # top of the dado rail / wainscot panelling
CORNICE_DROP = 0.22             # crown moulding drop below the ceiling
CORNICE_OUT = 0.20              # crown moulding projection into the room

# wall -> (axis the wall runs along, interior face coordinate, inward normal)
WALLS = {
    "D": dict(axis="x", plane=Y_D, normal=(0, -1, 0), s0=X_W, s1=X_R),
    "F": dict(axis="x", plane=Y_F, normal=(0, +1, 0), s0=X_W, s1=X_R),
    "W": dict(axis="y", plane=X_W, normal=(+1, 0, 0), s0=Y_F, s1=Y_D),
    "R": dict(axis="y", plane=X_R, normal=(-1, 0, 0), s0=Y_F, s1=Y_D),
}

# ----------------------------------------------------------------------------- openings
DOOR = dict(wall="D", cx=-0.50, width=0.82, height=2.14,      # opening through the wall (outer architrave width = width + 2*architrave_w = 1.04 m)
            leaf_w=0.78, leaf_h=2.10, architrave_w=0.11, frame_top=2.36,
            plaque_xyz=(-0.50, Y_D, 1.58))                    # brass "XIII" plaque, on the door face
WINDOW = dict(wall="W", cy=1.90, width=1.20, z0=0.90, z1=2.72,  # opening through the wall (deep reveal)
              sill_proj=0.20)                                    # interior stone/wood sill projects into room

# ----------------------------------------------------------------------------- D wall (door wall)
SIDEBOARD = dict(cx=-2.10, cy=Y_D - 0.23, w=1.12, d=0.46, h=0.88)          # low cabinet, left of the clock (spans x -2.66..-1.54)
CLOCK = dict(cx=-1.45, bottom=1.02, top=2.55, w=0.44, depth=0.14)          # tall narrow wall pendulum clock
PORTRAIT_SIL_1 = dict(cx=-2.05, cz=1.62, w=0.50, h=0.72)                   # silhouette of a woman, dark frame
PORTRAIT_SIL_2 = dict(cx=-2.58, cz=1.58, w=0.30, h=0.42)                   # smaller, half hidden behind lamp in main photo
GLOBE = dict(cx=-2.40, cy=Y_D - 0.26, base_z=0.88, d=0.30)                 # terrestrial globe on sideboard
CANDELABRA_D = dict(cx=-1.73, cy=Y_D - 0.22, base_z=0.88, h=0.40, candles=3)
SIDEBOARD_BOOKS = dict(cx=-2.02, cy=Y_D - 0.24, base_z=0.88)               # small stack of leather books

# ----------------------------------------------------------------------------- R wall (right wall)
COAT_STAND = dict(cx=2.40, cy=2.72, h=1.85)                                # hat stand with long dark coat + fedora
CANE = dict(cx=2.62, cy=2.86)                                              # cane leaning in the D/R corner
PICTURE_R = dict(wall="R", cy=2.05, cz=1.85, w=0.46, h=0.58)               # dark framed painting of a tower
CABINET_DOME = dict(cx=2.55, cy=0.95, w=1.00, d=0.50, h=0.92)              # low cabinet, glass bell jar with orrery on top
WOOD_CHAIR = dict(cx=2.05, cy=1.85, yaw_deg=180.0)                         # plain wooden chair against R wall
STOOL = dict(cx=2.40, cy=-0.45, yaw_deg=180.0)                             # low wooden stool/bench further along
PORTRAIT_WOMAN = dict(wall="R", cy=-2.05, cz=1.70, w=0.70, h=0.90)         # gilded frame, painted woman in dark dress

# ----------------------------------------------------------------------------- F wall (fireplace wall)
FIREPLACE = dict(cx=0.25, w=1.90, mantel_z=1.30, opening_w=1.15, opening_h=1.00,
                 proj=0.28, hearth_proj=0.50)                              # marble surround, flush chimney breast
BOOKCASE_L = dict(x0=1.35, x1=2.80, depth=0.42, h=2.75, base_h=0.95)       # arched bookcase on the R side
BOOKCASE_R = dict(x0=-2.80, x1=-1.45, depth=0.42, h=2.75, base_h=0.95)     # arched bookcase on the W side
PAINTING_CASTLE = dict(cx=0.25, cz=2.22, w=1.22, h=1.00)                   # big gilded frame, moonlit castle, over mantel
PAINTING_SMALL = [dict(cx=-1.07, cz=2.42, w=0.46, h=0.58),                 # two small gilded frames (castle ruins)
                  dict(cx=-1.07, cz=1.75, w=0.46, h=0.58)]
MANTEL_BUST = dict(cx=0.25, base_z=1.30)
CANDELABRA_F = [dict(cx=-0.40, base_z=1.30, h=0.55, candles=5),
                dict(cx=0.90, base_z=1.30, h=0.55, candles=5)]

# ----------------------------------------------------------------------------- W wall (window wall)
TALL_CABINET_W = dict(cy=-0.35, w=0.95, d=0.42, h=2.10)                    # dark glass-fronted display cabinet
SILL_ITEMS = dict(bust_y=2.22, books_y=1.45, armillary_y=1.75)

# ----------------------------------------------------------------------------- centre of the room
TABLE = dict(cx=-0.40, cy=0.50, a=1.15, b=0.82, h=0.78)                    # OVAL poker table, long axis = X
LAMP = dict(cx=-0.40, cy=0.50, rim_z=1.80, apex_z=2.18, dia=0.72)          # pendant lamp hangs over the table
RUG = dict(cx=-0.40, cy=0.30, w=3.20, d=4.30, yaw_deg=0.0)                 # large dark floral rug under the table

# six chairs: angle on an ellipse around the table, then relative jitter by the chairs module
CHAIR_RING = dict(ax=1.55, by=1.22, angles_deg=[15, 75, 135, 195, 255, 315])


def chair_slots():
    """Return [(x, y, yaw_rad)] chair seat centres, yaw such that the chair FRONT faces the table centre."""
    out = []
    for a in CHAIR_RING["angles_deg"]:
        t = math.radians(a)
        x = TABLE["cx"] + CHAIR_RING["ax"] * math.cos(t)
        y = TABLE["cy"] + CHAIR_RING["by"] * math.sin(t)
        # chair local +Y = front (towards seated person's table).  yaw = angle that rotates +Y onto (c - p)
        dx, dy = TABLE["cx"] - x, TABLE["cy"] - y
        yaw = math.atan2(dx, dy) * -1.0   # Blender rot_z rotates +Y towards -X
        out.append((x, y, yaw))
    return out


# ----------------------------------------------------------------------------- robot (fallen automaton)
ROBOT = dict(head=(0.85, 1.00), pelvis=(1.95, 1.20), yaw_deg=-8.0,            # lies on its back, head towards the table
             footprint=(0.55, 2.45, 0.30, 1.80),                              # xmin, xmax, ymin, ymax
             raised_arm="right arm bent up at the elbow, hand holds a square CPU chip")

# ----------------------------------------------------------------------------- moonlight
MOON_DIR = (0.712, -0.384, -0.588)    # direction the light TRAVELS (elevation 36 deg; from the window, down into the room, towards +X/-Y)
MOON_COLOR = (0.55, 0.70, 1.00)
MOON_VISUAL_DIR = (-0.804, 0.434, 0.407)   # where the visible moon disc sits in the sky (elevation 24 deg, same azimuth)

# ----------------------------------------------------------------------------- cameras (provisional, refined by overlay)
# loc, look_at, lens (mm, 36 mm sensor), roll deg.  Reference image sizes: main 1586x992 (1.6), fromwindow 1672x941 (1.777)
CAMERAS = {
    # solved from door-wall evidence with tools/solve_camera.py (level camera + vertical lens shift, like an architectural photo)
    "main":       dict(loc=(1.30, -1.687, 1.30), look_at=(-0.376, 4.074, 1.348), lens=24.0, shift=(-0.008, -0.119), res=(2560, 1600)),
    "fromwindow": dict(loc=(1.27, -2.66, 1.30), look_at=(2.23, 3.18, 0.30), lens=18.0, shift=(-0.2, -0.003), res=(2560, 1440)),
    "fireplace":  dict(loc=(-0.80, 1.90, 1.45), look_at=(-0.80, -3.10, 1.45), lens=20.0, shift=(0.0, -0.09), res=(2560, 1600)),
    "fromdoor":   dict(loc=(2.50, -1.00, 1.45), look_at=(-2.80, 1.00, 1.30), lens=16.0, shift=(0.0, -0.05), res=(2560, 1600)),
}

# ----------------------------------------------------------------------------- reference images
REF_DIR = r"G:/AIagainstHumanity/Pictures/Environment"
REFS = {
    "main":       dict(file="ChatGPT Image Sep 26, 2026, 02_06_56 PM.png", size=(1586, 992),
                       shows="camera in the room facing the D wall: window far left, door XIII centre, big peeling wall right, robot lower right"),
    "fromwindow": dict(file="exec-d509296c-5efc-4d0b-b262-9acb850c6b61.png", size=(1672, 941),
                       shows="facing the D wall from the F side: window+drapes left, bust on sill, door+clock+portrait, table centre, robot right"),
    "fireplace":  dict(file="exec-90e974df-41fc-482c-bf34-5b9b2108f71b.png", size=(1585, 992),
                       shows="facing the F wall: fireplace + two arched bookcases, window right, robot lower left, big table foreground"),
    "fromdoor":   dict(file="exec-38ee95a9-2b8d-49da-b80d-9598b7df2a15.png", size=(1585, 992),
                       shows="camera near the R/F side facing the W wall: bookcase left, three paintings, window right, clock at far right edge"),
}
