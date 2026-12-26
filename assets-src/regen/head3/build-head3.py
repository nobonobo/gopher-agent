#!/usr/bin/env python3
"""Build head/ear layers from separately generated assets.

- head-2702.png: earless round head (erase generated eyes/mouth/highlight,
  redraw nose), normalized width 672, cx 512, top 52
- ear-2721.png: single round ear generated alone (teal ring, cream inner),
  placed behind head at cx 240/784, width 216, top 10; complete closed
  outline, root overlaps behind the head dome
Writes candidate/ layers + compare preview with a fresh filename.
"""
from PIL import Image, ImageDraw
import numpy as np
from scipy import ndimage
import os, sys, datetime

HERE = os.path.dirname(os.path.abspath(__file__))
import importlib.util
_spec = importlib.util.spec_from_file_location(
    "build_head2", os.path.join(HERE, "..", "head2", "build-head2.py"))
_bh2 = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_bh2)
key_white, inpaint, erase_face_marks = _bh2.key_white, _bh2.inpaint, _bh2.erase_face_marks
place, composite, load_asset, NAVY, S = _bh2.place, _bh2.composite, _bh2.load_asset, _bh2.NAVY, _bh2.S


def erase_highlight(img):
    a = np.asarray(img.convert("RGB")).astype(int)
    # pale cyan highlight oval inside the teal fur
    hi = (a[..., 0] > 70) & (a[..., 0] < 190) & (a[..., 1] > 195) & (a[..., 2] > 185)
    lab, n = ndimage.label(hi)
    erase = np.zeros(hi.shape, bool)
    for i in range(1, n + 1):
        comp = lab == i
        if 500 < comp.sum() < 60000:
            erase |= ndimage.binary_dilation(comp, iterations=3)
    return inpaint(img, erase) if erase.any() else img


TEAL = (24, 187, 184, 255)
CREAM = (252, 241, 196, 255)


def build_head():
    src = Image.open(os.path.join(HERE, "head-2702.png"))
    img = erase_highlight(erase_face_marks(key_white(src)))
    bbox = img.getchannel("A").getbbox()
    scale = 640 / (bbox[2] - bbox[0])
    head = place(img.crop(bbox), scale, 512, 34)
    # thin the generated outline: erode silhouette, redraw a 7px navy band
    arr = np.asarray(head).copy()
    alpha = arr[..., 3] > 40
    eroded = ndimage.binary_erosion(alpha, iterations=9)
    inner = ndimage.binary_erosion(eroded, iterations=7)
    arr[~eroded] = (0, 0, 0, 0)
    arr[eroded & ~inner] = NAVY
    arr[inner] = TEAL  # flat fur; removes erase steps at muzzle boundary
    head = Image.fromarray(arr, "RGBA")
    # repaint a clean muzzle ellipse clipped to the head interior
    muzzle = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    md = ImageDraw.Draw(muzzle)
    md.ellipse([512 - 272, 392, 512 + 272, 392 + 310], fill=CREAM)
    marr = np.asarray(muzzle).copy()
    marr[~inner] = (0, 0, 0, 0)
    head.alpha_composite(Image.fromarray(marr, "RGBA"))
    d = ImageDraw.Draw(head)
    d.ellipse([512 - 42, 388, 512 + 42, 434], fill=(255, 150, 175, 255),
              outline=NAVY, width=5)
    return head


def build_ears():
    src = Image.open(os.path.join(HERE, "ear-2721.png"))
    img = key_white(src)
    bbox = img.getchannel("A").getbbox()
    crop = img.crop(bbox)
    scale = 184 / crop.width
    ears = []
    for cx, flip in ((262, False), (762, True)):
        c = crop.transpose(Image.FLIP_LEFT_RIGHT) if flip else crop
        ear = place(c, scale, cx, 18)
        # redraw inner ear smaller (generated cream disc is oversized)
        d = ImageDraw.Draw(ear)
        cy = 18 + 92
        d.ellipse([cx - 85, cy - 85, cx + 85, cy + 85], fill=TEAL)
        ox = -8 if flip else 8
        d.ellipse([cx + ox - 56, cy + 6 - 56, cx + ox + 56, cy + 6 + 56],
                  fill=CREAM, outline=NAVY, width=5)
        ears.append(ear)
    return ears[0], ears[1]


def main():
    head = build_head()
    ear_l, ear_r = build_ears()
    out = os.path.join(HERE, "candidate")
    os.makedirs(out, exist_ok=True)
    head.save(os.path.join(out, "head.png"))
    ear_l.save(os.path.join(out, "ear-left.png"))
    ear_r.save(os.path.join(out, "ear-right.png"))
    for name, im in [("head", head), ("ear-left", ear_l), ("ear-right", ear_r)]:
        print(name, im.getchannel("A").getbbox())
    # muzzle top at center column (cream pixels)
    a = np.asarray(head.convert("RGB")).astype(int)
    cream = (a[:, 512, 0] > 220) & (a[:, 512, 1] > 210) & (a[:, 512, 2] < 210)
    ys = np.where(cream)[0]
    print("muzzle top at cx:", ys.min() if len(ys) else None)

    body = load_asset("body.png")
    eyes, mouth = load_asset("eyes-open.png"), load_asset("mouth-closed.png")
    frames = [
        composite(body, [load_asset("ear-left.png"), load_asset("ear-right.png"),
                         load_asset("head.png"), eyes, mouth]),
        composite(body, [ear_l, ear_r, head, eyes, mouth]),
        composite(body, [ear_l, ear_r, head, eyes, mouth], rot=5, dx=10, dy=-8, ear_rot=12),
        composite(body, [ear_l, ear_r, head, load_asset("eyes-closed.png"),
                         load_asset("mouth-a.png")], rot=-5, dx=-10, dy=-8, ear_rot=-12),
    ]
    labels = ["current", "new head2702+ear2721", "new extreme +5", "new extreme -5 blink/a"]
    sheet = Image.new("RGB", (1024, 1024), "white")
    d = ImageDraw.Draw(sheet)
    for i, f in enumerate(frames):
        x, y = (i % 2) * 512, (i // 2) * 512
        sheet.paste(f.resize((512, 512)).convert("RGB"), (x, y))
        d.text((x + 10, y + 10), labels[i], fill="red")
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M")
    path = os.path.join(HERE, f"head3-compare-{stamp}.png")
    sheet.save(path)
    print("wrote", path)


if __name__ == "__main__":
    main()
