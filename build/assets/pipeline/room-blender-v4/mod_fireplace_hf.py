"""mod_fireplace_hf.py - pure numpy height-field / stroke tools (no bpy), shared by the carving designs."""
import math
import numpy as np

TAU = math.tau


def arc_pts(cx, cz, r, a0, a1, n):
    t = np.linspace(a0, a1, n)
    return np.stack([cx + r * np.cos(t), cz + r * np.sin(t)], 1)


# ------------------------------------------------------------------------------------------ height fields
def lit_preview(H, light=(-0.5, 0.6, 0.62), scale=1.0):
    """Quick shaded image (uint8) of a height field H (rows = z up) for design iteration."""
    gy, gx = np.gradient(H * scale)
    n = np.stack([-gx, -gy, np.ones_like(H)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    l = np.array(light) / np.linalg.norm(light)
    d = np.clip((n * l).sum(-1), 0, 1)
    return (np.flipud(d) * 255).astype(np.uint8)


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


class Stroke:
    """A thick curved stroke: polyline pts (m,2) in panel metres, width w(t) and height h(t) given as (t, value) key lists
    (t = 0..1 along the polyline arc length), cross-section 'prof'."""

    def __init__(self, pts, w, h, prof="round", power=0.6):
        self.pts = np.asarray(pts, float)
        self.w = np.asarray(w if hasattr(w, "__len__") else [(0, w), (1, w)], float)
        self.h = np.asarray(h if hasattr(h, "__len__") else [(0, h), (1, h)], float)
        self.prof = prof
        self.power = power


def _prof(q, kind, power):
    q = np.clip(q, 0.0, 1.0)
    if kind == "round":
        return np.power(np.maximum(1.0 - q * q, 0.0), power)
    if kind == "ridge":
        return 1.0 - q
    if kind == "flat":
        return smoothstep(1.0, 0.72, q)
    if kind == "soft":
        t = 1.0 - q
        return t * t * (3 - 2 * t)
    raise ValueError(kind)


def stroke_field(X, Z, strokes):
    """Evaluate max over strokes of their height at grid coordinates X, Z (same shape).  Returns H >= 0 (metres)."""
    H = np.zeros_like(X)
    for s in strokes:
        pts = s.pts
        seg = pts[1:] - pts[:-1]
        seglen = np.linalg.norm(seg, axis=1)
        cum = np.concatenate([[0], np.cumsum(seglen)])
        total = cum[-1]
        # bounding box prune
        wmax = s.w[:, 1].max()
        mn = pts.min(0) - wmax
        mx = pts.max(0) + wmax
        sel = (X >= mn[0]) & (X <= mx[0]) & (Z >= mn[1]) & (Z <= mx[1])
        if not sel.any():
            continue
        xs, zs = X[sel], Z[sel]
        bd = np.full(xs.shape, 1e9)
        bt = np.zeros(xs.shape)
        for i in range(len(seg)):
            a = pts[i]
            ab = seg[i]
            L2 = max(float(ab @ ab), 1e-12)
            t = np.clip(((xs - a[0]) * ab[0] + (zs - a[1]) * ab[1]) / L2, 0, 1)
            d = np.hypot(xs - (a[0] + t * ab[0]), zs - (a[1] + t * ab[1]))
            upd = d < bd
            bd = np.where(upd, d, bd)
            bt = np.where(upd, (cum[i] + t * seglen[i]) / max(total, 1e-12), bt)
        w = np.interp(bt, s.w[:, 0], s.w[:, 1])
        h = np.interp(bt, s.h[:, 0], s.h[:, 1])
        q = bd / np.maximum(w, 1e-9)
        hh = h * _prof(q, s.prof, s.power) * (q < 1.0)
        H[sel] = np.maximum(H[sel], hh)
    return H


def bez(p0, p1, p2, p3, n=24):
    t = np.linspace(0, 1, n)[:, None]
    p0, p1, p2, p3 = [np.asarray(p, float) for p in (p0, p1, p2, p3)]
    return (1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 + 3 * (1 - t) * t ** 2 * p2 + t ** 3 * p3


def spiral(cx, cz, r0, r1, a0, a1, n=40):
    t = np.linspace(0, 1, n)
    r = r0 + (r1 - r0) * t
    a = a0 + (a1 - a0) * t
    return np.stack([cx + r * np.cos(a), cz + r * np.sin(a)], 1)


def mirror_pts(pts, axis_x=0.0):
    p = np.array(pts, float)
    p[:, 0] = 2 * axis_x - p[:, 0]
    return p
