"""Small OpenRadioss / OpenCourant test model written from scratch (MIT, for BinView tests):
a solid bar and a shell strip, each fixed at x=0 and pulled at x=L, necked at mid-length so that
elements fail (EPS_p_max) and are deleted. Units kg, mm, ms (stress in GPa)."""
import sys
from pathlib import Path
out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True); job = "binview_test"
L, NX = 20.0, 20
f = lambda v: f"{v:20.6g}"
i10 = lambda *v: "".join(f"{int(x):10d}" for x in v)
nodes, bricks, shells = [], [], []
def neck(x): return 1 - 0.2 * max(0, 1 - abs(x - L / 2) / 3)
nid = 0; grid = {}
for i in range(NX + 1):          # solid bar 2x2 elements in section, 2 mm x 2 mm
    x = L * i / NX
    for j in range(3):
        for k in range(3):
            nid += 1; grid[i, j, k] = nid; nodes.append((nid, x, (j - 1) * neck(x), (k - 1) * neck(x)))
eid = 0
for i in range(NX):
    for j in range(2):
        for k in range(2):
            eid += 1; g = lambda a, b, c: grid[i + a, j + b, k + c]
            bricks.append((eid, g(0,0,0), g(1,0,0), g(1,1,0), g(0,1,0), g(0,0,1), g(1,0,1), g(1,1,1), g(0,1,1)))
sg = {}
for i in range(NX + 1):          # shell strip 4 elements wide, at z = 10
    x = L * i / NX
    for j in range(5):
        nid += 1; sg[i, j] = nid; nodes.append((nid, x, (j - 2) * 0.75 * neck(x), 10.0))
for i in range(NX):
    for j in range(4):
        eid += 1; shells.append((eid, sg[i, j], sg[i + 1, j], sg[i + 1, j + 1], sg[i, j + 1]))
fixed = [grid[0, j, k] for j in range(3) for k in range(3)] + [sg[0, j] for j in range(5)]
pulled = [grid[NX, j, k] for j in range(3) for k in range(3)] + [sg[NX, j] for j in range(5)]
def th(kind, gid, title, var, obj):
    rows = lambda v, fmt, w=10: "\n".join("".join(fmt(x) for x in v[k:k + w]) for k in range(0, len(v), w))
    per = 1 if kind in ("NODE", "SHELL") else 10      # these take one object (and an optional skew) per line
    return f"/TH/{kind}/{gid}\n{title}\n" + rows(var, lambda x: f"{x:<10}") + "\n" + rows(obj, lambda x: f"{x:10d}", per)
sep = "#---1----|----2----|----3----|----4----|----5----|----6----|----7----|----8----|----9----|---10----|"
D = [f"#RADIOSS STARTER\n/BEGIN\n{job}\n      2022         0\n" + f"{'kg':>20}{'mm':>20}{'ms':>20}\n" * 2 + sep,
     "/TITLE\nBinView reader test: necked bar and strip in tension with element deletion",
     "/NODE"] + [f"{n:10d}{f(x)}{f(y)}{f(z)}" for n, x, y, z in nodes] + [
     "/MAT/PLAS_JOHNS/1\nSteel_failing\n" + f(7.85e-6) + "\n" + f(210) + f(0.3) + "         0\n" + f(0.3) + f(0.5) + f(0.3) + f(0.25) + f(0) + "\n" + f(0) * 2 + "         0         0" + f(0) * 2 + "\n" + f(0) * 4,
     "/PROP/SOLID/1\nBrick\n" + i10(14, 0, 0, 0, 0, 0, 0) + "\n" + f(0) * 5 + "\n" + f(0) + "         0" + f(0) * 2,
     "/PROP/SHELL/2\nShell\n" + i10(24, 0, 0, 0) + "\n" + f(0) * 5 + "\n" + i10(5, 0) + f(1.0) + f(0) + i10(1, 1),
     "/PART/1\nSolid_bar\n" + i10(1, 1, 0), "/BRICK/1"] + [i10(*b) for b in bricks] + [
     "/PART/2\nShell_strip\n" + i10(2, 1, 0), "/SHELL/2"] + [i10(*s) for s in shells] + [
     "/GRNOD/NODE/1\nfixed\n" + "\n".join(i10(*fixed[k:k + 10]) for k in range(0, len(fixed), 10)),
     "/GRNOD/NODE/2\npulled\n" + "\n".join(i10(*pulled[k:k + 10]) for k in range(0, len(pulled), 10)),
     "/BCS/1\nfixed_end\n#  Tra rot   skew_ID  grnod_ID\n   111 111         0         1",
     "/BCS/2\npulled_end_lateral\n#  Tra rot   skew_ID  grnod_ID\n   011 111         0         2",
     "/FUNCT/1\nramp\n" + f(0) + f(0) + "\n" + f(0.1) + f(1) + "\n" + f(100) + f(1),
     "/IMPVEL/1\npull\n#funct_IDT       Dir   skew_ID sensor_ID  grnod_ID  frame_ID     Icoor\n         1         X         0         0         2         0         0\n" + f(0) + f(10.0) + f(0) + f(0),
     # time-history groups: nodes (with reactions at the fixed end), solids, shells and parts
     th("NODE", 1, "nodes", ["DEF", "REACX", "REACY", "REACZ"], [fixed[0], fixed[4], pulled[4], grid[NX // 2, 1, 1]]),
     th("BRICK", 2, "bricks", ["DEF"], [1, 2, 37, 40]),
     th("SHELL", 3, "shells", ["DEF"], [81, 82, 117, 120]),
     th("PART", 4, "parts", ["DEF"], [1, 2]),
     "/END"]
(out / f"{job}_0000.rad").write_text("\n".join(D) + "\n")
(out / f"{job}_0001.rad").write_text(f"""/RUN/{job}/1/
                 1.0
/VERS/2022
/ANIM/DT
0.0 0.1
/ANIM/VECT/DISP
/ANIM/VECT/VEL
/ANIM/ELEM/EPSP
/ANIM/ELEM/VONM
/ANIM/BRICK/TENS/STRESS
/ANIM/SHELL/TENS/STRESS/ALL
/ANIM/SHELL/EPSP/ALL
/ANIM/ELEM/THIC
/DT/BRICK/DEL
0.67 1.0E-6
/DT/SHELL/DEL
0.67 1.0E-6
/TH/TITLE
/TFILE/0
0.01
/PRINT/-1000
/END
""")
print(f"{len(nodes)} nodes, {len(bricks)} bricks, {len(shells)} shells")
