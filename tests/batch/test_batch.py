"""Batch mode, end to end in headless Chromium.

usage: python tests/batch/test_batch.py <index.html> <runs folder> [<nastran folder> <d3plot fixtures>]

1. Radioss (tests/batch/runs: the Radioss test model pulled at 8, 10 and 12 mm/ms, time history + animation files).
   A session is built on pull_v10 through the app:
   - time-history curves, a CFC filter and a cross-plot;
   - an element history read from the animation files;
   - a von Mises 3D view.
   It is saved, the page reloaded, and File > Batch is run from the session file on the three runs plus a broken
   one. Checks:
   - curves rebuilt on pull_v10 equal the interactive ones, value for value;
   - 3D images, animation and peak values come out for every run;
   - the peak on pull_v10 equals a direct scan of its states;
   - comparison pages and montages are written, and the open pages are left alone.
2. Nastran (tests/nastran/mystran): a mode-shape view batched over two OP2 runs of one model. Checks the mode-shape
   animation and that the frequencies equal the OP2's.
3. d3plot (fixtures/A and fixtures/A_family hold the same results, one file vs a family). Checks that both give the
   same peak, at the same element.
4. Command line: cli/binview_batch.py with the Radioss session gives the same files, curves and summary as the dialog.
"""
import csv, glob, pathlib, io, json, os, shutil, subprocess, sys, tempfile, zipfile
from playwright.sync_api import sync_playwright

html, src = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
nas_dir = os.path.abspath(sys.argv[3]) if len(sys.argv) > 3 else None
d3_dir = os.path.abspath(sys.argv[4]) if len(sys.argv) > 4 else None
work = tempfile.mkdtemp(prefix="bvbatch_")
fails = []
def check(ok, what):
    print(("ok   " if ok else "FAIL ") + what)
    if not ok: fails.append(what)
def rows_of(z, name="summary.csv"): return list(csv.DictReader(io.StringIO(z.read(name).decode())))
def gif_frames(data):
    # count image descriptors after the header; enough to check an animation was written
    try:
        from PIL import Image
        im = Image.open(io.BytesIO(data)); return im.n_frames, im.size
    except ImportError:
        return data.count(b"\x21\xf9\x04"), None

