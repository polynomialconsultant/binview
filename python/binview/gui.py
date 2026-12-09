"""
BinView GUI - browse, plot and post-process LS-DYNA binout files.

Requires: PySide6, matplotlib, numpy.
Run:      python -m binview [path/to/binout ...]
"""
from __future__ import annotations

import base64
import datetime as _dt
import html as _html
import io
import json
import os
import re
import sys

import numpy as np
from PySide6.QtCore import QSettings, QSize, Qt
from PySide6.QtGui import QAction, QColor, QFont, QKeySequence
from PySide6.QtWidgets import (
    QAbstractItemView, QApplication, QCheckBox, QColorDialog, QComboBox, QDialog, QFileDialog, QFormLayout, QRadioButton,
    QFrame, QGridLayout, QHBoxLayout, QInputDialog, QLabel, QLineEdit, QListWidget, QListWidgetItem,
    QMainWindow, QMessageBox, QPlainTextEdit, QProgressBar, QPushButton, QScrollArea, QSizePolicy,
    QSplitter, QStackedWidget, QTabBar, QTreeWidget, QTreeWidgetItem, QVBoxLayout, QWidget,
)
import matplotlib
matplotlib.use("QtAgg")
from matplotlib.backends.backend_qtagg import FigureCanvasQTAgg, NavigationToolbar2QT
from matplotlib.collections import LineCollection
from matplotlib.figure import Figure

from . import curve as cm
from . import units as U
from .curve import Curve
from .insights import insights
from .report import render as render_report
from .template import parse_pptx
from .reader import Binout, BinoutError

GREEN, GREEN_D, GREEN_DD, BLUE, VIOLET, AMBER, RED, INK = "#8cbd22", "#6a9a12", "#4a6e0b", "#00a6e6", "#7c5cff", "#f59f00", "#e03131", "#1d1d1b"
PALETTE = ["#6a9a12", "#0090c8", "#d9480f", "#7c3aed", "#c2255c", "#0f766e", "#b08800", "#1d1d1b", "#e8590c", "#5c7cfa"]
LAYOUTS = {"1": (1, 1), "1x2": (1, 2), "2x1": (2, 1), "2x2": (2, 2)}
MPL_DASH = {"solid": "-", "dash": (0, (6, 3)), "dot": (0, (1, 2.5)), "dashdot": (0, (7, 3, 1.5, 3))}
SKIP = {"time", "ids", "cycle", "nip", "iop", "state", "mat", "legend_ids"}

matplotlib.rcParams.update({
    "font.size": 9, "axes.titlesize": 11, "axes.titleweight": "bold", "legend.fontsize": 8,
    "axes.formatter.limits": (-3, 4), "axes.formatter.use_mathtext": True,
    "axes.edgecolor": "#c4c9cf", "axes.labelcolor": INK, "xtick.color": "#6b7280", "ytick.color": "#6b7280",
    "grid.color": "#1d1d1b", "grid.alpha": 0.08, "font.family": "sans-serif",
    "font.sans-serif": ["Segoe UI", "Arial", "DejaVu Sans"],
})

# operation -> (kind, [(param, default)], help)
MATH = {
    "Integrate": ("single", [("initial value", "0")], "cumulative trapezoid; units follow (F·dx → energy)"),
    "Differentiate": ("single", [], "dy/dx; units follow"),
    "Scale": ("single", [("x factor", "1"), ("y factor", "1")], "dimensionless factors (use axis units for unit changes)"),
    "Offset (display units)": ("single", [("dx", "0"), ("dy", "0")], "in the units shown on the axes"),
    "Zero at start": ("single", [], "subtract first y value"),
    "Absolute value": ("single", [], ""),
    "Negate": ("single", [], ""),
    "Clip x range (display units)": ("single", [("x min", "0"), ("x max", "1")], "in the x-axis units"),
    "Resample (uniform)": ("single", [], "median spacing"),
    "Add": ("multi", [], "sum of selected curves"),
    "Subtract": ("multi", [], "first selected minus the others"),
    "Multiply": ("multi", [], "units multiply"),
    "Divide": ("multi", [], "first ÷ the others; units divide"),
    "Resultant √(Σy²)": ("multi", [], "e.g. x, y, z components"),
    "Average": ("multi", [], ""),
    "Envelope max": ("multi", [], ""),
    "Envelope min": ("multi", [], ""),
    "Cross-plot (1st = x, 2nd = y)": ("pair", [], "e.g. displacement (x) vs force (y); keeps time for colour"),
}
MULTI = {"Add": "add", "Subtract": "sub", "Multiply": "mul", "Divide": "div", "Resultant √(Σy²)": "resultant",
         "Average": "average", "Envelope max": "max", "Envelope min": "min"}

QSS = f"""
* {{ font-family: "Segoe UI", "Inter", "DejaVu Sans", sans-serif; font-size: 9.5pt; color: {INK}; }}
QMainWindow, QWidget#central {{ background: #ffffff; }}
QWidget#side {{ background: #f6f8f3; }}
QFrame#header {{ background: #ffffff; border-bottom: 3px solid {GREEN}; }}
QLabel#logo {{ background: qlineargradient(x1:0,y1:0,x2:1,y2:1, stop:0 {GREEN}, stop:1 {GREEN_D}); color: white; border-radius: 8px; font-weight: 800; font-size: 13pt; }}
QLabel#brand {{ font-size: 13pt; font-weight: 700; }}
QLabel.mute, QLabel#mute {{ color: #6b7280; }}
QLabel#h3 {{ color: #6b7280; font-size: 8pt; font-weight: 700; letter-spacing: 1px; }}
QLabel#hint {{ color: {GREEN_DD}; font-size: 8.5pt; }}
QLineEdit, QComboBox, QPlainTextEdit, QListWidget, QTreeWidget {{ background: white; border: 1px solid #e4e8de; border-radius: 8px; padding: 4px 6px; }}
QLineEdit:focus, QComboBox:focus {{ border: 1px solid {GREEN}; }}
QListWidget::item:selected, QTreeWidget::item:selected {{ background: #eef6dc; color: {GREEN_DD}; }}
QTreeWidget::item {{ padding: 2px; }}
QPlainTextEdit#out {{ background: #f6f8f3; font-family: Consolas, "DejaVu Sans Mono", monospace; font-size: 8.5pt; }}
QPushButton {{ border-radius: 8px; padding: 5px 12px; font-weight: 600; border: 1px solid #dfe3d8;
  background: qlineargradient(x1:0,y1:0,x2:0,y2:1, stop:0 #ffffff, stop:1 #f2f4ee); }}
QPushButton:hover {{ border-color: {GREEN}; }}
QPushButton:pressed {{ background: #e9eee0; }}
QPushButton[kind="green"] {{ background: qlineargradient(x1:0,y1:0,x2:0,y2:1, stop:0 #a2d03a, stop:1 #84b51c); border-color: #77a618; color: #10210a; }}
QPushButton[kind="green"]:hover {{ background: qlineargradient(x1:0,y1:0,x2:0,y2:1, stop:0 #b0da4c, stop:1 #8fc221); }}
QPushButton[kind="dkgreen"] {{ background: qlineargradient(x1:0,y1:0,x2:0,y2:1, stop:0 #63931a, stop:1 #4a6e0b); border-color: #45670a; color: white; }}
QPushButton[kind="blue"] {{ background: qlineargradient(x1:0,y1:0,x2:0,y2:1, stop:0 #2bb8ee, stop:1 #009ad6); border-color: #0090c8; color: white; }}
QPushButton[kind="chip"] {{ background: #e3f5fc; border: 1px solid #b5e6f8; color: #0082b5; border-radius: 12px; padding: 4px 6px; font-size: 8.5pt; }}
QPushButton[kind="chip"]:hover {{ background: #cfeefa; }}
QPushButton[kind="violet"] {{ background: qlineargradient(x1:0,y1:0,x2:0,y2:1, stop:0 #8f74ff, stop:1 #6d4cf5); border-color: #6544ee; color: white; }}
QPushButton[kind="amber"] {{ background: qlineargradient(x1:0,y1:0,x2:0,y2:1, stop:0 #ffb52e, stop:1 #f59f00); border-color: #e59400; color: #2c1d00; }}
QPushButton[kind="charcoal"] {{ background: qlineargradient(x1:0,y1:0,x2:0,y2:1, stop:0 #3a3a37, stop:1 #1d1d1b); border-color: #111; color: white; }}
QPushButton[kind="danger"] {{ background: white; border-color: #f5c2c2; color: {RED}; }}
QPushButton[kind="ghost"] {{ background: white; }}
QPushButton[kind="tog"] {{ border-radius: 12px; padding: 3px 10px; font-size: 8.5pt; color: #6b7280; background: white; border: 1px solid #e4e8de; }}
QPushButton[kind="tog"]:checked {{ background: #eef6dc; border-color: {GREEN}; color: {GREEN_DD}; }}
QPushButton[kind="axis"] {{ border-radius: 5px; padding: 0px; font-size: 7.5pt; font-weight: 800; min-width: 20px; max-width: 20px; min-height: 16px; max-height: 16px; color: #6b7280; background: white; }}
QPushButton[kind="axis"]:checked {{ background: #e3f5fc; border-color: #b5e6f8; color: #0082b5; }}
QFrame.sec, QFrame#sec {{ background: white; border: 1px solid #e4e8de; border-radius: 12px; }}
QFrame#card {{ background: white; border: 1px solid #e4e8de; border-radius: 10px; }}
QFrame#toolbar {{ background: white; border-top: 1px solid #e4e8de; border-bottom: 1px solid #e4e8de; }}
QFrame#insights {{ background: #fbfdf7; border-bottom: 1px solid #e4e8de; }}
QTabBar::tab {{ background: #f6f8f3; border: 1px solid #e4e8de; border-bottom: none; padding: 6px 14px; border-top-left-radius: 10px; border-top-right-radius: 10px; color: #6b7280; margin-right: 3px; font-weight: 600; }}
QTabBar::tab:selected {{ background: white; color: {INK}; border-top: 3px solid {GREEN}; }}
QLabel#readout {{ background: #f6f8f3; border-top: 1px solid #e4e8de; padding: 4px 10px; font-family: Consolas, "DejaVu Sans Mono", monospace; font-size: 8.5pt; color: #6b7280; }}
QSplitter::handle {{ background: #e4e8de; }}
QProgressBar {{ border: 1px solid #e4e8de; border-radius: 6px; height: 10px; text-align: center; }}
QProgressBar::chunk {{ background: {GREEN}; border-radius: 5px; }}
QCheckBox::indicator:checked {{ background: {GREEN_D}; border: 1px solid {GREEN_DD}; border-radius: 3px; }}
"""


def _f(s: str) -> float:
    return float(s.strip())


def btn(text, kind=None, tip=None, fn=None, checkable=False):
    b = QPushButton(text)
    if kind:
        b.setProperty("kind", kind)
    if tip:
        b.setToolTip(tip)
    if checkable:
        b.setCheckable(True)
    if fn:
        b.clicked.connect(fn)
    b.setCursor(Qt.PointingHandCursor)
    return b


def h3(text):
    lab = QLabel(text.upper())
    lab.setObjectName("h3")
    return lab


def fmt(v):
    if not np.isfinite(v):
        return str(v)
    a = abs(v)
    return f"{v:.4e}" if a and (a < 1e-3 or a >= 1e6) else f"{v:.6g}"


