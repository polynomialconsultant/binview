/* BinView reader for Nastran OP2 result files (MSC / NX / Simcenter Nastran, OptiStruct, MYSTRAN), no dependencies.
 *
 * OP2 is a Fortran sequential file: every record is framed by its byte length. Inside, data are organised in named
 * tables. Each table is: a name, the marker -1, a trailer, then numbered sub-records separated by marker triples
 * [-k, 1, 0], and a final 0. A long logical record may be split into several framed pieces. Words are 4 bytes
 * (32-bit files) or 8 bytes (64-bit files); either byte order is accepted.
 *
 * Read here (real results, SORT1):
 *   geometry  GEOM1 grids and coordinate systems, GEOM2 elements, GEOM4 rigid elements, EPT property types –
 *             when the run wrote them (PARAM,POST,-1 or OUTPUT,OP2 with geometry); otherwise the mesh comes from the
 *             input deck (BVBDF) opened with the OP2
 *   OUG       displacements, eigenvectors, velocities, accelerations (transformed from each grid's output system)
 *   OQG       constraint (SPC) forces
 *   OES/OSTR  stresses and strains of shells (centre), solids (centre), bars, beams, rods and springs
 *   LAMA      eigenvalue table (frequencies, generalised mass and stiffness)
 * One state per load case (statics), mode (normal modes), time or load step. Complex results (frequency response)
 * are listed but not read yet.
 *
 * The model exposes the same interface as BVD3.D3plot, so the 3D viewer, probe, measurements and reports work.
 */
