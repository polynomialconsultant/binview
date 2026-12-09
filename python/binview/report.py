"""BinView report renderer (mirrors report.js): one self-contained HTML file.

layout "doc"    – scrolling document with branded header
layout "slides" – slides styled from a PowerPoint template, with Present mode and print pages

render(data) where data = {
  layout, template (template.parse_pptx result or None),
  project: {title, subtitle, author, customer: {name, data}, supplier: {name, data}},
  generated: str, pages: [{title, img (data URL), rows: [{name, color, unit, max, min, final, ops}]}],
  runs: [{label, system, files, cards}], notes: str,
  attachments: [{kind: html|video|image, title, caption, data}],
  include: {checks, notes, hideSupplierOnSlides}, runsLine: str }
"""
from __future__ import annotations

import html as _html
import re


def esc(s) -> str:
    return _html.escape(str(s if s is not None else ""), quote=True)


def _attr(s) -> str:
    return str(s if s is not None else "").replace("&", "&amp;").replace('"', "&quot;")


def _sub(text: str, **kw) -> str:
    for k, v in kw.items():
        text = text.replace(f"@@{k}@@", str(v))
    return text


def palette(t):
    c = (t or {}).get("colors") or {}
    f = (t or {}).get("fonts") or {}
    return {"accent": c.get("accent1") or "#8cbd22", "accent2": c.get("accent2") or "#00a6e6",
            "dark": c.get("dk2") or c.get("dk1") or "#1d1d1b", "text": c.get("dk1") or "#1d1d1b",
            "light": c.get("lt2") or "#f4f8ec", "head": f.get("major") or "Segoe UI", "body": f.get("minor") or "Segoe UI"}


def _attachment(a, h):
    if a["kind"] == "html":
        return f'<iframe sandbox="allow-scripts allow-popups" style="height:{h}" srcdoc="{_attr(a["data"])}" title="{_attr(a["title"])}"></iframe>'
    if a["kind"] == "video":
        return f'<video controls loop muted playsinline src="{a["data"]}" style="max-height:{h}"></video>'
    return f'<img src="{a["data"]}" alt="{_attr(a["title"])}" style="max-height:{h}">'


def _table(rows):
    if not rows:
        return ""
    body = "".join(f'<tr><td><span class="sw" style="background:{r["color"]}"></span>{esc(r["name"])}</td><td>{esc(r["unit"])}</td>'
                   f'<td>{esc(r["max"])}</td><td>{esc(r["min"])}</td><td>{esc(r["final"])}</td><td class="h">{esc(r["ops"])}</td></tr>' for r in rows)
    return f"<table><thead><tr><th>Curve</th><th>Unit</th><th>Max</th><th>Min</th><th>Final</th><th>Operations</th></tr></thead><tbody>{body}</tbody></table>"


def _cards(runs):
    out = []
    for r in runs:
        cards = "".join(f'<div class="card {c["level"]}"><b>{esc(c["title"])}</b><div class="cv">{esc(c["value"])}</div><div class="cd">{esc(c["detail"])}</div></div>' for c in r["cards"])
        out.append(f'<div class="run"><b>{esc(r["label"])}</b> <small>{esc(r["system"])} · {esc(r["files"])}</small></div><div class="cards">{cards}</div>')
    return "".join(out)


def _logo(l, cls):
    return f'<img class="{cls}" src="{l["data"]}" alt="{_attr(l.get("name") or "logo")}">' if l and l.get("data") else ""


def _plain(s):
    return re.sub(r"<[^>]+>", "", s)


def render(d: dict) -> str:
    P = palette(d.get("template"))
    proj = d.get("project") or {}
    meta = (f"Prepared by <b>{esc(proj['author'])}</b> · " if proj.get("author") else "") + f"Generated {esc(d['generated'])}"
    return _slides(d, P, proj, meta) if d.get("layout") == "slides" else _doc(d, P, proj, meta)


