"""Draws the app icon (same as public/icon.svg) as PNG and ICO. Needs Pillow."""
from pathlib import Path

from PIL import Image, ImageDraw

S = 1024
K = S / 32
OUT = Path(__file__).parent / "assets"

im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
draw = ImageDraw.Draw(im)
for x, y, w, h, r, color in [
    (0, 0, 32, 32, 7, "#2a2a2a"),
    (6, 8, 13, 4, 2, "#5b9b78"),
    (10, 14, 16, 4, 2, "#5a8fd0"),
    (15, 20, 9, 4, 2, "#d0a24a"),
]:
    draw.rounded_rectangle([x * K, y * K, (x + w) * K - 1, (y + h) * K - 1], r * K, fill=color)
im = im.resize((256, 256), Image.LANCZOS)
im.save(OUT / "icon-256.png")
im.save(OUT / "icon.ico", sizes=[(n, n) for n in (16, 24, 32, 48, 64, 128, 256)])
