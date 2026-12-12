/* BinView reader for OpenRadioss / OpenCourant animation files (jobA001, jobA002, …), no dependencies.
 *
 * Each file holds one output state: deformed coordinates, connectivity, parts, deletion flags and the
 * requested results (nodal scalars and vectors, element scalars and tensors). Big-endian, 4-byte words.
 * The geometry is read once from the first file; for every state only the bytes of the result being shown
 * are read, with File.slice. The model exposes the same interface as BVD3.D3plot, so the 3D viewer,
 * parts list, fringes, measurements, comparison and reports work unchanged.
 *
 * Layout written from the file structure (checked against the OpenCourant anim_to_vtk converter, which is
 * used only as a test reference). Values are in the model's units.
 */
const BVRad = (() => {
  "use strict";
  const BE = false;                                   // DataView little-endian flag: false = big-endian
  const D3 = typeof BVD3 !== "undefined" ? BVD3 : require("./d3plot.js");   // shared stress helpers
  const NAME = 50, FNAME = 81;                        // fixed string widths for part names and result names

  /** Animation files end in A followed by at least three digits: jobA001, jobA0123. */
  const isAnimName = (n) => /A\d{3,}$/.test(n);
  const animPrefix = (n) => n.replace(/A\d{3,}$/, "");
  const animNum = (n) => { const m = /A(\d{3,})$/.exec(n); return m ? +m[1] : -1; };

  /** small random-access reader over a File, caching one window */
  class Rd {
    constructor(file) { this.file = file; this.a = 0; this.buf = null; this.dv = null; }
    async need(off, len) {
      if (this.buf && off >= this.a && off + len <= this.a + this.buf.byteLength) return;
      const a = Math.max(0, off), b = Math.min(this.file.size, Math.max(off + len, off + 65536));
      if (b - a < len) throw new Error(`${this.file.name}: file ends early (truncated, or not a Radioss animation file)`);
      this.buf = await this.file.slice(a, b).arrayBuffer(); this.dv = new DataView(this.buf); this.a = a;
    }
    async i(off) { await this.need(off, 4); return this.dv.getInt32(off - this.a, BE); }
    async f(off) { await this.need(off, 4); return this.dv.getFloat32(off - this.a, BE); }
    async strs(off, n, w) {
      if (!n) return [];
      await this.need(off, n * w);
      const u = new Uint8Array(this.buf, off - this.a, n * w), dec = new TextDecoder("latin1"), out = [];
      for (let k = 0; k < n; k++) out.push(dec.decode(u.subarray(k * w, (k + 1) * w)).replace(/[\0\x01]/g, " ").trim());
      return out;
    }
  }
  /** big-endian arrays straight from a byte range */
  async function readF32(file, off, n) {
    const out = new Float32Array(n); if (!n) return out;
    const dv = new DataView(await file.slice(off, off + 4 * n).arrayBuffer());
    if (dv.byteLength < 4 * n) throw new Error(`${file.name}: file ends early`);
    for (let k = 0; k < n; k++) out[k] = dv.getFloat32(4 * k, BE);
    return out;
  }
  async function readI32(file, off, n) {
    const out = new Int32Array(n); if (!n) return out;
    const dv = new DataView(await file.slice(off, off + 4 * n).arrayBuffer());
    if (dv.byteLength < 4 * n) throw new Error(`${file.name}: file ends early`);
    for (let k = 0; k < n; k++) out[k] = dv.getInt32(4 * k, BE);
    return out;
  }
  async function readU8(file, off, n) { return new Uint8Array(await file.slice(off, off + n).arrayBuffer()); }

  /**
   * Byte offsets of every block in one animation file. Only counts and names are read here.
   * Returns { time, flags, n2, n3, n1, off: {...}, names: {...} }.
   */
  async function layout(file) {
    const r = new Rd(file);
    await r.need(0, 400);
    const magic = await r.i(0);
    if (magic < 0x5400 || magic > 0x54ff) throw new Error(`${file.name}: not a Radioss animation file (unknown header ${magic})`);
    const L = { file, magic, time: await r.f(4), off: {}, names: {} };
    let p = 8 + 3 * FNAME;
    L.flags = []; for (let k = 0; k < 10; k++) { L.flags.push(await r.i(p)); p += 4; }
    const [hasMass, hasNum, has3D, has1D, hasHier, hasTH, , hasSPH] = L.flags;
    const c = []; for (let k = 0; k < 8; k++) { c.push(await r.i(p)); p += 4; }
    const [nN, nF, nP, nFunc, nEF, nV, nT, nSk] = c;
    L.n2 = { nodes: nN, elems: nF, parts: nP, nFunc, nEF, nV, nT };
    const O = L.off, N = L.names;
    p += 2 * 6 * nSk;
    O.coor = p; p += 12 * nN;
    O.conn2 = p; p += 16 * nF;
    O.del2 = p; p += nF;
    O.part2 = p; p += 4 * nP;
    N.part2 = await r.strs(p, nP, NAME); p += NAME * nP;
    p += 2 * 3 * nN;                                  // nodal normals (int16) – not needed, shading is computed
    N.func = await r.strs(p, nFunc + nEF, FNAME); p += FNAME * (nFunc + nEF);
    O.nfunc = p; p += 4 * nN * nFunc;
    O.efunc2 = p; p += 4 * nF * nEF;
    N.vect = await r.strs(p, nV, FNAME); p += FNAME * nV;
    O.vect = p; p += 12 * nN * nV;
    N.tens2 = await r.strs(p, nT, FNAME); p += FNAME * nT;
    O.tens2 = p; p += 12 * nF * nT;
    if (hasMass === 1) p += 4 * (nF + nN);
    if (hasNum) { O.nodNum = p; p += 4 * nN; O.elNum2 = p; p += 4 * nF; }
    if (hasHier) p += 12 * nP;
    L.n3 = { elems: 0, parts: 0, nEF: 0, nT: 0 };
    if (has3D) {
      const n3 = await r.i(p), p3 = await r.i(p + 4), f3 = await r.i(p + 8), t3 = await r.i(p + 12); p += 16;
      L.n3 = { elems: n3, parts: p3, nEF: f3, nT: t3 };
      O.conn3 = p; p += 32 * n3;
      O.del3 = p; p += n3;
      O.part3 = p; p += 4 * p3;
      N.part3 = await r.strs(p, p3, NAME); p += NAME * p3;
      N.efunc3 = await r.strs(p, f3, FNAME); p += FNAME * f3;
      O.efunc3 = p; p += 4 * n3 * f3;
      N.tens3 = await r.strs(p, t3, FNAME); p += FNAME * t3;
      O.tens3 = p; p += 24 * n3 * t3;
      if (hasMass === 1) p += 4 * n3;
      if (hasNum === 1) { O.elNum3 = p; p += 4 * n3; }
      if (hasHier) p += 12 * p3;
    }
    L.n1 = { elems: 0, parts: 0, nEF: 0, nT: 0 };
    if (has1D) {
      const n1 = await r.i(p), p1 = await r.i(p + 4), f1 = await r.i(p + 8), t1 = await r.i(p + 12), sk = await r.i(p + 16); p += 20;
      L.n1 = { elems: n1, parts: p1, nEF: f1, nT: t1 };
      O.conn1 = p; p += 8 * n1;
      O.del1 = p; p += n1;
      O.part1 = p; p += 4 * p1;
      N.part1 = await r.strs(p, p1, NAME); p += NAME * p1;
      N.efunc1 = await r.strs(p, f1, FNAME); p += FNAME * f1;
      O.efunc1 = p; p += 4 * n1 * f1;
      N.tors1 = await r.strs(p, t1, FNAME); p += FNAME * t1;
      O.tors1 = p; p += 36 * n1 * t1;
      if (sk) p += 4 * n1;
      if (hasMass === 1) p += 4 * n1;
      if (hasNum === 1) { O.elNum1 = p; p += 4 * n1; }
      if (hasHier) p += 12 * p1;
    }
    L.end = p; L.hasSPH = !!hasSPH; L.hasTH = !!hasTH;
    if (p > file.size) throw new Error(`${file.name}: file is shorter than its header says (truncated?)`);
    return L;
  }

  /** "12:Rail_inner" → {id: 12, title: "Rail_inner"} */
  function partName(s, fallbackId) {
    const m = /^\s*(-?\d+)\s*:\s*(.*)$/.exec(s);
    return m ? { id: +m[1], title: m[2].trim() } : { id: fallbackId, title: s };
  }
  /** layer tag of a result name: "Stress (upper)" → top, "Plast Strn Layer   3" → 3, "Stress" → mid */
  function layerTag(name) {
    const s = name.toLowerCase();
    if (/upper|top/.test(s)) return "top";
    if (/lower|bottom|bot\b/.test(s)) return "bot";
    const m = /layer\s*(\d+)|\(\s*(\d+)\s*\)|ip\s*(\d+)/.exec(s);
    if (m) return +(m[1] || m[2] || m[3]);
    return "mid";
  }

  class RadAnim {
    /** files: File objects of one animation family (jobA001, jobA002 …), any order */
    static async open(files, onProgress = () => {}) {
      const fam = [...files].filter((f) => f.size > 0 && isAnimName(f.name)).sort((a, b) => animNum(a.name) - animNum(b.name));
      if (!fam.length) throw new Error("no Radioss animation files (jobA001 …)");
      const d = new RadAnim(); d.files = fam; d.name = animPrefix(fam[0].name) || fam[0].name; d.ws = 4; d.kind = "radioss";
      const L = [];
      for (let k = 0; k < fam.length; k++) { L.push(await layout(fam[k])); onProgress(0.6 * (k + 1) / fam.length); }
      // a state is usable only if its mesh matches the first file (no remeshing support)
      const L0 = L[0], same = (x) => x.n2.nodes === L0.n2.nodes && x.n2.elems === L0.n2.elems && x.n3.elems === L0.n3.elems && x.n1.elems === L0.n1.elems;
      d.L = L.filter(same);
      if (d.L.length < L.length) console.warn(`Radioss animation: ${L.length - d.L.length} file(s) with a different mesh were skipped`);
      d.states = d.L.map((x) => ({ file: x.file, L: x }));
      d.times = Float64Array.from(d.L, (x) => x.time);
      await d._geometry(onProgress);
      d.cache = new Map();
      return d;
    }

    async _geometry(onProgress) {
      const L = this.L[0], file = L.file, O = L.off;
      const n = { nodes: L.n2.nodes, solids: L.n3.elems, tshells: 0, beams: L.n1.elems, shells: L.n2.elems };
      this.n = n;
      // initial coordinates: first state minus its displacement (if written), else the first state itself
      const X = await readF32(file, O.coor, 3 * n.nodes);
      const iDisp = L.names.vect.findIndex((v) => /^displacement/i.test(v));
      if (iDisp >= 0) { const u = await readF32(file, O.vect + 12 * n.nodes * iDisp, 3 * n.nodes); for (let k = 0; k < X.length; k++) X[k] -= u[k]; }
      this.X0 = X; this.iDisp = iDisp;
      onProgress(0.75);
      const nodNum = O.nodNum != null ? await readI32(file, O.nodNum, n.nodes) : null;
      this.nodeIds = nodNum || Int32Array.from({ length: n.nodes }, (_, i) => i + 1);
      // parts of the three families, each given as a cumulative end index
      this.parts = [];
      const famParts = async (count, partOff, names, nPart) => {
        const ends = await readI32(file, partOff, nPart), part = new Int32Array(count), base = this.parts.length;
        let e0 = 0;
        for (let k = 0; k < nPart; k++) {
          const e1 = Math.min(count, ends[k]), pn = partName(names[k], base + k + 1);
          // rigid walls and cross sections are written as display-only 2D parts: shown, but carry no results
          const aux = /^(rwall|new sect|sect(ion)?\b)/i.test(pn.title);
          this.parts.push({ index: base + k, id: pn.id, title: pn.title, matType: aux ? 20 : 0, aux, nElem: Math.max(0, e1 - e0) });
          for (let e = e0; e < e1; e++) part[e] = base + k;
          e0 = e1;
        }
        return part;
      };
      const seq = (k) => Int32Array.from({ length: k }, (_, i) => i + 1);
      // solids (3D): 8 nodes, 0-based
      this.solids = { conn: new Int32Array(0), part: new Int32Array(0), ids: new Int32Array(0) };
      if (n.solids) {
        this.solids.conn = await readI32(file, O.conn3, 8 * n.solids);
        this.solids.part = await famParts(n.solids, O.part3, L.names.part3, L.n3.parts);
        this.solids.ids = O.elNum3 != null ? await readI32(file, O.elNum3, n.solids) : seq(n.solids);
      }
      this.tshells = { conn: new Int32Array(0), part: new Int32Array(0), ids: new Int32Array(0) };
      // shells (2D): 4 nodes, triangles repeat the third node
      this.shells = { conn: await readI32(file, O.conn2, 4 * n.shells), part: null, ids: null };
      this.shells.part = await famParts(n.shells, O.part2, L.names.part2, L.n2.parts);
      this.shells.ids = O.elNum2 != null ? await readI32(file, O.elNum2, n.shells) : seq(n.shells);
      // beams, springs, spot welds (1D): 2 nodes
      this.beams = { conn: new Int32Array(0), part: new Int32Array(0), ids: new Int32Array(0) };
      if (n.beams) {
        this.beams.conn = await readI32(file, O.conn1, 2 * n.beams);
        this.beams.part = await famParts(n.beams, O.part1, L.names.part1, L.n1.parts);
        this.beams.ids = O.elNum1 != null ? await readI32(file, O.elNum1, n.beams) : seq(n.beams);
      }
      this.partIds = Int32Array.from(this.parts, (p) => p.id);
      const aux = []; for (let e = 0; e < n.shells; e++) if (this.parts[this.shells.part[e]].aux) aux.push(e);
      this.auxShells = aux.length ? Int32Array.from(aux) : null;
      this.n.parts = this.parts.length;
      this._results();
      // interface fields the app reads
      this.h = { iu: true };
      this.f = { layers: Math.max(1, this.shellStress.length, this.shellEps.length), ndim: 3 };
      onProgress(1);
    }

    /** classify the result names of the first file into the keys BinView understands */
    _results() {
      const N = this.L[0].names;
      const group = (names, re) => names.map((nm, i) => ({ i, nm, tag: layerTag(nm) })).filter((x) => re.test(x.nm));
      // shells: stress tensors and plastic-strain scalars by layer; anything else is offered under its own name
      const isEps = /plast(ic)?\s*str(ai)?n|^epsp/i;
      this.shellStress = group(N.tens2, /stress/i);
      const fNames = N.func, nFunc = this.L[0].n2.nFunc;
      this.nodeFuncs = fNames.slice(0, nFunc).map((nm, i) => ({ i, nm }));
      const eNames = fNames.slice(nFunc);
      this.shellEps = group(eNames, isEps);
      this.shellOther = eNames.map((nm, i) => ({ i, nm })).filter((x) => !isEps.test(x.nm));
      this.shellThk = this.shellOther.find((x) => /^thick/i.test(x.nm)) || null;
      this.solidStress = group(N.tens3 || [], /stress/i);
      this.solidEps = group(N.efunc3 || [], isEps);
      this.solidOther = (N.efunc3 || []).map((nm, i) => ({ i, nm })).filter((x) => !isEps.test(x.nm));
      this.beamOther = (N.efunc1 || []).map((nm, i) => ({ i, nm }));
      this.vectors = N.vect.map((nm, i) => ({ i, nm }));
      this.iVel = this.vectors.findIndex((v) => /^velocit/i.test(v.nm)); this.iAcc = this.vectors.findIndex((v) => /^accel/i.test(v.nm));
    }

    results() {
      const R = [{ key: "part", label: "Part colours", loc: "part" },
        { key: "disp", label: "Displacement |U|", loc: "node", dim: "length" }, { key: "dx", label: "X displacement", loc: "node", dim: "length" },
        { key: "dy", label: "Y displacement", loc: "node", dim: "length" }, { key: "dz", label: "Z displacement", loc: "node", dim: "length" }];
      if (this.iVel >= 0) R.push({ key: "vel", label: "Velocity |V|", loc: "node", dim: "velocity" });
      if (this.iAcc >= 0) R.push({ key: "acc", label: "Acceleration |A|", loc: "node", dim: "accel" });
      for (const v of this.vectors) if (v.i !== this.iDisp && v.i !== this.iVel && v.i !== this.iAcc) R.push({ key: `nv:${v.i}`, label: `${v.nm} |·|`, loc: "node", dim: dimOf(v.nm) });
      for (const s of this.nodeFuncs) R.push({ key: `nf:${s.i}`, label: s.nm, loc: "node", dim: dimOf(s.nm) });
      const stress = this.shellStress.length || this.solidStress.length, layered = this.shellStress.length > 1;
      if (stress) R.push({ key: "vm", label: "von Mises stress", loc: "elem", dim: "stress", layered }, { key: "p", label: "Pressure", loc: "elem", dim: "stress", layered },
        { key: "s1", label: "Max principal stress", loc: "elem", dim: "stress", layered },
        { key: "sx", label: "Stress XX", loc: "elem", dim: "stress", layered }, { key: "sy", label: "Stress YY", loc: "elem", dim: "stress", layered },
        { key: "sz", label: "Stress ZZ", loc: "elem", dim: "stress", layered }, { key: "sxy", label: "Stress XY", loc: "elem", dim: "stress", layered });
      if (this.shellEps.length || this.solidEps.length) R.push({ key: "eps", label: "Effective plastic strain", loc: "elem", dim: "none", layered: this.shellEps.length > 1 });
      if (this.shellThk) R.push({ key: "thk", label: "Shell thickness", loc: "elem", dim: "length" }, { key: "thkp", label: "Thickness change %", loc: "elem", dim: "none" });
      for (const s of this.shellOther) if (s !== this.shellThk) R.push({ key: `es:${s.i}`, label: `${s.nm} (shells)`, loc: "elem", dim: dimOf(s.nm) });
      for (const s of this.solidOther) R.push({ key: `eo:${s.i}`, label: `${s.nm} (solids)`, loc: "elem", dim: dimOf(s.nm) });
      for (const s of this.beamOther) R.push({ key: `eb:${s.i}`, label: `${s.nm} (1D)`, loc: "elem", dim: dimOf(s.nm) });
      if (this.L[0].n1.nT > 0) R.push({ key: "nax", label: "Beam axial force", loc: "elem", dim: "force" });
      return R;
    }

    get nElem() { const n = this.n; return n.solids + n.tshells + n.shells + n.beams; }
    fams() {
      const n = this.n;
      return [
        { name: "solid", fam: this.solids, k: 8, base: 0, count: n.solids },
        { name: "tshell", fam: this.tshells, k: 8, base: n.solids, count: 0 },
        { name: "shell", fam: this.shells, k: 4, base: n.solids, count: n.shells },
        { name: "beam", fam: this.beams, k: 2, base: n.solids + n.shells, count: n.beams },
      ];
    }
    elemInfo(g) {
      for (const F of this.fams()) if (F.count && g < F.base + F.count) { const e = g - F.base; return { type: F.name, e, id: F.fam.ids[e], part: this.parts[F.fam.part[e]], nodes: Array.from(F.fam.conn.subarray(e * F.k, e * F.k + F.k)) }; }
      return null;
    }

    async _cached(key, fn) {
      if (this.cache.has(key)) { const v = this.cache.get(key); this.cache.delete(key); this.cache.set(key, v); return v; }
      const v = await fn(); this.cache.set(key, v);
      let bytes = 0; for (const x of this.cache.values()) bytes += x && x.byteLength ? x.byteLength : 0;
      while (bytes > 768 * 1048576 && this.cache.size > 2) { const [k0, v0] = this.cache.entries().next().value; this.cache.delete(k0); bytes -= v0 && v0.byteLength ? v0.byteLength : 0; }
      return v;
    }
    coords(s) { const st = this.states[s]; return this._cached(`x${s}`, () => readF32(st.file, st.L.off.coor, 3 * this.n.nodes)); }
    async nodeVec(s, kind) {
      const i = kind === "vel" ? this.iVel : kind === "acc" ? this.iAcc : -1; if (i < 0) return null;
      return this._vec(s, i);
    }
    _vec(s, i) { const st = this.states[s], nn = this.n.nodes; return this._cached(`v${i}:${s}`, () => readF32(st.file, st.L.off.vect + 12 * nn * i, 3 * nn)); }

    /** alive flags in render order [solids, shells, beams]; null when nothing is ever deleted */
    alive(s) {
      return this._cached(`d${s}`, async () => {
        const st = this.states[s], O = st.L.off, n = this.n, out = new Uint8Array(this.nElem);
        const put = async (off, count, base) => { if (!count) return; const u = await readU8(st.file, off, count); for (let k = 0; k < count; k++) out[base + k] = u[k] ? 1 : 0; };
        await put(O.del3, n.solids, 0); await put(O.del2, n.shells, n.solids); await put(O.del1, n.beams, n.solids + n.shells);
        return out.every((v) => v === 1) ? null : out;
      });
    }

    nodeScalar(s, key) {
      return this._cached(`n${key}:${s}`, async () => {
        const nn = this.n.nodes, out = new Float32Array(nn);
        if (key === "vel" || key === "acc" || key.startsWith("nv:")) {
          const v = key.startsWith("nv:") ? await this._vec(s, +key.slice(3)) : await this.nodeVec(s, key);
          if (!v) return out.fill(NaN);
          for (let i = 0; i < nn; i++) out[i] = Math.hypot(v[3 * i], v[3 * i + 1], v[3 * i + 2]);
          return out;
        }
        if (key.startsWith("nf:")) { const st = this.states[s]; return readF32(st.file, st.L.off.nfunc + 4 * nn * +key.slice(3), nn); }
        const X = await this.coords(s), X0 = this.X0, c = { dx: 0, dy: 1, dz: 2 }[key];
        for (let i = 0; i < nn; i++) out[i] = c == null ? Math.hypot(X[3 * i] - X0[3 * i], X[3 * i + 1] - X0[3 * i + 1], X[3 * i + 2] - X0[3 * i + 2]) : X[3 * i + c] - X0[3 * i + c];
        return out;
      });
    }

    /** the entries (tensors or scalars) to combine for a layer choice */
    _pick(list, layer) {
      if (list.length <= 1) return list;
      const by = (t) => list.filter((x) => x.tag === t);
      const nums = list.filter((x) => typeof x.tag === "number").sort((a, b) => a.tag - b.tag);
      if (layer === "max") return list;
      if (layer === "top") return by("top").length ? by("top") : nums.slice(-1);
      if (layer === "bot") return by("bot").length ? by("bot") : nums.slice(0, 1);
      if (by("mid").length) return by("mid");
      if (nums.length) return nums.length % 2 ? [nums[(nums.length - 1) / 2]] : [nums[nums.length / 2 - 1], nums[nums.length / 2]];
      return list;
    }

    elemScalar(s, key, layer = "max") {
      return this._cached(`e${key}:${layer}:${s}`, async () => {
        const out = new Float32Array(this.nElem).fill(NaN), n = this.n, st = this.states[s], O = st.L.off;
        if (key === "thkp") {
          const t0 = await this.elemScalar(0, "thk", layer), t = await this.elemScalar(s, "thk", layer);
          for (let i = 0; i < out.length; i++) out[i] = t0[i] > 0 ? (100 * (t[i] - t0[i])) / t0[i] : NaN;
          return out;
        }
        const mx = key === "vm" || key === "eps" || key === "s1";
        const combine = (vals, base) => {         // vals: Float32Array[] per picked layer → out
          if (!vals.length) return;
          const cnt = vals[0].length;
          for (let e = 0; e < cnt; e++) {
            let v = mx && vals.length > 1 ? -Infinity : 0;
            for (const a of vals) v = mx && vals.length > 1 ? Math.max(v, a[e]) : v + a[e] / vals.length;
            out[base + e] = v;
          }
        };
        const tensorScalar = async (list, off, count, width) => {
          const picks = this._pick(list, layer), vals = [];
          for (const t of picks) {
            const raw = await readF32(st.file, off + 4 * width * count * t.i, width * count), v = new Float32Array(count);
            for (let e = 0; e < count; e++) {
              const b = e * width;
              // shells store xx yy xy; solids store xx yy zz xy zx yz (the shared helper takes xx yy zz xy yz zx)
              v[e] = width === 3 ? D3.stressVal([raw[b], raw[b + 1], 0, raw[b + 2], 0, 0], 0, key, true, 6, false)
                : D3.stressVal([raw[b], raw[b + 1], raw[b + 2], raw[b + 3], raw[b + 5], raw[b + 4]], 0, key, true, 6, false);
            }
            vals.push(v);
          }
          return vals;
        };
        const scalarList = async (list, off, count) => {
          const picks = this._pick(list, layer), vals = [];
          for (const t of picks) vals.push(await readF32(st.file, off + 4 * count * t.i, count));
          return vals;
        };
        if (["vm", "p", "s1", "sx", "sy", "sz", "sxy"].includes(key)) {
          if (n.solids && this.solidStress.length) combine(await tensorScalar(this.solidStress, O.tens3, n.solids, 6), 0);
          if (n.shells && this.shellStress.length) combine(await tensorScalar(this.shellStress, O.tens2, n.shells, 3), n.solids);
        } else if (key === "eps") {
          if (n.solids && this.solidEps.length) combine(await scalarList(this.solidEps, O.efunc3, n.solids), 0);
          if (n.shells && this.shellEps.length) combine(await scalarList(this.shellEps, O.efunc2, n.shells), n.solids);
        } else if (key === "thk" && this.shellThk) {
          out.set(await readF32(st.file, O.efunc2 + 4 * n.shells * this.shellThk.i, n.shells), n.solids);
        } else if (key.startsWith("es:")) {
          out.set(await readF32(st.file, O.efunc2 + 4 * n.shells * +key.slice(3), n.shells), n.solids);
        } else if (key.startsWith("eo:")) {
          out.set(await readF32(st.file, O.efunc3 + 4 * n.solids * +key.slice(3), n.solids), 0);
        } else if (key.startsWith("eb:")) {
          out.set(await readF32(st.file, O.efunc1 + 4 * n.beams * +key.slice(3), n.beams), n.solids + n.shells);
        } else if (key === "nax" && n.beams && this.L[0].n1.nT > 0) {
          const raw = await readF32(st.file, O.tors1, 9 * n.beams);
          for (let e = 0; e < n.beams; e++) out[n.solids + n.shells + e] = raw[9 * e];
        }
        if (this.auxShells) for (const e of this.auxShells) out[n.solids + e] = NaN;
        return out;
      });
    }

    /** value of one element or node at every state */
    async history(target, key, layer = "max", onProgress = () => {}) {
      const ns = this.states.length, out = new Float64Array(ns);
      for (let s = 0; s < ns; s++) {
        if (target.node != null) { const v = await this.nodeScalar(s, key); out[s] = v[target.node]; }
        else { const v = await this.elemScalar(s, key, layer); out[s] = v[target.elem]; }
        onProgress((s + 1) / ns);
      }
      return out;
    }
    async nodeCoords(s, nodes) {
      const X = await this.coords(s), out = new Float32Array(3 * nodes.length);
      nodes.forEach((nd, k) => out.set(X.subarray(3 * nd, 3 * nd + 3), 3 * k));
      return out;
    }
    async nodesHistory(nodes, onProgress = () => {}) {
      const ns = this.states.length, out = new Array(ns);
      for (let s = 0; s < ns; s++) { out[s] = await this.nodeCoords(s, nodes); onProgress((s + 1) / ns); }
      return out;
    }
    summary() {
      const n = this.n;
      return `${n.nodes.toLocaleString()} nodes · ${[[n.shells, "shells"], [n.solids, "solids"], [n.beams, "1D elements"]].filter((x) => x[0]).map((x) => `${x[0].toLocaleString()} ${x[1]}`).join(" · ")} · ${this.parts.length} parts · ${this.states.length} states · Radioss animation`;
    }
  }

  /** physical dimension from a result name, for unit conversion */
  function dimOf(name) {
    const s = name.toLowerCase();
    if (/stress|pressure|von mises/.test(s)) return "stress";
    if (/force/.test(s)) return "force";
    if (/energy/.test(s) && /specific/.test(s)) return "none";
    if (/energy/.test(s)) return "energy";
    if (/velocit/.test(s)) return "velocity";
    if (/acceler/.test(s)) return "accel";
    if (/thick|displac|length/.test(s)) return "length";
    return "none";
  }

  return { RadAnim, isAnimName, animPrefix, animNum, layout, layerTag };
})();
if (typeof module !== "undefined") module.exports = BVRad;
