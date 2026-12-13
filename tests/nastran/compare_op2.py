"""Compare BinView's OP2 reading (dump_op2.js) with pyNastran (ref_pynastran.py), state by state."""
import json, sys, numpy as np
ref, our = json.load(open(sys.argv[1])), json.load(open(sys.argv[2]))
# optional: displacements from a run of the same model with output in the basic system (checks CD transforms
# independently of any reader's own transform)
if len(sys.argv) > 3:
    alt = json.load(open(sys.argv[3])); assert len(alt["states"]) == len(ref["states"])
    for a, r in zip(alt["states"], ref["states"]): r["disp"] = a["disp"]
bad, worst = [], {}
# element results are collected per quantity and compared relative to the largest magnitude of that quantity,
# like the nodal fields (a value near zero would otherwise turn float rounding into a large relative error)
pairs = {}
def put_pair(name, a, b): pp = pairs.setdefault(name, ([], [])); pp[0].append(a); pp[1].append(b)
def rel(name, a, b):
    a, b = np.asarray(a, float), np.asarray(b, float)
    if not a.size: return
    e = np.nanmax(np.abs(a - b)) / max(np.nanmax(np.abs(b)), 1e-30)
    worst[name] = max(worst.get(name, 0), e)
assert ref["nids"] == our["nids"], "node ids differ"
rel("node positions (basic)", np.array(our["xyz"]).reshape(-1, 3), ref["xyz"])
# elements: type and property
skipped_scalar = 0
for eid, (t, pid, drawable) in ref["elems"].items():
    if not drawable: skipped_scalar += 1; continue
    if eid not in our["elems"]: bad.append(f"element {eid} ({t}) missing"); continue
    if our["elems"][eid][1] != pid: bad.append(f"element {eid}: property {our['elems'][eid][1]} vs {pid}")
nidx = {n: i for i, n in enumerate(our["nids"])}
assert len(ref["states"]) == len(our["states"]), (len(ref["states"]), len(our["states"]))
for s, (r, o) in enumerate(zip(ref["states"], our["states"])):
    if o["disp"] is None: bad.append(f"state {s}: no displacement"); continue
    t = np.array(o["disp"]).reshape(-1, 3); rr = np.array(o["rot"]).reshape(-1, 3)
    ids = [int(n) for n in r["disp"] if int(n) in nidx]   # scalar points (SPOINT/EPOINT) have no position
    skipped_points = len(r["disp"]) - len(ids)
    R = np.array([r["disp"][str(n)] for n in ids])
    ii = [nidx[n] for n in ids]
    if o.get("mode") is not None and np.sum(t[ii] * R[:, :3]) < 0: R = -R   # a mode shape's sign is arbitrary
    rel("displacement (basic)", t[ii], R[:, :3]); rel("rotation (basic)", rr[ii], R[:, 3:])
# element ID → render index; plot and rigid elements carry no results and may share IDs with real elements
NORES = {"PLOTEL", "RBE2", "RBE3", "RBAR", "RROD", "RJOINT"}
eord = {}
for i, (eid, t) in enumerate(zip(our["order"], our.get("otypes", [""] * len(our["order"])))):
    if t not in NORES and eid not in eord: eord[eid] = i
skeys = [r.get("skey", f"{r['subcase']}:{r['itime']}") for r in ref["states"]]
for it, els in ref["stress"].items():
    if it not in skeys: bad.append(f"stress state {it} has no matching state"); continue
    o = our["states"][skeys.index(it)]["elem"]
    for eid, vals in els.items():
        g = eord.get(int(eid))
        if g is None: bad.append(f"stress for element {eid} not placed"); continue
        for k, v in vals.items():
            if k.startswith("vmw"):
                ours = o["vm_" + (k.split("_")[1] if "_" in k else "bot")][g]
                put_pair("von Mises vs value written", ours, v); continue
            if k.startswith("st:"):
                ours = o.get(k, [None] * (g + 1))[g]
                if ours is None: bad.append(f"state {it} element {eid}: no {k}"); continue
                put_pair({"st:exx": "strain XX", "st:eyy": "strain YY", "st:exy": "strain XY", "st:evm": "von Mises strain"}[k.rsplit("_", 1)[0]], ours, v); continue
            key = k if "_" in k else k + "_bot"
            if key in ("bax_bot", "bmax_bot"): key = "ex:" + k + "_max"
            ours = o[key][g] if key in o else None
            if ours is None: bad.append(f"state {it} element {eid}: no {k}"); continue
            put_pair({"sx": "stress XX", "sy": "stress YY", "sz": "stress ZZ", "sxy": "stress XY", "s1": "max principal", "s3": "min principal", "bax": "1D axial stress", "bmax": "1D max combined"}[k.split("_")[0]], ours, v)
for name, (a, b) in pairs.items(): rel(name, a, b)
if ref["freq"]: rel("frequencies (Hz)", our["freq"], ref["freq"])
print(our["summary"])
print(f"  {len(ref['elems']) - skipped_scalar} elements with types and properties matched" + (f"; {skipped_scalar} on scalar points (not drawn)" if skipped_scalar else ""))
# stored values must match to float32 precision; principal values and von Mises are recomputed by BinView from
# the stored (single-precision) components, so they carry a little more rounding
tol = lambda k: 5e-5 if k in ("max principal", "min principal", "von Mises vs value written") else 1e-5
for k, e in worst.items(): print(f"  {'ok ' if e < tol(k) else 'BAD'} {k:28s} max rel. difference {e:.1e}")
for b in bad[:12]: print("  BAD", b)
sys.exit(1 if bad or any(e >= tol(k) for k, e in worst.items()) else 0)
