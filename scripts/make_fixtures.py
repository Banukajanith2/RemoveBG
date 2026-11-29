"""Generates small synthetic test images in tests/fixtures (no downloads, no personal photos).

  landscape-1920x1080.jpg   gradient sky, ground, and a dark subject in the middle
  exif-rotate-90.jpg        stored as 300x200 with EXIF Orientation 6, displays as 200x300

Run: scripts/.venv/Scripts/python.exe scripts/make_fixtures.py
"""

from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "tests" / "fixtures"
OUT.mkdir(parents=True, exist_ok=True)


def scene(w: int, h: int) -> Image.Image:
    img = Image.new("RGB", (w, h))
    d = ImageDraw.Draw(img)
    horizon = int(h * 0.65)
    for y in range(horizon):
        t = y / horizon
        d.line([(0, y), (w, y)], fill=(int(90 + 80 * t), int(150 + 60 * t), 235))
    for y in range(horizon, h):
        d.line([(0, y), (w, y)], fill=(70, 70, 75))
    cx, cy = w // 2, int(h * 0.55)
    s = min(w, h)
    d.ellipse([cx - s // 7, cy - s // 3, cx + s // 7, cy + s // 6], fill=(150, 40, 30))
    d.ellipse([cx - s // 14, cy - s // 2.4, cx + s // 14, cy - s // 3.6], fill=(220, 180, 150))
    return img


scene(1920, 1080).save(OUT / "landscape-1920x1080.jpg", quality=85)

exif = Image.Exif()
exif[0x0112] = 6  # Orientation: rotate 90 CW to display
scene(300, 200).save(OUT / "exif-rotate-90.jpg", quality=90, exif=exif)

for p in sorted(OUT.glob("*.jpg")):
    print(p.name, p.stat().st_size, "bytes", Image.open(p).size)
