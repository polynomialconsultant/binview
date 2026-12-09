"""Read a PowerPoint (.pptx/.potx) template so reports can use its look (mirrors template.js).

Extracts theme colours and fonts, slide aspect ratio, the background (colour or picture),
pictures on the slide master / first decorated layout and solid rectangles (bands), with
positions in % of the slide. Standard library only.
"""
from __future__ import annotations

import base64
import posixpath
import xml.etree.ElementTree as ET
import zipfile

A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
P = "{http://schemas.openxmlformats.org/presentationml/2006/main}"
R = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
MIME = {"png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif", "svg": "image/svg+xml", "bmp": "image/bmp"}
SCHEME = {"tx1": "dk1", "bg1": "lt1", "tx2": "dk2", "bg2": "lt2"}


def _rels(z: zipfile.ZipFile, part: str) -> dict:
    d, f = posixpath.split(part)
    path = f"{d}/_rels/{f}.rels"
    out = {}
    if path not in z.namelist():
        return out
    for r in ET.fromstring(z.read(path)):
        if r.get("TargetMode") == "External":
            continue
        out[r.get("Id")] = (r.get("Type").rsplit("/", 1)[-1], posixpath.normpath(posixpath.join(d, r.get("Target"))))
    return out


def _image(z, path):
    mime = MIME.get(path.rsplit(".", 1)[-1].lower())
    if not mime or path not in z.namelist():
        return None
    return f"data:{mime};base64,{base64.b64encode(z.read(path)).decode()}"


def _color(el):
    if el is None:
        return None
    s = el.find(f".//{A}srgbClr")
    if s is not None:
        return "#" + s.get("val")
    y = el.find(f".//{A}sysClr")
    if y is not None:
        return "#" + (y.get("lastClr") or "000000")
    return None


def _part_graphics(z, part, W, H):
    if part not in z.namelist():
        return [], None, []
    root = ET.fromstring(z.read(part))
    rels = _rels(z, part)
    bg = None
    bg_el = root.find(f".//{P}bg")
    if bg_el is not None:
        blip = bg_el.find(f".//{A}blip")
        if blip is not None and blip.get(f"{R}embed") in rels:
            bg = _image(z, rels[blip.get(f"{R}embed")][1])
        else:
            bg = _color(bg_el.find(f".//{A}solidFill"))
    pics = []
    for pic in root.iter(f"{P}pic"):
        blip, off, ext = pic.find(f".//{A}blip"), pic.find(f".//{A}off"), pic.find(f".//{A}ext")
        if blip is None or off is None or ext is None or blip.get(f"{R}embed") not in rels:
            continue
        src = _image(z, rels[blip.get(f"{R}embed")][1])
        if src:
            pics.append({"src": src, "x": 100 * int(off.get("x")) / W, "y": 100 * int(off.get("y")) / H,
                         "w": 100 * int(ext.get("cx")) / W, "h": 100 * int(ext.get("cy")) / H})
    bars = []
    for sp in root.iter(f"{P}sp"):
        if sp.find(f".//{P}ph") is not None:
            continue
        sppr = sp.find(f"{P}spPr")
        if sppr is None:
            continue
        geom, fill = sppr.find(f"{A}prstGeom"), sppr.find(f"{A}solidFill")
        off, ext = sppr.find(f".//{A}off"), sppr.find(f".//{A}ext")
        if geom is None or geom.get("prst") != "rect" or fill is None or off is None or ext is None:
            continue
        sch = fill.find(f"{A}schemeClr")
        bars.append({"color": _color(fill), "scheme": sch.get("val") if sch is not None else None,
                     "x": 100 * int(off.get("x")) / W, "y": 100 * int(off.get("y")) / H,
                     "w": 100 * int(ext.get("cx")) / W, "h": 100 * int(ext.get("cy")) / H})
    return pics, bg, bars


def parse_pptx(path: str) -> dict:
    with zipfile.ZipFile(path) as z:
        if "ppt/presentation.xml" not in z.namelist():
            raise ValueError("not a PowerPoint file (no ppt/presentation.xml)")
        pres = ET.fromstring(z.read("ppt/presentation.xml"))
        sz = pres.find(f"{P}sldSz")
        W, H = (int(sz.get("cx")), int(sz.get("cy"))) if sz is not None else (12192000, 6858000)
        prels = _rels(z, "ppt/presentation.xml")
        master = next((t for typ, t in prels.values() if typ == "slideMaster"), "ppt/slideMasters/slideMaster1.xml")
        mrels = _rels(z, master)
        theme = next((t for typ, t in mrels.values() if typ == "theme"), "ppt/theme/theme1.xml")
        colors, fonts = {}, {}
        if theme in z.namelist():
            th = ET.fromstring(z.read(theme))
            cs = th.find(f".//{A}clrScheme")
            if cs is not None:
                for c in cs:
                    colors[c.tag.replace(A, "")] = _color(c)
            fs = th.find(f".//{A}fontScheme")
            if fs is not None:
                for k, nm in (("majorFont", "major"), ("minorFont", "minor")):
                    lat = fs.find(f"{A}{k}/{A}latin")
                    if lat is not None:
                        fonts[nm] = lat.get("typeface")
        mpics, mbg, mbars = _part_graphics(z, master, W, H)
        lpics, lbg, lbars = [], None, []
        for typ, t in [r for r in mrels.values() if r[0] == "slideLayout"][:3]:
            lp, lb, lbr = _part_graphics(z, t, W, H)
            if lp or lb or lbr:
                lpics, lbg, lbars = lp, lb, lbr
                break

        def resolve(b):
            b = dict(b)
            if not b["color"] and b["scheme"]:
                b["color"] = colors.get(SCHEME.get(b["scheme"], b["scheme"]))
            return b
        bars = [b for b in (resolve(b) for b in mbars + lbars) if b["color"] and b["w"] * b["h"] < 6000]
        return {"name": path.replace("\\", "/").rsplit("/", 1)[-1], "aspect": W / H, "colors": colors, "fonts": fonts,
                "bg": lbg or mbg, "pics": mpics + lpics, "bars": bars}
