# Getting started

## Opening BinView

- **Hosted:** open the GitHub Pages link in Chrome or Edge (Firefox and Safari also work).
- **Offline:** download [`dist/binview.html`](../dist/binview.html) and double-click it. It's one file
  with nothing to install, and it works without a network connection.

Either way, files you open are read by your browser on your computer. Nothing is uploaded.

## Opening results

| What | How |
|---|---|
| A binout run | **File → Open result files…** (or the open button) → select `binout` or all of `binout0000`, `binout0001` … |
| Several runs | **File → Open folder of runs…**: every sub-folder that contains binout files becomes a run |
| A d3plot family | **File → Open result files…** or **Model → Open d3plot…** → select `d3plot`, `d3plot01`, `d3plot02` … (all of them); prefixed names such as `job.d3plot01` work too |
| Both | Select the binout and d3plot files together, or open the run folder |
| OpenRadioss / OpenCourant | Animation files `jobA001` … and the time history `jobT01`. See [OpenRadioss and OpenCourant](radioss.md) |
| Nastran / OptiStruct | The `.op2` together with its input deck (`.bdf`, `.fem`, `.dat` and INCLUDE files). See [Nastran and OptiStruct](nastran.md) |
| Drag and drop | Drop files or a folder anywhere on the window |
| CSV curves | **File → Import CSV curves…** or drop a `.csv` file; units in the header (`Force [kN]`) are recognised |
| A saved session | **File → Open session…**, or drop the `.bvsession.json` file |

Before reading curves, set the **model unit system** of each run under **Units** in the right pane.
The default is *kg · mm · ms*, which gives kN, GPa and J. LS-DYNA files don't record their units, so this is
the one thing BinView can't detect.

### Solver

The **Solver** list at the top right picks a profile: *Auto-detect*, *LS-DYNA*, *OpenRadioss / OpenCourant* or
*Nastran / OptiStruct*. It sets three things:
- the wording of the open hints;
- the file filter of the open dialog;
- the default model units for new runs. LS-DYNA and Radioss use kg · mm · ms, and Nastran uses ton · mm · s, which
  gives N and MPa.

Files are always recognised by their content, so results of any solver open whatever is selected. Each run in the
Project Explorer carries a small tag with the solver that wrote it: DYNA, RAD or NAS.

## The screen

![Plot view](images/plot-view.png)

- **Menu bar:** File, Edit, View, Plot, Model, Report, Tools, Window and Help. Every command is in a menu; the
  project title on the right opens the report details.
- **Toolbar:** open, save, export, plot and report on the left, then the tools of the current view (plot tools on a plot
  page, model tools in the D3plot tab). Hover a button for its name.
- **Left pane:**
  - **Project Explorer:** run → database → variable, grouped as Global, Parts, Nodes, Elements and Contacts.
  - **Entity Browser:** the IDs of the selected variable, with search (`1787`, `10-20`, names).
- **Centre tabs:** plot pages (add more with **+**), **Model View** (nodout point cloud), **D3plot**,
  **Table** and **Report**.
- **Right pane:** Curves, Statistics, Plot Settings, 3D Preview, Filters, Math, Measure and Units.
  Each section folds away; the **Tools** menu opens a section directly.
- **Status bar:** messages, the active display units and memory use.
- **Themes:** light by default; **View → Dark theme** switches. Exported plots and reports always use light, print-ready colours.

### Making room

- `[` and `]` hide the left and right panes (also **View → Explorer pane / Tools pane**, or the buttons at the right of the plot tools).
- `M` is focus mode, showing only the plot or 3D views. `Esc` leaves it.
- The **Size** menu sets the plot to fill the space, or to 16:9, 4:3 or square. It's always fitted, so the axes stay visible.
- In the D3plot tab the side panes hide automatically, and `P` toggles the model panel.

## Keyboard shortcuts

| Plot tab | | D3plot tab | |
|---|---|---|---|
| `F` | fit | `F` / double-click | fit and reset the rotation centre |
| `G` | grid | `←` `→` | previous / next state |
| `L` | legend | `Space` | play / pause |
| `T` | colour cross-plots by time | `P` | model panel |
| `Del` | delete selected curves | `M` | focus mode |
| `[` `]` | left / right pane | `[` `]` | BinView panes |
| `Ctrl+S` | save session | middle-click / `Alt`+click | rotation centre |
| `M` | focus mode | wheel | zoom at the cursor |

## Sessions

**Save** writes a `.bvsession.json` file with your pages, curves (as data), styles, axis ranges, notes,
the project title and author, and logos. Open it later, or on another computer, to carry on where you left off.
d3plot views and their measurements are not saved yet.

## Settings

**Tools → Settings…** sets the theme (light or dark), accent colour, default model unit system, display unit
preset (default kN · mm · ms · kg) and lets you remove saved logos. Settings are remembered by your browser on this computer.
