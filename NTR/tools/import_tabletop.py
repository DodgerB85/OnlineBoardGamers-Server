"""Rebuild NTRboard.json from the hand-transcribed board of justinkwaugh/tabletop (MIT, (c) 2025 Justin Waugh).

Usage: python3 NTR/tools/import_tabletop.py
Locales, outlines, unit spots, capacities, objectives, entries, approaches, widths, penalties,
penalty symbols and road links come from there. Their board units are half our map.jpg pixels.
"""
import json
import math
import re
import urllib.request
from pathlib import Path

COMMIT = '97c318af23cbd37400e1c57effa5ce7f56ddee89'
URL = f'https://raw.githubusercontent.com/justinkwaugh/tabletop/{COMMIT}/games/'
BOARD = Path(__file__).resolve().parents[1] / 'vueNTR/src/js/NTRboard.json'
KIND = {'I': 'infantry', 'C': 'cavalry', 'A': 'artillery', 'O': 'obstructed', 'X': 'impassable'}
MARK_GAP = 37  # px between printed symbols in a row, measured on map.jpg
P = r'p\(([-\d.]+), ([-\d.]+)\)'


def fetch(path):
    return urllib.request.urlopen(URL + path).read().decode()


def xy(x, y):
    return [round(float(x) * 2), round(float(y) * 2)]


def section(text, start, end):
    return text[text.index(start):text.index(end, text.index(start))]


def inside(x, y, poly):
    hit = False
    for (x1, y1), (x2, y2) in zip(poly, poly[1:] + poly[:1]):
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
            hit = not hit
    return hit


def bar_line(cx, cy, angle, length):
    dx, dy = math.cos(math.radians(angle)) * length, math.sin(math.radians(angle)) * length
    return [[round(cx - dx), round(cy - dy)], [round(cx + dx), round(cy + dy)]]


