# Radioss test model

A small model written for these tests (MIT, like the rest of BinView). It has a solid bar and a shell
strip, each fixed at one end and pulled at the other. Both are necked at mid-length, so shells fail and
are deleted. Units are kg, mm and ms. Time-history groups save nodes (including the reaction forces at
the fixed end), a solid, shells and both parts. The engine deck has `/TH/TITLE`, so the solver also
writes the variable names, which the reference uses.

| File | What it is |
|---|---|
| `make_deck.py` | writes the input deck `binview_test_0000.rad` (starter) and `binview_test_0001.rad` (engine) |
| `run/binview_testA001 … A011` | animation files written by OpenCourant (the OpenRadioss community fork) from that deck |
| `run/binview_testT01` | the time-history file of the same run |
| `reference_T01.csv` | the time history converted by OpenCourant's own `th_to_csv`, with variable names and forces converted from impulses |
| `check_th.js` | compares BinView's T01 reader (`web/radth.js`) with that CSV, column by column: Radioss variable names and values |
| `reference_vtk.tar.gz` | the same states converted by OpenCourant's own `anim_to_vtk`: the reference |
| `dump.js` | writes what BinView's reader (`web/radanim.js`) reads from the animation files |
| `compare.py` | compares the two state by state: IDs, parts, deletion flags, coordinates, displacement, velocity, shell and solid stresses, plastic strain and thickness |

Run the check (Node 18+, Python 3 with numpy):

```
mkdir -p /tmp/rad/vtk && tar xzf tests/radioss/reference_vtk.tar.gz -C /tmp/rad/vtk
node tests/radioss/dump.js tests/radioss/run /tmp/rad/out
python tests/radioss/compare.py /tmp/rad/vtk /tmp/rad/out
node tests/radioss/check_th.js tests/radioss/run/binview_testT01 tests/radioss/reference_T01.csv
```

To regenerate the files with OpenCourant (`starter_linux64_gf`, `engine_linux64_gf` and
`anim_to_vtk_linux64_gf` from its release package):

```
python tests/radioss/make_deck.py run && cd run
starter_linux64_gf -i binview_test_0000.rad -np 1
engine_linux64_gf  -i binview_test_0001.rad
for f in binview_testA0??; do anim_to_vtk_linux64_gf $f > $f.vtk; done
th_to_csv_linux64_gf binview_testT01      # writes binview_testT01.csv, using binview_testT01_TITLES
```

Both readers were also checked the same way on the OpenRadioss *Bumper Beam* example. That example has
13,882 nodes, 13,703 shells, 186 spot welds, a rigid wall and a section, and its time history has
accelerometers, a contact, a rigid wall, a rigid body and a section. The time-history check was run on
the original file, which has no names, against a rerun with `/TH/TITLE`. It is not stored here because
it is licensed CC BY-NC 4.0.
