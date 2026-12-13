"""Small Nastran test model written for BinView's tests (MIT). Run with MYSTRAN (MIT), an open-source
Nastran-compatible solver, to produce OP2 files without geometry, so the mesh is read from the deck.

  python make_deck.py <dir>    writes binview_static.bdf (SOL 101, two load cases) and binview_modes.bdf (SOL 103),
                               plus *_basic.bdf copies with every output in the basic system (the references)

A plate of CQUAD4/CTRIA3 shells with a CBAR stiffener and a CROD brace, a block of CHEXA/CPENTA solids on it,
an RBE2 spider to a load point, and a cylindrical system (CORD2C 5) used both for input positions (CP) of a ring of
grids and as their output system (CD), which checks coordinate transforms. Units: N, mm, t, s."""
import sys
from pathlib import Path
out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
def f(v):                                     # a real in 8 columns, always with a decimal point
    for p in range(7, 0, -1):
        t = f"{v:.{p}g}"
        if "e" in t: m, e = t.split("e"); t = (m if "." in m else m + ".") + ("e" + e if True else "")
        elif "." not in t: t += "."
        if len(t) <= 8: return f"{t:<8s}"
    raise ValueError(v)
i8 = lambda v: f"{int(v):<8d}"
card = lambda name, *vals: "".join([f"{name:<8s}"] + [(" " * 8 if v is None else f(v) if isinstance(v, float) else i8(v)) for v in vals])
def cont(name, vals):                         # fields 1-8 per line, '+' continuation lines
    lines, first = [], True
    for k in range(0, len(vals), 8):
        lines.append(card(name if first else "+", *vals[k:k + 8])); first = False
    return "\n".join(lines)
B = []
NX, NY, L, W = 8, 4, 160.0, 80.0
gid = lambda i, j: 1 + i + (NX + 1) * j
for j in range(NY + 1):
    for i in range(NX + 1): B.append(card("GRID", gid(i, j), None, L * i / NX, W * j / NY, 0.0))
eid = 0
for j in range(NY):
    for i in range(NX):
        eid += 1
        a, b, c, d = gid(i, j), gid(i + 1, j), gid(i + 1, j + 1), gid(i, j + 1)
        if i == NX - 1 and j == NY - 1:           # one quad split into two triangles
            B.append(card("CTRIA3", eid, 1, a, b, c)); eid += 1; B.append(card("CTRIA3", eid, 1, a, c, d))
        else: B.append(card("CQUAD4", eid, 1, a, b, c, d))
B.append(card("PSHELL", 1, 1, 2.0, 1, None, 1))
# solid block on the plate (two layers of hexas over 2x2 plate cells, one wedge on top)
base = 1000
for k in range(1, 3):
    for j in range(0, 3):
        for i in range(0, 3): B.append(card("GRID", base + 100 * k + 10 * j + i, None, 20.0 * i, 20.0 * j, 10.0 * k))
sid = lambda i, j, k: gid(i, j) if k == 0 else base + 100 * k + 10 * j + i
for k in range(2):
    for j in range(2):
        for i in range(2):
            eid += 1
            B.append(cont("CHEXA", [eid, 2, sid(i, j, k), sid(i + 1, j, k), sid(i + 1, j + 1, k), sid(i, j + 1, k), sid(i, j, k + 1), sid(i + 1, j, k + 1), sid(i + 1, j + 1, k + 1), sid(i, j + 1, k + 1)]))
B.append(card("GRID", 1301, None, 0.0, 0.0, 30.0)); B.append(card("GRID", 1302, None, 40.0, 0.0, 30.0)); B.append(card("GRID", 1303, None, 0.0, 40.0, 30.0))
eid += 1; B.append(cont("CPENTA", [eid, 2, sid(0, 0, 2), sid(2, 0, 2), sid(0, 2, 2), 1301, 1302, 1303]))
B.append(card("PSOLID", 2, 1, 0, 2))           # IN = 2 (2x2x2 integration), required by MYSTRAN
# stiffener bar along y = W, rod brace
for i in range(NX):
    eid += 1; B.append(card("CBAR", eid, 3, gid(i, NY), gid(i + 1, NY), 0.0, 0.0, 1.0))
B.append(card("PBAR", 3, 1, 60.0, 500.0, 2000.0, 800.0))
eid += 1; B.append(card("CROD", eid, 4, gid(0, NY), gid(NX // 2, 0)))
B.append(card("PROD", 4, 1, 20.0))
# cylindrical system about an axis parallel to z through (120, 40, 0); a ring of grids given in it, output in it
B.append(cont("CORD2C", [5, 0, 120.0, 40.0, 0.0, 120.0, 40.0, 1.0, 121.0, 40.0, 0.0]))
ring = []
for k in range(6):
    g = 2001 + k; ring.append(g); B.append(card("GRID", g, 5, 15.0, 60.0 * k, 25.0, 5))
B.append(card("GRID", 2000, 5, 0.0, 0.0, 25.0, 5))
for k in range(6):                            # ring and spokes as bars (bending keeps the ring stable out of plane)
    eid += 1; B.append(card("CBAR", eid, 3, ring[k], ring[(k + 1) % 6], 0.0, 0.0, 1.0))
    eid += 1; B.append(card("CBAR", eid, 3, 2000, ring[k], 0.0, 0.0, 1.0))
# RBE2 spider: ring centre to four plate grids under it
B.append(cont("RBE2", [9001, 2000, 123456, gid(6, 1), gid(7, 1), gid(6, 3), gid(7, 3)]))
B.append(card("MAT1", 1, 70000.0, None, 0.33, 2.7e-9))
B.append(card("SPC1", 1, 123456, *[gid(0, j) for j in range(NY + 1)]))
B.append(card("FORCE", 10, gid(NX, 0), 0, 1.0, 0.0, 0.0, -1500.0))
B.append(card("FORCE", 10, 2003, 5, 1.0, 400.0, 0.0, 0.0))          # radial force in the cylindrical system
B.append(card("PLOAD2", 20, -0.05, *range(1, 9)))
B.append(card("EIGRL", 30, None, None, 6))
bulk = "\n".join(B)
case = lambda sol, body: f"ID BINVIEW,TEST\nSOL {sol}\nCEND\nTITLE = BinView Nastran test model\nECHO = NONE\nDISP(PLOT) = ALL\nSTRESS(PLOT) = ALL\nSPCFORCE(PLOT) = ALL\nSPC = 1\n{body}BEGIN BULK\nPARAM,POST,-1\n{bulk}\nENDDATA\n"
# the same model with every output in the basic system (CD = 0): the reference for the cylindrical output transform
basic = "\n".join(l[:48] + f"{0:<8d}" if l.startswith("GRID") and l[48:56].strip() == "5" else l for l in B)
static_case = "SUBCASE 1\n  LABEL = TIP AND RADIAL FORCE\n  LOAD = 10\nSUBCASE 2\n  LABEL = PRESSURE ON ROOT BAY\n  LOAD = 20\n"
(out / "binview_static_basic.bdf").write_text(case(101, static_case).replace(bulk, basic))
(out / "binview_static.bdf").write_text(case(101, static_case))
(out / "binview_modes.bdf").write_text(case(103, "METHOD = 30\n"))
(out / "binview_modes_basic.bdf").write_text(case(103, "METHOD = 30\n").replace(bulk, basic))
print("grids", sum(1 for l in B if l.startswith("GRID")), "elements", eid)
