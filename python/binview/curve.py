"""Curve object and post-processing math (mirrors core.js). Depends only on numpy.

Values are SI. xdim/ydim are (mass, length, time) exponents (None = unknown), xq/yq are
quantity names ("Force", "Energy"...), t is the time of each point (kept through
cross-plots so a curve can be coloured by time), axis is "y" or "y2".
"""
from __future__ import annotations

import csv as _csv
import re
from dataclasses import dataclass, field

import numpy as np

from . import units as U

_counter = [0]


def _next_id() -> int:
    _counter[0] += 1
    return _counter[0]


_KEEP = object()


@dataclass
class Curve:
    x: np.ndarray
    y: np.ndarray
    name: str = "curve"
    xdim: tuple | None = U.D["time"]
    ydim: tuple | None = None
    xq: str | None = None
    yq: str | None = None
    source: str = ""
    history: list = field(default_factory=list)
    t: np.ndarray | None = None
    axis: str | None = None
    uid: int = field(default_factory=_next_id)

    def __post_init__(self):
        x = np.asarray(self.x, dtype=float).ravel()
        y = np.asarray(self.y, dtype=float).ravel()
        if x.size != y.size:
            raise ValueError(f"x and y differ in length ({x.size} vs {y.size})")
        t = None if self.t is None else np.asarray(self.t, dtype=float).ravel()
        if t is not None and t.size != x.size:
            t = None
        ok = np.isfinite(x) & np.isfinite(y)
        self.x, self.y = x[ok], y[ok]
        self.t = None if t is None else t[ok]
        if self.xq is None:
            self.xq = U.quantity(self.xdim)
        if self.yq is None:
            self.yq = U.quantity(self.ydim)

    def derive(self, x, y, op: str, name=None, xdim=_KEEP, ydim=_KEEP, t=_KEEP) -> "Curve":
        x = np.asarray(x, dtype=float)
        if t is _KEEP:
            t = self.t if (self.t is not None and x.size == self.x.size) else None
        return Curve(x, y, name=name or f"{op}({self.name})",
                     xdim=self.xdim if xdim is _KEEP else xdim, ydim=self.ydim if ydim is _KEEP else ydim,
                     xq=self.xq if xdim is _KEEP else None, yq=self.yq if ydim is _KEEP else None,
                     source=self.source, history=self.history + [op], t=t)

    def __len__(self):
        return self.x.size


# --------------------------------------------------------------- helpers
def _is_time(c: Curve) -> bool:
    return c.xdim is None or U.same(c.xdim, U.D["time"])


def _common_x(curves: list[Curve]) -> np.ndarray:
    lo = max(c.x.min() for c in curves)
    hi = min(c.x.max() for c in curves)
    if hi < lo:
        raise ValueError("curves do not overlap in x")
    return np.unique(np.concatenate([c.x[(c.x >= lo) & (c.x <= hi)] for c in curves]))


def _interp(c: Curve, xs: np.ndarray) -> np.ndarray:
    order = np.argsort(c.x, kind="stable")
    return np.interp(xs, c.x[order], c.y[order])


def resample(c: Curve, dt: float | None = None) -> Curve:
    if dt is None or dt <= 0:
        d = np.diff(c.x)
        d = d[d > 0]
        if d.size == 0:
            return c
        dt = float(np.median(d))
    n = int(np.floor((c.x[-1] - c.x[0]) / dt + 1e-9)) + 1
    xs = c.x[0] + dt * np.arange(n)
    return c.derive(xs, _interp(c, xs), "resample", name=c.name, t=xs if _is_time(c) else None)


# --------------------------------------------------------------- filters
def _biquad(x: np.ndarray, a0, a1, a2, b1, b2) -> np.ndarray:
    y = np.empty_like(x)
    y[0], y[1] = x[0], x[1]
    for i in range(2, x.size):
        y[i] = a0 * x[i] + a1 * x[i - 1] + a2 * x[i - 2] + b1 * y[i - 1] + b2 * y[i - 2]
    return y