errs = []
with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
    pg = b.new_page(viewport={"width": 1500, "height": 950}, accept_downloads=True)
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.on("console", lambda m: m.type == "error" and errs.append(m.text))
    pg.set_default_timeout(300000)
    def fresh():
        pg.goto("file://" + html); pg.wait_for_function("typeof BVApp === 'object' && typeof BV === 'object'")
    def set_result(key):
        pg.evaluate("""async (key) => { const s = document.querySelector('#d3-result'); s.value = key; s.dispatchEvent(new Event('change')); await new Promise((r) => setTimeout(r, 600)); }""", key)
    def run_dialog(session_path, runs, zp, extra=()):
        pg.goto("file://" + html); pg.wait_for_function("typeof BVApp === 'object'")
        pg.get_by_text("File", exact=True).first.click(); pg.get_by_text("Batch…", exact=True).first.click()
        pg.check("#bt-src-file"); pg.set_input_files("#bt-sessfile", session_path); pg.wait_for_timeout(300)
        pg.set_input_files("#bt-dir", runs)
        for k in ["#bt-png", "#bt-csv", "#bt-summary", "#bt-compare", *extra]: pg.check(k)
        pg.check("#bt-dest-zip")
        detected = pg.inner_text("#bt-runs")
        with pg.expect_download() as dl: pg.click("#bt-run")
        dl.value.save_as(zp); pg.wait_for_function("!document.querySelector('#bt-run').disabled")
        return detected, pg.inner_text("#bt-log"), zipfile.ZipFile(zp)

    # ---------------------------------------------------------------- 1. Radioss
    print("== Radioss: time history + animation")
    runs = os.path.join(work, "runs"); shutil.copytree(src, runs)
    os.makedirs(os.path.join(runs, "broken")); open(os.path.join(runs, "broken", "jobT01"), "wb").write(b"not a time history")
    base = "pull_v10"
    fresh()
    pg.set_input_files("#fileinput", glob.glob(os.path.join(runs, base, "*T01"))); pg.wait_for_function("BVApp.runs.size === 1")
    ref = pg.evaluate("""async () => {
      const A = BVApp, run = [...A.runs.keys()][0];
      const dump = (pg) => pg.panels.map((p) => BV.toCSV(p.curves.filter((c) => p.visible.get(c.uid) !== false), (c) => ({ x: A.unitFor(p, 'x'), y: A.unitFor(p, p.axis.get(c.uid) || 'y') })));
      A.pages[0].title = 'Energy';
      await A.selectComp(run, 'glstat', 'kinetic_energy'); await A.plotSelected();
      A.sel = [A.panel().curves[0].uid]; document.querySelector('#f-type').value = 'cfc'; document.querySelector('#f-type').onchange();
      document.querySelector('#fp-a').value = '180'; document.querySelector('#f-hide').checked = false; A.applyFilter();
      A.newPage('Force-displacement');
      const b = A.runs.get(run).b, labs = await b.columnLabels('node', 'x_reaction_force'), F = await b.read('node', 'x_reaction_force');
      let node = labs[0], best = -1;
      labs.forEach((l, j) => { let m = 0; for (let i = 0; i < F.nrow; i++) m = Math.max(m, Math.abs(F.data[i * F.ncol + j]) || 0); if (m > best) { best = m; node = l; } });
      await A.selectComp(run, 'node', 'x_displacement'); A.entSel = [node]; await A.plotSelected();
      await A.selectComp(run, 'node', 'x_reaction_force'); A.entSel = [node]; await A.plotSelected();
      const cs = A.panel().curves; A.sel = [cs[0].uid, cs[1].uid];
      document.querySelector('#op').value = 'Cross-plot (1st = x, 2nd = y)'; A.applyMath();
      return { node }; }""")
    # animation files of the same run: von Mises view, and the history of the most loaded element on its own page
    pg.set_input_files("#fileinput", glob.glob(os.path.join(runs, base, "*A0*"))); pg.wait_for_function("BVApp.d3.size === 1")
    set_result("vm")
    ref.update(pg.evaluate("""async () => {
      const A = BVApp, D = A.D3S, vp = D.vps[D.active], r = A.d3.get(vp.label), d = r.d, res = d.results().find((x) => x.key === 'vm');
      let peak = -Infinity, gmax = -1;
      for (let s = 0; s < d.states.length; s++) { const v = await d.elemScalar(s, 'vm', D.layer), al = await d.alive(s); for (let g = 0; g < v.length; g++) if (Number.isFinite(v[g]) && (!al || al[g]) && v[g] > peak) { peak = v[g]; gmax = g; } }
      A.newPage('Element history'); A.showView('d3');
      await A.d3History(vp, { elem: gmax }, res, 'von Mises of the peak element');
      A.showPage(A.pages.length - 1);
      const dump = (pg) => pg.panels.map((p) => BV.toCSV(p.curves.filter((c) => p.visible.get(c.uid) !== false), (c) => ({ x: A.unitFor(p, 'x'), y: A.unitFor(p, p.axis.get(c.uid) || 'y') })));
      const s = A.sessionObject();
      return { peak: peak * vp.view.unit.k, unit: vp.view.unit.label, elem: d.elemInfo(gmax).id, nstates: d.states.length, csv: A.pages.map(dump), session: s }; }"""))
    sess = ref["session"]
    print("session on", base, "| node", ref["node"], "| 3D:", sess["d3"]["label"], f"| peak {ref['peak']:.6g} {ref['unit']} at element {ref['elem']}")
    check(sess["d3"] and sess["d3"]["key"] == "vm", "the session holds the 3D view")
    hist = [c for pd in sess["pages"] for q in pd["panels"] for c in q["curves"] if c.get("recipe") and c["recipe"]["k"] == "d3h"]
    check(len(hist) == 1 and hist[0]["recipe"]["elem"] == ref["elem"], "the element history curve has a recipe by element ID")
    del sess["pages"][0]["panels"][0]["curves"][0]["recipe"]          # one curve in the older format
    sp = os.path.join(work, "pulls.bvsession.json"); json.dump(sess, open(sp, "w"))

    radioss_session = sp
    detected, log, z = run_dialog(sp, runs, os.path.join(work, "radioss.zip"), ["#bt-html", "#bt-pptx"])
    dialog_zip = z
    print(log.split("\n")[0])
    check(all(f"{r}" in detected for r in ["pull_v8", "pull_v10", "pull_v12", "broken"]) and "Radioss T01 + Radioss animation" in detected, "runs detected: " + detected.replace("\n", " | "))
    names = set(z.namelist())
    pages = ["01_Energy", "02_Force-displacement", "03_Force_vs_Displacement", "04_Element_history"]
    for r in ["pull_v8", "pull_v10", "pull_v12"]:
        want = {f"{r}/{p}.{e}" for p in pages for e in ("png", "csv")} | {f"{r}/{r}_report.html", f"{r}/{r}_report.pptx"}
        want |= {f"{r}/3d_von_Mises_stress_max_{t}.png" for t in ("session", "last", "peak")} | {f"{r}/3d_von_Mises_stress_max.gif"}
        check(want <= names, f"{r}: pages, curves, reports, 3D images and animation written" + ("" if want <= names else f" – missing {sorted(want - names)[:4]}"))
    n, size = gif_frames(z.read(f"{base}/3d_von_Mises_stress_max.gif"))
    check(n == ref["nstates"], f"animation has one frame per state ({n}, {size})")
    check({"summary.csv", "summary_by_run.csv", "batch_log.txt", "comparison/comparison_report.html", "comparison/comparison_report.pptx",
           "comparison/3d_von_Mises_stress_peak.png", "comparison/3d_von_Mises_stress_last.png", "comparison/3d_von_Mises_stress_session.png"} <= names, "summary, comparison pages, 3D montages and log written")
    check(not any(x.startswith("broken/") for x in names), "nothing written for the broken run")
    blog = z.read("batch_log.txt").decode()
    check("broken: could not be opened" in blog, "broken run reported in the log")
    check("not found" not in blog, "every curve and view found on every run (incl. the old-format curve)")
    for name, pages_csv in zip(pages, ref["csv"]):
        got = z.read(f"{base}/{name}.csv").decode().strip()
        check(got == pages_csv[0].strip(), f"{base}/{name}.csv equals the interactive curves ({len(got.splitlines())} rows)")
    rows = rows_of(z)
    val = lambda run, curve, q: next((r["value"] for r in rows if r["run"] == run and r["curve"].startswith(curve) and r["quantity"] == q), None)
    pk = float(val(base, "von Mises", "peak max"))
    check(abs(pk - ref["peak"]) <= 1e-5 * abs(ref["peak"]), f"3D peak on {base} equals a direct scan of its states ({pk} vs {ref['peak']:.6g})")
    check(val(base, "von Mises", "peak max at") == f"solid {ref['elem']}", f"…at the same element ({val(base, 'von Mises', 'peak max at')})")
    peaks = {r: float(val(r, "von Mises", "peak max")) for r in ["pull_v8", "pull_v10", "pull_v12"]}
    print("  peak von Mises:", peaks)
    check(len(set(peaks.values())) == 3, "the runs differ")
    xp = {r["curve"] for r in rows if r["quantity"] == "energy absorbed"}
    check(len(xp) == 1, f"crush metrics for the cross-plot: {sorted(xp)}")
    wide = list(csv.reader(io.StringIO(z.read("summary_by_run.csv").decode())))
    check([r[0] for r in wide[1:]] == ["pull_v8", "pull_v10", "pull_v12"] and any(c.startswith("3D |") for c in wide[0]), f"summary_by_run: {len(wide) - 1} rows × {len(wide[0])} columns, with 3D columns")
    rep = z.read("pull_v8/pull_v8_report.html").decode()
    check(rep.count("data:image/png") >= 4, "the run's report includes its 3D images")
    after = pg.evaluate("({ pages: BVApp.pages.length, runs: BVApp.runs.size, d3: BVApp.d3.size })")
    check(after == {"pages": 1, "runs": 0, "d3": 0}, f"open pages left as they were: {after}")

    # ---------------------------------------------------------------- 2. Nastran modes
    if nas_dir:
        print("== Nastran: mode shapes from two OP2 runs")
        nr = os.path.join(work, "nastran")
        for name, stem in [("full", "binview_modes"), ("basic", "binview_modes_basic")]:
            os.makedirs(os.path.join(nr, name))
            for f in glob.glob(os.path.join(nas_dir, stem + ".*")): shutil.copy(f, os.path.join(nr, name))
        fresh()
        pg.set_input_files("#fileinput", glob.glob(os.path.join(nr, "full", "*"))); pg.wait_for_function("BVApp.d3.size === 1")
        set_result("disp")
        nref = pg.evaluate("""() => { const A = BVApp, d = [...A.d3.values()][0].d; return { freq: d.states.map((s) => s.freq), session: A.sessionObject() }; }""")
        sp = os.path.join(work, "modes.bvsession.json"); json.dump(nref["session"], open(sp, "w"))
        detected, log, z = run_dialog(sp, nr, os.path.join(work, "nastran.zip"))
        print(log.split("\n")[0])
        names = set(z.namelist())
        check("Nastran OP2" in detected and {"full/3d_Mode_shape_U_normalised.gif", "basic/3d_Mode_shape_U_normalised.gif", "full/3d_Mode_shape_U_normalised_session.png", "comparison/3d_Mode_shape_U_normalised_session.png"} <= names, "both OP2 runs detected, mode-shape animations written")
        n, _ = gif_frames(z.read("full/3d_Mode_shape_U_normalised.gif"))
        check(n == 24, f"mode-shape animation: {n} frames")
        rows = rows_of(z)
        for r in ["full", "basic"]:
            fq = [float(x["value"]) for x in rows if x["run"] == r and x["quantity"].startswith("frequency")]
            check(len(fq) == len(nref["freq"]) and all(abs(a - b) <= 1e-5 * b for a, b in zip(fq, nref["freq"])), f"{r}: {len(fq)} frequencies equal the OP2's ({fq[:3]} …)")
        check("not found" not in z.read("batch_log.txt").decode(), "nothing missing")

    # ---------------------------------------------------------------- 3. d3plot
    if d3_dir:
        print("== d3plot: one file vs a family with the same results")
        dr = os.path.join(work, "d3plot")
        for name, fx in [("single", "A"), ("family", "A_family")]: shutil.copytree(os.path.join(d3_dir, fx), os.path.join(dr, name))
        fresh()
        pg.set_input_files("#fileinput", glob.glob(os.path.join(dr, "single", "*"))); pg.wait_for_function("BVApp.d3.size === 1")
        set_result("vm")
        s = pg.evaluate("BVApp.sessionObject()")
        sp = os.path.join(work, "d3.bvsession.json"); json.dump(s, open(sp, "w"))
        detected, log, z = run_dialog(sp, dr, os.path.join(work, "d3plot.zip"))
        print(log.split("\n")[0])
        rows = rows_of(z)
        g = lambda r, q: next((x["value"] for x in rows if x["run"] == r and x["page"] == "3D" and x["quantity"] == q), None)
        check(g("single", "peak max") and g("single", "peak max") == g("family", "peak max") and g("single", "peak max at") == g("family", "peak max at"),
              f"same peak from both: {g('single', 'peak max')} at {g('single', 'peak max at')} / {g('family', 'peak max')} at {g('family', 'peak max at')}")
        check({"single/3d_von_Mises_stress_max.gif", "family/3d_von_Mises_stress_max_peak.png", "comparison/3d_von_Mises_stress_peak.png"} <= set(z.namelist()), "d3plot images, animation and montage written")
    b.close()

