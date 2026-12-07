"""Builds synthetic 'scanned' pages of business cards for tests (and manual trials)."""
import io
import random

import pymupdf
import qrcode
from PIL import Image, ImageDraw, ImageFilter, ImageFont

CARD_W, CARD_H = 700, 400   # 3.5 x 2 in at 200 DPI
PAGE_W, PAGE_H = 1654, 2339  # A4 at 200 DPI

PEOPLE = [
    ("Maria Santos", "Sales Manager", "Acme Trading Corp.", "+63 917 123 4567", "maria.santos@acme-trading.com"),
    ("John Q. Public", "Director of Engineering", "Northwind Labs", "(02) 8123-4567", "jpublic@northwind.example"),
    ("王小明", "市场总监", "星辰科技有限公司", "+86 138 0013 8000", "wang.xm@xingchen.example"),
    ("Aiko Tanaka", "Account Executive", "Sakura Systems KK", "+81 3-1234-5678", "a.tanaka@sakura-sys.example"),
    ("Luis Hernández", "CEO", "Hernández & Hijos S.A.", "+34 91 123 45 67", "luis@hernandez-hijos.example"),
    ("Priya Nair", "Head of Operations", "Bluepeak Logistics", "+91 98765 43210", "priya.nair@bluepeak.example"),
    ("Tom Becker", "Consultant", "Becker & Partner GmbH", "+49 30 1234567", "t.becker@becker-partner.example"),
    ("Sofia Rossi", "Marketing Lead", "Verde Design Studio", "+39 06 1234 5678", "sofia@verdedesign.example"),
]


def _font(size):
    try:
        return ImageFont.load_default(size=size)
    except TypeError:  # very old Pillow
        return ImageFont.load_default()


def make_card(person, with_qr: bool) -> Image.Image:
    name, title, company, phone, email = person
    card = Image.new("RGB", (CARD_W, CARD_H), (252, 252, 250))
    d = ImageDraw.Draw(card)
    d.rectangle([0, 0, CARD_W - 1, CARD_H - 1], outline=(190, 190, 190), width=2)
    d.rectangle([0, 0, 18, CARD_H], fill=(30, 90, 160))
    d.text((50, 40), company, fill=(20, 40, 90), font=_font(34))
    d.text((50, 130), name, fill=(10, 10, 10), font=_font(40))
    d.text((50, 185), title, fill=(70, 70, 70), font=_font(26))
    d.text((50, 260), f"Mobile: {phone}", fill=(20, 20, 20), font=_font(24))
    d.text((50, 300), f"Email: {email}", fill=(20, 20, 20), font=_font(24))
    d.text((50, 340), "www.example.com", fill=(20, 20, 20), font=_font(22))
    if with_qr:
        qr = qrcode.make(f"https://example.com/card/{email.split('@')[0]}", box_size=4, border=2)
        qr = qr.convert("RGB").resize((150, 150))
        card.paste(qr, (CARD_W - 180, CARD_H - 190))
    return card


def make_page(bg="white", cols=2, rows=4, rotate=3.0, seed=7, qr_every=2, gap=None) -> tuple[Image.Image, list]:
    rnd = random.Random(seed)
    bg_color = {"white": (255, 255, 255), "gray": (150, 150, 150), "black": (25, 25, 25)}[bg]
    page = Image.new("RGB", (PAGE_W, PAGE_H), bg_color)
    placed = []
    gap_x = (PAGE_W - cols * CARD_W) // (cols + 1)
    gap_y = (PAGE_H - rows * CARD_H) // (rows + 1)
    off_x = off_y = 0
    if gap is not None:  # tightly packed grid, centred on the page
        gap_x = gap_y = gap
        off_x = (PAGE_W - (cols * CARD_W + (cols - 1) * gap) - 2 * gap) // 2
        off_y = (PAGE_H - (rows * CARD_H + (rows - 1) * gap) - 2 * gap) // 2
    k = 0
    for r in range(rows):
        for c in range(cols):
            person = PEOPLE[k % len(PEOPLE)]
            card = make_card(person, with_qr=(k % qr_every == 0))
            ang = rnd.uniform(-rotate, rotate)
            canvas = Image.new("RGBA", (CARD_W + 120, CARD_H + 120), (0, 0, 0, 0))
            shadow = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
            ImageDraw.Draw(shadow).rectangle([66, 66, 66 + CARD_W, 66 + CARD_H], fill=(0, 0, 0, 70))
            shadow = shadow.filter(ImageFilter.GaussianBlur(5))
            canvas.alpha_composite(shadow)
            canvas.paste(card, (60, 60))
            canvas = canvas.rotate(ang, expand=False, resample=Image.BICUBIC)
            x = off_x + gap_x + c * (CARD_W + gap_x) - 60
            y = off_y + gap_y + r * (CARD_H + gap_y) - 60
            page.paste(canvas, (x, y), canvas)
            placed.append({"person": person, "qr": k % qr_every == 0, "angle": ang,
                           "center": (x + 60 + CARD_W / 2, y + 60 + CARD_H / 2)})
            k += 1
    # scanner-ish noise/blur
    page = page.filter(ImageFilter.GaussianBlur(0.6))
    return page, placed


def page_to_pdf_bytes(*pages: Image.Image, dpi=200) -> bytes:
    doc = pymupdf.open()
    for img in pages:
        buf = io.BytesIO()
        img.save(buf, "JPEG", quality=88)
        p = doc.new_page(width=img.width / dpi * 72, height=img.height / dpi * 72)
        p.insert_image(p.rect, stream=buf.getvalue())
    out = doc.tobytes(garbage=3, deflate=True)
    doc.close()
    return out
