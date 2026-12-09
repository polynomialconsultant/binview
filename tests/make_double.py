"""Convert fixture B (single precision, written by lasso) to a double-precision d3plot family, word by word.

    python tests/make_double.py fixtures/B fixtures/B64
"""
import numpy as np, struct, os, sys
src, dst = sys.argv[1], sys.argv[2]
os.makedirs(dst, exist_ok=True)
g = open(src + "/d3plot", "rb").read()
w = np.frombuffer(g, "<i4"); f = np.frombuffer(g, "<f4")
out = bytearray()
I = lambda v: out.extend(struct.pack("<q", int(v)))
F = lambda v: out.extend(struct.pack("<d", float(v)))
# header: title words 0-9 and release (13) are text, word 14 is float, the rest integers
for k in range(64):
    if k < 10 or k == 13: out.extend(g[4 * k:4 * k + 4] + b"\0\0\0\0")
    elif k == 14: F(f[k])
    else: I(w[k])
hd = {n: int(w[i]) for n, i in [("numnp", 16), ("nel8", 23), ("nel2", 28), ("nel4", 31), ("narbs", 39), ("nelt", 40)]}
p = 64
for v in f[p:p + 3 * hd["numnp"]]: F(v)
p += 3 * hd["numnp"]
for n in (9 * hd["nel8"] + 9 * hd["nelt"] + 6 * hd["nel2"] + 5 * hd["nel4"] + hd["narbs"],):
    for v in w[p:p + n]: I(v)
    p += n
# titles: marker, then (ntype, count, [id, 72-byte title]...), markers
b = 4 * p
while b + 4 <= len(g):
    fv = struct.unpack("<f", g[b:b + 4])[0]; iv = struct.unpack("<i", g[b:b + 4])[0]
    if abs(fv + 999999) < 0.5: F(-999999.0); b += 4; continue
    if iv == 90001:
        I(iv); cnt = struct.unpack("<i", g[b + 4:b + 8])[0]; I(cnt); b += 8
        for _ in range(cnt): I(struct.unpack("<i", g[b:b + 4])[0]); out.extend(g[b + 4:b + 76]); b += 76
        continue
    break
# pad to a block
out.extend(b"\0" * ((-len(out)) % 4096))
open(dst + "/d3plot", "wb").write(out)
# states: all floats
for name in sorted(os.listdir(src)):
    if name == "d3plot": continue
    s = np.frombuffer(open(src + "/" + name, "rb").read(), "<f4")
    open(dst + "/" + name, "wb").write(s.astype("<f8").tobytes())
print("ok", len(out))
