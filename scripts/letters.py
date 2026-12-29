# Makes data/letters.json: the letters and the background from which src/card.js draws the share image of a country.
# Only needed again when the design of public/og.png or the texts' sizes change. It needs Python with Pillow and
# uharfbuzz, and the site's two fonts from github.com/google/fonts (ofl/outfit, ofl/inter; SIL Open Font License):
#   python3 scripts/letters.py Outfit.ttf Inter.ttf
import base64, json, pathlib, sys, zlib
import uharfbuzz as hb
from PIL import Image, ImageDraw, ImageFont

root = pathlib.Path(__file__).resolve().parent.parent
SHADES = 16  # steps from the background to the ink, so that edges are smooth
INK = (16, 34, 58)
PLAIN = [chr(c) for c in range(0x20, 0x7F)]
NAMES = PLAIN + list("ÅÇÉÎÔÖÜãåçéèêëíîïôóöüñ’")                                               # countries
WIDE = PLAIN + [chr(c) for c in range(0xC0, 0x180) if c not in (0xD7, 0xF7)] + list("–—’‘“”·&…")  # organisations
SIZES = {"huge": ("outfit", 600, 88, NAMES), "large": ("outfit", 600, 62, NAMES), "text": ("inter", 500, 35, PLAIN), "small": ("inter", 500, 27, WIDE), "brand": ("outfit", 600, 34, PLAIN)}
pack = lambda b: base64.b64encode(zlib.compress(bytes(b), 9)).decode()


def font(kind, weight, size):
    """The font for drawing, and a function that tells how wide a piece of text is, with the space between its letters."""
    path = sys.argv[1 if kind == "outfit" else 2]
    f = ImageFont.truetype(path, size, layout_engine=ImageFont.Layout.BASIC)
    f.set_variation_by_axes([weight] if kind == "outfit" else [min(32, max(14, size)), weight])
    shape = hb.Font(hb.Face(hb.Blob.from_file_path(path)))
    shape.set_variations({"wght": weight, "opsz": min(32, max(14, size))})

    def wide(text):
        b = hb.Buffer()
        b.add_str(text)
        b.guess_segment_properties()
        hb.shape(shape, b, {"liga": False, "calt": False})
        return sum(p.x_advance for p in b.glyph_positions) * size / shape.face.upem

    return f, wide


og = Image.open(root / "public/og.png").convert("RGB")
back = og.getpixel((2, 2))
og.paste(back, (0, 0, 640, og.height))  # the words make room for others; the calendar on the right stays
palette = [tuple(round(b + (i - b) * n / (SHADES - 1)) for b, i in zip(back, INK)) for n in range(SHADES)]
used = [c for _, c in sorted(og.getcolors(1 << 20), reverse=True) if c != back]  # the picture's own colours
assert len(used) <= 256 - SHADES, "The picture has too many colours for one byte a dot."
place = {back: 0, **{c: SHADES + n for n, c in enumerate(used)}}
picture = [place[c] for c in og.get_flattened_data()]

ink, fonts = bytearray(), {}
for name, (kind, weight, size, chars) in SIZES.items():
    (f, wide), glyphs, kern = font(kind, weight, size), {}, {}
    for c in chars:
        x, y, right, bottom = f.getbbox(c, anchor="ls")
        w, h = max(0, right - x), max(0, bottom - y)
        glyphs[c] = [x, y, w, h, round(wide(c), 2), len(ink)]  # where it stands from the pen, how large, how far the pen goes, where its dots are
        if w and h:
            dots = Image.new("L", (w, h))
            ImageDraw.Draw(dots).text((-x, -y), c, font=f, fill=255, anchor="ls")
            ink += bytes(round(v * (SHADES - 1) / 255) for v in dots.get_flattened_data())
    if kind == "outfit":
        letters = [c for c in chars if c.isalpha() or c in ".’'"]
        for a in letters:
            for b in letters:
                gap = wide(a + b) - glyphs[a][4] - glyphs[b][4]
                if abs(gap) >= 1:
                    kern[a + b] = round(gap)
    fonts[name] = {"glyphs": glyphs, "kern": kern}

out = {"width": og.width, "height": og.height, "palette": ["%02x%02x%02x" % c for c in palette + used], "picture": pack(picture), "ink": pack(ink), "fonts": fonts}
text = json.dumps(out, ensure_ascii=False, separators=(",", ":"))
(root / "data/letters.json").write_text(text + "\n", encoding="utf-8")
print(len(used), "colours,", len(ink), "dots,", len(text), "characters;", {k: len(v["kern"]) for k, v in fonts.items()})
