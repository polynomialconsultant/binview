# Batch mode

Batch mode repeats a set of plots on many runs. Set the pages up once on one run, then let BinView rebuild every
curve on every other run and write the images, curves and reports for each one, plus a summary across runs.

![Batch dialog](images/batch-dialog.png)

## How it works

Every curve keeps a recipe: where it came from and what was done to it.
- **Read from a run:** database, variable, entity ID and entity name — for example `nodout / x_displacement / 185`.
- **Filtered or computed:** the operation, its parameters and the recipes of its inputs. This covers CFC, Butterworth,
  moving average, time range, integrate, differentiate, scale, offset, zero at start, absolute value, negate,
  resample, add, subtract, multiply, divide, resultant, average, envelopes and cross-plots.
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
4. **Choose runs folder…:** a folder with one sub-folder per run. BinView finds:
   - LS-DYNA `binout` families (`binout`, `binout0000`, … are one run);
   - OpenRadioss / OpenCourant time histories (`jobT01` and its restarts `jobT02` …).

   Untick any run you want to leave out.
5. **Entities:**
   - *Match by ID* — node 185 in one run is node 185 in the next. This is the usual case for design variants of one model.
   - *Match by name, else by ID* — for models renumbered between runs whose parts or sections keep their titles.
     It falls back to the ID when a name is not found.
6. **Model units:** the unit system the runs were solved in. It defaults to the system of the run the pages were
   made on, or the one stored in the session file.
7. **Outputs** (per run and across runs, below), then **Write to:**
   - *a folder you choose* — Chrome and Edge only;
   - *one zip download* — any browser.
8. **Run batch.**

Runs are read one at a time and released, so a batch of large binouts needs no more memory than one of them. Your
open pages and runs are left as they were.

## Outputs

```
<folder>/
  run_A/01_Energy.png, 01_Energy.csv, …      page images and the curves on each page
  run_A/run_A_report.html / .pptx             report with model checks (optional)
  run_B/…
  comparison/01_Energy.png …                  every run overlaid, one page per session panel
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

A run that cannot be opened is listed and skipped. The batch carries on with the rest.

Global data (glstat) is matched between solvers: LS-DYNA numbers it 1 and Radioss 0.

## For scripts

The engine is `BVApp.runBatch(session, runs, options, sink, progress)` in the page. A command-line runner, driving the
same function in headless Chrome, is planned.
- `runs` is a list of `[label, File[]]` pairs, from `BVApp.batchGroups(files)`.
- `sink.write(path, data)` receives each output file.
- `tests/batch/test_batch.py` shows the whole flow.
