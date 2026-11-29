#!/usr/bin/env python3
"""Render logo PNG Parlementer v7.0.0 (kaca navy + P serif emas mengkilap).
Bahasa desain sama dengan public/logo.svg; dijalankan sekali saat build.
Output: public/logo-512.png, public/logo-192.png, public/favicon.png (64)."""
import os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
PUB = os.path.join(HERE, "public")
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf"

NAVY_TOP = (29, 48, 84)
NAVY_BOT = (7, 11, 20)
GOLD_TOP = (255, 237, 176)
GOLD_MID = (242, 193, 78)
GOLD_BOT = (168, 116, 28)
GOLD_RING = (217, 164, 65)


def lerp(a, b, t):
    return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))


def make(size, out):
    pad = max(2, size // 70)
    radius = int(size * 0.22)
    img = Image.new("RGB", (size, size), NAVY_BOT)
    d = ImageDraw.Draw(img)
    # Gradasi vertikal navy.
    for y in range(size):
        d.line([(0, y), (size, y)], fill=lerp(NAVY_TOP, NAVY_BOT, y / max(1, size - 1)))
    # Kilau kaca atas (putih memudar ke bawah).
    gloss = Image.new("L", (size, size), 0)
    gd = ImageDraw.Draw(gloss)
    gh = int(size * 0.44)
    for y in range(gh):
        a = int(70 * (1 - y / gh))
        gd.line([(0, y), (size, y)], fill=a)
    white = Image.new("RGB", (size, size), (255, 255, 255))
    img.paste(white, (0, 0), gloss)
    # Halo emas di belakang huruf (dilembutkan tepinya).
    halo = Image.new("L", (size, size), 0)
    hd = ImageDraw.Draw(halo)
    hd.ellipse([size * 0.18, size * 0.20, size * 0.82, size * 0.84], fill=34)
    from PIL import ImageFilter
    halo = halo.filter(ImageFilter.GaussianBlur(radius=max(4, size * 0.07)))
    gold = Image.new("RGB", (size, size), GOLD_MID)
    img.paste(gold, (0, 0), halo)
    # Huruf P: gradasi emas lewat mask teks.
    font = ImageFont.truetype(FONT, int(size * 0.62))
    mask = Image.new("L", (size, size), 0)
    md = ImageDraw.Draw(mask)
    # Bayangan lembut.
    md.text((size / 2, size * 0.47), "P", font=font, anchor="mm", fill=110)
    md.text((size / 2, size * 0.465), "P", font=font, anchor="mm", fill=255)
    grad = Image.new("RGB", (size, size))
    gd2 = ImageDraw.Draw(grad)
    for y in range(size):
        if y < size * 0.30:
            c = lerp(GOLD_TOP, GOLD_MID, y / (size * 0.30))
        else:
            c = lerp(GOLD_MID, GOLD_BOT, (y - size * 0.30) / (size * 0.70))
        gd2.line([(0, y), (size, y)], fill=c)
    img.paste(grad, (0, 0), mask)
    # Kilau tipis di kaki huruf.
    bar_w, bar_h = int(size * 0.24), max(2, size // 72)
    d.rounded_rectangle(
        [size / 2 - bar_w / 2, size * 0.755, size / 2 + bar_w / 2, size * 0.755 + bar_h],
        radius=bar_h // 2, fill=(255, 233, 168))
    # Berlian kecil kanan atas.
    dia = size * 0.045
    cx, cy = size * 0.80, size * 0.15
    d.polygon([(cx, cy - dia), (cx + dia, cy), (cx, cy + dia), (cx - dia, cy)],
              fill=(255, 233, 168))
    # Mask sudut membulat + bingkai emas.
    rounded = Image.new("L", (size, size), 0)
    rd = ImageDraw.Draw(rounded)
    rd.rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
    out_img = Image.new("RGB", (size, size), (0, 0, 0))
    out_img.paste(img, (0, 0), rounded)
    od = ImageDraw.Draw(out_img)
    bw = max(2, size // 72)
    od.rounded_rectangle([bw // 2, bw // 2, size - 1 - bw // 2, size - 1 - bw // 2],
                         radius=radius, outline=GOLD_RING, width=bw)
    od.rounded_rectangle([pad + bw, pad + bw, size - 1 - pad - bw, size - 1 - pad - bw],
                         radius=max(4, radius - pad), outline=(255, 255, 255), width=1)
    out_img.save(os.path.join(PUB, out), "PNG")
    print("wrote", out, out_img.size, out_img.mode)


if __name__ == "__main__":
    make(512, "logo-512.png")
    make(192, "logo-192.png")
    make(64, "favicon.png")
