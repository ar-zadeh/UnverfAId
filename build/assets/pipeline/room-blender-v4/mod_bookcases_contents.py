"""mod_bookcases_contents.py - what stands on the shelves of the two cases (layout follows the fireplace photo).

Item slots: functions return the x centres of the object slots so that the object builders (mod_bookcases_objs) can place the
armillary sphere, the domes, the skull ... exactly where the books leave room for them.
"""
import math
import mod_bookcases_layout as L

S_ = dict


def fill_left(cx: "L.Ctx"):
    """BOOKCASE_L (R side of the room): armillary sphere, orrery under a glass dome, small wooden boxes"""
    p = cx.p
    zC, zB, zA = p.shelf_tops
    HB = p.HB
    XI = p.XI
    slots = {}
    x0 = -XI + 0.012
    # ---------------------------------------------------------------- comp 4 (on the counter)
    x = cx.row(HB, x0, 1, (0.30, 0.34), (0.03, 0.05), counter=True)
    cx.row(HB, x0 + 0.02, 1, (0.26, 0.30), (0.03, 0.04), counter=True, back=True)
    slots["dome"] = dict(x=-0.205, z=HB, w=0.36)
    slots["boxes"] = dict(x=0.145, z=HB, w=0.31)
    cx.lean_group(HB, XI - 0.004, 3, 11.0, (0.30, 0.345), (0.04, 0.06), counter=True)
    # ---------------------------------------------------------------- comp 3 (shelf C)
    x = cx.row(zC, x0, 7, (0.25, 0.31), (0.028, 0.048))
    xl = cx.lean_group(zC, x + 0.075, 1, 15.0, (0.26, 0.30), (0.03, 0.04), contact_h=0.09)
    top = cx.flat_stack(zC, 0.115, 3, (0.20, 0.25), tr=(0.028, 0.045))
    x = cx.row(zC, 0.225, 6, (0.26, 0.32), (0.03, 0.05), x_max=XI - 0.05)
    # ---------------------------------------------------------------- comp 2 (shelf B)
    x = cx.row(zB, x0, 2, (0.29, 0.33), (0.04, 0.06))
    slots["armillary"] = dict(x=-0.215, z=zB, w=0.36)
    cx.flat_stack(zB, 0.115, 2, (0.19, 0.24), tr=(0.03, 0.05))
    cx.row(zB, 0.245, 5, (0.27, 0.33), (0.028, 0.05), x_max=XI - 0.02)
    # ---------------------------------------------------------------- comp 1 (arch, shelf A)
    x = cx.row(zA, x0, 10, (0.17, 0.28), (0.026, 0.05), arch=True)
    cx.flat_stack(zA, 0.325, 2, (0.16, 0.21), tr=(0.03, 0.04))
    return slots


def fill_right(cx: "L.Ctx"):
    """BOOKCASE_R (W side): skull, quartz, bell jar with blue butterflies, framed photograph"""
    p = cx.p
    zC, zB, zA = p.shelf_tops
    HB = p.HB
    XI = p.XI
    slots = {}
    x0 = -XI + 0.012
    # ---------------------------------------------------------------- comp 4 (counter)
    left = cx.lean_group(HB, -0.405, 4, 9.0, (0.24, 0.31), (0.03, 0.05), counter=True, contact_h=0.12, jitter=0.35)
    cx.row(HB, x0, 1, (0.30, 0.33), (0.045, 0.06), counter=True)
    slots["crystal"] = dict(x=-0.16, z=HB, w=0.20)
    cx.row(HB, -0.03, 7, (0.27, 0.35), (0.03, 0.075), counter=True, x_max=XI - 0.03)
    # ---------------------------------------------------------------- comp 3 (shelf C)
    x = cx.row(zC, x0, 8, (0.20, 0.27), (0.026, 0.045))
    slots["skull"] = dict(x=0.040, z=zC, w=0.16)
    cx.row(zC, 0.13, 1, (0.30, 0.31), (0.07, 0.075))
    cx.row(zC, 0.22, 4, (0.24, 0.30), (0.03, 0.05), x_max=XI - 0.02)
    # ---------------------------------------------------------------- comp 2 (shelf B)
    slots["bell_jar"] = dict(x=-0.335, z=zB, w=0.30)
    slots["butterflies"] = dict(x=-0.335, z=zB, w=0.30)
    slots["photo"] = dict(x=-0.02, z=zB, w=0.2)
    cx.row(zB, 0.115, 3, (0.25, 0.30), (0.03, 0.05), x_max=XI - 0.02)
    cx.row(zB, 0.49, 1, (0.26, 0.28), (0.03, 0.04))
    # ---------------------------------------------------------------- comp 1 (arch)
    cx.flat_stack(zA, -0.28, 2, (0.19, 0.24), tr=(0.03, 0.04))
    slots["ivy_pot"] = dict(x=0.31, z=zA, w=0.2)
    return slots
