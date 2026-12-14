#!/usr/bin/env python3
"""BinView batch from the command line.

Applies a saved BinView session (.bvsession.json) to a folder of runs and writes page images, curve CSVs,
3D images and animations, reports and summary tables into an output folder. It drives the same batch engine
as File > Batch… in the app, in a headless browser, so the results are the same as in the app.

  python cli/binview_batch.py SESSION RUNS -o OUT [options]

SESSION  a session saved from BinView (File > Save session) on one run
RUNS     a folder with one sub-folder per run (binout, d3plot, Radioss jobT01 / jobA001…, Nastran .op2 + deck)
OUT      output folder (created; existing files of the same name are overwritten)

Needs Python 3.8+ and Playwright:  pip install playwright && python -m playwright install chromium
(or --browser chrome / msedge to use an installed Chrome or Edge instead of downloading Chromium).
Run with --help for the options. Exit status: 0 done, 1 error or no run processed, 2 something not found (--strict).
"""
import argparse, base64, fnmatch, json, os, pathlib, shutil, sys, time

HERE = pathlib.Path(__file__).resolve().parent
DEFAULT_APP = HERE.parent / "dist" / "binview.html"
STATES = ("session", "last", "peak", "first", "all")


def parse(argv):
    ap = argparse.ArgumentParser(prog="binview_batch", description="Apply a BinView session to a folder of runs.",
                                 formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__.split("\n\n", 2)[2])
    ap.add_argument("session", help="saved session (.bvsession.json)")
    ap.add_argument("runs", help="folder with one sub-folder per run")
    ap.add_argument("-o", "--out", help="output folder (default: <runs>_batch)")
    ap.add_argument("--zip", action="store_true", help="also pack the output folder into <out>.zip")
    ap.add_argument("--list", action="store_true", help="list the session and the runs found, and stop")
    ap.add_argument("--only", action="append", metavar="PATTERN", help="process runs whose label matches (wildcards, repeatable)")
    ap.add_argument("--exclude", action="append", metavar="PATTERN", help="skip runs whose label matches (wildcards, repeatable)")
    g = ap.add_argument_group("model")
    g.add_argument("--units", metavar="SYSTEM", help="model unit system of the runs, e.g. kg-mm-ms (default: the session's; --list shows the choices)")
    g.add_argument("--match", choices=("id", "name"), default="id", help="match entities by ID (default) or by name, else ID")
    g = ap.add_argument_group("outputs per run")
    g.add_argument("--no-png", action="store_true", help="no page images")
    g.add_argument("--no-csv", action="store_true", help="no curve CSVs")
    g.add_argument("--html", action="store_true", help="HTML report per run (and for the comparison)")
    g.add_argument("--pptx", action="store_true", help="PowerPoint report per run (and for the comparison)")
    g.add_argument("--doc-layout", action="store_true", help="reports as documents rather than slides")
    g = ap.add_argument_group("across runs")
    g.add_argument("--no-summary", action="store_true", help="no summary tables")
    g.add_argument("--no-compare", action="store_true", help="no comparison pages or images")
    g = ap.add_argument_group("3D view (when the session has one)")
    g.add_argument("--no-3d", action="store_true", help="leave the 3D view out")
    g.add_argument("--states", default="session,last,peak", help=f"images at: comma list of {', '.join(STATES)} (default: session,last,peak)")
    g.add_argument("--times", help="also images at these times, comma list, in the session's display time unit (not for Nastran)")
    g.add_argument("--no-gif", action="store_true", help="no animation")
    g.add_argument("--fit", action="store_true", help="fit the camera to each run instead of the session's camera")
    g = ap.add_argument_group("browser")
    g.add_argument("--app", default=str(DEFAULT_APP), help=f"BinView page: a file or URL (default: {DEFAULT_APP.relative_to(HERE.parent)})")
    g.add_argument("--browser", choices=("chromium", "chrome", "msedge"), default="chromium", help="Playwright's Chromium (default) or an installed Chrome / Edge")
    g.add_argument("--show", action="store_true", help="show the browser window")
    ap.add_argument("--strict", action="store_true", help="exit with status 2 when a run, curve or view was not found")
    ap.add_argument("-q", "--quiet", action="store_true", help="print only the result")
    a = ap.parse_args(argv)
    bad = [s for s in a.states.split(",") if s and s not in STATES]
    if bad: ap.error(f"--states: unknown {', '.join(bad)} (choose from {', '.join(STATES)})")
    try: a.time_list = [float(t) for t in a.times.split(",") if t.strip()] if a.times else []
    except ValueError: ap.error("--times: numbers separated by commas")
    return a


