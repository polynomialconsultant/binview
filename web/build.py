"""Inline every module into one self-contained page.

    python web/build.py

writes  index.html          (served by GitHub Pages)
        dist/binview.html   (the same file, for downloading and opening offline)
"""
import base64
from pathlib import Path

here = Path(__file__).parent
root = here.parent
html = (here / "index.src.html").read_text(encoding="utf-8")
default_pptx = base64.b64encode((here / "default_template.pptx").read_bytes()).decode()
for tag, name in (("UNITS", "units.js"), ("CORE", "core.js"), ("PLOT", "plot.js"), ("TEMPLATE", "template.js"), ("PPTX", "pptx.js"),
                  ("REPORT", "report.js"), ("MODEL", "modelview.js"), ("D3PLOT", "d3plot.js"), ("RADANIM", "radanim.js"), ("RADTH", "radth.js"), ("BDF", "bdf.js"), ("OP2", "op2.js"), ("D3VIEW", "d3view.js"), ("GIF", "gif.js"), ("APP", "app.js")):
    js = (here / name).read_text(encoding="utf-8").replace("</script", "<\\/script")
    js = js.replace("/*@DEFAULT_PPTX@*/", default_pptx)
    assert f"/*@{tag}@*/" in html, tag
    html = html.replace(f"/*@{tag}@*/", js)
(root / "dist").mkdir(exist_ok=True)
for out in (root / "index.html", root / "dist" / "binview.html"):
    out.write_text(html, encoding="utf-8", newline="\n")
print(f"index.html, dist/binview.html: {len(html) / 1024:.1f} KB")
