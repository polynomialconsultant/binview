# Architecture and file formats

BinView is plain JavaScript (ES2020) with no libraries. Each module is a self-contained global (an IIFE), and
`web/build.py` inlines them, in dependency order, into one HTML page.

```
web/
  units.js        BVUnits    unit systems, dimensions, display-unit catalogue
  core.js         BV         binout (LSDA) reader, Curve, filters, math, statistics, insights, CSV
  plot.js         BVPlot     canvas plotter: two y-axes, units, legend, tips, notes, logos, time colour
  template.js     BVTemplate PowerPoint template reader (theme, fonts, slide size, master graphics)
  pptx.js         BVPptx     zip reader/writer and PowerPoint report writer
  report.js       BVReport   HTML report renderer (document / slides / present)
  modelview.js    BVModel    nodout point-cloud view (Model View tab)
  d3plot.js       BVD3       d3plot reader and display-mesh builder
  radanim.js      BVRad      OpenRadioss / OpenCourant animation reader (same interface as the d3plot reader)
  radth.js        BVRadTH    OpenRadioss / OpenCourant time-history (T01) reader (same interface as the binout reader)
  op2.js          BVOP2      Nastran / OptiStruct OP2 reader: mesh, coordinate systems, load cases, modes, stresses
  bdf.js          BVBDF      Nastran input-deck reader (mesh for OP2 files without geometry, part names)
  d3view.js       BVD3View   WebGL2 viewer: fringes, colour maps, navigation, picking, overlay
  app.js          BVApp      the user interface: state, explorer, pages, panels, d3plot tab, report tab
  index.src.html             layout, styles and icons, with /*@TAG@*/ slots for the modules
  default_template.pptx      built-in 16:9 PowerPoint template (tools/make_default_template.py)
  build.py                   → index.html and dist/binview.html
```

## Data model

- **Curve:** `x`, `y` (Float64Array, **SI**) plus an optional `t` (time of each point, kept through cross-plots), the
  dimension exponents `xdim` and `ydim` as `[M, L, T]`, the quantity names `xq` and `yq`, `source`, and an operation `history`.
  Integrating adds the x dimension and differentiating subtracts it, so ∫F dx is recognised as energy.
- **Run** (binout): an opened `Binout` with the model unit system, its insight cards and part names.
- **Page → panels → curves:** each panel owns a `Plot`, the per-curve colour, style and axis, unit choices, notes and the legend position.
- **d3plot view:** `{ d (D3plot), mesh, system }` per opened family; up to four `D3View`s, each showing one family.

Unit handling: `BVUnits.toSI(system, dim)` gives the factor from model units to SI for any dimension, and display units
are `[name, factor-to-SI]` pairs picked per axis from a preset.

## binout (LSDA) reader

LSDA files start with an 8-byte header that gives the length, offset, command and type sizes, followed by length-prefixed records.

- **CD (2):** change directory; it builds the branch path (`/glstat`, `/ncforc/slave_1/d000123`).
- **DATA (3):** a typed array with a name, stored in a directory.

Each database branch holds `metadata` (ids, titles, units) and one `dNNNNNN` directory per output state.
`Binout.open` scans only record headers, using `File.slice` so nothing is read into memory up front, and builds an index:
branch → variable → list of `(file, offset, length, type)`. `read(branch, var)` then reads only those slices and
returns `{ nrow (states), ncol (entities), data }`. Multi-file runs (`binout0000`, `binout0001` …) are merged by name order.

## d3plot reader

The d3plot is a word-addressed binary (4- or 8-byte words), described in the LS-DYNA Database Manual.

1. **Control section:** 64 words plus `EXTRA` words. Word size is detected from the file-type word (1, 5, 11 or +1000).
   Flags are derived from `NDIM` (material types, rigid road, rigid bodies), `MAXINT` (layers and element or node
   deletion), `IOSHL` (stress, plastic strain, resultants, thickness and energy) and `IDTDT` (strain tensor and others).
2. **Optional sections**, skipped by size: material types (rigid parts), ALE materials, SPH flags, airbag particle header.
3. **Geometry:** coordinates, then solids (8 nodes + material), thick shells (8 + 1), beams (5 + 1) and shells (4 + 1).
4. **Arbitrary numbering:** user node, element and part IDs.
5. **Rigid bodies, SPH node lists, airbag geometry, rigid road surfaces, extra higher-order connectivity:** skipped by size.
6. **Titles** after the end-of-file marker (types 90000 to 90100): part titles, keyed by part ID or internal number.
7. **States:** the state size is computed from the header. Each state holds:
   - time and global variables;
   - nodal coordinates, temperatures, velocity and acceleration;
   - solid, thick-shell, beam and shell variables (rigid shells have no row);
   - deletion flags, SPH, airbag, road and rigid-body data.

   States are counted per file from the last non-zero byte, as lasso-python does, and their times are read one word each.

