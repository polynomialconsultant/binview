/* BinView UI (v2 shell). Uses BV (core), BVUnits, BVPlot, BVTemplate, BVReport, BVModel. */
(() => {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const U = BVUnits;
  const { fmtNum, escapeHtml } = BVPlot;
  const PALETTE = ["#1e6fdc", "#e8590c", "#2f9e44", "#9c36b5", "#c2255c", "#0c8599", "#e67700", "#495057", "#5c7cfa", "#82c91e"];
  const LAYOUTS = { "1": [1, 1], "1x2": [1, 2], "2x1": [2, 1], "2x2": [2, 2] };
  const PRESETS = {
    "mm-ms-kN-MPa": { label: "kN · mm · ms · kg", map: { time: "ms", length: "mm", force: "kN", stress: "MPa", energy: "kJ", velocity: "m/s", accel: "g", mass: "kg", momentum: "N·s" } },
    "mm-s-N-MPa": { label: "mm · s · N · MPa", map: { time: "s", length: "mm", force: "N", stress: "MPa", energy: "J", velocity: "mm/s", accel: "mm/s²", mass: "t", momentum: "N·s" } },
    "m-s-N-Pa": { label: "m · s · N · Pa (SI)", map: { time: "s", length: "m", force: "N", stress: "Pa", energy: "J", velocity: "m/s", accel: "m/s²", mass: "kg", momentum: "N·s" } },
    "mm-ms-N-MPa": { label: "mm · ms · N · MPa", map: { time: "ms", length: "mm", force: "N", stress: "MPa", energy: "J", velocity: "m/s", accel: "g", mass: "kg", momentum: "N·s" } },
  };
  const MATH = {
    "Integrate": ["single", [["initial value", "0"]], "cumulative trapezoid; units follow (F·dx → energy)"],
    "Differentiate": ["single", [], "dy/dx; units follow"],
    "Scale": ["single", [["x factor", "1"], ["y factor", "1"]], "dimensionless factors (use Units for unit changes)"],
    "Offset (display units)": ["single", [["dx", "0"], ["dy", "0"]], "in the units shown on the axes"],
    "Zero at start": ["single", [], "subtract first y value"],
    "Absolute value": ["single", [], ""],
    "Negate": ["single", [], ""],
    "Resample (uniform)": ["single", [], "median spacing"],
    "Add": ["multi", [], "sum of selected curves"],
    "Subtract": ["multi", [], "first selected minus the others"],
    "Multiply": ["multi", [], "units multiply"],
    "Divide": ["multi", [], "first ÷ the others; units divide"],
    "Resultant √(Σy²)": ["multi", [], "e.g. x, y, z components"],
    "Average": ["multi", [], ""],
    "Envelope max": ["multi", [], ""],
    "Envelope min": ["multi", [], ""],
    "Cross-plot (1st = x, 2nd = y)": ["pair", [], "e.g. displacement (x) vs force (y); keeps time for colour"],
  };
  const MULTI = { "Add": "add", "Subtract": "sub", "Multiply": "mul", "Divide": "div", "Resultant √(Σy²)": "resultant",
    "Average": "average", "Envelope max": "max", "Envelope min": "min" };
  const SKIP = new Set(["time", "ids", "cycle", "nip", "iop", "state", "mat", "legend_ids"]);
  const GROUPS = [
    ["Global", "i-globe", (b) => b === "glstat"],
    ["Parts summary", "i-part", (b) => /^(matsum|rbdout|subset|rbody)$/.test(b)],
    ["Nodes", "i-nodes", (b) => /^(nodout|nodfor|bndout|nodouthf)/.test(b) || /^(node|accel)$/.test(b)],
    ["Elements", "i-elems", (b) => /^(elout|eloutdet)/.test(b) || /^(brick|quad|tria|shell|sh3n|beam|truss|spring|sphcel)$/.test(b)],
    ["Contacts", "i-contact", (b) => /^(rcforc|ncforc|sleout|rwforc)/.test(b) || /^(interface|rwall)$/.test(b)],
    ["Other databases", "i-db", () => true],
  ];

  const S = {
    runs: new Map(), pages: [], cur: 0, view: "page", sel: [], comp: null, entSel: [], entAnchor: null,
    open: new Set(), lastFilter: null, project: {}, template: null, attachments: [],
    settings: { sv: 4, solver: "auto", theme: "light", accent: "blue", preset: "mm-ms-kN-MPa", defsys: "kg-mm-ms", aspect: "fill", hideLeft: false, hideRight: false },
    model: { run: null, field: "disp", data: null, playing: null },
  };
  window.BVApp = S;
  const store = { get: (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } } };

  // ------------------------------------------------------------ status
  let stTimer;
  function status(msg, kind = "") {
    const el = $("#status"); el.textContent = msg; el.className = kind;
    clearTimeout(stTimer); if (msg && kind !== "busy") stTimer = setTimeout(() => { el.textContent = "Ready"; el.className = ""; }, 9000);
  }
  function busy(on, text, frac) {
    $("#ready").classList.toggle("busy", on);
    $("#readytext").textContent = on ? text || "Working…" : "Ready";
    $("#pbar").style.width = on ? `${Math.round(100 * (frac ?? 0.05))}%` : "100%";
  }
  function out(text) { const o = $("#out"); o.textContent += text + "\n"; o.scrollTop = o.scrollHeight; }
  const icon = (id, cls = "i") => `<svg class="${cls}"><use href="#${id}"/></svg>`;

  // -------------------------------------------------------- solver profile
  // The profile only sets wording, the file filter and the default model units; files are always
  // recognised by their own content, so results of any solver open whatever is selected.
  const SOLVERS = {
    auto: { label: "Auto-detect", files: "binout, d3plot, Radioss or Nastran OP2 files", accept: "" },
    lsdyna: { label: "LS-DYNA", files: "binout or d3plot files", accept: "", sys: "kg-mm-ms" },
    radioss: { label: "OpenRadioss / OpenCourant", files: "Radioss animation (jobA001 …) or time-history (jobT01) files", accept: "", sys: "kg-mm-ms" },
    nastran: { label: "Nastran / OptiStruct", files: "OP2 files with their input deck (.bdf, .fem, .dat)", accept: ".op2,.bdf,.fem,.dat,.nas,.blk,.inc,.pch", sys: "ton-mm-s" },
  };
  const solverProfile = () => SOLVERS[S.settings.solver] || SOLVERS.auto;
  /** which solver wrote an opened run or model */
  const solverOf = (x) => (x && x.kind === "radioss" ? "OpenRadioss" : x && x.kind === "nastran" ? "Nastran" : "LS-DYNA");
  const solverTag = (x) => { const n = solverOf(x); return `<span class="stag" title="${n}">${{ "LS-DYNA": "DYNA", OpenRadioss: "RAD", Nastran: "NAS" }[n]}</span>`; };
  function applySolver() {
    const p = solverProfile();
    $("#solver").value = S.settings.solver in SOLVERS ? S.settings.solver : "auto";
    $("#fileinput").accept = p.accept;
    $("#drop-hint").textContent = `Drop ${p.files}, or a folder of runs, here`;
    $("#rb-open").title = `Open ${p.files}`;
    renderTree();
  }

  // -------------------------------------------------------- settings
  function applySettings() {
    const st = S.settings;
    document.body.className = document.body.className.replace(/\b(theme|accent)-\w+/g, "").trim() + ` theme-${st.theme} accent-${st.accent}`;
    $("#unitsum").textContent = PRESETS[st.preset].label;
    S.pages.forEach((pg) => pg.panels.forEach((p) => refreshPlot(p, false)));
    if (S.mv) S.mv.draw(); if (S.pv) S.pv.draw();
  }
  function saveSettings() { store.set("bv.settings", S.settings); applySettings(); }

  // ----------------------------------------------------- pages/panels
  const page = () => S.pages[S.cur];
  const panel = () => page().panels[page().active];
  function makePanel(pg, title) {
    const host = document.createElement("div"); host.className = "panel";
    pg.host.appendChild(host);
    const p = { title, curves: [], visible: new Map(), colors: new Map(), axis: new Map(), styles: new Map(), unitSel: {}, host };
    p.plot = new BVPlot.Plot(host, {
      title, onReadout: (h) => ($("#readout").innerHTML = h || ""),
      onAxisEdit: (ax) => { focusPanel(pg, p); openAxes(ax); },
      onFocus: () => focusPanel(pg, p),
      onPick: (uid) => { S.sel = [uid]; renderCurves(); renderSide(); },
    });
    p.plot.mode = S.mode || "pointer";
    p.plot.logos = () => (S.settings.logosOn !== false ? logoImages() : []);
    return p;
  }
  function focusPanel(pg, p) {
    const i = pg.panels.indexOf(p);
    if (i !== pg.active) { pg.active = i; S.sel = []; markActive(); renderCurves(); renderSide(); }
  }
  function newPage(title) {
    const host = document.createElement("div"); host.className = "page";
    $("#plots").appendChild(host);
    const pg = { title: title || `Plot ${S.pages.length + 1}`, layout: "1", panels: [], active: 0, host };
    pg.panels.push(makePanel(pg, pg.title));
    S.pages.push(pg); showPage(S.pages.length - 1);
    return pg;
  }
  function setLayout(key) {
    const pg = page(), [r, c] = LAYOUTS[key], n = r * c;
    pg.layout = key;
    while (pg.panels.length < n) pg.panels.push(makePanel(pg, `${pg.title} · ${pg.panels.length + 1}`));
    while (pg.panels.length > n) {
      const p = pg.panels.pop();
      for (const c2 of p.curves) addCurve(c2, pg.panels[0]);
      p.host.remove();
    }
    pg.active = Math.min(pg.active, n - 1);
    pg.host.style.gridTemplateRows = `repeat(${r}, 1fr)`; pg.host.style.gridTemplateColumns = `repeat(${c}, 1fr)`;
    markActive(); renderCurves(); renderToolbar(); renderSide();
    requestAnimationFrame(() => pg.panels.forEach((p) => refreshPlot(p, false)));
  }
  function markActive() { const pg = page(); pg.panels.forEach((p, i) => p.host.classList.toggle("active", pg.panels.length > 1 && i === pg.active)); }
  function showPage(i) {
    S.cur = i; S.sel = []; S.view = "page";
    S.pages.forEach((p, k) => (p.host.style.display = k === i ? "" : "none"));
    showView("page");
    markActive(); renderCurves(); renderToolbar(); renderSide();
    page().panels.forEach((p) => p.plot.draw());
  }
  function closePage(i) {
    if (S.pages.length === 1) return;
    S.pages[i].host.remove(); S.pages.splice(i, 1);
    showPage(Math.min(i, S.pages.length - 1));
  }
  function showView(v) {
    S.view = v;
    $("#v-plot").hidden = v !== "page"; $("#v-model").hidden = v !== "model"; $("#v-table").hidden = v !== "table"; $("#v-report").hidden = v !== "report"; $("#v-d3").hidden = v !== "d3";
    $("#tb-2d").classList.toggle("on", v === "page"); $("#tb-3d").classList.toggle("on", v === "model");
    $("#plotbar").hidden = v !== "page"; $("#d3bar").hidden = v !== "d3";
    $(".ribbon > .rbsep").hidden = v !== "page" && v !== "d3";
    document.body.dataset.view = v;
    renderTabs();
    if (v === "page") requestAnimationFrame(() => { sizePlots(); page().panels.forEach((p) => p.plot.draw()); });
    else if (v !== "d3" && document.body.classList.contains("focus")) { document.body.classList.remove("focus"); applyPanes(); }
    if (v === "model") openModel();
    applyPanes();
    if (v === "d3") { if (!D3S.vps.length) d3Layout(D3S.layout); else requestAnimationFrame(() => D3S.vps.forEach((vp) => vp.view && vp.view.render())); }
    if (v === "table") renderTable();
    if (v === "report") openReport();
  }
  // ------------------------------------------------- plot size / panes
  const ASPECTS = { "16:9": 16 / 9, "4:3": 4 / 3, "1:1": 1 };
  function sizePlots() {
    const area = $("#plotarea"), box = $("#plots"); if (!area || $("#v-plot").hidden) return;
    const W = area.clientWidth, H = area.clientHeight, k = ASPECTS[S.settings.aspect];
    let w = W, h = H;
    if (k && !document.body.classList.contains("focus")) { w = Math.min(W, H * k); h = w / k; }
    w = Math.max(0, Math.floor(w)); h = Math.max(0, Math.floor(h));
    if (box.style.width !== `${w}px` || box.style.height !== `${h}px`) { box.style.width = `${w}px`; box.style.height = `${h}px`; }
  }
  function applyPanes() {
    const st = S.settings, b = document.body.classList, d3 = S.view === "d3";
    const rp = S.view === "report";
    const hl = rp || (d3 ? !D3S.showL : !!st.hideLeft), hr = rp || (d3 ? !D3S.showR : !!st.hideRight);
    b.toggle("hide-left", hl); b.toggle("hide-right", hr);
    $("#tb-left").classList.toggle("on", !st.hideLeft); $("#tb-right").classList.toggle("on", !st.hideRight);
    $("#d3-pl").classList.toggle("on", !!D3S.showL); $("#d3-pr").classList.toggle("on", !!D3S.showR);
    $("#tb-focus").classList.toggle("on", b.contains("focus"));
    $("#tb-aspect").value = st.aspect || "fill";
    requestAnimationFrame(sizePlots);
  }
  function togglePane(k) {
    if (S.view === "d3") { const kk = k === "hideLeft" ? "showL" : "showR"; D3S[kk] = !D3S[kk]; applyPanes(); return; }
    S.settings[k] = !S.settings[k]; store.set("bv.settings", S.settings); applyPanes();
  }
  function toggleFocus(on) {
    document.body.classList.toggle("focus", on ?? !document.body.classList.contains("focus"));
    if (S.view !== "page" && S.view !== "d3") showPage(S.cur);
    applyPanes();
  }

  function renderTabs() {
    const t = $("#tabs"); t.innerHTML = "";
    const mk = (html, on, onclick, close) => {
      const b = document.createElement("div"); b.className = "tab" + (on ? " on" : ""); b.innerHTML = html;
      b.onclick = onclick; if (close) { const x = document.createElement("button"); x.className = "tx"; x.textContent = "×"; x.title = "Close"; x.onclick = (e) => { e.stopPropagation(); close(); }; b.appendChild(x); }
      t.appendChild(b); return b;
    };
    S.pages.forEach((p, i) => {
      const b = mk(`${icon("i-plot")}<span>${escapeHtml(p.title)}</span>`, S.view === "page" && i === S.cur, () => showPage(i), S.pages.length > 1 ? () => closePage(i) : null);
      b.title = "Double-click to rename";
      b.ondblclick = () => { const v = prompt("Page name", p.title); if (v) { p.title = v; if (p.panels.length === 1) { p.panels[0].title = v; refreshPlot(p.panels[0]); } renderTabs(); } };
    });
    mk(`${icon("i-cube")}<span>Model View</span>`, S.view === "model", () => showView("model"));
    mk(`${icon("i-cube")}<span>D3plot${S.d3.size ? ` · ${S.d3.size}` : ""}</span>`, S.view === "d3", () => showView("d3")).title = "LS-DYNA d3plot results: mesh, fringe plots, animation";
    mk(`${icon("i-table")}<span>Table</span>`, S.view === "table", () => showView("table"));
    mk(`${icon("i-report")}<span>Report</span>`, S.view === "report", () => showView("report"));
    const add = mk("+", false, () => newPage()); add.classList.add("add"); add.title = "New plot page";
  }

  // ---------------------------------------------------------- units
  function axisDim(p, ax) {
    const c = p.curves.find((k) => p.visible.get(k.uid) !== false && (ax === "x" || p.axis.get(k.uid) === ax));
    return c ? (ax === "x" ? c.xdim : c.ydim) : undefined;
  }
  function unitFor(p, ax) {
    const dim = axisDim(p, ax), list = U.unitsFor(dim === undefined ? null : dim);
    const want = p.unitSel[ax] || PRESETS[S.settings.preset].map[U.kindOf(dim)];
    return list.find((u) => u[0] === want) || list[0];
  }
  function styleOf(p, c) {
    const st = p.styles.get(c.uid) || {};
    return { dash: st.dash || (p.axis.get(c.uid) === "y2" ? "dash" : "solid"), width: st.width || 1.8 };
  }
  function refreshPlot(p = panel(), side = true) {
    const pl = p.plot;
    pl.units = { x: unitFor(p, "x"), y: unitFor(p, "y"), y2: unitFor(p, "y2") };
    pl.timeUnit = U.unitsFor(U.D.time).find((u) => u[0] === (p.unitSel.x || PRESETS[S.settings.preset].map.time)) || U.unitsFor(U.D.time)[0];
    pl.title = p.title;
    pl.setSeries(p.curves.map((c) => { const st = styleOf(p, c); return { curve: c, color: p.colors.get(c.uid), visible: p.visible.get(c.uid) !== false, axis: p.axis.get(c.uid), dash: st.dash, width: st.width }; }));
    if (side && p === panel()) renderSide();
  }
  const dimKey = (c) => (c.ydim ? c.ydim.join(",") : `?${c.yq}`);
  function addCurve(c, p = panel()) {
    p.curves.push(c); p.visible.set(c.uid, true); $("#empty").hidden = true;
    const used = new Set(p.curves.map((k) => p.colors.get(k.uid)));
    p.colors.set(c.uid, PALETTE.find((q) => !used.has(q)) || PALETTE[p.curves.length % PALETTE.length]);
    let ax = c.axis;
    if (!ax) {
      const left = p.curves.filter((k) => k !== c && p.axis.get(k.uid) === "y"), right = p.curves.filter((k) => k !== c && p.axis.get(k.uid) === "y2");
      if (!left.length || left.some((k) => dimKey(k) === dimKey(c))) ax = "y";
      else if (!right.length || right.some((k) => dimKey(k) === dimKey(c))) ax = "y2";
      else { ax = "y"; status(`"${c.name}" has different units from both axes`, "err"); }
    }
    p.axis.set(c.uid, ax);
  }
  function removeCurves(uids, p = panel()) {
    p.curves = p.curves.filter((c) => !uids.has(c.uid));
    for (const u of uids) { p.colors.delete(u); p.axis.delete(u); p.styles.delete(u); }
    if (!p.curves.some((c) => p.axis.get(c.uid) === "y")) for (const c of p.curves) p.axis.set(c.uid, "y");
  }

  // ---------------------------------------------------------- toolbar
  function renderToolbar() {
    const pg = page(), p = panel(); if (!p) return;
    $$(".toolbar [data-layout]").forEach((b) => b.classList.toggle("on", b.dataset.layout === pg.layout));
    $("#tb-layout").value = pg.layout;
    $("#tb-grid").classList.toggle("on", p.plot.grid);
    $("#tb-legend").classList.toggle("on", p.plot.legend);
    $("#tb-time").classList.toggle("on", p.plot.timeColor);
    $("#tb-cross").classList.toggle("on", p.plot.crosshair);
    for (const m of ["pointer", "zoom", "pan", "note"]) $(`#tb-${m}`).classList.toggle("on", (S.mode || "pointer") === m);
  }
  function setMode(m) { S.mode = m; S.pages.forEach((pg) => pg.panels.forEach((p) => { p.plot.mode = m; p.plot.draw(); })); renderToolbar(); }
  function togglePlot(attr) { const pl = panel().plot; pl[attr] = !pl[attr]; pl.draw(); renderToolbar(); renderSide(); }

  // ------------------------------------------------------------- runs
  async function openRuns(groups) {
    for (const [label0, files] of groups) {
      busy(true, `Indexing ${label0}…`, 0.02); status(`Indexing ${label0}…`, "busy");
      try {
        const th = files.every((f) => BVRadTH.isName(f.name));
        const b = await (th ? BVRadTH.RadTH : BV.Binout).open(files, (f) => busy(true, `Indexing ${label0}…`, f));
        let label = label0, k = 2; while (S.runs.has(label)) label = `${label0} (${k++})`;
        const run = { b, system: S.settings.defsys, cards: [], parts: new Map() };
        S.runs.set(label, run);
        if (b.branches().includes("matsum")) try { run.parts = await b.entityNames("matsum"); if (!run.parts.size) { const ids = await b.ids("matsum"); if (ids) ids.forEach((i) => run.parts.set(i, "")); } } catch {}
        S.open.add("runs"); S.open.add(`run:${label}`); for (const [g] of GROUPS) S.open.add(`grp:${label}:${g}`);
        await runInsights(label);
        status(th ? `Opened ${label} (Radioss time history): ${b.summary()}` + (b.truncated.length ? ` – incomplete last output in ${b.truncated.join(", ")}` : "") : `Opened ${label}: ${b.files.length} file(s), ${b.branches().length} databases` + (b.truncated.length ? ` – truncated tail in ${b.truncated.join(", ")}` : ""));
        if (!S.model.run && b.branches().includes("nodout")) { S.model.run = label; buildPreview(); }
      } catch (e) { status(`${label0}: ${e.message}`, "err"); }
    }
    busy(false);
    renderTree(); renderInsights(); renderUnits();
    $("#empty").hidden = S.runs.size > 0 || S.pages.some((p) => p.panels.some((q) => q.curves.length));
  }
  async function runInsights(label) {
    const r = S.runs.get(label);
    try { r.cards = await BV.insights(r.b, r.system); } catch (e) { r.cards = []; console.warn(e); }
  }
  function groupFiles(fileList) {
    const groups = new Map();
    for (const f of fileList) {
      if (!/^binout\d*$/i.test(f.name) && fileList.length > 1) continue;
      const rel = f.webkitRelativePath || f._rel || "";
      const dir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
      const label = dir ? dir.split("/").pop() : f.name.replace(/\d+$/, "") || "run";
      if (!groups.has(dir || label)) groups.set(dir || label, [label, []]);
      groups.get(dir || label)[1].push(f);
    }
    return [...groups.values()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
  }
  const pretty = (s) => s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

  // ------------------------------------------------- project explorer
  function renderTree() {
    const t = $("#tree"); t.innerHTML = "";
    if (!S.runs.size && !S.d3.size) { t.innerHTML = `<div class="tree-empty">No runs yet.<br>Use <b>File → Open result files…</b>, or drop ${solverProfile().files} (or a folder of runs) onto the window.</div>`; return; }
    const node = (d, html, cls, key, onclick, ondbl) => {
      const el = document.createElement("div"); el.className = `tn ${cls || ""}`; el.style.setProperty("--d", d); el.innerHTML = html;
      if (key !== undefined) el.dataset.key = key;
      el.onclick = onclick; if (ondbl) el.ondblclick = ondbl; t.appendChild(el); return el;
    };
    if (S.d3.size) {
      node(0, `<span class="chev">▼</span>${icon("i-cube")}<span class="lbl"><b>3D models</b></span><span class="tag">${S.d3.size}</span>`, "grp");
      for (const [label, r] of S.d3) {
        const cur = d3vp() && d3vp().label;
        const el = node(1, `<span class="dot${label === cur ? " on" : ""}"></span><span class="lbl">${escapeHtml(label)}</span>${solverTag(r.d)}<span class="tag">${r.d.states.length} st</span><button class="x" title="Close model">×</button>`, `run${label === cur && S.view === "d3" ? " on" : ""}`, `d3:${label}`,
          () => { showView("d3"); d3Assign(D3S.active, label); renderTree(); });
        el.title = r.d.summary();
        el.querySelector(".x").onclick = (e) => { e.stopPropagation(); closeD3(label); };
      }
    }
    if (!S.runs.size) return;
    const chev = (k) => `<span class="chev">${S.open.has(k) ? "▼" : "▶"}</span>`;
    const toggle = (k) => () => { S.open.has(k) ? S.open.delete(k) : S.open.add(k); renderTree(); };
    node(0, `${chev("runs")}${icon("i-folder")}<span class="lbl"><b>Runs</b></span><span class="tag">${S.runs.size}</span>`, "grp", undefined, toggle("runs"));
    if (!S.open.has("runs")) return;
    const curRun = S.comp ? S.comp.run : [...S.runs.keys()][0];
    for (const [label, run] of S.runs) {
      const rk = `run:${label}`;
      const el = node(1, `${chev(rk)}<span class="dot${label === curRun ? " on" : ""}"></span><span class="lbl">${escapeHtml(label)}</span>${solverTag(run.b)}<span class="tag">${escapeHtml(run.system)}</span><button class="x" title="Close run">×</button>`, "run", rk, toggle(rk));
      el.title = run.b.files.map((f) => f.name).join(", ");
      el.querySelector(".x").onclick = (e) => { e.stopPropagation(); S.runs.delete(label); if (S.comp && S.comp.run === label) S.comp = null; if (S.model.run === label) { S.model.run = null; S.model.data = null; buildPreview(); } renderTree(); renderEntities(); renderInsights(); renderUnits(); };
      if (!S.open.has(rk)) continue;
      const brs = run.b.branches(), used = new Set();
      for (const [g, ic, test] of GROUPS) {
        const list = brs.filter((b) => !used.has(b) && test(b)); list.forEach((b) => used.add(b));
        if (!list.length) continue;
        const gk = `grp:${label}:${g}`;
        node(2, `${chev(gk)}${icon(ic)}<span class="lbl">${g}</span>`, "grp", gk, toggle(gk));
        if (!S.open.has(gk)) continue;
        for (const br of list) {
          const bk = `br:${label}:${br}`, comps = run.b.components(br).filter((c) => !SKIP.has(c));
          const on = S.comp && S.comp.run === label && S.comp.br === br;
          node(3, `${chev(bk)}${icon("i-db")}<span class="lbl">${escapeHtml(br)}</span><span class="tag">${comps.length}</span>`, on && !S.open.has(bk) ? "on" : "", bk, toggle(bk));
          if (!S.open.has(bk)) continue;
          for (const c of comps) {
            const isOn = on && S.comp.comp === c;
            const lf = node(4, `<span class="chev"></span>${icon("i-var")}<span class="lbl">${escapeHtml(c.toUpperCase())}</span>`, `leaf${isOn ? " on" : ""}`, `c:${label}:${br}:${c}`,
              () => selectComp(label, br, c), () => { selectComp(label, br, c).then(() => plotSelected(true)); });
            const rn = run.b.radiossName && run.b.radiossName(br, c);
            lf.title = `${pretty(c)}${rn ? ` (Radioss ${rn})` : ""} · ${U.guess(c).q || "value"} · double-click to plot`;
          }
        }
      }
      if (run.parts.size) {
        const pk = `parts:${label}`;
        node(2, `${chev(pk)}${icon("i-folder")}<span class="lbl">Components</span>`, "grp", pk, toggle(pk));
        if (S.open.has(pk)) {
          const ppk = `pp:${label}`;
          node(3, `${chev(ppk)}${icon("i-folder")}<span class="lbl">Parts</span><span class="tag">${run.parts.size}</span>`, "grp", ppk, toggle(ppk));
          if (S.open.has(ppk)) for (const [id, nm] of run.parts) {
            const lf = node(4, `<span class="chev"></span>${icon("i-part")}<span class="lbl">Part ${id}${nm ? ` – ${escapeHtml(nm)}` : ""}</span>`, "leaf", undefined,
              async () => { await selectComp(label, "matsum", "internal_energy", [String(id)]); }, async () => { await selectComp(label, "matsum", "internal_energy", [String(id)]); plotSelected(true); });
            lf.title = "Part energy (matsum) · double-click to plot internal energy";
          }
        }
      }
    }
  }
  async function selectComp(run, br, comp, preselect) {
    S.comp = { run, br, comp }; S.entSel = preselect || []; S.entAnchor = null;
    S.open.add(`run:${run}`); S.open.add(`br:${run}:${br}`);
    for (const [g, , test] of GROUPS) if (test(br)) { S.open.add(`grp:${run}:${g}`); break; }
    renderTree(); await renderEntities(); renderUnits();
  }

  // --------------------------------------------------- entity browser
  async function renderEntities() {
    const box = $("#ents"); box.innerHTML = "";
    if (!S.comp || !S.runs.has(S.comp.run)) { $("#ebcomp").innerHTML = "Select a variable in the explorer"; $("#entcount").textContent = ""; return; }
    const { run, br, comp } = S.comp, b = S.runs.get(run).b;
    try {
      const labels = await b.columnLabels(br, comp), names = await b.entityNames(br);
      S.entLabels = labels;
      const g = U.guess(comp);
      $("#ebcomp").innerHTML = `<b>${escapeHtml(comp.toUpperCase())}</b> · ${escapeHtml(br)} · ${escapeHtml(g.q || "value")} ${g.dim ? `[${escapeHtml(U.unitsFor(g.dim)[0][0])}]` : ""}`;
      $("#entcount").textContent = labels.length;
      if (labels.length === 1 && !S.entSel.length) S.entSel = [labels[0]];
      const frag = document.createDocumentFragment();
      const ico = /^(nodout|nodfor|bndout)/.test(br) ? "i-nodes" : /^elout/.test(br) ? "i-elems" : "i-part";
      labels.forEach((lab) => {
        const nm = names.get(+lab.split(" ")[0]);
        const el = document.createElement("div"); el.className = "er" + (S.entSel.includes(lab) ? " on" : ""); el.dataset.lab = lab;
        el.innerHTML = `${icon(ico)}<span class="id">${labels.length === 1 && lab === "1" ? escapeHtml(pretty(comp)) : `${br === "matsum" ? "Part " : ""}${escapeHtml(lab)}`}</span>${nm ? `<span class="nm">– ${escapeHtml(nm)}</span>` : ""}`;
        frag.appendChild(el);
      });
      box.appendChild(frag);
      filterEntities();
      const first = box.querySelector(".er.on"); if (first) first.scrollIntoView({ block: "nearest" });
    } catch (e) { status(e.message, "err"); }
  }
  function entClick(e) {
    const el = e.target.closest(".er"); if (!el) return;
    const lab = el.dataset.lab, vis = $$("#ents .er").filter((x) => !x.hidden).map((x) => x.dataset.lab);
    if (e.shiftKey && S.entAnchor) {
      const a = vis.indexOf(S.entAnchor), z = vis.indexOf(lab);
      const range = vis.slice(Math.min(a, z), Math.max(a, z) + 1);
      S.entSel = [...new Set([...(e.ctrlKey || e.metaKey ? S.entSel : []), ...range])];
    } else if (e.ctrlKey || e.metaKey) { S.entSel = S.entSel.includes(lab) ? S.entSel.filter((x) => x !== lab) : [...S.entSel, lab]; S.entAnchor = lab; }
    else { S.entSel = [lab]; S.entAnchor = lab; }
    $$("#ents .er").forEach((x) => x.classList.toggle("on", S.entSel.includes(x.dataset.lab)));
  }
  function filterEntities() {
    const text = $("#entfilter").value.trim().toLowerCase(), m = /^(\d+)\s*-\s*(\d+)$/.exec(text);
    for (const el of $$("#ents .er")) {
      let hide = false;
      if (m) { const v = parseInt(el.dataset.lab, 10); hide = !(v >= +m[1] && v <= +m[2]); }
      else if (text) hide = !el.textContent.toLowerCase().includes(text);
      el.hidden = hide;
    }
  }

  // ------------------------------------------------------- recipes
  // Every curve made from a run records how it was made, so a session can be replayed on other runs (batch):
  //   {k:"read", run, br, comp, lab, id, ename}          read from a run
  //   {k:"op", op, p, of:[recipes]}                       a filter or math operation with its parameters (SI)
  //   {k:"data", curve}                                   a curve with no recipe (CSV, test data): used as stored
  const OPS = {
    cfc: ([c], p) => BV.cfc(c, p.a), lowpass: ([c], p) => BV.butterworth(c, p.a), movavg: ([c], p) => BV.movingAverage(c, p.a),
    clip: ([c], p) => BV.clip(c, p.lo, p.hi), integrate: ([c], p) => BV.integrate(c, p.c0), differentiate: ([c]) => BV.differentiate(c),
    scale: ([c], p) => BV.scale(c, p.sx, p.sy), offset: ([c], p) => BV.offset(c, p.dx, p.dy), zerostart: ([c]) => BV.zeroStart(c),
    abs: ([c]) => BV.absolute(c), negate: ([c]) => BV.negate(c), resample: ([c]) => BV.resample(c),
    combine: (cs, p) => BV.combine(cs, p.mode), crossplot: (cs) => BV.crossplot(cs[0], cs[1]),
  };
  const serCurve = (c) => ({ name: c.name, x: [...c.x], y: [...c.y], t: c.t ? [...c.t] : null, xdim: c.xdim, ydim: c.ydim, xq: c.xq, yq: c.yq, source: c.source, history: c.history });
  const recipeOf = (c) => c.recipe || { k: "data", curve: serCurve(c) };
  function withRecipe(out, op, p, inputs) { out.recipe = { k: "op", op, p, of: inputs.map(recipeOf) }; return out; }
  /** sessions saved before recipes: an unprocessed curve read from a run still has its source "run:branch/comp/label" */
  function legacyRecipe(cd) {
    const m = /^(.*):([^/:]+)\/([^/]+)\/(.+)$/.exec(cd.source || "");
    if (!m || (cd.history && cd.history.length)) return null;
    return { k: "read", run: m[1], br: m[2], comp: m[3], lab: m[4], id: m[4].split(" ")[0], ename: "" };
  }
  /** does a recipe depend on a run (anything read), or is it fixed data */
  const usesRun = (r) => !!r && (r.k === "read" || r.k === "d3h" || (r.k === "op" && r.of.some(usesRun)));
  /**
   * Rebuild a curve from its recipe on another run. match: "id" (entity IDs) or "name" (entity names, else IDs).
   * Throws an Error naming what is missing.
   */
  async function evalRecipe(r, runLabel, match = "id") {
    if (r.k === "data") { const d = r.curve; return new BV.Curve(d.x, d.y, { name: d.name, t: d.t, xdim: d.xdim, ydim: d.ydim, xq: d.xq, yq: d.yq, source: d.source, history: d.history }); }
    if (r.k === "op") { const ins = []; for (const q of r.of) ins.push(await evalRecipe(q, runLabel, match)); return withRecipe(OPS[r.op](ins, r.p), r.op, r.p, ins); }
    if (r.k === "d3h") {
      const m = S.d3.get(runLabel); if (!m) throw new Error("no 3D results (d3plot, animation or OP2) in this run");
      const res = m.d.results().find((x) => x.key === r.key); if (!res) throw new Error(`no “${r.key}” result in the 3D files`);
      return d3HistCurve(runLabel, d3Index(m.d, r), res, r.layer || "max", r.name);
    }
    const run = S.runs.get(runLabel); if (!run) throw new Error("no time-history files (binout or T01) in this run");
    const b = run.b;
    if (!b.branches().includes(r.br)) throw new Error(`no ${r.br} database`);
    if (!b.components(r.br).includes(r.comp)) throw new Error(`no ${r.comp} in ${r.br}`);
    const labels = await b.columnLabels(r.br, r.comp);
    let lab = null;
    if (match === "name" && r.ename) { const names = await b.entityNames(r.br); for (const l of labels) if ((names.get(+l.split(" ")[0]) || "") === r.ename) { lab = l; break; } }
    if (!lab) lab = labels.find((l) => l === r.lab) || labels.find((l) => l.split(" ")[0] === r.id) || (labels.length === 1 && /^(glstat|global|sleout|gceout|sphmassflow)$/.test(r.br) ? labels[0] : null);   // global data: ID 0 in Radioss, 1 in LS-DYNA
    if (!lab) throw new Error(`no ${r.br}/${r.comp} entity ${r.ename && match === "name" ? `named "${r.ename}" or ` : ""}with ID ${r.id}`);
    const [c] = await readCurves(runLabel, r.br, r.comp, [lab]);
    if (!c) throw new Error(`${r.br}/${r.comp} ${lab} could not be read`);
    return c;
  }

  async function readCurves(runLabel, br, comp, labelsWanted) {
    const run = S.runs.get(runLabel), b = run.b;
    if (!b.branches().includes(br) || !b.components(br).includes(comp)) return [];
    const labels = await b.columnLabels(br, comp), A = await b.read(br, comp);
    const tScale = U.toSI(run.system, U.D.time), t = (await b.time(br)).map((v) => v * tScale);
    const g = U.guess(comp), ys = U.toSI(run.system, g.dim), names = await b.entityNames(br);
    const outC = [];
    for (const lab of labelsWanted ?? labels) {
      const col = labels.indexOf(lab); if (col < 0) continue;
      const y = new Float64Array(A.nrow); for (let i = 0; i < A.nrow; i++) y[i] = A.data[i * A.ncol + col] * ys;
      const nm = names.get(+lab.split(" ")[0]);
      let name = labels.length > 1 ? `${comp.toUpperCase()} ${lab}${nm ? ` (${nm})` : ""}` : comp.toUpperCase();
      if (S.runs.size > 1) name = `${runLabel}: ${name}`;
      const c = new BV.Curve(t, y, { name, xdim: U.D.time, ydim: g.dim, yq: g.q, source: `${runLabel}:${br}/${comp}/${lab}` });
      c.recipe = { k: "read", run: runLabel, br, comp, lab, id: lab.split(" ")[0], ename: nm || "" };
      outC.push(c);
    }
    return outC;
  }
  async function plotSelected() {
    if (!S.comp) return status("Pick a variable in the Project Explorer first", "err");
    const { run, br, comp } = S.comp;
    let labs = S.entSel.filter((l) => S.entLabels && S.entLabels.includes(l));
    if (!labs.length && S.entLabels && S.entLabels.length === 1) labs = [S.entLabels[0]];
    if (!labs.length) return status("Select one or more entities in the Entity Browser", "err");
    if (labs.length > 200 && !confirm(`Plot ${labs.length} curves?`)) return;
    if (S.view !== "page") showPage(S.cur);
    const runs = $("#allruns").checked ? [...S.runs.keys()] : [run];
    let n = 0;
    for (const r of runs) for (const c of await readCurves(r, br, comp, labs)) { addCurve(c); n++; }
    $("#empty").hidden = true;
    renderCurves(); refreshPlot(); status(`Plotted ${n} curve(s)`);
  }

  // ---------------------------------------------------------- insights
  function renderInsights() {
    const list = $("#bp-ins"); list.innerHTML = "";
    const all = [...S.runs].flatMap(([label, r]) => r.cards.map((c) => ({ ...c, run: label })));
    const bad = all.filter((c) => c.level === "bad").length, warn = all.filter((c) => c.level === "warn").length;
    const bd = $("#insbadge"); bd.hidden = !all.length;
    bd.className = `badge ${bad ? "bad" : warn ? "warn" : "ok"}`; bd.textContent = bad || warn || "✓";
    bd.title = bad ? `${bad} issue(s)` : warn ? `${warn} to review` : "all checks passed";
    if (!all.length) { list.innerHTML = `<div class="muted" style="padding:6px">Open a run to see automatic model checks.</div>`; return; }
    for (const c of all) {
      const el = document.createElement("div"); el.className = `card ${c.level}`;
      el.title = `${c.detail}${S.runs.size > 1 ? `\nRun: ${c.run}` : ""}${c.plot ? "\nClick to plot" : ""}`;
      el.innerHTML = `<span class="ic">${{ ok: "✓", warn: "!", bad: "✕", info: "i" }[c.level]}</span><div class="tx"><div class="tt">${escapeHtml(c.title)}${S.runs.size > 1 ? ` · ${escapeHtml(c.run)}` : ""}</div><div class="cv">${escapeHtml(c.value)}</div></div>${c.plot ? `<span class="go">▸</span>` : ""}`;
      if (c.plot) el.onclick = () => plotEvidence(c);
      list.appendChild(el);
    }
  }
  async function plotEvidence(card) {
    const pg = newPage(card.title);
    for (const comp of card.plot.comps) for (const c of await readCurves(card.run, card.plot.branch, comp, card.plot.ids)) addCurve(c, pg.panels[0]);
    $("#empty").hidden = true;
    renderCurves(); refreshPlot(pg.panels[0]);
  }

  // ------------------------------------------- KPIs + bottom + side
  function activeCurve(p = panel()) {
    const m = new Map(p.curves.map((c) => [c.uid, c]));
    return S.sel.map((u) => m.get(u)).find(Boolean) || p.curves.find((c) => p.visible.get(c.uid) !== false) || null;
  }
  function renderSide() { renderKPIs(); renderStats(); renderInfo(); renderPlotSettings(); renderUnits(); renderToolbar(); }
  function renderKPIs() {
    const p = panel(), c = p && activeCurve(p);
    const set = (id, v, s) => { $(`#k-${id}`).textContent = v; $(`#k-${id}s`).innerHTML = s || "&nbsp;"; };
    if (!c) { ["max", "min", "avg", "rng"].forEach((k) => set(k, "—", "")); $("#k-rt").textContent = "Time Range"; return; }
    const ux = unitFor(p, "x"), uy = unitFor(p, p.axis.get(c.uid) || "y"), s = BV.stats(c), yu = uy[0] !== "–" ? ` ${uy[0]}` : "";
    const scale = Math.max(Math.abs(s.max[0]), Math.abs(s.min[0])) || 1, z = (v) => (Math.abs(v) < 1e-9 * scale ? 0 : v);
    s.max[0] = z(s.max[0]); s.min[0] = z(s.min[0]);
    const k4 = (v) => { if (!Number.isFinite(v)) return String(v); const a = Math.abs(v); return a !== 0 && (a < 1e-3 || a >= 1e5) ? v.toExponential(3) : String(+v.toPrecision(4)); };
    set("max", `${k4(s.max[0] / uy[1])}${yu}`, `at ${fmtNum(s.max[1] / ux[1])} ${ux[0]}`);
    set("min", `${k4(s.min[0] / uy[1])}${yu}`, `at ${fmtNum(s.min[1] / ux[1])} ${ux[0]}`);
    set("avg", `${k4(s["mean (area/span)"] / uy[1])}${yu}`, escapeHtml(c.name));
    $("#k-rt").textContent = U.same(c.xdim, U.D.time) ? "Time Range" : `${c.xq || "X"} Range`;
    let lo = Infinity, hi = -Infinity; for (const v of c.x) { if (v < lo) lo = v; if (v > hi) hi = v; }
    set("rng", `${k4(lo / ux[1])} – ${k4(hi / ux[1])} ${ux[0]}`, `${c.length} points`);
  }
  function renderStats() {
    const p = panel(), box = $("#bp-stats");
    const vis = p ? p.curves.filter((c) => p.visible.get(c.uid) !== false) : [];
    if (!vis.length) { box.innerHTML = `<div class="muted" style="padding:10px">No curves on this plot.</div>`; return; }
    const ux = unitFor(p, "x");
    // one row per curve; the integral is in the row's tooltip
    const rows = vis.map((c) => {
      const uy = unitFor(p, p.axis.get(c.uid) || "y"), s = BV.stats(c);
      const sc = Math.max(Math.abs(s.max[0]), Math.abs(s.min[0])) || 1; for (const k of ["max", "min"]) if (Math.abs(s[k][0]) < 1e-9 * sc) s[k][0] = 0;
      const f = (v) => { const x = v / uy[1]; if (!Number.isFinite(x)) return "–"; const a = Math.abs(x);
        return a && (a >= 1e5 || a < 1e-3) ? x.toExponential(2) : String(+x.toPrecision(4)); };
      const tip = `${c.name} [${uy[0]}] · ∫ dx = ${fmtNum(s["area (∫y dx)"] / uy[1] / ux[1])} ${uy[0]}·${ux[0]}`;
      return `<tr class="scard${S.sel.includes(c.uid) ? " on" : ""}" data-uid="${c.uid}" title="${escapeHtml(tip)}"><td><span class="cdot" style="background:${p.colors.get(c.uid)}"></span>${escapeHtml(c.name)}</td>`
        + `<td>${f(s.max[0])}</td><td>${f(s.min[0])}</td><td>${f(s["mean (area/span)"])}</td><td>${f(s.rms)}</td></tr>`;
    });
    const units = [...new Set(vis.map((c) => unitFor(p, p.axis.get(c.uid) || "y")[0]))];
    box.innerHTML = `<table class="grid stab"><tr><th>Curve</th><th>Max</th><th>Min</th><th>Mean</th><th>RMS</th></tr>${rows.join("")}</table>
      <div class="muted snote">${units.length === 1 ? `Values in ${escapeHtml(units[0])}` : `Values in each curve's axis unit`} · mean and RMS over the x range · hover a row for ∫ dx</div>`;
    $$(".scard[data-uid]", box).forEach((tr) => (tr.onclick = () => { S.sel = [+tr.dataset.uid]; renderCurves(); renderSide(); }));
  }
  function renderInfo() {
    const p = panel(), c = p && activeCurve(p), box = $("#bp-info");
    if (!c) { box.innerHTML = `<span>Curve</span><span class="muted">none selected</span>`; return; }
    const ux = unitFor(p, "x"), uy = unitFor(p, p.axis.get(c.uid) || "y");
    const rows = [["Name", c.name], ["Source", c.source || "–"], ["Operations", c.history.join(" → ") || "raw data"],
      ["Y quantity", `${c.yq || "–"} [${uy[0]}]`], ["X quantity", `${c.xq || "–"} [${ux[0]}]`], ["Axis", p.axis.get(c.uid) === "y2" ? "right (Y₂)" : "left (Y)"],
      ["Points", `${c.length}${c.t ? " · time kept" : ""}`], ["SI dims", c.ydim ? `[M L T] = [${c.ydim.join(" ")}]` : "unknown"]];
    box.innerHTML = rows.map(([k, v]) => `<span>${k}</span><span>${escapeHtml(v)}</span>`).join("");
  }
  function renderPlotSettings() {
    const p = panel(), c = p && activeCurve(p);
    $("#ps-grid").checked = p.plot.grid; $("#ps-legend").checked = p.plot.legend; $("#ps-time").checked = p.plot.timeColor;
    $("#ps-for").textContent = c ? c.name : "";
    for (const id of ["#ps-width", "#ps-dash", "#ps-color"]) $(id).disabled = !c;
    if (!c) return;
    const st = styleOf(p, c), w = $("#ps-width");
    w.value = String(st.width); if (w.value !== String(st.width)) { w.add(new Option(st.width, st.width)); w.value = String(st.width); }
    $("#ps-dash").value = st.dash; $("#ps-color").value = p.colors.get(c.uid);
  }
  function setStyleOf(c, patch) {
    const p = panel(); if (!c) return;
    if (patch.color) p.colors.set(c.uid, patch.color);
    const st = { ...styleOf(p, c), ...(p.styles.get(c.uid) || {}) };
    if (patch.dash) st.dash = patch.dash; if (patch.width) st.width = patch.width;
    p.styles.set(c.uid, st);
    refreshPlot(); renderCurves();
  }

  // --------------------------------------------------------- units UI
  function renderUnits() {
    const runSel = $("#u-run"), sysSel = $("#u-sys");
    const runs = [...S.runs.keys()], cur = S.unitRun && S.runs.has(S.unitRun) ? S.unitRun : S.comp && S.runs.has(S.comp.run) ? S.comp.run : runs[0];
    runSel.innerHTML = runs.length ? runs.map((r) => `<option${r === cur ? " selected" : ""}>${escapeHtml(r)}</option>`).join("") : `<option>(no run open)</option>`;
    runSel.disabled = !runs.length;
    const r = S.runs.get(cur);
    sysSel.innerHTML = U.SYSTEMS.map((s) => `<option value="${s.key}"${r && s.key === r.system ? " selected" : ""}>${escapeHtml(s.label)}</option>`).join("");
    sysSel.disabled = !r;
    const p = panel(); if (!p) return;
    for (const ax of ["x", "y", "y2"]) {
      const sel = $(`#u-${ax}`), dim = axisDim(p, ax), list = U.unitsFor(dim === undefined ? null : dim), cur2 = unitFor(p, ax)[0];
      sel.innerHTML = list.map(([n]) => `<option${n === cur2 ? " selected" : ""}>${escapeHtml(n)}</option>`).join("");
      sel.disabled = list.length < 2;
    }
    $("#u-y2row").hidden = axisDim(p, "y2") === undefined;
    $("#u-presets").innerHTML = Object.entries(PRESETS).map(([k, v]) => `<button class="btn sm${k === S.settings.preset ? " on" : ""}" data-preset="${k}">${escapeHtml(v.label)}</button>`).join("");
    $$("#u-presets [data-preset]").forEach((b) => (b.onclick = () => { S.settings.preset = b.dataset.preset; S.pages.forEach((pg) => pg.panels.forEach((q) => { q.unitSel = {}; q.plot.view = null; })); saveSettings(); renderSide(); }));
  }

  // ----------------------------------------------------- curve list
  const DASHES = { solid: "", dash: "6 3", dot: "1.5 3", dashdot: "7 3 1.5 3" };
  function lineSVG(color, st, w = 26) {
    return `<svg width="${w}" height="12" viewBox="0 0 ${w} 12"><line x1="2" y1="6" x2="${w - 2}" y2="6" stroke="${color}" stroke-width="${Math.min(4, st.width + 0.6)}" stroke-dasharray="${DASHES[st.dash]}" stroke-linecap="round"/></svg>`;
  }
  function renderCurves() {
    const list = $("#curves"); list.innerHTML = "";
    const p = panel(); if (!p) return;
    S.sel = S.sel.filter((u) => p.curves.some((c) => c.uid === u));
    for (const c of p.curves) {
      const row = document.createElement("div");
      row.className = "crow" + (S.sel.includes(c.uid) ? " on" : "");
      const order = S.sel.indexOf(c.uid), ax = p.axis.get(c.uid);
      row.innerHTML = `<input type="checkbox" ${p.visible.get(c.uid) !== false ? "checked" : ""} title="Show/hide">
        <span class="nm" title="${escapeHtml(`${c.source || ""}\n${c.history.join(" → ") || "raw"}\n${c.yq || "y"} vs ${c.xq || "x"} · ${c.length} points\nDouble-click to rename`)}">${escapeHtml(c.name)}</span>
        ${order >= 0 && S.sel.length > 1 ? `<span class="ord">${order + 1}</span>` : ""}
        <button class="swatch" title="Colour, line style and width">${lineSVG(p.colors.get(c.uid), styleOf(p, c))}</button>
        <button class="axis ${ax}" title="Left or right y axis (click to switch)">${ax === "y2" ? "R" : "L"}</button>
        <button class="rm" title="Remove">✕</button>`;
      const cb = row.querySelector("input");
      cb.onchange = () => { p.visible.set(c.uid, cb.checked); refreshPlot(); };
      row.querySelector(".swatch").onclick = (e) => { e.stopPropagation(); openStyle(c, e.currentTarget); };
      row.querySelector(".axis").onclick = (e) => { e.stopPropagation(); p.axis.set(c.uid, ax === "y2" ? "y" : "y2"); p.plot.view = null; renderCurves(); refreshPlot(); };
      row.querySelector(".rm").onclick = (e) => { e.stopPropagation(); removeCurves(new Set([c.uid])); renderCurves(); refreshPlot(); };
      row.querySelector(".nm").ondblclick = () => { const t = prompt("Curve name", c.name); if (t) { c.name = t; renderCurves(); refreshPlot(); } };
      row.onclick = (e) => {
        if (e.target.closest("input,button")) return;
        if (e.ctrlKey || e.metaKey || e.shiftKey) S.sel = S.sel.includes(c.uid) ? S.sel.filter((u) => u !== c.uid) : [...S.sel, c.uid];
        else S.sel = [c.uid];
        renderCurves(); renderSide();
      };
      list.appendChild(row);
    }
    $("#curvecount").textContent = p.curves.length ? `${S.sel.length}/${p.curves.length}` : "";
    $("#nocurves").hidden = p.curves.length > 0;
  }
  const selected = () => { const m = new Map(panel().curves.map((c) => [c.uid, c])); return S.sel.map((u) => m.get(u)).filter(Boolean); };
  function selectAllCurves() { S.sel = panel().curves.map((c) => c.uid); renderCurves(); renderSide(); }
  function deleteSelected() { removeCurves(new Set(S.sel)); S.sel = []; renderCurves(); refreshPlot(); }
  function copyToPanel() {
    const sel = selected(); if (!sel.length) return status("Select curves to copy", "err");
    const targets = S.pages.flatMap((pg, i) => pg.panels.map((p, j) => ({ pg, p, label: `${i + 1}${pg.panels.length > 1 ? "." + (j + 1) : ""}: ${pg.title}${pg.panels.length > 1 ? ` (panel ${j + 1})` : ""}` })));
    const ans = prompt(`Copy ${sel.length} curve(s) to (blank = new page):\n${targets.map((t) => t.label).join("\n")}`, "");
    if (ans === null) return;
    let tgt = targets.find((t) => t.label.split(":")[0] === ans.trim());
    if (!tgt) { const pg = newPage(); tgt = { pg, p: pg.panels[0] }; }
    for (const c of sel) { const k = c.derive(c.x, c.y, "copy", { name: c.name, t: c.t }); k.recipe = c.recipe || null; addCurve(k, tgt.p); }
    showPage(S.pages.indexOf(tgt.pg)); tgt.pg.active = tgt.pg.panels.indexOf(tgt.p); markActive(); renderCurves(); refreshPlot(tgt.p);
  }

  // style popover
  let styleTarget = null;
  function openStyle(c, anchor) {
    const pop = $("#stylepop"), p = panel(), st = styleOf(p, c);
    styleTarget = c;
    $("#sp-name").textContent = c.name; $("#sp-color").value = p.colors.get(c.uid);
    $("#sp-dash").innerHTML = Object.keys(DASHES).map((k) => `<button class="tog${k === st.dash ? " on" : ""}" data-dash="${k}" title="${k}">${lineSVG("#1d1d1b", { dash: k, width: 2 }, 34)}</button>`).join("");
    $("#sp-width").innerHTML = [1, 1.8, 2.5, 3.5].map((w) => `<button class="tog${w === st.width ? " on" : ""}" data-width="${w}">${lineSVG("#1d1d1b", { dash: "solid", width: w }, 28)}</button>`).join("");
    $("#sp-swatches").innerHTML = PALETTE.map((q) => `<button class="sq" data-col="${q}" style="background:${q}"></button>`).join("");
    const r = anchor.getBoundingClientRect(); pop.hidden = false;
    pop.style.top = `${Math.min(window.innerHeight - pop.offsetHeight - 10, r.bottom + 6)}px`;
    pop.style.left = `${Math.max(10, Math.min(window.innerWidth - pop.offsetWidth - 10, r.left - pop.offsetWidth + 40))}px`;
  }
  function setStyle(patch) {
    const c = styleTarget; if (!c) return;
    setStyleOf(c, patch);
    const anchor = $$("#curves .crow")[panel().curves.indexOf(c)]?.querySelector(".swatch");
    if (anchor && !$("#stylepop").hidden) openStyle(c, anchor);
  }

  // ------------------------------------------------------- filters
  const FPARAMS = {
    cfc: () => `<div class="cfcrow">${[60, 180, 600, 1000].map((k) => `<button class="btn sm" data-cls="${k}">CFC ${k}</button>`).join("")}</div>
      <div class="fr"><span>CFC class</span><input id="fp-a" value="60" inputmode="decimal"></div>`,
    lp: () => `<div class="fr"><span>Cut-off (Hz, −3 dB)</span><input id="fp-a" value="300" inputmode="decimal"></div>`,
    ma: () => `<div class="fr"><span>Window (points)</span><input id="fp-a" value="5" inputmode="numeric"></div>`,
    tr: () => { const u = unitFor(panel(), "x")[0]; return `<div class="fr"><span>Start (${escapeHtml(u)})</span><input id="fp-a" value="0" inputmode="decimal"></div><div class="fr"><span>End (${escapeHtml(u)})</span><input id="fp-b" value="20" inputmode="decimal"></div>`; },
  };
  function renderFilterParams() {
    const t = $("#f-type").value; $("#f-params").innerHTML = FPARAMS[t]();
    $$("#f-params [data-cls]").forEach((b) => (b.onclick = () => { $("#fp-a").value = b.dataset.cls; applyFilter(); }));
    $("#f-note").textContent = t === "tr" ? "Keeps the part of each curve inside the range (x-axis units)." : "Time units are read from the curve.";
  }
  function applyFilter() {
    const p = panel(), sel = selected().length ? selected() : p.curves.filter((c) => p.visible.get(c.uid) !== false).slice(0, 1);
    if (!sel.length) return status("Select curves to filter", "err");
    const t = $("#f-type").value, a = +$("#fp-a").value, b = $("#fp-b") ? +$("#fp-b").value : NaN, ux = unitFor(p, "x")[1];
    let res;
    try {
      if (!Number.isFinite(a) || (t === "tr" && !(b > a))) throw new Error("check the filter parameters");
      const op = { cfc: ["cfc", { a }], lp: ["lowpass", { a }], ma: ["movavg", { a }], tr: ["clip", { lo: a * ux, hi: b * ux }] }[t];
      res = sel.map((c) => withRecipe(OPS[op[0]]([c], op[1]), op[0], op[1], [c]));
    } catch (e) { return status(e.message, "err"); }
    const hid = [];
    if ($("#f-hide").checked) for (const c of sel) if (p.visible.get(c.uid) !== false) { p.visible.set(c.uid, false); hid.push(c.uid); }
    for (const c of res) addCurve(c);
    S.lastFilter = { panel: p, made: res.map((c) => c.uid), hid };
    S.sel = res.map((c) => c.uid); renderCurves(); refreshPlot();
    status(`${{ cfc: `CFC ${a}`, lp: `Low-pass ${a} Hz`, ma: `Moving average ${a}`, tr: "Time range" }[t]}: ${res.length} curve(s)`);
  }
  function resetFilter() {
    const lf = S.lastFilter; if (!lf) return status("No filter to undo");
    removeCurves(new Set(lf.made), lf.panel); for (const u of lf.hid) lf.panel.visible.set(u, true);
    S.lastFilter = null; S.sel = []; renderCurves(); refreshPlot(lf.panel); status("Last filter undone");
  }

  // ----------------------------------------------------------- math
  function renderMathParams() {
    const [kind, params, help] = MATH[$("#op").value], f = $("#params"); f.innerHTML = "";
    for (const [lab, def] of params) { const r = document.createElement("div"); r.className = "fr"; r.innerHTML = `<span>${lab}</span><input value="${def}" inputmode="decimal">`; f.appendChild(r); }
    const need = { single: "each selected curve", multi: "select 2+ curves", pair: "select x curve, then y curve (Ctrl-click)" }[kind];
    $("#ophelp").textContent = help ? `${help} — ${need}` : need;
  }
  function applyMath() {
    const name = $("#op").value, [kind] = MATH[name], sel = selected(), p = panel();
    const v = $$("#params input").map((i) => +i.value.trim());
    if (v.some((q) => !Number.isFinite(q))) return status("Parameters must be numbers", "err");
    const ux = unitFor(p, "x")[1];
    let res;
    try {
      if (kind === "single") {
        if (!sel.length) throw new Error("select at least one curve");
        const op = (c) => ({ "Integrate": ["integrate", { c0: v[0] }], "Differentiate": ["differentiate", {}], "Scale": ["scale", { sx: v[0], sy: v[1] }],
          "Offset (display units)": ["offset", { dx: v[0] * ux, dy: v[1] * unitFor(p, p.axis.get(c.uid) || "y")[1] }],
          "Zero at start": ["zerostart", {}], "Absolute value": ["abs", {}], "Negate": ["negate", {}], "Resample (uniform)": ["resample", {}] })[name];
        res = sel.map((c) => { const [k, prm] = op(c); return withRecipe(OPS[k]([c], prm), k, prm, [c]); });
      } else if (kind === "multi") {
        if (sel.length < 2) throw new Error("select two or more curves (Ctrl-click)");
        res = [withRecipe(OPS.combine(sel, { mode: MULTI[name] }), "combine", { mode: MULTI[name] }, sel)];
      } else {
        if (sel.length !== 2) throw new Error("select exactly two curves: x first, then y");
        res = [withRecipe(OPS.crossplot(sel), "crossplot", {}, sel)];
        if (p.curves.some((c) => !U.same(c.xdim, res[0].xdim))) {
          const pg = newPage(`${res[0].yq || "y"} vs ${res[0].xq || "x"}`);
          addCurve(res[0], pg.panels[0]); S.sel = [res[0].uid]; renderCurves(); refreshPlot(pg.panels[0]);
          status(`${name}: opened on a new page (x axis is ${res[0].xq || "not time"})`); return res;
        }
      }
    } catch (e) { return status(`${name}: ${e.message}`, "err"); }
    if ($("#hidesrc").checked) for (const c of sel) p.visible.set(c.uid, false);
    for (const c of res) addCurve(c);
    S.sel = res.map((c) => c.uid); renderCurves(); refreshPlot();
    const r0 = res[0];
    status(`${name}: ${res.length} new curve(s)${r0 && r0.yq ? ` · ${r0.yq} [${unitFor(p, p.axis.get(r0.uid))[0]}]` : ""}${r0 && p.axis.get(r0.uid) === "y2" ? " on the right axis" : ""}`);
    return res;
  }
  function showStats() {
    const p = panel(), cs = selected().length ? selected() : p.curves.slice(0, 1);
    for (const c of cs) {
      const ux = unitFor(p, "x"), uy = unitFor(p, p.axis.get(c.uid) || "y");
      out(`── ${c.name}  [${uy[0]} vs ${ux[0]}]`);
      for (const [k, val] of Object.entries(BV.stats(c))) {
        if (k === "points") out(`  ${k.padEnd(16)} ${val}`);
        else if (k === "x range") out(`  ${k.padEnd(16)} ${fmtNum(val[0] / ux[1])} … ${fmtNum(val[1] / ux[1])}`);
        else if (Array.isArray(val)) out(`  ${k.padEnd(16)} ${fmtNum(val[0] / uy[1])}  at x = ${fmtNum(val[1] / ux[1])}`);
        else if (k.startsWith("area")) out(`  ${k.padEnd(16)} ${fmtNum(val / uy[1] / ux[1])} ${uy[0]}·${ux[0]}`);
        else out(`  ${k.padEnd(16)} ${fmtNum(val / uy[1])}`);
      }
    }
  }
  function showCrush() {
    const p = panel(), cs = selected();
    if (!cs.length) return out("Select a force–displacement curve (make one with Cross-plot).");
    for (const c of cs) {
      const ux = unitFor(p, "x"), uy = unitFor(p, p.axis.get(c.uid) || "y");
      const sv = $("#stroke").value.trim(), stroke = sv && Number.isFinite(+sv) ? +sv * ux[1] : null;
      const eList = U.unitsFor(U.add(c.xdim, c.ydim)), eU = eList.find((u) => u[0] === PRESETS[S.settings.preset].map.energy) || eList[0];
      const m = BV.crushMetrics(c, stroke);
      out(`── ${c.name}${stroke !== null ? `  (to ${sv} ${ux[0]})` : ""}`);
      out(`  ${"max displacement".padEnd(18)} ${fmtNum(m["max displacement (loading)"] / ux[1])} ${ux[0]}`);
      out(`  ${"energy (loading)".padEnd(18)} ${fmtNum(m["energy absorbed (loading)"] / eU[1])} ${eU[0]}`);
      out(`  ${"net energy (all)".padEnd(18)} ${fmtNum(m["net energy (whole curve)"] / eU[1])} ${eU[0]}`);
      out(`  ${"peak force".padEnd(18)} ${fmtNum(m["peak force"] / uy[1])} ${uy[0]}`);
      out(`  ${"mean crush force".padEnd(18)} ${fmtNum(m["mean crush force"] / uy[1])} ${uy[0]}`);
      out(`  ${"CFE (MCF/peak)".padEnd(18)} ${fmtNum(m["crush force efficiency (MCF/peak)"])}`);
    }
  }

  // ------------------------------------------------------------ axes
  function openAxes(focus) {
    const p = panel(), pl = p.plot, dlg = $("#axesdlg");
    for (const ax of ["x", "y", "y2"]) {
      const row = $(`#ax-${ax}`), [lo, hi] = pl.range(ax), keys = ax === "x" ? ["x0", "x1"] : ax === "y" ? ["y0", "y1"] : ["z0", "z1"];
      row.hidden = ax === "y2" && !pl.hasY2();
      const fixed = pl.view && pl.view[keys[0]] !== undefined;
      $(".lab", row).value = pl.labels[ax] || ""; $(".lab", row).placeholder = pl.autoLabel(ax) || "automatic";
      $(".mn", row).value = fixed ? +lo.toPrecision(6) : ""; $(".mx", row).value = fixed ? +hi.toPrecision(6) : "";
      $(".mn", row).placeholder = +lo.toPrecision(4); $(".mx", row).placeholder = +hi.toPrecision(4);
      $(".un", row).textContent = pl.units[ax][0];
    }
    $("#ax-title").value = p.title;
    dlg.showModal();
    const f = focus === "title" ? $("#ax-title") : $(`#ax-${focus === "y2" ? "y2" : focus || "x"} .mn`); if (f) { f.focus(); f.select(); }
  }
  function applyAxes() {
    const p = panel(), pl = p.plot, view = { ...(pl.view || {}) };
    for (const ax of ["x", "y", "y2"]) {
      const row = $(`#ax-${ax}`), keys = ax === "x" ? ["x0", "x1"] : ax === "y" ? ["y0", "y1"] : ["z0", "z1"];
      pl.labels[ax] = $(".lab", row).value.trim() || null;
      const mn = $(".mn", row).value.trim(), mx = $(".mx", row).value.trim();
      if (mn === "" && mx === "") { delete view[keys[0]]; delete view[keys[1]]; continue; }
      const [alo, ahi] = pl.range(ax), lo = mn === "" ? alo : +mn, hi = mx === "" ? ahi : +mx;
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) { status(`${ax.toUpperCase()} axis: max must be greater than min`, "err"); return false; }
      view[keys[0]] = lo; view[keys[1]] = hi;
    }
    const t = $("#ax-title").value.trim();
    if (t !== p.title) { p.title = t; if (page().panels.length === 1 && t) { page().title = t; renderTabs(); } }
    pl.view = Object.keys(view).length ? view : null;
    refreshPlot(p);
    return true;
  }

  // ------------------------------------------------------- model view
  async function buildModel() {
    const r = S.runs.get(S.model.run);
    if (!r) { S.model.data = null; return; }
    busy(true, "Building model view…", 0.5);
    try { S.model.data = await BVModel.fromRun(r.b, r.system, S.model.field); } finally { busy(false); }
  }
  function modelUnits(d) {
    if (!d) return;
    d.tunit = U.unitsFor(U.D.time).find((u) => u[0] === PRESETS[S.settings.preset].map.time) || ["ms", 1e-3];
    d.unit = U.unitsFor(d.dim).find((u) => u[0] === PRESETS[S.settings.preset].map[U.kindOf(d.dim)]) || U.unitsFor(d.dim)[0];
  }
  async function buildPreview() {
    if (!S.pv) S.pv = new BVModel.ModelView($("#pv-canvas"), { mini: true });
    if (S.model.run && !S.model.data) await buildModel();
    modelUnits(S.model.data);
    S.pv.setData(S.model.data);
    if (S.model.data) { S.pv.setState(S.model.data.nstate - 1); $("#pv-t").textContent = `${S.model.run} · final state`; }
    else $("#pv-t").textContent = "";
  }
  async function openModel() {
    if (!S.mv) {
      S.mv = new BVModel.ModelView($("#mv-canvas"), { onState: (i) => { $("#mv-state").value = i; updModelTime(); } });
      $("#mv-state").oninput = (e) => S.mv.setState(+e.target.value);
    }
    const runs = [...S.runs.keys()].filter((r) => S.runs.get(r).b.branches().includes("nodout"));
    if (!S.model.run && runs.length) S.model.run = runs[0];
    $("#mv-run").innerHTML = runs.length ? runs.map((r) => `<option${r === S.model.run ? " selected" : ""}>${escapeHtml(r)}</option>`).join("") : "<option>(no run with nodout)</option>";
    if (S.model.run && !S.model.data) await buildModel();
    const d = S.model.data; modelUnits(d);
    S.mv.setData(d);
    $("#mv-state").max = d ? d.nstate - 1 : 0;
    if (d && S.mv.state === 0) S.mv.setState(d.nstate - 1);
    updModelTime();
  }
  function updModelTime() {
    const d = S.model.data; if (!d || !S.mv) { $("#mv-time").textContent = ""; return; }
    const tu = d.tunit || ["ms", 1e-3];
    $("#mv-time").textContent = `t = ${fmtNum(d.t[S.mv.state] / tu[1])} ${tu[0]}`;
  }
  function togglePlay() {
    const btn = $("#mv-play");
    if (S.model.playing) { clearInterval(S.model.playing); S.model.playing = null; btn.innerHTML = icon("i-play"); return; }
    if (!S.model.data) return;
    btn.innerHTML = icon("i-pause");
    S.model.playing = setInterval(() => { const d = S.model.data; if (!d) return; S.mv.setState((S.mv.state + 1) % d.nstate); }, 60);
  }

  // ------------------------------------------------------------ table
  function renderTable() {
    const p = panel(), host = $("#tbl-host"), vis = p.curves.filter((c) => p.visible.get(c.uid) !== false);
    $("#tbl-title").textContent = `${page().title}${page().panels.length > 1 ? ` · panel ${page().active + 1}` : ""}`;
    if (!vis.length) { host.innerHTML = `<div class="muted" style="padding:14px">No curves on the active plot.</div>`; $("#tbl-note").textContent = ""; return; }
    const ux = unitFor(p, "x"), uyOf = (c) => unitFor(p, p.axis.get(c.uid) || "y");
    const shared = vis.every((c) => c.length === vis[0].length && c.x.every((v, i) => v === vis[0].x[i]));
    const N = Math.max(...vis.map((c) => c.length)), LIM = 3000;
    const head = shared ? [`${vis[0].xq || "x"} [${ux[0]}]`, ...vis.map((c) => `${c.name} [${uyOf(c)[0]}]`)]
      : vis.flatMap((c) => [`${c.name} · ${c.xq || "x"} [${ux[0]}]`, `${c.name} [${uyOf(c)[0]}]`]);
    const rows = [];
    for (let i = 0; i < Math.min(N, LIM); i++) {
      const cells = shared ? [vis[0].x[i] / ux[1], ...vis.map((c) => c.y[i] / uyOf(c)[1])]
        : vis.flatMap((c) => (i < c.length ? [c.x[i] / ux[1], c.y[i] / uyOf(c)[1]] : [NaN, NaN]));
      rows.push(`<tr><td>${i + 1}</td>${cells.map((v) => `<td>${Number.isFinite(v) ? fmtNum(v) : ""}</td>`).join("")}</tr>`);
    }
    host.innerHTML = `<table class="grid"><thead><tr><th>#</th>${head.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`;
    $("#tbl-note").textContent = ` · ${vis.length} curve(s) · ${N} rows${N > LIM ? ` (showing first ${LIM}; export CSV for all)` : ""}`;
  }

  // ------------------------------------------------------------ export
  function download(name, data, type) {
    const a = document.createElement("a");
    a.href = data instanceof Blob ? URL.createObjectURL(data) : data.startsWith("data:") ? data : URL.createObjectURL(new Blob([data], { type }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }
  const safe = (s) => (s || "BinView").replace(/[^\w.-]+/g, "_");
  function pagePNG(pg = page(), scale = 2) {
    const W = pg.host.clientWidth || 1200, H = pg.host.clientHeight || 700, cv = document.createElement("canvas");
    cv.width = W * scale; cv.height = H * scale;
    const g = cv.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, cv.width, cv.height);
    const base = pg.host.getBoundingClientRect();
    for (const p of pg.panels) { const r = p.host.getBoundingClientRect(); p.plot.draw({ canvas: cv, w: r.width || W, h: r.height || H, scale, ox: r.left - base.left, oy: r.top - base.top }); }
    return cv.toDataURL("image/png");
  }
  /** Draw a page at any size off-screen (CSS px × scale), independent of the window: used for report images. */
  function renderPageAt(pg, W, H, scale = 3) {
    const [r, c] = LAYOUTS[pg.layout] || [1, 1], pad = 4, gap = 8, cv = document.createElement("canvas");
    cv.width = Math.round(W * scale); cv.height = Math.round(H * scale);
    const g = cv.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, cv.width, cv.height);
    const cw = (W - 2 * pad - (c - 1) * gap) / c, ch = (H - 2 * pad - (r - 1) * gap) / r;
    pg.panels.forEach((p, i) => p.plot.draw({ canvas: cv, w: cw, h: ch, scale, ox: pad + (i % c) * (cw + gap), oy: pad + Math.floor(i / c) * (ch + gap) }));
    return cv;
  }
  function exportCSV() {
    const p = panel(), cs = selected().length ? selected() : p.curves.filter((c) => p.visible.get(c.uid) !== false);
    if (!cs.length) return status("Nothing to export", "err");
    download(`${safe(p.title)}.csv`, BV.toCSV(cs, (c) => ({ x: unitFor(p, "x"), y: unitFor(p, p.axis.get(c.uid) || "y") })), "text/csv");
    status(`Exported ${cs.length} curve(s) to CSV in the displayed units`);
  }
  async function importCSV(files) {
    if (S.view !== "page") showPage(S.cur);
    for (const f of files) { try { for (const c of BV.fromCSV(await f.text(), `csv:${f.name}`)) addCurve(c); } catch (e) { status(`${f.name}: ${e.message}`, "err"); } }
    $("#empty").hidden = true; renderCurves(); refreshPlot();
  }

  // ---------------------------------------------------------- session
  /** the active 3D view as a recipe: result, look, range, camera and parts (by ID) */
  function d3Setup() {
    const vp = d3vp(), r = d3cur(); if (!vp || !r || !vp.view || !vp.view.model) return null;
    const v = vp.view, d = r.d, res = d3Res(r), parts = { hidden: [], opacity: {}, color: {} };
    d.parts.forEach((p, i) => {
      if (!v.partVis[i]) parts.hidden.push(p.id);
      const a = v.partOpacity(i); if (a < 0.995) parts.opacity[p.id] = +a.toFixed(3);
      const c = v.partRGB(i), c0 = BVD3View.partColor(i); if (c.some((x, k) => x !== c0[k])) parts.color[p.id] = c;
    });
    return { run: vp.label, kind: d.kind || "lsdyna", key: res.key, label: res.label, layer: D3S.layer, system: r.system, state: vp.s, stateKind: d.stateKind || "time",
      time: d.states.length ? d.times[vp.s] * U.toSI(r.system, U.D.time) : 0,
      look: { cmap: D3S.cmap, custom: D3S.custom, reverse: D3S.reverse, levels: D3S.levels, below: D3S.below, above: D3S.above, fmt: D3S.fmt, dec: D3S.dec, bg: D3S.bg, bgc: D3S.bgc, scale: D3S.scale, edges: v.edges },
      rangeMode: D3S.rangeMode, range: D3S.range, camera: v.getCamera(), parts };
  }
  function sessionObject() {
    const ser = (c) => ({ name: c.name, x: [...c.x], y: [...c.y], t: c.t ? [...c.t] : null, xdim: c.xdim, ydim: c.ydim, xq: c.xq, yq: c.yq, source: c.source, history: c.history, recipe: c.recipe || null });
    return { app: "BinView", version: 2, saved: new Date().toISOString(), settings: S.settings, project: S.project, systems: Object.fromEntries([...S.runs, ...S.d3].filter(([, r]) => r.system).map(([l, r]) => [l, r.system])), d3: d3Setup(), notes: $("#out").textContent,
      pages: S.pages.map((pg) => ({ title: pg.title, layout: pg.layout, active: pg.active, panels: pg.panels.map((p) => ({
        title: p.title, unitSel: p.unitSel, labels: p.plot.labels, view: p.plot.view, legendPos: p.plot.legendPos, legend: p.plot.legend, grid: p.plot.grid, timeColor: p.plot.timeColor, notes: p.plot.notes,
        curves: p.curves.map((c) => ({ ...ser(c), color: p.colors.get(c.uid), visible: p.visible.get(c.uid) !== false, axis: p.axis.get(c.uid), style: p.styles.get(c.uid) || null })) })) })) };
  }
  function saveSession() {
    const sess = sessionObject();
    download(`${safe(S.project.title || page().title)}.bvsession.json`, JSON.stringify(sess), "application/json");
    status("Session saved – reopen it with Open → Open session (binout files are not included; curves are)");
  }
  const storedCurve = (cd) => {
    const c = new BV.Curve(cd.x, cd.y, { name: cd.name, t: cd.t, xdim: cd.xdim, ydim: cd.ydim, xq: cd.xq, yq: cd.yq, source: cd.source, history: cd.history, axis: cd.axis });
    c.recipe = (cd.recipe === undefined ? legacyRecipe(cd) : cd.recipe); return c;
  };
  /** build the pages of a session; makeCurve(cd, where) returns the curve to show (or null to leave it out) */
  async function buildSessionPages(s, makeCurve = storedCurve) {
    for (const pd of s.pages) {
      const pg = newPage(pd.title); setLayout(pd.layout || "1");
      for (const [j, qd] of pd.panels.entries()) {
        const p = pg.panels[j]; if (!p) continue;
        p.title = qd.title; p.unitSel = qd.unitSel || {};
        Object.assign(p.plot, { labels: qd.labels || { x: null, y: null, y2: null }, view: qd.view, legendPos: qd.legendPos, legend: qd.legend !== false, grid: qd.grid !== false, timeColor: !!qd.timeColor, notes: qd.notes || [] });
        for (const cd of qd.curves) {
          const c = await makeCurve(cd, `${pd.title}${pd.panels.length > 1 ? ` · ${qd.title}` : ""}`); if (!c) continue;
          addCurve(c, p); p.colors.set(c.uid, cd.color); p.visible.set(c.uid, cd.visible); if (cd.style) p.styles.set(c.uid, cd.style);
          if (cd.axis) p.axis.set(c.uid, cd.axis);
        }
        refreshPlot(p, false);
      }
      pg.active = Math.min(pd.active || 0, pg.panels.length - 1);
    }
  }
  async function loadSession(file) {
    try {
      const s = JSON.parse(await file.text()); if (s.app !== "BinView") throw new Error("not a BinView session");
      S.pages.forEach((pg) => pg.host.remove()); S.pages = [];
      await buildSessionPages(s);
      if (s.project) { Object.assign(S.project, s.project); saveProject(); }
      if (s.notes) $("#out").textContent = s.notes;
      $("#empty").hidden = true; showPage(0); status(`Session ${file.name} restored: ${s.pages.length} page(s)`);
    } catch (e) { status(`${file.name}: ${e.message}`, "err"); }
  }

  // --------------------------------------------------- project/report
  const PROJ_KEY = "bv.project";
  S.project = { title: "", subtitle: "LS-DYNA crash results", author: "", customer: null, supplier: null, ...store.get(PROJ_KEY, {}) };
  function saveProject() {
    if (!store.set(PROJ_KEY, S.project)) store.set(PROJ_KEY, { ...S.project, customer: null, supplier: null });
    renderProjectChip();
  }
  function renderProjectChip() {
    const pr = S.project, lg = (l) => (l && l.data ? `<img src="${l.data}" alt="">` : "");
    $("#projchip").innerHTML = pr.title || pr.customer || pr.supplier ? `${lg(pr.supplier)}<span>${escapeHtml(pr.title || "Project")}</span>${lg(pr.customer)}` : `<span class="muted">＋ Project title &amp; logos</span>`;
    S.pages.forEach((pg) => pg.panels.forEach((p) => p.plot.draw())); if (typeof D3S !== "undefined") D3S.vps.forEach((vp) => vp.view && vp.view.render());
  }
  const readAsDataURL = (f) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
  async function shrinkLogo(f) {
    const url = await readAsDataURL(f); if (/svg/.test(f.type)) return url;
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, 480 / Math.max(img.width, img.height)), cv = document.createElement("canvas");
    cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k); cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
    return cv.toDataURL("image/png");
  }
  function openReport() {
    const pr = S.project;
    $("#rp-title").value = pr.title; $("#rp-sub").value = pr.subtitle || ""; $("#rp-author").value = pr.author;
    for (const k of ["customer", "supplier"]) $(`#rp-${k}-prev`).innerHTML = pr[k] && pr[k].data ? `<img src="${pr[k].data}" alt=""><button class="btn sm" data-clear="${k}">Remove</button>` : `<span class="muted">none</span>`;
    $$("#v-report [data-clear]").forEach((b) => (b.onclick = () => { readReportForm(); S.project[b.dataset.clear] = null; saveProject(); openReport(); }));
    $("#rp-logoson").checked = S.settings.logosOn !== false;
    const t = S.template;
    $("#rp-tpl").innerHTML = t ? `<b>${escapeHtml(t.name)}</b> <span class="muted">· ${t.aspect.toFixed(2)}:1 · ${escapeHtml(t.fonts.major || "?")} · ${t.pics.length} graphic(s)</span>
      <div class="swrow">${["dk1", "lt1", "dk2", "lt2", "accent1", "accent2", "accent3", "accent4", "accent5", "accent6"].map((k) => t.colors[k] ? `<span title="${k} ${t.colors[k]}" style="background:${t.colors[k]}"></span>` : "").join("")}</div>
      <div class="muted" style="margin:4px 0">PowerPoint export keeps this file's slide size, masters, layouts, theme and graphics unchanged; its example slides are replaced by the report.</div>
      <button class="btn sm" id="rp-tpl-clear">Remove template</button>` : `<span class="muted">No template – BinView colours (16:9 built-in template for PowerPoint). Load a .pptx/.potx for your company look.</span>`;
    if (t) $("#rp-tpl-clear").onclick = () => { readReportForm(); S.template = null; S.templateBuf = null; openReport(); };
    renderAttachments();
    $("#rp-info").textContent = "";
    renderSlides();
    clearTimeout(S.rpTimer); S.rpTimer = setTimeout(previewReport, 30);
  }
  // slide list: one thumbnail per slide, in the order the report builds them; pages can be left out
  S.rpOff = new Set(); S.rpSel = 0;
  function renderSlides() {
    const t = S.template, band = (t && (t.colors.accent1 || t.colors.dk2)) || "#1f3a5f", pr = S.project;
    const slides = $("#rp-slides").checked, items = [];
    items.push({ label: "Title", box: `<div class="rth-title" style="background:${band}"><b>${escapeHtml(pr.title || "Report title")}</b><small>${escapeHtml(pr.subtitle || "")}</small></div>` });
    if ($("#rp-checks").checked && S.runs.size) items.push({ label: "Model checks", box: `<div class="rth-text"><i>Model checks</i></div>` });
    S.pages.forEach((pg, i) => {
      let img = "";
      try { img = renderPageAt(pg, 320, 180, 1.5).toDataURL("image/png"); } catch (e) { /* empty page */ }
      items.push({ page: i, label: pg.title, box: `<div class="rth-head">${escapeHtml(pg.title)}</div>${img ? `<img src="${img}" alt="">` : ""}` });
    });
    S.attachments.forEach((a) => items.push({ label: a.title, box: `<div class="rth-text"><i>${escapeHtml(a.kind.toUpperCase())}</i>${escapeHtml(a.title)}</div>` }));
    if ($("#rp-notes").checked && $("#out").textContent.trim()) items.push({ label: "Measurements", box: `<div class="rth-text"><i>Measurements</i></div>` });
    if (slides && S.pages.some((pg) => pg.panels.some((p) => p.curves.length))) items.push({ label: "Curve summary", box: `<div class="rth-text"><i>Curve summary</i></div>` });
    let n = 0;
    $("#rp-pages").innerHTML = items.map((it) => {
      const off = it.page != null && S.rpOff.has(it.page), k = off ? -1 : n++;
      return `<div class="rth${off ? " off" : ""}${k === S.rpSel ? " on" : ""}" data-k="${k}" data-title="${escapeHtml(it.label)}">
        <span class="rn">${off ? "" : k + 1}</span><div class="rbox">${it.box}</div>
        <label class="rlab">${it.page != null ? `<input type="checkbox" data-page="${it.page}"${off ? "" : " checked"}>` : ""}<span>${escapeHtml(it.label)}</span></label></div>`;
    }).join("");
    $("#rp-count").textContent = `${n}`;
    $$("#rp-pages .rth").forEach((el) => (el.onclick = (e) => {
      if (e.target.closest("label")) return;
      const k = +el.dataset.k; if (k < 0) return;
      S.rpSel = k; $$("#rp-pages .rth").forEach((x) => x.classList.toggle("on", x === el));
      $("#rp-frame").contentWindow.postMessage({ bvSlide: k, title: el.dataset.title }, "*");
    }));
    $$("#rp-pages input[data-page]").forEach((cb) => (cb.onchange = () => {
      const i = +cb.dataset.page; if (cb.checked) S.rpOff.delete(i); else S.rpOff.add(i);
      renderSlides(); clearTimeout(S.rpTimer); S.rpTimer = setTimeout(previewReport, 30);
    }));
  }
  // lets a click on a thumbnail scroll the preview to that slide (preview only, not in saved reports)
  const RP_NAV = `<script>addEventListener("message",function(e){var d=e.data||{};if(d.bvSlide==null)return;var s=document.querySelectorAll(".slide"),el=s.length?s[d.bvSlide]:null;`
    + `if(!el){el=[].slice.call(document.querySelectorAll("h1,h2")).filter(function(h){return h.textContent.trim()===d.title})[0]}if(el)el.scrollIntoView({behavior:"smooth",block:"start"})})<\/script>`;
  function renderAttachments() {
    $("#rp-att").innerHTML = S.attachments.length ? S.attachments.map((a, i) => `<div class="att-row"><span class="kind ${a.kind}">${a.kind.toUpperCase()}</span>
      <input value="${escapeHtml(a.title)}" data-i="${i}" class="att-title"><button class="btn sm" data-up="${i}" title="Move up">↑</button><button class="btn sm danger" data-del="${i}">✕</button>
      <input value="${escapeHtml(a.caption || "")}" data-i="${i}" class="att-cap cap" placeholder="caption (optional)"></div>`).join("")
      : `<span class="muted">LS-PrePost / d3plot animations exported as HTML, GIF or MP4, or images – embedded into the single report file.</span>`;
    $$(".att-title").forEach((el) => (el.oninput = () => (S.attachments[+el.dataset.i].title = el.value)));
    $$(".att-cap").forEach((el) => (el.oninput = () => (S.attachments[+el.dataset.i].caption = el.value)));
    $$("#rp-att [data-del]").forEach((b) => (b.onclick = () => { S.attachments.splice(+b.dataset.del, 1); renderAttachments(); }));
    $$("#rp-att [data-up]").forEach((b) => (b.onclick = () => { const i = +b.dataset.up; if (i > 0) { [S.attachments[i - 1], S.attachments[i]] = [S.attachments[i], S.attachments[i - 1]]; renderAttachments(); } }));
  }
  async function addAttachments(files) {
    for (const f of files) {
      const ext = f.name.split(".").pop().toLowerCase(), title = f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
      try {
        if (ext === "html" || ext === "htm") {
          const text = await f.text();
          if (/<(script|img|link|video|iframe)[^>]+(src|href)=["'](?!data:|https?:|#|javascript:)[^"']+["']/i.test(text)) status(`${f.name} links to other local files; only what is inside the HTML can be embedded`, "err");
          S.attachments.push({ kind: "html", title, data: text, name: f.name });
        } else if (["mp4", "webm", "ogg", "mov"].includes(ext)) S.attachments.push({ kind: "video", title, data: await readAsDataURL(f), name: f.name });
        else if (["gif", "png", "jpg", "jpeg", "svg", "webp", "bmp"].includes(ext)) S.attachments.push({ kind: "image", title, data: await readAsDataURL(f), name: f.name });
        else status(`${f.name}: unsupported attachment type`, "err");
      } catch (e) { status(`${f.name}: ${e.message}`, "err"); }
    }
    renderAttachments();
  }
  function curveRows(p) {
    return p.curves.filter((c) => p.visible.get(c.uid) !== false).map((c) => {
      const uy = unitFor(p, p.axis.get(c.uid) || "y"), ux = unitFor(p, "x"), s = BV.stats(c);
      return { name: c.name, color: p.colors.get(c.uid), unit: uy[0], max: `${fmtNum(s.max[0] / uy[1])} @ ${fmtNum(s.max[1] / ux[1])} ${ux[0]}`,
        min: fmtNum(s.min[0] / uy[1]), final: fmtNum(s.final / uy[1]), ops: c.history.join(" → ") || "raw" };
    });
  }
  function nowString() {
    const d = new Date(), tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    return `${d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })} ${d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}${tz ? ` (${tz})` : ""}`;
  }
  function readReportForm() {
    S.project.title = $("#rp-title").value.trim(); S.project.subtitle = $("#rp-sub").value.trim(); S.project.author = $("#rp-author").value.trim();
    saveProject();
    return { pages: S.pages.map((_, i) => i).filter((i) => !S.rpOff.has(i)), layout: $('input[name="rp-layout"]:checked').value,
      checks: $("#rp-checks").checked, notes: $("#rp-notes").checked, hideSupplier: $("#rp-hidesup").checked };
  }
  function buildReport(opts = {}) {
    const cur = S.cur, view = S.view;
    $("#v-plot").hidden = false;                       // pages must be laid out to render at their real size
    const pages = (opts.pages ?? S.pages.map((_, i) => i)).map((i) => {
      S.pages.forEach((p, k) => (p.host.style.display = k === i ? "" : "none"));
      const pg = S.pages[i]; pg.panels.forEach((p) => p.plot.draw());
      return { title: pg.title, img: pagePNG(pg, 2), rows: pg.panels.flatMap(curveRows) };
    });
    S.pages.forEach((p, k) => (p.host.style.display = k === cur ? "" : "none"));
    $("#v-plot").hidden = view !== "page";
    const runs = [...S.runs].map(([label, r]) => ({ label, system: U.SYSTEMS.find((s) => s.key === r.system).label, files: r.b.files.map((f) => f.name).join(", "), cards: r.cards }));
    return BVReport.render({
      layout: opts.layout || "doc", template: S.template, project: S.project, generated: nowString(), pages, runs,
      notes: $("#out").textContent.trim(), attachments: S.attachments,
      include: { checks: opts.checks !== false, notes: opts.notes !== false, hideSupplierOnSlides: !!opts.hideSupplier },
      runsLine: runs.length ? `Runs: ${runs.map((r) => r.label).join(", ")}` : "",
    });
  }
  function previewReport() {
    const html = buildReport(readReportForm());
    $("#rp-frame").srcdoc = html.includes("</body>") ? html.replace(/<\/body>(?![\s\S]*<\/body>)/, RP_NAV + "</body>") : html + RP_NAV;
    $("#rp-info").textContent = ` · ${(html.length / 1048576).toFixed(1)} MB`;
    return html;
  }
  function stamp() { const d = new Date(), pad = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`; }
  function generateReport() {
    const o = readReportForm(), html = buildReport(o);
    download(`${safe(S.project.title)}_report_${stamp()}.html`, html, "text/html");
    $("#rp-frame").srcdoc = html;
    status(`Report saved (${(html.length / 1048576).toFixed(1)} MB): ${o.pages.length} page(s), ${S.attachments.length} attachment(s)${S.template ? `, template ${S.template.name}` : ""}`);
  }

  async function generatePPTX() {
    const o = readReportForm();
    if (typeof CompressionStream === "undefined") return status("This browser cannot write .pptx files (no CompressionStream); use a current Chrome, Edge, Firefox or Safari", "err");
    busy(true, "Building PowerPoint…", 0.2);
    try {
      const res = await pptxBuild(o);
      download(`${safe(S.project.title)}_report_${stamp()}.pptx`, res.blob);
      const [w, h] = res.size;
      status(`PowerPoint saved (${(res.blob.size / 1048576).toFixed(1)} MB): ${res.slides} slides, ${(w / 914400).toFixed(2)}″ × ${(h / 914400).toFixed(2)}″, `
        + `${S.templateBuf ? `template ${S.template.name} kept (${res.copied} parts copied unchanged)` : "BinView default template"}; layouts “${res.layouts.title}” / “${res.layouts.content}”`);
      $("#rp-info").textContent = ` · PowerPoint: ${res.slides} slides`;
      return res;
    } catch (e) { status(`PowerPoint export failed: ${e.message}`, "err"); console.error(e); }
    finally { busy(false); }
  }
  /** the PowerPoint of the current pages and runs (o: pages, checks, notes, hideSupplier) */
  async function pptxBuild(o) {
      const runs = [...S.runs].map(([label, r]) => ({ label, system: U.SYSTEMS.find((s) => s.key === r.system).label, files: r.b.files.map((f) => f.name).join(", "), cards: r.cards }));
      return BVPptx.build({
        template: S.templateBuf || null, project: S.project, generated: nowString(), dateISO: new Date().toISOString(),
        pages: o.pages.map((i) => ({ index: i, title: S.pages[i].title, rows: S.pages[i].panels.flatMap(curveRows) })),
        renderPage: async (i, aspect) => {
          const W = 1100, cv = renderPageAt(S.pages[i], W, W / aspect, 3);
          return new Uint8Array(await (await new Promise((r) => cv.toBlob(r, "image/png"))).arrayBuffer());
        },
        runs, notes: $("#out").textContent.trim(), attachments: S.attachments,
        include: { checks: o.checks, notes: o.notes, hideSupplierOnSlides: o.hideSupplier },
        runsLine: runs.length ? `Runs: ${runs.map((r) => r.label).join(", ")}` : "",
      });
  }

  // -------------------------------------------------------------- batch
  // Replay a session on many runs: every curve is rebuilt from its recipe on each run, then pages, curves and
  // reports are written per run, plus a summary across runs and comparison pages that overlay the runs.
  // The engine is UI-free apart from building pages, so the command-line runner drives the same function.

  /** output to a folder chosen by the user (File System Access API) */
  class DirSink {
    constructor(dir) { this.dir = dir; this.n = 0; }
    async write(path, data) {
      const parts = path.split("/"); let d = this.dir;
      for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p, { create: true });
      const fh = await d.getFileHandle(parts[parts.length - 1], { create: true }), w = await fh.createWritable();
      await w.write(data); await w.close(); this.n++;
    }
  }
  /** output collected in one zip */
  class ZipSink {
    constructor() { this.z = new BVPptx.ZipWriter(); this.n = 0; }
    async write(path, data) {
      const u8 = typeof data === "string" ? data : data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
      await this.z.add(path, u8, !/\.(png|pptx|zip)$/i.test(path)); this.n++;
    }
    blob() { return new Blob([this.z.blob()], { type: "application/zip" }); }
  }
  const pngBlob = (cv) => new Promise((r) => cv.toBlob(r, "image/png"));
  /** "RunA: NODOUT 12" → "NODOUT 12": names saved with a run prefix lose it in batch output */
  function batchName(name, r) {
    const runs = new Set(); const walk = (q) => { if (!q) return; if (q.k === "read" || q.k === "d3h") runs.add(q.run); if (q.k === "op") q.of.forEach(walk); }; walk(r);
    let n = name; for (const lab of runs) n = n.split(`${lab}: `).join(""); return n;
  }
  /** a folder of runs → [{ label, th, d3 }]: per sub-folder, the time history (binout family or Radioss T01)
   * and the 3D results (d3plot family, Radioss animation files, or an OP2 with its decks) of each job */
  const isTHName = (n) => /^binout\d*$/i.test(n) || BVRadTH.isName(n);
  const is3DName = (n) => BVD3.isD3plotName(n) || BVRad.isAnimName(n) || BVOP2.isOP2Name(n);
  function batchGroups(files) {
    const dirOf = (f) => { const rel = f.webkitRelativePath || f._rel || ""; return rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : ""; };
    const dirs = new Map();
    for (const f of files) {
      if (!isTHName(f.name) && !is3DName(f.name) && !BVBDF.isDeckName(f.name)) continue;
      const d = dirOf(f); if (!dirs.has(d)) dirs.set(d, []); dirs.get(d).push(f);
    }
    const out = [];
    for (const [dir, fs] of dirs) {
      const base = dir ? dir.split("/").pop() : "", th = [];
      const bin = fs.filter((f) => /^binout\d*$/i.test(f.name)); if (bin.length) th.push(["binout", bin]);
      const tg = new Map(); for (const f of fs.filter((f) => BVRadTH.isName(f.name))) { const k = BVRadTH.prefix(f.name) || "T01"; if (!tg.has(k)) tg.set(k, []); tg.get(k).push(f); }
      th.push(...tg);
      const d3 = fs.some((f) => is3DName(f.name)) ? d3groups(fs.filter((f) => is3DName(f.name) || BVBDF.isDeckName(f.name))) : [];
      const runs = th.map(([key, l]) => ({ key, th: l, d3: null }));
      for (const [key, l] of d3) {
        // the same job name (Radioss jobT01 + jobA001 …), or the only time history and the only 3D set of the folder
        const m = runs.find((r) => !r.d3 && r.key === key) || (th.length === 1 && d3.length === 1 ? runs[0] : null);
        if (m) m.d3 = l; else runs.push({ key, th: null, d3: l });
      }
      for (const r of runs) out.push({ label: runs.length === 1 ? base || r.key : base ? `${base} · ${r.key}` : r.key, th: r.th, d3: r.d3 });
    }
    const seen = new Map(); for (const g of out) { let l = g.label, k = 2; while (seen.has(l)) l = `${g.label} (${k++})`; seen.set(l, 1); g.label = l; }
    return out.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  }
  const groupKinds = (g) => [g.th && (g.th.every((f) => BVRadTH.isName(f.name)) ? "Radioss T01" : "binout"),
    g.d3 && (g.d3.some((f) => BVOP2.isOP2Name(f.name)) ? "Nastran OP2" : g.d3.every((f) => BVRad.isAnimName(f.name)) ? "Radioss animation" : "d3plot")].filter(Boolean);

  const tidy = (t) => safe(t).replace(/_+/g, "_").replace(/^_|_$/g, "");
  // ---- 3D views in batch: an offscreen view, so the D3plot tab is left alone
  async function d3Extremes(v, r, res, layer, onProgress) {
    const d = r.d, per = [];
    for (let s = 0; s < d.states.length; s++) {
      const vals = res.loc === "node" ? await d.nodeScalar(s, res.key) : await d.elemScalar(s, res.key, layer), alive = res.loc === "elem" ? await d.alive(s) : null;
      let lo = Infinity, hi = -Infinity, ilo = -1, ihi = -1;
      for (let i = 0; i < vals.length; i++) {
        const x = vals[i]; if (!Number.isFinite(x)) continue;
        if (res.loc === "elem" && (!v.partVis[v.elemPart[i]] || (alive && !alive[i]))) continue;
        if (x < lo) { lo = x; ilo = i; } if (x > hi) { hi = x; ihi = i; }
      }
      per.push({ lo, hi, ilo, ihi }); onProgress((s + 1) / d.states.length);
    }
    let a = -1, b = -1; per.forEach((q, s) => { if (q.ihi >= 0 && (b < 0 || q.hi > per[b].hi)) b = s; if (q.ilo >= 0 && (a < 0 || q.lo < per[a].lo)) a = s; });
    return { per, sMax: b, sMin: a, lo: a >= 0 ? per[a].lo : NaN, hi: b >= 0 ? per[b].hi : NaN };
  }
  /** images, animation and peak values of one run's 3D results, set up like the session's 3D view */
  async function batch3D(label, r, su, opts, sink, dir, onProgress) {
    const d = r.d, res = d.results().find((x) => x.key === su.key);
    if (!res) throw new Error(`no “${su.label}” result in the 3D files`);
    const n = d.states.length, look = su.look, nas = d.kind === "nastran", modes = d.stateKind === "mode";
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:-20000px;top:0;width:1600px;height:900px;";
    document.body.appendChild(host);
    const v = new BVD3View.D3View(host, { style: () => d3Style(look), nav: () => D3S.nav, logos: () => (S.settings.logosOn !== false ? logoImages() : []) });
    const out = { rows: [], atts: [], tiles: new Map(), files: [] };
    try {
      v.fmt = (x) => d3Fmt(x, look);
      v.setModel(d, r.mesh);
      v.setColormap(look.cmap === "custom" && look.custom ? look.custom : look.cmap, look.reverse);
      Object.assign(v, { levels: look.levels, below: look.below, above: look.above, scale: look.scale ?? 1 }); if (look.edges != null) v.edges = look.edges;
      const idx = new Map(d.parts.map((p, i) => [p.id, i]));
      v.setPartVisibleList(su.parts.hidden.map((id) => idx.get(id)).filter((i) => i != null), false);
      for (const [id, a] of Object.entries(su.parts.opacity)) if (idx.has(+id)) v.setPartOpacity([idx.get(+id)], a);
      for (const [id, c] of Object.entries(su.parts.color)) if (idx.has(+id)) v.setPartColor(idx.get(+id), c);
      if (!opts.d3fit && su.camera) v.setCamera(su.camera, true);
      const u = d3Unit(r, res), kSI = res.dim && res.dim !== "none" && res.key !== "thkp" ? U.toSI(r.system, U.D[res.dim]) : 1, tu = d3TU();
      const lopt = res.layered && res.loc === "elem" ? [...$("#d3-layer").options].find((o) => o.value === su.layer) : null, lay = lopt ? ` (${lopt.text.toLowerCase()})` : "";
      const rname = `${res.label}${lay}`, fbase = `3d_${tidy(res.label)}${lopt ? `_${tidy(su.layer)}` : ""}`, tOf = (s) => d.times[s] * U.toSI(r.system, U.D.time);
      const sLabel = (s) => (d.stateLabel ? d.stateLabel(s) : `t = ${fmtNum(tOf(s) / tu[1])} ${tu[0]}`);
      const fringe = res.loc !== "part" && n > 0;
      // peak values over all states (also used for the peak image, a range over all states and the animation)
      const needScan = fringe && !modes && (opts.d3peak || opts.summary || su.rangeMode === "all" || (opts.d3gif && !nas));
      const ext = needScan ? await d3Extremes(v, r, res, su.layer, (f) => onProgress(0.4 * f)) : null;
      const rangeFor = (auto, whole) => {
        let rg = su.rangeMode === "manual" || su.rangeMode === "lock" ? su.range && [su.range[0] / kSI, su.range[1] / kSI] : whole && ext && Number.isFinite(ext.lo) ? [ext.lo, ext.hi] : auto;
        if (!rg) rg = [0, 1];
        if (rg[1] - rg[0] < 1e-12 * (Math.abs(rg[1]) + 1)) rg = [rg[0], rg[0] + (Math.abs(rg[0]) || 1) * 1e-6];
        return rg;
      };
      const draw = async (s, whole = su.rangeMode === "all") => {
        const st = await d3LoadState(v, r, res, s, su.layer); st.apply();
        const auto = v.mode ? v.autoRange() : null; v.range = rangeFor(auto, whole);
        v.title = `${label}  ·  ${rname}`;
        v.sub = st.has ? `${sLabel(s)}   ·   state ${s + 1} / ${n}${v.mode && auto ? `   ·   min ${d3Fmt(auto[0] * u.k, look)}  max ${d3Fmt(auto[1] * u.k, look)} ${u.label}` : ""}` : "geometry only";
        return v.snapshot(1 / (window.devicePixelRatio || 1));
      };
      // which states
      const want = new Map();                                     // tag → state
      const near = (tSI) => nearestState(d.times, tSI, r.system);
      if (n) {
        if (opts.d3session) want.set("session", nas ? Math.min(su.state, n - 1) : su.kind === (d.kind || "lsdyna") && su.stateKind !== "mode" ? near(su.time) : Math.min(su.state, n - 1));
        if (opts.d3first) want.set("first", 0);
        if (opts.d3last) want.set("last", n - 1);
        if (opts.d3peak && ext && ext.sMax >= 0) want.set("peak", ext.sMax);
        for (const t of opts.d3times || []) if (!nas) want.set(`t=${+t.toPrecision(4)}${tu[0]}`, near(t * tu[1]));
        if (opts.d3all) for (let s = 0; s < n; s++) want.set(`state${String(s + 1).padStart(3, "0")}`, s);
      } else want.set("geometry", 0);
      let k = 0;
      for (const [tg, s] of want) {
        const cv = await draw(s), fname = `${fbase}_${tidy(tg)}.png`;
        await sink.write(`${dir}/${fname}`, await pngBlob(cv)); out.files.push(fname);
        const cap = n ? `${tg === "peak" ? "Peak – " : tg === "session" ? "" : tg === "last" ? "Last state – " : tg === "first" ? "First state – " : ""}${sLabel(s)}` : "geometry only";
        if (opts.html || opts.pptx) out.atts.push({ kind: "image", title: `${label} – ${rname}`, caption: cap, data: cv.toDataURL("image/png"), name: fname });
        if (!tg.startsWith("state")) { const t = document.createElement("canvas"); t.width = 1200; t.height = 675; t.getContext("2d").drawImage(cv, 0, 0, 1200, 675); out.tiles.set(tg, { cv: t, cap }); }
        onProgress(0.4 + (0.4 * ++k) / want.size);
      }
      // animation: crash runs through their states, a mode shape swinging; load cases are not animated
      if (opts.d3gif && n && !(nas && !modes)) {
        host.style.width = "960px"; host.style.height = "540px";
        const frames = [], grab = (cv) => { const c = document.createElement("canvas"); c.width = 960; c.height = 540; const g = c.getContext("2d"); g.drawImage(cv, 0, 0, 960, 540); frames.push({ data: g.getImageData(0, 0, 960, 540).data, width: 960, height: 540 }); };
        let delay = 10;
        if (modes) {
          const s0 = want.get("session") ?? 0, sc = look.scale ?? 1; await draw(s0, false); delay = 5;
          for (let i = 0; i < 24; i++) { v.scale = sc * Math.sin((2 * Math.PI * i) / 24); grab(v.snapshot(1 / (window.devicePixelRatio || 1))); }
          v.scale = sc;
        } else {
          const step = Math.max(1, Math.ceil(n / (opts.d3frames || 60)));
          for (let s = 0; s < n; s += step) { grab(await draw(s, true)); onProgress(0.8 + (0.15 * s) / n); }
          if ((n - 1) % step) grab(await draw(n - 1, true));
        }
        const gif = BVGif.encode(frames, { delay }), fname = `${fbase}.gif`;
        await sink.write(`${dir}/${fname}`, gif); out.files.push(fname);
        host.style.width = "1600px"; host.style.height = "900px";
      }
      // peak values (display units)
      if (opts.summary && modes) d.states.forEach((st, s2) => { if (st.freq != null) out.rows.push({ run: label, page: "3D", curve: "Normal modes", quantity: `frequency · mode ${st.value}`, value: st.freq, unit: "Hz" }); });
      if (opts.summary && ext) {
        const where = (i) => res.loc === "node" ? `node ${d.nodeIds[i]}` : (() => { const e = d.elemInfo(i); return e ? `${e.type} ${e.id}` : ""; })();
        const part = (i) => { if (res.loc !== "elem") return ""; const e = d.elemInfo(i); return e && e.part ? `${e.part.id}${e.part.title ? ` ${e.part.title}` : ""}` : ""; };
        const put = (q, val, unit) => out.rows.push({ run: label, page: "3D", curve: rname, quantity: q, value: val, unit });
        for (const [nm, sx, key, ikey] of [["max", ext.sMax, "hi", "ihi"], ["min", ext.sMin, "lo", "ilo"]]) {
          if (sx < 0 || (nm === "min" && !(ext.lo < 0))) continue;      // a minimum only for results that go negative
          const q = ext.per[sx];
          put(`peak ${nm}`, q[key] * u.k, u.label);
          if (nas) put(`peak ${nm} in`, sLabel(sx), ""); else put(`time of peak ${nm}`, tOf(sx) / tu[1], tu[0]);
          put(`peak ${nm} at`, where(q[ikey]), ""); if (res.loc === "elem") put(`peak ${nm} part`, part(q[ikey]), "");
        }
        if (nas) ext.per.forEach((q, s2) => { if (q.ihi >= 0) put(`max · ${sLabel(s2)}`, q.hi * u.k, u.label); });
        if (!nas) { const q = ext.per[n - 1]; if (q && q.ihi >= 0) put("max at last state", q.hi * u.k, u.label); }
      }
      return out;
    } finally {
      try { v._ro && v._ro.disconnect(); const x = v.gl && v.gl.getExtension("WEBGL_lose_context"); if (x) x.loseContext(); } catch {}
      host.remove();
    }
  }
  /** tiles of every run side by side */
  function montage(tiles) {
    const nC = Math.min(3, tiles.length), nR = Math.ceil(tiles.length / nC), W = 1200, H = 675, out = document.createElement("canvas");
    out.width = nC * W; out.height = nR * H; const g = out.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, out.width, out.height);
    tiles.forEach((t, i) => g.drawImage(t.cv, (i % nC) * W, Math.floor(i / nC) * H));
    return out;
  }

  /**
   * session: a session object (sessionObject() or a parsed .bvsession.json)
   * groups: [[label, files]] runs; opts: { match: "id"|"name", system, png, csv, html, pptx, layout, summary, compare }
   * sink: { write(path, string|Blob|Uint8Array) }; progress(fraction, text); returns { runs, missing, files }
   */
  async function runBatch(session, groups, opts, sink, progress = () => {}) {
    const sysInfo = U.SYSTEMS.find((q) => q.key === opts.system);
    if (!sysInfo) throw new Error(`unknown unit system "${opts.system}" – use one of ${U.SYSTEMS.map((q) => q.key).join(", ")}`);
    const saved = { pages: S.pages, cur: S.cur, runs: S.runs, d3: S.d3, atts: S.attachments, project: { ...S.project }, view: S.view, sel: S.sel };
    // [label, files] pairs (older callers) → { label, th, d3 }
    groups = groups.map((g) => (Array.isArray(g) ? { label: g[0], th: g[1].filter((f) => isTHName(f.name)), d3: g[1].filter((f) => !isTHName(f.name)) } : g))
      .map((g) => ({ ...g, th: g.th && g.th.length ? g.th : null, d3: g.d3 && g.d3.length ? g.d3 : null }));
    const su = opts.d3 !== false ? session.d3 : null;
    const needsD3 = !!su || session.pages.some((pd) => pd.panels.some((qd) => qd.curves.some((cd) => { const w = (q) => q && (q.k === "d3h" || (q.k === "op" && q.of.some(w))); return w(cd.recipe); })));
    const tiles = new Map(), cmpAtts = [];
    const title = session.project && session.project.title ? session.project.title : saved.project.title || "Batch";
    const log = [`BinView batch · ${nowString()}`, `Session: ${title} · ${session.pages.length} page(s)${su ? ` · 3D view: ${su.label}` : ""}`, `Entity matching: ${opts.match === "name" ? "by name, else by ID" : "by ID"} · model units: ${sysInfo.label}`, ""];
    const rows = [], compare = new Map(), meta = new Map(), done = [], missingAll = [];
    const fixedOnce = new Set();
    const tag = (i, t) => `${String(i + 1).padStart(2, "0")}_${safe(t)}`;
    saved.pages.forEach((pg) => (pg.host.style.display = "none"));
    if (S.view !== "page") showView("page");
    try {
      for (const [gi, grp] of groups.entries()) {
        const label = grp.label, f0 = gi / groups.length, step = 1 / groups.length;
        progress(f0, `${label}: reading`);
        let run = null, model = null; const bad = [];
        if (grp.th) try {
          const th = grp.th.every((f) => BVRadTH.isName(f.name));
          const b = await (th ? BVRadTH.RadTH : BV.Binout).open(grp.th);
          run = { b, system: opts.system, cards: [], parts: new Map() };
        } catch (e) { bad.push(`time history: ${e.message}`); }
        if (grp.d3 && needsD3) try { model = { ...(await loadModel(grp.d3, (f) => progress(f0 + 0.1 * f * step, `${label}: reading 3D results`))), system: opts.system }; }
          catch (e) { bad.push(`3D results: ${e.message}`); }
        const files = [...(grp.th || []), ...(grp.d3 || [])];
        if (!run && !model) {
          const why = bad.join("; ") || (grp.d3 ? "only 3D results, and the session has no 3D view or 3D history curves" : "no result files");
          log.push(`${label}: could not be opened – ${why}`, ""); missingAll.push({ run: label, what: "(run)", why }); continue;
        }
        if (run && run.b.branches().includes("matsum")) try { run.parts = await run.b.entityNames("matsum"); } catch {}
        S.runs = run ? new Map([[label, run]]) : new Map();
        S.d3 = model ? new Map([[label, model]]) : new Map();
        if (run) await runInsights(label);
        S.pages = [];
        const missing = [];
        progress(f0 + 0.2 * step, `${label}: rebuilding ${session.pages.length} page(s)`);
        await buildSessionPages(session, async (cd, where) => {
          const r = (cd.recipe === undefined ? legacyRecipe(cd) : cd.recipe);
          if (!usesRun(r)) return storedCurve(cd);              // CSV / test data: the same in every run
          try { const c = await evalRecipe(r, label, opts.match); c.name = batchName(cd.name, r); return c; }
          catch (e) { missing.push(`${where} – ${cd.name}: ${e.message}`); missingAll.push({ run: label, what: `${where} – ${cd.name}`, why: e.message }); return null; }
        });
        const dir = safe(label);
        // per-run outputs (pages with curves; an empty page left in the session is skipped)
        const hasCurves = (pg) => pg.panels.some((p) => p.curves.length);
        for (const [i, pg] of S.pages.entries()) {
          if (!hasCurves(pg)) continue;
          if (opts.png) await sink.write(`${dir}/${tag(i, pg.title)}.png`, await pngBlob(renderPageAt(pg, 1600, 900, 1.5)));
          if (opts.csv) for (const [j, p] of pg.panels.entries()) {
            const cs = p.curves.filter((c) => p.visible.get(c.uid) !== false); if (!cs.length) continue;
            await sink.write(`${dir}/${tag(i, pg.title)}${pg.panels.length > 1 ? `_${j + 1}` : ""}.csv`, BV.toCSV(cs, (c) => ({ x: unitFor(p, "x"), y: unitFor(p, p.axis.get(c.uid) || "y") })));
          }
        }
        // 3D view
        S.attachments = [];
        let d3files = [];
        if (su && model) {
          progress(f0 + 0.4 * step, `${label}: 3D images`);
          try {
            const o = await batch3D(label, model, su, opts, sink, dir, (f) => progress(f0 + (0.4 + 0.2 * f) * step, `${label}: 3D images`));
            rows.push(...o.rows); S.attachments = o.atts; d3files = o.files;
            for (const [tg, t] of o.tiles) { if (!tiles.has(tg)) tiles.set(tg, []); tiles.get(tg).push({ ...t, label }); }
          } catch (e) { missing.push(`3D view – ${su.label}: ${e.message}`); missingAll.push({ run: label, what: `3D view – ${su.label}`, why: e.message }); }
        } else if (su && grp.th && !grp.d3) { missing.push(`3D view – ${su.label}: no 3D results (d3plot, animation or OP2) in this run`); missingAll.push({ run: label, what: "3D view", why: "no 3D results" }); }
        for (const b of bad) missing.push(`could not read the ${b}`);
        S.project = { ...saved.project, ...(session.project || {}), title: `${title} – ${label}` };
        const all = S.pages.map((_, i) => i).filter((i) => hasCurves(S.pages[i]));
        if (opts.html) { progress(f0 + 0.6 * step, `${label}: HTML report`); await sink.write(`${dir}/${safe(label)}_report.html`, buildReport({ pages: all, layout: opts.layout, checks: true, notes: false })); }
        if (opts.pptx && typeof CompressionStream !== "undefined") { progress(f0 + 0.7 * step, `${label}: PowerPoint`); await sink.write(`${dir}/${safe(label)}_report.pptx`, (await pptxBuild({ pages: all, checks: true, notes: false, hideSupplier: false })).blob); }
        // summary rows and comparison curves
        for (const [i, pg] of S.pages.entries()) for (const [j, p] of pg.panels.entries()) {
          const key = `${i}|${j}`, pd = session.pages[i], qd = pd && pd.panels[j];
          if (!compare.has(key)) compare.set(key, { title: pd.panels.length > 1 ? `${pd.title} · ${qd.title}` : pd.title, unitSel: qd.unitSel || {}, labels: qd.labels, curves: [] });
          const cmp = compare.get(key);
          for (const c of p.curves.filter((k) => p.visible.get(k.uid) !== false)) {
            const ux = unitFor(p, "x"), uy = unitFor(p, p.axis.get(c.uid) || "y"), st = BV.stats(c), where = cmp.title;
            if (!usesRun(c.recipe)) { if (!fixedOnce.has(`${key}|${c.name}`)) { fixedOnce.add(`${key}|${c.name}`); cmp.curves.push({ c, name: c.name, axis: p.axis.get(c.uid) }); } continue; }
            const put = (q, v, u) => rows.push({ run: label, page: where, curve: c.name, quantity: q, value: v, unit: u });
            put("max", st.max[0] / uy[1], uy[0]); put(U.same(c.xdim, U.D.time) ? "time of max" : "x at max", st.max[1] / ux[1], ux[0]);
            put("min", st.min[0] / uy[1], uy[0]); put("final", st.final / uy[1], uy[0]);
            // force–displacement curves: crush metrics
            if (U.same(c.xdim, U.D.length) && U.same(c.ydim, U.D.force)) {
              const m = BV.crushMetrics(c, null), eList = U.unitsFor(U.add(c.xdim, c.ydim)), eU = eList.find((u) => u[0] === PRESETS[S.settings.preset].map.energy) || eList[0];
              put("energy absorbed", m["energy absorbed (loading)"] / eU[1], eU[0]); put("peak force", m["peak force"] / uy[1], uy[0]);
              put("mean crush force", m["mean crush force"] / uy[1], uy[0]); put("crush force efficiency", m["crush force efficiency (MCF/peak)"], "");
              put("max displacement", m["max displacement (loading)"] / ux[1], ux[0]);
            }
            const one = p.curves.filter((k) => usesRun(k.recipe)).length === 1;
            cmp.curves.push({ c, name: one ? label : `${label}: ${c.name}`, axis: p.axis.get(c.uid) });
          }
        }
        if (run) for (const cd of run.cards) rows.push({ run: label, page: "Model checks", curve: cd.title, quantity: "value", value: cd.value, unit: cd.level });
        meta.set(label, { b: { files: files.map((f) => ({ name: f.name })) }, system: opts.system, cards: run ? run.cards : [] });
        log.push(`${label}: ${files.length} file(s) (${groupKinds(grp).join(" + ")}), ${S.pages.reduce((n, pg) => n + pg.panels.reduce((m, p) => m + p.curves.length, 0), 0)} curve(s)${d3files.length ? `, ${d3files.length} 3D image(s)` : ""}` + (missing.length ? `, ${missing.length} not found:` : ""), ...missing.map((m) => `  – ${m}`), "");
        done.push(label);
        S.pages.forEach((pg) => pg.host.remove()); S.pages = [];
        S.runs = new Map(); S.d3 = new Map(); model = null;
      }
      // across runs
      if (opts.summary && rows.length) {
        const q = (v) => (typeof v === "number" ? (Number.isFinite(v) ? String(+v.toPrecision(6)) : "") : `"${String(v).replace(/"/g, '""')}"`);
        await sink.write("summary.csv", ["run,page,curve,quantity,value,unit", ...rows.map((r) => [r.run, r.page, r.curve, r.quantity, r.value, r.unit].map(q).join(","))].join("\n"));
        // wide table: one row per run, one column per curve and quantity
        const cols = [...new Set(rows.filter((r) => r.page !== "Model checks").map((r) => `${r.page} | ${r.curve} | ${r.quantity}${r.unit ? ` [${r.unit}]` : ""}`))];
        const checks = [...new Set(rows.filter((r) => r.page === "Model checks").map((r) => r.curve))];
        const wide = [["run", ...cols, ...checks.map((c) => `check: ${c}`)].map(q).join(",")];
        for (const run of done) {
          const mine = rows.filter((r) => r.run === run), v = new Map(mine.map((r) => [r.page === "Model checks" ? `check: ${r.curve}` : `${r.page} | ${r.curve} | ${r.quantity}${r.unit ? ` [${r.unit}]` : ""}`, r.value]));
          wide.push([run, ...cols.map((c) => v.get(c) ?? ""), ...checks.map((c) => v.get(`check: ${c}`) ?? "")].map((x, k) => (k === 0 ? q(x) : q(x))).join(","));
        }
        await sink.write("summary_by_run.csv", wide.join("\n"));
      }
      if (opts.compare && tiles.size && done.length > 1) {
        for (const [tg, list] of tiles) {
          const cv = montage(list), fname = `3d_${tidy(su.label)}_${tidy(tg)}.png`;
          await sink.write(`comparison/${fname}`, await pngBlob(cv));
          cmpAtts.push({ kind: "image", title: `${su.label} – ${tg === "session" ? "as in the session" : tg}`, caption: list.map((t) => `${t.label}: ${t.cap}`).join(" · "), data: cv.toDataURL("image/png"), name: fname });
        }
      }
      if (opts.compare && (compare.size || cmpAtts.length) && done.length > 1) {      // a comparison needs two runs
        progress(0.95, "Comparison pages");
        S.attachments = cmpAtts;
        S.pages = [];
        for (const cmp of compare.values()) {
          if (!cmp.curves.length) continue;
          const pg = newPage(cmp.title), p = pg.panels[0];
          p.unitSel = cmp.unitSel; if (cmp.labels) p.plot.labels = cmp.labels;
          for (const it of cmp.curves) { const k = it.c.derive(it.c.x, it.c.y, "copy", { name: it.name, t: it.c.t }); addCurve(k, p); if (it.axis) p.axis.set(k.uid, it.axis); }
          refreshPlot(p, false);
        }
        S.runs = meta;
        S.project = { ...saved.project, ...(session.project || {}), title: `${title} – comparison of ${done.length} runs` };
        const all = S.pages.map((_, i) => i);
        for (const [i, pg] of S.pages.entries()) if (opts.png || !(opts.html || opts.pptx)) await sink.write(`comparison/${tag(i, pg.title)}.png`, await pngBlob(renderPageAt(pg, 1600, 900, 1.5)));
        if (opts.html) await sink.write(`comparison/comparison_report.html`, buildReport({ pages: all, layout: opts.layout, checks: true, notes: false }));
        if (opts.pptx && typeof CompressionStream !== "undefined") await sink.write(`comparison/comparison_report.pptx`, (await pptxBuild({ pages: all, checks: true, notes: false, hideSupplier: false })).blob);
        S.pages.forEach((pg) => pg.host.remove()); S.pages = [];
      }
      const nMiss = missingAll.filter((m) => m.what !== "(run)").length;
      log.push(`${done.length} of ${groups.length} run(s) processed${done.length < groups.length ? `; ${groups.length - done.length} could not be opened` : ""}${nMiss ? `; ${nMiss} curve(s) or view(s) not found` : ""}${done.length < groups.length || nMiss ? " (details above)" : ""}.`);
      await sink.write("batch_log.txt", log.join("\n"));
      progress(1, "done");
      return { runs: done, missing: missingAll, files: sink.n, log };
    } finally {
      S.pages.forEach((pg) => pg.host.remove());
      Object.assign(S, { pages: saved.pages, runs: saved.runs, d3: saved.d3, attachments: saved.atts, sel: saved.sel }); Object.assign(S.project, saved.project);
      S.pages.forEach((pg) => (pg.host.style.display = "none"));
      if (S.pages.length) showPage(Math.min(saved.cur, S.pages.length - 1)); else newPage();
      if (saved.view !== "page") showView(saved.view);
      renderTree(); renderInsights(); renderProjectChip();
    }
  }

  // batch dialog
  const BT = { files: [], groups: [], session: null };
  function openBatch() {
    const su = d3Setup();
    $("#bt-sessinfo").textContent = `${S.pages.length} page(s), ${S.pages.reduce((n, pg) => n + pg.panels.reduce((m, p) => m + p.curves.filter((c) => usesRun(c.recipe)).length, 0), 0)} curve(s) from runs${su ? ` · 3D: ${su.label}` : ""}`;
    $("#bt-sys").innerHTML = U.SYSTEMS.map((q) => `<option value="${q.key}">${escapeHtml(q.label)}</option>`).join(""); $("#bt-sys").value = ([...S.runs.values(), ...S.d3.values()].find((r) => r.system) || { system: S.settings.defsys }).system;
    batchD3Info(su);
    $("#bt-dest-dir").disabled = typeof window.showDirectoryPicker !== "function";
    if ($("#bt-dest-dir").disabled) $("#bt-dest-zip").checked = true;
    renderBatchRuns(); $("#bt-log").textContent = ""; $("#batchdlg").showModal();
  }
  /** the 3D part of the dialog follows the session: on when it has a 3D view */
  function batchD3Info(su) {
    BT.su = su;
    $("#bt-d3info").textContent = su ? `${su.label} · from ${su.run} · ${su.rangeMode === "manual" || su.rangeMode === "lock" ? "fixed fringe range" : su.rangeMode === "all" ? "range over all states" : "range per image"}` : "none – open a d3plot, animation or OP2 and set up its view, or use a session saved with one";
    $$("#bt-d3opts input").forEach((x) => (x.disabled = !su));
    $("#bt-d3").checked = !!su; $("#bt-d3").disabled = !su;
  }
  function renderBatchRuns() {
    const g = BT.groups;
    $("#bt-runs").innerHTML = g.length ? g.map((r, i) => `<label class="chk"><input type="checkbox" data-run="${i}" checked> <b>${escapeHtml(r.label)}</b> <span class="muted">${(r.th || []).length + (r.d3 || []).length} file(s) · ${groupKinds(r).join(" + ")}</span></label>`).join("")
      : `<span class="muted">Choose a folder that holds one sub-folder per run.</span>`;
    $("#bt-run").disabled = !g.length;
  }
  async function startBatch() {
    let session = sessionObject();
    if ($("#bt-src-file").checked) {
      const f = $("#bt-sessfile").files[0]; if (!f) return ($("#bt-log").textContent = "Choose a session file, or use the current pages.");
      try { session = JSON.parse(await f.text()); if (session.app !== "BinView") throw new Error("not a BinView session"); } catch (e) { return ($("#bt-log").textContent = `${f.name}: ${e.message}`); }
    }
    const nRun = session.pages.reduce((n, pd) => n + pd.panels.reduce((m, qd) => m + qd.curves.filter((cd) => usesRun((cd.recipe === undefined ? legacyRecipe(cd) : cd.recipe))).length, 0), 0);
    const use3D = $("#bt-d3").checked && !!session.d3;
    if (!nRun && !use3D) return ($("#bt-log").textContent = "The session has no curves read from a run and no 3D view, so there is nothing to repeat. Plot the curves (or set up the 3D view) on one run first.");
    const times = $("#bt-d3times").value.split(/[,;\s]+/).filter(Boolean).map(Number);
    if (times.some((t) => !Number.isFinite(t))) return ($("#bt-log").textContent = "3D times: numbers separated by commas, in the time unit shown.");
    const groups = BT.groups.filter((_, i) => $(`#bt-runs [data-run="${i}"]`).checked); if (!groups.length) return;
    const opts = { match: $("#bt-match").value, system: $("#bt-sys").value, png: $("#bt-png").checked, csv: $("#bt-csv").checked, html: $("#bt-html").checked, pptx: $("#bt-pptx").checked,
      layout: $("#bt-slides").checked ? "slides" : "doc", summary: $("#bt-summary").checked, compare: $("#bt-compare").checked,
      d3: use3D, d3session: $("#bt-d3session").checked, d3last: $("#bt-d3last").checked, d3peak: $("#bt-d3peak").checked, d3first: $("#bt-d3first").checked, d3all: $("#bt-d3all").checked,
      d3times: times, d3gif: $("#bt-d3gif").checked, d3fit: $("#bt-d3fit").checked };
    let sink, zip = $("#bt-dest-zip").checked;
    if (!zip) { try { sink = new DirSink(await window.showDirectoryPicker({ mode: "readwrite", id: "binview-batch" })); } catch (e) { return ($("#bt-log").textContent = "No folder chosen."); } }
    else sink = new ZipSink();
    $("#bt-run").disabled = true; $("#bt-log").textContent = "";
    const t0 = performance.now();
    try {
      const res = await runBatch(session, groups, opts, sink, (f, txt) => { busy(true, `Batch: ${txt}`, f); $("#bt-log").textContent = `${Math.round(100 * f)} % · ${txt}`; });
      if (zip) download(`${safe(session.project && session.project.title ? session.project.title : "BinView")}_batch_${stamp()}.zip`, sink.blob());
      const nBad = res.missing.filter((m) => m.what === "(run)").length, nMiss = res.missing.length - nBad;
      const msg = `Batch done in ${((performance.now() - t0) / 1000).toFixed(1)} s: ${res.runs.length} run(s), ${res.files} file(s)${zip ? " in the zip" : " written"}` + (nBad ? ` · ${nBad} run(s) could not be opened` : "") + (nMiss ? ` · ${nMiss} curve(s) or view(s) not found` : "") + (nBad || nMiss ? " – see batch_log.txt" : "");
      $("#bt-log").textContent = `${msg}\n\n${res.log.slice(3).filter(Boolean).join("\n")}`; status(msg, nBad || nMiss ? "warn" : undefined);
    } catch (e) { $("#bt-log").textContent = `Batch failed: ${e.message}`; status(`Batch failed: ${e.message}`, "err"); console.error(e); }
    finally { busy(false); $("#bt-run").disabled = false; }
  }

  // ------------------------------------------------------------- d3plot
  S.d3 = new Map();
  const D3S = {
    layout: "1", vps: [], active: 0, key: "vm", layer: "max", s: 0, playing: false, token: 0,
    rangeMode: "state", range: null, sameRange: true, allRange: null, linkCam: true, linkTime: true,
    cmap: "lsprepost", custom: null, reverse: false, below: null, above: null, levels: 10, fmt: "auto", dec: 2, bg: "theme", bgc: "#e8eef5",
    scale: 1, edges: null, tool: "probe", drag: "rotate", nav: "binview", pending: [], showL: false, showR: false,
  };
  Object.assign(D3S, store.get("bv.d3", {}), { playing: false, token: 0, pending: [], vps: [], active: 0, s: 0, range: null, allRange: null });
  const saveD3 = () => store.set("bv.d3", { cmap: D3S.cmap, custom: D3S.custom, reverse: D3S.reverse, levels: D3S.levels, fmt: D3S.fmt, dec: D3S.dec, bg: D3S.bg, bgc: D3S.bgc, nav: D3S.nav, sameRange: D3S.sameRange, below: D3S.below, above: D3S.above });
  const hexRGB = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
  const rgbHex = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");

  function d3groups(files) {
    const g = new Map(), dirOf = (f) => { const rel = f.webkitRelativePath || f._rel || ""; return rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : ""; };
    // Nastran: one run per OP2, with the decks of its folder (the deck named like the OP2, or all of them when
    // the folder has one OP2), so the mesh can come from the deck
    const op2s = files.filter((f) => BVOP2.isOP2Name(f.name)), decks = files.filter((f) => BVBDF.isDeckName(f.name));
    for (const f of op2s) {
      const dir = dirOf(f), stem = f.name.replace(/\.op2$/i, "").toLowerCase(), same = decks.filter((d) => dirOf(d) === dir);
      const named = same.filter((d) => d.name.replace(/\.[^.]+$/, "").toLowerCase() === stem);
      const mine = named.length && op2s.filter((o) => dirOf(o) === dir).length > 1 ? [...named, ...same.filter((d) => /\.(inc|blk|bulk)$/i.test(d.name))] : same;
      g.set(`${dir}|N|${stem}`, [f.name.replace(/\.op2$/i, ""), [f, ...mine]]);
    }
    if (!op2s.length && decks.length && files.every((f) => BVBDF.isDeckName(f.name))) status("A Nastran input deck shows results only with its .op2 – open them together", "err");
    files = files.filter((f) => !BVOP2.isOP2Name(f.name) && !BVBDF.isDeckName(f.name));
    for (const f of files) {
      const rel = f.webkitRelativePath || f._rel || "", dir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
      // one family per folder and file prefix, so job_a.d3plot* and job_b.d3plot* in one folder are two runs
      const rad = BVRad.isAnimName(f.name), pre = rad ? BVRad.animPrefix(f.name) : BVD3.d3plotPrefix(f.name), key = `${dir}|${rad ? "A" : "D"}|${pre}`;
      if (!g.has(key)) g.set(key, [pre || (dir ? dir.split("/").pop() : "d3plot"), []]);
      g.get(key)[1].push(f);
    }
    return [...g.values()];
  }
  /** d3plot family, Radioss animation files or OP2 (+ decks) → model and display mesh */
  async function loadModel(files, onProgress = () => {}) {
    const rad = files.every((f) => BVRad.isAnimName(f.name)), nas = files.some((f) => BVOP2.isOP2Name(f.name));
    const d = await (nas ? BVOP2.Model : rad ? BVRad.RadAnim : BVD3.D3plot).open(files, onProgress);
    onProgress(0.95);
    return { d, mesh: BVD3.buildMesh(d), rad, nas };
  }
  async function openD3(groups) {
    const added = [];
    for (const [label0, files] of groups) {
      busy(true, `Reading ${label0} geometry…`, 0.05); status(`Reading ${label0}…`, "busy");
      try {
        const t0 = performance.now();
        const { d, mesh, rad, nas } = await loadModel(files, (f) => busy(true, f < 0.95 ? `Indexing ${label0}…` : "Building display mesh…", f));
        let label = label0, k = 2; while (S.d3.has(label)) label = `${label0} (${k++})`;
        S.d3.set(label, { d, mesh, system: S.settings.defsys }); added.push(label);
        const notes = [...(d.warnings || []), ...(d.skipped && d.skipped.length ? [`not read yet: ${d.skipped.join(", ")}`] : [])];
        status(`${nas ? "Nastran" : rad ? "Radioss" : "d3plot"} ${label}: ${d.summary()} – ${files.length} file(s), opened in ${((performance.now() - t0) / 1000).toFixed(1)} s${notes.length ? ` – ${notes.join("; ")}` : ""}`, notes.length ? "warn" : undefined);
      } catch (e) { status(`${label0}: ${e.message}`, "err"); console.error(e); }
    }
    busy(false);
    if (!added.length) return;
    showView("d3");
    // show each new run: in an empty view, else in a new view (1 → 2 → 4 views), else in the active view
    for (const label of added) {
      if (D3S.vps.some((vp) => vp.label === label)) continue;
      let free = D3S.vps.find((vp) => !vp.label);
      if (!free) { const next = { 1: "1x2", "1x2": "2x2", "2x1": "2x2" }[D3S.layout]; if (next) { d3Layout(next); continue; } }
      free = D3S.vps.find((vp) => !vp.label);
      d3Assign(free ? D3S.vps.indexOf(free) : D3S.active, label);
    }
    renderTree(); renderTabs();
  }
  const d3cur = () => { const vp = D3S.vps[D3S.active]; return vp && vp.label ? S.d3.get(vp.label) : null; };
  const d3vp = () => D3S.vps[D3S.active];
  function d3Style(L = D3S) {
    const dark = document.body.classList.contains("theme-dark");
    // default: blue-grey gradient as in CAE post-processors (darker in the dark theme)
    let bg = dark ? [0.059, 0.071, 0.09] : [0.149, 0.188, 0.239], bg2 = dark ? [0.165, 0.2, 0.251] : [0.365, 0.424, 0.51];
    if (L.bg === "white") { bg = [1, 1, 1]; bg2 = null; } else if (L.bg === "black") { bg = [0, 0, 0]; bg2 = null; }
    else if (L.bg === "custom") { bg = hexRGB(L.bgc).map((v) => v / 255); bg2 = null; }
    const mid = bg2 ? bg.map((v, k) => (v + bg2[k]) / 2) : bg, lum = 0.3 * mid[0] + 0.59 * mid[1] + 0.11 * mid[2], darkBg = lum < 0.5;
    return { bg, bg2, halo: darkBg ? "rgba(10,14,20,.85)" : "rgba(255,255,255,.85)", fg: darkBg ? "#e6edf7" : "#1b2433", mute: darkBg ? "#9aa8bd" : "#5b6678", edge: darkBg ? [0.04, 0.05, 0.08] : [0.12, 0.14, 0.18], accent: getComputedStyle(document.body).getPropertyValue("--acc").trim() || "#1c7ed6" };
  }
  function d3Fmt(v, L = D3S) {
    const a = Math.abs(v);
    if (L.fmt === "fixed") return v.toFixed(L.dec);
    if (L.fmt === "sci") return a === 0 ? "0" : v.toExponential(L.dec);
    if (a === 0) return "0"; return a < 1e-3 || a >= 1e5 ? v.toExponential(3) : (+v.toPrecision(4)).toString();
  }
  /** (re)build the view grid for a layout; keeps existing views */
  function d3Layout(lay, labels) {
    const n = { 1: 1, "1x2": 2, "2x1": 2, "2x2": 4 }[lay] || 1;
    D3S.layout = lay; const grid = $("#d3-grid"); grid.className = `l${lay}`;
    $$("[data-d3lay]").forEach((b) => b.classList.toggle("on", b.dataset.d3lay === lay));
    while (D3S.vps.length < n) d3NewVp();
    while (D3S.vps.length > n) { const vp = D3S.vps.pop(); vp.el.remove(); }
    D3S.vps.forEach((vp) => (vp.el.hidden = false));
    if (D3S.active >= n) D3S.active = 0;
    const models = [...S.d3.keys()];
    D3S.vps.forEach((vp, i) => {
      const want = labels && labels[i];
      if (want) { d3Assign(i, want); return; }
      if (vp.label || !models.length) return;
      const unused = models.filter((m) => !D3S.vps.some((q) => q.label === m));
      d3Assign(i, unused[0] || models[models.length - 1]);
    });
    $("#d3-empty").hidden = S.d3.size > 0;
    d3Focus(D3S.active); requestAnimationFrame(() => { D3S.vps.forEach((vp) => vp.view && vp.view.render()); d3Update(); });
  }
  function d3NewVp() {
    const el = document.createElement("div"); el.className = "d3vp"; $("#d3-grid").appendChild(el);
    const vp = { el, label: null, view: null, s: 0, probe: null, items: [] };
    try {
      vp.view = new BVD3View.D3View(el, {
        style: d3Style, nav: () => D3S.nav, logos: () => (S.settings.logosOn !== false ? logoImages() : []),
        onFocus: (v) => d3Focus(D3S.vps.findIndex((q) => q.view === v)),
        onClick: (x, y, ev, v) => d3Click(D3S.vps.find((q) => q.view === v), x, y, ev),
        onCamera: (v) => { if (!D3S.linkCam) return; const c = v.getCamera(); D3S.vps.forEach((q) => { if (q.view && q.view !== v && q.label) q.view.setCamera(c, true); }); },
        overlay: (g, v) => d3DrawItems(g, D3S.vps.find((q) => q.view === v)),
        overlayHit: (x, y, v) => d3ItemHit(D3S.vps.find((q) => q.view === v), x, y),
      });
      vp.view.fmt = d3Fmt; d3ApplyLook(vp.view);
    } catch (e) { status(e.message, "err"); }
    const sel = document.createElement("select"); sel.className = "vpsel"; sel.title = "Model in this view";
    sel.onchange = () => d3Assign(D3S.vps.indexOf(vp), sel.value); el.appendChild(sel); vp.sel = sel;
    D3S.vps.push(vp); d3VpSelects(); return vp;
  }
  function d3VpSelects() {
    const opts = [...S.d3.keys()];
    D3S.vps.forEach((vp) => { vp.sel.innerHTML = opts.map((k) => `<option${k === vp.label ? " selected" : ""}>${escapeHtml(k)}</option>`).join(""); vp.sel.hidden = D3S.vps.length < 2 || !opts.length; });
    $("#d3-model").innerHTML = opts.map((k) => `<option${d3vp() && k === d3vp().label ? " selected" : ""}>${escapeHtml(k)}</option>`).join("");
  }
  function d3ApplyLook(v) {
    const cm = D3S.cmap === "custom" && D3S.custom ? D3S.custom : D3S.cmap;
    v.setColormap(cm, D3S.reverse); v.levels = D3S.levels; v.below = D3S.below; v.above = D3S.above; v.scale = D3S.scale;
    if (D3S.edges != null) v.edges = D3S.edges; v.navTool = D3S.drag;
  }
  function d3Assign(i, label) {
    const vp = D3S.vps[i], r = S.d3.get(label); if (!vp || !r || !vp.view) return;
    const keepCam = D3S.linkCam && D3S.vps.some((q) => q !== vp && q.label && q.view.model);
    vp.label = label; vp.probe = null; vp.items = []; vp.view.probe = null; vp.view.hi = 0;
    vp.view.setModel(r.d, r.mesh); d3ApplyLook(vp.view);
    if (D3S.edges == null) D3S.edges = vp.view.edges;
    // crash runs open at the last state; load cases and modes at the first
    vp.s = r.d.kind === "nastran" ? 0 : Math.max(0, r.d.states.length - 1);
    if (keepCam) { const other = D3S.vps.find((q) => q !== vp && q.label && q.view.model); vp.view.setCamera(other.view.getCamera(), true); }
    $("#d3-empty").hidden = true;
    d3VpSelects();
    if (i === D3S.active) d3Focus(i);
    if (!r.d.states.length) status(`${label}: geometry only – no states found (add d3plot01, d3plot02 … to see results)`, "err");
    D3S.allRange = null; d3Update();
  }
  function d3Focus(i) {
    if (i < 0) return;
    D3S.active = i; D3S.vps.forEach((vp, k) => { if (vp.view) { vp.view.active = D3S.vps.length > 1 && k === i; vp.view.render(); } });
    const r = d3cur(), vp = d3vp(); if (!r) { renderD3Parts(); renderD3Probe(); renderD3Meas(); return; }
    d3VpSelects();
    const R = r.d.results();
    if (!R.some((x) => x.key === D3S.key)) D3S.key = R.find((x) => x.key === "vm") ? "vm" : "part";
    $("#d3-result").innerHTML = R.map((x) => `<option value="${x.key}"${x.key === D3S.key ? " selected" : ""}>${escapeHtml(x.label)}</option>`).join("");
    $("#d3-sys").value = r.system;
    $("#d3-state").max = Math.max(0, r.d.states.length - 1); D3S.s = vp.s; $("#d3-state").value = vp.s;
    $("#d3-edges").classList.toggle("on", vp.view.edges);
    renderD3Parts(); renderD3Probe(); renderD3Meas(); d3TimeLabel();
  }
  function d3Unit(r, res) {
    if (!res || !res.dim) return { label: "", k: 1 };
    if (res.key === "thkp") return { label: "%", k: 1 };
    if (res.dim === "none") return { label: "", k: 1 };
    const dim = U.D[res.dim], want = PRESETS[S.settings.preset].map[U.kindOf(dim)], list = U.unitsFor(dim);
    const u = list.find((x) => x[0] === want) || list[0];
    return { label: u[0], k: U.toSI(r.system, dim) / u[1] };
  }
  const d3TU = () => U.unitsFor(U.D.time).find((u) => u[0] === PRESETS[S.settings.preset].map.time) || ["ms", 1e-3];
  function nearestState(times, tSI, sys) {
    const k = U.toSI(sys, U.D.time); let best = 0, bd = Infinity;
    for (let i = 0; i < times.length; i++) { const dd = Math.abs(times[i] * k - tSI); if (dd < bd) { bd = dd; best = i; } }
    return best;
  }
  /** put state s of result res into view v; returns the per-state data */
  async function d3LoadState(v, r, res, s, layer) {
    const d = r.d, has = d.states.length > 0;
    const X = has ? await d.coords(s) : d.X0;
    const nodeVals = has && res.loc === "node" ? await d.nodeScalar(s, res.key) : null;
    const vals = has && res.loc === "elem" ? await d.elemScalar(s, res.key, layer) : null;
    const alive = has ? await d.alive(s) : null;
    return { has, X, nodeVals, vals, alive, apply: () => { v.mode = res.loc === "part" ? 0 : res.loc === "node" ? 2 : 1; v.setNodes(X, nodeVals); v.setElems(vals, alive); v.unit = d3Unit(r, res); } };
  }
  function d3Res(r) { return r.d.results().find((x) => x.key === D3S.key) || { key: "part", loc: "part", label: "Part colours" }; }
  /** load the current state/result into every view and set ranges */
  async function d3Update() {
    const tok = ++D3S.token, act = d3vp(), ra = d3cur();
    if (!act || !ra) return;
    act.s = Math.min(D3S.s, Math.max(0, ra.d.states.length - 1));
    const tSI = ra.d.states.length ? ra.d.times[act.s] * U.toSI(ra.system, U.D.time) : 0;
    const resA = d3Res(ra);
    $("#d3-layer").hidden = !resA.layered || (ra.d.f.layers <= 1 && !ra.d.n.tshells);
    try {
      const loaded = [];
      for (const vp of D3S.vps) {
        if (!vp.label || !vp.view) continue;
        const r = S.d3.get(vp.label), d = r.d; if (!r) continue;
        if (vp !== act) vp.s = D3S.linkTime && d.states.length && d.kind !== "nastran" && ra.d.kind !== "nastran" ? nearestState(d.times, tSI, r.system) : Math.min(vp.s, Math.max(0, d.states.length - 1));
        const res = d3Res(r), s = vp.s, st = await d3LoadState(vp.view, r, res, s, D3S.layer);
        if (tok !== D3S.token) return;
        st.apply();
        loaded.push({ vp, r, res, s, has: st.has });
      }
      // ranges (in each model's own units, compared through SI)
      const auto = loaded.map((L) => (L.vp.view.mode ? L.vp.view.autoRange() : null));
      const toSI = (L) => (L.res.dim && L.res.dim !== "none" && L.res.key !== "thkp" ? U.toSI(L.r.system, U.D[L.res.dim]) : 1);
      let shared = null;
      if (D3S.rangeMode === "manual" || D3S.rangeMode === "lock") shared = D3S.range;
      else if (D3S.rangeMode === "all") shared = D3S.allRange;
      else if (D3S.sameRange) {
        let lo = Infinity, hi = -Infinity;
        loaded.forEach((L, i) => { const a = auto[i]; if (a) { const k = toSI(L); lo = Math.min(lo, a[0] * k); hi = Math.max(hi, a[1] * k); } });
        if (Number.isFinite(lo)) shared = [lo, hi];
      }
      loaded.forEach((L, i) => {
        const v = L.vp.view, k = toSI(L);
        let rg = shared && (D3S.sameRange || D3S.rangeMode !== "state") ? [shared[0] / k, shared[1] / k] : auto[i];
        if (!rg) rg = [0, 1];
        if (rg[1] - rg[0] < 1e-12 * (Math.abs(rg[1]) + 1)) rg = [rg[0], rg[0] + (Math.abs(rg[0]) || 1) * 1e-6];
        v.range = rg;
        const tu = d3TU(), t = L.has ? L.r.d.times[L.s] * U.toSI(L.r.system, U.D.time) / tu[1] : 0;
        const lay = L.res.layered && L.res.loc === "elem" && !$("#d3-layer").hidden ? ` (${$("#d3-layer").selectedOptions[0].text.toLowerCase()})` : "";
        v.title = `${L.vp.label}  ·  ${L.res.label}${lay}`;
        v.sub = L.has ? `${L.r.d.stateLabel ? L.r.d.stateLabel(L.s) : `t = ${fmtNum(t)} ${tu[0]}`}   ·   state ${L.s + 1} / ${L.r.d.states.length}${v.mode && auto[i] ? `   ·   min ${d3Fmt(auto[i][0] * v.unit.k)}  max ${d3Fmt(auto[i][1] * v.unit.k)} ${v.unit.label}` : ""}` : "geometry only";
        v.render();
      });
      // the range shown in the dialog/lock is the active view's, in SI
      const LA = loaded.find((L) => L.vp === act);
      if (LA && D3S.rangeMode === "state") D3S.range = [LA.vp.view.range[0] * toSI(LA), LA.vp.view.range[1] * toSI(LA)];
      $("#d3-state").value = act.s; d3TimeLabel(); renderD3Probe(); renderD3Meas(false);
    } catch (e) { status(`d3plot: ${e.message}`, "err"); console.error(e); }
  }
  function d3TimeLabel() {
    const r = d3cur(), vp = d3vp(); if (!r || !vp) { $("#d3-time").textContent = ""; return; }
    const tu = d3TU(), t = r.d.states.length ? r.d.times[vp.s] * U.toSI(r.system, U.D.time) / tu[1] : 0;
    $("#d3-time").textContent = r.d.states.length ? `${r.d.stateLabel ? r.d.stateLabel(vp.s) : `t = ${fmtNum(t)} ${tu[0]}`} · state ${vp.s + 1}/${r.d.states.length}` : "";
  }
  async function d3ScanAll() {
    // min/max of the current result over all states of all shown models (SI)
    let lo = Infinity, hi = -Infinity;
    const vps = D3S.vps.filter((vp) => vp.label);
    let done = 0, total = vps.reduce((a, vp) => a + S.d3.get(vp.label).d.states.length, 0);
    busy(true, "Scanning all states…", 0);
    try {
      for (const vp of vps) {
        const r = S.d3.get(vp.label), d = r.d, res = d3Res(r), v = vp.view; if (res.loc === "part") continue;
        const k = res.dim && res.dim !== "none" && res.key !== "thkp" ? U.toSI(r.system, U.D[res.dim]) : 1;
        for (let s = 0; s < d.states.length; s++) {
          const vals = res.loc === "node" ? await d.nodeScalar(s, res.key) : await d.elemScalar(s, res.key, D3S.layer), alive = await d.alive(s);
          if (res.loc === "node") { for (const x of vals) if (Number.isFinite(x)) { if (x * k < lo) lo = x * k; if (x * k > hi) hi = x * k; } }
          else for (let e = 0; e < vals.length; e++) { const x = vals[e]; if (!Number.isFinite(x) || !v.partVis[v.elemPart[e]] || (alive && !alive[e])) continue; if (x * k < lo) lo = x * k; if (x * k > hi) hi = x * k; }
          busy(true, "Scanning all states…", ++done / total);
        }
      }
    } finally { busy(false); }
    D3S.allRange = Number.isFinite(lo) ? [lo, hi] : null;
  }

  // ---- parts (model panel)
  D3S.psel = new Set(); D3S.psort = "id"; D3S.panelTab = "parts";
  function partFilter(q) {
    q = q.trim().toLowerCase(); if (!q) return () => true;
    // "10-20, 31, door" → id ranges, ids or name text
    const terms = q.split(/[,\s]+/).filter(Boolean).map((t) => { const m = /^(\d+)-(\d+)$/.exec(t); return m ? { lo: +m[1], hi: +m[2] } : /^\d+$/.test(t) ? { id: +t } : { txt: t }; });
    return (p) => terms.some((t) => (t.lo != null ? p.id >= t.lo && p.id <= t.hi : t.id != null ? p.id === t.id || String(p.id).includes(String(t.id)) : p.title.toLowerCase().includes(t.txt)));
  }
  function renderD3Parts() {
    const r = d3cur(), vp = d3vp(), v = vp && vp.view;
    if (!r || !v || !v.model) { $("#d3-parts").innerHTML = ""; $("#d3-pcount").textContent = ""; return; }
    const f = partFilter($("#d3-pfilter").value), key = D3S.psort;
    const P = r.d.parts.filter(f).sort((x, y) => (key === "name" ? x.title.localeCompare(y.title) : key === "n" ? y.nElem - x.nElem : x.id - y.id));
    D3S.pshown = P.map((p) => p.index);
    // very large part lists (one property per element is common in some Nastran models): list the first rows only;
    // the filter, hide/show and select actions still apply to every matching part
    const CAP = 2000, shown = P.length > CAP ? P.slice(0, CAP) : P;
    $("#d3-parts").innerHTML = shown.map((p) => {
      const vis = v.partVis[p.index], gh = v.partOpacity(p.index) < 0.995;
      return `<div class="d3p${D3S.psel.has(p.index) ? " sel" : ""}${vis ? "" : " off"}" data-pi="${p.index}" title="Part ${p.id}${p.title ? ` – ${escapeHtml(p.title)}` : ""}: ${p.nElem} elements${p.matType === 20 ? " (rigid)" : ""}">
        <button class="eye${gh ? " ghost" : ""}" data-eye title="${vis ? (gh ? "Transparent – click to hide" : "Shown – click to hide") : "Hidden – click to show"}">${icon(vis ? (gh ? "i-ghost" : "i-eye") : "i-eyeoff")}</button>
        <input type="color" value="${rgbHex(v.partRGB(p.index))}" title="Part colour"><span>${p.id}</span><span>${escapeHtml(p.title)}</span><small>${p.nElem.toLocaleString()}</small></div>`;
    }).join("") + (P.length > CAP ? `<div class="d3pmore">Showing ${CAP.toLocaleString()} of ${P.length.toLocaleString()} parts – type in the filter to find others. Hide, show and ghost apply to all ${P.length.toLocaleString()}.</div>` : "");
    renderD3PartsCount();
  }
  function renderD3PartsCount() { const r = d3cur(), v = d3vp() && d3vp().view; if (r && v && v.model) $("#d3-pcount").textContent = `${r.d.parts.filter((p) => v.partVis[p.index]).length}/${r.d.parts.length}`; }
  /** apply to every view that shows the active model */
  function d3AllViews(fn) { const vp = d3vp(); if (!vp) return; D3S.vps.forEach((q) => { if (q.label === vp.label && q.view && q.view.model) fn(q.view); }); }
  function d3PartsChanged() { renderD3Parts(); if (D3S.rangeMode === "state") d3Update(); }
  function d3PartAction(act) {
    const r = d3cur(); if (!r) return;
    const all = r.d.parts.map((p) => p.index), sel = [...D3S.psel], target = sel.length ? sel : (D3S.pshown || all);
    const alpha = +$("#d3-alpha").value;
    if (act === "show") d3AllViews((v) => v.setPartVisibleList(target, true));
    if (act === "hide") d3AllViews((v) => v.setPartVisibleList(target, false));
    if (act === "only") d3AllViews((v) => { v.setPartVisibleList(all, false); v.setPartVisibleList(target, true); });
    if (act === "ghost") d3AllViews((v) => v.setPartOpacity(target, alpha));
    if (act === "ghostothers") { const keep = new Set(target); d3AllViews((v) => { v.setPartOpacity(all.filter((i) => !keep.has(i)), alpha); v.setPartOpacity(target, 1); }); }
    if (act === "solid") d3AllViews((v) => v.setPartOpacity(target, 1));
    d3PartsChanged();
  }
  function d3PartsClick(e) {
    const row = e.target.closest(".d3p"); if (!row) return;
    const pi = +row.dataset.pi, v = d3vp().view;
    if (e.target.closest("[data-eye]")) {
      // shown → hidden → shown; a transparent part becomes hidden
      const on = !v.partVis[pi];
      d3AllViews((w) => { w.setPartVisibleList([pi], on); if (on) w.setPartOpacity([pi], 1); });
      d3PartsChanged(); return;
    }
    if (e.target.type === "color") return;
    const list = D3S.pshown || [];
    if (e.shiftKey && D3S.panchor != null) { const a = list.indexOf(D3S.panchor), b = list.indexOf(pi); if (a >= 0 && b >= 0) { if (!e.ctrlKey && !e.metaKey) D3S.psel.clear(); for (let k = Math.min(a, b); k <= Math.max(a, b); k++) D3S.psel.add(list[k]); } }
    else if (e.ctrlKey || e.metaKey) { D3S.psel.has(pi) ? D3S.psel.delete(pi) : D3S.psel.add(pi); D3S.panchor = pi; }
    else { D3S.psel.clear(); D3S.psel.add(pi); D3S.panchor = pi; }
    $$("#d3-parts .d3p").forEach((el) => el.classList.toggle("sel", D3S.psel.has(+el.dataset.pi)));   // in place, so double-click still works
  }
  function d3PanelTab(t) {
    D3S.panelTab = t;
    $$(".d3ptabs [data-pt]").forEach((b) => b.classList.toggle("on", b.dataset.pt === t));
    ["parts", "meas", "probe"].forEach((k) => ($(`#d3-pt-${k}`).hidden = k !== t));
  }

  // ---- click tools, measurements, notes
  const TOOLN = { coord: 1, dist: 2, angle: 3 };
  async function d3Click(vp, x, y, ev) {
    if (!vp || !vp.view || !vp.label) return;
    const v = vp.view, lb = v.legendBox();
    if (v.mode && D3S.tool === "probe" && x >= lb.x && x <= lb.x + lb.w && y >= lb.y && y <= lb.y + lb.h) { d3Focus(D3S.vps.indexOf(vp)); openFringe(); return; }
    const hit = v.pick(x, y), tool = D3S.tool;
    if (tool === "probe") { vp.probe = hit; v.probe = hit; v.hi = hit ? hit.g + 1 : 0; v.render(); if (vp === d3vp()) { if (hit) d3PanelTab("probe"); renderD3Probe(); } return; }
    if (tool === "center") { if (hit && hit.node != null) v.setRotationCenter(v.pos(hit.node)); return; }
    if (tool === "note") {
      const text = prompt(hit ? `Note on node ${v.model.nodeIds[hit.node]}` : "Note text"); if (!text) return;
      const W = v.host.clientWidth, H = v.host.clientHeight;
      vp.items.push(hit ? { type: "note", node: hit.node, text, ox: 40, oy: -50 } : { type: "note", fx: x / W, fy: y / H, text, ox: 0, oy: 0 });
      v.render(); d3PanelTab("meas"); renderD3Meas(); return;
    }
    if (TOOLN[tool]) {
      if (!hit || hit.node == null) return;
      if (D3S.pending.vp !== vp) D3S.pending = Object.assign([], { vp });
      D3S.pending.push(hit.node);
      if (D3S.pending.length >= TOOLN[tool]) { vp.items.push({ type: tool, nodes: D3S.pending.slice() }); D3S.pending = Object.assign([], { vp: null }); d3PanelTab("meas"); renderD3Meas(); }
      d3PendingHint(); v.render();
    }
  }
  function d3PendingHint() {
    const n = TOOLN[D3S.tool], k = D3S.pending.length || 0;
    $("#d3-pending").textContent = n ? `Click node ${k + 1} of ${n}${D3S.tool === "angle" ? " (the 2nd node is the vertex)" : ""}` : D3S.tool === "note" ? "Click a node (or empty space) to add a note" : D3S.tool === "center" ? "Click a node to rotate about it" : "";
  }
  /** value of a measurement from true (unscaled) coordinates; returns {text, value (SI), dim} */
  function d3Measure(vp, it, X) {
    const r = S.d3.get(vp.label), L = d3Unit(r, { dim: "length", key: "x" }), d = r.d, id = (n) => d.nodeIds[n];
    const P = (n) => [X[3 * n], X[3 * n + 1], X[3 * n + 2]];
    if (it.type === "coord") { const p = P(it.nodes[0]); return { label: `N${id(it.nodes[0])}`, text: `${p.map((c) => fmtNum(c * L.k)).join(", ")} ${L.label}` }; }
    if (it.type === "dist") {
      const a = P(it.nodes[0]), b = P(it.nodes[1]), dd = b.map((c, k) => c - a[k]), len = Math.hypot(...dd);
      return { label: `N${id(it.nodes[0])}–N${id(it.nodes[1])}`, text: `${fmtNum(len * L.k)} ${L.label}`, detail: `dx ${fmtNum(dd[0] * L.k)}  dy ${fmtNum(dd[1] * L.k)}  dz ${fmtNum(dd[2] * L.k)}`, value: len * U.toSI(r.system, U.D.length), dim: U.D.length };
    }
    if (it.type === "angle") {
      const a = P(it.nodes[0]), b = P(it.nodes[1]), c = P(it.nodes[2]), u = a.map((q, k) => q - b[k]), w = c.map((q, k) => q - b[k]);
      const cos = (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (Math.hypot(...u) * Math.hypot(...w) || 1), ang = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
      return { label: `∠ N${id(it.nodes[0])}-N${id(it.nodes[1])}-N${id(it.nodes[2])}`, text: `${ang.toFixed(2)}°`, value: ang, dim: U.D.none };
    }
    return { label: "Note", text: it.text };
  }
  function d3DrawItems(g, vp) {
    if (!vp || !vp.view || !vp.view.model) return;
    const v = vp.view, X = v.X, W = v.host.clientWidth, H = v.host.clientHeight;
    vp._boxes = [];
    const sp = (n) => v.project(...v.pos(n));
    const label = (x, y, lines, color, box) => {
      g.font = "600 12px system-ui, sans-serif";
      const w = Math.max(...lines.map((t) => g.measureText(t).width)) + 14, h = lines.length * 15 + 8;
      g.fillStyle = "rgba(255,255,255,.95)"; g.strokeStyle = color; g.lineWidth = 1.3;
      g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, 5) : g.rect(x, y, w, h); g.fill(); g.stroke();
      g.fillStyle = "#14213d"; g.textBaseline = "middle"; g.textAlign = "left"; lines.forEach((t, k) => g.fillText(t, x + 7, y + 11.5 + k * 15));
      if (box) vp._boxes.push({ ...box, x, y, w, h });
    };
    const dot = (p, c) => { g.fillStyle = c; g.strokeStyle = "#fff"; g.lineWidth = 1.5; g.beginPath(); g.arc(p[0], p[1], 4.5, 0, 7); g.fill(); g.stroke(); };
    for (const it of vp.items) {
      const col = { dist: "#1971c2", angle: "#9c36b5", coord: "#2b8a3e", note: "#e8590c" }[it.type];
      if (it.type === "note") {
        let ax, ay; if (it.node != null) [ax, ay] = sp(it.node); else { ax = it.fx * W; ay = it.fy * H; }
        const lx = ax + it.ox, ly = ay + it.oy;
        if (it.node != null) { g.strokeStyle = col; g.lineWidth = 1.5; g.beginPath(); g.moveTo(ax, ay); g.lineTo(lx, ly + 10); g.stroke(); dot([ax, ay], col); }
        label(lx, ly, String(it.text).split("\n"), col, { it });
        continue;
      }
      const m = d3Measure(vp, it, X), pts = it.nodes.map(sp);
      g.strokeStyle = col; g.lineWidth = 2; g.setLineDash(it.type === "angle" ? [] : [6, 4]);
      if (pts.length > 1) { g.beginPath(); pts.forEach((p, k) => (k ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.stroke(); }
      g.setLineDash([]); pts.forEach((p) => dot(p, col));
      const at = pts.length === 3 ? pts[1] : pts.length === 2 ? [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2] : pts[0];
      it.ox ??= 14; it.oy ??= -34;
      label(at[0] + it.ox, at[1] + it.oy, [m.text, ...(m.detail && D3S.vps.length < 3 ? [m.detail] : [])], col, { it });
    }
    // nodes picked so far for a measurement
    if (D3S.pending.vp === vp) for (const n of D3S.pending) dot(sp(n), "#f03e3e");
  }
  function d3ItemHit(vp, x, y) {
    const b = vp && (vp._boxes || []).slice().reverse().find((q) => x >= q.x && x <= q.x + q.w && y >= q.y && y <= q.y + q.h);
    if (!b) return null;
    return {
      move: (dx, dy) => { b.it.ox += dx; b.it.oy += dy; },
      click: () => {
        if (b.it.type !== "note") return;
        const t = prompt("Note text (empty = delete)", b.it.text); if (t === null) return;
        if (t.trim()) b.it.text = t; else vp.items.splice(vp.items.indexOf(b.it), 1);
        vp.view.render(); renderD3Meas();
      },
    };
  }
  function renderD3Meas(full = true) {
    const vp = d3vp(), box = $("#d3-meas");
    $("#d3-mcount").textContent = vp && vp.items.length ? vp.items.length : "";
    if (!vp || !vp.label || !vp.items.length) { if (full || box.querySelector(".mrow")) box.innerHTML = `<span class="muted">No measurements or notes yet.</span>`; return; }
    const X = vp.view.X;
    box.innerHTML = vp.items.map((it, i) => { const m = d3Measure(vp, it, X);
      return `<div class="mrow" data-i="${i}"><span title="${escapeHtml(m.detail || "")}">${escapeHtml(m.label)} <b>${escapeHtml(it.type === "note" ? "" : m.text)}</b>${it.type === "note" ? ` <i>${escapeHtml(String(it.text).slice(0, 40))}</i>` : ""}</span>${it.type === "dist" || it.type === "angle" ? `<button data-h="${i}" title="Plot vs time">📈</button>` : "<span></span>"}<button data-x="${i}" title="Remove">×</button></div>`; }).join("");
    $$("#d3-meas [data-x]").forEach((b) => (b.onclick = () => { vp.items.splice(+b.dataset.x, 1); vp.view.render(); renderD3Meas(); }));
    $$("#d3-meas [data-h]").forEach((b) => (b.onclick = () => d3MeasHistory(vp, vp.items[+b.dataset.h])));
  }
  async function d3MeasHistory(vp, it) {
    const r = S.d3.get(vp.label), d = r.d;
    busy(true, "Reading node history…", 0.05);
    try {
      const H = await d.nodesHistory(it.nodes, (f) => busy(true, "Reading node history…", f));
      const tS = U.toSI(r.system, U.D.time);
      const ys = H.map((X) => { const m = d3Measure(vp, { ...it, nodes: it.nodes.map((_, k) => k) }, X); return m.value; });
      const m0 = d3Measure(vp, it, vp.view.X);
      const c = new BV.Curve(Array.from(d.times, (t) => t * tS), ys, { name: `${vp.label}: ${it.type === "dist" ? "distance" : "angle"} ${m0.label}`, xdim: U.D.time, ydim: m0.dim, source: `d3plot ${vp.label}`, yq: it.type === "dist" ? "Distance" : "Angle [deg]" });
      addCurve(c); renderCurves(); refreshPlot();
      status(`Added “${c.name}” to ${page().title}`);
    } catch (e) { status(`History: ${e.message}`, "err"); }
    finally { busy(false); }
  }
  // measurement on node indexes 0..k-1 of a small coordinate array (used for history)
  // ---- probe
  async function renderD3Probe() {
    const box = $("#d3-probe"), vp = d3vp(), r = d3cur(), hit = vp && vp.probe;
    if (!r || !hit) { box.innerHTML = `<span class="muted">Click the model to read an element and its nearest node.</span>`; return; }
    const d = r.d, res = d3Res(r), u = d3Unit(r, res), s = vp.s, has = d.states.length > 0;
    let ev = "", nv = "";
    if (has && res.loc === "elem") { const a = await d.elemScalar(s, res.key, D3S.layer); ev = Number.isNaN(a[hit.g]) ? "–" : d3Fmt(a[hit.g] * u.k); }
    if (has && res.loc === "node") { const a = await d.nodeScalar(s, res.key); nv = d3Fmt(a[hit.node] * u.k); }
    const X = has ? await d.coords(s) : d.X0, L = d3Unit(r, { dim: "length", key: "x" }), n = hit.node;
    const tname = { shell: "Shell", solid: "Solid", tshell: "Thick shell", beam: "Beam" }[hit.type];
    box.innerHTML = `<div class="kv2"><span class="muted">${tname}</span><b>${hit.id}</b><span class="muted">Part</span><b>${hit.part.id}${hit.part.title ? ` ${escapeHtml(hit.part.title)}` : ""}</b>
      ${ev !== "" ? `<span class="muted">${escapeHtml(res.label)}</span><b>${ev}${ev === "–" ? "" : ` ${escapeHtml(u.label)}`}</b>` : ""}
      <span class="muted">Node</span><b>${d.nodeIds[n]}</b>${nv !== "" ? `<span class="muted">${escapeHtml(res.label)}</span><b>${nv} ${escapeHtml(u.label)}</b>` : ""}
      <span class="muted">x, y, z</span><b>${[0, 1, 2].map((k) => fmtNum(X[3 * n + k] * L.k)).join(", ")} ${L.label}</b></div>
      <div class="row" style="flex-wrap:wrap">${has && res.loc === "elem" ? `<button class="btn sm" id="d3-he">Plot element history</button>` : ""}${has && d.h.iu ? `<button class="btn sm" id="d3-hn">Plot node ${res.loc === "node" ? escapeHtml(res.label.toLowerCase()) : "displacement"}</button>` : ""}</div>`;
    const he = $("#d3-he"), hn = $("#d3-hn");
    if (he) he.onclick = () => d3History(vp, { elem: hit.g }, res, `${tname} ${hit.id} ${res.label}`);
    if (hn) hn.onclick = () => { const rr = res.loc === "node" ? res : d.results().find((x) => x.key === "disp"); d3History(vp, { node: n }, rr, `Node ${d.nodeIds[n]} ${rr.label}`); };
  }
  /** history of one node or element of a 3D result as a curve, with its recipe (entity by user ID) */
  async function d3HistCurve(label, target, res, layer, name, onProgress = () => {}) {
    const r = S.d3.get(label), d = r.d, lay = res.layered && target.elem != null ? layer : null;
    const y = await d.history(target, res.key, lay || "max", onProgress);
    const tS = U.toSI(r.system, U.D.time), dim = res.key === "thkp" ? U.D.none : U.D[res.dim] || U.D.none, yS = res.key === "thkp" ? 1 : U.toSI(r.system, dim);
    const c = new BV.Curve(Array.from(d.times, (t) => t * tS), Array.from(y, (v) => v * yS), {
      name: `${S.d3.size > 1 ? `${label}: ` : ""}${name}${lay ? ` (${lay})` : ""}`, xdim: U.D.time, ydim: dim, source: `d3plot ${label}`, yq: res.key === "thkp" ? "Thickness change %" : res.label });
    const info = target.elem != null ? d.elemInfo(target.elem) : null;
    c.recipe = { k: "d3h", run: label, key: res.key, layer: lay, name, ...(info ? { elem: info.id, etype: info.type } : { node: d.nodeIds[target.node] }) };
    return c;
  }
  /** user ID → index in a model (cached on the model) */
  function d3Index(d, r) {
    if (r.node != null) {
      if (!d._nidx) { d._nidx = new Map(); d.nodeIds.forEach((id, i) => d._nidx.set(id, i)); }
      const i = d._nidx.get(r.node); if (i == null) throw new Error(`no node ${r.node}`); return { node: i };
    }
    if (!d._eidx) { d._eidx = new Map(); for (let g = 0; g < d.nElem; g++) { const e = d.elemInfo(g); if (e && !d._eidx.has(`${e.type}:${e.id}`)) d._eidx.set(`${e.type}:${e.id}`, g); } }
    const g = d._eidx.get(`${r.etype}:${r.elem}`); if (g == null) throw new Error(`no ${r.etype} element ${r.elem}`); return { elem: g };
  }
  async function d3History(vp, target, res, name) {
    busy(true, "Reading history…", 0.05);
    try {
      const c = await d3HistCurve(vp.label, target, res, D3S.layer, name, (f) => busy(true, "Reading history…", f));
      addCurve(c); renderCurves(); refreshPlot();
      status(`Added “${c.name}” to ${page().title} – open its tab to see it`);
    } catch (e) { status(`History: ${e.message}`, "err"); }
    finally { busy(false); }
  }

  // ---- time
  function d3Step(k) { const r = d3cur(); if (!r || !r.d.states.length) return Promise.resolve(); D3S.s = Math.max(0, Math.min(r.d.states.length - 1, k)); return d3Update(); }
  /** normal modes: play swings the shown mode shape back and forth instead of stepping through the modes */
  async function d3PlayMode() {
    D3S.playing = !D3S.playing;
    $("#d3-play").innerHTML = icon(D3S.playing ? "i-pause" : "i-play");
    const t0 = performance.now(), period = 1500;
    while (D3S.playing && S.view === "d3") {
      const k = Math.sin((2 * Math.PI * (performance.now() - t0)) / period);
      D3S.vps.forEach((vp) => { if (vp.view && vp.label && S.d3.get(vp.label).d.stateKind === "mode") { vp.view.scale = D3S.scale * k; vp.view.render(); } });
      await new Promise((res) => requestAnimationFrame(res));
    }
    D3S.playing = false; $("#d3-play").innerHTML = icon("i-play");
    D3S.vps.forEach((vp) => { if (vp.view) { vp.view.scale = D3S.scale; vp.view.render(); } });
  }
  async function d3Play() {
    const r = d3cur(); if (r && r.d.stateKind === "mode" && r.d.states.length) return d3PlayMode();
    if (!r || r.d.states.length < 2) return;
    D3S.playing = !D3S.playing;
    $("#d3-play").innerHTML = icon(D3S.playing ? "i-pause" : "i-play");
    if (D3S.playing && D3S.s >= r.d.states.length - 1) D3S.s = 0;
    while (D3S.playing && S.view === "d3") {
      const t0 = performance.now();
      await d3Update();
      const n = d3cur() ? d3cur().d.states.length : 0;
      if (D3S.s >= n - 1) { if ($("#d3-loop").checked) D3S.s = 0; else break; } else D3S.s++;
      const wait = 1000 / +$("#d3-fps").value - (performance.now() - t0);
      if (wait > 0) await new Promise((res) => setTimeout(res, wait));
    }
    D3S.playing = false; $("#d3-play").innerHTML = icon("i-play");
  }
  /** all views side by side in one image */
  function d3Snapshot(scale = 1) {
    const vs = D3S.vps.filter((vp) => vp.view && vp.view.model); if (!vs.length) return null;
    const shots = vs.map((vp) => { const a = vp.view.active; vp.view.active = false; const c = vp.view.snapshot(scale); vp.view.active = a; vp.view.render(); return { c, r: vp.el.getBoundingClientRect() }; });
    if (shots.length === 1) return shots[0].c.toDataURL("image/png");
    const g0 = $("#d3-grid").getBoundingClientRect(), k = shots[0].c.width / shots[0].r.width;
    const out = document.createElement("canvas"); out.width = Math.round(g0.width * k); out.height = Math.round(g0.height * k);
    const g = out.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, out.width, out.height);
    for (const s of shots) g.drawImage(s.c, Math.round((s.r.left - g0.left) * k), Math.round((s.r.top - g0.top) * k));
    return out.toDataURL("image/png");
  }
  function closeD3(label) {
    S.d3.delete(label); D3S.playing = false;
    D3S.vps.forEach((vp, i) => {
      if (vp.label !== label) return;
      vp.label = null; vp.items = []; vp.probe = null;
      const other = [...S.d3.keys()][0];
      if (other) d3Assign(i, other); else if (vp.view) { vp.view.model = null; vp.view.render(); }
    });
    $("#d3-empty").hidden = S.d3.size > 0; d3VpSelects(); d3Focus(D3S.active); renderTree(); renderTabs();
  }

  // ---- fringe dialog
  function openFringe() {
    const v = d3vp() && d3vp().view, r = d3cur(); if (!v || !r) return;
    $$('input[name="fr-mode"]').forEach((x) => (x.checked = x.value === D3S.rangeMode));
    const k = v.unit.k; $("#fr-min").value = d3Fmt(v.range[0] * k); $("#fr-max").value = d3Fmt(v.range[1] * k); $("#fr-unit").textContent = v.unit.label;
    $("#fr-same").checked = D3S.sameRange; $("#fr-levels").value = D3S.levels;
    $("#fr-cmap").innerHTML = Object.entries(BVD3View.CMAPS).map(([key, c]) => `<option value="${key}">${escapeHtml(c.label)}</option>`).join("") + `<option value="custom">Custom (below)</option>`;
    $("#fr-cmap").value = D3S.cmap; $("#fr-rev").checked = D3S.reverse;
    if (D3S.custom) $$("#fr-custom input").forEach((x, i) => (x.value = D3S.custom[i] || x.value));
    $("#fr-above").checked = !!D3S.above; if (D3S.above) $("#fr-abovec").value = rgbHex(D3S.above);
    $("#fr-below").checked = !!D3S.below; if (D3S.below) $("#fr-belowc").value = rgbHex(D3S.below);
    $("#fr-fmt").value = D3S.fmt; $("#fr-dec").value = D3S.dec; $("#fr-bg").value = D3S.bg; $("#fr-bgc").value = D3S.bgc;
    frPreview(); $("#d3fringe").showModal();
  }
  function frPreview() {
    const cv = $("#fr-prev"), g = cv.getContext("2d");
    const name = $("#fr-cmap").value, stops = name === "custom" ? $$("#fr-custom input").map((x) => x.value) : BVD3View.CMAPS[name].stops;
    const L = BVD3View.lut(stops, $("#fr-rev").checked), n = +$("#fr-levels").value || 256;
    for (let x = 0; x < cv.width; x++) { const t = n < 256 ? (Math.floor((x / cv.width) * n) + 0.5) / n : x / cv.width, i = Math.round(t * 255) * 4; g.fillStyle = `rgb(${L[i]},${L[i + 1]},${L[i + 2]})`; g.fillRect(x, 0, 1, cv.height); }
  }
  async function applyFringe() {
    const v = d3vp() && d3vp().view, r = d3cur(); if (!v || !r) return;
    const mode = $$('input[name="fr-mode"]').find((x) => x.checked).value;
    D3S.sameRange = $("#fr-same").checked; D3S.levels = +$("#fr-levels").value;
    D3S.cmap = $("#fr-cmap").value; D3S.reverse = $("#fr-rev").checked; D3S.custom = $$("#fr-custom input").map((x) => x.value);
    D3S.above = $("#fr-above").checked ? hexRGB($("#fr-abovec").value) : null; D3S.below = $("#fr-below").checked ? hexRGB($("#fr-belowc").value) : null;
    D3S.fmt = $("#fr-fmt").value; D3S.dec = +$("#fr-dec").value; D3S.bg = $("#fr-bg").value; D3S.bgc = $("#fr-bgc").value;
    if (mode === "manual") {
      const a = parseFloat($("#fr-min").value), b = parseFloat($("#fr-max").value);
      if (!(Number.isFinite(a) && Number.isFinite(b) && b > a)) { status("Range: enter min < max", "err"); return false; }
      const res = d3Res(r), k = res.dim && res.dim !== "none" && res.key !== "thkp" ? U.toSI(r.system, U.D[res.dim]) : 1;
      D3S.range = [(a / v.unit.k) * k, (b / v.unit.k) * k];
    }
    if (mode === "all") await d3ScanAll();
    D3S.rangeMode = mode; saveD3(); d3UpdateLook();
    return true;
  }
  function d3UpdateLook() {
    D3S.vps.forEach((vp) => { if (vp.view) { d3ApplyLook(vp.view); vp.view.fmt = d3Fmt; } });
    const name = D3S.cmap, stops = name === "custom" && D3S.custom ? D3S.custom : (BVD3View.CMAPS[name] || BVD3View.CMAPS.lsprepost).stops;
    const st = (D3S.reverse ? stops.slice().reverse() : stops);
    $("#d3-cmapprev").style.background = `linear-gradient(90deg, ${st.join(",")})`;
    d3Update();
  }

  // ---- logos (report form) as images for plots and views
  const logoCache = new Map();
  function logoImages() {
    const out = [];
    for (const k of ["supplier", "customer"]) {
      const l = S.project[k]; if (!l || !l.data) continue;
      if (!logoCache.has(l.data)) { const im = new Image(); im.onload = () => { D3S.vps.forEach((vp) => vp.view && vp.view.render()); S.pages.forEach((pg) => pg.panels.forEach((p) => p.plot.draw())); }; im.src = l.data; logoCache.set(l.data, im); }
      out.push(logoCache.get(l.data));
    }
    return out;
  }

  // ------------------------------------------------------------- wiring
  function menu(btnSel, menuSel) {
    $(btnSel).onclick = (e) => {
      e.stopPropagation(); const m = $(menuSel), was = m.hidden; $$(".menu").forEach((x) => (x.hidden = true)); m.hidden = !was;
      if (m.hidden) return;
      // the toolbar clips its overflow, so place the menu against the window, under its button group
      const anchor = (e.currentTarget.closest(".split,.tbwrap") || e.currentTarget).getBoundingClientRect();
      Object.assign(m.style, { position: "fixed", top: `${anchor.bottom + 2}px`, left: "0px", zIndex: 1000 });
      const w = m.offsetWidth;
      m.style.left = `${Math.max(4, Math.min(anchor.left, innerWidth - w - 4))}px`;
    };
  }
  function act(a) {
    $$(".menu").forEach((x) => (x.hidden = true));
    ({ "open-files": () => $("#fileinput").click(), "open-folder": () => $("#dirinput").click(), "import-csv": () => $("#csvinput").click(),
      "open-session": () => $("#sessinput").click(), "export-png": () => download(`${safe(page().title)}.png`, pagePNG()),
      "export-csv": exportCSV, "export-report": () => showView("report"), "export-pptx": () => { showView("report"); generatePPTX(); }, "save-session": saveSession, "clear-tips": () => panel().plot.clearTips() })[a]();
  }

  // ------------------------------------------------------------- menu bar
  function openTool(id) {                       // show a tools section in the right-hand pane
    if (S.view !== "page") showPage(S.cur);
    if (S.settings.hideRight) togglePane("hideRight");
    const a = $(`#${id}`); a.classList.add("open"); a.scrollIntoView({ block: "nearest" });
  }
  function setTheme(t) { S.settings.theme = t; saveSettings(); if (S.view === "d3") d3Update(); }
  function buildMenus() {
    const clk = (q) => () => { const b = $(q); if (b) b.click(); };
    const d3lay = (k) => () => { showView("d3"); clk(`[data-d3lay="${k}"]`)(); };
    const plotLay = (k) => () => { if (S.view !== "page") showPage(S.cur); setLayout(k); };
    const M = [
      ["File", [["Open result files…", "Ctrl+O", () => act("open-files")], ["Open folder of runs…", "", () => act("open-folder")], ["Import CSV curves…", "", () => act("import-csv")],
        null, ["Open session…", "", () => act("open-session")], ["Save session", "Ctrl+S", saveSession], null, ["Batch…", "", openBatch], null,
        ["Export plot page as PNG", "", () => act("export-png")], ["Export curves as CSV", "Ctrl+E", () => act("export-csv")],
        ["Export report as HTML…", "", () => { showView("report"); generateReport(); }], ["Export report as PowerPoint…", "", () => { showView("report"); generatePPTX(); }]]],
      ["Edit", [["Select all curves", "", clk("#cv-selall")], ["Copy curves to page…", "", clk("#cv-copy")], ["Delete selected curves", "Del", clk("#cv-del")], ["Remove all curves", "", clk("#cv-clear")],
        null, ["Clear data tips", "", () => act("clear-tips")], ["Project title and logos…", "", () => showView("report")]]],
      ["View", [["Light theme", "", () => setTheme("light"), () => S.settings.theme === "light"], ["Dark theme", "", () => setTheme("dark"), () => S.settings.theme === "dark"], null,
        ["Explorer pane", "[", () => togglePane("hideLeft"), () => !document.body.classList.contains("hide-left")],
        ["Tools pane", "]", () => togglePane("hideRight"), () => !document.body.classList.contains("hide-right")],
        ["Focus mode", "M", () => toggleFocus()], null,
        ["Grid", "G", clk("#tb-grid"), () => $("#tb-grid").classList.contains("on")], ["Legend", "L", clk("#tb-legend"), () => $("#tb-legend").classList.contains("on")],
        ["Crosshair", "", clk("#tb-cross"), () => $("#tb-cross").classList.contains("on")], ["Fit to data", "F", clk("#tb-fit")]]],
      ["Plot", [["Plot selected entities", "", () => plotSelected()], ["New plot page", "", () => newPage()], null,
        ["Single plot", "", plotLay("1")], ["Side by side", "", plotLay("1x2")], ["Stacked", "", plotLay("2x1")], ["2 × 2 grid", "", plotLay("2x2")], null,
        ["Axes, labels and title…", "", clk("#tb-axes")], ["Colour curves by time", "T", clk("#tb-time")], ["Save page as PNG", "", clk("#tb-shot")]]],
      ["Model", [["Open d3plot…", "", () => act("open-files")], ["D3plot view", "", () => showView("d3")], ["Nodal model view (nodout)", "", () => showView("model")], null,
        ["One view", "", d3lay("1")], ["Two views side by side", "", d3lay("1x2")], ["Two views stacked", "", d3lay("2x1")], ["Four views", "", d3lay("2x2")], null,
        ["Fringe settings…", "", () => { showView("d3"); clk("#d3-fringebtn")(); }], ["Fit model", "F", () => { showView("d3"); clk("#d3-fit")(); }],
        ["Save views as PNG", "", clk("#d3-shot")], ["Add views to report", "", clk("#d3-toreport")]]],
      ["Report", [["Report editor", "", () => showView("report")], ["Refresh preview", "", () => { showView("report"); previewReport(); }], null,
        ["Load PowerPoint template…", "", () => { showView("report"); $("#rp-tplfile").click(); }], null,
        ["Export HTML…", "", () => { showView("report"); generateReport(); }], ["Export PowerPoint…", "", () => { showView("report"); generatePPTX(); }]]],
      ["Tools", [["Filters (SAE J211, Butterworth)…", "", () => openTool("acc-filters")], ["Curve math…", "", () => openTool("acc-math")],
        ["Statistics and crush metrics…", "", () => openTool("acc-measure")], ["Units…", "", () => openTool("acc-units")], ["Curve style…", "", () => openTool("acc-style")], null,
        ["Settings…", "", clk("#rb-settings")]]],
      ["Window", () => [...S.pages.map((pg, i) => [pg.title, "", () => showPage(i), () => S.view === "page" && S.cur === i]),
        null, ["Nodal model view", "", () => showView("model"), () => S.view === "model"], ["D3plot", "", () => showView("d3"), () => S.view === "d3"],
        ["Table", "", () => showView("table"), () => S.view === "table"], ["Report", "", () => showView("report"), () => S.view === "report"]]],
      ["Help", [["Quick help and keys", "", clk("#rb-about")], ["Documentation (GitHub)", "", () => window.open("https://github.com/polynomialconsultant/binview/tree/main/docs", "_blank", "noopener")],
        ["Cite BinView (Zenodo DOI)", "", () => window.open("https://doi.org/10.5281/zenodo.25026136", "_blank", "noopener")]]],
    ];
    const bar = $("#menus"); bar.innerHTML = "";
    let open = null;
    const close = () => { if (open) { open.btn.classList.remove("on"); open.dd.remove(); open = null; } };
    const show = (btn, items) => {
      close();
      const dd = document.createElement("div"); dd.className = "mdrop";
      for (const it of items()) {
        if (!it) { dd.insertAdjacentHTML("beforeend", '<div class="msep"></div>'); continue; }
        const [t, k, f, on] = it, b = document.createElement("button");
        b.innerHTML = `<span class="mck">${on && on() ? "✓" : ""}</span><span class="mt">${escapeHtml(t)}</span><span class="mk">${k || ""}</span>`;
        b.onclick = (e) => { e.stopPropagation(); close(); f(); };
        dd.appendChild(b);
      }
      const r = btn.getBoundingClientRect(); dd.style.left = `${r.left}px`; dd.style.top = `${r.bottom}px`;
      document.body.appendChild(dd); btn.classList.add("on"); open = { btn, dd };
    };
    // check marks and the Window list are worked out each time a menu opens
    M.forEach(([name], i) => {
      const b = document.createElement("button"); b.className = "mb"; b.textContent = name;
      const items = () => (typeof M[i][1] === "function" ? M[i][1]() : M[i][1]);
      b.onclick = (e) => { e.stopPropagation(); if (open && open.btn === b) close(); else show(b, items); };
      b.onmouseenter = () => { if (open && open.btn !== b) show(b, items); };
      bar.appendChild(b);
    });
    document.addEventListener("click", close);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
    window.addEventListener("resize", close);
  }
  function init() {
    { const saved = store.get("bv.settings", {});
      // settings from before v3: keep look & layout choices, take the new unit defaults (kN · mm · ms · kg)
      if ((saved.sv || 0) < 3) { delete saved.preset; delete saved.defsys; saved.sv = 3; }
      // v4 (desktop look): light theme and the standard blue accent are the new defaults
      if ((saved.sv || 0) < 4) { delete saved.theme; delete saved.accent; delete saved.tbCollapsed; saved.sv = 4; }
      delete saved.details;
      Object.assign(S.settings, saved); store.set("bv.settings", S.settings); }
    applySettings();
    $("#solver").innerHTML = Object.entries(SOLVERS).map(([k, v]) => `<option value="${k}">${escapeHtml(v.label)}</option>`).join("");
    $("#solver").onchange = (e) => {
      S.settings.solver = e.target.value; const p = solverProfile();
      if (p.sys && p.sys !== S.settings.defsys) { S.settings.defsys = p.sys; status(`${p.label}: new runs open in ${U.SYSTEMS.find((s) => s.key === p.sys).label} – change under ⚙ Settings`); }
      saveSettings(); applySolver();
    };
    $("#defsys").innerHTML = U.SYSTEMS.map((s) => `<option value="${s.key}">${escapeHtml(s.label)}</option>`).join("");
    $("#st-preset").innerHTML = Object.entries(PRESETS).map(([k, v]) => `<option value="${k}">${escapeHtml(v.label)}</option>`).join("");

    // ribbon
    $("#rb-open").onclick = () => $("#fileinput").click();
    menu("#rb-open-caret", "#m-open"); menu("#rb-export", "#m-export"); menu("#tb-pointer-caret", "#m-tips");
    $$("[data-act]").forEach((b) => (b.onclick = () => act(b.dataset.act)));
    document.addEventListener("click", (e) => { if (!e.target.closest(".menu,.split,.tbwrap")) $$(".menu").forEach((x) => (x.hidden = true)); });
    addEventListener("resize", () => $$(".menu").forEach((x) => (x.hidden = true)));
    $("#rb-save").onclick = saveSession;
    $("#rb-plot").onclick = () => plotSelected();
    $("#rb-report").onclick = () => showView("report");
    $("#projchip").onclick = () => showView("report");
    buildMenus();
    applySolver();
    $("#rb-settings").onclick = () => {
      $$('input[name="st-theme"]').forEach((r) => (r.checked = r.value === S.settings.theme));
      $$("#st-accent button").forEach((b) => b.classList.toggle("on", b.dataset.acc === S.settings.accent));
      $("#defsys").value = S.settings.defsys; $("#st-preset").value = S.settings.preset; $("#settingsdlg").showModal();
    };
    $$('input[name="st-theme"]').forEach((r) => (r.onchange = () => { S.settings.theme = r.value; saveSettings(); }));
    $$("#st-accent button").forEach((b) => (b.onclick = () => { S.settings.accent = b.dataset.acc; $$("#st-accent button").forEach((x) => x.classList.toggle("on", x === b)); saveSettings(); }));
    const logosInfo = () => { const pr = S.project, n = ["supplier", "customer"].filter((k) => pr[k] && pr[k].data); $("#st-logos").textContent = n.length ? `saved: ${n.join(" and ")}` : "none saved – add them in the Report tab"; $("#st-clearlogos").disabled = !n.length; };
    $("#rb-settings").addEventListener("click", logosInfo);
    $("#st-clearlogos").onclick = () => { S.project.supplier = null; S.project.customer = null; saveProject(); logosInfo(); if (S.view === "report") openReport(); status("Saved logos removed"); };
    $("#defsys").onchange = (e) => { S.settings.defsys = e.target.value; saveSettings(); };
    $("#st-preset").onchange = (e) => { S.settings.preset = e.target.value; S.pages.forEach((pg) => pg.panels.forEach((q) => { q.unitSel = {}; q.plot.view = null; })); saveSettings(); renderSide(); };
    $("#st-close").onclick = () => $("#settingsdlg").close();
    $("#rb-about").onclick = () => $("#aboutdlg").showModal();
    $("#bt-dir").onchange = (e) => { BT.files = [...e.target.files]; BT.groups = batchGroups(BT.files); e.target.value = ""; renderBatchRuns(); };
    $("#bt-pick").onclick = () => $("#bt-dir").click();
    $("#bt-run").onclick = startBatch; $("#bt-close").onclick = () => $("#batchdlg").close();
    $("#bt-sessfile").onchange = async (e) => {   // a session remembers the unit system of its runs and its 3D view
      try { const j = JSON.parse(await e.target.files[0].text()), sy = Object.values(j.systems || {})[0]; if (sy && U.SYSTEMS.some((q) => q.key === sy)) $("#bt-sys").value = sy; batchD3Info(j.d3 || null); } catch {}
    };
    $("#bt-src-cur").addEventListener("change", () => batchD3Info(d3Setup()));
    $("#bt-src-file").onchange = $("#bt-src-cur").onchange = () => ($("#bt-sessfile").disabled = !$("#bt-src-file").checked);
    $("#ab-close").onclick = () => $("#aboutdlg").close();

    // files
    // 3D results: LS-DYNA d3plot families and OpenRadioss / OpenCourant animation files (jobA001 …)
    const isMesh = (n) => BVD3.isD3plotName(n) || BVRad.isAnimName(n) || BVOP2.isOP2Name(n);
    // Nastran input decks ride along with an OP2 (its mesh when the OP2 has none, and part names)
    const isDeck = (n) => BVBDF.isDeckName(n);
    // other files of a Radioss run that are not read (yet): input decks, listings, restarts, time history
    const radAux = (n) => /(_\d{4}\.(rad|out)|_\d{4}_\d{4}\.rst|_TITLES|\.vtk|\.csv)$/i.test(n) ||
      /\.(f06|f04|log|err|bug|neu|L1[A-Z]|h5|xdb|out|rst|k|key|txt|md|json|png|jpg|pdf)$/i.test(n) || isDeck(n);
    // Radioss time histories (jobT01, restart continuations jobT02 …), grouped per folder and job
    const thGroups = (list) => {
      const g = new Map();
      for (const f of list) {
        const rel = f.webkitRelativePath || f._rel || "", dir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "";
        const pre = BVRadTH.prefix(f.name), key = `${dir}|${pre}`;
        if (!g.has(key)) g.set(key, [pre || (dir ? dir.split("/").pop() : "T01"), []]);
        g.get(key)[1].push(f);
      }
      return [...g.values()];
    };
    const openAny = (all) => {
      const d3 = all.filter((x) => isMesh(x.name) || isDeck(x.name)), th = all.filter((x) => BVRadTH.isName(x.name)),
        bin = all.filter((x) => !isMesh(x.name) && !radAux(x.name) && !BVRadTH.isName(x.name));
      if (th.length) openRuns(thGroups(th));
      if (bin.length) openRuns(groupFiles(bin));
      if (d3.length) openD3(d3groups(d3));
    };
    $("#fileinput").onchange = (e) => { const f = [...e.target.files]; e.target.value = ""; openAny(f); };
    $("#dirinput").onchange = (e) => { const f = [...e.target.files].filter((x) => /^binout\d*$/i.test(x.name) || isMesh(x.name) || isDeck(x.name) || BVRadTH.isName(x.name)); e.target.value = ""; if (!f.length) return status("No binout, d3plot or Radioss (A001 …, T01) files in that folder", "err"); openAny(f); };
    $("#csvinput").onchange = (e) => { importCSV([...e.target.files]); e.target.value = ""; };
    $("#sessinput").onchange = (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) loadSession(f); };
    document.addEventListener("dragover", (e) => { e.preventDefault(); document.body.classList.add("dropping"); });
    document.addEventListener("dragleave", (e) => { if (!e.relatedTarget) document.body.classList.remove("dropping"); });
    document.addEventListener("drop", async (e) => {
      e.preventDefault(); document.body.classList.remove("dropping");
      const files = await droppedFiles(e.dataTransfer);
      const csv = files.filter((f) => /\.csv$/i.test(f.name)), bin = files.filter((f) => /^binout\d*$/i.test(f.name)), ses = files.filter((f) => /bvsession|\.json$/i.test(f.name));
      const d3 = files.filter((f) => isMesh(f.name) || isDeck(f.name)), th = files.filter((f) => BVRadTH.isName(f.name));
      if (th.length) openRuns(thGroups(th));
      if (csv.length) importCSV(csv); if (bin.length) openRuns(groupFiles(bin)); if (ses.length) loadSession(ses[0]); if (d3.length) openD3(d3groups(d3));
      if (!csv.length && !bin.length && !ses.length && !d3.length && !th.length) status("Drop binout, d3plot or Radioss (A001 …, T01) files, a folder containing them, CSV or a session file", "err");
    });

    // d3plot view
    $("#d3-sys") && ($("#d3-sys").innerHTML = U.SYSTEMS.map((x) => `<option value="${x.key}">${escapeHtml(x.label)}</option>`).join(""));
    $("#d3-nav").innerHTML = Object.entries(BVD3View.NAV).map(([k, n]) => `<option value="${k}" title="${escapeHtml(n.hint)}">${escapeHtml(n.label)}</option>`).join("");
    const navHint = () => ($("#d3-navhint").textContent = `${BVD3View.NAV[D3S.nav].hint}. Always: wheel = zoom at cursor, middle-click or Alt+click = rotation centre, double-click = fit.`);
    $("#d3-nav").value = D3S.nav; navHint(); $("#d3-nav").onchange = (e) => { D3S.nav = e.target.value; saveD3(); navHint(); };
    $$("[data-d3lay]").forEach((b) => (b.onclick = () => d3Layout(b.dataset.d3lay)));
    $("#d3-model").onchange = (e) => d3Assign(D3S.active, e.target.value);
    $("#d3-result").onchange = (e) => { D3S.key = e.target.value; D3S.allRange = null; if (D3S.rangeMode !== "state") D3S.rangeMode = "state"; d3Update(); };
    $("#d3-layer").onchange = (e) => { D3S.layer = e.target.value; D3S.allRange = null; if (D3S.rangeMode === "all") D3S.rangeMode = "state"; d3Update(); };
    $("#d3-scale").oninput = (e) => { const k = parseFloat(e.target.value); D3S.scale = Number.isFinite(k) ? k : 1; D3S.vps.forEach((vp) => { if (vp.view) { vp.view.scale = D3S.scale; vp.view.render(); } }); };
    $("#d3-fringebtn").onclick = openFringe;
    $("#fr-apply").onclick = async () => { if (await applyFringe()) $("#d3fringe").close(); };
    $("#fr-close").onclick = () => $("#d3fringe").close();
    ["#fr-cmap", "#fr-rev", "#fr-levels"].forEach((q) => ($(q).oninput = frPreview));
    $$("#fr-custom input").forEach((x) => (x.oninput = () => { $("#fr-cmap").value = "custom"; frPreview(); }));
    $("#fr-usecustom").onclick = () => { $("#fr-cmap").value = "custom"; frPreview(); };
    ["#fr-min", "#fr-max"].forEach((q) => ($(q).onfocus = () => ($$('input[name="fr-mode"]').find((x) => x.value === "manual").checked = true)));
    $("#d3-edges").onclick = () => { const v = d3vp() && d3vp().view; if (!v) return; D3S.edges = !v.edges; D3S.vps.forEach((vp) => { if (vp.view) { vp.view.edges = D3S.edges; vp.view.render(); } }); $("#d3-edges").classList.toggle("on", D3S.edges); };
    $("#d3-view").onchange = (e) => { const v = d3vp() && d3vp().view; if (v) v.setView(e.target.value); };
    $("#d3-fit").onclick = () => { const v = d3vp() && d3vp().view; if (v) v.fit(); };
    $("#d3-linkcam").onclick = () => { D3S.linkCam = !D3S.linkCam; $("#d3-linkcam").classList.toggle("on", D3S.linkCam); };
    $("#d3-linktime").onclick = () => { D3S.linkTime = !D3S.linkTime; $("#d3-linktime").classList.toggle("on", D3S.linkTime); d3Update(); };
    $("#d3-shot").onclick = () => { const u = d3Snapshot(2); if (u) download(`${safe(d3vp().label)}_${safe($("#d3-result").selectedOptions[0]?.text)}_state${D3S.s + 1}.png`, u); };
    $("#d3-toreport").onclick = () => {
      const u = d3Snapshot(2); if (!u) return;
      const res = $("#d3-result").selectedOptions[0]?.text || "", labels = D3S.vps.filter((vp) => vp.label).map((vp) => vp.label);
      S.attachments.push({ kind: "image", title: `${labels.join(" vs ")} – ${res}`, caption: $("#d3-time").textContent, data: u, name: `${safe(labels.join("_vs_"))}.png` });
      renderAttachments(); status(`Added the view to the report (${S.attachments.length} attachment(s))`);
    };
    const togglePanel = () => { const pn = $("#d3-panel"); pn.hidden = !pn.hidden; $("#d3-side").classList.toggle("on", !pn.hidden); };
    $("#d3-side").onclick = togglePanel; D3S.togglePanel = togglePanel;
    $$(".d3ptabs [data-pt]").forEach((b) => (b.onclick = () => d3PanelTab(b.dataset.pt)));
    $("#d3-parts").onclick = d3PartsClick;
    $("#d3-parts").ondblclick = (e) => { const row = e.target.closest(".d3p"); if (!row || e.target.closest("[data-eye]") || e.target.type === "color") return; D3S.psel = new Set([+row.dataset.pi]); d3PartAction("only"); };
    $("#d3-parts").oninput = (e) => { if (e.target.type !== "color") return; const pi = +e.target.closest(".d3p").dataset.pi, c = hexRGB(e.target.value); d3AllViews((v) => v.setPartColor(pi, c)); };
    $$(".pact [data-pa]").forEach((b) => (b.onclick = () => d3PartAction(b.dataset.pa)));
    $("#d3-alpha").oninput = () => { const a = +$("#d3-alpha").value, r = d3cur(); if (!r) return; const tr = r.d.parts.filter((p) => d3vp().view.partOpacity(p.index) < 0.995).map((p) => p.index); if (tr.length) d3AllViews((v) => v.setPartOpacity(tr, a)); };
    $$(".phead [data-sort]").forEach((h) => (h.onclick = () => { D3S.psort = h.dataset.sort; renderD3Parts(); }));
    $("#d3-morebtn").onclick = (e) => { e.stopPropagation(); $("#d3-more").hidden = !$("#d3-more").hidden; $("#d3-morebtn").classList.toggle("on", !$("#d3-more").hidden); };
    document.addEventListener("mousedown", (e) => { if (!$("#d3-more").hidden && !e.target.closest("#d3-more, #d3-morebtn")) { $("#d3-more").hidden = true; $("#d3-morebtn").classList.remove("on"); } });
    { // panel width by dragging its left edge
      let drag = null;
      $("#d3-pgrip").onmousedown = (e) => { drag = { x: e.clientX, w: $("#d3-panel").offsetWidth }; e.preventDefault(); };
      window.addEventListener("mousemove", (e) => { if (drag) $("#v-d3").style.setProperty("--d3pw", `${Math.max(200, Math.min(560, drag.w - (e.clientX - drag.x)))}px`); });
      window.addEventListener("mouseup", () => (drag = null));
    }
    $("#d3-pl").onclick = () => togglePane("hideLeft"); $("#d3-pr").onclick = () => togglePane("hideRight"); $("#d3-focus").onclick = () => toggleFocus();
    $$("#d3-tool button").forEach((b) => (b.onclick = () => { D3S.tool = b.dataset.tool; D3S.pending = Object.assign([], { vp: null }); $$("#d3-tool button").forEach((x) => x.classList.toggle("on", x === b)); d3PendingHint(); D3S.vps.forEach((vp) => vp.view && vp.view.render()); }));
    $$("#d3-drag button").forEach((b) => (b.onclick = () => { D3S.drag = b.dataset.drag; $$("#d3-drag button").forEach((x) => x.classList.toggle("on", x === b)); D3S.vps.forEach((vp) => vp.view && (vp.view.navTool = D3S.drag)); }));
    $("#d3-mclear").onclick = () => { const vp = d3vp(); if (vp) { vp.items = []; vp.view.render(); renderD3Meas(); } };
    $("#d3-pfilter").onkeydown = (e) => { if (e.key === "Enter") { D3S.psel = new Set(D3S.pshown || []); renderD3Parts(); } };
    $("#d3-sys").onchange = (e) => { const r = d3cur(); if (r) { r.system = e.target.value; D3S.allRange = null; d3Update(); } };
    $("#d3-pfilter").oninput = renderD3Parts;
    $("#d3-state").oninput = (e) => d3Step(+e.target.value);
    $("#d3-first").onclick = () => d3Step(0); $("#d3-prev").onclick = () => d3Step(D3S.s - 1); $("#d3-next").onclick = () => d3Step(D3S.s + 1);
    $("#d3-last").onclick = () => { const r = d3cur(); if (r) d3Step(r.d.states.length - 1); };
    $("#d3-play").onclick = d3Play;
    d3UpdateLook();

    // explorer / entities
    $("#ents").onclick = entClick;
    $("#ents").ondblclick = (e) => { if (e.target.closest(".er")) plotSelected(); };
    $("#entfilter").oninput = filterEntities;
    $("#addcurve").onclick = () => plotSelected();

    // plot toolbar
    $("#tb-2d").onclick = () => showPage(S.cur);
    $("#tb-3d").onclick = () => showView("model");
    for (const m of ["pointer", "zoom", "pan", "note"]) $(`#tb-${m}`).onclick = () => setMode(m);
    $("#tb-fit").onclick = () => panel().plot.fit();
    $("#tb-axes").onclick = () => openAxes("x");
    $("#tb-shot").onclick = () => download(`${safe(page().title)}.png`, pagePNG());
    $("#tb-grid").onclick = () => togglePlot("grid");
    $("#tb-legend").onclick = () => togglePlot("legend");
    $("#tb-cross").onclick = () => togglePlot("crosshair");
    $("#tb-time").onclick = () => togglePlot("timeColor");
    $("#tb-layout").onchange = (e) => setLayout(e.target.value);
    $$(".toolbar [data-layout]").forEach((b) => (b.onclick = () => setLayout(b.dataset.layout)));
    $("#tb-aspect").onchange = (e) => { S.settings.aspect = e.target.value; store.set("bv.settings", S.settings); applyPanes(); };
    $("#tb-left").onclick = () => togglePane("hideLeft");
    $("#tb-right").onclick = () => togglePane("hideRight");
    $("#tb-focus").onclick = () => toggleFocus();
    new ResizeObserver(sizePlots).observe($("#plotarea"));

    // bottom panels
    $$(".btabs button").forEach((b) => (b.onclick = () => {
      $$(".btabs button").forEach((x) => x.classList.toggle("on", x === b));
      for (const k of ["stats", "ins", "info"]) $(`#bp-${k}`).hidden = k !== b.dataset.bt;
    }));
    $("#ps-width").onchange = (e) => setStyleOf(activeCurve(), { width: +e.target.value });
    $("#ps-dash").onchange = (e) => setStyleOf(activeCurve(), { dash: e.target.value });
    $("#ps-color").oninput = (e) => setStyleOf(activeCurve(), { color: e.target.value });
    $("#ps-grid").onchange = (e) => { panel().plot.grid = e.target.checked; panel().plot.draw(); renderToolbar(); };
    $("#ps-legend").onchange = (e) => { panel().plot.legend = e.target.checked; panel().plot.draw(); renderToolbar(); };
    $("#ps-time").onchange = (e) => { panel().plot.timeColor = e.target.checked; panel().plot.draw(); renderToolbar(); };
    $("#ps-legreset").onclick = () => { panel().plot.legendPos = null; panel().plot.draw(); };
    $("#pv-host").onclick = () => showView("model");

    // model view
    $("#mv-run").onchange = async (e) => { S.model.run = e.target.value; S.model.data = null; await openModel(); buildPreview(); };
    $("#mv-field").onchange = async (e) => { S.model.field = e.target.value; S.model.data = null; await openModel(); buildPreview(); };
    $$("#v-model [data-view]").forEach((b) => (b.onclick = () => S.mv && S.mv.setView(b.dataset.view)));
    $("#mv-size").oninput = (e) => { if (S.mv) { S.mv.pointSize = +e.target.value; S.mv.draw(); } };
    $("#mv-play").onclick = togglePlay;
    $("#tbl-csv").onclick = exportCSV;

    // right panel
    $$(".acc > .ah").forEach((h) => (h.onclick = () => h.parentElement.classList.toggle("open")));
    $("#cv-add").onclick = () => plotSelected();
    $("#cv-clear").onclick = () => { const p = panel(); p.curves = []; p.colors.clear(); p.axis.clear(); p.styles.clear(); S.sel = []; renderCurves(); refreshPlot(); };
    $("#cv-selall").onclick = selectAllCurves; $("#cv-del").onclick = deleteSelected; $("#cv-copy").onclick = copyToPanel;
    $("#f-type").onchange = renderFilterParams; renderFilterParams();
    $("#f-apply").onclick = applyFilter; $("#f-reset").onclick = resetFilter;
    $("#op").innerHTML = Object.keys(MATH).map((k) => `<option>${k}</option>`).join("");
    $("#op").onchange = renderMathParams; renderMathParams();
    $("#apply").onclick = applyMath; $("#stats").onclick = showStats; $("#crush").onclick = showCrush;
    $("#clearout").onclick = () => ($("#out").textContent = "");
    $("#u-run").onchange = (e) => { S.unitRun = e.target.value; renderUnits(); };
    $("#u-sys").onchange = async (e) => {
      const label = $("#u-run").value, r = S.runs.get(label); if (!r) return;
      r.system = e.target.value; await runInsights(label); renderInsights(); renderTree();
      if (S.model.run === label) { S.model.data = null; buildPreview(); }
      status(`${label}: model units ${U.SYSTEMS.find((s) => s.key === r.system).label}. Curves plotted from now on use it.`);
    };
    for (const ax of ["x", "y", "y2"]) $(`#u-${ax}`).onchange = (e) => { const p = panel(); p.unitSel[ax] = e.target.value; p.plot.view = null; refreshPlot(p); };

    // style popover / dialogs
    $("#sp-color").oninput = (e) => setStyle({ color: e.target.value });
    $("#stylepop").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; if (b.dataset.dash) setStyle({ dash: b.dataset.dash }); if (b.dataset.width) setStyle({ width: +b.dataset.width }); if (b.dataset.col) setStyle({ color: b.dataset.col }); };
    document.addEventListener("mousedown", (e) => { if (!$("#stylepop").hidden && !e.target.closest("#stylepop, .swatch")) $("#stylepop").hidden = true; });
    $("#ax-apply").onclick = () => { if (applyAxes()) $("#axesdlg").close(); };
    $("#ax-auto").onclick = () => $$("#axesdlg .mn, #axesdlg .mx").forEach((el) => (el.value = ""));
    $("#ax-cancel").onclick = () => $("#axesdlg").close();
    $("#axesdlg").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); if (applyAxes()) $("#axesdlg").close(); } });

    // report view
    ["#rp-checks", "#rp-notes", "#rp-hidesup"].forEach((q) => $(q).addEventListener("change", () => { renderSlides(); previewReport(); }));
    $$('input[name="rp-layout"]').forEach((r) => r.addEventListener("change", () => { renderSlides(); previewReport(); }));
    $("#rp-preview").onclick = () => { renderSlides(); previewReport(); }; $("#rp-gen").onclick = generateReport; $("#rp-pptx").onclick = generatePPTX;
    for (const k of ["customer", "supplier"]) $(`#rp-${k}`).onchange = async (e) => { const f = e.target.files[0]; e.target.value = ""; if (!f) return; readReportForm(); S.project[k] = { name: f.name, data: await shrinkLogo(f) }; saveProject(); openReport(); };
    $("#rp-logoson").onchange = (e) => { S.settings.logosOn = e.target.checked; store.set("bv.settings", S.settings); renderProjectChip(); };
    $("#rp-tplfile").onchange = async (e) => {
      const f = e.target.files[0]; e.target.value = ""; if (!f) return;
      readReportForm();
      try { S.template = await BVTemplate.parsePPTX(f); S.templateBuf = await f.arrayBuffer(); $("#rp-hidesup").checked = S.template.pics.some((q) => q.y < 20 && q.w <= 40); $("#rp-slides").checked = true;
        status(`Template ${f.name}: ${Object.keys(S.template.colors).length} colours, ${S.template.pics.length} graphic(s)`); }
      catch (err) { status(`${f.name}: ${err.message}`, "err"); }
      openReport();
    };
    $("#rp-attfile").onchange = async (e) => { const f = [...e.target.files]; e.target.value = ""; await addAttachments(f); };

    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); saveSession(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") { e.preventDefault(); $("#fileinput").click(); return; }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e") { e.preventDefault(); exportCSV(); return; }
      if (e.key === "Escape" && document.body.classList.contains("focus")) { toggleFocus(false); return; }
      if (S.view === "d3" && !/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) {
        if (e.key === "ArrowRight") { d3Step(D3S.s + 1); e.preventDefault(); return; }
        if (e.key === "ArrowLeft") { d3Step(D3S.s - 1); e.preventDefault(); return; }
        if (e.key === " ") { d3Play(); e.preventDefault(); return; }
        if (e.key === "m" || e.key === "M") { toggleFocus(); return; }
        if (e.key === "[") { togglePane("hideLeft"); return; }
        if (e.key === "]") { togglePane("hideRight"); return; }
        if (e.key === "f" || e.key === "F") { const v = d3vp() && d3vp().view; if (v) v.fit(); return; }
        if (e.key === "p" || e.key === "P") { D3S.togglePanel(); return; }
      }
      if (/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || S.view !== "page") return;
      if (e.key === "m" || e.key === "M") { toggleFocus(); return; }
      if (e.key === "[") { togglePane("hideLeft"); return; }
      if (e.key === "]") { togglePane("hideRight"); return; }
      if (e.key === "Delete" || e.key === "Backspace") { if (S.sel.length) { deleteSelected(); e.preventDefault(); } }
      else if ((e.ctrlKey || e.metaKey) && e.key === "a") { selectAllCurves(); e.preventDefault(); }
      else if (e.key === "f") panel().plot.fit(); else if (e.key === "g") togglePlot("grid"); else if (e.key === "l") togglePlot("legend"); else if (e.key === "t") togglePlot("timeColor");
    });
    setInterval(() => { const m = performance.memory; $("#mem").textContent = m ? `Memory: ${Math.round(m.usedJSHeapSize / 1048576)} MB` : "Memory: n/a"; }, 3000);

    renderProjectChip(); renderTree(); renderInsights();
    applyPanes();
    newPage("Plot 1");
    buildPreview();
  }

  async function droppedFiles(dt) {
    const items = [...(dt.items || [])].map((i) => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    if (!items.length) return [...dt.files];
    const outF = [];
    async function walk(entry, path) {
      if (entry.isFile) { const f = await new Promise((res, rej) => entry.file(res, rej)); f._rel = path + f.name; outF.push(f); }
      else if (entry.isDirectory) { const reader = entry.createReader(); let batch; do { batch = await new Promise((res, rej) => reader.readEntries(res, rej)); for (const e of batch) await walk(e, path + entry.name + "/"); } while (batch.length); }
    }
    for (const e of items) await walk(e, "");
    return outF;
  }

  Object.assign(S, { runBatch, batchGroups, groupKinds, unitSystems: () => U.SYSTEMS.map((q) => [q.key, q.label]), BT, loadModel, d3Setup, d3History, sessionObject, ZipSink, evalRecipe, openRuns, groupFiles, selectComp, plotSelected, applyMath, applyFilter, resetFilter, showStats, showCrush, newPage, showPage, showView,
    page, panel, selected, renderCurves, refreshPlot, addCurve, setLayout, setMode, openAxes, applyAxes, openStyle, setStyle, styleOf, setStyleOf,
    buildReport, previewReport, generateReport, generatePPTX, renderPageAt, openD3, d3Assign, d3Layout, d3Update, d3Step, D3S, d3Snapshot, applyFringe, openFringe, addAttachments, saveSession, loadSession, pagePNG, plotEvidence, unitFor, renderSide, activeCurve });
  document.addEventListener("DOMContentLoaded", init);
})();
