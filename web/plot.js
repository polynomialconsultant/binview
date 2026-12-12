/* BinView canvas plotter. No dependencies.
 * Left + right y axes, display units, time-coloured curves.
 * Drag = box zoom, Shift+drag = pan, wheel = zoom at cursor, double-click = fit.
 */
const BVPlot = (() => {
  "use strict";

  function niceStep(span, n) {
    const raw = span / Math.max(1, n), p = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p;
    return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
  }
  function ticks(lo, hi, n) {
    if (!(hi > lo)) return [lo];
    const s = niceStep(hi - lo, n), out = [];
    for (let v = Math.ceil(lo / s) * s; v <= hi + s * 1e-9; v += s) out.push(Math.abs(v) < s * 1e-9 ? 0 : v);
    return out;
  }
  function axisExp(lo, hi) {
    const m = Math.max(Math.abs(lo), Math.abs(hi));
    if (!m || (m >= 1e-2 && m < 1e5)) return 0;
    return 3 * Math.floor(Math.log10(m) / 3);
  }
  function fmtTick(v, exp, step) {
    const s = v / Math.pow(10, exp), st = step / Math.pow(10, exp);
    return s.toFixed(Math.max(0, Math.min(6, -Math.floor(Math.log10(st) + 1e-9))));
  }
  const SUP = { "-": "⁻", 0: "⁰", 1: "¹", 2: "²", 3: "³", 4: "⁴", 5: "⁵", 6: "⁶", 7: "⁷", 8: "⁸", 9: "⁹" };
  const sup = (n) => String(n).split("").map((c) => SUP[c] ?? c).join("");
  // perceptually ordered colour map for time encoding (viridis-like)
  const CMAP = [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]];
  function cmap(f) {
    f = Math.min(1, Math.max(0, f)) * (CMAP.length - 1);
    const i = Math.min(CMAP.length - 2, Math.floor(f)), r = f - i, a = CMAP[i], b = CMAP[i + 1];
    return `rgb(${a.map((v, k) => Math.round(v + (b[k] - v) * r)).join(",")})`;
  }

  const DASH = { solid: [], dash: [8, 4], dot: [1.5, 3.5], dashdot: [9, 3.5, 2, 3.5] };

  class Plot {
    constructor(container, opts = {}) {
      this.el = container;
      this.canvas = document.createElement("canvas");
      this.canvas.className = "bv-canvas";
      container.appendChild(this.canvas);
      this.series = [];      // {curve, color, visible, axis: "y"|"y2"}
      this.title = opts.title || "";
      this.grid = true; this.legend = true; this.timeColor = false;
      this.units = { x: ["", 1], y: ["", 1], y2: ["", 1] };   // [name, SI per display unit]
      this.labels = { x: null, y: null, y2: null };          // manual overrides
      this.view = null;
      this.active = false;
      this.onReadout = opts.onReadout || (() => {});
      this.onFocus = opts.onFocus || (() => {});
      this.onAxisEdit = opts.onAxisEdit || (() => {});
      this.legendPos = null;
      this.mode = "pointer";   // pointer: click pins a data tip, drag zooms · zoom: drag/click zooms · pan: drag pans
      this.tips = [];          // pinned data tips [{uid, i}]
      this.notes = [];         // text notes [{x, y (SI, on the left axis), text, dx, dy (label offset px)}]
      this.logos = null;       // () => [Image] drawn top-right of the title band
      this.onNoteEdit = opts.onNoteEdit || ((n, done) => { const t = prompt("Note text (empty = delete)", n.text); if (t !== null) done(t); });
      this.crosshair = false;  // horizontal line too
      this.onPick = opts.onPick || (() => {});   // {fx, fy}: legend top-left as a fraction of the plot area; null = top-right
      this.drag = null; this.hover = null;
      this._bind();
      this._ro = new ResizeObserver(() => this.draw());
      this._ro.observe(container);
    }

    theme(print = false) {
      const cs = getComputedStyle(this.el), v = (n, d) => (print ? "" : cs.getPropertyValue(n).trim()) || d;
      return { bg: v("--plot-bg", "#fff"), fg: v("--plot-fg", "#111827"), mute: v("--plot-mute", "#6b7280"),
        grid: v("--plot-grid", "rgba(17,24,39,.08)"), frame: v("--plot-frame", "#374151"), accent: v("--plot-accent", "#1a66c2"),
        font: v("--plot-font", "system-ui, sans-serif") };
    }
    setSeries(series) { this.series = series; this.draw(); }
    fit() { this.view = null; this.draw(); }
    /** Current range of an axis in display units. */
    range(ax) {
      const V = this._V || this.dataBounds();
      return ax === "x" ? [V.x0, V.x1] : ax === "y2" ? [V.z0, V.z1] : [V.y0, V.y1];
    }
    hasY2() { return this.series.some((s) => s.visible && s.axis === "y2"); }

    dataBounds() {
      const ux = this.units.x[1], b = { y: [Infinity, -Infinity], y2: [Infinity, -Infinity] };
      let x0 = Infinity, x1 = -Infinity;
      for (const s of this.series) {
        if (!s.visible) continue;
        const ax = s.axis === "y2" ? "y2" : "y", uy = this.units[ax][1], c = s.curve, bb = b[ax];
        for (let i = 0; i < c.x.length; i++) {
          const x = c.x[i] / ux, y = c.y[i] / uy;
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < bb[0]) bb[0] = y; if (y > bb[1]) bb[1] = y;
        }
      }
      if (!Number.isFinite(x0)) { x0 = 0; x1 = 1; }
      if (x1 === x0) { x0 -= 0.5; x1 += 0.5; }
      const pad = (r) => {
        if (!Number.isFinite(r[0])) return [0, 1];
        if (r[1] === r[0]) { const d = Math.abs(r[0]) * 0.1 || 1; return [r[0] - d, r[1] + d]; }
        const p = (r[1] - r[0]) * 0.05; return [r[0] - p, r[1] + p];
      };
      const y = pad(b.y), z = pad(b.y2);
      return { x0, x1, y0: y[0], y1: y[1], z0: z[0], z1: z[1] };
    }
    autoLabel(ax) {
      if (this.labels[ax]) return this.labels[ax];
      const vis = this.series.filter((s) => s.visible && (ax === "x" || (s.axis === "y2" ? "y2" : "y") === ax));
      const q = new Set(vis.map((s) => (ax === "x" ? s.curve.xq : s.curve.yq) || ""));
      const name = q.size === 1 ? [...q][0] : "";
      const u = this.units[ax][0];
      return u && u !== "–" ? `${name || "Value"} [${u}]` : name;
    }

    draw(target) {
      const dpr = target ? target.scale : (window.devicePixelRatio || 1);
      const cw = target ? target.w : this.el.clientWidth, ch = target ? target.h : this.el.clientHeight;
      if (!cw || !ch) return;
      const cv = target ? target.canvas : this.canvas;
      if (!target) { cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr); cv.style.width = cw + "px"; cv.style.height = ch + "px"; }
      const g = cv.getContext("2d");
      g.setTransform(dpr, 0, 0, dpr, (target?.ox || 0) * dpr, (target?.oy || 0) * dpr);
      // exports (PNG, report, PowerPoint) always use the light print colours, whatever the screen theme
      const T = target ? this.theme(true) : this.theme(), y2 = this.hasY2();
      const L = { l: 74, r: y2 ? 74 : 18, t: this.title ? 36 : 16, b: 48, w: cw, h: ch };
      const V = this.view ? { ...this.dataBounds(), ...this.view } : this.dataBounds();
      if (!target) { this._L = L; this._V = V; }
      const pw = cw - L.l - L.r, ph = ch - L.t - L.b;
      if (pw < 20 || ph < 20) return;
      const sx = (x) => L.l + (x - V.x0) / (V.x1 - V.x0) * pw;
      const syL = (y) => L.t + ph - (y - V.y0) / (V.y1 - V.y0) * ph;
      const syR = (y) => L.t + ph - (y - V.z0) / (V.z1 - V.z0) * ph;

      g.fillStyle = T.bg; g.fillRect(0, 0, cw, ch);
      g.font = `12px ${T.font}`; g.textBaseline = "middle";
      const vis = this.series.filter((s) => s.visible);
      const firstColor = (ax) => (vis.find((s) => (s.axis === "y2" ? "y2" : "y") === ax) || {}).color;

      // grid + ticks
      const xt = ticks(V.x0, V.x1, Math.max(3, Math.floor(pw / 90))), yt = ticks(V.y0, V.y1, Math.max(3, Math.floor(ph / 48)));
      const xe = axisExp(V.x0, V.x1), ye = axisExp(V.y0, V.y1);
      const xs = xt.length > 1 ? xt[1] - xt[0] : 1, ys = yt.length > 1 ? yt[1] - yt[0] : 1;
      g.strokeStyle = T.grid; g.lineWidth = 1;
      g.fillStyle = T.mute; g.textAlign = "center";
      for (const v of xt) {
        const X = Math.round(sx(v)) + 0.5;
        if (this.grid) { g.beginPath(); g.moveTo(X, L.t); g.lineTo(X, L.t + ph); g.stroke(); }
        g.fillText(fmtTick(v, xe, xs), X, L.t + ph + 14);
      }
      g.textAlign = "right";
      const lc = y2 ? firstColor("y") || T.mute : T.mute;
      g.fillStyle = lc;
      for (const v of yt) {
        const Y = Math.round(syL(v)) + 0.5;
        if (this.grid) { g.beginPath(); g.moveTo(L.l, Y); g.lineTo(L.l + pw, Y); g.stroke(); }
        g.fillText(fmtTick(v, ye, ys), L.l - 6, Y);
      }
      g.fillStyle = T.mute;
      if (xe) { g.textAlign = "right"; g.fillText(`×10${sup(xe)}`, L.l + pw, L.t + ph + 30); }
      if (ye) { g.textAlign = "left"; g.fillStyle = lc; g.fillText(`×10${sup(ye)}`, L.l, L.t - 8); }
      if (y2) {
        const zt = ticks(V.z0, V.z1, Math.max(3, Math.floor(ph / 48))), ze = axisExp(V.z0, V.z1), zs = zt.length > 1 ? zt[1] - zt[0] : 1;
        const rc = firstColor("y2") || T.mute;
        g.fillStyle = rc; g.textAlign = "left";
        for (const v of zt) g.fillText(fmtTick(v, ze, zs), L.l + pw + 6, Math.round(syR(v)) + 0.5);
        if (ze) { g.textAlign = "right"; g.fillText(`×10${sup(ze)}`, L.l + pw, L.t - 8); }
      }

      // axis labels
      g.font = `500 12.5px ${T.font}`; g.textAlign = "center"; g.fillStyle = T.fg;
      g.fillText(this.autoLabel("x"), L.l + pw / 2, ch - 12);
      g.save(); g.translate(16, L.t + ph / 2); g.rotate(-Math.PI / 2); g.fillStyle = y2 ? lc : T.fg; g.fillText(this.autoLabel("y"), 0, 0); g.restore();
      if (y2) { g.save(); g.translate(cw - 14, L.t + ph / 2); g.rotate(Math.PI / 2); g.fillStyle = firstColor("y2") || T.fg; g.fillText(this.autoLabel("y2"), 0, 0); g.restore(); }
      if (this.title) { g.font = `600 14px ${T.font}`; g.fillStyle = T.fg; g.fillText(this.title, L.l + pw / 2, 18); }
      g.font = `12px ${T.font}`;

      // curves
      g.save(); g.beginPath(); g.rect(L.l, L.t, pw, ph); g.clip(); g.lineJoin = "round"; g.lineCap = "round";
      let tRange = null;
      const ux = this.units.x[1];
      for (const s of vis) {
        const ax = s.axis === "y2" ? "y2" : "y", uy = this.units[ax][1], sy = ax === "y2" ? syR : syL;
        const { x, y, t } = s.curve, n = x.length;
        g.lineWidth = s.width || 1.8;
        g.setLineDash(this.timeColor && t ? [] : (DASH[s.dash] || []));
        if (this.timeColor && t) {
          let t0 = t[0], t1 = t[n - 1];
          tRange = tRange ? [Math.min(tRange[0], t0), Math.max(tRange[1], t1)] : [t0, t1];
        }
        if (this.timeColor && t && n > 1) {
          const t0 = t[0], t1 = t[n - 1] || 1;
          for (let i = 1; i < n; i++) {
            g.strokeStyle = cmap((t[i] - t0) / (t1 - t0 || 1)); g.beginPath();
            g.moveTo(sx(x[i - 1] / ux), sy(y[i - 1] / uy)); g.lineTo(sx(x[i] / ux), sy(y[i] / uy)); g.stroke();
          }
          continue;
        }
        g.strokeStyle = s.color; g.beginPath();
        let mono = true; for (let i = 1; i < n && mono; i++) if (x[i] < x[i - 1]) mono = false;
        if (mono && n > pw * 4) {
          let col = null, mn = 0, mx = 0, first = true;
          const flush = () => { if (col === null) return; const Y1 = sy(mn), Y2 = sy(mx); if (first) { g.moveTo(col, Y1); first = false; } else g.lineTo(col, Y1); g.lineTo(col, Y2); };
          for (let i = 0; i < n; i++) {
            const X = Math.round(sx(x[i] / ux)), yv = y[i] / uy;
            if (X !== col) { flush(); col = X; mn = mx = yv; } else { if (yv < mn) mn = yv; if (yv > mx) mx = yv; }
          }
          flush();
        } else for (let i = 0; i < n; i++) { const X = sx(x[i] / ux), Y = sy(y[i] / uy); i ? g.lineTo(X, Y) : g.moveTo(X, Y); }
        g.stroke();
      }
      g.setLineDash([]);
      if (this.hover && !target) {
        g.strokeStyle = T.mute; g.setLineDash([3, 3]); g.lineWidth = 1;
        g.beginPath(); g.moveTo(this.hover.X + 0.5, L.t); g.lineTo(this.hover.X + 0.5, L.t + ph); g.stroke(); g.setLineDash([]);
        for (const p of this.hover.pts) { g.fillStyle = T.bg; g.beginPath(); g.arc(p.X, p.Y, 5, 0, 7); g.fill(); g.fillStyle = p.color; g.beginPath(); g.arc(p.X, p.Y, 3.5, 0, 7); g.fill(); }
      }
      g.restore();

      g.strokeStyle = T.frame; g.lineWidth = 1; g.strokeRect(L.l + 0.5, L.t + 0.5, pw, ph);
      if (this.hover && this.crosshair && !target && this.hover.Y !== undefined) {
        g.save(); g.strokeStyle = T.mute; g.setLineDash([3, 3]); g.lineWidth = 1;
        g.beginPath(); g.moveTo(L.l, this.hover.Y + 0.5); g.lineTo(L.l + pw, this.hover.Y + 0.5); g.stroke(); g.restore();
      }
      // pinned data tips
      this.tips = this.tips.filter((tp) => this.series.some((s) => s.curve.uid === tp.uid));
      for (const tp of this.tips) {
        const s = this.series.find((q) => q.curve.uid === tp.uid);
        if (!s || !s.visible || tp.i >= s.curve.length) continue;
        const ax = s.axis === "y2" ? "y2" : "y", uy = this.units[ax][1];
        const xv = s.curve.x[tp.i] / ux, yv = s.curve.y[tp.i] / uy;
        const X = sx(xv), Y = (ax === "y2" ? syR : syL)(yv);
        if (X < L.l - 1 || X > L.l + pw + 1 || Y < L.t - 1 || Y > L.t + ph + 1) continue;
        g.save();
        g.strokeStyle = s.color; g.setLineDash([4, 3]); g.lineWidth = 1.2;
        g.beginPath(); g.moveTo(X, Y); g.lineTo(X, L.t + ph); g.stroke(); g.setLineDash([]);
        g.fillStyle = T.bg; g.lineWidth = 2.5; g.beginPath(); g.arc(X, Y, 5.5, 0, 7); g.fill(); g.stroke();
        g.fillStyle = s.color; g.beginPath(); g.arc(X, Y, 2.5, 0, 7); g.fill();
        g.font = `12.5px ${T.font}`;
        const tu = this.units.x[0], yu = this.units[ax][0];
        const l1 = `X: ${fmtNum(xv)} ${tu}`, l2 = `Y: ${fmtNum(yv)} ${yu}`;
        const w = Math.max(g.measureText(l1).width, g.measureText(l2).width) + 16, h = 40;
        let bx = X + 12, by = Y - h - 10;
        if (bx + w > L.l + pw) bx = X - w - 12;
        if (by < L.t + 2) by = Y + 12;
        g.fillStyle = "rgba(255,255,255,.96)"; g.strokeStyle = "#cbd5e1"; g.lineWidth = 1;
        g.beginPath(); g.roundRect ? g.roundRect(bx, by, w, h, 4) : g.rect(bx, by, w, h); g.fill(); g.stroke();
        g.fillStyle = T.fg; g.textAlign = "left"; g.textBaseline = "middle";
        g.fillText(l1, bx + 8, by + 12); g.fillText(l2, bx + 8, by + 28);
        g.restore();
      }

      // notes
      if (!target) this._noteBoxes = [];
      for (const n of this.notes) {
        const X = sx(n.x / ux), Y = syL(n.y / this.units.y[1]);
        g.save(); g.font = `600 12.5px ${T.font}`;
        const lines = String(n.text).split("\n"), w = Math.max(...lines.map((t) => g.measureText(t).width)) + 16, h = lines.length * 16 + 10;
        const bx = X + (n.dx ?? 30), by = Y + (n.dy ?? -50);
        const ex = Math.max(bx, Math.min(X, bx + w)), ey = Math.max(by, Math.min(Y, by + h));
        g.strokeStyle = n.color || T.fg; g.lineWidth = 1.3;
        g.beginPath(); g.moveTo(X, Y); g.lineTo(ex, ey); g.stroke();
        g.fillStyle = n.color || T.fg; g.beginPath(); g.arc(X, Y, 3.2, 0, 7); g.fill();
        g.fillStyle = "rgba(255,255,255,.97)"; g.strokeStyle = n.color || "#94a3b8"; g.lineWidth = 1.2;
        g.beginPath(); g.roundRect ? g.roundRect(bx, by, w, h, 5) : g.rect(bx, by, w, h); g.fill(); g.stroke();
        g.fillStyle = "#1d1d1b"; g.textAlign = "left"; g.textBaseline = "middle";
        lines.forEach((t, k) => g.fillText(t, bx + 8, by + 13 + k * 16));
        g.restore();
        if (!target) this._noteBoxes.push({ n, x: bx, y: by, w, h });
      }
      // logos, top right of the title band
      const logos = this.logos ? this.logos().filter((im) => im && im.complete && im.naturalWidth) : [];
      if (logos.length) {
        let lx = L.l + pw; const lh = Math.max(14, Math.min(30, L.t - 8));
        for (const im of logos.slice().reverse()) { const w = Math.min(120, lh * im.naturalWidth / im.naturalHeight); lx -= w; g.drawImage(im, lx, Math.max(2, (L.t - lh) / 2 - 2), w, lh); lx -= 8; }
      }

      // time colour bar
      if (this.timeColor && tRange) {
        const bw = Math.min(160, pw * 0.35), bx = L.l + 10, by = L.t + ph - 26;
        g.fillStyle = T.bg; g.globalAlpha = 0.9; g.fillRect(bx - 6, by - 14, bw + 12, 34); g.globalAlpha = 1;
        for (let i = 0; i < bw; i++) { g.fillStyle = cmap(i / bw); g.fillRect(bx + i, by, 1.5, 8); }
        g.fillStyle = T.mute; g.font = `11px ${T.font}`; g.textAlign = "left";
        const tu = this.timeUnit || ["ms", 1e-3];
        g.fillText(`time  ${(+(tRange[0] / tu[1]).toPrecision(3))}`, bx, by - 6);
        g.textAlign = "right"; g.fillText(`${+(tRange[1] / tu[1]).toPrecision(3)} ${tu[0]}`, bx + bw, by - 6);
        g.font = `12px ${T.font}`;
      }

      // legend
      if (!target) this._legBox = null;
      if (this.legend && vis.length) {
        const items = vis.slice(0, 16);
        const label = (s) => s.curve.name + (y2 && s.axis === "y2" ? "  ▸" : "");
        const lw = Math.min(360, Math.max(...items.map((s) => g.measureText(label(s)).width)) + 46);
        const lh = 19, bh = items.length * lh + 8 + (vis.length > 16 ? lh : 0);
        let bx = L.l + pw - lw - 8, by = L.t + 8;
        if (this.legendPos) {
          bx = L.l + Math.min(Math.max(0, this.legendPos.fx), 1) * pw; by = L.t + Math.min(Math.max(0, this.legendPos.fy), 1) * ph;
          bx = Math.min(bx, L.l + pw - lw); by = Math.min(by, L.t + ph - bh);
        }
        if (!target) this._legBox = { x: bx, y: by, w: lw, h: bh };
        g.fillStyle = T.bg; g.globalAlpha = 0.92; g.fillRect(bx, by, lw, bh); g.globalAlpha = 1;
        g.strokeStyle = T.grid; g.strokeRect(bx + 0.5, by + 0.5, lw, bh);
        g.textAlign = "left";
        items.forEach((s, i) => {
          const Y = by + 4 + lh * i + lh / 2;
          g.strokeStyle = this.timeColor && s.curve.t ? cmap(0.55) : s.color; g.lineWidth = 2.5;
          g.lineWidth = Math.max(2, s.width || 1.8);
          g.setLineDash(this.timeColor && s.curve.t ? [] : (DASH[s.dash] || []));
          g.beginPath(); g.moveTo(bx + 8, Y); g.lineTo(bx + 28, Y); g.stroke(); g.setLineDash([]);
          g.fillStyle = T.fg;
          let tx = label(s); while (g.measureText(tx).width > lw - 42 && tx.length > 4) tx = tx.slice(0, -2);
          g.fillText(tx === label(s) ? tx : tx + "…", bx + 34, Y);
        });
        if (vis.length > 16) { g.fillStyle = T.mute; g.fillText(`+${vis.length - 16} more`, bx + 34, by + 4 + lh * 16 + lh / 2); }
      }

      if (this.drag && this.drag.mode === "zoom" && !target) {
        const d = this.drag;
        g.fillStyle = "rgba(140,189,34,.15)"; g.strokeStyle = T.accent;
        const x = Math.min(d.X0, d.X1), y = Math.min(d.Y0, d.Y1), w = Math.abs(d.X1 - d.X0), h = Math.abs(d.Y1 - d.Y0);
        g.fillRect(x, y, w, h); g.strokeRect(x + 0.5, y + 0.5, w, h);
      }
    }

    // screen <-> display-unit coordinates
    toData(X, Y) {
      const L = this._L, V = this._V, pw = L.w - L.l - L.r, ph = L.h - L.t - L.b, f = (L.t + ph - Y) / ph;
      return { x: V.x0 + (X - L.l) / pw * (V.x1 - V.x0), y: V.y0 + f * (V.y1 - V.y0), z: V.z0 + f * (V.z1 - V.z0) };
    }
    toScreen(x, y, ax) {
      const L = this._L, V = this._V, pw = L.w - L.l - L.r, ph = L.h - L.t - L.b;
      const [a, b] = ax === "y2" ? [V.z0, V.z1] : [V.y0, V.y1];
      return { X: L.l + (x - V.x0) / (V.x1 - V.x0) * pw, Y: L.t + ph - (y - a) / (b - a) * ph };
    }
    inPlot(X, Y) { const L = this._L; return L && X >= L.l && X <= L.w - L.r && Y >= L.t && Y <= L.h - L.b; }

    _bind() {
      const cv = this.canvas, pos = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
      cv.addEventListener("mousedown", (e) => {
        this.onFocus();
        const [X, Y] = pos(e);
        const nb = (this._noteBoxes || []).find((b) => X >= b.x && X <= b.x + b.w && Y >= b.y && Y <= b.y + b.h);
        if (nb) { this.drag = { mode: "note", nb, X0: X, Y0: Y, X1: X, Y1: Y, dx0: nb.n.dx ?? 30, dy0: nb.n.dy ?? -50 }; e.preventDefault(); return; }
        const lb = this._legBox;
        if (lb && X >= lb.x && X <= lb.x + lb.w && Y >= lb.y && Y <= lb.y + lb.h) {
          this.drag = { mode: "legend", dx: X - lb.x, dy: Y - lb.y }; e.preventDefault(); return;
        }
        if (!this.inPlot(X, Y)) return;
        if (this.mode === "note") { this.drag = { mode: "newnote", X0: X, Y0: Y, X1: X, Y1: Y }; return; }
        this.drag = { mode: e.shiftKey || this.mode === "pan" ? "pan" : "zoom", X0: X, Y0: Y, X1: X, Y1: Y, V: { ...this._V } };
      });
      window.addEventListener("mousemove", (e) => {
        const [X, Y] = pos(e);
        if (this.drag) {
          const d = this.drag; d.X1 = X; d.Y1 = Y;
          if (d.mode === "note") { d.nb.n.dx = d.dx0 + X - d.X0; d.nb.n.dy = d.dy0 + Y - d.Y0; }
          if (d.mode === "legend") {
            const L = this._L, pw = L.w - L.l - L.r, ph = L.h - L.t - L.b;
            this.legendPos = { fx: (X - d.dx - L.l) / pw, fy: (Y - d.dy - L.t) / ph };
          }
          if (d.mode === "pan") {
            const L = this._L, pw = L.w - L.l - L.r, ph = L.h - L.t - L.b, fx = (X - d.X0) / pw, fy = (Y - d.Y0) / ph;
            const dx = fx * (d.V.x1 - d.V.x0), dy = fy * (d.V.y1 - d.V.y0), dz = fy * (d.V.z1 - d.V.z0);
            this.view = { x0: d.V.x0 - dx, x1: d.V.x1 - dx, y0: d.V.y0 + dy, y1: d.V.y1 + dy, z0: d.V.z0 + dz, z1: d.V.z1 + dz };
          }
          this.draw(); return;
        }
        if (e.target === cv) {
          const lb = this._legBox, onLeg = lb && X >= lb.x && X <= lb.x + lb.w && Y >= lb.y && Y <= lb.y + lb.h;
          const L = this._L, axisZone = L && !this.inPlot(X, Y) && X > 0 && Y > L.t - 4 && Y < L.h - 4;
          cv.style.cursor = onLeg ? "move" : axisZone ? "pointer" : this.mode === "pan" ? "grab" : this.mode === "zoom" ? "zoom-in" : "crosshair";
          cv.title = onLeg ? "Drag to move the legend · double-click to reset" : axisZone ? "Double-click to edit this axis" : "";
          if (onLeg) { if (this.hover) { this.hover = null; this.draw(); } return; }
          this._hover(X, Y);
        }
      });
      window.addEventListener("mouseup", () => {
        const d = this.drag; this.drag = null;
        if (!d) return;
        const moved = d.mode !== "legend" && (Math.abs(d.X1 - d.X0) > 5 || Math.abs(d.Y1 - d.Y0) > 5);
        if (d.mode === "note") {
          if (!moved) this.onNoteEdit(d.nb.n, (t) => { if (t.trim()) d.nb.n.text = t; else this.notes.splice(this.notes.indexOf(d.nb.n), 1); this.draw(); });
          this.draw(); return;
        }
        if (d.mode === "newnote") {
          // snap to a curve point when close, else the clicked spot (left axis)
          const hit = this.nearest(d.X0, d.Y0, 14); let x, y;
          if (hit) { const c = this.series.find((s) => s.curve.uid === hit.uid).curve, ax = (this.series.find((s) => s.curve.uid === hit.uid).axis === "y2") ? "y2" : "y";
            x = c.x[hit.i]; y = c.y[hit.i]; if (ax === "y2") { const sc = this.toScreen(x / this.units.x[1], y / this.units.y2[1], "y2"); y = this.toData(sc.X, sc.Y).y * this.units.y[1]; } }
          else { const q = this.toData(d.X0, d.Y0); x = q.x * this.units.x[1]; y = q.y * this.units.y[1]; }
          const note = { x, y, text: "", dx: 30, dy: -50 };
          this.onNoteEdit(note, (t) => { if (t.trim()) { note.text = t; this.notes.push(note); } this.draw(); });
          return;
        }
        if (d.mode === "zoom" && Math.abs(d.X1 - d.X0) > 5 && Math.abs(d.Y1 - d.Y0) > 5) {
          const a = this.toData(Math.min(d.X0, d.X1), Math.max(d.Y0, d.Y1)), b = this.toData(Math.max(d.X0, d.X1), Math.min(d.Y0, d.Y1));
          this.view = { x0: a.x, x1: b.x, y0: a.y, y1: b.y, z0: a.z, z1: b.z };
        } else if (!moved && d.mode === "zoom" && this.mode === "zoom") {
          const p = this.toData(d.X0, d.Y0), V = this._V, f = 0.5;
          this.view = { x0: p.x - (p.x - V.x0) * f, x1: p.x + (V.x1 - p.x) * f, y0: p.y - (p.y - V.y0) * f, y1: p.y + (V.y1 - p.y) * f,
            z0: p.z - (p.z - V.z0) * f, z1: p.z + (V.z1 - p.z) * f };
        } else if (!moved && d.mode === "zoom" && this.mode === "pointer") {
          const hit = this.nearest(d.X0, d.Y0, 14);
          if (hit) {
            const k = this.tips.findIndex((t) => t.uid === hit.uid && Math.abs(t.i - hit.i) <= 1);
            if (k >= 0) this.tips.splice(k, 1); else this.tips.push(hit);
            this.onPick(hit.uid);
          }
        }
        this.draw();
      });
      cv.addEventListener("mouseleave", () => { this.hover = null; this.onReadout(""); this.draw(); });
      cv.addEventListener("dblclick", (e) => {
        const [X, Y] = pos(e), L = this._L; if (!L) return;
        const lb = this._legBox, pw = L.w - L.l - L.r, ph = L.h - L.t - L.b;
        if (lb && X >= lb.x && X <= lb.x + lb.w && Y >= lb.y && Y <= lb.y + lb.h) { this.legendPos = null; this.draw(); return; }
        if (this.inPlot(X, Y)) return this.fit();
        if (Y > L.t + ph && X >= L.l - 10 && X <= L.l + pw + 10) return this.onAxisEdit("x");
        if (X < L.l && Y >= L.t && Y <= L.t + ph) return this.onAxisEdit("y");
        if (X > L.l + pw && Y >= L.t && Y <= L.t + ph) return this.onAxisEdit(this.hasY2() ? "y2" : "y");
        if (Y < L.t) this.onAxisEdit("title");
      });
      cv.addEventListener("wheel", (e) => {
        const [X, Y] = pos(e); if (!this.inPlot(X, Y)) return;
        e.preventDefault();
        const f = e.deltaY > 0 ? 1.2 : 1 / 1.2, p = this.toData(X, Y), V = this._V;
        this.view = { x0: p.x - (p.x - V.x0) * f, x1: p.x + (V.x1 - p.x) * f, y0: p.y - (p.y - V.y0) * f, y1: p.y + (V.y1 - p.y) * f,
          z0: p.z - (p.z - V.z0) * f, z1: p.z + (V.z1 - p.z) * f };
        this.draw();
      }, { passive: false });
    }

    /** Nearest plotted point to a screen position (within r px): {uid, i}. */
    nearest(X, Y, r = 14) {
      let best = r * r, hit = null;
      const ux = this.units.x[1];
      for (const s of this.series) {
        if (!s.visible) continue;
        const ax = s.axis === "y2" ? "y2" : "y", uy = this.units[ax][1], c = s.curve;
        for (let i = 0; i < c.length; i++) {
          const q = this.toScreen(c.x[i] / ux, c.y[i] / uy, ax), d = (q.X - X) ** 2 + (q.Y - Y) ** 2;
          if (d < best) { best = d; hit = { uid: c.uid, i }; }
        }
      }
      return hit;
    }
    clearTips() { this.tips = []; this.draw(); }

    _hover(X, Y) {
      if (!this.inPlot(X, Y)) { if (this.hover) { this.hover = null; this.draw(); } this.onReadout(""); return; }
      const p = this.toData(X, Y), pts = [], parts = [], ux = this.units.x[1];
      for (const s of this.series) {
        if (!s.visible || !s.curve.length) continue;
        const c = s.curve, ax = s.axis === "y2" ? "y2" : "y", uy = this.units[ax][1];
        let mn = Infinity, mx = -Infinity, mono = true;
        for (let i = 0; i < c.x.length; i++) { const v = c.x[i] / ux; if (v < mn) mn = v; if (v > mx) mx = v; if (i && c.x[i] < c.x[i - 1]) mono = false; }
        if (p.x < mn || p.x > mx) continue;
        let xv = p.x, yv, ti = -1;
        if (mono) yv = BV.valueAt(c, p.x * ux) / uy;
        else {
          let best = Infinity;
          for (let i = 0; i < c.x.length; i++) {
            const q = this.toScreen(c.x[i] / ux, c.y[i] / uy, ax), d = (q.X - X) ** 2 + (q.Y - Y) ** 2;
            if (d < best) { best = d; ti = i; }
          }
          xv = c.x[ti] / ux; yv = c.y[ti] / uy;
        }
        const sp = this.toScreen(xv, yv, ax);
        pts.push({ X: sp.X, Y: sp.Y, color: s.color });
        const tu = this.timeUnit || ["ms", 1e-3];
        const tstr = !mono && c.t && ti >= 0 ? ` @ t=${fmtNum(c.t[ti] / tu[1])} ${tu[0]}` : "";
        if (parts.length < 6) parts.push(`<span style="color:${s.color}">●</span> ${escapeHtml(c.name.slice(0, 30))}: <b>${mono ? "" : `(${fmtNum(xv)}, `}${fmtNum(yv)}${mono ? "" : ")"}</b> ${escapeHtml(this.units[ax][0])}${tstr}`);
      }
      this.hover = { X, Y, pts };
      this.onReadout(`x = <b>${fmtNum(p.x)}</b> ${escapeHtml(this.units.x[0])}${parts.length ? " &nbsp;│&nbsp; " + parts.join(" &nbsp; ") : ""}`);
      this.draw();
    }
  }

  function fmtNum(v) {
    if (!Number.isFinite(v)) return String(v);
    const a = Math.abs(v);
    return a !== 0 && (a < 1e-3 || a >= 1e6) ? v.toExponential(4) : (+v.toPrecision(6)).toString();
  }
  function escapeHtml(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

  return { Plot, fmtNum, escapeHtml, cmap };
})();