Results are computed on demand per state in chunks of about 8 M words, and an LRU cache keeps about 750 MB of coordinates
and scalars. Element scalars come out in render order: solids, thick shells, shells, beams. Shell layers follow
LS-DYNA's mid / inner / outer order when `MAXINT = 3`.

The **display mesh** (`buildMesh`) is built once:
- shells become 1–2 triangles;
- solids and thick shells contribute only their outer faces, found with an open-addressing hash of sorted face nodes;
- tetras and degenerate hexas are handled;
- edges are de-duplicated;
- beams become lines.

Every vertex stores `(node index, element index)`.

## Radioss animation reader

OpenRadioss and OpenCourant write one big-endian file per output state (`jobA001`, `jobA002` …). The reader (`radanim.js`)
works from the file layout and exposes the same model interface as the d3plot reader, so the viewer, parts panel,
probe, measurements and reports need no changes.

1. **Header:** a format number (`0x542c` in current versions), the time, three 81-character titles and ten flags:
   mass, numbering, 3D, 1D, hierarchy, time-history lists, SPH and others.
2. **2D section:**
   - node and facet counts, then deformed coordinates;
   - 4-node connectivity, deletion bytes, cumulative part ends, part names (`id:title`), nodal normals;
   - function names, nodal and element scalars, nodal vectors;
   - shell tensors (xx, yy, xy per element);
   - optional masses, user node and element IDs, and part hierarchy.
3. **3D section** (if flagged): 8-node connectivity, deletion, parts, element scalars, tensors (xx, yy, zz, xy, zx, yz),
   masses, IDs.
4. **1D section** (if flagged): 2-node connectivity, deletion, parts, element scalars, torsors (9 values), skews,
   masses, IDs.

Every block's offset follows from the counts, so opening a run reads only the counts and names of each file. The
geometry comes from the first file. A state's coordinates or one result are then read with `File.slice` when shown,
and kept in the same kind of LRU cache as for d3plots.

How results are mapped:
- Result names decide the mapping: *Stress (upper/lower/layer n)* becomes stress by layer, and *Plastic Strain* or
  *Plast Strn …* becomes plastic strain. Other names are offered as they are.
- Rigid walls and sections, which Radioss writes as extra 2D parts, are drawn without results.
- Displacement is the current coordinates minus those of the first state, as for d3plots. Radioss reports zero
  displacement for display-only nodes, which don't belong to the model.

## Radioss time-history reader

`jobT01` is a Fortran sequential file: every record is framed by its byte length. `radth.js` reads it whole, which is
fine because time histories are small:

1. **Header:** format code (it sets the title length: 40, 80 or 100 characters), title, version and date. Newer
   versions add records for the title length and unit factors.
2. **Counts:** parts, materials, properties, subsets, TH groups and global variables, then the global variable codes.
3. **Parts:** ID, title, and the codes of the saved variables. **Materials** and **properties:** ID and title.
4. **Subsets:** ID, children, parts and variable codes.
5. **TH groups:** ID, type (0 node, 1 brick, 3 shell, 101 interface, 102 rigid wall, 103 rigid body, 104 section,
   108 accelerometer …), title, then each object's ID and title, then the variable codes.
6. **One block per output time:** the time, the globals, the part and subset variables, then each group's values
   object by object.

A variable code is the 1-based position of the variable in its type's list in the starter. The lists (`FNX`, `REACX`,
`DX` …) are in `radth.js`, generated by `web/tools/extract_th_names.py` from the OpenRadioss / OpenCourant starter
source. Forces stored as impulses are differentiated with central differences, as `th_to_csv` does.

The reader exposes the binout reader's interface (`branches`, `components`, `read`, `column`, `ids`, `entityNames`,
`columnLabels`), so nothing else in the app knows which solver wrote a run. `glstat` and `matsum` use LS-DYNA's
names for the energies, so the existing model checks apply to Radioss runs too.

## Nastran OP2 and deck readers