PAGE_JS = """
async ({ session, opts, only, exclude, list }) => {
  const A = BVApp;
  const glob = (p) => new RegExp('^' + p.replace(/[.+^${}()|[\\]\\\\]/g, '\\\\$&').replace(/\\*/g, '.*').replace(/\\?/g, '.') + '$', 'i');
  let groups = A.BT.groups;
  if (only && only.length) groups = groups.filter((g) => only.some((p) => glob(p).test(g.label)));
  if (exclude && exclude.length) groups = groups.filter((g) => !exclude.some((p) => glob(p).test(g.label)));
  const runs = groups.map((g) => ({ label: g.label, files: (g.th || []).length + (g.d3 || []).length, kinds: A.groupKinds(g) }));
  const systems = A.unitSystems();
  opts.system = opts.system || Object.values(session.systems || {})[0] || (session.settings && session.settings.defsys) || A.settings.defsys;
  if (list) return { runs, systems, system: opts.system };
  const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 32768) s += String.fromCharCode.apply(null, u8.subarray(i, i + 32768)); return btoa(s); };
  const sink = { n: 0, async write(path, data) {
    const u8 = typeof data === 'string' ? new TextEncoder().encode(data) : data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
    await window.bvWrite(path, b64(u8)); this.n++; } };
  const r = await A.runBatch(session, groups, opts, sink, (f, t) => window.bvProgress(f, t));
  return { runs, systems, system: opts.system, done: r.runs, missing: r.missing, files: sink.n };
}
"""


def main(argv=None):
    a = parse(sys.argv[1:] if argv is None else argv)
    say = (lambda *x, **k: None) if a.quiet else print
    try:
        session = json.loads(pathlib.Path(a.session).read_text(encoding="utf-8"))
        if session.get("app") != "BinView": raise ValueError("not a BinView session")
    except Exception as e:
        print(f"binview_batch: {a.session}: {e}", file=sys.stderr); return 1
    runs = pathlib.Path(a.runs).resolve()
    if not runs.is_dir(): print(f"binview_batch: {runs} is not a folder", file=sys.stderr); return 1
    app = a.app if a.app.startswith(("http://", "https://", "file://")) else pathlib.Path(a.app).resolve().as_uri()
    if app.startswith("file://") and not pathlib.Path(a.app).exists():
        print(f"binview_batch: {a.app} not found – build it with python web/build.py, or pass --app", file=sys.stderr); return 1
    out = pathlib.Path(a.out or f"{runs}_batch").resolve()
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        print("binview_batch: needs Playwright – pip install playwright && python -m playwright install chromium", file=sys.stderr); return 1

    states = set(s for s in a.states.split(",") if s)
    opts = {"match": a.match, "system": a.units, "png": not a.no_png, "csv": not a.no_csv, "html": a.html, "pptx": a.pptx,
            "layout": "doc" if a.doc_layout else "slides", "summary": not a.no_summary, "compare": not a.no_compare,
            "d3": not a.no_3d and bool(session.get("d3")), "d3session": "session" in states, "d3last": "last" in states,
            "d3peak": "peak" in states, "d3first": "first" in states, "d3all": "all" in states, "d3times": a.time_list,
            "d3gif": not a.no_gif, "d3fit": a.fit}
    d3 = session.get("d3")
    curves = sum(1 for pd in session.get("pages", []) for q in pd["panels"] for c in q["curves"])
    say(f"Session  {a.session}: {len(session.get('pages', []))} page(s), {curves} curve(s)" + (f", 3D view: {d3['label']}" if d3 else ""))

    t0 = time.time(); written = []
    with sync_playwright() as p:
        args = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]   # WebGL without a GPU
        launch = dict(headless=not a.show, args=args)
        if a.browser != "chromium": launch["channel"] = a.browser
        b = p.chromium.launch(**launch)
        pg = b.new_page(viewport={"width": 1600, "height": 1000})
        pg.set_default_timeout(0)
        errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))

        def write(path, data):
            dest = (out / path).resolve()
            if out not in dest.parents: raise ValueError(f"refusing to write outside {out}: {path}")
            dest.parent.mkdir(parents=True, exist_ok=True); dest.write_bytes(base64.b64decode(data)); written.append(path)
        last = [""]
        def progress(f, text):
            if a.quiet: return
            line = f"  {round(100 * f):3d} %  {text}"
            if sys.stdout.isatty(): print("\r" + line.ljust(78), end="", flush=True)
            elif text != last[0]: print(line, flush=True)
            last[0] = text
        pg.expose_function("bvWrite", write)
        pg.expose_function("bvProgress", progress)
        pg.goto(app); pg.wait_for_function("typeof BVApp === 'object' && typeof BVApp.runBatch === 'function'")
        pg.set_input_files("#bt-dir", str(runs))                        # the app groups the files into runs
        res = pg.evaluate(PAGE_JS, {"session": session, "opts": opts, "only": a.only, "exclude": a.exclude, "list": a.list})
        if sys.stdout.isatty() and not a.quiet and not a.list: print()
        b.close()

    if a.list:
        print(f"Runs     {runs}: {len(res['runs'])} found")
        for r in res["runs"]: print(f"  {r['label']:<32} {r['files']:>4} file(s)  {' + '.join(r['kinds'])}")
        print(f"Units    {res['system']}  (choices: {', '.join(k for k, _ in res['systems'])})")
        return 0
    if errors: print("binview_batch: page errors:\n  " + "\n  ".join(errors[:5]), file=sys.stderr)
    log = out / "batch_log.txt"
    if not a.quiet and log.exists():
        print("\n".join("  " + l for l in log.read_text(encoding="utf-8").splitlines()[3:] if l))
    if a.zip and written:
        z = shutil.make_archive(str(out), "zip", root_dir=out); say(f"Zip      {z}")
    print(f"Done in {time.time() - t0:.1f} s: {len(res['done'])} of {len(res['runs'])} run(s), {len(written)} file(s) in {out}")
    if not res["done"]: return 1
    if a.strict and res["missing"]: return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
