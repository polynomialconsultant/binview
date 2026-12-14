# Changelog

## 2.4.0 – Batch mode (Dec 2026)

Set up plots and a 3D view on one run, then repeat them on a whole folder of runs: in the app, or from the command
line. This covers LS-DYNA, OpenRadioss / OpenCourant and Nastran / OptiStruct.

### Batch mode
- **File → Batch…** repeats a session's pages on a folder of runs (LS-DYNA, OpenRadioss / OpenCourant,
  Nastran / OptiStruct). For each run it writes:
  - page images and curve CSVs;
  - optionally HTML and PowerPoint reports.

  Across runs it writes:
  - `summary.csv` and `summary_by_run.csv` — max, min, final, time of max, crush metrics for force–displacement
    curves, and model checks;
  - comparison pages with all runs overlaid;
  - a log of anything not found.

  Output goes to a chosen folder (Chrome, Edge) or one zip. See [docs/batch.md](docs/batch.md).
- **3D results in batch.** d3plot, Radioss animation files and Nastran / OptiStruct OP2 files are batched too. Each
  sub-folder is one run: its time history and 3D files together. Batch rebuilds the session's D3plot view on each run —
  result, fringe settings and range, camera, and part visibility, transparency and colours (by part ID) — and writes:
  - images at the session's state, last, first, peak, every state or given times;
  - an animated GIF: states for crash runs, the mode shape for normal modes;
  - peak values with where and when they occur, per-load-case maxima, and mode frequencies, in the summary;
  - side-by-side images of all runs in the comparison folder and report.

  Node and element histories plotted from 3D results are rebuilt on each run by ID. A new GIF writer is
  `web/gif.js`.
- Curves now carry a recipe (source, filters and math, parameters in SI). Sessions store it, along with each run's
  unit system. Older sessions still batch their curves read straight from a run.
- Entities can be matched by ID, or by name with ID as fallback. Global data is matched between LS-DYNA (ID 1) and
  Radioss (ID 0).
