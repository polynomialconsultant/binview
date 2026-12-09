/* BinView: write a PowerPoint (.pptx) report on top of a template, with no libraries.
 *
 * The template package is copied as it is: slide size, slide masters, layouts, theme, fonts, media and
 * all other parts are written back byte-for-byte (their compressed bytes are copied, not re-encoded).
 * Only the slide list changes: the template's own example slides are removed and new slides are added,
 * each built on the template's own layouts, so titles, footers, colours and graphics come from the template.
 * Uses CompressionStream/DecompressionStream ("deflate-raw"), available in current browsers.
 */
const BVPptx = (() => {
  "use strict";
  const NS = {
    a: "http://schemas.openxmlformats.org/drawingml/2006/main",
    p: "http://schemas.openxmlformats.org/presentationml/2006/main",
    r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    pr: "http://schemas.openxmlformats.org/package/2006/relationships",
    ct: "http://schemas.openxmlformats.org/package/2006/content-types",
  };
  const RT = {
    slide: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide",
    layout: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout",
    image: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image",
    video: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/video",
    media: "http://schemas.microsoft.com/office/2007/relationships/media",
    core: "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties",
  };
  const CT_SLIDE = "application/vnd.openxmlformats-officedocument.presentationml.slide+xml";
  const CT_PRES = "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml";
  const CT_CORE = "application/vnd.openxmlformats-package.core-properties+xml";
  const MEDIA_CT = { png: "image/png", jpeg: "image/jpeg", jpg: "image/jpeg", gif: "image/gif", mp4: "video/mp4", m4v: "video/mp4", mov: "video/quicktime", webm: "video/webm", wmv: "video/x-ms-wmv" };
  const XMLDECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const enc = new TextEncoder(), dec = new TextDecoder();

  // ------------------------------------------------------------ zip read
  function readZip(buf) {
    const u8 = new Uint8Array(buf), dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error("not a zip/pptx file");
    const n = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const entries = new Map();
    for (let k = 0; k < n; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("damaged zip directory");
      const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true), time = dv.getUint16(p + 12, true), date = dv.getUint16(p + 14, true);
      const crc = dv.getUint32(p + 16, true), csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), lho = dv.getUint32(p + 42, true);
      if (csize === 0xffffffff || lho === 0xffffffff) throw new Error("zip64 templates are not supported");
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      const lnl = dv.getUint16(lho + 26, true), lxl = dv.getUint16(lho + 28, true), start = lho + 30 + lnl + lxl;
      entries.set(name, { name, flags, method, time, date, crc, csize, usize, raw: u8.subarray(start, start + csize) });
      p += 46 + nlen + xlen + clen;
    }
    return entries;
  }
  async function inflate(e) {
    if (e.method === 0) return e.raw;
    if (e.method !== 8) throw new Error(`unsupported zip method ${e.method} in ${e.name}`);
    return new Uint8Array(await new Response(new Blob([e.raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
  }

  // ----------------------------------------------------------- zip write
  const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  async function deflate(u8) {
    if (typeof CompressionStream === "undefined") return null;
    return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
  }
  function dosTime(d = new Date()) {
    return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
  }
  class ZipWriter {
    constructor() { this.parts = []; this.dir = []; this.off = 0; this.now = dosTime(); }
    /** Copy an entry from another zip exactly as stored (no re-compression). */
    raw(e, name = e.name) { this._put(name, e.method, e.crc, e.csize, e.usize, e.raw, e.time, e.date); }
    async add(name, data, compress = true) {
      const u8 = typeof data === "string" ? enc.encode(data) : data;
      let method = 0, body = u8;
      if (compress) { const z = await deflate(u8); if (z && z.length < u8.length) { method = 8; body = z; } }
      this._put(name, method, crc32(u8), body.length, u8.length, body, this.now.time, this.now.date);
    }
    _put(name, method, crc, csize, usize, body, time, date) {
      const nb = enc.encode(name), utf = /[^\x20-\x7e]/.test(name) ? 0x0800 : 0;
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, utf, true); h.setUint16(8, method, true);
      h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, crc, true); h.setUint32(18, csize, true); h.setUint32(22, usize, true);
      h.setUint16(26, nb.length, true); h.setUint16(28, 0, true);
      this.parts.push(new Uint8Array(h.buffer), nb, body);
      this.dir.push({ nb, method, crc, csize, usize, time, date, utf, off: this.off });
      this.off += 30 + nb.length + body.length;
    }
    blob() {
      const cd = [];
      let size = 0;
      for (const d of this.dir) {
        const h = new DataView(new ArrayBuffer(46));
        h.setUint32(0, 0x02014b50, true); h.setUint16(4, 20, true); h.setUint16(6, 20, true); h.setUint16(8, d.utf, true); h.setUint16(10, d.method, true);
        h.setUint16(12, d.time, true); h.setUint16(14, d.date, true); h.setUint32(16, d.crc, true); h.setUint32(20, d.csize, true); h.setUint32(24, d.usize, true);
        h.setUint16(28, d.nb.length, true); h.setUint32(42, d.off, true);
        cd.push(new Uint8Array(h.buffer), d.nb); size += 46 + d.nb.length;
      }
      const e = new DataView(new ArrayBuffer(22));
      e.setUint32(0, 0x06054b50, true); e.setUint16(8, this.dir.length, true); e.setUint16(10, this.dir.length, true);
      e.setUint32(12, size, true); e.setUint32(16, this.off, true);
      return new Blob([...this.parts, ...cd, new Uint8Array(e.buffer)], { type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" });
    }
  }

  // ------------------------------------------------------------- helpers
  const xml = (t) => new DOMParser().parseFromString(t, "application/xml");
  const ser = (d) => { const s = new XMLSerializer().serializeToString(d); return s.startsWith("<?xml") ? s : XMLDECL + s; };
  const esc = (s) => String(s ?? "").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  function resolve(base, target) {
    if (target.startsWith("/")) return target.slice(1);
    const parts = base.split("/"); parts.pop();
    for (const t of target.split("/")) { if (t === "..") parts.pop(); else if (t !== "." && t !== "") parts.push(t); }
    return parts.join("/");
  }
  function relPath(fromPart, toPart) {
    const a = fromPart.split("/"); a.pop(); const b = toPart.split("/");
    let i = 0; while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
    return [...a.slice(i).map(() => ".."), ...b.slice(i)].join("/");
  }
  const relsName = (part) => { const i = part.lastIndexOf("/"); return `${part.slice(0, i)}/_rels/${part.slice(i + 1)}.rels`; };
  function dataURLBytes(url) {
    const m = /^data:([^;,]*)(;base64)?,(.*)$/s.exec(url); if (!m) throw new Error("bad data URL");
    if (!m[2]) return { mime: m[1], bytes: enc.encode(decodeURIComponent(m[3])) };
    const bin = atob(m[3]), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return { mime: m[1], bytes: u8 };
  }
  function b64Bytes(b64) { const bin = atob(b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return u8; }
  const loadImg = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("image could not be read")); i.src = src; });
  async function canvasPNG(cv) { const b = await new Promise((r) => cv.toBlob(r, "image/png")); return new Uint8Array(await b.arrayBuffer()); }
  /** Any image data URL → {bytes, ext, w, h}; PNG/JPEG/GIF kept as is, others (SVG, WebP, BMP) converted to PNG. */
  async function imageFromURL(url) {
    const { mime, bytes } = dataURLBytes(url), img = await loadImg(url);
    const w = img.naturalWidth || 800, h = img.naturalHeight || 600;
    const ext = { "image/png": "png", "image/jpeg": "jpeg", "image/gif": "gif" }[mime];
    if (ext) return { bytes, ext, w, h };
    const k = Math.max(1, 1600 / Math.max(w, h)), cv = document.createElement("canvas");
    cv.width = Math.round(w * k); cv.height = Math.round(h * k); cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
    return { bytes: await canvasPNG(cv), ext: "png", w: cv.width, h: cv.height };
  }
  /** First frame of a video as a PNG poster (falls back to a plain frame with a play symbol). */
  async function videoPoster(url, title) {
    let w = 1280, h = 720, cv = document.createElement("canvas");
    try {
      const v = document.createElement("video"); v.muted = true; v.preload = "auto"; v.src = url;
      await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = rej; setTimeout(rej, 6000); });
      v.currentTime = Math.min(0.1, (v.duration || 1) / 2);
      await new Promise((res) => { v.onseeked = res; setTimeout(res, 3000); });
      w = v.videoWidth || w; h = v.videoHeight || h; cv.width = w; cv.height = h; cv.getContext("2d").drawImage(v, 0, 0, w, h);
    } catch {
      cv.width = w; cv.height = h; const g = cv.getContext("2d");
      g.fillStyle = "#111827"; g.fillRect(0, 0, w, h); g.fillStyle = "#fff"; g.beginPath(); g.moveTo(w / 2 - 60, h / 2 - 80); g.lineTo(w / 2 + 90, h / 2); g.lineTo(w / 2 - 60, h / 2 + 80); g.fill();
      g.font = "36px sans-serif"; g.textAlign = "center"; g.fillText(title || "Video", w / 2, h / 2 + 150);
    }
    return { bytes: await canvasPNG(cv), w, h };
  }

  // -------------------------------------------------------- template info
  async function openTemplate(buf) {
    const E = readZip(buf), cache = new Map();
    const text = async (n) => { if (!E.has(n)) return null; if (!cache.has(n)) cache.set(n, dec.decode(await inflate(E.get(n)))); return cache.get(n); };
    async function rels(part) {
      const t = await text(relsName(part)), out = [];
      if (t) for (const r of xml(t).getElementsByTagNameNS(NS.pr, "Relationship"))
        out.push({ id: r.getAttribute("Id"), type: r.getAttribute("Type"), ext: r.getAttribute("TargetMode") === "External", target: r.getAttribute("TargetMode") === "External" ? r.getAttribute("Target") : resolve(part, r.getAttribute("Target")) });
      return out;
    }
    if (!E.has("ppt/presentation.xml")) throw new Error("not a PowerPoint file (no ppt/presentation.xml)");
    const pres = xml(await text("ppt/presentation.xml"));
    const sz = pres.getElementsByTagNameNS(NS.p, "sldSz")[0];
    const W = sz ? +sz.getAttribute("cx") : 12192000, H = sz ? +sz.getAttribute("cy") : 6858000;
    const presRels = await rels("ppt/presentation.xml");
    const masterPart = presRels.find((r) => r.type.endsWith("/slideMaster"))?.target;
    if (!masterPart) throw new Error("template has no slide master");

    // placeholders of a master/layout part: [{type, idx, rect}]
    function placeholders(d) {
      const out = [];
      for (const ph of d.getElementsByTagNameNS(NS.p, "ph")) {
        const shape = ph.parentNode.parentNode.parentNode;     // p:nvPr → p:nvSpPr → p:sp
        const xf = [...shape.getElementsByTagNameNS(NS.a, "xfrm")][0];
        let rect = null;
        if (xf) { const o = xf.getElementsByTagNameNS(NS.a, "off")[0], e = xf.getElementsByTagNameNS(NS.a, "ext")[0]; if (o && e) rect = { x: +o.getAttribute("x"), y: +o.getAttribute("y"), w: +e.getAttribute("cx"), h: +e.getAttribute("cy") }; }
        out.push({ type: ph.getAttribute("type") || "obj", idx: ph.getAttribute("idx"), explicitType: ph.hasAttribute("type"), rect });
      }
      return out;
    }
    const mDoc = xml(await text(masterPart)), mPh = placeholders(mDoc);
    const masterRect = (type) => (mPh.find((q) => q.type === type) || {}).rect || null;
    const layouts = [];
    for (const r of (await rels(masterPart)).filter((q) => q.type.endsWith("/slideLayout"))) {
      const t = await text(r.target); if (!t) continue;
      const d = xml(t), root = d.documentElement;
      const name = d.getElementsByTagNameNS(NS.p, "cSld")[0]?.getAttribute("name") || "";
      const ph = placeholders(d).map((q) => ({ ...q, rect: q.rect || masterRect({ obj: "body", subTitle: "body", ctrTitle: "title" }[q.type] || q.type) }));
      layouts.push({ part: r.target, type: root.getAttribute("type") || "", name, ph });
    }
    return { E, text, rels, W, H, masterPart, presRels, layouts };
  }

  function pickLayouts(T) {
    const L = T.layouts, has = (l, ...types) => l.ph.some((q) => types.includes(q.type));
    const title = L.find((l) => l.type === "title") || L.find((l) => has(l, "ctrTitle")) || L[0];
    const content = L.find((l) => l.type === "obj") || L.find((l) => has(l, "title") && l.ph.some((q) => (q.type === "obj" || q.type === "body") && q.idx))
      || L.find((l) => l.type === "titleOnly") || L.find((l) => has(l, "title")) || L[0];
    const titleOnly = L.find((l) => l.type === "titleOnly") || content;
    return { title, content, titleOnly };
  }
  /** Content area of a layout (EMU): its body placeholder, or the space under its title. */
  function bodyRect(T, l) {
    const b = l.ph.find((q) => (q.type === "obj" || q.type === "body") && q.idx && q.rect);
    if (b) return { ...b.rect };
    const t = l.ph.find((q) => q.type === "title" && q.rect), mx = T.W * 0.05;
    const y = t ? t.rect.y + t.rect.h + T.H * 0.02 : T.H * 0.18;
    return { x: mx, y, w: T.W - 2 * mx, h: T.H * 0.9 - y };
  }

  // ---------------------------------------------------------- slide XML
  class Slide {
    constructor(layout) { this.layout = layout; this.shapes = []; this.rels = []; this.nextId = 2; this.timing = ""; }
    rel(type, target) { const id = `rId${this.rels.length + 2}`; this.rels.push({ id, type, target }); return id; }
    id() { return this.nextId++; }
    ph(type, paras, extra = "") {
      const q = this.layout.ph.find((p) => p.type === type); if (!q) return false;
      const attrs = `${q.explicitType || type !== "obj" ? ` type="${type}"` : ""}${q.idx != null ? ` idx="${q.idx}"` : ""}`;
      const id = this.id();
      this.shapes.push(`<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${type} ${id}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph${attrs}/></p:nvPr></p:nvSpPr><p:spPr/>`
        + `<p:txBody><a:bodyPr>${extra}</a:bodyPr><a:lstStyle/>${paras}</p:txBody></p:sp>`);
      return true;
    }
    textbox(r, paras, { anchor = "t", autofit = true } = {}) {
      const id = this.id();
      this.shapes.push(`<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Text ${id}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>`
        + `<p:spPr><a:xfrm><a:off x="${r.x | 0}" y="${r.y | 0}"/><a:ext cx="${r.w | 0}" cy="${r.h | 0}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>`
        + `<p:txBody><a:bodyPr wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="${anchor}">${autofit ? "<a:normAutofit/>" : ""}</a:bodyPr><a:lstStyle/>${paras}</p:txBody></p:sp>`);
    }
    picture(r, target, name, descr = "") {
      const rid = this.rel(RT.image, target), id = this.id();
      this.shapes.push(`<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${esc(name)}" descr="${esc(descr)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>`
        + `<p:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>`
        + `<p:spPr><a:xfrm><a:off x="${r.x | 0}" y="${r.y | 0}"/><a:ext cx="${r.w | 0}" cy="${r.h | 0}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`);
    }
    video(r, mediaTarget, posterTarget, name) {
      const rm = this.rel(RT.media, mediaTarget), rv = this.rel(RT.video, mediaTarget), rp = this.rel(RT.image, posterTarget), id = this.id();
      this.shapes.push(`<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${esc(name)}"><a:hlinkClick r:id="" action="ppaction://media"/></p:cNvPr><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr>`
        + `<p:nvPr><a:videoFile r:link="${rv}"/><p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}"><p14:media xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main" r:embed="${rm}"/></p:ext></p:extLst></p:nvPr></p:nvPicPr>`
        + `<p:blipFill><a:blip r:embed="${rp}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>`
        + `<p:spPr><a:xfrm><a:off x="${r.x | 0}" y="${r.y | 0}"/><a:ext cx="${r.w | 0}" cy="${r.h | 0}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`);
      this.timing = `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:video><p:cMediaNode vol="80000"><p:cTn id="2" fill="hold" display="0"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="${id}"/></p:tgtEl></p:cMediaNode></p:video></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>`;
    }
    table(r, head, rows, { widths, size = 1100 } = {}) {
      const id = this.id(), n = head.length, wsum = (widths || head.map(() => 1)).reduce((a, b) => a + b, 0);
      const cols = (widths || head.map(() => 1)).map((w) => Math.round(r.w * w / wsum));
      const rh = Math.round(Math.min(r.h / (rows.length + 1), 370840));
      const border = (tag) => `<a:${tag} w="6350"><a:solidFill><a:srgbClr val="BFC5CE"/></a:solidFill></a:${tag}>`;
      const cell = (txt, { headRow, fill, color, bold, align } = {}) => {
        const runs = (Array.isArray(txt) ? txt : [[txt]]).map(([t, c]) => t === "" ? "" : `<a:r><a:rPr lang="en-US" sz="${size}"${headRow || bold ? ' b="1"' : ""} dirty="0">${headRow ? '<a:solidFill><a:schemeClr val="bg1"/></a:solidFill>' : c ? `<a:solidFill><a:srgbClr val="${c}"/></a:solidFill>` : color ? `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>` : ""}</a:rPr><a:t>${esc(t)}</a:t></a:r>`).join("");
        return `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="${align || "l"}"/>${runs}<a:endParaRPr lang="en-US" sz="${size}" dirty="0"/></a:p></a:txBody>`
          + `<a:tcPr marL="68580" marR="68580" marT="34290" marB="34290" anchor="ctr">${border("lnL")}${border("lnR")}${border("lnT")}${border("lnB")}`
          + `${headRow ? '<a:solidFill><a:schemeClr val="accent1"/></a:solidFill>' : fill ? `<a:solidFill><a:srgbClr val="${fill}"/></a:solidFill>` : "<a:noFill/>"}</a:tcPr></a:tc>`;
      };
      const tr = (cells) => `<a:tr h="${rh}">${cells.join("")}</a:tr>`;
      const body = [tr(head.map((h, i) => cell(h, { headRow: true, align: i ? "ctr" : "l" })))]
        .concat(rows.map((row, k) => tr(row.map((v, i) => cell(v, { fill: k % 2 ? "F2F4F7" : null, align: i ? "ctr" : "l" })))));
      this.shapes.push(`<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>`
        + `<p:xfrm><a:off x="${r.x | 0}" y="${r.y | 0}"/><a:ext cx="${r.w | 0}" cy="${rh * (rows.length + 1)}"/></p:xfrm>`
        + `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"/>`
        + `<a:tblGrid>${cols.map((w) => `<a:gridCol w="${w}"/>`).join("")}</a:tblGrid>${body.join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`);
      return rh * (rows.length + 1);
    }
    xml() {
      return XMLDECL + `<p:sld xmlns:a="${NS.a}" xmlns:r="${NS.r}" xmlns:p="${NS.p}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>`
        + `<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>`
        + this.shapes.join("") + `</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>${this.timing}</p:sld>`;
    }
    relsXml(part) {
      const all = [{ id: "rId1", type: RT.layout, target: this.layout.part }, ...this.rels];
      return XMLDECL + `<Relationships xmlns="${NS.pr}">${all.map((r) => `<Relationship Id="${r.id}" Type="${r.type}" Target="${esc(relPath(part, r.target))}"/>`).join("")}</Relationships>`;
    }
  }
  const para = (text, { size, bold, color, align, bullet = false, mono = false } = {}) =>
    `<a:p><a:pPr${align ? ` algn="${align}"` : ""}${bullet ? "" : ' marL="0" indent="0"'}>${bullet ? "" : "<a:buNone/>"}</a:pPr>`
    + (text === "" ? "" : `<a:r><a:rPr lang="en-US"${size ? ` sz="${size}"` : ""}${bold ? ' b="1"' : ""} dirty="0">${color ? `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>` : ""}${mono ? '<a:latin typeface="Consolas"/><a:cs typeface="Consolas"/>' : ""}</a:rPr><a:t>${esc(text)}</a:t></a:r>`)
    + `<a:endParaRPr lang="en-US"${size ? ` sz="${size}"` : ""} dirty="0"/></a:p>`;
  const fit = (r, w, h) => { const k = Math.min(r.w / w, r.h / h), W = w * k, H = h * k; return { x: r.x + (r.w - W) / 2, y: r.y + (r.h - H) / 2, w: W, h: H }; };
  const chunk = (a, n) => { const out = []; for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n)); return out.length ? out : [[]]; };
  const LEVEL = { ok: ["✔", "22A55B"], warn: ["!", "D97706"], bad: ["✖", "DC2626"], info: ["i", "0284C7"] };

  /**
   * Build the deck.
   * d = { template: ArrayBuffer|null, templateName, project {title, subtitle, author, supplier, customer}, generated, dateISO,
   *       pages: [{title, rows}], renderPage(i, aspect) → Promise<Uint8Array PNG>, runs: [{label, system, files, cards}],
   *       notes, attachments, include {checks, notes, hideSupplierOnSlides}, runsLine }
   * → { blob, slides, size: [W, H] EMU, template }
   */
  async function build(d) {
    const T = await openTemplate(d.template || b64Bytes(DEFAULT_TEMPLATE).buffer);
    const { title: LT, content: LC } = pickLayouts(T), body = bodyRect(T, LC), W = T.W, H = T.H;
    const slides = [], media = [];   // media: {part, bytes}
    let mediaN = 0;
    const addMedia = (bytes, ext) => { const part = `ppt/media/binview_${++mediaN}.${ext}`; media.push({ part, bytes, ext }); return part; };
    const pr = d.project || {}, inc = d.include || {};
    const footer = (s) => {
      for (const q of s.layout.ph) {
        if (q.type === "sldNum") s.ph("sldNum", `<a:p><a:fld id="{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}" type="slidenum"><a:rPr lang="en-US"/><a:t>‹#›</a:t></a:fld><a:endParaRPr lang="en-US"/></a:p>`);
        else if (q.type === "ftr" && pr.title) s.ph("ftr", para(pr.title));
        else if (q.type === "dt" && d.generated) s.ph("dt", para(d.generated.replace(/\s*\(.*\)$/, "")));
      }
    };
    const content = (titleText) => {
      const s = new Slide(LC);
      if (!s.ph("title", para(titleText), "<a:normAutofit/>")) s.textbox({ x: body.x, y: H * 0.04, w: body.w, h: H * 0.12 }, para(titleText, { size: 2800, bold: true }));
      footer(s); slides.push(s); return s;
    };

    // ---- title slide
    {
      const s = new Slide(LT), main = pr.title || "LS-DYNA results";
      const sub = [pr.subtitle, pr.author ? `Prepared by ${pr.author}` : "", d.generated ? `Generated ${d.generated}` : "", d.runsLine].filter(Boolean);
      const tType = LT.ph.some((q) => q.type === "ctrTitle") ? "ctrTitle" : "title";
      if (!s.ph(tType, para(main), "<a:normAutofit/>")) s.textbox({ x: W * 0.08, y: H * 0.28, w: W * 0.84, h: H * 0.2 }, para(main, { size: 4000, bold: true, align: "ctr" }));
      const subPh = LT.ph.find((q) => q.type === "subTitle") || LT.ph.find((q) => (q.type === "body" || q.type === "obj") && q.idx);
      if (!(subPh && s.ph(subPh.type, sub.map((t) => para(t)).join(""), "<a:normAutofit/>")))
        s.textbox({ x: W * 0.08, y: H * 0.5, w: W * 0.84, h: H * 0.25 }, sub.map((t) => para(t, { size: 1800, align: "ctr" })).join(""));
      const logos = [inc.hideSupplierOnSlides ? null : pr.supplier, pr.customer].map((l) => (l && l.data ? l : null));
      if (logos.some(Boolean)) {
        const ref = (subPh && subPh.rect) || { x: W * 0.08, y: H * 0.5, w: W * 0.84, h: H * 0.25 };
        const lh = H * 0.1, below = ref.y + ref.h + H * 0.03, y = below + lh <= H * 0.93 ? below : H * 0.04;
        for (const [k, l] of logos.entries()) {
          if (!l) continue;
          const im = await imageFromURL(l.data), w = Math.min(W * 0.25, lh * im.w / im.h), h = w * im.h / im.w;
          const x = k === 0 ? ref.x : ref.x + ref.w - w;
          s.picture({ x, y: y + (lh - h) / 2, w, h }, addMedia(im.bytes, im.ext), k === 0 ? "Supplier logo" : "Customer logo", l.name || "");
        }
      }
      slides.push(s);
    }

    // ---- plot pages
    const HEAD = ["Curve", "Max", "Min", "Final", "Unit", "Processing"], WID = [3.2, 2.2, 1.2, 1.2, 0.8, 2.6];
    const rowCells = (r) => [[[" ●  ", (r.color || "#888888").replace("#", "").toUpperCase()], [r.name]], r.max, r.min, r.final, r.unit, r.ops];
    for (const [i, pg] of d.pages.entries()) {
      const rows = pg.rows || [], inline = rows.length > 0 && rows.length <= 3;
      const rh = Math.min(body.h / 8, 370840), th = inline ? rh * (rows.length + 1) + H * 0.02 : 0;
      const area = { x: body.x, y: body.y, w: body.w, h: body.h - th };
      const s = content(pg.title);
      const png = await d.renderPage(pg.index ?? i, area.w / area.h);
      s.picture(area, addMedia(png, "png"), pg.title, "Plot rendered by BinView");
      if (inline) s.table({ x: body.x, y: body.y + area.h + H * 0.02, w: body.w, h: th }, HEAD, rows.map(rowCells), { widths: WID, size: 1100 });
      else if (rows.length) {
        const parts = chunk(rows, 10);
        parts.forEach((part, k) => content(`${pg.title} – curves${parts.length > 1 ? ` (${k + 1}/${parts.length})` : ""}`).table(body, HEAD, part.map(rowCells), { widths: WID, size: 1100 }));
      }
    }

    // ---- measurements
    if (inc.notes && d.notes && d.notes.trim()) {
      const lines = d.notes.trim().split("\n"), parts = chunk(lines, 18);
      parts.forEach((part, k) => content(`Measurements${parts.length > 1 ? ` (${k + 1}/${parts.length})` : ""}`).textbox(body, part.map((t) => para(t, { size: 1200, mono: true })).join(""), { autofit: true }));
    }

    // ---- model checks
    if (inc.checks) for (const run of d.runs || []) {
      if (!run.cards || !run.cards.length) continue;
      const parts = chunk(run.cards, 9);
      parts.forEach((part, k) => content(`Model checks – ${run.label}${parts.length > 1 ? ` (${k + 1}/${parts.length})` : ""}`)
        .table(body, ["Check", "Result", "Detail"], part.map((c) => { const [sym, col] = LEVEL[c.level] || LEVEL.info; return [[[` ${sym}  `, col], [c.title]], c.value || "", c.detail || ""]; }), { widths: [2.4, 1.8, 4.2], size: 1100 }));
    }

    // ---- attachments
    for (const a of d.attachments || []) {
      const s = content(a.title || "Attachment");
      const capH = a.caption ? H * 0.06 : 0, area = { x: body.x, y: body.y, w: body.w, h: body.h - capH };
      if (a.kind === "image") {
        const im = await imageFromURL(a.data);
        s.picture(fit(area, im.w, im.h), addMedia(im.bytes, im.ext), a.title || "Image", a.name || "");
      } else if (a.kind === "video") {
        const { mime, bytes } = dataURLBytes(a.data);
        const ext = (a.name || "").split(".").pop().toLowerCase() in MEDIA_CT ? a.name.split(".").pop().toLowerCase() : mime.includes("webm") ? "webm" : "mp4";
        const poster = await videoPoster(a.data, a.title);
        s.video(fit(area, poster.w, poster.h), addMedia(bytes, ext), addMedia(poster.bytes, "png"), a.name || a.title || "Video");
      } else {
        s.textbox({ x: area.x, y: area.y + area.h * 0.3, w: area.w, h: area.h * 0.4 },
          para(`Interactive animation: ${a.title || a.name || "HTML"}`, { size: 2000, bold: true, align: "ctr" })
          + para("PowerPoint cannot play HTML content. This animation is embedded, fully interactive, in the HTML version of this report.", { size: 1400, align: "ctr", color: "6B7280" }), { anchor: "ctr" });
      }
      if (a.caption) s.textbox({ x: body.x, y: body.y + body.h - capH, w: body.w, h: capH }, para(a.caption, { size: 1200, align: "ctr", color: "4B5563" }));
    }

    // ------------------------------------------------ assemble the package
    const E = T.E, out = new ZipWriter();
    const dropped = (n) => /^ppt\/(slides|notesSlides|comments)\//.test(n);
    const slideParts = slides.map((_, i) => `ppt/slides/slide${i + 1}.xml`);

    // content types
    const ctDoc = xml(await T.text("[Content_Types].xml")), ctRoot = ctDoc.documentElement;
    for (const o of [...ctRoot.getElementsByTagNameNS(NS.ct, "Override")]) {
      const pn = o.getAttribute("PartName").slice(1);
      if (dropped(pn)) o.remove();
      else if (pn === "ppt/presentation.xml") o.setAttribute("ContentType", CT_PRES);      // a .potx becomes a .pptx
    }
    const defaults = new Set([...ctRoot.getElementsByTagNameNS(NS.ct, "Default")].map((x) => x.getAttribute("Extension").toLowerCase()));
    for (const ext of new Set(media.map((m) => m.ext))) if (!defaults.has(ext)) {
      const el = ctDoc.createElementNS(NS.ct, "Default"); el.setAttribute("Extension", ext); el.setAttribute("ContentType", MEDIA_CT[ext] || "application/octet-stream");
      ctRoot.insertBefore(el, ctRoot.firstChild);
    }
    for (const p of slideParts) { const el = ctDoc.createElementNS(NS.ct, "Override"); el.setAttribute("PartName", "/" + p); el.setAttribute("ContentType", CT_SLIDE); ctRoot.appendChild(el); }

    // presentation.xml + its rels
    const presRelDoc = xml(await T.text(relsName("ppt/presentation.xml"))), prRoot = presRelDoc.documentElement;
    for (const r of [...prRoot.getElementsByTagNameNS(NS.pr, "Relationship")]) if (r.getAttribute("Type") === RT.slide) r.remove();
    const used = new Set([...prRoot.getElementsByTagNameNS(NS.pr, "Relationship")].map((r) => r.getAttribute("Id")));
    const slideRids = slideParts.map((p, i) => {
      let id = `rIdBV${i + 1}`; while (used.has(id)) id += "x"; used.add(id);
      const el = presRelDoc.createElementNS(NS.pr, "Relationship"); el.setAttribute("Id", id); el.setAttribute("Type", RT.slide); el.setAttribute("Target", relPath("ppt/presentation.xml", p));
      prRoot.appendChild(el); return id;
    });
    const presDoc = xml(await T.text("ppt/presentation.xml")), pRoot = presDoc.documentElement;
    const child = (name) => [...pRoot.children].find((c) => c.namespaceURI === NS.p && c.localName === name);
    let lst = child("sldIdLst");
    if (!lst) { lst = presDoc.createElementNS(NS.p, "p:sldIdLst"); pRoot.insertBefore(lst, child("sldSz") || child("notesSz") || null); }
    while (lst.firstChild) lst.removeChild(lst.firstChild);
    slideRids.forEach((rid, i) => { const el = presDoc.createElementNS(NS.p, "p:sldId"); el.setAttribute("id", String(256 + i)); el.setAttributeNS(NS.r, "r:id", rid); lst.appendChild(el); });
    child("custShowLst")?.remove();                                   // custom shows point at the removed slides
    for (const ext of [...pRoot.getElementsByTagNameNS(NS.p, "ext")]) if (/521415D9-36F7-43E2-AB2F-B90AF26B5E84/i.test(ext.getAttribute("uri") || "")) ext.remove();   // sections

    // document properties
    const now = (d.dateISO || new Date().toISOString()).replace(/\.\d+Z$/, "Z");
    const core = XMLDECL + `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">`
      + `<dc:title>${esc(pr.title || "BinView report")}</dc:title><dc:subject>${esc(pr.subtitle || "")}</dc:subject><dc:creator>${esc(pr.author || "")}</dc:creator><cp:keywords>LS-DYNA; binout; BinView</cp:keywords>`
      + `<cp:lastModifiedBy>${esc(pr.author || "")}</cp:lastModifiedBy><cp:revision>1</cp:revision><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
    const rootRels = xml(await T.text("_rels/.rels")), rrRoot = rootRels.documentElement;
    const coreRel = [...rrRoot.getElementsByTagNameNS(NS.pr, "Relationship")].find((r) => r.getAttribute("Type") === RT.core);
    const corePart = coreRel ? resolve("", coreRel.getAttribute("Target").replace(/^\//, "")) : "docProps/core.xml";
    if (!coreRel) {
      const el = rootRels.createElementNS(NS.pr, "Relationship"); el.setAttribute("Id", "rIdBVcore"); el.setAttribute("Type", RT.core); el.setAttribute("Target", corePart); rrRoot.appendChild(el);
      const o = ctDoc.createElementNS(NS.ct, "Override"); o.setAttribute("PartName", "/" + corePart); o.setAttribute("ContentType", CT_CORE); ctRoot.appendChild(o);
    }
    const appPart = "docProps/app.xml";
    const app = XMLDECL + `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>BinView</Application><Slides>${slides.length}</Slides><PresentationFormat>Custom</PresentationFormat><AppVersion>16.0000</AppVersion></Properties>`;

    // which template media are still used once the example slides are gone
    const keep = [...E.keys()].filter((n) => !dropped(n));
    const referenced = new Set();
    for (const n of keep) if (n.endsWith(".rels") && n !== relsName("ppt/presentation.xml")) {
      const src = n.replace(/_rels\/([^/]+)\.rels$/, "$1");
      for (const r of xml(await T.text(n)).getElementsByTagNameNS(NS.pr, "Relationship"))
        if (r.getAttribute("TargetMode") !== "External") referenced.add(resolve(src === n ? "" : src, r.getAttribute("Target")));
    }
    const orphan = (n) => /^ppt\/(media|embeddings)\//.test(n) && !referenced.has(n);

    const replaced = new Map([
      ["[Content_Types].xml", ser(ctDoc)], ["ppt/presentation.xml", ser(presDoc)], [relsName("ppt/presentation.xml"), ser(presRelDoc)],
      ["_rels/.rels", ser(rootRels)], [corePart, core],
    ]);
    if (E.has(appPart)) replaced.set(appPart, app);
    await out.add("[Content_Types].xml", replaced.get("[Content_Types].xml"));
    let copied = 0;
    for (const n of keep) {
      if (n === "[Content_Types].xml" || orphan(n)) continue;
      if (replaced.has(n)) { await out.add(n, replaced.get(n)); replaced.delete(n); }
      else { out.raw(E.get(n)); copied++; }
    }
    for (const [n, v] of replaced) if (n !== "[Content_Types].xml") await out.add(n, v);
    for (const [i, s] of slides.entries()) { await out.add(slideParts[i], s.xml()); await out.add(relsName(slideParts[i]), s.relsXml(slideParts[i])); }
    for (const m of media) await out.add(m.part, m.bytes, false);
    return { blob: out.blob(), slides: slides.length, size: [W, H], copied, layouts: { title: LT.name, content: LC.name } };
  }

  const DEFAULT_TEMPLATE = "/*@DEFAULT_PPTX@*/";
  return { build, readZip, inflate, ZipWriter, crc32, openTemplate };
})();