# -------------------------------------------------------------------- 4. command line
print("== Command line")
cli = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "cli", "binview_batch.py")
out = os.path.join(work, "cli_out")
lst = subprocess.run([sys.executable, cli, radioss_session, runs, "--list", "--app", html], capture_output=True, text=True)
check(lst.returncode == 0 and "pull_v12" in lst.stdout and "Radioss T01 + Radioss animation" in lst.stdout, "--list shows the runs")
r = subprocess.run([sys.executable, cli, radioss_session, runs, "-o", out, "--html", "--pptx", "--strict", "-q", "--app", html], capture_output=True, text=True)
print("  " + (r.stdout.strip() or r.stderr.strip()).splitlines()[-1])
check(r.returncode == 2, f"--strict exits with 2 because of the broken run (got {r.returncode})")
got = {str(pathlib.Path(f).relative_to(out)).replace(os.sep, "/") for f in glob.glob(os.path.join(out, "**", "*"), recursive=True) if os.path.isfile(f)}
want = set(n for n in dialog_zip.namelist() if not n.endswith("/"))
check(got == want, f"the same {len(want)} files as the dialog" + ("" if got == want else f" – only CLI: {sorted(got - want)[:3]}, only dialog: {sorted(want - got)[:3]}"))
same = [n for n in sorted(want) if n.endswith(".csv") and open(os.path.join(out, n), "rb").read() == dialog_zip.read(n)]
check(len(same) == len([n for n in want if n.endswith(".csv")]), f"all {len(same)} CSV files (curves and summaries) identical to the dialog's")
r = subprocess.run([sys.executable, cli, radioss_session, runs, "-o", out + "2", "--only", "pull_v8", "--no-3d", "--no-png", "-q", "--app", html], capture_output=True, text=True)
got2 = {os.path.relpath(f, out + "2") for f in glob.glob(os.path.join(out + "2", "**", "*"), recursive=True) if os.path.isfile(f)}
check(r.returncode == 0 and not any("3d_" in f or f.endswith(".png") for f in got2) and all(f.startswith(("pull_v8", "summary", "batch")) for f in got2), f"--only, --no-3d, --no-png respected ({len(got2)} files)")

check(not errs, f"no page errors {errs[:3]}")
print("work files:", work)
print("all passed" if not fails else f"{len(fails)} FAILED"); sys.exit(1 if fails else 0)