An OP2 file is a Fortran sequential file, like the Radioss T01. `op2.js` walks it once, following the table grammar:
1. a table name, then the marker −1;
2. a trailer, then the marker triple [−2, 1, 0];
3. a header, then numbered sub-records separated by [−k, 1, 0];
4. a final 0.

A logical record can be split into several framed pieces. Words are 4 or 8 bytes, in either byte order.

**What is kept.** Small records are kept in memory: trailers, headers, the 146-word "ident" record that describes each
result block, and the geometry and eigenvalue tables. Result blocks are kept only as byte ranges and read with
`File.slice` when a state is shown, so a large OP2 opens without being loaded.

**Mesh.**
- From the OP2: `GEOM1`/`GEOM1S` grids and coordinate systems, `GEOM2` elements, `GEOM4` rigid elements and `EPT`
  property types.
- Some element cards come in two or three record lengths, depending on the Nastran version. BinView picks the length
  that divides the record and whose entries name existing grids; only the element ID, property and nodes are used.
- When the OP2 has no geometry, `bdf.js` reads the same items from the input deck: small, large and free field, tabs,
  continuations and INCLUDE files.

**Coordinates.** Coordinate systems are resolved in dependency order (CORD2* relative to other systems, CORD1* from
grids) and grid positions are transformed to basic. Displacements written in a grid's output system are rotated to
basic with the local basis at the grid, for cylindrical and spherical systems as well as rectangular ones.

**States.** Each result block's ident gives the analysis type, subcase and mode, time or load step. Blocks with the
same key form one state. MYSTRAN writes normal-mode stresses with the statics code and the mode number in word 5;
those blocks are matched to their mode.

**Stresses.** They are taken at shell centres (both fibres) and solid centres for the element types listed in
[Nastran and OptiStruct](nastran.md). von Mises, principal stresses (in-plane for shells) and pressure are computed
from the components.

The model exposes the d3plot reader's interface, plus `stateLabel(s)` for "Subcase 2 · LABEL" or "Mode 3 · 535.6 Hz",
`stateKind` ("mode" makes Play oscillate the mode shape) and `kind = "nastran"`.

## WebGL viewer

- **Data in textures:**
  - Node positions (base and current) live in RGBA32F textures; node results go in the alpha channel.
  - Element value, visibility and part index live in another RGBA32F texture.
  - Part colour and opacity are in an RGBA8 texture, and the colour map is a 256×1 texture.
  - Changing state or result only uploads textures; the vertex buffers never change.
- **Shading:** a flat headlight from screen-space derivatives (`dFdx`/`dFdy`). Banded or smooth fringes, and special colours
  for values out of range and for no value.
- **Passes:**
  - opaque surfaces with polygon offset, then beams and edges;
  - transparent parts blended without writing depth;
  - for picking, the element index is encoded into an RGBA8 framebuffer.
- **Camera:** orthographic. `MV = T(pan) · R · T(−centre)`. Setting the rotation centre moves the centre and adjusts the pan, so
  the picture stays still. Zoom at the cursor and box zoom adjust the pan in view units.
- **Overlay:** a 2D canvas on top draws the title, legend, logos, triad, probe marker, rotation centre, box and the app's
  measurements and notes, which can be dragged.

## PowerPoint writer

`pptx.js` reads the template zip's central directory and keeps every entry's **compressed bytes** with its CRC and size.
It then writes a new zip in which:
- every template part is copied unchanged, except `[Content_Types].xml`, `ppt/presentation.xml` and its relationships,
  `docProps/core.xml` and `docProps/app.xml`, which are rewritten;
- the template's slides, notes, comments and media used only by them are removed;
- new slides use the template's Title and Title-and-Content layouts: title, subtitle, date, footer and slide-number
  placeholders; pictures sized to the layout's content placeholder; native `a:tbl` tables; and MP4 video with the
  `p14:media` extension and a poster frame.

New parts are compressed with `CompressionStream('deflate-raw')`. A `.potx` content type is changed to a presentation.

## HTML report

`report.js` produces one HTML string: plot images rendered offscreen at high resolution, tables, model checks,
measurements and attachments as data URLs. HTML animations are embedded with `iframe srcdoc`. In slides mode, the
template's colours, fonts, background, master pictures and bands are reproduced in CSS, and a safe area keeps content
clear of them.

## Privacy

There is no network code. Files are opened with `<input type=file>` or drag and drop and read with `File.slice`. Settings,
the project title and author, and logos are kept in `localStorage` on the user's computer. Browser tests confirm that no
requests leave the page.
