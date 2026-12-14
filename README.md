# BinView

[![Software DOI](https://zenodo.org/badge/DOI/10.5281/zenodo.25026136.svg)](https://doi.org/10.5281/zenodo.25026136) [![Preprint DOI](https://img.shields.io/badge/preprint-10.5281%2Fzenodo.25026660-blue)](https://doi.org/10.5281/zenodo.25026660)

**An LS-DYNA post-processor in a single HTML file.** It plots `binout` time histories, shows `d3plot`
results in 3D and writes reports in HTML or PowerPoint. It also opens OpenRadioss / OpenCourant animation and time-history files, and Nastran / OptiStruct OP2 results. It runs offline in any current browser, and
your result files never leave your computer.

**[Open BinView](https://polynomialconsultant.github.io/binview/)** · [Download `binview.html`](dist/binview.html) · [Documentation](docs/README.md)

![Plot view](docs/images/plot-view.png)

## Why

- **No install, no licence server, no dependencies.** It's one HTML file of about 650 KB. Double-click it, or open the hosted page.
- **Your own readers.** The binout (LSDA), d3plot, Radioss and Nastran OP2 / input-deck readers are written from the file formats in plain
  JavaScript. They don't rely on lasso-python, which is used only as a test oracle, or on any other CAE library.
- **Private by design.** Files are opened with the browser's file picker and read on your machine. Nothing is
  uploaded, and the page makes no network requests, including when you use it from GitHub Pages.

## Features

| | |
|---|---|
| **Interface** | Desktop CAE layout: menu bar, one toolbar for the current view, docked panels and a status bar. Light theme by default, dark under **View**. |
| **binout** | Project explorer and entity browser for every database (glstat, matsum, nodout, elout, rcforc, ncforc, sleout, secforc …). Multi-file runs (`binout0000`, `binout0001` …) and several runs at once. |
| **Units** | The model unit system is set per run (kg-mm-ms by default, plus kg-m-s, ton-mm-s, g-mm-ms, kg-mm-s and lbf-in-s). Curves are stored in SI, and each axis has its own display unit (J/kJ, N/kN, mm/m, ms/s, MPa/GPa …). |
| **Plotting** | Two y-axes assigned automatically, data tips, axis ranges by double-click, a draggable legend, line colour, style and width, notes, 1 / 1×2 / 2×1 / 2×2 layouts, PNG and CSV export. |
| **Filters & math** | SAE J211 CFC 60/180/600/1000 (time units read from the curve), Butterworth, moving average, integrate, differentiate, cross-plot, add/subtract/multiply/divide, resultant, envelopes … with units carried through. |
| **Crash metrics** | Force–displacement cross-plot integrated to energy on the second axis; mean crush force, peak force and crush force efficiency (CFE). |
| **Insights** | Automatic checks when a run opens: energy ratio, hourglass, negative sliding energy, time-step drop, mass scaling, erosion and energy absorbers. Each card plots its evidence in one click. |
| **d3plot** | WebGL mesh view of shells, solids, thick shells and beams. Fringes: displacement, velocity, von Mises, pressure, principal stress, plastic strain, thickness … with layer choice, deformation scale and element deletion. |
| **OpenRadioss / OpenCourant** | Animation files (`jobA001` …) open natively in the same 3D view: shells, solids, spot welds, rigid walls, stresses by layer, plastic strain, thickness and element deletion. d3plots converted with Vortex-Radioss open too. Time histories (`jobT01`) plot like a binout: energies with energy ratio, part energies, contact, rigid-wall and section forces (converted from impulses), nodes, accelerometers, rigid bodies and elements. |
| **Nastran / OptiStruct** | OP2 results from MSC, NX / Simcenter, OptiStruct and MYSTRAN, with the mesh from the OP2 or from the input deck (.bdf, .fem, .dat): static load cases and normal modes, displacements in the basic system (local output systems transformed), shell and solid stresses, bar and rod stresses, strains, frequencies, animated mode shapes. |
| **Solver profile** | A Solver list (Auto, LS-DYNA, OpenRadioss, Nastran / OptiStruct) sets the open hints, file filter and default units; every run is tagged with the solver that wrote it. |
| **Compare runs** | Up to four linked views (camera, time, colour range) to compare d3plots side by side. |
| **CAE-style controls** | Rotate about a picked point, pan, zoom at the cursor, box zoom, spin. LS-PrePost, HyperView or ANSA/META mouse bindings. Parts list with show, hide, isolate, colour and transparency. |
| **Measure** | Probe, node coordinates, distance and angle, with distance and angle plotted against time. Text notes on the model. |
| **Reports** | A report tab with slide thumbnails and a live preview. Self-contained HTML (document or slides, with a Present mode), or PowerPoint built on your own template with its slide size, masters, layouts and graphics kept unchanged. Optional supplier and customer logos, author, and a date/time stamp. |
| **Sessions** | Save and restore pages, curves, styles, the 3D view and project details as a JSON file. |
| **Batch mode** | Apply a session to a folder of runs, in the app (**File → Batch…**) or from the command line. Every curve is rebuilt from its recipe — variable, entity, filters and math — and the 3D view with the same result, fringe, camera and parts. Per run you get page images, curve CSVs, 3D images, an animated GIF and HTML / PowerPoint reports. Across runs you get summary tables (peaks, crush metrics, model checks) and comparison pages. |

<p>
<img src="docs/images/d3plot-compare.png" width="49%" alt="Two d3plot runs side by side">
<img src="docs/images/d3plot-parts-transparency.png" width="49%" alt="Parts panel with transparent parts">
</p>

## Quick start

1. Open **[BinView](https://polynomialconsultant.github.io/binview/)** in Chrome or Edge, or download
   [`dist/binview.html`](dist/binview.html) and double-click it.
2. **File → Open result files…** for your `binout*` files, `d3plot*` family Radioss `jobA001…` and `jobT01` files, or a Nastran `.op2` with its deck, or **File → Open folder of runs…** on a run directory. You can also drag files onto the window.
3. Pick a variable in the **Project Explorer**, choose entities in the **Entity Browser**, then **Add curve**.
   For 3D results, switch to the **D3plot** tab.

More in the [getting-started guide](docs/getting-started.md).

## Batch mode

Set up your plots and 3D view once, on one run, and BinView repeats them on every other run in a folder. This works
for LS-DYNA (binout + d3plot), OpenRadioss / OpenCourant (`jobT01` + `jobA001…`) and Nastran / OptiStruct (`.op2`).

**For each run, BinView:**
- rebuilds every curve with the same variable and entity (by ID, or by name), filters and math;
- shows the 3D view with the same result, fringe settings, camera and parts;
- writes page images, curve CSVs, 3D images at the states you choose and an animated GIF;
- optionally writes HTML and PowerPoint reports.

**Across runs, it writes:**
- `summary.csv` and `summary_by_run.csv`: max, min and final values, crush metrics (energy absorbed, peak and mean
  force, CFE), 3D peaks with their element and time, mode frequencies, and model checks;
- comparison pages with every run overlaid, and the 3D views side by side;
- `batch_log.txt`, listing any run, curve or view that was not found.

Runs are read one at a time, so a batch of large models needs no more memory than one of them.

### Tutorial: three runs in five minutes

The repository includes three small runs to try this on: the OpenRadioss test model (a solid bar and a shell strip,
necked at mid-length and pulled at one end) run at 8, 10 and 12 mm/ms. Each run has a time history and animation files. [Download the repository](https://github.com/polynomialconsultant/binview/archive/refs/heads/main.zip)
and unzip it. The runs are in `tests/batch/runs`, one sub-folder per run:

```
tests/batch/runs/
  pull_v8/    binview_testT01  binview_testA001 … A011
  pull_v10/   …
  pull_v12/   …
```

**1. Make the plots on one run.** Open [BinView](https://polynomialconsultant.github.io/binview/) and use
**File → Open result files…** to open `pull_v10/binview_testT01`.
- In the Project Explorer, plot **node → x_displacement** and **node → x_reaction_force** for node 185, the node with the largest
  reaction force.
- Select both curves, then **Math Operations → Cross-plot** for force against displacement.
- On a new page (**+** next to the tabs), plot **glstat → kinetic_energy** and **internal_energy**.

Filters, unit choices, titles and layouts are all repeated, so set them up as you want them in the report.

![Step 1: curves on one run](docs/images/batch-tutorial-1-plots.png)

**2. Set up the 3D view.** Open the animation files `pull_v10/binview_testA001 … A011` the same way. In the **D3plot**
tab:
- choose **von Mises stress**;
- turn the model to the view you want;
- hide or ghost any parts that get in the way.

For colours that compare between runs, set a fixed range under **Fringe…**.

![Step 2: the 3D view](docs/images/batch-tutorial-2-3d.png)

**3. Save the session** with **File → Save session** (Ctrl+S). This step is optional for the app, but the command
line needs the file. The saved session is in the repository as `tests/batch/pulls.bvsession.json`.

**4. Run the batch.** **File → Batch…**
- **Choose runs folder…** → `tests/batch/runs`. The three runs are listed as *Radioss T01 + Radioss animation*.
- Keep **Match by ID** and the model units (kg · mm · ms).
- Under **3D view**, keep *session's state*, *last state*, *peak* and *animation*.
- Tick **HTML report**.
- Choose **A folder you choose** (Chrome, Edge) or **One zip download**, then **Run batch**.

It takes a few seconds.

![Step 4: the batch dialog](docs/images/batch-dialog.png)

**5. Look at the results.**

```
pull_v8/    01_Force-displacement.png/.csv  02_Force_vs_Displacement.png/.csv  03_Energy.png/.csv
            3d_von_Mises_stress_max_session.png  …_last.png  …_peak.png  3d_von_Mises_stress_max.gif
            pull_v8_report.html
pull_v10/   …
pull_v12/   …
comparison/ 01_Force-displacement.png  02_Force_vs_Displacement.png  03_Energy.png
            3d_von_Mises_stress_peak.png  …  comparison_report.html
summary.csv  summary_by_run.csv  batch_log.txt
```

The comparison pages overlay the runs: the force–displacement curves of the three pull speeds, and the von Mises
stress at each run's peak.

![Force against displacement, three runs overlaid](docs/images/batch-tutorial-3-compare-curves.png)
![von Mises stress at each run's peak](docs/images/batch-tutorial-4-compare-3d.png)

`summary_by_run.csv` has one row per run, ready for a spreadsheet. A few of its 30-odd columns:

| run | peak von Mises [MPa] | time of peak [ms] | max displacement [mm] |
|---|---|---|---|
| pull_v8 | 618.6 | 0.30 | 7.52 |
| pull_v10 | 596.4 | 0.20 | 9.40 |
| pull_v12 | 610.7 | 0.20 | 11.28 |

### From the command line

The same batch runs without opening the app — for a nightly job, a DOE or a script. It needs Python 3.8+ and
Playwright, which drives a headless browser:

```
pip install playwright
python -m playwright install chromium        # or use an installed Chrome / Edge with --browser chrome / msedge

python cli/binview_batch.py tests/batch/pulls.bvsession.json tests/batch/runs -o results --html
```

```
Session  tests/batch/pulls.bvsession.json: 3 page(s), 5 curve(s), 3D view: von Mises stress
  pull_v8: 12 file(s) (Radioss T01 + Radioss animation), 5 curve(s), 4 3D image(s)
  pull_v10: 12 file(s) (Radioss T01 + Radioss animation), 5 curve(s), 4 3D image(s)
  pull_v12: 12 file(s) (Radioss T01 + Radioss animation), 5 curve(s), 4 3D image(s)
  3 of 3 run(s) processed.
Done in 5.5 s: 3 of 3 run(s), 43 file(s) in results
```

Useful options:

| Option | What it does |
|---|---|
| `--list` | show the runs found and the unit systems, and stop |
| `--only "pull_v1*"`, `--exclude …` | pick runs by label |
| `--units kg-mm-ms` | model unit system |
| `--match name` | match entities by name, else by ID |
| `--html`, `--pptx` | add reports |
| `--states session,last,peak,first,all`, `--times 0.2,0.5` | which 3D states to image |
| `--no-gif`, `--no-3d` | leave out the animation or the 3D view |
| `--fit` | fit the camera to each run |
| `--zip` | also pack the output into a zip |
| `--strict` | exit with status 2 if anything was not found |

`python cli/binview_batch.py --help` lists them all. The full guide is [docs/batch.md](docs/batch.md).

## Documentation

- [Getting started](docs/getting-started.md)
- [Plotting binout data](docs/plotting.md)
- [Units, filters, math and crash metrics](docs/filters-math-units.md)
- [d3plot viewer: results, comparing runs, controls and measurements](docs/d3plot.md)
- [OpenRadioss and OpenCourant results](docs/radioss.md)
- [Nastran and OptiStruct results](docs/nastran.md)
- [Batch mode: one session on many runs](docs/batch.md)
- [Reports: HTML, PowerPoint, templates and logos](docs/reports.md)
- [Architecture and file formats](docs/architecture.md)
- [Building and testing](docs/testing.md)
- [Hosting on GitHub Pages](docs/hosting.md)
- [Changelog](CHANGELOG.md)

## Repository layout

```
index.html              built app, served by GitHub Pages
dist/binview.html       the same file, to download and use offline
web/                    source of the HTML app (JavaScript modules, page, build script)
python/                 Python version (numpy + PySide6 + matplotlib), older interface
cli/                    command-line batch runner (Python + Playwright)
tests/                  checks for the readers and batch mode; tests/batch/runs has the tutorial runs
docs/                   documentation and screenshots
.github/workflows/      CI: rebuild check and tests on every push
```

## Building

```
python web/build.py      # writes index.html and dist/binview.html
```

There's no bundler, package manager or npm. The build inlines the modules into one page. See [testing](docs/testing.md).

## Browser support

Current Chrome, Edge, Firefox and Safari. The d3plot view needs WebGL2, and PowerPoint export needs
`CompressionStream`; every current browser has both.

## Known limitations

- **d3plot:** femzip-compressed files, SPH and airbag particles and CFD data are not read. Higher-order
  elements are drawn using their corner nodes. Deleted solids leave a hole, because inner faces aren't rebuilt.
- **Radioss:** H3D output, SPH particles and remeshed runs aren't read.
- **Nastran:** frequency response, transient, random and complex results, SORT2 tables, HDF5 (`.h5`), superelements
  and composite ply stresses aren't read yet.
- **Double precision:** d3plot double-precision support is tested on converted files, not yet on output written by LS-DYNA.
- **PowerPoint:** output is checked with python-pptx and LibreOffice. Please report anything PowerPoint itself complains about.
- **Sessions:** d3plot views, measurements and notes are not yet saved in session files.

## Citing BinView

If BinView helps your work, please cite it. GitHub's **Cite this repository** button (from [CITATION.cff](CITATION.cff))
gives APA and BibTeX entries, and each release is archived on Zenodo with its own DOI.

> Borate, P. P. *BinView: a dependency-free, browser-based post-processor for LS-DYNA binout and d3plot results* (software). Zenodo. https://doi.org/10.5281/zenodo.25026136

The design and verification are described in a preprint:

> Borate, P. P. (2026). *BinView: a dependency-free, browser-based post-processor for LS-DYNA binout and d3plot results* (preprint). Zenodo. https://doi.org/10.5281/zenodo.25026660

## Credits

- **Test sample:** the public LS-DYNA sample model and binout used for testing come from
  [saudbinayed/binout](https://github.com/saudbinayed/binout) (MIT). It is downloaded by CI and not stored here.
- **Format reference:** [lasso-python](https://github.com/open-lasso-python/lasso-python) served as the
  reference for the d3plot tests only. BinView doesn't use it.
- **Radioss reference:** OpenCourant's `anim_to_vtk` and `th_to_csv` converters provided the expected values for
  the Radioss tests. Their output is stored under `tests/radioss/`. BinView doesn't use their code. The lists of
  time-history variable names (`FNX`, `REACX` …) were extracted from the OpenRadioss starter source.
- **Nastran reference:** [pyNastran](https://github.com/SteveDoyle2/pyNastran) (BSD) is the reference for the Nastran
  tests, which also use a few of its example models; [MYSTRAN](https://github.com/MYSTRANsolver/MYSTRAN) (MIT) produced
  the OP2 files of the BinView test model. BinView doesn't use their code.

## Licence

[MIT](LICENSE). The software is provided as is, without warranty. Check results against your usual post-processor before relying on them.