def _filt2(c: Curve, f0: float, label: str) -> Curve:
    """Phaseless 2-pole Butterworth (forward + backward), single-pass corner f0 [Hz].
    Time is SI seconds, so no unit setting is needed."""
    if not _is_time(c):
        raise ValueError("filters need time on the x axis (not a cross-plot)")
    u = resample(c)
    if u.x.size < 4:
        return c
    T = u.x[1] - u.x[0]
    if not f0 * T < 0.5:
        raise ValueError(f"sampling too coarse for this filter (fs = {1 / T:.3g} Hz)")
    wa = np.tan(np.pi * f0 * T)
    den = 1 + np.sqrt(2) * wa + wa ** 2
    a0 = wa ** 2 / den
    a1, a2 = 2 * a0, a0
    b1 = -2 * (wa ** 2 - 1) / den
    b2 = (-1 + np.sqrt(2) * wa - wa ** 2) / den
    y = u.y
    n = min(y.size - 1, max(10, int(0.01 / max(T, 1e-12))))
    ext = np.concatenate([2 * y[0] - y[n:0:-1], y, 2 * y[-1] - y[-2:-n - 2:-1]])
    f = _biquad(ext, a0, a1, a2, b1, b2)
    f = _biquad(f[::-1], a0, a1, a2, b1, b2)[::-1]
    return c.derive(u.x, f[n:n + y.size], label, t=u.x)


def cfc(c: Curve, cfc_class: float = 60) -> Curve:
    """SAE J211-1 channel frequency class filter (time read from the curve's units)."""
    return _filt2(c, 2.0775 * cfc_class, f"CFC{cfc_class:g}")


def butterworth(c: Curve, fc: float) -> Curve:
    """Phaseless Butterworth low-pass, −3 dB at fc [Hz]."""
    return _filt2(c, fc / 0.80225, f"LP{fc:g}Hz")


def moving_average(c: Curve, window: int = 5) -> Curve:
    window = max(1, int(window))
    pad = window // 2
    ext = np.concatenate([np.full(pad, c.y[0]), c.y, np.full(window - 1 - pad, c.y[-1])])
    return c.derive(c.x, np.convolve(ext, np.ones(window) / window, mode="valid"), f"avg{window}")


# ---------------------------------------------------------- calculus etc.
def differentiate(c: Curve) -> Curve:
    return c.derive(c.x, np.gradient(c.y, c.x), "d/dx", ydim=U.sub(c.ydim, c.xdim))


def integrate(c: Curve, initial: float = 0.0) -> Curve:
    dy = 0.5 * (c.y[1:] + c.y[:-1]) * np.diff(c.x)
    return c.derive(c.x, initial + np.concatenate([[0.0], np.cumsum(dy)]), "∫dx", ydim=U.add(c.ydim, c.xdim))


def scale(c: Curve, sx: float = 1.0, sy: float = 1.0) -> Curve:
    return c.derive(c.x * sx, c.y * sy, f"scale[{sx:g},{sy:g}]")


def offset(c: Curve, dx: float = 0.0, dy: float = 0.0) -> Curve:
    return c.derive(c.x + dx, c.y + dy, "offset")


def zero_start(c: Curve) -> Curve:
    return c.derive(c.x, c.y - c.y[0], "zero")


def absolute(c: Curve) -> Curve:
    return c.derive(c.x, np.abs(c.y), "abs")


def negate(c: Curve) -> Curve:
    return c.derive(c.x, -c.y, "neg")


def window(c: Curve, xmin: float, xmax: float) -> Curve:
    k = (c.x >= xmin) & (c.x <= xmax)
    return c.derive(c.x[k], c.y[k], "clip", t=None if c.t is None else c.t[k])


# ------------------------------------------------------- multi-curve ops
def combine(curves: list[Curve], op: str) -> Curve:
    """op in: add, sub, mul, div, resultant, average, max, min."""
    xs = _common_x(curves)
    Y = np.vstack([_interp(c, xs) for c in curves])
    with np.errstate(divide="ignore", invalid="ignore"):
        y = {"add": lambda: Y.sum(0), "sub": lambda: Y[0] - Y[1:].sum(0), "mul": lambda: Y.prod(0),
             "div": lambda: Y[0] / Y[1:].prod(0), "resultant": lambda: np.sqrt((Y ** 2).sum(0)),
             "average": lambda: Y.mean(0), "max": lambda: Y.max(0), "min": lambda: Y.min(0)}[op]()
    ydim, yq = curves[0].ydim, curves[0].yq
    if op == "mul":
        for c in curves[1:]:
            ydim = U.add(ydim, c.ydim)
        yq = None
    elif op == "div":
        for c in curves[1:]:
            ydim = U.sub(ydim, c.ydim)
        yq = None
    names = ", ".join(c.name for c in curves) if len(curves) <= 3 else f"{len(curves)} curves"
    return Curve(xs, y, name=f"{op}({names})", xdim=curves[0].xdim, xq=curves[0].xq, ydim=ydim, yq=yq,
                 history=[op], t=xs if _is_time(curves[0]) else None)


