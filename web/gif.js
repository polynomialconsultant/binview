/* BinView – animated GIF writer (no dependencies).
 * BVGif.encode(frames, { delay }) → Uint8Array
 *   frames: [{ data: Uint8ClampedArray RGBA, width, height }] (all the same size)
 *   delay: hundredths of a second per frame; loops forever.
 * One global palette of up to 256 colours, chosen from a 15-bit histogram of all frames: fringe plots have few
 * distinct colours, so this keeps the bands exact and the gradients close. */
const BVGif = (() => {
  function palette(frames) {
    const hist = new Uint32Array(32768), sum = new Float64Array(32768 * 3);
    for (const f of frames) {
      const d = f.data, step = d.length > 4e6 ? 8 : 4;          // sample large frames
      for (let i = 0; i < d.length; i += step) {
        const k = ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);
        hist[k]++; sum[3 * k] += d[i]; sum[3 * k + 1] += d[i + 1]; sum[3 * k + 2] += d[i + 2];
      }
    }
    const used = []; for (let k = 0; k < 32768; k++) if (hist[k]) used.push(k);
    // median cut over the used colours, weighted by pixel count
    const ch = (k, c) => (k >> (10 - 5 * c)) & 31;
    const box = (ks) => {
      const lo = [31, 31, 31], hi = [0, 0, 0]; let n = 0;
      for (const k of ks) { n += hist[k]; for (let c = 0; c < 3; c++) { const v = ch(k, c); if (v < lo[c]) lo[c] = v; if (v > hi[c]) hi[c] = v; } }
      const span = hi.map((h, c) => h - lo[c]), c = span.indexOf(Math.max(...span));
      return { ks, n, c, score: ks.length > 1 ? n * (span[c] + 1) : -1 };
    };
    const boxes = [box(used)];
    while (boxes.length < 256) {
      let bi = 0; for (let i = 1; i < boxes.length; i++) if (boxes[i].score > boxes[bi].score) bi = i;
      const b = boxes[bi]; if (b.score < 0) break;
      b.ks.sort((x, y) => ch(x, b.c) - ch(y, b.c));
      let acc = 0, cut = 1; for (let i = 0; i < b.ks.length - 1; i++) { acc += hist[b.ks[i]]; if (acc >= b.n / 2) { cut = i + 1; break; } cut = i + 1; }
      boxes.splice(bi, 1, box(b.ks.slice(0, cut)), box(b.ks.slice(cut)));
    }
    const pal = new Uint8Array(256 * 3), top = [];
    boxes.forEach((b, i) => {
      const s = [0, 0, 0]; for (const k of b.ks) for (let c = 0; c < 3; c++) s[c] += sum[3 * k + c];
      for (let c = 0; c < 3; c++) pal[3 * i + c] = Math.round(s[c] / b.n);
      top.push(i);
    });
    // every 15-bit colour → nearest palette entry (computed on first use)
    const map = new Int16Array(32768).fill(-1), n = top.length;
    const index = (k) => {
      let m = map[k]; if (m >= 0) return m;
      const r = ((k >> 10) & 31) * 8 + 4, g = ((k >> 5) & 31) * 8 + 4, b = (k & 31) * 8 + 4;
      let best = 0, bd = Infinity;
      for (let i = 0; i < n; i++) { const dr = pal[3 * i] - r, dg = pal[3 * i + 1] - g, db = pal[3 * i + 2] - b, dd = 2 * dr * dr + 4 * dg * dg + 3 * db * db; if (dd < bd) { bd = dd; best = i; } }
      return (map[k] = best);
    };
    return { pal, index };
  }

  /** GIF LZW, 8-bit minimum code size */
  function lzw(px, out) {
    const MIN = 8, CLEAR = 256, EOI = 257;
    let size = MIN + 1, next = EOI + 1, cur = 0, nbits = 0;
    const bytes = [], dict = new Map();
    const emit = (code) => { cur |= code << nbits; nbits += size; while (nbits >= 8) { bytes.push(cur & 255); cur >>>= 8; nbits -= 8; } };
    emit(CLEAR);
    let w = px[0];
    for (let i = 1; i < px.length; i++) {
      const k = px[i], key = (w << 8) | k, hit = dict.get(key);
      if (hit !== undefined) { w = hit; continue; }
      emit(w);
      if (next < 4096) { dict.set(key, next++); if (next > (1 << size) && size < 12) size++; }
      else { emit(CLEAR); dict.clear(); size = MIN + 1; next = EOI + 1; }
      w = k;
    }
    emit(w); emit(EOI);
    if (nbits > 0) bytes.push(cur & 255);
    out.push(MIN);
    for (let i = 0; i < bytes.length; i += 255) { const blk = bytes.slice(i, i + 255); out.push(blk.length, ...blk); }
    out.push(0);
  }

  function encode(frames, { delay = 10 } = {}) {
    if (!frames.length) throw new Error("no frames");
    const W = frames[0].width, H = frames[0].height, { pal, index } = palette(frames), out = [];
    const u16 = (v) => out.push(v & 255, (v >> 8) & 255);
    out.push(...[..."GIF89a"].map((c) => c.charCodeAt(0)));
    u16(W); u16(H); out.push(0xf7, 0, 0);                       // global colour table, 256 entries
    for (let i = 0; i < 768; i++) out.push(pal[i]);
    out.push(0x21, 0xff, 11, ...[..."NETSCAPE2.0"].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0);   // loop forever
    const px = new Uint8Array(W * H);
    for (const f of frames) {
      const d = f.data;
      for (let i = 0, p = 0; p < px.length; i += 4, p++) px[p] = index(((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3));
      out.push(0x21, 0xf9, 4, 0x04); u16(delay); out.push(0, 0);   // graphic control: keep frame, delay
      out.push(0x2c); u16(0); u16(0); u16(W); u16(H); out.push(0);
      lzw(px, out);
    }
    out.push(0x3b);
    return Uint8Array.from(out);
  }
  return { encode };
})();
if (typeof module !== "undefined") module.exports = BVGif;