DOC_CSS = """
:root{--a:@@A@@;--d:@@D@@;--l:@@L@@}
body{font:14px/1.55 "@@BODY@@","Segoe UI",system-ui,sans-serif;color:@@T@@;background:#fff;max-width:1120px;margin:0 auto;padding:0 24px 40px}
h1,h2,h3{font-family:"@@HEAD@@","Segoe UI",system-ui,sans-serif}
header{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:20px;padding:26px 0 14px;border-bottom:5px solid var(--a)}
header .lg{max-height:64px;max-width:220px;object-fit:contain}header .l{justify-self:start}header .r{justify-self:end}
header .t{text-align:center}header h1{margin:0;font-size:28px;color:var(--d)}header .sub{color:#6b7280;font-size:13px;letter-spacing:.5px;text-transform:uppercase}
.meta{display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;color:#4b5563;font-size:13px;padding:10px 0 4px}
h2{color:var(--d);border-left:6px solid var(--a);padding-left:12px;margin:38px 0 12px;font-size:20px}
img.plot{width:100%;border:1px solid #e5e7eb;border-radius:10px}
table{width:100%;border-collapse:collapse;margin-top:10px;font-size:13px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #eef0f2}
th{background:var(--l)}td.h{color:#6b7280;font-size:12px}.sw{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px}
.run{margin:14px 0 6px}.run small{color:#6b7280}.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px}
.card{border:1px solid #e5e7eb;border-top:4px solid #9ca3af;border-radius:8px;padding:8px 10px;font-size:12.5px}.card .cv{font-size:15px;font-weight:700}.card .cd{color:#6b7280}
.card.ok{border-top-color:#8cbd22}.card.warn{border-top-color:#f59f00}.card.bad{border-top-color:#e03131}.card.info{border-top-color:#00a6e6}
.att{border:1px solid #e5e7eb;border-radius:10px;overflow:hidden;background:#fafafa;text-align:center}.att iframe{width:100%;border:0;display:block;background:#fff}
.att img,.att video{max-width:100%;display:block;margin:auto}
pre{background:#f8fafc;border:1px solid #e5e7eb;border-radius:8px;padding:12px;font-size:12px;overflow:auto}
footer{margin-top:40px;padding-top:10px;border-top:1px solid #e5e7eb;color:#9ca3af;font-size:12px;display:flex;justify-content:space-between}
@media print{section{break-inside:avoid}body{max-width:none}}
"""


def _doc(d, P, proj, meta):
    css = _sub(DOC_CSS, A=P["accent"], D=P["dark"], L=P["light"], BODY=P["body"], HEAD=P["head"], T=P["text"])
    secs = "".join(f'<section><h2>{esc(pg["title"])}</h2><img class="plot" src="{pg["img"]}" alt="{_attr(pg["title"])}">{_table(pg["rows"])}</section>' for pg in d["pages"])
    att = "".join(f'<section><h2>{esc(a["title"])}</h2>{"<p>" + esc(a["caption"]) + "</p>" if a.get("caption") else ""}<div class="att">{_attachment(a, "620px")}</div></section>' for a in d["attachments"])
    inc = d["include"]
    checks = f"<h2>Model checks</h2>{_cards(d['runs'])}" if inc.get("checks") and d["runs"] else ""
    notes = f"<h2>Measurements</h2><pre>{esc(d['notes'])}</pre>" if inc.get("notes") and d.get("notes") else ""
    title = esc(proj.get("title") or "BinView report")
    return (f'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            f"<title>{title}</title><style>{css}</style></head><body>"
            f'<header>{_logo(proj.get("supplier"), "lg l") or "<span></span>"}<div class="t"><div class="sub">{esc(proj.get("subtitle") or "LS-DYNA results report")}</div>'
            f'<h1>{title}</h1></div>{_logo(proj.get("customer"), "lg r") or "<span></span>"}</header>'
            f'<div class="meta"><span>{meta}</span><span>{esc(d.get("runsLine", ""))}</span></div>'
            f"{checks}{secs}{att}{notes}"
            f'<footer><span>{esc(proj.get("title") or "")}</span><span>{_plain(meta)} · BinView</span></footer></body></html>')