def crossplot(cx: Curve, cy: Curve) -> Curve:
    """cx's values on x, cy's values on y (matched on common time); keeps time."""
    ts = _common_x([cx, cy])
    return Curve(_interp(cx, ts), _interp(cy, ts), name=f"{cy.name} vs {cx.name}",
                 xdim=cx.ydim, ydim=cy.ydim, xq=cx.yq, yq=cy.yq, history=["crossplot"], t=ts)


# -------------------------------------------------------------- metrics
def stats(c: Curve) -> dict:
    i_max, i_min = int(np.argmax(c.y)), int(np.argmin(c.y))
    span = float(np.ptp(c.x)) if c.x.size else 0.0
    area = float(np.trapezoid(c.y, c.x)) if c.x.size > 1 else 0.0
    sq = abs(float(np.trapezoid(c.y ** 2, c.x))) if c.x.size > 1 else 0.0
    return {"points": int(c.x.size), "x range": (float(c.x[0]), float(c.x[-1])),
            "max": (float(c.y[i_max]), float(c.x[i_max])), "min": (float(c.y[i_min]), float(c.x[i_min])),
            "final": float(c.y[-1]), "area (∫y dx)": area,
            "mean (area/span)": area / span if span else float("nan"),
            "rms": float(np.sqrt(sq / span)) if span else float("nan")}


def crush_metrics(force_vs_disp: Curve, stroke: float | None = None) -> dict:
    """Loading phase = start .. max displacement (or first point reaching `stroke`)."""
    c = force_vs_disp
    i_end = int(np.argmax(c.x))
    if stroke is not None:
        hit = np.where(c.x >= stroke)[0]
        i_end = int(hit[0]) if hit.size else i_end
    x, y = c.x[:i_end + 1], c.y[:i_end + 1]
    energy = float(np.trapezoid(y, x)) if x.size > 1 else 0.0
    disp = float(x[-1] - x[0])
    peak = float(np.max(np.abs(y)))
    mcf = energy / disp if disp else float("nan")
    return {"max displacement (loading)": disp, "energy absorbed (loading)": energy,
            "net energy (whole curve)": float(np.trapezoid(c.y, c.x)), "peak force": peak,
            "mean crush force": mcf, "crush force efficiency (MCF/peak)": mcf / peak if peak else float("nan")}


def value_at(c: Curve, x: float) -> float:
    return float(_interp(c, np.array([x]))[0])


# ------------------------------------------------------------------ CSV
def to_csv(curves: list[Curve], path: str, units=None):
    """units(c) -> {"x": (name, SI per unit), "y": (...)}; default: first display unit."""
    us = [units(c) if units else {"x": U.units_for(c.xdim)[0], "y": U.units_for(c.ydim)[0]} for c in curves]
    n = max(len(c) for c in curves)
    cols, header = [], []
    for c, u in zip(curves, us):
        for arr, q, (un, sc) in ((c.x, c.xq or "x", u["x"]), (c.y, c.yq or "y", u["y"])):
            col = np.full(n, np.nan)
            col[:arr.size] = arr / sc
            cols.append(col)
            header.append('"' + f"{c.name} {q} [{un}]".replace('"', "'") + '"')
    with open(path, "w", encoding="utf-8") as f:
        f.write(",".join(header) + "\n")
        for row in np.column_stack(cols):
            f.write(",".join("" if np.isnan(v) else f"{v:.9g}" for v in row) + "\n")


def _parse_unit(h: str):
    m = re.search(r"\[([^\]]+)\]\s*\"?\s*$", h)
    if m:
        for k, dim in U.D.items():
            for nm, sc in U.units_for(dim):
                if nm == m.group(1).strip():
                    return dim, sc
    return None, 1.0


def from_csv(path: str) -> list[Curve]:
    with open(path, newline="", encoding="utf-8-sig") as f:
        rows = [r for r in _csv.reader(f) if r]
    header, body = rows[0], rows[1:]
    try:
        [float(v) for v in header if v.strip()]
        header, body = [f"c{i}" for i in range(len(rows[0]))], rows
    except ValueError:
        pass
    data = np.array([[float(v) if v.strip() else np.nan for v in r] for r in body])
    out = []
    for j in range(0, data.shape[1] - 1, 2):
        (xd, xs), (yd, ys) = _parse_unit(header[j]), _parse_unit(header[j + 1])
        name = re.sub(r"\s*\[[^\]]*\]\s*$", "", header[j + 1].strip('"'))
        out.append(Curve(data[:, j] * xs, data[:, j + 1] * ys, name=name, xdim=xd, ydim=yd, source=f"csv:{path}"))
    return out
