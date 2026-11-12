"""butterfly wing outlines shared by the texture generator (scratch/bookcases/gen_tex.py, plain python) and the Blender module."""
FORE = [(0.004, 0.006), (0.016, 0.026), (0.036, 0.046), (0.056, 0.060), (0.072, 0.062), (0.080, 0.050), (0.078, 0.030), (0.070, 0.010),
        (0.058, -0.004), (0.040, -0.009), (0.020, -0.007), (0.004, -0.004)]
HIND = [(0.004, -0.004), (0.026, -0.011), (0.052, -0.020), (0.066, -0.036), (0.062, -0.058), (0.046, -0.074), (0.026, -0.076), (0.012, -0.060),
        (0.006, -0.036), (0.004, -0.020)]
EXT = 0.088


def smooth_closed(pts, per=6):
    """closed Catmull-Rom through pts"""
    n = len(pts)
    out = []
    for i in range(n):
        p0, p1, p2, p3 = pts[(i - 1) % n], pts[i], pts[(i + 1) % n], pts[(i + 2) % n]
        for k in range(per):
            t = k / per
            t2, t3 = t * t, t * t * t
            out.append(tuple(0.5 * ((2 * p1[j]) + (-p0[j] + p2[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (-p0[j] + 3 * p1[j] - 3 * p2[j] + p3[j]) * t3) for j in range(2)))
    return out
