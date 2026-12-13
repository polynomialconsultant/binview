"""Reference values from pyNastran for one OP2 (+ optional deck): node positions (basic), per-state displacements in
basic, shell/solid stress components and principal values, 1D stresses, eigenfrequencies. Writes JSON."""
import sys, json, warnings, logging, numpy as np
warnings.filterwarnings("ignore"); logging.disable(logging.CRITICAL)
from pyNastran.op2.op2_geom import read_op2_geom
from pyNastran.op2.op2 import read_op2
from pyNastran.bdf.bdf import read_bdf
op2_path, out = sys.argv[1], sys.argv[2]
deck = sys.argv[3] if len(sys.argv) > 3 else None
if deck:
    geo = read_bdf(deck, debug=None, log=None, xref=True, validate=False)
    res = read_op2(op2_path, debug=None, log=None)
else:
    res = geo = read_op2_geom(op2_path, debug=None, log=None)
    geo.cross_reference() if hasattr(geo, "cross_reference") else None
nids = np.array(sorted(geo.nodes.keys()))
xyz = np.array([geo.nodes[n].get_position() for n in nids])
icd, icp, xyz_cp, nid_cp_cd = geo.get_displacement_index_xyz_cp_cd()
xyz_cid0 = geo.transform_xyzcp_to_xyz_cid(xyz_cp, nid_cp_cd[:, 0], icp, cid=0)
out_d = {"nids": nids.tolist(), "xyz": xyz.tolist(), "states": [], "elems": {}}
for eid, e in geo.elements.items():
    nodes = [n for n in (e.node_ids if hasattr(e, "node_ids") else []) if n is not None]
    has_pid = e.type not in ("CONROD", "CELAS2", "CDAMP2", "CELAS4", "CDAMP4")
    pid = e.pid if has_pid and isinstance(getattr(e, "pid", None), (int, np.integer)) else 0
    # elements on scalar points have no position, so they are not drawn
    on_points = all(n in geo.nodes for n in nodes) and len(nodes) > 0
    out_d["elems"][str(eid)] = [e.type, int(pid), bool(on_points)]
disp = dict(res.displacements); disp.update(getattr(res, "eigenvectors", {}))
# transform to basic (pyNastran: in place)
res.transform_displacements_to_global(icd, geo.coords, xyz_cid0=xyz_cid0)
for key in sorted(disp):
    d = disp[key]
    nid_res = d.node_gridtype[:, 0]
    for it in range(d.data.shape[0]):
        st = {"subcase": int(key) if not isinstance(key, tuple) else int(key[0]), "itime": it, "disp": {}, "skey": f"{int(key) if not isinstance(key, tuple) else int(key[0])}:{it}"}
        if hasattr(d, "modes") and len(getattr(d, "modes", [])): st["mode"] = int(d.modes[it])
        for j, n in enumerate(nid_res): st["disp"][str(int(n))] = d.data[it, j, :6].tolist()
        out_d["states"].append(st)
# stresses (first time/mode of each subcase is enough for statics; all modes for modal)
stress = {}
CUR = [0]
def put(eid, key, val, it):
    stress.setdefault(f"{CUR[0]}:{it}", {}).setdefault(str(int(eid)), {})[key] = float(val)
for name in ["cquad4_stress", "ctria3_stress", "cquad8_stress", "ctria6_stress", "cquadr_stress", "ctriar_stress"]:
    for key, s in getattr(res.op2_results.stress, name, {}).items():
        CUR[0] = int(key) if not isinstance(key, tuple) else int(key[0])
        hdr = list(s.get_headers()); ie = s.element_node
        for it in range(s.data.shape[0]):
            for r in range(s.data.shape[1]):
                eid, nid = ie[r]
                if nid != 0: continue                 # centre only (corner output has the centre first)
                layer = "bot" if r % 2 == 0 else "top"
                row = dict(zip(hdr, s.data[it, r]))
                for k_ours, k_py in (("sx", "oxx"), ("sy", "oyy"), ("sxy", "txy"), ("s1", "omax"), ("s3", "omin")):
                    put(eid, f"{k_ours}_{layer}", row[k_py], it)
                put(eid, f"vmw_{layer}", row.get("von_mises", np.nan), it)