# ============================================================== plot model
class Panel:
    def __init__(self, title):
        self.title = title
        self.curves: list[Curve] = []
        self.visible, self.colors, self.axis, self.unit_sel, self.labels = {}, {}, {}, {}, {}
        self.legend, self.grid, self.time_color = True, True, False
        self.styles: dict[int, dict] = {}     # uid -> {"dash": solid|dash|dot|dashdot, "width": float}
        self.lims: dict[str, tuple] = {}      # axis -> (min, max) in display units
        self.legend_loc = None                # None = best; tuple = axes fraction (dragged)
        self.ax = self.ax2 = None
        self._leg = None
        self._lims_new = False
        self._sig = None

    def style(self, c):
        st = self.styles.get(c.uid, {})
        return {"dash": st.get("dash") or ("dash" if self.axis.get(c.uid) == "y2" else "solid"), "width": st.get("width") or 1.8}

    def axis_dim(self, ax):
        for c in self.curves:
            if self.visible.get(c.uid, True) and (ax == "x" or self.axis.get(c.uid) == ax):
                return c.xdim if ax == "x" else c.ydim
        return "none-set"

    def unit(self, ax):
        dim = self.axis_dim(ax)
        lst = U.units_for(None if dim == "none-set" else dim)
        return next((u for u in lst if u[0] == self.unit_sel.get(ax)), lst[0])

    def auto_label(self, ax):
        if self.labels.get(ax):
            return self.labels[ax]
        vis = [c for c in self.curves if self.visible.get(c.uid, True) and (ax == "x" or self.axis.get(c.uid) == ax)]
        qs = {(c.xq if ax == "x" else c.yq) or "" for c in vis}
        name = qs.pop() if len(qs) == 1 else ""
        u = self.unit(ax)[0]
        return f"{name or 'Value'} [{u}]" if u and u != "–" else name

    def has_y2(self):
        return any(self.visible.get(c.uid, True) and self.axis.get(c.uid) == "y2" for c in self.curves)


class PlotPage(QWidget):
    def __init__(self, title, on_focus, on_move):
        super().__init__()
        self.title = title
        self.layout_key = "1"
        self.panels = [Panel(title)]
        self.active = 0
        self.fig = Figure(figsize=(8, 5), dpi=100, facecolor="white")
        self.canvas = FigureCanvasQTAgg(self.fig)
        self.nav = NavigationToolbar2QT(self.canvas, self)
        self.nav.hide()
        lay = QVBoxLayout(self)
        lay.setContentsMargins(4, 4, 4, 4)
        lay.addWidget(self.canvas)
        self.canvas.mpl_connect("button_press_event", lambda e: on_focus(self, e))
        self.canvas.mpl_connect("motion_notify_event", lambda e: on_move(self, e))
        self.canvas.mpl_connect("button_release_event", self._remember_legend)
        self.build_axes()

    def _remember_legend(self, _e):
        for p in self.panels:
            if p._leg is not None and isinstance(getattr(p._leg, "_loc", None), tuple):
                p.legend_loc = tuple(p._leg._loc)

    @property
    def panel(self) -> Panel:
        return self.panels[self.active]

    def set_layout(self, key):
        r, c = LAYOUTS[key]
        n = r * c
        while len(self.panels) < n:
            self.panels.append(Panel(f"{self.title} · {len(self.panels) + 1}"))
        while len(self.panels) > n:
            p = self.panels.pop()
            for cv in p.curves:
                self.add(cv, self.panels[0])
        self.layout_key = key
        self.active = min(self.active, n - 1)
        self.build_axes()

    def build_axes(self):
        self.fig.clear()
        r, c = LAYOUTS[self.layout_key]
        for i, p in enumerate(self.panels):
            p.ax = self.fig.add_subplot(r, c, i + 1)
            p.ax2 = None
            p._sig = None
        self.fig.set_layout_engine("constrained")
        self.redraw()

    def add(self, c: Curve, p: Panel | None = None):
        p = p or self.panel
        p.curves.append(c)
        p.visible[c.uid] = True
        used = {p.colors.get(k.uid) for k in p.curves}
        p.colors[c.uid] = next((q for q in PALETTE if q not in used), PALETTE[len(p.curves) % len(PALETTE)])
        key = (lambda k: k.ydim if k.ydim is not None else ("?", k.yq))
        ax = c.axis
        if not ax:
            left = [k for k in p.curves if k is not c and p.axis.get(k.uid) == "y"]
            right = [k for k in p.curves if k is not c and p.axis.get(k.uid) == "y2"]
            if not left or any(key(k) == key(c) for k in left):
                ax = "y"
            elif not right or any(key(k) == key(c) for k in right):
                ax = "y2"
            else:
                ax = "y"
        p.axis[c.uid] = ax
        return ax

    def remove(self, uids, p=None):
        p = p or self.panel
        p.curves = [c for c in p.curves if c.uid not in uids]
        for u in uids:
            p.colors.pop(u, None)
            p.axis.pop(u, None)
        if not any(p.axis.get(c.uid) == "y" for c in p.curves):
            for c in p.curves:
                p.axis[c.uid] = "y"

    def redraw(self, keep_view=True):
        for i, p in enumerate(self.panels):
            self._draw_panel(p, keep_view)
            p.ax.patch.set_edgecolor(GREEN if (len(self.panels) > 1 and i == self.active) else "#c4c9cf")
            for s in p.ax.spines.values():
                s.set_edgecolor(GREEN if (len(self.panels) > 1 and i == self.active) else "#c4c9cf")
                s.set_linewidth(2 if (len(self.panels) > 1 and i == self.active) else 0.8)
        self.canvas.draw_idle()

    def _draw_panel(self, p: Panel, keep_view):
        ux, uy, uy2 = p.unit("x"), p.unit("y"), p.unit("y2")
        vis = [c for c in p.curves if p.visible.get(c.uid, True)]
        sig = (tuple((c.uid, p.axis.get(c.uid)) for c in vis), ux, uy, uy2)
        old = None
        if keep_view and p._sig == sig and p.ax is not None:
            old = (p.ax.get_xlim(), p.ax.get_ylim(), p.ax2.get_ylim() if p.ax2 else None)
        ax = p.ax
        ax.clear()
        if p.ax2 is not None:
            p.ax2.remove()
            p.ax2 = None
        for extra in list(ax.child_axes):
            extra.remove()
        y2 = p.has_y2()
        if y2:
            p.ax2 = ax.twinx()
        handles = []
        tu = next((u for u in U.units_for(U.D["time"]) if u[0] == p.unit_sel.get("x")), ("ms", 1e-3))
        trange = None
        for c in vis:
            on2 = p.axis.get(c.uid) == "y2"
            a, u = (p.ax2, uy2) if on2 else (ax, uy)
            x, y = c.x / ux[1], c.y / u[1]
            if p.time_color and c.t is not None and c.x.size > 1:
                pts = np.column_stack([x, y]).reshape(-1, 1, 2)
                lc = LineCollection(np.concatenate([pts[:-1], pts[1:]], axis=1), cmap="viridis", linewidths=1.8)
                lc.set_array((c.t[1:] / tu[1]))
                a.add_collection(lc)
                a.autoscale_view()
                trange = (min(trange[0], c.t[0]), max(trange[1], c.t[-1])) if trange else (c.t[0], c.t[-1])
                h, = a.plot([], [], color="#21918c", lw=2, label=c.name + ("  ▸" if on2 and y2 else ""))
                p._lc = lc
            else:
                st = p.style(c)
                h, = a.plot(x, y, color=p.colors[c.uid], lw=st["width"], ls=MPL_DASH[st["dash"]],
                            label=c.name + ("  ▸" if on2 and y2 else ""))
            handles.append(h)
        if p.time_color and trange:
            cax = ax.inset_axes([0.04, 0.16, 0.3, 0.03])
            lc.set_clim(trange[0] / tu[1], trange[1] / tu[1])
            cb = self.fig.colorbar(p._lc, cax=cax, orientation="horizontal")
            cb.ax.xaxis.set_label_position("top")
            cb.set_label(f"time [{tu[0]}]", fontsize=7.5)
            cb.ax.tick_params(labelsize=7)
        ax.set_title(p.title)
        ax.set_xlabel(p.auto_label("x"))
        ax.set_ylabel(p.auto_label("y"))
        ax.grid(p.grid)
        if y2:
            col_l = next((p.colors[c.uid] for c in vis if p.axis.get(c.uid) == "y"), INK)
            col_r = next((p.colors[c.uid] for c in vis if p.axis.get(c.uid) == "y2"), INK)
            p.ax2.set_ylabel(p.auto_label("y2"), color=col_r)
            p.ax2.tick_params(axis="y", colors=col_r)
            ax.yaxis.label.set_color(col_l)
            ax.tick_params(axis="y", colors=col_l)
            p.ax2.spines["right"].set_edgecolor("#c4c9cf")
        p._leg = None
        if p.legend and handles:
            host = p.ax2 or ax          # the twin is drawn on top, so the legend lives there
            p._leg = host.legend(handles=handles[:16], loc=p.legend_loc or "best", framealpha=0.92)
            p._leg.set_zorder(20)
            p._leg.set_draggable(True, update="loc")
        if old:
            ax.set_xlim(old[0])
            ax.set_ylim(old[1])
            if old[2] and p.ax2:
                p.ax2.set_ylim(old[2])
        if p.lims and (old is None or p._lims_new):
            for k, (lo, hi) in p.lims.items():
                if k == "x":
                    ax.set_xlim(lo, hi)
                elif k == "y":
                    ax.set_ylim(lo, hi)
                elif k == "y2" and p.ax2:
                    p.ax2.set_ylim(lo, hi)
        p._lims_new = False
        p._sig = sig

    def png_bytes(self, dpi=200) -> bytes:
        buf = io.BytesIO()
        self.fig.savefig(buf, format="png", dpi=dpi, facecolor="white")
        return buf.getvalue()


# ============================================================ insight card
class InsightCard(QFrame):
    """Compact card: icon, title, value. Click to plot the evidence; details in the tooltip."""
    COLORS = {"ok": GREEN, "warn": AMBER, "bad": RED, "info": BLUE}
    ICONS = {"ok": "✓", "warn": "!", "bad": "✕", "info": "i"}

    def __init__(self, card, run, show_run, on_plot):
        super().__init__()
        self.setObjectName("card")
        col = self.COLORS[card["level"]]
        self.setStyleSheet(f"QFrame#card {{ border-left: 4px solid {col}; }} QFrame#card:hover {{ border-color: {GREEN}; border-left: 4px solid {col}; background: #fbfdf7; }}")
        self.setMinimumWidth(150)
        self.setMaximumWidth(210)
        self.setFixedHeight(46)
        self._go = (lambda: on_plot(run, card)) if card.get("plot") else None
        self.setToolTip(card["detail"] + (f"\nRun: {run}" if show_run else "") + ("\nClick to plot" if self._go else ""))
        if self._go:
            self.setCursor(Qt.PointingHandCursor)
        lay = QHBoxLayout(self)
        lay.setContentsMargins(7, 4, 8, 4)
        lay.setSpacing(7)
        ic = QLabel(self.ICONS[card["level"]])
        ic.setFixedSize(18, 18)
        ic.setAlignment(Qt.AlignCenter)
        ic.setStyleSheet(f"background:{col}; color:white; border-radius:9px; font-weight:800; font-size:7.5pt; border:none;")
        lay.addWidget(ic)
        txt = QVBoxLayout()
        txt.setSpacing(0)
        t = QLabel(card["title"] + (f" · {run}" if show_run else ""))
        t.setStyleSheet("color:#6b7280; font-size:7.5pt; font-weight:600; border:none; background:transparent;")
        v = QLabel(card["value"])
        v.setStyleSheet("font-size:9pt; font-weight:700; border:none; background:transparent;")
        txt.addWidget(t)
        txt.addWidget(v)
        lay.addLayout(txt, 1)
        if self._go:
            g = QLabel("▸")
            g.setStyleSheet(f"color:{GREEN_D}; font-weight:800; border:none; background:transparent;")
            lay.addWidget(g)

    def mousePressEvent(self, e):
        if self._go and e.button() == Qt.LeftButton:
            self._go()


