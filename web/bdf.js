/* BinView reader for Nastran / OptiStruct input decks (.bdf, .dat, .nas, .fem, .blk, .inc), no dependencies.
 *
 * Reads the mesh for an OP2 that carries no geometry: grids and coordinate systems, elements, rigid elements and
 * property types, plus part names written by pre-processors as comments (HyperMesh $HMNAME, ANSA
 * $ANSA_NAME_COMMENT, Femap "$ Femap Property"). INCLUDE files are taken from the files opened with the deck.
 * Small-field, large-field (CARD*) and free-field (comma) formats, tabs, continuation lines and Nastran's short
 * real format (1.-3 = 1e-3) are handled. Output matches BVOP2's geometry structure.
 */
const BVBDF = (() => {
  "use strict";
  const isDeckName = (n) => /\.(bdf|dat|nas|fem|blk|inc|bulk|nastran|pch)$/i.test(n);

  /** Nastran number: 1.5, -2., 1.-3, 2.5+4, 1.0D-3, 7 */
  function num(s) {
    if (s === undefined) return NaN;
    s = s.trim(); if (!s) return NaN;
    let v = Number(s.replace(/[dD]/, "e"));
    if (Number.isFinite(v)) return v;
    const m = /^([+-]?(?:\d+\.?\d*|\.\d+))([+-]\d+)$/.exec(s);
    return m ? Number(`${m[1]}e${m[2]}`) : NaN;
  }
  const int = (s) => { const v = num(s); return Number.isInteger(v) ? v : NaN; };

  /** tabs to the next multiple of 8 columns, as Nastran reads them */
  function expandTabs(t) { let o = ""; for (const c of t) o += c === "\t" ? " ".repeat(8 - (o.length % 8)) : c; return o; }

  /** cards of one text: yields {name, f: [field1, …]} with continuations joined */
  function* cards(text, onComment) {
    const lines = text.split(/\r?\n/);
    // a file with BEGIN BULK starts with executive and case control; a file without it is bulk data only
    let cur = null, bulk = !/^\s*BEGIN\s+BULK/im.test(text);
    const flush = function* () { if (cur) { yield cur; cur = null; } };
    for (let raw of lines) {
      const ci = raw.indexOf("$");
      if (ci >= 0) { if (onComment) onComment(raw.slice(ci)); raw = raw.slice(0, ci); }
      if (!bulk) {
        if (/^\s*BEGIN\s+BULK/i.test(raw)) bulk = true;
        else if (/^\s*INCLUDE\b/i.test(raw)) { yield* flush(); yield { name: "INCLUDE", f: [raw.replace(/^\s*INCLUDE\s*/i, "")], exec: true }; }
        continue;
      }
      if (!raw.trim()) continue;
      if (/^\s*ENDDATA/i.test(raw)) { yield* flush(); break; }
      if (/^\s*INCLUDE\b/i.test(raw)) { yield* flush(); yield { name: "INCLUDE", f: [raw.replace(/^\s*INCLUDE\s*/i, "")] }; continue; }
      const line = raw.includes("\t") ? expandTabs(raw) : raw;
      const free = line.includes(",");
      const head = free ? line.split(",")[0] : line.slice(0, 8);
      const cont = /^[+*]/.test(head.trim()) || (head.trim() === "" && !free) || (free && head.trim() === "");
      let fields;
      if (free) {
        const t = line.split(",");
        fields = t.length > 10 ? t.slice(1) : t.slice(1, 9);
      } else {
        const large = cont ? head.trim().startsWith("*") : head.trim().endsWith("*");
        fields = [];
        if (large) for (let o = 8; o < 72; o += 16) fields.push(line.slice(o, o + 16));
        else for (let o = 8; o < 72; o += 8) fields.push(line.slice(o, o + 8));
      }
      if (cont && cur) { cur.f.push(...fields); continue; }
      if (cont) continue;                                  // stray continuation
      yield* flush();
      cur = { name: head.trim().replace(/\*$/, "").toUpperCase(), f: fields };
    }
    yield* flush();
  }

  const SHELLS = { CQUAD4: 4, CQUADR: 4, CQUAD8: 4, CQUAD: 4, CTRIA3: 3, CTRIAR: 3, CTRIA6: 3, CSHEAR: 4 };
  const SOLIDS = { CTETRA: 4, CPENTA: 6, CHEXA: 8, CPYRAM: 5 };
  // 1D: [node field indexes in f (f[0] is the element ID), property field index or -1 when the card has none]
  const LINES = { CBAR: [[2, 3], 1], CBEAM: [[2, 3], 1], CROD: [[2, 3], 1], CTUBE: [[2, 3], 1], CONROD: [[1, 2], -1], CBUSH: [[2, 3], 1],
    CVISC: [[2, 3], 1], CGAP: [[2, 3], 1], CBUSH1D: [[2, 3], 1], CELAS1: [[2, 4], 1], CELAS2: [[2, 4], -1], CDAMP1: [[2, 4], 1], CDAMP2: [[2, 4], -1] };
  const PROPS = new Set(["PSHELL", "PCOMP", "PCOMPG", "PCOMPP", "PSOLID", "PLSOLID", "PBAR", "PBARL", "PBEAM", "PBEAML", "PROD", "PTUBE", "PELAS", "PBUSH", "PBUSH1D", "PSHEAR", "PDAMP", "PVISC", "PGAP", "PWELD", "PFAST"]);

  /**
   * files: the deck and its INCLUDE files. Returns {grids, defs:{cord2, cord1}, elems, props, rigid, partNames, mainName, missing}
   */
  async function read(fileList) {
    const files = [...fileList], byName = new Map(files.map((f) => [f.name.toLowerCase(), f]));
    const texts = new Map();
    for (const f of files) texts.set(f, typeof f.text === "function" ? await f.text() : new TextDecoder("latin1").decode(await f.arrayBuffer()));
    // the main deck: the one with BEGIN BULK / CEND, else the one no other file includes
    const incName = (s) => s.replace(/['"]/g, "").trim().split(/[\\/]/).pop().toLowerCase();
    const included = new Set();
    for (const t of texts.values()) for (const m of t.matchAll(/^\s*INCLUDE\s*['"]?([^'"\n]+)['"]?/gim)) included.add(incName(m[1]));
    const main = files.find((f) => /BEGIN\s+BULK|^\s*CEND/im.test(texts.get(f))) || files.find((f) => !included.has(f.name.toLowerCase())) || files[0];

    const out = { grids: new Map(), defs: { cord2: [], cord1: [] }, elems: [], props: new Map(), rigid: [], partNames: new Map(), mainName: main.name, missing: [] };
    let grdset = { cp: 0, cd: 0 };
    const seen = new Set();
    let pendingName = null;                              // Patran: "$ Elements and Element Properties for region : name"
    const onComment = (c) => {
      let m;
      if ((m = /^\$\s*Elements and Element Properties for region\s*:\s*(.+?)\s*$/i.exec(c))) { pendingName = m[1]; return; }
      if ((m = /^\$HMNAME\s+(?:PROP|PROPERTY|COMP)\S*\s+(\d+)\s*"([^"]*)"/i.exec(c))) { if (/PROP/i.test(c)) out.partNames.set(+m[1], m[2].trim()); }
      else if ((m = /^\$ANSA_NAME_COMMENT;(\d+);(P\w+);([^;]*)/i.exec(c))) out.partNames.set(+m[1], m[3].trim());
      else if ((m = /^\$\s*Femap\s+(?:with NX Nastran\s+)?Property\s+(\d+)\s*:\s*(.+)$/i.exec(c))) out.partNames.set(+m[1], m[2].trim());
    };
    const visit = (f) => {
      if (seen.has(f)) return; seen.add(f);
      for (const c of cards(texts.get(f), onComment)) {
        const F = c.f, n = c.name;
        if (n === "INCLUDE") {
          const target = byName.get(incName(F[0] || ""));
          if (target) visit(target); else out.missing.push(incName(F[0] || ""));
          continue;
        }
        if (n === "GRID") {
          const nid = int(F[0]); if (!Number.isFinite(nid)) continue;
          const cp = F[1] && F[1].trim() ? int(F[1]) : grdset.cp, cd = F[5] && F[5].trim() ? int(F[5]) : grdset.cd;
          out.grids.set(nid, { cp: cp || 0, x: [num(F[2]) || 0, num(F[3]) || 0, num(F[4]) || 0], cd: cd || 0 });
        } else if (n === "GRDSET") grdset = { cp: int(F[1]) || 0, cd: int(F[5]) || 0 };
        else if (/^CORD2[RCS]$/.test(n)) {
          const v = (i) => num(F[i]) || 0;
          out.defs.cord2.push({ cid: int(F[0]), type: n[5], rid: int(F[1]) || 0, a: [v(2), v(3), v(4)], b: [v(5), v(6), v(7)], c: [v(8), v(9), v(10)] });
        } else if (/^CORD1[RCS]$/.test(n)) {
          for (let o = 0; o + 4 <= F.length; o += 4) if (Number.isFinite(int(F[o]))) out.defs.cord1.push({ cid: int(F[o]), type: n[5], g1: int(F[o + 1]), g2: int(F[o + 2]), g3: int(F[o + 3]) });
        } else if (SHELLS[n]) {
          const nodes = F.slice(2, 2 + SHELLS[n]).map(int);
          if (nodes.every(Number.isFinite)) out.elems.push({ eid: int(F[0]), pid: int(F[1]) || int(F[0]), type: n, fam: "shell", nodes });
        } else if (SOLIDS[n]) {
          const nodes = F.slice(2, 2 + SOLIDS[n]).map(int);
          if (nodes.every(Number.isFinite)) out.elems.push({ eid: int(F[0]), pid: int(F[1]), type: n, fam: "solid", nodes });
        } else if (LINES[n]) {
          const [ix, ip] = LINES[n], nodes = ix.map((i) => int(F[i]));
          if (nodes.length === 2 && nodes.every((x) => Number.isFinite(x) && x > 0)) out.elems.push({ eid: int(F[0]), pid: ip >= 0 ? int(F[ip]) : 0, type: n, fam: "beam", nodes });
        } else if (n === "RBE2") {
          const eid = int(F[0]), gn = int(F[1]), dep = [];
          for (const s of F.slice(3)) { const g = int(s); if (Number.isFinite(g) && g > 0 && !/\./.test(s)) dep.push(g); else if (s.trim() && !Number.isFinite(g)) break; }
          out.rigid.push({ eid, type: "RBE2", pairs: dep.map((g) => [gn, g]) });
        } else if (n === "RBE3") {
          const eid = int(F[0]), ref = int(F[2]), ind = [];
          let expectC = false;
          for (const s of F.slice(4)) {
            const t = s.trim(); if (!t) continue;
            if (/^(UM|ALPHA|TEMP)$/i.test(t)) break;
            if (/[.eE]/.test(t)) { expectC = true; continue; }       // weight
            if (expectC) { expectC = false; continue; }             // component numbers
            const g = int(t); if (g > 0) ind.push(g);
          }
          out.rigid.push({ eid, type: "RBE3", pairs: ind.map((g) => [ref, g]) });
        } else if (n === "PLOTEL") {
          const nodes = [int(F[1]), int(F[2])];
          if (nodes.every((x) => Number.isFinite(x) && x > 0)) out.elems.push({ eid: int(F[0]), pid: 0, type: n, fam: "beam", nodes });
        } else if (n === "RJOINT") {
          out.rigid.push({ eid: int(F[0]), type: n, pairs: [[int(F[1]), int(F[2])]] });
        } else if (n === "RBAR" || n === "RROD") {
          out.rigid.push({ eid: int(F[0]), type: n, pairs: [[int(F[1]), int(F[2])]] });
        } else if (PROPS.has(n)) {
          const pid = int(F[0]); if (Number.isFinite(pid)) out.props.set(pid, n === "PSHELL" ? { type: n, t: num(F[2]) } : { type: n });
          if (pendingName && Number.isFinite(pid) && !out.partNames.has(pid)) out.partNames.set(pid, pendingName);
          pendingName = null;
        }
      }
    };
    visit(main);
    // files opened together but not included: read them only when the deck has no INCLUDE tree (a model split into
    // files by hand); otherwise they are alternatives the deck leaves out (a commented-out INCLUDE), and are skipped
    const unused = files.filter((f) => !seen.has(f));
    if (!/^\s*INCLUDE\b/im.test(texts.get(main))) for (const f of unused) if (!included.has(f.name.toLowerCase())) visit(f);
    else out.unused = unused.map((f) => f.name);
    return out;
  }

  return { read, isDeckName, num, cards };
})();
if (typeof module !== "undefined") module.exports = BVBDF;
