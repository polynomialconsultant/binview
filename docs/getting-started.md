# Getting started

## Opening BinView

- **Hosted:** open the GitHub Pages link in Chrome or Edge (Firefox and Safari also work).
- **Offline:** download [`dist/binview.html`](../dist/binview.html) and double-click it. It's one file
  with nothing to install, and it works without a network connection.

Either way, files you open are read by your browser on your computer. Nothing is uploaded.

## Opening results

| What | How |
|---|---|
| A binout run | **Open** → select `binout` or all of `binout0000`, `binout0001` … |
| Several runs | **Open ▾ → Folder of runs…**: every sub-folder that contains binout files becomes a run |
| A d3plot family | **Open** → select `d3plot`, `d3plot01`, `d3plot02` … (all of them) |
| Both | Select the binout and d3plot files together, or open the run folder |
| Drag and drop | Drop files or a folder anywhere on the window |
| CSV curves | **Open ▾ → Import CSV curves…** or drop a `.csv` file; units in the header (`Force [kN]`) are recognised |
| A saved session | **Open ▾ → Open session…**, or drop the `.bvsession.json` file |

Before reading curves, set the **model unit system** of each run under **Units** in the right pane.
The default is *kg · mm · ms*, which gives kN, GPa and J. LS-DYNA files don't record their units, so this is
the one thing BinView can't detect.

## The screen

![Plot view](images/plot-view.png)

- **Ribbon:** Open, Save (session), Export, Plot, Report, Settings and About. The project chip on the right
  shows the project title and any logos.
- **Left pane:**
  - **Project Explorer:** run → database → variable, grouped as Global, Parts, Nodes, Elements and Contacts.
  - **Entity Browser:** the IDs of the selected variable, with search (`1787`, `10-20`, names).
- **Centre tabs:** plot pages (add more with **+**), **Model View** (nodout point cloud), **D3plot**,
  **Table** and **Report**.
- **Right pane:** Curves, Statistics & Insights, Plot Settings, 3D Preview, Filters, Math, Measure and Units.
  Each section folds away.
- **Status bar:** messages, the active display units and memory use.

### Making room

- `[` and `]` hide the left and right panes; the buttons are at the right end of the plot toolbar.
- `\` folds the plot toolbar and the value strip.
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
| `\` | plot toolbar | middle-click / `Alt`+click | rotation centre |
| `M` | focus mode | wheel | zoom at the cursor |

## Sessions

**Save** writes a `.bvsession.json` file with your pages, curves (as data), styles, axis ranges, notes,
the project title and author, and logos. Open it later, or on another computer, to carry on where you left off.
d3plot views and their measurements are not saved yet.

## Settings

**Settings** sets the theme (dark or light), accent colour, default model unit system, display unit
preset (default kN · mm · ms · kg) and lets you remove saved logos. Settings are remembered by your browser on this computer.
