"""Batch mode, end to end in headless Chromium.

usage: python tests/batch/test_batch.py <index.html> <runs folder>

The runs folder holds one sub-folder per run (tests/batch/runs: the Radioss test model pulled at three
speeds). The test builds a session on one run through the app (raw curves, a CFC filter, a cross-plot),
saves it, reloads the page, then runs File > Batch on every run from the saved session and checks:
  - the curves rebuilt on the run the session came from equal the interactive ones, value for value;
  - every run gets its pages, curves and reports; the runs differ where the physics differs;
  - a run that cannot be opened and a curve saved in the old session format are handled;
  - the summary tables, comparison pages and log are written, and the open pages are left as they were.
"""
import csv, io, json, os, shutil, sys, tempfile, zipfile
from playwright.sync_api import sync_playwright

html, src = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
work = tempfile.mkdtemp(prefix="bvbatch_")
runs = os.path.join(work, "runs"); shutil.copytree(src, runs)
os.makedirs(os.path.join(runs, "broken")); open(os.path.join(runs, "broken", "jobT01"), "wb").write(b"not a time history")
base = "pull_v10"
fails = []
def check(ok, what):
    print(("ok   " if ok else "FAIL ") + what)
    if not ok: fails.append(what)

errs = []
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={"width": 1500, "height": 950}, accept_downloads=True)
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: m.type == "error" and errs.append(m.text))
    pg.set_default_timeout(120000)
    pg.goto("file://" + html); pg.wait_for_function("typeof BVApp === 'object' && typeof BV === 'object'")
    t01 = [f for f in os.listdir(os.path.join(runs, base)) if f.endswith("T01")][0]
    pg.set_input_files("#fileinput", [os.path.join(runs, base, t01)]); pg.wait_for_function("BVApp.runs.size === 1")
    ref = pg.evaluate("""async () => {
      const A = BVApp, run = [...A.runs.keys()][0], csv = {};
      const dump = (pg) => pg.panels.map((p) => BV.toCSV(p.curves.filter((c) => p.visible.get(c.uid) !== false), (c) => ({ x: A.unitFor(p, 'x'), y: A.unitFor(p, p.axis.get(c.uid) || 'y') })));
      // page 1: kinetic energy, raw and CFC 180
      A.pages[0].title = 'Energy';
      await A.selectComp(run, 'glstat', 'kinetic_energy'); await A.plotSelected();
      A.sel = [A.panel().curves[0].uid]; document.querySelector('#f-type').value = 'cfc'; document.querySelector('#f-type').onchange();
      document.querySelector('#fp-a').value = '180'; document.querySelector('#f-hide').checked = false; A.applyFilter();
      // page 2: reaction force against displacement of the pulled node
      A.newPage('Force-displacement');
      // the node with the largest reaction force (the pulled one)
      const b = A.runs.get(run).b, labs = await b.columnLabels('node', 'x_reaction_force'), F = await b.read('node', 'x_reaction_force');
      let node = labs[0], best = -1;
      labs.forEach((l, j) => { let m = 0; for (let i = 0; i < F.nrow; i++) m = Math.max(m, Math.abs(F.data[i * F.ncol + j]) || 0); if (m > best) { best = m; node = l; } });
      await A.selectComp(run, 'node', 'x_displacement'); A.entSel = [node]; await A.plotSelected();
      await A.selectComp(run, 'node', 'x_reaction_force'); A.entSel = [node]; await A.plotSelected();
      const cs = A.panel().curves; A.sel = [cs[0].uid, cs[1].uid];
      document.querySelector('#op').value = 'Cross-plot (1st = x, 2nd = y)'; A.applyMath();   // goes to its own page
      return { run, node, csv: A.pages.map(dump), pages: A.pages.length, curves: A.pages.map((pg) => pg.panels[0].curves.length), session: A.sessionObject() }; }""")
    print("session made on", base, "node", ref["node"], "curves per page", ref["curves"])
    sess = ref["session"]
    # one curve in the old format (no recipe): it must still be found through its source string
    del sess["pages"][0]["panels"][0]["curves"][0]["recipe"]
    sp = os.path.join(work, "pulls.bvsession.json"); json.dump(sess, open(sp, "w"))

    # fresh page, nothing open: batch from the saved session file through the dialog
    pg.reload(); pg.wait_for_function("typeof BVApp === 'object'")
    before = pg.evaluate("BVApp.pages.length")
    pg.get_by_text("File", exact=True).first.click(); pg.get_by_text("Batch…", exact=True).first.click()
    check(pg.is_visible("#batchdlg"), "File > Batch… opens the dialog")
    pg.check("#bt-src-file"); pg.set_input_files("#bt-sessfile", sp)
    pg.set_input_files("#bt-dir", runs)
    detected = pg.inner_text("#bt-runs")
    check(all(r in detected for r in ["pull_v8", "pull_v10", "pull_v12", "broken"]), "runs detected: " + detected.replace("\n", " | "))
    for k in ["#bt-png", "#bt-csv", "#bt-html", "#bt-pptx", "#bt-summary", "#bt-compare"]: pg.check(k)
    pg.check("#bt-dest-zip")
    with pg.expect_download() as dl: pg.click("#bt-run")
    zp = os.path.join(work, "out.zip"); dl.value.save_as(zp)
    pg.wait_for_function("!document.querySelector('#bt-run').disabled")
    log = pg.inner_text("#bt-log")
    after = pg.evaluate("({ pages: BVApp.pages.length, runs: BVApp.runs.size, cur: BVApp.cur })")
    pg.screenshot(path=os.path.join(work, "after.png"))
    b.close()