for name in ["ctetra_stress", "chexa_stress", "cpenta_stress", "cpyram_stress"]:
    for key, s in getattr(res.op2_results.stress, name, {}).items():
        CUR[0] = int(key) if not isinstance(key, tuple) else int(key[0])
        hdr = list(s.get_headers()); en = s.element_node
        for it in range(s.data.shape[0]):
            for r in range(s.data.shape[1]):
                eid, nid = en[r]
                if nid != 0: continue
                row = dict(zip(hdr, s.data[it, r]))
                for k_ours, k_py in (("sx", "oxx"), ("sy", "oyy"), ("sz", "ozz"), ("sxy", "txy"), ("s1", "omax"), ("s3", "omin")):
                    put(eid, k_ours, row[k_py], it)
                put(eid, "vmw", row.get("von_mises", np.nan), it)
for name in ["crod_stress", "conrod_stress", "ctube_stress"]:
    for key, s in getattr(res.op2_results.stress, name, {}).items():
        CUR[0] = int(key) if not isinstance(key, tuple) else int(key[0])
        for it in range(s.data.shape[0]):
            for r, eid in enumerate(s.element): put(eid, "bax", s.data[it, r, 0], it)
for key, s in getattr(res.op2_results.stress, "cbar_stress", {}).items():
    CUR[0] = int(key) if not isinstance(key, tuple) else int(key[0])
    hdr = list(s.get_headers())
    for it in range(s.data.shape[0]):
        for r, eid in enumerate(s.element):
            row = dict(zip(hdr, s.data[it, r])); put(eid, "bax", row["axial"], it)
            put(eid, "bmax", max(abs(row["smaxa"]), abs(row["smina"]), abs(row["smaxb"]), abs(row["sminb"])), it)
# strains: the same layouts in the strain tables
for name in ["cquad4_strain", "ctria3_strain", "cquad8_strain", "ctria6_strain", "cquadr_strain", "ctriar_strain"]:
    for key, s in getattr(res.op2_results.strain, name, {}).items():
        CUR[0] = int(key) if not isinstance(key, tuple) else int(key[0])
        hdr = list(s.get_headers()); ie = s.element_node
        for it in range(s.data.shape[0]):
            for r in range(s.data.shape[1]):
                eid, nid = ie[r]
                if nid != 0: continue
                layer = "bot" if r % 2 == 0 else "top"; row = dict(zip(hdr, s.data[it, r]))
                for k_ours, k_py in (("exx", "exx"), ("eyy", "eyy"), ("exy", "exy")): put(eid, f"st:{k_ours}_{layer}", row[k_py], it)
                put(eid, f"st:evm_{layer}", row.get("von_mises", np.nan), it)
for name in ["ctetra_strain", "chexa_strain", "cpenta_strain"]:
    for key, s in getattr(res.op2_results.strain, name, {}).items():
        CUR[0] = int(key) if not isinstance(key, tuple) else int(key[0])
        hdr = list(s.get_headers()); en = s.element_node
        for it in range(s.data.shape[0]):
            for r in range(s.data.shape[1]):
                eid, nid = en[r]
                if nid != 0: continue
                row = dict(zip(hdr, s.data[it, r]))
                for k_ours, k_py in (("exx", "exx"), ("eyy", "eyy"), ("exy", "exy")): put(eid, f"st:{k_ours}_bot", row[k_py], it)
out_d["stress"] = stress
eig = []
for k, e in getattr(res, "eigenvalues", {}).items(): eig = [float(x) for x in e.cycles]
out_d["freq"] = eig
json.dump(out_d, open(out, "w"))
print(f"{op2_path}: {len(nids)} nodes, {len(out_d['states'])} states, {len(geo.elements)} elements, stress states {len(stress)}, {len(eig)} freqs")
