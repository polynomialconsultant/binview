# Nastran and OptiStruct results

BinView reads Nastran **OP2** result files from MSC Nastran, NX / Simcenter Nastran, Altair OptiStruct and MYSTRAN.
It shows static load cases and normal modes in the 3D view. The mesh comes from the OP2 when the run wrote one; otherwise
it comes from the input deck opened with it.

![Static stresses of a Nastran run: von Mises over shell fibres, solids, bars and an RBE2 spider](images/nastran-static.png)

## Opening

Select the `.op2` together with its input deck (`.bdf`, `.dat`, `.nas`, `.fem`, plus any INCLUDE files) using
**File → Open result files…**. You can also open the run folder or drop the files on the window. Setting **Solver** to
**Nastran / OptiStruct** at the top right restricts the open dialog to these files and sets new runs to ton · mm · s
(N, MPa).

| Your run | Open |
|---|---|
| MSC / NX with `PARAM,POST,-1`, or OptiStruct with `OUTPUT,OP2` and geometry | the `.op2` alone is enough; add the deck for part names |
| An OP2 without geometry (MYSTRAN, or a run that didn't request it) | the `.op2` **and** its deck with its INCLUDE files |

- **Several runs in one folder:** each OP2 is a run. The deck with the same name goes with it; when a folder has one OP2,
  every deck in it does.
- **Other files are skipped:** a folder may also hold `.f06`, `.f04`, `.log` and other solver files; BinView ignores them.
- **INCLUDE files:** they are matched by file name. If one wasn't opened, the status bar names it.
- **Files the deck doesn't include:** when the deck has INCLUDE statements, only the files it includes are read. A file
  opened with it but not included, for example one behind a commented-out INCLUDE, is left out. A deck without any
  INCLUDE reads every deck file opened with it, as one model split into several files.
- **Tables BinView doesn't use** (matrices such as MEFF or KAA, and tables in other layouts) are skipped.

## What is shown

| Content | Shown as |
|---|---|
| CQUAD4, CQUAD8, CQUADR, CTRIA3, CTRIA6, CTRIAR, CSHEAR | shells (corner nodes) |
| CHEXA, CPENTA, CTETRA, CPYRAM | solids (corner nodes) |
| CBAR, CBEAM, CROD, CONROD, CTUBE, CBUSH, CBUSH1D, CELAS1/2, CDAMP1/2, CVISC, CGAP | 1D elements |
| RBE2, RBE3, RBAR, RROD, RJOINT | spider lines, one part per rigid-element type |
| PLOTEL | lines, as a part of their own |
| Elements on scalar points (SPOINT), CONM2 | not drawn (they have no position) |

**Parts** are properties (PID). They are titled by the pre-processor's name when the deck has one:
- HyperMesh `$HMNAME PROP`;
- ANSA `$ANSA_NAME_COMMENT`;
- Femap `$ Femap Property`;
- Patran `$ Elements and Element Properties for region : name`.

Some models give every element its own property. The parts panel then lists the first 2,000 parts and says how
many there are. Type in its filter to find others; hide, show and ghost apply to every matching part.

Without a name, the title is the property type and ID, plus the thickness for shells, for example `PSHELL 4 · t 2`.

**States** are the load cases and modes:
- *Statics* (SOL 101): one state per subcase, labelled with its `LABEL`, for example "Subcase 2 · PRESSURE ON ROOT BAY".
- *Normal modes* (SOL 103): one state per mode, labelled with its frequency, for example "Mode 3 · 535.6 Hz". The
  frequencies come from the eigenvalue table, or from the eigenvalue when the file has no table.
- Nastran results open at the first load case or mode; crash results still open at the last state.

## Results

| BinView result | From |
|---|---|
| Displacement \|U\|, X/Y/Z, rotation \|R\| | `DISP` (OUG), transformed to the basic system |
| Mode shape \|U\| (normalised) | eigenvectors (OUG); see below |
| Constraint force \|F\| (SPC) | `SPCFORCE` (OQG) |
| von Mises, max / min principal, pressure, stress XX / YY / ZZ / XY | `STRESS` (OES): shell centres, both fibres; solid centres |
| 1D axial stress, 1D max combined stress | `STRESS` of CROD, CONROD, CTUBE (axial), CBAR, CBEAM (max of the end and station values), springs |
| Strain XX / YY / XY, von Mises strain | `STRAIN` (OSTR) |

Things worth knowing:
- **Output coordinate systems.** Displacements written in a grid's output system (CD) are transformed to the basic
  system, including cylindrical and spherical systems. Grid positions given in local systems (CP), CORD2R/C/S and
  CORD1R/C/S are resolved the same way. Stress and strain components stay in the element system, as Nastran writes them.
- **Shell layers.** *Bottom* is fibre Z1 and *Top* is fibre Z2. *Middle* is the membrane value, the mean of the two.
  *Max of layers* is the larger of the two fibres. Principal stresses of shells are the in-plane ones, as in the F06.
- **Recomputed values.** von Mises, principal stresses and pressure are computed from the stress components, the same
  way as for LS-DYNA results. They agree with the values Nastran writes to float precision.
- **Mode shapes.** Eigenvectors have an arbitrary scale, so the deformed shape is drawn with the largest translation at 8 %
  of the model size; the deformation scale multiplies that. The fringe shows the eigenvector values as written.
- **Animating a mode.** **Play** swings the current mode back and forth instead of stepping through the modes. Use the
  step buttons or the slider to change mode.
- **Same range in all views.** If you compare a mode with a static run with this option on, they share one colour
  range, which mixes normalised and physical displacements. Turn it off for such comparisons.

![A mode shape of the same model](images/nastran-modes.png)

## How the readers were checked

The OP2 and deck readers (`web/op2.js`, `web/bdf.js`) are written from the file formats. They are checked against
[pyNastran](https://github.com/SteveDoyle2/pyNastran) on twelve cases:

| Source | Cases |
|---|---|
| MSC and NX Nastran examples from pyNastran (BSD) | solids, shells and bars; normal modes; an element library with higher-order shells, shear panels, springs and dampers; a plate; a tetra block; beam modes; one model with displacements output in a radial system |
| An OptiStruct example from pyNastran | a 3,951-element tetra model |
| A test model written for BinView and run with MYSTRAN | statics with two load cases and normal modes, with the mesh read from the deck, a cylindrical system used for grid positions and output, and an RBE2 spider |
| Input decks | two of the NX examples read again with the mesh taken from their deck instead of the OP2, with INCLUDE files, tabs, free-field cards and scalar points |

Results of the comparison:
- Node positions, element types and properties match.
- Displacements, rotations and stress components agree to float precision.
- Recomputed von Mises and principal stresses agree to 5e-5 relative or better (the stored values are single precision).
- Frequencies match the eigenvalue table and the solver's printed output.

For the cases with displacements output in a local system, the reference is the same model run with all output in
the basic system. Using an independent solver run avoids relying on any reader's own transform. On the NX radial example,
BinView reproduces that run exactly.

CI runs all twelve cases at every push; see [testing](testing.md#nastran-tests).

### Further models checked

These public models were also checked against pyNastran. They are not stored in the repository because of their
licences:

| Model | What it has | Result |
|---|---|---|
| Eight OP2 files from the EethalView repository, 8 KB – 33 MB | up to 33,356 grids and 42,936 elements; shells, solids, bars, beams, springs and rigid elements; statics, two-subcase statics and 10 normal modes; NX 4.1 and newer; up to 13 coordinate systems | all positions, element types, properties, stresses, strains and frequencies match. Each opens in under a second |
| University of Bristol wind-tunnel wing with folding tip (GPL-3, decks only) | CBEAM with PBEAML sections, large-field cards, three CORD2R systems, RBE2, RBE3, RJOINT, PLOTEL, INCLUDE files, Patran names | the mesh read from the deck matches for all four solution decks |

In two of the EethalView files, some displacements are written in cylindrical or spherical output systems. There
BinView and pyNastran disagree, and no basic-output run exists to settle it. The mesh decides instead: a node must
move like its neighbours. BinView's displacements for those nodes are within about 3 % of their neighbours' mean, the
normal variation across the shape; pyNastran's are 42–57 % away. This agrees with the NX radial example, where an
independent solver run confirmed BinView.

## Not read yet

- Frequency response, transient, random and complex-eigenvalue results. They are listed as skipped when opened.
  Frequency-response curves at nodes are planned next.
- SORT2 tables, the HDF5 result format (`.h5`), superelements, composite ply stresses (PCOMP), element forces and strain
  energy.
- 64-bit OP2 files are recognised, but none has been tested yet.
