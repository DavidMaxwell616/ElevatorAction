"""Trace splash UI and dedicated title references into pixel-exact SVGs (requires Pillow)."""

from collections import defaultdict
from pathlib import Path
import json

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "assets/images/splash"


def component(x, y, color):
    if color == (0, 0, 0):
        return None
    if y < 24:
        if x < 88:
            return "player-label" if y < 8 else "player-score"
        return "high-score-label" if y < 8 else "high-score"
    if y < 92:
        return "elevator-title"
    if y < 160:
        return "action-title" if color in ((255, 0, 0), (255, 255, 0)) else "agent"
    return "copyright" if y < 208 else "credits"


def main():
    source = Image.open(ROOT / "assets/images/splash.png").convert("RGB")
    groups = defaultdict(dict)
    for y in range(source.height):
        for x in range(source.width):
            color = source.getpixel((x, y))
            name = component(x, y, color)
            if name:
                groups[name][x, y] = color

    # Dedicated title artwork is authoritative. ACTION includes the agent above
    # its N, so it reveals as part of that letter rather than as a later overlay.
    groups.pop("agent", None)
    for name, filename, left, top in [
        ("elevator-title", "splash-elevator.png", 65, 56),
        ("action-title", "splash-action.png", 49, 93),
    ]:
        reference = Image.open(ROOT / "assets/images" / filename).convert("RGBA")
        groups[name] = {
            (left + x, top + y): reference.getpixel((x, y))[:3]
            for y in range(reference.height)
            for x in range(reference.width)
            if reference.getpixel((x, y))[3] > 0
        }

    OUTPUT.mkdir(parents=True, exist_ok=True)
    manifest = {"width": source.width, "height": source.height, "parts": []}
    for name, pixels in groups.items():
        left = min(x for x, y in pixels)
        top = min(y for x, y in pixels)
        right = max(x for x, y in pixels) + 1
        bottom = max(y for x, y in pixels) + 1
        paths = defaultdict(list)
        for y in range(top, bottom):
            x = left
            while x < right:
                color = pixels.get((x, y))
                if color is None:
                    x += 1
                    continue
                end = x + 1
                while pixels.get((end, y)) == color:
                    end += 1
                paths[color].append(f"M{x-left} {y-top}h{end-x}v1h-{end-x}z")
                x = end
        width, height = right - left, bottom - top
        svg = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}" shape-rendering="crispEdges">',
               f"  <title>{name.replace('-', ' ').title()}</title>"]
        for color, commands in paths.items():
            fill = "#" + "".join(f"{value:02x}" for value in color)
            svg.append(f'  <path fill="{fill}" d="{"".join(commands)}"/>')
        svg.append("</svg>")
        (OUTPUT / f"{name}.svg").write_text("\n".join(svg) + "\n", encoding="utf-8")
        manifest["parts"].append({"name": name, "x": left, "y": top, "width": width, "height": height})
    (OUTPUT / "layout.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Created {len(groups)} SVG assets in {OUTPUT}")


if __name__ == "__main__":
    main()
