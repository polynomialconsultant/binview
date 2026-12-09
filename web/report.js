/* BinView report renderer: one self-contained HTML file.
 * layout "doc"    – scrolling document with a branded header
 * layout "slides" – 16:9 (or template aspect) slides styled from a PowerPoint template,
 *                   with a Present mode (arrow keys) and print-friendly pages.
 */
const BVReport = (() => {
  "use strict";
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const attr = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;");

  function palette(t) {
    const c = (t && t.colors) || {};
    return {
      accent: c.accent1 || "#8cbd22", accent2: c.accent2 || "#00a6e6", dark: c.dk2 || c.dk1 || "#1d1d1b",
      text: c.dk1 || "#1d1d1b", light: c.lt2 || "#f4f8ec", bg: c.lt1 || "#ffffff",
      head: (t && t.fonts && t.fonts.major) || "Segoe UI", body: (t && t.fonts && t.fonts.minor) || "Segoe UI",
    };
  }
  function attachment(a, h) {
    if (a.kind === "html") return `<iframe sandbox="allow-scripts allow-popups" style="height:${h}" srcdoc="${attr(a.data)}" title="${attr(a.title)}"></iframe>`;
    if (a.kind === "video") return `<video controls loop muted playsinline src="${a.data}" style="max-height:${h}"></video>`;
    return `<img src="${a.data}" alt="${attr(a.title)}" style="max-height:${h}">`;
  }
  function table(rows) {
    if (!rows.length) return "";
    return `<table><thead><tr><th>Curve</th><th>Unit</th><th>Max</th><th>Min</th><th>Final</th><th>Operations</th></tr></thead><tbody>${rows.map((r) =>
      `<tr><td><span class="sw" style="background:${r.color}"></span>${esc(r.name)}</td><td>${esc(r.unit)}</td><td>${esc(r.max)}</td><td>${esc(r.min)}</td><td>${esc(r.final)}</td><td class="h">${esc(r.ops)}</td></tr>`).join("")}</tbody></table>`;
  }
  function cardsHTML(runs) {
    return runs.map((r) => `<div class="run"><b>${esc(r.label)}</b> <small>${esc(r.system)} · ${esc(r.files)}</small></div>
      <div class="cards">${r.cards.map((c) => `<div class="card ${c.level}"><b>${esc(c.title)}</b><div class="cv">${esc(c.value)}</div><div class="cd">${esc(c.detail)}</div></div>`).join("")}</div>`).join("");
  }
  const logo = (l, cls) => (l && l.data ? `<img class="${cls}" src="${l.data}" alt="${attr(l.name || "logo")}">` : "");

  function render(d) {
    const P = palette(d.template), proj = d.project || {};
    const meta = `${proj.author ? `Prepared by <b>${esc(proj.author)}</b> · ` : ""}Generated ${esc(d.generated)}`;
    return d.layout === "slides" ? slides(d, P, proj, meta) : doc(d, P, proj, meta);
  }

  // ------------------------------------------------------------- document
  function doc(d, P, proj, meta) {
    const secs = d.pages.map((pg) => `<section><h2>${esc(pg.title)}</h2><img class="plot" src="${pg.img}" alt="${attr(pg.title)}">${table(pg.rows)}</section>`).join("");
    const att = d.attachments.map((a) => `<section><h2>${esc(a.title)}</h2>${a.caption ? `<p>${esc(a.caption)}</p>` : ""}<div class="att">${attachment(a, "620px")}</div></section>`).join("");
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(proj.title || "BinView report")}</title><style>
:root{--a:${P.accent};--d:${P.dark};--l:${P.light}}
body{font:14px/1.55 "${P.body}","Segoe UI",system-ui,sans-serif;color:${P.text};background:#fff;max-width:1120px;margin:0 auto;padding:0 24px 40px}
h1,h2,h3{font-family:"${P.head}","Segoe UI",system-ui,sans-serif}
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
</style></head><body>
<header>${logo(proj.supplier, "lg l") || "<span></span>"}<div class="t"><div class="sub">${esc(proj.subtitle || "LS-DYNA results report")}</div><h1>${esc(proj.title || "BinView report")}</h1></div>${logo(proj.customer, "lg r") || "<span></span>"}</header>
<div class="meta"><span>${meta}</span><span>${esc(d.runsLine)}</span></div>
${d.include.checks && d.runs.length ? `<h2>Model checks</h2>${cardsHTML(d.runs)}` : ""}
${secs}${att}
${d.include.notes && d.notes ? `<h2>Measurements</h2><pre>${esc(d.notes)}</pre>` : ""}
<footer><span>${esc(proj.title || "")}</span><span>${meta.replace(/<[^>]+>/g, "")} · BinView</span></footer>
</body></html>`;
  }

  // --------------------------------------------------------------- slides
  function slides(d, P, proj0, meta) {
    const t = d.template, ar = t && t.aspect ? t.aspect : 16 / 9;
    const proj = d.include.hideSupplierOnSlides ? { ...proj0, supplier: null } : proj0;
    const deco = (t ? [
      ...(t.bars || []).map((b) => `<div class="deco" style="left:${b.x}%;top:${b.y}%;width:${b.w}%;height:${b.h}%;background:${b.color}"></div>`),
      ...(t.pics || []).map((p) => `<img class="deco" src="${p.src}" alt="" style="left:${p.x}%;top:${p.y}%;width:${p.w}%;height:${p.h}%">`),
    ] : [`<div class="deco" style="left:0;top:0;width:100%;height:1.6%;background:${P.accent}"></div>`]).join("");
    // safe area: keep content clear of template bands, and logos clear of template corner graphics
    const items = t ? [...(t.pics || []), ...(t.bars || [])] : [];
    const topIn = Math.max(0, ...items.filter((q) => q.y < 18 && q.w > 40).map((q) => q.y + q.h));
    const botIn = Math.max(0, ...items.filter((q) => q.y + q.h > 82 && q.w > 40).map((q) => 100 - q.y));
    const corner = t ? (t.pics || []).filter((q) => q.y < 20 && q.w <= 40) : [];
    const rightRes = Math.max(0, ...corner.filter((q) => q.x > 55).map((q) => 100 - q.x - 4.5 + 1.5));
    const leftRes = Math.max(0, ...corner.filter((q) => q.x + q.w < 45).map((q) => q.x + q.w - 4.5 + 1.5));
    const box = `top:${topIn}%;bottom:${botIn}%`;
    const bg = t && t.bg ? (t.bg.startsWith("#") ? `background:${t.bg}` : `background:url('${t.bg}') center/cover`) : "background:#fff";
    const list = [];
    const foot = (n) => `<div class="foot"><span>${esc(proj.title || "")}</span><span>${meta.replace(/<[^>]+>/g, "")}</span><span>${n}</span></div>`;
    const head = (title) => `<div class="head" style="padding-left:${leftRes}cqw"><h2>${esc(title)}</h2><div class="logos" style="margin-right:${rightRes}cqw">${logo(proj.supplier, "lg")}${logo(proj.customer, "lg")}</div></div>`;
    list.push((n) => `<div class="slide title-slide" style="${bg}">${deco}<div class="content" style="${box}">
      <div class="tl" style="top:calc(${topIn}% + 4cqw);left:calc(4.5cqw + ${leftRes}cqw);right:calc(4.5cqw + ${rightRes}cqw)">${logo(proj.supplier, "big")}${logo(proj.customer, "big")}</div>
      <div class="tt"><div class="sub">${esc(proj.subtitle || "LS-DYNA results report")}</div><h1>${esc(proj.title || "BinView report")}</h1>
      <div class="by">${meta}</div><div class="runs">${esc(d.runsLine)}</div></div></div></div>`);
    if (d.include.checks && d.runs.length) list.push((n) => `<div class="slide" style="${bg}">${deco}<div class="content" style="${box}">${head("Model checks")}<div class="body scroll">${cardsHTML(d.runs)}</div>${foot(n)}</div></div>`);
    for (const pg of d.pages) list.push((n) => `<div class="slide" style="${bg}">${deco}<div class="content" style="${box}">${head(pg.title)}<div class="body"><img class="plot" src="${pg.img}" alt="${attr(pg.title)}"></div>${foot(n)}</div></div>`);
    for (const a of d.attachments) list.push((n) => `<div class="slide" style="${bg}">${deco}<div class="content" style="${box}">${head(a.title)}<div class="body att">${attachment(a, "100%")}</div>${a.caption ? `<div class="cap">${esc(a.caption)}</div>` : ""}${foot(n)}</div></div>`);
    if (d.include.notes && d.notes) list.push((n) => `<div class="slide" style="${bg}">${deco}<div class="content" style="${box}">${head("Measurements")}<div class="body scroll"><pre>${esc(d.notes)}</pre></div>${foot(n)}</div></div>`);
    if (d.pages.some((p) => p.rows.length)) list.push((n) => `<div class="slide" style="${bg}">${deco}<div class="content" style="${box}">${head("Curve summary")}<div class="body scroll">${d.pages.map((p) => p.rows.length ? `<h3>${esc(p.title)}</h3>${table(p.rows)}` : "").join("")}</div>${foot(n)}</div></div>`);
    const N = list.length, html = list.map((f, i) => f(`${i + 1} / ${N}`)).join("\n");
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(proj.title || "BinView report")}</title><style>
:root{--a:${P.accent};--a2:${P.accent2};--d:${P.dark};--l:${P.light}}
*{box-sizing:border-box}body{margin:0;background:#e9ece6;font-family:"${P.body}","Segoe UI",system-ui,sans-serif;color:${P.text}}
.bar{position:sticky;top:0;z-index:5;display:flex;gap:10px;align-items:center;padding:8px 16px;background:#fff;border-bottom:1px solid #dde2d6;font-size:13px}
.bar b{font-family:"${P.head}","Segoe UI",sans-serif}.bar button{margin-left:auto;border:0;border-radius:8px;padding:6px 14px;background:var(--a);color:#fff;font-weight:600;cursor:pointer}
.deck{display:flex;flex-direction:column;align-items:center;gap:22px;padding:22px}
.slide{position:relative;width:min(1180px,96vw);aspect-ratio:${ar};overflow:hidden;box-shadow:0 6px 24px rgba(0,0,0,.15);border-radius:4px;container-type:inline-size}
.deco{position:absolute;object-fit:fill;pointer-events:none}
.content{position:absolute;inset:0;display:flex;flex-direction:column;padding:4.2cqw 4.5cqw 2.6cqw}
.head{display:flex;align-items:center;gap:2cqw;min-height:6cqw}.head h2{margin:0;font-family:"${P.head}","Segoe UI",sans-serif;color:var(--d);font-size:2.7cqw;flex:1}
.logos{display:flex;gap:1.4cqw;align-items:center}.logos .lg{height:4.2cqw;max-width:14cqw;object-fit:contain}
.body{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;margin:1cqw 0}.body.scroll{display:block;overflow:auto;font-size:1.25cqw}
.body img.plot{max-width:100%;max-height:100%;object-fit:contain;background:#fff;border-radius:.6cqw}
.att iframe{width:100%;height:100%;border:0;background:#fff;border-radius:.6cqw}.att img,.att video{max-width:100%;max-height:100%;object-fit:contain}
.cap{text-align:center;color:#4b5563;font-size:1.2cqw}
.foot{display:flex;justify-content:space-between;gap:2cqw;color:#6b7280;font-size:1.05cqw;border-top:.15cqw solid var(--a);padding-top:.6cqw}
.title-slide .content{justify-content:center}.title-slide .tl{position:absolute;top:4cqw;left:4.5cqw;right:4.5cqw;display:flex;justify-content:space-between;align-items:center}
.title-slide .big{height:7cqw;max-width:24cqw;object-fit:contain}.title-slide .tt{border-left:.8cqw solid var(--a);padding-left:2.5cqw;margin-top:4cqw}
.title-slide h1{font-family:"${P.head}","Segoe UI",sans-serif;font-size:5.2cqw;margin:.4cqw 0;color:var(--d);line-height:1.05}
.title-slide .sub{text-transform:uppercase;letter-spacing:.3cqw;font-size:1.4cqw;color:var(--a);font-weight:700}
.title-slide .by{font-size:1.6cqw;color:#374151;margin-top:1.6cqw}.title-slide .runs{font-size:1.25cqw;color:#6b7280;margin-top:.6cqw}
table{width:100%;border-collapse:collapse;font-size:1.1cqw;margin-bottom:1.4cqw}th,td{text-align:left;padding:.45cqw .7cqw;border-bottom:1px solid #e5e7eb}th{background:var(--l)}
td.h{color:#6b7280}.sw{display:inline-block;width:.8cqw;height:.8cqw;border-radius:.15cqw;margin-right:.5cqw}h3{font-size:1.5cqw;color:var(--d);margin:.8cqw 0 .4cqw}
.run{margin:.8cqw 0 .5cqw;font-size:1.4cqw}.run small{color:#6b7280}.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:1cqw}
.card{background:#fff;border:1px solid #e5e7eb;border-top:.4cqw solid #9ca3af;border-radius:.6cqw;padding:.8cqw 1cqw;font-size:1.1cqw}.card .cv{font-size:1.5cqw;font-weight:700}.card .cd{color:#6b7280}
.card.ok{border-top-color:#8cbd22}.card.warn{border-top-color:#f59f00}.card.bad{border-top-color:#e03131}.card.info{border-top-color:#00a6e6}
pre{font-size:1.1cqw;background:#f8fafc;border:1px solid #e5e7eb;border-radius:.6cqw;padding:1cqw;margin:0}
body.present{background:#000;overflow:hidden}body.present .bar{display:none}body.present .deck{padding:0;gap:0;height:100vh;justify-content:center}
body.present .slide{display:none;width:min(100vw,calc(100vh*${ar}));box-shadow:none;border-radius:0}body.present .slide.on{display:block}
@media print{body{background:#fff}.bar{display:none}.deck{padding:0;gap:0}.slide{width:100%;box-shadow:none;break-after:page;border-radius:0}}
</style></head><body>
<div class="bar"><b>${esc(proj.title || "BinView report")}</b><span>${N} slides · ${meta.replace(/<[^>]+>/g, "")}</span><button id="present">▶ Present</button></div>
<div class="deck">${html}</div>
<script>
(function(){var s=[].slice.call(document.querySelectorAll('.slide')),i=0;
function show(k){i=Math.max(0,Math.min(s.length-1,k));s.forEach(function(x,j){x.classList.toggle('on',j===i)});}
document.getElementById('present').onclick=function(){document.body.classList.add('present');show(0);if(document.documentElement.requestFullscreen)document.documentElement.requestFullscreen().catch(function(){});};
document.addEventListener('keydown',function(e){if(!document.body.classList.contains('present'))return;
if(['ArrowRight','PageDown',' ','Enter'].indexOf(e.key)>=0){show(i+1);e.preventDefault();}
else if(['ArrowLeft','PageUp','Backspace'].indexOf(e.key)>=0){show(i-1);e.preventDefault();}
else if(e.key==='Escape'){document.body.classList.remove('present');}});
document.addEventListener('click',function(e){if(document.body.classList.contains('present')&&!e.target.closest('iframe,video'))show(i+1);});})();
<\/script></body></html>`;
  }

  return { render, esc };
})();
if (typeof module !== "undefined") module.exports = BVReport;
