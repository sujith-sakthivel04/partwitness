"""Generates the stress set in web/test/fixtures/stress/ plus manifest.json.

These try to look like the trouble a real phone photo brings (small, compressed, large with a cluttered background, rotated
by EXIF or by hand, glare, uneven light), but they are SYNTHETIC: made by a script from the two sample labels
(web/fixtures/clear.png and worn.png). They are not real photos. They are separate from the 20 baseline fixtures.

Deterministic: every random choice uses a seed derived from the file name. Pillow only.
Run from the repository root:  python tools/make_stress.py
"""
import io
import json
import pathlib
import random
import zlib

from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "web" / "test" / "fixtures" / "stress"
CLEAR = Image.open(ROOT / "web" / "fixtures" / "clear.png").convert("RGB")
WORN = Image.open(ROOT / "web" / "fixtures" / "worn.png").convert("RGB")
DESK = (118, 96, 74)

TRUTH = {
    "clear": dict(manufacturer="ACME", partNumber="PSU-0X4F-750", revision="C", expectedKind="UNIQUE"),
    "worn": dict(manufacturer="ACME", partNumber="PSU-0X4F-750", revision="B", expectedKind="AMBIGUOUS"),
}


def rng_for(name):
    return random.Random(zlib.crc32(name.encode()))


def downscale(img, width):
    return img.resize((width, round(img.height * width / img.width)), Image.LANCZOS)


def jpeg_roundtrip(img, quality):
    buffer = io.BytesIO()
    img.save(buffer, format="JPEG", quality=quality)
    return buffer.getvalue()


def noise_tile(rng, size=512, spread=70):
    raw = rng.randbytes(size * size)
    tile = Image.frombytes("L", (size, size), raw)
    return tile.point(lambda v: 128 + (v - 128) * spread // 128)


def desk(rng, width, height):
    base = Image.new("RGB", (width, height), DESK)
    tile = noise_tile(rng)
    layer = Image.new("L", (width, height), 128)
    for y in range(0, height, tile.height):
        for x in range(0, width, tile.width):
            layer.paste(tile, (x, y))
    layer = layer.filter(ImageFilter.GaussianBlur(0.6))
    shade = Image.merge("RGB", [layer, layer, layer])
    base = ImageEnhance.Brightness(ImageChops.multiply(base, shade)).enhance(1.9)
    d = ImageDraw.Draw(base)
    for _ in range(14):
        x, y = rng.randint(0, width - 400), rng.randint(0, height - 300)
        w, h = rng.randint(120, 520), rng.randint(60, 260)
        tone = rng.randint(40, 90)
        d.rectangle([x, y, x + w, y + h], fill=(tone, tone - 5, tone - 12))
    return base


def photo(rng, width=4000, height=3000, label_width=1333, at=(1500, 1100), angle=3):
    """A phone-sized frame with the label on a cluttered desk, slightly turned. The default is 4000 x 3000 with the label
    about a third of the frame wide."""
    frame = desk(rng, width, height)
    label = downscale(CLEAR, label_width).convert("RGBA").rotate(angle, resample=Image.BICUBIC, expand=True)
    frame.paste(label, at, label)
    return frame


def glare(img):
    gradient = Image.linear_gradient("L").resize((img.width * 2, img.height * 2)).rotate(32, resample=Image.BICUBIC)
    gradient = gradient.crop((img.width // 2, img.height // 2, img.width // 2 + img.width, img.height // 2 + img.height))
    mask = gradient.point(lambda v: max(0, v - 150) * 2)
    return Image.composite(Image.new("RGB", img.size, (255, 255, 250)), img, mask)


def uneven(img):
    ramp = Image.linear_gradient("L").rotate(90).resize(img.size).point(lambda v: 90 + v * 165 // 255)
    return ImageChops.multiply(img, Image.merge("RGB", [ramp, ramp, ramp]))


def rotated(img, degrees):
    return img.rotate(degrees, resample=Image.BICUBIC, expand=True, fillcolor=DESK)


def with_orientation(img, orientation, quality=90):
    exif = Image.Exif()
    exif[0x0112] = orientation
    buffer = io.BytesIO()
    img.save(buffer, format="JPEG", quality=quality, exif=exif.tobytes())
    return buffer.getvalue()


def png_bytes(img):
    buffer = io.BytesIO()
    img.save(buffer, format="PNG", optimize=False)
    return buffer.getvalue()


def specs():
    rng = rng_for("photo")
    items = []
    for name, img in (("clear", CLEAR), ("worn", WORN)):
        for width in (320, 480):
            items.append((f"a-{name}-{width}w.png", "small", name, png_bytes(downscale(img, width))))
        for quality in (40, 60):
            items.append((f"b-{name}-q{quality}.jpg", "jpeg", name, jpeg_roundtrip(img, quality)))
    items.append(("c-photo-4000x3000.jpg", "large photo", "clear", jpeg_roundtrip(photo(rng), 80)))
    items.append(("c-photo-4032x3024-quarter.jpg", "large photo, label a quarter wide", "clear",
                  jpeg_roundtrip(photo(rng_for("photo-quarter"), 4032, 3024, 1008, (1700, 1300), -4), 80)))
    items.append(("c-photo-3024x4032-portrait.jpg", "large photo, portrait frame", "clear",
                  jpeg_roundtrip(photo(rng_for("photo-portrait"), 3024, 4032, 1500, (700, 1500), 2), 80)))
    # EXIF: the stored pixels are turned so that applying the orientation tag shows the label upright
    items.append(("d-exif6.jpg", "exif orientation 6", "clear", with_orientation(CLEAR.rotate(90, expand=True), 6)))
    items.append(("d-exif3.jpg", "exif orientation 3", "clear", with_orientation(CLEAR.rotate(180), 3)))
    items.append(("e-rot8.png", "rotated 8 degrees", "clear", png_bytes(rotated(CLEAR, 8))))
    items.append(("e-rot15.png", "rotated 15 degrees", "clear", png_bytes(rotated(CLEAR, 15))))
    items.append(("f-glare.png", "glare", "clear", png_bytes(glare(CLEAR))))
    items.append(("f-uneven-light.png", "uneven lighting", "clear", png_bytes(uneven(CLEAR))))
    return items


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    manifest = []
    for file, category, source, data in specs():
        (OUT / file).write_bytes(data)
        manifest.append({"file": file, "category": category, "source": source, **TRUTH[source]})
        if len(data) > 10 * 1024 * 1024:
            raise SystemExit(f"{file} is over the app's 10 MB limit")
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf8")
    print(f"wrote {len(manifest)} stress images and manifest.json to {OUT}")


if __name__ == "__main__":
    main()
