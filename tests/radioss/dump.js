// dump BinView's reading of a Radioss animation family as raw files, for comparison with anim_to_vtk
global.BVD3 = require(require("path").join(__dirname, "../../web/d3plot.js"));
const R = require(require("path").join(__dirname, "../../web/radanim.js")), fs = require("fs");
class F { constructor(p) { this.p = p; this.name = p.split("/").pop(); this.size = fs.statSync(p).size; }
  slice(a, b) { const p = this.p, sz = this.size; return { arrayBuffer: async () => { const fd = fs.openSync(p, "r"), n = Math.max(0, Math.min(b, sz) - a), buf = Buffer.alloc(n); fs.readSync(fd, buf, 0, n, a); fs.closeSync(fd); return buf.buffer.slice(buf.byteOffset, buf.byteOffset + n); } }; } }
(async () => {
  const [dir, out] = process.argv.slice(2);
  const files = fs.readdirSync(dir).filter(R.isAnimName).map((n) => new F(dir + "/" + n));
  const d = await R.RadAnim.open(files); fs.mkdirSync(out, { recursive: true });
  const w = (name, a) => fs.writeFileSync(`${out}/${name}`, Buffer.from(a.buffer, a.byteOffset, a.byteLength));
  const n = d.n, keys = d.results().map((r) => r.key);
  w("X0.f32", d.X0); w("node_ids.i32", d.nodeIds);
  for (const [nm, fam] of [["solid", d.solids], ["shell", d.shells], ["beam", d.beams]]) {
    w(`${nm}_ids.i32`, fam.ids); w(`${nm}_part.i32`, Int32Array.from(fam.part, (k) => d.parts[k].id));
  }
  const ELEM = [["sx", "top"], ["sy", "top"], ["sxy", "top"], ["sx", "bot"], ["sxy", "bot"], ["eps", "top"], ["eps", "bot"], ["eps", "max"], ["eps", "mid"],
    ["vm", "max"], ["s1", "max"], ["p", "max"], ["sz", "max"], ["thk", "max"]].filter(([k]) => keys.includes(k));
  for (let s = 0; s < d.states.length; s++) {
    w(`x_${s}.f32`, await d.coords(s));
    for (const k of ["dx", "dy", "dz"]) w(`${k}_${s}.f32`, await d.nodeScalar(s, k));
    if (keys.includes("vel")) w(`vel_${s}.f32`, await d.nodeVec(s, "vel"));
    for (const [k, l] of ELEM) w(`${k}_${l}_${s}.f32`, await d.elemScalar(s, k, l));
    const a = await d.alive(s); w(`alive_${s}.u8`, a || new Uint8Array(d.nElem).fill(1));
  }
  fs.writeFileSync(`${out}/meta.json`, JSON.stringify({ states: d.states.length, n, elem: ELEM.map((x) => x.join("_")), vel: keys.includes("vel"), times: Array.from(d.times), aux: d.auxShells ? Array.from(d.auxShells) : [] }));
})().catch((e) => { console.error(e); process.exit(1); });
