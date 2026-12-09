// d3plot reader checks against reference values from lasso-python (made by make_d3_refs.py).
// Usage: node tests/test_d3.js fixtures/A fixtures/A_family fixtures/B fixtures/C
const fs = require("fs"), path = require("path");
const BVD3 = require(path.join(__dirname, "..", "web", "d3plot.js"));
class NFile { constructor(p) { this.p = p; this.name = path.basename(p); this.size = fs.statSync(p).size; }
  slice(a, b) { const p = this.p; b = Math.min(b ?? this.size, this.size); return { arrayBuffer: async () => { const fd = fs.openSync(p, "r"), n = Math.max(0, b - a), buf = Buffer.alloc(n); fs.readSync(fd, buf, 0, n, a); fs.closeSync(fd); return buf.buffer.slice(buf.byteOffset, buf.byteOffset + n); } }; } }
const dirFiles = (d) => fs.readdirSync(d).filter((n) => /^d3plot\d*$/.test(n)).map((n) => new NFile(path.join(d, n)));
(async () => {
  for (const dir of process.argv.slice(2)) {
    const d = await BVD3.D3plot.open(dirFiles(dir));
    const ref = JSON.parse(fs.readFileSync(dir + ".ref.json"));
    const out = { dir, summary: d.summary(), parts: d.parts.map((p) => [p.id, p.title, p.nElem]), times: Array.from(d.times) };
    const close = (a, b, tol = 1e-4) => Math.abs(a - b) <= tol * (1 + Math.abs(b));
    let bad = [];
    const chk = (name, a, b, tol) => { if (!close(a, b, tol)) bad.push(`${name}: ${a} vs ${b}`); };
    chk("nstates", d.states.length, ref.times.length, 0);
    ref.times.forEach((t, i) => chk(`time${i}`, d.times[i], t));
    for (const c of ref.checks) {
      let v;
      if (c.kind === "coord") v = (await d.coords(c.s))[3 * c.node + c.k];
      else if (c.kind === "elem") v = (await d.elemScalar(c.s, c.key, c.layer))[c.g];
      else if (c.kind === "alive") v = (await d.alive(c.s))[c.g];
      else if (c.kind === "hist") v = (await d.history({ elem: c.g }, c.key, c.layer))[c.s];
      else if (c.kind === "nid") v = d.nodeIds[c.node];
      else if (c.kind === "eid") v = d.elemInfo(c.g).id;
      chk(JSON.stringify(c), v, c.v, c.tol ?? 2e-4);
    }
    const m = BVD3.buildMesh(d);
    out.mesh = { tris: m.nTri, edges: m.edge.length / 4, beams: m.beam.length / 4 };
    out.result = bad.length ? bad.slice(0, 12) : `all ${ref.checks.length + ref.times.length + 1} checks ok`;
    if (bad.length) process.exitCode = 1;
    console.log(JSON.stringify(out, null, 0).slice(0, 900));
  }
})().catch((e) => { console.error(e); process.exit(1); });