SLIDE_CSS = """
:root{--a:@@A@@;--a2:@@A2@@;--d:@@D@@;--l:@@L@@}
*{box-sizing:border-box}body{margin:0;background:#e9ece6;font-family:"@@BODY@@","Segoe UI",system-ui,sans-serif;color:@@T@@}
.bar{position:sticky;top:0;z-index:5;display:flex;gap:10px;align-items:center;padding:8px 16px;background:#fff;border-bottom:1px solid #dde2d6;font-size:13px}
.bar b{font-family:"@@HEAD@@","Segoe UI",sans-serif}.bar button{margin-left:auto;border:0;border-radius:8px;padding:6px 14px;background:var(--a);color:#fff;font-weight:600;cursor:pointer}
.deck{display:flex;flex-direction:column;align-items:center;gap:22px;padding:22px}
.slide{position:relative;width:min(1180px,96vw);aspect-ratio:@@AR@@;overflow:hidden;box-shadow:0 6px 24px rgba(0,0,0,.15);border-radius:4px;container-type:inline-size}
.deco{position:absolute;object-fit:fill;pointer-events:none}
.content{position:absolute;inset:0;display:flex;flex-direction:column;padding:4.2cqw 4.5cqw 2.6cqw}
.head{display:flex;align-items:center;gap:2cqw;min-height:6cqw}.head h2{margin:0;font-family:"@@HEAD@@","Segoe UI",sans-serif;color:var(--d);font-size:2.7cqw;flex:1}
.logos{display:flex;gap:1.4cqw;align-items:center}.logos .lg{height:4.2cqw;max-width:14cqw;object-fit:contain}
.body{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;margin:1cqw 0}.body.scroll{display:block;overflow:auto;font-size:1.25cqw}
.body img.plot{max-width:100%;max-height:100%;object-fit:contain;background:#fff;border-radius:.6cqw}
.att iframe{width:100%;height:100%;border:0;background:#fff;border-radius:.6cqw}.att img,.att video{max-width:100%;max-height:100%;object-fit:contain}
.cap{text-align:center;color:#4b5563;font-size:1.2cqw}
.foot{display:flex;justify-content:space-between;gap:2cqw;color:#6b7280;font-size:1.05cqw;border-top:.15cqw solid var(--a);padding-top:.6cqw}
.title-slide .content{justify-content:center}.title-slide .tl{position:absolute;top:4cqw;left:4.5cqw;right:4.5cqw;display:flex;justify-content:space-between;align-items:center}
.title-slide .big{height:7cqw;max-width:24cqw;object-fit:contain}.title-slide .tt{border-left:.8cqw solid var(--a);padding-left:2.5cqw;margin-top:4cqw}
.title-slide h1{font-family:"@@HEAD@@","Segoe UI",sans-serif;font-size:5.2cqw;margin:.4cqw 0;color:var(--d);line-height:1.05}
.title-slide .sub{text-transform:uppercase;letter-spacing:.3cqw;font-size:1.4cqw;color:var(--a);font-weight:700}
.title-slide .by{font-size:1.6cqw;color:#374151;margin-top:1.6cqw}.title-slide .runs{font-size:1.25cqw;color:#6b7280;margin-top:.6cqw}
table{width:100%;border-collapse:collapse;font-size:1.1cqw;margin-bottom:1.4cqw}th,td{text-align:left;padding:.45cqw .7cqw;border-bottom:1px solid #e5e7eb}th{background:var(--l)}
td.h{color:#6b7280}.sw{display:inline-block;width:.8cqw;height:.8cqw;border-radius:.15cqw;margin-right:.5cqw}h3{font-size:1.5cqw;color:var(--d);margin:.8cqw 0 .4cqw}
.run{margin:.8cqw 0 .5cqw;font-size:1.4cqw}.run small{color:#6b7280}.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:1cqw}
.card{background:#fff;border:1px solid #e5e7eb;border-top:.4cqw solid #9ca3af;border-radius:.6cqw;padding:.8cqw 1cqw;font-size:1.1cqw}.card .cv{font-size:1.5cqw;font-weight:700}.card .cd{color:#6b7280}
.card.ok{border-top-color:#8cbd22}.card.warn{border-top-color:#f59f00}.card.bad{border-top-color:#e03131}.card.info{border-top-color:#00a6e6}
pre{font-size:1.1cqw;background:#f8fafc;border:1px solid #e5e7eb;border-radius:.6cqw;padding:1cqw;margin:0}
body.present{background:#000;overflow:hidden}body.present .bar{display:none}body.present .deck{padding:0;gap:0;height:100vh;justify-content:center}
body.present .slide{display:none;width:min(100vw,calc(100vh*@@AR@@));box-shadow:none;border-radius:0}body.present .slide.on{display:block}
@media print{body{background:#fff}.bar{display:none}.deck{padding:0;gap:0}.slide{width:100%;box-shadow:none;break-after:page;border-radius:0}}
"""
SLIDE_JS = """(function(){var s=[].slice.call(document.querySelectorAll('.slide')),i=0;
function show(k){i=Math.max(0,Math.min(s.length-1,k));s.forEach(function(x,j){x.classList.toggle('on',j===i)});}
document.getElementById('present').onclick=function(){document.body.classList.add('present');show(0);if(document.documentElement.requestFullscreen)document.documentElement.requestFullscreen().catch(function(){});};
document.addEventListener('keydown',function(e){if(!document.body.classList.contains('present'))return;
if(['ArrowRight','PageDown',' ','Enter'].indexOf(e.key)>=0){show(i+1);e.preventDefault();}
else if(['ArrowLeft','PageUp','Backspace'].indexOf(e.key)>=0){show(i-1);e.preventDefault();}
else if(e.key==='Escape'){document.body.classList.remove('present');}});
document.addEventListener('click',function(e){if(document.body.classList.contains('present')&&!e.target.closest('iframe,video'))show(i+1);});})();"""


