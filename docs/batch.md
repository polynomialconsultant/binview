# Batch mode

> New to batch mode? Start with the [tutorial on the main page](../README.md#tutorial-three-runs-in-five-minutes). It
> takes three example runs from the repository through every step.

Batch mode repeats a set of plots and a 3D view on many runs. Set the pages and the D3plot tab up once on one run.
BinView then rebuilds every curve and the 3D view on every other run and writes the images, curves, animations and
reports for each one, plus a summary across runs.

![Batch dialog](images/batch-dialog.png)

## How it works

Every curve keeps a recipe: where it came from and what was done to it.
- **Read from a run:** database, variable, entity ID and entity name — for example `nodout / x_displacement / 185`.
- **Filtered or computed:** the operation, its parameters and the recipes of its inputs. This covers CFC, Butterworth,
  moving average, time range, integrate, differentiate, scale, offset, zero at start, absolute value, negate,
  resample, add, subtract, multiply, divide, resultant, average, envelopes and cross-plots.
- **Read from 3D results:** a node or element history plotted from the D3plot tab (*Plot element history*,
  *Plot node …*), by node or element ID.
- **Fixed data:** imported CSV or test curves stay the same in every run. They are drawn on each run's pages and once
  on the comparison pages.

Batch replays each recipe on each run. Parameters are stored in SI, so a CFC 180 filter or a time window means
the same thing on every run, whatever unit system you display.

Sessions saved from this version store the recipes. Older sessions still work for curves read straight from a run:
BinView reads the variable and entity from the curve's source. Curves built by math or filters in an older session are
treated as fixed data — open the run, rebuild them, and save the session again.

## Running a batch

1. Open one run and build the pages you want: curves, filters, math, axis units, titles, layouts.
2. **File → Batch…**
3. **Session:** the current pages, or a saved `.bvsession.json`.
4. **Choose runs folder…:** a folder with one sub-folder per run. In each sub-folder BinView finds:
   - LS-DYNA `binout` families (`binout`, `binout0000`, … are one run) and `d3plot` families;
   - OpenRadioss / OpenCourant time histories (`jobT01`, restarts `jobT02` …) and animation files (`jobA001` …);
   - Nastran / OptiStruct `.op2` files with their input decks.

   The time history and the 3D results of a folder form one run: the binout with the d3plot, or `jobT01` with
   `jobA001…` of the same job. Several jobs in one folder become several runs, labelled *folder · job*.
   Untick any run you want to leave out.
5. **Entities:**
   - *Match by ID* — node 185 in one run is node 185 in the next. This is the usual case for design variants of one model.
   - *Match by name, else by ID* — for models renumbered between runs whose parts or sections keep their titles.
     It falls back to the ID when a name is not found.
6. **Model units:** the unit system the runs were solved in. It defaults to the system of the run the pages were
   made on, or the one stored in the session file.
7. **3D view** (when the session has one — see below).
8. **Outputs** (per run and across runs, below), then **Write to:**
   - *a folder you choose* — Chrome and Edge only;
   - *one zip download* — any browser.
9. **Run batch.**

Runs are read one at a time and released, so a batch of large binouts needs no more memory than one of them. Your
open pages and runs are left as they were.

## 3D views

When a model is open in the D3plot tab, the session records its active view:
- the result and layer;
- the colour map, levels, number format and background;
- the fringe range mode — per image, over all states, or a fixed range set in *Fringe…*;
- the camera;
- hidden, transparent and recoloured parts, by part ID.

Batch rebuilds that view on each run, in a view of its own off screen, so the D3plot tab is left as it was.

**Images at** chooses the states:

| Option | d3plot / Radioss animation | Nastran |
|---|---|---|
| session's state | the state nearest the session's time | the same load case or mode |
| last state / first | last / first state | last / first load case or mode |
| peak | the state where the result is highest, over the visible parts | the load case with the highest value |
| all | every state | every load case or mode |
| times | the states nearest the times given, in the time unit shown | – |

- **Animation (GIF):**
  - crash runs step through their states (60 frames at most) on a range over all states, so the colours mean the
    same in every frame;
  - normal modes swing the session's mode shape;
  - static load cases are not animated.
- **Fit camera to each run** uses a fitted view rather than the session's camera, for models of different sizes.

For colours that compare between runs, set a **fixed range** in *Fringe…* before saving the session. Otherwise each
image is scaled to its own range, and the legend shows it.

The summary gets, for the 3D result over the visible parts (display units):
- peak maximum, its time (or load case), and the element or node and part where it occurs;
- the peak minimum likewise, for results that go negative;
- the maximum at the last state;
- for Nastran, the maximum in each load case;
- for normal modes, the frequency of each mode in place of peaks, since mode shapes are normalised.

The comparison folder gets one image per chosen state with every run side by side, and the comparison report shows
them.

## Outputs

```
<folder>/
  run_A/01_Energy.png, 01_Energy.csv, …      page images and the curves on each page
  run_A/3d_von_Mises_stress_max_peak.png …    3D view at each chosen state
  run_A/3d_von_Mises_stress_max.gif           animation
  run_A/run_A_report.html / .pptx             report with model checks and the 3D images (optional)
  run_B/…
  comparison/01_Energy.png …                  every run overlaid, one page per session panel
  comparison/3d_von_Mises_stress_max_peak.png every run's 3D view side by side
  comparison/comparison_report.html / .pptx
  summary.csv                                 one row per run, curve and quantity
  summary_by_run.csv                          one row per run, one column per curve and quantity
  batch_log.txt                               what was found and what was not
```

- **Page images** are 1600 × 900 pixels at 1.5× scale.
- **Curves (CSV)** are in the units shown on each panel.
- **Summary** has, for each curve read from a run:
  - max, time of max, min and final value, in the panel's display units;
  - for force against displacement: energy absorbed, peak force, mean crush force, crush force efficiency and maximum
    displacement — the same figures as the *Crush metrics* button;
  - the run's model checks (energy ratio, added mass, hourglass and so on) as text.
- **Comparison pages** name each curve after its run. A panel with several curves uses *run: curve*.

## When a curve is missing

When a run lacks a database, a variable or an entity, BinView leaves that curve out of the run's pages. The reason goes
in the log, for example:

```
run_C: 1 file(s), 5 curve(s), 1 not found:
  – Energy – CFC180(KINETIC_ENERGY): no glstat database
```

The same goes for a run without 3D files when the session has a 3D view, or without the session's 3D result.
A run that cannot be opened is listed and skipped. The batch carries on with the rest.

Global data (glstat) is matched between solvers: LS-DYNA numbers it 1 and Radioss 0.

## Command line

`cli/binview_batch.py` runs a batch without opening the app. It loads BinView in a headless browser and calls the same
batch engine as **File → Batch…**, so the output is the same. The batch test checks this: the CLI and the dialog give
the same files, and identical CSVs.

**Install** (once):
```
pip install playwright
python -m playwright install chromium
```
To use an installed Chrome or Edge instead of downloading Chromium, skip the second line and pass
`--browser chrome` or `--browser msedge`.

**Run:**
```
python cli/binview_batch.py SESSION RUNS -o OUT [options]
```
- `SESSION` is a session saved from the app (**File → Save session**).
- `RUNS` is a folder with one sub-folder per run.
- `OUT` is the output folder. It is created if needed, and files of the same name are overwritten. The default is
  `<RUNS>_batch`.

| Option | Default | What it does |
|---|---|---|
| `--list` | | show the session, the runs found and the unit systems, and stop |
| `--only PATTERN`, `--exclude PATTERN` | all runs | pick runs by label; `*` and `?` wildcards; repeatable |
| `--units SYSTEM` | the session's | model unit system: `kg-mm-ms`, `kg-m-s`, `ton-mm-s`, `g-mm-ms`, `kg-mm-s`, `lbf-in-s` |
| `--match id\|name` | `id` | match entities by ID, or by name and then ID |
| `--no-png`, `--no-csv` | | leave out page images or curve CSVs |
| `--html`, `--pptx` | off | reports per run and for the comparison |
| `--doc-layout` | slides | reports as documents |
| `--no-summary`, `--no-compare` | | leave out the summary tables or the comparison |
| `--no-3d` | | leave out the session's 3D view |
| `--states LIST` | `session,last,peak` | 3D images at: `session`, `last`, `peak`, `first`, `all` |
| `--times LIST` | | also 3D images at these times, in the session's display time unit |
| `--no-gif` | | no animation |
| `--fit` | | fit the camera to each run |
| `--zip` | | also pack the output folder into `OUT.zip` |
| `--app FILE\|URL` | `dist/binview.html` | the BinView page to use, e.g. a newer build or the hosted page |
| `--browser` | `chromium` | `chrome` or `msedge` for an installed browser |
| `--show` | | show the browser window, for troubleshooting |
| `--strict` | | exit with status 2 if a run, curve or view was not found |
| `-q` | | print only the result line |

Exit status: 0 done, 1 error or no run processed, 2 something not found (with `--strict`).

**Example: a nightly job.** Post-process whatever finished overnight and keep a dated copy:

```
python cli/binview_batch.py rail.bvsession.json /data/rail_doe -o /reports/rail_$(date +%F) --html --pptx --zip --strict
```

The runner sends no data anywhere. The page is loaded from a local file and the result files are read from your
disk, as in the app.

## Scripting the engine

In the page, the engine is `BVApp.runBatch(session, runs, options, sink, progress)`. The command-line runner is a
short example of driving it.
- `runs` is a list of `{ label, th, d3 }` runs — time-history files and 3D files — from `BVApp.batchGroups(files)`.
- `sink.write(path, data)` receives each output file.
- `options` uses the same names as the runner (see `cli/binview_batch.py`).
