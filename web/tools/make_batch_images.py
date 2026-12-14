"""Screenshots for the batch tutorial (README, docs/batch.md) and the example session tests/batch/pulls.bvsession.json.

usage: python web/tools/make_batch_images.py      (from the repository root, after python web/build.py)
"""
import glob, os, pathlib, tempfile, zipfile
from playwright.sync_api import sync_playwright

root = pathlib.Path(__file__).resolve().parents[2]; os.chdir(root)
runs, img = "tests/batch/runs", "docs/images"
with sync_playwright() as p:
    b = p.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
    pg = b.new_page(viewport={"width": 1440, "height": 880}, device_scale_factor=1.5, accept_downloads=True)
    pg.set_default_timeout(200000)
    pg.goto((root / "index.html").as_uri()); pg.wait_for_function("typeof BVApp === 'object'")
    # step 1: curves on one run
    pg.set_input_files("#fileinput", glob.glob(f"{runs}/pull_v10/*T01")); pg.wait_for_function("BVApp.runs.size === 1")
    pg.evaluate("""async () => {
      const A = BVApp, run = [...A.runs.keys()][0];
      A.pages[0].title = 'Force-displacement';
      const b = A.runs.get(run).b, labs = await b.columnLabels('node', 'x_reaction_force'), F = await b.read('node', 'x_reaction_force');
      let node = labs[0], best = -1;
      labs.forEach((l, j) => { let m = 0; for (let i = 0; i < F.nrow; i++) m = Math.max(m, Math.abs(F.data[i * F.ncol + j]) || 0); if (m > best) { best = m; node = l; } });
      await A.selectComp(run, 'node', 'x_displacement'); A.entSel = [node]; await A.plotSelected();
      await A.selectComp(run, 'node', 'x_reaction_force'); A.entSel = [node]; await A.plotSelected();
      const cs = A.panel().curves; A.sel = [cs[0].uid, cs[1].uid];
      document.querySelector('#op').value = 'Cross-plot (1st = x, 2nd = y)'; A.applyMath();
      A.showPage(0); A.newPage('Energy');
      await A.selectComp(run, 'glstat', 'kinetic_energy'); await A.plotSelected();
      await A.selectComp(run, 'glstat', 'internal_energy'); await A.plotSelected(); }""")
    pg.wait_for_timeout(500); pg.screenshot(path=f"{img}/batch-tutorial-1-plots.png")
    # step 2: the 3D view
    pg.set_input_files("#fileinput", glob.glob(f"{runs}/pull_v10/*A0*")); pg.wait_for_function("BVApp.d3.size === 1")
    pg.evaluate("""async () => { const s = document.querySelector('#d3-result'); s.value = 'vm'; s.dispatchEvent(new Event('change')); await new Promise((r) => setTimeout(r, 800)); await BVApp.d3Step(4); }""")
    pg.wait_for_timeout(800); pg.screenshot(path=f"{img}/batch-tutorial-2-3d.png")
    # step 3: save the session (also the example for the command line)
    with pg.expect_download() as dl: pg.keyboard.press("Control+s")
    dl.value.save_as("tests/batch/pulls.bvsession.json")
    # step 4: the batch dialog
    pg.get_by_text("File", exact=True).first.click(); pg.get_by_text("Batch…", exact=True).first.click()
    pg.set_input_files("#bt-dir", runs); pg.check("#bt-html"); pg.check("#bt-dest-zip")
    zp = os.path.join(tempfile.mkdtemp(), "out.zip")
    with pg.expect_download() as dl: pg.click("#bt-run")
    dl.value.save_as(zp)
    pg.wait_for_function("!document.querySelector('#bt-run').disabled"); pg.wait_for_timeout(300)
    pg.locator("#batchdlg").screenshot(path=f"{img}/batch-dialog.png")
    b.close()
# step 5: results
z = zipfile.ZipFile(zp)
open(f"{img}/batch-tutorial-3-compare-curves.png", "wb").write(z.read("comparison/02_Force_vs_Displacement.png"))
open(f"{img}/batch-tutorial-4-compare-3d.png", "wb").write(z.read("comparison/3d_von_Mises_stress_peak.png"))
print("written:", *sorted(glob.glob(f"{img}/batch-*.png")), "tests/batch/pulls.bvsession.json", sep="\n  ")
