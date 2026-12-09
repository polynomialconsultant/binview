# Plotting binout data

![Force and energy vs stroke](images/force-energy-vs-stroke.png)

## Adding curves

1. In the **Project Explorer**, open a run and a database (for example `glstat`, `matsum`, `nodout` or `ncforc/slave_1`),
   then click a variable.
2. In the **Entity Browser**, pick one or more IDs. Click, then Shift-click or Ctrl-click to select several, or type in the search box:
   `1787`, `10-20`, or part of a name.
3. Click **Add curve**, or double-click a variable to plot it right away. Tick **all runs** to add the
   same item from every open run, which is the quickest way to compare runs.

Curves go to the active panel of the current page. The **Curves** section in the right pane lists them, with
a checkbox to show or hide each one, its colour and its axis (**L**/**R**).

## Two y-axes

Each curve carries its physical dimension. A curve whose quantity differs from the first curve, for example
energy next to force, goes on the right axis automatically. Click **L/R** to move a curve between axes.

## The chart

| Action | How |
|---|---|
| Zoom | drag a box, or use the wheel |
| Pan | `Shift`+drag, or the hand tool |
| Fit | double-click inside, `F`, or the fit button |
| Axis range | double-click an axis (or **Axes…**) and type, e.g. `0` to `300`; leave it empty for automatic |
| Axis label and unit | **Axes…**; units can also be changed in the toolbar's unit menus |
| Data tip | click a curve to pin a tip with its x and y values; click it again to remove it |
| Crosshair | the `+` button shows a read-out that follows the mouse |
| Legend | drag it anywhere; double-click it to put it back |
| Line style | **Plot Settings**: colour, solid/dashed/dotted/dash-dot, width |
| Title | **Axes…**, or rename the page tab |
| Time colour | for cross-plots, colours the line by time and adds a colour bar (`T`) |

## Notes

The **note** tool (speech-bubble button) adds a text label to the plot. Click a point to place it; if you click
near a curve it snaps to the nearest data point. Drag a note to move it, and click it to edit its text. Clearing the text
deletes the note. Notes stay in place when you zoom and are saved in sessions.

![A note and logos on a plot](images/plot-note-logos.png)

## Pages and layouts

- **+** adds a page. Double-click a tab to rename it; double-click a curve's name in the Curves list to rename the curve.
- The layout buttons split a page into 1, 1×2, 2×1 or 2×2 panels. Click a panel to make it active.
- **Copy to…** copies the selected curves to another page.

## The value strip

Above the plot, four cards show the max, min and average of the selected (or first) curve, with where
they occur, and the x range.

## Statistics, insights and curve info

The **Statistics & Insights** section of the right pane has three tabs:
- **Statistics:** max, min, average, RMS and integral of each visible curve.
- **Insights:** automatic model checks; see [filters, math and crash metrics](filters-math-units.md#insights).
- **Curve info:** source, operations applied, quantities and units.

## Table and export

- The **Table** tab lists the curves of the current page side by side, in display units.
- **Export ▾** writes CSV (display units in the header), the plot page as PNG, a session file, or the report. The camera button in
  the toolbar saves the current page as PNG.
- Supplier and customer logos, if you uploaded them in the Report tab, appear at the top right of each plot and in its PNG.
  Untick *Show logos on plots and 3D views* to leave them out.