def _slides(d, P, proj0, meta):
    t = d.get("template")
    inc = d["include"]
    proj = dict(proj0, supplier=None) if inc.get("hideSupplierOnSlides") else proj0
    ar = t["aspect"] if t and t.get("aspect") else 16 / 9
    if t:
        deco = "".join(f'<div class="deco" style="left:{b["x"]}%;top:{b["y"]}%;width:{b["w"]}%;height:{b["h"]}%;background:{b["color"]}"></div>' for b in t.get("bars", []))
        deco += "".join(f'<img class="deco" src="{q["src"]}" alt="" style="left:{q["x"]}%;top:{q["y"]}%;width:{q["w"]}%;height:{q["h"]}%">' for q in t.get("pics", []))
    else:
        deco = f'<div class="deco" style="left:0;top:0;width:100%;height:1.6%;background:{P["accent"]}"></div>'
    items = (t.get("pics", []) + t.get("bars", [])) if t else []
    top_in = max([0] + [q["y"] + q["h"] for q in items if q["y"] < 18 and q["w"] > 40])
    bot_in = max([0] + [100 - q["y"] for q in items if q["y"] + q["h"] > 82 and q["w"] > 40])
    corner = [q for q in (t.get("pics", []) if t else []) if q["y"] < 20 and q["w"] <= 40]
    right_res = max([0] + [100 - q["x"] - 4.5 + 1.5 for q in corner if q["x"] > 55])
    left_res = max([0] + [q["x"] + q["w"] - 4.5 + 1.5 for q in corner if q["x"] + q["w"] < 45])
    box = f"top:{top_in}%;bottom:{bot_in}%"
    if t and t.get("bg"):
        bg = f"background:{t['bg']}" if t["bg"].startswith("#") else f"background:url('{t['bg']}') center/cover"
    else:
        bg = "background:#fff"
    title = esc(proj.get("title") or "BinView report")

    def foot(n):
        return f'<div class="foot"><span>{esc(proj.get("title") or "")}</span><span>{_plain(meta)}</span><span>{n}</span></div>'

    def head(tt):
        return (f'<div class="head" style="padding-left:{left_res}cqw"><h2>{esc(tt)}</h2><div class="logos" style="margin-right:{right_res}cqw">'
                f'{_logo(proj.get("supplier"), "lg")}{_logo(proj.get("customer"), "lg")}</div></div>')

    def slide(inner, cls=""):
        return f'<div class="slide{cls}" style="{bg}">{deco}<div class="content" style="{box}">{inner}</div></div>'

    makers = [lambda n: slide(
        f'<div class="tl" style="top:calc({top_in}% + 4cqw);left:calc(4.5cqw + {left_res}cqw);right:calc(4.5cqw + {right_res}cqw)">'
        f'{_logo(proj.get("supplier"), "big")}{_logo(proj.get("customer"), "big")}</div>'
        f'<div class="tt"><div class="sub">{esc(proj.get("subtitle") or "LS-DYNA results report")}</div><h1>{title}</h1>'
        f'<div class="by">{meta}</div><div class="runs">{esc(d.get("runsLine", ""))}</div></div>', " title-slide")]
    if inc.get("checks") and d["runs"]:
        makers.append(lambda n: slide(f'{head("Model checks")}<div class="body scroll">{_cards(d["runs"])}</div>{foot(n)}'))
    for pg in d["pages"]:
        makers.append(lambda n, pg=pg: slide(f'{head(pg["title"])}<div class="body"><img class="plot" src="{pg["img"]}" alt="{_attr(pg["title"])}"></div>{foot(n)}'))
    for a in d["attachments"]:
        makers.append(lambda n, a=a: slide(f'{head(a["title"])}<div class="body att">{_attachment(a, "100%")}</div>'
                                           f'{"<div class=cap>" + esc(a["caption"]) + "</div>" if a.get("caption") else ""}{foot(n)}'))
    if inc.get("notes") and d.get("notes"):
        makers.append(lambda n: slide(f'{head("Measurements")}<div class="body scroll"><pre>{esc(d["notes"])}</pre></div>{foot(n)}'))
    if any(p["rows"] for p in d["pages"]):
        tables = "".join(f'<h3>{esc(p["title"])}</h3>{_table(p["rows"])}' for p in d["pages"] if p["rows"])
        makers.append(lambda n: slide(f'{head("Curve summary")}<div class="body scroll">{tables}</div>{foot(n)}'))
    N = len(makers)
    deck = "\n".join(m(f"{i + 1} / {N}") for i, m in enumerate(makers))
    css = _sub(SLIDE_CSS, A=P["accent"], A2=P["accent2"], D=P["dark"], L=P["light"], BODY=P["body"], HEAD=P["head"], T=P["text"], AR=f"{ar:.6f}")
    return (f'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            f"<title>{title}</title><style>{css}</style></head><body>"
            f'<div class="bar"><b>{title}</b><span>{N} slides · {_plain(meta)}</span><button id="present">▶ Present</button></div>'
            f'<div class="deck">{deck}</div><script>{SLIDE_JS}</script></body></html>')
