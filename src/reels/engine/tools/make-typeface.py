"""make-typeface.py - Inter ExtraBold (OFL) -> three.js typeface JSON, with OVERLAPPING CONTOURS UNIONED (round 6).

Why: the static Inter TTF keeps overlapping sub-paths (e.g. the stem + diagonal of "4", the strokes of "W"). three extrudes
each sub-path as its own solid, so coplanar front faces overlap -> a vertical seam in the 4 and a speckled W. Fix at the geometry:
flatten each glyph, accumulate the signed winding of every contour on a 1.5 px/unit raster (nonzero rule = what TrueType means),
trace the union outline with OpenCV, simplify (0.9 unit), and write the result as outer (clockwise) + hole (counter-clockwise)
polygons. Kerning: +0.04 em after "4" (the 4-1 pair nearly touched once the extrusion bevel is added).

Usage: venv-mp/Scripts/python.exe make-typeface.py <font.ttf> <out.json>
"""
import json
import sys

import cv2
import numpy as np
from fontTools.pens.basePen import decomposeQuadraticSegment
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont

S = 1.5          # raster px per font unit
MARGIN = 12      # units
EPS = 0.9        # approxPolyDP tolerance in font units
KERN_AFTER = {"4": 0.04}   # em


def flatten(gs, name):
    pen = DecomposingRecordingPen(gs)
    gs[name].draw(pen)
    contours, cur, last = [], [], None
    for op, args in pen.value:
        if op == "moveTo":
            cur = [args[0]]
            last = args[0]
        elif op == "lineTo":
            cur.append(args[0])
            last = args[0]
        elif op == "qCurveTo":
            pts = list(args)
            if pts[-1] is None:
                pts = pts[:-1]
            for cp, end in decomposeQuadraticSegment(pts):
                for k in range(1, 13):
                    t = k / 12
                    x = (1 - t) ** 2 * last[0] + 2 * (1 - t) * t * cp[0] + t * t * end[0]
                    y = (1 - t) ** 2 * last[1] + 2 * (1 - t) * t * cp[1] + t * t * end[1]
                    cur.append((x, y))
                last = end
        elif op in ("closePath", "endPath"):
            if len(cur) > 2:
                contours.append(np.array(cur, dtype=np.float64))
            cur = []
    return contours


def area(p):
    x, y = p[:, 0], p[:, 1]
    return 0.5 * float(np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y))


def winding_mask(contours, xmin, ymin, w, h):
    """Nonzero-winding fill (ray casting to +x, signed crossings). Handles a single self-intersecting contour such as Inter's W."""
    wind = np.zeros((h, w), np.int16)
    cols = (np.arange(w) + 0.5)[None, :]
    for c in contours:
        P = np.stack([(c[:, 0] - xmin) * S, (c[:, 1] - ymin) * S], 1)
        Q = np.roll(P, -1, 0)
        for (x0, y0), (x1, y1) in zip(P, Q):
            if y0 == y1:
                continue
            up = y0 < y1
            lo, hi = (y0, y1) if up else (y1, y0)
            r0, r1 = max(int(np.ceil(lo - 0.5)), 0), min(int(np.ceil(hi - 0.5)), h)
            if r1 <= r0:
                continue
            Y = (np.arange(r0, r1) + 0.5)[:, None]
            xe = x0 + (Y - y0) / (y1 - y0) * (x1 - x0)
            wind[r0:r1, :] += ((1 if up else -1) * (cols < xe)).astype(np.int16)
    return wind != 0


def union_outline(contours):
    allp = np.concatenate(contours)
    xmin, ymin = allp.min(0) - MARGIN
    xmax, ymax = allp.max(0) + MARGIN
    w, h = int((xmax - xmin) * S) + 2, int((ymax - ymin) * S) + 2
    mask = winding_mask(contours, xmin, ymin, w, h).astype(np.uint8) * 255
    found, hier = cv2.findContours(mask, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    outers, holes = [], []
    if hier is None:
        return outers, holes
    for cnt, hh in zip(found, hier[0]):
        cnt = cv2.approxPolyDP(cnt, EPS * S, True).reshape(-1, 2).astype(np.float64)
        if len(cnt) < 3:
            continue
        pts = np.stack([xmin + (cnt[:, 0] + 0.5) / S, ymin + (cnt[:, 1] + 0.5) / S], 1)
        a = area(pts)
        is_hole = hh[3] != -1
        if (not is_hole and a > 0) or (is_hole and a < 0):
            pts = pts[::-1]                    # outer = clockwise (a < 0), hole = counter-clockwise (a > 0)
        (holes if is_hole else outers).append(pts)
    return outers, holes


def to_o(outers, holes):
    out = []
    for poly in outers + holes:
        out += ["m", f"{poly[0][0]:.1f}", f"{poly[0][1]:.1f}"]
        for x, y in poly[1:]:
            out += ["l", f"{x:.1f}", f"{y:.1f}"]
    return " ".join(out)


def main(src, dst):
    f = TTFont(src)
    gs = f.getGlyphSet()
    cmap = f.getBestCmap()
    upm = f["head"].unitsPerEm
    hmtx = f["hmtx"]
    glyphs = {}
    codes = list(range(32, 127)) + [0xD7]
    for cp in codes:
        gname = cmap.get(cp)
        if not gname:
            continue
        ch = chr(cp)
        adv = hmtx[gname][0] + round(KERN_AFTER.get(ch, 0) * upm)
        contours = flatten(gs, gname)
        o = ""
        if contours:
            outers, holes = union_outline(contours)
            o = to_o(outers, holes)
        glyphs[ch] = {"ha": adv, "x_min": 0, "x_max": adv, "o": o}
    hhea = f["hhea"]
    data = {
        "glyphs": glyphs, "familyName": "Inter", "ascender": hhea.ascent, "descender": hhea.descent,
        "underlinePosition": -100, "underlineThickness": 50,
        "boundingBox": {"yMin": hhea.descent, "xMin": 0, "yMax": hhea.ascent, "xMax": upm * 2},
        "resolution": upm,
        "original_font_information": {"format": 0, "fontFamily": "Inter", "fontSubfamily": "ExtraBold"},
        "cssFontWeight": "800", "cssFontStyle": "normal",
    }
    with open(dst, "w", encoding="utf-8") as fh:
        json.dump(data, fh, separators=(",", ":"))
    print("glyphs:", len(glyphs), "upm:", upm, "capHeight:", f["OS/2"].sCapHeight, "->", dst)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