const BVOP2 = (() => {
  "use strict";
  const isOP2Name = (n) => /\.op2$/i.test(n);

  // ------------------------------------------------------------------ framed-record scanner
  class Scan {
    constructor(file) { this.f = file; this.size = file.size; this.dv = null; this.b0 = 0; this.le = true; }
    async ensure(pos, n) {
      if (this.dv && pos >= this.b0 && pos + n <= this.b0 + this.dv.byteLength) return;
      const a = pos, b = Math.min(this.size, Math.max(pos + n, pos + (8 << 20)));
      if (b - a < n) throw new Error(`${this.f.name}: file ends early at byte ${pos} (truncated?)`);
      this.dv = new DataView(await this.f.slice(a, b).arrayBuffer()); this.b0 = a;
    }
    async i32(pos) { await this.ensure(pos, 4); return this.dv.getInt32(pos - this.b0, this.le); }
    async i64(pos) { await this.ensure(pos, 8); return Number(this.dv.getBigInt64(pos - this.b0, this.le)); }
    async bytes(pos, n) {
      if (n > (4 << 20)) return new Uint8Array(await this.f.slice(pos, pos + n).arrayBuffer());
      await this.ensure(pos, n); return new Uint8Array(this.dv.buffer, this.dv.byteOffset + pos - this.b0, n).slice();
    }
  }

  /** walk the whole file once: tables with their records (small ones kept, large result blocks as byte ranges) */
  async function walk(file, onProgress = () => {}) {
    const sc = new Scan(file);
    const head = new DataView(await file.slice(0, 8).arrayBuffer());
    if (head.byteLength < 8) throw new Error(`${file.name} is empty`);
    const l0 = head.getInt32(0, true), b0 = head.getInt32(0, false);
    sc.le = l0 === 4 || l0 === 8; const W = sc.le ? l0 : b0;
    if (W !== 4 && W !== 8) throw new Error(`${file.name} is not an OP2 file`);
    let pos = 0;
    const markerAt = async (p) => { const L = await sc.i32(p); if (L !== W) return null; return W === 4 ? sc.i32(p + 4) : sc.i64(p + 4); };
    const marker = async (want) => {
      const v = await markerAt(pos);
      if (v === null || (want !== undefined && v !== want)) throw new Error(`${file.name}: unexpected OP2 structure at byte ${pos}${want !== undefined ? ` (expected marker ${want}, found ${v})` : ""}`);
      pos += 8 + W; return v;
    };
    const record = async (keep) => {
      const L = await sc.i32(pos), at = pos + 4;
      if (L < 0 || at + L + 4 > sc.size) throw new Error(`${file.name}: damaged record at byte ${pos}`);
      pos += 8 + L;
      return { at, len: L, data: keep ? await sc.bytes(at, L) : null };
    };
    // a logical record: [count][data] followed by continuation pairs while the next marker is positive
    const logical = async (keep) => {
      const parts = [await record(keep)];
      for (;;) { if (pos + 4 > sc.size) break; const m = await markerAt(pos); if (!(m > 0)) break; pos += 8 + W; parts.push(await record(keep)); }
      if (parts.length === 1) return parts[0];
      if (!keep) return { parts, len: parts.reduce((s, p) => s + p.len, 0) };
      const all = new Uint8Array(parts.reduce((s, p) => s + p.len, 0)); let o = 0;
      for (const p of parts) { all.set(p.data, o); o += p.len; }
      return { at: parts[0].at, len: all.length, data: all };
    };
    const text = (u) => { let s = ""; for (const c of u) s += c >= 32 && c < 127 ? String.fromCharCode(c) : " "; return s; };
    const KEEP = /^(GEOM\d|EPT|MPT|LAMA|BGPDT|EQEXIN|OGPWG|CASECC|PVT)/;

    const tables = [];
    let m = await marker();
    let date = null, label = "";
    if (m === 3) {                                       // file header: date, "NASTRAN FORT TAPE ID CODE"
      const d = await record(true); date = d.data; await marker(); label = text((await record(true)).data).trim(); m = await marker();
    }
    // the start of the next table: [0] [2] [name] [-1] (frames are always consistent, so this can be scanned for)
    const isTableStart = async (p) => {
      if (await markerAt(p) !== 0) return false;
      const p2 = p + 8 + W; if (p2 + 4 > sc.size || await markerAt(p2) !== 2) return false;
      const p3 = p2 + 8 + W, L = await sc.i32(p3); if (L !== 2 * W) return false;
      const p4 = p3 + 8 + L; return p4 + 4 <= sc.size && (await markerAt(p4)) === -1;
    };
    const skipped = [];
    while (m === 2 || m === 4) {
      const nm = await record(true);
      let name = W === 8 ? text(nm.data.filter((_, i) => (i & 7) < 4)) : text(nm.data);
      name = name.trim();
      await marker(-1);
      const recs = [], keepAll = KEEP.test(name);
      try {
        let c = await marker();
        while (c !== 0) {
          const keep = keepAll || recs.length < 2 || recs.length % 2 === 0;   // trailer, header and idents are small
          recs.push(await logical(keep));
          const neg = await marker();
          if (neg >= 0) throw new Error("structure");
          await marker(1); await marker(0);
          c = await marker();
        }
        tables.push({ name, recs });
      } catch (e) {
        // a table with another layout (matrices such as MEFF, KAA, or unknown tables): skip to the next table
        skipped.push(name);
        while (pos + 4 <= sc.size && !(await isTableStart(pos))) { const L = await sc.i32(pos); if (L < 0) break; pos += 8 + L; }
        if (pos + 4 > sc.size) break;
        pos += 8 + W;                                     // the end-of-table 0
        m = await marker(); continue;
      }
      onProgress(pos / sc.size);
      if (pos + 4 > sc.size) break;
      m = await markerAt(pos); if (m === null) break; pos += 8 + W;
      if (m === 0) { if (pos + 4 > sc.size) break; m = await markerAt(pos); if (m === null) break; pos += 8 + W; }
    }
    return { tables, skippedTables: skipped, W, le: sc.le, label, version: tables.length && !tables[0].recs.length && !/^X+$/.test(tables[0].name) ? tables[0].name : "" };
  }

  /** typed views on a record's bytes */
  function words(u, W, le) {
    const dv = new DataView(u.buffer, u.byteOffset, u.byteLength), n = Math.floor(u.byteLength / W);
    const i = (k) => (W === 4 ? dv.getInt32(k * 4, le) : Number(dv.getBigInt64(k * 8, le)));
    const f = (k) => (W === 4 ? dv.getFloat32(k * 4, le) : dv.getFloat64(k * 8, le));
    const s = (k0, nw) => { let t = ""; for (let k = k0; k < k0 + nw && k < n; k++) for (let b = 0; b < 4; b++) { const c = u[k * W + b]; t += c >= 32 && c < 127 ? String.fromCharCode(c) : " "; } return t.trim(); };
    return { n, i, f, s };
  }
  async function recBytes(file, r) {
    if (r.data) return r.data;
    const parts = r.parts || [r], out = new Uint8Array(r.len); let o = 0;
    for (const p of parts) { out.set(new Uint8Array(await file.slice(p.at, p.at + p.len).arrayBuffer()), o); o += p.len; }
    return out;
  }

  // ------------------------------------------------------------------ coordinate systems
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const D2R = Math.PI / 180;
  /** coordinate system: origin and axes (rows e1 e2 e3) in the basic system; type R, C or S */
  class Coord {
    constructor(cid, type, o, e) { this.cid = cid; this.type = type; this.o = o; this.e = e; }
    /** local coordinates (x,y,z | r,θ,z | r,θ,φ, angles in degrees) → basic */
    toBasic(p) {
      let x = p[0], y = p[1], z = p[2];
      if (this.type === "C") { const t = p[1] * D2R; x = p[0] * Math.cos(t); y = p[0] * Math.sin(t); z = p[2]; }
      else if (this.type === "S") { const t = p[1] * D2R, f = p[2] * D2R; x = p[0] * Math.sin(t) * Math.cos(f); y = p[0] * Math.sin(t) * Math.sin(f); z = p[0] * Math.cos(t); }
      const e = this.e, o = this.o;
      return [o[0] + x * e[0][0] + y * e[1][0] + z * e[2][0], o[1] + x * e[0][1] + y * e[1][1] + z * e[2][1], o[2] + x * e[0][2] + y * e[1][2] + z * e[2][2]];
    }
    /** a vector given in this system's components at basic point pb → basic components */
    vecToBasic(v, pb) {
      let a = v;
      if (this.type !== "R") {
        const d = sub(pb, this.o), e = this.e;
        const lx = d[0] * e[0][0] + d[1] * e[0][1] + d[2] * e[0][2], ly = d[0] * e[1][0] + d[1] * e[1][1] + d[2] * e[1][2], lz = d[0] * e[2][0] + d[1] * e[2][1] + d[2] * e[2][2];
        const t = Math.atan2(ly, lx), ct = Math.cos(t), st = Math.sin(t);
        if (this.type === "C") a = [v[0] * ct - v[1] * st, v[0] * st + v[1] * ct, v[2]];
        else {
          const ph = Math.atan2(Math.hypot(lx, ly), lz), cp = Math.cos(ph), sp = Math.sin(ph);
          // spherical: r, θ (from the z axis), φ (about z); Nastran names them (R, θ, φ) with θ measured from z
          const er = [sp * ct, sp * st, cp], eth = [cp * ct, cp * st, -sp], eph = [-st, ct, 0];
          a = [v[0] * er[0] + v[1] * eth[0] + v[2] * eph[0], v[0] * er[1] + v[1] * eth[1] + v[2] * eph[1], v[0] * er[2] + v[1] * eth[2] + v[2] * eph[2]];
        }
      }
      const e = this.e;
      return [a[0] * e[0][0] + a[1] * e[1][0] + a[2] * e[2][0], a[0] * e[0][1] + a[1] * e[1][1] + a[2] * e[2][1], a[0] * e[0][2] + a[1] * e[1][2] + a[2] * e[2][2]];
    }
  }
  /** from three points in basic: A origin, B on the z axis, C in the x-z plane */
  function coordFrom3(cid, type, A, B, C) {
    const e3 = unit(sub(B, A)), e2 = unit(cross(e3, sub(C, A))), e1 = cross(e2, e3);
    return new Coord(cid, type, A, [e1, e2, e3]);
  }
  const BASIC = new Coord(0, "R", [0, 0, 0], [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);

  /**
   * Resolve coordinate systems and grid positions in the basic system.
   * defs.cord2: [{cid, type, rid, a, b, c}], defs.cord1: [{cid, type, g1, g2, g3}], grids: Map(nid → {cp, x, cd})
   */
  function resolveGeometry(defs, grids) {
    const cs = new Map([[0, BASIC]]), basic = new Map();
    const pending2 = [...defs.cord2], pending1 = [...defs.cord1];
    const gridBasic = (nid) => {
      if (basic.has(nid)) return basic.get(nid);
      const g = grids.get(nid); if (!g) return null;
      const c = cs.get(g.cp); if (!c) return null;
      const p = c.toBasic(g.x); basic.set(nid, p); return p;
    };
    for (let pass = 0; pass < 50 && (pending2.length || pending1.length); pass++) {
      let progress = false;
      for (let k = pending2.length - 1; k >= 0; k--) {
        const d = pending2[k], r = cs.get(d.rid); if (!r) continue;
        cs.set(d.cid, coordFrom3(d.cid, d.type, r.toBasic(d.a), r.toBasic(d.b), r.toBasic(d.c))); pending2.splice(k, 1); progress = true;
      }
      for (let k = pending1.length - 1; k >= 0; k--) {
        const d = pending1[k], a = gridBasic(d.g1), b = gridBasic(d.g2), c = gridBasic(d.g3); if (!a || !b || !c) continue;
        cs.set(d.cid, coordFrom3(d.cid, d.type, a, b, c)); pending1.splice(k, 1); progress = true;
      }
      if (!progress) break;
    }
    const missing = [...pending2, ...pending1].map((d) => d.cid);
    return { cs, gridBasic, missing };
  }

  // ------------------------------------------------------------------ geometry from OP2 tables
  const SHELL = { CQUAD4: 4, CQUADR: 4, CQUAD8: 4, CTRIA3: 3, CTRIAR: 3, CTRIA6: 3, CSHEAR: 4 };
  /** element cards: [name, family, candidate record sizes (words), node count used, node offset, pid offset] */
  const ECARDS = {
    "2958,51,177": ["CQUAD4", "shell", [14, 15, 17], 4], "13900,139,9989": ["CQUAD4", "shell", [14, 15, 17], 4],
    "8009,80,367": ["CQUADR", "shell", [14, 15], 4], "4701,47,326": ["CQUAD8", "shell", [17, 16, 18], 4],
    "5959,59,282": ["CTRIA3", "shell", [13, 14], 3], "9200,92,385": ["CTRIAR", "shell", [13, 14], 3], "4801,48,327": ["CTRIA6", "shell", [14, 15, 13], 3],
    "3101,31,61": ["CSHEAR", "shell", [6], 4],
    "5508,55,217": ["CTETRA", "solid", [12], 4], "4108,41,280": ["CPENTA", "solid", [17], 6], "7908,79,369": ["CHEXA", "solid", [22], 8], "7308,73,253": ["CHEXA", "solid", [22], 8],
    "17200,172,1000": ["CPYRAM", "solid", [16], 5],
    "2408,24,180": ["CBAR", "beam", [16], 2], "5408,54,261": ["CBEAM", "beam", [18], 2], "3001,30,48": ["CROD", "beam", [4], 2],
    "3701,37,49": ["CTUBE", "beam", [4], 2], "1601,16,47": ["CONROD", "beam", [8], 2, 1, -1], "601,6,73": ["CELAS1", "beam", [6], 2],
    "701,7,74": ["CELAS2", "beam", [8], 2, 2, -1], "2608,26,60": ["CBUSH", "beam", [14], 2],
    "201,2,69": ["CDAMP1", "beam", [6], 2], "301,3,70": ["CDAMP2", "beam", [6], 2, 2, -1], "3901,39,50": ["CVISC", "beam", [4], 2],
    "1908,19,104": ["CGAP", "beam", [9], 2], "5608,56,218": ["CBUSH1D", "beam", [8], 2], "5201,52,11": ["PLOTEL", "beam", [3], 2, 1, -1],
  };
  const PCARDS = { "2302,23,283": "PSHELL", "2706,27,287": "PCOMP", "2402,24,281": "PSOLID", "52,20,181": "PBAR", "5402,54,262": "PBEAM",
    "902,9,29": "PROD", "1602,16,30": "PTUBE", "1302,13,34": "PELAS", "1402,14,37": "PBUSH", "1002,10,42": "PSHEAR", "15006,150,604": "PCOMPG", "9102,91,52": "PBARL", "9202,92,53": "PBEAML" };

  function readGeometry(tables, W, le) {
    const grids = new Map(), defs = { cord2: [], cord1: [] }, elems = [], props = new Map(), rigid = [];
    const recordsOf = (re) => tables.filter((t) => re.test(t.name)).flatMap((t) => t.recs.slice(2).filter((r) => r.data));
    for (const r of recordsOf(/^GEOM1S?$/)) {
      const w = words(r.data, W, le); if (w.n < 3) continue;
      const key = `${w.i(0)},${w.i(1)},${w.i(2)}`;
      if (key === "4501,45,1") for (let k = 3; k + 8 <= w.n; k += 8) grids.set(w.i(k), { cp: w.i(k + 1), x: [w.f(k + 2), w.f(k + 3), w.f(k + 4)], cd: w.i(k + 5) });
      const c2 = { "2101,21,8": "R", "2001,20,9": "C", "2201,22,10": "S" }[key];
      if (c2) for (let k = 3; k + 13 <= w.n; k += 13) defs.cord2.push({ cid: w.i(k), type: c2, rid: w.i(k + 3), a: [w.f(k + 4), w.f(k + 5), w.f(k + 6)], b: [w.f(k + 7), w.f(k + 8), w.f(k + 9)], c: [w.f(k + 10), w.f(k + 11), w.f(k + 12)] });
      const c1 = { "1901,19,5": "R", "1701,17,6": "C", "1801,18,7": "S" }[key];
      if (c1) for (let k = 3; k + 6 <= w.n; k += 6) defs.cord1.push({ cid: w.i(k), type: c1, g1: w.i(k + 3), g2: w.i(k + 4), g3: w.i(k + 5) });
    }
    for (const r of recordsOf(/^GEOM2S?$/)) {
      const w = words(r.data, W, le); if (w.n < 3) continue;
      const card = ECARDS[`${w.i(0)},${w.i(1)},${w.i(2)}`]; if (!card) continue;
      const [name, fam, sizes, nn, nodeOff = 2, pidOff = 1] = card, n = w.n - 3;
      // pick the record size that divides the data and whose entries name existing grids
      const ok = (sz) => { if (n % sz) return false; for (let k = 3; k < w.n; k += sz) for (let j = 0; j < Math.min(nn, 3); j++) if (!grids.has(w.i(k + nodeOff + j))) return false; return true; };
      const sz = sizes.find(ok) || sizes.find((s) => n % s === 0); if (!sz) continue;
      for (let k = 3; k + sz <= w.n; k += sz) {
        const nodes = []; for (let j = 0; j < nn; j++) nodes.push(w.i(k + nodeOff + j));
        elems.push({ eid: w.i(k), pid: pidOff >= 0 ? w.i(k + pidOff) : 0, type: name, fam, nodes });
      }
    }
    for (const r of recordsOf(/^EPTS?$/)) {
      const w = words(r.data, W, le); if (w.n < 4) continue;
      const pt = PCARDS[`${w.i(0)},${w.i(1)},${w.i(2)}`]; if (!pt) continue;
      // only the property ID (first word) and, for PSHELL, the thickness are used; variable-length cards end with -1
      if (pt === "PSHELL") for (let k = 3; k + 11 <= w.n; k += 11) props.set(w.i(k), { type: pt, t: w.f(k + 2) });
      else if (pt === "PSOLID") for (let k = 3; k + 7 <= w.n; k += 7) props.set(w.i(k), { type: pt });
      else if (!props.has(w.i(3))) props.set(w.i(3), { type: pt });
    }
    for (const r of recordsOf(/^GEOM4S?$/)) {
      const w = words(r.data, W, le); if (w.n < 3) continue;
      const key = `${w.i(0)},${w.i(1)},${w.i(2)}`;
      if (key === "6901,69,295") {                      // RBE2: eid, gn, cm, gm…, -1 [, alpha [, tref]]
        let k = 3;
        while (k + 3 < w.n) {
          const eid = w.i(k), gn = w.i(k + 1); k += 3; const dep = [];
          while (k < w.n && w.i(k) !== -1) dep.push(w.i(k++));
          k++;                                           // -1
          // optional alpha (and tref) follow in newer versions: skip non-grid words until a plausible next eid
          while (k < w.n && !(w.i(k) > 0 && grids.has(w.i(k + 1)))) k++;
          if (grids.has(gn)) rigid.push({ eid, type: "RBE2", pairs: dep.filter((g) => grids.has(g)).map((g) => [gn, g]) });
        }
      }
    }
    return { grids, defs, elems, props, rigid };
  }

  // ------------------------------------------------------------------ result tables
  /** fields of the 146-word ident record that are used */
  function ident(u, W, le) {
    const w = words(u, W, le);
    const acode = w.i(0), tcode = w.i(1), ac = Math.floor(acode / 10);
    const o = { analysis: ac, device: acode % 10, table: tcode % 1000, sort: Math.floor(tcode / 1000), etype: w.i(2), subcase: w.i(3),
      format: w.i(8), nwide: w.i(9), scode: w.i(10), title: w.s(50, 32), subtitle: w.s(82, 32), label: w.s(114, 32) };
    // word 5-7 depend on the analysis type
    if (ac === 1) o.loadset = w.i(4);
    else if (ac === 2) { o.mode = w.i(4); o.eigr = w.f(5); }
    else if (ac === 5) o.freq = w.f(4);
    else if (ac === 6) o.time = w.f(4);
    else if (ac === 7) o.mode = w.i(4);                    // pre-buckling
    else if (ac === 8) { o.mode = w.i(4); o.eigr = w.f(5); } // post-buckling
    else if (ac === 9) { o.mode = w.i(4); o.eigr = w.f(5); o.eigi = w.f(6); }
    else if (ac === 10) o.step = w.f(4);                    // nonlinear statics
    else if (ac === 11) o.time = w.f(4);
    return o;
  }

  // element-type layouts in stress/strain tables (real, SORT1): words per element and where the centre values are
  const SHELL_CEN = new Set([33, 74, 227, 228]);               // CQUAD4, CTRIA3, CTRIAR, CQUADR (centre only, 17 words)
  const SHELL_CORNER = { 64: 4, 144: 4, 82: 4, 70: 3, 75: 3 };   // CQUAD8, CQUAD4 bilinear, CQUADR, CTRIAR, CTRIA6: 2 + 17·(n+1)
  const SOLID = { 39: 4, 67: 8, 68: 6, 255: 5 };                // CTETRA, CHEXA, CPENTA, CPYRAM: 4 + 21·(n+1)
  const ROD = new Set([1, 3, 10]), SPRING = new Set([11, 12, 13, 14]);

  /** principal values of a symmetric tensor [xx yy zz xy yz zx], largest first (closed form, trigonometric) */
  function principal3(t) {
    const [a, b, c, d, e, f] = t, q = (a + b + c) / 3;
    const p1 = d * d + e * e + f * f;
    if (p1 < 1e-30 * (a * a + b * b + c * c + 1e-300)) return [a, b, c].sort((x, y) => y - x);
    const p2 = (a - q) ** 2 + (b - q) ** 2 + (c - q) ** 2 + 2 * p1, p = Math.sqrt(p2 / 6);
    const A = (a - q) / p, B = (b - q) / p, C = (c - q) / p, D = d / p, E = e / p, F = f / p;
    const r = Math.max(-1, Math.min(1, (A * (B * C - E * E) - D * (D * C - E * F) + F * (D * E - B * F)) / 2));
    const phi = Math.acos(r) / 3, l1 = q + 2 * p * Math.cos(phi), l3 = q + 2 * p * Math.cos(phi + (2 * Math.PI) / 3);
    return [l1, 3 * q - l1 - l3, l3];
  }

  class Model {
    static isName(n) { return isOP2Name(n); }

    /**
     * files: the .op2 and optionally the input deck (with its INCLUDE files). The mesh is read from the OP2 when it
     * holds geometry, else from the deck.
     */
    static async open(fileList, onProgress = () => {}, opts = {}) {
      const files = [...fileList], op2f = files.find((f) => isOP2Name(f.name));
      if (!op2f) throw new Error("no .op2 file");
      const m = new Model(); m.kind = "nastran"; m.files = [op2f]; m.name = op2f.name.replace(/\.op2$/i, ""); m.ws = 4;
      const t0 = await walk(op2f, (f) => onProgress(0.7 * f));
      Object.assign(m, { tables: t0.tables, W: t0.W, le: t0.le, version: t0.version, file: op2f });
      let g = readGeometry(t0.tables, t0.W, t0.le);
      m.meshFrom = "OP2";
      const deckFiles = files.filter((f) => f !== op2f && typeof BVBDF !== "undefined" && BVBDF.isDeckName(f.name));
      if (deckFiles.length && typeof BVBDF !== "undefined") {
        const d = await BVBDF.read(deckFiles);
        // the deck wins when the OP2 has no grids; it always supplies part names
        if (!g.grids.size || !g.elems.length || opts.meshFrom === "deck") { g = d; m.meshFrom = d.mainName; }
        if (d.missing.length) m.warnings = [`INCLUDE file(s) not opened: ${d.missing.join(", ")}`];
        m.partNames = d.partNames; m.files.push(...deckFiles);
      }
      if (!g.grids.size) throw new Error(`${op2f.name} has no geometry – open it together with its input deck (.bdf / .fem / .dat)`);
      m._mesh(g); onProgress(0.85);
      m._results();
      onProgress(1);
      m.cache = new Map();
      return m;
    }

    _mesh(g) {
      const { cs, gridBasic, missing } = resolveGeometry(g.defs, g.grids);
      if (missing.length) console.warn(`coordinate systems not resolved: ${missing.join(", ")}`);
      const nids = [...g.grids.keys()].sort((a, b) => a - b), nn = nids.length, nidx = new Map();
      const X0 = new Float32Array(3 * nn), cd = new Int32Array(nn);
      nids.forEach((nid, i) => { nidx.set(nid, i); const p = gridBasic(nid) || g.grids.get(nid).x; X0.set(p, 3 * i); cd[i] = g.grids.get(nid).cd || 0; });
      this.cs = cs; this.cd = cd; this.nidx = nidx; this.nodeIds = Int32Array.from(nids); this.X0 = X0;
      // parts = properties (and one part per rigid-element type)
      const partOf = new Map(), parts = [];
      const part = (key, title, matType = 0) => { if (!partOf.has(key)) { partOf.set(key, parts.length); parts.push({ index: parts.length, id: typeof key === "number" ? key : 0, title, matType, nElem: 0 }); } return partOf.get(key); };
      const fams = { solid: [], shell: [], beam: [] };
      for (const e of g.elems) if (e.nodes.every((n) => nidx.has(n))) fams[e.fam].push(e);
      for (const r of g.rigid) for (const [a, b] of r.pairs) if (nidx.has(a) && nidx.has(b)) fams.beam.push({ eid: r.eid, pid: r.type, type: r.type, fam: "beam", nodes: [a, b], rigid: true });
      const title = (e) => {
        if (e.rigid) return e.type;
        const nm = this.partNames && this.partNames.get(e.pid); if (nm) return nm;
        const p = g.props.get(e.pid); if (p) return `${p.type} ${e.pid}${p.t ? ` · t ${+p.t.toPrecision(4)}` : ""}`;
        return e.pid ? `PID ${e.pid}` : e.type;
      };
      const build = (list, k, conn) => {
        list.sort((a, b) => a.eid - b.eid);
        const C = new Int32Array(k * list.length), P = new Int32Array(list.length), I = new Int32Array(list.length);
        list.forEach((e, i) => { conn(e.nodes.map((n) => nidx.get(n)), C, k * i, e); P[i] = part(e.pid || e.type, title(e), e.rigid ? 20 : 0); I[i] = e.eid; parts[P[i]].nElem++; });
        return { conn: C, part: P, ids: I, types: list.map((e) => e.type) };
      };
      // solids as 8-node bricks (degenerate for tetra, penta, pyramid), shells as 4-node quads (triangles repeat a node)
      this.solids = build(fams.solid, 8, (n, C, o) => {
        const map = n.length === 4 ? [0, 1, 2, 2, 3, 3, 3, 3] : n.length === 6 ? [0, 1, 2, 2, 3, 4, 5, 5] : n.length === 5 ? [0, 1, 2, 3, 4, 4, 4, 4] : [0, 1, 2, 3, 4, 5, 6, 7];
        map.forEach((j, q) => (C[o + q] = n[j]));
      });
      this.tshells = { conn: new Int32Array(0), part: new Int32Array(0), ids: new Int32Array(0) };
      this.shells = build(fams.shell, 4, (n, C, o) => { C[o] = n[0]; C[o + 1] = n[1]; C[o + 2] = n[2]; C[o + 3] = n.length === 3 ? n[2] : n[3]; });
      this.beams = build(fams.beam, 2, (n, C, o) => { C[o] = n[0]; C[o + 1] = n[1]; });
      this.parts = parts; this.partIds = Int32Array.from(parts, (p) => p.id);
      this.n = { nodes: nn, solids: this.solids.ids.length, tshells: 0, shells: this.shells.ids.length, beams: this.beams.ids.length, parts: parts.length };
      // element ID → render index
      this.eidx = new Map();
      let b = 0;
      // plot and rigid elements carry no results and have their own ID ranges (a PLOTEL may share a CBAR's ID)
      const noResults = new Set(["PLOTEL", "RBE2", "RBE3", "RBAR", "RROD", "RJOINT"]);
      for (const fam of [this.solids, this.tshells, this.shells, this.beams]) {
        fam.ids.forEach((id, i) => { if (!this.eidx.has(id) && !(fam.types && noResults.has(fam.types[i]))) this.eidx.set(id, b + i); });
        b += fam.ids.length;
      }
      this.h = { iu: true }; this.f = { layers: 2, ndim: 3 };
    }

    /** index the result sub-tables into states */
    _results() {
      const W = this.W, le = this.le, states = [], skey = new Map(), skipped = new Set();
      this.eig = null;
      const stateOf = (id) => {
        // MYSTRAN writes normal-mode stresses with the statics code and the mode number in word 5
        if (id.analysis === 1 && id.loadset > 0 && skey.has(`${id.subcase}|2|${id.loadset}`)) return states[skey.get(`${id.subcase}|2|${id.loadset}`)];
        const v = id.analysis === 2 || id.analysis === 7 || id.analysis === 8 || id.analysis === 9 ? id.mode : id.analysis === 5 ? id.freq : id.analysis === 6 || id.analysis === 11 ? id.time : id.analysis === 10 ? id.step : 0;
        const key = `${id.subcase}|${id.analysis}|${v}`;
        if (!skey.has(key)) {
          // the case label (or subtitle), unless it only repeats "SUBCASE n"
          const lab = [id.label, id.subtitle].map((x) => (x || "").replace(/\s+/g, " ").trim()).find((x) => x && !/^SUBCASE\s*\d+$/i.test(x)) || "";
          skey.set(key, states.length); states.push({ id, subcase: id.subcase, analysis: id.analysis, value: v, label: lab, nodal: {}, elem: { stress: [], strain: [] } });
        }
        return states[skey.get(key)];
      };
      for (const t of this.tables) {
        const nm = t.name;
        if (/^LAMA/.test(nm) && t.recs.length >= 4 && t.recs[3].data) {
          const w = words(t.recs[3].data, W, le), eig = [];
          for (let k = 0; k + 7 <= w.n; k += 7) eig.push({ mode: w.i(k), eigen: w.f(k + 2), radians: w.f(k + 3), cycles: w.f(k + 4), genMass: w.f(k + 5), genStiff: w.f(k + 6) });
          this.eig = eig; continue;
        }
        const fam = /^(B?OUG|OUP|OUGV)/.test(nm) ? "oug" : /^OQG/.test(nm) ? "oqg" : /^OES(1X1|1X|1|2|1C|1A)?$/.test(nm) && !/^OESNL/.test(nm) ? "oes" : /^OSTR(1X|1|2|1C)?$/.test(nm) ? "ostr" : null;
        if (!fam) continue;
        for (let k = 2; k + 1 < t.recs.length; k += 2) {
          const idr = t.recs[k]; if (!idr.data || idr.len < 146 * W) continue;
          const id = ident(idr.data, W, le);
          if (id.format !== 1 || id.sort !== 0) { skipped.add(`${nm} ${id.format !== 1 ? "complex" : "SORT2"}`); continue; }
          const st = stateOf(id), data = t.recs[k + 1];
          if (fam === "oug") { const kind = { 1: "disp", 7: "disp", 10: "vel", 11: "acc" }[id.table]; if (kind) st.nodal[kind] = { data, nwide: id.nwide }; }
          else if (fam === "oqg") { if (id.table === 3) st.nodal.spc = { data, nwide: id.nwide }; }
          else st.elem[fam === "oes" ? "stress" : "strain"].push({ data, etype: id.etype, nwide: id.nwide, scode: id.scode, table: nm });
        }
      }
      this.skipped = [...skipped];
      // modes: frequency from the eigenvalue table when present
      for (const s of states) if (s.analysis === 2 && s.id.eigr !== undefined) {
        const e = this.eig && this.eig.find((x) => x.mode === s.value);
        s.freq = e ? e.cycles : Math.sqrt(Math.max(0, s.id.eigr)) / (2 * Math.PI);
      }
      this.states = states;
      // the x value of each state: frequency for modes, time, load step or the subcase order otherwise
      this.times = Float64Array.from(states, (s, i) => (s.analysis === 2 ? s.freq : s.analysis === 6 || s.analysis === 10 ? s.value : i + 1));
      this.stateKind = states.every((s) => s.analysis === 2) ? "mode" : states.every((s) => s.analysis === 1) ? "subcase" : "mixed";
      // what the states hold, for the result list
      this.has = { vel: states.some((s) => s.nodal.vel), acc: states.some((s) => s.nodal.acc), spc: states.some((s) => s.nodal.spc),
        stress: states.some((s) => s.elem.stress.length), strain: states.some((s) => s.elem.strain.length) };
    }

    stateLabel(s) {
      const st = this.states[s]; if (!st) return "";
      const lab = st.label ? ` · ${st.label}` : "";
      if (st.analysis === 2) return `Mode ${st.value} · ${+st.freq.toPrecision(5)} Hz${st.subcase > 1 ? ` · subcase ${st.subcase}` : ""}`;
      if (st.analysis === 1) return `Subcase ${st.subcase}${lab}`;
      if (st.analysis === 6) return `t = ${+st.value.toPrecision(5)} · subcase ${st.subcase}`;
      if (st.analysis === 10) return `Load step ${+st.value.toPrecision(4)} · subcase ${st.subcase}`;
      return `Subcase ${st.subcase}${lab}`;
    }

    results() {
      const R = [{ key: "part", label: "Part colours", loc: "part" },
        { key: "disp", label: this.stateKind === "mode" ? "Mode shape |U| (normalised)" : "Displacement |U|", loc: "node", dim: this.stateKind === "mode" ? "none" : "length" },
        { key: "dx", label: "X displacement", loc: "node", dim: this.stateKind === "mode" ? "none" : "length" },
        { key: "dy", label: "Y displacement", loc: "node", dim: this.stateKind === "mode" ? "none" : "length" },
        { key: "dz", label: "Z displacement", loc: "node", dim: this.stateKind === "mode" ? "none" : "length" },
        { key: "nv:rot", label: "Rotation |R|", loc: "node", dim: "none" }];
      if (this.has.vel) R.push({ key: "vel", label: "Velocity |V|", loc: "node", dim: "velocity" });
      if (this.has.acc) R.push({ key: "acc", label: "Acceleration |A|", loc: "node", dim: "accel" });
      if (this.has.spc) R.push({ key: "nv:spc", label: "Constraint force |F| (SPC)", loc: "node", dim: "force" });
      const sd = this.stateKind === "mode" ? "none" : "stress";
      if (this.has.stress) R.push({ key: "vm", label: "von Mises stress", loc: "elem", dim: sd, layered: true }, { key: "s1", label: "Max principal stress", loc: "elem", dim: sd, layered: true },
        { key: "s3", label: "Min principal stress", loc: "elem", dim: sd, layered: true }, { key: "p", label: "Pressure", loc: "elem", dim: sd, layered: true },
        { key: "sx", label: "Stress XX (element system)", loc: "elem", dim: sd, layered: true }, { key: "sy", label: "Stress YY (element system)", loc: "elem", dim: sd, layered: true },
        { key: "sz", label: "Stress ZZ (element system)", loc: "elem", dim: sd, layered: true }, { key: "sxy", label: "Stress XY (element system)", loc: "elem", dim: sd, layered: true },
        { key: "ex:bax", label: "1D axial stress", loc: "elem", dim: sd }, { key: "ex:bmax", label: "1D max combined stress", loc: "elem", dim: sd });
      if (this.has.strain) R.push({ key: "st:evm", label: "von Mises strain (as written)", loc: "elem", dim: "none", layered: true },
        { key: "st:exx", label: "Strain XX (element system)", loc: "elem", dim: "none", layered: true }, { key: "st:eyy", label: "Strain YY (element system)", loc: "elem", dim: "none", layered: true },
        { key: "st:exy", label: "Strain XY (element system, as written)", loc: "elem", dim: "none", layered: true });
      return R;
    }

    get nElem() { const n = this.n; return n.solids + n.tshells + n.shells + n.beams; }
    fams() {
      const n = this.n;
      return [{ name: "solid", fam: this.solids, k: 8, base: 0, count: n.solids }, { name: "tshell", fam: this.tshells, k: 8, base: n.solids, count: 0 },
        { name: "shell", fam: this.shells, k: 4, base: n.solids, count: n.shells }, { name: "beam", fam: this.beams, k: 2, base: n.solids + n.shells, count: n.beams }];
    }
    elemInfo(g) {
      for (const F of this.fams()) if (F.count && g < F.base + F.count) { const e = g - F.base; return { type: (F.fam.types && F.fam.types[e]) || F.name, e, id: F.fam.ids[e], part: this.parts[F.fam.part[e]], nodes: Array.from(F.fam.conn.subarray(e * F.k, e * F.k + F.k)) }; }
      return null;
    }
    summary() {
      const n = this.n, st = this.states.length;
      const fq = this.states.map((x) => x.freq).filter(Number.isFinite);
      const what = this.stateKind === "mode" ? `${st} modes (${+Math.min(...fq).toPrecision(4)}–${+Math.max(...fq).toPrecision(4)} Hz)` : `${st} state${st === 1 ? "" : "s"}`;
      return `${n.nodes.toLocaleString()} grids · ${[[n.shells, "shells"], [n.solids, "solids"], [n.beams, "1D / rigid"]].filter((x) => x[0]).map((x) => `${x[0].toLocaleString()} ${x[1]}`).join(" · ")} · ${n.parts} parts · ${what} · Nastran OP2${this.version ? ` (${this.version})` : ""}, mesh from ${this.meshFrom}`;
    }

    async _cached(key, fn) {
      if (this.cache.has(key)) return this.cache.get(key);
      const v = await fn(); this.cache.set(key, v);
      if (this.cache.size > 400) this.cache.delete(this.cache.keys().next().value);
      return v;
    }
    /** a nodal table as basic-system vectors: {t: Float32Array(3n), r: Float32Array(3n)} (NaN where not written) */
    _nodal(s, kind) {
      return this._cached(`n:${kind}:${s}`, async () => {
        const src = this.states[s] && this.states[s].nodal[kind], nn = this.n.nodes;
        const T = new Float32Array(3 * nn).fill(kind === "spc" ? 0 : NaN), Rr = new Float32Array(3 * nn).fill(kind === "spc" ? 0 : NaN);
        if (!src) return null;
        const w = words(await recBytes(this.file, src.data), this.W, this.le), nw = src.nwide;
        for (let k = 0; k + nw <= w.n; k += nw) {
          const i = this.nidx.get(Math.floor(w.i(k) / 10)); if (i === undefined) continue;
          let t = [w.f(k + 2), w.f(k + 3), w.f(k + 4)], r = [w.f(k + 5), w.f(k + 6), w.f(k + 7)];
          const cd = this.cd[i];
          if (cd) { const c = this.cs.get(cd); if (c) { const p = [this.X0[3 * i], this.X0[3 * i + 1], this.X0[3 * i + 2]]; t = c.vecToBasic(t, p); r = c.vecToBasic(r, p); } }
          T.set(t, 3 * i); Rr.set(r, 3 * i);
        }
        return { t: T, r: Rr };
      });
    }
    /** mode shapes have an arbitrary scale: shown with the largest translation at 8 % of the model size */
    async modeFactor(s) {
      const st = this.states[s]; if (!st || ![2, 7, 8, 9].includes(st.analysis)) return 1;
      const d = await this._nodal(s, "disp"); if (!d) return 1;
      let mx = 0; for (let i = 0; i < d.t.length; i += 3) { const v = Math.hypot(d.t[i], d.t[i + 1], d.t[i + 2]); if (v > mx) mx = v; }
      if (!this.size) { const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; for (let i = 0; i < this.X0.length; i++) { lo[i % 3] = Math.min(lo[i % 3], this.X0[i]); hi[i % 3] = Math.max(hi[i % 3], this.X0[i]); } this.size = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1; }
      return mx > 0 ? (0.08 * this.size) / mx : 1;
    }
    async coords(s) {
      return this._cached(`x:${s}`, async () => {
        const d = await this._nodal(s, "disp"), X = new Float32Array(this.X0), k = await this.modeFactor(s);
        if (d) for (let i = 0; i < X.length; i++) if (!Number.isNaN(d.t[i])) X[i] += k * d.t[i];
        return X;
      });
    }
    async nodeVec(s, kind) { const d = await this._nodal(s, kind); return d ? d.t : null; }
    alive() { return null; }
    async nodeScalar(s, key) {
      return this._cached(`ns:${key}:${s}`, async () => {
        const nn = this.n.nodes, out = new Float32Array(nn).fill(NaN);
        const kind = key === "vel" ? "vel" : key === "acc" ? "acc" : key === "nv:spc" ? "spc" : "disp", d = await this._nodal(s, kind);
        if (!d) return out;
        const v = key === "nv:rot" ? d.r : d.t, c = { dx: 0, dy: 1, dz: 2 }[key];
        for (let i = 0; i < nn; i++) out[i] = c === undefined ? Math.hypot(v[3 * i], v[3 * i + 1], v[3 * i + 2]) : v[3 * i + c];
        return out;
      });
    }

    /**
     * element values of one state: per element a small record {f1:[sx,sy,sz,sxy,syz,szx], f2:[…] (shells: fibres 1 and 2),
     * ax, mx (1D), e1/e2 strains, evm1/evm2}
     */
    _elemData(s, which) {
      return this._cached(`e:${which}:${s}`, async () => {
        const st = this.states[s], out = new Map(); if (!st) return out;
        for (const blk of st.elem[which]) {
          const w = words(await recBytes(this.file, blk.data), this.W, this.le), nw = blk.nwide, et = blk.etype;
          for (let k = 0; k + nw <= w.n; k += nw) {
            const eid = Math.floor(w.i(k) / 10), g = this.eidx.get(eid); if (g === undefined) continue;
            let o = null;
            if (SHELL_CEN.has(et) && nw === 17) o = { f1: [w.f(k + 2), w.f(k + 3), 0, w.f(k + 4), 0, 0], f2: [w.f(k + 10), w.f(k + 11), 0, w.f(k + 12), 0, 0], v1: w.f(k + 8), v2: w.f(k + 16) };
            else if (SHELL_CORNER[et] && nw === 2 + 17 * (SHELL_CORNER[et] + 1)) { const b = k + 2; o = { f1: [w.f(b + 2), w.f(b + 3), 0, w.f(b + 4), 0, 0], f2: [w.f(b + 10), w.f(b + 11), 0, w.f(b + 12), 0, 0], v1: w.f(b + 8), v2: w.f(b + 16) }; }
            else if (SOLID[et] && nw === 4 + 21 * (SOLID[et] + 1)) {
              const b = k + 4;                            // centre block: grid, sx, txy, s1, a1-3, p, vm, sy, tyz, s2, b1-3, sz, tzx, s3, c1-3
              const t = [w.f(b + 1), w.f(b + 9), w.f(b + 15), w.f(b + 2), w.f(b + 10), w.f(b + 16)];
              o = { f1: t, f2: t, v1: w.f(b + 8), v2: w.f(b + 8), solid: true };
            } else if (ROD.has(et) && nw === 5) o = { ax: w.f(k + 1), mx: Math.abs(w.f(k + 1)) };
            else if (et === 34 && nw === 16) o = { ax: w.f(k + 5), mx: Math.max(Math.abs(w.f(k + 6)), Math.abs(w.f(k + 7)), Math.abs(w.f(k + 13)), Math.abs(w.f(k + 14))) };
            else if (et === 2 && nw === 111) { let mx = 0; for (let j = 0; j < 11; j++) { const b = k + 1 + 10 * j; if (w.i(b) > 0) mx = Math.max(mx, Math.abs(w.f(b + 6)), Math.abs(w.f(b + 7))); } o = { mx }; }
            else if (SPRING.has(et) && nw === 2) o = { ax: w.f(k + 1), mx: Math.abs(w.f(k + 1)) };
            if (o) out.set(g, o);
          }
        }
        return out;
      });
    }

    elemScalar(s, key, layer = "max") {
      return this._cached(`es:${key}:${layer}:${s}`, async () => {
        const out = new Float32Array(this.nElem).fill(NaN), strain = key.startsWith("st:");
        const data = await this._elemData(s, strain ? "strain" : "stress");
        const k6 = { sx: 0, sy: 1, sz: 2, sxy: 3, "st:exx": 0, "st:eyy": 1, "st:exy": 3 }[key];
        const val = (t, solid) => {
          if (k6 !== undefined) return t[k6];
          const [x, y, z, xy, yz, zx] = t;
          if (key === "vm") return Math.sqrt(Math.max(0, 0.5 * ((x - y) ** 2 + (y - z) ** 2 + (z - x) ** 2) + 3 * (xy * xy + yz * yz + zx * zx)));
          if (key === "p") return -(x + y + z) / 3;
          if (!solid) { const c = (x + y) / 2, r = Math.hypot((x - y) / 2, xy); return key === "s1" ? c + r : c - r; }   // in-plane principal
          const pr = principal3(t); return key === "s1" ? pr[0] : pr[2];
        };
        for (const [g, o] of data) {
          if (key === "ex:bax") { if (o.ax !== undefined) out[g] = o.ax; continue; }
          if (key === "ex:bmax") { if (o.mx !== undefined) out[g] = o.mx; continue; }
          if (!o.f1) continue;
          if (key === "st:evm") { out[g] = layer === "bot" ? o.v1 : layer === "top" ? o.v2 : layer === "mid" ? (o.v1 + o.v2) / 2 : Math.max(o.v1, o.v2); continue; }
          const a = val(o.f1, o.solid), b = val(o.f2, o.solid);
          if (o.solid) { out[g] = a; continue; }
          // shells: fibre 1 is the bottom (Z1), fibre 2 the top (Z2); middle = membrane = average of the two
          out[g] = layer === "bot" ? a : layer === "top" ? b : layer === "mid" ? val(o.f1.map((x, i) => (x + o.f2[i]) / 2), false) : (Math.abs(b) > Math.abs(a) ? b : a);
          if (layer === "max" && (key === "vm" || key === "s1")) out[g] = Math.max(a, b);
          if (layer === "max" && key === "s3") out[g] = Math.min(a, b);
        }
        return out;
      });
    }

    async history(target, key, layer = "max", onProgress = () => {}) {
      const ns = this.states.length, out = new Float64Array(ns);
      for (let s = 0; s < ns; s++) { out[s] = target.node != null ? (await this.nodeScalar(s, key))[target.node] : (await this.elemScalar(s, key, layer))[target.elem]; onProgress((s + 1) / ns); }
      return out;
    }
    async nodeCoords(s, nodes) { const X = await this.coords(s), out = new Float32Array(3 * nodes.length); nodes.forEach((nd, k) => out.set(X.subarray(3 * nd, 3 * nd + 3), 3 * k)); return out; }
    async nodesHistory(nodes, onProgress = () => {}) { const ns = this.states.length, out = []; for (let s = 0; s < ns; s++) { out.push(await this.nodeCoords(s, nodes)); onProgress((s + 1) / ns); } return out; }
  }

  return { Model, principal3, isOP2Name, walk, words, ident, resolveGeometry, Coord, coordFrom3, BASIC, readGeometry };
})();
if (typeof module !== "undefined") module.exports = BVOP2;
