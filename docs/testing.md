# Building and testing

## Build

```
python web/build.py
```

The build inlines `web/*.js` and the built-in PowerPoint template into `web/index.src.html`, and writes:
- `index.html`, served by GitHub Pages;
- `dist/binview.html`, the same file for download.

Commit both after changing anything in `web/`. CI fails if they are out of date.

To regenerate the built-in template (needs `python-pptx`): `python web/tools/make_default_template.py web/default_template.pptx`.

## Test data

The tests use the public LS-DYNA sample from [saudbinayed/binout](https://github.com/saudbinayed/binout) (MIT): a
plane-strain impact model with a full binout and the d3plot geometry. It is not stored in this repository.

```
git clone --depth 1 https://github.com/saudbinayed/binout.git sample
```

## binout tests (Node 18+)

```
node tests/test_core.js sample/LS-DYNA-sample/binout
```

Checks include:
- reading every database;
- unit conversions;
- contact impulse = impactor m·Δv (7 significant digits);
- CFC 60/180 corner frequencies at −3 dB, including when the model time unit is ms;
- integrals and derivatives with units following;
- loading energy 818.854 kJ and CFE 0.4896, the same as the Python version;
- a CSV round trip;
- insight cards.

## d3plot tests

The d3plot reader is checked against [lasso-python](https://github.com/open-lasso-python/lasso-python), used as a
reference only. lasso-python writes the test families, and its own reader provides the expected values.

```
pip install lasso-python==2.0.4
python tests/make_d3_fixtures.py sample/LS-DYNA-sample fixtures   # A, A_family, B, C
python tests/make_double.py fixtures/B fixtures/B64                # double precision
python tests/make_d3_refs.py fixtures/A fixtures/A_family fixtures/B fixtures/C
cp fixtures/B.ref.json fixtures/B64.ref.json
node tests/test_d3.js fixtures/A fixtures/A_family fixtures/B fixtures/C fixtures/B64
```

| Fixture | Contents |
|---|---|
| A | the sample's 4,200-shell mesh (16 integration points) with 21 states of real nodal motion from the sample's nodout; synthetic stresses, plastic strain and thickness; element deletion |
| A_family | A with one state per file (`d3plot`, `d3plot01` …) |
| B | hexas, beams and shells in 3 parts with titles and user IDs; solid deletion |
| C | B with the shell part rigid (material type 20), so shells have no state data |
| B64 | B converted word by word to double precision |

Each run checks the state count and times, plus random samples of:
- coordinates;
- von Mises and stress components per layer;
- plastic strain;
- thickness;
- beam axial force;
- pressure;
- deletion flags;
- node and element IDs;
- single-element histories.

It also prints the display-mesh counts.

## Nastran tests

The Nastran readers (`web/op2.js`, `web/bdf.js`) are checked against [pyNastran](https://github.com/SteveDoyle2/pyNastran)
on twelve cases in `tests/nastran/`:
- MSC and NX examples from pyNastran (BSD licence; `pynastran_models/LICENSE.md`);
- an OptiStruct example from pyNastran, stored gzipped;
- a test model written for BinView (`make_deck.py`, MIT) and run with [MYSTRAN](https://github.com/MYSTRANsolver/MYSTRAN)
  (MIT), an open-source Nastran-compatible solver, whose OP2 files carry no geometry, so the mesh comes from the deck.

```
python -m venv pnv && pnv/bin/pip install "numpy<2" pyNastran
tests/nastran/run_checks.sh pnv/bin/python
```

For every case and state it compares:
- node positions in the basic system;
- element types and properties;
- displacements and rotations in the basic system;
- stress components of shells (both fibres) and solids (centre);
- recomputed von Mises and principal stresses against the values written;
- 1D axial and combined stresses, strains and frequencies.

Stored values must agree to 1e-5 relative. Recomputed ones must agree to 5e-5, because they are derived from
single-precision components.

**Reference for local output systems.** Where displacements are written in a local output system (CD), the reference
is a second run of the same model with all output in the basic system. That gives an independent check of the
coordinate transforms. On one NX example, pyNastran's own transform of a radial system disagrees with that run, while
BinView matches it.

**Mode-shape signs.** A mode shape's sign is arbitrary, so the comparison aligns each mode's sign first.

**Regenerating the MYSTRAN files.** Build MYSTRAN, then:

```
python tests/nastran/make_deck.py run && cd run
for d in binview_static binview_static_basic binview_modes binview_modes_basic; do mystran $d.bdf; done
```

## Radioss tests

The OpenRadioss / OpenCourant readers are checked against OpenCourant's own converters: `anim_to_vtk` for the
animation files and `th_to_csv` for the time history. The test model in `tests/radioss/` was written for BinView (MIT):
- a solid bar and a shell strip in tension, in which shells fail and are deleted;
- time-history groups for nodes (with reaction forces), a solid, shells and parts;
- its result files and the converters' output are committed, so the tests need no solver.

```
mkdir -p rad/vtk && tar xzf tests/radioss/reference_vtk.tar.gz -C rad/vtk
node tests/radioss/dump.js tests/radioss/run rad/out
python tests/radioss/compare.py rad/vtk rad/out        # needs numpy
node tests/radioss/check_th.js tests/radioss/run/binview_testT01 tests/radioss/reference_T01.csv
```

For every state it compares:
- node and element IDs, part IDs and deletion flags (exact);
- coordinates, displacement and velocity;
- shell stress components (upper and lower), von Mises and max principal stress (max of layers);
- shell plastic strain (upper, lower, max of layers) and thickness;
- solid von Mises, pressure, max principal stress and stress ZZ, plus solid plastic strain.

For the time history, every column is compared: the Radioss variable name from the solver's `/TH/TITLE` output, the output
times, and the values. Forces that Radioss stores as impulses are compared after conversion. The tolerance is 1e-5
relative.

Max principal stress catches any mix-up in the order of the shear components. The tolerance is 1e-5 relative; the
converter writes about 6 significant digits. [tests/radioss/README.md](../tests/radioss/README.md) explains how to
regenerate the files with OpenCourant. The same check was run on the OpenRadioss *Bumper Beam* example, which isn't
stored here because of its licence (CC BY-NC 4.0).

## Batch test

`tests/batch/test_batch.py` drives batch mode end to end in headless Chromium (Playwright).

**Radioss.** The runs in `tests/batch/runs` are the Radioss test model pulled at 8, 10 and 12 mm/ms. Each run has a
time history and animation files. The test builds a session on `pull_v10` through the app:
- kinetic energy with a CFC 180 filter;
- the pulled node's displacement and reaction force, and their cross-plot;
- the element history of the most stressed element;
- a von Mises 3D view.

It saves the session, removes one curve's recipe to mimic an older session, reloads the page, and runs
*File → Batch…* from the session file on the three runs plus a broken one. It checks that:
- the curves rebuilt on `pull_v10` equal the interactive ones value for value;
- the 3D peak equals a direct scan of the states, at the same element;
- every run gets its images, curves, reports, 3D images and animation (one frame per state), and the runs differ;
- the broken run is logged and skipped, and the open pages are restored.

**Nastran.** A mode-shape view is batched over the two MYSTRAN OP2 runs of one model. The test checks the 24-frame
mode animation and that the frequencies equal the OP2's.

**d3plot.** Fixtures A and A_family hold the same results, one file vs a family. Both must give the same peak, at
the same element.

**Command line.** `cli/binview_batch.py` is run on the Radioss session. Its files must match the dialog's, and its
CSVs must be identical to them. The test also checks `--list`, `--only`, `--no-3d`, `--no-png`, and the `--strict` exit
status with the broken run.

```
pip install playwright && python -m playwright install chromium
python tests/batch/test_batch.py index.html tests/batch/runs tests/nastran/mystran fixtures
```

`web/tools/make_batch_images.py` regenerates the tutorial screenshots and the example session
`tests/batch/pulls.bvsession.json`.

## Python version

```
cd python
pip install -r requirements.txt pytest
BINOUT_SAMPLE=../sample/LS-DYNA-sample/binout QT_QPA_PLATFORM=offscreen python -m pytest -q tests
```

## Continuous integration

`.github/workflows/ci.yml` runs on every push and pull request:
1. **web:** rebuild, check that the committed build is current, then the binout, d3plot, Radioss, Nastran and batch tests.
2. **python:** the Python version's tests with an offscreen Qt platform.

## Manual browser checks

The interface was exercised with Playwright in headless Chrome, using software WebGL:
- opening runs;
- explorer and entity browser;
- data tips;
- filter apply and undo;
- force–displacement and energy;
- Model View and the Table tab;
- report preview, HTML and PowerPoint export;
- sessions;
- themes;
- the d3plot tab: comparison, fringe dialog, measurements, notes, navigation, box zoom, parts actions and transparency.

PowerPoint output was opened with python-pptx and rendered with LibreOffice, and template parts were compared by hash.
These scripts are not part of CI yet.
