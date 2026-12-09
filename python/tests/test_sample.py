"""Checks against the sample binout from github.com/saudbinayed/binout (kg-m-s model).

Run:  python -m pytest tests   (or: python tests/test_sample.py)
Set BINOUT_SAMPLE to the sample path if it is not at the default location.
"""
import os
import sys
import tempfile

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from binview import Binout  # noqa: E402
from binview import curve as cm  # noqa: E402
from binview import units as U  # noqa: E402
from binview.curve import Curve  # noqa: E402
from binview.insights import insights  # noqa: E402

SAMPLE = os.environ.get("BINOUT_SAMPLE", "binout/LS-DYNA-sample/binout")


def _b():
    return Binout(SAMPLE)


def _gain(fn, f, t=np.arange(0, 2, 1e-4)):
    y = np.sin(2 * np.pi * f * t)
    out = fn(Curve(t, y, ydim=U.D["force"])).y
    return 20 * np.log10(np.std(out[5000:15000]) / np.std(y[5000:15000]))


def test_branches():
    assert _b().branches() == ["elout/shell", "glstat", "matsum", "ncforc/master_1", "ncforc/slave_1", "nodout"]


def test_initial_kinetic_energy():
    b = _b()
    assert abs(b.read("glstat", "kinetic_energy")[0, 0] - 0.5 * 157.0 * 100 ** 2) < 1.0
    assert b.curve("matsum", "y_rbvelocity", 4)[1][0] == -100.0


def test_contact_impulse_equals_momentum_change():
    b = _b()
    t = b.time("ncforc/master_1")
    impulse = np.trapezoid(np.nansum(b.read("ncforc/master_1", "y_force"), axis=1), t)
    _, v = b.curve("matsum", "y_rbvelocity", 4)
    assert abs(impulse - 157.0 * (v[-1] - v[0])) / impulse < 1e-5


def test_units():
    assert U.to_si("ton-mm-s", U.D["energy"]) == 1e-3
    assert U.to_si("kg-mm-ms", U.D["force"]) == 1e3
    assert abs(U.to_si("ton-mm-s", U.D["stress"]) - 1e6) < 1e-6
    for name, kind in (("x_force", "force"), ("internal_energy", "energy"), ("sig_xx", "stress"),
                       ("y_displacement", "length"), ("energy_ratio", "none"), ("x_acceleration", "accel")):
        assert U.same(U.guess(name)[0], U.D[kind]), name


def test_filters():
    assert abs(_gain(lambda c: cm.cfc(c, 60), 100) + 3.0) < 0.1
    assert abs(_gain(lambda c: cm.cfc(c, 180), 300) + 3.0) < 0.1
    assert abs(_gain(lambda c: cm.butterworth(c, 250), 250) + 3.0) < 0.1
    # a kg-mm-ms model: time converted to SI first, so the corner is unchanged
    t_ms = np.arange(0, 2000, 0.1)
    sig = np.sin(2 * np.pi * 100 * t_ms * 1e-3)
    c = Curve(t_ms * U.to_si("kg-mm-ms", U.D["time"]), sig, ydim=U.D["force"])
    out = cm.cfc(c, 60).y
    assert abs(20 * np.log10(np.std(out[5000:15000]) / np.std(sig[5000:15000])) + 3.0) < 0.1


def test_force_displacement_energy():
    b = _b()
    tm, v = b.curve("matsum", "y_rbvelocity", 4)
    stroke = cm.negate(cm.integrate(Curve(tm, v, ydim=U.D["velocity"])))
    assert U.same(stroke.ydim, U.D["length"])
    t = b.time("ncforc/slave_1")
    force = cm.absolute(Curve(t, np.nansum(b.read("ncforc/slave_1", "y_force"), axis=1), ydim=U.D["force"]))
    fd = cm.crossplot(stroke, force)
    assert U.same(fd.xdim, U.D["length"]) and U.same(fd.ydim, U.D["force"]) and fd.t is not None
    ed = cm.integrate(fd)
    assert U.same(ed.ydim, U.D["energy"]) and ed.yq == "Energy"
    m = cm.crush_metrics(fd)
    assert abs(m["energy absorbed (loading)"] - 818853.80) < 1
    assert abs(ed.y[int(np.argmax(fd.x))] - m["energy absorbed (loading)"]) < 1
    try:
        cm.cfc(fd, 60)
        raise AssertionError("filter should refuse a cross-plot")
    except ValueError:
        pass


def test_csv_units_roundtrip():
    t = np.linspace(0, 0.01, 101)
    c = Curve(t, 1e4 * np.sin(300 * t), ydim=U.D["force"], name="F")
    with tempfile.TemporaryDirectory() as d:
        p = os.path.join(d, "c.csv")
        cm.to_csv([c], p, units=lambda k: {"x": ("ms", 1e-3), "y": ("kN", 1e3)})
        assert "[kN]" in open(p, encoding="utf-8").readline()
        back = cm.from_csv(p)[0]
    assert U.same(back.ydim, U.D["force"]) and np.allclose(back.y, c.y, rtol=1e-8)


def test_insights():
    cards = {c["title"]: c for c in insights(_b(), "kg-m-s")}
    assert cards["Energy ratio"]["level"] == "ok"
    for k in ("Hourglass energy", "Sliding interface energy", "Time step", "Energy absorbers"):
        assert k in cards


def test_report_render():
    from binview.report import render
    base = {"project": {"title": "Test & Co", "author": "Pradeep", "subtitle": "x"}, "generated": "today",
            "pages": [{"title": "P1", "img": "data:image/png;base64,", "rows": []}], "runs": [], "notes": "n",
            "attachments": [{"kind": "html", "title": "anim", "data": "<p>\"hi\" & bye</p>"}],
            "include": {"checks": True, "notes": True}, "runsLine": ""}
    doc = render({**base, "layout": "doc", "template": None})
    sl = render({**base, "layout": "slides", "template": {"aspect": 4 / 3, "colors": {"accent1": "#123456"}, "fonts": {},
                                                          "bg": None, "pics": [], "bars": [{"x": 0, "y": 95, "w": 100, "h": 5, "color": "#123456"}]}})
    assert "Prepared by <b>Pradeep</b>" in doc and "Test &amp; Co" in doc and 'srcdoc="<p>&quot;hi&quot; &amp; bye</p>"' in doc
    assert sl.count('class="slide') == 4 and "#123456" in sl and "bottom:5%" in sl


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok ", name)
