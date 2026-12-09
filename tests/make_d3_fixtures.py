"""Build d3plot test files with lasso-python (a test oracle only; BinView itself has no dependencies).

    python tests/make_d3_fixtures.py sample/LS-DYNA-sample fixtures

A: the sample's shell mesh with 21 states taken from the sample binout (nodout), synthetic stresses, deletion
A_family: the same, one state per file (d3plot, d3plot01, …)
B: hexas + beams + shells, 3 parts with titles; C: as B with a rigid shell part (no shell results)
"""
import numpy as np, os, sys
from lasso.dyna import D3plot, ArrayType as A, Binout
SAMPLE = sys.argv[1] if len(sys.argv) > 1 else "sample/LS-DYNA-sample"
OUT = sys.argv[2] if len(sys.argv) > 2 else "fixtures"
rng = np.random.default_rng(1)

# ---------- A: real sample geometry (4200 shells, 16 IPs) + states from binout nodout
src = D3plot(f"{SAMPLE}/d3plot")
b = Binout(f"{SAMPLE}/binout")
ids = np.asarray(b.read("nodout", "ids")).astype(int)
X = np.stack([np.asarray(b.read("nodout", f"{c}_coordinate")) for c in "xyz"], -1)  # (ns, nn, 3)
V = np.stack([np.asarray(b.read("nodout", f"{c}_velocity")) for c in "xyz"], -1)
T = np.asarray(b.read("nodout", "time"))
pick = np.linspace(0, len(T) - 1, 21).astype(int)
nid = src.arrays[A.node_ids].astype(int)
order = np.argsort(ids); pos = order[np.searchsorted(ids[order], nid)]
assert (ids[pos] == nid).all()
ns, nsh, nl = len(pick), src.arrays[A.element_shell_node_indexes].shape[0], 16
d = D3plot()
for k in (A.node_coordinates, A.node_ids, A.element_shell_node_indexes, A.element_shell_part_indexes, A.element_shell_ids,
          A.part_ids, A.part_titles, A.part_titles_ids):
    d.arrays[k] = src.arrays[k]
for k in (A.part_ids_unordered, A.part_ids_cross_references):
    if k in src.arrays: d.arrays[k] = src.arrays[k]
d.arrays[A.global_timesteps] = T[pick]
d.arrays[A.node_displacement] = X[pick][:, pos]
d.arrays[A.node_velocity] = V[pick][:, pos]
d.arrays[A.node_acceleration] = np.zeros_like(V[pick][:, pos])
c = src.arrays[A.node_coordinates][src.arrays[A.element_shell_node_indexes]].mean(1)   # element centres
s = np.zeros((ns, nsh, nl, 6), np.float32)
for i in range(ns):
    f = i / (ns - 1)
    base = 1e8 * f * np.exp(-((c[:, 0]) ** 2 + (c[:, 1] - 0.0) ** 2) / 0.05)
    for l in range(nl):
        s[i, :, l, 0] = base * (1 + 0.05 * l); s[i, :, l, 1] = -0.3 * base; s[i, :, l, 3] = 0.2 * base
d.arrays[A.element_shell_stress] = s
d.arrays[A.element_shell_effective_plastic_strain] = (np.abs(s[..., 0]) / 2e9).astype(np.float32)
d.arrays[A.element_shell_bending_moment] = np.zeros((ns, nsh, 3), np.float32)
d.arrays[A.element_shell_shear_force] = np.zeros((ns, nsh, 2), np.float32)
d.arrays[A.element_shell_normal_force] = np.zeros((ns, nsh, 3), np.float32)
d.arrays[A.element_shell_thickness] = np.full((ns, nsh), 0.01, np.float32) * (1 - 0.1 * np.linspace(0, 1, ns))[:, None]
d.arrays[A.element_shell_unknown_variables] = np.zeros((ns, nsh, 2), np.float32)
d.arrays[A.element_shell_internal_energy] = np.zeros((ns, nsh), np.float32)
alive = np.ones((ns, nsh), np.float32); alive[12:, :40] = 0; alive[16:, 40:90] = 0
d.arrays[A.element_shell_is_alive] = alive
d.arrays[A.global_kinetic_energy] = np.linspace(1, 0, ns).astype(np.float32)
d.arrays[A.global_internal_energy] = np.linspace(0, 1, ns).astype(np.float32)
d.arrays[A.global_total_energy] = np.ones(ns, np.float32)
d.arrays[A.global_velocity] = np.zeros((ns, 3), np.float32)
os.makedirs(f"{OUT}/A", exist_ok=True); os.makedirs(f"{OUT}/A_family", exist_ok=True)
d.write_d3plot(f"{OUT}/A/d3plot")
d.write_d3plot(f"{OUT}/A_family/d3plot", single_file=False)
np.savez(f"{OUT}/A_ref.npz", t=T[pick], x=X[pick][:, pos], s=s, alive=alive)

# ---------- B: synthetic hexes + beams + shells, 3 parts, 8 states, double precision
nx, ny, nz = 6, 4, 3
g = np.stack(np.meshgrid(np.arange(nx + 1), np.arange(ny + 1), np.arange(nz + 1), indexing="ij"), -1).reshape(-1, 3).astype(float)
idx = lambda i, j, k: (i * (ny + 1) + j) * (nz + 1) + k
hexes = np.array([[idx(i, j, k), idx(i + 1, j, k), idx(i + 1, j + 1, k), idx(i, j + 1, k), idx(i, j, k + 1), idx(i + 1, j, k + 1), idx(i + 1, j + 1, k + 1), idx(i, j + 1, k + 1)]
                  for i in range(nx) for j in range(ny) for k in range(nz)])
