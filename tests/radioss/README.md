# Radioss animation test model

A small model written for these tests (MIT, like the rest of BinView). It has a solid bar and a shell
strip, each fixed at one end and pulled at the other. Both are necked at mid-length, so shells fail and
are deleted. Units are kg, mm and ms.

| File | What it is |
|---|---|
| `make_deck.py` | writes the input deck `binview_test_0000.rad` (starter) and `binview_test_0001.rad` (engine) |
| `run/binview_testA001 … A011` | animation files written by OpenCourant (the OpenRadioss community fork) from that deck |
| `reference_vtk.tar.gz` | the same states converted by OpenCourant's own `anim_to_vtk`: the reference |
| `dump.js` | writes what BinView's reader (`web/radanim.js`) reads from the animation files |
| `compare.py` | compares the two state by state: IDs, parts, deletion flags, coordinates, displacement, velocity, shell and solid stresses, plastic strain and thickness |

Run the check (Node 18+, Python 3 with numpy):

```
mkdir -p /tmp/rad/vtk && tar xzf tests/radioss/reference_vtk.tar.gz -C /tmp/rad/vtk
node tests/radioss/dump.js tests/radioss/run /tmp/rad/out
python tests/radioss/compare.py /tmp/rad/vtk /tmp/rad/out
```

To regenerate the files with OpenCourant (`starter_linux64_gf`, `engine_linux64_gf` and
`anim_to_vtk_linux64_gf` from its release package):

```
python tests/radioss/make_deck.py run && cd run
starter_linux64_gf -i binview_test_0000.rad -np 1
engine_linux64_gf  -i binview_test_0001.rad
for f in binview_testA0??; do anim_to_vtk_linux64_gf $f > $f.vtk; done
```

The reader was also checked the same way on the OpenRadioss *Bumper Beam* example. That example has
13,882 nodes, 13,703 shells, 186 spot welds, a rigid wall and a section. It is not stored here because
it is licensed CC BY-NC 4.0.
