/* BinView d3plot reader – LS-DYNA d3plot family (d3plot, d3plot01, …), no dependencies.
 *
 * Reads the control section and geometry once, then reads state data on demand with File.slice,
 * so multi-GB families open quickly and only the states you look at are read.
 * Supports single and double precision, solids, thick shells, beams, shells (incl. rigid shells
 * without results), user IDs, part titles and element/node deletion. Values are in the model's units.
 * Format reference: LS-DYNA Database Manual ("d3plot"), cross-checked against lasso-python.
 */
const BVD3 = (() => {
  "use strict";
  const LITTLE = true;
  const isMarker = (v) => Math.abs(v + 999999) < 0.5;
  const sufNum = (name) => { const m = /(\d+)$/.exec(name); return m && !/^d3plot$/i.test(name) ? +m[1] : -1; };

  /** Lazily grown view of the start of the root file (geometry lives there). */
  class Head {
    constructor(file, ws) { this.file = file; this.ws = ws; this.buf = null; this.dv = null; this.len = 0; }
    async need(endByte) {
      if (endByte <= this.len) return;
      if (endByte > this.file.size) throw new Error(`${this.file.name}: file ends inside the geometry section (truncated, or not a d3plot)`);
      const want = Math.min(this.file.size, Math.max(endByte, this.len * 2, 1 << 20));
      this.buf = await this.file.slice(0, want).arrayBuffer(); this.dv = new DataView(this.buf); this.len = want;
    }
    i(b) { return this.ws === 4 ? this.dv.getInt32(b, LITTLE) : Number(this.dv.getBigInt64(b, LITTLE)); }
    f(b) { return this.ws === 4 ? this.dv.getFloat32(b, LITTLE) : this.dv.getFloat64(b, LITTLE); }
    ints(b, n) {
      if (this.ws === 4) return new Int32Array(this.buf.slice(b, b + 4 * n));
      const out = new Int32Array(n); for (let k = 0; k < n; k++) out[k] = Number(this.dv.getBigInt64(b + 8 * k, LITTLE)); return out;
    }
    floats(b, n) {
      if (this.ws === 4) return new Float32Array(this.buf.slice(b, b + 4 * n));
      return Float32Array.from(new Float64Array(this.buf.slice(b, b + 8 * n)));
    }
    text(b, n) { return new TextDecoder("latin1").decode(new Uint8Array(this.buf, b, n)).replace(/\0/g, " ").trim(); }
  }
  const dig = (v, k) => Math.floor(Math.abs(v) / 10 ** k) % 10;

  async function lastNonZero(file) {
    const CH = 1 << 20;
    for (let end = file.size; end > 0; end -= CH) {
      const start = Math.max(0, end - CH), u = new Uint8Array(await file.slice(start, end).arrayBuffer());
      for (let k = u.length - 1; k >= 0; k--) if (u[k]) return start + k + 1;
    }
    return 0;
  }

  class D3plot {
    /** files: File objects of one d3plot family (any order). */
    static async open(files, onProgress = () => {}) {
      const fam = [...files].filter((f) => f.size > 0).sort((a, b) => sufNum(a.name) - sufNum(b.name));
      if (!fam.length) throw new Error("no d3plot files");
      const d = new D3plot(); d.files = fam; d.name = fam[0].name;
      await d._geometry(fam[0]); onProgress(0.5);
      await d._indexStates(onProgress);
      return d;
    }

    async _geometry(file) {
      // ---- word size: filetype word (1 d3plot, 5 d3part, 11 eigen) at word 11
      const probe = new DataView(await file.slice(0, 512).arrayBuffer());
      const ft = (v) => [1, 5, 11].includes(v > 1000 ? v - 1000 : v);
      let ws;
      if (ft(probe.getInt32(44, LITTLE))) ws = 4;
      else if (probe.byteLength >= 96 && ft(Number(probe.getBigInt64(88, LITTLE)))) ws = 8;
      else throw new Error(`${file.name}: not an LS-DYNA d3plot (unknown file type word)`);
      const H = new Head(file, ws); this.ws = ws; await H.need(80 * ws);
      const w = (k) => H.i(k * ws);
      const h = {
        title: H.text(0, 10 * ws), runtime: w(10), filetype: w(11), version: H.f(14 * ws), ndimRaw: w(15), numnp: w(16), icode: w(17), nglbv: w(18),
        it: w(19), iu: w(20), iv: w(21), ia: w(22), nel8: w(23), nummat8: w(24), numds: w(25), nv3d: w(27), nel2: w(28), nummat2: w(29),
        nv1d: w(30), nel4: w(31), nummat4: w(32), nv2d: w(33), neiph: w(34), neips: w(35), maxint: w(36), nmsph: w(37), ngpsph: w(38),
        narbs: w(39), nelt: w(40), nummatt: w(41), nv3dt: w(42), ioshl: [w(43), w(44), w(45), w(46)], ialemat: w(47), ncfdv1: w(48),
        nadapt: w(50), nmmat: w(51), numfluid: w(52), inn: w(53), npefg: w(54), nel48: w(55), idtdt: w(56), extra: w(57),
      };
      if (h.extra > 0) {
        await H.need((64 + h.extra) * ws);
        const x = (k) => (k < h.extra ? w(64 + k) : 0);
        Object.assign(h, { nel20: x(0), nt3d: x(1), nel27: x(2), neipb: x(3), nel21p: x(4), nel15t: x(5), soleng: x(6), nel20t: x(7), nel40p: x(8), nel64: x(9), quadr: x(10), cubic: x(11) });
      }
      this.h = h;
      // ---- flags (as in the LS-DYNA database manual)
      let ndim = h.ndimRaw, mattyp = false, road = false, rigidBody = false, reducedRigid = false;
      if (ndim === 5 || ndim === 7) mattyp = true;
      if (ndim === 6 || ndim === 7) road = true;
      if (ndim === 8 || ndim === 9) { rigidBody = true; if (ndim === 9) { road = true; reducedRigid = true; } }
      ndim = ndim === 2 ? 2 : 3;
      const f = {
        ndim, mattyp, road, rigidBody, reducedRigid,
        temps: dig(h.it, 0) >= 1, tempLayers: dig(h.it, 0) === 3, flux: dig(h.it, 0) >= 2, massScale: dig(h.it, 1) === 1,
        tgrad: dig(h.idtdt, 0) === 1, resid: dig(h.idtdt, 1) === 1,
        nel8: Math.abs(h.nel8), tet10: h.nel8 < 0,
        layers: 3, nodeDel: false, elemDel: false,
        shellStress: h.ioshl[0] === 1000, shellEps: h.ioshl[1] === 1000, solidStress: h.ioshl[0] === 1000 || h.ioshl[0] === 999,
        solidEps: h.ioshl[1] === 1000 || h.ioshl[1] === 999, shellForces: h.ioshl[2] === 1000, shellExtra: h.ioshl[3] === 1000,
      };
      if (h.maxint >= 0) f.layers = h.maxint; else if (h.maxint <= -10000) { f.elemDel = true; f.layers = -h.maxint - 10000; } else { f.nodeDel = true; f.layers = -h.maxint; }
      f.strain = false;
      if (h.idtdt > 100) f.strain = dig(h.idtdt, 4) === 1;
      else if (h.nv2d > 0) f.strain = h.nv2d - f.layers * (6 * f.shellStress + f.shellEps + h.neips) - 8 * f.shellForces - 4 * f.shellExtra > 1;
      else if (h.nv3dt > 0) f.strain = h.nv3dt - f.layers * (6 * f.shellStress + f.shellEps + h.neips) > 1;
      const solidBase = 6 * f.solidStress + f.solidEps + h.neiph;
      f.solidLayers = h.nv3d / Math.max(solidBase, 1) >= 8 ? 8 : 1;
      this.f = f;
      if (h.ncfdv1 && h.ncfdv1 !== 67108864) console.warn("d3plot: CFD data present – not supported, states may be misread");

      let p = (64 + Math.max(0, h.extra)) * ws;            // byte position
      const n = { nodes: h.numnp, solids: f.nel8, tshells: h.nelt, beams: h.nel2, shells: h.nel4, parts: h.nmmat };
      this.n = n;
      // ---- material type section
      this.nRigidShells = 0; this.partMatType = null;
      if (mattyp) {
        await H.need(p + (2 + n.parts) * ws);
        this.nRigidShells = H.i(p); const nm = H.i(p + ws);
        if (nm === n.parts) this.partMatType = H.ints(p + 2 * ws, n.parts);
        p += (2 + n.parts) * ws;
      }
      if (h.ialemat > 0) p += h.ialemat * ws;
      // ---- SPH flags
      this.nSphVars = 0;
      if (h.nmsph > 0) {
        await H.need(p + 11 * ws);
        const s = []; for (let k = 0; k < 11; k++) s.push(H.i(p + k * ws));
        const hist = s[0] === 10 ? 0 : s[10];
        this.nSphVars = s[1] + s[2] + s[3] + s[4] + s[5] + s[6] + s[7] + Math.abs(s[8]) + s[9] + hist + 1;
        p += s[0] * ws;
      }
      // ---- airbag particle header
      this.airbag = null;
      if (h.npefg > 0 && h.npefg < 1e7) {
        await H.need(p + 5 * ws);
        const ab = { n: h.npefg % 1000, subver: Math.floor(h.npefg / 1000), ngeom: H.i(p), nvar: H.i(p + ws), npart: H.i(p + 2 * ws), nstgeom: H.i(p + 3 * ws) };
        p += 4 * ws; if (ab.subver === 4) p += ws;
        p += 9 * (ab.ngeom + ab.nvar + ab.nstgeom) * ws; this.airbag = ab;
      }
      // ---- geometry
      const geoWords = ndim * n.nodes + 9 * n.solids + (f.tet10 ? 2 * n.solids : 0) + 9 * n.tshells + 6 * n.beams + 5 * n.shells;
      await H.need(p + geoWords * ws);
      const xyz = H.floats(p, ndim * n.nodes); p += ndim * n.nodes * ws;
      this.X0 = new Float32Array(3 * n.nodes);
      for (let i = 0; i < n.nodes; i++) for (let k = 0; k < ndim; k++) this.X0[3 * i + k] = xyz[ndim * i + k];
      const conn = (count, width, keep) => {
        const raw = H.ints(p, count * width); p += count * width * ws;
        const c = new Int32Array(count * keep), part = new Int32Array(count);
        for (let e = 0; e < count; e++) { for (let k = 0; k < keep; k++) c[e * keep + k] = raw[e * width + k] - 1; part[e] = raw[e * width + width - 1] - 1; }
        return { conn: c, part };
      };
      this.solids = conn(n.solids, 9, 8);
      if (f.tet10) p += 2 * n.solids * ws;
      this.tshells = conn(n.tshells, 9, 8);
      this.beams = conn(n.beams, 6, 2);
      this.shells = conn(n.shells, 5, 4);
      // ---- user numbering
      const seq = (k) => Int32Array.from({ length: k }, (_, i) => i + 1);
      this.nodeIds = seq(n.nodes); this.solids.ids = seq(n.solids); this.tshells.ids = seq(n.tshells); this.beams.ids = seq(n.beams); this.shells.ids = seq(n.shells);
      this.partIds = seq(n.parts);
      if (h.narbs > 0) {
        await H.need(p + h.narbs * ws);
        const start = p, nsort = H.i(p), cnt = []; for (let k = 5; k < 10; k++) cnt.push(H.i(p + k * ws));
        const matIds = nsort < 0; p += (matIds ? 16 : 10) * ws;
        const take = (k) => { const a = H.ints(p, k); p += k * ws; return a; };
        this.nodeIds = take(cnt[0]); this.solids.ids = take(cnt[1]); this.beams.ids = take(cnt[2]); this.shells.ids = take(cnt[3]); this.tshells.ids = take(cnt[4]);
        if (matIds) { const np = H.i(start + 13 * ws); if (np === n.parts) this.partIds = take(np); }
        p = start + h.narbs * ws;
      }
      // ---- rigid body description
      this.nRigidBodies = 0;
      if (rigidBody) {
        await H.need(p + ws); const nr = H.i(p); p += ws; this.nRigidBodies = nr;
        for (let r = 0; r < nr; r++) { await H.need(p + 2 * ws); const nn = H.i(p + ws); p += (2 + nn) * ws; await H.need(p + ws); const na = H.i(p); p += (1 + na) * ws; }
      }
      if (h.nmsph > 0) p += 2 * h.nmsph * ws;
      if (this.airbag) p += this.airbag.n * this.airbag.ngeom * ws;
      // ---- rigid road surfaces
      this.nRoads = 0;
      if (road) {
        await H.need(p + 4 * ws);
        const nnode = H.i(p), nsurf = H.i(p + 2 * ws); p += 4 * ws; p += 4 * nnode * ws; this.nRoads = nsurf;
        for (let s = 0; s < nsurf; s++) { await H.need(p + 2 * ws); const nseg = H.i(p + ws); p += (2 + 4 * nseg) * ws; }
      }
      // ---- extra connectivity of higher-order elements (skipped: shown with their corner nodes)
      if (f.tet10) p += 2 * n.solids * ws;
      if (h.nel48 > 0) p += 5 * h.nel48 * ws;
      if (h.nel20 > 0) p += 13 * h.nel20 * ws;
      const q = h.quadr || 0;
      if (h.nel27 > 0 && q >= 1) p += 28 * h.nel27 * ws;
      if (h.nel21p > 0 && q >= 1) p += 22 * h.nel21p * ws;
      if (h.nel15t > 0 && q >= 1) p += 8 * h.nel15t * ws;
      if (h.nel20t > 0 && h.cubic) p += 21 * h.nel20t * ws;
      if (h.nel40p > 0 && h.cubic) p += 41 * h.nel40p * ws;
      if (h.nel64 > 0 && h.cubic) p += 65 * h.nel64 * ws;
      // ---- titles (part titles etc.), introduced by an end-of-file marker
      this.partTitles = new Map();
      try {
        await H.need(Math.min(file.size, p + 2 * ws));
        if (p + ws <= file.size && isMarker(H.f(p))) {
          let q2 = p + ws;
          await H.need(Math.min(file.size, q2 + ws));
          let nt = H.i(q2);
          while ([90000, 90001, 90002, 90020, 90100].includes(nt)) {
            q2 += ws;
            if (nt === 90000) { await H.need(q2 + 72); this.title2 = H.text(q2, 72); q2 += 72; }
            else if (nt === 90100) { await H.need(q2 + ws); const nline = H.i(q2); q2 += ws + 80 * nline; }
            else {
              await H.need(q2 + ws); const cnt = H.i(q2); q2 += ws;
              await H.need(q2 + cnt * (ws + 72));
              for (let k = 0; k < cnt; k++) { const id = H.i(q2), t = H.text(q2 + ws, 72); q2 += ws + 72; if (nt === 90001) this.partTitles.set(id, t); }
            }
            await H.need(Math.min(file.size, q2 + 2 * ws));
            if (q2 + ws <= file.size && isMarker(H.f(q2))) q2 += ws;
            if (q2 + ws > file.size) break;
            nt = H.i(q2);
          }
          p = q2;
        }
      } catch (e) { console.warn("d3plot titles:", e); }
      this.geoEnd = p;
      // titles are keyed by part ID, but some writers key them by internal part number (1…n)
      const byId = [...this.partIds].some((id) => this.partTitles.has(id));
      const titles = [...this.partTitles.values()];
      this.parts = Array.from(this.partIds, (id, i) => ({ index: i, id, title: (byId ? this.partTitles.get(id) : this.partTitles.get(i + 1) ?? titles[i]) || "", matType: this.partMatType ? this.partMatType[i] : 0, nElem: 0 }));
      for (const fam of [this.solids, this.tshells, this.beams, this.shells]) for (const pi of fam.part) if (this.parts[pi]) this.parts[pi].nElem++;
      // shells of rigid parts have no state data: map shell → row in the shell block
      this.shellRow = null;
      if (this.nRigidShells > 0 && this.partMatType) {
        this.shellRow = new Int32Array(n.shells); let r = 0;
        for (let e = 0; e < n.shells; e++) this.shellRow[e] = this.partMatType[this.shells.part[e]] === 20 ? -1 : r++;
      }
      this._layout();
    }

    _layout() {
      const h = this.h, f = this.f, n = this.n, o = {};
      let k = 1 + h.nglbv;
      const nn = n.nodes, nd = f.ndim;
      if (h.iu) { o.disp = k; k += nd * nn; }
      if (f.temps) k += (f.tempLayers ? 3 : 1) * nn;
      if (f.flux) k += 3 * nn;
      if (f.massScale) k += nn;
      if (f.tgrad) k += nn;
      if (f.resid) k += 6 * nn;
      if (h.iv) { o.vel = k; k += nd * nn; }
      if (h.ia) { o.acc = k; k += nd * nn; }
      k += (h.nt3d || 0) * n.solids;
      o.solid = k; k += n.solids * h.nv3d;
      o.tshell = k; k += n.tshells * h.nv3dt;
      o.beam = k; k += n.beams * h.nv1d;
      o.shell = k; k += (n.shells - this.nRigidShells) * h.nv2d;
      o.del = k;
      if (f.nodeDel) k += nn; else if (f.elemDel) k += n.solids + n.tshells + n.shells + n.beams;
      k += h.nmsph * this.nSphVars;
      if (this.airbag) k += this.airbag.n * this.airbag.nstgeom + this.airbag.npart * this.airbag.nvar;
      k += this.nRoads * 6;
      if (f.rigidBody) k += this.nRigidBodies * (f.reducedRigid ? 12 : 24);
      this.o = o; this.stateWords = k;
    }

    async _indexStates(onProgress) {
      const ws = this.ws, sb = this.stateWords * ws, states = [];
      for (const [fi, file] of this.files.entries()) {
        const start = fi === 0 ? this.geoEnd : 0, end = await lastNonZero(file);
        const cnt = Math.max(0, Math.floor((end - start) / sb));
        for (let s = 0; s < cnt; s++) states.push({ file, off: start + s * sb });
        onProgress(0.5 + 0.3 * (fi + 1) / this.files.length);
      }
      // times: one word per state
      const T = new Float64Array(states.length);
      const B = 256;
      for (let a = 0; a < states.length; a += B) {
        await Promise.all(states.slice(a, a + B).map(async (st, j) => {
          const dv = new DataView(await st.file.slice(st.off, st.off + ws).arrayBuffer());
          T[a + j] = ws === 4 ? dv.getFloat32(0, LITTLE) : dv.getFloat64(0, LITTLE);
        }));
        onProgress(0.8 + 0.2 * Math.min(1, (a + B) / states.length));
      }
      // stop at an end marker or at a time that runs backwards (padding / foreign data)
      let nOk = states.length;
      for (let s = 0; s < states.length; s++) if (isMarker(T[s]) || !Number.isFinite(T[s]) || (s > 0 && T[s] < T[s - 1])) { nOk = s; break; }
      this.states = states.slice(0, nOk); this.times = T.slice(0, nOk);
      this.cache = new Map();
    }

    // ------------------------------------------------------------------ reading
    /** nWords floats starting at word `w` of state `s` → Float32Array */
    async words(s, w, nWords) {
      const st = this.states[s], ws = this.ws, a = st.off + w * ws;
      const buf = await st.file.slice(a, a + nWords * ws).arrayBuffer();
      if (buf.byteLength < nWords * ws) throw new Error(`state ${s + 1}: file ends early`);
      return ws === 4 ? new Float32Array(buf) : Float32Array.from(new Float64Array(buf));
    }
    async _cached(key, fn) {
      if (this.cache.has(key)) { const v = this.cache.get(key); this.cache.delete(key); this.cache.set(key, v); return v; }
      const v = await fn(); this.cache.set(key, v);
      let bytes = 0; for (const x of this.cache.values()) bytes += x && x.byteLength ? x.byteLength : 0;
      while (bytes > 768 * 1048576 && this.cache.size > 2) { const [k0, v0] = this.cache.entries().next().value; this.cache.delete(k0); bytes -= v0 && v0.byteLength ? v0.byteLength : 0; }
      return v;
    }
    /** Current coordinates (3·n floats). */
    coords(s) {
      return this._cached(`x${s}`, async () => {
        if (!this.h.iu) return this.X0;
        const nd = this.f.ndim, raw = await this.words(s, this.o.disp, nd * this.n.nodes);
        if (nd === 3) return raw;
        const out = new Float32Array(3 * this.n.nodes); for (let i = 0; i < this.n.nodes; i++) { out[3 * i] = raw[2 * i]; out[3 * i + 1] = raw[2 * i + 1]; } return out;
      });
    }
    async nodeVec(s, kind) {
      const off = this.o[kind]; if (off == null) return null;
      return this._cached(`${kind}${s}`, async () => {
        const nd = this.f.ndim, raw = await this.words(s, off, nd * this.n.nodes);
        if (nd === 3) return raw;
        const out = new Float32Array(3 * this.n.nodes); for (let i = 0; i < this.n.nodes; i++) { out[3 * i] = raw[2 * i]; out[3 * i + 1] = raw[2 * i + 1]; } return out;
      });
    }
    /** Element alive flags in render order [solids, tshells, shells, beams] → Uint8Array, or null if no deletion data. */
    alive(s) {
      if (!this.f.elemDel && !this.f.nodeDel) return Promise.resolve(null);
      return this._cached(`d${s}`, async () => {
        const n = this.n, tot = n.solids + n.tshells + n.shells + n.beams, out = new Uint8Array(tot).fill(1);
        if (this.f.elemDel) {
          const raw = await this.words(s, this.o.del, tot);
          // file order: solids, tshells, shells, beams (same as render order)
          for (let k = 0; k < tot; k++) out[k] = raw[k] !== 0 ? 1 : 0;
        } else {
          const raw = await this.words(s, this.o.del, n.nodes), fams = [[this.solids, 8], [this.tshells, 8], [this.shells, 4], [this.beams, 2]];
          let g = 0;
          for (const [fam, k] of fams) for (let e = 0; e < fam.part.length; e++, g++) for (let j = 0; j < k; j++) if (raw[fam.conn[e * k + j]] === 0) { out[g] = 0; break; }
        }
        return out;
      });
    }

    // ------------------------------------------------------------- results
    /** Available results. loc: node | elem | part. */
    results() {
      const h = this.h, f = this.f, n = this.n, R = [{ key: "part", label: "Part colours", loc: "part" }];
      if (h.iu) R.push({ key: "disp", label: "Displacement |U|", loc: "node", dim: "length" }, { key: "dx", label: "X displacement", loc: "node", dim: "length" },
        { key: "dy", label: "Y displacement", loc: "node", dim: "length" }, { key: "dz", label: "Z displacement", loc: "node", dim: "length" });
      if (h.iv) R.push({ key: "vel", label: "Velocity |V|", loc: "node", dim: "velocity" });
      if (h.ia) R.push({ key: "acc", label: "Acceleration |A|", loc: "node", dim: "accel" });
      const hasSh = n.shells - this.nRigidShells > 0 && h.nv2d > 0, hasSo = n.solids > 0 && h.nv3d > 0, hasTs = n.tshells > 0 && h.nv3dt > 0;
      if ((hasSh && f.shellStress) || (hasSo && f.solidStress) || (hasTs && f.shellStress)) {
        R.push({ key: "vm", label: "von Mises stress", loc: "elem", dim: "stress", layered: true }, { key: "p", label: "Pressure", loc: "elem", dim: "stress", layered: true },
          { key: "s1", label: "Max principal stress", loc: "elem", dim: "stress", layered: true },
          { key: "sx", label: "Stress XX", loc: "elem", dim: "stress", layered: true }, { key: "sy", label: "Stress YY", loc: "elem", dim: "stress", layered: true },
          { key: "sz", label: "Stress ZZ", loc: "elem", dim: "stress", layered: true }, { key: "sxy", label: "Stress XY", loc: "elem", dim: "stress", layered: true });
      }
      if ((hasSh && f.shellEps) || (hasSo && f.solidEps) || (hasTs && f.shellEps)) R.push({ key: "eps", label: "Effective plastic strain", loc: "elem", dim: "none", layered: true });
      if (hasSh && f.shellExtra) R.push({ key: "thk", label: "Shell thickness", loc: "elem", dim: "length" }, { key: "thkp", label: "Thickness change %", loc: "elem", dim: "none" });
      if (n.beams > 0 && h.nv1d >= 6) R.push({ key: "nax", label: "Beam axial force", loc: "elem", dim: "force" });
      return R;
    }
    get nElem() { const n = this.n; return n.solids + n.tshells + n.shells + n.beams; }
    /** element families in render order */
    fams() {
      const n = this.n;
      return [
        { name: "solid", fam: this.solids, k: 8, base: 0, count: n.solids },
        { name: "tshell", fam: this.tshells, k: 8, base: n.solids, count: n.tshells },
        { name: "shell", fam: this.shells, k: 4, base: n.solids + n.tshells, count: n.shells },
        { name: "beam", fam: this.beams, k: 2, base: n.solids + n.tshells + n.shells, count: n.beams },
      ];
    }
    /** global element index → {type, local index, id, part} */
    elemInfo(g) {
      for (const F of this.fams()) if (g < F.base + F.count) { const e = g - F.base; return { type: F.name, e, id: F.fam.ids[e], part: this.parts[F.fam.part[e]], nodes: Array.from(F.fam.conn.subarray(e * F.k, e * F.k + F.k)) }; }
      return null;
    }

    /** Per-element scalar (Float32Array in render order, NaN = no value) for result key at state s. layer: max|top|mid|bot */
    elemScalar(s, key, layer = "max") {
      return this._cached(`e${key}:${layer}:${s}`, async () => {
        const out = new Float32Array(this.nElem).fill(NaN), h = this.h, f = this.f, n = this.n;
        if (key === "thkp") {
          const t0 = await this.elemScalar(0, "thk", layer), t = await this.elemScalar(s, "thk", layer);
          for (let i = 0; i < out.length; i++) out[i] = t0[i] > 0 ? (100 * (t[i] - t0[i])) / t0[i] : NaN;
          return out;
        }
        // solids
        if (n.solids && h.nv3d && key !== "thk" && key !== "nax") {
          const L = f.solidLayers, lv = h.nv3d / L, eo = f.solidStress ? 6 : 0;
          await this._blocks(s, this.o.solid, n.solids, h.nv3d, (blk, e0, cnt) => {
            for (let e = 0; e < cnt; e++) {
              let acc = key === "vm" || key === "eps" || key === "s1" ? -Infinity : 0;
              for (let l = 0; l < L; l++) {
                const b = e * h.nv3d + l * lv, v = stressVal(blk, b, key, f.solidStress, eo, f.solidEps);
                if (Number.isNaN(v)) { acc = NaN; break; }
                acc = key === "vm" || key === "eps" || key === "s1" ? Math.max(acc, v) : acc + v / L;
              }
              out[e0 + e] = acc;
            }
          });
        }
        // thick shells & shells: layered
        const shellLike = async (fam, base, count, nv, off, rowMap) => {
          if (!count || !nv) return;
          const L = Math.max(1, f.layers), lv = 6 * f.shellStress + f.shellEps + h.neips, eo = f.shellStress ? 6 : 0;
          const thkW = L * lv + 8 * f.shellForces, isShell = fam === "shell";
          const nRows = rowMap ? count - this.nRigidShells : count;
          const ips = layerSet(L, layer);
          const rowsToElem = rowMap ? (() => { const r = new Int32Array(nRows); for (let e = 0; e < count; e++) if (rowMap[e] >= 0) r[rowMap[e]] = e; return r; })() : null;
          await this._blocks(s, off, nRows, nv, (blk, r0, cnt) => {
            for (let r = 0; r < cnt; r++) {
              const e = rowsToElem ? rowsToElem[r0 + r] : r0 + r, b = r * nv;
              let v;
              if (key === "thk") v = isShell && f.shellExtra ? blk[b + thkW] : NaN;
              else if (key === "nax") v = NaN;
              else {
                const mx = key === "vm" || key === "eps" || key === "s1";
                v = mx && ips.length > 1 ? -Infinity : 0;
                for (const l of ips) {
                  const x = stressVal(blk, b + l * lv, key, f.shellStress, eo, f.shellEps);
                  v = mx && ips.length > 1 ? Math.max(v, x) : v + x / ips.length;
                }
              }
              out[base + e] = v;
            }
          });
        };
        await shellLike("tshell", n.solids, n.tshells, h.nv3dt, this.o.tshell, null);
        await shellLike("shell", n.solids + n.tshells, n.shells, h.nv2d, this.o.shell, this.shellRow);
        if (key === "nax" && n.beams && h.nv1d) {
          const base = n.solids + n.tshells + n.shells;
          await this._blocks(s, this.o.beam, n.beams, h.nv1d, (blk, e0, cnt) => { for (let e = 0; e < cnt; e++) out[base + e0 + e] = blk[e * h.nv1d]; });
        }
        return out;
      });
    }
    /** read nElem×nv words in chunks and hand each chunk to fn(block, firstElem, count) */
    async _blocks(s, off, nElem, nv, fn) {
      const per = Math.max(1, Math.floor((8 << 20) / nv));
      for (let e0 = 0; e0 < nElem; e0 += per) {
        const cnt = Math.min(per, nElem - e0);
        fn(await this.words(s, off + e0 * nv, cnt * nv), e0, cnt);
      }
    }
    /** Per-node scalar at state s (Float32Array), for node results. */
    nodeScalar(s, key) {
      return this._cached(`n${key}:${s}`, async () => {
        const nn = this.n.nodes, out = new Float32Array(nn);
        if (key === "vel" || key === "acc") {
          const v = await this.nodeVec(s, key); if (!v) return out.fill(NaN);
          for (let i = 0; i < nn; i++) out[i] = Math.hypot(v[3 * i], v[3 * i + 1], v[3 * i + 2]);
          return out;
        }
        const X = await this.coords(s), X0 = this.X0, c = { dx: 0, dy: 1, dz: 2 }[key];
        for (let i = 0; i < nn; i++) out[i] = c == null ? Math.hypot(X[3 * i] - X0[3 * i], X[3 * i + 1] - X0[3 * i + 1], X[3 * i + 2] - X0[3 * i + 2]) : X[3 * i + c] - X0[3 * i + c];
        return out;
      });
    }
    /** Time history of one element (global index) or node: [values per state] */
    async history(target, key, layer = "max", onProgress = () => {}) {
      const ns = this.states.length, out = new Float64Array(ns);
      const B = 32;
      for (let a = 0; a < ns; a += B) {
        await Promise.all(Array.from({ length: Math.min(B, ns - a) }, async (_, j) => { out[a + j] = await this._single(a + j, target, key, layer); }));
        onProgress(Math.min(1, (a + B) / ns));
      }
      return out;
    }
    async _single(s, target, key, layer) {
      const h = this.h, f = this.f;
      if (target.node != null) {
        const i = target.node;
        if (key === "vel" || key === "acc") { const off = this.o[key]; if (off == null) return NaN; const v = await this.words(s, off + f.ndim * i, f.ndim); return Math.hypot(...v); }
        const x = h.iu ? await this.words(s, this.o.disp + f.ndim * i, f.ndim) : this.X0.subarray(3 * i, 3 * i + f.ndim);
        const d = Array.from(x, (v, k) => v - this.X0[3 * i + k]); const c = { dx: 0, dy: 1, dz: 2 }[key];
        return c == null ? Math.hypot(...d) : d[c] ?? 0;
      }
      const info = this.elemInfo(target.elem); if (!info) return NaN;
      if (key === "thkp") { const t0 = await this._single(0, target, "thk", layer), t = await this._single(s, target, "thk", layer); return t0 > 0 ? (100 * (t - t0)) / t0 : NaN; }
      if (info.type === "solid") {
        const L = f.solidLayers, lv = h.nv3d / L, blk = await this.words(s, this.o.solid + info.e * h.nv3d, h.nv3d);
        if (key === "thk" || key === "nax") return NaN;
        let acc = key === "vm" || key === "eps" || key === "s1" ? -Infinity : 0;
        for (let l = 0; l < L; l++) { const v = stressVal(blk, l * lv, key, f.solidStress, f.solidStress ? 6 : 0, f.solidEps); acc = key === "vm" || key === "eps" || key === "s1" ? Math.max(acc, v) : acc + v / L; }
        return acc;
      }
      if (info.type === "beam") { if (key !== "nax") return NaN; return (await this.words(s, this.o.beam + info.e * h.nv1d, 1))[0]; }
      const isShell = info.type === "shell", nv = isShell ? h.nv2d : h.nv3dt;
      let row = info.e; if (isShell && this.shellRow) { row = this.shellRow[info.e]; if (row < 0) return NaN; }
      const blk = await this.words(s, (isShell ? this.o.shell : this.o.tshell) + row * nv, nv);
      const L = Math.max(1, f.layers), lv = 6 * f.shellStress + f.shellEps + h.neips;
      if (key === "thk") return isShell && f.shellExtra ? blk[L * lv + 8 * f.shellForces] : NaN;
      if (key === "nax") return NaN;
      const ips = layerSet(L, layer), mx = key === "vm" || key === "eps" || key === "s1";
      let v = mx && ips.length > 1 ? -Infinity : 0;
      for (const l of ips) { const x = stressVal(blk, l * lv, key, f.shellStress, f.shellStress ? 6 : 0, f.shellEps); v = mx && ips.length > 1 ? Math.max(v, x) : v + x / ips.length; }
      return v;
    }
    /** true coordinates of a few nodes at state s → Float32Array(3k) */
    async nodeCoords(s, nodes) {
      const out = new Float32Array(3 * nodes.length);
      if (!this.h.iu || !this.states.length) { nodes.forEach((n, k) => out.set(this.X0.subarray(3 * n, 3 * n + 3), 3 * k)); return out; }
      const key = `x${s}`;
      if (this.cache.has(key)) { const X = this.cache.get(key); nodes.forEach((n, k) => out.set(X.subarray(3 * n, 3 * n + 3), 3 * k)); return out; }
      const nd = this.f.ndim;
      await Promise.all(nodes.map(async (n, k) => { const v = await this.words(s, this.o.disp + nd * n, nd); out[3 * k] = v[0]; out[3 * k + 1] = v[1]; out[3 * k + 2] = nd === 3 ? v[2] : 0; }));
      return out;
    }
    /** coordinates of a few nodes at every state → [Float32Array(3k)] */
    async nodesHistory(nodes, onProgress = () => {}) {
      const ns = this.states.length, out = new Array(ns), B = 32;
      for (let a = 0; a < ns; a += B) {
        await Promise.all(Array.from({ length: Math.min(B, ns - a) }, async (_, j) => { out[a + j] = await this.nodeCoords(a + j, nodes); }));
        onProgress(Math.min(1, (a + B) / ns));
      }
      return out;
    }
    summary() {
      const n = this.n;
      return `${n.nodes.toLocaleString()} nodes · ${[[n.shells, "shells"], [n.solids, "solids"], [n.tshells, "thick shells"], [n.beams, "beams"]].filter((x) => x[0]).map((x) => `${x[0].toLocaleString()} ${x[1]}`).join(" · ")} · ${this.parts.length} parts · ${this.states.length} states · ${this.ws === 8 ? "double" : "single"} precision`;
    }
  }

  /** which integration points to use for a layer choice (LS-DYNA writes mid, inner, outer when MAXINT = 3) */
  function layerSet(L, layer) {
    if (L <= 1) return [0];
    const all = Array.from({ length: L }, (_, i) => i);
    if (layer === "max") return all;
    if (L === 3) return [{ mid: 0, bot: 1, top: 2 }[layer] ?? 0];
    if (layer === "bot") return [0];
    if (layer === "top") return [L - 1];
    return L % 2 ? [(L - 1) / 2] : [L / 2 - 1, L / 2];
  }
  /** scalar from one stress/strain record: s = [sx, sy, sz, sxy, syz, szx], eps after the stress */
  function stressVal(a, b, key, hasS, epsOff, hasE) {
    if (key === "eps") return hasE ? a[b + epsOff] : NaN;
    if (!hasS) return NaN;
    const sx = a[b], sy = a[b + 1], sz = a[b + 2], txy = a[b + 3], tyz = a[b + 4], tzx = a[b + 5];
    switch (key) {
      case "vm": return Math.sqrt(Math.max(0, sx * sx + sy * sy + sz * sz - sx * sy - sy * sz - sz * sx + 3 * (txy * txy + tyz * tyz + tzx * tzx)));
      case "p": return -(sx + sy + sz) / 3;
      case "sx": return sx; case "sy": return sy; case "sz": return sz; case "sxy": return txy;
      case "s1": return principalMax(sx, sy, sz, txy, tyz, tzx);
      default: return NaN;
    }
  }
  function principalMax(sx, sy, sz, txy, tyz, tzx) {
    // largest root of the characteristic cubic (trigonometric solution)
    const I1 = sx + sy + sz, m = I1 / 3;
    const a = sx - m, b = sy - m, c = sz - m;
    const J2 = (a * a + b * b + c * c) / 2 + txy * txy + tyz * tyz + tzx * tzx;
    if (J2 < 1e-30 * (1 + m * m)) return m;
    const J3 = a * b * c + 2 * txy * tyz * tzx - a * tyz * tyz - b * tzx * tzx - c * txy * txy;
    const r = Math.max(-1, Math.min(1, (J3 / 2) * Math.pow(3 / J2, 1.5)));
    return m + 2 * Math.sqrt(J2 / 3) * Math.cos(Math.acos(r) / 3);
  }

  // ------------------------------------------------------------ mesh topology for display
  const HEX_FACES = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  /**
   * Triangles and edges to draw. tri: Int32Array [node, elem] per vertex; edge: Int32Array [node, elem] per line vertex;
   * beam: same for beam lines. Solids/thick shells contribute only their outer faces.
   */
  function buildMesh(d) {
    const tri = [], edge = [], beam = [];
    let triN = 0;
    const T = new Int32Array(Math.max(16, (d.n.shells * 6 + (d.n.solids + d.n.tshells) * 12) * 2));
    let tp = 0;
    const pushTri = (a, b, c, e) => { T[tp++] = a; T[tp++] = e; T[tp++] = b; T[tp++] = e; T[tp++] = c; T[tp++] = e; triN++; };
    const edges = new Map(), nn = d.n.nodes;
    const pushEdge = (a, b, e) => { const k = a < b ? a * nn + b : b * nn + a; if (!edges.has(k)) edges.set(k, e); };
    // shells
    const S = d.shells, sb = d.n.solids + d.n.tshells;
    for (let e = 0; e < d.n.shells; e++) {
      const c = S.conn, a = c[4 * e], b = c[4 * e + 1], cc = c[4 * e + 2], dd = c[4 * e + 3], g = sb + e;
      pushTri(a, b, cc, g); pushEdge(a, b, g); pushEdge(b, cc, g);
      if (dd !== cc && dd >= 0) { pushTri(a, cc, dd, g); pushEdge(cc, dd, g); pushEdge(dd, a, g); } else pushEdge(cc, a, g);
    }
    // solids + thick shells: outer faces via a hash of sorted face nodes
    const solidFams = [[d.solids, 0, d.n.solids], [d.tshells, d.n.solids, d.n.tshells]];
    let nf = 0; for (const [, , cnt] of solidFams) nf += cnt * 6;
    if (nf) {
      const cap = 1 << Math.ceil(Math.log2(nf * 2 + 16));
      const keyA = new Int32Array(cap * 4).fill(-1), cnt = new Int32Array(cap), faceElem = new Int32Array(cap), faceNodes = new Int32Array(cap * 4);
      const add = (nodes, g) => {
        const u = [...new Set(nodes)]; if (u.length < 3) return;
        const s = u.slice().sort((x, y) => x - y); while (s.length < 4) s.push(-2);
        let hsh = 2166136261; for (const v of s) { hsh ^= v; hsh = Math.imul(hsh, 16777619); }
        let slot = (hsh >>> 0) & (cap - 1);
        for (;;) {
          const q = slot * 4;
          if (keyA[q] === -1) {
            for (let k = 0; k < 4; k++) { keyA[q + k] = s[k]; faceNodes[q + k] = k < u.length ? u[k] : -1; }
            cnt[slot] = 1; faceElem[slot] = g; return;
          }
          if (keyA[q] === s[0] && keyA[q + 1] === s[1] && keyA[q + 2] === s[2] && keyA[q + 3] === s[3]) { cnt[slot]++; return; }
          slot = (slot + 1) & (cap - 1);
        }
      };
      for (const [fam, base, count] of solidFams) {
        const c = fam.conn;
        for (let e = 0; e < count; e++) {
          const nd = c.subarray(8 * e, 8 * e + 8), uniq = [...new Set(nd)], g = base + e;
          if (uniq.length === 4) { const [a, b, x, y] = uniq; add([a, b, x], g); add([a, b, y], g); add([b, x, y], g); add([a, x, y], g); }
          else for (const F of HEX_FACES) add([nd[F[0]], nd[F[1]], nd[F[2]], nd[F[3]]], g);
        }
      }
      for (let slot = 0; slot < cap; slot++) {
        if (cnt[slot] !== 1) continue;
        const q = slot * 4, g = faceElem[slot], u0 = faceNodes[q], u1 = faceNodes[q + 1], u2 = faceNodes[q + 2], u3 = faceNodes[q + 3];
        pushTri(u0, u1, u2, g); pushEdge(u0, u1, g); pushEdge(u1, u2, g);
        if (u3 < 0) pushEdge(u2, u0, g);
        else { pushTri(u0, u2, u3, g); pushEdge(u2, u3, g); pushEdge(u3, u0, g); }
      }
    }
    // beams
    const B = d.beams, bb = d.n.solids + d.n.tshells + d.n.shells;
    const Bm = new Int32Array(d.n.beams * 4);
    for (let e = 0; e < d.n.beams; e++) { Bm[4 * e] = B.conn[2 * e]; Bm[4 * e + 1] = bb + e; Bm[4 * e + 2] = B.conn[2 * e + 1]; Bm[4 * e + 3] = bb + e; }
    const E = new Int32Array(edges.size * 4); let ep = 0;
    for (const [k, g] of edges) { const a = Math.floor(k / nn), b = k - a * nn; E[ep++] = a; E[ep++] = g; E[ep++] = b; E[ep++] = g; }
    return { tri: T.slice(0, tp), edge: E, beam: Bm, nTri: triN };
  }

  return { D3plot, buildMesh, layerSet, stressVal, principalMax, // d3plot, d3plot01 … or with a prefix: job.d3plot, job.d3plot01, job_d3plot02 (LS-DYNA d3plot=…, Vortex-Radioss)
    isD3plotName: (n) => /(^|[._-])d3plot\d*$/i.test(n),
    d3plotPrefix: (n) => n.replace(/[._-]?d3plot\d*$/i, "") };
})();
if (typeof module !== "undefined") module.exports = BVD3;
