#!/usr/bin/env python3
"""Rebuild Gopher avatar layers as separate closed shapes.

The head and torso are independent assets from the start:
- torso: a complete closed body (dome continuing up behind the head,
  belly, arms, feet) with no horizontal cut at the neck;
- head: a complete closed head silhouette with a continuous outline,
  muzzle and nose, overlapping the torso dome;
- ears: complete ellipses whose roots extend down behind the head.
Head sway/tilt therefore reveals torso/neck, never a seam or hole.

Source art: assets-src/base-faceless.png (faceless base) and
the previous head.png silhouette. Output: body/head/ear-*.png in the
same directory. Eyes/mouths are untouched (head coordinate system).
"""
from PIL import Image, ImageDraw, ImageFilter
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "..", "public", "assets", "gopher")
S = 1024
TEAL = (3, 221, 216, 255)
CREAM = (255, 248, 189, 255)
NAVY = (4, 32, 64, 255)


def load(name):
    return Image.open(os.path.join(ASSETS, name)).convert("RGBA")


def character_mask(img):
    """Non-near-white pixels of the faceless base."""
    px = img.load()
    mask = Image.new("L", (S, S), 0)
    mp = mask.load()
    for y in range(S):
        for x in range(S):
            r, g, b, a = px[x, y]
            if a > 10 and min(r, g, b) < 245:
                mp[x, y] = 255
    return mask


def outline_ring(mask, width=5):
    dil = mask.filter(ImageFilter.MaxFilter(width * 2 + 1))
    ero = mask.filter(ImageFilter.MinFilter(width * 2 + 1))
    ring = Image.new("L", (S, S), 0)
    rp, dp, ep = ring.load(), dil.load(), ero.load()
    for y in range(S):
        for x in range(S):
            if dp[x, y] and not ep[x, y]:
                rp[x, y] = 255
    return dil, ring


def build_torso(base, char):
    """Complete torso: dome behind the head + belly + original arms/feet."""
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    # Torso silhouette continues up to y=505, hidden behind the head
    # (head bottom ~624), so head motion exposes chest, not a cut.
    d.ellipse([252, 505, 772, 975], fill=TEAL, outline=NAVY, width=5)
    # Belly likewise continues up behind the chin.
    d.ellipse([320, 600, 704, 930], fill=CREAM)
    # Original arms and feet (side regions / below the torso ellipse).
    bp, cp, ip = base.load(), char.load(), img.load()
    for y in range(S):
        for x in range(S):
            if not cp[x, y]:
                continue
            arm = 600 <= y <= 780 and (x < 305 or x > 719)
            feet = y >= 925 and 340 <= x <= 684
            if arm or feet:
                ip[x, y] = bp[x, y]
    return img


def build_head(base, old_head):
    """Complete closed head: old silhouette, teal-filled, outline redrawn."""
    mask = old_head.split()[3].point(lambda a: 255 if a > 10 else 0)
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    bp, mp, ip = base.load(), mask.load(), img.load()
    for y in range(S):
        for x in range(S):
            if mp[x, y]:
                r, g, b, a = bp[x, y]
                # Near-white inside the silhouette is the old ear-junction
                # gap; fill it with fur colour.
                ip[x, y] = TEAL if min(r, g, b) >= 245 else (r, g, b, 255)
    ero = mask.filter(ImageFilter.MinFilter(25))
    ep = ero.load()
    for y in range(S):
        for x in range(S):
            if mp[x, y] and sum(ip[x, y][:3]) < 300 and (not ep[x, y] or y < 390):
                ip[x, y] = TEAL
    dil, ring = outline_ring(mask, width=2)
    dp, rp, ip = dil.load(), ring.load(), img.load()
    for y in range(S):
        for x in range(S):
            if rp[x, y]:
                ip[x, y] = NAVY
            elif dp[x, y] and not mp[x, y]:
                ip[x, y] = TEAL
    return img


def build_ear(left=True):
    """Complete ear ellipse; the root extends down behind the head."""
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if left:
        box, inner = [201, 12, 379, 190], [242, 72, 308, 158]
    else:
        box, inner = [645, 12, 823, 190], [716, 72, 782, 158]
    d.ellipse(box, fill=TEAL, outline=NAVY, width=5)
    d.ellipse(inner, fill=CREAM, outline=NAVY, width=4)
    return img


def main():
    base = Image.open(os.path.join(HERE, "base-faceless.png")).convert("RGBA")
    char = character_mask(base)
    build_torso(base, char).save(os.path.join(ASSETS, "body.png"))
    build_head(base, load("head.png")).save(os.path.join(ASSETS, "head.png"))
    build_ear(True).save(os.path.join(ASSETS, "ear-left.png"))
    build_ear(False).save(os.path.join(ASSETS, "ear-right.png"))
    print("layers rebuilt: body/head/ear-left/ear-right")


if __name__ == "__main__":
    main()


def preview():
    """Neutral + motion-extreme composites for seam inspection."""
    def comp(rot=0, dx=0, dy=0, ear=0):
        canvas = Image.new("RGBA", (S, S), (255, 255, 255, 255))
        canvas.alpha_composite(load("body.png"))
        head = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        for name, r, cx in [("ear-left.png", ear, 300),
                            ("ear-right.png", -ear, 724)]:
            e = load(name)
            if r:
                e = e.rotate(r, resample=Image.BICUBIC, center=(cx, 175))
            head.alpha_composite(e)
        for name in ["head.png", "eyes-open.png", "mouth-closed.png"]:
            head.alpha_composite(load(name))
        if rot:
            head = head.rotate(rot, resample=Image.BICUBIC, center=(512, 614))
        shifted = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        shifted.alpha_composite(head, (dx, dy))
        canvas.alpha_composite(shifted)
        return canvas

    frames = [comp(), comp(5, 10, -8, 8), comp(-5, -10, 6, -8),
              comp(3, -14, -14, -10)]
    sheet = Image.new("RGB", (S, S), "white")
    for i, f in enumerate(frames):
        sheet.paste(f.resize((512, 512)).convert("RGB"),
                    ((i % 2) * 512, (i // 2) * 512))
    out = os.path.join(HERE, "..", "motion-preview.png")
    sheet.save(out)
    print("preview:", out)
