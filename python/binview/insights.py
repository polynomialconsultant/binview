"""Automatic model checks on a binout (mirrors BV.insights in core.js)."""
from __future__ import annotations

import numpy as np

from . import units as U
from .reader import Binout, BinoutError


def _fmt_e(j):
    return f"{j / 1e3:.3g} kJ" if abs(j) >= 1e3 else f"{j:.3g} J"


def _fmt_f(n):
    return f"{n / 1e3:.3g} kN" if abs(n) >= 1e3 else f"{n:.3g} N"


def _fmt_t(s):
    return f"{s * 1e3:.3g} ms" if s >= 1e-3 else f"{s * 1e6:.3g} µs"


def _pct(v):
    return f"{100 * v:.1f} %" if v < 0.1 else f"{100 * v:.0f} %"


def _lvl(v, warn, bad):
    return "bad" if v >= bad else "warn" if v >= warn else "ok"


def insights(b: Binout, system: str) -> list[dict]:
    """Cards: {level: ok|warn|bad|info, title, value, detail, plot: {branch, comps, ids}}."""
    cards, br = [], set(b.branches())

    def S(kind):
        return U.to_si(system, U.D[kind])

    def col(path, name):
        try:
            return b.read(path, name)[:, 0] if name in b.components(path) else None
        except BinoutError:
            return None

    if "glstat" in br:
        g = "glstat"
        comps = b.components(g)
        te, ie, hg, si = (col(g, n) for n in ("total_energy", "internal_energy", "hourglass_energy", "sliding_interface_energy"))
        cards.append({"level": "info", "title": "Energy balance",
                      "value": f"total {_fmt_e(np.nanmax(te) * S('energy'))}" if te is not None else "",
                      "detail": "Kinetic, internal, hourglass, sliding and total energy on one page.",
                      "plot": {"branch": g, "comps": [c for c in ("kinetic_energy", "internal_energy", "hourglass_energy",
                                                                   "sliding_interface_energy", "total_energy", "external_work") if c in comps]}})
        er = col(g, "energy_ratio")
        if er is not None:
            v = er[er > 0]
            lo, hi = float(v.min()), float(v.max())
            dev = max(abs(1 - lo), abs(hi - 1))
            cards.append({"level": _lvl(dev, 0.05, 0.10), "title": "Energy ratio", "value": f"{lo:.3f} – {hi:.3f}",
                          "detail": "Within 1 ± 5 %: energy is conserved." if dev < 0.05 else
                          "Outside 1 ± 5 %: check contacts, hourglass control and added mass.",
                          "plot": {"branch": g, "comps": ["energy_ratio"]}})
        if hg is not None and ie is not None:
            r = float(np.nanmax(hg) / max(np.nanmax(ie), 1e-30))
            cards.append({"level": _lvl(r, 0.05, 0.10), "title": "Hourglass energy", "value": f"{_pct(r)} of internal",
                          "detail": "Below the usual 5–10 % limit." if r < 0.05 else
                          "Between 5 and 10 % of internal energy: review hourglass control." if r < 0.10 else
                          "Above 10 % of internal energy: results may be unreliable.",
                          "plot": {"branch": g, "comps": ["hourglass_energy", "internal_energy"]}})
        if si is not None and te is not None:
            neg = -min(0.0, float(np.nanmin(si)))
            r = neg / max(float(np.nanmax(te)), 1e-30)
            cards.append({"level": _lvl(r, 0.01, 0.05), "title": "Sliding interface energy",
                          "value": f"min {_pct(-r)} of total" if neg else "no negative energy",
                          "detail": "Negative contact energy is negligible." if r < 0.01 else
                          "Large negative sliding energy points to initial penetrations or contact instability.",
                          "plot": {"branch": g, "comps": ["sliding_interface_energy", "total_energy"]}})
        ts = col(g, "time_step")
        if ts is not None:
            pos = ts[ts > 0]
            if pos.size > 1:
                t0, mn = float(pos[0]), float(pos.min())
                drop = 1 - mn / t0
                where = ""
                tp, tel = col(g, "ts_part"), col(g, "ts_element")
                if tp is not None or tel is not None:
                    k = int(np.where(ts == mn)[0][0])
                    where = " (min at" + (f" element {tel[k]:g}" if tel is not None else "") + (f" part {tp[k]:g}" if tp is not None else "") + ")"
                cards.append({"level": _lvl(drop, 0.3, 0.6), "title": "Time step", "value": f"−{_pct(drop)} from start",
                              "detail": f"Initial {_fmt_t(t0 * S('time'))}, minimum {_fmt_t(mn * S('time'))}{where}.",
                              "plot": {"branch": g, "comps": ["time_step"]}})
        pm, am = col(g, "percentage_increase"), col(g, "added_mass")
        if pm is not None and np.nanmax(pm) > 0:
            v = float(np.nanmax(pm)) / 100
            cards.append({"level": _lvl(v, 0.01, 0.05), "title": "Mass scaling", "value": f"+{_pct(v)} mass",
                          "detail": "Added mass from mass scaling.", "plot": {"branch": g, "comps": ["percentage_increase"]}})
        elif am is not None and np.nanmax(am) > 0:
            cards.append({"level": "warn", "title": "Mass scaling", "value": f"{np.nanmax(am) * S('mass'):.3g} kg added",
                          "detail": "Added mass reported by glstat.", "plot": {"branch": g, "comps": ["added_mass"]}})
        eie, eke = col(g, "eroded_internal_energy"), col(g, "eroded_kinetic_energy")
        ero = (np.nanmax(eie) if eie is not None else 0) + (np.nanmax(eke) if eke is not None else 0)
        if ero > 0:
            cards.append({"level": "info", "title": "Element erosion", "value": f"{_fmt_e(ero * S('energy'))} eroded",
                          "detail": "Energy removed with deleted elements.",
                          "plot": {"branch": g, "comps": [c for c in ("eroded_internal_energy", "eroded_kinetic_energy") if c in comps]}})

    if "matsum" in br and "internal_energy" in b.components("matsum"):
        A = b.read("matsum", "internal_energy")
        labels, names = b.column_labels("matsum", "internal_energy"), b.entity_names("matsum")
        peaks = sorted(((lab, float(np.nanmax(A[:, j]))) for j, lab in enumerate(labels)), key=lambda p: -p[1])
        tot = sum(max(0.0, m) for _, m in peaks)
        if peaks and tot > 0:
            top = peaks[:3]
            desc = ", ".join(f"{lab}{f' ({names[int(lab)]})' if names.get(int(lab)) else ''} {_fmt_e(m * S('energy'))}" for lab, m in top)
            cards.append({"level": "info", "title": "Energy absorbers", "value": f"part {top[0][0]}: {_pct(top[0][1] / tot)}",
                          "detail": "Peak internal energy by part: " + desc,
                          "plot": {"branch": "matsum", "comps": ["internal_energy"], "ids": [lab for lab, _ in top]}})

    if "rcforc" in br and "x_force" in b.components("rcforc"):
        X, Y, Z = (b.read("rcforc", c) for c in ("x_force", "y_force", "z_force"))
        R = np.sqrt(np.nan_to_num(X) ** 2 + np.nan_to_num(Y) ** 2 + np.nan_to_num(Z) ** 2)
        j = int(np.argmax(R.max(axis=0)))
        lab = b.column_labels("rcforc", "x_force")[j]
        cards.append({"level": "info", "title": "Peak contact force", "value": _fmt_f(float(R[:, j].max()) * S("force")),
                      "detail": f"Largest resultant contact force, interface {lab}.",
                      "plot": {"branch": "rcforc", "comps": ["x_force", "y_force", "z_force"], "ids": [lab]}})
    return cards
