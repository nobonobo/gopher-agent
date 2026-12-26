#!/usr/bin/env python3
"""Build candidate head/ear layers from head-only regenerations (seed 2653/2655/...).

- key out white background (feathered)
- erase generated eyes / omega mouth line by inpainting interior dark
  components (nose pink is kept; its dark outline touches pink, kept)
- split ears: pixels above the head-dome outline in the ear x-ranges go to
  ear layers (root extended downward behind the head); the head layer
  keeps a complete dome outline
- normalize to current geometry: ears top ~14, head bottom ~628, cx 512
- composite with current body/eyes/mouth for comparison, incl. extremes
"""
from PIL import Image, ImageDraw, ImageFilter
import numpy as np
from scipy import ndimage
import os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "..", "..", "..", "public", "assets", "gopher")
S = 1024
NAVY = (4, 32, 64, 255)


def key_white(img):
    a = np.asarray(img.convert("RGB")).astype(np.int16)
    m = a.min(axis=2)
    alpha = np.clip((248 - m) * 255 // 18, 0, 255).astype(np.uint8)
    alpha[m <= 230] = 255
    out = np.dstack([np.asarray(img.convert("RGB")), alpha])
    return Image.fromarray(out, "RGBA")


def inpaint(img, mask):
    """Fill masked pixels by iterative neighbour averaging."""
    arr = np.asarray(img).astype(np.float32)
    hole = mask.copy()
    for _ in range(400):
        if not hole.any():
            break
        known = ~hole
        acc = np.zeros_like(arr)
        cnt = np.zeros(hole.shape, np.float32)
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            sh = np.roll(known, (dy, dx), (0, 1))
            acc += np.roll(arr, (dy, dx), (0, 1)) * sh[..., None]
            cnt += sh
        fill = hole & (cnt > 0)
        arr[fill] = acc[fill] / cnt[fill][:, None]
        hole &= ~fill
    arr[..., 3] = np.where(mask, 255, arr[..., 3])
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def erase_face_marks(img):
    """Erase interior dark components (eyes, mouth line), keep nose outline."""
    a = np.asarray(img.convert("RGB")).astype(int)
    dark = a.sum(axis=2) < 220
    pink = (a[..., 0] > 190) & (a[..., 1] < 170) & (a[..., 2] > 130)
    pink_dil = ndimage.binary_dilation(pink, iterations=14)
    lab, n = ndimage.label(dark)
    erase = np.zeros(dark.shape, bool)
    h, w = dark.shape
    for i in range(1, n + 1):
        comp = lab == i
        ys, xs = np.where(comp)
        if len(ys) < 40:
            continue
        # outline component touches image-ish border of the silhouette:
        # it is by far the largest; keep largest and nose-touching ones
        if comp.sum() > 0.35 * dark.sum():
            continue
        if (comp & pink_dil).any() and ys.mean() > 0.35 * h:
            # generated nose outline + mouth line: erase all (nose redrawn)
            erase |= ndimage.binary_dilation(comp, iterations=3)
            continue
        if 0.25 * h < ys.mean() < 0.85 * h and 0.15 * w < xs.mean() < 0.85 * w:
            erase |= ndimage.binary_dilation(comp, iterations=4)
    # also erase the pink nose fill itself
    if pink.any():
        py, px = np.where(pink)
        if py.mean() > 0.35 * h:
            erase |= ndimage.binary_dilation(pink, iterations=3)
    return inpaint(img, erase) if erase.any() else img


def split_ears(img):
    """Ear = opaque pixels in ear x-ranges above dome; extend root down."""
    alpha = np.asarray(img)[..., 3] > 40
    h, w = alpha.shape
    # dome top per column (ignore ear columns via smoothing of top contour)
    top = np.full(w, h)
    for x in range(w):
        ys = np.where(alpha[:, x])[0]
        if len(ys):
            top[x] = ys.min()
    # head dome is the wide central mass: fit top contour median filter
    dome = ndimage.median_filter(top.astype(float), size=161, mode="nearest")
    dome = ndimage.uniform_filter1d(dome, 81, mode="nearest")
    arr = np.asarray(img).copy()
    ears = []
    for side, (x0, x1) in enumerate([(0, w // 2), (w // 2, w)]):
        ear_mask = np.zeros_like(alpha)
        for x in range(x0, x1):
            cut = int(dome[x]) + 26  # root overlaps behind dome outline
            ear_mask[:cut, x] = alpha[:cut, x]
        # keep only largest component (the ear)
        lab, n = ndimage.label(ear_mask)
        if n:
            sizes = ndimage.sum(ear_mask, lab, range(1, n + 1))
            ear_mask = lab == (1 + int(np.argmax(sizes)))
        ear = np.zeros_like(arr)
        ear[ear_mask] = arr[ear_mask]
        ears.append((Image.fromarray(ear, "RGBA"), ear_mask))
    head_arr = arr.copy()
    for _, m in ears:
        # remove ear pixels that lie above the dome outline from head
        head_arr[m] = (0, 0, 0, 0)
    head = Image.fromarray(head_arr, "RGBA")
    # restore dome interior where ear cut ate into it: fill transparent
    # pixels enclosed by head silhouette with sampled teal
    ha = np.asarray(head).copy()
    opaque = ha[..., 3] > 40
    filled = ndimage.binary_fill_holes(opaque)
    holes = filled & ~opaque
    if holes.any():
        teal = np.median(ha[opaque & (ha[..., 1] > 150) & (ha[..., 0] < 80)],
                          axis=0)
        ha[holes] = (*teal[:3].astype(int), 255)
        head = Image.fromarray(ha, "RGBA")
    return head, ears[0][0], ears[1][0]


def place(img, scale, cx, top):
    w = round(img.width * scale)
    h = round(img.height * scale)
    r = img.resize((w, h), Image.LANCZOS)
    canvas = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    canvas.alpha_composite(r, (round(cx - w / 2), top))
    return canvas


def build(seed):
    src = Image.open(os.path.join(HERE, f"head-{seed}.png"))
    img = erase_face_marks(key_white(src))
    head, ear_l, ear_r = split_ears(img)
    # normalize: combined bbox -> width 700, top 14
    combo = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    for p in (ear_l, ear_r, head):
        combo.alpha_composite(p)
    bbox = combo.getchannel("A").getbbox()
    scale = 700 / (bbox[2] - bbox[0])
    # crop to bbox first so placement is exact
    def norm(p):
        return place(p.crop(bbox), scale, 512, 14)
    head_n = norm(head)
    # redraw a proper pink nose above the mouth parts (mouth top ~452)
    d = ImageDraw.Draw(head_n)
    d.ellipse([512 - 42, 388, 512 + 42, 434], fill=(255, 150, 175, 255),
              outline=NAVY, width=5)
    def extend_ear(ear):
        bb = ear.getchannel("A").getbbox()
        if not bb:
            return ear
        base = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        d = ImageDraw.Draw(base)
        # complete ear ellipse continuing below the cut root (hidden
        # behind the head; revealed only as fur when the ear twitches)
        d.ellipse([bb[0], bb[1], bb[2], bb[3] + 90],
                  fill=(24, 187, 184, 255), outline=NAVY, width=6)
        base.alpha_composite(ear)
        return base
    return head_n, extend_ear(norm(ear_l)), extend_ear(norm(ear_r))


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


def main():
    seeds = [int(s) for s in sys.argv[1:]] or [2653, 2655]
    body = load_asset("body.png")
    eyes, mouth = load_asset("eyes-open.png"), load_asset("mouth-closed.png")
    frames = [composite(body, [load_asset("ear-left.png"),
                                load_asset("ear-right.png"),
                                load_asset("head.png"), eyes, mouth])]
    labels = ["current"]
    for seed in seeds:
        head, ear_l, ear_r = build(seed)
        out = os.path.join(HERE, f"candidate-{seed}")
        os.makedirs(out, exist_ok=True)
        head.save(os.path.join(out, "head.png"))
        ear_l.save(os.path.join(out, "ear-left.png"))
        ear_r.save(os.path.join(out, "ear-right.png"))
        frames.append(composite(body, [ear_l, ear_r, head, eyes, mouth]))
        labels.append(f"seed{seed}")
        frames.append(composite(body, [ear_l, ear_r, head, eyes, mouth],
                                rot=5, dx=10, dy=-8, ear_rot=10))
        labels.append(f"seed{seed}-extreme")
    cols = 3
    rows = (len(frames) + cols - 1) // cols
    sheet = Image.new("RGB", (cols * 512, rows * 512), "white")
    d = ImageDraw.Draw(sheet)
    for i, f in enumerate(frames):
        x, y = (i % cols) * 512, (i // cols) * 512
        sheet.paste(f.resize((512, 512)).convert("RGB"), (x, y))
        d.text((x + 10, y + 10), labels[i], fill="red")
    out = os.path.join(HERE, "head2-compare-20261226-1621.png")
    sheet.save(out)
    print("wrote", out, labels)


if __name__ == "__main__":
    main()
