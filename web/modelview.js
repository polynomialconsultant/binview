/* BinView Model View: nodes from nodout as a rotatable 3D point cloud.
 * A binout has no mesh, so this shows the nodes LS-DYNA wrote to nodout, at each output state,
 * coloured by a nodal result. Drag = rotate, Shift+drag = pan, wheel = zoom. No dependencies.
 */
const BVModel = (() => {
  "use strict";
  // "turbo" colour map (Google), sampled
  const TURBO = [[48, 18, 59], [65, 69, 171], [70, 117, 237], [57, 162, 252], [27, 207, 212], [36, 236, 166], [97, 252, 108],
    [164, 252, 59], [209, 232, 52], [243, 198, 58], [254, 155, 45], [243, 99, 21], [217, 56, 6], [177, 25, 1], [122, 4, 3]];
  function turbo(f) {
    f = Math.min(1, Math.max(0, f)) * (TURBO.length - 1);
    const i = Math.min(TURBO.length - 2, Math.floor(f)), r = f - i, a = TURBO[i], b = TURBO[i + 1];
    return [a[0] + (b[0] - a[0]) * r, a[1] + (b[1] - a[1]) * r, a[2] + (b[2] - a[2]) * r];
  }
  const VIEWS = { iso: [-0.62, 0.62], xy: [0, 0], xz: [-Math.PI / 2, 0], yz: [0, -Math.PI / 2], front: [0, 0] };

  class ModelView {
    constructor(canvas, opts = {}) {
      this.cv = canvas; this.g = canvas.getContext("2d");
      this.mini = !!opts.mini;
      this.data = null;          // {n, nstate, X, Y, Z (Float64Array nstate*n), F (field, nstate*n), t, fieldName, unit:[name, scale], tunit}
      this.state = 0; this.rx = VIEWS.iso[0]; this.ry = VIEWS.iso[1]; this.zoom = 1; this.px = 0; this.py = 0;
      this.pointSize = opts.pointSize || 3; this.range = null;
      this.onState = opts.onState || (() => {});
      if (!this.mini) this._bind();
      this._ro = new ResizeObserver(() => this.draw()); this._ro.observe(canvas.parentElement);
    }
    setData(d) {
      this.data = d; this.state = Math.min(this.state, d ? d.nstate - 1 : 0);
      if (d) {
        let lo = Infinity, hi = -Infinity;
        for (const v of d.F) if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; }
        this.range = [lo, hi === lo ? lo + 1 : hi];
        // centre and size from the first state
        let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < d.n; i++) {
          const p = [d.X[i], d.Y[i], d.Z[i]];
          for (let k = 0; k < 3; k++) if (Number.isFinite(p[k])) { mn[k] = Math.min(mn[k], p[k]); mx[k] = Math.max(mx[k], p[k]); }
        }
        this.center = mn.map((v, k) => (v + mx[k]) / 2);
        this.size = Math.max(...mx.map((v, k) => v - mn[k])) || 1;
      }
      this.draw();
    }
    setView(name) { [this.rx, this.ry] = VIEWS[name] || VIEWS.iso; this.zoom = 1; this.px = this.py = 0; this.draw(); }
    setState(i) { if (!this.data) return; this.state = Math.max(0, Math.min(this.data.nstate - 1, i)); this.draw(); this.onState(this.state); }

    draw() {
      const cv = this.cv, host = cv.parentElement, dpr = window.devicePixelRatio || 1;
      const W = host.clientWidth, H = host.clientHeight; if (!W || !H) return;
      cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + "px"; cv.style.height = H + "px";
      const g = this.g; g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const cs = getComputedStyle(host), fg = cs.getPropertyValue("--fg").trim() || "#e6edf7", mute = cs.getPropertyValue("--mute").trim() || "#93a1b8";
      g.clearRect(0, 0, W, H);
      const d = this.data;
      if (!d) {
        g.fillStyle = mute; g.font = `${this.mini ? 11 : 13}px system-ui`; g.textAlign = "center"; g.textBaseline = "middle";
        g.fillText(this.mini ? "No nodout coordinates" : "Open a run with nodout coordinates to see the model", W / 2, H / 2);
        return;
      }
      const s = this.state, n = d.n, off = s * n;
      const cx = Math.cos(this.rx), sx = Math.sin(this.rx), cy = Math.cos(this.ry), sy = Math.sin(this.ry);
      const scale = (Math.min(W, H) * (this.mini ? 0.78 : 0.72)) / this.size * this.zoom;
      const ox = W / 2 + this.px, oy = H / 2 + this.py;
      const pts = new Array(n);
      let m = 0;
      for (let i = 0; i < n; i++) {
        const x = d.X[off + i] - this.center[0], y = d.Y[off + i] - this.center[1], z = d.Z[off + i] - this.center[2], f = d.F[off + i];
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        // rotate about y (ry) then x (rx); screen y up
        const x1 = x * cy + (z || 0) * sy, z1 = -x * sy + (z || 0) * cy;
        const y2 = y * cx - z1 * sx, z2 = y * sx + z1 * cx;
        pts[m++] = [ox + x1 * scale, oy - y2 * scale, z2, f];
      }
      pts.length = m;
      pts.sort((a, b) => a[2] - b[2]);
      const [lo, hi] = this.range, ps = this.mini ? Math.max(1.5, this.pointSize - 1) : this.pointSize;
      for (const p of pts) {
        const c = Number.isFinite(p[3]) ? turbo((p[3] - lo) / (hi - lo)) : [150, 150, 150];
        g.fillStyle = `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
        g.fillRect(p[0] - ps / 2, p[1] - ps / 2, ps, ps);
      }
      this._triad(g, this.mini ? W - 30 : 50, H - (this.mini ? 26 : 50), this.mini ? 16 : 26, cx, sx, cy, sy, fg);
      if (this.mini) return;
      // colour bar + labels
      const bw = 16, bh = Math.min(260, H - 120), bx = W - 70, by = 60;
      for (let k = 0; k < bh; k++) { const c = turbo(1 - k / bh); g.fillStyle = `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`; g.fillRect(bx, by + k, bw, 1.5); }
      g.strokeStyle = mute; g.strokeRect(bx + 0.5, by + 0.5, bw, bh);
      g.fillStyle = fg; g.font = "12px system-ui"; g.textAlign = "right"; g.textBaseline = "middle";
      const u = d.unit || ["", 1];
      for (let k = 0; k <= 5; k++) { const v = hi - (hi - lo) * k / 5; g.fillText(fmt(v / u[1]), bx - 6, by + bh * k / 5); }
      g.textAlign = "center"; g.fillText(`${d.fieldName}${u[0] ? ` [${u[0]}]` : ""}`, bx + bw / 2 - 20, by - 22);
      g.textAlign = "left"; g.fillStyle = mute;
      const tu = d.tunit || ["ms", 1e-3];
      g.fillText(`t = ${fmt(d.t[s] / tu[1])} ${tu[0]}   ·   state ${s + 1}/${d.nstate}   ·   ${n} nodes`, 16, 22);
    }
    _triad(g, x0, y0, L, cx, sx, cy, sy, fg) {
      const axes = [["X", [1, 0, 0], "#ef4444"], ["Y", [0, 1, 0], "#22c55e"], ["Z", [0, 0, 1], "#3b82f6"]];
      g.lineWidth = 2; g.font = `${this.mini ? 10 : 12}px system-ui`; g.textAlign = "center"; g.textBaseline = "middle";
      for (const [nm, [x, y, z], col] of axes) {
        const x1 = x * cy + z * sy, z1 = -x * sy + z * cy, y2 = y * cx - z1 * sx;
        g.strokeStyle = col; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0 + x1 * L, y0 - y2 * L); g.stroke();
        g.fillStyle = fg; g.fillText(nm, x0 + x1 * (L + 9), y0 - y2 * (L + 9));
      }
    }
    _bind() {
      const cv = this.cv; let drag = null;
      cv.addEventListener("mousedown", (e) => { drag = { x: e.clientX, y: e.clientY, rx: this.rx, ry: this.ry, px: this.px, py: this.py, pan: e.shiftKey || e.button === 1 }; e.preventDefault(); });
      window.addEventListener("mousemove", (e) => {
        if (!drag) return;
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (drag.pan) { this.px = drag.px + dx; this.py = drag.py + dy; }
        else { this.ry = drag.ry + dx * 0.01; this.rx = drag.rx + dy * 0.01; }
        this.draw();
      });
      window.addEventListener("mouseup", () => (drag = null));
      cv.addEventListener("wheel", (e) => { e.preventDefault(); this.zoom *= e.deltaY > 0 ? 1 / 1.15 : 1.15; this.draw(); }, { passive: false });
      cv.addEventListener("dblclick", () => this.setView("iso"));
    }
  }
  function fmt(v) { const a = Math.abs(v); return a !== 0 && (a < 1e-3 || a >= 1e5) ? v.toExponential(2) : (+v.toPrecision(4)).toString(); }

  /** Build Model View data from a run (SI units). field: disp|vel|acc|dx|dy|dz. */
  async function fromRun(b, system, field = "disp") {
    const U = BVUnits, br = "nodout";
    if (!b.branches().includes(br)) return null;
    const comps = b.components(br);
    const have = (c) => comps.includes(c);
    if (!have("x_coordinate") || !have("y_coordinate")) return null;
    const L = U.toSI(system, U.D.length);
    const A = await b.read(br, "x_coordinate"), Bv = await b.read(br, "y_coordinate"), C = have("z_coordinate") ? await b.read(br, "z_coordinate") : null;
    const n = A.ncol, ns = A.nrow, X = new Float64Array(ns * n), Y = new Float64Array(ns * n), Z = new Float64Array(ns * n);
    for (let k = 0; k < ns * n; k++) { X[k] = A.data[k] * L; Y[k] = Bv.data[k] * L; Z[k] = C ? C.data[k] * L : 0; }
    const spec = { disp: ["displacement", U.D.length, "|Displacement|"], vel: ["velocity", U.D.velocity, "|Velocity|"], acc: ["acceleration", U.D.accel, "|Acceleration|"],
      dx: ["x_displacement", U.D.length, "X displacement"], dy: ["y_displacement", U.D.length, "Y displacement"], dz: ["z_displacement", U.D.length, "Z displacement"] }[field];
    const F = new Float64Array(ns * n), sc = U.toSI(system, spec[1]);
    if (field.length === 2) {
      if (have(spec[0])) { const Q = await b.read(br, spec[0]); for (let k = 0; k < ns * n; k++) F[k] = Q.data[k] * sc; }
    } else {
      for (const ax of ["x", "y", "z"]) {
        const nm = `${ax}_${spec[0]}`; if (!have(nm)) continue;
        const Q = await b.read(br, nm); for (let k = 0; k < ns * n; k++) F[k] += (Q.data[k] * sc) ** 2;
      }
      for (let k = 0; k < ns * n; k++) F[k] = Math.sqrt(F[k]);
    }
    const t = (await b.time(br)).map((v) => v * U.toSI(system, U.D.time));
    return { n, nstate: ns, X, Y, Z, F, t, fieldName: spec[2], dim: spec[1], unit: U.unitsFor(spec[1])[0] };
  }

  return { ModelView, fromRun, turbo };
})();
