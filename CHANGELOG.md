# Changelog

## Unreleased

- **Nastran / OptiStruct OP2 results** (`web/op2.js`) open in the 3D view. Supported writers are MSC Nastran,
  NX / Simcenter Nastran, OptiStruct and MYSTRAN. What is read:
  - the mesh from the OP2, or from the input deck opened with it (`web/bdf.js`: small, large and free field, INCLUDE
    files, part names from HyperMesh, ANSA and Femap comments);
  - static load cases and normal modes, with frequencies;
  - displacements transformed from local output systems to basic;
  - shell (both fibres) and solid stresses, bar, beam, rod and spring stresses, strains and constraint forces.

  Play animates mode shapes. Checked against pyNastran on twelve cases (MSC, NX, OptiStruct and MYSTRAN-generated
  models), which CI runs.
- **Solver profile:** a Solver list at the top right (Auto, LS-DYNA, OpenRadioss / OpenCourant, Nastran / OptiStruct)
  sets the open hints, the file filter and the default units. Each run in the Project Explorer shows a solver tag.
  "File → Open binout files…" is now "Open result files…".
- Checked further against eight real OP2 files (up to 33 MB and 43,000 elements, NX 4.1 to current) and the University of
  Bristol wing model decks. That work added:
  - skipping of matrix tables (MEFF, INTMOD …);
  - PLOTEL and RJOINT;
  - part names from Patran region comments;
  - a rule that only files in the deck's INCLUDE tree are read;
  - a 2,000-row cap on the parts list for models with one property per element.
- The 3D view shows a state label from the reader where it has one (load case or mode), and opens Nastran results
  at the first state.
- Notes from the readers (INCLUDE files not opened, result types not read) are shown in the status bar.
- **OpenRadioss / OpenCourant time histories** (`jobT01`, with restart continuations `jobT02` …) open as runs in the
  Project Explorer and plot like a binout. The reader is `web/radth.js`. It provides:
  - global energies, plus total energy and an energy ratio that follows the Radioss energy balance;
  - part and subset variables with titles;
  - nodes, accelerometers, contacts, rigid walls, sections, rigid bodies, joints and elements;
  - readable variable names, so units are recognised;
  - forces stored as impulses converted back to forces;
  - the existing model checks (energy ratio, hourglass, contact energy, time step, added mass, energy absorbers, peak
    contact and rigid-wall force).
  It is checked column by column against OpenCourant's `th_to_csv` on the Bumper Beam example and on the test model,
  which CI runs.
- **OpenRadioss / OpenCourant animation files** (`jobA001`, `jobA002` …) open natively in the 3D view, with no
  conversion. The reader (`web/radanim.js`) is written from the file layout. It reads:
  - shells, solids and 1D elements (springs, spot welds, beams), parts and user IDs;
  - rigid walls and sections, drawn as geometry;
  - element deletion;
  - stresses by layer, plastic strain, thickness, velocity and any other written vector or scalar.
  It is checked state by state against OpenCourant's `anim_to_vtk` on the Bumper Beam example and on a new test
  model in `tests/radioss/`, which CI now runs.
- Opening a run folder skips the other Radioss files (`.rad`, `.out`, `.rst`) instead of offering them to the binout reader.
- The probe shows "–" for elements that have no value for the current result.
- d3plot families with a prefix now open (`job.d3plot`, `job.d3plot01` …, as written by LS-DYNA with `d3plot=` or by the Vortex-Radioss converter for OpenRadioss/OpenCourant results). Several families in one folder open as separate runs, labelled by their prefix.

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
