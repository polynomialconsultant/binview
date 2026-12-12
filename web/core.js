/* BinView core: LS-DYNA binout (LSDA) reader + curve math. No dependencies.
 *
 * LSDA layout: 8-byte header [hdrlen, lengthsize, offsetsize, commandsize,
 * typesize, ordercode(1=little), 0, 0], then records:
 *   [length (lengthsize, includes itself)][command (commandsize)][payload]
 *   CD   (2): payload = path, absolute or relative ("../d000002")
 *   DATA (3): payload = [typeid][namelen (1 byte)][name][values]
 * Branch data lives in <branch>/metadata/* and <branch>/dNNNNNN/* (one dir per state).
 */
const BV = (() => {
  "use strict";
  const CMD_CD = 2, CMD_DATA = 3;
  const TYPES = { 1: ["i1", 1], 2: ["i2", 2], 3: ["i4", 4], 4: ["i8", 8], 5: ["u1", 1],
    6: ["u2", 2], 7: ["u4", 4], 8: ["u8", 8], 9: ["f4", 4], 10: ["f8", 8] };
  const SCAN_CHUNK = 32 * 1024 * 1024;   // bytes read per step while indexing
  const READ_WINDOW = 64 * 1024 * 1024;  // max bytes per coalesced data read
  const STATE_RE = /^d(\d{6,})$/;
  const dec = new TextDecoder("latin1");

  class BinoutError extends Error {}

  function resolvePath(cwd, p) {
    const parts = p.startsWith("/") ? [] : cwd.split("/").filter(Boolean);
    for (const s of p.split("/")) {
      if (!s || s === ".") continue;
      if (s === "..") parts.pop(); else parts.push(s);
    }
    return "/" + parts.join("/");
  }

  function readUInt(dv, off, size, le) {
    switch (size) {
      case 1: return dv.getUint8(off);
      case 2: return dv.getUint16(off, le);
      case 4: return dv.getUint32(off, le);
      case 8: return Number(dv.getBigUint64(off, le));
    }
    throw new BinoutError("bad field size " + size);
  }

  async function sliceBuf(file, a, b) {
    return await file.slice(a, b).arrayBuffer();
  }

  class Binout {
    /** files: array of File/Blob (binout, binout0001, ...). Use Binout.open(). */
    constructor(files) {
      this.files = files;
      this.branchesMap = new Map();   // path -> {path, metadata: Map, states: Map<int, Map>}
      this.le = true;
      this.cache = new Map();
      this.truncated = [];
    }

    static async open(fileList, onProgress) {
      const files = [...fileList].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      if (!files.length) throw new BinoutError("no files given");
      const b = new Binout(files);
      const total = files.reduce((s, f) => s + f.size, 0);
      let done = 0;
      for (let i = 0; i < files.length; i++) {
        await b._scan(i, files[i], (p) => onProgress && onProgress((done + p) / total));
        done += files[i].size;
      }
      if (!b.branchesMap.size) throw new BinoutError("no result branches found – is this a binout?");
      return b;
    }

    async _scan(fidx, file, progress) {
      const size = file.size;
      if (size < 8) throw new BinoutError(`${file.name} is too small to be a binout`);
      const h = new Uint8Array(await sliceBuf(file, 0, 8));
      const [hlen, lsize, osize, csize, tsize, order] = h;
      if (![4, 8].includes(lsize) || ![1, 2, 4].includes(csize) || ![1, 2, 4].includes(tsize))
        throw new BinoutError(`${file.name} does not look like an LSDA/binout file`);
      const le = order === 1;
      this.le = le;
      const hdr = lsize + csize;
      let cwd = "/", curDict = null, pos = hlen;
      let chunkStart = -1, chunkEnd = -1, dv = null, u8 = null;

      while (pos + hdr <= size) {
        // need the record header plus up to 1 KiB (name/path) inside the current chunk
        if (pos < chunkStart || pos + 1024 > chunkEnd) {
          if (!(pos + hdr <= chunkEnd && chunkEnd === size && pos >= chunkStart)) {
            chunkStart = pos;
            chunkEnd = Math.min(size, pos + SCAN_CHUNK);
            const buf = await sliceBuf(file, chunkStart, chunkEnd);
            dv = new DataView(buf);
            u8 = new Uint8Array(buf);
            progress(pos);
          }
        }
        const o = pos - chunkStart;
        const rlen = readUInt(dv, o, lsize, le);
        if (rlen < hdr || pos + rlen > size) { this.truncated.push(file.name); break; }
        const cmd = readUInt(dv, o + lsize, csize, le);
        const p = o + hdr;
        if (cmd === CMD_DATA && curDict) {
          const tid = readUInt(dv, p, tsize, le);
          const nlen = u8[p + tsize];
          const name = dec.decode(u8.subarray(p + tsize + 1, p + tsize + 1 + nlen));
          const vstart = pos + hdr + tsize + 1 + nlen;
          curDict.set(name, { file: fidx, offset: vstart, nbytes: pos + rlen - vstart, tid });
        } else if (cmd === CMD_CD) {
          const end = Math.min(o + rlen, u8.length);
          cwd = resolvePath(cwd, dec.decode(u8.subarray(p, end)));
          const k = cwd.lastIndexOf("/");
          const leaf = cwd.slice(k + 1), bpath = cwd.slice(0, k).replace(/^\/+|\/+$/g, "");
          const getB = () => {
            let br = this.branchesMap.get(bpath);
            if (!br) { br = { path: bpath, metadata: new Map(), states: new Map() }; this.branchesMap.set(bpath, br); }
            return br;
          };
          if (leaf === "metadata") curDict = getB().metadata;
          else {
            const m = STATE_RE.exec(leaf);
            if (m) {
              const br = getB(), s = parseInt(m[1], 10);
              if (!br.states.has(s)) br.states.set(s, new Map());
              curDict = br.states.get(s);
            } else curDict = null;
          }
        }
        pos += rlen;
      }
      progress(size);
    }

    // ------------------------------------------------------------ queries
    branches() {
      return [...this.branchesMap.keys()].filter((k) => {
        const b = this.branchesMap.get(k); return b.states.size || b.metadata.size;
      }).sort();
    }
    branch(path) {
      const b = this.branchesMap.get(path.replace(/^\/+|\/+$/g, ""));
      if (!b) throw new BinoutError(`branch '${path}' not in binout`);
      return b;
    }
    sortedStates(br) {
      if (!br._sorted) br._sorted = [...br.states.keys()].sort((a, b) => a - b);
      return br._sorted;
    }
    components(path) {
      const br = this.branch(path), st = this.sortedStates(br), names = new Set();
      for (const s of [...st.slice(0, 3), ...st.slice(-1)]) for (const k of br.states.get(s).keys()) names.add(k);
      return [...names].sort();
    }
    metadataNames(path) { return [...this.branch(path).metadata.keys()].sort(); }

    _decode(e, buf, off) {
      if (e.tid === 1) return dec.decode(new Uint8Array(buf, off, e.nbytes)).replace(/[\0 ]+$/, "");
      const t = TYPES[e.tid];
      if (!t) return null;
      const [code, w] = t, n = Math.floor(e.nbytes / w);
      const out = new Float64Array(n);
      const dv = new DataView(buf, off, n * w);
      const le = this.le;
      for (let i = 0; i < n; i++) {
        const q = i * w;
        switch (code) {
          case "f4": out[i] = dv.getFloat32(q, le); break;
          case "f8": out[i] = dv.getFloat64(q, le); break;
          case "i1": out[i] = dv.getInt8(q); break;
          case "u1": out[i] = dv.getUint8(q); break;
          case "i2": out[i] = dv.getInt16(q, le); break;
          case "u2": out[i] = dv.getUint16(q, le); break;
          case "i4": out[i] = dv.getInt32(q, le); break;
          case "u4": out[i] = dv.getUint32(q, le); break;
          case "i8": out[i] = Number(dv.getBigInt64(q, le)); break;
          case "u8": out[i] = Number(dv.getBigUint64(q, le)); break;
        }
      }
      return out;
    }

    /** Read many entries efficiently: sort by position, coalesce into windows. */
    async _readEntries(entries) {
      const res = new Array(entries.length).fill(null);
      const idx = entries.map((e, i) => [e, i]).filter(([e]) => e).sort((a, b) =>
        a[0].file - b[0].file || a[0].offset - b[0].offset);
      let k = 0;
      while (k < idx.length) {
        const f = idx[k][0].file, start = idx[k][0].offset;
        let j = k, end = start;
        while (j < idx.length && idx[j][0].file === f &&
               idx[j][0].offset + idx[j][0].nbytes - start <= READ_WINDOW) {
          end = Math.max(end, idx[j][0].offset + idx[j][0].nbytes); j++;
        }
        if (j === k) { j = k + 1; end = start + idx[k][0].nbytes; }
        const buf = await sliceBuf(this.files[f], start, end);
        for (let q = k; q < j; q++) {
          const [e, i] = idx[q];
          res[i] = this._decode(e, buf, e.offset - start);
        }
        k = j;
      }
      return res;
    }

    async metadata(path, name) {
      const e = this.branch(path).metadata.get(name);
      if (!e) throw new BinoutError(`'${name}' not in ${path}/metadata`);
      return (await this._readEntries([e]))[0];
    }

    /** Time history: {nrow, ncol, data(Float64Array row-major)}; NaN where absent. */
    async read(path, name) {
      const key = path + "\u0000" + name;
      if (this.cache.has(key)) return this.cache.get(key);
      const br = this.branch(path), st = this.sortedStates(br);
      const rows = await this._readEntries(st.map((s) => br.states.get(s).get(name) || null));
      let ncol = 0;
      for (const r of rows) if (r instanceof Float64Array) ncol = Math.max(ncol, r.length);
      if (!ncol) throw new BinoutError(`'${name}' has no numeric data in ${path}`);
      const data = new Float64Array(rows.length * ncol).fill(NaN);
      rows.forEach((r, i) => { if (r instanceof Float64Array) data.set(r, i * ncol); });
      const out = { nrow: rows.length, ncol, data };
      this.cache.set(key, out);
      return out;
    }

    async column(path, name, col) {
      const a = await this.read(path, name), y = new Float64Array(a.nrow);
      for (let i = 0; i < a.nrow; i++) y[i] = a.data[i * a.ncol + col];
      return y;
    }

    async time(path) { return this.column(path, "time", 0); }

    async ids(path) {
      const br = this.branch(path);
      for (const nm of ["ids", "id"]) if (br.metadata.has(nm)) {
        const v = await this.metadata(path, nm);
        if (v instanceof Float64Array) return v;
      }
      const st = this.sortedStates(br);
      if (st.length) {
        const first = br.states.get(st[0]);
        for (const nm of ["ids", "id"]) if (first.has(nm)) return (await this._readEntries([first.get(nm)]))[0];
      }
      return null;
    }

    async entityNames(path) {
      const br = this.branch(path);
      if (!br.metadata.has("legend") || !br.metadata.has("legend_ids")) return new Map();
      const ids = await this.metadata(path, "legend_ids");
      const e = br.metadata.get("legend");
      const raw = dec.decode(await sliceBuf(this.files[e.file], e.offset, e.offset + e.nbytes));
      const out = new Map();
      if (!ids || !ids.length) return out;
      const w = Math.floor(raw.length / ids.length);
      ids.forEach((id, k) => out.set(id, raw.slice(k * w, (k + 1) * w).trim()));
      return out;
    }

    async columnLabels(path, name) {
      const { ncol } = await this.read(path, name);
      const ids = await this.ids(path);
      if (!ids || !ids.length) return Array.from({ length: ncol }, (_, i) => String(i + 1));
      if (ncol === ids.length) return Array.from(ids, String);
      if (ncol % ids.length === 0) {
        const nip = ncol / ids.length, out = [];
        for (const id of ids) for (let k = 0; k < nip; k++) out.push(`${id} ip${k + 1}`);
        return out;
      }
      const lab = Array.from(ids, String);
      for (let k = lab.length; k < ncol; k++) lab.push(`col${k + 1}`);
      return lab.slice(0, ncol);
    }
  }

  // ================================================================ Curves
  // Values are SI. xdim/ydim = [M, L, T] exponents (null = unknown units).
  // xq/yq = quantity names ("Force", "Energy"...). t = time per point (kept through
  // cross-plots so the curve can be coloured by time). axis = "y" | "y2".
  const U = (typeof BVUnits !== "undefined") ? BVUnits : require("./units.js");
  let uidCounter = 0;
  class Curve {
    constructor(x, y, o = {}) {
      x = Float64Array.from(x); y = Float64Array.from(y);
      if (x.length !== y.length) throw new Error(`x and y differ in length (${x.length} vs ${y.length})`);
      let t = o.t ? Float64Array.from(o.t) : null;
      if (t && t.length !== x.length) t = null;
      let n = 0;
      for (let i = 0; i < x.length; i++) if (Number.isFinite(x[i]) && Number.isFinite(y[i])) n++;
      if (n !== x.length) {
        const xx = new Float64Array(n), yy = new Float64Array(n), tt = t ? new Float64Array(n) : null;
        let k = 0;
        for (let i = 0; i < x.length; i++) if (Number.isFinite(x[i]) && Number.isFinite(y[i])) { xx[k] = x[i]; yy[k] = y[i]; if (tt) tt[k] = t[i]; k++; }
        x = xx; y = yy; t = tt;
      }
      this.x = x; this.y = y; this.t = t;
      this.name = o.name ?? "curve";
      this.xdim = o.xdim === undefined ? U.D.time : o.xdim;
      this.ydim = o.ydim ?? null;
      this.xq = o.xq ?? U.quantity(this.xdim);
      this.yq = o.yq ?? U.quantity(this.ydim);
      this.source = o.source ?? "";
      this.history = o.history ?? [];
      this.axis = o.axis ?? null;
      this.uid = ++uidCounter;
    }
    get length() { return this.x.length; }
    /** New curve from an operation. keepT: carry the time array (same points). */
    derive(x, y, op, o = {}) {
      return new Curve(x, y, {
        name: o.name ?? `${op}(${this.name})`, source: this.source, history: [...this.history, op],
        xdim: o.xdim === undefined ? this.xdim : o.xdim, ydim: o.ydim === undefined ? this.ydim : o.ydim,
        xq: o.xq ?? (o.xdim === undefined ? this.xq : undefined), yq: o.yq ?? (o.ydim === undefined ? this.yq : undefined),
        t: o.t === undefined ? (x.length === this.x.length ? this.t : null) : o.t,
      });
    }
  }

  // ------------------------------------------------------------ helpers
  function sortedXY(c) {
    for (let i = 1; i < c.x.length; i++) if (c.x[i] < c.x[i - 1]) {
      const ord = Array.from(c.x.keys()).sort((a, b) => c.x[a] - c.x[b]);
      return [Float64Array.from(ord, (i) => c.x[i]), Float64Array.from(ord, (i) => c.y[i])];
    }
    return [c.x, c.y];
  }
  function interpXY(x, y, xs) {
    const out = new Float64Array(xs.length), n = x.length;
    let j = 0;
    for (let i = 0; i < xs.length; i++) {
      const v = xs[i];
      if (v <= x[0]) { out[i] = y[0]; continue; }
      if (v >= x[n - 1]) { out[i] = y[n - 1]; continue; }
      if (v < x[j]) j = 0;
      while (j < n - 2 && x[j + 1] < v) j++;
      const x0 = x[j], x1 = x[j + 1];
      out[i] = x1 === x0 ? y[j] : y[j] + (y[j + 1] - y[j]) * (v - x0) / (x1 - x0);
    }
    return out;
  }
  function interp(c, xs) { const [x, y] = sortedXY(c); return interpXY(x, y, xs); }
  function commonX(curves) {
    let lo = -Infinity, hi = Infinity;
    for (const c of curves) {
      let mn = Infinity, mx = -Infinity;
      for (const v of c.x) { if (v < mn) mn = v; if (v > mx) mx = v; }
      lo = Math.max(lo, mn); hi = Math.min(hi, mx);
    }
    if (hi < lo) throw new Error("curves do not overlap in x");
    const s = new Set();
    for (const c of curves) for (const v of c.x) if (v >= lo && v <= hi) s.add(v);
    return Float64Array.from([...s].sort((a, b) => a - b));
  }
  const trapz = (y, x) => { let s = 0; for (let i = 1; i < x.length; i++) s += 0.5 * (y[i] + y[i - 1]) * (x[i] - x[i - 1]); return s; };
  const isTime = (c) => !c.xdim || U.same(c.xdim, U.D.time);

  function resample(c, dt) {
    if (!(dt > 0)) {
      const d = [];
      for (let i = 1; i < c.x.length; i++) { const v = c.x[i] - c.x[i - 1]; if (v > 0) d.push(v); }
      if (!d.length) return c;
      d.sort((a, b) => a - b);
      dt = d[Math.floor(d.length / 2)];
    }
    const n = Math.floor((c.x[c.x.length - 1] - c.x[0]) / dt + 1e-9) + 1;
    const xs = Float64Array.from({ length: n }, (_, i) => c.x[0] + dt * i);
    return c.derive(xs, interp(c, xs), `resample`, { name: c.name, t: isTime(c) ? xs : null });
  }

  // ------------------------------------------------------------ filters
  function biquadPass(x, a0, a1, a2, b1, b2) {
    const y = new Float64Array(x.length);
    y[0] = x[0]; y[1] = x[1];
    for (let i = 2; i < x.length; i++)
      y[i] = a0 * x[i] + a1 * x[i - 1] + a2 * x[i - 2] + b1 * y[i - 1] + b2 * y[i - 2];
    return y;
  }
  /** Phaseless 2-pole Butterworth run forward + backward, single-pass corner f0 [Hz]. Time is SI seconds. */
  function filt2(c, f0, label) {
    if (!isTime(c)) throw new Error("filters need time on the x axis (not a cross-plot)");
    const u = resample(c);
    if (u.length < 4) return c;
    const T = u.x[1] - u.x[0];
    if (!(f0 * T < 0.5)) throw new Error(`sampling too coarse for this filter (fs = ${(1 / T).toPrecision(3)} Hz)`);
    const wa = Math.tan(Math.PI * f0 * T);
    const den = 1 + Math.SQRT2 * wa + wa * wa;
    const a0 = wa * wa / den, a1 = 2 * a0, a2 = a0;
    const b1 = -2 * (wa * wa - 1) / den, b2 = (-1 + Math.SQRT2 * wa - wa * wa) / den;
    const y = u.y, N = y.length;
    const n = Math.min(N - 1, Math.max(10, Math.floor(0.01 / Math.max(T, 1e-12))));
    const ext = new Float64Array(N + 2 * n);
    for (let i = 0; i < n; i++) ext[i] = 2 * y[0] - y[n - i];
    ext.set(y, n);
    for (let i = 0; i < n; i++) ext[n + N + i] = 2 * y[N - 1] - y[N - 2 - i];
    let f = biquadPass(ext, a0, a1, a2, b1, b2);
    f = biquadPass(f.reverse(), a0, a1, a2, b1, b2).reverse();
    return c.derive(u.x, f.slice(n, n + N), label, { t: u.x });
  }
  /** SAE J211-1 channel frequency class (time is read from the curve's units). */
  const cfc = (c, cls = 60) => filt2(c, 2.0775 * cls, `CFC${cls}`);
  /** Phaseless Butterworth low-pass with −3 dB at fc [Hz] (4th order effective). */
  const butterworth = (c, fc) => filt2(c, fc / 0.80225, `LP${fc}Hz`);
  function movingAverage(c, w = 5) {
    w = Math.max(1, Math.round(w));
    const pad = Math.floor(w / 2), N = c.y.length, y = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      let s = 0;
      for (let k = i - pad; k < i - pad + w; k++) s += c.y[Math.min(N - 1, Math.max(0, k))];
      y[i] = s / w;
    }
    return c.derive(c.x, y, `avg${w}`);
  }

  // ------------------------------------------------------ calculus etc.
  function differentiate(c) {
    const N = c.x.length, y = new Float64Array(N), x = c.x, v = c.y;
    const o = { ydim: U.sub(c.ydim, c.xdim) };
    if (N < 2) return c.derive(x, y, "d/dx", o);
    y[0] = (v[1] - v[0]) / (x[1] - x[0]);
    y[N - 1] = (v[N - 1] - v[N - 2]) / (x[N - 1] - x[N - 2]);
    for (let i = 1; i < N - 1; i++) {
      const h1 = x[i] - x[i - 1], h2 = x[i + 1] - x[i];
      y[i] = (h1 * h1 * v[i + 1] - h2 * h2 * v[i - 1] + (h2 * h2 - h1 * h1) * v[i]) / (h1 * h2 * (h1 + h2));
    }
    return c.derive(x, y, "d/dx", o);
  }
  function integrate(c, init = 0) {
    const y = new Float64Array(c.x.length); y[0] = init;
    for (let i = 1; i < y.length; i++) y[i] = y[i - 1] + 0.5 * (c.y[i] + c.y[i - 1]) * (c.x[i] - c.x[i - 1]);
    return c.derive(c.x, y, "∫dx", { ydim: U.add(c.ydim, c.xdim) });
  }
  const mapY = (c, f, op) => c.derive(c.x, c.y.map(f), op);
  const scale = (c, sx = 1, sy = 1) => c.derive(c.x.map((v) => v * sx), c.y.map((v) => v * sy), `scale[${sx},${sy}]`);
  const offset = (c, dx = 0, dy = 0) => c.derive(c.x.map((v) => v + dx), c.y.map((v) => v + dy), `offset`);
  const zeroStart = (c) => { const y0 = c.y[0]; return mapY(c, (v) => v - y0, "zero"); };
  const absolute = (c) => mapY(c, Math.abs, "abs");
  const negate = (c) => mapY(c, (v) => -v, "neg");
  function clip(c, a, b) {
    const xs = [], ys = [], ts = [];
    for (let i = 0; i < c.x.length; i++) if (c.x[i] >= a && c.x[i] <= b) { xs.push(c.x[i]); ys.push(c.y[i]); if (c.t) ts.push(c.t[i]); }
    return c.derive(xs, ys, "clip", { t: c.t ? ts : null });
  }

  // --------------------------------------------------- multi-curve ops
  function combine(curves, op) {
    const xs = commonX(curves), Y = curves.map((c) => interp(c, xs)), y = new Float64Array(xs.length);
    for (let i = 0; i < xs.length; i++) {
      const v = Y.map((r) => r[i]);
      switch (op) {
        case "add": y[i] = v.reduce((a, b) => a + b, 0); break;
        case "sub": y[i] = v[0] - v.slice(1).reduce((a, b) => a + b, 0); break;
        case "mul": y[i] = v.reduce((a, b) => a * b, 1); break;
        case "div": y[i] = v[0] / v.slice(1).reduce((a, b) => a * b, 1); break;
        case "resultant": y[i] = Math.sqrt(v.reduce((a, b) => a + b * b, 0)); break;
        case "average": y[i] = v.reduce((a, b) => a + b, 0) / v.length; break;
        case "max": y[i] = Math.max(...v); break;
        case "min": y[i] = Math.min(...v); break;
        default: throw new Error(op);
      }
    }
    let ydim = curves[0].ydim, yq = curves[0].yq;
    if (op === "mul") { ydim = curves.slice(1).reduce((d, c) => U.add(d, c.ydim), ydim); yq = undefined; }
    if (op === "div") { ydim = curves.slice(1).reduce((d, c) => U.sub(d, c.ydim), ydim); yq = undefined; }
    const names = curves.length <= 3 ? curves.map((c) => c.name).join(", ") : `${curves.length} curves`;
    return new Curve(xs, y, { name: `${op}(${names})`, xdim: curves[0].xdim, xq: curves[0].xq, ydim, yq,
      history: [op], t: isTime(curves[0]) ? xs : null });
  }
  /** cx's values on x, cy's values on y, matched on common time; keeps time for colouring. */
  function crossplot(cx, cy) {
    const ts = commonX([cx, cy]);
    return new Curve(interp(cx, ts), interp(cy, ts), { name: `${cy.name} vs ${cx.name}`,
      xdim: cx.ydim, ydim: cy.ydim, xq: cx.yq, yq: cy.yq, history: ["crossplot"], t: ts });
  }

  // ------------------------------------------------------------ metrics
  function stats(c) {
    let iMax = 0, iMin = 0, xmn = Infinity, xmx = -Infinity;
    for (let i = 0; i < c.y.length; i++) {
      if (c.y[i] > c.y[iMax]) iMax = i;
      if (c.y[i] < c.y[iMin]) iMin = i;
      xmn = Math.min(xmn, c.x[i]); xmx = Math.max(xmx, c.x[i]);
    }
    const span = xmx - xmn, area = c.length > 1 ? trapz(c.y, c.x) : 0;
    const sq = c.length > 1 ? Math.abs(trapz(c.y.map((v) => v * v), c.x)) : 0;
    return {
      points: c.length, "x range": [c.x[0], c.x[c.length - 1]],
      max: [c.y[iMax], c.x[iMax]], min: [c.y[iMin], c.x[iMin]], final: c.y[c.length - 1],
      "area (∫y dx)": area, "mean (area/span)": span ? area / span : NaN, rms: span ? Math.sqrt(sq / span) : NaN,
    };
  }
  /** Loading phase = start .. max displacement (or first point reaching `stroke`). */
  function crushMetrics(c, stroke = null) {
    let iEnd = 0;
    for (let i = 1; i < c.x.length; i++) if (c.x[i] > c.x[iEnd]) iEnd = i;
    if (stroke !== null) { const h = c.x.findIndex((v) => v >= stroke); if (h >= 0) iEnd = h; }
    const x = c.x.slice(0, iEnd + 1), y = c.y.slice(0, iEnd + 1);
    const energy = x.length > 1 ? trapz(y, x) : 0, disp = x[x.length - 1] - x[0];
    const peak = Math.max(...y.map(Math.abs)), mcf = disp ? energy / disp : NaN;
    return {
      "max displacement (loading)": disp, "energy absorbed (loading)": energy,
      "net energy (whole curve)": trapz(c.y, c.x), "peak force": peak,
      "mean crush force": mcf, "crush force efficiency (MCF/peak)": peak ? mcf / peak : NaN,
    };
  }
  const valueAt = (c, x) => interp(c, [x])[0];
  // ---------------------------------------------------------------- CSV
  /** units(c) -> {x:[name, SI per unit], y:[name, SI per unit]} for the exported columns. */
  function toCSV(curves, units) {
    const n = Math.max(...curves.map((c) => c.length));
    const q = (s) => '"' + String(s).replace(/"/g, "'") + '"';
    const us = curves.map((c) => (units ? units(c) : { x: U.unitsFor(c.xdim)[0], y: U.unitsFor(c.ydim)[0] }));
    const lines = [curves.flatMap((c, k) => [q(`${c.name} ${c.xq || "x"} [${us[k].x[0]}]`), q(`${c.name} ${c.yq || "y"} [${us[k].y[0]}]`)]).join(",")];
    const fmt = (v, s) => (v === undefined ? "" : +(v / s).toPrecision(9));
    for (let i = 0; i < n; i++) lines.push(curves.flatMap((c, k) => [fmt(c.x[i], us[k].x[1]), fmt(c.y[i], us[k].y[1])]).join(","));
    return lines.join("\n") + "\n";
  }
  /** Reads x,y column pairs. A unit in brackets ("[kN]") sets dimension and converts to SI. */
  function parseUnit(h) {
    const m = /\[([^\]]+)\]\s*"?\s*$/.exec(h);
    if (!m) return { dim: null, scale: 1 };
    for (const k in U.D) for (const [nm, sc] of U.unitsFor(U.D[k])) if (nm === m[1].trim()) return { dim: U.D[k], scale: sc };
    return { dim: null, scale: 1 };
  }
  function fromCSV(text, src = "csv") {
    const rows = text.split(/\r?\n/).filter((r) => r.trim()).map((r) => r.split(","));
    let header = rows[0], body = rows.slice(1);
    if (header.every((v) => !v.trim() || Number.isFinite(+v))) { body = rows; header = header.map((_, i) => `c${i}`); }
    const out = [];
    for (let j = 0; j + 1 < header.length; j += 2) {
      const ux = parseUnit(header[j]), uy = parseUnit(header[j + 1]);
      const x = body.map((r) => (r[j] && r[j].trim() ? +r[j] * ux.scale : NaN)), y = body.map((r) => (r[j + 1] && r[j + 1].trim() ? +r[j + 1] * uy.scale : NaN));
      const name = header[j + 1].replace(/^"|"$/g, "").replace(/\s*\[[^\]]*\]\s*$/, "");
      out.push(new Curve(x, y, { name, source: src, xdim: ux.dim, ydim: uy.dim }));
    }
    return out;
  }

  // ----------------------------------------------------------- insights
  /** Automatic model checks. Returns cards {level: ok|warn|bad|info, title, value, detail, plot}.
   *  plot = {branch, comps, ids} tells the UI what to plot as evidence. */
  async function insights(b, system) {
    const cards = [], br = new Set(b.branches());
    const S = (dim) => U.toSI(system, dim);
    const col = async (path, name) => {
      try { if (!b.components(path).includes(name)) return null; return await b.column(path, name, 0); } catch { return null; }
    };
    const maxv = (a) => a.reduce((m, v) => (v > m ? v : m), -Infinity);
    const minv = (a) => a.reduce((m, v) => (v < m ? v : m), Infinity);
    const pct = (v) => `${(100 * v).toFixed(v < 0.1 ? 1 : 0)} %`;
    const lvl = (v, warn, bad) => (v >= bad ? "bad" : v >= warn ? "warn" : "ok");

    if (br.has("glstat")) {
      const g = "glstat", ke = await col(g, "kinetic_energy"), ie = await col(g, "internal_energy"),
        te = await col(g, "total_energy"), hg = await col(g, "hourglass_energy");
      // LS-DYNA calls contact energy sliding_interface_energy; Radioss (T01) contact_energy
      const siName = b.components(g).includes("sliding_interface_energy") ? "sliding_interface_energy" : "contact_energy", si = await col(g, siName);
      cards.push({ level: "info", title: "Energy balance", value: te ? `total ${fmtE(maxv(te) * S(U.D.energy))}` : "",
        detail: "Kinetic, internal, hourglass, sliding and total energy on one page.",
        plot: { branch: g, comps: ["kinetic_energy", "internal_energy", "hourglass_energy", "sliding_interface_energy", "contact_energy", "total_energy", "external_work"].filter((c) => b.components(g).includes(c)) } });
      const er = await col(g, "energy_ratio");
      if (er) {
        const v = er.filter((q) => q > 0), lo = minv(v), hi = maxv(v), dev = Math.max(Math.abs(1 - lo), Math.abs(hi - 1));
        cards.push({ level: lvl(dev, 0.05, 0.10), title: "Energy ratio", value: `${lo.toFixed(3)} – ${hi.toFixed(3)}`,
          detail: dev < 0.05 ? "Within 1 ± 5 %: energy is conserved." : "Outside 1 ± 5 %: check contacts, hourglass control and added mass.",
          plot: { branch: g, comps: ["energy_ratio"] } });
      }
      if (hg && ie) {
        const r = maxv(hg) / Math.max(maxv(ie), 1e-30);
        cards.push({ level: lvl(r, 0.05, 0.10), title: "Hourglass energy", value: `${pct(r)} of internal`,
          detail: r < 0.05 ? "Below the usual 5–10 % limit." : r < 0.10 ? "Between 5 and 10 % of internal energy: review hourglass control." : "Above 10 % of internal energy: results may be unreliable.",
          plot: { branch: g, comps: ["hourglass_energy", "internal_energy"] } });
      }
      if (si && te) {
        const neg = -Math.min(0, minv(si)), r = neg / Math.max(maxv(te), 1e-30);
        cards.push({ level: lvl(r, 0.01, 0.05), title: siName === "contact_energy" ? "Contact energy" : "Sliding interface energy", value: neg ? `min ${pct(-r)} of total` : "no negative energy",
          detail: r < 0.01 ? "Negative contact energy is negligible." : "Large negative sliding energy points to initial penetrations or contact instability.",
          plot: { branch: g, comps: [siName, "total_energy"] } });
      }
      const ts = await col(g, "time_step");
      if (ts) {
        const pos = ts.filter((q) => q > 0);
        if (pos.length > 1) {
          const t0 = pos[0], mn = minv(pos), drop = 1 - mn / t0;
          let where = "";
          const tp = await col(g, "ts_part"), te_ = await col(g, "ts_element");
          if (tp || te_) { const k = ts.indexOf(mn); where = ` (min at ${te_ ? `element ${te_[k]}` : ""}${tp ? ` part ${tp[k]}` : ""})`; }
          cards.push({ level: lvl(drop, 0.3, 0.6), title: "Time step", value: `−${pct(drop)} from start`,
            detail: `Initial ${fmtT(t0 * S(U.D.time))}, minimum ${fmtT(mn * S(U.D.time))}${where}.`, plot: { branch: g, comps: ["time_step"] } });
        }
      }
      const pm = (await col(g, "percentage_increase")) || (await col(g, "added_mass_percentage")), am = await col(g, "added_mass");
      if (pm && maxv(pm) > 0) {
        const v = maxv(pm) / 100;
        cards.push({ level: lvl(v, 0.01, 0.05), title: "Mass scaling", value: `+${pct(v)} mass`, detail: "Added mass from selective/conventional mass scaling.", plot: { branch: g, comps: [b.components(g).includes("percentage_increase") ? "percentage_increase" : "added_mass_percentage"] } });
      } else if (am && maxv(am) > 0) {
        cards.push({ level: "warn", title: "Mass scaling", value: `${(maxv(am) * S(U.D.mass)).toPrecision(3)} kg added`, detail: "Added mass reported by glstat.", plot: { branch: g, comps: ["added_mass"] } });
      }
      const eie = await col(g, "eroded_internal_energy"), eke = await col(g, "eroded_kinetic_energy");
      const er2 = (eie ? maxv(eie) : 0) + (eke ? maxv(eke) : 0);
      if (er2 > 0) cards.push({ level: "info", title: "Element erosion", value: `${fmtE(er2 * S(U.D.energy))} eroded`,
        detail: "Energy removed with deleted elements.", plot: { branch: g, comps: ["eroded_internal_energy", "eroded_kinetic_energy"].filter((c) => b.components(g).includes(c)) } });
    }

    if (br.has("matsum") && b.components("matsum").includes("internal_energy")) {
      const A = await b.read("matsum", "internal_energy"), labels = await b.columnLabels("matsum", "internal_energy"), names = await b.entityNames("matsum");
      const peaks = labels.map((lab, j) => { let m = -Infinity; for (let i = 0; i < A.nrow; i++) m = Math.max(m, A.data[i * A.ncol + j]); return [lab, m]; })
        .filter(([, m]) => Number.isFinite(m)).sort((a, c) => c[1] - a[1]);
      const tot = peaks.reduce((s, [, m]) => s + Math.max(0, m), 0);
      if (peaks.length && tot > 0) {
        const top = peaks.slice(0, 3);
        cards.push({ level: "info", title: "Energy absorbers", value: `part ${top[0][0]}: ${pct(top[0][1] / tot)}`,
          detail: "Peak internal energy by part: " + top.map(([lab, m]) => `${lab}${names.get(+lab) ? ` (${names.get(+lab)})` : ""} ${fmtE(m * S(U.D.energy))}`).join(", "),
          plot: { branch: "matsum", comps: ["internal_energy"], ids: top.map(([lab]) => lab) } });
      }
    }

    for (const path of ["rcforc", "sleout", "interface", "rwall"]) {
      if (!br.has(path)) continue;
      const comps = b.components(path);
      const fx = comps.includes("x_force") ? "x_force" : null;
      if (path !== "sleout" && fx) {
        const X = await b.read(path, "x_force"), Y = await b.read(path, "y_force"), Z = await b.read(path, "z_force"), labels = await b.columnLabels(path, "x_force");
        let best = [null, 0];
        for (let j = 0; j < X.ncol; j++) for (let i = 0; i < X.nrow; i++) {
          const k = i * X.ncol + j, r = Math.hypot(X.data[k] || 0, Y.data[k] || 0, Z.data[k] || 0);
          if (r > best[1]) best = [labels[j], r];
        }
        if (best[0]) cards.push({ level: "info", title: path === "rwall" ? "Peak rigid-wall force" : "Peak contact force", value: fmtF(best[1] * S(U.D.force)),
          detail: `Largest resultant ${path === "rwall" ? "rigid-wall" : "contact"} force, ${path === "rwall" ? "wall" : "interface"} ${best[0]}.`, plot: { branch: path, comps: ["x_force", "y_force", "z_force"], ids: [best[0]] } });
      }
    }
    return cards;
  }
  const fmtE = (j) => (Math.abs(j) >= 1e3 ? `${(j / 1e3).toPrecision(3)} kJ` : `${j.toPrecision(3)} J`);
  const fmtF = (n) => (Math.abs(n) >= 1e3 ? `${(n / 1e3).toPrecision(3)} kN` : `${n.toPrecision(3)} N`);
  const fmtT = (s) => (s >= 1e-3 ? `${(s * 1e3).toPrecision(3)} ms` : `${(s * 1e6).toPrecision(3)} µs`);

  return { Binout, BinoutError, Curve, resample, cfc, butterworth, movingAverage, differentiate, integrate,
    scale, offset, zeroStart, absolute, negate, clip, combine, crossplot, stats, crushMetrics,
    valueAt, interp, toCSV, fromCSV, trapz, insights, U };
})();
if (typeof module !== "undefined") module.exports = BV;
