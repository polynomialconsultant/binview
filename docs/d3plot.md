# d3plot viewer

The **D3plot** tab shows LS-DYNA d3plot results in 3D: shells, solids, thick shells and beams, with fringe plots,
animation, comparison of several runs, CAE-style navigation, a parts panel and measurements.

![Two runs side by side](images/d3plot-compare.png)

## Opening

Select the whole family (`d3plot`, `d3plot01`, `d3plot02` …) with **Open**, open the run folder, or drop the files.
The geometry is read once, and state data is read from the files only when you look at a state. A large family therefore
opens in about a second, and memory stays bounded at roughly 750 MB of cached states.

Supported: single and double precision; solids (hexa, penta, tetra), thick shells, beams and shells, including rigid shells,
which have no results; user IDs; part titles; element and node deletion.

Not read: femzip-compressed files, SPH and airbag particles, CFD data. Higher-order elements are drawn using their corner nodes.

The same tab also opens OpenRadioss / OpenCourant animation files (`jobA001`, `jobA002` …). See
[OpenRadioss and OpenCourant](radioss.md).

## Screen layout

| Area | Contents |
|---|---|
| Toolbar (D3plot tools) | view layout (1, side by side, stacked, 2×2), run, result, shell layer, **Fringe**, view direction, snapshot, add to report, panel toggles |
| Tool strip (left) | click tools, left-drag modes, fit / edges / link camera / sync time, ⚙ for mouse bindings, model units and deformation scale |
| Views | one to four views; click a view to make it the active one |
| Model panel (right) | **Parts**, **Measure** and **Probe** tabs; drag its edge to resize it, and press `P` to hide it |
| Time bar | first / previous / play / next / last, state slider, time, speed, loop |

BinView's own side panes hide automatically in this tab; `[` and `]` bring them back. `M` is focus mode.

## Results

| Result | Location | Unit |
|---|---|---|
| Part colours | – | – |
| Displacement \|U\|, X/Y/Z displacement | nodes | length |
| Velocity \|V\|, acceleration \|A\| | nodes (if written) | velocity, acceleration |
| von Mises, pressure, max principal, stress XX/YY/ZZ/XY | elements | stress |
| Effective plastic strain | elements | – |
| Shell thickness, thickness change % | shells | length, % |
| Beam axial force | beams | force |

- **Layer** (shells and thick shells): max of all integration points, top, middle or bottom. With three
  integration points LS-DYNA writes them as middle, bottom, top; please verify this against LS-PrePost on your own models.
  Solids with 8 integration points show the maximum (von Mises, plastic strain, principal stress) or the average (other results).
- **Deformation ×** (⚙ menu) scales displacements; 0 shows the undeformed shape.
![Solids, shells and beams](images/d3plot-solids.png)

- **Model units** (⚙ menu) is the unit system of the run. Values are shown in the display preset (kN · mm · ms · kg by default).

## Fringe settings

Open with **Fringe** or by clicking the legend.

- **Range:**
  - automatic for each state;
  - automatic over all states (reads every state once);
  - keep the current range;
  - manual min and max;
  - *Same range in all views*, for comparing runs.
- **Bands:** smooth, or 4 to 20 bands.
- **Colours:** LS-PrePost rainbow, Jet, Turbo, Viridis, cool–warm, hot, grayscale, pass/fail, or your own five colours, with an option to reverse.
- **Outside range:** a colour for values above the maximum (for example above yield) and one for values below the minimum.
- **Numbers:** automatic, fixed decimals or scientific.
- **Background:** a blue-grey gradient (the default, darker in the dark theme), white, black or a custom colour.

## Comparing runs

Each run you open is placed in a view. The layout grows from one view to two, then four. The menu at the bottom right of each
view chooses its run. Linked by default:
- **Camera** (link button): rotating, panning or zooming one view moves the others.
- **Time** (sync button): other views show the state nearest in *time* to the active view. Runs with different output
  intervals or termination times still line up.
- **Colour range:** compared in SI, so runs in different unit systems share a correct common scale.

**Add the current views to the report** (report button in the toolbar, or **Model → Add views to report**) captures all views in one image at twice screen resolution; the camera button saves it as PNG.

## Navigation

| Action | Default (BinView) |
|---|---|
| Rotate about the rotation centre | left-drag |
| Pan | right- or middle-drag, or `Shift`+left-drag |
| Zoom at the cursor | wheel, or `Ctrl`+left-drag |
| Set the rotation centre on a node | middle-click, `Alt`+click, or the rotation-centre tool |
| Fit and reset the rotation centre | double-click, `F`, or the fit button |
| Standard views | view menu: Iso, Iso Z-up, ±X, ±Y, ±Z |

The **left-drag** buttons in the tool strip switch the left button to rotate, pan, zoom, box zoom or spin (about the screen normal).

**Mouse bindings** (⚙ menu) apply the button layout of another CAE tool:

| Binding | Rotate | Pan | Zoom |
|---|---|---|---|
| LS-PrePost | `Shift`+left | `Shift`+middle | `Shift`+right |
| HyperView | `Ctrl`+left | `Ctrl`+right | `Ctrl`+middle (`Ctrl`+click sets the rotation centre) |
| ANSA / META | `Ctrl`+left | `Ctrl`+middle | `Ctrl`+right |

These follow each tool's usual defaults; check them against your installation.

## Parts panel

![Parts with transparency](images/d3plot-parts-transparency.png)

- **List:** ID, name and element count. Click a heading to sort.
- **Filter:** by ID, name or ranges, e.g. `10-20, 31, door`. Press `Enter` to select every match.
- **Select:** click; `Ctrl`+click to add a part; `Shift`+click for a range.
- **Eye button** per part: shown, hidden, or transparent (ghost icon).
- **Colour swatch:** change a part's colour.
- **Double-click** a part to show only that part.
- **Action buttons** apply to the selection, or to every part the filter shows if nothing is selected:
  - show, hide, show only;
  - transparent;
  - *transparent others*: everything else see-through, to look at a part inside the full model;
  - opaque.
- **α** sets how transparent the transparent parts are. They are drawn without edges and can't be picked, so clicks reach the part behind.

## Click tools

| Tool | Click | Result |
|---|---|---|
| Probe | an element | element type, ID, part, the result value; nearest node ID, value and coordinates. **Plot element history** or **Plot node displacement** sends a time-history curve to the current plot page |
| Rotation centre | a node | rotation centre at that node |
| Coordinates | a node | x, y, z (updates with the state) |
| Distance | two nodes | length and dx, dy, dz; 📈 plots distance against time, e.g. crush distance |
| Angle | three nodes | angle at the 2nd node; 📈 plots it against time |
| Note | a node or empty space | a text label; drag it to move, click it to edit (empty text deletes it) |

Measurements and notes are listed in the **Measure** tab, where you can remove or plot them. They are drawn into snapshots and report images.

## Animation

▶ plays the states at 4, 10 or 25 frames per second, with optional looping. `←` and `→` step through the states, and the slider jumps.
States are read and cached as they are shown, so the second pass through an animation is faster.

## Performance

Measured in a headless browser with software rendering: a 360,000-shell model opened in 0.6 s, and each new state took
about 0.1–0.3 s to read and draw. A desktop GPU draws faster. For very large models, switch off element edges (grid button).
