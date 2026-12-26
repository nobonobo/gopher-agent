#!/usr/bin/env python3
"""Build body layer from body-only regenerations with head-matching outline.

Prompt asked for medium-thin outline (head outline is a redrawn 7px navy
band; previous body seed 2601 outline was much thicker). Candidates are
keyed from white, largest component kept, palette-snapped to the head
colors (teal/cream/navy), and fitted into the current body geometry
(bbox x 192..831, bottom 1011, cx 512) so head overlap is unchanged.
"""
from PIL import Image, ImageDraw
import numpy as np
from scipy import ndimage
import os, sys, datetime, glob

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "..", "..", "..", "public", "assets", "gopher")
S = 1024
NAVY = (4, 32, 64)
TEAL = (24, 187, 184)
CREAM = (252, 241, 196)
PALETTE = np.array([NAVY, TEAL, CREAM], dtype=float)


def key_white(img):
    a = np.asarray(img.convert("RGB")).astype(np.int16)
    m = a.min(axis=2)
    alpha = np.clip((248 - m) * 255 // 18, 0, 255).astype(np.uint8)
    alpha[m <= 230] = 255
    # keep largest opaque component only
    lab, n = ndimage.label(alpha > 40)
    if n > 1:
        sizes = ndimage.sum(alpha > 40, lab, range(1, n + 1))
        keep = lab == (1 + int(np.argmax(sizes)))
        alpha = np.where(keep, alpha, 0).astype(np.uint8)
    out = np.dstack([np.asarray(img.convert("RGB")), alpha])
    return Image.fromarray(out, "RGBA")


def palette_snap(img):
    """Snap opaque pixels to head palette; blend edge pixels by alpha."""
    arr = np.asarray(img).astype(float)
    rgb, alpha = arr[..., :3], arr[..., 3]
    d = ((rgb[..., None, :] - PALETTE[None, None, :, :]) ** 2).sum(axis=3)
    idx = d.argmin(axis=2)
    snapped = PALETTE[idx]
    # soft edge: mix snapped with white by (1-alpha) like original AA
    a = (alpha / 255.0)[..., None]
    rgb_out = snapped * a + 255 * (1 - a)
    out = np.dstack([rgb_out, alpha]).astype(np.uint8)
    return Image.fromarray(out, "RGBA")


def fit(img, target_w=639, target_h=613, cx=512, bottom=1011):
    bbox = img.getchannel("A").getbbox()
    crop = img.crop(bbox)
    scale = min(target_w / crop.width, target_h / crop.height)
    w, h = round(crop.width * scale), round(crop.height * scale)
    crop = crop.resize((w, h), Image.LANCZOS)
    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    canvas.alpha_composite(crop, (round(cx - w / 2), bottom - h))
    return canvas


def load_asset(name):
    return Image.open(os.path.join(ASSETS, name)).convert("RGBA")


def composite(body, parts, rot=0, dx=0, dy=0, ear_rot=0):
    canvas = Image.new("RGBA", (S, S), (255, 255, 255, 255))
    canvas.alpha_composite(body)
    head = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    for i, p in enumerate(parts):
        if ear_rot and i < 2:
            bb = p.getchannel("A").getbbox()
            cx, cy = (bb[0] + bb[2]) // 2, bb[3] - 18
            p = p.rotate(ear_rot if i == 0 else -ear_rot,
                         resample=Image.BICUBIC, center=(cx, cy))
        head.alpha_composite(p)
    if rot:
        head = head.rotate(rot, resample=Image.BICUBIC, center=(512, 614))
    shifted = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    shifted.alpha_composite(head, (dx, dy))
    canvas.alpha_composite(shifted)
    return canvas


def build(seed):
    src = Image.open(os.path.join(HERE, f"body-{seed}.png"))
    return fit(palette_snap(key_white(src)))


def main():
    seeds = [int(s) for s in sys.argv[1:]] or [2801, 2802, 2803, 2804, 2805, 2806]
    parts = [load_asset("ear-left.png"), load_asset("ear-right.png"),
             load_asset("head.png"), load_asset("eyes-open.png"),
             load_asset("mouth-closed.png")]
    frames = [composite(load_asset("body.png"), parts)]
    labels = ["current body2601"]
    bodies = {}
    for seed in seeds:
        if not os.path.exists(os.path.join(HERE, f"body-{seed}.png")):
            continue
        body = build(seed)
        bodies[seed] = body
        out = os.path.join(HERE, f"candidate-{seed}")
        os.makedirs(out, exist_ok=True)
        body.save(os.path.join(out, "body.png"))
        print(seed, body.getchannel("A").getbbox())
        frames.append(composite(body, parts))
        labels.append(f"body{seed}")
    # extreme pose for the first candidate
    if bodies:
        seed0 = next(iter(bodies))
        frames.append(composite(bodies[seed0], parts, rot=5, dx=10, dy=-8, ear_rot=12))
        labels.append(f"body{seed0} extreme+5")
        blink = [parts[0], parts[1], parts[2],
                 load_asset("eyes-closed.png"), load_asset("mouth-a.png")]
        frames.append(composite(bodies[seed0], blink, rot=-5, dx=-10, dy=-8, ear_rot=-12))
        labels.append(f"body{seed0} extreme-5")
    cols = 3
    rows = (len(frames) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * 512, rows * 512), "white")
    d = ImageDraw.Draw(sheet)
    for i, f in enumerate(frames):
        x, y = (i % cols) * 512, (i // cols) * 512
        sheet.paste(f.resize((512, 512)).convert("RGB"), (x, y))
        d.text((x + 10, y + 10), labels[i], fill="red")
    stamp = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9))).strftime("%Y%m%d-%H%M")
    path = os.path.join(HERE, f"body2-compare-{stamp}.png")
    sheet.save(path)
    print("wrote", path, labels)


if __name__ == "__main__":
    main()
