"""Compare BinView's Radioss animation reader (dump.js output) with OpenCourant anim_to_vtk output, state by state.
usage: compare.py <dir with jobA001.vtk …> <dump dir>"""
import json, sys, numpy as np
from pathlib import Path
vtkdir, dump = Path(sys.argv[1]), Path(sys.argv[2])
meta = json.loads((dump / "meta.json").read_text()); N = meta["n"]
ld = lambda n, t=np.float32: np.fromfile(dump / n, dtype=t)
def vtk(p):
    tok = p.read_text(errors="replace").split("\n"); i = 0; out = {}
    def nums(start, count):
        vals = []; j = start
        while len(vals) < count: vals += tok[j].split(); j += 1
        return np.array([float(v) for v in vals[:count]]), j
    while i < len(tok):
        t = tok[i].split()
        if not t: i += 1; continue
        if t[0] == "POINTS": out["nP"] = int(t[1]); out["P"], i = nums(i + 1, 3 * out["nP"]); continue
        if t[0] == "CELL_DATA": out["nC"] = int(t[1])
        if t[0] == "SCALARS": out[t[1]], i = nums(i + 2, out["nC"] if "nC" in out else out["nP"]); continue
        if t[0] == "VECTORS": out[t[1]], i = nums(i + 1, 3 * out["nP"]); continue
        if t[0] == "TENSORS": out[t[1]], i = nums(i + 1, 9 * out["nC"]); continue
        i += 1
    return out
nb, ns, nso = N["beams"], N["shells"], N["solids"]
# VTK cell order: 1D, 2D, 3D.  BinView render order: solids, shells, beams.
V1, V2, V3 = slice(0, nb), slice(nb, nb + ns), slice(nb + ns, nb + ns + nso)
B3, B2, B1 = slice(0, nso), slice(nso, nso + ns), slice(nso + ns, nso + ns + nb)
aux = np.zeros(ns, bool); aux[meta["aux"]] = True; real = ~aux
worst = {}
def rel(name, a, b, mask=None):
    if mask is not None: a, b = a[mask], b[mask]
    if not a.size: return
    e = np.max(np.abs(a - b)) / max(1e-30, np.max(np.abs(b))); worst[name] = max(worst.get(name, 0), e)
