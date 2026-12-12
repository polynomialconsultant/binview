# OpenRadioss and OpenCourant results

BinView shows the 3D results of [OpenRadioss](https://openradioss.org) and of
[OpenCourant](https://github.com/OpenCourant/OpenCourant), the community fork that carried on after the
OpenRadioss repository was taken down in October 2026. Both write the same files. There are two ways to open them:

| Route | What you open | When to use it |
|---|---|---|
| **Native** | the animation files `jobA001`, `jobA002` … as the solver writes them | the usual case: no conversion step |
| **Converted** | a d3plot family written by [Vortex-Radioss](https://github.com/Vortex-CAE/Vortex-Radioss) (`job.d3plot`, `job.d3plot01` …) | if you already convert to d3plot for other tools |

Both routes open in the **D3plot** tab, so everything described in the [d3plot viewer](d3plot.md) guide applies:
- fringes, layers and deformation scale;
- comparing up to four runs, including a native and a converted copy of the same run side by side;
- navigation, parts panel, probe, measurements, notes and report snapshots.

![OpenCourant animation files in BinView: a necked solid bar and a shell strip in tension, with failed shells deleted](images/radioss-anim.png)

## Opening

Select the animation files with **File → Open binout files…**, open the run folder with **File → Open folder of runs…**,
or drop them on the window.

- Files ending in `A` and three or more digits are read as animation files. Each one holds one output state.
- Several runs in one folder open as separate runs, labelled by the job name.
- When you open a whole run folder, BinView skips the other solver files: the input decks (`_0000.rad`, `_0001.rad`),
  the listings (`.out`), restart files (`.rst`) and the time history (`T01`).
- The geometry is read from the first file. For each state, only the bytes of the result on screen are read.
  The 11-state Bumper Beam example (13,882 nodes, 29 MB) opens in about 0.1 s.

## What is shown

| Model content | Shown as |
|---|---|
| 2D elements (shells, triangles) | shells |
| 3D elements (bricks, tetras, pentas) | solids |
| 1D elements (springs, spot welds, beams, trusses) | beams |
| Rigid walls and sections | geometry only, grey, outside the colour range |
| Deleted elements | removed, state by state |

Results are read from what the run requested in its engine file (`/ANIM/…`):

| BinView result | From |
|---|---|
| Displacement \|U\| and X/Y/Z | node coordinates, relative to the first state |
| Velocity \|V\|, acceleration \|A\| | `/ANIM/VECT/VEL`, `/ANIM/VECT/ACC` |
| von Mises, pressure, max principal, stress XX/YY/ZZ/XY | stress tensors (`/ANIM/SHELL/TENS/STRESS/…`, `/ANIM/BRICK/TENS/STRESS`) |
| Effective plastic strain | plastic strain (`/ANIM/ELEM/EPSP`, `/ANIM/SHELL/EPSP/…`) |
| Shell thickness, thickness change % | `/ANIM/ELEM/THIC` |
| Beam axial force | 1D element force (torsor) output |
| Other vectors and scalars | listed under their own names, such as *Contact Pressure / Normal* |

**Layer** works as for LS-DYNA:
- **Max of layers** takes the largest value over the upper, lower and numbered layers.
- **Top** and **Bottom** use the *upper* and *lower* results.
- **Middle** uses the middle numbered layer.

Values are in the model's units. Set them with **Model units** in the ⚙ menu; kg · mm · ms is the default and is
also what the OpenRadioss examples use.

## Converted d3plots

Vortex-Radioss names its output after the job (`job.d3plot`, `job.d3plot01` …). BinView opens these like any other
d3plot family. The converted run leaves out the rigid walls and sections. In the Bumper Beam example it therefore shows
21 parts instead of 23. Its stresses match the native reading.

## How the reader was checked

The reader (`web/radanim.js`) is written from the file layout. It is checked state by state against OpenCourant's own
`anim_to_vtk` converter on two models:
- the OpenRadioss *Bumper Beam* example (shells, spot welds, a rigid wall and a section);
- a small solid and shell model written for the tests, in which shells fail and are deleted.

On both models:
- node and element IDs, parts and deletion flags are identical;
- coordinates, stresses, plastic strain and thickness agree to about 1e-6;
- solid von Mises agrees with the value the solver writes.

CI runs the check on the small model at every push. See [testing](testing.md#radioss-animation-tests).

## Not read yet

- The time-history file `T01` (energies, contact forces, section forces, rigid walls). Plotting it is planned next.
- H3D output, SPH particles, and remeshed runs (states with a different mesh are skipped).
- Strain tensors and 1D-element results other than axial force; they are not offered in the result list.
