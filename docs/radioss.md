# OpenRadioss and OpenCourant results

BinView reads the results of [OpenRadioss](https://openradioss.org) and of
[OpenCourant](https://github.com/OpenCourant/OpenCourant), the community fork that carried on after the
OpenRadioss repository was taken down in October 2026. Both write the same files:
- **3D results:** the animation files (`jobA001` …), described first below;
- **time histories:** the `jobT01` file, plotted like a binout. See [Time history (T01)](#time-history-t01).

There are two ways to open the 3D results:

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
  the listings (`.out`) and restart files (`.rst`). The time history `T01` opens as a run in the Project Explorer.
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

## Time history (T01)

Open `jobT01` with **File → Open binout files…**, or open the run folder. The run appears in the **Project Explorer**
like a binout run, and the plotting, units, filters, math, crash metrics, reports and model checks all work on it.
Restart continuations (`jobT02` …) opened with it are appended in time.

![Reaction forces from a Radioss time history](images/radioss-th.png)

The variables are arranged as follows:

| Explorer group | Database | Contents |
|---|---|---|
| Global | `glstat` | internal, kinetic and rotational kinetic energy, external work, contact, hourglass and spring energy, plastic work, momentum, mass, added mass, time step; plus **total_energy** and **energy_ratio** |
| Parts summary | `matsum` | `/TH/PART` variables by part, with part titles: internal, kinetic and hourglass energy, momentum, mass … |
| Parts summary | `subset`, `rbody` | `/TH/SUBS` variables; rigid bodies (forces, moments, motion) |
| Nodes | `node`, `accel` | displacement, velocity, acceleration, coordinates, reaction forces and moments; accelerometers |
| Contacts | `interface`, `rwall` | normal and tangential forces, magnitudes, moments, contact energies; plus **x/y/z_force** and **resultant_force** |
| Elements | `brick`, `shell`, `sh3n`, `beam`, `spring`, `truss` … | element variables (stresses, forces, elongations, energies …) |
| Other databases | `section`, `cyl_joint`, `monvol`, `gauge` … | section forces and moments (with the same derived totals as contacts), joints, airbags, gauges |

Variables have readable names: for example `x_normal_force` for `FNX`, `x_reaction_force` for `REACX`, and `x_displacement`
for `DX`. That way their units are recognised. Hover a variable in the explorer to see its Radioss name. Variables without
a readable name keep their Radioss name in lower case.

Details worth knowing:
- **Forces stored as impulses.** Radioss stores the forces of contacts, rigid walls, sections, rigid bodies and joints,
  and nodal reactions, as impulses (force integrated over time). BinView differentiates them back to forces with
  central differences, the same rule OpenCourant's `th_to_csv` uses. That converter can only apply it when the run
  wrote variable names, so on a run without `/TH/TITLE` its CSV keeps the impulses. BinView converts them either way.
- **Total energy and energy ratio.** These follow the Radioss energy balance:
  `total_energy` = internal + kinetic + rotational kinetic energy, and
  `energy_ratio` = total energy / (initial total energy + external work). The ratio is 1 + the energy error
  (ERR) the solver prints in its listing. Contact and hourglass energy are not added, as in Radioss.
- **Variable names.** Without `/TH/TITLE` in the engine deck, the file stores only the position of each variable in
  its type's list. BinView carries those lists, taken from the OpenRadioss starter. A position that isn't in them
  (user variables, integration-point details of solids and shells) shows as `var_<n>`.
- **Model checks.** The insight cards check the energy ratio, hourglass energy, negative contact energy, time-step
  drop and added mass. They also list the largest energy absorbers and the peak contact and rigid-wall forces.

## How the readers were checked

The reader (`web/radanim.js`) is written from the file layout. It is checked state by state against OpenCourant's own
`anim_to_vtk` converter on two models:
- the OpenRadioss *Bumper Beam* example (shells, spot welds, a rigid wall and a section);
- a small solid and shell model written for the tests, in which shells fail and are deleted.

On both models:
- node and element IDs, parts and deletion flags are identical;
- coordinates, stresses, plastic strain and thickness agree to about 1e-6;
- solid von Mises agrees with the value the solver writes.

The time-history reader is checked column by column against OpenCourant's `th_to_csv`, run on output written with
`/TH/TITLE`. It is checked on the same two models. Variable names, output times and values, including forces
converted from impulses, agree to 5e-7. On the Bumper Beam, the original file without names was also checked
against the titled rerun, which tests the name tables on their own.

CI runs both checks on the small model at every push. See [testing](testing.md#radioss-tests).

## Not read yet

- H3D output, SPH particles, and remeshed runs (states with a different mesh are skipped).
- Strain tensors and 1D-element results other than axial force; they are not offered in the result list.