def vm3(T): xx, yy, zz, xy, yz, zx = T[:, 0], T[:, 4], T[:, 8], T[:, 1], T[:, 5], T[:, 2]; return np.sqrt(np.maximum(0, xx*xx + yy*yy + zz*zz - xx*yy - yy*zz - zz*xx + 3*(xy*xy + yz*yz + zx*zx)))
def s1(T): return np.linalg.eigvalsh(T.reshape(-1, 3, 3)).max(1)
files = sorted(vtkdir.glob("*A[0-9][0-9][0-9].vtk")); assert len(files) == meta["states"], (len(files), meta["states"])
E = lambda k, s: ld(f"{k}_{s}.f32") if f"{k}" in meta["elem"] else None
deleted = 0
for s, f in enumerate(files):
    v = vtk(f)
    if s == 0:
        assert np.array_equal(v["NODE_ID"].astype(int), ld("node_ids.i32", np.int32)), "node ids"
        for nm, sl in (("beam", V1), ("shell", V2), ("solid", V3)):
            assert np.array_equal(v["ELEMENT_ID"][sl].astype(int), ld(f"{nm}_ids.i32", np.int32)), f"{nm} ids"
            assert np.array_equal(v["PART_ID"][sl].astype(int), ld(f"{nm}_part.i32", np.int32)), f"{nm} parts"
    rel("coords", ld(f"x_{s}.f32"), v["P"])
    # nodes with ID 0 are display-only (section centres, rigid-wall markers); Radioss writes zero displacement
    # for them although they move. BinView takes displacement from the coordinates, as for LS-DYNA, and float32
    # coordinates of ~1000 mm carry ~1e-4 mm rounding, hence the looser displacement tolerance below.
    U = v["Displacement"].reshape(-1, 3); model = v["NODE_ID"] != 0
    for k, c in (("dx", 0), ("dy", 1), ("dz", 2)): rel("displacement", ld(f"{k}_{s}.f32"), U[:, c], model)
    if meta["vel"]: rel("velocity", ld(f"vel_{s}.f32"), v["Velocity"])
    al = ld(f"alive_{s}.u8", np.uint8).astype(bool); er = v["EROSION_STATUS"] != 0
    for a, b in ((B3, V3), (B2, V2), (B1, V1)): assert np.array_equal(al[a], er[b]), f"erosion state {s}"
    deleted = max(deleted, int((~er).sum()))
    # shells
    if ns:
        T = {k[len("2DELEM_"):]: v[k].reshape(-1, 9)[V2] for k in v if k.startswith("2DELEM_Stress")}
        if "Stress_(upper)" in T:
            up, lo = T["Stress_(upper)"], T["Stress_(lower)"]
            rel("shell stress xx upper", E("sx_top", s)[B2], up[:, 0], real); rel("shell stress yy upper", E("sy_top", s)[B2], up[:, 4], real)
            rel("shell stress xy upper", E("sxy_top", s)[B2], up[:, 1], real); rel("shell stress xx lower", E("sx_bot", s)[B2], lo[:, 0], real)
            rel("shell stress xy lower", E("sxy_bot", s)[B2], lo[:, 1], real)
            rel("shell von Mises, max of layers", E("vm_max", s)[B2], np.max([vm3(t) for t in T.values()], axis=0), real)
            rel("shell max principal, max of layers", E("s1_max", s)[B2], np.max([s1(t) for t in T.values()], axis=0), real)
        if "2DELEM_Plastic_Strain_Upper" in v:
            rel("shell eps upper", E("eps_top", s)[B2], v["2DELEM_Plastic_Strain_Upper"][V2], real)
            rel("shell eps lower", E("eps_bot", s)[B2], v["2DELEM_Plastic_Strain_Lower"][V2], real)
            eps = np.max([v[k][V2] for k in v if k.startswith("2DELEM_Plast")], axis=0)
            rel("shell eps, max of layers", E("eps_max", s)[B2], eps, real)
        if "2DELEM_Thickness" in v: rel("shell thickness", E("thk_max", s)[B2], v["2DELEM_Thickness"][V2], real)
        if E("vm_max", s) is not None: assert np.all(np.isnan(E("vm_max", s)[B2][aux])), "aux parts should have no value"
    # solids
    if nso:
        T = v["3DELEM_Stress"].reshape(-1, 9)[V3]
        rel("solid von Mises", E("vm_max", s)[B3], vm3(T)); rel("solid pressure", E("p_max", s)[B3], -(T[:, 0] + T[:, 4] + T[:, 8]) / 3)
        rel("solid max principal", E("s1_max", s)[B3], s1(T)); rel("solid stress zz", E("sz_max", s)[B3], T[:, 8])
        if "3DELEM_Von_Mises" in v: rel("solid von Mises vs solver", E("vm_max", s)[B3], v["3DELEM_Von_Mises"][V3])
        if "3DELEM_Plastic_Strain" in v: rel("solid eps", E("eps_max", s)[B3], v["3DELEM_Plastic_Strain"][V3])
print(f"{len(files)} states, {nso} solids, {ns} shells, {nb} 1D elements, up to {deleted} deleted; ids, parts and erosion identical")
bad = 0
for k, e in worst.items():
    tol = 1e-4 if k == "displacement" else 2e-3 if "vs solver" in k else 1e-5
    ok = e < tol; bad += not ok; print(f"  {'ok ' if ok else 'BAD'} {k:36s} max rel. difference {e:.1e}")
sys.exit(1 if bad else 0)
