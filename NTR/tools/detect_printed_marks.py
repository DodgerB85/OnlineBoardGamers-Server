"""Find the marks printed on map.jpg that our pieces must not sit on: set-up symbols (bars and the commander's name),
capacity boxes and stars. Writes vueNTR/src/js/NTRprinted.json: {"marks": [[x, y, w, h, kind], ...]} (centres, map.jpg pixels);
a set-up mark also carries its first bar's centre: [x, y, w, h, "setup", barX, barY], the row running right at 16 px.

Usage: python3 NTR/tools/detect_printed_marks.py   (needs numpy and Pillow)
Measured on the printed set-up bars (Miloradovich, locale 96): 10.8 x 58 px, 16.0 px apart (see vueNTR/src/js/NTRboardLayout.js).
Boxes are the grey 27 x 27 squares with a number; stars are the 26-40 px outline stars; shortcut: colour thresholds, tuned by eye on this one map.
"""
import json
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
BOARD = json.loads((ROOT / 'vueNTR/src/js/NTRboard.json').read_text())
OUT = ROOT / 'vueNTR/src/js/NTRprinted.json'
Image.MAX_IMAGE_PIXELS = None
IMG = np.asarray(Image.open(ROOT / 'static/NTR/images/map.jpg').convert('RGB')).astype(int)


def components(mask):
    """4-connected components of a boolean array, as lists of (y, x)."""
    seen = np.zeros_like(mask)
    out = []
    for y, x in zip(*np.nonzero(mask)):
        if seen[y, x]:
            continue
        stack, comp = [(y, x)], []
        seen[y, x] = True
        while stack:
            cy, cx = stack.pop()
            comp.append((cy, cx))
            for ny, nx in ((cy + 1, cx), (cy - 1, cx), (cy, cx + 1), (cy, cx - 1)):
                if 0 <= ny < mask.shape[0] and 0 <= nx < mask.shape[1] and mask[ny, nx] and not seen[ny, nx]:
                    seen[ny, nx] = True
                    stack.append((ny, nx))
        out.append(comp)
    return out


def bbox(comp):
    ys, xs = zip(*comp)
    return min(xs), min(ys), max(xs), max(ys)


def near(a, b, gap):
    return a[0] - gap <= b[2] and b[0] - gap <= a[2] and a[1] - gap <= b[3] and b[1] - gap <= a[3]


def region_marks(x0, y0, x1, y1):
    sub = IMG[y0:y1, x0:x1]
    r, g, b = sub[..., 0], sub[..., 1], sub[..., 2]
    marks = []
    coloured = ((r > 150) & (g < 90) & (b < 90)) | ((b > 120) & (r < 50) & (g < 130))
    boxes = [bbox(c) for c in components(coloured) if len(c) > 4]
    bars = [bx for bx in boxes if 8 <= bx[2] - bx[0] + 1 <= 13 and 50 <= bx[3] - bx[1] + 1 <= 64]
    others = [bx for bx in boxes if bx not in bars]
    text = ((r > 120) & (g < 130) & (b < 130) & (r - g > 40)) | ((b > 100) & (r < 100) & (b - r > 50))
    pieces = [bbox(c) for c in components(text) if len(c) > 3 and bbox(c) not in bars]
    for bx in bars:  # a set-up symbol: its bars (16 px apart) and the name beside them
        group = [bx]
        for other in bars:
            if other != bx and near(other, bx, 10):
                group.append(other)
        first = min(group, key=lambda m: m[0])  # the leftmost printed bar: our bars start here, 16 px apart
        for piece in pieces:
            if any(near(piece, member, 30) for member in group) and piece[3] - piece[1] < 140 and piece[2] - piece[0] < 40:
                group.append(piece)
        marks.append(('setup', min(m[0] for m in group), min(m[1] for m in group), max(m[2] for m in group), max(m[3] for m in group), (first[0] + first[2]) / 2, (first[1] + first[3]) / 2))
    for bx in others:  # coloured stars
        if 24 <= bx[2] - bx[0] + 1 <= 42 and 24 <= bx[3] - bx[1] + 1 <= 42 and not any(near(bx, m[1:], 0) for m in marks):
            marks.append(('star', *bx))
    dark = (r < 90) & (g < 90) & (b < 90)
    for comp in components(dark):
        bx = bbox(comp)
        w, h = bx[2] - bx[0] + 1, bx[3] - bx[1] + 1
        if 26 <= w <= 40 and 26 <= h <= 40 and len(comp) < 0.5 * w * h:
            marks.append(('star', *bx))
    grey = (r > 90) & (r < 185) & (abs(r - g) <= 22) & (abs(g - b) <= 12) & (g < 200)
    for y in range(grey.shape[0] - 30):  # capacity boxes: two horizontal edges ~26 apart joined by vertical edges
        for x in range(grey.shape[1] - 30):
            if not (grey[y, x] and grey[y, x:x + 22].all()):
                continue
            for d in range(24, 30):
                if grey[y + d, x:x + 22].all() and grey[y:y + d, x].sum() > 0.85 * d and grey[y:y + d, x + 25].sum() > 0.85 * d and grey[y + 3:y + d - 3, x + 3:x + 22].mean() < 0.35:
                    marks.append(('box', x, y, x + 26, y + 27))
                    break
    return [(kind, int(x0 + a), int(y0 + b_), int(x0 + c), int(y0 + d), *[round(v + o, 1) for v, o in zip(e, (x0, y0))]) for kind, a, b_, c, d, *e in marks]


found = {}
for lid, locale in BOARD['locales'].items():
    xs = [p[0] for p in locale['polygon']]
    ys = [p[1] for p in locale['polygon']]
    for kind, a, b, c, d, *bar in region_marks(max(0, min(xs) - 30), max(0, min(ys) - 30), min(IMG.shape[1], max(xs) + 30), min(IMG.shape[0], max(ys) + 30)):
        found[(kind, round(a / 6), round(b / 6))] = [round((a + c) / 2), round((b + d) / 2), c - a + 1, d - b + 1, kind, *bar]
# one mark per printed thing: overlapping rectangles of a kind (seen from several locales' regions, or from each bar) are merged
rects = [[m[0] - m[2] / 2, m[1] - m[3] / 2, m[0] + m[2] / 2, m[1] + m[3] / 2, m[4], *m[5:]] for m in found.values()]
merged = True
while merged:
    merged = False
    for i, a in enumerate(rects):
        for b in rects[i + 1:]:
            if a[4] == b[4] and a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]:
                a[:4] = [min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])]
                rects.remove(b)
                merged = True
                break
        if merged:
            break
marks = [[round((a + c) / 2), round((b + d) / 2), round(c - a), round(d - b), kind, *bar] for a, b, c, d, kind, *bar in rects]
OUT.write_text(json.dumps({'marks': sorted(marks, key=lambda m: (m[1], m[0]))}, separators=(',', ':')) + '\n')
print(len(marks), 'marks', {k: sum(1 for m in marks if m[4] == k) for k in ('setup', 'star', 'box')})
