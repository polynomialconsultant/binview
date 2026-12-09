"""Build BinView's built-in 16:9 PowerPoint template (used when no template is loaded).
python-pptx's default package is 4:3; widen it to 16:9 by scaling every x/cx on the master and layouts."""
import io, re, zipfile, sys
from pptx import Presentation

prs = Presentation()
buf = io.BytesIO(); prs.save(buf)
src = zipfile.ZipFile(io.BytesIO(buf.getvalue()))
K = 12192000 / 9144000
out = io.BytesIO()
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for info in src.infolist():
        data = src.read(info.filename)
        n = info.filename
        if n == "ppt/presentation.xml":
            t = data.decode()
            t = re.sub(r'<p:sldSz[^>]*/>', '<p:sldSz cx="12192000" cy="6858000"/>', t)
            data = t.encode()
        elif re.match(r"ppt/(slideMasters|slideLayouts)/[^/]+\.xml$", n):
            t = data.decode()
            t = re.sub(r'(<a:off x=")(\d+)', lambda m: m.group(1) + str(round(int(m.group(2)) * K)), t)
            t = re.sub(r'(<a:ext cx=")(\d+)', lambda m: m.group(1) + str(round(int(m.group(2)) * K)), t)
            if "slideMaster" in n:
                # thin accent band along the bottom, drawn from the theme's accent colour
                band = ('<p:sp><p:nvSpPr><p:cNvPr id="90" name="BinView band"/><p:cNvSpPr/><p:nvPr userDrawn="1"/></p:nvSpPr>'
                        '<p:spPr><a:xfrm><a:off x="0" y="6766560"/><a:ext cx="12192000" cy="91440"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
                        '<a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>')
                t = t.replace("</p:spTree>", band + "</p:spTree>", 1)
            data = t.encode()
        elif n == "ppt/theme/theme1.xml":
            t = data.decode()
            # green accent, dark navy text 2
            t = re.sub(r'(<a:accent1>\s*<a:srgbClr val=")[0-9A-Fa-f]{6}', r'\g<1>5E8C10', t)
            t = re.sub(r'(<a:dk2>\s*<a:srgbClr val=")[0-9A-Fa-f]{6}', r'\g<1>1F2A44', t)
            data = t.encode()
        z.writestr(info.filename, data)
open(sys.argv[1], "wb").write(out.getvalue())
print(len(out.getvalue()), "bytes")
