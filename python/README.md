# BinView (Python)

> **Status:** the Python version has the binout reader, units, filters, math, insights, plotting and HTML reports
> of BinView 1.x, with the earlier light interface. The newer features (dark interface, PowerPoint export, d3plot viewer)
> are in the HTML app in [`../web`](../web) so far.

Self-contained reader, math engine and GUI for LS-DYNA `binout` files.
No CAE-specific libraries: the binout reader is written from the LSDA file
format and needs only **numpy**. The GUI adds **PySide6** and **matplotlib**.
Results match the HTML version number for number (see `../tests`).

## Install & run

```
pip install -r requirements.txt
python -m binview                      # then Open binout / Open folder
python -m binview path/to/binout       # binout0001… picked up automatically

# tests (sample from github.com/saudbinayed/binout)
BINOUT_SAMPLE=../sample/LS-DYNA-sample/binout python -m pytest -q tests
```

## GUI

- **Model units** per run (tree) and a default in the header; all curves are SI
  internally. Each axis has its own unit dropdown in the chart toolbar.
- **Insights** strip: energy ratio, hourglass, negative sliding energy, time
  step drop, mass scaling, erosion, energy absorbers, peak contact force.
  *Plot ▸* opens the evidence on a new page.
- **Two y axes**: different quantities go to the right axis automatically;
  the L/R button on each curve switches it.
- **F–d and energy**: cross-plot displacement (1st) and force (2nd), then
  *Integrate* it → Energy on the right axis.
- **Filters** (CFC presets, custom CFC, Butterworth, moving average) with
  automatic time units; **Math**; **Measure** (statistics, crush metrics).
- **Chart toolbar** next to the plot: title, X/Y/Y₂ units, legend, grid, time
  colour, axis labels, zoom, pan, fit, subplot layout, CSV, PNG.
- **Axes**: double-click an axis (or *Axes…*) to set its range and label; *Fit* resets.
- **Legend**: drag it anywhere; double-click it (or *Legend ↗*) to reset.
- **Line style**: click a curve's swatch for colour, solid/dashed/dotted/dash-dot and width.
- **Report**: project title, subtitle, author, supplier and customer logos (remembered),
  date/time stamp, PowerPoint template (theme colours, fonts, background, master
  logos and bands), Document or Slides layout with Present mode, and embedded
  attachments (HTML animations, GIF, MP4, images) — one HTML file.

Keys: F fit, G grid, L legend, T time colour, Del delete, Ctrl+S PNG, Ctrl+E CSV.

## Scripting

```python
from binview import Binout
from binview import curve as cm, units as U
from binview.curve import Curve
from binview.insights import insights

b = Binout("run/binout")
sys = "ton-mm-s"
t, v = b.curve("matsum", "y_rbvelocity", 4)
vel = Curve(t * U.to_si(sys, U.D["time"]), v * U.to_si(sys, U.D["velocity"]), ydim=U.D["velocity"])
stroke = cm.integrate(vel)                     # ydim → length
print(insights(b, sys))
```

## Layout

```
binview/reader.py    binout (LSDA) reader – stdlib + numpy
binview/units.py     unit systems, dimensions, display units
binview/curve.py     Curve + math + filters – numpy only
binview/insights.py  automatic model checks
binview/template.py  PowerPoint template reader (stdlib zipfile + xml)
binview/report.py    report renderer (document / slides)
binview/gui.py       PySide6 + matplotlib GUI
tests/               checks against the public sample binout
```

Test: `BINOUT_SAMPLE=path/to/LS-DYNA-sample/binout python tests/test_sample.py`
