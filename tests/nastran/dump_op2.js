// BinView's reading of an OP2 (+deck) as JSON for comparison with pyNastran
global.BVD3 = require(require("path").join(__dirname, "../../web/d3plot.js"));
try { global.BVBDF = require(require("path").join(__dirname, "../../web/bdf.js")); } catch (e) {}
const O = require(require("path").join(__dirname, "../../web/op2.js")), fs = require("fs"), path = require("path");
class F { constructor(p) { this.p = p; this.name = path.basename(p); this.size = fs.statSync(p).size; }
  slice(a, b) { const p = this.p, sz = this.size; return { arrayBuffer: async () => { const fd = fs.openSync(p, "r"), n = Math.max(0, Math.min(b, sz) - a), buf = Buffer.alloc(n); fs.readSync(fd, buf, 0, n, a); fs.closeSync(fd); return buf.buffer.slice(buf.byteOffset, buf.byteOffset + n); } }; }
  async arrayBuffer() { const b = fs.readFileSync(this.p); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); }
  async text() { return fs.readFileSync(this.p, "latin1"); } }
(async () => {
  let [out, ...inputs] = process.argv.slice(2);
  const fromDeck = inputs[0] === "--deck"; if (fromDeck) inputs = inputs.slice(1);
  const m = await O.Model.open(inputs.map((p) => new F(p)), () => {}, fromDeck ? { meshFrom: "deck" } : {});
  const o = { nids: Array.from(m.nodeIds), xyz: Array.from(m.X0), states: [], elems: {}, freq: m.eig ? m.eig.map((e) => e.cycles) : [], labels: [] };
  for (const F2 of m.fams()) for (let e = 0; e < F2.count; e++) { const id = F2.fam.ids[e]; if (!o.elems[id]) o.elems[id] = [F2.fam.types ? F2.fam.types[e] : F2.name, m.parts[F2.fam.part[e]].id]; }
  const keys = ["sx", "sy", "sz", "sxy", "vm", "s1", "s3", "ex:bax", "ex:bmax"].concat(m.has.strain ? ["st:exx", "st:eyy", "st:exy", "st:evm"] : []);
  for (let s = 0; s < m.states.length; s++) {
    const st = m.states[s], d = await m._nodal(s, "disp"), rec = { subcase: st.subcase, mode: st.analysis === 2 ? st.value : undefined, disp: d ? Array.from(d.t) : null, rot: d ? Array.from(d.r) : null, elem: {} };
    for (const k of keys) for (const lay of k.startsWith("ex:") ? ["max"] : ["bot", "top"]) rec.elem[`${k}_${lay}`] = Array.from(await m.elemScalar(s, k, lay), (v) => (Number.isNaN(v) ? null : v));
    o.states.push(rec); o.labels.push(m.stateLabel(s));
  }
  o.order = []; o.otypes = []; for (const F2 of m.fams()) for (let e = 0; e < F2.count; e++) { o.order.push(F2.fam.ids[e]); o.otypes.push(F2.fam.types ? F2.fam.types[e] : F2.name); }
  o.summary = m.summary();
  fs.writeFileSync(out, JSON.stringify(o));
})().catch((e) => { console.error(e); process.exit(1); });
