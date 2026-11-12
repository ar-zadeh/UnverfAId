"""mod_fireplace_carve.py - turns the numpy ornament designs into real geometry (height-field grids) on the chimneypiece."""
import math
import numpy as np
import rb_common as rb
from mod_fireplace_lib import *
import mod_fireplace_designs as D
import mod_fireplace_surround as SU

LOC = SU.LOC


def _skew(H, seed, amount=0.0006):
    """Tiny hand-carved irregularity: low-frequency wobble so left/right copies are not identical."""
    R = np.random.RandomState(seed)
    nz, nx = H.shape
    ph = R.rand(4) * 6.28
    z, x = np.mgrid[0:nz, 0:nx]
    wob = (np.sin(x / 7.3 + ph[0]) * np.cos(z / 9.1 + ph[1]) + 0.6 * np.sin(x / 3.1 + z / 4.7 + ph[2])) * amount
    return np.maximum(H + wob * (H > 0.0005), 0.0)


def build_capitals(col, mat):
    out = []
    H0, ext = D.capital_field(0.0010)
    for sgn in (-1, 1):
        lo, hi = SU.pilaster_field(sgn)
        xc = 0.5 * (lo + hi)
        H = _skew(H0, 11 + sgn, 0.0004)
        if sgn < 0:
            H = H[:, ::-1]
        zc0 = SU.Z_CAP_BOT + 0.014
        zc1 = SU.Z_CAP_TOP - 0.014
        mb = MB()
        relief_grid(H, xc + ext[0], xc + ext[1], zc0, zc1, SU.D_FACE + 0.007, 1.0, mb)
        out.append(mb.build("fireplace/carving_capital_%s" % ("R" if sgn > 0 else "L"), col, [mat], smooth=True, loc=LOC))
    return out


def build_corbels(col, mat):
    out = []
    H0, ext = D.corbel_field(0.0011)
    for sgn in (-1, 1):
        lo, hi = SU.pilaster_field(sgn)
        xc = 0.5 * (lo + hi)
        H = _skew(H0, 21 + sgn, 0.0005)
        if sgn < 0:
            H = H[:, ::-1]
        mb = MB()
        relief_grid(H, xc + ext[0], xc + ext[1], SU.Z_CORBEL_BOT, SU.Z_LEDGE_BOT, SU.D_FACE + 0.004, 1.0, mb)
        out.append(mb.build("fireplace/carving_corbel_%s" % ("R" if sgn > 0 else "L"), col, [mat], smooth=True, loc=LOC))
    return out


def build_frieze(col, mat):
    H, ext = D.frieze_field(0.0014)
    H = _skew(H, 31, 0.0006)
    mb = MB()
    relief_grid(H, ext[0], ext[1], SU.FRIEZE_Z0, SU.FRIEZE_Z0 + (ext[3] - ext[2]), SU.D_FACE + 0.004, 1.0, mb)
    return mb.build("fireplace/carving_frieze", col, [mat], smooth=True, loc=LOC)


def build_shell(col, mat):
    P = D.shell_mesh()
    z_h = SU.OPEN_TOP + 0.045          # hinge sits on the architrave crown
    P = P.copy()
    P[:, :, 2] += z_h
    P[:, :, 1] += SU.D_FACE + 0.003
    mb = MB()
    mb.grid(P, flip=True)
    # pendant drop under the hinge: three acanthus buds
    for i, (dz, r) in enumerate([(-0.012, 0.016), (-0.036, 0.012), (-0.056, 0.008)]):
        pass
    return mb.build("fireplace/carving_shell", col, [mat], smooth=True, loc=LOC)
