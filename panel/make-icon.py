"""Makes every icon of the app from assets/logo.webp. Needs Pillow."""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).parent
OUT = ROOT / "assets"
WEB = ROOT.parent / "public"

logo = Image.open(OUT / "logo.webp").convert("RGB")
# Too small to read below 100 pixels, so there the letters "SM" are covered with the background next to them.
plain = logo.copy()
plain.paste(logo.crop((770, 200, 830, 250)), (690, 200))
# Little icons show the mark larger.
close = plain.crop((93, 114, 893, 914))


def icon(size):
    im = (logo if size >= 100 else plain if size > 48 else close).resize((1024, 1024), Image.LANCZOS)
    mask = Image.new("L", (1024, 1024), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, 1023, 1023], 224, fill=255)
    im.putalpha(mask)
    return im.resize((size, size), Image.LANCZOS)


icon(256).save(OUT / "icon-256.png")
icon(32).save(OUT / "icon-32.png")
sizes = [16, 24, 32, 48, 64, 128, 256]
icon(256).save(OUT / "icon.ico", sizes=[(n, n) for n in sizes], append_images=[icon(n) for n in sizes[:-1]])
icon(32).save(WEB / "icon-32.png")
icon(192).save(WEB / "icon-192.png")
icon(512).save(WEB / "icon-512.png")
