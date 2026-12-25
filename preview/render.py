from PIL import Image, ImageDraw, ImageFont

B = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
R = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
M = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"

W, H = 880, 1180
BG = (13, 17, 23)
BAR = (22, 28, 36)
BUBBLE = (24, 37, 51)
BTN = (32, 43, 54)
BTN_EDGE = (70, 190, 90)
WHITE = (240, 244, 248)
MUTED = (150, 170, 190)
LINK = (108, 186, 255)

img = Image.new("RGB", (W, H), BG)
d = ImageDraw.Draw(img)

f_head = ImageFont.truetype(B, 30)
f_sub = ImageFont.truetype(R, 20)
f_body = ImageFont.truetype(R, 24)
f_bold = ImageFont.truetype(B, 24)
f_btn = ImageFont.truetype(R, 22)
f_mono = ImageFont.truetype(M, 20)

d.rectangle([0, 0, W, 92], fill=BAR)
d.text((28, 20), "Moss Store", font=f_head, fill=WHITE)
d.text((28, 58), "@moss_store_bot  ·  settings panel", font=f_sub, fill=MUTED)
d.ellipse([W - 74, 30, W - 30, 74], fill=(182, 242, 74))
d.text((W - 64, 36), "N", font=ImageFont.truetype(B, 30), fill=(16, 20, 24))

x0, y = 40, 120
bw = W - 80

def bubble(lines, keyboard):
    global y
    pad = 24
    height = pad
    for kind, text, size in lines:
        height += 34 if kind != "gap" else 14
    rows = 0
    for row in keyboard:
        rows += 1
    height += rows * 62 + (12 if rows else 0) + pad
    d.rounded_rectangle([x0, y, x0 + bw, y + height], radius=22, fill=BUBBLE)
    ty = y + pad
    for kind, text, size in lines:
        if kind == "gap":
            ty += 14
            continue
        font = f_bold if kind == "b" else (f_mono if kind == "m" else f_body)
        fill = LINK if kind == "l" else (WHITE if kind in ("b", "m") else MUTED)
        d.text((x0 + pad, ty), text, font=font, fill=fill)
        ty += 34
    ky = ty + 12
    for row in keyboard:
        cw = (bw - pad * 2 - (len(row) - 1) * 10) // len(row)
        cx = x0 + pad
        for label in row:
            d.rounded_rectangle([cx, ky, cx + cw, ky + 50], radius=12, fill=BTN, outline=BTN_EDGE, width=2)
            tw = d.textlength(label, font=f_btn)
            d.text((cx + (cw - tw) / 2, ky + 13), label, font=f_btn, fill=WHITE)
            cx += cw + 10
        ky += 62
    y += height + 26

bubble(
    [("b", "Settings", 0),
     ("gap", "", 0),
     ("n", "Protect content: on", 0),
     ("n", "Silent send: off", 0),
     ("n", "Auto delete: 15 min", 0),
     ("n", "Batch limit: 50", 0),
     ("n", "Public links: off", 0),
     ("n", "Force subscribe: 1", 0),
     ("n", "Log channel: -1001234567890", 0),
     ("n", "Storage channel: -1009876543210", 0),
     ("n", "Admins: 2", 0),
     ("gap", "", 0),
     ("n", "Every change is saved at once. Nothing here needs a code edit.", 0)],
    [["Protect: on", "Silent: off"],
     ["Auto delete: 15 min", "Batch: 50"],
     ["Public links: off"],
     ["Force subscribe: 1", "Channels"],
     ["Admins: 2"],
     ["Close"]],
)

bubble(
    [("b", "Link ready", 0),
     ("m", "https://t.me/moss_store_bot?start=", 0),
     ("m", "Y29weV8tMTAwOTg3NjU0MzIxMF8xMDFfMTAx", 0),
     ("gap", "", 0),
     ("n", "1 message(s) behind it. Anyone with the link can open it.", 0)],
    [],
)

d.text((40, H - 46), "Rendered from src/panel.moss and src/texts.moss", font=f_sub, fill=(110, 128, 145))
img.save("preview/panel.png")
print("saved", img.size)
