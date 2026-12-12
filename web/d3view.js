/* BinView d3plot viewer: WebGL2 mesh with fringe plots, colour maps, CAE-style navigation
 * (rotate / pan / zoom / box zoom, rotation centre at a picked node, LS-PrePost, HyperView and ANSA
 * mouse bindings), part visibility and colours, element deletion, picking, legend, logos and an
 * overlay hook for annotations and measurements. No dependencies.
 * Node positions and element values live in float textures, so changing state or result only
 * re-uploads two textures; the triangle list (node, element per vertex) is built once.
 */
const BVD3View = (() => {
  "use strict";
  const TW = 2048;   // texture width for node / element data
  const VS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
in ivec2 aNE;
uniform sampler2D uX0, uX, uE, uPC;
uniform mat4 uMV, uP; uniform float uScale; uniform int uMode;
out vec3 vPos; out float vVal; flat out vec4 vPart; flat out int vElem;
ivec2 tc(int i) { return ivec2(i % ${TW}, i / ${TW}); }
void main() {
  vec4 e = texelFetch(uE, tc(aNE.y), 0);
  vec4 x = texelFetch(uX, tc(aNE.x), 0);
  vec3 x0 = texelFetch(uX0, tc(aNE.x), 0).xyz;
  vec4 mv = uMV * vec4(x0 + uScale * (x.xyz - x0), 1.0);
  vPos = mv.xyz; gl_Position = uP * mv;
  if (e.g < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  vVal = uMode == 2 ? x.w : e.r;
  vPart = texelFetch(uPC, tc(int(e.b)), 0);
  vElem = aNE.y;
}`;
  const FS = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
in vec3 vPos; in float vVal; flat in vec4 vPart; flat in int vElem;
uniform sampler2D uCM;
uniform int uMode, uPass, uLevels, uLit, uHi, uTr; uniform float uMin, uMax; uniform vec3 uEdge, uNoVal; uniform vec4 uBelow, uAbove;
out vec4 o;
void main() {
  bool tr = vPart.a < 0.995;
  if ((uTr == 1) != tr) discard;          // opaque pass draws opaque parts only, transparent pass the rest
  if (uPass == 2) { int id = vElem + 1; o = vec4(float(id & 255), float((id >> 8) & 255), float((id >> 16) & 255), float((id >> 24) & 255)) / 255.0; return; }
  if (uPass == 1) { o = vec4(uEdge, 1.0); return; }
  vec3 c;
  if (uMode == 0) c = vPart.rgb;
  else if (isnan(vVal) || isinf(vVal)) c = uNoVal;
  else {
    float t = (vVal - uMin) / max(uMax - uMin, 1e-30);
    if (t < -1e-6 && uBelow.a > 0.5) c = uBelow.rgb;
    else if (t > 1.0 + 1e-6 && uAbove.a > 0.5) c = uAbove.rgb;
    else {
      t = clamp(t, 0.0, 1.0);
      if (uLevels > 0) t = (floor(min(t, 0.99999) * float(uLevels)) + 0.5) / float(uLevels);
      c = texelFetch(uCM, ivec2(int(t * 255.0 + 0.5), 0), 0).rgb;
    }
  }
  if (uHi == vElem + 1) c = mix(c, vec3(1.0, 0.0, 1.0), 0.6);
  float l = 1.0;
  if (uLit == 1) { vec3 n = normalize(cross(dFdx(vPos), dFdy(vPos))); l = 0.4 + 0.6 * abs(n.z); }
  o = vec4(c * l, tr ? vPart.a : 1.0);
}`;

  // ------------------------------------------------------------------ colour maps
  const hex = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
  const CMAPS = {
    lsprepost: { label: "LS-PrePost rainbow", stops: ["#0000ff", "#00ffff", "#00ff00", "#ffff00", "#ff0000"] },
    jet: { label: "Jet", stops: ["#00007f", "#0000ff", "#007fff", "#00ffff", "#7fff7f", "#ffff00", "#ff7f00", "#ff0000", "#7f0000"] },
    turbo: { label: "Turbo", stops: ["#30123b", "#4662d7", "#36aaf9", "#1ae4b6", "#72fe5e", "#c8ef34", "#faba39", "#f66b19", "#ca2a04", "#7a0403"] },
    viridis: { label: "Viridis", stops: ["#440154", "#414487", "#2a788e", "#22a884", "#7ad151", "#fde725"] },
    coolwarm: { label: "Cool – warm (diverging)", stops: ["#3b4cc0", "#7b9ff9", "#c0d4f5", "#f2cbb7", "#ee8468", "#b40426"] },
    hot: { label: "Hot", stops: ["#0b0000", "#7a0000", "#e51a00", "#ff8c00", "#ffe600", "#ffffff"] },
    gray: { label: "Grayscale", stops: ["#1a1a1a", "#f2f2f2"] },
    safety: { label: "Pass / fail (green → red)", stops: ["#1a9850", "#91cf60", "#d9ef8b", "#fee08b", "#fc8d59", "#d73027"] },
  };
  function lut(stops, reverse) {
    const c = stops.map(hex); if (reverse) c.reverse();
    const out = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      const t = (i / 255) * (c.length - 1), k = Math.min(c.length - 2, Math.floor(t)), r = t - k;
      for (let j = 0; j < 3; j++) out[4 * i + j] = Math.round(c[k][j] + (c[k + 1][j] - c[k][j]) * r);
      out[4 * i + 3] = 255;
    }
    return out;
  }

  // ------------------------------------------------------------------ matrices (column-major)
  const I3 = () => [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const mul3 = (a, b) => { const r = new Array(9); for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[j * 3 + i] = a[i] * b[j * 3] + a[3 + i] * b[j * 3 + 1] + a[6 + i] * b[j * 3 + 2]; return r; };
  const rotX = (t) => { const c = Math.cos(t), s = Math.sin(t); return [1, 0, 0, 0, c, s, 0, -s, c]; };
  const rotY = (t) => { const c = Math.cos(t), s = Math.sin(t); return [c, 0, -s, 0, 1, 0, s, 0, c]; };
  const rotZ = (t) => { const c = Math.cos(t), s = Math.sin(t); return [c, s, 0, -s, c, 0, 0, 0, 1]; };
  const D = Math.PI / 180;
  const VIEWS = {
    iso: () => mul3(rotX(30 * D), rotY(-40 * D)), isoz: () => mul3(rotX(-60 * D), rotZ(-135 * D)),
    "+z": () => I3(), "-z": () => rotY(Math.PI), "+x": () => rotY(-Math.PI / 2), "-x": () => rotY(Math.PI / 2), "+y": () => rotX(Math.PI / 2), "-y": () => rotX(-Math.PI / 2),
  };
  /** mouse bindings: returns the drag action for a mousedown */
  const NAV = {
    binview: { label: "BinView", hint: "left rotate · right/middle pan · Ctrl+left zoom · wheel zoom", act: (e, tool) => e.button === 1 || e.button === 2 || e.shiftKey ? (e.ctrlKey && e.button === 2 ? "zoom" : "pan") : e.ctrlKey ? "zoom" : tool },
    lsprepost: { label: "LS-PrePost", hint: "Shift + left / middle / right = rotate / pan / zoom", act: (e, tool) => e.shiftKey ? ["rotate", "pan", "zoom"][e.button] : e.button === 1 ? "pan" : e.button === 2 ? "zoom" : tool },
    hyperview: { label: "HyperView", hint: "Ctrl + left / right / middle = rotate / pan / zoom, Ctrl+click = rotation centre", act: (e, tool) => e.ctrlKey ? ["rotate", "zoom", "pan"][e.button] : e.button === 1 ? "pan" : e.button === 2 ? "pan" : tool },
    ansa: { label: "ANSA / META", hint: "Ctrl + left / middle / right = rotate / pan / zoom", act: (e, tool) => e.ctrlKey ? ["rotate", "pan", "zoom"][e.button] : e.button === 1 ? "pan" : e.button === 2 ? "zoom" : tool },
  };

  class D3View {
    constructor(host, opts = {}) {
      this.host = host; this.opts = opts;
      this.cv = document.createElement("canvas"); this.cv.className = "d3gl";
      this.ov = document.createElement("canvas"); this.ov.className = "d3ov";
      host.append(this.cv, this.ov);
      const gl = this.cv.getContext("webgl2", { antialias: true, preserveDrawingBuffer: true });
      if (!gl) throw new Error("WebGL2 is not available in this browser – the d3plot view needs it");
      this.gl = gl;
      this.prog = this._program(VS, FS);
      // full-window vertical gradient for the background (top colour → bottom colour)
      this.bgProg = this._program(`#version 300 es
        out float vY;
        void main() { vec2 p = vec2(float((gl_VertexID & 1) << 2) - 1.0, float((gl_VertexID & 2) << 1) - 1.0); vY = p.y * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`,
        `#version 300 es
        precision mediump float; in float vY; uniform vec3 uTop, uBot; out vec4 o;
        void main() { o = vec4(mix(uBot, uTop, clamp(vY, 0.0, 1.0)), 1.0); }`);
      this.bgU = { top: gl.getUniformLocation(this.bgProg, "uTop"), bot: gl.getUniformLocation(this.bgProg, "uBot") };
      this.bgVao = gl.createVertexArray();
      this.u = {}; for (const n of ["uX0", "uX", "uE", "uPC", "uCM", "uMV", "uP", "uScale", "uMode", "uPass", "uLevels", "uLit", "uHi", "uMin", "uMax", "uEdge", "uNoVal", "uBelow", "uAbove", "uTr"]) this.u[n] = gl.getUniformLocation(this.prog, n);
      this.R = VIEWS.iso(); this.zoom = 1; this.pan = [0, 0]; this.center = [0, 0, 0];
      this.scale = 1; this.mode = 0; this.levels = 10; this.edges = true; this.range = [0, 1]; this.hi = 0;
      this.unit = { label: "", k: 1 }; this.title = ""; this.sub = ""; this.fmt = fmt;
      this.below = null; this.above = null; this.navTool = "rotate";
      this.setColormap("lsprepost", false);
      this.model = null;
      this._bind();
      this._ro = new ResizeObserver(() => this.render()); this._ro.observe(host);
    }
    _program(vs, fs) {
      const gl = this.gl, mk = (t, s) => { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh)); return sh; };
      const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs)); gl.bindAttribLocation(p, 0, "aNE"); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      return p;
    }
    _vao(data) {
      const gl = this.gl, vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribIPointer(0, 2, gl.INT, 0, 0); gl.bindVertexArray(null);
      return { vao, buf: b, n: data.length / 2 };
    }
    _tex(unit, data, nItems, internal = "RGBA32F", width = TW) {
      const gl = this.gl, H = Math.max(1, Math.ceil(nItems / width)), isF = internal === "RGBA32F";
      let full = data;
      if (data.length < width * H * 4) { full = isF ? new Float32Array(width * H * 4) : new Uint8Array(width * H * 4); full.set(data); }
      let t = this.tex && this.tex[unit];
      gl.activeTexture(gl.TEXTURE0 + unit);
      if (!t || t.h !== H || t.internal !== internal || t.w !== width) {
        if (t) gl.deleteTexture(t.t);
        t = { t: gl.createTexture(), h: H, w: width, internal }; (this.tex ||= {})[unit] = t;
        gl.bindTexture(gl.TEXTURE_2D, t.t);
        for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        gl.texImage2D(gl.TEXTURE_2D, 0, isF ? gl.RGBA32F : gl.RGBA8, width, H, 0, gl.RGBA, isF ? gl.FLOAT : gl.UNSIGNED_BYTE, full);
      } else {
        gl.bindTexture(gl.TEXTURE_2D, t.t);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, H, gl.RGBA, isF ? gl.FLOAT : gl.UNSIGNED_BYTE, full);
      }
    }
    /** colour map: a CMAPS key or an array of #rrggbb stops */
    setColormap(name, reverse) {
      const stops = Array.isArray(name) ? name : (CMAPS[name] || CMAPS.lsprepost).stops;
      this.lut = lut(stops, reverse); this._tex(4, this.lut, 256, "RGBA8", 256);
    }

    /** d: BVD3.D3plot; mesh: BVD3.buildMesh(d) */
    setModel(d, mesh) {
      const gl = this.gl;
      for (const k of ["tri", "edge", "beam"]) if (this[k]) { gl.deleteBuffer(this[k].buf); gl.deleteVertexArray(this[k].vao); }
      this.model = d; this.tri = this._vao(mesh.tri); this.edge = this._vao(mesh.edge); this.beam = this._vao(mesh.beam);
      const nn = d.n.nodes, X0 = new Float32Array(nn * 4);
      const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < nn; i++) for (let k = 0; k < 3; k++) { const v = d.X0[3 * i + k]; X0[4 * i + k] = v; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; }
      this.center0 = mn.map((v, k) => (v + mx[k]) / 2); this.center = this.center0.slice();
      this.radius = Math.max(1e-9, Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) / 2);
      this.flat = Math.abs(mx[2] - mn[2]) < 1e-6 * this.radius;
      this._tex(0, X0, nn); this._tex(1, X0, nn);
      this.partVis = new Uint8Array(d.parts.length).fill(1);
      this.partCol = new Uint8Array(Math.max(1, d.parts.length) * 4);
      d.parts.forEach((p, i) => { const c = partColor(i); this.partCol.set([c[0], c[1], c[2], 255], 4 * i); });
      this._tex(3, this.partCol, d.parts.length, "RGBA8");
      this.elemPart = new Float32Array(d.nElem); let g = 0;
      for (const F of d.fams()) for (let e = 0; e < F.count; e++) this.elemPart[g++] = F.fam.part[e];
      this.values = null; this.alive = null; this.nodeVals = null; this.X = d.X0;
      this.edges = d.nElem < 1500000; this.rc = null;
      this._uploadElems();
      this.setView(this.flat ? "+z" : "iso");
    }
    setNodes(X, nodeVals) {
      const d = this.model, nn = d.n.nodes, buf = new Float32Array(nn * 4);
      for (let i = 0; i < nn; i++) { buf[4 * i] = X[3 * i]; buf[4 * i + 1] = X[3 * i + 1]; buf[4 * i + 2] = X[3 * i + 2]; buf[4 * i + 3] = nodeVals ? nodeVals[i] : 0; }
      this.X = X; this.nodeVals = nodeVals; this._tex(1, buf, nn);
    }
    setElems(values, alive) { this.values = values; this.alive = alive; this._uploadElems(); }
    setPartVisible(i, on) { this.partVis[i] = on ? 1 : 0; this._uploadElems(); this.render(); }
    setAllParts(on) { this.partVis.fill(on ? 1 : 0); this._uploadElems(); this.render(); }
    setPartColor(i, rgb) { this.partCol.set([rgb[0], rgb[1], rgb[2], 255], 4 * i); this._tex(3, this.partCol, this.model.parts.length, "RGBA8"); this.render(); }
    partRGB(i) { return Array.from(this.partCol.subarray(4 * i, 4 * i + 3)); }
    /** a = 1 opaque … 0.05 nearly invisible; parts with a < 1 are drawn see-through and cannot be picked */
    setPartOpacity(list, a) {
      for (const i of list) this.partCol[4 * i + 3] = Math.round(Math.max(0.05, Math.min(1, a)) * 255);
      this._tex(3, this.partCol, this.model.parts.length, "RGBA8"); this.render();
    }
    partOpacity(i) { return this.partCol[4 * i + 3] / 255; }
    setPartVisibleList(list, on) { for (const i of list) this.partVis[i] = on ? 1 : 0; this._uploadElems(); this.render(); }
    _uploadElems() {
      const d = this.model; if (!d) return;
      const ne = d.nElem, buf = new Float32Array(Math.max(1, ne) * 4);
      for (let e = 0; e < ne; e++) {
        const p = this.elemPart[e];
        buf[4 * e] = this.values ? this.values[e] : NaN;
        buf[4 * e + 1] = this.partVis[p] && (!this.alive || this.alive[e]) ? 1 : 0;
        buf[4 * e + 2] = p;
      }
      this._tex(2, buf, ne);
    }
    /** min/max of the shown values over visible, alive entities */
    autoRange() {
      const d = this.model; let lo = Infinity, hi = -Infinity;
      if (!d) return [0, 1];
      if (this.mode === 2 && this.nodeVals) {
        const seen = new Uint8Array(d.n.nodes); let g = 0;
        for (const F of d.fams()) for (let e = 0; e < F.count; e++, g++) {
          if (!this.partVis[this.elemPart[g]] || (this.alive && !this.alive[g])) continue;
          for (let k = 0; k < F.k; k++) { const n = F.fam.conn[e * F.k + k]; if (n < 0 || seen[n]) continue; seen[n] = 1; const v = this.nodeVals[n]; if (v < lo) lo = v; if (v > hi) hi = v; }
        }
      } else if (this.values) {
        for (let e = 0; e < this.values.length; e++) {
          const v = this.values[e]; if (!Number.isFinite(v) || !this.partVis[this.elemPart[e]] || (this.alive && !this.alive[e])) continue;
          if (v < lo) lo = v; if (v > hi) hi = v;
        }
      }
      if (!Number.isFinite(lo)) return null;
      return [lo, hi];
    }

    // ------------------------------------------------------------------ camera
    getCamera() { return { R: this.R.slice(), zoom: this.zoom, pan: this.pan.slice(), center: this.center.slice(), hh0: this.hh0 }; }
    setCamera(c, silent) { this.R = c.R.slice(); this.zoom = c.zoom; this.pan = c.pan.slice(); this.center = c.center.slice(); this.hh0 = c.hh0; this.render(); if (!silent) this._cam(); }
    _cam() { if (this.opts.onCamera) this.opts.onCamera(this); }
    setView(name) { this.R = (VIEWS[name] || VIEWS.iso)(); this.fit(); }
    /** frame the visible, deformed model in the current view direction; rotation centre back to the model centre */
    fit() {
      const d = this.model; this.zoom = 1; this.pan = [0, 0]; this.hh0 = null; this.rc = null;
      if (d) {
        this.center = this.center0.slice();
        const R = this.R, c = this.center, nn = d.n.nodes, step = Math.max(1, Math.floor(nn / 200000));
        let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
        for (let i = 0; i < nn; i += step) {
          const p = this.pos(i), a = p[0] - c[0], b = p[1] - c[1], e = p[2] - c[2];
          const vx = R[0] * a + R[3] * b + R[6] * e, vy = R[1] * a + R[4] * b + R[7] * e;
          if (vx < x0) x0 = vx; if (vx > x1) x1 = vx; if (vy < y0) y0 = vy; if (vy > y1) y1 = vy;
        }
        if (Number.isFinite(x0)) {
          const W = this.host.clientWidth || 1, H = this.host.clientHeight || 1, asp = W / H;
          const hw = ((x1 - x0) / 2) * 1.1 + 1e-12, hh = ((y1 - y0) / 2) * 1.1 + 1e-12, leg = 0.16;   // keep the colour bar clear, also when a result is picked after Fit
          this.hh0 = Math.max(hh * 1.1, hw / asp / (1 - leg));
          this.pan = [-(x0 + x1) / 2 + this.hh0 * asp * leg, -(y0 + y1) / 2 - this.hh0 * 0.05];
        }
      }
      this.render(); this._cam();
    }
    _mats() {
      const W = this.cv.clientWidth || this.host.clientWidth || 1, H = this.cv.clientHeight || this.host.clientHeight || 1, r = this.radius || 1;
      const hh = (this.hh0 || r * 1.08) / this.zoom, hw = hh * W / H;
      const R = this.R, c = this.center;
      const t = [-(R[0] * c[0] + R[3] * c[1] + R[6] * c[2]) + this.pan[0], -(R[1] * c[0] + R[4] * c[1] + R[7] * c[2]) + this.pan[1], -(R[2] * c[0] + R[5] * c[1] + R[8] * c[2])];
      const MV = new Float32Array([R[0], R[1], R[2], 0, R[3], R[4], R[5], 0, R[6], R[7], R[8], 0, t[0], t[1], t[2], 1]);
      const n = -8 * r - Math.hypot(...c.map((v, k) => v - (this.center0 || c)[k])), f = -n;
      const P = new Float32Array([1 / hw, 0, 0, 0, 0, 1 / hh, 0, 0, 0, 0, -2 / (f - n), 0, 0, 0, -(f + n) / (f - n), 1]);
      return { MV, P, hw, hh, W, H };
    }
    /** model point → CSS pixel */
    project(x, y, z) {
      const { MV, hw, hh, W, H } = this._mats();
      const vx = MV[0] * x + MV[4] * y + MV[8] * z + MV[12], vy = MV[1] * x + MV[5] * y + MV[9] * z + MV[13];
      return [(vx / hw * 0.5 + 0.5) * W, (0.5 - vy / hh * 0.5) * H];
    }
    /** displayed (scaled) position of node i */
    pos(i) {
      const X = this.X, X0 = this.model.X0, s = this.scale;
      return [X0[3 * i] + s * (X[3 * i] - X0[3 * i]), X0[3 * i + 1] + s * (X[3 * i + 1] - X0[3 * i + 1]), X0[3 * i + 2] + s * (X[3 * i + 2] - X0[3 * i + 2])];
    }
    /** rotate about a model point, keeping the picture still */
    setRotationCenter(p) {
      const R = this.R, c = this.center, d = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
      this.pan[0] += R[0] * d[0] + R[3] * d[1] + R[6] * d[2]; this.pan[1] += R[1] * d[0] + R[4] * d[1] + R[7] * d[2];
      this.center = p.slice(); this.rc = p.slice(); this.render(); this._cam();
    }
    /** zoom about a screen point by factor k (>1 = in) */
    zoomAt(x, y, k) {
      const { hw, hh, W, H } = this._mats(), nx = (x / W) * 2 - 1, ny = 1 - (y / H) * 2;
      this.pan[0] += nx * (hw / k - hw); this.pan[1] += ny * (hh / k - hh); this.zoom *= k; this.render(); this._cam();
    }
    zoomBox(x0, y0, x1, y1) {
      const { hw, hh, W, H } = this._mats(), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const k = Math.min(W / Math.max(4, Math.abs(x1 - x0)), H / Math.max(4, Math.abs(y1 - y0)));
      // move the box centre to the view centre, then zoom
      this.pan[0] -= ((cx / W) * 2 - 1) * hw; this.pan[1] -= (1 - (cy / H) * 2) * hh;
      this.pan[0] /= 1; this.zoom *= k; this.pan = this.pan.map((v) => v);
      this.render(); this._cam();
    }

    // ------------------------------------------------------------------ drawing
    render(pick = null) {
      const gl = this.gl, cv = this.cv, dpr = this.dpr || window.devicePixelRatio || 1;
      const W = this.host.clientWidth, H = this.host.clientHeight; if (!W || !H) return null;
      if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
        cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.width = W + "px"; cv.style.height = H + "px";
        this.ov.width = cv.width; this.ov.height = cv.height; this.ov.style.width = W + "px"; this.ov.style.height = H + "px";
      }
      const st = this.opts.style ? this.opts.style() : {}, bg = st.bg || [0.965, 0.973, 0.984];
      if (pick) { const f = this._pickFbo(cv.width, cv.height); gl.bindFramebuffer(gl.FRAMEBUFFER, f.fb); gl.clearColor(0, 0, 0, 0); }
      else { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.clearColor(bg[0], bg[1], bg[2], 1); }
      gl.viewport(0, 0, cv.width, cv.height);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (!pick && st.bg2) {
        gl.disable(gl.DEPTH_TEST); gl.useProgram(this.bgProg); gl.uniform3fv(this.bgU.top, bg); gl.uniform3fv(this.bgU.bot, st.bg2);
        gl.bindVertexArray(this.bgVao); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindVertexArray(null);
      }
      if (!this.model) { if (!pick) this._overlay(); return null; }
      gl.enable(gl.DEPTH_TEST); gl.useProgram(this.prog);
      const { MV, P } = this._mats(), u = this.u;
      gl.uniformMatrix4fv(u.uMV, false, MV); gl.uniformMatrix4fv(u.uP, false, P);
      gl.uniform1f(u.uScale, this.scale); gl.uniform1i(u.uMode, this.mode); gl.uniform1i(u.uLevels, this.levels);
      gl.uniform1f(u.uMin, this.range[0]); gl.uniform1f(u.uMax, this.range[1]); gl.uniform1i(u.uHi, this.hi);
      gl.uniform3fv(u.uEdge, st.edge || [0.12, 0.14, 0.18]); gl.uniform3fv(u.uNoVal, st.noval || [0.66, 0.68, 0.72]);
      gl.uniform4fv(u.uBelow, this.below ? [...this.below.map((v) => v / 255), 1] : [0, 0, 0, 0]);
      gl.uniform4fv(u.uAbove, this.above ? [...this.above.map((v) => v / 255), 1] : [0, 0, 0, 0]);
      [["uX0", 0], ["uX", 1], ["uE", 2], ["uPC", 3], ["uCM", 4]].forEach(([n, k]) => { gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(gl.TEXTURE_2D, this.tex[k].t); gl.uniform1i(u[n], k); });
      const anyTr = !pick && this.partCol.some((v, k) => k % 4 === 3 && v < 254);
      gl.uniform1i(u.uTr, 0);
      gl.uniform1i(u.uPass, pick ? 2 : 0); gl.uniform1i(u.uLit, 1);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1, 1);
      if (this.tri.n) { gl.bindVertexArray(this.tri.vao); gl.drawArrays(gl.TRIANGLES, 0, this.tri.n); }
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.uniform1i(u.uLit, 0);
      if (this.beam.n) { gl.bindVertexArray(this.beam.vao); gl.drawArrays(gl.LINES, 0, this.beam.n); }
      if (!pick && this.edges && this.edge.n) { gl.uniform1i(u.uPass, 1); gl.bindVertexArray(this.edge.vao); gl.drawArrays(gl.LINES, 0, this.edge.n); }
      if (anyTr) {
        // see-through parts: blended, no depth writes, no edges
        gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
        gl.uniform1i(u.uTr, 1); gl.uniform1i(u.uPass, 0); gl.uniform1i(u.uLit, 1);
        if (this.tri.n) { gl.bindVertexArray(this.tri.vao); gl.drawArrays(gl.TRIANGLES, 0, this.tri.n); }
        gl.uniform1i(u.uLit, 0);
        if (this.beam.n) { gl.bindVertexArray(this.beam.vao); gl.drawArrays(gl.LINES, 0, this.beam.n); }
        gl.depthMask(true); gl.disable(gl.BLEND); gl.uniform1i(u.uTr, 0);
      }
      gl.bindVertexArray(null);
      if (pick) {
        const px = new Uint8Array(4), x = Math.round(pick[0] * dpr), y = Math.round(cv.height - pick[1] * dpr - 1);
        gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        const id = px[0] | (px[1] << 8) | (px[2] << 16) | (px[3] << 24);
        this.render();
        return id > 0 ? id - 1 : null;
      }
      this._overlay();
      return null;
    }
    _pickFbo(w, h) {
      const gl = this.gl;
      if (this.fbo && this.fbo.w === w && this.fbo.h === h) return this.fbo;
      if (this.fbo) { gl.deleteFramebuffer(this.fbo.fb); gl.deleteTexture(this.fbo.t); gl.deleteRenderbuffer(this.fbo.rb); }
      const fb = gl.createFramebuffer(), t = gl.createTexture(), rb = gl.createRenderbuffer();
      gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.fbo = { fb, t, rb, w, h }; return this.fbo;
    }
    /** element under a CSS pixel, plus its nearest node to the cursor */
    pick(x, y) {
      if (!this.model) return null;
      const g = this.render([x, y]); if (g == null) return null;
      const info = this.model.elemInfo(g); if (!info) return null;
      let best = null, bd = Infinity;
      for (const n of new Set(info.nodes)) { if (n < 0) continue; const s = this.project(...this.pos(n)), dd = (s[0] - x) ** 2 + (s[1] - y) ** 2; if (dd < bd) { bd = dd; best = n; } }
      return { g, ...info, node: best };
    }

    legendBox() { const H = this.ov.height / (this.dpr || window.devicePixelRatio || 1); return { x: 10, y: 52, w: 112, h: Math.min(300, H - 120) + 30 }; }
    _overlay() {
      const ov = this.ov, g = ov.getContext("2d"), dpr = this.dpr || window.devicePixelRatio || 1, W = ov.width / dpr, H = ov.height / dpr;
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
      const st = this.opts.style ? this.opts.style() : {}, fg = st.fg || "#1b2433", mute = st.mute || "#5b6678";
      g.font = "600 13px system-ui, sans-serif"; g.fillStyle = fg; g.textBaseline = "top"; g.textAlign = "left";
      if (this.title) g.fillText(this.title, 14, 10, W - 28);
      if (this.sub) { g.font = "12px system-ui, sans-serif"; g.fillStyle = mute; g.fillText(this.sub, 14, 28, W - 28); }
      if (this.model && this.mode !== 0) {
        const n = this.levels > 0 ? this.levels : 128, bx = 16, by = 58, bw = 20, bh = Math.min(300, H - 120), [lo, hi] = this.range;
        if (bh > 40) {
          for (let k = 0; k < n; k++) {
            const t = (k + 0.5) / n, i = Math.round(t * 255) * 4, y0 = by + bh * (1 - (k + 1) / n);
            g.fillStyle = `rgb(${this.lut[i]},${this.lut[i + 1]},${this.lut[i + 2]})`; g.fillRect(bx, y0, bw, bh / n + 0.6);
          }
          g.strokeStyle = mute; g.lineWidth = 1; g.strokeRect(bx + 0.5, by + 0.5, bw, bh);
          if (this.above) { g.fillStyle = `rgb(${this.above.join(",")})`; g.fillRect(bx, by - 12, bw, 9); g.strokeRect(bx + 0.5, by - 11.5, bw, 9); }
          if (this.below) { g.fillStyle = `rgb(${this.below.join(",")})`; g.fillRect(bx, by + bh + 3, bw, 9); g.strokeRect(bx + 0.5, by + bh + 3.5, bw, 9); }
          // labels get a thin halo in the background colour so they stay readable over the model
          const halo = st.halo || null, txt = (s, x, y) => { if (halo) { g.lineWidth = 3; g.strokeStyle = halo; g.lineJoin = "round"; g.strokeText(s, x, y); } g.fillStyle = fg; g.fillText(s, x, y); };
          g.font = "12px system-ui, sans-serif"; g.textBaseline = "middle";
          const nl = this.levels > 0 ? Math.min(this.levels, Math.max(2, Math.floor(bh / 18))) : 8;
          for (let k = 0; k <= nl; k++) { const v = lo + (hi - lo) * k / nl, y = by + bh * (1 - k / nl); txt(this.fmt(v * this.unit.k), bx + bw + 6, y); }
          g.font = "600 12px system-ui, sans-serif"; g.textBaseline = "top";
          txt(this.unit.label ? `[${this.unit.label}]` : "", bx, by + bh + (this.below ? 16 : 8));
        }
      }
      // logos (bottom-left) from the app
      const logos = (this.opts.logos ? this.opts.logos() : []).filter((im) => im && im.complete && im.naturalWidth);
      let lx = 12;
      for (const im of logos) {
        const h = Math.max(14, Math.min(24, H * 0.05)), w = Math.min(110, h * im.naturalWidth / im.naturalHeight), hh = w * im.naturalHeight / im.naturalWidth;
        g.drawImage(im, lx, H - 10 - hh, w, hh); lx += w + 8;
      }
      // triad
      const R = this.R, x0 = W - 50, y0 = H - 50, L = 28;
      g.lineWidth = 2.2; g.font = "600 12px system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
      [["X", 0, "#e03131"], ["Y", 1, "#2f9e44"], ["Z", 2, "#1c7ed6"]].forEach(([nm, k, col]) => {
        const vx = R[3 * k], vy = R[3 * k + 1];
        g.strokeStyle = col; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x0 + vx * L, y0 - vy * L); g.stroke();
        g.fillStyle = col; g.fillText(nm, x0 + vx * (L + 10), y0 - vy * (L + 10));
      });
      g.textAlign = "left";
      if (this.model && this.opts.overlay) { g.save(); this.opts.overlay(g, this); g.restore(); }
      // probe marker
      if (this.probe && this.model && this.probe.node != null) {
        const p = this.project(...this.pos(this.probe.node)); g.strokeStyle = "#d6336c"; g.lineWidth = 2;
        g.beginPath(); g.arc(p[0], p[1], 6, 0, 7); g.stroke(); g.beginPath(); g.moveTo(p[0] - 11, p[1]); g.lineTo(p[0] + 11, p[1]); g.moveTo(p[0], p[1] - 11); g.lineTo(p[0], p[1] + 11); g.stroke();
      }
      // rotation centre
      if (this.rc && this.model) {
        const p = this.project(...this.rc); g.strokeStyle = "#f08c00"; g.fillStyle = "rgba(240,140,0,.25)"; g.lineWidth = 2;
        g.beginPath(); g.arc(p[0], p[1], 5, 0, 7); g.fill(); g.stroke();
      }
      if (this.box) { const b = this.box; g.strokeStyle = "#1c7ed6"; g.setLineDash([5, 4]); g.lineWidth = 1.5; g.strokeRect(Math.min(b[0], b[2]), Math.min(b[1], b[3]), Math.abs(b[2] - b[0]), Math.abs(b[3] - b[1])); g.setLineDash([]); }
      if (this.active) { g.strokeStyle = st.accent || "#1c7ed6"; g.lineWidth = 3; g.strokeRect(1.5, 1.5, W - 3, H - 3); }
    }

    _bind() {
      const cv = this.ov; let drag = null;
      cv.addEventListener("contextmenu", (e) => e.preventDefault());
      cv.addEventListener("mousedown", (e) => {
        if (this.opts.onFocus) this.opts.onFocus(this);
        const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
        const h = this.opts.overlayHit && this.opts.overlayHit(x, y, this);
        if (h && e.button === 0) { drag = { kind: "handle", h, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, moved: false }; e.preventDefault(); return; }
        const nav = NAV[(this.opts.nav && this.opts.nav()) || "binview"] || NAV.binview;
        const kind = nav.act(e, this.navTool);
        drag = { kind, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, sx: x, sy: y, moved: false, button: e.button, ev: e };
        e.preventDefault();
      });
      window.addEventListener("mousemove", (e) => {
        if (!drag) return;
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY;
        if (Math.abs(e.clientX - drag.x0) + Math.abs(e.clientY - drag.y0) > 3) drag.moved = true;
        if (!drag.moved) return;
        if (drag.kind === "handle") { drag.h.move(dx, dy); this.render(); return; }
        if (drag.kind === "pan") { const { hw, W } = this._mats(), k = (2 * hw) / W; this.pan[0] += dx * k; this.pan[1] -= dy * k; }
        else if (drag.kind === "zoom") { this.zoomAt(drag.sx, drag.sy, Math.exp(-dy * 0.01)); return; }
        else if (drag.kind === "box") { const r = cv.getBoundingClientRect(); this.box = [drag.sx, drag.sy, e.clientX - r.left, e.clientY - r.top]; this._overlay(); return; }
        else if (drag.kind === "spin") this.R = mul3(rotZ(-dx * 0.01), this.R);
        else this.R = mul3(mul3(rotY(dx * 0.008), rotX(dy * 0.008)), this.R);
        this.render(); this._cam();
      });
      window.addEventListener("mouseup", (e) => {
        if (!drag) return;
        const d = drag; drag = null;
        if (d.kind === "handle") { if (!d.moved && d.h.click) d.h.click(); return; }
        if (d.kind === "box") { const b = this.box; this.box = null; if (b && Math.abs(b[2] - b[0]) > 6 && Math.abs(b[3] - b[1]) > 6) this.zoomBox(...b); else this.render(); return; }
        if (d.moved) return;
        const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, ev = d.ev;
        const nav = (this.opts.nav && this.opts.nav()) || "binview";
        // rotation centre: middle click, Alt + click, or Ctrl + click (HyperView style)
        if (d.button === 1 || (d.button === 0 && (ev.altKey || (nav === "hyperview" && ev.ctrlKey)))) {
          const hit = this.pick(x, y); if (hit && hit.node != null) this.setRotationCenter(this.pos(hit.node)); return;
        }
        if (d.button === 0 && this.opts.onClick) this.opts.onClick(x, y, ev, this);
      });
      cv.addEventListener("wheel", (e) => {
        e.preventDefault(); const r = cv.getBoundingClientRect();
        this.zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY > 0 ? 1 / 1.15 : 1.15);
      }, { passive: false });
      cv.addEventListener("dblclick", (e) => { if (!(this.opts.overlayHit && this.opts.overlayHit(e.offsetX, e.offsetY, this))) this.fit(); });
    }
    /** canvas with the 3D picture and its overlay; scale > 1 for print quality */
    snapshot(scale = 1) {
      const old = this.dpr; if (scale !== 1) this.dpr = (window.devicePixelRatio || 1) * scale;
      this.render();
      const c = document.createElement("canvas"); c.width = this.cv.width; c.height = this.cv.height;
      const g = c.getContext("2d"); g.drawImage(this.cv, 0, 0); g.drawImage(this.ov, 0, 0);
      this.dpr = old; this.render();
      return c;
    }
  }
  const PCOL = [[66, 133, 244], [234, 67, 53], [52, 168, 83], [251, 188, 5], [154, 77, 214], [0, 172, 193], [255, 112, 67], [124, 179, 66], [236, 64, 122], [92, 107, 192], [255, 167, 38], [38, 166, 154], [141, 110, 99], [120, 144, 156], [212, 225, 87], [171, 71, 188]];
  function partColor(i) {
    const c = PCOL[i % PCOL.length], k = Math.floor(i / PCOL.length) % 3;
    return k === 0 ? c : c.map((v) => Math.round(k === 1 ? v * 0.7 : v + (255 - v) * 0.35));
  }
  function fmt(v) { const a = Math.abs(v); if (a === 0) return "0"; return a < 1e-3 || a >= 1e5 ? v.toExponential(3) : (+v.toPrecision(4)).toString(); }
  return { D3View, partColor, VIEWS, CMAPS, NAV, lut };
})();
