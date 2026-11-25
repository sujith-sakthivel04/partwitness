"""Generates the 20 measurement fixtures in web/test/fixtures/measure/ plus manifest.json.

Deterministic: every random choice uses a seed derived from the file name, so the same Pillow and fonts give the same
bytes. All values are fictional. Every generated label carries the caption "SYNTHETIC TEST LABEL" (small, at the bottom,
so it does not become the first OCR token, which the manual-entry seeding reads as the manufacturer).
The two existing sample labels (web/fixtures/clear.png and worn.png) are copied in unchanged as two of the 20.

Run from the repository root:  python tools/make_fixtures.py
Uses only Pillow, like tools/make_label.py.
"""
import json
import pathlib
import random
import shutil
import zlib

from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "test" / "fixtures" / "measure"
W, H = 880, 400
BG = (233, 233, 220)
INK = (30, 30, 30)

FONT_CANDIDATES = [
    "C:/Windows/Fonts/arialbd.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/Library/Fonts/Arial Bold.ttf",
]
SMALL_CANDIDATES = [c.replace("arialbd", "arial").replace("Bold", "Regular").replace("-Bold", "") for c in FONT_CANDIDATES] + FONT_CANDIDATES


def load_font(candidates, size):
    for path in candidates:
        if pathlib.Path(path).exists():
            return ImageFont.truetype(path, size)
    raise SystemExit("No TrueType font found. Edit FONT_CANDIDATES in tools/make_fixtures.py.")


BIG = load_font(FONT_CANDIDATES, 52)
CAPTION = load_font(SMALL_CANDIDATES, 15)


def rng_for(name):
    return random.Random(zlib.crc32(name.encode()))


def label(manufacturer, part, revision, serial):
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle([10, 10, W - 10, H - 10], radius=12, outline=(45, 45, 40), width=4)
    if manufacturer:
        d.text((48, 36), manufacturer, font=BIG, fill=INK)
        d.text((48, 126), "P/N:", font=BIG, fill=INK)
        d.text((192, 126), part, font=BIG, fill=INK)
        d.text((48, 212), "REV:", font=BIG, fill=INK)
        d.text((212, 212), revision, font=BIG, fill=INK)
        d.text((48, 298), "S/N:", font=BIG, fill=INK)
        d.text((192, 298), serial, font=BIG, fill=INK)
    d.text((W // 2, 370), "SYNTHETIC TEST LABEL", font=CAPTION, fill=(110, 110, 100), anchor="mm")
    return img


def scratch(img, rng, count):
    d = ImageDraw.Draw(img)
    for _ in range(count):
        x0, y0 = rng.randint(40, 700), rng.randint(40, 330)
        d.line([x0, y0, x0 + rng.randint(-160, 160), y0 + rng.randint(-24, 24)], fill=(185, 185, 172), width=rng.choice([2, 3, 4]))
    return img


def low_contrast(img, _rng):
    return ImageEnhance.Contrast(img).enhance(0.28)


def rotate(img, _rng):
    return img.rotate(5, resample=Image.BICUBIC, fillcolor=BG)


def blur(img, _rng):
    return img.filter(ImageFilter.GaussianBlur(2.6))


def scratched(img, rng):
    return scratch(img, rng, 14)


def unreadable(img, rng):
    img = img.filter(ImageFilter.GaussianBlur(11))
    d = ImageDraw.Draw(img)
    for _ in range(2500):
        x, y = rng.randint(0, W - 1), rng.randint(0, H - 1)
        d.point((x, y), fill=tuple(rng.randint(90, 200) for _ in range(3)))
    return img


# file, category, manufacturer, part number, revision, serial, expected matcher kind, effect
SPECS = [
    ("clear-01-psu-c.png", "clear", "ACME", "PSU-0X4F-750", "C", None, "UNIQUE", "copy:clear.png"),
    ("clear-02-fan-a.png", "clear", "ACME", "FAN-24V-120", "A", "SYN3081142", "UNIQUE", None),
    ("clear-03-cam-a.png", "clear", "KINETIX", "CAM-7741-LNS", "A", "SYN5520937", "UNIQUE", None),
    ("clear-04-enc-d.png", "clear", "ORBITAL", "ENC-77K-300", "D", "SYN6612408", "UNIQUE", None),
    ("clear-05-vlv-e.png", "clear", "NOVATEK", "VLV-3300-HP", "E", "SYN7704519", "UNIQUE", None),
    ("pair-01-b8-worn.png", "confusable", "ACME", "PSU-0X4F-750", "B", None, "AMBIGUOUS", "copy:worn.png"),
    ("pair-02-rev8.png", "confusable", "ACME", "PSU-0X4F-750", "8", "SYN4471921", "AMBIGUOUS", None),
    ("pair-03-5s.png", "confusable", "ACME", "RLY-5S10-24", "A", "SYN8815630", "AMBIGUOUS", None),
    ("pair-04-1i.png", "confusable", "ACME", "VLV-1I20-9", "A", "SYN9926741", "AMBIGUOUS", None),
    ("pair-05-z2.png", "confusable", "ACME", "MTR-Z200-48", "A", "SYN1037852", "AMBIGUOUS", None),
    ("pair-06-g6.png", "confusable", "ACME", "CTL-G600-12", "A", "SYN2148963", "AMBIGUOUS", None),
    ("pair-07-0o.png", "confusable", "ACME", "SNS-0P30-15", "A", "SYN3259074", "AMBIGUOUS", None),
    ("degraded-01-low-contrast.png", "degraded", "NOVATEK", "PMP-9100-AC", "F", "SYN4360185", "UNIQUE", low_contrast),
    ("degraded-02-rotated.png", "degraded", "ORBITAL", "SNR-4410-TMP", "A", "SYN5471296", "UNIQUE", rotate),
    ("degraded-03-scratched.png", "degraded", "KINETIX", "BRK-6200-48", "C", "SYN6582307", "UNIQUE", scratched),
    ("degraded-04-blurred.png", "degraded", "NOVATEK", "REG-5500-DC", "H", "SYN7693418", "UNIQUE", blur),
    ("unknown-01.png", "unknown", "ZENITH", "CLP-2250-ST", "A", "SYN8704529", "NONE", None),
    ("unknown-02.png", "unknown", "ORBITAL", "TRM-8800-LK", "B", "SYN9815630", "NONE", None),
    ("unreadable-01-blank.png", "unreadable", None, None, None, None, "NONE", None),
    ("unreadable-02-smeared.png", "unreadable", None, None, None, None, "NONE", unreadable),
]


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    manifest = []
    for file, category, maker, part, rev, serial, kind, effect in SPECS:
        target = OUT / file
        if isinstance(effect, str) and effect.startswith("copy:"):
            shutil.copyfile(ROOT / "web" / "fixtures" / effect[5:], target)
        else:
            # the smeared label is printed with a made-up part, then ruined; its true fields are unknown (null)
            img = label("ZENITH", "QRX-0007-ZZ", "Q", "SYN0000000") if effect is unreadable else label(maker, part, rev, serial)
            if effect:
                img = effect(img, rng_for(file))
            img.save(target, format="PNG", optimize=False)
        manifest.append({
            "file": file,
            "category": category,
            "manufacturer": maker,
            "partNumber": part,
            "revision": rev,
            "expectedKind": kind,
        })
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf8")
    print(f"wrote {len(manifest)} fixtures and manifest.json to {OUT}")


if __name__ == "__main__":
    main()
