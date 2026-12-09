// Node checks of the JS core against the public sample binout (kg-m-s model).
// Usage: node test_core.js path/to/binout
const fs = require("fs");
const path = require("path");
const BV = require("../web/core.js");
const U = require("../web/units.js");

const sample = process.argv[2] || "sample/LS-DYNA-sample/binout";
let fails = 0;
const assert = (ok, msg) => { if (!ok) { console.error("FAIL", msg); fails++; process.exitCode = 1; } else console.log("ok  ", msg); };
const sumCols = (A) => { const s = new Float64Array(A.nrow); for (let i = 0; i < A.nrow; i++) for (let j = 0; j < A.ncol; j++) { const q = A.data[i * A.ncol + j]; if (!Number.isNaN(q)) s[i] += q; } return s; };
const sd = (a) => { const s = a.slice(5000, 15000); const m = s.reduce((p, q) => p + q, 0) / s.length; return Math.sqrt(s.reduce((p, q) => p + (q - m) ** 2, 0) / s.length); };

(async () => {
  const file = new File([fs.readFileSync(sample)], path.basename(sample));
  const t0 = Date.now();
  const b = await BV.Binout.open([file]);
  console.log(`indexed in ${Date.now() - t0} ms`);

  assert(JSON.stringify(b.branches()) === JSON.stringify(
    ["elout/shell", "glstat", "matsum", "ncforc/master_1", "ncforc/slave_1", "nodout"]), "branches");

  const ke = await b.read("glstat", "kinetic_energy");
  assert(Math.abs(ke.data[0] - 0.5 * 157 * 100 ** 2) < 1, `initial KE ${ke.data[0]}`);

  const labels = await b.columnLabels("matsum", "y_rbvelocity");
  const v = await b.column("matsum", "y_rbvelocity", labels.indexOf("4"));
  const t = await b.time("ncforc/master_1");
  const impulse = BV.trapz(sumCols(await b.read("ncforc/master_1", "y_force")), t), dmv = 157 * (v[v.length - 1] - v[0]);
  assert(Math.abs(impulse - dmv) / impulse < 1e-5, `impulse ${impulse.toFixed(3)} vs m·Δv ${dmv.toFixed(3)}`);

  const names = await b.entityNames("matsum");
  assert(names.get(3) === "LSHELL3", `part names ${[...names.values()]}`);
  assert((await b.columnLabels("elout/shell", "sig_xx")).length === 4200, "elout columns");

  // ---- units
  assert(U.toSI("ton-mm-s", U.D.energy) === 1e-3, "ton-mm-s energy unit = mJ");
  assert(U.toSI("kg-mm-ms", U.D.force) === 1e3, "kg-mm-ms force unit = kN");
  assert(Math.abs(U.toSI("ton-mm-s", U.D.stress) - 1e6) < 1e-6, "ton-mm-s stress unit = MPa");
  assert(U.same(U.guess("x_force").dim, U.D.force) && U.same(U.guess("internal_energy").dim, U.D.energy) &&
    U.same(U.guess("sig_xx").dim, U.D.stress) && U.same(U.guess("y_displacement").dim, U.D.length) &&
    U.same(U.guess("energy_ratio").dim, U.D.none) && U.same(U.guess("x_acceleration").dim, U.D.accel), "dimension guessing");

  // ---- filters read time units from the curve (SI seconds)
  const tt = Float64Array.from({ length: 20000 }, (_, i) => i * 1e-4);
  for (const [name, fn, f] of [["CFC60", (c) => BV.cfc(c, 60), 100], ["CFC180", (c) => BV.cfc(c, 180), 300], ["LP 250 Hz", (c) => BV.butterworth(c, 250), 250]]) {
    const y = tt.map((x) => Math.sin(2 * Math.PI * f * x));
    const db = 20 * Math.log10(sd(fn(new BV.Curve(tt, y, { ydim: U.D.force })).y) / sd(y));
    assert(Math.abs(db + 3) < 0.1, `${name} @${f} Hz = ${db.toFixed(2)} dB`);
  }
  // same signal with time in ms (kg-mm-ms model): converted to SI first, so identical corner
  const tms = tt.map((x) => x * 1e3), sig = tt.map((x) => Math.sin(2 * Math.PI * 100 * x));
  const cms = new BV.Curve(tms.map((x) => x * U.toSI("kg-mm-ms", U.D.time)), sig, { ydim: U.D.force });
  assert(Math.abs(20 * Math.log10(sd(BV.cfc(cms, 60).y) / sd(sig)) + 3) < 0.1, "CFC60 on a ms-time model: still −3 dB at 100 Hz");
  let threw = false; try { BV.cfc(BV.crossplot(cms, cms), 60); } catch { threw = true; }
  assert(threw, "filter refuses a cross-plot (x is not time)");

  // ---- F–D workflow with dimension propagation
  const tm = await b.time("matsum");
  const vel = new BV.Curve(tm, v, { ydim: U.D.velocity });
  const stroke = BV.negate(BV.integrate(vel));
  assert(U.same(stroke.ydim, U.D.length), "∫ velocity dt → length");
  const force = BV.absolute(new BV.Curve(t, sumCols(await b.read("ncforc/slave_1", "y_force")), { ydim: U.D.force }));
  const fd = BV.crossplot(stroke, force);
  assert(U.same(fd.xdim, U.D.length) && U.same(fd.ydim, U.D.force) && fd.t && fd.t.length === fd.length, "cross-plot: x = length, y = force, time kept");
  const ed = BV.integrate(fd);
  assert(U.same(ed.ydim, U.D.energy) && ed.yq === "Energy", `∫ F dx → ${ed.yq} [${U.unitsFor(ed.ydim)[0][0]}]`);
  const m = BV.crushMetrics(fd);
  assert(Math.abs(m["energy absorbed (loading)"] - 818853.80) < 1, `loading energy ${m["energy absorbed (loading)"].toFixed(2)} (Python 818853.80)`);
  let iMax = 0; for (let i = 1; i < fd.length; i++) if (fd.x[i] > fd.x[iMax]) iMax = i;
  assert(Math.abs(ed.y[iMax] - m["energy absorbed (loading)"]) < 1, "energy curve at max stroke = crush energy");
  assert(U.same(BV.differentiate(stroke).ydim, U.D.velocity), "d(length)/dt → velocity");

  // ---- CSV with units (kN, mm) round trip back to SI
  const csv = BV.toCSV([fd], () => ({ x: ["mm", 1e-3], y: ["kN", 1e3] }));
  const back = BV.fromCSV(csv)[0];
  assert(csv.split("\n")[0].includes("[kN]") && Math.abs(back.y[50] - fd.y[50]) / fd.y[50] < 1e-8 && U.same(back.ydim, U.D.force), "CSV in kN/mm round trip");

  // ---- insights
  const cards = await BV.insights(b, "kg-m-s");
  const by = Object.fromEntries(cards.map((c) => [c.title, c]));
  console.log("     insights:", cards.map((c) => `${c.title} [${c.level}] ${c.value}`).join(" | "));
  assert(by["Energy ratio"] && by["Energy ratio"].level === "ok", "energy ratio check ok");
  assert(by["Hourglass energy"] && by["Sliding interface energy"] && by["Time step"] && by["Energy absorbers"], "all checks produced");
})().then(() => { console.log(fails ? `${fails} FAILED` : "all passed"); if (fails) process.exitCode = 1; });