n0 = len(g)
shell_nodes = np.array([[x, y, nz + 1.0] for x in range(nx + 1) for y in range(ny + 1)])
coords = np.vstack([g, shell_nodes])
sidx = lambda i, j: n0 + i * (ny + 1) + j
quads = np.array([[sidx(i, j), sidx(i + 1, j), sidx(i + 1, j + 1), sidx(i, j + 1)] for i in range(nx) for j in range(ny)])
beams = np.array([[idx(i, 0, 0), idx(i + 1, 0, 0), idx(i, 1, 0), 0, 0] for i in range(nx)])
nst = 8
e = D3plot()
e.arrays[A.node_coordinates] = coords
e.arrays[A.node_ids] = np.arange(1, len(coords) + 1) * 10
e.arrays[A.element_solid_node_indexes] = hexes
e.arrays[A.element_solid_part_indexes] = np.zeros(len(hexes), int)
e.arrays[A.element_solid_ids] = np.arange(1, len(hexes) + 1) + 1000
e.arrays[A.element_shell_node_indexes] = quads
e.arrays[A.element_shell_part_indexes] = np.ones(len(quads), int)
e.arrays[A.element_shell_ids] = np.arange(1, len(quads) + 1) + 5000
e.arrays[A.element_beam_node_indexes] = beams
e.arrays[A.element_beam_part_indexes] = np.full(len(beams), 2)
e.arrays[A.element_beam_ids] = np.arange(1, len(beams) + 1) + 9000
e.arrays[A.part_ids] = np.array([11, 22, 33])
e.arrays[A.part_titles_ids] = np.array([11, 22, 33])
e.arrays[A.part_titles] = np.array([b"BLOCK_SOLID".ljust(72), b"COVER_SHELL".ljust(72), b"RAIL_BEAM".ljust(72)])
tt = np.linspace(0, 0.01, nst)
e.arrays[A.global_timesteps] = tt
disp = np.stack([coords + np.array([0, 0, -0.3]) * k / nst * (coords[:, 0:1] / nx) for k in range(nst)])
e.arrays[A.node_displacement] = disp
e.arrays[A.node_velocity] = np.zeros_like(disp)
e.arrays[A.node_acceleration] = np.zeros_like(disp)
hs = np.zeros((nst, len(hexes), 1, 6)); hc = coords[hexes].mean(1)
for k in range(nst): hs[k, :, 0, 0] = 100 * k * hc[:, 0]; hs[k, :, 0, 2] = -50 * k
e.arrays[A.element_solid_stress] = hs
e.arrays[A.element_solid_effective_plastic_strain] = np.abs(hs[..., 0]) / 1e4
qs = np.zeros((nst, len(quads), 3, 6)); qc = coords[quads].mean(1)
for k in range(nst):
    for l in range(3): qs[k, :, l, 0] = 10 * k * qc[:, 1] * (l + 1)
e.arrays[A.element_shell_stress] = qs
e.arrays[A.element_shell_effective_plastic_strain] = np.abs(qs[..., 0]) / 1e3
e.arrays[A.element_beam_axial_force] = np.array([np.arange(len(beams)) * k for k in range(nst)], float)
e.arrays[A.element_beam_shear_force] = np.zeros((nst, len(beams), 2))
e.arrays[A.element_beam_bending_moment] = np.zeros((nst, len(beams), 2))
e.arrays[A.element_beam_torsion_moment] = np.zeros((nst, len(beams)))
sa = np.ones((nst, len(hexes))); sa[5:, :4] = 0
e.arrays[A.element_solid_is_alive] = sa
e.arrays[A.element_shell_is_alive] = np.ones((nst, len(quads)))
e.arrays[A.element_beam_is_alive] = np.ones((nst, len(beams)))
e.arrays[A.global_kinetic_energy] = np.zeros(nst); e.arrays[A.global_internal_energy] = np.zeros(nst)
e.arrays[A.global_total_energy] = np.zeros(nst); e.arrays[A.global_velocity] = np.zeros((nst, 3))
for k, v in list(e.arrays.items()):
    if isinstance(v, np.ndarray) and v.dtype.kind == "f": e.arrays[k] = v.astype(np.float32)
    elif isinstance(v, np.ndarray) and v.dtype.kind == "i": e.arrays[k] = v.astype(np.int32)
os.makedirs(f"{OUT}/B", exist_ok=True)
e.write_d3plot(f"{OUT}/B/d3plot")
np.savez(f"{OUT}/B_ref.npz", t=tt, x=disp, hs=hs, qs=qs, sa=sa)
print("written")

# ---------- C: like B, but the shell part is rigid (material type 20): no shell results in the states
e.arrays[A.part_material_type] = np.array([1, 20, 1], np.int32)
e.arrays[A.element_shell_stress] = qs[:, :0].astype(np.float32)
e.arrays[A.element_shell_effective_plastic_strain] = e.arrays[A.element_shell_effective_plastic_strain][:, :0]
os.makedirs(f"{OUT}/C", exist_ok=True)
e.write_d3plot(f"{OUT}/C/d3plot")
print("C written")
