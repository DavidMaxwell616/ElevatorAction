"""Build a monochrome 8px Press Start 2P bitmap font for the splash."""
from pathlib import Path
import xml.etree.ElementTree as ET
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).resolve().parents[1]
output = root / "assets/fonts"
font = ImageFont.truetype(str(output / "PressStart2P-Regular.ttf"), 8)
characters = list(range(32, 127)) + [169]
atlas = Image.new("1", (128, 48))
draw = ImageDraw.Draw(atlas)
document = ET.Element("font")
ET.SubElement(document, "info", face="Press Start 2P", size="8")
ET.SubElement(document, "common", lineHeight="8", base="8", scaleW="128", scaleH="48", pages="1")
pages = ET.SubElement(document, "pages")
ET.SubElement(pages, "page", id="0", file="press-start-2p.png")
glyphs = ET.SubElement(document, "chars", count=str(len(characters)))
for index, code in enumerate(characters):
    x, y = (index % 16) * 8, (index // 16) * 8
    draw.text((x, y), chr(code), font=font, fill=1)
    ET.SubElement(glyphs, "char", id=str(code), x=str(x), y=str(y), width="8", height="8",
                  xoffset="0", yoffset="0", xadvance="8", page="0", chnl="15")
rgba = Image.new("RGBA", atlas.size, "white")
rgba.putalpha(atlas.convert("L"))
rgba.save(output / "press-start-2p.png")
ET.ElementTree(document).write(output / "press-start-2p.fnt", encoding="utf-8", xml_declaration=True)
