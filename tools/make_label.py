"""Generates the synthetic part label the web app uses for its model proof page (web/synthetic_part_label.png).
All values are fictional. Run: python tools/make_label.py"""
from PIL import Image, ImageDraw, ImageFont
import random, pathlib

W, H = 800, 480
img = Image.new("RGB", (W, H), (222, 222, 214))
d = ImageDraw.Draw(img)
bold = ImageFont.truetype("C:/Windows/Fonts/arialbd.ttf", 40)
mono = ImageFont.truetype("C:/Windows/Fonts/consolab.ttf", 36)
small = ImageFont.truetype("C:/Windows/Fonts/arial.ttf", 24)

d.rectangle([10, 10, W - 10, H - 10], outline=(40, 40, 40), width=4)
d.text((30, 24), "SYNTHETIC TEST LABEL - NOT A REAL PART", font=small, fill=(90, 90, 90))
d.text((30, 70), "ACME POWER SUPPLY 750W", font=bold, fill=(20, 20, 20))
d.text((30, 150), "P/N:  PSU-0X4F-750", font=mono, fill=(20, 20, 20))
d.text((30, 210), "REV:  B", font=mono, fill=(20, 20, 20))
d.text((30, 270), "S/N:  SYN4471920", font=mono, fill=(20, 20, 20))
d.text((30, 330), "MFG: 2026-W07", font=mono, fill=(20, 20, 20))

# fake barcode
random.seed(7)
x = 30
while x < 520:
    w = random.choice([3, 3, 6, 9])
    d.rectangle([x, 395, x + w, 450], fill=(15, 15, 15))
    x += w + random.choice([3, 6])

# light wear: a few scratches
for _ in range(6):
    x0, y0 = random.randint(300, 780), random.randint(120, 360)
    d.line([x0, y0, x0 + random.randint(-90, 90), y0 + random.randint(-30, 30)], fill=(190, 190, 182), width=2)

out = pathlib.Path("web/synthetic_part_label.png")
img.save(out)
print("wrote", out)
