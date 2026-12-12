// Compare BinView's T01 reader (web/radth.js) with OpenCourant th_to_csv output of a run made with /TH/TITLE:
// every column's Radioss variable name and values (forces converted from impulses the same way).
// usage: node check_th.js <jobT01> <jobT01.csv>
const path = require("path"), fs = require("fs");
const T = require(path.join(__dirname, "../../web/radth.js"));
const [t01, csvPath] = process.argv.slice(2);
class F { constructor(p) { this.p = p; this.name = path.basename(p); } async arrayBuffer() { const b = fs.readFileSync(this.p); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); } }
const splitCsv = (line) => line.match(/("([^"]*)"|[^,]+)/g).map((x) => x.replace(/^"|"$/g, ""));
(async () => {
  const th = await T.RadTH.open([new F(t01)]);
  const lines = fs.readFileSync(csvPath, "utf8").trim().split("\n"), head = splitCsv(lines[0]);
  const rows = lines.slice(1).map((l) => l.split(",").map(Number));
  const cols = th.flatColumns();
  let bad = 0, worst = 0, nameOk = 0;
  const fail = (m) => { bad++; if (bad < 15) console.log("  BAD", m); };
  if (head.length - 1 !== cols.length) fail(`column count: csv ${head.length - 1}, BinView ${cols.length}`);
  if (rows.length !== th.times.length) fail(`output count: csv ${rows.length}, BinView ${th.times.length}`);
  for (let i = 0; i < rows.length; i++) if (Math.abs(rows[i][0] - th.times[i]) > 1e-6 * Math.max(1, Math.abs(th.times[i]))) { fail(`time at ${i}`); break; }
  cols.forEach((c, k) => {
    const h = head[k + 1];
    // global columns: th_to_csv uses its own long names; groups: the last word is the Radioss variable name
    if (c.group !== "global") { const want = h.trim().split(/\s+/).pop(); if (want !== c.name) fail(`column ${k + 1} "${h.trim()}": BinView name ${c.name}`); else nameOk++; }
    let scale = 0; for (let i = 0; i < rows.length; i++) scale = Math.max(scale, Math.abs(rows[i][k + 1] || 0));
    for (let i = 0; i < rows.length; i++) {
      const a = c.y[i], b = rows[i][k + 1];
      if (Number.isNaN(b)) continue;                      // th_to_csv leaves the very last value out
      const e = Math.abs(a - b) / Math.max(scale, 1e-30);
      if (e > worst) worst = e;
      if (e > 1e-5) { fail(`column ${k + 1} (${c.group} ${c.entity} ${c.name}) at t=${th.times[i]}: ${a} vs ${b}`); break; }
    }
  });
  console.log(`${path.basename(t01)}: ${th.times.length} outputs, ${cols.length} columns, ${nameOk} group variable names matched, max rel. difference ${worst.toExponential(1)}`);
  console.log(bad ? `${bad} problem(s)` : "all ok");
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