print(log.split("\n")[0])
z = zipfile.ZipFile(zp); names = set(z.namelist())
for r in ["pull_v8", "pull_v10", "pull_v12"]:
    want = {f"{r}/01_Energy.png", f"{r}/02_Force-displacement.png", f"{r}/01_Energy.csv", f"{r}/02_Force-displacement.csv", f"{r}/{r}_report.html", f"{r}/{r}_report.pptx"}
    check(want <= names, f"{r}: page images, curves and reports written")
check({"summary.csv", "summary_by_run.csv", "batch_log.txt", "comparison/comparison_report.html", "comparison/comparison_report.pptx"} <= names, "summary, comparison and log written")
check(not any(n.startswith("broken/") for n in names), "nothing written for the broken run")
blog = z.read("batch_log.txt").decode()
check("broken: could not be opened" in blog, "broken run reported in the log")
check("not found" not in blog, "every curve found on every run (incl. the old-format one)")
# replay fidelity: the run the session was built on gives the same numbers as the interactive pages
for name, pages in zip(["01_Energy", "02_Force-displacement", "03_Force_vs_Displacement"], ref["csv"]):
    got = z.read(f"{base}/{name}.csv").decode().strip()
    check(got == pages[0].strip(), f"{base}/{name}.csv equals the interactive curves ({len(got.splitlines())} rows)")
rows = list(csv.DictReader(io.StringIO(z.read("summary.csv").decode())))
val = lambda run, curve, q: next((float(r["value"]) for r in rows if r["run"] == run and r["curve"] == curve and r["quantity"] == q), None)
xp = [r["curve"] for r in rows if r["quantity"] == "energy absorbed"]
check(len(set(xp)) == 1 and len(xp) == 3, f"crush metrics for the cross-plot on every run: {sorted(set(xp))}")
if xp:
    e = {r: val(r, xp[0], "energy absorbed") for r in ["pull_v8", "pull_v10", "pull_v12"]}
    print("  energy absorbed:", e)
    check(len(set(e.values())) == 3, "the runs differ")
wide = list(csv.reader(io.StringIO(z.read("summary_by_run.csv").decode())))
check([r[0] for r in wide[1:]] == ["pull_v8", "pull_v10", "pull_v12"] and len(wide[0]) > 10, f"summary_by_run: {len(wide) - 1} rows × {len(wide[0])} columns")
rep = z.read("comparison/comparison_report.html").decode()
check(rep.count("pull_v") >= 6, "comparison report shows every run")
check(after["pages"] == before and after["runs"] == 0, f"open pages left as they were: {after}")
check(not errs, f"no page errors {errs[:3]}")
print("work files:", work)
print("all passed" if not fails else f"{len(fails)} FAILED"); sys.exit(1 if fails else 0)