# ============================================================ dialogs
def _line_icon(color, dash, width, w=34, h=14):
    from PySide6.QtGui import QIcon, QPainter, QPen, QPixmap
    pm = QPixmap(w, h)
    pm.fill(Qt.transparent)
    qp = QPainter(pm)
    qp.setRenderHint(QPainter.Antialiasing)
    pen = QPen(QColor(color), width)
    pen.setCapStyle(Qt.RoundCap)
    pen.setStyle({"solid": Qt.SolidLine, "dash": Qt.DashLine, "dot": Qt.DotLine, "dashdot": Qt.DashDotLine}[dash])
    qp.setPen(pen)
    qp.drawLine(3, h // 2, w - 3, h // 2)
    qp.end()
    return QIcon(pm)


class StyleDialog(QWidget):
    """Popup to change a curve's colour, line style and width; applies live."""
    def __init__(self, parent, panel: Panel, curve: Curve, on_change):
        super().__init__(parent, Qt.Popup)
        self.p, self.c, self.on_change = panel, curve, on_change
        self.setStyleSheet("QWidget { background: white; } QLabel#lbl { color:#6b7280; font-size:8pt; font-weight:700; }")
        lay = QVBoxLayout(self)
        lay.setContentsMargins(12, 10, 12, 12)
        name = QLabel(curve.name)
        name.setStyleSheet("font-weight:700;")
        lay.addWidget(name)
        for title, build in (("COLOUR", self._colours), ("LINE", self._dashes), ("WIDTH", self._widths)):
            l = QLabel(title)
            l.setObjectName("lbl")
            lay.addWidget(l)
            lay.addLayout(build())

    def _colours(self):
        row = QHBoxLayout()
        row.setSpacing(4)
        for col in PALETTE:
            b = QPushButton()
            b.setFixedSize(20, 20)
            b.setStyleSheet(f"background:{col}; border-radius:5px; border:2px solid white;")
            b.clicked.connect(lambda _=False, q=col: self._set(color=q))
            row.addWidget(b)
        more = QPushButton("…")
        more.setFixedSize(26, 20)
        more.setToolTip("Custom colour")
        more.clicked.connect(self._custom)
        row.addWidget(more)
        return row

    def _dashes(self):
        row = QHBoxLayout()
        cur = self.p.style(self.c)
        for k in ("solid", "dash", "dot", "dashdot"):
            b = btn("", "tog", k, lambda _=False, d=k: self._set(dash=d), True)
            b.setIcon(_line_icon(INK, k, 2))
            b.setIconSize(QSize(34, 14))
            b.setChecked(cur["dash"] == k)
            row.addWidget(b)
        return row

    def _widths(self):
        row = QHBoxLayout()
        cur = self.p.style(self.c)
        for w in (1.0, 1.8, 2.5, 3.5):
            b = btn("", "tog", f"{w:g} pt", lambda _=False, v=w: self._set(width=v), True)
            b.setIcon(_line_icon(INK, "solid", w, 26))
            b.setIconSize(QSize(26, 14))
            b.setChecked(abs(cur["width"] - w) < 1e-9)
            row.addWidget(b)
        return row

    def _custom(self):
        col = QColorDialog.getColor(QColor(self.p.colors[self.c.uid]), self)
        if col.isValid():
            self._set(color=col.name())

    def _set(self, color=None, dash=None, width=None):
        if color:
            self.p.colors[self.c.uid] = color
        st = dict(self.p.styles.get(self.c.uid, {}))
        st.update(self.p.style(self.c))
        if dash:
            st["dash"] = dash
        if width:
            st["width"] = width
        self.p.styles[self.c.uid] = st
        self.on_change()
        for b in self.findChildren(QPushButton):
            if b.property("kind") == "tog":
                tip = b.toolTip()
                b.setChecked(tip == st["dash"] or tip == f"{st['width']:g} pt")


class AxesDialog(QDialog):
    """Axis ranges (display units) and labels for X, Y and Y2. Empty = automatic."""
    def __init__(self, parent, panel: Panel, focus="x"):
        super().__init__(parent)
        self.setWindowTitle("Axes")
        self.p = panel
        lay = QVBoxLayout(self)
        note = QLabel("Leave min/max empty for automatic. Values are in the units shown.\nDouble-click any axis on the chart to open this.")
        note.setStyleSheet("color:#6b7280;")
        lay.addWidget(note)
        g = QGridLayout()
        for c, h in enumerate(("", "Label", "Min", "Max", "Unit")):
            l = QLabel(h.upper())
            l.setObjectName("h3")
            g.addWidget(l, 0, c)
        self.rows = {}
        axes = {"x": panel.ax, "y": panel.ax, "y2": panel.ax2}
        for r, (ax, name) in enumerate((("x", "X"), ("y", "Y"), ("y2", "Y₂")), start=1):
            if ax == "y2" and not panel.has_y2():
                continue
            a = axes[ax]
            cur = a.get_xlim() if ax == "x" else a.get_ylim()
            lab, mn, mx = QLineEdit(panel.labels.get(ax) or ""), QLineEdit(), QLineEdit()
            lab.setPlaceholderText(panel.auto_label(ax) if not panel.labels.get(ax) else "")
            mn.setPlaceholderText(f"{cur[0]:.4g}")
            mx.setPlaceholderText(f"{cur[1]:.4g}")
            if ax in panel.lims:
                mn.setText(f"{panel.lims[ax][0]:.6g}")
                mx.setText(f"{panel.lims[ax][1]:.6g}")
            for w in (mn, mx):
                w.setFixedWidth(90)
            t = QLabel(name)
            t.setStyleSheet("font-weight:800;")
            u = QLabel(panel.unit(ax)[0])
            u.setStyleSheet("color:#6b7280;")
            for c, w in enumerate((t, lab, mn, mx, u)):
                g.addWidget(w, r, c)
            self.rows[ax] = (lab, mn, mx, cur)
        lay.addLayout(g)
        row = QHBoxLayout()
        row.addWidget(btn("All automatic", "ghost", None, self._auto))
        row.addStretch(1)
        row.addWidget(btn("Cancel", "ghost", None, self.reject))
        ok = btn("Apply", "green", None, self._apply)
        ok.setDefault(True)
        row.addWidget(ok)
        lay.addLayout(row)
        if focus in self.rows:
            self.rows[focus][1].setFocus()

    def _auto(self):
        for lab, mn, mx, _ in self.rows.values():
            mn.clear()
            mx.clear()

    def _apply(self):
        lims = {}
        for ax, (lab, mn, mx, cur) in self.rows.items():
            self.p.labels[ax] = lab.text().strip() or None
            a, b = mn.text().strip(), mx.text().strip()
            if not a and not b:
                continue
            try:
                lo, hi = (float(a) if a else cur[0]), (float(b) if b else cur[1])
            except ValueError:
                QMessageBox.warning(self, "Axes", f"{ax.upper()}: min and max must be numbers")
                return
            if hi <= lo:
                QMessageBox.warning(self, "Axes", f"{ax.upper()}: max must be greater than min")
                return
            lims[ax] = (lo, hi)
        self.p.lims = lims
        self.p._lims_new = True
        self.accept()


class ReportDialog(QDialog):
    """Project, author, logos, PowerPoint template, layout, pages and attachments."""
    def __init__(self, win):
        super().__init__(win)
        self.win = win
        self.setWindowTitle("Report – one self-contained HTML file")
        self.resize(860, 760)
        pr = win.project
        outer = QVBoxLayout(self)
        head = QLabel(f"<span style='font-size:13pt;font-weight:700'>Report</span>  <span style='color:#6b7280'>one self-contained HTML file</span>")
        head.setStyleSheet(f"border-bottom:3px solid {GREEN}; padding-bottom:6px;")
        outer.addWidget(head)
        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        scroll.setFrameShape(QFrame.NoFrame)
        body = QWidget()
        g = QGridLayout(body)
        g.setHorizontalSpacing(16)
        g.setVerticalSpacing(8)
        scroll.setWidget(body)
        scroll.setHorizontalScrollBarPolicy(Qt.ScrollBarAlwaysOff)
        g.setColumnStretch(0, 1)
        g.setColumnStretch(1, 1)
        outer.addWidget(scroll, 1)

        def field(r, c, label, w, span=1):
            box = QVBoxLayout()
            box.addWidget(h3(label))
            box.addWidget(w) if isinstance(w, QWidget) else box.addLayout(w)
            g.addLayout(box, r, c, 1, span)
        self.title = QLineEdit(pr.get("title", ""))
        self.title.setPlaceholderText("e.g. Front rail crush – loop 3")
        self.sub = QLineEdit(pr.get("subtitle", ""))
        self.sub.setPlaceholderText("e.g. Front crash – rail crush")
        self.author = QLineEdit(pr.get("author", ""))
        self.author.setPlaceholderText("Your name")
        gen = QLabel("date & time are stamped automatically")
        gen.setStyleSheet("color:#6b7280;")
        field(0, 0, "Project title", self.title)
        field(0, 1, "Subtitle", self.sub)
        field(1, 0, "Prepared by", self.author)
        field(1, 1, "Generated", gen)
        self.logo_lbl = {}
        for c, k in enumerate(("supplier", "customer")):
            row = QHBoxLayout()
            lbl = QLabel()
            lbl.setFixedHeight(40)
            lbl.setMinimumWidth(60)
            lbl.setSizePolicy(QSizePolicy.Ignored, QSizePolicy.Fixed)
            self.logo_lbl[k] = lbl
            row.addWidget(lbl, 1)
            row.addWidget(btn("Remove", "ghost", None, lambda _=False, kk=k: self._set_logo(kk, None)))
            row.addWidget(btn("Upload…", None, None, lambda _=False, kk=k: self._upload_logo(kk)))
            field(2, c, f"{k.capitalize()} logo", row)
            self._show_logo(k)
        tr = QHBoxLayout()
        self.tpl_lbl = QLabel()
        self.tpl_lbl.setWordWrap(True)
        self.tpl_lbl.setTextFormat(Qt.RichText)
        self.tpl_lbl.setSizePolicy(QSizePolicy.Ignored, QSizePolicy.Preferred)
        tr.addWidget(self.tpl_lbl, 1)
        tr.addWidget(btn("Remove", "ghost", None, self._clear_tpl))
        tr.addWidget(btn("Load .pptx…", "blue", None, self._load_tpl))
        field(3, 0, "PowerPoint template", tr, 2)
        lr = QVBoxLayout()
        self.r_doc, self.r_sl = QRadioButton("Document – scrolling page with header, logos and tables"), QRadioButton("Slides – presentation in the template style, with Present mode")
        self.r_doc.setChecked(win.template is None)
        self.r_sl.setChecked(win.template is not None)
        lr.addWidget(self.r_doc)
        lr.addWidget(self.r_sl)
        field(4, 0, "Layout", lr, 2)
        self.pages = QListWidget()
        self.pages.setMaximumHeight(110)
        for i in range(win.stack.count()):
            pg = win.stack.widget(i)
            it = QListWidgetItem(f"{pg.title}  ({sum(len(p.curves) for p in pg.panels)} curves)")
            it.setFlags(it.flags() | Qt.ItemIsUserCheckable)
            it.setCheckState(Qt.Checked)
            self.pages.addItem(it)
        field(5, 0, "Pages to include", self.pages)
        inc = QVBoxLayout()
        self.c_checks, self.c_notes = QCheckBox("Model checks (insights)"), QCheckBox("Measurements text")
        self.c_hide = QCheckBox("Hide supplier logo on slides (template has it)")
        self.c_checks.setChecked(True)
        self.c_notes.setChecked(True)
        for w in (self.c_checks, self.c_notes, self.c_hide):
            inc.addWidget(w)
        inc.addStretch(1)
        field(5, 1, "Also include", inc)
        ab = QVBoxLayout()
        self.att = QListWidget()
        self.att.setMinimumHeight(110)
        self.att.itemChanged.connect(self._att_renamed)
        ab.addWidget(self.att)
        ar = QHBoxLayout()
        ar.addWidget(btn("＋ Add HTML / GIF / MP4 / image…", "blue", None, self._add_att))
        ar.addWidget(btn("Caption…", "ghost", None, self._caption))
        ar.addWidget(btn("↑", "ghost", "Move up", self._up))
        ar.addWidget(btn("Remove", "danger", None, self._del_att))
        ar.addStretch(1)
        ab.addLayout(ar)
        hint = QLabel("LS-PrePost / d3plot animations exported as HTML, GIF or MP4, or images. They are embedded into the single report file.")
        hint.setWordWrap(True)
        hint.setStyleSheet("color:#6b7280; font-size:8.5pt;")
        ab.addWidget(hint)
        field(6, 0, "Attachments – animations & media", ab, 2)
        foot = QHBoxLayout()
        n = QLabel("Project, author and logos are remembered on this computer.")
        n.setStyleSheet("color:#6b7280;")
        foot.addWidget(n)
        foot.addStretch(1)
        foot.addWidget(btn("Cancel", "ghost", None, self.reject))
        foot.addWidget(btn("📄 Generate report", "charcoal", None, self._generate))
        outer.addLayout(foot)
        self._show_tpl()
        self._render_att()

    # logos
    def _show_logo(self, k):
        from PySide6.QtGui import QPixmap
        lg = self.win.project.get(k)
        lbl = self.logo_lbl[k]
        if lg and lg.get("data"):
            pm = QPixmap()
            pm.loadFromData(base64.b64decode(lg["data"].split(",", 1)[1]))
            lbl.setPixmap(pm.scaledToHeight(36, Qt.SmoothTransformation))
        else:
            lbl.setText("<span style='color:#6b7280'>none</span>")

    def _upload_logo(self, k):
        path, _ = QFileDialog.getOpenFileName(self, f"{k.capitalize()} logo", "", "Images (*.png *.jpg *.jpeg *.svg *.bmp *.gif)")
        if path:
            self._set_logo(k, logo_data(path))

    def _set_logo(self, k, data):
        self.win.project[k] = data
        self.win.save_project()
        self._show_logo(k)

    # template
    def _show_tpl(self):
        t = self.win.template
        if not t:
            self.tpl_lbl.setText("<span style='color:#6b7280'>No template – the report uses BinView colours. Load a .pptx to use your company look.</span>")
            return
        sw = "".join(f"<span style='background:{t['colors'][k]};color:{t['colors'][k]}'>&nbsp;██&nbsp;</span> " for k in
                     ("dk1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6") if t["colors"].get(k))
        self.tpl_lbl.setText(f"<b>{_html.escape(t['name'])}</b> <span style='color:#6b7280'>· {t['aspect']:.2f}:1 · fonts "
                             f"{_html.escape(t['fonts'].get('major', '?'))} / {_html.escape(t['fonts'].get('minor', '?'))} · "
                             f"{len(t['pics'])} graphic(s){' · background' if t['bg'] else ''}</span><br>{sw}")

    def _load_tpl(self):
        path, _ = QFileDialog.getOpenFileName(self, "PowerPoint template", "", "PowerPoint (*.pptx *.potx)")
        if not path:
            return
        try:
            self.win.template = parse_pptx(path)
        except Exception as e:  # noqa: BLE001
            QMessageBox.warning(self, "Template", f"{os.path.basename(path)}: {e}")
            return
        self.r_sl.setChecked(True)
        self.c_hide.setChecked(any(q["y"] < 20 and q["w"] <= 40 for q in self.win.template["pics"]))
        self._show_tpl()

    def _clear_tpl(self):
        self.win.template = None
        self._show_tpl()

    # attachments
    def _render_att(self):
        self.att.blockSignals(True)
        self.att.clear()
        for a in self.win.attachments:
            it = QListWidgetItem(a["title"])
            it.setFlags(it.flags() | Qt.ItemIsEditable)
            it.setToolTip(f"{a['kind'].upper()} · {a.get('name', '')}" + (f"\nCaption: {a['caption']}" if a.get("caption") else "") + "\nDouble-click to rename")
            it.setIcon(_badge(a["kind"]))
            self.att.addItem(it)
        self.att.blockSignals(False)

    def _att_renamed(self, it):
        self.win.attachments[self.att.row(it)]["title"] = it.text()

    def _add_att(self):
        paths, _ = QFileDialog.getOpenFileNames(self, "Add attachments", "", "Media (*.html *.htm *.gif *.mp4 *.webm *.png *.jpg *.jpeg *.svg *.webp)")
        for path in paths:
            try:
                self.win.attachments.append(attachment_data(path))
            except Exception as e:  # noqa: BLE001
                QMessageBox.warning(self, "Attachment", f"{os.path.basename(path)}: {e}")
        self._render_att()

    def _caption(self):
        r = self.att.currentRow()
        if r < 0:
            return
        a = self.win.attachments[r]
        t, ok = QInputDialog.getText(self, "Caption", "Caption shown under the attachment:", text=a.get("caption", ""))
        if ok:
            a["caption"] = t
            self._render_att()

    def _up(self):
        r = self.att.currentRow()
        if r > 0:
            A = self.win.attachments
            A[r - 1], A[r] = A[r], A[r - 1]
            self._render_att()
            self.att.setCurrentRow(r - 1)

    def _del_att(self):
        r = self.att.currentRow()
        if r >= 0:
            del self.win.attachments[r]
            self._render_att()

    def _generate(self):
        pr = self.win.project
        pr.update(title=self.title.text().strip(), subtitle=self.sub.text().strip(), author=self.author.text().strip())
        self.win.save_project()
        pages = [i for i in range(self.pages.count()) if self.pages.item(i).checkState() == Qt.Checked]
        layout = "slides" if self.r_sl.isChecked() else "doc"
        safe = re.sub(r"[^\w.-]+", "_", pr.get("title") or "BinView")
        default = f"{safe}_report_{_dt.datetime.now():%Y-%m-%d-%H-%M}.html"
        path, _ = QFileDialog.getSaveFileName(self, "Save report", default, "HTML (*.html)")
        if not path:
            return
        html = self.win.build_report(layout=layout, pages=pages, checks=self.c_checks.isChecked(),
                                     notes=self.c_notes.isChecked(), hide_supplier=self.c_hide.isChecked())
        with open(path, "w", encoding="utf-8") as f:
            f.write(html)
        self.win.status(f"Report saved ({len(html) / 1048576:.1f} MB): {path}")
        self.accept()


def _badge(kind):
    from PySide6.QtGui import QIcon, QPainter, QPixmap
    col = {"html": BLUE, "video": VIOLET, "image": AMBER}[kind]
    pm = QPixmap(44, 18)
    pm.fill(Qt.transparent)
    qp = QPainter(pm)
    qp.setRenderHint(QPainter.Antialiasing)
    qp.setBrush(QColor(col))
    qp.setPen(Qt.NoPen)
    qp.drawRoundedRect(0, 0, 44, 18, 5, 5)
    qp.setPen(QColor("white"))
    f = qp.font()
    f.setBold(True)
    f.setPointSize(7)
    qp.setFont(f)
    qp.drawText(pm.rect(), Qt.AlignCenter, kind.upper())
    qp.end()
    return QIcon(pm)


def logo_data(path):
    """Logo as a PNG data URL, scaled to at most 480 px (SVG kept as is)."""
    from PySide6.QtCore import QBuffer, QByteArray, QIODevice
    from PySide6.QtGui import QImage
    name = os.path.basename(path)
    if path.lower().endswith(".svg"):
        with open(path, "rb") as f:
            return {"name": name, "data": "data:image/svg+xml;base64," + base64.b64encode(f.read()).decode()}
    img = QImage(path)
    if img.isNull():
        raise ValueError("not an image")
    if max(img.width(), img.height()) > 480:
        img = img.scaled(480, 480, Qt.KeepAspectRatio, Qt.SmoothTransformation)
    ba = QByteArray()
    buf = QBuffer(ba)
    buf.open(QIODevice.WriteOnly)
    img.save(buf, "PNG")
    return {"name": name, "data": "data:image/png;base64," + base64.b64encode(bytes(ba)).decode()}


MEDIA = {"gif": "image/gif", "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "svg": "image/svg+xml",
         "webp": "image/webp", "bmp": "image/bmp", "mp4": "video/mp4", "webm": "video/webm", "ogg": "video/ogg", "mov": "video/quicktime"}


def attachment_data(path):
    ext = path.rsplit(".", 1)[-1].lower()
    title = re.sub(r"[_-]+", " ", os.path.splitext(os.path.basename(path))[0])
    if ext in ("html", "htm"):
        with open(path, encoding="utf-8", errors="replace") as f:
            return {"kind": "html", "title": title, "data": f.read(), "name": os.path.basename(path)}
    if ext not in MEDIA:
        raise ValueError("unsupported attachment type")
    with open(path, "rb") as f:
        data = f"data:{MEDIA[ext]};base64," + base64.b64encode(f.read()).decode()
    return {"kind": "video" if MEDIA[ext].startswith("video") else "image", "title": title, "data": data, "name": os.path.basename(path)}


# ============================================================ main window
class MainWindow(QMainWindow):
    def __init__(self, paths=()):
        super().__init__()
        self.setWindowTitle("BinView – LS-DYNA binout post-processor")
        self.resize(1500, 920)
        self.settings = QSettings("BinView", "BinView")
        self.runs: dict[str, dict] = {}       # label -> {b, system, cards}
        self.project = {"title": "", "subtitle": "LS-DYNA crash results", "author": "", "customer": None, "supplier": None}
        try:
            self.project.update(json.loads(self.settings.value("project", "{}") or "{}"))
        except (ValueError, TypeError):
            pass
        self.template = None
        self.attachments: list[dict] = []
        self._sel_order: list[int] = []
        self._branch = (None, None)

        central = QWidget()
        central.setObjectName("central")
        root = QVBoxLayout(central)
        root.setContentsMargins(0, 0, 0, 0)
        root.setSpacing(0)
        root.addWidget(self._build_header())
        split = QSplitter(Qt.Horizontal)
        split.addWidget(self._build_left())
        split.addWidget(self._build_center())
        split.addWidget(self._build_right())
        split.setSizes([270, 880, 350])
        split.setStretchFactor(1, 1)
        root.addWidget(split, 1)
        self.setCentralWidget(central)
        self.statusBar().setStyleSheet("background:white; color:#6b7280;")

        self._new_page("Page 1")
        self._render_project_chip()
        self._shortcuts()
        for p in paths:
            self.open_binout(p)
        self.status("Open a binout (Ctrl+O) or a folder of runs")

    # ---------------------------------------------------------- building
    def _build_header(self):
        h = QFrame()
        h.setObjectName("header")
        lay = QHBoxLayout(h)
        lay.setContentsMargins(14, 8, 14, 8)
        logo = QLabel("B")
        logo.setObjectName("logo")
        logo.setFixedSize(30, 30)
        logo.setAlignment(Qt.AlignCenter)
        lay.addWidget(logo)
        brand = QLabel(f"Bin<span style='color:{GREEN_D}'>View</span><br><span style='font-size:8pt;color:#6b7280;font-weight:400'>LS-DYNA binout post-processor · offline</span>")
        brand.setObjectName("brand")
        lay.addWidget(brand)
        lay.addSpacing(14)
        lay.addWidget(btn("📂 Open binout", "green", "Select binout, binout0001, … of one run", self._open_dialog))
        lay.addWidget(btn("🗂 Open folder", "dkgreen", "Every sub-folder with binout files becomes a run", self._open_folder))
        lay.addWidget(btn("Import CSV", "ghost", None, self._import_csv))
        lay.addStretch(1)
        lay.addWidget(QLabel("Model units"))
        self.defsys = QComboBox()
        for k, lab, *_ in U.SYSTEMS:
            self.defsys.addItem(lab, k)
        i = self.defsys.findData(self.settings.value("defsys", "kg-m-s"))
        self.defsys.setCurrentIndex(max(0, i))
        self.defsys.currentIndexChanged.connect(lambda: self.settings.setValue("defsys", self.defsys.currentData()))
        self.defsys.setToolTip("Unit system assumed for newly opened runs (change per run in the tree)")
        lay.addWidget(self.defsys)
        self.progress = QProgressBar()
        self.progress.setFixedWidth(120)
        self.progress.hide()
        lay.addWidget(self.progress)
        self.proj_chip = QPushButton()
        self.proj_chip.setCursor(Qt.PointingHandCursor)
        self.proj_chip.setToolTip("Project title, logos and author for reports")
        self.proj_chip.setStyleSheet(f"QPushButton {{ border:1px dashed #cfd8c0; border-radius:10px; background:#f6f8f3; padding:2px 10px; font-weight:700; min-height:30px; }}"
                                     f"QPushButton:hover {{ border-color:{GREEN}; background:#eef6dc; }}")
        self.proj_chip.clicked.connect(self._report)
        chip = QHBoxLayout(self.proj_chip)
        chip.setContentsMargins(8, 2, 8, 2)
        chip.setSpacing(6)
        self.chip_sup, self.chip_txt, self.chip_cus = QLabel(), QLabel(), QLabel()
        for w in (self.chip_sup, self.chip_txt, self.chip_cus):
            w.setStyleSheet("background:transparent; border:none;")
            w.setAttribute(Qt.WA_TransparentForMouseEvents)
            chip.addWidget(w)
        lay.addWidget(self.proj_chip)
        lay.addWidget(btn("📄 Report", "charcoal", "Build one HTML report: project, logos, template, attachments", self._report))
        lay.addWidget(btn("Help", "ghost", None, self._help))
        return h

    def _build_left(self):
        w = QWidget()
        w.setObjectName("side")
        lay = QVBoxLayout(w)
        lay.setContentsMargins(10, 10, 10, 10)
        lay.addWidget(h3("Runs / branches"))
        self.tree = QTreeWidget()
        self.tree.setHeaderHidden(True)
        self.tree.itemSelectionChanged.connect(self._branch_changed)
        lay.addWidget(self.tree, 2)
        lay.addWidget(h3("Component"))
        self.comp_list = QListWidget()
        self.comp_list.itemSelectionChanged.connect(self._component_changed)
        lay.addWidget(self.comp_list, 2)
        self.comp_hint = QLabel("")
        self.comp_hint.setObjectName("hint")
        lay.addWidget(self.comp_hint)
        row = QHBoxLayout()
        row.addWidget(h3("Entities"))
        self.ent_count = QLabel("")
        self.ent_count.setObjectName("mute")
        row.addStretch(1)
        row.addWidget(self.ent_count)
        lay.addLayout(row)
        self.ent_filter = QLineEdit()
        self.ent_filter.setPlaceholderText("filter: 1787, 10-20 or text")
        self.ent_filter.textChanged.connect(self._filter_entities)
        lay.addWidget(self.ent_filter)
        self.ent_list = QListWidget()
        self.ent_list.setSelectionMode(QAbstractItemView.ExtendedSelection)
        self.ent_list.setFont(QFont("Consolas", 9))
        self.ent_list.itemDoubleClicked.connect(lambda _: self._plot_selected())
        lay.addWidget(self.ent_list, 3)
        row = QHBoxLayout()
        self.all_runs = QCheckBox("all runs")
        self.all_runs.setToolTip("Plot the same item from every open run")
        row.addWidget(self.all_runs)
        row.addStretch(1)
        row.addWidget(btn("Plot ▶", "green", None, self._plot_selected))
        lay.addLayout(row)
        return w

    def _build_center(self):
        w = QWidget()
        lay = QVBoxLayout(w)
        lay.setContentsMargins(0, 0, 0, 0)
        lay.setSpacing(0)
        # insights strip
        self.ins_frame = QFrame()
        self.ins_frame.setObjectName("insights")
        il = QVBoxLayout(self.ins_frame)
        il.setContentsMargins(12, 8, 12, 10)
        top = QHBoxLayout()
        self.ins_toggle = QPushButton("▾  INSIGHTS")
        self.ins_toggle.setStyleSheet("border:none; background:none; color:#6b7280; font-weight:700; padding:0;")
        self.ins_toggle.setCursor(Qt.PointingHandCursor)
        self.ins_toggle.clicked.connect(self._toggle_insights)
        top.addWidget(self.ins_toggle)
        self.ins_sum = QLabel("")
        top.addWidget(self.ins_sum)
        top.addStretch(1)
        il.addLayout(top)
        self.ins_scroll = QScrollArea()
        self.ins_scroll.setWidgetResizable(True)
        self.ins_scroll.setFrameShape(QFrame.NoFrame)
        self.ins_scroll.setFixedHeight(62)
        self.ins_scroll.setStyleSheet("background: transparent;")
        self.cards_w = QWidget()
        self.cards_lay = QHBoxLayout(self.cards_w)
        self.cards_lay.setContentsMargins(0, 4, 0, 4)
        self.cards_lay.setSpacing(8)
        self.ins_scroll.setWidget(self.cards_w)
        il.addWidget(self.ins_scroll)
        self.ins_frame.hide()
        lay.addWidget(self.ins_frame)
        # page tabs
        tabrow = QHBoxLayout()
        tabrow.setContentsMargins(10, 8, 10, 0)
        self.tabs = QTabBar()
        self.tabs.setTabsClosable(True)
        self.tabs.setExpanding(False)
        self.tabs.currentChanged.connect(self._tab_changed)
        self.tabs.tabCloseRequested.connect(self._close_tab)
        self.tabs.tabBarDoubleClicked.connect(self._rename_page)
        tabrow.addWidget(self.tabs)
        add = QPushButton("+ page")
        add.setStyleSheet(f"border:none; background:none; color:{GREEN_D}; font-weight:700;")
        add.setCursor(Qt.PointingHandCursor)
        add.clicked.connect(lambda: self._new_page())
        tabrow.addWidget(add)
        tabrow.addStretch(1)
        lay.addLayout(tabrow)
        lay.addWidget(self._build_chart_toolbar())
        self.stack = QStackedWidget()
        lay.addWidget(self.stack, 1)
        self.readout = QLabel(" ")
        self.readout.setObjectName("readout")
        self.readout.setTextFormat(Qt.RichText)
        lay.addWidget(self.readout)
        return w

    def _build_chart_toolbar(self):
        f = QFrame()
        f.setObjectName("toolbar")
        v = QVBoxLayout(f)
        v.setContentsMargins(12, 7, 12, 7)
        v.setSpacing(6)
        r1 = QHBoxLayout()
        self.ctitle = QLineEdit()
        self.ctitle.setPlaceholderText("Chart title")
        self.ctitle.setFixedWidth(230)
        self.ctitle.textEdited.connect(self._title_edited)
        r1.addWidget(self.ctitle)
        r1.addSpacing(8)
        self.ucombo = {}
        self.ulabel = {}
        for ax, lab in (("x", "X"), ("y", "Y"), ("y2", "Y₂")):
            l = QLabel(lab)
            l.setStyleSheet("color:#6b7280; font-weight:600;")
            cb = QComboBox()
            cb.setMinimumWidth(72)
            cb.activated.connect(lambda _i, a=ax: self._set_unit(a))
            r1.addWidget(l)
            r1.addWidget(cb)
            self.ucombo[ax], self.ulabel[ax] = cb, l
        r1.addStretch(1)
        r1.addWidget(btn("⬇ CSV", "blue", "Selected curves (or all visible) in the displayed units", self._export_csv))
        r1.addWidget(btn("⬇ PNG", "green", "Save this page as an image", self._save_png))
        v.addLayout(r1)
        r2 = QHBoxLayout()
        self.t_legend = btn("Legend", "tog", "L", lambda: self._toggle_attr("legend"), True)
        self.t_grid = btn("Grid", "tog", "G", lambda: self._toggle_attr("grid"), True)
        self.t_time = btn("Time colour", "tog", "Colour curves by time (T) – best on cross-plots", lambda: self._toggle_attr("time_color"), True)
        self.t_zoom = btn("Zoom", "tog", "Drag a box to zoom", self._zoom_mode, True)
        self.t_pan = btn("Pan", "tog", "Drag to pan", self._pan_mode, True)
        for b in (self.t_legend, self.t_grid, self.t_time, btn("Axes…", "tog", "Axis ranges and labels (or double-click an axis)", lambda: self._axes("x")),
                  btn("Legend ↗", "tog", "Drag the legend anywhere; this puts it back", self._legend_reset),
                  self.t_zoom, self.t_pan, btn("Fit", "tog", "F", self._fit)):
            r2.addWidget(b)
        r2.addSpacing(10)
        lab = QLabel("Layout")
        lab.setStyleSheet("color:#6b7280;")
        r2.addWidget(lab)
        self.layout_btns = {}
        for key, txt in (("1", "1"), ("1x2", "1×2"), ("2x1", "2×1"), ("2x2", "2×2")):
            b = btn(txt, "tog", {"1": "Single plot", "1x2": "Two side by side", "2x1": "Two stacked", "2x2": "2 × 2 grid"}[key],
                    lambda _=False, k=key: self._set_layout(k), True)
            self.layout_btns[key] = b
            r2.addWidget(b)
        r2.addStretch(1)
        v.addLayout(r2)
        return f

    def _section(self, title, color, extra=""):
        f = QFrame()
        f.setObjectName("sec")
        lay = QVBoxLayout(f)
        lay.setContentsMargins(10, 10, 10, 10)
        lay.setSpacing(7)
        hd = QHBoxLayout()
        dot = QLabel()
        dot.setFixedSize(10, 10)
        dot.setStyleSheet(f"background:{color}; border-radius:3px;")
        hd.addWidget(dot)
        t = QLabel(title.upper())
        t.setStyleSheet("font-weight:800; font-size:8.5pt; letter-spacing:1px;")
        hd.addWidget(t)
        hd.addStretch(1)
        x = QLabel(extra)
        x.setStyleSheet("color:#6b7280; font-size:8.5pt;")
        hd.addWidget(x)
        lay.addLayout(hd)
        return f, lay, x

    def _build_right(self):
        outer = QScrollArea()
        outer.setWidgetResizable(True)
        outer.setFrameShape(QFrame.NoFrame)
        w = QWidget()
        w.setObjectName("side")
        lay = QVBoxLayout(w)
        lay.setContentsMargins(10, 10, 10, 10)
        lay.setSpacing(10)

        sec, sl, self.curve_count = self._section("Curves", GREEN)
        self.curve_list = QListWidget()
        self.curve_list.setSelectionMode(QAbstractItemView.ExtendedSelection)
        self.curve_list.itemSelectionChanged.connect(self._curve_selection_changed)
        self.curve_list.setMinimumHeight(130)
        sl.addWidget(self.curve_list)
        row = QHBoxLayout()
        row.addWidget(btn("Select all", None, "Ctrl+A", lambda: self.curve_list.selectAll()))
        row.addWidget(btn("Copy to…", None, None, self._copy_to))
        row.addStretch(1)
        row.addWidget(btn("Delete", "danger", "Del", self._delete_curves))
        sl.addLayout(row)
        note = QLabel("<b>L/R</b> puts a curve on the left or right y axis. Ctrl-click selects several; badges show order. Double-click renames.")
        note.setWordWrap(True)
        note.setStyleSheet("color:#6b7280; font-size:8.5pt;")
        sl.addWidget(note)
        lay.addWidget(sec)

        sec, sl, _ = self._section("Filters", BLUE, "time units automatic")
        chips = QHBoxLayout()
        chips.setSpacing(5)
        for cls in (60, 180, 600, 1000):
            chips.addWidget(btn(f"CFC {cls}", "chip", f"SAE J211 CFC {cls}", lambda _=False, c=cls: self._apply_filter("cfc", c)))
        sl.addLayout(chips)
        grid = QGridLayout()
        grid.setHorizontalSpacing(6)
        self.cfc_edit, self.lp_edit, self.ma_edit = QLineEdit("60"), QLineEdit("300"), QLineEdit("5")
        for r, (lab, ed, kind) in enumerate((("CFC class (SAE J211)", self.cfc_edit, "cfc"),
                                              ("Butterworth low-pass, Hz", self.lp_edit, "lp"),
                                              ("Moving average, points", self.ma_edit, "ma"))):
            l = QLabel(lab)
            l.setStyleSheet("color:#6b7280;")
            ed.setFixedWidth(70)
            grid.addWidget(l, r, 0)
            grid.addWidget(ed, r, 1)
            grid.addWidget(btn("Apply", "blue", None, lambda _=False, k=kind, e=ed: self._apply_filter(k, e.text())), r, 2)
        sl.addLayout(grid)
        lay.addWidget(sec)

        sec, sl, _ = self._section("Math", VIOLET)
        self.op_combo = QComboBox()
        self.op_combo.addItems(list(MATH))
        self.op_combo.currentTextChanged.connect(self._op_changed)
        sl.addWidget(self.op_combo)
        self.op_help = QLabel()
        self.op_help.setWordWrap(True)
        self.op_help.setStyleSheet("color:#6b7280; font-size:8.5pt;")
        sl.addWidget(self.op_help)
        self.param_form = QFormLayout()
        sl.addLayout(self.param_form)
        self.param_edits: list[QLineEdit] = []
        row = QHBoxLayout()
        self.hide_src = QCheckBox("hide inputs")
        row.addWidget(self.hide_src)
        row.addStretch(1)
        row.addWidget(btn("Apply", "violet", None, self._apply_math))
        sl.addLayout(row)
        lay.addWidget(sec)

        sec, sl, _ = self._section("Measure", AMBER)
        row = QHBoxLayout()
        row.addWidget(btn("Statistics", "amber", None, self._show_stats))
        row.addWidget(btn("Crush metrics (F–d)", "amber", None, self._show_crush))
        sl.addLayout(row)
        self.stroke_edit = QLineEdit()
        self.stroke_edit.setPlaceholderText("stroke limit in x-axis units (optional)")
        sl.addWidget(self.stroke_edit)
        self.out = QPlainTextEdit()
        self.out.setObjectName("out")
        self.out.setReadOnly(True)
        self.out.setMinimumHeight(150)
        sl.addWidget(self.out)
        row = QHBoxLayout()
        n = QLabel("Values are in the axis units shown.")
        n.setStyleSheet("color:#6b7280; font-size:8.5pt;")
        row.addWidget(n)
        row.addStretch(1)
        row.addWidget(btn("Clear", "ghost", None, self.out.clear))
        sl.addLayout(row)
        lay.addWidget(sec)
        lay.addStretch(1)
        outer.setWidget(w)
        outer.setHorizontalScrollBarPolicy(Qt.ScrollBarAlwaysOff)
        outer.setMinimumWidth(340)
        self._op_changed(self.op_combo.currentText())
        return outer

    def _shortcuts(self):
        for key, fn in ((QKeySequence.Open, self._open_dialog), ("Ctrl+T", lambda: self._new_page()),
                        (QKeySequence.Delete, self._delete_curves), ("F", self._fit), ("G", lambda: self._toggle_attr("grid", True)),
                        ("L", lambda: self._toggle_attr("legend", True)), ("T", lambda: self._toggle_attr("time_color", True)),
                        ("Ctrl+S", self._save_png), ("Ctrl+E", self._export_csv)):
            a = QAction(self)
            a.setShortcut(key)
            a.triggered.connect(fn)
            self.addAction(a)

    # ------------------------------------------------------------ helpers
    def status(self, msg, err=False):
        self.statusBar().setStyleSheet(f"background:white; color:{RED if err else '#6b7280'}; font-weight:{600 if err else 400};")
        self.statusBar().showMessage(msg, 10000)

    @property
    def page(self) -> PlotPage:
        return self.stack.currentWidget()

    @property
    def panel(self) -> Panel:
        return self.page.panel

    # ------------------------------------------------------------- pages
    def _new_page(self, title=None):
        title = title or f"Page {self.stack.count() + 1}"
        p = PlotPage(title, self._focus_panel, self._on_move)
        self.stack.addWidget(p)
        self.tabs.addTab(title.replace("&", "&&"))
        self.tabs.setCurrentIndex(self.tabs.count() - 1)
        self.stack.setCurrentWidget(p)
        self._refresh_all()
        return p

    def _tab_changed(self, i):
        if 0 <= i < self.stack.count():
            self.stack.setCurrentIndex(i)
            self._sel_order = []
            self._refresh_all()

    def _close_tab(self, i):
        if self.stack.count() <= 1:
            return
        w = self.stack.widget(i)
        self.stack.removeWidget(w)
        w.deleteLater()
        self.tabs.removeTab(i)

    def _rename_page(self, i):
        if i < 0:
            return
        pg = self.stack.widget(i)
        t, ok = QInputDialog.getText(self, "Rename page", "Name:", text=pg.title)
        if ok and t:
            pg.title = t
            self.tabs.setTabText(i, t.replace("&", "&&"))

    def _set_layout(self, key):
        self.page.set_layout(key)
        self._refresh_all()

    def _focus_panel(self, page, event):
        hit = None
        for i, p in enumerate(page.panels):
            if event.inaxes is not None and event.inaxes in (p.ax, p.ax2):
                hit = i
        if getattr(event, "dblclick", False):
            return self._double_click(page, event, hit)
        if hit is not None and hit != page.active:
            page.active = hit
            self._sel_order = []
            page.redraw()
            self._refresh_all(redraw=False)

    def _double_click(self, page, event, hit):
        """Inside the plot: fit (or reset a dragged legend); on an axis: edit its range."""
        if hit is not None:
            p = page.panels[hit]
            page.active = hit
            if p._leg is not None and p._leg.contains(event)[0]:
                p.legend_loc = None
                page.redraw()
                return
            return self._fit()
        best = None
        for i, p in enumerate(page.panels):
            bb = p.ax.get_window_extent()
            x, y = event.x, event.y
            margin = 70
            if bb.x0 <= x <= bb.x1 and bb.y0 - margin <= y < bb.y0:
                cand = "x"
            elif bb.y0 <= y <= bb.y1 and bb.x0 - margin <= x < bb.x0:
                cand = "y"
            elif bb.y0 <= y <= bb.y1 and bb.x1 < x <= bb.x1 + margin:
                cand = "y2" if p.has_y2() else "y"
            elif bb.x0 <= x <= bb.x1 and bb.y1 < y <= bb.y1 + 30:
                cand = "title"
            else:
                continue
            best = (i, cand)
        if best is None:
            return
        page.active = best[0]
        self._sel_order = []
        self._refresh_all()
        if best[1] == "title":
            self.ctitle.setFocus()
            self.ctitle.selectAll()
        else:
            self._axes(best[1])

    def _refresh_all(self, redraw=True):
        if redraw:
            self.page.redraw()
        self._refresh_curve_list()
        self._refresh_toolbar()

    def _refresh_toolbar(self):
        p, pg = self.panel, self.page
        self.ctitle.setText(p.title)
        for ax in ("x", "y", "y2"):
            dim = p.axis_dim(ax)
            cb = self.ucombo[ax]
            cb.blockSignals(True)
            cb.clear()
            lst = U.units_for(None if dim == "none-set" else dim)
            for nm, _ in lst:
                cb.addItem(nm)
            cb.setCurrentText(p.unit(ax)[0])
            cb.setEnabled(len(lst) > 1)
            cb.blockSignals(False)
            show = ax == "x" or dim != "none-set"
            cb.setVisible(show)
            self.ulabel[ax].setVisible(show)
        self.t_legend.setChecked(p.legend)
        self.t_grid.setChecked(p.grid)
        self.t_time.setChecked(p.time_color)
        for k, b in self.layout_btns.items():
            b.setChecked(k == pg.layout_key)

    def _title_edited(self, text):
        self.panel.title = text
        if len(self.page.panels) == 1:
            self.page.title = text
            self.tabs.setTabText(self.tabs.currentIndex(), text.replace("&", "&&"))
        self.page.redraw()

    def _set_unit(self, ax):
        self.panel.unit_sel[ax] = self.ucombo[ax].currentText()
        self.page.redraw(keep_view=False)

    def _toggle_attr(self, attr, flip_button=False):
        p = self.panel
        setattr(p, attr, not getattr(p, attr))
        p._sig = None if attr == "time_color" else p._sig
        self.page.redraw()
        self._refresh_toolbar()
        if attr == "time_color" and p.time_color and not any(c.t is not None and not U.same(c.xdim, U.D["time"]) for c in p.curves):
            self.status("Time colouring is most useful on cross-plots (e.g. force vs displacement)")

    def _axes(self, focus="x"):
        if AxesDialog(self, self.panel, focus).exec():
            self.page.redraw()

    def _legend_reset(self):
        self.panel.legend_loc = None
        self.page.redraw()

    def _zoom_mode(self):
        self.page.nav.zoom()
        self.t_pan.setChecked(False)

    def _pan_mode(self):
        self.page.nav.pan()
        self.t_zoom.setChecked(False)

    def _fit(self):
        self.panel.lims = {}
        self.page.redraw(keep_view=False)

    # ------------------------------------------------------------- runs
    def _open_dialog(self):
        paths, _ = QFileDialog.getOpenFileNames(self, "Open binout", "", "binout (binout*);;All files (*)")
        if paths:
            self.open_binout(sorted(paths)[0])

    def _open_folder(self):
        d = QFileDialog.getExistingDirectory(self, "Folder with runs")
        if not d:
            return
        found = []
        for root, _dirs, files in os.walk(d):
            if "binout" in files or any(f.startswith("binout") and f[6:].isdigit() for f in files):
                found.append(os.path.join(root, "binout"))
        if not found:
            self.status("No binout files in that folder", True)
        for f in sorted(found):
            self.open_binout(f)

    def open_binout(self, path):
        try:
            self.progress.show()
            self.progress.setRange(0, 0)
            QApplication.processEvents()
            b = Binout(path)
        except (BinoutError, OSError) as e:
            self.status(f"Open failed: {e}", True)
            return
        finally:
            self.progress.hide()
        folder = os.path.basename(os.path.dirname(os.path.abspath(b.files[0]))) or "run"
        label, k = folder, 2
        while label in self.runs:
            label, k = f"{folder} ({k})", k + 1
        system = self.defsys.currentData()
        self.runs[label] = {"b": b, "system": system, "cards": insights(b, system)}
        self._render_tree()
        self._render_insights()
        self.status(f"Opened {label}: {len(b.files)} file(s), {len(b.branches())} branches")

    def _render_tree(self):
        self.tree.clear()
        for label, run in self.runs.items():
            b = run["b"]
            top = QTreeWidgetItem([label])
            top.setToolTip(0, b.files[0])
            top.setData(0, Qt.UserRole, (label, None))
            f = top.font(0)
            f.setBold(True)
            top.setFont(0, f)
            self.tree.addTopLevelItem(top)
            sysi = QTreeWidgetItem([""])
            sysi.setData(0, Qt.UserRole, (label, None))
            sysi.setFlags(Qt.ItemIsEnabled)
            top.addChild(sysi)
            cb = QComboBox()
            for k, lab, *_ in U.SYSTEMS:
                cb.addItem(lab, k)
            cb.setCurrentIndex(cb.findData(run["system"]))
            cb.setStyleSheet("font-size:8pt; padding:1px 4px;")
            cb.setToolTip("Model unit system of this run")
            cb.currentIndexChanged.connect(lambda _i, lb=label, c=cb: self._set_run_system(lb, c.currentData()))
            self.tree.setItemWidget(sysi, 0, cb)
            nodes = {}
            for br in b.branches():
                parent, parts = top, br.split("/")
                for d in range(len(parts)):
                    key = "/".join(parts[:d + 1])
                    if key not in nodes:
                        it = QTreeWidgetItem([parts[d]])
                        it.setData(0, Qt.UserRole, (label, key if key in b.branches() else None))
                        parent.addChild(it)
                        nodes[key] = it
                    parent = nodes[key]
            self.tree.expandAll()

    def _set_run_system(self, label, system):
        run = self.runs[label]
        run["system"] = system
        run["cards"] = insights(run["b"], system)
        self._render_insights()
        self.status(f"{label}: units set to {U.SYSTEM_LABEL[system]}. Curves plotted from now on use it.")

    def _branch_changed(self):
        items = self.tree.selectedItems()
        self.comp_list.clear()
        self.ent_list.clear()
        self.ent_count.setText("")
        if not items:
            return
        run, br = items[0].data(0, Qt.UserRole)
        self._branch = (run, br)
        if not br:
            return
        comps = self.runs[run]["b"].components(br)
        self.comp_list.addItems([c for c in comps if c not in SKIP] + (["time"] if "time" in comps else []))
        if self.comp_list.count():
            self.comp_list.setCurrentRow(0)

    def _component_changed(self):
        run, br = self._branch
        items = self.comp_list.selectedItems()
        self.ent_list.clear()
        if not br or not items:
            return
        b, comp = self.runs[run]["b"], items[0].text()
        try:
            labels = b.column_labels(br, comp)
        except BinoutError as e:
            self.status(str(e), True)
            return
        names = b.entity_names(br)
        for lab in labels:
            try:
                nm = names.get(int(lab.split()[0]), "")
            except ValueError:
                nm = ""
            it = QListWidgetItem(f"{lab}   {nm}" if nm else lab)
            it.setData(Qt.UserRole, lab)
            self.ent_list.addItem(it)
        if self.ent_list.count() == 1:
            self.ent_list.setCurrentRow(0)
        self.ent_count.setText(str(len(labels)))
        dim, q = U.guess(comp)
        self.comp_hint.setText(f"{q or 'value'} · {' / '.join(u for u, _ in U.units_for(dim)[:3])}" if dim else "units unknown (plotted as model units)")
        self._filter_entities(self.ent_filter.text())

    def _filter_entities(self, text):
        text = text.strip().lower()
        rng = None
        if "-" in text:
            try:
                rng = tuple(int(v) for v in text.split("-", 1))
            except ValueError:
                rng = None
        for i in range(self.ent_list.count()):
            it = self.ent_list.item(i)
            if not text:
                hide = False
            elif rng:
                try:
                    v = int(it.data(Qt.UserRole).split()[0])
                    hide = not (rng[0] <= v <= rng[1])
                except ValueError:
                    hide = True
            else:
                hide = text not in it.text().lower()
            it.setHidden(hide)

    def read_curves(self, run_label, br, comp, wanted=None) -> list[Curve]:
        run = self.runs[run_label]
        b, system = run["b"], run["system"]
        if br not in b.branches() or comp not in b.components(br):
            return []
        labels = b.column_labels(br, comp)
        A = b.read(br, comp)
        t = b.time(br) * U.to_si(system, U.D["time"])
        dim, q = U.guess(comp)
        ys = U.to_si(system, dim)
        out = []
        for lab in (wanted if wanted is not None else labels):
            if lab not in labels:
                continue
            name = f"{comp} {lab}" if len(labels) > 1 else comp
            if len(self.runs) > 1:
                name = f"{run_label}: {name}"
            out.append(Curve(t, A[:, labels.index(lab)] * ys, name=name, xdim=U.D["time"], ydim=dim, yq=q,
                             source=f"{run_label}:{br}/{comp}/{lab}"))
        return out

    def _plot_selected(self):
        run, br = self._branch
        comps = self.comp_list.selectedItems()
        if not br or not comps:
            return self.status("Pick a branch and component first", True)
        ents = [it for it in self.ent_list.selectedItems() if not it.isHidden()]
        if not ents and self.ent_list.count() == 1:
            ents = [self.ent_list.item(0)]
        if not ents:
            return self.status("Select one or more entities", True)
        if len(ents) > 200 and QMessageBox.question(self, "Many curves", f"Plot {len(ents)} curves?") != QMessageBox.Yes:
            return
        wanted = [it.data(Qt.UserRole) for it in ents]
        n = 0
        for r in (list(self.runs) if self.all_runs.isChecked() else [run]):
            for c in self.read_curves(r, br, comps[0].text(), wanted):
                self.page.add(c)
                n += 1
        self._refresh_all()
        self.status(f"Plotted {n} curve(s)")

    def _import_csv(self):
        paths, _ = QFileDialog.getOpenFileNames(self, "Import CSV", "", "CSV (*.csv);;All files (*)")
        for path in paths:
            try:
                for c in cm.from_csv(path):
                    self.page.add(c)
            except Exception as e:  # noqa: BLE001 - show any parse problem
                self.status(f"{os.path.basename(path)}: {e}", True)
        self._refresh_all()

    # ---------------------------------------------------------- insights
    def _render_insights(self):
        while self.cards_lay.count():
            it = self.cards_lay.takeAt(0)
            if it.widget():
                it.widget().deleteLater()
        cards = [(label, c) for label, r in self.runs.items() for c in r["cards"]]
        self.ins_frame.setVisible(bool(cards))
        bad = sum(c["level"] == "bad" for _, c in cards)
        warn = sum(c["level"] == "warn" for _, c in cards)
        if bad:
            self.ins_sum.setText(f"<span style='background:#ffe9e9;color:{RED};border-radius:8px;padding:1px 8px;font-weight:700'>&nbsp;{bad} issue{'s' if bad > 1 else ''}&nbsp;</span>")
        elif warn:
            self.ins_sum.setText(f"<span style='background:#fff4dc;color:#8a5a00;font-weight:700'>&nbsp;{warn} to review&nbsp;</span>")
        else:
            self.ins_sum.setText(f"<span style='background:#eef6dc;color:{GREEN_DD};font-weight:700'>&nbsp;all checks passed&nbsp;</span>")
        for label, c in cards:
            self.cards_lay.addWidget(InsightCard(c, label, len(self.runs) > 1, self._plot_evidence))
        self.cards_lay.addStretch(1)

    def _toggle_insights(self):
        vis = not self.ins_scroll.isVisible()
        self.ins_scroll.setVisible(vis)
        self.ins_toggle.setText(("▾" if vis else "▸") + "  INSIGHTS")

    def _plot_evidence(self, run, card):
        pg = self._new_page(card["title"])
        for comp in card["plot"]["comps"]:
            for c in self.read_curves(run, card["plot"]["branch"], comp, card["plot"].get("ids")):
                pg.add(c)
        self._refresh_all()

    # ------------------------------------------------------- curve list
    def _refresh_curve_list(self):
        self.curve_list.blockSignals(True)
        self.curve_list.clear()
        p = self.panel
        for c in p.curves:
            it = QListWidgetItem()
            it.setData(Qt.UserRole, c.uid)
            it.setSizeHint(QSize(100, 26))
            self.curve_list.addItem(it)
            self.curve_list.setItemWidget(it, self._curve_row(p, c))
        for i in range(self.curve_list.count()):
            if self.curve_list.item(i).data(Qt.UserRole) in self._sel_order:
                self.curve_list.item(i).setSelected(True)
        self.curve_list.blockSignals(False)
        self._sel_order = [u for u in self._sel_order if any(c.uid == u for c in p.curves)]
        self.curve_count.setText(f"{len(self._sel_order)}/{len(p.curves)} selected" if p.curves else "")

    def _curve_row(self, p: Panel, c: Curve):
        w = QWidget()
        w.setStyleSheet("background: transparent;")
        lay = QHBoxLayout(w)
        lay.setContentsMargins(4, 0, 4, 0)
        lay.setSpacing(6)
        cb = QCheckBox()
        cb.setChecked(p.visible.get(c.uid, True))
        cb.toggled.connect(lambda on, u=c.uid: (p.visible.__setitem__(u, on), self.page.redraw(), self._refresh_toolbar()))
        lay.addWidget(cb)
        sw = QPushButton()
        sw.setFixedSize(30, 18)
        st = p.style(c)
        sw.setIcon(_line_icon(p.colors[c.uid], st["dash"], min(st["width"], 3.5), 24, 12))
        sw.setIconSize(QSize(24, 12))
        sw.setStyleSheet("background:white; border:1px solid #e4e8de; border-radius:5px; padding:0;")
        sw.setToolTip("Colour, line style and width")
        sw.clicked.connect(lambda _=False, cc=c, b=sw: self._style_popup(cc, b))
        lay.addWidget(sw)
        name = QLabel(c.name)
        name.setToolTip(f"{c.source}\n{' → '.join(c.history) or 'raw'}\n{c.yq or 'y'} vs {c.xq or 'x'} · {len(c)} points\nDouble-click to rename")
        name.setMinimumWidth(40)
        name.setSizePolicy(QSizePolicy.Ignored, QSizePolicy.Preferred)
        name.mouseDoubleClickEvent = lambda _e, cc=c: self._rename_curve(cc)
        lay.addWidget(name, 1)
        if c.uid in self._sel_order and len(self._sel_order) > 1:
            o = QLabel(str(self._sel_order.index(c.uid) + 1))
            o.setStyleSheet(f"background:{GREEN_D}; color:white; border-radius:7px; padding:0 5px; font-size:7.5pt; font-weight:700;")
            lay.addWidget(o)
        ax = btn("R" if p.axis.get(c.uid) == "y2" else "L", "axis", "Left or right y axis (click to switch)", checkable=True)
        ax.setChecked(p.axis.get(c.uid) == "y2")
        ax.clicked.connect(lambda _=False, u=c.uid: self._switch_axis(u))
        lay.addWidget(ax)
        return w

    def _switch_axis(self, uid):
        p = self.panel
        p.axis[uid] = "y" if p.axis.get(uid) == "y2" else "y2"
        self.page.redraw(keep_view=False)
        self._refresh_all(redraw=False)

    def _style_popup(self, c, anchor):
        pop = StyleDialog(self, self.panel, c, lambda: (self.page.redraw(), self._refresh_curve_list()))
        pop.adjustSize()
        pos = anchor.mapToGlobal(anchor.rect().bottomLeft())
        pop.move(pos.x() - pop.width() + 40, pos.y() + 4)
        pop.show()

    def _pick_color(self, uid):
        col = QColorDialog.getColor(QColor(self.panel.colors[uid]), self)
        if col.isValid():
            self.panel.colors[uid] = col.name()
            self._refresh_all()

    def _rename_curve(self, c):
        t, ok = QInputDialog.getText(self, "Rename curve", "Name:", text=c.name)
        if ok and t:
            c.name = t
            self._refresh_all()

    def _curve_selection_changed(self):
        sel = {it.data(Qt.UserRole) for it in self.curve_list.selectedItems()}
        self._sel_order = [u for u in self._sel_order if u in sel] + [u for u in sel if u not in self._sel_order]
        p = self.panel
        self.curve_count.setText(f"{len(self._sel_order)}/{len(p.curves)} selected" if p.curves else "")
        # refresh order badges without losing the selection
        for i in range(self.curve_list.count()):
            it = self.curve_list.item(i)
            c = next(k for k in p.curves if k.uid == it.data(Qt.UserRole))
            self.curve_list.setItemWidget(it, self._curve_row(p, c))

    def _selected(self) -> list[Curve]:
        by = {c.uid: c for c in self.panel.curves}
        return [by[u] for u in self._sel_order if u in by]

    def _select(self, uids):
        self._sel_order = list(uids)
        self._refresh_curve_list()

    def _delete_curves(self):
        self.page.remove(set(self._sel_order))
        self._sel_order = []
        self._refresh_all()

    def _copy_to(self):
        sel = self._selected()
        if not sel:
            return self.status("Select curves to copy", True)
        targets = ["<new page>"]
        refs = [None]
        for i in range(self.stack.count()):
            pg = self.stack.widget(i)
            for j, p in enumerate(pg.panels):
                targets.append(f"{pg.title}" + (f" · panel {j + 1}" if len(pg.panels) > 1 else ""))
                refs.append((i, j))
        choice, ok = QInputDialog.getItem(self, "Copy to", "Target:", targets, 0, False)
        if not ok:
            return
        ref = refs[targets.index(choice)]
        if ref is None:
            pg = self._new_page()
            ref = (self.stack.indexOf(pg), 0)
        pg = self.stack.widget(ref[0])
        for c in sel:
            pg.add(c.derive(c.x, c.y, "copy", name=c.name, t=c.t), pg.panels[ref[1]])
        pg.active = ref[1]
        self.tabs.setCurrentIndex(ref[0])
        self._refresh_all()

    # ------------------------------------------------------- math/filters
    def _op_changed(self, name):
        kind, params, hlp = MATH[name]
        while self.param_form.rowCount():
            self.param_form.removeRow(0)
        self.param_edits = []
        for lab, default in params:
            e = QLineEdit(default)
            self.param_form.addRow(lab, e)
            self.param_edits.append(e)
        need = {"single": "each selected curve", "multi": "select 2+ curves", "pair": "select x curve, then y curve (Ctrl-click)"}[kind]
        self.op_help.setText(f"{hlp} — {need}" if hlp else need)

    def _add_results(self, res, sel):
        if self.hide_src.isChecked():
            for c in sel:
                self.panel.visible[c.uid] = False
        for c in res:
            self.page.add(c)
        self._sel_order = [c.uid for c in res]
        self._refresh_all()

    def _apply_math(self):
        name = self.op_combo.currentText()
        kind = MATH[name][0]
        sel, p = self._selected(), self.panel
        try:
            v = [_f(e.text()) for e in self.param_edits]
        except ValueError:
            return self.status("Parameters must be numbers", True)
        ux = p.unit("x")[1]
        try:
            if kind == "single":
                if not sel:
                    raise ValueError("select at least one curve")
                fn = {"Integrate": lambda c: cm.integrate(c, v[0]), "Differentiate": cm.differentiate,
                      "Scale": lambda c: cm.scale(c, v[0], v[1]),
                      "Offset (display units)": lambda c: cm.offset(c, v[0] * ux, v[1] * p.unit(p.axis.get(c.uid, "y"))[1]),
                      "Zero at start": cm.zero_start, "Absolute value": cm.absolute, "Negate": cm.negate,
                      "Clip x range (display units)": lambda c: cm.window(c, v[0] * ux, v[1] * ux),
                      "Resample (uniform)": lambda c: cm.resample(c)}[name]
                res = [fn(c) for c in sel]
            elif kind == "multi":
                if len(sel) < 2:
                    raise ValueError("select two or more curves (Ctrl-click)")
                res = [cm.combine(sel, MULTI[name])]
            else:
                if len(sel) != 2:
                    raise ValueError("select exactly two curves: x first, then y")
                res = [cm.crossplot(sel[0], sel[1])]
                if any(not U.same(c.xdim, res[0].xdim) for c in p.curves):
                    pg = self._new_page(f"{res[0].yq or 'y'} vs {res[0].xq or 'x'}")
                    pg.add(res[0])
                    self._sel_order = [res[0].uid]
                    self._refresh_all()
                    return self.status(f"{name}: opened on a new page (x axis is {res[0].xq or 'not time'})")
        except Exception as e:  # noqa: BLE001
            return self.status(f"{name}: {e}", True)
        self._add_results(res, sel)
        r0 = res[0]
        side = " on the right axis" if self.panel.axis.get(r0.uid) == "y2" else ""
        self.status(f"{name}: {len(res)} new curve(s)" + (f" · {r0.yq} [{U.units_for(r0.ydim)[0][0]}]{side}" if r0.yq else ""))

    def _apply_filter(self, kind, val):
        sel = self._selected()
        if not sel:
            return self.status("Select curves to filter", True)
        try:
            val = float(val)
            fn = {"cfc": lambda c: cm.cfc(c, val), "lp": lambda c: cm.butterworth(c, val), "ma": lambda c: cm.moving_average(c, int(val))}[kind]
            res = [fn(c) for c in sel]
        except Exception as e:  # noqa: BLE001
            return self.status(str(e), True)
        self._add_results(res, sel)
        self.status({"cfc": f"CFC {val:g}", "lp": f"Low-pass {val:g} Hz", "ma": f"Moving average {val:g}"}[kind] + f": {len(res)} curve(s)")

    def _show_stats(self):
        p = self.panel
        for c in self._selected() or p.curves[:1]:
            ux, uy = p.unit("x"), p.unit(p.axis.get(c.uid, "y"))
            s = cm.stats(c)
            self.out.appendPlainText(f"── {c.name}  [{uy[0]} vs {ux[0]}]")
            self.out.appendPlainText(f"  {'points':<16} {s['points']}")
            self.out.appendPlainText(f"  {'x range':<16} {fmt(s['x range'][0] / ux[1])} … {fmt(s['x range'][1] / ux[1])}")
            for k in ("max", "min"):
                self.out.appendPlainText(f"  {k:<16} {fmt(s[k][0] / uy[1])}  at x = {fmt(s[k][1] / ux[1])}")
            self.out.appendPlainText(f"  {'final':<16} {fmt(s['final'] / uy[1])}")
            self.out.appendPlainText(f"  {'area (∫y dx)':<16} {fmt(s['area (∫y dx)'] / uy[1] / ux[1])} {uy[0]}·{ux[0]}")
            self.out.appendPlainText(f"  {'mean':<16} {fmt(s['mean (area/span)'] / uy[1])}")
            self.out.appendPlainText(f"  {'rms':<16} {fmt(s['rms'] / uy[1])}")

    def _show_crush(self):
        p = self.panel
        sel = self._selected()
        if not sel:
            return self.out.appendPlainText("Select a force–displacement curve (make one with Cross-plot).")
        for c in sel:
            ux, uy = p.unit("x"), p.unit(p.axis.get(c.uid, "y"))
            stroke = None
            if self.stroke_edit.text().strip():
                try:
                    stroke = _f(self.stroke_edit.text()) * ux[1]
                except ValueError:
                    pass
            eu = U.units_for(U.add(c.xdim, c.ydim))[0]
            m = cm.crush_metrics(c, stroke)
            self.out.appendPlainText(f"── {c.name}" + (f"  (to {self.stroke_edit.text()} {ux[0]})" if stroke else ""))
            for lab, val, u in (("max displacement", m["max displacement (loading)"], ux),
                                ("energy (loading)", m["energy absorbed (loading)"], eu),
                                ("net energy (all)", m["net energy (whole curve)"], eu),
                                ("peak force", m["peak force"], uy), ("mean crush force", m["mean crush force"], uy)):
                self.out.appendPlainText(f"  {lab:<18} {fmt(val / u[1])} {u[0]}")
            self.out.appendPlainText(f"  {'CFE (MCF/peak)':<18} {fmt(m['crush force efficiency (MCF/peak)'])}")

    # ------------------------------------------------------------ hover
    def _on_move(self, page, e):
        if e.inaxes is None or e.xdata is None:
            return
        p = next((q for q in page.panels if e.inaxes in (q.ax, q.ax2)), None)
        if p is None:
            return
        ux = p.unit("x")
        parts = []
        tu = next((u for u in U.units_for(U.D["time"]) if u[0] == p.unit_sel.get("x")), ("ms", 1e-3))
        for c in [k for k in p.curves if p.visible.get(k.uid, True)][:6]:
            ax = p.axis.get(c.uid, "y")
            uy = p.unit(ax)
            axo = p.ax2 if ax == "y2" and p.ax2 else p.ax
            xd = c.x / ux[1]
            if xd.size == 0 or not (xd.min() <= e.xdata <= xd.max()):
                continue
            if np.all(np.diff(c.x) >= 0):
                txt = f"<b>{fmt(cm.value_at(c, e.xdata * ux[1]) / uy[1])}</b> {uy[0]}"
            else:
                pts = axo.transData.transform(np.column_stack([xd, c.y / uy[1]]))
                i = int(np.argmin((pts[:, 0] - e.x) ** 2 + (pts[:, 1] - e.y) ** 2))
                tt = f" @ t={fmt(c.t[i] / tu[1])} {tu[0]}" if c.t is not None else ""
                txt = f"<b>({fmt(xd[i])}, {fmt(c.y[i] / uy[1])})</b> {uy[0]}{tt}"
            parts.append(f"<span style='color:{p.colors[c.uid]}'>●</span> {_html.escape(c.name[:28])}: {txt}")
        self.readout.setText(f"x = <b>{fmt(e.xdata)}</b> {ux[0]}" + ("  │  " + "   ".join(parts) if parts else ""))

    # ------------------------------------------------------------ export
    def _export_csv(self):
        p = self.panel
        curves = self._selected() or [c for c in p.curves if p.visible.get(c.uid, True)]
        if not curves:
            return
        path, _ = QFileDialog.getSaveFileName(self, "Export CSV", f"{p.title or 'curves'}.csv", "CSV (*.csv)")
        if path:
            cm.to_csv(curves, path, units=lambda c: {"x": p.unit("x"), "y": p.unit(p.axis.get(c.uid, "y"))})
            self.status(f"Wrote {len(curves)} curve(s) to {path} in the displayed units")

    def _save_png(self):
        path, _ = QFileDialog.getSaveFileName(self, "Save plot", f"{self.page.title}.png", "PNG (*.png);;PDF (*.pdf);;SVG (*.svg)")
        if path:
            self.page.fig.savefig(path, dpi=200, facecolor="white")
            self.status(f"Saved {path}")

    def save_project(self):
        self.settings.setValue("project", json.dumps(self.project))
        self._render_project_chip()

    def _render_project_chip(self):
        from PySide6.QtGui import QPixmap
        pr = self.project
        for lbl, k in ((self.chip_sup, "supplier"), (self.chip_cus, "customer")):
            lg = pr.get(k)
            if lg and lg.get("data"):
                pm = QPixmap()
                pm.loadFromData(base64.b64decode(lg["data"].split(",", 1)[1]))
                lbl.setPixmap(pm.scaledToHeight(22, Qt.SmoothTransformation))
                lbl.show()
            else:
                lbl.hide()
        has = pr.get("title") or pr.get("customer") or pr.get("supplier")
        self.chip_txt.setText(_html.escape(pr.get("title") or "Project") if has else "<span style='color:#6b7280;font-weight:500'>＋ Project title &amp; logos</span>")
        self.proj_chip.setMinimumWidth(self.proj_chip.layout().sizeHint().width())

    def _curve_rows(self, p: Panel):
        rows = []
        for c in p.curves:
            if not p.visible.get(c.uid, True):
                continue
            ux, uy = p.unit("x"), p.unit(p.axis.get(c.uid, "y"))
            s = cm.stats(c)
            rows.append({"name": c.name, "color": p.colors[c.uid], "unit": uy[0],
                         "max": f"{fmt(s['max'][0] / uy[1])} @ {fmt(s['max'][1] / ux[1])} {ux[0]}",
                         "min": fmt(s["min"][0] / uy[1]), "final": fmt(s["final"] / uy[1]), "ops": " → ".join(c.history) or "raw"})
        return rows

    def build_report(self, layout="doc", pages=None, checks=True, notes=True, hide_supplier=False) -> str:
        idx = range(self.stack.count()) if pages is None else pages
        pgs = []
        for i in idx:
            pg = self.stack.widget(i)
            pgs.append({"title": pg.title, "img": "data:image/png;base64," + base64.b64encode(pg.png_bytes(160)).decode(),
                        "rows": [r for p in pg.panels for r in self._curve_rows(p)]})
        runs = [{"label": label, "system": U.SYSTEM_LABEL[r["system"]], "files": ", ".join(os.path.basename(f) for f in r["b"].files),
                 "cards": r["cards"]} for label, r in self.runs.items()]
        now = _dt.datetime.now().astimezone()
        return render_report({
            "layout": layout, "template": self.template, "project": self.project,
            "generated": f"{now:%b %d, %Y %I:%M %p} ({now.tzname()})", "pages": pgs, "runs": runs,
            "notes": self.out.toPlainText().strip(), "attachments": self.attachments,
            "include": {"checks": checks, "notes": notes, "hideSupplierOnSlides": hide_supplier},
            "runsLine": ("Runs: " + ", ".join(self.runs)) if self.runs else "",
        })

    def _report(self):
        ReportDialog(self).exec()

    def _help(self):
        QMessageBox.information(self, "BinView", (
            "Self-contained LS-DYNA binout post-processor.\n\n"
            "• Units: set the model unit system per run (in the tree). Each axis has its own unit\n"
            "  above the chart (J → kJ, N → kN, s → ms).\n"
            "• Insights: automatic checks; 'Plot ▸' opens the evidence.\n"
            "• Two y axes: a different quantity goes on the right axis automatically; L/R switches it.\n"
            "• F–d and energy: cross-plot displacement (1st) and force (2nd), then Integrate the\n"
            "  cross-plot → energy vs displacement on the right axis.\n"
            "• Subplots: pick a layout; click a panel to make it active.\n"
            "• Keys: F fit, G grid, L legend, T time colour, Del delete, Ctrl+S PNG, Ctrl+E CSV."))

    def closeEvent(self, ev):
        for r in self.runs.values():
            r["b"].close()
        super().closeEvent(ev)


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    app = QApplication.instance() or QApplication(sys.argv[:1])
    app.setStyle("Fusion")
    app.setStyleSheet(QSS)
    w = MainWindow(argv)
    w.show()
    return app.exec()


if __name__ == "__main__":
    sys.exit(main())
