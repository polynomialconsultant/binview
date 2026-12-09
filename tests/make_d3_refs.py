"""Reference values from lasso-python for test_d3.js.

    python tests/make_d3_refs.py fixtures/A fixtures/A_family fixtures/B fixtures/C
"""
import json, sys, numpy as np
from lasso.dyna import D3plot, ArrayType as A
rng = np.random.default_rng(3)
def vm(s): sx, sy, sz, txy, tyz, tzx = [s[..., k] for k in range(6)]; return np.sqrt(np.maximum(0, sx*sx+sy*sy+sz*sz-sx*sy-sy*sz-sz*sx+3*(txy*txy+tyz*tyz+tzx*tzx)))
for d in sys.argv[1:]:
    D = D3plot(d + "/d3plot"); a = D.arrays; ns = len(a[A.global_timesteps])
    nso = a[A.element_solid_node_indexes].shape[0]; nts = a[A.element_tshell_node_indexes].shape[0]; nsh = a[A.element_shell_node_indexes].shape[0]
    checks = []
    for _ in range(25):
        s = int(rng.integers(ns)); n = int(rng.integers(a[A.node_coordinates].shape[0])); k = int(rng.integers(3))
        checks.append(dict(kind="coord", s=s, node=n, k=k, v=float(a[A.node_displacement][s, n, k])))
    checks.append(dict(kind="nid", node=5, v=int(a[A.node_ids][5]), tol=0))
    if A.element_shell_stress in a and a[A.element_shell_stress].shape[1]:
        st = a[A.element_shell_stress]; L = st.shape[2]
        for _ in range(25):
            s = int(rng.integers(ns)); e = int(rng.integers(nsh)); g = nso + nts + e
            checks.append(dict(kind="elem", s=s, g=g, key="vm", layer="max", v=float(vm(st[s, e]).max())))
            checks.append(dict(kind="elem", s=s, g=g, key="sx", layer="bot", v=float(st[s, e, 1 if L == 3 else 0, 0])))
            checks.append(dict(kind="elem", s=s, g=g, key="eps", layer="top", v=float(a[A.element_shell_effective_plastic_strain][s, e, 2 if L == 3 else L - 1])))
        e = int(rng.integers(nsh)); s = ns - 1
        checks.append(dict(kind="hist", s=s, g=nso + nts + e, key="vm", layer="max", v=float(vm(st[s, e]).max())))
        checks.append(dict(kind="eid", g=nso + nts + 7, v=int(a[A.element_shell_ids][7]), tol=0))
    if A.element_shell_thickness in a:
        for _ in range(5):
            s = int(rng.integers(ns)); e = int(rng.integers(nsh))
            checks.append(dict(kind="elem", s=s, g=nso + nts + e, key="thk", layer="max", v=float(a[A.element_shell_thickness][s, e])))
    if A.element_solid_stress in a and nso:
        st = a[A.element_solid_stress]
        for _ in range(15):
            s = int(rng.integers(ns)); e = int(rng.integers(nso))
            checks.append(dict(kind="elem", s=s, g=e, key="vm", layer="max", v=float(vm(st[s, e]).max())))
            checks.append(dict(kind="elem", s=s, g=e, key="p", layer="max", v=float(-(st[s, e, :, :3].sum(-1)).mean() / 3)))
        checks.append(dict(kind="eid", g=3, v=int(a[A.element_solid_ids][3]), tol=0))
    if A.element_beam_axial_force in a:
        nb = a[A.element_beam_axial_force].shape[1]
        for _ in range(5):
            s = int(rng.integers(ns)); e = int(rng.integers(nb))
            checks.append(dict(kind="elem", s=s, g=nso + nts + nsh + e, key="nax", v=float(a[A.element_beam_axial_force][s, e])))
    for arr, base in ((A.element_solid_is_alive, 0), (A.element_shell_is_alive, nso + nts), (A.element_beam_is_alive, nso + nts + nsh)):
        if arr in a:
            al = a[arr]
            for s in (0, ns - 1):
                for e in list(range(min(6, al.shape[1]))) + [int(rng.integers(al.shape[1]))]:
                    checks.append(dict(kind="alive", s=s, g=base + e, v=float(al[s, e] != 0), tol=0))
    json.dump(dict(times=[float(t) for t in a[A.global_timesteps]], checks=checks), open(d + ".ref.json", "w"))
    print(d, len(checks), "checks")
