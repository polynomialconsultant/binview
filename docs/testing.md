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

## Python version

```
cd python
pip install -r requirements.txt pytest
BINOUT_SAMPLE=../sample/LS-DYNA-sample/binout QT_QPA_PLATFORM=offscreen python -m pytest -q tests
```

## Continuous integration

`.github/workflows/ci.yml` runs on every push and pull request:
1. **web:** rebuild, check that the committed build is current, then the binout and d3plot tests.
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