def main():
    spec = fetch('napoleons-triumph/src/components/austerlitzData.ts')
    geo = fetch('napoleons-triumph-ui/src/lib/map/boardGeometry.ts')

    locales = {}
    for block in re.findall(r'\{\s*(id: \d+[^}]*)\}', section(spec, 'locales:', 'borders:')):
        lid, capacity = re.match(r'id: (\d+),\s*capacity: (\d+)', block).groups()
        locales[lid] = dict(capacity=int(capacity), objectives=[s.lower() for s in re.findall(r'Star\.(\w+)', block)],
                            setup=(re.findall(r"setup: '([\w-]+)'", block) or [None])[0], entry=None)
    for m in re.finditer(r'^    (\d+): \{\s*outline: \[(.*?)\],\s*anchor: ' + P, section(geo, 'LOCALE_GEOMETRY', 'APPROACH_GEOMETRY'), re.M | re.S):
        locales[m[1]]['polygon'] = [xy(*q) for q in re.findall(P, m[2])]
        locales[m[1]]['reserve'] = xy(m[3], m[4])
    for _eid, side, lid in re.findall(r"\['(\w+)', Side\.(\w+), (\d+),", section(spec, 'entries:', '\n    ]')):
        locales[lid]['entry'] = side.lower()

    borders = [dict(re.findall(r"(\w+): '?(\w+)'?", b)) for b in re.findall(r'\{ (a: [^}]*)\}', section(spec, 'borders:', 'roads:'))]
    sides = {int(m[0]): (float(m[1]), float(m[2]), float(m[3]), float(m[4])) for m in
             re.findall(r'^    (\d+): \{ centre: ' + P + r', angle: ([-\d.]+), length: ([-\d.]+)', section(geo, 'APPROACH_GEOMETRY', 'ENTRY_GEOMETRY'), re.M)}
    printed = [tuple(map(float, b)) for b in re.findall(r'\{ centre: ' + P + r', angle: ([-\d.]+), length: ([-\d.]+) \}', section(geo, 'PRINTED_BARS', 'PRINTED_MARKS:'))]

    def key(a, b):
        return '-'.join(sorted([a, b], key=int))

    def on_both(a, b):
        """The printed bar lying on both locales' outlines."""
        near = lambda poly, x, y: min(math.dist((x, y), q) for q in poly)
        pa, pb = locales[a]['polygon'], locales[b]['polygon']
        free = [q for q in printed if all(math.dist(q[:2], t) > 5 for t in taken)]
        return min(free, key=lambda q: near(pa, q[0] * 2, q[1] * 2) + near(pb, q[0] * 2, q[1] * 2))

    passable = [b for b in borders if 'impassable' not in b]
    shared = [sides[2 * i][:2] for i in range(len(passable))]
    taken = [c for c in shared if shared.count(c) == 1]
    approaches, bar_of = {}, {}
    for i, b in enumerate(borders):
        aid = key(b['a'], b['b'])
        # Impassable borders have no approach geometry, and a few passable ones repeat a neighbour's bar: find their own.
        bar = sides[2 * i] if i < len(passable) and shared.count(sides[2 * i][:2]) == 1 else on_both(b['a'], b['b'])
        bar_of[bar[:2]] = aid
        approaches[aid] = dict(locales=sorted([b['a'], b['b']], key=int), width='wide' if 'wide' in b else 'narrow',
                               line=bar_line(bar[0] * 2, bar[1] * 2, bar[2], bar[3]), penalties={b['a']: [], b['b']: []}, road=None,
                               printed={b['a']: [KIND[c] for c in b.get('aSymbols', '')], b['b']: [KIND[c] for c in b.get('bSymbols', '')]})
        if 'impassable' in b:
            approaches[aid]['impassable'] = True

    symbols = []
    for bx, by, cx, cy, angle, marks in re.findall(r'\{ bar: ' + P + r', centre: ' + P + r', angle: ([-\d.]+), marks: \[([^\]]*)\] \}', geo):
        aid = bar_of.get((float(bx), float(by)))
        cx, cy, a = float(cx) * 2, float(cy) * 2, float(angle)
        if aid:
            lid = next(l for l in approaches[aid]['locales'] if inside(cx, cy, locales[l]['polygon'])) if any(inside(cx, cy, locales[l]['polygon']) for l in approaches[aid]['locales']) else None
            if lid is None:  # on the bar's centre line: take the side the marks lean to
                lid = min(approaches[aid]['locales'], key=lambda l: math.dist((cx, cy), locales[l]['reserve']))
        else:
            lid = next((l for l, v in locales.items() if inside(cx, cy, v['polygon'])), None)
            if lid is None:
                continue  # the terrain key printed in the map margin
        letters = re.findall(r"'(\w)'", marks)
        dx, dy = math.cos(math.radians(a)) * MARK_GAP, math.sin(math.radians(a)) * MARK_GAP
        for k, letter in enumerate(letters):
            off = k - (len(letters) - 1) / 2
            symbols.append(dict(kind=KIND[letter], x=round(cx + off * dx), y=round(cy + off * dy), angle=a, locale=lid, approach=aid))
            if aid:
                approaches[aid]['penalties'][lid].append(KIND[letter])

    links = {}
    for a, ga, b, gb, main in re.findall(r'\[(\d+), (\d+), (\d+), (\d+), (\d)\]', section(spec, 'roads:', 'entries:')):
        aid = key(a, b)
        approaches[aid]['road'] = 'main' if main == '1' else approaches[aid]['road'] or 'local'
        for lid, group in ((a, ga), (b, gb)):
            links.setdefault((lid, group), []).append((aid, main == '1'))
    road_links = {}
    for (lid, _group), ends in sorted(links.items(), key=lambda kv: int(kv[0][0])):
        for i, (x, xm) in enumerate(ends):
            for y, ym in ends[i + 1:]:
                road_links.setdefault(lid, []).append([x, y, 'main' if xm and ym else 'local'])

    mismatched = []
    for aid, ap in approaches.items():
        printed_letters = ap.pop('printed', None)
        if printed_letters and any(sorted(k for k in ap['penalties'][l] if k != 'impassable') != sorted(printed_letters[l]) for l in printed_letters):
            mismatched.append(aid)

    board = dict(description='Napoleon\'s Triumph board topology, imported from the hand-transcribed board of justinkwaugh/tabletop '
                             f'(MIT, (c) 2025 Justin Waugh, commit {COMMIT[:7]}) by NTR/tools/import_tabletop.py. Coordinates are map.jpg pixels '
                             '(theirs x2). Approach penalties are keyed by the locale they apply to when attacked into.',
                 size=[int(re.search(r'BOARD_WIDTH = (\d+)', geo)[1]) * 2, int(re.search(r'BOARD_HEIGHT = (\d+)', geo)[1]) * 2], locales=dict(sorted(locales.items(), key=lambda kv: int(kv[0]))),
                 approaches=dict(sorted(approaches.items(), key=lambda kv: [int(x) for x in kv[0].split('-')])),
                 road_links=road_links, symbols=symbols)
    BOARD.write_text(json.dumps(board, separators=(',', ':'), ensure_ascii=False))
    print(len(locales), 'locales', len(approaches), 'approaches', len(symbols), 'symbols; printed marks differ from their border letters on', mismatched)


if __name__ == '__main__':
    main()
