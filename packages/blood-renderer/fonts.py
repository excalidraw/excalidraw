#!/usr/bin/env python3
"""Makes public/blood/fonts/ out of packages/excalidraw/fonts/: only what the module lays text out with. The browser has the
outlines. Needs fonttools and brotli.

Kept are the tables for characters, widths, kerning and joined letters. New is `bbox`: left, bottom, right and top of each
glyph, two bytes each. A family's index.txt has its files and the characters of each, in the order of its index.ts."""
import os, re, shutil, struct
from math import ceil, floor
from fontTools.ttLib import TTFont

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..")
fonts = os.path.join(root, "packages", "excalidraw", "fonts")
out = os.path.join(root, "public", "blood", "fonts")
KEEP = {"head", "hhea", "hmtx", "maxp", "cmap", "GSUB", "GPOS"}
FAMILIES = ["Virgil", "Xiaolai", "Cascadia", "Excalifont", "Nunito", "Lilita", "ComicShanns", "Liberation"]
ALL = "U+0-10ffff"

with open(os.path.join(root, "packages", "common", "src", "font-metadata.ts")) as f:
    ranges = f.read().split("export const GOOGLE_FONTS_RANGES = {")[1].split("};")[0]
GOOGLE = dict(re.findall(r'(\w+):\s*"([^"]+)"', ranges))


def faces(family):
    """The files of a family and the characters each is for."""
    with open(os.path.join(fonts, family, "index.ts")) as f:
        source = f.read()
    files = dict(re.findall(r'import (\w+) from "\./([^"]+\.woff2)"', source))
    for face in re.split(r"\buri:\s*", source)[1:]:
        found = re.search(r'unicodeRange:\s*(?:"([^"]+)"|GOOGLE_FONTS_RANGES\.(\w+))', face)
        characters = (found[1] or GOOGLE[found[2]]) if found else ALL
        yield files[re.match(r"\w+", face)[0]], characters.replace(" ", "")


def slim(path):
    font = TTFont(path, recalcBBoxes=False, recalcTimestamp=False)
    glyphs = font["glyf"]
    boxes = b""
    for glyph in font.getGlyphOrder():
        # The box of the control points, which is no smaller than that of the outline.
        points = glyphs[glyph].getCoordinates(glyphs)[0] or [(0, 0)]
        xs, ys = [p[0] for p in points], [p[1] for p in points]
        boxes += struct.pack(">4h", floor(min(xs)), floor(min(ys)), ceil(max(xs)), ceil(max(ys)))
    tables = {t: font.reader[t] for t in font.reader.keys() if t in KEEP}
    tables["bbox"] = boxes
    head = struct.pack(">IHHHH", 0x00010000, len(tables), 0, 0, 0)
    at, body = 12 + 16 * len(tables), b""
    for t in sorted(tables):
        data = tables[t]
        head += t.encode() + struct.pack(">III", 0, at + len(body), len(data))
        body += data + b"\0" * (-len(data) % 4)
    return head + body


shutil.rmtree(out, ignore_errors=True)
size = 0
for family in FAMILIES:
    folder = os.path.join(out, family.lower())
    os.makedirs(folder)
    index = []
    for number, (name, characters) in enumerate(faces(family)):
        data = slim(os.path.join(fonts, family, name))
        with open(os.path.join(folder, f"{number}.ttf"), "wb") as f:
            f.write(data)
        index.append(f"{number}.ttf {characters}\n")
        size += len(data)
    with open(os.path.join(folder, "index.txt"), "w") as f:
        f.write("".join(index))
print(f"{size} bytes")