- **Command line.** `cli/binview_batch.py SESSION RUNS -o OUT` runs the same batch in a headless browser
  (Python + Playwright, or an installed Chrome / Edge). It has options for run selection, units, outputs, 3D states,
  zip output and a strict exit status. See [docs/batch.md](docs/batch.md#command-line).
- **Tutorial** on the main page. It uses three example OpenRadioss runs shipped in `tests/batch/runs`, with the
  session `tests/batch/pulls.bvsession.json`.
- Summary tables call the x position of a maximum *x at max* when x is not time, for example on cross-plots.
- Comparison pages are written only when two or more runs were processed.
- New test `tests/batch/test_batch.py` (Playwright) runs in CI on three Radioss runs in `tests/batch/runs` (time history
  and animation), the MYSTRAN OP2 files and the d3plot fixtures. It also runs the command-line runner and checks it
  against the dialog. `web/tools/make_batch_images.py` regenerates the tutorial screenshots.

## 2.3.0 – OpenRadioss / OpenCourant and Nastran / OptiStruct (Dec 2026)

BinView now reads results from three solver families, all in the same single HTML file.

### OpenRadioss / OpenCourant
- **Animation files** (`jobA001`, `jobA002` …) open natively in the 3D view, with no conversion. The reader is
  `web/radanim.js`. It reads:
  - shells, solids and 1D elements (springs, spot welds, beams), parts and user IDs;
  - rigid walls and sections, drawn as geometry;
  - element deletion;
  - stresses by layer, plastic strain, thickness, velocity and any other written vector or scalar.
- **Time histories** (`jobT01`, with restart continuations `jobT02` …) open as runs in the Project Explorer and plot
  like a binout. The reader is `web/radth.js`. It provides:
  - global energies, plus total energy and an energy ratio that follows the Radioss energy balance;
  - part and subset variables with titles;
  - nodes, accelerometers, contacts, rigid walls, sections, rigid bodies, joints and elements;
  - readable variable names, so units are recognised;
  - forces stored as impulses converted back to forces;
  - the existing model checks (energy ratio, hourglass, contact energy, time step, added mass, energy absorbers, peak
    contact and rigid-wall force).
- **d3plots converted with Vortex-Radioss** open too. More generally, prefixed d3plot families now open
  (`job.d3plot`, `job.d3plot01` …, also as written by LS-DYNA with `d3plot=`). Several families in one folder open
  as separate runs.
- Checked state by state and column by column against OpenCourant's own converters (`anim_to_vtk`, `th_to_csv`) on
  the Bumper Beam example and on a test model in `tests/radioss/`, which CI runs.

### Nastran / OptiStruct
- **OP2 results** open in the 3D view. Supported writers are MSC Nastran, NX / Simcenter Nastran, OptiStruct and
  MYSTRAN. The reader is `web/op2.js`. It reads:
  - static load cases and normal modes, with frequencies;
  - displacements and rotations, transformed from local output systems (rectangular, cylindrical, spherical) to basic;
  - shell (both fibres) and solid stresses, bar, beam, rod and spring stresses, strains and constraint forces;
  - each state is labelled ("Subcase 2 · LABEL", "Mode 3 · 535.6 Hz"); Play animates mode shapes.
- **Mesh** from the OP2 when the run wrote it, otherwise from the input deck opened with it (`web/bdf.js`):
  - small, large and free field, tabs and continuations;
  - INCLUDE files; only the files in the deck's INCLUDE tree are read;
  - coordinate systems (CORD2R/C/S, CORD1R/C/S) and grids in local systems;
  - shells, solids, 1D elements, RBE2/RBE3/RBAR/RROD/RJOINT and PLOTEL;
  - part names from HyperMesh, ANSA, Femap and Patran comments.
- Tables BinView doesn't use (matrices and others) are skipped.
- Checked against pyNastran on twelve cases in `tests/nastran/`, which CI runs: MSC, NX and OptiStruct examples, and
  a BinView test model run with MYSTRAN. Also checked on eight further real OP2 files (up to 33 MB and 43,000
  elements) and the University of Bristol wing decks.

### Interface
- **Solver profile:** a Solver list at the top right (Auto, LS-DYNA, OpenRadioss / OpenCourant, Nastran / OptiStruct)
  sets the open hints, the file filter and the default units. Each run in the Project Explorer shows a solver tag
  (DYNA, RAD, NAS).
- "File → Open binout files…" is now **"Open result files…"**.
- Notes from the readers (INCLUDE files not opened, result types not read yet) are shown in the status bar.
- The parts panel lists at most 2,000 parts, with a note; filter, hide, show and ghost still apply to all of them.
- The probe shows "–" for elements that have no value for the current result.

### Fixes
- The Open, Export and data-tips dropdowns in the toolbar were cut off by the toolbar and hidden behind the Project
  Explorer.

## 2.2.0 – desktop look (Dec 2026)

- New interface in the style of desktop CAE tools: a menu bar (File, Edit, View, Plot, Model, Report, Tools, Window, Help),
  one toolbar that shows the tools of the current view, flat docked panels and a status bar.
- Light theme by default; **View → Dark theme** switches. Exported plots, reports and PowerPoint always use light colours.
- The statistics cards above the plot are gone; statistics are a compact table in the right pane.
- D3plot views have a blue-grey gradient background (darker in the dark theme), legend labels stay readable over the
  model, and Fit leaves room for the colour bar.
- Report tab rebuilt: slide thumbnails on the left (untick a page to leave it out, click to jump to it), a live preview with
  Export PowerPoint / Export HTML, and the report, template and contents settings on the right. Slides is the default layout.
- The built-in report and PowerPoint template use navy and blue instead of green.
- Saved settings from earlier versions switch to the light theme once.

## 2.1.1 – citation (Dec 2026)

- CITATION.cff and a Citing section in the README; releases are archived on Zenodo with a DOI.
- Documentation screenshots use a neutral example supplier logo.

## 2.1 – d3plot (Nov 2026)

- **d3plot reader** written from the LS-DYNA database manual: single and double precision, solids, thick shells, beams,
  shells, rigid shells, user IDs, part titles, element and node deletion, families. States are read on demand.
- **WebGL2 viewer** with fringes for displacement, velocity, acceleration, von Mises, pressure, principal and component
  stresses, plastic strain, thickness, thickness change and beam axial force. Shell layer choice, deformation scale and animation.
- **Comparing runs:** 1, 2 or 4 views with linked camera, time (matched by time) and colour range (in SI).
- **Fringe dialog:** automatic per state or over all states, locked or manual range; bands; 8 colour maps plus custom; colours above and below the range;
  number format; background.
- **CAE-style navigation:** rotation centre at a picked node, pan, zoom at the cursor, box zoom, spin; LS-PrePost, HyperView
  and ANSA/META mouse bindings.
- **Clean D3plot layout:** a single top bar, an icon tool strip, and a model panel with Parts, Measure and Probe tabs; BinView's side panes
  hide automatically in this tab.
- **Parts:** show, hide, isolate, colour, transparency (selected or others) and filters by ID range or name.
- **Measurements:** probe with element and node time histories, coordinates, distance and angle plotted against time, and notes on the model.
- **2D plots:** notes; optional supplier and customer logos on plots, views and exports.
- **Settings → Remove saved logos.** No logos are built in.

## 2.0 – new interface and PowerPoint (Nov 2026)

- **Dark and light interface:** project explorer, entity browser, value strip, fold-away right pane, accents.
- **Plot size:** fill space, 16:9, 4:3 or square, always fitted; collapsible panes and toolbar; focus mode.
- **PowerPoint export** built on your template, with slide size, masters, layouts, theme and media copied byte for byte, and a built-in
  16:9 template.
- **Default units:** model kg · mm · ms, display kN · mm · ms · kg.

## 1.x – binout post-processor (Nov 2026)

- **binout (LSDA) reader** with no dependencies; multi-file runs; several runs.
- **Units** per run with SI internally; display units per axis.
- **Filters:** CFC (SAE J211) with automatic time units, Butterworth, moving average.
- **Math:** cross-plot, F–d integrated to energy on the second axis, crush metrics.
- **Insights:** automatic model checks.
- **Plot editing:** axis ranges by double-click, draggable legend, line styles.
- **HTML reports:** project title, author, date and time stamp, logos, PowerPoint template look, attachments (HTML animations, GIF, MP4).
- **Python version** (numpy + PySide6 + matplotlib) with the same numbers.
