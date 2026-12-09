"""Model unit systems, physical dimensions and display units (mirrors units.js).

Curves are stored in SI. A dimension is a tuple of (mass, length, time) exponents;
None means "unknown units" (values are left as they are in the model).
"""
from __future__ import annotations

import re

# SI value of one model unit of mass, length, time
SYSTEMS = [
    ("kg-m-s", "kg · m · s  (N, Pa, J)", 1.0, 1.0, 1.0),
    ("ton-mm-s", "ton · mm · s  (N, MPa, mJ)", 1000.0, 1e-3, 1.0),
    ("kg-mm-ms", "kg · mm · ms  (kN, GPa, J)", 1.0, 1e-3, 1e-3),
    ("g-mm-ms", "g · mm · ms  (N, MPa, mJ)", 1e-3, 1e-3, 1e-3),
    ("kg-mm-s", "kg · mm · s  (mN, kPa, µJ)", 1.0, 1e-3, 1.0),
    ("lbf-in-s", "lbf·s²/in · in · s  (lbf, psi)", 175.126835, 0.0254, 1.0),
]
SYSTEM_LABEL = {k: lab for k, lab, *_ in SYSTEMS}

D = {
    "time": (0, 0, 1), "length": (0, 1, 0), "velocity": (0, 1, -1), "accel": (0, 1, -2),
    "force": (1, 1, -2), "energy": (1, 2, -2), "stress": (1, -1, -2), "mass": (1, 0, 0),
    "momentum": (1, 1, -1), "none": (0, 0, 0), "rate": (0, 0, -1), "angacc": (0, 0, -2),
    "power": (1, 2, -3), "stiffness": (1, 0, -2),
}
# first entry = default display unit
CATALOG = {
    "time": [("ms", 1e-3), ("s", 1.0), ("µs", 1e-6)],
    "length": [("mm", 1e-3), ("m", 1.0), ("cm", 1e-2), ("in", 0.0254)],
    "velocity": [("m/s", 1.0), ("mm/ms", 1.0), ("mm/s", 1e-3), ("km/h", 1 / 3.6), ("mph", 0.44704)],
    "accel": [("g", 9.80665), ("m/s²", 1.0), ("mm/ms²", 1e3), ("mm/s²", 1e-3)],
    "force": [("kN", 1e3), ("N", 1.0), ("MN", 1e6), ("lbf", 4.4482216)],
    "energy": [("kJ", 1e3), ("J", 1.0), ("mJ", 1e-3), ("N·mm", 1e-3), ("kN·mm", 1.0), ("kN·m", 1e3), ("lbf·in", 0.112984829)],
    "stress": [("MPa", 1e6), ("GPa", 1e9), ("kPa", 1e3), ("Pa", 1.0), ("psi", 6894.757)],
    "mass": [("kg", 1.0), ("t", 1e3), ("g", 1e-3), ("lb", 0.45359237)],
    "momentum": [("N·s", 1.0), ("kN·s", 1e3), ("kN·ms", 1.0)],
    "none": [("–", 1.0), ("%", 0.01)],
    "rate": [("rad/s", 1.0), ("rad/ms", 1e3)],
    "angacc": [("rad/s²", 1.0), ("rad/ms²", 1e6)],
    "power": [("kW", 1e3), ("W", 1.0), ("MW", 1e6)],
    "stiffness": [("kN/mm", 1e6), ("N/mm", 1e3), ("N/m", 1.0)],
}
QNAME = {"time": "Time", "length": "Displacement", "velocity": "Velocity", "accel": "Acceleration",
         "force": "Force", "energy": "Energy", "stress": "Stress", "mass": "Mass", "momentum": "Momentum",
         "none": "", "rate": "Angular velocity", "angacc": "Angular acceleration", "power": "Power",
         "stiffness": "Stiffness"}


def kind_of(dim):
    if dim is None:
        return None
    for k, v in D.items():
        if tuple(dim) == v:
            return k
    return None


def _sup(n: int) -> str:
    return str(n).translate(str.maketrans("-0123456789", "⁻⁰¹²³⁴⁵⁶⁷⁸⁹"))


def si_string(dim) -> str:
    parts = list(zip(("kg", "m", "s"), dim))
    num = "·".join(u + (_sup(e) if e > 1 else "") for u, e in parts if e > 0) or "1"
    den = "·".join(u + (_sup(-e) if e < -1 else "") for u, e in parts if e < 0)
    return f"{num}/{den}" if den else num


def units_for(dim) -> list[tuple[str, float]]:
    """Display units for a dimension: [(name, SI per unit), ...]."""
    if dim is None:
        return [("model units", 1.0)]
    k = kind_of(dim)
    return CATALOG[k] if k else [(si_string(dim), 1.0)]


def quantity(dim, hint=None) -> str:
    if hint is not None:
        return hint
    k = kind_of(dim)
    return QNAME[k] if k else ""


def to_si(system: str, dim) -> float:
    """SI value of one model unit of this dimension."""
    if dim is None:
        return 1.0
    _, _, m, l, t = next(s for s in SYSTEMS if s[0] == system)
    return m ** dim[0] * l ** dim[1] * t ** dim[2]


def add(a, b):
    return None if a is None or b is None else tuple(x + y for x, y in zip(a, b))


def sub(a, b):
    return None if a is None or b is None else tuple(x - y for x, y in zip(a, b))


def same(a, b) -> bool:
    return a is not None and b is not None and tuple(a) == tuple(b)


def guess(name: str):
    """(dimension, quantity name) guessed from an LS-DYNA binout variable name."""
    n = name.lower()

    def r(k, q=None):
        return D[k], QNAME[k] if q is None else q
    if n in ("time", "time_step") or n.endswith("_time"):
        return r("time", "Time step" if n == "time_step" else "Time")
    if re.search(r"(^|_)ratio($|_)|^nzc$|cycle|^ids?$|^nip$|^iop$|^mat$|^state$|^ts_", n):
        return r("none", "")
    if re.search(r"^r[xyz]_displacement$|rotation", n):
        return r("none", "Rotation")
    if re.fullmatch(r"r[xyz]_velocity", n):
        return r("rate")
    if re.fullmatch(r"r[xyz]_acceleration", n):
        return r("angacc")
    if "acceleration" in n:
        return r("accel")
    if "velocity" in n:
        return r("velocity")
    if "momentum" in n:
        return r("momentum")
    if "moment" in n:
        return r("energy", "Moment")
    if "energy" in n or "work" in n:
        return r("energy")
    if re.search(r"force|^f[xyz]$|^resultant$", n):
        return r("force")
    if re.search(r"^sig_|stress|pressure|^p$", n):
        return r("stress", "Pressure" if re.search(r"pressure|^p$", n) else "Stress")
    if re.search(r"^eps_|strain", n):
        return r("none", "Strain")
    if "mass" in n:
        return r("mass")
    if re.search(r"displacement|coordinate|^[xyz]$|deflection|elongation|length|gap", n):
        return r("length", "Coordinate" if re.search(r"coordinate|^[xyz]$", n) else "Displacement")
    if "volume" in n:
        return (0, 3, 0), "Volume"
    return None, ""
