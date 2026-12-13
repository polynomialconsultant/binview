# Nastran test cases

Checks of BinView's OP2 and input-deck readers (`web/op2.js`, `web/bdf.js`) against
[pyNastran](https://github.com/SteveDoyle2/pyNastran). Run `run_checks.sh` with a Python that has pyNastran (it needs
numpy < 2):

```
python -m venv pnv && pnv/bin/pip install "numpy<2" pyNastran
tests/nastran/run_checks.sh pnv/bin/python
```

| Folder / file | What it is |
|---|---|
| `pynastran_models/` | MSC, NX and OptiStruct example models from the pyNastran repository, BSD licence (`LICENSE.md`), unchanged; `hm14.op2` is gzipped |
| `make_deck.py` | writes BinView's own test model (MIT): shells, solids, bars, rods, an RBE2, a cylindrical system for positions and output; statics (two load cases) and normal modes, plus copies with all output in the basic system |
| `mystran/` | that model's decks and the OP2 files written by [MYSTRAN](https://github.com/MYSTRANsolver/MYSTRAN) (MIT); MYSTRAN writes no geometry, so the mesh comes from the deck |
| `ref_pynastran.py` | the reference: node positions, displacements in basic, stresses, strains, frequencies, as read by pyNastran |
| `dump_op2.js` | the same values as BinView reads them |
| `compare_op2.py` | compares the two; stored values to 1e-5 relative, values BinView recomputes (von Mises, principal) to 5e-5 |
| `run_checks.sh` | the twelve cases |

Where displacements are written in a local output system, the reference is the run of the same model with all
output in basic (an independent check of the transforms rather than pyNastran's own).
