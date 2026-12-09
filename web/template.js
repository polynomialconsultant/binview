/* BinView: read a PowerPoint (.pptx) template so reports can use its look.
 * Extracts theme colours, theme fonts, slide size, the master background picture and
 * the pictures placed on the slide master/first layout (logos, bands), with positions.
 * Uses the browser's DecompressionStream; no libraries.
 */
const BVTemplate = (() => {
  "use strict";

  // ---------------------------------------------------------------- zip
  async function unzip(buf) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error("not a zip/pptx file");
    const n = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const files = new Map(), dec = new TextDecoder();
    for (let k = 0; k < n; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const lho = dv.getUint32(p + 42, true), name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      files.set(name, { method, csize, lho });
      p += 46 + nlen + xlen + clen;
    }
    async function read(name) {
      const f = files.get(name); if (!f) return null;
      const lnl = dv.getUint16(f.lho + 26, true), lxl = dv.getUint16(f.lho + 28, true);
      const data = u8.subarray(f.lho + 30 + lnl + lxl, f.lho + 30 + lnl + lxl + f.csize);
      if (f.method === 0) return data.slice();
      if (f.method !== 8) throw new Error(`unsupported zip method ${f.method}`);
      const ds = new DecompressionStream("deflate-raw");
      return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(ds)).arrayBuffer());
    }
    return { names: [...files.keys()], read, text: async (n) => { const b = await read(n); return b ? new TextDecoder().decode(b) : null; } };
  }

  // ---------------------------------------------------------------- pptx
  const NS = { a: "http://schemas.openxmlformats.org/drawingml/2006/main", p: "http://schemas.openxmlformats.org/presentationml/2006/main",
    r: "http://schemas.openxmlformats.org/officeDocument/2006/relationships" };
  const xml = (t) => new DOMParser().parseFromString(t, "application/xml");
  const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", svg: "image/svg+xml", bmp: "image/bmp", emf: "", wmf: "" };

  function b64(u8) {
    let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function resolve(base, target) {
    const parts = base.split("/"); parts.pop();
    for (const t of target.split("/")) { if (t === "..") parts.pop(); else if (t !== ".") parts.push(t); }
    return parts.join("/");
  }
  async function rels(z, part) {
    const i = part.lastIndexOf("/"), rp = `${part.slice(0, i)}/_rels/${part.slice(i + 1)}.rels`;
    const t = await z.text(rp), out = new Map();
    if (!t) return out;
    for (const r of xml(t).getElementsByTagName("Relationship"))
      out.set(r.getAttribute("Id"), { type: r.getAttribute("Type").split("/").pop(), target: r.getAttribute("TargetMode") === "External" ? null : resolve(part, r.getAttribute("Target")) });
    return out;
  }
  async function image(z, path) {
    const ext = path.split(".").pop().toLowerCase(), mime = MIME[ext];
    if (!mime) return null;                       // EMF/WMF can't be shown in a browser
    const b = await z.read(path); return b ? `data:${mime};base64,${b64(b)}` : null;
  }
  function color(el) {
    if (!el) return null;
    const s = el.getElementsByTagNameNS(NS.a, "srgbClr")[0]; if (s) return "#" + s.getAttribute("val");
    const y = el.getElementsByTagNameNS(NS.a, "sysClr")[0]; if (y) return "#" + (y.getAttribute("lastClr") || "000000");
    return null;
  }
  /** Pictures on a master/layout part, positioned in % of the slide. */
  async function pictures(z, part, W, H) {
    const t = await z.text(part); if (!t) return { pics: [], bg: null };
    const d = xml(t), r = await rels(z, part), pics = [];
    let bg = null;
    const bgEl = d.getElementsByTagNameNS(NS.p, "bg")[0];
    if (bgEl) {
      const blip = bgEl.getElementsByTagNameNS(NS.a, "blip")[0];
      if (blip) { const rel = r.get(blip.getAttributeNS(NS.r, "embed")); if (rel && rel.target) bg = await image(z, rel.target); }
      else { const c = color(bgEl.getElementsByTagNameNS(NS.a, "solidFill")[0]); if (c) bg = c; }
    }
    for (const pic of d.getElementsByTagNameNS(NS.p, "pic")) {
      const blip = pic.getElementsByTagNameNS(NS.a, "blip")[0], off = pic.getElementsByTagNameNS(NS.a, "off")[0], ext = pic.getElementsByTagNameNS(NS.a, "ext")[0];
      if (!blip || !off || !ext) continue;
      const rel = r.get(blip.getAttributeNS(NS.r, "embed")); if (!rel || !rel.target) continue;
      const src = await image(z, rel.target); if (!src) continue;
      pics.push({ src, x: 100 * +off.getAttribute("x") / W, y: 100 * +off.getAttribute("y") / H, w: 100 * +ext.getAttribute("cx") / W, h: 100 * +ext.getAttribute("cy") / H });
    }
    // solid-filled rectangles (title bands, footer bars) are common in corporate masters
    const bars = [];
    for (const sp of d.getElementsByTagNameNS(NS.p, "sp")) {
      if (sp.getElementsByTagNameNS(NS.p, "ph").length) continue;          // placeholders, not decoration
      const spPr = sp.getElementsByTagNameNS(NS.p, "spPr")[0]; if (!spPr) continue;
      const geom = spPr.getElementsByTagNameNS(NS.a, "prstGeom")[0];
      const fill = [...spPr.children].find((c) => c.localName === "solidFill");
      const off = spPr.getElementsByTagNameNS(NS.a, "off")[0], ext = spPr.getElementsByTagNameNS(NS.a, "ext")[0];
      if (!geom || geom.getAttribute("prst") !== "rect" || !fill || !off || !ext) continue;
      const c = color(fill), sch = fill.getElementsByTagNameNS(NS.a, "schemeClr")[0];
      bars.push({ color: c, scheme: sch ? sch.getAttribute("val") : null,
        x: 100 * +off.getAttribute("x") / W, y: 100 * +off.getAttribute("y") / H, w: 100 * +ext.getAttribute("cx") / W, h: 100 * +ext.getAttribute("cy") / H });
    }
    return { pics, bg, bars };
  }

  async function parsePPTX(file) {
    const z = await unzip(await file.arrayBuffer());
    if (!z.names.includes("ppt/presentation.xml")) throw new Error("not a PowerPoint file (no ppt/presentation.xml)");
    const pres = xml(await z.text("ppt/presentation.xml"));
    const sz = pres.getElementsByTagNameNS(NS.p, "sldSz")[0];
    const W = sz ? +sz.getAttribute("cx") : 12192000, H = sz ? +sz.getAttribute("cy") : 6858000;
    const presRels = await rels(z, "ppt/presentation.xml");
    const masterPart = [...presRels.values()].find((r) => r.type === "slideMaster")?.target || "ppt/slideMasters/slideMaster1.xml";
    const mRels = await rels(z, masterPart);
    const themePart = [...mRels.values()].find((r) => r.type === "theme")?.target || "ppt/theme/theme1.xml";
    const colors = {}, fonts = {};
    const th = await z.text(themePart);
    if (th) {
      const d = xml(th), cs = d.getElementsByTagNameNS(NS.a, "clrScheme")[0];
      if (cs) for (const c of cs.children) colors[c.localName] = color(c);
      const fs = d.getElementsByTagNameNS(NS.a, "fontScheme")[0];
      if (fs) for (const k of ["majorFont", "minorFont"]) {
        const f = fs.getElementsByTagNameNS(NS.a, k)[0], lat = f && f.getElementsByTagNameNS(NS.a, "latin")[0];
        if (lat) fonts[k === "majorFont" ? "major" : "minor"] = lat.getAttribute("typeface");
      }
    }
    const master = await pictures(z, masterPart, W, H);
    // the title+content layout usually carries extra decoration; take the first layout that has pictures
    let layout = { pics: [], bg: null, bars: [] };
    for (const r of [...mRels.values()].filter((q) => q.type === "slideLayout").slice(0, 3)) {
      const l = await pictures(z, r.target, W, H);
      if (l.pics.length || l.bg || l.bars.length) { layout = l; break; }
    }
    const resolveBar = (b) => ({ ...b, color: b.color || (b.scheme && colors[{ tx1: "dk1", bg1: "lt1", tx2: "dk2", bg2: "lt2" }[b.scheme] || b.scheme]) || null });
    return {
      name: file.name, aspect: W / H, colors, fonts,
      bg: layout.bg || master.bg,
      pics: [...master.pics, ...layout.pics],
      bars: [...master.bars, ...layout.bars].map(resolveBar).filter((b) => b.color && b.w * b.h < 6000),
    };
  }

  return { unzip, parsePPTX };
})();
