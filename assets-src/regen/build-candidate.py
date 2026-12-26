#!/usr/bin/env python3
"""Build candidate layers from separately regenerated head/body art.

head-2601.png / body-2601.png (ComfyUI, seed 2601) are keyed from white,
cleaned (generated eyes/mouth-line erased, pink inner ears -> cream),
normalized to the current layer geometry, and composited for comparison:
current vs hybrid (regen body + current head) vs full regen.
"""
from PIL import Image, ImageDraw
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "..", "..", "public", "assets", "gopher")
OUT = os.path.join(HERE, "candidate")
S = 1024
TEAL = (0, 191, 191, 255)
CREAM = (255, 248, 189, 255)
os.makedirs(OUT, exist_ok=True)


def key_white(path):
    img = Image.open(path).convert("RGBA")
    px = img.load()
    for y in range(S):
        for x in range(S):
            r, g, b, a = px[x, y]
            m = min(r, g, b)
            if m > 248:
                px[x, y] = (r, g, b, 0)
            elif m > 230:  # feather edge
                px[x, y] = (r, g, b, int(255 * (248 - m) / 18))
    return img


def place(img, target_w, cx, top):
    bbox = img.getchannel("A").getbbox()
    crop = img.crop(bbox)
    h = round(crop.height * target_w / crop.width)
    crop = crop.resize((target_w, h), Image.LANCZOS)
    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    canvas.alpha_composite(crop, (round(cx - target_w / 2), top))
    return canvas


def clean_head(img):
    d = ImageDraw.Draw(img)
    # Erase generated eyes (navy ellipses ~ (385,570) (640,570) in source).
    for cx in (385, 640):
        d.ellipse([cx - 42, 505, cx + 42, 640], fill=TEAL)
    # Erase generated omega mouth line under the nose.
    d.ellipse([468, 655, 556, 745], fill=(254, 240, 190, 255))
    # Pink inner ears -> cream.
    px = img.load()
    for y in range(420):
        for x in range(S):
            r, g, b, a = px[x, y]
            if a and r > 200 and g < 190 and b > 140:
                px[x, y] = CREAM
    return img


def load_asset(name):
    return Image.open(os.path.join(ASSETS, name)).convert("RGBA")


def composite(body, head_parts, rot=0, dx=0, dy=0):
    canvas = Image.new("RGBA", (S, S), (255, 255, 255, 255))
    canvas.alpha_composite(body)
    head = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    for p in head_parts:
        head.alpha_composite(p)
    if rot:
        head = head.rotate(rot, resample=Image.BICUBIC, center=(512, 614))
    shifted = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    shifted.alpha_composite(head, (dx, dy))
    canvas.alpha_composite(shifted)
    return canvas


def main():
    head = place(clean_head(key_white(os.path.join(HERE, "head-2601.png"))),
                 target_w=681, cx=512, top=30)
    body = place(key_white(os.path.join(HERE, "body-2601.png")),
                 target_w=639, cx=512, top=398)
    head.save(os.path.join(OUT, "head.png"))
    body.save(os.path.join(OUT, "body.png"))
    # Ears are integrated in the regenerated head; no separate ear layer.
    Image.new("RGBA", (S, S), (0, 0, 0, 0)).save(
        os.path.join(OUT, "ear-left.png"))
    Image.new("RGBA", (S, S), (0, 0, 0, 0)).save(
        os.path.join(OUT, "ear-right.png"))

    eyes, mouth = load_asset("eyes-open.png"), load_asset("mouth-closed.png")
    cur_head = [load_asset("ear-left.png"), load_asset("ear-right.png"),
                load_asset("head.png"), eyes, mouth]
    new_head = [head, eyes, mouth]
    frames = [
        composite(load_asset("body.png"), cur_head),          # current
        composite(body, cur_head),                            # hybrid
        composite(body, new_head),                            # full regen
        composite(body, cur_head, rot=5, dx=10, dy=-8),       # hybrid extreme
        composite(body, cur_head, rot=-5, dx=-10, dy=6),
        composite(body, new_head, rot=5, dx=10, dy=-8),       # full extreme
    ]
    sheet = Image.new("RGB", (1536, 1024), "white")
    for i, f in enumerate(frames):
        sheet.paste(f.resize((512, 512)).convert("RGB"),
                    ((i % 3) * 512, (i // 3) * 512))
    sheet.save(os.path.join(HERE, "compare-preview.png"))
    print("candidate layers + compare-preview.png written")


if __name__ == "__main__":
    main()
