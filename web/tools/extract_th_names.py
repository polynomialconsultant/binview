"""Extract the time-history variable name tables from the OpenRadioss / OpenCourant starter source.

    python web/tools/extract_th_names.py <OpenCourant>/starter/source/output/th/hm_read_thgrou.F > /tmp/th_names.json

The T01 file stores, for each TH group, its type and the 1-based positions of the saved variables in that
type's variable list; names are only written when the engine deck has /TH/TITLE. These lists are the
starter's DATA tables (short identifiers such as FNX, REACX, DX). The output lists them per TH type;
web/radth.js carries the result.
"""
import json, re, sys
src = open(sys.argv[1], errors="replace").read().split("\n")
# join Fortran fixed-form continuation lines (non-blank, non-zero char in column 6)
lines = []
for l in src:
    if l[:1] in ("C", "c", "*", "!"): continue
    if len(l) > 5 and l[5] not in (" ", "0") and l[:5].strip() == "" and lines: lines[-1] += l[6:72]
    else: lines.append(l[:72])
data = {}
for l in lines:
    for m in re.finditer(r"\bDATA\s+(\w+)\s*/(.*?)/", l):
        vals = []
        for tok in re.finditer(r"(?:(\d+)\*)?'([^']*)'", m.group(2)):
            vals += [tok.group(2).strip()] * int(tok.group(1) or 1)
        data[m.group(1)] = vals
# Each TH type's variable list as segments [first 1-based position, names]. The positions follow the
# assembly code in hm_read_thgrou.F; blocks the starter generates in loops (shell user variables, nodal
# displacement by ply) are left out and show as "var n" in BinView, except the ply block, rebuilt below.
D = lambda a, k0=0, k1=None: data.get(a, [])[k0:k1]
ply = [f"D{c}_{j:03d}" for j in range(1, 201) for c in "XYZ"]
seg = {
    "NODE": [[1, D("VARN1")], [20, ply], [620, D("VARN2")], [630, D("VARNPINCH")]],
    # solids and shells: the element-level head of each list (stresses, strains, energies, failure); the long
    # per-integration-point and per-material blocks are left out to keep the page small
    "BRICK": [[1, D("VARS1")], [239547, D("VARS9")], [239553, D("VARSNLOC")], [239555, D("VARS10")]],
    "SHELL": [[1, D("VARC1")], [30279, D("VARC2", 470, 574)]],
}
for k, a in {"SPRING": "VARR", "BEAM": "VARP", "TRUSS": "VART", "INTER": "VARIN", "RWALL": "VARRW", "SECTIO": "VARSE",
             "ACCEL": "VARAC", "RBODY": "VARRB", "CYL_JO": "VARJO", "PART": "VARPA", "GAUGE": "VARGAU", "MONVOL": "VARMV",
             "FRAME": "VARFR", "SENSOR": "VARSENS", "RETRACTOR": "VARRET", "NSTRAND": "VARNS", "FXBODY": "VARFX",
             "CLUSTER": "VARCLUS", "SPH_FLOW": "VARFLOW", "SPHCEL": "VARSPH"}.items():
    if data.get(a): seg[k] = [[1, data[a]]]
seg = {k: [x for x in v if x[1]] for k, v in seg.items()}
# drop the ply block from the JSON: BinView rebuilds it
seg["NODE"] = [x for x in seg["NODE"] if x[0] != 20]
json.dump(seg, sys.stdout, separators=(",", ":"))
